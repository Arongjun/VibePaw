// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! P3 — 匿名陪伴计数心跳（`api.vibepaw.app/api/v1/presence/hb`）。
//!
//! 隐私边界（如实界定，见 SECURITY.md）：
//! - 每次应用启动用 32B OS CSPRNG 现生成短期随机票据 `sid`，仅存内存、绝不落盘；
//! - 每 30–60 分钟（服务端 `nextSec` + ±15% 抖动）POST `{ sid, petKind }`，
//!   `petKind` 仅 7 款内置宠 ID 或 `"custom"`，绝不发送按键内容、IP、硬件 ID 或蓝图；
//! - `redirect::Policy::none()` + 3s 静默超时，失败绝不重试/记录；
//! - 服务端 `sampleRate`/`pauseSec` 软熔断优先保护 dl.vibepaw.app 免费层预算；
//! - 超过 45 分钟无键鼠活动自动暂停心跳，恢复活动后下一拍自然续上；
//! - `~/.config/vibepaw/presence.json` 走 safe_fs 0600 原子写盘，
//!   默认 `{ "enabled": true, "noticeAcked": false }`，可随时一键关闭并立即停发。

use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{Emitter, Manager};

use crate::{custom_pets, safe_fs};

pub const PRESENCE_HB_URL: &str = "https://api.vibepaw.app/api/v1/presence/hb";
const HB_TIMEOUT_SECS: u64 = 3;
const MIN_NEXT_SEC: u64 = 1800; // 30min
const MAX_NEXT_SEC: u64 = 3600; // 60min
const MAX_PAUSE_SEC: u64 = 21600; // 6h hard pause cap
const INACTIVITY_PAUSE_SECS: u64 = 45 * 60;
const DISABLED_POLL_SECS: u64 = 20;
const SETTINGS_MAX_BYTES: usize = 4096;

const ALLOWED_PET_KINDS: &[&str] = &[
    "cat",
    "dimo",
    "doll",
    "usagi",
    "hellokitty",
    "rilakkuma",
    "capybara",
    "custom",
];

fn settings_path() -> std::io::Result<std::path::PathBuf> {
    Ok(custom_pets::config_dir()?.join("presence.json"))
}

fn load_settings_from_disk() -> Value {
    let Ok(path) = settings_path() else {
        return default_settings();
    };
    let Ok(Some(text)) = safe_fs::read_to_string_no_symlink(&path, SETTINGS_MAX_BYTES) else {
        return default_settings();
    };
    let Ok(v) = serde_json::from_str::<Value>(&text) else {
        return default_settings();
    };
    normalize_settings(&v)
}

fn default_settings() -> Value {
    json!({ "enabled": true, "noticeAcked": false })
}

fn normalize_settings(v: &Value) -> Value {
    json!({
        "enabled": v.get("enabled").and_then(|x| x.as_bool()).unwrap_or(true),
        "noticeAcked": v.get("noticeAcked").and_then(|x| x.as_bool()).unwrap_or(false),
    })
}

