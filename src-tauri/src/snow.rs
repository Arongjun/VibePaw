// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 冬日飘雪后端：配置持久化、覆盖层生命周期、定向事件与防锁死看门狗。
//! 冷启动只读配置，不创建 WebView、不拉起轮询线程。

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::{oneshot, watch};

const CONFIG_LIMIT: usize = 16 * 1024;
const MAX_WINDOWS: usize = 24;
const MAX_OCCLUDERS: usize = 48;
const INTERACTIVE_TIMEOUT_MS: u64 = 15_000;
const INTERACTIVE_HARD_LIMIT: Duration = Duration::from_millis(INTERACTIVE_TIMEOUT_MS);
pub(crate) const MAX_SCANNED_WINDOWS: usize = 512;
const SURFACE_HEARTBEAT_MS: u64 = 500;
const DRAG_BOOST_MS: u64 = 600;
const PANEL_W: f64 = 316.0;
const PANEL_H: f64 = 520.0;

static SNOW_ESC_PRESSED: AtomicBool = AtomicBool::new(false);
static GUARD_THREAD: Mutex<Option<std::thread::Thread>> = Mutex::new(None);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SnowCmd {
    GetConfig,
    SetEnabled,
    UpdateConfig,
    OpenPanel,
    ClosePanel,
    TriggerAction,
    SetInteractive,
    GetEnvironment,
}

