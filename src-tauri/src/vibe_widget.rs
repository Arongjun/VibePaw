// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub const VIBE_WIDE_W: f64 = 412.0;
pub const VIBE_WIDE_H: f64 = 324.0;
pub const VIBE_MINI_W: f64 = 254.0;
pub const VIBE_MINI_H: f64 = 272.0;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct VibeWidgetPrefs {
    pub auto_open: bool,
    pub always_on_top: bool,
    pub compact: bool,
    pub theme: String,
    pub opacity: u8,
    pub x: Option<f64>,
    pub y: Option<f64>,
}

impl Default for VibeWidgetPrefs {
    fn default() -> Self {
        Self {
            auto_open: false,
            always_on_top: false,
            compact: false,
            theme: "auto".to_string(),
            opacity: 92,
            x: None,
            y: None,
        }
    }
}

pub fn sanitize_theme(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "frost" | "light" => "light".to_string(),
        "obsidian" | "dark" => "dark".to_string(),
        _ => "auto".to_string(),
    }
}

pub fn sanitize_opacity(raw: u8) -> u8 {
    if raw == 0 {
        92
    } else {
        raw.clamp(65, 100)
    }
}

pub fn widget_dimensions(compact: bool) -> (f64, f64) {
    if compact {
        (VIBE_MINI_W, VIBE_MINI_H)
    } else {
        (VIBE_WIDE_W, VIBE_WIDE_H)
    }
}

#[cfg(target_os = "windows")]
fn user_home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

#[cfg(not(target_os = "windows"))]
fn user_home() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

fn prefs_path(home: &Path) -> PathBuf {
    home.join(".vibepaw").join("vibe-widget.json")
}

pub fn load_prefs_from(home: &Path) -> VibeWidgetPrefs {
    let p = prefs_path(home);
    let Ok(raw) = fs::read_to_string(&p) else {
        return VibeWidgetPrefs::default();
    };
    let mut prefs: VibeWidgetPrefs = serde_json::from_str(&raw).unwrap_or_default();
    prefs.theme = sanitize_theme(&prefs.theme);
    prefs.opacity = sanitize_opacity(prefs.opacity);
    prefs
}

pub fn save_prefs_to(home: &Path, prefs: &VibeWidgetPrefs) -> Result<(), String> {
    let dir = home.join(".vibepaw");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建目录: {e}"))?;
    let mut clean = prefs.clone();
    clean.theme = sanitize_theme(&clean.theme);
    clean.opacity = sanitize_opacity(clean.opacity);
    let json = serde_json::to_string_pretty(&clean).map_err(|e| format!("序列化失败: {e}"))?;
    fs::write(prefs_path(home), json).map_err(|e| format!("保存配置失败: {e}"))
}

pub fn should_auto_open() -> bool {
    user_home().map(|h| load_prefs_from(&h).auto_open).unwrap_or(false)
}

fn apply_widget_layer(win: &tauri::WebviewWindow, always_on_top: bool) {
    if always_on_top {
        let _ = win.set_always_on_bottom(false);
        let _ = win.set_always_on_top(true);
    } else {
        let _ = win.set_always_on_top(false);
        let _ = win.set_always_on_bottom(true);
    }
}

fn default_vibe_position(app: &AppHandle, w: f64, h: f64, snap: Option<&str>) -> Option<(f64, f64)> {
    let ref_win = app
        .get_webview_window("vibe-widget")
        .or_else(|| app.get_webview_window("main"));
    let mon = ref_win
        .as_ref()
        .and_then(|win| win.current_monitor().ok().flatten().or_else(|| win.primary_monitor().ok().flatten()))?;
    let f = mon.scale_factor().max(1.0);
    let area = mon.work_area();
    let ax = area.position.x as f64 / f;
    let ay = area.position.y as f64 / f;
    let aw = area.size.width as f64 / f;
    let ah = area.size.height as f64 / f;

    let pos = match snap.unwrap_or("bottom-left") {
        "top-right" => (ax + (aw - w - 12.0).max(12.0), ay + 12.0),
        "top-left" => (ax + 12.0, ay + 12.0),
        "bottom-right" => (ax + (aw - w - 12.0).max(12.0), ay + (ah - h - 18.0).max(12.0)),
        _ => (ax + 16.0, ay + (ah - h - 24.0).max(16.0)),
    };
    Some(pos)
}

