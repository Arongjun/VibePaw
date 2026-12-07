// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! VibePaw 在线升级、多镜像加速回退与自动安装重启模块。

use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASE_LATEST_URL: &str =
    "https://github.com/Arongjun/VibePaw/releases/latest/download/latest.json";

/// 多线路顺序：国内镜像加速优先，GitHub 官方直连兜底
const MIRROR_PREFIXES: &[&str] = &[
    "https://gh-proxy.com/",
    "https://ghfast.top/",
    "",
];

#[derive(Clone)]
pub struct CachedUpdate {
    pub update: Update,
    pub mirror_prefix: String,
}

#[derive(Default)]
pub struct UpdaterInner {
    pub cached: Option<CachedUpdate>,
    pub last_info: Option<UpdateInfo>,
    pub installing: bool,
    pub phase: Option<String>,
    pub percent: Option<u8>,
    pub auto_check: bool,
}

#[derive(Default)]
pub struct PendingUpdate(pub Mutex<UpdaterInner>);

#[derive(Clone, Serialize)]
pub struct UpdaterSnapshot {
    pub current: String,
    pub info: Option<UpdateInfo>,
    pub installing: bool,
    pub phase: Option<String>,
    pub percent: Option<u8>,
    pub auto_check: bool,
}

#[derive(Clone, Serialize)]
pub struct UpdateInfo {
    pub available: bool,
    pub current: String,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub source: Option<String>,
    pub message: String,
}

#[derive(Clone, Serialize)]
pub struct UpdateProgress {
    pub phase: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<u8>,
    pub finished: bool,
}

fn ensure_trailing_slash(prefix: &str) -> String {
    if prefix.is_empty() || prefix.ends_with('/') {
        prefix.to_string()
    } else {
        format!("{prefix}/")
    }
}

fn strip_known_mirror(raw: &str) -> &str {
    if let Some(rest) = raw.strip_prefix("https://") {
        if let Some(idx) = rest.find("https://github.com/") {
            return &rest[idx..];
        }
    }
    raw
}

fn build_mirror_url(prefix: &str, raw: &str) -> String {
    let clean = strip_known_mirror(raw);
    if prefix.is_empty() {
        clean.to_string()
    } else {
        format!("{}{}", ensure_trailing_slash(prefix), clean)
    }
}

fn ordered_prefixes_with(preferred: Option<&str>, custom_env: Option<&str>) -> Vec<String> {
    let mut list: Vec<String> = Vec::with_capacity(MIRROR_PREFIXES.len() + 2);
    let mut push_unique = |p: String| {
        if !list.iter().any(|existing| existing == &p) {
            list.push(p);
        }
    };

    if let Some(pref) = preferred {
        push_unique(ensure_trailing_slash(pref));
    }
    if let Some(custom) = custom_env.map(str::trim).filter(|s| s.starts_with("https://")) {
        push_unique(ensure_trailing_slash(custom));
    }
    for &p in MIRROR_PREFIXES {
        push_unique(ensure_trailing_slash(p));
    }
    list
}

fn ordered_prefixes(preferred: Option<&str>) -> Vec<String> {
    let env_val = std::env::var("VIBEPAW_UPDATE_MIRROR")
        .or_else(|_| std::env::var("KEYPET_UPDATE_MIRROR"))
        .ok();
    ordered_prefixes_with(preferred, env_val.as_deref())
}

fn route_label(prefix: &str) -> String {
    if prefix.is_empty() {
        "GitHub 直连".to_string()
    } else {
        "镜像加速".to_string()
    }
}

fn classify_check_error(err: &str) -> String {
    let low = err.to_lowercase();
    if low.contains("timed out") || low.contains("timeout") {
        "连接更新服务器超时，请稍后重试".to_string()
    } else if low.contains("404")
        || low.contains("not found")
        || low.contains("could not fetch")
        || low.contains("release")
    {
        "已是最新版本（暂无线上更新包）".to_string()
    } else {
        "无法连接更新服务器，请检查网络".to_string()
    }
}

