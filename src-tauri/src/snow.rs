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

use crate::bridge::BridgeState;
use crate::cursor_trail::{
    self, CursorTrailConfig, OverlayMode, PointerButton, PointerClick, PointerEventKind, TrailTheme,
};
#[cfg(target_os = "macos")]
use crate::snow_platform_mac as native;
#[cfg(target_os = "windows")]
use crate::snow_platform_win as native;
#[cfg(target_os = "macos")]
use native::SiblingHandle;

#[cfg(target_os = "windows")]
type SiblingHandle = usize;

mod dock_drag;
#[cfg(any(target_os = "windows", test))]
pub(crate) mod dock_handoff;
#[cfg(any(target_os = "windows", target_os = "macos"))]
pub(crate) mod mirror;

const CONFIG_LIMIT: usize = 16 * 1024;
const MAX_WINDOWS: usize = 24;
const MAX_OCCLUDERS: usize = 48;
const INTERACTIVE_TIMEOUT_MS: u64 = 15_000;
const INTERACTIVE_HARD_LIMIT: Duration = Duration::from_millis(INTERACTIVE_TIMEOUT_MS);
const ESC_COOLDOWN: Duration = Duration::from_millis(400);
pub(crate) const MAX_SCANNED_WINDOWS: usize = 512;
const DRAG_INTERVAL: Duration = Duration::from_millis(16);
// Borrow a little headroom against vsync only while the measured frame is actually moving.
const LIVE_DRAG_INTERVAL: Duration = Duration::from_millis(12);
// A confirmed translation uses one native record between authoritative scans.
// No second thread, system timer change or idle/low-power wake-up.
const LEDGE_REFRESH: Duration = Duration::from_millis(4);
const LEDGE_RECONCILE: Duration = Duration::from_millis(25);
const TITLE_GRIP_LIMIT: Duration = Duration::from_secs(8);
const LIVE_DRAG_TAIL: Duration = Duration::from_millis(64);
const GRIP_WARMUP: Duration = Duration::from_millis(180);
// One existing 16ms full-scan interval may round up to ~31ms on Windows.
// No extra timer or retries; the original warmed title press still expires.
const TITLE_ACTIVATION_GRACE: Duration = Duration::from_millis(40);
const DRAG_BOOST: Duration = Duration::from_millis(800);
const SIBLINGS: [&str; 7] = [
    "main",
    "pet-menu",
    "snow-panel",
    "perm-guide",
    "vibe-card",
    "pet-fan",
    "settings-center",
];
const PANEL_W: f64 = 316.0;
const PANEL_H: f64 = 520.0;
const TRAIL_SAMPLE_INTERVAL: Duration = Duration::from_secs(1);
const TRAIL_DISPLAY_DEBOUNCE: Duration = Duration::from_millis(100);
const TRAIL_IDLE: Duration = Duration::from_millis(500);
const TRAIL_CLICK_SETTLE: Duration = Duration::from_millis(45);

static SNOW_ESC_PRESSED: AtomicBool = AtomicBool::new(false);
static GUARD_THREAD: Mutex<Option<std::thread::Thread>> = Mutex::new(None);
static POLL_THREAD: Mutex<Option<std::thread::Thread>> = Mutex::new(None);
static TRAIL_INPUT_ENABLED: AtomicBool = AtomicBool::new(false);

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
    GetTrailConfig,
    SetTrailConfig,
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
    // Work-area reservations also identify snapped/square frame edges.
    pub bottom_reserved: f64,
    pub left_reserved: f64,
    pub right_reserved: f64,
}

impl BoundDisplay {
    pub(crate) fn floating_ledge(&self, x: f64, y: f64, w: f64, h: f64) -> bool {
        x > self.left_reserved + 1.0 && y > self.work_area_top + 1.0
            && x + w < self.screen_w - self.right_reserved - 1.0
            && y + h < self.screen_h - self.bottom_reserved - 1.0
    }
}

/// 判断当前显示器上是否存在全屏应用，或最大化铺满工作区的应用（如 AutoCAD / IDE / 浏览器等）。
/// 桌面装饰覆层（桌面小球、窗台花园、冬日飘雪）开启免打扰时统一据此自动退避，避免遮挡软件底栏按钮。
pub(crate) fn has_maximized_or_fullscreen_app(
    host: &BoundDisplay,
    sample: &PlatformSample,
) -> bool {
    if sample.fullscreen {
        return true;
    }
    let work_x0 = host.left_reserved.max(0.0);
    let work_y0 = host.work_area_top.max(0.0);
    let work_x1 = (host.screen_w - host.right_reserved.max(0.0)).max(work_x0);
    let work_y1 = (host.screen_h - host.bottom_reserved.max(0.0)).max(work_y0);
    let work_w = work_x1 - work_x0;
    let work_h = work_y1 - work_y0;
    if work_w < 200.0 || work_h < 120.0 {
        return false;
    }
    sample.windows.iter().any(|w| {
        if !(w.x.is_finite() && w.y.is_finite() && w.w.is_finite() && w.h.is_finite()) {
            return false;
        }
        let ix0 = w.x.max(work_x0);
        let iy0 = w.y.max(work_y0);
        let ix1 = (w.x + w.w).min(work_x1);
        let iy1 = (w.y + w.h).min(work_y1);
        let vis_w = (ix1 - ix0).max(0.0);
        let vis_h = (iy1 - iy0).max(0.0);
        vis_w >= work_w * 0.92 && vis_h >= work_h * 0.88
    })
}

