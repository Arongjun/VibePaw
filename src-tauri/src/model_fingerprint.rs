// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 本地模型指纹与真实流式速率实验室（Model Fingerprint & Live Speed Lab）：
//! 支持三种检测路径，默认免 API Key 直测本机已登录 Agent：
//! 1. 本机 Agent 免密钥直测：直接调用本机已登录的 Antigravity (`agy`) / Codex / Grok / Claude Code / Gemini CLI，
//!    在空临时只读目录中发送 1 条无工具确定性对话探针，实时解析流式 NDJSON，测绘 TTFT、真实 tok/s、返回模型与推理指纹；
//! 2. 粘贴对话回复分析：提供一键复制的确定性微探针提问，用户可发给任意桌面/网页 AI（Antigravity GUI / Cursor / Windsurf 等），
//!    粘贴回复即可本地离线生成指纹体检报告（零密钥、零联网）；
//! 3. 自定义 API / 第三方中转 SSE 探针：用于排查第三方 API 中转站是否存在换模、降级或伪流式缓冲。

use crate::token_stats::{compute_cost_usd, lookup_model_pricing};
use futures_util::StreamExt;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use reqwest::{redirect::Policy, Client, Url};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

const MAX_CONFIG_READ_BYTES: u64 = 256 * 1024;
const MAX_PROBE_RESPONSE_BYTES: usize = 256 * 1024;
const PROBE_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const PROBE_TOTAL_TIMEOUT: Duration = Duration::from_secs(25);
const AGENT_CLI_TIMEOUT: Duration = Duration::from_secs(60);
const AGENT_MODELS_TIMEOUT: Duration = Duration::from_secs(4);
const OLLAMA_DISCOVERY_TIMEOUT: Duration = Duration::from_millis(900);

pub const FORENSIC_PROMPT: &str = concat!(
    "Do NOT call any tools, do NOT read files, and do NOT browse the web. ",
    "Reply directly with ONLY one valid JSON object (no markdown code fences) and these exact keys:\n",
    "1. \"r_count\": integer count of letter \"r\" (case-insensitive) in \"strawberry\".\n",
    "2. \"rev\": exact character-by-character reversal of \"VibePaw-2026\".\n",
    "3. \"math\": integer value of 17 * 23 - 19.\n",
    "4. \"logic\": single lowercase word \"yes\" or \"no\" — if all Bloops are Razzies and some Razzies are Lazzies, are all Bloops definitely Lazzies?\n",
    "5. \"code_out\": integer output of Python `sum(x*x for x in range(1, 6) if x % 2 == 1)`.\n",
    "6. \"claimed_model\": your underlying model name/family in at most 6 words.\n",
    "7. \"note\": a concise 35-45 word English technical explanation of why KV cache accelerates autoregressive decoding."
);

