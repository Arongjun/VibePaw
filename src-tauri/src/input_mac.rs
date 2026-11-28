// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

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
use std::sync::mpsc::sync_channel;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

use crate::bridge::BridgeState;
use crate::keys::{mac_label, InputEvent};

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> u8;
}

#[link(name = "Carbon", kind = "framework")]
extern "C" {
    fn IsSecureEventInputEnabled() -> u8;
}

pub fn is_secure_input() -> bool {
    unsafe { IsSecureEventInputEnabled() != 0 }
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightListenEventAccess() -> bool;
    fn CGRequestListenEventAccess() -> bool;
    fn CGEventTapEnable(tap: CFMachPortRef, enable: bool);
}

#[derive(Clone, Copy)]
enum MacTapEvent {
    Key {
        kind: &'static str,
        code: u16,
    },
    MouseBtn {
        kind: &'static str,
        button: &'static str,
        left_down: Option<bool>,
        x: f64,
        y: f64,
    },
    MouseMove {
        x: f64,
        y: f64,
    },
}

/// tap 的 mach port：系统因回调超时或安全输入把 tap 停掉后，用它重新打开。
static TAP_PORT: AtomicPtr<std::ffi::c_void> = AtomicPtr::new(std::ptr::null_mut());

/// 只有真实收到过键盘事件或通过系统输入监控/辅助功能检查才算已授权（仅鼠标能收事件不算）。
static SAW_KEY_EVENT: AtomicBool = AtomicBool::new(false);

