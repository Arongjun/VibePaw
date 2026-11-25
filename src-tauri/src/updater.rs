//! KeyPet 在线升级与外链安全打开模块。

use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

pub struct PendingUpdate(pub Mutex<Option<Update>>);

#[derive(Clone, Serialize)]
pub struct UpdateInfo {
    pub available: bool,
    pub current: String,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub message: String,
}

#[derive(Clone, Serialize)]
pub struct UpdateProgress {
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<u8>,
    pub finished: bool,
}

#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let updater = match app
        .updater_builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
    {
        Ok(u) => u,
        Err(e) => {
            return Ok(UpdateInfo {
                available: false,
                current,
                version: None,
                notes: None,
                message: format!("更新器未就绪: {e}"),
            });
        }
    };

    match updater.check().await {
        Ok(Some(update)) => {
            let version = update.version.clone();
            let notes = update.body.clone();
            if let Ok(mut guard) = pending.0.lock() {
                *guard = Some(update);
            }
            Ok(UpdateInfo {
                available: true,
                current,
                version: Some(version.clone()),
                notes,
                message: format!("发现新版本 v{version}"),
            })
        }
        Ok(None) => {
            if let Ok(mut guard) = pending.0.lock() {
                *guard = None;
            }
            Ok(UpdateInfo {
                available: false,
                current,
                version: None,
                notes: None,
                message: "已是最新版本".to_string(),
            })
        }
        Err(e) => {
            let err = e.to_string();
            let low = err.to_lowercase();
            // 仓库尚未发布 Release / 无 latest.json / 超时 / 离线时优雅降级提示
            let message = if low.contains("timed out") || low.contains("timeout") {
                "连接 GitHub 超时，请稍后重试".to_string()
            } else if low.contains("404")
                || low.contains("not found")
                || low.contains("could not fetch")
                || low.contains("release")
            {
                "已是最新版本（暂无线上更新包）".to_string()
            } else {
                "无法连接更新服务器，请检查网络".to_string()
            };
            Ok(UpdateInfo {
                available: false,
                current,
                version: None,
                notes: None,
                message,
            })
        }
    }
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<(), String> {
    let update = {
        let mut guard = pending.0.lock().map_err(|e| e.to_string())?;
        guard.take()
    };
    let update = match update {
        Some(u) => u,
        None => app
            .updater_builder()
            .timeout(std::time::Duration::from_secs(12))
            .build()
            .map_err(|e| e.to_string())?
            .check()
            .await
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "当前已是最新版本".to_string())?,
    };

    let mut downloaded: u64 = 0;
    let app_prog = app.clone();
    let app_done = app.clone();

    update
        .download_and_install(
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
        .map_err(|e| format!("更新安装失败: {e}"))?;

    app.restart();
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
