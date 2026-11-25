//! VibePaw — Lightweight 3D Desktop Typing Pet & AI Coding Companion

mod ai_monitor;
mod hit;
mod keys;
mod updater;

#[cfg(target_os = "macos")]
mod input_mac;
#[cfg(target_os = "windows")]
mod input_win;

#[cfg(target_os = "macos")]
use input_mac as input;
#[cfg(target_os = "windows")]
use input_win as input;

use ai_monitor::AiMonitorState;
use std::sync::{Arc, Mutex};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::{Emitter, Manager, Wry};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use updater::PendingUpdate;

struct TrayUi {
    tray: TrayIcon<Wry>,
    skins: Vec<(String, CheckMenuItem<Wry>)>,
    scales: Vec<(f64, CheckMenuItem<Wry>)>,
    keyboard: CheckMenuItem<Wry>,
    privacy: CheckMenuItem<Wry>,
    lock: CheckMenuItem<Wry>,
    ai_enabled: CheckMenuItem<Wry>,
    ai_menu: Submenu<Wry>,
    ai_items: Vec<(String, MenuItem<Wry>)>,
    size_menu: Submenu<Wry>,
    permission: MenuItem<Wry>,
    update_item: MenuItem<Wry>,
}

struct TrayUiState(Mutex<Option<TrayUi>>);

fn recommended_scale_for_monitor(w: f64, h: f64) -> f64 {
    let raw = ((h * 0.30 / hit::BASE_H).min(w * 0.22 / hit::BASE_W)).clamp(0.4, 1.0);
    const STEPS: [f64; 5] = [0.4, 0.5, 0.65, 0.8, 1.0];
    let mut best = 0.65;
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

/// 彻底退出：先走正常流程，兜底强制结束进程
fn hard_quit(app: &tauri::AppHandle) {
    app.exit(0);
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_millis(700));
        std::process::exit(0);
    });
}

#[tauri::command]
fn debug_shot_path() -> Option<String> {
    std::env::var("VIBEPAW_SHOT")
        .or_else(|_| std::env::var("KEYPET_SHOT"))
        .ok()
}

#[tauri::command]
fn save_frame(app: tauri::AppHandle, data: String, path: Option<String>) -> Result<(), String> {
    use base64::Engine;
    let b64 = data.split(',').nth(1).ok_or("bad data url")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| e.to_string())?;
    let path = path
        .or_else(|| {
            std::env::var("VIBEPAW_SHOT")
                .or_else(|_| std::env::var("KEYPET_SHOT"))
                .ok()
        })
        .ok_or("no path")?;
    let p = if path.starts_with('/') {
        std::path::PathBuf::from(path)
    } else {
        app.path().app_data_dir().map_err(|e| e.to_string())?.join(path)
    };
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    std::fs::write(&p, bytes).map_err(|e| e.to_string())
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

#[tauri::command]
fn sync_geometry(app: tauri::AppHandle) {
    hit::refresh(&app);
}

#[tauri::command]
fn set_hit_shape(live: bool, ellipses: Option<Vec<[f64; 4]>>, rects: Option<Vec<[f64; 4]>>) {
    hit::set_live_shape(live, ellipses.unwrap_or_default(), rects.unwrap_or_default());
}

#[tauri::command]
fn get_app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

