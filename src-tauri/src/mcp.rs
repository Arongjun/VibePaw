// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! VibePaw MCP Server（Model Context Protocol JSON-RPC 2.0 Stdio 模式）：
//! 用法：`vibepaw --mcp`（可配合 `VIBEPAW_PORT` 指定端口，默认自动探测 `27520..=27525`）
//! - 通过本机回环 HTTP Bridge (`POST /api/mcp`) 驱动运行中的 VibePaw 桌宠：
//!   原有 7 个互动工具 + 新增 7 个 3D 捏宠与热切工具
//! - 当桌面端未运行时，Stdio 进程可直接离线响应只读工具：
//!   `get_pet_schema`、`validate_blueprint`、`list_pets`、`export_pet`（读取 `~/.config/vibepaw/custom-pets.json`）

use serde_json::{json, Value};
use std::io::{self, BufRead, Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::time::Duration;

use crate::custom_pets;
use crate::safe_fs;

/// 仅面向捏宠与安全查询的 7 个工具定义（供 HTTP MCP `POST /mcp` 与 Stdio MCP 共享）。
pub(crate) fn agent_pet_tool_definitions() -> Value {
    json!([
        {
            "name": "get_pet_schema",
            "description": "Read the VibePaw v2 3D pet blueprint schema: all valid enums (including the 9 species at body.bodyArchetype), numeric ranges, 16 official basePresets, 10 curated palettePresets, 6 quick block stamps, 6 block anchors, and a declarative valid example.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "validate_blueprint",
            "description": "Validate and sanitize a VibePaw v2 3D pet blueprint JSON (enforces 16 KiB limit, prototype-pollution protection, strict #RRGGBB colors, enum & range checks) without applying it.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "blueprint": { "type": "object", "description": "VibePaw v2 pet blueprint object to validate." }
                },
                "required": ["blueprint"],
                "additionalProperties": false
            }
        },
        {
            "name": "preview_or_apply_pet",
            "description": "Preview (temporary, auto-reverts after preview_seconds; DEFAULT) or apply (persist to custom-pets.json) a validated VibePaw v2 3D pet blueprint. Preview never writes to disk; 'apply' on a NEW pet persists directly as a new library entry (no undo snapshot), while overwriting an existing pet (same id or same name+author) returns status='pending_confirmation' with a pending_id and only writes after the user confirms on the desktop main window (180s TTL; the confirmed overwrite keeps an undo snapshot). A full library (48 pets) rejects new pets with 'library_full'.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "blueprint": { "type": "object", "description": "VibePaw v2 pet blueprint JSON object." },
                    "mode": { "type": "string", "enum": ["preview", "apply"], "default": "preview", "description": "'preview' (default) shows temporarily without saving; 'apply' persists and activates on desktop — existing pets require desktop confirmation first." },
                    "preview_seconds": { "type": "integer", "minimum": 5, "maximum": 60, "default": 15, "description": "Auto-revert duration in seconds when mode='preview'." }
                },
                "required": ["blueprint"],
                "additionalProperties": false
            }
        },
        {
            "name": "patch_custom_pet",
            "description": "Incrementally update whitelisted fields (name, author, basePreset, palettePreset, stamps, body, bodyArchetype, colors, parts, blocks, keyboard) of an existing custom pet. Set the species via body.bodyArchetype or a bodyArchetype shortcut. Never writes directly: returns status='pending_confirmation' with a pending_id and only applies atomically after the user confirms on the desktop main window (180s TTL; the confirmed patch keeps an undo snapshot).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "Target custom pet ID (or 'custom:<id>'). Omit to patch the currently active custom pet." },
                    "patch": { "type": "object", "description": "Partial whitelisted blueprint fields to merge." }
                },
                "required": ["patch"],
                "additionalProperties": false
            }
        },
        {
            "name": "list_pets",
            "description": "List all 7 built-in 3D desktop pets and all saved custom pets in custom-pets.json, plus the currently active pet.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "switch_pet",
            "description": "Hot-switch the active desktop 3D pet to any built-in skin (e.g. 'capybara', 'cat') or saved custom pet ('custom:<id>' or '<id>').",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "Built-in skin ID or custom pet ID ('custom:<id>' or '<id>')." }
                },
                "required": ["id"],
                "additionalProperties": false
            }
        },
        {
            "name": "export_pet",
            "description": "Export a saved custom pet as normalized VibePaw v2 JSON along with its vibepaw.app/workshop#pet=vp1... share URL (read-only, never writes files).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "Saved custom pet ID ('custom:<id>' or '<id>')." }
                },
                "required": ["id"],
                "additionalProperties": false
            }
        }
    ])
}

