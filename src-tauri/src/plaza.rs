// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! P2 — `api.vibepaw.app` 工坊广场客户端。
//!
//! 安全边界（与官网 SKILL/SECURITY 对齐）：
//! - `reqwest` rustls 固定 `https://api.vibepaw.app`，`redirect::Policy::none()`；
//! - 连接 3s / 总 4s 超时，响应体硬上限 24 KiB；
//! - 领养码严格 `^VP-[A-Z0-9]{6}$`，蓝图重走 `custom_pets` 全套 16 KiB + 白名单 + 恶意语料校验；
//! - 全部命令严格限定 `window.label() == "main"`；`publish_custom_pet_to_plaza` 绝不暴露给 MCP。

use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};

use crate::bridge;
use crate::custom_pets::{self, InsertNewPetError};

pub const API_BASE: &str = "https://api.vibepaw.app";
pub const MAX_RESPONSE_BYTES: usize = 24 * 1024;
const CONNECT_TIMEOUT_SECS: u64 = 3;
const TOTAL_TIMEOUT_SECS: u64 = 4;

/// 与前端 `^VP-[A-Z0-9]{6}$` 完全一致的领养码校验（不引入 regex 依赖）。
pub fn is_valid_plaza_code(code: &str) -> bool {
    let Some(rest) = code.strip_prefix("VP-") else {
        return false;
    };
    rest.len() == 6 && rest.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
}

/// 共享安全配置：禁止重定向、固定 UA、双超时。`https_only` 由调用方按需叠加
///（单测需要允许 http:// 本地环回服务器来行为验证 Policy::none()）。
fn client_builder(timeout_secs: u64) -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent(concat!("vibepaw-desktop/", env!("CARGO_PKG_VERSION")))
}

fn http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    client_builder(timeout_secs)
        .https_only(true)
        .build()
        .map_err(|e| format!("plaza_http_client: {e}"))
}

fn content_length_allowed(n: Option<u64>) -> bool {
    n.is_none_or(|n| n <= MAX_RESPONSE_BYTES as u64)
}

fn push_capped_chunk(buf: &mut Vec<u8>, chunk: &[u8]) -> Result<(), String> {
    if buf.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
        return Err("response_too_large".to_string());
    }
    buf.extend_from_slice(chunk);
    Ok(())
}

