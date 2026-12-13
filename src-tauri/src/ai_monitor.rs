// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 轻量本地 AI 对话进度监控（单线程 2.5s 轮询 + mtime 缓存 + 启动基线去噪）。
//!
//! 默认仅读取本地数据库/日志元数据与末尾切片；对 Orca 仅在检测到本机安装且近期活跃时，
//! 按节流与硬超时通过公开只读 CLI 获取工作区/待拍板状态，非 Orca 用户零子进程、零开销。

use crate::bridge::BridgeState;
use crate::safe_fs::{DirNames, ReadDirHandle};
use crate::token_stats::{
    CliRateSnapshot, GrokTurn, GrokUsageCache, IncrementalLog, LiveTokenCache, LiveTokenRate,
    PlannerTarget, RateState,
};
use rusqlite::{ffi, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::cell::{Cell, RefCell, UnsafeCell};
use std::collections::{HashMap, HashSet};
use std::ffi::{c_char, c_void, CStr, OsStr, OsString};
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
#[cfg(unix)]
use std::os::unix::fs::FileExt;
#[cfg(windows)]
use std::os::windows::fs::FileExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::ptr;
use std::rc::Rc;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

const POLL_INTERVAL: Duration = Duration::from_millis(2500);
const IDLE_POLL_INTERVAL: Duration = Duration::from_millis(5000);
const ACTIVE_WRITE_WINDOW_SECS: u64 = 7;
const ATTENTION_DONE_TTL_MS: u64 = 35_000;
const ATTENTION_WAIT_TTL_MS: u64 = 90_000;
const WORKING_STALE_MS: u64 = 90_000;
const MONITOR_TAIL_BYTES: u64 = 24 * 1024;
const CURSOR_MAX_DIR_ENTRIES_PER_SCAN: usize = 4096;
const CURSOR_MAX_TRANSCRIPTS_PER_SCAN: usize = 64;
const CURSOR_MAX_TOTAL_BYTES_PER_SCAN: u64 = 12 * 1024 * 1024;
const CURSOR_MAX_DB_BYTES_PER_SCAN: u64 = 8 * 1024 * 1024;
const CURSOR_MAX_COMPOSERS_PER_DB: usize = 64;
const CURSOR_MAX_STATUS_ROWS_PER_DB: usize = 12;
const MAX_CURSOR_JSON_BYTES: i64 = 524_288;
// SQLite also applies this limit to whole records, including the key and headers.
const CURSOR_SQLITE_LENGTH_LIMIT: i32 = MAX_CURSOR_JSON_BYTES as i32 + 1024;
const GROK_MAX_DIR_ENTRIES_PER_SCAN: usize = 4096;
const GROK_MAX_FILES_PER_SCAN: usize = 64;
const GROK_MAX_TOTAL_BYTES_PER_SCAN: u64 = 768 * 1024;
const GROK_MAX_PENDING_PER_SESSION: usize = 32;
const CURSOR_PROCESS_POLL_MS: u64 = 10_000;
const ORCA_POLL_MIN_INTERVAL_MS: u64 = 2_800;
const ORCA_IDLE_POLL_INTERVAL_MS: u64 = 10_000;
const ORCA_ERROR_BACKOFF_MS: u64 = 15_000;
const ORCA_BOT_ITEMS_POLL_INTERVAL_MS: u64 = 12_000;
const ORCA_ACTIVITY_WINDOW_MS: u64 = 10 * 60_000;
const ORCA_CLI_TIMEOUT_MS: u64 = 2_500;
const ORCA_MAX_CLI_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct AiToolStatus {
    pub id: String,
    pub name: String,
    pub state: String, // "idle" | "working" | "attention"
    pub detail: String,
    pub updated_at: u64,
    pub installed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub throughput: Option<LiveTokenRate>,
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
    agy_rate_conv: Option<String>,
    agy_phase_started_at: Option<u64>,
    agy_skip_orca: Option<bool>,
    // WorkBuddy
    wb_stamp: FileStamp,
    wb_running_ids: HashMap<String, String>,
    wb_unread_counts: HashMap<String, i64>,
    wb_working_seen_ms: u64,
    wb_attention: Option<CachedAttention>,
    rates: LiveTokenCache,
    cli_baseline_at: Option<u64>,
    // Codex / ChatGPT desktop unread signal (independent of the session log)
    codex_unread_at: u64,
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
    // Orca (multi-agent IDE)
    orca: OrcaCache,
    cursor: CursorCache,
    grok: GrokCliCache,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct OrcaSessionBrief {
    workspace: String,
    summary: String,
    updated_at: u64,
    rate_target: Option<OrcaRateTarget>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct OrcaRateTarget {
    session: String,
    started_at: Option<u64>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct OrcaNeedsYouItem {
    key: String,
    title: String,
    updated_at: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct OrcaPsSnapshot {
    working: Vec<(String, OrcaSessionBrief)>,
    waiting: Vec<(String, OrcaSessionBrief)>,
    unread_done: Vec<(String, OrcaSessionBrief)>,
    needs_you_items: Vec<OrcaNeedsYouItem>,
    active_bots: Vec<String>,
}

#[derive(Default)]
struct OrcaCache {
    last_cli_poll_ms: u64,
    last_cli_ok: bool,
    last_dir_stamp: FileStamp,
    last_bot_items_poll_ms: u64,
    cached_bot_needs_you: Vec<OrcaNeedsYouItem>,
    working_sessions: HashMap<String, OrcaSessionBrief>,
    seen_unread: HashMap<String, u64>,
    last_wait_sig: String,
    dismissed_wait_sig: String,
    working_seen_ms: u64,
    working_detail: String,
    working_rate: Option<OrcaRateTarget>,
    attention_rate: Option<OrcaRateTarget>,
    attention: Option<CachedAttention>,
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

struct Monitor {
    generation: u64,
    enabled: bool,
    disabled_tools: HashSet<String>,
    statuses: Vec<AiToolStatus>,
    dismissals: HashMap<String, u64>,
    reset_cache: bool,
}

pub struct AiMonitorState {
    monitor: Mutex<Monitor>,
    wake: Condvar,
}

enum Change {
    Preferences(bool, Option<Vec<String>>),
    Scan(u64, Vec<AiToolStatus>),
    Dismiss(String),
}

struct ScanRequest {
    generation: u64,
    disabled: HashSet<String>,
    reset: bool,
    dismissals: HashMap<String, u64>,
}

impl AiMonitorState {
    pub fn new() -> Self {
        Self {
            monitor: Mutex::new(Monitor {
                generation: 0,
                enabled: false,
                disabled_tools: HashSet::new(),
                statuses: default_statuses(),
                dismissals: HashMap::new(),
                reset_cache: false,
            }),
            wake: Condvar::new(),
        }
    }

    fn wait_for_scan(&self) -> ScanRequest {
        let guard = self.monitor.lock().unwrap();
        // No deadline: only an explicit enabled preference can admit a probe.
        let mut m = self.wake.wait_while(guard, |m| !m.enabled).unwrap();
        ScanRequest {
            generation: m.generation,
            disabled: m.disabled_tools.clone(),
            reset: std::mem::take(&mut m.reset_cache),
            dismissals: std::mem::take(&mut m.dismissals),
        }
    }

    // All three mutations run on the main queue. Never hold the state lock
    // across bridge notifications, native menu calls or event delivery.
    fn commit(&self, change: Change, publish: impl FnOnce(u64, &[AiToolStatus], bool)) {
        let (generation, snapshot, refresh_tray) = {
            let mut refresh_tray = true;
            let mut m = self.monitor.lock().unwrap();
            match change {
                Change::Preferences(enabled, disabled) => {
                    let disabled = disabled
                        .map(|ids| ids.into_iter().filter(|id| !id.trim().is_empty()).collect())
                        .unwrap_or_else(|| m.disabled_tools.clone());
                    if m.enabled == enabled && m.disabled_tools == disabled {
                        return;
                    }
                    let was_enabled = m.enabled;
                    m.enabled = enabled;
                    m.generation += 1;
                    m.reset_cache = true;
                    if !enabled {
                        m.statuses = default_statuses();
                    } else {
                        for s in &mut m.statuses {
                            if disabled.contains(&s.id) {
                                s.state = "idle".into();
                                s.detail.clear();
                                s.throughput = None;
                            }
                        }
                    }
                    m.disabled_tools = disabled;
                    self.wake.notify_all();
                    if !was_enabled && !enabled {
                        return;
                    }
                }
                Change::Scan(generation, next) => {
                    if !m.enabled || m.generation != generation || m.statuses == next {
                        return;
                    }
                    // Token rate and timestamps change more often than menu text.
                    refresh_tray = m.statuses.len() != next.len()
                        || m.statuses.iter().zip(&next).any(|(a, b)| {
                            a.id != b.id
                                || a.name != b.name
                                || a.state != b.state
                                || a.detail != b.detail
                                || a.installed != b.installed
                        });
                    m.statuses = next;
                }
                Change::Dismiss(id) => {
                    if !m.enabled {
                        return;
                    }
                    m.dismissals.insert(id.clone(), now_ms());
                    // Invalidate even a scan queued before the click. Keep its
                    // probe cache so the next pass can dismiss the exact alert.
                    m.generation += 1;
                    for s in &mut m.statuses {
                        if s.id == id && s.state == "attention" {
                            s.state = "idle".into();
                            s.detail.clear();
                            s.throughput = None;
                        }
                    }
                    self.wake.notify_all();
                }
            }
            (m.generation, m.statuses.clone(), refresh_tray)
        };
        publish(generation, &snapshot, refresh_tray);
    }

    fn dismiss_tool(
        &self,
        id: String,
        bridge: Option<&BridgeState>,
        notify_ui: impl FnOnce(&[AiToolStatus], bool),
    ) {
        self.commit(Change::Dismiss(id.clone()), |generation, statuses, refresh_tray| {
            if let Some(bridge) = bridge {
                bridge.clear_custom_ai(&id);
                bridge.update_ai_statuses(generation, statuses);
            }
            notify_ui(statuses, refresh_tray);
        });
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

pub(crate) fn clean_snippet(raw: &str, max_chars: usize) -> String {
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

fn sqlite_file_uri(p: &Path, query: &str) -> String {
    let raw = p.to_string_lossy();
    let mut uri = String::from("file:");
    // On Windows, pass the original drive/UNC/verbatim prefix to SQLite after decoding.
    if !cfg!(windows) {
        uri.push_str("//");
        if !raw.starts_with('/') {
            uri.push('/');
        }
    }
    for &b in raw.as_bytes() {
        let safe = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b':')
            || (!cfg!(windows) && b == b'/');
        if safe {
            uri.push(b as char);
        } else {
            uri.push_str(&format!("%{b:02X}"));
        }
    }
    uri.push_str(query);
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
    let uri = sqlite_file_uri(p, "?mode=ro&immutable=1");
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
        idle("orca", "Orca"),
        idle("antigravity", "Antigravity"),
        idle("workbuddy", "WorkBuddy"),
        idle("claude", "Claude Code"),
        idle("codex", "Codex"),
        idle("trae", "Trae"),
        idle("devin", "Devin"),
        idle("deepseek_harness", "DeepSeek Harness"),
        idle("doubao", "豆包"),
        idle("doubao_work", "豆包工作"),
        idle("cursor", "Cursor"),
        idle("grok", "Grok CLI"),
    ]
}

pub(crate) struct ScanBudget {
    entries_left: usize,
    max_files: usize,
    bytes_left: u64,
    deadline: Option<Instant>,
}

impl ScanBudget {
    pub(crate) fn new(dir_entries: usize, max_files: usize, bytes: u64) -> Self {
        Self { entries_left: dir_entries, max_files, bytes_left: bytes, deadline: None }
    }

    pub(crate) fn live() -> Self {
        Self {
            deadline: Some(Instant::now() + Duration::from_millis(80)),
            ..Self::new(GROK_MAX_DIR_ENTRIES_PER_SCAN, GROK_MAX_FILES_PER_SCAN, GROK_MAX_TOTAL_BYTES_PER_SCAN)
        }
    }

    pub(crate) fn in_time(&self) -> bool {
        self.deadline.is_none_or(|deadline| Instant::now() < deadline)
    }

    pub(crate) fn next_name(&mut self, names: &mut DirNames) -> Option<OsString> {
        if self.entries_left == 0 || !self.in_time() {
            return None;
        }
        let name = names.next()?;
        self.entries_left -= 1;
        Some(name)
    }

    pub(crate) fn reserve_bytes(&mut self, bytes: u64) -> bool {
        if !self.in_time() {
            return false;
        }
        if let Some(left) = self.bytes_left.checked_sub(bytes) {
            self.bytes_left = left;
            true
        } else {
            false
        }
    }

    pub(crate) fn bytes_left(&self) -> u64 {
        self.bytes_left
    }

    pub(crate) fn entries_exhausted(&self) -> bool {
        self.entries_left == 0
    }

    fn slice<T>(
        &mut self, entries: usize, bytes: u64, millis: u64, scan: impl FnOnce(&mut Self) -> T,
    ) -> T {
        let entries = self.entries_left.min(entries);
        let bytes = self.bytes_left.min(bytes);
        let mut limited = Self {
            entries_left: entries, max_files: self.max_files, bytes_left: bytes,
            deadline: self.deadline.map(|end| end.min(Instant::now() + Duration::from_millis(millis))),
        };
        let result = scan(&mut limited);
        self.entries_left -= entries - limited.entries_left;
        self.bytes_left -= bytes - limited.bytes_left;
        result
    }

    #[cfg(test)]
    pub(crate) fn with_deadline(mut self, deadline: Instant) -> Self {
        self.deadline = Some(deadline);
        self
    }
}

pub(crate) struct SessionFile {
    path: PathBuf,
    modified: SystemTime,
    pub(crate) len: u64,
    pub(crate) file: File,
    grok_events_dir: Option<ReadDirHandle>,
}

impl SessionFile {
    fn stamp(&self) -> FileStamp {
        FileStamp {
            mtime_ms: self.modified.duration_since(UNIX_EPOCH)
                .map_or(0, |t| t.as_millis() as u64),
            len: self.len,
        }
    }
}

#[derive(Clone, Copy)]
enum SessionLayout {
    Cursor,
    Grok(&'static str),
}

fn recent_session_files(
    home: &Path,
    layout: SessionLayout,
    budget: &mut ScanBudget,
    eligible: impl Fn(SystemTime, u64) -> bool,
) -> Vec<SessionFile> {
    let root_path = home.join(match layout {
        SessionLayout::Cursor => ".cursor/projects",
        SessionLayout::Grok(_) => ".grok/sessions",
    });
    let mut newest: Vec<SessionFile> = Vec::new();
    if !budget.in_time() {
        return newest;
    }
    let Ok(root) = ReadDirHandle::open(&root_path) else { return newest };
    let Ok(mut group_names) = root.names() else { return newest };
    while let Some(group_name) = budget.next_name(&mut group_names) {
        let Ok(mut group) = root.open_dir(&group_name) else { continue };
        let mut group_path = root_path.join(group_name);
        if matches!(layout, SessionLayout::Cursor) {
            let Ok(transcripts) = group.open_dir(OsStr::new("agent-transcripts")) else { continue };
            group = transcripts;
            group_path.push("agent-transcripts");
        }
        let Ok(mut session_names) = group.names() else { continue };
        while let Some(session_name) = budget.next_name(&mut session_names) {
            let Ok(session) = group.open_dir(&session_name) else { continue };
            let filename = match layout {
                SessionLayout::Cursor => {
                    let mut filename = session_name.clone();
                    filename.push(".jsonl");
                    filename
                }
                SessionLayout::Grok(filename) => OsString::from(filename),
            };
            let Ok(file) = session.open_file(&filename) else { continue };
            let Ok(meta) = file.metadata() else { continue };
            let Ok(modified) = meta.modified() else { continue };
            if !eligible(modified, meta.len()) {
                continue;
            }
            // Inspect metadata within the entry budget, but only keep/read the
            // newest bounded set of files, using those same verified handles.
            let path = group_path.join(session_name).join(filename);
            let index = newest.partition_point(|c| (c.modified, &c.path) >= (modified, &path));
            if index < budget.max_files {
                if newest.len() == budget.max_files {
                    newest.pop();
                }
                let grok_events_dir = matches!(layout, SessionLayout::Grok("events.jsonl")).then_some(session);
                newest.insert(index, SessionFile { path, modified, len: meta.len(), file, grok_events_dir });
            }
        }
    }
    newest
}

pub(crate) fn grok_session_files(
    home: &Path,
    filename: &'static str,
    budget: &mut ScanBudget,
    eligible: impl Fn(SystemTime, u64) -> bool,
) -> Vec<SessionFile> {
    recent_session_files(home, SessionLayout::Grok(filename), budget, eligible)
}

struct MonitorTail {
    bytes: Vec<u8>,
    start: u64,
    skip: usize,
}

impl Drop for MonitorTail {
    fn drop(&mut self) {
        // Volatile zeroes cannot be optimized away when the allocation is freed.
        for byte in &mut self.bytes {
            unsafe { std::ptr::write_volatile(byte, 0) };
        }
    }
}

impl MonitorTail {
    fn lines_newest_first(&self) -> impl Iterator<Item = (u64, &[u8])> {
        let mut end = self.start + self.bytes.len() as u64;
        self.bytes[self.skip..].rsplit(|b| *b == b'\n').map(move |line| {
            let line_end = end;
            end = end.saturating_sub(line.len() as u64 + 1);
            (line_end, line)
        })
    }
}

// Transiently parse allowlisted structure from a bounded tail window and wipe
// it immediately, including on read failure. Lines borrow the window (no owned
// line strings). No conversation body or tool arguments are retained, written,
// logged, or reported to other windows or over the network.
fn read_monitor_tail(mut file: File, len: u64, budget: &mut ScanBudget) -> Option<MonitorTail> {
    let start = len.saturating_sub(MONITOR_TAIL_BYTES);
    if !budget.reserve_bytes(len - start) {
        return None;
    }
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut tail = MonitorTail { bytes: vec![0; (len - start) as usize], start, skip: 0 };
    file.read_exact(&mut tail.bytes).ok()?;
    // The window may start inside a JSON record; never interpret that fragment.
    if start != 0 {
        tail.skip = tail.bytes.iter().position(|b| *b == b'\n').map_or(tail.bytes.len(), |i| i + 1);
    }
    Some(tail)
}

fn local_monitor_status(id: &str, name: &str, installed: bool) -> AiToolStatus {
    AiToolStatus {
        id: id.into(),
        name: name.into(),
        state: "idle".into(),
        installed,
        ..Default::default()
    }
}

fn monitor_status_with_signal(
    mut status: AiToolStatus,
    state: &str,
    detail: &str,
    at: u64,
) -> AiToolStatus {
    status.state = state.into();
    status.detail = detail.into();
    status.updated_at = at;
    status
}

#[cfg(any(target_os = "macos", target_os = "windows", test))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CursorProcess {
    Cursor,
    GrokBuild,
}

#[derive(Clone, Copy, Default)]
struct CursorProcesses {
    cursor: bool,
    grok_build: bool,
}

#[cfg(any(target_os = "macos", target_os = "windows", test))]
fn cursor_process_kind(executable: &str, windows: bool) -> Option<CursorProcess> {
    let name = if windows {
        executable.rsplit(['/', '\\']).next()?
    } else {
        executable.rsplit('/').next()?
    };
    if windows {
        if name.eq_ignore_ascii_case("Grok Build.exe") {
            return Some(CursorProcess::GrokBuild);
        }
        if name.eq_ignore_ascii_case("Cursor.exe") || name.eq_ignore_ascii_case("cursor-agent.exe") {
            return Some(CursorProcess::Cursor);
        }
    } else {
        return match name {
            "Grok Build" => Some(CursorProcess::GrokBuild),
            "Cursor" | "cursor-agent" => Some(CursorProcess::Cursor),
            _ => None,
        };
    }
    None
}

fn cursor_processes() -> CursorProcesses {
    #[cfg(target_os = "macos")]
    let listing = run_readonly_cli_bytes_with_timeout(
        Path::new("/bin/ps"),
        &["-ww", "-A", "-o", "comm="],
        Duration::from_millis(250),
    );
    #[cfg(target_os = "windows")]
    let listing = std::env::var_os("SystemRoot").and_then(|root| {
        let tasklist = PathBuf::from(root).join("System32/tasklist.exe");
        if !tasklist.is_absolute() {
            return None;
        }
        run_readonly_cli_bytes_with_timeout(&tasklist, &["/FO", "CSV", "/NH"], Duration::from_millis(500))
    });
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        let mut out = CursorProcesses::default();
        // Unrelated process names may be encoded in the Windows console code page.
        let listing = String::from_utf8_lossy(listing.as_deref().unwrap_or_default());
        for row in listing.lines() {
            #[cfg(target_os = "windows")]
            let Some((row, _)) = row.strip_prefix('"').and_then(|s| s.split_once("\",")) else {
                continue;
            };
            match cursor_process_kind(row, cfg!(windows)) {
                Some(CursorProcess::Cursor) => out.cursor = true,
                Some(CursorProcess::GrokBuild) => out.grok_build = true,
                None => {}
            }
        }
        out
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    CursorProcesses::default()
}

fn cursor_store_root(home: &Path) -> PathBuf {
    #[cfg(target_os = "windows")]
    return appdata_dir().unwrap_or_else(|| home.join("AppData/Roaming"));
    #[cfg(target_os = "macos")]
    return home.join("Library/Application Support");
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    home.join(".config")
}

fn cursor_app_installed(home: &Path, name: &str) -> bool {
    #[cfg(target_os = "macos")]
    {
        let bundle = format!("{name}.app");
        return Path::new("/Applications").join(&bundle).is_dir()
            || home.join("Applications").join(bundle).is_dir();
    }
    #[cfg(target_os = "windows")]
    {
        let exe = format!("{name}.exe");
        let local = local_appdata_dir().unwrap_or_else(|| home.join("AppData/Local"));
        return [Some(local.join("Programs")), std::env::var_os("ProgramFiles").map(PathBuf::from)]
            .into_iter()
            .flatten()
            .any(|root| root.join(name).join(&exe).is_file());
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (home, name);
        false
    }
}

fn cursor_idle_status(home: &Path, root: &Path, processes: CursorProcesses) -> AiToolStatus {
    let has_data = |name: &str| ReadDirHandle::open(&root.join(name).join("User/globalStorage")).is_ok();
    let cursor_app = cursor_app_installed(home, "Cursor");
    let grok_build_app = cursor_app_installed(home, "Grok Build");
    let cursor_data = has_data("Cursor");
    let grok_build_data = has_data("Grok Build");
    let name = if processes.grok_build
        || !processes.cursor && !cursor_app && (grok_build_app || grok_build_data && !cursor_data)
    {
        "Grok Build"
    } else {
        "Cursor"
    };
    let installed = cursor_app || grok_build_app || cursor_data || grok_build_data
        || processes.cursor || processes.grok_build
        || ReadDirHandle::open(&home.join(".cursor")).is_ok()
        || find_in_path(&["cursor-agent", "cursor-agent.exe"]).is_some();
    local_monitor_status("cursor", name, installed)
}

#[derive(Default)]
struct CursorCache {
    started_at: Option<u64>,
    process_sample: Option<(u64, CursorProcesses)>,
    dbs: HashMap<PathBuf, CursorDbCache>,
    transcripts: HashMap<PathBuf, CursorTranscriptCache>,
    attention: Option<CachedAttention>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct CursorDbStamp {
    main: CursorDbFileStamp,
    wal: Option<CursorDbFileStamp>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct CursorDbFileStamp {
    modified: SystemTime,
    len: u64,
}

impl CursorDbStamp {
    fn read(main: &File, wal: Option<&File>) -> io::Result<Self> {
        fn stamp(file: &File) -> io::Result<CursorDbFileStamp> {
            let meta = file.metadata()?;
            Ok(CursorDbFileStamp { modified: meta.modified()?, len: meta.len() })
        }
        Ok(Self { main: stamp(main)?, wal: wal.map(stamp).transpose()? })
    }

    fn max_modified(self) -> SystemTime {
        self.wal.map_or(self.main.modified, |wal| wal.modified.max(self.main.modified))
    }
}

#[derive(Default)]
struct CursorDbCache {
    stamp: Option<CursorDbAnchor>,
    budget_exceeded_stamp: Option<CursorDbStamp>,
    headers: HashMap<String, CursorHeaderState>,
    ended_at: u64,
    running_at: Option<u64>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct CursorDbAnchor {
    files: CursorDbStamp,
    shm_header: Option<[u8; CURSOR_WAL_INDEX_HDR_BYTES]>,
}

struct CursorHeaderState {
    unread: bool,
    pending: bool,
    pending_at: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CursorHeader {
    composer_id: String,
    #[serde(default)]
    last_updated_at: u64,
    #[serde(default)]
    unfinished_run_at: Option<u64>,
    #[serde(default)]
    has_unread_messages: bool,
    #[serde(default)]
    has_blocking_pending_actions: bool,
    #[serde(default)]
    has_pending_plan: bool,
    #[serde(default)]
    is_archived: bool,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CursorHeaders {
    #[serde(default)]
    all_composers: Vec<CursorHeader>,
    #[serde(default)]
    selected_composer_ids: Vec<String>,
}

struct CursorDbSnapshot {
    headers: Vec<CursorHeader>,
    ended_at: u64,
    running: bool,
}

#[cfg(test)]
fn cursor_sidecar(db: &Path, suffix: &str) -> PathBuf {
    let mut path = db.as_os_str().to_os_string();
    path.push(suffix);
    path.into()
}

struct CursorDbFiles {
    dir: ReadDirHandle,
    name: OsString,
    main: File,
    wal: Option<File>,
    stamp: CursorDbStamp,
}

fn cursor_db_optional<T>(result: io::Result<T>) -> io::Result<Option<T>> {
    match result {
        Ok(item) => Ok(Some(item)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn open_cursor_sidecar(dir: &ReadDirHandle, name: &OsStr, suffix: &str) -> io::Result<Option<File>> {
    let mut name = name.to_owned();
    name.push(suffix);
    cursor_db_optional(dir.open_file(&name))
}

fn open_cursor_db_files(path: &Path) -> io::Result<Option<CursorDbFiles>> {
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let name = path.file_name().ok_or(io::ErrorKind::InvalidInput)?;
    let Some(dir) = cursor_db_optional(ReadDirHandle::open(parent))? else { return Ok(None) };
    let Some(main) = cursor_db_optional(dir.open_file(name))? else { return Ok(None) };
    let wal = open_cursor_sidecar(&dir, name, "-wal")?;
    let stamp = CursorDbStamp::read(&main, wal.as_ref())?;
    Ok(Some(CursorDbFiles { dir, name: name.to_owned(), main, wal, stamp }))
}

fn cursor_db_shared_lock(file: &File) -> i32 {
    // SQLite's on-disk lock layout: pending, reserved, then 510 reader bytes.
    const PENDING: u32 = 0x4000_0000;
    let pending = cursor_db_range_lock(file, PENDING, 1, true);
    if pending != ffi::SQLITE_OK {
        return pending;
    }
    let shared = cursor_db_range_lock(file, PENDING + 2, 510, true);
    let unlock = cursor_db_range_lock(file, PENDING, 1, false);
    if unlock == ffi::SQLITE_OK { shared } else { unlock }
}

#[cfg(unix)]
fn cursor_db_range_lock(file: &File, offset: u32, len: u32, lock: bool) -> i32 {
    use std::os::fd::AsRawFd;

    // OFD locks conflict with SQLite's POSIX locks even between descriptors in
    // the same process, and are released with the verified handle.
    let mut range: libc::flock = unsafe { std::mem::zeroed() };
    range.l_start = offset.into();
    range.l_len = len.into();
    range.l_whence = libc::SEEK_SET as _;
    range.l_type = if lock { libc::F_RDLCK } else { libc::F_UNLCK } as _;
    #[cfg(any(target_vendor = "apple", target_os = "linux", target_os = "android"))]
    let command = libc::F_OFD_SETLK;
    #[cfg(not(any(target_vendor = "apple", target_os = "linux", target_os = "android")))]
    let command = libc::F_SETLK;
    if unsafe { libc::fcntl(file.as_raw_fd(), command, &range) } == 0 {
        ffi::SQLITE_OK
    } else {
        match io::Error::last_os_error().raw_os_error() {
            Some(libc::EACCES | libc::EAGAIN) if lock => ffi::SQLITE_BUSY,
            _ if lock => ffi::SQLITE_IOERR_LOCK,
            _ => ffi::SQLITE_IOERR_UNLOCK,
        }
    }
}

#[cfg(windows)]
fn cursor_db_range_lock(file: &File, offset: u32, len: u32, lock: bool) -> i32 {
    use std::os::windows::io::{AsRawHandle, RawHandle};

    #[repr(C)]
    struct Overlapped {
        internal: usize,
        internal_high: usize,
        offset: u32,
        offset_high: u32,
        event: RawHandle,
    }
    extern "system" {
        fn LockFileEx(
            file: RawHandle, flags: u32, reserved: u32, len: u32, len_high: u32, ov: *mut Overlapped,
        ) -> i32;
        fn UnlockFileEx(
            file: RawHandle, reserved: u32, len: u32, len_high: u32, ov: *mut Overlapped,
        ) -> i32;
    }
    const LOCKFILE_FAIL_IMMEDIATELY: u32 = 1;
    const ERROR_LOCK_VIOLATION: i32 = 33;
    let mut ov = Overlapped { internal: 0, internal_high: 0, offset, offset_high: 0, event: ptr::null_mut() };
    let ok = unsafe {
        if lock {
            LockFileEx(file.as_raw_handle(), LOCKFILE_FAIL_IMMEDIATELY, 0, len, 0, &mut ov)
        } else {
            UnlockFileEx(file.as_raw_handle(), 0, len, 0, &mut ov)
        }
    };
    if ok != 0 {
        ffi::SQLITE_OK
    } else {
        match io::Error::last_os_error().raw_os_error() {
            Some(ERROR_LOCK_VIOLATION) if lock => ffi::SQLITE_BUSY,
            _ if lock => ffi::SQLITE_IOERR_LOCK,
            _ => ffi::SQLITE_IOERR_UNLOCK,
        }
    }
}

const CURSOR_VFS_MAIN: &CStr = c"vibepaw-cursor-bound";
const CURSOR_VFS_WAL: &CStr = c"vibepaw-cursor-bound-wal";
const CURSOR_SHM_PAGE_BYTES: usize = 32 * 1024;
const CURSOR_WAL_HDR_BYTES: usize = 32;
const CURSOR_WAL_INDEX_HDR_BYTES: usize = 48;
const CURSOR_WAL_FRAME_HDR_BYTES: u64 = 24;

struct CursorVfsState {
    files: CursorDbFiles,
    bytes_left: Cell<u64>,
    budget_exceeded: Cell<bool>,
    visible_wal_len: Cell<u64>,
    open_roles: Cell<i32>,
    // SQLite mutates these aligned regions through stable interior pointers,
    // even when the vector grows to hold more regions.
    shm: RefCell<Vec<Box<[UnsafeCell<u64>]>>>,
}

#[repr(C)]
struct CursorVfsFile {
    sqlite: ffi::sqlite3_file,
    state: Rc<CursorVfsState>,
    wal: bool,
}

impl CursorVfsFile {
    fn file(&self) -> Option<&File> {
        if self.wal { self.state.files.wal.as_ref() } else { Some(&self.state.files.main) }
    }

    fn role(&self) -> i32 {
        if self.wal { ffi::SQLITE_OPEN_WAL } else { ffi::SQLITE_OPEN_MAIN_DB }
    }
}

impl CursorVfsState {
    fn charge(&self, bytes: usize) -> bool {
        let Some(left) = self.bytes_left.get().checked_sub(bytes as u64) else {
            self.budget_exceeded.set(true);
            return false;
        };
        self.bytes_left.set(left);
        true
    }

    fn read_marker<const N: usize>(&self, file: &File) -> rusqlite::Result<[u8; N]> {
        let mut header = [0; N];
        if !self.charge(N) {
            return Err(cursor_sqlite_error(ffi::SQLITE_IOERR_READ));
        }
        match cursor_read_at(file, &mut header, 0) {
            Ok(true) => Ok(header),
            Ok(false) => Err(cursor_sqlite_error(ffi::SQLITE_BUSY)),
            Err(_) => Err(cursor_sqlite_error(ffi::SQLITE_IOERR_READ)),
        }
    }

    fn shm_marker(&self, shm: &File) -> rusqlite::Result<[u8; CURSOR_WAL_INDEX_HDR_BYTES]> {
        const N: usize = CURSOR_WAL_INDEX_HDR_BYTES;
        let copies = self.read_marker::<{ 2 * N }>(shm)?;
        if copies[..N] != copies[N..] {
            return Err(cursor_sqlite_error(ffi::SQLITE_BUSY));
        }
        Ok(copies[..N].try_into().unwrap())
    }
}

fn cursor_wal_checksum(bytes: &[u8], big_endian: bool) -> [u32; 2] {
    let word = |bytes: &[u8]| {
        let bytes = bytes.try_into().unwrap();
        if big_endian { u32::from_be_bytes(bytes) } else { u32::from_le_bytes(bytes) }
    };
    let (mut a, mut b) = (0u32, 0u32);
    for pair in bytes.chunks_exact(8) {
        a = a.wrapping_add(word(&pair[..4])).wrapping_add(b);
        b = b.wrapping_add(word(&pair[4..])).wrapping_add(a);
    }
    [a, b]
}

fn cursor_published_wal_len(
    shm: &[u8; CURSOR_WAL_INDEX_HDR_BYTES],
    wal: &[u8; CURSOR_WAL_HDR_BYTES],
    actual_wal_len: u64,
) -> Option<u64> {
    const WAL_VERSION: u32 = 3_007_000;
    let native = |bytes: &[u8]| u32::from_ne_bytes(bytes.try_into().unwrap());
    let be = |bytes: &[u8]| u32::from_be_bytes(bytes.try_into().unwrap());
    let magic = be(&wal[..4]);
    let wal_page = be(&wal[8..12]);
    let shm_page = match u16::from_ne_bytes(shm[14..16].try_into().unwrap()) {
        1 => 65536,
        n => u32::from(n),
    };
    // SQLite's walIndexWriteHdr uses native words, regardless of bigEndCksum.
    // That flag instead selects the WAL checksum order; salts are copied as bytes.
    if native(&shm[..4]) != WAL_VERSION || shm[12] != 1
        || [native(&shm[40..44]), native(&shm[44..48])]
            != cursor_wal_checksum(&shm[..40], cfg!(target_endian = "big"))
        || magic & !1 != 0x377f_0682 || shm[13] != (magic & 1) as u8
        || be(&wal[4..8]) != WAL_VERSION
        || !(512..=65536).contains(&wal_page) || !wal_page.is_power_of_two()
        || shm_page != wal_page || shm[32..40] != wal[16..24]
        || [be(&wal[24..28]), be(&wal[28..32])] != cursor_wal_checksum(&wal[..24], shm[13] == 1)
    {
        return None;
    }
    let mx_frame = u64::from(native(&shm[16..20]));
    let published_len = (CURSOR_WAL_HDR_BYTES as u64)
        .saturating_add(mx_frame.saturating_mul(CURSOR_WAL_FRAME_HDR_BYTES + u64::from(shm_page)));
    (actual_wal_len >= published_len).then_some(published_len)
}

thread_local! {
    static CURSOR_VFS_STATE: RefCell<Option<Rc<CursorVfsState>>> = const { RefCell::new(None) };
}

fn cursor_read_at(file: &File, mut buf: &mut [u8], mut offset: u64) -> io::Result<bool> {
    while !buf.is_empty() {
        #[cfg(unix)]
        let read = file.read_at(buf, offset);
        #[cfg(windows)]
        let read = file.seek_read(buf, offset);
        match read {
            Ok(0) => return Ok(false),
            Ok(n) => {
                offset += n as u64;
                buf = &mut buf[n..];
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    Ok(true)
}

unsafe extern "C" fn cursor_vfs_close(file: *mut ffi::sqlite3_file) -> i32 {
    // SQLite provides aligned storage; each successful xOpen installs one owner.
    let file = file.cast::<CursorVfsFile>();
    let io = unsafe { &*file };
    let open_roles = &io.state.open_roles;
    open_roles.set(open_roles.get() & !io.role());
    unsafe { file.drop_in_place() };
    ffi::SQLITE_OK
}

unsafe extern "C" fn cursor_vfs_read(
    file: *mut ffi::sqlite3_file, buf: *mut c_void, size: i32, offset: i64,
) -> i32 {
    let io = unsafe { &*file.cast::<CursorVfsFile>() };
    let Some(file) = io.file() else { return ffi::SQLITE_IOERR_READ };
    if size <= 0 || offset < 0 || offset.checked_add(i64::from(size)).is_none() {
        return ffi::SQLITE_IOERR_READ;
    }
    let offset = offset as u64;
    let len = if io.wal {
        io.state.visible_wal_len.get().saturating_sub(offset).min(size as u64) as usize
    } else {
        size as usize
    };
    if !io.state.charge(len) {
        return ffi::SQLITE_IOERR_READ;
    }
    // Initialize the C buffer before borrowing it; SQLite requires a zero-filled
    // tail and a specific error when a read extends past EOF.
    let buf = unsafe {
        ptr::write_bytes(buf.cast::<u8>(), 0, size as usize);
        std::slice::from_raw_parts_mut(buf.cast(), size as usize)
    };
    match cursor_read_at(file, &mut buf[..len], offset) {
        Ok(true) if len == buf.len() => ffi::SQLITE_OK,
        Ok(_) => ffi::SQLITE_IOERR_SHORT_READ,
        Err(_) => ffi::SQLITE_IOERR_READ,
    }
}

unsafe extern "C" fn cursor_vfs_file_size(file: *mut ffi::sqlite3_file, out: *mut i64) -> i32 {
    let io = unsafe { &*file.cast::<CursorVfsFile>() };
    let len = if io.wal {
        Some(io.state.visible_wal_len.get())
    } else {
        io.state.files.main.metadata().ok().map(|meta| meta.len())
    };
    let Some(len) = len.and_then(|len| i64::try_from(len).ok()) else {
        return ffi::SQLITE_IOERR_FSTAT;
    };
    unsafe { out.write(len) };
    ffi::SQLITE_OK
}

unsafe extern "C" fn cursor_vfs_shm_map(
    file: *mut ffi::sqlite3_file, page: i32, size: i32, extend: i32, out: *mut *mut c_void,
) -> i32 {
    unsafe { out.write(ptr::null_mut()) };
    let io = unsafe { &*file.cast::<CursorVfsFile>() };
    if io.wal || io.state.files.wal.is_none() || page < 0 || size as usize != CURSOR_SHM_PAGE_BYTES {
        return ffi::SQLITE_IOERR_SHMMAP;
    }
    let mut shm = io.state.shm.borrow_mut();
    let page = page as usize;
    if page >= shm.len() {
        if extend == 0 {
            return if page == 0 { ffi::SQLITE_OK } else { ffi::SQLITE_IOERR_SHMMAP };
        }
        let count = page + 1 - shm.len();
        if !io.state.charge(count.saturating_mul(CURSOR_SHM_PAGE_BYTES)) {
            return ffi::SQLITE_IOERR_SHMMAP;
        }
        if shm.try_reserve(count).is_err() {
            return ffi::SQLITE_NOMEM;
        }
        for _ in 0..count {
            let words = CURSOR_SHM_PAGE_BYTES / std::mem::size_of::<u64>();
            let mut region = Vec::new();
            if region.try_reserve_exact(words).is_err() {
                return ffi::SQLITE_NOMEM;
            }
            region.resize_with(words, || UnsafeCell::new(0));
            shm.push(region.into_boxed_slice());
        }
    }
    unsafe { out.write(shm[page].as_ptr().cast_mut().cast()) };
    ffi::SQLITE_OK
}

unsafe extern "C" fn cursor_vfs_shm_lock(_: *mut ffi::sqlite3_file, _: i32, _: i32, _: i32) -> i32 {
    // This WAL index belongs to one synchronous connection, not other readers.
    ffi::SQLITE_OK
}

unsafe extern "C" fn cursor_vfs_shm_barrier(_: *mut ffi::sqlite3_file) {
    std::sync::atomic::fence(Ordering::SeqCst);
}

unsafe extern "C" fn cursor_vfs_shm_unmap(file: *mut ffi::sqlite3_file, _: i32) -> i32 {
    let io = unsafe { &*file.cast::<CursorVfsFile>() };
    io.state.shm.borrow_mut().clear();
    ffi::SQLITE_OK
}

unsafe extern "C" fn cursor_vfs_open(
    _: *mut ffi::sqlite3_vfs,
    path: ffi::sqlite3_filename,
    file: *mut ffi::sqlite3_file,
    flags: i32,
    out_flags: *mut i32,
) -> i32 {
    unsafe { (*file).pMethods = ptr::null() };
    if path.is_null() {
        return ffi::SQLITE_CANTOPEN;
    }
    let path = unsafe { CStr::from_ptr(path) };
    let wal = path == CURSOR_VFS_WAL;
    let role = if wal { ffi::SQLITE_OPEN_WAL } else { ffi::SQLITE_OPEN_MAIN_DB };
    let readonly_flags = ffi::SQLITE_OPEN_READONLY | role;
    // Bundled SQLite's sqlite3WalOpen always asks for READWRITE|CREATE, even
    // on a read-only DB. Decline that access and negotiate READONLY, only for
    // the exact internal WAL request and only if a verified WAL is bound.
    let wal_negotiation = wal && !out_flags.is_null()
        && flags == (ffi::SQLITE_OPEN_WAL | ffi::SQLITE_OPEN_READWRITE | ffi::SQLITE_OPEN_CREATE);
    if !(wal || path == CURSOR_VFS_MAIN) || (flags != readonly_flags && !wal_negotiation) {
        return ffi::SQLITE_CANTOPEN;
    }
    let Some(state) = CURSOR_VFS_STATE.with(|slot| slot.borrow().clone()) else {
        return ffi::SQLITE_CANTOPEN;
    };
    let open_roles = state.open_roles.get();
    if open_roles & role != 0
        || wal && (state.files.wal.is_none() || open_roles & ffi::SQLITE_OPEN_MAIN_DB == 0)
    {
        return ffi::SQLITE_CANTOPEN;
    }
    state.open_roles.set(open_roles | role);
    unsafe {
        file.cast::<CursorVfsFile>().write(CursorVfsFile {
            sqlite: ffi::sqlite3_file { pMethods: &CURSOR_VFS_IO },
            state,
            wal,
        });
        if !out_flags.is_null() {
            out_flags.write(readonly_flags);
        }
    }
    ffi::SQLITE_OK
}

unsafe extern "C" fn cursor_vfs_full_path(
    _: *mut ffi::sqlite3_vfs, path: ffi::sqlite3_filename, capacity: i32, out: *mut c_char,
) -> i32 {
    let name = CURSOR_VFS_MAIN.to_bytes_with_nul();
    if path.is_null() || unsafe { CStr::from_ptr(path) } != CURSOR_VFS_MAIN
        || capacity < name.len() as i32
    {
        return ffi::SQLITE_CANTOPEN;
    }
    unsafe { ptr::copy_nonoverlapping(name.as_ptr(), out.cast(), name.len()) };
    ffi::SQLITE_OK
}

unsafe extern "C" fn cursor_vfs_access(
    _: *mut ffi::sqlite3_vfs, path: ffi::sqlite3_filename, flags: i32, out: *mut i32,
) -> i32 {
    let exists = !path.is_null() && matches!(flags, ffi::SQLITE_ACCESS_EXISTS | ffi::SQLITE_ACCESS_READ)
        && CURSOR_VFS_STATE.with(|slot| {
            let state = slot.borrow();
            let Some(state) = state.as_ref() else { return false };
            let path = unsafe { CStr::from_ptr(path) };
            path == CURSOR_VFS_MAIN || (path == CURSOR_VFS_WAL && state.files.wal.is_some())
        });
    unsafe { out.write(i32::from(exists)) };
    ffi::SQLITE_OK
}

unsafe extern "C" fn cursor_vfs_deny_delete(
    _: *mut ffi::sqlite3_vfs, _: *const c_char, _: i32,
) -> i32 {
    ffi::SQLITE_READONLY
}

unsafe extern "C" fn cursor_vfs_deny_write(
    _: *mut ffi::sqlite3_file, _: *const c_void, _: i32, _: i64,
) -> i32 {
    ffi::SQLITE_READONLY
}

unsafe extern "C" fn cursor_vfs_deny_truncate(_: *mut ffi::sqlite3_file, _: i64) -> i32 {
    ffi::SQLITE_READONLY
}

unsafe extern "C" fn cursor_vfs_deny_sync(_: *mut ffi::sqlite3_file, _: i32) -> i32 {
    ffi::SQLITE_READONLY
}

unsafe extern "C" fn cursor_vfs_lock(_: *mut ffi::sqlite3_file, lock: i32) -> i32 {
    // Rollback mode holds a shared main-file lock; WAL snapshots take no host locks.
    if lock <= ffi::SQLITE_LOCK_SHARED { ffi::SQLITE_OK } else { ffi::SQLITE_READONLY }
}

unsafe extern "C" fn cursor_vfs_reserved(_: *mut ffi::sqlite3_file, _: *mut i32) -> i32 {
    // We never advertise a rollback journal to the pager.
    ffi::SQLITE_READONLY
}

unsafe extern "C" fn cursor_vfs_file_control(_: *mut ffi::sqlite3_file, _: i32, _: *mut c_void) -> i32 {
    ffi::SQLITE_NOTFOUND
}

unsafe extern "C" fn cursor_vfs_device_characteristics(_: *mut ffi::sqlite3_file) -> i32 {
    0
}

static CURSOR_VFS_IO: ffi::sqlite3_io_methods = ffi::sqlite3_io_methods {
    iVersion: 2,
    xClose: Some(cursor_vfs_close),
    xRead: Some(cursor_vfs_read),
    xWrite: Some(cursor_vfs_deny_write),
    xTruncate: Some(cursor_vfs_deny_truncate),
    xSync: Some(cursor_vfs_deny_sync),
    xFileSize: Some(cursor_vfs_file_size),
    xLock: Some(cursor_vfs_lock),
    xUnlock: Some(cursor_vfs_lock),
    xCheckReservedLock: Some(cursor_vfs_reserved),
    xFileControl: Some(cursor_vfs_file_control),
    xSectorSize: None,
    xDeviceCharacteristics: Some(cursor_vfs_device_characteristics),
    xShmMap: Some(cursor_vfs_shm_map),
    xShmLock: Some(cursor_vfs_shm_lock),
    xShmBarrier: Some(cursor_vfs_shm_barrier),
    xShmUnmap: Some(cursor_vfs_shm_unmap),
    xFetch: None,
    xUnfetch: None,
};

fn cursor_sqlite_error(code: i32) -> rusqlite::Error {
    rusqlite::Error::SqliteFailure(ffi::Error::new(code), None)
}

fn cursor_read_only_vfs() -> rusqlite::Result<&'static str> {
    const NAME: &str = "vibepaw-cursor-ro\0";
    static REGISTRATION: OnceLock<i32> = OnceLock::new();
    let code = *REGISTRATION.get_or_init(|| unsafe {
        let base = ffi::sqlite3_vfs_find(std::ptr::null());
        if base.is_null() {
            return ffi::SQLITE_CANTOPEN;
        }
        // Borrow only clock, sleep and entropy services, never filesystem callbacks.
        let mut vfs = Box::new(ffi::sqlite3_vfs {
            iVersion: 2,
            szOsFile: std::mem::size_of::<CursorVfsFile>() as i32,
            mxPathname: 64,
            pNext: ptr::null_mut(),
            zName: NAME.as_ptr().cast(),
            pAppData: ptr::null_mut(),
            xOpen: Some(cursor_vfs_open),
            xDelete: Some(cursor_vfs_deny_delete),
            xAccess: Some(cursor_vfs_access),
            xFullPathname: Some(cursor_vfs_full_path),
            xDlOpen: None,
            xDlError: None,
            xDlSym: None,
            xDlClose: None,
            xRandomness: (*base).xRandomness,
            xSleep: (*base).xSleep,
            xCurrentTime: (*base).xCurrentTime,
            xGetLastError: None,
            xCurrentTimeInt64: (*base).xCurrentTimeInt64,
            xSetSystemCall: None,
            xGetSystemCall: None,
            xNextSystemCall: None,
        });
        let code = ffi::sqlite3_vfs_register(&mut *vfs, 0);
        if code == ffi::SQLITE_OK {
            // SQLite retains this non-default VFS for the life of the process.
            Box::leak(vfs);
        }
        code
    });
    if code == ffi::SQLITE_OK {
        Ok(&NAME[..NAME.len() - 1])
    } else {
        Err(cursor_sqlite_error(code))
    }
}

#[derive(Debug)]
enum CursorDbReadError {
    BudgetExceeded,
    ScanBudgetExhausted,
    Sqlite(rusqlite::Error),
}

impl std::fmt::Display for CursorDbReadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::BudgetExceeded => f.write_str("Cursor database read budget exceeded"),
            Self::ScanBudgetExhausted => f.write_str("Cursor scan read budget exhausted"),
            Self::Sqlite(error) => error.fmt(f),
        }
    }
}

fn read_cursor_db(
    files: CursorDbFiles, budget: &mut ScanBudget, cached: Option<CursorDbAnchor>,
) -> Result<Option<(CursorDbAnchor, CursorDbSnapshot)>, CursorDbReadError> {
    with_cursor_db_connection(files, budget, cached, query_cursor_snapshot)
}

unsafe extern "C" fn cursor_db_progress(context: *mut c_void) -> i32 {
    let left = unsafe { &*context.cast::<Cell<u32>>() };
    let remaining = left.get().saturating_sub(1);
    left.set(remaining);
    i32::from(remaining == 0)
}

fn with_cursor_db_connection<T>(
    files: CursorDbFiles,
    budget: &mut ScanBudget,
    cached: Option<CursorDbAnchor>,
    read: impl FnOnce(&Connection) -> rusqlite::Result<T>,
) -> Result<Option<(CursorDbAnchor, T)>, CursorDbReadError> {
    let allowance = budget.bytes_left.min(CURSOR_MAX_DB_BYTES_PER_SCAN);
    CURSOR_VFS_STATE.with(|slot| {
        if slot.borrow().is_some() {
            return Err(CursorDbReadError::Sqlite(cursor_sqlite_error(ffi::SQLITE_BUSY)));
        }
        struct Unbind<'a>(&'a RefCell<Option<Rc<CursorVfsState>>>);
        impl Drop for Unbind<'_> {
            fn drop(&mut self) {
                self.0.replace(None);
            }
        }
        let state = Rc::new(CursorVfsState {
            files,
            bytes_left: Cell::new(allowance),
            budget_exceeded: Cell::new(false),
            visible_wal_len: Cell::new(0),
            open_roles: Cell::new(0),
            shm: RefCell::default(),
        });
        slot.replace(Some(Rc::clone(&state)));
        let _unbind = Unbind(slot);
        let result = (|| {
            let files = &state.files;
            let busy = || cursor_sqlite_error(ffi::SQLITE_BUSY);
            let read_stamp = || CursorDbStamp::read(&files.main, files.wal.as_ref())
                .map_err(|_| cursor_sqlite_error(ffi::SQLITE_IOERR_FSTAT));
            let sidecar = |suffix| open_cursor_sidecar(&files.dir, &files.name, suffix);
            // The safe relative open rejects symlinks/reparse points rather than
            // treating them as missing. Keep this exact handle through validation.
            let shm = sidecar("-shm").map_err(|_| busy())?;
            let wal_shm = shm.as_ref().filter(|_| files.wal.is_some());
            let actual_wal_len = files.stamp.wal.map_or(0, |wal| wal.len);
            if actual_wal_len > 0 && wal_shm.is_none() {
                return Err(busy());
            }
            let shm_header = wal_shm.map(|shm| state.shm_marker(shm)).transpose()?;
            let anchor = CursorDbAnchor { files: files.stamp, shm_header };
            // A commit can publish its SHM header after the last WAL write.
            if Some(anchor) == cached {
                return Ok(None);
            }
            if files.wal.is_none() {
                if shm.is_some() {
                    return Err(busy());
                }
                // Only rollback-mode reads need a host lock. Acquire it before
                // the journal check and hold it until the main handle closes.
                let access = cursor_db_shared_lock(&files.main);
                if access != ffi::SQLITE_OK {
                    return Err(cursor_sqlite_error(access));
                }
            }
            if sidecar("-journal").map_err(|_| cursor_sqlite_error(ffi::SQLITE_IOERR_ACCESS))?.is_some() {
                return Err(cursor_sqlite_error(ffi::SQLITE_READONLY_ROLLBACK));
            }
            if read_stamp()? != anchor.files {
                return Err(busy());
            }
            // A stray WAL must not bypass the lock on a rollback-mode database.
            if files.wal.is_some() && state.read_marker::<20>(&files.main)?[18..20] != [2, 2] {
                return Err(busy());
            }
            let read_wal_header = || files.wal.as_ref().filter(|_| actual_wal_len != 0)
                .map(|wal| state.read_marker::<CURSOR_WAL_HDR_BYTES>(wal)).transpose();
            let wal_header = read_wal_header()?;
            let visible_wal_len = match anchor.shm_header {
                // With SHM present, the WAL header and all published bytes must exist.
                Some(shm) => cursor_published_wal_len(&shm, &wal_header.ok_or_else(busy)?, actual_wal_len)
                    .ok_or_else(busy)?,
                None => 0,
            };
            state.visible_wal_len.set(visible_wal_len);
            let flags = OpenFlags::SQLITE_OPEN_READ_ONLY
                | OpenFlags::SQLITE_OPEN_NO_MUTEX
                | OpenFlags::SQLITE_OPEN_PRIVATE_CACHE;
            let progress_ticks = Cell::new(1000u32);
            let conn = Connection::open_with_flags_and_vfs(
                CURSOR_VFS_MAIN.to_str().unwrap(), flags, cursor_read_only_vfs()?,
            )?;
            unsafe {
                // rusqlite's set_limit is feature-gated; call the same C API directly.
                ffi::sqlite3_limit(conn.handle(), ffi::SQLITE_LIMIT_LENGTH, CURSOR_SQLITE_LENGTH_LIMIT);
                // Bound VM work even if the foreign database has no useful key index.
                ffi::sqlite3_progress_handler(
                    conn.handle(), 1000, Some(cursor_db_progress), ptr::from_ref(&progress_ticks).cast_mut().cast(),
                );
            }
            conn.busy_timeout(Duration::from_millis(80))?;
            conn.pragma_update(None, "temp_store", "MEMORY")?;
            conn.set_db_config(rusqlite::config::DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)?;
            let snapshot = read(&conn)?;
            // Private SHM takes no checkpoint locks. Recheck the bound handles
            // and ensure an initially unindexed empty WAL still has no SHM.
            let wal_after = read_wal_header()?;
            let shm_unchanged = match wal_shm {
                Some(shm) => Some(state.shm_marker(shm)?) == anchor.shm_header,
                None => files.wal.is_none() || matches!(sidecar("-shm"), Ok(None)),
            };
            if !shm_unchanged || wal_header != wal_after || read_stamp()? != anchor.files {
                return Err(busy());
            }
            Ok(Some((anchor, snapshot)))
        })();
        budget.reserve_bytes(allowance - state.bytes_left.get());
        if state.budget_exceeded.get() {
            // A partially spent shared allowance is transient; the next scan
            // may have room even if this database's files have not changed.
            return Err(if allowance == CURSOR_MAX_DB_BYTES_PER_SCAN {
                CursorDbReadError::BudgetExceeded
            } else {
                CursorDbReadError::ScanBudgetExhausted
            });
        }
        result.map_err(CursorDbReadError::Sqlite)
    })
}

fn cursor_bounded_row<T>(row: rusqlite::Result<T>) -> rusqlite::Result<Option<T>> {
    match row {
        // Each statement targets a single key. Treat an over-limit payload as
        // missing for that key only, without suppressing unrelated errors.
        Err(rusqlite::Error::SqliteFailure(err, _)) if err.code == rusqlite::ErrorCode::TooBig => Ok(None),
        other => other.optional(),
    }
}

fn query_cursor_snapshot(conn: &Connection) -> rusqlite::Result<CursorDbSnapshot> {
    let db = conn.unchecked_transaction()?;

    let mut headers = CursorHeaders::default();
    for key in ["composer.composerHeaders", "composerHeaders"] {
        let row: Option<String> = cursor_bounded_row(db.query_row(
            "SELECT CAST(value AS TEXT) FROM ItemTable WHERE key = ?1 AND octet_length(value) <= ?2",
            rusqlite::params![key, MAX_CURSOR_JSON_BYTES],
            |row| row.get(0),
        ))?;
        let Some(row) = row else { continue };
        let parsed = if row.trim_start().starts_with('[') {
            serde_json::from_str::<Vec<CursorHeader>>(&row).map(|all_composers| CursorHeaders {
                all_composers,
                ..Default::default()
            })
        } else {
            serde_json::from_str(&row)
        };
        if let Ok(parsed) = parsed {
            headers = parsed;
            if !headers.all_composers.is_empty() {
                break;
            }
        }
    }
    headers.all_composers.retain(|h| !h.is_archived
        && !h.composer_id.is_empty()
        && h.composer_id.len() <= 128
        && h.composer_id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')));
    headers.all_composers.sort_unstable_by_key(|h| std::cmp::Reverse(h.last_updated_at));
    let mut latest = Vec::new();
    for header in headers.all_composers {
        if latest.len() == CURSOR_MAX_COMPOSERS_PER_DB {
            break;
        }
        if !latest.iter().any(|h: &CursorHeader| h.composer_id == header.composer_id) {
            latest.push(header);
        }
    }
    let selected: HashSet<_> = headers.selected_composer_ids.iter().map(String::as_str).collect();
    latest.sort_by_key(|h| std::cmp::Reverse((
        selected.contains(h.composer_id.as_str()),
        h.unfinished_run_at.is_some(),
        h.last_updated_at,
    )));

    let ended_at = cursor_bounded_row(db.query_row(
        "SELECT max(atom) FROM json_tree((
            SELECT CASE WHEN octet_length(value) <= ?1 THEN
                CASE WHEN json_valid(CAST(value AS TEXT)) THEN CAST(value AS TEXT) END
            END FROM ItemTable WHERE key = 'composer.thinkTime.turnEnds'
         )) WHERE key = 'endedAt' AND type = 'integer' AND atom > 0",
        [MAX_CURSOR_JSON_BYTES],
        |row| row.get::<_, Option<u64>>(0),
    ))?.flatten().unwrap_or(0);

    let mut running = false;
    // Only query likely active composers. Project status in SQLite because other
    // composerData fields can contain conversation text.
    for header in latest.iter().take(CURSOR_MAX_STATUS_ROWS_PER_DB) {
        let key = format!("composerData:{}", header.composer_id);
        if cursor_bounded_row(db.query_row(
            "SELECT CASE WHEN octet_length(value) <= ?2 THEN
                CASE WHEN json_valid(CAST(value AS TEXT))
                    THEN json_extract(CAST(value AS TEXT), '$.status') IN ('running', 'generating') END
             END FROM cursorDiskKV WHERE key = ?1",
            rusqlite::params![key, MAX_CURSOR_JSON_BYTES],
            |row| row.get::<_, Option<bool>>(0),
        ))?.flatten().unwrap_or(false) {
            running = true;
            break;
        }
    }
    Ok(CursorDbSnapshot { headers: latest, ended_at, running })
}

impl CursorDbCache {
    fn update(&mut self, stamp: CursorDbAnchor, snapshot: CursorDbSnapshot, now: u64) -> (bool, bool) {
        let baselined = self.stamp.is_some();
        let just_finished = baselined && snapshot.ended_at > self.ended_at;
        self.ended_at = self.ended_at.max(snapshot.ended_at);
        self.running_at = snapshot.running.then(|| stamp.files.max_modified().duration_since(UNIX_EPOCH)
            .map_or(now, |t| (t.as_millis() as u64).min(now)));
        self.stamp = Some(stamp);
        let mut newly_unread = false;
        let previous = std::mem::take(&mut self.headers);
        for h in snapshot.headers.into_iter().take(CURSOR_MAX_COMPOSERS_PER_DB) {
            let prev = previous.get(&h.composer_id);
            newly_unread |= h.has_unread_messages && prev.is_some_and(|p| !p.unread);
            let pending = h.has_blocking_pending_actions || h.has_pending_plan;
            let pending_at = match prev {
                Some(p) if pending && p.pending => p.pending_at,
                _ if pending && baselined => Some(now),
                _ => None,
            };
            self.headers.insert(h.composer_id, CursorHeaderState {
                unread: h.has_unread_messages,
                pending,
                pending_at,
            });
        }
        (just_finished, newly_unread)
    }
}

#[derive(Default)]
struct CursorTranscriptCache {
    stamp: Option<FileStamp>,
    working: bool,
}

#[derive(Deserialize)]
struct CursorTranscriptEvent<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
}

fn probe_cursor(
    home: &Path,
    root: &Path,
    cache: &mut CursorCache,
    now: u64,
    dismissed_at: u64,
) -> AiToolStatus {
    if !cache.process_sample.is_some_and(|(at, _)| now.saturating_sub(at) < CURSOR_PROCESS_POLL_MS) {
        cache.process_sample = Some((now, cursor_processes()));
    }
    let processes = cache.process_sample.map_or_else(CursorProcesses::default, |(_, p)| p);
    probe_cursor_at(home, root, processes, cache, now, dismissed_at)
}

fn probe_cursor_at(
    home: &Path,
    root: &Path,
    processes: CursorProcesses,
    cache: &mut CursorCache,
    now: u64,
    dismissed_at: u64,
) -> AiToolStatus {
    let mut budget = ScanBudget::new(
        CURSOR_MAX_DIR_ENTRIES_PER_SCAN, CURSOR_MAX_TRANSCRIPTS_PER_SCAN, CURSOR_MAX_TOTAL_BYTES_PER_SCAN,
    );
    probe_cursor_with_budget(home, root, processes, cache, now, dismissed_at, &mut budget)
}

fn probe_cursor_with_budget(
    home: &Path,
    root: &Path,
    processes: CursorProcesses,
    cache: &mut CursorCache,
    now: u64,
    dismissed_at: u64,
    budget: &mut ScanBudget,
) -> AiToolStatus {
    let cold = cache.started_at.is_none();
    let started_at = *cache.started_at.get_or_insert(now);
    let status = cursor_idle_status(home, root, processes);
    let mut just_finished = None;
    let mut newly_unread = None;
    let mut working_at = None;
    let mut waiting_at = None;
    // Rebuild from the two fixed database slots; a store root change cannot
    // accumulate stale database caches.
    let mut previous_dbs = std::mem::take(&mut cache.dbs);
    for (name, running) in [("Grok Build", processes.grok_build), ("Cursor", processes.cursor)] {
        let path = root.join(name).join("User/globalStorage/state.vscdb");
        let Ok(Some(files)) = open_cursor_db_files(&path) else { continue };
        let stamp = files.stamp;
        let mut state = previous_dbs.remove(&path).unwrap_or_default();
        if state.budget_exceeded_stamp != Some(stamp) {
            state.budget_exceeded_stamp = None;
            match read_cursor_db(files, budget, state.stamp) {
                Ok(Some((anchor, snapshot))) => {
                    let (finished, unread) = state.update(anchor, snapshot, now);
                    if finished {
                        just_finished = Some(now);
                    }
                    if unread {
                        newly_unread = Some(now);
                    }
                }
                Err(CursorDbReadError::BudgetExceeded) => state.budget_exceeded_stamp = Some(stamp),
                // A transient failure never updates the last good anchor or snapshot.
                _ => {}
            }
        }
        if let Some(at) = state.running_at {
            if running || state.stamp.map(|anchor| anchor.files) != Some(stamp)
                || now.saturating_sub(at) <= WORKING_STALE_MS
            {
                working_at = working_at.max(Some(at));
            }
        }
        for pending in state.headers.values().filter_map(|h| h.pending_at) {
            waiting_at = waiting_at.max(Some(pending));
        }
        cache.dbs.insert(path, state);
    }

    // Rebuilding from the newest files also evicts old cache entries.
    let mut previous = std::mem::take(&mut cache.transcripts);
    for candidate in recent_session_files(home, SessionLayout::Cursor, budget, |_, _| true) {
        let stamp = candidate.stamp();
        let mut state = previous.remove(&candidate.path).unwrap_or_default();
        let fresh = now.saturating_sub(stamp.mtime_ms) <= ACTIVE_WRITE_WINDOW_SECS * 1000;
        if state.stamp != Some(stamp) {
            let old_len = state.stamp.map_or(0, |s| s.len);
            if cold || stamp.len == 0 || state.stamp.is_none() && stamp.mtime_ms < started_at {
                state.working = false;
                state.stamp = Some(stamp);
            } else if let Some(tail) = read_monitor_tail(candidate.file, stamp.len, budget) {
                let (working, finished) = {
                    let mut events = tail.lines_newest_first().filter_map(|(end, line)| {
                        serde_json::from_slice::<CursorTranscriptEvent<'_>>(line).ok()
                            .map(|event| (end, event.kind == "turn_ended"))
                    });
                    let latest = events.next();
                    let working = fresh && !latest.is_some_and(|(_, ended)| ended);
                    let finished = stamp.len > old_len
                        && now.saturating_sub(stamp.mtime_ms) <= ATTENTION_DONE_TTL_MS
                        && latest.into_iter().chain(events).take_while(|(end, _)| *end > old_len)
                            .any(|(_, ended)| ended);
                    (working, finished)
                };
                drop(tail);
                state.working = working;
                if finished {
                    just_finished = just_finished.max(Some(stamp.mtime_ms.min(now)));
                }
                state.stamp = Some(stamp);
            }
        }
        if state.working && fresh {
            working_at = working_at.max(Some(stamp.mtime_ms.min(now)));
        }
        cache.transcripts.insert(candidate.path, state);
    }

    // A newly finished turn wins over the unread edge; both outlive a working poll.
    let attention = |is_wait, at, detail: &str| CachedAttention { detail: detail.into(), at, is_wait };
    if let Some(at) = just_finished.filter(|at| *at > dismissed_at).or(newly_unread) {
        cache.attention = Some(attention(false, at, "已完成"));
    }
    if let Some(wait) = waiting_at.map(|at| attention(true, at, "待确认"))
        .filter(|a| a.is_alive(now, dismissed_at)) {
        return monitor_status_with_signal(status, "attention", &wait.detail, wait.at);
    }
    if let Some(at) = working_at {
        return monitor_status_with_signal(status, "working", "执行中…", at);
    }
    if let Some(done) = cache.attention.as_ref().filter(|a| a.is_alive(now, dismissed_at)) {
        return monitor_status_with_signal(status, "attention", &done.detail, done.at);
    }
    status
}

#[derive(Default)]
struct GrokCliCache {
    started_at: Option<u64>,
    sessions: HashMap<PathBuf, IncrementalLog<GrokSessionCache>>,
}

#[derive(Default)]
struct GrokSessionCache {
    working: Option<(u64, GrokActivity)>,
    phase_started_at: Option<u64>,
    turn_start: Option<u64>,
    turn_number: Option<u64>,
    session_id: Option<Box<str>>,
    phase_wait_at: Option<u64>,
    pending: Vec<(String, u64)>,
    finished_at: Option<u64>,
    usage: GrokUsageCache,
}

enum GrokActivity {
    Thinking,
    Replying,
    Executing(String),
}

impl GrokActivity {
    fn phase(&self) -> RateState {
        match self {
            Self::Thinking => RateState::Thinking,
            Self::Replying => RateState::Estimating,
            Self::Executing(_) => RateState::Executing,
        }
    }

    fn detail(&self) -> String {
        match self {
            Self::Thinking => "思考中…".into(),
            Self::Replying => "回复中…".into(),
            Self::Executing(tool) if !tool.is_empty() => format!("执行中 · {tool}"),
            Self::Executing(_) => "执行中…".into(),
        }
    }
}

enum GrokEvent {
    TurnStarted { number: Option<u64>, session: Option<Box<str>> },
    FirstToken,
    Working(GrokActivity),
    PermissionPhase,
    PermissionRequested(String),
    PermissionResolved(String),
    TurnEnded,
}

#[derive(Deserialize)]
struct GrokEventFields<'a> {
    ts: &'a str,
    #[serde(rename = "type")]
    kind: &'a str,
    phase: Option<&'a str>,
    turn_number: Option<u64>,
    session_id: Option<&'a str>,
    tool_name: Option<GrokToolName>,
}

struct GrokToolName(String);

impl<'de> Deserialize<'de> for GrokToolName {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct ToolNameVisitor;
        impl serde::de::Visitor<'_> for ToolNameVisitor {
            type Value = GrokToolName;

            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a tool name")
            }

            fn visit_str<E: serde::de::Error>(self, name: &str) -> Result<Self::Value, E> {
                let label = name.bytes()
                    .take_while(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
                    .take(40)
                    .map(char::from)
                    .collect();
                Ok(GrokToolName(label))
            }
        }
        deserializer.deserialize_str(ToolNameVisitor)
    }
}

fn parse_grok_event(line: &[u8]) -> Option<(u64, GrokEvent)> {
    // Serde may decode escapes in structural fields into scratch space. Unknown
    // values are skipped; only a sanitized tool label can become an owned string.
    let fields: GrokEventFields<'_> = serde_json::from_slice(line).ok()?;
    let tool = || fields.tool_name.map_or_else(String::new, |name| name.0);
    let event = match (fields.kind, fields.phase) {
        ("turn_started", _) => GrokEvent::TurnStarted {
            number: fields.turn_number,
            session: fields.session_id.filter(|id| !id.is_empty() && id.len() <= 128).map(Box::from),
        },
        ("first_token", _) => GrokEvent::FirstToken,
        ("loop_started", _)
        | ("phase_changed", Some("waiting_for_model" | "streaming_reasoning")) => {
            GrokEvent::Working(GrokActivity::Thinking)
        }
        ("phase_changed", Some("streaming_text")) => GrokEvent::Working(GrokActivity::Replying),
        ("tool_started" | "tool_completed", _) | ("phase_changed", Some("tool_execution")) => {
            GrokEvent::Working(GrokActivity::Executing(tool()))
        }
        ("phase_changed", Some("permission_prompt")) => GrokEvent::PermissionPhase,
        ("permission_requested", _) => GrokEvent::PermissionRequested(tool()),
        ("permission_resolved", _) => GrokEvent::PermissionResolved(tool()),
        ("turn_ended", _) => GrokEvent::TurnEnded,
        _ => return None,
    };
    Some((crate::token_stats::parse_iso8601_ms(fields.ts)?, event))
}

impl GrokSessionCache {
    fn set_working(&mut self, at: u64, activity: GrokActivity) {
        if self.working.as_ref().is_none_or(|(_, working)| working.phase() != activity.phase()) {
            self.phase_started_at = Some(at);
        }
        self.working = Some((at, activity));
    }

    fn apply(&mut self, at: u64, event: GrokEvent) {
        match event {
            GrokEvent::TurnStarted { number, session } => {
                self.phase_wait_at = None;
                self.pending.clear();
                self.finished_at = None;
                self.turn_start = Some(at);
                self.turn_number = number;
                self.session_id = session;
                self.usage = GrokUsageCache::default();
                self.working = None;
                self.set_working(at, GrokActivity::Thinking);
            }
            GrokEvent::FirstToken => {
                if let Some((seen, _)) = &mut self.working {
                    *seen = at;
                } else {
                    self.set_working(at, GrokActivity::Thinking);
                }
            }
            GrokEvent::Working(activity) => {
                self.phase_wait_at = None;
                self.finished_at = None;
                self.set_working(at, activity);
            }
            GrokEvent::PermissionPhase => {
                self.phase_wait_at.get_or_insert(at);
                self.finished_at = None;
            }
            GrokEvent::PermissionRequested(tool) => {
                self.pending.retain(|(_, requested)| at.saturating_sub(*requested) <= ATTENTION_WAIT_TTL_MS);
                if self.pending.len() == GROK_MAX_PENDING_PER_SESSION {
                    let (oldest, _) = self.pending.iter().enumerate().min_by_key(|(_, (_, at))| *at)
                        .expect("full pending list is nonempty");
                    self.pending.remove(oldest);
                }
                self.pending.push((tool, at));
                self.finished_at = None;
            }
            GrokEvent::PermissionResolved(tool) => {
                if let Some(i) = self.pending.iter().rposition(|(name, _)| tool.is_empty() || *name == tool) {
                    self.pending.remove(i);
                }
                self.phase_wait_at = None;
                self.finished_at = None;
                if self.pending.is_empty() {
                    self.phase_started_at = Some(at);
                }
                self.set_working(at, GrokActivity::Executing(tool));
            }
            GrokEvent::TurnEnded => {
                self.phase_wait_at = None;
                self.pending.clear();
                self.working = None;
                self.finished_at = Some(at);
            }
        }
    }

    fn waiting(&self) -> Option<CachedAttention> {
        let (tool, at) = match self.pending.last() {
            Some((name, at)) => (name.as_str(), *at),
            None => ("", self.phase_wait_at?),
        };
        let detail = if tool.is_empty() { "待确认".into() } else { format!("待确认 · {tool}") };
        Some(CachedAttention { detail, at, is_wait: true })
    }
}

fn grok_idle_status(home: &Path) -> AiToolStatus {
    let installed = ReadDirHandle::open(&home.join(".grok")).is_ok()
        || find_in_path(&["grok", "grok.exe"]).is_some();
    local_monitor_status("grok", "Grok CLI", installed)
}

#[cfg(test)]
fn probe_grok_cli(
    home: &Path,
    cache: &mut GrokCliCache,
    now: u64,
    dismissed_at: u64,
) -> AiToolStatus {
    probe_grok_with_budget(
        home, cache, now, dismissed_at,
        &mut ScanBudget::new(GROK_MAX_DIR_ENTRIES_PER_SCAN, GROK_MAX_FILES_PER_SCAN, GROK_MAX_TOTAL_BYTES_PER_SCAN),
    )
}

fn probe_grok_with_budget(
    home: &Path,
    cache: &mut GrokCliCache,
    now: u64,
    dismissed_at: u64,
    budget: &mut ScanBudget,
) -> AiToolStatus {
    let cold = cache.started_at.is_none();
    let started_at = *cache.started_at.get_or_insert(now);
    let mut previous = std::mem::take(&mut cache.sessions);
    let mut dirs = HashMap::new();

    for candidate in grok_session_files(home, "events.jsonl", budget, |modified, _| {
        modified.duration_since(UNIX_EPOCH).is_ok_and(|t| now.saturating_sub(t.as_millis() as u64) <= ORCA_ACTIVITY_WINDOW_MS)
    }) {
        let mut log = previous.remove(&candidate.path).unwrap_or_default();
        let ready = log.update(candidate.file, budget, |session, bytes| {
            if let Some((at, event)) = parse_grok_event(bytes) {
                if at >= started_at.saturating_sub(ORCA_ACTIVITY_WINDOW_MS) && at <= now.saturating_add(10_000) {
                    session.apply(at.min(now), event);
                }
            }
        });
        if ready {
            if let Some(dir) = candidate.grok_events_dir {
                dirs.insert(candidate.path.clone(), dir);
            }
        }
        cache.sessions.insert(candidate.path, log);
    }

    let status = grok_idle_status(home);
    if let Some(wait) = cache.sessions.iter().filter(|(path, _)| dirs.contains_key(*path))
        .filter_map(|(_, log)| log.summary.waiting())
        .filter(|a| !cold && a.at > started_at && a.is_alive(now, dismissed_at)).max_by_key(|a| a.at) {
        return monitor_status_with_signal(status, "attention", &wait.detail, wait.at);
    }
    if let Some(((at, activity), phase_started_at)) = cache.sessions.iter()
        .filter(|(path, _)| dirs.contains_key(*path)).map(|(_, log)| &log.summary)
        .filter(|s| s.pending.is_empty() && s.phase_wait_at.is_none())
        .filter_map(|s| Some((s.working.as_ref()?, s.phase_started_at)))
        .filter(|((at, _), _)| !cold && *at > started_at && now.saturating_sub(*at) <= WORKING_STALE_MS)
        .max_by_key(|((at, _), _)| *at) {
        let mut status = monitor_status_with_signal(status, "working", &activity.detail(), *at);
        status.throughput = Some(LiveTokenRate::phase(activity.phase(), phase_started_at));
        return status;
    }
    if let Some((at, dir, _, session)) = cache.sessions.iter_mut()
        .filter_map(|(path, log)| Some((log.summary.finished_at?, dirs.get(path)?, path, &mut log.summary)))
        .max_by(|a, b| (a.0, a.2).cmp(&(b.0, b.2))) {
        let done = CachedAttention { detail: "已完成".into(), at, is_wait: false };
        if !cold && at > started_at && done.is_alive(now, dismissed_at) {
            let mut status = monitor_status_with_signal(status, "attention", &done.detail, done.at);
            let turn = GrokTurn { number: session.turn_number, session_id: session.session_id.as_deref(),
                started_at: session.turn_start, ended_at: at };
            status.throughput = Some(session.usage.completed(dir, turn, now, budget));
            return status;
        }
    }
    status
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
                out.detail = cache.agy_rate_conv.as_ref()
                    .and_then(|id| cache.agy_running_ids.get(id))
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

#[cfg(test)]
fn probe_antigravity(home: &Path, cache: &mut MonitorCache, now: u64, skip_orca_sessions: bool) -> AiToolStatus {
    probe_antigravity_with_budget(home, cache, now, skip_orca_sessions, &mut ScanBudget::live())
}

fn probe_antigravity_with_budget(
    home: &Path,
    cache: &mut MonitorCache,
    now: u64,
    skip_orca_sessions: bool,
    budget: &mut ScanBudget,
) -> AiToolStatus {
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
    if stamp == cache.agy_stamp && cache.agy_skip_orca == Some(skip_orca_sessions) && cache.initialized {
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
    let mut primary_running = None;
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
            let waiting = up.contains("WAIT") || up.contains("APPROV") || up.contains("PENDING") || up.contains("ASK");
            let running = up.contains("RUNNING") || nfi != 0;
            if (!waiting && !running) || (skip_orca_sessions && crate::token_stats::orca_owns_conversation(home, &id, budget)) {
                continue;
            }
            if waiting {
                if waiting_item.is_none() {
                    waiting_item = Some((id, title, preview));
                }
            } else {
                let msg = clean_snippet(first_non_empty(&preview, &title), 44);
                if primary_running.is_none() {
                    primary_running = Some(id.clone());
                }
                running_now.insert(id, msg);
            }
        }
    }

    cache.agy_stamp = stamp;
    cache.agy_skip_orca = Some(skip_orca_sessions);

    if let Some((wid, wt, wp)) = waiting_item {
        let snippet = clean_snippet(first_non_empty(&wp, &wt), 44);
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
        if cache.agy_rate_conv.as_deref() != Some(&wid) {
            cache.agy_phase_started_at = None;
        }
        cache.agy_rate_conv = Some(wid);
    } else if let Some(primary) = primary_running {
        if cache.agy_rate_conv.as_deref() != Some(&primary) || cache.agy_attention.is_some() {
            cache.agy_phase_started_at = Some(now);
        }
        cache.agy_working_seen_ms = now;
        cache.agy_attention = None;
        out.state = "working".into();
        out.detail = running_now.get(&primary)
            .map(|t| {
                let s = short_label(t, 44);
                if s.is_empty() { "执行中…".into() } else { format!("执行中 · {s}") }
            })
            .unwrap_or_else(|| "执行中…".into());
        out.updated_at = cache.agy_working_seen_ms;
        cache.agy_rate_conv = Some(primary);
    } else if cache.initialized {
        // 检查先前 running 的对话是否刚刚结束
        let finished = cache.agy_rate_conv.as_ref().and_then(|id| cache.agy_running_ids.get_key_value(id))
            .or_else(|| cache.agy_running_ids.iter().min_by_key(|(id, _)| *id));
        if let Some((fid, prev_msg)) = finished {
            let snippet = clean_snippet(prev_msg, 44);
            if cache.agy_rate_conv.as_deref() != Some(fid) {
                cache.agy_phase_started_at = None;
            }
            cache.agy_rate_conv = Some(fid.clone());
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

fn cli_status(
    mut out: AiToolStatus, snapshot: Option<CliRateSnapshot>, cache: &MonitorCache, now: u64,
) -> AiToolStatus {
    let Some(s) = snapshot.filter(|s| s.at != 0) else { return out };
    let age = now.saturating_sub(s.at);
    let since = cache.cli_baseline_at.unwrap_or(now);
    let dismissed = cache.dismissed.get(&out.id).copied().unwrap_or(0);
    // An open log can go silent while the model or a tool is still running.
    // Silence alone must not generate a completed notification.
    let (state, prefix) = if s.ended {
        if !cache.initialized || s.at < since || s.at <= dismissed || age > ATTENTION_DONE_TTL_MS {
            return out;
        }
        ("attention", if out.id == "claude" { "已回复" } else { "已完成" })
    } else {
        let already_working = cache.prev_state.get(&out.id).is_some_and(|state| state == "working");
        if age > WORKING_STALE_MS || (s.at < since && !already_working && age > ACTIVE_WRITE_WINDOW_SECS * 1000) {
            return out;
        }
        let prefix = match s.rate.rate_state {
            RateState::Thinking => "思考中",
            RateState::Executing => "执行中",
            RateState::Streaming => "回复中",
            _ => "运行中",
        };
        ("working", prefix)
    };
    out.state = state.into();
    out.detail = if !s.snippet.is_empty() {
        format!("{prefix} · {}", s.snippet)
    } else if state == "working" {
        format!("{prefix}…")
    } else {
        prefix.into()
    };
    out.updated_at = s.at;
    out.throughput = Some(s.rate);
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

fn probe_codex(home: &Path, cache: &mut MonitorCache, now: u64, budget: &mut ScanBudget) -> AiToolStatus {
    let codex_dir = home.join(".codex");
    let global_state = codex_dir.join(".codex-global-state.json");
    let chatgpt_app = Path::new("/Applications/ChatGPT.app").exists() || codex_dir.exists();
    let out = local_monitor_status("codex", "Codex", chatgpt_app);

    // 1. 检测 ~/.codex/.codex-global-state.json 未读数量增加
    if let Some(gs_stamp) = file_stamp(&global_state) {
        if gs_stamp != cache.codex_unread_stamp {
            cache.codex_unread_stamp = gs_stamp;
            if let Some(cnt) = count_codex_unread(&global_state) {
                if !cache.initialized {
                    cache.codex_unread_baseline = cnt;
                } else if cnt > cache.codex_unread_baseline {
                    cache.codex_unread_baseline = cnt;
                    cache.codex_unread_at = now;
                } else {
                    cache.codex_unread_baseline = cnt;
                }
            }
        }
    }

    let snapshot = cache.rates.codex(home, now, budget);
    let mut out = cli_status(out, snapshot, cache, now);
    let unread = cache.codex_unread_at;
    if out.state == "idle" && unread > cache.dismissed.get("codex").copied().unwrap_or(0)
        && now.saturating_sub(unread) <= ATTENTION_DONE_TTL_MS
    {
        out = monitor_status_with_signal(out, "attention", "有新回复", unread);
    }
    out
}

fn trae_agent_paths(_home: &Path) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "macos")]
    {
        let app_sup = _home.join("Library").join("Application Support");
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

fn saman_data_dirs(_home: &Path, product_dir: &str) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "macos")]
    {
        dirs.push(_home.join("Library").join("Application Support").join(product_dir));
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
        let _ = product_dir;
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

fn dsh_installed(_home: &Path, dsh_dir: &Path) -> bool {
    if dsh_dir.exists() {
        return true;
    }
    #[cfg(target_os = "macos")]
    {
        if Path::new("/Applications/DeepSeek Harness.app").exists()
            || _home.join("Applications").join("DeepSeek Harness.app").exists()
            || _home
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

fn devin_acp_dirs(_home: &Path) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "macos")]
    {
        dirs.push(
            _home.join("Library")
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
        dirs.push(_home.join(".config").join("Devin").join("User").join("acp-messages"));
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

fn orca_data_dirs(home: &Path) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "macos")]
    {
        dirs.push(home.join("Library").join("Application Support").join("orca"));
        dirs.push(home.join(".orca"));
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(ad) = appdata_dir() {
            dirs.push(ad.join("orca"));
        }
        if let Some(lad) = local_appdata_dir() {
            dirs.push(lad.join("orca"));
        }
        dirs.push(home.join("AppData").join("Roaming").join("orca"));
        dirs.push(home.join("AppData").join("Local").join("orca"));
        dirs.push(home.join(".orca"));
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME").filter(|s| !s.is_empty()) {
            dirs.push(PathBuf::from(xdg).join("orca"));
        }
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME").filter(|s| !s.is_empty()) {
            dirs.push(PathBuf::from(xdg).join("orca"));
        }
        dirs.push(home.join(".config").join("orca"));
        dirs.push(home.join(".local").join("share").join("orca"));
        dirs.push(home.join(".orca"));
    }
    let mut uniq = Vec::with_capacity(dirs.len());
    for d in dirs {
        if !uniq.contains(&d) {
            uniq.push(d);
        }
    }
    uniq
}

fn find_in_path(names: &[&str]) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        for name in names {
            let cand = dir.join(name);
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    None
}

fn find_orca_cli(home: &Path) -> Option<PathBuf> {
    if let Some(env_cmd) = std::env::var_os("ORCA_CLI_COMMAND").filter(|s| !s.is_empty()) {
        let p = PathBuf::from(env_cmd);
        if p.is_file() {
            return Some(p);
        }
    }

    #[cfg(target_os = "macos")]
    {
        let candidates = [
            PathBuf::from("/Applications/Orca.app/Contents/Resources/bin/orca"),
            home.join("Applications")
                .join("Orca.app")
                .join("Contents")
                .join("Resources")
                .join("bin")
                .join("orca"),
            PathBuf::from("/usr/local/bin/orca"),
            PathBuf::from("/opt/homebrew/bin/orca"),
            home.join(".local").join("bin").join("orca"),
        ];
        for p in candidates {
            if p.is_file() {
                return Some(p);
            }
        }
        find_in_path(&["orca"])
    }

    #[cfg(target_os = "windows")]
    {
        let mut candidates = Vec::new();
        if let Some(lad) = local_appdata_dir() {
            candidates.push(lad.join("Programs").join("Orca").join("resources").join("bin").join("orca.exe"));
            candidates.push(lad.join("Programs").join("Orca").join("resources").join("bin").join("orca.cmd"));
            candidates.push(lad.join("Orca").join("resources").join("bin").join("orca.exe"));
        }
        if let Some(pf) = std::env::var_os("ProgramFiles").filter(|s| !s.is_empty()) {
            candidates.push(PathBuf::from(pf).join("Orca").join("resources").join("bin").join("orca.exe"));
        }
        candidates.push(home.join(".local").join("bin").join("orca.exe"));
        for p in candidates {
            if p.is_file() {
                return Some(p);
            }
        }
        find_in_path(&["orca.exe", "orca.cmd"])
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        // Linux 上绝不调用裸 `orca`（通常是 GNOME 屏幕阅读器 /usr/bin/orca），仅查找 `orca-ide`
        let candidates = [
            home.join(".local").join("bin").join("orca-ide"),
            PathBuf::from("/usr/local/bin/orca-ide"),
            PathBuf::from("/opt/Orca/resources/bin/orca-ide"),
        ];
        for p in candidates {
            if p.is_file() {
                return Some(p);
            }
        }
        find_in_path(&["orca-ide"])
    }
}

fn orca_is_installed_at(home: &Path, data_dirs: &[PathBuf], cli_path: Option<&Path>) -> bool {
    if cli_path.is_some() || data_dirs.iter().any(|d| d.exists()) {
        return true;
    }
    #[cfg(target_os = "macos")]
    {
        if Path::new("/Applications/Orca.app").exists()
            || home.join("Applications").join("Orca.app").exists()
        {
            return true;
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = home;
    false
}

/// 仅通过目录项元数据 mtime/len 计算 Orca 活跃指纹（绝不打开或读取内部私有文件）。
fn orca_activity_stamp(data_dirs: &[PathBuf]) -> Option<FileStamp> {
    let mut max_mt = 0u64;
    let mut total_len = 0u64;
    let mut any = false;

    for dir in data_dirs {
        if !dir.is_dir() {
            continue;
        }
        if let Some(st) = file_stamp(dir) {
            any = true;
            max_mt = max_mt.max(st.mtime_ms);
            total_len = total_len.saturating_add(st.len);
        }
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if let Ok(meta) = entry.metadata() {
                    let mt = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as u64)
                        .unwrap_or(0);
                    any = true;
                    max_mt = max_mt.max(mt);
                    total_len = total_len.saturating_add(meta.len());
                }
                if entry.file_name().to_string_lossy() == "agy-sessions" && p.is_dir() {
                    if let Ok(sessions) = fs::read_dir(&p) {
                        for sess in sessions.flatten() {
                            if let Ok(meta) = sess.metadata() {
                                let mt = meta
                                    .modified()
                                    .ok()
                                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                                    .map(|d| d.as_millis() as u64)
                                    .unwrap_or(0);
                                any = true;
                                max_mt = max_mt.max(mt);
                                total_len = total_len.saturating_add(meta.len());
                            }
                        }
                    }
                }
            }
        }
    }

    if any {
        Some(FileStamp {
            mtime_ms: max_mt,
            len: total_len,
        })
    } else {
        None
    }
}

/// 以严格只读方式执行公开 CLI 并带硬超时与防管道阻塞保护；Windows 下强制 CREATE_NO_WINDOW。
fn run_readonly_cli_with_timeout(program: &Path, args: &[&str], timeout: Duration) -> Option<String> {
    String::from_utf8(run_readonly_cli_bytes_with_timeout(program, args, timeout)?).ok()
}

fn run_readonly_cli_bytes_with_timeout(
    program: &Path,
    args: &[&str],
    timeout: Duration,
) -> Option<Vec<u8>> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        // 清理可能从调试终端继承的 Orca Agent 会话上下文，确保始终以普通本地只读调用方身份查询
        .env_remove("ORCA_AGENT_SESSION_ID")
        .env_remove("ORCA_TERMINAL_HANDLE")
        .env_remove("ORCA_STRUCTURED_SESSION")
        .env_remove("ORCA_AGENT_SESSION_SPAWN_TOKEN");

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd.spawn().ok()?;
    let stdout = child.stdout.take()?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = Vec::with_capacity(16 * 1024);
        let mut limited = stdout.take(ORCA_MAX_CLI_BYTES);
        let _ = limited.read_to_end(&mut buf);
        let _ = tx.send(buf);
    });

    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                return rx.recv_timeout(Duration::from_millis(250)).ok();
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

fn is_orca_waiting_state(raw: &str) -> bool {
    let low = raw.trim().to_ascii_lowercase();
    if low.is_empty() {
        return false;
    }
    matches!(
        low.as_str(),
        "waiting"
            | "waiting_for_input"
            | "waiting-for-input"
            | "needs_input"
            | "needs-input"
            | "needs_you"
            | "needs-you"
            | "needs you"
            | "needs_approval"
            | "needs-approval"
            | "awaiting_approval"
            | "awaiting-approval"
            | "approval"
            | "permission"
            | "confirm"
            | "question"
            | "blocked"
    ) || low.contains("wait")
        || low.contains("approv")
        || low.contains("needs_you")
        || low.contains("needs-you")
        || low.contains("needs_input")
        || low.contains("needs-input")
        || low.contains("permission")
        || low.contains("confirm")
}

fn is_orca_working_state(raw: &str) -> bool {
    let low = raw.trim().to_ascii_lowercase();
    if low.is_empty() || is_orca_waiting_state(&low) {
        return false;
    }
    matches!(
        low.as_str(),
        "working" | "running" | "streaming" | "in_progress" | "in-progress" | "busy" | "starting" | "active" | "executing"
    ) || low.contains("work")
        || low.contains("run")
        || low.contains("stream")
}

fn is_orca_needs_you_status(raw: &str) -> bool {
    let low = raw.trim().to_ascii_lowercase();
    matches!(low.as_str(), "needs_you" | "needs-you" | "needs you")
}

fn extract_orca_question_text(v: &serde_json::Value) -> String {
    if let Some(s) = v.get("question").and_then(|x| x.as_str()) {
        let c = clean_snippet(s, 40);
        if !c.is_empty() {
            return c;
        }
    }
    if let Some(q) = v.get("question").and_then(|x| x.as_object()) {
        for key in ["text", "prompt", "question", "title"] {
            if let Some(s) = q.get(key).and_then(|x| x.as_str()) {
                let c = clean_snippet(s, 40);
                if !c.is_empty() {
                    return c;
                }
            }
        }
    }
    String::new()
}

fn parse_orca_worktree_ps(raw: &str) -> Option<OrcaPsSnapshot> {
    let v: serde_json::Value = serde_json::from_str(raw).ok()?;
    if v.get("ok").and_then(|x| x.as_bool()) == Some(false) {
        return None;
    }
    let worktrees = v
        .pointer("/result/worktrees")
        .or_else(|| v.get("worktrees"))?
        .as_array()?;

    let mut snap = OrcaPsSnapshot::default();
    let mut seen_bots = HashSet::new();

    for (wt_idx, wt) in worktrees.iter().enumerate() {
        if wt.get("isArchived").and_then(|x| x.as_bool()) == Some(true) {
            continue;
        }

        let wt_id = wt
            .get("worktreeId")
            .and_then(|x| x.as_str())
            .or_else(|| wt.pointer("/identity/key").and_then(|x| x.as_str()))
            .or_else(|| wt.get("path").and_then(|x| x.as_str()))
            .or_else(|| wt.get("displayName").and_then(|x| x.as_str()))
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("wt:{wt_idx}"));

        let wt_name = wt
            .get("displayName")
            .and_then(|x| x.as_str())
            .filter(|s| !s.trim().is_empty())
            .or_else(|| wt.get("bot").and_then(|x| x.as_str()).filter(|s| !s.trim().is_empty()))
            .or_else(|| wt.get("repo").and_then(|x| x.as_str()).filter(|s| !s.trim().is_empty()))
            .map(|s| clean_snippet(s, 24))
            .unwrap_or_default();

        if let Some(bot_name) = wt.get("bot").and_then(|x| x.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty()) {
            if seen_bots.insert(bot_name.to_string()) {
                snap.active_bots.push(bot_name.to_string());
            }
        }

        let wt_last_act = wt.get("lastActivityAt").and_then(|x| x.as_u64()).unwrap_or(0);
        let wt_unread = wt.get("unread").and_then(|x| x.as_bool()).unwrap_or(false);
        let wt_status = wt.get("status").and_then(|x| x.as_str()).unwrap_or("");
        let wt_sidebar = wt.get("sidebarStatus").and_then(|x| x.as_str()).unwrap_or("");
        let wt_verdict = wt.get("terminalVerdict").and_then(|x| x.as_str()).unwrap_or("");

        // 直接从 linkedItems 提取可能存在的 Needs you 待拍板项（零额外子进程）
        if let Some(linked) = wt.get("linkedItems").and_then(|x| x.as_array()) {
            for (i_idx, item) in linked.iter().enumerate() {
                let st = item.get("status").and_then(|x| x.as_str()).unwrap_or("");
                if is_orca_needs_you_status(st) {
                    let uid = item
                        .get("uid")
                        .and_then(|x| x.as_str())
                        .map(|s| s.to_string())
                        .or_else(|| item.get("number").and_then(|x| x.as_u64()).map(|n| format!("item:{n}")))
                        .unwrap_or_else(|| format!("{wt_id}:item:{i_idx}"));
                    let q_txt = extract_orca_question_text(item);
                    let title = if !q_txt.is_empty() {
                        q_txt
                    } else {
                        item.get("title")
                            .and_then(|x| x.as_str())
                            .map(|s| clean_snippet(s, 40))
                            .filter(|s| !s.is_empty())
                            .unwrap_or_else(|| wt_name.clone())
                    };
                    let upd = item
                        .get("updatedAt")
                        .and_then(|x| x.as_u64())
                        .or_else(|| item.get("lastActivityAt").and_then(|x| x.as_u64()))
                        .unwrap_or(wt_last_act);
                    snap.needs_you_items.push(OrcaNeedsYouItem {
                        key: format!("item:{uid}:{title}"),
                        title,
                        updated_at: upd,
                    });
                }
            }
        }

        let agents = wt.get("agents").and_then(|x| x.as_array());
        if let Some(agents) = agents.filter(|a| !a.is_empty()) {
            let mut matched_any_state = false;
            for (ag_idx, ag) in agents.iter().enumerate() {
                let session_id = ag.get("orcaSessionId").and_then(|x| x.as_str());
                let ag_key = session_id
                    .or_else(|| ag.get("paneKey").and_then(|x| x.as_str()))
                    .or_else(|| ag.get("address").and_then(|x| x.as_str()))
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("{wt_id}#ag{ag_idx}"));

                let ag_state = ag.get("state").and_then(|x| x.as_str()).unwrap_or("");
                let main_state = ag.pointer("/mainAgent/state").and_then(|x| x.as_str()).unwrap_or("");
                let act_status = ag.pointer("/activity/status").and_then(|x| x.as_str()).unwrap_or("");
                let wait_verdict = ag
                    .pointer("/agentWait/verdict")
                    .and_then(|x| x.as_str())
                    .or_else(|| ag.get("waitVerdict").and_then(|x| x.as_str()))
                    .unwrap_or("");

                let is_waiting = is_orca_waiting_state(ag_state)
                    || is_orca_waiting_state(main_state)
                    || is_orca_waiting_state(act_status)
                    || is_orca_waiting_state(wait_verdict)
                    || is_orca_waiting_state(wt_verdict);

                let is_working = !is_waiting
                    && (is_orca_working_state(ag_state)
                        || is_orca_working_state(main_state)
                        || is_orca_working_state(act_status));

                let ag_updated = [
                    ag.get("updatedAt").and_then(|x| x.as_u64()).unwrap_or(0),
                    ag.get("stateStartedAt").and_then(|x| x.as_u64()).unwrap_or(0),
                    ag.pointer("/activity/sortAt").and_then(|x| x.as_u64()).unwrap_or(0),
                    wt_last_act,
                ]
                .into_iter()
                .max()
                .unwrap_or(0);

                let title_candidate = [
                    ag.get("taskTitle").and_then(|x| x.as_str()),
                    ag.get("displayName").and_then(|x| x.as_str()),
                    ag.pointer("/activity/title").and_then(|x| x.as_str()),
                    ag.get("conversationName").and_then(|x| x.as_str()),
                ]
                .into_iter()
                .flatten()
                .map(|s| clean_snippet(s, 36))
                .find(|s| !s.is_empty())
                .unwrap_or_default();

                let reply_candidate = ag
                    .get("lastAssistantMessage")
                    .and_then(|x| x.as_str())
                    .map(|s| clean_snippet(s, 36))
                    .unwrap_or_default();

                let wait_candidate = {
                    let q = extract_orca_question_text(ag);
                    if !q.is_empty() {
                        q
                    } else if let Some(r) = ag.get("waitReason").and_then(|x| x.as_str()).map(|s| clean_snippet(s, 36)).filter(|s| !s.is_empty()) {
                        r
                    } else {
                        title_candidate.clone()
                    }
                };

                let act_listed = ag.pointer("/activity/listed").and_then(|x| x.as_bool()).unwrap_or(true);
                let ag_unread = ag.pointer("/activity/unread").and_then(|x| x.as_bool()).unwrap_or(false);
                let rate_target = session_id.filter(|id| !id.is_empty()).and_then(|id| {
                    let is_local = wt.get("hostId").and_then(|x| x.as_str()).is_none_or(|host| host == "local");
                    let is_agy = matches!(ag.get("agentType").and_then(|x| x.as_str()),
                        Some("antigravity" | "agy" | "antigravity-cli"));
                    (is_local && is_agy).then(|| OrcaRateTarget {
                        session: id.into(),
                        started_at: ag.pointer("/mainAgent/stateStartedAt").or_else(|| ag.get("stateStartedAt"))
                            .and_then(|x| x.as_u64()).filter(|at| *at > 0),
                    })
                });

                if is_waiting {
                    matched_any_state = true;
                    snap.waiting.push((
                        ag_key,
                        OrcaSessionBrief {
                            workspace: wt_name.clone(),
                            summary: wait_candidate,
                            updated_at: ag_updated,
                            rate_target,
                        },
                    ));
                } else if is_working {
                    matched_any_state = true;
                    snap.working.push((
                        ag_key,
                        OrcaSessionBrief {
                            workspace: wt_name.clone(),
                            summary: title_candidate,
                            updated_at: ag_updated,
                            rate_target,
                        },
                    ));
                } else if (ag_unread && act_listed) || wt_unread {
                    snap.unread_done.push((
                        ag_key,
                        OrcaSessionBrief {
                            workspace: wt_name.clone(),
                            summary: first_non_empty(&reply_candidate, &title_candidate).to_string(),
                            updated_at: ag_updated,
                            rate_target,
                        },
                    ));
                }
            }
            // 若 worktree 自身标记为 waiting/working 但 agents 未给出状态，做兜底
            if !matched_any_state {
                let preview = wt
                    .get("preview")
                    .and_then(|x| x.as_str())
                    .map(|s| clean_snippet(s, 36))
                    .unwrap_or_default();
                if is_orca_waiting_state(wt_status) || is_orca_waiting_state(wt_sidebar) || is_orca_waiting_state(wt_verdict) {
                    snap.waiting.push((
                        wt_id,
                        OrcaSessionBrief {
                            workspace: wt_name,
                            summary: preview,
                            updated_at: wt_last_act,
                            rate_target: None,
                        },
                    ));
                } else if is_orca_working_state(wt_status) || is_orca_working_state(wt_sidebar) {
                    snap.working.push((
                        wt_id,
                        OrcaSessionBrief {
                            workspace: wt_name,
                            summary: preview,
                            updated_at: wt_last_act,
                            rate_target: None,
                        },
                    ));
                }
            }
        } else {
            let preview = wt
                .get("preview")
                .and_then(|x| x.as_str())
                .map(|s| clean_snippet(s, 36))
                .unwrap_or_default();
            if is_orca_waiting_state(wt_status) || is_orca_waiting_state(wt_sidebar) || is_orca_waiting_state(wt_verdict) {
                snap.waiting.push((
                    wt_id,
                    OrcaSessionBrief {
                        workspace: wt_name,
                        summary: preview,
                        updated_at: wt_last_act,
                        rate_target: None,
                    },
                ));
            } else if is_orca_working_state(wt_status) || is_orca_working_state(wt_sidebar) {
                snap.working.push((
                    wt_id,
                    OrcaSessionBrief {
                        workspace: wt_name,
                        summary: preview,
                        updated_at: wt_last_act,
                        rate_target: None,
                    },
                ));
            } else if wt_unread {
                snap.unread_done.push((
                    wt_id,
                    OrcaSessionBrief {
                        workspace: wt_name,
                        summary: preview,
                        updated_at: wt_last_act,
                        rate_target: None,
                    },
                ));
            }
        }
    }

    let sort_sessions = |list: &mut Vec<(String, OrcaSessionBrief)>| {
        list.sort_by(|a, b| {
            b.1.updated_at
                .cmp(&a.1.updated_at)
                .then_with(|| a.1.workspace.cmp(&b.1.workspace))
                .then_with(|| a.0.cmp(&b.0))
        });
    };
    sort_sessions(&mut snap.working);
    sort_sessions(&mut snap.waiting);
    sort_sessions(&mut snap.unread_done);
    snap.needs_you_items.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.title.cmp(&b.title))
            .then_with(|| a.key.cmp(&b.key))
    });

    Some(snap)
}

