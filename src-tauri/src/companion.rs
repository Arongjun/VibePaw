// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 全屏桌面小黑球（嘿咻）陪伴层后端：
//! - 复用 VibePaw 跨平台透明覆层与屏幕/Dock/窗口顶边采集原语
//! - 平时全屏完全穿透桌面，仅光标悬停至小黑球或操作菜单时动态接管鼠标；Esc 一键安全恢复穿透
//! - 严格窗口权限隔离：`"companion-overlay"` 仅允许订阅流、汇报命中与请求播放音效

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::safe_fs;
use crate::snow::{self, BoundDisplay, PlatformSample};
#[cfg(target_os = "macos")]
use crate::snow_platform_mac as native;
#[cfg(target_os = "windows")]
use crate::snow_platform_win as native;

pub(crate) const OVERLAY_LABEL: &str = "companion-overlay";
const CONFIG_FILE: &str = "companion.json";
const CONFIG_LIMIT: usize = 8 * 1024;
const POLL_INTERVAL: Duration = Duration::from_millis(480);
const POINTER_THROTTLE_NEAR_MS: u64 = 16;
const POINTER_THROTTLE_FAR_MS: u64 = 55;

pub const ALLOWED_COMPANION_ACTIONS: &[&str] = &[
    "dispatch",
    "recall_all",
    "trick",
    "bowling",
    "tower",
    "merge_all",
    "sneeze",
    "perch",
    "typing",
    "sleep_on",
    "sleep_off",
    "escape",
];

pub const ALLOWED_COMPANION_SFX: &[&str] = &[
    "call",
    "merge",
    "explode",
    "sneeze",
    "bowling-hit",
    "click",
    "grumpy",
];

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionConfig {
    pub enabled: bool,
    pub count: i32,
    pub mode: String,
    pub style: String,
    pub sleep_circle: bool,
    pub window_perch: bool,
}

impl Default for CompanionConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            count: 6,
            mode: "always".to_string(),
            style: "auto".to_string(),
            sleep_circle: true,
            window_perch: true,
        }
    }
}

impl CompanionConfig {
    pub fn normalized(mut self) -> Self {
        self.count = self.count.clamp(3, 12);
        if !matches!(self.mode.as_str(), "always" | "idle" | "manual") {
            self.mode = "always".to_string();
        }
        if !matches!(self.style.as_str(), "heixiu" | "auto") {
            self.style = "auto".to_string();
        }
        self
    }

