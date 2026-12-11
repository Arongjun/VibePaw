// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 本地轻量今日 AI Token 消耗统计模块：
//! 按当日零点 (`since_ms`) 扫描 Antigravity、Orca、Claude Code、Codex、Grok CLI 的本地会话元数据，
//! 仅读取纯数值 Token 统计，绝不上传或解析对话正文。

use crate::ai_monitor::{grok_session_files, ScanBudget};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::borrow::Cow;
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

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

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct LiveTokenRate {
    /// Output generation speed in tokens/sec (rounded to 1 decimal)
    pub output_tps: f64,
    /// Output tokens generated in the current active burst
    pub recent_output: u64,
    /// Number of turns sampled in the current active burst
    pub recent_turns: u64,
    /// Timestamp of most recent turn sample (ms)
    pub last_turn_ms: u64,
    /// Whether this tool writes local token usage logs
    pub supported: bool,
}

#[derive(Clone, Copy, Debug)]
struct TurnSample {
    ts_ms: u64,
    total_tokens: u64,
    output_tokens: u64,
    span_ms: u64,
}

const LIVE_LOOKBACK_MS: u64 = 10 * 60_000;
const BURST_IDLE_GAP_MS: u64 = 3 * 60_000;
const MAX_BURST_TURNS: usize = 10;
const DEFAULT_SINGLE_TURN_MS: u64 = 15_000;
const MIN_BURST_ACTIVE_MS: u64 = 2_000;
const MAX_TURN_SPAN_MS: u64 = 60_000;

fn round1(v: f64) -> f64 {
    if !v.is_finite() || v <= 0.0 {
        0.0
    } else {
        (v * 10.0).round() / 10.0
    }
}