pub fn open_vibe_widget_inner(
    app: &AppHandle,
    force_always_on_top: Option<bool>,
    snap_override: Option<&str>,
) -> Result<(), String> {
    open_vibe_widget_inner_with_focus(app, force_always_on_top, snap_override, true)
}

pub fn open_vibe_widget_inner_with_focus(
    app: &AppHandle,
    force_always_on_top: Option<bool>,
    snap_override: Option<&str>,
    allow_focus: bool,
) -> Result<(), String> {
    let home_opt = user_home();
    let mut prefs = home_opt
        .as_ref()
        .map(|h| load_prefs_from(h))
        .unwrap_or_default();
    let (w, h) = widget_dimensions(prefs.compact);
    let mut changed = false;

    if let Some(top) = force_always_on_top {
        prefs.always_on_top = top;
        changed = true;
    }
    if let Some(corner) = snap_override {
        if let Some((nx, ny)) = default_vibe_position(app, w, h, Some(corner)) {
            prefs.x = Some(nx);
            prefs.y = Some(ny);
            changed = true;
        }
    }
    if changed {
        if let Some(ref home) = home_opt {
            let _ = save_prefs_to(home, &prefs);
        }
    }
    let should_focus = allow_focus && prefs.always_on_top;

    if let Some(win) = app.get_webview_window("vibe-widget") {
        let _ = win.unminimize();
        let _ = win.set_size(tauri::LogicalSize::new(w, h));
        if let (Some(x), Some(y)) = (prefs.x, prefs.y) {
            let _ = win.set_position(tauri::LogicalPosition::new(x, y));
        }
        apply_widget_layer(&win, prefs.always_on_top);
        let _ = win.show();
        if should_focus {
            let _ = win.set_focus();
        }
        let _ = win.emit("vibe-widget-prefs", &prefs);
        return Ok(());
    }

    let mut builder = WebviewWindowBuilder::new(app, "vibe-widget", WebviewUrl::App("vibe-widget.html".into()))
        .title("VibePaw · 今日战况桌面小组件")
        .inner_size(w, h)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .skip_taskbar(true)
        .always_on_top(prefs.always_on_top)
        .always_on_bottom(!prefs.always_on_top)
        .focused(should_focus);

    if let (Some(x), Some(y)) = (prefs.x, prefs.y) {
        builder = builder.position(x, y);
    } else if let Some((px, py)) = default_vibe_position(app, w, h, Some("bottom-left")) {
        builder = builder.position(px, py);
    }

    let win = builder
        .build()
        .map_err(|e| format!("无法打开今日战况小组件: {e}"))?;
    apply_widget_layer(&win, prefs.always_on_top);
    let _ = win.show();
    if should_focus {
        let _ = win.set_focus();
    }
    Ok(())
}

#[tauri::command]
pub async fn open_vibe_widget(app: AppHandle, always_on_top: Option<bool>) -> Result<(), String> {
    open_vibe_widget_inner(&app, always_on_top, None)
}

#[tauri::command]
pub fn get_vibe_widget_prefs() -> VibeWidgetPrefs {
    user_home().map(|h| load_prefs_from(&h)).unwrap_or_default()
}