#[derive(Clone, Debug)]
pub(crate) struct BoundDisplay {
    pub phys_x: f64,
    pub phys_y: f64,
    pub phys_w: f64,
    pub phys_h: f64,
    pub scale: f64,
    pub logical_x: f64,
    pub logical_y: f64,
    pub screen_w: f64,
    pub screen_h: f64,
    pub work_area_top: f64,
    pub bottom_reserved: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnowWindowDto {
    pub id: u64,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnowOccluderDto {
    pub z_order: u32,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnowDockDto {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub glass_x: f64,
    pub glass_y: f64,
    pub glass_w: f64,
    pub glass_h: f64,
    pub edge: String,
    pub estimated: bool,
}

#[derive(Clone, Debug, Default)]
pub(crate) struct PlatformSample {
    pub windows: Vec<SnowWindowDto>,
    pub occluders: Vec<SnowOccluderDto>,
    pub dock: Option<SnowDockDto>,
    pub fullscreen: bool,
    pub battery_saver: bool,
    pub front_pid: u32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnowSceneConfig {
    pub enabled: bool,
    pub target_flakes: i32,
    pub flake_size_scale: f64,
    pub wind_bias: f64,
    pub drift_depth: f64,
    pub snow_on_windows: bool,
    pub snow_on_dock: bool,
    pub garlands_enabled: bool,
    pub garland_preset: i32,
    pub garland_twinkle: f64,
    pub christmas_trees_enabled: bool,
    pub christmas_tree_placement: i32,
    pub auto_clear: bool,
    pub plow_style: i32,
    pub plow_speed_scale: f64,
    pub reindeer_interval_sec: i32,
    pub santa_with_reindeer: bool,
    pub snowballs_enabled: bool,
    pub interactive_mode: bool,
    pub audio_enabled: bool,
    pub audio_volume: f64,
    pub avoid_fullscreen: bool,
    pub save_battery: bool,
    pub auto_battery_saver: bool,
}

impl Default for SnowSceneConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            target_flakes: 340,
            flake_size_scale: 1.0,
            wind_bias: 0.0,
            drift_depth: 24.0,
            snow_on_windows: true,
            snow_on_dock: true,
            garlands_enabled: true,
            garland_preset: 0,
            garland_twinkle: 0.45,
            christmas_trees_enabled: true,
            christmas_tree_placement: 0,
            auto_clear: true,
            plow_style: 0,
            plow_speed_scale: 1.0,
            reindeer_interval_sec: 600,
            santa_with_reindeer: true,
            snowballs_enabled: true,
            interactive_mode: false,
            audio_enabled: false,
            audio_volume: 0.45,
            avoid_fullscreen: true,
            save_battery: false,
            auto_battery_saver: true,
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SnowSceneConfigPatch {
    pub enabled: Option<bool>,
    pub target_flakes: Option<f64>,
    pub flake_size_scale: Option<f64>,
    pub wind_bias: Option<f64>,
    pub drift_depth: Option<f64>,
    pub snow_on_windows: Option<bool>,
    pub snow_on_dock: Option<bool>,
    pub garlands_enabled: Option<bool>,
    pub garland_preset: Option<f64>,
    pub garland_twinkle: Option<f64>,
    pub christmas_trees_enabled: Option<bool>,
    pub christmas_tree_placement: Option<f64>,
    pub auto_clear: Option<bool>,
    pub plow_style: Option<f64>,
    pub plow_speed_scale: Option<f64>,
    pub reindeer_interval_sec: Option<f64>,
    pub santa_with_reindeer: Option<bool>,
    pub snowballs_enabled: Option<bool>,
    pub interactive_mode: Option<bool>,
    pub audio_enabled: Option<bool>,
    pub audio_volume: Option<f64>,
    pub avoid_fullscreen: Option<bool>,
    pub save_battery: Option<bool>,
    pub auto_battery_saver: Option<bool>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnowInteractiveStatus {
    pub interactive_mode: bool,
    pub capture_active: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnowEnvironmentDto {
    pub fullscreen_active: bool,
    pub battery_saver_active: bool,
    pub effective_save_battery: bool,
    pub interactive_mode: bool,
    pub capture_active: bool,
    pub platform: String,
    pub surface_count: usize,
    pub dock_detected: bool,
    pub screen_w: f64,
    pub screen_h: f64,
    pub scale_factor: f64,
    pub work_area_top: f64,
    pub dock: Option<SnowDockDto>,
    pub windows: Vec<SnowWindowDto>,
    pub occluders: Vec<SnowOccluderDto>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnowPointerEvent {
    x: f64,
    y: f64,
    inside: bool,
    ts_ms: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnowSurfacesEvent {
    ts_ms: u64,
    screen_w: f64,
    screen_h: f64,
    scale_factor: f64,
    work_area_top: f64,
    space_switched: bool,
    dock: Option<SnowDockDto>,
    windows: Vec<SnowWindowDto>,
    occluders: Vec<SnowOccluderDto>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnowEnvEvent {
    fullscreen_active: bool,
    battery_saver_active: bool,
    effective_save_battery: bool,
    interactive_mode: bool,
    capture_active: bool,
    platform: String,
    surface_count: usize,
    dock_detected: bool,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", content = "payload", rename_all = "camelCase")]
pub(crate) enum SnowStreamEvent {
    Surfaces(SnowSurfacesEvent),
    Pointer(SnowPointerEvent),
    ConfigChanged(SnowSceneConfig),
    Action { action: &'static str },
    EnvChanged(SnowEnvEvent),
}

#[derive(Clone, Default)]
struct SnowStreams {
    overlay: Option<Channel<SnowStreamEvent>>,
    panel: Option<Channel<SnowStreamEvent>>,
}

impl SnowStreams {
    fn send(&self, event: SnowStreamEvent) {
        if matches!(
            event,
            SnowStreamEvent::ConfigChanged(_) | SnowStreamEvent::EnvChanged(_)
        ) {
            if let Some(channel) = &self.panel {
                let _ = channel.send(event.clone());
            }
        }
        if let Some(channel) = &self.overlay {
            let _ = channel.send(event);
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct EnvSig {
    fullscreen: bool,
    battery: bool,
    effective: bool,
    interactive: bool,
    capture: bool,
    surfaces: u32,
    dock: bool,
}

struct Inner {
    config: SnowSceneConfig,
    generation: u64,
    active: bool,
    streams: SnowStreams,
    panel_closing: bool,
    watchdog: InteractiveWatchdog,
    bound: Option<BoundDisplay>,
    last_sample: PlatformSample,
    prev_windows: Vec<SnowWindowDto>,
    prev_occluders: Vec<SnowOccluderDto>,
    prev_dock: Option<SnowDockDto>,
    last_surfaces_ms: u64,
    last_hover: bool,
    front_pid: u32,
    drag_until_ms: u64,
    fs_hidden: bool,
    fs_latched: bool,
    last_env: Option<EnvSig>,
    last_pointer_ms: u64,
    last_pointer: Option<(f64, f64)>,
}

impl Inner {
    fn new(mut config: SnowSceneConfig) -> Self {
        config.interactive_mode = false;
        Self {
            config,
            generation: 0,
            active: false,
            streams: SnowStreams::default(),
            panel_closing: false,
            watchdog: InteractiveWatchdog::default(),
            bound: None,
            last_sample: PlatformSample::default(),
            prev_windows: Vec::new(),
            prev_occluders: Vec::new(),
            prev_dock: None,
            last_surfaces_ms: 0,
            last_hover: false,
            front_pid: 0,
            drag_until_ms: 0,
            fs_hidden: false,
            fs_latched: false,
            last_env: None,
            last_pointer_ms: 0,
            last_pointer: None,
        }
    }

    fn session_live(&self, expected_gen: u64) -> bool {
        self.active && self.config.enabled && self.generation == expected_gen
    }

    fn end_generation(&mut self, created_generation: u64) -> Option<SnowStreams> {
        if self.generation != created_generation {
            return None;
        }
        let mut config = self.config.clone();
        config.enabled = false;
        let mut reset = Self::new(config);
        reset.generation = self.generation.wrapping_add(1);
        reset.panel_closing = self.panel_closing;
        Some(std::mem::replace(self, reset).streams)
    }
}

#[derive(Clone, Debug)]
pub(crate) struct InteractiveWatchdog {
    interactive: bool,
    capture: bool,
    fullscreen: bool,
    armed_at: Option<Instant>,
}

impl Default for InteractiveWatchdog {
    fn default() -> Self {
        Self {
            interactive: false,
            capture: false,
            fullscreen: false,
            armed_at: None,
        }
    }
}

impl InteractiveWatchdog {
    fn arm(&mut self, now: Instant) {
        self.interactive = true;
        self.armed_at = Some(now);
    }

    fn release(&mut self) {
        self.interactive = false;
        self.capture = false;
        self.armed_at = None;
    }

    fn on_esc(&mut self) {
        self.release();
    }

    fn on_blur(&mut self) {
        self.release();
    }

    fn on_hard_limit(&mut self, now: Instant) -> bool {
        let expired = self
            .armed_at
            .is_some_and(|start| now.saturating_duration_since(start) >= INTERACTIVE_HARD_LIMIT);
        if !expired {
            return false;
        }
        let was_live = self.interactive || self.capture;
        self.release();
        was_live
    }

    fn on_fullscreen(&mut self) {
        self.fullscreen = true;
        self.release();
    }

    /// 悬停只记录命中，不移动单调时钟的开启时刻。
    fn note_hover(&mut self, _now: Instant) {}

    fn reconcile_capture(&mut self, overlay: bool, hover: bool) {
        self.capture = overlay && self.interactive && !self.fullscreen && hover;
    }
}

struct TickOutcome {
    surfaces: Option<SnowSurfacesEvent>,
    emit_env: bool,
    emit_config: bool,
    sync_native: bool,
}

struct OverlayInstance<W = WebviewWindow> {
    window: W,
    created_generation: u64,
    destroyed: watch::Receiver<bool>,
    placed: Option<BoundDisplay>,
    poll: Option<std::thread::JoinHandle<()>>,
    guard: Option<std::thread::JoinHandle<()>>,
}

struct Lifecycle<W = WebviewWindow> {
    overlay: Option<OverlayInstance<W>>,
    retiring: Option<watch::Receiver<bool>>,
}

pub struct SnowState {
    lifecycle: Mutex<Lifecycle>,
    inner: Mutex<Inner>,
}

impl SnowState {
    pub fn new() -> Self {
        let config = config_path()
            .map(|path| load_config_at(&path))
            .unwrap_or_default();
        Self::from_config(config)
    }

    fn from_config(config: SnowSceneConfig) -> Self {
        Self {
            lifecycle: Mutex::new(Lifecycle {
                overlay: None,
                retiring: None,
            }),
            inner: Mutex::new(Inner::new(config)),
        }
    }
}

fn lock(state: &SnowState) -> MutexGuard<'_, Inner> {
    state.inner.lock().unwrap_or_else(|err| err.into_inner())
}

fn lifecycle_lock(state: &SnowState) -> MutexGuard<'_, Lifecycle> {
    state
        .lifecycle
        .lock()
        .unwrap_or_else(|err| err.into_inner())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn platform_name() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        "unknown"
    }
}

fn take_escape() -> bool {
    SNOW_ESC_PRESSED.swap(false, Ordering::SeqCst)
}

pub(crate) fn note_escape_pressed() {
    SNOW_ESC_PRESSED.store(true, Ordering::SeqCst);
    if let Ok(slot) = GUARD_THREAD.try_lock() {
        if let Some(thread) = slot.as_ref() {
            thread.unpark();
        }
    }
}

pub(crate) fn may_reset_interactive_deadline(label: &str, enabling: bool) -> bool {
    enabling && matches!(label, "main" | "pet-menu" | "snow-panel")
}

pub(crate) fn fixed_buf_can_write(len: usize, cap: usize) -> bool {
    len < cap
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct ScanBudget {
    pub scanned: usize,
    pub windows: usize,
    pub occluders: usize,
}

impl ScanBudget {
    pub fn begin_item(&mut self) -> bool {
        if self.scanned >= MAX_SCANNED_WINDOWS {
            return false;
        }
        self.scanned += 1;
        true
    }

    pub fn accept_window(&mut self) -> bool {
        if !fixed_buf_can_write(self.windows, MAX_WINDOWS) {
            return false;
        }
        self.windows += 1;
        true
    }

    pub fn accept_occluder(&mut self) -> bool {
        if !fixed_buf_can_write(self.occluders, MAX_OCCLUDERS) {
            return false;
        }
        self.occluders += 1;
        true
    }

    pub fn surfaces_full(&self) -> bool {
        self.windows >= MAX_WINDOWS && self.occluders >= MAX_OCCLUDERS
    }

    pub fn should_stop(&self) -> bool {
        self.scanned >= MAX_SCANNED_WINDOWS || self.surfaces_full()
    }
}

#[cfg(any(target_os = "windows", test))]
pub(crate) struct WindowsScan {
    budget: ScanBudget,
    stopped_by_budget: bool,
    callback_failed: bool,
    windows: Vec<SnowWindowDto>,
    occluders: Vec<SnowOccluderDto>,
}

#[cfg(any(target_os = "windows", test))]
impl WindowsScan {
    pub(crate) fn new() -> Self {
        Self {
            budget: ScanBudget::default(),
            stopped_by_budget: false,
            callback_failed: false,
            windows: Vec::with_capacity(MAX_WINDOWS),
            occluders: Vec::with_capacity(MAX_OCCLUDERS),
        }
    }

    pub(crate) fn begin_item(&mut self) -> bool {
        if !self.continue_listing() {
            return false;
        }
        self.budget.begin_item()
    }

    pub(crate) fn continue_listing(&mut self) -> bool {
        self.stopped_by_budget = self.budget.should_stop();
        !self.stopped_by_budget && !self.callback_failed
    }

    pub(crate) fn fail_callback(&mut self) {
        self.callback_failed = true;
    }

    pub(crate) fn record(&mut self, id: u64, (x, y, w, h): (f64, f64, f64, f64), occludes: bool) {
        // Both vectors were reserved before EnumWindows; these bounds also forbid reallocation.
        if occludes {
            if self.budget.accept_occluder() {
                self.occluders.push(SnowOccluderDto {
                    z_order: self.occluders.len() as u32,
                    x,
                    y,
                    w,
                    h,
                });
            }
        } else if self.budget.accept_window() {
            self.windows.push(SnowWindowDto { id, x, y, w, h });
        }
    }

    pub(crate) fn finish(
        self,
        listed: bool,
        detect_fullscreen: impl FnOnce() -> bool,
    ) -> PlatformSample {
        let fullscreen = detect_fullscreen();
        let usable = !self.callback_failed && (listed || self.stopped_by_budget);
        PlatformSample {
            windows: if usable { self.windows } else { Vec::new() },
            occluders: if usable { self.occluders } else { Vec::new() },
            fullscreen,
            ..PlatformSample::default()
        }
    }
}

pub(crate) fn authorize(
    cmd: SnowCmd,
    label: &str,
    enabling_interactive: bool,
) -> Result<(), String> {
    let writers = matches!(label, "main" | "pet-menu" | "snow-panel");
    let overlay = label == "snow-overlay";
    let ok = match cmd {
        SnowCmd::GetConfig => writers || overlay,
        SnowCmd::SetEnabled | SnowCmd::UpdateConfig | SnowCmd::TriggerAction => writers,
        SnowCmd::OpenPanel => writers,
        SnowCmd::ClosePanel => writers,
        SnowCmd::GetEnvironment => matches!(label, "snow-overlay" | "snow-panel" | "pet-menu"),
        SnowCmd::SetInteractive => {
            if enabling_interactive {
                writers
            } else {
                writers || overlay
            }
        }
    };
    if ok {
        Ok(())
    } else {
        Err(format!("unauthorized snow caller: {label}"))
    }
}

pub(crate) fn canonical_action(action: &str) -> Option<&'static str> {
    match action {
        "plow_now" => Some("plow_now"),
        "reindeer_now" => Some("reindeer_now"),
        "shake_trees" => Some("shake_trees"),
        "build_snowman" => Some("build_snowman"),
        "snow_burst" => Some("snow_burst"),
        "shake_off" => Some("shake_off"),
        "clear_snow" => Some("clear_snow"),
        _ => None,
    }
}

pub(crate) fn action_gate(active: bool, action: &str) -> Result<bool, String> {
    let Some(name) = canonical_action(action) else {
        return Err(format!("unknown snow action: {action}"));
    };
    let _ = name;
    if active {
        Ok(true)
    } else {
        Ok(false)
    }
}

fn clamp_f64(value: f64, min: f64, max: f64, default: f64) -> f64 {
    if !value.is_finite() {
        default
    } else {
        value.clamp(min, max)
    }
}

fn clamp_i32(value: f64, min: i32, max: i32, default: i32) -> i32 {
    if !value.is_finite() {
        return default;
    }
    let rounded = value.round();
    if !rounded.is_finite() {
        return default;
    }
    if rounded < f64::from(min) {
        min
    } else if rounded > f64::from(max) {
        max
    } else {
        rounded as i32
    }
}

fn apply_json_field(cfg: &mut SnowSceneConfig, key: &str, value: &Value) {
    if value.is_null() {
        return;
    }
    match key {
        "enabled" => {
            if let Some(flag) = value.as_bool() {
                cfg.enabled = flag;
            }
        }
        "targetFlakes" => {
            if let Some(n) = value.as_f64() {
                cfg.target_flakes = clamp_i32(n, 40, 950, 340);
            }
        }
        "flakeSizeScale" => {
            if let Some(n) = value.as_f64() {
                cfg.flake_size_scale = clamp_f64(n, 0.55, 1.65, 1.0);
            }
        }
        "windBias" => {
            if let Some(n) = value.as_f64() {
                cfg.wind_bias = clamp_f64(n, -1.0, 1.0, 0.0);
            }
        }
        "driftDepth" => {
            if let Some(n) = value.as_f64() {
                cfg.drift_depth = clamp_f64(n, 10.0, 48.0, 24.0);
            }
        }
        "snowOnWindows" => {
            if let Some(flag) = value.as_bool() {
                cfg.snow_on_windows = flag;
            }
        }
        "snowOnDock" => {
            if let Some(flag) = value.as_bool() {
                cfg.snow_on_dock = flag;
            }
        }
        "garlandsEnabled" => {
            if let Some(flag) = value.as_bool() {
                cfg.garlands_enabled = flag;
            }
        }
        "garlandPreset" => {
            if let Some(n) = value.as_f64() {
                cfg.garland_preset = clamp_i32(n, 0, 3, 0);
            }
        }
        "garlandTwinkle" => {
            if let Some(n) = value.as_f64() {
                cfg.garland_twinkle = clamp_f64(n, 0.0, 1.0, 0.45);
            }
        }
        "christmasTreesEnabled" => {
            if let Some(flag) = value.as_bool() {
                cfg.christmas_trees_enabled = flag;
            }
        }
        "christmasTreePlacement" => {
            if let Some(n) = value.as_f64() {
                cfg.christmas_tree_placement = clamp_i32(n, 0, 2, 0);
            }
        }
        "autoClear" => {
            if let Some(flag) = value.as_bool() {
                cfg.auto_clear = flag;
            }
        }
        "plowStyle" => {
            if let Some(n) = value.as_f64() {
                cfg.plow_style = clamp_i32(n, 0, 3, 0);
            }
        }
        "plowSpeedScale" => {
            if let Some(n) = value.as_f64() {
                cfg.plow_speed_scale = clamp_f64(n, 0.5, 2.2, 1.0);
            }
        }
        "reindeerIntervalSec" => {
            if let Some(n) = value.as_f64() {
                cfg.reindeer_interval_sec = clamp_i32(n, 60, 3600, 600);
            }
        }
        "santaWithReindeer" => {
            if let Some(flag) = value.as_bool() {
                cfg.santa_with_reindeer = flag;
            }
        }
        "snowballsEnabled" => {
            if let Some(flag) = value.as_bool() {
                cfg.snowballs_enabled = flag;
            }
        }
        "interactiveMode" => cfg.interactive_mode = false,
        "audioEnabled" => {
            if let Some(flag) = value.as_bool() {
                cfg.audio_enabled = flag;
            }
        }
        "audioVolume" => {
            if let Some(n) = value.as_f64() {
                cfg.audio_volume = clamp_f64(n, 0.0, 1.0, 0.45);
            }
        }
        "avoidFullscreen" => {
            if let Some(flag) = value.as_bool() {
                cfg.avoid_fullscreen = flag;
            }
        }
        "saveBattery" => {
            if let Some(flag) = value.as_bool() {
                cfg.save_battery = flag;
            }
        }
        "autoBatterySaver" => {
            if let Some(flag) = value.as_bool() {
                cfg.auto_battery_saver = flag;
            }
        }
        _ => {}
    }
}

pub(crate) fn apply_patch(base: &SnowSceneConfig, patch: &SnowSceneConfigPatch) -> SnowSceneConfig {
    let mut cfg = base.clone();
    if let Some(flag) = patch.enabled {
        cfg.enabled = flag;
    }
    if let Some(n) = patch.target_flakes {
        cfg.target_flakes = clamp_i32(n, 40, 950, 340);
    }
    if let Some(n) = patch.flake_size_scale {
        cfg.flake_size_scale = clamp_f64(n, 0.55, 1.65, 1.0);
    }
    if let Some(n) = patch.wind_bias {
        cfg.wind_bias = clamp_f64(n, -1.0, 1.0, 0.0);
    }
    if let Some(n) = patch.drift_depth {
        cfg.drift_depth = clamp_f64(n, 10.0, 48.0, 24.0);
    }
    if let Some(flag) = patch.snow_on_windows {
        cfg.snow_on_windows = flag;
    }
    if let Some(flag) = patch.snow_on_dock {
        cfg.snow_on_dock = flag;
    }
    if let Some(flag) = patch.garlands_enabled {
        cfg.garlands_enabled = flag;
    }
    if let Some(n) = patch.garland_preset {
        cfg.garland_preset = clamp_i32(n, 0, 3, 0);
    }
    if let Some(n) = patch.garland_twinkle {
        cfg.garland_twinkle = clamp_f64(n, 0.0, 1.0, 0.45);
    }
    if let Some(flag) = patch.christmas_trees_enabled {
        cfg.christmas_trees_enabled = flag;
    }
    if let Some(n) = patch.christmas_tree_placement {
        cfg.christmas_tree_placement = clamp_i32(n, 0, 2, 0);
    }
    if let Some(flag) = patch.auto_clear {
        cfg.auto_clear = flag;
    }
    if let Some(n) = patch.plow_style {
        cfg.plow_style = clamp_i32(n, 0, 3, 0);
    }
    if let Some(n) = patch.plow_speed_scale {
        cfg.plow_speed_scale = clamp_f64(n, 0.5, 2.2, 1.0);
    }
    if let Some(n) = patch.reindeer_interval_sec {
        cfg.reindeer_interval_sec = clamp_i32(n, 60, 3600, 600);
    }
    if let Some(flag) = patch.santa_with_reindeer {
        cfg.santa_with_reindeer = flag;
    }
    if let Some(flag) = patch.snowballs_enabled {
        cfg.snowballs_enabled = flag;
    }
    if let Some(flag) = patch.audio_enabled {
        cfg.audio_enabled = flag;
    }
    if let Some(n) = patch.audio_volume {
        cfg.audio_volume = clamp_f64(n, 0.0, 1.0, 0.45);
    }
    if let Some(flag) = patch.avoid_fullscreen {
        cfg.avoid_fullscreen = flag;
    }
    if let Some(flag) = patch.save_battery {
        cfg.save_battery = flag;
    }
    if let Some(flag) = patch.auto_battery_saver {
        cfg.auto_battery_saver = flag;
    }
    let _ = patch.interactive_mode;
    cfg.interactive_mode = false;
    cfg
}

fn for_disk(cfg: &SnowSceneConfig) -> SnowSceneConfig {
    let mut stored = cfg.clone();
    stored.interactive_mode = false;
    stored
}

fn view(cfg: &SnowSceneConfig, interactive: bool) -> SnowSceneConfig {
    let mut shown = cfg.clone();
    shown.interactive_mode = interactive;
    shown
}

fn config_path() -> Option<PathBuf> {
    crate::custom_pets::config_dir()
        .ok()
        .map(|dir| dir.join("snow-scene.json"))
}

pub(crate) fn load_config_at(path: &Path) -> SnowSceneConfig {
    let text = match crate::safe_fs::read_to_string_no_symlink(path, CONFIG_LIMIT) {
        Ok(Some(text)) => text,
        _ => return SnowSceneConfig::default(),
    };
    let trimmed = text.trim();
    if !trimmed.starts_with('{') {
        return SnowSceneConfig::default();
    }
    let Ok(value) = serde_json::from_str::<Value>(trimmed) else {
        return SnowSceneConfig::default();
    };
    let Some(obj) = value.as_object() else {
        return SnowSceneConfig::default();
    };
    let mut cfg = SnowSceneConfig::default();
    for (key, field) in obj {
        apply_json_field(&mut cfg, key, field);
    }
    cfg.interactive_mode = false;
    cfg
}

pub(crate) fn save_config_at(path: &Path, cfg: &SnowSceneConfig) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(&for_disk(cfg)).map_err(|err| err.to_string())?;
    crate::safe_fs::write_atomic_0600(path, &bytes).map_err(|err| err.to_string())
}

fn save_state_config(cfg: &SnowSceneConfig) -> Result<(), String> {
    let path = config_path().ok_or_else(|| "无法定位飘雪配置目录".to_string())?;
    save_config_at(&path, cfg)
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn macos_local(
    global_x: f64,
    global_y: f64,
    origin_x: f64,
    origin_y: f64,
) -> (f64, f64) {
    (global_x - origin_x, global_y - origin_y)
}

#[cfg(any(target_os = "windows", test))]
pub(crate) fn windows_local(px: f64, py: f64, mon_px: f64, mon_py: f64, scale: f64) -> (f64, f64) {
    let scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    let x = if px.is_finite() && mon_px.is_finite() {
        (px - mon_px) / scale
    } else {
        0.0
    };
    let y = if py.is_finite() && mon_py.is_finite() {
        (py - mon_py) / scale
    } else {
        0.0
    };
    (x, y)
}

pub(crate) fn cap_surfaces(
    windows: Vec<SnowWindowDto>,
    occluders: Vec<SnowOccluderDto>,
) -> (Vec<SnowWindowDto>, Vec<SnowOccluderDto>) {
    let windows = windows.into_iter().take(MAX_WINDOWS).collect();
    let occluders = occluders.into_iter().take(MAX_OCCLUDERS).collect();
    (windows, occluders)
}

pub(crate) fn dock_surface(
    glass_x: f64,
    glass_y: f64,
    glass_w: f64,
    glass_h: f64,
    inset: f64,
    estimated: bool,
) -> Option<SnowDockDto> {
    if !glass_x.is_finite() || !glass_y.is_finite() || !glass_w.is_finite() || !glass_h.is_finite()
    {
        return None;
    }
    if glass_h < 8.0 || glass_w < 40.0 {
        return None;
    }
    let snow_w = (glass_w - inset * 2.0).max(24.0);
    let snow_x = glass_x + (glass_w - snow_w) / 2.0;
    Some(SnowDockDto {
        x: snow_x,
        y: glass_y,
        w: snow_w,
        h: glass_h,
        glass_x,
        glass_y,
        glass_w,
        glass_h,
        edge: "bottom".to_string(),
        estimated,
    })
}

fn logical_origin(phys_x: f64, phys_y: f64, scale: f64) -> (f64, f64) {
    #[cfg(target_os = "macos")]
    {
        return crate::snow_platform_mac::logical_origin(phys_x, phys_y, scale);
    }
    #[cfg(target_os = "windows")]
    {
        return crate::snow_platform_win::logical_origin(phys_x, phys_y, scale);
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let scale = if scale.is_finite() && scale > 0.0 {
            scale
        } else {
            1.0
        };
        (phys_x / scale, phys_y / scale)
    }
}

fn sample_platform(host: &BoundDisplay, keep_fullscreen: bool) -> PlatformSample {
    #[cfg(target_os = "macos")]
    {
        return crate::snow_platform_mac::capture(host, keep_fullscreen);
    }
    #[cfg(target_os = "windows")]
    {
        return crate::snow_platform_win::capture(host, keep_fullscreen);
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (host, keep_fullscreen);
        PlatformSample::default()
    }
}

fn bound_from_monitor(mon: &tauri::Monitor) -> Option<BoundDisplay> {
    let mut scale = mon.scale_factor();
    if !scale.is_finite() || scale <= 0.0 {
        scale = 1.0;
    }
    let pos = mon.position();
    let size = mon.size();
    let work = mon.work_area();
    let phys_x = f64::from(pos.x);
    let phys_y = f64::from(pos.y);
    let phys_w = f64::from(size.width);
    let phys_h = f64::from(size.height);
    if phys_w < 1.0 || phys_h < 1.0 {
        return None;
    }
    let (logical_x, logical_y) = logical_origin(phys_x, phys_y, scale);
    let screen_w = phys_w / scale;
    let screen_h = phys_h / scale;
    let work_top = f64::from(work.position.y);
    let work_bottom = f64::from(work.position.y) + f64::from(work.size.height);
    Some(BoundDisplay {
        phys_x,
        phys_y,
        phys_w,
        phys_h,
        scale,
        logical_x,
        logical_y,
        screen_w,
        screen_h,
        work_area_top: ((work_top - phys_y) / scale).max(0.0),
        bottom_reserved: ((phys_y + phys_h - work_bottom) / scale).max(0.0),
    })
}

fn resolve_host(app: &AppHandle) -> Option<BoundDisplay> {
    let main = app.get_webview_window("main")?;
    let mon = main
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| main.primary_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())?;
    bound_from_monitor(&mon)
}

fn same_host(left: &BoundDisplay, right: &BoundDisplay) -> bool {
    (left.phys_x - right.phys_x).abs() < 0.5
        && (left.phys_y - right.phys_y).abs() < 0.5
        && (left.phys_w - right.phys_w).abs() < 0.5
        && (left.phys_h - right.phys_h).abs() < 0.5
        && (left.scale - right.scale).abs() < 0.01
}

async fn on_main<T: Send + 'static>(
    app: &AppHandle,
    f: impl FnOnce(&AppHandle) -> T + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = tx.send(f(&handle));
    })
    .map_err(|err| err.to_string())?;
    rx.await.map_err(|err| err.to_string())
}

fn place_overlay(win: &WebviewWindow, host: &BoundDisplay) -> tauri::Result<()> {
    win.set_position(tauri::PhysicalPosition::new(
        host.phys_x.round() as i32,
        host.phys_y.round() as i32,
    ))?;
    win.set_size(tauri::PhysicalSize::new(
        host.phys_w.round().max(1.0) as u32,
        host.phys_h.round().max(1.0) as u32,
    ))
}

#[derive(Debug, PartialEq, Eq)]
struct NativeState {
    ignore: bool,
    visible: bool,
}

fn native_state(inner: &Inner, expected_gen: u64) -> Option<NativeState> {
    if inner.generation != expected_gen {
        return None;
    }
    let enabled = inner.config.enabled;
    let fs_hidden = inner.fs_hidden;
    let current_should_capture = inner.watchdog.capture;
    let ignore = !(enabled && !fs_hidden && current_should_capture);
    Some(NativeState {
        ignore,
        visible: enabled && !fs_hidden,
    })
}

fn apply_native_state(
    desired: NativeState,
    already_visible: bool,
    mut set_passthrough: impl FnMut(bool) -> Result<(), String>,
    present: impl FnOnce() -> Result<(), String>,
    hide: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if !desired.visible {
        hide()?;
        return set_passthrough(desired.ignore);
    }
    // Never reveal a hidden overlay until native hit testing has been read back.
    set_passthrough(!already_visible || desired.ignore)?;
    present()?;
    if !already_visible && !desired.ignore {
        set_passthrough(false)?;
    }
    Ok(())
}

fn set_native_passthrough(win: &WebviewWindow, ignore: bool) -> Result<(), String> {
    win.set_ignore_cursor_events(ignore)
        .map_err(|err| err.to_string())?;
    #[cfg(target_os = "macos")]
    if !crate::snow_platform_mac::set_overlay_passthrough(
        win.ns_window().map_err(|err| err.to_string())?,
        ignore,
    ) {
        return Err("穿透设置回读失败".into());
    }
    #[cfg(target_os = "windows")]
    if !crate::snow_platform_win::set_overlay_passthrough(
        win.hwnd().map_err(|err| err.to_string())?.0 as usize,
        ignore,
    ) {
        return Err("穿透设置回读失败".into());
    }
    Ok(())
}

fn present_overlay(
    app: &AppHandle,
    win: &WebviewWindow,
    already_visible: bool,
) -> Result<(), String> {
    if !already_visible {
        win.show().map_err(|err| err.to_string())?;
    }
    #[cfg(target_os = "macos")]
    let overlay_number = {
        let ns = win.ns_window().map_err(|err| err.to_string())?;
        if !crate::snow_platform_mac::present_overlay(ns) {
            return Err("无法显示飘雪层".into());
        }
        crate::snow_platform_mac::window_number(ns)
    };
    #[cfg(target_os = "windows")]
    {
        // Showing through Tao may reapply its extended styles before native z-ordering.
        if !already_visible {
            set_native_passthrough(win, true)?;
        }
        let hwnd = win.hwnd().map_err(|err| err.to_string())?;
        if !crate::snow_platform_win::present_overlay(hwnd.0 as usize) {
            return Err("无法显示飘雪层".into());
        }
    }

    for label in ["main", "pet-menu", "snow-panel"] {
        let Some(other) = app.get_webview_window(label) else {
            continue;
        };
        if !other.is_visible().unwrap_or(false) {
            continue;
        }
        #[cfg(target_os = "macos")]
        if let Ok(ns) = other.ns_window() {
            crate::snow_platform_mac::order_above(ns, overlay_number);
        }
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = other.hwnd() {
            let _ = crate::snow_platform_win::raise_topmost(hwnd.0 as usize);
        }
    }
    Ok(())
}

// Call only in a main-thread transaction, with the inner state locked through presentation.
fn sync_window(
    app: &AppHandle,
    overlay: &mut OverlayInstance,
    inner: &Inner,
) -> Result<(), String> {
    let Some(desired) = native_state(inner, overlay.created_generation) else {
        return Ok(());
    };
    let win = &overlay.window;
    let visible = win.is_visible().map_err(|err| err.to_string())?;
    if desired.visible {
        if let Some(host) = &inner.bound {
            if !overlay
                .placed
                .as_ref()
                .is_some_and(|placed| same_host(placed, host))
            {
                place_overlay(win, host).map_err(|err| err.to_string())?;
                overlay.placed = Some(host.clone());
            }
        }
    }
    apply_native_state(
        desired,
        visible,
        |ignore| set_native_passthrough(win, ignore),
        || present_overlay(app, win, visible),
        || win.hide().map_err(|err| err.to_string()),
    )
}

fn schedule_native_sync(app: &AppHandle, expected_gen: u64) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(state) = handle.try_state::<Arc<SnowState>>() {
            let mut life = lifecycle_lock(&state);
            let _ = sync_overlay_on_main(&handle, &state, &mut life, expected_gen);
        }
    });
}

fn sync_overlay_on_main(
    app: &AppHandle,
    state: &SnowState,
    life: &mut Lifecycle,
    expected_gen: u64,
) -> Result<(), String> {
    let Some(overlay) = life
        .overlay
        .as_mut()
        .filter(|w| w.created_generation == expected_gen)
    else {
        return Ok(());
    };
    let (result, released) = {
        let mut inner = lock(state);
        if inner.generation != expected_gen {
            return Ok(());
        }
        let released = preempt_interaction(&mut inner, Instant::now());
        (sync_window(app, overlay, &inner), released)
    };
    if let Err(err) = result {
        let cleanup = end_overlay(app, state, life, expected_gen, EndReason::Failed);
        return Err(failure_with_cleanup(err, cleanup));
    }
    if released {
        emit_state(app, state, true, true, None);
    }
    Ok(())
}

fn current_foreground_pid() -> u32 {
    #[cfg(target_os = "macos")]
    {
        crate::snow_platform_mac::front_pid()
    }
    #[cfg(target_os = "windows")]
    {
        crate::snow_platform_win::foreground_pid()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        0
    }
}

#[derive(Clone, Copy)]
enum ReleaseKind {
    Escape,
    Blur,
    Deadline,
}

fn release_interactive(inner: &mut Inner, kind: ReleaseKind, now: Instant) -> bool {
    let before = inner.watchdog.interactive || inner.watchdog.capture;
    match kind {
        ReleaseKind::Escape => inner.watchdog.on_esc(),
        ReleaseKind::Blur => inner.watchdog.on_blur(),
        ReleaseKind::Deadline if !inner.watchdog.on_hard_limit(now) => return false,
        ReleaseKind::Deadline => {}
    }
    inner.last_hover = false;
    inner.config.interactive_mode = false;
    before
}

fn preempt_interaction(inner: &mut Inner, now: Instant) -> bool {
    let kind = if take_escape() {
        ReleaseKind::Escape
    } else {
        ReleaseKind::Deadline
    };
    release_interactive(inner, kind, now)
}

fn check_interaction(app: &AppHandle, state: &SnowState, gen: u64, kind: Option<ReleaseKind>) {
    let released = {
        let mut inner = lock(state);
        if !inner.session_live(gen) {
            return;
        }
        match kind {
            Some(kind) => release_interactive(&mut inner, kind, Instant::now()),
            None => preempt_interaction(&mut inner, Instant::now()),
        }
    };
    if released {
        schedule_native_sync(app, gen);
        schedule_state_notice(app, gen, true, true);
    }
}

fn guard_loop(app: AppHandle, state: Arc<SnowState>, gen: u64) {
    let mut seen_pid = 0u32;
    while lock(&state).session_live(gen) {
        std::thread::park_timeout(Duration::from_millis(20));
        if !lock(&state).session_live(gen) {
            break;
        }
        check_interaction(&app, &state, gen, None);
        let pid = current_foreground_pid();
        if pid == 0 {
            continue;
        }
        let ours = std::process::id();
        if seen_pid != 0 && pid != seen_pid && pid != ours {
            check_interaction(&app, &state, gen, Some(ReleaseKind::Blur));
        }
        seen_pid = pid;
    }
}

fn start_threads(
    app: &AppHandle,
    state: &Arc<SnowState>,
    overlay: &mut OverlayInstance,
) -> Result<(), String> {
    let gen = overlay.created_generation;
    lock(state).active = true;
    let poll_app = app.clone();
    let poll_state = Arc::clone(state);
    overlay.poll = Some(
        std::thread::Builder::new()
            .name("snow-poll".to_string())
            .spawn(move || poll_loop(poll_app, poll_state, gen))
            .map_err(|err| err.to_string())?,
    );
    let guard_app = app.clone();
    let guard_state = Arc::clone(state);
    let guard = std::thread::Builder::new()
        .name("snow-guard".to_string())
        .spawn(move || guard_loop(guard_app, guard_state, gen))
        .map_err(|err| err.to_string())?;
    *GUARD_THREAD.lock().unwrap_or_else(|err| err.into_inner()) = Some(guard.thread().clone());
    overlay.guard = Some(guard);
    Ok(())
}

fn create_overlay(
    app: &AppHandle,
    state: &Arc<SnowState>,
    life: &mut Lifecycle,
    created_generation: u64,
) -> Result<(), String> {
    let host = resolve_host(app).ok_or_else(|| "无法定位飘雪显示器".to_string())?;
    lock(state).bound = Some(host.clone());
    let win = WebviewWindowBuilder::new(
        app,
        "snow-overlay",
        WebviewUrl::App("snow-overlay.html".into()),
    )
    .title("飘雪")
    .inner_size(host.screen_w, host.screen_h)
    .position(host.logical_x, host.logical_y)
    .transparent(true)
    .decorations(false)
    .shadow(false)
    .resizable(false)
    .minimizable(false)
    .maximizable(false)
    .skip_taskbar(true)
    .focused(false)
    .focusable(false)
    .visible(false)
    .build()
    .map_err(|err| format!("无法创建飘雪层: {err}"))?;
    let (did_destroy, destroyed) = watch::channel(false);
    let app_handle = app.clone();
    win.on_window_event(move |event| match event {
        tauri::WindowEvent::Destroyed => {
            if let Some(state) = app_handle.try_state::<Arc<SnowState>>() {
                let mut life = lifecycle_lock(&state);
                let _ = end_overlay(
                    &app_handle,
                    &state,
                    &mut life,
                    created_generation,
                    EndReason::Destroyed,
                );
            }
            did_destroy.send_replace(true);
        }
        tauri::WindowEvent::Focused(false) => {
            if let Some(state) = app_handle.try_state::<Arc<SnowState>>() {
                check_interaction(
                    &app_handle,
                    &state,
                    created_generation,
                    Some(ReleaseKind::Blur),
                );
            }
        }
        _ => {}
    });
    let mut overlay = OverlayInstance {
        window: win,
        created_generation,
        destroyed,
        placed: None,
        poll: None,
        guard: None,
    };
    let ready = {
        let inner = lock(state);
        sync_window(app, &mut overlay, &inner)
    };
    let ready = ready.and_then(|()| start_threads(app, state, &mut overlay));
    life.overlay = Some(overlay);
    ready
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum EndReason {
    Disabled,
    Failed,
    Destroyed,
}

fn end_overlay<R: tauri::Runtime, W: OverlayWindow>(
    app: &AppHandle<R>,
    state: &SnowState,
    life: &mut Lifecycle<W>,
    created_generation: u64,
    reason: EndReason,
) -> Result<(), String> {
    let ended = {
        let mut inner = lock(state);
        inner
            .end_generation(created_generation)
            .map(|streams| (streams, inner.config.clone()))
    };
    let Some((streams, disabled)) = ended else {
        // A failed destroy leaves the exact old instance even after its session ends.
        return if reason == EndReason::Destroyed {
            retire_overlay(life, created_generation, false)
        } else {
            Ok(())
        };
    };
    *GUARD_THREAD.lock().unwrap_or_else(|err| err.into_inner()) = None;
    let closed = retire_overlay(life, created_generation, reason != EndReason::Destroyed);
    let persisted = if reason == EndReason::Disabled {
        Ok(())
    } else {
        save_state_config(&disabled)
    };
    emit_state(app, state, true, true, Some(streams));
    closed.and(persisted)
}

fn failure_with_cleanup(error: String, cleanup: Result<(), String>) -> String {
    match cleanup {
        Ok(()) => error,
        Err(err) => format!("{error}; 回滚失败: {err}"),
    }
}

enum ConfigCommit {
    Wait(watch::Receiver<bool>),
    Done(
        Result<SnowSceneConfig, String>,
        Option<watch::Receiver<bool>>,
    ),
}

trait OverlayWindow {
    fn is_registered(&self) -> bool;
    fn force_passthrough(&self);
    fn hide(&self);
    fn destroy(&self) -> Result<(), String>;
}

impl OverlayWindow for WebviewWindow {
    fn is_registered(&self) -> bool {
        self.app_handle().get_webview_window(self.label()).is_some()
    }

    fn force_passthrough(&self) {
        let _ = set_native_passthrough(self, true);
    }

    fn hide(&self) {
        let _ = WebviewWindow::hide(self);
    }

    fn destroy(&self) -> Result<(), String> {
        WebviewWindow::destroy(self).map_err(|err| format!("无法销毁飘雪层: {err}"))
    }
}

fn retire_overlay<W: OverlayWindow>(
    life: &mut Lifecycle<W>,
    created_generation: u64,
    request_destroy: bool,
) -> Result<(), String> {
    let Some(overlay) = life
        .overlay
        .as_ref()
        .filter(|w| w.created_generation == created_generation)
    else {
        return Ok(());
    };
    let win = &overlay.window;
    let mut wait_for_window = false;
    if request_destroy && win.is_registered() {
        win.force_passthrough();
        win.hide();
        match win.destroy() {
            Ok(()) => wait_for_window = true,
            // A failed enqueue may never deliver Destroyed; keep the old instance.
            Err(err) if win.is_registered() => return Err(err),
            Err(_) => {}
        }
    }
    let overlay = life.overlay.take().expect("matching overlay is present");
    life.retiring = Some(retirement_barrier(
        wait_for_window.then_some(overlay.destroyed),
        [overlay.poll, overlay.guard],
    ));
    Ok(())
}

fn retirement_barrier(
    destroyed: Option<watch::Receiver<bool>>,
    workers: [Option<std::thread::JoinHandle<()>>; 2],
) -> watch::Receiver<bool> {
    let (did_retire, retired) = watch::channel(false);
    for worker in workers.iter().flatten() {
        worker.thread().unpark();
    }
    // The sampler may be waiting for a Tauri window getter, so never join it on the UI thread.
    tauri::async_runtime::spawn(async move {
        if let Some(destroyed) = destroyed {
            if wait_retired(destroyed).await.is_err() {
                return;
            }
        }
        let _ = tauri::async_runtime::spawn_blocking(move || {
            for worker in workers.into_iter().flatten() {
                let _ = worker.join();
            }
        })
        .await;
        did_retire.send_replace(true);
    });
    retired
}

async fn wait_retired(mut closed: watch::Receiver<bool>) -> Result<(), String> {
    closed
        .wait_for(|done| *done)
        .await
        .map_err(|err| err.to_string())?;
    Ok(())
}

async fn commit_config(
    app: &AppHandle,
    state: &Arc<SnowState>,
    change: impl Fn(&SnowSceneConfig) -> SnowSceneConfig + Send + Sync + 'static,
) -> Result<SnowSceneConfig, String> {
    let change = Arc::new(change);
    loop {
        let state = Arc::clone(state);
        let change = Arc::clone(&change);
        match on_main(app, move |app| commit_on_main(app, &state, change.as_ref())).await? {
            ConfigCommit::Wait(closed) => wait_retired(closed).await?,
            ConfigCommit::Done(result, closed) => {
                if let Some(closed) = closed {
                    if result.is_ok() {
                        wait_retired(closed).await?;
                    }
                }
                return result;
            }
        }
    }
}

fn commit_on_main(
    app: &AppHandle,
    state: &Arc<SnowState>,
    change: &impl Fn(&SnowSceneConfig) -> SnowSceneConfig,
) -> ConfigCommit {
    commit_lifecycle(
        app,
        state,
        &mut lifecycle_lock(state),
        change,
        save_state_config,
        |life, gen| create_overlay(app, state, life, gen),
        |life, gen| sync_overlay_on_main(app, state, life, gen),
    )
}

fn commit_lifecycle<W: OverlayWindow>(
    app: &AppHandle<impl tauri::Runtime>,
    state: &SnowState,
    life: &mut Lifecycle<W>,
    change: &impl Fn(&SnowSceneConfig) -> SnowSceneConfig,
    save: impl FnOnce(&SnowSceneConfig) -> Result<(), String>,
    create: impl FnOnce(&mut Lifecycle<W>, u64) -> Result<(), String>,
    sync: impl FnOnce(&mut Lifecycle<W>, u64) -> Result<(), String>,
) -> ConfigCommit {
    // Wry enqueues destroy(); wait for the label to be released and old workers joined.
    if let Some(closed) = life.retiring.take() {
        if !*closed.borrow() {
            life.retiring = Some(closed.clone());
            return ConfigCommit::Wait(closed);
        }
    }
    let gen = lock(state).generation;
    if let Some(old) = life
        .overlay
        .as_ref()
        .filter(|w| w.created_generation != gen)
    {
        if let Err(err) = retire_overlay(life, old.created_generation, true) {
            return ConfigCommit::Done(Err(err), None);
        }
        if let Some(closed) = &life.retiring {
            return ConfigCommit::Wait(closed.clone());
        }
    }
    let result = (|| {
        let (mut next, was_enabled, active) = {
            let inner = lock(state);
            (change(&inner.config), inner.config.enabled, inner.active)
        };
        next.interactive_mode = false;
        save(&next)?;
        let enabling = next.enabled && !active;
        let disabling = !next.enabled && (was_enabled || active);
        let gen = {
            let mut inner = lock(state);
            inner.config = next;
            if enabling {
                inner.generation = inner.generation.wrapping_add(1);
                inner.watchdog.release();
                let _ = take_escape();
            }
            // Stay hidden until the first fullscreen sample if protection is enabled.
            inner.fs_hidden = inner.config.avoid_fullscreen
                && (inner.last_surfaces_ms == 0 || inner.last_sample.fullscreen);
            inner.generation
        };
        if enabling {
            if let Err(err) = create(life, gen) {
                let cleanup = end_overlay(app, state, life, gen, EndReason::Failed);
                return Err(failure_with_cleanup(err, cleanup));
            }
        } else if disabling {
            end_overlay(app, state, life, gen, EndReason::Disabled)?;
            return Ok(snapshot(state));
        } else if active {
            sync(life, gen)?;
        }
        emit_state(app, state, true, true, None);
        Ok(snapshot(state))
    })();
    ConfigCommit::Done(result, life.retiring.clone())
}

fn snapshot(state: &SnowState) -> SnowSceneConfig {
    let inner = lock(state);
    view(&inner.config, inner.watchdog.interactive)
}

fn env_event(inner: &Inner, sample: &PlatformSample) -> SnowEnvEvent {
    let effective =
        inner.config.save_battery || (inner.config.auto_battery_saver && sample.battery_saver);
    SnowEnvEvent {
        fullscreen_active: sample.fullscreen,
        battery_saver_active: sample.battery_saver,
        effective_save_battery: effective,
        interactive_mode: inner.watchdog.interactive,
        capture_active: inner.watchdog.capture,
        platform: platform_name().to_string(),
        surface_count: sample.windows.len(),
        dock_detected: sample.dock.is_some(),
    }
}

fn emit_state<R: tauri::Runtime>(
    app: &AppHandle<R>,
    state: &SnowState,
    config: bool,
    env: bool,
    retiring: Option<SnowStreams>,
) {
    let (config, env, streams) = {
        let inner = lock(state);
        (
            config.then(|| view(&inner.config, inner.watchdog.interactive)),
            env.then(|| env_event(&inner, &inner.last_sample)),
            retiring.unwrap_or_else(|| inner.streams.clone()),
        )
    };
    if let Some(config) = config {
        let _ = app.emit_to("pet-menu", "snow-config-changed", &config);
        streams.send(SnowStreamEvent::ConfigChanged(config));
    }
    if let Some(env) = env {
        streams.send(SnowStreamEvent::EnvChanged(env));
    }
}

fn schedule_state_notice(app: &AppHandle, gen: u64, config: bool, env: bool) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(state) = handle.try_state::<Arc<SnowState>>() {
            if lock(&state).session_live(gen) {
                emit_state(&handle, &state, config, env, None);
            }
        }
    });
}

fn schedule_overlay_event(app: &AppHandle, gen: u64, event: SnowStreamEvent) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(state) = handle.try_state::<Arc<SnowState>>() else {
            return;
        };
        let streams = {
            let inner = lock(&state);
            if !inner.session_live(gen) {
                return;
            }
            inner.streams.clone()
        };
        streams.send(event);
    });
}

