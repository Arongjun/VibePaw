// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 本地安全 HTTP + SSE 桥接服务：
//! - `GET /obs` / `GET /events`：OBS 零抠像透明浏览器源与 SSE 实时事件流
//! - `GET /api/state` / `GET /api/quotas` / `POST /api/mcp`：供 `VibePaw --mcp` Stdio 内部通道转发
//! - 默认关闭的 Opt-in 本机 Agent 捏宠接口：
//!   - Streamable HTTP MCP：`POST /mcp`、`DELETE /mcp`
//!   - REST v1：`/api/v1/schema`、`/api/v1/pets`、`/api/v1/pets/validate`、`/api/v1/pets/apply`、
//!     `/api/v1/pets/patch`、`/api/v1/pets/switch`、`/api/v1/pets/{id}/export`
//!   - 仅暴露 7 个纯捏宠与安全查询工具，独立 256-bit Bearer 鉴权，严格 Host / Origin 校验，零 CORS。

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

use crate::custom_pets::{self, CustomPetsStore};
use crate::safe_fs;

pub const DEFAULT_PORT: u16 = 27520;
const PORT_SPAN: u16 = 6; // 27520..=27525
const MAX_CREDENTIAL_FILE_BYTES: usize = 16 * 1024;
/// 整包 HTTP 正文硬上限 32 KiB（蓝图字段自身另行限制 ≤16 KiB），超限一律 413。
const MAX_HTTP_BODY_BYTES: usize = 32 * 1024;
/// 本机桥最大并发连接数：超限直接 503 关闭连接，绝不无限开线程。
const MAX_CONCURRENT_CONNECTIONS: usize = 24;
/// 单次连接「请求头 + 请求体」读取的总截止期限：慢速分片连接无法无限续命。
const REQUEST_TOTAL_TIMEOUT: Duration = Duration::from_secs(5);
/// 待确认（main 桌面确认）变更单 TTL 与上限。
const PENDING_PET_CONFIRM_TTL_SECS: u64 = 180;
const MAX_PENDING_PET_CONFIRMATIONS: usize = 32;

pub const AGENT_ALLOWED_TOOLS: &[&str] = &[
    "get_pet_schema",
    "validate_blueprint",
    "preview_or_apply_pet",
    "patch_custom_pet",
    "list_pets",
    "switch_pet",
    "export_pet",
];

#[derive(serde::Serialize, serde::Deserialize)]
pub(crate) struct McpEndpoint {
    pub port: u16,
    pub token: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_api_enabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_token: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentApiConfig {
    pub enabled: bool,
    pub agent_token: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentApiStatus {
    pub enabled: bool,
    pub port: u16,
    pub has_token: bool,
    pub curl_config_path: String,
    pub mcp_config_path: String,
    pub http_mcp_url: String,
    pub api_base_url: String,
}

pub(crate) fn bridge_dir() -> std::io::Result<PathBuf> {
    let home = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(home)
        .map(|p| PathBuf::from(p).join(".config/vibepaw/bridge"))
        .ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::NotFound, "user profile unavailable")
        })
}

/// 生成 128-bit（32 位小写 hex）随机凭据：直接取自 OS CSPRNG（getrandom），
/// 与历史 `uuid::Uuid::new_v4().simple()` 输出格式完全兼容（32 hex）。
fn new_token() -> String {
    let mut out = [0u8; 16];
    getrandom::getrandom(&mut out).expect("OS CSPRNG (getrandom) unavailable");
    out.iter().map(|b| format!("{b:02x}")).collect()
}

/// 生成真 256-bit（64 位小写 hex）独立随机凭据：直接取自 OS CSPRNG（getrandom），
/// CSPRNG 不可用时 fail-closed panic，绝不降级为弱随机源。
pub fn new_agent_token_256() -> String {
    let mut out = [0u8; 32];
    getrandom::getrandom(&mut out).expect("OS CSPRNG (getrandom) unavailable");
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(64);
    for byte in out {
        s.push(HEX[(byte >> 4) as usize] as char);
        s.push(HEX[(byte & 0x0f) as usize] as char);
    }
    s
}

fn valid_token(token: &str) -> bool {
    token.len() == 32 && token.bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn valid_agent_token(token: &str) -> bool {
    token.len() == 64
        && token
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn ct_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn load_or_init_agent_api_config(dir: &Path) -> std::io::Result<AgentApiConfig> {
    let cfg_path = dir.join("agent-api.json");
    if let Some(raw) = safe_fs::read_to_string_no_symlink(&cfg_path, MAX_CREDENTIAL_FILE_BYTES)? {
        if let Ok(parsed) = serde_json::from_str::<AgentApiConfig>(&raw) {
            if valid_agent_token(&parsed.agent_token) {
                return Ok(parsed);
            }
        }
    }
    let cfg = AgentApiConfig {
        enabled: false,
        agent_token: new_agent_token_256(),
    };
    save_agent_api_config(dir, &cfg)?;
    Ok(cfg)
}

fn save_agent_api_config(dir: &Path, cfg: &AgentApiConfig) -> std::io::Result<()> {
    let bytes = serde_json::to_vec_pretty(cfg)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    safe_fs::write_atomic_0600(&dir.join("agent-api.json"), &bytes)
}

fn sync_bridge_files(
    dir: &Path,
    port: u16,
    mcp_token: &str,
    agent_cfg: &AgentApiConfig,
) -> std::io::Result<()> {
    // mcp.json 仅保留给旧版受信本机桥（Stdio MCP）使用：绝不含任何 Agent 凭据。
    let endpoint = McpEndpoint {
        port,
        token: mcp_token.to_string(),
        agent_api_enabled: None,
        agent_token: None,
    };
    let endpoint_bytes = serde_json::to_vec_pretty(&endpoint)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;

    // 完全无密钥的发现文件：第三方 Agent 只读它即可获知端口与端点，绝不接触任何 token。
    let discovery = serde_json::json!({
        "enabled": agent_cfg.enabled,
        "port": port,
        "baseUrl": format!("http://127.0.0.1:{port}"),
        "mcpEndpoint": format!("http://127.0.0.1:{port}/mcp"),
        "restBase": format!("http://127.0.0.1:{port}/api/v1"),
        "apiCurlPath": dir.join("api.curl").to_string_lossy(),
        "toolsCount": AGENT_ALLOWED_TOOLS.len(),
        "tools": AGENT_ALLOWED_TOOLS,
    });
    let discovery_bytes = serde_json::to_vec_pretty(&discovery)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;

    let mcp_curl = format!(
        "noproxy = \"*\"\nurl = \"http://127.0.0.1:{port}/api/mcp\"\nheader = \"Authorization: Bearer {mcp_token}\"\n"
    );
    let api_curl = format!(
        "noproxy = \"*\"\nheader = \"Authorization: Bearer {}\"\n",
        agent_cfg.agent_token
    );

    for stem in [format!("mcp-{port}"), "mcp".to_owned()] {
        safe_fs::write_atomic_0600(&dir.join(format!("{stem}.json")), &endpoint_bytes)?;
        safe_fs::write_atomic_0600(&dir.join(format!("{stem}.curl")), mcp_curl.as_bytes())?;
    }

    // fail-closed：禁用时清理 api.curl 失败一律返回 Err，绝不留“看似关闭但磁盘残留旧密钥”
    for stem in [format!("api-{port}"), "api".to_owned()] {
        let p = dir.join(format!("{stem}.curl"));
        if agent_cfg.enabled {
            safe_fs::write_atomic_0600(&p, api_curl.as_bytes())?;
        } else {
            safe_fs::remove_file_no_symlink(&p)?;
        }
    }

    // 无密钥发现文件最后提交：仅当密钥材料已按序落盘后才对外可见端点信息
    safe_fs::write_atomic_0600(&dir.join("agent-discovery.json"), &discovery_bytes)?;
    Ok(())
}

/// 按确定顺序移除 `api-{port}.curl` 与 `api.curl`（关闭路径的第一步）。
fn remove_api_curl_files(dir: &Path, port: u16) -> std::io::Result<()> {
    for stem in [format!("api-{port}"), "api".to_owned()] {
        safe_fs::remove_file_no_symlink(&dir.join(format!("{stem}.curl")))?;
    }
    Ok(())
}

fn initialize_access(dir: &Path, port: u16) -> std::io::Result<(BridgeAccess, AgentApiConfig)> {
    safe_fs::ensure_secure_dir(dir)?;

    let obs_path = dir.join("obs.key");
    let _ = safe_fs::write_if_absent_0600(&obs_path, new_token().as_bytes())?;
    let obs = safe_fs::read_to_string_no_symlink(&obs_path, MAX_CREDENTIAL_FILE_BYTES)?
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::NotFound, "OBS key missing"))?;
    let obs = obs.trim().to_string();
    if !valid_token(&obs) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "invalid OBS key",
        ));
    }

    let mcp_token = new_token();
    let agent_cfg = load_or_init_agent_api_config(dir)?;
    sync_bridge_files(dir, port, &mcp_token, &agent_cfg)?;

    Ok((
        BridgeAccess {
            obs,
            mcp: mcp_token,
            dir: dir.to_path_buf(),
        },
        agent_cfg,
    ))
}

struct BridgeAccess {
    obs: String,
    mcp: String,
    dir: PathBuf,
}

enum ShieldSource {
    System,
    Manual,
}

/// High-P1：Agent 覆盖/修改待确认单 — 仅当 main 窗口用户点「确认保存」后才消费并落盘。
pub(crate) enum PendingPetChangeKind {
    Overwrite { blueprint: Value },
    Patch { patch: Value },
}

pub(crate) struct PendingPetChange {
    pub kind: PendingPetChangeKind,
    pub target_id: Option<String>,
    pub created_at: u64,
}

fn now_sec() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[derive(Clone, Default)]
pub struct BridgeSnapshot {
    pub skin: String,
    pub show_keyboard: bool,
    pub privacy: bool,
    pub shield: bool,
    system_shield: bool,
    manual_shield: bool,
    public_keys_down: HashSet<u32>,
    names_visible_since: Option<Instant>,
    pub theme: Option<Value>,
    pub custom_pet: Option<Value>,
    ai_generation: u64,
    pub ai_statuses: Vec<Value>,
    pub custom_ai: HashMap<String, Value>,
    pub last_bubble: Option<Value>,
}

pub struct BridgeState {
    port: AtomicU16,
    shield_active: AtomicBool,
    privacy_active: AtomicBool,
    shield_generation: AtomicU64,
    access: OnceLock<BridgeAccess>,
    agent_api: Mutex<AgentApiConfig>,
    /// 串行持久化锁：内存态切换（开/关/轮换）与全部磁盘写入在同一临界区有序提交。
    persist_lock: Mutex<()>,
    /// 测试注入钩子：模拟 `api.curl` 删除失败（仅 test 构建存在）。
    #[cfg(test)]
    fail_remove_api_curl: AtomicBool,
    pending_pet_changes: Mutex<HashMap<String, PendingPetChange>>,
    custom_pets: Arc<CustomPetsStore>,
    snapshot: Mutex<BridgeSnapshot>,
    sse_clients: Mutex<Vec<SyncSender<String>>>,
}

impl Default for BridgeState {
    fn default() -> Self {
        Self::new()
    }
}

impl BridgeState {
    pub fn new() -> Self {
        Self::with_custom_pets(Arc::new(CustomPetsStore::open_default()))
    }

    pub fn with_custom_pets(custom_pets: Arc<CustomPetsStore>) -> Self {
        Self {
            port: AtomicU16::new(DEFAULT_PORT),
            shield_active: AtomicBool::new(false),
            privacy_active: AtomicBool::new(false),
            shield_generation: AtomicU64::new(0),
            access: OnceLock::new(),
            agent_api: Mutex::new(AgentApiConfig {
                enabled: false,
                agent_token: new_agent_token_256(),
            }),
            persist_lock: Mutex::new(()),
            #[cfg(test)]
            fail_remove_api_curl: AtomicBool::new(false),
            pending_pet_changes: Mutex::new(HashMap::new()),
            custom_pets,
            snapshot: Mutex::new(BridgeSnapshot {
                skin: "capybara".to_string(),
                show_keyboard: true,
                privacy: false,
                shield: false,
                system_shield: false,
                manual_shield: false,
                public_keys_down: HashSet::new(),
                names_visible_since: None,
                theme: None,
                custom_pet: None,
                ai_generation: 0,
                ai_statuses: Vec::new(),
                custom_ai: HashMap::new(),
                last_bubble: None,
            }),
            sse_clients: Mutex::new(Vec::new()),
        }
    }

    pub fn custom_pets(&self) -> &Arc<CustomPetsStore> {
        &self.custom_pets
    }

    pub fn port(&self) -> u16 {
        self.port.load(Ordering::Relaxed)
    }

    pub fn obs_url(&self) -> Option<String> {
        let key = &self.access.get()?.obs;
        Some(format!("http://127.0.0.1:{}/obs#key={key}", self.port()))
    }

    pub fn is_agent_api_enabled(&self) -> bool {
        self.agent_api.lock().map(|g| g.enabled).unwrap_or(false)
    }

    /// 返回脱敏后的本机 Agent 接口状态（绝不返回 `agent_token` 原文）。
    pub fn agent_api_status(&self) -> AgentApiStatus {
        let port = self.port();
        let (enabled, has_token) = self
            .agent_api
            .lock()
            .map(|g| (g.enabled, valid_agent_token(&g.agent_token)))
            .unwrap_or((false, false));
        let dir = self
            .access
            .get()
            .map(|a| a.dir.clone())
            .or_else(|| bridge_dir().ok())
            .unwrap_or_else(|| PathBuf::from("~/.config/vibepaw/bridge"));
        AgentApiStatus {
            enabled,
            port,
            has_token,
            curl_config_path: dir.join("api.curl").to_string_lossy().to_string(),
            mcp_config_path: dir.join("mcp.json").to_string_lossy().to_string(),
            http_mcp_url: format!("http://127.0.0.1:{port}/mcp"),
            api_base_url: format!("http://127.0.0.1:{port}/api/v1"),
        }
    }

