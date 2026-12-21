// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 本地轻量今日 AI Token 消耗统计模块：
//! 按当日零点 (`since_ms`) 扫描 Antigravity、Orca、Claude Code、Codex、Grok CLI 的本地会话元数据，
//! 仅读取纯数值 Token 统计，绝不上传或解析对话正文。

use crate::ai_monitor::{grok_session_files, ScanBudget};
use crate::safe_fs::ReadDirHandle;
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};
use std::borrow::Cow;
use std::collections::{HashMap, HashSet, VecDeque};
use std::ffi::OsStr;
use std::fs::{File, Metadata};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ModelPricing {
    pub input_per_m: f64,
    pub cache_read_per_m: f64,
    pub cache_write_per_m: f64,
    pub output_per_m: f64,
    pub label: &'static str,
    pub matched: bool,
}

/// 按模型名称匹配官方 API 公开参考单价（USD / 1M tokens）。
/// 优先匹配具体版本号与子档位（Opus / Sonnet / Haiku、GPT-5.4 / Mini / Nano、Gemini Pro / Flash 等），
/// 未命中精确机型时回落至通用参考均价并标记 `matched = false`。
pub fn lookup_model_pricing(model: &str) -> ModelPricing {
    let raw = model.trim().to_ascii_lowercase();
    let m = raw.replace('_', "-");
    let exact = |input_per_m, cache_read_per_m, cache_write_per_m, output_per_m, label| ModelPricing {
        input_per_m,
        cache_read_per_m,
        cache_write_per_m,
        output_per_m,
        label,
        matched: true,
    };

    if m.starts_with("ollama/") || m.starts_with("local/") {
        return exact(0.0, 0.0, 0.0, 0.0, "本地免费推理");
    }

    // 1. Anthropic Claude 系列
    if m.contains("opus") {
        if m.contains("5.5") || m.contains("5-5") || m.contains("opus-5") {
            return exact(5.0, 0.5, 6.25, 25.0, "Claude Opus 5.5");
        }
        if m.contains("4.6") || m.contains("4-6") || m.contains("4.5") || m.contains("4-5") {
            return exact(5.0, 0.5, 6.25, 25.0, "Claude Opus 4.5/4.6");
        }
        return exact(15.0, 1.5, 18.75, 75.0, "Claude Opus");
    }
    if m.contains("sonnet") {
        if m.contains("5.5") || m.contains("5-5") || m.contains("sonnet-5") {
            return exact(3.0, 0.3, 3.75, 15.0, "Claude Sonnet 5.5");
        }
        return exact(3.0, 0.3, 3.75, 15.0, "Claude Sonnet");
    }
    if m.contains("haiku") {
        if m.contains("4.5") || m.contains("4-5") || m.contains("haiku-4") {
            return exact(1.0, 0.1, 1.25, 5.0, "Claude Haiku 4.5");
        }
        return exact(0.8, 0.08, 1.0, 4.0, "Claude Haiku");
    }
    if m.contains("claude") {
        return exact(3.0, 0.3, 3.75, 15.0, "Claude 标准");
    }

    // 2. OpenAI GPT / Codex / o 系列
    if m.contains("gpt-6") || m.contains("terra") {
        if m.contains("mini") || m.contains("nano") {
            return exact(0.3, 0.03, 0.3, 2.4, "GPT-6 Mini");
        }
        return exact(2.5, 0.25, 2.5, 15.0, "GPT-6 / Terra");
    }
    if m.contains("gpt-5") || m.contains("codex") {
        if m.contains("nano") {
            return exact(0.05, 0.005, 0.05, 0.4, "GPT-5 Nano");
        }
        if m.contains("mini") {
            return exact(0.25, 0.025, 0.25, 2.0, "GPT-5 Mini");
        }
        if m.contains("5.4") || m.contains("5-4") {
            return exact(2.5, 0.25, 2.5, 15.0, "GPT-5.4");
        }
        if m.contains("5.3") || m.contains("5-3") || m.contains("5.2") || m.contains("5-2") {
            return exact(1.75, 0.175, 1.75, 14.0, "GPT-5.2/5.3");
        }
        return exact(1.25, 0.125, 1.25, 10.0, "GPT-5 / Codex");
    }
    if m.contains("o3-pro") {
        return exact(20.0, 5.0, 20.0, 80.0, "OpenAI o3-pro");
    }
    if m.contains("o4-mini") || m.contains("o3-mini") {
        return exact(1.1, 0.275, 1.1, 4.4, "OpenAI o3/o4-mini");
    }
    if m == "o3" || m.starts_with("o3-") {
        return exact(2.0, 0.5, 2.0, 8.0, "OpenAI o3");
    }
    if m.contains("o1-mini") {
        return exact(1.1, 0.55, 1.1, 4.4, "OpenAI o1-mini");
    }
    if m == "o1" || m.starts_with("o1-") {
        return exact(15.0, 7.5, 15.0, 60.0, "OpenAI o1");
    }
    if m.contains("gpt-4.1") || m.contains("gpt-4-1") {
        if m.contains("nano") {
            return exact(0.1, 0.025, 0.1, 0.4, "GPT-4.1 Nano");
        }
        if m.contains("mini") {
            return exact(0.4, 0.1, 0.4, 1.6, "GPT-4.1 Mini");
        }
        return exact(2.0, 0.5, 2.0, 8.0, "GPT-4.1");
    }
    if m.contains("gpt-4o-mini") {
        return exact(0.15, 0.075, 0.15, 0.6, "GPT-4o Mini");
    }
    if m.contains("gpt-4o") {
        return exact(2.5, 1.25, 2.5, 10.0, "GPT-4o");
    }

    // 3. Google Gemini 与 Antigravity 内部代号
    if m.contains("flash-lite") || m.contains("hydrogen") {
        return exact(0.1, 0.025, 0.1, 0.4, "Gemini Flash-Lite");
    }
    if m.contains("gemini-2.5-pro") || m.contains("gemini-2-5-pro") {
        return exact(1.25, 0.3125, 1.25, 10.0, "Gemini 2.5 Pro");
    }
    if m.contains("neon") || m.contains("orchestrator") || (m.contains("gemini") && m.contains("pro")) {
        return exact(2.0, 0.2, 2.0, 12.0, "Gemini Pro");
    }
    if m.contains("carbon") || m.contains("helium") || (m.contains("gemini") && m.contains("flash")) {
        return exact(0.3, 0.075, 0.3, 2.5, "Gemini Flash");
    }
    if m.contains("gemini") || m == "antigravity" || m == "orca" {
        return exact(1.25, 0.125, 1.25, 10.0, "Gemini 标准");
    }

    // 4. xAI Grok
    if m.contains("grok") {
        if m.contains("mini") || m.contains("fast") {
            return exact(0.3, 0.075, 0.3, 0.5, "Grok Fast/Mini");
        }
        return exact(3.0, 0.75, 3.0, 15.0, "Grok");
    }

    // 5. DeepSeek / Qwen / Kimi / GLM / MiniMax
    if m.contains("deepseek") {
        if m.contains("r1") || m.contains("reasoner") {
            return exact(0.55, 0.14, 0.55, 2.19, "DeepSeek R1");
        }
        return exact(0.27, 0.07, 0.27, 1.1, "DeepSeek V3");
    }
    if m.contains("qwen") {
        if m.contains("coder") || m.contains("max") || m.contains("plus") {
            return exact(0.8, 0.16, 0.8, 3.2, "Qwen Coder/Max");
        }
        return exact(0.3, 0.06, 0.3, 1.2, "Qwen");
    }
    if m.contains("kimi") || m.contains("moonshot") {
        return exact(0.6, 0.15, 0.6, 2.5, "Kimi K2");
    }
    if m.contains("glm") {
        return exact(0.6, 0.11, 0.6, 2.2, "GLM");
    }
    if m.contains("minimax") {
        return exact(0.3, 0.06, 0.3, 1.2, "MiniMax");
    }

    ModelPricing {
        input_per_m: 2.0,
        cache_read_per_m: 0.2,
        cache_write_per_m: 2.0,
        output_per_m: 8.0,
        label: "参考均价",
        matched: false,
    }
}

fn round_usd(v: f64) -> f64 {
    if v.is_finite() && v > 0.0 {
        (v * 10_000.0).round() / 10_000.0
    } else {
        0.0
    }
}

pub fn compute_cost_usd(
    input: u64,
    cache_read: u64,
    cache_write: u64,
    output: u64,
    pricing: &ModelPricing,
) -> (f64, f64) {
    let cost = (input as f64 * pricing.input_per_m
        + cache_read as f64 * pricing.cache_read_per_m
        + cache_write as f64 * pricing.cache_write_per_m
        + output as f64 * pricing.output_per_m)
        / 1_000_000.0;
    let saved = (cache_read as f64 * (pricing.input_per_m - pricing.cache_read_per_m).max(0.0))
        / 1_000_000.0;
    (round_usd(cost), round_usd(saved))
}

#[derive(Default)]
struct SpeedAccum {
    output_sum: u64,
    elapsed_ms_sum: u64,
    peak_tps: f64,
    samples: u64,
}

impl SpeedAccum {
    fn observe(&mut self, output: u64, elapsed_ms: Option<u64>) {
        let Some(ms) = elapsed_ms.filter(|ms| *ms >= 200 && *ms <= 600_000) else {
            return;
        };
        if output == 0 {
            return;
        }
        let tps = output as f64 * 1000.0 / ms as f64;
        if !tps.is_finite() || tps <= 0.0 || tps >= 2_500.0 {
            return;
        }
        self.output_sum = self.output_sum.saturating_add(output);
        self.elapsed_ms_sum = self.elapsed_ms_sum.saturating_add(ms);
        if tps > self.peak_tps {
            self.peak_tps = tps;
        }
        self.samples += 1;
    }

