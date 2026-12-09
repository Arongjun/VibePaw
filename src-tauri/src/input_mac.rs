// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! macOS 全局输入监听：CGEventTap。
//! 只监听（ListenOnly）的 tap 在新版 macOS 上归「输入监控」权限管，不是「辅助功能」。

use core_foundation::base::TCFType;
use core_foundation::mach_port::CFMachPortRef;
use core_foundation::runloop::{kCFRunLoopCommonModes, CFRunLoop};
use core_graphics::event::{
    CGEvent, CGEventTap, CGEventTapLocation, CGEventTapOptions, CGEventTapPlacement,
    CGEventTapProxy, CGEventType, EventField,
};
use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicPtr, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};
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
    fn CFRetain(cf: *const std::ffi::c_void) -> *const std::ffi::c_void;
    fn CFRelease(cf: *const std::ffi::c_void);
    fn CFRunLoopStop(rl: *const std::ffi::c_void);
}

pub const TCCUTIL_BIN: &str = "/usr/bin/tccutil";
pub const TCC_SERVICE_LISTEN_EVENT: &str = "ListenEvent";
pub const VIBEPAW_BUNDLE_ID: &str = "com.arong.vibepaw";
const TCCUTIL_TIMEOUT_MS: u64 = 3_000;
const TCC_POST_RESET_SETTLE_MS: u64 = 80;
const TCC_STATE_FILE: &str = "input-monitoring.json";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TccResetCommandSpec {
    pub program: &'static str,
    pub args: [&'static str; 3],
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TccResetOutcome {
    pub attempted: bool,
    pub cleaned: bool,
    pub skipped_already_trusted: bool,
    pub exit_code: Option<i32>,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InputMonitoringRecord {
    pub last_authorized_version: Option<String>,
    pub last_auto_reset_version: Option<String>,
}

#[derive(Clone, Debug, Default)]
struct TccRuntimeState {
    started_without_trust: bool,
    is_post_update: bool,
    previous_authorized_version: Option<String>,
    cleaned_stale_entry: bool,
    cleanup_attempted: bool,
    cleanup_error: Option<String>,
    last_recorded_auth_version: Option<String>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputMonitoringStatus {
    pub trusted: bool,
    pub saw_key_event: bool,
    pub tap_active: bool,
    pub needs_relaunch: bool,
    pub is_post_update: bool,
    pub previous_authorized_version: Option<String>,
    pub current_version: String,
    pub cleaned_stale_entry: bool,
    pub cleanup_attempted: bool,
    pub cleanup_error: Option<String>,
}

static TCC_STATE: LazyLock<Mutex<TccRuntimeState>> =
    LazyLock::new(|| Mutex::new(TccRuntimeState::default()));
static TAP_RUNLOOP: LazyLock<Mutex<Option<usize>>> = LazyLock::new(|| Mutex::new(None));
static TAP_CREATED_TRUSTED: AtomicBool = AtomicBool::new(false);
static TAP_REATTACH_ATTEMPTED: AtomicBool = AtomicBool::new(false);
static TAP_RESTART_PENDING: AtomicBool = AtomicBool::new(false);

fn current_app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

fn user_home() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

fn record_path(home: &Path) -> PathBuf {
    home.join(".vibepaw").join(TCC_STATE_FILE)
}

pub fn load_record_from(home: &Path) -> InputMonitoringRecord {
    let p = record_path(home);
    let Ok(raw) = fs::read_to_string(&p) else {
        return InputMonitoringRecord::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_record_to(home: &Path, record: &InputMonitoringRecord) -> Result<(), String> {
    let dir = home.join(".vibepaw");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建状态目录: {e}"))?;
    let json = serde_json::to_string_pretty(record).map_err(|e| format!("序列化状态失败: {e}"))?;
    fs::write(record_path(home), json).map_err(|e| format!("写入状态失败: {e}"))
}

/// 判断是否为「曾授权过的旧版本升级后失效」场景。
pub fn is_post_update_record(record: &InputMonitoringRecord, current_version: &str) -> bool {
    let cur = current_version.trim();
    if cur.is_empty() {
        return false;
    }
    record
        .last_authorized_version
        .as_deref()
        .map(str::trim)
        .filter(|prev| !prev.is_empty())
        .map(|prev| prev != cur)
        .unwrap_or(false)
}

/// 黄金守卫：仅当当前权限确实为 false、存在旧版授权记录且当前版本尚未自动清理过时，才在启动时自动清理一次。
pub fn should_auto_reset_on_startup(
    has_permission: bool,
    record: &InputMonitoringRecord,
    current_version: &str,
) -> bool {
    if has_permission {
        return false;
    }
    if !is_post_update_record(record, current_version) {
        return false;
    }
    record.last_auto_reset_version.as_deref() != Some(current_version.trim())
}

/// macOS 上进程以无 ListenEvent 权限启动后，用户在系统设置中开启开关时，
/// WindowServer 通常需要重启进程才能向 CGEventTap 投递全局按键事件（除非已实际收到按键事件）。
pub fn should_relaunch_after_grant(
    trusted: bool,
    started_without_trust: bool,
    saw_key_event: bool,
) -> bool {
    trusted && started_without_trust && !saw_key_event
}

/// 构造硬编码的 `/usr/bin/tccutil reset ListenEvent com.arong.vibepaw` 命令规格（无 shell、无动态参数拼接）。
/// 黄金守卫：`has_permission == true` 时必定返回 `None`，绝不会误清有效授权。
pub fn build_tcc_reset_spec(has_permission: bool) -> Option<TccResetCommandSpec> {
    if has_permission {
        return None;
    }
    Some(TccResetCommandSpec {
        program: TCCUTIL_BIN,
        args: ["reset", TCC_SERVICE_LISTEN_EVENT, VIBEPAW_BUNDLE_ID],
    })
}

pub fn execute_tcc_reset_with_guard<F>(has_permission: bool, runner: F) -> TccResetOutcome
where
    F: FnOnce(TccResetCommandSpec) -> TccResetOutcome,
{
    let Some(spec) = build_tcc_reset_spec(has_permission) else {
        return TccResetOutcome {
            attempted: false,
            cleaned: false,
            skipped_already_trusted: true,
            exit_code: None,
            detail: None,
        };
    };
    runner(spec)
}

fn run_command_with_timeout(program: &str, args: &[&str], timeout: Duration) -> TccResetOutcome {
    let mut child = match Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(c) => c,
        Err(e) => {
            return TccResetOutcome {
                attempted: true,
                cleaned: false,
                skipped_already_trusted: false,
                exit_code: None,
                detail: Some(format!("spawn failed: {e}")),
            };
        }
    };

    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut err_buf = String::new();
                if let Some(mut stderr) = child.stderr.take() {
                    let _ = stderr.read_to_string(&mut err_buf);
                }
                let trimmed = err_buf.trim();
                let cleaned = status.success();
                return TccResetOutcome {
                    attempted: true,
                    cleaned,
                    skipped_already_trusted: false,
                    exit_code: status.code(),
                    detail: if cleaned || trimmed.is_empty() {
                        None
                    } else {
                        Some(trimmed.to_string())
                    },
                };
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return TccResetOutcome {
                        attempted: true,
                        cleaned: false,
                        skipped_already_trusted: false,
                        exit_code: None,
                        detail: Some("tccutil timed out".to_string()),
                    };
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return TccResetOutcome {
                    attempted: true,
                    cleaned: false,
                    skipped_already_trusted: false,
                    exit_code: None,
                    detail: Some(format!("wait failed: {e}")),
                };
            }
        }
    }
}

/// 仅在确认当前未授权时清理失效的 ListenEvent TCC 记录（永不误清有效授权）。
pub fn reset_stale_listen_event_if_untrusted() -> TccResetOutcome {
    execute_tcc_reset_with_guard(is_trusted(), |spec| {
        run_command_with_timeout(
            spec.program,
            &spec.args,
            Duration::from_millis(TCCUTIL_TIMEOUT_MS),
        )
    })
}

fn record_authorized_version_if_needed(version: &str) {
    let already_recorded = TCC_STATE
        .lock()
        .ok()
        .and_then(|s| s.last_recorded_auth_version.clone())
        .as_deref()
        == Some(version);
    if already_recorded {
        return;
    }
    if let Some(home) = user_home() {
        let mut rec = load_record_from(&home);
        if rec.last_authorized_version.as_deref() != Some(version) {
            rec.last_authorized_version = Some(version.to_string());
            let _ = save_record_to(&home, &rec);
        }
    }
    if let Ok(mut s) = TCC_STATE.lock() {
        s.last_recorded_auth_version = Some(version.to_string());
    }
}

fn record_auto_reset_version(version: &str) {
    if let Some(home) = user_home() {
        let mut rec = load_record_from(&home);
        if rec.last_auto_reset_version.as_deref() != Some(version) {
            rec.last_auto_reset_version = Some(version.to_string());
            let _ = save_record_to(&home, &rec);
        }
    }
}

fn apply_cleanup_outcome(outcome: &TccResetOutcome) {
    if let Ok(mut s) = TCC_STATE.lock() {
        if outcome.attempted {
            s.cleanup_attempted = true;
            if outcome.cleaned {
                s.cleaned_stale_entry = true;
                s.cleanup_error = None;
            } else if !s.cleaned_stale_entry {
                s.cleanup_error = outcome.detail.clone();
            }
        }
    }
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

/// 当权限从无变有时，优先尝试在当前进程内热重建/重新挂接 CGEventTap（不阻塞调用方）。
pub fn try_reattach_tap_if_needed() {
    if !is_trusted() {
        return;
    }
    if !TAP_RUNNING.load(Ordering::SeqCst) {
        try_start_tap();
        return;
    }
    if !TAP_CREATED_TRUSTED.load(Ordering::SeqCst) {
        if !TAP_REATTACH_ATTEMPTED.swap(true, Ordering::SeqCst) {
            TAP_RESTART_PENDING.store(true, Ordering::SeqCst);
            if let Ok(guard) = TAP_RUNLOOP.lock() {
                if let Some(rl_addr) = *guard {
                    unsafe { CFRunLoopStop(rl_addr as *const std::ffi::c_void) };
                }
            }
        }
        return;
    }
    if !is_tap_enabled() {
        try_reenable_tap();
    }
}

pub fn get_input_monitoring_status() -> InputMonitoringStatus {
    let trusted = is_trusted();
    let current_version = current_app_version().to_string();
    if trusted {
        record_authorized_version_if_needed(&current_version);
        try_reattach_tap_if_needed();
    }
    let saw_key_event = SAW_KEY_EVENT.load(Ordering::Relaxed);
    let tap_active = TAP_RUNNING.load(Ordering::Relaxed) && is_tap_enabled();
    let state = TCC_STATE
        .lock()
        .map(|s| s.clone())
        .unwrap_or_default();
    let needs_relaunch = should_relaunch_after_grant(
        trusted,
        state.started_without_trust,
        saw_key_event,
    );
    InputMonitoringStatus {
        trusted,
        saw_key_event,
        tap_active,
        needs_relaunch,
        is_post_update: state.is_post_update,
        previous_authorized_version: state.previous_authorized_version,
        current_version,
        cleaned_stale_entry: state.cleaned_stale_entry,
        cleanup_attempted: state.cleanup_attempted,
        cleanup_error: state.cleanup_error,
    }
}

/// 零成本 macOS 输入监控一键授权流程：
/// 1. 黄金守卫：若已授权直接返回，绝不调用 tccutil；
/// 2. 未授权且本会话尚未成功清理过旧记录时，先运行硬编码 `/usr/bin/tccutil reset ListenEvent com.arong.vibepaw` 清理失效签名记录；
/// 3. 调用 `CGRequestListenEventAccess()` 触发系统登记，并打开「系统设置 → 隐私与安全性 → 输入监控」。
pub fn request_input_monitoring_auth() -> InputMonitoringStatus {
    if is_trusted() {
        return get_input_monitoring_status();
    }
    let already_cleaned = TCC_STATE
        .lock()
        .map(|s| s.cleaned_stale_entry)
        .unwrap_or(false);
    if !already_cleaned {
        let outcome = reset_stale_listen_event_if_untrusted();
        apply_cleanup_outcome(&outcome);
        if outcome.cleaned {
            eprintln!("[vibepaw] 已自动清理旧版本失效的「输入监控」TCC 记录");
            std::thread::sleep(Duration::from_millis(TCC_POST_RESET_SETTLE_MS));
        } else if let Some(ref detail) = outcome.detail {
            eprintln!("[vibepaw] 自动清理旧 TCC 记录未生效（已平滑回退）: {detail}");
        }
    }
    unsafe {
        CGRequestListenEventAccess();
    }
    let _ = Command::new("open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent")
        .spawn();
    get_input_monitoring_status()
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

/// 在访达中打开并高亮选中 `VibePaw.app`，作为系统列表未自动插入条目时的兜底拖拽路径。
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
    let _ = request_input_monitoring_auth();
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
                    let rl_ptr = current.as_concrete_TypeRef() as *const std::ffi::c_void;
                    unsafe {
                        CFRetain(rl_ptr);
                        current.add_source(&source, kCFRunLoopCommonModes);
                    }
                    if let Ok(mut guard) = TAP_RUNLOOP.lock() {
                        *guard = Some(rl_ptr as usize);
                    }
                    let created_trusted = is_trusted();
                    TAP_CREATED_TRUSTED.store(created_trusted, Ordering::SeqCst);
                    TAP_PORT.store(tap.mach_port.as_concrete_TypeRef() as *mut _, Ordering::Relaxed);
                    TAP_RUNNING.store(true, Ordering::SeqCst);
                    TAP_SPAWNING.store(false, Ordering::SeqCst);
                    tap.enable();
                    eprintln!("[vibepaw] 全局输入监听已启动");
                    if created_trusted {
                        record_authorized_version_if_needed(current_app_version());
                        let started_without = TCC_STATE
                            .lock()
                            .map(|s| s.started_without_trust)
                            .unwrap_or(false);
                        let saw_key = SAW_KEY_EVENT.load(Ordering::Relaxed);
                        let needs_relaunch =
                            should_relaunch_after_grant(true, started_without, saw_key);
                        let _ = app.emit("pet-input", InputEvent::key("ready", ""));
                        let _ = app.emit(
                            "pet-permission",
                            serde_json::json!({
                                "accessibility": true,
                                "needsRelaunch": needs_relaunch,
                                "sawKeyEvent": saw_key,
                            }),
                        );
                    } else {
                        eprintln!("[vibepaw] 未获得「输入监控」权限：鼠标可见，但系统会屏蔽全局键盘事件");
                        let _ = app.emit(
                            "pet-permission",
                            serde_json::json!({
                                "accessibility": false,
                                "needsRelaunch": false,
                                "sawKeyEvent": false,
                            }),
                        );
                    }
                    CFRunLoop::run_current();
                    if let Ok(mut guard) = TAP_RUNLOOP.lock() {
                        if let Some(old_addr) = guard.take() {
                            unsafe { CFRelease(old_addr as *const std::ffi::c_void) };
                        }
                    }
                    TAP_RUNNING.store(false, Ordering::SeqCst);
                    TAP_PORT.store(std::ptr::null_mut(), Ordering::Relaxed);
                    if TAP_RESTART_PENDING.swap(false, Ordering::SeqCst) {
                        try_start_tap();
                    }
                } else {
                    TAP_SPAWNING.store(false, Ordering::SeqCst);
                }
            }
            Err(_) => {
                TAP_SPAWNING.store(false, Ordering::SeqCst);
                eprintln!("[vibepaw] 全局输入监听启动失败：缺少输入监控权限");
                let _ = app.emit(
                    "pet-permission",
                    serde_json::json!({
                        "accessibility": false,
                        "needsRelaunch": false,
                        "sawKeyEvent": false,
                    }),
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

    // 启动时初始化版本授权状态，仅在「旧版本曾授权 + 当前升级后未授权 + 本版本尚未自动清理」时自动清理一次失效 TCC 记录
    let initially_trusted = is_trusted();
    let current_ver = current_app_version();
    let persisted = user_home()
        .map(|h| load_record_from(&h))
        .unwrap_or_default();
    let post_update = !initially_trusted && is_post_update_record(&persisted, current_ver);
    if let Ok(mut state) = TCC_STATE.lock() {
        state.started_without_trust = !initially_trusted;
        state.is_post_update = post_update;
        state.previous_authorized_version = if post_update {
            persisted.last_authorized_version.clone()
        } else {
            None
        };
    }
    if initially_trusted {
        record_authorized_version_if_needed(current_ver);
    } else if should_auto_reset_on_startup(initially_trusted, &persisted, current_ver) {
        let reset_app = app.clone();
        std::thread::spawn(move || {
            let outcome = reset_stale_listen_event_if_untrusted();
            apply_cleanup_outcome(&outcome);
            record_auto_reset_version(current_ver);
            if outcome.cleaned {
                eprintln!(
                    "[vibepaw] 检测到升级到 v{current_ver} 后「输入监控」失效，已自动清理旧版本 TCC 记录"
                );
            } else if let Some(ref detail) = outcome.detail {
                eprintln!("[vibepaw] 升级后自动清理旧 TCC 记录未生效（已平滑回退）: {detail}");
            }
            let _ = reset_app.emit("perm-status-updated", get_input_monitoring_status());
        });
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
                        record_authorized_version_if_needed(current_app_version());
                        let ev_ready = InputEvent::key("ready", "");
                        let _ = worker_app.emit("pet-input", &ev_ready);
                        let _ = worker_app.emit(
                            "pet-permission",
                            serde_json::json!({
                                "accessibility": true,
                                "needsRelaunch": false,
                                "sawKeyEvent": true,
                            }),
                        );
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
                    record_authorized_version_if_needed(current_app_version());
                    try_reattach_tap_if_needed();
                    let started_without = TCC_STATE
                        .lock()
                        .map(|s| s.started_without_trust)
                        .unwrap_or(false);
                    let saw_key = SAW_KEY_EVENT.load(Ordering::Relaxed);
                    let needs_relaunch =
                        should_relaunch_after_grant(true, started_without, saw_key);
                    let _ = fallback_app.emit("pet-input", InputEvent::key("ready", ""));
                    let _ = fallback_app.emit(
                        "pet-permission",
                        serde_json::json!({
                            "accessibility": true,
                            "needsRelaunch": needs_relaunch,
                            "sawKeyEvent": saw_key,
                        }),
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
                    record_authorized_version_if_needed(current_app_version());
                    try_reattach_tap_if_needed();
                    let started_without = TCC_STATE
                        .lock()
                        .map(|s| s.started_without_trust)
                        .unwrap_or(false);
                    let saw_key = SAW_KEY_EVENT.load(Ordering::Relaxed);
                    let needs_relaunch =
                        should_relaunch_after_grant(true, started_without, saw_key);
                    let _ = fallback_app.emit("pet-input", InputEvent::key("ready", ""));
                    let _ = fallback_app.emit(
                        "pet-permission",
                        serde_json::json!({
                            "accessibility": true,
                            "needsRelaunch": needs_relaunch,
                            "sawKeyEvent": saw_key,
                        }),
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
        build_tcc_reset_spec, execute_tcc_reset_with_guard, fallback_poll_interval_ms,
        is_post_update_record, is_tap_enabled, load_record_from, poll_cursor_location,
        public_key_edge, run_command_with_timeout, save_record_to, should_auto_reset_on_startup,
        should_relaunch_after_grant, InputMonitoringRecord, TccResetCommandSpec, TccResetOutcome,
        FALLBACK_ACTIVE_HOLD_MS, FALLBACK_ACTIVE_POLL_MS, FALLBACK_IDLE_POLL_MS,
        MOUSE_MOVE_INTERVAL_MS, TCCUTIL_BIN, TCC_SERVICE_LISTEN_EVENT, VIBEPAW_BUNDLE_ID,
    };
    use std::collections::HashSet;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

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

    #[test]
    fn tcc_reset_spec_uses_hardcoded_binary_and_never_runs_when_trusted() {
        // 黄金守卫：已授权时绝对拒绝构造 reset 命令
        assert_eq!(build_tcc_reset_spec(true), None);

        // 未授权时严格使用硬编码路径和固定 argv，不经由 shell
        let spec = build_tcc_reset_spec(false).expect("untrusted should produce reset spec");
        assert_eq!(
            spec,
            TccResetCommandSpec {
                program: "/usr/bin/tccutil",
                args: ["reset", "ListenEvent", "com.arong.vibepaw"],
            }
        );
        assert_eq!(spec.program, TCCUTIL_BIN);
        assert_eq!(spec.args[1], TCC_SERVICE_LISTEN_EVENT);
        assert_eq!(spec.args[2], VIBEPAW_BUNDLE_ID);
    }

    #[test]
    fn tcc_reset_guard_never_invokes_runner_when_permission_already_granted() {
        let called = AtomicBool::new(false);
        let outcome = execute_tcc_reset_with_guard(true, |_spec| {
            called.store(true, Ordering::SeqCst);
            TccResetOutcome {
                attempted: true,
                cleaned: true,
                skipped_already_trusted: false,
                exit_code: Some(0),
                detail: None,
            }
        });
        assert!(!called.load(Ordering::SeqCst));
        assert!(outcome.skipped_already_trusted);
        assert!(!outcome.attempted);
        assert!(!outcome.cleaned);
    }

    #[test]
    fn tcc_reset_guard_propagates_success_and_graceful_nonzero_fallback() {
        let ok = execute_tcc_reset_with_guard(false, |spec| {
            assert_eq!(spec.program, "/usr/bin/tccutil");
            assert_eq!(spec.args, ["reset", "ListenEvent", "com.arong.vibepaw"]);
            TccResetOutcome {
                attempted: true,
                cleaned: true,
                skipped_already_trusted: false,
                exit_code: Some(0),
                detail: None,
            }
        });
        assert!(ok.attempted && ok.cleaned && !ok.skipped_already_trusted);
        assert_eq!(ok.exit_code, Some(0));

        let err = execute_tcc_reset_with_guard(false, |_spec| TccResetOutcome {
            attempted: true,
            cleaned: false,
            skipped_already_trusted: false,
            exit_code: Some(64),
            detail: Some("OSStatus error -10814".to_string()),
        });
        assert!(err.attempted && !err.cleaned && !err.skipped_already_trusted);
        assert_eq!(err.exit_code, Some(64));
        assert_eq!(err.detail.as_deref(), Some("OSStatus error -10814"));
    }

    #[test]
    fn command_timeout_runner_handles_success_failure_missing_and_timeout() {
        let ok = run_command_with_timeout("/usr/bin/true", &[], Duration::from_millis(500));
        assert!(ok.attempted && ok.cleaned);
        assert_eq!(ok.exit_code, Some(0));

        let fail = run_command_with_timeout("/usr/bin/false", &[], Duration::from_millis(500));
        assert!(fail.attempted && !fail.cleaned);
        assert_eq!(fail.exit_code, Some(1));

        let missing = run_command_with_timeout(
            "/nonexistent/vibepaw-probe-binary",
            &[],
            Duration::from_millis(200),
        );
        assert!(missing.attempted && !missing.cleaned);
        assert!(missing.detail.as_deref().unwrap_or("").contains("spawn failed"));

        let slow = run_command_with_timeout("/bin/sleep", &["2"], Duration::from_millis(75));
        assert!(slow.attempted && !slow.cleaned);
        assert_eq!(slow.detail.as_deref(), Some("tccutil timed out"));
    }

    #[test]
    fn post_update_detection_and_once_per_version_auto_reset_guard() {
        let fresh = InputMonitoringRecord::default();
        assert!(!is_post_update_record(&fresh, "1.6.13"));
        assert!(!should_auto_reset_on_startup(false, &fresh, "1.6.13"));

        let same_ver = InputMonitoringRecord {
            last_authorized_version: Some("1.6.12".into()),
            last_auto_reset_version: None,
        };
        assert!(!is_post_update_record(&same_ver, "1.6.12"));
        assert!(!should_auto_reset_on_startup(false, &same_ver, "1.6.12"));

        // 升级到新版本且权限失效 -> 首次启动自动清理一次
        assert!(is_post_update_record(&same_ver, "1.6.13"));
        assert!(should_auto_reset_on_startup(false, &same_ver, "1.6.13"));
        // 若未来 Developer-ID 签名更新后权限依然有效 -> 绝对不触发清理
        assert!(!should_auto_reset_on_startup(true, &same_ver, "1.6.13"));

        // 同一新版本已经清理过一次后，不再重复清理
        let already_reset = InputMonitoringRecord {
            last_authorized_version: Some("1.6.12".into()),
            last_auto_reset_version: Some("1.6.13".into()),
        };
        assert!(is_post_update_record(&already_reset, "1.6.13"));
        assert!(!should_auto_reset_on_startup(false, &already_reset, "1.6.13"));
        // 再次升级到 1.6.14 且失效时，允许再清理一次
        assert!(should_auto_reset_on_startup(false, &already_reset, "1.6.14"));
    }

    #[test]
    fn relaunch_decision_respects_startup_trust_and_live_key_events() {
        assert!(!should_relaunch_after_grant(false, true, false));
        assert!(should_relaunch_after_grant(true, true, false));
        // 若当前进程内已经实时收到真实按键事件，则无需重启
        assert!(!should_relaunch_after_grant(true, true, true));
        // 进程启动时本就已授权，无需重启
        assert!(!should_relaunch_after_grant(true, false, false));
    }

    #[test]
    fn input_monitoring_record_persists_cleanly_in_temp_home() {
        let tmp = std::env::temp_dir().join(format!(
            "vibepaw-tcc-rec-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&tmp);
        assert_eq!(load_record_from(&tmp), InputMonitoringRecord::default());

        let rec = InputMonitoringRecord {
            last_authorized_version: Some("1.6.12".into()),
            last_auto_reset_version: Some("1.6.13".into()),
        };
        save_record_to(&tmp, &rec).expect("save should succeed");
        assert_eq!(load_record_from(&tmp), rec);

        // 损坏 JSON 时优雅回退默认值
        std::fs::write(tmp.join(".vibepaw").join("input-monitoring.json"), "{broken")
            .expect("write corrupt file");
        assert_eq!(load_record_from(&tmp), InputMonitoringRecord::default());
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
