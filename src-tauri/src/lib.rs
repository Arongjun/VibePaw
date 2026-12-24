// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! VibePaw — Lightweight 3D Desktop Keyboard & Mouse Pet + Animated Cursor Studio & AI Coding Companion

mod ai_monitor;
mod ai_quota;
mod autostart;
pub mod bridge;
mod companion;
mod fireworks;
mod garden;
// Windows shares the macOS cursor payload schema but never reads PNG strips
// or Core Graphics constants. The test target also exercises frame_count.
#[cfg_attr(target_os = "windows", expect(dead_code))]
mod cursor_theme;
mod cursor_trail;

#[cfg(target_os = "windows")]
#[doc(hidden)]
pub fn restore_windows_cursors_for_uninstall(dispatch_child: bool) -> i32 {
    cursor_theme::uninstall_entry(dispatch_child)
}
pub mod custom_pets;
mod hd_assets;
mod hit;
mod keys;
pub mod mcp;
mod model_fingerprint;
mod plaza;
mod presence;
pub mod safe_fs;
mod shortcuts;
mod token_stats;
// dmg_volume_name is only called by the macOS installer and unit tests.
#[cfg_attr(all(target_os = "windows", not(test)), expect(dead_code))]
mod updater;
mod vibe_widget;
mod window_watch;

#[cfg(any(target_os = "windows", test))]
mod focus_policy;
#[cfg(target_os = "macos")]
mod input_mac;
#[cfg(target_os = "windows")]
mod input_win;
mod single_instance;
mod snow;
#[cfg(target_os = "macos")]
mod snow_platform_mac;
#[cfg(target_os = "windows")]
mod snow_platform_win;

#[cfg(target_os = "macos")]
use input_mac as input;
#[cfg(target_os = "windows")]
use input_win as input;

use ai_monitor::AiMonitorState;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
#[cfg(target_os = "windows")]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::{Emitter, Listener, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent, Wry};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use updater::PendingUpdate;

#[cfg(target_os = "macos")]
use snow_platform_mac as native_platform;
#[cfg(target_os = "windows")]
use snow_platform_win as native_platform;

/// 全屏看视频自动隐藏（免打扰）：默认开启；录屏始终允许采集（NSWindowSharingReadOnly = 1）。
/// 用户可随时在菜单栏托盘或设置中心手动关闭，关闭后连全屏视频/全屏录屏也可让桌宠与小黑球全程出镜。
static HIDE_ON_FULLSCREEN: AtomicBool = AtomicBool::new(true);
static MAIN_HIDDEN_BY_FULLSCREEN: AtomicBool = AtomicBool::new(false);

pub(crate) fn hide_on_fullscreen_enabled() -> bool {
    HIDE_ON_FULLSCREEN.load(Ordering::Acquire)
}

fn apply_window_fullscreen_policy_on_main(win: &tauri::WebviewWindow, avoid_fullscreen: bool) {
    #[cfg(target_os = "macos")]
    {
        if let Ok(raw) = snow::native_handle(win) {
            let _ = native_platform::set_collection_behavior(
                raw,
                native_platform::collection_behavior(avoid_fullscreen),
            );
            // 录屏软件（QuickTime / OBS / Screen Studio / macOS 录屏）始终可录制桌宠
            let _ = native_platform::set_sharing_type(raw, native_platform::sharing_type(false));
            if !avoid_fullscreen {
                let _ = native_platform::set_window_level(
                    raw,
                    native_platform::overlay_level() as isize + 1,
                );
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        let _ = avoid_fullscreen;
        if let Ok(raw) = snow::native_handle(win) {
            let _ = native_platform::configure_transparent_popup(raw);
            // Windows 录屏/OBS 采集始终允许捕获桌宠与菜单（WDA_NONE）
            let _ = native_platform::set_capture_exclusion(raw, false);
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (win, avoid_fullscreen);
    }
}

fn set_main_visible_no_activate(win: &tauri::WebviewWindow, visible: bool) {
    if let Ok(raw) = snow::native_handle(win) {
        #[cfg(target_os = "macos")]
        {
            let _ = native_platform::set_overlay_visible(raw, visible);
        }
        #[cfg(target_os = "windows")]
        {
            let _ = native_platform::set_window_visible_no_activate(raw, visible);
        }
    }
}

fn apply_main_fullscreen_hidden(app: &tauri::AppHandle, hidden: bool) {
    MAIN_HIDDEN_BY_FULLSCREEN.store(hidden, Ordering::Release);
    hit::set_fullscreen_hidden(app, hidden);
    let h = app.clone();
    let avoid_fs = hide_on_fullscreen_enabled();
    let _ = app.run_on_main_thread(move || {
        if hidden {
            if let Some(fan) = h.get_webview_window("pet-fan") {
                let _ = fan.hide();
                let _ = h.emit_to("main", "pet-fan-closed", true);
            }
            if let Some(menu) = h.get_webview_window("pet-menu") {
                let _ = menu.hide();
                let _ = h.emit_to("main", "pet-menu-closed", true);
            }
            if let Some(main_win) = h.get_webview_window("main") {
                set_main_visible_no_activate(&main_win, false);
            }
        } else if let Some(main_win) = h.get_webview_window("main") {
            apply_window_fullscreen_policy_on_main(&main_win, avoid_fs);
            set_main_visible_no_activate(&main_win, true);
            hit::refresh(&h);
            companion::raise_pet_siblings_on_main(&h);
        }
    });
    let _ = app.emit_to("main", "pet-fullscreen-hidden", hidden);
}

fn apply_fullscreen_policy_now(app: tauri::AppHandle, avoid_fullscreen: bool) {
    std::thread::spawn(move || {
        let (screen_is_fs, overlay_blocked) = snow::resolve_host(&app, None)
            .map(|host| {
                let sample = native_platform::capture(&host);
                let blocked = snow::has_maximized_or_fullscreen_app(&host, &sample);
                (sample.fullscreen, blocked)
            })
            .unwrap_or((false, false));
        let should_hide_main = avoid_fullscreen && screen_is_fs;

        let h = app.clone();
        let _ = app.run_on_main_thread(move || {
            for label in ["main", "pet-fan", "pet-menu"] {
                if let Some(win) = h.get_webview_window(label) {
                    apply_window_fullscreen_policy_on_main(&win, avoid_fullscreen);
                }
            }
        });

        // 无论是否已隐藏，关闭免打扰时都主动确保主宠恢复可见并置顶到当前全屏空间
        if should_hide_main || MAIN_HIDDEN_BY_FULLSCREEN.load(Ordering::Acquire) || !avoid_fullscreen
        {
            apply_main_fullscreen_hidden(&app, should_hide_main);
        }
        companion::apply_fullscreen_state(&app, avoid_fullscreen, overlay_blocked);
        garden::apply_fullscreen_state(&app, avoid_fullscreen, overlay_blocked);
        fireworks::apply_fullscreen_state(&app, avoid_fullscreen, screen_is_fs);
        snow::apply_global_avoid_fullscreen(&app, avoid_fullscreen);
    });
}

fn set_hide_on_fullscreen_inner(app: &tauri::AppHandle, enabled: bool, notify_main: bool) {
    HIDE_ON_FULLSCREEN.store(enabled, Ordering::Release);
    if let Some(ui) = app.try_state::<TrayUi>() {
        let _ = ui.hide_fullscreen.set_checked(enabled);
    }
    apply_fullscreen_policy_now(app.clone(), enabled);
    if notify_main {
        let _ = app.emit_to("main", "hide-fullscreen-changed", enabled);
    }
}

#[tauri::command]
fn set_hide_on_fullscreen(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<bool, String> {
    require_main_window(window.label(), "set_hide_on_fullscreen")?;
    set_hide_on_fullscreen_inner(&app, enabled, false);
    Ok(enabled)
}

/// 复用小黑球陪伴层已采集的屏幕全屏样本，消除双线程重复调用 CGWindowListCopyWindowInfo / EnumWindows。
pub(crate) fn sync_fullscreen_from_sample(app: &tauri::AppHandle, screen_is_fs: bool) {
    let should_hide = hide_on_fullscreen_enabled() && screen_is_fs;
    if should_hide != MAIN_HIDDEN_BY_FULLSCREEN.load(Ordering::Acquire) {
        apply_main_fullscreen_hidden(app, should_hide);
    }
}

/// 轻量全屏检测守护：陪伴层开启时直接复用其 480ms 采样零重复系统调用；未开启时才低频独立检测。
fn spawn_fullscreen_guard(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut last_host: Option<snow::BoundDisplay> = None;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(650));
            if !hide_on_fullscreen_enabled() {
                if MAIN_HIDDEN_BY_FULLSCREEN.load(Ordering::Acquire) {
                    apply_main_fullscreen_hidden(&app, false);
                }
                continue;
            }
            if companion::is_overlay_active(&app) || garden::is_overlay_active(&app) {
                continue;
            }
            let host = snow::resolve_host(&app, last_host.as_ref()).or_else(|| last_host.clone());
            let Some(host) = host else {
                continue;
            };
            last_host = Some(host.clone());
            let fs = native_platform::capture(&host).fullscreen;
            sync_fullscreen_from_sample(&app, fs);
        }
    });
}

// Constructed once in setup. Native menu calls may block on the main thread,
// so keep the immutable handles in Tauri state without an application lock.
struct TrayUi {
    tray: TrayIcon<Wry>,
    skins: Vec<(String, CheckMenuItem<Wry>)>,
    scales: Vec<(f64, CheckMenuItem<Wry>)>,
    keyboard: CheckMenuItem<Wry>,
    privacy: CheckMenuItem<Wry>,
    hide_fullscreen: CheckMenuItem<Wry>,
    sfx: CheckMenuItem<Wry>,
    peek: CheckMenuItem<Wry>,
    lock: CheckMenuItem<Wry>,
    ai_enabled: CheckMenuItem<Wry>,
    ai_menu: Submenu<Wry>,
    ai_items: Vec<(String, MenuItem<Wry>)>,
    size_menu: Submenu<Wry>,
    permission: Option<MenuItem<Wry>>,
    autostart: CheckMenuItem<Wry>,
    update_item: MenuItem<Wry>,
}

fn recommended_scale_for_monitor(w: f64, h: f64) -> f64 {
    let raw = ((h * 0.20 / hit::BASE_H).min(w * 0.14 / hit::BASE_W)).clamp(0.35, 0.50);
    const STEPS: [f64; 4] = [0.35, 0.40, 0.45, 0.50];
    let mut best = 0.45;
    let mut best_diff = f64::MAX;
    for s in STEPS {
        let d = (s - raw).abs();
        if d < best_diff {
            best_diff = d;
            best = s;
        }
    }
    best
}

fn ui_scale_pref_path() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "windows")]
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(std::path::PathBuf::from)?;
    #[cfg(not(target_os = "windows"))]
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(std::path::PathBuf::from)?;
    Some(home.join(".vibepaw").join("ui-scale.json"))
}

fn load_saved_ui_scale() -> Option<f64> {
    let path = ui_scale_pref_path()?;
    let raw = safe_fs::read_to_string_no_symlink(&path, 4096).ok()??;
    let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let scale = v.get("scale").and_then(|s| s.as_f64())?;
    if scale.is_finite() {
        Some(scale.clamp(hit::MIN_SCALE, hit::MAX_SCALE))
    } else {
        None
    }
}

fn save_ui_scale(scale: f64) {
    if !scale.is_finite() {
        return;
    }
    let Some(path) = ui_scale_pref_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        if safe_fs::ensure_secure_dir(parent).is_err() {
            return;
        }
    }
    let clamped = scale.clamp(hit::MIN_SCALE, hit::MAX_SCALE);
    let payload = serde_json::json!({ "scale": (clamped * 100.0).round() / 100.0 });
    if let Ok(bytes) = serde_json::to_vec(&payload) {
        let _ = safe_fs::write_atomic_0600(&path, &bytes);
    }
}

/// 彻底退出：先走正常流程，兜底强制结束进程
pub(crate) fn hard_quit(app: &tauri::AppHandle) {
    app.exit(0);
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_millis(700));
        std::process::exit(0);
    });
}

fn handle_single_instance_request(app: &tauri::AppHandle, args: Vec<String>) {
    let app = app.clone();
    let callback_app = app.clone();
    let _ = app.run_on_main_thread(move || {
        if args.iter().any(|arg| arg == "--quit") {
            hard_quit(&callback_app);
            return;
        }
        // 重复的开机自启项静默忽略，不抢前台焦点也不打扰用户
        if autostart::is_autostart_launch(&args) {
            return;
        }
        if MAIN_HIDDEN_BY_FULLSCREEN.load(Ordering::Acquire) {
            apply_main_fullscreen_hidden(&callback_app, false);
        }
        if let Some(win) = callback_app.get_webview_window("main") {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
            companion::raise_pet_siblings_on_main(&callback_app);
        }
        if args.iter().any(|arg| arg == "--updated") {
            // A second launch from an installer is a handoff, not a second UI.
            // Re-open the updater surface so the user can see the post-install
            // state even when the installer did not preserve the old window.
            updater::open_updater_window_detached(callback_app.clone(), false);
        }
        let _ = callback_app.emit_to("main", "single-instance", &args);
    });
}

#[cfg(debug_assertions)]
fn debug_shot_base() -> Option<std::path::PathBuf> {
    std::env::var_os("VIBEPAW_SHOT")
        .or_else(|| std::env::var_os("KEYPET_SHOT"))
        .filter(|p| !p.is_empty())
        .map(std::path::PathBuf::from)
}

#[cfg(debug_assertions)]
#[tauri::command]
fn debug_shot_enabled() -> bool {
    debug_shot_base().is_some()
}

#[cfg(debug_assertions)]
#[tauri::command]
fn save_frame(app: tauri::AppHandle, data: String, index: u8) -> Result<(), String> {
    let base = debug_shot_base().ok_or("debug capture disabled")?;
    let base = if base.is_absolute() {
        base
    } else {
        app.path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join(base)
    };
    write_debug_frame(&base, &data, index)
}

#[cfg(debug_assertions)]
fn write_debug_frame(base: &std::path::Path, data: &str, index: u8) -> Result<(), String> {
    if index > 3 || data.len() > 16 * 1024 * 1024 || !data.starts_with("data:image/png;base64,") {
        return Err("invalid debug frame".into());
    }
    let stem = base
        .file_stem()
        .and_then(|name| name.to_str())
        .ok_or("invalid capture path")?;
    let file = base.with_file_name(format!("{stem}-{index}.png"));
    let bytes = decode_png_data_url(data)?;
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("invalid PNG".into());
    }
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(file, bytes).map_err(|e| e.to_string())
}

fn sanitize_card_filename(raw: &str) -> String {
    let clean: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        .collect();
    let trimmed = clean.trim_start_matches('.');
    let stem = if trimmed.is_empty() {
        "VibePaw-Report.png".to_string()
    } else if trimmed.to_ascii_lowercase().ends_with(".png") {
        trimmed.to_string()
    } else {
        format!("{trimmed}.png")
    };
    stem
}

#[derive(Clone, serde::Serialize)]
pub struct VibeCardPayload {
    pub revision: u64,
    pub data_url: String,
    pub filename: String,
    pub date: String,
    pub summary: String,
    pub caption: String,
    pub poster_theme: String,
    pub angle_label: String,
    pub temp_path: String,
    pub saved_path: Option<String>,
}

#[derive(Default)]
pub struct PendingVibeCard(Mutex<Option<VibeCardPayload>>);

static VIBE_CARD_REVISION: AtomicU64 = AtomicU64::new(0);

fn write_vibe_card_temp_png(
    app_dir: &std::path::Path,
    bytes: &[u8],
    revision: u64,
) -> Result<std::path::PathBuf, String> {
    let _ = std::fs::create_dir_all(app_dir);
    let primary = app_dir.join("vibe-card-latest.png");
    let staged = app_dir.join(format!("vibe-card-latest-{revision}.png"));
    std::fs::write(&staged, bytes).map_err(|e| e.to_string())?;
    // 清理上一次因文件短暂占用遗留的临时图，保持 app_data 目录整洁
    if let Ok(entries) = std::fs::read_dir(app_dir) {
        let keep_name = staged.file_name().map(|s| s.to_os_string());
        for entry in entries.flatten() {
            let name = entry.file_name();
            if Some(&name) == keep_name.as_ref() {
                continue;
            }
            if let Some(s) = name.to_str() {
                if s.starts_with("vibe-card-latest-") && s.ends_with(".png") {
                    let _ = std::fs::remove_file(entry.path());
                }
            }
        }
    }
    if std::fs::rename(&staged, &primary).is_ok() {
        Ok(primary)
    } else {
        // Windows 剪贴板脚本或资源管理器短暂持有主文件锁时，直接使用本轮唯一文件而不报错
        Ok(staged)
    }
}

fn decode_png_data_url(data: &str) -> Result<Vec<u8>, String> {
    use base64::Engine;
    let b64 = data.split(',').nth(1).ok_or("bad data url")?;
    base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| e.to_string())
}

fn copy_png_to_clipboard(path: &std::path::Path) -> Result<(), String> {
    if !path.exists() {
        return Err("战报图片暂不存在".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let status = std::process::Command::new("osascript")
            .arg("-e")
            .arg("on run argv")
            .arg("-e")
            .arg("set p to item 1 of argv")
            .arg("-e")
            .arg("set the clipboard to (read (POSIX file p) as «class PNGf»)")
            .arg("-e")
            .arg("end run")
            .arg(path)
            .status()
            .map_err(|e| format!("复制图片失败: {e}"))?;
        if !status.success() {
            return Err("系统剪贴板写入图片失败".to_string());
        }
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let status = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-STA",
                "-Command",
                "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $img=[System.Drawing.Image]::FromFile($env:VIBEPAW_CLIP_PATH); [System.Windows.Forms.Clipboard]::SetImage($img); $img.Dispose()",
            ])
            .env("VIBEPAW_CLIP_PATH", path)
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| format!("复制图片失败: {e}"))?;
        if !status.success() {
            return Err("Windows 剪贴板写入图片失败".to_string());
        }
        return Ok(());
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        Err("当前平台暂不支持自动复制图片".to_string())
    }
}

#[tauri::command]
async fn open_vibe_card_window(
    app: tauri::AppHandle,
    pending: tauri::State<'_, PendingVibeCard>,
    data: String,
    filename: String,
    date: String,
    summary: String,
    caption: Option<String>,
    poster_theme: Option<String>,
    angle_label: Option<String>,
    live_refresh: Option<bool>,
) -> Result<u64, String> {
    let bytes = decode_png_data_url(&data)?;
    let app_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let revision = VIBE_CARD_REVISION.fetch_add(1, Ordering::SeqCst) + 1;
    let temp_path = write_vibe_card_temp_png(&app_dir, &bytes, revision)?;

    let theme = match poster_theme.as_deref() {
        Some("light") => "light".to_string(),
        _ => "dark".to_string(),
    };
    let payload = VibeCardPayload {
        revision,
        data_url: data,
        filename: sanitize_card_filename(&filename),
        date,
        summary,
        caption: caption.unwrap_or_default(),
        poster_theme: theme,
        angle_label: angle_label.unwrap_or_default(),
        temp_path: temp_path.to_string_lossy().to_string(),
        saved_path: None,
    };

    if let Ok(mut guard) = pending.0.lock() {
        *guard = Some(payload.clone());
    }

    let is_live = live_refresh.unwrap_or(false);
    snow::on_main(&app, move |app| {
        show_vibe_card_window(app, payload, is_live)
    })
    .await??;
    Ok(revision)
}

