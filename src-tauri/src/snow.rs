// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 冬日飘雪后端：配置持久化、覆盖层生命周期、定向事件与防锁死看门狗。

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::ipc::{Channel, InvokeBody, Request};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::{oneshot, watch};

#[cfg(target_os = "macos")]
use crate::snow_platform_mac as native;
#[cfg(target_os = "windows")]
use crate::snow_platform_win as native;
#[cfg(target_os = "macos")]
use native::SiblingHandle;

#[cfg(target_os = "windows")]
type SiblingHandle = usize;

const CONFIG_LIMIT: usize = 16 * 1024;
const MAX_WINDOWS: usize = 24;
const MAX_OCCLUDERS: usize = 48;
const INTERACTIVE_TIMEOUT_MS: u64 = 15_000;
const INTERACTIVE_HARD_LIMIT: Duration = Duration::from_millis(INTERACTIVE_TIMEOUT_MS);
const ESC_COOLDOWN: Duration = Duration::from_millis(400);
pub(crate) const MAX_SCANNED_WINDOWS: usize = 512;
const DRAG_INTERVAL: Duration = Duration::from_millis(16);
const DRAG_BOOST: Duration = Duration::from_millis(800);
const SIBLINGS: [&str; 5] = ["main", "pet-menu", "snow-panel", "perm-guide", "vibe-card"];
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
    HoverHit,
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
    // Only macOS uses these to determine the Dock's installed edge.
    #[cfg_attr(target_os = "windows", expect(dead_code))]
    pub bottom_reserved: f64,
    #[cfg_attr(target_os = "windows", expect(dead_code))]
    pub left_reserved: f64,
    #[cfg_attr(target_os = "windows", expect(dead_code))]
    pub right_reserved: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnowWindowDto {
    pub id: u64,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub z_order: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnowOccluderDto {
    pub z_order: u32,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum DockSide {
    Bottom,
    Left,
    Right,
    Top,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnowDockDto {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub side: DockSide,
    pub bottom_gap: f64,
    pub corner_radius: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub(crate) struct SnowRect {
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) w: f64,
    pub(crate) h: f64,
}

impl SnowRect {
    #[cfg(any(target_os = "windows", test))]
    pub(crate) fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.w && y < self.y + self.h
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct Foreground {
    pub pid: u32,
    pub window: u64,
}

impl Foreground {
    fn update(&mut self, next: Self) -> bool {
        if next.pid == 0 {
            return false;
        }
        let switched = self.pid != 0
            && (self.pid != next.pid
                || (self.window != 0 && next.window != 0 && self.window != next.window));
        if self.pid != next.pid || next.window != 0 {
            *self = next;
        }
        switched
    }
}

#[derive(Clone, Debug, Default)]
pub(crate) struct PlatformSample {
    pub windows: Vec<SnowWindowDto>,
    pub occluders: Vec<SnowOccluderDto>,
    pub dock: Option<SnowDockDto>,
    pub interaction_exclusions: Vec<SnowRect>,
    pub fullscreen: bool,
    pub battery_saver: bool,
    pub reduced_motion: bool,
    pub foreground: Foreground,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnowSceneConfig {
    pub enabled: bool,
    pub target_flakes: i32,
    pub desktop_icon_space: i32,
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
    pub hide_from_screen_capture: bool,
    pub save_battery: bool,
    pub auto_battery_saver: bool,
}

impl Default for SnowSceneConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            target_flakes: 340,
            desktop_icon_space: 0,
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
            hide_from_screen_capture: false,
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
    pub desktop_icon_space: Option<f64>,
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
    pub hide_from_screen_capture: Option<bool>,
    pub save_battery: Option<bool>,
    pub auto_battery_saver: Option<bool>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnowInteractiveStatus {
    pub interactive_mode: bool,
    pub capture_active: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScreenCaptureHide {
    pub(crate) support: &'static str,
    pub(crate) effective: bool,
    pub(crate) reason: Option<&'static str>,
}

impl ScreenCaptureHide {
    pub(crate) const fn supported() -> Self {
        Self { support: "supported", effective: false, reason: None }
    }

    #[cfg(any(target_os = "windows", test))]
    pub(crate) const fn unsupported(reason: &'static str) -> Self {
        Self { support: "unsupported", effective: false, reason: Some(reason) }
    }
}

fn screen_capture_support() -> ScreenCaptureHide {
    #[cfg(target_os = "windows")]
    return native::screen_capture_support();
    #[cfg(target_os = "macos")]
    return ScreenCaptureHide::supported();
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnowEnvironmentDto {
    pub fullscreen_active: bool,
    pub battery_saver_active: bool,
    pub effective_save_battery: bool,
    pub interactive_mode: bool,
    pub capture_active: bool,
    screen_capture_hide: ScreenCaptureHide,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SnowSceneEnvironment {
    platform: &'static str,
    screen_w: f64,
    screen_h: f64,
    dpr: f64,
    reduced_motion: bool,
    low_power: bool,
    screen_capture_hide: ScreenCaptureHide,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnowStateDto {
    config: SnowSceneConfig,
    active: bool,
    env: SnowSceneEnvironment,
    surfaces: SnowSurfacesEvent,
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
    moving: bool,
    fullscreen_active: bool,
    interaction_exclusions: Vec<SnowRect>,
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
    screen_capture_hide: ScreenCaptureHide,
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
    reduced_motion: bool,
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
    blurred: Arc<AtomicBool>,
    bound: Option<BoundDisplay>,
    last_sample: PlatformSample,
    surfaces: SurfaceTracker,
    foreground: Foreground,
    fs_hidden: bool,
    screen_capture_hide: ScreenCaptureHide,
    capture_failure: bool,
    #[cfg(target_os = "windows")]
    affinity_uncertain: bool,
    last_env: Option<EnvSig>,
    last_pet_snow: Option<bool>,
    last_pointer_ms: u64,
    last_pointer: Option<(f64, f64)>,
}

impl Inner {
    fn new(mut config: SnowSceneConfig) -> Self {
        config.interactive_mode = false;
        let screen_capture_hide = screen_capture_support();
        if screen_capture_hide.support != "supported" && config.hide_from_screen_capture {
            // An imported preference cannot silently fall back to visible, unprotected snow.
            config.enabled = false;
            config.hide_from_screen_capture = false;
        }
        Self {
            config,
            generation: 0,
            active: false,
            streams: SnowStreams::default(),
            panel_closing: false,
            watchdog: InteractiveWatchdog::default(),
            blurred: Arc::new(AtomicBool::new(false)),
            bound: None,
            last_sample: PlatformSample::default(),
            surfaces: SurfaceTracker::default(),
            foreground: Foreground::default(),
            fs_hidden: false,
            screen_capture_hide,
            capture_failure: false,
            #[cfg(target_os = "windows")]
            affinity_uncertain: false,
            last_env: None,
            last_pet_snow: None,
            last_pointer_ms: 0,
            last_pointer: None,
        }
    }

    fn session_live(&self, expected_gen: u64) -> bool {
        self.active && self.config.enabled && self.generation == expected_gen
    }

    // The pet draws in a separate, non-capture-protected window. Never mirror
    // protected snow there, or send the pet any desktop geometry.
    fn pet_snow_active(&self) -> bool {
        self.active
            && self.config.enabled
            && self.surfaces.last.is_some()
            && !self.fs_hidden
            && !self.capture_failure
            && !self.config.hide_from_screen_capture
            && !self.last_sample.reduced_motion
            && !save_battery_active(self)
    }

    fn capture_view(&self) -> ScreenCaptureHide {
        let mut capture = self.screen_capture_hide;
        if self.capture_failure {
            capture.reason = Some("affinityFailed");
        } else if capture.support == "supported" && self.config.hide_from_screen_capture && !capture.effective {
            capture.reason = Some("awaitingOverlay");
        }
        capture
    }

    fn capture_failed(&mut self) {
        // Revert the request to the last verified affinity, but do not show this HWND
        // until the user explicitly asks again and the new write is verified.
        self.config.hide_from_screen_capture = self.screen_capture_hide.effective;
        self.screen_capture_hide.effective = false;
        self.capture_failure = true;
        #[cfg(target_os = "windows")]
        {
            self.affinity_uncertain = true;
        }
        self.watchdog.on_blur();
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
        reset.streams.panel = self.streams.panel.clone();
        reset.capture_failure = self.capture_failure;
        Some(std::mem::replace(self, reset).streams)
    }
}

#[derive(Clone, Debug, Default)]
pub(crate) struct InteractiveWatchdog {
    interactive: bool,
    capture: bool,
    fullscreen: bool,
    armed_at: Option<Instant>,
    hover_hit: bool,
    esc_until: Option<Instant>,
}

impl InteractiveWatchdog {
    fn arm(&mut self, now: Instant) {
        if !self.interactive && !self.fullscreen && !self.esc_until.is_some_and(|end| now < end) {
            self.interactive = true;
            self.armed_at = Some(now);
        }
    }

    fn release(&mut self) {
        self.interactive = false;
        self.capture = false;
        self.armed_at = None;
    }

    fn on_esc(&mut self, now: Instant) {
        self.release();
        self.esc_until = Some(now + ESC_COOLDOWN);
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

    fn note_hit(&mut self, hit: bool, overlay_visible: bool) {
        // A forced release does not synthesize a leave; stale true reports cannot recapture.
        let entered = hit && !self.hover_hit;
        self.hover_hit = hit;
        if !hit {
            self.capture = false;
        } else if entered {
            self.capture = overlay_visible && self.interactive && !self.fullscreen;
        }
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
    applied_native: Option<NativeState>,
    poll: Option<std::thread::JoinHandle<()>>,
    guard: Option<std::thread::JoinHandle<()>>,
}

struct Lifecycle<W = WebviewWindow> {
    overlay: Option<OverlayInstance<W>>,
    retiring: Option<watch::Receiver<bool>>,
    sibling_levels: SiblingLevels,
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
                sibling_levels: SiblingLevels::default(),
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

pub(crate) struct SurfaceList {
    budget: ScanBudget,
    windows: Vec<SnowWindowDto>,
    occluders: Vec<SnowOccluderDto>,
    next_z: u32,
}

impl SurfaceList {
    pub(crate) fn new() -> Self {
        Self {
            budget: ScanBudget::default(),
            windows: Vec::with_capacity(MAX_WINDOWS),
            occluders: Vec::with_capacity(MAX_OCCLUDERS),
            next_z: 0,
        }
    }

    pub(crate) fn record(&mut self, id: u64, (x, y, w, h): (f64, f64, f64, f64), regular: bool) {
        let window = regular && self.budget.accept_window();
        let occluder = self.budget.accept_occluder();
        let z_order = self.next_z;
        if window || occluder {
            self.next_z += 1;
        }
        if window {
            self.windows.push(SnowWindowDto {
                id,
                x,
                y,
                w,
                h,
                z_order,
            });
        }
        if occluder {
            self.occluders.push(SnowOccluderDto {
                z_order,
                x,
                y,
                w,
                h,
            });
        }
    }

    pub(crate) fn finish(self) -> PlatformSample {
        PlatformSample {
            windows: self.windows,
            occluders: self.occluders,
            ..PlatformSample::default()
        }
    }
}

#[cfg(any(target_os = "windows", test))]
pub(crate) struct WindowsScan {
    surfaces: SurfaceList,
    stopped_by_budget: bool,
    callback_failed: bool,
}

#[cfg(any(target_os = "windows", test))]
impl WindowsScan {
    pub(crate) fn new() -> Self {
        Self {
            surfaces: SurfaceList::new(),
            stopped_by_budget: false,
            callback_failed: false,
        }
    }

    pub(crate) fn begin_item(&mut self) -> bool {
        if !self.continue_listing() {
            return false;
        }
        self.surfaces.budget.begin_item()
    }

    pub(crate) fn continue_listing(&mut self) -> bool {
        self.stopped_by_budget = self.surfaces.budget.should_stop();
        !self.stopped_by_budget && !self.callback_failed
    }

    pub(crate) fn fail_callback(&mut self) {
        self.callback_failed = true;
    }

    pub(crate) fn record(&mut self, id: u64, rect: (f64, f64, f64, f64), regular: bool) {
        // SurfaceList reserves both vectors before EnumWindows and caps every write.
        self.surfaces.record(id, rect, regular);
    }

    pub(crate) fn finish(
        self,
        listed: bool,
        detect_fullscreen: impl FnOnce() -> bool,
    ) -> PlatformSample {
        let fullscreen = detect_fullscreen();
        let usable = !self.callback_failed && (listed || self.stopped_by_budget);
        let mut sample = if usable {
            self.surfaces.finish()
        } else {
            PlatformSample::default()
        };
        sample.fullscreen = fullscreen;
        sample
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
        SnowCmd::HoverHit => overlay,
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
        "blizzard" => Some("blizzard"),
        "shake" => Some("shake"),
        "add_tree" => Some("add_tree"),
        "remove_tree" => Some("remove_tree"),
        "spawn_snowman" => Some("spawn_snowman"),
        "spawn_plow" => Some("spawn_plow"),
        "spawn_santa" => Some("spawn_santa"),
        "reset_snow" => Some("reset_snow"),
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
        "desktopIconSpace" => {
            if let Some(n) = value.as_f64() {
                cfg.desktop_icon_space = clamp_i32(n, 0, 3, 0);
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
        "hideFromScreenCapture" => {
            if let Some(flag) = value.as_bool() {
                cfg.hide_from_screen_capture = flag;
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
    if let Some(n) = patch.desktop_icon_space {
        cfg.desktop_icon_space = clamp_i32(n, 0, 3, 0);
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
    if let Some(flag) = patch.hide_from_screen_capture {
        cfg.hide_from_screen_capture = flag;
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

pub(crate) fn dock_surface(
    (x, y, w, h): (f64, f64, f64, f64),
    side: DockSide,
    screen_h: f64,
    corner_radius: f64,
) -> Option<SnowDockDto> {
    if ![x, y, w, h].into_iter().all(f64::is_finite) {
        return None;
    }
    let (length, thickness) = match side {
        DockSide::Bottom | DockSide::Top => (w, h),
        DockSide::Left | DockSide::Right => (h, w),
    };
    if length < 40.0 || thickness < 8.0 {
        return None;
    }
    Some(SnowDockDto {
        x,
        y,
        w,
        h,
        side,
        bottom_gap: (screen_h - (y + h)).max(0.0),
        corner_radius,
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

fn sample_platform(host: &BoundDisplay) -> PlatformSample {
    #[cfg(target_os = "macos")]
    {
        return crate::snow_platform_mac::capture(host);
    }
    #[cfg(target_os = "windows")]
    {
        return crate::snow_platform_win::capture(host);
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = host;
        PlatformSample::default()
    }
}

fn bound_from_monitor(
    mon: &tauri::Monitor,
    previous: Option<&BoundDisplay>,
) -> Option<BoundDisplay> {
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
    let (logical_x, logical_y) = previous
        .filter(|prev| {
            [
                prev.phys_x,
                prev.phys_y,
                prev.phys_w,
                prev.phys_h,
                prev.scale,
            ] == [phys_x, phys_y, phys_w, phys_h, scale]
        })
        .map_or_else(
            || logical_origin(phys_x, phys_y, scale),
            |prev| (prev.logical_x, prev.logical_y),
        );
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
        left_reserved: ((f64::from(work.position.x) - phys_x) / scale).max(0.0),
        right_reserved: ((phys_x + phys_w
            - f64::from(work.position.x)
            - f64::from(work.size.width))
            / scale)
            .max(0.0),
    })
}

fn resolve_host<R: tauri::Runtime>(
    app: &AppHandle<R>,
    previous: Option<&BoundDisplay>,
) -> Option<BoundDisplay> {
    let mon = app
        .get_webview_window("main")
        .and_then(|main| main.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())?;
    bound_from_monitor(&mon, previous)
}

fn same_host(left: &BoundDisplay, right: &BoundDisplay) -> bool {
    left.phys_x == right.phys_x
        && left.phys_y == right.phys_y
        && left.phys_w == right.phys_w
        && left.phys_h == right.phys_h
        && left.scale == right.scale
        && left.logical_x == right.logical_x
        && left.logical_y == right.logical_y
}

pub(crate) async fn on_main<R: tauri::Runtime, T: Send + 'static>(
    app: &AppHandle<R>,
    f: impl FnOnce(&AppHandle<R>) -> T + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = tx.send(f(&handle));
    })
    .map_err(|err| err.to_string())?;
    rx.await.map_err(|err| err.to_string())
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy)]
struct RaisedSibling {
    window: SiblingHandle,
    original: isize,
    raised_to: isize,
}

#[cfg(target_os = "macos")]
impl RaisedSibling {
    fn restore(
        self,
        window: SiblingHandle,
        current: impl FnOnce() -> Option<isize>,
        set_level: impl FnOnce(isize) -> bool,
    ) -> Result<(), &'static str> {
        if window != self.window {
            return Ok(());
        }
        let current = current().ok_or("could not read current level")?;
        if current == self.raised_to && !set_level(self.original) {
            return Err("could not write or verify original level");
        }
        Ok(())
    }
}

#[derive(Default)]
struct SiblingLevels {
    #[cfg(target_os = "macos")]
    raised: [Option<RaisedSibling>; SIBLINGS.len()],
}

impl SiblingLevels {
    fn raise(&mut self, index: usize, window: SiblingHandle) -> bool {
        #[cfg(target_os = "macos")]
        return native::window_level(window.raw).is_some_and(|current| {
            let level = native::overlay_level() as isize + 1;
            self.record_raise(index, window, current, level, |level| {
                native::set_window_level(window.raw, level)
            })
        });
        #[cfg(target_os = "windows")]
        {
            let _ = index;
            native::raise_sibling(window)
        }
    }

    #[cfg(target_os = "macos")]
    fn record_raise(
        &mut self,
        index: usize,
        window: SiblingHandle,
        current: isize,
        level: isize,
        set_level: impl FnOnce(isize) -> bool,
    ) -> bool {
        let record = &mut self.raised[index];
        if record.is_some_and(|old| old.window != window) {
            *record = None;
        }
        if current >= level {
            return true;
        }
        // Capture the first original even if a later native update fails before it can be cached.
        record
            .get_or_insert(RaisedSibling {
                window,
                original: current,
                raised_to: level,
            })
            .raised_to = level;
        set_level(level)
    }
}

#[derive(Clone, Debug)]
struct NativeState {
    ignore_cursor: bool,
    visible: bool,
    level: i32,
    #[cfg(target_os = "macos")]
    collection_behavior: usize,
    capture_excluded: bool,
    bounds: Option<BoundDisplay>,
    #[cfg(target_os = "windows")]
    exclusions: Vec<SnowRect>,
    raised_siblings: [Option<SiblingHandle>; SIBLINGS.len()],
}

fn native_state(inner: &Inner, expected_gen: u64) -> Option<NativeState> {
    if inner.generation != expected_gen {
        return None;
    }
    let visible = inner.config.enabled && !inner.fs_hidden && !inner.capture_failure;
    Some(NativeState {
        ignore_cursor: !visible || !inner.watchdog.capture || inner.last_sample.fullscreen,
        visible,
        level: native::overlay_level(),
        #[cfg(target_os = "macos")]
        collection_behavior: native::collection_behavior(inner.config.avoid_fullscreen),
        capture_excluded: inner.config.hide_from_screen_capture,
        bounds: inner.bound.clone(),
        #[cfg(target_os = "windows")]
        exclusions: Vec::new(),
        raised_siblings: [None; SIBLINGS.len()],
    })
}

#[derive(Clone, Copy, Debug)]
enum NativeChange<'a> {
    Configure,
    Passthrough(bool),
    Visible(bool),
    Level(i32),
    #[cfg(target_os = "macos")]
    CollectionBehavior(usize),
    ScreenCapture(bool),
    Bounds(&'a BoundDisplay),
    #[cfg(target_os = "windows")]
    CaptureArea(&'a BoundDisplay, &'a [SnowRect]),
    RaiseSibling(usize, SiblingHandle),
}

fn apply_native_state(
    desired: NativeState,
    applied: &mut Option<NativeState>,
    mut apply: impl FnMut(NativeChange<'_>) -> Result<(), String>,
) -> Result<(), String> {
    use NativeChange::*;
    let prev = applied.as_ref();
    let was_visible = prev.is_some_and(|state| state.visible);
    let showing = desired.visible && !was_visible;
    let bounds_changed = desired.bounds.as_ref().is_some_and(|bounds| {
        !prev.and_then(|state| state.bounds.as_ref()).is_some_and(|old| same_host(old, bounds))
    });
    #[cfg(target_os = "windows")]
    let capture_area_changed = bounds_changed || !prev.is_some_and(|state| state.exclusions == desired.exclusions);
    #[cfg(target_os = "macos")]
    let capture_area_changed = false;
    let acquiring = !desired.ignore_cursor
        && (showing || capture_area_changed || !prev.is_some_and(|state| !state.ignore_cursor));
    if was_visible && !desired.visible {
        apply(Visible(false))?;
    }
    if prev.is_none() {
        apply(Configure)?;
    }
    // Verify passthrough before revealing a hidden overlay, regardless of its cached value.
    if showing || (desired.ignore_cursor && !prev.is_some_and(|state| state.ignore_cursor)) {
        apply(Passthrough(true))?;
    }
    if !prev.is_some_and(|state| state.level == desired.level) {
        apply(Level(desired.level))?;
    }
    #[cfg(target_os = "macos")]
    if !prev.is_some_and(|state| state.collection_behavior == desired.collection_behavior) {
        apply(CollectionBehavior(desired.collection_behavior))?;
    }
    if bounds_changed {
        if let Some(bounds) = &desired.bounds {
            apply(Bounds(bounds))?;
        }
    }
    if (showing && desired.capture_excluded)
        || !prev.is_some_and(|state| state.capture_excluded == desired.capture_excluded)
    {
        apply(ScreenCapture(desired.capture_excluded))?;
    }
    if showing {
        apply(Visible(true))?;
    }
    for (index, sibling) in desired.raised_siblings.iter().copied().enumerate() {
        if let Some(handle) = sibling {
            if (showing && cfg!(target_os = "windows"))
                || !prev.is_some_and(|state| state.raised_siblings[index] == sibling)
            {
                apply(RaiseSibling(index, handle))?;
            }
        }
    }
    if acquiring {
        #[cfg(target_os = "windows")]
        if let Some(bounds) = &desired.bounds {
            apply(CaptureArea(bounds, &desired.exclusions))?;
        }
        apply(Passthrough(false))?;
    }
    *applied = Some(desired);
    Ok(())
}

fn native_handle<R: tauri::Runtime>(win: &WebviewWindow<R>) -> tauri::Result<usize> {
    #[cfg(target_os = "macos")]
    return win.ns_window().map(|ns| ns as usize);
    #[cfg(target_os = "windows")]
    return win.hwnd().map(|hwnd| hwnd.0 as usize);
}

fn sibling_handle<R: tauri::Runtime>(win: &WebviewWindow<R>) -> Option<SiblingHandle> {
    let raw = native_handle(win).ok()?;
    #[cfg(target_os = "macos")]
    return native::sibling_handle(raw);
    #[cfg(target_os = "windows")]
    return Some(raw);
}

// Call only in a main-thread transaction, with the inner state locked through presentation.
fn sync_window(
    app: &AppHandle,
    overlay: &mut OverlayInstance,
    sibling_levels: &mut SiblingLevels,
    inner: &mut Inner,
) -> Result<(), String> {
    if inner.capture_failure {
        return Ok(()); // The same HWND stays hidden until a new explicit request.
    }
    #[cfg(target_os = "windows")]
    let exclusions = if inner.watchdog.capture {
        inner.bound.as_ref().and_then(|host| native::taskbar_geometry(host).map(|geometry| (host, geometry.exclusions)))
            .filter(|(host, exclusions)| native::capture_pointer_allowed(host, exclusions))
            .map(|(_, exclusions)| exclusions)
    } else {
        None
    };
    #[cfg(target_os = "windows")]
    if inner.watchdog.capture && exclusions.is_none() {
        inner.watchdog.note_hit(false, false);
    }
    let Some(mut desired) = native_state(inner, overlay.created_generation) else {
        return Ok(());
    };
    #[cfg(target_os = "windows")]
    {
        desired.exclusions = exclusions.unwrap_or_default();
    }
    desired.raised_siblings = SIBLINGS.map(|label| {
        app.get_webview_window(label)
            .and_then(|win| sibling_handle(&win))
    });
    let raw = native_handle(&overlay.window).map_err(|err| err.to_string())?;
    apply_verified_native_state(inner, desired, &mut overlay.applied_native, |change| {
        let ok = match change {
            NativeChange::Configure => native::configure_overlay(raw),
            NativeChange::Passthrough(ignore) => native::set_overlay_passthrough(raw, ignore),
            NativeChange::Visible(visible) => native::set_overlay_visible(raw, visible),
            NativeChange::Level(level) => native::set_overlay_level(raw, level),
            #[cfg(target_os = "macos")]
            NativeChange::CollectionBehavior(behavior) => {
                native::set_collection_behavior(raw, behavior)
            }
            NativeChange::ScreenCapture(hide) => {
                #[cfg(target_os = "macos")]
                let verified = native::set_sharing_type(raw, native::sharing_type(hide));
                #[cfg(target_os = "windows")]
                let verified = native::set_capture_exclusion(raw, hide);
                verified
            }
            NativeChange::Bounds(bounds) => native::place_overlay(raw, bounds),
            #[cfg(target_os = "windows")]
            NativeChange::CaptureArea(host, exclusions) => native::set_capture_area(raw, host, exclusions),
            NativeChange::RaiseSibling(index, sibling) => sibling_levels.raise(index, sibling),
        };
        ok.then_some(())
            .ok_or_else(|| format!("snow native update failed: {change:?}"))
    })
}

fn apply_verified_native_state(
    inner: &mut Inner,
    desired: NativeState,
    applied: &mut Option<NativeState>,
    mut apply: impl FnMut(NativeChange<'_>) -> Result<(), String>,
) -> Result<(), String> {
    let mut affinity_failed = false;
    let result = apply_native_state(desired, applied, |change| {
        let NativeChange::ScreenCapture(hide) = change else { return apply(change) };
        #[cfg(target_os = "windows")]
        if !hide && !inner.screen_capture_hide.effective && !inner.affinity_uncertain {
            // A fresh ordinary window starts at WDA_NONE, even on old builds.
            return Ok(());
        }
        match apply(change) {
            Ok(()) => {
                inner.screen_capture_hide.effective = hide;
                #[cfg(target_os = "windows")]
                { inner.affinity_uncertain = false; }
                Ok(())
            }
            Err(err) => {
                affinity_failed = true;
                Err(err)
            }
        }
    });
    if affinity_failed {
        inner.capture_failed();
        let hidden = apply(NativeChange::Visible(false));
        let passthrough = apply(NativeChange::Passthrough(true));
        *applied = None;
        if hidden.is_ok() && passthrough.is_ok() {
            return Ok(());
        }
    }
    result
}

fn schedule_native_sync(app: &AppHandle, expected_gen: u64) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(state) = handle.try_state::<Arc<SnowState>>() {
            let mut life = lifecycle_lock(&state);
            if let Err(err) = sync_overlay_on_main(&handle, &state, &mut life, expected_gen) {
                eprintln!("{err}");
            }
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
    let (result, changed) = {
        let mut inner = lock(state);
        if inner.generation != expected_gen {
            return Ok(());
        }
        let before = (inner.watchdog.interactive, inner.watchdog.capture, inner.capture_view());
        preempt_interaction(&mut inner, Instant::now());
        let result = sync_window(app, overlay, &mut life.sibling_levels, &mut inner);
        let after = (inner.watchdog.interactive, inner.watchdog.capture, inner.capture_view());
        (result, before != after)
    };
    if let Err(err) = result {
        let cleanup = end_overlay(app, state, life, expected_gen, EndReason::Failed);
        return Err(failure_with_cleanup(err, cleanup));
    }
    if changed {
        emit_state(app, state, true, true, None);
    }
    Ok(())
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
        ReleaseKind::Escape => inner.watchdog.on_esc(now),
        ReleaseKind::Blur => inner.watchdog.on_blur(),
        ReleaseKind::Deadline if !inner.watchdog.on_hard_limit(now) => return false,
        ReleaseKind::Deadline => {}
    }
    before
}

fn preempt_interaction(inner: &mut Inner, now: Instant) -> bool {
    let kind = if take_escape() {
        ReleaseKind::Escape
    } else if inner.blurred.swap(false, Ordering::SeqCst) {
        ReleaseKind::Blur
    } else {
        ReleaseKind::Deadline
    };
    release_interactive(inner, kind, now)
}

fn check_interaction(app: &AppHandle, state: &SnowState, gen: u64, check_foreground: bool) {
    let released = {
        let mut inner = lock(state);
        if !inner.session_live(gen) {
            return;
        }
        let now = Instant::now();
        #[cfg(target_os = "windows")]
        if inner.watchdog.capture && !inner.bound.as_ref().is_some_and(|host| {
            native::capture_pointer_allowed(host, &inner.last_sample.interaction_exclusions)
        }) {
            inner.watchdog.note_hit(false, false);
            drop(inner);
            schedule_native_sync(app, gen);
            schedule_state_notice(app, gen, false, true);
            return;
        }
        preempt_interaction(&mut inner, now)
            || (check_foreground
                && inner.watchdog.interactive
                && inner.foreground.update(native::foreground())
                && release_interactive(&mut inner, ReleaseKind::Blur, now))
    };
    if released {
        schedule_native_sync(app, gen);
        schedule_state_notice(app, gen, true, true);
    }
}

fn guard_loop(app: AppHandle, state: Arc<SnowState>, gen: u64) {
    while lock(&state).session_live(gen) {
        std::thread::park_timeout(Duration::from_millis(20));
        check_interaction(&app, &state, gen, true);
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
    let _ = take_escape();
    let host = resolve_host(app, None).ok_or_else(|| "无法定位飘雪显示器".to_string())?;
    let sample = sample_platform(&host);
    let now = Instant::now();
    let blurred = {
        let mut inner = lock(state);
        inner.accept_sample(host.clone(), sample, now, now_ms());
        Arc::clone(&inner.blurred)
    };
    let builder = WebviewWindowBuilder::new(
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
    .accept_first_mouse(true)
    .focused(false)
    .focusable(false)
    .visible(false);
    #[cfg(target_os = "windows")]
    let builder = {
        let main = app.get_webview_window("main").ok_or("Missing main window for snow overlay class")?;
        let main_raw = native_handle(&main).map_err(|e| e.to_string())?;
        builder.window_classname(native::register_overlay_class(main_raw)?)
    };
    let win = builder.build().map_err(|err| format!("无法创建飘雪层: {err}"))?;
    let (did_destroy, destroyed) = watch::channel(false);
    let app_handle = app.clone();
    win.on_window_event(move |event| match event {
        tauri::WindowEvent::Destroyed => {
            if let Some(state) = app_handle.try_state::<Arc<SnowState>>() {
                let mut life = lifecycle_lock(&state);
                if let Err(err) = end_overlay(
                    &app_handle,
                    &state,
                    &mut life,
                    created_generation,
                    EndReason::Destroyed,
                ) {
                    eprintln!("{err}");
                }
            }
            did_destroy.send_replace(true);
        }
        tauri::WindowEvent::Focused(false) => {
            // Native style changes may dispatch focus messages synchronously.
            blurred.store(true, Ordering::SeqCst);
        }
        _ => {}
    });
    let mut overlay = OverlayInstance {
        window: win,
        created_generation,
        destroyed,
        applied_native: None,
        poll: None,
        guard: None,
    };
    let ready = {
        let mut inner = lock(state);
        sync_window(app, &mut overlay, &mut life.sibling_levels, &mut inner)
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
    let ended = lock(state).end_generation(created_generation);
    let Some(streams) = ended else {
        // A failed destroy leaves the exact old instance even after its session ends.
        return if reason == EndReason::Destroyed {
            retire_overlay(app, life, created_generation, false)
        } else {
            Ok(())
        };
    };
    *GUARD_THREAD.lock().unwrap_or_else(|err| err.into_inner()) = None;
    let closed = retire_overlay(app, life, created_generation, reason != EndReason::Destroyed);
    emit_state(app, state, true, true, Some(streams));
    closed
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

    fn restore_siblings(
        app: &AppHandle<impl tauri::Runtime>,
        levels: &mut SiblingLevels,
    ) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        {
            let mut errors = Vec::new();
            for (label, record) in SIBLINGS.into_iter().zip(&mut levels.raised) {
                if let Some(raised) = *record {
                    match Self::restore_sibling(app, label, raised) {
                        Ok(()) => *record = None,
                        Err(err) => errors.push(format!(
                            "snow sibling level restore failed: {label}: {err}"
                        )),
                    }
                }
            }
            if !errors.is_empty() {
                return Err(errors.join("; "));
            }
        }
        #[cfg(target_os = "windows")]
        let _ = (app, levels);
        Ok(())
    }

    #[cfg(target_os = "macos")]
    fn restore_sibling(
        app: &AppHandle<impl tauri::Runtime>,
        label: &str,
        raised: RaisedSibling,
    ) -> Result<(), &'static str>;
}

impl OverlayWindow for WebviewWindow {
    fn is_registered(&self) -> bool {
        self.app_handle().get_webview_window(self.label()).is_some()
    }

    fn force_passthrough(&self) {
        if let Ok(raw) = native_handle(self) {
            let _ = native::set_overlay_passthrough(raw, true);
        }
    }

    fn hide(&self) {
        if let Ok(raw) = native_handle(self) {
            let _ = native::set_overlay_visible(raw, false);
        }
    }

    fn destroy(&self) -> Result<(), String> {
        WebviewWindow::destroy(self).map_err(|err| format!("无法销毁飘雪层: {err}"))
    }

    #[cfg(target_os = "macos")]
    fn restore_sibling(
        app: &AppHandle<impl tauri::Runtime>,
        label: &str,
        raised: RaisedSibling,
    ) -> Result<(), &'static str> {
        let Some(win) = app.get_webview_window(label) else {
            return Ok(());
        };
        let window = sibling_handle(&win).ok_or("could not read window identity")?;
        raised.restore(
            window,
            || native::window_level(window.raw),
            |level| native::set_window_level(window.raw, level),
        )
    }
}

// Retirement runs on the main thread, including when initiated by the Destroyed event.
fn retire_overlay<W: OverlayWindow>(
    app: &AppHandle<impl tauri::Runtime>,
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
    let destroy = (request_destroy && win.is_registered()).then(|| {
        win.force_passthrough();
        win.hide();
        win.destroy()
    });
    let restored = W::restore_siblings(app, &mut life.sibling_levels);
    let wait_for_window = match destroy {
        Some(Ok(())) => true,
        // A failed enqueue may never deliver Destroyed; keep the old instance.
        Some(Err(err)) if win.is_registered() => {
            return Err(failure_with_cleanup(err, restored));
        }
        _ => false,
    };
    let overlay = life.overlay.take().expect("matching overlay is present");
    life.retiring = Some(retirement_barrier(
        wait_for_window.then_some(overlay.destroyed),
        [overlay.poll, overlay.guard],
    ));
    restored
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
    persist: bool,
    capture_requested: bool,
    change: impl Fn(&SnowSceneConfig) -> SnowSceneConfig + Send + Sync + 'static,
) -> Result<SnowSceneConfig, String> {
    let change = Arc::new(change);
    loop {
        let state = Arc::clone(state);
        let change = Arc::clone(&change);
        match on_main(app, move |app| {
            commit_on_main(app, &state, persist, capture_requested, change.as_ref())
        })
        .await?
        {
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
    persist: bool,
    capture_requested: bool,
    change: &impl Fn(&SnowSceneConfig) -> SnowSceneConfig,
) -> ConfigCommit {
    commit_lifecycle(
        app,
        state,
        &mut lifecycle_lock(state),
        change,
        persist.then_some(save_state_config),
        capture_requested,
        |life, gen| create_overlay(app, state, life, gen),
        |life, gen| sync_overlay_on_main(app, state, life, gen),
    )
}

pub(crate) fn restore_on_startup(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<Arc<SnowState>>();
    restore_enabled(&state, || {
        commit_on_main(app, &state, false, false, &SnowSceneConfig::clone)
    })
}

fn restore_enabled(state: &SnowState, start: impl FnOnce() -> ConfigCommit) -> Result<(), String> {
    if !lock(state).config.enabled {
        return Ok(());
    }
    match start() {
        ConfigCommit::Done(result, _) => result.map(|_| ()),
        ConfigCommit::Wait(_) => Err("snow overlay is retiring during startup".into()),
    }
}

fn commit_lifecycle<W: OverlayWindow>(
    app: &AppHandle<impl tauri::Runtime>,
    state: &SnowState,
    life: &mut Lifecycle<W>,
    change: &impl Fn(&SnowSceneConfig) -> SnowSceneConfig,
    save: Option<impl Fn(&SnowSceneConfig) -> Result<(), String>>,
    capture_requested: bool,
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
        if let Err(err) = retire_overlay(app, life, old.created_generation, true) {
            return ConfigCommit::Done(Err(err), life.retiring.clone());
        }
        if let Some(closed) = &life.retiring {
            return ConfigCommit::Wait(closed.clone());
        }
    }
    let result = (|| {
        // A sibling restore can outlive the overlay that raised it.
        if life.overlay.is_none() {
            W::restore_siblings(app, &mut life.sibling_levels)?;
        }
        let (mut next, previous, active, support, blocked) = {
            let inner = lock(state);
            (
                change(&inner.config), inner.config.clone(), inner.active,
                inner.screen_capture_hide.support, inner.capture_failure,
            )
        };
        next.interactive_mode = false;
        let enabling = next.enabled && !active;
        let disabling = !next.enabled && (previous.enabled || active);
        let capture_changed = next.hide_from_screen_capture != previous.hide_from_screen_capture;
        let retry_capture = capture_requested || capture_changed || enabling;
        if support != "supported" && next.hide_from_screen_capture {
            return Err("当前系统不支持雪景录屏隐藏".into());
        }
        // A running/starting overlay must verify a protection change before it goes to disk.
        let defer_save = next.enabled && retry_capture && (next.hide_from_screen_capture || active || blocked);
        if let Some(save) = &save {
            if !defer_save {
                let mut disk = next.clone();
                if blocked && !retry_capture { disk.enabled = false; }
                save(&disk)?;
            }
        }
        let gen = {
            let mut inner = lock(state);
            inner.config = next;
            if retry_capture || disabling {
                inner.capture_failure = false;
            }
            if enabling {
                inner.generation = inner.generation.wrapping_add(1);
                inner.watchdog.release();
            }
            // Stay hidden until the first fullscreen sample if protection is enabled.
            inner.fs_hidden = inner.config.avoid_fullscreen
                && (inner.surfaces.last.is_none() || inner.last_sample.fullscreen);
            inner.generation
        };
        let transition = if enabling {
            create(life, gen).map_err(|err| {
                let cleanup = end_overlay(app, state, life, gen, EndReason::Failed);
                failure_with_cleanup(err, cleanup)
            })
        } else if disabling {
            end_overlay(app, state, life, gen, EndReason::Disabled)?;
            return Ok(snapshot(state));
        } else if active {
            sync(life, gen)
        } else {
            Ok(())
        };
        if let Err(err) = transition {
            let disk = {
                let mut inner = lock(state);
                if defer_save && !inner.capture_failure {
                    inner.config.hide_from_screen_capture = previous.hide_from_screen_capture;
                }
                inner.config.clone()
            };
            return Err(match &save {
                Some(save) => failure_with_cleanup(err, save(&disk)),
                None => err,
            });
        }
        let capture_failed = lock(state).capture_failure;
        emit_state(app, state, true, true, None);
        if defer_save {
            if capture_failed {
                let err = "系统未能验证录屏隐藏，雪层已隐藏。".to_string();
                return Err(if let Some(save) = &save {
                    let mut safe = previous;
                    safe.enabled = false;
                    safe.interactive_mode = false;
                    safe.hide_from_screen_capture = snapshot(state).hide_from_screen_capture;
                    failure_with_cleanup(err, save(&safe))
                } else { err });
            }
            if let Some(save) = &save {
                save(&snapshot(state))?;
            }
        }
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
        screen_capture_hide: inner.capture_view(),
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
    let (config, env, streams, pet_change) = {
        let mut inner = lock(state);
        let active = inner.pet_snow_active();
        let changed = inner.last_pet_snow.replace(active) != Some(active);
        (
            config.then(|| view(&inner.config, inner.watchdog.interactive)),
            env.then(|| env_event(&inner, &inner.last_sample)),
            retiring.unwrap_or_else(|| inner.streams.clone()),
            changed.then_some(active),
        )
    };
    if let Some(active) = pet_change {
        let _ = app.emit_to("main", "pet-snow-active", active);
    }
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

fn empty_env(inner: &Inner) -> SnowEnvironmentDto {
    SnowEnvironmentDto {
        fullscreen_active: false,
        battery_saver_active: false,
        effective_save_battery: false,
        interactive_mode: false,
        capture_active: false,
        screen_capture_hide: inner.capture_view(),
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
        screen_capture_hide: inner.capture_view(),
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

fn with_environment<R: tauri::Runtime, T>(
    app: &AppHandle<R>,
    state: &SnowState,
    read: impl FnOnce(&Inner, Option<&BoundDisplay>, &PlatformSample) -> T,
) -> T {
    {
        let inner = lock(state);
        if inner.surfaces.last.is_some() {
            return read(&inner, inner.bound.as_ref(), &inner.last_sample);
        }
    }
    let host = resolve_host(app, None);
    let sample = host.as_ref().map(sample_platform).unwrap_or_default();
    let inner = lock(state);
    if inner.surfaces.last.is_some() {
        read(&inner, inner.bound.as_ref(), &inner.last_sample)
    } else {
        read(&inner, host.as_ref(), &sample)
    }
}

impl SnowSurfacesEvent {
    fn from_sample(
        host: Option<&BoundDisplay>,
        sample: &PlatformSample,
        ts_ms: u64,
        space_switched: bool,
        moving: bool,
    ) -> Self {
        Self {
            ts_ms,
            screen_w: host.map_or(0.0, |host| host.screen_w),
            screen_h: host.map_or(0.0, |host| host.screen_h),
            scale_factor: host.map_or(1.0, |host| host.scale),
            work_area_top: host.map_or(0.0, |host| host.work_area_top),
            space_switched,
            moving,
            fullscreen_active: sample.fullscreen,
            interaction_exclusions: sample.interaction_exclusions.clone(),
            dock: sample.dock.clone(),
            windows: sample.windows.clone(),
            occluders: sample.occluders.clone(),
        }
    }
}

fn scene_snapshot<R: tauri::Runtime>(app: &AppHandle<R>, state: &SnowState) -> SnowStateDto {
    with_environment(app, state, |inner, host, sample| {
        let surfaces = inner.surfaces.last.clone().unwrap_or_else(|| {
            SnowSurfacesEvent::from_sample(host, sample, now_ms(), false, false)
        });
        SnowStateDto {
            config: view(&inner.config, inner.watchdog.interactive),
            active: inner.active,
            env: SnowSceneEnvironment {
                platform: platform_name(),
                screen_w: surfaces.screen_w,
                screen_h: surfaces.screen_h,
                dpr: surfaces.scale_factor,
                reduced_motion: sample.reduced_motion,
                low_power: sample.battery_saver,
                screen_capture_hide: inner.capture_view(),
            },
            surfaces,
        }
    })
}

#[derive(Default)]
struct SurfaceTracker {
    last: Option<SnowSurfacesEvent>,
    drag_until: Option<Instant>,
}

impl SurfaceTracker {
    fn moving(&self, now: Instant) -> bool {
        self.drag_until.is_some_and(|until| now < until)
    }

    fn update(
        &mut self,
        host: &BoundDisplay,
        sample: &PlatformSample,
        host_changed: bool,
        now: Instant,
        ts_ms: u64,
    ) -> Option<SnowSurfacesEvent> {
        let mut space_switched = false;
        if let Some(old) = &self.last {
            let changed = old.windows != sample.windows || old.occluders != sample.occluders;
            if changed {
                self.drag_until = Some(now + DRAG_BOOST);
                space_switched = sample
                    .windows
                    .iter()
                    .filter(|window| {
                        old.windows.iter().any(|prev| {
                            prev.id == window.id
                                && ((prev.x - window.x).abs() > 200.0
                                    || (prev.y - window.y).abs() > 200.0)
                        })
                    })
                    .take(3)
                    .count()
                    == 3;
            }
            if !host_changed
                && !changed
                && old.work_area_top == host.work_area_top
                && old.dock == sample.dock
                && old.interaction_exclusions == sample.interaction_exclusions
                && old.fullscreen_active == sample.fullscreen
                && old.moving == self.moving(now)
            {
                return None;
            }
        }
        let next = SnowSurfacesEvent::from_sample(
            Some(host),
            sample,
            ts_ms,
            space_switched,
            self.moving(now),
        );
        self.last = Some(next.clone());
        Some(next)
    }
}

impl Inner {
    fn accept_sample(
        &mut self,
        host: BoundDisplay,
        mut sample: PlatformSample,
        now: Instant,
        ts_ms: u64,
    ) -> TickOutcome {
        if cfg!(target_os = "windows") && self.config.desktop_icon_space != 0 {
            let mode = self.config.desktop_icon_space;
            let w = (host.screen_w * 0.22).floor().min(288.0);
            if w > 0.0 {
                if mode & 1 != 0 {
                    sample.interaction_exclusions.push(SnowRect { x: 0.0, y: 0.0, w, h: host.screen_h });
                }
                if mode & 2 != 0 {
                    sample.interaction_exclusions.push(SnowRect { x: host.screen_w - w, y: 0.0, w, h: host.screen_h });
                }
            }
        }
        let host_changed = !self.bound.as_ref().is_some_and(|old| same_host(old, &host));
        let before_interactive = self.watchdog.interactive;
        let before_capture = self.watchdog.capture;
        let capture_area_changed = self.last_sample.interaction_exclusions != sample.interaction_exclusions;
        let switched = self.foreground.update(sample.foreground);
        if switched || (host_changed && self.bound.is_some()) {
            self.watchdog.on_blur();
        }
        if sample.fullscreen {
            self.watchdog.on_fullscreen();
        } else {
            self.watchdog.fullscreen = false;
        }
        let hide = sample.fullscreen && self.config.avoid_fullscreen;
        let visibility_changed = hide != self.fs_hidden;
        self.fs_hidden = hide;
        let surfaces = self
            .surfaces
            .update(&host, &sample, host_changed, now, ts_ms);
        self.bound = Some(host);
        self.last_sample = sample;
        let sig = EnvSig {
            reduced_motion: self.last_sample.reduced_motion,
            fullscreen: self.last_sample.fullscreen,
            battery: self.last_sample.battery_saver,
            effective: save_battery_active(self),
            interactive: self.watchdog.interactive,
            capture: self.watchdog.capture,
            surfaces: self.last_sample.windows.len() as u32,
            dock: self.last_sample.dock.is_some(),
        };
        let emit_env = self.last_env.replace(sig) != Some(sig);
        TickOutcome {
            surfaces,
            emit_env,
            emit_config: self.watchdog.interactive != before_interactive,
            sync_native: host_changed
                || visibility_changed
                || (self.watchdog.capture && capture_area_changed)
                || self.watchdog.capture != before_capture,
        }
    }
}

fn poll_loop(app: AppHandle, state: Arc<SnowState>, gen: u64) {
    while lock(&state).session_live(gen) {
        check_interaction(&app, &state, gen, false);
        let started = Instant::now();
        let _ = catch_unwind(AssertUnwindSafe(|| poll_tick(&app, &state, gen)));
        let Some(interval) = current_interval(&state, gen, started) else {
            break;
        };
        std::thread::park_timeout(interval.saturating_sub(started.elapsed()));
    }
}

fn save_battery_active(inner: &Inner) -> bool {
    inner.config.save_battery
        || (inner.config.auto_battery_saver && inner.last_sample.battery_saver)
}

fn current_interval(state: &SnowState, gen: u64, now: Instant) -> Option<Duration> {
    let inner = lock(state);
    if !inner.session_live(gen) {
        return None;
    }
    if inner.surfaces.moving(now) {
        return Some(DRAG_INTERVAL);
    }
    Some(Duration::from_millis(if inner.fs_hidden {
        500
    } else if save_battery_active(&inner) {
        83
    } else {
        50
    }))
}

fn poll_tick(app: &AppHandle, state: &SnowState, gen: u64) {
    let last_host = {
        let inner = lock(state);
        if !inner.session_live(gen) {
            return;
        }
        inner.bound.clone()
    };
    let Some(host) = resolve_host(app, last_host.as_ref()).or(last_host) else {
        return;
    };
    let sample = sample_platform(&host);
    let outcome = {
        let mut inner = lock(state);
        if !inner.session_live(gen) {
            return;
        }
        inner.accept_sample(host, sample, Instant::now(), now_ms())
    };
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
        if !inner.active || inner.fs_hidden || inner.capture_failure {
            return;
        }
        let (x, y) = local(x, y, bound);
        let inside = x >= 0.0 && y >= 0.0 && x < bound.screen_w && y < bound.screen_h;
        #[cfg(target_os = "windows")]
        if release_at_exclusion(&mut inner, x, y, inside) {
            let gen = inner.generation;
            inner.last_pointer = None;
            drop(inner);
            schedule_native_sync(app, gen);
            schedule_state_notice(app, gen, false, true);
            return;
        }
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

#[cfg(any(target_os = "windows", test))]
fn release_at_exclusion(inner: &mut Inner, x: f64, y: f64, inside: bool) -> bool {
    if inner.watchdog.capture && (!inside ||
        inner.last_sample.interaction_exclusions.iter().any(|rect| rect.contains(x, y)))
    {
        inner.watchdog.note_hit(false, false);
        return true;
    }
    false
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
        check_interaction(app, &state, gen, false);
    }
}

#[tauri::command]
pub(crate) fn get_pet_snow_active<R: tauri::Runtime>(
    window: tauri::Window<R>,
    state: State<'_, Arc<SnowState>>,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("pet snow state is only available to the desktop pet".into());
    }
    Ok(lock(state.as_ref()).pet_snow_active())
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
pub(crate) fn snow_get_state<R: tauri::Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    state: State<'_, Arc<SnowState>>,
) -> Result<SnowStateDto, String> {
    authorize(SnowCmd::GetConfig, window.label(), false)?;
    Ok(scene_snapshot(&app, state.as_ref()))
}

#[tauri::command]
pub(crate) fn subscribe_snow_stream<R: tauri::Runtime>(
    window: tauri::Window<R>,
    channel: Channel<SnowStreamEvent>,
    state: State<'_, Arc<SnowState>>,
) -> Result<(), String> {
    let (previous, initial) = {
        let mut inner = lock(&state);
        match window.label() {
            "snow-overlay" if inner.active && inner.config.enabled => (
                inner.streams.overlay.replace(channel.clone()),
                inner.surfaces.last.clone(),
            ),
            "snow-panel" if !inner.panel_closing => {
                (inner.streams.panel.replace(channel.clone()), None)
            }
            label => return Err(format!("unauthorized snow stream caller: {label}")),
        }
    };
    drop(previous);
    if let Some(initial) = initial {
        let _ = channel.send(SnowStreamEvent::Surfaces(initial));
    }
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
    commit_config(&app, &state, true, false, move |current| {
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
    commit_config(&app, &state, true, patch.hide_from_screen_capture.is_some(), move |current| {
        apply_patch(current, &patch)
    })
    .await
}

fn config_request(body: &InvokeBody) -> Result<(SnowSceneConfigPatch, bool), String> {
    let InvokeBody::Json(Value::Object(fields)) = body else {
        return Err("snow config expects a JSON object".into());
    };
    let commit = match fields.get("commit") {
        None => true,
        Some(commit) => commit.as_bool().ok_or("commit must be a boolean")?,
    };
    let patch = if let Some(patch) = fields.get("patch") {
        if !patch.is_object() {
            return Err("patch must be an object".into());
        }
        patch.clone()
    } else {
        let mut fields = fields.clone();
        fields.remove("commit");
        Value::Object(fields)
    };
    let patch = serde_json::from_value(patch).map_err(|err| err.to_string())?;
    Ok((patch, commit))
}

#[tauri::command]
pub(crate) async fn snow_set_config(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<SnowState>>,
    request: Request<'_>,
) -> Result<SnowSceneConfig, String> {
    authorize(SnowCmd::UpdateConfig, window.label(), false)?;
    let (patch, commit) = config_request(request.body())?;
    commit_config(&app, &state, commit, patch.hide_from_screen_capture.is_some(), move |current| {
        apply_patch(current, &patch)
    })
    .await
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
    if lock(state).panel_closing {
        return Err("飘雪面板正在关闭".into());
    }
    let pos = crate::compute_side_window_pos(app, PANEL_W, PANEL_H, 12.0, 0.0);
    if let Some(win) = app.get_webview_window("snow-panel") {
        if let Some(pos) = pos {
            let _ = win.set_position(tauri::PhysicalPosition::new(pos.phys_x, pos.phys_y));
        }
        prepare_sibling(app, &win);
        let _ = win.show();
        let _ = win.set_focus();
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
    prepare_sibling(app, &win);
    let _ = win.show();
    let _ = win.set_focus();
    emit_state(app, state, true, true, None);
    Ok(())
}

pub(crate) fn prepare_sibling(app: &AppHandle, win: &WebviewWindow) {
    let Some(index) = SIBLINGS.iter().position(|&label| label == win.label()) else {
        return;
    };
    let state = app.state::<Arc<SnowState>>();
    let life = &mut *lifecycle_lock(&state);
    let Some(overlay) = life.overlay.as_mut() else {
        return;
    };
    let gen = overlay.created_generation;
    if !lock(&state).session_live(gen) {
        return;
    }
    if let Some(window) = sibling_handle(win) {
        if life.sibling_levels.raise(index, window) {
            if let Some(applied) = overlay.applied_native.as_mut() {
                applied.raised_siblings[index] = Some(window);
            }
            return;
        }
    }
    if let Err(err) = end_overlay(app, &state, life, gen, EndReason::Failed) {
        eprintln!("{err}");
    }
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
    snow_action(app, window, state, action)
}

#[tauri::command]
pub(crate) fn snow_action(
    app: AppHandle,
    window: WebviewWindow,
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
pub async fn set_snow_interactive(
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
    if hover_hit.is_some() {
        authorize(SnowCmd::HoverHit, window.label(), false)?;
    }
    update_interaction(&app, &state, window, enabled, hover_hit).await
}

#[tauri::command]
pub(crate) async fn snow_set_hover_hit(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<SnowState>>,
    hit: bool,
) -> Result<SnowInteractiveStatus, String> {
    authorize(SnowCmd::HoverHit, window.label(), false)?;
    update_interaction(&app, &state, window, None, Some(hit)).await
}

async fn update_interaction(
    app: &AppHandle,
    state: &Arc<SnowState>,
    caller: WebviewWindow,
    enabled: Option<bool>,
    hit: Option<bool>,
) -> Result<SnowInteractiveStatus, String> {
    let gen = lock(state).generation;
    let state = Arc::clone(state);
    on_main(app, move |app| {
        let life = &mut *lifecycle_lock(&state);
        let mut inner = lock(&state);
        let mut status = SnowInteractiveStatus {
            interactive_mode: false,
            capture_active: false,
        };
        let Some(overlay) = life
            .overlay
            .as_mut()
            .filter(|overlay| overlay.created_generation == gen && inner.session_live(gen))
        else {
            return Ok(status);
        };
        if caller.label() == "snow-overlay"
            && (native_handle(&caller)
                .ok()
                .zip(native_handle(&overlay.window).ok())
                .map_or(true, |(caller, live)| caller != live))
        {
            return Ok(status);
        }
        let before = (inner.watchdog.interactive, inner.watchdog.capture);
        let now = Instant::now();
        let preempted = preempt_interaction(&mut inner, now);
        let visible = !inner.fs_hidden && !inner.capture_failure;
        let can_arm = visible
            && !inner.last_sample.fullscreen
            && may_reset_interactive_deadline(caller.label(), enabled == Some(true));
        let switched = (can_arm || inner.watchdog.interactive)
            && inner.foreground.update(native::foreground());
        if (switched && inner.watchdog.interactive) || enabled == Some(false) {
            inner.watchdog.on_blur();
        } else if can_arm && !preempted {
            inner.watchdog.arm(now);
        }
        if let Some(hit) = hit {
            inner.watchdog.note_hit(hit, visible);
        }
        preempt_interaction(&mut inner, Instant::now());
        // Read and apply the current generation's desired state under the same lock.
        let result = if !overlay.applied_native.as_ref().is_some_and(|applied| {
            native_state(&inner, gen)
                .is_some_and(|desired| applied.ignore_cursor == desired.ignore_cursor)
        }) {
            sync_window(app, overlay, &mut life.sibling_levels, &mut inner)
        } else {
            Ok(())
        };
        status.interactive_mode = inner.watchdog.interactive;
        status.capture_active = inner.watchdog.capture;
        drop(inner);
        if let Err(err) = result {
            let cleanup = end_overlay(app, &state, life, gen, EndReason::Failed);
            return Err(failure_with_cleanup(err, cleanup));
        }
        let changed = status.interactive_mode != before.0;
        if changed || status.capture_active != before.1 {
            emit_state(app, &state, changed, true, None);
        }
        Ok(status)
    })
    .await?
}

#[tauri::command]
pub fn get_snow_environment(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Arc<SnowState>>,
) -> Result<SnowEnvironmentDto, String> {
    authorize(SnowCmd::GetEnvironment, window.label(), false)?;
    Ok(with_environment(
        &app,
        state.as_ref(),
        |inner, host, sample| {
            host.map_or_else(|| empty_env(inner), |host| environment_from(host, sample, inner))
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::test::{get_ipc_response, mock_builder, MockRuntime, INVOKE_KEY};

    fn ipc(
        window: &tauri::WebviewWindow<MockRuntime>,
        command: &str,
        body: impl Into<InvokeBody>,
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

    fn test_host() -> BoundDisplay {
        BoundDisplay {
            phys_x: 2940.0,
            phys_y: 0.0,
            phys_w: 2940.0,
            phys_h: 1912.0,
            scale: 2.0,
            logical_x: 1470.0,
            logical_y: 0.0,
            screen_w: 1470.0,
            screen_h: 956.0,
            work_area_top: 33.0,
            bottom_reserved: 81.0,
            left_reserved: 0.0,
            right_reserved: 0.0,
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn desktop_icon_space_preserves_taskbar_exclusion_and_never_traps_icon_columns() {
        let cfg = apply_patch(&SnowSceneConfig::default(), &SnowSceneConfigPatch {
            desktop_icon_space: Some(3.0), ..Default::default()
        });
        assert_eq!(serde_json::to_value(&cfg).unwrap()["desktopIconSpace"], 3);
        let mut inner = Inner::new(cfg);
        let taskbar = SnowRect { x: 0.0, y: 875.0, w: 1470.0, h: 81.0 };
        let sample = || PlatformSample {
            interaction_exclusions: vec![taskbar.clone()],
            ..Default::default()
        };
        inner.accept_sample(test_host(), sample(), Instant::now(), 1);
        let protected = &inner.last_sample.interaction_exclusions;
        assert_eq!(protected.len(), 3);
        assert!(protected[0].contains(600.0, 900.0));
        assert!(protected[1].contains(100.0, 100.0));
        assert!(protected[2].contains(1400.0, 100.0));
        assert!(!protected.iter().any(|r| r.contains(735.0, 400.0)));
        inner.config.desktop_icon_space = 0;
        inner.accept_sample(test_host(), sample(), Instant::now(), 2);
        assert_eq!(inner.last_sample.interaction_exclusions, vec![taskbar]);
    }

    #[test]
    fn scene_state_ipc_has_first_frame_environment_and_exact_surface_shape() {
        let state = Arc::new(SnowState::from_config(SnowSceneConfig {
            enabled: true,
            ..Default::default()
        }));
        let host = test_host();
        let mut surfaces = SurfaceList::new();
        surfaces.record(4795, (119.0, 33.0, 1129.0, 842.0), true);
        let mut sample = surfaces.finish();
        sample.battery_saver = true;
        sample.reduced_motion = true;
        sample.dock = dock_surface(
            (80.0, 869.0, 1309.0, 81.0),
            DockSide::Bottom,
            host.screen_h,
            16.0,
        );
        {
            let mut inner = lock(&state);
            inner.active = true;
            inner.screen_capture_hide = ScreenCaptureHide::supported();
            inner.accept_sample(host, sample, Instant::now(), 123);
        }
        let app = mock_builder()
            .manage(state)
            .invoke_handler(crate::restrict_snow_invokes(tauri::generate_handler![
                snow_get_state
            ]))
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let response = ipc(
            &mock_window(&app, "snow-overlay"),
            "snow_get_state",
            json!({}),
        )
        .unwrap();
        assert_eq!(
            response,
            json!({
                "config": SnowSceneConfig { enabled: true, ..Default::default() },
                "active": true,
                "env": {
                    "platform": platform_name(), "screenW": 1470.0, "screenH": 956.0,
                    "dpr": 2.0, "reducedMotion": true, "lowPower": true,
                    "screenCaptureHide": {"support": "supported", "effective": false, "reason": null}
                },
                "surfaces": {
                    "tsMs": 123, "screenW": 1470.0, "screenH": 956.0, "scaleFactor": 2.0,
                    "workAreaTop": 33.0, "spaceSwitched": false, "moving": false, "fullscreenActive": false,
                    "dock": {"x": 80.0, "y": 869.0, "w": 1309.0, "h": 81.0, "side": "bottom",
                             "bottomGap": 6.0, "cornerRadius": 16.0},
                    "windows": [{"id": 4795, "x": 119.0, "y": 33.0, "w": 1129.0, "h": 842.0, "zOrder": 0}],
                    "occluders": [{"x": 119.0, "y": 33.0, "w": 1129.0, "h": 842.0, "zOrder": 0}],
                    "interactionExclusions": []
                }
            })
        );
    }

    #[test]
    fn config_preview_streams_without_saving_and_commit_carries_sanitized_preferences() {
        let app = tauri::test::mock_app();
        let state = SnowState::from_config(SnowSceneConfig::default());
        lock(&state).screen_capture_hide = ScreenCaptureHide::supported();
        let events = Arc::new(Mutex::new(Vec::<Value>::new()));
        let received = Arc::clone(&events);
        lock(&state).streams.panel = Some(Channel::new(move |body| {
            received.lock().unwrap().push(body.deserialize().unwrap());
            Ok(())
        }));
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("snow-scene.json");
        save_config_at(&path, &SnowSceneConfig::default()).unwrap();
        let original = std::fs::read(&path).unwrap();
        let write = |next: &SnowSceneConfig| save_config_at(&path, next);
        let mut life = Lifecycle::<WebviewWindow> {
            overlay: None,
            retiring: None,
            sibling_levels: SiblingLevels::default(),
        };
        let mut change = |body: Value| {
            let (patch, commit) = config_request(&body.into()).unwrap();
            let result = commit_lifecycle(
                app.handle(),
                &state,
                &mut life,
                &|cfg| apply_patch(cfg, &patch),
                commit.then_some(&write),
                patch.hide_from_screen_capture.is_some(),
                |_, _| panic!("scene disabled"),
                |_, _| panic!("scene inactive"),
            );
            assert!(matches!(result, ConfigCommit::Done(Ok(_), None)));
        };
        change(
            json!({"patch": {"targetFlakes": 850, "hideFromScreenCapture": true, "interactiveMode": true},
                      "commit": false}),
        );
        assert_eq!(std::fs::read(&path).unwrap(), original);
        assert_eq!(snapshot(&state).target_flakes, 850);
        assert_eq!(
            events.lock().unwrap()[0]["payload"]["hideFromScreenCapture"],
            true
        );
        change(json!({"windBias": 4.0}));
        let saved = load_config_at(&path);
        assert_eq!(saved.target_flakes, 850);
        assert_eq!(saved.wind_bias, 1.0);
        assert!(saved.hide_from_screen_capture && !saved.interactive_mode);
        change(json!({"hideFromScreenCapture": false, "commit": false}));
        assert!(!snapshot(&state).hide_from_screen_capture);
        assert!(load_config_at(&path).hide_from_screen_capture);
        assert!(config_request(&json!({"commit": "false"}).into()).is_err());
        assert!(config_request(&json!({"patch": null}).into()).is_err());
        assert!(
            config_request(&json!({"patch": {"hideFromScreenCapture": "true"}}).into()).is_err()
        );
        std::fs::write(&path, br#"{"hideFromScreenCapture": "true"}"#).unwrap();
        assert!(!load_config_at(&path).hide_from_screen_capture);
    }

    #[test]
    fn pet_snow_is_one_bit_main_only_and_obeys_live_motion_and_capture_guards() {
        let state = Arc::new(SnowState::from_config(SnowSceneConfig {
            enabled: true, ..Default::default()
        }));
        let app = mock_builder()
            .manage(state.clone())
            .invoke_handler(crate::restrict_snow_invokes(tauri::generate_handler![get_pet_snow_active]))
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let main = mock_window(&app, "main");
        let read = || ipc(&main, "get_pet_snow_active", json!({})).unwrap();
        assert_eq!(read(), false);
        for label in ["pet-menu", "snow-panel", "snow-overlay", "updater"] {
            assert!(ipc(&mock_window(&app, label), "get_pet_snow_active", json!({})).is_err());
        }
        let tick = |sample| lock(&state).accept_sample(test_host(), sample, Instant::now(), 1);
        lock(&state).active = true;
        assert_eq!(read(), false); // no platform sample yet
        tick(PlatformSample::default());
        assert_eq!(read(), true);
        assert!(tick(PlatformSample { reduced_motion: true, ..Default::default() }).emit_env);
        assert_eq!(read(), false);
        assert!(tick(PlatformSample::default()).emit_env);
        assert_eq!(read(), true);
        tick(PlatformSample { fullscreen: true, ..Default::default() });
        assert_eq!(read(), false);
        tick(PlatformSample { battery_saver: true, ..Default::default() });
        assert_eq!(read(), false);
        tick(PlatformSample::default());
        lock(&state).config.hide_from_screen_capture = true;
        assert_eq!(read(), false);
        lock(&state).config.hide_from_screen_capture = false;
        assert_eq!(read(), true);
        lock(&state).capture_failure = true;
        assert_eq!(read(), false);
        lock(&state).capture_failure = false;
        lock(&state).config.enabled = false;
        assert_eq!(read(), false);
    }

    #[test]
    fn snow_open_attribution_is_rejected_for_snow_windows() {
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
        for label in ["snow-panel", "snow-overlay"] {
            let window = mock_window(&app, label);
            for body in [
                json!({}),
                json!({"url": "https://github.com/zeyu-snowtale/SnowTale"}),
            ] {
                assert_eq!(
                    ipc(&window, "snow_open_attribution", body),
                    Err(json!(format!(
                        "permission denied: {label} cannot invoke snow_open_attribution"
                    )))
                );
            }
        }
    }

    #[test]
    fn cold_start_activates_only_the_saved_opt_in_without_arming_or_rewriting() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("snow-scene.json");
        let persisted = br#"{"enabled": true, "interactiveMode": true}"#;
        std::fs::write(&path, persisted).unwrap();
        let app = tauri::test::mock_app();
        for succeeds in [true, false] {
            let state = SnowState::from_config(load_config_at(&path));
            let mut life = Lifecycle::<WebviewWindow> {
                overlay: None,
                retiring: None,
                sibling_levels: SiblingLevels::default(),
            };
            let result = restore_enabled(&state, || {
                commit_lifecycle(
                    app.handle(),
                    &state,
                    &mut life,
                    &SnowSceneConfig::clone,
                    None::<fn(&SnowSceneConfig) -> Result<(), String>>,
                    false,
                    |_, gen| {
                        let mut inner = lock(&state);
                        assert_eq!(gen, 1);
                        assert!(
                            inner.config.enabled
                                && !inner.config.interactive_mode
                                && !inner.watchdog.interactive
                        );
                        if succeeds {
                            inner.active = true;
                            Ok(())
                        } else {
                            Err("no native window".into())
                        }
                    },
                    |_, _| panic!("startup must create the overlay"),
                )
            });
            assert_eq!(result.is_ok(), succeeds);
            let inner = lock(&state);
            assert_eq!((inner.config.enabled, inner.active), (succeeds, succeeds));
            assert!(!inner.watchdog.interactive && !inner.watchdog.capture);
            assert_eq!(std::fs::read(&path).unwrap(), persisted);
        }
        let disabled = SnowState::from_config(SnowSceneConfig::default());
        restore_enabled(&disabled, || panic!("disabled scene must not boot")).unwrap();
    }

    #[test]
    fn surface_updates_boost_for_800ms_and_idleness_never_sends_heartbeats() {
        let state = SnowState::from_config(SnowSceneConfig {
            enabled: true,
            ..Default::default()
        });
        let host = test_host();
        let start = Instant::now();
        let delta = Duration::from_millis(50);
        let mut surfaces = SurfaceList::new();
        surfaces.record(1, (10.0, 30.0, 120.0, 80.0), true);
        let mut sample = surfaces.finish();
        lock(&state).active = true;
        let tick =
            |sample, elapsed| lock(&state).accept_sample(host.clone(), sample, start + elapsed, 1);
        let first = tick(sample.clone(), Duration::ZERO);
        assert!(first.sync_native && !first.surfaces.unwrap().moving);
        let steady = tick(sample.clone(), delta);
        assert!(steady.surfaces.is_none() && !steady.sync_native && !steady.emit_env);
        sample.windows[0].h += 4.0;
        let moving = tick(sample.clone(), delta * 2);
        assert!(moving.surfaces.unwrap().moving && !moving.sync_native);
        assert_eq!(
            current_interval(&state, 0, start + delta * 2),
            Some(Duration::from_millis(16))
        );
        let almost = delta * 2 + DRAG_BOOST - Duration::from_millis(1);
        assert!(tick(sample.clone(), almost).surfaces.is_none());
        let stop = tick(sample.clone(), delta * 2 + DRAG_BOOST);
        assert!(!stop.surfaces.unwrap().moving && !stop.sync_native);
        assert_eq!(
            current_interval(&state, 0, start + delta * 2 + DRAG_BOOST),
            Some(delta)
        );
        let steady = tick(sample.clone(), Duration::from_secs(30));
        assert!(steady.surfaces.is_none() && !steady.sync_native);
        sample.fullscreen = true;
        let fullscreen = tick(sample, Duration::from_secs(31));
        assert!(fullscreen.surfaces.unwrap().fullscreen_active && fullscreen.sync_native);
    }

    #[test]
    fn applied_native_state_only_touches_dirty_fields() {
        let mut inner = Inner::new(SnowSceneConfig {
            enabled: true,
            ..Default::default()
        });
        inner.bound = Some(test_host());
        let mut applied = None;
        let mut desired = native_state(&inner, 0).unwrap();
        desired.raised_siblings[0] = Some(test_sibling_handle(17));
        apply_native_state(desired.clone(), &mut applied, |_| Ok(())).unwrap();
        for _ in 0..100 {
            apply_native_state(desired.clone(), &mut applied, |op| {
                panic!("idle update: {op:?}")
            })
            .unwrap();
        }
        let added = test_sibling_handle(22);
        desired.raised_siblings[1] = Some(added);
        let mut changes = Vec::new();
        apply_native_state(desired.clone(), &mut applied, |op| {
            let NativeChange::RaiseSibling(index, sibling) = op else {
                panic!("unexpected update: {op:?}");
            };
            changes.push((index, sibling));
            Ok(())
        })
        .unwrap();
        assert_eq!(changes, [(1, added)]);
        for exclusion in [true, false] {
            desired.capture_excluded = exclusion;
            let mut changes = 0;
            apply_native_state(desired.clone(), &mut applied, |op| {
                assert!(matches!(op, NativeChange::ScreenCapture(hide) if hide == exclusion));
                changes += 1;
                Ok(())
            }).unwrap();
            assert_eq!(changes, 1, "affinity toggles only update the existing HWND");
        }
    }

    #[test]
    fn affinity_failure_withdraws_the_request_and_hides_before_saving() {
        let app = tauri::test::mock_app();
        let state = SnowState::from_config(SnowSceneConfig {
            enabled: true,
            avoid_fullscreen: false,
            ..Default::default()
        });
        let mut life = Lifecycle::<WebviewWindow> {
            overlay: None,
            retiring: None,
            sibling_levels: SiblingLevels::default(),
        };
        let mut applied = None;
        {
            let mut inner = lock(&state);
            inner.active = true;
            inner.bound = Some(test_host());
            inner.screen_capture_hide = ScreenCaptureHide::supported();
            let desired = native_state(&inner, 0).unwrap();
            apply_native_state(desired, &mut applied, |_| Ok(())).unwrap();
        }
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("snow-scene.json");
        let save = |config: &SnowSceneConfig| {
            assert!(!config.hide_from_screen_capture, "never persist a failed claim");
            save_config_at(&path, config)
        };
        let mut calls = Vec::new();
        let failed = commit_lifecycle(
            app.handle(), &state, &mut life,
            &|config| SnowSceneConfig { hide_from_screen_capture: true, ..config.clone() },
            Some(&save), true,
            |_, _| panic!("affinity must not recreate the overlay"),
            |_, gen| {
                let mut inner = lock(&state);
                let desired = native_state(&inner, gen).unwrap();
                apply_verified_native_state(&mut inner, desired, &mut applied, |op| match op {
                    NativeChange::ScreenCapture(true) => {
                        calls.push("exclude");
                        Err("readback mismatch".into())
                    }
                    NativeChange::Visible(false) => { calls.push("hide"); Ok(()) }
                    NativeChange::Passthrough(true) => { calls.push("release"); Ok(()) }
                    _ => panic!("unexpected operation after denied affinity: {op:?}"),
                })
            },
        );
        assert!(matches!(failed, ConfigCommit::Done(Err(_), None)));
        assert_eq!(calls, ["exclude", "hide", "release"]);
        assert!(!load_config_at(&path).enabled, "restart must not silently reveal the failed scene");
        assert!(!snapshot(&state).hide_from_screen_capture);
        let result = lock(&state).capture_view();
        assert!(!result.effective);
        assert_eq!(result.reason, Some("affinityFailed"));
        assert!(applied.is_none());

        let recovered = commit_lifecycle(
            app.handle(), &state, &mut life, &SnowSceneConfig::clone, Some(&save), true,
            |_, _| panic!("ordinary snow must reuse the existing window"),
            |_, gen| {
                let mut inner = lock(&state);
                let desired = native_state(&inner, gen).unwrap();
                apply_verified_native_state(&mut inner, desired, &mut applied, |op| {
                    match op {
                        NativeChange::ScreenCapture(false) => calls.push("clear"),
                        NativeChange::Visible(true) => calls.push("show"),
                        _ => {}
                    }
                    Ok(())
                })
            },
        );
        assert!(matches!(recovered, ConfigCommit::Done(Ok(_), None)));
        assert_eq!(&calls[3..], ["clear", "show"]);
        assert!(load_config_at(&path).enabled);
        assert_eq!(lock(&state).capture_view(), ScreenCaptureHide::supported());
    }

    #[test]
    fn unsupported_capture_cannot_change_disk_or_disable_ordinary_snow() {
        let app = tauri::test::mock_app();
        let state = SnowState::from_config(SnowSceneConfig::default());
        lock(&state).screen_capture_hide = ScreenCaptureHide::unsupported("windowsBuildTooOld");
        let mut life = Lifecycle::<WebviewWindow> { overlay: None, retiring: None, sibling_levels: SiblingLevels::default() };
        let unsupported = commit_lifecycle(
            app.handle(), &state, &mut life,
            &|cfg| SnowSceneConfig { hide_from_screen_capture: true, ..cfg.clone() },
            Some(|_: &SnowSceneConfig| panic!("unsupported affinity was saved")),
            true,
            |_, _| panic!("unsupported affinity created an overlay"),
            |_, _| panic!("unsupported affinity called native"),
        );
        assert!(matches!(unsupported, ConfigCommit::Done(Err(_), None)));
        let plain = commit_lifecycle(
            app.handle(), &state, &mut life,
            &|cfg| SnowSceneConfig { enabled: true, ..cfg.clone() },
            None::<fn(&SnowSceneConfig) -> Result<(), String>>,
            false,
            |_, gen| {
                let mut inner = lock(&state);
                inner.active = true;
                inner.fs_hidden = false;
                assert!(!native_state(&inner, gen).unwrap().capture_excluded);
                Ok(())
            },
            |_, _| unreachable!(),
        );
        assert!(matches!(plain, ConfigCommit::Done(Ok(_), None)));
        assert!(snapshot(&state).enabled);
        assert_eq!(lock(&state).capture_view().reason, Some("windowsBuildTooOld"));
    }

    #[test]
    fn taskbar_entry_releases_the_grab_before_pointer_event_throttling() {
        let mut inner = Inner::new(SnowSceneConfig::default());
        inner.watchdog.arm(Instant::now());
        inner.watchdog.note_hit(true, true);
        inner.last_sample.interaction_exclusions = vec![SnowRect { x: 0.0, y: 575.0, w: 800.0, h: 25.0 }];
        assert!(!release_at_exclusion(&mut inner, 20.0, 574.9, true));
        assert!(inner.watchdog.capture);
        assert!(release_at_exclusion(&mut inner, 20.0, 575.0, true));
        assert!(inner.watchdog.interactive && !inner.watchdog.capture);
        assert!(!release_at_exclusion(&mut inner, 20.0, 575.0, true));
    }

    fn test_sibling_handle(raw: usize) -> SiblingHandle {
        #[cfg(target_os = "macos")]
        return SiblingHandle {
            raw,
            number: raw as isize,
        };
        #[cfg(target_os = "windows")]
        return raw;
    }

    #[test]
    fn fullscreen_and_in_app_window_switches_release_hover_even_without_hiding() {
        let mut inner = Inner::new(SnowSceneConfig {
            enabled: true,
            avoid_fullscreen: false,
            ..Default::default()
        });
        let now = Instant::now();
        let first = Foreground {
            pid: 42,
            window: 10,
        };
        let other = Foreground {
            pid: 42,
            window: 11,
        };
        let mut sample = PlatformSample {
            foreground: first,
            ..Default::default()
        };
        inner.accept_sample(test_host(), sample.clone(), now, 1);
        inner.watchdog.arm(now);
        inner.watchdog.note_hit(true, true);
        assert!(!native_state(&inner, 0).unwrap().ignore_cursor);
        sample.foreground = other;
        let outcome = inner.accept_sample(test_host(), sample.clone(), now, 2);
        assert!(outcome.sync_native && native_state(&inner, 0).unwrap().ignore_cursor);
        inner.watchdog.arm(now);
        inner.watchdog.note_hit(true, true);
        assert!(!inner.watchdog.capture);
        inner.watchdog.note_hit(false, true);
        inner.watchdog.note_hit(true, true);
        assert!(inner.watchdog.capture);
        sample.fullscreen = true;
        let outcome = inner.accept_sample(test_host(), sample, now, 3);
        assert!(outcome.sync_native && !inner.watchdog.interactive);
        let desired = native_state(&inner, 0).unwrap();
        assert!(desired.visible && desired.ignore_cursor);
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
            "open_external_url",
            "snow_open_attribution",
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
        ];
        let scoped = [
            (
                "snow_get_state",
                &["main", "pet-menu", "snow-panel", "snow-overlay"][..],
            ),
            ("snow_set_config", &["main", "pet-menu", "snow-panel"][..]),
            ("snow_action", &["main", "pet-menu", "snow-panel"][..]),
            (
                "trigger_snow_action",
                &["main", "pet-menu", "snow-panel"][..],
            ),
            ("snow_set_hover_hit", &["snow-overlay"][..]),
        ];
        for label in ["snow-overlay", "snow-panel", "main", "pet-menu", "updater"] {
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
            for (command, permitted) in scoped {
                let result = ipc(&window, command, json!({}));
                if permitted.contains(&label) {
                    assert_eq!(result, Ok(json!("delegated")), "{label}: {command}");
                } else {
                    assert_eq!(
                        result,
                        Err(json!(format!(
                            "permission denied: {label} cannot invoke {command}"
                        )))
                    );
                }
            }
            if label != "updater" {
                assert_eq!(
                    ipc(&window, "get_snow_config", json!({})).unwrap()["enabled"],
                    false
                );
            }
        }
    }

    #[test]
    fn snow_config_defaults_are_disabled_silent_and_non_interactive() {
        let cfg = SnowSceneConfig::default();
        assert!(!cfg.enabled);
        assert!(!cfg.interactive_mode);
        assert!(!cfg.audio_enabled);
        assert!(!cfg.hide_from_screen_capture);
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
            "blizzard",
            "shake",
            "add_tree",
            "remove_tree",
            "spawn_snowman",
            "spawn_plow",
            "spawn_santa",
            "reset_snow",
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
        let mut surfaces = SurfaceList::new();
        for id in 1..=60 {
            surfaces.record(id, (1.0, 2.0, 80.0, 40.0), id % 2 == 0);
        }
        let PlatformSample {
            windows, occluders, ..
        } = surfaces.finish();
        assert_eq!(windows.len(), 24);
        assert_eq!(occluders.len(), 48);
        assert_eq!(occluders[0].z_order, 0);
        assert_eq!(occluders[47].z_order, 47);
        assert_eq!(windows[0].id, 2);
        assert_eq!(windows[23].id, 48);
        for (window, cover) in windows.iter().zip(occluders.iter().skip(1).step_by(2)) {
            assert_eq!(window.z_order, cover.z_order);
            assert_eq!(u64::from(cover.z_order) + 1, window.id);
        }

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
        watchdog.note_hit(true, true);
        assert!(!watchdog.on_hard_limit(start + Duration::from_millis(14_999)));
        assert!(watchdog.interactive && watchdog.capture);
        assert_eq!(watchdog.armed_at, Some(start));
        watchdog.note_hit(true, true);
        watchdog.arm(start + Duration::from_millis(14_999));
        assert_eq!(watchdog.armed_at, Some(start));
        assert!(watchdog.on_hard_limit(start + Duration::from_millis(15_000)));
        assert!(!watchdog.interactive && !watchdog.capture);
        assert!(watchdog.armed_at.is_none());

        let resumed = start + INTERACTIVE_HARD_LIMIT;
        watchdog.arm(resumed);
        watchdog.note_hit(true, true);
        assert!(watchdog.interactive && !watchdog.capture);
        watchdog.note_hit(false, true);
        watchdog.note_hit(true, true);
        assert!(watchdog.capture);

        watchdog.on_esc(resumed);
        assert!(!watchdog.interactive && !watchdog.capture);
        assert!(watchdog.armed_at.is_none());

        watchdog.arm(resumed + ESC_COOLDOWN / 2);
        assert!(!watchdog.interactive);
        watchdog.arm(resumed + ESC_COOLDOWN);
        watchdog.note_hit(true, true);
        assert!(!watchdog.capture);
        watchdog.note_hit(false, true);
        watchdog.note_hit(true, true);
        assert!(watchdog.capture);
        watchdog.on_fullscreen();
        assert!(watchdog.fullscreen);
        assert!(!watchdog.interactive && !watchdog.capture);
        assert!(watchdog.armed_at.is_none());

        watchdog.fullscreen = false;
        watchdog.arm(resumed + ESC_COOLDOWN);
        watchdog.note_hit(true, true);
        assert!(!watchdog.capture);
        watchdog.note_hit(false, true);
        watchdog.note_hit(true, true);
        assert!(watchdog.capture);
        watchdog.on_blur();
        assert!(!watchdog.interactive);
        assert!(!watchdog.capture);
        assert!(watchdog.armed_at.is_none());
        watchdog.note_hit(true, true);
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
            moving: false,
            fullscreen_active: false,
            interaction_exclusions: Vec::new(),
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
        assert!(native_state(&inner, 6).is_none());
        assert_eq!(
            apply_native_state(
                native_state(&inner, 7).unwrap(),
                &mut None,
                |change| match change {
                    NativeChange::Passthrough(true) => Err("native readback failed".into()),
                    NativeChange::Configure => Ok(()),
                    _ => panic!("unverified window was presented: {change:?}"),
                },
            ),
            Err("native readback failed".into())
        );
        let mut calls = Vec::new();
        let mut applied = None;
        apply_native_state(native_state(&inner, 7).unwrap(), &mut applied, |change| {
            match change {
                NativeChange::Passthrough(true) => calls.push("verify"),
                NativeChange::Visible(true) => calls.push("show"),
                NativeChange::Passthrough(false) => calls.push("capture"),
                _ => {}
            }
            Ok(())
        })
        .unwrap();
        assert_eq!(calls, ["verify", "show", "capture"]);

        for (enabled, fs_hidden) in [(false, false), (true, true)] {
            inner.config.enabled = enabled;
            inner.fs_hidden = fs_hidden;
            let mut applied = applied.clone();
            let mut calls = Vec::new();
            apply_native_state(native_state(&inner, 7).unwrap(), &mut applied, |change| {
                match change {
                    NativeChange::Visible(false) => calls.push("hide"),
                    NativeChange::Passthrough(true) => calls.push("verify"),
                    _ => panic!("unexpected native update: {change:?}"),
                }
                Ok(())
            })
            .unwrap();
            assert_eq!(calls, ["hide", "verify"]);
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
                inner.watchdog.note_hit(true, true);
                assert!(!native_state(&inner, 7).unwrap().ignore_cursor);
            }
            let run_queued_request = || native_state(&lock(&state), 7);
            assert!(release_interactive(
                &mut lock(&state),
                release,
                now + INTERACTIVE_HARD_LIMIT
            ));
            assert!(run_queued_request().unwrap().ignore_cursor);
            lock(&state).generation += 1;
            assert!(run_queued_request().is_none());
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
            inner.watchdog.note_hit(true, true);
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
        assert!(inner.streams.overlay.is_none() && inner.streams.panel.is_some());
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

    #[cfg(target_os = "macos")]
    const MOCK_RAISED_LEVEL: isize = 27;

    #[cfg(target_os = "macos")]
    struct MockSiblings {
        windows: [(SiblingHandle, isize); SIBLINGS.len()],
        fail_main_restore: bool,
    }

    #[cfg(target_os = "macos")]
    impl MockSiblings {
        fn new(original: [isize; SIBLINGS.len()]) -> Self {
            Self {
                windows: std::array::from_fn(|index| {
                    (test_sibling_handle(index + 1), original[index])
                }),
                fail_main_restore: false,
            }
        }

        fn raise(&mut self, levels: &mut SiblingLevels, index: usize) {
            let (window, current) = self.windows[index];
            assert!(
                levels.record_raise(index, window, current, MOCK_RAISED_LEVEL, |level| {
                    assert!(current < level);
                    self.windows[index].1 = level;
                    true
                })
            );
        }
    }

    #[cfg(target_os = "macos")]
    struct MockSiblingOverlay {
        destroyed: watch::Sender<bool>,
        passthrough: std::cell::Cell<bool>,
        visible: std::cell::Cell<bool>,
        fail_destroy: bool,
    }

    #[cfg(target_os = "macos")]
    impl MockSiblingOverlay {
        fn new(destroyed: bool, fail_destroy: bool) -> Self {
            Self {
                destroyed: watch::channel(destroyed).0,
                passthrough: std::cell::Cell::new(false),
                visible: std::cell::Cell::new(!destroyed),
                fail_destroy,
            }
        }

        fn instance(&self, created_generation: u64) -> OverlayInstance<&Self> {
            OverlayInstance {
                window: self,
                created_generation,
                destroyed: self.destroyed.subscribe(),
                applied_native: None,
                poll: None,
                guard: None,
            }
        }
    }

    #[cfg(target_os = "macos")]
    impl OverlayWindow for &MockSiblingOverlay {
        fn is_registered(&self) -> bool {
            !*self.destroyed.borrow()
        }

        fn force_passthrough(&self) {
            self.passthrough.set(true);
        }

        fn hide(&self) {
            self.visible.set(false);
        }

        fn destroy(&self) -> Result<(), String> {
            assert!(self.passthrough.get() && !self.visible.get());
            if self.fail_destroy {
                return Err("native destroy failed".into());
            }
            assert!(self.is_registered());
            self.destroyed.send_replace(true);
            Ok(())
        }

        fn restore_sibling(
            app: &AppHandle<impl tauri::Runtime>,
            label: &str,
            raised: RaisedSibling,
        ) -> Result<(), &'static str> {
            let siblings = app.state::<Mutex<MockSiblings>>();
            let mut siblings = siblings.lock().unwrap();
            let index = SIBLINGS.iter().position(|sibling| *sibling == label).unwrap();
            let (window, current) = siblings.windows[index];
            raised.restore(window, || Some(current), |level| {
                if index == 0 && siblings.fail_main_restore {
                    return false;
                }
                siblings.windows[index].1 = level;
                true
            })
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn sibling_levels_restore_on_disable_destroy_and_partial_startup_failure() {
        const START_ERROR: &str = "native setup failed after raising siblings";
        const RAISED: isize = MOCK_RAISED_LEVEL;

        for reason in [EndReason::Disabled, EndReason::Destroyed, EndReason::Failed] {
            let original = [3, 0, RAISED, 10, -3];
            let app = tauri::test::mock_app();
            app.manage(Mutex::new(MockSiblings::new(original)));
            let siblings = app.state::<Mutex<MockSiblings>>();
            let win = MockSiblingOverlay::new(
                reason == EndReason::Destroyed,
                reason == EndReason::Disabled,
            );
            let make_overlay = |levels: &mut SiblingLevels, gen| {
                let mut siblings = siblings.lock().unwrap();
                for index in 0..SIBLINGS.len() {
                    siblings.raise(levels, index);
                    assert_eq!(siblings.windows[index].1, RAISED);
                }
                assert!(levels.raised[2].is_none());
                siblings.raise(levels, 0);
                siblings.windows[0].1 = 9;
                siblings.raise(levels, 0);
                siblings.windows[1].1 = 35;
                // A replacement at the same address must not inherit the previous window's level.
                siblings.windows[3].0 = SiblingHandle { raw: 4, number: 40 };
                win.instance(gen)
            };

            let enabled = reason != EndReason::Failed;
            let state = SnowState::from_config(SnowSceneConfig {
                enabled,
                ..Default::default()
            });
            lock(&state).active = enabled;
            let mut sibling_levels = SiblingLevels::default();
            let mut life = Lifecycle {
                overlay: enabled.then(|| make_overlay(&mut sibling_levels, 0)),
                retiring: None,
                sibling_levels,
            };
            if reason == EndReason::Destroyed {
                end_overlay(app.handle(), &state, &mut life, 0, reason).unwrap();
            } else {
                let result = commit_lifecycle(
                    app.handle(),
                    &state,
                    &mut life,
                    &|cfg| SnowSceneConfig {
                        enabled: !enabled,
                        ..cfg.clone()
                    },
                    None::<fn(&SnowSceneConfig) -> Result<(), String>>,
                    false,
                    |life, gen| {
                        assert!(reason == EndReason::Failed);
                        life.overlay = Some(make_overlay(&mut life.sibling_levels, gen));
                        Err(START_ERROR.into())
                    },
                    |_, _| panic!("no active overlay to update"),
                );
                let expected = if enabled {
                    "native destroy failed"
                } else {
                    START_ERROR
                };
                assert!(matches!(result, ConfigCommit::Done(Err(err), _) if err == expected));
            }
            assert!(!snapshot(&state).enabled);
            assert_eq!(
                siblings.lock().unwrap().windows.map(|(_, level)| level),
                [original[0], 35, RAISED, RAISED, original[4]]
            );
            assert!(life.sibling_levels.raised.iter().all(Option::is_none));
            assert_eq!(life.overlay.is_some(), reason == EndReason::Disabled);
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn failed_sibling_level_restore_survives_overlay_destroy_and_retries() {
        let original = [3, -5, 0, 0, 0];
        for enable_on_retry in [false, true] {
            let app = tauri::test::mock_app();
            app.manage(Mutex::new(MockSiblings::new(original)));
            let siblings = app.state::<Mutex<MockSiblings>>();
            let state = SnowState::from_config(SnowSceneConfig {
                enabled: true,
                ..Default::default()
            });
            lock(&state).active = true;
            let win = MockSiblingOverlay::new(false, false);
            let replacement = MockSiblingOverlay::new(false, false);
            let mut life = Lifecycle {
                overlay: Some(win.instance(0)),
                retiring: None,
                sibling_levels: SiblingLevels::default(),
            };
            {
                let mut siblings = siblings.lock().unwrap();
                siblings.raise(&mut life.sibling_levels, 0);
                siblings.raise(&mut life.sibling_levels, 1);
                siblings.fail_main_restore = true;
            }
            let commit = |life: &mut Lifecycle<_>, enabled| {
                commit_lifecycle(
                    app.handle(),
                    &state,
                    life,
                    &|cfg| SnowSceneConfig {
                        enabled,
                        ..cfg.clone()
                    },
                    None::<fn(&SnowSceneConfig) -> Result<(), String>>,
                    false,
                    |life, gen| {
                        let mut siblings = siblings.lock().unwrap();
                        assert_eq!(siblings.windows[0].1, original[0]);
                        assert!(life.sibling_levels.raised.iter().all(Option::is_none));
                        siblings.raise(&mut life.sibling_levels, 0);
                        life.overlay = Some(replacement.instance(gen));
                        lock(&state).active = true;
                        Ok(())
                    },
                    |_, _| panic!("no active overlay to update"),
                )
            };
            let ConfigCommit::Done(Err(err), Some(retired)) = commit(&mut life, false) else {
                panic!("disable must report the failed sibling write and retire the overlay");
            };
            assert_eq!(
                err,
                "snow sibling level restore failed: main: could not write or verify original level"
            );
            assert!(win.passthrough.get() && !win.visible.get() && *win.destroyed.borrow());
            assert!(life.overlay.is_none() && !snapshot(&state).enabled);
            assert_eq!(life.sibling_levels.raised[0].unwrap().original, original[0]);
            assert!(life.sibling_levels.raised[1..].iter().all(Option::is_none));
            {
                let mut siblings = siblings.lock().unwrap();
                assert_eq!(siblings.windows[0].1, MOCK_RAISED_LEVEL);
                assert_eq!(siblings.windows[1].1, original[1]);
                // Re-raising the same window at a new level must not replace the original.
                siblings.windows[0].1 = 9;
                siblings.raise(&mut life.sibling_levels, 0);
                assert_eq!(life.sibling_levels.raised[0].unwrap().original, original[0]);
                siblings.fail_main_restore = false;
            }
            tauri::async_runtime::block_on(async {
                tokio::time::timeout(Duration::from_secs(2), wait_retired(retired))
                    .await
                    .unwrap()
                    .unwrap();
            });
            assert!(matches!(
                commit(&mut life, enable_on_retry),
                ConfigCommit::Done(Ok(cfg), None) if cfg.enabled == enable_on_retry
            ));
            if enable_on_retry {
                assert!(matches!(
                    commit(&mut life, false),
                    ConfigCommit::Done(Ok(cfg), Some(_)) if !cfg.enabled
                ));
            }
            assert_eq!(
                siblings.lock().unwrap().windows.map(|(_, level)| level),
                original
            );
            assert!(life.sibling_levels.raised.iter().all(Option::is_none));
        }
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

            #[cfg(target_os = "macos")]
            fn restore_sibling(
                _app: &AppHandle<impl tauri::Runtime>,
                _label: &str,
                _raised: RaisedSibling,
            ) -> Result<(), &'static str> {
                panic!("no raised siblings in this mock");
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
            applied_native: None,
            poll: None,
            guard: None,
        };
        let mut life = Lifecycle {
            overlay: Some(instance(&old, 7, destroyed)),
            retiring: None,
            sibling_levels: SiblingLevels::default(),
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
                Some(|next: &SnowSceneConfig| save_config_at(&config, next)),
                false,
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
        inner.watchdog.arm(now + ESC_COOLDOWN);
        assert!(preempt_interaction(
            &mut inner,
            now + ESC_COOLDOWN + INTERACTIVE_HARD_LIMIT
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
        let window_capacity = scan.surfaces.windows.capacity();
        let occluder_capacity = scan.surfaces.occluders.capacity();
        let rect = (5.0, 10.0, 80.0, 40.0);
        assert!(scan.begin_item()); // One top-level window with a sampled surface.
        scan.record(1, rect, true);
        assert!(scan.begin_item()); // One top-level occluder.
        scan.record(2, rect, false);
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
        assert_eq!(scan.surfaces.windows.capacity(), window_capacity);
        assert_eq!(scan.surfaces.occluders.capacity(), occluder_capacity);

        let mut fullscreen_checks = 0;
        let sample = scan.finish(false, || {
            fullscreen_checks += 1;
            true
        });
        assert_eq!(fullscreen_checks, 1);
        assert!(sample.fullscreen);
        assert_eq!(sample.windows.len(), 1);
        assert_eq!(sample.windows[0].id, 1);
        assert_eq!(sample.occluders.len(), 2);
    }

    #[test]
    fn windows_fullscreen_probe_runs_even_on_native_failure_or_a_caught_panic() {
        for (listed, callback_failed, surface_count) in
            [(true, false, 1), (false, false, 0), (false, true, 0)]
        {
            let mut scan = WindowsScan::new();
            assert!(scan.begin_item());
            scan.record(1, (0.0, 0.0, 80.0, 40.0), true);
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