fn compute_live_rate(samples: &[TurnSample], now_ms: u64) -> Option<LiveTokenRate> {
    let min_ts = now_ms.saturating_sub(LIVE_LOOKBACK_MS);
    let max_ts = now_ms.saturating_add(60_000);
    let mut recent: Vec<TurnSample> = samples
        .iter()
        .copied()
        .filter(|s| s.ts_ms >= min_ts && s.ts_ms <= max_ts && s.total_tokens > 0)
        .collect();
    if recent.is_empty() {
        return None;
    }
    recent.sort_by_key(|s| s.ts_ms);

    // 仅取最近一段连续活跃突发（轮间间隔 <= 3 分钟，最多 10 轮），让速率对当前对话体感灵敏
    let mut start = recent.len() - 1;
    while start > 0 && (recent.len() - start) < MAX_BURST_TURNS {
        let gap = recent[start].ts_ms.saturating_sub(recent[start - 1].ts_ms);
        if gap > BURST_IDLE_GAP_MS {
            break;
        }
        start -= 1;
    }
    let burst = &recent[start..];
    let last_turn_ms = burst.last().map(|s| s.ts_ms).unwrap_or(0);
    // 若最近一次输出已超过 3 分钟，说明属于上一轮历史对话，不再把旧速率带入新对话
    if now_ms.saturating_sub(last_turn_ms) > BURST_IDLE_GAP_MS {
        return None;
    }
    let burst_output = burst.iter().map(|s| s.output_tokens).fold(0u64, u64::saturating_add);
    if burst_output == 0 {
        return None;
    }

    let mut active_ms: u64 = if burst[0].span_ms >= 500 {
        burst[0].span_ms.clamp(MIN_BURST_ACTIVE_MS, MAX_TURN_SPAN_MS)
    } else if burst.len() >= 2 {
        let inter_sum: u64 = burst
            .windows(2)
            .map(|w| w[1].ts_ms.saturating_sub(w[0].ts_ms).max(1_000))
            .sum();
        let avg_gap = inter_sum / ((burst.len() - 1) as u64);
        avg_gap.clamp(5_000, 25_000)
    } else {
        DEFAULT_SINGLE_TURN_MS
    };

    for w in burst.windows(2) {
        let dt = w[1].ts_ms.saturating_sub(w[0].ts_ms);
        active_ms = active_ms.saturating_add(dt.max(1_000));
    }
    let active_ms = active_ms.max(MIN_BURST_ACTIVE_MS);

    let output_tps = round1((burst_output as f64) * 1_000.0 / (active_ms as f64));

    Some(LiveTokenRate {
        output_tps,
        recent_output: burst_output,
        recent_turns: burst.len() as u64,
        last_turn_ms,
        supported: true,
    })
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

fn collect_jsonl_files(dir: &Path, max_depth: usize, since_ms: u64, out: &mut Vec<PathBuf>) {
    if max_depth == 0 || !dir.is_dir() {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            collect_jsonl_files(&p, max_depth - 1, since_ms, out);
        } else if p.extension().and_then(|s| s.to_str()) == Some("jsonl")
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

pub(crate) fn orca_agy_brain_dirs(home: &Path) -> Vec<PathBuf> {
    let mut brain_dirs = Vec::new();
    for root in orca_agy_sessions_roots(home) {
        let Ok(sessions) = std::fs::read_dir(&root) else {
            continue;
        };
        for sess in sessions.flatten() {
            let brain = sess.path().join("brain");
            if brain.is_dir() {
                brain_dirs.push(brain);
            }
        }
    }
    brain_dirs
}

pub(crate) fn collect_orca_managed_conv_ids(home: &Path) -> HashSet<String> {
    let mut ids = HashSet::new();
    for brain_dir in orca_agy_brain_dirs(home) {
        let Ok(entries) = std::fs::read_dir(&brain_dir) else {
            continue;
        };
        for entry in entries.flatten() {
            if entry.path().is_dir() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if !name.is_empty() {
                    ids.insert(name);
                }
            }
        }
    }
    ids
}

fn scan_brain_dirs_with_samples(
    id: &str,
    name: &str,
    brain_dirs: &[PathBuf],
    since_ms: u64,
    skip_conv_ids: Option<&HashSet<String>>,
) -> (ToolTokenUsage, Vec<TurnSample>, HashSet<String>) {
    let mut usage = ToolTokenUsage {
        id: id.into(),
        name: name.into(),
        ..Default::default()
    };
    let mut samples = Vec::new();
    let mut all_conv_ids = HashSet::new();
    // 按会话 ID 去重：若同一 conv_id 同时出现在多个 brain 目录中，仅取最新/最大的 transcript.jsonl
    let mut best_logs: HashMap<String, (u64, u64, PathBuf)> = HashMap::new();

    for brain_dir in brain_dirs {
        let Ok(entries) = std::fs::read_dir(brain_dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let entry_path = entry.path();
            if !entry_path.is_dir() {
                continue;
            }
            let conv_id = entry.file_name().to_string_lossy().into_owned();
            if conv_id.is_empty() {
                continue;
            }
            all_conv_ids.insert(conv_id.clone());
            if skip_conv_ids.map(|s| s.contains(&conv_id)).unwrap_or(false) {
                continue;
            }
            let log_path = entry_path
                .join(".system_generated")
                .join("logs")
                .join("transcript.jsonl");
            let Ok(meta) = std::fs::metadata(&log_path) else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            let mtime_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            if mtime_ms < since_ms {
                continue;
            }
            let len = meta.len();
            let replace = best_logs
                .get(&conv_id)
                .map(|(pm, pl, _)| mtime_ms > *pm || (mtime_ms == *pm && len > *pl))
                .unwrap_or(true);
            if replace {
                best_logs.insert(conv_id, (mtime_ms, len, log_path));
            }
        }
    }

    for (_, _, log_path) in best_logs.into_values() {
        let Ok(file) = File::open(&log_path) else {
            continue;
        };
        let reader = BufReader::new(file);
        for line in reader.lines().map_while(Result::ok) {
            if !line.contains("\"input_tokens\"") && !line.contains("\"output_tokens\"") {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if v.get("type").and_then(|x| x.as_str()) != Some("PLANNER_RESPONSE") {
                continue;
            }
            let ts = v
                .get("created_at")
                .and_then(|x| x.as_str())
                .and_then(parse_iso8601_ms)
                .unwrap_or(0);
            if ts < since_ms {
                continue;
            }
            let inp = json_u64(v.get("input_tokens"));
            let cache = json_u64(v.get("cache_read_tokens"));
            let out = json_u64(v.get("output_tokens"));
            let tot = inp.saturating_add(cache).saturating_add(out);
            if tot == 0 {
                continue;
            }
            usage.input_tokens += inp;
            usage.cache_tokens += cache;
            usage.output_tokens += out;
            usage.total_tokens += tot;
            usage.turns += 1;
            samples.push(TurnSample {
                ts_ms: ts,
                total_tokens: tot,
                output_tokens: out,
                span_ms: 0,
            });
        }
    }
    (usage, samples, all_conv_ids)
}

fn scan_orca_with_samples(home: &Path, since_ms: u64) -> (ToolTokenUsage, Vec<TurnSample>, HashSet<String>) {
    let brain_dirs = orca_agy_brain_dirs(home);
    scan_brain_dirs_with_samples("orca", "Orca", &brain_dirs, since_ms, None)
}

fn scan_antigravity_with_samples(
    home: &Path,
    since_ms: u64,
    skip_conv_ids: Option<&HashSet<String>>,
) -> (ToolTokenUsage, Vec<TurnSample>) {
    let brain_dirs = [
        home.join(".gemini").join("antigravity").join("brain"),
        home.join(".gemini").join("antigravity-cli").join("brain"),
    ];
    let (usage, samples, _) =
        scan_brain_dirs_with_samples("antigravity", "Antigravity", &brain_dirs, since_ms, skip_conv_ids);
    (usage, samples)
}

fn scan_claude_with_samples(home: &Path, since_ms: u64) -> (ToolTokenUsage, Vec<TurnSample>) {
    let mut usage = ToolTokenUsage {
        id: "claude".into(),
        name: "Claude Code".into(),
        ..Default::default()
    };
    let projects_dir = home.join(".claude").join("projects");
    let mut files = Vec::new();
    collect_jsonl_files(&projects_dir, 4, since_ms, &mut files);

    // Claude 会按流式 chunk 追加多条同 requestId / message.id 记录，按峰值去重并保留首末时间戳跨度
    struct ClaudeReq {
        inp: u64,
        cache: u64,
        out: u64,
        tot: u64,
        first_ts: u64,
        last_ts: u64,
        thinking_ms: u64,
    }
    let mut seen: HashMap<String, ClaudeReq> = HashMap::new();
    for path in files {
        let Ok(file) = File::open(&path) else {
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
            let thinking_ms = json_u64(v.get("thinkingDurationMs"));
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
                first_ts: ts,
                last_ts: ts,
                thinking_ms: 0,
            });
            entry.first_ts = entry.first_ts.min(ts);
            entry.last_ts = entry.last_ts.max(ts);
            entry.thinking_ms = entry.thinking_ms.max(thinking_ms);
            if tot >= entry.tot {
                entry.inp = inp;
                entry.cache = cache;
                entry.out = out;
                entry.tot = tot;
            }
        }
    }

    let mut samples = Vec::with_capacity(seen.len());
    for req in seen.into_values() {
        usage.input_tokens += req.inp;
        usage.cache_tokens += req.cache;
        usage.output_tokens += req.out;
        usage.total_tokens += req.tot;
        usage.turns += 1;
        let stream_span = req.last_ts.saturating_sub(req.first_ts);
        let span_ms = if stream_span >= 500 {
            stream_span
        } else {
            req.thinking_ms
        };
        samples.push(TurnSample {
            ts_ms: req.last_ts,
            total_tokens: req.tot,
            output_tokens: req.out,
            span_ms,
        });
    }
    (usage, samples)
}