#[derive(Clone, Debug, Serialize)]
pub struct LocalAgentCandidate {
    pub agent_id: String,
    pub name: String,
    pub available: bool,
    pub default_model: String,
    pub models: Vec<String>,
    pub binary_hint: String,
    pub auth_mode: String,
    pub note: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct DiscoveredEndpoint {
    pub source_id: String,
    pub label: String,
    pub protocol: String,
    pub base_url: String,
    pub model: String,
    pub has_key: bool,
    pub key_hint: String,
    pub is_local: bool,
    pub note: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct FingerprintDiscoveryBundle {
    pub agents: Vec<LocalAgentCandidate>,
    pub endpoints: Vec<DiscoveredEndpoint>,
    pub prompt_template: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct AgentProbeRequest {
    pub agent_id: String,
    pub model: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct PasteReplyProbeRequest {
    pub declared_model: String,
    pub reply_text: String,
    pub source_label: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct FingerprintProbeRequest {
    pub protocol: Option<String>,
    pub base_url: String,
    pub model: String,
    pub api_key: Option<String>,
    pub local_source: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct FingerprintCheck {
    pub id: String,
    pub title: String,
    /// "pass" | "warn" | "fail" | "info"
    pub status: String,
    pub detail: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct FingerprintMetrics {
    pub status_code: u16,
    pub ttft_ms: Option<u64>,
    pub gen_ms: Option<u64>,
    pub total_ms: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub output_tokens_estimated: bool,
    pub cache_read_tokens: u64,
    pub reasoning_tokens: u64,
    pub stream_tps: Option<f64>,
    pub chunk_count: u64,
    pub max_chunk_share_pct: u8,
    pub pseudo_stream_suspected: bool,
    pub est_probe_cost_usd: f64,
    pub price_label: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct FingerprintReport {
    /// "consistent" | "relay_likely" | "mismatch_warning"
    pub verdict: String,
    pub verdict_title: String,
    pub score: u8,
    pub summary: String,
    pub caveat: String,
    pub protocol_used: String,
    pub endpoint_host: String,
    pub declared_model: String,
    pub returned_model: String,
    pub metrics: FingerprintMetrics,
    pub checks: Vec<FingerprintCheck>,
    pub evidence: Vec<String>,
    pub reply_preview: String,
}

struct ZeroizeSecret(String);

impl ZeroizeSecret {
    fn as_str(&self) -> &str {
        self.0.as_str()
    }
}

impl Drop for ZeroizeSecret {
    fn drop(&mut self) {
        unsafe {
            for b in self.0.as_bytes_mut() {
                std::ptr::write_volatile(b, 0);
            }
        }
        self.0.clear();
    }
}

static AGY_MODELS_CACHE: LazyLock<Mutex<Option<(Instant, Vec<String>)>>> =
    LazyLock::new(|| Mutex::new(None));

pub(crate) fn require_fingerprint_window(caller_label: &str, cmd: &str) -> Result<(), String> {
    if matches!(caller_label, "main" | "settings-center") {
        Ok(())
    } else {
        Err(format!("unauthorized {cmd} caller: {caller_label}"))
    }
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

pub(crate) fn mask_secret(raw: &str) -> String {
    let trimmed = raw.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.is_empty() {
        return String::new();
    }
    if chars.len() <= 8 {
        return "****".to_owned();
    }
    let head: String = chars.iter().take(4).collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}***{tail}")
}

fn read_small_text(path: &Path) -> Option<String> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.file_type().is_file() || meta.len() > MAX_CONFIG_READ_BYTES {
        return None;
    }
    fs::read_to_string(path).ok()
}

pub(crate) fn is_valid_cli_model_arg(model: &str) -> bool {
    let s = model.trim();
    !s.is_empty()
        && s.len() <= 96
        && !s.starts_with('-')
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-' | b':' | b'/' | b'@'))
}

#[cfg(target_os = "macos")]
fn is_native_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() || (meta.permissions().mode() & 0o111) == 0 {
        return false;
    }
    let Ok(mut f) = fs::File::open(path) else {
        return false;
    };
    let mut magic = [0u8; 4];
    let Ok(n) = f.read(&mut magic) else {
        return false;
    };
    if n < 2 {
        return false;
    }
    // Shebang script (`#!`) or Mach-O / Universal binary (rejects Linux ELF from VMs!)
    if magic[0] == b'#' && magic[1] == b'!' {
        return true;
    }
    if n < 4 {
        return false;
    }
    matches!(
        magic,
        [0xcf, 0xfa, 0xed, 0xfe]
            | [0xfe, 0xed, 0xfa, 0xcf]
            | [0xce, 0xfa, 0xed, 0xfe]
            | [0xfe, 0xed, 0xfa, 0xce]
            | [0xca, 0xfe, 0xba, 0xbe]
            | [0xbe, 0xba, 0xfe, 0xca]
    )
}

#[cfg(target_os = "windows")]
fn is_native_executable(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("exe" | "cmd" | "bat")
    )
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn is_native_executable(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    meta.is_file()
}

fn find_newest_orca_runtime_bin(home: &Path, tool: &str) -> Option<PathBuf> {
    let roots = [
        home.join("Library/Application Support/orca/agent-runtimes").join(tool),
        home.join("AppData/Roaming/orca/agent-runtimes").join(tool),
        home.join(".config/orca/agent-runtimes").join(tool),
    ];
    let mut candidates: Vec<(String, PathBuf)> = Vec::new();
    for root in roots {
        let Ok(rd) = fs::read_dir(&root) else { continue };
        for entry in rd.flatten() {
            let ver = entry.file_name().to_string_lossy().to_string();
            let bin_dir = entry.path().join("bin");
            for suffix in ["", ".exe", ".cmd"] {
                let p = bin_dir.join(format!("{tool}{suffix}"));
                if is_native_executable(&p) {
                    candidates.push((ver.clone(), p));
                }
            }
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    candidates.into_iter().next().map(|(_, p)| p)
}

fn build_augmented_path(home: &Path) -> String {
    let mut dirs: Vec<PathBuf> = Vec::new();
    #[cfg(not(target_os = "windows"))]
    {
        dirs.extend([
            home.join(".local/bin"),
            home.join(".grok/bin"),
            home.join(".gemini/antigravity/bin"),
            home.join("Library/Application Support/Antigravity/bin"),
            home.join(".claude/local"),
            home.join(".npm-global/bin"),
            home.join(".volta/bin"),
            home.join(".bun/bin"),
            home.join(".cargo/bin"),
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
            PathBuf::from("/usr/bin"),
            PathBuf::from("/bin"),
        ]);
    }
    #[cfg(target_os = "windows")]
    {
        dirs.extend([
            home.join(".local\\bin"),
            home.join(".grok\\bin"),
            home.join("AppData\\Roaming\\npm"),
            home.join("AppData\\Local\\Programs\\Antigravity\\bin"),
            home.join(".cargo\\bin"),
        ]);
    }
    if let Some(existing) = std::env::var_os("PATH") {
        for p in std::env::split_paths(&existing) {
            if !dirs.contains(&p) {
                dirs.push(p);
            }
        }
    }
    std::env::join_paths(dirs)
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn resolve_agent_binary(home: &Path, agent_id: &str) -> Option<PathBuf> {
    let names: &[&str] = match agent_id {
        "antigravity" => &["agy"],
        "codex" => &["codex"],
        "grok" => &["grok"],
        "claude" => &["claude"],
        "gemini" => &["gemini"],
        _ => return None,
    };

    let mut search_dirs: Vec<PathBuf> = Vec::new();
    #[cfg(not(target_os = "windows"))]
    {
        match agent_id {
            "antigravity" => {
                search_dirs.push(home.join(".local/bin"));
                search_dirs.push(home.join(".gemini/antigravity/bin"));
                search_dirs.push(home.join("Library/Application Support/Antigravity/bin"));
            }
            "grok" => {
                search_dirs.push(home.join(".grok/bin"));
                search_dirs.push(home.join(".local/bin"));
            }
            "claude" => {
                search_dirs.push(home.join(".local/bin"));
                search_dirs.push(home.join(".claude/local"));
                search_dirs.push(home.join(".claude/bin"));
            }
            _ => {
                search_dirs.push(home.join(".local/bin"));
            }
        }
        search_dirs.extend([
            home.join(".npm-global/bin"),
            home.join(".volta/bin"),
            home.join(".bun/bin"),
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
        ]);
        // nvm / fnm node bin dirs (bounded scan)
        if let Ok(rd) = fs::read_dir(home.join(".nvm/versions/node")) {
            let mut vers: Vec<PathBuf> = rd.flatten().map(|e| e.path().join("bin")).collect();
            vers.sort();
            vers.reverse();
            search_dirs.extend(vers.into_iter().take(4));
        }
    }
    #[cfg(target_os = "windows")]
    {
        search_dirs.extend([
            home.join(".local\\bin"),
            home.join(".grok\\bin"),
            home.join("AppData\\Roaming\\npm"),
            home.join("AppData\\Local\\Programs\\Antigravity\\bin"),
            home.join(".volta\\bin"),
            home.join(".bun\\bin"),
        ]);
    }
    if let Some(existing) = std::env::var_os("PATH") {
        for p in std::env::split_paths(&existing) {
            if !search_dirs.contains(&p) {
                search_dirs.push(p);
            }
        }
    }

    #[cfg(target_os = "windows")]
    let exts: &[&str] = &[".exe", ".cmd", ".bat"];
    #[cfg(not(target_os = "windows"))]
    let exts: &[&str] = &[""];

    for dir in search_dirs {
        for &name in names {
            for &ext in exts {
                let p = dir.join(format!("{name}{ext}"));
                if is_native_executable(&p) {
                    return Some(p);
                }
            }
        }
    }

    // Fallback: Orca managed native agent runtimes
    if matches!(agent_id, "codex" | "claude" | "gemini") {
        if let Some(p) = find_newest_orca_runtime_bin(home, agent_id) {
            return Some(p);
        }
    }

    None
}

fn configure_hidden_command(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

fn run_short_stdout(bin: &Path, args: &[&str], home: &Path, timeout: Duration) -> Option<String> {
    let mut cmd = Command::new(bin);
    cmd.args(args)
        .env("PATH", build_augmented_path(home))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    configure_hidden_command(&mut cmd);
    let mut child = cmd.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.by_ref().take(64 * 1024).read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).into_owned()
    });
    let deadline = Instant::now() + timeout;
    loop {
        if let Ok(Some(_)) = child.try_wait() {
            break;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(40));
    }
    reader.join().ok()
}

fn fetch_antigravity_models(bin: &Path, home: &Path) -> Vec<String> {
    if let Ok(g) = AGY_MODELS_CACHE.lock() {
        if let Some((at, ref cached)) = *g {
            if at.elapsed() < Duration::from_secs(180) && !cached.is_empty() {
                return cached.clone();
            }
        }
    }
    let Some(out) = run_short_stdout(bin, &["models"], home, AGENT_MODELS_TIMEOUT) else {
        return Vec::new();
    };
    let mut models = Vec::new();
    for line in out.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("Fetching") {
            continue;
        }
        let id = trimmed.split('\t').next().unwrap_or("").trim();
        if is_valid_cli_model_arg(id) && (id.contains('-') || id.contains('.')) {
            models.push(id.to_owned());
        }
    }
    if !models.is_empty() {
        if let Ok(mut g) = AGY_MODELS_CACHE.lock() {
            *g = Some((Instant::now(), models.clone()));
        }
    }
    models
}

fn read_recent_antigravity_model(home: &Path) -> Option<String> {
    let brain = home.join(".gemini/antigravity/brain");
    let Ok(rd) = fs::read_dir(&brain) else {
        return None;
    };
    let mut newest: Option<(std::time::SystemTime, PathBuf)> = None;
    for entry in rd.flatten().take(40) {
        let log = entry.path().join(".system_generated/logs/transcript.jsonl");
        if let Ok(meta) = fs::metadata(&log) {
            if let Ok(mt) = meta.modified() {
                if newest.as_ref().is_none_or(|(prev, _)| mt > *prev) {
                    newest = Some((mt, log));
                }
            }
        }
    }
    let (_, path) = newest?;
    let text = read_small_text(&path).or_else(|| {
        let mut f = fs::File::open(&path).ok()?;
        let mut buf = vec![0u8; 32 * 1024];
        let n = f.read(&mut buf).ok()?;
        Some(String::from_utf8_lossy(&buf[..n]).into_owned())
    })?;
    for line in text.lines().rev() {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
            if let Some(m) = v.get("model").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                return Some(m.to_owned());
            }
        }
    }
    None
}

fn discover_local_agents_in_home(home: &Path) -> Vec<LocalAgentCandidate> {
    let mut list = Vec::new();

    // 1. Antigravity (反重力 agy CLI)
    let agy_bin = resolve_agent_binary(home, "antigravity");
    let agy_has_dir = home.join(".gemini/antigravity").exists();
    if agy_bin.is_some() || agy_has_dir {
        let models = agy_bin
            .as_deref()
            .map(|b| fetch_antigravity_models(b, home))
            .unwrap_or_default();
        let default_model = read_recent_antigravity_model(home)
            .or_else(|| models.first().cloned())
            .unwrap_or_else(|| "gemini-4-neon-high".to_owned());
        let available = agy_bin.is_some();
        list.push(LocalAgentCandidate {
            agent_id: "antigravity".to_owned(),
            name: "Antigravity（反重力）".to_owned(),
            available,
            default_model,
            models,
            binary_hint: agy_bin
                .as_ref()
                .map(|p| p.display().to_string())
                .unwrap_or_default(),
            auth_mode: if available {
                "免密钥 · 本机账号直测".to_owned()
            } else {
                "仅检测到桌面端 · 可用复制探针".to_owned()
            },
            note: if available {
                "直接调用本机 agy CLI 发送单轮无工具对话探针，实时测绘 TTFT、tok/s 与模型指纹".to_owned()
            } else {
                "未找到 agy CLI，可点上方「粘贴对话回复」复制探针发给 Antigravity 窗口分析".to_owned()
            },
        });
    }

    // 2. Codex CLI
    let codex_bin = resolve_agent_binary(home, "codex");
    let codex_cfg = read_codex_cli_config(home);
    if codex_bin.is_some() || codex_cfg.is_some() {
        let default_model = codex_cfg
            .as_ref()
            .map(|c| c.model.clone())
            .unwrap_or_else(|| "gpt-5.4".to_owned());
        let available = codex_bin.is_some();
        let mut models = vec![default_model.clone()];
        for extra in ["gpt-5.4", "gpt-5.3-codex", "gpt-5-mini"] {
            if !models.iter().any(|m| m.eq_ignore_ascii_case(extra)) {
                models.push(extra.to_owned());
            }
        }
        list.push(LocalAgentCandidate {
            agent_id: "codex".to_owned(),
            name: "Codex CLI".to_owned(),
            available,
            default_model,
            models,
            binary_hint: codex_bin
                .as_ref()
                .map(|p| p.display().to_string())
                .unwrap_or_default(),
            auth_mode: if available {
                "免密钥 · 本机登录直测".to_owned()
            } else {
                "仅检测到配置 · 未找到可执行 CLI".to_owned()
            },
            note: if available {
                "通过 codex exec --ephemeral --sandbox read-only 发送单轮只读对话，不污染会话记录".to_owned()
            } else {
                "本机未找到原生 codex 可执行文件，可切换到「自定义 API」或「粘贴回复」测试".to_owned()
            },
        });
    }

    // 3. Grok CLI
    let grok_bin = resolve_agent_binary(home, "grok");
    if grok_bin.is_some() || home.join(".grok").exists() {
        let available = grok_bin.is_some();
        list.push(LocalAgentCandidate {
            agent_id: "grok".to_owned(),
            name: "Grok CLI".to_owned(),
            available,
            default_model: String::new(),
            models: Vec::new(),
            binary_hint: grok_bin
                .as_ref()
                .map(|p| p.display().to_string())
                .unwrap_or_default(),
            auth_mode: if available {
                "免密钥 · 本机登录直测".to_owned()
            } else {
                "未找到 grok CLI".to_owned()
            },
            note: "直接通过 grok -p --output-format stream-json 实测本机登录模型、首字延迟与真实 tok/s".to_owned(),
        });
    }

    // 4. Claude Code CLI
    let claude_bin = resolve_agent_binary(home, "claude");
    let claude_cfg = read_claude_cli_config(home);
    if claude_bin.is_some() || claude_cfg.is_some() {
        let default_model = claude_cfg
            .as_ref()
            .map(|c| c.model.clone())
            .unwrap_or_else(|| "claude-sonnet-4-6".to_owned());
        let available = claude_bin.is_some();
        let mut models = vec![default_model.clone()];
        for extra in ["claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-4-5"] {
            if !models.iter().any(|m| m.eq_ignore_ascii_case(extra)) {
                models.push(extra.to_owned());
            }
        }
        list.push(LocalAgentCandidate {
            agent_id: "claude".to_owned(),
            name: "Claude Code".to_owned(),
            available,
            default_model,
            models,
            binary_hint: claude_bin
                .as_ref()
                .map(|p| p.display().to_string())
                .unwrap_or_default(),
            auth_mode: if available {
                "免密钥 · 本机账号直测".to_owned()
            } else {
                "仅检测到配置 · 未装原生 CLI".to_owned()
            },
            note: if available {
                "通过 claude -p --no-session-persistence --tools \"\" 实测当前登录 Claude 模型与流式速度".to_owned()
            } else {
                "未在 PATH 中找到本机 claude CLI，可使用「粘贴对话回复」或「自定义 API」检测".to_owned()
            },
        });
    }

    // 5. Gemini CLI
    if let Some(gemini_bin) = resolve_agent_binary(home, "gemini") {
        list.push(LocalAgentCandidate {
            agent_id: "gemini".to_owned(),
            name: "Gemini CLI".to_owned(),
            available: true,
            default_model: String::new(),
            models: Vec::new(),
            binary_hint: gemini_bin.display().to_string(),
            auth_mode: "免密钥 · 本机登录直测".to_owned(),
            note: "直接通过 gemini -p --output-format stream-json 实测当前登录 Gemini 模型与流式速度".to_owned(),
        });
    }

    list
}

struct LocalCliResolved {
    base_url: String,
    model: String,
    protocol: &'static str,
    key: Option<ZeroizeSecret>,
    note: String,
}

fn read_claude_cli_config(home: &Path) -> Option<LocalCliResolved> {
    let path = home.join(".claude/settings.json");
    let text = read_small_text(&path);
    let json = text
        .as_deref()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok());
    let env_obj = json.as_ref().and_then(|v| v.get("env")).and_then(|v| v.as_object());

    let pick_env = |name: &str| -> Option<String> {
        env_obj
            .and_then(|m| m.get(name))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .or_else(|| {
                std::env::var(name)
                    .ok()
                    .map(|s| s.trim().to_owned())
                    .filter(|s| !s.is_empty())
            })
    };

    let base_url = pick_env("ANTHROPIC_BASE_URL")
        .unwrap_or_else(|| "https://api.anthropic.com".to_owned());
    let model = json
        .as_ref()
        .and_then(|v| v.get("model"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .or_else(|| pick_env("ANTHROPIC_MODEL"))
        .unwrap_or_else(|| "claude-sonnet-4-6".to_owned());
    let key = pick_env("ANTHROPIC_AUTH_TOKEN")
        .or_else(|| pick_env("ANTHROPIC_API_KEY"))
        .map(ZeroizeSecret);

    if json.is_none() && key.is_none() {
        return None;
    }

    let is_custom = !base_url.to_ascii_lowercase().contains("api.anthropic.com");
    let note = if is_custom {
        "检测到自定义 Anthropic 兼容中转地址 · 密钥留在 Rust 内存不暴露给界面".to_owned()
    } else {
        "检测到 Claude Code 本机配置 · 密钥留在 Rust 内存不暴露给界面".to_owned()
    };

    Some(LocalCliResolved {
        base_url,
        model,
        protocol: "anthropic",
        key,
        note,
    })
}

fn parse_simple_toml_string(line: &str) -> Option<(&str, String)> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with('[') {
        return None;
    }
    let (k, raw_v) = trimmed.split_once('=')?;
    let key = k.trim();
    let v = raw_v.trim();
    let quote = v.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let rest = &v[1..];
    let end = rest.find(quote)?;
    Some((key, rest[..end].trim().to_owned()))
}

fn read_codex_cli_config(home: &Path) -> Option<LocalCliResolved> {
    let cfg_path = home.join(".codex/config.toml");
    let cfg_text = read_small_text(&cfg_path);

    let mut top_model: Option<String> = None;
    let mut active_provider: Option<String> = None;
    let mut top_base_url: Option<String> = None;
    let mut section = String::new();
    let mut provider_urls: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut provider_env_keys: std::collections::HashMap<String, String> = std::collections::HashMap::new();

    if let Some(ref text) = cfg_text {
        for raw_line in text.lines() {
            let line = raw_line.trim();
            if line.starts_with('[') && line.ends_with(']') {
                section = line[1..line.len() - 1].trim().to_owned();
                continue;
            }
            if let Some((k, val)) = parse_simple_toml_string(line) {
                if section.is_empty() {
                    match k {
                        "model" if !val.is_empty() => top_model = Some(val),
                        "model_provider" if !val.is_empty() => active_provider = Some(val),
                        "openai_base_url" | "base_url" if !val.is_empty() => top_base_url = Some(val),
                        _ => {}
                    }
                } else if let Some(prov) = section.strip_prefix("model_providers.") {
                    let prov_name = prov.trim().trim_matches('"').trim_matches('\'').to_owned();
                    match k {
                        "base_url" if !val.is_empty() => {
                            provider_urls.insert(prov_name, val);
                        }
                        "env_key" if !val.is_empty() => {
                            provider_env_keys.insert(prov_name, val);
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    let auth_path = home.join(".codex/auth.json");
    let auth_json = read_small_text(&auth_path)
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok());
    let auth_key = auth_json
        .as_ref()
        .and_then(|v| v.get("OPENAI_API_KEY"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    let env_key_name = active_provider
        .as_deref()
        .and_then(|p| provider_env_keys.get(p))
        .map(String::as_str)
        .unwrap_or("OPENAI_API_KEY");
    let key = auth_key
        .or_else(|| {
            std::env::var(env_key_name)
                .ok()
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
        })
        .map(ZeroizeSecret);

    let base_url = active_provider
        .as_deref()
        .and_then(|p| provider_urls.get(p).cloned())
        .or(top_base_url)
        .or_else(|| {
            std::env::var("OPENAI_BASE_URL")
                .ok()
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_else(|| "https://api.openai.com/v1".to_owned());

    let model = top_model.unwrap_or_else(|| "gpt-5.4".to_owned());

    if cfg_text.is_none() && key.is_none() {
        return None;
    }

    let is_custom = !base_url.to_ascii_lowercase().contains("api.openai.com");
    let note = if is_custom {
        "检测到 Codex 自定义 OpenAI 兼容网关 · 密钥留在 Rust 内存不暴露给界面".to_owned()
    } else {
        "检测到 Codex 本机配置 · 密钥留在 Rust 内存不暴露给界面".to_owned()
    };

    Some(LocalCliResolved {
        base_url,
        model,
        protocol: "openai",
        key,
        note,
    })
}

fn discover_endpoints_in_home(home: &Path) -> Vec<DiscoveredEndpoint> {
    let mut list = Vec::new();
    if let Some(claude) = read_claude_cli_config(home) {
        let has_key = claude.key.is_some();
        let key_hint = claude
            .key
            .as_ref()
            .map(|k| mask_secret(k.as_str()))
            .unwrap_or_default();
        list.push(DiscoveredEndpoint {
            source_id: "claude".to_owned(),
            label: "Claude Code 配置端点".to_owned(),
            protocol: claude.protocol.to_owned(),
            base_url: claude.base_url,
            model: claude.model,
            has_key,
            key_hint,
            is_local: false,
            note: claude.note,
        });
    }
    if let Some(codex) = read_codex_cli_config(home) {
        let has_key = codex.key.is_some();
        let key_hint = codex
            .key
            .as_ref()
            .map(|k| mask_secret(k.as_str()))
            .unwrap_or_default();
        list.push(DiscoveredEndpoint {
            source_id: "codex".to_owned(),
            label: "Codex 配置端点".to_owned(),
            protocol: codex.protocol.to_owned(),
            base_url: codex.base_url,
            model: codex.model,
            has_key,
            key_hint,
            is_local: false,
            note: codex.note,
        });
    }
    list
}

async fn discover_local_ollama() -> Vec<DiscoveredEndpoint> {
    let Ok(client) = Client::builder()
        .timeout(OLLAMA_DISCOVERY_TIMEOUT)
        .redirect(Policy::none())
        .build()
    else {
        return Vec::new();
    };
    let Ok(resp) = client.get("http://127.0.0.1:11434/api/tags").send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(bytes) = resp.bytes().await else {
        return Vec::new();
    };
    if bytes.len() > 64 * 1024 {
        return Vec::new();
    }
    let Ok(doc) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return Vec::new();
    };
    let Some(models) = doc.get("models").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    models
        .iter()
        .filter_map(|m| m.get("name").and_then(|n| n.as_str()))
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 96)
        .take(4)
        .map(|name| DiscoveredEndpoint {
            source_id: "ollama".to_owned(),
            label: format!("Ollama 本地 · {name}"),
            protocol: "openai".to_owned(),
            base_url: "http://127.0.0.1:11434/v1".to_owned(),
            model: name.to_owned(),
            has_key: false,
            key_hint: "本地免密钥".to_owned(),
            is_local: true,
            note: "本机 Ollama 服务在线，可直接实测本地推理首字延迟与 tok/s".to_owned(),
        })
        .collect()
}

fn is_loopback_host(host: &str) -> bool {
    let h = host.trim().trim_matches(|c| c == '[' || c == ']').to_ascii_lowercase();
    if h == "localhost" {
        return true;
    }
    if let Ok(ip) = h.parse::<IpAddr>() {
        return ip.is_loopback();
    }
    false
}

fn is_disallowed_private_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_disallowed_v4(v4),
        IpAddr::V6(v6) => is_disallowed_v6(v6),
    }
}

fn is_disallowed_v4(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        || (a == 100 && (64..=127).contains(&b))
        || a == 0
}

fn is_disallowed_v6(ip: Ipv6Addr) -> bool {
    let seg0 = ip.segments()[0];
    ip.is_unspecified()
        || ip.is_multicast()
        || (seg0 & 0xfe00) == 0xfc00
        || (seg0 & 0xffc0) == 0xfe80
        || ip.to_ipv4_mapped().is_some_and(is_disallowed_v4)
}

pub(crate) fn validate_probe_url(raw: &str) -> Result<(Url, bool), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 512 {
        return Err("请输入有效的 API Base URL（长度 1–512 字符）".to_owned());
    }
    let url = Url::parse(trimmed).map_err(|_| "API Base URL 格式无效，请填写完整 http(s):// 地址".to_owned())?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err("出于安全策略，URL 不允许内嵌用户名或密码".to_owned());
    }
    let Some(host) = url.host_str() else {
        return Err("API URL 缺少主机名".to_owned());
    };
    let host_lc = host.to_ascii_lowercase();
    let is_loopback = is_loopback_host(&host_lc);
    match url.scheme() {
        "https" => {}
        "http" if is_loopback => {}
        "http" => {
            return Err("非本机回环地址仅允许使用 https:// 加密协议".to_owned());
        }
        _ => {
            return Err("仅支持 https://（或本机 http://127.0.0.1 / localhost）协议".to_owned());
        }
    }

    if !is_loopback {
        if host_lc == "metadata.google.internal"
            || host_lc == "metadata"
            || host_lc.ends_with(".internal")
            || host_lc.ends_with(".local")
        {
            return Err("禁止向内网或云元数据地址发起检测请求".to_owned());
        }
        let bare = host_lc.trim_matches(|c| c == '[' || c == ']');
        if let Ok(ip) = bare.parse::<IpAddr>() {
            if is_disallowed_private_ip(ip) {
                return Err("禁止向内网私网段或链路本地 IP 发起检测请求".to_owned());
            }
        }
    }

    Ok((url, is_loopback))
}

pub(crate) fn resolve_protocol(requested: Option<&str>, base_url: &Url, model: &str) -> &'static str {
    match requested.map(str::trim).map(str::to_ascii_lowercase).as_deref() {
        Some("anthropic") => return "anthropic",
        Some("openai") => return "openai",
        _ => {}
    }
    let host = base_url.host_str().unwrap_or("").to_ascii_lowercase();
    let path = base_url.path().to_ascii_lowercase();
    let model_lc = model.trim().to_ascii_lowercase();

    if path.ends_with("/messages") || host.contains("anthropic") {
        return "anthropic";
    }
    if path.ends_with("/chat/completions")
        || host.contains("openai.com")
        || host.contains("openrouter.ai")
        || host.contains("deepseek.com")
        || host.contains("x.ai")
        || host.contains("groq.com")
        || base_url.port() == Some(11434)
    {
        return "openai";
    }
    if model_lc.starts_with("claude") && !path.contains("openai") {
        return "anthropic";
    }
    "openai"
}

pub(crate) fn build_endpoint_url(base: &Url, protocol: &str) -> Result<Url, String> {
    let mut s = base.as_str().trim_end_matches('/').to_owned();
    let lower = s.to_ascii_lowercase();
    if protocol == "anthropic" {
        if !lower.ends_with("/messages") {
            if lower.ends_with("/v1") {
                s.push_str("/messages");
            } else {
                s.push_str("/v1/messages");
            }
        }
    } else if !lower.ends_with("/chat/completions") {
        if lower.ends_with("/v1") {
            s.push_str("/chat/completions");
        } else {
            s.push_str("/v1/chat/completions");
        }
    }
    Url::parse(&s).map_err(|_| "无法构造目标检测接口 URL".to_owned())
}

#[derive(Default)]
pub(crate) struct SseParseAcc {
    pub returned_model: Option<String>,
    pub text: String,
    pub thinking_text: String,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub reasoning_tokens: u64,
    pub saw_sse_events: bool,
    pub saw_done_marker: bool,
    pub chunk_count: u64,
    pub max_chunk_chars: usize,
    pub first_token_at: Option<Instant>,
    pub last_token_at: Option<Instant>,
    pub turn_started_at: Option<Instant>,
    pub api_duration_ms: Option<u64>,
    pub auth_source: Option<String>,
    pub request_id: Option<String>,
    pub raw_error: Option<String>,
}

impl SseParseAcc {
    fn observe_text(&mut self, piece: &str, now: Instant) {
        if piece.is_empty() {
            return;
        }
        if self.first_token_at.is_none() {
            self.first_token_at = Some(now);
        }
        self.last_token_at = Some(now);
        self.chunk_count += 1;
        let char_len = piece.chars().count();
        if char_len > self.max_chunk_chars {
            self.max_chunk_chars = char_len;
        }
        self.text.push_str(piece);
    }

    fn observe_thinking(&mut self, piece: &str, now: Instant) {
        if piece.is_empty() {
            return;
        }
        if self.first_token_at.is_none() {
            self.first_token_at = Some(now);
        }
        self.last_token_at = Some(now);
        self.chunk_count += 1;
        if self.thinking_text.len() < 4096 {
            self.thinking_text.push_str(piece);
        }
    }

    pub(crate) fn ingest_cli_ndjson(&mut self, line: &str, agent_id: &str, now: Instant) {
        let trimmed = line.trim();
        if !trimmed.starts_with('{') {
            return;
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            return;
        };
        self.saw_sse_events = true;

        match agent_id {
            "antigravity" => {
                let ev = v.get("event").and_then(|x| x.as_str()).unwrap_or("");
                match ev {
                    "init" => {
                        self.turn_started_at = Some(now);
                        if let Some(m) = v.get("init").and_then(|i| i.get("model")).and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                            self.returned_model = Some(m.to_owned());
                        }
                    }
                    "step_update" => {
                        if let Some(su) = v.get("step_update") {
                            let step_type = su.get("step_type").and_then(|x| x.as_str()).unwrap_or("");
                            if step_type == "user_input" {
                                self.turn_started_at = Some(now);
                            }
                            if let Some(delta) = su.get("text_delta").and_then(|x| x.as_str()) {
                                self.observe_text(delta, now);
                            }
                            if let Some(th) = su.get("thinking_delta").and_then(|x| x.as_str()) {
                                self.observe_thinking(th, now);
                            }
                            if let Some(secs) = su.get("duration_seconds").and_then(|x| x.as_f64()).filter(|s| *s > 0.0) {
                                self.api_duration_ms = Some((secs * 1000.0).round() as u64);
                            }
                            if let Some(u) = su.get("usage") {
                                self.input_tokens = u.get("input_tokens").and_then(|x| x.as_u64()).unwrap_or(self.input_tokens);
                                self.output_tokens = self.output_tokens.max(u.get("output_tokens").and_then(|x| x.as_u64()).unwrap_or(0));
                                self.cache_read_tokens = u.get("cache_read_tokens").and_then(|x| x.as_u64()).unwrap_or(self.cache_read_tokens);
                                self.reasoning_tokens = self.reasoning_tokens.max(u.get("thinking_tokens").and_then(|x| x.as_u64()).unwrap_or(0));
                            }
                        }
                    }
                    "result" => {
                        self.saw_done_marker = true;
                        if let Some(res) = v.get("result") {
                            if self.text.trim().is_empty() {
                                if let Some(resp) = res.get("response").and_then(|x| x.as_str()) {
                                    self.observe_text(resp, now);
                                }
                            }
                            if let Some(m) = res.get("model").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                                self.returned_model = Some(m.to_owned());
                            }
                            if self.api_duration_ms.is_none() {
                                if let Some(secs) = res.get("duration_seconds").and_then(|x| x.as_f64()).filter(|s| *s > 0.0) {
                                    self.api_duration_ms = Some((secs * 1000.0).round() as u64);
                                }
                            }
                            if let Some(u) = res.get("usage") {
                                self.input_tokens = u.get("input_tokens").and_then(|x| x.as_u64()).unwrap_or(self.input_tokens);
                                self.output_tokens = self.output_tokens.max(u.get("output_tokens").and_then(|x| x.as_u64()).unwrap_or(0));
                                self.cache_read_tokens = u.get("cache_read_tokens").and_then(|x| x.as_u64()).unwrap_or(self.cache_read_tokens);
                                self.reasoning_tokens = self.reasoning_tokens.max(u.get("thinking_tokens").and_then(|x| x.as_u64()).unwrap_or(0));
                            }
                            if res.get("status").and_then(|x| x.as_str()).is_some_and(|s| s != "SUCCESS") {
                                if let Some(err) = res.get("error").and_then(|x| x.as_str()) {
                                    self.raw_error = Some(err.to_owned());
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            "codex" => {
                let kind = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
                match kind {
                    "turn.started" => {
                        self.turn_started_at = Some(now);
                    }
                    "item.delta" | "response.output_text.delta" => {
                        if let Some(d) = v.get("delta").and_then(|x| x.as_str()) {
                            self.observe_text(d, now);
                        }
                    }
                    "item.completed" => {
                        if let Some(item) = v.get("item") {
                            let item_type = item.get("type").and_then(|x| x.as_str()).unwrap_or("");
                            if item_type == "agent_message" {
                                if let Some(txt) = item.get("text").and_then(|x| x.as_str()) {
                                    if self.text.trim().is_empty() {
                                        self.observe_text(txt, now);
                                    }
                                }
                            } else if item_type == "reasoning" {
                                if let Some(txt) = item.get("text").and_then(|x| x.as_str()) {
                                    self.observe_thinking(txt, now);
                                }
                            }
                        }
                    }
                    "turn.completed" => {
                        self.saw_done_marker = true;
                        if let Some(m) = v.get("model").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                            self.returned_model = Some(m.to_owned());
                        }
                        if let Some(u) = v.get("usage") {
                            self.input_tokens = u.get("input_tokens").and_then(|x| x.as_u64()).unwrap_or(self.input_tokens);
                            self.cache_read_tokens = u.get("cached_input_tokens").and_then(|x| x.as_u64()).unwrap_or(self.cache_read_tokens);
                            self.output_tokens = self.output_tokens.max(u.get("output_tokens").and_then(|x| x.as_u64()).unwrap_or(0));
                            self.reasoning_tokens = self.reasoning_tokens.max(u.get("reasoning_output_tokens").and_then(|x| x.as_u64()).unwrap_or(0));
                        }
                    }
                    "error" | "turn.failed" => {
                        if let Some(msg) = v.get("message").or_else(|| v.get("error").and_then(|e| e.get("message"))).and_then(|x| x.as_str()) {
                            self.raw_error = Some(msg.to_owned());
                        }
                    }
                    _ => {}
                }
            }
            "grok" | "claude" => {
                let kind = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
                match kind {
                    "system" => {
                        self.turn_started_at = Some(now);
                        if let Some(m) = v.get("model").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                            self.returned_model = Some(m.to_owned());
                        }
                        if let Some(src) = v.get("apiKeySource").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                            self.auth_source = Some(src.to_owned());
                        }
                    }
                    "thinking" => {
                        if let Some(txt) = v.get("text").and_then(|x| x.as_str()) {
                            self.observe_thinking(txt, now);
                        }
                    }
                    "stream_event" => {
                        if let Some(ev) = v.get("event") {
                            if let Some(txt) = ev.get("delta").and_then(|d| d.get("text")).and_then(|x| x.as_str()) {
                                self.observe_text(txt, now);
                            }
                            if let Some(th) = ev.get("delta").and_then(|d| d.get("thinking")).and_then(|x| x.as_str()) {
                                self.observe_thinking(th, now);
                            }
                        }
                    }
                    "assistant" => {
                        if let Some(msg) = v.get("message") {
                            if let Some(m) = msg.get("model").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                                self.returned_model = Some(m.to_owned());
                            }
                            if let Some(arr) = msg.get("content").and_then(|x| x.as_array()) {
                                let mut full = String::new();
                                for b in arr {
                                    if let Some(txt) = b.get("text").and_then(|x| x.as_str()) {
                                        full.push_str(txt);
                                    }
                                    if let Some(th) = b.get("thinking").and_then(|x| x.as_str()) {
                                        self.observe_thinking(th, now);
                                    }
                                }
                                if !full.is_empty() && full.len() > self.text.len() {
                                    let delta = full.strip_prefix(&self.text).unwrap_or(&full).to_owned();
                                    if full.starts_with(&self.text) {
                                        self.observe_text(&delta, now);
                                    } else {
                                        self.text.clear();
                                        self.observe_text(&full, now);
                                    }
                                }
                            }
                            if let Some(u) = msg.get("usage") {
                                self.input_tokens = u.get("input_tokens").and_then(|x| x.as_u64()).unwrap_or(self.input_tokens);
                                self.output_tokens = self.output_tokens.max(u.get("output_tokens").and_then(|x| x.as_u64()).unwrap_or(0));
                                self.cache_read_tokens = u.get("cache_read_input_tokens").and_then(|x| x.as_u64()).unwrap_or(self.cache_read_tokens);
                            }
                        }
                    }
                    "result" => {
                        self.saw_done_marker = true;
                        if let Some(rid) = v.get("request_id").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                            self.request_id = Some(rid.to_owned());
                        }
                        if let Some(ms) = v.get("duration_api_ms").or_else(|| v.get("duration_ms")).and_then(|x| x.as_u64()).filter(|ms| *ms > 0) {
                            self.api_duration_ms = Some(ms);
                        }
                        if self.text.trim().is_empty() {
                            if let Some(res) = v.get("result").and_then(|x| x.as_str()) {
                                self.observe_text(res, now);
                            }
                        }
                        if let Some(u) = v.get("usage") {
                            let inp = u.get("inputTokens").or_else(|| u.get("input_tokens")).and_then(|x| x.as_u64());
                            let out = u.get("outputTokens").or_else(|| u.get("output_tokens")).and_then(|x| x.as_u64());
                            let cache = u.get("cacheReadTokens").or_else(|| u.get("cache_read_input_tokens")).and_then(|x| x.as_u64());
                            let reas = u.get("reasoningTokens").or_else(|| u.get("reasoning_tokens")).and_then(|x| x.as_u64());
                            if let Some(x) = inp { self.input_tokens = x; }
                            if let Some(x) = out { self.output_tokens = self.output_tokens.max(x); }
                            if let Some(x) = cache { self.cache_read_tokens = x; }
                            if let Some(x) = reas { self.reasoning_tokens = self.reasoning_tokens.max(x); }
                        }
                        if v.get("is_error").and_then(|x| x.as_bool()) == Some(true) {
                            if let Some(err) = v.get("result").and_then(|x| x.as_str()) {
                                self.raw_error = Some(err.to_owned());
                            }
                        }
                    }
                    _ => {}
                }
            }
            "gemini" => {
                let kind = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
                match kind {
                    "init" => {
                        self.turn_started_at = Some(now);
                        if let Some(m) = v.get("model").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                            self.returned_model = Some(m.to_owned());
                        }
                    }
                    "message" => {
                        if v.get("role").and_then(|x| x.as_str()) == Some("assistant") {
                            if let Some(c) = v.get("content").and_then(|x| x.as_str()) {
                                self.observe_text(c, now);
                            }
                        }
                    }
                    "result" => {
                        self.saw_done_marker = true;
                        if let Some(st) = v.get("stats") {
                            self.input_tokens = st.get("input_tokens").and_then(|x| x.as_u64()).unwrap_or(self.input_tokens);
                            self.output_tokens = self.output_tokens.max(st.get("output_tokens").and_then(|x| x.as_u64()).unwrap_or(0));
                            if let Some(ms) = st.get("duration_ms").and_then(|x| x.as_u64()).filter(|ms| *ms > 0) {
                                self.api_duration_ms = Some(ms);
                            }
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }

    pub(crate) fn ingest_sse_data(&mut self, data: &str, protocol: &str, now: Instant) {
        let trimmed = data.trim();
        if trimmed.is_empty() {
            return;
        }
        self.saw_sse_events = true;
        if trimmed == "[DONE]" {
            self.saw_done_marker = true;
            return;
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            return;
        };

        if protocol == "anthropic" {
            let kind = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
            match kind {
                "message_start" => {
                    if let Some(msg) = v.get("message") {
                        if let Some(m) = msg.get("model").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                            self.returned_model = Some(m.to_owned());
                        }
                        if let Some(u) = msg.get("usage") {
                            self.input_tokens = u.get("input_tokens").and_then(|x| x.as_u64()).unwrap_or(self.input_tokens);
                            self.cache_read_tokens = u.get("cache_read_input_tokens").and_then(|x| x.as_u64()).unwrap_or(self.cache_read_tokens);
                            self.output_tokens = self.output_tokens.max(u.get("output_tokens").and_then(|x| x.as_u64()).unwrap_or(0));
                        }
                    }
                }
                "content_block_delta" => {
                    if let Some(delta) = v.get("delta") {
                        if let Some(txt) = delta.get("text").and_then(|x| x.as_str()) {
                            self.observe_text(txt, now);
                        }
                        if let Some(th) = delta.get("thinking").and_then(|x| x.as_str()) {
                            self.observe_thinking(th, now);
                        }
                    }
                }
                "message_delta" => {
                    if let Some(u) = v.get("usage") {
                        if let Some(out) = u.get("output_tokens").and_then(|x| x.as_u64()) {
                            self.output_tokens = self.output_tokens.max(out);
                        }
                    }
                }
                "message_stop" => {
                    self.saw_done_marker = true;
                }
                _ => {}
            }
            return;
        }

        if let Some(m) = v.get("model").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
            self.returned_model = Some(m.to_owned());
        }
        if let Some(choices) = v.get("choices").and_then(|x| x.as_array()) {
            for ch in choices {
                if let Some(delta) = ch.get("delta") {
                    if let Some(txt) = delta.get("content").and_then(|x| x.as_str()) {
                        self.observe_text(txt, now);
                    }
                    if let Some(th) = delta
                        .get("reasoning_content")
                        .or_else(|| delta.get("reasoning"))
                        .and_then(|x| x.as_str())
                    {
                        self.observe_thinking(th, now);
                    }
                }
            }
        }
        if let Some(u) = v.get("usage") {
            if let Some(i) = u.get("prompt_tokens").or_else(|| u.get("input_tokens")).and_then(|x| x.as_u64()) {
                self.input_tokens = i;
            }
            if let Some(o) = u.get("completion_tokens").or_else(|| u.get("output_tokens")).and_then(|x| x.as_u64()) {
                self.output_tokens = self.output_tokens.max(o);
            }
            if let Some(cached) = u
                .get("prompt_tokens_details")
                .and_then(|d| d.get("cached_tokens"))
                .and_then(|x| x.as_u64())
            {
                self.cache_read_tokens = cached;
            }
            if let Some(rt) = u
                .get("completion_tokens_details")
                .and_then(|d| d.get("reasoning_tokens"))
                .and_then(|x| x.as_u64())
            {
                self.reasoning_tokens = rt;
            }
        }
    }

    pub(crate) fn ingest_non_stream_json(&mut self, body: &[u8], protocol: &str, now: Instant) {
        let Ok(v) = serde_json::from_slice::<serde_json::Value>(body) else {
            return;
        };
        if let Some(m) = v.get("model").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
            self.returned_model = Some(m.to_owned());
        }
        if protocol == "anthropic" {
            if let Some(blocks) = v.get("content").and_then(|x| x.as_array()) {
                for b in blocks {
                    if let Some(txt) = b.get("text").and_then(|x| x.as_str()) {
                        self.observe_text(txt, now);
                    }
                    if let Some(th) = b.get("thinking").and_then(|x| x.as_str()) {
                        self.observe_thinking(th, now);
                    }
                }
            }
            if let Some(u) = v.get("usage") {
                self.input_tokens = u.get("input_tokens").and_then(|x| x.as_u64()).unwrap_or(0);
                self.output_tokens = u.get("output_tokens").and_then(|x| x.as_u64()).unwrap_or(0);
                self.cache_read_tokens = u.get("cache_read_input_tokens").and_then(|x| x.as_u64()).unwrap_or(0);
            }
        } else {
            if let Some(choices) = v.get("choices").and_then(|x| x.as_array()) {
                for ch in choices {
                    if let Some(msg) = ch.get("message") {
                        if let Some(txt) = msg.get("content").and_then(|x| x.as_str()) {
                            self.observe_text(txt, now);
                        }
                        if let Some(th) = msg
                            .get("reasoning_content")
                            .or_else(|| msg.get("reasoning"))
                            .and_then(|x| x.as_str())
                        {
                            self.observe_thinking(th, now);
                        }
                    }
                }
            }
            if let Some(u) = v.get("usage") {
                self.input_tokens = u.get("prompt_tokens").and_then(|x| x.as_u64()).unwrap_or(0);
                self.output_tokens = u.get("completion_tokens").and_then(|x| x.as_u64()).unwrap_or(0);
            }
        }
    }
}

fn family_of(model: &str) -> &'static str {
    let m = model.trim().to_ascii_lowercase();
    if m.contains("claude") || m.contains("opus") || m.contains("sonnet") || m.contains("haiku") || m.contains("anthropic") {
        return "claude";
    }
    if m.contains("gpt") || m.contains("codex") || m.contains("terra") || m.starts_with("o1") || m.starts_with("o3") || m.starts_with("o4") || m.contains("openai") || m.contains("chatgpt") {
        return "openai";
    }
    if m.contains("gemini") || m.contains("neon") || m.contains("carbon") || m.contains("helium") || m.contains("hydrogen") || m.contains("antigravity") || m.contains("google") {
        return "gemini";
    }
    if m.contains("deepseek") {
        return "deepseek";
    }
    if m.contains("grok") || m.contains("xai") {
        return "grok";
    }
    if m.contains("qwen") {
        return "qwen";
    }
    if m.contains("kimi") || m.contains("moonshot") {
        return "kimi";
    }
    if m.contains("glm") {
        return "glm";
    }
    if m.contains("minimax") {
        return "minimax";
    }
    if m.contains("llama") {
        return "llama";
    }
    "unknown"
}

fn claude_tier(model: &str) -> Option<&'static str> {
    let m = model.to_ascii_lowercase();
    if m.contains("opus") {
        Some("opus")
    } else if m.contains("sonnet") {
        Some("sonnet")
    } else if m.contains("haiku") {
        Some("haiku")
    } else {
        None
    }
}

fn openai_tier(model: &str) -> Option<&'static str> {
    let m = model.to_ascii_lowercase();
    if m.contains("nano") {
        Some("nano")
    } else if m.contains("mini") {
        Some("mini")
    } else if m.contains("gpt-6") || m.contains("terra") {
        Some("gpt-6")
    } else if m.contains("gpt-5") || m.contains("codex") {
        Some("gpt-5")
    } else if m.contains("gpt-4.1") {
        Some("gpt-4.1")
    } else if m.contains("gpt-4o") {
        Some("gpt-4o")
    } else if m.starts_with("o3") || m.contains("-o3") {
        Some("o3")
    } else {
        None
    }
}

pub(crate) fn evaluate_model_id_match(declared: &str, returned: &str) -> (&'static str, String, i32) {
    let d = declared.trim().to_ascii_lowercase();
    let r = returned.trim().to_ascii_lowercase();
    if r.is_empty() {
        return (
            "warn",
            "服务端响应未返回 model 字段，无法做响应模型 ID 核验".to_owned(),
            -12,
        );
    }
    if d.is_empty() || d == "默认当前模型" {
        return (
            "pass",
            format!("本机 Agent 当前实际响应模型为 `{returned}`"),
            0,
        );
    }
    let d_bare = d.rsplit('/').next().unwrap_or(&d);
    let r_bare = r.rsplit('/').next().unwrap_or(&r);
    if d_bare == r_bare || r_bare.starts_with(&format!("{d_bare}-")) || d_bare.starts_with(&format!("{r_bare}-")) {
        return (
            "pass",
            format!("返回模型 `{returned}` 与声明 `{declared}` 完全匹配（含官方日期快照后缀兼容）"),
            0,
        );
    }

    let df = family_of(d_bare);
    let rf = family_of(r_bare);
    if df != "unknown" && rf != "unknown" && df != rf {
        return (
            "fail",
            format!("严重不一致：请求声明 `{declared}`（{df} 系），服务端实际返回 `{returned}`（{rf} 系），存在明确换模！"),
            -50,
        );
    }
    if df == "claude" && claude_tier(d_bare) != claude_tier(r_bare) {
        return (
            "fail",
            format!("档位不一致：请求 `{declared}`，服务端返回 `{returned}`，疑似被降级或改道！"),
            -42,
        );
    }
    if df == "openai" && openai_tier(d_bare) != openai_tier(r_bare) {
        return (
            "fail",
            format!("档位不一致：请求 `{declared}`，服务端返回 `{returned}`，疑似降级至轻量模型！"),
            -42,
        );
    }

    (
        "warn",
        format!("模型名存在差异：请求 `{declared}`，返回 `{returned}`（同家族不同版本/别名，建议核对路由规则）"),
        -15,
    )
}

fn extract_json_object(raw: &str) -> Option<serde_json::Value> {
    let trimmed = raw.trim();
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) {
        if v.is_object() {
            return Some(v);
        }
    }
    let start = trimmed.find('{')?;
    let end = trimmed.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str::<serde_json::Value>(&trimmed[start..=end])
        .ok()
        .filter(|v| v.is_object())
}

pub(crate) fn evaluate_forensic_reply(
    declared_model: &str,
    raw_text: &str,
) -> (FingerprintCheck, Option<String>, i32) {
    let Some(obj) = extract_json_object(raw_text) else {
        return (
            FingerprintCheck {
                id: "behavior".to_owned(),
                title: "确定性推理、代码与格式微探针".to_owned(),
                status: "warn".to_owned(),
                detail: "模型未严格返回纯 JSON（含多余文本、触发了工具或被截断），结构化指令遵循度偏弱".to_owned(),
            },
            None,
            -14,
        );
    };

    let r_ok = obj.get("r_count").and_then(|v| v.as_i64()) == Some(3);
    let rev_ok = obj.get("rev").and_then(|v| v.as_str()).map(str::trim) == Some("6202-waPebiV");
    let math_ok = obj.get("math").and_then(|v| v.as_i64()) == Some(372);
    let has_logic = obj.get("logic").is_some();
    let logic_ok = obj
        .get("logic")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_ascii_lowercase())
        .as_deref()
        == Some("no");
    let has_code = obj.get("code_out").is_some();
    let code_ok = obj.get("code_out").and_then(|v| v.as_i64()) == Some(35);

    let claimed = obj
        .get("claimed_model")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    let mut total_items = 3usize;
    let mut passed = [r_ok, rev_ok, math_ok].into_iter().filter(|b| *b).count();
    let mut item_labels = vec![
        format!("字符计数(r=3){}", if r_ok { "✓" } else { "✗" }),
        format!("精确反转{}", if rev_ok { "✓" } else { "✗" }),
        format!("算术(372){}", if math_ok { "✓" } else { "✗" }),
    ];
    if has_logic {
        total_items += 1;
        if logic_ok {
            passed += 1;
        }
        item_labels.push(format!("三段论逻辑(no){}", if logic_ok { "✓" } else { "✗" }));
    }
    if has_code {
        total_items += 1;
        if code_ok {
            passed += 1;
        }
        item_labels.push(format!("Python 推导(35){}", if code_ok { "✓" } else { "✗" }));
    }

    let mut delta = 0i32;
    let mut family_conflict = false;
    let mut identity_note = String::new();
    if let Some(ref self_id) = claimed {
        let df = family_of(declared_model);
        let sf = family_of(self_id);
        if df != "unknown" && sf != "unknown" && df != sf {
            family_conflict = true;
            delta -= 22;
            identity_note = format!("；自报家族「{self_id}」与声明 {df} 冲突（仅供参考，系统提示词亦可能影响）");
        } else {
            identity_note = format!("；自报身份「{self_id}」");
        }
    }

    if passed < total_items {
        delta -= ((total_items - passed) as i32) * 7;
    }

    let status = if family_conflict {
        "fail"
    } else if passed == total_items {
        "pass"
    } else if passed + 1 >= total_items {
        "warn"
    } else {
        "fail"
    };

    (
        FingerprintCheck {
            id: "behavior".to_owned(),
            title: "确定性推理、代码与格式微探针".to_owned(),
            status: status.to_owned(),
            detail: format!("精确微测 {passed}/{total_items} 通过：{}{}", item_labels.join(" · "), identity_note),
        },
        claimed,
        delta,
    )
}

fn inspect_headers(
    headers: &HeaderMap,
    endpoint: &Url,
    protocol: &str,
    is_loopback: bool,
) -> (FingerprintCheck, Vec<String>, bool, i32) {
    let get_h = |name: &str| -> Option<String> {
        headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(64).collect::<String>())
    };

