// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 本地轻量今日 AI Token 消耗统计模块：
//! 按当日零点 (`since_ms`) 扫描 Antigravity、Orca、Claude Code、Codex、Grok CLI 的本地会话元数据，
//! 仅读取纯数值 Token 统计，绝不上传或解析对话正文。

use crate::ai_monitor::{grok_session_files, ScanBudget};
use crate::safe_fs::ReadDirHandle;
use serde::{Deserialize, Serialize};
use serde_json::{value::RawValue, Value};
use std::borrow::Cow;
use std::collections::{HashMap, HashSet, VecDeque};
use std::ffi::OsStr;
use std::fs::{File, Metadata};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug, Default, Serialize)]
pub struct ToolTokenUsage {
    pub id: String,
    pub name: String,
    pub input_tokens: u64,
    pub cache_tokens: u64,
    pub output_tokens: u64,
    pub total_tokens: u64,
    pub turns: u64,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RateState {
    Streaming,
    Estimating,
    Thinking,
    Executing,
    LastTurn,
    #[default]
    Unsupported,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(default)]
pub struct LiveTokenRate {
    pub output_tps: f64,
    pub recent_output: u64,
    pub recent_turns: u64,
    pub last_turn_ms: u64,
    pub supported: bool,
    pub samples: u64,
    pub window_secs: f64,
    pub rate_state: RateState,
    pub phase_started_at: Option<u64>,
    pub last_turn_tps: Option<f64>,
    pub last_turn_tokens: Option<u64>,
    pub last_turn_elapsed_secs: Option<f64>,
    pub measured_at: Option<u64>,
}

#[derive(Clone, Copy)]
pub(crate) struct TurnMeasurement {
    pub(crate) at: u64,
    pub(crate) tokens: u64,
    pub(crate) elapsed_ms: Option<u64>,
}

const LIVE_LOOKBACK_MS: u64 = 10 * 60_000;
const LAST_TURN_TTL_MS: u64 = 180_000;
const MAX_CLOCK_SKEW_MS: u64 = 10_000;
const JSONL_TAIL_BYTES: u64 = 192 * 1024;
const JSONL_MAX_LINE: usize = 128 * 1024;
const LIVE_LOGS_PER_TOOL: usize = 4;

impl LiveTokenRate {
    pub(crate) fn phase(state: RateState, at: Option<u64>) -> Self {
        Self {
            // Support describes a bound source, not a numeric live sample.
            supported: state != RateState::Unsupported,
            rate_state: state,
            phase_started_at: at,
            ..Self::default()
        }
    }

    fn with_last(mut self, last: Option<TurnMeasurement>, now: u64) -> Self {
        if let Some(last) = last.filter(|last| {
            last.at <= now.saturating_add(MAX_CLOCK_SKEW_MS)
                && now.saturating_sub(last.at) <= LAST_TURN_TTL_MS
        }) {
            self.last_turn_elapsed_secs = last.elapsed_ms.filter(|ms| *ms > 0)
                .map(|ms| ms as f64 / 1000.0);
            self.last_turn_tps = self.last_turn_elapsed_secs
                .map(|secs| last.tokens as f64 / secs)
                .filter(|tps| tps.is_finite() && *tps >= 0.0);
            self.last_turn_tokens = Some(last.tokens);
            self.measured_at = Some(last.at);
            self.last_turn_ms = last.at;
            self.recent_output = last.tokens;
            self.recent_turns = 1;
        }
        self
    }

    pub(crate) fn completed(last: Option<TurnMeasurement>, now: u64) -> Self {
        let mut rate = Self::default().with_last(last, now);
        rate.clear_live();
        rate
    }

