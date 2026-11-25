//! KeyPet 在线升级、多镜像加速回退、离线安装包下载与外链安全打开模块。

use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASE_LATEST_URL: &str =
    "https://github.com/Arongjun/KeyPet/releases/latest/download/latest.json";

/// 多线路顺序：国内镜像加速优先，GitHub 官方直连兜底
const MIRROR_PREFIXES: &[&str] = &[
    "https://gh-proxy.com/",
    "https://ghfast.top/",
    "https://ghproxy.net/",
    "",
];

#[derive(Clone)]
pub struct CachedUpdate {
    pub update: Update,
    pub mirror_prefix: String,
}

pub struct PendingUpdate(pub Mutex<Option<CachedUpdate>>);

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
    let env_val = std::env::var("KEYPET_UPDATE_MIRROR").ok();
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
                    let _ = app_prog.emit(
                        "update-progress",
                        UpdateProgress {
                            downloaded,
                            total,
                            percent,
                            finished: false,
                        },
                    );
                },
                move || {
                    let _ = app_done.emit(
                        "update-progress",
                        UpdateProgress {
                            downloaded,
                            total: None,
                            percent: Some(100),
                            finished: true,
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
pub async fn check_for_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();

    match check_across_mirrors(&app).await {
        Ok((Some(cached), prefix)) => {
            let version = cached.update.version.clone();
            let notes = cached.update.body.clone();
            let source = Some(route_label(&prefix));
            if let Ok(mut guard) = pending.0.lock() {
                *guard = Some(cached);
            }
            Ok(UpdateInfo {
                available: true,
                current,
                version: Some(version.clone()),
                notes,
                source,
                message: format!("发现新版本 v{version}"),
            })
        }
        Ok((None, prefix)) => {
            if let Ok(mut guard) = pending.0.lock() {
                *guard = None;
            }
            Ok(UpdateInfo {
                available: false,
                current,
                version: None,
                notes: None,
                source: Some(route_label(&prefix)),
                message: "已是最新版本".to_string(),
            })
        }
        Err(err) => Ok(UpdateInfo {
            available: false,
            current,
            version: None,
            notes: None,
            source: None,
            message: classify_check_error(&err),
        }),
    }
}

async fn resolve_cached_update(
    app: &AppHandle,
    pending: &State<'_, PendingUpdate>,
) -> Result<CachedUpdate, String> {
    if let Ok(guard) = pending.0.lock() {
        if let Some(cached) = guard.clone() {
            return Ok(cached);
        }
    }
    match check_across_mirrors(app).await? {
        (Some(cached), _) => {
            if let Ok(mut guard) = pending.0.lock() {
                *guard = Some(cached.clone());
            }
            Ok(cached)
        }
        (None, _) => Err("当前已是最新版本".to_string()),
    }
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<(), String> {
    let cached = resolve_cached_update(&app, &pending).await?;
    let bytes = download_with_mirrors(&app, &cached.update, &cached.mirror_prefix).await?;

    cached
        .update
        .install(&bytes)
        .map_err(|e| format!("自动安装失败: {e}"))?;

    if let Ok(mut guard) = pending.0.lock() {
        *guard = None;
    }
    app.restart();
}

#[tauri::command]
pub async fn download_update_package(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<String, String> {
    let cached = resolve_cached_update(&app, &pending).await?;
    let bytes = download_with_mirrors(&app, &cached.update, &cached.mirror_prefix).await?;

    let downloads_dir: PathBuf = app
        .path()
        .download_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    let _ = std::fs::create_dir_all(&downloads_dir);

    let filename = cached
        .update
        .download_url
        .path_segments()
        .and_then(|mut segs| segs.next_back())
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("KeyPet_v{}.tar.gz", cached.update.version));

    let file_path = downloads_dir.join(&filename);
    std::fs::write(&file_path, &bytes).map_err(|e| format!("保存安装包失败: {e}"))?;

    #[cfg(target_os = "macos")]
    {
        if filename.ends_with(".app.tar.gz") || filename.ends_with(".tar.gz") {
            let extract_dir = downloads_dir.join(format!("KeyPet-v{}", cached.update.version));
            let _ = std::fs::create_dir_all(&extract_dir);
            let status = std::process::Command::new("tar")
                .arg("-xzf")
                .arg(&file_path)
                .arg("-C")
                .arg(&extract_dir)
                .status();
            let app_path = extract_dir.join("KeyPet.app");
            if status.map(|s| s.success()).unwrap_or(false) && app_path.exists() {
                let _ = std::process::Command::new("open")
                    .arg("-R")
                    .arg(&app_path)
                    .spawn();
                return Ok(app_path.to_string_lossy().into_owned());
            }
        }
        let _ = std::process::Command::new("open")
            .arg("-R")
            .arg(&file_path)
            .spawn();
    }

    #[cfg(target_os = "windows")]
    {
        let select_arg = format!("/select,{}", file_path.to_string_lossy());
        let _ = std::process::Command::new("explorer")
            .arg(select_arg)
            .spawn();
    }

    Ok(file_path.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://github.com/Arongjun/KeyPet") {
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
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{build_mirror_url, ordered_prefixes_with};

    #[test]
    fn build_mirror_url_wraps_and_deduplicates() {
        let orig = "https://github.com/Arongjun/KeyPet/releases/download/v1.0.1/KeyPet.tar.gz";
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
}