    pub fn apply_patch(&mut self, patch: CompanionConfigPatch) {
        if let Some(enabled) = patch.enabled {
            self.enabled = enabled;
        }
        if let Some(count) = patch.count {
            self.count = count.round() as i32;
        }
        if let Some(mode) = patch.mode {
            self.mode = mode;
        }
        if let Some(style) = patch.style {
            self.style = style;
        }
        if let Some(sleep_circle) = patch.sleep_circle {
            self.sleep_circle = sleep_circle;
        }
        if let Some(window_perch) = patch.window_perch {
            self.window_perch = window_perch;
        }
        *self = self.clone().normalized();
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct CompanionConfigPatch {
    pub enabled: Option<bool>,
    pub count: Option<f64>,
    pub mode: Option<String>,
    pub style: Option<String>,
    pub sleep_circle: Option<bool>,
    pub window_perch: Option<bool>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PetAnchor {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionSnapshot {
    pub config: CompanionConfig,
    pub skin: String,
    pub surfaces: Option<Value>,
    pub pet_anchor: Option<PetAnchor>,
}

struct CompanionInner {
    config: CompanionConfig,
    skin: String,
    channel: Option<Channel<Value>>,
    bound: Option<BoundDisplay>,
    last_surfaces: Option<Value>,
    pet_anchor: Option<PetAnchor>,
    hover_hit: bool,
    fullscreen_active: bool,
    generation: u64,
}

impl Default for CompanionInner {
    fn default() -> Self {
        Self {
            config: CompanionConfig::default(),
            skin: "xiaohei2d".to_string(),
            channel: None,
            bound: None,
            last_surfaces: None,
            pet_anchor: None,
            hover_hit: false,
            fullscreen_active: false,
            generation: 0,
        }
    }
}

pub struct CompanionState {
    inner: Mutex<CompanionInner>,
    active_flag: AtomicBool,
    last_pointer_ms: AtomicU64,
}

impl CompanionState {
    pub fn new() -> Self {
        let loaded = load_config_default();
        Self {
            inner: Mutex::new(CompanionInner {
                config: loaded,
                ..CompanionInner::default()
            }),
            active_flag: AtomicBool::new(false),
            last_pointer_ms: AtomicU64::new(0),
        }
    }

    pub fn saved_enabled(&self) -> bool {
        self.inner
            .lock()
            .map(|g| g.config.enabled)
            .unwrap_or(false)
    }

    fn send_msg(&self, msg: Value) {
        let ch = self.inner.lock().ok().and_then(|g| g.channel.clone());
        if let Some(channel) = ch {
            let _ = channel.send(msg);
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn default_config_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)?;
    Some(home.join(".vibepaw").join(CONFIG_FILE))
}

pub fn load_config_from(path: &Path) -> CompanionConfig {
    let Ok(Some(raw)) = safe_fs::read_to_string_no_symlink(path, CONFIG_LIMIT) else {
        return CompanionConfig::default();
    };
    serde_json::from_str::<CompanionConfig>(&raw)
        .map(CompanionConfig::normalized)
        .unwrap_or_default()
}

pub fn save_config_to(path: &Path, config: &CompanionConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        safe_fs::ensure_secure_dir(parent)
            .map_err(|e| format!("无法准备小黑球配置目录: {e}"))?;
    }
    let normalized = config.clone().normalized();
    let json = serde_json::to_string_pretty(&normalized)
        .map_err(|e| format!("序列化小黑球配置失败: {e}"))?;
    safe_fs::write_atomic_0600(path, json.as_bytes())
        .map_err(|e| format!("保存小黑球配置失败: {e}"))
}

fn load_config_default() -> CompanionConfig {
    default_config_path()
        .map(|p| load_config_from(&p))
        .unwrap_or_default()
}

fn save_config_default(config: &CompanionConfig) {
    if let Some(path) = default_config_path() {
        let _ = save_config_to(&path, config);
    }
}

pub fn is_overlay_command_allowed(cmd: &str) -> bool {
    matches!(
        cmd,
        "subscribe_companion_stream"
            | "companion_get_state"
            | "companion_set_hover_hit"
            | "companion_emit_sfx"
    )
}

pub fn authorize_control_caller(caller_label: &str, cmd: &str) -> Result<(), String> {
    if !matches!(caller_label, "main" | "pet-menu") {
        return Err(format!("unauthorized {cmd} caller: {caller_label}"));
    }
    Ok(())
}

pub fn authorize_overlay_caller(caller_label: &str, cmd: &str) -> Result<(), String> {
    if caller_label != OVERLAY_LABEL {
        return Err(format!("unauthorized {cmd} caller: {caller_label}"));
    }
    Ok(())
}

pub fn validate_action_name(action: &str) -> Result<(), String> {
    if ALLOWED_COMPANION_ACTIONS.contains(&action) {
        Ok(())
    } else {
        Err(format!("disallowed companion action: {action}"))
    }
}

pub fn validate_sfx_kind(kind: &str) -> Result<(), String> {
    if ALLOWED_COMPANION_SFX.contains(&kind) {
        Ok(())
    } else {
        Err(format!("disallowed companion sfx: {kind}"))
    }
}

fn surfaces_json(host: &BoundDisplay, sample: &PlatformSample, fullscreen_active: bool) -> Value {
    let windows: Vec<Value> = sample
        .windows
        .iter()
        .take(18)
        .map(|w| {
            json!({
                "id": w.id,
                "x": w.x,
                "y": w.y,
                "w": w.w,
                "h": w.h,
                "zOrder": w.z_order,
            })
        })
        .collect();
    let dock = sample.dock.as_ref().map(|d| {
        json!({
            "x": d.x,
            "y": d.y,
            "w": d.w,
            "h": d.h,
            "side": d.side,
            "bottomGap": d.bottom_gap,
        })
    });
    json!({
        "screenW": host.screen_w,
        "screenH": host.screen_h,
        "dock": dock,
        "windows": windows,
        "fullscreenActive": fullscreen_active,
    })
}

fn compute_main_pet_anchor(app: &AppHandle, host: &BoundDisplay) -> Option<PetAnchor> {
    let main = app.get_webview_window("main")?;
    let pos = main.outer_position().ok()?;
    let size = main.outer_size().ok()?;
    let scale = host.scale.max(0.5);
    let lx = (f64::from(pos.x) - host.phys_x) / scale;
    let ly = (f64::from(pos.y) - host.phys_y) / scale;
    let lw = f64::from(size.width) / scale;
    let lh = f64::from(size.height) / scale;
    if !(lx.is_finite() && ly.is_finite() && lw > 10.0 && lh > 10.0) {
        return None;
    }
    Some(PetAnchor {
        x: lx,
        y: ly,
        w: lw,
        h: lh,
    })
}

pub(crate) fn is_overlay_active(app: &AppHandle) -> bool {
    app.try_state::<Arc<CompanionState>>()
        .map(|s| s.active_flag.load(Ordering::Acquire))
        .unwrap_or(false)
}

pub(crate) fn is_overlay_visible(app: &AppHandle) -> bool {
    let Some(state) = app.try_state::<Arc<CompanionState>>() else {
        return false;
    };
    if !state.active_flag.load(Ordering::Acquire) {
        return false;
    }
    state
        .inner
        .try_lock()
        .map(|g| g.config.enabled && !g.fullscreen_active)
        .unwrap_or(false)
}

fn raise_overlay_within_band_on_main(app: &AppHandle, label: &str) {
    let Some(win) = app.get_webview_window(label) else {
        return;
    };
    let Ok(raw) = snow::native_handle(&win) else {
        return;
    };
    #[cfg(target_os = "macos")]
    {
        let _ = native::set_overlay_level(raw, native::overlay_level());
        let _ = native::set_overlay_visible(raw, true);
    }
    #[cfg(target_os = "windows")]
    {
        let _ = native::raise_sibling(raw);
    }
}

/// 兄弟窗口按自底向上顺序抬升：`settings-center` 必须先于 `main`、`vibe-card`、`pet-menu`、`pet-fan`，
/// 避免 Windows 上 `SetWindowPos(HWND_TOPMOST)` 将更大的设置中心窗口反盖在战报窗或右键菜单之上。
pub(crate) const PET_SIBLING_Z_ORDER: [&str; 5] = [
    "settings-center",
    "main",
    "vibe-card",
    "pet-menu",
    "pet-fan",
];

/// 统一维护全屏覆层与主宠的稳定 Z 序梯队（macOS + Windows 通用）：
/// 桌面底层烟花 < 冬日飘雪 < 窗口种草（窗台花园） < 桌面小球（小黑球/橘子/奶豆） < 置顶烟花 < 设置中心 < 主宠 < 战报与右键菜单。
pub(crate) fn raise_pet_siblings_on_main(app: &AppHandle) {
    if crate::garden::is_overlay_visible(app) {
        raise_overlay_within_band_on_main(app, crate::garden::OVERLAY_LABEL);
    }
    if is_overlay_visible(app) {
        raise_overlay_within_band_on_main(app, OVERLAY_LABEL);
    }
    if crate::fireworks::is_topmost_visible(app) {
        raise_overlay_within_band_on_main(app, crate::fireworks::OVERLAY_LABEL);
    }
    for label in PET_SIBLING_Z_ORDER {
        if let Some(win) = app.get_webview_window(label) {
            if !win.is_visible().unwrap_or(false) {
                continue;
            }
            if let Ok(raw) = snow::native_handle(&win) {
                #[cfg(target_os = "macos")]
                {
                    let _ = native::set_window_level(raw, native::overlay_level() as isize + 1);
                }
                #[cfg(target_os = "windows")]
                {
                    let _ = native::raise_sibling(raw);
                }
            }
        }
    }
}

fn apply_overlay_passthrough_on_main(app: &AppHandle, ignore_mouse: bool) {
    let h = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(win) = h.get_webview_window(OVERLAY_LABEL) {
            if let Ok(raw) = snow::native_handle(&win) {
                let _ = native::set_overlay_passthrough(raw, ignore_mouse);
            }
        }
    });
}

fn apply_overlay_visible_on_main(app: &AppHandle, visible: bool, avoid_fullscreen: bool) {
    let h = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(win) = h.get_webview_window(OVERLAY_LABEL) {
            if let Ok(raw) = snow::native_handle(&win) {
                #[cfg(target_os = "macos")]
                {
                    let _ = native::set_collection_behavior(
                        raw,
                        native::collection_behavior(avoid_fullscreen),
                    );
                    // 录屏/屏幕录制始终可采集到小黑球
                    let _ = native::set_sharing_type(raw, native::sharing_type(false));
                }
                #[cfg(target_os = "windows")]
                {
                    let _ = avoid_fullscreen;
                    let _ = native::set_capture_exclusion(raw, false);
                }
                #[cfg(not(any(target_os = "macos", target_os = "windows")))]
                {
                    let _ = avoid_fullscreen;
                }
                if !visible {
                    let _ = native::set_overlay_passthrough(raw, true);
                }
                let _ = native::set_overlay_visible(raw, visible);
            }
        }
        if visible {
            raise_pet_siblings_on_main(&h);
        }
    });
}

