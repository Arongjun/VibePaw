// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 本地极简 HTTP + SSE 桥接服务：
//! - `GET /obs`：OBS 零抠像透明浏览器源（纯前端复刻主窗口并实时镜像输入/皮肤/隐私护盾/AI状态/MCP气泡）
//! - `GET /events`：SSE 实时事件流
//! - `GET /api/state`：查询宠物当前完整状态
//! - `POST /api/mcp`：供 `vibepaw --mcp` 或外部脚本直接驱动桌宠气泡、动作、AI 进度与换肤

use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

pub const DEFAULT_PORT: u16 = 27520;
const PORT_SPAN: u16 = 6; // 27520..=27525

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
    pub theme: Option<Value>,
    pub custom_pet: Option<Value>,
    pub ai_statuses: Vec<Value>,
    pub custom_ai: HashMap<String, Value>,
    pub last_bubble: Option<Value>,
}

pub struct BridgeState {
    port: AtomicU16,
    shield_active: AtomicBool,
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
            snapshot: Mutex::new(BridgeSnapshot {
                skin: "capybara".to_string(),
                show_keyboard: true,
                privacy: false,
                shield: false,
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

    pub fn obs_url(&self) -> String {
        format!("http://127.0.0.1:{}/obs", self.port())
    }

    pub fn is_shield_active(&self) -> bool {
        self.shield_active.load(Ordering::Relaxed)
    }

    pub fn set_shield(&self, app: Option<&AppHandle>, active: bool) {
        let prev = self.shield_active.swap(active, Ordering::Relaxed);
        if let Ok(mut snap) = self.snapshot.lock() {
            snap.shield = active;
        }
        if prev != active {
            if let Some(app) = app {
                let _ = app.emit("pet-privacy-shield", json!({ "active": active }));
            }
            self.broadcast_sse(&json!({ "type": "shield", "active": active }));
        }
    }

    pub fn broadcast_input(&self, ev: &crate::keys::InputEvent) {
        if ev.kind != "ready" && !ev.label.is_empty() && self.is_shield_active() {
            return;
        }
        if let Ok(payload) = serde_json::to_value(ev) {
            self.broadcast_sse(&json!({ "type": "input", "payload": payload }));
        }
    }

    pub fn broadcast_pointer(&self, x: f64, y: f64) {
        self.broadcast_sse(&json!({ "type": "pointer", "payload": { "x": x, "y": y } }));
    }

    pub fn update_ui_state(
        &self,
        skin: &str,
        show_keyboard: bool,
        privacy: bool,
        theme: Option<Value>,
        custom_pet: Option<Value>,
    ) {
        if let Ok(mut snap) = self.snapshot.lock() {
            snap.skin = skin.to_string();
            snap.show_keyboard = show_keyboard;
            snap.privacy = privacy;
            snap.theme = theme.clone();
            snap.custom_pet = custom_pet.clone();
        }
        self.broadcast_sse(&json!({
            "type": "config",
            "skin": skin,
            "showKeyboard": show_keyboard,
            "privacy": privacy,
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
        let merged = merge_statuses(&snap.ai_statuses, &snap.custom_ai);
        json!({
            "ok": true,
            "skin": snap.skin,
            "showKeyboard": snap.show_keyboard,
            "privacy": snap.privacy,
            "shield": snap.shield,
            "theme": snap.theme,
            "customPet": snap.custom_pet,
            "obsUrl": self.obs_url(),
            "aiStatuses": merged,
            "lastBubble": snap.last_bubble,
        })
    }

    fn broadcast_sse(&self, msg: &Value) {
        let Ok(text) = serde_json::to_string(msg) else {
            return;
        };
        let Ok(mut clients) = self.sse_clients.lock() else {
            return;
        };
        if clients.is_empty() {
            return;
        }
        let mut alive = Vec::with_capacity(clients.len());
        for tx in clients.drain(..) {
            match tx.try_send(text.clone()) {
                Ok(()) | Err(std::sync::mpsc::TrySendError::Full(_)) => alive.push(tx),
                Err(std::sync::mpsc::TrySendError::Disconnected(_)) => {}
            }
        }
        *clients = alive;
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
                    .ok_or_else(|| "skin is required (dimo|cat|snow|doll|usagi|hellokitty|rilakkuma|capybara)".to_string())?;
                if !matches!(skin, "dimo" | "cat" | "snow" | "doll" | "usagi" | "hellokitty" | "rilakkuma" | "capybara") {
                    return Err(format!("unknown skin: {skin}"));
                }
                let (show_keyboard, privacy) = if let Ok(mut snap) = self.snapshot.lock() {
                    snap.skin = skin.to_string();
                    (snap.show_keyboard, snap.privacy)
                } else {
                    (true, false)
                };
                if let Some(app) = app {
                    let _ = app.emit("pet-command", format!("skin:{skin}"));
                }
                self.broadcast_sse(&json!({
                    "type": "config",
                    "skin": skin,
                    "showKeyboard": show_keyboard,
                    "privacy": privacy,
                }));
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
                    let (skin, show_keyboard) = if let Ok(mut snap) = self.snapshot.lock() {
                        snap.privacy = enabled;
                        (snap.skin.clone(), snap.show_keyboard)
                    } else {
                        ("capybara".to_string(), true)
                    };
                    let payload = json!({ "action": "set_privacy", "enabled": enabled });
                    if let Some(app) = app {
                        let _ = app.emit("pet-mcp", &payload);
                    }
                    self.broadcast_sse(&json!({
                        "type": "config",
                        "skin": skin,
                        "showKeyboard": show_keyboard,
                        "privacy": enabled,
                    }));
                } else {
                    self.set_shield(app, enabled);
                }
                Ok(json!({ "ok": true, "mode": mode, "enabled": enabled }))
            }
            "get_ai_quotas" => Ok(crate::ai_quota::get_local_quota_summary_json()),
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

fn read_http_request(stream: &mut TcpStream) -> Option<(String, String, Vec<u8>)> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let cloned = stream.try_clone().ok()?;
    let mut reader = BufReader::new(cloned);
    let mut req_line = String::new();
    if reader.read_line(&mut req_line).ok()? == 0 {
        return None;
    }
    let mut parts = req_line.trim_end_matches(&['\r', '\n'][..]).split_whitespace();
    let method = parts.next()?.to_uppercase();
    let target = parts.next()?.to_string();

    let mut content_len = 0usize;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).ok()? == 0 {
            break;
        }
        let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                content_len = v.trim().parse::<usize>().unwrap_or(0).min(256 * 1024);
            }
        }
    }

