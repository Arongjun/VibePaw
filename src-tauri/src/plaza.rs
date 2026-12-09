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

fn http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent("vibepaw-desktop/1.7.0")
        .build()
        .map_err(|e| format!("plaza_http_client: {e}"))
}

/// 硬限响应体 ≤ 24 KiB（流式累积，绝不整包读入内存）。
async fn read_capped_body(resp: reqwest::Response) -> Result<Vec<u8>, String> {
    if resp
        .content_length()
        .is_some_and(|n| n as usize > MAX_RESPONSE_BYTES)
    {
        return Err("response_too_large".to_string());
    }
    use futures_util::StreamExt;
    let mut stream = resp.bytes_stream();
    let mut buf = Vec::with_capacity(8192);
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("plaza_body_read: {e}"))?;
        if buf.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("response_too_large".to_string());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

#[derive(Serialize)]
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
    let pet = doc.get("pet").cloned().unwrap_or(Value::Null);
    let blueprint = pet.get("blueprint").cloned().unwrap_or(Value::Null);
    if blueprint.is_null() {
        return Err("plaza_missing_blueprint".to_string());
    }
    // 远端蓝图重走本地全套严格校验：16 KiB / 白名单 / 恶意语料，绝不信任服务端已清洗。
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
        .unwrap_or(&code)
        .to_string();
    if pet_code != code {
        return Err("plaza_code_mismatch".to_string());
    }
    Ok(PlazaFetchResult {
        ok: true,
        pet: Some(PlazaPetPreview {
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
        }),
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
            outcome: Some(outcome),
            existing_id: None,
            existing_name: None,
        }),
        Err(InsertNewPetError::AlreadyExists {
            existing_id,
            existing_name,
        }) => Ok(PlazaAdoptResult {
            status: "already_exists".to_string(),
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

/// `main` 专属：二次确认后的显式覆盖领养（可撤销快照）。
#[tauri::command]
pub async fn overwrite_plaza_pet(
    window: tauri::WebviewWindow,
    bridge_state: tauri::State<'_, Arc<bridge::BridgeState>>,
    app: tauri::AppHandle,
    blueprint: Value,
    code: Option<String>,
) -> Result<custom_pets::ApplyOutcome, String> {
    crate::require_main_window(window.label(), "overwrite_plaza_pet")?;
    if let Some(c) = code.as_deref() {
        if !is_valid_plaza_code(c) {
            return Err("invalid_code".to_string());
        }
    }
    let outcome = bridge_state.custom_pets().overwrite_confirmed_pet(&blueprint)?;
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