    pub(crate) fn clear_live(&mut self) {
        self.output_tps = 0.0;
        self.supported = self.last_turn_tokens.is_some();
        self.phase_started_at = None;
        self.measured_at = self.last_turn_tokens.map(|_| self.last_turn_ms);
        self.recent_output = self.last_turn_tokens.unwrap_or_default();
        self.recent_turns = u64::from(self.last_turn_tokens.is_some());
        self.samples = self.recent_turns;
        self.window_secs = self.last_turn_elapsed_secs.unwrap_or_default();
        self.rate_state = if self.last_turn_tokens.is_some() {
            RateState::LastTurn
        } else {
            RateState::Unsupported
        };
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct DailyTokenReport {
    pub total_tokens: u64,
    pub input_tokens: u64,
    pub cache_tokens: u64,
    pub output_tokens: u64,
    pub total_turns: u64,
    pub tools: Vec<ToolTokenUsage>,
}

/// 将公历年月日转换为自 1970-01-01 起的天数（Howard Hinnant 算法）。
fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = y - i64::from(m <= 2);
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400; // [0, 399]
    let m_adj = i64::from(m) + if m > 2 { -3 } else { 9 };
    let doy = (153 * m_adj + 2) / 5 + i64::from(d) - 1; // [0, 365]
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy; // [0, 146096]
    era * 146_097 + doe - 719_468
}

/// 纯 Rust 解析 ISO-8601 时间戳（支持 `Z` 与 `±HH:MM` 时区偏移）为 UTC 毫秒。
pub fn parse_iso8601_ms(s: &str) -> Option<u64> {
    let b = s.trim().as_bytes();
    if b.len() < 19 || !b.is_ascii() || b[4] != b'-' || b[7] != b'-'
        || (b[10] != b'T' && b[10] != b' ') || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let dig = |start: usize, len: usize| -> Option<i64> {
        std::str::from_utf8(b.get(start..start + len)?)
            .ok()?
            .parse::<i64>()
            .ok()
    };
    let year = dig(0, 4)?;
    let month = u32::try_from(dig(5, 2)?).ok()?;
    let day = u32::try_from(dig(8, 2)?).ok()?;
    let hour = dig(11, 2)?;
    let min = dig(14, 2)?;
    let sec = dig(17, 2)?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || !(0..=23).contains(&hour) || !(0..=59).contains(&min) || !(0..=60).contains(&sec) {
        return None;
    }

    let mut idx = 19usize;
    let mut frac_ms: i64 = 0;
    if b.get(idx) == Some(&b'.') {
        idx += 1;
        let start = idx;
        while idx < b.len() && b[idx].is_ascii_digit() {
            idx += 1;
        }
        let frac_bytes = &b[start..idx];
        let mut mul = 100i64;
        for &c in frac_bytes.iter().take(3) {
            frac_ms += i64::from(c - b'0') * mul;
            mul /= 10;
        }
    }

    let mut tz_offset_sec: i64 = 0;
    if let Some(&tz) = b.get(idx) {
        if tz == b'+' || tz == b'-' {
            let sign = if tz == b'+' { 1 } else { -1 };
            let rest = std::str::from_utf8(&b[idx + 1..]).ok()?;
            let (hh, mm) = if let Some((h, m)) = rest.split_once(':') {
                (h.parse::<i64>().ok()?, m.parse::<i64>().ok()?)
            } else if rest.len() == 4 {
                (rest[..2].parse::<i64>().ok()?, rest[2..4].parse::<i64>().ok()?)
            } else if rest.len() == 2 {
                (rest[..2].parse::<i64>().ok()?, 0)
            } else {
                return None;
            };
            if !(0..=23).contains(&hh) || !(0..=59).contains(&mm) {
                return None;
            }
            tz_offset_sec = sign * (hh * 3600 + mm * 60);
        } else if !matches!(tz, b'Z' | b'z') || idx + 1 != b.len() {
            return None;
        }
    }

    let days = days_from_civil(year, month, day);
    let secs = days * 86_400 + hour * 3600 + min * 60 + sec - tz_offset_sec;
    let ms = secs * 1000 + frac_ms;
    u64::try_from(ms).ok()
}

fn file_modified_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum FileId {
    #[cfg(any(unix, windows))]
    Native(u64, u64),
    #[cfg(not(unix))]
    Created(Option<SystemTime>),
}

#[cfg(unix)]
fn file_id(_file: &File, metadata: &Metadata) -> FileId {
    use std::os::unix::fs::MetadataExt;
    FileId::Native(metadata.dev(), metadata.ino())
}

#[cfg(windows)]
fn file_id(file: &File, metadata: &Metadata) -> FileId {
    use std::os::windows::io::AsRawHandle;
    #[repr(C)]
    struct FileInfo {
        attributes_and_times: [u32; 7],
        volume: u32,
        sizes_and_links: [u32; 3],
        index_high: u32,
        index_low: u32,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandle(handle: std::os::windows::io::RawHandle, info: *mut FileInfo) -> i32;
    }
    let mut info = std::mem::MaybeUninit::<FileInfo>::uninit();
    // Windows fills BY_HANDLE_FILE_INFORMATION on success for this already verified handle.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), info.as_mut_ptr()) } != 0 {
        let info = unsafe { info.assume_init() };
        let index = (u64::from(info.index_high) << 32) | u64::from(info.index_low);
        if index != 0 {
            return FileId::Native(u64::from(info.volume), index);
        }
    }
    FileId::Created(metadata.created().ok())
}

#[cfg(not(any(unix, windows)))]
fn file_id(_file: &File, metadata: &Metadata) -> FileId {
    FileId::Created(metadata.created().ok())
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct LogStamp {
    id: FileId,
    modified: SystemTime,
    len: u64,
}

impl LogStamp {
    fn read(file: &File) -> Option<Self> {
        let meta = file.metadata().ok()?;
        Some(Self { id: file_id(file, &meta), modified: meta.modified().ok()?, len: meta.len() })
    }

    fn modified_ms(self) -> u64 {
        self.modified.duration_since(UNIX_EPOCH).map_or(0, |t| t.as_millis() as u64)
    }

    fn replaced_by(self, newer: Self) -> bool {
        newer.id != self.id || newer.len < self.len || newer.modified < self.modified
            || (newer.len == self.len && newer.modified != self.modified)
    }
}

#[derive(Default)]
struct LineBuffer(Vec<u8>);

impl LineBuffer {
    fn clear(&mut self) {
        for byte in &mut self.0 {
            // Do not leave conversation text in a cached buffer after parsing.
            unsafe { std::ptr::write_volatile(byte, 0) };
        }
        self.0.clear();
    }
}

impl Drop for LineBuffer {
    fn drop(&mut self) {
        self.clear();
    }
}

pub(crate) struct IncrementalLog<S> {
    stamp: Option<LogStamp>,
    offset: u64,
    partial_line: LineBuffer,
    pending_block: LineBuffer,
    discard_line: bool,
    pub(crate) summary: S,
}

impl<S: Default> Default for IncrementalLog<S> {
    fn default() -> Self {
        Self {
            stamp: None,
            offset: 0,
            partial_line: LineBuffer::default(),
            pending_block: LineBuffer::default(),
            discard_line: false,
            summary: S::default(),
        }
    }
}

impl<S: Default> IncrementalLog<S> {
    fn feed(&mut self, bytes: &[u8], budget: &ScanBudget, project: &mut impl FnMut(&mut S, &[u8])) -> usize {
        let mut consumed = 0;
        for part in bytes.split_inclusive(|b| *b == b'\n') {
            if !budget.in_time() {
                break;
            }
            consumed += part.len();
            if !self.discard_line {
                if self.partial_line.0.len() + part.len() <= JSONL_MAX_LINE {
                    self.partial_line.0.extend_from_slice(part);
                } else {
                    self.partial_line.clear();
                    self.discard_line = true;
                }
            }
            if part.ends_with(b"\n") {
                if !self.discard_line {
                    project(&mut self.summary, &self.partial_line.0);
                    self.partial_line.clear();
                }
                self.discard_line = false;
            }
        }
        consumed
    }

    pub(crate) fn update(
        &mut self, mut file: File, budget: &mut ScanBudget, mut project: impl FnMut(&mut S, &[u8]),
    ) -> bool {
        if !budget.in_time() {
            return false;
        }
        let Some(stamp) = LogStamp::read(&file) else { return false };
        if self.stamp.is_none_or(|old| old.replaced_by(stamp)) || stamp.len < self.offset {
            *self = Self::default();
            self.offset = stamp.len.saturating_sub(JSONL_TAIL_BYTES);
            self.discard_line = self.offset != 0;
        }
        self.stamp = Some(stamp);
        let pending = std::mem::take(&mut self.pending_block);
        let consumed = self.feed(&pending.0, budget, &mut project);
        if consumed < pending.0.len() {
            self.pending_block.0.extend_from_slice(&pending.0[consumed..]);
            return false;
        }
        if self.offset == stamp.len {
            return true;
        }
        if file.seek(SeekFrom::Start(self.offset)).is_err() {
            return false;
        }
        // The deadline stops new I/O. A single syscall/parse cannot be preempted;
        // keep each read and each record independently bounded as well.
        let mut block = LineBuffer(vec![0; 8192]);
        while self.offset < stamp.len {
            let size = (stamp.len - self.offset).min(block.0.len() as u64).min(budget.bytes_left());
            if size == 0 || !budget.reserve_bytes(size) {
                break;
            }
            let Ok(read) = file.read(&mut block.0[..size as usize]) else { return false };
            if read == 0 {
                break;
            }
            self.offset += read as u64;
            let consumed = self.feed(&block.0[..read], budget, &mut project);
            if consumed != read {
                self.pending_block.0.extend_from_slice(&block.0[consumed..read]);
                return false;
            }
        }
        if !budget.in_time() {
            return false;
        }
        if !LogStamp::read(&file).is_some_and(|after| !stamp.replaced_by(after)) {
            *self = Self::default();
            return false;
        }
        self.offset == stamp.len
    }
}

fn open_transcript(path: &Path) -> Option<File> {
    ReadDirHandle::open(path.parent()?).ok()?.open_file(path.file_name()?).ok()
}

struct LiveLogs<S>(HashMap<PathBuf, (u64, IncrementalLog<S>)>);

impl<S: Default> Default for LiveLogs<S> {
    fn default() -> Self {
        Self(HashMap::new())
    }
}

impl<S: Default> LiveLogs<S> {
    fn poll(
        &mut self, path: PathBuf, file: File, now: u64, budget: &mut ScanBudget,
        project: impl FnMut(&mut S, &[u8]),
    ) -> Option<&S> {
        self.0.retain(|_, (seen, _)| now.saturating_sub(*seen) <= LIVE_LOOKBACK_MS);
        if self.0.len() == LIVE_LOGS_PER_TOOL && !self.0.contains_key(&path) {
            let oldest = self.0.iter().min_by_key(|(_, (seen, _))| *seen)?.0.clone();
            self.0.remove(&oldest);
        }
        let (seen, log) = self.0.entry(path).or_default();
        *seen = now;
        log.update(file, budget, project).then_some(&log.summary)
    }
}

fn collect_jsonl_files(dir: &Path, max_depth: usize, since_ms: u64, out: &mut Vec<PathBuf>) {
    if max_depth == 0 || !dir.is_dir() {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() {
            collect_jsonl_files(&p, max_depth - 1, since_ms, out);
        } else if kind.is_file() && p.extension() == Some(OsStr::new("jsonl"))
            && file_modified_ms(&p) >= since_ms
        {
            out.push(p);
        }
    }
}

fn json_u64(v: Option<&Value>) -> u64 {
    v.and_then(|x| x.as_u64()).unwrap_or(0)
}

pub(crate) fn orca_agy_sessions_roots(home: &Path) -> Vec<PathBuf> {
    #[allow(unused_mut)]
    let mut roots = vec![
        home.join("Library")
            .join("Application Support")
            .join("orca")
            .join("agy-sessions"),
        home.join("AppData")
            .join("Roaming")
            .join("orca")
            .join("agy-sessions"),
        home.join("AppData")
            .join("Local")
            .join("orca")
            .join("agy-sessions"),
        home.join(".config").join("orca").join("agy-sessions"),
        home.join(".local")
            .join("share")
            .join("orca")
            .join("agy-sessions"),
        home.join(".orca").join("agy-sessions"),
    ];
    if user_home().as_deref() == Some(home) {
        #[cfg(target_os = "windows")]
        {
            for key in ["APPDATA", "LOCALAPPDATA"] {
                if let Some(dir) = std::env::var_os(key).filter(|s| !s.is_empty()) {
                    let p = PathBuf::from(dir).join("orca").join("agy-sessions");
                    if !roots.contains(&p) {
                        roots.push(p);
                    }
                }
            }
        }
        #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
        {
            for key in ["XDG_CONFIG_HOME", "XDG_DATA_HOME"] {
                if let Some(dir) = std::env::var_os(key).filter(|s| !s.is_empty()) {
                    let p = PathBuf::from(dir).join("orca").join("agy-sessions");
                    if !roots.contains(&p) {
                        roots.push(p);
                    }
                }
            }
        }
    }
    roots
}

fn orca_agy_brain_dirs(home: &Path) -> Vec<PathBuf> {
    let mut brain_dirs = Vec::new();
    for root in orca_agy_sessions_roots(home) {
        let Ok(sessions) = std::fs::read_dir(&root) else {
            continue;
        };
        for sess in sessions.flatten() {
            if sess.file_type().is_ok_and(|kind| kind.is_dir()) {
                brain_dirs.push(sess.path().join("brain"));
            }
        }
    }
    brain_dirs
}

const PLANNER_LOG: &str = "transcript.jsonl";

fn planner_log(brain: &ReadDirHandle, id: &OsStr) -> Option<File> {
    brain.open_dir(id).ok()?
        .open_dir(OsStr::new(".system_generated")).ok()?
        .open_dir(OsStr::new("logs")).ok()?
        .open_file(OsStr::new(PLANNER_LOG)).ok()
}

fn planner_path(brain: &Path, id: &OsStr) -> PathBuf {
    brain.join(id).join(".system_generated/logs").join(PLANNER_LOG)
}

pub(crate) fn orca_owns_conversation(home: &Path, id: &str, budget: &mut ScanBudget) -> bool {
    for root in orca_agy_sessions_roots(home) {
        if !budget.in_time() {
            break;
        }
        let Ok(dir) = ReadDirHandle::open(&root) else { continue };
        let Ok(mut names) = dir.names() else { continue };
        while let Some(slot) = budget.next_name(&mut names) {
            let Ok(slot) = dir.open_dir(&slot) else { continue };
            let Ok(brain) = slot.open_dir(OsStr::new("brain")) else { continue };
            if planner_log(&brain, OsStr::new(id))
                .and_then(|f| f.metadata().ok()).is_some_and(|m| m.len() > 0)
            {
                return true;
            }
        }
    }
    false
}

#[derive(Deserialize)]
struct PlannerRecord<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
    created_at: &'a str,
    started_at: Option<&'a str>,
    duration_ms: Option<u64>,
    input_tokens: Option<u64>,
    cache_read_tokens: Option<u64>,
    output_tokens: Option<u64>,
}

fn scan_brain_dirs(
    id: &str,
    name: &str,
    brain_dirs: &[PathBuf],
    since_ms: u64,
    skip_conv_ids: Option<&HashSet<String>>,
) -> (ToolTokenUsage, HashSet<String>) {
    let mut usage = ToolTokenUsage {
        id: id.into(),
        name: name.into(),
        ..Default::default()
    };
    let mut counted = HashSet::new();
    // 按会话 ID 去重：若同一 conv_id 同时出现在多个 brain 目录中，仅取最新/最大的 transcript.jsonl
    let mut best_logs: HashMap<String, (u64, u64, PathBuf)> = HashMap::new();

    for brain_dir in brain_dirs {
        let Ok(brain) = ReadDirHandle::open(brain_dir) else { continue };
        let Ok(names) = brain.names() else { continue };
        for name in names {
            let Some(conv_id) = name.to_str() else { continue };
            if skip_conv_ids.is_some_and(|s| s.contains(conv_id)) {
                continue;
            }
            let Some(file) = planner_log(&brain, &name) else { continue };
            let Some(stamp) = LogStamp::read(&file) else { continue };
            let mtime_ms = stamp.modified_ms();
            if mtime_ms < since_ms || stamp.len == 0 {
                continue;
            }
            let len = stamp.len;
            let replace = best_logs
                .get(conv_id)
                .map(|(pm, pl, _)| mtime_ms > *pm || (mtime_ms == *pm && len > *pl))
                .unwrap_or(true);
            if replace {
                best_logs.insert(conv_id.to_owned(), (mtime_ms, len, planner_path(brain_dir, &name)));
            }
        }
    }

    for (id, (_, _, log_path)) in best_logs {
        let Some(file) = open_transcript(&log_path) else { continue };
        let reader = BufReader::new(file);
        for line in reader.lines().map_while(Result::ok) {
            let Ok(v) = serde_json::from_str::<PlannerRecord<'_>>(&line) else {
                continue;
            };
            if v.kind != "PLANNER_RESPONSE" {
                continue;
            }
            if !parse_iso8601_ms(v.created_at).is_some_and(|ts| ts >= since_ms) {
                continue;
            }
            let inp = v.input_tokens.unwrap_or_default();
            let cache = v.cache_read_tokens.unwrap_or_default();
            let out = v.output_tokens.unwrap_or_default();
            let tot = inp.saturating_add(cache).saturating_add(out);
            if tot == 0 {
                continue;
            }
            usage.input_tokens = usage.input_tokens.saturating_add(inp);
            usage.cache_tokens = usage.cache_tokens.saturating_add(cache);
            usage.output_tokens = usage.output_tokens.saturating_add(out);
            usage.total_tokens = usage.total_tokens.saturating_add(tot);
            usage.turns += 1;
            counted.insert(id.clone());
        }
    }
    (usage, counted)
}

fn antigravity_brains(home: &Path) -> [PathBuf; 2] {
    [
        home.join(".gemini").join("antigravity").join("brain"),
        home.join(".gemini").join("antigravity-cli").join("brain"),
    ]
}

fn scan_claude_usage(home: &Path, since_ms: u64) -> ToolTokenUsage {
    let mut usage = ToolTokenUsage {
        id: "claude".into(),
        name: "Claude Code".into(),
        ..Default::default()
    };
    let projects_dir = home.join(".claude").join("projects");
    let mut files = Vec::new();
    collect_jsonl_files(&projects_dir, 4, since_ms, &mut files);

    // Daily totals use the peak cumulative usage for each request.
    struct ClaudeReq {
        inp: u64,
        cache: u64,
        out: u64,
        tot: u64,
    }
    let mut seen: HashMap<String, ClaudeReq> = HashMap::new();
    for path in files {
        let Some(file) = open_transcript(&path) else {
            continue;
        };
        let reader = BufReader::new(file);
        for (idx, line) in reader.lines().map_while(Result::ok).enumerate() {
            if !line.contains("\"usage\"") || !line.contains("\"assistant\"") {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if v.get("type").and_then(|x| x.as_str()) != Some("assistant") {
                continue;
            }
            let ts = v
                .get("timestamp")
                .and_then(|x| x.as_str())
                .and_then(parse_iso8601_ms)
                .unwrap_or(0);
            if ts < since_ms {
                continue;
            }
            let Some(u) = v.get("message").and_then(|m| m.get("usage")) else {
                continue;
            };
            let inp = json_u64(u.get("input_tokens"));
            let cache = json_u64(u.get("cache_read_input_tokens"))
                .saturating_add(json_u64(u.get("cache_creation_input_tokens")));
            let out = json_u64(u.get("output_tokens"));
            let tot = inp.saturating_add(cache).saturating_add(out);
            if tot == 0 {
                continue;
            }
            let dedup_key = v
                .get("requestId")
                .and_then(|x| x.as_str())
                .or_else(|| v.get("message").and_then(|m| m.get("id")).and_then(|x| x.as_str()))
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("{}:{idx}", path.display()));
            let entry = seen.entry(dedup_key).or_insert(ClaudeReq {
                inp: 0,
                cache: 0,
                out: 0,
                tot: 0,
            });
            if tot >= entry.tot {
                entry.inp = inp;
                entry.cache = cache;
                entry.out = out;
                entry.tot = tot;
            }
        }
    }

    for req in seen.into_values() {
        usage.input_tokens = usage.input_tokens.saturating_add(req.inp);
        usage.cache_tokens = usage.cache_tokens.saturating_add(req.cache);
        usage.output_tokens = usage.output_tokens.saturating_add(req.out);
        usage.total_tokens = usage.total_tokens.saturating_add(req.tot);
        usage.turns += 1;
    }
    usage
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Deserialize)]
struct CodexCounts {
    #[serde(default)]
    input_tokens: u64,
    #[serde(default)]
    cached_input_tokens: u64,
    output_tokens: Option<u64>,
    #[serde(default)]
    total_tokens: u64,
}