fn show_vibe_card_window(
    app: &tauri::AppHandle,
    payload: VibeCardPayload,
    live_refresh: bool,
) -> Result<(), String> {
    let notice = serde_json::json!({ "revision": payload.revision });
    if let Some(win) = app.get_webview_window("vibe-card") {
        let visible = win.is_visible().unwrap_or(false);
        // 窗内实时切换海报风格/换句换算/刷新时，不重设 DWM 边框、不居中、不重排 Z 序，
        // 彻底避免 Windows 端窗体被设置中心反盖或闪退失焦；改为轻量化定向通知拉取最新快照。
        if live_refresh && visible {
            let _ = app.emit_to("vibe-card", "vibe-card-updated", &notice);
            return Ok(());
        }

        let _ = win.unminimize();
        snow::prepare_sibling(app, &win);
        #[cfg(target_os = "macos")]
        apply_window_fullscreen_policy_on_main(&win, hide_on_fullscreen_enabled());
        companion::raise_pet_siblings_on_main(app);
        #[cfg(target_os = "windows")]
        if let Ok(raw) = snow::native_handle(&win) {
            let _ = native_platform::raise_sibling(raw);
        }
        let _ = win.show();
        if !visible {
            let _ = win.center();
        }
        let _ = win.set_focus();
        let _ = app.emit_to("vibe-card", "vibe-card-updated", &notice);
        return Ok(());
    }

    let win = WebviewWindowBuilder::new(
        app,
        "vibe-card",
        WebviewUrl::App("vibe-card-win.html".into()),
    )
    .title("VibePaw · 今日 Vibe Coding 战报")
    .inner_size(800.0, 624.0)
    .resizable(false)
    .minimizable(false)
    .maximizable(false)
    .skip_taskbar(false)
    .decorations(true)
    .center()
    .always_on_top(true)
    .visible(false)
    .build()
    .map_err(|e| format!("无法打开战报预览窗口: {e}"))?;
    snow::prepare_sibling(app, &win);
    #[cfg(target_os = "macos")]
    apply_window_fullscreen_policy_on_main(&win, hide_on_fullscreen_enabled());
    let _ = win.show();
    #[cfg(target_os = "windows")]
    if let Ok(raw) = snow::native_handle(&win) {
        let _ = native_platform::raise_sibling(raw);
    }
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
fn get_vibe_card_payload(pending: tauri::State<'_, PendingVibeCard>) -> Option<VibeCardPayload> {
    pending.0.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
fn copy_vibe_card_image(pending: tauri::State<'_, PendingVibeCard>) -> Result<(), String> {
    let path = pending
        .0
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|p| std::path::PathBuf::from(&p.temp_path)))
        .ok_or_else(|| "暂无战报可复制".to_string())?;
    copy_png_to_clipboard(&path)
}

#[tauri::command]
fn share_vibe_card(
    pending: tauri::State<'_, PendingVibeCard>,
    target: String,
) -> Result<String, String> {
    let path = pending
        .0
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|p| std::path::PathBuf::from(&p.temp_path)))
        .ok_or_else(|| "暂无战报可分享".to_string())?;
    copy_png_to_clipboard(&path)?;

    #[cfg(target_os = "macos")]
    {
        match target.as_str() {
            "wechat" => {
                let launched = ["WeChat", "微信"].iter().any(|name| {
                    std::process::Command::new("open")
                        .args(["-a", name])
                        .status()
                        .map(|s| s.success())
                        .unwrap_or(false)
                });
                return Ok(if launched {
                    "已复制高清战报并唤起微信，按 ⌘V 直接发送到群聊或朋友圈！".to_string()
                } else {
                    "已复制高清战报图片到剪贴板（按 ⌘V 可直接粘贴到微信）".to_string()
                });
            }
            "qq" => {
                let launched = std::process::Command::new("open")
                    .args(["-a", "QQ"])
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);
                return Ok(if launched {
                    "已复制高清战报并唤起 QQ，按 ⌘V 直接发送给好友/群聊！".to_string()
                } else {
                    "已复制高清战报图片到剪贴板（按 ⌘V 可直接粘贴到 QQ）".to_string()
                });
            }
            _ => {}
        }
    }
    #[cfg(target_os = "windows")]
    {
        let label = if target == "qq" { "QQ" } else { "微信" };
        return Ok(format!(
            "已复制高清战报到剪贴板，切到 {label} 按 Ctrl+V 直接发送！"
        ));
    }
    #[cfg(not(target_os = "windows"))]
    Ok("已复制高清战报图片到剪贴板".to_string())
}

#[tauri::command]
fn save_and_reveal_vibe_card(
    app: tauri::AppHandle,
    pending: tauri::State<'_, PendingVibeCard>,
) -> Result<String, String> {
    let (temp_path, filename) = pending
        .0
        .lock()
        .ok()
        .and_then(|g| {
            g.as_ref()
                .map(|p| (p.temp_path.clone(), p.filename.clone()))
        })
        .ok_or_else(|| "暂无战报可保存".to_string())?;
    let bytes = std::fs::read(&temp_path).map_err(|e| format!("读取战报缓存失败: {e}"))?;
    let base_dir = app
        .path()
        .desktop_dir()
        .or_else(|_| app.path().download_dir())
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;
    let _ = std::fs::create_dir_all(&base_dir);
    let out_path = base_dir.join(sanitize_card_filename(&filename));
    std::fs::write(&out_path, bytes).map_err(|e| e.to_string())?;
    let out_str = out_path.to_string_lossy().to_string();
    if let Ok(mut guard) = pending.0.lock() {
        if let Some(ref mut p) = *guard {
            p.saved_path = Some(out_str.clone());
        }
    }
    let _ = reveal_path(out_str.clone());
    Ok(out_str)
}

#[tauri::command]
fn request_vibe_card_refresh(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    poster_theme: Option<String>,
    next_angle: Option<bool>,
) {
    let live = window.label() == "vibe-card";
    let cmd = format_vibe_card_refresh_command(live, poster_theme.as_deref(), next_angle.unwrap_or(false));
    emit_pet_command(&app, cmd);
}

fn format_vibe_card_refresh_command(
    live: bool,
    poster_theme: Option<&str>,
    next_angle: bool,
) -> String {
    let base = match (live, poster_theme) {
        (true, Some("light")) => "action:vibe-card:live:light",
        (true, Some("dark")) => "action:vibe-card:live:dark",
        (true, _) => "action:vibe-card:live",
        (false, Some("light")) => "action:vibe-card:light",
        (false, Some("dark")) => "action:vibe-card:dark",
        (false, _) => "action:vibe-card",
    };
    if next_angle {
        format!("{base}:next")
    } else {
        base.to_string()
    }
}

#[tauri::command]
fn save_vibe_card(app: tauri::AppHandle, data: String, filename: String) -> Result<String, String> {
    use base64::Engine;
    let b64 = data.split(',').nth(1).ok_or("bad data url")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| e.to_string())?;
    let base_dir = app
        .path()
        .desktop_dir()
        .or_else(|_| app.path().download_dir())
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;
    let _ = std::fs::create_dir_all(&base_dir);
    let out_path = base_dir.join(sanitize_card_filename(&filename));
    std::fs::write(&out_path, bytes).map_err(|e| e.to_string())?;
    Ok(out_path.to_string_lossy().to_string())
}

#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    let p = std::path::PathBuf::from(&path);
    if !p.exists() {
        return Err("file not found".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(&p)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", p.display()))
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn set_lock(app: tauri::AppHandle, locked: bool) {
    hit::set_locked(locked);
    hit::set_ignore(&app, locked);
}

#[tauri::command]
fn set_menu_open(app: tauri::AppHandle, open: bool) {
    hit::set_menu_open(&app, open);
}

const MENU_WIN_W: f64 = 276.0;
const MENU_WIN_H: f64 = 450.0;
const MENU_WIN_MIN_H: f64 = 320.0;
const MENU_WIN_MAX_H: f64 = 740.0;
const PERM_WIN_W: f64 = 372.0;
const PERM_WIN_H: f64 = 328.0;
const PET_MENU_FOCUS_GRACE_MS: u64 = 450;
static PET_MENU_STATE: LazyLock<Mutex<serde_json::Value>> =
    LazyLock::new(|| Mutex::new(serde_json::json!({})));
static PET_MENU_OPENED_AT: AtomicU64 = AtomicU64::new(0);
static PET_MENU_BUILDING: AtomicBool = AtomicBool::new(false);
// Keep quick reopen instant, then retire a clean, idle menu. A hide, a fresh
// open or a destroy invalidates every older asynchronous retirement request.
static PET_MENU_EPOCH: AtomicU64 = AtomicU64::new(0);
static PET_MENU_RETIRING: AtomicBool = AtomicBool::new(false);
const PET_MENU_WARM_SECS: u64 = 10;

static PET_FAN_STATE: LazyLock<Mutex<serde_json::Value>> =
    LazyLock::new(|| Mutex::new(serde_json::json!({})));
static PET_FAN_OPENED_AT: AtomicU64 = AtomicU64::new(0);
static PET_FAN_BUILDING: AtomicBool = AtomicBool::new(false);
static PET_FAN_EPOCH: AtomicU64 = AtomicU64::new(0);
const PET_FAN_WARM_SECS: u64 = 15;

const SETTINGS_CENTER_W: f64 = 960.0;
const SETTINGS_CENTER_H: f64 = 650.0;
const SETTINGS_CENTER_MIN_W: f64 = 780.0;
const SETTINGS_CENTER_MIN_H: f64 = 520.0;
static SETTINGS_CENTER_STATE: LazyLock<Mutex<serde_json::Value>> =
    LazyLock::new(|| Mutex::new(serde_json::json!({})));
static SETTINGS_CENTER_BUILDING: AtomicBool = AtomicBool::new(false);
static SETTINGS_CENTER_VISIBLE: AtomicBool = AtomicBool::new(false);
static SETTINGS_CENTER_READY: AtomicBool = AtomicBool::new(false);
static SETTINGS_CENTER_EPOCH: AtomicU64 = AtomicU64::new(0);
const SETTINGS_CENTER_WARM_SECS: u64 = 20;
const SETTINGS_CENTER_REVEAL_FAILSAFE_MS: u64 = 650;

/// Windows WebView2 轻量化启动参数：
/// - 在不降低任何画质、硬件加速、WebGL/Canvas2D 能力与功能的前提下，
///   将同源 `tauri.localhost` 窗口共享到最多 2 个渲染进程，关闭用不到的浏览器后台子系统并限制缓存上限，
///   显著压低多透明覆层场景下的整体内存占用（通常可降 200~350MB）。
pub fn build_windows_webview2_args(existing: Option<&str>) -> String {
    const EXTRA_FLAGS: &[&str] = &[
        "--renderer-process-limit=2",
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate,OptimizationHints,MediaRouter,BackForwardCache,AutofillServerCommunication,SpellCheck,InterestFeedContentSuggestions",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-default-apps",
        "--disable-domain-reliability",
        "--disable-extensions",
        "--disable-sync",
        "--disable-breakpad",
        "--disable-speech-api",
        "--disable-print-preview",
        "--no-first-run",
        "--disk-cache-size=10485760",
        "--media-cache-size=10485760",
    ];
    let base = existing.unwrap_or("").trim();
    let mut parts: Vec<&str> = if base.is_empty() {
        Vec::new()
    } else {
        base.split_whitespace().collect()
    };
    for &flag in EXTRA_FLAGS {
        let key = flag.split('=').next().unwrap_or(flag);
        let already_set = parts
            .iter()
            .any(|tok| *tok == flag || tok.split('=').next() == Some(key));
        if !already_set {
            parts.push(flag);
        }
    }
    parts.join(" ")
}

#[cfg(target_os = "windows")]
pub fn configure_windows_webview2_env() {
    let existing = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").ok();
    let merged = build_windows_webview2_args(existing.as_deref());
    // 启动主线程单线程初始化阶段写入（早于任何 WebView2 环境创建）
    std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", merged);
}

/// High-P1 安全边界：所有发往 `main` 窗口的指令（托盘 / 菜单 / 本地桥 / Agent 桥）一律先入
/// Rust 侧受 `Mutex` 保护的有界一次性待取队列，事件广播只携带纯唤醒信号（零 payload、零秘密）。
const MAX_PENDING_ACTIONS: usize = 64;
static PENDING_MAIN_ACTIONS: LazyLock<Mutex<std::collections::VecDeque<serde_json::Value>>> =
    LazyLock::new(|| Mutex::new(std::collections::VecDeque::new()));
static PENDING_PET_MCP_ACTIONS: LazyLock<Mutex<std::collections::VecDeque<serde_json::Value>>> =
    LazyLock::new(|| Mutex::new(std::collections::VecDeque::new()));

struct BoolResetGuard(&'static AtomicBool);
impl Drop for BoolResetGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn now_epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn should_close_menu_on_blur(opened_at_ms: u64, now_ms: u64) -> bool {
    now_ms.saturating_sub(opened_at_ms) >= PET_MENU_FOCUS_GRACE_MS
}

#[allow(clippy::too_many_arguments)]
fn compute_side_pos_physical(
    area_x: f64,
    area_y: f64,
    area_w: f64,
    area_h: f64,
    pet_x: f64,
    pet_y: f64,
    pet_w: f64,
    pet_h: f64,
    win_w_phys: f64,
    win_h_phys: f64,
    gap_phys: f64,
    bottom_offset_phys: f64,
    scale: f64,
) -> (i32, i32) {
    let left_x = pet_x - win_w_phys - gap_phys;
    let right_x = pet_x + pet_w + gap_phys;
    let raw_x = if left_x >= area_x { left_x } else { right_x };
    let x = raw_x.clamp(area_x, (area_x + area_w - win_w_phys).max(area_x));

    let pad_y = 4.0 * scale.max(1.0);
    let raw_y = pet_y + pet_h - win_h_phys + bottom_offset_phys;
    let y = raw_y.clamp(
        area_y + pad_y,
        (area_y + area_h - win_h_phys).max(area_y + pad_y),
    );
    (x.round() as i32, y.round() as i32)
}

pub(crate) struct SideWindowPos {
    pub(crate) phys_x: i32,
    pub(crate) phys_y: i32,
    pub(crate) logical_x: f64,
    pub(crate) logical_y: f64,
}

pub(crate) fn compute_side_window_pos(
    app: &tauri::AppHandle,
    win_w: f64,
    win_h: f64,
    gap: f64,
    bottom_offset: f64,
) -> Option<SideWindowPos> {
    let main_win = app.get_webview_window("main")?;
    let scale = main_win.scale_factor().ok()?.max(1.0);
    let pos = main_win.outer_position().ok()?;
    let size = main_win.outer_size().ok()?;
    let mon = main_win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| main_win.primary_monitor().ok().flatten())?;
    let area = mon.work_area();
    let (phys_x, phys_y) = compute_side_pos_physical(
        area.position.x as f64,
        area.position.y as f64,
        area.size.width as f64,
        area.size.height as f64,
        pos.x as f64,
        pos.y as f64,
        size.width as f64,
        size.height as f64,
        win_w * scale,
        win_h * scale,
        gap * scale,
        bottom_offset * scale,
        scale,
    );
    Some(SideWindowPos {
        phys_x,
        phys_y,
        logical_x: phys_x as f64 / scale,
        logical_y: phys_y as f64 / scale,
    })
}

fn compute_pet_menu_pos(app: &tauri::AppHandle, win_w: f64, win_h: f64) -> Option<SideWindowPos> {
    compute_side_window_pos(app, win_w, win_h, -8.0, 16.0)
}

#[tauri::command]
async fn open_permission_guide(
    app: tauri::AppHandle,
    interactive: Option<bool>,
) -> Result<(), String> {
    if interactive.unwrap_or(false) {
        autostart::release_silent_boot_suppression();
    } else if autostart::is_silent_boot_suppressed() {
        return Ok(());
    }
    snow::on_main(&app, show_permission_guide).await?
}

fn show_permission_guide(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("perm-guide") {
        let _ = win.set_size(tauri::LogicalSize::new(PERM_WIN_W, PERM_WIN_H));
        if let Some(p) = compute_side_window_pos(app, PERM_WIN_W, PERM_WIN_H, 12.0, -8.0) {
            let _ = win.set_position(tauri::PhysicalPosition::new(p.phys_x, p.phys_y));
        }
        snow::prepare_sibling(app, &win);
        apply_window_fullscreen_policy_on_main(&win, hide_on_fullscreen_enabled());
        companion::raise_pet_siblings_on_main(app);
        let _ = win.show();
        let _ = win.emit(
            "perm-guide-visibility",
            serde_json::json!({ "visible": true }),
        );
        let _ = app.emit_to(
            "main",
            "perm-guide-visibility",
            serde_json::json!({ "visible": true }),
        );
        return Ok(());
    }

    let pos = compute_side_window_pos(app, PERM_WIN_W, PERM_WIN_H, 12.0, -8.0);
    let mut builder =
        WebviewWindowBuilder::new(app, "perm-guide", WebviewUrl::App("perm-guide.html".into()))
            .title("VibePaw · 权限引导")
            .inner_size(PERM_WIN_W, PERM_WIN_H)
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .minimizable(false)
            .maximizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .focused(false)
            .visible(false);

    if let Some(ref p) = pos {
        builder = builder.position(p.logical_x, p.logical_y);
    }

    let win = builder
        .build()
        .map_err(|e| format!("无法打开权限引导卡片: {e}"))?;
    if let Some(p) = pos {
        let _ = win.set_position(tauri::PhysicalPosition::new(p.phys_x, p.phys_y));
    }
    snow::prepare_sibling(app, &win);
    let _ = win.show();
    let _ = win.emit(
        "perm-guide-visibility",
        serde_json::json!({ "visible": true }),
    );
    let _ = app.emit_to(
        "main",
        "perm-guide-visibility",
        serde_json::json!({ "visible": true }),
    );
    Ok(())
}

#[tauri::command]
fn close_permission_guide(app: tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("perm-guide") {
        let _ = win.emit(
            "perm-guide-visibility",
            serde_json::json!({ "visible": false }),
        );
        let _ = win.hide();
    }
    let _ = app.emit_to(
        "main",
        "perm-guide-visibility",
        serde_json::json!({ "visible": false }),
    );
}

#[tauri::command]
async fn open_pet_menu(app: tauri::AppHandle, state: serde_json::Value) -> Result<(), String> {
    // destroy() posts an event on Wry. Don't let a reopen reuse its doomed
    // handle in the gap before WindowEvent::Destroyed.
    let mut state = state;
    let started = std::time::Instant::now();
    loop {
        match snow::on_main(&app, move |app| {
            if PET_MENU_RETIRING.load(Ordering::SeqCst) {
                if app.get_webview_window("pet-menu").is_some() {
                    return Err(state);
                }
                PET_MENU_RETIRING.store(false, Ordering::SeqCst);
            }
            PET_MENU_EPOCH.fetch_add(1, Ordering::SeqCst);
            Ok(open_pet_menu_on_main(app, state))
        })
        .await?
        {
            Ok(result) => return result,
            Err(pending) => state = pending,
        }
        if started.elapsed() >= std::time::Duration::from_secs(2) {
            return Err("timed out waiting for previous pet menu to close".to_string());
        }
        tokio::time::sleep(std::time::Duration::from_millis(16)).await;
    }
}

fn open_pet_menu_on_main(app: &tauri::AppHandle, state: serde_json::Value) -> Result<(), String> {
    if let Some(perm_win) = app.get_webview_window("perm-guide") {
        let _ = perm_win.emit(
            "perm-guide-visibility",
            serde_json::json!({ "visible": false }),
        );
        let _ = perm_win.hide();
        let _ = app.emit_to(
            "main",
            "perm-guide-visibility",
            serde_json::json!({ "visible": false }),
        );
    }
    if let Ok(mut g) = PET_MENU_STATE.lock() {
        *g = state.clone();
    }
    if let Some(win) = app.get_webview_window("pet-menu") {
        PET_MENU_OPENED_AT.store(now_epoch_ms(), Ordering::SeqCst);
        let _ = win.unminimize();
        let _ = win.set_size(tauri::LogicalSize::new(MENU_WIN_W, MENU_WIN_H));
        if let Some(p) = compute_pet_menu_pos(app, MENU_WIN_W, MENU_WIN_H) {
            let _ = win.set_position(tauri::PhysicalPosition::new(p.phys_x, p.phys_y));
        }
        let _ = win.emit("pet-menu-state", &state);
        let _ = win.emit("pet-menu-opened", true);
        snow::prepare_sibling(app, &win);
        apply_window_fullscreen_policy_on_main(&win, hide_on_fullscreen_enabled());
        companion::raise_pet_siblings_on_main(app);
        let _ = win.show();
        let _ = win.set_focus();
        PET_MENU_OPENED_AT.store(now_epoch_ms(), Ordering::SeqCst);
        return Ok(());
    }

    if PET_MENU_BUILDING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(());
    }
    let _build_guard = BoolResetGuard(&PET_MENU_BUILDING);
    PET_MENU_OPENED_AT.store(now_epoch_ms(), Ordering::SeqCst);

    let pos = compute_pet_menu_pos(app, MENU_WIN_W, MENU_WIN_H);
    let mut builder =
        WebviewWindowBuilder::new(app, "pet-menu", WebviewUrl::App("pet-menu.html".into()))
            .title("VibePaw · 控制中心")
            .inner_size(MENU_WIN_W, MENU_WIN_H)
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .minimizable(false)
            .maximizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .focused(false)
            .visible(false);

    if let Some(ref p) = pos {
        builder = builder.position(p.logical_x, p.logical_y);
    }

    let win = builder
        .build()
        .map_err(|e| format!("无法打开控制中心菜单: {e}"))?;
    if let Some(p) = pos {
        let _ = win.set_position(tauri::PhysicalPosition::new(p.phys_x, p.phys_y));
    }
    let win_clone = win.clone();
    let app_clone = app.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            PET_MENU_EPOCH.fetch_add(1, Ordering::SeqCst);
            PET_MENU_RETIRING.store(false, Ordering::SeqCst);
        } else if let WindowEvent::Focused(false) = event {
            // Windows WebView2 刚创建或右键释放瞬间可能触发短暂失焦事件；宽限期内忽略避免菜单闪退
            let opened_at = PET_MENU_OPENED_AT.load(Ordering::SeqCst);
            if !should_close_menu_on_blur(opened_at, now_epoch_ms()) {
                return;
            }
            hide_pet_menu(&app_clone, &win_clone);
            let _ = app_clone.emit_to("main", "pet-menu-closed", true);
        }
    });
    PET_MENU_OPENED_AT.store(now_epoch_ms(), Ordering::SeqCst);
    snow::prepare_sibling(app, &win);
    apply_window_fullscreen_policy_on_main(&win, hide_on_fullscreen_enabled());
    companion::raise_pet_siblings_on_main(app);
    let _ = win.show();
    let _ = win.set_focus();
    PET_MENU_OPENED_AT.store(now_epoch_ms(), Ordering::SeqCst);
    Ok(())
}

