// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! P3 — 匿名陪伴计数心跳（`api.vibepaw.app/api/v1/presence/hb`）。
//!
//! 隐私边界（如实界定，见 SECURITY.md）：
//! - A per-launch 32-byte OS CSPRNG ticket stays in memory; RNG failure stops heartbeats.
//! - POST `{ sid, petKind }` only after acknowledgement and at least 30 minutes apart.
//!   `petKind` 仅 7 款内置宠 ID 或 `"custom"`，绝不发送按键内容、IP、硬件 ID 或蓝图；
//! - `redirect::Policy::none()` + 3s 静默超时，失败绝不重试/记录；
//! - Server `sampleRate`/`pauseSec` helps limit this API's own resource use.
//! - 超过 45 分钟无键鼠活动自动暂停心跳，恢复活动后下一拍自然续上；
//! - `~/.config/vibepaw/presence.json` 走 safe_fs 0600 原子写盘，
//!   默认 `{ "enabled": true, "noticeAcked": false }`，可随时一键关闭并立即停发。

use std::future::{poll_fn, Future};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::task::Poll;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{Emitter, Manager};
use tokio::sync::Notify;

use crate::{custom_pets, plaza, safe_fs};

pub const PRESENCE_HB_URL: &str = "https://api.vibepaw.app/api/v1/presence/hb";
const HB_TIMEOUT_SECS: u64 = 3;
const MIN_HEARTBEAT_INTERVAL_SECS: u64 = 1800; // 30min
const MAX_NEXT_SEC: u64 = 3600; // 60min
const MAX_PAUSE_SEC: u64 = 21600; // 6h hard pause cap
const INACTIVITY_PAUSE_SECS: u64 = 45 * 60;
const SETTINGS_MAX_BYTES: usize = 4096;

const ALLOWED_PET_KINDS: &[&str] = &[
    "cat",
    "dimo",
    "naiwa",
    "usagi",
    "hellokitty",
    "rilakkuma",
    "capybara",
    "custom",
];

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct PresenceSettings {
    enabled: bool,
    notice_acked: bool,
}

impl PresenceSettings {
    const FIRST_RUN: Self = Self {
        enabled: true,
        notice_acked: false,
    };
    const FAIL_CLOSED: Self = Self {
        enabled: false,
        notice_acked: false,
    };
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresenceSettingsDto {
    #[serde(flatten)]
    settings: PresenceSettings,
    persist_error: bool,
}

fn load_settings_from(path: &Path) -> PresenceSettings {
    match safe_fs::read_to_string_no_symlink(path, SETTINGS_MAX_BYTES) {
        Ok(None) => PresenceSettings::FIRST_RUN,
        // Serde also accepts positional arrays for structs; only settings objects are valid.
        Ok(Some(text)) if text.trim_start().starts_with('{') => {
            serde_json::from_str(&text).unwrap_or(PresenceSettings::FAIL_CLOSED)
        }
        Ok(Some(_)) | Err(_) => PresenceSettings::FAIL_CLOSED,
    }
}

fn generate_sid(
    fill: impl FnOnce(&mut [u8]) -> Result<(), getrandom::Error>,
) -> Result<String, getrandom::Error> {
    let mut buf = [0u8; 32];
    fill(&mut buf)?;
    Ok(buf.iter().map(|b| format!("{b:02x}")).collect())
}

fn is_allowed_pet_kind(kind: &str) -> bool {
    ALLOWED_PET_KINDS.contains(&kind)
}

struct PresenceRuntime {
    settings: PresenceSettings,
    persist_error: bool,
    pet_kind: String,
    last_activity: Instant,
}

impl PresenceRuntime {
    fn dto(&self) -> PresenceSettingsDto {
        PresenceSettingsDto {
            settings: self.settings,
            persist_error: self.persist_error,
        }
    }

