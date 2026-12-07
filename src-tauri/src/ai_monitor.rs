// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 轻量本地 AI 对话进度监控（单线程 2.5s 轮询 + mtime 缓存 + 启动基线去噪）。
//!
//! 仅读取本地数据库/日志元数据与末尾切片，绝不启动子进程，不发起网络请求。

use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

const POLL_INTERVAL: Duration = Duration::from_millis(2500);
const IDLE_POLL_INTERVAL: Duration = Duration::from_millis(5000);
const ACTIVE_WRITE_WINDOW_SECS: u64 = 7;
const ATTENTION_DONE_TTL_MS: u64 = 35_000;
const ATTENTION_WAIT_TTL_MS: u64 = 90_000;
const WORKING_STALE_MS: u64 = 90_000;

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct AiToolStatus {
    pub id: String,
    pub name: String,
    pub state: String, // "idle" | "working" | "attention"
    pub detail: String,
    pub updated_at: u64,
    pub installed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub throughput: Option<crate::token_stats::LiveTokenRate>,
}

#[derive(Clone, Debug)]
struct CachedAttention {
    detail: String,
    at: u64,
    is_wait: bool,
}

impl CachedAttention {
    fn ttl_ms(&self) -> u64 {
        if self.is_wait {
            ATTENTION_WAIT_TTL_MS
        } else {
            ATTENTION_DONE_TTL_MS
        }
    }

    fn is_alive(&self, now: u64, dismissed_at: u64) -> bool {
        self.at > dismissed_at && now.saturating_sub(self.at) <= self.ttl_ms()
    }
}

#[derive(Deserialize)]
struct CustomOverrideEntry {
    id: String,
    #[serde(default)]
    name: Option<String>,
    state: String,
    #[serde(default)]
    detail: String,
    #[serde(default)]
    updated_at: u64,
}

#[derive(Clone, Copy, PartialEq, Eq, Default)]
struct FileStamp {
    mtime_ms: u64,
    len: u64,
}

#[derive(Default)]
struct MonitorCache {
    initialized: bool,
    // 各工具上次状态，用于捕捉 working -> idle/completed 转换及消噪
    prev_state: HashMap<String, String>,
    dismissed: HashMap<String, u64>,
    // Antigravity
    agy_stamp: FileStamp,
    agy_running_ids: HashMap<String, String>,
    agy_working_seen_ms: u64,
    agy_attention: Option<CachedAttention>,
    // WorkBuddy
    wb_stamp: FileStamp,
    wb_running_ids: HashMap<String, String>,
    wb_unread_counts: HashMap<String, i64>,
    wb_working_seen_ms: u64,
    wb_attention: Option<CachedAttention>,
    // Claude Code
    cc_last_path: Option<PathBuf>,
    cc_stamp: FileStamp,
    cc_was_working: bool,
    cc_attention_at: u64,
    cc_detail: String,
    // Codex / ChatGPT
    codex_last_path: Option<PathBuf>,
    codex_stamp: FileStamp,
    codex_was_working: bool,
    codex_attention_at: u64,
    codex_detail: String,
    codex_unread_stamp: FileStamp,
    codex_unread_baseline: usize,
    // Trae / Trae CN
    trae_stamp: FileStamp,
    trae_last_change_ms: u64,
    trae_was_working: bool,
    trae_attention_at: u64,
    // Custom override file (~/.config/vibepaw/ai-status.json, fallback ~/.config/keypet/ai-status.json)
    custom_stamp: FileStamp,
    custom_entries: Vec<CustomOverrideEntry>,
    // 豆包 / 豆包工作（ByteDance Saman 架构）
    doubao: SamanDoubaoCache,
    doubao_work: SamanDoubaoCache,
    // DeepSeek Harness
    dsh: DeepSeekHarnessCache,
    // Devin (Desktop ACP + CLI)
    devin: DevinCache,
}

#[derive(Default)]
struct DeepSeekHarnessCache {
    proj_path: Option<PathBuf>,
    proj_stamp: FileStamp,
    log_path: Option<PathBuf>,
    log_stamp: FileStamp,
    seen_turns: HashMap<String, (u64, u64)>,
    was_working: bool,
    working_from_log_only: bool,
    working_seen_ms: u64,
    working_detail: String,
    attention: Option<CachedAttention>,
}

#[derive(Default)]
struct DevinCache {
    acp_path: Option<PathBuf>,
    acp_stamp: FileStamp,
    acp_seen_pos: HashMap<String, i64>,
    cli_stamp: FileStamp,
    cli_seen_nodes: HashMap<String, i64>,
    was_working: bool,
    working_from_reply_stream: bool,
    working_seen_ms: u64,
    working_detail: String,
    reply_snippet: String,
    attention: Option<CachedAttention>,
}

#[derive(Default)]
struct SamanDoubaoCache {
    activity_stamp: FileStamp,
    frontend_log_path: Option<PathBuf>,
    frontend_stamp: FileStamp,
    agent_log_path: Option<PathBuf>,
    agent_stamp: FileStamp,
    last_change_ms: u64,
    was_working: bool,
    working_detail: String,
    attention: Option<CachedAttention>,
    badge_initialized: bool,
    last_badge_total: u64,
    last_interaction_count: u64,
}

pub struct AiMonitorState {
    pub enabled: AtomicBool,
    pub statuses: Mutex<Vec<AiToolStatus>>,
    wake: (Mutex<bool>, Condvar),
    cache: Mutex<MonitorCache>,
    app: Mutex<Option<AppHandle>>,
}

impl AiMonitorState {
    pub fn new() -> Self {
        Self {
            enabled: AtomicBool::new(true),
            statuses: Mutex::new(default_statuses()),
            wake: (Mutex::new(false), Condvar::new()),
            cache: Mutex::new(MonitorCache::default()),
            app: Mutex::new(None),
        }
    }

    fn notify_worker(&self) {
        let (lock, cvar) = &self.wake;
        if let Ok(mut woken) = lock.lock() {
            *woken = true;
            cvar.notify_all();
        }
    }
}

fn home_dir() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME").map(PathBuf::from)
    }
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("USERPROFILE").map(PathBuf::from)
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        std::env::var_os("HOME").map(PathBuf::from)
    }
}

#[cfg(target_os = "windows")]
fn appdata_dir() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(PathBuf::from)
}

#[cfg(target_os = "windows")]
fn local_appdata_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn file_stamp(p: &Path) -> Option<FileStamp> {
    let meta = fs::metadata(p).ok()?;
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Some(FileStamp {
        mtime_ms,
        len: meta.len(),
    })
}

fn max_stamp(paths: &[PathBuf]) -> Option<FileStamp> {
    let mut best: Option<FileStamp> = None;
    let mut total_len = 0u64;
    let mut max_mt = 0u64;
    let mut any = false;
    for p in paths {
        if let Some(st) = file_stamp(p) {
            any = true;
            max_mt = max_mt.max(st.mtime_ms);
            total_len = total_len.saturating_add(st.len);
        }
    }
    if any {
        best = Some(FileStamp {
            mtime_ms: max_mt,
            len: total_len,
        });
    }
    best
}

fn short_label(s: &str, max_chars: usize) -> String {
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let count = trimmed.chars().count();
    if count <= max_chars {
        trimmed.to_string()
    } else {
        let mut out: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}

fn clean_snippet(raw: &str, max_chars: usize) -> String {
    let mut no_tags = String::with_capacity(raw.len().min(256));
    let mut in_tag = false;
    for ch in raw.chars() {
        if ch == '<' {
            in_tag = true;
            continue;
        }
        if in_tag {
            if ch == '>' {
                in_tag = false;
                if !no_tags.ends_with(' ') {
                    no_tags.push(' ');
                }
            }
            continue;
        }
        if matches!(ch, '\n' | '\r' | '\t') {
            no_tags.push(' ');
        } else {
            no_tags.push(ch);
        }
        if no_tags.chars().count() > max_chars * 4 + 64 {
            break;
        }
    }

    let mut flat = String::with_capacity(max_chars * 4);
    for tok in no_tags.split_whitespace() {
        if tok.starts_with("http://") || tok.starts_with("https://") || tok.starts_with("file://") {
            continue;
        }
        let cleaned = tok
            .trim_matches(|c: char| matches!(c, '#' | '*' | '>' | '`' | '•'))
            .trim_start_matches('-');
        if cleaned.is_empty() {
            continue;
        }
        if !flat.is_empty() {
            flat.push(' ');
        }
        flat.push_str(cleaned);
        if flat.chars().count() >= max_chars + 4 {
            break;
        }
    }
    short_label(&flat, max_chars)
}

fn read_agy_transcript_snippet(base: &Path, conv_id: &str) -> Option<String> {
    if conv_id.is_empty() {
        return None;
    }
    let p = base
        .join("brain")
        .join(conv_id)
        .join(".system_generated")
        .join("logs")
        .join("transcript.jsonl");
    let tail = read_tail(&p, 12 * 1024)?;
    let mut fallback_user: Option<String> = None;
    for line in tail.lines().rev() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };
        let ty = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
        if ty == "PLANNER_RESPONSE" {
            for key in ["response", "content", "text"] {
                if let Some(raw) = v.get(key).and_then(|x| x.as_str()) {
                    let s = clean_snippet(raw, 46);
                    if !s.is_empty() {
                        return Some(s);
                    }
                }
            }
        } else if ty == "USER_INPUT" && fallback_user.is_none() {
            if let Some(raw) = v.get("content").and_then(|x| x.as_str()) {
                let s = clean_snippet(raw, 46);
                if !s.is_empty() {
                    fallback_user = Some(s);
                }
            }
        }
    }
    fallback_user
}

fn read_tail(p: &Path, max_bytes: u64) -> Option<String> {
    let mut f = File::open(p).ok()?;
    let len = f.metadata().ok()?.len();
    if len > max_bytes {
        let _ = f.seek(SeekFrom::Start(len - max_bytes));
    }
    let mut buf = Vec::with_capacity(len.min(max_bytes) as usize);
    f.read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

fn open_ro_db(p: &Path) -> Option<Connection> {
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(p, flags).ok()?;
    let _ = conn.busy_timeout(Duration::from_millis(80));
    Some(conn)
}

fn sqlite_immutable_uri(p: &Path) -> String {
    let raw = p.to_string_lossy().replace('\\', "/");
    let trimmed = if raw.starts_with('/') {
        raw
    } else {
        format!("/{raw}")
    };
    let mut uri = String::from("file://");
    for &b in trimmed.as_bytes() {
        let safe = b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'_' | b'.' | b'~' | b':');
        if safe {
            uri.push(b as char);
        } else {
            uri.push_str(&format!("%{b:02X}"));
        }
    }
    uri.push_str("?mode=ro&immutable=1");
    uri
}

fn open_ro_db_safe(p: &Path) -> Option<Connection> {
    if let Some(conn) = open_ro_db(p) {
        return Some(conn);
    }
    let wal = PathBuf::from(format!("{}-wal", p.display()));
    if wal.exists() {
        return None;
    }
    let uri = sqlite_immutable_uri(p);
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY
        | OpenFlags::SQLITE_OPEN_NO_MUTEX
        | OpenFlags::SQLITE_OPEN_URI;
    let conn = Connection::open_with_flags(uri, flags).ok()?;
    let _ = conn.busy_timeout(Duration::from_millis(80));
    Some(conn)
}

fn default_statuses() -> Vec<AiToolStatus> {
    let idle = |id: &str, name: &str| AiToolStatus {
        id: id.into(),
        name: name.into(),
        state: "idle".into(),
        detail: String::new(),
        updated_at: 0,
        installed: false,
        throughput: None,
    };
    vec![
        idle("antigravity", "Antigravity"),
        idle("workbuddy", "WorkBuddy"),
        idle("claude", "Claude Code"),
        idle("codex", "Codex"),
        idle("trae", "Trae"),
        idle("devin", "Devin"),
        idle("deepseek_harness", "DeepSeek Harness"),
        idle("doubao", "豆包"),
        idle("doubao_work", "豆包工作"),
    ]
}

fn cached_antigravity_status(
    cache: &mut MonitorCache,
    now: u64,
    dismissed_at: u64,
    mut out: AiToolStatus,
) -> AiToolStatus {
    if let Some(attn) = &cache.agy_attention {
        if attn.is_alive(now, dismissed_at) {
            out.state = "attention".into();
            out.detail = attn.detail.clone();
            out.updated_at = attn.at;
            return out;
        }
        cache.agy_attention = None;
    }
    if let Some(prev) = cache.prev_state.get("antigravity") {
        if prev == "working" {
            if now.saturating_sub(cache.agy_working_seen_ms) <= WORKING_STALE_MS {
                out.state = "working".into();
                out.detail = cache
                    .agy_running_ids
                    .values()
                    .next()
                    .map(|t| {
                        let s = short_label(t, 44);
                        if s.is_empty() { "执行中…".into() } else { format!("执行中 · {s}") }
                    })
                    .unwrap_or_else(|| "执行中…".into());
                out.updated_at = cache.agy_working_seen_ms;
            } else {
                cache.agy_running_ids.clear();
            }
        }
    }
    out
}

fn probe_antigravity(home: &Path, cache: &mut MonitorCache, now: u64) -> AiToolStatus {
    let base = home.join(".gemini").join("antigravity");
    let db = base.join("conversation_summaries.db");
    let wal = base.join("conversation_summaries.db-wal");
    let installed = base.exists();
    let out = AiToolStatus {
        id: "antigravity".into(),
        name: "Antigravity".into(),
        state: "idle".into(),
        detail: String::new(),
        updated_at: 0,
        installed,
        throughput: None,
    };
    if !db.exists() {
        return out;
    }

    let dismissed_at = *cache.dismissed.get("antigravity").unwrap_or(&0);
    let stamp = max_stamp(&[db.clone(), wal]).unwrap_or_default();
    if stamp == cache.agy_stamp && cache.initialized {
        return cached_antigravity_status(cache, now, dismissed_at, out);
    }

    let Some(conn) = open_ro_db(&db) else {
        return cached_antigravity_status(cache, now, dismissed_at, out);
    };
    let mut stmt = match conn.prepare(
        "SELECT conversation_id, title, preview, status, not_fully_idle \
         FROM conversation_summaries \
         ORDER BY last_modified_time DESC LIMIT 6",
    ) {
        Ok(s) => s,
        Err(_) => return cached_antigravity_status(cache, now, dismissed_at, out),
    };
    let mut out = out;

    let mut running_now: HashMap<String, String> = HashMap::new();
    let mut waiting_item: Option<(String, String, String)> = None;

    if let Ok(rows) = stmt.query_map([], |row| {
        let id: String = row.get(0)?;
        let title: String = row.get(1)?;
        let preview: String = row.get(2).unwrap_or_default();
        let status: String = row.get(3)?;
        let nfi: i64 = row.get(4).unwrap_or(0);
        Ok((id, title, preview, status, nfi))
    }) {
        for item in rows.flatten() {
            let (id, title, preview, status, nfi) = item;
            let up = status.to_uppercase();
            if up.contains("WAIT") || up.contains("APPROV") || up.contains("PENDING") || up.contains("ASK") {
                if waiting_item.is_none() {
                    waiting_item = Some((id, title, preview));
                }
            } else if up.contains("RUNNING") || nfi != 0 {
                let msg = read_agy_transcript_snippet(&base, &id)
                    .or_else(|| {
                        let p = clean_snippet(&preview, 44);
                        if p.is_empty() { None } else { Some(p) }
                    })
                    .unwrap_or_else(|| clean_snippet(&title, 44));
                running_now.insert(id, msg);
            }
        }
    }

    cache.agy_stamp = stamp;

    if let Some((wid, wt, wp)) = waiting_item {
        let snippet = read_agy_transcript_snippet(&base, &wid)
            .or_else(|| {
                let p = clean_snippet(&wp, 44);
                if p.is_empty() { None } else { Some(p) }
            })
            .unwrap_or_else(|| clean_snippet(&wt, 44));
        let detail = if snippet.is_empty() {
            "等你确认".into()
        } else {
            format!("待确认 · {snippet}")
        };
        let attn = CachedAttention {
            detail: detail.clone(),
            at: now,
            is_wait: true,
        };
        if attn.is_alive(now, dismissed_at) {
            out.state = "attention".into();
            out.detail = detail;
            out.updated_at = now;
        }
        cache.agy_attention = Some(attn);
    } else if !running_now.is_empty() {
        cache.agy_working_seen_ms = now;
        cache.agy_attention = None;
        out.state = "working".into();
        out.detail = running_now
            .values()
            .next()
            .map(|t| {
                let s = short_label(t, 44);
                if s.is_empty() { "执行中…".into() } else { format!("执行中 · {s}") }
            })
            .unwrap_or_else(|| "执行中…".into());
        out.updated_at = cache.agy_working_seen_ms;
    } else if cache.initialized {
        // 检查先前 running 的对话是否刚刚结束
        let mut finished: Option<(String, String)> = None;
        for (id, title) in &cache.agy_running_ids {
            finished = Some((id.clone(), title.clone()));
            break;
        }
        if let Some((fid, prev_msg)) = finished {
            let snippet = read_agy_transcript_snippet(&base, &fid)
                .unwrap_or_else(|| clean_snippet(&prev_msg, 44));
            let detail = if snippet.is_empty() {
                "已完成".into()
            } else {
                format!("已完成 · {snippet}")
            };
            let attn = CachedAttention {
                detail: detail.clone(),
                at: now,
                is_wait: false,
            };
            if attn.is_alive(now, dismissed_at) {
                out.state = "attention".into();
                out.detail = detail;
                out.updated_at = now;
            }
            cache.agy_attention = Some(attn);
        } else if let Some(attn) = &cache.agy_attention {
            if attn.is_alive(now, dismissed_at) {
                out.state = "attention".into();
                out.detail = attn.detail.clone();
                out.updated_at = attn.at;
            } else {
                cache.agy_attention = None;
            }
        }
    }

    cache.agy_running_ids = running_now;
    out
}