fn empty_env() -> SnowEnvironmentDto {
    SnowEnvironmentDto {
        fullscreen_active: false,
        battery_saver_active: false,
        effective_save_battery: false,
        interactive_mode: false,
        capture_active: false,
        platform: platform_name().to_string(),
        surface_count: 0,
        dock_detected: false,
        screen_w: 0.0,
        screen_h: 0.0,
        scale_factor: 1.0,
        work_area_top: 0.0,
        dock: None,
        windows: Vec::new(),
        occluders: Vec::new(),
    }
}

fn environment_from(
    host: &BoundDisplay,
    sample: &PlatformSample,
    inner: &Inner,
) -> SnowEnvironmentDto {
    let effective =
        inner.config.save_battery || (inner.config.auto_battery_saver && sample.battery_saver);
    SnowEnvironmentDto {
        fullscreen_active: sample.fullscreen,
        battery_saver_active: sample.battery_saver,
        effective_save_battery: effective,
        interactive_mode: inner.watchdog.interactive,
        capture_active: inner.watchdog.capture,
        platform: platform_name().to_string(),
        surface_count: sample.windows.len(),
        dock_detected: sample.dock.is_some(),
        screen_w: host.screen_w,
        screen_h: host.screen_h,
        scale_factor: host.scale,
        work_area_top: host.work_area_top,
        dock: sample.dock.clone(),
        windows: sample.windows.clone(),
        occluders: sample.occluders.clone(),
    }
}