#[tauri::command]
pub fn set_vibe_widget_options(
    app: AppHandle,
    always_on_top: Option<bool>,
    compact: Option<bool>,
    theme: Option<String>,
    opacity: Option<u8>,
    snap: Option<String>,
    auto_open: Option<bool>,
    pos: Option<[f64; 2]>,
) -> Result<VibeWidgetPrefs, String> {
    let home = user_home().ok_or_else(|| "无法定位用户主目录".to_string())?;
    let mut prefs = load_prefs_from(&home);

    if let Some(v) = always_on_top {
        prefs.always_on_top = v;
        if let Some(win) = app.get_webview_window("vibe-widget") {
            apply_widget_layer(&win, v);
        }
    }
    if let Some(v) = compact {
        prefs.compact = v;
        let (w, h) = widget_dimensions(v);
        if let Some(win) = app.get_webview_window("vibe-widget") {
            let _ = win.set_size(tauri::LogicalSize::new(w, h));
        }
    }
    if let Some(t) = theme {
        prefs.theme = sanitize_theme(&t);
    }
    if let Some(op) = opacity {
        prefs.opacity = sanitize_opacity(op);
    }
    if let Some(v) = auto_open {
        prefs.auto_open = v;
    }
    if let Some([x, y]) = pos {
        prefs.x = Some(x);
        prefs.y = Some(y);
    }
    if let Some(ref corner) = snap {
        let (w, h) = widget_dimensions(prefs.compact);
        if let Some((nx, ny)) = default_vibe_position(&app, w, h, Some(corner.as_str())) {
            prefs.x = Some(nx);
            prefs.y = Some(ny);
            if let Some(win) = app.get_webview_window("vibe-widget") {
                let _ = win.set_position(tauri::LogicalPosition::new(nx, ny));
            }
        }
    }

    save_prefs_to(&home, &prefs)?;
    Ok(prefs)
}

pub fn open_both_desktop_widgets_inner(app: &AppHandle) -> Result<(), String> {
    let _ = crate::ai_quota::set_quota_widget_options(
        app.clone(),
        Some(false),
        None,
        Some("top-right".to_string()),
        None,
        None,
        None,
        None,
    );
    crate::ai_quota::open_quota_widget_inner(app, Some("desktop".to_string()))?;
    open_vibe_widget_inner(app, Some(false), Some("bottom-left"))
}

#[tauri::command]
pub async fn open_both_desktop_widgets(app: AppHandle) -> Result<(), String> {
    open_both_desktop_widgets_inner(&app)
}

#[tauri::command]
pub fn close_all_desktop_widgets(app: AppHandle) {
    if let Some(win) = app.get_webview_window("quota-widget") {
        let _ = win.close();
    }
    if let Some(win) = app.get_webview_window("vibe-widget") {
        let _ = win.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_theme_and_dimensions() {
        assert_eq!(sanitize_theme("auto"), "auto");
        assert_eq!(sanitize_theme("system"), "auto");
        assert_eq!(sanitize_theme("aurora"), "auto");
        assert_eq!(sanitize_theme("frost"), "light");
        assert_eq!(sanitize_theme("LIGHT"), "light");
        assert_eq!(sanitize_theme("obsidian"), "dark");
        assert_eq!(sanitize_theme("DARK"), "dark");
        assert_eq!(sanitize_theme("unknown"), "auto");
        assert_eq!(sanitize_opacity(0), 92);
        assert_eq!(sanitize_opacity(30), 65);
        assert_eq!(sanitize_opacity(88), 88);
        assert_eq!(sanitize_opacity(130), 100);
        assert_eq!(widget_dimensions(false), (VIBE_WIDE_W, VIBE_WIDE_H));
        assert_eq!(widget_dimensions(true), (VIBE_MINI_W, VIBE_MINI_H));
    }

    #[test]
    fn saves_and_loads_prefs_round_trip() {
        let tmp = std::env::temp_dir().join(format!(
            "vibepaw-vw-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let prefs = VibeWidgetPrefs {
            auto_open: true,
            always_on_top: false,
            compact: true,
            theme: "light".into(),
            opacity: 84,
            x: Some(24.0),
            y: Some(36.0),
        };
        save_prefs_to(&tmp, &prefs).expect("save prefs");
        let loaded = load_prefs_from(&tmp);
        assert_eq!(loaded, prefs);
        let _ = fs::remove_dir_all(&tmp);
    }
}