fn cached_workbuddy_status(
    cache: &mut MonitorCache,
    now: u64,
    dismissed_at: u64,
    mut out: AiToolStatus,
) -> AiToolStatus {
    if let Some(attn) = &cache.wb_attention {
        if attn.is_alive(now, dismissed_at) {
            out.state = "attention".into();
            out.detail = attn.detail.clone();
            out.updated_at = attn.at;
            return out;
        }
        cache.wb_attention = None;
    }
    if cache.prev_state.get("workbuddy").map(|s| s == "working").unwrap_or(false) {
        if now.saturating_sub(cache.wb_working_seen_ms) <= WORKING_STALE_MS {
            out.state = "working".into();
            out.detail = cache
                .wb_running_ids
                .values()
                .next()
                .map(|t| {
                    let s = clean_snippet(t, 44);
                    if s.is_empty() { "处理中…".into() } else { format!("处理中 · {s}") }
                })
                .unwrap_or_else(|| "处理中…".into());
            out.updated_at = cache.wb_working_seen_ms;
        } else {
            cache.wb_running_ids.clear();
        }
    }
    out
}

fn probe_workbuddy(home: &Path, cache: &mut MonitorCache, now: u64) -> AiToolStatus {
    let base = home.join(".workbuddy");
    let db = base.join("workbuddy.db");
    let wal = base.join("workbuddy.db-wal");
    let installed = base.exists();
    let out = AiToolStatus {
        id: "workbuddy".into(),
        name: "WorkBuddy".into(),
        state: "idle".into(),
        detail: String::new(),
        updated_at: 0,
        installed,
        throughput: None,
    };
    if !db.exists() {
        return out;
    }

    let dismissed_at = *cache.dismissed.get("workbuddy").unwrap_or(&0);
    let stamp = max_stamp(&[db.clone(), wal]).unwrap_or_default();
    if stamp == cache.wb_stamp && cache.initialized {
        return cached_workbuddy_status(cache, now, dismissed_at, out);
    }

    let Some(conn) = open_ro_db(&db) else {
        return cached_workbuddy_status(cache, now, dismissed_at, out);
    };
    let mut stmt = match conn.prepare(
        "SELECT id, coalesce(nullif(custom_title,''), title, ''), status, coalesce(unread, 0), updated_at \
         FROM sessions WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 8",
    ) {
        Ok(s) => s,
        Err(_) => return cached_workbuddy_status(cache, now, dismissed_at, out),
    };
    let mut out = out;

    let mut running_now: HashMap<String, String> = HashMap::new();
    let mut new_unread: HashMap<String, i64> = HashMap::new();
    let mut attention_candidate: Option<(String, u64, bool)> = None;

    if let Ok(rows) = stmt.query_map([], |row| {
        let id: String = row.get(0)?;
        let title: String = row.get(1)?;
        let status: String = row.get(2)?;
        let unread: i64 = row.get(3).unwrap_or(0);
        let updated: u64 = row.get::<_, i64>(4).unwrap_or(0).max(0) as u64;
        Ok((id, title, status, unread, updated))
    }) {
        for item in rows.flatten() {
            let (id, title, status, unread, _updated) = item;
            let low = status.to_lowercase();
            new_unread.insert(id.clone(), unread);
            if low.contains("wait") || low.contains("approv") || low.contains("input") || low.contains("interrupt") {
                if attention_candidate.is_none() {
                    let s = clean_snippet(&title, 44);
                    let msg = if s.is_empty() { "待确认".into() } else { format!("待确认 · {s}") };
                    attention_candidate = Some((msg, now, true));
                }
            } else if low.contains("run") || low.contains("stream") || low.contains("work") || low.contains("progress") {
                running_now.insert(id, title);
            } else if cache.initialized {
                let prev_unread = *cache.wb_unread_counts.get(&id).unwrap_or(&0);
                let was_running = cache.wb_running_ids.contains_key(&id);
                if (unread > prev_unread || was_running) && attention_candidate.is_none() {
                    let s = clean_snippet(&title, 44);
                    let msg = if s.is_empty() { "已完成".into() } else { format!("已完成 · {s}") };
                    attention_candidate = Some((msg, now, false));
                }
            }
        }
    }

    cache.wb_stamp = stamp;
    cache.wb_unread_counts = new_unread;

    if !running_now.is_empty() {
        cache.wb_working_seen_ms = now;
        cache.wb_attention = None;
        out.state = "working".into();
        out.detail = running_now
            .values()
            .next()
            .map(|t| {
                let s = clean_snippet(t, 44);
                if s.is_empty() { "处理中…".into() } else { format!("处理中 · {s}") }
            })
            .unwrap_or_else(|| "处理中…".into());
        out.updated_at = cache.wb_working_seen_ms;
    } else if let Some((msg, ts, is_wait)) = attention_candidate {
        let attn = CachedAttention {
            detail: msg.clone(),
            at: ts,
            is_wait,
        };
        if attn.is_alive(now, dismissed_at) {
            out.state = "attention".into();
            out.detail = msg;
            out.updated_at = ts;
        }
        cache.wb_attention = Some(attn);
    } else if let Some(attn) = &cache.wb_attention {
        if attn.is_alive(now, dismissed_at) {
            out.state = "attention".into();
            out.detail = attn.detail.clone();
            out.updated_at = attn.at;
        } else {
            cache.wb_attention = None;
        }
    }

    cache.wb_running_ids = running_now;
    out
}

fn find_newest_file_in_subdirs(root: &Path, ext: &str, max_depth: usize) -> Option<(PathBuf, FileStamp)> {
    let mut best: Option<(PathBuf, FileStamp)> = None;
    fn walk(dir: &Path, ext: &str, depth: usize, max_depth: usize, best: &mut Option<(PathBuf, FileStamp)>) {
        if depth > max_depth {
            return;
        }
        let Ok(entries) = fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_dir() {
                walk(&path, ext, depth + 1, max_depth, best);
            } else if ft.is_file() && path.extension().and_then(|s| s.to_str()) == Some(ext) {
                if let Some(st) = file_stamp(&path) {
                    if best.as_ref().map(|b| st.mtime_ms > b.1.mtime_ms).unwrap_or(true) {
                        *best = Some((path, st));
                    }
                }
            }
        }
    }
    walk(root, ext, 0, max_depth, &mut best);
    best
}

fn probe_claude_code(home: &Path, cache: &mut MonitorCache, now: u64) -> AiToolStatus {
    let root = home.join(".claude");
    let projects = root.join("projects");
    let installed = root.exists();
    let mut out = AiToolStatus {
        id: "claude".into(),
        name: "Claude Code".into(),
        state: "idle".into(),
        detail: String::new(),
        updated_at: 0,
        installed,
        throughput: None,
    };
    if !projects.exists() {
        return out;
    }

    let Some((newest_path, stamp)) = find_newest_file_in_subdirs(&projects, "jsonl", 2) else {
        return out;
    };

    // 启动首次仅建基线（除非文件几秒内正处于活跃写入）
    let recently_modified = now.saturating_sub(stamp.mtime_ms) <= ACTIVE_WRITE_WINDOW_SECS * 1000;
    let changed = cache.cc_last_path.as_ref() != Some(&newest_path) || cache.cc_stamp != stamp;

    if changed {
        let prev_init = cache.initialized;
        cache.cc_last_path = Some(newest_path.clone());
        cache.cc_stamp = stamp;

        let tail = read_tail(&newest_path, 16 * 1024).unwrap_or_default();
        let mut is_end_turn = false;
        let mut is_tool_wait = false;
        let mut is_working_tail = false;
        let mut msg_snippet: Option<String> = None;

        for line in tail.lines().rev().take(12) {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) {
                let ty = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
                if msg_snippet.is_none() && ty == "assistant" {
                    if let Some(arr) = v.pointer("/message/content").and_then(|x| x.as_array()) {
                        for blk in arr.iter().rev() {
                            if blk.get("type").and_then(|x| x.as_str()) == Some("text") {
                                if let Some(txt) = blk.get("text").and_then(|x| x.as_str()) {
                                    let s = clean_snippet(txt, 44);
                                    if !s.is_empty() {
                                        msg_snippet = Some(s);
                                        break;
                                    }
                                }
                            }
                        }
                    }
                } else if msg_snippet.is_none() && ty == "last-prompt" {
                    if let Some(raw) = v.get("lastPrompt").and_then(|x| x.as_str()) {
                        let s = clean_snippet(raw, 44);
                        if !s.is_empty() {
                            msg_snippet = Some(s);
                        }
                    }
                }
                if ty == "last-prompt" || ty == "cost-state" {
                    continue;
                }
                if !is_end_turn && !is_tool_wait && !is_working_tail {
                    if let Some(sr) = v.pointer("/message/stop_reason").and_then(|x| x.as_str()) {
                        if sr == "end_turn" {
                            is_end_turn = true;
                        } else if sr == "tool_use" {
                            is_tool_wait = true;
                        }
                    } else if ty == "api-request" || ty == "user" || ty == "api-request-blob" {
                        is_working_tail = true;
                    }
                }
            }
        }

        if recently_modified && (is_working_tail || is_tool_wait) && !is_end_turn {
            cache.cc_was_working = true;
            cache.cc_attention_at = 0;
            cache.cc_detail = match &msg_snippet {
                Some(s) => format!("执行中 · {s}"),
                None => "执行中…".into(),
            };
        } else if prev_init && (is_end_turn || cache.cc_was_working) {
            cache.cc_was_working = false;
            cache.cc_attention_at = now;
            let prefix = if is_tool_wait { "待确认" } else { "已回复" };
            cache.cc_detail = match &msg_snippet {
                Some(s) => format!("{prefix} · {s}"),
                None => prefix.into(),
            };
        }
    } else if cache.cc_was_working && now.saturating_sub(cache.cc_stamp.mtime_ms) > ACTIVE_WRITE_WINDOW_SECS * 1000 {
        cache.cc_was_working = false;
        cache.cc_attention_at = now;
        if let Some(rest) = cache.cc_detail.strip_prefix("执行中 · ") {
            cache.cc_detail = format!("已回复 · {rest}");
        } else {
            cache.cc_detail = "已回复".into();
        }
    }

    if cache.cc_was_working {
        out.state = "working".into();
        out.detail = if cache.cc_detail.is_empty() { "执行中…".into() } else { cache.cc_detail.clone() };
        out.updated_at = cache.cc_stamp.mtime_ms;
    } else if cache.cc_attention_at > 0 {
        let ttl = if cache.cc_detail.starts_with("待确认") {
            ATTENTION_WAIT_TTL_MS
        } else {
            ATTENTION_DONE_TTL_MS
        };
        if now.saturating_sub(cache.cc_attention_at) > ttl {
            cache.cc_attention_at = 0;
        } else if cache.cc_attention_at > *cache.dismissed.get("claude").unwrap_or(&0) {
            out.state = "attention".into();
            out.detail = if cache.cc_detail.is_empty() { "已回复".into() } else { cache.cc_detail.clone() };
            out.updated_at = cache.cc_attention_at;
        }
    }

    out
}

fn count_codex_unread(p: &Path) -> Option<usize> {
    let raw = fs::read_to_string(p).ok()?;
    let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let unread_map = v.pointer("/electron-thread-read-state-v1/unreadByIdentity")?.as_object()?;
    let mut total = 0usize;
    for (_id, hosts) in unread_map {
        if let Some(obj) = hosts.as_object() {
            for (_h, arr) in obj {
                if let Some(a) = arr.as_array() {
                    total += a.len();
                }
            }
        }
    }
    Some(total)
}

