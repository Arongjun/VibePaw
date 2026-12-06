// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Windows 全局输入监听：低级钩子（WH_KEYBOARD_LL / WH_MOUSE_LL）。
//!
//! 钩子回调运行在系统输入关键路径上：回调内仅做无锁节流与去重，
//! 通过有界 channel 异步投递给后台线程执行命中测试和 Tauri IPC，避免拖慢全局鼠标与键盘。

use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU32, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::Foundation::{LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetCursorPos, GetForegroundWindow, GetGUIThreadInfo, GetMessageW, GetWindowLongW,
    SetWindowsHookExW, TranslateMessage, GUITHREADINFO, GWL_STYLE, KBDLLHOOKSTRUCT,
    MSLLHOOKSTRUCT, MSG, WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_KEYUP, WM_LBUTTONDOWN,
    WM_LBUTTONUP, WM_MOUSEMOVE, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
};

use crate::bridge::BridgeState;
use crate::keys::{win_label, InputEvent};

const ES_PASSWORD: i32 = 0x0020;

// Construct and use each UIA client on its own MTA worker, outside the low-level hook.
struct FocusPrivacy {
    automation: Option<windows::Win32::UI::Accessibility::IUIAutomation>,
    initialized: bool,
}

impl FocusPrivacy {
    fn new() -> Self {
        use windows::Win32::{System::Com::*, UI::Accessibility::CUIAutomation};
        unsafe {
            let initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let automation = if initialized {
                CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()
            } else {
                None
            };
            Self {
                automation,
                initialized,
            }
        }
    }

    fn protected(&self) -> bool {
        use windows::Win32::UI::{
            Accessibility::{
                UIA_CustomControlTypeId, UIA_DocumentControlTypeId, UIA_IsPasswordPropertyId,
                UIA_PaneControlTypeId, UIA_WindowControlTypeId,
            },
            WindowsAndMessaging::{GetClassNameW, GetWindowThreadProcessId},
        };
        unsafe {
            let mut info = GUITHREADINFO {
                cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
                ..Default::default()
            };
            if GetGUIThreadInfo(0, &mut info).is_err() || info.hwndFocus.is_invalid() {
                return true;
            }
            let mut class = [0u16; 128];
            let len = GetClassNameW(info.hwndFocus, &mut class);
            if len == 0 {
                return true;
            }
            let class = String::from_utf16_lossy(&class[..len as usize]).to_ascii_lowercase();
            if (class == "edit" || class.starts_with("richedit"))
                && GetWindowLongW(info.hwndFocus, GWL_STYLE) & ES_PASSWORD != 0
            {
                return true;
            }
            let Some(client) = &self.automation else {
                return true;
            };
            let result = client.GetFocusedElement().and_then(|element| {
                if class.starts_with("chrome_widgetwin_") || class == "chrome_renderwidgethosthwnd" {
                    // During startup Chromium can report a focused, non-password Document
                    // while its actual password Edit is already receiving keystrokes.
                    let mut owner = 0;
                    GetWindowThreadProcessId(info.hwndFocus, Some(&mut owner));
                    let containers = [
                        UIA_DocumentControlTypeId, UIA_WindowControlTypeId,
                        UIA_PaneControlTypeId, UIA_CustomControlTypeId,
                    ];
                    if containers.contains(&element.CurrentControlType()?)
                        || !element.CurrentHasKeyboardFocus()?.as_bool()
                        || owner == 0
                        || element.CurrentProcessId()? as u32 != owner
                    {
                        return Ok(true);
                    }
                }
                let property = element.GetCurrentPropertyValueEx(UIA_IsPasswordPropertyId, true)?;
                if client.CheckNotSupported(&property)?.as_bool() {
                    return Ok(true);
                }
                bool::try_from(&property)
            });
            result.unwrap_or(true)
        }
    }
}

impl Drop for FocusPrivacy {
    fn drop(&mut self) {
        self.automation.take();
        if self.initialized {
            unsafe {
                windows::Win32::System::Com::CoUninitialize();
            }
        }
    }
}

#[derive(Clone, Copy)]
enum HookEvent {
    Key {
        down: bool,
        press: u64,
        vk: u32,
        captured: std::time::Instant,
        foreground: usize,
    },
    MouseBtn {
        kind: &'static str,
        button: &'static str,
        left_down: Option<bool>,
        px: i32,
        py: i32,
    },
    MouseMove {
        px: i32,
        py: i32,
    },
}

struct InputHook {
    tx: SyncSender<HookEvent>,
    bridge: Arc<BridgeState>,
}
static HOOK: OnceLock<InputHook> = OnceLock::new();
static LAST_MOVE_MS: AtomicU32 = AtomicU32::new(0);
static LAST_HOOK_EVENT_MS: AtomicI64 = AtomicI64::new(0);
static LEFT_DOWN: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Copy)]
struct PhysicalKey {
    down: bool,
    press: u64,
}