fn parse_orca_bot_items(raw: &str) -> Option<Vec<OrcaNeedsYouItem>> {
    let v: serde_json::Value = serde_json::from_str(raw).ok()?;
    if v.get("ok").and_then(|x| x.as_bool()) == Some(false) {
        return None;
    }
    let items = v
        .pointer("/result/items")
        .or_else(|| v.get("items"))?
        .as_array()?;
    let bot_name = v
        .pointer("/result/botName")
        .and_then(|x| x.as_str())
        .map(|s| clean_snippet(s, 20))
        .unwrap_or_default();

    let mut out = Vec::new();
    for (idx, item) in items.iter().enumerate() {
        let st = item.get("status").and_then(|x| x.as_str()).unwrap_or("");
        if !is_orca_needs_you_status(st) {
            continue;
        }
        let uid = item
            .get("uid")
            .and_then(|x| x.as_str())
            .map(|s| s.to_string())
            .or_else(|| item.get("number").and_then(|x| x.as_u64()).map(|n| format!("num:{n}")))
            .unwrap_or_else(|| format!("bot-item:{idx}"));
        let q = extract_orca_question_text(item);
        let title = if !q.is_empty() {
            q
        } else {
            item.get("title")
                .and_then(|x| x.as_str())
                .map(|s| clean_snippet(s, 40))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| bot_name.clone())
        };
        let upd = item
            .get("updatedAt")
            .and_then(|x| x.as_u64())
            .or_else(|| item.get("lastActivityAt").and_then(|x| x.as_u64()))
            .or_else(|| item.get("createdAt").and_then(|x| x.as_u64()))
            .unwrap_or(0);
        out.push(OrcaNeedsYouItem {
            key: format!("bot:{uid}:{title}"),
            title,
            updated_at: upd,
        });
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| a.key.cmp(&b.key)));
    Some(out)
}

