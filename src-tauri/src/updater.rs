//! KeyPet 在线升级、多镜像加速回退与自动安装重启模块。

use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State, Url};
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

fn emit_phase(app: &AppHandle, phase: &str, percent: Option<u8>, finished: bool) {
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

fn dmg_volume_name(version: &str) -> String {
    format!("KeyPet v{version}")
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

    let work_dir = std::env::temp_dir().join(format!("keypet-update-v{version}"));
    let stage_dir = work_dir.join("stage");
    let archive_path = work_dir.join(format!("KeyPet-v{version}.app.tar.gz"));
    let dmg_path = work_dir.join(format!("KeyPet-v{version}.dmg"));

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
    Ok(())
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<(), String> {
    let cached = resolve_cached_update(&app, &pending).await?;
    let bytes = download_with_mirrors(&app, &cached.update, &cached.mirror_prefix).await?;

    emit_phase(&app, "installing", Some(100), false);

    #[cfg(target_os = "macos")]
    {
        open_macos_dmg_installer(&bytes, &cached.update.version)?;
        if let Ok(mut guard) = pending.0.lock() {
            *guard = None;
        }
        emit_phase(&app, "opened", Some(100), true);
        return Ok(());
    }

    #[cfg(not(target_os = "macos"))]
    {
        cached
            .update
            .install(&bytes)
            .map_err(|e| format!("自动安装失败: {e}"))?;

        if let Ok(mut guard) = pending.0.lock() {
            *guard = None;
        }

        emit_phase(&app, "restarting", Some(100), true);
        app.restart();
    }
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
    use super::{build_mirror_url, dmg_volume_name, ordered_prefixes_with};

    #[test]
    fn dmg_volume_name_formats_version() {
        assert_eq!(dmg_volume_name("1.0.1"), "KeyPet v1.0.1");
    }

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