fn environment_snapshot(app: &AppHandle, state: &SnowState) -> SnowEnvironmentDto {
    {
        let inner = lock(state);
        if inner.last_surfaces_ms != 0 {
            if let Some(host) = inner.bound.clone() {
                return environment_from(&host, &inner.last_sample, &inner);
            }
        }
    }
    let Some(host) = resolve_host(app).or_else(|| lock(state).bound.clone()) else {
        return empty_env();
    };
    let mut sample = sample_platform(&host, false);
    let (windows, occluders) = cap_surfaces(
        std::mem::take(&mut sample.windows),
        std::mem::take(&mut sample.occluders),
    );
    sample.windows = windows;
    sample.occluders = occluders;
    let inner = lock(state);
    environment_from(&host, &sample, &inner)
}

fn analyze_windows(prev: &[SnowWindowDto], next: &[SnowWindowDto]) -> (bool, bool, bool) {
    let mut geom = prev.len() != next.len();
    let mut drag = false;
    let mut moved_far = 0u32;
    let mut matched = 0u32;
    for window in next {
        if let Some(old) = prev.iter().find(|item| item.id == window.id) {
            matched += 1;
            let dx = (window.x - old.x).abs();
            let dy = (window.y - old.y).abs();
            let dw = (window.w - old.w).abs();
            let dh = (window.h - old.h).abs();
            if dx > 0.3 || dy > 0.3 || dw > 0.5 {
                drag = true;
            }
            if dx > 0.5 || dy > 0.5 || dw > 0.5 || dh > 0.5 {
                geom = true;
            }
            if dx > 200.0 || dy > 200.0 {
                moved_far += 1;
            }
        } else {
            geom = true;
        }
    }
    if matched != prev.len() as u32 {
        geom = true;
    }
    (geom, drag, moved_far >= 3)
}