fn hide_pet_menu(app: &tauri::AppHandle, win: &tauri::WebviewWindow) {
    if win.hide().is_err() || PET_MENU_RETIRING.load(Ordering::SeqCst) {
        return;
    }
    let epoch = PET_MENU_EPOCH.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(PET_MENU_WARM_SECS)).await;
        if PET_MENU_EPOCH.load(Ordering::SeqCst) == epoch {
            // Only the menu knows about unsent text and pending writes.
            let _ = app.emit_to("pet-menu", "pet-menu-check-idle", epoch);
        }
    });
}

fn can_retire_menu(epoch: u64, current: u64, hidden: bool, retiring: bool) -> bool {
    epoch != 0 && epoch == current && hidden && !retiring
}

#[tauri::command]
async fn retire_pet_menu(window: tauri::WebviewWindow, epoch: u64) -> Result<(), String> {
    if window.label() != "pet-menu" {
        return Err("only the pet menu can retire itself".to_owned());
    }
    snow::on_main(window.app_handle(), move |app| {
        let Some(win) = app.get_webview_window("pet-menu") else {
            return Ok(());
        };
        if can_retire_menu(
            epoch,
            PET_MENU_EPOCH.load(Ordering::SeqCst),
            matches!(win.is_visible(), Ok(false)),
            PET_MENU_RETIRING.load(Ordering::SeqCst),
        ) {
            PET_MENU_RETIRING.store(true, Ordering::SeqCst);
            if let Err(err) = win.destroy() {
                PET_MENU_RETIRING.store(false, Ordering::SeqCst);
                return Err(err.to_string());
            }
        }
        Ok(())
    })
    .await?
}

#[tauri::command]
fn close_pet_menu(app: tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("pet-menu") {
        hide_pet_menu(&app, &win);
    }
    let _ = app.emit_to("main", "pet-menu-closed", true);
}

#[tauri::command]
fn sync_pet_menu_state(app: tauri::AppHandle, state: serde_json::Value) {
    if let Ok(mut g) = PET_MENU_STATE.lock() {
        *g = state.clone();
    }
    if let Some(win) = app.get_webview_window("pet-menu") {
        if win.is_visible().unwrap_or(false) {
            let _ = win.emit("pet-menu-state", &state);
        }
    }
}

#[tauri::command]
fn get_pet_menu_state() -> serde_json::Value {
    PET_MENU_STATE
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| serde_json::json!({}))
}

#[tauri::command]
async fn open_pet_fan(app: tauri::AppHandle, state: serde_json::Value) -> Result<(), String> {
    snow::on_main(&app, move |app| open_pet_fan_on_main(app, state)).await?
}

fn open_pet_fan_on_main(
    app: &tauri::AppHandle,
    mut state: serde_json::Value,
) -> Result<(), String> {
    let main_win = app
        .get_webview_window("main")
        .ok_or_else(|| "missing main window for pet-fan".to_string())?;
    let scale = main_win.scale_factor().unwrap_or(1.0).max(1.0);
    let pos = main_win.outer_position().map_err(|e| e.to_string())?;
    let size = main_win.outer_size().map_err(|e| e.to_string())?;
    let main_lx = pos.x as f64 / scale;
    let main_ly = pos.y as f64 / scale;
    let main_lw = size.width as f64 / scale;
    let main_lh = size.height as f64 / scale;

    let mon = main_win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| main_win.primary_monitor().ok().flatten());
    let (work_x, work_y, work_w, work_h) = if let Some(m) = mon {
        let wa = m.work_area();
        (
            wa.position.x as f64 / scale,
            wa.position.y as f64 / scale,
            wa.size.width as f64 / scale,
            wa.size.height as f64 / scale,
        )
    } else {
        (0.0, 0.0, 1440.0, 900.0)
    };

    let cat_cx_local = state
        .get("catLocalCx")
        .and_then(|v| v.as_f64())
        .filter(|v| v.is_finite())
        .unwrap_or(main_lw * 0.5);
    let cat_cy_local = state
        .get("catLocalCy")
        .and_then(|v| v.as_f64())
        .filter(|v| v.is_finite())
        .unwrap_or(main_lh * 0.68);
    let cat_half_w = state
        .get("catHalfW")
        .and_then(|v| v.as_f64())
        .filter(|v| v.is_finite())
        .unwrap_or(64.0)
        .clamp(42.0, 200.0);
    let cat_half_h = state
        .get("catHalfH")
        .and_then(|v| v.as_f64())
        .filter(|v| v.is_finite())
        .unwrap_or(76.0)
        .clamp(48.0, 220.0);

    let rx = (cat_half_w + 76.0).clamp(134.0, 265.0);
    let ry = (cat_half_h + 52.0).clamp(120.0, 250.0);
    let win_w = ((rx + 78.0) * 2.0).min((work_w - 12.0).max(340.0)).max(390.0);
    let win_h = (ry + cat_half_h + 78.0)
        .min((work_h - 12.0).max(260.0))
        .max(275.0);

    let cat_screen_x = main_lx + cat_cx_local;
    let cat_screen_y = main_ly + cat_cy_local;
    let desired_lx = cat_screen_x - win_w * 0.5;
    let desired_ly = cat_screen_y - ry - 44.0;
    let win_lx = desired_lx.clamp(work_x + 8.0, (work_x + work_w - win_w - 8.0).max(work_x + 8.0));
    let win_ly = desired_ly.clamp(work_y + 8.0, (work_y + work_h - win_h - 8.0).max(work_y + 8.0));
    let phys_x = (win_lx * scale).round() as i32;
    let phys_y = (win_ly * scale).round() as i32;

    if let Some(obj) = state.as_object_mut() {
        obj.insert(
            "fanGeo".to_string(),
            serde_json::json!({
                "winW": win_w,
                "winH": win_h,
                "anchorX": cat_screen_x - win_lx,
                "anchorY": cat_screen_y - win_ly,
                "catHalfW": cat_half_w,
                "catHalfH": cat_half_h,
                "rx": rx,
                "ry": ry,
            }),
        );
    }

    if let Ok(mut g) = PET_FAN_STATE.lock() {
        *g = state.clone();
    }
    PET_FAN_EPOCH.fetch_add(1, Ordering::SeqCst);

    if let Some(win) = app.get_webview_window("pet-fan") {
        PET_FAN_OPENED_AT.store(now_epoch_ms(), Ordering::SeqCst);
        let _ = win.unminimize();
        let _ = win.set_size(tauri::LogicalSize::new(win_w, win_h));
        let _ = win.set_position(tauri::PhysicalPosition::new(phys_x, phys_y));
        let _ = win.emit("pet-fan-state", &state);
        snow::prepare_sibling(app, &win);
        apply_window_fullscreen_policy_on_main(&win, hide_on_fullscreen_enabled());
        companion::raise_pet_siblings_on_main(app);
        let _ = win.show();
        let _ = win.set_focus();
        PET_FAN_OPENED_AT.store(now_epoch_ms(), Ordering::SeqCst);
        return Ok(());
    }

    if PET_FAN_BUILDING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(());
    }
    let _build_guard = BoolResetGuard(&PET_FAN_BUILDING);
    PET_FAN_OPENED_AT.store(now_epoch_ms(), Ordering::SeqCst);

    let win = WebviewWindowBuilder::new(app, "pet-fan", WebviewUrl::App("pet-fan.html".into()))
        .title("VibePaw · 快捷扇形菜单")
        .inner_size(win_w, win_h)
        .position(win_lx, win_ly)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .accept_first_mouse(true)
        .focused(false)
        .visible(false)
        .build()
        .map_err(|e| format!("无法打开扇形快捷菜单: {e}"))?;
    let _ = win.set_position(tauri::PhysicalPosition::new(phys_x, phys_y));

    let win_clone = win.clone();
    let app_clone = app.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::Focused(false) = event {
            let opened_at = PET_FAN_OPENED_AT.load(Ordering::SeqCst);
            if !should_close_menu_on_blur(opened_at, now_epoch_ms()) {
                return;
            }
            let _ = win_clone.hide();
            let _ = app_clone.emit_to("main", "pet-fan-closed", true);
            schedule_pet_fan_retire(&app_clone);
        }
    });

    PET_FAN_OPENED_AT.store(now_epoch_ms(), Ordering::SeqCst);
    snow::prepare_sibling(app, &win);
    apply_window_fullscreen_policy_on_main(&win, hide_on_fullscreen_enabled());
    companion::raise_pet_siblings_on_main(app);
    let _ = win.show();
    let _ = win.set_focus();
    PET_FAN_OPENED_AT.store(now_epoch_ms(), Ordering::SeqCst);
    Ok(())
}

fn schedule_pet_fan_retire(app: &tauri::AppHandle) {
    let epoch = PET_FAN_EPOCH.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(PET_FAN_WARM_SECS));
        if PET_FAN_EPOCH.load(Ordering::SeqCst) != epoch {
            return;
        }
        let h = app_handle.clone();
        let _ = app_handle.run_on_main_thread(move || {
            if PET_FAN_EPOCH.load(Ordering::SeqCst) != epoch {
                return;
            }
            if let Some(win) = h.get_webview_window("pet-fan") {
                if !win.is_visible().unwrap_or(false) {
                    let _ = win.destroy();
                }
            }
        });
    });
}

#[tauri::command]
fn close_pet_fan(app: tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("pet-fan") {
        let _ = win.hide();
    }
    let _ = app.emit_to("main", "pet-fan-closed", true);
    schedule_pet_fan_retire(&app);
}

#[tauri::command]
fn get_pet_fan_state() -> serde_json::Value {
    PET_FAN_STATE
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| serde_json::json!({}))
}

fn schedule_settings_center_retire(app: &tauri::AppHandle) {
    let epoch = SETTINGS_CENTER_EPOCH.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(SETTINGS_CENTER_WARM_SECS));
        if SETTINGS_CENTER_EPOCH.load(Ordering::SeqCst) != epoch {
            return;
        }
        let h = app_handle.clone();
        let _ = app_handle.run_on_main_thread(move || {
            if SETTINGS_CENTER_EPOCH.load(Ordering::SeqCst) != epoch {
                return;
            }
            if !SETTINGS_CENTER_VISIBLE.load(Ordering::SeqCst) {
                if let Some(win) = h.get_webview_window("settings-center") {
                    let _ = win.destroy();
                }
                SETTINGS_CENTER_READY.store(false, Ordering::SeqCst);
            }
        });
    });
}

fn set_settings_center_visible(app: &tauri::AppHandle, visible: bool) {
    SETTINGS_CENTER_VISIBLE.store(visible, Ordering::SeqCst);
    let _ = app.emit_to(
        "main",
        "settings-center-visibility",
        serde_json::json!({ "visible": visible }),
    );
}

#[tauri::command]
async fn open_settings_center(
    app: tauri::AppHandle,
    state: serde_json::Value,
) -> Result<(), String> {
    snow::on_main(&app, move |app| open_settings_center_on_main(app, state)).await?
}

fn schedule_settings_center_reveal_failsafe(app: &tauri::AppHandle, epoch: u64) {
    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(
            SETTINGS_CENTER_REVEAL_FAILSAFE_MS,
        ));
        if SETTINGS_CENTER_EPOCH.load(Ordering::SeqCst) != epoch
            || !SETTINGS_CENTER_VISIBLE.load(Ordering::SeqCst)
            || SETTINGS_CENTER_READY.load(Ordering::SeqCst)
        {
            return;
        }
        let h = app_handle.clone();
        let _ = app_handle.run_on_main_thread(move || {
            if SETTINGS_CENTER_EPOCH.load(Ordering::SeqCst) != epoch
                || !SETTINGS_CENTER_VISIBLE.load(Ordering::SeqCst)
                || SETTINGS_CENTER_READY.load(Ordering::SeqCst)
            {
                return;
            }
            SETTINGS_CENTER_READY.store(true, Ordering::SeqCst);
            if let Some(win) = h.get_webview_window("settings-center") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        });
    });
}

fn open_settings_center_on_main(
    app: &tauri::AppHandle,
    state: serde_json::Value,
) -> Result<(), String> {
    if let Ok(mut g) = SETTINGS_CENTER_STATE.lock() {
        *g = state.clone();
    }
    let epoch = SETTINGS_CENTER_EPOCH
        .fetch_add(1, Ordering::SeqCst)
        .wrapping_add(1);
    if let Some(win) = app.get_webview_window("settings-center") {
        set_settings_center_visible(app, true);
        let _ = win.emit("settings-center-state", &state);
        if SETTINGS_CENTER_READY.load(Ordering::SeqCst) {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        } else {
            schedule_settings_center_reveal_failsafe(app, epoch);
        }
        return Ok(());
    }
    if SETTINGS_CENTER_BUILDING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(());
    }
    let _build_guard = BoolResetGuard(&SETTINGS_CENTER_BUILDING);
    SETTINGS_CENTER_READY.store(false, Ordering::SeqCst);

    let win = WebviewWindowBuilder::new(
        app,
        "settings-center",
        WebviewUrl::App("settings-center.html".into()),
    )
    .title("VibePaw 设置中心")
    .inner_size(SETTINGS_CENTER_W, SETTINGS_CENTER_H)
    .min_inner_size(SETTINGS_CENTER_MIN_W, SETTINGS_CENTER_MIN_H)
    .center()
    .transparent(true)
    .decorations(false)
    .shadow(true)
    .resizable(true)
    .minimizable(true)
    .maximizable(true)
    .accept_first_mouse(true)
    .focused(false)
    .visible(false)
    .build()
    .map_err(|e| format!("无法打开设置中心: {e}"))?;

    let win_clone = win.clone();
    let app_clone = app.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = win_clone.hide();
            set_settings_center_visible(&app_clone, false);
            schedule_settings_center_retire(&app_clone);
        }
    });

    // 等前端首帧壁纸与内容渲染完毕后主动 reveal_settings_center，彻底消除白屏闪烁；
    // 同时挂 650ms 兜底定时器确保极端情况下窗口也必现。
    set_settings_center_visible(app, true);
    schedule_settings_center_reveal_failsafe(app, epoch);
    Ok(())
}

#[tauri::command]
fn reveal_settings_center(app: tauri::AppHandle, window: tauri::WebviewWindow) {
    if window.label() != "settings-center" {
        return;
    }
    SETTINGS_CENTER_READY.store(true, Ordering::SeqCst);
    if !SETTINGS_CENTER_VISIBLE.load(Ordering::SeqCst) {
        return;
    }
    let h = app.clone();
    let _ = app.run_on_main_thread(move || {
        if !SETTINGS_CENTER_VISIBLE.load(Ordering::SeqCst) {
            return;
        }
        if let Some(win) = h.get_webview_window("settings-center") {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        }
    });
}

#[tauri::command]
fn close_settings_center(app: tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("settings-center") {
        let _ = win.hide();
    }
    set_settings_center_visible(&app, false);
    schedule_settings_center_retire(&app);
}

#[tauri::command]
fn sync_settings_center_state(app: tauri::AppHandle, state: serde_json::Value) {
    if let Ok(mut g) = SETTINGS_CENTER_STATE.lock() {
        *g = state.clone();
    }
    if !SETTINGS_CENTER_VISIBLE.load(Ordering::SeqCst) {
        return;
    }
    if let Some(win) = app.get_webview_window("settings-center") {
        let _ = win.emit("settings-center-state", &state);
    }
}

#[tauri::command]
fn get_settings_center_state() -> serde_json::Value {
    SETTINGS_CENTER_STATE
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| serde_json::json!({}))
}