/// 当用户切换「全屏看视频自动隐藏（免打扰）」时，立即同步小黑球陪伴层的窗口行为与显隐状态。
pub(crate) fn apply_fullscreen_state(
    app: &AppHandle,
    avoid_fullscreen: bool,
    overlay_blocked: bool,
) {
    let Some(state) = app.try_state::<Arc<CompanionState>>() else {
        return;
    };
    if !state.active_flag.load(Ordering::Acquire) {
        return;
    }
    let effective_fs = avoid_fullscreen && overlay_blocked;
    let payload_to_send = if let Ok(mut g) = state.inner.lock() {
        g.fullscreen_active = effective_fs;
        if effective_fs {
            g.hover_hit = false;
        }
        if let Some(ref mut s) = g.last_surfaces {
            if let Some(obj) = s.as_object_mut() {
                obj.insert("fullscreenActive".to_string(), json!(effective_fs));
            }
        }
        g.channel
            .clone()
            .zip(g.last_surfaces.clone())
    } else {
        None
    };

    apply_overlay_visible_on_main(app, !effective_fs, avoid_fullscreen);
    if let Some((ch, surfaces)) = payload_to_send {
        let _ = ch.send(json!({ "type": "surfaces", "payload": surfaces }));
    }
}

fn configure_overlay_window_on_main(
    app: &AppHandle,
    host: &BoundDisplay,
    initial_hidden: bool,
) -> Result<(), String> {
    let Some(win) = app.get_webview_window(OVERLAY_LABEL) else {
        return Err("companion-overlay window missing".to_string());
    };
    let raw = snow::native_handle(&win).map_err(|e| e.to_string())?;
    let _ = native::configure_overlay(raw);
    let _ = native::set_overlay_passthrough(raw, true);
    let _ = native::set_overlay_level(raw, native::overlay_level());
    #[cfg(target_os = "macos")]
    {
        let avoid_fs = crate::hide_on_fullscreen_enabled();
        let _ = native::set_collection_behavior(raw, native::collection_behavior(avoid_fs));
        // 录屏始终允许采集小黑球（NSWindowSharingReadOnly = 1）
        let _ = native::set_sharing_type(raw, native::sharing_type(false));
    }
    #[cfg(target_os = "windows")]
    {
        let _ = native::set_capture_exclusion(raw, false);
    }
    let _ = native::place_overlay(raw, host);
    let _ = native::set_overlay_visible(raw, !initial_hidden);
    if !initial_hidden {
        raise_pet_siblings_on_main(app);
    }
    Ok(())
}