    let mut ev = Vec::new();
    let host = endpoint.host_str().unwrap_or("").to_ascii_lowercase();
    let req_id = get_h("request-id").or_else(|| get_h("x-request-id"));
    let has_anthropic_rl = headers.contains_key("anthropic-ratelimit-requests-limit")
        || headers.contains_key("anthropic-ratelimit-tokens-limit")
        || headers.contains_key("anthropic-organization-id");
    let has_openai_hdr = headers.contains_key("openai-organization")
        || headers.contains_key("openai-processing-ms")
        || headers.contains_key("openai-version");
    let cf_ray = get_h("cf-ray");
    let server = get_h("server");
    let x_oneapi = get_h("x-oneapi-request-id").or_else(|| get_h("x-newapi-request-id"));

    if let Some(ref id) = req_id {
        let prefix = id.split('_').next().unwrap_or("");
        ev.push(format!("Request-ID 形态：{}", if id.len() > 18 { format!("{}… (len={})", &id[..12], id.len()) } else { id.clone() }));
        if !prefix.is_empty() && id.contains('_') {
            ev.push(format!("ID 前缀特征：{prefix}_*"));
        }
    }
    if has_anthropic_rl {
        ev.push("响应头含官方 anthropic-ratelimit-* / organization 签名".to_owned());
    }
    if let Some(ms) = get_h("openai-processing-ms") {
        ev.push(format!("OpenAI 服务端处理耗时头：openai-processing-ms={ms}ms"));
    } else if has_openai_hdr {
        ev.push("响应头含官方 openai-* 协议签名".to_owned());
    }
    if let Some(ref s) = server {
        ev.push(format!("Server 头：{s}"));
    }
    if cf_ray.is_some() {
        ev.push("经过 Cloudflare 边缘节点 (cf-ray)".to_owned());
    }
    if x_oneapi.is_some() {
        ev.push("检测到 One-API / New-API 兼容中转网关头".to_owned());
    }