fn occluders_changed(prev: &[SnowOccluderDto], next: &[SnowOccluderDto]) -> bool {
    if prev.len() != next.len() {
        return true;
    }
    prev.iter().zip(next).any(|(left, right)| {
        (left.x - right.x).abs() > 0.5
            || (left.y - right.y).abs() > 0.5
            || (left.w - right.w).abs() > 0.5
            || (left.h - right.h).abs() > 0.5
            || left.z_order != right.z_order
    })
}

fn dock_changed(prev: &Option<SnowDockDto>, next: &Option<SnowDockDto>) -> bool {
    match (prev, next) {
        (None, None) => false,
        (Some(left), Some(right)) => {
            (left.x - right.x).abs() > 0.5
                || (left.y - right.y).abs() > 0.5
                || (left.w - right.w).abs() > 0.5
                || (left.h - right.h).abs() > 0.5
                || (left.glass_x - right.glass_x).abs() > 0.5
                || (left.glass_w - right.glass_w).abs() > 0.5
                || left.estimated != right.estimated
                || left.edge != right.edge
        }
        _ => true,
    }
}

fn poll_loop(app: AppHandle, state: Arc<SnowState>, gen: u64) {
    while lock(&state).session_live(gen) {
        check_interaction(&app, &state, gen, None);
        let started = Instant::now();
        let _ = catch_unwind(AssertUnwindSafe(|| poll_tick(&app, &state, gen)));
        let Some(interval) = current_interval(&state, gen) else {
            break;
        };
        std::thread::park_timeout(interval.saturating_sub(started.elapsed()));
    }
}

fn save_battery_active(inner: &Inner) -> bool {
    inner.config.save_battery
        || (inner.config.auto_battery_saver && inner.last_sample.battery_saver)
}

fn current_interval(state: &SnowState, gen: u64) -> Option<Duration> {
    let inner = lock(state);
    if !inner.session_live(gen) {
        return None;
    }
    Some(Duration::from_millis(if inner.fs_hidden {
        500
    } else if save_battery_active(&inner) {
        83
    } else if now_ms() < inner.drag_until_ms {
        33
    } else {
        50
    }))
}

fn poll_tick(app: &AppHandle, state: &SnowState, gen: u64) {
    let (keep_fs, last_host) = {
        let inner = lock(state);
        if !inner.session_live(gen) {
            return;
        }
        (inner.fs_latched, inner.bound.clone())
    };
    let Some(host) = resolve_host(app).or(last_host) else {
        return;
    };
    let mut sample = sample_platform(&host, keep_fs);
    let (windows, occluders) = cap_surfaces(
        std::mem::take(&mut sample.windows),
        std::mem::take(&mut sample.occluders),
    );
    sample.windows = windows;
    sample.occluders = occluders;
    let now = now_ms();
    let mut outcome = TickOutcome {
        surfaces: None,
        emit_env: false,
        emit_config: false,
        sync_native: false,
    };
    {
        let mut inner = lock(state);
        if !inner.session_live(gen) {
            return;
        }
        if !inner
            .bound
            .as_ref()
            .is_some_and(|bound| same_host(bound, &host))
        {
            inner.bound = Some(host.clone());
            outcome.sync_native = true;
        }
        let before_interactive = inner.watchdog.interactive;
        let before_capture = inner.watchdog.capture;
        preempt_interaction(&mut inner, Instant::now());
        let our_pid = std::process::id();
        if inner.front_pid == 0 {
            inner.front_pid = sample.front_pid;
        } else if sample.front_pid != 0
            && sample.front_pid != inner.front_pid
            && sample.front_pid != our_pid
            && (inner.watchdog.capture || inner.watchdog.interactive)
        {
            inner.watchdog.on_blur();
            inner.last_hover = false;
            inner.front_pid = sample.front_pid;
        } else if sample.front_pid != 0 {
            inner.front_pid = sample.front_pid;
        }
        if sample.fullscreen {
            if !inner.fs_latched || inner.watchdog.interactive || inner.watchdog.capture {
                inner.watchdog.on_fullscreen();
                inner.last_hover = false;
            }
            inner.fs_latched = true;
        } else if inner.fs_latched {
            inner.watchdog.fullscreen = false;
            inner.fs_latched = false;
        }
        let want_hide = sample.fullscreen && inner.config.avoid_fullscreen;
        if want_hide != inner.fs_hidden {
            inner.fs_hidden = want_hide;
            outcome.sync_native = true;
        }
        let (geom, drag, space) = analyze_windows(&inner.prev_windows, &sample.windows);
        if drag {
            inner.drag_until_ms = now.saturating_add(DRAG_BOOST_MS);
        }
        let dock_delta = dock_changed(&inner.prev_dock, &sample.dock);
        let occ_delta = occluders_changed(&inner.prev_occluders, &sample.occluders);
        let due = inner.last_surfaces_ms == 0
            || now.saturating_sub(inner.last_surfaces_ms) >= SURFACE_HEARTBEAT_MS;
        if geom || dock_delta || occ_delta || space || due {
            inner.last_surfaces_ms = now;
            inner.prev_windows = sample.windows.clone();
            inner.prev_occluders = sample.occluders.clone();
            inner.prev_dock = sample.dock.clone();
            outcome.sync_native |= due;
            outcome.surfaces = Some(SnowSurfacesEvent {
                ts_ms: now,
                screen_w: host.screen_w,
                screen_h: host.screen_h,
                scale_factor: host.scale,
                work_area_top: host.work_area_top,
                space_switched: space,
                dock: sample.dock.clone(),
                windows: sample.windows.clone(),
                occluders: sample.occluders.clone(),
            });
        }
        inner.last_sample = sample;
        let sig = EnvSig {
            fullscreen: inner.last_sample.fullscreen,
            battery: inner.last_sample.battery_saver,
            effective: save_battery_active(&inner),
            interactive: inner.watchdog.interactive,
            capture: inner.watchdog.capture,
            surfaces: inner.last_sample.windows.len() as u32,
            dock: inner.last_sample.dock.is_some(),
        };
        if inner.last_env != Some(sig) {
            inner.last_env = Some(sig);
            outcome.emit_env = true;
        }
        if inner.watchdog.interactive != before_interactive {
            outcome.emit_config = true;
        }
        outcome.sync_native |= inner.watchdog.capture != before_capture;
    }
    if outcome.sync_native {
        schedule_native_sync(app, gen);
    }
    if let Some(event) = outcome.surfaces {
        schedule_overlay_event(app, gen, SnowStreamEvent::Surfaces(event));
    }
    if outcome.emit_config || outcome.emit_env {
        schedule_state_notice(app, gen, outcome.emit_config, outcome.emit_env);
    }
}

fn publish_pointer(
    app: &AppHandle,
    x: f64,
    y: f64,
    local: impl FnOnce(f64, f64, &BoundDisplay) -> (f64, f64),
) {
    if !x.is_finite() || !y.is_finite() {
        return;
    }
    let Some(state) = app.try_state::<Arc<SnowState>>() else {
        return;
    };
    let (gen, x, y, inside, now) = {
        let mut inner = lock(&state);
        let Some(bound) = &inner.bound else {
            return;
        };
        if !inner.active || inner.fs_hidden {
            return;
        }
        let (x, y) = local(x, y, bound);
        let inside = x >= 0.0 && y >= 0.0 && x < bound.screen_w && y < bound.screen_h;
        let now = now_ms();
        if inside {
            let gap = if save_battery_active(&inner) { 50 } else { 33 };
            if now.saturating_sub(inner.last_pointer_ms) < gap {
                return;
            }
            inner.last_pointer_ms = now;
            if inner.last_pointer.is_some_and(|(prev_x, prev_y)| {
                (x - prev_x).abs() < 0.5 && (y - prev_y).abs() < 0.5
            }) {
                return;
            }
            inner.last_pointer = Some((x, y));
        } else if inner.last_pointer.take().is_none() {
            return;
        }
        (inner.generation, x, y, inside, now)
    };
    schedule_overlay_event(
        app,
        gen,
        SnowStreamEvent::Pointer(SnowPointerEvent {
            x,
            y,
            inside,
            ts_ms: now,
        }),
    );
}

#[cfg(target_os = "macos")]
pub fn on_global_pointer_logical(app: &AppHandle, x: f64, y: f64) {
    publish_pointer(app, x, y, |x, y, bound| {
        macos_local(x, y, bound.logical_x, bound.logical_y)
    });
}

#[cfg(target_os = "windows")]
pub fn on_global_pointer_physical(app: &AppHandle, x: f64, y: f64) {
    publish_pointer(app, x, y, |x, y, bound| {
        windows_local(x, y, bound.phys_x, bound.phys_y, bound.scale)
    });
}

pub fn on_global_escape(app: &AppHandle) {
    if let Some(state) = app.try_state::<Arc<SnowState>>() {
        let gen = lock(&state).generation;
        check_interaction(app, &state, gen, None);
    }
}

#[tauri::command]
pub fn get_snow_config<R: tauri::Runtime>(
    window: tauri::Window<R>,
    state: State<'_, Arc<SnowState>>,
) -> Result<SnowSceneConfig, String> {
    authorize(SnowCmd::GetConfig, window.label(), false)?;
    Ok(snapshot(state.as_ref()))
}

#[tauri::command]
pub(crate) fn subscribe_snow_stream<R: tauri::Runtime>(
    window: tauri::Window<R>,
    channel: Channel<SnowStreamEvent>,
    state: State<'_, Arc<SnowState>>,
) -> Result<(), String> {
    let previous = {
        let mut inner = lock(&state);
        match window.label() {
            "snow-overlay" if inner.active && inner.config.enabled => {
                inner.streams.overlay.replace(channel)
            }
            "snow-panel" if !inner.panel_closing => inner.streams.panel.replace(channel),
            label => return Err(format!("unauthorized snow stream caller: {label}")),
        }
    };
    drop(previous);
    Ok(())
}

#[tauri::command]
pub async fn set_snow_enabled(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Arc<SnowState>>,
    enabled: bool,
) -> Result<SnowSceneConfig, String> {
    authorize(SnowCmd::SetEnabled, window.label(), false)?;
    commit_config(&app, &state, move |current| {
        let mut next = current.clone();
        next.enabled = enabled;
        next
    })
    .await
}

#[tauri::command]
pub async fn update_snow_config(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Arc<SnowState>>,
    patch: SnowSceneConfigPatch,
) -> Result<SnowSceneConfig, String> {
    authorize(SnowCmd::UpdateConfig, window.label(), false)?;
    commit_config(&app, &state, move |current| apply_patch(current, &patch)).await
}

#[tauri::command]
pub async fn open_snow_panel(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Arc<SnowState>>,
) -> Result<(), String> {
    authorize(SnowCmd::OpenPanel, window.label(), false)?;
    let state = Arc::clone(&state);
    on_main(&app, move |app| open_panel_on_main(app, &state)).await?
}

fn open_panel_on_main(app: &AppHandle, state: &SnowState) -> Result<(), String> {
    let mut life = lifecycle_lock(state);
    let gen = {
        let inner = lock(state);
        if inner.panel_closing {
            return Err("飘雪面板正在关闭".into());
        }
        inner.generation
    };
    let pos = crate::compute_side_window_pos(app, PANEL_W, PANEL_H, 12.0, 0.0);
    if let Some(win) = app.get_webview_window("snow-panel") {
        if let Some(pos) = pos {
            let _ = win.set_position(tauri::PhysicalPosition::new(pos.phys_x, pos.phys_y));
        }
        let _ = win.show();
        let _ = win.set_focus();
        let _ = sync_overlay_on_main(app, state, &mut life, gen);
        emit_state(app, state, true, true, None);
        return Ok(());
    }
    let mut builder =
        WebviewWindowBuilder::new(app, "snow-panel", WebviewUrl::App("snow-panel.html".into()))
            .title("冬日飘雪")
            .inner_size(PANEL_W, PANEL_H)
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .minimizable(false)
            .maximizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .visible(false);
    if let Some(ref place) = pos {
        builder = builder.position(place.logical_x, place.logical_y);
    }
    let win = builder
        .build()
        .map_err(|err| format!("无法打开冬日飘雪面板: {err}"))?;
    let handle = app.clone();
    win.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            if let Some(state) = handle.try_state::<Arc<SnowState>>() {
                let stream = {
                    let mut inner = lock(&state);
                    inner.panel_closing = false;
                    inner.streams.panel.take()
                };
                drop(stream);
            }
        }
    });
    if let Some(place) = pos {
        let _ = win.set_position(tauri::PhysicalPosition::new(place.phys_x, place.phys_y));
    }
    let _ = win.show();
    let _ = win.set_focus();
    let _ = sync_overlay_on_main(app, state, &mut life, gen);
    emit_state(app, state, true, true, None);
    Ok(())
}