pub fn sync_ai_tray(app: &tauri::AppHandle, statuses: &[ai_monitor::AiToolStatus]) {
    let state = app.state::<TrayUiState>();
    let Ok(guard) = state.0.lock() else {
        return;
    };
    let Some(ui) = guard.as_ref() else {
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
                if st.installed { "空闲" } else { "未检测到" }
            } else {
                st.detail.as_str()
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

#[tauri::command]
fn sync_tray_state(
    app: tauri::AppHandle,
    skin: String,
    scale: f64,
    keyboard: bool,
    privacy: bool,
    locked: bool,
    permission: bool,
    ai_enabled: Option<bool>,
    update_version: Option<String>,
    update_label: Option<String>,
) -> Result<(), String> {
    let state = app.state::<TrayUiState>();
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    let Some(ui) = guard.as_ref() else {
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
    let _ = ui.lock.set_checked(locked);
    if let Some(on) = ai_enabled {
        let _ = ui.ai_enabled.set_checked(on);
    }
    let _ = ui
        .size_menu
        .set_text(format!("大小 · {}%", (scale * 100.0).round() as i32));
    let _ = ui.permission.set_text(if permission {
        "输入监控：已授权"
    } else {
        "授予输入监控权限…"
    });
    let _ = ui.permission.set_enabled(!permission);
    if let Some(label) = update_label.filter(|s| !s.trim().is_empty()) {
        let _ = ui.update_item.set_text(label);
    } else if let Some(ver) = update_version {
        let _ = ui.update_item.set_text(format!("升级到 v{ver}…"));
    } else {
        let _ = ui.update_item.set_text("检查更新…");
    }
    Ok(())
}

#[tauri::command]
fn accessibility_trusted() -> bool {
    input::is_trusted()
}

#[tauri::command]
fn open_accessibility_settings() {
    input::open_privacy_settings();
}

#[tauri::command]
fn set_ignore_cursor(app: tauri::AppHandle, ignore: bool) -> Result<(), String> {
    hit::set_ignore(&app, ignore);
    Ok(())
}

#[tauri::command]
fn resize_window(window: tauri::Window, scale: f64) -> Result<(), String> {
    let s = scale.clamp(0.35, 2.0);
    window
        .set_size(tauri::LogicalSize::new(hit::BASE_W * s, hit::BASE_H * s))
        .map_err(|e| e.to_string())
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
fn quit_app(app: tauri::AppHandle) {
    hard_quit(&app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let ai_state = Arc::new(AiMonitorState::new());

    tauri::Builder::default()
        .manage(ai_state)
        .manage(PendingUpdate::default())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        hard_quit(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            // 退出热键：⌘⇧Q / Ctrl+Shift+Q
            if let Err(e) = app.global_shortcut().register("CommandOrControl+Shift+Q") {
                eprintln!("shortcut register failed: {e}");
            }

            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let ver = app.package_info().version.to_string();
            let header = MenuItem::with_id(app, "header:ver", format!("VibePaw v{ver}"), false, None::<&str>)?;
            let sep0 = PredefinedMenuItem::separator(app)?;

            // 宠物切换子菜单
            let cat = CheckMenuItem::with_id(app, "skin:cat", "小黑", true, false, None::<&str>)?;
            let dimo = CheckMenuItem::with_id(app, "skin:dimo", "迪莫", true, true, None::<&str>)?;
            let pet_menu = Submenu::with_items(app, "切换宠物", true, &[&cat, &dimo])?;

            // AI 对话进度子菜单
            let ai_enabled = CheckMenuItem::with_id(app, "toggle:ai", "开启 AI 进度提醒", true, true, None::<&str>)?;
            let ai_sep = PredefinedMenuItem::separator(app)?;
            let ai_agy = MenuItem::with_id(app, "ai:focus:antigravity", "○ Antigravity", true, None::<&str>)?;
            let ai_wb = MenuItem::with_id(app, "ai:focus:workbuddy", "○ WorkBuddy", true, None::<&str>)?;
            let ai_cc = MenuItem::with_id(app, "ai:focus:claude", "○ Claude Code", true, None::<&str>)?;
            let ai_codex = MenuItem::with_id(app, "ai:focus:codex", "○ Codex", true, None::<&str>)?;
            let ai_trae = MenuItem::with_id(app, "ai:focus:trae", "○ Trae", true, None::<&str>)?;
            let ai_doubao = MenuItem::with_id(app, "ai:focus:doubao", "○ 豆包", true, None::<&str>)?;
            let ai_doubao_work = MenuItem::with_id(app, "ai:focus:doubao_work", "○ 豆包工作", true, None::<&str>)?;
            let ai_menu = Submenu::with_items(
                app,
                "AI 对话进度",
                true,
                &[&ai_enabled, &ai_sep, &ai_agy, &ai_wb, &ai_cc, &ai_codex, &ai_trae, &ai_doubao, &ai_doubao_work],
            )?;

            let sep1 = PredefinedMenuItem::separator(app)?;
            let kbd = CheckMenuItem::with_id(app, "toggle:keyboard", "显示键盘", true, true, None::<&str>)?;
            let privacy = CheckMenuItem::with_id(app, "toggle:privacy", "隐私模式", true, false, None::<&str>)?;
            let lock = CheckMenuItem::with_id(app, "toggle:lock", "点击穿透", true, false, None::<&str>)?;
            let sep2 = PredefinedMenuItem::separator(app)?;

            let s40 = CheckMenuItem::with_id(app, "scale:0.4", "40%", true, false, None::<&str>)?;
            let s50 = CheckMenuItem::with_id(app, "scale:0.5", "50%", true, false, None::<&str>)?;
            let s65 = CheckMenuItem::with_id(app, "scale:0.65", "65%", true, false, None::<&str>)?;
            let s80 = CheckMenuItem::with_id(app, "scale:0.8", "80%", true, false, None::<&str>)?;
            let s100 = CheckMenuItem::with_id(app, "scale:1", "100%", true, true, None::<&str>)?;
            let s125 = CheckMenuItem::with_id(app, "scale:1.25", "125%", true, false, None::<&str>)?;
            let s150 = CheckMenuItem::with_id(app, "scale:1.5", "150%", true, false, None::<&str>)?;
            let size_menu = Submenu::with_items(
                app,
                "大小 · 100%",
                true,
                &[&s40, &s50, &s65, &s80, &s100, &s125, &s150],
            )?;
            let recenter = MenuItem::with_id(app, "action:recenter", "回到屏幕右下角", true, None::<&str>)?;

            let sep3 = PredefinedMenuItem::separator(app)?;
            let perms = MenuItem::with_id(app, "action:perms", "检查输入监控权限…", true, None::<&str>)?;
            let update_item = MenuItem::with_id(app, "action:update", "检查更新…", true, None::<&str>)?;
            let github_item = MenuItem::with_id(app, "action:github", "GitHub 主页", true, None::<&str>)?;

            let sep4 = PredefinedMenuItem::separator(app)?;
            let quit = MenuItem::with_id(app, "action:quit", "退出 VibePaw", true, Some("CmdOrCtrl+Shift+Q"))?;

            let menu = Menu::with_items(
                app,
                &[
                    &header, &sep0, &pet_menu, &ai_menu, &sep1, &kbd, &privacy, &lock,
                    &sep2, &size_menu, &recenter, &sep3, &perms, &update_item, &github_item,
                    &sep4, &quit,
                ],
            )?;

            let mut builder = TrayIconBuilder::with_id("main-tray")
                .tooltip("VibePaw")
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| {
                    let id = event.id().as_ref().to_string();
                    if id == "action:quit" {
                        hard_quit(app);
                        return;
                    }
                    if id == "action:github" {
                        let _ = updater::open_external_url("https://github.com/Arongjun/VibePaw".to_string());
                        return;
                    }
                    if id == "action:update" {
                        let st = app.state::<PendingUpdate>();
                        let auto_check = st
                            .0
                            .lock()
                            .ok()
                            .and_then(|g| g.last_info.as_ref().map(|i| !i.available))
                            .unwrap_or(true);
                        let _ = updater::open_updater_window(app.clone(), st, Some(auto_check));
                        return;
                    }
                    if let Some(tool_id) = id.strip_prefix("ai:focus:") {
                        let st = app.state::<Arc<AiMonitorState>>();
                        ai_monitor::focus_ai_tool(app.clone(), st, tool_id.to_string());
                        return;
                    }
                    let _ = app.emit("pet-command", id);
                });
            #[cfg(target_os = "macos")]
            {
                match tauri::image::Image::from_bytes(include_bytes!("../icons/tray-template.png")) {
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

            app.manage(TrayUiState(Mutex::new(Some(TrayUi {
                tray,
                skins: vec![
                    ("cat".to_string(), cat),
                    ("dimo".to_string(), dimo),
                ],
                scales: vec![
                    (0.4, s40),
                    (0.5, s50),
                    (0.65, s65),
                    (0.8, s80),
                    (1.0, s100),
                    (1.25, s125),
                    (1.5, s150),
                ],
                keyboard: kbd,
                privacy,
                lock,
                ai_enabled,
                ai_menu,
                ai_items: vec![
                    ("antigravity".to_string(), ai_agy),
                    ("workbuddy".to_string(), ai_wb),
                    ("claude".to_string(), ai_cc),
                    ("codex".to_string(), ai_codex),
                    ("trae".to_string(), ai_trae),
                    ("doubao".to_string(), ai_doubao),
                    ("doubao_work".to_string(), ai_doubao_work),
                ],
                size_menu,
                permission: perms,
                update_item,
            }))));

            // 启动即按当前屏幕可用工作区比例设定初始大小与右下角位置，避免首帧闪现大窗口
            if let Some(win) = app.get_webview_window("main") {
                let mon = win.current_monitor().ok().flatten().or_else(|| win.primary_monitor().ok().flatten());
                if let Some(m) = mon {
                    let f = m.scale_factor().max(1.0);
                    let area = m.work_area();
                    let ax = area.position.x as f64 / f;
                    let ay = area.position.y as f64 / f;
                    let aw = area.size.width as f64 / f;
                    let ah = area.size.height as f64 / f;
                    let s = recommended_scale_for_monitor(aw, ah);
                    let w = hit::BASE_W * s;
                    let h = hit::BASE_H * s;
                    let _ = win.set_size(tauri::LogicalSize::new(w, h));
                    let _ = win.set_position(tauri::LogicalPosition::new(
                        ax + (aw - w - 24.0).max(8.0),
                        ay + (ah - h - 8.0).max(8.0),
                    ));
                }
            }

            // 初始：穿透
            hit::set_ignore(app.handle(), true);
            hit::refresh(app.handle());

            // 输入监听 & 轻量 AI 对话进度监控
            input::spawn(app.handle().clone());
            ai_monitor::spawn(app.handle().clone());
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
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            accessibility_trusted,
            open_accessibility_settings,
            set_ignore_cursor,
            resize_window,
            start_drag,
            move_window,
            quit_app,
            sync_geometry,
            set_hit_shape,
            sync_tray_state,
            set_lock,
            set_menu_open,
            debug_shot_path,
            save_frame,
            get_app_version,
            updater::open_updater_window,
            updater::get_updater_snapshot,
            updater::check_for_update,
            updater::install_update,
            updater::open_external_url,
            ai_monitor::get_ai_statuses,
            ai_monitor::set_ai_monitor_enabled,
            ai_monitor::dismiss_ai_tool,
            ai_monitor::focus_ai_tool,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
