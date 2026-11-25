//! Windows 全局输入监听：低级钩子（WH_KEYBOARD_LL / WH_MOUSE_LL）。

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

static APP: OnceLock<AppHandle> = OnceLock::new();

unsafe extern "system" fn low_level_keyboard(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let kb = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        let msg = wparam.0 as u32;
        let kind = match msg {
            WM_KEYDOWN | WM_SYSKEYDOWN => Some("keydown"),
            WM_KEYUP | WM_SYSKEYUP => Some("keyup"),
            _ => None,
        };
        if let Some(kind) = kind {
            if let Some(app) = APP.get() {
                if let Some(label) = win_label(kb.vkCode) {
                    let _ = app.emit("pet-input", InputEvent::key(kind, label));
                }
            }
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

unsafe extern "system" fn low_level_mouse(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let ms = &*(lparam.0 as *const MSLLHOOKSTRUCT);
        let msg = wparam.0 as u32;
        if let Some(app) = APP.get() {
            let ev = match msg {
                WM_LBUTTONDOWN => Some(InputEvent::mouse("mousedown", "left")),
                WM_LBUTTONUP => Some(InputEvent::mouse("mouseup", "left")),
                WM_RBUTTONDOWN => Some(InputEvent::mouse("mousedown", "right")),
                WM_RBUTTONUP => Some(InputEvent::mouse("mouseup", "right")),
                _ => None,
            };
            if let Some(ev) = ev {
                let _ = app.emit("pet-input", ev);
            }
            if msg == WM_LBUTTONDOWN {
                crate::hit::set_button_down(app, true);
            } else if msg == WM_LBUTTONUP {
                crate::hit::set_button_down(app, false);
                crate::hit::update_physical(app, ms.pt.x as f64, ms.pt.y as f64);
            }
            if msg == WM_MOUSEMOVE {
                let px = ms.pt.x as f64;
                let py = ms.pt.y as f64;
                crate::hit::update_physical(app, px, py);
                let _ = app.emit(
                    "pet-pointer",
                    serde_json::json!({ "x": px, "y": py }),
                );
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
    let _ = APP.set(app.clone());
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