fn scan_codex_with_samples(home: &Path, since_ms: u64) -> (ToolTokenUsage, Vec<TurnSample>) {
    let mut usage = ToolTokenUsage {
        id: "codex".into(),
        name: "Codex".into(),
        ..Default::default()
    };
    let sessions_dir = home.join(".codex").join("sessions");
    let mut files = Vec::new();
    collect_jsonl_files(&sessions_dir, 5, since_ms, &mut files);

    struct CodexRec {
        inp: u64,
        cache: u64,
        out: u64,
        tot: u64,
        first_ts: u64,
        last_ts: u64,
    }
    let mut all_recs: Vec<CodexRec> = Vec::new();
    for path in files {
        let Ok(file) = File::open(&path) else {
            continue;
        };
        let reader = BufReader::new(file);
        // 新版 Codex 同时写出 token_usage_record（带 response_id）与紧随其后的 event_msg/token_count；
        // 单文件内若已出现 token_usage_record，则仅采信它避免同一轮次被重复计入两次。
        let mut resp_records: HashMap<String, CodexRec> = HashMap::new();
        let mut fallback_records: Vec<CodexRec> = Vec::new();

        for (idx, line) in reader.lines().map_while(Result::ok).enumerate() {
            if !line.contains("token_usage_record") && !line.contains("token_count") {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let ts = v
                .get("timestamp")
                .and_then(|x| x.as_str())
                .and_then(parse_iso8601_ms)
                .unwrap_or(0);
            if ts < since_ms {
                continue;
            }
            let kind = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
            let payload = v.get("payload").unwrap_or(&Value::Null);
            let (usage_obj, is_primary) = if kind == "token_usage_record" {
                (payload.get("usage"), true)
            } else if kind == "event_msg"
                && payload.get("type").and_then(|x| x.as_str()) == Some("token_count")
            {
                (payload.get("info").and_then(|i| i.get("last_token_usage")), false)
            } else {
                (None, false)
            };
            let Some(u) = usage_obj else {
                continue;
            };
            let raw_in = json_u64(u.get("input_tokens"));
            let cache = json_u64(u.get("cached_input_tokens"));
            let inp = raw_in.saturating_sub(cache);
            let out = json_u64(u.get("output_tokens"));
            let tot = json_u64(u.get("total_tokens")).max(raw_in.saturating_add(out));
            if tot == 0 {
                continue;
            }
            if is_primary {
                let key = payload
                    .get("response_id")
                    .and_then(|x| x.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("{}:{idx}", path.display()));
                let entry = resp_records.entry(key).or_insert(CodexRec {
                    inp: 0,
                    cache: 0,
                    out: 0,
                    tot: 0,
                    first_ts: ts,
                    last_ts: ts,
                });
                entry.first_ts = entry.first_ts.min(ts);
                entry.last_ts = entry.last_ts.max(ts);
                if tot >= entry.tot {
                    entry.inp = inp;
                    entry.cache = cache;
                    entry.out = out;
                    entry.tot = tot;
                }
            } else {
                fallback_records.push(CodexRec {
                    inp,
                    cache,
                    out,
                    tot,
                    first_ts: ts,
                    last_ts: ts,
                });
            }
        }

        if !resp_records.is_empty() {
            all_recs.extend(resp_records.into_values());
        } else {
            all_recs.extend(fallback_records);
        }
    }

    let mut samples = Vec::with_capacity(all_recs.len());
    for rec in all_recs {
        usage.input_tokens += rec.inp;
        usage.cache_tokens += rec.cache;
        usage.output_tokens += rec.out;
        usage.total_tokens += rec.tot;
        usage.turns += 1;
        samples.push(TurnSample {
            ts_ms: rec.last_ts,
            total_tokens: rec.tot,
            output_tokens: rec.out,
            span_ms: rec.last_ts.saturating_sub(rec.first_ts),
        });
    }
    (usage, samples)
}

const GROK_USAGE_MAX_BYTES: u64 = 4 * 1024 * 1024;
const GROK_USAGE_MAX_DIR_ENTRIES_PER_SCAN: usize = 4096;
const GROK_USAGE_MAX_FILES_PER_SCAN: usize = 64;
const GROK_USAGE_MAX_TOTAL_BYTES_PER_SCAN: u64 = 16 * 1024 * 1024;
const GROK_USAGE_MAX_DEDUP_KEYS: usize = 8192;
const GROK_USAGE_MAX_SAMPLES: usize = 512;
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
    #[serde(default)]
    input_tokens: u64,
    #[serde(default)]
    cached_read_tokens: u64,
    #[serde(default)]
    output_tokens: u64,
}

