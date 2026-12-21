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
use std::io::{Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicPtr, AtomicU64, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use crate::bridge::BridgeState;
use crate::cursor_trail::{PointerButton, PointerEventKind};
use crate::keys::{mac_label, InputEvent};

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> u8;
}

#[link(name = "Carbon", kind = "framework")]
extern "C" {
    fn IsSecureEventInputEnabled() -> u8;
}

// Secondary guard only: a physical state query cannot originate a drag.
pub(crate) fn dock_primary_held() -> bool {
    unsafe { CGEventSourceButtonState(0, 0) && !CGEventSourceButtonState(0, 1) }
}

pub fn is_secure_input() -> bool {
    unsafe { IsSecureEventInputEnabled() != 0 }
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventSourceButtonState(state: i32, button: u32) -> bool;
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
/// 全局串行锁：串行化用户触发的 TCC 失效记录清理，彻底杜绝并发 tccutil 竞态。
static TCC_RESET_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));
static TEMP_WRITE_SEQ: AtomicU64 = AtomicU64::new(0);
static TAP_RUNLOOP: LazyLock<Mutex<Option<usize>>> = LazyLock::new(|| Mutex::new(None));
static TAP_CREATED_TRUSTED: AtomicBool = AtomicBool::new(false);
static TAP_REATTACH_ATTEMPTED: AtomicBool = AtomicBool::new(false);
static TAP_RESTART_PENDING: AtomicBool = AtomicBool::new(false);

/// macOS `<sys/fcntl.h>` 中 `O_NOFOLLOW` 常量，确保打开临时状态文件时不跟随任何符号链接。
const MACOS_O_NOFOLLOW: i32 = 0x0100;

fn current_app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

fn user_home() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

fn record_path(home: &Path) -> PathBuf {
    home.join(".vibepaw").join(TCC_STATE_FILE)
}

fn ensure_not_symlink(path: &Path, label: &str) -> Result<Option<fs::Metadata>, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(format!("安全拦截：{label}为符号链接，拒绝访问"));
            }
            Ok(Some(meta))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("检查{label}元数据失败: {e}")),
    }
}