impl CodexCounts {
    fn total(self) -> u64 {
        self.total_tokens.max(self.input_tokens.saturating_add(self.output_tokens.unwrap_or_default()))
    }

    fn same_usage(self, other: Self) -> bool {
        self.input_tokens == other.input_tokens && self.cached_input_tokens == other.cached_input_tokens
            && self.output_tokens == other.output_tokens && self.total() == other.total()
    }
}

#[derive(Deserialize)]
struct CodexEvent<'a> {
    timestamp: &'a str,
    #[serde(rename = "type")]
    kind: &'a str,
    #[serde(borrow)]
    payload: CodexPayload<'a>,
}

#[derive(Deserialize)]
struct CodexPayload<'a> {
    #[serde(rename = "type")]
    kind: Option<&'a str>,
    response_id: Option<&'a str>,
    role: Option<&'a str>,
    started_at: Option<u64>,
    started_at_ms: Option<u64>,
    duration_ms: Option<u64>,
    usage: Option<CodexCounts>,
    thread_token_usage: Option<CodexCounts>,
    #[serde(borrow)]
    info: Option<CodexTokenCount<'a>>,
}

#[derive(Deserialize)]
struct CodexTokenCount<'a> {
    last_token_usage: Option<CodexCounts>,
    total_token_usage: Option<CodexCounts>,
    response_id: Option<&'a str>,
}

struct CodexUpdate<'a> {
    id: Option<&'a str>,
    primary: bool,
    counts: CodexCounts,
    cumulative: Option<u64>,
    at: u64,
    started_at: Option<u64>,
    duration_ms: Option<u64>,
}

impl CodexEvent<'_> {
    fn usage(&self, at: u64) -> Option<CodexUpdate<'_>> {
        let p = &self.payload;
        let primary = self.kind == "token_usage_record";
        let (counts, cumulative, id) = if primary {
            (p.usage?, p.thread_token_usage, p.response_id)
        } else if self.kind == "event_msg" && p.kind == Some("token_count") {
            let info = p.info.as_ref()?;
            (info.last_token_usage?, info.total_token_usage, p.response_id.or(info.response_id))
        } else {
            return None;
        };
        (counts.total() > 0 || counts.output_tokens == Some(0)).then_some(CodexUpdate {
            id: id.filter(|id| !id.is_empty() && id.len() <= 256),
            primary, counts, at,
            cumulative: cumulative.map(CodexCounts::total).filter(|t| *t > 0),
            started_at: p.started_at_ms.or_else(|| p.started_at?.checked_mul(1000)),
            duration_ms: p.duration_ms.filter(|ms| *ms > 0),
        })
    }
}

struct CodexResponse {
    id: Option<String>,
    counts: CodexCounts,
    cumulative: Option<u64>,
    at: u64,
    started_at: Option<u64>,
    elapsed_ms: Option<u64>,
    primary: bool,
    fallback: bool,
    boundary: u64,
}

#[derive(Default)]
struct CodexLedger {
    entries: VecDeque<CodexResponse>,
    by_id: HashMap<String, usize>,
    base: usize,
    boundary: u64,
}

impl CodexLedger {
    fn add(&mut self, update: CodexUpdate<'_>, limit: usize) -> (usize, bool) {
        let index = update.id.and_then(|id| self.by_id.get(id).map(|i| i - self.base))
            .or_else(|| {
                // Older token_count records have no response ID. The thread
                // total identifies the same accounting edge even after tool
                // bookkeeping; without it, consume only the adjacent matching
                // usage pair inside the same response boundary, once.
                self.entries.iter().enumerate().rev().take(16).find(|(i, prev)| {
                    if update.id.zip(prev.id.as_deref()).is_some_and(|(a, b)| a != b)
                        || prev.at.abs_diff(update.at) > 90_000
                    {
                        return false;
                    }
                    let cumulative = update.cumulative.zip(prev.cumulative);
                    if let Some((a, b)) = cumulative {
                        return a == b && prev.counts.same_usage(update.counts)
                            && (!update.primary || !prev.primary);
                    }
                    *i + 1 == self.entries.len() && prev.boundary == self.boundary
                        && prev.counts.same_usage(update.counts) && prev.at.abs_diff(update.at) <= 2_000
                        && (prev.primary && !prev.fallback && !update.primary
                            || !prev.primary && update.primary)
                }).map(|(i, _)| i)
            });
        let start = update.started_at.filter(|start| *start < update.at);
        let elapsed = update.duration_ms.or_else(|| update.at.checked_sub(start?).filter(|ms| *ms > 0));
        if let Some(index) = index {
            let prev = &mut self.entries[index];
            if prev.id.is_none() {
                prev.id = update.id.map(str::to_owned);
                if let Some(id) = &prev.id {
                    self.by_id.insert(id.clone(), index + self.base);
                }
            }
            if update.primary && !prev.primary {
                let start = start.or_else(|| prev.started_at.filter(|start| *start < update.at));
                prev.elapsed_ms = elapsed.or_else(|| update.at.checked_sub(start?).filter(|ms| *ms > 0))
                    .or(prev.elapsed_ms);
                prev.at = update.at;
                prev.counts = update.counts;
                prev.started_at = start;
            } else if update.primary == prev.primary && update.counts.total() >= prev.counts.total() {
                if update.counts.output_tokens > prev.counts.output_tokens && update.at > prev.at {
                    prev.at = update.at;
                    prev.elapsed_ms = elapsed.or_else(|| update.at.checked_sub(prev.started_at?).filter(|ms| *ms > 0));
                }
                prev.counts = update.counts;
                prev.elapsed_ms = prev.elapsed_ms.or(elapsed);
            }
            prev.cumulative = prev.cumulative.or(update.cumulative);
            prev.primary |= update.primary;
            prev.fallback |= !update.primary;
            return (index, false);
        }

        if self.entries.len() == limit {
            if let Some(id) = self.entries.pop_front().and_then(|prev| prev.id) {
                self.by_id.remove(&id);
            }
            self.base += 1;
        }
        let index = self.entries.len();
        let id = update.id.map(str::to_owned);
        if let Some(id) = &id {
            self.by_id.insert(id.clone(), index + self.base);
        }
        self.entries.push_back(CodexResponse {
            id, counts: update.counts, cumulative: update.cumulative, at: update.at,
            started_at: start, elapsed_ms: elapsed, primary: update.primary,
            fallback: !update.primary, boundary: self.boundary,
        });
        (index, true)
    }
}

fn scan_codex_usage(home: &Path, since_ms: u64) -> ToolTokenUsage {
    let mut usage = ToolTokenUsage {
        id: "codex".into(),
        name: "Codex".into(),
        ..Default::default()
    };
    let sessions_dir = home.join(".codex").join("sessions");
    let mut files = Vec::new();
    collect_jsonl_files(&sessions_dir, 5, since_ms, &mut files);

    for path in files {
        let Some(file) = open_transcript(&path) else { continue };
        let reader = BufReader::new(file);
        let mut ledger = CodexLedger::default();
        for line in reader.lines().map_while(Result::ok) {
            if !line.contains("token_usage_record") && !line.contains("token_count")
                && !line.contains("task_started") && !line.contains("response_started")
                && !line.contains("response_created")
            {
                continue;
            }
            let Ok(event) = serde_json::from_str::<CodexEvent<'_>>(&line) else { continue };
            let Some(at) = parse_iso8601_ms(event.timestamp) else { continue };
            if at < since_ms.saturating_sub(90_000) {
                continue;
            }
            if matches!(event.payload.kind.or(Some(event.kind)), Some("task_started" | "response_started" | "response_created")) {
                ledger.boundary += 1;
            } else if let Some(record) = event.usage(at) {
                ledger.add(record, usize::MAX);
            }
        }
        for rec in ledger.entries.into_iter().filter(|rec| rec.at >= since_ms) {
            let count = rec.counts;
            usage.input_tokens = usage.input_tokens.saturating_add(count.input_tokens.saturating_sub(count.cached_input_tokens));
            usage.cache_tokens = usage.cache_tokens.saturating_add(count.cached_input_tokens);
            usage.output_tokens = usage.output_tokens.saturating_add(count.output_tokens.unwrap_or_default());
            usage.total_tokens = usage.total_tokens.saturating_add(count.total());
            usage.turns += 1;
        }
    }
    usage
}

#[derive(Default)]
struct Activity {
    phase: RateState,
    since: u64,
    seen: u64,
    ended: Option<u64>,
    last: Option<TurnMeasurement>,
    snippet: String,
}

impl Activity {
    fn enter(&mut self, phase: RateState, at: u64) {
        if at < self.seen {
            return;
        }
        if self.phase != phase || self.ended.is_some() {
            self.since = at;
        }
        self.phase = phase;
        self.seen = at;
        self.ended = None;
    }

    fn end(&mut self, at: u64) {
        self.phase = RateState::LastTurn;
        self.seen = at;
        self.ended = Some(at);
    }

    fn rate(&self, now: u64) -> LiveTokenRate {
        if self.phase == RateState::LastTurn {
            return LiveTokenRate::completed(self.last, now);
        }
        LiveTokenRate::phase(self.phase, (self.since != 0).then_some(self.since))
            .with_last(self.last, now)
    }

    fn snapshot(&self, rate: LiveTokenRate) -> CliRateSnapshot {
        CliRateSnapshot { at: self.seen, ended: self.ended.is_some(), snippet: self.snippet.clone(), rate }
    }
}

fn log_time(raw: &str, now: u64) -> Option<u64> {
    parse_iso8601_ms(raw).filter(|at| *at > 0 && *at <= now.saturating_add(MAX_CLOCK_SKEW_MS))
}

fn elapsed(start: Option<u64>, end: u64) -> Option<u64> {
    end.checked_sub(start?).filter(|ms| *ms > 0)
}

const CLAUDE_WINDOW_MIN_MS: u64 = 3_000;
const CLAUDE_WINDOW_MAX_MS: u64 = 6_000;
const CLAUDE_STREAM_HOLD_MS: u64 = 4_000;

#[derive(Clone, Copy)]
struct OutputRate {
    at: u64,
    tps: f64,
    samples: u64,
    span_ms: u64,
}

#[derive(Default)]
struct ClaudeWindow {
    points: VecDeque<(u64, u64)>,
    latest: Option<OutputRate>,
    prior_tps: Option<f64>,
}

