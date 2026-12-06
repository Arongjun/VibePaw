// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 本地极简 HTTP + SSE 桥接服务：
//! - `GET /obs`：OBS 零抠像透明浏览器源（纯前端复刻主窗口并实时镜像输入/皮肤/隐私护盾/AI状态/MCP气泡）
//! - `GET /events`：SSE 实时事件流
//! - `GET /api/state`：查询宠物当前完整状态
//! - `POST /api/mcp`：供 `vibepaw --mcp` 或外部脚本直接驱动桌宠气泡、动作、AI 进度与换肤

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

pub const DEFAULT_PORT: u16 = 27520;
const PORT_SPAN: u16 = 6; // 27520..=27525

#[derive(serde::Serialize, serde::Deserialize)]
pub(crate) struct McpEndpoint {
    pub port: u16,
    pub token: String,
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

fn valid_token(token: &str) -> bool {
    token.len() == 32 && token.bytes().all(|b| b.is_ascii_hexdigit())
}

fn initialize_access(dir: &Path, port: u16) -> std::io::Result<BridgeAccess> {
    use std::fs;
    use tempfile::NamedTempFile;
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(dir)?;
    let obs_path = dir.join("obs.key");
    if !obs_path.exists() {
        let mut tmp = NamedTempFile::new_in(dir)?;
        tmp.write_all(new_token().as_bytes())?;
        if let Err(e) = tmp.persist_noclobber(&obs_path) {
            if e.error.kind() != std::io::ErrorKind::AlreadyExists {
                return Err(e.error);
            }
        }
    }
    let obs = fs::read_to_string(obs_path)?;
    if !valid_token(&obs) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "invalid OBS key",
        ));
    }
    let endpoint = McpEndpoint {
        port,
        token: new_token(),
    };
    let curl_config = format!(
        "noproxy = \"*\"\nurl = \"http://127.0.0.1:{port}/api/mcp\"\nheader = \"Authorization: Bearer {}\"\n",
        endpoint.token
    );
    for stem in [format!("mcp-{port}"), "mcp".to_owned()] {
        let mut tmp = NamedTempFile::new_in(dir)?;
        serde_json::to_writer(tmp.as_file_mut(), &endpoint)?;
        tmp.persist(dir.join(format!("{stem}.json")))?;
        let mut config = NamedTempFile::new_in(dir)?;
        config.write_all(curl_config.as_bytes())?;
        config.persist(dir.join(format!("{stem}.curl")))?;
    }
    Ok(BridgeAccess {
        obs,
        mcp: endpoint.token,
    })
}