    fn can_send(&self) -> bool {
        self.settings.enabled
            && self.settings.notice_acked
            && self.last_activity.elapsed() <= Duration::from_secs(INACTIVITY_PAUSE_SECS)
    }
}

struct PresenceInner {
    runtime: Mutex<PresenceRuntime>,
    sid: Option<String>,
    dir: Option<PathBuf>,
    wake: Notify,
}

#[derive(Clone)]
pub struct PresenceState {
    inner: Arc<PresenceInner>,
}

impl PresenceState {
    pub fn new() -> Self {
        Self::in_dir(custom_pets::config_dir().ok(), getrandom::getrandom)
    }

    fn in_dir(
        dir: Option<PathBuf>,
        fill: impl FnOnce(&mut [u8]) -> Result<(), getrandom::Error>,
    ) -> Self {
        let settings = dir
            .as_ref()
            .map(|d| load_settings_from(&d.join("presence.json")))
            .unwrap_or(PresenceSettings::FAIL_CLOSED);
        Self {
            inner: Arc::new(PresenceInner {
                runtime: Mutex::new(PresenceRuntime {
                    settings,
                    persist_error: false,
                    pet_kind: "capybara".to_string(),
                    last_activity: Instant::now(),
                }),
                sid: generate_sid(fill).ok(),
                dir,
                wake: Notify::new(),
            }),
        }
    }

    fn runtime(&self) -> Result<std::sync::MutexGuard<'_, PresenceRuntime>, String> {
        self.inner
            .runtime
            .lock()
            .map_err(|_| "presence lock poisoned".to_string())
    }

    fn settings(&self) -> Result<PresenceSettingsDto, String> {
        Ok(self.runtime()?.dto())
    }

    fn persist(&self, settings: PresenceSettings) -> Result<(), String> {
        let dir = self
            .inner
            .dir
            .as_deref()
            .ok_or_else(|| "presence_config_dir: user profile unavailable".to_string())?;
        let bytes =
            serde_json::to_vec_pretty(&settings).map_err(|e| format!("presence_json: {e}"))?;
        safe_fs::write_atomic_0600(&dir.join("presence.json"), &bytes)
            .map_err(|e| format!("presence_write: {e}"))
    }

    fn set_enabled(&self, enabled: bool, ack_notice: bool) -> Result<PresenceSettingsDto, String> {
        self.set_enabled_with(enabled, ack_notice, |settings| self.persist(settings))
    }

    fn set_enabled_with(
        &self,
        enabled: bool,
        ack_notice: bool,
        persist: impl FnOnce(PresenceSettings) -> Result<(), String>,
    ) -> Result<PresenceSettingsDto, String> {
        let mut g = self.runtime()?;
        let next = PresenceSettings {
            enabled,
            notice_acked: g.settings.notice_acked || ack_notice,
        };
        // Disabling must stick in memory even if disk I/O fails.
        if !enabled {
            g.settings.enabled = false;
            self.inner.wake.notify_one();
        }
        if let Err(err) = persist(next) {
            if !enabled {
                g.persist_error = true;
                return Err(format!("presence_disable_not_saved: {err}"));
            }
            return Err(err);
        }
        g.settings = next;
        g.persist_error = false;
        self.inner.wake.notify_one();
        Ok(g.dto())
    }

    /// 首启告知「知道了」：仅标记 noticeAcked，保持 enabled 不变。
    fn ack_notice(&self) -> Result<PresenceSettingsDto, String> {
        let mut g = self.runtime()?;
        let next = PresenceSettings {
            notice_acked: true,
            ..g.settings
        };
        self.persist(next)?;
        g.settings = next;
        g.persist_error = false;
        self.inner.wake.notify_one();
        Ok(g.dto())
    }

    /// 同步当前宠种：仅接受内置 ID 或 `custom`（自创宠统一归一，绝不泄宠名/蓝图）。
    fn set_pet_kind(&self, kind: &str) -> Result<(), String> {
        let kind = crate::custom_pets::resolve_legacy_skin(kind.trim());
        if !is_allowed_pet_kind(kind) {
            return Err("invalid_pet_kind".to_string());
        }
        self.runtime()?.pet_kind = kind.to_string();
        Ok(())
    }