/// 硬限响应体 ≤ 24 KiB（流式累积，绝不整包读入内存）。
pub(crate) async fn read_capped_body(mut resp: reqwest::Response) -> Result<Vec<u8>, String> {
    if !content_length_allowed(resp.content_length()) {
        return Err("response_too_large".to_string());
    }
    let mut buf = Vec::with_capacity(8192);
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("plaza_body_read: {e}"))? {
        push_capped_chunk(&mut buf, &chunk)?;
    }
    Ok(buf)
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PlazaPetPreview {
    pub code: String,
    pub name: String,
    pub author: String,
    pub ai_agent: String,
    pub blueprint: Value,
    pub likes: i64,
    pub adopts: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlazaFetchResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pet: Option<PlazaPetPreview>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// 远端响应文档 → 本地校验后的预览：`pet.blueprint` 必须存在并通过 `custom_pets`
/// 全套严格校验（16 KiB / 白名单 / 恶意语料），`pet.code` 必须与请求码一致——
/// 绝不信任服务端已清洗。
fn parse_plaza_pet_doc(doc: &Value, requested_code: &str) -> Result<PlazaPetPreview, String> {
    let pet = doc.get("pet").cloned().unwrap_or(Value::Null);
    let blueprint = pet.get("blueprint").cloned().unwrap_or(Value::Null);
    if blueprint.is_null() {
        return Err("plaza_missing_blueprint".to_string());
    }
    let validation = custom_pets::validate_blueprint_value(&blueprint);
    if !validation.valid {
        return Err(format!(
            "blueprint_rejected: {}",
            validation.errors.join("; ")
        ));
    }
    let normalized = validation.normalized.unwrap_or(blueprint);
    let pet_code = pet
        .get("code")
        .and_then(|v| v.as_str())
        .unwrap_or(requested_code)
        .to_string();
    if pet_code != requested_code {
        return Err("plaza_code_mismatch".to_string());
    }
    Ok(PlazaPetPreview {
        code: pet_code,
        name: pet
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("广场作品")
            .to_string(),
        author: pet
            .get("author")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        ai_agent: pet
            .get("aiAgent")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        blueprint: normalized,
        likes: pet.get("likes").and_then(|v| v.as_i64()).unwrap_or(0),
        adopts: pet.get("adopts").and_then(|v| v.as_i64()).unwrap_or(0),
    })
}

/// `main` 专属：按 `VP-XXXXXX` 拉取广场作品，校验通过后返回供非模态预览确认条展示。
/// 绝不写盘——写盘只发生在用户点击确认后的 `adopt_plaza_pet`。
#[tauri::command]
pub async fn fetch_plaza_pet_by_code(
    window: tauri::WebviewWindow,
    code: String,
) -> Result<PlazaFetchResult, String> {
    crate::require_main_window(window.label(), "fetch_plaza_pet_by_code")?;
    let code = code.trim().to_ascii_uppercase();
    if !is_valid_plaza_code(&code) {
        return Err("invalid_code: 领养码须匹配 ^VP-[A-Z0-9]{6}$".to_string());
    }
    let client = http_client(TOTAL_TIMEOUT_SECS)?;
    let url = format!("{API_BASE}/api/v1/plaza/pets/{code}");
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("plaza_fetch_failed: {e}"))?;
    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(PlazaFetchResult {
            ok: false,
            pet: None,
            error: Some("not_found".to_string()),
        });
    }
    if !resp.status().is_success() {
        return Err(format!("plaza_http_{}", resp.status().as_u16()));
    }
    let bytes = read_capped_body(resp).await?;
    let doc: Value = serde_json::from_slice(&bytes).map_err(|e| format!("plaza_bad_json: {e}"))?;
    Ok(PlazaFetchResult {
        ok: true,
        pet: Some(parse_plaza_pet_doc(&doc, &code)?),
        error: None,
    })
}