struct BridgeAccess {
    obs: String,
    mcp: String,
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
        Self {
            port: AtomicU16::new(DEFAULT_PORT),
            shield_active: AtomicBool::new(false),
            shield_generation: AtomicU64::new(0),
            access: OnceLock::new(),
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

    pub fn port(&self) -> u16 {
        self.port.load(Ordering::Relaxed)
    }

    pub fn obs_url(&self) -> Option<String> {
        let key = &self.access.get()?.obs;
        Some(format!("http://127.0.0.1:{}/obs#key={key}", self.port()))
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
        // Release a named physical key only if its press was public in this visibility period.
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
            let _ = app.emit(
                "pet-mcp",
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
        // A gap can lose a key release or shield transition. EventSource reconnects for a new snapshot.
        clients.retain(|client| client.try_send(text.clone()).is_ok());
    }

    pub fn handle_mcp_tool(
        &self,
        app: Option<&AppHandle>,
        tool: &str,
        args: &Value,
    ) -> Result<Value, String> {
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
                    "success" | "warn" | "cheer" => args.get("tone").and_then(|v| v.as_str()).unwrap(),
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
                    let _ = app.emit("pet-mcp", &payload);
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
                    let _ = app.emit("pet-mcp", &payload);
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
                    let _ = app.emit("pet-mcp", &payload);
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
                if !matches!(skin, "dimo" | "cat" | "doll" | "usagi" | "hellokitty" | "rilakkuma" | "capybara") {
                    return Err(format!("unknown skin: {skin}"));
                }
                if let Ok(mut snap) = self.snapshot.lock() {
                    snap.skin = skin.to_string();
                    snap.custom_pet = None;
                }
                if let Some(app) = app {
                    let _ = app.emit("pet-command", format!("skin:{skin}"));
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
        Ok(access) => {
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
        let field = match key.to_ascii_lowercase().as_str() {
            "host" => &mut request.host,
            "origin" => &mut request.origin,
            "authorization" => &mut request.authorization,
            "transfer-encoding" => return None,
            "content-length" => {
                let len: usize = value.parse().ok()?;
                if len > 256 * 1024 || content_len.replace(len).is_some() {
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

fn authorized(req: &Request, port: u16, access: &BridgeAccess) -> bool {
    let host = format!("127.0.0.1:{port}");
    let origin = format!("http://{host}");
    if req.host.as_deref() != Some(&host) || req.origin.as_deref().is_some_and(|o| o != origin) {
        return false;
    }
    let (path, query) = req.target.split_once('?').unwrap_or((&req.target, ""));
    match path {
        "/events" => req.method == "GET" && query.strip_prefix("key=") == Some(access.obs.as_str()),
        "/api/state" | "/api/quotas" | "/api/mcp" => {
            req.authorization
                .as_deref()
                .and_then(|s| s.strip_prefix("Bearer "))
                == Some(access.mcp.as_str())
        }
        _ => req.method == "GET",
    }
}

fn write_http(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8]) {
    let hdr = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nReferrer-Policy: no-referrer\r\nX-Frame-Options: DENY\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(hdr.as_bytes());
    let _ = stream.write_all(body);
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
    // dev fallback：直接读取 src/<clean>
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

fn handle_connection(app: Option<&AppHandle>, state: &BridgeState, mut stream: TcpStream) {
    let Some(req) = read_http_request(&mut stream) else {
        return;
    };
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
        let Some((snapshot, rx)) = state.subscribe() else { return };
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
        write_http(&mut stream, "200 OK", "application/json; charset=utf-8", &bytes);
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
                write_http(&mut stream, "200 OK", "application/json; charset=utf-8", &bytes);
            }
            Err(err) => {
                let bytes = serde_json::to_vec(&json!({ "ok": false, "error": err }))
                    .unwrap_or_else(|_| b"{}".to_vec());
                write_http(&mut stream, "400 Bad Request", "application/json; charset=utf-8", &bytes);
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

    write_http(&mut stream, "404 Not Found", "text/plain; charset=utf-8", b"Not Found");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::InputEvent;

    #[test]
    fn mcp_tools_update_snapshot_and_validate() {
        let st = BridgeState::new();

        // say
        let say = st
            .handle_mcp_tool(
                None,
                "pet_say",
                &json!({ "text": "测试全绿啦！", "tone": "success", "sender": "Claude" }),
            )
            .unwrap();
        assert_eq!(say["ok"], true);
        assert_eq!(st.snapshot_json()["lastBubble"]["text"], "测试全绿啦！");

        // react
        let react = st
            .handle_mcp_tool(None, "pet_react", &json!({ "action": "celebrate" }))
            .unwrap();
        assert_eq!(react["reaction"], "celebrate");
        assert!(st.handle_mcp_tool(None, "pet_react", &json!({ "action": "unknown" })).is_err());

        // set_ai_progress -> waiting -> done -> idle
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
        assert_eq!(st.snapshot_json()["aiStatuses"].as_array().unwrap().len(), 0);

        // switch_skin
        st.handle_mcp_tool(None, "switch_skin", &json!({ "skin": "doll" }))
            .unwrap();
        assert_eq!(st.snapshot_json()["skin"], "doll");
        assert!(st.handle_mcp_tool(None, "switch_skin", &json!({ "skin": "bad" })).is_err());

        // set_privacy_shield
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
        let state = BridgeState::new();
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
        let state = BridgeState::new();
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
        // A worker may process a private press after the user has turned privacy off.
        let queued = Instant::now() - Duration::from_millis(1);
        state.set_privacy(None, false);
        rx.try_recv().unwrap();
        edge("keydown", 161, queued, "");
        edge("keyup", 161, Instant::now(), "");
        // A public right Shift cannot authorize the release of a private left Shift.
        edge("keydown", 161, Instant::now(), "shift");
        edge("keyup", 160, Instant::now(), "");
        edge("keyup", 161, Instant::now(), "shift");
        edge("keydown", 160, Instant::now(), "shift");
        edge("keyup", 160, Instant::now(), "shift");
    }

    #[test]
    fn bridge_credentials_are_scoped_and_obs_survives_restart() {
        let dir = tempfile::tempdir().unwrap();
        let access = initialize_access(dir.path(), DEFAULT_PORT).unwrap();
        let next = initialize_access(dir.path(), DEFAULT_PORT).unwrap();
        assert_eq!(access.obs, next.obs);
        assert_ne!(access.mcp, next.mcp);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            for name in ["obs.key", "mcp.json", "mcp.curl"] {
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
        let state = Arc::new(BridgeState::new());
        let dir = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        state.port.store(addr.port(), Ordering::Relaxed);
        let access = initialize_access(dir.path(), addr.port()).unwrap();
        let token = access.mcp.clone();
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
    fn obs_url_opens_a_live_stream_with_redacted_key_events() {
        let dir = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        let state = Arc::new(BridgeState::new());
        state.port.store(addr.port(), Ordering::Relaxed);
        assert!(state.access.set(initialize_access(dir.path(), addr.port()).unwrap()).is_ok());
        state.set_privacy(None, true);
        let url = state.obs_url().unwrap();
        let (_, key) = url.split_once("#key=").unwrap();
        let shared = state.clone();
        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            handle_connection(None, &shared, stream);
        });
        let mut client = TcpStream::connect(addr).unwrap();
        client.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        write!(client, "GET /events?key={key} HTTP/1.1\r\nHost: {addr}\r\nOrigin: http://{addr}\r\n\r\n").unwrap();
        let mut reader = BufReader::new(client);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert!(line.starts_with("HTTP/1.1 200 "));
        loop {
            line.clear();
            assert!(reader.read_line(&mut line).unwrap() > 0);
            if line.starts_with("data: ") { break; }
        }
        assert!(line.contains("\"snapshot\"") && !line.contains(key));
        state.broadcast_input(&InputEvent::key("keydown", "fixture-key"), Some((1, Instant::now())));
        line.clear();
        reader.read_line(&mut line).unwrap(); // SSE packet separator
        line.clear();
        reader.read_line(&mut line).unwrap();
        let event: Value = serde_json::from_str(line.strip_prefix("data: ").unwrap()).unwrap();
        assert_eq!(event["payload"], json!({ "kind": "keydown", "label": "" }));
        state.sse_clients.lock().unwrap().clear();
        server.join().unwrap();
    }

    #[test]
    fn lagging_client_reconnects_to_current_shield_state() {
        let state = BridgeState::new();
        let (slow, queue) = sync_channel(1);
        state.sse_clients.lock().unwrap().push(slow);
        let (_, healthy) = state.subscribe().unwrap();
        state.broadcast_input(&InputEvent::key("keydown", "space"), Some((32, Instant::now())));
        state.set_system_shield(None, true);
        assert!(queue.recv().unwrap().contains("keydown"));
        assert!(matches!(queue.try_recv(), Err(std::sync::mpsc::TryRecvError::Disconnected)));
        assert!(healthy.recv().unwrap().contains("keydown"));
        assert!(healthy.recv().unwrap().contains(r#""active":true"#));
        let (snapshot, resumed) = state.subscribe().unwrap();
        assert_eq!(snapshot["shield"], true);
        state.broadcast_input(&InputEvent::key("keyup", "space"), Some((32, Instant::now())));
        assert!(resumed.try_recv().is_err());
        state.set_system_shield(None, false);
        assert!(resumed.recv().unwrap().contains(r#""active":false"#));
    }

    #[test]
    fn shield_blocks_keyboard_sse_broadcast() {
        let st = BridgeState::new();
        let (tx, rx) = sync_channel::<String>(8);
        st.sse_clients.lock().unwrap().push(tx);

        st.set_system_shield(None, true);
        let msg1 = rx.recv().unwrap();
        assert!(msg1.contains("\"shield\""));

        // 密码框输入保护激活时，按键不得通过 SSE 广播出去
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
        let st = BridgeState::new();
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
        let st = BridgeState::new();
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