fn emit_phase(app: &AppHandle, phase: &str, percent: Option<u8>, finished: bool) {
    if let Some(pending) = app.try_state::<PendingUpdate>() {
        if let Ok(mut guard) = pending.0.lock() {
            guard.installing = !finished;
            guard.phase = Some(phase.to_string());
            if percent.is_some() {
                guard.percent = percent;
            }
        }
    }
    let _ = app.emit(
        "update-progress",
        UpdateProgress {
            phase: phase.to_string(),
            downloaded: 0,
            total: None,
            percent,
            finished,
        },
    );
}

async fn check_across_mirrors(app: &AppHandle) -> Result<(Option<CachedUpdate>, String), String> {
    let mut last_err = String::new();
    for prefix in ordered_prefixes(None) {
        let endpoint_str = build_mirror_url(&prefix, RELEASE_LATEST_URL);
        let Ok(url) = Url::parse(&endpoint_str) else {
            continue;
        };
        let updater = match app
            .updater_builder()
            .endpoints(vec![url])
            .and_then(|b| b.timeout(Duration::from_secs(6)).build())
        {
            Ok(u) => u,
            Err(e) => {
                last_err = e.to_string();
                continue;
            }
        };

        match updater.check().await {
            Ok(Some(update)) => {
                return Ok((
                    Some(CachedUpdate {
                        update,
                        mirror_prefix: prefix.clone(),
                    }),
                    prefix,
                ));
            }
            Ok(None) => {
                return Ok((None, prefix));
            }
            Err(e) => {
                last_err = e.to_string();
                eprintln!("[updater] route '{}' failed: {}", route_label(&prefix), last_err);
            }
        }
    }
    Err(if last_err.is_empty() {
        "更新器初始化失败".to_string()
    } else {
        last_err
    })
}

async fn download_with_mirrors(
    app: &AppHandle,
    base_update: &Update,
    preferred_prefix: &str,
) -> Result<Vec<u8>, String> {
    let mut last_err = String::new();
    for prefix in ordered_prefixes(Some(preferred_prefix)) {
        let dl_str = build_mirror_url(&prefix, base_update.download_url.as_str());
        let Ok(dl_url) = Url::parse(&dl_str) else {
            continue;
        };

        let mut candidate = base_update.clone();
        candidate.download_url = dl_url;
        candidate.timeout = Some(Duration::from_secs(90));

        let mut downloaded: u64 = 0;
        let app_prog = app.clone();
        let app_done = app.clone();

        match candidate
            .download(
                move |chunk, total| {
                    downloaded += chunk as u64;
                    let percent = total
                        .filter(|&t| t > 0)
                        .map(|t| ((downloaded.saturating_mul(100)) / t).min(100) as u8);
                    if let Some(pending) = app_prog.try_state::<PendingUpdate>() {
                        if let Ok(mut guard) = pending.0.lock() {
                            guard.installing = true;
                            guard.phase = Some("downloading".to_string());
                            guard.percent = percent;
                        }
                    }
                    let _ = app_prog.emit(
                        "update-progress",
                        UpdateProgress {
                            phase: "downloading".to_string(),
                            downloaded,
                            total,
                            percent,
                            finished: false,
                        },
                    );
                },
                move || {
                    if let Some(pending) = app_done.try_state::<PendingUpdate>() {
                        if let Ok(mut guard) = pending.0.lock() {
                            guard.phase = Some("downloading".to_string());
                            guard.percent = Some(100);
                        }
                    }
                    let _ = app_done.emit(
                        "update-progress",
                        UpdateProgress {
                            phase: "downloading".to_string(),
                            downloaded,
                            total: None,
                            percent: Some(100),
                            finished: false,
                        },
                    );
                },
            )
            .await
        {
            Ok(bytes) => return Ok(bytes),
            Err(e) => {
                last_err = e.to_string();
                eprintln!("[updater] download via '{}' failed: {}", dl_str, last_err);
            }
        }
    }
    Err(format!("安装包下载或校验失败: {last_err}"))
}