fn scan_grok_with_samples(home: &Path, since_ms: u64) -> (ToolTokenUsage, Vec<TurnSample>) {
    let budget = ScanBudget::new(
        GROK_USAGE_MAX_DIR_ENTRIES_PER_SCAN, GROK_USAGE_MAX_FILES_PER_SCAN, GROK_USAGE_MAX_TOTAL_BYTES_PER_SCAN,
    );
    scan_grok_with_budget(home, since_ms, budget, GROK_USAGE_MAX_DEDUP_KEYS, GROK_USAGE_MAX_SAMPLES)
}

fn scan_grok_with_budget(
    home: &Path,
    since_ms: u64,
    mut budget: ScanBudget,
    max_keys: usize,
    max_samples: usize,
) -> (ToolTokenUsage, Vec<TurnSample>) {
    let mut usage = ToolTokenUsage {
        id: "grok".into(),
        name: "Grok CLI".into(),
        ..Default::default()
    };
    if max_keys == 0 {
        return (usage, Vec::new());
    }
    let eligible = |modified: std::time::SystemTime, len| {
        len <= GROK_USAGE_MAX_BYTES
            && modified.duration_since(UNIX_EPOCH).is_ok_and(|age| age.as_millis() >= u128::from(since_ms))
    };
    let mut seen = HashMap::<Box<str>, HashSet<u64>>::new();
    let mut samples = BinaryHeap::new();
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
            let Some(ts_ms) = parse_iso8601_ms(&turn.ended_at).filter(|ts| *ts >= since_ms) else {
                continue;
            };
            let cache = turn.cached_read_tokens;
            let inp = turn.input_tokens.saturating_sub(cache);
            let out = turn.output_tokens;
            let total = inp.saturating_add(cache).saturating_add(out);
            if total == 0 || !turns_seen.insert(turn.turn_number) {
                continue;
            }
            usage.input_tokens = usage.input_tokens.saturating_add(inp);
            usage.cache_tokens = usage.cache_tokens.saturating_add(cache);
            usage.output_tokens = usage.output_tokens.saturating_add(out);
            usage.total_tokens = usage.total_tokens.saturating_add(total);
            usage.turns += 1;
            let sample = (ts_ms, total, out);
            if samples.len() < max_samples {
                samples.push(Reverse(sample));
            } else if let Some(mut oldest) = samples.peek_mut() {
                if sample > oldest.0 {
                    *oldest = Reverse(sample);
                }
            }
            // Each counted turn owns exactly one dedup key across all files.
            if usage.turns == max_keys as u64 {
                break 'files;
            }
        }
    }
    let samples = samples.into_iter().map(|Reverse((ts_ms, total_tokens, output_tokens))| {
        TurnSample { ts_ms, total_tokens, output_tokens, span_ms: 0 }
    }).collect();
    (usage, samples)
}