fn format_orca_working_detail(working: &[(String, OrcaSessionBrief)]) -> String {
    if working.is_empty() {
        return "运行中…".into();
    }
    let primary = &working[0].1;
    let ws = primary.workspace.trim();
    let sum = primary.summary.trim();
    if working.len() >= 2 {
        let label = first_non_empty(ws, sum);
        if label.is_empty() {
            format!("运行中 ({})", working.len())
        } else {
            short_label(&format!("运行中 ({}) · {label}", working.len()), 48)
        }
    } else if !ws.is_empty() && !sum.is_empty() && ws != sum {
        short_label(&format!("{ws} · {sum}"), 48)
    } else if !ws.is_empty() {
        short_label(&format!("运行中 · {ws}"), 48)
    } else if !sum.is_empty() {
        short_label(&format!("运行中 · {sum}"), 48)
    } else {
        "运行中…".into()
    }
}

fn cached_orca_status(
    oc: &mut OrcaCache,
    now: u64,
    dismissed_at: u64,
    mut out: AiToolStatus,
) -> AiToolStatus {
    if let Some(attn) = &oc.attention {
        let wait_ok = !attn.is_wait
            || (!oc.last_wait_sig.is_empty() && oc.last_wait_sig != oc.dismissed_wait_sig);
        if wait_ok && attn.is_alive(now, dismissed_at) {
            out.state = "attention".into();
            out.detail = attn.detail.clone();
            out.updated_at = attn.at;
            return out;
        }
        if !attn.is_alive(now, dismissed_at) {
            oc.attention = None;
            oc.attention_rate = None;
        }
    }
    if !oc.working_sessions.is_empty() {
        if now.saturating_sub(oc.working_seen_ms) <= WORKING_STALE_MS {
            out.state = "working".into();
            out.detail = if oc.working_detail.is_empty() {
                "运行中…".into()
            } else {
                oc.working_detail.clone()
            };
            out.updated_at = oc.working_seen_ms;
            return out;
        }
        oc.working_sessions.clear();
        oc.working_detail.clear();
        oc.working_rate = None;
    }
    out
}