/// 上报一次匿名领养计数（fire-and-forget，失败静默）。
fn fire_adopt_count(code: String) {
    tauri::async_runtime::spawn(async move {
        if !is_valid_plaza_code(&code) {
            return;
        }
        if let Ok(client) = http_client(TOTAL_TIMEOUT_SECS) {
            let url = format!("{API_BASE}/api/v1/plaza/pets/{code}/adopt");
            let _ = client.post(&url).send().await;
        }
    });
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlazaAdoptResult {
    pub status: String, // "adopted" | "already_exists"
    pub revision: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outcome: Option<custom_pets::ApplyOutcome>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub existing_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub existing_name: Option<String>,
}

fn adopt_insert(
    bridge_state: &Arc<bridge::BridgeState>,
    blueprint: &Value,
) -> Result<PlazaAdoptResult, String> {
    match bridge_state.custom_pets().insert_new_pet_only(blueprint) {
        Ok(outcome) => Ok(PlazaAdoptResult {
            status: "adopted".to_string(),
            revision: outcome.revision,
            outcome: Some(outcome),
            existing_id: None,
            existing_name: None,
        }),
        Err(InsertNewPetError::AlreadyExists {
            revision,
            existing_id,
            existing_name,
        }) => Ok(PlazaAdoptResult {
            status: "already_exists".to_string(),
            revision,
            outcome: None,
            existing_id: Some(existing_id),
            existing_name: Some(existing_name),
        }),
        Err(InsertNewPetError::LibraryFull) => {
            Err("library_full: 已达 48 只自创宠上限，请先删除旧作品后再领养".to_string())
        }
        Err(InsertNewPetError::Other(e)) => Err(e),
    }
}

/// `main` 专属：预览确认条「确认领养」——严格 `insert_new_pet_only` 原子去重 + 满 48 只拒绝，
/// 同名同作者命中时绝不静默覆盖，返回 `already_exists` 供前端二次确认走 `overwrite_plaza_pet`。
#[tauri::command]
pub async fn adopt_plaza_pet(
    window: tauri::WebviewWindow,
    bridge_state: tauri::State<'_, Arc<bridge::BridgeState>>,
    app: tauri::AppHandle,
    blueprint: Value,
    code: Option<String>,
) -> Result<PlazaAdoptResult, String> {
    crate::require_main_window(window.label(), "adopt_plaza_pet")?;
    if let Some(c) = code.as_deref() {
        if !is_valid_plaza_code(c) {
            return Err("invalid_code".to_string());
        }
    }
    let result = adopt_insert(&bridge_state, &blueprint)?;
    if result.status == "adopted" {
        if let Some(outcome) = &result.outcome {
            bridge_state.emit_apply_outcome(Some(&app), outcome, "adopt");
        }
        if let Some(c) = code {
            fire_adopt_count(c);
        }
    }
    Ok(result)
}

/// `main` only. Keep `blueprint` and `code`; confirmation must also pass the
/// `expectedExistingId` from the chosen conflict in `adopt_plaza_pet`.
#[tauri::command]
pub async fn overwrite_plaza_pet(
    window: tauri::WebviewWindow,
    bridge_state: tauri::State<'_, Arc<bridge::BridgeState>>,
    app: tauri::AppHandle,
    blueprint: Value,
    code: Option<String>,
    expected_existing_id: Option<String>,
) -> Result<custom_pets::ApplyOutcome, String> {
    crate::require_main_window(window.label(), "overwrite_plaza_pet")?;
    if let Some(c) = code.as_deref() {
        if !is_valid_plaza_code(c) {
            return Err("invalid_code".to_string());
        }
    }
    let outcome = bridge_state
        .custom_pets()
        .overwrite_confirmed_pet(&blueprint, expected_existing_id.as_deref())?;
    bridge_state.emit_apply_outcome(Some(&app), &outcome, "adopt");
    if let Some(c) = code {
        fire_adopt_count(c);
    }
    Ok(outcome)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlazaPublishResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub share_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deduplicated: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// `main` 专属且必须显式确认调用：把本地自创宠发布到工坊广场。
/// 绝不暴露给外部 HTTP MCP——bridge.rs 的工具表中没有它。
#[tauri::command]
pub async fn publish_custom_pet_to_plaza(
    window: tauri::WebviewWindow,
    bridge_state: tauri::State<'_, Arc<bridge::BridgeState>>,
    pet_id: String,
    author: Option<String>,
    ai_agent: Option<String>,
) -> Result<PlazaPublishResult, String> {
    crate::require_main_window(window.label(), "publish_custom_pet_to_plaza")?;
    let pet_id = pet_id.trim().to_string();
    if pet_id.is_empty() || pet_id.len() > 64 {
        return Err("invalid_pet_id".to_string());
    }
    let snapshot = bridge_state.custom_pets().snapshot();
    let pet = snapshot
        .pets
        .iter()
        .find(|p| p.get("id").and_then(|v| v.as_str()) == Some(pet_id.as_str()))
        .cloned()
        .ok_or_else(|| "pet_not_found".to_string())?;

    // 作者昵称叠加：仅覆盖白名单字符串字段，蓝图本体保持已校验状态。
    let mut payload_pet = pet.clone();
    if let Some(a) = author.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(obj) = payload_pet.as_object_mut() {
            obj.insert("author".to_string(), Value::String(a.chars().take(28).collect()));
        }
    }
    // 发布前再跑一次全套严格校验，绝不把任何未验证内容送出本机。
    let validation = custom_pets::validate_blueprint_value(&payload_pet);
    if !validation.valid {
        return Err(format!(
            "blueprint_rejected: {}",
            validation.errors.join("; ")
        ));
    }
    let normalized = validation.normalized.unwrap_or(payload_pet);

    let client = http_client(5)?;
    let body = json!({
        "blueprint": normalized,
        "aiAgent": ai_agent.unwrap_or_default(),
    });
    let resp = client
        .post(format!("{API_BASE}/api/v1/plaza/pets"))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("plaza_publish_failed: {e}"))?;
    let status = resp.status();
    let bytes = read_capped_body(resp).await?;
    if !status.is_success() {
        let err = serde_json::from_slice::<Value>(&bytes)
            .ok()
            .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(String::from))
            .unwrap_or_else(|| format!("plaza_http_{}", status.as_u16()));
        return Ok(PlazaPublishResult {
            ok: false,
            code: None,
            share_url: None,
            content_hash: None,
            deduplicated: None,
            error: Some(err),
        });
    }
    let doc: Value = serde_json::from_slice(&bytes).map_err(|e| format!("plaza_bad_json: {e}"))?;
    Ok(PlazaPublishResult {
        ok: doc.get("ok").and_then(|v| v.as_bool()).unwrap_or(false),
        code: doc.get("code").and_then(|v| v.as_str()).map(String::from),
        share_url: doc
            .get("shareUrl")
            .and_then(|v| v.as_str())
            .map(String::from),
        content_hash: doc
            .get("contentHash")
            .and_then(|v| v.as_str())
            .map(String::from),
        deduplicated: doc.get("deduplicated").and_then(|v| v.as_bool()),
        error: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    fn sample_bp(id: &str, name: &str) -> Value {
        json!({
            "format": "vibepaw-pet",
            "version": 2,
            "id": id,
            "name": name,
            "author": "Tester",
            "body": { "archetype": "cat" },
            "colors": {
                "primary": "#99c98f",
                "secondary": "#f9f6e8",
                "accent": "#4e7a48",
                "outline": "#223620",
                "eye": "#1b281a",
                "cheek": "#f6a58d"
            },
            "parts": { "ears": "cat", "eyes": "sparkle", "mouth": "cat", "tail": "cat" },
            "blocks": [],
            "keyboard": null
        })
    }

    #[test]
    fn api_base_is_pinned_https() {
        assert_eq!(API_BASE, "https://api.vibepaw.app");
        assert_eq!(MAX_RESPONSE_BYTES, 24 * 1024);
    }

    #[test]
    fn plaza_code_regex_is_strict() {
        // 正例：VP- + 恰好 6 位大写字母或数字
        for ok in ["VP-ABC123", "VP-000000", "VP-ZZZZZZ", "VP-P4W5H6"] {
            assert!(is_valid_plaza_code(ok), "{ok} should be valid");
        }
        // 反例：小写 / 短长不一 / 非 ASCII / 路径穿越 / 前后缀缺失
        for bad in [
            "vp-ABC123", "VP-abc123", "VP-ABC12", "VP-ABC1234", "VP-ABC 12",
            "VP-../../", "VP-中文测试", "VP-", "VP_ABC123", "ABC123", "",
            "VP-ABC12\n", "VP-\u{0000}BC123", " VP-ABC123", "VP-ABC123 ",
        ] {
            assert!(!is_valid_plaza_code(bad), "{bad:?} should be invalid");
        }
    }

    #[test]
    fn plaza_commands_require_main_window() {
        for bad in ["pet-menu", "updater", "quota-widget", "evil", ""] {
            for cmd in [
                "fetch_plaza_pet_by_code",
                "adopt_plaza_pet",
                "overwrite_plaza_pet",
                "publish_custom_pet_to_plaza",
            ] {
                assert!(
                    crate::require_main_window(bad, cmd).is_err(),
                    "{bad:?} must be rejected for {cmd}"
                );
            }
        }
        assert!(crate::require_main_window("main", "adopt_plaza_pet").is_ok());
    }

    /// 行为验证 `redirect::Policy::none()`：本地 302 响应不得被跟随。
    #[test]
    fn client_does_not_follow_redirects() {
        use std::net::TcpListener;
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            if let Ok((mut s, _)) = listener.accept() {
                let mut buf = [0u8; 1024];
                let _ = s.read(&mut buf);
                let body = b"redirected";
                let resp = format!(
                    "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{port}/elsewhere\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = s.write_all(resp.as_bytes());
                let _ = s.write_all(body);
            }
        });

        let client = client_builder(2).build().unwrap();
        let resp = tauri::async_runtime::block_on(async {
            client
                .get(format!("http://127.0.0.1:{port}/"))
                .send()
                .await
        })
        .unwrap();
        // Policy::none() → 302 原样返回，绝不跟随
        assert_eq!(resp.status().as_u16(), 302);
        handle.join().unwrap();
    }

    #[test]
    fn response_body_cap_rejects_oversized() {
        assert!(content_length_allowed(None));
        assert!(content_length_allowed(Some(MAX_RESPONSE_BYTES as u64)));
        assert!(!content_length_allowed(Some(MAX_RESPONSE_BYTES as u64 + 1)));

        let mut buf = Vec::new();
        // 逐块累积至上限内允许
        for _ in 0..MAX_RESPONSE_BYTES / 1024 {
            push_capped_chunk(&mut buf, &[0u8; 1024]).unwrap();
        }
        assert_eq!(buf.len(), MAX_RESPONSE_BYTES);
        // 哪怕只溢出 1 字节也硬拒
        assert!(push_capped_chunk(&mut buf, &[1u8]).is_err());
        assert_eq!(buf.len(), MAX_RESPONSE_BYTES, "rejected chunk must not append");
    }

    #[test]
    fn plaza_doc_requires_blueprint_and_matching_code() {
        let code = "VP-ABC123";
        // 缺 blueprint → 拒
        assert!(parse_plaza_pet_doc(&json!({ "pet": { "code": code } }), code).is_err());
        // code 不一致 → 拒（防服务端/中间人偷换目标）
        let mismatched = json!({
            "pet": { "code": "VP-OTHER9", "blueprint": sample_bp("a", "a") }
        });
        assert!(parse_plaza_pet_doc(&mismatched, code).is_err());
        // 正常文档 → 预览字段齐备
        let doc = json!({
            "pet": {
                "code": code,
                "name": "抹茶柴犬",
                "author": "阿荣",
                "aiAgent": "Claude Code",
                "likes": 12,
                "adopts": 5,
                "blueprint": sample_bp("matcha", "抹茶柴犬")
            }
        });
        let p = parse_plaza_pet_doc(&doc, code).unwrap();
        assert_eq!(p.code, code);
        assert_eq!(p.ai_agent, "Claude Code");
        assert_eq!(p.likes, 12);
        assert_eq!(p.blueprint["format"], "vibepaw-pet");
    }

    /// 与 JS 端 `tests/agent-malicious-corpus.json` 共享的恶意蓝图语料：
    /// 远端返回的蓝图重走 `custom_pets` 全套校验，每条都必须被 `parse_plaza_pet_doc` 硬拒。
    #[test]
    fn remote_blueprints_revalidated_against_malicious_corpus() {
        let corpus_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/agent-malicious-corpus.json");
        let corpus: Value = serde_json::from_str(
            &std::fs::read_to_string(&corpus_path).expect("corpus readable"),
        )
        .unwrap();
        let entries = corpus["entries"].as_array().unwrap();
        assert!(entries.len() >= 10, "corpus must cover all P1 malicious classes");

        let code = "VP-TEST42";
        for entry in entries {
            let id = entry["id"].as_str().unwrap();
            let payload = entry["payload"].as_str().unwrap_or("");
            // 语料项是蓝图 JSON 字符串；无法解析的（深嵌套超限等）直接视为拒绝路径
            let blueprint: Value = match serde_json::from_str(payload) {
                Ok(v) => v,
                Err(_) => continue,
            };
            let doc = json!({ "pet": { "code": code, "blueprint": blueprint } });
            assert!(
                parse_plaza_pet_doc(&doc, code).is_err(),
                "corpus entry {id} must be rejected"
            );
        }
    }

    #[test]
    fn oversized_remote_blueprint_rejected() {
        let mut bp = sample_bp("big", "x");
        bp["name"] = Value::String("x".repeat(17 * 1024));
        let doc = json!({ "pet": { "code": "VP-TEST42", "blueprint": bp } });
        let err = parse_plaza_pet_doc(&doc, "VP-TEST42").unwrap_err();
        assert!(err.starts_with("blueprint_rejected"), "err: {err}");
    }

    #[test]
    fn all_species_survive_save_export_preview_adoption_and_reload() {
        use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};

        let dir = tempfile::tempdir().unwrap();
        let creator_path = dir.path().join("creator.json");
        let adopter_path = dir.path().join("adopter.json");
        let creator = custom_pets::CustomPetsStore::open_at(creator_path.clone());
        let adopter = Arc::new(bridge::BridgeState::with_custom_pets(Arc::new(
            custom_pets::CustomPetsStore::open_at(adopter_path.clone()),
        )));
        let code = "VP-ABC123";

        for &species in custom_pets::BODY_ARCHETYPES {
            let mut bp = sample_bp(species, species);
            bp["body"]["bodyArchetype"] = json!(species);
            let saved = creator.insert_new_pet_only(&bp).unwrap();
            assert_eq!(saved.pet["body"]["bodyArchetype"], species);
        }
        let reloaded = custom_pets::CustomPetsStore::open_at(creator_path);
        for &species in custom_pets::BODY_ARCHETYPES {
            let persisted = reloaded.find_pet(species).unwrap();
            assert_eq!(persisted["body"]["bodyArchetype"], species);
            let share = custom_pets::encode_pet_share_code(&persisted);
            let compact: Value = serde_json::from_slice(
                &URL_SAFE_NO_PAD
                    .decode(share.strip_prefix("vp1.").unwrap())
                    .unwrap(),
            )
            .unwrap();
            assert_eq!(compact["b"][4], species);

            let exported = custom_pets::serialize_export_blueprint(&persisted);
            let doc = json!({ "pet": { "code": code, "blueprint": exported } });
            let preview = parse_plaza_pet_doc(&doc, code).unwrap();
            assert_eq!(preview.blueprint["body"]["bodyArchetype"], species);
            let adopted = adopt_insert(&adopter, &preview.blueprint)
                .unwrap()
                .outcome
                .unwrap();
            assert_eq!(adopted.pet["body"]["bodyArchetype"], species);
        }
        let reloaded_adopter = custom_pets::CustomPetsStore::open_at(adopter_path);
        assert_eq!(reloaded_adopter.snapshot().pets.len(), 9);
        for &species in custom_pets::BODY_ARCHETYPES {
            let persisted = reloaded_adopter.find_pet(species).unwrap();
            assert_eq!(persisted["body"]["bodyArchetype"], species);
        }
    }

    #[test]
    fn plaza_preview_and_adoption_reject_invalid_species_without_saving() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("custom-pets.json");
        let state = Arc::new(bridge::BridgeState::with_custom_pets(Arc::new(
            custom_pets::CustomPetsStore::open_at(path.clone()),
        )));
        let code = "VP-ABC123";
        for bp in [
            json!({ "body": { "bodyArchetype": "alien" } }),
            json!({ "body": { "bodyArchetype": "bear" }, "bodyArchetype": false }),
            json!({ "bodyArchetype": "whale", "parts": { "bodyArchetype": null } }),
        ] {
            let doc = json!({ "pet": { "code": code, "blueprint": bp } });
            let preview_err = parse_plaza_pet_doc(&doc, code).unwrap_err();
            assert!(preview_err.contains("bodyArchetype"), "{preview_err}");
            let adopt_err = adopt_insert(&state, &bp).err().expect("species must be rejected");
            assert!(adopt_err.contains("bodyArchetype"), "{adopt_err}");
        }
        assert!(!path.exists());
        assert!(state.custom_pets().snapshot().pets.is_empty());
    }

    #[test]
    fn adopt_insert_dedups_and_reports_existing() {
        let dir = tempfile::tempdir().unwrap();
        let store = std::sync::Arc::new(crate::custom_pets::CustomPetsStore::open_at(
            dir.path().join("custom-pets.json"),
        ));
        let state = std::sync::Arc::new(bridge::BridgeState::with_custom_pets(store));

        let bp = sample_bp("plaza-pet-1", "广场小猫");
        let first = adopt_insert(&state, &bp).unwrap();
        assert_eq!(first.status, "adopted");
        assert_eq!(first.revision, 1);
        assert_eq!(first.outcome.unwrap().revision, first.revision);

        // 同名同作者重复领养 → already_exists，绝不静默覆盖
        let again = adopt_insert(&state, &bp).unwrap();
        assert_eq!(again.status, "already_exists");
        assert_eq!(again.revision, first.revision);
        assert_eq!(again.existing_id.as_deref(), Some("plaza-pet-1"));
        assert!(again.existing_name.is_some());
    }
}