fn probe_codex(home: &Path, cache: &mut MonitorCache, now: u64) -> AiToolStatus {
    let codex_dir = home.join(".codex");
    let sessions_dir = codex_dir.join("sessions");
    let global_state = codex_dir.join(".codex-global-state.json");
    let chatgpt_app = Path::new("/Applications/ChatGPT.app").exists() || codex_dir.exists();
    let mut out = AiToolStatus {
        id: "codex".into(),
        name: "Codex".into(),
        state: "idle".into(),
        detail: String::new(),
        updated_at: 0,
        installed: chatgpt_app,
        throughput: None,
    };

    // 1. 检测 ~/.codex/.codex-global-state.json 未读数量增加
    if let Some(gs_stamp) = file_stamp(&global_state) {
        if gs_stamp != cache.codex_unread_stamp {
            cache.codex_unread_stamp = gs_stamp;
            if let Some(cnt) = count_codex_unread(&global_state) {
                if !cache.initialized {
                    cache.codex_unread_baseline = cnt;
                } else if cnt > cache.codex_unread_baseline {
                    cache.codex_unread_baseline = cnt;
                    cache.codex_attention_at = now;
                    cache.codex_detail = "有新回复".into();
                } else {
                    cache.codex_unread_baseline = cnt;
                }
            }
        }
    }

    // 2. 检测 ~/.codex/sessions 最新 rollout jsonl
    if sessions_dir.exists() {
        if let Some((newest_path, stamp)) = find_newest_file_in_subdirs(&sessions_dir, "jsonl", 4) {
            let recently = now.saturating_sub(stamp.mtime_ms) <= ACTIVE_WRITE_WINDOW_SECS * 1000;
            let changed = cache.codex_last_path.as_ref() != Some(&newest_path) || cache.codex_stamp != stamp;
            if changed {
                let prev_init = cache.initialized;
                cache.codex_last_path = Some(newest_path.clone());
                cache.codex_stamp = stamp;

                let tail = read_tail(&newest_path, 16 * 1024).unwrap_or_default();
                let mut completed = false;
                let mut working = false;
                let mut msg_snippet: Option<String> = None;
                for line in tail.lines().rev().take(12) {
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) {
                        let ev = v.pointer("/payload/type").and_then(|x| x.as_str()).unwrap_or("");
                        if msg_snippet.is_none() && ev == "task_complete" {
                            if let Some(raw) = v.pointer("/payload/last_agent_message").and_then(|x| x.as_str()) {
                                let s = clean_snippet(raw, 44);
                                if !s.is_empty() {
                                    msg_snippet = Some(s);
                                }
                            }
                        } else if msg_snippet.is_none()
                            && v.get("type").and_then(|x| x.as_str()) == Some("response_item")
                            && ev == "message"
                            && v.pointer("/payload/role").and_then(|x| x.as_str()) == Some("assistant")
                        {
                            if let Some(arr) = v.pointer("/payload/content").and_then(|x| x.as_array()) {
                                for blk in arr.iter().rev() {
                                    if let Some(raw) = blk.get("text").and_then(|x| x.as_str()) {
                                        let s = clean_snippet(raw, 44);
                                        if !s.is_empty() {
                                            msg_snippet = Some(s);
                                            break;
                                        }
                                    }
                                }
                            }
                        }
                        if !completed && !working {
                            if ev == "task_complete" || ev == "turn_aborted" {
                                completed = true;
                            } else if ev == "task_started" || ev == "function_call" || ev == "agent_reasoning" || ev == "user_message" {
                                working = true;
                            }
                        }
                    }
                }
                if recently && working && !completed {
                    cache.codex_was_working = true;
                    cache.codex_attention_at = 0;
                    cache.codex_detail = match &msg_snippet {
                        Some(s) => format!("运行中 · {s}"),
                        None => "运行中…".into(),
                    };
                } else if prev_init && (completed || cache.codex_was_working) {
                    cache.codex_was_working = false;
                    cache.codex_attention_at = now;
                    cache.codex_detail = match &msg_snippet {
                        Some(s) => format!("已完成 · {s}"),
                        None => "已完成".into(),
                    };
                }
            } else if cache.codex_was_working && now.saturating_sub(cache.codex_stamp.mtime_ms) > ACTIVE_WRITE_WINDOW_SECS * 1000 {
                cache.codex_was_working = false;
                cache.codex_attention_at = now;
                if let Some(rest) = cache.codex_detail.strip_prefix("运行中 · ") {
                    cache.codex_detail = format!("已完成 · {rest}");
                } else {
                    cache.codex_detail = "已完成".into();
                }
            }
        }
    }

    if cache.codex_was_working {
        out.state = "working".into();
        out.detail = if cache.codex_detail.is_empty() { "运行中…".into() } else { cache.codex_detail.clone() };
        out.updated_at = cache.codex_stamp.mtime_ms;
    } else if cache.codex_attention_at > 0 {
        if now.saturating_sub(cache.codex_attention_at) > ATTENTION_DONE_TTL_MS {
            cache.codex_attention_at = 0;
        } else if cache.codex_attention_at > *cache.dismissed.get("codex").unwrap_or(&0) {
            out.state = "attention".into();
            out.detail = if cache.codex_detail.is_empty() { "有新回复".into() } else { cache.codex_detail.clone() };
            out.updated_at = cache.codex_attention_at;
        }
    }

    out
}

fn trae_agent_paths(home: &Path) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "macos")]
    {
        let app_sup = home.join("Library").join("Application Support");
        dirs.push(app_sup.join("Trae CN").join("ModularData").join("ai-agent"));
        dirs.push(app_sup.join("Trae").join("ModularData").join("ai-agent"));
    }
    #[cfg(target_os = "windows")]
    if let Some(ad) = appdata_dir() {
        dirs.push(ad.join("Trae CN").join("ModularData").join("ai-agent"));
        dirs.push(ad.join("Trae").join("ModularData").join("ai-agent"));
    }
    dirs
}

fn probe_trae(home: &Path, cache: &mut MonitorCache, now: u64) -> AiToolStatus {
    let dirs = trae_agent_paths(home);
    let installed = dirs.iter().any(|d| d.exists())
        || home.join(".trae-cn").exists()
        || home.join(".trae").exists();
    let mut out = AiToolStatus {
        id: "trae".into(),
        name: "Trae".into(),
        state: "idle".into(),
        detail: String::new(),
        updated_at: 0,
        installed,
        throughput: None,
    };

    let mut watch_paths = Vec::new();
    for d in &dirs {
        if d.exists() {
            watch_paths.push(d.join("database.db"));
            watch_paths.push(d.join("database.db-wal"));
            watch_paths.push(d.join("command-execution"));
            watch_paths.push(d.join("snapshot"));
        }
    }

    let Some(stamp) = max_stamp(&watch_paths) else {
        return out;
    };

    if !cache.initialized {
        cache.trae_stamp = stamp;
        return out;
    }

    if stamp != cache.trae_stamp {
        cache.trae_stamp = stamp;
        cache.trae_last_change_ms = now;
        cache.trae_was_working = true;
        cache.trae_attention_at = 0;
    }

    if cache.trae_was_working {
        if now.saturating_sub(cache.trae_last_change_ms) <= ACTIVE_WRITE_WINDOW_SECS * 1000 {
            out.state = "working".into();
            out.detail = "运行中…".into();
            out.updated_at = cache.trae_last_change_ms;
        } else {
            cache.trae_was_working = false;
            cache.trae_attention_at = now;
        }
    }

    if out.state != "working" && cache.trae_attention_at > 0 {
        if now.saturating_sub(cache.trae_attention_at) > ATTENTION_DONE_TTL_MS {
            cache.trae_attention_at = 0;
        } else if cache.trae_attention_at > *cache.dismissed.get("trae").unwrap_or(&0) {
            out.state = "attention".into();
            out.detail = "已完成".into();
            out.updated_at = cache.trae_attention_at;
        }
    }

    out
}

fn saman_data_dirs(home: &Path, product_dir: &str) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "macos")]
    {
        dirs.push(home.join("Library").join("Application Support").join(product_dir));
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(lad) = local_appdata_dir() {
            dirs.push(lad.join(product_dir).join("User Data"));
            dirs.push(lad.join(product_dir));
        }
        if let Some(ad) = appdata_dir() {
            dirs.push(ad.join(product_dir));
        }
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let _ = (home, product_dir);
    }
    dirs
}

fn saman_installed(home: &Path, dirs: &[PathBuf], mac_apps: &[&str]) -> bool {
    if dirs.iter().any(|d| d.exists()) {
        return true;
    }
    #[cfg(target_os = "macos")]
    {
        for app_name in mac_apps {
            if Path::new("/Applications").join(app_name).exists()
                || home.join("Applications").join(app_name).exists()
            {
                return true;
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (home, mac_apps);
    false
}

fn newest_matching_file(dir: &Path, prefix: &str, suffix: &str) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if !name_str.starts_with(prefix) || !name_str.ends_with(suffix) {
            continue;
        }
        let p = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        let mt = meta.modified().unwrap_or(UNIX_EPOCH);
        if best.as_ref().map(|(b, _)| mt > *b).unwrap_or(true) {
            best = Some((mt, p));
        }
    }
    best.map(|(_, p)| p)
}

fn collect_saman_chat_paths(base: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let sdk = base.join("sdk_storage");
    if let Ok(entries) = fs::read_dir(&sdk) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let s = name.to_string_lossy();
            if s == "log" || s == "settings" {
                continue;
            }
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            for db_name in ["im.db", "im.db-wal", "messages.db", "messages.db-wal"] {
                let db_path = p.join(db_name);
                if db_path.exists() {
                    out.push(db_path);
                }
            }
        }
    }
    let idb = base.join("Default").join("IndexedDB");
    if let Ok(entries) = fs::read_dir(&idb) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let s = name.to_string_lossy();
            if !s.contains("chat") || !s.ends_with(".indexeddb.leveldb") {
                continue;
            }
            let p = entry.path();
            if let Ok(logs) = fs::read_dir(&p) {
                for lf in logs.flatten() {
                    if lf.file_name().to_string_lossy().ends_with(".log") {
                        out.push(lf.path());
                    }
                }
            }
        }
    }
    out
}

#[derive(Default, Debug, PartialEq, Eq)]
struct SamanFrontendSignals {
    has_badge: bool,
    total: u64,
    interaction_count: u64,
    active_task: bool,
}

fn extract_json_u64(line: &str, key: &str) -> Option<u64> {
    let idx = line.find(key)?;
    let rest = line[idx + key.len()..].trim_start();
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        None
    } else {
        digits.parse::<u64>().ok()
    }
}

fn extract_json_str<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let idx = line.find(key)?;
    let rest = &line[idx + key.len()..];
    let end = rest.find('"')?;
    Some(&rest[..end])
}

fn parse_saman_frontend_tail(tail: &str) -> SamanFrontendSignals {
    let mut sig = SamanFrontendSignals::default();
    for raw_line in tail.lines() {
        let normalized;
        let line = if raw_line.contains("\\\"") {
            normalized = raw_line.replace("\\\"", "\"");
            normalized.as_str()
        } else {
            raw_line
        };

        if line.contains("\"app_icon_badge_total_changed\"") {
            let total = extract_json_u64(line, "\"total\":")
                .or_else(|| extract_json_u64(line, "\"doubao_unread_total\":"))
                .unwrap_or(0);
            let interaction = extract_json_u64(line, "\"interaction_count\":").unwrap_or(0);
            sig.has_badge = true;
            sig.total = total;
            sig.interaction_count = interaction;
        }
        if line.contains("\"gui_coding_status_toast_visibility_changed\"") {
            let task_id = extract_json_str(line, "\"task_id\":\"").unwrap_or("");
            sig.active_task = !task_id.is_empty();
        }
    }
    sig
}

fn has_real_agent_infra_activity(tail: &str) -> bool {
    const STARTUP_METHODS: &[&str] = &[
        "local_runtime:is_supported",
        "local_runtime:env:ensure_prepared",
        "local_runtime:env:query_prepare",
        "local_runtime:env:get_shell_type",
        "local_runtime:env:set_shell_type",
    ];
    for line in tail.lines().rev() {
        if let Some(idx) = line.find("agent_infra invoke, method=") {
            let rest = &line[idx + "agent_infra invoke, method=".len()..];
            let method = rest.split(',').next().unwrap_or("").trim();
            if !method.is_empty() && !STARTUP_METHODS.contains(&method) {
                return true;
            }
        }
    }
    false
}

fn probe_saman_doubao(
    id: &str,
    name: &str,
    dirs: &[PathBuf],
    installed: bool,
    sc: &mut SamanDoubaoCache,
    dismissed_at: u64,
    initialized: bool,
    now: u64,
) -> AiToolStatus {
    let mut out = AiToolStatus {
        id: id.into(),
        name: name.into(),
        state: "idle".into(),
        detail: String::new(),
        updated_at: 0,
        installed,
        throughput: None,
    };
    let existing_dirs: Vec<&PathBuf> = dirs.iter().filter(|d| d.exists()).collect();
    if existing_dirs.is_empty() {
        return out;
    }

    let mut chat_paths = Vec::new();
    let mut best_frontend: Option<PathBuf> = None;
    let mut best_agent: Option<PathBuf> = None;
    for d in existing_dirs {
        chat_paths.extend(collect_saman_chat_paths(d));
        let log_dir = d.join("sdk_storage").join("log");
        if best_frontend.is_none() {
            best_frontend = newest_matching_file(&log_dir, "saman_frontend_", ".log");
        }
        if best_agent.is_none() {
            best_agent = newest_matching_file(&log_dir.join("agent_infra"), "agent_infra_", ".log");
        }
    }

    let chat_stamp = max_stamp(&chat_paths).unwrap_or_default();
    let frontend_stamp = best_frontend.as_deref().and_then(file_stamp).unwrap_or_default();
    let agent_stamp = best_agent.as_deref().and_then(file_stamp).unwrap_or_default();

    if !initialized {
        sc.activity_stamp = chat_stamp;
        sc.frontend_log_path = best_frontend.clone();
        sc.frontend_stamp = frontend_stamp;
        sc.agent_log_path = best_agent;
        sc.agent_stamp = agent_stamp;
        if let Some(fp) = &best_frontend {
            if let Some(tail) = read_tail(fp, 24 * 1024) {
                let sig = parse_saman_frontend_tail(&tail);
                if sig.has_badge {
                    sc.badge_initialized = true;
                    sc.last_badge_total = sig.total;
                    sc.last_interaction_count = sig.interaction_count;
                }
            }
        }
        return out;
    }

    if best_frontend != sc.frontend_log_path || frontend_stamp != sc.frontend_stamp {
        sc.frontend_log_path = best_frontend.clone();
        sc.frontend_stamp = frontend_stamp;
        if let Some(fp) = &best_frontend {
            if let Some(tail) = read_tail(fp, 24 * 1024) {
                let sig = parse_saman_frontend_tail(&tail);
                if sig.has_badge {
                    if sc.badge_initialized {
                        if sig.interaction_count > sc.last_interaction_count && sig.interaction_count > 0 {
                            sc.was_working = false;
                            sc.working_detail.clear();
                            sc.attention = Some(CachedAttention {
                                detail: "等待交互确认".into(),
                                at: now,
                                is_wait: true,
                            });
                        } else if sig.total > sc.last_badge_total && sig.total > 0 {
                            sc.was_working = false;
                            sc.working_detail.clear();
                            sc.attention = Some(CachedAttention {
                                detail: "有新回复".into(),
                                at: now,
                                is_wait: false,
                            });
                        } else if sig.total == 0
                            && sig.interaction_count == 0
                            && (sc.last_badge_total > 0 || sc.last_interaction_count > 0)
                        {
                            sc.attention = None;
                        }
                    }
                    sc.badge_initialized = true;
                    sc.last_badge_total = sig.total;
                    sc.last_interaction_count = sig.interaction_count;
                }
                if sig.active_task {
                    sc.was_working = true;
                    sc.last_change_ms = now;
                    sc.working_detail = "任务执行中…".into();
                    sc.attention = None;
                }
            }
        }
    }

    if best_agent != sc.agent_log_path || agent_stamp != sc.agent_stamp {
        sc.agent_log_path = best_agent.clone();
        sc.agent_stamp = agent_stamp;
        if let Some(ap) = &best_agent {
            if let Some(tail) = read_tail(ap, 8 * 1024) {
                if has_real_agent_infra_activity(&tail) {
                    sc.was_working = true;
                    sc.last_change_ms = now;
                    sc.working_detail = "Agent 执行中…".into();
                    sc.attention = None;
                }
            }
        }
    }

    if chat_stamp != sc.activity_stamp {
        sc.activity_stamp = chat_stamp;
        sc.was_working = true;
        sc.last_change_ms = now;
        if sc.working_detail.is_empty() {
            sc.working_detail = "回复中…".into();
        }
        sc.attention = None;
    }

    if sc.was_working {
        if now.saturating_sub(sc.last_change_ms) <= ACTIVE_WRITE_WINDOW_SECS * 1000 {
            out.state = "working".into();
            out.detail = if sc.working_detail.is_empty() {
                "处理中…".into()
            } else {
                sc.working_detail.clone()
            };
            out.updated_at = sc.last_change_ms;
            return out;
        }
        sc.was_working = false;
        sc.working_detail.clear();
        if sc.attention.is_none() {
            sc.attention = Some(CachedAttention {
                detail: "有新回复".into(),
                at: now,
                is_wait: false,
            });
        }
    }

    if let Some(attn) = &sc.attention {
        if attn.is_alive(now, dismissed_at) {
            out.state = "attention".into();
            out.detail = attn.detail.clone();
            out.updated_at = attn.at;
        } else {
            sc.attention = None;
        }
    }

    out
}