#[tauri::command]
pub fn get_updater_snapshot(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<UpdaterSnapshot, String> {
    let current = app.package_info().version.to_string();
    let guard = pending.0.lock().map_err(|e| e.to_string())?;
    Ok(UpdaterSnapshot {
        current,
        info: guard.last_info.clone(),
        installing: guard.installing,
        phase: guard.phase.clone(),
        percent: guard.percent,
        auto_check: guard.auto_check,
    })
}

fn open_updater_window_inner(app: &AppHandle, should_check: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("updater") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.center();
        let _ = win.set_focus();
        let _ = win.emit(
            "updater-trigger",
            serde_json::json!({ "autoCheck": should_check }),
        );
        return Ok(());
    }

    let url = if should_check {
        "updater.html?autoCheck=1"
    } else {
        "updater.html?autoCheck=0"
    };
    let win = WebviewWindowBuilder::new(app, "updater", WebviewUrl::App(url.into()))
        .title("VibePaw 软件更新")
        .inner_size(430.0, 320.0)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .skip_taskbar(true)
        .decorations(true)
        .center()
        .always_on_top(false)
        .focused(true)
        .build()
        .map_err(|e| format!("无法打开更新窗口: {e}"))?;
    let _ = win.show();
    let _ = win.set_focus();
    Ok(())
}

/// 供托盘菜单事件回调调用：切到异步工作线程创建窗口，避免 Windows WebView2 死锁。
pub fn open_updater_window_detached(app: AppHandle, auto_check: bool) {
    if let Some(pending) = app.try_state::<PendingUpdate>() {
        if let Ok(mut guard) = pending.0.lock() {
            guard.auto_check = auto_check;
        }
    }
    tauri::async_runtime::spawn(async move {
        let _ = open_updater_window_inner(&app, auto_check);
    });
}

#[tauri::command]
pub async fn open_updater_window(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
    auto_check: Option<bool>,
) -> Result<(), String> {
    let should_check = auto_check.unwrap_or(true);
    if let Ok(mut guard) = pending.0.lock() {
        guard.auto_check = should_check;
    }
    open_updater_window_inner(&app, should_check)
}

#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();

    let info = match check_across_mirrors(&app).await {
        Ok((Some(cached), prefix)) => {
            let version = cached.update.version.clone();
            let notes = cached.update.body.clone();
            let source = Some(route_label(&prefix));
            let res = UpdateInfo {
                available: true,
                current,
                version: Some(version.clone()),
                notes,
                source,
                message: format!("发现新版本 v{version}"),
            };
            if let Ok(mut guard) = pending.0.lock() {
                guard.cached = Some(cached);
                guard.last_info = Some(res.clone());
            }
            res
        }
        Ok((None, prefix)) => {
            let res = UpdateInfo {
                available: false,
                current,
                version: None,
                notes: None,
                source: Some(route_label(&prefix)),
                message: "已是最新版本".to_string(),
            };
            if let Ok(mut guard) = pending.0.lock() {
                guard.cached = None;
                guard.last_info = Some(res.clone());
            }
            res
        }
        Err(err) => {
            let res = UpdateInfo {
                available: false,
                current,
                version: None,
                notes: None,
                source: None,
                message: classify_check_error(&err),
            };
            if let Ok(mut guard) = pending.0.lock() {
                guard.last_info = Some(res.clone());
            }
            res
        }
    };

    let _ = app.emit("update-status", &info);
    Ok(info)
}

async fn resolve_cached_update(
    app: &AppHandle,
    pending: &State<'_, PendingUpdate>,
) -> Result<CachedUpdate, String> {
    if let Ok(guard) = pending.0.lock() {
        if let Some(cached) = guard.cached.clone() {
            return Ok(cached);
        }
    }
    match check_across_mirrors(app).await? {
        (Some(cached), _) => {
            if let Ok(mut guard) = pending.0.lock() {
                guard.cached = Some(cached.clone());
            }
            Ok(cached)
        }
        (None, _) => Err("当前已是最新版本".to_string()),
    }
}

fn dmg_volume_name(version: &str) -> String {
    format!("VibePaw v{version}")
}

