// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Windows 焦点隐私策略：
//! - 明确的密码框（`ES_PASSWORD` 或 UIA `IsPassword == true`）无条件开启保护；
//! - 非 Chromium 控件（终端、游戏、IDE、文件管理器等）在 `IsPassword` 返回 `NotSupported` 时遵循 UIA 默认语义（非密码框），避免日常使用频繁误触发捂眼；
//! - Chromium / Electron 窗口仅在首次冷启动预热期（默认 3s 内、尚未解析出具体非容器控件前）对 `Document`/`Window`/`Pane`/`Custom` 与 `NotSupported` 采用 fail-closed 保护，
//!   并在焦点刚切入 Chromium 窗口的短暂过渡期（400ms）防御跨进程陈旧 UIA 焦点；预热完成后正常浏览网页正文或使用 IDE/终端不再误捂眼。

use std::time::{Duration, Instant};

pub const CHROMIUM_WARMUP: Duration = Duration::from_millis(3000);
pub const CHROMIUM_SWITCH_GUARD: Duration = Duration::from_millis(400);
const MAX_KNOWN_CHROMIUM: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PasswordProperty {
    True,
    False,
    NotSupported,
}

#[derive(Clone, Copy, Debug)]
pub struct FocusObservation {
    /// 顶层前景窗口句柄（无顶层句柄时回退目标句柄），用于区分同一浏览器内的子控件切换与全新窗口。
    pub window_hwnd: usize,
    /// `GUITHREADINFO.hwndFocus` 是否有效（启动过渡期可能暂为空）。
    pub has_focus_hwnd: bool,
    pub is_chromium: bool,
    pub owner_pid: u32,
    pub element_pid: u32,
    pub has_keyboard_focus: bool,
    pub is_container: bool,
    pub is_password: PasswordProperty,
}

#[derive(Clone, Copy)]
struct ChromiumWindowState {
    key: (usize, u32),
    first_seen: Instant,
    last_seen: Instant,
    resolved: bool,
}

#[derive(Default)]
pub struct FocusPolicy {
    known_chromium: Vec<ChromiumWindowState>,
    active_chromium: Option<((usize, u32), Instant)>,
}

impl FocusPolicy {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn is_protected(&mut self, obs: FocusObservation, now: Instant) -> bool {
        if obs.is_password == PasswordProperty::True {
            return true;
        }
        if !obs.is_chromium {
            self.active_chromium = None;
            return false;
        }
        if obs.window_hwnd == 0 || obs.owner_pid == 0 {
            return true;
        }

        let key = (obs.window_hwnd, obs.owner_pid);
        let active_since = match self.active_chromium {
            Some((prev, since)) if prev == key => since,
            _ => {
                self.active_chromium = Some((key, now));
                now
            }
        };
        let is_switching = now.saturating_duration_since(active_since) < CHROMIUM_SWITCH_GUARD;

        let idx = if let Some(pos) = self.known_chromium.iter().position(|entry| entry.key == key) {
            self.known_chromium[pos].last_seen = now;
            pos
        } else {
            if self.known_chromium.len() >= MAX_KNOWN_CHROMIUM {
                if let Some((oldest, _)) = self
                    .known_chromium
                    .iter()
                    .enumerate()
                    .min_by_key(|(_, entry)| entry.last_seen)
                {
                    self.known_chromium.swap_remove(oldest);
                }
            }
            self.known_chromium.push(ChromiumWindowState {
                key,
                first_seen: now,
                last_seen: now,
                resolved: false,
            });
            self.known_chromium.len() - 1
        };

        let entry = &mut self.known_chromium[idx];
        let is_warming =
            !entry.resolved && now.saturating_duration_since(entry.first_seen) < CHROMIUM_WARMUP;
        let pid_matches = obs.element_pid == obs.owner_pid;

        if !obs.has_focus_hwnd || !pid_matches || !obs.has_keyboard_focus {
            return is_warming || is_switching;
        }
        if obs.is_container || obs.is_password == PasswordProperty::NotSupported {
            return is_warming;
        }

        entry.resolved = true;
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chromium_obs(window_hwnd: usize, pid: u32) -> FocusObservation {
        FocusObservation {
            window_hwnd,
            has_focus_hwnd: true,
            is_chromium: true,
            owner_pid: pid,
            element_pid: pid,
            has_keyboard_focus: true,
            is_container: false,
            is_password: PasswordProperty::False,
        }
    }

    #[test]
    fn non_chromium_not_supported_does_not_false_trigger_shield() {
        let mut policy = FocusPolicy::new();
        let t0 = Instant::now();
        let terminal = FocusObservation {
            window_hwnd: 0x100,
            has_focus_hwnd: true,
            is_chromium: false,
            owner_pid: 42,
            element_pid: 42,
            has_keyboard_focus: true,
            is_container: true,
            is_password: PasswordProperty::NotSupported,
        };
        assert!(!policy.is_protected(terminal, t0));

        let mut wpf_password = terminal;
        wpf_password.is_password = PasswordProperty::True;
        assert!(policy.is_protected(wpf_password, t0));
    }