    fn touch_activity(&self) -> Result<(), String> {
        self.runtime()?.last_activity = Instant::now();
        self.inner.wake.notify_one();
        Ok(())
    }

    async fn send_if_allowed<F, T>(&self, start: impl FnOnce(String, String) -> F) -> Option<T>
    where
        F: Future<Output = T>,
    {
        let sid = self.inner.sid.as_deref()?;
        let mut start = Some(start);
        let mut attempt = None;
        // Serialize request initiation with setting changes without holding a lock across await.
        poll_fn(|cx| {
            let Ok(g) = self.runtime() else {
                return Poll::Ready(None);
            };
            if !g.can_send() {
                return Poll::Ready(None);
            }
            let future = attempt.get_or_insert_with(|| {
                Box::pin(start.take().unwrap()(sid.to_owned(), g.pet_kind.clone()))
            });
            future.as_mut().poll(cx).map(Some)
        })
        .await
    }
}

/// `main` / `pet-menu` 可读当前匿名陪伴设置（供菜单开关与首启告知胶囊渲染）。
#[tauri::command]
pub fn get_presence_settings(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, PresenceState>,
) -> Result<PresenceSettingsDto, String> {
    crate::require_sensitive_window(window.label(), "get_presence_settings")?;
    state.settings()
}

fn emit_presence_settings(app: &tauri::AppHandle, settings: PresenceSettingsDto) {
    let _ = app.emit_to("main", "presence-changed", settings);
    let _ = app.emit_to("pet-menu", "presence-changed", settings);
}

/// `main` / `pet-menu`：一键开/关匿名陪伴计数；关闭立即停发并原子写盘。
#[tauri::command]
pub fn set_presence_enabled(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, PresenceState>,
    enabled: bool,
    ack_notice: Option<bool>,
) -> Result<PresenceSettingsDto, String> {
    crate::require_sensitive_window(window.label(), "set_presence_enabled")?;
    let result = state.set_enabled(enabled, !enabled && ack_notice.unwrap_or(false));
    // Read the current runtime state for both success and a failed opt-out.
    if result.is_ok() || !enabled {
        if let Ok(dto) = state.settings() {
            emit_presence_settings(&app, dto);
        }
    }
    result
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
    emit_presence_settings(&app, dto);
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

fn next_random_fraction() -> Result<f64, getrandom::Error> {
    let mut buf = [0u8; 8];
    getrandom::getrandom(&mut buf)?;
    Ok(u64::from_le_bytes(buf) as f64 / u64::MAX as f64)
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
            .map(|n| n.clamp(MIN_HEARTBEAT_INTERVAL_SECS, MAX_NEXT_SEC)),
    }
}

fn heartbeat_wait(
    schedule: ServerSchedule,
    fallback: u64,
    fraction: f64,
    minimum: u64,
) -> Duration {
    let seconds = if let Some(pause) = schedule.pause_sec {
        pause as f64
    } else {
        let next = schedule.next_sec.unwrap_or(fallback) as f64;
        next * (0.85 + fraction * 0.30)
    };
    Duration::from_secs_f64(seconds.max(minimum as f64))
}

async fn read_heartbeat_schedule(resp: reqwest::Response) -> Result<ServerSchedule, String> {
    let bytes = plaza::read_capped_body(resp).await?;
    let doc =
        serde_json::from_slice(&bytes).map_err(|_| "invalid_heartbeat_response".to_string())?;
    Ok(parse_server_schedule(&doc))
}

