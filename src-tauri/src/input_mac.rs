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
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicPtr, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, OnceLock};
use std::time::Instant;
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
    fn CGEventTapIsEnabled(tap: CFMachPortRef) -> bool;
    fn CGEventCreate(source: *const std::ffi::c_void) -> *mut std::ffi::c_void;
    fn CGEventGetLocation(event: *const std::ffi::c_void) -> core_graphics::geometry::CGPoint;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: *const std::ffi::c_void);
}

/// 无需「输入监控」或「辅助功能」权限即可读取当前全局光标逻辑坐标，
/// 用于未授权状态下维持宠物命中测试、右键菜单、拖动及抬头跟随。
pub fn poll_cursor_location() -> Option<(f64, f64)> {
    unsafe {
        let ev = CGEventCreate(std::ptr::null());
        if ev.is_null() {
            return None;
        }
        let pt = CGEventGetLocation(ev);
        CFRelease(ev);
        if pt.x.is_finite() && pt.y.is_finite() {
            Some((pt.x, pt.y))
        } else {
            None
        }
    }
}

#[derive(Clone, Copy)]
enum MacTapEvent {
    Key {
        kind: &'static str,
        code: u16,
        captured: Instant,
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
static TAP_RUNNING: AtomicBool = AtomicBool::new(false);
static TAP_SPAWNING: AtomicBool = AtomicBool::new(false);
static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static EVENT_TX: OnceLock<SyncSender<MacTapEvent>> = OnceLock::new();

/// 只有真实收到过键盘事件或通过系统输入监控/辅助功能检查才算已授权（仅鼠标能收事件不算）。
static SAW_KEY_EVENT: AtomicBool = AtomicBool::new(false);
/// 最近一次由 CGEventTap 收到任何输入事件的时间戳（毫秒），用于检测 tap 静默并自动启用兜底光标追踪。
static LAST_TAP_EVENT_MS: AtomicI64 = AtomicI64::new(0);

pub fn is_trusted() -> bool {
    SAW_KEY_EVENT.load(Ordering::Relaxed)
        || unsafe { CGPreflightListenEventAccess() || AXIsProcessTrusted() == 1 }
}

pub fn try_reenable_tap() {
    let port = TAP_PORT.load(Ordering::Relaxed);
    if !port.is_null() {
        unsafe { CGEventTapEnable(port as CFMachPortRef, true) };
    } else if is_trusted() {
        try_start_tap();
    }
}

pub fn is_tap_enabled() -> bool {
    let port = TAP_PORT.load(Ordering::Relaxed);
    if port.is_null() {
        return false;
    }
    unsafe { CGEventTapIsEnabled(port as CFMachPortRef) }
}

/// 定位当前运行中的 `.app` 包路径（开发态或未打包时回退 `/Applications/VibePaw.app`）。
pub fn resolve_app_bundle_path() -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(app_bundle) = exe
            .ancestors()
            .find(|p| p.extension().and_then(|s| s.to_str()) == Some("app"))
        {
            return Some(app_bundle.to_path_buf());
        }
    }
    let fallback = PathBuf::from("/Applications/VibePaw.app");
    if fallback.exists() {
        return Some(fallback);
    }
    None
}

/// 在访达中打开并高亮选中 `VibePaw.app`，方便零基础用户直接拖进「输入监控」列表。
pub fn reveal_app_in_finder() {
    if let Some(bundle) = resolve_app_bundle_path() {
        let _ = std::process::Command::new("open")
            .args(["-R", &bundle.to_string_lossy()])
            .spawn();
    } else {
        let _ = std::process::Command::new("open")
            .arg("/Applications")
            .spawn();
    }
}

pub fn open_privacy_settings() {
    // 1. 先走系统标准申请流程，并打开「系统设置 → 隐私与安全性 → 输入监控」
    unsafe {
        CGRequestListenEventAccess();
    }
    let _ = std::process::Command::new("open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent")
        .spawn();
    // 2. 紧接着自动在访达中定位并高亮 VibePaw.app，零基础用户一眼就能直接拖进左侧/右侧授权列表
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_millis(380));
        reveal_app_in_finder();
    });
}

static LAST_MOVE: AtomicI64 = AtomicI64::new(0);
static FIRST_EVENT: AtomicBool = AtomicBool::new(true);

const MOUSE_MOVE_INTERVAL_MS: i64 = 16;
const FALLBACK_ACTIVE_POLL_MS: u64 = 20;
const FALLBACK_IDLE_POLL_MS: u64 = 50;
const FALLBACK_ACTIVE_HOLD_MS: i64 = 800;

fn fallback_poll_interval_ms(since_move_ms: i64) -> u64 {
    if since_move_ms < FALLBACK_ACTIVE_HOLD_MS {
        FALLBACK_ACTIVE_POLL_MS
    } else {
        FALLBACK_IDLE_POLL_MS
    }
}

