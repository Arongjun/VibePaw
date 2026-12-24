// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 全屏跨平台「窗台花园与草帽园丁猫」覆层后端（macOS + Windows）：
//! - 复用 VibePaw 跨平台顶层窗口外框、Z 序遮挡矩形、Dock/任务栏与全屏状态采集原语
//! - 平时全屏完全穿透桌面，仅光标悬停至园丁猫、窗台草坪/花朵或快捷菜单时动态接管鼠标；Esc 一键恢复穿透
//! - 严格窗口权限隔离：`"garden-overlay"` 仅允许订阅几何/指针流、汇报命中与保存受限花圃/外观偏好
//! - 玩法与素材致谢 buyicxp/window-gardener (MIT License)

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::safe_fs;
use crate::snow::{self, BoundDisplay, Foreground, PlatformSample};
#[cfg(target_os = "macos")]
use crate::snow_platform_mac as native;
#[cfg(target_os = "windows")]
use crate::snow_platform_win as native;

pub(crate) const OVERLAY_LABEL: &str = "garden-overlay";
const CONFIG_FILE: &str = "garden.json";
const CONFIG_LIMIT: usize = 16 * 1024;
const IDLE_POLL_INTERVAL: Duration = Duration::from_millis(360);
const IDLE_WAKE_SLICE: Duration = Duration::from_millis(24);
const DRAG_REFRESH: Duration = Duration::from_millis(12);
const DRAG_FULL_SCAN_INTERVAL: Duration = Duration::from_millis(260);
const POINTER_THROTTLE_NEAR_MS: u64 = 16;
const POINTER_THROTTLE_FAR_MS: u64 = 45;
const MAX_CUSTOM_FLOWERS: usize = 16;
const MAX_SPECIES_ID: i32 = 11;

pub const ALLOWED_GARDEN_ACTIONS: &[&str] = &[
    "water_now",
    "summon_butterfly",
    "reset_garden",
    "pet_cat",
    "work_water",
    "open_settings",
    "escape",
];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GardenFlowerSlot {
    pub u: f64,
    pub species: i32,
    pub stage: i32,
}

impl GardenFlowerSlot {
    pub fn normalized(mut self) -> Option<Self> {
        if !self.u.is_finite() {
            return None;
        }
        self.u = self.u.clamp(0.02, 0.98);
        self.species = self.species.clamp(0, MAX_SPECIES_ID);
        self.stage = self.stage.clamp(0, 2);
        Some(self)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct GardenConfig {
    pub enabled: bool,
    pub cat_scale: f64,
    pub lawn_density: f64,
    pub plant_scale: f64,
    pub density: i32,
    pub santa_outfit: bool,
    pub auto_water_work: bool,
    pub plan_mode: bool,
    pub custom_plan: Vec<GardenFlowerSlot>,
}

impl Default for GardenConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            cat_scale: 1.15,
            lawn_density: 0.55,
            plant_scale: 1.15,
            density: 1,
            santa_outfit: false,
            auto_water_work: true,
            plan_mode: false,
            custom_plan: Vec::new(),
        }
    }
}

fn clamp_finite(v: f64, min: f64, max: f64, fallback: f64) -> f64 {
    if v.is_finite() {
        v.clamp(min, max)
    } else {
        fallback
    }
}

impl GardenConfig {
    pub fn normalized(mut self) -> Self {
        let def = Self::default();
        self.cat_scale = clamp_finite(self.cat_scale, 0.85, 2.10, def.cat_scale);
        self.lawn_density = clamp_finite(self.lawn_density, 0.0, 1.0, def.lawn_density);
        self.plant_scale = clamp_finite(self.plant_scale, 0.70, 2.60, def.plant_scale);
        self.density = self.density.clamp(0, 2);
        self.custom_plan = self
            .custom_plan
            .into_iter()
            .filter_map(GardenFlowerSlot::normalized)
            .take(MAX_CUSTOM_FLOWERS)
            .collect();
        self
    }