impl ClaudeWindow {
    fn observe(&mut self, at: u64, output: u64) {
        if let Some(&(ts, prev)) = self.points.back() {
            if at < ts || output == prev || (at == ts && output < prev) {
                return;
            }
            if output < prev || at - ts > CLAUDE_WINDOW_MAX_MS {
                *self = Self::default();
            } else if at == ts {
                self.points.pop_back();
            } else {
                self.prior_tps = self.latest
                    .filter(|rate| at - rate.at <= CLAUDE_STREAM_HOLD_MS).map(|r| r.tps);
            }
        }
        self.points.push_back((at, output));
        while self.points.front().is_some_and(|(ts, _)| at - ts > CLAUDE_WINDOW_MAX_MS)
            || self.points.len() > 128
        {
            self.points.pop_front();
        }
        let Some(&(first, count)) = self.points.front() else { return };
        let span_ms = at - first;
        if span_ms < CLAUDE_WINDOW_MIN_MS || output <= count {
            return;
        }
        let sample = (output - count) as f64 * 1000.0 / span_ms as f64;
        let tps = self.prior_tps.map_or(sample, |prior| 0.4 * sample + 0.6 * prior);
        self.latest = Some(OutputRate { at, tps, samples: self.points.len() as u64, span_ms });
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeEvent<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
    timestamp: Option<&'a str>,
    request_id: Option<&'a str>,
    is_sidechain: Option<bool>,
    #[serde(borrow)]
    last_prompt: Option<Cow<'a, str>>,
    #[serde(borrow)]
    message: Option<ClaudeMessage<'a>>,
}

#[derive(Deserialize)]
struct ClaudeMessage<'a> {
    id: Option<&'a str>,
    stop_reason: Option<&'a str>,
    #[serde(borrow)]
    content: Option<&'a RawValue>,
    usage: Option<ClaudeOutput>,
}

#[derive(Deserialize)]
struct ClaudeBlock<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
    #[serde(borrow)]
    text: Option<Cow<'a, str>>,
}

#[derive(Deserialize)]
struct ClaudeOutput {
    output_tokens: Option<u64>,
}

#[derive(Default)]
struct ClaudeSummary {
    activity: Activity,
    window: ClaudeWindow,
    turn_started: Option<u64>,
    prior_output: u64,
    incomplete: bool,
    response: Option<String>,
    response_output: Option<u64>,
    response_ended: bool,
}

impl ClaudeSummary {
    fn project(&mut self, bytes: &[u8], now: u64) {
        let Ok(line) = serde_json::from_slice::<ClaudeEvent<'_>>(bytes) else { return };
        if line.is_sidechain == Some(true) {
            return;
        }
        if line.kind == "last-prompt" {
            if let Some(prompt) = line.last_prompt {
                self.activity.snippet = crate::ai_monitor::clean_snippet(&prompt, 44);
            }
            return;
        }
        let Some(at) = line.timestamp.and_then(|ts| log_time(ts, now)) else { return };
        if at < self.activity.seen {
            return;
        }
        let blocks = line.message.as_ref().and_then(|message| message.content)
            .and_then(|content| serde_json::from_str::<Vec<ClaudeBlock<'_>>>(content.get()).ok())
            .unwrap_or_default();
        if matches!(line.kind, "user" | "api-request" | "api-request-blob" | "progress") {
            let is_tool_progress = line.kind == "progress"
                || blocks.iter().any(|b| b.kind == "tool_result");
            if line.kind == "user" && !is_tool_progress {
                self.turn_started = Some(at);
                self.prior_output = 0;
                self.incomplete = false;
                self.response = None;
                self.response_output = None;
                self.response_ended = false;
                self.activity.last = None;
                self.activity.snippet.clear();
            }
            self.window = ClaudeWindow::default();
            self.activity.enter(if line.kind == "progress" { RateState::Executing } else { RateState::Thinking }, at);
            return;
        }
        if line.kind != "assistant" {
            return;
        }
        let Some(message) = line.message else { return };
        let id = line.request_id.or(message.id).filter(|id| !id.is_empty() && id.len() <= 256);
        if self.activity.ended.is_some() && id.is_some() && self.response.as_deref() == id {
            return;
        }
        if self.response.as_deref() != id {
            if self.response.is_some() {
                if let Some(output) = self.response_output.filter(|_| self.response_ended) {
                    self.prior_output = self.prior_output.saturating_add(output);
                } else {
                    self.incomplete = true;
                }
            }
            self.response = id.map(str::to_owned);
            self.response_output = None;
            self.response_ended = false;
            self.window = ClaudeWindow::default();
            self.activity.since = at;
        }
        let output = message.usage.and_then(|u| u.output_tokens);
        if let Some(output) = output {
            self.response_output = Some(output);
            if id.is_some() {
                let has_non_text_blocks = !blocks.is_empty() && !blocks.iter().any(|b| b.kind == "text");
                if !has_non_text_blocks && message.stop_reason.is_none() {
                    self.window.observe(at, output);
                }
            }
        }
        if let Some(text) = blocks.iter().rev().find_map(|b| b.text.as_deref()) {
            self.activity.snippet = crate::ai_monitor::clean_snippet(text, 44);
        }
        match message.stop_reason {
            Some("end_turn" | "max_tokens" | "stop_sequence" | "refusal") => {
                self.activity.last = output.filter(|_| !self.incomplete).map(|tokens| TurnMeasurement {
                    at, tokens: tokens.saturating_add(self.prior_output), elapsed_ms: elapsed(self.turn_started, at),
                });
                self.window = ClaudeWindow::default();
                self.activity.end(at);
            }
            Some("tool_use") => {
                self.response_ended = output.is_some();
                self.window = ClaudeWindow::default();
                self.activity.enter(RateState::Executing, at);
            }
            _ if blocks.iter().any(|b| b.kind == "thinking" || b.kind == "redacted_thinking")
                && !blocks.iter().any(|b| b.kind == "text") =>
            {
                self.window = ClaudeWindow::default();
                self.activity.enter(RateState::Thinking, at);
            }
            _ => self.activity.enter(RateState::Estimating, at),
        }
    }

    fn snapshot(&self, now: u64) -> CliRateSnapshot {
        let mut rate = self.activity.rate(now);
        if let Some(sample) = self.window.latest.filter(|_| rate.rate_state == RateState::Estimating) {
            if now.saturating_sub(sample.at) <= CLAUDE_STREAM_HOLD_MS {
                rate.rate_state = RateState::Streaming;
                rate.measured_at = Some(sample.at);
                rate.output_tps = (sample.tps * 10.0).round() / 10.0;
                rate.supported = true;
                rate.samples = sample.samples;
                rate.window_secs = sample.span_ms as f64 / 1000.0;
            } else {
                rate.rate_state = RateState::Thinking;
                rate.phase_started_at = Some(sample.at);
            }
        }
        self.activity.snapshot(rate)
    }
}

#[derive(Default)]
struct CodexSummary {
    activity: Activity,
    ledger: CodexLedger,
    request_started: Option<u64>,
    request_id: Option<String>,
    task_started: Option<u64>,
}

impl CodexSummary {
    fn project(&mut self, bytes: &[u8], now: u64) {
        let Ok(event) = serde_json::from_slice::<CodexEvent<'_>>(bytes) else { return };
        let Some(at) = log_time(event.timestamp, now) else { return };
        let ev = event.payload.kind.unwrap_or(event.kind);
        if matches!(ev, "task_started" | "turn_started") {
            self.task_started = Some(at);
            self.activity.last = None;
            self.activity.snippet.clear();
        }
        match ev {
            "task_started" | "turn_started" | "response_started" | "response_created" => {
                self.ledger.boundary += 1;
                self.request_started = Some(event.payload.started_at_ms
                    .or_else(|| event.payload.started_at?.checked_mul(1000))
                    .filter(|start| *start <= at).unwrap_or(at));
                self.request_id = event.payload.response_id.filter(|id| id.len() <= 256).map(str::to_owned);
                self.activity.enter(RateState::Thinking, at);
                self.activity.since = self.request_started.unwrap_or(at);
            }
            "user_message" | "agent_reasoning" | "agent_reasoning_delta" => {
                self.activity.enter(RateState::Thinking, at);
            }
            "reasoning" if self.activity.phase != RateState::LastTurn => {
                self.activity.enter(RateState::Thinking, at);
            }
            "function_call" | "custom_tool_call" | "web_search_call" | "exec_command_begin" => {
                self.activity.enter(RateState::Executing, at);
            }
            "function_call_output" | "custom_tool_call_output" | "exec_command_end" => {
                self.activity.enter(RateState::Thinking, at);
            }
            "agent_message" | "agent_message_delta" => {
                self.activity.enter(RateState::Estimating, at);
            }
            "message" if event.payload.role == Some("assistant") && self.activity.phase != RateState::LastTurn => {
                self.activity.enter(RateState::Estimating, at);
            }
            "task_complete" | "turn_aborted" | "turn_completed" => {
                if ev == "turn_aborted" {
                    self.activity.last = None;
                }
                self.request_started = None;
                self.activity.end(at);
            }
            _ => {}
        }
        // Preserve the monitor's existing short reply detail; the ledger never stores text.
        if ev == "task_complete" || ev == "message" && event.payload.role == Some("assistant") {
            if let Ok(value) = serde_json::from_slice::<Value>(bytes) {
                let text = value.pointer("/payload/last_agent_message").and_then(Value::as_str)
                    .or_else(|| value.pointer("/payload/content")?.as_array()?.iter().rev()
                        .find_map(|part| part.get("text")?.as_str()));
                if let Some(text) = text {
                    self.activity.snippet = crate::ai_monitor::clean_snippet(text, 44);
                }
            }
        }

        let Some(mut usage) = event.usage(at) else { return };
        let owns_start = self.request_id.as_deref().map_or(usage.primary, |id| Some(id) == usage.id);
        if owns_start && usage.started_at.is_none() {
            usage.started_at = self.request_started;
        }
        let (index, new) = self.ledger.add(usage, 64);
        let response = &self.ledger.entries[index];
        if new {
            self.request_started = None;
            self.request_id = None;
        }
        // A delayed duplicate must not replace the phase of a later tool or response.
        if index + 1 == self.ledger.entries.len() && self.task_started.is_none_or(|start| response.at >= start) {
            if let Some(tokens) = response.counts.output_tokens {
                self.activity.last = Some(TurnMeasurement { at: response.at, tokens, elapsed_ms: response.elapsed_ms });
                if new && self.activity.ended.is_none() {
                    self.activity.enter(RateState::LastTurn, response.at);
                }
            }
        }
    }
}

pub(crate) struct CliRateSnapshot {
    pub(crate) at: u64,
    pub(crate) ended: bool,
    pub(crate) snippet: String,
    pub(crate) rate: LiveTokenRate,
}

#[derive(Default)]
struct PlannerSummary(Activity);

impl PlannerSummary {
    fn project(&mut self, bytes: &[u8], now: u64) {
        let Ok(line) = serde_json::from_slice::<PlannerRecord<'_>>(bytes) else { return };
        let Some(at) = log_time(line.created_at, now) else { return };
        if at < self.0.seen {
            return;
        }
        if matches!(line.kind, "USER_INPUT" | "PLANNER_RESPONSE") {
            if line.kind == "USER_INPUT" {
                self.0.last = None;
                self.0.snippet.clear();
            }
            if let Ok(value) = serde_json::from_slice::<Value>(bytes) {
                if let Some(text) = ["response", "content", "text"].into_iter()
                    .find_map(|key| value.get(key)?.as_str())
                {
                    let snippet = crate::ai_monitor::clean_snippet(text, 46);
                    if !snippet.is_empty() {
                        self.0.snippet = snippet;
                    }
                }
            }
        }
        match line.kind {
            "USER_INPUT" | "PLANNER_REQUEST" => self.0.enter(RateState::Thinking, at),
            "TOOL_CALL" | "TOOL_START" => self.0.enter(RateState::Executing, at),
            "TOOL_RESULT" => self.0.enter(RateState::Thinking, at),
            "PLANNER_RESPONSE" => {
                self.0.last = line.output_tokens.map(|tokens| {
                    let elapsed_ms = line.duration_ms.filter(|ms| *ms > 0)
                        .or_else(|| elapsed(line.started_at.and_then(parse_iso8601_ms), at));
                    TurnMeasurement { at, tokens, elapsed_ms }
                });
                self.0.enter(RateState::LastTurn, at);
            }
            _ => {}
        }
    }
}

fn newest_cli_log(
    home: &Path, root: &str, depth: usize, date_partitions: bool, budget: &mut ScanBudget,
) -> Option<(PathBuf, File)> {
    type Candidate = (PathBuf, File, LogStamp);
    fn visit(
        dir: &ReadDirHandle, path: &Path, depth: usize, date_partitions: bool,
        budget: &mut ScanBudget, best: &mut Option<Candidate>,
    ) {
        let Ok(mut names) = dir.names() else { return };
        let mut partitions = Vec::new();
        while let Some(name) = budget.next_name(&mut names) {
            let next = path.join(&name);
            if Path::new(&name).extension() == Some(OsStr::new("jsonl")) {
                let Ok(file) = dir.open_file(&name) else { continue };
                let Some(stamp) = LogStamp::read(&file) else { continue };
                if stamp.len > 0 && best.as_ref().is_none_or(|(p, _, s)| (stamp.modified, &next) > (s.modified, p)) {
                    *best = Some((next, file, stamp));
                }
            } else if depth > 0 {
                if date_partitions {
                    partitions.push(name);
                } else if let Ok(child) = dir.open_dir(&name) {
                    visit(&child, &next, depth - 1, date_partitions, budget, best);
                }
            }
        }
        // Search Codex's YYYY/MM/DD branches newest-first so years of
        // historical logs cannot consume the budget before today's rollout.
        partitions.sort_unstable_by(|a, b| b.cmp(a));
        for name in partitions {
            if !budget.in_time() || budget.entries_exhausted() {
                break;
            }
            if let Ok(child) = dir.open_dir(&name) {
                visit(&child, &path.join(name), depth - 1, date_partitions, budget, best);
            }
        }
    }
    if !budget.in_time() {
        return None;
    }
    let path = home.join(root);
    let dir = ReadDirHandle::open(&path).ok()?;
    let mut best = None;
    visit(&dir, &path, depth, date_partitions, budget, &mut best);
    best.map(|(path, file, _)| (path, file))
}

#[derive(Default)]
pub(crate) struct LiveTokenCache {
    claude: LiveLogs<ClaudeSummary>,
    codex: LiveLogs<CodexSummary>,
    orca: LiveLogs<PlannerSummary>,
    antigravity: LiveLogs<PlannerSummary>,
}

impl LiveTokenCache {
    pub(crate) fn forget_disabled(&mut self, disabled: &HashSet<String>) {
        if disabled.contains("claude") { self.claude.0.clear(); }
        if disabled.contains("codex") { self.codex.0.clear(); }
        if disabled.contains("antigravity") { self.antigravity.0.clear(); }
        if disabled.contains("orca") { self.orca.0.clear(); }
    }

