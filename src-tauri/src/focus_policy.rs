// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Windows 焦点隐私策略（遮眼动画与按键公开独立判定）：
//! - 明确的密码框（单行 `ES_PASSWORD` 或 UIA `IsPassword == true`）无条件开启护盾与遮眼动画；
//! - 非 Chromium 控件（桌面、任务栏、资源管理器、终端、游戏、提权窗口、IDE/工控软件等）在
//!   `IsPassword` 为 `NotSupported` 或 UIA 不可用时绝不误触发遮眼；
//! - Chromium / Electron / WebView2 窗口：
//!   - 后台空转轮询与非文本按键（如 `Alt+Tab` 松键、方向键、快捷键）绝不因预热期、切窗过渡
//!     或瞬态 UIA 报错（例如中文输入法候选框关闭、切标签页）而主动拉起遮眼动画；
//!   - 仅在冷启动预热期收到真实文本输入按下时开启护盾以防护冷启动密码框首键，切窗过渡或瞬态
//!     UIA 抖动时静默抑制该单次存疑按键而不误闪遮眼；
//!   - 已经处于密码框护盾状态时，允许在短暂（500ms）瞬态 UIA 抖动内平滑保持护盾，超时或切窗
//!     即刻解除，绝不卡死在遮眼状态。

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use crate::keys::InputEvent;