/// 判断当前 macOS 可执行文件路径是否适合原地自动替换安装：
/// 必须位于 `.app` 包内，且不能运行在只读挂载卷（`/Volumes/`）或 AppTranslocation 沙盒路径中。
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
fn resolve_inplace_macos_bundle(exe_path: &std::path::Path) -> Option<std::path::PathBuf> {
    let raw = exe_path.to_string_lossy();
    if raw.starts_with("/Volumes/") || raw.contains("/AppTranslocation/") {
        return None;
    }
    exe_path
        .ancestors()
        .find(|p| p.extension().and_then(|s| s.to_str()) == Some("app"))
        .map(std::path::Path::to_path_buf)
}

#[cfg(target_os = "macos")]
fn relaunch_macos_bundle_and_quit(app: &AppHandle, bundle: &std::path::Path) {
    let bundle_str = bundle.to_string_lossy().to_string();
    let _ = std::process::Command::new("xattr")
        .args(["-cr", &bundle_str])
        .status();
    let _ = std::process::Command::new("/bin/sh")
        .args(["-c", "sleep 0.55; open -n \"$1\"", "_", &bundle_str])
        .spawn();
    if let Some(win) = app.get_webview_window("updater") {
        let _ = win.hide();
    }
    let quit_app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(220));
        crate::hard_quit(&quit_app);
    });
}

