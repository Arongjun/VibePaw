// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 本地轻量今日 AI Token 消耗统计模块：
//! 按当日零点 (`since_ms`) 扫描 Antigravity、Claude Code、Codex 的本地会话元数据，
//! 仅读取纯数值 Token 统计，绝不上传或解析对话正文。

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader};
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
    if b.len() < 19 || b[4] != b'-' || b[7] != b'-' || (b[10] != b'T' && b[10] != b' ') {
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
            } else if rest.len() >= 4 {
                (rest[..2].parse::<i64>().ok()?, rest[2..4].parse::<i64>().ok()?)
            } else if rest.len() >= 2 {
                (rest[..2].parse::<i64>().ok()?, 0)
            } else {
                (0, 0)
            };
            tz_offset_sec = sign * (hh * 3600 + mm * 60);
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

fn scan_antigravity(home: &Path, since_ms: u64) -> ToolTokenUsage {
    let mut usage = ToolTokenUsage {
        id: "antigravity".into(),
        name: "Antigravity".into(),
        ..Default::default()
    };
    let brain_dir = home.join(".gemini").join("antigravity").join("brain");
    let Ok(entries) = std::fs::read_dir(brain_dir) else {
        return usage;
    };

    for entry in entries.flatten() {
        let log_path = entry.path().join(".system_generated").join("logs").join("transcript.jsonl");
        if !log_path.is_file() || file_modified_ms(&log_path) < since_ms {
            continue;
        }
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
        }
    }
    usage
}

fn scan_claude(home: &Path, since_ms: u64) -> ToolTokenUsage {
    let mut usage = ToolTokenUsage {
        id: "claude".into(),
        name: "Claude Code".into(),
        ..Default::default()
    };
    let projects_dir = home.join(".claude").join("projects");
    let mut files = Vec::new();
    collect_jsonl_files(&projects_dir, 4, since_ms, &mut files);

    // Claude 会按流式 chunk 追加多条同 requestId / message.id 记录，按峰值去重避免重复累加
    let mut seen: HashMap<String, (u64, u64, u64, u64)> = HashMap::new();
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
            let dedup_key = v
                .get("requestId")
                .and_then(|x| x.as_str())
                .or_else(|| v.get("message").and_then(|m| m.get("id")).and_then(|x| x.as_str()))
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("{}:{idx}", path.display()));
            let entry = seen.entry(dedup_key).or_insert((0, 0, 0, 0));
            if tot >= entry.3 {
                *entry = (inp, cache, out, tot);
            }
        }
    }

    for (inp, cache, out, tot) in seen.into_values() {
        usage.input_tokens += inp;
        usage.cache_tokens += cache;
        usage.output_tokens += out;
        usage.total_tokens += tot;
        usage.turns += 1;
    }
    usage
}

fn scan_codex(home: &Path, since_ms: u64) -> ToolTokenUsage {
    let mut usage = ToolTokenUsage {
        id: "codex".into(),
        name: "Codex".into(),
        ..Default::default()
    };
    let sessions_dir = home.join(".codex").join("sessions");
    let mut files = Vec::new();
    collect_jsonl_files(&sessions_dir, 5, since_ms, &mut files);

    let mut seen_resp: HashMap<String, (u64, u64, u64, u64)> = HashMap::new();
    for path in files {
        let Ok(file) = File::open(&path) else {
            continue;
        };
        let reader = BufReader::new(file);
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
            let raw_in = json_u64(u.get("input_tokens"));
            let cache = json_u64(u.get("cached_input_tokens"));
            let inp = raw_in.saturating_sub(cache);
            let out = json_u64(u.get("output_tokens"));
            let tot = json_u64(u.get("total_tokens")).max(raw_in.saturating_add(out));
            if tot == 0 {
                continue;
            }
            let key = payload
                .get("response_id")
                .and_then(|x| x.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("{}:{idx}", path.display()));
            let entry = seen_resp.entry(key).or_insert((0, 0, 0, 0));
            if tot >= entry.3 {
                *entry = (inp, cache, out, tot);
            }
        }
    }

    for (inp, cache, out, tot) in seen_resp.into_values() {
        usage.input_tokens += inp;
        usage.cache_tokens += cache;
        usage.output_tokens += out;
        usage.total_tokens += tot;
        usage.turns += 1;
    }
    usage
}

pub fn scan_daily_tokens_in(home: &Path, since_ms: u64) -> DailyTokenReport {
    let mut tools = vec![
        scan_antigravity(home, since_ms),
        scan_claude(home, since_ms),
        scan_codex(home, since_ms),
    ];
    tools.retain(|t| t.total_tokens > 0 || t.turns > 0);
    tools.sort_by(|a, b| b.total_tokens.cmp(&a.total_tokens));

    let mut report = DailyTokenReport::default();
    for t in &tools {
        report.total_tokens += t.total_tokens;
        report.input_tokens += t.input_tokens;
        report.cache_tokens += t.cache_tokens;
        report.output_tokens += t.output_tokens;
        report.total_turns += t.turns;
    }
    report.tools = tools;
    report
}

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
}