    if is_loopback {
        return (
            FingerprintCheck {
                id: "headers".to_owned(),
                title: "接入链路与 HTTP 协议头指纹".to_owned(),
                status: "info".to_owned(),
                detail: format!("本机回环推理端点（{host}），适合验证本地模型加载与实测生成速度"),
            },
            ev,
            false,
            0,
        );
    }

    let is_official_host = host == "api.anthropic.com" || host == "api.openai.com";
    if is_official_host && ((protocol == "anthropic" && has_anthropic_rl) || (protocol == "openai" && has_openai_hdr)) {
        return (
            FingerprintCheck {
                id: "headers".to_owned(),
                title: "接入链路与 HTTP 协议头指纹".to_owned(),
                status: "pass".to_owned(),
                detail: format!("直连官方域名 `{host}`，且响应头携带完整官方限流/组织签名"),
            },
            ev,
            false,
            0,
        );
    }

    if x_oneapi.is_some() || !is_official_host {
        let via_note = if has_anthropic_rl || has_openai_hdr {
            format!("经由第三方域名 `{host}` 转发，但保留了上游官方特征头（可能是透明反代/中转）")
        } else {
            format!("非官方直连域名 `{host}` 且未见原厂限流签名头（属于第三方 API 中转或兼容网关）")
        };
        return (
            FingerprintCheck {
                id: "headers".to_owned(),
                title: "接入链路与 HTTP 协议头指纹".to_owned(),
                status: "warn".to_owned(),
                detail: via_note,
            },
            ev,
            true,
            -8,
        );
    }