pub async fn open_overlay(app: &AppHandle, state: &Arc<CompanionState>) -> Result<(), String> {
    let prev_host = state.inner.lock().ok().and_then(|g| g.bound.clone());
    let host = snow::resolve_host(app, prev_host.as_ref())
        .ok_or_else(|| "无法识别当前主显示器尺寸".to_string())?;
    let sample = native::capture(&host);
    let overlay_blocked = snow::has_maximized_or_fullscreen_app(&host, &sample);
    let effective_fs = overlay_blocked && crate::hide_on_fullscreen_enabled();
    let surfaces = surfaces_json(&host, &sample, effective_fs);
    let anchor = compute_main_pet_anchor(app, &host);

    let generation = {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        g.generation = g.generation.wrapping_add(1);
        g.bound = Some(host.clone());
        g.last_surfaces = Some(surfaces.clone());
        g.pet_anchor = anchor;
        g.fullscreen_active = effective_fs;
        g.hover_hit = false;
        g.generation
    };
    state.active_flag.store(true, Ordering::Release);

    let host_for_main = host.clone();
    snow::on_main(app, move |app| -> Result<(), String> {
        if app.get_webview_window(OVERLAY_LABEL).is_none() {
            let builder = WebviewWindowBuilder::new(
                app,
                OVERLAY_LABEL,
                WebviewUrl::App("companion-overlay.html".into()),
            )
            .title("小黑球陪伴层")
            .inner_size(host_for_main.screen_w, host_for_main.screen_h)
            .position(host_for_main.logical_x, host_for_main.logical_y)
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .minimizable(false)
            .maximizable(false)
            .skip_taskbar(true)
            .accept_first_mouse(true)
            .focused(false)
            .focusable(false)
            .visible(false);
            #[cfg(target_os = "windows")]
            let builder = {
                let main = app
                    .get_webview_window("main")
                    .ok_or("Missing main window for companion overlay class")?;
                let main_raw = snow::native_handle(&main).map_err(|e| e.to_string())?;
                builder.window_classname(native::register_overlay_class(main_raw)?)
            };
            builder
                .build()
                .map_err(|err| format!("无法创建小黑球陪伴层: {err}"))?;
        }
        configure_overlay_window_on_main(app, &host_for_main, effective_fs)
    })
    .await??;

    // 推送初始状态（若 channel 已连接）
    if let Ok(g) = state.inner.lock() {
        if let Some(ch) = g.channel.clone() {
            let _ = ch.send(json!({ "type": "config", "payload": g.config }));
            let _ = ch.send(json!({ "type": "skin", "payload": { "skin": g.skin } }));
            let _ = ch.send(json!({ "type": "surfaces", "payload": surfaces }));
            if let Some(a) = anchor {
                let _ = ch.send(json!({ "type": "petAnchor", "payload": a }));
            }
        }
    }

    // 启动后台表面与主宠锚点轮询线程（随 generation 失效或关闭自动退出）
    let poll_app = app.clone();
    let poll_state = Arc::clone(state);
    std::thread::spawn(move || {
        let mut last_surfaces_str = String::new();
        let mut last_anchor: Option<PetAnchor> = None;
        loop {
            std::thread::sleep(POLL_INTERVAL);
            if !poll_state.active_flag.load(Ordering::Acquire) {
                break;
            }
            let (cur_gen, prev_host) = match poll_state.inner.lock() {
                Ok(g) => (g.generation, g.bound.clone()),
                Err(_) => break,
            };
            if cur_gen != generation {
                break;
            }
            let Some(host) = snow::resolve_host(&poll_app, prev_host.as_ref()) else {
                continue;
            };
            let host_changed = prev_host
                .as_ref()
                .map(|old| !snow::same_host(old, &host))
                .unwrap_or(true);
            if host_changed {
                let h = poll_app.clone();
                let next_host = host.clone();
                let _ = poll_app.run_on_main_thread(move || {
                    if let Some(win) = h.get_webview_window(OVERLAY_LABEL) {
                        if let Ok(raw) = snow::native_handle(&win) {
                            let _ = native::place_overlay(raw, &next_host);
                        }
                    }
                });
            }
            let sample = native::capture(&host);
            crate::sync_fullscreen_from_sample(&poll_app, sample.fullscreen);
            let avoid_fs = crate::hide_on_fullscreen_enabled();
            let overlay_blocked = snow::has_maximized_or_fullscreen_app(&host, &sample);
            let effective_fs = overlay_blocked && avoid_fs;
            let surfaces = surfaces_json(&host, &sample, effective_fs);
            let anchor = compute_main_pet_anchor(&poll_app, &host);

            let mut fs_transition: Option<bool> = None;
            let channel = if let Ok(mut g) = poll_state.inner.lock() {
                if g.generation != generation {
                    break;
                }
                if effective_fs != g.fullscreen_active {
                    fs_transition = Some(effective_fs);
                    if effective_fs {
                        g.hover_hit = false;
                    }
                }
                g.fullscreen_active = effective_fs;
                g.bound = Some(host.clone());
                g.last_surfaces = Some(surfaces.clone());
                if anchor.is_some() {
                    g.pet_anchor = anchor;
                }
                g.channel.clone()
            } else {
                break;
            };

            if let Some(now_fs) = fs_transition {
                apply_overlay_visible_on_main(&poll_app, !now_fs, avoid_fs);
            }
            if let Some(ch) = channel {
                let serialized = surfaces.to_string();
                if serialized != last_surfaces_str {
                    last_surfaces_str = serialized;
                    let _ = ch.send(json!({ "type": "surfaces", "payload": surfaces }));
                }
                if anchor != last_anchor {
                    last_anchor = anchor;
                    if let Some(a) = anchor {
                        let _ = ch.send(json!({ "type": "petAnchor", "payload": a }));
                    }
                }
            }
        }
    });

    Ok(())
}