fn probe_doubao(home: &Path, cache: &mut MonitorCache, now: u64) -> AiToolStatus {
    let dirs = saman_data_dirs(home, "Doubao");
    let installed = saman_installed(home, &dirs, &["Doubao.app", "豆包.app"]);
    let dismissed_at = *cache.dismissed.get("doubao").unwrap_or(&0);
    probe_saman_doubao(
        "doubao",
        "豆包",
        &dirs,
        installed,
        &mut cache.doubao,
        dismissed_at,
        cache.initialized,
        now,
    )
}

fn probe_doubao_work(home: &Path, cache: &mut MonitorCache, now: u64) -> AiToolStatus {
    let dirs = saman_data_dirs(home, "DoubaoWork");
    let installed = saman_installed(home, &dirs, &["DoubaoWork.app", "豆包工作.app"]);
    let dismissed_at = *cache.dismissed.get("doubao_work").unwrap_or(&0);
    probe_saman_doubao(
        "doubao_work",
        "豆包工作",
        &dirs,
        installed,
        &mut cache.doubao_work,
        dismissed_at,
        cache.initialized,
        now,
    )
}

fn dsh_home_dir(home: &Path) -> PathBuf {
    if let Some(val) = std::env::var_os("DSH_HOME") {
        if !val.is_empty() {
            return PathBuf::from(val);
        }
    }
    home.join(".dsh")
}

fn dsh_installed(home: &Path, dsh_dir: &Path) -> bool {
    if dsh_dir.exists() {
        return true;
    }
    #[cfg(target_os = "macos")]
    {
        if Path::new("/Applications/DeepSeek Harness.app").exists()
            || home.join("Applications").join("DeepSeek Harness.app").exists()
            || home
                .join("Library")
                .join("Application Support")
                .join("@deepseek-ai")
                .join("dsh-desktop")
                .exists()
        {
            return true;
        }
    }
    #[cfg(target_os = "windows")]
    {
        if local_appdata_dir()
            .map(|d| d.join("@deepseek-ai").join("dsh-desktop").exists())
            .unwrap_or(false)
            || appdata_dir()
                .map(|d| d.join("@deepseek-ai").join("dsh-desktop").exists())
                .unwrap_or(false)
        {
            return true;
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let _ = home;
    false
}

fn find_newest_dsh_session_log(sessions_dir: &Path) -> Option<(PathBuf, FileStamp, String)> {
    let mut best: Option<(PathBuf, FileStamp, String)> = None;
    fn walk(dir: &Path, depth: usize, max_depth: usize, best: &mut Option<(PathBuf, FileStamp, String)>) {
        if depth > max_depth {
            return;
        }
        let Ok(entries) = fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_dir() {
                walk(&path, depth + 1, max_depth, best);
            } else if ft.is_file() {
                let name = entry.file_name();
                let name_str = name.to_string_lossy();
                // 仅监控真实会话日志，忽略打开 UI 就会触碰的 session.lock
                if !name_str.starts_with("session")
                    || (!name_str.ends_with(".jsonl") && !name_str.ends_with(".jsonl.zstd"))
                {
                    continue;
                }
                if let Some(st) = file_stamp(&path) {
                    if best.as_ref().map(|b| st.mtime_ms > b.1.mtime_ms).unwrap_or(true) {
                        let sid = path
                            .parent()
                            .and_then(|p| p.file_name())
                            .map(|s| s.to_string_lossy().into_owned())
                            .unwrap_or_default();
                        *best = Some((path, st, sid));
                    }
                }
            }
        }
    }
    walk(sessions_dir, 0, 3, &mut best);
    best
}

fn list_recent_dsh_projcaches(proj_dir: &Path, limit: usize) -> Vec<(PathBuf, FileStamp, String)> {
    let Ok(entries) = fs::read_dir(proj_dir) else {
        return Vec::new();
    };
    let mut items = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("json") {
            continue;
        }
        let Ok(ft) = entry.file_type() else { continue };
        if !ft.is_file() {
            continue;
        }
        if let Some(st) = file_stamp(&path) {
            let sid = path
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default();
            items.push((path, st, sid));
        }
    }
    items.sort_by(|a, b| b.1.mtime_ms.cmp(&a.1.mtime_ms));
    items.truncate(limit);
    items
}

#[derive(Default, Debug, PartialEq, Eq)]
struct DshProjSignals {
    is_working: bool,
    has_pending_calls: bool,
    is_waiting: bool,
    wait_snippet: String,
    step_ended: bool,
    last_turn: u64,
    turn_seq: u64,
    title: String,
    last_prompt: String,
    last_response: String,
}

fn value_non_empty(v: &serde_json::Value) -> bool {
    v.as_array()
        .map(|a| !a.is_empty())
        .or_else(|| v.as_object().map(|o| !o.is_empty()))
        .unwrap_or(false)
}

fn parse_dsh_projcache(raw: &str) -> Option<DshProjSignals> {
    let v: serde_json::Value = serde_json::from_str(raw).ok()?;
    let rows = v.pointer("/record/rows")?;
    let mut sig = DshProjSignals::default();

    sig.turn_seq = rows.pointer("/turnBoundary/seq").and_then(|x| x.as_u64()).unwrap_or(0);
    sig.last_turn = rows
        .pointer("/turnBoundary/val/lastTurn")
        .and_then(|x| x.as_u64())
        .or_else(|| rows.pointer("/sessionStats/val/turns").and_then(|x| x.as_u64()))
        .unwrap_or(0);
    let open_turn = rows
        .pointer("/turnBoundary/val/openTurnStartSeq")
        .map(|x| !x.is_null())
        .unwrap_or(false);
    sig.step_ended = rows
        .pointer("/turnBoundary/val/lastStepBoundary/kind")
        .and_then(|x| x.as_str())
        == Some("end");

    let approval_turn_open = rows
        .pointer("/approvalState/val/turnOpen")
        .and_then(|x| x.as_bool())
        .unwrap_or(false);
    let approval_waiting = rows
        .pointer("/approvalState/val/waiting")
        .and_then(|x| x.as_bool())
        .unwrap_or(false)
        || rows.pointer("/approvalState/val/pending").map(value_non_empty).unwrap_or(false)
        || rows.pointer("/approvalState/val/requests").map(value_non_empty).unwrap_or(false);

    let open_step = rows
        .pointer("/sessionStats/val/openStep")
        .map(|x| !x.is_null())
        .unwrap_or(false);
    sig.has_pending_calls = rows
        .pointer("/sessionStats/val/pendingCalls")
        .and_then(|x| x.as_object())
        .map(|o| !o.is_empty())
        .unwrap_or(false);

    let mut has_active_questions = false;
    if let Some(arr) = rows.pointer("/userQuestions/val/questions/active").and_then(|x| x.as_array()) {
        if !arr.is_empty() {
            has_active_questions = true;
            let first = &arr[0];
            let q_raw = first.as_str().or_else(|| {
                ["question", "prompt", "title", "text"]
                    .iter()
                    .find_map(|k| first.get(*k).and_then(|x| x.as_str()))
            });
            if let Some(raw_q) = q_raw {
                sig.wait_snippet = clean_snippet(raw_q, 44);
            }
        }
    }

    if let Some(t) = rows.pointer("/title/val").and_then(|x| x.as_str()) {
        sig.title = clean_snippet(t, 44);
    }
    if let Some(last_turn_obj) = rows
        .pointer("/turnOutline/val/turns")
        .and_then(|x| x.as_array())
        .and_then(|a| a.last())
    {
        if let Some(p) = last_turn_obj.get("prompt").and_then(|x| x.as_str()) {
            sig.last_prompt = clean_snippet(p, 44);
        }
        if let Some(r) = last_turn_obj.get("response").and_then(|x| x.as_str()) {
            sig.last_response = clean_snippet(r, 44);
        }
    }

    sig.is_waiting = has_active_questions || approval_waiting;
    sig.is_working = !sig.is_waiting && (open_turn || approval_turn_open || open_step || sig.has_pending_calls);
    Some(sig)
}

fn first_non_empty<'a>(a: &'a str, b: &'a str) -> &'a str {
    if !a.is_empty() {
        a
    } else {
        b
    }
}

fn read_dsh_projcache(p: &Path) -> Option<DshProjSignals> {
    let raw = fs::read_to_string(p).ok()?;
    parse_dsh_projcache(&raw)
}

fn probe_deepseek_harness_at(
    dsh_dir: &Path,
    installed: bool,
    dc: &mut DeepSeekHarnessCache,
    dismissed_at: u64,
    initialized: bool,
    now: u64,
) -> AiToolStatus {
    let mut out = AiToolStatus {
        id: "deepseek_harness".into(),
        name: "DeepSeek Harness".into(),
        state: "idle".into(),
        detail: String::new(),
        updated_at: 0,
        installed,
        throughput: None,
    };

    let proj_dir = dsh_dir.join("storages").join("session_projcache").join("sessions");
    let sessions_dir = dsh_dir.join("sessions");

    if !initialized {
        let recent_projs = list_recent_dsh_projcaches(&proj_dir, 16);
        let mut newest_sig: Option<(DshProjSignals, FileStamp)> = None;
        for (idx, (p, st, sid)) in recent_projs.iter().enumerate() {
            if let Some(sig) = read_dsh_projcache(p) {
                dc.seen_turns.insert(sid.clone(), (sig.last_turn, sig.turn_seq));
                if idx == 0 {
                    newest_sig = Some((sig, *st));
                }
            }
        }
        if let Some((p, st, _)) = recent_projs.first() {
            dc.proj_path = Some(p.clone());
            dc.proj_stamp = *st;
        }
        let newest_log = find_newest_dsh_session_log(&sessions_dir);
        if let Some((lp, lst, _)) = &newest_log {
            dc.log_path = Some(lp.clone());
            dc.log_stamp = *lst;
        }

        if let Some((sig, pst)) = newest_sig {
            if sig.is_working && now.saturating_sub(pst.mtime_ms) <= WORKING_STALE_MS {
                dc.was_working = true;
                dc.working_from_log_only = false;
                dc.working_seen_ms = pst.mtime_ms;
                let snip = first_non_empty(&sig.last_prompt, &sig.title);
                let verb = if sig.has_pending_calls { "执行中" } else { "运行中" };
                dc.working_detail = if snip.is_empty() {
                    format!("{verb}…")
                } else {
                    format!("{verb} · {snip}")
                };
            }
        }
        if !dc.was_working {
            if let Some((_, lst, lsid)) = &newest_log {
                if now.saturating_sub(lst.mtime_ms) <= ACTIVE_WRITE_WINDOW_SECS * 1000 {
                    let match_path = proj_dir.join(format!("{lsid}.json"));
                    let match_sig = file_stamp(&match_path).and_then(|mst| {
                        read_dsh_projcache(&match_path).map(|s| (s, mst))
                    });
                    let already_ended = match_sig
                        .as_ref()
                        .map(|(s, mst)| mst.mtime_ms >= lst.mtime_ms && s.step_ended && !s.is_working)
                        .unwrap_or(false);
                    if !already_ended {
                        dc.was_working = true;
                        dc.working_from_log_only = true;
                        dc.working_seen_ms = lst.mtime_ms;
                        let snip = match_sig
                            .as_ref()
                            .map(|(s, _)| first_non_empty(&s.last_prompt, &s.title))
                            .unwrap_or("");
                        dc.working_detail = if snip.is_empty() {
                            "运行中…".into()
                        } else {
                            format!("运行中 · {snip}")
                        };
                    }
                }
            }
        }

        if dc.was_working {
            out.state = "working".into();
            out.detail = dc.working_detail.clone();
            out.updated_at = dc.working_seen_ms;
        }
        return out;
    }

    let newest_proj = list_recent_dsh_projcaches(&proj_dir, 1).into_iter().next();
    let newest_log = find_newest_dsh_session_log(&sessions_dir);

    let proj_changed = newest_proj
        .as_ref()
        .map(|(p, st, _)| dc.proj_path.as_ref() != Some(p) || *st != dc.proj_stamp)
        .unwrap_or(false);
    let log_changed = newest_log
        .as_ref()
        .map(|(p, st, _)| dc.log_path.as_ref() != Some(p) || *st != dc.log_stamp)
        .unwrap_or(false);

    if !proj_changed && !log_changed {
        if dc.was_working {
            let timeout = if dc.working_from_log_only {
                ACTIVE_WRITE_WINDOW_SECS * 1000
            } else {
                WORKING_STALE_MS
            };
            if now.saturating_sub(dc.working_seen_ms) <= timeout {
                out.state = "working".into();
                out.detail = if dc.working_detail.is_empty() {
                    "运行中…".into()
                } else {
                    dc.working_detail.clone()
                };
                out.updated_at = dc.working_seen_ms;
                return out;
            }
            let from_log = dc.working_from_log_only;
            dc.was_working = false;
            dc.working_from_log_only = false;
            dc.working_detail.clear();
            if from_log {
                let fallback_proj = dc
                    .log_path
                    .as_ref()
                    .and_then(|lp| lp.parent())
                    .and_then(|p| p.file_name())
                    .map(|sid| proj_dir.join(format!("{}.json", sid.to_string_lossy())))
                    .filter(|p| p.exists())
                    .or_else(|| dc.proj_path.clone());
                let sig = fallback_proj.as_deref().and_then(read_dsh_projcache);
                let snip = sig
                    .as_ref()
                    .map(|s| first_non_empty(&s.last_response, &s.title).to_string())
                    .unwrap_or_default();
                let detail = if snip.is_empty() {
                    "已完成".into()
                } else {
                    format!("已完成 · {snip}")
                };
                dc.attention = Some(CachedAttention {
                    detail,
                    at: now,
                    is_wait: false,
                });
            }
        }

        if let Some(attn) = &dc.attention {
            if attn.is_alive(now, dismissed_at) {
                out.state = "attention".into();
                out.detail = attn.detail.clone();
                out.updated_at = attn.at;
            } else {
                dc.attention = None;
            }
        }
        return out;
    }

    if let Some((p, st, _)) = &newest_proj {
        dc.proj_path = Some(p.clone());
        dc.proj_stamp = *st;
    }
    if let Some((lp, lst, _)) = &newest_log {
        dc.log_path = Some(lp.clone());
        dc.log_stamp = *lst;
    }

    let mut target_sid = String::new();
    let mut target_proj: Option<(PathBuf, FileStamp)> = None;
    if proj_changed {
        if let Some((p, st, sid)) = &newest_proj {
            target_sid = sid.clone();
            target_proj = Some((p.clone(), *st));
        }
    }
    if log_changed {
        if let Some((_, lst, lsid)) = &newest_log {
            let log_proj = proj_dir.join(format!("{lsid}.json"));
            let use_log_target = match target_proj {
                Some((_, pst)) => lst.mtime_ms > pst.mtime_ms && log_proj.exists(),
                None => true,
            };
            if use_log_target {
                target_sid = lsid.clone();
                target_proj = file_stamp(&log_proj).map(|mst| (log_proj, mst));
            }
        }
    }

    let sig = target_proj.as_ref().and_then(|(p, _)| read_dsh_projcache(p));
    let target_proj_mtime = target_proj.as_ref().map(|(_, st)| st.mtime_ms).unwrap_or(0);
    let prev_seen = dc.seen_turns.get(&target_sid).copied();
    if let Some(s) = &sig {
        if !target_sid.is_empty() {
            dc.seen_turns.insert(target_sid.clone(), (s.last_turn, s.turn_seq));
        }
    }

    let log_mtime = newest_log.as_ref().map(|(_, st, _)| st.mtime_ms).unwrap_or(0);
    let recently_modified_log = log_changed && now.saturating_sub(log_mtime) <= ACTIVE_WRITE_WINDOW_SECS * 1000;
    let ended_in_newer_proj = sig
        .as_ref()
        .map(|s| target_proj_mtime >= log_mtime && s.step_ended && !s.is_working)
        .unwrap_or(false);

    if let Some(s) = sig.as_ref().filter(|s| s.is_waiting) {
        dc.was_working = false;
        dc.working_from_log_only = false;
        dc.working_detail.clear();
        let snip = first_non_empty(&s.wait_snippet, &s.title);
        let detail = if snip.is_empty() {
            "等你确认".into()
        } else {
            format!("待确认 · {snip}")
        };
        dc.attention = Some(CachedAttention {
            detail,
            at: now,
            is_wait: true,
        });
    } else if let Some(s) = sig.as_ref().filter(|s| s.is_working) {
        dc.was_working = true;
        dc.working_from_log_only = false;
        dc.working_seen_ms = now;
        dc.attention = None;
        let snip = first_non_empty(&s.last_prompt, &s.title);
        let verb = if s.has_pending_calls { "执行中" } else { "运行中" };
        dc.working_detail = if snip.is_empty() {
            format!("{verb}…")
        } else {
            format!("{verb} · {snip}")
        };
    } else if recently_modified_log && !ended_in_newer_proj {
        dc.was_working = true;
        dc.working_from_log_only = true;
        dc.working_seen_ms = now;
        dc.attention = None;
        let snip = sig
            .as_ref()
            .map(|s| first_non_empty(&s.last_prompt, &s.title))
            .unwrap_or("");
        dc.working_detail = if snip.is_empty() {
            "运行中…".into()
        } else {
            format!("运行中 · {snip}")
        };
    } else if let Some(s) = &sig {
        let turn_advanced = s.last_turn > 0
            && prev_seen
                .map(|(t, _)| s.last_turn > t)
                .unwrap_or(s.step_ended);
        let seq_completed = s.last_turn > 0
            && s.step_ended
            && !s.last_response.is_empty()
            && prev_seen
                .map(|(t, seq)| s.last_turn == t && s.turn_seq > seq)
                .unwrap_or(false);
        if dc.was_working || turn_advanced || seq_completed {
            dc.was_working = false;
            dc.working_from_log_only = false;
            dc.working_detail.clear();
            let snip = first_non_empty(&s.last_response, &s.title);
            let detail = if snip.is_empty() {
                "已完成".into()
            } else {
                format!("已完成 · {snip}")
            };
            dc.attention = Some(CachedAttention {
                detail,
                at: now,
                is_wait: false,
            });
        }
    }

    if dc.was_working {
        out.state = "working".into();
        out.detail = if dc.working_detail.is_empty() {
            "运行中…".into()
        } else {
            dc.working_detail.clone()
        };
        out.updated_at = dc.working_seen_ms;
    } else if let Some(attn) = &dc.attention {
        if attn.is_alive(now, dismissed_at) {
            out.state = "attention".into();
            out.detail = attn.detail.clone();
            out.updated_at = attn.at;
        } else {
            dc.attention = None;
        }
    }

    out
}