    #[test]
    fn electron_cold_password_is_protected_before_uia_resolves() {
        let mut policy = FocusPolicy::new();
        let t0 = Instant::now();

        // 从普通 WinForms 切入全新冷启动 Electron 密码窗口
        assert!(!policy.is_protected(
            FocusObservation {
                window_hwnd: 0x10,
                has_focus_hwnd: true,
                is_chromium: false,
                owner_pid: 1,
                element_pid: 1,
                has_keyboard_focus: true,
                is_container: false,
                is_password: PasswordProperty::False,
            },
            t0
        ));

        // Electron 刚聚焦时先报告非密码 Document / NotSupported / 上一进程残留焦点
        let mut doc = chromium_obs(0x200, 999);
        doc.is_container = true;
        assert!(policy.is_protected(doc, t0 + Duration::from_millis(50)));

        let mut not_supported = chromium_obs(0x200, 999);
        not_supported.is_password = PasswordProperty::NotSupported;
        assert!(policy.is_protected(not_supported, t0 + Duration::from_millis(120)));

        let mut stale_pid = chromium_obs(0x200, 999);
        stale_pid.element_pid = 1;
        assert!(policy.is_protected(stale_pid, t0 + Duration::from_millis(180)));

        // UIA 就绪后识别为密码 Edit，持续保持保护
        let mut pwd_edit = chromium_obs(0x200, 999);
        pwd_edit.is_password = PasswordProperty::True;
        assert!(policy.is_protected(pwd_edit, t0 + Duration::from_millis(600)));

        // Tab 切回普通输入框后立即放行
        assert!(!policy.is_protected(chromium_obs(0x200, 999), t0 + Duration::from_millis(900)));
    }

    #[test]
    fn settled_chromium_document_allows_browsing_and_alt_tab_without_flash() {
        let mut policy = FocusPolicy::new();
        let t0 = Instant::now();

        // 1. 新 Chrome 窗口直接落到网页正文：预热期内保护，满 3s 后放行
        let mut doc = chromium_obs(0x300, 500);
        doc.is_container = true;
        assert!(policy.is_protected(doc, t0));
        assert!(policy.is_protected(doc, t0 + Duration::from_millis(1500)));
        assert!(!policy.is_protected(doc, t0 + CHROMIUM_WARMUP));

        // 2. 切去非 Chromium 应用，再 Alt+Tab 切回同一 Chrome 网页正文：
        // 若 UIA 已追上（同进程、有键盘焦点），不再误捂眼；仅跨进程陈旧焦点瞬间受 400ms 防护。
        let t1 = t0 + Duration::from_secs(10);
        assert!(!policy.is_protected(
            FocusObservation {
                window_hwnd: 0x400,
                has_focus_hwnd: true,
                is_chromium: false,
                owner_pid: 600,
                element_pid: 600,
                has_keyboard_focus: true,
                is_container: false,
                is_password: PasswordProperty::NotSupported,
            },
            t1
        ));

        let mut stale_switch = doc;
        stale_switch.element_pid = 600;
        assert!(policy.is_protected(stale_switch, t1 + Duration::from_millis(10)));
        assert!(!policy.is_protected(doc, t1 + Duration::from_millis(30)));

        // 3. 预热完成的窗口点进密码框依然立即受保护
        let mut pwd = chromium_obs(0x300, 500);
        pwd.is_password = PasswordProperty::True;
        assert!(policy.is_protected(pwd, t1 + Duration::from_millis(100)));
    }

    #[test]
    fn resolved_chromium_edit_tolerates_transient_not_supported_on_keyup() {
        let mut policy = FocusPolicy::new();
        let t0 = Instant::now();
        // 普通输入框已成功解析一次后，紧随其后的偶发 NotSupported 不应截断 keyup
        assert!(!policy.is_protected(chromium_obs(0x500, 777), t0));
        let mut blip = chromium_obs(0x500, 777);
        blip.is_password = PasswordProperty::NotSupported;
        assert!(!policy.is_protected(blip, t0 + Duration::from_millis(20)));
    }

    #[test]
    fn recycled_hwnd_with_new_pid_gets_fresh_warmup() {
        let mut policy = FocusPolicy::new();
        let t0 = Instant::now();
        assert!(!policy.is_protected(chromium_obs(0x600, 1001), t0));

        // 同一 HWND 被新进程复用（例如 Electron 多轮冷启动测试）
        let mut new_proc_doc = chromium_obs(0x600, 1002);
        new_proc_doc.is_container = true;
        assert!(policy.is_protected(new_proc_doc, t0 + Duration::from_secs(5)));
    }
}