pub async fn close_overlay(app: &AppHandle, state: &Arc<CompanionState>) -> Result<(), String> {
    state.active_flag.store(false, Ordering::Release);
    if let Ok(mut g) = state.inner.lock() {
        g.generation = g.generation.wrapping_add(1);
        g.channel = None;
        g.hover_hit = false;
    }
    let _ = snow::on_main(app, |app| {
        if let Some(win) = app.get_webview_window(OVERLAY_LABEL) {
            if let Ok(raw) = snow::native_handle(&win) {
                let _ = native::set_overlay_passthrough(raw, true);
                let _ = native::set_overlay_visible(raw, false);
            }
            let _ = win.destroy();
        }
    })
    .await;
    Ok(())
}

pub(crate) fn on_global_pointer(app: &AppHandle, x: f64, y: f64) {
    let Some(state) = app.try_state::<Arc<CompanionState>>() else {
        return;
    };
    if !state.active_flag.load(Ordering::Acquire) {
        return;
    }
    let now = now_ms();
    let prev = state.last_pointer_ms.load(Ordering::Relaxed);
    if now.saturating_sub(prev) < POINTER_THROTTLE_NEAR_MS {
        return;
    }

    let (bound, ch, fs, hover_hit) = match state.inner.try_lock() {
        Ok(g) => (
            g.bound.clone(),
            g.channel.clone(),
            g.fullscreen_active,
            g.hover_hit,
        ),
        Err(_) => return,
    };
    if fs {
        return;
    }
    let (Some(host), Some(channel)) = (bound, ch) else {
        return;
    };
    let (lx, ly) = snow::pointer_local(x, y, &host);
    if !snow::point_inside(&host, lx, ly) {
        return;
    }
    // 扩大底部活动带至 380px，确保悬停在球体上方圆弧右键菜单时始终保持 60Hz 丝滑响应
    let host_h = (host.phys_h as f64) / host.scale.max(1.0);
    let near_active_band = hover_hit || ly >= (host_h - 380.0);
    if !near_active_band && now.saturating_sub(prev) < POINTER_THROTTLE_FAR_MS {
        return;
    }
    state.last_pointer_ms.store(now, Ordering::Relaxed);
    let _ = channel.send(json!({
        "type": "pointer",
        "payload": { "x": lx, "y": ly },
    }));
}

