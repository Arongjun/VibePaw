//! macOS 全局输入监听：CGEventTap。
//! 只监听（ListenOnly）的 tap 在新版 macOS 上归「输入监控」权限管，不是「辅助功能」。

use core_foundation::runloop::{kCFRunLoopCommonModes, CFRunLoop};
use core_graphics::event::{
    CGEvent, CGEventTap, CGEventTapLocation, CGEventTapOptions, CGEventTapPlacement,
    CGEventTapProxy, CGEventType, EventField,
};
use core_foundation::base::TCFType;
use core_foundation::mach_port::CFMachPortRef;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicPtr, Ordering};
use tauri::{AppHandle, Emitter};

use crate::keys::{mac_label, InputEvent};

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> u8;
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightListenEventAccess() -> bool;
    fn CGRequestListenEventAccess() -> bool;
    fn CGEventTapEnable(tap: CFMachPortRef, enable: bool);
}

/// tap 的 mach port：系统因回调超时或安全输入把 tap 停掉后，用它重新打开。
static TAP_PORT: AtomicPtr<std::ffi::c_void> = AtomicPtr::new(std::ptr::null_mut());

/// tap 真正跑起来了就算有权限（最可靠）；否则看「输入监控」，旧系统再看「辅助功能」。
static TAP_OK: AtomicBool = AtomicBool::new(false);

pub fn is_trusted() -> bool {
    TAP_OK.load(Ordering::Relaxed) || unsafe { CGPreflightListenEventAccess() || AXIsProcessTrusted() == 1 }
}

pub fn open_privacy_settings() {
    // 先走系统标准申请流程（会把 VibePaw 加进列表），再打开「输入监控」页面。
    unsafe {
        CGRequestListenEventAccess();
    }
    let _ = std::process::Command::new("open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent")
        .spawn();
}

static LAST_MOVE: AtomicI64 = AtomicI64::new(0);
static FIRST_EVENT: AtomicBool = AtomicBool::new(true);

fn now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let mask = vec![
            CGEventType::KeyDown,
            CGEventType::KeyUp,
            CGEventType::LeftMouseDown,
            CGEventType::LeftMouseUp,
            CGEventType::RightMouseDown,
            CGEventType::RightMouseUp,
            CGEventType::MouseMoved,
            CGEventType::LeftMouseDragged,
        ];

        let cb_app = app.clone();
        let tap = CGEventTap::new(
            CGEventTapLocation::HID,
            CGEventTapPlacement::HeadInsertEventTap,
            CGEventTapOptions::ListenOnly,
            mask,
            move |_proxy: CGEventTapProxy, etype: CGEventType, event: &CGEvent| -> Option<CGEvent> {
                let app = &cb_app;
                if FIRST_EVENT.swap(false, Ordering::Relaxed) {
                    eprintln!("[vibepaw] 全局输入已收到第一条事件");
                }
                match etype {
                    // 系统停掉了 tap（回调超时 / 安全输入）：不重开的话宠物就再也收不到按键
                    CGEventType::TapDisabledByTimeout | CGEventType::TapDisabledByUserInput => {
                        let port = TAP_PORT.load(Ordering::Relaxed);
                        if !port.is_null() {
                            unsafe { CGEventTapEnable(port as CFMachPortRef, true) };
                            eprintln!("[vibepaw] 全局输入监听被系统暂停，已重新开启");
                        }
                    }
                    CGEventType::KeyDown | CGEventType::KeyUp => {
                        let code = event
                            .get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE)
                            as u16;
                        let repeated = event.get_integer_value_field(EventField::KEYBOARD_EVENT_AUTOREPEAT);
                        if let Some(label) = mac_label(code) {
                            let kind = if matches!(etype, CGEventType::KeyDown) {
                                "keydown"
                            } else {
                                "keyup"
                            };
                            // 长按重复不重复播动画
                            if !(kind == "keydown" && repeated != 0) {
                                let _ = app.emit("pet-input", InputEvent::key(kind, label));
                            }
                        }
                    }
                    CGEventType::LeftMouseDown => {
                        crate::hit::set_button_down(app, true);
                        let _ = app.emit("pet-input", InputEvent::mouse("mousedown", "left"));
                    }
                    CGEventType::LeftMouseUp => {
                        crate::hit::set_button_down(app, false);
                        let p = event.location();
                        crate::hit::update(app, p.x, p.y);
                        let _ = app.emit("pet-input", InputEvent::mouse("mouseup", "left"));
                    }
                    CGEventType::RightMouseDown => {
                        let _ = app.emit("pet-input", InputEvent::mouse("mousedown", "right"));
                    }
                    CGEventType::RightMouseUp => {
                        let _ = app.emit("pet-input", InputEvent::mouse("mouseup", "right"));
                    }
                    CGEventType::MouseMoved | CGEventType::LeftMouseDragged => {
                        let t = now_ms();
                        let last = LAST_MOVE.load(Ordering::Relaxed);
                        let interval = if matches!(etype, CGEventType::LeftMouseDragged) { 12 } else { 33 };
                        if t - last >= interval {
                            LAST_MOVE.store(t, Ordering::Relaxed);
                            let p = event.location();
                            crate::hit::update(&app, p.x, p.y);
                            let _ = app.emit(
                                "pet-pointer",
                                serde_json::json!({ "x": p.x, "y": p.y }),
                            );
                        }
                    }
                    _ => {}
                }
                None
            },
        );

        match tap {
            Ok(tap) => {
                if let Ok(source) = tap.mach_port.create_runloop_source(0) {
                    let current = CFRunLoop::get_current();
                    unsafe {
                        current.add_source(&source, kCFRunLoopCommonModes);
                    }
                    TAP_PORT.store(tap.mach_port.as_concrete_TypeRef() as *mut _, Ordering::Relaxed);
                    tap.enable();
                    TAP_OK.store(true, Ordering::Relaxed);
                    eprintln!("[vibepaw] 全局输入监听已启动");
                    let _ = app.emit("pet-input", InputEvent::key("ready", ""));
                    CFRunLoop::run_current();
                }
            }
            Err(_) => {
                eprintln!("[vibepaw] 全局输入监听启动失败：缺少输入监控权限");
                let _ = app.emit(
                    "pet-permission",
                    serde_json::json!({ "accessibility": false }),
                );
            }
        }
    });
}