impl PhysicalKey {
    fn edge(&mut self, down: bool) -> Option<u64> {
        if self.down == down {
            return None;
        }
        self.down = down;
        if down {
            self.press = self.press.wrapping_add(1);
        }
        Some(self.press)
    }
}

thread_local! {
    static PHYSICAL_KEYS: RefCell<[PhysicalKey; 256]> =
        const { RefCell::new([PhysicalKey { down: false, press: 0 }; 256]) };
}

fn now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn poll_cursor_physical() -> Option<(i32, i32)> {
    let mut pt = POINT::default();
    unsafe {
        if GetCursorPos(&mut pt).is_ok() {
            return Some((pt.x, pt.y));
        }
    }
    None
}

fn public_edge(last_down: &mut Option<u64>, down: bool, press: u64) -> bool {
    if down {
        *last_down = Some(press);
        true
    } else {
        last_down.take() == Some(press)
    }
}

unsafe extern "system" fn low_level_keyboard(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let kb = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        let msg = wparam.0 as u32;
        let down = match msg {
            WM_KEYDOWN | WM_SYSKEYDOWN => true,
            WM_KEYUP | WM_SYSKEYUP => false,
            _ => return CallNextHookEx(None, code, wparam, lparam),
        };
        let press = PHYSICAL_KEYS.with(|keys| {
            keys.borrow_mut().get_mut(kb.vkCode as usize)?.edge(down)
        });
        if let Some(press) = press {
            if let Some(hook) = HOOK.get().filter(|hook| !hook.bridge.is_shield_active()) {
                let _ = hook.tx.try_send(HookEvent::Key {
                    down,
                    press,
                    vk: kb.vkCode,
                    captured: std::time::Instant::now(),
                    foreground: GetForegroundWindow().0 as usize,
                });
            }
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

unsafe extern "system" fn low_level_mouse(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let ms = &*(lparam.0 as *const MSLLHOOKSTRUCT);
        let msg = wparam.0 as u32;
        if let Some(hook) = HOOK.get() {
            let tx = &hook.tx;
            match msg {
                WM_MOUSEMOVE => {
                    let interval = if LEFT_DOWN.load(Ordering::Relaxed) { 12 } else { 16 };
                    let last = LAST_MOVE_MS.load(Ordering::Relaxed);
                    if ms.time.wrapping_sub(last) >= interval {
                        LAST_MOVE_MS.store(ms.time, Ordering::Relaxed);
                        let _ = tx.try_send(HookEvent::MouseMove {
                            px: ms.pt.x,
                            py: ms.pt.y,
                        });
                    }
                }
                WM_LBUTTONDOWN => {
                    LEFT_DOWN.store(true, Ordering::Relaxed);
                    let _ = tx.try_send(HookEvent::MouseBtn {
                        kind: "mousedown",
                        button: "left",
                        left_down: Some(true),
                        px: ms.pt.x,
                        py: ms.pt.y,
                    });
                }
                WM_LBUTTONUP => {
                    LEFT_DOWN.store(false, Ordering::Relaxed);
                    let _ = tx.try_send(HookEvent::MouseBtn {
                        kind: "mouseup",
                        button: "left",
                        left_down: Some(false),
                        px: ms.pt.x,
                        py: ms.pt.y,
                    });
                }
                WM_RBUTTONDOWN => {
                    let _ = tx.try_send(HookEvent::MouseBtn {
                        kind: "mousedown",
                        button: "right",
                        left_down: None,
                        px: ms.pt.x,
                        py: ms.pt.y,
                    });
                }
                WM_RBUTTONUP => {
                    let _ = tx.try_send(HookEvent::MouseBtn {
                        kind: "mouseup",
                        button: "right",
                        left_down: None,
                        px: ms.pt.x,
                        py: ms.pt.y,
                    });
                }
                _ => {}
            }
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

pub fn is_trusted() -> bool {
    true
}

pub fn open_privacy_settings() {}

pub fn spawn(app: AppHandle) {
    let bridge = app.state::<Arc<BridgeState>>().inner().clone();
    let (tx, rx) = sync_channel::<HookEvent>(256);
    if HOOK
        .set(InputHook {
            tx,
            bridge: bridge.clone(),
        })
        .is_err()
    {
        return;
    }

    let shield_app = app.clone();
    let shield_bridge = bridge.clone();
    std::thread::spawn(move || {
        let focus = FocusPrivacy::new();
        loop {
            shield_bridge.set_system_shield(Some(&shield_app), focus.protected());
            std::thread::sleep(std::time::Duration::from_millis(350));
        }
    });

    let worker_app = app.clone();
    let worker_bridge = bridge.clone();
    std::thread::spawn(move || {
        let focus = FocusPrivacy::new();
        let ev_ready = InputEvent::key("ready", "");
        let mut public_presses = [None; 256];
        let _ = worker_app.emit("pet-input", &ev_ready);
        worker_bridge.broadcast_input(&ev_ready, None);
        while let Ok(ev) = rx.recv() {
            LAST_HOOK_EVENT_MS.store(now_ms(), Ordering::Relaxed);
            match ev {
                HookEvent::Key {
                    down,
                    press,
                    vk,
                    captured,
                    foreground,
                } => {
                    if worker_bridge.is_shield_active() {
                        continue;
                    }
                    if focus.protected() {
                        worker_bridge.set_system_shield(Some(&worker_app), true);
                        continue;
                    }
                    // A queued key may belong to a control that has already lost focus.
                    if foreground == 0
                        || foreground != unsafe { GetForegroundWindow() }.0 as usize
                        || captured.elapsed() > std::time::Duration::from_millis(100)
                    {
                        continue;
                    }
                    if let Some(label) = win_label(vk) {
                        // Releasing after leaving a protected field must not name a private press.
                        if !public_edge(&mut public_presses[vk as usize], down, press) {
                            continue;
                        }
                        let kind = if down { "keydown" } else { "keyup" };
                        let ev_key = InputEvent::key(kind, label);
                        let _ = worker_app.emit("pet-input", &ev_key);
                        worker_bridge.broadcast_input(&ev_key, Some((vk, captured)));
                    }
                }
                HookEvent::MouseBtn {
                    kind,
                    button,
                    left_down,
                    px,
                    py,
                } => {
                    // 按下或抬起前都先按当前坐标刷新穿透状态，避免快速甩鼠标后左/右键点空穿透
                    match left_down {
                        Some(true) => {
                            let _ = crate::hit::update_physical(&worker_app, px as f64, py as f64);
                            crate::hit::set_button_down(&worker_app, true);
                        }
                        Some(false) => {
                            crate::hit::set_button_down(&worker_app, false);
                            let _ = crate::hit::update_physical(&worker_app, px as f64, py as f64);
                        }
                        None => {
                            let _ = crate::hit::update_physical(&worker_app, px as f64, py as f64);
                        }
                    }
                    let ev_mouse = InputEvent::mouse(kind, button);
                    let _ = worker_app.emit("pet-input", &ev_mouse);
                    worker_bridge.broadcast_input(&ev_mouse, None);
                }
                HookEvent::MouseMove { px, py } => {
                    let (lx, ly) = crate::hit::update_physical(&worker_app, px as f64, py as f64);
                    let _ = worker_app.emit(
                        "pet-pointer",
                        serde_json::json!({ "x": lx, "y": ly }),
                    );
                    worker_bridge.broadcast_pointer(lx, ly);
                }
            }
        }
    });

    // 兜底光标追踪：若系统因 UAC / 钩子超时导致 WH_MOUSE_LL 静默，仍保持宠物命中测试与右键交互可用
    let fallback_app = app.clone();
    let fallback_bridge = bridge;
    std::thread::spawn(move || {
        let mut last_pt: Option<(i32, i32)> = None;
        let mut tick: u32 = 0;
        loop {
            let hook_fresh = now_ms() - LAST_HOOK_EVENT_MS.load(Ordering::Relaxed) < 600;
            if hook_fresh {
                tick = tick.wrapping_add(1);
                std::thread::sleep(std::time::Duration::from_millis(300));
                continue;
            }
            if let Some((px, py)) = poll_cursor_physical() {
                let moved = last_pt != Some((px, py));
                if moved {
                    last_pt = Some((px, py));
                    let (lx, ly) = crate::hit::update_physical(&fallback_app, px as f64, py as f64);
                    let _ = fallback_app.emit(
                        "pet-pointer",
                        serde_json::json!({ "x": lx, "y": ly }),
                    );
                    fallback_bridge.broadcast_pointer(lx, ly);
                } else if tick % 6 == 0 {
                    let _ = crate::hit::update_physical(&fallback_app, px as f64, py as f64);
                }
            }
            tick = tick.wrapping_add(1);
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    });

    std::thread::spawn(move || unsafe {
        let _kb = SetWindowsHookExW(WH_KEYBOARD_LL, Some(low_level_keyboard), None, 0);
        let _ms = SetWindowsHookExW(WH_MOUSE_LL, Some(low_level_mouse), None, 0);
        let mut msg = MSG::default();
        // 消息循环必须存在，否则钩子收不到回调
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn releasing_a_private_press_never_reveals_its_name() {
        let mut key = PhysicalKey { down: false, press: 0 };
        let mut public = None;
        assert_eq!(key.edge(false), None);
        let first = key.edge(true).unwrap();
        assert!(public_edge(&mut public, true, first));
        assert_eq!(key.edge(true), None);
        // The first release and the next press were shielded before reaching the worker.
        key.edge(false).unwrap();
        key.edge(true).unwrap();
        assert!(!public_edge(&mut public, false, key.edge(false).unwrap()));
        assert!(public_edge(&mut public, true, key.edge(true).unwrap()));
        assert!(public_edge(&mut public, false, key.edge(false).unwrap()));
    }
}