fn clamp_pet_menu_height(requested_h: f64, monitor_work_h_logical: Option<f64>) -> f64 {
    let max_h = match monitor_work_h_logical {
        Some(work_h) if work_h.is_finite() && work_h > 0.0 => {
            (work_h - 20.0).clamp(MENU_WIN_MIN_H, MENU_WIN_MAX_H)
        }
        _ => MENU_WIN_MAX_H,
    };
    requested_h.clamp(MENU_WIN_MIN_H, max_h)
}

fn current_monitor_work_height_logical(app: &tauri::AppHandle) -> Option<f64> {
    let main_win = app.get_webview_window("main")?;
    let scale = main_win.scale_factor().ok()?.max(1.0);
    let mon = main_win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| main_win.primary_monitor().ok().flatten())?;
    Some(mon.work_area().size.height as f64 / scale)
}

#[tauri::command]
fn resize_pet_menu(app: tauri::AppHandle, height: f64) {
    let Some(win) = app.get_webview_window("pet-menu") else {
        return;
    };
    let h = clamp_pet_menu_height(height, current_monitor_work_height_logical(&app));
    if win.is_visible().unwrap_or(false) {
        let min_opened = now_epoch_ms().saturating_sub(PET_MENU_FOCUS_GRACE_MS.saturating_sub(180));
        let cur = PET_MENU_OPENED_AT.load(Ordering::SeqCst);
        if min_opened > cur {
            PET_MENU_OPENED_AT.store(min_opened, Ordering::SeqCst);
        }
    }
    let _ = win.set_size(tauri::LogicalSize::new(MENU_WIN_W, h));
    if let Some(p) = compute_pet_menu_pos(&app, MENU_WIN_W, h) {
        let _ = win.set_position(tauri::PhysicalPosition::new(p.phys_x, p.phys_y));
    }
}

const ALLOWED_PET_MENU_ACTIONS: &[&str] = &[
    "ai",
    "ai-focus",
    "ai-hud-autofade",
    "ai-hud-preview",
    "ai-hud-style",
    "ai-tool-toggle",
    "autostart",
    "autostart-nudge-dismiss",
    "agent-api-copy-prompt",
    "agent-api-rotate",
    "agent-api-toggle",
    "autostart-nudge-enable",
    "both-widgets",
    "close-widgets",
    "cloud-preview",
    "companion-action",
    "companion-config",
    "companion-toggle",
    "cursor-studio",
    "custom-pet",
    "custom-pet-del",
    "custom-pet-edit",
    "encourage-break",
    "encourage-mode",
    "entrance-mode",
    "entrance-preview",
    "fireworks-config",
    "fireworks-launch",
    "fireworks-stop",
    "fps-cap",
    "garden-action",
    "garden-config",
    "garden-toggle",
    "github",
    "hide-fullscreen",
    "import-clip",
    "import-submit",
    "keyboard",
    "keyboard-mode",
    "lock",
    "mcp-copy",
    "obs-copy",
    "open-control-panel",
    "open-settings-center",
    "peek",
    "perm",
    "pet-action",
    "plaza-open",
    "presence-toggle",
    "privacy",
    "quit",
    "quota-widget",
    "quota-widget-desktop",
    "recenter",
    "refresh-token-analytics",
    "reminder-sync",
    "reminder-test",
    "scale-set",
    "sfx",
    "sfx-pack",
    "sfx-preview",
    "size-down",
    "size-reset",
    "size-up",
    "skin",
    "sleep-click-only",
    "snow-action",
    "snow-config",
    "snow-panel",
    "snow-toggle",
    "theme-import",
    "theme-reset",
    "toggle-ai-drawer",
    "toggle-ai-tools",
    "toggle-companion-drawer",
    "toggle-import",
    "toggle-more",
    "toggle-skins",
    "try-input",
    "update",
    "vibe-card",
    "vibe-widget",
    "widget-guide",
    "workshop-import-text",
    "workshop-open",
    "workshop-paste",
];

const ALLOWED_PET_MENU_PAYLOAD_KEYS: &[&str] = &[
    "act", "skin", "aiId", "petId", "mode", "open", "enabled", "text", "fileName",
    "action", "value", "pack", "count", "style", "fps", "config", "reminders", "kind", "tab",
];

fn validate_pet_menu_action_payload(
    caller_label: &str,
    payload: &serde_json::Value,
) -> Result<(), String> {
    if !matches!(caller_label, "pet-menu" | "pet-fan" | "settings-center") {
        return Err(format!(
            "unauthorized pet-menu action caller: {caller_label}"
        ));
    }
    let Some(obj) = payload.as_object() else {
        return Err("pet-menu action payload must be a JSON object".to_string());
    };
    let Some(act) = obj.get("act").and_then(|v| v.as_str()) else {
        return Err("pet-menu action payload missing string 'act'".to_string());
    };
    if !ALLOWED_PET_MENU_ACTIONS.contains(&act) {
        return Err(format!("disallowed pet-menu action: {act}"));
    }
    for key in obj.keys() {
        if !ALLOWED_PET_MENU_PAYLOAD_KEYS.contains(&key.as_str()) {
            return Err(format!("disallowed pet-menu payload field: {key}"));
        }
    }
    Ok(())
}

fn is_allowed_sensitive_window(caller_label: &str) -> bool {
    matches!(caller_label, "main" | "pet-menu")
}

pub(crate) fn require_main_window(caller_label: &str, cmd: &str) -> Result<(), String> {
    if caller_label != "main" {
        return Err(format!("unauthorized {cmd} caller: {caller_label}"));
    }
    Ok(())
}

pub(crate) fn require_sensitive_window(caller_label: &str, cmd: &str) -> Result<(), String> {
    if !is_allowed_sensitive_window(caller_label) {
        return Err(format!("unauthorized {cmd} caller: {caller_label}"));
    }
    Ok(())
}

/// OBS 地址、剪贴板、桥接与隐私命令的调用窗口白名单。
/// `read_clipboard_text` 现有调用方是 `"main"` 与 `"pet-menu"`；其余仅 `"main"`。
/// `"snow-overlay"`、`"snow-panel"` 以及任何未列出的标签一律拒绝。
fn require_sensitive_command(cmd: &str, caller_label: &str) -> Result<(), String> {
    let allowed = match cmd {
        "read_clipboard_text" => matches!(caller_label, "main" | "pet-menu"),
        "get_obs_url" | "get_mcp_config" | "pick_import_file" | "sync_bridge_state"
        | "set_bridge_privacy" => caller_label == "main",
        _ => false,
    };
    if allowed {
        Ok(())
    } else {
        Err(format!("unauthorized {cmd} caller: {caller_label}"))
    }
}

fn push_pending_action(
    queue: &Mutex<std::collections::VecDeque<serde_json::Value>>,
    action: serde_json::Value,
) {
    if let Ok(mut q) = queue.lock() {
        // 有界队列：满 64 条时丢弃最旧条目，防止长时间未消费导致内存无限增长
        if q.len() >= MAX_PENDING_ACTIONS {
            q.pop_front();
        }
        q.push_back(action);
    }
}

fn take_pending_actions_for(
    caller_label: &str,
    cmd: &str,
    queue: &Mutex<std::collections::VecDeque<serde_json::Value>>,
) -> Result<Vec<serde_json::Value>, String> {
    // 非 main 窗口调用一律 Err 且绝不消耗队列；main 一次性取走并清空（不可重放）
    require_main_window(caller_label, cmd)?;
    Ok(queue
        .lock()
        .map(|mut q| q.drain(..).collect())
        .unwrap_or_default())
}

pub(crate) fn emit_pet_command(app: &tauri::AppHandle, command: impl Into<String>) {
    push_pending_action(
        &PENDING_MAIN_ACTIONS,
        serde_json::json!({ "kind": "command", "command": command.into() }),
    );
    let _ = app.emit_to("main", "pet-pending-action", ());
}

pub(crate) fn emit_pet_mcp(app: &tauri::AppHandle, payload: serde_json::Value) {
    push_pending_action(&PENDING_PET_MCP_ACTIONS, payload);
    let _ = app.emit_to("main", "pet-mcp-pending", ());
}

#[tauri::command]
fn take_pending_main_actions(
    window: tauri::WebviewWindow,
) -> Result<Vec<serde_json::Value>, String> {
    take_pending_actions_for(
        window.label(),
        "take_pending_main_actions",
        &PENDING_MAIN_ACTIONS,
    )
}

#[tauri::command]
fn take_pending_pet_mcp_actions(
    window: tauri::WebviewWindow,
) -> Result<Vec<serde_json::Value>, String> {
    take_pending_actions_for(
        window.label(),
        "take_pending_pet_mcp_actions",
        &PENDING_PET_MCP_ACTIONS,
    )
}

pub(crate) fn enqueue_main_menu_action(app: &tauri::AppHandle, mut payload: serde_json::Value) {
    if let Some(obj) = payload.as_object_mut() {
        obj.insert(
            "kind".to_string(),
            serde_json::Value::String("menu_action".to_string()),
        );
    }
    push_pending_action(&PENDING_MAIN_ACTIONS, payload);
    let _ = app.emit_to("main", "pet-pending-action", ());
}

#[tauri::command]
fn dispatch_pet_menu_action(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    payload: serde_json::Value,
) -> Result<(), String> {
    validate_pet_menu_action_payload(window.label(), &payload)?;
    enqueue_main_menu_action(&app, payload);
    Ok(())
}

#[tauri::command]
fn sync_geometry(app: tauri::AppHandle) {
    hit::refresh(&app);
}

/// 主 WebView 的轻量心跳。输入线程不依赖 renderer 的事件才能运行，
/// 但可据此在 WebView 卡死后释放遗留的鼠标按下锁存。
#[tauri::command]
fn input_heartbeat(window: tauri::WebviewWindow) -> Result<(), String> {
    require_main_window(window.label(), "input_heartbeat")?;
    hit::touch_renderer_heartbeat();
    Ok(())
}

#[tauri::command]
fn set_hit_shape(
    app: tauri::AppHandle,
    live: bool,
    ellipses: Option<Vec<[f64; 4]>>,
    rects: Option<Vec<[f64; 4]>>,
    silhouette: Option<Vec<u8>>,
    visible: Option<bool>,
) {
    hit::set_live_shape(
        live,
        ellipses.unwrap_or_default(),
        rects.unwrap_or_default(),
        silhouette,
        visible.unwrap_or(true),
    );
    hit::update_last_pointer(&app);
}

#[tauri::command]
fn get_app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
fn get_obs_url(
    window: tauri::WebviewWindow,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
) -> Result<Option<String>, String> {
    require_sensitive_command("get_obs_url", window.label())?;
    Ok(bridge.obs_url())
}

#[tauri::command]
fn get_mcp_config(
    window: tauri::WebviewWindow,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
) -> Result<String, String> {
    require_sensitive_command("get_mcp_config", window.label())?;
    #[cfg(target_os = "windows")]
    let default_exe = "C:\\Program Files\\VibePaw\\VibePaw.exe";
    #[cfg(not(target_os = "windows"))]
    let default_exe = "/Applications/VibePaw.app/Contents/MacOS/VibePaw";
    let exe = std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| default_exe.to_string());
    let port = bridge.port();
    let entry = if port == bridge::DEFAULT_PORT {
        serde_json::json!({
            "mcpServers": {
                "vibepaw": {
                    "command": exe,
                    "args": ["--mcp"]
                }
            }
        })
    } else {
        serde_json::json!({
            "mcpServers": {
                "vibepaw": {
                    "command": exe,
                    "args": ["--mcp"],
                    "env": { "VIBEPAW_PORT": port.to_string() }
                }
            }
        })
    };
    Ok(serde_json::to_string_pretty(&entry).unwrap_or_default())
}

#[derive(serde::Serialize)]
struct PickedImportFile {
    name: String,
    content: String,
}

const MAX_IMPORT_FILE_BYTES: u64 = 2 * 1024 * 1024;

fn read_picked_import_path(path: &std::path::Path) -> Result<PickedImportFile, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("无法读取文件信息: {e}"))?;
    if !meta.is_file() {
        return Err("请选择有效的角色或主题文件".to_string());
    }
    if meta.len() > MAX_IMPORT_FILE_BYTES {
        return Err("文件过大（上限 2 MB），请确认是有效的 VibePaw 蓝图或主题文件".to_string());
    }
    let content = std::fs::read_to_string(path).map_err(|e| format!("无法读取文件内容: {e}"))?;
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "import.json".to_string());
    Ok(PickedImportFile { name, content })
}

#[tauri::command]
async fn pick_import_file(
    window: tauri::WebviewWindow,
) -> Result<Option<PickedImportFile>, String> {
    require_sensitive_command("pick_import_file", window.label())?;
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<PickedImportFile>, String> {
        #[cfg(target_os = "macos")]
        {
            let script = r#"
try
  set f to choose file with prompt "选择 VibePaw 3D 角色 (.vibepaw-pet.json) 或主题 (.vibepaw.json)" of type {"public.json", "json", "vibepaw", "public.plain-text"}
  POSIX path of f
on error number -128
  ""
end try
"#;
            let out = std::process::Command::new("osascript")
                .args(["-e", script])
                .output()
                .map_err(|e| format!("无法打开文件选择器: {e}"))?;
            if !out.status.success() {
                return Err("打开文件选择器失败".to_string());
            }
            let raw_path = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if raw_path.is_empty() {
                return Ok(None);
            }
            return read_picked_import_path(std::path::Path::new(&raw_path)).map(Some);
        }
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let ps = r#"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $dlg = New-Object System.Windows.Forms.OpenFileDialog; $dlg.Title = '选择 VibePaw 角色或主题文件'; $dlg.Filter = 'VibePaw 角色与主题 (*.json;*.vibepaw)|*.json;*.vibepaw|所有文件 (*.*)|*.*'; if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.FileName }"#;
            let out = std::process::Command::new("powershell")
                .args(["-NoProfile", "-STA", "-Command", ps])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("无法打开文件选择器: {e}"))?;
            if !out.status.success() {
                return Err("打开文件选择器失败".to_string());
            }
            let raw_path = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if raw_path.is_empty() {
                return Ok(None);
            }
            return read_picked_import_path(std::path::Path::new(&raw_path)).map(Some);
        }
        #[allow(unreachable_code)]
        Err("当前平台暂不支持原生文件选择器".to_string())
    })
    .await
    .map_err(|e| format!("文件选择任务异常: {e}"))?
}

#[tauri::command]
fn read_clipboard_text(window: tauri::WebviewWindow) -> Result<String, String> {
    require_sensitive_command("read_clipboard_text", window.label())?;
    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("pbpaste")
            .output()
            .map_err(|e| format!("无法读取剪贴板: {e}"))?;
        if !out.status.success() {
            return Err("读取剪贴板失败".to_string());
        }
        return Ok(String::from_utf8_lossy(&out.stdout).to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let out = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("无法读取剪贴板: {e}"))?;
        if !out.status.success() {
            return Err("读取剪贴板失败".to_string());
        }
        return Ok(String::from_utf8_lossy(&out.stdout).to_string());
    }
    #[allow(unreachable_code)]
    Err("当前平台暂不支持剪贴板读取".to_string())
}

#[tauri::command]
fn set_bridge_privacy(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
    enabled: bool,
) -> Result<(), String> {
    require_sensitive_command("set_bridge_privacy", window.label())?;
    bridge.set_privacy(Some(&app), enabled);
    Ok(())
}

#[tauri::command]
fn sync_bridge_state(
    window: tauri::WebviewWindow,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
    skin: String,
    keyboard: bool,
    theme: Option<serde_json::Value>,
    custom_pet: Option<serde_json::Value>,
) -> Result<(), String> {
    require_sensitive_command("sync_bridge_state", window.label())?;
    bridge.update_ui_state(&skin, keyboard, theme, custom_pet);
    snow::update_trail_theme(window.app_handle(), false, Some(&skin), None);
    Ok(())
}

#[tauri::command]
fn load_custom_pets_store<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
) -> Result<custom_pets::CustomPetsFile, String> {
    require_main_window(window.label(), "load_custom_pets_store")?;
    Ok(bridge.custom_pets().snapshot())
}

#[tauri::command]
fn sync_custom_pets_store<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
    pets: Vec<serde_json::Value>,
    active_custom_pet_id: Option<String>,
    merge_with_disk: Option<bool>,
    expected_revision: Option<u64>,
) -> Result<custom_pets::CustomPetsFile, String> {
    require_main_window(window.label(), "sync_custom_pets_store")?;
    bridge.custom_pets().sync_from_frontend(
        pets,
        active_custom_pet_id,
        merge_with_disk.unwrap_or(false),
        expected_revision,
    )
}

#[tauri::command]
fn set_active_custom_pet<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
    active_custom_pet_id: Option<String>,
) -> Result<custom_pets::CustomPetsFile, String> {
    require_main_window(window.label(), "set_active_custom_pet")?;
    bridge
        .custom_pets()
        .set_active_custom_pet(active_custom_pet_id.as_deref())
}

#[tauri::command]
fn delete_custom_pet<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
    pet_id: String,
) -> Result<custom_pets::CustomPetsFile, String> {
    require_main_window(window.label(), "delete_custom_pet")?;
    bridge.custom_pets().delete_custom_pet(&pet_id)
}

#[tauri::command]
fn undo_last_custom_pet_change(
    window: tauri::WebviewWindow,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
) -> Result<custom_pets::UndoOutcome, String> {
    require_main_window(window.label(), "undo_last_custom_pet_change")?;
    bridge.custom_pets().undo_last_change()
}

#[tauri::command]
fn get_agent_api_status(
    window: tauri::WebviewWindow,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
) -> Result<bridge::AgentApiStatus, String> {
    require_sensitive_window(window.label(), "get_agent_api_status")?;
    Ok(bridge.agent_api_status())
}

#[tauri::command]
fn set_agent_api_enabled(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
    enabled: bool,
) -> Result<bridge::AgentApiStatus, String> {
    require_sensitive_window(window.label(), "set_agent_api_enabled")?;
    let status = bridge.set_agent_api_enabled(enabled)?;
    let _ = app.emit_to("main", "agent-api-changed", &status);
    let _ = app.emit_to("pet-menu", "agent-api-changed", &status);
    Ok(status)
}

#[tauri::command]
fn rotate_agent_api_token(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
) -> Result<bridge::AgentApiStatus, String> {
    require_sensitive_window(window.label(), "rotate_agent_api_token")?;
    let status = bridge.rotate_agent_api_token()?;
    let _ = app.emit_to("main", "agent-api-changed", &status);
    let _ = app.emit_to("pet-menu", "agent-api-changed", &status);
    Ok(status)
}

/// High-P1：仅 `main` 窗口可消费 Agent 覆盖/修改待确认单；确认后一次性原子写盘。
#[tauri::command]
fn confirm_pending_pet_change(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
    pending_id: String,
) -> Result<custom_pets::ApplyOutcome, String> {
    require_main_window(window.label(), "confirm_pending_pet_change")?;
    bridge.confirm_pending_pet_change(Some(&app), &pending_id)
}

/// High-P1：仅 `main` 窗口可放弃 Agent 待确认单（磁盘零改动）。
#[tauri::command]
fn reject_pending_pet_change(
    window: tauri::WebviewWindow,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
    pending_id: String,
) -> Result<bool, String> {
    require_main_window(window.label(), "reject_pending_pet_change")?;
    bridge.reject_pending_pet_change(&pending_id)
}