    pub fn apply_patch(&mut self, patch: GardenConfigPatch) {
        if let Some(enabled) = patch.enabled {
            self.enabled = enabled;
        }
        if let Some(cat_scale) = patch.cat_scale {
            self.cat_scale = cat_scale;
        }
        if let Some(lawn_density) = patch.lawn_density {
            self.lawn_density = lawn_density;
        }
        if let Some(plant_scale) = patch.plant_scale {
            self.plant_scale = plant_scale;
        }
        if let Some(density) = patch.density {
            if density.is_finite() {
                self.density = density.round() as i32;
            }
        }
        if let Some(santa_outfit) = patch.santa_outfit {
            self.santa_outfit = santa_outfit;
        }
        if let Some(auto_water_work) = patch.auto_water_work {
            self.auto_water_work = auto_water_work;
        }
        if let Some(plan_mode) = patch.plan_mode {
            self.plan_mode = plan_mode;
        }
        if let Some(custom_plan) = patch.custom_plan {
            self.custom_plan = custom_plan;
        }
        *self = self.clone().normalized();
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct GardenConfigPatch {
    pub enabled: Option<bool>,
    pub cat_scale: Option<f64>,
    pub lawn_density: Option<f64>,
    pub plant_scale: Option<f64>,
    pub density: Option<f64>,
    pub santa_outfit: Option<bool>,
    pub auto_water_work: Option<bool>,
    pub plan_mode: Option<bool>,
    pub custom_plan: Option<Vec<GardenFlowerSlot>>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GardenSnapshot {
    pub config: GardenConfig,
    pub surfaces: Option<Value>,
}

struct GardenInner {
    config: GardenConfig,
    channel: Option<Channel<Value>>,
    bound: Option<BoundDisplay>,
    last_surfaces: Option<Value>,
    hover_hit: bool,
    fullscreen_active: bool,
    generation: u64,
}

impl Default for GardenInner {
    fn default() -> Self {
        Self {
            config: GardenConfig::default(),
            channel: None,
            bound: None,
            last_surfaces: None,
            hover_hit: false,
            fullscreen_active: false,
            generation: 0,
        }
    }
}

pub struct GardenState {
    inner: Mutex<GardenInner>,
    active_flag: AtomicBool,
    last_pointer_ms: AtomicU64,
}

impl GardenState {
    pub fn new() -> Self {
        let loaded = load_config_default();
        Self {
            inner: Mutex::new(GardenInner {
                config: loaded,
                ..GardenInner::default()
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

    /// 若用户已开启冬日飘雪，启动时窗口种草在内存中自动退让，避免两个窗沿装饰层冲突。
    pub(crate) fn disable_for_snow_conflict(&self) {
        if let Ok(mut g) = self.inner.lock() {
            g.config.enabled = false;
        }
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

pub fn load_config_from(path: &Path) -> GardenConfig {
    let Ok(Some(raw)) = safe_fs::read_to_string_no_symlink(path, CONFIG_LIMIT) else {
        return GardenConfig::default();
    };
    serde_json::from_str::<GardenConfig>(&raw)
        .map(GardenConfig::normalized)
        .unwrap_or_default()
}

pub fn save_config_to(path: &Path, config: &GardenConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        safe_fs::ensure_secure_dir(parent)
            .map_err(|e| format!("无法准备窗台花园配置目录: {e}"))?;
    }
    let normalized = config.clone().normalized();
    let json = serde_json::to_string_pretty(&normalized)
        .map_err(|e| format!("序列化窗台花园配置失败: {e}"))?;
    safe_fs::write_atomic_0600(path, json.as_bytes())
        .map_err(|e| format!("保存窗台花园配置失败: {e}"))
}

fn load_config_default() -> GardenConfig {
    default_config_path()
        .map(|p| load_config_from(&p))
        .unwrap_or_default()
}

fn save_config_default(config: &GardenConfig) {
    if let Some(path) = default_config_path() {
        let _ = save_config_to(&path, config);
    }
}

pub fn is_overlay_command_allowed(cmd: &str) -> bool {
    matches!(
        cmd,
        "subscribe_garden_stream"
            | "garden_get_state"
            | "garden_set_hover_hit"
            | "garden_save_plan"
            | "garden_overlay_toggle_santa"
            | "garden_overlay_open_settings"
    )
}

pub fn authorize_control_caller(caller_label: &str, cmd: &str) -> Result<(), String> {
    if !matches!(caller_label, "main" | "pet-menu" | "settings-center") {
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
    if ALLOWED_GARDEN_ACTIONS.contains(&action) {
        Ok(())
    } else {
        Err(format!("disallowed garden action: {action}"))
    }
}

fn surfaces_json(host: &BoundDisplay, sample: &PlatformSample, fullscreen_active: bool) -> Value {
    let windows: Vec<Value> = sample
        .windows
        .iter()
        .take(20)
        .map(|w| {
            json!({
                "id": w.id,
                "x": w.x,
                "y": w.y,
                "w": w.w,
                "h": w.h,
                "zOrder": w.z_order,
                "cornerRadius": w.corner_radius.unwrap_or(10),
            })
        })
        .collect();
    let occluders: Vec<Value> = sample
        .occluders
        .iter()
        .take(36)
        .map(|o| {
            json!({
                "zOrder": o.z_order,
                "x": o.x,
                "y": o.y,
                "w": o.w,
                "h": o.h,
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
        "workAreaTop": host.work_area_top,
        "bottomReserved": host.bottom_reserved,
        "leftReserved": host.left_reserved,
        "rightReserved": host.right_reserved,
        "dock": dock,
        "windows": windows,
        "occluders": occluders,
        "foregroundWindow": sample.foreground.window,
        "fullscreenActive": fullscreen_active,
    })
}

pub(crate) fn is_overlay_active(app: &AppHandle) -> bool {
    app.try_state::<Arc<GardenState>>()
        .map(|s| s.active_flag.load(Ordering::Acquire))
        .unwrap_or(false)
}

pub(crate) fn is_overlay_visible(app: &AppHandle) -> bool {
    let Some(state) = app.try_state::<Arc<GardenState>>() else {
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
                    // 录屏始终允许采集窗台花园与园丁猫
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
            crate::companion::raise_pet_siblings_on_main(&h);
        }
    });
}

pub(crate) fn apply_fullscreen_state(
    app: &AppHandle,
    avoid_fullscreen: bool,
    overlay_blocked: bool,
) {
    let Some(state) = app.try_state::<Arc<GardenState>>() else {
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
        g.channel.clone().zip(g.last_surfaces.clone())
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
        return Err("garden-overlay window missing".to_string());
    };
    let raw = snow::native_handle(&win).map_err(|e| e.to_string())?;
    let _ = native::configure_overlay(raw);
    let _ = native::set_overlay_passthrough(raw, true);
    let _ = native::set_overlay_level(raw, native::overlay_level());
    #[cfg(target_os = "macos")]
    {
        let avoid_fs = crate::hide_on_fullscreen_enabled();
        let _ = native::set_collection_behavior(raw, native::collection_behavior(avoid_fs));
        let _ = native::set_sharing_type(raw, native::sharing_type(false));
    }
    #[cfg(target_os = "windows")]
    {
        let _ = native::set_capture_exclusion(raw, false);
    }
    let _ = native::place_overlay(raw, host);
    let _ = native::set_overlay_visible(raw, !initial_hidden);
    if !initial_hidden {
        crate::companion::raise_pet_siblings_on_main(app);
    }
    Ok(())
}

fn resolve_drag_target(sample: &PlatformSample) -> Option<(Foreground, (f64, f64, f64, f64))> {
    let fg = sample.foreground;
    let found = if fg.window != 0 {
        sample.windows.iter().find(|w| w.id == fg.window)
    } else if fg.pid != 0 {
        sample
            .windows
            .iter()
            .filter(|w| w.owner_pid == fg.pid)
            .min_by_key(|w| w.z_order)
    } else {
        None
    }
    .or_else(|| sample.windows.iter().min_by_key(|w| w.z_order));
    let w = found?;
    if w.id == 0 || w.owner_pid == 0 {
        return None;
    }
    Some((
        Foreground {
            pid: w.owner_pid,
            window: w.id,
        },
        (w.x, w.y, w.w, w.h),
    ))
}

fn rect_shifted(prev: Option<(f64, f64, f64, f64)>, next: (f64, f64, f64, f64)) -> bool {
    match prev {
        None => true,
        Some((x, y, w, h)) => {
            (x - next.0).abs() >= 0.5
                || (y - next.1).abs() >= 0.5
                || (w - next.2).abs() >= 0.5
                || (h - next.3).abs() >= 0.5
        }
    }
}

pub async fn open_overlay(app: &AppHandle, state: &Arc<GardenState>) -> Result<(), String> {
    let prev_host = state.inner.lock().ok().and_then(|g| g.bound.clone());
    let host = snow::resolve_host(app, prev_host.as_ref())
        .ok_or_else(|| "无法识别当前主显示器尺寸".to_string())?;
    let sample = native::capture(&host);
    let overlay_blocked = snow::has_maximized_or_fullscreen_app(&host, &sample);
    let effective_fs = overlay_blocked && crate::hide_on_fullscreen_enabled();
    let surfaces = surfaces_json(&host, &sample, effective_fs);

    let generation = {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        g.generation = g.generation.wrapping_add(1);
        g.bound = Some(host.clone());
        g.last_surfaces = Some(surfaces.clone());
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
                WebviewUrl::App("garden-overlay.html".into()),
            )
            .title("VibePaw · 窗台花园")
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
                    .ok_or("Missing main window for garden overlay class")?;
                let main_raw = snow::native_handle(&main).map_err(|e| e.to_string())?;
                builder.window_classname(native::register_overlay_class(main_raw)?)
            };
            builder
                .build()
                .map_err(|err| format!("无法创建窗台花园覆层: {err}"))?;
        }
        configure_overlay_window_on_main(app, &host_for_main, effective_fs)
    })
    .await??;

    if let Ok(g) = state.inner.lock() {
        if let Some(ch) = g.channel.clone() {
            let _ = ch.send(json!({ "type": "config", "payload": g.config }));
            let _ = ch.send(json!({ "type": "surfaces", "payload": surfaces }));
        }
    }

    let initial_target = resolve_drag_target(&sample);
    let poll_app = app.clone();
    let poll_state = Arc::clone(state);
    std::thread::spawn(move || {
        let mut last_surfaces_str = String::new();
        let mut drag_target: Option<Foreground> = initial_target.map(|t| t.0);
        let mut last_rect: Option<(f64, f64, f64, f64)> = initial_target.map(|t| t.1);
        let mut last_full_scan = Instant::now();
        let mut was_dragging = false;
        #[cfg(target_os = "windows")]
        let mut drag_wake = native::DragWake::default();

        loop {
            if !poll_state.active_flag.load(Ordering::Acquire) {
                break;
            }
            let started = Instant::now();
            let (cur_gen, prev_host, cur_fs, cur_ch) = match poll_state.inner.lock() {
                Ok(g) => (
                    g.generation,
                    g.bound.clone(),
                    g.fullscreen_active,
                    g.channel.clone(),
                ),
                Err(_) => break,
            };
            if cur_gen != generation {
                break;
            }
            let fg_now = native::foreground();
            #[cfg(target_os = "windows")]
            let active_drag_target: Option<Foreground> = if !cur_fs {
                if fg_now.window != 0 && fg_now.pid != 0 && native::active_move_loop(fg_now) {
                    Some(fg_now)
                } else if let Some(t) = drag_target {
                    if native::active_move_loop(t)
                        || (crate::input::dock_primary_held() && fg_now.window == t.window)
                    {
                        Some(t)
                    } else {
                        None
                    }
                } else {
                    None
                }
            } else {
                None
            };
            #[cfg(not(target_os = "windows"))]
            let active_drag_target: Option<Foreground> =
                if !cur_fs && crate::input::dock_primary_held() {
                    drag_target.filter(|t| fg_now.pid == 0 || fg_now.pid == t.pid)
                } else {
                    None
                };

            let target_switched = match (active_drag_target, drag_target) {
                (Some(a), Some(b)) => a.window != b.window || a.pid != b.pid,
                (Some(_), None) => true,
                _ => false,
            };

            // 窗口拖动热路径：复用单窗口 live_frame（<0.1ms）+ Windows DragWake 事件唤醒，
            // 实现 60~120Hz 丝滑零延迟跟随（无需每帧全量 EnumWindows / CGWindowList 扫描）
            if let (Some(target), Some(host)) = (active_drag_target, prev_host.as_ref()) {
                if !target_switched && last_full_scan.elapsed() < DRAG_FULL_SCAN_INTERVAL {
                    if let Some(rect) = native::live_frame(host, fg_now, target) {
                        let next_rect = (rect.x, rect.y, rect.w, rect.h);
                        if rect_shifted(last_rect, next_rect) {
                            last_rect = Some(next_rect);
                            if let Some(ch) = cur_ch.as_ref() {
                                let _ = ch.send(json!({
                                    "type": "window_shift",
                                    "payload": {
                                        "id": target.window,
                                        "x": rect.x,
                                        "y": rect.y,
                                        "w": rect.w,
                                        "h": rect.h,
                                    }
                                }));
                            }
                        }
                        was_dragging = true;
                        #[cfg(target_os = "windows")]
                        {
                            if drag_wake.wait_until(Some(target), started + DRAG_REFRESH) {
                                continue;
                            }
                        }
                        std::thread::sleep(DRAG_REFRESH.saturating_sub(started.elapsed()));
                        continue;
                    }
                }
            }

            let need_full_scan = was_dragging
                || target_switched
                || active_drag_target.is_some()
                || last_full_scan.elapsed() >= IDLE_POLL_INTERVAL;

            if need_full_scan {
                let Some(host) = snow::resolve_host(&poll_app, prev_host.as_ref()) else {
                    std::thread::sleep(IDLE_WAKE_SLICE);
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
                if let Some((t, r)) = resolve_drag_target(&sample) {
                    drag_target = Some(t);
                    last_rect = Some(r);
                } else {
                    drag_target = None;
                    last_rect = None;
                }
                last_full_scan = Instant::now();
                was_dragging = active_drag_target.is_some();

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
                }
            }

            if let Some(target) = active_drag_target {
                #[cfg(target_os = "windows")]
                {
                    if drag_wake.wait_until(Some(target), started + DRAG_REFRESH) {
                        continue;
                    }
                }
                #[cfg(not(target_os = "windows"))]
                let _ = target;
                std::thread::sleep(DRAG_REFRESH.saturating_sub(started.elapsed()));
            } else {
                // 空闲低功耗分段浅睡：零系统调用轮询鼠标按下，一抓窗立即切入 12ms 热路径
                let deadline = last_full_scan + IDLE_POLL_INTERVAL;
                while Instant::now() < deadline {
                    if !poll_state.active_flag.load(Ordering::Acquire) {
                        break;
                    }
                    if crate::input::dock_primary_held() {
                        break;
                    }
                    let rem = deadline.saturating_duration_since(Instant::now());
                    std::thread::sleep(rem.min(IDLE_WAKE_SLICE));
                }
            }
        }
    });

    Ok(())
}

pub async fn close_overlay(app: &AppHandle, state: &Arc<GardenState>) -> Result<(), String> {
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
    let Some(state) = app.try_state::<Arc<GardenState>>() else {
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
    if !hover_hit && now.saturating_sub(prev) < POINTER_THROTTLE_FAR_MS {
        return;
    }
    state.last_pointer_ms.store(now, Ordering::Relaxed);
    let _ = channel.send(json!({
        "type": "pointer",
        "payload": { "x": lx, "y": ly },
    }));
}

pub(crate) fn on_global_escape(app: &AppHandle) {
    let Some(state) = app.try_state::<Arc<GardenState>>() else {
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
pub async fn subscribe_garden_stream(
    window: WebviewWindow,
    state: State<'_, Arc<GardenState>>,
    channel: Channel<Value>,
) -> Result<(), String> {
    authorize_overlay_caller(window.label(), "subscribe_garden_stream")?;
    let snapshot = {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        g.channel = Some(channel.clone());
        GardenSnapshot {
            config: g.config.clone(),
            surfaces: g.last_surfaces.clone(),
        }
    };
    let _ = channel.send(json!({ "type": "config", "payload": snapshot.config }));
    if let Some(s) = snapshot.surfaces {
        let _ = channel.send(json!({ "type": "surfaces", "payload": s }));
    }
    Ok(())
}

#[tauri::command]
pub async fn garden_get_state(
    window: WebviewWindow,
    state: State<'_, Arc<GardenState>>,
) -> Result<GardenSnapshot, String> {
    let label = window.label();
    if !matches!(label, "main" | "pet-menu" | "settings-center" | OVERLAY_LABEL) {
        return Err(format!("unauthorized garden_get_state caller: {label}"));
    }
    let g = state.inner.lock().map_err(|e| e.to_string())?;
    Ok(GardenSnapshot {
        config: g.config.clone(),
        surfaces: g.last_surfaces.clone(),
    })
}

#[tauri::command]
pub async fn garden_set_config(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<GardenState>>,
    patch: GardenConfigPatch,
) -> Result<GardenConfig, String> {
    authorize_control_caller(window.label(), "garden_set_config")?;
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
    let _ = app.emit_to("main", "garden-config-changed", &next);
    Ok(next)
}

#[tauri::command]
pub async fn garden_set_hover_hit(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<GardenState>>,
    hit: bool,
) -> Result<(), String> {
    authorize_overlay_caller(window.label(), "garden_set_hover_hit")?;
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
pub async fn garden_save_plan(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<GardenState>>,
    plan_mode: bool,
    custom_plan: Vec<GardenFlowerSlot>,
) -> Result<GardenConfig, String> {
    authorize_overlay_caller(window.label(), "garden_save_plan")?;
    let next = {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        g.config.plan_mode = plan_mode;
        g.config.custom_plan = custom_plan
            .into_iter()
            .filter_map(GardenFlowerSlot::normalized)
            .take(MAX_CUSTOM_FLOWERS)
            .collect();
        g.config.clone()
    };
    save_config_default(&next);
    let _ = app.emit_to("main", "garden-config-changed", &next);
    Ok(next)
}

#[tauri::command]
pub async fn garden_overlay_toggle_santa(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<GardenState>>,
) -> Result<GardenConfig, String> {
    authorize_overlay_caller(window.label(), "garden_overlay_toggle_santa")?;
    let next = {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        g.config.santa_outfit = !g.config.santa_outfit;
        g.config.clone()
    };
    save_config_default(&next);
    state.send_msg(json!({ "type": "config", "payload": next }));
    let _ = app.emit_to("main", "garden-config-changed", &next);
    Ok(next)
}

#[tauri::command]
pub async fn garden_overlay_open_settings(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<(), String> {
    authorize_overlay_caller(window.label(), "garden_overlay_open_settings")?;
    crate::enqueue_main_menu_action(
        &app,
        json!({ "act": "open-settings-center", "tab": "decor", "mode": "decor" }),
    );
    Ok(())
}

#[tauri::command]
pub async fn garden_action(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<GardenState>>,
    action: String,
    kind: Option<String>,
) -> Result<(), String> {
    authorize_control_caller(window.label(), "garden_action")?;
    validate_action_name(&action)?;
    if action == "work_water" {
        let allow = state
            .inner
            .lock()
            .map(|g| g.config.enabled && g.config.auto_water_work)
            .unwrap_or(false);
        if !allow {
            return Ok(());
        }
    }
    let need_open = {
        let g = state.inner.lock().map_err(|e| e.to_string())?;
        !g.config.enabled
            && matches!(
                action.as_str(),
                "water_now" | "summon_butterfly" | "reset_garden" | "pet_cat"
            )
    };
    if need_open {
        let next = {
            let mut g = state.inner.lock().map_err(|e| e.to_string())?;
            g.config.enabled = true;
            g.config.clone()
        };
        save_config_default(&next);
        open_overlay(&app, state.inner()).await?;
        let _ = app.emit_to("main", "garden-config-changed", &next);
    }
    state.send_msg(json!({
        "type": "action",
        "payload": {
            "action": action,
            "kind": kind.as_deref().unwrap_or(""),
        }
    }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn garden_config_defaults_and_clamping() {
        let mut cfg = GardenConfig::default();
        assert!(cfg.enabled);
        assert!(cfg.auto_water_work);
        assert!(!cfg.santa_outfit);

        cfg.apply_patch(GardenConfigPatch {
            enabled: Some(false),
            cat_scale: Some(9.9),
            lawn_density: Some(-2.0),
            plant_scale: Some(f64::NAN),
            density: Some(7.0),
            santa_outfit: Some(true),
            auto_water_work: Some(false),
            plan_mode: Some(true),
            custom_plan: Some(vec![
                GardenFlowerSlot {
                    u: 1.5,
                    species: 99,
                    stage: -1,
                },
                GardenFlowerSlot {
                    u: f64::NAN,
                    species: 1,
                    stage: 2,
                },
            ]),
        });
        assert!(!cfg.enabled);
        assert!((cfg.cat_scale - 2.10).abs() < 1e-9);
        assert!((cfg.lawn_density - 0.0).abs() < 1e-9);
        assert!((cfg.plant_scale - 1.15).abs() < 1e-9);
        assert_eq!(cfg.density, 2);
        assert!(cfg.santa_outfit);
        assert!(!cfg.auto_water_work);
        assert_eq!(cfg.custom_plan.len(), 1);
        assert!((cfg.custom_plan[0].u - 0.98).abs() < 1e-9);
        assert_eq!(cfg.custom_plan[0].species, MAX_SPECIES_ID);
        assert_eq!(cfg.custom_plan[0].stage, 0);
    }

    #[test]
    fn garden_config_roundtrips_and_rejects_symlinks() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("garden.json");
        let cfg = GardenConfig {
            enabled: true,
            cat_scale: 1.4,
            lawn_density: 0.72,
            plant_scale: 1.6,
            density: 2,
            santa_outfit: true,
            auto_water_work: true,
            plan_mode: true,
            custom_plan: vec![GardenFlowerSlot {
                u: 0.35,
                species: 5,
                stage: 2,
            }],
        };
        save_config_to(&path, &cfg).expect("save garden config");
        let loaded = load_config_from(&path);
        assert_eq!(loaded, cfg);

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let link = dir.path().join("link.json");
            symlink(&path, &link).unwrap();
            assert_eq!(load_config_from(&link), GardenConfig::default());
            assert!(save_config_to(&link, &cfg).is_err());
        }
    }

    #[test]
    fn garden_ipc_authorization_is_strictly_isolated() {
        assert!(is_overlay_command_allowed("subscribe_garden_stream"));
        assert!(is_overlay_command_allowed("garden_set_hover_hit"));
        assert!(is_overlay_command_allowed("garden_save_plan"));
        assert!(!is_overlay_command_allowed("garden_set_config"));
        assert!(!is_overlay_command_allowed("garden_action"));
        assert!(!is_overlay_command_allowed("read_clipboard_text"));

        assert!(authorize_control_caller("main", "garden_set_config").is_ok());
        assert!(authorize_control_caller("settings-center", "garden_set_config").is_ok());
        assert!(authorize_control_caller(OVERLAY_LABEL, "garden_set_config").is_err());
        assert!(authorize_overlay_caller(OVERLAY_LABEL, "garden_set_hover_hit").is_ok());
        assert!(authorize_overlay_caller("main", "garden_set_hover_hit").is_err());

        assert!(validate_action_name("water_now").is_ok());
        assert!(validate_action_name("work_water").is_ok());
        assert!(validate_action_name("evil_exec").is_err());
    }

    #[test]
    fn garden_drag_target_resolution_and_shift_threshold() {
        assert!(rect_shifted(None, (10.0, 20.0, 400.0, 300.0)));
        assert!(!rect_shifted(
            Some((10.0, 20.0, 400.0, 300.0)),
            (10.2, 20.3, 400.0, 300.0)
        ));
        assert!(rect_shifted(
            Some((10.0, 20.0, 400.0, 300.0)),
            (11.0, 20.0, 400.0, 300.0)
        ));

        let mut sample = PlatformSample::default();
        sample.foreground = Foreground {
            pid: 42,
            window: 9001,
        };
        sample.windows.push(crate::snow::SnowWindowDto {
            id: 9001,
            owner_pid: 42,
            corner_radius: Some(10),
            x: 200.0,
            y: 120.0,
            w: 640.0,
            h: 480.0,
            z_order: 0,
        });
        let (target, rect) = resolve_drag_target(&sample).expect("drag target");
        assert_eq!(target, Foreground { pid: 42, window: 9001 });
        assert_eq!(rect, (200.0, 120.0, 640.0, 480.0));
    }
}
