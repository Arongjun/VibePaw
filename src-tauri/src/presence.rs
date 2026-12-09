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

fn load_settings_from(path: &std::path::Path) -> Value {
    let Ok(Some(text)) = safe_fs::read_to_string_no_symlink(path, SETTINGS_MAX_BYTES) else {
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

/// 落盘只写 `enabled` + `noticeAcked` 两个字段——`sid`/宠种/活动信息绝不写入。
fn serialize_settings(settings: &Value) -> Vec<u8> {
    serde_json::to_vec_pretty(&json!({
        "enabled": settings.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true),
        "noticeAcked": settings
            .get("noticeAcked")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
    }))
    .unwrap_or_default()
}

fn persist_settings_in(dir: &std::path::Path, settings: &Value) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("presence_mkdir: {e}"))?;
    safe_fs::ensure_secure_dir(dir).map_err(|e| format!("presence_dir_perm: {e}"))?;
    safe_fs::write_atomic_0600(&dir.join("presence.json"), &serialize_settings(settings))
        .map_err(|e| format!("presence_write: {e}"))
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

fn is_allowed_pet_kind(kind: &str) -> bool {
    ALLOWED_PET_KINDS.contains(&kind)
}

struct PresenceInner {
    settings: Value,
    sid: String,
    pet_kind: String,
    last_activity: Instant,
}

pub struct PresenceState {
    inner: Mutex<PresenceInner>,
    /// 持久化目录（生产为 `~/.config/vibepaw`）；`None` 时写盘直接报错，绝不静默。
    dir: Option<std::path::PathBuf>,
}

impl PresenceState {
    pub fn new() -> Self {
        Self::in_dir(custom_pets::config_dir().ok())
    }

    fn in_dir(dir: Option<std::path::PathBuf>) -> Self {
        let settings = dir
            .as_ref()
            .map(|d| load_settings_from(&d.join("presence.json")))
            .unwrap_or_else(default_settings);
        Self {
            inner: Mutex::new(PresenceInner {
                settings,
                sid: generate_sid(),
                pet_kind: "capybara".to_string(),
                last_activity: Instant::now(),
            }),
            dir,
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

    fn persist(&self, settings: &Value) -> Result<(), String> {
        let dir = self
            .dir
            .as_ref()
            .ok_or_else(|| "presence_config_dir: user profile unavailable".to_string())?;
        persist_settings_in(dir, settings)
    }

    /// 一键开/关：立即生效并原子写盘，返回给调用方用于广播 `presence-changed`。
    fn set_enabled(&self, enabled: bool) -> Result<PresenceSettingsDto, String> {
        let mut g = self.inner.lock().map_err(|_| "presence lock poisoned")?;
        g.settings = json!({
            "enabled": enabled,
            "noticeAcked": g
                .settings
                .get("noticeAcked")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
        });
        let dto = settings_dto(&g.settings);
        self.persist(&g.settings)?;
        Ok(dto)
    }

    /// 首启告知「知道了」：仅标记 noticeAcked，保持 enabled 不变。
    fn ack_notice(&self) -> Result<PresenceSettingsDto, String> {
        let mut g = self.inner.lock().map_err(|_| "presence lock poisoned")?;
        g.settings = json!({
            "enabled": g
                .settings
                .get("enabled")
                .and_then(|v| v.as_bool())
                .unwrap_or(true),
            "noticeAcked": true,
        });
        let dto = settings_dto(&g.settings);
        self.persist(&g.settings)?;
        Ok(dto)
    }

    /// 同步当前宠种：仅接受内置 ID 或 `custom`（自创宠统一归一，绝不泄宠名/蓝图）。
    fn set_pet_kind(&self, kind: &str) -> Result<(), String> {
        let kind = kind.trim();
        if !is_allowed_pet_kind(kind) {
            return Err("invalid_pet_kind".to_string());
        }
        let mut g = self.inner.lock().map_err(|_| "presence lock poisoned")?;
        g.pet_kind = kind.to_string();
        Ok(())
    }

    fn touch_activity(&self) -> Result<(), String> {
        let mut g = self.inner.lock().map_err(|_| "presence lock poisoned")?;
        g.last_activity = Instant::now();
        Ok(())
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
    let dto = state.set_enabled(enabled)?;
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
    let dto = state.ack_notice()?;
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
    state.set_pet_kind(&kind)
}

/// `main` 专属：键鼠活动心跳信号（前端节流 60s 调用一次即可）。
#[tauri::command]
pub fn touch_presence_activity(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, PresenceState>,
) -> Result<(), String> {
    crate::require_main_window(window.label(), "touch_presence_activity")?;
    state.touch_activity()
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

/// 服务端节拍响应的钳制解析：`nextSec`∈[30m,60m]、`sampleRate`∈[0,1]、`pauseSec`≤6h。
/// 服务端必须取得我们的信任——任何越界值都被钳回安全区间，绝不盲信。
#[derive(Debug, Default, PartialEq)]
struct ServerSchedule {
    pause_sec: Option<u64>,
    sample_rate: Option<f64>,
    next_sec: Option<u64>,
}

fn parse_server_schedule(v: &Value) -> ServerSchedule {
    ServerSchedule {
        pause_sec: v
            .get("pauseSec")
            .and_then(|x| x.as_u64())
            .map(|p| p.min(MAX_PAUSE_SEC)),
        sample_rate: v
            .get("sampleRate")
            .and_then(|x| x.as_f64())
            .map(|s| s.clamp(0.0, 1.0)),
        next_sec: v
            .get("nextSec")
            .and_then(|x| x.as_u64())
            .map(|n| n.clamp(MIN_NEXT_SEC, MAX_NEXT_SEC)),
    }
}

/// ±15% 抖动打散全机群节拍（frac∈[0,1]），下限 60s 兜底。
fn jittered_wait_sec(next_sec: u64, frac: f64) -> f64 {
    (next_sec as f64 + (frac * 0.30 - 0.15) * next_sec as f64).max(60.0)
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
                    let sched = parse_server_schedule(&v);
                    if let Some(p) = sched.pause_sec {
                        tokio::time::sleep(Duration::from_secs(p)).await;
                        continue;
                    }
                    if let Some(sr) = sched.sample_rate {
                        sample_rate = sr;
                    }
                    if let Some(n) = sched.next_sec {
                        next_sec = n;
                    }
                }
            }
        }

        tokio::time::sleep(Duration::from_secs_f64(jittered_wait_sec(
            next_sec,
            next_random_fraction(),
        )))
        .await;
    }
}