pub(crate) fn on_global_escape(app: &AppHandle) {
    let Some(state) = app.try_state::<Arc<CompanionState>>() else {
        return;
    };
    if !state.active_flag.load(Ordering::Acquire) {
        return;
    }
    if let Ok(mut g) = state.inner.try_lock() {
        g.hover_hit = false;
        if let Some(ch) = g.channel.clone() {
            let _ = ch.send(json!({
                "type": "action",
                "payload": { "action": "escape" }
            }));
        }
    }
    apply_overlay_passthrough_on_main(app, true);
}

#[tauri::command]
pub async fn subscribe_companion_stream(
    window: WebviewWindow,
    state: State<'_, Arc<CompanionState>>,
    channel: Channel<Value>,
) -> Result<(), String> {
    authorize_overlay_caller(window.label(), "subscribe_companion_stream")?;
    let snapshot = {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        g.channel = Some(channel.clone());
        CompanionSnapshot {
            config: g.config.clone(),
            skin: g.skin.clone(),
            surfaces: g.last_surfaces.clone(),
            pet_anchor: g.pet_anchor,
        }
    };
    let _ = channel.send(json!({ "type": "config", "payload": snapshot.config }));
    let _ = channel.send(json!({ "type": "skin", "payload": { "skin": snapshot.skin } }));
    if let Some(s) = snapshot.surfaces {
        let _ = channel.send(json!({ "type": "surfaces", "payload": s }));
    }
    if let Some(a) = snapshot.pet_anchor {
        let _ = channel.send(json!({ "type": "petAnchor", "payload": a }));
    }
    Ok(())
}