fn now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn try_start_tap() {
    if TAP_RUNNING.load(Ordering::Relaxed) {
        return;
    }
    if TAP_SPAWNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }
    let (Some(app), Some(tx)) = (APP_HANDLE.get().cloned(), EVENT_TX.get().cloned()) else {
        TAP_SPAWNING.store(false, Ordering::SeqCst);
        return;
    };
    let cb_app = app.clone();
    let cb_bridge = app.state::<Arc<BridgeState>>().inner().clone();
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
                            cb_bridge.set_system_shield(Some(&cb_app), is_secure_input());
                        }
                    }
                    CGEventType::KeyDown | CGEventType::KeyUp => {
                        let captured = Instant::now();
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
                        if !(kind == "keydown" && repeated != 0)
                            && !cb_bridge.is_shield_active()
                            && !is_secure_input()
                        {
                            let _ = tx.try_send(MacTapEvent::Key { kind, code, captured });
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
                        if t - last >= MOUSE_MOVE_INTERVAL_MS {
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
                    TAP_RUNNING.store(true, Ordering::SeqCst);
                    TAP_SPAWNING.store(false, Ordering::SeqCst);
                    tap.enable();
                    eprintln!("[vibepaw] 全局输入监听已启动");
                    if is_trusted() {
                        let _ = app.emit("pet-input", InputEvent::key("ready", ""));
                        let _ = app.emit(
                            "pet-permission",
                            serde_json::json!({ "accessibility": true }),
                        );
                    } else {
                        eprintln!("[vibepaw] 未获得「输入监控」权限：鼠标可见，但系统会屏蔽全局键盘事件");
                        let _ = app.emit(
                            "pet-permission",
                            serde_json::json!({ "accessibility": false }),
                        );
                    }
                    CFRunLoop::run_current();
                    TAP_RUNNING.store(false, Ordering::SeqCst);
                    TAP_PORT.store(std::ptr::null_mut(), Ordering::Relaxed);
                } else {
                    TAP_SPAWNING.store(false, Ordering::SeqCst);
                }
            }
            Err(_) => {
                TAP_SPAWNING.store(false, Ordering::SeqCst);
                eprintln!("[vibepaw] 全局输入监听启动失败：缺少输入监控权限");
                let _ = app.emit(
                    "pet-permission",
                    serde_json::json!({ "accessibility": false }),
                );
            }
        }
    });
}

fn public_key_edge(public_keys_down: &mut HashSet<u16>, kind: &str, code: u16) -> bool {
    match kind {
        "keydown" => {
            public_keys_down.insert(code);
            true
        }
        "keyup" => public_keys_down.remove(&code),
        _ => false,
    }
}