pub fn load_record_from(home: &Path) -> InputMonitoringRecord {
    let dir = home.join(".vibepaw");
    if matches!(ensure_not_symlink(&dir, "状态目录"), Err(_) | Ok(None)) {
        return InputMonitoringRecord::default();
    }
    let p = record_path(home);
    match ensure_not_symlink(&p, "状态文件") {
        Ok(Some(meta)) if meta.is_file() => {}
        _ => return InputMonitoringRecord::default(),
    }
    let Ok(mut file) = fs::OpenOptions::new()
        .read(true)
        .custom_flags(MACOS_O_NOFOLLOW)
        .open(&p)
    else {
        return InputMonitoringRecord::default();
    };
    let mut raw = String::new();
    if file.read_to_string(&mut raw).is_err() {
        return InputMonitoringRecord::default();
    }
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_record_to(home: &Path, record: &InputMonitoringRecord) -> Result<(), String> {
    if let Some(meta) = ensure_not_symlink(home, "用户主目录")? {
        if !meta.is_dir() {
            return Err("状态根目录不是有效目录".to_string());
        }
    } else {
        fs::create_dir_all(home).map_err(|e| format!("无法创建根目录: {e}"))?;
    }

    let dir = home.join(".vibepaw");
    match ensure_not_symlink(&dir, "状态目录")? {
        Some(meta) if !meta.is_dir() => {
            return Err("状态目录路径不是普通目录，拒绝写入".to_string());
        }
        Some(_) => {}
        None => {
            fs::create_dir(&dir).map_err(|e| format!("无法创建状态目录: {e}"))?;
            let created = ensure_not_symlink(&dir, "状态目录")?;
            if !created.map(|m| m.is_dir()).unwrap_or(false) {
                return Err("状态目录校验失败，拒绝写入".to_string());
            }
        }
    }

    let target = record_path(home);
    if let Some(meta) = ensure_not_symlink(&target, "状态文件")? {
        if !meta.is_file() {
            return Err("状态文件路径不是普通文件，拒绝覆盖".to_string());
        }
    }

    let json = serde_json::to_string_pretty(record).map_err(|e| format!("序列化状态失败: {e}"))?;
    let seq = TEMP_WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = dir.join(format!(
        ".{TCC_STATE_FILE}.{}.{}.tmp",
        std::process::id(),
        seq
    ));

    let write_res = (|| -> Result<(), String> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(MACOS_O_NOFOLLOW)
            .open(&tmp_path)
            .map_err(|e| format!("创建临时状态文件失败: {e}"))?;
        file.write_all(json.as_bytes())
            .map_err(|e| format!("写入临时状态文件失败: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("刷新临时状态文件失败: {e}"))?;
        drop(file);

        // rename 前二次校验目标路径非符号链接，防止 TOCTOU 覆盖
        if let Some(meta) = ensure_not_symlink(&target, "状态文件")? {
            if !meta.is_file() {
                return Err("状态文件路径不是普通文件，拒绝覆盖".to_string());
            }
        }
        fs::rename(&tmp_path, &target).map_err(|e| format!("原子替换状态文件失败: {e}"))
    })();

    if write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_res
}

/// 判断是否为「曾授权过的旧版本升级后失效」场景（仅用于展示升级引导文案，绝不在启动时自动触发 tccutil）。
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

/// 启动阶段仅做只读升级态识别，供前端弹窗展示友好提示；绝不自动调用 `tccutil`。
pub fn resolve_startup_post_update(
    initially_trusted: bool,
    record: &InputMonitoringRecord,
    current_version: &str,
) -> (bool, Option<String>) {
    if initially_trusted || !is_post_update_record(record, current_version) {
        return (false, None);
    }
    (true, record.last_authorized_version.clone())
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

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SerializedTccCleanupResult {
    pub outcome: TccResetOutcome,
    pub post_trusted: bool,
    pub skipped_already_cleaned: bool,
}

/// 在共享串行锁内执行 TCC 失效记录清理（仅由用户显式点击去授权 CTA 触发）：
/// 1. 持锁后立即二次核验 `is_trusted_fn()`，若已授权立刻中止并返回安全无操作；
/// 2. 持锁核验 `already_cleaned_fn()`，防止并发点击重复触发；
/// 3. 通过硬编码白名单守卫调用 runner，结束后立即复检 `is_trusted_fn()`。
pub fn run_serialized_tcc_cleanup_with<FCheck, FCleaned, FRun>(
    lock: &Mutex<()>,
    mut is_trusted_fn: FCheck,
    already_cleaned_fn: FCleaned,
    runner: FRun,
) -> SerializedTccCleanupResult
where
    FCheck: FnMut() -> bool,
    FCleaned: FnOnce() -> bool,
    FRun: FnOnce(TccResetCommandSpec) -> TccResetOutcome,
{
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    if is_trusted_fn() {
        return SerializedTccCleanupResult {
            outcome: TccResetOutcome {
                attempted: false,
                cleaned: false,
                skipped_already_trusted: true,
                exit_code: None,
                detail: None,
            },
            post_trusted: true,
            skipped_already_cleaned: false,
        };
    }
    if already_cleaned_fn() {
        return SerializedTccCleanupResult {
            outcome: TccResetOutcome {
                attempted: false,
                cleaned: false,
                skipped_already_trusted: false,
                exit_code: None,
                detail: None,
            },
            post_trusted: false,
            skipped_already_cleaned: true,
        };
    }
    let outcome = execute_tcc_reset_with_guard(false, runner);
    let post_trusted = is_trusted_fn();
    SerializedTccCleanupResult {
        outcome,
        post_trusted,
        skipped_already_cleaned: false,
    }
}

/// 串行化清理失效的 ListenEvent TCC 记录（仅在用户显式点击去授权 CTA 时调用）。
fn perform_serialized_stale_cleanup(settle_after_clean: bool) -> SerializedTccCleanupResult {
    let result = run_serialized_tcc_cleanup_with(
        &TCC_RESET_LOCK,
        is_trusted,
        || {
            TCC_STATE
                .lock()
                .map(|s| s.cleaned_stale_entry)
                .unwrap_or(false)
        },
        |spec| {
            let outcome = run_command_with_timeout(
                spec.program,
                &spec.args,
                Duration::from_millis(TCCUTIL_TIMEOUT_MS),
            );
            apply_cleanup_outcome(&outcome);
            if settle_after_clean && outcome.cleaned {
                std::thread::sleep(Duration::from_millis(TCC_POST_RESET_SETTLE_MS));
            }
            outcome
        },
    );
    if result.post_trusted {
        record_authorized_version_if_needed(current_app_version());
        try_reattach_tap_if_needed();
    }
    result
}

/// 仅在确认当前未授权时串行清理失效的 ListenEvent TCC 记录（永不误清有效授权）。
#[allow(dead_code)]
pub fn reset_stale_listen_event_if_untrusted() -> TccResetOutcome {
    perform_serialized_stale_cleanup(false).outcome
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
    Pointer {
        kind: PointerEventKind,
        x: f64,
        y: f64,
        trail: Option<crate::snow::TrailInput>,
    },
}

pub(crate) fn pointer_event_kind(event: CGEventType) -> Option<PointerEventKind> {
    use PointerButton::{Primary, Secondary};
    Some(match event {
        CGEventType::MouseMoved | CGEventType::LeftMouseDragged => PointerEventKind::Move,
        CGEventType::LeftMouseDown => PointerEventKind::Down(Primary),
        CGEventType::RightMouseDown => PointerEventKind::Down(Secondary),
        CGEventType::LeftMouseUp => PointerEventKind::Up(Primary),
        CGEventType::RightMouseUp => PointerEventKind::Up(Secondary),
        _ => return None,
    })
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
    let state = TCC_STATE.lock().map(|s| s.clone()).unwrap_or_default();
    let needs_relaunch =
        should_relaunch_after_grant(trusted, state.started_without_trust, saw_key_event);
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

/// 短生命周期独立子进程入口（`VibePaw --register-listen-event`）：
/// macOS `SkyLight` / `IOKit` 对同一进程 PID 的 `CGRequestListenEventAccess()` 有单次缓存，
/// 当主进程在清理旧版失效 TCC 记录后原位再次请求时，系统会因同 PID 缓存而跳过登记，导致应用不出现在「输入监控」列表中。
/// 通过全新 PID 的签名子进程发起一次干净的 `CGRequestListenEventAccess` + `ListenOnly` tap 探测，
/// 可强制 `tccd` 将当前版本签名登记回「输入监控」列表，随后 80ms 内静默退出。
pub fn register_listen_event_child_entry() -> i32 {
    if unsafe { CGPreflightListenEventAccess() } {
        return 0;
    }
    unsafe {
        CGRequestListenEventAccess();
    }
    let _tap = CGEventTap::new(
        CGEventTapLocation::HID,
        CGEventTapPlacement::HeadInsertEventTap,
        CGEventTapOptions::ListenOnly,
        vec![CGEventType::KeyDown],
        |_proxy, _etype, _event| None,
    );
    std::thread::sleep(Duration::from_millis(80));
    0
}

/// 拉起全新 PID 短子进程向 macOS `tccd` 重新登记当前二进制的 `ListenEvent` 条目（带 1.5s 硬超时防挂起）。
fn spawn_fresh_listen_event_registration_probe() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Ok(mut child) = Command::new(exe)
        .arg("--register-listen-event")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    else {
        return;
    };
    let deadline = Instant::now() + Duration::from_millis(1_500);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break;
            }
        }
    }
}