#[tauri::command]
pub async fn companion_get_state(
    window: WebviewWindow,
    state: State<'_, Arc<CompanionState>>,
) -> Result<CompanionSnapshot, String> {
    let label = window.label();
    if !matches!(label, "main" | "pet-menu" | OVERLAY_LABEL) {
        return Err(format!("unauthorized companion_get_state caller: {label}"));
    }
    let g = state.inner.lock().map_err(|e| e.to_string())?;
    Ok(CompanionSnapshot {
        config: g.config.clone(),
        skin: g.skin.clone(),
        surfaces: g.last_surfaces.clone(),
        pet_anchor: g.pet_anchor,
    })
}

#[tauri::command]
pub async fn companion_set_config(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<CompanionState>>,
    patch: CompanionConfigPatch,
) -> Result<CompanionConfig, String> {
    authorize_control_caller(window.label(), "companion_set_config")?;
    let next = {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        g.config.apply_patch(patch);
        g.config.clone()
    };
    save_config_default(&next);

    let arc_state = Arc::clone(state.inner());
    if next.enabled {
        if app.get_webview_window(OVERLAY_LABEL).is_none()
            || !arc_state.active_flag.load(Ordering::Acquire)
        {
            open_overlay(&app, &arc_state).await?;
        }
        arc_state.send_msg(json!({ "type": "config", "payload": next }));
    } else {
        close_overlay(&app, &arc_state).await?;
    }
    let _ = app.emit_to("main", "companion-config-changed", &next);
    Ok(next)
}

#[tauri::command]
pub async fn companion_set_hover_hit(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<CompanionState>>,
    hit: bool,
) -> Result<(), String> {
    authorize_overlay_caller(window.label(), "companion_set_hover_hit")?;
    let effective_hit = {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        let next = hit && !g.fullscreen_active && g.config.enabled;
        if g.hover_hit == next {
            return Ok(());
        }
        g.hover_hit = next;
        next
    };
    apply_overlay_passthrough_on_main(&app, !effective_hit);
    Ok(())
}

