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
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

use crate::custom_pets::{self, CustomPetsStore};
use crate::safe_fs;

pub const DEFAULT_PORT: u16 = 27520;
const PORT_SPAN: u16 = 6; // 27520..=27525
const MAX_CREDENTIAL_FILE_BYTES: usize = 16 * 1024;
const MAX_HTTP_BODY_BYTES: usize = 256 * 1024;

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

fn new_token() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

/// 生成真 256-bit（64 位小写 hex）独立随机凭据，复用 OS CSPRNG 驱动的 UUIDv4 随机字节混合消除版本号固定位。
pub fn new_agent_token_256() -> String {
    let a = *uuid::Uuid::new_v4().as_bytes();
    let b = *uuid::Uuid::new_v4().as_bytes();
    let c = *uuid::Uuid::new_v4().as_bytes();
    let mut out = [0u8; 32];
    for i in 0..16 {
        out[i] = a[i] ^ c[i].rotate_left(3);
        out[i + 16] = b[i] ^ c[15 - i].rotate_right(2);
    }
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
    let endpoint = McpEndpoint {
        port,
        token: mcp_token.to_string(),
        agent_api_enabled: Some(agent_cfg.enabled),
        agent_token: if agent_cfg.enabled {
            Some(agent_cfg.agent_token.clone())
        } else {
            None
        },
    };
    let endpoint_bytes = serde_json::to_vec_pretty(&endpoint)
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

    for stem in [format!("api-{port}"), "api".to_owned()] {
        let p = dir.join(format!("{stem}.curl"));
        if agent_cfg.enabled {
            safe_fs::write_atomic_0600(&p, api_curl.as_bytes())?;
        } else {
            let _ = safe_fs::remove_file_no_symlink(&p);
        }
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
    pub ai_statuses: Vec<Value>,
    pub custom_ai: HashMap<String, Value>,
    pub last_bubble: Option<Value>,
}

pub struct BridgeState {
    port: AtomicU16,
    shield_active: AtomicBool,
    shield_generation: AtomicU64,
    access: OnceLock<BridgeAccess>,
    agent_api: Mutex<AgentApiConfig>,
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
            shield_generation: AtomicU64::new(0),
            access: OnceLock::new(),
            agent_api: Mutex::new(AgentApiConfig {
                enabled: false,
                agent_token: new_agent_token_256(),
            }),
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

    pub fn set_agent_api_enabled(&self, enabled: bool) -> Result<AgentApiStatus, String> {
        let cfg = {
            let mut guard = self
                .agent_api
                .lock()
                .map_err(|_| "agent api state lock failed".to_string())?;
            guard.enabled = enabled;
            if !valid_agent_token(&guard.agent_token) {
                guard.agent_token = new_agent_token_256();
            }
            guard.clone()
        };
        if let Some(access) = self.access.get() {
            save_agent_api_config(&access.dir, &cfg)
                .map_err(|e| format!("保存 agent-api.json 失败: {e}"))?;
            sync_bridge_files(&access.dir, self.port(), &access.mcp, &cfg)
                .map_err(|e| format!("同步凭据文件失败: {e}"))?;
        }
        Ok(self.agent_api_status())
    }

    pub fn rotate_agent_api_token(&self) -> Result<AgentApiStatus, String> {
        let cfg = {
            let mut guard = self
                .agent_api
                .lock()
                .map_err(|_| "agent api state lock failed".to_string())?;
            guard.agent_token = new_agent_token_256();
            guard.clone()
        };
        if let Some(access) = self.access.get() {
            save_agent_api_config(&access.dir, &cfg)
                .map_err(|e| format!("保存 agent-api.json 失败: {e}"))?;
            sync_bridge_files(&access.dir, self.port(), &access.mcp, &cfg)
                .map_err(|e| format!("重写凭据文件失败: {e}"))?;
        }
        Ok(self.agent_api_status())
    }

    pub fn is_shield_active(&self) -> bool {
        self.shield_active.load(Ordering::Acquire)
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
                let _ = app.emit("pet-privacy-shield", json!({ "active": active }));
            }
            self.broadcast_sse(&json!({ "type": "shield", "active": active }));
        }
    }

    pub fn broadcast_input(&self, ev: &crate::keys::InputEvent, key: Option<(u32, Instant)>) {
        let Ok(mut snap) = self.snapshot.lock() else {
            return;
        };
        if !ev.label.is_empty() && snap.shield {
            return;
        }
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
            return;
        };
        self.broadcast_sse(&json!({ "type": "input", "payload": payload }));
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

    pub fn update_ai_statuses(&self, statuses: &[crate::ai_monitor::AiToolStatus]) {
        let passive: Vec<Value> = statuses
            .iter()
            .filter_map(|s| serde_json::to_value(s).ok())
            .collect();
        let merged = {
            let Ok(mut snap) = self.snapshot.lock() else {
                return;
            };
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
                let mode = args
                    .get("mode")
                    .and_then(|v| v.as_str())
                    .unwrap_or("apply");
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
                    let outcome = self.custom_pets.apply_pet(&norm)?;
                    if let Ok(mut snap) = self.snapshot.lock() {
                        snap.skin = "custom".to_string();
                        snap.custom_pet = Some(outcome.pet.clone());
                    }
                    let payload = json!({
                        "action": "apply_custom_pet",
                        "pet": outcome.pet,
                        "pets": outcome.pets,
                        "activeCustomPetId": outcome.active_custom_pet_id,
                        "overwritten": outcome.overwritten,
                        "canUndo": outcome.can_undo,
                        "operation": "apply",
                    });
                    if let Some(app) = app {
                        crate::emit_pet_mcp(app, payload);
                    }
                    self.broadcast_sse(&json!({
                        "type": "config",
                        "skin": "custom",
                        "customPet": outcome.pet,
                    }));
                    let applied_share_url = custom_pets::build_workshop_share_url(&outcome.pet);
                    Ok(json!({
                        "ok": true,
                        "mode": "apply",
                        "pet": outcome.pet,
                        "overwritten": outcome.overwritten,
                        "can_undo": outcome.can_undo,
                        "total_custom_pets": outcome.total_custom_pets,
                        "warnings": validation.warnings,
                        "share_url": applied_share_url,
                    }))
                }
            }
            "patch_custom_pet" => {
                let target_id = args.get("id").and_then(|v| v.as_str());
                let patch = args
                    .get("patch")
                    .ok_or_else(|| "patch 对象必填".to_string())?;
                let outcome = self.custom_pets.patch_pet(target_id, patch)?;
                if let Ok(mut snap) = self.snapshot.lock() {
                    snap.skin = "custom".to_string();
                    snap.custom_pet = Some(outcome.pet.clone());
                }
                let payload = json!({
                    "action": "apply_custom_pet",
                    "pet": outcome.pet,
                    "pets": outcome.pets,
                    "activeCustomPetId": outcome.active_custom_pet_id,
                    "overwritten": true,
                    "canUndo": outcome.can_undo,
                    "operation": "patch",
                });
                if let Some(app) = app {
                    crate::emit_pet_mcp(app, payload);
                }
                self.broadcast_sse(&json!({
                    "type": "config",
                    "skin": "custom",
                    "customPet": outcome.pet,
                }));
                let share_url = custom_pets::build_workshop_share_url(&outcome.pet);
                Ok(json!({
                    "ok": true,
                    "pet": outcome.pet,
                    "overwritten": outcome.overwritten,
                    "can_undo": outcome.can_undo,
                    "total_custom_pets": outcome.total_custom_pets,
                    "share_url": share_url,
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
                    let _ = self.custom_pets.set_active_custom_pet(None);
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
                    }));
                }

                let custom_id = raw_id.strip_prefix("custom:").unwrap_or(raw_id);
                let Some(pet) = self.custom_pets.set_active_custom_pet(Some(custom_id))? else {
                    return Err(format!("未找到内置宠或自创宠: {raw_id}"));
                };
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
                }))
            }
            "export_pet" => {
                let raw_id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "id 必填".to_string())?;
                let pet = self
                    .custom_pets
                    .find_pet(raw_id)
                    .ok_or_else(|| format!("未找到自创宠: {raw_id}"))?;
                let share_code = custom_pets::encode_pet_share_code(&pet);
                let share_url = custom_pets::build_workshop_share_url(&pet);
                Ok(json!({
                    "ok": true,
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
                    .ok_or_else(|| "skin is required (dimo|cat|doll|usagi|hellokitty|rilakkuma|capybara)".to_string())?;
                if !custom_pets::is_builtin_skin(skin) {
                    return Err(format!("unknown skin: {skin}"));
                }
                let _ = self.custom_pets.set_active_custom_pet(None);
                if let Ok(mut snap) = self.snapshot.lock() {
                    snap.skin = skin.to_string();
                    snap.custom_pet = None;
                }
                if let Some(app) = app {
                    crate::emit_pet_command(app, format!("skin:{skin}"));
                }
                self.broadcast_sse(&json!({ "type": "config", "skin": skin }));
                Ok(json!({ "ok": true, "skin": skin }))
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
            if p > 0 {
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
            let app_c = app.clone();
            let state_c = state.clone();
            std::thread::spawn(move || {
                handle_connection(Some(&app_c), &state_c, stream);
            });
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

fn read_http_request(stream: &mut TcpStream) -> Option<Request> {
    stream.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
    let mut reader = BufReader::new(stream);
    let mut headers = (&mut reader).take(16 * 1024);
    let mut line = String::new();
    headers.read_line(&mut line).ok()?;
    let mut parts = line.split_whitespace();
    let mut request = Request {
        method: parts.next()?.to_owned(),
        target: parts.next()?.to_owned(),
        ..Default::default()
    };
    let mut content_len = None;
    loop {
        line.clear();
        if headers.read_line(&mut line).ok()? == 0 {
            return None;
        }
        if line == "\r\n" {
            break;
        }
        let (key, value) = line.trim_end().split_once(':')?;
        let value = value.trim();
        let lower_key = key.to_ascii_lowercase();
        let field = match lower_key.as_str() {
            "host" => &mut request.host,
            "origin" => &mut request.origin,
            "authorization" => &mut request.authorization,
            "transfer-encoding" => return None,
            "x-forwarded-host" | "forwarded" => {
                request.has_proxy_host_header = true;
                continue;
            }
            "content-length" => {
                let len: usize = value.parse().ok()?;
                if len > MAX_HTTP_BODY_BYTES || content_len.replace(len).is_some() {
                    return None;
                }
                continue;
            }
            _ => continue,
        };
        if field.replace(value.to_owned()).is_some() {
            return None;
        }
    }
    request.body.resize(content_len.unwrap_or_default(), 0);
    reader.read_exact(&mut request.body).ok()?;
    Some(request)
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
                Err(err) => write_json(stream, "400 Bad Request", &json!({ "ok": false, "error": err })),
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

fn handle_connection(app: Option<&AppHandle>, state: &BridgeState, mut stream: TcpStream) {
    let Some(req) = read_http_request(&mut stream) else {
        return;
    };
    let path = req.target.split('?').next().unwrap_or("/");

    // Opt-in 本机 Agent 捏宠接口：独立路由与独立鉴权域，绝不与 OBS / Stdio / MENU_EVENT_TOKEN 混用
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

    fn send_raw_http(addr: std::net::SocketAddr, raw: &str) -> String {
        let mut stream = TcpStream::connect(addr).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        stream.write_all(raw.as_bytes()).unwrap();
        stream.flush().unwrap();
        let mut resp = String::new();
        stream.read_to_string(&mut resp).unwrap();
        resp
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

        st.handle_mcp_tool(None, "switch_skin", &json!({ "skin": "doll" }))
            .unwrap();
        assert_eq!(st.snapshot_json()["skin"], "doll");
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
            state.broadcast_input(&InputEvent::key(kind, "space"), Some((32, Instant::now())));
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
            state.broadcast_input(&event, Some((code, captured)));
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

        // 2. 开启本机 Agent 接口 -> 生成 0600 api.curl 且 mcp.json 写入 agent_token
        let status = state.set_agent_api_enabled(true).unwrap();
        assert!(status.enabled && status.has_token);
        let api_curl_path = dir.path().join("bridge").join("api.curl");
        assert!(api_curl_path.is_file());
        let api_curl_content = std::fs::read_to_string(&api_curl_path).unwrap();
        assert!(api_curl_content.contains("noproxy = \"*\""));
        assert!(api_curl_content.contains(&format!("Authorization: Bearer {old_agent_tok}")));
        assert!(!api_curl_content.contains("url = "));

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

        // 4. 缺失 Bearer、错误 Bearer、OBS token、Stdio mcp token、MENU_EVENT_TOKEN 跨界访问一律 401
        let menu_tok = crate::menu_event_token_for_test();
        let bad_auth_reqs = [
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\n\r\n"),
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {}\r\n\r\n", "a".repeat(64)),
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {obs_tok}\r\n\r\n"),
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {mcp_tok}\r\n\r\n"),
            format!("GET /api/v1/schema HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {menu_tok}\r\n\r\n"),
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

        // 关闭开关时原子清理 api.curl 且 mcp.json 移除 agent_token
        state.set_agent_api_enabled(false).unwrap();
        assert!(!api_curl_path.exists());
        let mcp_json_after = std::fs::read_to_string(dir.path().join("bridge").join("mcp.json")).unwrap();
        assert!(!mcp_json_after.contains("agent_token"));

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
            for stream in listener.incoming().take(14) {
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

        let (_, r_apply) = post_mcp(json!({"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"preview_or_apply_pet","arguments":{"blueprint":bp,"mode":"apply"}}}));
        assert_eq!(r_apply["result"]["isError"], false);
        assert_eq!(state.custom_pets().snapshot().pets.len(), 1);

        let (_, r_patch) = post_mcp(json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"patch_custom_pet","arguments":{"id":"latte-cat","patch":{"name":"焦糖拿铁猫","parts":{"accessory":"crown"}}}}}));
        assert_eq!(r_patch["result"]["isError"], false);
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
        state.broadcast_input(
            &InputEvent::key("keydown", "fixture-key"),
            Some((1, Instant::now())),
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
        state.broadcast_input(
            &InputEvent::key("keydown", "space"),
            Some((32, Instant::now())),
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
        state.broadcast_input(
            &InputEvent::key("keyup", "space"),
            Some((32, Instant::now())),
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

        st.broadcast_input(&InputEvent::key("keydown", "a"), Some((65, Instant::now())));
        assert!(rx.try_recv().is_err());

        st.set_system_shield(None, false);
        let _ = rx.recv().unwrap();
        st.broadcast_input(&InputEvent::key("keydown", "a"), Some((65, Instant::now())));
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
}