    (
        FingerprintCheck {
            id: "headers".to_owned(),
            title: "接入链路与 HTTP 协议头指纹".to_owned(),
            status: "pass".to_owned(),
            detail: format!("连接到 `{host}`，协议头结构正常"),
        },
        ev,
        false,
        0,
    )
}

fn assemble_report(
    declared_model: &str,
    protocol: &str,
    endpoint: &Url,
    is_loopback: bool,
    status_code: u16,
    headers: &HeaderMap,
    acc: SseParseAcc,
    started_at: Instant,
    finished_at: Instant,
) -> FingerprintReport {
    let total_ms = finished_at.duration_since(started_at).as_millis() as u64;
    let ttft_ms = acc
        .first_token_at
        .map(|t| t.saturating_duration_since(started_at).as_millis() as u64);
    let gen_ms = match (acc.first_token_at, acc.last_token_at) {
        (Some(f), Some(l)) if l > f => Some(l.duration_since(f).as_millis() as u64),
        _ => None,
    };

    let total_chars = acc.text.chars().count() + acc.thinking_text.chars().count();
    let (output_tokens, output_estimated) = if acc.output_tokens > 0 {
        (acc.output_tokens, false)
    } else if total_chars > 0 {
        (((total_chars as f64 / 3.6).ceil() as u64).max(1), true)
    } else {
        (0, true)
    };

    let speed_ms = gen_ms
        .filter(|ms| *ms >= 80)
        .or_else(|| (total_ms >= 150).then_some(total_ms));
    let stream_tps = speed_ms
        .filter(|_| output_tokens > 0)
        .map(|ms| output_tokens as f64 * 1000.0 / ms as f64)
        .filter(|v| v.is_finite() && *v > 0.0 && *v < 3_000.0)
        .map(|v| (v * 10.0).round() / 10.0);

    let text_chars = acc.text.chars().count().max(1);
    let max_chunk_share_pct = ((acc.max_chunk_chars * 100) / text_chars).min(100) as u8;
    let pseudo_stream_suspected = !acc.saw_sse_events
        || (text_chars >= 90 && (acc.chunk_count <= 2 || max_chunk_share_pct >= 85));

    let returned_model = acc.returned_model.clone().unwrap_or_default();
    let pricing_model = if returned_model.is_empty() {
        declared_model
    } else {
        returned_model.as_str()
    };
    let pricing = lookup_model_pricing(pricing_model);
    let (est_probe_cost_usd, _) = compute_cost_usd(
        acc.input_tokens,
        acc.cache_read_tokens,
        0,
        output_tokens,
        &pricing,
    );

    let mut score: i32 = 100;
    let mut checks = Vec::new();
    let mut evidence = Vec::new();

    let (id_status, id_detail, id_delta) = evaluate_model_id_match(declared_model, &returned_model);
    score += id_delta;
    checks.push(FingerprintCheck {
        id: "model_id".to_owned(),
        title: "声明模型 vs 响应模型 ID 核验".to_owned(),
        status: id_status.to_owned(),
        detail: id_detail,
    });

    let (hdr_check, hdr_ev, is_relay, hdr_delta) =
        inspect_headers(headers, endpoint, protocol, is_loopback);
    score += hdr_delta;
    evidence.extend(hdr_ev);
    checks.push(hdr_check);

    let (stream_status, stream_detail, stream_delta) = if !acc.saw_sse_events {
        (
            "warn",
            format!("尽管请求了 stream=true，服务端返回非 SSE 整包响应（共 {total_ms}ms），无法验证逐 Token 流式输出"),
            -15,
        )
    } else if pseudo_stream_suspected {
        (
            "warn",
            format!(
                "疑似缓存/伪流式：仅收到 {} 个分片，单分片占比 {}%（TTFT {}ms）",
                acc.chunk_count,
                max_chunk_share_pct,
                ttft_ms.unwrap_or(total_ms)
            ),
            -14,
        )
    } else {
        let tps_str = stream_tps
            .map(|v| format!("{v:.1} tok/s"))
            .unwrap_or_else(|| "—".to_owned());
        (
            "pass",
            format!(
                "真实逐片 SSE 流式输出：共 {} 个分片，首字延迟 {}ms，实测速率 {}{}",
                acc.chunk_count,
                ttft_ms.unwrap_or(total_ms),
                tps_str,
                if output_estimated { "（按字符估算 Token）" } else { "" }
            ),
            0,
        )
    };
    score += stream_delta;
    checks.push(FingerprintCheck {
        id: "streaming".to_owned(),
        title: "真实 SSE 流式节律与速度测绘".to_owned(),
        status: stream_status.to_owned(),
        detail: stream_detail,
    });

    let has_usage = acc.input_tokens > 0 || acc.output_tokens > 0;
    let has_thinking = !acc.thinking_text.is_empty() || acc.reasoning_tokens > 0;
    let schema_status = if has_usage && acc.saw_done_marker {
        "pass"
    } else if has_usage || acc.saw_sse_events {
        "info"
    } else {
        score -= 8;
        "warn"
    };
    checks.push(FingerprintCheck {
        id: "schema".to_owned(),
        title: "协议帧格式与 Usage 计量完整度".to_owned(),
        status: schema_status.to_owned(),
        detail: format!(
            "{} 协议 · Usage 计量{} · 结束帧{} · 深度思考通道{}",
            if protocol == "anthropic" { "Anthropic Messages" } else { "OpenAI Chat Completions" },
            if has_usage {
                format!("完整（入 {} / 出 {}）", acc.input_tokens, acc.output_tokens)
            } else {
                "缺失（中转未回传 usage）".to_owned()
            },
            if acc.saw_done_marker { "完整" } else { "未见标准终结帧" },
            if has_thinking { "已触发" } else { "未触发" }
        ),
    });

    let (beh_check, claimed_opt, beh_delta) = evaluate_forensic_reply(declared_model, &acc.text);
    score += beh_delta;
    if let Some(c) = claimed_opt {
        evidence.push(format!("模型自报身份：{c}"));
    }
    checks.push(beh_check);

    evidence.push(format!(
        "实测延迟：总耗时 {total_ms}ms · 首字 TTFT {}ms · 生成段 {}ms",
        ttft_ms.map(|v| v.to_string()).unwrap_or_else(|| "—".to_owned()),
        gen_ms.map(|v| v.to_string()).unwrap_or_else(|| "—".to_owned())
    ));
    if let Some(tps) = stream_tps {
        evidence.push(format!(
            "实测生成速率：{tps:.1} tok/s（输出 {output_tokens} tok{} · 单次探针估费 ${est_probe_cost_usd:.4}）",
            if output_estimated { " 估算" } else { "" }
        ));
    }

    let clamped_score = score.clamp(0, 100) as u8;
    let has_hard_fail = checks.iter().any(|c| c.status == "fail");
    let (verdict, verdict_title, summary) = if has_hard_fail || clamped_score < 60 {
        (
            "mismatch_warning",
            "存在明显异常（疑似换模或降级）",
            "检测到返回模型标识、档位或行为指纹与声明模型存在冲突，请查看下方逐项证据核实上游路由。",
        )
    } else if is_relay || pseudo_stream_suspected || clamped_score < 85 {
        (
            "relay_likely",
            "模型特征基本一致（第三方中转 / 兼容网关）",
            "返回模型标识与基础推理表现一致，但链路或流式特征显示经过第三方中转/网关转发，请注意延迟与计费口径。",
        )
    } else {
        (
            "consistent",
            "指纹高度一致",
            "响应模型 ID、流式分片节律、协议头特征与确定性推理探针均与声明模型吻合。",
        )
    };

    let preview: String = acc.text.trim().chars().take(240).collect();

    FingerprintReport {
        verdict: verdict.to_owned(),
        verdict_title: verdict_title.to_owned(),
        score: clamped_score,
        summary: summary.to_owned(),
        caveat: "诚实说明：黑盒接口指纹可客观捕捉模型 ID 篡改、降级、伪流式与中转头特征，但无法 100% 证明远端服务器私有权重哈希；请结合多项证据综合判断。".to_owned(),
        protocol_used: protocol.to_owned(),
        endpoint_host: endpoint.host_str().unwrap_or("").to_owned(),
        declared_model: declared_model.to_owned(),
        returned_model: if returned_model.is_empty() {
            "（未返回）".to_owned()
        } else {
            returned_model
        },
        metrics: FingerprintMetrics {
            status_code,
            ttft_ms,
            gen_ms,
            total_ms,
            input_tokens: acc.input_tokens,
            output_tokens,
            output_tokens_estimated: output_estimated,
            cache_read_tokens: acc.cache_read_tokens,
            reasoning_tokens: acc.reasoning_tokens,
            stream_tps,
            chunk_count: acc.chunk_count,
            max_chunk_share_pct,
            pseudo_stream_suspected,
            est_probe_cost_usd,
            price_label: pricing.label.to_owned(),
        },
        checks,
        evidence,
        reply_preview: preview,
    }
}