    pub(crate) fn claude(&mut self, home: &Path, now: u64, budget: &mut ScanBudget) -> Option<CliRateSnapshot> {
        let (path, file) = newest_cli_log(home, ".claude/projects", 1, false, budget)?;
        let summary = self.claude.poll(path, file, now, budget, |s, line| s.project(line, now))?;
        Some(summary.snapshot(now))
    }

    pub(crate) fn codex(&mut self, home: &Path, now: u64, budget: &mut ScanBudget) -> Option<CliRateSnapshot> {
        let (path, file) = newest_cli_log(home, ".codex/sessions", 4, true, budget)?;
        let summary = self.codex.poll(path, file, now, budget, |s, line| s.project(line, now))?;
        Some(summary.activity.snapshot(summary.activity.rate(now)))
    }

    pub(crate) fn planner(
        &mut self, home: &Path, target: PlannerTarget<'_>, started_at: Option<u64>, attention: bool,
        now: u64, budget: &mut ScanBudget,
    ) -> Option<(LiveTokenRate, String)> {
        let (path, file) = match target {
            PlannerTarget::Antigravity(id) => antigravity_log(home, id, budget)?,
            PlannerTarget::Orca(id) => orca_log(home, id, started_at, budget)?,
        };
        let logs = match target {
            PlannerTarget::Antigravity(_) => &mut self.antigravity,
            PlannerTarget::Orca(_) => &mut self.orca,
        };
        let summary = logs.poll(path, file, now, budget, |s, bytes| s.project(bytes, now))?;
        let activity = &summary.0;
        let belongs = |at: u64| !matches!(target, PlannerTarget::Orca(_))
            || started_at.is_none_or(|start| at.saturating_add(1_000) >= start);
        let rate = if attention {
            LiveTokenRate::completed(activity.last.filter(|last| belongs(last.at)), now)
        } else if activity.seen == 0 || !belongs(activity.seen) {
            LiveTokenRate::phase(RateState::Estimating, started_at)
        } else {
            activity.rate(now)
        };
        Some((rate, activity.snippet.clone()))
    }
}

pub(crate) enum PlannerTarget<'a> {
    Orca(&'a str),
    Antigravity(&'a str),
}

fn antigravity_log(home: &Path, id: &str, budget: &ScanBudget) -> Option<(PathBuf, File)> {
    antigravity_brains(home).into_iter().take_while(|_| budget.in_time()).filter_map(|path| {
        let brain = ReadDirHandle::open(&path).ok()?;
        let name = OsStr::new(id);
        let file = planner_log(&brain, name)?;
        let stamp = LogStamp::read(&file)?;
        (stamp.len > 0).then(|| (planner_path(&path, name), file, stamp))
    }).max_by_key(|(_, _, stamp)| (stamp.modified, stamp.len))
        .map(|(path, file, _)| (path, file))
}

fn orca_log(home: &Path, id: &str, started_at: Option<u64>, budget: &mut ScanBudget) -> Option<(PathBuf, File)> {
    let id = id.strip_prefix("orca_session_id:").unwrap_or(id);
    if id.is_empty() || id.len() > 128 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return None;
    }
    let hashed = orca_slot_id(id);
    let mut best: Option<(PathBuf, File, LogStamp, std::ffi::OsString)> = None;
    for root in orca_agy_sessions_roots(home) {
        for slot in hashed.as_deref().into_iter().chain(std::iter::once(id)) {
            if !budget.in_time() || budget.entries_exhausted() {
                return None;
            }
            let path = root.join(slot).join("brain");
            let Ok(brain) = ReadDirHandle::open(&path) else { continue };
            let Ok(mut names) = brain.names() else { continue };
            while let Some(name) = budget.next_name(&mut names) {
                let Some(file) = planner_log(&brain, &name) else { continue };
                let Some(stamp) = LogStamp::read(&file) else { continue };
                if stamp.len == 0 || started_at.is_some_and(|start| stamp.modified_ms().saturating_add(1_000) < start) {
                    continue;
                }
                // A slot can contain resumed/forked conversations. With no
                // provider conversation ID, never attribute an ambiguous log.
                if best.as_ref().is_some_and(|(_, _, _, current)| *current != name) {
                    return None;
                }
                if best.as_ref().is_none_or(|(_, _, old, _)| (stamp.modified, stamp.len) > (old.modified, old.len)) {
                    best = Some((planner_path(&path, &name), file, stamp, name));
                }
            }
            if !budget.in_time() || budget.entries_exhausted() {
                return None;
            }
        }
    }
    best.map(|(path, file, _, _)| (path, file))
}

// Orca stores the first 32 hex digits of SHA-256(orcaSessionId) as the slot
// name. Use the OS SHA-256 implementations without adding a dependency.
fn orca_slot_id(id: &str) -> Option<String> {
    let digest = slot_hash(id.as_bytes())?;
    Some(digest[..16].iter().map(|byte| format!("{byte:02x}")).collect())
}

#[cfg(target_os = "macos")]
fn slot_hash(input: &[u8]) -> Option<[u8; 32]> {
    extern "C" {
        fn CC_SHA256(input: *const std::ffi::c_void, len: u32, out: *mut u8) -> *mut u8;
    }
    let mut digest = [0; 32];
    let result = unsafe { CC_SHA256(input.as_ptr().cast(), input.len() as u32, digest.as_mut_ptr()) };
    (!result.is_null()).then_some(digest)
}

#[cfg(windows)]
fn slot_hash(input: &[u8]) -> Option<[u8; 32]> {
    use std::ffi::c_void;
    #[link(name = "bcrypt")]
    extern "system" {
        fn BCryptOpenAlgorithmProvider(handle: *mut *mut c_void, id: *const u16, implementation: *const u16, flags: u32) -> i32;
        fn BCryptHash(handle: *mut c_void, secret: *const u8, secret_len: u32, input: *const u8, len: u32, output: *mut u8, output_len: u32) -> i32;
        fn BCryptCloseAlgorithmProvider(handle: *mut c_void, flags: u32) -> i32;
    }
    let mut digest = [0; 32];
    let name = [b'S' as u16, b'H' as u16, b'A' as u16, 50, 53, 54, 0];
    let mut handle = std::ptr::null_mut();
    // Open the system SHA256 provider, hash into the fixed-size buffer, then close it.
    if unsafe { BCryptOpenAlgorithmProvider(&mut handle, name.as_ptr(), std::ptr::null(), 0) } < 0 {
        return None;
    }
    let status = unsafe {
        let status = BCryptHash(handle, std::ptr::null(), 0, input.as_ptr(), input.len() as u32,
            digest.as_mut_ptr(), digest.len() as u32);
        BCryptCloseAlgorithmProvider(handle, 0);
        status
    };
    (status >= 0).then_some(digest)
}

#[cfg(not(any(target_os = "macos", windows)))]
fn slot_hash(_input: &[u8]) -> Option<[u8; 32]> {
    None
}

const GROK_USAGE_MAX_BYTES: u64 = 4 * 1024 * 1024;
const GROK_USAGE_MAX_DIR_ENTRIES_PER_SCAN: usize = 4096;
const GROK_USAGE_MAX_FILES_PER_SCAN: usize = 64;
const GROK_USAGE_MAX_TOTAL_BYTES_PER_SCAN: u64 = 16 * 1024 * 1024;
const GROK_USAGE_MAX_DEDUP_KEYS: usize = 8192;
const GROK_USAGE_MAX_SESSION_ID_BYTES: usize = 128;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokUsageFile<'a> {
    #[serde(borrow)]
    session_id: Cow<'a, str>,
    #[serde(borrow)]
    turns: Vec<GrokTurnUsage<'a>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokTurnUsage<'a> {
    turn_number: u64,
    #[serde(borrow)]
    ended_at: Cow<'a, str>,
    #[serde(borrow)]
    started_at: Option<Cow<'a, str>>,
    #[serde(default)]
    input_tokens: u64,
    #[serde(default)]
    cached_read_tokens: u64,
    output_tokens: Option<u64>,
}

#[derive(Clone, Copy)]
pub(crate) struct GrokTurn<'a> {
    pub(crate) number: Option<u64>,
    pub(crate) session_id: Option<&'a str>,
    pub(crate) started_at: Option<u64>,
    pub(crate) ended_at: u64,
}

#[derive(Default)]
pub(crate) struct GrokUsageCache {
    stamp: Option<LogStamp>,
    match_end: Option<(Option<u64>, u64)>,
    measurement: Option<TurnMeasurement>,
}

impl GrokUsageCache {
    pub(crate) fn completed(
        &mut self, events_dir: &ReadDirHandle, turn: GrokTurn<'_>, now: u64, budget: &mut ScanBudget,
    ) -> LiveTokenRate {
        let key = (turn.number, turn.ended_at);
        if self.match_end != Some(key) {
            *self = Self { match_end: Some(key), ..Self::default() };
        }
        if budget.in_time() {
            self.refresh(events_dir, turn, budget);
        }
        LiveTokenRate::completed(self.measurement, now)
    }