fn probe_deepseek_harness(home: &Path, cache: &mut MonitorCache, now: u64) -> AiToolStatus {
    let dsh_dir = dsh_home_dir(home);
    let installed = dsh_installed(home, &dsh_dir);
    let dismissed_at = *cache.dismissed.get("deepseek_harness").unwrap_or(&0);
    probe_deepseek_harness_at(
        &dsh_dir,
        installed,
        &mut cache.dsh,
        dismissed_at,
        cache.initialized,
        now,
    )
}

fn devin_acp_dirs(home: &Path) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "macos")]
    {
        dirs.push(
            home.join("Library")
                .join("Application Support")
                .join("Devin")
                .join("User")
                .join("acp-messages"),
        );
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(ad) = appdata_dir() {
            dirs.push(ad.join("Devin").join("User").join("acp-messages"));
        }
        if let Some(lad) = local_appdata_dir() {
            dirs.push(lad.join("Devin").join("User").join("acp-messages"));
        }
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME").filter(|s| !s.is_empty()) {
            dirs.push(PathBuf::from(xdg).join("Devin").join("User").join("acp-messages"));
        }
        dirs.push(home.join(".config").join("Devin").join("User").join("acp-messages"));
    }
    dirs
}

fn devin_cli_db_path(home: &Path) -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        if let Some(lad) = local_appdata_dir() {
            let p = lad.join("devin").join("cli").join("sessions.db");
            if p.exists() {
                return Some(p);
            }
        }
        if let Some(ad) = appdata_dir() {
            let p = ad.join("devin").join("cli").join("sessions.db");
            if p.exists() {
                return Some(p);
            }
        }
        let _ = home;
        return None;
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME").filter(|s| !s.is_empty()) {
            let p = PathBuf::from(xdg).join("devin").join("cli").join("sessions.db");
            if p.exists() {
                return Some(p);
            }
        }
        Some(home.join(".local").join("share").join("devin").join("cli").join("sessions.db"))
    }
}

fn devin_installed(home: &Path, acp_dirs: &[PathBuf], cli_db: Option<&Path>) -> bool {
    if acp_dirs.iter().any(|d| d.exists())
        || cli_db.map(|p| p.exists()).unwrap_or(false)
        || home.join(".devin").exists()
    {
        return true;
    }
    #[cfg(target_os = "macos")]
    {
        if Path::new("/Applications/Devin.app").exists()
            || home.join("Applications").join("Devin.app").exists()
        {
            return true;
        }
    }
    #[cfg(target_os = "windows")]
    {
        if appdata_dir().map(|d| d.join("Devin").exists()).unwrap_or(false)
            || local_appdata_dir()
                .map(|d| d.join("Programs").join("Devin").exists())
                .unwrap_or(false)
        {
            return true;
        }
    }
    false
}

#[derive(Debug, PartialEq, Eq)]
enum DevinAcpKind {
    Working { detail: String },
    StreamingReply { snippet: String },
    Waiting { detail: String },
    Completed { snippet: String },
    Idle,
}

fn extract_acp_chunks_text(arr: &[serde_json::Value], max_chars: usize) -> String {
    let mut joined = String::new();
    for item in arr {
        let piece = item
            .pointer("/content/text")
            .and_then(|x| x.as_str())
            .or_else(|| item.get("text").and_then(|x| x.as_str()));
        if let Some(t) = piece {
            joined.push_str(t);
            if joined.chars().count() >= max_chars {
                break;
            }
        }
    }
    clean_snippet(&joined, 44)
}

fn parse_devin_acp_message(kind: &str, payload: &str, session_title: &str) -> DevinAcpKind {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(payload) else {
        return DevinAcpKind::Idle;
    };
    let clean_title = clean_snippet(session_title, 44);
    match kind {
        "tool_call" => {
            let status = v
                .pointer("/content/status")
                .and_then(|x| x.as_str())
                .or_else(|| v.get("status").and_then(|x| x.as_str()))
                .unwrap_or("")
                .to_lowercase();
            let raw_title = v
                .pointer("/content/title")
                .and_then(|x| x.as_str())
                .unwrap_or("");
            let tc_title = clean_snippet(raw_title, 44);
            let snip = first_non_empty(&tc_title, &clean_title);

            if ["wait", "approv", "permission", "confirm", "ask"]
                .iter()
                .any(|kw| status.contains(kw))
            {
                let detail = if snip.is_empty() {
                    "等你确认".into()
                } else {
                    format!("待确认 · {snip}")
                };
                DevinAcpKind::Waiting { detail }
            } else if status.is_empty()
                || matches!(status.as_str(), "pending" | "in_progress" | "running" | "started")
            {
                let detail = if snip.is_empty() {
                    "执行中…".into()
                } else {
                    format!("执行中 · {snip}")
                };
                DevinAcpKind::Working { detail }
            } else {
                DevinAcpKind::Completed {
                    snippet: snip.to_string(),
                }
            }
        }
        "agent_thought" => {
            let text = v
                .get("content")
                .and_then(|x| x.as_array())
                .map(|arr| extract_acp_chunks_text(arr, 180))
                .unwrap_or_default();
            let snip = first_non_empty(&text, &clean_title);
            let detail = if snip.is_empty() {
                "思考中…".into()
            } else {
                format!("思考中 · {snip}")
            };
            DevinAcpKind::Working { detail }
        }
        "user_message" => {
            let text = if let Some(s) = v.get("content").and_then(|x| x.as_str()) {
                clean_snippet(s, 44)
            } else if let Some(arr) = v.get("content").and_then(|x| x.as_array()) {
                extract_acp_chunks_text(arr, 180)
            } else {
                String::new()
            };
            let snip = first_non_empty(&text, &clean_title);
            let detail = if snip.is_empty() {
                "运行中…".into()
            } else {
                format!("运行中 · {snip}")
            };
            DevinAcpKind::Working { detail }
        }
        "plan" => {
            if let Some(entries) = v.pointer("/content/entries").and_then(|x| x.as_array()) {
                let mut has_pending = false;
                for ent in entries {
                    let st = ent.get("status").and_then(|x| x.as_str()).unwrap_or("");
                    if st == "in_progress" {
                        let c = ent
                            .get("content")
                            .and_then(|x| x.as_str())
                            .map(|s| clean_snippet(s, 44))
                            .unwrap_or_default();
                        let snip = first_non_empty(&c, &clean_title);
                        let detail = if snip.is_empty() {
                            "执行中…".into()
                        } else {
                            format!("执行中 · {snip}")
                        };
                        return DevinAcpKind::Working { detail };
                    }
                    if st == "pending" {
                        has_pending = true;
                    }
                }
                if has_pending {
                    let detail = if clean_title.is_empty() {
                        "运行中…".into()
                    } else {
                        format!("运行中 · {clean_title}")
                    };
                    return DevinAcpKind::Working { detail };
                }
            }
            DevinAcpKind::Completed {
                snippet: clean_title,
            }
        }
        "agent_message" => {
            let text = if let Some(arr) = v.get("content").and_then(|x| x.as_array()) {
                extract_acp_chunks_text(arr, 300)
            } else if let Some(s) = v.get("content").and_then(|x| x.as_str()) {
                clean_snippet(s, 44)
            } else {
                String::new()
            };
            let snip = first_non_empty(&text, &clean_title).to_string();
            DevinAcpKind::StreamingReply { snippet: snip }
        }
        _ => DevinAcpKind::Idle,
    }
}

#[derive(Debug, PartialEq, Eq)]
enum DevinCliKind {
    Working { detail: String },
    Completed { snippet: String },
    Idle,
}

fn parse_devin_cli_node(chat_message: &str, session_title: &str, open_tool_calls: i64) -> DevinCliKind {
    let clean_title = clean_snippet(session_title, 44);
    if open_tool_calls > 0 {
        let detail = if clean_title.is_empty() {
            "执行中…".into()
        } else {
            format!("执行中 · {clean_title}")
        };
        return DevinCliKind::Working { detail };
    }
    let Ok(v) = serde_json::from_str::<serde_json::Value>(chat_message) else {
        return DevinCliKind::Idle;
    };
    let role = v.get("role").and_then(|x| x.as_str()).unwrap_or("");
    let has_tool_calls = v
        .get("tool_calls")
        .or_else(|| v.get("toolCalls"))
        .map(value_non_empty)
        .unwrap_or(false);
    let content_text = if let Some(s) = v.get("content").and_then(|x| x.as_str()) {
        clean_snippet(s, 44)
    } else if let Some(arr) = v.get("content").and_then(|x| x.as_array()) {
        extract_acp_chunks_text(arr, 220)
    } else {
        String::new()
    };
    let snip = first_non_empty(&content_text, &clean_title);

    if role == "assistant" && !has_tool_calls {
        DevinCliKind::Completed {
            snippet: snip.to_string(),
        }
    } else if matches!(role, "assistant" | "tool" | "user") {
        let detail = if snip.is_empty() {
            "运行中…".into()
        } else {
            format!("运行中 · {snip}")
        };
        DevinCliKind::Working { detail }
    } else {
        DevinCliKind::Idle
    }
}

fn find_newest_devin_acp_db(acp_dirs: &[PathBuf]) -> Option<(PathBuf, FileStamp, String)> {
    let mut best: Option<(PathBuf, FileStamp, String)> = None;
    for dir in acp_dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("db") {
                continue;
            }
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if !ft.is_file() {
                continue;
            }
            let wal = PathBuf::from(format!("{}-wal", path.display()));
            if let Some(st) = max_stamp(&[path.clone(), wal]) {
                if best.as_ref().map(|b| st.mtime_ms > b.1.mtime_ms).unwrap_or(true) {
                    let db_id = path
                        .file_stem()
                        .map(|s| s.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    best = Some((path, st, db_id));
                }
            }
        }
    }
    best
}

fn read_devin_acp_top(db_path: &Path) -> Option<(String, Option<(i64, String, String)>)> {
    let conn = open_ro_db_safe(db_path)?;
    let info_val: Option<String> = conn
        .query_row("SELECT value FROM meta WHERE key = 'info'", [], |r| r.get(0))
        .ok();
    let title = info_val
        .as_deref()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
        .and_then(|v| v.get("title").and_then(|x| x.as_str()).map(|s| s.to_string()))
        .unwrap_or_default();
    let top_msg = conn
        .query_row(
            "SELECT position, kind, payload FROM messages ORDER BY position DESC LIMIT 1",
            [],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)),
        )
        .ok();
    Some((title, top_msg))
}

