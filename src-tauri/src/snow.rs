// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 冬日飘雪后端：配置持久化、覆盖层生命周期、定向事件与防锁死看门狗。
//! 冷启动只读配置，不创建 WebView、不拉起轮询线程。

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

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

static SNOW_OVERLAY_ACTIVE: AtomicBool = AtomicBool::new(false);
static SNOW_INTERACTIVE: AtomicBool = AtomicBool::new(false);
static SNOW_CAPTURE: AtomicBool = AtomicBool::new(false);
static SNOW_ESC_PRESSED: AtomicBool = AtomicBool::new(false);
static INTERACTIVE_ARMED_AT_MS: AtomicU64 = AtomicU64::new(u64::MAX);
static OVERLAY_OWNER: AtomicU64 = AtomicU64::new(0);
static GUARD_THREAD: Mutex<Option<std::thread::Thread>> = Mutex::new(None);
static LIFECYCLE: Mutex<()> = Mutex::new(());
static SAVE_BATTERY: AtomicBool = AtomicBool::new(false);
static POLL_GEN: AtomicU64 = AtomicU64::new(0);
static OVERLAY_BUILDING: AtomicBool = AtomicBool::new(false);
static PANEL_BUILDING: AtomicBool = AtomicBool::new(false);
static LAST_POINTER_MS: AtomicU64 = AtomicU64::new(0);
static LAST_PX_BITS: AtomicU64 = AtomicU64::new(0);
static LAST_PY_BITS: AtomicU64 = AtomicU64::new(0);
static POINTER_INSIDE: AtomicBool = AtomicBool::new(false);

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
struct SnowPointerEvent {
    x: f64,
    y: f64,
    inside: bool,
    ts_ms: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SnowSurfacesEvent {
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
struct SnowEnvEvent {
    fullscreen_active: bool,
    battery_saver_active: bool,
    effective_save_battery: bool,
    interactive_mode: bool,
    capture_active: bool,
    platform: String,
    surface_count: usize,
    dock_detected: bool,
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
}

impl Inner {
    fn new(mut config: SnowSceneConfig) -> Self {
        config.interactive_mode = false;
        Self {
            config,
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
        }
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
    hide: bool,
    show: bool,
    chrome_ignore: Option<bool>,
    raise: bool,
}

struct FlagGuard(&'static AtomicBool);

impl Drop for FlagGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

pub struct SnowState {
    inner: Mutex<Inner>,
}

impl SnowState {
    pub fn new() -> Self {
        let config = config_path()
            .map(|path| load_config_at(&path))
            .unwrap_or_default();
        Self {
            inner: Mutex::new(Inner::new(config)),
        }
    }
}

fn lock(state: &SnowState) -> MutexGuard<'_, Inner> {
    state.inner.lock().unwrap_or_else(|err| err.into_inner())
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

fn sync_flags(inner: &Inner) {
    SNOW_INTERACTIVE.store(inner.watchdog.interactive, Ordering::SeqCst);
    SNOW_CAPTURE.store(inner.watchdog.capture, Ordering::SeqCst);
    sync_deadline(&inner.watchdog);
}

fn lifecycle_lock() -> MutexGuard<'static, ()> {
    LIFECYCLE.lock().unwrap_or_else(|err| err.into_inner())
}

fn mono_origin() -> &'static Instant {
    static ORIGIN: OnceLock<Instant> = OnceLock::new();
    ORIGIN.get_or_init(Instant::now)
}

fn mono_ms() -> u64 {
    mono_origin().elapsed().as_millis() as u64
}

fn sync_deadline(watchdog: &InteractiveWatchdog) {
    match watchdog.armed_at {
        Some(start) => {
            let ms = start.saturating_duration_since(*mono_origin()).as_millis() as u64;
            INTERACTIVE_ARMED_AT_MS.store(ms, Ordering::SeqCst);
        }
        None => INTERACTIVE_ARMED_AT_MS.store(u64::MAX, Ordering::SeqCst),
    }
}

fn deadline_expired() -> bool {
    hard_limit_expired(INTERACTIVE_ARMED_AT_MS.load(Ordering::SeqCst), mono_ms())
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

pub(crate) fn hard_limit_expired(armed_at_ms: u64, now_ms: u64) -> bool {
    armed_at_ms != u64::MAX && now_ms.saturating_sub(armed_at_ms) >= INTERACTIVE_TIMEOUT_MS
}

pub(crate) fn present_allowed(
    enabled: bool,
    fs_hidden: bool,
    generation: u64,
    my_gen: u64,
) -> bool {
    enabled && !fs_hidden && generation == my_gen
}

pub(crate) fn session_generation_ok(enabled: bool, generation: u64, my_gen: u64) -> bool {
    enabled && generation == my_gen
}

pub(crate) fn may_show_overlay(
    passthrough_ok: bool,
    enabled: bool,
    fs_hidden: bool,
    generation: u64,
    my_gen: u64,
) -> bool {
    passthrough_ok && present_allowed(enabled, fs_hidden, generation, my_gen)
}

pub(crate) fn may_reset_interactive_deadline(label: &str, enabling: bool) -> bool {
    enabling && matches!(label, "main" | "pet-menu" | "snow-panel")
}

pub(crate) fn preempt_reason(escape_pending: bool, hard_expired: bool) -> Option<&'static str> {
    if escape_pending {
        Some("esc")
    } else if hard_expired {
        Some("hard-limit")
    } else {
        None
    }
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
        SnowCmd::OpenPanel => matches!(label, "main" | "pet-menu"),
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

fn present_is_blocked(app: &AppHandle, gen: u64) -> bool {
    let Some(state) = app.try_state::<Arc<SnowState>>() else {
        return true;
    };
    let _life = lifecycle_lock();
    let inner = lock(state.as_ref());
    !present_allowed(
        inner.config.enabled,
        inner.fs_hidden,
        POLL_GEN.load(Ordering::SeqCst),
        gen,
    )
}

fn schedule_chrome(app: &AppHandle, ignore: bool) {
    let gen = POLL_GEN.load(Ordering::SeqCst);
    let blocked = present_is_blocked(app, gen);
    let app = app.clone();
    let _ = app.clone().run_on_main_thread(move || {
        let present = if blocked {
            false
        } else {
            !present_is_blocked(&app, gen)
        };
        apply_native(&app, ignore, present);
    });
}

#[cfg(target_os = "macos")]
fn apply_native(app: &AppHandle, ignore: bool, present: bool) {
    let Some(overlay) = app.get_webview_window("snow-overlay") else {
        return;
    };
    let _ = overlay.set_ignore_cursor_events(ignore);
    let Ok(ns) = overlay.ns_window() else {
        return;
    };
    let _ = crate::snow_platform_mac::configure_overlay(ns, ignore, present);
    if !present {
        return;
    }
    let number = crate::snow_platform_mac::window_number(ns);
    for label in ["main", "pet-menu", "snow-panel"] {
        if let Some(win) = app.get_webview_window(label) {
            if let Ok(other) = win.ns_window() {
                crate::snow_platform_mac::order_above(other, number);
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn apply_native(app: &AppHandle, ignore: bool, present: bool) {
    let Some(overlay) = app.get_webview_window("snow-overlay") else {
        return;
    };
    let _ = overlay.set_ignore_cursor_events(ignore);
    let Ok(hwnd) = overlay.hwnd() else {
        return;
    };
    let _ = crate::snow_platform_win::configure_overlay(hwnd.0 as usize, ignore, present);
    if !present {
        return;
    }
    for label in ["main", "pet-menu", "snow-panel"] {
        if let Some(win) = app.get_webview_window(label) {
            if let Ok(other) = win.hwnd() {
                crate::snow_platform_win::raise_topmost(other.0 as usize);
            }
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn apply_native(app: &AppHandle, ignore: bool, present: bool) {
    let _ = present;
    if let Some(overlay) = app.get_webview_window("snow-overlay") {
        let _ = overlay.set_ignore_cursor_events(ignore);
    }
}

fn place_overlay(win: &tauri::WebviewWindow, host: &BoundDisplay) {
    let _ = win.set_position(tauri::PhysicalPosition::new(
        host.phys_x.round() as i32,
        host.phys_y.round() as i32,
    ));
    let _ = win.set_size(tauri::PhysicalSize::new(
        host.phys_w.round().max(1.0) as u32,
        host.phys_h.round().max(1.0) as u32,
    ));
}

fn session_live(state: &SnowState, gen: u64) -> bool {
    session_generation_ok(
        lock(state).config.enabled,
        POLL_GEN.load(Ordering::SeqCst),
        gen,
    ) && SNOW_OVERLAY_ACTIVE.load(Ordering::SeqCst)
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

enum ReleaseKind {
    Escape,
    Blur,
    Deadline,
}

fn force_release_interactive(app: &AppHandle, state: &SnowState, kind: ReleaseKind) {
    let changed = {
        let mut inner = lock(state);
        let before = inner.watchdog.interactive || inner.watchdog.capture;
        if !before && inner.watchdog.armed_at.is_none() {
            return;
        }
        match kind {
            ReleaseKind::Escape => inner.watchdog.on_esc(),
            ReleaseKind::Blur => inner.watchdog.on_blur(),
            ReleaseKind::Deadline => {
                if !inner.watchdog.on_hard_limit(Instant::now()) {
                    return;
                }
            }
        }
        inner.last_hover = false;
        inner.config.interactive_mode = false;
        sync_flags(&inner);
        before
    };
    schedule_chrome(app, true);
    if changed {
        emit_config(app, state);
        emit_env(app, state);
    }
}

fn guard_loop(app: AppHandle, state: Arc<SnowState>, gen: u64) {
    let mut seen_pid = 0u32;
    while session_live(&state, gen) {
        std::thread::park_timeout(Duration::from_millis(20));
        if !session_live(&state, gen) {
            break;
        }
        if let Some(reason) = preempt_reason(take_escape(), deadline_expired()) {
            let kind = if reason == "esc" {
                ReleaseKind::Escape
            } else {
                ReleaseKind::Deadline
            };
            force_release_interactive(&app, &state, kind);
        }
        let pid = current_foreground_pid();
        if pid == 0 {
            continue;
        }
        let ours = std::process::id();
        if seen_pid != 0
            && pid != seen_pid
            && pid != ours
            && (SNOW_INTERACTIVE.load(Ordering::SeqCst) || SNOW_CAPTURE.load(Ordering::SeqCst))
        {
            force_release_interactive(&app, &state, ReleaseKind::Blur);
        }
        seen_pid = pid;
    }
}

fn claim_overlay_owner(state: &SnowState, my_gen: u64) -> bool {
    let _life = lifecycle_lock();
    let inner = lock(state);
    if !may_show_overlay(
        true,
        inner.config.enabled,
        inner.fs_hidden,
        POLL_GEN.load(Ordering::SeqCst),
        my_gen,
    ) {
        return false;
    }
    OVERLAY_OWNER.store(my_gen, Ordering::SeqCst);
    true
}

fn confirm_passthrough(win: &tauri::WebviewWindow) -> Result<(), String> {
    win.set_ignore_cursor_events(true)
        .map_err(|err| format!("穿透设置失败: {err}"))?;
    #[cfg(target_os = "macos")]
    {
        let ns = win
            .ns_window()
            .map_err(|err| format!("穿透设置失败: {err}"))?;
        if !crate::snow_platform_mac::enforce_mouse_passthrough(ns) {
            return Err("穿透设置失败".to_string());
        }
    }
    #[cfg(target_os = "windows")]
    {
        let hwnd = win.hwnd().map_err(|err| format!("穿透设置失败: {err}"))?;
        if !crate::snow_platform_win::enforce_mouse_passthrough(hwnd.0 as usize) {
            return Err("穿透设置失败".to_string());
        }
    }
    Ok(())
}

fn present_now(win: &tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    if let Ok(ns) = win.ns_window() {
        crate::snow_platform_mac::present_overlay(ns);
    }
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = win.hwnd() {
        crate::snow_platform_win::present_overlay(hwnd.0 as usize);
    }
}

fn ensure_thread(app: &AppHandle, state: &Arc<SnowState>, my_gen: u64) {
    if !session_generation_ok(
        lock(state).config.enabled,
        POLL_GEN.load(Ordering::SeqCst),
        my_gen,
    ) {
        return;
    }
    if SNOW_OVERLAY_ACTIVE.swap(true, Ordering::SeqCst) {
        return;
    }
    if !session_generation_ok(
        lock(state).config.enabled,
        POLL_GEN.load(Ordering::SeqCst),
        my_gen,
    ) {
        SNOW_OVERLAY_ACTIVE.store(false, Ordering::SeqCst);
        if OVERLAY_OWNER.load(Ordering::SeqCst) == my_gen {
            OVERLAY_OWNER.store(0, Ordering::SeqCst);
            if let Some(win) = app.get_webview_window("snow-overlay") {
                let _ = win.destroy();
            }
        }
        return;
    }
    let poll_app = app.clone();
    let poll_state = Arc::clone(state);
    if std::thread::Builder::new()
        .name("snow-poll".to_string())
        .spawn(move || poll_loop(poll_app, poll_state, my_gen))
        .is_err()
    {
        SNOW_OVERLAY_ACTIVE.store(false, Ordering::SeqCst);
        return;
    }
    let guard_app = app.clone();
    let guard_state = Arc::clone(state);
    if let Ok(handle) = std::thread::Builder::new()
        .name("snow-guard".to_string())
        .spawn(move || guard_loop(guard_app, guard_state, my_gen))
    {
        if let Ok(mut slot) = GUARD_THREAD.lock() {
            *slot = Some(handle.thread().clone());
        }
    }
}

fn ensure_overlay(app: &AppHandle, state: &Arc<SnowState>) -> Result<(), String> {
    let my_gen = POLL_GEN.load(Ordering::SeqCst);
    if !session_generation_ok(
        lock(state).config.enabled,
        POLL_GEN.load(Ordering::SeqCst),
        my_gen,
    ) {
        return Err("飘雪代次已过期".to_string());
    }
    if app.get_webview_window("snow-overlay").is_some() {
        if !claim_overlay_owner(state, my_gen) {
            return Err("飘雪代次已过期".to_string());
        }
        ensure_thread(app, state, my_gen);
        schedule_chrome(app, true);
        return Ok(());
    }
    if OVERLAY_BUILDING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(());
    }
    let _guard = FlagGuard(&OVERLAY_BUILDING);
    if !claim_overlay_owner(state, my_gen) {
        return Err("飘雪代次已过期".to_string());
    }
    let host = resolve_host(app).ok_or_else(|| "无法定位飘雪显示器".to_string())?;
    {
        let mut inner = lock(state.as_ref());
        inner.bound = Some(host.clone());
        inner.fs_hidden = false;
        inner.fs_latched = false;
        inner.last_surfaces_ms = 0;
        inner.prev_windows.clear();
        inner.prev_occluders.clear();
        inner.prev_dock = None;
        inner.front_pid = 0;
        inner.last_env = None;
    }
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
    .always_on_top(true)
    .focused(false)
    .visible(false)
    .build()
    .map_err(|err| format!("无法创建飘雪层: {err}"))?;
    let _ = win.set_focusable(false);
    place_overlay(&win, &host);
    if let Err(err) = confirm_passthrough(&win) {
        OVERLAY_OWNER.store(0, Ordering::SeqCst);
        let _ = win.destroy();
        return Err(err);
    }
    if !claim_overlay_owner(state, my_gen) {
        OVERLAY_OWNER.store(0, Ordering::SeqCst);
        let _ = win.destroy();
        return Err("全屏隐藏或代次过期，已中止显示".to_string());
    }
    if let Err(err) = win.show() {
        OVERLAY_OWNER.store(0, Ordering::SeqCst);
        let _ = win.destroy();
        return Err(format!("无法显示飘雪层: {err}"));
    }
    present_now(&win);
    if !claim_overlay_owner(state, my_gen) {
        OVERLAY_OWNER.store(0, Ordering::SeqCst);
        let _ = win.destroy();
        return Err("飘雪代次已过期".to_string());
    }
    ensure_thread(app, state, my_gen);
    schedule_chrome(app, true);
    Ok(())
}

fn shutdown_overlay(app: &AppHandle, state: &SnowState) {
    {
        let _life = lifecycle_lock();
        SNOW_OVERLAY_ACTIVE.store(false, Ordering::SeqCst);
        SNOW_INTERACTIVE.store(false, Ordering::SeqCst);
        SNOW_CAPTURE.store(false, Ordering::SeqCst);
        OVERLAY_OWNER.store(0, Ordering::SeqCst);
        let mut inner = lock(state);
        inner.fs_hidden = false;
        inner.watchdog.release();
        inner.last_hover = false;
        sync_flags(&inner);
    }
    if let Some(win) = app.get_webview_window("snow-overlay") {
        let _ = win.destroy();
    }
}

fn retire_stale_session(app: &AppHandle, my_gen: u64) {
    let owns =
        OVERLAY_OWNER.load(Ordering::SeqCst) == my_gen && POLL_GEN.load(Ordering::SeqCst) != my_gen;
    if !owns {
        return;
    }
    if OVERLAY_OWNER
        .compare_exchange(my_gen, 0, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
    {
        if let Some(win) = app.get_webview_window("snow-overlay") {
            let _ = win.destroy();
        }
    }
}

fn commit_config(
    app: &AppHandle,
    state: &Arc<SnowState>,
    mut next: SnowSceneConfig,
) -> Result<SnowSceneConfig, String> {
    next.interactive_mode = false;
    save_state_config(&next)?;
    let (enabling, disabling) = {
        let _life = lifecycle_lock();
        let was_active = SNOW_OVERLAY_ACTIVE.load(Ordering::SeqCst);
        let prev_enabled = lock(state.as_ref()).config.enabled;
        let enabling = next.enabled && !was_active;
        let disabling = !next.enabled && (was_active || prev_enabled);
        if enabling || disabling {
            POLL_GEN.fetch_add(1, Ordering::SeqCst);
        }
        {
            let mut inner = lock(state.as_ref());
            if enabling {
                inner.watchdog = InteractiveWatchdog::default();
                inner.last_hover = false;
                inner.fs_hidden = false;
                sync_flags(&inner);
            }
            if disabling {
                inner.watchdog.release();
                inner.last_hover = false;
                sync_flags(&inner);
            }
            inner.config = next;
        }
        (enabling, disabling)
    };
    if enabling {
        if let Err(err) = ensure_overlay(app, state) {
            {
                let _life = lifecycle_lock();
                let mut inner = lock(state.as_ref());
                inner.config.enabled = false;
                inner.watchdog = InteractiveWatchdog::default();
                sync_flags(&inner);
                let _ = save_state_config(&inner.config);
                SNOW_OVERLAY_ACTIVE.store(false, Ordering::SeqCst);
                OVERLAY_OWNER.store(0, Ordering::SeqCst);
                POLL_GEN.fetch_add(1, Ordering::SeqCst);
            }
            if let Some(win) = app.get_webview_window("snow-overlay") {
                let _ = win.destroy();
            }
            return Err(err);
        }
    } else if disabling {
        shutdown_overlay(app, state.as_ref());
    }
    emit_config(app, state.as_ref());
    emit_env(app, state.as_ref());
    Ok(snapshot(state.as_ref()))
}

fn snapshot(state: &SnowState) -> SnowSceneConfig {
    let inner = lock(state);
    view(&inner.config, inner.watchdog.interactive)
}

fn emit_config(app: &AppHandle, state: &SnowState) {
    let shown = snapshot(state);
    for label in ["snow-overlay", "snow-panel", "pet-menu"] {
        let _ = app.emit_to(label, "snow-config-changed", &shown);
    }
}

fn env_event(inner: &Inner, host: Option<&BoundDisplay>, sample: &PlatformSample) -> SnowEnvEvent {
    let effective =
        inner.config.save_battery || (inner.config.auto_battery_saver && sample.battery_saver);
    let _ = host;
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

fn emit_env(app: &AppHandle, state: &SnowState) {
    let event = {
        let inner = lock(state);
        env_event(&inner, inner.bound.as_ref(), &inner.last_sample)
    };
    for label in ["snow-overlay", "snow-panel"] {
        let _ = app.emit_to(label, "snow-env-changed", &event);
    }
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
    while session_live(&state, gen) {
        if let Some(reason) = preempt_reason(take_escape(), deadline_expired()) {
            let kind = if reason == "esc" {
                ReleaseKind::Escape
            } else {
                ReleaseKind::Deadline
            };
            force_release_interactive(&app, &state, kind);
        }
        if !session_live(&state, gen) {
            break;
        }
        let started = Instant::now();
        let _ = catch_unwind(AssertUnwindSafe(|| poll_tick(&app, &state, gen)));
        if !session_live(&state, gen) {
            break;
        }
        let interval = current_interval(&state);
        if !sleep_until_stop(
            interval.saturating_sub(started.elapsed()),
            &app,
            &state,
            gen,
        ) {
            break;
        }
    }
    retire_stale_session(&app, gen);
}

fn current_interval(state: &SnowState) -> Duration {
    let inner = lock(state);
    if inner.fs_hidden {
        return Duration::from_millis(500);
    }
    if SAVE_BATTERY.load(Ordering::Relaxed) {
        return Duration::from_millis(83);
    }
    if now_ms() < inner.drag_until_ms {
        return Duration::from_millis(33);
    }
    Duration::from_millis(50)
}

fn sleep_until_stop(total: Duration, app: &AppHandle, state: &SnowState, gen: u64) -> bool {
    let step = Duration::from_millis(20);
    let mut left = total;
    while !left.is_zero() {
        if !session_live(state, gen) {
            return false;
        }
        if let Some(reason) = preempt_reason(take_escape(), deadline_expired()) {
            let kind = if reason == "esc" {
                ReleaseKind::Escape
            } else {
                ReleaseKind::Deadline
            };
            force_release_interactive(app, state, kind);
        }
        let nap = left.min(step);
        std::thread::sleep(nap);
        left = left.saturating_sub(nap);
    }
    session_live(state, gen)
}

fn poll_tick(app: &AppHandle, state: &SnowState, gen: u64) {
    if !session_live(state, gen) {
        return;
    }
    if app.get_webview_window("snow-overlay").is_none() {
        on_overlay_destroyed(app);
        return;
    }
    let host = match resolve_host(app) {
        Some(host) => host,
        None => match lock(state).bound.clone() {
            Some(host) => host,
            None => return,
        },
    };
    let (keep_fs, bounds_changed) = {
        let inner = lock(state);
        let changed = inner
            .bound
            .as_ref()
            .map(|bound| !same_host(bound, &host))
            .unwrap_or(true);
        (inner.fs_latched, changed)
    };
    if bounds_changed {
        {
            let mut inner = lock(state);
            inner.bound = Some(host.clone());
        }
        if let Some(win) = app.get_webview_window("snow-overlay") {
            place_overlay(&win, &host);
        }
    }
    if !session_live(state, gen) {
        return;
    }
    let mut sample = sample_platform(&host, keep_fs);
    if !session_live(state, gen) {
        return;
    }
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
        hide: false,
        show: false,
        chrome_ignore: None,
        raise: false,
    };
    {
        let mut inner = lock(state);
        if POLL_GEN.load(Ordering::SeqCst) != gen || !inner.config.enabled {
            return;
        }
        if inner.bound.is_none() {
            inner.bound = Some(host.clone());
        }
        let before_interactive = inner.watchdog.interactive;
        let before_capture = inner.watchdog.capture;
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
        if inner.watchdog.on_hard_limit(Instant::now()) {
            inner.last_hover = false;
        }
        let want_hide = sample.fullscreen && inner.config.avoid_fullscreen;
        if want_hide && !inner.fs_hidden {
            inner.fs_hidden = true;
            outcome.hide = true;
            outcome.chrome_ignore = Some(true);
        } else if !sample.fullscreen && inner.fs_hidden {
            inner.fs_hidden = false;
            outcome.show = true;
            outcome.chrome_ignore = Some(true);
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
            if due {
                outcome.raise = true;
            }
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
        let effective =
            inner.config.save_battery || (inner.config.auto_battery_saver && sample.battery_saver);
        SAVE_BATTERY.store(effective, Ordering::Relaxed);
        inner.last_sample = sample;
        sync_flags(&inner);
        let sig = EnvSig {
            fullscreen: inner.last_sample.fullscreen,
            battery: inner.last_sample.battery_saver,
            effective,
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
        if inner.watchdog.capture != before_capture && outcome.chrome_ignore.is_none() {
            outcome.chrome_ignore = Some(!inner.watchdog.capture);
        }
    }
    if outcome.hide {
        let allow_hide = {
            let inner = lock(state);
            POLL_GEN.load(Ordering::SeqCst) == gen && inner.config.enabled && inner.fs_hidden
        };
        if allow_hide {
            if let Some(win) = app.get_webview_window("snow-overlay") {
                let _ = win.hide();
            }
        }
    }
    if outcome.show {
        let allow_show = {
            let inner = lock(state);
            present_allowed(
                inner.config.enabled,
                inner.fs_hidden,
                POLL_GEN.load(Ordering::SeqCst),
                gen,
            )
        };
        if allow_show {
            if let Some(win) = app.get_webview_window("snow-overlay") {
                let _ = win.show();
            }
            let still = {
                let inner = lock(state);
                present_allowed(
                    inner.config.enabled,
                    inner.fs_hidden,
                    POLL_GEN.load(Ordering::SeqCst),
                    gen,
                )
            };
            if !still {
                if let Some(win) = app.get_webview_window("snow-overlay") {
                    let _ = win.hide();
                }
            }
        }
    }
    if outcome.hide
        || outcome.show
        || outcome.raise
        || outcome.chrome_ignore.is_some()
        || bounds_changed
    {
        let ignore = if outcome.show || outcome.hide {
            true
        } else {
            outcome
                .chrome_ignore
                .unwrap_or(!SNOW_CAPTURE.load(Ordering::SeqCst))
        };
        schedule_chrome(app, ignore);
    }
    if let Some(event) = outcome.surfaces {
        let _ = app.emit_to("snow-overlay", "snow-surfaces", &event);
    }
    if outcome.emit_config {
        emit_config(app, state);
    }
    if outcome.emit_env {
        emit_env(app, state);
    }
}

fn emit_pointer(app: &AppHandle, x: f64, y: f64, inside: bool) {
    let _ = app.emit_to(
        "snow-overlay",
        "snow-pointer",
        &SnowPointerEvent {
            x,
            y,
            inside,
            ts_ms: now_ms(),
        },
    );
}

fn publish_pointer(app: &AppHandle, x: f64, y: f64, screen_w: f64, screen_h: f64) {
    if !x.is_finite() || !y.is_finite() {
        return;
    }
    let inside = x >= 0.0 && y >= 0.0 && x < screen_w && y < screen_h;
    if !inside {
        if POINTER_INSIDE.swap(false, Ordering::Relaxed) {
            emit_pointer(app, x, y, false);
        }
        return;
    }
    let now = now_ms();
    let gap = if SAVE_BATTERY.load(Ordering::Relaxed) {
        50
    } else {
        33
    };
    let last = LAST_POINTER_MS.load(Ordering::Relaxed);
    if now.saturating_sub(last) < gap {
        return;
    }
    let prev_x = f64::from_bits(LAST_PX_BITS.load(Ordering::Relaxed));
    let prev_y = f64::from_bits(LAST_PY_BITS.load(Ordering::Relaxed));
    let was_inside = POINTER_INSIDE.swap(true, Ordering::Relaxed);
    if was_inside && (x - prev_x).abs() < 0.5 && (y - prev_y).abs() < 0.5 {
        LAST_POINTER_MS.store(now, Ordering::Relaxed);
        return;
    }
    LAST_POINTER_MS.store(now, Ordering::Relaxed);
    LAST_PX_BITS.store(x.to_bits(), Ordering::Relaxed);
    LAST_PY_BITS.store(y.to_bits(), Ordering::Relaxed);
    emit_pointer(app, x, y, true);
}

fn pointer_bound(app: &AppHandle) -> Option<BoundDisplay> {
    let state = app.try_state::<Arc<SnowState>>()?;
    let bound = lock(state.as_ref()).bound.clone();
    bound
}

#[cfg(target_os = "macos")]
pub fn on_global_pointer_logical(app: &AppHandle, x: f64, y: f64) {
    if !SNOW_OVERLAY_ACTIVE.load(Ordering::Relaxed) {
        return;
    }
    if !x.is_finite() || !y.is_finite() {
        return;
    }
    let Some(bound) = pointer_bound(app) else {
        return;
    };
    let (local_x, local_y) = macos_local(x, y, bound.logical_x, bound.logical_y);
    publish_pointer(app, local_x, local_y, bound.screen_w, bound.screen_h);
}

#[cfg(target_os = "windows")]
pub fn on_global_pointer_physical(app: &AppHandle, x: f64, y: f64) {
    if !SNOW_OVERLAY_ACTIVE.load(Ordering::Relaxed) {
        return;
    }
    if !x.is_finite() || !y.is_finite() {
        return;
    }
    let Some(bound) = pointer_bound(app) else {
        return;
    };
    let (local_x, local_y) = windows_local(x, y, bound.phys_x, bound.phys_y, bound.scale);
    publish_pointer(app, local_x, local_y, bound.screen_w, bound.screen_h);
}

pub fn on_global_escape(app: &AppHandle) {
    let _ = take_escape();
    let Some(state) = app.try_state::<Arc<SnowState>>() else {
        SNOW_INTERACTIVE.store(false, Ordering::SeqCst);
        SNOW_CAPTURE.store(false, Ordering::SeqCst);
        INTERACTIVE_ARMED_AT_MS.store(u64::MAX, Ordering::SeqCst);
        return;
    };
    force_release_interactive(app, state.as_ref(), ReleaseKind::Escape);
}

pub fn on_overlay_blur(app: &AppHandle) {
    if !SNOW_CAPTURE.load(Ordering::SeqCst) && !SNOW_INTERACTIVE.load(Ordering::SeqCst) {
        return;
    }
    let Some(state) = app.try_state::<Arc<SnowState>>() else {
        return;
    };
    force_release_interactive(app, state.as_ref(), ReleaseKind::Blur);
}

pub fn on_overlay_destroyed(app: &AppHandle) {
    let Some(state) = app.try_state::<Arc<SnowState>>() else {
        SNOW_OVERLAY_ACTIVE.store(false, Ordering::SeqCst);
        SNOW_INTERACTIVE.store(false, Ordering::SeqCst);
        SNOW_CAPTURE.store(false, Ordering::SeqCst);
        INTERACTIVE_ARMED_AT_MS.store(u64::MAX, Ordering::SeqCst);
        OVERLAY_OWNER.store(0, Ordering::SeqCst);
        POLL_GEN.fetch_add(1, Ordering::SeqCst);
        return;
    };
    let mut emit = false;
    {
        let mut inner = lock(state.as_ref());
        if inner.config.enabled {
            inner.config.enabled = false;
            inner.config.interactive_mode = false;
            inner.watchdog = InteractiveWatchdog::default();
            inner.last_hover = false;
            inner.fs_hidden = false;
            inner.fs_latched = false;
            let _ = save_state_config(&inner.config);
            emit = true;
        } else {
            inner.watchdog.release();
            inner.last_hover = false;
        }
        sync_flags(&inner);
    }
    let was_active = SNOW_OVERLAY_ACTIVE.swap(false, Ordering::SeqCst);
    SNOW_INTERACTIVE.store(false, Ordering::SeqCst);
    SNOW_CAPTURE.store(false, Ordering::SeqCst);
    OVERLAY_OWNER.store(0, Ordering::SeqCst);
    if was_active {
        POLL_GEN.fetch_add(1, Ordering::SeqCst);
    }
    if emit {
        emit_config(app, state.as_ref());
        emit_env(app, state.as_ref());
    }
}

pub fn on_panel_destroyed(_app: &AppHandle) {
    PANEL_BUILDING.store(false, Ordering::SeqCst);
}

#[tauri::command]
pub fn get_snow_config(
    window: tauri::WebviewWindow,
    state: State<'_, Arc<SnowState>>,
) -> Result<SnowSceneConfig, String> {
    authorize(SnowCmd::GetConfig, window.label(), false)?;
    Ok(snapshot(state.as_ref()))
}

#[tauri::command]
pub async fn set_snow_enabled(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Arc<SnowState>>,
    enabled: bool,
) -> Result<SnowSceneConfig, String> {
    authorize(SnowCmd::SetEnabled, window.label(), false)?;
    let mut next = lock(state.as_ref()).config.clone();
    next.enabled = enabled;
    next.interactive_mode = false;
    commit_config(&app, &state, next)
}

#[tauri::command]
pub async fn update_snow_config(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Arc<SnowState>>,
    patch: SnowSceneConfigPatch,
) -> Result<SnowSceneConfig, String> {
    authorize(SnowCmd::UpdateConfig, window.label(), false)?;
    let base = lock(state.as_ref()).config.clone();
    let next = apply_patch(&base, &patch);
    commit_config(&app, &state, next)
}

#[tauri::command]
pub async fn open_snow_panel(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Arc<SnowState>>,
) -> Result<(), String> {
    authorize(SnowCmd::OpenPanel, window.label(), false)?;
    if let Some(win) = app.get_webview_window("snow-panel") {
        if let Some(pos) = crate::compute_side_window_pos(&app, PANEL_W, PANEL_H, 12.0, 0.0) {
            let _ = win.set_position(tauri::PhysicalPosition::new(pos.phys_x, pos.phys_y));
        }
        let _ = win.show();
        let _ = win.set_focus();
        emit_config(&app, state.as_ref());
        emit_env(&app, state.as_ref());
        schedule_chrome(&app, !SNOW_CAPTURE.load(Ordering::SeqCst));
        return Ok(());
    }
    if PANEL_BUILDING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(());
    }
    let _guard = FlagGuard(&PANEL_BUILDING);
    let pos = crate::compute_side_window_pos(&app, PANEL_W, PANEL_H, 12.0, 0.0);
    let mut builder = WebviewWindowBuilder::new(
        &app,
        "snow-panel",
        WebviewUrl::App("snow-panel.html".into()),
    )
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
    .focused(true);
    if let Some(ref place) = pos {
        builder = builder.position(place.logical_x, place.logical_y);
    }
    let win = builder
        .build()
        .map_err(|err| format!("无法打开冬日飘雪面板: {err}"))?;
    if let Some(place) = pos {
        let _ = win.set_position(tauri::PhysicalPosition::new(place.phys_x, place.phys_y));
    }
    let _ = win.show();
    let _ = win.set_focus();
    emit_config(&app, state.as_ref());
    emit_env(&app, state.as_ref());
    schedule_chrome(&app, !SNOW_CAPTURE.load(Ordering::SeqCst));
    Ok(())
}

#[tauri::command]
pub fn close_snow_panel(app: AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    authorize(SnowCmd::ClosePanel, window.label(), false)?;
    if let Some(win) = app.get_webview_window("snow-panel") {
        let _ = win.destroy();
    }
    Ok(())
}

#[tauri::command]
pub fn trigger_snow_action(
    app: AppHandle,
    window: tauri::WebviewWindow,
    action: String,
) -> Result<bool, String> {
    authorize(SnowCmd::TriggerAction, window.label(), false)?;
    let name = canonical_action(&action).ok_or_else(|| format!("unknown snow action: {action}"))?;
    let active = SNOW_OVERLAY_ACTIVE.load(Ordering::SeqCst)
        && app.get_webview_window("snow-overlay").is_some();
    if !action_gate(active, name)? {
        return Ok(false);
    }
    let _ = app.emit_to(
        "snow-overlay",
        "snow-action",
        serde_json::json!({ "action": name }),
    );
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
    let (status, changed_interactive, changed_capture) = {
        let mut inner = lock(state.as_ref());
        let before_interactive = inner.watchdog.interactive;
        let before_capture = inner.watchdog.capture;
        if may_reset_interactive_deadline(window.label(), enabled == Some(true)) {
            if inner.watchdog.fullscreen || inner.last_sample.fullscreen {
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
        if inner.watchdog.on_hard_limit(Instant::now()) {
            inner.last_hover = false;
        }
        let overlay = SNOW_OVERLAY_ACTIVE.load(Ordering::SeqCst);
        let hover = inner.last_hover;
        inner.watchdog.reconcile_capture(overlay, hover);
        if inner.watchdog.fullscreen || inner.last_sample.fullscreen {
            inner.watchdog.capture = false;
        }
        sync_flags(&inner);
        (
            SnowInteractiveStatus {
                interactive_mode: inner.watchdog.interactive,
                capture_active: inner.watchdog.capture,
            },
            inner.watchdog.interactive != before_interactive,
            inner.watchdog.capture != before_capture,
        )
    };
    if changed_capture {
        schedule_chrome(&app, !status.capture_active);
    }
    if changed_interactive {
        emit_config(&app, state.as_ref());
    }
    if changed_interactive || changed_capture {
        emit_env(&app, state.as_ref());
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
        assert!(authorize(SnowCmd::OpenPanel, "snow-panel", false).is_err());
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
    fn snow_capabilities_are_event_and_panel_minimum() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let overlay: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("snow-overlay.json")).unwrap())
                .unwrap();
        let panel: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("snow-panel.json")).unwrap())
                .unwrap();
        assert_eq!(overlay["identifier"], "snow-overlay");
        assert_eq!(overlay["windows"], serde_json::json!(["snow-overlay"]));
        assert_eq!(
            overlay["permissions"],
            serde_json::json!(["core:event:allow-listen", "core:event:allow-unlisten"])
        );
        assert_eq!(panel["identifier"], "snow-panel");
        assert_eq!(panel["windows"], serde_json::json!(["snow-panel"]));
        assert_eq!(
            panel["permissions"],
            serde_json::json!([
                "core:event:allow-listen",
                "core:event:allow-unlisten",
                "core:window:allow-start-dragging"
            ])
        );
        let overlay_perms = overlay["permissions"].as_array().unwrap();
        let panel_perms = panel["permissions"].as_array().unwrap();
        for banned in [
            "core:event:default",
            "core:window:allow-close",
            "core:window:allow-hide",
            "core:window:allow-set-position",
        ] {
            assert!(!overlay_perms.iter().any(|p| p == banned), "{banned}");
            if banned != "core:window:allow-start-dragging" {
                assert!(!panel_perms.iter().any(|p| p == banned), "{banned}");
            }
        }
        assert!(!panel_perms.iter().any(|p| p == "core:event:default"));
        for name in ["snow-overlay.json", "snow-panel.json"] {
            let text = std::fs::read_to_string(dir.join(name)).unwrap();
            for banned in ["process:", "autostart:", "updater:", "shell:", "fs:"] {
                assert!(!text.contains(banned), "{name} contains {banned}");
            }
        }
    }

    #[test]
    fn fullscreen_hide_and_failed_passthrough_block_show() {
        assert!(!present_allowed(true, true, 1, 1));
        assert!(!present_allowed(false, false, 1, 1));
        assert!(!present_allowed(true, false, 2, 1));
        assert!(present_allowed(true, false, 4, 4));
        assert!(!may_show_overlay(false, true, false, 4, 4));
        assert!(!may_show_overlay(true, true, true, 4, 4));
        assert!(!may_show_overlay(true, false, false, 4, 4));
        assert!(may_show_overlay(true, true, false, 4, 4));
        assert!(!session_generation_ok(false, 3, 3));
        assert!(!session_generation_ok(true, 3, 2));
        assert!(session_generation_ok(true, 8, 8));
    }

    #[test]
    fn escape_preempts_sampling_and_atomic_flag_is_taken_once() {
        assert_eq!(preempt_reason(true, false), Some("esc"));
        assert_eq!(preempt_reason(false, true), Some("hard-limit"));
        assert_eq!(preempt_reason(true, true), Some("esc"));
        assert_eq!(preempt_reason(false, false), None);
        SNOW_ESC_PRESSED.store(false, Ordering::SeqCst);
        assert!(!take_escape());
        note_escape_pressed();
        assert!(SNOW_ESC_PRESSED.load(Ordering::SeqCst));
        assert!(take_escape());
        assert!(!SNOW_ESC_PRESSED.load(Ordering::SeqCst));
        assert!(!hard_limit_expired(u64::MAX, 99_000));
        assert!(!hard_limit_expired(1_000, 1_000 + 14_999));
        assert!(hard_limit_expired(1_000, 1_000 + 15_000));
        assert!(hard_limit_expired(1_000, 1_000 + 15_001));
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
    fn windows_enum_callback_catches_unwind_inside_fixed_buffer() {
        let src = include_str!("snow_platform_win.rs");
        let callback = src
            .find("extern \"system\" fn push_hwnd")
            .expect("push_hwnd");
        let tail = &src[callback..];
        let end = tail
            .find("unsafe extern \"system\" fn probe_child")
            .expect("probe_child");
        let body = &tail[..end];
        assert!(body.contains("catch_unwind"));
        assert!(body.contains("AssertUnwindSafe"));
        assert!(body.contains("BOOL(0)"));
        assert!(body.contains("fixed_buf_can_write"));
        assert!(!body.contains(".push("));
        assert!(src.contains("Vec::with_capacity"));
        assert!(src.contains("if present"));
        let mac = include_str!("snow_platform_mac.rs");
        assert!(mac.contains("if present"));
        assert!(mac.contains("orderFrontRegardless"));
    }
}
