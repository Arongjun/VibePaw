//! Windows 全局输入监听：低级钩子（WH_KEYBOARD_LL / WH_MOUSE_LL）。
//!
//! 钩子回调运行在系统输入关键路径上：回调内仅做无锁节流与去重，
//! 通过有界 channel 异步投递给后台线程执行命中测试和 Tauri IPC，避免拖慢全局鼠标与键盘。

use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter};
use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetMessageW, SetWindowsHookExW, TranslateMessage,
    KBDLLHOOKSTRUCT, MSLLHOOKSTRUCT, MSG, WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_KEYUP,
    WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SYSKEYDOWN,
    WM_SYSKEYUP,
};

use crate::keys::{win_label, InputEvent};

#[derive(Clone, Copy)]
enum HookEvent {
    Key {
        kind: &'static str,
        vk: u32,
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

static TX: OnceLock<SyncSender<HookEvent>> = OnceLock::new();
static LAST_MOVE_MS: AtomicU32 = AtomicU32::new(0);
static LEFT_DOWN: AtomicBool = AtomicBool::new(false);
static KEY_DOWN_BITS: [AtomicU64; 4] = [
    AtomicU64::new(0),
    AtomicU64::new(0),
    AtomicU64::new(0),
    AtomicU64::new(0),
];

fn mark_key_down(vk: u32) -> bool {
    if vk >= 256 {
        return true;
    }
    let idx = (vk >> 6) as usize;
    let bit = 1u64 << (vk & 63);
    (KEY_DOWN_BITS[idx].fetch_or(bit, Ordering::Relaxed) & bit) == 0
}

fn mark_key_up(vk: u32) {
    if vk < 256 {
        let idx = (vk >> 6) as usize;
        let bit = 1u64 << (vk & 63);
        KEY_DOWN_BITS[idx].fetch_and(!bit, Ordering::Relaxed);
    }
}

unsafe extern "system" fn low_level_keyboard(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let kb = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        let msg = wparam.0 as u32;
        let kind = match msg {
            WM_KEYDOWN | WM_SYSKEYDOWN => {
                if mark_key_down(kb.vkCode) {
                    Some("keydown")
                } else {
                    None
                }
            }
            WM_KEYUP | WM_SYSKEYUP => {
                mark_key_up(kb.vkCode);
                Some("keyup")
            }
            _ => None,
        };
        if let Some(kind) = kind {
            if let Some(tx) = TX.get() {
                let _ = tx.try_send(HookEvent::Key {
                    kind,
                    vk: kb.vkCode,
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
        if let Some(tx) = TX.get() {
            match msg {
                WM_MOUSEMOVE => {
                    let interval = if LEFT_DOWN.load(Ordering::Relaxed) { 16 } else { 33 };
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
    let (tx, rx) = sync_channel::<HookEvent>(256);
    if TX.set(tx).is_err() {
        return;
    }

    let worker_app = app.clone();
    std::thread::spawn(move || {
        let _ = worker_app.emit("pet-input", InputEvent::key("ready", ""));
        while let Ok(ev) = rx.recv() {
            match ev {
                HookEvent::Key { kind, vk } => {
                    if let Some(label) = win_label(vk) {
                        let _ = worker_app.emit("pet-input", InputEvent::key(kind, label));
                    }
                }
                HookEvent::MouseBtn {
                    kind,
                    button,
                    left_down,
                    px,
                    py,
                } => {
                    let _ = worker_app.emit("pet-input", InputEvent::mouse(kind, button));
                    match left_down {
                        Some(true) => crate::hit::set_button_down(&worker_app, true),
                        Some(false) => {
                            crate::hit::set_button_down(&worker_app, false);
                            let _ = crate::hit::update_physical(&worker_app, px as f64, py as f64);
                        }
                        None => {}
                    }
                }
                HookEvent::MouseMove { px, py } => {
                    let (lx, ly) = crate::hit::update_physical(&worker_app, px as f64, py as f64);
                    let _ = worker_app.emit(
                        "pet-pointer",
                        serde_json::json!({ "x": lx, "y": ly }),
                    );
                }
            }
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