async fn heartbeat_loop(state: PresenceState) {
    if state.inner.sid.is_none() {
        return;
    }
    let Ok(client) = presence_client() else {
        return;
    };
    let mut sample_rate = 1.0f64;
    loop {
        let Ok(ready) = state.runtime().map(|state| state.can_send()) else {
            return;
        };
        if !ready {
            state.inner.wake.notified().await;
            continue;
        }

        let (Ok(sample), Ok(interval), Ok(jitter)) = (
            next_random_fraction(),
            next_random_fraction(),
            next_random_fraction(),
        ) else {
            return;
        };
        let mut schedule = ServerSchedule::default();
        if sample_rate >= 1.0 || sample < sample_rate {
            schedule = state
                .send_if_allowed(|sid, pet_kind| {
                    let post = client
                        .post(PRESENCE_HB_URL)
                        .json(&json!({ "sid": sid, "petKind": pet_kind }));
                    async move {
                        let resp = post.send().await.ok()?;
                        read_heartbeat_schedule(resp).await.ok()
                    }
                })
                .await
                .flatten()
                .unwrap_or_default();
        }
        if let Some(rate) = schedule.sample_rate {
            sample_rate = rate;
        }
        let fallback = MIN_HEARTBEAT_INTERVAL_SECS
            + ((MAX_NEXT_SEC - MIN_HEARTBEAT_INTERVAL_SECS) as f64 * interval) as u64;
        tokio::time::sleep(heartbeat_wait(
            schedule,
            fallback,
            jitter,
            MIN_HEARTBEAT_INTERVAL_SECS,
        ))
        .await;
    }
}

fn manage_presence<R: tauri::Runtime>(app: &impl Manager<R>, state: &PresenceState) -> bool {
    app.manage(state.clone())
}

/// 在 `setup()` 中调用：注册状态并启动后台心跳任务。
pub fn spawn(app: &tauri::AppHandle) {
    let state = PresenceState::new();
    if manage_presence(app, &state) {
        tauri::async_runtime::spawn(heartbeat_loop(state));
    }
}