    /// Medium-P1 persist-before-publish（`agent-api.json` 为唯一权威开关与提交点）：
    /// 开启时在 `persist_lock` 临界区内**先**写辅助文件 `api.curl`（0600）与
    /// `agent-discovery.json`，**最后**才原子提交权威开关 `agent-api.json`（enabled=true），
    /// 全部成功后才发布内存开启态；任一步写盘失败绝不发布开启态，并明确执行辅助文件清理
    /// （回滚失败信息并入错误返回，绝不静默忽略）。
    /// 关闭时先在临界区内立刻置内存为关闭（第一时间阻断新请求），**先**原子提交权威开关
    /// `agent-api.json`（enabled=false），**再**删除 `api.curl` 并更新 `agent-discovery.json`；
    /// 即使辅助清理失败且不重试就直接冷重启，权威文件已是关闭态，绝不复活（仍向上返回 Err）。
    /// 若 `access` 上下文未初始化（`None`）：权威 `agent-api.json` 无从提交，开启路径强制
    /// 保持内存关闭、关闭路径仍先置内存关闭，两者均明确返回 `Err`，绝不静默跳过持久化返回 `Ok`。
    pub fn set_agent_api_enabled(&self, enabled: bool) -> Result<AgentApiStatus, String> {
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| "persist lock poisoned".to_string())?;
        let cur = {
            self.agent_api
                .lock()
                .map_err(|_| "agent api state lock failed".to_string())?
                .clone()
        };
        if enabled {
            // 候选配置只在内存外构建：绝不先公布开启态
            let mut next = cur.clone();
            next.enabled = true;
            if !valid_agent_token(&next.agent_token) {
                next.agent_token = new_agent_token_256();
            }
            let Some(access) = self.access.get() else {
                // access 未初始化：权威 agent-api.json 无从提交，绝不公布开启态；
                // fail-closed 强制内存保持关闭，并明确返回 Err，绝不静默 Ok
                if let Ok(mut guard) = self.agent_api.lock() {
                    guard.enabled = false;
                }
                return Err(
                    "Agent 接口访问上下文未初始化：无法提交权威 agent-api.json，已保持内存关闭"
                        .to_string(),
                );
            };
            if let Err(e) = (|| -> std::io::Result<()> {
                // 辅助文件先行：api.curl(0600) 与 agent-discovery.json
                sync_bridge_files(&access.dir, self.port(), &access.mcp, &next)?;
                // 权威开关最后原子提交：任何先前失败都不会留下 enabled=true
                save_agent_api_config(&access.dir, &next)
            })() {
                // fail-closed 清理：先移除可能残留的 api.curl，回写权威关闭态配置，
                // 再回写关闭态辅助文件；回滚自身失败信息并入错误返回，绝不静默忽略
                let mut msg = format!("开启 Agent 接口失败: {e}");
                if let Err(clean_e) = remove_api_curl_files(&access.dir, self.port()) {
                    msg.push_str(&format!("；api.curl 清理回滚失败: {clean_e}"));
                }
                if let Err(clean_e) = save_agent_api_config(&access.dir, &cur) {
                    msg.push_str(&format!("；权威配置回写失败: {clean_e}"));
                }
                if let Err(clean_e) =
                    sync_bridge_files(&access.dir, self.port(), &access.mcp, &cur)
                {
                    msg.push_str(&format!("；关闭态辅助文件回写失败: {clean_e}"));
                }
                return Err(msg);
            }
            // 全部必需磁盘文件提交成功后，才发布内存开启态
            let mut guard = self
                .agent_api
                .lock()
                .map_err(|_| "agent api state lock failed".to_string())?;
            *guard = next;
        } else {
            // fail-closed：先立刻置内存为关闭，第一时间阻断新请求
            let off = {
                let mut guard = self
                    .agent_api
                    .lock()
                    .map_err(|_| "agent api state lock failed".to_string())?;
                guard.enabled = false;
                if !valid_agent_token(&guard.agent_token) {
                    guard.agent_token = new_agent_token_256();
                }
                guard.clone()
            };
            let Some(access) = self.access.get() else {
                // access 未初始化：内存已 fail-closed 置为关闭，但权威 agent-api.json
                // 无法持久化；明确返回 Err，绝不静默跳过持久化并伪装 Ok
                return Err(
                    "Agent 接口访问上下文未初始化：内存已置为关闭，但权威 agent-api.json 无法持久化"
                        .to_string(),
                );
            };
            (|| -> std::io::Result<()> {
                // 权威开关先原子提交：此后即使辅助清理失败 + 直接冷重启也绝不复活
                save_agent_api_config(&access.dir, &off)?;
                // 测试注入钩子：模拟 api.curl 删除失败（磁盘残留旧凭据文件）
                #[cfg(test)]
                if self.fail_remove_api_curl.load(Ordering::Relaxed) {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        "injected api.curl removal failure",
                    ));
                }
                // 再删除 api.curl，随后更新 agent-discovery.json 等辅助文件
                remove_api_curl_files(&access.dir, self.port())?;
                sync_bridge_files(&access.dir, self.port(), &access.mcp, &off)
            })()
            .map_err(|e| format!("关闭 Agent 接口写盘失败: {e}"))?;
        }
        Ok(self.agent_api_status())
    }

    /// 轮换密钥（persist-before-publish）：先在 `persist_lock` 临界区内按序原子提交
    /// 含新密钥的全部必需磁盘文件，成功后才公布新密钥；任一步失败绝不公布新密钥，
    /// 并尽力恢复/写稳旧有效配置，保证内存与重启后磁盘状态一致。
    /// `access` 未初始化（`None`）时明确返回 `Err`，绝不公布未持久化的新密钥。
    pub fn rotate_agent_api_token(&self) -> Result<AgentApiStatus, String> {
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| "persist lock poisoned".to_string())?;
        let prev = {
            self.agent_api
                .lock()
                .map_err(|_| "agent api state lock failed".to_string())?
                .clone()
        };
        let mut next = prev.clone();
        next.agent_token = new_agent_token_256();
        let Some(access) = self.access.get() else {
            // access 未初始化：权威 agent-api.json 无法提交，绝不公布未持久化的新密钥
            return Err(
                "Agent 接口访问上下文未初始化：无法提交权威 agent-api.json，拒绝轮换密钥"
                    .to_string(),
            );
        };
        if let Err(e) = (|| -> std::io::Result<()> {
            save_agent_api_config(&access.dir, &next)?;
            sync_bridge_files(&access.dir, self.port(), &access.mcp, &next)
        })() {
            // 绝不公布新密钥：尽力恢复旧有效配置，保持内存与磁盘一致
            let _ = save_agent_api_config(&access.dir, &prev);
            let _ = sync_bridge_files(&access.dir, self.port(), &access.mcp, &prev);
            return Err(format!("轮换 Agent 密钥失败: {e}"));
        }
        {
            let mut guard = self
                .agent_api
                .lock()
                .map_err(|_| "agent api state lock failed".to_string())?;
            *guard = next;
        }
        Ok(self.agent_api_status())
    }

    /// High-P1：登记覆盖/修改待确认单并通过待取队列唤醒 main 展示确认条；
    /// 调用方拿到 pending_id 后向 Agent 返回 pending_confirmation。
    fn stage_pending_pet_change(
        &self,
        app: Option<&AppHandle>,
        change_kind: &'static str,
        kind: PendingPetChangeKind,
        target_id: Option<String>,
        pet_name: String,
    ) -> Result<String, String> {
        let pending_id = new_agent_token_256().chars().take(16).collect::<String>();
        {
            let mut map = self
                .pending_pet_changes
                .lock()
                .map_err(|_| "pending pet changes lock poisoned".to_string())?;
            let now = now_sec().max(0) as u64;
            map.retain(|_, c| now.saturating_sub(c.created_at) <= PENDING_PET_CONFIRM_TTL_SECS);
            if map.len() >= MAX_PENDING_PET_CONFIRMATIONS {
                return Err("待确认变更队列已满，请先在桌面处理现有确认".to_string());
            }
            map.insert(
                pending_id.clone(),
                PendingPetChange {
                    kind,
                    target_id,
                    created_at: now,
                },
            );
        }
        if let Some(app) = app {
            crate::emit_pet_mcp(
                app,
                json!({
                    "action": "confirm_pet_change",
                    "pendingId": pending_id,
                    "changeKind": change_kind,
                    "petName": pet_name,
                }),
            );
        }
        Ok(pending_id)
    }

    /// apply/patch 落盘后的统一后置动作：更新快照、通知 main、SSE 广播。
    pub fn emit_apply_outcome(
        &self,
        app: Option<&AppHandle>,
        outcome: &custom_pets::ApplyOutcome,
        operation: &str,
    ) {
        if let Ok(mut snap) = self.snapshot.lock() {
            snap.skin = "custom".to_string();
            snap.custom_pet = Some(outcome.pet.clone());
        }
        if let Some(app) = app {
            crate::emit_pet_mcp(
                app,
                json!({
                    "action": "apply_custom_pet",
                    "pet": outcome.pet,
                    "pets": outcome.pets,
                    "activeCustomPetId": outcome.active_custom_pet_id,
                    "revision": outcome.revision,
                    "overwritten": outcome.overwritten,
                    "canUndo": outcome.can_undo,
                    "operation": operation,
                }),
            );
        }
        self.broadcast_sse(&json!({
            "type": "config",
            "skin": "custom",
            "customPet": outcome.pet,
        }));
    }

    /// main 用户点「确认保存」后消费待确认单并一次性原子写盘。
    pub fn confirm_pending_pet_change(
        &self,
        app: Option<&AppHandle>,
        pending_id: &str,
    ) -> Result<custom_pets::ApplyOutcome, String> {
        let entry = {
            let mut map = self
                .pending_pet_changes
                .lock()
                .map_err(|_| "pending pet changes lock poisoned".to_string())?;
            map.remove(pending_id)
        };
        let Some(entry) = entry else {
            return Err("待确认变更不存在或已被消费".to_string());
        };
        let is_patch = matches!(entry.kind, PendingPetChangeKind::Patch { .. });
        if (now_sec().max(0) as u64).saturating_sub(entry.created_at) > PENDING_PET_CONFIRM_TTL_SECS {
            return Err("待确认变更已过期，磁盘未改动".to_string());
        }
        let outcome = match entry.kind {
            PendingPetChangeKind::Overwrite { blueprint } => self
                .custom_pets
                .overwrite_confirmed_pet(&blueprint, entry.target_id.as_deref())?,
            PendingPetChangeKind::Patch { patch } => self
                .custom_pets
                .patch_pet(entry.target_id.as_deref(), &patch)?,
        };
        self.emit_apply_outcome(app, &outcome, if is_patch { "patch" } else { "apply" });
        Ok(outcome)
    }

    /// main 用户点「放弃」后丢弃待确认单：磁盘零改动。
    pub fn reject_pending_pet_change(&self, pending_id: &str) -> Result<bool, String> {
        let mut map = self
            .pending_pet_changes
            .lock()
            .map_err(|_| "pending pet changes lock poisoned".to_string())?;
        Ok(map.remove(pending_id).is_some())
    }

    pub fn is_shield_active(&self) -> bool {
        self.shield_active.load(Ordering::Acquire)
    }

    pub(crate) fn is_privacy_active(&self) -> bool {
        self.privacy_active.load(Ordering::Acquire)
    }

    pub(crate) fn with_open_trail_input(&self, send: impl FnOnce()) -> bool {
        let Ok(snap) = self.snapshot.lock() else {
            return false;
        };
        if snap.shield || snap.privacy {
            return false;
        }
        // Serialize the final Channel send with privacy transitions and their ClearTrail.
        send();
        true
    }

    pub fn shield_generation(&self) -> u64 {
        self.shield_generation.load(Ordering::Acquire)
    }

    pub fn set_system_shield(&self, app: Option<&AppHandle>, active: bool) {
        self.update_shield(app, active, ShieldSource::System);
    }

    fn update_shield(&self, app: Option<&AppHandle>, active: bool, source: ShieldSource) {
        let Ok(mut snap) = self.snapshot.lock() else {
            return;
        };
        match source {
            ShieldSource::System => snap.system_shield = active,
            ShieldSource::Manual => snap.manual_shield = active,
        }
        let active = snap.manual_shield || snap.system_shield;
        if snap.shield != active {
            snap.shield = active;
            snap.public_keys_down.clear();
            snap.names_visible_since = Some(Instant::now());
            self.shield_active.store(active, Ordering::Release);
            self.shield_generation.fetch_add(1, Ordering::Release);
            if let Some(app) = app {
                if active {
                    crate::snow::clear_private_trail(app);
                }
                let _ = app.emit("pet-privacy-shield", json!({ "active": active }));
            }
            self.broadcast_sse(&json!({ "type": "shield", "active": active }));
        }
    }

    pub fn broadcast_input(&self, ev: &crate::keys::InputEvent, key: Option<(u32, Instant)>) {
        #[cfg(target_os = "windows")]
        if !ev.label.is_empty() {
            return;
        }
        self.publish_input(ev, key, |_| {});
    }

    #[cfg(any(target_os = "windows", test))]
    pub(crate) fn dispatch_windows_input(
        &self,
        dispatch: crate::focus_policy::KeyDispatch,
        epochs_current: impl FnOnce() -> bool,
        emit_main: impl FnOnce(&crate::keys::InputEvent),
    ) -> bool {
        use crate::focus_policy::KeyDispatch;
        match dispatch {
            KeyDispatch::Named(key) => {
                let (event, identity) = key.into_event();
                self.publish_input_if(&event, Some(identity), epochs_current, emit_main)
            }
            KeyDispatch::Reset => {
                self.publish_input(
                    &crate::keys::InputEvent::key("reset-keyboard", ""),
                    None,
                    emit_main,
                );
                true
            }
            KeyDispatch::Suppress => true,
        }
    }

    fn publish_input(
        &self,
        ev: &crate::keys::InputEvent,
        key: Option<(u32, Instant)>,
        emit_main: impl FnOnce(&crate::keys::InputEvent),
    ) {
        self.publish_input_if(ev, key, || true, emit_main);
    }

    fn publish_input_if(
        &self,
        ev: &crate::keys::InputEvent,
        key: Option<(u32, Instant)>,
        epochs_current: impl FnOnce() -> bool,
        emit_main: impl FnOnce(&crate::keys::InputEvent),
    ) -> bool {
        let Ok(mut snap) = self.snapshot.lock() else {
            return false;
        };
        if (!ev.label.is_empty() && snap.shield) || !epochs_current() {
            return false;
        }
        if ev.kind == "reset-keyboard" {
            snap.public_keys_down.clear();
        }
        emit_main(ev);
        let public = key.is_some_and(|(code, captured)| {
            if snap.privacy || snap.names_visible_since.is_some_and(|start| captured < start) {
                snap.public_keys_down.remove(&code);
                return false;
            }
            match ev.kind {
                "keydown" => {
                    snap.public_keys_down.insert(code);
                    true
                }
                "keyup" => snap.public_keys_down.remove(&code),
                _ => false,
            }
        });
        let payload = if !ev.label.is_empty() && !public {
            json!({ "kind": ev.kind, "label": "" })
        } else if let Ok(payload) = serde_json::to_value(ev) {
            payload
        } else {
            return false;
        };
        self.broadcast_sse(&json!({ "type": "input", "payload": payload }));
        true
    }

    pub fn broadcast_pointer(&self, x: f64, y: f64) {
        self.broadcast_sse(&json!({ "type": "pointer", "payload": { "x": x, "y": y } }));
    }

    pub fn set_privacy(&self, app: Option<&AppHandle>, enabled: bool) {
        let Ok(mut snap) = self.snapshot.lock() else {
            return;
        };
        if snap.privacy != enabled {
            snap.privacy = enabled;
            snap.public_keys_down.clear();
            snap.names_visible_since = Some(Instant::now());
            if enabled {
                self.privacy_active.store(true, Ordering::Release);
            }
            self.shield_generation.fetch_add(1, Ordering::Release);
            if !enabled {
                self.privacy_active.store(false, Ordering::Release);
            } else if let Some(app) = app {
                crate::snow::clear_private_trail(app);
            }
        }
        if let Some(app) = app {
            crate::emit_pet_mcp(
                app,
                json!({ "action": "set_privacy", "enabled": enabled }),
            );
        }
        self.broadcast_sse(&json!({ "type": "config", "privacy": enabled }));
    }

    pub fn update_ui_state(
        &self,
        skin: &str,
        show_keyboard: bool,
        theme: Option<Value>,
        custom_pet: Option<Value>,
    ) {
        let Ok(mut snap) = self.snapshot.lock() else {
            return;
        };
        snap.skin = skin.to_string();
        snap.show_keyboard = show_keyboard;
        snap.theme = theme.clone();
        snap.custom_pet = custom_pet.clone();
        self.broadcast_sse(&json!({
            "type": "config",
            "skin": skin,
            "showKeyboard": show_keyboard,
            "privacy": snap.privacy,
            "theme": theme,
            "customPet": custom_pet,
        }));
    }

    pub fn update_ai_statuses(&self, generation: u64, statuses: &[crate::ai_monitor::AiToolStatus]) {
        let passive: Vec<Value> = statuses
            .iter()
            .filter_map(|s| serde_json::to_value(s).ok())
            .collect();
        let merged = {
            let Ok(mut snap) = self.snapshot.lock() else {
                return;
            };
            if generation < snap.ai_generation {
                return;
            }
            snap.ai_generation = generation;
            snap.ai_statuses = passive;
            merge_statuses(&snap.ai_statuses, &snap.custom_ai)
        };
        self.broadcast_sse(&json!({ "type": "ai", "payload": merged }));
    }

    pub fn clear_custom_ai(&self, id: &str) {
        let removed = if let Ok(mut snap) = self.snapshot.lock() {
            snap.custom_ai.remove(id).is_some()
        } else {
            false
        };
        if removed {
            if let Ok(snap) = self.snapshot.lock() {
                let merged = merge_statuses(&snap.ai_statuses, &snap.custom_ai);
                self.broadcast_sse(&json!({ "type": "ai", "payload": merged }));
            }
        }
    }

    pub fn snapshot_json(&self) -> Value {
        let Ok(snap) = self.snapshot.lock() else {
            return json!({});
        };
        Self::serialize_snapshot(&snap)
    }

    fn serialize_snapshot(snap: &BridgeSnapshot) -> Value {
        let merged = merge_statuses(&snap.ai_statuses, &snap.custom_ai);
        json!({
            "ok": true,
            "skin": snap.skin,
            "showKeyboard": snap.show_keyboard,
            "privacy": snap.privacy,
            "shield": snap.shield,
            "theme": snap.theme,
            "customPet": snap.custom_pet,
            "aiStatuses": merged,
            "lastBubble": snap.last_bubble,
        })
    }

    fn subscribe(&self) -> Option<(Value, std::sync::mpsc::Receiver<String>)> {
        let snap = self.snapshot.lock().ok()?;
        let mut clients = self.sse_clients.lock().ok()?;
        let (tx, rx) = sync_channel(128);
        let initial = Self::serialize_snapshot(&snap);
        clients.push(tx);
        Some((initial, rx))
    }

    #[cfg(test)]
    pub(crate) fn subscribe_for_test(&self) -> Option<(Value, std::sync::mpsc::Receiver<String>)> {
        self.subscribe()
    }

    fn broadcast_sse(&self, msg: &Value) {
        let Ok(text) = serde_json::to_string(msg) else {
            return;
        };
        let Ok(mut clients) = self.sse_clients.lock() else {
            return;
        };
        clients.retain(|client| client.try_send(text.clone()).is_ok());
    }

    /// 7 个纯捏宠与安全查询工具（供 HTTP MCP `POST /mcp`、REST v1 `/api/v1/*` 以及 Stdio MCP 共享）。
    pub fn handle_agent_pet_tool(
        &self,
        app: Option<&AppHandle>,
        tool: &str,
        args: &Value,
    ) -> Result<Value, String> {
        match tool {
            "get_pet_schema" => {
                let mut schema = custom_pets::get_pet_schema_json();
                if let Some(obj) = schema.as_object_mut() {
                    obj.insert("ok".to_string(), Value::Bool(true));
                }
                Ok(schema)
            }
            "validate_blueprint" => {
                let target = args.get("blueprint").unwrap_or(args);
                let res = custom_pets::validate_blueprint_value(target);
                Ok(json!({
                    "ok": true,
                    "valid": res.valid,
                    "errors": res.errors,
                    "warnings": res.warnings,
                    "normalized": res.normalized,
                    "byte_size": res.byte_size,
                }))
            }
            "preview_or_apply_pet" => {
                let raw_bp = args.get("blueprint").unwrap_or(args);
                // High-P1：默认严格为纯预览，绝不落盘；仅显式 mode:"apply" 才进入保存流程。
                let mode = args
                    .get("mode")
                    .and_then(|v| v.as_str())
                    .unwrap_or("preview");
                if !matches!(mode, "preview" | "apply") {
                    return Err(format!("mode 必须是 'preview' 或 'apply'，收到: {mode}"));
                }
                let preview_seconds = args
                    .get("preview_seconds")
                    .or_else(|| args.get("previewSeconds"))
                    .and_then(|v| v.as_u64())
                    .unwrap_or(15)
                    .clamp(5, 60);

                let validation = custom_pets::validate_blueprint_value(raw_bp);
                if !validation.valid {
                    return Err(format!(
                        "蓝图校验失败: {}",
                        validation.errors.join("; ")
                    ));
                }
                let norm = validation
                    .normalized
                    .ok_or_else(|| "蓝图规范化失败".to_string())?;
                let share_url = custom_pets::build_workshop_share_url(&norm);

                if mode == "preview" {
                    let payload = json!({
                        "action": "preview_custom_pet",
                        "blueprint": norm,
                        "previewSeconds": preview_seconds,
                    });
                    if let Some(app) = app {
                        crate::emit_pet_mcp(app, payload);
                    }
                    self.broadcast_sse(&json!({
                        "type": "config",
                        "skin": "custom",
                        "customPet": norm,
                    }));
                    Ok(json!({
                        "ok": true,
                        "mode": "preview",
                        "preview_seconds": preview_seconds,
                        "pet": norm,
                        "warnings": validation.warnings,
                        "share_url": share_url,
                    }))
                } else {
                    let pet_name = norm
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("自创宠")
                        .to_string();
                    // High-P1：未确认 apply 一律走单锁原子「仅新增」，查重/查满/插入/落盘在
                    // 同一临界区完成，彻底消除并发窗口下「新增变覆盖」的静默替换竞态。
                    match self.custom_pets.insert_new_pet_only(&norm) {
                        Ok(outcome) => {
                            self.emit_apply_outcome(app, &outcome, "apply");
                            let applied_share_url =
                                custom_pets::build_workshop_share_url(&outcome.pet);
                            Ok(json!({
                                "ok": true,
                                "mode": "apply",
                                "status": "applied",
                                "revision": outcome.revision,
                                "pet": outcome.pet,
                                "overwritten": outcome.overwritten,
                                "can_undo": outcome.can_undo,
                                "total_custom_pets": outcome.total_custom_pets,
                                "warnings": validation.warnings,
                                "share_url": applied_share_url,
                            }))
                        }
                        Err(custom_pets::InsertNewPetError::AlreadyExists {
                            revision,
                            existing_id,
                            existing_name,
                        }) => {
                            // 命中已有 id 或同 name+author：顺滑转桌面待确认单，绝不写盘
                            let pending_id = self.stage_pending_pet_change(
                                app,
                                "overwrite",
                                PendingPetChangeKind::Overwrite {
                                    blueprint: norm.clone(),
                                },
                                Some(existing_id.clone()),
                                pet_name.clone(),
                            )?;
                            Ok(json!({
                                "ok": true,
                                "mode": "apply",
                                "status": "pending_confirmation",
                                "revision": revision,
                                "pending_id": pending_id,
                                "change_kind": "overwrite",
                                "pet_name": pet_name,
                                "existing_id": existing_id,
                                "existing_name": existing_name,
                                "message": "命中库内已有作品，已在桌面弹出确认条，等待用户确认后才会写入",
                                "warnings": validation.warnings,
                                "share_url": share_url,
                            }))
                        }
                        Err(e) => Err(e.to_string()),
                    }
                }
            }
            "patch_custom_pet" => {
                let target_id = args.get("id").and_then(|v| v.as_str());
                let patch = args
                    .get("patch")
                    .ok_or_else(|| "patch 对象必填".to_string())?;
                // High-P1：一切 patch 一律先桌面确认，绝不直接写盘
                let (resolved_id, pet_name, revision) =
                    self.custom_pets.validate_patch_target(target_id, patch)?;
                let pending_id = self.stage_pending_pet_change(
                    app,
                    "patch",
                    PendingPetChangeKind::Patch {
                        patch: patch.clone(),
                    },
                    Some(resolved_id.clone()),
                    pet_name.clone(),
                )?;
                Ok(json!({
                    "ok": true,
                    "status": "pending_confirmation",
                    "revision": revision,
                    "pending_id": pending_id,
                    "change_kind": "patch",
                    "target_id": resolved_id,
                    "pet_name": pet_name,
                    "message": "已在桌面弹出确认条，等待用户确认后才会写入",
                }))
            }
            "list_pets" => {
                let store = self.custom_pets.snapshot();
                let (active_skin, active_custom_id) = self
                    .snapshot
                    .lock()
                    .map(|s| {
                        let cid = s
                            .custom_pet
                            .as_ref()
                            .and_then(|p| p.get("id"))
                            .and_then(|v| v.as_str())
                            .map(str::to_string)
                            .or_else(|| store.active_custom_pet_id.clone());
                        (s.skin.clone(), cid)
                    })
                    .unwrap_or_else(|_| ("capybara".to_string(), store.active_custom_pet_id.clone()));

                let builtin: Vec<Value> = custom_pets::BUILTIN_SKINS
                    .iter()
                    .map(|(id, name, name_en)| {
                        json!({
                            "id": id,
                            "name": name,
                            "nameEn": name_en,
                            "kind": "builtin",
                        })
                    })
                    .collect();
                let custom: Vec<Value> = store
                    .pets
                    .iter()
                    .map(|p| {
                        let pid = p.get("id").and_then(|v| v.as_str()).unwrap_or("");
                        json!({
                            "id": pid,
                            "qualifiedId": format!("custom:{pid}"),
                            "name": p["name"],
                            "author": p["author"],
                            "archetype": p["body"]["archetype"],
                            "primaryColor": p["colors"]["primary"],
                            "kind": "custom",
                        })
                    })
                    .collect();

                Ok(json!({
                    "ok": true,
                    "active": {
                        "skin": active_skin,
                        "custom_pet_id": active_custom_id,
                    },
                    "builtin": builtin,
                    "custom": custom,
                    "total_custom_pets": custom.len(),
                    "revision": store.revision,
                }))
            }
            "switch_pet" => {
                let raw_id = args
                    .get("id")
                    .or_else(|| args.get("pet_id"))
                    .or_else(|| args.get("skin"))
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "id 必填（支持内置宠如 capybara 或自创宠 custom:<id>）".to_string())?;

                if custom_pets::is_builtin_skin(raw_id) {
                    let store = self.custom_pets.set_active_custom_pet(None)?;
                    if let Ok(mut snap) = self.snapshot.lock() {
                        snap.skin = raw_id.to_string();
                        snap.custom_pet = None;
                    }
                    if let Some(app) = app {
                        crate::emit_pet_mcp(
                            app,
                            json!({
                                "action": "switch_pet",
                                "kind": "builtin",
                                "skin": raw_id,
                                "revision": store.revision,
                            }),
                        );
                    }
                    self.broadcast_sse(&json!({
                        "type": "config",
                        "skin": raw_id,
                        "customPet": Value::Null,
                    }));
                    return Ok(json!({
                        "ok": true,
                        "kind": "builtin",
                        "id": raw_id,
                        "skin": raw_id,
                        "revision": store.revision,
                    }));
                }

                let custom_id = raw_id.strip_prefix("custom:").unwrap_or(raw_id).trim();
                if custom_id.is_empty() {
                    return Err(format!("未找到内置宠或自创宠: {raw_id}"));
                }
                let store = self.custom_pets.set_active_custom_pet(Some(custom_id))?;
                let pet = store
                    .pets
                    .into_iter()
                    .find(|p| p["id"].as_str() == Some(custom_id))
                    .ok_or_else(|| format!("pet_not_found:{custom_id}"))?;
                if let Ok(mut snap) = self.snapshot.lock() {
                    snap.skin = "custom".to_string();
                    snap.custom_pet = Some(pet.clone());
                }
                if let Some(app) = app {
                    crate::emit_pet_mcp(
                        app,
                        json!({
                            "action": "switch_pet",
                            "kind": "custom",
                            "petId": custom_id,
                            "pet": pet,
                            "revision": store.revision,
                        }),
                    );
                }
                self.broadcast_sse(&json!({
                    "type": "config",
                    "skin": "custom",
                    "customPet": pet,
                }));
                Ok(json!({
                    "ok": true,
                    "kind": "custom",
                    "id": custom_id,
                    "qualified_id": format!("custom:{custom_id}"),
                    "skin": "custom",
                    "pet": pet,
                    "revision": store.revision,
                }))
            }
            "export_pet" => {
                let raw_id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "id 必填".to_string())?;
                let (pet, revision) = self
                    .custom_pets
                    .find_pet_with_revision(raw_id)
                    .ok_or_else(|| format!("未找到自创宠: {raw_id}"))?;
                let share_code = custom_pets::encode_pet_share_code(&pet);
                let share_url = custom_pets::build_workshop_share_url(&pet);
                Ok(json!({
                    "ok": true,
                    "revision": revision,
                    "id": pet["id"],
                    "name": pet["name"],
                    "share_code": share_code,
                    "share_url": share_url,
                    "blueprint": custom_pets::serialize_export_blueprint(&pet),
                }))
            }
            _ => Err(format!("tool not allowed on Agent API: {tool}")),
        }
    }

    /// 供内部 Stdio MCP (`POST /api/mcp`) 调用：兼容原有 7 个工具 + 新增 7 个捏宠工具。
    pub fn handle_mcp_tool(
        &self,
        app: Option<&AppHandle>,
        tool: &str,
        args: &Value,
    ) -> Result<Value, String> {
        if AGENT_ALLOWED_TOOLS.contains(&tool) {
            return self.handle_agent_pet_tool(app, tool, args);
        }
        match tool {
            "get_pet_state" => Ok(self.snapshot_json()),
            "pet_say" => {
                let raw_text = args
                    .get("text")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "text must be a non-empty string".to_string())?;
                let text = truncate_chars(raw_text, 160);
                let tone = match args.get("tone").and_then(|v| v.as_str()).unwrap_or("info") {
                    "success" | "warn" | "cheer" => {
                        args.get("tone").and_then(|v| v.as_str()).unwrap()
                    }
                    _ => "info",
                };
                let duration_ms = args
                    .get("duration_ms")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(5200)
                    .clamp(1500, 15000);
                let sender = args
                    .get("sender")
                    .and_then(|v| v.as_str())
                    .map(|s| truncate_chars(s.trim(), 32))
                    .filter(|s| !s.is_empty());

                let payload = json!({
                    "action": "say",
                    "text": text,
                    "tone": tone,
                    "durationMs": duration_ms,
                    "sender": sender,
                });
                if let Ok(mut snap) = self.snapshot.lock() {
                    snap.last_bubble = Some(payload.clone());
                }
                if let Some(app) = app {
                    crate::emit_pet_mcp(app, payload.clone());
                }
                self.broadcast_sse(&json!({ "type": "mcp", "payload": payload }));
                Ok(json!({ "ok": true, "shown": payload }))
            }
            "pet_react" => {
                let action = args
                    .get("action")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| "action is required".to_string())?;
                const ALLOWED: [&str; 9] = [
                    "celebrate",
                    "wave",
                    "happy",
                    "grumpy",
                    "pet",
                    "jump",
                    "spin",
                    "ear_twitch",
                    "tail_flick",
                ];
                if !ALLOWED.contains(&action) {
                    return Err(format!("unsupported reaction action: {action}"));
                }
                let message = args
                    .get("message")
                    .and_then(|v| v.as_str())
                    .map(|s| truncate_chars(s.trim(), 160))
                    .filter(|s| !s.is_empty());
                let sender = args
                    .get("sender")
                    .and_then(|v| v.as_str())
                    .map(|s| truncate_chars(s.trim(), 32))
                    .filter(|s| !s.is_empty());

                let payload = json!({
                    "action": "react",
                    "reaction": action,
                    "message": message,
                    "sender": sender,
                });
                if let Some(app) = app {
                    crate::emit_pet_mcp(app, payload.clone());
                }
                self.broadcast_sse(&json!({ "type": "mcp", "payload": payload }));
                Ok(json!({ "ok": true, "reaction": action }))
            }
            "set_ai_progress" => {
                let raw_id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "id must be a non-empty string".to_string())?;
                let id = truncate_chars(raw_id, 48);
                let name = args
                    .get("name")
                    .and_then(|v| v.as_str())
                    .map(|s| truncate_chars(s.trim(), 48))
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| id.clone());
                let raw_state = args
                    .get("state")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| "state is required (working|waiting|done|idle)".to_string())?;
                let detail_in = args
                    .get("detail")
                    .and_then(|v| v.as_str())
                    .map(|s| truncate_chars(s.trim(), 100))
                    .unwrap_or_default();

                let entry = match raw_state {
                    "working" => Some(json!({
                        "id": id,
                        "name": name,
                        "state": "working",
                        "detail": if detail_in.is_empty() { "运行中…".to_string() } else { detail_in },
                        "updated_at": now_sec(),
                        "installed": true,
                        "source": "mcp",
                    })),
                    "waiting" => Some(json!({
                        "id": id,
                        "name": name,
                        "state": "attention",
                        "detail": if detail_in.is_empty() { "待确认".to_string() } else { format!("待确认 · {detail_in}") },
                        "updated_at": now_sec(),
                        "installed": true,
                        "source": "mcp",
                    })),
                    "done" => Some(json!({
                        "id": id,
                        "name": name,
                        "state": "attention",
                        "detail": if detail_in.is_empty() { "已完成".to_string() } else { format!("已完成 · {detail_in}") },
                        "updated_at": now_sec(),
                        "installed": true,
                        "source": "mcp",
                    })),
                    "idle" => None,
                    _ => return Err(format!("invalid AI state: {raw_state}")),
                };

                let (merged, say_opt) = {
                    let Ok(mut snap) = self.snapshot.lock() else {
                        return Err("state lock failed".to_string());
                    };
                    if let Some(val) = entry.clone() {
                        snap.custom_ai.insert(id.clone(), val);
                    } else {
                        snap.custom_ai.remove(&id);
                    }
                    let merged = merge_statuses(&snap.ai_statuses, &snap.custom_ai);
                    let say_opt = args
                        .get("say")
                        .and_then(|v| v.as_str())
                        .map(|s| truncate_chars(s.trim(), 160))
                        .filter(|s| !s.is_empty());
                    (merged, say_opt)
                };

                let payload = json!({
                    "action": "ai_progress",
                    "id": id,
                    "entry": entry,
                    "statuses": merged,
                    "say": say_opt,
                    "name": name,
                });
                if let Some(app) = app {
                    crate::emit_pet_mcp(app, payload);
                }
                self.broadcast_sse(&json!({ "type": "ai", "payload": merged }));
                if let Some(text) = say_opt {
                    let say_payload = json!({
                        "action": "say",
                        "text": text,
                        "tone": match raw_state { "done" => "success", "waiting" => "warn", _ => "info" },
                        "durationMs": 5500,
                        "sender": name,
                    });
                    self.broadcast_sse(&json!({ "type": "mcp", "payload": say_payload }));
                }
                Ok(json!({ "ok": true, "id": id, "state": raw_state }))
            }
            "switch_skin" => {
                let skin = args
                    .get("skin")
                    .and_then(|v| v.as_str())
                    .map(custom_pets::resolve_legacy_skin)
                    .ok_or_else(|| "skin is required (dimo|cat|xiaohei2d|naiwa|usagi|hellokitty|rilakkuma|capybara)".to_string())?;
                if !custom_pets::is_builtin_skin(skin) {
                    return Err(format!("unknown skin: {skin}"));
                }
                let store = self.custom_pets.set_active_custom_pet(None)?;
                if let Ok(mut snap) = self.snapshot.lock() {
                    snap.skin = skin.to_string();
                    snap.custom_pet = None;
                }
                if let Some(app) = app {
                    crate::emit_pet_command(app, format!("skin:{skin}"));
                }
                self.broadcast_sse(&json!({ "type": "config", "skin": skin }));
                Ok(json!({ "ok": true, "skin": skin, "revision": store.revision }))
            }
            "set_privacy_shield" => {
                let enabled = args
                    .get("enabled")
                    .and_then(|v| v.as_bool())
                    .ok_or_else(|| "enabled (boolean) is required".to_string())?;
                let mode = args
                    .get("mode")
                    .and_then(|v| v.as_str())
                    .unwrap_or("shield");
                if mode == "privacy" {
                    self.set_privacy(app, enabled);
                } else {
                    self.update_shield(app, enabled, ShieldSource::Manual);
                }
                Ok(json!({ "ok": true, "mode": mode, "enabled": enabled }))
            }
            "get_ai_quotas" => crate::ai_quota::get_local_quota_summary_json(),
            _ => Err(format!("unknown tool: {tool}")),
        }
    }
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    s.chars().take(max_chars).collect()
}

