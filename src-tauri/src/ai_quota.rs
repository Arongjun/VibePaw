// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! AI 订阅额度管理、纯本地多账号识别、重置倒计时与「今日宜用」弹性规划引擎：
//! - **100% 纯本地只读读取**：仅扫描本机 CLI/桌面端落盘配置与会话日志，绝不发起反代、抓包或云端探测，零封号风险
//! - **多账号识别**：支持 Codex（`auth.json` JWT claims + `.codex-global-state.sqlite` 多账号 + `rate_limits` 实测）、
//!   Antigravity（`app_storage.json` + `antigravity_state.pbtxt` 多 UID + 5h 滚动用量）、Claude Code、Trae、Kiro、Cursor、Copilot
//! - **诚实展示**：有真实 `rate_limits` 或用户手动校准才展示精确百分比；未上报剩余比例的本地工具诚实标记为「本地观测」
//! - 持久化于 `~/.config/vibepaw/ai-quotas.json`

use crate::token_stats::{parse_iso8601_ms, scan_daily_tokens_in};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const WIDGET_W: f64 = 420.0;
const WIDGET_H_FULL: f64 = 544.0;
const WIDGET_H_MINI: f64 = 264.0;
const DAY_MS: u64 = 24 * 3600 * 1000;
const FIVE_HOURS_MS: u64 = 5 * 3600 * 1000;
const FOURTEEN_DAYS_MS: u64 = 14 * DAY_MS;
const SEVENTY_TWO_HOURS_MS: u64 = 72 * 3600 * 1000;
const STORE_VERSION: u32 = 4;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ResetCardConfig {
    pub enabled: bool,
    pub label: String,
    pub count: u32,
    pub expires_at_ms: Option<u64>,
    pub cooldown_until_ms: Option<u64>,
    pub cooldown_hours: u32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct QuotaWindow {
    pub label: String,
    pub remaining_pct: f64,
    pub reset_at_ms: u64,
    pub window_minutes: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct QuotaItem {
    pub id: String,
    pub provider: String,
    pub account_id: String,
    pub account_label: String,
    pub is_active: bool,
    pub name: String,
    pub plan: String,
    pub color: String,
    pub remaining_pct: f64,
    pub quota_known: bool,
    pub cycle: String, // "5h" | "daily" | "weekly" | "monthly" | "custom"
    pub window_label: String,
    pub reset_at_ms: u64,
    pub auto_reset: bool,
    pub secondary_window: Option<QuotaWindow>,
    pub reset_card: Option<ResetCardConfig>,
    pub strengths: String,
    pub source: String, // "local-live" | "local-obs" | "manual"
    pub used_today_tokens: u64,
    pub used_window_tokens: u64,
    pub used_today_usd: f64,
    pub extra_accounts_count: u32,
    pub last_seen_ms: u64,
    pub usage_detail: String,
    pub expiring_hint: String,
    pub expiring_at_ms: u64,
    pub data_origin: String, // "magpie" | "local-jsonl" | "wb-switch" | "manual"
    pub stale: bool,
    pub note: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct WidgetPrefs {
    pub auto_open: bool,
    pub always_on_top: bool,
    pub compact: bool,
    pub theme: String,
    pub opacity: u8,
    pub x: Option<f64>,
    pub y: Option<f64>,
}

impl Default for WidgetPrefs {
    fn default() -> Self {
        Self {
            auto_open: false,
            always_on_top: true,
            compact: false,
            theme: "auto".to_string(),
            opacity: 92,
            x: None,
            y: None,
        }
    }
}

pub fn sanitize_widget_theme(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "light" | "frost" => "light".to_string(),
        "dark" | "obsidian" => "dark".to_string(),
        _ => "auto".to_string(),
    }
}

pub fn sanitize_widget_opacity(raw: u8) -> u8 {
    if raw == 0 {
        92
    } else {
        raw.clamp(65, 100)
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct QuotaStore {
    pub version: u32,
    pub widget: WidgetPrefs,
    pub items: Vec<QuotaItem>,
    pub hidden_ids: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct QuotaRecommendation {
    pub primary_id: String,
    pub primary_name: String,
    pub urgency: String, // "urgent" | "good" | "low"
    pub headline: String,
    pub reason: String,
    pub secondary_tip: String,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct QuotaDashboard {
    pub now_ms: u64,
    pub items: Vec<QuotaItem>,
    pub discovered_extras: Vec<QuotaItem>,
    pub recommendation: QuotaRecommendation,
    pub widget: WidgetPrefs,
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
fn user_home() -> Option<PathBuf> {
    static PROFILE: std::sync::OnceLock<tempfile::TempDir> = std::sync::OnceLock::new();
    Some(
        PROFILE
            .get_or_init(|| tempfile::tempdir().unwrap())
            .path()
            .to_owned(),
    )
}

#[cfg(all(not(test), target_os = "windows"))]
fn user_home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

#[cfg(all(not(test), not(target_os = "windows")))]
fn user_home() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

#[cfg(any(target_os = "windows", test))]
fn same_windows_path(a: &Path, b: &Path) -> bool {
    let norm = |p: &Path| {
        p.to_string_lossy()
            .replace('/', "\\")
            .trim_end_matches('\\')
            .to_ascii_lowercase()
    };
    let na = norm(a);
    !na.is_empty() && na == norm(b)
}

fn store_path(home: &Path) -> PathBuf {
    home.join(".config").join("vibepaw").join("ai-quotas.json")
}

fn app_support_candidates(home: &Path) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "macos")]
    {
        dirs.push(home.join("Library").join("Application Support"));
    }
    #[cfg(target_os = "windows")]
    {
        // A redirected roaming folder belongs to the signed-in Windows profile.
        if std::env::var_os("USERPROFILE")
            .is_some_and(|profile| same_windows_path(Path::new(&profile), home))
        {
            if let Some(appdata) = std::env::var_os("APPDATA") {
                dirs.push(PathBuf::from(appdata));
            }
        }
        dirs.push(home.join("AppData").join("Roaming"));
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        dirs.push(home.join(".config"));
    }
    // 兼容单元测试在非 macOS/任意临时根目录构造的 macOS 目录结构
    let mac_fallback = home.join("Library").join("Application Support");
    if !dirs.contains(&mac_fallback) {
        dirs.push(mac_fallback);
    }
    dirs
}

fn find_app_support_sub(home: &Path, rel: &str) -> Option<PathBuf> {
    for base in app_support_candidates(home) {
        let p = base.join(rel);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

fn cycle_duration_ms(cycle: &str) -> u64 {
    match cycle {
        "5h" => FIVE_HOURS_MS,
        "daily" => DAY_MS,
        "weekly" => 7 * DAY_MS,
        "monthly" => 30 * DAY_MS,
        _ => DAY_MS,
    }
}

pub fn default_store(_now: u64) -> QuotaStore {
    QuotaStore {
        version: STORE_VERSION,
        widget: WidgetPrefs::default(),
        items: Vec::new(),
        hidden_ids: Vec::new(),
    }
}

fn is_v1_dummy_seed(item: &QuotaItem) -> bool {
    if item.source == "local-est" {
        return true;
    }
    item.source == "manual"
        && item.id == "cursor"
        && (item.remaining_pct - 64.0).abs() < 0.01
        && item.note.contains("点击右侧编辑可填账单日剩余天数")
}

fn load_or_init_store(home: &Path, now: u64) -> Result<QuotaStore, String> {
    let raw = match std::fs::read_to_string(store_path(home)) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let store = default_store(now);
            write_store(home, &store)?;
            return Ok(store);
        }
        Err(e) => return Err(format!("无法读取额度设置: {e}")),
    };
    let mut parsed: QuotaStore =
        serde_json::from_str(&raw).map_err(|e| format!("额度设置格式错误: {e}"))?;
    if parsed.version < STORE_VERSION {
        parsed.items.retain(|it| {
            if is_v1_dummy_seed(it) {
                return false;
            }
            let has_manual_rc = it.data_origin != "magpie"
                && it.reset_card.as_ref().map(|rc| rc.enabled).unwrap_or(false);
            it.source == "manual" || has_manual_rc
        });
        for it in &mut parsed.items {
            if it.provider.is_empty() {
                it.provider = infer_provider_from_id(&it.id);
            }
            if it.source == "manual" {
                it.quota_known = true;
                if it.data_origin.is_empty() {
                    it.data_origin = "manual".into();
                }
            }
        }
        parsed.version = STORE_VERSION;
        write_store(home, &parsed)?;
    }
    parsed.widget.theme = sanitize_widget_theme(&parsed.widget.theme);
    parsed.widget.opacity = sanitize_widget_opacity(parsed.widget.opacity);
    Ok(parsed)
}

// A separate lock file survives atomic replacement of the JSON file. All desktop
// instances take this lock before loading a store they may initialize or update.
fn lock_store(home: &Path) -> Result<std::fs::File, String> {
    let path = store_path(home).with_extension("lock");
    std::fs::create_dir_all(path.parent().ok_or("invalid store path")?)
        .map_err(|e| e.to_string())?;
    let lock = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    fs2::FileExt::lock_exclusive(&lock).map_err(|e| e.to_string())?;
    Ok(lock)
}

fn write_store(home: &Path, store: &QuotaStore) -> Result<(), String> {
    let p = store_path(home);
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let mut tmp = tempfile::NamedTempFile::new_in(p.parent().ok_or("invalid store path")?)
        .map_err(|e| e.to_string())?;
    serde_json::to_writer_pretty(tmp.as_file_mut(), store).map_err(|e| e.to_string())?;
    tmp.as_file().sync_all().map_err(|e| e.to_string())?;
    tmp.persist(p).map_err(|e| e.to_string())?;
    Ok(())
}

fn infer_provider_from_id(id: &str) -> String {
    let base = id.split("::").next().unwrap_or(id).to_lowercase();
    match base.as_str() {
        "codex" | "antigravity" | "claude" | "cursor" | "trae" | "trae-cn" | "trae-global"
        | "kiro" | "copilot" | "github-copilot" | "workbuddy" | "workbuddy-ai" | "devin"
        | "doubao" | "doubao_work" | "deepseek_harness" => {
            if base.starts_with("trae") {
                "trae".to_string()
            } else if base.starts_with("workbuddy") {
                "workbuddy".to_string()
            } else if base == "github-copilot" {
                "copilot".to_string()
            } else if base.starts_with("doubao") {
                "doubao".to_string()
            } else {
                base
            }
        }
        _ => "custom".to_string(),
    }
}

fn file_modified_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn window_label_from_minutes(mins: u64) -> String {
    if mins == 0 {
        String::new()
    } else if mins <= 360 {
        format!("{}h 窗", (mins / 60).max(1))
    } else if mins <= 1500 {
        "24h 窗".into()
    } else if mins >= 7200 {
        format!("{}天窗", mins / 1440)
    } else {
        format!("{}h 窗", mins / 60)
    }
}

fn open_sqlite_readonly(path: &Path) -> Option<Connection> {
    if !path.is_file() {
        return None;
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(path, flags).ok()?;
    let _ = conn.busy_timeout(Duration::from_millis(200));
    Some(conn)
}

#[derive(Debug, Clone, PartialEq)]
pub struct CodexRateSnapshot {
    pub remaining_pct: f64,
    pub reset_at_ms: u64,
    pub window_minutes: u64,
    pub window_label: String,
    pub plan_type: String,
    pub secondary: Option<QuotaWindow>,
    pub observed_ms: u64,
}

#[derive(Debug, Default)]
struct CodexJwtIdentity {
    email: String,
    plan_type: String,
    account_id: String,
    org_title: String,
}

#[derive(Deserialize)]
struct NarrowIdTokenClaims {
    #[serde(default)]
    email: Option<String>,
    #[serde(default, rename = "https://api.openai.com/auth")]
    auth: Option<NarrowOpenAiAuth>,
}

#[derive(Deserialize)]
struct NarrowOpenAiAuth {
    #[serde(default)]
    chatgpt_plan_type: Option<String>,
    #[serde(default)]
    chatgpt_account_id: Option<String>,
    #[serde(default)]
    organizations: Vec<NarrowOpenAiOrg>,
}

#[derive(Deserialize)]
struct NarrowOpenAiOrg {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    is_default: Option<bool>,
}

/// 离线仅解码 JWT 的 Payload 非敏感账号字段，不保留、不传输任何 token 原文
fn decode_codex_id_claims(id_token: &str) -> Option<CodexJwtIdentity> {
    let payload_b64 = id_token.split('.').nth(1)?.trim_end_matches('=');
    let raw = URL_SAFE_NO_PAD.decode(payload_b64.as_bytes()).ok()?;
    let claims: NarrowIdTokenClaims = serde_json::from_slice(&raw).ok()?;
    let auth = claims.auth;
    let org_title = auth
        .as_ref()
        .and_then(|a| {
            a.organizations
                .iter()
                .find(|o| o.is_default == Some(true))
                .or_else(|| a.organizations.first())
                .and_then(|o| o.title.clone())
        })
        .unwrap_or_default();
    Some(CodexJwtIdentity {
        email: claims.email.unwrap_or_default(),
        plan_type: auth
            .as_ref()
            .and_then(|a| a.chatgpt_plan_type.clone())
            .unwrap_or_default(),
        account_id: auth
            .as_ref()
            .and_then(|a| a.chatgpt_account_id.clone())
            .unwrap_or_default(),
        org_title,
    })
}

fn parse_rate_window(w: &Value, fallback_label: &str) -> Option<QuotaWindow> {
    if !w.is_object() {
        return None;
    }
    let used = w.get("used_percent").and_then(|x| x.as_f64())?;
    let resets_raw = w.get("resets_at").and_then(|x| x.as_u64()).unwrap_or(0);
    let resets_ms = if resets_raw > 10_000_000_000 {
        resets_raw
    } else {
        resets_raw.saturating_mul(1000)
    };
    let mins = w.get("window_minutes").and_then(|x| x.as_u64()).unwrap_or(0);
    let wl = window_label_from_minutes(mins);
    Some(QuotaWindow {
        label: if wl.is_empty() {
            fallback_label.to_string()
        } else {
            wl
        },
        remaining_pct: (100.0 - used).clamp(0.0, 100.0),
        reset_at_ms: resets_ms,
        window_minutes: mins,
    })
}

/// 扫描 Codex 本地会话 JSONL 中最新的完整 `payload.rate_limits`（含未过期/已到期窗口与次窗口）。
fn parse_latest_codex_rate_limit_full(home: &Path) -> Option<CodexRateSnapshot> {
    let sessions_dir = home.join(".codex").join("sessions");
    if !sessions_dir.is_dir() {
        return None;
    }
    let mut files: Vec<(u64, PathBuf)> = Vec::new();
    collect_recent_jsonl(&sessions_dir, 5, &mut files);
    files.sort_by(|a, b| b.0.cmp(&a.0));

    let mut best: Option<(u64, CodexRateSnapshot)> = None;
    for (file_mtime, path) in files.into_iter().take(25) {
        let Ok(file) = File::open(&path) else {
            continue;
        };
        for line in BufReader::new(file).lines().map_while(Result::ok) {
            if !line.contains("\"rate_limits\"") || line.contains("\"rate_limits\":null") {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let Some(rl) = v
                .get("payload")
                .and_then(|p| p.get("rate_limits"))
                .filter(|x| x.is_object())
            else {
                continue;
            };
            let primary = rl
                .get("primary")
                .and_then(|w| parse_rate_window(w, "主窗"));
            let secondary = rl
                .get("secondary")
                .and_then(|w| parse_rate_window(w, "次窗"));
            let Some(main_win) = primary.clone().or_else(|| secondary.clone()) else {
                continue;
            };
            let sec_win = if primary.is_some() { secondary } else { None };
            let ts = v
                .get("timestamp")
                .and_then(|x| x.as_str())
                .and_then(parse_iso8601_ms)
                .unwrap_or(file_mtime);
            let plan_type = rl
                .get("plan_type")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let snap = CodexRateSnapshot {
                remaining_pct: main_win.remaining_pct,
                reset_at_ms: main_win.reset_at_ms,
                window_minutes: main_win.window_minutes,
                window_label: main_win.label,
                plan_type,
                secondary: sec_win,
                observed_ms: ts,
            };
            if best.as_ref().map(|b| ts >= b.0).unwrap_or(true) {
                best = Some((ts, snap));
            }
        }
        if best.is_some() {
            return best.map(|b| b.1);
        }
    }
    None
}

/// 扫描 Codex 本地最近会话 JSONL 中最新的未过期 `payload.rate_limits` 快照。
#[cfg_attr(not(test), allow(dead_code))]
pub fn parse_latest_codex_rate_limit(home: &Path, now: u64) -> Option<CodexRateSnapshot> {
    parse_latest_codex_rate_limit_full(home).filter(|s| s.reset_at_ms > now)
}

fn collect_recent_jsonl(dir: &Path, depth: usize, out: &mut Vec<(u64, PathBuf)>) {
    if depth == 0 || !dir.is_dir() {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for ent in rd.flatten() {
        let p = ent.path();
        if p.is_dir() {
            collect_recent_jsonl(&p, depth - 1, out);
        } else if p.extension().and_then(|s| s.to_str()) == Some("jsonl") {
            out.push((file_modified_ms(&p), p));
        }
    }
}

fn format_plan_badge(raw: &str) -> String {
    match raw.trim().to_lowercase().as_str() {
        "pro" => "Pro".into(),
        "plus" => "Plus".into(),
        "team" => "Team".into(),
        "enterprise" => "Enterprise".into(),
        "free" => "Free".into(),
        "max" => "Max".into(),
        "" => String::new(),
        other => {
            let mut ch = other.chars();
            match ch.next() {
                Some(first) => format!("{}{}", first.to_uppercase(), ch.as_str()),
                None => String::new(),
            }
        }
    }
}

fn scan_codex_window_tokens(home: &Path, cutoff_ms: u64) -> (u64, u64) {
    let sessions_dir = home.join(".codex").join("sessions");
    if !sessions_dir.is_dir() {
        return (0, 0);
    }
    let mut files = Vec::new();
    collect_recent_jsonl(&sessions_dir, 5, &mut files);
    let mut total = 0u64;
    let mut earliest = u64::MAX;
    for (mt, path) in files {
        if mt < cutoff_ms {
            continue;
        }
        let Ok(file) = File::open(&path) else {
            continue;
        };
        for line in BufReader::new(file).lines().map_while(Result::ok) {
            if !line.contains("token_usage_record") && !line.contains("token_count") {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let Some(ts) = v
                .get("timestamp")
                .and_then(|x| x.as_str())
                .and_then(parse_iso8601_ms)
            else {
                continue;
            };
            if ts < cutoff_ms {
                continue;
            }
            let kind = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
            let payload = v.get("payload").unwrap_or(&Value::Null);
            let usage_obj = if kind == "token_usage_record" {
                payload.get("usage")
            } else if kind == "event_msg"
                && payload.get("type").and_then(|x| x.as_str()) == Some("token_count")
            {
                payload.get("info").and_then(|i| i.get("last_token_usage"))
            } else {
                None
            };
            let Some(u) = usage_obj else {
                continue;
            };
            let tot = u
                .get("total_tokens")
                .and_then(|x| x.as_u64())
                .unwrap_or_else(|| {
                    u.get("input_tokens").and_then(|x| x.as_u64()).unwrap_or(0)
                        + u.get("output_tokens").and_then(|x| x.as_u64()).unwrap_or(0)
                });
            if tot > 0 {
                total = total.saturating_add(tot);
                earliest = earliest.min(ts);
            }
        }
    }
    (total, if earliest == u64::MAX { 0 } else { earliest })
}

#[derive(Deserialize)]
struct NarrowCodexAuthFile {
    #[serde(default)]
    auth_mode: Option<String>,
    #[serde(default)]
    tokens: Option<NarrowCodexAuthTokens>,
}

#[derive(Deserialize)]
struct NarrowCodexAuthTokens {
    #[serde(default)]
    account_id: Option<String>,
    #[serde(default)]
    id_token: Option<String>,
}

/// 纯本地扫描 Codex：`~/.codex/auth.json` + `~/.codex/sessions/**/*.jsonl` + `~/.codex/.codex-global-state.sqlite`
/// 返回 `(core_active, opt_in_extras)`：当前主号进入主列表，其余 SQLite 历史号放入可自选加入列表
fn scan_local_codex(home: &Path, now: u64) -> (Vec<QuotaItem>, Vec<QuotaItem>) {
    let codex_dir = home.join(".codex");
    if !codex_dir.is_dir() {
        return (Vec::new(), Vec::new());
    }

    let mut active_uuid = String::new();
    let mut email = String::new();
    let mut plan_type = String::new();
    let mut org_title = String::new();
    let mut auth_mode = String::new();

    if let Ok(raw) = std::fs::read_to_string(codex_dir.join("auth.json")) {
        if let Ok(parsed) = serde_json::from_str::<NarrowCodexAuthFile>(&raw) {
            auth_mode = parsed.auth_mode.unwrap_or_default();
            if let Some(toks) = parsed.tokens {
                if let Some(aid) = toks.account_id {
                    active_uuid = aid;
                }
                if let Some(id_tok) = toks.id_token {
                    if let Some(claims) = decode_codex_id_claims(&id_tok) {
                        email = claims.email;
                        plan_type = claims.plan_type;
                        org_title = claims.org_title;
                        if active_uuid.is_empty() {
                            active_uuid = claims.account_id;
                        }
                    }
                }
            }
        }
    }

    // 扫描 SQLite 中的所有曾登录账号缓存（只读模式，不写锁）
    let mut sqlite_accounts: Vec<(String, String, u64)> = Vec::new();
    if let Some(conn) = open_sqlite_readonly(&codex_dir.join(".codex-global-state.sqlite")) {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT key, value FROM settings WHERE key LIKE 'chatgpt-work-models-v1/%'",
        ) {
            if let Ok(rows) = stmt.query_map([], |row| {
                let k: String = row.get(0)?;
                let v: String = row.get(1)?;
                Ok((k, v))
            }) {
                for (k, v) in rows.flatten() {
                    if let Some(acc_uuid) = k.split('/').nth(2) {
                        if acc_uuid.is_empty() {
                            continue;
                        }
                        let (title, fetched_at) = serde_json::from_str::<Value>(&v)
                            .ok()
                            .map(|jv| {
                                let t = jv
                                    .get("response")
                                    .and_then(|r| r.get("title"))
                                    .and_then(|x| x.as_str())
                                    .unwrap_or("ChatGPT")
                                    .to_string();
                                let ft = jv.get("fetchedAt").and_then(|x| x.as_u64()).unwrap_or(0);
                                (t, ft)
                            })
                            .unwrap_or_else(|| ("ChatGPT".to_string(), 0));
                        if let Some(existing) = sqlite_accounts.iter_mut().find(|a| a.0 == acc_uuid)
                        {
                            if fetched_at > existing.2 {
                                *existing = (acc_uuid.to_string(), title, fetched_at);
                            }
                        } else {
                            sqlite_accounts.push((acc_uuid.to_string(), title, fetched_at));
                        }
                    }
                }
            }
        }
    }

    let rate_snap = parse_latest_codex_rate_limit_full(home);
    let (win_tokens, _) = scan_codex_window_tokens(home, now.saturating_sub(FIVE_HOURS_MS));

    let has_codex =
        !active_uuid.is_empty() || !sqlite_accounts.is_empty() || rate_snap.is_some();
    if !has_codex {
        return (Vec::new(), Vec::new());
    }

    let mut core = Vec::new();
    let mut extras = Vec::new();

    // 若 auth.json 与 sqlite 都没有 account_uuid，仍生成一个主条目承接本地 rate_limits
    let primary_uuid = if !active_uuid.is_empty() {
        active_uuid.clone()
    } else if let Some(first) = sqlite_accounts.first() {
        first.0.clone()
    } else {
        String::new()
    };

    let primary_id = if primary_uuid.is_empty() {
        "codex".to_string()
    } else {
        format!("codex::{primary_uuid}")
    };

    let raw_plan = rate_snap
        .as_ref()
        .map(|s| s.plan_type.as_str())
        .filter(|s| !s.is_empty())
        .or_else(|| (!plan_type.is_empty()).then_some(plan_type.as_str()))
        .unwrap_or("");
    let plan_badge = format_plan_badge(raw_plan);
    let sqlite_title = sqlite_accounts
        .iter()
        .find(|a| a.0 == primary_uuid)
        .map(|a| a.1.as_str())
        .unwrap_or("");

    let (quota_known, remaining_pct, reset_at_ms, window_label, secondary_window, source, note) =
        if let Some(ref rl) = rate_snap {
            if rl.reset_at_ms > now {
                (
                    true,
                    rl.remaining_pct,
                    rl.reset_at_ms,
                    rl.window_label.clone(),
                    rl.secondary.clone(),
                    "local-live".to_string(),
                    "来自本地会话 rate_limits 实测".to_string(),
                )
            } else {
                (
                    true,
                    100.0,
                    0,
                    rl.window_label.clone(),
                    rl.secondary.clone(),
                    "local-live".to_string(),
                    "上轮窗口已重置，下轮对话同步最新数据".to_string(),
                )
            }
        } else {
            (
                false,
                0.0,
                0,
                "5h 窗".to_string(),
                None,
                "local-obs".to_string(),
                "已识别本地登录态，发起一次对话后自动同步 rate_limits".to_string(),
            )
        };

    let plan_str = if !plan_badge.is_empty() && !window_label.is_empty() {
        format!("{plan_badge} · {window_label}")
    } else if !plan_badge.is_empty() {
        plan_badge
    } else if !sqlite_title.is_empty() {
        sqlite_title.to_string()
    } else if !auth_mode.is_empty() {
        auth_mode
    } else {
        "Codex 本地".into()
    };

    let mut account_label = email.clone();
    if account_label.is_empty() {
        account_label = org_title.clone();
    } else if !org_title.is_empty() && org_title != "Personal" {
        account_label = format!("{email} · {org_title}");
    }

    let cycle = rate_snap
        .as_ref()
        .map(|s| {
            if s.window_minutes >= 7200 {
                "weekly".to_string()
            } else if s.window_minutes >= 1200 {
                "daily".to_string()
            } else {
                "5h".to_string()
            }
        })
        .unwrap_or_else(|| "5h".to_string());

    core.push(QuotaItem {
        id: primary_id,
        provider: "codex".into(),
        account_id: primary_uuid.clone(),
        account_label,
        is_active: true,
        name: "Codex".into(),
        plan: plan_str,
        color: "#34d399".into(),
        remaining_pct,
        quota_known,
        cycle,
        window_label,
        reset_at_ms,
        auto_reset: quota_known && reset_at_ms > 0,
        secondary_window,
        reset_card: None,
        strengths: "快速迭代 / 终端工程".into(),
        source,
        used_today_tokens: 0,
        used_window_tokens: win_tokens,
        used_today_usd: 0.0,
        extra_accounts_count: sqlite_accounts.len().saturating_sub(1) as u32,
        last_seen_ms: rate_snap.as_ref().map(|r| r.observed_ms).unwrap_or(now),
        data_origin: "local-jsonl".into(),
        note,
        ..Default::default()
    });

    // 同机 SQLite 缓存的其它历史登录账号归入「本机发现（点选加入）」
    sqlite_accounts.sort_by(|a, b| b.2.cmp(&a.2));
    for (idx, (uuid, title, fetched_at)) in sqlite_accounts.into_iter().enumerate() {
        if uuid == primary_uuid {
            continue;
        }
        let short_id: String = uuid.chars().take(8).collect();
        extras.push(QuotaItem {
            id: format!("codex::{uuid}"),
            provider: "codex".into(),
            account_id: uuid,
            account_label: format!("Codex 历史号 #{} ({short_id})", idx + 2),
            is_active: false,
            name: "Codex".into(),
            plan: format!("{title} · 历史登录"),
            color: "#34d399".into(),
            remaining_pct: 0.0,
            quota_known: false,
            cycle: "5h".into(),
            window_label: "待切回".into(),
            reset_at_ms: 0,
            auto_reset: false,
            secondary_window: None,
            reset_card: None,
            strengths: "多账号切换备用".into(),
            source: "local-obs".into(),
            used_today_tokens: 0,
            used_window_tokens: 0,
            used_today_usd: 0.0,
            extra_accounts_count: 0,
            last_seen_ms: fetched_at,
            data_origin: "local-jsonl".into(),
            note: "切回该账号或手动校准后可记录实时额度".into(),
            ..Default::default()
        });
    }

    (core, extras)
}

fn scan_antigravity_window_tokens(home: &Path, cutoff_ms: u64) -> (u64, u64) {
    let brain_dir = home.join(".gemini").join("antigravity").join("brain");
    let Ok(entries) = std::fs::read_dir(brain_dir) else {
        return (0, 0);
    };
    let mut total = 0u64;
    let mut earliest = u64::MAX;
    for entry in entries.flatten() {
        let log_path = entry
            .path()
            .join(".system_generated")
            .join("logs")
            .join("transcript.jsonl");
        if !log_path.is_file() || file_modified_ms(&log_path) < cutoff_ms {
            continue;
        }
        let Ok(file) = File::open(&log_path) else {
            continue;
        };
        for line in BufReader::new(file).lines().map_while(Result::ok) {
            if !line.contains("\"input_tokens\"") && !line.contains("\"output_tokens\"") {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if v.get("type").and_then(|x| x.as_str()) != Some("PLANNER_RESPONSE") {
                continue;
            }
            let Some(ts) = v
                .get("created_at")
                .and_then(|x| x.as_str())
                .and_then(parse_iso8601_ms)
            else {
                continue;
            };
            if ts < cutoff_ms {
                continue;
            }
            let inp = v.get("input_tokens").and_then(|x| x.as_u64()).unwrap_or(0);
            let cache = v
                .get("cache_read_tokens")
                .and_then(|x| x.as_u64())
                .unwrap_or(0);
            let out = v.get("output_tokens").and_then(|x| x.as_u64()).unwrap_or(0);
            let tot = inp.saturating_add(cache).saturating_add(out);
            if tot > 0 {
                total = total.saturating_add(tot);
                earliest = earliest.min(ts);
            }
        }
    }
    (total, if earliest == u64::MAX { 0 } else { earliest })
}

#[derive(Deserialize)]
struct NarrowGoogleAccounts {
    #[serde(default)]
    active: Option<String>,
    #[serde(default)]
    old: Vec<String>,
}

/// 纯本地扫描 Antigravity：`app_storage.json` 登录邮箱 + `antigravity_state.pbtxt` UID 数量 + 5h 本地会话 Token
/// 返回 `(core_active, opt_in_extras)`
fn scan_local_antigravity(home: &Path, now: u64) -> (Vec<QuotaItem>, Vec<QuotaItem>) {
    let mut active_email = String::new();
    let mut extra_emails: Vec<String> = Vec::new();
    let mut uid_count = 0u32;

    if let Some(app_storage) = find_app_support_sub(home, "Antigravity/app_storage.json") {
        if let Ok(raw) = std::fs::read_to_string(&app_storage) {
            if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                if let Some(email) = v
                    .get("agy.onboarding.lastLoginUsername")
                    .and_then(|x| x.as_str())
                {
                    active_email = email.trim().to_string();
                }
            }
        }
    }

    if let Ok(raw) = std::fs::read_to_string(home.join(".gemini").join("google_accounts.json")) {
        if let Ok(ga) = serde_json::from_str::<NarrowGoogleAccounts>(&raw) {
            if active_email.is_empty() {
                if let Some(a) = ga.active {
                    active_email = a.trim().to_string();
                }
            }
            for o in ga.old {
                let s = o.trim().to_string();
                if !s.is_empty() && s != active_email && !extra_emails.contains(&s) {
                    extra_emails.push(s);
                }
            }
        }
    }

    let pb_path = home
        .join(".gemini")
        .join("antigravity")
        .join("antigravity_state.pbtxt");
    if let Ok(raw) = std::fs::read_to_string(&pb_path) {
        uid_count = raw
            .lines()
            .filter(|ln| ln.trim_start().starts_with("uids:"))
            .count() as u32;
    }

    let ag_dir_exists = home.join(".gemini").join("antigravity").is_dir()
        || !active_email.is_empty()
        || uid_count > 0;
    if !ag_dir_exists {
        return (Vec::new(), Vec::new());
    }

    let (win_tokens, earliest_5h) =
        scan_antigravity_window_tokens(home, now.saturating_sub(FIVE_HOURS_MS));
    let reset_at_ms = if earliest_5h > 0 {
        earliest_5h.saturating_add(FIVE_HOURS_MS)
    } else {
        0
    };

    let extra_cnt = uid_count.saturating_sub(1).max(extra_emails.len() as u32);
    let primary_account_id = if active_email.is_empty() {
        "local".to_string()
    } else {
        active_email.clone()
    };

    let primary_item = QuotaItem {
        id: "antigravity".into(),
        provider: "antigravity".into(),
        account_id: primary_account_id,
        account_label: if active_email.is_empty() {
            "Antigravity 本地会话".into()
        } else {
            active_email.clone()
        },
        is_active: true,
        name: "Antigravity".into(),
        plan: "本地会话观测".into(),
        color: "#38bdf8".into(),
        remaining_pct: 0.0,
        quota_known: false,
        cycle: "5h".into(),
        window_label: if win_tokens > 0 {
            "5h 滚动窗".into()
        } else {
            "纯本地观测".into()
        },
        reset_at_ms,
        auto_reset: false,
        secondary_window: None,
        reset_card: None,
        strengths: "全栈深度任务 / 长上下文".into(),
        source: "local-obs".into(),
        used_today_tokens: 0,
        used_window_tokens: win_tokens,
        used_today_usd: 0.0,
        extra_accounts_count: extra_cnt,
        last_seen_ms: now,
        data_origin: "local-jsonl".into(),
        note: "Google 反代风控严格，默认纯本地观测 5h Token（点「设额度」可手动同步）".into(),
        ..Default::default()
    };

    let has_recent_or_signed = !active_email.is_empty() || win_tokens > 0;
    let mut core = Vec::new();
    let mut extras = Vec::new();
    if has_recent_or_signed {
        core.push(primary_item);
    } else {
        extras.push(primary_item);
    }

    for email in extra_emails {
        extras.push(QuotaItem {
            id: format!("antigravity::{email}"),
            provider: "antigravity".into(),
            account_id: email.clone(),
            account_label: email,
            is_active: false,
            name: "Antigravity".into(),
            plan: "历史 Google 账号".into(),
            color: "#38bdf8".into(),
            remaining_pct: 0.0,
            quota_known: false,
            cycle: "5h".into(),
            window_label: "历史账号".into(),
            reset_at_ms: 0,
            auto_reset: false,
            secondary_window: None,
            reset_card: None,
            strengths: "多号轮换备用".into(),
            source: "local-obs".into(),
            used_today_tokens: 0,
            used_window_tokens: 0,
            used_today_usd: 0.0,
            extra_accounts_count: 0,
            last_seen_ms: now,
            data_origin: "local-jsonl".into(),
            note: "从 ~/.gemini/google_accounts.json 识别到的其他本地账号".into(),
            ..Default::default()
        });
    }

    (core, extras)
}

/// 纯本地扫描 Claude Code：`~/.claude.json` + `~/.claude/projects/**/*.jsonl`
/// 仅当近 14 天内有本地活跃记录时进入默认核心列表，较久未用时归入可自选加入列表
fn scan_local_claude(home: &Path, since_ms: u64, now: u64) -> (Vec<QuotaItem>, Vec<QuotaItem>) {
    let claude_json = home.join(".claude.json");
    let projects_dir = home.join(".claude").join("projects");
    if !claude_json.is_file() && !projects_dir.is_dir() {
        return (Vec::new(), Vec::new());
    }

    let mut account_label = String::new();
    let mut account_id = String::new();
    let mut sub_type = String::new();
    let mut org_name = String::new();

    if let Ok(raw) = std::fs::read_to_string(&claude_json) {
        if let Ok(v) = serde_json::from_str::<Value>(&raw) {
            if let Some(uid) = v.get("userID").and_then(|x| x.as_str()) {
                account_id = uid.chars().take(12).collect();
            }
            if let Some(oa) = v.get("oauthAccount").and_then(|x| x.as_object()) {
                account_label = oa
                    .get("emailAddress")
                    .or_else(|| oa.get("displayName"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                sub_type = oa
                    .get("subscriptionType")
                    .or_else(|| oa.get("billingType"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                org_name = oa
                    .get("organizationName")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
            }
        }
    }

    // 扫描最近 24h 的 Claude JSONL，补充 5h 滚动窗口与本地 cost-state 金额
    let cutoff_5h = now.saturating_sub(FIVE_HOURS_MS);
    let cutoff_24h = now.saturating_sub(DAY_MS);
    let mut files = Vec::new();
    collect_recent_jsonl(&projects_dir, 4, &mut files);
    files.sort_by(|a, b| b.0.cmp(&a.0));

    let mut win_tokens = 0u64;
    let mut earliest_5h = u64::MAX;
    let mut today_usd = 0.0f64;
    let mut entrypoint = String::new();
    let latest_activity_ms = files.iter().map(|(mt, _)| *mt).max().unwrap_or(0);

    for (mt, path) in files.into_iter().take(20) {
        if mt < cutoff_24h && mt < since_ms {
            continue;
        }
        let Ok(file) = File::open(&path) else {
            continue;
        };
        let mut session_latest_cost = 0.0f64;
        let mut session_has_today = false;
        for line in BufReader::new(file).lines().map_while(Result::ok) {
            if !line.contains("\"usage\"")
                && !line.contains("\"cost-state\"")
                && !line.contains("\"entrypoint\"")
            {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if entrypoint.is_empty() {
                if let Some(ep) = v.get("entrypoint").and_then(|x| x.as_str()) {
                    entrypoint = ep.to_string();
                }
            }
            let kind = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
            if kind == "cost-state" {
                let st = v.get("startTime").and_then(|x| x.as_u64()).unwrap_or(0);
                if st >= since_ms || mt >= since_ms {
                    if let Some(c) = v.get("totalCostUSD").and_then(|x| x.as_f64()) {
                        session_latest_cost = c;
                        session_has_today = true;
                    }
                }
            } else if kind == "assistant" {
                let ts = v
                    .get("timestamp")
                    .and_then(|x| x.as_str())
                    .and_then(parse_iso8601_ms)
                    .unwrap_or(0);
                if ts >= since_ms {
                    session_has_today = true;
                }
                if ts >= cutoff_5h {
                    if let Some(u) = v.get("message").and_then(|m| m.get("usage")) {
                        let tot = u.get("input_tokens").and_then(|x| x.as_u64()).unwrap_or(0)
                            + u.get("cache_read_input_tokens")
                                .and_then(|x| x.as_u64())
                                .unwrap_or(0)
                            + u.get("cache_creation_input_tokens")
                                .and_then(|x| x.as_u64())
                                .unwrap_or(0)
                            + u.get("output_tokens").and_then(|x| x.as_u64()).unwrap_or(0);
                        if tot > 0 {
                            win_tokens = win_tokens.saturating_add(tot);
                            earliest_5h = earliest_5h.min(ts);
                        }
                    }
                }
            }
        }
        if session_has_today {
            today_usd += session_latest_cost;
        }
    }

    let plan = if !sub_type.is_empty() {
        format_plan_badge(&sub_type)
    } else if entrypoint.contains("3p") {
        "3P / 第三方通道".into()
    } else if !entrypoint.is_empty() {
        entrypoint
    } else {
        "本地 CLI".into()
    };

    if account_label.is_empty() {
        account_label = if !org_name.is_empty() {
            org_name
        } else if !account_id.is_empty() {
            format!("本机实例 {}", &account_id.chars().take(8).collect::<String>())
        } else {
            "Claude Code 本地".into()
        };
    }

    let is_recently_active = latest_activity_ms >= now.saturating_sub(FOURTEEN_DAYS_MS);
    let item = QuotaItem {
        id: "claude".into(),
        provider: "claude".into(),
        account_id,
        account_label,
        is_active: is_recently_active,
        name: "Claude Code".into(),
        plan,
        color: "#fb923c".into(),
        remaining_pct: 0.0,
        quota_known: false,
        cycle: "5h".into(),
        window_label: if win_tokens > 0 {
            "5h 滚动窗".into()
        } else {
            "纯本地观测".into()
        },
        reset_at_ms: if earliest_5h != u64::MAX {
            earliest_5h.saturating_add(FIVE_HOURS_MS)
        } else {
            0
        },
        auto_reset: false,
        secondary_window: None,
        reset_card: None,
        strengths: "复杂重构 / 架构决策".into(),
        source: "local-obs".into(),
        used_today_tokens: 0,
        used_window_tokens: win_tokens,
        used_today_usd: today_usd,
        extra_accounts_count: 0,
        last_seen_ms: latest_activity_ms.max(now),
        data_origin: "local-jsonl".into(),
        note: "仅在近 14 天有活跃会话时自动展示，平时可在「添加账号」中按需加入".into(),
        ..Default::default()
    };

    if is_recently_active {
        (vec![item], Vec::new())
    } else {
        (Vec::new(), vec![item])
    }
}

/// 纯本地扫描 Trae CN / Trae：`storage.json` 内 `iCubeServerData://icube.cloudide` 的付费权益级别
fn scan_local_trae(home: &Path, now: u64) -> Vec<QuotaItem> {
    let mut out = Vec::new();
    for (rel, id, name) in [
        ("Trae CN/User/globalStorage/storage.json", "trae-cn", "Trae CN"),
        ("Trae/User/globalStorage/storage.json", "trae", "Trae"),
    ] {
        let Some(p) = find_app_support_sub(home, rel) else {
            continue;
        };
        let Ok(raw) = std::fs::read_to_string(&p) else {
            continue;
        };
        let Ok(root) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        let mut plan = "已登录".to_string();
        if let Some(sd) = root.get("iCubeServerData://icube.cloudide") {
            let parsed = if let Some(s) = sd.as_str() {
                serde_json::from_str::<Value>(s).ok()
            } else if sd.is_object() {
                Some(sd.clone())
            } else {
                None
            };
            if let Some(jv) = parsed {
                if let Some(identity) = jv
                    .get("entitlementInfo")
                    .and_then(|e| e.get("identityStr"))
                    .and_then(|x| x.as_str())
                {
                    if !identity.trim().is_empty() {
                        plan = identity.trim().to_string();
                    }
                }
            }
        }
        let mut user_tag = String::new();
        for k in root.as_object().into_iter().flat_map(|m| m.keys()) {
            if let Some(rest) = k.strip_prefix("iCubeAuthInfo://icube-dc:") {
                if !rest.is_empty() {
                    user_tag = format!("ID {}", &rest.chars().take(8).collect::<String>());
                    break;
                }
            }
        }
        out.push(QuotaItem {
            id: id.into(),
            provider: "trae".into(),
            account_id: id.into(),
            account_label: if user_tag.is_empty() {
                "Trae 本地登录".into()
            } else {
                user_tag
            },
            is_active: true,
            name: name.into(),
            plan,
            color: "#f472b6".into(),
            remaining_pct: 0.0,
            quota_known: false,
            cycle: "monthly".into(),
            window_label: "纯本地观测".into(),
            reset_at_ms: 0,
            auto_reset: false,
            secondary_window: None,
            reset_card: None,
            strengths: "IDE 多文件协作".into(),
            source: "local-obs".into(),
            used_today_tokens: 0,
            used_window_tokens: 0,
            used_today_usd: 0.0,
            extra_accounts_count: 0,
            last_seen_ms: now,
            data_origin: "local-jsonl".into(),
            note: "从 Trae 本地 storage.json 权益缓存读取（仅读等级，不读凭证）".into(),
            ..Default::default()
        });
    }
    out
}

#[derive(Deserialize)]
struct NarrowKiroAuthMeta {
    #[serde(default)]
    provider: Option<String>,
    #[serde(default, rename = "authMethod", alias = "auth_method")]
    auth_method: Option<String>,
    #[serde(default)]
    region: Option<String>,
}

/// 纯本地扫描 Kiro：`~/.aws/sso/cache/kiro-auth-token.json` 元字段（不读 token）+ `~/.kiro/identities` 数量
fn scan_local_kiro(home: &Path, now: u64) -> Vec<QuotaItem> {
    let auth_meta_path = home
        .join(".aws")
        .join("sso")
        .join("cache")
        .join("kiro-auth-token.json");
    let kiro_dir = home.join(".kiro");
    if !auth_meta_path.is_file() && !kiro_dir.is_dir() {
        return Vec::new();
    }

    let mut label = "Kiro 本地".to_string();
    let mut plan = "已安装".to_string();
    if let Ok(raw) = std::fs::read_to_string(&auth_meta_path) {
        if let Ok(meta) = serde_json::from_str::<NarrowKiroAuthMeta>(&raw) {
            let prov = meta.provider.unwrap_or_default();
            let method = meta.auth_method.unwrap_or_default();
            let reg = meta.region.unwrap_or_default();
            if !prov.is_empty() {
                label = if !method.is_empty() {
                    format!("{prov} · {method}")
                } else {
                    prov
                };
            }
            if !reg.is_empty() {
                plan = format!("AWS {reg}");
            }
        }
    }

    let id_count = std::fs::read_dir(kiro_dir.join("identities"))
        .map(|rd| rd.flatten().filter(|e| e.path().is_dir()).count() as u32)
        .unwrap_or(0);

    vec![QuotaItem {
        id: "kiro".into(),
        provider: "kiro".into(),
        account_id: "kiro".into(),
        account_label: label,
        is_active: true,
        name: "Kiro".into(),
        plan,
        color: "#8b5cf6".into(),
        remaining_pct: 0.0,
        quota_known: false,
        cycle: "monthly".into(),
        window_label: "纯本地观测".into(),
        reset_at_ms: 0,
        auto_reset: false,
        secondary_window: None,
        reset_card: None,
        strengths: "Spec 驱动开发 / AWS 工程".into(),
        source: "local-obs".into(),
        used_today_tokens: 0,
        used_window_tokens: 0,
        used_today_usd: 0.0,
        extra_accounts_count: id_count.saturating_sub(1),
        last_seen_ms: now,
        data_origin: "local-jsonl".into(),
        note: "仅读取 Kiro 本地登录方式与身份目录数量，不读取任何访问令牌".into(),
        ..Default::default()
    }]
}

/// 纯本地扫描 Cursor：仅在存在 `Cursor/User/globalStorage/state.vscdb` 时读取邮箱与套餐缓存
fn scan_local_cursor(home: &Path, now: u64) -> Vec<QuotaItem> {
    let Some(vscdb) = find_app_support_sub(home, "Cursor/User/globalStorage/state.vscdb") else {
        return Vec::new();
    };
    let Some(conn) = open_sqlite_readonly(&vscdb) else {
        return Vec::new();
    };
    let get_key = |k: &str| -> String {
        conn.query_row("SELECT value FROM ItemTable WHERE key = ?1", [k], |r| {
            r.get::<_, String>(0)
        })
        .unwrap_or_default()
    };
    let email = get_key("cursorAuth/cachedEmail");
    let tier = get_key("cursorAuth/stripeMembershipType");
    if email.trim().is_empty() {
        return Vec::new();
    }
    vec![QuotaItem {
        id: "cursor".into(),
        provider: "cursor".into(),
        account_id: if email.is_empty() {
            "cursor".into()
        } else {
            email.clone()
        },
        account_label: if email.is_empty() {
            "Cursor 本地登录".into()
        } else {
            email
        },
        is_active: true,
        name: "Cursor".into(),
        plan: if tier.is_empty() {
            "本地已安装".into()
        } else {
            format_plan_badge(&tier)
        },
        color: "#a78bfa".into(),
        remaining_pct: 0.0,
        quota_known: false,
        cycle: "monthly".into(),
        window_label: "纯本地观测".into(),
        reset_at_ms: 0,
        auto_reset: false,
        secondary_window: None,
        reset_card: None,
        strengths: "代码补全 / 局部微调".into(),
        source: "local-obs".into(),
        used_today_tokens: 0,
        used_window_tokens: 0,
        used_today_usd: 0.0,
        extra_accounts_count: 0,
        last_seen_ms: now,
        data_origin: "local-jsonl".into(),
        note: "从 Cursor state.vscdb 本地只读获取当前账号与会员类型".into(),
        ..Default::default()
    }]
}

/// 纯本地扫描 VS Code GitHub Copilot：检查 `Code/User/globalStorage/state.vscdb` 中的 `github-*-usages`
fn scan_local_copilot(home: &Path, now: u64) -> Vec<QuotaItem> {
    let Some(vscdb) = find_app_support_sub(home, "Code/User/globalStorage/state.vscdb") else {
        return Vec::new();
    };
    let Some(conn) = open_sqlite_readonly(&vscdb) else {
        return Vec::new();
    };
    let Ok(mut stmt) = conn.prepare("SELECT key, value FROM ItemTable WHERE key LIKE 'github-%-usages'") else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (k, v) in rows.flatten() {
        if !v.to_lowercase().contains("copilot") {
            continue;
        }
        let user = k
            .strip_prefix("github-")
            .and_then(|s| s.strip_suffix("-usages"))
            .unwrap_or("")
            .trim()
            .to_string();
        if user.is_empty() {
            continue;
        }
        out.push(QuotaItem {
            id: format!("copilot::{user}"),
            provider: "copilot".into(),
            account_id: user.clone(),
            account_label: format!("@{user}"),
            is_active: out.is_empty(),
            name: "GitHub Copilot".into(),
            plan: "VS Code 本地扩展".into(),
            color: "#60a5fa".into(),
            remaining_pct: 0.0,
            quota_known: false,
            cycle: "monthly".into(),
            window_label: "纯本地观测".into(),
            reset_at_ms: 0,
            auto_reset: false,
            secondary_window: None,
            reset_card: None,
            strengths: "行内补全 / VS Code 协作".into(),
            source: "local-obs".into(),
            used_today_tokens: 0,
            used_window_tokens: 0,
            used_today_usd: 0.0,
            extra_accounts_count: 0,
            last_seen_ms: now,
            data_origin: "local-jsonl".into(),
            note: "从 VS Code 本地扩展状态只读发现，不含远程 API 请求".into(),
            ..Default::default()
        });
    }
    out
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NarrowWorkBuddyCreditSnap {
    #[serde(default)]
    account_id: String,
    #[serde(default)]
    account_name: String,
    #[serde(default)]
    remaining: f64,
    #[serde(default)]
    total: f64,
    #[serde(default)]
    ts: u64,
    #[serde(default)]
    variant: String,
}

/// 纯本地只读 WorkBuddy 积分快照（仅解析 `~/.wb-switch/credit_usage_snapshots.json` 数值字段，绝不读 `accounts.json`）
fn scan_local_workbuddy(home: &Path, now: u64) -> Vec<QuotaItem> {
    let snap_path = home.join(".wb-switch").join("credit_usage_snapshots.json");
    let Ok(raw) = std::fs::read_to_string(&snap_path) else {
        return Vec::new();
    };
    let Ok(snaps) = serde_json::from_str::<Vec<NarrowWorkBuddyCreditSnap>>(&raw) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for s in snaps {
        if s.account_id.trim().is_empty() || s.total <= 0.0 {
            continue;
        }
        let pct = (s.remaining / s.total * 100.0).clamp(0.0, 100.0);
        let var_badge = if s.variant.trim().is_empty() {
            String::new()
        } else {
            format!(" ({})", s.variant.trim().to_uppercase())
        };
        let label = if s.account_name.trim().is_empty() {
            s.account_id.chars().take(8).collect()
        } else {
            s.account_name.trim().to_string()
        };
        out.push(QuotaItem {
            id: format!("workbuddy::{}", s.account_id.trim()),
            provider: "workbuddy".into(),
            account_id: s.account_id.trim().to_string(),
            account_label: label,
            is_active: out.is_empty(),
            name: "WorkBuddy".into(),
            plan: format!("积分快照{var_badge}"),
            color: "#38bdf8".into(),
            remaining_pct: pct,
            quota_known: true,
            cycle: "monthly".into(),
            window_label: "本地积分快照".into(),
            reset_at_ms: 0,
            auto_reset: false,
            secondary_window: None,
            reset_card: None,
            strengths: "WorkBuddy 本地积分余量".into(),
            source: "local-live".into(),
            used_today_tokens: 0,
            used_window_tokens: 0,
            used_today_usd: 0.0,
            extra_accounts_count: 0,
            last_seen_ms: if s.ts > 0 { s.ts } else { now },
            usage_detail: format!("余 {:.0} / {:.0} 积分", s.remaining, s.total),
            expiring_hint: String::new(),
            expiring_at_ms: 0,
            data_origin: "wb-switch".into(),
            stale: false,
            note: "从 ~/.wb-switch/credit_usage_snapshots.json 纯本地只读".into(),
        });
    }
    out
}

/// 纯本地检测豆包桌面端是否存在（不抓包不反代，作为 opt-in 发现条目）
fn scan_local_doubao(home: &Path, now: u64) -> Vec<QuotaItem> {
    let has_doubao = find_app_support_sub(home, "Doubao").is_some()
        || find_app_support_sub(home, "DoubaoWork").is_some();
    if !has_doubao {
        return Vec::new();
    }
    vec![QuotaItem {
        id: "doubao".into(),
        provider: "doubao".into(),
        account_id: "local".into(),
        account_label: "豆包桌面端".into(),
        is_active: true,
        name: "豆包".into(),
        plan: "本地已安装".into(),
        color: "#60a5fa".into(),
        remaining_pct: 0.0,
        quota_known: false,
        cycle: "daily".into(),
        window_label: "纯本地观测".into(),
        strengths: "日常对话 / 长文档辅助".into(),
        source: "local-obs".into(),
        last_seen_ms: now,
        data_origin: "local-jsonl".into(),
        note: "豆包桌面端未在本地写入数字额度，点选加入后可手动记录".into(),
        ..Default::default()
    }]
}

#[derive(Deserialize)]
struct MagpieQuotaEntry {
    #[serde(default)]
    at: String,
    #[serde(default)]
    quota: MagpieQuota,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MagpieQuota {
    #[serde(default)]
    provider: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    plan: String,
    #[serde(default)]
    user: String,
    #[serde(default)]
    windows: Vec<MagpieWindow>,
    #[serde(default)]
    balance: String,
    #[serde(default)]
    read_at: String,
    #[serde(default)]
    resets: Option<MagpieResets>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MagpieWindow {
    #[serde(default)]
    name: String,
    #[serde(default)]
    used: f64,
    #[serde(default)]
    resets_at: String,
    #[serde(default)]
    reset_secs: u64,
    #[serde(default)]
    display: String,
    #[serde(default)]
    amount: f64,
    #[serde(default)]
    limit: f64,
    #[serde(default)]
    unit: String,
    #[serde(default)]
    runs_out_at: String,
    #[serde(default)]
    runs_out: f64,
    #[serde(default)]
    family: String,
    #[serde(default)]
    text: bool,
}

#[derive(Default, Deserialize)]
struct MagpieResets {
    #[serde(default)]
    count: u32,
    #[serde(default)]
    until: String,
    #[serde(default)]
    each: Vec<MagpieResetEach>,
}

#[derive(Default, Deserialize)]
struct MagpieResetEach {
    #[serde(default)]
    until: String,
}

fn canonical_magpie_provider(raw: &str) -> (&'static str, &'static str, &'static str, bool) {
    match raw.trim().to_lowercase().as_str() {
        "codex" => ("codex", "Codex", "#34d399", true),
        "claude" | "claude-code" => ("claude", "Claude Code", "#fb923c", true),
        "antigravity" => ("antigravity", "Antigravity", "#38bdf8", true),
        "devin" => ("devin", "Devin", "#22d3ee", true),
        "workbuddy" => ("workbuddy", "WorkBuddy", "#38bdf8", true),
        "workbuddy-ai" => ("workbuddy", "WorkBuddy AI", "#38bdf8", true),
        "trae-cn" => ("trae", "Trae CN", "#f472b6", true),
        "trae-global" | "trae" => ("trae", "Trae Global", "#f472b6", true),
        "doubao" | "doubao-work" | "doubao_work" => ("doubao", "豆包", "#60a5fa", true),
        "cursor" => ("cursor", "Cursor", "#a78bfa", true),
        "kiro" => ("kiro", "Kiro", "#8b5cf6", false),
        "github-copilot" => ("copilot", "GitHub Copilot", "#60a5fa", false),
        _ => ("other", "", "#94a3b8", false),
    }
}

fn friendly_magpie_win_label(raw: &str) -> String {
    let low = raw.trim().to_lowercase();
    if low == "5 hours" || low == "5h" {
        "5h 窗".into()
    } else if low == "7 days" || low == "weekly" {
        "7天窗".into()
    } else if low == "1 day" || low == "daily" {
        "24h 窗".into()
    } else if low == "credits" {
        "月度积分".into()
    } else if low == "extra credits" {
        "加餐积分".into()
    } else if low == "total credits" {
        "总积分".into()
    } else if low == "dollar usage" {
        "美元额度".into()
    } else {
        raw.trim().to_string()
    }
}

fn cycle_from_win_name(raw: &str) -> &'static str {
    let low = raw.trim().to_lowercase();
    if low.contains("hour") || low == "5h" {
        "5h"
    } else if low.contains("1 day") || low.contains("daily") || low == "24h" {
        "daily"
    } else if low.contains("7 day") || low.contains("week") {
        "weekly"
    } else {
        "monthly"
    }
}

fn is_valid_magpie_win(w: &MagpieWindow) -> bool {
    if w.text {
        return false;
    }
    let dl = w.display.to_lowercase();
    !dl.contains("unknown:") && !dl.contains("couldn't be read")
}

fn magpie_win_reset_ms(w: &MagpieWindow, read_ms: u64) -> u64 {
    if !w.resets_at.trim().is_empty() {
        if let Some(ms) = parse_iso8601_ms(&w.resets_at) {
            return ms;
        }
    }
    if w.reset_secs > 0 && read_ms > 0 {
        return read_ms.saturating_add(w.reset_secs.saturating_mul(1000));
    }
    0
}

fn extract_email_prefix(s: &str) -> String {
    s.split('·')
        .next()
        .unwrap_or("")
        .trim()
        .to_lowercase()
}

/// 纯本地只读 `~/.config/magpie/quotas.json`（仅读非敏感额度缓存，绝不读登录凭证与密钥文件）
fn scan_local_magpie_quotas(home: &Path, now: u64) -> (Vec<QuotaItem>, Vec<QuotaItem>) {
    let qpath = home.join(".config").join("magpie").join("quotas.json");
    let Ok(raw) = std::fs::read_to_string(&qpath) else {
        return (Vec::new(), Vec::new());
    };
    let Ok(map) = serde_json::from_str::<BTreeMap<String, MagpieQuotaEntry>>(&raw) else {
        return (Vec::new(), Vec::new());
    };

    let mut core = Vec::new();
    let mut extras = Vec::new();

    for (raw_key, entry) in map {
        let q = entry.quota;
        let raw_prov = if q.provider.trim().is_empty() {
            raw_key.split('/').next().unwrap_or("")
        } else {
            q.provider.as_str()
        };
        let (norm_prov, default_name, default_color, is_core) = canonical_magpie_provider(raw_prov);
        let acct_raw = if !q.user.trim().is_empty() {
            q.user.trim().to_string()
        } else {
            raw_key
                .split_once('/')
                .map(|x| x.1.trim().to_string())
                .unwrap_or_else(|| raw_key.clone())
        };
        let prov_prefix = if norm_prov == "other" {
            raw_prov.to_lowercase()
        } else {
            norm_prov.to_string()
        };
        let id = format!(
            "{}::{}",
            raw_prov.trim().to_lowercase(),
            acct_raw.to_lowercase()
        );
        let disp_name = if !q.name.trim().is_empty() {
            q.name.trim().to_string()
        } else if !default_name.is_empty() {
            default_name.to_string()
        } else {
            raw_prov.to_string()
        };
        let read_ms = parse_iso8601_ms(&q.read_at)
            .or_else(|| parse_iso8601_ms(&entry.at))
            .unwrap_or(now);

        let valid_wins: Vec<&MagpieWindow> = q.windows.iter().filter(|w| is_valid_magpie_win(w)).collect();

        // 解析官方重置卡数量与各卡过期时间戳
        let mut reset_card: Option<ResetCardConfig> = None;
        let mut expiring_hint = String::new();
        let mut expiring_at_ms = 0u64;

        if let Some(ref rs) = q.resets {
            let mut future_cards: Vec<u64> = rs
                .each
                .iter()
                .filter_map(|e| parse_iso8601_ms(&e.until))
                .filter(|&ms| ms > now)
                .collect();
            future_cards.sort_unstable();
            let fallback_until = parse_iso8601_ms(&rs.until).unwrap_or(0);
            let card_count = if !future_cards.is_empty() {
                future_cards.len() as u32
            } else if fallback_until > now && rs.count > 0 {
                rs.count
            } else {
                0
            };
            if card_count > 0 {
                let first_exp = future_cards.first().copied().unwrap_or(fallback_until);
                reset_card = Some(ResetCardConfig {
                    enabled: true,
                    label: "官方重置卡".into(),
                    count: card_count,
                    expires_at_ms: if first_exp > now { Some(first_exp) } else { None },
                    cooldown_until_ms: None,
                    cooldown_hours: 0,
                });
                if future_cards.len() > 1 {
                    let second_left = format_countdown(future_cards[1].saturating_sub(now));
                    expiring_hint = format!("共 {card_count} 张 · 第 2 张 {second_left} 过期");
                }
            }
        }

        // Antigravity：Google 反代风控极严，若缓存已过期或超过 72h，绝不显示假 0%，转为纯本地保护观测
        if prov_prefix == "antigravity" {
            let has_fresh_future = now.saturating_sub(read_ms) <= SEVENTY_TWO_HOURS_MS
                && valid_wins
                    .iter()
                    .any(|w| magpie_win_reset_ms(w, read_ms) > now);
            let plan = if !q.plan.trim().is_empty() {
                q.plan.trim().to_string()
            } else {
                "Google AI Pro".into()
            };
            if !has_fresh_future {
                core.push(QuotaItem {
                    id,
                    provider: "antigravity".into(),
                    account_id: acct_raw.clone(),
                    account_label: acct_raw,
                    is_active: false,
                    name: disp_name,
                    plan,
                    color: default_color.into(),
                    remaining_pct: 0.0,
                    quota_known: false,
                    cycle: "5h".into(),
                    window_label: "防封保护".into(),
                    strengths: "全栈深度任务 / 长上下文".into(),
                    source: "local-obs".into(),
                    last_seen_ms: read_ms,
                    data_origin: "magpie".into(),
                    note: "Google 反代风控严格，已启用纯本地防封保护（仅统计近 5h Token）".into(),
                    ..Default::default()
                });
                continue;
            }
            // 按 family 分组计算最紧约束
            let pick_family = |fam_key: &str| -> Option<QuotaWindow> {
                let mut worst: Option<QuotaWindow> = None;
                for w in &valid_wins {
                    let match_fam = w.family.eq_ignore_ascii_case(fam_key)
                        || w.name.to_lowercase().contains(&fam_key.to_lowercase());
                    if !match_fam {
                        continue;
                    }
                    let r_ms = magpie_win_reset_ms(w, read_ms);
                    if r_ms <= now {
                        continue;
                    }
                    let rem = (100.0 - w.used).clamp(0.0, 100.0);
                    let replace = worst
                        .as_ref()
                        .map(|cur| rem < cur.remaining_pct)
                        .unwrap_or(true);
                    if replace {
                        worst = Some(QuotaWindow {
                            label: format!("{fam_key} 池"),
                            remaining_pct: rem,
                            reset_at_ms: r_ms,
                            window_minutes: 300,
                        });
                    }
                }
                worst
            };
            let claude_w = pick_family("Claude");
            let gemini_w = pick_family("Gemini");
            let primary_w = claude_w.clone().or_else(|| gemini_w.clone());
            if let Some(pw) = primary_w {
                let sec_w = if claude_w.is_some() { gemini_w } else { None };
                core.push(QuotaItem {
                    id,
                    provider: "antigravity".into(),
                    account_id: acct_raw.clone(),
                    account_label: acct_raw,
                    is_active: false,
                    name: disp_name,
                    plan,
                    color: default_color.into(),
                    remaining_pct: pw.remaining_pct,
                    quota_known: true,
                    cycle: "5h".into(),
                    window_label: pw.label,
                    reset_at_ms: pw.reset_at_ms,
                    secondary_window: sec_w,
                    strengths: "全栈深度任务 / 长上下文".into(),
                    source: "local-live".into(),
                    last_seen_ms: read_ms,
                    data_origin: "magpie".into(),
                    note: "来自本地未过期模型池缓存".into(),
                    ..Default::default()
                });
            }
            continue;
        }

        // 选择主窗口与次窗口
        let primary_win = if prov_prefix == "workbuddy" {
            valid_wins
                .iter()
                .copied()
                .find(|w| w.name.eq_ignore_ascii_case("Credits"))
                .or_else(|| valid_wins.iter().copied().find(|w| !w.name.eq_ignore_ascii_case("Total credits")))
                .or_else(|| valid_wins.first().copied())
        } else {
            // 优先选未到期里最快重置的窗口；都没有未到期窗口则选第一个有效窗口
            valid_wins
                .iter()
                .copied()
                .filter(|w| magpie_win_reset_ms(w, read_ms) > now)
                .min_by_key(|w| magpie_win_reset_ms(w, read_ms))
                .or_else(|| valid_wins.first().copied())
        };

        let Some(pw) = primary_win else {
            continue;
        };

        let p_reset_ms = magpie_win_reset_ms(pw, read_ms);
        let p_rem = (100.0 - pw.used).clamp(0.0, 100.0);
        let p_label = friendly_magpie_win_label(&pw.name);
        let cycle = cycle_from_win_name(&pw.name).to_string();

        let secondary_window = valid_wins
            .iter()
            .copied()
            .find(|w| w.name != pw.name && (prov_prefix != "workbuddy" || !w.name.eq_ignore_ascii_case("Total credits")))
            .map(|sw| QuotaWindow {
                label: friendly_magpie_win_label(&sw.name),
                remaining_pct: (100.0 - sw.used).clamp(0.0, 100.0),
                reset_at_ms: magpie_win_reset_ms(sw, read_ms),
                window_minutes: 0,
            });

        // 检查所有窗口是否存在即将过期的积分（如 WorkBuddy Extra credits `runsOut` / `runsOutAt`）
        for w in &valid_wins {
            if w.runs_out > 0.0 {
                if let Some(ro_ms) = parse_iso8601_ms(&w.runs_out_at) {
                    if ro_ms > now && (expiring_at_ms == 0 || ro_ms < expiring_at_ms) {
                        expiring_at_ms = ro_ms;
                        expiring_hint = format!(
                            "{:.0} 积分 · {}后过期",
                            w.runs_out,
                            format_countdown(ro_ms - now)
                        );
                    }
                }
            }
        }

        // 用量/余额明细（如 $10.00 余额 / 已用 286/500 积分）
        let mut usage_detail = String::new();
        if !q.balance.trim().is_empty() {
            usage_detail = format!("{} 余额", q.balance.trim());
        } else if pw.limit > 0.0 {
            if pw.unit.eq_ignore_ascii_case("usd") {
                usage_detail = format!("已用 ${:.2} / ${:.2}", pw.amount, pw.limit);
            } else {
                usage_detail = format!("已用 {:.0} / {:.0} 积分", pw.amount, pw.limit);
            }
        }

        let any_future_win = valid_wins
            .iter()
            .any(|w| magpie_win_reset_ms(w, read_ms) > now);
        let has_active_card = reset_card
            .as_ref()
            .map(|c| c.count > 0 && c.expires_at_ms.unwrap_or(0) > now)
            .unwrap_or(false);
        let is_stale = p_reset_ms > 0 && p_reset_ms <= now && !any_future_win;

        // 过期超过 48h 且既无余额/未过期重置卡的历史工作区，不占主界面，放进可自选区
        let expired_over_48h =
            is_stale && now.saturating_sub(p_reset_ms) > 48 * 3600 * 1000 && !has_active_card && q.balance.trim().is_empty();

        let plan_badge = if !q.plan.trim().is_empty() {
            let pb = format_plan_badge(&q.plan);
            if !p_label.is_empty() {
                format!("{pb} · {p_label}")
            } else {
                pb
            }
        } else if !p_label.is_empty() {
            p_label.clone()
        } else {
            "本地缓存".into()
        };

        let strengths = match prov_prefix.as_str() {
            "codex" => "快速迭代 / 终端工程",
            "claude" => "复杂重构 / 架构决策",
            "devin" => "异步 PR / 远程重构",
            "workbuddy" => "多端协同 / 积分池",
            "trae" => "IDE 多文件协作",
            _ => "日常编码辅助",
        }
        .to_string();

        let item = QuotaItem {
            id,
            provider: prov_prefix.clone(),
            account_id: acct_raw.clone(),
            account_label: acct_raw,
            is_active: false,
            name: disp_name,
            plan: plan_badge,
            color: default_color.into(),
            remaining_pct: p_rem,
            quota_known: true,
            cycle,
            window_label: if is_stale {
                "旧快照 · 切号刷新".into()
            } else if !p_label.is_empty() {
                p_label
            } else {
                "实测窗口".into()
            },
            reset_at_ms: p_reset_ms,
            auto_reset: false,
            secondary_window,
            reset_card,
            strengths,
            source: "local-live".into(),
            used_today_tokens: 0,
            used_window_tokens: 0,
            used_today_usd: 0.0,
            extra_accounts_count: 0,
            last_seen_ms: read_ms,
            usage_detail,
            expiring_hint,
            expiring_at_ms,
            data_origin: "magpie".into(),
            stale: is_stale,
            note: "从 ~/.config/magpie/quotas.json 纯本地只读".into(),
        };

        if is_core && !expired_over_48h {
            core.push(item);
        } else {
            extras.push(item);
        }
    }

    (core, extras)
}

fn collect_all_local_quotas(
    home: &Path,
    since_ms: u64,
    now: u64,
) -> (Vec<QuotaItem>, Vec<QuotaItem>) {
    let (mut magpie_core, mut magpie_extras) = scan_local_magpie_quotas(home, now);
    let (cx_core, cx_ext) = scan_local_codex(home, now);
    let (ag_core, ag_ext) = scan_local_antigravity(home, now);
    let (cc_core, cc_ext) = scan_local_claude(home, since_ms, now);
    let cur_core = scan_local_cursor(home, now);

    let mut core = Vec::new();
    let mut extras = Vec::new();

    // 1. 合并 Codex：以邮箱对齐原生 ~/.codex/auth.json + sessions 与 Magpie 快照，按时间戳谁更新采信谁，并保留官方重置卡
    let native_codex = cx_core.into_iter().next();
    let active_codex_email = native_codex
        .as_ref()
        .map(|c| extract_email_prefix(&c.account_label))
        .unwrap_or_default();
    let mut matched_codex = false;
    for item in magpie_core.iter_mut().filter(|i| i.provider == "codex") {
        let item_email = extract_email_prefix(&item.account_label);
        if !active_codex_email.is_empty() && item_email == active_codex_email {
            item.is_active = true;
            matched_codex = true;
            if let Some(ref nc) = native_codex {
                item.used_window_tokens = nc.used_window_tokens;
                item.extra_accounts_count = nc.extra_accounts_count;
                // 若原生会话 rate_limits 更新且未过期，更新百分比/窗口但保留官方重置卡
                if nc.quota_known
                    && nc.reset_at_ms > now
                    && nc.last_seen_ms > item.last_seen_ms
                {
                    item.remaining_pct = nc.remaining_pct;
                    item.reset_at_ms = nc.reset_at_ms;
                    item.window_label = nc.window_label.clone();
                    item.secondary_window = nc.secondary_window.clone();
                    item.last_seen_ms = nc.last_seen_ms;
                    item.stale = false;
                }
            }
        }
    }
    if !matched_codex {
        if let Some(nc) = native_codex {
            core.push(nc);
        }
    }

    // 2. 合并 Antigravity：以当前登录邮箱匹配，防止多条无百分比的旧 Google 账号卡片霸占主界面
    let native_ag = ag_core.into_iter().next();
    let active_ag_email = native_ag
        .as_ref()
        .map(|a| extract_email_prefix(&a.account_label))
        .unwrap_or_default();
    let mut matched_ag = false;
    let mut ag_core_filtered = Vec::new();
    let ag_all: Vec<QuotaItem> = magpie_core
        .iter()
        .filter(|i| i.provider == "antigravity")
        .cloned()
        .collect();
    let ag_extra_cnt_from_magpie = ag_all.len().saturating_sub(1) as u32;
    for mut ag in ag_all {
        let email = extract_email_prefix(&ag.account_label);
        let is_cur = !active_ag_email.is_empty() && email == active_ag_email;
        if is_cur || (!matched_ag && active_ag_email.is_empty()) {
            ag.is_active = true;
            matched_ag = true;
            if let Some(ref na) = native_ag {
                ag.used_window_tokens = na.used_window_tokens;
                ag.extra_accounts_count = na.extra_accounts_count.max(ag_extra_cnt_from_magpie);
                if !ag.quota_known && na.reset_at_ms > now {
                    ag.reset_at_ms = na.reset_at_ms;
                    ag.window_label = na.window_label.clone();
                }
            }
            ag_core_filtered.push(ag);
        } else if ag.quota_known {
            ag_core_filtered.push(ag);
        } else {
            extras.push(ag);
        }
    }
    magpie_core.retain(|i| i.provider != "antigravity");
    magpie_core.extend(ag_core_filtered);
    if !matched_ag {
        if let Some(na) = native_ag {
            core.push(na);
        }
    }

    // 把其他未在 extras 去重的 Magpie core 纳入主列表
    core.extend(magpie_core);
    core.extend(cc_core);
    core.extend(cur_core);

    let present_ids: HashSet<String> = core.iter().map(|i| i.id.clone()).collect();
    let has_magpie_trae = core.iter().any(|i| i.provider == "trae");
    let magpie_wb_labels: HashSet<String> = core
        .iter()
        .filter(|i| i.provider == "workbuddy")
        .map(|i| i.account_label.trim().to_lowercase())
        .collect();
    let has_magpie_doubao = core.iter().any(|i| i.provider == "doubao");

    // 其他副号、小众工具、回退源进入 opt_in_extras（不喧宾夺主）
    extras.extend(magpie_extras.drain(..).filter(|e| !present_ids.contains(&e.id)));
    let has_magpie_codex = core
        .iter()
        .any(|i| i.provider == "codex" && i.data_origin == "magpie");
    if !has_magpie_codex {
        extras.extend(cx_ext);
    }
    extras.extend(ag_ext);
    extras.extend(cc_ext);

    for wb in scan_local_workbuddy(home, now) {
        if !magpie_wb_labels.contains(&wb.account_label.trim().to_lowercase()) {
            extras.push(wb);
        }
    }
    if !has_magpie_trae {
        extras.extend(scan_local_trae(home, now));
    }
    if !core.iter().any(|i| i.provider == "kiro") && !extras.iter().any(|i| i.provider == "kiro") {
        extras.extend(scan_local_kiro(home, now));
    }
    if !core.iter().any(|i| i.provider == "copilot")
        && !extras.iter().any(|i| i.provider == "copilot")
    {
        extras.extend(scan_local_copilot(home, now));
    }
    if !has_magpie_doubao {
        extras.extend(scan_local_doubao(home, now));
    }

    (core, extras)
}

fn apply_detected_to_existing(ex: &mut QuotaItem, det: QuotaItem) {
    ex.provider = det.provider;
    ex.account_id = det.account_id;
    ex.is_active = det.is_active;
    if !det.account_label.is_empty()
        && !(det.account_label.starts_with("Codex 历史号")
            && !ex.account_label.is_empty()
            && !ex.account_label.starts_with("Codex 历史号"))
    {
        ex.account_label = det.account_label;
    }
    if ex.source != "manual" && !det.plan.is_empty() {
        ex.plan = det.plan;
    }
    ex.used_window_tokens = det.used_window_tokens;
    ex.used_today_usd = det.used_today_usd;
    ex.extra_accounts_count = det.extra_accounts_count;
    ex.last_seen_ms = det.last_seen_ms;
    ex.usage_detail = det.usage_detail;
    ex.expiring_hint = det.expiring_hint;
    ex.expiring_at_ms = det.expiring_at_ms;
    ex.data_origin = det.data_origin;
    ex.stale = det.stale;
    if det.reset_card.is_some() && ex.source != "manual" {
        ex.reset_card = det.reset_card;
    }

    if det.source == "local-live" && ex.source != "manual" {
        ex.remaining_pct = det.remaining_pct;
        ex.reset_at_ms = det.reset_at_ms;
        ex.auto_reset = det.auto_reset;
        ex.window_label = det.window_label;
        ex.secondary_window = det.secondary_window;
        ex.cycle = det.cycle;
        ex.quota_known = true;
        ex.source = "local-live".into();
        ex.note = det.note;
    } else if ex.source != "manual" {
        ex.window_label = det.window_label;
        ex.reset_at_ms = det.reset_at_ms;
        ex.quota_known = false;
        ex.source = det.source;
        ex.note = det.note;
    }
}

fn merge_detected_items(store: &mut QuotaStore, detected: Vec<QuotaItem>) -> bool {
    let mut dirty = false;
    let hidden: HashSet<&str> = store.hidden_ids.iter().map(String::as_str).collect();
    let detected_providers: HashSet<String> = detected.iter().map(|d| d.provider.clone()).collect();

    for existing in &mut store.items {
        if existing.provider.is_empty() {
            existing.provider = infer_provider_from_id(&existing.id);
        }
        if detected_providers.contains(&existing.provider) && existing.is_active {
            existing.is_active = false;
        }
    }

    for det in detected {
        if hidden.contains(det.id.as_str()) {
            continue;
        }
        if let Some(ex) = store.items.iter_mut().find(|x| x.id == det.id) {
            apply_detected_to_existing(ex, det);
            dirty = true;
        } else {
            store.items.push(det);
            dirty = true;
        }
    }
    dirty
}

fn soonest_deadline_ms(item: &QuotaItem, now: u64) -> u64 {
    let mut best = if item.reset_at_ms > now {
        item.reset_at_ms
    } else {
        0
    };
    if item.expiring_at_ms > now && (best == 0 || item.expiring_at_ms < best) {
        best = item.expiring_at_ms;
    }
    if let Some(rc) = item.reset_card.as_ref() {
        if rc.enabled && rc.count > 0 {
            if let Some(exp) = rc.expires_at_ms {
                if exp > now && (best == 0 || exp < best) {
                    best = exp;
                }
            }
        }
    }
    best
}

pub fn format_countdown(ms: u64) -> String {
    let total_sec = ms / 1000;
    let d = total_sec / 86_400;
    let h = (total_sec % 86_400) / 3600;
    let m = (total_sec % 3600) / 60;
    if d > 0 {
        format!("{d}天{h}小时")
    } else if h > 0 {
        format!("{h}小时{m}分")
    } else {
        format!("{}分", m.max(1))
    }
}

pub fn sort_quotas_soonest_first(items: &mut [QuotaItem], now: u64) {
    items.sort_by(|a, b| {
        let da = soonest_deadline_ms(a, now);
        let db = soonest_deadline_ms(b, now);
        let bucket = |it: &QuotaItem, dl: u64| -> u8 {
            if it.quota_known {
                if it.stale {
                    4
                } else if it.remaining_pct <= 5.0 {
                    5
                } else if dl > now && dl <= now.saturating_add(DAY_MS) {
                    0
                } else {
                    1
                }
            } else if it.is_active {
                2
            } else {
                3
            }
        };
        let ba = bucket(a, da);
        let bb = bucket(b, db);
        ba.cmp(&bb)
            .then_with(|| {
                if ba <= 1 {
                    let eff_a = if da > now { da } else { u64::MAX };
                    let eff_b = if db > now { db } else { u64::MAX };
                    eff_a.cmp(&eff_b)
                } else if ba == 2 {
                    b.used_today_tokens.cmp(&a.used_today_tokens)
                } else {
                    b.last_seen_ms.cmp(&a.last_seen_ms)
                }
            })
            .then_with(|| {
                b.remaining_pct
                    .partial_cmp(&a.remaining_pct)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| b.is_active.cmp(&a.is_active))
            .then_with(|| a.id.cmp(&b.id))
    });
}

pub fn compute_recommendation(items: &[QuotaItem], now: u64) -> QuotaRecommendation {
    if items.is_empty() {
        return QuotaRecommendation {
            primary_id: String::new(),
            primary_name: "未发现本地 AI 订阅".into(),
            urgency: "low".into(),
            headline: "未检测到本机登录记录 · 点左下角手动添加".into(),
            reason: "仅读取本机已落盘的缓存/日志，绝不走反代或远程探测以防封号。".into(),
            secondary_tip: String::new(),
        };
    }

    let known_items: Vec<&QuotaItem> = items
        .iter()
        .filter(|it| it.quota_known && !it.stale)
        .collect();
    let fallback_known: Vec<&QuotaItem> = if known_items.is_empty() {
        items.iter().filter(|it| it.quota_known).collect()
    } else {
        known_items
    };

    // 优先看有实测/已校准余量且即将重置或有即将过期积分的条目（防浪费）
    let urgent_candidate = fallback_known
        .iter()
        .copied()
        .filter(|it| {
            let dl = soonest_deadline_ms(it, now);
            it.remaining_pct >= 15.0 && dl > now && dl <= now.saturating_add(DAY_MS)
        })
        .min_by_key(|it| soonest_deadline_ms(it, now));

    let best_avail = fallback_known
        .iter()
        .copied()
        .filter(|it| it.remaining_pct > 5.0)
        .max_by(|a, b| {
            a.remaining_pct
                .partial_cmp(&b.remaining_pct)
                .unwrap_or(std::cmp::Ordering::Equal)
        });

    let (primary_id, primary_name, urgency, headline, reason) = if let Some(it) = urgent_candidate
    {
        let dl = soonest_deadline_ms(it, now);
        let left_str = format_countdown(dl.saturating_sub(now));
        let pct = it.remaining_pct.round() as i64;
        let who = if it.account_label.is_empty() {
            it.name.clone()
        } else {
            format!("{} ({})", it.name, it.account_label)
        };
        (
            it.id.clone(),
            it.name.clone(),
            "urgent".to_string(),
            format!("优先消耗：{}（防过期浪费）", who),
            format!(
                "剩余 {pct}% 且将在 {left_str} 后重置/过期，推荐优先承接「{}」。",
                if it.strengths.is_empty() {
                    "主力编码"
                } else {
                    &it.strengths
                }
            ),
        )
    } else if let Some(it) = best_avail {
        let dl = soonest_deadline_ms(it, now);
        let reset_hint = if dl > now {
            format!(" · 距重置 {}", format_countdown(dl - now))
        } else {
            String::new()
        };
        let pct = it.remaining_pct.round() as i64;
        let who = if it.account_label.is_empty() {
            it.name.clone()
        } else {
            format!("{} · {}", it.name, it.account_label)
        };
        (
            it.id.clone(),
            it.name.clone(),
            "good".to_string(),
            format!("当前实测主力：{}", who),
            format!(
                "余量充足（{pct}%{reset_hint}），适合处理「{}」。",
                if it.strengths.is_empty() {
                    "高强度编码"
                } else {
                    &it.strengths
                }
            ),
        )
    } else if !fallback_known.is_empty() {
        let soonest = fallback_known[0];
        let dl = soonest_deadline_ms(soonest, now);
        let left_str = if dl > now {
            format!("最快 {} 后刷新", format_countdown(dl - now))
        } else {
            "等待下轮窗口刷新".into()
        };
        (
            soonest.id.clone(),
            soonest.name.clone(),
            "low".to_string(),
            format!("已计量账号额度较低 · 关注 {}", soonest.name),
            format!("{left_str}，可切换下方其他本地账号或校准手动余量。"),
        )
    } else {
        let active_obs = items
            .iter()
            .find(|it| it.is_active)
            .unwrap_or(&items[0]);
        let obs_names: Vec<&str> = items
            .iter()
            .filter(|it| it.is_active)
            .take(3)
            .map(|it| it.name.as_str())
            .collect();
        (
            active_obs.id.clone(),
            active_obs.name.clone(),
            "good".to_string(),
            format!("已纯本地发现 {} 个本机账号", items.len()),
            format!(
                "当前在线：{}。点「设额度」或「+ 重置卡」可手动同步余量。",
                obs_names.join(" · ")
            ),
        )
    };

    // 重置卡提醒窗扩展至 7 天，避免 Codex 3 天后过期的官方重置卡漏报
    let expiring_card = items
        .iter()
        .filter_map(|it| {
            let rc = it.reset_card.as_ref()?;
            if !rc.enabled || rc.count == 0 {
                return None;
            }
            let exp = rc.expires_at_ms?;
            if exp > now && exp <= now.saturating_add(7 * DAY_MS) {
                Some((it, rc, exp))
            } else {
                None
            }
        })
        .min_by_key(|x| x.2);

    let expiring_credits = items
        .iter()
        .filter(|it| it.expiring_at_ms > now && it.expiring_at_ms <= now.saturating_add(7 * DAY_MS) && !it.expiring_hint.is_empty())
        .min_by_key(|it| it.expiring_at_ms);

    let secondary_tip = if let Some((it, rc, exp)) = expiring_card {
        let left = format_countdown(exp.saturating_sub(now));
        let lbl = if rc.label.is_empty() {
            "重置卡"
        } else {
            &rc.label
        };
        let who = if it.account_label.is_empty() {
            it.name.clone()
        } else {
            format!("{} ({})", it.name, it.account_label)
        };
        format!(
            "{} 的「{}」将于 {} 后过期：建议先消耗余量再用卡！",
            who, lbl, left
        )
    } else if let Some(it) = expiring_credits {
        format!(
            "临期积分提醒：{}（{}）— {}，建议优先用完。",
            it.name,
            if it.account_label.is_empty() { "当前账号" } else { &it.account_label },
            it.expiring_hint
        )
    } else if let Some(backup) = items
        .iter()
        .find(|it| it.id != primary_id && ((it.quota_known && !it.stale && it.remaining_pct > 25.0) || it.is_active))
    {
        if backup.quota_known {
            format!(
                "备选可用：{}（余 {:.0}%）可弹性分担日常编码任务。",
                backup.name, backup.remaining_pct
            )
        } else {
            format!(
                "同机备用：{}（{}）已在本地登录，随时可切换承接任务。",
                backup.name,
                if backup.account_label.is_empty() {
                    "本地在线"
                } else {
                    &backup.account_label
                }
            )
        }
    } else {
        String::new()
    };

    QuotaRecommendation {
        primary_id,
        primary_name,
        urgency,
        headline,
        reason,
        secondary_tip,
    }
}

pub fn build_dashboard_in(home: &Path, since_ms: u64, now: u64) -> Result<QuotaDashboard, String> {
    // The slow scan runs outside the transaction. Merge into the latest user settings.
    let (core_active, opt_in_extras) = collect_all_local_quotas(home, since_ms, now);
    let token_report = scan_daily_tokens_in(home, since_ms);
    let _lock = lock_store(home)?;
    let mut store = load_or_init_store(home, now)?;
    let mut dirty = false;

    // 1. 滚转用户手动启用了 auto_reset 且已到期的周期重置窗口
    for item in &mut store.items {
        if item.provider.is_empty() {
            item.provider = infer_provider_from_id(&item.id);
        }
        if item.auto_reset && item.quota_known && item.reset_at_ms > 0 && item.reset_at_ms <= now {
            let period = cycle_duration_ms(&item.cycle).max(60_000);
            while item.reset_at_ms <= now {
                item.reset_at_ms += period;
            }
            item.remaining_pct = 100.0;
            dirty = true;
        }
        if let Some(ref mut rc) = item.reset_card {
            if let Some(cd) = rc.cooldown_until_ms {
                if cd <= now {
                    rc.cooldown_until_ms = None;
                    dirty = true;
                }
            }
        }
    }

    // 2. 纯本地只读扫描：主流活跃账号进入主列表，其余历史号与小众工具放入「本机发现（点选加入）」
    if merge_detected_items(&mut store, core_active) {
        dirty = true;
    }

    let mut discovered_extras = Vec::new();
    for extra in opt_in_extras {
        if let Some(ex) = store.items.iter_mut().find(|x| x.id == extra.id) {
            apply_detected_to_existing(ex, extra);
            dirty = true;
        } else {
            discovered_extras.push(extra);
        }
    }

    // 3. 融合本地今日真实 Token 消耗（归属到对应工具的当前活跃账号，或唯一账号）
    let active_providers: HashSet<String> = store
        .items
        .iter()
        .filter(|other| other.is_active)
        .map(|other| other.provider.clone())
        .collect();
    for item in &mut store.items {
        let same_provider_active_exists = active_providers.contains(&item.provider);
        let should_attach_today =
            item.is_active || !same_provider_active_exists || item.id == item.provider;
        item.used_today_tokens = if should_attach_today {
            token_report
                .tools
                .iter()
                .find(|t| t.id == item.provider || t.id == item.id)
                .map(|t| t.total_tokens)
                .unwrap_or(0)
        } else {
            0
        };
    }

    if dirty {
        write_store(home, &store)?;
    }

    sort_quotas_soonest_first(&mut store.items, now);
    let recommendation = compute_recommendation(&store.items, now);
    Ok(QuotaDashboard {
        now_ms: now,
        items: store.items,
        discovered_extras,
        recommendation,
        widget: store.widget,
    })
}

pub fn should_auto_open_widget() -> bool {
    user_home()
        .and_then(|h| {
            let _lock = lock_store(&h).ok()?;
            Some(load_or_init_store(&h, now_ms()).ok()?.widget.auto_open)
        })
        .unwrap_or(false)
}

pub fn mask_account_label(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    // A leading @ is a user handle, while an email may be followed by an organization label.
    if let Some(handle) = trimmed.strip_prefix('@') {
        return format!("@{}***", handle.chars().take(2).collect::<String>());
    }
    if let Some((local, domain)) = trimmed
        .split_whitespace()
        .next()
        .and_then(|label| label.split_once('@'))
    {
        let prefix: String = local.chars().take(2).collect();
        if domain.is_empty() {
            return format!("{prefix}***");
        }
        return format!("{prefix}***@{domain}");
    }
    let count = trimmed.chars().count();
    if count <= 2 {
        return "***".to_string();
    }
    if count <= 6 {
        let prefix: String = trimmed.chars().take(2).collect();
        return format!("{prefix}***");
    }
    let prefix: String = trimmed.chars().take(2).collect();
    let suffix: String = trimmed
        .chars()
        .rev()
        .take(2)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("{prefix}***{suffix}")
}

// Keyed per process: callers can correlate refreshes without receiving a login or UUID.
fn public_quota_id(id: &str) -> String {
    use std::hash::{BuildHasher, RandomState};
    static KEY: std::sync::LazyLock<RandomState> = std::sync::LazyLock::new(RandomState::new);
    format!("quota-{:016x}", KEY.hash_one(id))
}

pub fn build_local_quota_summary_json_in(
    home: &Path,
    since_ms: u64,
    now: u64,
) -> Result<Value, String> {
    let dash = build_dashboard_in(home, since_ms, now)?;
    let sanitized_items: Vec<QuotaItem> = dash
        .items
        .into_iter()
        .map(|mut it| {
            it.id = public_quota_id(&it.id);
            it.account_label = mask_account_label(&it.account_label);
            it
        })
        .collect();
    let rec = compute_recommendation(&sanitized_items, now);
    let items_json: Vec<Value> = sanitized_items
        .iter()
        .map(|it| {
            json!({
                "id": it.id,
                "provider": it.provider,
                "name": it.name,
                "plan": it.plan,
                "account_label": it.account_label,
                "is_active": it.is_active,
                "quota_known": it.quota_known,
                "remaining_pct": it.remaining_pct,
                "reset_at_ms": it.reset_at_ms,
                "stale": it.stale,
                "used_today_tokens": it.used_today_tokens,
                "source": it.source,
                "reset_card": it.reset_card.as_ref().map(|rc| json!({
                    "label": rc.label,
                    "count": rc.count,
                    "expires_at_ms": rc.expires_at_ms,
                })),
            })
        })
        .collect();

    Ok(json!({
        "ok": true,
        "now_ms": dash.now_ms,
        "pure_local": true,
        "recommendation": {
            "primary_id": rec.primary_id,
            "primary_name": rec.primary_name,
            "urgency": rec.urgency,
            "headline": rec.headline,
            "reason": rec.reason,
            "secondary_tip": rec.secondary_tip,
        },
        "items": items_json,
    }))
}

pub fn get_local_quota_summary_json() -> Result<Value, String> {
    let now = now_ms();
    let since_ms = now.saturating_sub(DAY_MS);
    match user_home() {
        Some(home) => build_local_quota_summary_json_in(&home, since_ms, now),
        None => Ok(json!({
            "ok": true,
            "now_ms": now,
            "pure_local": true,
            "recommendation": {
                "primary_id": "",
                "primary_name": "未发现本地 AI 订阅",
                "urgency": "low",
                "headline": "未检测到本机登录记录 · 点左下角手动添加",
                "reason": "仅读取本机已落盘的缓存/日志，绝不走反代或远程探测以防封号。",
                "secondary_tip": "",
            },
            "items": [],
        })),
    }
}

#[tauri::command]
pub async fn get_ai_quotas(since_ms: u64) -> Result<QuotaDashboard, String> {
    let now = now_ms();
    tauri::async_runtime::spawn_blocking(move || match user_home() {
        Some(home) => build_dashboard_in(&home, since_ms, now),
        None => Ok(QuotaDashboard::default()),
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn save_ai_quota_item(item: QuotaItem, since_ms: u64) -> Result<QuotaDashboard, String> {
    let now = now_ms();
    tauri::async_runtime::spawn_blocking(move || {
        let home = user_home().ok_or_else(|| "无法定位用户主目录".to_string())?;
        let lock = lock_store(&home)?;
        let mut store = load_or_init_store(&home, now)?;
        let mut clean = item;
        let clean_id: String = clean
            .id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.'))
            .collect();
        clean.id = if clean_id.is_empty() {
            let p = if clean.provider.trim().is_empty() {
                "custom"
            } else {
                clean.provider.trim()
            };
            format!("{p}::{now}")
        } else {
            clean_id.to_lowercase()
        };
        if clean.provider.trim().is_empty() {
            clean.provider = infer_provider_from_id(&clean.id);
        }
        clean.remaining_pct = clean.remaining_pct.clamp(0.0, 100.0);
        if clean.color.trim().is_empty() {
            clean.color = "#38bdf8".into();
        }
        if clean.quota_known {
            if clean.source.trim().is_empty() || clean.source == "local-obs" {
                clean.source = "manual".into();
            }
        } else if clean.source.trim().is_empty() {
            clean.source = "manual".into();
        }

        store.hidden_ids.retain(|hid| hid != &clean.id);
        if let Some(pos) = store.items.iter().position(|x| x.id == clean.id) {
            store.items[pos] = clean;
        } else {
            store.items.push(clean);
        }
        write_store(&home, &store)?;
        drop(lock);
        build_dashboard_in(&home, since_ms, now)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn delete_ai_quota_item(id: String, since_ms: u64) -> Result<QuotaDashboard, String> {
    let now = now_ms();
    tauri::async_runtime::spawn_blocking(move || {
        let home = user_home().ok_or_else(|| "无法定位用户主目录".to_string())?;
        let lock = lock_store(&home)?;
        let mut store = load_or_init_store(&home, now)?;
        store.items.retain(|x| x.id != id);
        if !id.is_empty() && !store.hidden_ids.contains(&id) {
            store.hidden_ids.push(id);
        }
        write_store(&home, &store)?;
        drop(lock);
        build_dashboard_in(&home, since_ms, now)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn apply_reset_card(item: &mut QuotaItem, now: u64) -> Result<(), String> {
    let Some(ref mut rc) = item.reset_card else {
        return Err("该订阅未配置重置卡".to_string());
    };
    if !rc.enabled {
        return Err("重置卡未启用".to_string());
    }
    if let Some(cd) = rc.cooldown_until_ms {
        if cd > now {
            return Err(format!("重置卡冷却中，还需 {}", format_countdown(cd - now)));
        }
    }
    if rc.count == 0 {
        return Err("可用重置卡数量为 0".to_string());
    }
    item.quota_known = true;
    item.remaining_pct = 100.0;
    item.reset_at_ms = now + cycle_duration_ms(&item.cycle).max(60_000);
    rc.count = rc.count.saturating_sub(1);
    if rc.cooldown_hours > 0 {
        rc.cooldown_until_ms = Some(now + u64::from(rc.cooldown_hours) * 3600 * 1000);
    }
    Ok(())
}

#[tauri::command]
pub async fn use_ai_reset_card(id: String, since_ms: u64) -> Result<QuotaDashboard, String> {
    let now = now_ms();
    tauri::async_runtime::spawn_blocking(move || {
        let home = user_home().ok_or_else(|| "无法定位用户主目录".to_string())?;
        let lock = lock_store(&home)?;
        let mut store = load_or_init_store(&home, now)?;
        let Some(item) = store.items.iter_mut().find(|x| x.id == id) else {
            return Err("未找到对应 AI 订阅".to_string());
        };
        apply_reset_card(item, now)?;
        write_store(&home, &store)?;
        drop(lock);
        build_dashboard_in(&home, since_ms, now)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn default_widget_position(app: &AppHandle, w: f64, h: f64, snap: Option<&str>) -> Option<(f64, f64)> {
    let ref_win = app
        .get_webview_window("quota-widget")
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

    let pos = match snap.unwrap_or("top-right") {
        "top-left" => (ax + 2.0, ay + 2.0),
        "bottom-left" => (ax + 2.0, ay + (ah - h - 2.0).max(2.0)),
        "bottom-right" => (ax + (aw - w - 2.0).max(2.0), ay + (ah - h - 2.0).max(2.0)),
        _ => (ax + (aw - w - 2.0).max(2.0), ay + 2.0),
    };
    Some(pos)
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

pub fn open_quota_widget_inner(app: &AppHandle, mode: Option<String>) -> Result<(), String> {
    open_quota_widget_inner_with_focus(app, mode, true)
}

pub fn open_quota_widget_inner_with_focus(
    app: &AppHandle,
    mode: Option<String>,
    allow_focus: bool,
) -> Result<(), String> {
    let mode_str = mode.unwrap_or_else(|| "card".to_string());
    let home_opt = user_home();
    let lock = home_opt.as_deref().map(lock_store).transpose()?;
    let mut store = home_opt
        .as_ref()
        .map(|h| load_or_init_store(h, now_ms()))
        .transpose()?
        .unwrap_or_default();
    if mode_str == "desktop" {
        store.widget.always_on_top = false;
        if let Some(ref h) = home_opt {
            write_store(h, &store)?;
        }
    }
    drop(lock);
    let prefs = store.widget;
    let should_focus = allow_focus && mode_str != "desktop";

    if let Some(win) = app.get_webview_window("quota-widget") {
        let _ = win.unminimize();
        apply_widget_layer(&win, prefs.always_on_top);
        let _ = win.show();
        if should_focus {
            let _ = win.set_focus();
        }
        let _ = win.emit("quota-widget-mode", &mode_str);
        return Ok(());
    }

    let h = if prefs.compact { WIDGET_H_MINI } else { WIDGET_H_FULL };
    let url = format!("quota-widget.html?mode={mode_str}");
    let mut builder = WebviewWindowBuilder::new(app, "quota-widget", WebviewUrl::App(url.into()))
        .title("VibePaw · AI 额度与桌面卡片")
        .inner_size(WIDGET_W, h)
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
    } else if let Some((px, py)) = default_widget_position(app, WIDGET_W, h, Some("top-right")) {
        builder = builder.position(px, py);
    }

    let win = builder
        .build()
        .map_err(|e| format!("无法打开桌面卡片窗口: {e}"))?;
    apply_widget_layer(&win, prefs.always_on_top);
    let _ = win.show();
    if should_focus {
        let _ = win.set_focus();
    }
    Ok(())
}

#[tauri::command]
pub async fn open_quota_widget(app: AppHandle, mode: Option<String>) -> Result<(), String> {
    open_quota_widget_inner(&app, mode)
}

#[tauri::command]
pub fn set_quota_widget_options(
    app: AppHandle,
    always_on_top: Option<bool>,
    compact: Option<bool>,
    snap: Option<String>,
    auto_open: Option<bool>,
    pos: Option<[f64; 2]>,
    theme: Option<String>,
    opacity: Option<u8>,
) -> Result<WidgetPrefs, String> {
    let home = user_home().ok_or_else(|| "无法定位用户主目录".to_string())?;
    let _lock = lock_store(&home)?;
    let mut store = load_or_init_store(&home, now_ms())?;

    if let Some(v) = always_on_top {
        store.widget.always_on_top = v;
        if let Some(win) = app.get_webview_window("quota-widget") {
            apply_widget_layer(&win, v);
        }
    }
    if let Some(v) = compact {
        store.widget.compact = v;
        if let Some(win) = app.get_webview_window("quota-widget") {
            let h = if v { WIDGET_H_MINI } else { WIDGET_H_FULL };
            let _ = win.set_size(tauri::LogicalSize::new(WIDGET_W, h));
        }
    }
    if let Some(v) = auto_open {
        store.widget.auto_open = v;
    }
    if let Some(t) = theme {
        store.widget.theme = sanitize_widget_theme(&t);
    }
    if let Some(op) = opacity {
        store.widget.opacity = sanitize_widget_opacity(op);
    }
    if let Some([x, y]) = pos {
        store.widget.x = Some(x);
        store.widget.y = Some(y);
    }
    if let Some(ref corner) = snap {
        let h = if store.widget.compact {
            WIDGET_H_MINI
        } else {
            WIDGET_H_FULL
        };
        if let Some((nx, ny)) = default_widget_position(&app, WIDGET_W, h, Some(corner.as_str())) {
            store.widget.x = Some(nx);
            store.widget.y = Some(ny);
            if let Some(win) = app.get_webview_window("quota-widget") {
                let _ = win.set_position(tauri::LogicalPosition::new(nx, ny));
            }
        }
    }

    write_store(&home, &store)?;
    Ok(store.widget)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture_app_support(home: &Path) -> PathBuf {
        if cfg!(windows) {
            home.join("AppData/Roaming")
        } else {
            home.join("Library/Application Support")
        }
    }

    #[test]
    fn windows_path_comparison_ignores_case_and_separators() {
        assert!(same_windows_path(
            Path::new(r"C:\Users\Alice\"),
            Path::new("c:/users/alice")
        ));
        assert!(!same_windows_path(
            Path::new(r"C:\Users\Alice"),
            Path::new(r"C:\Temp\fixture")
        ));
    }

    #[cfg(windows)]
    #[test]
    fn alternate_profile_only_searches_its_own_app_data() {
        let dir = tempfile::tempdir().unwrap();
        let roots = app_support_candidates(dir.path());
        assert_eq!(roots[0], fixture_app_support(dir.path()));
        assert!(roots.iter().all(|root| root.starts_with(dir.path())));
    }

    #[test]
    fn unreadable_store_is_preserved_for_recovery() {
        let dir = tempfile::tempdir().unwrap();
        let lock = lock_store(dir.path()).unwrap();
        let path = store_path(dir.path());
        std::fs::write(&path, b"{").unwrap();
        drop(lock);
        assert!(build_dashboard_in(dir.path(), 0, 42).is_err());
        assert_eq!(std::fs::read(path).unwrap(), b"{");
    }

    #[test]
    fn public_summary_masks_ids_in_items_and_recommendations() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = default_store(42);
        store.items.push(QuotaItem {
            id: "codex::private-account-123".into(),
            provider: "codex".into(),
            account_id: "private-account-123".into(),
            account_label: "alice@example.com".into(),
            name: "Codex".into(),
            source: "manual".into(),
            quota_known: true,
            remaining_pct: 75.0,
            ..Default::default()
        });
        write_store(dir.path(), &store).unwrap();
        let summary = build_local_quota_summary_json_in(dir.path(), 0, 42).unwrap();
        let raw = summary.to_string();
        assert!(!raw.contains("private-account-123") && !raw.contains("alice@example.com"));
        assert_eq!(mask_account_label("@private-login"), "@pr***");
        let id = &summary["items"][0]["id"];
        assert_eq!(summary["recommendation"]["primary_id"], *id);
        assert_eq!(id, &public_quota_id("codex::private-account-123"));
        assert_eq!(summary["items"][0]["account_label"], "al***@example.com");
    }

    #[test]
    fn dashboard_refresh_reads_widget_changes_after_acquiring_lock() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().to_owned();
        let lock = lock_store(dir.path()).unwrap();
        let mut store = load_or_init_store(dir.path(), 42).unwrap();
        let refresh = std::thread::spawn(move || build_dashboard_in(&home, 0, 42));
        store.widget.opacity = 77;
        write_store(dir.path(), &store).unwrap();
        drop(lock);
        assert_eq!(refresh.join().unwrap().unwrap().widget.opacity, 77);
        assert_eq!(
            load_or_init_store(dir.path(), 42).unwrap().widget.opacity,
            77
        );
    }

    #[test]
    fn sorts_soonest_expiring_with_remaining_quota_first() {
        let now = 1_700_000_000_000u64;
        let h = 3_600_000u64;
        let mut items = vec![
            QuotaItem {
                id: "empty_soon".into(),
                name: "Exhausted Soon".into(),
                quota_known: true,
                remaining_pct: 0.0,
                reset_at_ms: now + h,
                ..Default::default()
            },
            QuotaItem {
                id: "obs_active".into(),
                name: "Local Observed".into(),
                quota_known: false,
                is_active: true,
                ..Default::default()
            },
            QuotaItem {
                id: "later".into(),
                name: "Reset Later".into(),
                quota_known: true,
                remaining_pct: 90.0,
                reset_at_ms: now + 10 * h,
                ..Default::default()
            },
            QuotaItem {
                id: "urgent".into(),
                name: "Expiring Soonest".into(),
                quota_known: true,
                remaining_pct: 45.0,
                reset_at_ms: now + 2 * h,
                ..Default::default()
            },
        ];

        sort_quotas_soonest_first(&mut items, now);
        assert_eq!(items[0].id, "urgent");
        assert_eq!(items[1].id, "later");
        assert_eq!(items[2].id, "obs_active");
        assert_eq!(items[3].id, "empty_soon");
    }

    #[test]
    fn generates_reset_card_and_waste_avoidance_recommendation() {
        let now = 1_700_000_000_000u64;
        let h = 3_600_000u64;
        let mut items = vec![
            QuotaItem {
                id: "cursor".into(),
                name: "Cursor".into(),
                quota_known: true,
                remaining_pct: 90.0,
                reset_at_ms: now + 12 * DAY_MS,
                strengths: "补全".into(),
                ..Default::default()
            },
            QuotaItem {
                id: "claude".into(),
                name: "Claude Code".into(),
                quota_known: true,
                remaining_pct: 55.0,
                reset_at_ms: now + 2 * h,
                strengths: "复杂重构".into(),
                reset_card: Some(ResetCardConfig {
                    enabled: true,
                    label: "额度重置卡".into(),
                    count: 1,
                    expires_at_ms: Some(now + 10 * h),
                    cooldown_until_ms: None,
                    cooldown_hours: 72,
                }),
                ..Default::default()
            },
        ];

        sort_quotas_soonest_first(&mut items, now);
        let rec = compute_recommendation(&items, now);
        assert_eq!(rec.primary_id, "claude");
        assert_eq!(rec.urgency, "urgent");
        assert!(rec.headline.contains("防过期浪费"));
        assert!(rec.secondary_tip.contains("额度重置卡"));
    }

    #[test]
    fn uses_reset_card_and_restores_quota_to_100() {
        let now = 1_700_000_000_000u64;
        let mut item = QuotaItem {
            id: "claude".into(),
            name: "Claude Code".into(),
            quota_known: true,
            remaining_pct: 12.0,
            cycle: "5h".into(),
            reset_at_ms: now + 3_600_000,
            reset_card: Some(ResetCardConfig {
                enabled: true,
                label: "重置卡".into(),
                count: 2,
                expires_at_ms: Some(now + 20_000_000),
                cooldown_until_ms: None,
                cooldown_hours: 48,
            }),
            ..Default::default()
        };

        apply_reset_card(&mut item, now).unwrap();
        assert_eq!(item.remaining_pct, 100.0);
        assert_eq!(item.reset_card.as_ref().unwrap().count, 1);
        assert!(apply_reset_card(&mut item, now + 1000).is_err());
    }

    #[test]
    fn parses_codex_rate_limits_fixture() {
        let tmp = std::env::temp_dir().join(format!("vibepaw_codex_rl_{}", now_ms()));
        let f = tmp.join(".codex/sessions/2026/11/28/r.jsonl");
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        let future_sec = (now_ms() / 1000) + 7200;
        std::fs::write(
            &f,
            format!(
                "{{\"timestamp\":\"2026-11-28T08:00:00Z\",\"type\":\"event_msg\",\"payload\":{{\"type\":\"token_count\",\"rate_limits\":{{\"primary\":{{\"used_percent\":28.5,\"window_minutes\":10080,\"resets_at\":{future_sec}}}}}}}}}\n"
            ),
        )
        .unwrap();

        let snap = parse_latest_codex_rate_limit(&tmp, now_ms()).unwrap();
        let _ = std::fs::remove_dir_all(&tmp);
        assert!((snap.remaining_pct - 71.5).abs() < 0.01);
        assert_eq!(snap.reset_at_ms, future_sec * 1000);
        assert_eq!(snap.window_label, "7天窗");
    }

    #[test]
    fn detects_multiple_codex_accounts_from_auth_sqlite_and_sessions() {
        let now = now_ms();
        let tmp = std::env::temp_dir().join(format!("vibepaw_codex_multi_{now}"));
        let codex_dir = tmp.join(".codex");
        std::fs::create_dir_all(codex_dir.join("sessions/2026/11/28")).unwrap();

        let payload = serde_json::json!({
            "email": "dev@example.com",
            "https://api.openai.com/auth": {
                "chatgpt_plan_type": "pro",
                "chatgpt_account_id": "acc-1111-active",
                "organizations": [{"title": "Personal", "is_default": true}]
            }
        });
        let fake_jwt = format!(
            "{}.{}.sig",
            URL_SAFE_NO_PAD.encode(b"{\"alg\":\"none\"}"),
            URL_SAFE_NO_PAD.encode(payload.to_string().as_bytes())
        );
        std::fs::write(
            codex_dir.join("auth.json"),
            serde_json::json!({
                "auth_mode": "chatgpt",
                "tokens": {
                    "account_id": "acc-1111-active",
                    "id_token": fake_jwt
                }
            })
            .to_string(),
        )
        .unwrap();

        let future_sec = (now / 1000) + 14400;
        std::fs::write(
            codex_dir.join("sessions/2026/11/28/r.jsonl"),
            format!(
                "{{\"timestamp\":\"2026-11-28T08:00:00Z\",\"type\":\"event_msg\",\"payload\":{{\"type\":\"token_count\",\"rate_limits\":{{\"plan_type\":\"pro\",\"primary\":{{\"used_percent\":24.0,\"window_minutes\":10080,\"resets_at\":{future_sec}}},\"secondary\":{{\"used_percent\":12.0,\"window_minutes\":300,\"resets_at\":{future_sec}}}}}}}}}\n"
            ),
        )
        .unwrap();

        let db_path = codex_dir.join(".codex-global-state.sqlite");
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute(
                "CREATE TABLE settings (scope TEXT, key TEXT, value TEXT)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO settings VALUES ('s1', 'chatgpt-work-models-v1/user-a/acc-1111-active', '{\"fetchedAt\":200,\"response\":{\"title\":\"ChatGPT Pro\"}}')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO settings VALUES ('s2', 'chatgpt-work-models-v1/user-b/acc-2222-second', '{\"fetchedAt\":100,\"response\":{\"title\":\"ChatGPT\"}}')",
                [],
            )
            .unwrap();
        }

        let dash = build_dashboard_in(&tmp, now - 3600_000, now).unwrap();
        let _ = std::fs::remove_dir_all(&tmp);

        let active = dash.items.iter().find(|i| i.id == "codex::acc-1111-active").unwrap();
        assert!(active.is_active);
        assert!(active.quota_known);
        assert_eq!(active.account_label, "dev@example.com");
        assert!((active.remaining_pct - 76.0).abs() < 0.01);
        assert_eq!(active.source, "local-live");
        assert!(active.secondary_window.is_some());

        // 历史副号应放在 discovered_extras 中，不自动污染主列表
        assert!(dash.items.iter().all(|i| i.id != "codex::acc-2222-second"));
        let second = dash
            .discovered_extras
            .iter()
            .find(|i| i.id == "codex::acc-2222-second")
            .unwrap();
        assert!(!second.is_active);
        assert!(!second.quota_known);
        assert_eq!(second.source, "local-obs");
    }

    #[test]
    fn puts_uncommon_tools_in_discovered_extras_and_parses_workbuddy_credits() {
        let now = now_ms();
        let dir = tempfile::tempdir().unwrap();
        let tmp = dir.path();
        let wb_dir = tmp.join(".wb-switch");
        let trae_dir = fixture_app_support(tmp).join("Trae CN/User/globalStorage");
        std::fs::create_dir_all(&wb_dir).unwrap();
        std::fs::create_dir_all(&trae_dir).unwrap();
        std::fs::write(
            wb_dir.join("credit_usage_snapshots.json"),
            serde_json::json!([
                {"accountId": "wb-1", "accountName": "Cat", "remaining": 2000.0, "total": 4000.0, "ts": now, "variant": "cn"}
            ])
            .to_string(),
        )
        .unwrap();
        std::fs::write(
            trae_dir.join("storage.json"),
            r#"{"iCubeServerData://icube.cloudide":{"entitlementInfo":{"identityStr":"Free"}}}"#,
        )
        .unwrap();

        // 模拟 v2 升级到 v3：旧版自动插入的 trae-cn 应被清理出主列表
        let v2_store = serde_json::json!({
            "version": 2,
            "items": [
                {"id": "trae-cn", "provider": "trae", "name": "Trae CN", "source": "local-obs"}
            ]
        });
        let cfg = store_path(tmp);
        std::fs::create_dir_all(cfg.parent().unwrap()).unwrap();
        std::fs::write(&cfg, v2_store.to_string()).unwrap();

        let dash = build_dashboard_in(tmp, now - 3600_000, now).unwrap();
        assert!(dash.items.is_empty());
        assert!(dash.discovered_extras.iter().any(|e| e.id == "trae-cn"));
        let wb = dash
            .discovered_extras
            .iter()
            .find(|e| e.id == "workbuddy::wb-1")
            .unwrap()
            .clone();
        assert!(wb.quota_known);
        assert!((wb.remaining_pct - 50.0).abs() < 0.01);
        assert_eq!(wb.source, "local-live");

        // 一旦用户手动点选加入 workbuddy::wb-1，后续刷新自动实时更新其积分余额
        let mut st = load_or_init_store(tmp, now).unwrap();
        st.items.push(wb);
        write_store(tmp, &st).unwrap();
        let dash2 = build_dashboard_in(tmp, now - 3600_000, now).unwrap();
        assert!(dash2.items.iter().any(|i| i.id == "workbuddy::wb-1"));
        assert!(dash2
            .discovered_extras
            .iter()
            .all(|e| e.id != "workbuddy::wb-1"));
    }

    #[test]
    fn detects_antigravity_without_fabricating_pct_and_migrates_v1_dummies() {
        let now = now_ms();
        let dir = tempfile::tempdir().unwrap();
        let tmp = dir.path();
        let ag_app = fixture_app_support(tmp).join("Antigravity");
        let ag_dir = tmp.join(".gemini/antigravity");
        std::fs::create_dir_all(&ag_app).unwrap();
        std::fs::create_dir_all(&ag_dir).unwrap();
        std::fs::write(
            ag_app.join("app_storage.json"),
            r#"{"agy.onboarding.lastLoginUsername":"alice@gmail.com"}"#,
        )
        .unwrap();
        std::fs::write(
            ag_dir.join("antigravity_state.pbtxt"),
            "uids: \"u1\"\nuids: \"u2\"\nuids: \"u3\"\n",
        )
        .unwrap();

        // 写入旧版 v1 假数据，校验升级到 v2 会清理假条目并发现真实本地 Antigravity
        let v1_store = serde_json::json!({
            "version": 1,
            "items": [
                {"id": "antigravity", "name": "Antigravity", "remaining_pct": 72.0, "source": "local-est"},
                {"id": "cursor", "name": "Cursor", "remaining_pct": 64.0, "source": "manual", "note": "按月额度，点击右侧编辑可填账单日剩余天数"}
            ]
        });
        let cfg = store_path(tmp);
        std::fs::create_dir_all(cfg.parent().unwrap()).unwrap();
        std::fs::write(&cfg, v1_store.to_string()).unwrap();

        let dash = build_dashboard_in(tmp, now - 3600_000, now).unwrap();
        assert!(dash.items.iter().all(|i| i.id != "cursor"));
        let ag = dash.items.iter().find(|i| i.id == "antigravity").unwrap();
        assert_eq!(ag.account_label, "alice@gmail.com");
        assert_eq!(ag.extra_accounts_count, 2);
        assert!(!ag.quota_known);
        assert_eq!(ag.source, "local-obs");
    }

    #[test]
    fn parses_magpie_quotas_codex_reset_cards_devin_workbuddy_trae_and_filters_extras() {
        let now = 1_795_858_000_000u64;
        let dir = tempfile::tempdir().unwrap();
        let tmp = dir.path();
        let magpie_dir = tmp.join(".config/magpie");
        let codex_dir = tmp.join(".codex");
        std::fs::create_dir_all(&magpie_dir).unwrap();
        std::fs::create_dir_all(codex_dir.join("sessions/2026/11/28")).unwrap();

        let payload = serde_json::json!({
            "email": "main@outlook.com",
            "https://api.openai.com/auth": {
                "chatgpt_plan_type": "pro",
                "chatgpt_account_id": "acc-main"
            }
        });
        let fake_jwt = format!(
            "{}.{}.sig",
            URL_SAFE_NO_PAD.encode(b"{}"),
            URL_SAFE_NO_PAD.encode(payload.to_string().as_bytes())
        );
        std::fs::write(
            codex_dir.join("auth.json"),
            serde_json::json!({ "tokens": { "account_id": "acc-main", "id_token": fake_jwt } }).to_string(),
        )
        .unwrap();
        // 旧 JSONL (ts 比 Magpie 老) 为 76%
        std::fs::write(
            codex_dir.join("sessions/2026/11/28/r.jsonl"),
            r#"{"timestamp":"2026-11-25T17:04:11Z","type":"event_msg","payload":{"type":"token_count","rate_limits":{"primary":{"used_percent":24.0,"window_minutes":10080,"resets_at":1796174622}}}}"#,
        )
        .unwrap();

        let quotas = serde_json::json!({
            "codex/main@outlook.com": {
                "at": "2026-11-28T17:29:55+08:00",
                "quota": {
                    "provider": "codex",
                    "plan": "pro",
                    "user": "main@outlook.com",
                    "windows": [{"name": "7 days", "used": 74.0, "resetsAt": "2026-12-02T09:23:42+08:00"}],
                    "readAt": "2026-11-28T17:29:55+08:00",
                    "resets": {
                        "count": 2,
                        "until": "2026-12-12T22:38:35Z",
                        "each": [
                            {"until": "2026-12-12T22:38:35Z"},
                            {"until": "2026-12-26T06:10:18Z"}
                        ]
                    }
                }
            },
            "devin/ar@gmail.com": {
                "at": "2026-11-28T17:03:19+08:00",
                "quota": {
                    "provider": "devin",
                    "name": "Devin",
                    "user": "ar@gmail.com",
                    "balance": "$10.00",
                    "windows": [{"name": "7 days", "used": 57.0, "resetsAt": "2026-11-29T08:00:00Z"}],
                    "readAt": "2026-11-28T17:03:19+08:00"
                }
            },
            "workbuddy/cat": {
                "at": "2026-11-28T17:03:20+08:00",
                "quota": {
                    "provider": "workbuddy",
                    "name": "WorkBuddy",
                    "plan": "Free plan",
                    "user": "Cat",
                    "windows": [
                        {"name": "Credits", "used": 57.27, "resetsAt": "2026-11-30T15:59:59Z", "amount": 286.33, "limit": 500.0, "unit": "credits"},
                        {"name": "Extra credits", "used": 2.77, "amount": 109.0, "limit": 3929.0, "unit": "credits", "runsOutAt": "2026-12-01T16:28:24Z", "runsOut": 100.0}
                    ],
                    "readAt": "2026-11-28T17:03:20+08:00"
                }
            },
            "trae-cn/u1": {
                "at": "2026-11-28T17:03:19+08:00",
                "quota": {
                    "provider": "trae-cn",
                    "name": "Trae CN",
                    "user": "u1",
                    "windows": [{"name": "Credits", "used": 80.4, "resetsAt": "2026-12-18T16:00:23Z", "amount": 4118.0, "limit": 5120.0, "unit": "credits"}],
                    "readAt": "2026-11-28T17:03:19+08:00"
                }
            },
            "antigravity/g@gmail.com": {
                "at": "2026-11-10T23:23:35+08:00",
                "quota": {
                    "provider": "antigravity",
                    "name": "Antigravity",
                    "plan": "Google AI Pro",
                    "user": "g@gmail.com",
                    "windows": [{"name": "Claude Opus", "used": 100.0, "resetsAt": "2026-11-15T03:48:59Z", "family": "Claude"}],
                    "readAt": "2026-11-10T23:23:35+08:00"
                }
            },
            "autoclaw/u2": {
                "at": "2026-11-28T17:03:19+08:00",
                "quota": {
                    "provider": "autoclaw",
                    "name": "AutoClaw",
                    "user": "u2",
                    "windows": [{"name": "消耗", "used": 10.0, "amount": 100.0, "limit": 1000.0}],
                    "readAt": "2026-11-28T17:03:19+08:00"
                }
            }
        });
        std::fs::write(magpie_dir.join("quotas.json"), quotas.to_string()).unwrap();

        let dash = build_dashboard_in(tmp, now - 3600_000, now).unwrap();
        let codex = dash.items.iter().find(|i| i.id == "codex::main@outlook.com").unwrap();
        assert!(codex.is_active);
        assert!((codex.remaining_pct - 26.0).abs() < 0.1);
        let rc = codex.reset_card.as_ref().unwrap();
        assert_eq!(rc.count, 2);
        assert!(codex.expiring_hint.contains("共 2 张"));

        let devin = dash.items.iter().find(|i| i.id == "devin::ar@gmail.com").unwrap();
        assert!((devin.remaining_pct - 43.0).abs() < 0.1);
        assert!(devin.usage_detail.contains("$10.00"));

        let wb = dash.items.iter().find(|i| i.id == "workbuddy::cat").unwrap();
        assert!((wb.remaining_pct - 42.73).abs() < 0.2);
        assert!(wb.expiring_hint.contains("100 积分"));

        let trae = dash.items.iter().find(|i| i.id == "trae-cn::u1").unwrap();
        assert!((trae.remaining_pct - 19.6).abs() < 0.2);

        let ag = dash.items.iter().find(|i| i.provider == "antigravity").unwrap();
        assert!(!ag.quota_known);
        assert_eq!(ag.plan, "Google AI Pro");

        assert!(dash.items.iter().all(|i| i.provider != "other"));
        assert!(dash.discovered_extras.iter().any(|e| e.name == "AutoClaw"));
    }

    #[test]
    fn sanitizes_widget_theme_and_opacity() {
        assert_eq!(sanitize_widget_theme("auto"), "auto");
        assert_eq!(sanitize_widget_theme("system"), "auto");
        assert_eq!(sanitize_widget_theme("LIGHT"), "light");
        assert_eq!(sanitize_widget_theme("frost"), "light");
        assert_eq!(sanitize_widget_theme("dark"), "dark");
        assert_eq!(sanitize_widget_theme("obsidian"), "dark");
        assert_eq!(sanitize_widget_theme("unknown"), "auto");

        assert_eq!(sanitize_widget_opacity(0), 92);
        assert_eq!(sanitize_widget_opacity(20), 65);
        assert_eq!(sanitize_widget_opacity(84), 84);
        assert_eq!(sanitize_widget_opacity(120), 100);
    }
}
