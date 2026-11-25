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