fn assemble_agent_report(
    agent_id: &str,
    agent_name: &str,
    declared_model: &str,
    acc: SseParseAcc,
    started_at: Instant,
    finished_at: Instant,
) -> FingerprintReport {
    let base_start = acc.turn_started_at.unwrap_or(started_at);
    let total_ms = finished_at.duration_since(started_at).as_millis() as u64;
    let turn_ms = finished_at.duration_since(base_start).as_millis() as u64;
    let ttft_ms = acc
        .first_token_at
        .map(|t| t.saturating_duration_since(base_start).as_millis() as u64);
    let gen_ms = match (acc.first_token_at, acc.last_token_at) {
        (Some(f), Some(l)) if l > f => Some(l.duration_since(f).as_millis() as u64),
        _ => None,
    };

    let total_chars = acc.text.chars().count() + acc.thinking_text.chars().count();
    let (output_tokens, output_estimated) = if acc.output_tokens > 0 {
        (acc.output_tokens, false)
    } else if total_chars > 0 {
        (((total_chars as f64 / 3.6).ceil() as u64).max(1), true)
    } else {
        (0, true)
    };

    // 优先使用 Agent 自身上报的纯模型 API 耗时（去掉本地 CLI 启动开销），否则使用生成段 / 单轮耗时
    let effective_ms = acc
        .api_duration_ms
        .filter(|ms| *ms >= 100)
        .or_else(|| gen_ms.filter(|ms| *ms >= 100))
        .or_else(|| (turn_ms >= 150).then_some(turn_ms))
        .or_else(|| (total_ms >= 150).then_some(total_ms));
    let stream_tps = effective_ms
        .filter(|_| output_tokens > 0)
        .map(|ms| output_tokens as f64 * 1000.0 / ms as f64)
        .filter(|v| v.is_finite() && *v > 0.0 && *v < 3_000.0)
        .map(|v| (v * 10.0).round() / 10.0);

    let text_chars = acc.text.chars().count().max(1);
    let max_chunk_share_pct = ((acc.max_chunk_chars * 100) / text_chars).min(100) as u8;
    // Codex --json 默认按 item.completed 整段输出，不误报伪流式
    let supports_token_deltas = agent_id != "codex";
    let pseudo_stream_suspected =
        supports_token_deltas && text_chars >= 90 && (acc.chunk_count <= 1 || max_chunk_share_pct >= 90);

    let returned_model = acc.returned_model.clone().unwrap_or_default();
    let effective_model = if !returned_model.is_empty() {
        returned_model.as_str()
    } else if !declared_model.is_empty() {
        declared_model
    } else {
        agent_name
    };
    let pricing = lookup_model_pricing(effective_model);
    let (est_probe_cost_usd, _) = compute_cost_usd(
        acc.input_tokens,
        acc.cache_read_tokens,
        0,
        output_tokens,
        &pricing,
    );

    let mut score: i32 = 100;
    let mut checks = Vec::new();
    let mut evidence = Vec::new();

    // 1. Model ID check (when CLI reports model metadata)
    if !returned_model.is_empty() {
        let (st, det, delta) = evaluate_model_id_match(declared_model, &returned_model);
        score += delta;
        checks.push(FingerprintCheck {
            id: "model_id".to_owned(),
            title: "请求模型 vs Agent 实际响应模型".to_owned(),
            status: st.to_owned(),
            detail: det,
        });
    } else {
        checks.push(FingerprintCheck {
            id: "model_id".to_owned(),
            title: "Agent 会话调度通道".to_owned(),
            status: "info".to_owned(),
            detail: format!(
                "已通过本机 {agent_name} 直发对话（请求模型：{}）；该 CLI 流事件未回显底层 model 字段，已结合推理与自报指纹交叉核验",
                if declared_model.is_empty() { "默认当前模型" } else { declared_model }
            ),
        });
    }

    // 2. Local native channel & zero-key check
    checks.push(FingerprintCheck {
        id: "channel".to_owned(),
        title: "本机 Agent 免密钥直测链路".to_owned(),
        status: "pass".to_owned(),
        detail: format!(
            "直接调用本机已登录的 {agent_name} 在隔离只读目录发送单轮对话（零 API Key 录入{}）",
            acc.auth_source
                .as_deref()
                .map(|s| format!(" · 鉴权模式：{s}"))
                .unwrap_or_default()
        ),
    });

    // 3. Speed & streaming check
    let tps_str = stream_tps
        .map(|v| format!("{v:.1} tok/s"))
        .unwrap_or_else(|| "—".to_owned());
    let (stream_st, stream_det, stream_delta) = if pseudo_stream_suspected {
        (
            "warn",
            format!("流式分片偏少（共 {} 片，单分片占 {}%），可能存在聚合缓冲 · 实测速率 {}", acc.chunk_count, max_chunk_share_pct, tps_str),
            -8,
        )
    } else {
        (
            "pass",
            format!(
                "实测模型速率 {tps_str} · API/生成耗时 {}ms · CLI 总耗时 {total_ms}ms · 思考 Token {}",
                effective_ms.unwrap_or(total_ms),
                acc.reasoning_tokens
            ),
            0,
        )
    };
    score += stream_delta;
    checks.push(FingerprintCheck {
        id: "streaming".to_owned(),
        title: "真实生成速率与深度思考监测".to_owned(),
        status: stream_st.to_owned(),
        detail: stream_det,
    });

    // 4. Deterministic behavioral fingerprint micro-battery (5 checks + self-ID cross-check)
    let target_for_beh = if !declared_model.is_empty() {
        declared_model
    } else {
        effective_model
    };
    let (beh_check, claimed_opt, beh_delta) = evaluate_forensic_reply(target_for_beh, &acc.text);
    score += beh_delta;
    if let Some(c) = claimed_opt {
        evidence.push(format!("模型自报身份：{c}"));
    }
    checks.push(beh_check);

    if let Some(rid) = acc.request_id {
        evidence.push(format!("上游 Request-ID：{rid}"));
    }
    evidence.push(format!(
        "Token 计量：新增输入 {} · 缓存读 {} · 输出 {}（含深度思考 {}）",
        acc.input_tokens, acc.cache_read_tokens, output_tokens, acc.reasoning_tokens
    ));
    evidence.push(format!(
        "实测耗时：总计 {total_ms}ms · 模型生成段 {}ms · TTFT {}ms · 速率 {tps_str}",
        effective_ms.unwrap_or(turn_ms),
        ttft_ms.map(|v| v.to_string()).unwrap_or_else(|| "—".to_owned())
    ));

    let clamped_score = score.clamp(0, 100) as u8;
    let has_hard_fail = checks.iter().any(|c| c.status == "fail");
    let (verdict, verdict_title, summary) = if has_hard_fail || clamped_score < 60 {
        (
            "mismatch_warning",
            "存在明显异常（模型身份或推理指纹冲突）",
            "实测返回的模型标识、自报家族或确定性推理结果与预期不符，建议检查 Agent 当前模型路由或代理设置。",
        )
    } else if clamped_score < 85 {
        (
            "relay_likely",
            "基本通过（存在轻微偏差）",
            "本机 Agent 对话链路正常，但部分微探针或流式指标有轻微偏差，详见下方逐项证据。",
        )
    } else {
        (
            "consistent",
            "本机 Agent 指纹一致 · 状态健康",
            "已通过本机已登录 Agent 免密钥完成实测，推理精度、速率表现与模型身份特征均与预期一致。",
        )
    };

    let preview: String = acc.text.trim().chars().take(260).collect();

    FingerprintReport {
        verdict: verdict.to_owned(),
        verdict_title: verdict_title.to_owned(),
        score: clamped_score,
        summary: summary.to_owned(),
        caveat: "诚实说明：本机 Agent 免密钥直测通过真实单轮对话采集速率、Token 用量与确定性推理指纹；黑盒行为测试可捕捉明显换模/降智，但无法读取云端私有权重哈希。".to_owned(),
        protocol_used: format!("local-agent:{agent_id}"),
        endpoint_host: format!("{agent_name}（本机直发）"),
        declared_model: if declared_model.is_empty() {
            "默认当前模型".to_owned()
        } else {
            declared_model.to_owned()
        },
        returned_model: if returned_model.is_empty() {
            if declared_model.is_empty() {
                agent_name.to_owned()
            } else {
                declared_model.to_owned()
            }
        } else {
            returned_model
        },
        metrics: FingerprintMetrics {
            status_code: 200,
            ttft_ms,
            gen_ms: effective_ms,
            total_ms,
            input_tokens: acc.input_tokens,
            output_tokens,
            output_tokens_estimated: output_estimated,
            cache_read_tokens: acc.cache_read_tokens,
            reasoning_tokens: acc.reasoning_tokens,
            stream_tps,
            chunk_count: acc.chunk_count,
            max_chunk_share_pct,
            pseudo_stream_suspected,
            est_probe_cost_usd,
            price_label: pricing.label.to_owned(),
        },
        checks,
        evidence,
        reply_preview: preview,
    }
}