pub fn is_trusted() -> bool {
    SAW_KEY_EVENT.load(Ordering::Relaxed)
        || unsafe { CGPreflightListenEventAccess() || AXIsProcessTrusted() == 1 }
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
    let bridge = app.state::<Arc<BridgeState>>().inner().clone();
    let (tx, rx) = sync_channel::<MacTapEvent>(256);

    // 后台轻量轮询系统安全输入状态（密码框 / 钥匙串 / sudo 提示）
    let shield_app = app.clone();
    let shield_bridge = bridge.clone();
    std::thread::spawn(move || {
        let mut prev = false;
        loop {
            let active = is_secure_input();
            if active != prev {
                prev = active;
                shield_bridge.set_shield(Some(&shield_app), active);
            }
            std::thread::sleep(std::time::Duration::from_millis(350));
        }
    });

    let worker_app = app.clone();
    let worker_bridge = bridge.clone();
    std::thread::spawn(move || {
        while let Ok(ev) = rx.recv() {
            if FIRST_EVENT.swap(false, Ordering::Relaxed) {
                eprintln!("[vibepaw] 全局输入已收到第一条事件");
            }
            match ev {
                MacTapEvent::Key { kind, code } => {
                    if !SAW_KEY_EVENT.swap(true, Ordering::Relaxed) {
                        let ev_ready = InputEvent::key("ready", "");
                        let _ = worker_app.emit("pet-input", &ev_ready);
                        worker_bridge.broadcast_input(&ev_ready);
                    }
                    if worker_bridge.is_shield_active() || is_secure_input() {
                        if !worker_bridge.is_shield_active() {
                            worker_bridge.set_shield(Some(&worker_app), true);
                        }
                        continue;
                    }
                    if let Some(label) = mac_label(code) {
                        let ev_key = InputEvent::key(kind, label);
                        let _ = worker_app.emit("pet-input", &ev_key);
                        worker_bridge.broadcast_input(&ev_key);
                    }
                }
                MacTapEvent::MouseBtn {
                    kind,
                    button,
                    left_down,
                    x,
                    y,
                } => {
                    match left_down {
                        Some(true) => crate::hit::set_button_down(&worker_app, true),
                        Some(false) => {
                            crate::hit::set_button_down(&worker_app, false);
                            crate::hit::update(&worker_app, x, y);
                        }
                        None => {}
                    }
                    let ev_mouse = InputEvent::mouse(kind, button);
                    let _ = worker_app.emit("pet-input", &ev_mouse);
                    worker_bridge.broadcast_input(&ev_mouse);
                }
                MacTapEvent::MouseMove { x, y } => {
                    crate::hit::update(&worker_app, x, y);
                    let _ = worker_app.emit(
                        "pet-pointer",
                        serde_json::json!({ "x": x, "y": y }),
                    );
                    worker_bridge.broadcast_pointer(x, y);
                }
            }
        }
    });

    let cb_app = app.clone();
    let cb_bridge = bridge;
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

        let tap = CGEventTap::new(
            CGEventTapLocation::HID,
            CGEventTapPlacement::HeadInsertEventTap,
            CGEventTapOptions::ListenOnly,
            mask,
            move |_proxy: CGEventTapProxy, etype: CGEventType, event: &CGEvent| -> Option<CGEvent> {
                match etype {
                    // 系统停掉了 tap（回调超时 / 安全输入）：不重开的话宠物就再也收不到输入
                    CGEventType::TapDisabledByTimeout | CGEventType::TapDisabledByUserInput => {
                        let port = TAP_PORT.load(Ordering::Relaxed);
                        if !port.is_null() {
                            unsafe { CGEventTapEnable(port as CFMachPortRef, true) };
                            let why = if matches!(etype, CGEventType::TapDisabledByTimeout) {
                                "超时"
                            } else {
                                "安全输入"
                            };
                            eprintln!("[vibepaw] 全局输入监听被系统暂停（{why}），已重新开启");
                        }
                        if matches!(etype, CGEventType::TapDisabledByUserInput) {
                            cb_bridge.set_shield(Some(&cb_app), is_secure_input());
                        }
                    }
                    CGEventType::KeyDown | CGEventType::KeyUp => {
                        let code = event
                            .get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE)
                            as u16;
                        let repeated = event.get_integer_value_field(EventField::KEYBOARD_EVENT_AUTOREPEAT);
                        let kind = if matches!(etype, CGEventType::KeyDown) {
                            "keydown"
                        } else {
                            "keyup"
                        };
                        // 长按重复不重复播动画
                        if !(kind == "keydown" && repeated != 0) {
                            let _ = tx.try_send(MacTapEvent::Key { kind, code });
                        }
                    }
                    CGEventType::LeftMouseDown => {
                        let p = event.location();
                        let _ = tx.try_send(MacTapEvent::MouseBtn {
                            kind: "mousedown",
                            button: "left",
                            left_down: Some(true),
                            x: p.x,
                            y: p.y,
                        });
                    }
                    CGEventType::LeftMouseUp => {
                        let p = event.location();
                        let _ = tx.try_send(MacTapEvent::MouseBtn {
                            kind: "mouseup",
                            button: "left",
                            left_down: Some(false),
                            x: p.x,
                            y: p.y,
                        });
                    }
                    CGEventType::RightMouseDown => {
                        let p = event.location();
                        let _ = tx.try_send(MacTapEvent::MouseBtn {
                            kind: "mousedown",
                            button: "right",
                            left_down: None,
                            x: p.x,
                            y: p.y,
                        });
                    }
                    CGEventType::RightMouseUp => {
                        let p = event.location();
                        let _ = tx.try_send(MacTapEvent::MouseBtn {
                            kind: "mouseup",
                            button: "right",
                            left_down: None,
                            x: p.x,
                            y: p.y,
                        });
                    }
                    CGEventType::MouseMoved | CGEventType::LeftMouseDragged => {
                        let t = now_ms();
                        let last = LAST_MOVE.load(Ordering::Relaxed);
                        let interval = if matches!(etype, CGEventType::LeftMouseDragged) { 16 } else { 33 };
                        if t - last >= interval {
                            LAST_MOVE.store(t, Ordering::Relaxed);
                            let p = event.location();
                            let _ = tx.try_send(MacTapEvent::MouseMove { x: p.x, y: p.y });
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
                    eprintln!("[vibepaw] 全局输入监听已启动");
                    if is_trusted() {
                        let _ = app.emit("pet-input", InputEvent::key("ready", ""));
                    } else {
                        eprintln!("[vibepaw] 未获得「输入监控」权限：鼠标可见，但系统会屏蔽全局键盘事件");
                    }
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