fn snow_suppressed(
    config: &SnowSceneConfig,
    host: Option<&BoundDisplay>,
    sample: &PlatformSample,
) -> bool {
    if sample.fullscreen {
        return true;
    }
    config.enabled
        && config.avoid_fullscreen
        && host.is_some_and(|h| has_maximized_or_fullscreen_app(h, sample))
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnowWindowDto {
    pub id: u64,
    #[serde(skip)] // used only to reject reused native handles
    pub(crate) owner_pid: u32,
    // Logical units. Omit for square or unclassified frames (including older clients).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub corner_radius: Option<u8>,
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
    pub(crate) fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.w && y < self.y + self.h
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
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
    // Native only: an estimated or auto-hidden shelf is not a play surface.
    pub measured_bank: bool,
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
    pub external_display_snow: bool,
    pub include_virtual_displays: bool,
    pub garlands_enabled: bool,
    pub window_garlands: bool,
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
            external_display_snow: false,
            include_virtual_displays: false,
            garlands_enabled: true,
            window_garlands: false,
            garland_preset: 0,
            garland_twinkle: 0.45,
            christmas_trees_enabled: true,
            christmas_tree_placement: 0,
            auto_clear: true,
            plow_style: 0,
            plow_speed_scale: 1.0,
            reindeer_interval_sec: 300,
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
    pub external_display_snow: Option<bool>,
    pub include_virtual_displays: Option<bool>,
    pub garlands_enabled: Option<bool>,
    pub window_garlands: Option<bool>,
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
    pub dock_playable: bool,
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
    reduced_motion: bool,
    fullscreen_active: bool,
    battery_saver_active: bool,
    effective_save_battery: bool,
    interactive_mode: bool,
    capture_active: bool,
    screen_capture_hide: ScreenCaptureHide,
    platform: String,
    surface_count: usize,
    dock_detected: bool,
    dock_playable: bool,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", content = "payload", rename_all = "camelCase")]
pub(crate) enum SnowStreamEvent {
    Surfaces(SnowSurfacesEvent),
    #[serde(rename_all = "camelCase")]
    SurfaceShift { ts_ms: u64, window: SnowWindowDto },
    Pointer(SnowPointerEvent),
    DockStroke(Option<dock_drag::Stroke>),
    DockDrop(u64),
    PointerClick(PointerClick),
    TrailConfig(TrailView),
    ClearTrail,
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
    dock_playable: bool,
}

struct Inner {
    bank: dock_drag::Bank,
    config: SnowSceneConfig,
    trail: TrailState,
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

// Overlay-only metadata. Neither persisted preferences nor the native input payload
// need a new field. These are our own pack settings, never another app's cursor image.
#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TrailView {
    #[serde(flatten)]
    config: CursorTrailConfig,
    cursor_theme: Option<TrailTheme>,
    cursor_px: Option<u32>,
}

#[derive(Default)]
struct TrailState {
    config: CursorTrailConfig,
    last_stream_config: Option<TrailView>,
    cursor_px: Option<u32>,
    held_click: Option<PendingTrailInput>,
    cursor_theme: Option<TrailTheme>,
    pet_theme: Option<TrailTheme>,
    monitors: Vec<BoundDisplay>,
    display_switch: Option<(BoundDisplay, Instant)>,
    native_ready: bool,
    activity: Option<Instant>,
    pending_move: Option<PendingTrailInput>,
    pending_click: Option<PendingTrailInput>,
    blocked: bool,
    epoch: u64,
}

impl TrailState {
    fn view(&self) -> TrailView {
        TrailView {
            config: CursorTrailConfig {
                theme: self.config.theme.resolve(self.cursor_theme, self.pet_theme),
                ..self.config
            },
            cursor_theme: self.cursor_theme,
            cursor_px: self.cursor_px,
        }
    }

    fn stream_change(&mut self) -> Option<TrailView> {
        let next = self.view();
        let old = self.last_stream_config.replace(next);
        (old != Some(next) && (next.config.enabled || old.is_some_and(|old| old.config.enabled))).then_some(next)
    }

    fn follow(&mut self, candidate: Option<BoundDisplay>, now: Instant) -> bool {
        match (self.display_switch.as_ref(), candidate) {
            (Some((old, _)), Some(next)) if same_host(old, &next) => false,
            (None, None) => false,
            (_, candidate) => {
                self.display_switch = candidate.map(|host| (host, now));
                true
            }
        }
    }

    fn settled_display(&mut self, now: Instant, previous_connected: bool) -> Option<BoundDisplay> {
        if self.display_switch.as_ref().is_some_and(|(_, since)| {
            !previous_connected || now.saturating_duration_since(*since) >= TRAIL_DISPLAY_DEBOUNCE
        }) {
            self.display_switch.take().map(|(host, _)| host)
        } else {
            None
        }
    }
}

impl Inner {
    fn new(mut config: SnowSceneConfig) -> Self {
        config.interactive_mode = false;
        let screen_capture_hide = screen_capture_support();
        if screen_capture_hide.support != "supported" && config.hide_from_screen_capture {
            // An imported preference cannot silently fall back to visible, unprotected snow.
            config.enabled = false;
        }
        Self {
            config,
            trail: TrailState::default(),
            generation: 0,
            active: false,
            streams: SnowStreams::default(),
            panel_closing: false,
            bank: dock_drag::Bank::default(),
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
        self.active && self.mode().needed() && self.generation == expected_gen
    }

    fn mode(&self) -> OverlayMode {
        OverlayMode::new(self.config.enabled, self.trail.config.enabled)
    }

    fn clear_trail(&mut self, force: bool) {
        self.trail.pending_move = None;
        self.trail.pending_click = None;
        self.trail.held_click = None;
        self.trail.epoch = self.trail.epoch.wrapping_add(1);
        self.last_pointer = None;
        if self.trail.activity.take().is_some() || force {
            self.streams.send(SnowStreamEvent::ClearTrail);
        }
    }

    fn gate_trail(&mut self, allowed: bool) -> bool {
        let newly_blocked = !allowed && !self.trail.blocked;
        self.trail.blocked = !allowed;
        if !allowed {
            self.clear_trail(newly_blocked);
        }
        allowed
    }

    // The pet draws in a separate, non-capture-protected window. Never mirror
    // protected snow there, or send the pet any desktop geometry.
    fn pet_snow_active(&self) -> bool {
        self.active
            && self.config.enabled
            && self.surfaces.last.is_some()
            && !self.fs_hidden
            && !snow_suppressed(&self.config, self.bound.as_ref(), &self.last_sample)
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
        // until an explicit retry. A trail must not forget a requested exclusion.
        self.config.hide_from_screen_capture = self.screen_capture_hide.effective
            || (self.trail.config.enabled && self.config.hide_from_screen_capture);
        self.screen_capture_hide.effective = false;
        self.capture_failure = true;
        dock_drag::cancel(self);
        self.clear_trail(self.trail.config.enabled);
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
        reset.trail.cursor_theme = self.trail.cursor_theme;
        reset.trail.cursor_px = self.trail.cursor_px;
        reset.trail.pet_theme = self.trail.pet_theme;
        reset.trail.config = CursorTrailConfig { enabled: false, ..self.trail.config };
        reset.generation = self.generation.wrapping_add(1);
        reset.panel_closing = self.panel_closing;
        reset.streams.panel = self.streams.panel.clone();
        reset.capture_failure = self.capture_failure;
        self.clear_trail(self.trail.config.enabled);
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
    mirror: Option<std::thread::JoinHandle<()>>,
}

struct Lifecycle<W = WebviewWindow> {
    overlay: Option<OverlayInstance<W>>,
    retiring: Option<watch::Receiver<bool>>,
    sibling_levels: SiblingLevels,
}

pub struct SnowState {
    lifecycle: Mutex<Lifecycle>,
    inner: Mutex<Inner>,
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    mirror: Mutex<mirror::Store>,
}

impl SnowState {
    pub fn new() -> Self {
        let config = config_path()
            .map(|path| load_config_at(&path))
            .unwrap_or_default();
        let state = Self::from_config(config);
        lock(&state).trail.config = cursor_trail::load_config();
        state
    }

    fn from_config(config: SnowSceneConfig) -> Self {
        Self {
            lifecycle: Mutex::new(Lifecycle {
                overlay: None,
                retiring: None,
                sibling_levels: SiblingLevels::default(),
            }),
            inner: Mutex::new(Inner::new(config)),
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            mirror: Mutex::new(mirror::Store::default()),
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

// A system clock correction must not make fresh geometry look like an old
// queued message. Keep the stream epoch-compatible but elapsed-time based.
fn geometry_ms() -> u64 {
    static ORIGIN: std::sync::OnceLock<(Instant, u64)> = std::sync::OnceLock::new();
    let (start, stamp) = ORIGIN.get_or_init(|| (Instant::now(), now_ms()));
    stamp.saturating_add(start.elapsed().as_millis() as u64)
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

    pub(crate) fn record(&mut self, id: u64, owner_pid: u32, (x, y, w, h): (f64, f64, f64, f64), regular: bool) -> Option<&mut SnowWindowDto> {
        let window = regular && self.budget.accept_window();
        let occluder = self.budget.accept_occluder();
        let z_order = self.next_z;
        if window || occluder {
            self.next_z += 1;
        }
        if window {
            self.windows.push(SnowWindowDto {
                id,
                owner_pid,
                corner_radius: None,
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
        if window { self.windows.last_mut() } else { None }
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
#[derive(Clone, Copy, Default)]
pub(crate) struct WindowsShell {
    pub hwnd: usize,
    pub pid: u32,
}

#[cfg(any(target_os = "windows", test))]
impl WindowsShell {
    pub(crate) fn exempts(
        self,
        hwnd: usize,
        owner_pid: impl FnOnce() -> u32,
        class_is: impl FnMut(&str) -> bool,
    ) -> bool {
        self.hwnd != 0 && self.pid != 0
            && ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"]
                .into_iter().any(class_is)
            // The exact shell HWND already has a verified owner; all others need a PID match.
            && (hwnd == self.hwnd || owner_pid() == self.pid)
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

    pub(crate) fn record(&mut self, id: u64, owner_pid: u32, rect: (f64, f64, f64, f64), regular: bool) -> Option<&mut SnowWindowDto> {
        // SurfaceList reserves both vectors before EnumWindows and caps every write.
        self.surfaces.record(id, owner_pid, rect, regular)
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
        SnowCmd::GetTrailConfig | SnowCmd::SetTrailConfig => label == "cursor-studio",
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
        "snow_buddy_now" => Some("snow_buddy_now"),
        "shake_trees" => Some("shake_trees"),
        "build_snowman" => Some("build_snowman"),
        "snow_workshop" => Some("snow_workshop"),
        "close_workshop" => Some("close_workshop"),
        "snow_bowling" => Some("snow_bowling"),
        "snow_merge" => Some("snow_merge"),
        "close_snow_minigame" => Some("close_snow_minigame"),
        "night_route" => Some("night_route"),
        "stop_night_route" => Some("stop_night_route"),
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
        "externalDisplaySnow" => {
            if let Some(flag) = value.as_bool() {
                cfg.external_display_snow = flag;
            }
        }
        "includeVirtualDisplays" => {
            if let Some(flag) = value.as_bool() {
                cfg.include_virtual_displays = flag;
            }
        }
        "garlandsEnabled" => {
            if let Some(flag) = value.as_bool() {
                cfg.garlands_enabled = flag;
            }
        }
        "windowGarlands" => {
            if let Some(flag) = value.as_bool() {
                cfg.window_garlands = flag;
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
                cfg.reindeer_interval_sec = clamp_i32(n, 60, 3600, 300);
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
    if let Some(flag) = patch.external_display_snow {
        cfg.external_display_snow = flag;
    }
    if let Some(flag) = patch.include_virtual_displays {
        cfg.include_virtual_displays = flag;
    }
    if let Some(flag) = patch.garlands_enabled {
        cfg.garlands_enabled = flag;
    }
    if let Some(flag) = patch.window_garlands {
        cfg.window_garlands = flag;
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
        cfg.reindeer_interval_sec = clamp_i32(n, 60, 3600, 300);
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

fn sample_overlay(host: &BoundDisplay, mode: OverlayMode) -> PlatformSample {
    if mode.scan_surfaces() {
        return sample_platform(host);
    }
    let mut sample = native::trail_environment();
    sample.fullscreen = native::trail_fullscreen(host);
    sample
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
        bottom_reserved: ((phys_y + phys_h - work_top - f64::from(work.size.height)) / scale).max(0.0),
        left_reserved: ((f64::from(work.position.x) - phys_x) / scale).max(0.0),
        right_reserved: ((phys_x + phys_w
            - f64::from(work.position.x)
            - f64::from(work.size.width))
            / scale)
            .max(0.0),
    })
}

pub(crate) fn resolve_host<R: tauri::Runtime>(
    app: &AppHandle<R>,
    previous: Option<&BoundDisplay>,
) -> Option<BoundDisplay> {
    let mon = app
        .get_webview_window("main")
        .and_then(|main| main.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())?;
    bound_from_monitor(&mon, previous)
}

pub(crate) fn same_host(left: &BoundDisplay, right: &BoundDisplay) -> bool {
    left.phys_x == right.phys_x
        && left.phys_y == right.phys_y
        && left.phys_w == right.phys_w
        && left.phys_h == right.phys_h
        && left.scale == right.scale
        && left.logical_x == right.logical_x
        && left.logical_y == right.logical_y
}

pub(crate) fn pointer_local(x: f64, y: f64, host: &BoundDisplay) -> (f64, f64) {
    #[cfg(target_os = "macos")]
    return macos_local(x, y, host.logical_x, host.logical_y);
    #[cfg(target_os = "windows")]
    return windows_local(x, y, host.phys_x, host.phys_y, host.scale);
}

pub(crate) fn point_inside(host: &BoundDisplay, x: f64, y: f64) -> bool {
    x >= 0.0 && y >= 0.0 && x < host.screen_w && y < host.screen_h
}

fn cursor_host(monitors: &[BoundDisplay], (x, y): (f64, f64)) -> Option<&BoundDisplay> {
    monitors.iter().find(|host| {
        let (lx, ly) = pointer_local(x, y, host);
        point_inside(host, lx, ly)
    })
}

fn cursor_location() -> Option<(f64, f64)> {
    #[cfg(target_os = "macos")]
    return crate::input::poll_cursor_location();
    #[cfg(target_os = "windows")]
    return crate::input::poll_cursor_physical().map(|(x, y)| (f64::from(x), f64::from(y)));
}

fn resolve_monitors(app: &AppHandle, previous: &[BoundDisplay]) -> Vec<BoundDisplay> {
    app.available_monitors().unwrap_or_default().iter().filter_map(|mon| {
        let old = previous.iter().find(|host| {
            host.phys_x == f64::from(mon.position().x) && host.phys_y == f64::from(mon.position().y)
        });
        bound_from_monitor(mon, old)
    }).collect()
}

/// Resolve secondary-display hosts while avoiding known Windows virtual
/// adapters. The primary monitor is always retained, even when its vendor
/// name contains a marker. Users can still keep a virtual adapter by leaving
/// external display snow off and using the primary surface.
pub(crate) fn resolve_external_monitors(
    app: &AppHandle,
    previous: &[BoundDisplay],
    include_virtual: bool,
) -> Vec<BoundDisplay> {
    let primary_position = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|mon| (mon.position().x, mon.position().y));
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .filter(|mon| {
            #[cfg(not(target_os = "windows"))]
            let _ = (mon, include_virtual);
            #[cfg(target_os = "windows")]
            {
                let pos = mon.position();
                return include_virtual
                    || !crate::window_watch::is_probably_virtual_display(
                        mon.name().map(String::as_str),
                        primary_position == Some((pos.x, pos.y)),
                    );
            }
            #[cfg(not(target_os = "windows"))]
            {
                let _ = primary_position;
                true
            }
        })
        .filter_map(|mon| {
            let old = previous.iter().find(|host| {
                host.phys_x == f64::from(mon.position().x) && host.phys_y == f64::from(mon.position().y)
            });
            bound_from_monitor(mon, old)
        })
        .collect()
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
    let visible = inner.mode().needed() && !inner.fs_hidden && !inner.capture_failure;
    let snow_blocked = snow_suppressed(&inner.config, inner.bound.as_ref(), &inner.last_sample);
    Some(NativeState {
        ignore_cursor: !inner.config.enabled || !visible || !inner.watchdog.capture || snow_blocked,
        visible,
        level: native::overlay_level(),
        #[cfg(target_os = "macos")]
        collection_behavior: native::collection_behavior(!inner.config.enabled || inner.config.avoid_fullscreen),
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

pub(crate) fn native_handle<R: tauri::Runtime>(win: &WebviewWindow<R>) -> tauri::Result<usize> {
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

#[cfg(any(target_os = "windows", test))]
fn windows_capture_exclusions(
    inner: &mut Inner,
    taskbar_exclusions: impl FnOnce(&BoundDisplay) -> Option<Vec<SnowRect>>,
    pointer_allowed: impl FnOnce(&BoundDisplay, &[SnowRect]) -> bool,
) -> Vec<SnowRect> {
    let exclusions = if inner.config.enabled && inner.watchdog.capture {
        inner.bound.as_ref().and_then(|host| {
            let mut exclusions = taskbar_exclusions(host)?;
            // Refresh the taskbar without dropping the configured icon gutters.
            append_desktop_icon_exclusions(&inner.config, host, &mut exclusions);
            pointer_allowed(host, &exclusions).then_some(exclusions)
        })
    } else {
        None
    };
    if inner.watchdog.capture && exclusions.is_none() {
        inner.watchdog.note_hit(false, false);
    }
    exclusions.unwrap_or_default()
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
    let exclusions = windows_capture_exclusions(
        inner,
        |host| native::taskbar_geometry(host).map(|geometry| geometry.exclusions),
        native::capture_pointer_allowed,
    );
    let Some(mut desired) = native_state(inner, overlay.created_generation) else {
        return Ok(());
    };
    #[cfg(target_os = "windows")]
    {
        desired.exclusions = exclusions;
    }
    desired.raised_siblings = SIBLINGS.map(|label| {
        app.get_webview_window(label)
            .and_then(|win| sibling_handle(&win))
    });
    let raw = native_handle(&overlay.window).map_err(|err| err.to_string())?;
    let result = apply_verified_native_state(inner, desired, &mut overlay.applied_native, |change| {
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
    });
    inner.trail.native_ready = result.is_ok() && !inner.capture_failure;
    result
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
    if !matches!(kind, ReleaseKind::Deadline) { dock_drag::cancel(inner); }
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
        if !inner.session_live(gen) || !inner.config.enabled {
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

fn wake_worker(worker: &Mutex<Option<std::thread::Thread>>) {
    if let Ok(worker) = worker.lock() {
        if let Some(worker) = worker.as_ref() {
            worker.unpark();
        }
    }
}

fn guard_loop(app: AppHandle, state: Arc<SnowState>, gen: u64) {
    let bridge = app.state::<Arc<BridgeState>>();
    let privacy = TrailPrivacy::live(&bridge);
    loop {
        let checking = {
            let inner = lock(&state);
            if !inner.session_live(gen) {
                break;
            }
            inner.config.enabled || inner.trail.pending_move.is_some() || inner.trail.pending_click.is_some()
                || inner.trail.held_click.is_some()
                || inner.trail.activity.is_some()
        };
        if checking {
            std::thread::park_timeout(Duration::from_millis(20));
        } else {
            std::thread::park();
        }
        check_interaction(&app, &state, gen, true);
        process_trail_input(&state, gen, &privacy, Instant::now());
        dock_drag::drain(
            &state, gen, &privacy, Instant::now(), crate::input::dock_primary_held,
            #[cfg(target_os = "windows")]
            |(x, y), target| crate::input::dock_background(x, y, target),
            #[cfg(target_os = "macos")]
            |_, _| true,
        );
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
    *POLL_THREAD.lock().unwrap_or_else(|err| err.into_inner()) =
        overlay.poll.as_ref().map(|worker| worker.thread().clone());
    let guard_app = app.clone();
    let guard_state = Arc::clone(state);
    let guard = std::thread::Builder::new()
        .name("snow-guard".to_string())
        .spawn(move || guard_loop(guard_app, guard_state, gen))
        .map_err(|err| err.to_string())?;
    *GUARD_THREAD.lock().unwrap_or_else(|err| err.into_inner()) = Some(guard.thread().clone());
    overlay.guard = Some(guard);
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    {
        let mirror_app = app.clone();
        let mirror_state = Arc::clone(state);
        // If a secondary presentation worker cannot be created, the
        // original overlay still works with no new privileges.
        overlay.mirror = std::thread::Builder::new()
            .name("snow-secondary".into())
            .spawn(move || mirror::worker(mirror_app, mirror_state, gen)).ok();
    }
    Ok(())
}

fn create_overlay(
    app: &AppHandle,
    state: &Arc<SnowState>,
    life: &mut Lifecycle,
    created_generation: u64,
) -> Result<(), String> {
    let _ = take_escape();
    let mode = lock(state).mode();
    let monitors = if mode == OverlayMode::Trail { resolve_monitors(app, &[]) } else { Vec::new() };
    let host = (mode == OverlayMode::Trail).then(cursor_location).flatten()
        .and_then(|pt| cursor_host(&monitors, pt).cloned())
        .or_else(|| resolve_host(app, None)).ok_or_else(|| "无法定位桌面效果显示器".to_string())?;
    let sample = sample_overlay(&host, mode);
    let now = Instant::now();
    let blurred = {
        let mut inner = lock(state);
        inner.trail.monitors = monitors;
        inner.accept_sample(host.clone(), sample, now, geometry_ms());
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
        mirror: None,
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
    TRAIL_INPUT_ENABLED.store(false, Ordering::Release);
    dock_drag::set_lane(None);
    *GUARD_THREAD.lock().unwrap_or_else(|err| err.into_inner()) = None;
    *POLL_THREAD.lock().unwrap_or_else(|err| err.into_inner()) = None;
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    mirror::shutdown(state);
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
        [overlay.poll, overlay.guard, overlay.mirror],
    ));
    restored
}

fn retirement_barrier<const N: usize>(
    destroyed: Option<watch::Receiver<bool>>,
    workers: [Option<std::thread::JoinHandle<()>>; N],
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

struct TrailEdit<'a> {
    config: CursorTrailConfig,
    save: &'a dyn Fn(CursorTrailConfig) -> Result<(), String>,
}

pub(crate) fn restore_on_startup(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<Arc<SnowState>>();
    restore_enabled(&state, || {
        commit_on_main(app, &state, false, false, &SnowSceneConfig::clone)
    })
}

pub(crate) fn is_snow_enabled(app: &AppHandle) -> bool {
    app.try_state::<Arc<SnowState>>()
        .map(|state| lock(&state).config.enabled)
        .unwrap_or(false)
}

/// 当用户在设置中心或托盘切换全局「看剧与全屏免打扰」时，同步冬日飘雪避让策略并立即生效。
pub(crate) fn apply_global_avoid_fullscreen(app: &AppHandle, avoid_fullscreen: bool) {
    let Some(state) = app.try_state::<Arc<SnowState>>() else {
        return;
    };
    let state = Arc::clone(&state);
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if lock(&state).config.avoid_fullscreen == avoid_fullscreen {
            return;
        }
        let _ = commit_config(&handle, &state, true, false, move |cfg| {
            let mut next = cfg.clone();
            next.avoid_fullscreen = avoid_fullscreen;
            next
        })
        .await;
        wake_worker(&POLL_THREAD);
    });
}

fn restore_enabled(state: &SnowState, start: impl FnOnce() -> ConfigCommit) -> Result<(), String> {
    if !lock(state).mode().needed() {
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
    commit_shared_lifecycle(app, state, life, change, save, None, capture_requested, create, sync)
}

fn commit_shared_lifecycle<W: OverlayWindow>(
    app: &AppHandle<impl tauri::Runtime>,
    state: &SnowState,
    life: &mut Lifecycle<W>,
    change: &impl Fn(&SnowSceneConfig) -> SnowSceneConfig,
    save: Option<impl Fn(&SnowSceneConfig) -> Result<(), String>>,
    trail_edit: Option<TrailEdit<'_>>,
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
        let (mut next, previous, old_trail, active, support, blocked) = {
            let inner = lock(state);
            (
                change(&inner.config), inner.config.clone(), inner.trail.config, inner.active,
                inner.screen_capture_hide.support, inner.capture_failure,
            )
        };
        next.interactive_mode = false;
        let next_trail = trail_edit.as_ref().map_or(old_trail, |edit| edit.config);
        let previous_mode = OverlayMode::new(previous.enabled, old_trail.enabled);
        let next_mode = OverlayMode::new(next.enabled, next_trail.enabled);
        let enabling = next_mode.needed() && !active;
        let disabling = !next_mode.needed() && (previous_mode.needed() || active);
        if support != "supported" && next.hide_from_screen_capture {
            if capture_requested || next_trail.enabled {
                return Err("当前系统不支持雪景录屏隐藏".into());
            }
            if next.enabled {
                // Preserve the existing snow-only fallback on unsupported systems.
                next.hide_from_screen_capture = false;
            }
        }
        let capture_changed = next.hide_from_screen_capture != previous.hide_from_screen_capture;
        let retry_capture = capture_requested || capture_changed || enabling;
        let requested_hide = next.hide_from_screen_capture;
        // A running/starting overlay must verify a protection change before it goes to disk.
        let defer_save = next_mode.needed() && retry_capture && (requested_hide || active || blocked);
        let new_trail = next_trail.enabled && !old_trail.enabled;
        if let Some(edit) = &trail_edit {
            if new_trail && blocked {
                return Err("系统未能验证录屏隐藏，桌面拖尾未开启。".into());
            }
            if !new_trail {
                (edit.save)(edit.config)?;
            }
        }
        if let Some(save) = &save {
            if !defer_save {
                let mut disk = next.clone();
                if blocked && !retry_capture { disk.enabled = false; }
                save(&disk)?;
            }
        }
        #[cfg(any(target_os = "windows", target_os = "macos"))]
        let mirror_changed = {
            let was = mirror::wanted(&previous);
            let now = mirror::wanted(&next);
            if was && !now {
                // Commit runs on the native UI thread. Never leave the other
                // HWND visible until the sampler's next heartbeat.
                mirror::shutdown(state);
            } else if retry_capture || !next.enabled {
                mirror::hide_for_transition(state);
            }
            was != now
        };
        let gen = {
            let mut inner = lock(state);
            if old_trail != next_trail || (old_trail.enabled && previous_mode != next_mode) {
                inner.clear_trail(true);
            }
            if previous_mode.scan_surfaces() != next_mode.scan_surfaces() {
                inner.surfaces = SurfaceTracker::default();
                inner.watchdog.release();
                inner.trail.display_switch = None;
            }
            dock_drag::cancel(&mut inner);
            inner.config = next;
            inner.trail.config = next_trail;
            if retry_capture || disabling {
                inner.capture_failure = false;
            }
            if enabling {
                inner.generation = inner.generation.wrapping_add(1);
                inner.watchdog.release();
            }
            // Stay hidden until the first fullscreen sample if protection is enabled.
            inner.fs_hidden = if next_mode == OverlayMode::Trail {
                inner.last_sample.fullscreen
            } else if next_trail.enabled {
                (inner.config.avoid_fullscreen && inner.surfaces.last.is_none())
                    || (inner.last_sample.fullscreen
                        && (!inner.config.enabled || inner.config.avoid_fullscreen))
            } else {
                let blocked = snow_suppressed(&inner.config, inner.bound.as_ref(), &inner.last_sample);
                inner.config.avoid_fullscreen && (inner.surfaces.last.is_none() || blocked)
            };
            inner.generation
        };
        #[cfg(any(target_os = "windows", target_os = "macos"))]
        if mirror_changed {
            if let Some(worker) = life.overlay.as_ref().and_then(|overlay| overlay.mirror.as_ref()) {
                worker.thread().unpark();
            }
        }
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
        if let Some(edit) = &trail_edit {
            if new_trail {
                let saved = if capture_failed {
                    Err("系统未能验证录屏隐藏，桌面拖尾未开启。".into())
                } else {
                    (edit.save)(edit.config)
                };
                if let Err(err) = saved {
                    lock(state).trail.config = old_trail;
                    return Err(if enabling {
                        failure_with_cleanup(err, end_overlay(app, state, life, gen, EndReason::Failed))
                    } else {
                        err
                    });
                }
            }
        }
        TRAIL_INPUT_ENABLED.store(next_trail.enabled, Ordering::Release);
        if next_mode != previous_mode {
            wake_worker(&POLL_THREAD);
            wake_worker(&GUARD_THREAD);
        }
        emit_state(app, state, true, true, None);
        if defer_save {
            if capture_failed {
                let err = "系统未能验证录屏隐藏，雪层已隐藏。".to_string();
                return Err(if let Some(save) = &save {
                    let mut safe = previous;
                    safe.enabled = false;
                    safe.interactive_mode = false;
                    safe.hide_from_screen_capture = if next_trail.enabled {
                        requested_hide || safe.hide_from_screen_capture
                    } else {
                        snapshot(state).hide_from_screen_capture
                    };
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
        reduced_motion: sample.reduced_motion,
        fullscreen_active: snow_suppressed(&inner.config, inner.bound.as_ref(), sample),
        battery_saver_active: sample.battery_saver,
        effective_save_battery: effective,
        interactive_mode: inner.watchdog.interactive,
        capture_active: inner.watchdog.capture,
        screen_capture_hide: inner.capture_view(),
        platform: platform_name().to_string(),
        surface_count: sample.windows.len(),
        dock_detected: sample.dock.is_some(),
        dock_playable: inner.bound.as_ref().is_some_and(|h| dock_drag::supported(h, sample)),
    }
}

fn emit_state<R: tauri::Runtime>(
    app: &AppHandle<R>,
    state: &SnowState,
    config: bool,
    env: bool,
    retiring: Option<SnowStreams>,
) {
    let (config, env, streams, pet_change, trail) = {
        let mut inner = lock(state);
        let active = inner.pet_snow_active();
        let changed = inner.last_pet_snow.replace(active) != Some(active);
        (
            config.then(|| view(&inner.config, inner.watchdog.interactive)),
            env.then(|| env_event(&inner, &inner.last_sample)),
            retiring.unwrap_or_else(|| inner.streams.clone()),
            changed.then_some(active),
            config.then(|| inner.trail.stream_change()).flatten(),
        )
    };
    if let Some(active) = pet_change {
        let _ = app.emit_to("main", "pet-snow-active", active);
    }
    if let Some(config) = config {
        let _ = app.emit_to("pet-menu", "snow-config-changed", &config);
        streams.send(SnowStreamEvent::ConfigChanged(config));
    }
    if let Some(trail) = trail {
        streams.send(SnowStreamEvent::TrailConfig(trail));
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
            if !inner.session_live(gen) || !inner.config.enabled {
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
        dock_playable: false,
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
        fullscreen_active: snow_suppressed(&inner.config, Some(host), sample),
        battery_saver_active: sample.battery_saver,
        effective_save_battery: effective,
        interactive_mode: inner.watchdog.interactive,
        capture_active: inner.watchdog.capture,
        screen_capture_hide: inner.capture_view(),
        platform: platform_name().to_string(),
        surface_count: sample.windows.len(),
        dock_detected: sample.dock.is_some(),
        dock_playable: dock_drag::supported(host, sample),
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
        if inner.surfaces.last.is_some() || (inner.active && !inner.config.enabled) {
            return read(&inner, inner.bound.as_ref(), &inner.last_sample);
        }
    }
    let host = resolve_host(app, None);
    let sample = host.as_ref().map(sample_platform).unwrap_or_default();
    let inner = lock(state);
    if inner.surfaces.last.is_some() || (inner.active && !inner.config.enabled) {
        read(&inner, inner.bound.as_ref(), &inner.last_sample)
    } else {
        read(&inner, host.as_ref(), &sample)
    }
}

impl SnowSurfacesEvent {
    fn from_sample(
        host: Option<&BoundDisplay>,
        sample: &PlatformSample,
        fullscreen_active: bool,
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
            fullscreen_active,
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
            let blocked = snow_suppressed(&inner.config, host, sample);
            SnowSurfacesEvent::from_sample(host, sample, blocked, geometry_ms(), false, false)
        });
        SnowStateDto {
            config: view(&inner.config, inner.watchdog.interactive),
            active: inner.active && inner.config.enabled,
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
    live_drag_until: Option<Instant>,
    grip_until: Option<Instant>,
    title_grip: Option<TitleGrip>,
    pending_title_activation: Option<PendingTitleActivation>,
    live_ledge: Option<LiveLedge>,
}

// A system control may precede every normal window without covering
// the title bar. Test the actual hit point, not its global z-index.
#[derive(Clone, Copy, PartialEq)]
struct TitleGrip {
    id: u64,
    pid: u32,
    z: u32,
    dx: f64,
    dy: f64,
    until: Instant,
}

impl TitleGrip {
    fn warm(self, now: Instant) -> bool {
        now + TITLE_GRIP_LIMIT - GRIP_WARMUP < self.until
    }

    fn visible(self, w: &SnowWindowDto, blockers: &[SnowOccluderDto], now: Instant) -> bool {
        now < self.until && self.id == w.id && self.pid == w.owner_pid && self.z == w.z_order
            && self.dx >= 6.0 && self.dx < w.w - 6.0 && (0.0..40.0).contains(&self.dy)
            && blockers.iter().any(|r| occludes(r, w))
            && self.exposed_at(w.x, w.y, blockers)
    }

    fn exposed_at(self, left: f64, top: f64, blockers: &[SnowOccluderDto]) -> bool {
        let (x, y) = (left + self.dx, top + self.dy);
        !blockers.iter().any(|r| {
            r.z_order < self.z && x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h
        })
    }
}

#[derive(Clone, Copy, PartialEq)]
struct PendingTitleActivation {
    grip: TitleGrip,
    expires: Instant,
}

#[derive(Clone, Copy)]
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
enum TitleActivation {
    Moving(TitleGrip),
    Waiting(TitleGrip),
    Resume(PendingTitleActivation),
}

/// Holds only the latest translated position. A full scan always wins, even
/// if a reversal took the window exactly back to the previous full sample.
struct LiveLedge {
    until: Instant,
    window: SnowWindowDto,
    shifted: bool,
    activation_grip: Option<TitleGrip>,
}

fn occludes(occ: &SnowOccluderDto, win: &SnowWindowDto) -> bool {
    occ.z_order == win.z_order && occ.x == win.x && occ.y == win.y && occ.w == win.w && occ.h == win.h
}

impl LiveLedge {
    fn confirm(
        old: &PlatformSample, new: &PlatformSample, now: Instant, shifted: bool,
        title_grip: Option<TitleGrip>,
    ) -> Option<Self> {
        let focus = new.foreground;
        // Windows keeps pinned app windows ahead of the active app. Match
        // the foreground by both HWND and PID, never by the pointer alone.
        let index = if cfg!(target_os = "windows") {
            new.windows.iter().position(|w| w.id == focus.window && w.owner_pid == focus.pid)
                .unwrap_or(0)
        } else { 0 };
        let a = old.windows.get(index)?;
        let b = new.windows.get(index)?;
        let front = b.id == focus.window && b.owner_pid == focus.pid;
        let held = title_grip.is_some_and(|grip| grip.visible(b, &new.occluders, now));
        // A real press on a stable title bar can prime the very first move.
        // Only native movement, never a held/stationary pointer, sustains it.
        let priming = held && title_grip.is_some_and(|grip| grip.warm(now));
        // NSWorkspace may identify an active application with no regular
        // window. Only a confirmed, uncovered grip can disambiguate that case.
        let missing_focus = focus.window == 0 && !(cfg!(target_os = "macos") && held);
        // Only a real foreground window may use the Windows fast path
        // below another rect. Keep the existing nonactivating grip rule.
        if (cfg!(target_os = "windows") && !front && b.z_order != 0)
            || (!front && !held) || focus.pid == 0 || missing_focus
            || focus.pid != old.foreground.pid || focus.window != old.foreground.window
            || b.id == 0 || b.id != a.id || b.owner_pid == 0 || b.owner_pid != a.owner_pid
            || b.z_order != a.z_order || (b.w - a.w).abs() > 0.001 || (b.h - a.h).abs() > 0.001
            || (!priming && !shifted && a.x == b.x && a.y == b.y)
            || new.windows[..index] != old.windows[..index]
            || new.windows[index + 1..] != old.windows[index + 1..]
            || new.occluders.len() != old.occluders.len()
            || !new.occluders.iter().zip(&old.occluders).all(|(y, x)| {
                if y.z_order == b.z_order { occludes(y, b) && occludes(x, a) } else { y == x }
            })
            || !new.occluders.iter().any(|o| occludes(o, b))
            || old.dock != new.dock || old.interaction_exclusions != new.interaction_exclusions
            || old.fullscreen || new.fullscreen || new.reduced_motion
        {
            return None;
        }
        Some(Self { until: now + LEDGE_RECONCILE, window: b.clone(), shifted: false, activation_grip: None })
    }

    // Only the first *authoritative* post-activation sample can rebase z-order.
    // The native move/size loop and the original title press already match the
    // exact window. Ignore only the order numbers renumbered by activation.
    fn after_activation(
        old: &PlatformSample, new: &PlatformSample, grip: TitleGrip, now: Instant,
    ) -> Option<Self> {
        if !grip.warm(now) || old.fullscreen || new.fullscreen || new.reduced_motion
            || old.dock != new.dock || old.interaction_exclusions != new.interaction_exclusions
            || new.foreground.pid == 0 || new.foreground.pid != grip.pid || new.foreground.window != grip.id
            || new.windows.len() >= MAX_WINDOWS || new.occluders.len() >= MAX_OCCLUDERS
        { return None; }
        let a = old.windows.iter().find(|w| w.id == grip.id && w.owner_pid == grip.pid)?;
        let b = new.windows.iter().find(|w| w.id == grip.id && w.owner_pid == grip.pid)?;
        let current = TitleGrip { z: b.z_order, ..grip };
        if !grip.visible(a, &old.occluders, now) || !current.visible(b, &new.occluders, now)
            || (a.w, a.h, a.corner_radius) != (b.w, b.h, b.corner_radius)
        { return None; }
        let others = |s: &PlatformSample| s.windows.iter().filter(|w| w.id != grip.id)
            .map(|w| (w.id, w.owner_pid, w.x, w.y, w.w, w.h, w.corner_radius)).collect::<Vec<_>>();
        let blockers = |s: &PlatformSample, win: &SnowWindowDto| s.occluders.iter()
            .filter(|o| !occludes(o, win)).map(|o| (o.x, o.y, o.w, o.h)).collect::<Vec<_>>();
        if others(old) != others(new) || blockers(old, a) != blockers(new, b) {
            return None;
        }
        Some(Self {
            until: now + LEDGE_RECONCILE, window: b.clone(), shifted: false, activation_grip: Some(current),
        })
    }

    fn translate(&mut self, frame: SnowRect, host: &BoundDisplay) -> Option<bool> {
        let w = &mut self.window;
        if ![frame.x, frame.y, frame.w, frame.h].iter().all(|v| v.is_finite())
            || (frame.w - w.w).abs() > 0.001 || (frame.h - w.h).abs() > 0.001
            || frame.x >= host.screen_w || frame.y >= host.screen_h
            || frame.x + frame.w <= 0.0 || frame.y + frame.h <= 0.0
            || (frame.x - w.x).abs() > host.screen_w * 0.25
            || (frame.y - w.y).abs() > host.screen_h * 0.25
        {
            return None;
        }
        if w.x == frame.x && w.y == frame.y {
            return Some(false);
        }
        w.x = frame.x;
        w.y = frame.y;
        self.shifted = true;
        Some(true)
    }
}

impl SurfaceTracker {
    fn moving(&self, now: Instant) -> bool {
        self.drag_until.is_some_and(|until| now < until)
    }

    // Start the existing window sampler before the first frame changes.
    // A button edge only identifies a candidate, never a window position.
    fn grip_hint(&mut self, kind: PointerEventKind, x: f64, y: f64, now: Instant) -> bool {
        if matches!(kind, PointerEventKind::Up(PointerButton::Primary)) {
            self.title_grip = None;
            self.pending_title_activation = None;
            return self.grip_until.take().is_some() && self.moving(now);
        }
        if !matches!(kind, PointerEventKind::Down(PointerButton::Primary)) {
            return false;
        }
        self.title_grip = None;
        self.pending_title_activation = None;
        let Some(last) = &self.last else { return false };
        // A pinned HUD elsewhere must not cost the first frames of a drag.
        // Prime on exposed title strips only, never a shelf or resize margin.
        let limit = if cfg!(target_os = "windows") { last.windows.len() } else { 1 };
        if y >= last.work_area_top && !last.interaction_exclusions.iter().any(|r| {
            x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h
        }) && !last.dock.as_ref().is_some_and(|d| {
            x >= d.x && y >= d.y && x < d.x + d.w && y < d.y + d.h
        }) {
            self.title_grip = last.windows.iter().take(limit).find_map(|w| {
                let grip = TitleGrip {
                    id: w.id, pid: w.owner_pid, z: w.z_order,
                    dx: x - w.x, dy: y - w.y, until: now + TITLE_GRIP_LIMIT,
                };
                grip.visible(w, &last.occluders, now).then_some(grip)
            });
        }
        let on_grip = self.title_grip.is_some() || last.windows.iter().find(|w| {
            x >= w.x - 6.0 && y >= w.y - 6.0 && x <= w.x + w.w + 6.0 && y <= w.y + w.h + 6.0
        }).is_some_and(|w| {
            y <= w.y + 52.0 || y >= w.y + w.h - 6.0 || x <= w.x + 6.0 || x >= w.x + w.w - 6.0
        });
        self.grip_until = on_grip.then_some(now + GRIP_WARMUP);
        on_grip
    }

    fn update(
        &mut self,
        host: &BoundDisplay,
        sample: &PlatformSample,
        fullscreen_active: bool,
        host_changed: bool,
        now: Instant,
        ts_ms: u64,
        reconcile: bool,
    ) -> Option<SnowSurfacesEvent> {
        let mut space_switched = false;
        if let Some(old) = &self.last {
            let changed = old.windows != sample.windows || old.occluders != sample.occluders;
            if changed {
                self.drag_until = Some(now + DRAG_BOOST);
                // Stable IDs only: popup churn and z-order changes are not drags.
                if old.windows.iter().zip(&sample.windows).any(|(a, b)| {
                    a.id == b.id && (a.x != b.x || a.y != b.y || a.w != b.w)
                }) {
                    self.live_drag_until = Some(now + LIVE_DRAG_TAIL);
                }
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
            if !reconcile && !host_changed
                && !changed
                && old.work_area_top == host.work_area_top
                && old.dock == sample.dock
                && old.interaction_exclusions == sample.interaction_exclusions
                && old.fullscreen_active == fullscreen_active
                && old.moving == self.moving(now)
            {
                return None;
            }
        }
        let next = SnowSurfacesEvent::from_sample(
            Some(host),
            sample,
            fullscreen_active,
            ts_ms,
            space_switched,
            self.moving(now),
        );
        self.last = Some(next.clone());
        Some(next)
    }
}

fn append_desktop_icon_exclusions(
    config: &SnowSceneConfig,
    host: &BoundDisplay,
    exclusions: &mut Vec<SnowRect>,
) {
    if !config.enabled || config.desktop_icon_space == 0 {
        return;
    }
    let w = (host.screen_w * 0.22).floor().min(288.0);
    if w > 0.0 {
        if config.desktop_icon_space & 1 != 0 {
            exclusions.push(SnowRect { x: 0.0, y: 0.0, w, h: host.screen_h });
        }
        if config.desktop_icon_space & 2 != 0 {
            exclusions.push(SnowRect { x: host.screen_w - w, y: 0.0, w, h: host.screen_h });
        }
    }
}

impl Inner {
    // This is a request to re-read the *same* moving foreground frame at
    // the end of a Windows scan. A mouse coordinate is never a window rect.
    fn sustained_title(&self, now: Instant) -> Option<TitleGrip> {
        if !cfg!(target_os = "windows") || !self.active || !self.config.enabled
            || !self.config.snow_on_windows || self.fs_hidden || self.watchdog.capture
            || self.watchdog.interactive || self.streams.overlay.is_none()
            || self.last_sample.fullscreen || self.last_sample.reduced_motion
            || save_battery_active(self)
            || !self.surfaces.live_drag_until.is_some_and(|end| now < end)
        { return None; }
        let grip = self.surfaces.title_grip?;
        let focus = self.last_sample.foreground;
        let ledge = self.surfaces.live_ledge.as_ref()?;
        let scanned = self.last_sample.windows.iter().find(|w| w.id == grip.id)?;
        // A fast-frame position can already differ from the last full mask.
        // Test the matching full pair, and check higher blockers at both points.
        (focus.pid == grip.pid && focus.window == grip.id
            && now < ledge.until + LEDGE_RECONCILE
            && ledge.window.id == grip.id && ledge.window.owner_pid == grip.pid
            && grip.visible(scanned, &self.last_sample.occluders, now)
            && grip.exposed_at(ledge.window.x, ledge.window.y, &self.last_sample.occluders)).then_some(grip)
    }

    // Only a measured, visible translation of the held foreground title
    // may interrupt a fast poll. Never arm from pointer motion or a click.
    #[cfg(target_os = "windows")]
    fn drag_wake_target(&self, now: Instant) -> Option<Foreground> {
        let grip = self.sustained_title(now)?;
        let host = self.bound.as_ref()?;
        let ledge = self.surfaces.live_ledge.as_ref()?;
        let w = &ledge.window;
        let sample = &self.last_sample;
        let scanned = sample.windows.iter().find(|v| v.id == grip.id)?;
        if now >= ledge.until || sample.windows.len() >= MAX_WINDOWS
            || sample.occluders.len() >= MAX_OCCLUDERS
            || !host.floating_ledge(scanned.x, scanned.y, scanned.w, scanned.h)
            || !host.floating_ledge(w.x, w.y, w.w, w.h)
            || sample.interaction_exclusions.iter().any(|r| r.contains(w.x + grip.dx, w.y + grip.dy))
        { return None; }
        Some(sample.foreground)
    }

    // The foreground is enumerated near the beginning of EnumWindows,
    // before the remaining windows, shell app bars and environment checks.
    // A slow scan must not label that early position with the final timestamp.
    // Only refresh a translation: keep the full scan authoritative for every
    // layout, size, order, activation, occlusion or power transition.
    fn refresh_scanned_title(
        &self, host: &BoundDisplay, sample: &mut PlatformSample,
        grip: TitleGrip, frame: SnowRect, now: Instant,
    ) -> Option<()> {
        let old = self.bound.as_ref()?;
        if self.sustained_title(now) != Some(grip) || !same_host(old, host)
            || old.work_area_top != host.work_area_top || old.left_reserved != host.left_reserved
            || old.right_reserved != host.right_reserved || old.bottom_reserved != host.bottom_reserved
            || sample.windows.len() >= MAX_WINDOWS || sample.occluders.len() >= MAX_OCCLUDERS
            || (self.config.auto_battery_saver && sample.battery_saver)
            || !host.floating_ledge(frame.x, frame.y, frame.w, frame.h)
        { return None; }
        let mut late = LiveLedge::confirm(&self.last_sample, sample, now, true, Some(grip))?;
        let win = &late.window;
        let original = self.last_sample.windows.iter().find(|w| w.id == grip.id)?;
        if !host.floating_ledge(original.x, original.y, original.w, original.h)
            || !host.floating_ledge(win.x, win.y, win.w, win.h)
            || original.corner_radius != win.corner_radius
            || !grip.visible(win, &sample.occluders, now)
            || !late.translate(frame, host)?
        { return None; }
        let win = sample.windows.iter_mut().find(|w| w.id == grip.id && w.owner_pid == grip.pid)?;
        let mask = sample.occluders.iter().position(|o| occludes(o, win))?;
        // Check the hit at the *new* position as well. The target's own
        // original mask must still exist; only higher windows can block it.
        let (x, y) = (frame.x + grip.dx, frame.y + grip.dy);
        if !grip.exposed_at(frame.x, frame.y, &sample.occluders)
            || sample.interaction_exclusions.iter().any(|r| r.contains(x, y))
        { return None; }
        (win.x, win.y) = (frame.x, frame.y);
        (sample.occluders[mask].x, sample.occluders[mask].y) = (frame.x, frame.y);
        Some(())
    }

    fn accept_sample(
        &mut self,
        host: BoundDisplay,
        sample: PlatformSample,
        now: Instant,
        ts_ms: u64,
    ) -> TickOutcome {
        self.accept_sample_with_activation(host, sample, now, ts_ms, None, None)
    }

    // A retry is stricter than the immediate activation path: it is tied
    // to one unchanged work area and one measured translation of the same
    // exposed floating title. Never spend it on a snap, resize or a popup.
    fn title_retry_geometry(
        &self, host: &BoundDisplay, sample: &PlatformSample, grip: TitleGrip, moved: bool,
    ) -> bool {
        let Some(previous_host) = &self.bound else { return false };
        let work_area = |h: &BoundDisplay| [h.work_area_top, h.bottom_reserved, h.left_reserved, h.right_reserved];
        if work_area(host) != work_area(previous_host) || self.last_sample.battery_saver
            || sample.battery_saver || self.last_sample.reduced_motion
        {
            return false;
        }
        let Some(old) = self.last_sample.windows.iter().find(|w| w.id == grip.id && w.owner_pid == grip.pid)
        else { return false };
        let Some(next) = sample.windows.iter().find(|w| w.id == grip.id && w.owner_pid == grip.pid)
        else { return false };
        let excluded = |w: &SnowWindowDto, s: &PlatformSample| {
            s.interaction_exclusions.iter().any(|r| r.contains(w.x + grip.dx, w.y + grip.dy))
        };
        host.floating_ledge(old.x, old.y, old.w, old.h)
            && host.floating_ledge(next.x, next.y, next.w, next.h)
            && !excluded(old, &self.last_sample) && !excluded(next, sample)
            && ((old.x != next.x || old.y != next.y) == moved)
            && (next.x - old.x).abs() <= host.screen_w * 0.25
            && (next.y - old.y).abs() <= host.screen_h * 0.25
            && (!moved || next.z_order == grip.z)
    }

    fn accept_sample_with_activation(
        &mut self,
        host: BoundDisplay,
        mut sample: PlatformSample,
        now: Instant,
        ts_ms: u64,
        title_activation: Option<TitleActivation>,
        resample: Option<(TitleGrip, SnowRect)>,
    ) -> TickOutcome {
        if cfg!(target_os = "windows") {
            append_desktop_icon_exclusions(&self.config, &host, &mut sample.interaction_exclusions);
            if let Some((grip, frame)) = resample {
                let _ = self.refresh_scanned_title(&host, &mut sample, grip, frame, now);
            }
        }
        let host_changed = !self.bound.as_ref().is_some_and(|old| same_host(old, &host));
        let snow_blocked = snow_suppressed(&self.config, Some(&host), &sample);
        if self.trail.config.enabled {
            if sample.fullscreen || sample.reduced_motion {
                self.gate_trail(false);
            } else if host_changed {
                self.clear_trail(true);
            }
        }
        if host_changed {
            self.trail.native_ready = false;
        }
        let before_interactive = self.watchdog.interactive;
        let before_capture = self.watchdog.capture;
        let capture_area_changed = self.last_sample.interaction_exclusions != sample.interaction_exclusions;
        let switched = self.foreground.update(sample.foreground);
        if (switched && !self.bank.accept_activation(sample.foreground, now))
            || host_changed || capture_area_changed || snow_blocked || !sample.measured_bank
            || self.last_sample.dock != sample.dock || self.last_sample.occluders != sample.occluders
        {
            dock_drag::cancel(self);
        }
        self.bank.sampled = Some(now);
        // A foreground can be observed just before its thread enters
        // GUI_INMOVESIZE. Preserve at most one inert re-based press for the
        // next full scan. This slot cannot prime movement or install a hook.
        let pending = self.surfaces.pending_title_activation.take();
        let activation = if cfg!(target_os = "windows") && !host_changed
            && self.config.enabled && self.config.snow_on_windows && !self.watchdog.capture
            && !self.watchdog.interactive && !self.config.save_battery
            && !(self.config.auto_battery_saver && sample.battery_saver)
        {
            match title_activation {
                Some(TitleActivation::Moving(grip)) if switched && Some(grip) == self.surfaces.title_grip =>
                    LiveLedge::after_activation(&self.last_sample, &sample, grip, now),
                Some(TitleActivation::Waiting(grip)) if switched && Some(grip) == self.surfaces.title_grip
                    && self.title_retry_geometry(&host, &sample, grip, false) =>
                {
                    self.surfaces.pending_title_activation = LiveLedge::after_activation(&self.last_sample, &sample, grip, now)
                        .and_then(|ledge| ledge.activation_grip)
                        .map(|grip| PendingTitleActivation { grip, expires: now + TITLE_ACTIVATION_GRACE });
                    None
                }
                Some(TitleActivation::Resume(p)) if !switched && Some(p) == pending
                    && now < p.expires && self.surfaces.title_grip.is_none()
                    && p.grip.id == self.last_sample.foreground.window
                    && p.grip.pid == self.last_sample.foreground.pid
                    && self.title_retry_geometry(&host, &sample, p.grip, true) =>
                    LiveLedge::after_activation(&self.last_sample, &sample, p.grip, now),
                _ => None,
            }
        } else { None };
        if switched || host_changed || snow_blocked || self.watchdog.capture || activation.is_some() {
            self.surfaces.title_grip = activation.as_ref().and_then(|ledge| ledge.activation_grip);
        }
        if switched || (host_changed && self.bound.is_some()) {
            self.watchdog.on_blur();
        }
        if snow_blocked {
            self.watchdog.on_fullscreen();
        } else {
            self.watchdog.fullscreen = false;
        }
        // 指针拖尾同时开启时，最大化软件仅清屏暂停飘雪而不隐藏整窗，保证光标拖尾照常工作；真正全屏时一并隐藏。
        let hide = if self.trail.config.enabled {
            sample.fullscreen && (!self.config.enabled || self.config.avoid_fullscreen)
        } else {
            snow_blocked && (!self.config.enabled || self.config.avoid_fullscreen)
        };
        let visibility_changed = hide != self.fs_hidden;
        self.fs_hidden = hide;
        let surfaces = self.config.enabled.then(|| {
            let shifted = self.surfaces.live_ledge.take().is_some_and(|l| l.shifted);
            let rebased = activation.is_some();
            if !host_changed && self.config.snow_on_windows && !self.watchdog.capture {
                self.surfaces.live_ledge = activation.or_else(|| LiveLedge::confirm(
                    &self.last_sample, &sample, now, shifted, self.surfaces.title_grip,
                ));
            }
            self.surfaces.update(
                &host,
                &sample,
                snow_blocked,
                host_changed,
                now,
                ts_ms,
                shifted || rebased,
            )
        }).flatten();
        self.bound = Some(host);
        self.last_sample = sample;
        let sig = EnvSig {
            reduced_motion: self.last_sample.reduced_motion,
            fullscreen: snow_blocked,
            battery: self.last_sample.battery_saver,
            effective: save_battery_active(self),
            interactive: self.watchdog.interactive,
            capture: self.watchdog.capture,
            surfaces: self.last_sample.windows.len() as u32,
            dock: self.last_sample.dock.is_some(),
            dock_playable: self.bound.as_ref().is_some_and(|h| dock_drag::supported(h, &self.last_sample)),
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

fn live_ledge_allowed(inner: &Inner, now: Instant) -> bool {
    inner.config.enabled && inner.config.snow_on_windows && !inner.watchdog.capture
        && !inner.fs_hidden && !save_battery_active(inner) && inner.streams.overlay.is_some()
        && inner.surfaces.live_ledge.as_ref().is_some_and(|ledge| {
            let w = &ledge.window;
            let focus = inner.last_sample.foreground;
            now < ledge.until
                && ledge.activation_grip.is_none_or(|g| Some(g) == inner.surfaces.title_grip)
                && ((w.id == focus.window && w.owner_pid == focus.pid)
                || inner.surfaces.title_grip.is_some_and(|grip| {
                    grip.visible(w, &inner.last_sample.occluders, now)
                }))
        })
}

fn try_live_ledge(state: &SnowState, gen: u64) -> bool {
    let (host, focus, target, activation_grip) = {
        let inner = lock(state);
        if !inner.session_live(gen) || !live_ledge_allowed(&inner, Instant::now()) {
            return false;
        }
        let Some(host) = &inner.bound else { return false };
        let Some(ledge) = &inner.surfaces.live_ledge else { return false };
        let target = Foreground { window: ledge.window.id, pid: ledge.window.owner_pid };
        (host.clone(), inner.last_sample.foreground, target, ledge.activation_grip)
    };
    // Never hold the input/scene mutex across a native call.
    #[cfg(target_os = "windows")]
    if activation_grip.is_some() && !crate::input::dock_primary_held() {
        return false;
    }
    #[cfg(not(target_os = "windows"))]
    let _ = activation_grip;
    let Some(rect) = native::live_frame(&host, focus, target) else { return false };
    let (channel, event) = {
        let mut inner = lock(state);
        if !inner.session_live(gen) || !live_ledge_allowed(&inner, Instant::now()) {
            return false;
        }
        let Some(ledge) = &mut inner.surfaces.live_ledge else { return false };
        match ledge.translate(rect, &host) {
            None => return false,
            Some(false) => return true,
            Some(true) => {}
        }
        let event = SnowStreamEvent::SurfaceShift { ts_ms: geometry_ms(), window: ledge.window.clone() };
        (inner.streams.overlay.clone(), event)
    };
    channel.is_some_and(|c| c.send(event).is_ok())
}

fn poll_loop(app: AppHandle, state: Arc<SnowState>, gen: u64) {
    #[cfg(target_os = "windows")]
    let mut wake = native::DragWake::default();
    while lock(&state).session_live(gen) {
        check_interaction(&app, &state, gen, false);
        let started = Instant::now();
        let _ = catch_unwind(AssertUnwindSafe(|| {
            if !try_live_ledge(&state, gen) {
                poll_tick(&app, &state, gen);
            }
        }));
        let live = live_ledge_allowed(&lock(&state), started);
        #[cfg(target_os = "windows")]
        {
            // No scene lock across Win32, including message delivery.
            let target = if live { lock(&state).drag_wake_target(Instant::now()) } else { None };
            if wake.wait_until(target, started + LEDGE_REFRESH) {
                continue;
            }
        }
        if live {
            // Keep the wait local and bounded; park_timeout on Windows may
            // stretch a short wait to the scheduler's full timer quantum.
            std::thread::sleep(LEDGE_REFRESH.saturating_sub(started.elapsed()));
            continue;
        }
        let Some(interval) = current_interval(&state, gen, started) else {
            break;
        };
        let scanned = started.elapsed();
        let remaining = interval.saturating_sub(scanned);
        #[cfg(target_os = "windows")]
        if !remaining.is_zero()
            && precise_drag_fallback(&lock(&state), Instant::now(), interval, scanned)
            && crate::input::dock_primary_held()
        {
            // A confirmed short drag deadline otherwise waits a whole Windows
            // timer quantum (a 16ms park can take 31ms). Leave the idle and
            // power-saving paths interruptible, with no system timer change.
            std::thread::sleep(remaining);
            continue;
        }
        std::thread::park_timeout(remaining);
    }
}

#[cfg(any(target_os = "windows", test))]
fn precise_drag_fallback(inner: &Inner, now: Instant, interval: Duration, scanned: Duration) -> bool {
    // A busy scan keeps the old backoff; don't accelerate costly enumerations.
    if scanned > Duration::from_millis(2) || !matches!(interval, DRAG_INTERVAL | LIVE_DRAG_INTERVAL)
        || !inner.active || !inner.config.enabled || !inner.config.snow_on_windows
        || inner.watchdog.interactive || inner.watchdog.capture || inner.fs_hidden
        || inner.last_sample.fullscreen || inner.last_sample.reduced_motion
        || save_battery_active(inner)
    { return false; }
    let s = &inner.surfaces;
    let Some(grip) = s.title_grip else { return false };
    let Some(w) = inner.last_sample.windows.iter().find(|w| w.id == grip.id) else { return false };
    let fg = inner.last_sample.foreground;
    fg.pid != 0 && fg.pid == w.owner_pid && fg.window == w.id
        && grip.visible(w, &inner.last_sample.occluders, now)
        && (s.drag_until.is_some_and(|t| now + DRAG_BOOST - GRIP_WARMUP < t)
            || s.grip_until.is_some_and(|t| now < t))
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
    if inner.mode() == OverlayMode::Trail {
        return Some(inner.trail.display_switch.as_ref().map_or(TRAIL_SAMPLE_INTERVAL, |(_, since)| {
            TRAIL_DISPLAY_DEBOUNCE.saturating_sub(now.saturating_duration_since(*since))
                .max(Duration::from_millis(1))
        }));
    }
    let snow_paused = inner.fs_hidden
        || snow_suppressed(&inner.config, inner.bound.as_ref(), &inner.last_sample);
    if !snow_paused && !save_battery_active(&inner)
        && inner.surfaces.live_drag_until.is_some_and(|until| now < until)
    {
        return Some(LIVE_DRAG_INTERVAL);
    }
    if inner.surfaces.moving(now) || inner.surfaces.grip_until.is_some_and(|until| now < until) {
        return Some(DRAG_INTERVAL);
    }
    Some(Duration::from_millis(if snow_paused {
        500
    } else if save_battery_active(&inner) {
        83
    } else {
        50
    }))
}

fn poll_tick(app: &AppHandle, state: &SnowState, gen: u64) {
    let (mode, last_host, mut monitors, grip_at_scan_start, previous_focus, held_title, pending) = {
        let inner = lock(state);
        if !inner.session_live(gen) {
            return;
        }
        (
            inner.mode(), inner.bound.clone(), inner.trail.monitors.clone(),
            inner.surfaces.title_grip, inner.last_sample.foreground, inner.sustained_title(Instant::now()),
            inner.surfaces.pending_title_activation,
        )
    };
    let now = Instant::now();
    let host = if mode == OverlayMode::Trail {
        monitors = resolve_monitors(app, &monitors);
        let target = cursor_location().and_then(|pt| cursor_host(&monitors, pt).cloned());
        let mut inner = lock(state);
        if !inner.session_live(gen) || inner.mode() != mode {
            return;
        }
        inner.trail.monitors = monitors;
        let still_connected = last_host.as_ref().is_some_and(|old| {
            inner.trail.monitors.iter().any(|host| same_host(old, host))
        });
        let target = target.filter(|next| !last_host.as_ref().is_some_and(|old| same_host(old, next)));
        inner.trail.follow(target, now);
        inner.trail.settled_display(now, still_connected).or(last_host)
    } else {
        resolve_host(app, last_host.as_ref()).or(last_host)
    };
    let Some(host) = host else {
        return;
    };
    #[cfg(target_os = "windows")]
    let scan_start = Instant::now();
    let sample = sample_overlay(&host, mode);
    #[cfg(target_os = "windows")]
    let resample = held_title.filter(|g| {
        // Only spend an extra native read on a slow reconciliation, never
        // on normal 4 ms translations, idle, mouse hover or saver frames.
        let cost = scan_start.elapsed();
        cost >= LEDGE_REFRESH / 2 && cost < LEDGE_RECONCILE
            && !sample.fullscreen && !sample.reduced_motion && !sample.battery_saver
            && sample.foreground.window == g.id && sample.foreground.pid == g.pid
    }).and_then(|g| {
        let frame = native::live_frame(&host, sample.foreground, sample.foreground)?;
        native::active_move_loop(sample.foreground).then_some((g, frame))
    });
    #[cfg(not(target_os = "windows"))]
    let resample = { let _ = held_title; None };
    #[cfg(target_os = "windows")]
    let title_activation = {
        let fresh = Instant::now();
        let matches = |g: TitleGrip| {
            !sample.fullscreen && !sample.reduced_motion && g.warm(fresh)
                && sample.foreground.window == g.id && sample.foreground.pid == g.pid
        };
        if let Some(p) = pending.filter(|p| fresh < p.expires && matches(p.grip)) {
            native::active_move_loop(sample.foreground).then_some(TitleActivation::Resume(p))
        } else if let Some(g) = grip_at_scan_start.filter(|g| {
            // Keep the previously admitted immediate path's warm check.
            g.warm(now) && !sample.fullscreen && !sample.reduced_motion
                && sample.foreground.window == g.id && sample.foreground.pid == g.pid
                && (previous_focus.pid != g.pid || previous_focus.window != g.id)
        }) {
            match native::held_title_move(sample.foreground) {
                native::TitleMoveState::Moving(_) => Some(TitleActivation::Moving(g)),
                native::TitleMoveState::Waiting if g.warm(fresh) => Some(TitleActivation::Waiting(g)),
                _ => None,
            }
        } else { None }
    };
    #[cfg(not(target_os = "windows"))]
    let title_activation = { let _ = (grip_at_scan_start, previous_focus, pending); None };
    let (outcome, overlay) = {
        let mut inner = lock(state);
        if !inner.session_live(gen) || inner.mode() != mode {
            return;
        }
        let outcome = inner.accept_sample_with_activation(
            host, sample, Instant::now(), geometry_ms(), title_activation, resample,
        );
        dock_drag::set_lane(Some(&inner));
        let overlay = outcome.surfaces.as_ref().and_then(|_| inner.streams.overlay.clone());
        (outcome, overlay)
    };
    if outcome.sync_native {
        schedule_native_sync(app, gen);
    }
    if let (Some(event), Some(channel)) = (outcome.surfaces, overlay) {
        // Tauri Channels are thread-safe. Send to this generation's captured
        // channel directly; a second main-thread hop queues stale window frames.
        let _ = channel.send(SnowStreamEvent::Surfaces(event));
    }
    if outcome.emit_config || outcome.emit_env {
        schedule_state_notice(app, gen, outcome.emit_config, outcome.emit_env);
    }
}

#[derive(Clone, Copy)]
pub(crate) struct TrailInput {
    bank: bool,
    desktop_root: Option<Foreground>,
    #[cfg(target_os = "windows")]
    dock_down: Option<dock_handoff::NativeForeground>,
    #[cfg(target_os = "windows")]
    dock_hit: Option<Foreground>,
    #[cfg(target_os = "windows")]
    dock_press: u64,
    shield_generation: u64,
    captured: Instant,
    wall_time: SystemTime,
    #[cfg(target_os = "windows")]
    focus: crate::focus_policy::CaptureFocus,
}

const TRAIL_INPUT_FRESHNESS: Duration = Duration::from_millis(220);

#[cfg(any(target_os = "windows", test))]
pub(crate) const ES_PASSWORD: i32 = 0x0020;

#[cfg(any(target_os = "windows", test))]
pub(crate) fn windows_trail_password_style_blocked(style: i32) -> bool {
    // An Edit superclass can use any class name, so even a style collision must block.
    style & ES_PASSWORD != 0
}

#[cfg(target_os = "windows")]
type TrailCaptureFocus = crate::focus_policy::CaptureFocus;
#[cfg(target_os = "macos")]
type TrailCaptureFocus = ();

pub(crate) fn capture_trail_input(bridge: &BridgeState, kind: PointerEventKind) -> Option<TrailInput> {
    // A cursor polling fallback is movement only, never evidence of a held button.
    capture_overlay_input(bridge, kind, false, 0., 0.)
}

pub(crate) fn capture_overlay_input(
    bridge: &BridgeState, kind: PointerEventKind, left: bool, x: f64, y: f64,
) -> Option<TrailInput> {
    let bank = left && dock_drag::interested(x, y, kind == PointerEventKind::Move);
    #[cfg(target_os = "windows")]
    let capture_focus = crate::input::trail_capture_focus;
    // Only the primary pressed edge can anchor a foreground handoff. The
    // notification snapshot contains an identity, never a focus/control value.
    #[cfg(target_os = "windows")]
    let (dock_down, dock_hit) = if bank && kind == PointerEventKind::Down(PointerButton::Primary) {
        (crate::input::dock_foreground_snapshot(), crate::input::dock_down_hit(x, y))
    } else { (None, None) };
    #[cfg(target_os = "macos")]
    let capture_focus = || (!crate::input::is_secure_input()).then_some(());
    capture_trail_input_with(
        bridge, kind, bank || TRAIL_INPUT_ENABLED.load(Ordering::Acquire), capture_focus,
    ).map(|input| TrailInput {
        bank,
        #[cfg(target_os = "windows")]
        dock_down,
        #[cfg(target_os = "windows")]
        dock_hit,
        #[cfg(target_os = "windows")]
        dock_press: if bank { crate::input::dock_press_epoch() } else { 0 },
        ..input
    })
}

fn capture_trail_input_with(
    bridge: &BridgeState,
    kind: PointerEventKind,
    enabled: bool,
    capture_focus: impl FnOnce() -> Option<TrailCaptureFocus>,
) -> Option<TrailInput> {
    if matches!(kind, PointerEventKind::Up(_)) || !enabled {
        return None;
    }
    let shield_generation = bridge.shield_generation();
    if bridge.is_shield_active() || bridge.is_privacy_active() {
        return None;
    }
    #[cfg(target_os = "windows")]
    let focus = capture_focus()?;
    #[cfg(target_os = "macos")]
    capture_focus()?;
    let stamp = TrailInput {
        bank: false,
        desktop_root: None,
        #[cfg(target_os = "windows")]
        dock_down: None,
        #[cfg(target_os = "windows")]
        dock_hit: None,
        #[cfg(target_os = "windows")]
        dock_press: crate::input::dock_press_epoch(),
        shield_generation,
        captured: Instant::now(),
        wall_time: SystemTime::now(),
        #[cfg(target_os = "windows")]
        focus,
    };
    (!bridge.is_shield_active() && !bridge.is_privacy_active()
        && shield_generation == bridge.shield_generation()).then_some(stamp)
}

pub(crate) fn clear_private_trail(app: &AppHandle) {
    if let Some(state) = app.try_state::<Arc<SnowState>>() {
        let mut inner = lock(&state);
        dock_drag::cancel(&mut inner);
        if inner.trail.config.enabled {
            inner.gate_trail(false);
        }
    }
}

struct TrailPrivacy<'a> {
    bridge: &'a BridgeState,
    input_blocked: &'a dyn Fn(Option<TrailInput>) -> bool,
    fullscreen: &'a dyn Fn(&BoundDisplay) -> bool,
    uia_blocked: &'a dyn Fn() -> bool,
}

impl<'a> TrailPrivacy<'a> {
    fn live(bridge: &'a BridgeState) -> Self {
        Self {
            bridge,
            #[cfg(target_os = "macos")]
            input_blocked: &|_| crate::input::is_secure_input() || native::trail_session_locked(),
            #[cfg(target_os = "macos")]
            uia_blocked: &|| false,
            #[cfg(target_os = "windows")]
            input_blocked: &|stamp| crate::input::trail_input_blocked(stamp.map(|stamp| stamp.focus)),
            #[cfg(target_os = "windows")]
            uia_blocked: &crate::input::trail_uia_blocked,
            fullscreen: &native::trail_fullscreen,
        }
    }

    fn input_allowed(&self, inner: &Inner, stamp: Option<TrailInput>, now: Instant) -> bool {
        inner.trail.config.enabled
            && !inner.fs_hidden && !inner.capture_failure && inner.trail.native_ready
            && !inner.last_sample.fullscreen && !inner.last_sample.reduced_motion
            && (!inner.config.hide_from_screen_capture || inner.screen_capture_hide.effective)
            && !self.bridge.is_shield_active() && !self.bridge.is_privacy_active()
            && !(self.input_blocked)(stamp)
            && stamp.map_or(true, |stamp| {
                stamp.shield_generation == self.bridge.shield_generation()
                    && now.saturating_duration_since(stamp.captured) <= TRAIL_INPUT_FRESHNESS
                    // On macOS the monotonic clock can stop during sleep; discard any old wake-up input.
                    && stamp.wall_time.elapsed().is_ok_and(|elapsed| elapsed <= TRAIL_INPUT_FRESHNESS)
            })
    }
}

#[derive(Clone, Copy)]
enum TrailEvent {
    Move { x: f64, y: f64 },
    Leave,
    Click(PointerClick),
}

#[derive(Clone, Copy)]
struct PendingTrailInput {
    event: TrailEvent,
    stamp: TrailInput,
    queued: Instant,
}

fn process_trail_input(state: &SnowState, gen: u64, privacy: &TrailPrivacy<'_>, now: Instant) {
    let (host, epoch, pending, stamp) = {
        let mut inner = lock(state);
        if !inner.session_live(gen) || !inner.trail.config.enabled {
            return;
        }
        // No promotion of old input: a hold must expire even if the mouse never moves.
        if inner.trail.held_click.as_ref().is_some_and(|c| {
            now.saturating_duration_since(c.stamp.captured) >= TRAIL_INPUT_FRESHNESS
        }) {
            inner.trail.held_click = None;
        }
        let click_ready = inner.trail.pending_click.as_ref().is_some_and(|click| {
            now.saturating_duration_since(click.queued) >= TRAIL_CLICK_SETTLE
        });
        let pending = if click_ready {
            inner.trail.pending_click.take()
        } else {
            inner.trail.pending_move.take()
        };
        let waiting = pending.as_ref().or(inner.trail.pending_click.as_ref())
            .or(inner.trail.held_click.as_ref());
        if waiting.is_none() && !inner.trail.activity.is_some_and(|at| {
            now.saturating_duration_since(at) < TRAIL_IDLE
        }) {
            inner.trail.activity = None;
            return;
        }
        let stamp = waiting.map(|input| input.stamp);
        let Some(host) = inner.bound.clone().filter(|_| privacy.input_allowed(&inner, stamp, now)) else {
            inner.gate_trail(false);
            return;
        };
        (host, inner.trail.epoch, pending, stamp)
    };
    // WindowServer and UIA may block. Never hold the overlay lock or run these on a hook/UI thread.
    let protected = (privacy.uia_blocked)() || (privacy.fullscreen)(&host);
    let finish = |open| {
        let mut inner = lock(state);
        if !inner.session_live(gen) || inner.trail.epoch != epoch {
            return;
        }
        let now = now.max(Instant::now());
        let allowed = open && privacy.input_allowed(&inner, stamp, now);
        if !inner.gate_trail(allowed) {
            return;
        }
        match pending.map(|input| input.event) {
            Some(TrailEvent::Move { x, y }) => {
                if let Some(event) = take_pointer(&mut inner, x, y, true) {
                    inner.trail.activity = Some(now);
                    inner.streams.send(SnowStreamEvent::Pointer(event));
                }
            }
            Some(TrailEvent::Click(click)) if inner.trail.config.click_ripple => {
                inner.trail.activity = Some(now);
                inner.streams.send(SnowStreamEvent::PointerClick(click));
            }
            Some(TrailEvent::Leave) => {
                let leaving = inner.last_pointer.is_some();
                inner.clear_trail(false);
                if leaving && inner.config.enabled {
                    inner.streams.send(SnowStreamEvent::Pointer(SnowPointerEvent {
                        x: 0.0, y: 0.0, inside: false, ts_ms: now_ms(),
                    }));
                }
            }
            _ => {}
        }
    };
    if protected || !privacy.bridge.with_open_trail_input(|| finish(true)) {
        finish(false);
    }
}

fn take_pointer(inner: &mut Inner, x: f64, y: f64, inside: bool) -> Option<SnowPointerEvent> {
    let now = now_ms();
    if inside {
        if !pointer_due(inner, x, y, now) {
            return None;
        }
        inner.last_pointer_ms = now;
        inner.last_pointer = Some((x, y));
    } else if inner.last_pointer.take().is_none() {
        return None;
    }
    Some(SnowPointerEvent { x, y, inside, ts_ms: now })
}

fn pointer_due(inner: &Inner, x: f64, y: f64, now: u64) -> bool {
    // macOS has already coalesced moves at the input tap. A second 33/50 ms
    // cutoff can discard the *last* approach to a small snow target. No
    // additional sampling, and a press still never acts as a movement.
    let gap = if cfg!(target_os = "macos") && inner.config.enabled && inner.watchdog.interactive {
        0
    } else {
        inner.mode().pointer_gap_ms(save_battery_active(inner))
    };
    now.saturating_sub(inner.last_pointer_ms) >= gap
        && !inner.last_pointer.is_some_and(|(prev_x, prev_y)| {
            (x - prev_x).abs() < 0.5 && (y - prev_y).abs() < 0.5
        })
}

fn trail_capture_allowed(
    inner: &mut Inner,
    privacy: &TrailPrivacy<'_>,
    stamp: Option<TrailInput>,
    now: Instant,
) -> Option<TrailInput> {
    let stamp = stamp.filter(|&stamp| privacy.input_allowed(inner, Some(stamp), now));
    if stamp.is_none() {
        inner.gate_trail(false);
    }
    stamp
}

fn publish_trail_click(
    inner: &mut Inner,
    privacy: &TrailPrivacy<'_>,
    x: f64,
    y: f64,
    stamp: Option<TrailInput>,
    button: PointerButton,
    now: Instant,
) {
    if !inner.trail.config.enabled {
        return;
    }
    let Some(stamp) = trail_capture_allowed(inner, privacy, stamp, now) else {
        return;
    };
    if !inner.trail.config.click_ripple {
        if inner.trail.activity.is_some() {
            wake_worker(&GUARD_THREAD);
        }
        return;
    }
    let Some(host) = &inner.bound else {
        inner.gate_trail(false);
        return;
    };
    let (x, y) = pointer_local(x, y, host);
    if point_inside(host, x, y) {
        if let Some(event) = PointerClick::new(x, y, host.screen_w, host.screen_h, button) {
            // Recheck after the target has had time to receive the button-down and update focus.
            let press = PendingTrailInput { event: TrailEvent::Click(event), stamp, queued: now };
            if button == PointerButton::Primary {
                inner.trail.held_click = Some(press);
            } else {
                inner.trail.pending_click = Some(press);
            }
            wake_worker(&GUARD_THREAD);
        }
    }
}

fn publish_pointer_move(
    inner: &mut Inner,
    privacy: &TrailPrivacy<'_>,
    x: f64,
    y: f64,
    stamp: Option<TrailInput>,
    now: Instant,
) {
    let Some(host) = &inner.bound else {
        if inner.trail.config.enabled {
            inner.gate_trail(false);
        }
        return;
    };
    let (lx, ly) = pointer_local(x, y, host);
    let inside = point_inside(host, lx, ly);
    if !inner.trail.config.enabled {
        if inner.config.enabled && !inner.fs_hidden && !inner.capture_failure {
            if let Some(event) = take_pointer(inner, lx, ly, inside) {
                inner.streams.send(SnowStreamEvent::Pointer(event));
            }
        }
        return;
    }
    let Some(stamp) = trail_capture_allowed(inner, privacy, stamp, now) else {
        return;
    };
    if inner.mode() == OverlayMode::Trail {
        let target = if inside { None } else { cursor_host(&inner.trail.monitors, (x, y)).cloned() };
        if inner.trail.follow(target, now) && !inside {
            wake_worker(&POLL_THREAD);
        }
    }
    if !inside {
        if inner.config.enabled && inner.last_pointer.is_some() {
            inner.trail.epoch = inner.trail.epoch.wrapping_add(1);
            inner.trail.pending_click = None;
            inner.trail.pending_move = Some(PendingTrailInput { event: TrailEvent::Leave, stamp, queued: now });
            wake_worker(&GUARD_THREAD);
        } else {
            inner.clear_trail(false);
        }
    } else if pointer_due(inner, lx, ly, now_ms()) {
        // Only the latest movement waits for a fresh OS check; never accumulate coordinates.
        inner.trail.pending_move = Some(PendingTrailInput {
            event: TrailEvent::Move { x: lx, y: ly }, stamp, queued: now,
        });
        wake_worker(&GUARD_THREAD);
    }
}

// Left-button click effects are release-confirmed. Inspect travel before the move
// throttle, including out-and-back drags. Only the original down point & privacy
// stamp can be emitted; neither the release location nor a drag path leaves Rust.
fn check_trail_press(inner: &mut Inner, kind: PointerEventKind, x: f64, y: f64, now: Instant) {
    let Some(press) = inner.trail.held_click else { return };
    let still = inner.bound.as_ref().is_some_and(|host| {
        let TrailEvent::Click(start) = press.event else { return false };
        let (lx, ly) = pointer_local(x, y, host);
        point_inside(host, lx, ly) && (lx - start.x).hypot(ly - start.y) < 3.0
    });
    if !still || matches!(kind, PointerEventKind::Down(_))
        || now.saturating_duration_since(press.stamp.captured) >= TRAIL_INPUT_FRESHNESS
    {
        inner.trail.held_click = None;
    } else if matches!(kind, PointerEventKind::Up(PointerButton::Primary)) {
        inner.trail.pending_click = inner.trail.held_click.take();
        wake_worker(&GUARD_THREAD);
    }
}

fn route_overlay_pointer(
    inner: &mut Inner,
    privacy: &TrailPrivacy<'_>,
    kind: PointerEventKind,
    x: f64,
    y: f64,
    stamp: Option<TrailInput>,
    now: Instant,
) -> bool {
    if !inner.active || !x.is_finite() || !y.is_finite() {
        dock_drag::cancel(inner);
        return false;
    }
    // Keep the Windows capture watchdog independent of what can be published to the overlay.
    #[cfg(target_os = "windows")]
    let released = inner.bound.as_ref().map(|host| {
        let (lx, ly) = pointer_local(x, y, host);
        (lx, ly, point_inside(host, lx, ly))
    }).is_some_and(|(lx, ly, inside)| release_at_exclusion(inner, lx, ly, inside));
    #[cfg(target_os = "macos")]
    let released = false;
    if kind == PointerEventKind::Up(PointerButton::Primary) {
        dock_drag::finish(inner, privacy, x, y, now);
    }
    dock_drag::route(inner, kind, x, y, stamp, now);
    check_trail_press(inner, kind, x, y, now);
    match kind {
        PointerEventKind::Move => publish_pointer_move(inner, privacy, x, y, stamp, now),
        PointerEventKind::Down(button) => publish_trail_click(inner, privacy, x, y, stamp, button, now),
        PointerEventKind::Up(_) => {}
    }
    released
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

pub(crate) fn on_global_pointer(
    app: &AppHandle,
    bridge: &BridgeState,
    kind: PointerEventKind,
    x: f64,
    y: f64,
    stamp: Option<TrailInput>,
) {
    let Some(state) = app.try_state::<Arc<SnowState>>() else { return };
    #[cfg(target_os = "windows")]
    let stamp = stamp.map(|mut input| {
        if input.bank && kind == PointerEventKind::Down(PointerButton::Primary) {
            input.desktop_root = input.dock_hit.and_then(|hit| crate::input::dock_desktop_root(x, y, hit));
            input.bank = input.desktop_root.is_some();
        }
        input
    });
    let mut inner = lock(&state);
    let now = Instant::now();
    if matches!(kind, PointerEventKind::Down(PointerButton::Primary) | PointerEventKind::Up(PointerButton::Primary)) {
        inner.surfaces.title_grip = None;
        inner.surfaces.pending_title_activation = None;
    }
    if !matches!(kind, PointerEventKind::Move) && inner.active && inner.config.enabled
        && inner.config.snow_on_windows && !inner.fs_hidden && !inner.watchdog.capture
    {
        if let Some(host) = &inner.bound {
            let (lx, ly) = pointer_local(x, y, host);
            if inner.surfaces.grip_hint(kind, lx, ly, now) {
                wake_worker(&POLL_THREAD);
            }
        }
    }
    if route_overlay_pointer(&mut inner, &TrailPrivacy::live(bridge), kind, x, y, stamp, now) {
        let gen = inner.generation;
        drop(inner);
        schedule_native_sync(app, gen);
        schedule_state_notice(app, gen, false, true);
    }
}

pub fn on_global_escape(app: &AppHandle) {
    if let Some(state) = app.try_state::<Arc<SnowState>>() {
        let gen = lock(&state).generation;
        check_interaction(app, &state, gen, false);
    }
}

pub(crate) fn update_trail_theme(app: &AppHandle, cursor: bool, id: Option<&str>, px: Option<u32>) {
    let Some(state) = app.try_state::<Arc<SnowState>>() else { return };
    let mut inner = lock(&state);
    let theme = id.and_then(TrailTheme::built_in);
    if cursor {
        inner.trail.cursor_theme = theme;
        inner.trail.cursor_px = theme.and(px).map(|n| n.clamp(32, 144));
    } else {
        inner.trail.pet_theme = theme;
    }
    if let Some(next) = inner.trail.stream_change() {
        inner.clear_trail(true);
        inner.streams.send(SnowStreamEvent::TrailConfig(next));
    }
}

#[tauri::command]
pub(crate) fn get_cursor_trail_config<R: tauri::Runtime>(
    window: tauri::Window<R>,
    state: State<'_, Arc<SnowState>>,
) -> Result<CursorTrailConfig, String> {
    authorize(SnowCmd::GetTrailConfig, window.label(), false)?;
    Ok(lock(&state).trail.config)
}

#[tauri::command]
pub(crate) async fn set_cursor_trail_config(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<SnowState>>,
    config: Value,
) -> Result<CursorTrailConfig, String> {
    authorize(SnowCmd::SetTrailConfig, window.label(), false)?;
    let config = CursorTrailConfig::from_ipc(&config)?;
    loop {
        let state = Arc::clone(&state);
        match on_main(&app, move |app| {
            commit_shared_lifecycle(
                app, &state, &mut lifecycle_lock(&state), &SnowSceneConfig::clone,
                None::<fn(&SnowSceneConfig) -> Result<(), String>>,
                Some(TrailEdit { config, save: &cursor_trail::save_config }),
                false,
                |life, gen| create_overlay(app, &state, life, gen),
                |life, gen| sync_overlay_on_main(app, &state, life, gen),
            )
        }).await? {
            ConfigCommit::Wait(closed) => wait_retired(closed).await?,
            ConfigCommit::Done(result, closed) => {
                result?;
                if let Some(closed) = closed {
                    wait_retired(closed).await?;
                }
                return Ok(config);
            }
        }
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
    let previous = {
        let mut inner = lock(&state);
        match window.label() {
            "snow-overlay" if inner.active && inner.mode().needed() => {
                if inner.trail.config.enabled {
                    let _ = channel.send(SnowStreamEvent::TrailConfig(inner.trail.view()));
                }
                if let Some(initial) = inner.surfaces.last.clone() {
                    let _ = channel.send(SnowStreamEvent::Surfaces(initial));
                }
                inner.streams.overlay.replace(channel)
            }
            "snow-panel" if !inner.panel_closing => {
                inner.streams.panel.replace(channel)
            }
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
    let out = commit_config(&app, &state, true, false, move |current| {
        let mut next = current.clone();
        next.enabled = enabled;
        next
    })
    .await?;
    if out.enabled {
        let h = app.clone();
        let _ = app.run_on_main_thread(move || {
            crate::companion::raise_pet_siblings_on_main(&h);
        });
    }
    Ok(out)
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

// Only a panel-armed 15-second interaction may start play. Use the same
// logical bounds as the FX surface and the same Windows icon gutters.
fn workshop_ready(inner: &Inner) -> bool {
    if !inner.config.snowballs_enabled || !inner.watchdog.interactive || inner.capture_failure
        || snow_suppressed(&inner.config, inner.bound.as_ref(), &inner.last_sample)
        || inner.streams.overlay.is_none()
    {
        return false;
    }
    let Some(host) = inner.bound.as_ref() else { return false };
    let mut left: f64 = 0.0;
    let mut right = host.screen_w;
    let mut floor = host.screen_h;
    for rect in &inner.last_sample.interaction_exclusions {
        if rect.h >= host.screen_h && rect.x <= 0.0 {
            left = left.max(rect.x + rect.w);
        } else if rect.h >= host.screen_h && rect.x + rect.w >= host.screen_w {
            right = right.min(rect.x);
        } else if rect.y + rect.h >= host.screen_h {
            floor = floor.min(rect.y);
        }
    }
    if let Some(dock) = &inner.last_sample.dock {
        match dock.side {
            DockSide::Left => left = left.max(dock.x + dock.w),
            DockSide::Right => right = right.min(dock.x),
            DockSide::Bottom => floor = floor.min(dock.y),
            DockSide::Top => {}
        }
    }
    right - left >= 280.0 && floor - host.work_area_top >= 130.0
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
        if name == "snow_buddy_now"
            && (inner.watchdog.interactive
                || snow_suppressed(&inner.config, inner.bound.as_ref(), &inner.last_sample)
                || inner.last_sample.reduced_motion || save_battery_active(&inner)
                || inner.capture_failure || inner.fs_hidden || inner.streams.overlay.is_none()
                || inner.surfaces.last.is_none())
        {
            return Ok(false);
        }
        if matches!(name, "snow_workshop" | "snow_bowling" | "snow_merge") && !workshop_ready(&inner) {
            return Ok(false);
        }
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
            .filter(|overlay| overlay.created_generation == gen && inner.session_live(gen) && inner.config.enabled)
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
        if enabled.is_some() { dock_drag::cancel(&mut inner); }
        let can_arm = visible
            && !snow_suppressed(&inner.config, inner.bound.as_ref(), &inner.last_sample)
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
pub(crate) use tests::assert_fullscreen_probe_on_pointer_route;
#[cfg(all(test, target_os = "windows"))]
pub(crate) use tests::assert_password_capture_drops_queued_pointer;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::test::{get_ipc_response, mock_builder, MockRuntime, INVOKE_KEY};

    #[test]
    fn trail_mode_controls_liveness_scan_and_native_passthrough() {
        for (snow, trail, mode) in [
            (false, false, OverlayMode::Off),
            (false, true, OverlayMode::Trail),
            (true, false, OverlayMode::Snow),
            (true, true, OverlayMode::Both),
        ] {
            let state = SnowState::from_config(SnowSceneConfig { enabled: snow, ..Default::default() });
            {
                let mut inner = lock(&state);
                inner.trail.config.enabled = trail;
                inner.active = true;
                inner.screen_capture_hide = ScreenCaptureHide::supported();
                inner.config.hide_from_screen_capture = true;
                assert_eq!(inner.mode(), mode);
                assert_eq!(inner.session_live(0), snow || trail);
                assert_eq!(mode.scan_surfaces(), snow);
                assert_eq!(mode.pointer_gap_ms(false), if trail { 16 } else { 33 });
                assert_eq!(mode.pointer_gap_ms(true), 50);
                let outcome = inner.accept_sample(test_host(), PlatformSample::default(), Instant::now(), 1);
                assert_eq!(outcome.surfaces.is_some(), snow);
                inner.watchdog.arm(Instant::now());
                inner.watchdog.note_hit(true, true);
                let native = native_state(&inner, 0).unwrap();
                assert_eq!(native.visible, snow || trail);
                assert_eq!(native.ignore_cursor, !snow, "trail-only must ignore even a stale watchdog grab");
                assert!(native.capture_excluded);
            }
            if mode == OverlayMode::Trail {
                assert_eq!(current_interval(&state, 0, Instant::now()), Some(Duration::from_secs(1)));
            }
        }
    }

    struct PointerRouteFixture {
        state: SnowState,
        bridge: BridgeState,
        events: Arc<Mutex<Vec<Value>>>,
    }

    impl PointerRouteFixture {
        fn new(snow: bool, trail: bool, ripple: bool) -> Self {
            let state = SnowState::from_config(SnowSceneConfig {
                enabled: snow, avoid_fullscreen: false, ..Default::default()
            });
            let events = Arc::new(Mutex::new(Vec::<Value>::new()));
            {
                let mut inner = lock(&state);
                inner.active = true;
                inner.bound = Some(test_host());
                inner.trail.config.enabled = trail;
                inner.trail.config.click_ripple = ripple;
                inner.trail.native_ready = true;
                let observed = Arc::clone(&events);
                inner.streams.overlay = Some(Channel::new(move |body| {
                    observed.lock().unwrap().push(body.deserialize().unwrap());
                    Ok(())
                }));
                inner.streams.panel = Some(Channel::new(|_| panic!("pointer data must not reach the panel")));
            }
            Self { state, bridge: BridgeState::new(), events }
        }

        fn open(&self) -> TrailPrivacy<'_> {
            TrailPrivacy {
                bridge: &self.bridge,
                input_blocked: &|_| false,
                fullscreen: &|_| false,
                uia_blocked: &|| false,
            }
        }

        fn stamp(&self, now: Instant) -> TrailInput {
            TrailInput {
                bank: false,
                desktop_root: None,
                #[cfg(target_os = "windows")]
                dock_down: None,
                #[cfg(target_os = "windows")]
                dock_hit: None,
                #[cfg(target_os = "windows")]
                dock_press: crate::input::dock_press_epoch(),
                shield_generation: self.bridge.shield_generation(),
                captured: now,
                wall_time: SystemTime::now(),
                #[cfg(target_os = "windows")]
                focus: crate::input::trail_focus_generation(),
            }
        }

        fn route(&self, privacy: &TrailPrivacy<'_>, kind: PointerEventKind, stamp: Option<TrailInput>, now: Instant) {
            let mut inner = lock(&self.state);
            let host = inner.bound.as_ref().unwrap();
            #[cfg(target_os = "macos")]
            let (x, y) = (host.logical_x + 25.0, host.logical_y + 30.0);
            #[cfg(target_os = "windows")]
            let (x, y) = (host.phys_x + 25.0 * host.scale, host.phys_y + 30.0 * host.scale);
            route_overlay_pointer(&mut inner, privacy, kind, x, y, stamp, now);
        }

        fn tick(&self, privacy: &TrailPrivacy<'_>, now: Instant) {
            process_trail_input(&self.state, 0, privacy, now);
        }

        fn drain(&self) -> Vec<Value> {
            std::mem::take(&mut *self.events.lock().unwrap())
        }

        fn draw_ripple(&self, privacy: &TrailPrivacy<'_>, now: Instant) -> Instant {
            let [_, down, ..] = platform_pointer_kinds();
            self.route(privacy, down, Some(self.stamp(now)), now);
            self.route(privacy, PointerEventKind::Up(PointerButton::Primary), None, now);
            self.tick(privacy, now);
            assert!(self.drain().is_empty(), "no click or move before the click settles");
            let settled = now + TRAIL_CLICK_SETTLE;
            self.tick(privacy, settled);
            assert_eq!(self.drain(), [json!({
                "type": "pointerClick", "payload": {"button": "primary", "x": 25.0, "y": 30.0}
            })]);
            settled
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn snow_play_delivers_the_last_hover_before_a_press_without_a_second_throttle() {
        for save in [false, true] {
            let f = PointerRouteFixture::new(true, false, false);
            let [mv, down, ..] = platform_pointer_kinds();
            let privacy = f.open();
            let now = Instant::now();
            let prepare = |active| {
                let mut inner = lock(&f.state);
                inner.config.save_battery = save;
                if active { inner.watchdog.arm(now); }
                inner.last_pointer = Some((25., 62.));
                inner.last_pointer_ms = now_ms().saturating_sub(16);
                assert_eq!(pointer_due(&inner, 25., 30., inner.last_pointer_ms + 16), active);
            };
            prepare(false);
            prepare(true);
            f.route(&privacy, mv, None, now);
            f.route(&privacy, down, None, now);
            let received = f.drain();
            assert_eq!(received.len(), 1, "last admitted macOS hover must reach the snow WebView");
            assert_eq!(received[0]["type"], "pointer");
            assert_eq!(received[0]["payload"]["y"], 30.0);
            f.route(&privacy, mv, None, now);
            assert!(f.drain().is_empty(), "identical locations never repeat");
            assert!(!lock(&f.state).watchdog.capture, "only WebView hit testing can request capture");
        }
    }

    // Exercise the same stamped native route and targeted channel used by the
    // worker, in scaled coordinates, without an OS hook or touching the desktop.
    fn bank_fixture(trail: bool) -> PointerRouteFixture {
        let f = PointerRouteFixture::new(true, trail, true);
        {
            let mut i = lock(&f.state);
            let host = test_host();
            let mut sample = PlatformSample { measured_bank: true, ..Default::default() };
            sample.dock = Some(SnowDockDto {
                x: 280., y: 875., w: 760., h: 75., bottom_gap: 6., corner_radius: 16., side: DockSide::Bottom,
            });
            i.accept_sample(host, sample, Instant::now(), 1);
        }
        f
    }

    impl PointerRouteFixture {
        fn bank(&self, kind: PointerEventKind, x:f64, y:f64, left:bool) {
            self.bank_from(kind, x, y, left, None);
        }

        fn bank_from(&self, kind: PointerEventKind, x:f64, y:f64, left:bool, desktop_root: Option<u64>) {
            let mut i = lock(&self.state);
            let h = i.bound.as_ref().unwrap();
            let (x,y) = if cfg!(target_os="macos") {
                (h.logical_x + x, h.logical_y + y)
            } else {
                (h.phys_x + h.scale*x, h.phys_y + h.scale*y)
            };
            let now = Instant::now();
            let stamp = TrailInput {
                bank: left,
                desktop_root: desktop_root.map(|window| Foreground { pid: 321, window }),
                ..self.stamp(now)
            };
            #[cfg(target_os = "windows")]
            let stamp = if desktop_root.is_some() {
                // The first Explorer activation invalidated the pre-down stamp.
                let stale = crate::focus_policy::FocusGeneration::new();
                if stale.capture() == stamp.focus { stale.invalidate(); }
                TrailInput {
                    focus: stale.capture(),
                    dock_down: crate::input::dock_foreground_snapshot(),
                    ..stamp
                }
            } else { stamp };
            route_overlay_pointer(&mut i,&self.open(),kind,x,y,Some(stamp),now);
        }

        fn flush_bank(&self) -> Vec<Value> {
            dock_drag::drain(&self.state,0,&self.open(),Instant::now(),||true,|_, _|true);
            assert!(!lock(&self.state).watchdog.capture);
            assert!(!lock(&self.state).watchdog.interactive);
            self.drain().into_iter().filter(|v|v["type"]=="dockStroke").collect()
        }
    }

    #[test]
    fn bottom_bank_needs_primary_drag_and_never_arms_or_clicks_twice() {
        for trail in [false,true] {
            let f = bank_fixture(trail);
            let [mv,down,right,up,..] = platform_pointer_kinds();
            for (kind,left) in [(mv,false),(right,false),(mv,true),(down,true),(mv,false),(mv,true),(down,true),(up,false)] {
                f.bank(kind,400.,871.,left);
                assert!(f.flush_bank().is_empty());
            }
            // Settle the preceding unrelated test click before trying a drag.
            f.tick(&f.open(), Instant::now() + TRAIL_CLICK_SETTLE);
            f.drain();
            f.bank(down,420.,871.,true);
            f.bank(mv,422.,871.,true);
            assert!(f.flush_bank().is_empty());
            f.bank(mv,427.,871.,true);
            f.bank(mv,451.,870.,true);
            let first=f.flush_bank();
            assert_eq!(first.len(),1);
            assert_eq!(first[0]["payload"]["start"],json!([420.,871.]));
            assert_eq!(first[0]["payload"]["point"],json!([451.,870.]));
            for x in [480.,470.,508.,510.] {
                f.bank(mv,x,871.,true);
                let v=f.flush_bank();
                assert_eq!(v.len(),1);
                assert!(v[0]["payload"]["start"].is_null());
            }
            f.bank(up,510.,871.,false);
            let end=f.flush_bank();
            assert_eq!(end.len(),1);
            assert!(end[0]["payload"].is_null());
            f.bank(mv,533.,871.,true);
            assert!(f.flush_bank().is_empty());
            let i=lock(&f.state);
            assert!(i.trail.held_click.is_none() && i.trail.pending_click.is_none());
            assert!(native_state(&i,0).unwrap().ignore_cursor);
        }
    }

    #[test]
    fn bottom_bank_fails_closed_across_a_rapid_boundary_and_stale_or_private_input() {
        let [mv,down,right,up,..] = platform_pointer_kinds();
        for case in 0..19 {
            let f=bank_fixture(false);
            f.bank(down,400.,871.,true);
            f.bank(mv,418.,871.,true);
            match case {
                0=>f.bank(mv,422.,875.,true),
                1=>f.bank(mv,284.,871.,true),
                2=>f.bank(mv,425.,800.,true),
                3=>f.bank(mv,620.,870.,true),
                4=>f.bank(right,418.,871.,false),
                5=>f.bank(up,418.,871.,false),
                6=>f.bank(mv,422.,871.,false),
                7=>lock(&f.state).bank.sampled=Some(Instant::now()-Duration::from_millis(250)),
                8=>lock(&f.state).last_sample.fullscreen=true,
                9=>lock(&f.state).last_sample.measured_bank=false,
                10=>lock(&f.state).last_sample.dock.as_mut().unwrap().side=DockSide::Right,
                11=>lock(&f.state).fs_hidden=true,
                12=>lock(&f.state).capture_failure=true,
                13=>lock(&f.state).config.snowballs_enabled=false,
                14=>lock(&f.state).config.snow_on_dock=false,
                15=>lock(&f.state).last_sample.interaction_exclusions.push(SnowRect{x:409.,y:865.,w:1.,h:20.}),
                16=>lock(&f.state).last_sample.occluders.push(SnowOccluderDto{z_order:0,x:409.,y:865.,w:1.,h:20.}),
                17=>{f.bridge.set_privacy(None,true); f.bridge.set_privacy(None,false);},
                _=>lock(&f.state).last_sample.reduced_motion=true,
            }
            assert!(f.flush_bank().is_empty(),"case {case}");
            f.bank(mv,430.,871.,true);
            assert!(f.flush_bank().is_empty(),"no re-entry {case}");
        }
    }

    #[test]
    fn precise_drag_wait_requires_live_foreground_grip_and_normal_power() {
        let f = bank_fixture(false);
        let mut i = lock(&f.state);
        let now = Instant::now();
        let mut w = i.last_sample.windows.first().cloned().unwrap_or(SnowWindowDto {
            id: 7, owner_pid: 30, z_order: 0, x: 10., y: 40., w: 260., h: 260.,
            corner_radius: None,
        });
        w.z_order = 0;
        i.last_sample.windows = vec![w.clone()];
        i.last_sample.occluders = vec![SnowOccluderDto {
            z_order: 0, x: w.x, y: w.y, w: w.w, h: w.h,
        }];
        i.last_sample.foreground = Foreground { pid: w.owner_pid, window: w.id };
        i.surfaces.title_grip = Some(TitleGrip {
            id: w.id, pid: w.owner_pid, z: 0, dx: 80., dy: 12., until: now + TITLE_GRIP_LIMIT,
        });
        assert!(!precise_drag_fallback(&i, now, DRAG_INTERVAL, Duration::ZERO), "no active movement or warmup");
        i.surfaces.grip_until = Some(now + GRIP_WARMUP);
        assert!(precise_drag_fallback(&i, now, DRAG_INTERVAL, Duration::ZERO));
        assert!(precise_drag_fallback(&i, now, LIVE_DRAG_INTERVAL, Duration::ZERO));
        assert!(!precise_drag_fallback(&i, now, Duration::from_millis(50), Duration::ZERO));
        assert!(!precise_drag_fallback(&i, now, DRAG_INTERVAL, Duration::from_millis(3)));
        assert!(!precise_drag_fallback(&i, now + GRIP_WARMUP, DRAG_INTERVAL, Duration::ZERO));
        i.config.save_battery = true;
        assert!(!precise_drag_fallback(&i, now, DRAG_INTERVAL, Duration::ZERO));
        i.config.save_battery = false;
        i.last_sample.fullscreen = true;
        assert!(!precise_drag_fallback(&i, now, DRAG_INTERVAL, Duration::ZERO));
        i.last_sample.fullscreen = false;
        i.last_sample.foreground.pid += 1;
        assert!(!precise_drag_fallback(&i, now, DRAG_INTERVAL, Duration::ZERO));
        i.last_sample.foreground.pid = w.owner_pid;
        i.surfaces.title_grip = None;
        assert!(!precise_drag_fallback(&i, now, DRAG_INTERVAL, Duration::ZERO));
    }

    #[test]
    fn bottom_bank_allows_stable_external_focus_after_one_shot_blur() {
        let [mv, down, _, up, ..] = platform_pointer_kinds();
        for power in [false, true] {
            let f = bank_fixture(false);
            let sample = |pid| {
                let mut s = lock(&f.state).last_sample.clone();
                s.foreground = Foreground { pid, window: pid as u64 };
                s.interaction_exclusions.clear();
                s
            };
            {
                let outside = sample(120);
                let mut i = lock(&f.state);
                i.config.save_battery = power;
                i.accept_sample(test_host(), outside, Instant::now(), 2);
                assert!(env_event(&i, &i.last_sample).dock_playable);
                i.blurred.store(true, Ordering::SeqCst);
            }
            f.bank(down, 402., 871., true);
            f.bank(mv, 415., 871., true);
            assert!(f.flush_bank().is_empty());
            // The overlay lost focus, not the panel. Consume the edge once.
            let _ = preempt_interaction(&mut lock(&f.state), Instant::now());
            let interval = current_interval(&f.state, 0, Instant::now()).unwrap();
            assert!(interval <= Duration::from_millis(if power { 83 } else { 50 }));
            for n in 0..6 {
                let outside = sample(120);
                {
                    let mut i = lock(&f.state);
                    let now = Instant::now();
                    i.accept_sample(test_host(), outside, now, 3+n);
                    i.bank.sampled = Some(now - interval);
                }
                f.bank(down, 402., 871., true);
                f.bank(mv, 430., 871., true);
                assert_eq!(f.flush_bank().len(), 1);
                f.bank(up, 430., 871., false);
                assert!(f.flush_bank()[0]["payload"].is_null());
            }
            f.bank(down, 402., 871., true);
            let switched = sample(121);
            lock(&f.state).accept_sample(test_host(), switched, Instant::now(), 12);
            f.bank(mv, 435., 871., true);
            assert!(f.flush_bank().is_empty());
            f.bank(down, 402., 871., true);
            f.bank(mv, 445., 871., true);
            assert_eq!(f.flush_bank().len(), 1);
            let mut i = lock(&f.state);
            i.last_sample.measured_bank = false;
            let detail = environment_from(&test_host(), &i.last_sample, &i);
            assert!(detail.dock_detected && !detail.dock_playable);
        }
    }

    #[cfg(target_os = "windows")]
    struct DeskTest {
        foreground: std::cell::Cell<dock_handoff::NativeForeground>,
        focus: crate::focus_policy::FocusGeneration,
    }

    #[cfg(target_os = "windows")]
    impl DeskTest {
        fn new() -> Self {
            let focus = crate::focus_policy::FocusGeneration::new();
            crate::input::set_test_dock_focus(Some(focus.capture()));
            crate::input::set_test_dock_press(Some(1));
            Self { foreground: std::cell::Cell::new(dock_handoff::NativeForeground::INITIAL), focus }
        }

        fn publish(&self, fg: Foreground) {
            let mut note = self.foreground.get();
            note.notice(fg);
            self.foreground.set(note);
            crate::input::set_test_dock_foreground(Some(note));
        }

        fn focused(&self) {
            self.focus.invalidate();
            crate::input::set_test_dock_focus(Some(self.focus.capture()));
        }

        fn scan(&self, f: &PointerRouteFixture, fg: Foreground) {
            let mut i = lock(&f.state);
            let mut s = i.last_sample.clone();
            s.foreground = fg;
            i.accept_sample(test_host(), s, Instant::now(), 2);
        }
    }

    #[cfg(target_os = "windows")]
    impl Drop for DeskTest {
        fn drop(&mut self) {
            crate::input::set_test_dock_foreground(None);
            crate::input::set_test_dock_focus(None);
            crate::input::set_test_dock_press(None);
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn bottom_bank_first_explorer_stroke_rebases_only_a_fresh_checked_move() {
        let [mv, down, _, up, ..] = platform_pointer_kinds();
        let before = Foreground { pid: 120, window: 456 };
        let shell = Foreground { pid: 321, window: 1234 };
        for case in 0..10 {
            let f = bank_fixture(false);
            let os = DeskTest::new();
            os.publish(before);
            os.scan(&f, before);
            f.bank_from(down, 420., 871., true, Some(shell.window));
            os.focused();
            os.scan(&f, shell); // full scan precedes some of the focus notifications
            if case == 1 { os.publish(Foreground { pid: 120, window: 654 }); }
            if case == 2 { os.publish(Foreground { pid: 420, window: shell.window }); }
            if case != 3 { os.publish(shell); }
            os.focused(); // same native Explorer HWND, UIA keyboard focus arrives late
            if case == 4 { f.bank(up, 420., 871., false); }
            if case == 5 { f.bridge.set_privacy(None, true); f.bridge.set_privacy(None, false); }
            if case == 8 { crate::input::set_test_dock_press(Some(2)); }
            f.bank(mv, 465., 871., true);
            if case == 9 { crate::input::set_test_dock_press(Some(2)); }
            let pass = |started_from_background| {
                let gate = TrailPrivacy {
                    uia_blocked: &|| case == 6,
                    ..f.open()
                };
                dock_drag::drain(&f.state, 0, &gate, Instant::now(), || true,
                    |_, target| started_from_background && target == Some(shell));
                f.drain().into_iter().filter(|v| v["type"] == "dockStroke").collect::<Vec<_>>()
            };
            let sent = pass(case != 7);
            if case == 0 {
                assert_eq!(sent.len(), 1, "Explorer focus changes must not consume the original press");
                assert_eq!(sent[0]["payload"]["start"], json!([420., 871.]));
                os.focused(); // no second rebase after the first accepted point
                f.bank(mv, 490., 871., true);
                let end = pass(true);
                assert_eq!(end.len(), 1);
                assert!(end[0]["payload"].is_null());
            } else {
                assert!(sent.is_empty(), "unsafe handoff case {case}");
                f.bank(up, 465., 871., false);
                f.bank(mv, 490., 871., true);
                assert!(f.flush_bank().is_empty(), "cannot recreate a press on move");
            }
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn bottom_bank_hold_before_first_move_survives_only_the_observed_desktop_activation() {
        let [mv, down, ..] = platform_pointer_kinds();
        for next in [1234, 999] {
            let f = bank_fixture(false);
            let os = DeskTest::new();
            let activate = |window| {
                let target = Foreground { pid: 321, window };
                os.publish(target);
                os.scan(&f, target);
            };
            activate(456);
            f.bank_from(down, 420., 871., true, Some(1234));
            activate(1234);
            if next != 1234 { activate(next); }
            // Advance the guard by a second without movement. Keep only the
            // surface sampler fresh, as the live idle poll does.
            let later = Instant::now() + Duration::from_millis(990);
            lock(&f.state).bank.sampled = Some(later);
            dock_drag::drain(&f.state, 0, &f.open(), later, || true, |_, _| true);
            if next != 1234 { activate(1234); }
            f.bank(mv, 470., 871., true);
            let strokes = f.flush_bank();
            if next == 1234 {
                assert_eq!(strokes.len(), 1);
                assert_eq!(strokes[0]["payload"]["start"], json!([420., 871.]));
            } else {
                assert!(strokes.is_empty(), "no re-entry after an unrelated window got focus");
            }
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn bottom_bank_first_desktop_activation_allows_a_lift_but_only_primary_up_commits_it() {
        let [mv, down, right, up, ..] = platform_pointer_kinds();
        for case in 0..4 {
            let f = bank_fixture(false);
            let os = DeskTest::new();
            let activate = |pid, window| {
                let target = Foreground { pid, window };
                os.publish(target);
                os.scan(&f, target);
            };
            activate(120, 456);
            f.bank_from(down, 420., 861., true, Some(1234));
            f.bank(mv, 420., 835., true);
            assert!(f.flush_bank().is_empty(), "do not publish until Explorer has focus");
            if case == 1 { activate(233, 999); }
            activate(321, 1234);
            let stroke = f.flush_bank();
            if case == 1 {
                assert!(stroke.is_empty(), "an unrelated switch cancels even if Explorer returns");
                continue;
            }
            assert_eq!(stroke[0]["payload"]["start"], json!([420., 861.]));
            assert_eq!(stroke[0]["payload"]["point"], json!([420., 835.]));
            f.bank(mv, 445., 803., true);
            assert_eq!(f.flush_bank().len(), 1);
            match case {
                0 => f.bank(up, 445., 803., false),
                2 => f.bank(right, 445., 803., false),
                _ => f.bank(up, 445., 875., false),
            }
            let events = f.drain();
            let drops: Vec<_> = events.iter().filter(|v| v["type"] == "dockDrop").collect();
            if case == 0 {
                assert_eq!(drops.len(), 1);
                assert_eq!(drops[0]["payload"], stroke[0]["payload"]["id"]);
            } else {
                assert!(drops.is_empty(), "cancel and off-target release must not stack");
            }
            assert!(events.last().is_some_and(|v| v["type"] == "dockStroke" && v["payload"].is_null()));
            assert!(native_state(&lock(&f.state), 0).unwrap().ignore_cursor);
        }
    }

    #[test]
    fn bottom_bank_rechecks_during_the_slow_probe_and_preserves_explicit_play() {
        let [mv,down,_,up,..] = platform_pointer_kinds();
        for case in 0..5 {
            let f=bank_fixture(false);
            f.bank(down,400.,871.,true);
            f.bank(mv,418.,871.,true);
            let mut p=f.open();
            if case==1 {p.uia_blocked=&||true;}
            if case==2 {p.fullscreen=&|_|true;}
            dock_drag::drain(&f.state,0,&p,Instant::now(),|| case!=0,|_, _|{
                if case==3 {f.bank(up,418.,871.,false);}
                case!=4
            });
            assert!(f.flush_bank().is_empty());
            lock(&f.state).watchdog.arm(Instant::now());
            f.bank(down,400.,871.,true);
            f.bank(mv,418.,871.,true);
            dock_drag::drain(&f.state,0,&p,Instant::now(),||panic!("explicit play entered bank"),|_, _|true);
            assert!(lock(&f.state).watchdog.interactive);
            assert!(f.drain().iter().all(|v|v["type"]!="dockStroke"));
        }
    }


    fn platform_pointer_kinds() -> [PointerEventKind; 5] {
        #[cfg(target_os = "macos")]
        let events = {
            use core_graphics::event::CGEventType::*;
            [MouseMoved, LeftMouseDown, RightMouseDown, LeftMouseUp, RightMouseUp]
        };
        #[cfg(target_os = "windows")]
        let events = {
            use windows::Win32::UI::WindowsAndMessaging::*;
            [WM_MOUSEMOVE, WM_LBUTTONDOWN, WM_RBUTTONDOWN, WM_LBUTTONUP, WM_RBUTTONUP]
        };
        events.map(|event| crate::input::pointer_event_kind(event).unwrap())
    }

    pub(crate) fn assert_fullscreen_probe_on_pointer_route(
        host: BoundDisplay,
        fullscreen: impl Fn(&BoundDisplay) -> bool,
        blocked: bool,
    ) {
        let fixture = PointerRouteFixture::new(true, true, true);
        lock(&fixture.state).bound = Some(host);
        let now = fixture.draw_ripple(&fixture.open(), Instant::now());
        let privacy = TrailPrivacy { fullscreen: &fullscreen, ..fixture.open() };
        let [movement, down, ..] = platform_pointer_kinds();
        for kind in [movement, down] {
            fixture.route(&privacy, kind, Some(fixture.stamp(now)), now);
            fixture.tick(&privacy, now);
        }
        fixture.route(&privacy, PointerEventKind::Up(PointerButton::Primary), None, now);
        fixture.tick(&privacy, now + TRAIL_CLICK_SETTLE);
        let events = fixture.drain();
        if blocked {
            assert_eq!(events, [json!({"type": "clearTrail"})]);
        } else {
            assert_eq!(events.len(), 2);
            assert_eq!(events[0]["type"], "pointer");
            assert_eq!(events[1]["type"], "pointerClick");
        }
    }

    pub(crate) fn assert_password_capture_drops_queued_pointer(
        control: &str,
        set_password_style: impl Fn(bool),
        capture_focus: impl Fn() -> Option<TrailCaptureFocus>,
    ) {
        let [movement, left_down, right_down, ..] = platform_pointer_kinds();
        for kind in [movement, left_down, right_down] {
            let fixture = PointerRouteFixture::new(true, true, true);
            let privacy = fixture.open();
            let now = fixture.draw_ripple(&privacy, Instant::now());
            let capture = || capture_trail_input_with(&fixture.bridge, kind, true, &capture_focus);
            let generation = fixture.bridge.shield_generation();

            set_password_style(true);
            assert!(!fixture.bridge.is_shield_active() && !fixture.bridge.is_privacy_active());
            let (tx, rx) = std::sync::mpsc::sync_channel(1);
            assert!(tx.try_send((kind, capture())).is_ok());
            set_password_style(false);
            assert_eq!(fixture.bridge.shield_generation(), generation);

            let (kind, stamp) = rx.try_recv().unwrap();
            fixture.route(&privacy, kind, stamp, now);
            fixture.tick(&privacy, now);
            fixture.tick(&privacy, now + TRAIL_CLICK_SETTLE);
            assert_eq!(fixture.drain(), [json!({"type": "clearTrail"})], "{control}: {kind:?}");
            assert!(stamp.is_none(), "{control}: captured {kind:?} has a trail stamp");

            let fresh = capture();
            assert!(fresh.is_some(), "{control}: fresh {kind:?} should be stamped on the same HWND");
            let now = Instant::now();
            fixture.route(&privacy, kind, fresh, now);
            if kind == left_down {
                fixture.route(&privacy, PointerEventKind::Up(PointerButton::Primary), None, now);
            }
            fixture.tick(&privacy, now + TRAIL_CLICK_SETTLE);
            let events = fixture.drain();
            assert_eq!(events.len(), 1, "{control}: {kind:?}");
            let event = &events[0];
            match kind {
                PointerEventKind::Move => assert_eq!(event["type"], "pointer"),
                PointerEventKind::Down(button) => {
                    assert_eq!(event["type"], "pointerClick");
                    assert_eq!(event["payload"]["button"], json!(button));
                }
                PointerEventKind::Up(_) => unreachable!(),
            }
            assert_eq!(event["payload"]["x"], 25.0);
            assert_eq!(event["payload"]["y"], 30.0);
        }
    }

    #[test]
    fn formerly_exempt_superclassed_edits_drop_queued_password_pointer_events() {
        #[cfg(target_os = "windows")]
        let focus = crate::input::trail_focus_generation();
        #[cfg(target_os = "macos")]
        let focus = ();

        // Model Edit superclasses whose registered and real names both report the alias.
        for (registered, real) in [
            ("Chrome_WidgetWin_1", "Chrome_WidgetWin_1"),
            ("msctls_statusbar32", "msctls_statusbar32"),
        ] {
            const WS_CHILD: i32 = 0x4000_0000;
            let style = std::cell::Cell::new(WS_CHILD);
            assert_password_capture_drops_queued_pointer(
                &format!("Edit registered as {registered}, real class {real}"),
                |enabled| style.set(WS_CHILD | if enabled { ES_PASSWORD } else { 0 }),
                || (!windows_trail_password_style_blocked(style.get())).then_some(focus),
            );
        }
    }

    #[test]
    fn native_password_at_capture_drops_queued_move_and_down_after_style_clears() {
        // Model one focused edit HWND whose only change is the native password style.
        let password_style = std::cell::Cell::new(false);
        #[cfg(target_os = "windows")]
        let focus = crate::input::trail_focus_generation();
        #[cfg(target_os = "macos")]
        let focus = ();
        assert_password_capture_drops_queued_pointer(
            "focused Edit model",
            |enabled| password_style.set(enabled),
            || (!password_style.get()).then_some(focus),
        );
    }

    #[test]
    fn windows_fullscreen_shell_classes_require_verified_shell_ownership() {
        let shell = WindowsShell { hwnd: 1, pid: 42 };
        for name in ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"] {
            for (owner, pid, expected) in [
                (shell, 99, false),
                (shell, 0, false),
                (WindowsShell { pid: 0, ..shell }, 99, false),
                (WindowsShell { hwnd: 0, ..shell }, 42, false),
                (shell, 42, true),
            ] {
                let exempt = || owner.exempts(2, || pid, |class| class == name);
                assert_eq!(exempt(), expected, "{name}, owner={pid}, shell={}", owner.pid);
                assert_fullscreen_probe_on_pointer_route(test_host(), |_| !exempt(), !expected);
            }
        }
        assert!(shell.exempts(
            shell.hwnd, || panic!("shell HWND owner already verified"), |class| class == "Progman",
        ));
        let unverified = WindowsShell { pid: 0, ..shell };
        assert!(!unverified.exempts(shell.hwnd, || 42, |class| class == "Progman"));
        assert!(!shell.exempts(2, || shell.pid, |class| class == "NotAShellClass"));
    }

    #[test]
    fn snow_only_protected_mousedown_delivers_zero_overlay_events() {
        let fixture = PointerRouteFixture::new(true, false, true);
        fixture.bridge.set_system_shield(None, true);
        let privacy = TrailPrivacy { input_blocked: &|_| true, ..fixture.open() };
        let [movement, left_down, right_down, ..] = platform_pointer_kinds();
        let now = Instant::now();
        for down in [left_down, right_down] {
            fixture.route(&privacy, down, None, now);
        }
        fixture.tick(&privacy, now + TRAIL_CLICK_SETTLE);
        assert!(fixture.drain().is_empty());
        fixture.route(&privacy, movement, None, now);
        assert_eq!(fixture.drain()[0]["type"], "pointer", "real snow movement still works");
    }

    #[test]
    fn disabled_ripple_mousedown_never_falls_back_to_movement() {
        let fixture = PointerRouteFixture::new(true, true, false);
        let privacy = fixture.open();
        let [movement, left_down, right_down, ..] = platform_pointer_kinds();
        let now = Instant::now();
        let stamp = Some(fixture.stamp(now));
        for down in [left_down, right_down] {
            fixture.route(&privacy, down, stamp, now);
        }
        fixture.tick(&privacy, now + TRAIL_CLICK_SETTLE);
        assert!(fixture.drain().is_empty());
        fixture.route(&privacy, movement, stamp, now);
        fixture.tick(&privacy, now);
        assert_eq!(fixture.drain()[0]["type"], "pointer");
    }

    #[test]
    fn click_reaction_requires_a_fresh_short_press_and_no_drag_even_if_it_returns() {
        let [movement, down, right, up, ..] = platform_pointer_kinds();
        for case in ["held", "drag", "teleport", "shield", "stale", "secondary", "tap"] {
            let fixture = PointerRouteFixture::new(false, true, true);
            let privacy = fixture.open();
            let now = Instant::now();
            let stamp = Some(fixture.stamp(now));
            fixture.route(&privacy, if case == "secondary" { right } else { down }, stamp, now);
            fixture.tick(&privacy, now + TRAIL_CLICK_SETTLE);
            if case == "secondary" {
                assert_eq!(fixture.drain()[0]["payload"]["button"], "secondary");
                continue;
            }
            assert!(fixture.drain().is_empty(), "hold is not a click");
            if case == "drag" || case == "teleport" {
                let mut inner = lock(&fixture.state);
                let host = inner.bound.as_ref().unwrap();
                #[cfg(target_os = "macos")]
                let (x, y) = (host.logical_x + 29.0, host.logical_y + 30.0);
                #[cfg(target_os = "windows")]
                let (x, y) = (host.phys_x + 29.0 * host.scale, host.phys_y + 30.0 * host.scale);
                let kind = if case == "drag" { movement } else { up };
                check_trail_press(&mut inner, kind, x, y, now + TRAIL_CLICK_SETTLE);
            }
            if case == "shield" {
                fixture.bridge.set_privacy(None, true);
                fixture.bridge.set_privacy(None, false);
            }
            let end = now + Duration::from_millis(if case == "stale" { 300 } else { 90 });
            if case != "held" {
                fixture.route(&privacy, up, None, end);
            }
            fixture.tick(&privacy, end);
            let count = fixture.drain().iter().filter(|event| event["type"] == "pointerClick").count();
            assert_eq!(count, usize::from(case == "tap"), "{case}");
            fixture.tick(&privacy, now + Duration::from_millis(400));
            assert!(lock(&fixture.state).trail.held_click.is_none());
        }
    }

    #[test]
    fn left_and_right_mouseup_never_deliver_coordinates() {
        let [.., left_up, right_up] = platform_pointer_kinds();
        for (snow, trail) in [(true, false), (true, true), (false, true)] {
            let fixture = PointerRouteFixture::new(snow, trail, true);
            let privacy = fixture.open();
            let now = Instant::now();
            for up in [left_up, right_up] {
                assert!(capture_trail_input(&fixture.bridge, up).is_none());
                // Even a mistakenly supplied valid stamp cannot turn a native mouseup into movement.
                fixture.route(&privacy, up, Some(fixture.stamp(now)), now);
            }
            fixture.tick(&privacy, now + TRAIL_CLICK_SETTLE);
            assert!(fixture.drain().is_empty(), "snow={snow}, trail={trail}");
        }
    }

    #[test]
    fn live_shields_clear_once_on_move_or_down_without_a_grace_period() {
        #[derive(Debug, PartialEq)]
        enum Protection { Open, Shield, Privacy, SecureInput, Locked, Fullscreen }
        let [movement, down, ..] = platform_pointer_kinds();
        for protection in [Protection::Shield, Protection::Privacy, Protection::SecureInput,
            Protection::Locked, Protection::Fullscreen]
        {
            for kind in [movement, down] {
                let fixture = PointerRouteFixture::new(true, true, true);
                let signal = std::cell::Cell::new(&Protection::Open);
                let privacy = TrailPrivacy {
                    input_blocked: &|_| matches!(signal.get(), Protection::SecureInput | Protection::Locked),
                    fullscreen: &|_| *signal.get() == Protection::Fullscreen,
                    ..fixture.open()
                };
                let now = fixture.draw_ripple(&privacy, Instant::now());
                match protection {
                    Protection::Shield => fixture.bridge.set_system_shield(None, true),
                    Protection::Privacy => fixture.bridge.set_privacy(None, true),
                    _ => signal.set(&protection),
                }
                for _ in 0..2 {
                    fixture.route(&privacy, kind, Some(fixture.stamp(now)), now);
                    fixture.tick(&privacy, now);
                }
                assert_eq!(fixture.drain(), [json!({"type": "clearTrail"})], "{kind:?}: {protection:?}");
                fixture.tick(&privacy, now + TRAIL_CLICK_SETTLE);
                assert!(fixture.drain().is_empty());
                let inner = lock(&fixture.state);
                assert!(inner.trail.activity.is_none() && inner.trail.pending_click.is_none());
            }
        }
    }

    #[test]
    fn invalid_privacy_stamps_never_reach_the_overlay_after_unlocking() {
        let fixture = PointerRouteFixture::new(true, true, true);
        let privacy = fixture.open();
        let [movement, down, ..] = platform_pointer_kinds();
        let now = fixture.draw_ripple(&privacy, Instant::now());
        let stale = fixture.stamp(now);
        fixture.bridge.set_privacy(None, true);
        fixture.bridge.set_privacy(None, false);
        let pre_sleep = TrailInput {
            wall_time: SystemTime::now() - Duration::from_secs(1),
            ..fixture.stamp(now)
        };
        for kind in [movement, down] {
            for stamp in [Some(stale), Some(pre_sleep), None] {
                fixture.route(&privacy, kind, stamp, now);
                fixture.tick(&privacy, now + TRAIL_CLICK_SETTLE);
            }
        }
        assert_eq!(fixture.drain(), [json!({"type": "clearTrail"})]);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_live_uia_password_flip_blocks_native_move_and_down_even_on_the_same_focus() {
        use crate::focus_policy::PasswordProperty;
        let [movement, down, ..] = platform_pointer_kinds();
        for kind in [movement, down] {
            let fixture = PointerRouteFixture::new(true, true, true);
            let property = std::cell::Cell::new(PasswordProperty::False);
            let privacy = TrailPrivacy {
                uia_blocked: &|| crate::input::trail_password_blocked(Some(property.get())),
                ..fixture.open()
            };
            let now = fixture.draw_ripple(&privacy, Instant::now());
            let same_focus = Some(fixture.stamp(now));
            property.set(PasswordProperty::True);
            fixture.route(&privacy, kind, same_focus, now);
            fixture.tick(&privacy, now);
            assert_eq!(fixture.drain(), [json!({"type": "clearTrail"})]);
            fixture.tick(&privacy, now + TRAIL_CLICK_SETTLE);
            assert!(fixture.drain().is_empty());
        }
    }

    #[test]
    fn trail_capture_verification_failure_keeps_requested_exclusion_across_retirement() {
        let mut inner = Inner::new(SnowSceneConfig::default());
        inner.trail.config.enabled = true;
        inner.config.hide_from_screen_capture = true;
        inner.screen_capture_hide = ScreenCaptureHide::supported();
        inner.capture_failed();
        assert!(inner.config.hide_from_screen_capture);
        assert!(!inner.capture_view().effective);
        let native = native_state(&inner, inner.generation).unwrap();
        assert!(native.ignore_cursor && !native.visible && native.capture_excluded);
        inner.end_generation(inner.generation).unwrap();
        assert!(inner.config.hide_from_screen_capture);
        assert!(!inner.mode().needed());
    }

    #[test]
    fn pure_trail_waits_for_stable_display_and_clears_at_handoff() {
        let mut state = Inner::new(SnowSceneConfig::default());
        state.trail.config.enabled = true;
        let first = test_host();
        let second = BoundDisplay {
            phys_x: first.phys_x + first.phys_w,
            phys_w: 1400.0,
            logical_x: first.logical_x + first.screen_w,
            screen_w: 800.0,
            scale: 1.75,
            ..first.clone()
        };
        let now = Instant::now();
        state.accept_sample(first, PlatformSample::default(), now, 1);
        state.trail.native_ready = true;
        state.last_pointer = Some((400.0, 300.0));
        let epoch = state.trail.epoch;
        assert!(state.trail.follow(Some(second.clone()), now));
        assert!(state.trail.settled_display(now + Duration::from_millis(99), true).is_none());
        assert!(state.trail.follow(None, now + Duration::from_millis(99)));
        assert!(state.trail.settled_display(now + Duration::from_millis(100), true).is_none());
        assert!(state.trail.follow(Some(second.clone()), now + Duration::from_millis(120)));
        assert!(!state.trail.follow(Some(second.clone()), now + Duration::from_millis(180)));
        let target = state.trail.settled_display(now + Duration::from_millis(220), true).unwrap();
        assert!(same_host(&target, &second));
        assert!(state.accept_sample(target, PlatformSample::default(), now, 2).sync_native);
        assert!(state.trail.epoch > epoch && !state.trail.native_ready && state.last_pointer.is_none());
    }

    #[test]
    fn trail_config_authorization_is_applied_before_dispatch_and_in_read_command() {
        // A mock writer proves the outer dispatcher only delegates for the studio.
        let state = Arc::new(SnowState::from_config(SnowSceneConfig::default()));
        let get_trail: fn(tauri::ipc::Invoke<MockRuntime>) -> bool =
            tauri::generate_handler![get_cursor_trail_config];
        let app = mock_builder()
            .manage(state)
            .invoke_handler(crate::restrict_snow_invokes(move |invoke| {
                if invoke.message.command() == "set_cursor_trail_config" {
                    invoke.resolver.resolve(true);
                    true
                } else {
                    get_trail(invoke)
                }
            }))
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        for label in ["cursor-studio", "main", "snow-overlay", "snow-panel", "pet-menu", "other"] {
            let window = mock_window(&app, label);
            let allowed = label == "cursor-studio";
            assert_eq!(authorize(SnowCmd::GetTrailConfig, label, false).is_ok(), allowed);
            assert_eq!(authorize(SnowCmd::SetTrailConfig, label, false).is_ok(), allowed);
            let get = ipc(&window, "get_cursor_trail_config", json!({}));
            let set = ipc(&window, "set_cursor_trail_config", json!({}));
            if allowed {
                assert_eq!(get, Ok(json!({"enabled": false, "clickRipple": false, "intensity": "soft", "theme": "auto"})));
                assert_eq!(set, Ok(json!(true)));
            } else {
                assert!(get.unwrap_err().as_str().unwrap().contains("permission denied"));
                assert!(set.unwrap_err().as_str().unwrap().contains("permission denied"));
            }
        }
    }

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

    #[test]
    fn rounded_window_hints_stop_at_every_work_area_edge() {
        let mut host = test_host();
        host.left_reserved = 40.0;
        host.right_reserved = 30.0;
        assert!(host.floating_ledge(81.0, 100.0, 640.0, 420.0));
        for (x, y) in [(41.0, 100.0), (799.0, 100.0), (81.0, 34.0), (81.0, 454.0)] {
            assert!(!host.floating_ledge(x, y, 640.0, 420.0));
        }
    }

    #[test]
    fn desktop_icon_space_preserves_taskbar_exclusion_and_never_traps_icon_columns() {
        let cfg = apply_patch(&SnowSceneConfig::default(), &SnowSceneConfigPatch {
            enabled: Some(true), desktop_icon_space: Some(3.0), ..Default::default()
        });
        assert_eq!(serde_json::to_value(&cfg).unwrap()["desktopIconSpace"], 3);
        let mut inner = Inner::new(cfg);
        let taskbar = SnowRect { x: 0.0, y: 875.0, w: 1470.0, h: 81.0 };
        let sample = || PlatformSample {
            interaction_exclusions: vec![taskbar],
            ..Default::default()
        };
        let host = test_host();
        let mut protected = sample().interaction_exclusions;
        append_desktop_icon_exclusions(&inner.config, &host, &mut protected);
        assert_eq!(protected.len(), 3);
        assert_eq!(protected[0], taskbar);
        assert!(protected[0].contains(600.0, 900.0));
        assert!(protected[1].contains(100.0, 100.0));
        assert!(protected[2].contains(1400.0, 100.0));
        assert!(!protected.iter().any(|r| r.contains(735.0, 400.0)));

        inner.accept_sample(host, sample(), Instant::now(), 1);
        if cfg!(target_os = "windows") {
            assert_eq!(inner.last_sample.interaction_exclusions, protected);
        } else {
            assert_eq!(inner.last_sample.interaction_exclusions, vec![taskbar]);
        }
        inner.config.desktop_icon_space = 0;
        inner.accept_sample(test_host(), sample(), Instant::now(), 2);
        assert_eq!(inner.last_sample.interaction_exclusions, vec![taskbar]);
    }

    #[test]
    fn windows_native_capture_uses_live_taskbar_and_icon_columns() {
        let mut inner = Inner::new(SnowSceneConfig {
            enabled: true, desktop_icon_space: 3, ..Default::default()
        });
        let now = Instant::now();
        inner.accept_sample(test_host(), PlatformSample {
            interaction_exclusions: vec![SnowRect { x: 0.0, y: 875.0, w: 1470.0, h: 81.0 }],
            ..Default::default()
        }, now, 1);
        let hot_edge = SnowRect { x: 0.0, y: 0.0, w: 1470.0, h: 8.0 };
        inner.watchdog.arm(now);
        let capture_at = |inner: &mut Inner, x, y| {
            inner.watchdog.note_hit(true, true);
            assert!(inner.watchdog.capture);
            windows_capture_exclusions(inner, |_| Some(vec![hot_edge]), |_, exclusions| {
                !exclusions.iter().any(|r| r.contains(x, y))
            })
        };
        assert_eq!(capture_at(&mut inner, 735.0, 900.0), [
            hot_edge,
            SnowRect { x: 0.0, y: 0.0, w: 288.0, h: 956.0 },
            SnowRect { x: 1182.0, y: 0.0, w: 288.0, h: 956.0 },
        ]);
        assert!(inner.watchdog.capture);
        for (x, y) in [(735.0, 1.0), (100.0, 100.0), (1400.0, 100.0)] {
            assert!(capture_at(&mut inner, x, y).is_empty());
            assert!(inner.watchdog.interactive && !inner.watchdog.capture);
        }
        inner.config.desktop_icon_space = 0;
        assert_eq!(capture_at(&mut inner, 100.0, 100.0), [hot_edge]);
        assert!(capture_at(&mut inner, 735.0, 1.0).is_empty());

        inner.watchdog.note_hit(true, true);
        assert!(windows_capture_exclusions(&mut inner, |_| None, |_, _| {
            panic!("unverified taskbar geometry must not permit capture")
        }).is_empty());
        assert!(!inner.watchdog.capture);
    }

    #[test]
    fn scene_state_ipc_has_first_frame_environment_and_exact_surface_shape() {
        let state = Arc::new(SnowState::from_config(SnowSceneConfig {
            enabled: true,
            ..Default::default()
        }));
        let host = test_host();
        let mut surfaces = SurfaceList::new();
        surfaces.record(4795, 11, (119.0, 33.0, 1129.0, 842.0), true);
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

    #[cfg(target_os = "windows")]
    #[test]
    fn live_ledge_tracks_the_foreground_under_a_pinned_window_without_reordering() {
        let now = Instant::now();
        let host = test_host();
        let sample = |x, pin_x| {
            let mut list = SurfaceList::new();
            list.record(33, 3, (pin_x, 50.0, 110.0, 160.0), true);
            list.record(42, 11, (x, 64.0, 600.0, 320.0), true);
            list.record(87, 9, (250.0, 270.0, 280.0, 180.0), true);
            let mut s = list.finish();
            s.foreground = Foreground { pid: 11, window: 42 };
            s
        };
        let mut inner = Inner::new(SnowSceneConfig { enabled: true, ..Default::default() });
        inner.active = true;
        inner.streams.overlay = Some(Channel::new(|_| Ok(())));
        inner.accept_sample(host.clone(), sample(20., 510.), now, 0);
        let down = PointerEventKind::Down(PointerButton::Primary);
        assert!(inner.surfaces.grip_hint(down, 80., 82., now));
        assert!(precise_drag_fallback(&inner, now, DRAG_INTERVAL, Duration::ZERO));
        inner.accept_sample(host.clone(), sample(20., 510.), now, 1);
        assert!(live_ledge_allowed(&inner, now), "prime before the first measured move");
        assert_eq!(inner.surfaces.live_ledge.as_ref().unwrap().window.id, 42);
        for x in [48., 60., 33., 14., 20.] {
            inner.accept_sample(host.clone(), sample(x, 510.), now, 2);
            assert!(live_ledge_allowed(&inner, now));
            assert_eq!(inner.surfaces.live_ledge.as_ref().unwrap().window.x, x);
        }
        inner.accept_sample(host.clone(), sample(31., 525.), now, 3);
        assert!(!live_ledge_allowed(&inner, now), "changed blocker requires reconciliation");
        inner.accept_sample(host.clone(), sample(31., 60.), now, 4);
        inner.surfaces.grip_hint(down, 80., 103., now);
        assert!(inner.surfaces.title_grip.is_none(), "cannot prime through the HUD body");
        let mut tool = SurfaceList::new();
        tool.record(33, 3, (60., 50., 110., 160.), false);
        tool.record(42, 11, (31., 64., 600., 320.), true);
        let mut tool = tool.finish();
        tool.foreground = Foreground { pid: 11, window: 42 };
        inner.accept_sample(host.clone(), tool.clone(), now, 5);
        inner.surfaces.grip_hint(down, 80., 82., now);
        assert!(inner.surfaces.title_grip.is_none());
        inner.accept_sample(host.clone(), tool.clone(), now, 6);
        assert!(!live_ledge_allowed(&inner, now), "a tool above the hit pixel prevents priming");
        inner.surfaces.grip_hint(down, 230., 82., now);
        inner.accept_sample(host.clone(), tool, now, 7);
        assert!(live_ledge_allowed(&inner, now), "the exposed part of the title remains usable");
        let mut covered = sample(31., 60.);
        covered.fullscreen = true;
        inner.accept_sample(host, covered, now, 8);
        assert!(!live_ledge_allowed(&inner, now));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn first_native_title_drag_rebases_only_the_verified_activation() {
        let host = test_host();
        let down = PointerEventKind::Down(PointerButton::Primary);
        let up = PointerEventKind::Up(PointerButton::Primary);
        let now = Instant::now();
        let sample = |activated: bool, x, w, pin_x| {
            let mut list = SurfaceList::new();
            list.record(33, 3, (pin_x, 65., 120., 120.), true);
            if activated {
                list.record(42, 11, (x, 64., w, 320.), true);
                list.record(87, 9, (200., 190., 710., 260.), true);
            } else {
                list.record(87, 9, (200., 190., 710., 260.), true);
                list.record(42, 11, (x, 64., w, 320.), true);
            }
            let mut s = list.finish();
            s.foreground = if activated { Foreground { pid: 11, window: 42 } }
                else { Foreground { pid: 9, window: 87 } };
            s
        };
        for case in 0..10 {
            let start = sample(false, 40., 600., 880.);
            let mut i = Inner::new(SnowSceneConfig { enabled: true, ..Default::default() });
            i.active = true;
            i.streams.overlay = Some(Channel::new(|_| Ok(())));
            i.accept_sample(host.clone(), start, now, 1);
            assert!(i.surfaces.grip_hint(down, 80., 85., now));
            let stamp = i.surfaces.title_grip;
            assert_eq!(stamp.unwrap().z, 2);
            let mut next = sample(true, if case == 9 { 40. } else { 64. },
                if case == 3 { 610. } else { 600. }, if case == 4 { 881. } else { 880. });
            if case == 5 { next.fullscreen = true; }
            if case == 6 { next.foreground = Foreground { pid: 3, window: 33 }; }
            if case == 7 { i.config.save_battery = true; }
            if case == 8 { next.interaction_exclusions.push(SnowRect { x: 10., y: 10., w: 12., h: 12. }); }
            if case == 2 { i.surfaces.grip_hint(up, 80., 85., now); }
            let verified = if case == 1 || case == 9 { None } else { stamp.map(TitleActivation::Moving) };
            let out = i.accept_sample_with_activation(
                host.clone(), next, now + Duration::from_millis(14), 15, verified, None,
            );
            if case == 0 {
                let snapshot = out.surfaces.expect("send the new authoritative z-order before a delta");
                assert_eq!(snapshot.windows.iter().map(|w| w.id).collect::<Vec<_>>(), [33, 42, 87]);
                assert_eq!(snapshot.windows[1].x, 64.);
                assert_eq!(i.surfaces.title_grip.unwrap().z, 1);
                assert!(live_ledge_allowed(&i, now + Duration::from_millis(15)));
                let ledge = i.surfaces.live_ledge.as_mut().unwrap();
                assert_eq!(ledge.translate(SnowRect { x: 67., y: 64., w: 600., h: 320. }, &host), Some(true));
                assert_eq!(ledge.translate(SnowRect { x: 67., y: 64., w: 700., h: 320. }, &host), None);
                i.surfaces.grip_hint(up, 108., 85., now + Duration::from_millis(17));
                assert!(!live_ledge_allowed(&i, now + Duration::from_millis(18)));
            } else {
                assert!(i.surfaces.live_ledge.is_none(), "decline uncertain/unsafe activation, case {case}");
                assert!(i.surfaces.title_grip.is_none());
            }
        }
    }

    // Hosted HWND timings in the failing order: held foreground first
    // visible at +0.823ms; native move/size first visible at +7.582ms.
    // No Windows hooks or input: the first scan and the later move-loop
    // check are injected at two independently observed boundaries.
    #[cfg(target_os = "windows")]
    #[test]
    fn first_window_drag_resumes_after_a_later_verified_native_move() {
        let now = Instant::now();
        let t = |us| now + Duration::from_micros(us);
        let host = test_host();
        let sample = |target_pid, old_pid, active, x| {
            let mut list = SurfaceList::new();
            list.record(33, 3, (880., 65., 120., 120.), false);
            if active {
                list.record(42, target_pid, (x, 64., 600., 320.), true);
            }
            list.record(87, old_pid, (200., 190., 710., 260.), true);
            if !active {
                list.record(42, target_pid, (x, 64., 600., 320.), true);
            }
            let mut s = list.finish();
            s.foreground = if active {
                Foreground { pid: target_pid, window: 42 }
            } else {
                Foreground { pid: old_pid, window: 87 }
            };
            s
        };
        // No assumption about how often the app observes this interval.
        // 4ms is an admissible injected checkpoint after the input wake;
        // 8ms instead sees the native move loop and is the positive control.
        for (old_pid, target_pid) in [(11, 11), (9, 11)] {
            for (initially_foreground, verify_us) in [(false, 4_000), (false, 8_000), (true, 4_000)] {
                let state = SnowState::from_config(SnowSceneConfig { enabled: true, ..Default::default() });
                {
                    let mut i = lock(&state);
                    i.active = true;
                    i.streams.overlay = Some(Channel::new(|_| Ok(())));
                    i.accept_sample(host.clone(), sample(target_pid, old_pid, initially_foreground, 40.), now, 0);
                    assert!(i.surfaces.grip_hint(PointerEventKind::Down(PointerButton::Primary), 80., 85., now));
                    assert!(!live_ledge_allowed(&i, now), "a full scan is eligible before any motion");
                    assert!(i.surfaces.title_grip.is_some());
                }
                assert_eq!(current_interval(&state, 0, now), Some(DRAG_INTERVAL));
                let missed = !initially_foreground && verify_us < 7_582;
                {
                    let mut i = lock(&state);
                    let snapped = sample(target_pid, old_pid, true, 40.);
                    // A full scan yields the current foreground plus z-order.
                    // poll_tick grants verified_press only if the captured grip
                    // matches the newly foreground HWND/PID and native move/size
                    // is already true by the end of the scan.
                    let new_focus = !initially_foreground && verify_us >= 823;
                    assert!(initially_foreground || new_focus);
                    let verified = new_focus.then(|| {
                        let g = i.surfaces.title_grip.unwrap();
                        if verify_us < 7_582 { TitleActivation::Waiting(g) } else { TitleActivation::Moving(g) }
                    });
                    let out = i.accept_sample_with_activation(host.clone(), snapped, t(verify_us), verify_us / 1_000, verified, None);
                    if !initially_foreground {
                        assert_eq!(out.surfaces.unwrap().windows[0].id, 42, "publish authoritative activation");
                    }
                    assert_eq!(i.surfaces.title_grip.is_none(), missed);
                    assert_eq!(i.surfaces.pending_title_activation.is_some(), missed);
                    assert_eq!(live_ledge_allowed(&i, t(verify_us)), !missed);
                    assert!(i.drag_wake_target(t(verify_us)).is_none(), "no native translation yet");
                    if missed {
                        assert!(!precise_drag_fallback(&i, t(verify_us), DRAG_INTERVAL, Duration::from_millis(1)));
                    }
                }
                assert_eq!(current_interval(&state, 0, t(verify_us)), Some(DRAG_INTERVAL));
                // A valid native drag continues after 7.582ms. The next
                // ordinary full snapshot can resume 4ms frame follows. The
                // one inert candidate must first prove a real native move.
                let first_reconcile_us = if missed {
                    verify_us + DRAG_INTERVAL.as_micros() as u64
                } else {
                    verify_us + LEDGE_RECONCILE.as_micros() as u64
                };
                for (n, x) in [54., 66., 53., 45.].into_iter().cycle().take(24).enumerate() {
                    let at = first_reconcile_us + LEDGE_RECONCILE.as_micros() as u64 * n as u64;
                    let mut i = lock(&state);
                    let native_rect = sample(target_pid, old_pid, true, x);
                    let proof = (missed && n == 0).then(|| TitleActivation::Resume(i.surfaces.pending_title_activation.unwrap()));
                    let snapshot = i.accept_sample_with_activation(host.clone(), native_rect, t(at), at / 1_000, proof, None)
                        .surfaces.expect("ordinary path still publishes position and consistent mask");
                    assert_eq!((snapshot.windows[0].x, snapshot.occluders[1].x), (x, x));
                    assert!(live_ledge_allowed(&i, t(at)), "ordinary 4ms following is recovered");
                    assert!(i.sustained_title(t(at)).is_some(), "return to both measured paths");
                    assert!(i.surfaces.pending_title_activation.is_none());
                    assert_eq!(i.drag_wake_target(t(at)).map(|f| (f.pid, f.window)), Some((target_pid, 42)));
                }
                // Releasing ends this optimization even in both controls.
                let at = first_reconcile_us + LEDGE_RECONCILE.as_micros() as u64 * 24 - 1;
                let mut i = lock(&state);
                i.surfaces.grip_hint(PointerEventKind::Up(PointerButton::Primary), 80., 85., t(at));
                assert!(i.drag_wake_target(t(at)).is_none());
            }
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn title_activation_retry_is_single_use_and_fails_closed() {
        let now = Instant::now();
        let t = |ms| now + Duration::from_millis(ms);
        let host = test_host();
        let sample = |front, x, width, blocker| {
            let mut list = SurfaceList::new();
            list.record(33, 3, (blocker, 65., 120., 120.), false);
            if front { list.record(42, 11, (x, 64., width, 320.), true); }
            list.record(87, 9, (200., 190., 710., 260.), true);
            if !front { list.record(42, 11, (x, 64., width, 320.), true); }
            let mut s = list.finish();
            s.foreground = if front { Foreground { pid: 11, window: 42 } }
                           else { Foreground { pid: 9, window: 87 } };
            s
        };
        for case in 0..24 {
            let mut i = Inner::new(SnowSceneConfig { enabled: true, ..Default::default() });
            i.active = true;
            i.streams.overlay = Some(Channel::new(|_| Ok(())));
            i.accept_sample(host.clone(), sample(false, 40., 600., 880.), now, 0);
            i.surfaces.grip_hint(PointerEventKind::Down(PointerButton::Primary), 80., 85., now);
            let input = TitleActivation::Waiting(i.surfaces.title_grip.unwrap());
            let mut first = sample(true, 40., 600., 880.);
            // A report of waiting for the move loop cannot prime if the new
            // title moved before negotiation, is blocked, or in saver mode.
            match case {
                21 => first = sample(true, 48., 600., 880.),
                22 => first = sample(true, 40., 600., 60.),
                23 => first.battery_saver = true,
                _ => {}
            }
            i.accept_sample_with_activation(host.clone(), first, t(4), 4, Some(input), None);
            assert!(i.surfaces.title_grip.is_none());
            assert!(i.drag_wake_target(t(5)).is_none());
            let stored = i.surfaces.pending_title_activation;
            if case >= 21 {
                assert!(stored.is_none(), "unsafe initial sample case {case}");
                continue;
            }
            let p = stored.expect("admit one inert re-based press on stable activation");
            let mut proof = Some(TitleActivation::Resume(p));
            let mut next_host = host.clone();
            let mut s = sample(true, 56., 600., 880.);
            let mut at = 20;
            match case {
                0 => {}
                1 => { i.surfaces.grip_hint(PointerEventKind::Up(PointerButton::Primary), 90., 85., t(7)); }
                2 => { i.surfaces.grip_hint(PointerEventKind::Down(PointerButton::Primary), 1100., 700., t(7)); }
                3 => s.foreground.window = 1003,
                4 => s.foreground.pid = 1004,
                5 => proof = None, // GUI_INMOVESIZE missing, native read fails, or button is no longer held.
                6 => proof = Some(TitleActivation::Resume(PendingTitleActivation { expires: t(38), ..p })),
                7 => at = 44, // not even a warm 180ms press can exceed its one-shot 40ms grace.
                8 => s = sample(true, 40., 600., 880.), // click or no translation yet.
                9 => s = sample(true, 56., 604., 880.),
                10 => s = sample(true, 0., 600., 880.), // work-area snap.
                11 => s = sample(true, 56., 600., 60.), // same title now under a HUD.
                12 => s = sample(true, 56., 600., 879.), // any other rectangle changed.
                13 => s.fullscreen = true,
                14 => s.reduced_motion = true,
                15 => i.config.save_battery = true,
                16 => s.battery_saver = true,
                17 => next_host.bottom_reserved += 1.,
                18 => next_host.scale += 0.25,
                19 => i.watchdog.capture = true,
                20 => s.interaction_exclusions.push(SnowRect { x: 94., y: 80., w: 6., h: 8. }),
                _ => unreachable!(),
            }
            i.accept_sample_with_activation(next_host, s, t(at), at, proof, None);
            assert!(i.surfaces.pending_title_activation.is_none(), "always consume the pending evidence");
            assert_eq!(i.surfaces.title_grip.is_some(), case == 0, "press proof case {case}");
            assert_eq!(i.drag_wake_target(t(at)).is_some(), case == 0, "event-wake case {case}");
            if case != 0 {
                i.accept_sample_with_activation(
                    host.clone(), sample(true, 49., 600., 880.), t(at+5), at+5, Some(TitleActivation::Resume(p)), None,
                );
                assert!(i.surfaces.title_grip.is_none(), "never replay consumed evidence, case {case}");
            }
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn delayed_scan_publishes_the_last_measured_rect_and_its_matching_mask() {
        let host = test_host();
        let now = Instant::now();
        let sample = |x: f64| {
            let mut list = SurfaceList::new();
            list.record(33, 3, (870., 65., 120., 120.), true);
            list.record(42, 11, (x, 64., 600., 320.), true);
            list.record(87, 9, (200., 190., 710., 260.), true);
            let mut s = list.finish();
            s.foreground = Foreground { pid: 11, window: 42 };
            s
        };
        let mut inner = Inner::new(SnowSceneConfig {
            enabled: true, desktop_icon_space: 3, ..Default::default()
        });
        inner.active = true;
        inner.streams.overlay = Some(Channel::new(|_| Ok(())));
        inner.accept_sample(host.clone(), sample(340.), now, 1);
        assert!(inner.surfaces.grip_hint(PointerEventKind::Down(PointerButton::Primary), 400., 80., now));
        let grip = inner.surfaces.title_grip.unwrap();
        inner.accept_sample(host.clone(), sample(352.), now + Duration::from_millis(8), 9);
        // A slow full scan sees x=368 at enumeration and x=382 at publication.
        // Reverse immediately, and cross the previous full-scan position again.
        for (k, (early, late)) in [(368., 382.), (368., 354.), (352., 369.)].into_iter().enumerate() {
            let t = 40 + 32 * k as u64;
            let frame = SnowRect { x: late, y: 64., w: 600., h: 320. };
            let x = early - 2.;
            assert_eq!(inner.surfaces.live_ledge.as_mut().unwrap().translate(
                SnowRect { x, ..frame }, &host,
            ), Some(true));
            assert!(inner.sustained_title(now + Duration::from_millis(t - 4)).is_some());
            let event = inner.accept_sample_with_activation(
                host.clone(), sample(early), now + Duration::from_millis(t), t, None,
                Some((grip, frame)),
            ).surfaces.unwrap();
            assert_eq!(event.windows[1].x, late);
            assert_eq!(event.occluders[1].x, late);
            assert_eq!(event.windows[0].x, 870.);
            assert_eq!(event.occluders[2].x, 200.);
            assert_eq!(inner.last_sample.windows[1].x, late);
            assert_eq!(inner.surfaces.live_ledge.as_ref().unwrap().window.x, late);
            assert_eq!(event.interaction_exclusions.len(), 2);
            assert_eq!(event.ts_ms, t);
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn delayed_scan_keeps_the_full_snapshot_on_uncertainty_or_user_opt_out() {
        let now = Instant::now();
        let sample = |x: f64, pin: f64| {
            let mut list = SurfaceList::new();
            list.record(33, 3, (pin, 50., 120., 140.), true);
            list.record(42, 11, (x, 64., 600., 320.), true);
            let mut s = list.finish();
            s.foreground = Foreground { pid: 11, window: 42 };
            s
        };
        for case in 0..23 {
            let mut host = test_host();
            let mut i = Inner::new(SnowSceneConfig { enabled: true, ..Default::default() });
            i.active = true;
            i.streams.overlay = Some(Channel::new(|_| Ok(())));
            i.accept_sample(host.clone(), sample(40., 220.), now, 1);
            i.surfaces.grip_hint(PointerEventKind::Down(PointerButton::Primary), 100., 80., now);
            let grip = i.surfaces.title_grip.unwrap();
            i.accept_sample(host.clone(), sample(55., 220.), now + Duration::from_millis(8), 9);
            let mut scan = sample(80., 220.);
            let mut frame = SnowRect { x: 96., y: 64., w: 600., h: 320. };
            let mut elapsed = 40;
            match case {
                0 => scan.fullscreen = true,
                1 => scan.reduced_motion = true,
                2 => scan.battery_saver = true,
                3 => i.config.save_battery = true,
                4 => i.config.snow_on_windows = false,
                5 => i.watchdog.capture = true,
                6 => i.watchdog.interactive = true,
                7 => i.surfaces.title_grip = None,
                8 => frame.w += 1.,
                9 => frame.x = 0., // Snap boundary.
                10 => frame.y = f64::NAN,
                11 => frame.x = 172., // The pinned window now covers the grip.
                12 => scan = sample(80., 221.), // The occlusion map changed.
                13 => scan.foreground.pid += 1,
                14 => host.scale += 0.25,
                15 => elapsed = 120, // Late scan; no longer a live drag.
                16 => scan.windows[1].owner_pid += 1,
                17 => scan.interaction_exclusions.push(SnowRect { x: 3., y: 5., w: 8., h: 10. }),
                18 => scan.occluders[1].x += 1.,
                19 => host.left_reserved = 5.,
                20 => scan.windows[1].corner_radius = Some(8),
                21 => frame.h -= 1.,
                _ => scan.occluders.push(SnowOccluderDto {
                    x: 1., y: 1., w: 50., h: 30., z_order: 2,
                }),
            }
            let event = i.accept_sample_with_activation(
                host, scan, now + Duration::from_millis(elapsed), elapsed, None, Some((grip, frame)),
            ).surfaces.unwrap();
            assert_eq!(event.windows[1].x, 80., "keep authority in case {case}");
            assert_eq!(event.occluders[1].x, if case == 18 { 81. } else { 80. });
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn event_wait_needs_an_uncovered_moving_title_and_ends_on_release() {
        let now = Instant::now();
        let sample = |x: f64| {
            let mut list = SurfaceList::new();
            list.record(33, 3, (220., 50., 120., 140.), true);
            list.record(42, 11, (x, 64., 600., 320.), true);
            let mut s = list.finish();
            s.foreground = Foreground { pid: 11, window: 42 };
            s
        };
        for case in 0..20 {
            let host = test_host();
            let mut i = Inner::new(SnowSceneConfig { enabled: true, ..Default::default() });
            i.active = true;
            i.streams.overlay = Some(Channel::new(|_| Ok(())));
            i.accept_sample(host.clone(), sample(40.), now, 1);
            i.surfaces.grip_hint(PointerEventKind::Down(PointerButton::Primary), 100., 80., now);
            i.accept_sample(host.clone(), sample(40.), now + Duration::from_millis(3), 4);
            assert!(i.drag_wake_target(now + Duration::from_millis(4)).is_none(), "click only");
            i.accept_sample(host.clone(), sample(55.), now + Duration::from_millis(8), 9);
            let mut t = now + Duration::from_millis(9);
            assert_eq!(i.drag_wake_target(t).map(|f| (f.pid, f.window)), Some((11, 42)));
            match case {
                0 => { i.surfaces.grip_hint(PointerEventKind::Up(PointerButton::Primary), 0., 0., t); },
                1 => i.last_sample.fullscreen = true,
                2 => i.last_sample.reduced_motion = true,
                3 => i.last_sample.battery_saver = true,
                4 => i.config.save_battery = true,
                5 => i.config.snow_on_windows = false,
                6 => i.watchdog.capture = true,
                7 => i.watchdog.interactive = true,
                8 => i.last_sample.foreground.pid += 1,
                9 => i.last_sample.foreground.window += 1,
                10 => i.surfaces.live_ledge.as_mut().unwrap().window.x = 0.,
                11 => i.surfaces.live_ledge.as_mut().unwrap().window.x = 172., // under the pinned tool
                12 => i.last_sample.interaction_exclusions.push(SnowRect { x: 111., y: 77., w: 8., h: 10. }),
                13 => i.streams.overlay = None,
                14 => t += LEDGE_RECONCILE,
                15 => i.active = false,
                16 => i.bound = None,
                17 => i.fs_hidden = true,
                18 => i.last_sample.occluders[1].x += 1.,
                _ => {
                    let mut resized = sample(65.);
                    resized.windows[1].w -= 4.;
                    resized.occluders[1].w -= 4.;
                    i.accept_sample(host, resized, t, 10);
                }
            }
            assert!(i.drag_wake_target(t).is_none(), "disable extra wake in case {case}");
        }
    }

    #[test]
    fn live_ledge_needs_the_same_moving_foreground_and_unchanged_occlusion() {
        let sample = |x| {
            let mut list = SurfaceList::new();
            list.record(42, 11, (x, 64.0, 600.0, 320.0), true);
            list.record(77, 11, (500.0, 220.0, 420.0, 240.0), true);
            let mut sample = list.finish();
            sample.foreground = Foreground { pid: 11, window: 42 };
            sample
        };
        let now = Instant::now();
        let old = sample(20.0);
        let next = sample(42.0);
        let confirm = |s: &PlatformSample| LiveLedge::confirm(&old, s, now, false, None);
        assert!(confirm(&old).is_none());
        let mut ledge = confirm(&next).unwrap();
        let msg = serde_json::to_value(SnowStreamEvent::SurfaceShift {
            ts_ms: 130, window: ledge.window.clone(),
        }).unwrap();
        assert_eq!(msg["type"], "surfaceShift");
        assert_eq!(msg["payload"]["tsMs"], 130);
        assert_eq!(msg["payload"]["window"]["zOrder"], 0);
        assert!(msg["payload"]["window"].get("ownerPid").is_none());
        let host = test_host();
        let rect = SnowRect { x: 50.0, y: 64.0, w: 600.0, h: 320.0 };
        assert_eq!(ledge.translate(rect, &host), Some(true));
        assert_eq!(ledge.translate(rect, &host), Some(false));
        for bad in [
            SnowRect { x: f64::NAN, ..rect }, SnowRect { x: 1400.0, ..rect },
            SnowRect { h: 319.0, ..rect }, SnowRect { w: 300.0, ..rect },
        ] {
            assert_eq!(ledge.translate(bad, &host), None);
        }
        assert_eq!(ledge.window.x, 50.0);
        for mutate in [
            (|s: &mut PlatformSample| s.foreground.pid += 1) as fn(&mut PlatformSample),
            |s| s.foreground.window = 77,
            |s| s.windows[0].id += 1,
            |s| s.windows[0].owner_pid += 1,
            |s| s.windows[0].w += 2.0,
            |s| s.windows[0].z_order = 2,
            |s| s.windows[1].x += 4.0,
            |s| s.occluders[0].x += 1.0,
            |s| s.occluders[1].y += 2.0,
            |s| s.reduced_motion = true,
            |s| s.fullscreen = true,
        ] {
            let mut s = next.clone();
            mutate(&mut s);
            assert!(confirm(&s).is_none());
        }
        let mut inner = Inner::new(SnowSceneConfig { enabled: true, ..Default::default() });
        inner.accept_sample(host.clone(), old, now, 100);
        inner.accept_sample(host.clone(), next.clone(), now, 116);
        assert!(inner.surfaces.live_ledge.as_mut().unwrap().translate(rect, &host).unwrap());
        let undo = inner.accept_sample(host.clone(), next.clone(), now, 140);
        assert_eq!(undo.surfaces.unwrap().windows[0].x, 42.0);
        let quiet = inner.accept_sample(host, next, now, 160);
        assert!(quiet.surfaces.is_none());
        assert!(inner.surfaces.live_ledge.is_none());
    }

    #[test]
    fn ledge_under_fixed_controls_needs_an_uncovered_title_hit() {
        let now = Instant::now();
        let host = test_host();
        let sample = |x, blocker| {
            let mut list = SurfaceList::new();
            list.record(33, 3, (blocker, 64.0, 96.0, 50.0), false);
            list.record(42, 11, (x, 64.0, 600.0, 320.0), true);
            let mut s = list.finish();
            s.foreground = Foreground { pid: 8, window: 0 };
            s
        };
        for (blocker, allowed) in [(40.0, false), (600.0, cfg!(target_os = "macos"))] {
            let mut inner = Inner::new(SnowSceneConfig { enabled: true, ..Default::default() });
            inner.accept_sample(host.clone(), sample(0.0, blocker), now, 0);
            let down = PointerEventKind::Down(PointerButton::Primary);
            inner.surfaces.grip_hint(down, 55.0, 88.0, now);
            assert_eq!(inner.surfaces.title_grip.is_some(), blocker == 600.0,
                "a candidate grip still requires a confirmed foreground on Windows");
            inner.accept_sample(host.clone(), sample(10.0, blocker), now, 1);
            assert_eq!(inner.surfaces.live_ledge.is_some(), allowed);
            inner.accept_sample(host.clone(), sample(20.0, 10.0), now, 2);
            assert!(inner.surfaces.live_ledge.is_none());
        }
    }

    #[test]
    fn inactive_top_ledge_requires_a_matching_primary_title_grip() {
        let host = test_host();
        let now = Instant::now();
        let mut inner = Inner::new(SnowSceneConfig { enabled: true, ..Default::default() });
        let sample = |x| {
            let mut list = SurfaceList::new();
            list.record(42, 11, (x, 64.0, 600.0, 320.0), true);
            let mut sample = list.finish();
            sample.foreground = Foreground { pid: 8, window: 313 };
            sample
        };
        inner.accept_sample(host.clone(), sample(0.0), now, 0);
        let down = PointerEventKind::Down(PointerButton::Primary);
        inner.streams.overlay = Some(Channel::new(|_| Ok(())));
        for (i, (kind, x, y, expected)) in [
            (PointerEventKind::Move, 55.0, 88.0, false), (down, 55.0, 220.0, false),
            (down, 55.0, 88.0, true), (PointerEventKind::Up(PointerButton::Primary), 55.0, 88.0, false),
        ].into_iter().enumerate() {
            inner.surfaces.grip_hint(kind, x, y, now);
            if matches!(kind, PointerEventKind::Up(_)) {
                assert!(!live_ledge_allowed(&inner, now), "release stops a non-foreground fast path before the next scan");
            }
            inner.accept_sample(host.clone(), sample(10.0 * (i + 1) as f64), now, i as u64);
            assert_eq!(live_ledge_allowed(&inner, now), expected);
            assert!(!live_ledge_allowed(&inner, now + LEDGE_RECONCILE));
            inner.config.save_battery = true;
            assert!(!live_ledge_allowed(&inner, now));
            inner.config.save_battery = false;
            assert_eq!(inner.surfaces.live_ledge.is_some(), expected);
        }
    }

    #[test]
    fn real_grip_primes_window_tracking_without_a_second_idle_loop() {
        let state = SnowState::from_config(SnowSceneConfig { enabled: true, ..Default::default() });
        let now = Instant::now();
        let mut surfaces = SurfaceList::new();
        surfaces.record(1, 11, (10.0, 30.0, 320.0, 200.0), true);
        let mut sample = surfaces.finish();
        let down = PointerEventKind::Down(PointerButton::Primary);
        let up = PointerEventKind::Up(PointerButton::Primary);
        {
            let mut inner = lock(&state);
            inner.active = true;
            inner.accept_sample(test_host(), sample.clone(), now, 1);
            assert!(!inner.surfaces.grip_hint(down, 100.0, 135.0, now));
            assert!(!inner.surfaces.grip_hint(PointerEventKind::Move, 100.0, 41.0, now));
            assert!(inner.surfaces.grip_hint(down, 100.0, 41.0, now));
        }
        assert_eq!(current_interval(&state, 0, now), Some(DRAG_INTERVAL));
        assert_eq!(current_interval(&state, 0, now + GRIP_WARMUP), Some(Duration::from_millis(50)));
        sample.windows[0].x += 5.0;
        let first = lock(&state).accept_sample(test_host(), sample, now, 2);
        assert_eq!(first.surfaces.unwrap().windows[0].x, 15.0);
        assert_eq!(current_interval(&state, 0, now), Some(LIVE_DRAG_INTERVAL));
        assert!(lock(&state).surfaces.grip_hint(up, 100.0, 41.0, now));
        assert_eq!(current_interval(&state, 0, now + LIVE_DRAG_TAIL), Some(DRAG_INTERVAL));
        assert_eq!(current_interval(&state, 0, now + DRAG_BOOST), Some(Duration::from_millis(50)));
        lock(&state).config.save_battery = true;
        assert_eq!(current_interval(&state, 0, now), Some(DRAG_INTERVAL));
        assert_eq!(current_interval(&state, 0, now + DRAG_BOOST), Some(Duration::from_millis(83)));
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
        surfaces.record(1, 11, (10.0, 30.0, 120.0, 80.0), true);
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
    fn secondary_snow_is_an_independent_persisted_setting_and_off_on_older_configs() {
        let temp = tempfile::tempdir().unwrap();
        let config = temp.path().join("snow-scene.json");
        std::fs::write(&config, r#"{"enabled":true,"snowOnDock":false}"#).unwrap();
        let baseline = load_config_at(&config);
        assert!(baseline.enabled && !baseline.snow_on_dock && !baseline.external_display_snow);
        let (on, commit) = config_request(&json!({"patch":{"externalDisplaySnow":true,"includeVirtualDisplays":true},"commit":true}).into()).unwrap();
        assert!(commit);
        let enabled = apply_patch(&baseline, &on);
        assert!(enabled.enabled && !enabled.snow_on_dock && enabled.external_display_snow);
        save_config_at(&config, &enabled).unwrap();
        let readback = load_config_at(&config);
        assert!(readback.external_display_snow);
        assert!(readback.include_virtual_displays);
        assert_eq!(serde_json::to_value(&readback).unwrap()["externalDisplaySnow"], true);
        assert_eq!(serde_json::to_value(&readback).unwrap()["includeVirtualDisplays"], true);
        let (off, _) = config_request(&json!({"externalDisplaySnow":false}).into()).unwrap();
        let disabled = apply_patch(&readback, &off);
        assert!(disabled.enabled && !disabled.snow_on_dock && !disabled.external_display_snow);
        assert!(config_request(&json!({"externalDisplaySnow":"true"}).into()).is_err());
        save_config_at(&config, &disabled).unwrap();
        assert!(!load_config_at(&config).external_display_snow);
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
        assert!(!cfg.external_display_snow);
        assert!(!cfg.include_virtual_displays);
        assert!(cfg.garlands_enabled);
        assert!(!cfg.window_garlands);
        assert_eq!(cfg.garland_preset, 0);
        assert_eq!(cfg.garland_twinkle, 0.45);
        assert!(cfg.christmas_trees_enabled);
        assert_eq!(cfg.christmas_tree_placement, 0);
        assert!(cfg.auto_clear);
        assert_eq!(cfg.plow_style, 0);
        assert_eq!(cfg.plow_speed_scale, 1.0);
        assert_eq!(cfg.reindeer_interval_sec, 300);
        assert!(cfg.santa_with_reindeer);
        assert!(cfg.snowballs_enabled);
        assert_eq!(cfg.audio_volume, 0.45);
        assert!(!cfg.save_battery);
        assert!(cfg.auto_battery_saver);
    }

    #[test]
    fn sleigh_default_is_five_minutes_without_rewriting_existing_choices() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("snow-scene.json");
        for interval in [300, 600, 1200, 2400] {
            let json = json!({"reindeerIntervalSec": interval});
            std::fs::write(&path, json.to_string()).unwrap();
            let saved = load_config_at(&path);
            assert_eq!(saved.reindeer_interval_sec, interval);
            assert_eq!(apply_patch(&saved, &SnowSceneConfigPatch::default()).reindeer_interval_sec, interval);
        }
        std::fs::write(&path, "{}").unwrap();
        assert_eq!(load_config_at(&path).reindeer_interval_sec, 300);
    }

    #[test]
    fn snow_window_garlands_are_opt_in_even_on_upgrade() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("snow-scene.json");
        std::fs::write(&path, r#"{"garlandsEnabled":true,"interactiveMode":true}"#).unwrap();
        let base = load_config_at(&path);
        assert!(base.garlands_enabled && !base.window_garlands && !base.interactive_mode);
        let patch = serde_json::from_value(json!({"windowGarlands":true})).unwrap();
        save_config_at(&path, &apply_patch(&base, &patch)).unwrap();
        let cfg = load_config_at(&path);
        assert!(cfg.window_garlands && cfg.garlands_enabled);
        assert!(action_gate(true, "night_route").is_ok());
        assert!(action_gate(true, "stop_night_route").is_ok());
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
    fn workshop_requires_a_ready_unobstructed_armed_snow_layer() {
        let state = SnowState::from_config(SnowSceneConfig {
            enabled: true, ..SnowSceneConfig::default()
        });
        let mut inner = lock(&state);
        inner.bound = Some(test_host());
        assert!(!workshop_ready(&inner));
        inner.streams.overlay = Some(Channel::new(|_| Ok(())));
        assert!(!workshop_ready(&inner));
        inner.watchdog.arm(Instant::now());
        assert!(workshop_ready(&inner));
        assert!(!inner.watchdog.capture);
        inner.last_sample.fullscreen = true;
        assert!(!workshop_ready(&inner));
        inner.last_sample.fullscreen = false;
        inner.capture_failure = true;
        assert!(!workshop_ready(&inner));
        inner.capture_failure = false;
        inner.config.snowballs_enabled = false;
        assert!(!workshop_ready(&inner));
        inner.config.snowballs_enabled = true;
        inner.bound.as_mut().unwrap().screen_w = 278.0;
        assert!(!workshop_ready(&inner));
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
            "snow_buddy_now",
            "shake_trees",
            "build_snowman",
            "snow_workshop",
            "close_workshop",
            "snow_bowling",
            "snow_merge",
            "close_snow_minigame",
            "night_route",
            "stop_night_route",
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
            surfaces.record(id, 11, (1.0, 2.0, 80.0, 40.0), id % 2 == 0);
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
                mirror: None,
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
    fn shared_trail_lifecycle_keeps_one_overlay_and_restores_siblings_only_when_both_disable() {
        for start_with_snow in [false, true] {
            let original = [3, 0, 1, 2, -3, 25, 0];
            let app = tauri::test::mock_app();
            app.manage(Mutex::new(MockSiblings::new(original)));
            let siblings = app.state::<Mutex<MockSiblings>>();
            let win = MockSiblingOverlay::new(false, false);
            let state = SnowState::from_config(SnowSceneConfig::default());
            let mut life = Lifecycle {
                overlay: None, retiring: None, sibling_levels: SiblingLevels::default(),
            };
            let created = std::cell::Cell::new(0);
            let committed = std::cell::Cell::new(CursorTrailConfig::default());
            let save = |config| { committed.set(config); Ok(()) };
            for (snow, trail) in [
                (start_with_snow, !start_with_snow), (true, true),
                (!start_with_snow, start_with_snow), (false, false),
            ] {
                let result = commit_shared_lifecycle(
                    app.handle(), &state, &mut life,
                    &|current| SnowSceneConfig { enabled: snow, ..current.clone() },
                    None::<fn(&SnowSceneConfig) -> Result<(), String>>,
                    Some(TrailEdit { config: CursorTrailConfig { enabled: trail, ..Default::default() }, save: &save }),
                    false,
                    |life, gen| {
                        created.set(created.get() + 1);
                        siblings.lock().unwrap().raise(&mut life.sibling_levels, 0);
                        life.overlay = Some(win.instance(gen));
                        lock(&state).active = true;
                        Ok(())
                    },
                    |life, gen| {
                        assert_eq!(life.overlay.as_ref().unwrap().created_generation, gen);
                        assert!(!lock(&state).watchdog.capture);
                        Ok(())
                    },
                );
                assert!(matches!(result, ConfigCommit::Done(Ok(_), _)));
                assert_eq!(committed.get().enabled, trail);
                assert_eq!(life.overlay.is_some(), snow || trail);
                assert_eq!(lock(&state).mode(), OverlayMode::new(snow, trail));
                assert_eq!(
                    siblings.lock().unwrap().windows[0].1,
                    if snow || trail { MOCK_RAISED_LEVEL } else { original[0] },
                );
            }
            assert_eq!(created.get(), 1);
            assert!(*win.destroyed.borrow());
            assert!(life.sibling_levels.raised.iter().all(Option::is_none));
        }
    }

    #[test]
    fn rejected_trail_save_leaves_the_previous_runtime_selection_intact() {
        let app = tauri::test::mock_app();
        for snow in [false, true] {
            let state = SnowState::from_config(SnowSceneConfig { enabled: snow, ..Default::default() });
            lock(&state).active = snow;
            let mut life = Lifecycle::<WebviewWindow> {
                overlay: None, retiring: None, sibling_levels: SiblingLevels::default(),
            };
            let failed = commit_shared_lifecycle(
                app.handle(), &state, &mut life, &SnowSceneConfig::clone,
                None::<fn(&SnowSceneConfig) -> Result<(), String>>,
                Some(TrailEdit {
                    config: CursorTrailConfig { enabled: true, ..Default::default() },
                    save: &|_| Err("disk write refused".into()),
                }), false,
                |_, _| {
                    assert!(!snow);
                    lock(&state).active = true;
                    Ok(())
                },
                |_, _| { assert!(snow); Ok(()) },
            );
            assert!(matches!(failed, ConfigCommit::Done(Err(err), _) if err == "disk write refused"));
            let inner = lock(&state);
            assert!(!inner.trail.config.enabled);
            assert_eq!((inner.active, inner.config.enabled), (snow, snow));
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn sibling_levels_restore_on_disable_destroy_and_partial_startup_failure() {
        const START_ERROR: &str = "native setup failed after raising siblings";
        const RAISED: isize = MOCK_RAISED_LEVEL;

        for reason in [EndReason::Disabled, EndReason::Destroyed, EndReason::Failed] {
            let original = [3, 0, RAISED, 10, -3, 25, 0];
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
                [original[0], 35, RAISED, RAISED, original[4], original[5], original[6]]
            );
            assert!(life.sibling_levels.raised.iter().all(Option::is_none));
            assert_eq!(life.overlay.is_some(), reason == EndReason::Disabled);
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn failed_sibling_level_restore_survives_overlay_destroy_and_retries() {
        let original = [3, -5, 0, 0, 0, 25, 0];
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
            mirror: None,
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
        scan.record(1, 11, rect, true);
        assert!(scan.begin_item()); // One top-level occluder.
        scan.record(2, 11, rect, false);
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
            scan.record(1, 11, (0.0, 0.0, 80.0, 40.0), true);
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

    #[test]
    fn maximized_app_detection_matches_win_mac_maximized_and_ignores_floating() {
        let win_host = BoundDisplay {
            phys_x: 0.0,
            phys_y: 0.0,
            phys_w: 1920.0,
            phys_h: 1080.0,
            scale: 1.0,
            logical_x: 0.0,
            logical_y: 0.0,
            screen_w: 1920.0,
            screen_h: 1080.0,
            work_area_top: 0.0,
            bottom_reserved: 48.0,
            left_reserved: 0.0,
            right_reserved: 0.0,
        };
        let make_win = |id: u64, x: f64, y: f64, w: f64, h: f64| SnowWindowDto {
            id,
            owner_pid: 42,
            corner_radius: None,
            x,
            y,
            w,
            h,
            z_order: 0,
        };

        // True fullscreen
        assert!(has_maximized_or_fullscreen_app(
            &win_host,
            &PlatformSample { fullscreen: true, ..Default::default() }
        ));
        // Maximized AutoCAD covering work area exactly
        assert!(has_maximized_or_fullscreen_app(
            &win_host,
            &PlatformSample {
                windows: vec![make_win(1, 0.0, 0.0, 1920.0, 1032.0)],
                ..Default::default()
            }
        ));
        // Maximized Windows DWM window with -8px invisible resize borders
        assert!(has_maximized_or_fullscreen_app(
            &win_host,
            &PlatformSample {
                windows: vec![make_win(2, -8.0, -8.0, 1936.0, 1048.0)],
                ..Default::default()
            }
        ));
        // macOS maximized/zoomed app filling work area between menu bar (28) and Dock (70)
        let mac_host = BoundDisplay {
            screen_w: 1440.0,
            screen_h: 900.0,
            work_area_top: 28.0,
            bottom_reserved: 70.0,
            ..win_host.clone()
        };
        assert!(has_maximized_or_fullscreen_app(
            &mac_host,
            &PlatformSample {
                windows: vec![make_win(3, 0.0, 28.0, 1440.0, 802.0)],
                ..Default::default()
            }
        ));
        // Floating window and half-screen split window must NOT trigger maximized hide
        assert!(!has_maximized_or_fullscreen_app(
            &win_host,
            &PlatformSample {
                windows: vec![make_win(4, 240.0, 160.0, 900.0, 620.0)],
                ..Default::default()
            }
        ));
        assert!(!has_maximized_or_fullscreen_app(
            &win_host,
            &PlatformSample {
                windows: vec![make_win(5, 960.0, 0.0, 960.0, 1032.0)],
                ..Default::default()
            }
        ));
        assert!(!has_maximized_or_fullscreen_app(&win_host, &PlatformSample::default()));
    }

    #[test]
    fn maximized_app_hides_snow_but_preserves_cursor_trail_overlay() {
        let host = BoundDisplay {
            phys_x: 0.0,
            phys_y: 0.0,
            phys_w: 1920.0,
            phys_h: 1080.0,
            scale: 1.0,
            logical_x: 0.0,
            logical_y: 0.0,
            screen_w: 1920.0,
            screen_h: 1080.0,
            work_area_top: 0.0,
            bottom_reserved: 48.0,
            left_reserved: 0.0,
            right_reserved: 0.0,
        };
        let maximized = PlatformSample {
            fullscreen: false,
            windows: vec![SnowWindowDto {
                id: 99,
                owner_pid: 777,
                corner_radius: None,
                x: 0.0,
                y: 0.0,
                w: 1920.0,
                h: 1032.0,
                z_order: 0,
            }],
            ..Default::default()
        };
        let now = Instant::now();

        // 1. Snow-only with avoid_fullscreen=true hides native overlay and marks fullscreen_active
        let mut inner = Inner::new(SnowSceneConfig {
            enabled: true,
            avoid_fullscreen: true,
            ..Default::default()
        });
        inner.active = true;
        let out = inner.accept_sample(host.clone(), maximized.clone(), now, 100);
        assert!(inner.fs_hidden, "snow-only overlay must hide on maximized app");
        assert!(out.surfaces.unwrap().fullscreen_active);
        assert!(env_event(&inner, &inner.last_sample).fullscreen_active);
        assert!(!inner.pet_snow_active());

        // 2. Snow + Cursor Trail keeps native overlay visible on maximized app while pausing snow
        let mut both = Inner::new(SnowSceneConfig {
            enabled: true,
            avoid_fullscreen: true,
            ..Default::default()
        });
        both.active = true;
        both.trail.config.enabled = true;
        let out_both = both.accept_sample(host.clone(), maximized.clone(), now, 200);
        assert!(!both.fs_hidden, "cursor trail overlay must stay visible on maximized app");
        assert!(out_both.surfaces.unwrap().fullscreen_active, "snow scene must still pause on maximized app");
        assert!(!both.pet_snow_active());
        assert!(native_state(&both, 0).unwrap().ignore_cursor);
        // True fullscreen still hides Snow + Trail together
        let _ = both.accept_sample(
            host.clone(),
            PlatformSample { fullscreen: true, ..Default::default() },
            now + Duration::from_secs(1),
            300,
        );
        assert!(both.fs_hidden, "true fullscreen must hide snow + trail overlay");

        // 3. Always-show (avoid_fullscreen=false) keeps snow visible on maximized app
        let mut always = Inner::new(SnowSceneConfig {
            enabled: true,
            avoid_fullscreen: false,
            ..Default::default()
        });
        always.active = true;
        let out_always = always.accept_sample(host, maximized, now, 400);
        assert!(!always.fs_hidden);
        assert!(!out_always.surfaces.unwrap().fullscreen_active);
    }
}