#[tauri::command]
pub async fn companion_action(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<CompanionState>>,
    action: String,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<(), String> {
    authorize_control_caller(window.label(), "companion_action")?;
    validate_action_name(&action)?;
    // 若用户点击「派 1 只」或「变花样」而覆盖层未开启，自动开启之
    let need_open = {
        let g = state.inner.lock().map_err(|e| e.to_string())?;
        !g.config.enabled && matches!(action.as_str(), "dispatch" | "trick" | "bowling" | "tower" | "merge_all" | "perch")
    };
    if need_open {
        let next = {
            let mut g = state.inner.lock().map_err(|e| e.to_string())?;
            g.config.enabled = true;
            g.config.clone()
        };
        save_config_default(&next);
        open_overlay(&app, state.inner()).await?;
        let _ = app.emit_to("main", "companion-config-changed", &next);
    }
    state.send_msg(json!({
        "type": "action",
        "payload": {
            "action": action,
            "x": x,
            "y": y,
        }
    }));
    Ok(())
}

#[tauri::command]
pub async fn companion_set_skin(
    window: WebviewWindow,
    state: State<'_, Arc<CompanionState>>,
    skin: String,
) -> Result<(), String> {
    crate::require_main_window(window.label(), "companion_set_skin")?;
    let trimmed = skin.trim().chars().take(48).collect::<String>();
    if trimmed.is_empty() {
        return Ok(());
    }
    {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        if g.skin == trimmed {
            return Ok(());
        }
        g.skin = trimmed.clone();
    }
    state.send_msg(json!({
        "type": "skin",
        "payload": { "skin": trimmed },
    }));
    Ok(())
}

#[tauri::command]
pub async fn companion_set_pet_anchor(
    window: WebviewWindow,
    state: State<'_, Arc<CompanionState>>,
    anchor: PetAnchor,
) -> Result<(), String> {
    crate::require_main_window(window.label(), "companion_set_pet_anchor")?;
    if !(anchor.x.is_finite()
        && anchor.y.is_finite()
        && anchor.w.is_finite()
        && anchor.h.is_finite())
    {
        return Err("invalid pet anchor".to_string());
    }
    {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        g.pet_anchor = Some(anchor);
    }
    state.send_msg(json!({
        "type": "petAnchor",
        "payload": anchor,
    }));
    Ok(())
}

#[tauri::command]
pub async fn companion_emit_sfx(
    app: AppHandle,
    window: WebviewWindow,
    kind: String,
    payload: Option<Value>,
) -> Result<(), String> {
    authorize_overlay_caller(window.label(), "companion_emit_sfx")?;
    validate_sfx_kind(&kind)?;
    let _ = app.emit_to(
        "main",
        "companion-sfx",
        json!({ "kind": kind, "payload": payload }),
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn companion_config_clamps_bounds_and_rejects_unknown_enums() {
        let mut cfg = CompanionConfig::default();
        assert!(cfg.enabled);
        assert_eq!(cfg.count, 6);
        assert_eq!(cfg.mode, "always");
        assert_eq!(cfg.style, "auto");

        cfg.apply_patch(CompanionConfigPatch {
            enabled: Some(false),
            count: Some(99.0),
            mode: Some("bogus".into()),
            style: Some("human".into()),
            sleep_circle: Some(false),
            window_perch: Some(true),
        });
        assert!(!cfg.enabled);
        assert_eq!(cfg.count, 12);
        assert_eq!(cfg.mode, "always");
        assert_eq!(cfg.style, "auto");
        assert!(!cfg.sleep_circle);

        cfg.apply_patch(CompanionConfigPatch {
            count: Some(1.0),
            mode: Some("idle".into()),
            style: Some("heixiu".into()),
            ..Default::default()
        });
        assert_eq!(cfg.count, 3);
        assert_eq!(cfg.mode, "idle");
        assert_eq!(cfg.style, "heixiu");
    }

    #[test]
    fn pet_sibling_z_order_keeps_settings_center_below_vibe_card_and_menus() {
        let idx = |label: &str| {
            PET_SIBLING_Z_ORDER
                .iter()
                .position(|&entry| entry == label)
                .unwrap_or_else(|| panic!("missing sibling {label}"))
        };
        assert!(idx("settings-center") < idx("main"));
        assert!(idx("settings-center") < idx("vibe-card"));
        assert!(idx("settings-center") < idx("pet-menu"));
        assert!(idx("settings-center") < idx("pet-fan"));
    }

    #[test]
    fn companion_config_persists_safely_in_tempdir() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(".vibepaw").join(CONFIG_FILE);
        let cfg = CompanionConfig {
            enabled: true,
            count: 9,
            mode: "manual".into(),
            style: "auto".into(),
            sleep_circle: false,
            window_perch: true,
        };
        save_config_to(&path, &cfg).unwrap();
        let loaded = load_config_from(&path);
        assert_eq!(loaded, cfg);
    }

    #[test]
    fn companion_overlay_permissions_and_allowlists_are_strict() {
        assert!(is_overlay_command_allowed("subscribe_companion_stream"));
        assert!(is_overlay_command_allowed("companion_get_state"));
        assert!(is_overlay_command_allowed("companion_set_hover_hit"));
        assert!(is_overlay_command_allowed("companion_emit_sfx"));
        assert!(!is_overlay_command_allowed("companion_set_config"));
        assert!(!is_overlay_command_allowed("read_clipboard_text"));
        assert!(!is_overlay_command_allowed("quit_app"));

        assert!(authorize_control_caller("main", "companion_set_config").is_ok());
        assert!(authorize_control_caller("pet-menu", "companion_set_config").is_ok());
        assert!(authorize_control_caller(OVERLAY_LABEL, "companion_set_config").is_err());
        assert!(authorize_overlay_caller(OVERLAY_LABEL, "companion_set_hover_hit").is_ok());
        assert!(authorize_overlay_caller("main", "companion_set_hover_hit").is_err());

        assert!(validate_action_name("dispatch").is_ok());
        assert!(validate_action_name("trick").is_ok());
        assert!(validate_action_name("delete_everything").is_err());
        assert!(validate_sfx_kind("merge").is_ok());
        assert!(validate_sfx_kind("exec").is_err());
    }
}