pub const CHROMIUM_WARMUP: Duration = Duration::from_millis(2000);
pub const CHROMIUM_SWITCH_GUARD: Duration = Duration::from_millis(400);
pub const TRANSIENT_UIA_HOLD: Duration = Duration::from_millis(500);
pub const KEY_FRESHNESS: Duration = Duration::from_millis(100);
const MAX_KNOWN_CHROMIUM: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PasswordProperty {
    True,
    False,
    NotSupported,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FocusCheckKind {
    /// 后台周期轮询（当前没有按键事件到达）。
    Poll,
    /// 修饰键、导航键、功能键或按键抬起（例如 `Alt+Tab` 松键、`Ctrl`、`Esc`、方向键）。
    NonTextKey,
    /// 可输入字符或编辑键的按下事件（字母、数字、符号、空格、退格、IME 组合键等）。
    TextKeyDown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FocusDecision {
    /// Close the visual shield. This does not authorize a key name.
    Allow,
    /// 切窗过渡或瞬态 UIA 抖动：静默抑制本次存疑按键以防泄漏，但不拉起视觉遮眼动画。
    SuppressKeyQuietly,
    /// 明确密码框，或冷启动未解析 Chromium 窗口收到真实文本按键：开启系统护盾并遮眼。
    Shield,
}

#[derive(Clone, Copy, Debug)]
pub struct FocusObservation {
    /// 顶层前景窗口句柄（无顶层句柄时回退目标句柄），用于区分同一浏览器内的子控件切换与全新窗口。
    pub window_hwnd: usize,
    /// 顶层前景窗口所属 PID（兼容 WebView2 / 嵌入式 Chromium 宿主与渲染子进程不同 PID）。
    pub foreground_pid: u32,
    /// `GUITHREADINFO.hwndFocus` 是否有效（启动过渡期可能暂为空）。
    pub has_focus_hwnd: bool,
    pub is_chromium: bool,
    pub owner_pid: u32,
    /// UIA 是否成功获取到当前焦点元素。
    pub has_element: bool,
    pub element_pid: u32,
    pub has_keyboard_focus: bool,
    pub is_container: bool,
    pub is_password: PasswordProperty,
}

#[derive(Clone, Copy)]
pub enum FocusEvidence {
    ComUnavailable,
    AutomationUnavailable,
    QueryFailed(FocusObservation),
    Unknown,
    /// A worker observation cannot attest to password state at the input edge.
    Observed(FocusObservation),
    #[cfg(test)]
    ImmutableNonPasswordAtCapture(FocusObservation),
}

#[derive(Clone, Copy)]
pub struct FocusAssessment {
    pub decision: FocusDecision,
    verified_non_password: bool,
    anonymous_activity: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FocusStamp {
    pub foreground: usize,
    pub focused: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CaptureFocus(u64);

// One atomic word carries the generation and, when its low bit is set, an
// opaque ID for the exact non-password control verified in that generation.
pub struct FocusGeneration(AtomicU64);

impl FocusGeneration {
    const LAST: u64 = u64::MAX - 1;

    pub const fn new() -> Self {
        Self(AtomicU64::new(0))
    }

    pub fn capture(&self) -> CaptureFocus {
        CaptureFocus(self.0.load(Ordering::Acquire))
    }

    fn next(value: u64) -> u64 {
        (value & !1).saturating_add(2).min(Self::LAST)
    }

    pub fn invalidate(&self) {
        let mut old = self.capture().0;
        while let Err(current) = self.0.compare_exchange_weak(
            old,
            Self::next(old),
            Ordering::AcqRel,
            Ordering::Acquire,
        ) {
            old = current;
        }
    }

    #[cfg(test)]
    fn publish(&self, started: CaptureFocus) -> Option<CaptureFocus> {
        let next = Self::next(started.0);
        if next == Self::LAST {
            self.invalidate();
            return None;
        }
        let verified = next | 1;
        self.0
            .compare_exchange(started.0, verified, Ordering::AcqRel, Ordering::Acquire)
            .ok()?;
        Some(CaptureFocus(verified))
    }
}

#[cfg(test)]
#[derive(PartialEq, Eq)]
pub struct ControlIdentity {
    pub hwnds: FocusStamp,
    pub pid: u32,
    pub runtime_id: Vec<i32>,
}

#[cfg(test)]
#[derive(Default)]
pub struct VerifiedFocus(Option<(ControlIdentity, CaptureFocus)>);

#[cfg(test)]
impl VerifiedFocus {
    pub fn update(
        &mut self,
        generation: &FocusGeneration,
        started: CaptureFocus,
        identity: Option<ControlIdentity>,
        assessment: FocusAssessment,
    ) -> Option<CaptureFocus> {
        let Some(identity) = identity.filter(|identity| {
            assessment.verified_non_password
                && identity.hwnds.foreground != 0
                && identity.hwnds.focused != 0
                && identity.pid != 0
                && !identity.runtime_id.is_empty()
        }) else {
            if self.0.take().is_some() {
                generation.invalidate();
            }
            return None;
        };
        if generation.capture() != started {
            self.0 = None;
            return None;
        }
        if self
            .0
            .as_ref()
            .is_some_and(|(known, token)| *token == started && *known == identity)
        {
            return Some(started);
        }
        // A notification during the UIA query cannot be overwritten by its result.
        self.0 = None;
        let verified = generation.publish(started)?;
        self.0 = Some((identity, verified));
        Some(verified)
    }
}

pub type PublicPress = (u64, CaptureFocus);

pub struct KeyEdge {
    pub vk: u32,
    pub down: bool,
    pub press: u64,
    pub label: &'static str,
    pub captured: Instant,
    pub focus: CaptureFocus,
}

// Only the focus gate can construct a Windows keyboard event for this Bridge dispatch.
pub struct CheckedKey {
    edge: KeyEdge,
}

impl CheckedKey {
    pub fn into_event(self) -> (InputEvent, (u32, Instant)) {
        let KeyEdge {
            vk,
            down,
            label,
            captured,
            ..
        } = self.edge;
        (
            InputEvent::key(if down { "keydown" } else { "keyup" }, label),
            (vk, captured),
        )
    }
}

pub enum KeyDispatch {
    Named(CheckedKey),
    Reset,
    Suppress,
}

// The frozen desktop handler returns before counting or playing sound for an
// empty label. Use one non-key activity marker locally, never in the SSE wire
// event. Release it immediately so unrelated physical keys never share held state.
fn emit_desktop_keyboard_event(event: &InputEvent, mut emit: impl FnMut(&InputEvent)) {
    const ACTIVITY_MARKER: &str = "keyboard-activity";
    if event.kind == "keydown" && event.label.is_empty() {
        emit(&InputEvent::key("keydown", ACTIVITY_MARKER));
        emit(&InputEvent::key("keyup", ACTIVITY_MARKER));
    } else {
        emit(event);
    }
}

pub fn dispatch_windows_keyboard(
    bridge: &crate::bridge::BridgeState,
    dispatch: KeyDispatch,
    epochs_current: impl FnOnce() -> bool,
    emit_main: impl FnMut(&InputEvent),
) -> bool {
    bridge.dispatch_windows_input(dispatch, epochs_current, |event| {
        emit_desktop_keyboard_event(event, emit_main);
    })
}

#[cfg(target_os = "windows")]
pub fn is_text_input_vk(vk: u32) -> bool {
    matches!(
        vk,
        0x30..=0x39 | 0x41..=0x5A | 0x60..=0x6F | 0xBA..=0xC0 | 0xDB..=0xDF
            | 0xE2 | 0x20 | 0x08 | 0x2E | 0xE5
    )
}

pub fn public_edge<T: Copy + Eq>(last_down: &mut Option<T>, down: bool, press: T) -> bool {
    if down {
        *last_down = Some(press);
        true
    } else if *last_down == Some(press) {
        *last_down = None;
        true
    } else {
        false
    }
}

impl FocusAssessment {
    pub fn filter_key(
        self,
        edge: KeyEdge,
        current: Option<CaptureFocus>,
        now: Instant,
        last_down: &mut Option<PublicPress>,
    ) -> KeyDispatch {
        let press = (edge.press, edge.focus);
        let current_edge = self.decision == FocusDecision::Allow
            && current == Some(edge.focus)
            && now.saturating_duration_since(edge.captured) <= KEY_FRESHNESS;
        let allowed = current_edge
            && self.verified_non_password
            && edge.focus.0 & 1 != 0
            && last_down.is_none_or(|held| held.1 == edge.focus && (edge.down || held == press));
        if !allowed {
            return if last_down.take().is_some() {
                KeyDispatch::Reset
            } else if current_edge && self.anonymous_activity && edge.down {
                // Reuse the checked input gate, with no physical key identity or release.
                KeyDispatch::Named(CheckedKey {
                    edge: KeyEdge {
                        vk: 0,
                        press: 0,
                        label: "",
                        ..edge
                    },
                })
            } else {
                KeyDispatch::Suppress
            };
        }
        if public_edge(last_down, edge.down, press) {
            KeyDispatch::Named(CheckedKey { edge })
        } else {
            KeyDispatch::Suppress
        }
    }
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
    last_shield_window: Option<(usize, u32)>,
    transient_error_since: Option<Instant>,
}

impl FocusPolicy {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn assess(
        &mut self,
        evidence: FocusEvidence,
        kind: FocusCheckKind,
        currently_shielded: bool,
        now: Instant,
    ) -> FocusAssessment {
        let (obs, observed, immutable_at_capture) = match evidence {
            FocusEvidence::Observed(obs) => (obs, true, false),
            #[cfg(test)]
            FocusEvidence::ImmutableNonPasswordAtCapture(obs) => (obs, true, true),
            FocusEvidence::QueryFailed(obs) => (obs, false, false),
            FocusEvidence::Unknown
            | FocusEvidence::ComUnavailable
            | FocusEvidence::AutomationUnavailable => {
                self.reset_non_chromium();
                return FocusAssessment {
                    decision: if kind == FocusCheckKind::TextKeyDown {
                        FocusDecision::SuppressKeyQuietly
                    } else {
                        FocusDecision::Allow
                    },
                    verified_non_password: false,
                    anonymous_activity: false,
                };
            }
        };
        let observed_non_password = observed
            && obs.window_hwnd != 0
            && obs.foreground_pid != 0
            && obs.owner_pid != 0
            && obs.has_focus_hwnd
            && obs.has_element
            && obs.has_keyboard_focus
            && obs.element_pid != 0
            && (obs.element_pid == obs.owner_pid || obs.element_pid == obs.foreground_pid)
            && obs.is_password == PasswordProperty::False;
        let verified_non_password =
            observed_non_password && immutable_at_capture && !obs.is_container && !obs.is_chromium;
        let decision = self.evaluate(obs, kind, currently_shielded, now);
        FocusAssessment {
            decision: if kind == FocusCheckKind::TextKeyDown
                && !observed_non_password
                && decision == FocusDecision::Allow
            {
                FocusDecision::SuppressKeyQuietly
            } else {
                decision
            },
            verified_non_password,
            anonymous_activity: observed_non_password && !verified_non_password,
        }
    }

    /// 切离 Chromium（如桌面、无前景窗口、自身窗口或窗口已销毁）时重置瞬态切换状态。
    pub fn reset_non_chromium(&mut self) {
        self.active_chromium = None;
        self.last_shield_window = None;
        self.transient_error_since = None;
    }

    pub fn evaluate(
        &mut self,
        obs: FocusObservation,
        kind: FocusCheckKind,
        currently_shielded: bool,
        now: Instant,
    ) -> FocusDecision {
        let win_pid = if obs.foreground_pid != 0 {
            obs.foreground_pid
        } else {
            obs.owner_pid
        };

        // 1. 明确密码框：无条件立即开启护盾与遮眼。
        if obs.is_password == PasswordProperty::True {
            self.last_shield_window = if obs.window_hwnd != 0 {
                Some((obs.window_hwnd, win_pid))
            } else {
                None
            };
            self.transient_error_since = None;
            return FocusDecision::Shield;
        }

        // 2. Non-Chromium uncertainty never triggers the visual shield.
        if !obs.is_chromium {
            self.reset_non_chromium();
            return FocusDecision::Allow;
        }

        // 3. 窗口句柄或 PID 无效（窗口关闭瞬间等）：轮询直接放行，存疑按键静默抑制不闪遮眼。
        if obs.window_hwnd == 0 || win_pid == 0 {
            self.transient_error_since = None;
            return match kind {
                FocusCheckKind::Poll => FocusDecision::Allow,
                FocusCheckKind::NonTextKey | FocusCheckKind::TextKeyDown => {
                    FocusDecision::SuppressKeyQuietly
                }
            };
        }

        let key = (obs.window_hwnd, win_pid);
        let active_since = match self.active_chromium {
            Some((prev, since)) if prev == key => since,
            _ => {
                self.active_chromium = Some((key, now));
                now
            }
        };
        let is_switching = now.saturating_duration_since(active_since) < CHROMIUM_SWITCH_GUARD;

        let idx = if let Some(pos) = self
            .known_chromium
            .iter()
            .position(|entry| entry.key == key)
        {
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
        let pid_matches = obs.has_element
            && (obs.element_pid == obs.owner_pid
                || (obs.foreground_pid != 0 && obs.element_pid == obs.foreground_pid));

        // 4. Chromium 瞬态 UIA 查询失败（例如中文 IME 候选框消失、切标签页、DOM 重绘）：
        //    - 未在密码框时绝不因 UIA 报错主动拉起遮眼；
        //    - 已在同窗口密码框内时仅短暂保持护盾（<= 500ms），避免抖动脱保且绝不卡死。
        if !obs.has_element {
            if currently_shielded && self.last_shield_window == Some(key) {
                let first_err = *self.transient_error_since.get_or_insert(now);
                if now.saturating_duration_since(first_err) < TRANSIENT_UIA_HOLD {
                    return FocusDecision::Shield;
                }
                self.last_shield_window = None;
                self.transient_error_since = None;
                return FocusDecision::Allow;
            }
            self.transient_error_since = None;
            return match kind {
                FocusCheckKind::Poll => FocusDecision::Allow,
                FocusCheckKind::TextKeyDown if is_warming => {
                    self.last_shield_window = Some(key);
                    FocusDecision::Shield
                }
                FocusCheckKind::TextKeyDown | FocusCheckKind::NonTextKey => {
                    FocusDecision::SuppressKeyQuietly
                }
            };
        }

        self.transient_error_since = None;

        // 5. 焦点句柄未就绪 / 跨进程陈旧 UIA 焦点 / 缺少键盘焦点：
        if !obs.has_focus_hwnd || !pid_matches || !obs.has_keyboard_focus {
            if currently_shielded
                && self.last_shield_window == Some(key)
                && (is_warming || is_switching)
            {
                return FocusDecision::Shield;
            }
            if is_warming || is_switching {
                return match kind {
                    FocusCheckKind::Poll => FocusDecision::Allow,
                    FocusCheckKind::TextKeyDown if is_warming => {
                        self.last_shield_window = Some(key);
                        FocusDecision::Shield
                    }
                    FocusCheckKind::TextKeyDown | FocusCheckKind::NonTextKey => {
                        FocusDecision::SuppressKeyQuietly
                    }
                };
            }
            self.last_shield_window = None;
            return FocusDecision::Allow;
        }

        // 6. 同进程容器节点（Document/Window/Pane/Custom）或 IsPassword == NotSupported：
        if obs.is_container || obs.is_password == PasswordProperty::NotSupported {
            if currently_shielded && self.last_shield_window == Some(key) && is_warming {
                return FocusDecision::Shield;
            }
            if is_warming {
                return match kind {
                    FocusCheckKind::Poll => FocusDecision::Allow,
                    FocusCheckKind::TextKeyDown => {
                        self.last_shield_window = Some(key);
                        FocusDecision::Shield
                    }
                    FocusCheckKind::NonTextKey => FocusDecision::SuppressKeyQuietly,
                };
            }
            self.last_shield_window = None;
            return FocusDecision::Allow;
        }

        // 7. 已明确解析到同进程具体非密码控件（普通 Edit/Button/Link 等）。
        entry.resolved = true;
        self.last_shield_window = None;
        FocusDecision::Allow
    }
}

#[cfg(test)]
mod dispatch_tests {
    use super::*;
    use crate::{bridge::BridgeState, custom_pets::CustomPetsStore};
    use serde_json::{json, Value};
    use std::cell::Cell;
    use std::sync::Arc;

    const FOCUS: FocusStamp = FocusStamp {
        foreground: 1,
        focused: 2,
    };

    fn observation() -> FocusObservation {
        FocusObservation {
            window_hwnd: FOCUS.foreground,
            foreground_pid: 42,
            has_focus_hwnd: true,
            is_chromium: false,
            owner_pid: 42,
            has_element: true,
            element_pid: 42,
            has_keyboard_focus: true,
            is_container: false,
            is_password: PasswordProperty::False,
        }
    }

    fn immutable_observation() -> FocusEvidence {
        FocusEvidence::ImmutableNonPasswordAtCapture(observation())
    }

    fn control(runtime_id: i32) -> ControlIdentity {
        ControlIdentity {
            hwnds: FOCUS,
            pid: 42,
            runtime_id: vec![42, runtime_id],
        }
    }

    fn verify(
        focus: &mut VerifiedFocus,
        generation: &FocusGeneration,
        assessment: FocusAssessment,
        runtime_id: i32,
    ) -> Option<CaptureFocus> {
        focus.update(
            generation,
            generation.capture(),
            Some(control(runtime_id)),
            assessment,
        )
    }

    fn key(down: bool, captured: Instant, focus: CaptureFocus) -> KeyEdge {
        KeyEdge {
            vk: 65,
            down,
            press: 1,
            label: "a",
            captured,
            focus,
        }
    }

    fn dispatch(bridge: &BridgeState, edge: KeyDispatch, main: &mut Vec<Value>) {
        bridge.dispatch_windows_input(
            edge,
            || true,
            |event| main.push(serde_json::to_value(event).unwrap()),
        );
    }

    #[test]
    fn fresh_stable_text_with_unavailable_uia_never_names_a_key_at_either_sink() {
        let dir = tempfile::tempdir().unwrap();
        let bridge = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        bridge.set_privacy(None, false);
        let (http_snapshot, sse) = bridge.subscribe_for_test().unwrap();
        assert_eq!(http_snapshot["privacy"], false);
        assert!(!bridge.is_shield_active());
        let now = Instant::now();
        let mut policy = FocusPolicy::new();
        let mut main = Vec::new();
        let safe = observation();
        let safe_assessment = policy.assess(
            immutable_observation(),
            FocusCheckKind::Poll,
            false,
            now,
        );
        let generation = FocusGeneration::new();
        let capture = verify(&mut VerifiedFocus::default(), &generation, safe_assessment, 1)
            .unwrap();
        let now = now + CHROMIUM_WARMUP;
        for evidence in [
            FocusEvidence::AutomationUnavailable,
            FocusEvidence::ComUnavailable,
            FocusEvidence::QueryFailed(FocusObservation {
                has_element: false,
                ..safe
            }),
            FocusEvidence::Unknown,
            FocusEvidence::Observed(FocusObservation {
                is_password: PasswordProperty::NotSupported,
                ..safe
            }),
            FocusEvidence::Observed(FocusObservation {
                is_container: true,
                is_chromium: true,
                ..safe
            }),
            FocusEvidence::Observed(FocusObservation {
                has_keyboard_focus: false,
                ..safe
            }),
            FocusEvidence::Observed(FocusObservation {
                element_pid: 99,
                ..safe
            }),
            FocusEvidence::Observed(FocusObservation {
                has_focus_hwnd: false,
                is_chromium: false,
                ..safe
            }),
        ] {
            let mut press = None;
            for (down, kind) in [
                (true, FocusCheckKind::TextKeyDown),
                (false, FocusCheckKind::NonTextKey),
            ] {
                let assessment = policy.assess(evidence, kind, false, now);
                if down {
                    assert_ne!(assessment.decision, FocusDecision::Allow);
                }
                dispatch(
                    &bridge,
                    assessment.filter_key(key(down, now, capture), Some(capture), now, &mut press),
                    &mut main,
                );
            }
            assert_eq!(press, None);
        }
        assert!(main.is_empty(), "no input event in main");
        assert_eq!(sse.try_recv(), Err(std::sync::mpsc::TryRecvError::Empty));
    }

    #[test]
    fn checked_key_with_stale_queue_shield_or_focus_epoch_reaches_neither_sink() {
        let dir = tempfile::tempdir().unwrap();
        let bridge = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        let (_, events) = bridge.subscribe_for_test().unwrap();
        let now = Instant::now();
        let before_shield = bridge.shield_generation();
        let safe = FocusPolicy::new().assess(
            immutable_observation(),
            FocusCheckKind::TextKeyDown,
            false,
            now,
        );
        let generation = FocusGeneration::new();
        let capture = verify(&mut VerifiedFocus::default(), &generation, safe, 1).unwrap();
        bridge.set_system_shield(None, true);
        bridge.set_system_shield(None, false);
        assert_eq!(events.try_iter().count(), 2);
        for (queue_current, captured_shield) in
            [(false, bridge.shield_generation()), (true, before_shield)]
        {
            let edge = safe.filter_key(key(true, now, capture), Some(capture), now, &mut None);
            assert!(matches!(edge, KeyDispatch::Named(_)));
            assert!(!bridge.dispatch_windows_input(
                edge,
                || queue_current && captured_shield == bridge.shield_generation(),
                |_| panic!("stale keyboard edge reached the main window"),
            ));
        }
        let edge = safe.filter_key(key(true, now, capture), Some(capture), now, &mut None);
        assert!(matches!(edge, KeyDispatch::Named(_)));
        generation.invalidate();
        assert!(!bridge.dispatch_windows_input(
            edge,
            || generation.capture() == capture,
            |_| panic!("revoked focus proof reached the main window"),
        ));
        assert_eq!(events.try_recv(), Err(std::sync::mpsc::TryRecvError::Empty));
    }

    #[test]
    fn only_verified_non_password_focus_names_text_and_private_release_is_anonymous() {
        let dir = tempfile::tempdir().unwrap();
        let bridge = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        bridge.set_privacy(None, false);
        let (_, sse) = bridge.subscribe_for_test().unwrap();
        let now = Instant::now();
        let mut policy = FocusPolicy::new();
        let mut press = None;
        let mut main = Vec::new();
        let safe = policy.assess(
            immutable_observation(),
            FocusCheckKind::TextKeyDown,
            false,
            now,
        );
        let generation = FocusGeneration::new();
        let mut focus = VerifiedFocus::default();
        let capture = verify(&mut focus, &generation, safe, 1).unwrap();
        for (down, kind) in [(true, "keydown"), (false, "keyup"), (true, "keydown")] {
            dispatch(
                &bridge,
                safe.filter_key(key(down, now, capture), Some(capture), now, &mut press),
                &mut main,
            );
            let expected = json!({"kind": kind, "label": "a"});
            assert_eq!(main.last(), Some(&expected));
            assert_eq!(
                serde_json::from_str::<Value>(&sse.try_recv().unwrap()).unwrap()["payload"],
                expected
            );
        }

        let private = policy.assess(
            FocusEvidence::Observed(FocusObservation {
                is_password: PasswordProperty::True,
                ..observation()
            }),
            FocusCheckKind::NonTextKey,
            false,
            now,
        );
        assert_eq!(private.decision, FocusDecision::Shield);
        dispatch(
            &bridge,
            private.filter_key(key(false, now, capture), None, now, &mut press),
            &mut main,
        );
        let reset = json!({"kind": "reset-keyboard", "label": ""});
        assert_eq!(main.last(), Some(&reset));
        assert_eq!(
            serde_json::from_str::<Value>(&sse.try_recv().unwrap()).unwrap()["payload"],
            reset
        );
        let count = main.len();
        generation.invalidate();
        let next = verify(&mut focus, &generation, safe, 2).unwrap();
        for (decision, focus, checked_at) in [
            (private, None, now),
            (safe, Some(capture), now + Duration::from_millis(101)),
            (safe, Some(next), now),
        ] {
            dispatch(
                &bridge,
                decision.filter_key(key(true, now, capture), focus, checked_at, &mut press),
                &mut main,
            );
        }
        assert_eq!(main.len(), count);
        assert!(sse.try_recv().is_err());
    }

    #[test]
    fn in_place_password_round_trip_without_focus_notifications_never_names_keys_at_either_sink() {
        let dir = tempfile::tempdir().unwrap();
        let bridge = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        bridge.set_privacy(None, false);
        let (initial, sse) = bridge.subscribe_for_test().unwrap();
        assert_eq!(initial["privacy"], false);
        assert!(!bridge.is_shield_active());
        let shield_epoch = bridge.shield_generation();
        let now = Instant::now();
        let generation = FocusGeneration::new();
        let mut focus = VerifiedFocus::default();
        let mut policy = FocusPolicy::new();
        let password = Cell::new(PasswordProperty::False);
        let observe_edit = || {
            FocusEvidence::Observed(FocusObservation {
                is_password: password.get(),
                ..observation()
            })
        };

        let plain = policy.assess(observe_edit(), FocusCheckKind::Poll, false, now);
        let initial_permit = verify(&mut focus, &generation, plain, 1);
        let before_toggle = generation.capture();

        // The focused native edit, including its PID, HWNDs and RuntimeId,
        // stays put. The worker does not run while the field is masked.
        password.set(PasswordProperty::True);
        let captured = [(65, "a"), (0x10, "shift")].map(|(vk, label)| {
            assert_eq!(password.get(), PasswordProperty::True);
            [true, false].map(|down| KeyEdge {
                vk,
                label,
                ..key(down, now, generation.capture())
            })
        });
        password.set(PasswordProperty::False);

        let mut main = Vec::new();
        let checked_at = now + Duration::from_millis(1);
        for [down, up] in captured {
            let kind = if down.vk == 65 {
                FocusCheckKind::TextKeyDown
            } else {
                FocusCheckKind::NonTextKey
            };
            let mut held = None;
            for (kind, edge) in [(kind, down), (FocusCheckKind::NonTextKey, up)] {
                assert_eq!(edge.focus, before_toggle);
                let assessment = policy.assess(observe_edit(), kind, false, checked_at);
                let permit = verify(&mut focus, &generation, assessment, 1);
                assert_eq!(permit, initial_permit);
                let current = generation.capture();
                assert_eq!(current, before_toggle);
                assert!(dispatch_windows_keyboard(
                    &bridge,
                    assessment.filter_key(edge, Some(current), checked_at, &mut held),
                    || generation.capture() == current
                        && bridge.shield_generation() == shield_epoch,
                    |event| main.push(serde_json::to_value(event).unwrap()),
                ));
            }
            assert_eq!(held, None);
        }

        assert_eq!(initial_permit, None);
        let local_activity = [
            json!({"kind": "keydown", "label": "keyboard-activity"}),
            json!({"kind": "keyup", "label": "keyboard-activity"}),
        ];
        assert_eq!(main, [local_activity.clone(), local_activity].concat());
        let anonymous = json!({"type": "input", "payload": {"kind": "keydown", "label": ""}});
        assert_eq!(
            sse.try_iter()
                .map(|event| serde_json::from_str::<Value>(&event).unwrap())
                .collect::<Vec<_>>(),
            [anonymous.clone(), anonymous],
        );
    }

    #[test]
    fn same_hwnds_password_capture_cannot_use_the_new_controls_runtime_id() {
        let dir = tempfile::tempdir().unwrap();
        let bridge = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        bridge.set_privacy(None, false);
        let (_, sse) = bridge.subscribe_for_test().unwrap();
        let mut main = Vec::new();
        let now = Instant::now();
        let mut policy = FocusPolicy::new();
        let mut focus = VerifiedFocus::default();
        let generation = FocusGeneration::new();
        let safe = policy.assess(
            immutable_observation(),
            FocusCheckKind::Poll,
            false,
            now,
        );
        let before_change = verify(&mut focus, &generation, safe, 1).unwrap();
        generation.invalidate();
        let private = policy.assess(
            FocusEvidence::Observed(FocusObservation {
                is_password: PasswordProperty::True,
                ..observation()
            }),
            FocusCheckKind::Poll,
            false,
            now,
        );
        assert_eq!(verify(&mut focus, &generation, private, 2), None);
        let password_capture = generation.capture();
        assert_ne!(password_capture, before_change);

        generation.invalidate();
        let after_change = verify(&mut focus, &generation, safe, 3).unwrap();
        assert_ne!(after_change, password_capture);
        for captured in [password_capture, before_change] {
            dispatch(
                &bridge,
                safe.filter_key(
                    key(true, now, captured),
                    Some(after_change),
                    now + Duration::from_millis(40),
                    &mut None,
                ),
                &mut main,
            );
        }
        assert!(main.is_empty());
        assert_eq!(sse.try_recv(), Err(std::sync::mpsc::TryRecvError::Empty));
    }

    #[test]
    fn missing_capture_proof_cannot_be_backfilled_after_focus_verification() {
        let dir = tempfile::tempdir().unwrap();
        let bridge = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        bridge.set_privacy(None, false);
        let (_, sse) = bridge.subscribe_for_test().unwrap();
        let mut main = Vec::new();
        let now = Instant::now();
        let generation = FocusGeneration::new();
        let missing = generation.capture();
        let safe = FocusPolicy::new().assess(
            immutable_observation(),
            FocusCheckKind::TextKeyDown,
            false,
            now,
        );
        let current = verify(&mut VerifiedFocus::default(), &generation, safe, 1).unwrap();
        dispatch(
            &bridge,
            safe.filter_key(
                key(true, now, missing),
                Some(current),
                now + Duration::from_millis(1),
                &mut None,
            ),
            &mut main,
        );
        assert!(main.is_empty());
        assert_eq!(sse.try_recv(), Err(std::sync::mpsc::TryRecvError::Empty));
    }

    #[test]
    fn uia_unavailable_suppresses_fresh_shift_tab_and_enter_edges_at_both_sinks() {
        let dir = tempfile::tempdir().unwrap();
        let bridge = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        bridge.set_privacy(None, false);
        let (_, sse) = bridge.subscribe_for_test().unwrap();
        let mut main = Vec::new();
        let now = Instant::now();
        let mut policy = FocusPolicy::new();
        let generation = FocusGeneration::new();
        let safe = policy.assess(
            immutable_observation(),
            FocusCheckKind::Poll,
            false,
            now,
        );
        let mut focus = VerifiedFocus::default();
        let before_loss = verify(&mut focus, &generation, safe, 1).unwrap();
        let unavailable = policy.assess(
            FocusEvidence::AutomationUnavailable,
            FocusCheckKind::NonTextKey,
            false,
            now,
        );
        let current = verify(&mut focus, &generation, unavailable, 1);
        assert_eq!(current, None);
        for (vk, label) in [(0x10, "shift"), (0x09, "tab"), (0x0d, "enter")] {
            let mut held = None;
            for down in [true, false] {
                let edge = KeyEdge {
                    vk,
                    label,
                    ..key(down, now, before_loss)
                };
                dispatch(
                    &bridge,
                    unavailable.filter_key(edge, current, now, &mut held),
                    &mut main,
                );
            }
            assert_eq!(held, None);
        }
        assert!(main.is_empty());
        assert_eq!(sse.try_recv(), Err(std::sync::mpsc::TryRecvError::Empty));
    }

    #[test]
    fn publicly_held_non_text_key_only_resets_after_loss_switch_password_or_expiry() {
        let dir = tempfile::tempdir().unwrap();
        let bridge = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        bridge.set_privacy(None, false);
        let (_, sse) = bridge.subscribe_for_test().unwrap();
        let mut policy = FocusPolicy::new();
        let now = Instant::now();
        let safe = policy.assess(
            immutable_observation(),
            FocusCheckKind::NonTextKey,
            false,
            now,
        );
        let unavailable = policy.assess(
            FocusEvidence::ComUnavailable,
            FocusCheckKind::NonTextKey,
            false,
            now,
        );
        let private = policy.assess(
            FocusEvidence::Observed(FocusObservation {
                is_password: PasswordProperty::True,
                ..observation()
            }),
            FocusCheckKind::NonTextKey,
            false,
            now,
        );
        let generation = FocusGeneration::new();
        let mut focus = VerifiedFocus::default();
        let original = verify(&mut focus, &generation, safe, 1).unwrap();
        // This represents a runtime-ID change first detected by the live query,
        // even if the provider's FocusChanged notification has not arrived.
        let switched = verify(&mut focus, &generation, safe, 2).unwrap();
        assert_ne!(switched, original);
        let shift = |down, capture| KeyEdge {
            vk: 0x10,
            label: "shift",
            ..key(down, now, capture)
        };
        for (assessment, capture, current, checked_at) in [
            (unavailable, original, None, now),
            (private, original, None, now),
            (safe, switched, Some(switched), now),
            (
                safe,
                original,
                Some(original),
                now + KEY_FRESHNESS + Duration::from_millis(1),
            ),
        ] {
            let mut main = Vec::new();
            let mut held = None;
            dispatch(
                &bridge,
                safe.filter_key(shift(true, original), Some(original), now, &mut held),
                &mut main,
            );
            dispatch(
                &bridge,
                assessment.filter_key(shift(false, capture), current, checked_at, &mut held),
                &mut main,
            );
            let expected = [
                json!({"kind": "keydown", "label": "shift"}),
                json!({"kind": "reset-keyboard", "label": ""}),
            ];
            assert_eq!(held, None);
            assert_eq!(main, expected);
            assert_eq!(
                sse.try_iter()
                    .map(|event| serde_json::from_str::<Value>(&event).unwrap()["payload"].clone())
                    .collect::<Vec<_>>(),
                expected
            );
        }
    }

    #[test]
    fn focus_notification_during_verification_revokes_even_an_unchanged_runtime_id() {
        let generation = FocusGeneration::new();
        let mut focus = VerifiedFocus::default();
        let safe = FocusPolicy::new().assess(
            immutable_observation(),
            FocusCheckKind::Poll,
            false,
            Instant::now(),
        );
        let started = verify(&mut focus, &generation, safe, 1).unwrap();
        generation.invalidate();
        assert_eq!(
            focus.update(&generation, started, Some(control(1)), safe),
            None
        );
        assert_ne!(generation.capture(), started);
        let reverified = verify(&mut focus, &generation, safe, 1).unwrap();
        assert_ne!(reverified, started);
        assert_eq!(generation.capture(), reverified);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chromium_obs(window_hwnd: usize, pid: u32) -> FocusObservation {
        FocusObservation {
            window_hwnd,
            foreground_pid: pid,
            has_focus_hwnd: true,
            is_chromium: true,
            owner_pid: pid,
            has_element: true,
            element_pid: pid,
            has_keyboard_focus: true,
            is_container: false,
            is_password: PasswordProperty::False,
        }
    }

    fn non_chromium_obs(window_hwnd: usize, pid: u32) -> FocusObservation {
        FocusObservation {
            window_hwnd,
            foreground_pid: pid,
            has_focus_hwnd: true,
            is_chromium: false,
            owner_pid: pid,
            has_element: true,
            element_pid: pid,
            has_keyboard_focus: true,
            is_container: false,
            is_password: PasswordProperty::NotSupported,
        }
    }

    #[test]
    fn non_chromium_not_supported_or_missing_uia_never_false_triggers_shield() {
        let mut policy = FocusPolicy::new();
        let t0 = Instant::now();

        let terminal = non_chromium_obs(0x100, 42);
        assert_eq!(
            policy.evaluate(terminal, FocusCheckKind::Poll, false, t0),
            FocusDecision::Allow
        );
        assert_eq!(
            policy.evaluate(terminal, FocusCheckKind::TextKeyDown, false, t0),
            FocusDecision::Allow
        );

        // Elevated app / game / desktop where UIA GetFocusedElement fails
        let mut no_uia = terminal;
        no_uia.has_element = false;
        assert_eq!(
            policy.evaluate(no_uia, FocusCheckKind::Poll, false, t0),
            FocusDecision::Allow
        );
        assert_eq!(
            policy.evaluate(no_uia, FocusCheckKind::TextKeyDown, false, t0),
            FocusDecision::Allow
        );

        // Real WPF/WinForms password box still shields immediately
        let mut wpf_password = terminal;
        wpf_password.is_password = PasswordProperty::True;
        assert_eq!(
            policy.evaluate(wpf_password, FocusCheckKind::Poll, false, t0),
            FocusDecision::Shield
        );
    }

    #[test]
    fn opening_or_switching_chromium_does_not_cover_eyes_during_idle_or_alt_tab() {
        let mut policy = FocusPolicy::new();
        let t0 = Instant::now();

        // 1. Opening a brand-new Chrome/Electron window on a normal webpage (Document):
        //    Idle polling must NEVER falsely raise eye-covering during warmup!
        let mut doc = chromium_obs(0x300, 500);
        doc.is_container = true;
        assert_eq!(
            policy.evaluate(doc, FocusCheckKind::Poll, false, t0),
            FocusDecision::Allow
        );
        assert_eq!(
            policy.evaluate(
                doc,
                FocusCheckKind::Poll,
                false,
                t0 + Duration::from_millis(500)
            ),
            FocusDecision::Allow
        );

        // Non-text key (e.g. Alt+Tab release or ArrowDown) must not flash visual eye-covering
        assert_eq!(
            policy.evaluate(
                doc,
                FocusCheckKind::NonTextKey,
                false,
                t0 + Duration::from_millis(600)
            ),
            FocusDecision::SuppressKeyQuietly
        );

        // 2. After warmup, browsing and typing on Document are completely unobstructed
        assert_eq!(
            policy.evaluate(
                doc,
                FocusCheckKind::TextKeyDown,
                false,
                t0 + CHROMIUM_WARMUP
            ),
            FocusDecision::Allow
        );

        // 3. Switch away to non-Chromium app, then Alt+Tab back into Chrome with stale PID:
        //    Idle poll allows; immediate key during 400ms switch guard is quietly suppressed
        //    without flashing eye-covering; once UIA catches up it delivers normally.
        let t1 = t0 + Duration::from_secs(10);
        assert_eq!(
            policy.evaluate(
                non_chromium_obs(0x400, 600),
                FocusCheckKind::Poll,
                false,
                t1
            ),
            FocusDecision::Allow
        );
        let mut stale_switch = doc;
        stale_switch.element_pid = 600;
        assert_eq!(
            policy.evaluate(
                stale_switch,
                FocusCheckKind::Poll,
                false,
                t1 + Duration::from_millis(10)
            ),
            FocusDecision::Allow
        );
        assert_eq!(
            policy.evaluate(
                stale_switch,
                FocusCheckKind::TextKeyDown,
                false,
                t1 + Duration::from_millis(15)
            ),
            FocusDecision::SuppressKeyQuietly
        );
        assert_eq!(
            policy.evaluate(
                doc,
                FocusCheckKind::TextKeyDown,
                false,
                t1 + Duration::from_millis(30)
            ),
            FocusDecision::Allow
        );
    }

    #[test]
    fn electron_cold_password_is_protected_on_first_keystroke_before_uia_resolves() {
        let mut policy = FocusPolicy::new();
        let t0 = Instant::now();

        // Start from ordinary WinForms field
        assert_eq!(
            policy.evaluate(
                non_chromium_obs(0x10, 1),
                FocusCheckKind::TextKeyDown,
                false,
                t0
            ),
            FocusDecision::Allow
        );

        // Brand-new Electron password window opens; UIA temporarily reports Document / NotSupported / stale PID
        let mut doc = chromium_obs(0x200, 999);
        doc.is_container = true;
        // First real character typed during cold-start warmup MUST shield immediately (0 leaked keys)
        assert_eq!(
            policy.evaluate(
                doc,
                FocusCheckKind::TextKeyDown,
                false,
                t0 + Duration::from_millis(50)
            ),
            FocusDecision::Shield
        );
        // Subsequent poll while still warming holds the active shield smoothly (no flicker)
        assert_eq!(
            policy.evaluate(
                doc,
                FocusCheckKind::Poll,
                true,
                t0 + Duration::from_millis(130)
            ),
            FocusDecision::Shield
        );

        let mut not_supported = chromium_obs(0x200, 999);
        not_supported.is_password = PasswordProperty::NotSupported;
        assert_eq!(
            policy.evaluate(
                not_supported,
                FocusCheckKind::TextKeyDown,
                true,
                t0 + Duration::from_millis(160)
            ),
            FocusDecision::Shield
        );

        // UIA resolves password Edit -> stays shielded
        let mut pwd_edit = chromium_obs(0x200, 999);
        pwd_edit.is_password = PasswordProperty::True;
        assert_eq!(
            policy.evaluate(
                pwd_edit,
                FocusCheckKind::Poll,
                true,
                t0 + Duration::from_millis(600)
            ),
            FocusDecision::Shield
        );

        // Tab to ordinary Edit -> immediately clears shield
        assert_eq!(
            policy.evaluate(
                chromium_obs(0x200, 999),
                FocusCheckKind::Poll,
                true,
                t0 + Duration::from_millis(900)
            ),
            FocusDecision::Allow
        );
    }

    #[test]
    fn transient_uia_error_never_raises_shield_and_never_sticks_shield() {
        let mut policy = FocusPolicy::new();
        let t0 = Instant::now();

        // Settled Chrome window
        assert_eq!(
            policy.evaluate(chromium_obs(0x500, 777), FocusCheckKind::Poll, false, t0),
            FocusDecision::Allow
        );

        // Transient UIA_E_ELEMENTNOTAVAILABLE (e.g. Chinese IME commit / tab switch) while NOT shielded
        let mut missing = chromium_obs(0x500, 777);
        missing.has_element = false;
        assert_eq!(
            policy.evaluate(
                missing,
                FocusCheckKind::Poll,
                false,
                t0 + Duration::from_millis(50)
            ),
            FocusDecision::Allow
        );
        assert_eq!(
            policy.evaluate(
                missing,
                FocusCheckKind::TextKeyDown,
                false,
                t0 + Duration::from_millis(60)
            ),
            FocusDecision::SuppressKeyQuietly
        );

        // Inside a real password box, a brief transient UIA error holds the shield...
        let mut pwd = chromium_obs(0x500, 777);
        pwd.is_password = PasswordProperty::True;
        assert_eq!(
            policy.evaluate(
                pwd,
                FocusCheckKind::Poll,
                false,
                t0 + Duration::from_secs(1)
            ),
            FocusDecision::Shield
        );
        assert_eq!(
            policy.evaluate(
                missing,
                FocusCheckKind::Poll,
                true,
                t0 + Duration::from_millis(1100)
            ),
            FocusDecision::Shield
        );
        // ...but persistent UIA failure clears after TRANSIENT_UIA_HOLD so it never gets stuck
        assert_eq!(
            policy.evaluate(
                missing,
                FocusCheckKind::Poll,
                true,
                t0 + Duration::from_millis(1100) + TRANSIENT_UIA_HOLD
            ),
            FocusDecision::Allow
        );
    }

    #[test]
    fn webview2_host_and_child_pid_both_match_and_resolve() {
        let mut policy = FocusPolicy::new();
        let t0 = Instant::now();
        // Host foreground PID = 1000, WebView2 child HWND PID = 2000, UIA element reports host PID 1000
        let obs = FocusObservation {
            window_hwnd: 0x700,
            foreground_pid: 1000,
            has_focus_hwnd: true,
            is_chromium: true,
            owner_pid: 2000,
            has_element: true,
            element_pid: 1000,
            has_keyboard_focus: true,
            is_container: false,
            is_password: PasswordProperty::False,
        };
        assert_eq!(
            policy.evaluate(obs, FocusCheckKind::TextKeyDown, false, t0),
            FocusDecision::Allow
        );
    }

    #[test]
    fn webview2_host_and_child_focus_share_known_chromium_entry() {
        let mut policy = FocusPolicy::new();
        let t0 = Instant::now();

        // 1. 先在宿主顶层窗口内解析为普通非密码控件（foreground_pid == owner_pid == 1000）
        let host_obs = FocusObservation {
            window_hwnd: 0x710,
            foreground_pid: 1000,
            has_focus_hwnd: true,
            is_chromium: true,
            owner_pid: 1000,
            has_element: true,
            element_pid: 1000,
            has_keyboard_focus: true,
            is_container: false,
            is_password: PasswordProperty::False,
        };
        assert_eq!(
            policy.evaluate(host_obs, FocusCheckKind::Poll, false, t0),
            FocusDecision::Allow
        );
        assert_eq!(policy.known_chromium.len(), 1);

        // 2. 焦点切入同窗口内嵌 WebView2 子 HWND（owner_pid 变为 2000，foreground_pid 仍为 1000），
        //    即使瞬时命中容器节点也应复用同一 known_chromium 记录，不重复冷启动预热遮眼。
        let child_container = FocusObservation {
            window_hwnd: 0x710,
            foreground_pid: 1000,
            has_focus_hwnd: true,
            is_chromium: true,
            owner_pid: 2000,
            has_element: true,
            element_pid: 2000,
            has_keyboard_focus: true,
            is_container: true,
            is_password: PasswordProperty::False,
        };
        assert_eq!(
            policy.evaluate(
                child_container,
                FocusCheckKind::TextKeyDown,
                false,
                t0 + Duration::from_millis(50)
            ),
            FocusDecision::Allow
        );
        assert_eq!(policy.known_chromium.len(), 1);
    }

    #[test]
    fn recycled_hwnd_with_new_pid_gets_fresh_warmup() {
        let mut policy = FocusPolicy::new();
        let t0 = Instant::now();
        assert_eq!(
            policy.evaluate(chromium_obs(0x600, 1001), FocusCheckKind::Poll, false, t0),
            FocusDecision::Allow
        );

        let mut new_proc_doc = chromium_obs(0x600, 1002);
        new_proc_doc.is_container = true;
        // Idle poll still doesn't falsely cover eyes, but a real keystroke during cold warmup shields!
        assert_eq!(
            policy.evaluate(
                new_proc_doc,
                FocusCheckKind::Poll,
                false,
                t0 + Duration::from_secs(5)
            ),
            FocusDecision::Allow
        );
        assert_eq!(
            policy.evaluate(
                new_proc_doc,
                FocusCheckKind::TextKeyDown,
                false,
                t0 + Duration::from_secs(5)
            ),
            FocusDecision::Shield
        );
    }
}