fn read_devin_cli_latest(db_path: &Path) -> Option<(String, String, i64, String, i64)> {
    let conn = open_ro_db_safe(db_path)?;
    let (sid, title, main_chain_id): (String, String, i64) = conn
        .query_row(
            "SELECT id, coalesce(title, ''), coalesce(main_chain_id, 0) \
             FROM sessions WHERE hidden = 0 ORDER BY last_activity_at DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .ok()?;
    let chat_message: String = if main_chain_id > 0 {
        conn.query_row(
            "SELECT chat_message FROM message_nodes WHERE session_id = ?1 AND node_id = ?2",
            rusqlite::params![&sid, main_chain_id],
            |r| r.get(0),
        )
        .unwrap_or_default()
    } else {
        String::new()
    };
    let open_calls: i64 = conn
        .query_row(
            "SELECT count(*) FROM tool_call_state WHERE session_id = ?1 AND tool_call_update_json IS NULL",
            rusqlite::params![&sid],
            |r| r.get(0),
        )
        .unwrap_or(0);
    Some((sid, title, main_chain_id, chat_message, open_calls))
}

fn probe_devin_at(
    acp_dirs: &[PathBuf],
    cli_db: Option<&Path>,
    installed: bool,
    dc: &mut DevinCache,
    dismissed_at: u64,
    initialized: bool,
    now: u64,
) -> AiToolStatus {
    let mut out = AiToolStatus {
        id: "devin".into(),
        name: "Devin".into(),
        state: "idle".into(),
        detail: String::new(),
        updated_at: 0,
        installed,
        throughput: None,
    };

    let newest_acp = find_newest_devin_acp_db(acp_dirs);
    let cli_pair = cli_db.and_then(|p| {
        let wal = PathBuf::from(format!("{}-wal", p.display()));
        max_stamp(&[p.to_path_buf(), wal]).map(|st| (p, st))
    });

    if !initialized {
        let mut startup_acp_work: Option<(String, bool, String, u64)> = None;
        if let Some((acp_p, acp_st, db_id)) = &newest_acp {
            dc.acp_path = Some(acp_p.clone());
            dc.acp_stamp = *acp_st;
            if let Some((title, Some((pos, kind, payload)))) = read_devin_acp_top(acp_p) {
                dc.acp_seen_pos.insert(db_id.clone(), pos);
                match parse_devin_acp_message(&kind, &payload, &title) {
                    DevinAcpKind::Working { detail } if now.saturating_sub(acp_st.mtime_ms) <= WORKING_STALE_MS => {
                        startup_acp_work = Some((detail, false, String::new(), acp_st.mtime_ms));
                    }
                    DevinAcpKind::StreamingReply { snippet }
                        if now.saturating_sub(acp_st.mtime_ms) <= ACTIVE_WRITE_WINDOW_SECS * 1000 =>
                    {
                        let detail = if snippet.is_empty() {
                            "回复中…".into()
                        } else {
                            format!("回复中 · {snippet}")
                        };
                        startup_acp_work = Some((detail, true, snippet, acp_st.mtime_ms));
                    }
                    _ => {}
                }
            }
        }

        let mut startup_cli_work: Option<(String, u64)> = None;
        if let Some((cli_p, cli_st)) = &cli_pair {
            dc.cli_stamp = *cli_st;
            if let Some(conn) = open_ro_db_safe(cli_p) {
                if let Ok(mut stmt) = conn.prepare(
                    "SELECT id, coalesce(main_chain_id, 0) FROM sessions \
                     WHERE hidden = 0 ORDER BY last_activity_at DESC LIMIT 12",
                ) {
                    if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))) {
                        for (sid, cid) in rows.flatten() {
                            dc.cli_seen_nodes.insert(sid, cid);
                        }
                    }
                }
            }
            if now.saturating_sub(cli_st.mtime_ms) <= WORKING_STALE_MS {
                if let Some((_, title, _, chat_msg, open_calls)) = read_devin_cli_latest(cli_p) {
                    if let DevinCliKind::Working { detail } = parse_devin_cli_node(&chat_msg, &title, open_calls) {
                        startup_cli_work = Some((detail, cli_st.mtime_ms));
                    }
                }
            }
        }

        if let Some((detail, from_reply, reply_snip, ts)) = startup_acp_work {
            dc.was_working = true;
            dc.working_from_reply_stream = from_reply;
            dc.working_seen_ms = ts;
            dc.working_detail = detail;
            dc.reply_snippet = reply_snip;
        } else if let Some((detail, ts)) = startup_cli_work {
            dc.was_working = true;
            dc.working_from_reply_stream = false;
            dc.working_seen_ms = ts;
            dc.working_detail = detail;
            dc.reply_snippet.clear();
        }

        if dc.was_working {
            out.state = "working".into();
            out.detail = dc.working_detail.clone();
            out.updated_at = dc.working_seen_ms;
        }
        return out;
    }

    let acp_changed = newest_acp
        .as_ref()
        .map(|(p, st, _)| dc.acp_path.as_ref() != Some(p) || *st != dc.acp_stamp)
        .unwrap_or(false);
    let cli_changed = cli_pair
        .as_ref()
        .map(|(_, st)| *st != dc.cli_stamp)
        .unwrap_or(false);

    if !acp_changed && !cli_changed {
        if dc.was_working {
            let timeout = if dc.working_from_reply_stream {
                ACTIVE_WRITE_WINDOW_SECS * 1000
            } else {
                WORKING_STALE_MS
            };
            if now.saturating_sub(dc.working_seen_ms) <= timeout {
                out.state = "working".into();
                out.detail = if dc.working_detail.is_empty() {
                    "运行中…".into()
                } else {
                    dc.working_detail.clone()
                };
                out.updated_at = dc.working_seen_ms;
                return out;
            }
            let from_reply = dc.working_from_reply_stream;
            let reply_snip = std::mem::take(&mut dc.reply_snippet);
            dc.was_working = false;
            dc.working_from_reply_stream = false;
            dc.working_detail.clear();
            if from_reply {
                let detail = if reply_snip.is_empty() {
                    "已完成".into()
                } else {
                    format!("已完成 · {reply_snip}")
                };
                dc.attention = Some(CachedAttention {
                    detail,
                    at: now,
                    is_wait: false,
                });
            }
        }

        if let Some(attn) = &dc.attention {
            if attn.is_alive(now, dismissed_at) {
                out.state = "attention".into();
                out.detail = attn.detail.clone();
                out.updated_at = attn.at;
            } else {
                dc.attention = None;
            }
        }
        return out;
    }

    let mut cli_just_completed: Option<String> = None;
    let mut cli_working: Option<String> = None;
    let mut cli_mtime_ms = 0u64;
    if cli_changed {
        if let Some((cli_p, cli_st)) = &cli_pair {
            dc.cli_stamp = *cli_st;
            cli_mtime_ms = cli_st.mtime_ms;
            if let Some((sid, title, main_chain_id, chat_msg, open_calls)) = read_devin_cli_latest(cli_p) {
                let prev_node = dc.cli_seen_nodes.get(&sid).copied();
                dc.cli_seen_nodes.insert(sid, main_chain_id);
                match parse_devin_cli_node(&chat_msg, &title, open_calls) {
                    DevinCliKind::Completed { snippet } => {
                        let advanced = main_chain_id > 0
                            && prev_node.map(|p| main_chain_id > p).unwrap_or(true)
                            && (dc.was_working
                                || prev_node.is_some()
                                || now.saturating_sub(cli_st.mtime_ms) <= ACTIVE_WRITE_WINDOW_SECS * 1000);
                        if advanced {
                            cli_just_completed = Some(snippet);
                        }
                    }
                    DevinCliKind::Working { detail } => {
                        if now.saturating_sub(cli_st.mtime_ms) <= WORKING_STALE_MS {
                            cli_working = Some(detail);
                        }
                    }
                    DevinCliKind::Idle => {}
                }
            }
        }
    }

    let mut acp_waiting: Option<String> = None;
    let mut acp_working: Option<String> = None;
    let mut acp_streaming_reply: Option<String> = None;
    let mut acp_completed: Option<String> = None;
    let mut acp_mtime_ms = 0u64;
    if acp_changed {
        if let Some((acp_p, acp_st, db_id)) = &newest_acp {
            dc.acp_path = Some(acp_p.clone());
            dc.acp_stamp = *acp_st;
            acp_mtime_ms = acp_st.mtime_ms;
            if let Some((title, Some((pos, kind, payload)))) = read_devin_acp_top(acp_p) {
                let prev_pos = dc.acp_seen_pos.get(db_id).copied();
                dc.acp_seen_pos.insert(db_id.clone(), pos);
                match parse_devin_acp_message(&kind, &payload, &title) {
                    DevinAcpKind::Waiting { detail } => {
                        acp_waiting = Some(detail);
                    }
                    DevinAcpKind::Working { detail } => {
                        if now.saturating_sub(acp_st.mtime_ms) <= WORKING_STALE_MS {
                            acp_working = Some(detail);
                        }
                    }
                    DevinAcpKind::StreamingReply { snippet } => {
                        if cli_just_completed.is_some() {
                            // CLI 已经写入最终 assistant 节点，直接由 cli_just_completed 完成收敛
                        } else if now.saturating_sub(acp_st.mtime_ms) <= ACTIVE_WRITE_WINDOW_SECS * 1000 {
                            acp_streaming_reply = Some(snippet);
                        } else if dc.was_working || prev_pos.map(|p| pos > p).unwrap_or(false) {
                            acp_completed = Some(snippet);
                        }
                    }
                    DevinAcpKind::Completed { snippet } => {
                        if now.saturating_sub(acp_st.mtime_ms) <= ACTIVE_WRITE_WINDOW_SECS * 1000
                            && prev_pos.map(|p| pos >= p).unwrap_or(true)
                        {
                            let detail = if snippet.is_empty() {
                                "执行中…".into()
                            } else {
                                format!("执行中 · {snippet}")
                            };
                            acp_working = Some(detail);
                        }
                    }
                    DevinAcpKind::Idle => {}
                }
            }
        }
    }

    let strictly_newer_acp_work = acp_changed && acp_working.is_some() && acp_mtime_ms > cli_mtime_ms;

    if let Some(detail) = acp_waiting {
        dc.was_working = false;
        dc.working_from_reply_stream = false;
        dc.working_detail.clear();
        dc.reply_snippet.clear();
        dc.attention = Some(CachedAttention {
            detail,
            at: now,
            is_wait: true,
        });
    } else if let Some(snippet) = cli_just_completed.filter(|_| !strictly_newer_acp_work) {
        dc.was_working = false;
        dc.working_from_reply_stream = false;
        dc.working_detail.clear();
        dc.reply_snippet.clear();
        let detail = if snippet.is_empty() {
            "已完成".into()
        } else {
            format!("已完成 · {snippet}")
        };
        dc.attention = Some(CachedAttention {
            detail,
            at: now,
            is_wait: false,
        });
    } else if let Some(detail) = acp_working.or(cli_working) {
        dc.was_working = true;
        dc.working_from_reply_stream = false;
        dc.working_seen_ms = now;
        dc.attention = None;
        dc.working_detail = detail;
        dc.reply_snippet.clear();
    } else if let Some(snippet) = acp_streaming_reply {
        dc.was_working = true;
        dc.working_from_reply_stream = true;
        dc.working_seen_ms = now;
        dc.attention = None;
        dc.reply_snippet = snippet.clone();
        dc.working_detail = if snippet.is_empty() {
            "回复中…".into()
        } else {
            format!("回复中 · {snippet}")
        };
    } else if let Some(snippet) = acp_completed {
        dc.was_working = false;
        dc.working_from_reply_stream = false;
        dc.working_detail.clear();
        dc.reply_snippet.clear();
        let detail = if snippet.is_empty() {
            "已完成".into()
        } else {
            format!("已完成 · {snippet}")
        };
        dc.attention = Some(CachedAttention {
            detail,
            at: now,
            is_wait: false,
        });
    }

    if dc.was_working {
        out.state = "working".into();
        out.detail = if dc.working_detail.is_empty() {
            "运行中…".into()
        } else {
            dc.working_detail.clone()
        };
        out.updated_at = dc.working_seen_ms;
    } else if let Some(attn) = &dc.attention {
        if attn.is_alive(now, dismissed_at) {
            out.state = "attention".into();
            out.detail = attn.detail.clone();
            out.updated_at = attn.at;
        } else {
            dc.attention = None;
        }
    }

    out
}

fn probe_devin(home: &Path, cache: &mut MonitorCache, now: u64) -> AiToolStatus {
    let acp_dirs = devin_acp_dirs(home);
    let cli_db = devin_cli_db_path(home);
    let installed = devin_installed(home, &acp_dirs, cli_db.as_deref());
    let dismissed_at = *cache.dismissed.get("devin").unwrap_or(&0);
    probe_devin_at(
        &acp_dirs,
        cli_db.as_deref(),
        installed,
        &mut cache.devin,
        dismissed_at,
        cache.initialized,
        now,
    )
}

fn apply_custom_overrides(home: &Path, cache: &mut MonitorCache, list: &mut Vec<AiToolStatus>, now: u64) {
    let primary = home.join(".config").join("vibepaw").join("ai-status.json");
    let legacy = home.join(".config").join("keypet").join("ai-status.json");
    let (cfg, stamp) = match file_stamp(&primary) {
        Some(s) => (primary, s),
        None => match file_stamp(&legacy) {
            Some(s) => (legacy, s),
            None => return,
        },
    };
    if stamp != cache.custom_stamp {
        cache.custom_stamp = stamp;
        if let Ok(raw) = fs::read_to_string(&cfg) {
            if let Ok(entries) = serde_json::from_str::<Vec<CustomOverrideEntry>>(&raw) {
                cache.custom_entries = entries;
            }
        }
    }
    for entry in &cache.custom_entries {
        let ts = if entry.updated_at > 0 { entry.updated_at } else { stamp.mtime_ms };
        if entry.state == "attention"
            && (ts <= *cache.dismissed.get(&entry.id).unwrap_or(&0)
                || (ts > 0 && now.saturating_sub(ts) > ATTENTION_DONE_TTL_MS))
        {
            continue;
        }
        if entry.state == "working" && ts > 0 && now.saturating_sub(ts) > WORKING_STALE_MS {
            continue;
        }
        if let Some(target) = list.iter_mut().find(|s| s.id == entry.id) {
            target.installed = true;
            target.state = entry.state.clone();
            if !entry.detail.is_empty() {
                target.detail = clean_snippet(&entry.detail, 56);
            }
            target.updated_at = ts;
        } else if entry.state == "working" || entry.state == "attention" {
            list.push(AiToolStatus {
                id: entry.id.clone(),
                name: entry.name.clone().unwrap_or_else(|| entry.id.clone()),
                state: entry.state.clone(),
                detail: clean_snippet(&entry.detail, 56),
                updated_at: ts,
                installed: true,
                throughput: None,
            });
        }
    }
}

fn attach_live_throughput(home: &Path, list: &mut [AiToolStatus], now: u64) {
    for s in list.iter_mut() {
        if s.state != "working" && s.state != "attention" {
            s.throughput = None;
            continue;
        }
        if !matches!(s.id.as_str(), "antigravity" | "claude" | "codex") {
            s.throughput = None;
            continue;
        }
        if let Some(rate) = crate::token_stats::scan_tool_live_throughput_at(home, &s.id, now) {
            s.throughput = Some(rate);
        } else {
            s.throughput = Some(crate::token_stats::LiveTokenRate {
                supported: true,
                ..Default::default()
            });
        }
    }
}

pub fn scan_once(state: &AiMonitorState) -> Vec<AiToolStatus> {
    let now = now_ms();
    let Some(home) = home_dir() else {
        return default_statuses();
    };
    let Ok(mut cache) = state.cache.lock() else {
        return default_statuses();
    };

    let mut list = vec![
        probe_antigravity(&home, &mut cache, now),
        probe_workbuddy(&home, &mut cache, now),
        probe_claude_code(&home, &mut cache, now),
        probe_codex(&home, &mut cache, now),
        probe_trae(&home, &mut cache, now),
        probe_devin(&home, &mut cache, now),
        probe_deepseek_harness(&home, &mut cache, now),
        probe_doubao(&home, &mut cache, now),
        probe_doubao_work(&home, &mut cache, now),
    ];
    apply_custom_overrides(&home, &mut cache, &mut list, now);
    attach_live_throughput(&home, &mut list, now);

    for s in &list {
        cache.prev_state.insert(s.id.clone(), s.state.clone());
    }
    cache.initialized = true;
    list
}

pub fn spawn(app: AppHandle) {
    let state = app.state::<Arc<AiMonitorState>>().inner().clone();
    if let Ok(mut guard) = state.app.lock() {
        *guard = Some(app.clone());
    }

    std::thread::spawn(move || {
        loop {
            if !state.enabled.load(Ordering::Relaxed) {
                let (lock, cvar) = &state.wake;
                if let Ok(mut woken) = lock.lock() {
                    while !state.enabled.load(Ordering::Relaxed) && !*woken {
                        woken = match cvar.wait(woken) {
                            Ok(g) => g,
                            Err(p) => p.into_inner(),
                        };
                    }
                    *woken = false;
                }
                continue;
            }

            let next = scan_once(&state);
            let (changed, tray_changed) = {
                let mut cur = state.statuses.lock().unwrap();
                let any_diff = *cur != next;
                let tray_diff = cur.len() != next.len()
                    || cur.iter().zip(next.iter()).any(|(a, b)| {
                        a.id != b.id
                            || a.name != b.name
                            || a.state != b.state
                            || a.detail != b.detail
                            || a.installed != b.installed
                    });
                if any_diff {
                    *cur = next.clone();
                }
                (any_diff, tray_diff)
            };

            if tray_changed {
                crate::sync_ai_tray(&app, &next);
            }
            if changed {
                let _ = app.emit("ai-status", &next);
            }

            let any_working = next.iter().any(|s| s.state == "working");
            let wait_for = if any_working { POLL_INTERVAL } else { IDLE_POLL_INTERVAL };
            let (lock, cvar) = &state.wake;
            if let Ok(mut woken) = lock.lock() {
                if !*woken {
                    let res = cvar.wait_timeout(woken, wait_for);
                    if let Ok((mut g, _)) = res {
                        *g = false;
                    }
                } else {
                    *woken = false;
                }
            }
        }
    });
}