fn merge_statuses(passive: &[Value], custom: &HashMap<String, Value>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::with_capacity(passive.len() + custom.len());
    for item in passive {
        if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
            if let Some(over) = custom.get(id) {
                out.push(over.clone());
                continue;
            }
        }
        out.push(item.clone());
    }
    for (id, val) in custom {
        let exists = passive
            .iter()
            .any(|p| p.get("id").and_then(|v| v.as_str()) == Some(id.as_str()));
        if !exists {
            out.push(val.clone());
        }
    }
    out
}

pub fn candidate_ports() -> Vec<u16> {
    if let Ok(raw) = std::env::var("VIBEPAW_PORT") {
        if let Ok(p) = raw.trim().parse::<u16>() {
            // 严格限制在 27520..=27525：越界一律拒绝环境变量并回退标准 6 端口探活
            if (DEFAULT_PORT..DEFAULT_PORT + PORT_SPAN).contains(&p) {
                return vec![p];
            }
        }
    }
    (DEFAULT_PORT..DEFAULT_PORT + PORT_SPAN).collect()
}

pub fn spawn(app: AppHandle, state: Arc<BridgeState>) {
    let mut bound: Option<(u16, TcpListener)> = None;
    for port in candidate_ports() {
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", port)) {
            state.port.store(port, Ordering::Relaxed);
            bound = Some((port, listener));
            break;
        }
    }
    let Some((port, listener)) = bound else {
        eprintln!("[vibepaw] OBS/MCP HTTP 服务启动失败：本地端口均被占用");
        return;
    };
    match bridge_dir().and_then(|dir| initialize_access(&dir, port)) {
        Ok((access, agent_cfg)) => {
            if let Ok(mut guard) = state.agent_api.lock() {
                *guard = agent_cfg;
            }
            if state.access.set(access).is_err() {
                return;
            }
        }
        Err(e) => {
            eprintln!("[vibepaw] 无法初始化桥接凭据: {e}");
            return;
        }
    }
    eprintln!("[vibepaw] OBS 透明源 & MCP 桥接已启动: http://127.0.0.1:{port}/obs");

    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            serve_connection(Some(&app), &state, stream);
        }
    });
}

#[derive(Default)]
struct Request {
    method: String,
    target: String,
    host: Option<String>,
    origin: Option<String>,
    authorization: Option<String>,
    has_proxy_host_header: bool,
    body: Vec<u8>,
}

/// 绝对截止时间硬约束读包装器：每一次底层 `read` syscall 前都把 socket 读超时
/// 收紧为距离 `deadline` 的剩余时间；期限已过立即 `TimedOut` 中断。
/// 慢速且无换行的 `read_line`、逐字节分片的 `read_exact` 都无法靠
/// 「每次 syscall 只差一点」越过同一绝对期限无限续命。
struct DeadlineReader<'a> {
    stream: &'a TcpStream,
    deadline: Instant,
}

impl Read for DeadlineReader<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let rem = match self.deadline.checked_duration_since(Instant::now()) {
            Some(rem) if !rem.is_zero() => rem,
            _ => {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::TimedOut,
                    "request deadline exceeded",
                ));
            }
        };
        self.stream.set_read_timeout(Some(rem))?;
        self.stream.read(buf)
    }
}

/// `Err(Some(status))` → 回写 HTTP 状态后关闭；`Err(None)` → 静默关闭。
/// `deadline` 为整次请求头+请求体读取的绝对截止期限：`BufReader` 直接构建在
/// `DeadlineReader` 之上，单次未换行 `read_line` 与慢速 `read_exact` 的每一次
/// 底层 syscall 都受同一绝对期限硬约束，超时立即中断。
fn read_http_request(
    stream: &mut TcpStream,
    deadline: Instant,
) -> Result<Request, Option<&'static str>> {
    stream
        .set_write_timeout(Some(Duration::from_secs(5)))
        .map_err(|_| None)?;
    let mut reader = BufReader::new(DeadlineReader { stream, deadline });
    let mut headers = (&mut reader).take(16 * 1024);
    let mut line = String::new();
    headers.read_line(&mut line).map_err(|_| None)?;
    let mut parts = line.split_whitespace();
    let mut request = Request {
        method: parts.next().ok_or(None)?.to_owned(),
        target: parts.next().ok_or(None)?.to_owned(),
        ..Default::default()
    };
    let mut content_len = None;
    loop {
        line.clear();
        if headers.read_line(&mut line).map_err(|_| None)? == 0 {
            return Err(None);
        }
        if line == "\r\n" {
            break;
        }
        let (key, value) = line.trim_end().split_once(':').ok_or(None)?;
        let value = value.trim();
        let lower_key = key.to_ascii_lowercase();
        let field = match lower_key.as_str() {
            "host" => &mut request.host,
            "origin" => &mut request.origin,
            "authorization" => &mut request.authorization,
            "transfer-encoding" => return Err(None),
            "x-forwarded-host" | "forwarded" => {
                request.has_proxy_host_header = true;
                continue;
            }
            "content-length" => {
                // 在鉴权与 JSON 解析之前先校验 Content-Length：超限立刻 413
                let len: usize = value
                    .parse()
                    .map_err(|_| Some("400 Bad Request"))?;
                if len > MAX_HTTP_BODY_BYTES {
                    return Err(Some("413 Payload Too Large"));
                }
                if content_len.replace(len).is_some() {
                    return Err(Some("400 Bad Request"));
                }
                continue;
            }
            _ => continue,
        };
        if field.replace(value.to_owned()).is_some() {
            return Err(None);
        }
    }
    request.body.resize(content_len.unwrap_or_default(), 0);
    reader.read_exact(&mut request.body).map_err(|_| None)?;
    Ok(request)
}