fn tool_definitions() -> Value {
    let mut list = vec![
        json!({
            "name": "get_pet_state",
            "description": "Read current VibePaw desktop pet state (active skin, keyboard visibility, privacy/password shield status, AI tool statuses, and last speech bubble).",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        }),
        json!({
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
        }),
        json!({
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
        }),
        json!({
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
        }),
        json!({
            "name": "switch_skin",
            "description": "Switch the active desktop character skin, including the original 3D skins and the independent 2D Xiaohei black cat.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "skin": { "type": "string", "enum": ["dimo", "cat", "xiaohei2d", "naiwa", "usagi", "hellokitty", "rilakkuma", "capybara"], "description": "Skin ID: dimo, cat (original 3D Black Cat), xiaohei2d (independent 2D Black Cat), naiwa (Santa Naiwa; replaces the retired Hoodie Doll), usagi (Chiikawa Usagi), hellokitty (Hello Kitty), rilakkuma (Rilakkuma), or capybara (Capybara Lulu)." }
                },
                "required": ["skin"],
                "additionalProperties": false
            }
        }),
        json!({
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
        }),
        json!({
            "name": "get_ai_quotas",
            "description": "Read pure-local sanitized AI subscription quotas, reset countdowns, reset card timers, and today's recommended subscription planner (no reverse proxy; masked account labels).",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        }),
    ];
    if let Some(pet_tools) = agent_pet_tool_definitions().as_array() {
        list.extend(pet_tools.iter().cloned());
    }
    Value::Array(list)
}

/// 离线回退：当桌面端未运行时，Stdio 进程可直接响应 4 个只读捏宠工具。
pub(crate) fn handle_offline_readonly_tool(
    tool: &str,
    args: &Value,
    store_path: Option<&Path>,
) -> Option<Result<Value, String>> {
    match tool {
        "get_pet_schema" => {
            let mut schema = custom_pets::get_pet_schema_json();
            if let Some(obj) = schema.as_object_mut() {
                obj.insert("ok".to_string(), Value::Bool(true));
                obj.insert("offline".to_string(), Value::Bool(true));
            }
            Some(Ok(schema))
        }
        "validate_blueprint" => {
            let target = args.get("blueprint").unwrap_or(args);
            let res = custom_pets::validate_blueprint_value(target);
            Some(Ok(json!({
                "ok": true,
                "offline": true,
                "valid": res.valid,
                "errors": res.errors,
                "warnings": res.warnings,
                "normalized": res.normalized,
                "byte_size": res.byte_size,
            })))
        }
        "list_pets" => {
            let path = store_path
                .map(Path::to_path_buf)
                .or_else(|| custom_pets::default_store_path().ok());
            let file = path
                .as_deref()
                .and_then(|p| custom_pets::load_store_from_path(p).ok())
                .unwrap_or_default();
            let builtin: Vec<Value> = custom_pets::BUILTIN_SKINS
                .iter()
                .map(|(id, name, name_en)| {
                    json!({ "id": id, "name": name, "nameEn": name_en, "kind": "builtin" })
                })
                .collect();
            let custom: Vec<Value> = file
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
            Some(Ok(json!({
                "ok": true,
                "offline": true,
                "active": {
                    "skin": if file.active_custom_pet_id.is_some() { "custom" } else { "capybara" },
                    "custom_pet_id": file.active_custom_pet_id,
                },
                "builtin": builtin,
                "custom": custom,
                "total_custom_pets": custom.len(),
                "revision": file.revision,
            })))
        }
        "export_pet" => {
            let Some(raw_id) = args
                .get("id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return Some(Err("id 必填".to_string()));
            };
            let clean_id = raw_id.strip_prefix("custom:").unwrap_or(raw_id);
            let path = store_path
                .map(Path::to_path_buf)
                .or_else(|| custom_pets::default_store_path().ok());
            let file = path
                .as_deref()
                .and_then(|p| custom_pets::load_store_from_path(p).ok())
                .unwrap_or_default();
            let Some(pet) = file
                .pets
                .into_iter()
                .find(|p| p.get("id").and_then(|v| v.as_str()) == Some(clean_id))
            else {
                return Some(Err(format!("未找到自创宠: {raw_id}")));
            };
            Some(Ok(json!({
                "ok": true,
                "offline": true,
                "revision": file.revision,
                "id": pet["id"],
                "name": pet["name"],
                "share_code": custom_pets::encode_pet_share_code(&pet),
                "share_url": custom_pets::build_workshop_share_url(&pet),
                "blueprint": custom_pets::serialize_export_blueprint(&pet),
            })))
        }
        _ => None,
    }
}