/// High-P1：预览态「保存为自创宠」按钮 — 仅 `main` 窗口可把当前预览蓝图持久化入盘。
#[tauri::command]
fn save_agent_preview_pet(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
    blueprint: serde_json::Value,
    allow_overwrite: Option<bool>,
    expected_existing_id: Option<String>,
) -> Result<custom_pets::ApplyOutcome, String> {
    require_main_window(window.label(), "save_agent_preview_pet")?;
    let outcome = bridge.custom_pets().import_pet(
        &blueprint,
        allow_overwrite.unwrap_or(false),
        expected_existing_id.as_deref(),
    )?;
    bridge.emit_apply_outcome(Some(&app), &outcome, "apply");
    Ok(outcome)
}

/// Main-window IPC contract for desktop imports and `save_agent_preview_pet`:
/// call with `{ blueprint }` for an insert. After confirming a duplicate,
/// pass both `allowOverwrite: true` and the exact `expectedExistingId`.
/// `overwrite_target_mismatch:<id-or-missing>:<name>` requires new confirmation.
/// Update the UI/mirror only from the committed `ApplyOutcome` with `revision`.
/// Desktop imports do not emit an Agent activation.
#[tauri::command]
fn import_custom_pet<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    bridge: tauri::State<'_, Arc<bridge::BridgeState>>,
    blueprint: serde_json::Value,
    allow_overwrite: Option<bool>,
    expected_existing_id: Option<String>,
) -> Result<custom_pets::ApplyOutcome, String> {
    require_main_window(window.label(), "import_custom_pet")?;
    bridge.custom_pets().import_pet(
        &blueprint,
        allow_overwrite.unwrap_or(false),
        expected_existing_id.as_deref(),
    )
}

pub fn sync_ai_tray(app: &tauri::AppHandle, statuses: &[ai_monitor::AiToolStatus]) {
    let Some(ui) = app.try_state::<TrayUi>() else {
        return;
    };
    let mut working = 0usize;
    let mut attention = 0usize;

    for (id, item) in &ui.ai_items {
        if let Some(st) = statuses.iter().find(|s| &s.id == id) {
            let dot = match st.state.as_str() {
                "attention" => {
                    attention += 1;
                    "● "
                }
                "working" => {
                    working += 1;
                    "◐ "
                }
                _ => "○ ",
            };
            let suffix = if st.detail.is_empty() {
                if st.installed {
                    "空闲".to_string()
                } else {
                    "未检测到".to_string()
                }
            } else if st.detail.chars().count() > 18 {
                let s: String = st.detail.chars().take(17).collect();
                format!("{s}…")
            } else {
                st.detail.clone()
            };
            let _ = item.set_text(format!("{dot}{} · {suffix}", st.name));
        }
    }

    let sub_label = if attention > 0 {
        format!("AI 对话进度 · {attention} 待处理")
    } else if working > 0 {
        format!("AI 对话进度 · {working} 运行中")
    } else {
        "AI 对话进度".to_string()
    };
    let _ = ui.ai_menu.set_text(sub_label);

    let tip = if attention > 0 {
        format!("VibePaw · {attention} 个 AI 对话待处理")
    } else if working > 0 {
        format!("VibePaw · {working} 个 AI 运行中")
    } else {
        "VibePaw".to_string()
    };
    let _ = ui.tray.set_tooltip(Some(tip));
}

pub(crate) fn sync_tray_autostart(app: &tauri::AppHandle, enabled: bool) {
    if let Some(ui) = app.try_state::<TrayUi>() {
        let _ = ui.autostart.set_checked(enabled);
    }
}

#[tauri::command]
fn sync_tray_state(
    app: tauri::AppHandle,
    skin: String,
    scale: f64,
    keyboard: bool,
    privacy: bool,
    hide_on_fullscreen: Option<bool>,
    sfx: Option<bool>,
    peeking: Option<bool>,
    locked: bool,
    permission: bool,
    ai_enabled: Option<bool>,
    autostart_label: Option<String>,
    update_version: Option<String>,
    update_label: Option<String>,
) -> Result<(), String> {
    let Some(ui) = app.try_state::<TrayUi>() else {
        return Ok(());
    };

    for (id, item) in &ui.skins {
        let _ = item.set_checked(id == &skin);
    }
    for (value, item) in &ui.scales {
        let _ = item.set_checked((*value - scale).abs() < 0.005);
    }
    let _ = ui.keyboard.set_checked(keyboard);
    let _ = ui.privacy.set_checked(privacy);
    if let Some(on) = hide_on_fullscreen {
        let _ = ui.hide_fullscreen.set_checked(on);
    }
    if let Some(on) = sfx {
        let _ = ui.sfx.set_checked(on);
    }
    if let Some(on) = peeking {
        let _ = ui.peek.set_checked(on);
    }
    let _ = ui.lock.set_checked(locked);
    if let Some(on) = ai_enabled {
        let _ = ui.ai_enabled.set_checked(on);
    }
    let _ = ui
        .size_menu
        .set_text(format!("大小与位置 · {}%", (scale * 100.0).round() as i32));
    if let Some(ref perm_item) = ui.permission {
        let _ = perm_item.set_text(if permission {
            "输入监控：已授权"
        } else {
            "授予输入监控权限"
        });
        let _ = perm_item.set_enabled(!permission);
    }
    if let Some(label) = autostart_label.filter(|s| !s.trim().is_empty()) {
        let _ = ui.autostart.set_text(label);
    }
    if let Some(label) = update_label.filter(|s| !s.trim().is_empty()) {
        let _ = ui.update_item.set_text(label);
    } else if let Some(ver) = update_version {
        let _ = ui.update_item.set_text(format!("升级到 v{ver}"));
    } else {
        let _ = ui.update_item.set_text("检查更新");
    }
    Ok(())
}

#[tauri::command]
fn accessibility_trusted() -> bool {
    #[cfg(target_os = "macos")]
    input::try_reattach_tap_if_needed();
    input::is_trusted()
}

#[tauri::command]
fn get_input_monitoring_status() -> serde_json::Value {
    #[cfg(target_os = "macos")]
    {
        serde_json::to_value(input::get_input_monitoring_status()).unwrap_or_else(|_| {
            serde_json::json!({
                "trusted": input::is_trusted(),
                "sawKeyEvent": false,
                "tapActive": false,
                "needsRelaunch": false,
                "isPostUpdate": false,
                "previousAuthorizedVersion": serde_json::Value::Null,
                "currentVersion": env!("CARGO_PKG_VERSION"),
                "cleanedStaleEntry": false,
                "cleanupAttempted": false,
                "cleanupError": serde_json::Value::Null,
            })
        })
    }
    #[cfg(target_os = "windows")]
    {
        let (keyboard_hook_active, mouse_hook_active, saw_key_event) = input::hook_status();
        serde_json::json!({
            "trusted": keyboard_hook_active,
            "sawKeyEvent": saw_key_event,
            "tapActive": keyboard_hook_active,
            "keyboardHookActive": keyboard_hook_active,
            "mouseHookActive": mouse_hook_active,
            "needsRelaunch": false,
            "isPostUpdate": false,
            "previousAuthorizedVersion": serde_json::Value::Null,
            "currentVersion": env!("CARGO_PKG_VERSION"),
            "cleanedStaleEntry": false,
            "cleanupAttempted": false,
            "cleanupError": serde_json::Value::Null,
        })
    }
}

const PRIVILEGED_PERM_WINDOWS: [&str; 3] = ["main", "perm-guide", "pet-menu"];
static RELAUNCH_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

fn is_authorized_perm_window(label: &str) -> bool {
    PRIVILEGED_PERM_WINDOWS.contains(&label)
}

fn ensure_authorized_perm_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    let label = window.label();
    if is_authorized_perm_window(label) {
        Ok(())
    } else {
        Err(format!("未授权窗口禁止调用系统权限/重启接口: {label}"))
    }
}

fn is_authorized_tcc_reset_window(label: &str) -> bool {
    label == "perm-guide"
}

fn ensure_authorized_tcc_reset_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    let label = window.label();
    if is_authorized_tcc_reset_window(label) {
        Ok(())
    } else {
        Err(format!("仅权限引导窗口允许执行 TCC 清理授权接口: {label}"))
    }
}

fn try_begin_relaunch(flag: &AtomicBool) -> bool {
    !flag.swap(true, Ordering::SeqCst)
}

fn execute_relaunch_single_flight<FSpawn, FQuit>(
    flag: &AtomicBool,
    spawn_new: FSpawn,
    quit_current: FQuit,
) -> Result<bool, String>
where
    FSpawn: FnOnce() -> Result<(), String>,
    FQuit: FnOnce(),
{
    if !try_begin_relaunch(flag) {
        return Ok(false);
    }
    match spawn_new() {
        Ok(()) => {
            quit_current();
            Ok(true)
        }
        Err(err) => {
            flag.store(false, Ordering::SeqCst);
            Err(err)
        }
    }
}

fn spawn_relaunch_process() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| format!("无法获取当前应用路径: {e}"))?;
    std::process::Command::new(&exe)
        .arg("--relaunch")
        .spawn()
        .map_err(|e| format!("无法重启当前可执行文件: {e}"))?;
    Ok(())
}