#[tauri::command]
pub async fn close_snow_panel(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Arc<SnowState>>,
) -> Result<(), String> {
    authorize(SnowCmd::ClosePanel, window.label(), false)?;
    let state = Arc::clone(&state);
    on_main(&app, move |app| {
        let _life = lifecycle_lock(&state);
        if let Some(win) = app.get_webview_window("snow-panel") {
            let stream = {
                let mut inner = lock(&state);
                if inner.panel_closing {
                    return Ok(());
                }
                inner.panel_closing = true;
                inner.streams.panel.take()
            };
            drop(stream);
            let _ = win.hide();
            if let Err(err) = win.destroy() {
                lock(&state).panel_closing = false;
                return Err(err.to_string());
            }
        }
        Ok(())
    })
    .await?
}

#[tauri::command]
pub fn trigger_snow_action(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Arc<SnowState>>,
    action: String,
) -> Result<bool, String> {
    authorize(SnowCmd::TriggerAction, window.label(), false)?;
    let name = canonical_action(&action).ok_or_else(|| format!("unknown snow action: {action}"))?;
    let (gen, active) = {
        let inner = lock(&state);
        (inner.generation, inner.active && inner.config.enabled)
    };
    if !action_gate(active, name)? {
        return Ok(false);
    }
    schedule_overlay_event(&app, gen, SnowStreamEvent::Action { action: name });
    Ok(true)
}

#[tauri::command]
pub fn set_snow_interactive(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Arc<SnowState>>,
    enabled: Option<bool>,
    hover_hit: Option<bool>,
) -> Result<SnowInteractiveStatus, String> {
    authorize(
        SnowCmd::SetInteractive,
        window.label(),
        enabled == Some(true),
    )?;
    let (gen, status, changed_interactive, changed_capture) = {
        let mut inner = lock(state.as_ref());
        let before_interactive = inner.watchdog.interactive;
        let before_capture = inner.watchdog.capture;
        let overlay = inner.active && inner.config.enabled && !inner.fs_hidden;
        if may_reset_interactive_deadline(window.label(), enabled == Some(true)) {
            if !overlay || inner.watchdog.fullscreen || inner.last_sample.fullscreen {
                inner.watchdog.release();
            } else {
                inner.watchdog.arm(Instant::now());
            }
        } else if enabled == Some(true) {
            inner.watchdog.release();
        }
        if enabled == Some(false) {
            inner.watchdog.release();
            inner.last_hover = false;
        }
        if let Some(hit) = hover_hit {
            if hit {
                inner.watchdog.note_hover(Instant::now());
            }
            inner.last_hover = hit;
        }
        if overlay {
            preempt_interaction(&mut inner, Instant::now());
        }
        let hover = inner.last_hover;
        inner.watchdog.reconcile_capture(overlay, hover);
        if inner.watchdog.fullscreen || inner.last_sample.fullscreen {
            inner.watchdog.capture = false;
        }
        (
            inner.generation,
            SnowInteractiveStatus {
                interactive_mode: inner.watchdog.interactive,
                capture_active: inner.watchdog.capture,
            },
            inner.watchdog.interactive != before_interactive,
            inner.watchdog.capture != before_capture,
        )
    };
    if changed_capture {
        schedule_native_sync(&app, gen);
    }
    if changed_interactive || changed_capture {
        schedule_state_notice(&app, gen, changed_interactive, true);
    }
    Ok(status)
}