fn apply_orca_snapshot(
    snap: OrcaPsSnapshot,
    bot_needs_you: &[OrcaNeedsYouItem],
    oc: &mut OrcaCache,
    dismissed_at: u64,
    initialized: bool,
    now: u64,
    mut out: AiToolStatus,
) -> AiToolStatus {
    // 汇总所有待确认项（Needs you + waiting 会话），按 key 去重
    let mut wait_entries: Vec<(String, String, u64)> = Vec::new();
    let mut wait_seen = HashSet::new();
    for item in snap.needs_you_items.iter().chain(bot_needs_you.iter()) {
        if wait_seen.insert(item.key.clone()) {
            wait_entries.push((item.key.clone(), item.title.clone(), item.updated_at));
        }
    }
    for (k, brief) in &snap.waiting {
        let wk = format!("wait:{k}");
        if wait_seen.insert(wk.clone()) {
            let label = first_non_empty(&brief.summary, &brief.workspace).to_string();
            wait_entries.push((wk, label, brief.updated_at));
        }
    }
    wait_entries.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| a.0.cmp(&b.0)));

    let mut sig_keys: Vec<&str> = wait_entries.iter().map(|(k, _, _)| k.as_str()).collect();
    sig_keys.sort_unstable();
    let wait_sig = sig_keys.join(",");

    let working_map: HashMap<String, OrcaSessionBrief> = snap.working.iter().cloned().collect();
    oc.working_rate = snap.working.first().and_then(|(_, brief)| brief.rate_target.clone());
    let waiting_keys: HashSet<String> = snap.waiting.iter().map(|(k, _)| k.clone()).collect();

    if !initialized {
        // 启动首轮建基线：记录历史未读与历史待确认，绝不产生启动误报；当前正在运行的任务立即可见
        for (k, brief) in &snap.unread_done {
            oc.seen_unread.insert(k.clone(), brief.updated_at);
        }
        oc.working_sessions = working_map;
        oc.last_wait_sig = wait_sig.clone();
        oc.dismissed_wait_sig = wait_sig;
        if !snap.working.is_empty() {
            oc.working_seen_ms = now;
            oc.working_detail = format_orca_working_detail(&snap.working);
            out.state = "working".into();
            out.detail = oc.working_detail.clone();
            out.updated_at = now;
        }
        return out;
    }

    // 1) 捕捉 working -> idle/done 的刚完工任务
    let mut just_finished: Vec<(String, OrcaSessionBrief)> = Vec::new();
    for (prev_k, prev_brief) in &oc.working_sessions {
        if !working_map.contains_key(prev_k) && !waiting_keys.contains(prev_k) {
            just_finished.push((prev_k.clone(), prev_brief.clone()));
        }
    }
    just_finished.sort_by(|a, b| {
        b.1.updated_at
            .cmp(&a.1.updated_at)
            .then_with(|| a.1.workspace.cmp(&b.1.workspace))
    });
    let finished_keys: HashSet<String> = just_finished.iter().map(|(k, _)| k.clone()).collect();

    // 2) 捕捉新出现的 unread 回复（排除刚完工已计入的会话，并相对基线防重复弹）
    let mut newly_unread: Vec<(String, OrcaSessionBrief)> = Vec::new();
    for (k, brief) in &snap.unread_done {
        let is_new = match oc.seen_unread.get(k) {
            None => true,
            Some(&prev_ts) => brief.updated_at > prev_ts && brief.updated_at > 0,
        };
        if is_new && !finished_keys.contains(k) {
            newly_unread.push((k.clone(), brief.clone()));
        }
    }

    // 更新运行中与已见未读基线（正在运行的会话移出 seen_unread，避免下次完工被当成旧基线）
    for k in working_map.keys() {
        oc.seen_unread.remove(k);
    }
    for (k, brief) in &snap.unread_done {
        oc.seen_unread.insert(k.clone(), brief.updated_at);
    }
    oc.working_sessions = working_map;

    // 3) 维护等待确认 / Needs you 状态
    oc.last_wait_sig = wait_sig.clone();
    if wait_sig.is_empty() {
        oc.dismissed_wait_sig.clear();
        if oc.attention.as_ref().map(|a| a.is_wait).unwrap_or(false) {
            oc.attention = None;
            oc.attention_rate = None;
        }
    } else if wait_sig != oc.dismissed_wait_sig {
        let primary_label = wait_entries
            .first()
            .map(|(_, title, _)| title.as_str())
            .unwrap_or("");
        let detail = if wait_entries.len() >= 2 {
            if primary_label.is_empty() {
                format!("待确认 ({})", wait_entries.len())
            } else {
                short_label(&format!("待确认 ({}) · {primary_label}", wait_entries.len()), 48)
            }
        } else if primary_label.is_empty() {
            "待确认 · 等待处理".into()
        } else {
            short_label(&format!("待确认 · {primary_label}"), 48)
        };
        let keep_at = oc
            .attention
            .as_ref()
            .filter(|a| a.is_wait && a.detail == detail)
            .map(|a| a.at)
            .unwrap_or(now);
        oc.attention = Some(CachedAttention {
            detail,
            at: keep_at,
            is_wait: true,
        });
        // A bot item may win the wait banner without identifying an agent session.
        oc.attention_rate = wait_entries.first().and_then(|(key, _, _)| key.strip_prefix("wait:"))
            .and_then(|key| snap.waiting.iter().find(|(id, _)| id == key))
            .and_then(|(_, brief)| brief.rate_target.clone());
    }

    // 4) 按优先级输出最终状态：待拍板/待确认 > 运行中 > 刚完工 > 新未读 > 缓存提醒 > 空闲
    if let Some(attn) = &oc.attention {
        if attn.is_wait && !wait_sig.is_empty() && wait_sig != oc.dismissed_wait_sig {
            if attn.is_alive(now, dismissed_at) {
                out.state = "attention".into();
                out.detail = attn.detail.clone();
                out.updated_at = attn.at;
                return out;
            }
            oc.dismissed_wait_sig = wait_sig;
            oc.attention = None;
            oc.attention_rate = None;
        }
    }

    if !snap.working.is_empty() {
        oc.working_seen_ms = now;
        oc.working_detail = format_orca_working_detail(&snap.working);
        if oc.attention.as_ref().map(|a| !a.is_wait).unwrap_or(false) {
            oc.attention = None;
            oc.attention_rate = None;
        }
        out.state = "working".into();
        out.detail = oc.working_detail.clone();
        out.updated_at = now;
        return out;
    }

    oc.working_detail.clear();

    if !just_finished.is_empty() {
        let primary = &just_finished[0].1;
        let label = first_non_empty(&primary.workspace, &primary.summary);
        let detail = if just_finished.len() >= 2 {
            if label.is_empty() {
                format!("已完成 ({})", just_finished.len())
            } else {
                short_label(&format!("已完成 ({}) · {label}", just_finished.len()), 48)
            }
        } else if label.is_empty() {
            "已完成".into()
        } else {
            short_label(&format!("已完成 · {label}"), 48)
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
        oc.attention = Some(attn);
        oc.attention_rate = primary.rate_target.clone();
        return out;
    }

    if !newly_unread.is_empty() {
        let primary = &newly_unread[0].1;
        let label = first_non_empty(&primary.workspace, &primary.summary);
        let detail = if newly_unread.len() >= 2 {
            if label.is_empty() {
                format!("有新回复 ({})", newly_unread.len())
            } else {
                short_label(&format!("有新回复 ({}) · {label}", newly_unread.len()), 48)
            }
        } else if label.is_empty() {
            "有新回复".into()
        } else {
            short_label(&format!("有新回复 · {label}"), 48)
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
        oc.attention = Some(attn);
        oc.attention_rate = primary.rate_target.clone();
        return out;
    }

    if let Some(attn) = &oc.attention {
        if !attn.is_wait && attn.is_alive(now, dismissed_at) {
            out.state = "attention".into();
            out.detail = attn.detail.clone();
            out.updated_at = attn.at;
        } else {
            oc.attention = None;
        }
    }

    out
}

fn probe_orca_with<F, B>(
    installed: bool,
    has_cli: bool,
    dir_stamp: Option<FileStamp>,
    oc: &mut OrcaCache,
    dismissed_at: u64,
    initialized: bool,
    now: u64,
    mut fetch_ps: F,
    mut fetch_bot_needs_you: B,
) -> AiToolStatus
where
    F: FnMut() -> Option<String>,
    B: FnMut(&str) -> Option<String>,
{
    let out = AiToolStatus {
        id: "orca".into(),
        name: "Orca".into(),
        state: "idle".into(),
        detail: String::new(),
        updated_at: 0,
        installed,
        throughput: None,
    };

    // 非 Orca 用户或未找到可执行 CLI 时直接静默返回，绝不拉起子进程
    if !installed || !has_cli {
        return out;
    }

    let recently_active = dir_stamp
        .map(|st| now.saturating_sub(st.mtime_ms) <= ORCA_ACTIVITY_WINDOW_MS)
        .unwrap_or(false);
    let has_live_state = !oc.working_sessions.is_empty() || oc.attention.is_some();

    // 空闲且近 10 分钟无目录活动时不空跑子进程
    if !recently_active && !has_live_state {
        return out;
    }

    let dir_changed = dir_stamp.map(|st| st != oc.last_dir_stamp).unwrap_or(false);
    let elapsed = now.saturating_sub(oc.last_cli_poll_ms);
    if oc.last_cli_poll_ms > 0 {
        let min_gap = if !oc.last_cli_ok {
            if dir_changed {
                ORCA_POLL_MIN_INTERVAL_MS
            } else {
                ORCA_ERROR_BACKOFF_MS
            }
        } else if has_live_state || dir_changed {
            ORCA_POLL_MIN_INTERVAL_MS
        } else {
            ORCA_IDLE_POLL_INTERVAL_MS
        };
        if elapsed < min_gap {
            return cached_orca_status(oc, now, dismissed_at, out);
        }
    }

    oc.last_cli_poll_ms = now;
    if let Some(st) = dir_stamp {
        oc.last_dir_stamp = st;
    }

    let Some(raw_ps) = fetch_ps() else {
        oc.last_cli_ok = false;
        return cached_orca_status(oc, now, dismissed_at, out);
    };
    let Some(snap) = parse_orca_worktree_ps(&raw_ps) else {
        oc.last_cli_ok = false;
        return cached_orca_status(oc, now, dismissed_at, out);
    };
    oc.last_cli_ok = true;

    // 按需低频检查活跃 Bot 的 Needs you 待拍板项（最多 3 个活跃 Bot，每 12s 最多查一次）
    if snap.active_bots.is_empty() {
        oc.cached_bot_needs_you.clear();
    } else {
        let bot_elapsed = now.saturating_sub(oc.last_bot_items_poll_ms);
        let should_poll_bots = oc.last_bot_items_poll_ms == 0
            || bot_elapsed >= ORCA_BOT_ITEMS_POLL_INTERVAL_MS
            || (dir_changed && bot_elapsed >= 5_000);
        if should_poll_bots {
            oc.last_bot_items_poll_ms = now;
            let mut next_items = Vec::new();
            let mut any_ok = false;
            for bot_name in snap.active_bots.iter().take(3) {
                if let Some(raw_items) = fetch_bot_needs_you(bot_name) {
                    if let Some(parsed) = parse_orca_bot_items(&raw_items) {
                        any_ok = true;
                        next_items.extend(parsed);
                    }
                }
            }
            if any_ok {
                oc.cached_bot_needs_you = next_items;
            }
        }
    }

    let bot_needs_you = oc.cached_bot_needs_you.clone();
    apply_orca_snapshot(snap, &bot_needs_you, oc, dismissed_at, initialized, now, out)
}

fn probe_orca(home: &Path, cache: &mut MonitorCache, now: u64) -> AiToolStatus {
    let data_dirs = orca_data_dirs(home);
    let cli_path = find_orca_cli(home);
    let installed = orca_is_installed_at(home, &data_dirs, cli_path.as_deref());
    if !installed {
        return AiToolStatus {
            id: "orca".into(),
            name: "Orca".into(),
            state: "idle".into(),
            detail: String::new(),
            updated_at: 0,
            installed: false,
            throughput: None,
        };
    }
    let dir_stamp = orca_activity_stamp(&data_dirs);
    let dismissed_at = *cache.dismissed.get("orca").unwrap_or(&0);
    let initialized = cache.initialized;
    let timeout = Duration::from_millis(ORCA_CLI_TIMEOUT_MS);
    let cli_ref = cli_path.as_deref();

    probe_orca_with(
        installed,
        cli_ref.is_some(),
        dir_stamp,
        &mut cache.orca,
        dismissed_at,
        initialized,
        now,
        || {
            let cli = cli_ref?;
            run_readonly_cli_with_timeout(
                cli,
                &["worktree", "ps", "--environment", "local", "--since", "30m", "--limit", "20", "--json"],
                timeout,
            )
        },
        |bot_name| {
            let cli = cli_ref?;
            run_readonly_cli_with_timeout(
                cli,
                &["bot", "item", "list", "--bot", bot_name, "--status", "needs-you", "--limit", "5", "--json"],
                timeout,
            )
        },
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

fn attach_planner_rates(
    home: &Path, cache: &mut MonitorCache, list: &mut [AiToolStatus], now: u64, budget: &mut ScanBudget,
) {
    for status in list.iter_mut().filter(|s| matches!(s.state.as_str(), "working" | "attention")) {
        let attention = status.state == "attention";
        let target = match status.id.as_str() {
            "antigravity" => cache.agy_rate_conv.as_deref()
                .map(|id| (PlannerTarget::Antigravity(id), cache.agy_phase_started_at)),
            "orca" => {
                let source = if attention { &cache.orca.attention_rate } else { &cache.orca.working_rate };
                source.as_ref().map(|source| (PlannerTarget::Orca(&source.session), source.started_at))
            }
            _ => None,
        };
        if let Some((target, started)) = target {
            if let Some((rate, snippet)) = budget.slice(256, 192 * 1024, 16, |budget| {
                cache.rates.planner(home, target, started, attention, now, budget)
            }) {
                if status.id == "antigravity" && !snippet.is_empty() {
                    let prefix = if !attention {
                        "执行中"
                    } else if cache.agy_attention.as_ref().is_some_and(|a| a.is_wait) {
                        "待确认"
                    } else {
                        "已完成"
                    };
                    status.detail = format!("{prefix} · {snippet}");
                }
                status.throughput = Some(rate);
            }
        }
    }
}

fn finalize_rates(list: &mut [AiToolStatus]) {
    for status in list {
        let active = matches!(status.state.as_str(), "working" | "attention");
        if !active || !matches!(status.id.as_str(), "antigravity" | "orca" | "claude" | "codex" | "grok") {
            status.throughput = None;
        } else {
            let rate = status.throughput.get_or_insert_with(LiveTokenRate::default);
            if status.state == "attention" {
                rate.clear_live();
            }
        }
    }
}

fn disabled_tool_idle(home: &Path, id: &str, name: &str) -> AiToolStatus {
    let installed = match id {
        "orca" => {
            let dirs = orca_data_dirs(home);
            let cli = find_orca_cli(home);
            orca_is_installed_at(home, &dirs, cli.as_deref())
        }
        "antigravity" => home.join(".gemini").join("antigravity").exists(),
        "workbuddy" => home.join(".workbuddy").exists(),
        "claude" => home.join(".claude").exists(),
        "codex" => Path::new("/Applications/ChatGPT.app").exists() || home.join(".codex").exists(),
        "trae" => {
            trae_agent_paths(home).iter().any(|d| d.exists())
                || home.join(".trae-cn").exists()
                || home.join(".trae").exists()
        }
        "devin" => {
            let acp = devin_acp_dirs(home);
            let cli = devin_cli_db_path(home);
            devin_installed(home, &acp, cli.as_deref())
        }
        "deepseek_harness" => {
            let d = dsh_home_dir(home);
            dsh_installed(home, &d)
        }
        "doubao" => {
            let dirs = saman_data_dirs(home, "Doubao");
            saman_installed(home, &dirs, &["Doubao.app", "豆包.app"])
        }
        "doubao_work" => {
            let dirs = saman_data_dirs(home, "DoubaoWork");
            saman_installed(home, &dirs, &["DoubaoWork.app", "豆包工作.app"])
        }
        _ => false,
    };
    AiToolStatus {
        id: id.into(),
        name: name.into(),
        state: "idle".into(),
        detail: String::new(),
        updated_at: 0,
        installed,
        throughput: None,
    }
}

#[cfg(test)]
fn scan_once(state: &AiMonitorState) -> Vec<AiToolStatus> {
    let Some(home) = home_dir() else {
        return default_statuses();
    };
    let disabled = state.monitor.lock().unwrap().disabled_tools.clone();
    scan_once_in(
        &mut MonitorCache::default(),
        &disabled,
        &home,
        &cursor_store_root(&home),
        now_ms(),
    )
}

fn scan_once_in(
    cache: &mut MonitorCache,
    disabled: &HashSet<String>,
    home: &Path,
    cursor_root: &Path,
    now: u64,
) -> Vec<AiToolStatus> {
    let orca_enabled = !disabled.contains("orca");
    let cursor_dismissed_at = cache.dismissed.get("cursor").copied().unwrap_or(0);
    let grok_dismissed_at = cache.dismissed.get("grok").copied().unwrap_or(0);
    let mut list = vec![
        if orca_enabled {
            probe_orca(home, cache, now)
        } else {
            disabled_tool_idle(home, "orca", "Orca")
        },
        if !disabled.contains("workbuddy") {
            probe_workbuddy(home, cache, now)
        } else {
            disabled_tool_idle(home, "workbuddy", "WorkBuddy")
        },
        if !disabled.contains("trae") {
            probe_trae(home, cache, now)
        } else {
            disabled_tool_idle(home, "trae", "Trae")
        },
        if !disabled.contains("devin") {
            probe_devin(home, cache, now)
        } else {
            disabled_tool_idle(home, "devin", "Devin")
        },
        if !disabled.contains("deepseek_harness") {
            probe_deepseek_harness(home, cache, now)
        } else {
            disabled_tool_idle(home, "deepseek_harness", "DeepSeek Harness")
        },
        if !disabled.contains("doubao") {
            probe_doubao(home, cache, now)
        } else {
            disabled_tool_idle(home, "doubao", "豆包")
        },
        if !disabled.contains("doubao_work") {
            probe_doubao_work(home, cache, now)
        } else {
            disabled_tool_idle(home, "doubao_work", "豆包工作")
        },
        if !disabled.contains("cursor") {
            probe_cursor(
                home,
                cursor_root,
                &mut cache.cursor,
                now,
                cursor_dismissed_at,
            )
        } else {
            cache.cursor = CursorCache::default();
            cursor_idle_status(home, cursor_root, CursorProcesses::default())
        },
    ];
    // Start the shared transcript budget after the other probes (including the Orca CLI).
    let mut budget = ScanBudget::live();
    cache.rates.forget_disabled(disabled);
    cache.cli_baseline_at.get_or_insert(now);
    list.insert(1, if !disabled.contains("antigravity") {
        budget.slice(896, 96 * 1024, 14, |budget| {
            probe_antigravity_with_budget(home, cache, now, orca_enabled, budget)
        })
    } else {
        disabled_tool_idle(home, "antigravity", "Antigravity")
    });
    list.insert(3, if !disabled.contains("claude") {
        let status = local_monitor_status("claude", "Claude Code", home.join(".claude").exists());
        let snapshot = budget.slice(768, 192 * 1024, 14, |budget| cache.rates.claude(home, now, budget));
        cli_status(status, snapshot, cache, now)
    } else {
        disabled_tool_idle(home, "claude", "Claude Code")
    });
    list.insert(4, if !disabled.contains("codex") {
        budget.slice(1024, 192 * 1024, 14, |budget| probe_codex(home, cache, now, budget))
    } else {
        disabled_tool_idle(home, "codex", "Codex")
    });
    list.push(if !disabled.contains("grok") {
        budget.slice(896, 512 * 1024, 24, |budget| {
            probe_grok_with_budget(home, &mut cache.grok, now, grok_dismissed_at, budget)
        })
    } else {
        cache.grok = GrokCliCache::default();
        grok_idle_status(home)
    });
    attach_planner_rates(home, cache, &mut list, now, &mut budget);
    apply_custom_overrides(home, cache, &mut list, now);
    if !disabled.is_empty() {
        for s in &mut list {
            if disabled.contains(&s.id) {
                s.state = "idle".into();
                s.detail.clear();
                s.throughput = None;
            }
        }
    }
    finalize_rates(&mut list);

    for s in &list {
        cache.prev_state.insert(s.id.clone(), s.state.clone());
    }
    cache.initialized = true;
    list
}

fn apply_dismissals(cache: &mut MonitorCache, dismissals: HashMap<String, u64>) {
    for (id, now) in dismissals {
        cache.dismissed.insert(id.clone(), now);
        if id == "orca" {
            cache.orca.attention = None;
            cache.orca.attention_rate = None;
            if !cache.orca.last_wait_sig.is_empty() {
                cache.orca.dismissed_wait_sig = cache.orca.last_wait_sig.clone();
            }
        } else if id == "antigravity" {
            cache.agy_attention = None;
        } else if id == "workbuddy" {
            cache.wb_attention = None;
        } else if id == "codex" {
            cache.codex_unread_at = 0;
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
}

fn publish(app: &AppHandle, generation: u64, next: &[AiToolStatus], refresh_tray: bool) {
    if let Some(b) = app.try_state::<Arc<BridgeState>>() {
        b.update_ai_statuses(generation, next);
    }
    publish_ui(app, next, refresh_tray);
}

fn publish_ui(app: &AppHandle, next: &[AiToolStatus], refresh_tray: bool) {
    if refresh_tray {
        crate::sync_ai_tray(app, next);
    }
    let _ = app.emit("ai-status", next);
}

pub fn spawn(app: AppHandle) {
    let state = app.state::<Arc<AiMonitorState>>().inner().clone();
    std::thread::spawn(move || {
        // Only the worker accesses the I/O cache. A tray click never waits on a probe.
        let mut cache = MonitorCache::default();
        loop {
            let ScanRequest {
                generation,
                disabled,
                reset,
                dismissals,
            } = state.wait_for_scan();
            if reset {
                cache = MonitorCache {
                    dismissed: std::mem::take(&mut cache.dismissed),
                    ..MonitorCache::default()
                };
            }
            apply_dismissals(&mut cache, dismissals);
            let next = match home_dir() {
                Some(home) => scan_once_in(
                    &mut cache,
                    &disabled,
                    &home,
                    &cursor_store_root(&home),
                    now_ms(),
                ),
                None => default_statuses(),
            };
            let wait = if next.iter().any(|s| s.state == "working") {
                POLL_INTERVAL
            } else {
                IDLE_POLL_INTERVAL
            };
            let ui = app.clone();
            let target = state.clone();
            if app
                .run_on_main_thread(move || {
                    target.commit(Change::Scan(generation, next), |g, statuses, tray| {
                        publish(&ui, g, statuses, tray)
                    });
                })
                .is_err()
            {
                return;
            }
            let guard = state.monitor.lock().unwrap();
            drop(
                state
                    .wake
                    .wait_timeout_while(guard, wait, |m| m.generation == generation)
                    .unwrap(),
            );
        }
    });
}

#[tauri::command]
pub fn get_ai_statuses(state: tauri::State<'_, Arc<AiMonitorState>>) -> Vec<AiToolStatus> {
    state
        .monitor
        .lock()
        .map(|m| m.statuses.clone())
        .unwrap_or_else(|_| default_statuses())
}

#[tauri::command]
pub fn set_ai_monitor_prefs(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<AiMonitorState>>,
    enabled: bool,
    disabled_tools: Option<Vec<String>>,
) -> Result<(), String> {
    crate::require_main_window(window.label(), "set_ai_monitor_prefs")?;
    let target = state.inner().clone();
    let ui = app.clone();
    app.run_on_main_thread(move || {
        target.commit(
            Change::Preferences(enabled, disabled_tools),
            |g, statuses, tray| publish(&ui, g, statuses, tray),
        );
    })
    .map_err(|e| e.to_string())
}

// The existing frontend still sends these same explicit preferences under this name.
#[tauri::command]
pub fn set_ai_monitor_enabled(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<AiMonitorState>>,
    enabled: bool,
    disabled_tools: Option<Vec<String>>,
) -> Result<(), String> {
    set_ai_monitor_prefs(app, window, state, enabled, disabled_tools)
}

#[tauri::command]
pub fn dismiss_ai_tool(app: AppHandle, state: tauri::State<'_, Arc<AiMonitorState>>, id: String) {
    let target = state.inner().clone();
    let ui = app.clone();
    let _ = app.run_on_main_thread(move || {
        let bridge = ui.try_state::<Arc<BridgeState>>();
        target.dismiss_tool(id, bridge.as_deref().map(Arc::as_ref), |statuses, tray| {
            publish_ui(&ui, statuses, tray)
        });
    });
}

#[tauri::command]
pub fn focus_ai_tool(
    app: AppHandle,
    state: tauri::State<'_, Arc<AiMonitorState>>,
    id: String,
) {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let cursor_apps = if id == "cursor" && state.monitor.lock().is_ok_and(|m| {
        m.statuses.iter().any(|s| s.id == "cursor" && s.name == "Grok Build")
    }) {
        ["Grok Build", "Cursor"]
    } else {
        ["Cursor", "Grok Build"]
    };
    dismiss_ai_tool(app, state, id.clone());

    #[cfg(target_os = "macos")]
    {
        let cursor_candidates = [cursor_apps[0], cursor_apps[1], "iTerm", "iTerm2", "Warp", "Terminal"];
        let running_candidates: &[&str] = match id.as_str() {
            "cursor" => &cursor_candidates,
            "grok" => &["iTerm", "iTerm2", "Warp", "Terminal", "Orca", "Visual Studio Code"],
            _ => &[],
        };
        if !running_candidates.is_empty() {
            // Activate a running app without reopening it or starting a new terminal.
            let _ = Command::new("/usr/bin/osascript")
                .args(["-l", "JavaScript", "-e", "\
                    function run(names) { ObjC.import('AppKit'); \
                    const apps = $.NSWorkspace.sharedWorkspace.runningApplications.js; \
                    for (const name of names) { for (const app of apps) { \
                    if (ObjC.unwrap(app.localizedName) === name && app.activateWithOptions(0)) return; \
                    } } }", "--"])
                .args(running_candidates)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            return;
        }
        let candidates: &[&str] = match id.as_str() {
            "orca" => &["Orca"],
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
            "orca" => &["Orca"],
            "antigravity" => &["Antigravity"],
            "workbuddy" => &["WorkBuddy"],
            "trae" => &["Trae CN", "Trae"],
            "devin" => &["Devin"],
            "deepseek_harness" => &["DeepSeek Harness"],
            "codex" => &["Codex", "ChatGPT"],
            "claude" => &["Claude"],
            "cursor" => &["Windows Terminal", "PowerShell", "Command Prompt"],
            "grok" => &["Grok CLI", "Windows Terminal", "PowerShell", "Command Prompt", "Orca", "Visual Studio Code"],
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
            let desktop = if id == "cursor" {
                let [first, second] = cursor_apps;
                format!(
                    "foreach ($name in @('{first}','{second}')) {{ \
                     foreach ($p in (Get-Process -Name $name -ErrorAction SilentlyContinue)) {{ \
                     if ($p.MainWindowHandle -ne 0 -and $s.AppActivate([int]$p.Id)) {{ exit }} }} }}; "
                )
            } else {
                String::new()
            };
            let ps = format!(
                "$s = New-Object -ComObject WScript.Shell; {desktop}foreach ($n in @({quoted})) {{ if ($s.AppActivate($n)) {{ exit }} }}"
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
        parse_dsh_projcache, parse_orca_bot_items, parse_orca_worktree_ps,
        parse_saman_frontend_tail, probe_antigravity, probe_deepseek_harness_at, probe_devin_at,
        probe_orca_with, probe_workbuddy, scan_once, AiMonitorState, CachedAttention,
        DeepSeekHarnessCache, DevinAcpKind, DevinCache, DevinCliKind, FileStamp, MonitorCache,
        OrcaCache, SamanFrontendSignals,
    };
    use rusqlite::Connection;
    use serde_json::json;
    use std::fs;
    use std::io::Write;
    use std::path::{Path, PathBuf};
    use std::time::{Duration, SystemTime};

    #[test]
    fn startup_stays_asleep_until_preferences_enable_probing() {
        use super::Change::*;
        use std::sync::{mpsc, Arc};
        let state = Arc::new(AiMonitorState::new());
        let (scan_tx, scan_rx) = mpsc::channel();
        let worker = state.clone();
        let join = std::thread::spawn(move || {
            scan_tx.send(worker.wait_for_scan()).unwrap();
        });

        let mut busy = super::default_statuses();
        busy[0].state = "working".into();
        let no_publish = |_: u64, _: &[super::AiToolStatus], _: bool| {
            panic!("monitor published before being enabled");
        };
        state.wake.notify_all();
        assert!(matches!(
            scan_rx.recv_timeout(Duration::from_millis(25)),
            Err(mpsc::RecvTimeoutError::Timeout)
        ));
        state.commit(Scan(0, busy.clone()), no_publish);
        state.commit(Dismiss("orca".into()), no_publish);
        state.commit(Preferences(false, Some(vec!["claude".into()])), no_publish);
        assert!(matches!(
            scan_rx.recv_timeout(Duration::from_millis(25)),
            Err(mpsc::RecvTimeoutError::Timeout)
        ));
        assert_eq!(
            state.monitor.lock().unwrap().statuses,
            super::default_statuses()
        );

        state.commit(Preferences(true, None), |_, _, _| {});
        let first = scan_rx.recv_timeout(Duration::from_secs(1)).unwrap();
        join.join().unwrap();
        assert!(first.disabled.contains("claude"));
        state.commit(Scan(first.generation, busy.clone()), |_, statuses, tray| {
            assert!(tray);
            assert_eq!(statuses, busy);
        });
    }

    #[test]
    fn dismiss_tool_keeps_active_reports_and_bridge_silent_until_enabled() {
        use crate::{bridge::BridgeState, custom_pets::CustomPetsStore};
        use serde_json::Value;
        use std::sync::{mpsc::TryRecvError, Arc};

        const ID: &str = "fixture-active-ai";
        let dir = tempfile::tempdir().unwrap();
        let bridge = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        let state = AiMonitorState::new();
        let (_, events) = bridge.subscribe_for_test().unwrap();
        let ai_event = || {
            let event: Value = serde_json::from_str(&events.try_recv().unwrap()).unwrap();
            assert_eq!(event["type"], "ai");
            event
        };
        bridge
            .handle_mcp_tool(None, "set_ai_progress", &json!({"id": ID, "state": "waiting"}))
            .unwrap();
        let reported = ai_event()["payload"][0].clone();
        assert_eq!(reported["id"], ID);
        assert_eq!(reported["source"], "mcp");

        let report = || {
            bridge.snapshot_json()["aiStatuses"]
                .as_array()
                .unwrap()
                .iter()
                .find(|status| status["id"] == ID)
                .cloned()
        };
        let dismiss = || state.dismiss_tool(ID.into(), Some(&bridge), |_, _| {});
        let assert_noop = || {
            dismiss();
            assert_eq!(events.try_recv(), Err(TryRecvError::Empty));
            assert_eq!(report().as_ref(), Some(&reported));
        };
        assert_noop(); // No frontend preferences received yet.

        let set_enabled = |enabled| {
            state.commit(super::Change::Preferences(enabled, None), |generation, statuses, _| {
                bridge.update_ai_statuses(generation, statuses);
            });
            ai_event(); // Drain the preference event, not a dismissal.
        };
        set_enabled(true);
        set_enabled(false);
        assert_noop();

        set_enabled(true);
        dismiss();
        assert!(report().is_none());
        assert!(!ai_event()["payload"].as_array().unwrap().iter().any(|s| s["id"] == ID));
    }

    #[test]
    fn delayed_scans_cannot_republish_after_disable_reenable_or_tool_change() {
        use super::Change::*;
        let state = AiMonitorState::new();
        let mut busy = super::default_statuses();
        busy[0].state = "working".into();
        busy[1].state = "attention".into();
        state.commit(Preferences(true, None), |_, _, _| {});
        state.commit(Scan(1, busy.clone()), |_, statuses, _| {
            assert_eq!(statuses, busy)
        });
        state.commit(Preferences(false, None), |_, statuses, _| {
            assert_eq!(statuses, super::default_statuses())
        });
        for (generation, enabled, disabled) in [
            (1, false, None),
            (1, true, None),
            (3, true, Some(vec!["orca".into()])),
        ] {
            state.commit(Preferences(enabled, disabled), |_, _, _| {});
            state.commit(Scan(generation, busy.clone()), |_, _, _| {
                panic!("stale notification")
            });
            assert_eq!(
                state.monitor.lock().unwrap().statuses,
                super::default_statuses()
            );
        }
    }

    #[test]
    fn tray_click_during_queued_refresh_can_reenter_without_locking_or_stale_labels() {
        use super::Change::*;
        use std::sync::{Arc, Barrier};
        let state = Arc::new(AiMonitorState::new());
        state.commit(Preferences(true, None), |_, _, _| {});
        let mut pending = super::default_statuses();
        pending[0].state = "attention".into();
        state.commit(Scan(1, pending.clone()), |_, _, _| {});
        let queued = Arc::new(Barrier::new(2));
        let resume = Arc::new(Barrier::new(2));
        let worker = {
            let (target, first, second) = (state.clone(), queued.clone(), resume.clone());
            std::thread::spawn(move || {
                let generation = target.monitor.lock().unwrap().generation;
                first.wait();
                second.wait();
                target.commit(Scan(generation, pending), |_, _, _| {
                    panic!("stale menu update")
                });
            })
        };
        queued.wait();
        state.commit(Dismiss("orca".into()), |_, statuses, tray| {
            assert!(tray);
            assert!(state.monitor.try_lock().is_ok());
            assert_eq!(statuses[0].state, "idle");
        });
        resume.wait();
        worker.join().unwrap();
        assert_eq!(state.monitor.lock().unwrap().statuses[0].state, "idle");
    }

    fn fixture_home(dir: &tempfile::TempDir) -> PathBuf {
        // Bypass macOS's /var symlink and exercise Windows verbatim paths.
        dir.path().canonicalize().unwrap()
    }

    fn append_monitor_fixture(path: &Path, row: serde_json::Value) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        writeln!(fs::OpenOptions::new().create(true).append(true).open(path).unwrap(), "{row}").unwrap();
    }

    fn grok_fixture_event(path: &Path, second: u64, kind: &str, phase: Option<&str>, tool: Option<&str>) {
        append_monitor_fixture(path, json!({
            "type": kind,
            "ts": format!("2026-12-08T12:00:{second:02}+02:00"),
            "phase": phase,
            "tool_name": tool,
            "content": "FIXTURE_PRIVATE_BODY",
            "arguments": {"command": "FIXTURE_PRIVATE_ARGUMENTS"}
        }));
    }

    #[test]
    fn grok_cli_probe_lifecycle_and_no_false_alarm() {
        let temp = tempfile::tempdir().unwrap();
        let home = fixture_home(&temp);
        let events = home.join(".grok/sessions/cwd/session/events.jsonl");
        let start = crate::token_stats::parse_iso8601_ms("2026-12-08T10:00:00Z").unwrap();
        let mut cache = super::GrokCliCache::default();
        let mut poll = |elapsed, dismissed_at| {
            super::probe_grok_cli(&home, &mut cache, start + elapsed, dismissed_at)
        };
        grok_fixture_event(&events, 1, "turn_ended", None, None);
        grok_fixture_event(&events, 2, "permission_requested", None, Some("history"));
        assert_eq!(poll(3_000, 0).state, "idle");

        grok_fixture_event(&events, 4, "turn_started", None, None);
        assert_eq!(poll(4_000, 0).detail, "思考中…");
        grok_fixture_event(&events, 5, "loop_started", None, None);
        grok_fixture_event(&events, 6, "phase_changed", Some("streaming_reasoning"), None);
        grok_fixture_event(&events, 7, "first_token", None, None);
        let thinking = poll(7_000, 0);
        assert_eq!(thinking.detail, "思考中…");
        assert_eq!(thinking.updated_at, start + 7_000);

        grok_fixture_event(&events, 8, "phase_changed", Some("streaming_text"), None);
        let replying = poll(8_000, 0);
        assert_eq!((replying.state.as_str(), replying.detail.as_str()), ("working", "回复中…"));
        grok_fixture_event(&events, 9, "phase_changed", Some("tool_execution"), None);
        assert_eq!(poll(9_000, 0).detail, "执行中…");
        grok_fixture_event(&events, 10, "tool_started", None, Some("shell.run --FIXTURE_PRIVATE_ARGUMENTS\n"));
        let running = poll(10_000, 0);
        assert_eq!(running.detail, "执行中 · shell.run");
        grok_fixture_event(&events, 11, "tool_completed", None, Some("a".repeat(50).as_str()));
        assert_eq!(poll(11_000, 0).detail, format!("执行中 · {}", "a".repeat(40)));

        grok_fixture_event(&events, 12, "phase_changed", Some("permission_prompt"), None);
        assert_eq!(poll(12_000, 0).detail, "待确认");
        grok_fixture_event(&events, 13, "permission_requested", None, Some("shell.run;FIXTURE_PRIVATE_ARGUMENTS"));
        let waiting = poll(13_000, 0);
        assert_eq!((waiting.state.as_str(), waiting.detail.as_str()), ("attention", "待确认 · shell.run"));
        grok_fixture_event(&events, 14, "permission_requested", None, Some("file_edit"));
        grok_fixture_event(&events, 15, "permission_resolved", None, Some("shell.run"));
        assert_eq!(poll(15_000, 0).detail, "待确认 · file_edit");
        grok_fixture_event(&events, 16, "permission_resolved", None, Some("file_edit"));
        assert_eq!(poll(16_000, 0).state, "working");

        grok_fixture_event(&events, 17, "turn_ended", None, None);
        let done = poll(17_000, 0);
        assert_eq!((done.state.as_str(), done.detail.as_str()), ("attention", "已完成"));
        assert_eq!(poll(18_000, start + 17_000).state, "idle");
        assert_eq!(poll(52_001, 0).state, "idle");
        for status in [thinking, replying, running, waiting, done] {
            assert!(!serde_json::to_string(&status).unwrap().contains("FIXTURE_PRIVATE"));
        }

        grok_fixture_event(&events, 54, "turn_started", None, None);
        grok_fixture_event(&events, 55, "permission_requested", None, Some("file_edit"));
        assert_eq!(poll(55_000 + super::ATTENTION_WAIT_TTL_MS, 0).state, "attention");
        assert_eq!(poll(55_001 + super::ATTENTION_WAIT_TTL_MS, 0).state, "idle");
    }

    fn cursor_fixture_db(path: &Path) -> Connection {
        cursor_fixture_db_with_page_size(path, 4096)
    }

    fn cursor_fixture_db_with_page_size(path: &Path, page_size: u32) -> Connection {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let conn = Connection::open(path).unwrap();
        conn.pragma_update(None, "page_size", page_size).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;
             CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB);
             CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value TEXT);",
        ).unwrap();
        conn
    }

    fn read_cursor_fixture(path: &Path) -> Result<super::CursorDbSnapshot, super::CursorDbReadError> {
        let files = super::open_cursor_db_files(path).unwrap().unwrap();
        let mut budget = super::ScanBudget::new(0, 0, super::CURSOR_MAX_TOTAL_BYTES_PER_SCAN);
        super::read_cursor_db(files, &mut budget, None).map(|entry| entry.unwrap().1)
    }

    fn assert_cursor_busy<T>(result: Result<T, super::CursorDbReadError>) {
        let Err(super::CursorDbReadError::Sqlite(rusqlite::Error::SqliteFailure(err, _))) = result else {
            panic!("expected SQLITE_BUSY from the monitor query");
        };
        assert_eq!(err.code, rusqlite::ErrorCode::DatabaseBusy);
    }

    #[test]
    fn cursor_database_checks_json_byte_size_before_parsing() {
        use rusqlite::ffi;

        unsafe extern "C" fn check_json_size(
            ctx: *mut ffi::sqlite3_context, _: i32, args: *mut *mut ffi::sqlite3_value,
        ) {
            // This fixture's small JSON is valid. Fail if SQL tries evaluating
            // json_valid for an oversized row, even if its result goes unused.
            unsafe {
                if i64::from(ffi::sqlite3_value_bytes(*args)) > super::MAX_CURSOR_JSON_BYTES {
                    ffi::sqlite3_result_error_code(ctx, ffi::SQLITE_TOOBIG);
                } else {
                    ffi::sqlite3_result_int(ctx, 1);
                }
            }
        }

        let temp = tempfile::tempdir().unwrap();
        let path = fixture_home(&temp).join("state.vscdb");
        let db = cursor_fixture_db(&path);
        let put = |key, value| {
            db.execute("INSERT OR REPLACE INTO ItemTable VALUES (?1, ?2)",
                rusqlite::params![key, value]).unwrap();
        };
        // Fewer than 512K characters, more than 512 KiB in the foreign DB.
        let pad = "\u{00e9}".repeat(super::MAX_CURSOR_JSON_BYTES as usize / 3 * 2);
        put("composer.composerHeaders", json!({
            "allComposers": [{"composerId": "oversized-headers"}], "padding": pad
        }).to_string().into_bytes());
        put("composerHeaders", json!([
            {"composerId": "large-blob"},
            {"composerId": "large-text"},
            {"composerId": "small"}
        ]).to_string().into_bytes());
        put("composer.thinkTime.turnEnds", json!({
            "turnEnds": [{"endedAt": 9999}], "padding": pad
        }).to_string().into_bytes());
        let large_status = json!({"status": "running", "padding": pad}).to_string();
        assert!(large_status.len() as i64 > super::MAX_CURSOR_JSON_BYTES);
        assert!((large_status.chars().count() as i64) < super::MAX_CURSOR_JSON_BYTES);
        db.execute("INSERT INTO cursorDiskKV VALUES ('composerData:large-blob', ?1)",
            [large_status.as_bytes()]).unwrap();
        db.execute("INSERT INTO cursorDiskKV VALUES ('composerData:large-text', ?1)",
            [&large_status]).unwrap();
        db.execute("INSERT INTO cursorDiskKV VALUES ('composerData:small', '{\"status\":\"completed\"}')",
            []).unwrap();

        let snapshot = read_cursor_fixture(&path).unwrap();
        assert_eq!(snapshot.headers.len(), 3);
        assert!(snapshot.headers.iter().any(|h| h.composer_id == "small"));
        assert!(!snapshot.running);
        assert_eq!(snapshot.ended_at, 0);

        let registered = unsafe {
            ffi::sqlite3_create_function_v2(
                db.handle(),
                c"json_valid".as_ptr(),
                1,
                ffi::SQLITE_UTF8,
                std::ptr::null_mut(),
                Some(check_json_size),
                None,
                None,
                None,
            )
        };
        assert_eq!(registered, ffi::SQLITE_OK);
        let guarded = super::query_cursor_snapshot(&db).unwrap();
        assert!(!guarded.running && guarded.ended_at == 0);

        put("composer.thinkTime.turnEnds", br#"{"turnEnds":[{"endedAt":32}]}"#.to_vec());
        db.execute("UPDATE cursorDiskKV SET value = '{\"status\":\"generating\"}' WHERE key = 'composerData:small'",
            []).unwrap();
        let snapshot = read_cursor_fixture(&path).unwrap();
        assert!(snapshot.running);
        assert_eq!(snapshot.ended_at, 32);
    }

    #[test]
    fn cursor_database_enforces_length_limit_and_skips_oversized_keys() {
        use rusqlite::{ffi, Error, ErrorCode};

        let temp = tempfile::tempdir().unwrap();
        let path = fixture_home(&temp).join("state.vscdb");
        let writer = cursor_fixture_db(&path);
        let oversized = 1024 * 1024 + 1;
        writer.execute(
            "INSERT INTO ItemTable VALUES ('composer.composerHeaders', zeroblob(?1))",
            [oversized],
        ).unwrap();
        writer.execute(
            "INSERT INTO cursorDiskKV VALUES ('composerData:large', ?1)",
            [json!({"status": "running", "padding": "x".repeat(oversized as usize)}).to_string()],
        ).unwrap();
        writer.execute_batch(
            r#"INSERT INTO ItemTable VALUES
                   ('composerHeaders', '[{"composerId":"large","lastUpdatedAt":2},{"composerId":"small"}]'),
                   ('composer.thinkTime.turnEnds', '{"turnEnds":[{"endedAt":42}]}');
               INSERT INTO cursorDiskKV VALUES ('composerData:small', '{"status":"generating"}');
               PRAGMA wal_checkpoint(TRUNCATE);
               INSERT INTO ItemTable VALUES ('unmonitored', 'new WAL generation');"#,
        ).unwrap();

        // The giant columns are in the main file, not the WAL. The read
        // budget is deliberately too small to fetch even one of them.
        let files = super::open_cursor_db_files(&path).unwrap().unwrap();
        let mut budget = super::ScanBudget::new(0, 0, 256 * 1024);
        let (_, snapshot) = super::with_cursor_db_connection(files, &mut budget, None, |conn| {
            let limit = unsafe { ffi::sqlite3_limit(conn.handle(), ffi::SQLITE_LIMIT_LENGTH, -1) };
            assert_eq!(limit, super::CURSOR_SQLITE_LENGTH_LIMIT);
            let sql = "SELECT value FROM ItemTable WHERE key = 'composer.composerHeaders'";
            let error = conn.query_row(sql, [], |row| row.get::<_, Vec<u8>>(0)).unwrap_err();
            assert!(matches!(error, Error::SqliteFailure(err, _) if err.code == ErrorCode::TooBig));
            let len: i32 = conn.query_row(
                "SELECT octet_length(value) FROM ItemTable WHERE key = 'composer.composerHeaders'",
                [],
                |row| row.get(0),
            )?;
            assert_eq!(len, oversized);
            super::query_cursor_snapshot(conn)
        }).unwrap().unwrap();
        assert_eq!(snapshot.headers.iter().map(|h| h.composer_id.as_str()).collect::<Vec<_>>(),
            ["large", "small"]);
        assert_eq!(snapshot.ended_at, 42);
        assert!(snapshot.running);
    }

    #[test]
    fn cursor_database_reads_bound_main_and_uncheckpointed_wal_after_replacement() {
        let temp = tempfile::tempdir().unwrap();
        let home = fixture_home(&temp);
        let source = home.join("source.vscdb");
        let writer = cursor_fixture_db_with_page_size(&source, 512);
        writer.execute_batch(
            r#"INSERT INTO ItemTable VALUES ('composerHeaders', '[{"composerId":"checkpointed"}]');
               INSERT INTO cursorDiskKV VALUES ('composerData:latest', '{"status":"generating"}');
               PRAGMA wal_checkpoint(TRUNCATE);"#,
        ).unwrap();
        let checkpointed = fs::read(&source).unwrap();
        writer.execute_batch(
            r#"BEGIN;
               UPDATE ItemTable SET value = '[{"composerId":"latest"}]' WHERE key = 'composerHeaders';
               INSERT INTO ItemTable VALUES ('composer.thinkTime.turnEnds', '{"turnEnds":[{"endedAt":42}]}');
               INSERT INTO ItemTable VALUES ('unmonitored', zeroblob(2200000));
               COMMIT;"#,
        ).unwrap();
        assert_eq!(fs::read(&source).unwrap(), checkpointed);

        // Stage the snapshot without the writer's handles so the main and WAL
        // filenames can be swapped while SHM still describes the original WAL.
        let path = home.join("state.vscdb");
        let wal = super::cursor_sidecar(&path, "-wal");
        let shm = super::cursor_sidecar(&path, "-shm");
        let source_wal = super::cursor_sidecar(&source, "-wal");
        fs::copy(&source, &path).unwrap();
        // These frames span multiple private WAL-index regions.
        assert!(fs::copy(source_wal, &wal).unwrap() > 32 + 4062 * (512 + 24));
        fs::copy(super::cursor_sidecar(&source, "-shm"), &shm).unwrap();
        let files = super::open_cursor_db_files(&path).unwrap().unwrap();
        #[cfg(unix)]
        let handles = {
            use std::os::fd::AsRawFd;
            use std::os::unix::fs::MetadataExt;
            [&files.main, files.wal.as_ref().unwrap()].map(|file| {
                let meta = file.metadata().unwrap();
                (file.as_raw_fd(), meta.dev(), meta.ino())
            })
        };

        let saved_main = home.join("saved-main");
        let saved_wal = home.join("saved-wal");
        fs::rename(&path, &saved_main).unwrap();
        fs::rename(&wal, &saved_wal).unwrap();
        let decoy = home.join("decoy.vscdb");
        let decoy_writer = cursor_fixture_db_with_page_size(&decoy, 512);
        decoy_writer.execute_batch(
            r#"INSERT INTO ItemTable VALUES ('composerHeaders', '[{"composerId":"decoy"}]');
               INSERT INTO cursorDiskKV VALUES ('composerData:latest', '{"status":"completed"}');
               PRAGMA wal_checkpoint(TRUNCATE);
               INSERT INTO ItemTable VALUES ('composer.thinkTime.turnEnds', '{"turnEnds":[{"endedAt":7}]}');"#,
        ).unwrap();
        fs::copy(&decoy, &path).unwrap();
        fs::copy(super::cursor_sidecar(&decoy, "-wal"), &wal).unwrap();
        let on_disk_bytes = [&path, &wal, &shm].map(|file| fs::read(file).unwrap());

        let mut budget = super::ScanBudget::new(0, 0, super::CURSOR_MAX_TOTAL_BYTES_PER_SCAN);
        let (_, snapshot) = super::read_cursor_db(files, &mut budget, None).unwrap().unwrap();
        assert_eq!(snapshot.headers.iter().map(|h| h.composer_id.as_str()).collect::<Vec<_>>(), ["latest"]);
        assert_eq!(snapshot.ended_at, 42);
        assert!(snapshot.running, "expected status from the checkpointed main handle");
        assert_eq!([&path, &wal, &shm].map(|file| fs::read(file).unwrap()), on_disk_bytes);

        #[cfg(unix)]
        for (fd, dev, ino) in handles {
            let mut stat = std::mem::MaybeUninit::<libc::stat>::uninit();
            if unsafe { libc::fstat(fd, stat.as_mut_ptr()) } == 0 {
                let stat = unsafe { stat.assume_init() };
                // The test runner may reuse the descriptor for another file.
                assert_ne!((stat.st_dev as u64, stat.st_ino as u64), (dev, ino));
            }
        }
        #[cfg(windows)]
        for saved in [saved_main, saved_wal] {
            use std::os::windows::fs::OpenOptionsExt;
            assert!(fs::OpenOptions::new().read(true).share_mode(0).open(saved).is_ok());
        }
    }

    #[test]
    fn cursor_database_replays_only_published_wal_frames() {
        use super::{cursor_sidecar, CursorCache, CursorProcesses};

        for page_size in [4096, 65536] {
            let temp = tempfile::tempdir().unwrap();
            let home = fixture_home(&temp);
            let root = home.join("store");
            let source = home.join("source.vscdb");
            let source_wal = cursor_sidecar(&source, "-wal");
            let source_shm = cursor_sidecar(&source, "-shm");
            let writer = cursor_fixture_db_with_page_size(&source, page_size);
            writer.execute_batch(
                r#"PRAGMA synchronous = OFF;
                   INSERT INTO ItemTable VALUES ('composerHeaders', '[{"composerId":"published"}]');"#,
            ).unwrap();
            let path = root.join("Cursor/User/globalStorage/state.vscdb");
            let wal = cursor_sidecar(&path, "-wal");
            let shm = cursor_sidecar(&path, "-shm");
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::copy(&source, &path).unwrap();
            let published_len = fs::copy(&source_wal, &wal).unwrap() as usize;
            fs::copy(&source_shm, &shm).unwrap();

            // Let SQLite generate a valid commit frame, then append only that
            // frame to the fixture WAL without publishing the new SHM header.
            writer.execute(
                r#"UPDATE ItemTable SET value = '[{"composerId":"unpublished"}]' WHERE key = 'composerHeaders'"#,
                [],
            ).unwrap();
            let bytes = fs::read(&source_wal).unwrap();
            assert_eq!(&bytes[..published_len], fs::read(&wal).unwrap());
            let frame = &bytes[published_len..];
            assert_eq!(frame.len() as u64, super::CURSOR_WAL_FRAME_HDR_BYTES + u64::from(page_size));
            assert_ne!(&frame[4..8], &[0; 4], "expected a commit frame");
            fs::OpenOptions::new().append(true).open(&wal).unwrap().write_all(frame).unwrap();

            let now = super::now_ms();
            let mut cache = CursorCache::default();
            let poll = |cache: &mut CursorCache, elapsed| super::probe_cursor_at(
                &home, &root, CursorProcesses::default(), cache, now + elapsed, 0,
            );
            poll(&mut cache, 0);
            let published = cache.dbs[&path].stamp.unwrap();
            assert_eq!(cache.dbs[&path].headers.len(), 1);
            assert!(cache.dbs[&path].headers.contains_key("published"));

            let mut half_written = fs::read(&shm).unwrap();
            half_written[super::CURSOR_WAL_INDEX_HDR_BYTES + 8] ^= 1;
            fs::write(&shm, &half_written).unwrap();
            assert_cursor_busy(read_cursor_fixture(&path));
            poll(&mut cache, 1000);
            assert!(cache.dbs[&path].stamp == Some(published));
            assert_eq!(cache.dbs[&path].headers.len(), 1);
            assert!(cache.dbs[&path].headers.contains_key("published"));
            assert!(cache.dbs[&path].budget_exceeded_stamp.is_none());

            half_written[8] ^= 1;
            fs::write(&shm, half_written).unwrap();
            assert_cursor_busy(read_cursor_fixture(&path)); // Matching copies, stale checksums.

            // Publishing both copies, without any main/WAL change, invalidates
            // the successful cache anchor and makes the committed frame visible.
            fs::copy(&source_shm, &shm).unwrap();
            poll(&mut cache, 2000);
            let state = &cache.dbs[&path];
            assert!(state.stamp.unwrap().files == published.files);
            assert_eq!(state.headers.len(), 1);
            assert!(state.headers.contains_key("unpublished"));
        }
    }

    fn assert_cursor_wal_rejection_preserves_cache(
        invalidate: impl FnOnce(&Path, &Path, &Connection),
    ) {
        use super::{cursor_sidecar, CursorCache, CursorProcesses};

        let temp = tempfile::tempdir().unwrap();
        let home = fixture_home(&temp);
        let root = home.join("store");
        let source = home.join("source.vscdb");
        let writer = cursor_fixture_db(&source);
        writer.execute_batch(
            r#"INSERT INTO ItemTable VALUES ('composerHeaders', '[{"composerId":"baseline"}]');
               INSERT INTO ItemTable VALUES ('composer.thinkTime.turnEnds', '{"turnEnds":[{"endedAt":42}]}');
               INSERT INTO cursorDiskKV VALUES ('composerData:baseline', '{"status":"running"}');"#,
        ).unwrap();
        let path = root.join("Cursor/User/globalStorage/state.vscdb");
        let wal = cursor_sidecar(&path, "-wal");
        let source_wal = cursor_sidecar(&source, "-wal");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::copy(&source, &path).unwrap();
        let baseline_wal_len = fs::copy(&source_wal, &wal).unwrap();
        fs::copy(cursor_sidecar(&source, "-shm"), cursor_sidecar(&path, "-shm")).unwrap();

        let now = super::now_ms();
        let mut cache = CursorCache::default();
        let poll = |cache: &mut CursorCache, elapsed| super::probe_cursor_at(
            &home, &root, CursorProcesses::default(), cache, now + elapsed, 0,
        );
        let baseline = poll(&mut cache, 0);
        assert_eq!(baseline.state, "working");
        let good_stamp = cache.dbs[&path].stamp.unwrap();
        let running_at = cache.dbs[&path].running_at;

        // Copy a complete new transaction without advancing the fixture's SHM.
        writer.execute_batch(
            r#"BEGIN;
               UPDATE ItemTable SET value = '[{"composerId":"unpublished"}]' WHERE key = 'composerHeaders';
               UPDATE ItemTable SET value = '{"turnEnds":[{"endedAt":43}]}' WHERE key = 'composer.thinkTime.turnEnds';
               COMMIT;"#,
        ).unwrap();
        assert!(fs::copy(&source_wal, &wal).unwrap() > baseline_wal_len);
        invalidate(&source, &path, &writer);

        assert_eq!(poll(&mut cache, 1000), baseline);
        let state = &cache.dbs[&path];
        assert!(state.stamp == Some(good_stamp));
        assert_eq!(state.ended_at, 42);
        assert_eq!(state.running_at, running_at);
        assert_eq!(state.headers.len(), 1);
        assert!(state.headers.contains_key("baseline"));
        assert!(state.budget_exceeded_stamp.is_none());
        assert_cursor_busy(read_cursor_fixture(&path));
    }

    #[test]
    fn cursor_database_rejects_nonempty_wal_without_shm_and_keeps_cache() {
        assert_cursor_wal_rejection_preserves_cache(|_, path, _| {
            fs::remove_file(super::cursor_sidecar(path, "-shm")).unwrap();
        });
    }

    #[test]
    fn cursor_database_rejects_truncated_published_wal_and_keeps_cache() {
        use super::cursor_sidecar;

        assert_cursor_wal_rejection_preserves_cache(|source, path, writer| {
            writer.execute("INSERT INTO ItemTable VALUES ('unmonitored', 'final commit')", []).unwrap();
            let len = |db| fs::metadata(cursor_sidecar(db, "-wal")).unwrap().len();
            assert!(len(path) < len(source));
            // Publish the final commit's SHM without its WAL frames. The WAL
            // still has a complete earlier commit that SQLite could replay.
            fs::copy(cursor_sidecar(source, "-shm"), cursor_sidecar(path, "-shm")).unwrap();
        });
    }

    #[test]
    fn cursor_database_discards_results_when_shm_appears_or_changes_during_query() {
        use super::cursor_sidecar;

        let temp = tempfile::tempdir().unwrap();
        let home = fixture_home(&temp);
        let source = home.join("source.vscdb");
        let source_shm = cursor_sidecar(&source, "-shm");
        let source_wal = cursor_sidecar(&source, "-wal");
        let writer = cursor_fixture_db(&source);
        writer.execute_batch(
            r#"INSERT INTO ItemTable VALUES ('composerHeaders', '[{"composerId":"old"}]');
               PRAGMA wal_checkpoint(TRUNCATE);"#,
        ).unwrap();
        let path = home.join("state.vscdb");
        let shm = cursor_sidecar(&path, "-shm");
        let wal = cursor_sidecar(&path, "-wal");
        fs::copy(&source, &path).unwrap();
        assert_eq!(fs::copy(&source_wal, &wal).unwrap(), 0);

        let read_while_changing_shm = |change: &dyn Fn()| {
            let files = super::open_cursor_db_files(&path).unwrap().unwrap();
            let mut budget = super::ScanBudget::new(0, 0, super::CURSOR_MAX_TOTAL_BYTES_PER_SCAN);
            let mut queried = false;
            let result = super::with_cursor_db_connection(files, &mut budget, None, |conn| {
                let snapshot = super::query_cursor_snapshot(conn).unwrap();
                assert_eq!(snapshot.headers[0].composer_id, "old");
                queried = true;
                change();
                Ok(())
            });
            assert!(queried);
            assert_cursor_busy(result);
        };
        read_while_changing_shm(&|| { fs::copy(&source_shm, &shm).unwrap(); });

        #[cfg(unix)]
        {
            fs::remove_file(&shm).unwrap();
            read_while_changing_shm(&|| {
                std::os::unix::fs::symlink(home.join("missing-shm"), &shm).unwrap();
            });
            assert_cursor_busy(read_cursor_fixture(&path));
            fs::remove_file(&shm).unwrap();
        }

        writer.execute("INSERT INTO ItemTable VALUES ('unmonitored', 'new WAL generation')", []).unwrap();
        fs::copy(&source_wal, &wal).unwrap();
        fs::copy(&source_shm, &shm).unwrap();
        writer.execute(
            r#"UPDATE ItemTable SET value = '[{"composerId":"new"}]' WHERE key = 'composerHeaders'"#,
            [],
        ).unwrap();
        read_while_changing_shm(&|| { fs::write(&shm, fs::read(&source_shm).unwrap()).unwrap(); });
    }

    #[test]
    fn cursor_database_vfs_charges_the_shared_read_budget() {
        let temp = tempfile::tempdir().unwrap();
        let path = fixture_home(&temp).join("state.vscdb");
        let _db = cursor_fixture_db(&path);
        let files = super::open_cursor_db_files(&path).unwrap().unwrap();
        let mut budget = super::ScanBudget::new(0, 0, 1024);
        assert!(matches!(super::read_cursor_db(files, &mut budget, None),
            Err(super::CursorDbReadError::ScanBudgetExhausted)));
        assert!(budget.bytes_left < 1024);
        assert!(read_cursor_fixture(&path).is_ok());
    }

    #[test]
    fn cursor_database_backs_off_unchanged_over_budget_wal_until_checkpoint() {
        use super::{open_cursor_db_files, CursorCache, CursorProcesses, ScanBudget, CURSOR_MAX_TOTAL_BYTES_PER_SCAN};

        let temp = tempfile::tempdir().unwrap();
        let home = fixture_home(&temp);
        let root = home.join("store");
        let path = root.join("Cursor/User/globalStorage/state.vscdb");
        let writer = cursor_fixture_db(&path);
        writer.execute(
            r#"INSERT INTO ItemTable VALUES ('composerHeaders', '[{"composerId":"baseline"}]')"#,
            [],
        ).unwrap();
        let now = super::now_ms();
        let poll = |cache: &mut CursorCache, elapsed, bytes| {
            let mut budget = ScanBudget::new(0, 0, bytes);
            let status = super::probe_cursor_with_budget(
                &home, &root, CursorProcesses::default(), cache, now + elapsed, 0, &mut budget,
            );
            (status, bytes - budget.bytes_left)
        };
        let allowance = CURSOR_MAX_TOTAL_BYTES_PER_SCAN;
        let mut cache = CursorCache::default();
        poll(&mut cache, 0, 1024);
        assert!(cache.dbs[&path].budget_exceeded_stamp.is_none(), "shared budget is transient");
        let (baseline, _) = poll(&mut cache, 1000, allowance);
        let good_stamp = cache.dbs[&path].stamp.unwrap();
        assert!(cache.dbs[&path].headers.contains_key("baseline"));

        writer.execute_batch(
            r#"BEGIN;
               UPDATE ItemTable SET value = '[{"composerId":"large-wal"}]' WHERE key = 'composerHeaders';
               INSERT INTO ItemTable VALUES ('unmonitored', zeroblob(9500000));
               COMMIT;"#,
        ).unwrap();
        let oversized = open_cursor_db_files(&path).unwrap().unwrap().stamp;
        assert!(oversized.wal.unwrap().len > super::CURSOR_MAX_DB_BYTES_PER_SCAN);
        let (status, bytes) = poll(&mut cache, 2000, allowance);
        assert!(bytes > 0);
        assert_eq!(status, baseline);
        assert!(cache.dbs[&path].budget_exceeded_stamp == Some(oversized));
        for elapsed in [3000, 4000] {
            let (status, bytes) = poll(&mut cache, elapsed, allowance);
            assert_eq!(bytes, 0, "unchanged over-budget WAL must not read bytes");
            assert_eq!(status, baseline);
            assert!(cache.dbs[&path].stamp == Some(good_stamp));
            assert!(cache.dbs[&path].headers.contains_key("baseline"));
        }

        writer.execute_batch(
            r#"PRAGMA wal_checkpoint(TRUNCATE);
               UPDATE ItemTable SET value = '[{"composerId":"checkpointed"}]' WHERE key = 'composerHeaders';"#,
        ).unwrap();
        let (_, bytes) = poll(&mut cache, 5000, allowance);
        assert!(bytes > 0);
        let state = &cache.dbs[&path];
        assert!(state.budget_exceeded_stamp.is_none());
        assert!(state.stamp.unwrap().files.wal.unwrap().len < oversized.wal.unwrap().len);
        assert_eq!(state.headers.len(), 1);
        assert!(state.headers.contains_key("checkpointed"));
    }

    #[test]
    fn cursor_cache_caps_database_slots_and_keeps_latest_composers() {
        use super::{probe_cursor_at, CursorCache, CursorProcesses, CURSOR_MAX_COMPOSERS_PER_DB};

        let temp = tempfile::tempdir().unwrap();
        let home = fixture_home(&temp);
        let mut cache = CursorCache::default();
        for root in [home.join("store-1"), home.join("store-2")] {
            let writers: Vec<_> = ["Cursor", "Grok Build"].into_iter().map(|name| {
                cursor_fixture_db(&root.join(name).join("User/globalStorage/state.vscdb"))
            }).collect();
            let headers = (0..CURSOR_MAX_COMPOSERS_PER_DB + 2).map(|index| {
                json!({"composerId": format!("composer-{index}"), "lastUpdatedAt": index})
            }).collect::<Vec<_>>();
            writers[0].execute("INSERT INTO ItemTable VALUES ('composerHeaders', ?1)",
                [serde_json::to_vec(&headers).unwrap()]).unwrap();
            probe_cursor_at(&home, &root, CursorProcesses::default(), &mut cache, super::now_ms(), 0);
            assert_eq!(cache.dbs.len(), 2);
            assert!(cache.dbs.keys().all(|path| path.starts_with(&root)));
            let composers = &cache.dbs[&root.join("Cursor/User/globalStorage/state.vscdb")].headers;
            assert_eq!(composers.len(), CURSOR_MAX_COMPOSERS_PER_DB);
            assert!(!composers.contains_key("composer-0") && !composers.contains_key("composer-1"));
            assert!(composers.contains_key(&format!("composer-{}", CURSOR_MAX_COMPOSERS_PER_DB + 1)));
        }
    }

    fn session_monitor_fixture(home: &Path, group: &str, index: usize, at: u64) -> (PathBuf, PathBuf) {
        let session = format!("session-{index}");
        let cursor = home.join(".cursor/projects").join(group).join("agent-transcripts")
            .join(&session).join(format!("{session}.jsonl"));
        let grok = home.join(".grok/sessions").join(group).join(&session).join("events.jsonl");
        append_monitor_fixture(&cursor, json!({"type": "user"}));
        grok_fixture_event(&grok, 1, "turn_started", None, None);
        for path in [&cursor, &grok] {
            fs::OpenOptions::new().write(true).open(path).unwrap()
                .set_modified(std::time::UNIX_EPOCH + Duration::from_millis(at)).unwrap();
        }
        (cursor, grok)
    }

    #[test]
    fn cursor_and_grok_session_caches_evict_the_oldest_files() {
        use super::{CursorCache, CursorProcesses, GrokCliCache, CURSOR_MAX_TRANSCRIPTS_PER_SCAN, GROK_MAX_FILES_PER_SCAN};

        let temp = tempfile::tempdir().unwrap();
        let home = fixture_home(&temp);
        let root = home.join("store");
        let start = crate::token_stats::parse_iso8601_ms("2026-12-08T10:00:00Z").unwrap();
        let mut cursor = CursorCache::default();
        let mut grok = GrokCliCache::default();
        let limit = CURSOR_MAX_TRANSCRIPTS_PER_SCAN.max(GROK_MAX_FILES_PER_SCAN);
        let mut fixtures: Vec<_> = (0..limit)
            .map(|i| session_monitor_fixture(&home, "group", i, start + i as u64))
            .collect();
        super::probe_cursor_at(&home, &root, CursorProcesses::default(), &mut cursor, start, 0);
        super::probe_grok_cli(&home, &mut grok, start, 0);
        assert_eq!(cursor.transcripts.len(), CURSOR_MAX_TRANSCRIPTS_PER_SCAN);
        assert_eq!(grok.sessions.len(), GROK_MAX_FILES_PER_SCAN);

        fixtures.push(session_monitor_fixture(&home, "group", limit, start + limit as u64));
        super::probe_cursor_at(&home, &root, CursorProcesses::default(), &mut cursor, start + 1000, 0);
        super::probe_grok_cli(&home, &mut grok, start + 1000, 0);
        assert_eq!(cursor.transcripts.len(), CURSOR_MAX_TRANSCRIPTS_PER_SCAN);
        assert_eq!(grok.sessions.len(), GROK_MAX_FILES_PER_SCAN);
        assert!(cursor.transcripts.contains_key(&fixtures[limit].0));
        assert!(grok.sessions.contains_key(&fixtures[limit].1));
        assert!(!cursor.transcripts.contains_key(&fixtures[limit - CURSOR_MAX_TRANSCRIPTS_PER_SCAN].0));
        assert!(!grok.sessions.contains_key(&fixtures[limit - GROK_MAX_FILES_PER_SCAN].1));
    }

    #[test]
    fn cursor_and_grok_share_entry_and_byte_budgets_across_groups() {
        use super::{CursorCache, CursorProcesses, GrokCliCache, ScanBudget, SessionLayout};

        let temp = tempfile::tempdir().unwrap();
        let home = fixture_home(&temp);
        let start = crate::token_stats::parse_iso8601_ms("2026-12-08T10:00:00Z").unwrap();
        session_monitor_fixture(&home, "a", 1, start + 1);
        session_monitor_fixture(&home, "a", 2, start + 2);
        session_monitor_fixture(&home, "b", 3, start + 3);
        let (latest_cursor, latest_grok) = session_monitor_fixture(&home, "b", 4, start + 4);
        for layout in [SessionLayout::Cursor, SessionLayout::Grok("events.jsonl")] {
            let mut budget = ScanBudget::new(3, 8, 4096);
            let candidates = super::recent_session_files(&home, layout, &mut budget, |_, _| true);
            assert_eq!(candidates.len(), 2);
            assert_eq!(budget.entries_left, 0);
            assert_eq!(super::recent_session_files(&home, layout, &mut ScanBudget::new(8, 8, 4096), |_, _| true).len(), 4);
        }

        let bytes_for = |path: &Path| fs::metadata(path).unwrap().len();
        let now = start + 1000;
        let mut cursor = CursorCache { started_at: Some(start), ..Default::default() };
        super::probe_cursor_with_budget(&home, &home.join("store"), CursorProcesses::default(),
            &mut cursor, now, 0, &mut ScanBudget::new(8, 8, bytes_for(&latest_cursor)));
        assert_eq!(cursor.transcripts.len(), 4);
        assert_eq!(cursor.transcripts.iter().filter(|(_, state)| state.stamp.is_some())
            .map(|(path, _)| path).collect::<Vec<_>>(), [&latest_cursor]);

        let mut grok = GrokCliCache { started_at: Some(start), ..Default::default() };
        super::probe_grok_with_budget(&home, &mut grok, now, 0, &mut ScanBudget::new(8, 8, bytes_for(&latest_grok)));
        assert_eq!(grok.sessions.len(), 4);
        assert_eq!(grok.sessions.iter().filter(|(_, state)| state.summary.working.is_some())
            .map(|(path, _)| path).collect::<Vec<_>>(), [&latest_grok]);
    }

    #[test]
    fn cursor_probe_vscdb_and_transcript_lifecycle() {
        let temp = tempfile::tempdir().unwrap();
        let home = fixture_home(&temp);
        let root = home.join("appdata #1%");
        let path = root.join("Grok Build/User/globalStorage/state.vscdb");
        let db = cursor_fixture_db(&path);
        let header_key = "composer.composerHeaders";
        let alternate_key = "composerHeaders";
        let put_header = |key, unread, pending, plan| {
            let composers = json!([
                {"composerId":"historical", "hasUnreadMessages":true},
                {"composerId":"fixture-turn", "lastUpdatedAt":123, "hasUnreadMessages":unread,
                 "hasBlockingPendingActions":pending, "hasPendingPlan":plan, "name":"FIXTURE_PRIVATE_BODY"}
            ]);
            let value = if key == header_key {
                json!({"allComposers":composers, "selectedComposerIds":["fixture-turn"]})
            } else {
                composers
            };
            db.execute("INSERT OR REPLACE INTO ItemTable VALUES (?1, ?2)",
                rusqlite::params![key, value.to_string().into_bytes()]).unwrap();
        };
        let put_status = |status| {
            let value = json!({"status":status, "conversation":[{"text":"FIXTURE_PRIVATE_BODY"}]});
            db.execute("INSERT OR REPLACE INTO cursorDiskKV VALUES ('composerData:fixture-turn', ?1)",
                [value.to_string()]).unwrap();
        };
        let put_end = |ended_at| {
            db.execute("INSERT OR REPLACE INTO ItemTable VALUES ('composer.thinkTime.turnEnds', ?1)",
                [json!({"turnEnds":[{"endedAt":ended_at}]}).to_string()]).unwrap();
        };
        db.execute(
            "INSERT INTO ItemTable VALUES ('cursorAuth/accessToken', ?1)",
            [r#"{"composerId":"decoy","hasBlockingPendingActions":true,"secret":"FIXTURE_PRIVATE_CREDENTIAL"}"#],
        ).unwrap();
        put_header(header_key, false, false, false);
        put_status("completed");
        put_end(100);
        assert!(super::cursor_sidecar(&path, "-wal").is_file());
        let cursor_only = super::CursorProcesses { cursor: true, grok_build: false };
        assert_eq!(super::cursor_idle_status(&home, &root, cursor_only).name, "Cursor");

        let transcript = home.join(".cursor/projects/proj/agent-transcripts/session/session.jsonl");
        append_monitor_fixture(&transcript, json!({"type":"turn_ended", "output":"FIXTURE_PRIVATE_BODY"}));
        let start = super::now_ms();
        let mut cache = super::CursorCache::default();
        let mut poll = |elapsed, dismissed_at| super::probe_cursor_at(
            &home, &root, super::CursorProcesses { cursor: false, grok_build: true },
            &mut cache, start + elapsed, dismissed_at,
        );
        let cold = poll(0, 0);
        assert_eq!((cold.name.as_str(), cold.state.as_str()), ("Grok Build", "idle"));
        append_monitor_fixture(&transcript, json!({"type":"user","message":{"content":"FIXTURE_PRIVATE_BODY"}}));
        assert_eq!(poll(1_000, 0).state, "working");
        append_monitor_fixture(&transcript, json!({"type":"turn_ended","result":"FIXTURE_PRIVATE_BODY"}));
        let cli_done = poll(2_000, 0);
        assert_eq!(cli_done.detail, "已完成");
        assert_eq!(poll(2_001, start + 2_000).state, "idle");

        put_status("running");
        let working = poll(3_000, 0);
        assert_eq!((working.state.as_str(), working.detail.as_str()), ("working", "执行中…"));
        put_header(header_key, false, false, true);
        let waiting = poll(4_000, 0);
        assert_eq!((waiting.state.as_str(), waiting.detail.as_str()), ("attention", "待确认"));
        put_header(header_key, false, true, false);
        assert_eq!(poll(5_000, 0).updated_at, waiting.updated_at);
        assert_eq!(poll(5_001, start + 5_000).state, "working");

        put_header(header_key, false, false, false);
        put_status("completed");
        put_end(200);
        assert_eq!(poll(6_000, start + 5_000).detail, "已完成");
        db.execute("DELETE FROM ItemTable WHERE key = ?1", [header_key]).unwrap();
        put_header(alternate_key, true, false, false);
        let unread = poll(7_000, start + 6_001);
        assert_eq!(unread.detail, "已完成");
        assert_eq!(poll(7_001 + super::ATTENTION_DONE_TTL_MS, 0).state, "idle");
        for status in [cold, working, waiting, cli_done, unread] {
            assert!(!serde_json::to_string(&status).unwrap().contains("FIXTURE_PRIVATE"));
        }

        // BEGIN EXCLUSIVE is not reader-blocking in normal WAL mode. Use the same DB
        // in rollback mode here to verify the actual SQLITE_BUSY path after the WAL checks.
        db.execute_batch("PRAGMA journal_mode = DELETE;").unwrap();
        put_status("generating");
        let warm = poll(43_000, 0);
        assert_eq!(warm.state, "working");
        fs::OpenOptions::new().write(true).open(&path).unwrap()
            .set_modified(SystemTime::now() + Duration::from_secs(2)).unwrap();
        db.execute_batch("BEGIN EXCLUSIVE;").unwrap();
        assert_cursor_busy(read_cursor_fixture(&path));
        // Unix closes release POSIX locks owned by the same process. The actual
        // Cursor writer is separate; re-acquire the fixture writer's lock here.
        db.execute_batch("ROLLBACK; BEGIN EXCLUSIVE;").unwrap();
        assert_eq!(poll(100_000, 0), warm);
        db.execute_batch("ROLLBACK;").unwrap();
        put_status("completed");
        assert_eq!(poll(101_000, 0).state, "idle");

        use super::{cursor_process_kind as process, CursorProcess};
        for executable in [
            "CursorUIViewService",
            "/System/Library/Frameworks/AppKit.framework/Support/CursorUIViewService",
            "/Applications/Recordly Native Cursor.app/Contents/MacOS/Recordly Native Cursor",
            "Cursor Helper",
            r"Unrelated\Cursor",
        ] {
            assert_eq!(process(executable, false), None);
        }
        assert_eq!(process(r"C:\Tools\Recordly Native Cursor.exe", true), None);
        assert_eq!(process("CursorUIViewService.exe", true), None);
        assert_eq!(process("/Applications/Grok Build.app/Contents/MacOS/Grok Build", false), Some(CursorProcess::GrokBuild));
        assert_eq!(process("/Applications/Cursor.app/Contents/MacOS/Cursor", false), Some(CursorProcess::Cursor));
        assert_eq!(process("cursor-agent", false), Some(CursorProcess::Cursor));
        assert_eq!(process(r"C:\Tools\CuRsOr.EXE", true), Some(CursorProcess::Cursor));
        assert_eq!(process("GROK BUILD.exe", true), Some(CursorProcess::GrokBuild));
        assert_eq!(process("cursor-agent.exe", true), Some(CursorProcess::Cursor));
    }

    #[cfg(unix)]
    #[test]
    fn cursor_and_grok_probes_reject_symlinks() {
        use std::os::unix::fs::symlink;

        let temp = tempfile::tempdir().unwrap();
        let base = fixture_home(&temp);
        let home = base.join("home");
        let root = home.join("appdata");
        let real = base.join("elsewhere");
        let real_db = real.join("state.vscdb");
        let writer = cursor_fixture_db(&real_db);
        writer.execute(
            "INSERT INTO ItemTable VALUES ('composer.composerHeaders', '[{\"composerId\":\"fixture-turn\"}]')", [],
        ).unwrap();
        writer.execute("INSERT INTO cursorDiskKV VALUES ('composerData:fixture-turn', '{\"status\":\"running\"}')", []).unwrap();
        let storage = root.join("Cursor/User/globalStorage");
        fs::create_dir_all(&storage).unwrap();
        symlink(&real_db, storage.join("state.vscdb")).unwrap();
        symlink(&real, root.join("Grok Build")).unwrap();
        assert!(super::open_cursor_db_files(&storage.join("state.vscdb")).is_err());
        assert!(super::open_cursor_db_files(&root.join("Grok Build/User/globalStorage/state.vscdb")).is_err());
        let safe_db_path = root.join("Grok Build Real/User/globalStorage/state.vscdb");
        let _safe_writer = cursor_fixture_db(&safe_db_path);
        fs::rename(super::cursor_sidecar(&safe_db_path, "-wal"), super::cursor_sidecar(&safe_db_path, "-saved")).unwrap();
        symlink(super::cursor_sidecar(&real_db, "-wal"), super::cursor_sidecar(&safe_db_path, "-wal")).unwrap();
        assert!(super::open_cursor_db_files(&safe_db_path).is_err());

        let ext_cursor = real.join("cursor.jsonl");
        let ext_session = real.join("session");
        let ext_grok = ext_session.join("events.jsonl");
        let transcript_dir = home.join(".cursor/projects/p/agent-transcripts");
        let work_dir = home.join(".grok/sessions/cwd");
        fs::create_dir_all(transcript_dir.join("file")).unwrap();
        fs::create_dir_all(work_dir.join("file")).unwrap();
        fs::create_dir_all(&ext_session).unwrap();
        symlink(&ext_cursor, transcript_dir.join("file/file.jsonl")).unwrap();
        symlink(&ext_session, transcript_dir.join("session")).unwrap();
        symlink(&ext_grok, work_dir.join("file/events.jsonl")).unwrap();
        symlink(&ext_session, work_dir.join("session")).unwrap();

        let now = crate::token_stats::parse_iso8601_ms("2026-12-08T10:00:00Z").unwrap();
        let mut cursor = super::CursorCache::default();
        let mut grok = super::GrokCliCache::default();
        let processes = super::CursorProcesses::default();
        assert_eq!(super::probe_cursor_at(&home, &root, processes, &mut cursor, now, 0).state, "idle");
        assert_eq!(super::probe_grok_cli(&home, &mut grok, now, 0).state, "idle");
        append_monitor_fixture(&ext_cursor, json!({"type":"user","content":"FIXTURE_PRIVATE_BODY"}));
        append_monitor_fixture(&ext_session.join("session.jsonl"), json!({"type":"turn_ended"}));
        grok_fixture_event(&ext_grok, 1, "permission_requested", None, Some("fixture"));
        let later = now + 1_000;
        assert_eq!(super::probe_cursor_at(&home, &root, processes, &mut cursor, later, 0).state, "idle");
        assert_eq!(super::probe_grok_cli(&home, &mut grok, later, 0).state, "idle");
        assert!(cursor.transcripts.is_empty() && cursor.dbs.is_empty());
        assert!(grok.sessions.is_empty());
    }

    #[test]
    fn cursor_does_not_create_sidecars_for_closed_wal_database() {
        let temp = tempfile::tempdir().unwrap();
        let home = fixture_home(&temp);
        let root = home.join("appdata");
        let path = root.join("Cursor/User/globalStorage/state.vscdb");
        drop(cursor_fixture_db(&path));
        let wal = super::cursor_sidecar(&path, "-wal");
        let shm = super::cursor_sidecar(&path, "-shm");
        assert!(!wal.exists() && !shm.exists());
        assert!(read_cursor_fixture(&path).is_err());
        assert!(!wal.exists() && !shm.exists());
        let mut cache = super::CursorCache::default();
        let status = super::probe_cursor_at(
            &home, &root, super::CursorProcesses::default(), &mut cache, super::now_ms(), 0,
        );
        assert_eq!(status.state, "idle");
        assert!(!wal.exists() && !shm.exists());
    }

    #[test]
    fn scan_once_includes_cursor_and_grok_and_respects_disabled_tools() {
        let temp = tempfile::tempdir().unwrap();
        let home = fixture_home(&temp);
        let mut cache = MonitorCache::default();
        let state = AiMonitorState::new();
        state.monitor.lock().unwrap().disabled_tools = super::default_statuses()
            .into_iter()
            .filter(|s| !matches!(s.id.as_str(), "cursor" | "grok"))
            .map(|s| s.id)
            .collect();
        let start = crate::token_stats::parse_iso8601_ms("2026-12-08T10:00:00Z").unwrap();
        let cursor_root = home.join("appdata");
        let events = home.join(".grok/sessions/cwd/session/events.jsonl");
        let transcript = home.join(".cursor/projects/proj/agent-transcripts/session/session.jsonl");
        let mut poll = |elapsed| -> (super::AiToolStatus, super::AiToolStatus) {
            let disabled = state.monitor.lock().unwrap().disabled_tools.clone();
            let list =
                super::scan_once_in(&mut cache, &disabled, &home, &cursor_root, start + elapsed);
            let status = |id| list.iter().find(|s| s.id == id).unwrap().clone();
            (status("cursor"), status("grok"))
        };
        let (c, g) = poll(0);
        assert_eq!((c.state.as_str(), g.state.as_str()), ("idle", "idle"));
        append_monitor_fixture(&transcript, json!({"type":"user"}));
        grok_fixture_event(&events, 1, "turn_started", None, None);
        let usage = events.with_file_name("usage.json");
        fs::write(&usage, json!({
            "sessionId":"fixture",
            "turns":[{"turnNumber":1,"endedAt":"2026-12-08T10:00:01Z","inputTokens":100,"outputTokens":180}]
        }).to_string()).unwrap();
        fs::OpenOptions::new().write(true).open(usage).unwrap()
            .set_modified(std::time::UNIX_EPOCH + Duration::from_millis(start + 1_000)).unwrap();
        let (c, g) = poll(1_000);
        assert_eq!((c.state.as_str(), g.state.as_str()), ("working", "working"));
        assert!(c.throughput.is_none());
        let rate = g.throughput.unwrap();
        assert!(rate.supported);
        assert_eq!(rate.rate_state, super::RateState::Thinking);
        assert_eq!((rate.output_tps, rate.measured_at), (0.0, None));
        state.monitor.lock().unwrap().disabled_tools.extend(["cursor".into(), "grok".into()]);
        append_monitor_fixture(&transcript, json!({"type":"turn_ended"}));
        grok_fixture_event(&events, 2, "turn_ended", None, None);
        let (c, g) = poll(2_000);
        for status in [c, g] {
            assert_eq!(status.state, "idle");
            assert!(status.detail.is_empty() && status.throughput.is_none());
        }
        state.monitor.lock().unwrap().disabled_tools.retain(|id| id != "cursor" && id != "grok");
        let (c, g) = poll(3_000);
        assert_eq!((c.state.as_str(), g.state.as_str()), ("idle", "idle"));
        append_monitor_fixture(&transcript, json!({"type":"user"}));
        grok_fixture_event(&events, 4, "phase_changed", Some("streaming_text"), None);
        let (c, g) = poll(4_000);
        assert_eq!((c.state.as_str(), g.state.as_str()), ("working", "working"));
    }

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
        let a0 = probe_antigravity(&root, &mut cache, now, true);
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

        let a1 = probe_antigravity(&root, &mut cache, now + 2_500, true);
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

        let a2 = probe_antigravity(&root, &mut cache, now + 5_000, true);
        let w2 = probe_workbuddy(&root, &mut cache, now + 5_000);
        assert_eq!(a2.state, "attention");
        assert_eq!(a2.detail, "已完成 · Done A");
        assert_eq!(w2.state, "attention");
        assert_eq!(w2.detail, "待确认 · Confirm W");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn attention_override_clears_the_claude_stream_from_the_published_status() {
        use crate::token_stats::RateState;
        let temp = tempfile::tempdir().unwrap();
        let root = fixture_home(&temp);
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
        let now = crate::token_stats::parse_iso8601_ms("2026-11-28T03:00:54Z").unwrap();
        let disabled = super::default_statuses().into_iter().filter(|status| status.id != "claude")
            .map(|s| s.id).collect();
        let mut cache = MonitorCache::default();
        let scan = |cache: &mut MonitorCache, at| {
            super::scan_once_in(cache, &disabled, &root, &root.join("cursor"), at)
                .into_iter().find(|s| s.id == "claude").unwrap()
        };
        let initial = scan(&mut cache, now);
        let rate = initial.throughput.unwrap();
        assert_eq!((initial.state.as_str(), rate.rate_state, rate.output_tps), ("working", RateState::Streaming, 35.0));

        let custom = root.join(".config/vibepaw/ai-status.json");
        fs::create_dir_all(custom.parent().unwrap()).unwrap();
        fs::write(custom, json!([{"id":"claude", "state":"attention", "detail":"待确认", "updated_at":now+1}]).to_string()).unwrap();
        let waiting = scan(&mut cache, now + 1);
        let rate = waiting.throughput.unwrap();
        assert_eq!(waiting.state, "attention");
        assert_eq!((rate.rate_state, rate.output_tps, rate.measured_at), (RateState::Unsupported, 0.0, None));
    }

    #[test]
    fn orca_parses_single_and_multi_working_and_bot_items() {
        let single_json = r#"{
            "ok": true,
            "result": {
                "worktrees": [
                    {
                        "worktreeId": "wt-1",
                        "displayName": "feat-orca-monitor",
                        "bot": "键盘宠产品经理",
                        "status": "working",
                        "sidebarStatus": "working",
                        "unread": false,
                        "lastActivityAt": 2000,
                        "agents": [
                            {
                                "orcaSessionId": "sess-1",
                                "state": "working",
                                "taskTitle": "实现 Orca AI 对话进度监控",
                                "updatedAt": 2100,
                                "activity": { "listed": true, "status": "working", "unread": true }
                            }
                        ]
                    }
                ]
            }
        }"#;
        let snap1 = parse_orca_worktree_ps(single_json).expect("parse single");
        assert_eq!(snap1.working.len(), 1);
        assert_eq!(snap1.active_bots, vec!["键盘宠产品经理"]);

        let now = 1_000_000u64;
        let stamp = Some(FileStamp { mtime_ms: now, len: 100 });
        let mut oc = OrcaCache::default();
        let st1 = probe_orca_with(
            true,
            true,
            stamp,
            &mut oc,
            0,
            true,
            now,
            || Some(single_json.to_string()),
            |_| Some(r#"{"ok":true,"result":{"items":[]}}"#.to_string()),
        );
        assert_eq!(st1.state, "working");
        assert!(st1.detail.starts_with("feat-orca-monitor · "));
        assert!(st1.detail.contains("实现 Orca"));

        // 多任务并行 working -> 运行中 (2) · <最新工作区名>
        let multi_json = r#"{
            "ok": true,
            "result": {
                "worktrees": [
                    {
                        "worktreeId": "wt-1",
                        "displayName": "feat-orca-monitor",
                        "status": "working",
                        "lastActivityAt": 2000,
                        "agents": [
                            { "orcaSessionId": "sess-1", "state": "working", "taskTitle": "Task 1", "updatedAt": 2100 }
                        ]
                    },
                    {
                        "worktreeId": "wt-2",
                        "displayName": "release-1-6-6",
                        "status": "working",
                        "lastActivityAt": 3000,
                        "agents": [
                            { "orcaSessionId": "sess-2", "state": "working", "taskTitle": "Task 2", "updatedAt": 3200 }
                        ]
                    }
                ]
            }
        }"#;
        let st2 = probe_orca_with(
            true,
            true,
            Some(FileStamp { mtime_ms: now + 3_500, len: 120 }),
            &mut oc,
            0,
            true,
            now + 3_500,
            || Some(multi_json.to_string()),
            |_| None,
        );
        assert_eq!(st2.state, "working");
        assert_eq!(st2.detail, "运行中 (2) · release-1-6-6");

        let bot_items_json = r#"{
            "ok": true,
            "result": {
                "botName": "键盘宠产品经理",
                "items": [
                    { "uid": "u1", "number": 16, "title": "请确认 v1.6.7 发版方案", "status": "needs_you", "updatedAt": 5000 },
                    { "uid": "u2", "number": 12, "title": "等待 CI", "status": "waiting", "updatedAt": 5100 }
                ]
            }
        }"#;
        let parsed_items = parse_orca_bot_items(bot_items_json).expect("parse bot items");
        assert_eq!(parsed_items.len(), 1);
        assert_eq!(parsed_items[0].title, "请确认 v1.6.7 发版方案");
    }

    #[test]
    fn orca_probe_lifecycle_done_unread_waiting_and_dismiss() {
        let now = 5_000_000u64;
        let mut oc = OrcaCache::default();
        let stamp = |dt: u64, len: u64| Some(FileStamp { mtime_ms: now + dt, len });

        // 1. 冷启动基线：已有历史已完成且 unread=true 的会话，绝不误报 attention
        let baseline_done_unread = r#"{
            "ok": true,
            "result": {
                "worktrees": [
                    {
                        "worktreeId": "wt-old",
                        "displayName": "old-release",
                        "status": "inactive",
                        "sidebarStatus": "done",
                        "lastActivityAt": 1000,
                        "agents": [
                            {
                                "orcaSessionId": "sess-old",
                                "state": "done",
                                "updatedAt": 1000,
                                "activity": { "listed": true, "status": "done", "unread": true }
                            }
                        ]
                    }
                ]
            }
        }"#;
        let s0 = probe_orca_with(
            true,
            true,
            stamp(0, 10),
            &mut oc,
            0,
            false,
            now,
            || Some(baseline_done_unread.to_string()),
            |_| None,
        );
        assert_eq!(s0.state, "idle");

        // 2. 新会话开始运行 -> working
        let working_json = r#"{
            "ok": true,
            "result": {
                "worktrees": [
                    {
                        "worktreeId": "wt-1",
                        "displayName": "feat-orca-monitor",
                        "bot": "键盘宠产品经理",
                        "status": "working",
                        "lastActivityAt": 2000,
                        "agents": [
                            {
                                "orcaSessionId": "sess-1",
                                "state": "working",
                                "taskTitle": "编写 Orca 探针",
                                "updatedAt": 2000,
                                "activity": { "listed": true, "status": "working", "unread": true }
                            }
                        ]
                    }
                ]
            }
        }"#;
        let s1 = probe_orca_with(
            true,
            true,
            stamp(3_000, 20),
            &mut oc,
            0,
            true,
            now + 3_000,
            || Some(working_json.to_string()),
            |_| Some(r#"{"ok":true,"result":{"items":[]}}"#.to_string()),
        );
        assert_eq!(s1.state, "working");

        // 3. working -> idle/done -> 触发 attention（已完成 · feat-orca-monitor）
        let finished_json = r#"{
            "ok": true,
            "result": {
                "worktrees": [
                    {
                        "worktreeId": "wt-1",
                        "displayName": "feat-orca-monitor",
                        "bot": "键盘宠产品经理",
                        "status": "inactive",
                        "sidebarStatus": "done",
                        "lastActivityAt": 3000,
                        "agents": [
                            {
                                "orcaSessionId": "sess-1",
                                "state": "done",
                                "updatedAt": 3000,
                                "activity": { "listed": true, "status": "done", "unread": true }
                            }
                        ]
                    }
                ]
            }
        }"#;
        let s2 = probe_orca_with(
            true,
            true,
            stamp(6_500, 30),
            &mut oc,
            0,
            true,
            now + 6_500,
            || Some(finished_json.to_string()),
            |_| Some(r#"{"ok":true,"result":{"items":[]}}"#.to_string()),
        );
        assert_eq!(s2.state, "attention");
        assert_eq!(s2.detail, "已完成 · feat-orca-monitor");

        // 4. 用户点 × 关闭（dismiss）后不再重复弹
        let dismissed_at = now + 7_000;
        oc.attention = None;
        let s3 = probe_orca_with(
            true,
            true,
            stamp(10_000, 35),
            &mut oc,
            dismissed_at,
            true,
            now + 10_000,
            || Some(finished_json.to_string()),
            |_| Some(r#"{"ok":true,"result":{"items":[]}}"#.to_string()),
        );
        assert_eq!(s3.state, "idle");

        // 5. 空闲工作区收到全新 unread 回复 -> attention（有新回复 · bot-chat）
        let new_unread_json = r#"{
            "ok": true,
            "result": {
                "worktrees": [
                    {
                        "worktreeId": "wt-bot",
                        "displayName": "bot-chat",
                        "status": "inactive",
                        "unread": true,
                        "lastActivityAt": 9000,
                        "agents": []
                    }
                ]
            }
        }"#;
        let s4 = probe_orca_with(
            true,
            true,
            stamp(13_500, 40),
            &mut oc,
            dismissed_at,
            true,
            now + 13_500,
            || Some(new_unread_json.to_string()),
            |_| None,
        );
        assert_eq!(s4.state, "attention");
        assert_eq!(s4.detail, "有新回复 · bot-chat");

        // 6. 出现 Needs you 待拍板项（且有工作区运行中）-> 优先提示 待确认 · ...
        let s5 = probe_orca_with(
            true,
            true,
            stamp(26_000, 50),
            &mut oc,
            now + 14_000,
            true,
            now + 26_000,
            || Some(working_json.to_string()),
            |_| {
                Some(
                    r#"{"ok":true,"result":{"items":[{"uid":"u99","title":"合并 v1.6.7 PR?","status":"needs_you","updatedAt":25000}]}}"#
                        .to_string(),
                )
            },
        );
        assert_eq!(s5.state, "attention");
        assert!(s5.detail.starts_with("待确认"));
        assert!(s5.detail.contains("合并 v1.6.7 PR?"));

        // 7. 关闭该待确认提醒后，若仍有任务在运行则平滑回落为 working，不反复重弹同一待确认
        oc.attention = None;
        oc.dismissed_wait_sig = oc.last_wait_sig.clone();
        let s6 = probe_orca_with(
            true,
            true,
            stamp(29_500, 55),
            &mut oc,
            now + 26_500,
            true,
            now + 29_500,
            || Some(working_json.to_string()),
            |_| {
                Some(
                    r#"{"ok":true,"result":{"items":[{"uid":"u99","title":"合并 v1.6.7 PR?","status":"needs_you","updatedAt":25000}]}}"#
                        .to_string(),
                )
            },
        );
        assert_eq!(s6.state, "working");
    }

    #[test]
    fn orca_probe_zero_process_when_uninstalled_or_idle_and_tolerates_bad_json() {
        let now = 9_000_000u64;
        let mut oc = OrcaCache::default();
        let mut calls = 0usize;

        // 1. 未安装 Orca：绝不调用 CLI
        let s_uninstalled = probe_orca_with(
            false,
            false,
            None,
            &mut oc,
            0,
            true,
            now,
            || {
                calls += 1;
                None
            },
            |_| None,
        );
        assert_eq!(s_uninstalled.state, "idle");
        assert!(!s_uninstalled.installed);
        assert_eq!(calls, 0);

        // 2. 已安装但目录超过 10 分钟无活动且无运行态：绝不空跑子进程
        let stale_stamp = Some(FileStamp {
            mtime_ms: now.saturating_sub(super::ORCA_ACTIVITY_WINDOW_MS + 60_000),
            len: 50,
        });
        let s_inactive = probe_orca_with(
            true,
            true,
            stale_stamp,
            &mut oc,
            0,
            true,
            now,
            || {
                calls += 1;
                None
            },
            |_| None,
        );
        assert_eq!(s_inactive.state, "idle");
        assert!(s_inactive.installed);
        assert_eq!(calls, 0);

        // 3. 空/异常 JSON：静默返回 idle 且不 panic
        let fresh_stamp = Some(FileStamp { mtime_ms: now, len: 60 });
        let s_bad = probe_orca_with(
            true,
            true,
            fresh_stamp,
            &mut oc,
            0,
            true,
            now,
            || {
                calls += 1;
                Some("{not valid json".into())
            },
            |_| None,
        );
        assert_eq!(s_bad.state, "idle");
        assert_eq!(calls, 1);

        // 4. 节流退避期内不重复调用 CLI
        let s_throttled = probe_orca_with(
            true,
            true,
            fresh_stamp,
            &mut oc,
            0,
            true,
            now + 1_000,
            || {
                calls += 1;
                Some(r#"{"ok":true,"result":{"worktrees":[]}}"#.into())
            },
            |_| None,
        );
        assert_eq!(s_throttled.state, "idle");
        assert_eq!(calls, 1);
    }

    #[test]
    fn grok_rate_tracks_phases_and_waits_for_matching_usage() {
        use crate::token_stats::RateState;
        let temp = tempfile::tempdir().unwrap();
        let home = fixture_home(&temp);
        let path = home.join(".grok/sessions/project/live/events.jsonl");
        let usage = path.with_file_name("usage.json");
        let start = crate::token_stats::parse_iso8601_ms("2026-12-08T10:00:00Z").unwrap();
        let mut cache = super::GrokCliCache::default();
        let mut poll = |elapsed| super::probe_grok_cli(&home, &mut cache, start + elapsed, 0);
        append_monitor_fixture(&path, json!({
            "ts":"2026-12-08T10:00:01Z","type":"turn_started","turn_number":7,"session_id":"fixture",
        }));
        assert_eq!(poll(1_000).state, "idle");
        assert_eq!(poll(2_000).state, "idle");
        grok_fixture_event(&path, 3, "first_token", None, None);
        let thinking = poll(3_000).throughput.unwrap();
        assert_eq!(thinking.rate_state, RateState::Thinking);
        assert_eq!(thinking.phase_started_at, Some(start + 1000));
        assert_eq!(thinking.measured_at, None);
        grok_fixture_event(&path, 4, "phase_changed", Some("streaming_text"), None);
        let text = poll(24_000).throughput.unwrap();
        assert_eq!(text.rate_state, RateState::Estimating);
        assert_eq!((text.phase_started_at, text.output_tps), (Some(start + 4000), 0.0));
        grok_fixture_event(&path, 25, "tool_started", None, Some("fixture"));
        grok_fixture_event(&path, 26, "tool_completed", None, Some("fixture"));
        let execution = poll(26_000).throughput.unwrap();
        assert_eq!((execution.rate_state, execution.phase_started_at), (RateState::Executing, Some(start + 25_000)));
        grok_fixture_event(&path, 31, "turn_ended", None, None);
        let done = poll(31_000);
        assert_eq!(done.state, "attention");
        assert_eq!(done.throughput.unwrap().rate_state, RateState::Unsupported);
        let write_snapshot = |session, number, output| fs::write(&usage, json!({
            "sessionId":session, "turns":[{"turnNumber":number,"endedAt":"2026-12-08T10:00:31.500000+00:00","outputTokens":output}]
        }).to_string()).unwrap();
        write_snapshot("fixture", 6, 99999);
        assert_eq!(poll(32_000).throughput.unwrap().last_turn_tokens, None);
        write_snapshot("elsewhere", 7, 8888);
        assert_eq!(poll(32_500).throughput.unwrap().last_turn_tokens, None);
        write_snapshot("fixture", 7, 610);
        let last = poll(33_000).throughput.unwrap();
        assert_eq!(last.rate_state, RateState::LastTurn);
        assert_eq!(last.last_turn_tokens, Some(610));
        assert_eq!(last.last_turn_elapsed_secs, Some(30.5));
        assert_eq!(last.last_turn_tps, Some(20.0));
        assert_eq!(last.measured_at, Some(start + 31_500));
        assert_eq!(poll(34_000).throughput.unwrap(), last);
    }

    #[test]
    fn codex_stays_working_through_silence_until_an_explicit_completion() {
        use crate::token_stats::RateState;
        let temp = tempfile::tempdir().unwrap();
        let home = fixture_home(&temp);
        let path = home.join(".codex/sessions/2026/12/08/rollout.jsonl");
        let start = crate::token_stats::parse_iso8601_ms("2026-12-08T10:00:00Z").unwrap();
        let mut cache = MonitorCache {
            cli_baseline_at: Some(start),
            ..Default::default()
        };
        append_monitor_fixture(&path, json!({
            "type":"event_msg","timestamp":"2026-12-08T10:00:00Z","payload":{"type":"task_started","started_at":start/1000},
        }));
        let poll = |cache: &mut MonitorCache, elapsed| {
            super::probe_codex(&home, cache, start + elapsed, &mut super::ScanBudget::live())
        };
        assert_eq!(poll(&mut cache, 0).state, "working");
        cache.initialized = true;
        let silent = poll(&mut cache, 51_000);
        assert_eq!(silent.state, "working");
        let rate = silent.throughput.unwrap();
        assert_eq!((rate.rate_state, rate.phase_started_at), (RateState::Thinking, Some(start)));
        append_monitor_fixture(&path, json!({
            "type":"token_usage_record","timestamp":"2026-12-08T10:00:55Z",
            "payload":{"response_id":"r1","usage":{"output_tokens":1100}},
        }));
        append_monitor_fixture(&path, json!({
            "type":"event_msg","timestamp":"2026-12-08T10:00:56Z","payload":{"type":"task_complete"},
        }));
        let done = poll(&mut cache, 56_000);
        assert_eq!(done.state, "attention");
        let rate = done.throughput.unwrap();
        assert_eq!((rate.rate_state, rate.last_turn_tps, rate.measured_at), (RateState::LastTurn, Some(20.0), Some(start + 55_000)));
    }

    #[test]
    fn probe_antigravity_skips_orca_managed_conversations_to_prevent_double_report() {
        use crate::token_stats::RateState;
        let temp = tempfile::tempdir().unwrap();
        let root = fixture_home(&temp);
        let now = crate::token_stats::parse_iso8601_ms("2026-12-08T03:01:00Z").unwrap();
        let agy_dir = root.join(".gemini").join("antigravity");
        let orca_conv = root.join("Library/Application Support/orca/agy-sessions/sess-1/brain/conv-shared");
        fs::create_dir_all(&agy_dir).expect("mkdir agy");
        fs::create_dir_all(&orca_conv).expect("mkdir orca conv");
        let log = ".system_generated/logs/transcript.jsonl";
        append_monitor_fixture(&agy_dir.join("brain/conv-shared").join(log), json!({
            "type":"PLANNER_RESPONSE","created_at":"2026-12-08T03:00:50Z","output_tokens":75,"response":"Fixture response",
        }));

        let agy_db = agy_dir.join("conversation_summaries.db");
        {
            let c = Connection::open(&agy_db).expect("create agy db");
            c.execute_batch(
                "CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, preview TEXT, status TEXT, not_fully_idle INTEGER, last_modified_time INTEGER);
                 INSERT INTO conversation_summaries VALUES ('conv-shared', 'Orca Task', 'Running in Orca', 'RUNNING', 1, 200);",
            )
            .expect("seed agy db");
        }

        let mut cache = MonitorCache::default();
        let st_no_mirror = probe_antigravity(&root, &mut cache, now, true);
        assert_eq!(st_no_mirror.state, "working", "a directory without a transcript is not an Orca source");
        append_monitor_fixture(&orca_conv.join(log), json!({
            "type":"PLANNER_RESPONSE","created_at":"2026-12-08T03:00:50Z","output_tokens":75,
        }));
        let mut cache = MonitorCache::default();
        let st_dedup = probe_antigravity(&root, &mut cache, now, true);
        assert_eq!(st_dedup.state, "idle", "Orca-managed conv must be skipped by Antigravity probe");

        cache.initialized = true;
        let mut enabled_after_orca_disabled = [probe_antigravity(&root, &mut cache, now, false)];
        super::attach_planner_rates(&root, &mut cache, &mut enabled_after_orca_disabled, now, &mut super::ScanBudget::live());
        assert!(enabled_after_orca_disabled[0].detail.contains("Fixture response"));
        let rate = enabled_after_orca_disabled[0].throughput.as_ref().unwrap();
        assert_eq!((rate.rate_state, rate.last_turn_tokens, rate.last_turn_tps), (RateState::LastTurn, Some(75), None));
        assert_eq!(rate.measured_at, Some(now - 10_000));

        {
            let c = Connection::open(&agy_db).expect("reopen agy db");
            c.execute(
                "INSERT INTO conversation_summaries VALUES ('conv-native', 'Native Task', 'Native working', 'RUNNING', 1, 300)",
                [],
            )
            .expect("insert native");
        }
        let st_native = probe_antigravity(&root, &mut cache, now + 3000, true);
        assert_eq!(st_native.state, "working");
        assert!(st_native.detail.contains("Native working"));
    }

    #[test]
    fn orca_rates_follow_the_primary_local_agy_slot_not_the_latest_log() {
        use crate::token_stats::RateState;
        let temp = tempfile::tempdir().unwrap();
        let root = fixture_home(&temp);
        let now = crate::token_stats::parse_iso8601_ms("2026-12-08T03:01:00Z").unwrap();
        let slots = root.join("Library/Application Support/orca/agy-sessions");
        #[cfg(any(windows, target_os = "macos"))]
        let slot = "e8bc163c82eee18733288c7d4ac636db"; // SHA-256("s1"), first 32 hex digits
        #[cfg(not(any(windows, target_os = "macos")))]
        let slot = "s1";
        let local = slots.join(slot).join("brain/live/.system_generated/logs/transcript.jsonl");
        append_monitor_fixture(&local, json!({
            "type":"USER_INPUT", "created_at":"2026-12-08T03:00:39Z",
        }));
        let other = slots.join("other/brain/recent/.system_generated/logs/transcript.jsonl");
        append_monitor_fixture(&other, json!({
            "type":"PLANNER_RESPONSE", "created_at":"2026-12-08T03:00:59Z", "output_tokens":9000,
        }));
        let poll = |id, agent, host| {
            let mut cache = MonitorCache::default();
            let cli = json!({"worktrees":[{"hostId":host,"agents":[
                {"orcaSessionId":id,"agentType":agent,"state":"working","stateStartedAt":now-21_000,"updatedAt":now},
                {"orcaSessionId":"other","agentType":"antigravity","state":"working","updatedAt":now-1}
            ]}]}).to_string();
            let status = super::apply_orca_snapshot(
                super::parse_orca_worktree_ps(&cli).unwrap(), &[], &mut cache.orca, 0, false, now,
                super::local_monitor_status("orca", "Orca", true),
            );
            let mut list = [status];
            super::attach_planner_rates(&root, &mut cache, &mut list, now, &mut super::ScanBudget::live());
            super::finalize_rates(&mut list);
            assert_eq!(list[0].state, "working");
            list[0].throughput.take().unwrap()
        };
        let pending = poll("s1", "antigravity", "local");
        assert_eq!((pending.rate_state, pending.phase_started_at), (RateState::Thinking, Some(now - 21_000)));
        append_monitor_fixture(&local, json!({
            "type":"PLANNER_RESPONSE","created_at":"2026-12-08T03:00:50Z","started_at":"2026-12-08T03:00:40Z","output_tokens":400,
        }));
        let last = poll("s1", "antigravity", "local");
        assert_eq!(last.rate_state, RateState::LastTurn);
        assert_eq!((last.last_turn_tokens, last.last_turn_tps, last.last_turn_elapsed_secs), (Some(400), Some(40.0), Some(10.0)));
        assert_eq!(last.measured_at, Some(now - 10_000));
        for agent in ["codex", "devin", "claude", "grok"] {
            let unsupported = poll("s1", agent, "local");
            assert_eq!((unsupported.rate_state, unsupported.last_turn_tokens), (RateState::Unsupported, None));
        }
        assert_eq!(poll("no-slot", "antigravity", "local").rate_state, RateState::Unsupported);
        assert_eq!(poll("s1", "antigravity", "remote").rate_state, RateState::Unsupported);
    }

    #[test]
    fn scan_once_includes_orca_and_respects_disabled_tools() {
        let t0 = std::time::Instant::now();
        let state = AiMonitorState::new();
        let list = scan_once(&state);
        let elapsed_ms = t0.elapsed().as_millis();
        let orca = list
            .iter()
            .find(|s| s.id == "orca" && s.name == "Orca")
            .expect("orca entry in scan_once");
        println!(
            "[live-orca-check] scan_once={}ms installed={} state={} detail={:?} throughput={:?}",
            elapsed_ms, orca.installed, orca.state, orca.detail, orca.throughput
        );
        if let Some(home) = super::home_dir() {
            let today_since = super::now_ms().saturating_sub(24 * 60 * 60 * 1000);
            let report = crate::token_stats::scan_daily_tokens_in(&home, today_since);
            if let Some(t) = report.tools.iter().find(|x| x.id == "orca") {
                println!(
                    "[live-orca-check] tokens_24h total={} input={} cache={} output={} turns={}",
                    t.total_tokens, t.input_tokens, t.cache_tokens, t.output_tokens, t.turns
                );
            }
        }
        // 首轮基线扫描绝不误报 attention
        assert_ne!(orca.state, "attention");

        // 单独禁用 orca 后，立即返回 idle 且不触发告警
        state.monitor.lock().unwrap().disabled_tools.insert("orca".into());
        let list_disabled = scan_once(&state);
        let orca_off = list_disabled.iter().find(|s| s.id == "orca").expect("orca disabled entry");
        assert_eq!(orca_off.state, "idle");
        assert!(orca_off.detail.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn readonly_cli_runner_enforces_hard_timeout_and_captures_stdout() {
        let ok = super::run_readonly_cli_with_timeout(
            std::path::Path::new("/bin/echo"),
            &["vibepaw-orca-ok"],
            std::time::Duration::from_millis(1_000),
        );
        assert_eq!(ok.as_deref().map(str::trim), Some("vibepaw-orca-ok"));

        let t0 = std::time::Instant::now();
        let timed_out = super::run_readonly_cli_with_timeout(
            std::path::Path::new("/bin/sleep"),
            &["5"],
            std::time::Duration::from_millis(120),
        );
        assert!(timed_out.is_none());
        assert!(
            t0.elapsed() < std::time::Duration::from_secs(2),
            "timeout kill took too long: {:?}",
            t0.elapsed()
        );
    }
}