#[cfg(target_os = "macos")]
fn open_macos_dmg_installer(bytes: &[u8], version: &str) -> Result<(), String> {
    use std::os::unix::fs::symlink;
    use std::path::Path;
    use std::process::Command;

    let vol_name = dmg_volume_name(version);
    let mount_path = Path::new("/Volumes").join(&vol_name);
    let _ = Command::new("hdiutil")
        .args(["detach", "-quiet", "-force"])
        .arg(&mount_path)
        .status();

    let work_dir = std::env::temp_dir().join(format!("vibepaw-update-v{version}"));
    let stage_dir = work_dir.join("stage");
    let archive_path = work_dir.join(format!("VibePaw-v{version}.app.tar.gz"));
    let dmg_path = work_dir.join(format!("VibePaw-v{version}.dmg"));

    let _ = std::fs::remove_dir_all(&stage_dir);
    let _ = std::fs::remove_file(&archive_path);
    std::fs::create_dir_all(&stage_dir).map_err(|e| format!("创建临时安装目录失败: {e}"))?;

    std::fs::write(&archive_path, bytes).map_err(|e| format!("写入更新包失败: {e}"))?;

    let tar_status = Command::new("tar")
        .arg("-xzf")
        .arg(&archive_path)
        .arg("-C")
        .arg(&stage_dir)
        .status()
        .map_err(|e| format!("解压更新包失败: {e}"))?;
    if !tar_status.success() {
        return Err("解压更新包失败".to_string());
    }

    let has_app = std::fs::read_dir(&stage_dir)
        .map_err(|e| format!("读取解压目录失败: {e}"))?
        .filter_map(Result::ok)
        .any(|entry| entry.path().extension().and_then(|s| s.to_str()) == Some("app"));
    if !has_app {
        return Err("更新包中未找到应用程序".to_string());
    }

    let apps_link = stage_dir.join("Applications");
    let _ = std::fs::remove_file(&apps_link);
    symlink("/Applications", &apps_link).map_err(|e| format!("创建应用程序快捷方式失败: {e}"))?;

    let create_out = Command::new("hdiutil")
        .arg("create")
        .arg("-volname")
        .arg(&vol_name)
        .arg("-srcfolder")
        .arg(&stage_dir)
        .arg("-ov")
        .args(["-format", "UDRO"])
        .arg(&dmg_path)
        .output()
        .map_err(|e| format!("生成安装镜像失败: {e}"))?;
    let _ = std::fs::remove_dir_all(&stage_dir);
    let _ = std::fs::remove_file(&archive_path);
    if !create_out.status.success() {
        let msg = String::from_utf8_lossy(&create_out.stderr);
        return Err(format!("生成安装镜像失败: {}", msg.trim()));
    }

    let attach_out = Command::new("hdiutil")
        .args(["attach", "-autoopen"])
        .arg(&dmg_path)
        .output()
        .map_err(|e| format!("打开安装镜像失败: {e}"))?;
    if !attach_out.status.success() {
        let msg = String::from_utf8_lossy(&attach_out.stderr);
        return Err(format!("打开安装镜像失败: {}", msg.trim()));
    }

    let _ = Command::new("open").arg(&mount_path).spawn();
    let _ = Command::new("osascript")
        .args(["-e", "tell application \"Finder\" to activate"])
        .spawn();
    Ok(())
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<(), String> {
    if let Ok(mut guard) = pending.0.lock() {
        guard.installing = true;
        guard.phase = Some("downloading".to_string());
        guard.percent = Some(0);
    }

    let cached = match resolve_cached_update(&app, &pending).await {
        Ok(c) => c,
        Err(e) => {
            if let Ok(mut guard) = pending.0.lock() {
                guard.installing = false;
                guard.phase = None;
            }
            return Err(e);
        }
    };
    let bytes = match download_with_mirrors(&app, &cached.update, &cached.mirror_prefix).await {
        Ok(b) => b,
        Err(e) => {
            if let Ok(mut guard) = pending.0.lock() {
                guard.installing = false;
                guard.phase = None;
            }
            return Err(e);
        }
    };

    emit_phase(&app, "installing", Some(100), false);

    #[cfg(target_os = "macos")]
    {
        // 优先走 APFS 原子原地替换 + 自动退出并重启新版，零拖拽、绝不提示「正在使用中」
        let bundle_opt = std::env::current_exe()
            .ok()
            .and_then(|exe| resolve_inplace_macos_bundle(&exe));

        if let Some(bundle) = bundle_opt {
            let update_for_install = cached.update.clone();
            let bytes_for_install = bytes.clone();
            let inplace_res = tauri::async_runtime::spawn_blocking(move || {
                update_for_install.install(&bytes_for_install)
            })
            .await
            .map_err(|e| e.to_string())
            .and_then(|r| r.map_err(|e| e.to_string()));

            if inplace_res.is_ok() {
                if let Ok(mut guard) = pending.0.lock() {
                    guard.cached = None;
                    guard.installing = false;
                    guard.phase = Some("restarting".to_string());
                    guard.percent = Some(100);
                }
                emit_phase(&app, "restarting", Some(100), true);
                relaunch_macos_bundle_and_quit(&app, &bundle);
                return Ok(());
            } else if let Err(err) = inplace_res {
                eprintln!("[updater] macOS in-place install failed, falling back to DMG: {err}");
            }
        }

        // 兜底（如直接从只读 DMG / AppTranslocation 运行）：打开安装镜像、关闭更新窗并自动退出旧进程，
        // 既不会遮挡访达「替换」确认窗，也不会提示「项目 VibePaw 正在使用中」
        if let Err(e) = open_macos_dmg_installer(&bytes, &cached.update.version) {
            if let Ok(mut guard) = pending.0.lock() {
                guard.installing = false;
                guard.phase = None;
            }
            return Err(e);
        }
        if let Ok(mut guard) = pending.0.lock() {
            guard.cached = None;
            guard.installing = false;
            guard.phase = Some("opened".to_string());
            guard.percent = Some(100);
        }
        emit_phase(&app, "opened", Some(100), true);
        if let Some(win) = app.get_webview_window("updater") {
            let _ = win.set_always_on_top(false);
            let _ = win.hide();
        }
        let quit_app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(650));
            crate::hard_quit(&quit_app);
        });
        return Ok(());
    }

    #[cfg(not(target_os = "macos"))]
    {
        if let Err(e) = cached.update.install(&bytes) {
            if let Ok(mut guard) = pending.0.lock() {
                guard.installing = false;
                guard.phase = None;
            }
            return Err(format!("自动安装失败（如弹出系统权限确认请点击「是」）: {e}"));
        }

        if let Ok(mut guard) = pending.0.lock() {
            guard.cached = None;
            guard.installing = false;
            guard.phase = Some("restarting".to_string());
            guard.percent = Some(100);
        }

        emit_phase(&app, "restarting", Some(100), true);
        app.restart();
    }
}