/// 在清理失效记录后重建主进程内的 CGEventTap，丢弃清理前创建的旧失效端口。
fn restart_tap_after_cleanup() {
    if TAP_RUNNING.load(Ordering::SeqCst) {
        TAP_RESTART_PENDING.store(true, Ordering::SeqCst);
        if let Ok(guard) = TAP_RUNLOOP.lock() {
            if let Some(rl_addr) = *guard {
                unsafe { CFRunLoopStop(rl_addr as *const std::ffi::c_void) };
            }
        }
    } else {
        try_start_tap();
    }
}

/// 零成本 macOS 输入监控一键授权流程（严格仅在用户显式点击去授权 CTA 时触发）：
/// 1. 黄金守卫：若已授权直接返回，绝不调用 tccutil；
/// 2. 通过全局共享锁 `TCC_RESET_LOCK` 串行化清理，锁内二次核验 `!is_trusted()`，彻底杜绝并发竞态；
/// 3. 清理后复检权限状态；仍未授权时拉起全新 PID 子进程突破同进程缓存将新版 VibePaw 重新登记回列表，并打开「系统设置 → 隐私与安全性 → 输入监控」。
pub fn request_input_monitoring_auth() -> InputMonitoringStatus {
    if is_trusted() {
        return get_input_monitoring_status();
    }
    let cleanup = perform_serialized_stale_cleanup(true);
    if cleanup.post_trusted {
        return get_input_monitoring_status();
    }
    if cleanup.outcome.cleaned {
        eprintln!("[vibepaw] 已自动清理旧版本失效的「输入监控」TCC 记录");
    } else if let Some(ref detail) = cleanup.outcome.detail {
        eprintln!("[vibepaw] 自动清理旧 TCC 记录未生效（已平滑回退）: {detail}");
    }
    unsafe {
        CGRequestListenEventAccess();
    }
    spawn_fresh_listen_event_registration_probe();
    restart_tap_after_cleanup();
    let (program, args) = open_privacy_settings_command_spec();
    let _ = Command::new(program).args(args).spawn();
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

pub(crate) const MACOS_INPUT_MONITORING_SETTINGS_URL: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent";

pub(crate) fn open_privacy_settings_command_spec() -> (&'static str, &'static [&'static str]) {
    ("open", &[MACOS_INPUT_MONITORING_SETTINGS_URL])
}

/// 仅打开「系统设置 → 隐私与安全性 → 输入监控」（未授权时温和调用 `CGRequestListenEventAccess` 登记条目）。
/// 严禁调用 `tccutil reset`：清理失效 TCC 记录仅允许由权限引导页显式修复 CTA (`request_input_monitoring_auth`) 触发。
pub fn open_privacy_settings() {
    if !is_trusted() {
        unsafe {
            CGRequestListenEventAccess();
        }
        spawn_fresh_listen_event_registration_probe();
    }
    let (program, args) = open_privacy_settings_command_spec();
    let _ = Command::new(program).args(args).spawn();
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
            move |_proxy: CGEventTapProxy,
                  etype: CGEventType,
                  event: &CGEvent|
                  -> Option<CGEvent> {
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
                        let code = event.get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE)
                            as u16;
                        let repeated =
                            event.get_integer_value_field(EventField::KEYBOARD_EVENT_AUTOREPEAT);
                        let kind = if matches!(etype, CGEventType::KeyDown) {
                            "keydown"
                        } else {
                            "keyup"
                        };
                        // 长按重复不重复播动画。Esc 在遮眼与安全输入期间仍要送达，避免互动模式锁死。
                        // 热路径只做原子置位，不依赖可能满队丢包的 try_send。
                        let esc_down = kind == "keydown" && code == 53;
                        if esc_down {
                            crate::snow::note_escape_pressed();
                        }
                        let repeated_down = kind == "keydown" && repeated != 0;
                        if !repeated_down
                            && (esc_down || (!cb_bridge.is_shield_active() && !is_secure_input()))
                        {
                            let _ = tx.try_send(MacTapEvent::Key {
                                kind,
                                code,
                                captured,
                            });
                        }
                    }
                    _ => {
                        if let Some(kind) = pointer_event_kind(etype) {
                            if kind == PointerEventKind::Move {
                                let t = now_ms();
                                if t - LAST_MOVE.load(Ordering::Relaxed) < MOUSE_MOVE_INTERVAL_MS {
                                    return None;
                                }
                                LAST_MOVE.store(t, Ordering::Relaxed);
                            }
                            let p = event.location();
                            let _ = tx.try_send(MacTapEvent::Pointer {
                                kind,
                                x: p.x,
                                y: p.y,
                                trail: crate::snow::capture_overlay_input(
                                    &cb_bridge, kind, matches!(etype, CGEventType::LeftMouseDown | CGEventType::LeftMouseDragged), p.x, p.y,
                                ),
                            });
                        }
                    }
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
                    TAP_PORT.store(
                        tap.mach_port.as_concrete_TypeRef() as *mut _,
                        Ordering::Relaxed,
                    );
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
                        let _ = app.emit_to("main", "pet-input", InputEvent::key("ready", ""));
                        let _ = app.emit(
                            "pet-permission",
                            serde_json::json!({
                                "accessibility": true,
                                "needsRelaunch": needs_relaunch,
                                "sawKeyEvent": saw_key,
                            }),
                        );
                    } else {
                        eprintln!(
                            "[vibepaw] 未获得「输入监控」权限：鼠标可见，但系统会屏蔽全局键盘事件"
                        );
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

    // 启动时仅识别「是否已授权」与「是否为升级后失效态」，用于提示文案；绝不在后台静默执行 tccutil。
    let initially_trusted = is_trusted();
    let current_ver = current_app_version();
    let persisted = user_home()
        .map(|h| load_record_from(&h))
        .unwrap_or_default();
    let (post_update, prev_auth_ver) =
        resolve_startup_post_update(initially_trusted, &persisted, current_ver);
    if let Ok(mut state) = TCC_STATE.lock() {
        state.started_without_trust = !initially_trusted;
        state.is_post_update = post_update;
        state.previous_authorized_version = prev_auth_ver;
    }
    if initially_trusted {
        record_authorized_version_if_needed(current_ver);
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
                MacTapEvent::Key {
                    kind,
                    code,
                    captured,
                } => {
                    if !SAW_KEY_EVENT.swap(true, Ordering::Relaxed) {
                        record_authorized_version_if_needed(current_app_version());
                        let ev_ready = InputEvent::key("ready", "");
                        let _ = worker_app.emit_to("main", "pet-input", &ev_ready);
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
                    if kind == "keydown" && code == 53 {
                        crate::snow::on_global_escape(&worker_app);
                        crate::companion::on_global_escape(&worker_app);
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
                        let _ = worker_app.emit_to("main", "pet-input", &ev_key);
                        worker_bridge.broadcast_input(&ev_key, Some((u32::from(code), captured)));
                    }
                }
                MacTapEvent::Pointer { kind, x, y, trail } => {
                    if let Some((edge, button, left_down)) = kind.button_edge() {
                        crate::snow::on_global_pointer(&worker_app, &worker_bridge, kind, x, y, trail);
                        crate::companion::on_global_pointer(&worker_app, x, y);
                        match left_down {
                            Some(true) => crate::hit::set_button_down(&worker_app, true),
                            Some(false) => {
                                crate::hit::set_button_down(&worker_app, false);
                                crate::hit::update(&worker_app, x, y);
                            }
                            None => {}
                        }
                        let ev_mouse = InputEvent::mouse(edge, button);
                        let _ = worker_app.emit_to("main", "pet-input", &ev_mouse);
                        worker_bridge.broadcast_input(&ev_mouse, None);
                    } else {
                        crate::hit::update(&worker_app, x, y);
                        crate::snow::on_global_pointer(&worker_app, &worker_bridge, kind, x, y, trail);
                        crate::companion::on_global_pointer(&worker_app, x, y);
                        let _ = worker_app.emit("pet-pointer", serde_json::json!({ "x": x, "y": y }));
                        worker_bridge.broadcast_pointer(x, y);
                    }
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
                    let _ = fallback_app.emit_to("main", "pet-input", InputEvent::key("ready", ""));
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
                    let kind = PointerEventKind::Move;
                    let stamp = crate::snow::capture_trail_input(&fallback_bridge, kind);
                    crate::snow::on_global_pointer(&fallback_app, &fallback_bridge, kind, x, y, stamp);
                    crate::companion::on_global_pointer(&fallback_app, x, y);
                    let _ = fallback_app.emit("pet-pointer", serde_json::json!({ "x": x, "y": y }));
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
                    let _ = fallback_app.emit_to("main", "pet-input", InputEvent::key("ready", ""));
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
        public_key_edge, resolve_startup_post_update, run_command_with_timeout,
        run_serialized_tcc_cleanup_with, save_record_to, should_relaunch_after_grant,
        InputMonitoringRecord, TccResetCommandSpec, TccResetOutcome, FALLBACK_ACTIVE_HOLD_MS,
        FALLBACK_ACTIVE_POLL_MS, FALLBACK_IDLE_POLL_MS, MOUSE_MOVE_INTERVAL_MS, TCCUTIL_BIN,
        TCC_SERVICE_LISTEN_EVENT, VIBEPAW_BUNDLE_ID,
    };
    use std::collections::HashSet;
    use std::os::unix::fs::{symlink, PermissionsExt};
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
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
        assert!(missing
            .detail
            .as_deref()
            .unwrap_or("")
            .contains("spawn failed"));

        let slow = run_command_with_timeout("/bin/sleep", &["2"], Duration::from_millis(75));
        assert!(slow.attempted && !slow.cleaned);
        assert_eq!(slow.detail.as_deref(), Some("tccutil timed out"));
    }

    #[test]
    fn startup_post_update_detection_is_readonly_and_never_triggers_tccutil() {
        let fresh = InputMonitoringRecord::default();
        assert!(!is_post_update_record(&fresh, "1.6.13"));
        assert_eq!(
            resolve_startup_post_update(false, &fresh, "1.6.13"),
            (false, None)
        );

        let prev = InputMonitoringRecord {
            last_authorized_version: Some("1.6.12".into()),
        };
        // 同版本不视为升级
        assert!(!is_post_update_record(&prev, "1.6.12"));
        assert_eq!(
            resolve_startup_post_update(false, &prev, "1.6.12"),
            (false, None)
        );

        // 升级到新版本且已授权（如 Developer-ID 签名延续权限）-> 非升级失效态
        assert!(is_post_update_record(&prev, "1.6.13"));
        assert_eq!(
            resolve_startup_post_update(true, &prev, "1.6.13"),
            (false, None)
        );

        // 升级到新版本且未授权 -> 仅标记 post_update 供弹窗展示引导文案，绝不自动调用 tccutil
        assert_eq!(
            resolve_startup_post_update(false, &prev, "1.6.13"),
            (true, Some("1.6.12".to_string()))
        );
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
        let tmp = std::env::temp_dir().join(format!("vibepaw-tcc-rec-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        assert_eq!(load_record_from(&tmp), InputMonitoringRecord::default());

        let rec = InputMonitoringRecord {
            last_authorized_version: Some("1.6.12".into()),
        };
        save_record_to(&tmp, &rec).expect("save should succeed");
        assert_eq!(load_record_from(&tmp), rec);

        // 兼容旧格式含未知字段的 JSON
        std::fs::write(
            tmp.join(".vibepaw").join("input-monitoring.json"),
            r#"{"lastAuthorizedVersion":"1.6.12","lastAutoResetVersion":"1.6.13"}"#,
        )
        .expect("write legacy json");
        assert_eq!(load_record_from(&tmp), rec);

        // 损坏 JSON 时优雅回退默认值
        std::fs::write(
            tmp.join(".vibepaw").join("input-monitoring.json"),
            "{broken",
        )
        .expect("write corrupt file");
        assert_eq!(load_record_from(&tmp), InputMonitoringRecord::default());
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn serialized_tcc_cleanup_aborts_when_trusted_and_prevents_concurrent_races() {
        let lock = Arc::new(Mutex::new(()));

        // 1. 持锁后复检为已授权：立刻中止，绝不触发 runner
        let called = AtomicBool::new(false);
        let trusted_res = run_serialized_tcc_cleanup_with(
            &lock,
            || true,
            || false,
            |_spec| {
                called.store(true, Ordering::SeqCst);
                TccResetOutcome {
                    attempted: true,
                    cleaned: true,
                    skipped_already_trusted: false,
                    exit_code: Some(0),
                    detail: None,
                }
            },
        );
        assert!(!called.load(Ordering::SeqCst));
        assert!(trusted_res.outcome.skipped_already_trusted);
        assert!(!trusted_res.outcome.attempted);
        assert!(trusted_res.post_trusted);

        // 2. 并发两个线程（模拟双击或重复触发 CTA 按钮）共享同一锁：严格串行且仅清理一次
        let active = Arc::new(AtomicUsize::new(0));
        let max_concurrent = Arc::new(AtomicUsize::new(0));
        let run_count = Arc::new(AtomicUsize::new(0));
        let cleaned = Arc::new(AtomicBool::new(false));
        let post_check_trusted = Arc::new(AtomicBool::new(false));

        let mut handles = Vec::new();
        for _ in 0..2 {
            let lock = Arc::clone(&lock);
            let active = Arc::clone(&active);
            let max_concurrent = Arc::clone(&max_concurrent);
            let run_count = Arc::clone(&run_count);
            let cleaned = Arc::clone(&cleaned);
            let post_check_trusted = Arc::clone(&post_check_trusted);
            handles.push(std::thread::spawn(move || {
                let mut checks = 0usize;
                run_serialized_tcc_cleanup_with(
                    &lock,
                    || {
                        checks += 1;
                        if checks == 1 {
                            false
                        } else {
                            post_check_trusted.load(Ordering::SeqCst)
                        }
                    },
                    || cleaned.load(Ordering::SeqCst),
                    |spec| {
                        assert_eq!(spec.program, TCCUTIL_BIN);
                        assert_eq!(
                            spec.args,
                            ["reset", TCC_SERVICE_LISTEN_EVENT, VIBEPAW_BUNDLE_ID]
                        );
                        let cur = active.fetch_add(1, Ordering::SeqCst) + 1;
                        max_concurrent.fetch_max(cur, Ordering::SeqCst);
                        std::thread::sleep(Duration::from_millis(40));
                        run_count.fetch_add(1, Ordering::SeqCst);
                        cleaned.store(true, Ordering::SeqCst);
                        post_check_trusted.store(true, Ordering::SeqCst);
                        active.fetch_sub(1, Ordering::SeqCst);
                        TccResetOutcome {
                            attempted: true,
                            cleaned: true,
                            skipped_already_trusted: false,
                            exit_code: Some(0),
                            detail: None,
                        }
                    },
                )
            }));
        }

        let results: Vec<_> = handles
            .into_iter()
            .map(|h| h.join().expect("thread join"))
            .collect();
        assert_eq!(max_concurrent.load(Ordering::SeqCst), 1);
        assert_eq!(run_count.load(Ordering::SeqCst), 1);
        assert_eq!(results.iter().filter(|r| r.outcome.cleaned).count(), 1);
        assert_eq!(
            results.iter().filter(|r| r.skipped_already_cleaned).count(),
            1
        );
        assert!(results.iter().any(|r| r.outcome.cleaned && r.post_trusted));
    }

    #[test]
    fn save_and_load_record_reject_symlink_file_and_symlink_dir() {
        let base = tempfile::tempdir().expect("tempdir");

        // 1. 正常写入应使用 0o600 权限原子落地，且不遗留 .tmp 临时文件
        let clean_home = base.path().join("clean_home");
        let rec = InputMonitoringRecord {
            last_authorized_version: Some("1.6.12".into()),
        };
        save_record_to(&clean_home, &rec).expect("clean save should succeed");
        let target = clean_home.join(".vibepaw").join("input-monitoring.json");
        let mode = std::fs::symlink_metadata(&target)
            .expect("metadata")
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(mode, 0o600);
        let leftover_tmps: Vec<_> = std::fs::read_dir(clean_home.join(".vibepaw"))
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftover_tmps.is_empty());

        // 2. 目标文件是符号链接：必须拒绝写入且原受害文件内容完全不变，读取也忽略符号链接
        let symlink_file_home = base.path().join("symlink_file_home");
        let state_dir = symlink_file_home.join(".vibepaw");
        std::fs::create_dir_all(&state_dir).unwrap();
        let victim = base.path().join("victim.txt");
        std::fs::write(&victim, "DO_NOT_OVERWRITE").unwrap();
        symlink(&victim, state_dir.join("input-monitoring.json")).unwrap();

        let err =
            save_record_to(&symlink_file_home, &rec).expect_err("must reject symlink target file");
        assert!(err.contains("符号链接"));
        assert_eq!(
            std::fs::read_to_string(&victim).unwrap(),
            "DO_NOT_OVERWRITE"
        );
        assert_eq!(
            load_record_from(&symlink_file_home),
            InputMonitoringRecord::default()
        );

        // 3. ~/.vibepaw 目录本身是符号链接：必须拒绝写入且目标目录无文件产生
        let symlink_dir_home = base.path().join("symlink_dir_home");
        std::fs::create_dir_all(&symlink_dir_home).unwrap();
        let outside_dir = base.path().join("outside_dir");
        std::fs::create_dir_all(&outside_dir).unwrap();
        symlink(&outside_dir, symlink_dir_home.join(".vibepaw")).unwrap();

        let dir_err = save_record_to(&symlink_dir_home, &rec)
            .expect_err("must reject symlink state directory");
        assert!(dir_err.contains("符号链接"));
        assert!(!outside_dir.join("input-monitoring.json").exists());
    }

    #[test]
    fn open_privacy_settings_only_opens_settings_and_never_invokes_tccutil() {
        let (program, args) = super::open_privacy_settings_command_spec();
        assert_eq!(program, "open");
        assert_eq!(args, &[super::MACOS_INPUT_MONITORING_SETTINGS_URL]);
        assert!(!program.contains("tccutil"));
        assert!(args.iter().all(|a| !a.contains("tccutil")));

        let src = include_str!("input_mac.rs");
        let fn_start = src
            .find("pub fn open_privacy_settings()")
            .expect("open_privacy_settings must exist");
        let fn_body = &src[fn_start..(fn_start + 320).min(src.len())];
        assert!(
            !fn_body.contains("request_input_monitoring_auth"),
            "open_privacy_settings must not delegate to request_input_monitoring_auth"
        );
        assert!(
            !fn_body.contains("perform_serialized_stale_cleanup") && !fn_body.contains("tccutil"),
            "open_privacy_settings must never invoke tccutil reset"
        );
    }
}