#[cfg(test)]
#[allow(unexpected_cfgs)] // Optional integration with Tauri's mock runtime.
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn open(dir: &Path) -> PresenceState {
        PresenceState::in_dir(Some(dir.to_path_buf()), getrandom::getrandom)
    }

    fn attempted_heartbeat(state: &PresenceState) -> Option<(String, String)> {
        tauri::async_runtime::block_on(state.send_if_allowed(|sid, kind| async { (sid, kind) }))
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
    fn first_run_waits_for_persisted_notice_or_stays_silent_when_disabled() {
        let dir = tempfile::tempdir().unwrap();
        let state = open(dir.path());
        let background = state.clone();
        assert_eq!(
            state.settings().unwrap().settings,
            PresenceSettings::FIRST_RUN
        );
        assert_eq!(attempted_heartbeat(&background), None);
        state.set_enabled(true, false).unwrap();
        assert_eq!(attempted_heartbeat(&background), None);
        state.ack_notice().unwrap();
        assert!(load_settings_from(&dir.path().join("presence.json")).notice_acked);
        assert!(attempted_heartbeat(&background).is_some());

        let dir = tempfile::tempdir().unwrap();
        let state = open(dir.path());
        assert_eq!(attempted_heartbeat(&state), None);
        state.set_enabled(false, false).unwrap();
        assert_eq!(attempted_heartbeat(&state), None);
        state.ack_notice().unwrap();
        assert_eq!(attempted_heartbeat(&state), None);
        assert_eq!(attempted_heartbeat(&open(dir.path())), None);
    }

    #[test]
    fn malformed_partial_or_unreadable_settings_fail_closed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("presence.json");
        for bad in [
            "{not json",
            "[true,true]",
            r#"{"noticeAcked":true}"#,
            r#"{"enabled":"yes","noticeAcked":true}"#,
        ] {
            std::fs::write(&path, bad).unwrap();
            let state = open(dir.path());
            assert_eq!(
                state.settings().unwrap().settings,
                PresenceSettings::FAIL_CLOSED
            );
            assert_eq!(attempted_heartbeat(&state), None);
        }
        std::fs::write(&path, vec![b' '; SETTINGS_MAX_BYTES + 1]).unwrap();
        assert_eq!(attempted_heartbeat(&open(dir.path())), None);
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        let unreadable = open(dir.path());
        assert_eq!(
            unreadable.settings().unwrap().settings,
            PresenceSettings::FAIL_CLOSED
        );
        assert_eq!(attempted_heartbeat(&unreadable), None);
    }

    #[test]
    fn persistence_failures_never_open_the_send_gate() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("presence.json");
        let state = open(dir.path());
        std::fs::create_dir(&path).unwrap();
        assert!(state
            .ack_notice()
            .unwrap_err()
            .starts_with("presence_write:"));
        assert_eq!(
            state.settings().unwrap().settings,
            PresenceSettings::FIRST_RUN
        );
        assert_eq!(attempted_heartbeat(&state), None);

        std::fs::remove_dir(&path).unwrap();
        state.ack_notice().unwrap();
        assert!(attempted_heartbeat(&state).is_some());
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert!(state
            .set_enabled(false, false)
            .unwrap_err()
            .starts_with("presence_disable_not_saved: presence_write:"));
        let disabled = state.settings().unwrap();
        assert!(
            !disabled.settings.enabled && disabled.settings.notice_acked && disabled.persist_error
        );
        assert_eq!(attempted_heartbeat(&state), None);
        assert!(state
            .set_enabled(true, false)
            .unwrap_err()
            .starts_with("presence_write:"));
        assert_eq!(state.settings().unwrap(), disabled);
        assert_eq!(attempted_heartbeat(&state), None);
    }

    #[test]
    fn failed_opt_out_stops_sending_but_does_not_claim_it_was_saved() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("presence.json");
        open(dir.path()).ack_notice().unwrap();
        let state = open(dir.path());
        let old_settings = load_settings_from(&path);
        assert!(old_settings.enabled && old_settings.notice_acked);
        assert!(attempted_heartbeat(&state).is_some());

        let err = state
            .set_enabled_with(false, true, |_| Err("injected write failure".into()))
            .unwrap_err();
        assert_eq!(err, "presence_disable_not_saved: injected write failure");
        assert_eq!(attempted_heartbeat(&state), None);
        assert_eq!(
            json!(state.settings().unwrap()),
            json!({ "enabled": false, "noticeAcked": true, "persistError": true })
        );
        assert_eq!(load_settings_from(&path), old_settings);
        assert!(attempted_heartbeat(&open(dir.path())).is_some());

        let saved = state.set_enabled(false, true).unwrap();
        assert_eq!(
            json!(saved),
            json!({ "enabled": false, "noticeAcked": true, "persistError": false })
        );
        assert_eq!(open(dir.path()).settings().unwrap(), saved);
        assert_eq!(attempted_heartbeat(&open(dir.path())), None);
    }

    #[test]
    fn disabling_while_a_request_is_pending_revokes_future_polls() {
        let dir = tempfile::tempdir().unwrap();
        let state = open(dir.path());
        state.ack_notice().unwrap();
        let mut polled = false;
        let mut attempt = Box::pin(state.send_if_allowed(|_, _| {
            poll_fn(|_| {
                if std::mem::replace(&mut polled, true) {
                    Poll::Ready(())
                } else {
                    Poll::Pending
                }
            })
        }));
        let mut cx = std::task::Context::from_waker(futures_util::task::noop_waker_ref());
        assert_eq!(attempt.as_mut().poll(&mut cx), Poll::Pending);
        state.set_enabled(false, false).unwrap();
        assert_eq!(attempt.as_mut().poll(&mut cx), Poll::Ready(None));
    }

    #[cfg(unix)]
    #[test]
    fn persisted_settings_are_0600_and_contain_no_identifiers() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let state = open(dir.path());
        state.set_enabled(false, false).unwrap();

        let path = dir.path().join("presence.json");
        assert!(path.is_file());
        assert_eq!(
            std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );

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
        let state = open(dir.path());
        let dto = state.set_enabled(false, false).unwrap();
        assert!(!dto.settings.enabled && !dto.settings.notice_acked);
        let dto2 = state.ack_notice().unwrap();
        assert!(!dto2.settings.enabled && dto2.settings.notice_acked);

        let reloaded = open(dir.path());
        assert_eq!(reloaded.settings().unwrap(), dto2);
        assert_ne!(state.inner.sid, reloaded.inner.sid);
        assert!(reloaded.set_enabled(true, false).unwrap().settings.enabled);
        assert_eq!(
            attempted_heartbeat(&open(dir.path())).unwrap().1,
            "capybara"
        );
    }

    // Tauri's mock runtime is opt-in upstream; use tauri/test and --cfg vibepaw_tauri_mock.
    #[cfg(vibepaw_tauri_mock)]
    #[test]
    fn tauri_extracts_the_same_presence_state_used_by_the_heartbeat() {
        let dir = tempfile::tempdir().unwrap();
        let state = open(dir.path());
        let app = tauri::test::mock_app();
        assert!(manage_presence(&app, &state));
        let ipc: tauri::State<'_, PresenceState> = app.try_state().unwrap();
        assert!(app.try_state::<Arc<PresenceState>>().is_none());
        assert_eq!(
            ipc.settings().unwrap().settings,
            PresenceSettings::FIRST_RUN
        );
        ipc.ack_notice().unwrap();
        assert!(attempted_heartbeat(&state).is_some());
        let disabled = ipc.set_enabled(false, false).unwrap();
        assert!(!disabled.settings.enabled);
        assert_eq!(state.settings().unwrap(), disabled);
        assert_eq!(attempted_heartbeat(&state), None);

        let app = tauri::test::mock_app();
        assert!(manage_presence(&app, &open(dir.path())));
        assert_eq!(
            app.try_state::<PresenceState>()
                .unwrap()
                .settings()
                .unwrap(),
            disabled
        );
    }

    #[test]
    fn sid_is_64_hex_csprng_and_unique() {
        let a = generate_sid(getrandom::getrandom).unwrap();
        let b = generate_sid(getrandom::getrandom).unwrap();
        assert_eq!(a.len(), 64);
        assert!(a
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert_ne!(a, b);
    }

    #[test]
    fn csprng_failure_does_not_create_a_ticket_or_send() {
        let dir = tempfile::tempdir().unwrap();
        open(dir.path()).ack_notice().unwrap();
        let fail_rng = |buf: &mut [u8]| {
            buf.fill(0xab);
            Err(getrandom::Error::UNSUPPORTED)
        };
        assert_eq!(generate_sid(fail_rng), Err(getrandom::Error::UNSUPPORTED));
        let state = PresenceState::in_dir(Some(dir.path().to_path_buf()), fail_rng);
        assert!(state.settings().unwrap().settings.notice_acked);
        assert!(state.inner.sid.is_none());
        assert_eq!(attempted_heartbeat(&state), None);
    }

    #[test]
    fn pet_kind_whitelist_accepts_builtins_and_custom_only() {
        for k in [
            "cat",
            "dimo",
            "naiwa",
            "usagi",
            "hellokitty",
            "rilakkuma",
            "capybara",
            "custom",
        ] {
            assert!(is_allowed_pet_kind(k), "{k} should be allowed");
        }
        let dir = tempfile::tempdir().unwrap();
        let state = open(dir.path());
        state.ack_notice().unwrap();
        for k in [
            "MySecretPet",
            "我家猫",
            "{\"evil\":1}",
            "custom-pet",
            "",
            "CUSTOM",
            "cap ybara",
        ] {
            assert!(state.set_pet_kind(k).is_err(), "{k} should be rejected");
        }
        state.set_pet_kind("custom").unwrap();
        assert_eq!(attempted_heartbeat(&state).unwrap().1, "custom");
        state.set_pet_kind("naiwa").unwrap();
        assert_eq!(attempted_heartbeat(&state).unwrap().1, "naiwa");
        // 旧版帽兜娃娃 ID 迁移为圣诞奶娃后上报
        state.set_pet_kind("doll").unwrap();
        assert_eq!(attempted_heartbeat(&state).unwrap().1, "naiwa");
    }

    #[test]
    fn server_schedule_is_clamped_to_safe_ranges() {
        let s = parse_server_schedule(
            &json!({ "nextSec": 5, "sampleRate": -0.5, "pauseSec": 999_999 }),
        );
        assert_eq!(s.next_sec, Some(MIN_HEARTBEAT_INTERVAL_SECS));
        assert_eq!(s.sample_rate, Some(0.0));
        assert_eq!(s.pause_sec, Some(MAX_PAUSE_SEC));

        let s = parse_server_schedule(&json!({ "nextSec": 86_400, "sampleRate": 2.5 }));
        assert_eq!(s.next_sec, Some(MAX_NEXT_SEC));
        assert_eq!(s.sample_rate, Some(1.0));

        let s = parse_server_schedule(
            &json!({ "nextSec": 2700, "sampleRate": 0.25, "pauseSec": 3600 }),
        );
        assert_eq!(s.next_sec, Some(2700));
        assert_eq!(s.sample_rate, Some(0.25));
        assert_eq!(s.pause_sec, Some(3600));

        // 非数字 / 缺失 → None（绝不造出奇怪节拍）
        let s = parse_server_schedule(&json!({ "nextSec": "fast", "sampleRate": true }));
        assert_eq!(s, ServerSchedule::default());
    }

    #[test]
    fn every_schedule_respects_minimum_interval_even_after_jitter() {
        let min = MIN_HEARTBEAT_INTERVAL_SECS;
        for response in [
            json!({ "pauseSec": 0, "nextSec": 10 }),
            json!({ "pauseSec": 5 }),
            json!({ "nextSec": 10 }),
            json!({}),
        ] {
            for fraction in [0.0, 0.25, 0.5, 0.75, 1.0] {
                let wait = heartbeat_wait(parse_server_schedule(&response), min, fraction, min);
                assert!(wait >= Duration::from_secs(min));
            }
        }
        for frac in [0.0, 0.25, 0.5, 0.75, 1.0] {
            let wait = heartbeat_wait(ServerSchedule::default(), 3600, frac, min);
            assert!((3060.0..=4140.0).contains(&wait.as_secs_f64()));
        }
    }

    #[test]
    fn heartbeat_rejects_oversized_length_and_chunked_responses() {
        for chunked in [false, true] {
            let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
            let addr = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let _ = stream.read(&mut [0; 1024]).unwrap();
                let size = plaza::MAX_RESPONSE_BYTES + 1;
                if chunked {
                    let _ = stream.write_all(
                        b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n",
                    );
                    for size in [size - 1, 1] {
                        let _ = write!(stream, "{size:x}\r\n{}\r\n", " ".repeat(size));
                    }
                    let _ = stream.write_all(b"0\r\n\r\n");
                } else {
                    write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {size}\r\n\r\n").unwrap();
                }
            });
            let result = tauri::async_runtime::block_on(async {
                let resp = reqwest::Client::builder()
                    .no_proxy()
                    .timeout(Duration::from_secs(3))
                    .build()
                    .unwrap()
                    .get(format!("http://{addr}/"))
                    .send()
                    .await
                    .unwrap();
                read_heartbeat_schedule(resp).await
            });
            assert_eq!(result.unwrap_err(), "response_too_large");
            server.join().unwrap();
        }
    }

    #[test]
    fn settings_dto_serializes_camel_case() {
        let dto = PresenceSettingsDto {
            settings: PresenceSettings {
                enabled: false,
                notice_acked: true,
            },
            persist_error: false,
        };
        let v = serde_json::to_value(&dto).unwrap();
        assert_eq!(
            v,
            json!({ "enabled": false, "noticeAcked": true, "persistError": false })
        );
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
