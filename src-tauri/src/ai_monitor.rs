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
const ACTIVE_WRITE_WINDOW_SECS: u64 = 7;
const ATTENTION_DONE_TTL_MS: u64 = 35_000;
const ATTENTION_WAIT_TTL_MS: u64 = 90_000;
const WORKING_STALE_MS: u64 = 90_000;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct AiToolStatus {
    pub id: String,
    pub name: String,
    pub state: String, // "idle" | "working" | "attention"
    pub detail: String,
    pub updated_at: u64,
    pub installed: bool,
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

fn default_statuses() -> Vec<AiToolStatus> {
    vec![
        AiToolStatus {
            id: "antigravity".into(),
            name: "Antigravity".into(),
            state: "idle".into(),
            detail: String::new(),
            updated_at: 0,
            installed: false,
        },
        AiToolStatus {
            id: "workbuddy".into(),
            name: "WorkBuddy".into(),
            state: "idle".into(),
            detail: String::new(),
            updated_at: 0,
            installed: false,
        },
        AiToolStatus {
            id: "claude".into(),
            name: "Claude Code".into(),
            state: "idle".into(),
            detail: String::new(),
            updated_at: 0,
            installed: false,
        },
        AiToolStatus {
            id: "codex".into(),
            name: "Codex".into(),
            state: "idle".into(),
            detail: String::new(),
            updated_at: 0,
            installed: false,
        },
        AiToolStatus {
            id: "trae".into(),
            name: "Trae".into(),
            state: "idle".into(),
            detail: String::new(),
            updated_at: 0,
            installed: false,
        },
        AiToolStatus {
            id: "doubao".into(),
            name: "豆包".into(),
            state: "idle".into(),
            detail: String::new(),
            updated_at: 0,
            installed: false,
        },
        AiToolStatus {
            id: "doubao_work".into(),
            name: "豆包工作".into(),
            state: "idle".into(),
            detail: String::new(),
            updated_at: 0,
            installed: false,
        },
    ]
}

fn probe_antigravity(home: &Path, cache: &mut MonitorCache, now: u64) -> AiToolStatus {
    let base = home.join(".gemini").join("antigravity");
    let db = base.join("conversation_summaries.db");
    let wal = base.join("conversation_summaries.db-wal");
    let installed = base.exists();
    let mut out = AiToolStatus {
        id: "antigravity".into(),
        name: "Antigravity".into(),
        state: "idle".into(),
        detail: String::new(),
        updated_at: 0,
        installed,
    };
    if !db.exists() {
        return out;
    }

    let dismissed_at = *cache.dismissed.get("antigravity").unwrap_or(&0);
    let stamp = max_stamp(&[db.clone(), wal]).unwrap_or_default();
    if stamp == cache.agy_stamp && cache.initialized {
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
        return out;
    }

    let Some(conn) = open_ro_db(&db) else {
        return out;
    };
    let mut stmt = match conn.prepare(
        "SELECT conversation_id, title, preview, status, not_fully_idle \
         FROM conversation_summaries \
         ORDER BY last_modified_time DESC LIMIT 6",
    ) {
        Ok(s) => s,
        Err(_) => return out,
    };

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

fn probe_workbuddy(home: &Path, cache: &mut MonitorCache, now: u64) -> AiToolStatus {
    let base = home.join(".workbuddy");
    let db = base.join("workbuddy.db");
    let wal = base.join("workbuddy.db-wal");
    let installed = base.exists();
    let mut out = AiToolStatus {
        id: "workbuddy".into(),
        name: "WorkBuddy".into(),
        state: "idle".into(),
        detail: String::new(),
        updated_at: 0,
        installed,
    };
    if !db.exists() {
        return out;
    }

    let dismissed_at = *cache.dismissed.get("workbuddy").unwrap_or(&0);
    let stamp = max_stamp(&[db.clone(), wal]).unwrap_or_default();
    if stamp == cache.wb_stamp && cache.initialized {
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
        return out;
    }

    let Some(conn) = open_ro_db(&db) else {
        return out;
    };
    let mut stmt = match conn.prepare(
        "SELECT id, coalesce(nullif(custom_title,''), title, ''), status, coalesce(unread, 0), updated_at \
         FROM sessions WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 8",
    ) {
        Ok(s) => s,
        Err(_) => return out,
    };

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
        probe_doubao(&home, &mut cache, now),
        probe_doubao_work(&home, &mut cache, now),
    ];
    apply_custom_overrides(&home, &mut cache, &mut list, now);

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
            let changed = {
                let mut cur = state.statuses.lock().unwrap();
                if *cur != next {
                    *cur = next.clone();
                    true
                } else {
                    false
                }
            };

            if changed {
                crate::sync_ai_tray(&app, &next);
                let _ = app.emit("ai-status", &next);
            }

            let (lock, cvar) = &state.wake;
            if let Ok(mut woken) = lock.lock() {
                if !*woken {
                    let res = cvar.wait_timeout(woken, POLL_INTERVAL);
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
        let exe = match id.as_str() {
            "antigravity" => "Antigravity",
            "workbuddy" => "WorkBuddy",
            "trae" => "Trae",
            "codex" => "ChatGPT",
            "claude" => "Claude",
            "doubao" => "Doubao",
            "doubao_work" => "DoubaoWork",
            _ => "",
        };
        if !exe.is_empty() {
            let ps = format!(
                "(New-Object -ComObject WScript.Shell).AppActivate('{exe}')"
            );
            let _ = std::process::Command::new("powershell")
                .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps])
                .spawn();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        has_real_agent_infra_activity, parse_saman_frontend_tail, scan_once, AiMonitorState,
        SamanFrontendSignals,
    };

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
    fn scan_once_includes_doubao_and_doubao_work() {
        let state = AiMonitorState::new();
        let list = scan_once(&state);
        let doubao = list.iter().find(|s| s.id == "doubao" && s.name == "豆包").expect("doubao");
        let work = list
            .iter()
            .find(|s| s.id == "doubao_work" && s.name == "豆包工作")
            .expect("doubao_work");
        // 首轮基线扫描绝不误报
        assert_eq!(doubao.state, "idle");
        assert_eq!(work.state, "idle");
    }
}