fn is_allowed_external_url(url: &str) -> bool {
    if matches!(
        url,
        "https://github.com/Arongjun/VibePaw"
            | "https://github.com/Arongjun/VibePaw/releases"
            | "https://github.com/Arongjun/KeyPet"
            | "https://arongjun.github.io/VibePaw/workshop.html"
    ) {
        return true;
    }
    if let Some(code) = url.strip_prefix("https://arongjun.github.io/VibePaw/workshop.html#pet=vp1.") {
        return !code.is_empty()
            && code.len() <= 8192
            && code
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    }
    false
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    if !is_allowed_external_url(&url) {
        return Err("不允许打开该链接".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "windows")]
    {
        use windows::core::{w, HSTRING, PCWSTR};
        use windows::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let url = HSTRING::from(url);
        let result = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                &url,
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if result.0 as isize <= 32 {
            return Err("无法打开系统浏览器".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        build_mirror_url, dmg_volume_name, is_allowed_external_url, ordered_prefixes_with,
        resolve_inplace_macos_bundle,
    };
    use std::path::Path;

    #[test]
    fn dmg_volume_name_formats_version() {
        assert_eq!(dmg_volume_name("1.2.0"), "VibePaw v1.2.0");
    }

    #[test]
    fn build_mirror_url_wraps_and_deduplicates() {
        let orig = "https://github.com/Arongjun/VibePaw/releases/download/v1.2.0/VibePaw.tar.gz";
        assert_eq!(build_mirror_url("", orig), orig);
        assert_eq!(
            build_mirror_url("https://gh-proxy.com", orig),
            format!("https://gh-proxy.com/{orig}")
        );
        let wrapped = format!("https://ghfast.top/{orig}");
        assert_eq!(
            build_mirror_url("https://gh-proxy.com/", &wrapped),
            format!("https://gh-proxy.com/{orig}")
        );
        assert_eq!(build_mirror_url("", &wrapped), orig);
    }

    #[test]
    fn ordered_prefixes_prefers_route_and_keeps_direct_fallback() {
        let list = ordered_prefixes_with(Some("https://ghfast.top"), None);
        assert_eq!(list.first().map(String::as_str), Some("https://ghfast.top/"));
        assert_eq!(list.last().map(String::as_str), Some(""));
        assert_eq!(
            list.iter().filter(|p| p.as_str() == "https://ghfast.top/").count(),
            1
        );
    }

    #[test]
    fn allowed_external_urls_cover_repo_and_workshop() {
        assert!(is_allowed_external_url("https://github.com/Arongjun/VibePaw"));
        assert!(is_allowed_external_url("https://github.com/Arongjun/VibePaw/releases"));
        assert!(is_allowed_external_url("https://arongjun.github.io/VibePaw/workshop.html"));
        assert!(is_allowed_external_url(
            "https://arongjun.github.io/VibePaw/workshop.html#pet=vp1.eyJuIjoiYWJjIn0"
        ));
        assert!(!is_allowed_external_url(
            "https://arongjun.github.io/VibePaw/workshop.html#pet=vp1."
        ));
        assert!(!is_allowed_external_url(
            "https://arongjun.github.io/VibePaw/workshop.html#pet=vp1.abc?evil=1"
        ));
        assert!(!is_allowed_external_url("https://example.com/phishing"));
        assert!(!is_allowed_external_url(
            "https://github.com/Arongjun/VibePaw-extra"
        ));
    }

    #[test]
    fn resolves_inplace_macos_bundle_safely() {
        assert_eq!(
            resolve_inplace_macos_bundle(Path::new("/Applications/VibePaw.app/Contents/MacOS/VibePaw"))
                .as_deref(),
            Some(Path::new("/Applications/VibePaw.app"))
        );
        assert_eq!(
            resolve_inplace_macos_bundle(Path::new("/Volumes/VibePaw v1.4.2/VibePaw.app/Contents/MacOS/VibePaw")),
            None
        );
        assert_eq!(
            resolve_inplace_macos_bundle(Path::new(
                "/private/var/folders/xx/AppTranslocation/abc/d/VibePaw.app/Contents/MacOS/VibePaw"
            )),
            None
        );
        assert_eq!(
            resolve_inplace_macos_bundle(Path::new("/Users/dev/project/target/debug/vibepaw")),
            None
        );
    }
}