#[tauri::command]
pub fn get_ai_statuses(state: tauri::State<'_, Arc<AiMonitorState>>) -> Vec<AiToolStatus> {
    state.statuses.lock().map(|g| g.clone()).unwrap_or_else(|_| default_statuses())
}

#[tauri::command]
pub fn set_ai_monitor_enabled(
    app: AppHandle,
    state: tauri::State<'_, Arc<AiMonitorState>>,
    enabled: bool,
) {
    state.enabled.store(enabled, Ordering::Relaxed);
    if !enabled {
        let idle = default_statuses();
        if let Ok(mut cur) = state.statuses.lock() {
            *cur = idle.clone();
        }
        crate::sync_ai_tray(&app, &idle);
        let _ = app.emit("ai-status", &idle);
    } else {
        state.notify_worker();
    }
}

#[tauri::command]
pub fn dismiss_ai_tool(
    app: AppHandle,
    state: tauri::State<'_, Arc<AiMonitorState>>,
    id: String,
) {
    let now = now_ms();
    if let Ok(mut cache) = state.cache.lock() {
        cache.dismissed.insert(id.clone(), now);
        if id == "antigravity" {
            cache.agy_attention = None;
        } else if id == "workbuddy" {
            cache.wb_attention = None;
        } else if id == "claude" {
            cache.cc_attention_at = 0;
        } else if id == "codex" {
            cache.codex_attention_at = 0;
        } else if id == "trae" {
            cache.trae_attention_at = 0;
        } else if id == "devin" {
            cache.devin.attention = None;
        } else if id == "deepseek_harness" {
            cache.dsh.attention = None;
        } else if id == "doubao" {
            cache.doubao.attention = None;
        } else if id == "doubao_work" {
            cache.doubao_work.attention = None;
        }
    }
    let next = {
        let mut cur = state.statuses.lock().unwrap();
        for s in cur.iter_mut() {
            if s.id == id && s.state == "attention" {
                s.state = "idle".into();
                s.detail.clear();
            }
        }
        cur.clone()
    };
    if let Some(b) = app.try_state::<Arc<crate::bridge::BridgeState>>() {
        b.clear_custom_ai(&id);
    }
    crate::sync_ai_tray(&app, &next);
    let _ = app.emit("ai-status", &next);
}