    fn refresh(&mut self, events_dir: &ReadDirHandle, turn: GrokTurn<'_>, budget: &mut ScanBudget) {
        // Resolve the rewritten snapshot through the same directory handle as
        // events.jsonl, so renaming the session cannot mix two sessions' data.
        let Ok(mut file) = events_dir.open_file(OsStr::new("usage.json")) else { return };
        let Some(stamp) = LogStamp::read(&file) else { return };
        if self.stamp == Some(stamp) || stamp.len > GROK_USAGE_MAX_BYTES || !budget.reserve_bytes(stamp.len) {
            return;
        }
        let mut bytes = LineBuffer(vec![0; stamp.len as usize]);
        if file.read_exact(&mut bytes.0).is_err() || LogStamp::read(&file) != Some(stamp) || !budget.in_time() {
            return;
        }
        let Ok(doc) = serde_json::from_slice::<GrokUsageFile<'_>>(&bytes.0) else { return };
        if doc.session_id.is_empty() || doc.session_id.len() > GROK_USAGE_MAX_SESSION_ID_BYTES
            || turn.session_id.is_some_and(|id| id != doc.session_id)
        {
            return;
        }
        self.stamp = Some(stamp);
        let usage = doc.turns.into_iter().filter_map(|usage| {
            let at = parse_iso8601_ms(&usage.ended_at)?;
            let tokens = usage.output_tokens?;
            let distance = at.abs_diff(turn.ended_at);
            let duration = usage.started_at.as_deref().and_then(parse_iso8601_ms);
            let max_gap = if turn.number.is_some() { MAX_CLOCK_SKEW_MS } else { 1_000 };
            (distance <= max_gap && turn.number.is_none_or(|number| number == usage.turn_number)
                && turn.started_at.is_none_or(|start| at >= start)).then_some((distance, at, tokens, duration))
        }).min_by_key(|(distance, _, _, _)| *distance);
        if let Some((_, at, tokens, from_usage)) = usage {
            self.measurement = Some(TurnMeasurement {
                at, tokens, elapsed_ms: elapsed(from_usage.or(turn.started_at), at),
            });
        }
    }
}

fn scan_grok_usage(home: &Path, since_ms: u64) -> ToolTokenUsage {
    let budget = ScanBudget::new(
        GROK_USAGE_MAX_DIR_ENTRIES_PER_SCAN, GROK_USAGE_MAX_FILES_PER_SCAN, GROK_USAGE_MAX_TOTAL_BYTES_PER_SCAN,
    );
    scan_grok_with_budget(home, since_ms, budget, GROK_USAGE_MAX_DEDUP_KEYS)
}

fn scan_grok_with_budget(
    home: &Path,
    since_ms: u64,
    mut budget: ScanBudget,
    max_keys: usize,
) -> ToolTokenUsage {
    let mut usage = ToolTokenUsage {
        id: "grok".into(),
        name: "Grok CLI".into(),
        ..Default::default()
    };
    if max_keys == 0 {
        return usage;
    }
    let eligible = |modified: std::time::SystemTime, len| {
        len <= GROK_USAGE_MAX_BYTES
            && modified.duration_since(UNIX_EPOCH).is_ok_and(|age| age.as_millis() >= u128::from(since_ms))
    };
    let mut seen = HashMap::<Box<str>, HashSet<u64>>::new();
    'files: for mut candidate in grok_session_files(home, "usage.json", &mut budget, eligible) {
        if !budget.reserve_bytes(candidate.len) {
            continue;
        }
        let mut bytes = vec![0; candidate.len as usize];
        if candidate.file.read_exact(&mut bytes).is_err()
            || !candidate.file.metadata().is_ok_and(|m| m.len() == candidate.len)
        {
            continue;
        }
        let Ok(doc) = serde_json::from_slice::<GrokUsageFile>(&bytes) else { continue };
        if doc.session_id.is_empty() || doc.session_id.len() > GROK_USAGE_MAX_SESSION_ID_BYTES {
            continue;
        }
        let turns_seen = seen.entry(doc.session_id.into_owned().into_boxed_str()).or_default();
        for turn in doc.turns {
            if !parse_iso8601_ms(&turn.ended_at).is_some_and(|ts| ts >= since_ms) {
                continue;
            }
            let cache = turn.cached_read_tokens;
            let inp = turn.input_tokens.saturating_sub(cache);
            let out = turn.output_tokens.unwrap_or_default();
            let total = inp.saturating_add(cache).saturating_add(out);
            if total == 0 || !turns_seen.insert(turn.turn_number) {
                continue;
            }
            usage.input_tokens = usage.input_tokens.saturating_add(inp);
            usage.cache_tokens = usage.cache_tokens.saturating_add(cache);
            usage.output_tokens = usage.output_tokens.saturating_add(out);
            usage.total_tokens = usage.total_tokens.saturating_add(total);
            usage.turns += 1;
            // Each counted turn owns exactly one dedup key across all files.
            if usage.turns == max_keys as u64 {
                break 'files;
            }
        }
    }
    usage
}

pub fn scan_daily_tokens_in(home: &Path, since_ms: u64) -> DailyTokenReport {
    let (orca_usage, orca_conv_ids) = scan_brain_dirs("orca", "Orca", &orca_agy_brain_dirs(home), since_ms, None);
    let agy_usage = scan_brain_dirs("antigravity", "Antigravity", &antigravity_brains(home), since_ms, Some(&orca_conv_ids)).0;
    let mut tools = vec![
        agy_usage,
        orca_usage,
        scan_claude_usage(home, since_ms),
        scan_codex_usage(home, since_ms),
        scan_grok_usage(home, since_ms),
    ];
    tools.retain(|t| t.total_tokens > 0 || t.turns > 0);
    tools.sort_by(|a, b| b.total_tokens.cmp(&a.total_tokens));

    let mut report = DailyTokenReport::default();
    for t in &tools {
        report.total_tokens = report.total_tokens.saturating_add(t.total_tokens);
        report.input_tokens = report.input_tokens.saturating_add(t.input_tokens);
        report.cache_tokens = report.cache_tokens.saturating_add(t.cache_tokens);
        report.output_tokens = report.output_tokens.saturating_add(t.output_tokens);
        report.total_turns += t.turns;
    }
    report.tools = tools;
    report
}

#[cfg(target_os = "windows")]
fn user_home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

#[cfg(not(target_os = "windows"))]
fn user_home() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