pub fn scan_daily_tokens_in(home: &Path, since_ms: u64) -> DailyTokenReport {
    let (orca_usage, _, orca_conv_ids) = scan_orca_with_samples(home, since_ms);
    let agy_usage = scan_antigravity_with_samples(home, since_ms, Some(&orca_conv_ids)).0;
    let mut tools = vec![
        agy_usage,
        orca_usage,
        scan_claude_with_samples(home, since_ms).0,
        scan_codex_with_samples(home, since_ms).0,
        scan_grok_with_samples(home, since_ms).0,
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

/// 仅针对指定工具按需扫描近 10 分钟内更新的本地数据，避免无关目录磁盘 I/O。
pub fn scan_tool_live_throughput_at(home: &Path, tool_id: &str, now_ms: u64) -> Option<LiveTokenRate> {
    let since_ms = now_ms.saturating_sub(LIVE_LOOKBACK_MS);
    let samples = match tool_id {
        "antigravity" => {
            let orca_ids = collect_orca_managed_conv_ids(home);
            scan_antigravity_with_samples(home, since_ms, Some(&orca_ids)).1
        }
        "orca" => scan_orca_with_samples(home, since_ms).1,
        "claude" => scan_claude_with_samples(home, since_ms).1,
        "codex" => scan_codex_with_samples(home, since_ms).1,
        "grok" => scan_grok_with_samples(home, since_ms).1,
        _ => return None,
    };
    compute_live_rate(&samples, now_ms)
}

#[cfg(test)]
pub fn scan_live_throughput_at(home: &Path, now_ms: u64) -> HashMap<String, LiveTokenRate> {
    let mut out = HashMap::new();
    for id in ["antigravity", "orca", "claude", "codex", "grok"] {
        if let Some(rate) = scan_tool_live_throughput_at(home, id, now_ms) {
            out.insert(id.to_string(), rate);
        }
    }
    out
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
        let rate = scan_tool_live_throughput_at(&home, "grok", now).unwrap();
        assert!(rate.supported);
        assert_eq!((rate.recent_turns, rate.recent_output), (2, 800));
        assert_eq!(rate.output_tps, 40.0);
        assert!(scan_tool_live_throughput_at(&home, "grok", now + 4 * 60_000).is_none());
        assert!(scan_tool_live_throughput_at(&home, "cursor", now).is_none());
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

        let scan = |entries, files, bytes, keys, samples| {
            scan_grok_with_budget(&home, since, ScanBudget::new(entries, files, bytes), keys, samples)
        };
        let (usage, samples) = scan(16, 4, 4096, 10, 10);
        assert_eq!((usage.turns, usage.output_tokens, samples.len()), (5, 31, 5));
        assert!(scan(1, 4, 4096, 10, 10).1.is_empty());
        let (usage, _) = scan(16, 1, 4096, 10, 10);
        assert_eq!((usage.turns, usage.output_tokens), (3, 7)); // newest file only
        let (usage, _) = scan(16, 4, newest.len() as u64, 10, 10);
        assert_eq!((usage.turns, usage.output_tokens), (3, 7)); // same limit via total bytes
        let (usage, samples) = scan(16, 4, 4096, 4, 1);
        assert_eq!((usage.turns, usage.output_tokens), (4, 15)); // distinct turns across all files
        assert_eq!(samples.len(), 1);
        assert_eq!((samples[0].ts_ms, samples[0].output_tokens), (since + 8000, 8));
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
        assert!(scan_tool_live_throughput_at(&home, "grok", now).is_none());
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
        let tmp = std::env::temp_dir().join(format!(
            "vibepaw_token_test_{}",
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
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
        let _ = std::fs::remove_dir_all(&tmp);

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
    fn computes_live_burst_throughput_and_deduplicates_codex_events() {
        let tmp = std::env::temp_dir().join(format!(
            "vibepaw_live_rate_test_{}",
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let now_ms = parse_iso8601_ms("2026-11-28T03:01:00Z").unwrap();

        // 1. Antigravity CLI path: earlier turn (>3m gap, excluded from burst) + 2 recent turns 10s apart
        let ag_log = tmp.join(".gemini/antigravity-cli/brain/conv-live/.system_generated/logs/transcript.jsonl");
        std::fs::create_dir_all(ag_log.parent().unwrap()).unwrap();
        std::fs::write(
            &ag_log,
            concat!(
                "{\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-11-28T02:55:00Z\",\"input_tokens\":1000,\"cache_read_tokens\":0,\"output_tokens\":900}\n",
                "{\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-11-28T03:00:40Z\",\"input_tokens\":10000,\"cache_read_tokens\":20000,\"output_tokens\":500}\n",
                "{\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-11-28T03:00:50Z\",\"input_tokens\":10000,\"cache_read_tokens\":20000,\"output_tokens\":500}\n"
            ),
        )
        .unwrap();

        // 2. Claude streaming chunks spanning 4s for 200 output tokens -> 50.0 tok/s
        let cc_log = tmp.join(".claude/projects/demo/live.jsonl");
        std::fs::create_dir_all(cc_log.parent().unwrap()).unwrap();
        std::fs::write(
            &cc_log,
            concat!(
                "{\"type\":\"assistant\",\"requestId\":\"req-live\",\"timestamp\":\"2026-11-28T03:00:50Z\",\"message\":{\"usage\":{\"input_tokens\":1000,\"cache_read_input_tokens\":5000,\"output_tokens\":40}}}\n",
                "{\"type\":\"assistant\",\"requestId\":\"req-live\",\"timestamp\":\"2026-11-28T03:00:54Z\",\"message\":{\"usage\":{\"input_tokens\":1000,\"cache_read_input_tokens\":5000,\"output_tokens\":200}}}\n"
            ),
        )
        .unwrap();

        // 3. Codex file containing paired token_usage_record + event_msg/token_count (must NOT double count!)
        let cx_log = tmp.join(".codex/sessions/2026/11/28/live.jsonl");
        std::fs::create_dir_all(cx_log.parent().unwrap()).unwrap();
        std::fs::write(
            &cx_log,
            concat!(
                "{\"type\":\"token_usage_record\",\"timestamp\":\"2026-11-28T03:00:40Z\",\"payload\":{\"response_id\":\"r1\",\"usage\":{\"input_tokens\":20000,\"cached_input_tokens\":15000,\"output_tokens\":300,\"total_tokens\":20300}}}\n",
                "{\"type\":\"event_msg\",\"timestamp\":\"2026-11-28T03:00:40.200Z\",\"payload\":{\"type\":\"token_count\",\"info\":{\"last_token_usage\":{\"input_tokens\":20000,\"cached_input_tokens\":15000,\"output_tokens\":300,\"total_tokens\":20300}}}}\n",
                "{\"type\":\"token_usage_record\",\"timestamp\":\"2026-11-28T03:00:50Z\",\"payload\":{\"response_id\":\"r2\",\"usage\":{\"input_tokens\":20000,\"cached_input_tokens\":15000,\"output_tokens\":300,\"total_tokens\":20300}}}\n",
                "{\"type\":\"event_msg\",\"timestamp\":\"2026-11-28T03:00:50.150Z\",\"payload\":{\"type\":\"token_count\",\"info\":{\"last_token_usage\":{\"input_tokens\":20000,\"cached_input_tokens\":15000,\"output_tokens\":300,\"total_tokens\":20300}}}}\n"
            ),
        )
        .unwrap();

        let rates = scan_live_throughput_at(&tmp, now_ms);
        let stale_rates = scan_live_throughput_at(&tmp, now_ms + 4 * 60_000);
        let daily = scan_daily_tokens_in(&tmp, parse_iso8601_ms("2026-11-28T00:00:00Z").unwrap());
        let _ = std::fs::remove_dir_all(&tmp);

        // 超过 3 分钟无新输出后，旧突发速率不应泄漏到下一轮新对话
        assert!(stale_rates.is_empty());

        // Antigravity: only the 2 recent burst turns (10s gap -> active_ms = 10s avg + 10s = 20s, out = 1000 -> 50.0 tok/s)
        let ag = rates.get("antigravity").expect("antigravity live rate");
        assert_eq!(ag.recent_turns, 2);
        assert_eq!(ag.recent_output, 1000);
        assert!((ag.output_tps - 50.0).abs() < 0.2, "got {}", ag.output_tps);

        // Claude: 200 out / 4s = 50.0 tok/s
        let cc = rates.get("claude").expect("claude live rate");
        assert_eq!(cc.recent_turns, 1);
        assert!((cc.output_tps - 50.0).abs() < 0.2, "got {}", cc.output_tps);

        // Codex: deduped to 2 turns (not 4!), out = 600 / 20s = 30.0 tok/s
        let cx = rates.get("codex").expect("codex live rate");
        assert_eq!(cx.recent_turns, 2);
        assert_eq!(cx.recent_output, 600);
        assert!((cx.output_tps - 30.0).abs() < 0.2, "got {}", cx.output_tps);
        let cx_daily = daily.tools.iter().find(|t| t.id == "codex").unwrap();
        assert_eq!(cx_daily.turns, 2);
        assert_eq!(cx_daily.total_tokens, 40_600);
    }

    #[test]
    fn scans_orca_agy_sessions_and_deduplicates_against_antigravity() {
        let tmp = std::env::temp_dir().join(format!(
            "vibepaw_orca_token_test_{}",
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let since_ms = parse_iso8601_ms("2026-12-08T00:00:00Z").unwrap();
        let now_ms = parse_iso8601_ms("2026-12-08T03:01:00Z").unwrap();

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
        let rates = scan_live_throughput_at(&tmp, now_ms);
        let _ = std::fs::remove_dir_all(&tmp);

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

        let orca_rate = rates.get("orca").expect("orca live throughput");
        assert!(orca_rate.supported);
        assert!(orca_rate.output_tps > 0.0);
        assert_eq!(orca_rate.recent_output, 500);
        assert_eq!(orca_rate.recent_turns, 3);

        let agy_rate = rates.get("antigravity").expect("antigravity live throughput");
        assert_eq!(agy_rate.recent_turns, 1);
        assert_eq!(agy_rate.recent_output, 100);
    }
}