fn is_agent_api_path(path: &str) -> bool {
    path == "/mcp" || path.starts_with("/api/v1/")
}

fn is_valid_loopback_host(host: Option<&str>, port: u16) -> bool {
    let Some(h) = host else {
        return false;
    };
    let h_lower = h.to_ascii_lowercase();
    h_lower == format!("127.0.0.1:{port}") || h_lower == format!("localhost:{port}")
}

enum AgentAuthOutcome {
    Authorized,
    Forbidden(&'static str, &'static str),
    Unauthorized(&'static str, &'static str),
}

fn check_agent_api_request(req: &Request, port: u16, cfg: &AgentApiConfig) -> AgentAuthOutcome {
    // 1. 严格 Host 校验（防 DNS Rebinding）
    if !is_valid_loopback_host(req.host.as_deref(), port) || req.has_proxy_host_header {
        return AgentAuthOutcome::Forbidden("forbidden_host", "Invalid or proxied Host header");
    }
    // 2. 严格 Origin 拒绝（含跨源与 Origin: null；仅放行无 Origin 的本机直连客户端）
    if req.origin.is_some() {
        return AgentAuthOutcome::Forbidden(
            "forbidden_origin",
            "Browser cross-origin and null-origin requests are rejected",
        );
    }
    // 3. Opt-in 开关：默认关闭时一律 403
    if !cfg.enabled {
        return AgentAuthOutcome::Forbidden(
            "agent_api_disabled",
            "Local Agent pet-creator API is disabled by default. Enable it in VibePaw menu -> Preferences & Tools.",
        );
    }
    // 4. 独立 256-bit Bearer 常量时间鉴权
    let Some(bearer) = req
        .authorization
        .as_deref()
        .and_then(|s| s.strip_prefix("Bearer "))
    else {
        return AgentAuthOutcome::Unauthorized(
            "unauthorized",
            "Missing Authorization: Bearer token",
        );
    };
    if !valid_agent_token(&cfg.agent_token) || !ct_eq(bearer, &cfg.agent_token) {
        return AgentAuthOutcome::Unauthorized(
            "unauthorized",
            "Invalid Agent API Bearer token",
        );
    }
    AgentAuthOutcome::Authorized
}

fn authorized(req: &Request, port: u16, access: &BridgeAccess) -> bool {
    let host = format!("127.0.0.1:{port}");
    let origin = format!("http://{host}");
    if req.host.as_deref() != Some(&host) || req.origin.as_deref().is_some_and(|o| o != origin) {
        return false;
    }
    let (path, query) = req.target.split_once('?').unwrap_or((&req.target, ""));
    match path {
        "/events" => {
            req.method == "GET"
                && query
                    .strip_prefix("key=")
                    .is_some_and(|k| ct_eq(k, access.obs.as_str()))
        }
        "/api/state" | "/api/quotas" | "/api/mcp" => req
            .authorization
            .as_deref()
            .and_then(|s| s.strip_prefix("Bearer "))
            .is_some_and(|tok| ct_eq(tok, access.mcp.as_str())),
        _ => req.method == "GET",
    }
}

fn write_http(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8]) {
    write_http_with_headers(stream, status, content_type, &[], body);
}

fn write_http_with_headers(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    extra_headers: &[(&str, &str)],
    body: &[u8],
) {
    let mut hdr = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nReferrer-Policy: no-referrer\r\nX-Frame-Options: DENY\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-cache\r\nConnection: close\r\n",
        body.len()
    );
    for (k, v) in extra_headers {
        hdr.push_str(k);
        hdr.push_str(": ");
        hdr.push_str(v);
        hdr.push_str("\r\n");
    }
    hdr.push_str("\r\n");
    let _ = stream.write_all(hdr.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn write_json(stream: &mut TcpStream, status: &str, val: &Value) {
    let bytes = serde_json::to_vec(val).unwrap_or_else(|_| b"{}".to_vec());
    write_http(stream, status, "application/json; charset=utf-8", &bytes);
}

fn write_empty(stream: &mut TcpStream, status: &str) {
    let hdr = format!(
        "HTTP/1.1 {status}\r\nContent-Length: 0\r\nReferrer-Policy: no-referrer\r\nX-Frame-Options: DENY\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n"
    );
    let _ = stream.write_all(hdr.as_bytes());
    let _ = stream.flush();
}

fn mime_for(path: &str) -> &'static str {
    if path.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if path.ends_with(".js") || path.ends_with(".mjs") {
        "application/javascript; charset=utf-8"
    } else if path.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if path.ends_with(".png") {
        "image/png"
    } else if path.ends_with(".webp") {
        "image/webp"
    } else if path.ends_with(".json") {
        "application/json; charset=utf-8"
    } else {
        "application/octet-stream"
    }
}

fn resolve_frontend_asset(app: Option<&AppHandle>, rel: &str) -> Option<(Vec<u8>, &'static str)> {
    let clean = rel.trim_start_matches('/');
    if clean.is_empty() || clean.contains("..") || clean.contains('\\') || clean.contains(':') {
        return None;
    }
    if let Some(app) = app {
        if let Some(asset) = app.asset_resolver().get(clean.to_string()) {
            return Some((asset.bytes.to_vec(), mime_for(clean)));
        }
    }
    if !cfg!(any(debug_assertions, test)) {
        return None;
    }
    let mut dev_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    dev_path.pop();
    dev_path.push("src");
    for seg in clean.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return None;
        }
        dev_path.push(seg);
    }
    std::fs::read(&dev_path)
        .ok()
        .map(|bytes| (bytes, mime_for(clean)))
}

fn handle_agent_mcp_http(
    app: Option<&AppHandle>,
    state: &BridgeState,
    method: &str,
    body: &[u8],
    stream: &mut TcpStream,
) {
    if method == "DELETE" {
        write_empty(stream, "204 No Content");
        return;
    }
    if method != "POST" {
        write_json(
            stream,
            "405 Method Not Allowed",
            &json!({ "error": "method_not_allowed", "message": "Use POST or DELETE on /mcp" }),
        );
        return;
    }

    let req: Value = match serde_json::from_slice(body) {
        Ok(v) => v,
        Err(e) => {
            write_json(
                stream,
                "400 Bad Request",
                &json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32700, "message": format!("Parse error: {e}") }
                }),
            );
            return;
        }
    };

    let id = req.get("id").cloned();
    let rpc_method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

    if id.is_none() || rpc_method.starts_with("notifications/") {
        write_empty(stream, "202 Accepted");
        return;
    }
    let id = id.unwrap();

    match rpc_method {
        "initialize" => {
            let requested = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .unwrap_or("2025-03-26");
            let negotiated = match requested {
                "2024-11-05" => "2024-11-05",
                _ => "2025-03-26",
            };
            let session_id = new_token();
            let resp = json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": negotiated,
                    "capabilities": { "tools": {} },
                    "serverInfo": {
                        "name": "vibepaw-pet-creator",
                        "version": env!("CARGO_PKG_VERSION"),
                    }
                }
            });
            let bytes = serde_json::to_vec(&resp).unwrap_or_default();
            write_http_with_headers(
                stream,
                "200 OK",
                "application/json; charset=utf-8",
                &[("Mcp-Session-Id", session_id.as_str())],
                &bytes,
            );
        }
        "ping" => {
            write_json(
                stream,
                "200 OK",
                &json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
            );
        }
        "tools/list" => {
            write_json(
                stream,
                "200 OK",
                &json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": { "tools": crate::mcp::agent_pet_tool_definitions() }
                }),
            );
        }
        "tools/call" => {
            let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            if name.is_empty() {
                write_json(
                    stream,
                    "200 OK",
                    &json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32602, "message": "Missing tool name" }
                    }),
                );
                return;
            }
            if !AGENT_ALLOWED_TOOLS.contains(&name) {
                write_json(
                    stream,
                    "200 OK",
                    &json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": {
                            "code": -32601,
                            "message": format!("Tool '{name}' is not available on the HTTP Agent API (restricted to pet-creator tools only)")
                        }
                    }),
                );
                return;
            }
            let resp = match state.handle_agent_pet_tool(app, name, &args) {
                Ok(val) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": [{
                            "type": "text",
                            "text": serde_json::to_string_pretty(&val).unwrap_or_else(|_| val.to_string())
                        }],
                        "isError": false
                    }
                }),
                Err(err) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": [{ "type": "text", "text": err }],
                        "isError": true
                    }
                }),
            };
            write_json(stream, "200 OK", &resp);
        }
        _ => {
            write_json(
                stream,
                "200 OK",
                &json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": { "code": -32601, "message": format!("Method not found: {rpc_method}") }
                }),
            );
        }
    }
}

fn handle_agent_rest_v1(
    app: Option<&AppHandle>,
    state: &BridgeState,
    method: &str,
    path: &str,
    body: &[u8],
    stream: &mut TcpStream,
) {
    match (method, path) {
        ("GET", "/api/v1/schema") => {
            match state.handle_agent_pet_tool(app, "get_pet_schema", &json!({})) {
                Ok(val) => write_json(stream, "200 OK", &val),
                Err(err) => write_json(
                    stream,
                    "500 Internal Server Error",
                    &json!({ "ok": false, "error": err }),
                ),
            }
        }
        ("GET", "/api/v1/pets") => {
            match state.handle_agent_pet_tool(app, "list_pets", &json!({})) {
                Ok(val) => write_json(stream, "200 OK", &val),
                Err(err) => write_json(
                    stream,
                    "500 Internal Server Error",
                    &json!({ "ok": false, "error": err }),
                ),
            }
        }
        ("POST", "/api/v1/pets/validate") => {
            if body.len() > custom_pets::MAX_BLUEPRINT_BYTES + 256 {
                write_json(
                    stream,
                    "400 Bad Request",
                    &json!({
                        "ok": true,
                        "valid": false,
                        "errors": [format!("请求体过大 ({} 字节)，蓝图上限为 {} 字节", body.len(), custom_pets::MAX_BLUEPRINT_BYTES)],
                        "warnings": [],
                        "normalized": Value::Null,
                        "byte_size": body.len(),
                    }),
                );
                return;
            }
            let Ok(req_json) = serde_json::from_slice::<Value>(body) else {
                write_json(
                    stream,
                    "400 Bad Request",
                    &json!({ "ok": false, "error": "invalid JSON body" }),
                );
                return;
            };
            match state.handle_agent_pet_tool(app, "validate_blueprint", &req_json) {
                Ok(val) => write_json(stream, "200 OK", &val),
                Err(err) => write_json(stream, "400 Bad Request", &json!({ "ok": false, "error": err })),
            }
        }
        ("POST", "/api/v1/pets/apply") => {
            let Ok(req_json) = serde_json::from_slice::<Value>(body) else {
                write_json(
                    stream,
                    "400 Bad Request",
                    &json!({ "ok": false, "error": "invalid JSON body" }),
                );
                return;
            };
            match state.handle_agent_pet_tool(app, "preview_or_apply_pet", &req_json) {
                Ok(val) => write_json(stream, "200 OK", &val),
                Err(err) => {
                    // 满 48 只严格 409 Conflict，绝不静默淘汰
                    let status = if err.contains("library_full") {
                        "409 Conflict"
                    } else {
                        "400 Bad Request"
                    };
                    write_json(stream, status, &json!({ "ok": false, "error": err }));
                }
            }
        }
        ("POST", "/api/v1/pets/patch") => {
            let Ok(req_json) = serde_json::from_slice::<Value>(body) else {
                write_json(
                    stream,
                    "400 Bad Request",
                    &json!({ "ok": false, "error": "invalid JSON body" }),
                );
                return;
            };
            match state.handle_agent_pet_tool(app, "patch_custom_pet", &req_json) {
                Ok(val) => write_json(stream, "200 OK", &val),
                Err(err) => write_json(stream, "400 Bad Request", &json!({ "ok": false, "error": err })),
            }
        }
        ("POST", "/api/v1/pets/switch") => {
            let Ok(req_json) = serde_json::from_slice::<Value>(body) else {
                write_json(
                    stream,
                    "400 Bad Request",
                    &json!({ "ok": false, "error": "invalid JSON body" }),
                );
                return;
            };
            match state.handle_agent_pet_tool(app, "switch_pet", &req_json) {
                Ok(val) => write_json(stream, "200 OK", &val),
                Err(err) => write_json(stream, "400 Bad Request", &json!({ "ok": false, "error": err })),
            }
        }
        ("GET", p) if p.starts_with("/api/v1/pets/") && p.ends_with("/export") => {
            let raw_id = p
                .trim_start_matches("/api/v1/pets/")
                .trim_end_matches("/export");
            if raw_id.is_empty() || raw_id.contains('/') || raw_id.contains("..") {
                write_json(
                    stream,
                    "400 Bad Request",
                    &json!({ "ok": false, "error": "invalid pet id" }),
                );
                return;
            }
            match state.handle_agent_pet_tool(app, "export_pet", &json!({ "id": raw_id })) {
                Ok(val) => write_json(stream, "200 OK", &val),
                Err(err) => write_json(stream, "404 Not Found", &json!({ "ok": false, "error": err })),
            }
        }
        _ => {
            write_json(
                stream,
                "404 Not Found",
                &json!({ "ok": false, "error": "endpoint_not_found" }),
            );
        }
    }
}

/// 全局并发连接计数：RAII 守卫在连接关闭时自动归还，超限直接 503。
static ACTIVE_CONNECTIONS: AtomicUsize = AtomicUsize::new(0);

struct ConnectionPermit;
impl ConnectionPermit {
    fn try_acquire() -> Option<Self> {
        // CAS 占用名额，杜绝竞态超发
        loop {
            let cur = ACTIVE_CONNECTIONS.load(Ordering::Acquire);
            if cur >= MAX_CONCURRENT_CONNECTIONS {
                return None;
            }
            if ACTIVE_CONNECTIONS
                .compare_exchange_weak(cur, cur + 1, Ordering::AcqRel, Ordering::Acquire)
                .is_ok()
            {
                return Some(ConnectionPermit);
            }
        }
    }
}
impl Drop for ConnectionPermit {
    fn drop(&mut self) {
        ACTIVE_CONNECTIONS.fetch_sub(1, Ordering::AcqRel);
    }
}

fn serve_connection(app: Option<&AppHandle>, state: &Arc<BridgeState>, stream: TcpStream) {
    serve_connection_with_budget(app, state, stream, REQUEST_TOTAL_TIMEOUT)
}

/// accept 循环唯一入口：在 `thread::spawn` **之前**抢占并发连接许可证。
/// 超额分支绝不 spawn 线程、绝对不 `read` 或排空客户端任何字节：
/// 设极短写超时写入固定短报文 503 后立刻关闭连接。
fn serve_connection_with_budget(
    app: Option<&AppHandle>,
    state: &Arc<BridgeState>,
    mut stream: TcpStream,
    read_budget: Duration,
) {
    let Some(permit) = ConnectionPermit::try_acquire() else {
        let _ = stream.set_write_timeout(Some(Duration::from_millis(100)));
        let _ = stream.write_all(
            b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        );
        let _ = stream.flush();
        // Winsock's SD_RECEIVE can reset TCP with unread bytes. Queue a FIN
        // after the response via SD_SEND, then drop the handle normally.
        #[cfg(windows)]
        let _ = stream.shutdown(std::net::Shutdown::Write);
        #[cfg(not(windows))]
        let _ = stream.shutdown(std::net::Shutdown::Both);
        return;
    };
    let app_c = app.cloned();
    let state_c = Arc::clone(state);
    std::thread::spawn(move || {
        let _permit = permit; // RAII：连接处理线程退出时归还许可证
        handle_connection_with_budget(app_c.as_ref(), &state_c, stream, read_budget);
    });
}

#[cfg(test)]
fn handle_connection(app: Option<&AppHandle>, state: &BridgeState, stream: TcpStream) {
    handle_connection_with_budget(app, state, stream, REQUEST_TOTAL_TIMEOUT)
}