fn persist_settings(settings: &Value) -> Result<(), String> {
    let dir = custom_pets::config_dir().map_err(|e| format!("presence_config_dir: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("presence_mkdir: {e}"))?;
    safe_fs::ensure_secure_dir(&dir).map_err(|e| format!("presence_dir_perm: {e}"))?;
    let path = dir.join("presence.json");
    let bytes = serde_json::to_vec_pretty(&json!({
        "enabled": settings.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true),
        "noticeAcked": settings
            .get("noticeAcked")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
    }))
    .map_err(|e| format!("presence_serialize: {e}"))?;
    safe_fs::write_atomic_0600(&path, &bytes).map_err(|e| format!("presence_write: {e}"))
}

/// 32B OS CSPRNG → 64 位 hex 短期随机票据，仅内存持有、随进程退出销毁。
fn generate_sid() -> String {
    let mut buf = [0u8; 32];
    if getrandom::getrandom(&mut buf).is_err() {
        // CSPRNG 不可用时退回时间戳 + 进程随机源拼合（仍不含设备指纹），且不落盘。
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let pid = u128::from(std::process::id());
        return format!("{:016x}{:016x}", nanos, pid ^ nanos.rotate_left(64));
    }
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

struct PresenceInner {
    settings: Value,
    sid: String,
    pet_kind: String,
    last_activity: Instant,
}

pub struct PresenceState {
    inner: Mutex<PresenceInner>,
}

impl PresenceState {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(PresenceInner {
                settings: load_settings_from_disk(),
                sid: generate_sid(),
                pet_kind: "capybara".to_string(),
                last_activity: Instant::now(),
            }),
        }
    }

    fn snapshot(&self) -> (Value, String, String, Instant) {
        let g = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        (
            g.settings.clone(),
            g.sid.clone(),
            g.pet_kind.clone(),
            g.last_activity,
        )
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresenceSettingsDto {
    pub enabled: bool,
    pub notice_acked: bool,
}

fn settings_dto(settings: &Value) -> PresenceSettingsDto {
    PresenceSettingsDto {
        enabled: settings
            .get("enabled")
            .and_then(|v| v.as_bool())
            .unwrap_or(true),
        notice_acked: settings
            .get("noticeAcked")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
    }
}

/// `main` / `pet-menu` 可读当前匿名陪伴设置（供菜单开关与首启告知胶囊渲染）。
#[tauri::command]
pub fn get_presence_settings(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, PresenceState>,
) -> Result<PresenceSettingsDto, String> {
    crate::require_sensitive_window(window.label(), "get_presence_settings")?;
    let (settings, _, _, _) = state.snapshot();
    Ok(settings_dto(&settings))
}

/// `main` / `pet-menu`：一键开/关匿名陪伴计数；关闭立即停发并原子写盘。
#[tauri::command]
pub fn set_presence_enabled(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, PresenceState>,
    enabled: bool,
) -> Result<PresenceSettingsDto, String> {
    crate::require_sensitive_window(window.label(), "set_presence_enabled")?;
    let dto = {
        let mut g = state.inner.lock().map_err(|_| "presence lock poisoned")?;
        g.settings = json!({
            "enabled": enabled,
            "noticeAcked": g
                .settings
                .get("noticeAcked")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
        });
        let dto = settings_dto(&g.settings);
        persist_settings(&g.settings)?;
        dto
    };
    let payload = json!({ "enabled": dto.enabled, "noticeAcked": dto.notice_acked });
    let _ = app.emit_to("main", "presence-changed", &payload);
    let _ = app.emit_to("pet-menu", "presence-changed", &payload);
    Ok(dto)
}

/// `main` / `pet-menu`：首启告知胶囊「知道了」——仅标记 noticeAcked。
#[tauri::command]
pub fn ack_presence_notice(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, PresenceState>,
) -> Result<PresenceSettingsDto, String> {
    crate::require_sensitive_window(window.label(), "ack_presence_notice")?;
    let dto = {
        let mut g = state.inner.lock().map_err(|_| "presence lock poisoned")?;
        g.settings = json!({
            "enabled": g
                .settings
                .get("enabled")
                .and_then(|v| v.as_bool())
                .unwrap_or(true),
            "noticeAcked": true,
        });
        let dto = settings_dto(&g.settings);
        persist_settings(&g.settings)?;
        dto
    };
    let payload = json!({ "enabled": dto.enabled, "noticeAcked": dto.notice_acked });
    let _ = app.emit_to("main", "presence-changed", &payload);
    let _ = app.emit_to("pet-menu", "presence-changed", &payload);
    Ok(dto)
}

/// `main` 专属：换肤/领养后同步当前宠种；仅接受内置 ID 或 `custom`。
#[tauri::command]
pub fn set_presence_pet_kind(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, PresenceState>,
    kind: String,
) -> Result<(), String> {
    crate::require_main_window(window.label(), "set_presence_pet_kind")?;
    let kind = kind.trim().to_string();
    if !ALLOWED_PET_KINDS.contains(&kind.as_str()) {
        return Err("invalid_pet_kind".to_string());
    }
    let mut g = state.inner.lock().map_err(|_| "presence lock poisoned")?;
    g.pet_kind = kind;
    Ok(())
}

/// `main` 专属：键鼠活动心跳信号（前端节流 60s 调用一次即可）。
#[tauri::command]
pub fn touch_presence_activity(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, PresenceState>,
) -> Result<(), String> {
    crate::require_main_window(window.label(), "touch_presence_activity")?;
    let mut g = state.inner.lock().map_err(|_| "presence lock poisoned")?;
    g.last_activity = Instant::now();
    Ok(())
}

fn next_random_fraction() -> f64 {
    let mut buf = [0u8; 8];
    if getrandom::getrandom(&mut buf).is_err() {
        return 0.5;
    }
    u64::from_le_bytes(buf) as f64 / u64::MAX as f64
}

fn presence_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(HB_TIMEOUT_SECS))
        .timeout(Duration::from_secs(HB_TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("presence_client: {e}"))
}

/// 后台匿名心跳循环：30–60min 服务端节拍 + ±15% 抖动 + sampleRate/pauseSec 软熔断 +
/// >45min 无活动暂停 + enabled=false 立即停发。所有错误一律静默。
async fn heartbeat_loop(state: std::sync::Arc<PresenceState>) {
    let Ok(client) = presence_client() else {
        return;
    };
    let mut sample_rate = 1.0f64;
    loop {
        let (settings, sid, pet_kind, last_activity) = state.snapshot();
        let enabled = settings
            .get("enabled")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        if !enabled {
            tokio::time::sleep(Duration::from_secs(DISABLED_POLL_SECS)).await;
            continue;
        }

        // 长时间无键鼠活动 → 暂停心跳（恢复活动后由 touch_presence_activity 自然续上）。
        if last_activity.elapsed() > Duration::from_secs(INACTIVITY_PAUSE_SECS) {
            tokio::time::sleep(Duration::from_secs(DISABLED_POLL_SECS)).await;
            continue;
        }

        // 服务端 sampleRate 降采样：以 1-p 概率跳过本拍（仍按 nextSec 重新排程）。
        let mut next_sec = MIN_NEXT_SEC + ((MAX_NEXT_SEC - MIN_NEXT_SEC) as f64 * next_random_fraction()) as u64;
        if next_random_fraction() <= sample_rate {
            if let Ok(resp) = client
                .post(PRESENCE_HB_URL)
                .json(&json!({ "sid": sid, "petKind": pet_kind }))
                .send()
                .await
            {
                if let Ok(v) = resp.json::<Value>().await {
                    if let Some(p) = v.get("pauseSec").and_then(|x| x.as_u64()) {
                        tokio::time::sleep(Duration::from_secs(p.min(MAX_PAUSE_SEC))).await;
                        continue;
                    }
                    if let Some(sr) = v.get("sampleRate").and_then(|x| x.as_f64()) {
                        sample_rate = sr.clamp(0.0, 1.0);
                    }
                    if let Some(n) = v.get("nextSec").and_then(|x| x.as_u64()) {
                        next_sec = n.clamp(MIN_NEXT_SEC, MAX_NEXT_SEC);
                    }
                }
            }
        }

        // ±15% 抖动打散全机群节拍，避免同步惊群。
        let jitter = (next_random_fraction() * 0.30 - 0.15) * next_sec as f64;
        let wait = (next_sec as f64 + jitter).max(60.0);
        tokio::time::sleep(Duration::from_secs_f64(wait)).await;
    }
}

/// 在 `setup()` 中调用：注册状态并启动后台心跳任务。
pub fn spawn(app: &tauri::AppHandle) {
    let state = std::sync::Arc::new(PresenceState::new());
    app.manage(state.clone());
    tauri::async_runtime::spawn(heartbeat_loop(state));
}