fn call_bridge(tool: &str, args: &Value) -> Result<Value, String> {
    let files = match crate::bridge::bridge_dir() {
        Ok(dir) => {
            if let Ok(raw) = std::env::var("VIBEPAW_PORT") {
                let port = raw
                    .trim()
                    .parse::<u16>()
                    .map_err(|_| "invalid VIBEPAW_PORT")?;
                vec![dir.join(format!("mcp-{port}.json"))]
            } else {
                let mut files = vec![dir.join("mcp.json")];
                files.extend(
                    crate::bridge::candidate_ports()
                        .iter()
                        .map(|port| dir.join(format!("mcp-{port}.json"))),
                );
                files
            }
        }
        Err(_) => Vec::new(),
    };
    match call_bridge_at(&files, tool, args) {
        Ok(val) => Ok(val),
        Err(err) => {
            if let Some(offline_res) = handle_offline_readonly_tool(tool, args, None) {
                return offline_res;
            }
            Err(err)
        }
    }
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
            let raw = safe_fs::read_file_no_symlink(path, 16 * 1024).ok()??;
            let endpoint: crate::bridge::McpEndpoint = serde_json::from_slice(&raw).ok()?;
            let token = uuid::Uuid::parse_str(&endpoint.token).ok()?.simple();
            let addr = std::net::SocketAddr::from(([127, 0, 0, 1], endpoint.port));
            let stream = TcpStream::connect_timeout(&addr, Duration::from_millis(350)).ok()?;
            Some((stream, endpoint.port, token))
        })
        .ok_or("VibePaw 桌面端当前未运行：请先启动 VibePaw 以执行写入/热切换操作（只读查询与蓝图校验支持离线使用）")?;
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
        "initialize" => {
            let requested = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .unwrap_or("2024-11-05");
            let negotiated = match requested {
                "2025-03-26" => "2025-03-26",
                _ => "2024-11-05",
            };
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": negotiated,
                    "capabilities": { "tools": {} },
                    "serverInfo": {
                        "name": "vibepaw",
                        "version": env!("CARGO_PKG_VERSION"),
                    }
                }
            })
        }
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
        assert_eq!(tools.len(), 14);
        let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
        for expected in [
            "pet_say",
            "pet_react",
            "set_ai_progress",
            "switch_skin",
            "set_privacy_shield",
            "get_pet_state",
            "get_ai_quotas",
            "get_pet_schema",
            "validate_blueprint",
            "preview_or_apply_pet",
            "patch_custom_pet",
            "list_pets",
            "switch_pet",
            "export_pet",
        ] {
            assert!(names.contains(&expected), "missing {expected}");
        }
    }

    #[test]
    fn jsonrpc_tools_call_and_errors() {
        let dir = tempfile::tempdir().unwrap();
        let store = std::sync::Arc::new(custom_pets::CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        ));
        let st = crate::bridge::BridgeState::with_custom_pets(store);
        let call = handle_jsonrpc_line_with(
            r#"{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"pet_say","arguments":{"text":"Hello VibePaw"}}}"#,
            |tool, args| st.handle_mcp_tool(None, tool, args),
        )
        .unwrap();
        assert_eq!(call["result"]["isError"], false);
        assert!(call["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Hello VibePaw"));

        let missing =
            handle_jsonrpc_line(r#"{"jsonrpc":"2.0","id":4,"method":"unknown/op"}"#).unwrap();
        assert_eq!(missing["error"]["code"], -32601);

        let parse_err = handle_jsonrpc_line("{bad json").unwrap();
        assert_eq!(parse_err["error"]["code"], -32700);
    }

    #[test]
    fn stdio_offline_handles_readonly_pet_tools_and_reads_custom_pets_file() {
        let dir = tempfile::tempdir().unwrap();
        let store_path = dir.path().join("custom-pets.json");
        let store = custom_pets::CustomPetsStore::open_at(store_path.clone());
        store
            .insert_new_pet_only(&json!({
                "id": "offline-cat",
                "name": "离线小猫",
                "author": "Tester",
                "body": { "archetype": "cat" },
                "colors": { "primary": "#f7c873" },
                "parts": { "ears": "cat" }
            }))
            .unwrap();

        let schema = handle_offline_readonly_tool("get_pet_schema", &json!({}), Some(&store_path))
            .unwrap()
            .unwrap();
        assert_eq!(schema["offline"], true);
        assert!(schema["enums"]["archetypes"].is_array());
        assert_eq!(schema["enums"]["bodyArchetypes"], json!(custom_pets::BODY_ARCHETYPES));
        assert_eq!(schema["fields"]["body.bodyArchetype"]["default"], "cat");

        let val = handle_offline_readonly_tool(
            "validate_blueprint",
            &json!({ "blueprint": { "name": "萌宠", "body": { "archetype": "chubby" } } }),
            Some(&store_path),
        )
        .unwrap()
        .unwrap();
        assert_eq!(val["valid"], true);

        let list = handle_offline_readonly_tool("list_pets", &json!({}), Some(&store_path))
            .unwrap()
            .unwrap();
        assert_eq!(list["total_custom_pets"], 1);
        assert_eq!(list["revision"], 1);

        let exp = handle_offline_readonly_tool(
            "export_pet",
            &json!({ "id": "offline-cat" }),
            Some(&store_path),
        )
        .unwrap()
        .unwrap();
        assert!(exp["share_url"]
            .as_str()
            .unwrap()
            .starts_with("https://vibepaw.app/workshop#pet=vp1."));

        // 写入类工具不支持离线静默成功
        assert!(handle_offline_readonly_tool("switch_pet", &json!({ "id": "cat" }), Some(&store_path)).is_none());
    }
}
