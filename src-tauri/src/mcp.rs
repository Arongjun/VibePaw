// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! VibePaw MCP Server（Model Context Protocol JSON-RPC 2.0 Stdio 模式）：
//! 用法：`vibepaw --mcp`（可配合 `VIBEPAW_PORT` 指定端口，默认自动探测 `27520..=27525`）
//! 通过本机回环 HTTP Bridge (`POST /api/mcp`) 驱动运行中的 VibePaw 桌宠：
//! 让 Claude Code、Devin、Cursor、Codex、DeepSeek Harness 等 AI 工具主动说话、表情互动、汇报进度。

use serde_json::{json, Value};
use std::io::{self, BufRead, Read, Write};
use std::net::TcpStream;
use std::time::Duration;

fn tool_definitions() -> Value {
    json!([
        {
            "name": "get_pet_state",
            "description": "Read current VibePaw desktop pet state (active skin, keyboard visibility, privacy/password shield status, OBS overlay URL, AI tool statuses, and last speech bubble).",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "pet_say",
            "description": "Show a crisp floating speech bubble above the VibePaw 3D pet. Ideal for short coding progress summaries, test results, or friendly check-ins.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "text": { "type": "string", "description": "Short message text to display (max 160 chars)." },
                    "tone": { "type": "string", "enum": ["info", "success", "warn", "cheer"], "description": "Visual accent tone of the bubble." },
                    "duration_ms": { "type": "integer", "minimum": 1500, "maximum": 15000, "description": "How long to display the bubble in milliseconds." },
                    "sender": { "type": "string", "description": "Optional agent badge label, e.g. 'Claude Code' or 'Devin'." }
                },
                "required": ["text"],
                "additionalProperties": false
            }
        },
        {
            "name": "pet_react",
            "description": "Trigger an expressive 3D animation on the pet (jump celebration, paw wave, head-pat happy smile, grumpy puff, 360 spin, ear twitch, or tail flick) with an optional speech bubble.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": ["celebrate", "wave", "happy", "grumpy", "pet", "jump", "spin", "ear_twitch", "tail_flick"],
                        "description": "Animation to play on the active 3D character."
                    },
                    "message": { "type": "string", "description": "Optional floating speech bubble message accompanying the reaction." },
                    "sender": { "type": "string", "description": "Optional agent badge label." }
                },
                "required": ["action"],
                "additionalProperties": false
            }
        },
        {
            "name": "set_ai_progress",
            "description": "Publish live AI agent task status directly to VibePaw's pill bar and 3D reactions ('waiting' makes the pet wave its paw; 'done' triggers celebration jump + hearts; 'idle' clears it).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "Stable tool/agent identifier slug, e.g. 'claude' or 'custom-agent'." },
                    "name": { "type": "string", "description": "Display name shown in the status pill." },
                    "state": { "type": "string", "enum": ["working", "waiting", "done", "idle"], "description": "Task lifecycle state." },
                    "detail": { "type": "string", "description": "Short task summary or confirmation prompt." },
                    "say": { "type": "string", "description": "Optional speech bubble shown at the same time." }
                },
                "required": ["id", "state"],
                "additionalProperties": false
            }
        },
        {
            "name": "switch_skin",
            "description": "Switch the active 3D desktop character skin.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "skin": { "type": "string", "enum": ["dimo", "cat", "doll", "usagi", "hellokitty", "rilakkuma", "capybara"], "description": "Skin ID: dimo, cat (Black Cat), doll (Hoodie Doll), usagi (Chiikawa Usagi), hellokitty (Hello Kitty), rilakkuma (Rilakkuma), or capybara (Capybara Lulu)." }
                },
                "required": ["skin"],
                "additionalProperties": false
            }
        },
        {
            "name": "set_privacy_shield",
            "description": "Toggle password eye-cover shield ('shield') or privacy redaction mode ('privacy') on VibePaw.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "enabled": { "type": "boolean" },
                    "mode": { "type": "string", "enum": ["shield", "privacy"], "default": "shield" }
                },
                "required": ["enabled"],
                "additionalProperties": false
            }
        },
        {
            "name": "get_ai_quotas",
            "description": "Read pure-local sanitized AI subscription quotas, reset countdowns, reset card timers, and today's recommended subscription planner (no reverse proxy; masked account labels).",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        }
    ])
}

fn call_bridge(tool: &str, args: &Value) -> Result<Value, String> {
    let dir = crate::bridge::bridge_dir().map_err(|e| e.to_string())?;
    let files = if let Ok(raw) = std::env::var("VIBEPAW_PORT") {
        let port = raw
            .trim()
            .parse::<u16>()
            .map_err(|_| "invalid VIBEPAW_PORT")?;
        vec![dir.join(format!("mcp-{port}.json"))]
    } else {
        let mut files = vec![dir.join("mcp.json")];
        // The most recently started instance may have closed while another is still running.
        files.extend(
            crate::bridge::candidate_ports()
                .iter()
                .map(|port| dir.join(format!("mcp-{port}.json"))),
        );
        files
    };
    call_bridge_at(&files, tool, args)
}