#[tauri::command]
pub async fn get_daily_ai_usage(since_ms: u64) -> DailyTokenReport {
    tauri::async_runtime::spawn_blocking(move || match user_home() {
        Some(home) => scan_daily_tokens_in(&home, since_ms),
        None => DailyTokenReport::default(),
    })
    .await
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::time::Instant;

    fn record_line(summary: &mut Vec<String>, bytes: &[u8]) {
        summary.push(std::str::from_utf8(bytes).unwrap().trim_end().to_owned());
    }

    fn append(path: &Path, contents: &[u8]) {
        std::fs::OpenOptions::new().append(true).open(path).unwrap().write_all(contents).unwrap();
    }

    #[test]
    fn incremental_log_reads_only_appends_and_joins_split_utf8_lines() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().canonicalize().unwrap().join("fixture.jsonl");
        let first = b"{\"n\":1}\n{\"text\":\"\xc3";
        std::fs::write(&path, first).unwrap();
        let mut log = IncrementalLog::default();
        let mut budget = ScanBudget::new(1, 1, 256);
        assert!(log.update(open_transcript(&path).unwrap(), &mut budget, record_line));
        assert_eq!(log.summary, ["{\"n\":1}"]);
        assert_eq!(budget.bytes_left(), 256 - first.len() as u64);
        let next = b"\xa9\"}\n{\"n\":3}\n";
        append(&path, next);
        let before = budget.bytes_left();
        assert!(log.update(open_transcript(&path).unwrap(), &mut budget, record_line));
        assert_eq!(log.summary.len(), 3);
        assert_eq!(log.summary[1].as_bytes(), b"{\"text\":\"\xc3\xa9\"}");
        assert_eq!(before - budget.bytes_left(), next.len() as u64);
        let remaining = budget.bytes_left();
        assert!(log.update(open_transcript(&path).unwrap(), &mut budget, record_line));
        assert_eq!(budget.bytes_left(), remaining);
    }

    #[test]
    fn incremental_log_rebuilds_after_truncation_same_size_rewrite_and_rotation() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let path = home.join("fixture.jsonl");
        let now = parse_iso8601_ms("2026-12-08T10:00:00Z").unwrap();
        write_grok_usage_fixture(&path, b"original\npartial", now);
        let mut log = IncrementalLog::default();
        let poll = |log: &mut IncrementalLog<Vec<String>>| {
            let mut budget = ScanBudget::new(1, 1, 128);
            assert!(log.update(open_transcript(&path).unwrap(), &mut budget, record_line));
            128 - budget.bytes_left()
        };
        assert_eq!(poll(&mut log), 16);
        write_grok_usage_fixture(&path, b"x\n", now + 1_000);
        assert_eq!(poll(&mut log), 2);
        assert_eq!(log.summary, ["x"]);
        write_grok_usage_fixture(&path, b"y\n", now + 2_000);
        assert_eq!(poll(&mut log), 2);
        assert_eq!(log.summary, ["y"]);
        std::fs::rename(&path, home.join("retired.jsonl")).unwrap();
        write_grok_usage_fixture(&path, b"replaced\n", now + 3_000);
        assert_eq!(poll(&mut log), 9);
        assert_eq!(log.summary, ["replaced"]);
    }

    #[test]
    fn incremental_log_keeps_the_summary_when_a_large_append_takes_multiple_polls() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().canonicalize().unwrap().join("fixture.jsonl");
        std::fs::write(&path, b"turn_started\n").unwrap();
        let mut log = IncrementalLog::default();
        let mut budget = ScanBudget::new(1, 1, 128);
        assert!(log.update(open_transcript(&path).unwrap(), &mut budget, record_line));

        let mut added = b"tool_started\n".to_vec();
        added.resize(2 * JSONL_TAIL_BYTES as usize, b'x');
        added.extend_from_slice(b"\nturn_ended\n");
        append(&path, &added);
        let mut limited = ScanBudget::new(1, 1, JSONL_TAIL_BYTES);
        assert!(!log.update(open_transcript(&path).unwrap(), &mut limited, record_line));
        assert_eq!(limited.bytes_left(), 0);
        assert_eq!(log.summary, ["turn_started", "tool_started"]);

        let mut remaining = ScanBudget::new(1, 1, added.len() as u64);
        assert!(log.update(open_transcript(&path).unwrap(), &mut remaining, record_line));
        assert_eq!(remaining.bytes_left(), JSONL_TAIL_BYTES);
        assert_eq!(log.summary, ["turn_started", "tool_started", "turn_ended"]);
    }

    #[test]
    fn incremental_log_limits_bootstrap_tail_line_size_bytes_and_deadline() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().canonicalize().unwrap().join("fixture.jsonl");
        let mut data = vec![b'A'; 2 * JSONL_TAIL_BYTES as usize];
        data.extend_from_slice(b"\nlast\n");
        std::fs::write(&path, &data).unwrap();
        let mut log = IncrementalLog::default();
        let mut expired = ScanBudget::new(1, 1, 1024).with_deadline(Instant::now());
        assert!(!log.update(open_transcript(&path).unwrap(), &mut expired, record_line));
        assert_eq!((log.offset, expired.bytes_left()), (0, 1024));

        let mut small = ScanBudget::new(1, 1, 23);
        assert!(!log.update(open_transcript(&path).unwrap(), &mut small, record_line));
        assert_eq!(small.bytes_left(), 0);
        assert_eq!(log.offset, data.len() as u64 - JSONL_TAIL_BYTES + 23);
        let mut tail = ScanBudget::new(1, 1, JSONL_TAIL_BYTES);
        assert!(log.update(open_transcript(&path).unwrap(), &mut tail, record_line));
        assert_eq!(tail.bytes_left(), 23);
        assert_eq!(log.summary, ["last"]);

        let mut giant_line = vec![b'B'; JSONL_MAX_LINE + 1];
        giant_line.extend_from_slice(b"\nvalid\n");
        append(&path, &giant_line);
        let mut large = ScanBudget::new(1, 1, JSONL_TAIL_BYTES);
        assert!(log.update(open_transcript(&path).unwrap(), &mut large, record_line));
        assert_eq!(log.summary, ["last", "valid"]);
        assert!(log.partial_line.0.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn live_cli_readers_refuse_symlinked_transcripts_and_parents() {
        use std::os::unix::fs::symlink;
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let external = root.join("external");
        let project = root.join(".claude/projects/real");
        std::fs::create_dir_all(&external).unwrap();
        std::fs::create_dir_all(&project).unwrap();
        let fixture = external.join("session.jsonl");
        std::fs::write(&fixture, b"{}\n").unwrap();
        symlink(&fixture, project.join("alias.jsonl")).unwrap();
        symlink(&external, project.with_file_name("alias")).unwrap();
        assert!(LiveTokenCache::default().claude(
            &root, 1000, &mut ScanBudget::new(16, 4, 4096),
        ).is_none());
    }

    fn write_grok_usage_fixture(path: &Path, contents: impl AsRef<[u8]>, mtime_ms: u64) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, contents).unwrap();
        std::fs::OpenOptions::new().write(true).open(path).unwrap()
            .set_modified(UNIX_EPOCH + std::time::Duration::from_millis(mtime_ms)).unwrap();
    }

    #[test]
    fn scans_grok_usage_json_without_double_counting() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let root = home.join(".grok/sessions");
        let since = parse_iso8601_ms("2026-12-08T00:00:00Z").unwrap();
        let now = parse_iso8601_ms("2026-12-08T10:01:00Z").unwrap();
        let usage = br#"{
            "sessionId":"fixture-a",
            "session":{"inputTokens":100000},
            "turns":[
                {"turnNumber":1,"endedAt":"2026-12-07T23:59:59Z","inputTokens":999,"outputTokens":999},
                {"turnNumber":2,"endedAt":"2026-12-08T10:00:40Z","inputTokens":1000,"cachedReadTokens":600,"outputTokens":400,"reasoningTokens":5000},
                {"turnNumber":3,"endedAt":"2026-12-08T10:00:50Z","inputTokens":100,"cachedReadTokens":300,"outputTokens":400,"reasoningTokens":5000}
            ]
        }"#;
        write_grok_usage_fixture(&root.join("cwd-a/session-a/usage.json"), usage, now);
        write_grok_usage_fixture(&root.join("cwd-copy/session-copy/usage.json"), usage, now);
        write_grok_usage_fixture(&root.join("cwd-b/session-b/usage.json"), br#"{
            "sessionId":"fixture-b",
            "turns":[{"turnNumber":2,"endedAt":"2026-12-08T09:40:00Z","inputTokens":20,"outputTokens":100}]
        }"#, now);

        let ignored = br#"{
            "sessionId":"fixture-ignored",
            "turns":[{"turnNumber":1,"endedAt":"2026-12-08T10:00:55Z","inputTokens":9999,"outputTokens":9999}]
        }"#;
        write_grok_usage_fixture(&root.join("cwd-c/session-stale/usage.json"), ignored, since - 1);
        write_grok_usage_fixture(&root.join("cwd-d/session-nested/deeper/usage.json"), ignored, now);
        let mut oversized = ignored.to_vec();
        oversized.resize(GROK_USAGE_MAX_BYTES as usize + 1, b' ');
        write_grok_usage_fixture(&root.join("cwd-e/session-oversized/usage.json"), oversized, now);

        let daily = scan_daily_tokens_in(&home, since);
        assert_eq!(daily.tools.len(), 1);
        assert_eq!((daily.tools[0].id.as_str(), daily.tools[0].name.as_str()), ("grok", "Grok CLI"));
        assert_eq!(daily.total_turns, 3);
        assert_eq!(daily.input_tokens, 420);
        assert_eq!(daily.cache_tokens, 900);
        assert_eq!(daily.output_tokens, 900);
        assert_eq!(daily.total_tokens, 2_220);
    }

    #[test]
    fn grok_usage_gracefully_truncates_each_global_budget() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let root = home.join(".grok/sessions");
        let since = parse_iso8601_ms("2026-12-08T10:00:00Z").unwrap();
        let newest = br#"{
            "sessionId":"a",
            "turns":[
                {"turnNumber":1,"endedAt":"2026-12-08T10:00:02Z","outputTokens":1},
                {"turnNumber":2,"endedAt":"2026-12-08T10:00:01Z","outputTokens":2},
                {"turnNumber":3,"endedAt":"2026-12-08T10:00:05Z","outputTokens":4}
            ]
        }"#;
        let oldest = br#"{
            "sessionId":"b",
            "turns":[
                {"turnNumber":1,"endedAt":"2026-12-08T10:00:08Z","outputTokens":8},
                {"turnNumber":2,"endedAt":"2026-12-08T10:00:07Z","outputTokens":16}
            ]
        }"#;
        write_grok_usage_fixture(&root.join("new/one/usage.json"), newest, since + 3);
        write_grok_usage_fixture(&root.join("copy/two/usage.json"), newest, since + 2);
        write_grok_usage_fixture(&root.join("old/three/usage.json"), oldest, since + 1);

        let scan = |entries, files, bytes, keys| {
            scan_grok_with_budget(&home, since, ScanBudget::new(entries, files, bytes), keys)
        };
        let usage = scan(16, 4, 4096, 10);
        assert_eq!((usage.turns, usage.output_tokens), (5, 31));
        assert_eq!(scan(1, 4, 4096, 10).turns, 0);
        let usage = scan(16, 1, 4096, 10);
        assert_eq!((usage.turns, usage.output_tokens), (3, 7)); // newest file only
        let usage = scan(16, 4, newest.len() as u64, 10);
        assert_eq!((usage.turns, usage.output_tokens), (3, 7)); // same limit via total bytes
        let usage = scan(16, 4, 4096, 4);
        assert_eq!((usage.turns, usage.output_tokens), (4, 15)); // distinct turns across all files
    }

    #[cfg(unix)]
    #[test]
    fn grok_usage_ignores_symlinked_files_and_directories() {
        use std::os::unix::fs::symlink;

        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let dir = home.join(".grok/sessions/cwd");
        let real = home.join("external/usage.json");
        let now = parse_iso8601_ms("2026-12-08T10:01:00Z").unwrap();
        write_grok_usage_fixture(&real, br#"{
            "sessionId":"fixture-only",
            "turns":[{"turnNumber":1,"endedAt":"2026-12-08T10:00:59Z","inputTokens":100,"outputTokens":100}]
        }"#, now);
        std::fs::create_dir_all(dir.join("symlink-file")).unwrap();
        symlink(&real, dir.join("symlink-file/usage.json")).unwrap();
        symlink(real.parent().unwrap(), dir.join("symlink-dir")).unwrap();
        assert!(scan_daily_tokens_in(&home, now - 60_000).tools.is_empty());
    }

    #[test]
    fn parses_iso8601_utc_and_offset_timestamps() {
        let utc_ms = parse_iso8601_ms("2026-11-28T00:00:00.500Z").unwrap();
        let shanghai_ms = parse_iso8601_ms("2026-11-28T08:00:00.500+08:00").unwrap();
        assert_eq!(utc_ms, shanghai_ms);

        let earlier = parse_iso8601_ms("2026-11-27T23:59:59Z").unwrap();
        assert!(utc_ms > earlier);
        assert!(parse_iso8601_ms("not-a-timestamp").is_none());
    }

    #[test]
    fn scans_antigravity_claude_and_codex_fixture_logs() {
        let temp = tempfile::tempdir().unwrap();
        let tmp = temp.path().canonicalize().unwrap();
        let since_ms = parse_iso8601_ms("2026-11-28T00:00:00Z").unwrap();

        // 1. Antigravity fixture
        let ag_log = tmp.join(".gemini/antigravity/brain/conv-1/.system_generated/logs/transcript.jsonl");
        std::fs::create_dir_all(ag_log.parent().unwrap()).unwrap();
        std::fs::write(
            &ag_log,
            concat!(
                "{\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-11-27T23:50:00Z\",\"input_tokens\":999,\"cache_read_tokens\":0,\"output_tokens\":10}\n",
                "{\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-11-28T01:00:00Z\",\"input_tokens\":1000,\"cache_read_tokens\":4000,\"output_tokens\":200}\n"
            ),
        )
        .unwrap();

        // 2. Claude Code fixture (two streaming chunks with same requestId -> deduplicated)
        let cc_log = tmp.join(".claude/projects/demo/session.jsonl");
        std::fs::create_dir_all(cc_log.parent().unwrap()).unwrap();
        std::fs::write(
            &cc_log,
            concat!(
                "{\"type\":\"assistant\",\"requestId\":\"req-1\",\"timestamp\":\"2026-11-28T02:00:00Z\",\"message\":{\"usage\":{\"input_tokens\":500,\"cache_read_input_tokens\":1000,\"output_tokens\":50}}}\n",
                "{\"type\":\"assistant\",\"requestId\":\"req-1\",\"timestamp\":\"2026-11-28T02:00:02Z\",\"message\":{\"usage\":{\"input_tokens\":500,\"cache_read_input_tokens\":1000,\"output_tokens\":150}}}\n"
            ),
        )
        .unwrap();

        // 3. Codex fixture
        let cx_log = tmp.join(".codex/sessions/2026/11/28/rollout.jsonl");
        std::fs::create_dir_all(cx_log.parent().unwrap()).unwrap();
        std::fs::write(
            &cx_log,
            "{\"type\":\"token_usage_record\",\"timestamp\":\"2026-11-28T03:00:00Z\",\"payload\":{\"response_id\":\"resp-1\",\"usage\":{\"input_tokens\":2000,\"cached_input_tokens\":1200,\"output_tokens\":300,\"total_tokens\":2300}}}\n",
        )
        .unwrap();

        let report = scan_daily_tokens_in(&tmp, since_ms);

        assert_eq!(report.tools.len(), 3);
        assert_eq!(report.total_turns, 3);
        // Antigravity: 1000+4000+200 = 5200
        // Claude: 500+1000+150 = 1650 (deduped)
        // Codex: 2300
        assert_eq!(report.total_tokens, 5200 + 1650 + 2300);
        assert_eq!(report.tools[0].id, "antigravity");
        assert_eq!(report.tools[1].id, "codex");
        assert_eq!(report.tools[2].id, "claude");
    }

    #[test]
    fn codex_merges_primary_and_fallback_by_response_without_dropping_other_responses() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let log = home.join(".codex/sessions/2026/11/28/rollout.jsonl");
        let since = parse_iso8601_ms("2026-11-28T03:00:00Z").unwrap();
        let fixture = concat!(
            "{\"type\":\"token_usage_record\",\"timestamp\":\"2026-11-28T03:00:10Z\",\"payload\":{\"response_id\":\"r1\",\"usage\":{\"input_tokens\":100,\"cached_input_tokens\":30,\"output_tokens\":300},\"thread_token_usage\":{\"total_tokens\":400}}}\n",
            "{\"type\":\"event_msg\",\"timestamp\":\"2026-11-28T03:00:12Z\",\"payload\":{\"type\":\"token_count\",\"info\":{\"last_token_usage\":{\"input_tokens\":100,\"cached_input_tokens\":30,\"output_tokens\":300},\"total_token_usage\":{\"total_tokens\":400}}}}\n",
            "{\"type\":\"event_msg\",\"timestamp\":\"2026-11-28T03:00:20Z\",\"payload\":{\"type\":\"token_count\",\"response_id\":\"r2\",\"info\":{\"last_token_usage\":{\"output_tokens\":50}}}}\n",
            "{\"type\":\"event_msg\",\"timestamp\":\"2026-11-28T03:00:30Z\",\"payload\":{\"type\":\"token_count\",\"response_id\":\"r3\",\"info\":{\"last_token_usage\":{\"output_tokens\":900}}}}\n",
            "{\"type\":\"token_usage_record\",\"timestamp\":\"2026-11-28T03:00:31Z\",\"payload\":{\"response_id\":\"r3\",\"usage\":{\"output_tokens\":70}}}\n",
            "{\"type\":\"event_msg\",\"timestamp\":\"2026-11-28T03:00:35Z\",\"payload\":{\"type\":\"token_count\",\"info\":{\"last_token_usage\":{\"input_tokens\":100,\"cached_input_tokens\":30,\"output_tokens\":300},\"total_token_usage\":{\"total_tokens\":820}}}}\n",
        );
        write_grok_usage_fixture(&log, fixture, since + 35_000);
        let usage = scan_codex_usage(&home, since);
        assert_eq!((usage.turns, usage.output_tokens, usage.cache_tokens), (4, 720, 60));
    }

    #[test]
    fn codex_long_response_reports_phases_then_a_measured_response() {
        let mut codex = CodexSummary::default();
        let start = parse_iso8601_ms("2026-11-28T03:00:00Z").unwrap();
        let now = start + 70_000;
        codex.project(br#"{"type":"event_msg","timestamp":"2026-11-28T03:00:00Z","payload":{"type":"task_started"}}"#, now);
        let thinking = codex.activity.rate(now);
        assert_eq!(thinking.rate_state, RateState::Thinking);
        assert_eq!(thinking.phase_started_at, Some(start));
        assert_eq!(thinking.measured_at, None);
        codex.project(br#"{"type":"event_msg","timestamp":"2026-11-28T03:00:45Z","payload":{"type":"agent_message_delta"}}"#, now);
        assert_eq!(codex.activity.rate(now).rate_state, RateState::Estimating);
        codex.project(br#"{"type":"token_usage_record","timestamp":"2026-11-28T03:00:50Z","payload":{"response_id":"r1","usage":{"output_tokens":1000}}}"#, now);
        let last = codex.activity.rate(now);
        assert_eq!(last.rate_state, RateState::LastTurn);
        assert_eq!(last.last_turn_tps, Some(20.0));
        assert_eq!(last.last_turn_elapsed_secs, Some(50.0));
        assert_eq!(last.last_turn_tokens, Some(1000));
        assert_eq!(last.measured_at, Some(start + 50_000));
        codex.project(br#"{"type":"response_item","timestamp":"2026-11-28T03:00:51Z","payload":{"type":"function_call"}}"#, now);
        codex.project(br#"{"type":"event_msg","timestamp":"2026-11-28T03:01:00Z","payload":{"type":"token_count","response_id":"r1","info":{"last_token_usage":{"output_tokens":1000}}}}"#, now);
        let execution = codex.activity.rate(now);
        assert_eq!(execution.rate_state, RateState::Executing);
        assert_eq!(execution.phase_started_at, Some(start + 51_000));
        assert_eq!(execution.measured_at, Some(start + 50_000));
        codex.project(br#"{"type":"event_msg","timestamp":"2026-11-28T03:01:02Z","payload":{"type":"response_started","response_id":"r2"}}"#, now);
        codex.project(br#"{"type":"event_msg","timestamp":"2026-11-28T03:01:09Z","payload":{"type":"token_count","response_id":"r2","info":{"last_token_usage":{"output_tokens":84}}}}"#, now);
        let backup_only = codex.activity.rate(now);
        assert_eq!(backup_only.rate_state, RateState::LastTurn);
        assert_eq!(backup_only.last_turn_tps, Some(12.0));
    }

    #[test]
    fn codex_discovery_prioritizes_current_date_partitions_with_a_small_budget() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let since = parse_iso8601_ms("2026-11-28T03:00:00Z").unwrap();
        let older = home.join(".codex/sessions/2020/01/01");
        for index in 0..8 {
            write_grok_usage_fixture(&older.join(format!("{index}.jsonl")), b"{}\n", since - 1);
        }
        let current = home.join(".codex/sessions/2026/11/28/rollout.jsonl");
        let start = b"{\"type\":\"event_msg\",\"timestamp\":\"2026-11-28T03:00:00Z\",\"payload\":{\"type\":\"task_started\"}}\n";
        write_grok_usage_fixture(&current, start, since);
        let snapshot = LiveTokenCache::default().codex(&home, since, &mut ScanBudget::new(6, 2, 1024)).unwrap();
        assert_eq!(snapshot.rate.rate_state, RateState::Thinking);
        assert_eq!(snapshot.rate.phase_started_at, Some(since));
    }

    #[test]
    fn claude_uses_monotonic_deltas_ema_and_a_short_hold() {
        let mut claude = ClaudeSummary::default();
        let start = parse_iso8601_ms("2026-11-28T03:00:00Z").unwrap();
        let chunk = |sec, output| serde_json::json!({
            "type":"assistant", "requestId":"r",
            "timestamp": format!("2026-11-28T03:00:{sec:02}Z"),
            "message": {"usage":{"output_tokens": output}}
        }).to_string();
        let user = br#"{"type":"user","timestamp":"2026-11-28T03:00:00Z","message":{"content":[{"type":"text","text":"fixture"}]}}"#;
        claude.project(user, start);
        claude.project(chunk(1, 40).as_bytes(), start + 1000);
        claude.project(chunk(1, 50).as_bytes(), start + 1000);
        let single = claude.snapshot(start + 4_000).rate;
        assert_eq!(single.rate_state, RateState::Estimating);
        assert_eq!((single.output_tps, single.measured_at), (0.0, None));
        claude.project(chunk(5, 210).as_bytes(), start + 5_000);
        assert_eq!(claude.snapshot(start + 5_000).rate.output_tps, 40.0);
        claude.project(chunk(6, 330).as_bytes(), start + 6_000);
        claude.project(chunk(7, 330).as_bytes(), start + 7_000);
        let stream = claude.snapshot(start + 10_000).rate;
        assert_eq!(stream.rate_state, RateState::Streaming);
        assert_eq!((stream.output_tps, stream.samples, stream.window_secs), (46.4, 3, 5.0));
        assert_eq!(stream.measured_at, Some(start + 6_000));
        assert_eq!(stream.phase_started_at, Some(start + 1_000));
        let pause = claude.snapshot(start + 10_001).rate;
        assert_eq!(pause.rate_state, RateState::Thinking);
        assert_eq!((pause.output_tps, pause.phase_started_at), (0.0, Some(start + 6_000)));
        claude.project(br#"{"type":"assistant","timestamp":"2026-11-28T03:00:11Z","requestId":"r","message":{"stop_reason":"tool_use","usage":{"output_tokens":330}}}"#, start + 11_000);
        assert_eq!(claude.snapshot(start + 11_000).rate.rate_state, RateState::Executing);
        claude.project(br#"{"type":"assistant","timestamp":"2026-11-28T03:00:16Z","requestId":"next","message":{"stop_reason":"end_turn","usage":{"output_tokens":70}}}"#, start + 16_000);
        let finished = claude.snapshot(start + 16_000).rate;
        assert_eq!(finished.rate_state, RateState::LastTurn);
        assert_eq!(finished.last_turn_tokens, Some(400));
        assert_eq!(finished.last_turn_elapsed_secs, Some(16.0));
        assert_eq!(finished.last_turn_tps, Some(25.0));
        assert_eq!(finished.measured_at, Some(start + 16_000));
    }

    #[test]
    fn claude_counter_reset_does_not_inherit_the_previous_rate() {
        let mut window = ClaudeWindow::default();
        window.observe(1_000, 50);
        window.observe(4_000, 150);
        assert!(window.latest.is_some());
        window.observe(4_500, 20);
        assert!(window.latest.is_none());
        window.observe(8_500, 40);
        assert_eq!(window.latest.unwrap().tps, 5.0);
    }

    #[test]
    fn scans_orca_agy_sessions_and_deduplicates_against_antigravity() {
        let temp = tempfile::tempdir().unwrap();
        let tmp = temp.path().canonicalize().unwrap();
        let since_ms = parse_iso8601_ms("2026-12-08T00:00:00Z").unwrap();

        // 1. 原生 Antigravity 独有会话
        let ag_native = tmp.join(".gemini/antigravity/brain/conv-native/.system_generated/logs/transcript.jsonl");
        std::fs::create_dir_all(ag_native.parent().unwrap()).unwrap();
        std::fs::write(
            &ag_native,
            "{\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-12-08T03:00:40Z\",\"input_tokens\":1000,\"cache_read_tokens\":2000,\"output_tokens\":100}\n",
        )
        .unwrap();

        // 2. 同时出现在原生 Antigravity 与 Orca agy-sessions 的重复 conv_id（只应计入 Orca 一次！）
        let ag_dup = tmp.join(".gemini/antigravity/brain/conv-dup/.system_generated/logs/transcript.jsonl");
        std::fs::create_dir_all(ag_dup.parent().unwrap()).unwrap();
        std::fs::write(
            &ag_dup,
            "{\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-12-08T03:00:45Z\",\"input_tokens\":500,\"cache_read_tokens\":500,\"output_tokens\":50}\n",
        )
        .unwrap();

        let orca_dup = tmp.join(
            "Library/Application Support/orca/agy-sessions/sess-a/brain/conv-dup/.system_generated/logs/transcript.jsonl",
        );
        std::fs::create_dir_all(orca_dup.parent().unwrap()).unwrap();
        std::fs::write(
            &orca_dup,
            "{\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-12-08T03:00:45Z\",\"input_tokens\":500,\"cache_read_tokens\":500,\"output_tokens\":50}\n",
        )
        .unwrap();

        // 3. 同一 conv-dup 在 Windows AppData 路径再次出现（同源去重）
        let orca_win_dup = tmp.join(
            "AppData/Roaming/orca/agy-sessions/sess-win/brain/conv-dup/.system_generated/logs/transcript.jsonl",
        );
        std::fs::create_dir_all(orca_win_dup.parent().unwrap()).unwrap();
        std::fs::write(
            &orca_win_dup,
            "{\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-12-08T03:00:45Z\",\"input_tokens\":500,\"cache_read_tokens\":500,\"output_tokens\":50}\n",
        )
        .unwrap();

        // 4. Orca 独有会话（两条近期输出，可用于实时 tok/s 计算）
        let orca_only = tmp.join(
            "Library/Application Support/orca/agy-sessions/sess-b/brain/conv-orca-only/.system_generated/logs/transcript.jsonl",
        );
        std::fs::create_dir_all(orca_only.parent().unwrap()).unwrap();
        std::fs::write(
            &orca_only,
            concat!(
                "{\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-12-08T03:00:40Z\",\"input_tokens\":1500,\"cache_read_tokens\":500,\"output_tokens\":200}\n",
                "{\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-12-08T03:00:50Z\",\"input_tokens\":1500,\"cache_read_tokens\":500,\"output_tokens\":250}\n"
            ),
        )
        .unwrap();

        let report = scan_daily_tokens_in(&tmp, since_ms);

        assert_eq!(report.tools.len(), 2);
        let orca = report.tools.iter().find(|t| t.id == "orca").expect("orca tool");
        let agy = report.tools.iter().find(|t| t.id == "antigravity").expect("antigravity tool");
        assert_eq!(orca.name, "Orca");
        // Orca: conv-dup (1050) + conv-orca-only (2200 + 2250 = 4450) = 5500, 3 turns
        assert_eq!(orca.total_tokens, 5500);
        assert_eq!(orca.turns, 3);
        // Antigravity: only conv-native (3100), conv-dup skipped!
        assert_eq!(agy.total_tokens, 3100);
        assert_eq!(agy.turns, 1);
        assert_eq!(report.total_tokens, 8600);
        assert_eq!(report.total_turns, 4);

    }
}