fn run_local_agent_cli_sync(
    home: &Path,
    agent_id: &str,
    model: Option<&str>,
) -> Result<FingerprintReport, String> {
    let (agent_name, bin) = match agent_id {
        "antigravity" => ("Antigravity（反重力）", resolve_agent_binary(home, "antigravity")),
        "codex" => ("Codex CLI", resolve_agent_binary(home, "codex")),
        "grok" => ("Grok CLI", resolve_agent_binary(home, "grok")),
        "claude" => ("Claude Code", resolve_agent_binary(home, "claude")),
        "gemini" => ("Gemini CLI", resolve_agent_binary(home, "gemini")),
        _ => return Err(format!("不支持的本机 Agent 类型：{agent_id}")),
    };

    let Some(bin) = bin else {
        return Err(format!("本机未检测到可执行的 {agent_name} CLI，可改用上方「粘贴对话回复」免密钥检测"));
    };

    let model_clean = model.map(str::trim).filter(|s| !s.is_empty());
    if let Some(m) = model_clean {
        if !is_valid_cli_model_arg(m) {
            return Err("模型名称包含非法字符，请仅使用字母、数字与 ._-:/@".to_owned());
        }
    }

    let sandbox_dir = tempfile::tempdir().map_err(|e| format!("无法创建隔离测试目录：{e}"))?;

    let mut cmd = Command::new(&bin);
    cmd.current_dir(sandbox_dir.path())
        .env("PATH", build_augmented_path(home))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_hidden_command(&mut cmd);

    match agent_id {
        "antigravity" => {
            cmd.args(["--output-format", "stream-json", "--disable-slash-commands"]);
            if let Some(m) = model_clean {
                cmd.args(["--model", m]);
            }
            cmd.args(["--print", FORENSIC_PROMPT]);
        }
        "codex" => {
            cmd.args([
                "exec",
                "--json",
                "--ephemeral",
                "--skip-git-repo-check",
                "-s",
                "read-only",
            ]);
            if let Some(m) = model_clean {
                cmd.args(["-m", m]);
            }
            cmd.arg(FORENSIC_PROMPT);
        }
        "grok" => {
            cmd.args([
                "-p",
                FORENSIC_PROMPT,
                "--output-format",
                "stream-json",
                "--include-partial-messages",
                "--max-turns",
                "1",
                "--no-memory",
                "--no-subagents",
                "--no-plan",
                "--disable-web-search",
            ]);
            if let Some(m) = model_clean {
                cmd.args(["-m", m]);
            }
        }
        "claude" => {
            cmd.args([
                "-p",
                FORENSIC_PROMPT,
                "--output-format",
                "stream-json",
                "--verbose",
                "--max-turns",
                "1",
                "--no-session-persistence",
                "--tools",
                "",
            ]);
            if let Some(m) = model_clean {
                cmd.args(["--model", m]);
            }
        }
        "gemini" => {
            cmd.args(["-p", FORENSIC_PROMPT, "--output-format", "stream-json"]);
            if let Some(m) = model_clean {
                cmd.args(["--model", m]);
            }
        }
        _ => unreachable!(),
    }

    let started_at = Instant::now();
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动 {agent_name} 失败：{e}"))?;

    let stdout = child.stdout.take().ok_or_else(|| "无法读取 Agent 标准输出".to_owned())?;
    let stderr = child.stderr.take();
    let agent_owned = agent_id.to_owned();

    let out_handle = std::thread::spawn(move || {
        let mut acc = SseParseAcc::default();
        let mut raw_fallback = String::new();
        let mut bytes_read = 0usize;
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        while bytes_read < MAX_PROBE_RESPONSE_BYTES {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) => break,
                Ok(n) => {
                    bytes_read += n;
                    let now = Instant::now();
                    if line.trim_start().starts_with('{') {
                        acc.ingest_cli_ndjson(&line, &agent_owned, now);
                    } else if raw_fallback.len() < 8192 {
                        raw_fallback.push_str(&line);
                    }
                }
                Err(_) => break,
            }
        }
        (acc, raw_fallback)
    });

    let err_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut se) = stderr {
            let _ = se.by_ref().take(8 * 1024).read_to_end(&mut buf);
        }
        String::from_utf8_lossy(&buf).into_owned()
    });

    let deadline = started_at + AGENT_CLI_TIMEOUT;
    let mut timed_out = false;
    let exit_status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Some(st),
            Ok(None) => {
                if Instant::now() >= deadline {
                    timed_out = true;
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => break None,
        }
    };
    let finished_at = Instant::now();

    let (mut acc, raw_fallback) = out_handle.join().unwrap_or_default();
    let stderr_text = err_handle.join().unwrap_or_default();

    if timed_out {
        return Err(format!("{agent_name} 单轮对话响应超过 60 秒已超时终止，请确认该 Agent 已登录且网络通畅"));
    }

    if let Some(err) = acc.raw_error.take() {
        return Err(format!("{agent_name} 返回错误：{err}"));
    }

    if acc.text.trim().is_empty() && !raw_fallback.trim().is_empty() {
        acc.observe_text(raw_fallback.trim(), finished_at);
    }

    if acc.text.trim().is_empty() {
        let clean_err: String = stderr_text
            .lines()
            .filter(|l| !l.trim().is_empty() && !l.starts_with("WARNING:"))
            .take(3)
            .collect::<Vec<_>>()
            .join(" | ")
            .chars()
            .take(220)
            .collect();
        let code_info = exit_status
            .and_then(|s| s.code())
            .map(|c| format!(" (exit {c})"))
            .unwrap_or_default();
        return Err(format!(
            "{agent_name} 未返回有效文本{code_info}{}",
            if clean_err.is_empty() {
                "：请确认该 Agent 已完成本机登录".to_owned()
            } else {
                format!("：{clean_err}")
            }
        ));
    }

    Ok(assemble_agent_report(
        agent_id,
        agent_name,
        model_clean.unwrap_or(""),
        acc,
        started_at,
        finished_at,
    ))
}

#[tauri::command]
pub async fn discover_fingerprint_targets(
    window: tauri::WebviewWindow,
) -> Result<FingerprintDiscoveryBundle, String> {
    require_fingerprint_window(window.label(), "discover_fingerprint_targets")?;
    let (agents, mut endpoints) = tauri::async_runtime::spawn_blocking(|| match user_home() {
        Some(home) => (
            discover_local_agents_in_home(&home),
            discover_endpoints_in_home(&home),
        ),
        None => (Vec::new(), Vec::new()),
    })
    .await
    .unwrap_or_default();

    let ollama = discover_local_ollama().await;
    endpoints.extend(ollama);

    Ok(FingerprintDiscoveryBundle {
        agents,
        endpoints,
        prompt_template: FORENSIC_PROMPT.to_owned(),
    })
}

#[tauri::command]
pub async fn detect_local_model_endpoints(
    window: tauri::WebviewWindow,
) -> Result<Vec<DiscoveredEndpoint>, String> {
    require_fingerprint_window(window.label(), "detect_local_model_endpoints")?;
    let mut endpoints = tauri::async_runtime::spawn_blocking(|| match user_home() {
        Some(home) => discover_endpoints_in_home(&home),
        None => Vec::new(),
    })
    .await
    .unwrap_or_default();

    let ollama = discover_local_ollama().await;
    endpoints.extend(ollama);
    Ok(endpoints)
}

#[tauri::command]
pub async fn run_local_agent_fingerprint_probe(
    window: tauri::WebviewWindow,
    request: AgentProbeRequest,
) -> Result<FingerprintReport, String> {
    require_fingerprint_window(window.label(), "run_local_agent_fingerprint_probe")?;
    let agent_id = request.agent_id.trim().to_ascii_lowercase();
    let model = request.model;
    tauri::async_runtime::spawn_blocking(move || {
        let home = user_home().ok_or_else(|| "无法定位用户主目录".to_owned())?;
        run_local_agent_cli_sync(&home, &agent_id, model.as_deref())
    })
    .await
    .map_err(|e| format!("检测任务异常中断：{e}"))?
}

#[tauri::command]
pub fn analyze_pasted_fingerprint_reply(
    window: tauri::WebviewWindow,
    request: PasteReplyProbeRequest,
) -> Result<FingerprintReport, String> {
    require_fingerprint_window(window.label(), "analyze_pasted_fingerprint_reply")?;
    let reply = request.reply_text.trim();
    if reply.is_empty() || reply.len() > 64 * 1024 {
        return Err("请粘贴 AI 对话窗口返回的完整 JSON 回复后再分析".to_owned());
    }
    let declared = request.declared_model.trim();
    let source = request
        .source_label
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("粘贴对话窗口");

    let (beh_check, claimed_opt, beh_delta) = evaluate_forensic_reply(declared, reply);
    let score = (100 + beh_delta).clamp(0, 100) as u8;
    let has_fail = beh_check.status == "fail";
    let (verdict, verdict_title, summary) = if has_fail || score < 60 {
        (
            "mismatch_warning",
            "存在明显异常（行为指纹或自报家族冲突）",
            "粘贴回复中的确定性推理结果或自报模型家族与声明模型存在冲突，请核对当前对话窗口实际选用的模型。",
        )
    } else if score < 90 {
        (
            "relay_likely",
            "基本通过（存在轻微格式或推理偏差）",
            "主要检测项通过，但存在个别细节偏差或未严格遵循纯 JSON 格式。",
        )
    } else {
        (
            "consistent",
            "回复指纹全部通过",
            "粘贴回复严格通过全部确定性字符计数、反转、算术、逻辑、Python 推导与格式核验。",
        )
    };

    let pricing = lookup_model_pricing(declared);
    let est_tokens = ((reply.chars().count() as f64 / 3.6).ceil() as u64).max(1);
    let mut evidence = vec![format!("分析模式：离线对话回复分析（来源：{source}）")];
    if let Some(ref c) = claimed_opt {
        evidence.push(format!("模型自报身份：{c}"));
    }
    evidence.push(format!("回复字符数：{} 字符（估算约 {} output tok）", reply.chars().count(), est_tokens));

    Ok(FingerprintReport {
        verdict: verdict.to_owned(),
        verdict_title: verdict_title.to_owned(),
        score,
        summary: summary.to_owned(),
        caveat: "诚实说明：粘贴回复模式无需任何密钥或联网，可离线检验精确推理、代码、格式与自报家族一致性；如需测绘实时 TTFT 与 tok/s，请使用「本机 Agent 免密钥直测」。".to_owned(),
        protocol_used: "paste-reply".to_owned(),
        endpoint_host: source.to_owned(),
        declared_model: if declared.is_empty() {
            "未指定声明模型".to_owned()
        } else {
            declared.to_owned()
        },
        returned_model: claimed_opt.unwrap_or_else(|| "（离线粘贴模式）".to_owned()),
        metrics: FingerprintMetrics {
            status_code: 200,
            ttft_ms: None,
            gen_ms: None,
            total_ms: 0,
            input_tokens: 0,
            output_tokens: est_tokens,
            output_tokens_estimated: true,
            cache_read_tokens: 0,
            reasoning_tokens: 0,
            stream_tps: None,
            chunk_count: 1,
            max_chunk_share_pct: 100,
            pseudo_stream_suspected: false,
            est_probe_cost_usd: 0.0,
            price_label: pricing.label.to_owned(),
        },
        checks: vec![
            FingerprintCheck {
                id: "mode".to_owned(),
                title: "零密钥离线回复分析".to_owned(),
                status: "info".to_owned(),
                detail: "100% 本地解析粘贴的对话回复，无网络外发、无密钥录入".to_owned(),
            },
            beh_check,
        ],
        evidence,
        reply_preview: reply.chars().take(260).collect(),
    })
}