pub fn spawn(app: AppHandle) {
    if APP_HANDLE.set(app.clone()).is_err() {
        return;
    }
    let bridge = app.state::<Arc<BridgeState>>().inner().clone();
    let (tx, rx) = sync_channel::<MacTapEvent>(256);
    if EVENT_TX.set(tx).is_err() {
        return;
    }

    // 后台轻量轮询系统安全输入状态（密码框 / 钥匙串 / sudo 提示）
    let shield_app = app.clone();
    let shield_bridge = bridge.clone();
    std::thread::spawn(move || {
        let mut prev = false;
        loop {
            let active = is_secure_input();
            shield_bridge.set_system_shield(Some(&shield_app), active);
            if active != prev {
                prev = active;
                if !active {
                    try_reenable_tap();
                }
            } else if !active
                && is_trusted()
                && !TAP_PORT.load(Ordering::Relaxed).is_null()
                && !is_tap_enabled()
            {
                try_reenable_tap();
                if is_tap_enabled() {
                    eprintln!("[vibepaw] 检测到事件监听处于暂停状态，已自动恢复");
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(350));
        }
    });

    let worker_app = app.clone();
    let worker_bridge = bridge.clone();
    std::thread::spawn(move || {
        let mut public_keys_down = HashSet::<u16>::new();
        let mut last_shield_gen = worker_bridge.shield_generation();
        while let Ok(ev) = rx.recv() {
            LAST_TAP_EVENT_MS.store(now_ms(), Ordering::Relaxed);
            if FIRST_EVENT.swap(false, Ordering::Relaxed) {
                eprintln!("[vibepaw] 全局输入已收到第一条事件");
            }
            match ev {
                MacTapEvent::Key { kind, code, captured } => {
                    if !SAW_KEY_EVENT.swap(true, Ordering::Relaxed) {
                        let ev_ready = InputEvent::key("ready", "");
                        let _ = worker_app.emit("pet-input", &ev_ready);
                        worker_bridge.broadcast_input(&ev_ready, None);
                    }
                    let gen = worker_bridge.shield_generation();
                    if gen != last_shield_gen {
                        public_keys_down.clear();
                        last_shield_gen = gen;
                    }
                    if worker_bridge.is_shield_active() || is_secure_input() {
                        if !worker_bridge.is_shield_active() {
                            worker_bridge.set_system_shield(Some(&worker_app), true);
                        }
                        public_keys_down.clear();
                        last_shield_gen = worker_bridge.shield_generation();
                        continue;
                    }
                    if let Some(label) = mac_label(code) {
                        if !public_key_edge(&mut public_keys_down, kind, code) {
                            continue;
                        }
                        let ev_key = InputEvent::key(kind, label);
                        let _ = worker_app.emit("pet-input", &ev_key);
                        worker_bridge.broadcast_input(&ev_key, Some((u32::from(code), captured)));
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
                    worker_bridge.broadcast_input(&ev_mouse, None);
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

    let fallback_app = app.clone();
    let fallback_bridge = bridge.clone();
    std::thread::spawn(move || {
        let mut last_pt: Option<(f64, f64)> = None;
        let mut last_move_ms: i64 = 0;
        let mut last_hit_sync_ms: i64 = 0;
        let mut last_trust_check_ms: i64 = 0;
        let mut notified_trusted = false;
        loop {
            let now = now_ms();
            let tap_fresh = now - LAST_TAP_EVENT_MS.load(Ordering::Relaxed) < 600;
            if tap_fresh {
                if now - last_trust_check_ms >= 1500 && !notified_trusted && is_trusted() {
                    last_trust_check_ms = now;
                    notified_trusted = true;
                    try_reenable_tap();
                    let _ = fallback_app.emit("pet-input", InputEvent::key("ready", ""));
                    let _ = fallback_app.emit(
                        "pet-permission",
                        serde_json::json!({ "accessibility": true }),
                    );
                }
                std::thread::sleep(std::time::Duration::from_millis(300));
                continue;
            }
            if let Some((x, y)) = poll_cursor_location() {
                let moved = match last_pt {
                    Some((lx, ly)) => (x - lx).abs() > 0.5 || (y - ly).abs() > 0.5,
                    None => true,
                };
                if moved {
                    last_pt = Some((x, y));
                    last_move_ms = now;
                    last_hit_sync_ms = now;
                    crate::hit::update(&fallback_app, x, y);
                    let _ = fallback_app.emit(
                        "pet-pointer",
                        serde_json::json!({ "x": x, "y": y }),
                    );
                    fallback_bridge.broadcast_pointer(x, y);
                } else if now - last_hit_sync_ms >= 300 {
                    // 周期同步窗口位置变化后的命中穿透状态
                    last_hit_sync_ms = now;
                    crate::hit::update(&fallback_app, x, y);
                }
            }
            if now - last_trust_check_ms >= 1500 {
                last_trust_check_ms = now;
                if !notified_trusted && is_trusted() {
                    notified_trusted = true;
                    try_reenable_tap();
                    let _ = fallback_app.emit("pet-input", InputEvent::key("ready", ""));
                    let _ = fallback_app.emit(
                        "pet-permission",
                        serde_json::json!({ "accessibility": true }),
                    );
                } else if is_trusted() && !is_secure_input() && !is_tap_enabled() {
                    try_reenable_tap();
                }
            }
            let poll_ms = fallback_poll_interval_ms(now.saturating_sub(last_move_ms));
            std::thread::sleep(std::time::Duration::from_millis(poll_ms));
        }
    });

    try_start_tap();
}

#[cfg(test)]
mod tests {
    use super::{
        fallback_poll_interval_ms, is_tap_enabled, poll_cursor_location, public_key_edge,
        FALLBACK_ACTIVE_HOLD_MS, FALLBACK_ACTIVE_POLL_MS, FALLBACK_IDLE_POLL_MS,
        MOUSE_MOVE_INTERVAL_MS,
    };
    use std::collections::HashSet;

    #[test]
    fn mouse_move_throttle_targets_60hz_and_fallback_adapts() {
        assert_eq!(MOUSE_MOVE_INTERVAL_MS, 16);
        assert_eq!(fallback_poll_interval_ms(0), FALLBACK_ACTIVE_POLL_MS);
        assert_eq!(
            fallback_poll_interval_ms(FALLBACK_ACTIVE_HOLD_MS - 1),
            FALLBACK_ACTIVE_POLL_MS
        );
        assert_eq!(
            fallback_poll_interval_ms(FALLBACK_ACTIVE_HOLD_MS),
            FALLBACK_IDLE_POLL_MS
        );
        assert_eq!(fallback_poll_interval_ms(5_000), FALLBACK_IDLE_POLL_MS);
    }

    #[test]
    fn poll_cursor_location_returns_finite_coords() {
        if let Some((x, y)) = poll_cursor_location() {
            assert!(x.is_finite() && y.is_finite());
        }
    }

    #[test]
    fn is_tap_enabled_false_without_tap() {
        assert!(!is_tap_enabled());
    }

    #[test]
    fn orphan_keyup_after_shield_reset_is_dropped() {
        let mut down = HashSet::new();
        assert!(!public_key_edge(&mut down, "keyup", 26));
        assert!(public_key_edge(&mut down, "keydown", 26));
        // 模拟护盾切换清空公开按键表后松开之前按住的键
        down.clear();
        assert!(!public_key_edge(&mut down, "keyup", 26));
        assert!(public_key_edge(&mut down, "keydown", 26));
        assert!(public_key_edge(&mut down, "keyup", 26));
        assert!(!public_key_edge(&mut down, "keyup", 26));
    }
}