#[tauri::command]
pub fn focus_ai_tool(
    app: AppHandle,
    state: tauri::State<'_, Arc<AiMonitorState>>,
    id: String,
) {
    dismiss_ai_tool(app, state, id.clone());

    #[cfg(target_os = "macos")]
    {
        let candidates: &[&str] = match id.as_str() {
            "antigravity" => &["Antigravity"],
            "workbuddy" => &["WorkBuddy"],
            "trae" => &["Trae CN", "Trae"],
            "devin" => &["Devin", "iTerm", "Warp", "Terminal"],
            "deepseek_harness" => &["DeepSeek Harness"],
            "codex" => &["Codex", "ChatGPT"],
            "claude" => &["Claude", "iTerm", "Warp", "Terminal"],
            "doubao" => &["Doubao", "豆包"],
            "doubao_work" => &["DoubaoWork", "豆包工作"],
            _ => &[],
        };
        for name in candidates {
            if let Ok(status) = std::process::Command::new("open").args(["-a", name]).status() {
                if status.success() {
                    break;
                }
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let titles: &[&str] = match id.as_str() {
            "antigravity" => &["Antigravity"],
            "workbuddy" => &["WorkBuddy"],
            "trae" => &["Trae CN", "Trae"],
            "devin" => &["Devin"],
            "deepseek_harness" => &["DeepSeek Harness"],
            "codex" => &["Codex", "ChatGPT"],
            "claude" => &["Claude"],
            "doubao" => &["豆包", "Doubao"],
            "doubao_work" => &["豆包工作", "DoubaoWork"],
            _ => &[],
        };
        if !titles.is_empty() {
            let quoted = titles
                .iter()
                .map(|t| format!("'{}'", t.replace('\'', "''")))
                .collect::<Vec<_>>()
                .join(",");
            let ps = format!(
                "$s = New-Object -ComObject WScript.Shell; foreach ($n in @({quoted})) {{ if ($s.AppActivate($n)) {{ break }} }}"
            );
            let _ = std::process::Command::new("powershell")
                .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        has_real_agent_infra_activity, parse_devin_acp_message, parse_devin_cli_node,
        parse_dsh_projcache, parse_saman_frontend_tail, probe_antigravity,
        probe_deepseek_harness_at, probe_devin_at, probe_workbuddy, scan_once, AiMonitorState,
        CachedAttention, DeepSeekHarnessCache, DevinAcpKind, DevinCache, DevinCliKind,
        MonitorCache, SamanFrontendSignals,
    };
    use rusqlite::Connection;
    use std::fs;

    #[test]
    fn parses_saman_frontend_badge_and_coding_toast() {
        let log = r#"
[66131:1391844:1119/083046.842935:INFO:FRONTEND(0)] [neotix] [office-api-logger] "[webview][unknown][flow-web][logifier-report]: {"version":1,"type":"event","level":"info","eventName":"app_icon_badge_total_changed","meta":{"additional_count":0,"doubao_unread_total":2,"include_social":false,"interaction_count":1,"social_unread_total":0,"total":2}}", source:  (0)
[66331:1395082:1119/083136.754535:INFO:FRONTEND(0)] [neotix] [office-api-logger] "[webview][unknown][flow-web][logifier-report]: {"version":1,"type":"event","level":"info","eventName":"gui_coding_status_toast_visibility_changed","meta":{"should_hide_toast":false,"source":"window_focused","task_id":"task-99","visible_preview_count":1,"window_focused":true}}", source:  (0)
"#;
        assert_eq!(
            parse_saman_frontend_tail(log),
            SamanFrontendSignals {
                has_badge: true,
                total: 2,
                interaction_count: 1,
                active_task: true,
            }
        );

        let cleared = r#"{"eventName":"app_icon_badge_total_changed","meta":{"doubao_unread_total":0,"interaction_count":0,"total":0}}
{"eventName":"gui_coding_status_toast_visibility_changed","meta":{"task_id":""}}"#;
        assert_eq!(
            parse_saman_frontend_tail(cleared),
            SamanFrontendSignals {
                has_badge: true,
                total: 0,
                interaction_count: 0,
                active_task: false,
            }
        );
    }

    #[test]
    fn filters_startup_agent_infra_invokes() {
        let startup_only = r#"
[2026-11-19T08:31:13.051+08:00](66349|1395353)[I][agent_infra_object.cpp:63] agent_infra invoke, method=local_runtime:is_supported, sdk_call_id=1
[2026-11-19T08:31:37.216+08:00](66349|1395353)[I][agent_infra_object.cpp:63] agent_infra invoke, method=local_runtime:env:ensure_prepared, sdk_call_id=2
"#;
        assert!(!has_real_agent_infra_activity(startup_only));

        let real_work = r#"
[2026-11-19T08:32:10.000+08:00](66349|1395353)[I][agent_infra_object.cpp:63] agent_infra invoke, method=local_runtime:command:execute, sdk_call_id=9
"#;
        assert!(has_real_agent_infra_activity(real_work));
    }

    #[test]
    fn parses_dsh_projcache_states() {
        let working = r#"{
            "version": 7,
            "record": {
                "rows": {
                    "title": { "val": "Refactor AI monitor" },
                    "turnBoundary": { "seq": 42, "val": { "openTurnStartSeq": 38, "lastTurn": 2, "lastStepBoundary": { "kind": "start", "seq": 39 } } },
                    "approvalState": { "val": { "turnOpen": true } },
                    "sessionStats": { "val": { "openStep": 39, "pendingCalls": { "call-1": { "name": "bash" } } } },
                    "userQuestions": { "val": { "questions": { "active": [] } } },
                    "turnOutline": { "val": { "turns": [{ "turn": 2, "prompt": "Add DeepSeek Harness", "response": "" }] } }
                }
            }
        }"#;
        let w = parse_dsh_projcache(working).expect("working projcache");
        assert!(w.is_working);
        assert!(w.has_pending_calls);
        assert!(!w.is_waiting);
        assert_eq!(w.last_prompt, "Add DeepSeek Harness");

        let waiting = r#"{
            "record": {
                "rows": {
                    "title": { "val": "Check deployment" },
                    "turnBoundary": { "seq": 45, "val": { "openTurnStartSeq": 38, "lastTurn": 2 } },
                    "userQuestions": { "val": { "questions": { "active": [{ "question": "Proceed with migration?" }] } } }
                }
            }
        }"#;
        let q = parse_dsh_projcache(waiting).expect("waiting projcache");
        assert!(q.is_waiting);
        assert!(!q.is_working);
        assert_eq!(q.wait_snippet, "Proceed with migration?");

        let done = r#"{
            "record": {
                "rows": {
                    "title": { "val": "Refactor AI monitor" },
                    "turnBoundary": { "seq": 50, "val": { "openTurnStartSeq": null, "lastStepBoundary": { "kind": "end", "seq": 49 }, "lastTurn": 3 } },
                    "approvalState": { "val": { "turnOpen": false } },
                    "sessionStats": { "val": { "openStep": null, "pendingCalls": {} } },
                    "turnOutline": { "val": { "turns": [{ "turn": 3, "prompt": "Verify", "response": "All tests passed." }] } }
                }
            }
        }"#;
        let d = parse_dsh_projcache(done).expect("done projcache");
        assert!(!d.is_working);
        assert!(!d.is_waiting);
        assert!(d.step_ended);
        assert_eq!(d.last_turn, 3);
        assert_eq!(d.turn_seq, 50);
        assert_eq!(d.last_response, "All tests passed.");
    }

    #[test]
    fn dsh_probe_lifecycle_and_no_false_alarm() {
        let uniq = format!(
            "vibepaw-dsh-test-{}-{}",
            std::process::id(),
            super::now_ms()
        );
        let root = std::env::temp_dir().join(uniq);
        let proj_dir = root.join("storages").join("session_projcache").join("sessions");
        let sess_dir = root.join("sessions").join("--ws--").join("session-123");
        fs::create_dir_all(&proj_dir).expect("create proj_dir");
        fs::create_dir_all(&sess_dir).expect("create sess_dir");
        let proj_file = proj_dir.join("session-123.json");
        let lock_file = sess_dir.join("session.lock");

        let done_t1 = r#"{"record":{"rows":{"title":{"val":"Task A"},"turnBoundary":{"seq":10,"val":{"openTurnStartSeq":null,"lastStepBoundary":{"kind":"end","seq":9},"lastTurn":1}},"sessionStats":{"val":{"openStep":null,"pendingCalls":{}}},"userQuestions":{"val":{"questions":{"active":[]}}},"turnOutline":{"val":{"turns":[{"turn":1,"prompt":"hi","response":"initial done"}]}}}}}"#;
        fs::write(&proj_file, done_t1).expect("write baseline");
        let mut dc = DeepSeekHarnessCache::default();
        let now = super::now_ms();

        // 1. 启动基线对历史已完成会话必须静默 idle
        let s0 = probe_deepseek_harness_at(&root, true, &mut dc, 0, false, now);
        assert_eq!(s0.state, "idle");

        // 2. 仅重保存同 turn/seq（哪怕附带触碰 session.lock）也不应误报已完成
        fs::write(&lock_file, b"").expect("touch lock");
        let done_same = format!("{done_t1}   ");
        fs::write(&proj_file, done_same).expect("rewrite same turn");
        let s1 = probe_deepseek_harness_at(&root, true, &mut dc, 0, true, now + 200);
        assert_eq!(s1.state, "idle");

        // 3. 开启新回合 -> working
        let working = r#"{"record":{"rows":{"title":{"val":"Task A"},"turnBoundary":{"seq":12,"val":{"openTurnStartSeq":11,"lastTurn":1}},"sessionStats":{"val":{"openStep":12,"pendingCalls":{}}},"userQuestions":{"val":{"questions":{"active":[]}}},"turnOutline":{"val":{"turns":[{"turn":1,"prompt":"Check code","response":""}]}}}}}"#;
        fs::write(&proj_file, working).expect("write working");
        let s2 = probe_deepseek_harness_at(&root, true, &mut dc, 0, true, now + 400);
        assert_eq!(s2.state, "working");
        assert!(s2.detail.contains("Check code"));

        // 4. 等待用户提问确认 -> attention (待确认)
        let waiting = r#"{"record":{"rows":{"title":{"val":"Task A"},"turnBoundary":{"seq":15,"val":{"openTurnStartSeq":11,"lastTurn":1}},"userQuestions":{"val":{"questions":{"active":[{"question":"Allow deploy?"}]}}}}}}"#;
        fs::write(&proj_file, waiting).expect("write waiting");
        let s3 = probe_deepseek_harness_at(&root, true, &mut dc, 0, true, now + 600);
        assert_eq!(s3.state, "attention");
        assert!(s3.detail.starts_with("待确认"));
        assert!(s3.detail.contains("Allow deploy?"));

        // 5. 回合完成 -> attention (已完成 · <response>)
        let done_t2 = r#"{"record":{"rows":{"title":{"val":"Task A"},"turnBoundary":{"seq":20,"val":{"openTurnStartSeq":null,"lastStepBoundary":{"kind":"end","seq":19},"lastTurn":2}},"sessionStats":{"val":{"openStep":null,"pendingCalls":{}}},"userQuestions":{"val":{"questions":{"active":[]}}},"turnOutline":{"val":{"turns":[{"turn":2,"prompt":"Check code","response":"Fixed bug cleanly"}]}}}}}"#;
        fs::write(&proj_file, done_t2).expect("write done");
        let s4 = probe_deepseek_harness_at(&root, true, &mut dc, 0, true, now + 800);
        assert_eq!(s4.state, "attention");
        assert!(s4.detail.starts_with("已完成"));
        assert!(s4.detail.contains("Fixed bug cleanly"));

        // 6. 关闭提醒 -> idle
        let s5 = probe_deepseek_harness_at(&root, true, &mut dc, now + 900, true, now + 1000);
        assert_eq!(s5.state, "idle");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn parses_devin_acp_and_cli_payloads() {
        let tc_work = r#"{"kind":"tool_call","content":{"toolCallId":"c1","title":"Editing src/app.js","status":"in_progress"}}"#;
        assert_eq!(
            parse_devin_acp_message("tool_call", tc_work, "Fix bug"),
            DevinAcpKind::Working {
                detail: "执行中 · Editing src/app.js".into()
            }
        );

        let tc_wait = r#"{"kind":"tool_call","content":{"toolCallId":"c2","title":"Run deploy.sh","status":"awaiting_approval"}}"#;
        assert_eq!(
            parse_devin_acp_message("tool_call", tc_wait, "Fix bug"),
            DevinAcpKind::Waiting {
                detail: "待确认 · Run deploy.sh".into()
            }
        );

        let thought = r#"{"kind":"agent_thought","content":[{"sessionUpdate":"agent_thought_chunk","content":{"type":"text","text":"**Checking logs** next"}}]}"#;
        assert_eq!(
            parse_devin_acp_message("agent_thought", thought, "Fix bug"),
            DevinAcpKind::Working {
                detail: "思考中 · Checking logs next".into()
            }
        );

        let reply = r#"{"kind":"agent_message","content":[{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"**Done** fixed the race condition."}}]}"#;
        assert_eq!(
            parse_devin_acp_message("agent_message", reply, "Fix bug"),
            DevinAcpKind::StreamingReply {
                snippet: "Done fixed the race condition.".into()
            }
        );

        let cli_done = r#"{"role":"assistant","content":"All unit tests are green.","tool_calls":[]}"#;
        assert_eq!(
            parse_devin_cli_node(cli_done, "Fix bug", 0),
            DevinCliKind::Completed {
                snippet: "All unit tests are green.".into()
            }
        );

        let cli_tc = r#"{"role":"assistant","content":"","tool_calls":[{"id":"1"}]}"#;
        assert_eq!(
            parse_devin_cli_node(cli_tc, "Fix bug", 1),
            DevinCliKind::Working {
                detail: "执行中 · Fix bug".into()
            }
        );
    }

    #[test]
    fn devin_probe_lifecycle_and_no_false_alarm() {
        let uniq = format!("vibepaw-devin-test-{}-{}", std::process::id(), super::now_ms());
        let root = std::env::temp_dir().join(uniq);
        let acp_dir = root.join("acp-messages");
        let cli_dir = root.join("cli");
        fs::create_dir_all(&acp_dir).expect("create acp_dir");
        fs::create_dir_all(&cli_dir).expect("create cli_dir");

        let acp_db = acp_dir.join("sess1.db");
        let cli_db = cli_dir.join("sessions.db");

        {
            let c = Connection::open(&acp_db).expect("open acp_db");
            c.execute_batch(
                "PRAGMA journal_mode=WAL;
                 CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                 CREATE TABLE messages (position INTEGER PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL);",
            )
            .expect("schema acp");
            c.execute(
                "INSERT INTO meta (key, value) VALUES ('info', '{\"title\":\"Build Devin probe\"}')",
                [],
            )
            .expect("insert info");
            c.execute(
                "INSERT INTO messages (position, kind, payload) VALUES (1, 'agent_message', '{\"kind\":\"agent_message\",\"content\":[{\"content\":{\"type\":\"text\",\"text\":\"Old reply\"}}]}')",
                [],
            )
            .expect("insert msg");
        }
        {
            let c = Connection::open(&cli_db).expect("open cli_db");
            c.execute_batch(
                "CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, main_chain_id INTEGER, last_activity_at INTEGER, hidden INTEGER NOT NULL DEFAULT 0);
                 CREATE TABLE message_nodes (session_id TEXT NOT NULL, node_id INTEGER NOT NULL, chat_message TEXT NOT NULL);
                 CREATE TABLE tool_call_state (session_id TEXT NOT NULL, tool_call_id TEXT NOT NULL, tool_call_update_json TEXT);",
            )
            .expect("schema cli");
            c.execute(
                "INSERT INTO sessions (id, title, main_chain_id, last_activity_at, hidden) VALUES ('s1', 'Build Devin probe', 5, 1000, 0)",
                [],
            )
            .expect("insert session");
            c.execute(
                "INSERT INTO message_nodes (session_id, node_id, chat_message) VALUES ('s1', 5, '{\"role\":\"assistant\",\"content\":\"Old CLI done\"}')",
                [],
            )
            .expect("insert node");
        }

        // 设置过去时间戳，验证启动基线绝不误报
        let now = super::now_ms();
        let mut dc = DevinCache::default();
        // 先跑一次把 ACP 初始状态（pos=1 旧消息，假设超过 ACTIVE_WRITE_WINDOW_SECS）验证：这里把 acp_db 当作已有完成态，
        // 因为刚创建 mtime≈now，先把 pos=1 是 agent_message 改为 tool_call completed 或用稍后 now+10000 模拟启动基线：
        let t0 = now + 15_000;
        let s0 = probe_devin_at(&[acp_dir.clone()], Some(&cli_db), true, &mut dc, 0, false, t0);
        assert_eq!(s0.state, "idle");

        // 2. ACP 出现运行中的 tool_call -> working
        {
            let c = Connection::open(&acp_db).expect("reopen acp");
            c.execute(
                "INSERT INTO messages (position, kind, payload) VALUES (2, 'tool_call', '{\"kind\":\"tool_call\",\"content\":{\"title\":\"Running cargo test\",\"status\":\"in_progress\"}}   ')",
                [],
            )
            .expect("insert working tc");
        }
        dc.acp_stamp = Default::default();
        let s1 = probe_devin_at(&[acp_dir.clone()], Some(&cli_db), true, &mut dc, 0, true, t0 + 200);
        assert_eq!(s1.state, "working");
        assert!(s1.detail.contains("Running cargo test"));

        // 3. tool_call 需要人工审批 -> attention (待确认)
        {
            let c = Connection::open(&acp_db).expect("reopen acp");
            c.execute(
                "INSERT INTO messages (position, kind, payload) VALUES (3, 'tool_call', '{\"kind\":\"tool_call\",\"content\":{\"title\":\"Push tag?\",\"status\":\"awaiting_approval\"}}     ')",
                [],
            )
            .expect("insert wait tc");
        }
        dc.acp_stamp = Default::default();
        let s2 = probe_devin_at(&[acp_dir.clone()], Some(&cli_db), true, &mut dc, 0, true, t0 + 400);
        assert_eq!(s2.state, "attention");
        assert!(s2.detail.starts_with("待确认"));
        assert!(s2.detail.contains("Push tag?"));

        // 4. 流式 agent_message + CLI 落地最终 assistant 节点 -> 立即收敛为 attention (已完成)
        {
            let c = Connection::open(&acp_db).expect("reopen acp");
            c.execute(
                "INSERT INTO messages (position, kind, payload) VALUES (4, 'agent_message', '{\"kind\":\"agent_message\",\"content\":[{\"content\":{\"type\":\"text\",\"text\":\"Devin probe ready!\"}}]}        ')",
                [],
            )
            .expect("insert agent reply");
        }
        {
            let c = Connection::open(&cli_db).expect("reopen cli");
            c.execute(
                "INSERT INTO message_nodes (session_id, node_id, chat_message) VALUES ('s1', 6, '{\"role\":\"assistant\",\"content\":\"Devin probe ready!\"}')",
                [],
            )
            .expect("insert node 6");
            c.execute(
                "UPDATE sessions SET main_chain_id = 6, last_activity_at = 2000 WHERE id = 's1'",
                [],
            )
            .expect("update session");
        }
        dc.acp_stamp = Default::default();
        dc.cli_stamp = Default::default();
        let s3 = probe_devin_at(&[acp_dir.clone()], Some(&cli_db), true, &mut dc, 0, true, t0 + 600);
        assert_eq!(s3.state, "attention");
        assert!(s3.detail.starts_with("已完成"));
        assert!(s3.detail.contains("Devin probe ready!"));

        // 5. 关闭提醒 -> idle
        let s4 = probe_devin_at(&[acp_dir.clone()], Some(&cli_db), true, &mut dc, t0 + 700, true, t0 + 800);
        assert_eq!(s4.state, "idle");

        // 6. 纯云端 ACP（无 CLI DB）流式回复 7s 静默自动收敛为 已完成
        let mut dc_cloud = DevinCache::default();
        let _ = probe_devin_at(&[acp_dir.clone()], None, true, &mut dc_cloud, 0, false, t0 + 16_000);
        let _acp_wal_guard = {
            let c = Connection::open(&acp_db).expect("reopen acp cloud");
            c.execute(
                "INSERT INTO messages (position, kind, payload) VALUES (5, 'agent_message', '{\"kind\":\"agent_message\",\"content\":[{\"content\":{\"type\":\"text\",\"text\":\"Cloud reply chunk\"}}]}')",
                [],
            )
            .expect("insert cloud chunk");
            c
        };
        dc_cloud.acp_stamp = Default::default();
        let sc_live = super::now_ms();
        let sc0 = probe_devin_at(&[acp_dir.clone()], None, true, &mut dc_cloud, 0, true, sc_live + 200);
        assert_eq!(sc0.state, "working");
        assert!(sc0.detail.contains("Cloud reply chunk"));
        let sc1 = probe_devin_at(&[acp_dir], None, true, &mut dc_cloud, 0, true, sc_live + 8_500);
        assert_eq!(sc1.state, "attention");
        assert!(sc1.detail.starts_with("已完成"));
        assert!(sc1.detail.contains("Cloud reply chunk"));
        drop(_acp_wal_guard);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn scan_once_includes_doubao_and_doubao_work() {
        let state = AiMonitorState::new();
        let list = scan_once(&state);
        let doubao = list.iter().find(|s| s.id == "doubao" && s.name == "豆包").expect("doubao");
        let work = list
            .iter()
            .find(|s| s.id == "doubao_work" && s.name == "豆包工作")
            .expect("doubao_work");
        let devin = list.iter().find(|s| s.id == "devin" && s.name == "Devin").expect("devin");
        let dsh = list
            .iter()
            .find(|s| s.id == "deepseek_harness" && s.name == "DeepSeek Harness")
            .expect("deepseek_harness");
        // 首轮基线扫描绝不误报 attention
        assert_eq!(doubao.state, "idle");
        assert_eq!(work.state, "idle");
        assert_ne!(devin.state, "attention");
        assert_eq!(dsh.state, "idle");
    }

    #[test]
    fn probe_antigravity_and_workbuddy_preserve_cached_state_on_transient_lock() {
        let root = std::env::temp_dir().join(format!("vibepaw_db_lock_test_{}", super::now_ms()));
        let agy_dir = root.join(".gemini").join("antigravity");
        let wb_dir = root.join(".workbuddy");
        fs::create_dir_all(&agy_dir).expect("mkdir agy");
        fs::create_dir_all(&wb_dir).expect("mkdir wb");

        let agy_db = agy_dir.join("conversation_summaries.db");
        let wb_db = wb_dir.join("workbuddy.db");

        {
            let c = Connection::open(&agy_db).expect("create agy db");
            c.execute_batch(
                "CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, preview TEXT, status TEXT, not_fully_idle INTEGER, last_modified_time INTEGER);
                 INSERT INTO conversation_summaries VALUES ('c1', 'Refactor task', 'Working on it', 'RUNNING', 1, 100);",
            )
            .expect("seed agy db");
        }
        {
            let c = Connection::open(&wb_db).expect("create wb db");
            c.execute_batch(
                "CREATE TABLE sessions (id TEXT, custom_title TEXT, title TEXT, status TEXT, unread INTEGER, updated_at INTEGER, deleted_at INTEGER);
                 INSERT INTO sessions VALUES ('w1', '', 'Stream session', 'streaming', 0, 100, NULL);",
            )
            .expect("seed wb db");
        }

        let now = 1_000_000u64;
        let mut cache = MonitorCache::default();

        // 首轮扫描命中 RUNNING / streaming -> working
        let a0 = probe_antigravity(&root, &mut cache, now);
        let w0 = probe_workbuddy(&root, &mut cache, now);
        assert_eq!(a0.state, "working");
        assert_eq!(w0.state, "working");
        cache.prev_state.insert(a0.id.clone(), a0.state.clone());
        cache.prev_state.insert(w0.id.clone(), w0.state.clone());
        cache.initialized = true;

        // 模拟并发写入期间 SQLite 独占锁导致只读查询失败，同时清空 stamp 强迫进入重新查询分支
        let agy_lock = Connection::open(&agy_db).expect("open agy lock");
        agy_lock.execute_batch("BEGIN EXCLUSIVE;").expect("lock agy");
        let wb_lock = Connection::open(&wb_db).expect("open wb lock");
        wb_lock.execute_batch("BEGIN EXCLUSIVE;").expect("lock wb");
        cache.agy_stamp = Default::default();
        cache.wb_stamp = Default::default();

        let a1 = probe_antigravity(&root, &mut cache, now + 2_500);
        let w1 = probe_workbuddy(&root, &mut cache, now + 2_500);
        assert_eq!(a1.state, "working");
        assert!(a1.detail.contains("Working on it"));
        assert_eq!(w1.state, "working");
        assert!(w1.detail.contains("Stream session"));

        // 也验证 attention 缓存态在短暂锁表时不会被洗成 idle
        agy_lock.execute_batch("ROLLBACK;").expect("unlock agy");
        wb_lock.execute_batch("ROLLBACK;").expect("unlock wb");
        drop(agy_lock);
        drop(wb_lock);
        cache.prev_state.insert("antigravity".into(), "attention".into());
        cache.prev_state.insert("workbuddy".into(), "attention".into());
        cache.agy_attention = Some(CachedAttention {
            detail: "已完成 · Done A".into(),
            at: now + 3_000,
            is_wait: false,
        });
        cache.wb_attention = Some(CachedAttention {
            detail: "待确认 · Confirm W".into(),
            at: now + 3_000,
            is_wait: true,
        });
        // 写入损坏占位触发 prepare/open 失败
        fs::write(&agy_db, b"not a sqlite db").expect("corrupt agy db");
        fs::write(&wb_db, b"not a sqlite db").expect("corrupt wb db");
        cache.agy_stamp = Default::default();
        cache.wb_stamp = Default::default();

        let a2 = probe_antigravity(&root, &mut cache, now + 5_000);
        let w2 = probe_workbuddy(&root, &mut cache, now + 5_000);
        assert_eq!(a2.state, "attention");
        assert_eq!(a2.detail, "已完成 · Done A");
        assert_eq!(w2.state, "attention");
        assert_eq!(w2.detail, "待确认 · Confirm W");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn attach_live_throughput_populates_active_tools_and_skips_idle() {
        let root = std::env::temp_dir().join(format!(
            "vibepaw_ai_rate_attach_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let cc_log = root.join(".claude/projects/demo/session.jsonl");
        fs::create_dir_all(cc_log.parent().unwrap()).unwrap();
        fs::write(
            &cc_log,
            concat!(
                "{\"type\":\"assistant\",\"requestId\":\"r1\",\"timestamp\":\"2026-11-28T03:00:50Z\",\"message\":{\"usage\":{\"input_tokens\":800,\"cache_read_input_tokens\":4000,\"output_tokens\":20}}}\n",
                "{\"type\":\"assistant\",\"requestId\":\"r1\",\"timestamp\":\"2026-11-28T03:00:54Z\",\"message\":{\"usage\":{\"input_tokens\":800,\"cache_read_input_tokens\":4000,\"output_tokens\":160}}}\n"
            ),
        )
        .unwrap();
        let now = crate::token_stats::parse_iso8601_ms("2026-11-28T03:01:00Z").unwrap();

        let mut idle_list = super::default_statuses();
        super::attach_live_throughput(&root, &mut idle_list, now);
        assert!(idle_list.iter().all(|s| s.throughput.is_none()));

        let mut active_list = super::default_statuses();
        let claude = active_list.iter_mut().find(|s| s.id == "claude").unwrap();
        claude.state = "working".into();
        claude.detail = "执行中…".into();
        let codex = active_list.iter_mut().find(|s| s.id == "codex").unwrap();
        codex.state = "working".into();
        codex.detail = "运行中…".into();
        let doubao = active_list.iter_mut().find(|s| s.id == "doubao").unwrap();
        doubao.state = "working".into();

        super::attach_live_throughput(&root, &mut active_list, now);
        let _ = fs::remove_dir_all(&root);

        let claude_rate = active_list
            .iter()
            .find(|s| s.id == "claude")
            .unwrap()
            .throughput
            .as_ref()
            .expect("claude should have measured rate");
        assert!(claude_rate.supported);
        assert!((claude_rate.output_tps - 40.0).abs() < 0.2);

        let codex_rate = active_list
            .iter()
            .find(|s| s.id == "codex")
            .unwrap()
            .throughput
            .as_ref()
            .expect("codex should report supported warmup state");
        assert!(codex_rate.supported);
        assert_eq!(codex_rate.output_tps, 0.0);

        // 不提供本地 Token 日志的工具保持 None
        assert!(active_list
            .iter()
            .find(|s| s.id == "doubao")
            .unwrap()
            .throughput
            .is_none());
    }
}