#[tauri::command]
async fn request_input_monitoring_auth(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<serde_json::Value, String> {
    ensure_authorized_tcc_reset_window(&window)?;
    #[cfg(target_os = "macos")]
    {
        let already_trusted =
            tauri::async_runtime::spawn_blocking(input::prepare_stale_tcc_cleanup_for_auth)
                .await
                .map_err(|e| format!("授权状态检测失败: {e}"))?;
        if !already_trusted {
            let _ = snow::on_main(&app, |_| input::prompt_listen_event_access_on_main()).await;
            input::open_privacy_settings();
        }
        let status = input::get_input_monitoring_status();
        serde_json::to_value(status).map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(get_input_monitoring_status())
    }
}

#[tauri::command]
fn relaunch_app(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    ensure_authorized_perm_window(&window)?;
    execute_relaunch_single_flight(&RELAUNCH_IN_PROGRESS, spawn_relaunch_process, || {
        hard_quit(&app)
    })?;
    Ok(())
}

#[tauri::command]
async fn open_accessibility_settings(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<(), String> {
    ensure_authorized_perm_window(&window)?;
    #[cfg(target_os = "macos")]
    {
        if !input::is_trusted() {
            let _ = snow::on_main(&app, |_| input::prompt_listen_event_access_on_main()).await;
        }
        input::open_privacy_settings();
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        input::open_privacy_settings();
    }
    Ok(())
}

#[tauri::command]
fn switch_pet_skin(app: tauri::AppHandle, skin: String) -> Result<(), String> {
    let skin = custom_pets::resolve_legacy_skin(skin.as_str()).to_string();
    if !matches!(
        skin.as_str(),
        "dimo" | "cat" | "xiaohei2d" | "naiwa" | "usagi" | "hellokitty" | "rilakkuma" | "capybara"
    ) {
        return Err(format!("不支持的宠物皮肤: {skin}"));
    }
    emit_pet_command(&app, format!("skin:{skin}"));
    Ok(())
}

#[tauri::command]
fn set_ignore_cursor(app: tauri::AppHandle, ignore: bool) -> Result<(), String> {
    hit::set_ignore(&app, ignore);
    Ok(())
}

#[tauri::command]
fn resize_window(window: tauri::Window, scale: f64, persist: Option<bool>) -> Result<(), String> {
    let clamped = scale.clamp(hit::MIN_SCALE, hit::MAX_SCALE);
    hit::set_target_scale(clamped);
    if persist.unwrap_or(false) {
        save_ui_scale(clamped);
    }
    let (w, h) = hit::window_size_for_scale(clamped);
    let res = window
        .set_size(tauri::LogicalSize::new(w, h))
        .map_err(|e| e.to_string());
    hit::refresh(window.app_handle());
    res
}

#[tauri::command]
fn get_saved_ui_scale() -> Option<f64> {
    load_saved_ui_scale()
}

#[tauri::command]
fn start_drag(window: tauri::Window) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

#[tauri::command]
fn move_window(window: tauri::Window, x: f64, y: f64) -> Result<(), String> {
    window
        .set_position(tauri::LogicalPosition::new(x, y))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_shortcut_status(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, shortcuts::Registered>,
) -> Result<serde_json::Value, String> {
    require_sensitive_window(window.label(), "get_shortcut_status")?;
    Ok(serde_json::json!({ "quit": state.quit, "peek": state.peek }))
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    if !is_allowed_sensitive_window(window.label()) {
        return Err(format!("unauthorized quit_app caller: {}", window.label()));
    }
    hard_quit(&app);
    Ok(())
}

fn restrict_snow_invokes<R: tauri::Runtime>(
    dispatch: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        use snow::SnowCmd;
        let webview = invoke.message.webview();
        let label = webview.label();
        let cmd = invoke.message.command();
        #[cfg(any(target_os = "windows", target_os = "macos"))]
        if label == snow::mirror::LABEL {
            invoke.resolver.reject("secondary snow is a read-only view");
            return true;
        }
        let scoped_command = match cmd {
            "snow_get_state" => Some(SnowCmd::GetConfig),
            "snow_set_config" => Some(SnowCmd::UpdateConfig),
            "snow_set_hover_hit" => Some(SnowCmd::HoverHit),
            "snow_action" | "trigger_snow_action" => Some(SnowCmd::TriggerAction),
            "get_cursor_trail_config" => Some(SnowCmd::GetTrailConfig),
            "set_cursor_trail_config" => Some(SnowCmd::SetTrailConfig),
            _ => None,
        };
        let allowed = if let Some(command) = scoped_command {
            snow::authorize(command, label, false).is_ok()
        } else {
            let common = matches!(
                cmd,
                "get_snow_config"
                    | "get_snow_environment"
                    | "set_snow_interactive"
                    | "subscribe_snow_stream"
            );
            match label {
                "snow-overlay" => common,
                "snow-panel" => {
                    common
                        || matches!(
                            cmd,
                            "set_snow_enabled"
                                | "update_snow_config"
                                | "open_snow_panel"
                                | "close_snow_panel"
                        )
                }
                companion::OVERLAY_LABEL => companion::is_overlay_command_allowed(cmd),
                garden::OVERLAY_LABEL => garden::is_overlay_command_allowed(cmd),
                fireworks::OVERLAY_LABEL => fireworks::is_overlay_command_allowed(cmd),
                _ => true,
            }
        };
        if !allowed {
            invoke
                .resolver
                .reject(format!("permission denied: {label} cannot invoke {cmd}"));
            return true;
        }
        dispatch(invoke)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let instance_guard = match single_instance::acquire() {
        Ok(single_instance::AcquireResult::Primary(guard)) => guard,
        Ok(single_instance::AcquireResult::Secondary) => return,
        Err(err) => {
            eprintln!("[single-instance] {err}");
            return;
        }
    };
    let ai_state = Arc::new(AiMonitorState::new());
    let bridge_state = Arc::new(bridge::BridgeState::new());
    let bridge_for_setup = bridge_state.clone();

    tauri::Builder::default()
        .manage(instance_guard)
        .manage(ai_state)
        .manage(bridge_state)
        .manage(PendingUpdate::default())
        .manage(PendingVibeCard::default())
        .manage(Arc::new(snow::SnowState::new()))
        .manage(Arc::new(companion::CompanionState::new()))
        .manage(Arc::new(garden::GardenState::new()))
        .manage(Arc::new(fireworks::FireworksState::new()))
        .manage(Arc::new(hd_assets::HdAssetsState::new()))
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(autostart::build_plugin())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let instance = app.state::<single_instance::SingleInstanceGuard>();
            let instance_app = app.handle().clone();
            instance.start_handoff_poller(move |args| {
                handle_single_instance_request(&instance_app, args);
            });
            let launched_by_autostart = autostart::init_launch_mode();
            let registered = shortcuts::register(cfg!(target_os = "macos"), |action, keys| {
                let result = app
                    .global_shortcut()
                    .on_shortcut(keys, move |app, _, event| {
                        if event.state() != ShortcutState::Pressed {
                            return;
                        }
                        match action {
                            shortcuts::Action::Quit => hard_quit(app),
                            shortcuts::Action::Peek => emit_pet_command(app, "toggle:peek"),
                        }
                    });
                if let Err(e) = result {
                    eprintln!("shortcut {keys} unavailable: {e}");
                    return false;
                }
                true
            });
            app.manage(registered);

            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let ver = app.package_info().version.to_string();
            let header = MenuItem::with_id(
                app,
                "header:ver",
                format!("VibePaw v{ver}"),
                false,
                None::<&str>,
            )?;
            let open_cc = MenuItem::with_id(
                app,
                "action:open-menu",
                "打开设置中心",
                true,
                None::<&str>,
            )?;
            let open_decor = MenuItem::with_id(
                app,
                "action:open-decor",
                "✨ 桌面装饰（窗台花园 / 图标烟花 / 飘雪）",
                true,
                None::<&str>,
            )?;
            let sep0 = PredefinedMenuItem::separator(app)?;

            // Section 1: 核心高频功能（战报出图 / 桌面组件 / AI 进度）
            let vibe_card = MenuItem::with_id(
                app,
                "action:vibe-card",
                "生成今日 Vibe 战报（一键晒图）",
                true,
                None::<&str>,
            )?;

            #[cfg(target_os = "macos")]
            let (w_sub_title, w_q_txt, w_v_txt, w_b_txt, w_g_txt, w_c_txt) = (
                "桌面独立卡片",
                "AI 额度卡片（规划防浪费）",
                "今日战况卡片（实时算成果）",
                "双卡片同屏显示",
                "卡片外观与贴桌设置",
                "关闭全部桌面卡片",
            );
            #[cfg(not(target_os = "macos"))]
            let (w_sub_title, w_q_txt, w_v_txt, w_b_txt, w_g_txt, w_c_txt) = (
                "桌面小组件",
                "AI 额度小组件（规划防浪费）",
                "今日战况小组件（实时算成果）",
                "双小组件同屏显示",
                "小组件外观与贴桌设置",
                "关闭全部桌面小组件",
            );
            let w_quota =
                MenuItem::with_id(app, "action:quota-widget", w_q_txt, true, None::<&str>)?;
            let w_vibe = MenuItem::with_id(
                app,
                "action:vibe-widget-desktop",
                w_v_txt,
                true,
                None::<&str>,
            )?;
            let w_both = MenuItem::with_id(
                app,
                "action:both-widgets-desktop",
                w_b_txt,
                true,
                None::<&str>,
            )?;
            let w_sep = PredefinedMenuItem::separator(app)?;
            let w_guide =
                MenuItem::with_id(app, "action:widget-guide", w_g_txt, true, None::<&str>)?;
            let w_close_all = MenuItem::with_id(
                app,
                "action:close-desktop-widgets",
                w_c_txt,
                true,
                None::<&str>,
            )?;
            let widget_menu = Submenu::with_items(
                app,
                w_sub_title,
                true,
                &[&w_quota, &w_vibe, &w_both, &w_sep, &w_guide, &w_close_all],
            )?;

            // AI 对话进度子菜单
            let ai_enabled = CheckMenuItem::with_id(
                app,
                "toggle:ai",
                "AI 进度提醒",
                true,
                true,
                None::<&str>,
            )?;
            let ai_sep = PredefinedMenuItem::separator(app)?;
            let ai_orca = MenuItem::with_id(app, "ai:focus:orca", "○ Orca", true, None::<&str>)?;
            let ai_agy = MenuItem::with_id(
                app,
                "ai:focus:antigravity",
                "○ Antigravity",
                true,
                None::<&str>,
            )?;
            let ai_wb =
                MenuItem::with_id(app, "ai:focus:workbuddy", "○ WorkBuddy", true, None::<&str>)?;
            let ai_cc =
                MenuItem::with_id(app, "ai:focus:claude", "○ Claude Code", true, None::<&str>)?;
            let ai_codex = MenuItem::with_id(app, "ai:focus:codex", "○ Codex", true, None::<&str>)?;
            let ai_trae = MenuItem::with_id(app, "ai:focus:trae", "○ Trae", true, None::<&str>)?;
            let ai_devin = MenuItem::with_id(app, "ai:focus:devin", "○ Devin", true, None::<&str>)?;
            let ai_dsh = MenuItem::with_id(
                app,
                "ai:focus:deepseek_harness",
                "○ DeepSeek Harness",
                true,
                None::<&str>,
            )?;
            let ai_doubao =
                MenuItem::with_id(app, "ai:focus:doubao", "○ 豆包", true, None::<&str>)?;
            let ai_doubao_work = MenuItem::with_id(
                app,
                "ai:focus:doubao_work",
                "○ 豆包工作",
                true,
                None::<&str>,
            )?;
            let ai_cursor =
                MenuItem::with_id(app, "ai:focus:cursor", "○ Cursor", true, None::<&str>)?;
            let ai_grok =
                MenuItem::with_id(app, "ai:focus:grok", "○ Grok CLI", true, None::<&str>)?;
            let ai_menu = Submenu::with_items(
                app,
                "AI 对话进度",
                true,
                &[
                    &ai_enabled,
                    &ai_sep,
                    &ai_orca,
                    &ai_agy,
                    &ai_wb,
                    &ai_cc,
                    &ai_codex,
                    &ai_trae,
                    &ai_devin,
                    &ai_dsh,
                    &ai_doubao,
                    &ai_doubao_work,
                    &ai_cursor,
                    &ai_grok,
                ],
            )?;

            // Section 2: 宠物外观、鼠标指针美化、创意工坊与位置
            let sep1 = PredefinedMenuItem::separator(app)?;
            let cat = CheckMenuItem::with_id(app, "skin:cat", "小黑", true, false, None::<&str>)?;
            let xiaohei2d = CheckMenuItem::with_id(
                app,
                "skin:xiaohei2d",
                "小黑 · 2D",
                true,
                false,
                None::<&str>,
            )?;
            let dimo = CheckMenuItem::with_id(app, "skin:dimo", "迪莫", true, false, None::<&str>)?;
            let naiwa =
                CheckMenuItem::with_id(app, "skin:naiwa", "圣诞奶蛙", true, false, None::<&str>)?;
            let usagi =
                CheckMenuItem::with_id(app, "skin:usagi", "乌萨奇", true, false, None::<&str>)?;
            let hellokitty = CheckMenuItem::with_id(
                app,
                "skin:hellokitty",
                "Hello Kitty",
                true,
                false,
                None::<&str>,
            )?;
            let rilakkuma =
                CheckMenuItem::with_id(app, "skin:rilakkuma", "轻松熊", true, false, None::<&str>)?;
            let capybara =
                CheckMenuItem::with_id(app, "skin:capybara", "水豚噜噜", true, true, None::<&str>)?;
            let pet_sep = PredefinedMenuItem::separator(app)?;
            let workshop_item = MenuItem::with_id(
                app,
                "action:workshop-open",
                "打开 3D 角色创意工坊",
                true,
                None::<&str>,
            )?;
            let workshop_paste = MenuItem::with_id(
                app,
                "action:workshop-paste",
                "粘贴工坊链接导入角色",
                true,
                None::<&str>,
            )?;
            let workshop_file = MenuItem::with_id(
                app,
                "action:theme-import",
                "导入本地角色 / 主题文件 (.json)",
                true,
                None::<&str>,
            )?;
            let pet_menu = Submenu::with_items(
                app,
                "切换宠物",
                true,
                &[
                    &capybara,
                    &naiwa,
                    &dimo,
                    &usagi,
                    &hellokitty,
                    &rilakkuma,
                    &cat,
                    &xiaohei2d,
                    &pet_sep,
                    &workshop_item,
                    &workshop_paste,
                    &workshop_file,
                ],
            )?;

            #[cfg(target_os = "macos")]
            let (cur_open_lbl, cur_restore_lbl) = (
                "✨ 鼠标指针美化（水豚噜噜 / 轻松熊 / Kitty / 乌萨奇）",
                "↺ 恢复默认鼠标指针",
            );
            #[cfg(not(target_os = "macos"))]
            let (cur_open_lbl, cur_restore_lbl) = (
                "打开鼠标指针工坊（水豚噜噜 / 轻松熊 / Kitty / 乌萨奇）",
                "恢复默认鼠标指针",
            );
            let cursor_studio_item = MenuItem::with_id(
                app,
                "action:cursor-studio",
                cur_open_lbl,
                true,
                None::<&str>,
            )?;
            let cursor_restore_item = MenuItem::with_id(
                app,
                "action:cursor-restore",
                cur_restore_lbl,
                true,
                None::<&str>,
            )?;
            let cursor_menu = Submenu::with_items(
                app,
                "鼠标指针美化",
                true,
                &[&cursor_studio_item, &cursor_restore_item],
            )?;

            let s25 = CheckMenuItem::with_id(app, "scale:0.25", "25%", true, false, None::<&str>)?;
            let s35 = CheckMenuItem::with_id(app, "scale:0.35", "35%", true, false, None::<&str>)?;
            let s45 = CheckMenuItem::with_id(app, "scale:0.45", "45%", true, true, None::<&str>)?;
            let s55 = CheckMenuItem::with_id(app, "scale:0.55", "55%", true, false, None::<&str>)?;
            let s75 = CheckMenuItem::with_id(app, "scale:0.75", "75%", true, false, None::<&str>)?;
            let s100 = CheckMenuItem::with_id(app, "scale:1", "100%", true, false, None::<&str>)?;
            let s125 =
                CheckMenuItem::with_id(app, "scale:1.25", "125%", true, false, None::<&str>)?;
            let size_sep = PredefinedMenuItem::separator(app)?;
            let recenter =
                MenuItem::with_id(app, "action:recenter", "回到屏幕右下角", true, None::<&str>)?;
            let size_menu = Submenu::with_items(
                app,
                "大小与位置 · 45%",
                true,
                &[
                    &s25, &s35, &s45, &s55, &s75, &s100, &s125, &size_sep, &recenter,
                ],
            )?;
            let peek = CheckMenuItem::with_id(
                app,
                "toggle:peek",
                "贴边躲猫猫",
                true,
                false,
                registered.peek,
            )?;

            // Section 3: 快捷开关
            let sep2 = PredefinedMenuItem::separator(app)?;
            let kbd = CheckMenuItem::with_id(
                app,
                "toggle:keyboard",
                "显示键盘",
                true,
                true,
                None::<&str>,
            )?;
            let privacy = CheckMenuItem::with_id(
                app,
                "toggle:privacy",
                "隐私模式",
                true,
                false,
                None::<&str>,
            )?;
            let hide_fullscreen = CheckMenuItem::with_id(
                app,
                "toggle:hide-fullscreen",
                "全屏看视频自动隐藏（免打扰）",
                true,
                hide_on_fullscreen_enabled(),
                None::<&str>,
            )?;
            let sfx =
                CheckMenuItem::with_id(app, "toggle:sfx", "治愈音效", true, false, None::<&str>)?;
            let lock =
                CheckMenuItem::with_id(app, "toggle:lock", "点击穿透", true, false, None::<&str>)?;

            // Section 4: 开发者工具与更新
            let sep3 = PredefinedMenuItem::separator(app)?;
            let obs_copy = MenuItem::with_id(
                app,
                "action:obs-copy",
                "复制 OBS 透明源",
                true,
                None::<&str>,
            )?;
            let mcp_copy =
                MenuItem::with_id(app, "action:mcp-copy", "复制 MCP 配置", true, None::<&str>)?;
            let tools_sep = PredefinedMenuItem::separator(app)?;
            let github_item = MenuItem::with_id(
                app,
                "action:github",
                "GitHub 开源主页 · 点 Star",
                true,
                None::<&str>,
            )?;
            #[cfg(target_os = "macos")]
            let (tools_menu, permission_item) = {
                let perms =
                    MenuItem::with_id(app, "action:perms", "检查输入监控权限", true, None::<&str>)?;
                let m = Submenu::with_items(
                    app,
                    "更多工具",
                    true,
                    &[&obs_copy, &mcp_copy, &tools_sep, &perms, &github_item],
                )?;
                (m, Some(perms))
            };
            #[cfg(not(target_os = "macos"))]
            let (tools_menu, permission_item) = {
                let m = Submenu::with_items(
                    app,
                    "更多工具",
                    true,
                    &[&obs_copy, &mcp_copy, &tools_sep, &github_item],
                )?;
                (m, None)
            };
            let autostart_enabled = autostart::read_real_enabled(app.handle());
            let autostart_item = CheckMenuItem::with_id(
                app,
                "toggle:autostart",
                autostart::default_tray_label(),
                true,
                autostart_enabled,
                None::<&str>,
            )?;
            let update_item =
                MenuItem::with_id(app, "action:update", "检查更新", true, None::<&str>)?;

            let sep4 = PredefinedMenuItem::separator(app)?;
            let quit =
                MenuItem::with_id(app, "action:quit", "退出 VibePaw", true, registered.quit)?;

            let menu = Menu::with_items(
                app,
                &[
                    &header,
                    &open_cc,
                    &open_decor,
                    &sep0,
                    &vibe_card,
                    &widget_menu,
                    &ai_menu,
                    &sep1,
                    &pet_menu,
                    &cursor_menu,
                    &size_menu,
                    &peek,
                    &sep2,
                    &kbd,
                    &privacy,
                    &hide_fullscreen,
                    &sfx,
                    &lock,
                    &sep3,
                    &tools_menu,
                    &sep4,
                    &autostart_item,
                    &update_item,
                    &quit,
                ],
            )?;

            let mut builder = TrayIconBuilder::with_id("main-tray")
                .tooltip("VibePaw · 左键打开控制中心 / 右键托盘菜单")
                .menu(&menu)
                .show_menu_on_left_click(cfg!(target_os = "macos"))
                .on_menu_event(|app, event| {
                    let id = event.id().as_ref().to_string();
                    if id == "action:quit" {
                        hard_quit(app);
                        return;
                    }
                    if id == "toggle:autostart" {
                        autostart::toggle_from_tray(app.clone());
                        return;
                    }
                    if id == "toggle:hide-fullscreen" {
                        let next = !hide_on_fullscreen_enabled();
                        set_hide_on_fullscreen_inner(app, next, true);
                        return;
                    }
                    if id == "action:github" {
                        let _ = updater::open_external_url(
                            "https://github.com/Arongjun/VibePaw".to_string(),
                        );
                        let _ = app.emit_to("main", "github-opened", true);
                        return;
                    }
                    if id == "action:quota-widget" || id == "action:quota-widget-desktop" {
                        let h = app.clone();
                        let mode = if id == "action:quota-widget-desktop" {
                            "desktop"
                        } else {
                            "card"
                        };
                        tauri::async_runtime::spawn(async move {
                            let _ = ai_quota::open_quota_widget_inner(&h, Some(mode.to_string()));
                        });
                        return;
                    }
                    if id == "action:vibe-widget-desktop" {
                        let h = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = vibe_widget::open_vibe_widget_inner(&h, None, None);
                        });
                        return;
                    }
                    if id == "action:both-widgets-desktop" {
                        let h = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = vibe_widget::open_both_desktop_widgets_inner(&h);
                        });
                        return;
                    }
                    if id == "action:close-desktop-widgets" {
                        vibe_widget::close_all_desktop_widgets(app.clone());
                        return;
                    }
                    if id == "action:cursor-studio" {
                        let h = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = cursor_theme::open_cursor_studio_inner(&h, None, None);
                        });
                        return;
                    }
                    if id == "action:cursor-restore" {
                        tauri::async_runtime::spawn(cursor_theme::restore_from_tray(app.clone()));
                        return;
                    }
                    if id == "action:workshop-open" {
                        let _ =
                            updater::open_external_url(updater::OFFICIAL_WORKSHOP_URL.to_string());
                        return;
                    }
                    if id == "action:update" {
                        let st = app.state::<PendingUpdate>();
                        let auto_check = updater::should_auto_check_on_open(&st);
                        updater::open_updater_window_detached(app.clone(), auto_check);
                        return;
                    }
                    if let Some(tool_id) = id.strip_prefix("ai:focus:") {
                        let st = app.state::<Arc<AiMonitorState>>();
                        ai_monitor::focus_ai_tool(app.clone(), st, tool_id.to_string());
                        return;
                    }
                    emit_pet_command(app, id);
                });
            #[cfg(target_os = "windows")]
            {
                // Windows：左键托盘图标直接弹出磨砂玻璃控制中心，右键弹出系统托盘菜单
                builder = builder.on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        emit_pet_command(app, "action:open-menu");
                    }
                });
            }
            #[cfg(target_os = "macos")]
            {
                builder = builder.tooltip("VibePaw");
                match tauri::image::Image::from_bytes(include_bytes!("../icons/tray-template.png"))
                {
                    Ok(icon) => builder = builder.icon(icon).icon_as_template(true),
                    Err(_) => {
                        if let Some(icon) = app.default_window_icon().cloned() {
                            builder = builder.icon(icon);
                        }
                    }
                }
            }
            #[cfg(not(target_os = "macos"))]
            {
                match tauri::image::Image::from_bytes(include_bytes!("../icons/tray-win.png")) {
                    Ok(icon) => builder = builder.icon(icon),
                    Err(_) => {
                        if let Some(icon) = app.default_window_icon().cloned() {
                            builder = builder.icon(icon);
                        }
                    }
                }
            }
            let tray = builder.build(app)?;

            app.manage(TrayUi {
                tray,
                skins: vec![
                    ("cat".to_string(), cat),
                    ("xiaohei2d".to_string(), xiaohei2d),
                    ("dimo".to_string(), dimo),
                    ("naiwa".to_string(), naiwa),
                    ("usagi".to_string(), usagi),
                    ("hellokitty".to_string(), hellokitty),
                    ("rilakkuma".to_string(), rilakkuma),
                    ("capybara".to_string(), capybara),
                ],
                scales: vec![
                    (0.25, s25),
                    (0.35, s35),
                    (0.45, s45),
                    (0.55, s55),
                    (0.75, s75),
                    (1.0, s100),
                    (1.25, s125),
                ],
                keyboard: kbd,
                privacy,
                hide_fullscreen,
                sfx,
                peek,
                lock,
                ai_enabled,
                ai_menu,
                ai_items: vec![
                    ("orca".to_string(), ai_orca),
                    ("antigravity".to_string(), ai_agy),
                    ("workbuddy".to_string(), ai_wb),
                    ("claude".to_string(), ai_cc),
                    ("codex".to_string(), ai_codex),
                    ("trae".to_string(), ai_trae),
                    ("devin".to_string(), ai_devin),
                    ("deepseek_harness".to_string(), ai_dsh),
                    ("doubao".to_string(), ai_doubao),
                    ("doubao_work".to_string(), ai_doubao_work),
                    ("cursor".to_string(), ai_cursor),
                    ("grok".to_string(), ai_grok),
                ],
                size_menu,
                permission: permission_item,
                autostart: autostart_item,
                update_item,
            });

            // 启动即按当前屏幕可用工作区比例设定初始大小与右下角位置，避免首帧闪现大窗口
            if let Some(win) = app.get_webview_window("main") {
                let mon = win
                    .current_monitor()
                    .ok()
                    .flatten()
                    .or_else(|| win.primary_monitor().ok().flatten());
                if let Some(m) = mon {
                    let f = m.scale_factor().max(1.0);
                    let area = m.work_area();
                    let ax = area.position.x as f64 / f;
                    let ay = area.position.y as f64 / f;
                    let aw = area.size.width as f64 / f;
                    let ah = area.size.height as f64 / f;
                    let s = load_saved_ui_scale()
                        .unwrap_or_else(|| recommended_scale_for_monitor(aw, ah));
                    hit::set_target_scale(s);
                    let (w, h) = hit::window_size_for_scale(s);
                    let _ = win.set_size(tauri::LogicalSize::new(w, h));
                    let _ = win.set_position(tauri::LogicalPosition::new(
                        ax + (aw - w - 24.0).max(8.0),
                        ay + (ah - h - 8.0).max(8.0),
                    ));
                }
                apply_window_fullscreen_policy_on_main(&win, hide_on_fullscreen_enabled());
            }

            // 初始：穿透
            hit::set_ignore(app.handle(), true);
            hit::refresh(app.handle());
            spawn_fullscreen_guard(app.handle().clone());
            window_watch::spawn(app.handle().clone());
            let cursor_status = cursor_theme::build_status(app.handle());
            let active_pack = |status: &cursor_theme::CursorThemeStatus| {
                status
                    .pack_id
                    .as_deref()
                    .filter(|_| status.active)
                    .map(str::to_owned)
            };
            snow::update_trail_theme(
                app.handle(),
                true,
                active_pack(&cursor_status).as_deref(),
                cursor_status.size_px,
            );
            let trail_app = app.handle().clone();
            app.listen("cursor-theme-changed", move |event| {
                if let Ok(status) =
                    serde_json::from_str::<cursor_theme::CursorThemeStatus>(event.payload())
                {
                    snow::update_trail_theme(
                        &trail_app,
                        true,
                        active_pack(&status).as_deref(),
                        status.size_px,
                    );
                }
            });
            if let Err(err) = snow::restore_on_startup(app.handle()) {
                eprintln!("snow startup failed: {err}");
            }
            let comp_state = Arc::clone(app.state::<Arc<companion::CompanionState>>().inner());
            if comp_state.saved_enabled() {
                let comp_app = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(err) = companion::open_overlay(&comp_app, &comp_state).await {
                        eprintln!("companion startup failed: {err}");
                    }
                });
            }
            let garden_state = Arc::clone(app.state::<Arc<garden::GardenState>>().inner());
            if snow::is_snow_enabled(app.handle()) {
                garden_state.disable_for_snow_conflict();
            } else if garden_state.saved_enabled() {
                let garden_app = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(err) = garden::open_overlay(&garden_app, &garden_state).await {
                        eprintln!("garden startup failed: {err}");
                    }
                });
            }

            // OBS 透明源 & MCP 本地桥接服务、输入监听、轻量 AI 对话进度监控与 Windows 指针守护
            bridge::spawn(app.handle().clone(), bridge_for_setup);
            input::spawn(app.handle().clone());
            let watchdog_app = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_millis(700));
                hit::watchdog_tick(&watchdog_app);
            });
            ai_monitor::spawn(app.handle().clone());
            cursor_theme::spawn_guard(app.handle().clone());
            presence::spawn(app.handle());
            if ai_quota::should_auto_open_widget() {
                let h = app.handle().clone();
                let allow_focus = !launched_by_autostart;
                tauri::async_runtime::spawn(async move {
                    let _ = ai_quota::open_quota_widget_inner_with_focus(
                        &h,
                        Some("card".to_string()),
                        allow_focus,
                    );
                });
            }
            if vibe_widget::should_auto_open() {
                let h = app.handle().clone();
                let allow_focus = !launched_by_autostart;
                tauri::async_runtime::spawn(async move {
                    let _ =
                        vibe_widget::open_vibe_widget_inner_with_focus(&h, None, None, allow_focus);
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::Moved(_)
            | tauri::WindowEvent::Resized(_)
            | tauri::WindowEvent::ScaleFactorChanged { .. } => {
                if window.label() == "main" {
                    hit::refresh(&window.app_handle());
                }
            }
            tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed => {
                if window.label() == "perm-guide" {
                    let _ = window.app_handle().emit_to(
                        "main",
                        "perm-guide-visibility",
                        serde_json::json!({ "visible": false }),
                    );
                } else if window.label() == "updater" {
                    let _ = window.app_handle().emit_to(
                        "main",
                        "updater-visibility",
                        serde_json::json!({ "visible": false }),
                    );
                }
            }
            _ => {}
        })
        .invoke_handler(restrict_snow_invokes(tauri::generate_handler![
            accessibility_trusted,
            get_input_monitoring_status,
            request_input_monitoring_auth,
            open_accessibility_settings,
            relaunch_app,
            set_ignore_cursor,
            resize_window,
            get_saved_ui_scale,
            start_drag,
            move_window,
            get_shortcut_status,
            quit_app,
            sync_geometry,
            input_heartbeat,
            set_hit_shape,
            sync_tray_state,
            set_hide_on_fullscreen,
            set_lock,
            set_menu_open,
            open_permission_guide,
            close_permission_guide,
            open_pet_menu,
            close_pet_menu,
            retire_pet_menu,
            sync_pet_menu_state,
            get_pet_menu_state,
            resize_pet_menu,
            open_pet_fan,
            close_pet_fan,
            get_pet_fan_state,
            open_settings_center,
            reveal_settings_center,
            close_settings_center,
            sync_settings_center_state,
            get_settings_center_state,
            hd_assets::get_hd_assets_status,
            hd_assets::ensure_hd_assets,
            hd_assets::clear_hd_assets_cache,
            hd_assets::read_hd_pet_asset,
            take_pending_main_actions,
            take_pending_pet_mcp_actions,
            dispatch_pet_menu_action,
            #[cfg(debug_assertions)]
            debug_shot_enabled,
            #[cfg(debug_assertions)]
            save_frame,
            save_vibe_card,
            reveal_path,
            token_stats::get_daily_ai_usage,
            token_stats::get_token_analytics,
            model_fingerprint::discover_fingerprint_targets,
            model_fingerprint::detect_local_model_endpoints,
            model_fingerprint::run_local_agent_fingerprint_probe,
            model_fingerprint::analyze_pasted_fingerprint_reply,
            model_fingerprint::run_model_fingerprint_probe,
            open_vibe_card_window,
            get_vibe_card_payload,
            copy_vibe_card_image,
            share_vibe_card,
            save_and_reveal_vibe_card,
            request_vibe_card_refresh,
            ai_quota::get_ai_quotas,
            ai_quota::save_ai_quota_item,
            ai_quota::delete_ai_quota_item,
            ai_quota::use_ai_reset_card,
            ai_quota::open_quota_widget,
            ai_quota::set_quota_widget_options,
            vibe_widget::open_vibe_widget,
            vibe_widget::get_vibe_widget_prefs,
            vibe_widget::set_vibe_widget_options,
            vibe_widget::open_both_desktop_widgets,
            vibe_widget::close_all_desktop_widgets,
            cursor_theme::open_cursor_studio,
            cursor_theme::reveal_cursor_studio,
            cursor_theme::get_cursor_theme_status,
            cursor_theme::apply_cursor_pack,
            cursor_theme::restore_system_cursors,
            #[cfg(target_os = "windows")]
            cursor_theme::open_windows_cursor_settings,
            #[cfg(target_os = "windows")]
            cursor_theme::prepare_windows_cursor_recovery,
            #[cfg(target_os = "windows")]
            cursor_theme::commit_windows_cursor_recovery,
            switch_pet_skin,
            get_app_version,
            get_obs_url,
            get_mcp_config,
            pick_import_file,
            read_clipboard_text,
            sync_bridge_state,
            set_bridge_privacy,
            load_custom_pets_store,
            sync_custom_pets_store,
            set_active_custom_pet,
            delete_custom_pet,
            undo_last_custom_pet_change,
            get_agent_api_status,
            set_agent_api_enabled,
            rotate_agent_api_token,
            confirm_pending_pet_change,
            reject_pending_pet_change,
            save_agent_preview_pet,
            import_custom_pet,
            updater::open_updater_window,
            updater::get_updater_snapshot,
            updater::check_for_update,
            updater::install_update,
            updater::open_external_url,
            autostart::get_autostart_state,
            autostart::set_autostart_enabled,
            ai_monitor::get_ai_statuses,
            ai_monitor::set_ai_monitor_prefs,
            ai_monitor::set_ai_monitor_enabled,
            ai_monitor::dismiss_ai_tool,
            ai_monitor::focus_ai_tool,
            plaza::fetch_plaza_pet_by_code,
            plaza::adopt_plaza_pet,
            plaza::overwrite_plaza_pet,
            plaza::publish_custom_pet_to_plaza,
            presence::get_presence_settings,
            presence::set_presence_enabled,
            presence::set_presence_pet_kind,
            presence::touch_presence_activity,
            snow::get_pet_snow_active,
            snow::get_cursor_trail_config,
            snow::set_cursor_trail_config,
            snow::get_snow_config,
            snow::set_snow_enabled,
            snow::update_snow_config,
            snow::open_snow_panel,
            snow::close_snow_panel,
            snow::trigger_snow_action,
            snow::set_snow_interactive,
            snow::get_snow_environment,
            snow::subscribe_snow_stream,
            snow::snow_get_state,
            snow::snow_set_config,
            snow::snow_set_hover_hit,
            snow::snow_action,
            companion::subscribe_companion_stream,
            companion::companion_get_state,
            companion::companion_set_config,
            companion::companion_set_hover_hit,
            companion::companion_action,
            companion::companion_set_skin,
            companion::companion_set_pet_anchor,
            companion::companion_emit_sfx,
            garden::subscribe_garden_stream,
            garden::garden_get_state,
            garden::garden_set_config,
            garden::garden_set_hover_hit,
            garden::garden_save_plan,
            garden::garden_overlay_toggle_santa,
            garden::garden_overlay_open_settings,
            garden::garden_action,
            fireworks::subscribe_fireworks_stream,
            fireworks::fireworks_get_state,
            fireworks::fireworks_set_config,
            fireworks::fireworks_launch,
            fireworks::fireworks_stop,
            fireworks::fireworks_notify_ended,
        ]))
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortcut_strings_parse_and_differ() {
        use tauri_plugin_global_shortcut::Shortcut;

        for macos in [true, false] {
            let registered = shortcuts::register(macos, |_, keys| keys.parse::<Shortcut>().is_ok());
            assert!(registered.peek.is_some());
            assert_eq!(registered.quit.is_some(), !macos);
            assert_ne!(registered.quit, registered.peek);
        }
    }

    #[cfg(debug_assertions)]
    #[test]
    fn debug_frames_use_numbered_pngs_at_the_configured_path() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().join("capture.png");
        let data = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
        write_debug_frame(&base, data, 2).unwrap();
        assert!(dir.path().join("capture-2.png").is_file());
        assert!(write_debug_frame(&base, data, 4).is_err());
        assert!(write_debug_frame(&base, "data:image/png;base64,YWJj", 0).is_err());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn sanitizes_vibe_card_filename_safely() {
        assert_eq!(
            sanitize_card_filename("VibePaw-Report-2026-11-28.png"),
            "VibePaw-Report-2026-11-28.png"
        );
        assert_eq!(sanitize_card_filename("../../evil"), "evil.png");
        assert_eq!(sanitize_card_filename("///"), "VibePaw-Report.png");
    }

    #[test]
    fn vibe_card_refresh_command_marks_in_window_live_switches() {
        assert_eq!(
            format_vibe_card_refresh_command(true, Some("light"), false),
            "action:vibe-card:live:light"
        );
        assert_eq!(
            format_vibe_card_refresh_command(true, Some("dark"), true),
            "action:vibe-card:live:dark:next"
        );
        assert_eq!(
            format_vibe_card_refresh_command(true, None, false),
            "action:vibe-card:live"
        );
        assert_eq!(
            format_vibe_card_refresh_command(false, Some("light"), false),
            "action:vibe-card:light"
        );
        assert_eq!(
            format_vibe_card_refresh_command(false, None, true),
            "action:vibe-card:next"
        );
    }

    #[test]
    fn vibe_card_temp_png_writes_atomically_and_cleans_stale_staged_files() {
        let dir = tempfile::tempdir().unwrap();
        let stale = dir.path().join("vibe-card-latest-1.png");
        std::fs::write(&stale, b"old").unwrap();

        let p1 = write_vibe_card_temp_png(dir.path(), b"png-v2", 2).unwrap();
        assert_eq!(p1, dir.path().join("vibe-card-latest.png"));
        assert_eq!(std::fs::read(&p1).unwrap(), b"png-v2");
        assert!(!stale.exists());

        let p2 = write_vibe_card_temp_png(dir.path(), b"png-v3", 3).unwrap();
        assert_eq!(std::fs::read(&p2).unwrap(), b"png-v3");
    }

    #[test]
    fn retirement_requires_the_same_hidden_menu_and_never_runs_twice() {
        assert!(can_retire_menu(4, 4, true, false));
        assert!(!can_retire_menu(0, 0, true, false));
        assert!(!can_retire_menu(4, 5, true, false));
        assert!(!can_retire_menu(4, 4, false, false));
        assert!(!can_retire_menu(4, 4, true, true));
    }

    #[test]
    fn pet_menu_blur_respects_windows_focus_grace_window() {
        assert!(!should_close_menu_on_blur(10_000, 10_000));
        assert!(!should_close_menu_on_blur(
            10_000,
            10_000 + PET_MENU_FOCUS_GRACE_MS - 1
        ));
        assert!(should_close_menu_on_blur(
            10_000,
            10_000 + PET_MENU_FOCUS_GRACE_MS
        ));
        assert!(should_close_menu_on_blur(10_000, 11_000));
    }

    #[test]
    fn pet_menu_ipc_restricts_caller_window_and_allowlists_actions() {
        assert!(validate_pet_menu_action_payload(
            "pet-menu",
            &serde_json::json!({ "act": "try-input" })
        )
        .is_ok());
        assert!(validate_pet_menu_action_payload(
            "pet-menu",
            &serde_json::json!({ "act": "skin", "skin": "capybara" })
        )
        .is_ok());
        assert!(validate_pet_menu_action_payload(
            "pet-menu",
            &serde_json::json!({ "act": "toggle-ai-drawer", "open": true })
        )
        .is_ok());
        assert!(validate_pet_menu_action_payload(
            "pet-menu",
            &serde_json::json!({ "act": "autostart-nudge-dismiss" })
        )
        .is_ok());
        assert!(validate_pet_menu_action_payload(
            "pet-menu",
            &serde_json::json!({ "act": "workshop-import-text", "text": "#pet=vp1", "fileName": "a.json" })
        )
        .is_ok());

        // Non-pet-menu caller windows must be rejected
        for bad_caller in [
            "main",
            "quota-widget",
            "vibe-widget",
            "updater",
            "perm-guide",
            "",
        ] {
            assert!(
                validate_pet_menu_action_payload(bad_caller, &serde_json::json!({ "act": "quit" }))
                    .is_err(),
                "expected caller {bad_caller:?} to be rejected"
            );
        }

        // Unknown actions, malformed payloads, and unexpected fields must be rejected
        assert!(validate_pet_menu_action_payload("pet-menu", &serde_json::json!("quit")).is_err());
        assert!(validate_pet_menu_action_payload("pet-menu", &serde_json::json!({})).is_err());
        assert!(validate_pet_menu_action_payload(
            "pet-menu",
            &serde_json::json!({ "act": "arbitrary-exec" })
        )
        .is_err());
        // Client-supplied _token must be rejected
        assert!(validate_pet_menu_action_payload(
            "pet-menu",
            &serde_json::json!({ "act": "skin", "_token": "forged-token" })
        )
        .is_err());
    }

    #[test]
    fn pending_main_actions_are_main_only_one_shot_and_bounded() {
        // 先清空（测试间共享全局队列）
        let _ =
            take_pending_actions_for("main", "take_pending_main_actions", &PENDING_MAIN_ACTIONS);
        push_pending_action(
            &PENDING_MAIN_ACTIONS,
            serde_json::json!({ "kind": "command", "command": "skin:cat" }),
        );
        push_pending_action(
            &PENDING_MAIN_ACTIONS,
            serde_json::json!({ "kind": "menu_action", "act": "quit" }),
        );

        // 非 main 窗口一律拒绝且绝不消耗队列
        for bad_caller in [
            "pet-menu",
            "workshop",
            "daily-report",
            "quota-widget",
            "vibe-widget",
            "cursor-studio",
            "updater",
            "perm-guide",
            "",
        ] {
            assert!(
                take_pending_actions_for(
                    bad_caller,
                    "take_pending_main_actions",
                    &PENDING_MAIN_ACTIONS
                )
                .is_err(),
                "expected caller {bad_caller:?} to be rejected"
            );
        }
        assert_eq!(PENDING_MAIN_ACTIONS.lock().unwrap().len(), 2);

        // main 一次性取走并清空，无法重放
        let got =
            take_pending_actions_for("main", "take_pending_main_actions", &PENDING_MAIN_ACTIONS)
                .expect("main must drain pending actions");
        assert_eq!(got.len(), 2);
        assert_eq!(got[0]["kind"], "command");
        assert_eq!(got[0]["command"], "skin:cat");
        assert_eq!(got[1]["kind"], "menu_action");
        assert_eq!(got[1]["act"], "quit");
        assert!(take_pending_actions_for(
            "main",
            "take_pending_main_actions",
            &PENDING_MAIN_ACTIONS
        )
        .unwrap()
        .is_empty());

        // 有界队列：超过上限丢弃最旧条目，防内存无限增长
        for i in 0..(MAX_PENDING_ACTIONS + 8) {
            push_pending_action(&PENDING_MAIN_ACTIONS, serde_json::json!({ "i": i }));
        }
        let bounded =
            take_pending_actions_for("main", "take_pending_main_actions", &PENDING_MAIN_ACTIONS)
                .unwrap();
        assert_eq!(bounded.len(), MAX_PENDING_ACTIONS);
        assert_eq!(bounded[0]["i"], 8);
    }

    #[test]
    fn pending_pet_mcp_actions_are_main_only_one_shot() {
        let _ = take_pending_actions_for(
            "main",
            "take_pending_pet_mcp_actions",
            &PENDING_PET_MCP_ACTIONS,
        );
        push_pending_action(
            &PENDING_PET_MCP_ACTIONS,
            serde_json::json!({ "action": "apply_custom_pet" }),
        );
        assert!(take_pending_actions_for(
            "pet-menu",
            "take_pending_pet_mcp_actions",
            &PENDING_PET_MCP_ACTIONS
        )
        .is_err());
        assert_eq!(PENDING_PET_MCP_ACTIONS.lock().unwrap().len(), 1);
        let got = take_pending_actions_for(
            "main",
            "take_pending_pet_mcp_actions",
            &PENDING_PET_MCP_ACTIONS,
        )
        .unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!(got[0]["action"], "apply_custom_pet");
        assert!(
            got[0].get("_token").is_none(),
            "payload must carry zero secrets"
        );
        assert!(take_pending_actions_for(
            "main",
            "take_pending_pet_mcp_actions",
            &PENDING_PET_MCP_ACTIONS
        )
        .unwrap()
        .is_empty());
    }

    #[test]
    fn pet_menu_and_mcp_pipelines_carry_no_reusable_token() {
        // High-P1：不再向事件 payload 注入任何可复用秘密；main 凭窗口身份取队列即可
        assert!(validate_pet_menu_action_payload(
            "pet-menu",
            &serde_json::json!({ "act": "autostart-nudge-dismiss" })
        )
        .is_ok());

        // Sensitive commands (quit_app / autostart) allow ONLY main and pet-menu
        assert!(is_allowed_sensitive_window("main"));
        assert!(is_allowed_sensitive_window("pet-menu"));
        for bad in [
            "workshop",
            "daily-report",
            "quota-widget",
            "vibe-widget",
            "updater",
            "",
        ] {
            assert!(!is_allowed_sensitive_window(bad));
        }
    }

    #[test]
    fn custom_pets_and_agent_api_window_guards_hold() {
        // custom_pets 命令仅允许 main 窗口
        assert!(require_main_window("main", "load_custom_pets_store").is_ok());
        for bad in ["pet-menu", "vibe-widget", "quota-widget", "updater", ""] {
            assert!(require_main_window(bad, "load_custom_pets_store").is_err());
        }
        // agent_api 命令仅允许 main / pet-menu，且返回状态永不含 token 字段
        assert!(require_sensitive_window("main", "get_agent_api_status").is_ok());
        assert!(require_sensitive_window("pet-menu", "get_agent_api_status").is_ok());
        for bad in ["vibe-widget", "quota-widget", "updater", "workshop", ""] {
            assert!(require_sensitive_window(bad, "get_agent_api_status").is_err());
        }
        let st = bridge::BridgeState::new();
        let status_json = serde_json::to_value(st.agent_api_status()).unwrap();
        assert_eq!(status_json["enabled"], false);
        assert!(status_json.get("agentToken").is_none());
        assert!(status_json.get("agent_token").is_none());
        assert!(status_json.get("token").is_none());
    }

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    #[test]
    fn secondary_snow_cannot_invoke_application_commands() {
        use tauri::test::{get_ipc_response, mock_builder, INVOKE_KEY};
        let app = mock_builder()
            .invoke_handler(restrict_snow_invokes(|_| {
                panic!("secondary invoke reached the dispatcher")
            }))
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = WebviewWindowBuilder::new(&app, snow::mirror::LABEL, WebviewUrl::default())
            .build()
            .unwrap();
        for cmd in [
            "snow_get_state",
            "snow_set_hover_hit",
            "set_snow_interactive",
            "subscribe_snow_stream",
            "switch_pet_skin",
            "prepare_windows_cursor_recovery",
        ] {
            let error = get_ipc_response(
                &window,
                tauri::webview::InvokeRequest {
                    cmd: cmd.into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: if cfg!(windows) {
                        "http://tauri.localhost"
                    } else {
                        "tauri://localhost"
                    }
                    .parse()
                    .unwrap(),
                    body: serde_json::json!({}).into(),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.into(),
                },
            )
            .unwrap_err();
            assert_eq!(error, "secondary snow is a read-only view");
        }
    }

    #[test]
    fn pet_library_ipc_rejects_stale_replacements_but_atomic_main_actions_preserve_agent_writes() {
        use serde_json::{json, Value};
        use tauri::test::{get_ipc_response, mock_builder, MockRuntime, INVOKE_KEY};

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("custom-pets.json");
        let store = Arc::new(custom_pets::CustomPetsStore::open_at(path.clone()));
        let state = Arc::new(bridge::BridgeState::with_custom_pets(store));
        let app = mock_builder()
            .manage(state.clone())
            .invoke_handler(restrict_snow_invokes(tauri::generate_handler![
                load_custom_pets_store,
                sync_custom_pets_store,
                set_active_custom_pet,
                delete_custom_pet,
                import_custom_pet,
            ]))
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = |label| {
            WebviewWindowBuilder::new(&app, label, WebviewUrl::default())
                .build()
                .unwrap()
        };
        let ipc = |webview: &tauri::WebviewWindow<MockRuntime>, cmd: &str, args: Value| {
            get_ipc_response(
                webview,
                tauri::webview::InvokeRequest {
                    cmd: cmd.into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: if cfg!(windows) {
                        "http://tauri.localhost"
                    } else {
                        "tauri://localhost"
                    }
                    .parse()
                    .unwrap(),
                    body: args.into(),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.into(),
                },
            )
            .map(|response| response.deserialize::<Value>().unwrap())
        };

        let main = window("main");
        let imported = ipc(
            &main,
            "import_custom_pet",
            json!({
                "blueprint": { "id": "desktop", "name": "Desktop" }
            }),
        )
        .unwrap();
        let old = ipc(&main, "load_custom_pets_store", json!({})).unwrap();
        assert_eq!(imported["revision"], 1);
        assert_eq!(old["revision"], imported["revision"]);

        let agent = state
            .handle_mcp_tool(
                None,
                "preview_or_apply_pet",
                &json!({
                    "mode": "apply", "blueprint": { "id": "agent", "name": "Agent" }
                }),
            )
            .unwrap();
        assert_eq!(agent["status"], "applied");
        assert_eq!(agent["revision"], 2);
        let before = std::fs::read(&path).unwrap();

        let mut replacement = json!({
            "pets": old["pets"], "activeCustomPetId": "desktop", "mergeWithDisk": false,
        });
        assert_eq!(
            ipc(&main, "sync_custom_pets_store", replacement.clone()).unwrap_err(),
            "stale_store_revision:2"
        );
        replacement["expectedRevision"] = old["revision"].clone();
        assert_eq!(
            ipc(&main, "sync_custom_pets_store", replacement).unwrap_err(),
            "stale_store_revision:2"
        );
        for label in [
            "pet-menu",
            "workshop",
            "updater",
            "snow-overlay",
            "snow-panel",
        ] {
            let non_main = window(label);
            for (cmd, args) in [
                (
                    "set_active_custom_pet",
                    json!({ "activeCustomPetId": "desktop" }),
                ),
                ("delete_custom_pet", json!({ "petId": "agent" })),
            ] {
                let error = if label.starts_with("snow-") {
                    format!("permission denied: {label} cannot invoke {cmd}")
                } else {
                    format!("unauthorized {cmd} caller: {label}")
                };
                assert_eq!(ipc(&non_main, cmd, args).unwrap_err(), error);
            }
        }
        assert_eq!(std::fs::read(&path).unwrap(), before);

        // The caller only knows the older desktop pet. Selecting it must not write
        // the caller's stale list over the more recent Agent insert.
        let selected = ipc(
            &main,
            "set_active_custom_pet",
            json!({ "activeCustomPetId": "desktop" }),
        )
        .unwrap();
        assert_eq!(selected["activeCustomPetId"], "desktop");
        assert_eq!(selected["pets"][0]["id"], "agent");
        assert_eq!(selected["pets"][1]["id"], "desktop");
        assert_eq!(selected["revision"], 3);
        assert_eq!(
            ipc(
                &main,
                "set_active_custom_pet",
                json!({ "activeCustomPetId": "missing" })
            )
            .unwrap_err(),
            "pet_not_found:missing"
        );
        assert_eq!(
            ipc(
                &main,
                "delete_custom_pet",
                json!({ "petId": "custom:desktop" })
            )
            .unwrap_err(),
            "pet_not_found:custom:desktop"
        );
        let deleted = ipc(&main, "delete_custom_pet", json!({ "petId": "desktop" })).unwrap();
        assert!(deleted["activeCustomPetId"].is_null());
        assert_eq!(deleted["pets"], json!([selected["pets"][0]]));
        assert_eq!(deleted["revision"], 4);
        assert_eq!(
            serde_json::to_value(custom_pets::CustomPetsStore::open_at(path.clone()).snapshot())
                .unwrap(),
            deleted
        );

        let mut overwrite = json!({
            "blueprint": { "id": "incoming", "name": "Agent" },
            "allowOverwrite": true,
        });
        assert_eq!(
            ipc(&main, "import_custom_pet", overwrite.clone()).unwrap_err(),
            "overwrite_target_mismatch:agent:Agent"
        );
        overwrite["expectedExistingId"] = json!("agent");
        let overwritten = ipc(&main, "import_custom_pet", overwrite).unwrap();
        assert_eq!(overwritten["revision"], 5);
        assert_eq!(overwritten["pet"]["id"], "agent");
        assert_eq!(overwritten["overwritten"], true);
    }

    #[test]
    fn obs_clipboard_and_bridge_commands_reject_snow_windows() {
        let main_only = [
            "get_obs_url",
            "get_mcp_config",
            "pick_import_file",
            "sync_bridge_state",
            "set_bridge_privacy",
        ];
        for cmd in main_only {
            assert!(require_sensitive_command(cmd, "main").is_ok(), "{cmd}");
            assert!(require_sensitive_command(cmd, "pet-menu").is_err(), "{cmd}");
            assert!(
                require_sensitive_command(cmd, "snow-overlay").is_err(),
                "{cmd}"
            );
            assert!(
                require_sensitive_command(cmd, "snow-panel").is_err(),
                "{cmd}"
            );
            for bad in ["updater", "vibe-widget", "quota-widget", "perm-guide", ""] {
                assert!(require_sensitive_command(cmd, bad).is_err(), "{cmd} {bad}");
            }
        }
        assert!(require_sensitive_command("read_clipboard_text", "main").is_ok());
        assert!(require_sensitive_command("read_clipboard_text", "pet-menu").is_ok());
        assert!(require_sensitive_command("read_clipboard_text", "snow-overlay").is_err());
        assert!(require_sensitive_command("read_clipboard_text", "snow-panel").is_err());
        for bad in ["updater", "vibe-widget", "quota-widget", "perm-guide", ""] {
            assert!(
                require_sensitive_command("read_clipboard_text", bad).is_err(),
                "{bad}"
            );
        }
    }

    #[test]
    fn capabilities_do_not_grant_process_or_autostart_to_secondary_windows() {
        let cap_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let default_raw = std::fs::read_to_string(cap_dir.join("default.json"))
            .expect("default capability file must exist");
        let default_cap: serde_json::Value =
            serde_json::from_str(&default_raw).expect("default.json must be valid JSON");
        let default_perms: Vec<&str> = default_cap
            .get("permissions")
            .and_then(|v| v.as_array())
            .expect("default.json must have permissions array")
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        for forbidden in ["process:default", "autostart:default"] {
            assert!(
                !default_perms.contains(&forbidden),
                "default.json must not grant {forbidden}"
            );
        }
        assert!(
            !default_perms
                .iter()
                .any(|p| p.starts_with("process:") || p.starts_with("autostart:")),
            "default.json must not grant any process:* or autostart:* permission"
        );

        for entry in std::fs::read_dir(&cap_dir).expect("read capabilities dir") {
            let path = entry.expect("dir entry").path();
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            let cap: serde_json::Value =
                serde_json::from_str(&std::fs::read_to_string(&path).unwrap())
                    .expect("capability json");
            let windows: Vec<&str> = cap
                .get("windows")
                .and_then(|v| v.as_array())
                .into_iter()
                .flatten()
                .filter_map(|v| v.as_str())
                .collect();
            let perms: Vec<&str> = cap
                .get("permissions")
                .and_then(|v| v.as_array())
                .into_iter()
                .flatten()
                .filter_map(|v| v.as_str())
                .collect();
            let has_secondary_window = windows.iter().any(|w| *w != "main");
            if has_secondary_window {
                assert!(
                    !perms
                        .iter()
                        .any(|p| p.starts_with("process:") || p.starts_with("autostart:")),
                    "capability {:?} must not grant process/autostart permissions to secondary windows {:?}",
                    path,
                    windows
                );
            }
        }
    }

    #[test]
    fn pet_menu_height_clamps_to_screen_work_area() {
        // Compact collapsed height (~449px with top-level Star row) passes through untouched with zero blank tail space
        assert_eq!(clamp_pet_menu_height(449.0, Some(708.0)), 449.0);
        // Collapsed height with slim autostart nudge (~487px) passes through untouched
        assert_eq!(clamp_pet_menu_height(487.0, Some(708.0)), 487.0);
        // Default initial MENU_WIN_H matches collapsed compact height with zero clipping
        assert_eq!(clamp_pet_menu_height(MENU_WIN_H, Some(708.0)), MENU_WIN_H);
        // Ultra-compact state floors cleanly at MENU_WIN_MIN_H
        assert_eq!(clamp_pet_menu_height(280.0, Some(708.0)), MENU_WIN_MIN_H);
        // Expanded drawers on a 13" MacBook (708px logical work area) stay inside screen bounds
        assert_eq!(clamp_pet_menu_height(810.0, Some(708.0)), 688.0);
        // Large monitor caps cleanly at MENU_WIN_MAX_H
        assert_eq!(clamp_pet_menu_height(900.0, Some(1080.0)), MENU_WIN_MAX_H);
        // Fallback when monitor info is unavailable
        assert_eq!(clamp_pet_menu_height(820.0, None), MENU_WIN_MAX_H);
        // Top-level github Star action remains in the pet-menu allowlist
        assert!(validate_pet_menu_action_payload(
            "pet-menu",
            &serde_json::json!({ "act": "github" })
        )
        .is_ok());
    }

    #[test]
    fn side_window_pos_places_left_of_pet_and_clamps_on_hidpi() {
        // 150% DPI 2560x1440 monitor, pet near bottom-right corner
        let (x, y) = compute_side_pos_physical(
            0.0,
            0.0,
            2560.0,
            1380.0,
            1950.0,
            820.0,
            546.0,
            507.0,
            276.0 * 1.5,
            560.0 * 1.5,
            -8.0 * 1.5,
            16.0 * 1.5,
            1.5,
        );
        assert_eq!(x, 1548); // 1950 - 414 - (-12) = 1548
        assert!(y >= 6 && y <= 1380 - 840);

        // Pet near left edge of secondary monitor at x = -1920 -> opens to the right of pet
        let (rx, _ry) = compute_side_pos_physical(
            -1920.0, 0.0, 1920.0, 1040.0, -1900.0, 500.0, 364.0, 338.0, 276.0, 560.0, -8.0, 16.0,
            1.0,
        );
        assert_eq!(rx, -1544); // -1900 + 364 + (-8) = -1544
    }

    #[test]
    fn authorized_perm_window_allowlist_restricts_privileged_ipc() {
        assert!(is_authorized_perm_window("main"));
        assert!(is_authorized_perm_window("perm-guide"));
        assert!(is_authorized_perm_window("pet-menu"));

        for denied in [
            "updater",
            "quota-widget",
            "vibe-widget",
            "vibe-card",
            "cursor-studio",
            "",
            "main ",
            "PERM-GUIDE",
        ] {
            assert!(
                !is_authorized_perm_window(denied),
                "unexpectedly authorized window label: {denied}"
            );
        }
    }

    #[test]
    fn request_input_monitoring_auth_allows_only_perm_guide_window() {
        assert!(is_authorized_tcc_reset_window("perm-guide"));
        for denied in [
            "main",
            "pet-menu",
            "updater",
            "quota-widget",
            "vibe-widget",
            "vibe-card",
            "cursor-studio",
            "workshop",
            "",
            "perm-guide ",
            "PERM-GUIDE",
        ] {
            assert!(
                !is_authorized_tcc_reset_window(denied),
                "request_input_monitoring_auth must reject window label: {denied}"
            );
        }
    }

    #[test]
    fn relaunch_single_flight_prevents_duplicate_spawn_and_resets_on_failure() {
        let flag = AtomicBool::new(false);
        let spawns = std::cell::Cell::new(0usize);
        let quits = std::cell::Cell::new(0usize);

        // 1. 首次 spawn 失败时：绝不退出当前进程，并将标志复位允许重试
        let err = execute_relaunch_single_flight(
            &flag,
            || {
                spawns.set(spawns.get() + 1);
                Err("simulated spawn failure".to_string())
            },
            || quits.set(quits.get() + 1),
        )
        .expect_err("spawn failure should propagate Err");
        assert!(err.contains("simulated spawn failure"));
        assert_eq!(spawns.get(), 1);
        assert_eq!(quits.get(), 0);
        assert!(!flag.load(Ordering::SeqCst));

        // 2. 重试成功时：启动新实例并退出当前进程，且标志保持 true 拦截后续重复触发
        let first = execute_relaunch_single_flight(
            &flag,
            || {
                spawns.set(spawns.get() + 1);
                Ok(())
            },
            || quits.set(quits.get() + 1),
        )
        .expect("relaunch should succeed");
        assert!(first);
        assert_eq!(spawns.get(), 2);
        assert_eq!(quits.get(), 1);
        assert!(flag.load(Ordering::SeqCst));

        // 3. 并发/重复调用：直接返回 Ok(false)，不再启动第二个实例或二次退出
        let second = execute_relaunch_single_flight(
            &flag,
            || {
                spawns.set(spawns.get() + 1);
                Ok(())
            },
            || quits.set(quits.get() + 1),
        )
        .expect("duplicate call should be harmless no-op");
        assert!(!second);
        assert_eq!(spawns.get(), 2);
        assert_eq!(quits.get(), 1);
    }

    #[test]
    fn companion_overlay_cannot_invoke_sensitive_or_snow_commands() {
        use tauri::test::{get_ipc_response, mock_builder, INVOKE_KEY};
        let app = mock_builder()
            .invoke_handler(restrict_snow_invokes(|_| {
                panic!("disallowed companion-overlay invoke reached dispatcher")
            }))
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = WebviewWindowBuilder::new(&app, companion::OVERLAY_LABEL, WebviewUrl::default())
            .build()
            .unwrap();
        for cmd in [
            "read_clipboard_text",
            "quit_app",
            "snow_get_state",
            "companion_set_config",
            "companion_action",
            "switch_pet_skin",
            "detect_local_model_endpoints",
            "discover_fingerprint_targets",
            "run_local_agent_fingerprint_probe",
            "analyze_pasted_fingerprint_reply",
            "run_model_fingerprint_probe",
        ] {
            let err = get_ipc_response(
                &window,
                tauri::webview::InvokeRequest {
                    cmd: cmd.into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: if cfg!(windows) {
                        "http://tauri.localhost"
                    } else {
                        "tauri://localhost"
                    }
                    .parse()
                    .unwrap(),
                    body: serde_json::json!({}).into(),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.into(),
                },
            )
            .unwrap_err();
            assert_eq!(err, format!("permission denied: companion-overlay cannot invoke {cmd}"));
        }
    }

    #[test]
    fn garden_overlay_cannot_invoke_sensitive_or_snow_commands() {
        use tauri::test::{get_ipc_response, mock_builder, INVOKE_KEY};
        let app = mock_builder()
            .invoke_handler(restrict_snow_invokes(|_| {
                panic!("disallowed garden-overlay invoke reached dispatcher")
            }))
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = WebviewWindowBuilder::new(&app, garden::OVERLAY_LABEL, WebviewUrl::default())
            .build()
            .unwrap();
        for cmd in [
            "read_clipboard_text",
            "quit_app",
            "snow_get_state",
            "companion_set_config",
            "garden_set_config",
            "garden_action",
            "switch_pet_skin",
            "detect_local_model_endpoints",
            "discover_fingerprint_targets",
            "run_local_agent_fingerprint_probe",
            "analyze_pasted_fingerprint_reply",
            "run_model_fingerprint_probe",
        ] {
            let err = get_ipc_response(
                &window,
                tauri::webview::InvokeRequest {
                    cmd: cmd.into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: if cfg!(windows) {
                        "http://tauri.localhost"
                    } else {
                        "tauri://localhost"
                    }
                    .parse()
                    .unwrap(),
                    body: serde_json::json!({}).into(),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.into(),
                },
            )
            .unwrap_err();
            assert_eq!(err, format!("permission denied: garden-overlay cannot invoke {cmd}"));
        }
    }

    #[test]
    fn fireworks_overlay_cannot_invoke_sensitive_or_control_commands() {
        use tauri::test::{get_ipc_response, mock_builder, INVOKE_KEY};
        let app = mock_builder()
            .invoke_handler(restrict_snow_invokes(|_| {
                panic!("disallowed fireworks-overlay invoke reached dispatcher")
            }))
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window =
            WebviewWindowBuilder::new(&app, fireworks::OVERLAY_LABEL, WebviewUrl::default())
                .build()
                .unwrap();
        for cmd in [
            "read_clipboard_text",
            "quit_app",
            "fireworks_launch",
            "fireworks_set_config",
            "fireworks_stop",
            "garden_set_config",
            "switch_pet_skin",
            "detect_local_model_endpoints",
            "discover_fingerprint_targets",
            "run_local_agent_fingerprint_probe",
            "analyze_pasted_fingerprint_reply",
            "run_model_fingerprint_probe",
        ] {
            let err = get_ipc_response(
                &window,
                tauri::webview::InvokeRequest {
                    cmd: cmd.into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: if cfg!(windows) {
                        "http://tauri.localhost"
                    } else {
                        "tauri://localhost"
                    }
                    .parse()
                    .unwrap(),
                    body: serde_json::json!({}).into(),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.into(),
                },
            )
            .unwrap_err();
            assert_eq!(
                err,
                format!("permission denied: fireworks-overlay cannot invoke {cmd}")
            );
        }
    }

    #[test]
    fn fullscreen_dnd_policy_defaults_and_allowlist_are_valid() {
        assert!(ALLOWED_PET_MENU_ACTIONS.contains(&"hide-fullscreen"));
        assert!(hide_on_fullscreen_enabled());
        #[cfg(target_os = "macos")]
        {
            // 免打扰开启：不进入 macOS 原生全屏空间（不含 FullScreenAuxiliary = 256）
            assert_eq!(snow_platform_mac::collection_behavior(true) & 256, 0);
            // 手动关闭免打扰：允许浮在全屏视频/全屏录屏之上（含 FullScreenAuxiliary = 256）
            assert_eq!(snow_platform_mac::collection_behavior(false) & 256, 256);
            // 录屏软件始终可采集（NSWindowSharingReadOnly = 1）
            assert_eq!(snow_platform_mac::sharing_type(false), 1);
        }
    }

    #[test]
    fn windows_webview2_args_slim_defaults_and_preserve_user_overrides() {
        let defaults = build_windows_webview2_args(None);
        assert!(defaults.contains("--renderer-process-limit=2"));
        assert!(defaults.contains("--disable-background-networking"));
        assert!(defaults.contains("--disk-cache-size=10485760"));
        assert!(!defaults.contains("--disable-gpu"));

        let custom = build_windows_webview2_args(Some("--renderer-process-limit=4 --custom-flag"));
        assert!(custom.contains("--renderer-process-limit=4"));
        assert!(!custom.contains("--renderer-process-limit=2"));
        assert!(custom.contains("--custom-flag"));
        assert!(custom.contains("--disable-extensions"));
    }
}