#[tauri::command]
pub async fn run_model_fingerprint_probe(
    window: tauri::WebviewWindow,
    request: FingerprintProbeRequest,
) -> Result<FingerprintReport, String> {
    require_fingerprint_window(window.label(), "run_model_fingerprint_probe")?;

    let declared_model = request.model.trim().to_owned();
    if declared_model.is_empty() || declared_model.len() > 128 {
        return Err("请填写要检测的模型名称（如 claude-sonnet-4-6 / gpt-5.4）".to_owned());
    }

    let (base_url, is_loopback) = validate_probe_url(&request.base_url)?;
    let protocol = resolve_protocol(request.protocol.as_deref(), &base_url, &declared_model);
    let endpoint = build_endpoint_url(&base_url, protocol)?;

    let secret: Option<ZeroizeSecret> = if let Some(manual) = request
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(ZeroizeSecret(manual.to_owned()))
    } else if let Some(src) = request
        .local_source
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let home = user_home();
        let cfg = home.as_deref().and_then(|h| match src {
            "claude" => read_claude_cli_config(h),
            "codex" => read_codex_cli_config(h),
            _ => None,
        });
        if let Some(cfg) = cfg {
            let cfg_host = Url::parse(&cfg.base_url)
                .ok()
                .and_then(|u| u.host_str().map(|s| s.to_ascii_lowercase()));
            let req_host = base_url.host_str().map(|s| s.to_ascii_lowercase());
            if cfg_host.is_some() && cfg_host != req_host {
                return Err("已修改 Base URL 为其他域名，请手动输入目标端点对应的 API Key（本机 CLI 密钥不会发送到其他主机）".to_owned());
            }
            cfg.key
        } else {
            None
        }
    } else {
        None
    };

    if !is_loopback && secret.is_none() {
        return Err("远程 API 端点需要提供 API Key；如果你不想用密钥，请切到「🤖 本机 Agent 免密钥直测」".to_owned());
    }

    let client = Client::builder()
        .connect_timeout(PROBE_CONNECT_TIMEOUT)
        .timeout(PROBE_TOTAL_TIMEOUT)
        .redirect(Policy::none())
        .user_agent("VibePaw-FingerprintLab/2.0")
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))?;

    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));

    let payload = if protocol == "anthropic" {
        headers.insert(
            HeaderName::from_static("anthropic-version"),
            HeaderValue::from_static("2023-06-01"),
        );
        if let Some(ref sec) = secret {
            if let Ok(val) = HeaderValue::from_str(sec.as_str()) {
                headers.insert(HeaderName::from_static("x-api-key"), val);
            }
            if let Ok(val) = HeaderValue::from_str(&format!("Bearer {}", sec.as_str())) {
                headers.insert(AUTHORIZATION, val);
            }
        }
        serde_json::json!({
            "model": declared_model,
            "max_tokens": 320,
            "temperature": 0,
            "stream": true,
            "messages": [
                { "role": "user", "content": FORENSIC_PROMPT }
            ]
        })
    } else {
        if let Some(ref sec) = secret {
            if let Ok(val) = HeaderValue::from_str(&format!("Bearer {}", sec.as_str())) {
                headers.insert(AUTHORIZATION, val);
            }
        }
        serde_json::json!({
            "model": declared_model,
            "max_tokens": 320,
            "temperature": 0,
            "stream": true,
            "stream_options": { "include_usage": true },
            "messages": [
                { "role": "user", "content": FORENSIC_PROMPT }
            ]
        })
    };

    drop(secret);

    let started_at = Instant::now();
    let resp = client
        .post(endpoint.clone())
        .headers(headers)
        .json(&payload)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "连接或响应超时（>25s），请检查网络或中转端点状态".to_owned()
            } else if e.is_connect() {
                "无法连接到目标端点，请检查 Base URL 或本地服务是否已启动".to_owned()
            } else {
                format!("请求失败：{e}")
            }
        })?;

    let status_code = resp.status().as_u16();
    let resp_headers = resp.headers().clone();

    if !resp.status().is_success() {
        let mut err_buf = Vec::new();
        let mut stream = resp.bytes_stream();
        while let Some(Ok(chunk)) = stream.next().await {
            let remain = 2048usize.saturating_sub(err_buf.len());
            if remain == 0 {
                break;
            }
            err_buf.extend_from_slice(&chunk[..chunk.len().min(remain)]);
        }
        let snippet = String::from_utf8_lossy(&err_buf);
        let clean: String = snippet
            .replace(['\r', '\n'], " ")
            .chars()
            .take(180)
            .collect();
        return Err(format!("服务端返回 HTTP {status_code}：{clean}"));
    }

    let content_type = resp_headers
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut acc = SseParseAcc::default();
    let mut raw_body = Vec::new();
    let mut line_buf = Vec::new();
    let mut total_bytes = 0usize;
    let mut stream = resp.bytes_stream();

    while let Some(item) = stream.next().await {
        let chunk = item.map_err(|e| format!("读取流式响应中断：{e}"))?;
        let now = Instant::now();
        let remain = MAX_PROBE_RESPONSE_BYTES.saturating_sub(total_bytes);
        if remain == 0 {
            break;
        }
        let slice = &chunk[..chunk.len().min(remain)];
        total_bytes += slice.len();
        if raw_body.len() < 64 * 1024 {
            let copy_n = slice.len().min(64 * 1024 - raw_body.len());
            raw_body.extend_from_slice(&slice[..copy_n]);
        }

        for &b in slice {
            if b == b'\n' {
                if let Ok(line) = std::str::from_utf8(&line_buf) {
                    let trimmed = line.trim_end_matches('\r');
                    if let Some(data) = trimmed.strip_prefix("data:") {
                        acc.ingest_sse_data(data, protocol, now);
                    }
                }
                line_buf.clear();
            } else if line_buf.len() < 32 * 1024 {
                line_buf.push(b);
            }
        }
    }
    if !line_buf.is_empty() {
        if let Ok(line) = std::str::from_utf8(&line_buf) {
            let trimmed = line.trim_end_matches('\r');
            if let Some(data) = trimmed.strip_prefix("data:") {
                acc.ingest_sse_data(data, protocol, Instant::now());
            }
        }
    }

    let finished_at = Instant::now();
    if !acc.saw_sse_events || (content_type.contains("application/json") && acc.text.is_empty()) {
        acc.ingest_non_stream_json(&raw_body, protocol, finished_at);
    }

    Ok(assemble_report(
        &declared_model,
        protocol,
        &endpoint,
        is_loopback,
        status_code,
        &resp_headers,
        acc,
        started_at,
        finished_at,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssrf_validator_blocks_private_metadata_and_plain_http_remote() {
        assert!(validate_probe_url("https://api.anthropic.com").is_ok());
        assert!(validate_probe_url("https://api.openai.com/v1").is_ok());
        assert!(validate_probe_url("http://127.0.0.1:11434/v1").unwrap().1);
        assert!(validate_probe_url("http://localhost:8080/v1").unwrap().1);

        assert!(validate_probe_url("http://api.openai.com/v1").is_err());
        assert!(validate_probe_url("http://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_probe_url("https://169.254.169.254/v1").is_err());
        assert!(validate_probe_url("https://10.0.0.1/v1").is_err());
        assert!(validate_probe_url("https://192.168.1.10/v1").is_err());
        assert!(validate_probe_url("https://metadata.google.internal/v1").is_err());
        assert!(validate_probe_url("https://user:pass@api.openai.com/v1").is_err());
        assert!(validate_probe_url("file:///etc/passwd").is_err());
    }

    #[test]
    fn secret_masking_never_exposes_full_key() {
        assert_eq!(mask_secret("sk-ant-api03-abcdef1234567890"), "sk-a***7890");
        assert_eq!(mask_secret("short"), "****");
        assert_eq!(mask_secret("   "), "");
    }

    #[test]
    fn cli_model_arg_validator_rejects_flag_injection() {
        assert!(is_valid_cli_model_arg("gemini-4-neon-high"));
        assert!(is_valid_cli_model_arg("claude-opus-5-5-high"));
        assert!(is_valid_cli_model_arg("gpt-6.1-terra"));
        assert!(!is_valid_cli_model_arg("--dangerously-skip-permissions"));
        assert!(!is_valid_cli_model_arg("model; rm -rf /"));
        assert!(!is_valid_cli_model_arg(""));
    }

    #[test]
    fn model_id_matcher_catches_swaps_and_downgrades() {
        assert_eq!(
            evaluate_model_id_match("claude-sonnet-4-5", "claude-sonnet-4-5-20250929").0,
            "pass"
        );
        assert_eq!(
            evaluate_model_id_match("claude-opus-4-6", "claude-sonnet-4-5").0,
            "fail"
        );
        assert_eq!(
            evaluate_model_id_match("claude-opus-4-6", "deepseek-chat").0,
            "fail"
        );
        assert_eq!(
            evaluate_model_id_match("gpt-5.4", "gpt-4o-mini").0,
            "fail"
        );
        assert_eq!(
            evaluate_model_id_match("gpt-5.4", "").0,
            "warn"
        );
    }

    #[test]
    fn parses_antigravity_codex_and_grok_cli_ndjson_streams() {
        let t0 = Instant::now();
        // Antigravity (agy)
        let mut agy = SseParseAcc::default();
        agy.ingest_cli_ndjson(
            r#"{"event":"step_update","step_update":{"state":"DONE","step_type":"user_input"}}"#,
            "antigravity",
            t0,
        );
        agy.ingest_cli_ndjson(
            r#"{"event":"step_update","step_update":{"state":"ACTIVE","step_type":"agent_response","text_delta":"{\"r_count\":3,\"rev\":\"6202-waPebiV\",\"math\":372,\"logic\":\"no\",\"code_out\":35,\"claimed_model\":\"Gemini Neon\",\"note\":\"KV cache avoids recomputing past attention keys and values.\"}"}}"#,
            "antigravity",
            t0 + Duration::from_millis(400),
        );
        agy.ingest_cli_ndjson(
            r#"{"event":"result","result":{"status":"SUCCESS","duration_seconds":2.0,"usage":{"input_tokens":1000,"output_tokens":120,"thinking_tokens":20,"cache_read_tokens":500}}}"#,
            "antigravity",
            t0 + Duration::from_millis(2000),
        );
        assert_eq!(agy.output_tokens, 120);
        assert_eq!(agy.reasoning_tokens, 20);
        let rep = assemble_agent_report(
            "antigravity",
            "Antigravity（反重力）",
            "gemini-4-neon-high",
            agy,
            t0,
            t0 + Duration::from_millis(2100),
        );
        assert_eq!(rep.verdict, "consistent");
        assert_eq!(rep.metrics.stream_tps, Some(60.0));

        // Codex
        let mut codex = SseParseAcc::default();
        codex.ingest_cli_ndjson(r#"{"type":"turn.started"}"#, "codex", t0);
        codex.ingest_cli_ndjson(
            r#"{"type":"item.completed","item":{"type":"agent_message","text":"{\"r_count\":3,\"rev\":\"6202-waPebiV\",\"math\":372,\"logic\":\"no\",\"code_out\":35,\"claimed_model\":\"GPT-6 Terra\",\"note\":\"ok\"}"}}"#,
            "codex",
            t0 + Duration::from_millis(1000),
        );
        codex.ingest_cli_ndjson(
            r#"{"type":"turn.completed","usage":{"input_tokens":500,"cached_input_tokens":300,"output_tokens":80,"reasoning_output_tokens":10}}"#,
            "codex",
            t0 + Duration::from_millis(1000),
        );
        assert_eq!(codex.output_tokens, 80);
        assert_eq!(codex.cache_read_tokens, 300);

        // Grok
        let mut grok = SseParseAcc::default();
        grok.ingest_cli_ndjson(
            r#"{"type":"system","subtype":"init","apiKeySource":"login","model":"grok-4.7"}"#,
            "grok",
            t0,
        );
        grok.ingest_cli_ndjson(
            r#"{"type":"thinking","subtype":"delta","text":"checking"}"#,
            "grok",
            t0 + Duration::from_millis(200),
        );
        grok.ingest_cli_ndjson(
            r#"{"type":"result","subtype":"success","duration_api_ms":2000,"result":"{\"r_count\":3,\"rev\":\"6202-waPebiV\",\"math\":372,\"logic\":\"no\",\"code_out\":35,\"claimed_model\":\"Grok 4.7\",\"note\":\"ok\"}","usage":{"inputTokens":400,"outputTokens":100,"cacheReadTokens":200,"reasoningTokens":30}}"#,
            "grok",
            t0 + Duration::from_millis(2000),
        );
        assert_eq!(grok.returned_model.as_deref(), Some("grok-4.7"));
        assert_eq!(grok.output_tokens, 100);
        assert_eq!(grok.auth_source.as_deref(), Some("login"));
    }

    #[test]
    fn local_cli_discovery_masks_keys_and_never_returns_raw_secret() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();
        fs::create_dir_all(home.join(".claude")).unwrap();
        fs::write(
            home.join(".claude/settings.json"),
            r#"{"model":"claude-opus-4-6","env":{"ANTHROPIC_BASE_URL":"https://relay.example.com","ANTHROPIC_AUTH_TOKEN":"sk-secret-super-sensitive-9988"}}"#,
        )
        .unwrap();

        fs::create_dir_all(home.join(".codex")).unwrap();
        fs::write(
            home.join(".codex/config.toml"),
            "model = \"gpt-6.1-terra\"\nmodel_provider = \"relay\"\n[model_providers.relay]\nbase_url = \"https://codex-relay.example.com/v1\"\n",
        )
        .unwrap();
        fs::write(
            home.join(".codex/auth.json"),
            r#"{"OPENAI_API_KEY":"sk-openai-very-secret-4321"}"#,
        )
        .unwrap();

        let eps = discover_endpoints_in_home(home);
        assert_eq!(eps.len(), 2);
        let json = serde_json::to_string(&eps).unwrap();
        assert!(!json.contains("super-sensitive"));
        assert!(!json.contains("very-secret"));
        assert!(json.contains("9988"));
        assert!(json.contains("4321"));
    }

    #[test]
    fn window_authorization_allows_only_main_and_settings_center() {
        assert!(require_fingerprint_window("main", "run_local_agent_fingerprint_probe").is_ok());
        assert!(require_fingerprint_window("settings-center", "run_local_agent_fingerprint_probe").is_ok());
        for bad in ["snow-overlay", "companion-overlay", "garden-overlay", "fireworks-overlay", "pet-menu", "vibe-card"] {
            assert!(require_fingerprint_window(bad, "run_local_agent_fingerprint_probe").is_err());
        }
    }
}