#[tauri::command]
pub fn get_snow_environment(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Arc<SnowState>>,
) -> Result<SnowEnvironmentDto, String> {
    authorize(SnowCmd::GetEnvironment, window.label(), false)?;
    Ok(environment_snapshot(&app, state.as_ref()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::test::{get_ipc_response, mock_builder, MockRuntime, INVOKE_KEY};

    fn ipc(
        window: &tauri::WebviewWindow<MockRuntime>,
        command: &str,
        body: Value,
    ) -> Result<Value, Value> {
        get_ipc_response(
            window,
            tauri::webview::InvokeRequest {
                cmd: command.into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: if cfg!(target_os = "windows") {
                    "http://tauri.localhost"
                } else {
                    "tauri://localhost"
                }
                .parse()
                .unwrap(),
                body: body.into(),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.into(),
            },
        )
        .map(|response| response.deserialize().unwrap())
    }

    fn mock_window(
        app: &tauri::App<MockRuntime>,
        label: &str,
    ) -> tauri::WebviewWindow<MockRuntime> {
        WebviewWindowBuilder::new(app, label, WebviewUrl::default())
            .build()
            .unwrap()
    }

    #[test]
    fn snow_invoke_dispatch_rejects_every_non_allowlisted_application_command() {
        let downstream: fn(tauri::ipc::Invoke<MockRuntime>) -> bool =
            tauri::generate_handler![get_snow_config];
        let app = mock_builder()
            .manage(Arc::new(SnowState::from_config(SnowSceneConfig::default())))
            .invoke_handler(crate::restrict_snow_invokes(move |invoke| {
                if invoke.message.command() == "get_snow_config" {
                    return downstream(invoke);
                }
                invoke.resolver.resolve("delegated");
                true
            }))
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let rejected = [
            "save_vibe_card",
            "install_update",
            "get_obs_url",
            "read_clipboard_text",
            "sync_bridge_state",
            "set_bridge_privacy",
            "load_custom_pets_store",
            "future_application_command",
        ];
        let common = [
            "get_snow_environment",
            "set_snow_interactive",
            "subscribe_snow_stream",
        ];
        let panel_only = [
            "set_snow_enabled",
            "update_snow_config",
            "open_snow_panel",
            "close_snow_panel",
            "trigger_snow_action",
        ];
        for label in ["snow-overlay", "snow-panel", "main", "pet-menu"] {
            let window = mock_window(&app, label);
            for command in rejected.into_iter().chain(common).chain(panel_only) {
                let denied = (matches!(label, "snow-overlay" | "snow-panel")
                    && rejected.contains(&command))
                    || (label == "snow-overlay" && panel_only.contains(&command));
                let result = ipc(&window, command, json!({}));
                if denied {
                    assert_eq!(
                        result,
                        Err(json!(format!(
                            "permission denied: {label} cannot invoke {command}"
                        )))
                    );
                } else {
                    assert_eq!(result, Ok(json!("delegated")), "{label}: {command}");
                }
            }
            assert_eq!(
                ipc(&window, "get_snow_config", json!({})).unwrap()["enabled"],
                false
            );
        }
    }

    #[test]
    fn snow_config_defaults_are_disabled_silent_and_non_interactive() {
        let cfg = SnowSceneConfig::default();
        assert!(!cfg.enabled);
        assert!(!cfg.interactive_mode);
        assert!(!cfg.audio_enabled);
        assert_eq!(cfg.target_flakes, 340);
        assert!(cfg.avoid_fullscreen);
        assert_eq!(cfg.flake_size_scale, 1.0);
        assert_eq!(cfg.wind_bias, 0.0);
        assert_eq!(cfg.drift_depth, 24.0);
        assert!(cfg.snow_on_windows && cfg.snow_on_dock);
        assert!(cfg.garlands_enabled);
        assert_eq!(cfg.garland_preset, 0);
        assert_eq!(cfg.garland_twinkle, 0.45);
        assert!(cfg.christmas_trees_enabled);
        assert_eq!(cfg.christmas_tree_placement, 0);
        assert!(cfg.auto_clear);
        assert_eq!(cfg.plow_style, 0);
        assert_eq!(cfg.plow_speed_scale, 1.0);
        assert_eq!(cfg.reindeer_interval_sec, 600);
        assert!(cfg.santa_with_reindeer);
        assert!(cfg.snowballs_enabled);
        assert_eq!(cfg.audio_volume, 0.45);
        assert!(!cfg.save_battery);
        assert!(cfg.auto_battery_saver);
    }

    #[test]
    fn snow_config_sanitizes_and_clamps_out_of_range_and_nan_values() {
        let mut base = SnowSceneConfig::default();
        base.target_flakes = 100;
        let nan_patch = SnowSceneConfigPatch {
            target_flakes: Some(f64::NAN),
            flake_size_scale: Some(f64::INFINITY),
            wind_bias: Some(-4.0),
            drift_depth: Some(1.0),
            garland_preset: Some(9.0),
            garland_twinkle: Some(f64::NEG_INFINITY),
            christmas_tree_placement: Some(-1.0),
            plow_style: Some(99.0),
            plow_speed_scale: Some(0.1),
            reindeer_interval_sec: Some(1.0),
            audio_volume: Some(2.0),
            interactive_mode: Some(true),
            ..SnowSceneConfigPatch::default()
        };
        let cfg = apply_patch(&base, &nan_patch);
        assert_eq!(cfg.target_flakes, 340);
        assert_eq!(cfg.flake_size_scale, 1.0);
        assert_eq!(cfg.wind_bias, -1.0);
        assert_eq!(cfg.drift_depth, 10.0);
        assert_eq!(cfg.garland_preset, 3);
        assert_eq!(cfg.garland_twinkle, 0.45);
        assert_eq!(cfg.christmas_tree_placement, 0);
        assert_eq!(cfg.plow_style, 3);
        assert_eq!(cfg.plow_speed_scale, 0.5);
        assert_eq!(cfg.reindeer_interval_sec, 60);
        assert_eq!(cfg.audio_volume, 1.0);
        assert!(!cfg.interactive_mode);

        let high = SnowSceneConfigPatch {
            target_flakes: Some(5_000.0),
            flake_size_scale: Some(9.0),
            wind_bias: Some(2.0),
            drift_depth: Some(100.0),
            garland_twinkle: Some(2.0),
            christmas_tree_placement: Some(8.0),
            plow_speed_scale: Some(9.0),
            reindeer_interval_sec: Some(99_999.0),
            audio_volume: Some(-1.0),
            ..SnowSceneConfigPatch::default()
        };
        let cfg = apply_patch(&SnowSceneConfig::default(), &high);
        assert_eq!(cfg.target_flakes, 950);
        assert_eq!(cfg.flake_size_scale, 1.65);
        assert_eq!(cfg.wind_bias, 1.0);
        assert_eq!(cfg.drift_depth, 48.0);
        assert_eq!(cfg.garland_twinkle, 1.0);
        assert_eq!(cfg.christmas_tree_placement, 2);
        assert_eq!(cfg.plow_speed_scale, 2.2);
        assert_eq!(cfg.reindeer_interval_sec, 3600);
        assert_eq!(cfg.audio_volume, 0.0);
        assert!(!cfg.interactive_mode);
    }

    #[test]
    fn snow_config_safe_fs_roundtrip_0600_and_rejects_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("snow-scene.json");
        let mut cfg = SnowSceneConfig::default();
        cfg.enabled = true;
        cfg.target_flakes = 400;
        cfg.interactive_mode = true;
        save_config_at(&path, &cfg).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(raw.contains("\"targetFlakes\""));
        assert!(raw.contains("\"avoidFullscreen\""));
        assert!(!raw.contains("target_flakes"));
        assert!(raw.contains("\"interactiveMode\": false"));
        let loaded = load_config_at(&path);
        assert!(loaded.enabled);
        assert_eq!(loaded.target_flakes, 400);
        assert!(!loaded.interactive_mode);

        std::fs::write(&path, b"not json").unwrap();
        assert_eq!(load_config_at(&path).target_flakes, 340);
        assert!(!load_config_at(&path).enabled);
        std::fs::write(&path, b"[1,2,3]").unwrap();
        assert_eq!(load_config_at(&path).target_flakes, 340);
        std::fs::write(
            &path,
            br#"{"targetFlakes": 5, "interactiveMode": true, "windBias": 8}"#,
        )
        .unwrap();
        let loaded = load_config_at(&path);
        assert_eq!(loaded.target_flakes, 40);
        assert_eq!(loaded.wind_bias, 1.0);
        assert!(!loaded.interactive_mode);

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let real = dir.path().join("real.json");
            save_config_at(&real, &cfg).unwrap();
            let link = dir.path().join("link.json");
            symlink(&real, &link).unwrap();
            assert!(save_config_at(&link, &cfg).is_err());
            assert_eq!(load_config_at(&link).target_flakes, 340);
            assert_eq!(load_config_at(&real).target_flakes, 400);
            let outside = tempfile::tempdir().unwrap();
            let parent = dir.path().join("linked-parent");
            symlink(outside.path(), &parent).unwrap();
            assert!(save_config_at(&parent.join("snow-scene.json"), &cfg).is_err());
        }
    }

    #[test]
    fn snow_ipc_window_allowlists_and_action_allowlist_hold() {
        let writers = ["main", "pet-menu", "snow-panel"];
        let rejected = ["snow-overlay", "updater", "vibe-widget", "perm-guide"];
        for label in writers {
            assert!(
                authorize(SnowCmd::GetConfig, label, false).is_ok(),
                "{label}"
            );
            assert!(
                authorize(SnowCmd::SetEnabled, label, false).is_ok(),
                "{label}"
            );
            assert!(
                authorize(SnowCmd::UpdateConfig, label, false).is_ok(),
                "{label}"
            );
            assert!(
                authorize(SnowCmd::TriggerAction, label, false).is_ok(),
                "{label}"
            );
            assert!(
                authorize(SnowCmd::ClosePanel, label, false).is_ok(),
                "{label}"
            );
            assert!(
                authorize(SnowCmd::SetInteractive, label, true).is_ok(),
                "{label}"
            );
        }
        assert!(authorize(SnowCmd::GetConfig, "snow-overlay", false).is_ok());
        assert!(authorize(SnowCmd::OpenPanel, "main", false).is_ok());
        assert!(authorize(SnowCmd::OpenPanel, "pet-menu", false).is_ok());
        assert!(authorize(SnowCmd::OpenPanel, "snow-panel", false).is_ok());
        assert!(authorize(SnowCmd::GetEnvironment, "main", false).is_err());
        for label in ["snow-overlay", "snow-panel", "pet-menu"] {
            assert!(
                authorize(SnowCmd::GetEnvironment, label, false).is_ok(),
                "{label}"
            );
        }
        assert!(authorize(SnowCmd::SetInteractive, "snow-overlay", true).is_err());
        assert!(authorize(SnowCmd::SetInteractive, "snow-overlay", false).is_ok());
        for label in rejected {
            assert!(
                authorize(SnowCmd::SetEnabled, label, false).is_err(),
                "{label}"
            );
            assert!(
                authorize(SnowCmd::UpdateConfig, label, false).is_err(),
                "{label}"
            );
            assert!(
                authorize(SnowCmd::TriggerAction, label, false).is_err(),
                "{label}"
            );
            assert!(
                authorize(SnowCmd::OpenPanel, label, false).is_err(),
                "{label}"
            );
            assert!(
                authorize(SnowCmd::SetInteractive, label, true).is_err(),
                "{label}"
            );
        }
        for label in ["updater", "vibe-widget"] {
            assert!(
                authorize(SnowCmd::GetConfig, label, false).is_err(),
                "{label}"
            );
            assert!(
                authorize(SnowCmd::GetEnvironment, label, false).is_err(),
                "{label}"
            );
            assert!(
                authorize(SnowCmd::ClosePanel, label, false).is_err(),
                "{label}"
            );
            assert!(
                authorize(SnowCmd::SetInteractive, label, false).is_err(),
                "{label}"
            );
        }
        for action in [
            "plow_now",
            "reindeer_now",
            "shake_trees",
            "build_snowman",
            "snow_burst",
            "shake_off",
            "clear_snow",
        ] {
            assert_eq!(canonical_action(action), Some(action));
            assert_eq!(action_gate(false, action).unwrap(), false);
            assert_eq!(action_gate(true, action).unwrap(), true);
        }
        assert!(action_gate(true, "PLOW_NOW").is_err());
        assert!(action_gate(true, "nope").is_err());
        assert!(canonical_action("").is_none());
    }

    #[test]
    fn snow_surface_capping_and_coordinate_normalization_hidpi() {
        let windows: Vec<_> = (0..30)
            .map(|id| SnowWindowDto {
                id,
                x: 1.0,
                y: 2.0,
                w: 80.0,
                h: 40.0,
            })
            .collect();
        let occluders: Vec<_> = (0..60)
            .map(|z| SnowOccluderDto {
                z_order: z,
                x: 0.0,
                y: 0.0,
                w: 10.0,
                h: 10.0,
            })
            .collect();
        let (windows, occluders) = cap_surfaces(windows, occluders);
        assert_eq!(windows.len(), 24);
        assert_eq!(occluders.len(), 48);
        assert_eq!(windows[0].id, 0);
        assert_eq!(windows[23].id, 23);
        assert_eq!(occluders[0].z_order, 0);
        assert_eq!(occluders[47].z_order, 47);

        assert_eq!(macos_local(1612.0, 80.0, 1512.0, 0.0), (100.0, 80.0));
        assert_eq!(macos_local(100.0, 40.0, 0.0, 0.0), (100.0, 40.0));
        assert_eq!(
            windows_local(2045.0, 50.0, 1920.0, 0.0, 1.25),
            (100.0, 40.0)
        );
        assert_eq!(
            windows_local(-1770.0, 75.0, -1920.0, 0.0, 1.5),
            (100.0, 50.0)
        );
        assert_eq!(
            windows_local(4040.0, 100.0, 3840.0, 0.0, 2.0),
            (100.0, 50.0)
        );
        let (x, y) = windows_local(10.0, 20.0, 0.0, 0.0, f64::NAN);
        assert!(x.is_finite() && y.is_finite());
        assert_eq!((x, y), (10.0, 20.0));
    }

    #[test]
    fn snow_interactive_watchdog_auto_releases_on_timeout_esc_and_fullscreen() {
        let start = Instant::now();
        let mut watchdog = InteractiveWatchdog::default();
        watchdog.arm(start);
        watchdog.capture = true;
        assert!(!watchdog.on_hard_limit(start + Duration::from_millis(14_999)));
        assert!(watchdog.interactive && watchdog.capture);
        assert_eq!(watchdog.armed_at, Some(start));
        watchdog.note_hover(start + Duration::from_millis(14_000));
        assert_eq!(watchdog.armed_at, Some(start));
        assert!(watchdog.on_hard_limit(start + Duration::from_millis(15_000)));
        assert!(!watchdog.interactive && !watchdog.capture);
        assert!(watchdog.armed_at.is_none());

        watchdog.arm(start);
        watchdog.capture = true;
        watchdog.note_hover(start + Duration::from_secs(14));
        assert_eq!(watchdog.armed_at, Some(start));
        assert!(watchdog.on_hard_limit(start + Duration::from_secs(15)));
        assert!(!watchdog.interactive && !watchdog.capture);

        watchdog.arm(start);
        watchdog.capture = true;
        watchdog.on_esc();
        assert!(!watchdog.interactive && !watchdog.capture);
        assert!(watchdog.armed_at.is_none());

        watchdog.arm(start);
        watchdog.capture = true;
        watchdog.on_fullscreen();
        assert!(watchdog.fullscreen);
        assert!(!watchdog.interactive && !watchdog.capture);
        assert!(watchdog.armed_at.is_none());

        watchdog.fullscreen = false;
        watchdog.arm(start);
        watchdog.capture = true;
        watchdog.on_blur();
        assert!(!watchdog.interactive);
        assert!(!watchdog.capture);
        assert!(watchdog.armed_at.is_none());
        watchdog.note_hover(start);
        watchdog.reconcile_capture(true, true);
        assert!(!watchdog.capture);
        assert!(!may_reset_interactive_deadline("snow-overlay", true));
        assert!(may_reset_interactive_deadline("main", true));
        assert!(may_reset_interactive_deadline("pet-menu", true));
        assert!(may_reset_interactive_deadline("snow-panel", true));
        assert!(!may_reset_interactive_deadline("main", false));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn snow_mac_source_contains_zero_tcc_prohibited_apis() {
        let src = include_str!("snow_platform_mac.rs");
        for banned in [
            "kCGWindowName",
            "kCGWindowSharingState",
            "AXUIElement",
            "AXIsProcessTrusted",
            "CGWindowListCreateImage",
            "CGRequestScreenCaptureAccess",
        ] {
            assert!(!src.contains(banned), "{banned}");
        }
        assert!(src.contains("kCGWindowOwnerName"));
        assert!(src.contains("CoreDockGetRect"));
        let responds = src.find("respondsToSelector:").expect("respondsToSelector");
        let low_power = src
            .find("isLowPowerModeEnabled")
            .expect("isLowPowerModeEnabled");
        assert!(responds < low_power);
    }

    #[test]
    fn snow_acl_denies_event_any_and_channels_bind_to_the_invoking_webview() {
        use tauri::{ipc::Origin, utils::acl::capability::Capability, EventTarget};

        for (label, contents, permissions) in [
            (
                "snow-overlay",
                include_str!("../capabilities/snow-overlay.json"),
                json!([]),
            ),
            (
                "snow-panel",
                include_str!("../capabilities/snow-panel.json"),
                json!(["core:window:allow-start-dragging"]),
            ),
        ] {
            let capability: Capability = serde_json::from_str(contents).unwrap();
            assert_eq!(capability.identifier, label);
            assert_eq!(capability.windows, [label]);
            assert_eq!(
                serde_json::to_value(capability).unwrap()["permissions"],
                permissions
            );
        }
        let mut context = tauri::generate_context!(test = true);
        let acl = context.runtime_authority_mut();
        for label in ["snow-overlay", "snow-panel"] {
            for command in [
                "plugin:event|listen",
                "plugin:event|unlisten",
                "plugin:event|emit",
                "plugin:event|emit_to",
                "plugin:window|close",
                "plugin:window|hide",
                "plugin:window|set_position",
            ] {
                assert!(acl
                    .resolve_access(command, label, label, &Origin::Local)
                    .is_none());
            }
            assert_eq!(
                acl.resolve_access("plugin:window|start_dragging", label, label, &Origin::Local)
                    .is_some(),
                label == "snow-panel"
            );
        }
        assert!(acl
            .resolve_access("plugin:event|listen", "main", "main", &Origin::Local)
            .is_some());

        let state = Arc::new(SnowState::from_config(SnowSceneConfig {
            enabled: true,
            ..Default::default()
        }));
        lock(&state).active = true;
        let delivered = Arc::new(Mutex::new(Vec::<(String, u32, Value)>::new()));
        let recorded = Arc::clone(&delivered);
        let app = mock_builder()
            .manage(Arc::clone(&state))
            .channel_interceptor(move |webview, callback, _, body| {
                recorded.lock().unwrap().push((
                    webview.label().to_string(),
                    callback.0,
                    body.clone().deserialize().unwrap(),
                ));
                true
            })
            .invoke_handler(crate::restrict_snow_invokes(tauri::generate_handler![
                subscribe_snow_stream
            ]))
            .build(context)
            .unwrap();
        for (label, callback) in [("snow-overlay", 10), ("snow-panel", 20)] {
            let window = mock_window(&app, label);
            let denied = ipc(
                &window,
                "plugin:event|listen",
                json!({"target": EventTarget::Any, "event": "pet-input", "handler": 4}),
            )
            .unwrap_err();
            assert!(denied.as_str().unwrap().contains("not allowed"), "{denied}");
            for id in [callback - 1, callback] {
                assert_eq!(
                    ipc(
                        &window,
                        "subscribe_snow_stream",
                        json!({"channel": format!("__CHANNEL__:{id}")})
                    ),
                    Ok(Value::Null)
                );
            }
        }
        for label in ["vibe-widget", "unknown"] {
            let window = mock_window(&app, label);
            assert_eq!(
                ipc(
                    &window,
                    "subscribe_snow_stream",
                    json!({"channel": "__CHANNEL__:30"})
                ),
                Err(json!(format!("unauthorized snow stream caller: {label}")))
            );
        }

        let streams = lock(&state).streams.clone();
        streams.send(SnowStreamEvent::Surfaces(SnowSurfacesEvent {
            ts_ms: 1,
            screen_w: 800.0,
            screen_h: 600.0,
            scale_factor: 2.0,
            work_area_top: 24.0,
            space_switched: false,
            dock: None,
            windows: Vec::new(),
            occluders: Vec::new(),
        }));
        streams.send(SnowStreamEvent::Pointer(SnowPointerEvent {
            x: 1.0,
            y: 2.0,
            inside: true,
            ts_ms: 3,
        }));
        streams.send(SnowStreamEvent::Action { action: "plow_now" });
        streams.send(SnowStreamEvent::ConfigChanged(snapshot(&state)));
        let env = {
            let inner = lock(&state);
            env_event(&inner, &inner.last_sample)
        };
        streams.send(SnowStreamEvent::EnvChanged(env));
        let events = delivered.lock().unwrap();
        for (label, callback, expected) in [
            (
                "snow-overlay",
                10,
                &[
                    "surfaces",
                    "pointer",
                    "action",
                    "configChanged",
                    "envChanged",
                ][..],
            ),
            ("snow-panel", 20, &["configChanged", "envChanged"][..]),
        ] {
            let kinds: Vec<_> = events
                .iter()
                .filter(|(target, _, _)| target == label)
                .map(|(_, id, event)| {
                    assert_eq!(*id, callback);
                    event["type"].as_str().unwrap()
                })
                .collect();
            assert_eq!(kinds, expected);
        }
        assert_eq!(events.len(), 7);
        assert_eq!(events[0].2["payload"]["scaleFactor"], 2.0);
        assert_eq!(
            events[1].2,
            json!({"type": "pointer", "payload": {
                "x": 1.0, "y": 2.0, "inside": true, "tsMs": 3
            }})
        );
        assert_eq!(
            events[2].2,
            json!({"type": "action", "payload": {"action": "plow_now"}})
        );
        drop(events);
        drop(streams);

        let gen = lock(&state).generation;
        end_overlay(
            app.handle(),
            &state,
            &mut lifecycle_lock(&state),
            gen,
            EndReason::Disabled,
        )
        .unwrap();
        let overlay = app.get_webview_window("snow-overlay").unwrap();
        let panel = app.get_webview_window("snow-panel").unwrap();
        let subscription = json!({"channel": "__CHANNEL__:40"});
        assert_eq!(
            ipc(&overlay, "subscribe_snow_stream", subscription.clone()),
            Err(json!("unauthorized snow stream caller: snow-overlay"))
        );
        assert_eq!(
            ipc(&panel, "subscribe_snow_stream", subscription),
            Ok(Value::Null)
        );
    }

    #[test]
    fn fullscreen_hide_and_failed_passthrough_block_show() {
        let mut inner = Inner::new(SnowSceneConfig {
            enabled: true,
            ..Default::default()
        });
        inner.generation = 7;
        inner.active = true;
        inner.watchdog.capture = true;
        assert!(inner.session_live(7));
        assert!(!inner.session_live(6));
        assert_eq!(native_state(&inner, 6), None);
        assert_eq!(
            apply_native_state(
                native_state(&inner, 7).unwrap(),
                false,
                |ignore| {
                    assert!(ignore);
                    Err("native readback failed".into())
                },
                || panic!("show must not run"),
                || panic!("already hidden"),
            ),
            Err("native readback failed".into())
        );
        let calls = std::cell::RefCell::new(Vec::new());
        apply_native_state(
            native_state(&inner, 7).unwrap(),
            false,
            |ignore| {
                calls
                    .borrow_mut()
                    .push(if ignore { "verify" } else { "capture" });
                Ok(())
            },
            || {
                calls.borrow_mut().push("show/raise");
                Ok(())
            },
            || panic!("may present"),
        )
        .unwrap();
        assert_eq!(*calls.borrow(), ["verify", "show/raise", "capture"]);

        for (enabled, fs_hidden) in [(false, false), (true, true)] {
            inner.config.enabled = enabled;
            inner.fs_hidden = fs_hidden;
            let mut hidden = false;
            apply_native_state(
                native_state(&inner, 7).unwrap(),
                true,
                |ignore| {
                    assert!(ignore);
                    Ok(())
                },
                || panic!("must not show or raise"),
                || {
                    hidden = true;
                    Ok(())
                },
            )
            .unwrap();
            assert!(hidden);
        }
    }

    #[test]
    fn queued_native_capture_rereads_state_after_escape_blur_or_hard_limit() {
        for release in [
            ReleaseKind::Escape,
            ReleaseKind::Blur,
            ReleaseKind::Deadline,
        ] {
            let state = SnowState::from_config(SnowSceneConfig {
                enabled: true,
                ..Default::default()
            });
            let now = Instant::now();
            {
                let mut inner = lock(&state);
                inner.generation = 7;
                inner.active = true;
                inner.watchdog.arm(now);
                inner.watchdog.reconcile_capture(true, true);
                assert!(!native_state(&inner, 7).unwrap().ignore);
            }
            let run_queued_request = || native_state(&lock(&state), 7);
            assert!(release_interactive(
                &mut lock(&state),
                release,
                now + INTERACTIVE_HARD_LIMIT
            ));
            assert!(run_queued_request().unwrap().ignore);
            lock(&state).generation += 1;
            assert_eq!(run_queued_request(), None);
        }
    }

    #[test]
    fn stale_failure_and_destroyed_cannot_retire_a_new_generation() {
        let app = tauri::test::mock_app();
        let state = SnowState::from_config(SnowSceneConfig {
            enabled: true,
            ..Default::default()
        });
        {
            let mut inner = lock(&state);
            inner.generation = 9;
            inner.active = true;
            inner.watchdog.arm(Instant::now());
            inner.watchdog.reconcile_capture(true, true);
            inner.streams.overlay = Some(Channel::new(|_| Ok(())));
            inner.streams.panel = Some(Channel::new(|_| Ok(())));
        }
        let mut life = lifecycle_lock(&state);
        for reason in [EndReason::Failed, EndReason::Destroyed] {
            end_overlay(app.handle(), &state, &mut life, 7, reason).unwrap();
            let inner = lock(&state);
            assert!(inner.session_live(9));
            assert!(inner.watchdog.capture);
            assert!(inner.streams.overlay.is_some() && inner.streams.panel.is_some());
        }
        end_overlay(app.handle(), &state, &mut life, 9, EndReason::Disabled).unwrap();
        let inner = lock(&state);
        assert!(!inner.config.enabled && !inner.active && !inner.watchdog.capture);
        assert!(!inner.session_live(9));
        assert!(inner.streams.overlay.is_none() && inner.streams.panel.is_none());
    }

    #[test]
    fn overlay_retirement_waits_for_native_destruction_and_for_old_workers() {
        let (destroyed_tx, destroyed) = watch::channel(false);
        let (finish_tx, finish_rx) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || finish_rx.recv().unwrap());
        let retired = retirement_barrier(Some(destroyed), [Some(worker), None]);
        assert!(!*retired.borrow());
        destroyed_tx.send_replace(true);
        assert!(!*retired.borrow());
        finish_tx.send(()).unwrap();
        tauri::async_runtime::block_on(async {
            tokio::time::timeout(Duration::from_secs(2), wait_retired(retired))
                .await
                .unwrap()
                .unwrap();
        });
    }

    #[test]
    fn failed_overlay_destroy_without_event_retries_before_reusing_label() {
        use std::cell::Cell;

        const DESTROY_ERR: &str = "failed to enqueue destroy";
        struct MockOverlay<'a> {
            registered: &'a Cell<bool>,
            passthrough: Cell<bool>,
            visible: Cell<bool>,
            failures_left: Cell<usize>,
            destroy_calls: Cell<usize>,
        }

        impl OverlayWindow for &MockOverlay<'_> {
            fn is_registered(&self) -> bool {
                self.registered.get()
            }

            fn force_passthrough(&self) {
                self.passthrough.set(true);
            }

            fn hide(&self) {
                self.visible.set(false);
            }

            fn destroy(&self) -> Result<(), String> {
                self.destroy_calls.set(self.destroy_calls.get() + 1);
                let left = self.failures_left.get();
                if left != 0 {
                    self.failures_left.set(left - 1);
                    return Err(DESTROY_ERR.into());
                }
                Ok(())
            }
        }

        let registered = Cell::new(true);
        let new_window = |failures| MockOverlay {
            registered: &registered,
            passthrough: Cell::new(false),
            visible: Cell::new(true),
            failures_left: Cell::new(failures),
            destroy_calls: Cell::new(0),
        };
        let old = new_window(3);
        let replacement = new_window(1);
        let (did_destroy, destroyed) = watch::channel(false);
        let (replacement_destroyed, replacement_watch) = watch::channel(false);
        let instance = |window, created_generation, destroyed| OverlayInstance {
            window,
            created_generation,
            destroyed,
            placed: None,
            poll: None,
            guard: None,
        };
        let mut life = Lifecycle {
            overlay: Some(instance(&old, 7, destroyed)),
            retiring: None,
        };
        let state = SnowState::from_config(SnowSceneConfig {
            enabled: true,
            ..Default::default()
        });
        {
            let mut inner = lock(&state);
            inner.generation = 7;
            inner.active = true;
        }
        let app = tauri::test::mock_app();
        let dir = tempfile::tempdir().unwrap();
        let config = dir.path().join("snow-scene.json");
        let commit = |life: &mut Lifecycle<_>, enabled| {
            commit_lifecycle(
                app.handle(),
                &state,
                life,
                &|current| SnowSceneConfig {
                    enabled,
                    ..current.clone()
                },
                |next| save_config_at(&config, next),
                |life, gen| {
                    assert!(life.overlay.is_none() && !registered.replace(true));
                    life.overlay = Some(instance(&replacement, gen, replacement_watch.clone()));
                    lock(&state).active = true;
                    Ok(())
                },
                |_, _| panic!("no live overlay to sync"),
            )
        };

        for (attempt, enabled) in [(1, false), (2, false), (3, true)] {
            assert!(matches!(
                commit(&mut life, enabled),
                ConfigCommit::Done(Err(err), None) if err == DESTROY_ERR
            ));
            assert!(life.retiring.is_none() && !*did_destroy.borrow());
            assert_eq!(life.overlay.as_ref().unwrap().created_generation, 7);
            assert!(registered.get() && old.passthrough.get() && !old.visible.get());
            assert_eq!(old.destroy_calls.get(), attempt);
            assert!(!snapshot(&state).enabled);
        }

        let ConfigCommit::Wait(retired) = commit(&mut life, true) else {
            panic!("successful destroy must wait for its Destroyed event");
        };
        assert!(life.overlay.is_none() && registered.get() && !*retired.borrow());
        assert!(matches!(commit(&mut life, true), ConfigCommit::Wait(_)));
        assert_eq!(old.destroy_calls.get(), 4);

        let wait = |retired| {
            tauri::async_runtime::block_on(async {
                tokio::time::timeout(Duration::from_secs(2), wait_retired(retired))
                    .await
                    .unwrap()
                    .unwrap();
            });
        };
        registered.set(false);
        end_overlay(app.handle(), &state, &mut life, 7, EndReason::Destroyed).unwrap();
        did_destroy.send_replace(true);
        wait(retired);
        assert!(
            matches!(commit(&mut life, true), ConfigCommit::Done(Ok(cfg), None) if cfg.enabled)
        );
        let new_gen = life.overlay.as_ref().unwrap().created_generation;
        assert_ne!(new_gen, 7);
        end_overlay(app.handle(), &state, &mut life, 7, EndReason::Destroyed).unwrap();
        assert!(registered.get() && lock(&state).session_live(new_gen));

        // A native Destroyed after a failed enqueue also cleans up the retained instance.
        assert!(matches!(
            commit(&mut life, false),
            ConfigCommit::Done(Err(_), None)
        ));
        registered.set(false);
        end_overlay(
            app.handle(),
            &state,
            &mut life,
            new_gen,
            EndReason::Destroyed,
        )
        .unwrap();
        replacement_destroyed.send_replace(true);
        assert!(life.overlay.is_none());
        wait(life.retiring.take().unwrap());
    }

    #[test]
    fn escape_preempts_sampling_and_atomic_flag_is_taken_once() {
        SNOW_ESC_PRESSED.store(false, Ordering::SeqCst);
        assert!(!take_escape());
        note_escape_pressed();
        assert!(SNOW_ESC_PRESSED.load(Ordering::SeqCst));
        assert!(take_escape());
        assert!(!SNOW_ESC_PRESSED.load(Ordering::SeqCst));
        let state = SnowState::from_config(SnowSceneConfig::default());
        let now = Instant::now();
        let mut inner = lock(&state);
        inner.watchdog.arm(now);
        assert!(!preempt_interaction(
            &mut inner,
            now + Duration::from_millis(14_999)
        ));
        note_escape_pressed();
        assert!(preempt_interaction(&mut inner, now));
        assert!(!inner.watchdog.interactive);
        inner.watchdog.arm(now);
        assert!(preempt_interaction(
            &mut inner,
            now + Duration::from_millis(15_000)
        ));
    }

    #[test]
    fn scan_budget_stops_inside_the_loop_and_fixed_buffer_does_not_grow() {
        let mut budget = ScanBudget::default();
        let mut windows = Vec::new();
        let mut occluders = Vec::new();
        for i in 0..20_000 {
            if budget.should_stop() || !budget.begin_item() {
                break;
            }
            if i % 3 == 0 {
                if budget.accept_window() {
                    windows.push(i);
                }
            } else if budget.accept_occluder() {
                occluders.push(i);
            }
        }
        assert_eq!(windows.len(), MAX_WINDOWS);
        assert_eq!(occluders.len(), MAX_OCCLUDERS);
        assert!(budget.scanned <= MAX_SCANNED_WINDOWS);
        assert!(budget.scanned < 20_000);
        assert!(budget.should_stop());

        let mut scanned_only = ScanBudget::default();
        let mut seen = 0usize;
        for _ in 0..20_000 {
            if scanned_only.should_stop() || !scanned_only.begin_item() {
                break;
            }
            seen += 1;
        }
        assert_eq!(seen, MAX_SCANNED_WINDOWS);
        assert_eq!(scanned_only.scanned, MAX_SCANNED_WINDOWS);
        assert!(!scanned_only.begin_item());

        let cap = 8usize;
        let mut len = 0usize;
        let mut writes = 0usize;
        for _ in 0..100 {
            if !fixed_buf_can_write(len, cap) {
                break;
            }
            writes += 1;
            len += 1;
        }
        assert_eq!(writes, cap);
        assert_eq!(len, cap);
        assert!(!fixed_buf_can_write(len, cap));
    }

    #[test]
    fn windows_budget_keeps_partial_surfaces_and_children_share_the_top_level_limit() {
        let mut scan = WindowsScan::new();
        let window_capacity = scan.windows.capacity();
        let occluder_capacity = scan.occluders.capacity();
        let rect = (5.0, 10.0, 80.0, 40.0);
        assert!(scan.begin_item()); // One top-level window with a sampled surface.
        scan.record(1, rect, false);
        assert!(scan.begin_item()); // One top-level occluder.
        scan.record(2, rect, true);
        assert!(scan.begin_item()); // A third top-level window that needs a child probe.
        let mut children = 0;
        while scan.begin_item() {
            children += 1;
            if !scan.continue_listing() {
                break;
            }
        }
        assert_eq!(children, MAX_SCANNED_WINDOWS - 3);
        assert!(scan.stopped_by_budget);
        assert!(!scan.begin_item()); // No budget for the next top-level callback.
        assert_eq!(scan.windows.capacity(), window_capacity);
        assert_eq!(scan.occluders.capacity(), occluder_capacity);

        let mut fullscreen_checks = 0;
        let sample = scan.finish(false, || {
            fullscreen_checks += 1;
            true
        });
        assert_eq!(fullscreen_checks, 1);
        assert!(sample.fullscreen);
        assert_eq!(sample.windows.len(), 1);
        assert_eq!(sample.windows[0].id, 1);
        assert_eq!(sample.occluders.len(), 1);
    }

    #[test]
    fn windows_fullscreen_probe_runs_even_on_native_failure_or_a_caught_panic() {
        for (listed, callback_failed, surface_count) in
            [(true, false, 1), (false, false, 0), (false, true, 0)]
        {
            let mut scan = WindowsScan::new();
            assert!(scan.begin_item());
            scan.record(1, (0.0, 0.0, 80.0, 40.0), false);
            if callback_failed {
                scan.fail_callback();
                assert!(!scan.continue_listing());
            }
            let mut fullscreen_checks = 0;
            let sample = scan.finish(listed, || {
                fullscreen_checks += 1;
                true
            });
            assert_eq!(fullscreen_checks, 1);
            assert!(sample.fullscreen);
            assert_eq!(sample.windows.len(), surface_count);
        }
    }

    #[test]
    fn windows_enum_callbacks_catch_unwind_and_use_preallocated_storage() {
        let src = include_str!("snow_platform_win.rs");
        for callback in ["collect_window", "probe_child"] {
            let (_, tail) = src
                .split_once(&format!("extern \"system\" fn {callback}"))
                .unwrap();
            let (body, _) = tail.split_once("\n}").unwrap();
            assert!(body.contains("catch_unwind(AssertUnwindSafe("));
            assert!(body.contains("BOOL(0)"));
            assert!(body.contains(".scan.begin_item()"));
            assert!(!body.contains(".push(") && !body.contains("Vec::"));
        }
        assert!(src.contains("SWP_NOZORDER | SWP_FRAMECHANGED"));
        assert!(src.contains("ShowWindow(hwnd, SW_SHOWNOACTIVATE)"));
        let mac = include_str!("snow_platform_mac.rs");
        assert!(mac.contains("pthread_main_np"));
        assert!(mac.contains("orderFrontRegardless"));
    }
}