    let mut body = vec![0u8; content_len];
    if content_len > 0 && reader.read_exact(&mut body).is_err() {
        return None;
    }
    Some((method, target, body))
}

fn write_http(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8]) {
    let hdr = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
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
    if clean.is_empty() || clean.contains("..") || clean.contains('\\') {
        return None;
    }
    if let Some(app) = app {
        if let Some(asset) = app.asset_resolver().get(clean.to_string()) {
            return Some((asset.bytes.to_vec(), mime_for(clean)));
        }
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
    let Some((method, target, body)) = read_http_request(&mut stream) else {
        return;
    };
    let path = target.split('?').next().unwrap_or("/");

    if method == "OPTIONS" {
        write_http(&mut stream, "204 No Content", "text/plain; charset=utf-8", b"");
        return;
    }

    if method == "GET" && path == "/events" {
        let (tx, rx) = sync_channel::<String>(128);
        if let Ok(mut clients) = state.sse_clients.lock() {
            clients.push(tx);
        }
        let hdr = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nCache-Control: no-cache\r\nAccess-Control-Allow-Origin: *\r\nConnection: keep-alive\r\n\r\n";
        if stream.write_all(hdr.as_bytes()).is_err() {
            return;
        }
        let init = json!({ "type": "snapshot", "payload": state.snapshot_json() });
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
        let bytes = serde_json::to_vec(&crate::ai_quota::get_local_quota_summary_json())
            .unwrap_or_else(|_| b"{}".to_vec());
        write_http(&mut stream, "200 OK", "application/json; charset=utf-8", &bytes);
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
    fn shield_blocks_keyboard_sse_broadcast() {
        let st = BridgeState::new();
        let (tx, rx) = sync_channel::<String>(8);
        st.sse_clients.lock().unwrap().push(tx);

        st.set_shield(None, true);
        let msg1 = rx.recv().unwrap();
        assert!(msg1.contains("\"shield\""));

        // 密码框输入保护激活时，按键不得通过 SSE 广播出去
        st.broadcast_input(&crate::keys::InputEvent::key("keydown", "a"));
        assert!(rx.try_recv().is_err());

        st.set_shield(None, false);
        let _ = rx.recv().unwrap();
        st.broadcast_input(&crate::keys::InputEvent::key("keydown", "a"));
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
        st.update_ui_state("custom", true, false, Some(theme.clone()), Some(pet.clone()));
        assert_eq!(st.snapshot_json()["theme"], theme);
        assert_eq!(st.snapshot_json()["customPet"], pet);
        let msg = rx.recv().unwrap();
        assert!(msg.contains("Cyber Neon") && msg.contains("Demo Shiba"));

        st.update_ui_state("dimo", true, false, None, None);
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