    fn finish(&self) -> (Option<f64>, Option<f64>, u64) {
        if self.samples == 0 || self.elapsed_ms_sum == 0 {
            return (None, None, 0);
        }
        let avg = self.output_sum as f64 * 1000.0 / self.elapsed_ms_sum as f64;
        let avg_opt = (avg.is_finite() && avg > 0.0 && avg < 2_500.0)
            .then(|| (avg * 10.0).round() / 10.0);
        let peak_opt = (self.peak_tps.is_finite() && self.peak_tps > 0.0)
            .then(|| (self.peak_tps * 10.0).round() / 10.0);
        (avg_opt, peak_opt, self.samples)
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct ToolTokenUsage {
    pub id: String,
    pub name: String,
    pub input_tokens: u64,
    pub cache_tokens: u64,
    pub output_tokens: u64,
    pub total_tokens: u64,
    pub turns: u64,
    pub est_cost_usd: f64,
    pub cache_saved_usd: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avg_tps: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub peak_tps: Option<f64>,
    pub speed_samples: u64,
}

impl ToolTokenUsage {
    fn record(&mut self, input: u64, cache: u64, output: u64, total: u64) {
        self.input_tokens = self.input_tokens.saturating_add(input);
        self.cache_tokens = self.cache_tokens.saturating_add(cache);
        self.output_tokens = self.output_tokens.saturating_add(output);
        self.total_tokens = self.total_tokens.saturating_add(total);
        self.turns += 1;
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct ModelTokenUsage {
    pub model: String,
    pub tool_id: String,
    pub tool_name: String,
    pub input_tokens: u64,
    pub cache_tokens: u64,
    pub output_tokens: u64,
    pub total_tokens: u64,
    pub turns: u64,
    pub est_cost_usd: f64,
    pub cache_saved_usd: f64,
    pub price_input_per_m: f64,
    pub price_cache_per_m: f64,
    pub price_output_per_m: f64,
    pub price_matched: bool,
    pub price_label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avg_tps: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub peak_tps: Option<f64>,
    pub speed_samples: u64,
}

impl ModelTokenUsage {
    fn record(&mut self, input: u64, cache: u64, output: u64, total: u64) {
        self.input_tokens = self.input_tokens.saturating_add(input);
        self.cache_tokens = self.cache_tokens.saturating_add(cache);
        self.output_tokens = self.output_tokens.saturating_add(output);
        self.total_tokens = self.total_tokens.saturating_add(total);
        self.turns += 1;
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct DailyTokenBucket {
    pub date: String,
    pub input_tokens: u64,
    pub cache_tokens: u64,
    pub output_tokens: u64,
    pub total_tokens: u64,
    pub turns: u64,
    pub top_tool: String,
    pub est_cost_usd: f64,
    pub cache_saved_usd: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avg_tps: Option<f64>,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct RecentTurnRecord {
    pub timestamp_ms: u64,
    pub tool_id: String,
    pub tool_name: String,
    pub model: String,
    pub input_tokens: u64,
    pub cache_tokens: u64,
    pub output_tokens: u64,
    pub total_tokens: u64,
    pub est_cost_usd: f64,
    pub price_matched: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub elapsed_secs: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tps: Option<f64>,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct TokenAnalyticsReport {
    pub days: u32,
    pub today: DailyTokenReport,
    pub summary: DailyTokenReport,
    pub daily: Vec<DailyTokenBucket>,
    pub recent_turns: Vec<RecentTurnRecord>,
    pub active_days: u32,
    pub truncated: bool,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_turn_input_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_turn_cache_tokens: Option<u64>,
    pub last_turn_elapsed_secs: Option<f64>,
    pub measured_at: Option<u64>,
}

#[derive(Clone, Copy)]
pub(crate) struct TurnMeasurement {
    pub(crate) at: u64,
    pub(crate) tokens: u64,
    pub(crate) elapsed_ms: Option<u64>,
    pub(crate) tps_override: Option<f64>,
    pub(crate) input_tokens: Option<u64>,
    pub(crate) cache_tokens: Option<u64>,
}

impl TurnMeasurement {
    pub(crate) fn simple(at: u64, tokens: u64, elapsed_ms: Option<u64>) -> Self {
        Self {
            at,
            tokens,
            elapsed_ms,
            tps_override: None,
            input_tokens: None,
            cache_tokens: None,
        }
    }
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
            self.last_turn_tps = last
                .tps_override
                .filter(|tps| tps.is_finite() && *tps > 0.0 && *tps < 2_500.0)
                .map(|tps| (tps * 10.0).round() / 10.0)
                .or_else(|| {
                    self.last_turn_elapsed_secs
                        .map(|secs| last.tokens as f64 / secs)
                        .filter(|tps| tps.is_finite() && *tps >= 0.0)
                });
            self.last_turn_tokens = Some(last.tokens);
            self.last_turn_input_tokens = last.input_tokens;
            self.last_turn_cache_tokens = last.cache_tokens;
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
    pub est_cost_usd: f64,
    pub cache_saved_usd: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avg_tps: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub peak_tps: Option<f64>,
    pub speed_samples: u64,
    pub tools: Vec<ToolTokenUsage>,
    #[serde(default)]
    pub models: Vec<ModelTokenUsage>,
    pub truncated: bool,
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

/// Howard Hinnant 逆算法：自 1970-01-01 起的天数 -> 公历 (year, month, day)。
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64; // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365; // [0, 399]
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32; // [1, 31]
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32; // [1, 12]
    (y + i64::from(m <= 2), m, d)
}

fn local_day_index(ts_ms: u64, tz_offset_min: i32) -> i64 {
    // JS getTimezoneOffset() 返回 UTC - local（东八区为 -480），所以 local = utc - tz_offset_min * 60_000
    let offset_ms = i64::from(tz_offset_min.clamp(-840, 840)) * 60_000;
    let local_ms = (ts_ms as i64).saturating_sub(offset_ms);
    local_ms.div_euclid(86_400_000)
}

fn format_day_index(day_idx: i64) -> String {
    let (y, m, d) = civil_from_days(day_idx);
    format!("{y:04}-{m:02}-{d:02}")
}

fn normalize_model_name(raw: Option<&str>, fallback: &str) -> String {
    let clean = raw
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 96);
    match clean {
        Some(s) => s.to_owned(),
        None => fallback.to_owned(),
    }
}

fn has_nonempty_tool_calls(raw: Option<&RawValue>) -> bool {
    let Some(raw) = raw else { return false };
    let s = raw.get().trim();
    if !s.starts_with('[') || !s.ends_with(']') {
        return false;
    }
    !s[1..s.len() - 1].trim().is_empty()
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

#[derive(Clone, Copy, PartialEq, Eq)]
enum FileId {
    #[cfg(any(unix, windows))]
    Native(u64, u128),
    #[cfg(not(unix))]
    Created(Option<SystemTime>),
}

impl FileId {
    fn verified(self) -> Option<Self> {
        match self {
            #[cfg(any(unix, windows))]
            Self::Native(..) => Some(self),
            #[cfg(not(unix))]
            Self::Created(_) => None,
        }
    }
}

#[cfg(unix)]
fn file_id(_file: &File, metadata: &Metadata) -> FileId {
    use std::os::unix::fs::MetadataExt;
    FileId::Native(metadata.dev(), metadata.ino().into())
}

#[cfg(windows)]
fn file_id(file: &File, metadata: &Metadata) -> FileId {
    use std::os::windows::io::AsRawHandle;
    #[repr(C)]
    struct FileInfo {
        volume: u64,
        id: [u8; 16],
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandleEx(
            handle: std::os::windows::io::RawHandle, class: i32, info: *mut std::ffi::c_void, size: u32,
        ) -> i32;
    }
    const FILE_ID_INFO_CLASS: i32 = 18;
    let mut info = std::mem::MaybeUninit::<FileInfo>::uninit();
    // FILE_ID_INFO supplies the full ID even on filesystems with 128-bit IDs.
    if unsafe {
        GetFileInformationByHandleEx(
            file.as_raw_handle(), FILE_ID_INFO_CLASS, info.as_mut_ptr().cast(),
            std::mem::size_of::<FileInfo>() as u32,
        )
    } != 0 {
        let info = unsafe { info.assume_init() };
        let id = u128::from_ne_bytes(info.id);
        if id != 0 {
            return FileId::Native(info.volume, id);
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

const DAILY_MAX_SCAN_BYTES: u64 = 64 * 1024 * 1024;
const DAILY_MAX_DIR_ENTRIES: usize = 8192;
const DAILY_MAX_KEYS: usize = 8192;

struct DailyScanBudget {
    scan: ScanBudget,
    keys_left: usize,
    truncated: bool,
}

impl DailyScanBudget {
    fn new(scan: ScanBudget, keys: usize) -> Self {
        Self { scan, keys_left: keys, truncated: false }
    }

    fn take_key(&mut self) -> bool {
        if self.keys_left == 0 {
            self.truncated = true;
            return false;
        }
        self.keys_left -= 1;
        true
    }

    fn incomplete(&self) -> bool {
        self.truncated || self.scan.discovery_truncated()
    }
}

fn scan_daily_jsonl(
    file: File, len: u64, budget: &mut DailyScanBudget,
    mut project: impl FnMut(&[u8], &mut DailyScanBudget),
) {
    let limit = len.min(budget.scan.bytes_left());
    if !budget.scan.reserve_bytes(limit) {
        budget.truncated = true;
        return;
    }
    // Limit both read-ahead on the file and what a single read_until can append.
    let mut reader = BufReader::new(file.take(limit));
    let mut line = LineBuffer(Vec::with_capacity((limit as usize).min(JSONL_MAX_LINE + 1)));
    let mut remaining = limit;
    while remaining > 0 && !budget.truncated {
        let Ok(read @ 1..) = (&mut reader).take(JSONL_MAX_LINE as u64 + 1).read_until(b'\n', &mut line.0)
        else {
            budget.truncated = true;
            break;
        };
        remaining -= read as u64;
        if read > JSONL_MAX_LINE || (!line.0.ends_with(b"\n") && (remaining > 0 || limit < len)) {
            budget.truncated = true;
            break;
        }
        project(&line.0, budget);
        line.clear();
    }
    budget.truncated |= limit < len;
}

fn visit_daily_jsonl(
    dir: &ReadDirHandle, depth: usize, since_ms: u64, budget: &mut DailyScanBudget,
    project: &mut impl FnMut(File, u64, &mut DailyScanBudget),
) {
    let Ok(mut names) = dir.names() else { return };
    while !budget.truncated {
        let Some(name) = budget.scan.next_name(&mut names) else { break };
        if Path::new(&name).extension() == Some(OsStr::new("jsonl")) {
            if let Ok(file) = dir.open_file(&name) {
                if let Some(stamp) = LogStamp::read(&file).filter(|stamp| stamp.modified_ms() >= since_ms) {
                    project(file, stamp.len, budget);
                }
                continue;
            }
        }
        if depth > 1 {
            if let Ok(child) = dir.open_dir(&name) {
                visit_daily_jsonl(&child, depth - 1, since_ms, budget, project);
            }
        }
    }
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

fn orca_agy_brain_dirs(home: &Path, budget: &mut ScanBudget) -> Vec<PathBuf> {
    let mut brain_dirs = Vec::new();
    for root in orca_agy_sessions_roots(home) {
        let Ok(dir) = ReadDirHandle::open(&root) else { continue };
        let Ok(mut names) = dir.names() else { continue };
        while let Some(name) = budget.next_name(&mut names) {
            if dir.open_dir(&name).is_ok() {
                brain_dirs.push(root.join(name).join("brain"));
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
    model: Option<&'a str>,
    #[serde(borrow)]
    tool_calls: Option<&'a RawValue>,
}

#[derive(Clone)]
struct TokenRecordEvent {
    at: u64,
    tool_id: &'static str,
    tool_name: &'static str,
    model: String,
    input: u64,
    cache: u64,
    cache_write: u64,
    output: u64,
    total: u64,
    elapsed_ms: Option<u64>,
}

fn scan_brain_dirs(
    id: &'static str,
    name: &'static str,
    brain_dirs: &[PathBuf],
    since_ms: u64,
    skip_conv_ids: Option<&HashSet<String>>,
    budget: &mut DailyScanBudget,
    mut on_event: impl FnMut(TokenRecordEvent),
) -> (ToolTokenUsage, HashSet<String>) {
    let mut usage = ToolTokenUsage {
        id: id.into(),
        name: name.into(),
        ..Default::default()
    };
    let mut counted = HashSet::new();
    // 按会话 ID 去重：若同一 conv_id 同时出现在多个 brain 目录中，仅取最新/最大的 transcript.jsonl
    let mut best_logs: HashMap<String, (u64, u64, PathBuf)> = HashMap::new();

    for brain_dir in brain_dirs.iter().take_while(|_| !budget.truncated) {
        if budget.scan.discovery_truncated() {
            break;
        }
        let Ok(brain) = ReadDirHandle::open(brain_dir) else { continue };
        let Ok(mut names) = brain.names() else { continue };
        while let Some(name) = budget.scan.next_name(&mut names) {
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

    let mut logs: Vec<_> = best_logs.into_iter().collect();
    logs.sort_unstable_by(|(ka, a), (kb, b)| b.0.cmp(&a.0).then_with(|| ka.cmp(kb)));
    for (conv_id, (_, _, log_path)) in logs {
        if budget.truncated {
            break;
        }
        let Some(file) = open_transcript(&log_path) else { continue };
        let Some(stamp) = LogStamp::read(&file) else { continue };
        let file_mtime_ms = stamp.modified_ms();
        let mut any_counted = false;
        let mut pending: Option<TokenRecordEvent> = None;
        scan_daily_jsonl(file, stamp.len, budget, |line, budget| {
            let Ok(v) = serde_json::from_slice::<PlannerRecord<'_>>(line) else { return };
            let Some(ts) = parse_iso8601_ms(v.created_at) else { return };
            // 若前一条 PLANNER_RESPONSE 无显式 duration_ms，用紧随其后的步骤时间戳回填真实 LLM 生成耗时
            if let Some(mut prev) = pending.take() {
                if prev.elapsed_ms.is_none() && ts > prev.at {
                    let delta = ts.saturating_sub(prev.at);
                    if (500..=600_000).contains(&delta) {
                        prev.elapsed_ms = Some(delta);
                    }
                }
                on_event(prev);
            }
            if v.kind != "PLANNER_RESPONSE" || ts < since_ms {
                return;
            }
            let inp = v.input_tokens.unwrap_or_default();
            let cache = v.cache_read_tokens.unwrap_or_default();
            let out = v.output_tokens.unwrap_or_default();
            let tot = inp.saturating_add(cache).saturating_add(out);
            if tot > 0 && budget.take_key() {
                usage.record(inp, cache, out, tot);
                any_counted = true;
                let explicit_ms = v.duration_ms.filter(|ms| *ms > 0)
                    .or_else(|| elapsed(v.started_at.and_then(parse_iso8601_ms), ts));
                let ev = TokenRecordEvent {
                    at: ts,
                    tool_id: id,
                    tool_name: name,
                    model: normalize_model_name(v.model, name),
                    input: inp,
                    cache,
                    cache_write: 0,
                    output: out,
                    total: tot,
                    elapsed_ms: explicit_ms,
                };
                if explicit_ms.is_some() {
                    on_event(ev);
                } else {
                    pending = Some(ev);
                }
            }
        });
        if let Some(mut prev) = pending.take() {
            if prev.elapsed_ms.is_none() && file_mtime_ms > prev.at {
                let delta = file_mtime_ms.saturating_sub(prev.at);
                if (1_000..=600_000).contains(&delta) {
                    prev.elapsed_ms = Some(delta);
                }
            }
            on_event(prev);
        }
        if any_counted {
            counted.insert(conv_id);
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

fn scan_claude_usage(
    home: &Path,
    since_ms: u64,
    budget: &mut DailyScanBudget,
    mut on_event: impl FnMut(TokenRecordEvent),
) -> ToolTokenUsage {
    let mut usage = ToolTokenUsage {
        id: "claude".into(),
        name: "Claude Code".into(),
        ..Default::default()
    };
    let Ok(dir) = ReadDirHandle::open(&home.join(".claude/projects")) else { return usage };
    // Daily totals use the peak cumulative usage for each request, plus real streaming elapsed_ms.
    let mut seen: HashMap<String, (u64, u64, Option<u64>, String, ClaudeOutput)> = HashMap::new();
    visit_daily_jsonl(&dir, 4, since_ms, budget, &mut |file, len, budget| {
        let mut last_prompt_ts: Option<u64> = None;
        scan_daily_jsonl(file, len, budget, |line, budget| {
            let Ok(event) = serde_json::from_slice::<ClaudeEvent<'_>>(line) else { return };
            let Some(ts) = event.timestamp.and_then(parse_iso8601_ms) else {
                return;
            };
            if matches!(event.kind, "user" | "api-request" | "api-request-blob" | "progress") {
                last_prompt_ts = Some(ts);
                return;
            }
            if ts < since_ms || event.kind != "assistant" {
                return;
            }
            let Some(message) = event.message else { return };
            let model = normalize_model_name(message.model, "Claude");
            let Some(count) = message.usage.filter(|usage| usage.total() > 0) else { return };
            if let Some(key) = event.request_id.or(message.id).filter(|id| !id.is_empty() && id.len() <= 256) {
                if let Some(previous) = seen.get_mut(key) {
                    previous.0 = previous.0.min(ts);
                    previous.1 = previous.1.max(ts);
                    if count.total() >= previous.4.total() {
                        previous.3 = model;
                        previous.4 = count;
                    }
                } else if budget.take_key() {
                    seen.insert(key.to_owned(), (ts, ts, last_prompt_ts, model, count));
                }
            } else if budget.take_key() {
                count.record(&mut usage);
                let cache_write = count.cache_creation_input_tokens.unwrap_or_default();
                let elapsed_ms = elapsed(last_prompt_ts, ts);
                on_event(TokenRecordEvent {
                    at: ts,
                    tool_id: "claude",
                    tool_name: "Claude Code",
                    model,
                    input: count.input_tokens.unwrap_or_default(),
                    cache: count.cache(),
                    cache_write,
                    output: count.output_tokens.unwrap_or_default(),
                    total: count.total(),
                    elapsed_ms,
                });
            }
        });
    });

    for (first_ts, last_ts, prompt_ts, model, count) in seen.into_values() {
        count.record(&mut usage);
        let stream_span = last_ts.checked_sub(first_ts).filter(|ms| (300..=600_000).contains(ms));
        let elapsed_ms = stream_span.or_else(|| elapsed(prompt_ts, last_ts));
        let cache_write = count.cache_creation_input_tokens.unwrap_or_default();
        on_event(TokenRecordEvent {
            at: last_ts,
            tool_id: "claude",
            tool_name: "Claude Code",
            model,
            input: count.input_tokens.unwrap_or_default(),
            cache: count.cache(),
            cache_write,
            output: count.output_tokens.unwrap_or_default(),
            total: count.total(),
            elapsed_ms,
        });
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
    model: Option<&'a str>,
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

enum CodexLimit<'a> {
    Live,
    Daily(&'a mut DailyScanBudget),
}

impl CodexLedger {
    fn add(&mut self, update: CodexUpdate<'_>, limit: CodexLimit<'_>) -> Option<(usize, bool)> {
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
            return Some((index, false));
        }

        match limit {
            CodexLimit::Daily(budget) => {
                if !budget.take_key() {
                    return None;
                }
            }
            CodexLimit::Live if self.entries.len() == 64 => {
                if let Some(id) = self.entries.pop_front().and_then(|prev| prev.id) {
                    self.by_id.remove(&id);
                }
                self.base += 1;
            }
            CodexLimit::Live => {}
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
        Some((index, true))
    }
}

fn scan_codex_usage(
    home: &Path,
    since_ms: u64,
    budget: &mut DailyScanBudget,
    mut on_event: impl FnMut(TokenRecordEvent),
) -> ToolTokenUsage {
    let mut usage = ToolTokenUsage {
        id: "codex".into(),
        name: "Codex".into(),
        ..Default::default()
    };
    let Ok(dir) = ReadDirHandle::open(&home.join(".codex/sessions")) else { return usage };
    visit_daily_jsonl(&dir, 5, since_ms, budget, &mut |file, len, budget| {
        let mut ledger = CodexLedger::default();
        let mut session_model = "Codex".to_owned();
        let mut request_started: Option<u64> = None;
        scan_daily_jsonl(file, len, budget, |line, budget| {
            let Ok(event) = serde_json::from_slice::<CodexEvent<'_>>(line) else { return };
            if let Some(m) = event.payload.model.map(str::trim).filter(|s| !s.is_empty() && s.len() <= 96) {
                session_model = m.to_owned();
            }
            let Some(at) = parse_iso8601_ms(event.timestamp) else { return };
            if at < since_ms.saturating_sub(90_000) {
                return;
            }
            if matches!(event.payload.kind.or(Some(event.kind)), Some("task_started" | "turn_started" | "response_started" | "response_created")) {
                ledger.boundary += 1;
                request_started = Some(
                    event
                        .payload
                        .started_at_ms
                        .or_else(|| event.payload.started_at?.checked_mul(1000))
                        .filter(|start| *start <= at)
                        .unwrap_or(at),
                );
            } else if let Some(mut record) = event.usage(at) {
                if record.started_at.is_none() {
                    record.started_at = request_started;
                }
                if let Some((_, true)) = ledger.add(record, CodexLimit::Daily(budget)) {
                    request_started = None;
                }
            }
        });
        for rec in ledger.entries.into_iter().filter(|rec| rec.at >= since_ms) {
            let count = rec.counts;
            let inp = count.input_tokens.saturating_sub(count.cached_input_tokens);
            let cache = count.cached_input_tokens;
            let out = count.output_tokens.unwrap_or_default();
            let tot = count.total();
            usage.record(inp, cache, out, tot);
            on_event(TokenRecordEvent {
                at: rec.at,
                tool_id: "codex",
                tool_name: "Codex",
                model: session_model.clone(),
                input: inp,
                cache,
                cache_write: 0,
                output: out,
                total: tot,
                elapsed_ms: rec.elapsed_ms,
            });
        }
    });
    usage
}

#[derive(Default)]
struct Activity {
    phase: RateState,
    since: u64,
    seen: u64,
    ended: Option<u64>,
    last: Option<TurnMeasurement>,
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
        CliRateSnapshot { at: self.seen, ended: self.ended.is_some(), rate }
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
    message: Option<ClaudeMessage<'a>>,
}

#[derive(Deserialize)]
struct ClaudeMessage<'a> {
    id: Option<&'a str>,
    model: Option<&'a str>,
    stop_reason: Option<&'a str>,
    #[serde(borrow)]
    content: Option<&'a RawValue>,
    usage: Option<ClaudeOutput>,
}

#[derive(Deserialize)]
struct ClaudeBlock<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
}

#[derive(Deserialize)]
struct ClaudeOutput {
    input_tokens: Option<u64>,
    cache_read_input_tokens: Option<u64>,
    cache_creation_input_tokens: Option<u64>,
    output_tokens: Option<u64>,
}

impl ClaudeOutput {
    fn cache(&self) -> u64 {
        self.cache_read_input_tokens.unwrap_or_default().saturating_add(self.cache_creation_input_tokens.unwrap_or_default())
    }

    fn total(&self) -> u64 {
        self.input_tokens.unwrap_or_default().saturating_add(self.cache()).saturating_add(self.output_tokens.unwrap_or_default())
    }

    fn record(&self, usage: &mut ToolTokenUsage) {
        usage.record(self.input_tokens.unwrap_or_default(), self.cache(), self.output_tokens.unwrap_or_default(), self.total());
    }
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
        if line.is_sidechain == Some(true) || line.kind == "last-prompt" {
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
        match message.stop_reason {
            Some("end_turn" | "max_tokens" | "stop_sequence" | "refusal") => {
                self.activity.last = output.filter(|_| !self.incomplete).map(|tokens| TurnMeasurement::simple(
                    at, tokens.saturating_add(self.prior_output), elapsed(self.turn_started, at),
                ));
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
        let Some(mut usage) = event.usage(at) else { return };
        let owns_start = self.request_id.as_deref().map_or(usage.primary, |id| Some(id) == usage.id);
        if owns_start && usage.started_at.is_none() {
            usage.started_at = self.request_started;
        }
        let Some((index, new)) = self.ledger.add(usage, CodexLimit::Live) else { return };
        let response = &self.ledger.entries[index];
        if new {
            self.request_started = None;
            self.request_id = None;
        }
        // A delayed duplicate must not replace the phase of a later tool or response.
        if index + 1 == self.ledger.entries.len() && self.task_started.is_none_or(|start| response.at >= start) {
            if let Some(tokens) = response.counts.output_tokens {
                self.activity.last = Some(TurnMeasurement {
                    at: response.at,
                    tokens,
                    elapsed_ms: response.elapsed_ms,
                    tps_override: None,
                    input_tokens: Some(response.counts.input_tokens.saturating_sub(response.counts.cached_input_tokens)),
                    cache_tokens: Some(response.counts.cached_input_tokens),
                });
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
    pub(crate) rate: LiveTokenRate,
}

#[derive(Clone, Copy)]
struct PendingPlannerStep {
    at: u64,
    output_tokens: u64,
}

#[derive(Default)]
struct PlannerSummary {
    activity: Activity,
    turn_output: u64,
    turn_input: u64,
    turn_cache: u64,
    pending_step: Option<PendingPlannerStep>,
    last_step_tps: Option<f64>,
    last_step_elapsed_ms: Option<u64>,
}

impl PlannerSummary {
    fn close_pending(&mut self, end_at: u64) {
        let Some(pending) = self.pending_step.take() else { return };
        if end_at <= pending.at || pending.output_tokens == 0 {
            return;
        }
        let delta_ms = end_at.saturating_sub(pending.at);
        if !(500..=600_000).contains(&delta_ms) {
            return;
        }
        let tps = pending.output_tokens as f64 * 1000.0 / delta_ms as f64;
        if tps.is_finite() && tps > 0.0 && tps < 2_500.0 {
            self.last_step_tps = Some(tps);
            self.last_step_elapsed_ms = Some(delta_ms);
            if let Some(ref mut last) = self.activity.last {
                last.elapsed_ms = Some(delta_ms);
                last.tps_override = Some(tps);
            }
        }
    }

    fn project(&mut self, bytes: &[u8], now: u64) {
        let Ok(line) = serde_json::from_slice::<PlannerRecord<'_>>(bytes) else { return };
        let Some(at) = log_time(line.created_at, now) else { return };
        // Antigravity 排队发送的 USER_INPUT 可能带有早于上一轮完成的 created_at，不能丢弃新轮次重置
        if line.kind == "USER_INPUT" {
            let eff_at = at.max(self.activity.seen);
            self.close_pending(eff_at);
            self.turn_output = 0;
            self.turn_input = 0;
            self.turn_cache = 0;
            self.last_step_tps = None;
            self.last_step_elapsed_ms = None;
            self.activity.last = None;
            self.activity.enter(RateState::Thinking, eff_at);
            return;
        }
        if at < self.activity.seen {
            return;
        }
        self.close_pending(at);
        match line.kind {
            "PLANNER_REQUEST" => self.activity.enter(RateState::Thinking, at),
            "TOOL_CALL" | "TOOL_START" => self.activity.enter(RateState::Executing, at),
            "TOOL_RESULT" | "GENERIC" => self.activity.enter(RateState::Thinking, at),
            "PLANNER_RESPONSE" => {
                let inp = line.input_tokens.unwrap_or_default();
                let cache = line.cache_read_tokens.unwrap_or_default();
                let explicit_ms = line
                    .duration_ms
                    .filter(|ms| *ms > 0)
                    .or_else(|| elapsed(line.started_at.and_then(parse_iso8601_ms), at));
                let has_tools = has_nonempty_tool_calls(line.tool_calls);
                if let Some(out) = line.output_tokens {
                    self.turn_output = self.turn_output.saturating_add(out);
                    self.turn_input = self.turn_input.saturating_add(inp);
                    self.turn_cache = self.turn_cache.saturating_add(cache);
                    if let Some(ms) = explicit_ms {
                        let tps = out as f64 * 1000.0 / ms as f64;
                        if tps.is_finite() && tps > 0.0 && tps < 2_500.0 {
                            self.last_step_tps = Some(tps);
                            self.last_step_elapsed_ms = Some(ms);
                        }
                    } else if out > 0 {
                        self.pending_step = Some(PendingPlannerStep {
                            at,
                            output_tokens: out,
                        });
                    }
                    self.activity.last = Some(TurnMeasurement {
                        at,
                        tokens: self.turn_output.max(out),
                        elapsed_ms: explicit_ms.or(self.last_step_elapsed_ms),
                        tps_override: explicit_ms
                            .map(|ms| out as f64 * 1000.0 / ms as f64)
                            .or(self.last_step_tps),
                        input_tokens: (self.turn_input > 0).then_some(self.turn_input),
                        cache_tokens: (self.turn_cache > 0).then_some(self.turn_cache),
                    });
                }
                if has_tools {
                    self.activity.enter(RateState::Executing, at);
                } else {
                    self.activity.enter(RateState::LastTurn, at);
                }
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
    ) -> Option<LiveTokenRate> {
        let (path, file) = match target {
            PlannerTarget::Antigravity(id) => antigravity_log(home, id, budget)?,
            PlannerTarget::Orca(id) => orca_log(home, id, started_at, budget)?,
        };
        let file_mtime_ms = LogStamp::read(&file).map(LogStamp::modified_ms).unwrap_or(0);
        let logs = match target {
            PlannerTarget::Antigravity(_) => &mut self.antigravity,
            PlannerTarget::Orca(_) => &mut self.orca,
        };
        let summary = logs.poll(path, file, now, budget, |s, bytes| s.project(bytes, now))?;
        let activity = &summary.activity;
        let mut last = activity.last;
        // 若末尾是无 duration_ms 的 PLANNER_RESPONSE（Antigravity 默认日志格式），
        // 用文件实际写入完成时间 (mtime_ms - created_at) 补全真实单步生成速度。
        if let (Some(pending), Some(ref mut m)) = (summary.pending_step, &mut last) {
            if file_mtime_ms > pending.at && pending.output_tokens > 0 {
                let delta_ms = file_mtime_ms.saturating_sub(pending.at);
                if (1_000..=600_000).contains(&delta_ms) {
                    let tps = pending.output_tokens as f64 * 1000.0 / delta_ms as f64;
                    if tps.is_finite() && tps > 0.0 && tps < 2_500.0 {
                        m.elapsed_ms = Some(delta_ms);
                        m.tps_override = Some(tps);
                    }
                }
            }
        }
        let belongs = |at: u64| !matches!(target, PlannerTarget::Orca(_))
            || started_at.is_none_or(|start| at.saturating_add(1_000) >= start);
        Some(if attention {
            LiveTokenRate::completed(last.filter(|last| belongs(last.at)), now)
        } else if activity.seen == 0 || !belongs(activity.seen) {
            LiveTokenRate::phase(RateState::Estimating, started_at)
        } else if activity.phase == RateState::LastTurn {
            LiveTokenRate::completed(last, now)
        } else {
            LiveTokenRate::phase(activity.phase, (activity.since != 0).then_some(activity.since))
                .with_last(last, now)
        })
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
    let mut selected: Option<(PathBuf, File, LogStamp)> = None;
    for root in orca_agy_sessions_roots(home) {
        if !budget.in_time() || budget.entries_exhausted() {
            return None;
        }
        let Ok(dir) = ReadDirHandle::open(&root) else { continue };
        // Reuse the verified root for both names instead of reopening its ancestors.
        for slot in [hashed.as_str(), id] {
            if !budget.in_time() || budget.entries_exhausted() {
                return None;
            }
            let Ok(slot_dir) = dir.open_dir(OsStr::new(slot)) else { continue };
            let Ok(brain) = slot_dir.open_dir(OsStr::new("brain")) else { continue };
            let path = root.join(slot).join("brain");
            let Ok(mut names) = brain.names() else { continue };
            while let Some(name) = budget.next_name(&mut names) {
                let Some(file) = planner_log(&brain, &name) else { continue };
                let stamp = LogStamp::read(&file)?;
                let id = stamp.id.verified()?;
                // Compare opened handles, not directory names, sizes or recency.
                if selected.as_ref().is_some_and(|(_, _, previous)| previous.id != id) {
                    return None;
                }
                let candidate = planner_path(&path, &name);
                if selected.as_ref().is_none_or(|(previous, _, _)| candidate < *previous) {
                    selected = Some((candidate, file, stamp));
                }
            }
            if !budget.in_time() || budget.entries_exhausted() {
                return None;
            }
        }
    }
    if !budget.in_time() || budget.entries_exhausted() {
        return None;
    }
    let (path, file, stamp) = selected?;
    (stamp.len > 0 && started_at.is_none_or(|start| stamp.modified_ms().saturating_add(1_000) >= start))
        .then_some((path, file))
}

// Orca stores the first 32 hex digits of SHA-256(orcaSessionId) as the slot name.
fn orca_slot_id(id: &str) -> String {
    let digest = Sha256::digest(id.as_bytes());
    digest[..16].iter().map(|byte| format!("{byte:02x}")).collect()
}

const GROK_USAGE_MAX_BYTES: u64 = 4 * 1024 * 1024;
const GROK_USAGE_MAX_FILES_PER_SCAN: usize = 64;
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

pub(crate) fn grok_turn_measurement(
    events_dir: &ReadDirHandle, turn: GrokTurn<'_>, budget: &mut ScanBudget,
) -> Option<TurnMeasurement> {
    let session = turn.session_id.filter(|id| !id.is_empty() && id.len() <= GROK_USAGE_MAX_SESSION_ID_BYTES)?;
    // Read the current snapshot through the events directory on every poll:
    // equal file metadata cannot prove an in-place rewrite preserved the measurement.
    let name = OsStr::new("usage.json");
    let mut file = events_dir.open_file(name).ok()?;
    let stamp = LogStamp::read(&file)?;
    if stamp.len > GROK_USAGE_MAX_BYTES || !budget.reserve_bytes(stamp.len) {
        return None;
    }
    let mut bytes = LineBuffer(vec![0; stamp.len as usize]);
    file.read_exact(&mut bytes.0).ok()?;
    if LogStamp::read(&file) != Some(stamp) {
        return None;
    }
    let doc = serde_json::from_slice::<GrokUsageFile<'_>>(&bytes.0).ok()?;
    if doc.session_id != session {
        return None;
    }
    let max_gap = if turn.number.is_some() { MAX_CLOCK_SKEW_MS } else { 1_000 };
    let mut matches = doc.turns.into_iter().filter_map(|usage| {
        let at = parse_iso8601_ms(&usage.ended_at)?;
        if at.abs_diff(turn.ended_at) > max_gap
            || turn.number.is_some_and(|number| number != usage.turn_number)
            || turn.started_at.is_some_and(|start| at < start)
        {
            return None;
        }
        let from_usage = usage.started_at.as_deref().and_then(parse_iso8601_ms);
        Some((at, usage.output_tokens, from_usage))
    });
    let (at, tokens, from_usage) = matches.next()?;
    if matches.next().is_some() || !budget.in_time()
        || LogStamp::read(&events_dir.open_file(name).ok()?) != Some(stamp)
    {
        return None;
    }
    Some(TurnMeasurement::simple(at, tokens?, elapsed(from_usage.or(turn.started_at), at)))
}

fn scan_grok_usage(
    home: &Path,
    since_ms: u64,
    budget: &mut DailyScanBudget,
    mut on_event: impl FnMut(TokenRecordEvent),
) -> ToolTokenUsage {
    let mut usage = ToolTokenUsage {
        id: "grok".into(),
        name: "Grok CLI".into(),
        ..Default::default()
    };
    if budget.truncated {
        return usage;
    }
    let mut oversized = false;
    let candidates = grok_session_files(home, "usage.json", &mut budget.scan, |modified, len| {
        if !modified.duration_since(UNIX_EPOCH).is_ok_and(|age| age.as_millis() >= u128::from(since_ms)) {
            return false;
        }
        oversized |= len > GROK_USAGE_MAX_BYTES;
        len <= GROK_USAGE_MAX_BYTES
    });
    let mut seen = HashMap::<Box<str>, HashSet<u64>>::new();
    'files: for mut candidate in candidates {
        if !budget.scan.reserve_bytes(candidate.len) {
            budget.truncated = true;
            break;
        }
        let mut bytes = LineBuffer(vec![0; candidate.len as usize]);
        if candidate.file.read_exact(&mut bytes.0).is_err()
            || !candidate.file.metadata().is_ok_and(|m| m.len() == candidate.len)
        {
            continue;
        }
        let Ok(doc) = serde_json::from_slice::<GrokUsageFile>(&bytes.0) else { continue };
        if doc.session_id.is_empty() || doc.session_id.len() > GROK_USAGE_MAX_SESSION_ID_BYTES {
            continue;
        }
        let turns_seen = seen.entry(doc.session_id.into_owned().into_boxed_str()).or_default();
        for turn in doc.turns {
            let Some(ts) = parse_iso8601_ms(&turn.ended_at).filter(|ts| *ts >= since_ms) else {
                continue;
            };
            let cache = turn.cached_read_tokens;
            let inp = turn.input_tokens.saturating_sub(cache);
            let out = turn.output_tokens.unwrap_or_default();
            let total = inp.saturating_add(cache).saturating_add(out);
            if total == 0 || turns_seen.contains(&turn.turn_number) {
                continue;
            }
            if !budget.take_key() {
                break 'files;
            }
            turns_seen.insert(turn.turn_number);
            usage.record(inp, cache, out, total);
            on_event(TokenRecordEvent {
                at: ts,
                tool_id: "grok",
                tool_name: "Grok CLI",
                model: "Grok".to_owned(),
                input: inp,
                cache,
                cache_write: 0,
                output: out,
                total,
                elapsed_ms: elapsed(turn.started_at.as_deref().and_then(parse_iso8601_ms), ts),
            });
        }
    }
    budget.truncated |= oversized;
    usage
}

fn event_cost_usd(ev: &TokenRecordEvent) -> (f64, f64, ModelPricing) {
    let pricing = lookup_model_pricing(&ev.model);
    let cache_read = ev.cache.saturating_sub(ev.cache_write);
    let (cost, saved) = compute_cost_usd(ev.input, cache_read, ev.cache_write, ev.output, &pricing);
    (cost, saved, pricing)
}

fn aggregate_models(events: &[TokenRecordEvent]) -> Vec<ModelTokenUsage> {
    let mut by_key: HashMap<(String, String), (ModelTokenUsage, SpeedAccum)> = HashMap::new();
    for ev in events {
        let (cost, saved, pricing) = event_cost_usd(ev);
        let key = (ev.tool_id.to_owned(), ev.model.clone());
        let (entry, speed) = by_key.entry(key).or_insert_with(|| {
            (
                ModelTokenUsage {
                    model: ev.model.clone(),
                    tool_id: ev.tool_id.to_owned(),
                    tool_name: ev.tool_name.to_owned(),
                    price_input_per_m: pricing.input_per_m,
                    price_cache_per_m: pricing.cache_read_per_m,
                    price_output_per_m: pricing.output_per_m,
                    price_matched: pricing.matched,
                    price_label: pricing.label.to_owned(),
                    ..Default::default()
                },
                SpeedAccum::default(),
            )
        });
        entry.record(ev.input, ev.cache, ev.output, ev.total);
        entry.est_cost_usd = round_usd(entry.est_cost_usd + cost);
        entry.cache_saved_usd = round_usd(entry.cache_saved_usd + saved);
        speed.observe(ev.output, ev.elapsed_ms);
    }
    let mut models: Vec<ModelTokenUsage> = by_key
        .into_values()
        .map(|(mut m, speed)| {
            let (avg, peak, samples) = speed.finish();
            m.avg_tps = avg;
            m.peak_tps = peak;
            m.speed_samples = samples;
            m
        })
        .collect();
    models.sort_by(|a, b| b.total_tokens.cmp(&a.total_tokens).then_with(|| a.model.cmp(&b.model)));
    models
}

fn build_report_from_events(events: &[TokenRecordEvent], truncated: bool) -> DailyTokenReport {
    let mut by_tool: HashMap<&'static str, (ToolTokenUsage, SpeedAccum)> = HashMap::new();
    let mut total_speed = SpeedAccum::default();
    let mut total_cost = 0.0f64;
    let mut total_saved = 0.0f64;
    for ev in events {
        let (cost, saved, _) = event_cost_usd(ev);
        total_cost += cost;
        total_saved += saved;
        total_speed.observe(ev.output, ev.elapsed_ms);
        let (entry, speed) = by_tool.entry(ev.tool_id).or_insert_with(|| {
            (
                ToolTokenUsage {
                    id: ev.tool_id.to_owned(),
                    name: ev.tool_name.to_owned(),
                    ..Default::default()
                },
                SpeedAccum::default(),
            )
        });
        entry.record(ev.input, ev.cache, ev.output, ev.total);
        entry.est_cost_usd = round_usd(entry.est_cost_usd + cost);
        entry.cache_saved_usd = round_usd(entry.cache_saved_usd + saved);
        speed.observe(ev.output, ev.elapsed_ms);
    }
    let mut tools: Vec<ToolTokenUsage> = by_tool
        .into_values()
        .map(|(mut t, speed)| {
            let (avg, peak, samples) = speed.finish();
            t.avg_tps = avg;
            t.peak_tps = peak;
            t.speed_samples = samples;
            t
        })
        .filter(|t| t.total_tokens > 0 || t.turns > 0)
        .collect();
    tools.sort_by(|a, b| b.total_tokens.cmp(&a.total_tokens));

    let (avg_tps, peak_tps, speed_samples) = total_speed.finish();
    let mut report = DailyTokenReport {
        truncated,
        est_cost_usd: round_usd(total_cost),
        cache_saved_usd: round_usd(total_saved),
        avg_tps,
        peak_tps,
        speed_samples,
        ..DailyTokenReport::default()
    };
    for t in &tools {
        report.total_tokens = report.total_tokens.saturating_add(t.total_tokens);
        report.input_tokens = report.input_tokens.saturating_add(t.input_tokens);
        report.cache_tokens = report.cache_tokens.saturating_add(t.cache_tokens);
        report.output_tokens = report.output_tokens.saturating_add(t.output_tokens);
        report.total_turns += t.turns;
    }
    report.tools = tools;
    report.models = aggregate_models(events);
    report
}

pub fn scan_daily_tokens_in(home: &Path, since_ms: u64) -> DailyTokenReport {
    let budget = DailyScanBudget::new(
        ScanBudget::new(DAILY_MAX_DIR_ENTRIES, GROK_USAGE_MAX_FILES_PER_SCAN, DAILY_MAX_SCAN_BYTES),
        DAILY_MAX_KEYS,
    );
    scan_daily_with_budget(home, since_ms, budget)
}

fn scan_daily_with_budget(home: &Path, since_ms: u64, mut budget: DailyScanBudget) -> DailyTokenReport {
    let mut events = Vec::new();
    let orca_brains = orca_agy_brain_dirs(home, &mut budget.scan);
    let (_, orca_conv_ids) = scan_brain_dirs(
        "orca",
        "Orca",
        &orca_brains,
        since_ms,
        None,
        &mut budget,
        |ev| events.push(ev),
    );
    let _ = scan_brain_dirs(
        "antigravity",
        "Antigravity",
        &antigravity_brains(home),
        since_ms,
        Some(&orca_conv_ids),
        &mut budget,
        |ev| events.push(ev),
    );
    let _ = scan_claude_usage(home, since_ms, &mut budget, |ev| events.push(ev));
    let _ = scan_codex_usage(home, since_ms, &mut budget, |ev| events.push(ev));
    let _ = scan_grok_usage(home, since_ms, &mut budget, |ev| events.push(ev));
    build_report_from_events(&events, budget.incomplete())
}

pub fn scan_token_analytics_in(
    home: &Path,
    now_ms: u64,
    days: u32,
    tz_offset_min: i32,
) -> TokenAnalyticsReport {
    let days = days.clamp(1, 14);
    let today_idx = local_day_index(now_ms, tz_offset_min);
    let first_idx = today_idx - i64::from(days - 1);
    let offset_ms = i64::from(tz_offset_min.clamp(-840, 840)) * 60_000;
    let since_ms = u64::try_from(first_idx.saturating_mul(86_400_000).saturating_add(offset_ms))
        .unwrap_or(0);
    let today_since_ms = u64::try_from(today_idx.saturating_mul(86_400_000).saturating_add(offset_ms))
        .unwrap_or(0);

    let mut budget = DailyScanBudget::new(
        ScanBudget::new(
            DAILY_MAX_DIR_ENTRIES * 2,
            GROK_USAGE_MAX_FILES_PER_SCAN * 2,
            DAILY_MAX_SCAN_BYTES * 2,
        ),
        DAILY_MAX_KEYS * 2,
    );
    let mut events = Vec::new();
    let orca_brains = orca_agy_brain_dirs(home, &mut budget.scan);
    let (_, orca_conv_ids) = scan_brain_dirs(
        "orca",
        "Orca",
        &orca_brains,
        since_ms,
        None,
        &mut budget,
        |ev| events.push(ev),
    );
    let _ = scan_brain_dirs(
        "antigravity",
        "Antigravity",
        &antigravity_brains(home),
        since_ms,
        Some(&orca_conv_ids),
        &mut budget,
        |ev| events.push(ev),
    );
    let _ = scan_claude_usage(home, since_ms, &mut budget, |ev| events.push(ev));
    let _ = scan_codex_usage(home, since_ms, &mut budget, |ev| events.push(ev));
    let _ = scan_grok_usage(home, since_ms, &mut budget, |ev| events.push(ev));

    let truncated = budget.incomplete();
    let today_events: Vec<TokenRecordEvent> = events
        .iter()
        .filter(|e| e.at >= today_since_ms)
        .cloned()
        .collect();
    let today = build_report_from_events(&today_events, truncated);
    let summary = build_report_from_events(&events, truncated);

    let mut day_buckets: HashMap<i64, (DailyTokenBucket, HashMap<&'static str, u64>, SpeedAccum)> = HashMap::new();
    for idx in first_idx..=today_idx {
        day_buckets.insert(
            idx,
            (
                DailyTokenBucket {
                    date: format_day_index(idx),
                    ..Default::default()
                },
                HashMap::new(),
                SpeedAccum::default(),
            ),
        );
    }
    for ev in &events {
        let idx = local_day_index(ev.at, tz_offset_min);
        if let Some((bucket, tool_totals, speed)) = day_buckets.get_mut(&idx) {
            let (cost, saved, _) = event_cost_usd(ev);
            bucket.input_tokens = bucket.input_tokens.saturating_add(ev.input);
            bucket.cache_tokens = bucket.cache_tokens.saturating_add(ev.cache);
            bucket.output_tokens = bucket.output_tokens.saturating_add(ev.output);
            bucket.total_tokens = bucket.total_tokens.saturating_add(ev.total);
            bucket.turns += 1;
            bucket.est_cost_usd = round_usd(bucket.est_cost_usd + cost);
            bucket.cache_saved_usd = round_usd(bucket.cache_saved_usd + saved);
            speed.observe(ev.output, ev.elapsed_ms);
            *tool_totals.entry(ev.tool_name).or_default() += ev.total;
        }
    }
    let mut daily = Vec::with_capacity(days as usize);
    let mut active_days = 0u32;
    for idx in first_idx..=today_idx {
        if let Some((mut bucket, tool_totals, speed)) = day_buckets.remove(&idx) {
            let (avg, _, _) = speed.finish();
            bucket.avg_tps = avg;
            if let Some((top_name, _)) = tool_totals.into_iter().max_by_key(|(_, tot)| *tot) {
                bucket.top_tool = top_name.to_owned();
            }
            if bucket.total_tokens > 0 || bucket.turns > 0 {
                active_days += 1;
            }
            daily.push(bucket);
        }
    }

    events.sort_by(|a, b| b.at.cmp(&a.at));
    let recent_turns: Vec<RecentTurnRecord> = events
        .into_iter()
        .take(20)
        .map(|ev| {
            let (cost, _, pricing) = event_cost_usd(&ev);
            let elapsed_secs = ev.elapsed_ms.filter(|ms| *ms > 0).map(|ms| (ms as f64 / 100.0).round() / 10.0);
            let tps = ev.elapsed_ms.filter(|ms| *ms > 0 && ev.output > 0).and_then(|ms| {
                let raw = ev.output as f64 * 1000.0 / ms as f64;
                (raw.is_finite() && raw > 0.0 && raw < 2_500.0).then(|| (raw * 10.0).round() / 10.0)
            });
            RecentTurnRecord {
                timestamp_ms: ev.at,
                tool_id: ev.tool_id.to_owned(),
                tool_name: ev.tool_name.to_owned(),
                model: ev.model,
                input_tokens: ev.input,
                cache_tokens: ev.cache,
                output_tokens: ev.output,
                total_tokens: ev.total,
                est_cost_usd: cost,
                price_matched: pricing.matched,
                elapsed_secs,
                tps,
            }
        })
        .collect();

    TokenAnalyticsReport {
        days,
        today,
        summary,
        daily,
        recent_turns,
        active_days,
        truncated,
    }
}

struct CachedAnalytics {
    days: u32,
    tz: i32,
    at_ms: u64,
    report: TokenAnalyticsReport,
}

static ANALYTICS_CACHE: std::sync::Mutex<Option<CachedAnalytics>> = std::sync::Mutex::new(None);
const ANALYTICS_CACHE_TTL_MS: u64 = 4_000;

#[tauri::command]
pub async fn get_token_analytics(
    window: tauri::WebviewWindow,
    days: Option<u32>,
    tz_offset_min: Option<i32>,
    force: Option<bool>,
) -> Result<TokenAnalyticsReport, String> {
    crate::require_main_window(window.label(), "get_token_analytics")?;
    let days = days.unwrap_or(7).clamp(1, 14);
    let tz = tz_offset_min.unwrap_or(-480).clamp(-840, 840);
    let bypass_cache = force.unwrap_or(false);
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    if !bypass_cache {
        if let Ok(g) = ANALYTICS_CACHE.lock() {
            if let Some(c) = g.as_ref() {
                if c.days == days && c.tz == tz && now_ms.saturating_sub(c.at_ms) < ANALYTICS_CACHE_TTL_MS {
                    return Ok(c.report.clone());
                }
            }
        }
    }
    let report = tauri::async_runtime::spawn_blocking(move || match user_home() {
        Some(home) => scan_token_analytics_in(&home, now_ms, days, tz),
        None => TokenAnalyticsReport::default(),
    })
    .await
    .unwrap_or_default();
    if let Ok(mut g) = ANALYTICS_CACHE.lock() {
        *g = Some(CachedAnalytics {
            days,
            tz,
            at_ms: now_ms,
            report: report.clone(),
        });
    }
    Ok(report)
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
    fn orca_hashed_slots_respect_entry_byte_and_time_budgets() {
        const RECORD: &str = concat!(
            r#"{"type":"PLANNER_RESPONSE","created_at":"2026-12-08T03:00:50Z","output_tokens":73}"#,
            "\n"
        );
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let log = home.join(".orca/agy-sessions/e8bc163c82eee18733288c7d4ac636db/brain/demo")
            .join(".system_generated/logs/transcript.jsonl");
        std::fs::create_dir_all(log.parent().unwrap()).unwrap();
        std::fs::write(&log, RECORD).unwrap();
        let now = parse_iso8601_ms("2026-12-08T03:01:00Z").unwrap();
        let poll = |budget: &mut ScanBudget| {
            LiveTokenCache::default().planner(
                &home, PlannerTarget::Orca("orca_session_id:s1"), None, false, now, budget,
            )
        };
        for mut budget in [
            ScanBudget::new(0, 1, 1024),
            ScanBudget::new(2, 1, 0),
            ScanBudget::new(2, 1, 1024).with_deadline(Instant::now()),
        ] {
            let before = budget.bytes_left();
            assert!(poll(&mut budget).is_none());
            assert_eq!(budget.bytes_left(), before);
        }
        assert_eq!(
            poll(&mut ScanBudget::new(2, 1, 1024)).unwrap().last_turn_tokens,
            Some(73)
        );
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
        assert!(daily.truncated, "an eligible usage document exceeded the size cap");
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
            scan_daily_with_budget(&home, since, DailyScanBudget::new(ScanBudget::new(entries, files, bytes), keys))
        };
        let full = scan(16, 4, 4096, 5);
        assert_eq!((full.total_turns, full.output_tokens, full.truncated), (5, 31, false));
        let entries = scan(1, 4, 4096, 10);
        assert_eq!((entries.total_turns, entries.truncated), (0, true));
        let files = scan(16, 1, 4096, 10);
        assert_eq!((files.total_turns, files.output_tokens, files.truncated), (3, 7, true));
        let bytes = scan(16, 4, newest.len() as u64, 10);
        assert_eq!((bytes.total_turns, bytes.output_tokens, bytes.truncated), (3, 7, true));
        let keys = scan(16, 4, 4096, 4);
        assert_eq!((keys.total_turns, keys.output_tokens, keys.truncated), (4, 15, true));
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

        assert!(!report.truncated);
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
    fn daily_jsonl_stops_on_an_oversized_line_and_reports_truncation() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let since = parse_iso8601_ms("2026-11-28T03:00:00Z").unwrap();
        let log = home.join(".gemini/antigravity/brain/fixture/.system_generated/logs/transcript.jsonl");
        let response = "{\"type\":\"PLANNER_RESPONSE\",\"created_at\":\"2026-11-28T03:00:10Z\",\"output_tokens\":7}";
        let fixture = format!("{response}\n{response}{}\n{response}\n", " ".repeat(JSONL_MAX_LINE));
        write_grok_usage_fixture(&log, fixture, since + 10_000);

        let report = scan_daily_tokens_in(&home, since);
        assert_eq!((report.total_turns, report.output_tokens, report.truncated), (1, 7, true));
        assert_eq!(serde_json::to_value(&report).unwrap()["truncated"], true);
    }

    #[test]
    fn daily_scan_shares_bytes_across_files_and_never_counts_a_cut_record() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let since = parse_iso8601_ms("2026-11-28T03:00:00Z").unwrap();
        let claude = r#"{"type":"assistant","timestamp":"2026-11-28T03:00:01Z","message":{"usage":{"output_tokens":3}}}"#;
        let codex = |id, output| format!(
            r#"{{"type":"token_usage_record","timestamp":"2026-11-28T03:00:02Z","payload":{{"response_id":"{id}","usage":{{"output_tokens":{output}}}}}}}"#
        );
        let first = codex("first", 5);
        let last = codex("last", 7);
        let codex_file = format!("{first}\n{last} \n");
        let full_len = (claude.len() + codex_file.len()) as u64;
        write_grok_usage_fixture(&home.join(".claude/projects/fixture.jsonl"), claude, since + 1_000);
        write_grok_usage_fixture(&home.join(".codex/sessions/fixture.jsonl"), codex_file, since + 2_000);
        let scan = |bytes| scan_daily_with_budget(
            &home, since, DailyScanBudget::new(ScanBudget::new(2, 8, bytes), 3),
        );

        // The cutoff leaves a syntactically valid second Codex row, but not its full line.
        let limited = scan(full_len - 2);
        assert_eq!((limited.total_turns, limited.output_tokens, limited.truncated), (2, 8, true));
        let exact = scan(full_len);
        assert_eq!((exact.total_turns, exact.output_tokens, exact.truncated), (3, 15, false));
    }

    #[test]
    fn daily_scan_caps_new_response_keys_without_evicting_existing_counts() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let since = parse_iso8601_ms("2026-11-28T03:00:00Z").unwrap();
        let claude = r#"{"type":"assistant","timestamp":"2026-11-28T03:00:01Z","requestId":"claude","message":{"usage":{"output_tokens":5}}}"#;
        let codex = concat!(
            "{\"type\":\"token_usage_record\",\"timestamp\":\"2026-11-28T03:00:10Z\",\"payload\":{\"response_id\":\"r1\",\"usage\":{\"output_tokens\":2}}}\n",
            "{\"type\":\"token_usage_record\",\"timestamp\":\"2026-11-28T03:00:11Z\",\"payload\":{\"response_id\":\"r1\",\"usage\":{\"output_tokens\":3}}}\n",
            "{\"type\":\"token_usage_record\",\"timestamp\":\"2026-11-28T03:00:12Z\",\"payload\":{\"response_id\":\"r2\",\"usage\":{\"output_tokens\":7}}}\n",
        );
        write_grok_usage_fixture(&home.join(".claude/projects/fixture.jsonl"), claude, since + 1_000);
        write_grok_usage_fixture(&home.join(".codex/sessions/fixture.jsonl"), codex, since + 12_000);
        let report = scan_daily_with_budget(&home, since, DailyScanBudget::new(ScanBudget::new(8, 8, 4096), 2));
        assert_eq!((report.total_turns, report.output_tokens, report.truncated), (2, 8, true));
        let kept = report.tools.iter().find(|t| t.id == "codex").unwrap();
        assert_eq!((kept.turns, kept.output_tokens), (1, 3));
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
        let report = scan_daily_tokens_in(&home, since);
        let usage = &report.tools[0];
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

    #[test]
    fn antigravity_generic_step_measures_real_tps_and_multi_step_turn_tokens() {
        let mut planner = PlannerSummary::default();
        let t0 = parse_iso8601_ms("2026-12-21T06:35:00Z").unwrap();
        let now = t0 + 90_000;
        planner.project(
            br#"{"type":"USER_INPUT","created_at":"2026-12-21T06:35:00Z"}"#,
            now,
        );
        // Step 1: PLANNER_RESPONSE starts at 06:35:02Z with tool_calls and 1200 output tokens
        planner.project(
            br#"{"type":"PLANNER_RESPONSE","created_at":"2026-12-21T06:35:02Z","input_tokens":2000,"cache_read_tokens":50000,"output_tokens":1200,"model":"gemini-4-neon-xhigh","tool_calls":[{"id":"c1"}]}"#,
            now,
        );
        // Next GENERIC at 06:35:14Z -> 12s elapsed => 100.0 tok/s
        planner.project(
            br#"{"type":"GENERIC","created_at":"2026-12-21T06:35:14Z"}"#,
            now,
        );
        let mid = planner.activity.rate(now);
        assert_eq!(mid.rate_state, RateState::Thinking);
        assert_eq!(mid.last_turn_tps, Some(100.0));
        assert_eq!(mid.last_turn_tokens, Some(1200));

        // Step 2: final PLANNER_RESPONSE at 06:35:15Z (800 output) -> cumulative turn output = 2000
        planner.project(
            br#"{"type":"PLANNER_RESPONSE","created_at":"2026-12-21T06:35:15Z","input_tokens":1500,"cache_read_tokens":52000,"output_tokens":800,"model":"gemini-4-neon-xhigh"}"#,
            now,
        );
        let done = planner.activity.rate(now);
        assert_eq!(done.rate_state, RateState::LastTurn);
        assert_eq!(done.last_turn_tokens, Some(2000));
        assert_eq!(done.last_turn_tps, Some(100.0));
        assert_eq!(done.last_turn_input_tokens, Some(3500));
        assert_eq!(done.last_turn_cache_tokens, Some(102_000));
    }

    #[test]
    fn token_analytics_aggregates_multi_day_models_and_recent_turns() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let now_ms = parse_iso8601_ms("2026-12-21T06:30:00Z").unwrap(); // 14:30 +08:00
        let ag_log = home.join(".gemini/antigravity/brain/conv-analytics/.system_generated/logs/transcript.jsonl");
        let content = concat!(
            r#"{"type":"PLANNER_RESPONSE","created_at":"2026-12-20T04:00:00Z","input_tokens":1000,"cache_read_tokens":9000,"output_tokens":500,"model":"gemini-4-neon-xhigh","tool_calls":[{"id":"1"}]}"#, "\n",
            r#"{"type":"GENERIC","created_at":"2026-12-20T04:00:10Z"}"#, "\n",
            r#"{"type":"PLANNER_RESPONSE","created_at":"2026-12-21T06:00:00Z","input_tokens":2000,"cache_read_tokens":18000,"output_tokens":1000,"model":"gemini-4-neon-xhigh","tool_calls":[{"id":"2"}]}"#, "\n",
            r#"{"type":"GENERIC","created_at":"2026-12-21T06:00:10Z"}"#, "\n",
        );
        write_grok_usage_fixture(&ag_log, content, now_ms);

        let analytics = scan_token_analytics_in(&home, now_ms, 7, -480);
        assert_eq!(analytics.days, 7);
        assert_eq!(analytics.active_days, 2);
        assert_eq!(analytics.daily.len(), 7);
        assert_eq!(analytics.today.total_tokens, 21_000);
        assert_eq!(analytics.summary.total_tokens, 31_500);
        assert_eq!(analytics.summary.models.len(), 1);
        assert_eq!(analytics.summary.models[0].model, "gemini-4-neon-xhigh");
        assert_eq!(analytics.recent_turns.len(), 2);
        assert_eq!(analytics.recent_turns[0].tps, Some(100.0));
        assert_eq!(analytics.recent_turns[1].tps, Some(50.0));
        assert_eq!(analytics.summary.models[0].avg_tps, Some(75.0));
        assert_eq!(analytics.summary.models[0].peak_tps, Some(100.0));
        assert_eq!(analytics.summary.models[0].speed_samples, 2);
        assert!(analytics.summary.models[0].price_matched);
        assert!(analytics.summary.est_cost_usd > 0.0);
        assert!(analytics.summary.cache_saved_usd > 0.0);
    }

    #[test]
    fn model_pricing_differentiates_tiers_and_computes_cache_write_and_savings() {
        let opus46 = lookup_model_pricing("claude-opus-4-6");
        assert!(opus46.matched);
        assert_eq!((opus46.input_per_m, opus46.output_per_m), (5.0, 25.0));

        let opus41 = lookup_model_pricing("claude-opus-4-1");
        assert_eq!((opus41.input_per_m, opus41.output_per_m), (15.0, 75.0));

        let sonnet = lookup_model_pricing("claude-sonnet-4-5-20250929");
        assert_eq!((sonnet.input_per_m, sonnet.output_per_m), (3.0, 15.0));

        let haiku = lookup_model_pricing("claude-haiku-4-5");
        assert_eq!((haiku.input_per_m, haiku.output_per_m), (1.0, 5.0));

        let ds = lookup_model_pricing("deepseek-chat");
        assert_eq!((ds.input_per_m, ds.output_per_m), (0.27, 1.1));

        let gpt54 = lookup_model_pricing("gpt-5.4");
        assert_eq!((gpt54.input_per_m, gpt54.output_per_m), (2.5, 15.0));

        let unknown = lookup_model_pricing("mystery-custom-llm-v9");
        assert!(!unknown.matched);

        // Claude Sonnet: 1M input ($3) + 1M cache_read ($0.3) + 1M cache_write ($3.75) + 1M output ($15) = $22.05
        // Cache read saved = 1M * ($3.0 - $0.3) = $2.70
        let (cost, saved) = compute_cost_usd(1_000_000, 1_000_000, 1_000_000, 1_000_000, &sonnet);
        assert!((cost - 22.05).abs() < 1e-4);
        assert!((saved - 2.7).abs() < 1e-4);
    }

    #[test]
    fn claude_usage_measures_streaming_speed_and_cache_write_cost() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let now_ms = parse_iso8601_ms("2026-12-21T06:30:00Z").unwrap();
        let claude_log = home.join(".claude/projects/demo/session.jsonl");
        let content = concat!(
            r#"{"type":"user","timestamp":"2026-12-21T06:00:00Z","message":{"content":"hi"}}"#, "\n",
            r#"{"type":"assistant","timestamp":"2026-12-21T06:00:02Z","requestId":"req-1","message":{"model":"claude-opus-4-6","usage":{"input_tokens":1000,"cache_read_input_tokens":10000,"cache_creation_input_tokens":2000,"output_tokens":100}}}"#, "\n",
            r#"{"type":"assistant","timestamp":"2026-12-21T06:00:12Z","requestId":"req-1","message":{"model":"claude-opus-4-6","usage":{"input_tokens":1000,"cache_read_input_tokens":10000,"cache_creation_input_tokens":2000,"output_tokens":600}}}"#, "\n",
        );
        write_grok_usage_fixture(&claude_log, content, now_ms);

        let analytics = scan_token_analytics_in(&home, now_ms, 1, 0);
        assert_eq!(analytics.today.models.len(), 1);
        let m = &analytics.today.models[0];
        assert_eq!(m.model, "claude-opus-4-6");
        // Stream span: 06:00:02 -> 06:00:12 = 10s, output = 600 => 60.0 tok/s
        assert_eq!(m.avg_tps, Some(60.0));
        assert_eq!(m.peak_tps, Some(60.0));
        // Cost: (1000*5 + 10000*0.5 + 2000*6.25 + 600*25) / 1e6 = (5000 + 5000 + 12500 + 15000) / 1e6 = $0.0375
        assert!((m.est_cost_usd - 0.0375).abs() < 1e-4, "got {}", m.est_cost_usd);
    }
}