fn handle_connection_with_budget(
    app: Option<&AppHandle>,
    state: &BridgeState,
    mut stream: TcpStream,
    read_budget: Duration,
) {
    let req = match read_http_request(&mut stream, Instant::now() + read_budget) {
        Ok(req) => req,
        Err(Some(status)) => {
            write_empty(&mut stream, status);
            return;
        }
        Err(None) => return,
    };
    let path = req.target.split('?').next().unwrap_or("/");

    // Opt-in 本机 Agent 捏宠接口：独立路由与独立鉴权域，绝不与 OBS / Stdio 通道混用
    if is_agent_api_path(path) {
        let cfg = match state.agent_api.lock() {
            Ok(g) => g.clone(),
            Err(_) => {
                write_json(
                    &mut stream,
                    "500 Internal Server Error",
                    &json!({ "error": "state_unavailable" }),
                );
                return;
            }
        };
        match check_agent_api_request(&req, state.port(), &cfg) {
            AgentAuthOutcome::Authorized => {}
            AgentAuthOutcome::Forbidden(code, msg) => {
                write_json(
                    &mut stream,
                    "403 Forbidden",
                    &json!({ "error": code, "message": msg }),
                );
                return;
            }
            AgentAuthOutcome::Unauthorized(code, msg) => {
                write_json(
                    &mut stream,
                    "401 Unauthorized",
                    &json!({ "error": code, "message": msg }),
                );
                return;
            }
        }

        if path == "/mcp" {
            handle_agent_mcp_http(app, state, &req.method, &req.body, &mut stream);
        } else {
            handle_agent_rest_v1(app, state, &req.method, path, &req.body, &mut stream);
        }
        return;
    }

    if !state
        .access
        .get()
        .is_some_and(|access| authorized(&req, state.port(), access))
    {
        write_http(
            &mut stream,
            "403 Forbidden",
            "application/json",
            br#"{"error":"forbidden"}"#,
        );
        return;
    }
    let Request {
        method,
        target,
        body,
        ..
    } = req;
    let path = target.split('?').next().unwrap_or("/");
    if method == "GET" && path == "/events" {
        let Some((snapshot, rx)) = state.subscribe() else {
            return;
        };
        let hdr = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nCache-Control: no-cache\r\nConnection: keep-alive\r\n\r\n";
        if stream.write_all(hdr.as_bytes()).is_err() {
            return;
        }
        let init = json!({ "type": "snapshot", "payload": snapshot });
        if let Ok(init_s) = serde_json::to_string(&init) {
            let pkt = format!("data: {init_s}\n\n");
            if stream.write_all(pkt.as_bytes()).is_err() || stream.flush().is_err() {
                return;
            }
        }
        loop {
            match rx.recv_timeout(Duration::from_secs(15)) {
                Ok(msg) => {
                    let pkt = format!("data: {msg}\n\n");
                    if stream.write_all(pkt.as_bytes()).is_err() || stream.flush().is_err() {
                        break;
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    if stream.write_all(b": keepalive\n\n").is_err() || stream.flush().is_err() {
                        break;
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        return;
    }

    if method == "GET" && path == "/api/state" {
        let bytes = serde_json::to_vec(&state.snapshot_json()).unwrap_or_else(|_| b"{}".to_vec());
        write_http(
            &mut stream,
            "200 OK",
            "application/json; charset=utf-8",
            &bytes,
        );
        return;
    }

    if method == "GET" && path == "/api/quotas" {
        let (status, summary) = match crate::ai_quota::get_local_quota_summary_json() {
            Ok(summary) => ("200 OK", summary),
            Err(_) => (
                "500 Internal Server Error",
                json!({ "ok": false, "error": "quota store unavailable" }),
            ),
        };
        let bytes = serde_json::to_vec(&summary).unwrap_or_default();
        write_http(
            &mut stream,
            status,
            "application/json; charset=utf-8",
            &bytes,
        );
        return;
    }

    if method == "POST" && path == "/api/mcp" {
        let Ok(req_json) = serde_json::from_slice::<Value>(&body) else {
            write_http(
                &mut stream,
                "400 Bad Request",
                "application/json; charset=utf-8",
                br#"{"ok":false,"error":"invalid JSON body"}"#,
            );
            return;
        };
        let tool = req_json.get("tool").and_then(|v| v.as_str()).unwrap_or("");
        let args = req_json.get("args").cloned().unwrap_or_else(|| json!({}));
        match state.handle_mcp_tool(app, tool, &args) {
            Ok(res) => {
                let bytes = serde_json::to_vec(&res).unwrap_or_else(|_| b"{}".to_vec());
                write_http(
                    &mut stream,
                    "200 OK",
                    "application/json; charset=utf-8",
                    &bytes,
                );
            }
            Err(err) => {
                let bytes = serde_json::to_vec(&json!({ "ok": false, "error": err }))
                    .unwrap_or_else(|_| b"{}".to_vec());
                write_http(
                    &mut stream,
                    "400 Bad Request",
                    "application/json; charset=utf-8",
                    &bytes,
                );
            }
        }
        return;
    }

    if method == "GET" {
        let rel = if path == "/" || path == "/obs" || path == "/obs/" {
            "index.html"
        } else {
            path.trim_start_matches('/')
        };
        if let Some((bytes, mime)) = resolve_frontend_asset(app, rel) {
            write_http(&mut stream, "200 OK", mime, &bytes);
            return;
        }
    }

    write_http(
        &mut stream,
        "404 Not Found",
        "text/plain; charset=utf-8",
        b"Not Found",
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::InputEvent;
    use std::io::ErrorKind;
    use std::sync::MutexGuard;

    /// 走真实 `serve_connection` 路径的测试持有全局并发许可；与「占满全部
    /// `MAX_CONCURRENT_CONNECTIONS` 许可」的上限测试互斥串行，消除并行用例
    /// 瞬时占用导致的许可耗尽抖动。
    static SERVE_PERMIT_TEST_LOCK: Mutex<()> = Mutex::new(());
    const SOCKET_TEST_TIMEOUT: Duration = Duration::from_secs(3);

    fn lock_serve_permit_tests() -> MutexGuard<'static, ()> {
        let guard = SERVE_PERMIT_TEST_LOCK
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        // A panicking test has closed its sockets, but its worker may still be unwinding.
        wait_for_no_active_connections();
        guard
    }

    fn wait_for_no_active_connections() {
        let deadline = Instant::now() + SOCKET_TEST_TIMEOUT;
        loop {
            let active = ACTIVE_CONNECTIONS.load(Ordering::Acquire);
            if active == 0 {
                return;
            }
            assert!(
                Instant::now() < deadline,
                "{active} connection permits leaked"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    fn exhaust_connection_permits() -> Vec<ConnectionPermit> {
        let permits = (0..MAX_CONCURRENT_CONNECTIONS)
            .map(|_| ConnectionPermit::try_acquire().unwrap())
            .collect();
        assert!(ConnectionPermit::try_acquire().is_none());
        permits
    }

    fn test_state_in(dir: &Path) -> (Arc<BridgeState>, u16, String, String, String) {
        let store = Arc::new(CustomPetsStore::open_at(dir.join("custom-pets.json")));
        let state = Arc::new(BridgeState::with_custom_pets(store));
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        state.port.store(port, Ordering::Relaxed);
        let bridge_d = dir.join("bridge");
        let (access, agent_cfg) = initialize_access(&bridge_d, port).unwrap();
        let obs_tok = access.obs.clone();
        let mcp_tok = access.mcp.clone();
        let agent_tok = agent_cfg.agent_token.clone();
        *state.agent_api.lock().unwrap() = agent_cfg;
        assert!(state.access.set(access).is_ok());
        (state, port, obs_tok, mcp_tok, agent_tok)
    }

    #[test]
    fn stale_monitor_generation_cannot_update_snapshot_or_sse() {
        let dir = tempfile::tempdir().unwrap();
        let (state, ..) = test_state_in(dir.path());
        let (_, events) = state.subscribe().unwrap();
        let mut status = crate::ai_monitor::AiToolStatus {
            id: "orca".into(),
            name: "Orca".into(),
            state: "idle".into(),
            detail: String::new(),
            installed: true,
            updated_at: 0,
            throughput: None,
        };
        state.update_ai_statuses(2, std::slice::from_ref(&status));
        assert!(events.try_recv().unwrap().contains("idle"));
        status.state = "attention".into();
        state.update_ai_statuses(1, &[status]);
        assert_eq!(state.snapshot_json()["aiStatuses"][0]["state"], "idle");
        assert!(events.try_recv().is_err());
    }

    #[test]
    fn monitor_throughput_uses_the_same_snake_case_for_events_and_bridge() {
        use crate::token_stats::{LiveTokenRate, RateState};

        let dir = tempfile::tempdir().unwrap();
        let (state, ..) = test_state_in(dir.path());
        let (_, events) = state.subscribe().unwrap();
        let status = crate::ai_monitor::AiToolStatus {
            id: "claude".into(),
            state: "working".into(),
            throughput: Some(LiveTokenRate {
                supported: true,
                output_tps: 24.0,
                samples: 2,
                window_secs: 4.0,
                rate_state: RateState::Streaming,
                phase_started_at: Some(10_000),
                last_turn_tps: Some(20.0),
                last_turn_tokens: Some(60),
                last_turn_elapsed_secs: Some(3.0),
                measured_at: Some(14_000),
                ..Default::default()
            }),
            ..Default::default()
        };
        let expected = json!({
            "supported":true, "output_tps":24.0, "recent_output":0, "recent_turns":0, "last_turn_ms":0,
            "samples":2, "window_secs":4.0, "rate_state":"streaming", "phase_started_at":10000,
            "last_turn_tps":20.0, "last_turn_tokens":60, "last_turn_elapsed_secs":3.0, "measured_at":14000,
        });
        assert_eq!(serde_json::to_value(&status).unwrap()["throughput"], expected);
        state.update_ai_statuses(1, &[status]);
        assert_eq!(state.snapshot_json()["aiStatuses"][0]["throughput"], expected);
        let sse: Value = serde_json::from_str(&events.try_recv().unwrap()).unwrap();
        assert_eq!(sse["type"], "ai");
        assert_eq!(sse["payload"][0]["throughput"], expected);
        let legacy: LiveTokenRate = serde_json::from_value(json!({"supported":true,"output_tps":24.0})).unwrap();
        assert_eq!((legacy.supported, legacy.output_tps, legacy.measured_at), (true, 24.0, None));
    }

    #[test]
    fn http_state_and_sse_never_publish_monitor_conversation_bodies() {
        use crate::ai_monitor::tests::{conversation_privacy_snapshots, PRIVATE_PROMPT, PRIVATE_REPLY};

        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().canonicalize().unwrap();
        let [working, done] = conversation_privacy_snapshots(&home);
        let (state, _, obs, mcp, _) = test_state_in(&home);
        state.update_ai_statuses(1, &working);
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        state.port.store(addr.port(), Ordering::Relaxed);
        let server_state = state.clone();
        let server = std::thread::spawn(move || {
            for stream in listener.incoming().take(3) {
                handle_connection(None, &server_state, stream.unwrap());
            }
        });
        let private_free_json = |raw: &str| {
            assert!(!raw.contains(PRIVATE_PROMPT) && !raw.contains(PRIVATE_REPLY));
            serde_json::from_str::<Value>(raw).unwrap()
        };
        let get_state = || {
            let response = send_raw_http(addr, &format!(
                "GET /api/state HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {mcp}\r\n\r\n"
            ));
            assert!(response.starts_with("HTTP/1.1 200 "));
            private_free_json(response.split_once("\r\n\r\n").unwrap().1)
        };
        assert_eq!(get_state()["aiStatuses"], json!(working));

        let mut stream = connect_client(addr);
        write!(stream, "GET /events?key={obs} HTTP/1.1\r\nHost: {addr}\r\nOrigin: http://{addr}\r\n\r\n").unwrap();
        let mut reader = BufReader::new(stream);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert!(line.starts_with("HTTP/1.1 200 "));
        let mut next_event = || loop {
            line.clear();
            assert_ne!(reader.read_line(&mut line).unwrap(), 0);
            if let Some(data) = line.strip_prefix("data: ") {
                break private_free_json(data);
            }
        };
        let initial = next_event();
        assert_eq!(initial["type"], "snapshot");
        assert_eq!(initial["payload"]["aiStatuses"], json!(working));

        state.update_ai_statuses(2, &done);
        let event = next_event();
        assert_eq!(event["type"], "ai");
        assert_eq!(event["payload"], json!(done));
        state.sse_clients.lock().unwrap().clear();
        assert_eq!(get_state()["aiStatuses"], json!(done));
        server.join().unwrap();
    }

    fn connect_client(addr: std::net::SocketAddr) -> TcpStream {
        let stream = TcpStream::connect(addr).unwrap();
        stream.set_read_timeout(Some(SOCKET_TEST_TIMEOUT)).unwrap();
        stream.set_write_timeout(Some(SOCKET_TEST_TIMEOUT)).unwrap();
        stream
    }

    fn connect_and_accept(listener: &TcpListener) -> (TcpStream, TcpStream) {
        let client = connect_client(listener.local_addr().unwrap());
        let (server, _) = listener.accept().unwrap();
        (client, server)
    }

    fn exchange_raw_http(stream: &mut TcpStream, raw: &str) -> String {
        stream.write_all(raw.as_bytes()).unwrap();
        let mut resp = String::new();
        stream.read_to_string(&mut resp).unwrap();
        resp
    }

    fn send_raw_http(addr: std::net::SocketAddr, raw: &str) -> String {
        exchange_raw_http(&mut connect_client(addr), raw)
    }

    fn assert_empty_http_response(client: &mut TcpStream, status: &str) {
        let mut head = Vec::new();
        let mut chunk = [0; 128];
        // A reset after an early rejection does not invalidate a complete header.
        // A reset (or EOF) before the header terminator is always a failure.
        loop {
            match client.read(&mut chunk) {
                Ok(n) if n > 0 => head.extend_from_slice(&chunk[..n]),
                Ok(_) => panic!(
                    "EOF before complete HTTP/1.1 {status}: {:?}",
                    String::from_utf8_lossy(&head)
                ),
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(e) => panic!(
                    "{e} before complete HTTP/1.1 {status}: {:?}",
                    String::from_utf8_lossy(&head)
                ),
            }
            if let Some(end) = head.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                let mut lines = std::str::from_utf8(&head[..end]).unwrap().split("\r\n");
                assert_eq!(lines.next(), Some(format!("HTTP/1.1 {status}").as_str()));
                assert!(lines.any(|line| line == "Content-Length: 0"));
                assert_eq!(head.len(), end + 4, "unexpected response body");
                return;
            }
            assert!(head.len() < 4096, "HTTP response header too long");
        }
    }

    // Use after a complete response or when a server deadline must close the connection.
    fn assert_peer_closed(client: &mut TcpStream) {
        match client.read(&mut [0; 1]) {
            Ok(0) => {}
            Err(e)
                if matches!(
                    e.kind(),
                    ErrorKind::ConnectionReset
                        | ErrorKind::ConnectionAborted
                        | ErrorKind::BrokenPipe
                        | ErrorKind::UnexpectedEof
                ) => {}
            result => panic!("expected peer to close without sending more data, got {result:?}"),
        }
    }

    fn assert_overflow_response(
        state: &Arc<BridgeState>,
        client: TcpStream,
        server: TcpStream,
    ) -> TcpStream {
        std::thread::scope(move |scope| {
            let mut client = client; // Close before joining the server thread on panic.
            let (done_tx, done_rx) = sync_channel(1);
            scope.spawn(move || {
                serve_connection(None, state, server);
                let _ = done_tx.send(());
            });
            assert_empty_http_response(&mut client, "503 Service Unavailable");
            assert_peer_closed(&mut client);
            done_rx
                .recv_timeout(SOCKET_TEST_TIMEOUT)
                .expect("overflow handler must return with the client still open");
            client
        })
    }

    fn assert_queued_upload(server: &TcpStream, expected: &[u8]) {
        let mut queued = vec![0; expected.len()];
        let deadline = Instant::now() + SOCKET_TEST_TIMEOUT;
        loop {
            let n = server.peek(&mut queued).expect("peek at unread upload");
            if n == expected.len() {
                assert!(queued == expected, "unexpected bytes in unread upload");
                return;
            }
            assert!(
                n > 0 && Instant::now() < deadline,
                "expected {} unread bytes, found {n}",
                expected.len()
            );
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    #[test]
    fn mcp_tools_update_snapshot_and_validate() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(CustomPetsStore::open_at(dir.path().join("custom-pets.json")));
        let st = BridgeState::with_custom_pets(store);

        let say = st
            .handle_mcp_tool(
                None,
                "pet_say",
                &json!({ "text": "测试全绿啦！", "tone": "success", "sender": "Claude" }),
            )
            .unwrap();
        assert_eq!(say["ok"], true);
        assert_eq!(st.snapshot_json()["lastBubble"]["text"], "测试全绿啦！");

        let react = st
            .handle_mcp_tool(None, "pet_react", &json!({ "action": "celebrate" }))
            .unwrap();
        assert_eq!(react["reaction"], "celebrate");
        assert!(st
            .handle_mcp_tool(None, "pet_react", &json!({ "action": "unknown" }))
            .is_err());

        st.handle_mcp_tool(
            None,
            "set_ai_progress",
            &json!({ "id": "devin", "name": "Devin", "state": "waiting", "detail": "Run tests?" }),
        )
        .unwrap();
        let snap1 = st.snapshot_json();
        let arr1 = snap1["aiStatuses"].as_array().unwrap();
        assert_eq!(arr1.len(), 1);
        assert_eq!(arr1[0]["state"], "attention");
        assert!(arr1[0]["detail"].as_str().unwrap().contains("待确认"));

        st.handle_mcp_tool(
            None,
            "set_ai_progress",
            &json!({ "id": "devin", "state": "idle" }),
        )
        .unwrap();
        assert_eq!(
            st.snapshot_json()["aiStatuses"].as_array().unwrap().len(),
            0
        );

        st.handle_mcp_tool(None, "switch_skin", &json!({ "skin": "naiwa" }))
            .unwrap();
        assert_eq!(st.snapshot_json()["skin"], "naiwa");
        // 旧版帽兜娃娃 ID 平滑迁移为圣诞奶蛙
        st.handle_mcp_tool(None, "switch_skin", &json!({ "skin": "doll" }))
            .unwrap();
        assert_eq!(st.snapshot_json()["skin"], "naiwa");
        assert!(st
            .handle_mcp_tool(None, "switch_skin", &json!({ "skin": "bad" }))
            .is_err());

        st.handle_mcp_tool(
            None,
            "set_privacy_shield",
            &json!({ "enabled": true, "mode": "shield" }),
        )
        .unwrap();
        assert!(st.is_shield_active());
        assert_eq!(st.snapshot_json()["shield"], true);
    }

    #[test]
    fn private_input_has_no_key_identity_and_shields_are_independent() {
        let dir = tempfile::tempdir().unwrap();
        let state = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        let (tx, rx) = sync_channel(16);
        state.sse_clients.lock().unwrap().push(tx);
        state.set_privacy(None, true);
        rx.recv().unwrap();
        for kind in ["keydown", "keyup"] {
            state.publish_input(&InputEvent::key(kind, "space"), Some((32, Instant::now())), |_| {});
            let event: Value = serde_json::from_str(&rx.recv().unwrap()).unwrap();
            assert_eq!(event["payload"], json!({ "kind": kind, "label": "" }));
        }
        let manual = |enabled| {
            state
                .handle_mcp_tool(None, "set_privacy_shield", &json!({"enabled": enabled}))
                .unwrap()
        };
        manual(true);
        state.set_system_shield(None, true);
        state.set_system_shield(None, false);
        assert!(state.is_shield_active());
        state.set_system_shield(None, true);
        manual(false);
        assert!(state.is_shield_active());
        state.set_system_shield(None, false);
        assert!(!state.is_shield_active());
    }

    #[test]
    fn privacy_release_only_names_keys_pressed_publicly() {
        let dir = tempfile::tempdir().unwrap();
        let state = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        let (_, rx) = state.subscribe().unwrap();
        let edge = |kind, code, captured, expected| {
            let event = InputEvent::key(kind, "shift");
            state.publish_input(&event, Some((code, captured)), |_| {});
            let msg: Value = serde_json::from_str(&rx.try_recv().unwrap()).unwrap();
            assert_eq!(msg["payload"], json!({"kind": kind, "label": expected}));
        };
        state.set_privacy(None, true);
        rx.try_recv().unwrap();
        edge("keydown", 160, Instant::now(), "");
        let queued = Instant::now() - Duration::from_millis(1);
        state.set_privacy(None, false);
        rx.try_recv().unwrap();
        edge("keydown", 161, queued, "");
        edge("keyup", 161, Instant::now(), "");
        edge("keydown", 161, Instant::now(), "shift");
        edge("keyup", 160, Instant::now(), "");
        edge("keyup", 161, Instant::now(), "shift");
        edge("keydown", 160, Instant::now(), "shift");
        edge("keyup", 160, Instant::now(), "shift");
    }

    #[test]
    fn bridge_credentials_are_scoped_and_obs_survives_restart() {
        let dir = tempfile::tempdir().unwrap();
        let (access, agent_cfg) = initialize_access(dir.path(), DEFAULT_PORT).unwrap();
        let (next, next_agent) = initialize_access(dir.path(), DEFAULT_PORT).unwrap();
        assert_eq!(access.obs, next.obs);
        assert_ne!(access.mcp, next.mcp);
        assert!(!agent_cfg.enabled);
        assert_eq!(agent_cfg.agent_token, next_agent.agent_token);
        assert!(valid_agent_token(&agent_cfg.agent_token));
        // 默认关闭时不落盘 api.curl，且 mcp.json 不含 agent_token
        assert!(!dir.path().join("api.curl").exists());
        let mcp_raw = std::fs::read_to_string(dir.path().join("mcp.json")).unwrap();
        assert!(!mcp_raw.contains("agent_token"));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            for name in ["obs.key", "mcp.json", "mcp.curl", "agent-api.json"] {
                assert_eq!(
                    std::fs::metadata(dir.path().join(name))
                        .unwrap()
                        .permissions()
                        .mode()
                        & 0o077,
                    0
                );
            }
        }
        let mut req = Request {
            method: "GET".into(),
            target: "/events".into(),
            host: Some(format!("127.0.0.1:{DEFAULT_PORT}")),
            ..Default::default()
        };
        assert!(!authorized(&req, DEFAULT_PORT, &access));
        req.target = format!("/events?key={}", access.obs);
        assert!(authorized(&req, DEFAULT_PORT, &access));
        req.origin = Some("https://outside.example".into());
        assert!(!authorized(&req, DEFAULT_PORT, &access));
        req.origin = None;
        req.target = "/api/state".into();
        req.authorization = Some(format!("Bearer {}", access.obs));
        assert!(!authorized(&req, DEFAULT_PORT, &access));
        req.authorization = Some(format!("Bearer {}", access.mcp));
        assert!(authorized(&req, DEFAULT_PORT, &access));
        assert!(!authorized(&req, DEFAULT_PORT, &next));
        req.host = Some("other.example".into());
        assert!(!authorized(&req, DEFAULT_PORT, &access));
    }

    #[test]
    fn http_router_accepts_authenticated_mcp_and_rejects_missing_credentials() {
        let dir = tempfile::tempdir().unwrap();
        let state = Arc::new(BridgeState::with_custom_pets(Arc::new(
            CustomPetsStore::open_at(dir.path().join("custom-pets.json")),
        )));
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        state.port.store(addr.port(), Ordering::Relaxed);
        let (access, cfg) = initialize_access(dir.path(), addr.port()).unwrap();
        let token = access.mcp.clone();
        *state.agent_api.lock().unwrap() = cfg;
        assert!(state.access.set(access).is_ok());
        let server = std::thread::spawn(move || {
            for stream in listener.incoming().take(3) {
                handle_connection(None, &state, stream.unwrap());
            }
        });
        for authenticated in [false, true] {
            let mut stream = TcpStream::connect(addr).unwrap();
            let auth = if authenticated {
                format!("Authorization: Bearer {token}\r\n")
            } else {
                String::new()
            };
            let body = r#"{"tool":"get_pet_state"}"#;
            write!(
                stream,
                "POST /api/mcp HTTP/1.1\r\nHost: {addr}\r\n{auth}Content-Length: {}\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
            let mut response = String::new();
            stream.read_to_string(&mut response).unwrap();
            assert!(!response.contains("Access-Control-Allow-Origin"));
            assert!(!response.contains(&token));
            if authenticated {
                assert!(response.starts_with("HTTP/1.1 200 "));
                assert!(!response.contains("#key="));
            } else {
                assert!(response.starts_with("HTTP/1.1 403 "));
            }
        }
        let config = dir.path().join("mcp.json");
        let state = crate::mcp::call_bridge_at(&[config], "get_pet_state", &json!({})).unwrap();
        assert_eq!(state["skin"], "capybara");
        server.join().unwrap();
    }

    #[test]
    fn agent_api_default_disabled_returns_403_and_enforces_host_origin_auth_and_rotation() {
        let dir = tempfile::tempdir().unwrap();
        let (state, _, obs_tok, mcp_tok, old_agent_tok) = test_state_in(dir.path());
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        state.port.store(addr.port(), Ordering::Relaxed);
        let shared = state.clone();

        // 计划发送 16 个 HTTP 请求覆盖全部安全矩阵
        let server = std::thread::spawn(move || {
            for stream in listener.incoming().take(16) {
                handle_connection(None, &shared, stream.unwrap());
            }
        });

        // 1. 默认关闭时：POST /mcp、DELETE /mcp、GET /api/v1/schema 全部返回 403
        for req_line in [
            format!("POST /mcp HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {old_agent_tok}\r\nContent-Length: 2\r\n\r\n{{}}"),
            format!("DELETE /mcp HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {old_agent_tok}\r\n\r\n"),
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {old_agent_tok}\r\n\r\n"),
        ] {
            let r = send_raw_http(addr, &req_line);
            assert!(r.starts_with("HTTP/1.1 403 "), "expected 403, got: {r}");
            assert!(r.contains("agent_api_disabled"));
            assert!(!r.contains("Access-Control-Allow-Origin"));
        }

        // 2. 开启本机 Agent 接口 -> 生成 0600 api.curl；mcp.json 永不含 Agent 凭据，
        //    无密钥发现文件 agent-discovery.json 独立提供端口与端点信息
        let status = state.set_agent_api_enabled(true).unwrap();
        assert!(status.enabled && status.has_token);
        let api_curl_path = dir.path().join("bridge").join("api.curl");
        assert!(api_curl_path.is_file());
        let api_curl_content = std::fs::read_to_string(&api_curl_path).unwrap();
        assert!(api_curl_content.contains("noproxy = \"*\""));
        assert!(api_curl_content.contains(&format!("Authorization: Bearer {old_agent_tok}")));
        assert!(!api_curl_content.contains("url = "));

        // Medium-P1：mcp.json 仅 port+token（旧桥凭据），绝不写入 agent_token / agentApiEnabled
        let mcp_json_raw = std::fs::read_to_string(dir.path().join("bridge").join("mcp.json")).unwrap();
        assert!(!mcp_json_raw.contains("agent_token") && !mcp_json_raw.contains("agentApiEnabled"));

        // agent-discovery.json 无密钥：有 port/baseUrl/mcpEndpoint/restBase/apiCurlPath/tools，零 token
        let discovery_raw =
            std::fs::read_to_string(dir.path().join("bridge").join("agent-discovery.json")).unwrap();
        let discovery: Value = serde_json::from_str(&discovery_raw).unwrap();
        assert_eq!(discovery["enabled"], true);
        assert_eq!(discovery["port"], addr.port());
        assert_eq!(discovery["toolsCount"], 7);
        assert_eq!(discovery["tools"].as_array().unwrap().len(), 7);
        assert!(discovery["restBase"].as_str().unwrap().ends_with("/api/v1"));
        assert!(discovery["mcpEndpoint"].as_str().unwrap().ends_with("/mcp"));
        assert!(!discovery_raw.contains(&old_agent_tok));
        assert!(!discovery_raw.contains("Bearer"));
        assert!(discovery.get("agentToken").is_none() && discovery.get("token").is_none());

        // 3. 错误 Host / 错误端口 / 跨源 Origin / Origin: null / X-Forwarded-Host 全部返回 403 且无 ACAO
        let bad_host_reqs = [
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: evil.example:{}\r\nAuthorization: Bearer {old_agent_tok}\r\n\r\n", addr.port()),
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: 127.0.0.1:9999\r\nAuthorization: Bearer {old_agent_tok}\r\n\r\n"),
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nOrigin: https://evil.example\r\nAuthorization: Bearer {old_agent_tok}\r\n\r\n"),
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nOrigin: null\r\nAuthorization: Bearer {old_agent_tok}\r\n\r\n"),
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nX-Forwarded-Host: evil.example\r\nAuthorization: Bearer {old_agent_tok}\r\n\r\n"),
        ];
        for req in bad_host_reqs {
            let r = send_raw_http(addr, &req);
            assert!(r.starts_with("HTTP/1.1 403 "), "expected 403, got: {r}");
            assert!(!r.contains("Access-Control-Allow-Origin"));
        }

        // 4. 缺失 Bearer、错误 Bearer、OBS token、Stdio mcp token、伪造 64-hex 跨界访问一律 401
        let forged_tok = "f".repeat(64);
        let bad_auth_reqs = [
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\n\r\n"),
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {}\r\n\r\n", "a".repeat(64)),
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {obs_tok}\r\n\r\n"),
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {mcp_tok}\r\n\r\n"),
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {forged_tok}\r\n\r\n"),
        ];
        for req in bad_auth_reqs {
            let r = send_raw_http(addr, &req);
            assert!(r.starts_with("HTTP/1.1 401 "), "expected 401, got: {r}");
            assert!(!r.contains("Access-Control-Allow-Origin"));
        }

        // 5. 正确 Bearer (localhost:{port}) 通过
        let ok_r = send_raw_http(
            addr,
            &format!("GET /api/v1/schema HTTP/1.1\r\nHost: localhost:{}\r\nAuthorization: Bearer {old_agent_tok}\r\n\r\n", addr.port()),
        );
        assert!(ok_r.starts_with("HTTP/1.1 200 "));
        assert!(ok_r.contains("archetypes"));

        // 6. 轮换密钥后旧密钥立失 (401)，新密钥立即生效 (200)
        state.rotate_agent_api_token().unwrap();
        let new_tok = state.agent_api.lock().unwrap().agent_token.clone();
        assert_ne!(old_agent_tok, new_tok);

        let old_after_rot = send_raw_http(
            addr,
            &format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {old_agent_tok}\r\n\r\n"),
        );
        assert!(old_after_rot.starts_with("HTTP/1.1 401 "));

        let new_after_rot = send_raw_http(
            addr,
            &format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {new_tok}\r\n\r\n"),
        );
        assert!(new_after_rot.starts_with("HTTP/1.1 200 "));

        // 关闭开关时原子清理 api.curl 且发现文件标记 enabled:false（仍无密钥）
        state.set_agent_api_enabled(false).unwrap();
        assert!(!api_curl_path.exists());
        let mcp_json_after = std::fs::read_to_string(dir.path().join("bridge").join("mcp.json")).unwrap();
        assert!(!mcp_json_after.contains("agent_token"));
        let disc_after: Value = serde_json::from_str(
            &std::fs::read_to_string(dir.path().join("bridge").join("agent-discovery.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(disc_after["enabled"], false);
        assert_eq!(disc_after["port"], addr.port());

        server.join().unwrap();
    }

    #[test]
    fn http_mcp_blocks_sensitive_tools_and_runs_all_7_pet_tools_with_undo() {
        let dir = tempfile::tempdir().unwrap();
        let (state, _, _, _, agent_tok) = test_state_in(dir.path());
        state.set_agent_api_enabled(true).unwrap();

        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        state.port.store(addr.port(), Ordering::Relaxed);
        let shared = state.clone();

        let server = std::thread::spawn(move || {
            for stream in listener.incoming().take(15) {
                handle_connection(None, &shared, stream.unwrap());
            }
        });

        let post_mcp = |payload: Value| -> (String, Value) {
            let body = serde_json::to_string(&payload).unwrap();
            let raw = format!(
                "POST /mcp HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {agent_tok}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            );
            let resp = send_raw_http(addr, &raw);
            let (head, b) = resp.split_once("\r\n\r\n").unwrap();
            let parsed = if b.trim().is_empty() {
                Value::Null
            } else {
                serde_json::from_str(b.trim()).unwrap()
            };
            (head.to_string(), parsed)
        };

        // 1. initialize (2025-03-26)
        let (h, init) = post_mcp(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}));
        assert!(h.starts_with("HTTP/1.1 200 "));
        assert!(h.contains("Mcp-Session-Id:"));
        assert_eq!(init["result"]["protocolVersion"], "2025-03-26");

        // 2. notifications/initialized -> 202
        let (h2, _) = post_mcp(json!({"jsonrpc":"2.0","method":"notifications/initialized"}));
        assert!(h2.starts_with("HTTP/1.1 202 "));

        // 3. tools/list -> ONLY 7 pet tools, zero sensitive tools
        let (_, list) = post_mcp(json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}));
        let tools = list["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 7);
        let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
        for expected in AGENT_ALLOWED_TOOLS {
            assert!(names.contains(expected), "missing {expected}");
        }
        for forbidden in ["set_privacy_shield", "get_ai_quotas", "tccutil", "autostart", "quit", "relaunch"] {
            assert!(!names.contains(&forbidden), "must not expose {forbidden}");
        }

        // 4. 强行调用 set_privacy_shield & get_ai_quotas -> JSON-RPC error 拒绝
        let (_, denied1) = post_mcp(json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"set_privacy_shield","arguments":{"enabled":true}}}));
        assert!(denied1["error"]["code"].is_number());
        let (_, denied2) = post_mcp(json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_ai_quotas","arguments":{}}}));
        assert!(denied2["error"]["code"].is_number());

        // 5-11. 7 工具完整链路 (get_pet_schema -> validate -> preview -> apply -> patch -> list -> switch -> export)
        let (_, r_schema) = post_mcp(json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"get_pet_schema","arguments":{}}}));
        assert_eq!(r_schema["result"]["isError"], false);

        let bp = json!({
            "id": "latte-cat",
            "name": "拿铁猫",
            "author": "Agent",
            "body": { "archetype": "cat", "headScale": 1.05, "bodyScale": 1.0, "chubbiness": 1.04 },
            "colors": { "primary": "#d89242", "secondary": "#fff8eb", "accent": "#f6c445", "outline": "#4a2c16", "eye": "#2a170c", "cheek": "#f5987e" },
            "parts": { "ears": "cat", "eyes": "sparkle", "mouth": "cat", "tail": "cat", "accessory": "beret", "outfit": "scarf" }
        });
        let (_, r_val) = post_mcp(json!({"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"validate_blueprint","arguments":{"blueprint":bp}}}));
        assert_eq!(r_val["result"]["isError"], false);
        assert!(r_val["result"]["content"][0]["text"].as_str().unwrap().contains("\"valid\": true"));

        let (_, r_prev) = post_mcp(json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"preview_or_apply_pet","arguments":{"blueprint":bp,"mode":"preview","preview_seconds":10}}}));
        assert_eq!(r_prev["result"]["isError"], false);
        assert_eq!(state.custom_pets().snapshot().pets.len(), 0); // preview 不落盘

        // High-P1：缺省 mode 必须按 preview 处理，绝不落盘
        let (_, r_default) = post_mcp(json!({"jsonrpc":"2.0","id":70,"method":"tools/call","params":{"name":"preview_or_apply_pet","arguments":{"blueprint":bp}}}));
        assert_eq!(r_default["result"]["isError"], false);
        assert!(r_default["result"]["content"][0]["text"].as_str().unwrap().contains("\"mode\": \"preview\""));
        assert_eq!(state.custom_pets().snapshot().pets.len(), 0);

        let (_, r_apply) = post_mcp(json!({"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"preview_or_apply_pet","arguments":{"blueprint":bp,"mode":"apply"}}}));
        assert_eq!(r_apply["result"]["isError"], false);
        assert!(r_apply["result"]["content"][0]["text"].as_str().unwrap().contains("\"status\": \"applied\""));
        assert_eq!(state.custom_pets().snapshot().pets.len(), 1);

        // High-P1：patch 一律先 pending_confirmation，未获 main 确认绝不写盘
        let (_, r_patch) = post_mcp(json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"patch_custom_pet","arguments":{"id":"latte-cat","patch":{"name":"焦糖拿铁猫","parts":{"accessory":"crown"}}}}}));
        assert_eq!(r_patch["result"]["isError"], false);
        let patch_text = r_patch["result"]["content"][0]["text"].as_str().unwrap().to_string();
        assert!(patch_text.contains("\"status\": \"pending_confirmation\""));
        assert_eq!(state.custom_pets().find_pet("latte-cat").unwrap()["name"], "拿铁猫");
        let pending_id = serde_json::from_str::<Value>(&patch_text).unwrap()["pending_id"]
            .as_str()
            .unwrap()
            .to_string();
        let confirmed = state.confirm_pending_pet_change(None, &pending_id).unwrap();
        assert!(confirmed.can_undo);
        assert_eq!(state.custom_pets().find_pet("latte-cat").unwrap()["name"], "焦糖拿铁猫");

        let (_, r_list) = post_mcp(json!({"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"list_pets","arguments":{}}}));
        assert!(r_list["result"]["content"][0]["text"].as_str().unwrap().contains("焦糖拿铁猫"));

        let (_, r_switch) = post_mcp(json!({"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"switch_pet","arguments":{"id":"capybara"}}}));
        assert_eq!(r_switch["result"]["isError"], false);
        assert_eq!(state.snapshot_json()["skin"], "capybara");

        // REST export
        let exp_raw = send_raw_http(
            addr,
            &format!("GET /api/v1/pets/latte-cat/export HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {agent_tok}\r\n\r\n"),
        );
        assert!(exp_raw.starts_with("HTTP/1.1 200 "));
        assert!(exp_raw.contains("https://vibepaw.app/workshop#pet=vp1."));

        // DELETE /mcp -> 204
        let del_raw = send_raw_http(
            addr,
            &format!("DELETE /mcp HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {agent_tok}\r\n\r\n"),
        );
        assert!(del_raw.starts_with("HTTP/1.1 204 "));

        // 撤销快照恢复「拿铁猫」
        let undone = state.custom_pets().undo_last_change().unwrap();
        assert!(undone.restored);
        assert_eq!(undone.restored_pet.unwrap()["name"], "拿铁猫");

        server.join().unwrap();
    }

    #[test]
    fn obs_url_opens_a_live_stream_with_redacted_key_events() {
        let dir = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        let state = Arc::new(BridgeState::with_custom_pets(Arc::new(
            CustomPetsStore::open_at(dir.path().join("custom-pets.json")),
        )));
        state.port.store(addr.port(), Ordering::Relaxed);
        let (access, cfg) = initialize_access(dir.path(), addr.port()).unwrap();
        *state.agent_api.lock().unwrap() = cfg;
        assert!(state.access.set(access).is_ok());
        state.set_privacy(None, true);
        let url = state.obs_url().unwrap();
        let (_, key) = url.split_once("#key=").unwrap();
        let shared = state.clone();
        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            handle_connection(None, &shared, stream);
        });
        let mut client = TcpStream::connect(addr).unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        write!(
            client,
            "GET /events?key={key} HTTP/1.1\r\nHost: {addr}\r\nOrigin: http://{addr}\r\n\r\n"
        )
        .unwrap();
        let mut reader = BufReader::new(client);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert!(line.starts_with("HTTP/1.1 200 "));
        loop {
            line.clear();
            assert!(reader.read_line(&mut line).unwrap() > 0);
            if line.starts_with("data: ") {
                break;
            }
        }
        assert!(line.contains("\"snapshot\"") && !line.contains(key));
        state.publish_input(
            &InputEvent::key("keydown", "fixture-key"),
            Some((1, Instant::now())),
            |_| {},
        );
        line.clear();
        reader.read_line(&mut line).unwrap();
        line.clear();
        reader.read_line(&mut line).unwrap();
        let event: Value =
            serde_json::from_str(line.strip_prefix("data: ").unwrap()).unwrap();
        assert_eq!(
            event["payload"],
            json!({ "kind": "keydown", "label": "" })
        );
        state.sse_clients.lock().unwrap().clear();
        server.join().unwrap();
    }

    #[test]
    fn lagging_client_reconnects_to_current_shield_state() {
        let dir = tempfile::tempdir().unwrap();
        let state = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        let (slow, queue) = sync_channel(1);
        state.sse_clients.lock().unwrap().push(slow);
        let (_, healthy) = state.subscribe().unwrap();
        state.publish_input(
            &InputEvent::key("keydown", "space"),
            Some((32, Instant::now())),
            |_| {},
        );
        state.set_system_shield(None, true);
        assert!(queue.recv().unwrap().contains("keydown"));
        assert!(matches!(
            queue.try_recv(),
            Err(std::sync::mpsc::TryRecvError::Disconnected)
        ));
        assert!(healthy.recv().unwrap().contains("keydown"));
        assert!(healthy.recv().unwrap().contains(r#""active":true"#));
        let (snapshot, resumed) = state.subscribe().unwrap();
        assert_eq!(snapshot["shield"], true);
        state.publish_input(
            &InputEvent::key("keyup", "space"),
            Some((32, Instant::now())),
            |_| {},
        );
        assert!(resumed.try_recv().is_err());
        state.set_system_shield(None, false);
        assert!(resumed.recv().unwrap().contains(r#""active":false"#));
    }

    #[test]
    fn shield_blocks_keyboard_sse_broadcast() {
        let dir = tempfile::tempdir().unwrap();
        let st = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        let (tx, rx) = sync_channel::<String>(8);
        st.sse_clients.lock().unwrap().push(tx);

        st.set_system_shield(None, true);
        let msg1 = rx.recv().unwrap();
        assert!(msg1.contains("\"shield\""));

        st.publish_input(&InputEvent::key("keydown", "a"), Some((65, Instant::now())), |_| {});
        assert!(rx.try_recv().is_err());

        st.set_system_shield(None, false);
        let _ = rx.recv().unwrap();
        st.publish_input(&InputEvent::key("keydown", "a"), Some((65, Instant::now())), |_| {});
        let msg2 = rx.recv().unwrap();
        assert!(msg2.contains("\"label\":\"a\""));
    }

    #[test]
    fn resolves_static_assets_and_blocks_traversal() {
        assert!(resolve_frontend_asset(None, "../Cargo.toml").is_none());
        let (bytes, mime) = resolve_frontend_asset(None, "index.html").unwrap();
        assert_eq!(mime, "text/html; charset=utf-8");
        assert!(String::from_utf8_lossy(&bytes).contains("VibePaw"));
    }

    #[test]
    fn theme_snapshot_and_sse_broadcast() {
        let dir = tempfile::tempdir().unwrap();
        let st = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        let (tx, rx) = sync_channel::<String>(4);
        st.sse_clients.lock().unwrap().push(tx);

        let theme = json!({
            "format": "vibepaw-theme",
            "version": 1,
            "name": "Cyber Neon",
            "accessory": "visor",
            "accessoryColor": "#22d3ee"
        });
        let pet = json!({
            "format": "vibepaw-pet",
            "version": 1,
            "name": "Demo Shiba"
        });
        st.update_ui_state("custom", true, Some(theme.clone()), Some(pet.clone()));
        assert_eq!(st.snapshot_json()["theme"], theme);
        assert_eq!(st.snapshot_json()["customPet"], pet);
        let msg = rx.recv().unwrap();
        assert!(msg.contains("Cyber Neon") && msg.contains("Demo Shiba"));

        st.update_ui_state("dimo", true, None, None);
        assert!(st.snapshot_json()["theme"].is_null());
        assert!(st.snapshot_json()["customPet"].is_null());
    }

    #[test]
    fn mcp_get_ai_quotas_returns_sanitized_summary() {
        let dir = tempfile::tempdir().unwrap();
        let st = BridgeState::with_custom_pets(Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        )));
        let res = st
            .handle_mcp_tool(None, "get_ai_quotas", &json!({}))
            .expect("get_ai_quotas succeeds");
        assert_eq!(res["ok"], true);
        assert_eq!(res["pure_local"], true);
        assert!(res["recommendation"].is_object());
        assert!(res["items"].is_array());
        assert_eq!(
            crate::ai_quota::mask_account_label("alice@example.com"),
            "al***@example.com"
        );
        assert_eq!(crate::ai_quota::mask_account_label("DemoUser99"), "De***99");
    }

    #[test]
    fn agent_token_is_true_256_bit_csprng_hex() {
        let t1 = new_agent_token_256();
        let t2 = new_agent_token_256();
        assert_eq!(t1.len(), 64);
        assert!(t1.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')));
        assert_ne!(t1, t2);
        assert_ne!(t1, "0".repeat(64));
        assert!(valid_agent_token(&t1));
    }

    #[test]
    fn vibepaw_port_env_is_strictly_limited_to_probe_range() {
        let base = || (DEFAULT_PORT..DEFAULT_PORT + PORT_SPAN).collect::<Vec<u16>>();
        std::env::set_var("VIBEPAW_PORT", "27522");
        assert_eq!(candidate_ports(), vec![27522]);
        // 越界值一律拒绝并回退标准 6 端口探活
        for bad in ["27519", "27526", "80", "0", "65535", "abc", ""] {
            std::env::set_var("VIBEPAW_PORT", bad);
            assert_eq!(candidate_ports(), base(), "VIBEPAW_PORT={bad} must be rejected");
        }
        std::env::remove_var("VIBEPAW_PORT");
        assert_eq!(candidate_ports(), base());
    }

    #[test]
    fn agent_api_enable_rotate_disable_is_restart_consistent() {
        let dir = tempfile::tempdir().unwrap();
        let (state, _port, _obs, _mcp_tok, _tok0) = test_state_in(dir.path());
        let bridge_d = dir.path().join("bridge");

        // 1. 开启 -> 磁盘 agent-api.json enabled:true + api.curl 落盘
        state.set_agent_api_enabled(true).unwrap();
        let cfg_on: AgentApiConfig = serde_json::from_str(
            &std::fs::read_to_string(bridge_d.join("agent-api.json")).unwrap(),
        )
        .unwrap();
        assert!(cfg_on.enabled);
        let tok1 = cfg_on.agent_token.clone();

        // 2. 轮换 -> 磁盘密钥更新，旧密钥重启后依然无效
        state.rotate_agent_api_token().unwrap();
        let cfg_rot: AgentApiConfig = serde_json::from_str(
            &std::fs::read_to_string(bridge_d.join("agent-api.json")).unwrap(),
        )
        .unwrap();
        let tok2 = cfg_rot.agent_token.clone();
        assert_ne!(tok1, tok2);
        assert!(std::fs::read_to_string(bridge_d.join("api.curl"))
            .unwrap()
            .contains(&tok2));
        assert!(!std::fs::read_to_string(bridge_d.join("api.curl"))
            .unwrap()
            .contains(&tok1));

        // 3. 模拟重启：重新从磁盘加载配置必须与内存 100% 一致
        let reloaded = load_or_init_agent_api_config(&bridge_d).unwrap();
        assert!(reloaded.enabled);
        assert_eq!(reloaded.agent_token, tok2);
        assert_ne!(reloaded.agent_token, tok1);

        // 4. 合法精确 Host + 有效密钥必须先正向通过（防止下方负断言因 Host 缺失误过）
        let port = state.port();
        let mk_req = |tok: &str| Request {
            method: "GET".to_string(),
            target: "/api/v1/schema".to_string(),
            host: Some(format!("127.0.0.1:{port}")),
            origin: None,
            authorization: Some(format!("Bearer {tok}")),
            has_proxy_host_header: false,
            body: Vec::new(),
        };
        let enabled_cfg = AgentApiConfig {
            enabled: true,
            agent_token: tok2.clone(),
        };
        assert!(matches!(
            check_agent_api_request(&mk_req(&tok2), port, &enabled_cfg),
            AgentAuthOutcome::Authorized
        ));
        // 旧密钥 -> 401 Unauthorized（Host 合法时才会走到 Bearer 校验）
        assert!(matches!(
            check_agent_api_request(&mk_req(&tok1), port, &enabled_cfg),
            AgentAuthOutcome::Unauthorized(..)
        ));

        // 5. 禁用 -> api.curl 清理 + agent-api.json enabled:false，重启后旧密钥不复活
        state.set_agent_api_enabled(false).unwrap();
        let cfg_off: AgentApiConfig = serde_json::from_str(
            &std::fs::read_to_string(bridge_d.join("agent-api.json")).unwrap(),
        )
        .unwrap();
        assert!(!cfg_off.enabled);
        assert!(!bridge_d.join("api.curl").exists());
        let reloaded_off = load_or_init_agent_api_config(&bridge_d).unwrap();
        assert!(!reloaded_off.enabled);
        // 旧密钥即便仍存于配置中，也必须因 enabled:false 而 403（fail-closed）
        let outcome = check_agent_api_request(&mk_req(&tok2), port, &reloaded_off);
        assert!(matches!(
            outcome,
            AgentAuthOutcome::Forbidden("agent_api_disabled", _)
        ));
    }

    #[test]
    fn apply_overwrite_and_patch_require_main_confirmation_and_never_write_early() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(CustomPetsStore::open_at(dir.path().join("custom-pets.json")));
        let state = Arc::new(BridgeState::with_custom_pets(store));
        let store_path = dir.path().join("custom-pets.json");

        let bp = json!({
            "id": "owl-1", "name": "夜枭", "author": "Agent",
            "body": { "archetype": "cat" },
            "colors": { "primary": "#d89242" },
            "parts": { "ears": "cat" }
        });
        // 新作品 apply 直接落盘（库未满）
        let res = state
            .handle_agent_pet_tool(None, "preview_or_apply_pet", &json!({"blueprint": bp, "mode": "apply"}))
            .unwrap();
        assert_eq!(res["status"], "applied");
        assert_eq!(res["revision"], 1);
        let disk_before = std::fs::read_to_string(&store_path).unwrap();

        // 同 id 覆盖 -> pending_confirmation，磁盘 0 改动
        let bp2 = json!({
            "id": "owl-1", "name": "夜枭改", "author": "Agent",
            "body": { "archetype": "tall" },
            "colors": { "primary": "#112233" },
            "parts": { "ears": "fox" }
        });
        let res2 = state
            .handle_agent_pet_tool(None, "preview_or_apply_pet", &json!({"blueprint": bp2, "mode": "apply"}))
            .unwrap();
        assert_eq!(res2["status"], "pending_confirmation");
        assert_eq!(res2["revision"], 1);
        assert_eq!(res2["change_kind"], "overwrite");
        assert_eq!(std::fs::read_to_string(&store_path).unwrap(), disk_before);

        // patch -> pending_confirmation，磁盘 0 改动
        let res3 = state
            .handle_agent_pet_tool(
                None,
                "patch_custom_pet",
                &json!({"id": "owl-1", "patch": {"name": "夜枭补丁"}}),
            )
            .unwrap();
        assert_eq!(res3["status"], "pending_confirmation");
        assert_eq!(res3["revision"], 1);
        let patch_pending = res3["pending_id"].as_str().unwrap().to_string();
        assert_eq!(std::fs::read_to_string(&store_path).unwrap(), disk_before);

        // 放弃 patch：消费确认单且磁盘不变
        assert!(state.reject_pending_pet_change(&patch_pending).unwrap());
        assert!(state.reject_pending_pet_change(&patch_pending).unwrap() == false);
        assert_eq!(std::fs::read_to_string(&store_path).unwrap(), disk_before);

        // 确认 overwrite：一次性原子写盘
        let ow_pending = res2["pending_id"].as_str().unwrap().to_string();
        let outcome = state
            .confirm_pending_pet_change(None, &ow_pending)
            .unwrap();
        assert!(outcome.overwritten);
        assert_eq!(outcome.revision, 2);
        assert_eq!(outcome.pet["name"], "夜枭改");
        assert_ne!(std::fs::read_to_string(&store_path).unwrap(), disk_before);
        // 确认单一次性消费：重复确认必然失败
        assert!(state.confirm_pending_pet_change(None, &ow_pending).is_err());
    }

    #[test]
    fn pending_agent_overwrite_cannot_replace_a_different_work_after_confirmation() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("custom-pets.json");
        let store = Arc::new(CustomPetsStore::open_at(path.clone()));
        let state = BridgeState::with_custom_pets(store.clone());
        store.insert_new_pet_only(&json!({ "id": "old", "name": "Design" })).unwrap();
        let pending = state.handle_agent_pet_tool(None, "preview_or_apply_pet", &json!({
            "mode": "apply", "blueprint": { "id": "incoming", "name": "Design" },
        })).unwrap();
        assert_eq!(pending["existing_id"], "old");
        store.delete_custom_pet("old").unwrap();
        let replacement = store.insert_new_pet_only(&json!({ "id": "replacement", "name": "Design" })).unwrap();
        let before = std::fs::read(&path).unwrap();

        let error = state
            .confirm_pending_pet_change(None, pending["pending_id"].as_str().unwrap())
            .unwrap_err();
        assert_eq!(error, "overwrite_target_mismatch:replacement:Design");
        assert_eq!(store.snapshot().revision, replacement.revision);
        assert_eq!(std::fs::read(&path).unwrap(), before);
    }

    #[test]
    fn invalid_body_archetypes_fail_validation_preview_apply_and_patch_before_staging() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("custom-pets.json");
        let store = Arc::new(CustomPetsStore::open_at(path.clone()));
        store
            .insert_new_pet_only(&json!({ "id": "test-pet", "bodyArchetype": "bear" }))
            .unwrap();
        let state = BridgeState::with_custom_pets(store);
        let before = std::fs::read(&path).unwrap();
        for raw in [
            json!({ "body": { "bodyArchetype": "alien" } }),
            json!({ "body": { "bodyArchetype": "duck" }, "bodyArchetype": 3 }),
            json!({ "bodyArchetype": "robot", "parts": { "bodyArchetype": null } }),
        ] {
            let validation = state
                .handle_agent_pet_tool(None, "validate_blueprint", &json!({ "blueprint": raw }))
                .unwrap();
            assert_eq!(validation["valid"], false, "{raw}");
            assert!(validation["normalized"].is_null(), "{raw}");
            for mode in ["preview", "apply"] {
                let err = state
                    .handle_agent_pet_tool(None, "preview_or_apply_pet", &json!({ "blueprint": raw, "mode": mode }))
                    .unwrap_err();
                assert!(err.contains("bodyArchetype"), "{err}");
            }
            let err = state
                .handle_agent_pet_tool(None, "patch_custom_pet", &json!({ "id": "test-pet", "patch": raw }))
                .unwrap_err();
            assert!(err.contains("bodyArchetype"), "{err}");
        }
        assert!(state.pending_pet_changes.lock().unwrap().is_empty());
        assert_eq!(std::fs::read(path).unwrap(), before);
    }

    #[test]
    fn confirmed_species_patch_prefers_explicit_patch_fields_over_the_stored_species() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("custom-pets.json");
        let store = Arc::new(CustomPetsStore::open_at(path.clone()));
        store.insert_new_pet_only(&json!({ "id": "test-pet" })).unwrap();
        let state = BridgeState::with_custom_pets(store);
        for (patch, expected) in [
            (json!({ "parts": { "bodyArchetype": "duck" } }), "duck"),
            (json!({ "bodyArchetype": "whale", "parts": { "bodyArchetype": "bear" } }), "whale"),
            (json!({ "body": { "bodyArchetype": "robot" }, "bodyArchetype": "shiba", "parts": { "bodyArchetype": "cat" } }), "robot"),
            (json!({ "name": "Retro Bot" }), "robot"),
        ] {
            let before = std::fs::read(&path).unwrap();
            let result = state
                .handle_agent_pet_tool(None, "patch_custom_pet", &json!({ "id": "test-pet", "patch": patch }))
                .unwrap();
            assert_eq!(result["status"], "pending_confirmation");
            assert_eq!(std::fs::read(&path).unwrap(), before);
            let outcome = state
                .confirm_pending_pet_change(None, result["pending_id"].as_str().unwrap())
                .unwrap();
            assert_eq!(outcome.pet["id"], "test-pet");
            assert_eq!(outcome.pet["body"]["bodyArchetype"], expected);
            assert!(outcome.pet.get("bodyArchetype").is_none());
            assert!(outcome.pet["parts"].get("bodyArchetype").is_none());
        }
        let stored = CustomPetsStore::open_at(path).find_pet("test-pet").unwrap();
        assert_eq!(stored["body"]["bodyArchetype"], "robot");
    }

    #[test]
    fn library_full_rejects_49th_pet_and_preview_default_never_writes() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(CustomPetsStore::open_at(dir.path().join("custom-pets.json")));
        let state = Arc::new(BridgeState::with_custom_pets(store));
        for i in 0..custom_pets::MAX_CUSTOM_PETS {
            let bp = json!({
                "id": format!("p-{i:02}"), "name": format!("宠{i}"), "author": "a",
                "body": { "archetype": "cat" },
                "colors": { "primary": "#d89242" },
                "parts": { "ears": "cat" }
            });
            state
                .handle_agent_pet_tool(None, "preview_or_apply_pet", &json!({"blueprint": bp, "mode": "apply"}))
                .unwrap();
        }
        assert_eq!(state.custom_pets().snapshot().pets.len(), 48);
        // 第 49 只（新作品）必须 library_full
        let res = state.handle_agent_pet_tool(
            None,
            "preview_or_apply_pet",
            &json!({
                "blueprint": {"id": "p-99", "name": "超编", "author": "a",
                    "body": {"archetype": "cat"}, "colors": {"primary": "#d89242"}, "parts": {"ears": "cat"}},
                "mode": "apply"
            }),
        );
        assert!(res.unwrap_err().contains("library_full"));
        assert_eq!(state.custom_pets().snapshot().pets.len(), 48);

        // 默认 mode（缺省）必须是 preview 且不落盘
        let res2 = state
            .handle_agent_pet_tool(
                None,
                "preview_or_apply_pet",
                &json!({"blueprint": {"id": "pv-1", "name": "预览宠", "author": "a",
                    "body": {"archetype": "cat"}, "colors": {"primary": "#d89242"}, "parts": {"ears": "cat"}}}),
            )
            .unwrap();
        assert_eq!(res2["mode"], "preview");
        assert_eq!(state.custom_pets().snapshot().pets.len(), 48);
    }

    #[test]
    fn concurrent_connection_cap_returns_503_and_releases_permits() {
        let _serial = lock_serve_permit_tests();
        let dir = tempfile::tempdir().unwrap();
        let (state, _, _, _, agent_tok) = test_state_in(dir.path());
        state.set_agent_api_enabled(true).unwrap();
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        state.port.store(addr.port(), Ordering::Relaxed);

        let permits = exhaust_connection_permits();
        // Admission happens at accept; no request bytes are needed for a 503.
        let (client, server) = connect_and_accept(&listener);
        drop(assert_overflow_response(&state, client, server));
        assert_eq!(ACTIVE_CONNECTIONS.load(Ordering::Acquire), permits.len());
        drop(permits);

        // 释放后新连接恢复正常
        let (mut client, server) = connect_and_accept(&listener);
        serve_connection(None, &state, server);
        let ok = exchange_raw_http(
            &mut client,
            &format!(
                "GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {agent_tok}\r\n\r\n"
            ),
        );
        assert!(ok.starts_with("HTTP/1.1 200 "), "expected 200, got: {ok}");
        wait_for_no_active_connections();
        assert!(ConnectionPermit::try_acquire().is_some());
    }

    #[test]
    fn oversized_content_length_returns_413() {
        let dir = tempfile::tempdir().unwrap();
        let (state, _, _, _, agent_tok) = test_state_in(dir.path());
        state.set_agent_api_enabled(true).unwrap();
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        state.port.store(addr.port(), Ordering::Relaxed);
        let shared = state.clone();
        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            handle_connection(None, &shared, stream);
        });
        let mut client = connect_client(addr);
        // Send only the headers: the rejection must not wait for the body.
        write!(
            client,
            "POST /api/v1/pets/validate HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {agent_tok}\r\nContent-Length: {}\r\n\r\n",
            MAX_HTTP_BODY_BYTES + 1
        )
        .unwrap();
        assert_empty_http_response(&mut client, "413 Payload Too Large");
        assert_peer_closed(&mut client);
        server.join().unwrap();
    }

    #[test]
    fn concurrent_apply_same_pet_allows_single_insert_rest_pending_never_overwrites() {
        let dir = tempfile::tempdir().unwrap();
        let store_path = dir.path().join("custom-pets.json");
        let state = Arc::new(BridgeState::with_custom_pets(Arc::new(
            CustomPetsStore::open_at(store_path.clone()),
        )));
        const N: usize = 8;
        let barrier = Arc::new(std::sync::Barrier::new(N));
        let mut handles = Vec::new();
        for i in 0..N {
            let st = Arc::clone(&state);
            let b = Arc::clone(&barrier);
            handles.push(std::thread::spawn(move || {
                // 同一 id + 同一 name+author，但蓝图内容各不相同（不同颜色）
                let bp = json!({
                    "id": "race-pet", "name": "竞态猫", "author": "Agent",
                    "body": { "archetype": "cat" },
                    "colors": { "primary": format!("#{i:06x}") },
                    "parts": { "ears": "cat" }
                });
                b.wait();
                st.handle_agent_pet_tool(
                    None,
                    "preview_or_apply_pet",
                    &json!({ "blueprint": bp, "mode": "apply" }),
                )
            }));
        }
        let mut applied_pet: Option<Value> = None;
        let mut pending = 0usize;
        for h in handles {
            let res = h.join().unwrap().unwrap();
            match res["status"].as_str().unwrap() {
                "applied" => {
                    assert!(applied_pet.is_none(), "至多允许 1 次新增成功");
                    applied_pet = Some(res["pet"].clone());
                }
                "pending_confirmation" => pending += 1,
                other => panic!("unexpected status: {other}"),
            }
        }
        assert!(applied_pet.is_some(), "必须恰好 1 次新增成功");
        assert_eq!(pending, N - 1, "其余未确认请求一律转待确认单");
        // 磁盘持久化内容 100% 为首次成功写入的那份，绝不被任何后续未确认请求改写
        let disk: Value =
            serde_json::from_str(&std::fs::read_to_string(&store_path).unwrap()).unwrap();
        let pets = disk["pets"].as_array().unwrap();
        assert_eq!(pets.len(), 1);
        assert_eq!(pets[0], applied_pet.unwrap());
    }

    #[test]
    fn overflow_connection_gets_503_without_draining_client_stream() {
        let _serial = lock_serve_permit_tests();
        let dir = tempfile::tempdir().unwrap();
        let (state, _, _, _, _agent_tok) = test_state_in(dir.path());
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        state.port.store(addr.port(), Ordering::Relaxed);

        let permits = exhaust_connection_permits();
        let (mut client, server) = connect_and_accept(&listener);
        server
            .set_read_timeout(Some(SOCKET_TEST_TIMEOUT * 2))
            .unwrap();

        // Queue a real body prefix, then keep the write half open without
        // finishing the upload. A drain cannot reach the end of the body or EOF.
        const UPLOAD_LEN: usize = 1024 * 1024;
        let mut prefix = format!(
            "POST /api/v1/pets/validate HTTP/1.1\r\nHost: {addr}\r\nContent-Length: {UPLOAD_LEN}\r\n\r\n"
        )
        .into_bytes();
        prefix.extend_from_slice(&[b'x'; 4096]);
        client.write_all(&prefix).unwrap();
        assert_queued_upload(&server, &prefix);

        // Winsock's send-only shutdown leaves the receive queue inspectable.
        // Keep a second handle just for checking it after the service returns.
        #[cfg(windows)]
        let receive_queue = server.try_clone().unwrap();
        let _client = assert_overflow_response(&state, client, server);
        #[cfg(windows)]
        assert_queued_upload(&receive_queue, &prefix);

        assert_eq!(ACTIVE_CONNECTIONS.load(Ordering::Acquire), permits.len());
        drop(permits);
        wait_for_no_active_connections();
    }

    #[test]
    fn slow_chunked_client_is_cut_by_total_read_deadline() {
        let dir = tempfile::tempdir().unwrap();
        let (state, _, _, _, _agent_tok) = test_state_in(dir.path());
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        state.port.store(addr.port(), Ordering::Relaxed);
        let shared = state.clone();
        // 注入 300ms 总截止期限（生产为 5s）
        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let t0 = Instant::now();
            handle_connection_with_budget(None, &shared, stream, Duration::from_millis(300));
            t0.elapsed()
        });
        let mut client = TcpStream::connect(addr).unwrap();
        client
            .set_write_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        // 慢速分片：每次只发几个字节、间隔 90ms（单次读远未超时），累计远超 300ms 总期限
        for chunk in [
            "GET /api/v1/schema HTTP/1.1\r\n",
            "Host",
            ":",
            " 127.0.0.1",
            "\r\n",
            "X-Forwarded-For",
        ] {
            // 对端被 deadline 切断后写入可能 EPIPE，忽略错误
            if client.write_all(chunk.as_bytes()).is_err() {
                break;
            }
            let _ = client.flush();
            std::thread::sleep(Duration::from_millis(90));
        }
        let elapsed = server.join().unwrap();
        assert!(
            elapsed >= Duration::from_millis(250),
            "connection dropped before deadline: {elapsed:?}"
        );
        assert!(
            elapsed < Duration::from_millis(500),
            "connection outlived total deadline: {elapsed:?}"
        );
    }

    #[test]
    fn agent_api_persist_failures_are_fail_closed_and_recoverable() {
        let dir = tempfile::tempdir().unwrap();
        let (state, port, _obs, _mcp, _tok) = test_state_in(dir.path());
        let bridge_d = dir.path().join("bridge");
        let api_json = bridge_d.join("agent-api.json");
        let read_cfg = || -> AgentApiConfig {
            serde_json::from_str(&std::fs::read_to_string(&api_json).unwrap()).unwrap()
        };

        // 1. 开启时权威提交点失败（agent-api.json 位置被目录抢占，辅助文件已先行写成功）：
        //    内存绝不公布开启态，api.curl 按确定顺序清理，磁盘无残留
        std::fs::remove_file(&api_json).unwrap();
        std::fs::create_dir(&api_json).unwrap();
        assert!(state.set_agent_api_enabled(true).is_err());
        assert!(!state.is_agent_api_enabled());
        assert!(!bridge_d.join("api.curl").exists());
        assert!(!bridge_d.join(format!("api-{port}.curl")).exists());
        std::fs::remove_dir(&api_json).unwrap();

        // 2. 开启辅助文件步失败（agent-discovery.json 被抢占，权威开关尚未提交）：
        //    api.curl 曾成功写入，失败后按确定顺序清理；agent-api.json 保持原关闭态
        let discovery = bridge_d.join("agent-discovery.json");
        std::fs::remove_file(&discovery).unwrap();
        std::fs::create_dir(&discovery).unwrap();
        assert!(state.set_agent_api_enabled(true).is_err());
        assert!(!state.is_agent_api_enabled());
        assert!(!bridge_d.join("api.curl").exists());
        assert!(!bridge_d.join(format!("api-{port}.curl")).exists());
        assert!(!read_cfg().enabled, "agent-api.json 必须保持关闭态");
        std::fs::remove_dir(&discovery).unwrap();

        // 故障清除后开启正常
        state.set_agent_api_enabled(true).unwrap();
        assert!(state.is_agent_api_enabled());
        let old_tok = state.agent_api.lock().unwrap().agent_token.clone();

        // 3. 轮换中途失败（api-{port}.curl 被抢占）：绝不公布新密钥，磁盘恢复旧配置
        let rot_blocker = bridge_d.join(format!("api-{port}.curl"));
        std::fs::remove_file(&rot_blocker).unwrap();
        std::fs::create_dir(&rot_blocker).unwrap();
        assert!(state.rotate_agent_api_token().is_err());
        assert_eq!(
            state.agent_api.lock().unwrap().agent_token,
            old_tok,
            "新密钥绝不允许在内存中生效"
        );
        std::fs::remove_dir(&rot_blocker).unwrap();
        let restored = read_cfg();
        assert!(restored.enabled);
        assert_eq!(restored.agent_token, old_tok, "磁盘必须恢复旧有效密钥");
        // 模拟重启：内存与磁盘状态一致
        let reloaded = load_or_init_agent_api_config(&bridge_d).unwrap();
        assert!(reloaded.enabled && reloaded.agent_token == old_tok);

        // 4. 关闭时权威开关提交失败（agent-api.json 被抢占）：内存保持关闭（fail-closed），
        //    权威文件第一步就失败 → api.curl 辅助清理尚未执行、仍残留在盘（不构成复活：
        //    冷启动读不到 agent-api.json 会重建 enabled=false 全新配置）
        std::fs::remove_file(&api_json).unwrap();
        std::fs::create_dir(&api_json).unwrap();
        assert!(state.set_agent_api_enabled(false).is_err());
        assert!(
            !state.is_agent_api_enabled(),
            "磁盘失败也不得复活内存开启态"
        );
        assert!(
            bridge_d.join("api.curl").exists(),
            "权威提交失败时 api.curl 尚未进入清理步骤"
        );
        std::fs::remove_dir(&api_json).unwrap();
        // 重试关闭成功，磁盘最终一致：api.curl 被移除、agent-api.json 为 enabled=false
        state.set_agent_api_enabled(false).unwrap();
        assert!(!read_cfg().enabled);
        assert!(!bridge_d.join("api.curl").exists());
    }

    /// Open one real connection with a short read budget and the global permit.
    fn connect_with_budget(state: &Arc<BridgeState>, budget: Duration) -> TcpStream {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let (client, server) = connect_and_accept(&listener);
        serve_connection_with_budget(None, state, server, budget);
        client
    }

    #[test]
    fn deadline_reader_cuts_unterminated_header_line_and_releases_permit() {
        let _serial = lock_serve_permit_tests();
        let dir = tempfile::tempdir().unwrap();
        let (state, _, _, _, _t) = test_state_in(dir.path());
        // 注入 300ms 绝对截止期限（生产为 5s）
        let mut client = connect_with_budget(&state, Duration::from_millis(300));

        // 逐字节慢发一条「不含换行」的单一请求行：每个底层 syscall 都能在剩余期限内
        // 返回 1 字节，但 300ms 绝对期限一到 DeadlineReader.read 立即 TimedOut 切断
        for &b in b"GET /api/v1/schema HTTP/1.1" {
            if client.write_all(&[b]).is_err() {
                break;
            }
            let _ = client.flush();
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_peer_closed(&mut client);
        wait_for_no_active_connections();
    }

    #[test]
    fn deadline_reader_cuts_slow_body_in_read_exact_and_releases_permit() {
        let _serial = lock_serve_permit_tests();
        let dir = tempfile::tempdir().unwrap();
        let (state, _, _, _, agent_tok) = test_state_in(dir.path());
        state.set_agent_api_enabled(true).unwrap();
        let mut client = connect_with_budget(&state, Duration::from_millis(300));
        let addr = client.peer_addr().unwrap();

        // 先一次性送达完整请求头（含 Content-Length: 64），再逐字节慢发正文：
        // 300ms 绝对期限在 read_exact 阶段由 DeadlineReader 的逐 syscall 检查切断
        let head = format!(
            "POST /api/v1/pets/validate HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {agent_tok}\r\nContent-Length: 64\r\n\r\n",
            addr.port()
        );
        client.write_all(head.as_bytes()).unwrap();
        let _ = client.flush();
        for _ in 0..64 {
            if client.write_all(b"z").is_err() {
                break;
            }
            let _ = client.flush();
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_peer_closed(&mut client);
        wait_for_no_active_connections();
    }

    #[test]
    fn disable_aux_cleanup_failure_still_commits_authoritative_off_and_never_resurrects() {
        let _serial = lock_serve_permit_tests();
        let dir = tempfile::tempdir().unwrap();
        let (state, _, _, _, agent_tok) = test_state_in(dir.path());
        let bridge_d = dir.path().join("bridge");
        state.set_agent_api_enabled(true).unwrap();
        assert!(state.is_agent_api_enabled());
        assert!(bridge_d.join("api.curl").exists());

        // 注入 api.curl 删除失败：权威 agent-api.json 必须先提交 enabled=false，
        // 辅助清理（api.curl 删除）随后才执行并失败
        state.fail_remove_api_curl.store(true, Ordering::Relaxed);
        assert!(state.set_agent_api_enabled(false).is_err());
        state.fail_remove_api_curl.store(false, Ordering::Relaxed);
        assert!(!state.is_agent_api_enabled());
        let cfg_disk: AgentApiConfig = serde_json::from_str(
            &std::fs::read_to_string(bridge_d.join("agent-api.json")).unwrap(),
        )
        .unwrap();
        assert!(
            !cfg_disk.enabled,
            "权威 agent-api.json 必须已提交 enabled=false"
        );
        assert!(
            bridge_d.join("api.curl").exists(),
            "删除失败注入后 api.curl 必须残留在盘"
        );

        // 不重试、直接模拟冷重启：同一 bridge 目录全新初始化
        let store2 = Arc::new(CustomPetsStore::open_at(
            dir.path().join("custom-pets2.json"),
        ));
        let state2 = Arc::new(BridgeState::with_custom_pets(store2));
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        state2.port.store(addr.port(), Ordering::Relaxed);
        let (access2, agent_cfg2) = initialize_access(&bridge_d, addr.port()).unwrap();
        assert!(
            !agent_cfg2.enabled,
            "权威 agent-api.json 已是 enabled=false，冷启动绝不复活"
        );
        assert_eq!(agent_cfg2.agent_token, agent_tok, "原 token 保持不变");
        *state2.agent_api.lock().unwrap() = agent_cfg2;
        assert!(state2.access.set(access2).is_ok());
        let (mut client, server) = connect_and_accept(&listener);
        serve_connection(None, &state2, server);

        // 合法精确 Host: 127.0.0.1:<actual_port> + 原有效 Bearer → 严格 403（已禁用，绝不复活）
        let resp = exchange_raw_http(
            &mut client,
            &format!(
                "GET /api/v1/schema HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {agent_tok}\r\n\r\n",
                addr.port()
            ),
        );
        assert!(
            resp.starts_with("HTTP/1.1 403 "),
            "expected 403 Forbidden, got: {resp}"
        );
        assert!(resp.contains("agent_api_disabled"));
        wait_for_no_active_connections();
    }

    #[test]
    fn set_agent_api_enabled_without_access_returns_err_and_stays_closed() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(CustomPetsStore::open_at(dir.path().join("custom-pets.json")));
        let state = BridgeState::with_custom_pets(store);
        // 磁盘原为 enabled=true 的镜像已载入内存（与 initialize_access 读盘一致），
        // 但 access 上下文未初始化（None）：权威 agent-api.json 无从提交
        *state.agent_api.lock().unwrap() = AgentApiConfig {
            enabled: true,
            agent_token: new_agent_token_256(),
        };
        assert!(state.access.get().is_none());

        // 关闭路径：内存 fail-closed 立即置为关闭，但持久化不可能 → 必须返回明确 Err
        assert!(state.set_agent_api_enabled(false).is_err());
        assert!(
            !state.is_agent_api_enabled(),
            "内存必须保持 fail-closed 关闭"
        );

        // 恢复开启态内存镜像：开启路径同样绝不静默 Ok —— 保持内存关闭且返回明确 Err
        *state.agent_api.lock().unwrap() = AgentApiConfig {
            enabled: true,
            agent_token: new_agent_token_256(),
        };
        assert!(state.set_agent_api_enabled(true).is_err());
        assert!(
            !state.is_agent_api_enabled(),
            "access 未初始化绝不公布内存开启态"
        );

        // 轮换密钥同样返回明确 Err，绝不公布未持久化的新密钥
        let prev_tok = state.agent_api.lock().unwrap().agent_token.clone();
        assert!(state.rotate_agent_api_token().is_err());
        assert_eq!(
            state.agent_api.lock().unwrap().agent_token,
            prev_tok,
            "未持久化的新密钥绝不进入内存"
        );
    }
}