/// 在 `setup()` 中调用：注册状态并启动后台心跳任务。
pub fn spawn(app: &tauri::AppHandle) {
    let state = std::sync::Arc::new(PresenceState::new());
    app.manage(state.clone());
    tauri::async_runtime::spawn(heartbeat_loop(state));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings_of(state: &PresenceState) -> Value {
        state.snapshot().0
    }

    #[test]
    fn hb_url_is_pinned_to_https_api_vibepaw_app() {
        assert_eq!(
            PRESENCE_HB_URL,
            "https://api.vibepaw.app/api/v1/presence/hb"
        );
        assert!(PRESENCE_HB_URL.starts_with("https://"));
    }

    #[test]
    fn missing_or_corrupt_settings_file_falls_back_to_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("presence.json");

        // 文件不存在 → { enabled: true, noticeAcked: false }
        let s = load_settings_from(&path);
        assert_eq!(s, json!({ "enabled": true, "noticeAcked": false }));

        // 非法 JSON → 默认
        std::fs::write(&path, "{not json").unwrap();
        assert_eq!(
            load_settings_from(&path),
            json!({ "enabled": true, "noticeAcked": false })
        );

        // JSON 非对象 → 默认（normalize 后仍是默认值形状）
        std::fs::write(&path, "[1,2,3]").unwrap();
        assert_eq!(
            load_settings_from(&path),
            json!({ "enabled": true, "noticeAcked": false })
        );
    }

    #[test]
    fn normalize_settings_drops_extras_and_wrong_types() {
        let norm = normalize_settings(&json!({
            "enabled": false,
            "noticeAcked": true,
            "sid": "deadbeef",
            "ip": "1.2.3.4",
            "petKind": "capybara",
            "nested": { "evil": true }
        }));
        assert_eq!(norm, json!({ "enabled": false, "noticeAcked": true }));

        // 非布尔值 → 回退默认（enabled=true / noticeAcked=false）
        let norm2 = normalize_settings(&json!({ "enabled": "yes", "noticeAcked": 1 }));
        assert_eq!(norm2, json!({ "enabled": true, "noticeAcked": false }));
    }

    #[cfg(unix)]
    #[test]
    fn persisted_settings_are_0600_and_contain_no_identifiers() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let state = PresenceState::in_dir(Some(dir.path().to_path_buf()));
        state.set_enabled(false).unwrap();

        let path = dir.path().join("presence.json");
        assert!(path.is_file());
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);

        let text = std::fs::read_to_string(&path).unwrap();
        let v: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v, json!({ "enabled": false, "noticeAcked": false }));
        // 落盘只含两个开关字段——sid / petKind / 时间戳 / IP 绝不写入
        assert!(text.len() < 200);
        for leaked in ["sid", "petKind", "ip", "updatedAt", "session"] {
            assert!(!text.contains(leaked), "must not persist {leaked}");
        }
    }

    #[test]
    fn toggle_and_ack_roundtrip_across_reload() {
        let dir = tempfile::tempdir().unwrap();
        let state = PresenceState::in_dir(Some(dir.path().to_path_buf()));

        // 默认开启、未确认
        let (s0, sid0, kind0, _) = state.snapshot();
        assert_eq!(s0, json!({ "enabled": true, "noticeAcked": false }));
        assert_eq!(kind0, "capybara");

        let dto = state.set_enabled(false).unwrap();
        assert!(!dto.enabled && !dto.notice_acked);

        // ack 只标记 noticeAcked，enabled 保持不变（仍 false）
        let dto2 = state.ack_notice().unwrap();
        assert!(!dto2.enabled && dto2.notice_acked);

        // 模拟重启：新实例从同一目录重载 → 两个字段都保持
        let state2 = PresenceState::in_dir(Some(dir.path().to_path_buf()));
        let dto3 = settings_dto(&settings_of(&state2));
        assert!(!dto3.enabled && dto3.notice_acked);

        // 重启后 enabled=false 仍在
        let reloaded = PresenceState::in_dir(Some(dir.path().to_path_buf()));
        let (s3, sid3, _, _) = reloaded.snapshot();
        assert_eq!(s3["enabled"], false);
        assert_eq!(s3["noticeAcked"], true);
        // 每次启动 sid 重新生成
        assert_ne!(sid0, sid3);
    }

    #[test]
    fn sid_is_64_hex_csprng_and_unique() {
        let a = generate_sid();
        let b = generate_sid();
        assert_eq!(a.len(), 64);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert_ne!(a, b);
    }

    #[test]
    fn pet_kind_whitelist_accepts_builtins_and_custom_only() {
        for k in ["cat", "dimo", "doll", "usagi", "hellokitty", "rilakkuma", "capybara", "custom"] {
            assert!(is_allowed_pet_kind(k), "{k} should be allowed");
        }
        let state = PresenceState::in_dir(Some(tempfile::tempdir().unwrap().path().to_path_buf()));
        for k in ["MySecretPet", "我家猫", "{\"evil\":1}", "custom-pet", "", "CUSTOM", "cap ybara"] {
            assert!(state.set_pet_kind(k).is_err(), "{k} should be rejected");
        }
        state.set_pet_kind("custom").unwrap();
        assert_eq!(state.snapshot().2, "custom");
        state.set_pet_kind("doll").unwrap();
        assert_eq!(state.snapshot().2, "doll");
    }

    #[test]
    fn server_schedule_is_clamped_to_safe_ranges() {
        let s = parse_server_schedule(&json!({ "nextSec": 5, "sampleRate": -0.5, "pauseSec": 999_999 }));
        assert_eq!(s.next_sec, Some(MIN_NEXT_SEC));
        assert_eq!(s.sample_rate, Some(0.0));
        assert_eq!(s.pause_sec, Some(MAX_PAUSE_SEC));

        let s = parse_server_schedule(&json!({ "nextSec": 86_400, "sampleRate": 2.5 }));
        assert_eq!(s.next_sec, Some(MAX_NEXT_SEC));
        assert_eq!(s.sample_rate, Some(1.0));

        let s = parse_server_schedule(&json!({ "nextSec": 2700, "sampleRate": 0.25, "pauseSec": 3600 }));
        assert_eq!(s.next_sec, Some(2700));
        assert_eq!(s.sample_rate, Some(0.25));
        assert_eq!(s.pause_sec, Some(3600));

        // 非数字 / 缺失 → None（绝不造出奇怪节拍）
        let s = parse_server_schedule(&json!({ "nextSec": "fast", "sampleRate": true }));
        assert_eq!(s, ServerSchedule::default());
    }

    #[test]
    fn jittered_wait_stays_within_plus_minus_15_pct() {
        for frac in [0.0, 0.25, 0.5, 0.75, 1.0] {
            let w = jittered_wait_sec(1800, frac);
            assert!(w >= 1800.0 * 0.85 - 0.001 && w <= 1800.0 * 1.15 + 0.001);
        }
        assert_eq!(jittered_wait_sec(60, 0.0), 60.0); // 60s 下限兜底
        assert!((jittered_wait_sec(3600, 1.0) - 4140.0).abs() < 1.0);
    }

    #[test]
    fn settings_dto_serializes_camel_case() {
        let dto = settings_dto(&json!({ "enabled": false, "noticeAcked": true }));
        let v = serde_json::to_value(&dto).unwrap();
        assert_eq!(v, json!({ "enabled": false, "noticeAcked": true }));
    }

    #[test]
    fn presence_commands_restrict_caller_windows() {
        assert!(crate::require_sensitive_window("main", "set_presence_enabled").is_ok());
        assert!(crate::require_sensitive_window("pet-menu", "get_presence_settings").is_ok());
        for bad in ["updater", "vibe-widget", "perm-guide", "evil", ""] {
            assert!(crate::require_sensitive_window(bad, "set_presence_enabled").is_err());
        }
        // main 专属命令：pet-menu 也不得调用
        assert!(crate::require_main_window("pet-menu", "set_presence_pet_kind").is_err());
        assert!(crate::require_main_window("main", "touch_presence_activity").is_ok());
    }

    #[test]
    fn inactivity_pause_threshold_is_45_min() {
        assert_eq!(INACTIVITY_PAUSE_SECS, 45 * 60);
        assert_eq!(MAX_PAUSE_SEC, 21600);
    }
}