pub(crate) fn call_bridge_at(
    files: &[std::path::PathBuf],
    tool: &str,
    args: &Value,
) -> Result<Value, String> {
    let body = serde_json::to_vec(&json!({ "tool": tool, "args": args }))
        .map_err(|e| format!("serialize failed: {e}"))?;
    let (mut stream, port, token) = files
        .iter()
        .find_map(|path| {
            let raw = std::fs::read(path).ok()?;
            let endpoint: crate::bridge::McpEndpoint = serde_json::from_slice(&raw).ok()?;
            let token = uuid::Uuid::parse_str(&endpoint.token).ok()?.simple();
            let addr = std::net::SocketAddr::from(([127, 0, 0, 1], endpoint.port));
            let stream = TcpStream::connect_timeout(&addr, Duration::from_millis(350)).ok()?;
            Some((stream, endpoint.port, token))
        })
        .ok_or("Launch VibePaw to initialize its local bridge")?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let req = format!(
        "POST /api/mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    if stream.write_all(req.as_bytes()).is_err() || stream.write_all(&body).is_err() {
        return Err(format!("failed writing to VibePaw bridge on port {port}"));
    }
    let _ = stream.flush();

    let mut raw = Vec::new();
    if stream.read_to_end(&mut raw).is_err() || raw.is_empty() {
        return Err(format!("empty response from VibePaw bridge on port {port}"));
    }
    let text = String::from_utf8_lossy(&raw);
    let Some((head, resp_body)) = text.split_once("\r\n\r\n") else {
        return Err("malformed HTTP response".to_string());
    };
    let parsed: Value = serde_json::from_str(resp_body.trim())
        .map_err(|e| format!("invalid JSON response from bridge: {e}"))?;
    if head
        .lines()
        .next()
        .is_some_and(|line| line.starts_with("HTTP/1.1 200 "))
    {
        return Ok(parsed);
    }
    let err_msg = parsed
        .get("error")
        .and_then(|v| v.as_str())
        .unwrap_or("bridge tool error")
        .to_string();
    Err(err_msg)
}

pub fn handle_jsonrpc_line(line: &str) -> Option<Value> {
    handle_jsonrpc_line_with(line, call_bridge)
}

fn handle_jsonrpc_line_with<F>(line: &str, caller: F) -> Option<Value>
where
    F: Fn(&str, &Value) -> Result<Value, String>,
{
    let req: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(e) => {
            return Some(json!({
                "jsonrpc": "2.0",
                "id": Value::Null,
                "error": { "code": -32700, "message": format!("Parse error: {e}") }
            }));
        }
    };

    let id = req.get("id").cloned();
    let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

    if id.is_none() || method.starts_with("notifications/") {
        return None;
    }
    let id = id.unwrap();

    let resp = match method {
        "initialize" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": { "tools": {} },
                "serverInfo": {
                    "name": "vibepaw",
                    "version": env!("CARGO_PKG_VERSION"),
                }
            }
        }),
        "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
        "tools/list" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": { "tools": tool_definitions() }
        }),
        "tools/call" => {
            let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            if name.is_empty() {
                json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": { "code": -32602, "message": "Missing tool name" }
                })
            } else {
                match caller(name, &args) {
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
                }
            }
        }
        _ => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32601, "message": format!("Method not found: {method}") }
        }),
    };

    Some(resp)
}

pub fn run_stdio() {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = io::BufWriter::new(stdout.lock());
    for line in stdin.lock().lines().map_while(Result::ok) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(resp) = handle_jsonrpc_line(trimmed) {
            if let Ok(text) = serde_json::to_string(&resp) {
                if writeln!(out, "{text}").is_err() || out.flush().is_err() {
                    break;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jsonrpc_initialize_and_tools_list() {
        let init = handle_jsonrpc_line(r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#)
            .unwrap();
        assert_eq!(init["result"]["serverInfo"]["name"], "vibepaw");

        assert!(handle_jsonrpc_line(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).is_none());

        let ping = handle_jsonrpc_line(r#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#).unwrap();
        assert_eq!(ping["id"], 2);

        let list = handle_jsonrpc_line(r#"{"jsonrpc":"2.0","id":3,"method":"tools/list"}"#).unwrap();
        let tools = list["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 7);
        let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert!(names.contains(&"pet_say"));
        assert!(names.contains(&"pet_react"));
        assert!(names.contains(&"set_ai_progress"));
        assert!(names.contains(&"switch_skin"));
        assert!(names.contains(&"set_privacy_shield"));
        assert!(names.contains(&"get_pet_state"));
        assert!(names.contains(&"get_ai_quotas"));
    }

    #[test]
    fn jsonrpc_tools_call_and_errors() {
        let st = crate::bridge::BridgeState::new();
        let call = handle_jsonrpc_line_with(
            r#"{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"pet_say","arguments":{"text":"Hello VibePaw"}}}"#,
            |tool, args| st.handle_mcp_tool(None, tool, args),
        )
        .unwrap();
        assert_eq!(call["result"]["isError"], false);
        assert!(call["result"]["content"][0]["text"].as_str().unwrap().contains("Hello VibePaw"));

        let missing = handle_jsonrpc_line(r#"{"jsonrpc":"2.0","id":4,"method":"unknown/op"}"#).unwrap();
        assert_eq!(missing["error"]["code"], -32601);

        let parse_err = handle_jsonrpc_line("{bad json").unwrap();
        assert_eq!(parse_err["error"]["code"], -32700);
    }
}
