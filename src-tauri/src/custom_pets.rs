// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 自创 3D 宠物蓝图（v2）持久化单一事实源、强校验净化器、增量微调与撤销快照管理。
//! - 持久化路径：`~/.config/vibepaw/custom-pets.json`（Windows `%USERPROFILE%\.config\vibepaw\custom-pets.json`）
//! - 上限 48 只，整文件上限 512 KiB，通过 `safe_fs` 0600 原子落盘
//! - 单份蓝图原始 JSON 上限 16 KiB，递归拒绝 `__proto__`/`constructor`/`prototype`
//! - 枚举/范围/预设/色板与 `src/pet/pet-blueprint.js` v2 严格对齐

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::fs::File;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::safe_fs;

pub const MAX_CUSTOM_PETS: usize = 48;
pub const MAX_STORE_FILE_BYTES: usize = 512 * 1024;
pub const MAX_BLUEPRINT_BYTES: usize = 16 * 1024;
pub const MAX_BLOCKS: usize = 24;
pub const WORKSHOP_PUBLIC_URL: &str = "https://vibepaw.app/workshop";
pub const RELEASES_PUBLIC_URL: &str = "https://github.com/Arongjun/VibePaw/releases";

pub const BUILTIN_SKINS: &[(&str, &str, &str)] = &[
    ("cat", "小黑", "Black Cat"),
    ("xiaohei2d", "小黑 · 2D", "Xiaohei 2D Black Cat"),
    ("dimo", "迪莫", "Dimo"),
    ("naiwa", "圣诞奶蛙", "Santa Naiwa"),
    ("usagi", "乌萨奇", "Chiikawa Usagi"),
    ("hellokitty", "Hello Kitty", "Hello Kitty"),
    ("rilakkuma", "轻松熊", "Rilakkuma"),
    ("capybara", "水豚噜噜", "Capybara Lulu"),
];

pub const ARCHETYPES: &[&str] = &["chubby", "cat", "tall", "cube", "pear", "plush"];

pub const BODY_ARCHETYPES: &[&str] = &[
    "cat", "capybara", "shiba", "bunny", "bear", "dragon", "duck", "whale", "robot",
];
const DEFAULT_BODY_ARCHETYPE: &str = "cat";

pub const EAR_STYLES: &[&str] = &[
    "cat", "bunny", "lop", "bear", "fox", "puppy", "panda", "mouse", "capy", "horns", "dragon",
    "antenna", "sprout", "none",
];

pub const EYE_STYLES: &[&str] = &[
    "round", "sparkle", "star", "heart", "happy", "wink", "cat", "dot", "angry", "visor", "sleepy",
];

pub const MOUTH_STYLES: &[&str] = &[
    "cat", "smile", "open", "fang", "tongue", "beak", "mustache", "kiss", "wavy", "flat",
];

pub const TAIL_STYLES: &[&str] = &[
    "cat",
    "fox",
    "shiba",
    "bunny",
    "devil",
    "dragon",
    "mermaid",
    "wings",
    "bat-wings",
    "backpack",
    "ribbon-back",
    "none",
];

pub const WORKSHOP_ACCESSORIES: &[&str] = &[
    "none",
    "headphones",
    "visor",
    "halo",
    "crown",
    "bow",
    "ribbon-side",
    "beret",
    "orange",
    "sprout-leaf",
    "flower",
    "cap",
    "witch-hat",
    "tophat",
    "chef-hat",
    "santa-hat",
    "cat-phones",
];

pub const FACEWEAR_STYLES: &[&str] = &[
    "none",
    "round-glasses",
    "square-glasses",
    "sunglasses",
    "star-glasses",
    "monocle",
    "bandaid",
    "mask",
];

pub const OUTFIT_STYLES: &[&str] = &[
    "none",
    "scarf",
    "bowtie",
    "bell-collar",
    "tie",
    "bib",
    "cape",
    "overalls",
    "hoodie",
];

pub const PATTERN_STYLES: &[&str] = &[
    "none",
    "panda",
    "calico",
    "tabby",
    "tuxedo",
    "spots",
    "heart-belly",
    "star-belly",
];

pub const FINISH_STYLES: &[&str] = &["vinyl", "matte", "glossy", "flat"];

pub const BLOCK_SHAPES: &[&str] = &[
    "sphere", "box", "capsule", "cone", "torus", "star", "heart", "cylinder",
];

pub const BLOCK_ATTACHES: &[&str] = &["head", "body"];

/// P1-A 声明式基底预设 ID（与 `src/pet/pet-blueprint.js` `PET_PRESETS` 16 套逐字一致）。
pub const BASE_PRESET_IDS: &[&str] = &[
    "shiba",
    "panda-bao",
    "yuzu-capy",
    "sakura-bunny",
    "ragdoll-cat",
    "matcha-bear",
    "strawberry-bear",
    "corgi-pup",
    "fox-spirit",
    "angel-cloud",
    "witch-kitty",
    "dragon-baby",
    "devil-imp",
    "cyber-bot",
    "office-cat",
    "ducky",
];

/// P1-A 声明式色板预设 ID（与 `src/pet/pet-blueprint.js` `QUICK_PALETTES` 10 套逐字一致）。
pub const PALETTE_PRESET_IDS: &[&str] = &[
    "caramel-honey",
    "sakura-peach",
    "matcha-latte",
    "capy-yuzu",
    "blueberry-milk",
    "cyber-aurora",
    "panda-ink",
    "midnight-violet",
    "mint-glacier",
    "vanilla-cream",
];

/// P1-A 声明式贴片 ID（与 `src/pet/pet-blueprint.js` `BLOCK_STAMPS` 6 套逐字一致）。
pub const BLOCK_STAMP_IDS: &[&str] = &[
    "chest-heart",
    "cheek-stars",
    "forehead-gem",
    "floating-orbs",
    "eyebrow-dots",
    "mini-ribbon",
];

/// P1-A 积木锚点枚举（与 `src/pet/pet-blueprint.js` `BLOCK_ANCHOR_NAMES` 6 枚逐字一致）。
pub const BLOCK_ANCHOR_NAMES: &[&str] = &["top", "forehead", "cheekL", "cheekR", "chest", "back"];

/// P1-A 声明式贴片数量上限（与 JS `MAX_STAMPS` 一致）。
pub const MAX_STAMPS: usize = 8;

/// P1-A 锚点微偏移上限（与 JS `ANCHOR_OFFSET_LIMIT` 一致）。
pub const ANCHOR_OFFSET_LIMIT: f64 = 0.8;

const FORBIDDEN_KEYS: &[&str] = &["__proto__", "constructor", "prototype"];

const DANGEROUS_SUBSTRINGS: &[&str] = &[
    "<script",
    "</script",
    "javascript:",
    "data:",
    "<svg",
    "http://",
    "https://",
    "file://",
    "../",
    "..\\",
];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomPetsFile {
    #[serde(default = "default_store_version")]
    pub version: u32,
    #[serde(default, deserialize_with = "deserialize_store_revision")]
    pub revision: u64,
    pub active_custom_pet_id: Option<String>,
    #[serde(deserialize_with = "deserialize_store_pets")]
    pub pets: Vec<Value>,
}

fn default_store_version() -> u32 {
    2
}

fn deserialize_store_revision<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<u64, D::Error> {
    u64::deserialize(deserializer)
        .map_err(|_| serde::de::Error::custom("revision must be an unsigned 64-bit integer"))
}

fn deserialize_store_pets<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Vec<Value>, D::Error> {
    match Value::deserialize(deserializer)? {
        Value::Array(pets) => Ok(pets),
        _ => Err(serde::de::Error::custom("pets must be a JSON array")),
    }
}

impl Default for CustomPetsFile {
    fn default() -> Self {
        Self {
            version: default_store_version(),
            revision: 0,
            active_custom_pet_id: None,
            pets: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationResult {
    pub valid: bool,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
    pub normalized: Option<Value>,
    pub byte_size: usize,
}

#[derive(Clone, Debug)]
pub struct UndoSnapshot {
    pub pet_id: String,
    pub pet_name: String,
    pub previous_pet: Value,
    pub previous_active_id: Option<String>,
    pub operation: String,
    pub created_at: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyOutcome {
    pub revision: u64,
    pub pet: Value,
    pub overwritten: bool,
    pub can_undo: bool,
    pub total_custom_pets: usize,
    pub pets: Vec<Value>,
    pub active_custom_pet_id: Option<String>,
}

impl ApplyOutcome {
    fn from_commit(next: CustomPetsFile, pet: Value, overwritten: bool) -> Self {
        Self {
            revision: next.revision,
            pet,
            overwritten,
            can_undo: overwritten,
            total_custom_pets: next.pets.len(),
            pets: next.pets,
            active_custom_pet_id: next.active_custom_pet_id,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoOutcome {
    pub revision: u64,
    pub restored: bool,
    pub pet_id: Option<String>,
    pub pet_name: Option<String>,
    pub restored_pet: Option<Value>,
    pub active_custom_pet_id: Option<String>,
    pub pets: Vec<Value>,
}

/// `insert_new_pet_only` 的结构化错误：命中已有作品绝不替换。
#[derive(Clone, Debug)]
pub enum InsertNewPetError {
    /// 已有同 `id` 或同 `name + author` 的作品：绝不覆盖，交由桌面确认单流程处理。
    AlreadyExists {
        revision: u64,
        existing_id: String,
        existing_name: String,
    },
    /// 已达 `MAX_CUSTOM_PETS` 上限，严格拒绝新增。
    LibraryFull,
    /// 校验失败 / 落盘失败等其它错误。
    Other(String),
}

impl std::fmt::Display for InsertNewPetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::AlreadyExists {
                existing_id,
                existing_name,
                ..
            } => write!(
                f,
                "already_exists: 库内已有作品 (id={existing_id}, name={existing_name})"
            ),
            Self::LibraryFull => write!(
                f,
                "library_full: 已达 {MAX_CUSTOM_PETS} 只自创宠上限，请先删除旧作品后再保存"
            ),
            Self::Other(msg) => f.write_str(msg),
        }
    }
}

impl std::error::Error for InsertNewPetError {}

impl From<InsertNewPetError> for String {
    fn from(e: InsertNewPetError) -> String {
        e.to_string()
    }
}

pub fn config_dir() -> std::io::Result<PathBuf> {
    let home = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(home)
        .map(|p| PathBuf::from(p).join(".config").join("vibepaw"))
        .ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::NotFound, "user profile unavailable")
        })
}

pub fn default_store_path() -> std::io::Result<PathBuf> {
    Ok(config_dir()?.join("custom-pets.json"))
}

pub fn is_builtin_skin(id: &str) -> bool {
    BUILTIN_SKINS.iter().any(|(k, _, _)| *k == id)
}

/// 已下线的旧皮肤 ID 平滑迁移：帽兜娃娃 `doll` / `hoodie` 与 `santa_naiwa` 别名 → 圣诞奶蛙 `naiwa`；其余 ID 原样返回。
pub fn resolve_legacy_skin(id: &str) -> &str {
    match id {
        "doll" | "hoodie" | "santa_naiwa" => "naiwa",
        other => other,
    }
}

fn now_sec() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn round2(n: f64) -> f64 {
    (n * 100.0).round() / 100.0
}

fn is_valid_hex6(s: &str) -> bool {
    let bytes = s.as_bytes();
    bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(|b| b.is_ascii_hexdigit())
}

/// 与 JS `cleanHex` 一致：接受 `#RRGGBB` 或 `#RGB`，归一化为小写 `#RRGGBB`；非法返回 None。
fn clean_hex_color(s: &str) -> Option<String> {
    let t = s.trim();
    let b = t.as_bytes();
    if b.len() == 7 && b[0] == b'#' && b[1..].iter().all(|c| c.is_ascii_hexdigit()) {
        return Some(t.to_ascii_lowercase());
    }
    if b.len() == 4 && b[0] == b'#' && b[1..].iter().all(|c| c.is_ascii_hexdigit()) {
        return Some(format!(
            "#{0}{0}{1}{1}{2}{2}",
            (b[1] as char).to_ascii_lowercase(),
            (b[2] as char).to_ascii_lowercase(),
            (b[3] as char).to_ascii_lowercase()
        ));
    }
    None
}

/// P1-A 锚点定义 `(attach, x, y, z)` — 与 `src/pet/pet-blueprint.js` `BLOCK_ANCHORS` 逐字一致。
fn block_anchor_def(name: &str) -> Option<(&'static str, f64, f64, f64)> {
    match name {
        "top" => Some(("head", 0.0, 0.72, 0.04)),
        "forehead" => Some(("head", 0.0, 0.34, 0.62)),
        "cheekL" => Some(("head", -0.48, -0.1, 0.6)),
        "cheekR" => Some(("head", 0.48, -0.1, 0.6)),
        "chest" => Some(("body", 0.0, 0.14, 0.72)),
        "back" => Some(("body", 0.0, 0.16, -0.76)),
        _ => None,
    }
}

fn is_zero_width(c: char) -> bool {
    matches!(
        c,
        '\u{200B}'
            | '\u{200C}'
            | '\u{200D}'
            | '\u{200E}'
            | '\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}'
            | '\u{FEFF}'
    )
}

/// 递归检测原型污染危险键名（`__proto__`, `constructor`, `prototype`）。
/// 与 JS `pet-blueprint.js` 严格 Agent 路径保持一致的硬上限：
/// 扫描深度 >24 或扫描节点数 >4096 一律硬拒绝（绝不警告放行）。
pub const MAX_SCAN_DEPTH: usize = 24;
pub const MAX_SCAN_NODES: usize = 4096;

fn scan_forbidden_keys_bounded(
    val: &Value,
    path: &str,
    depth: usize,
    state: &mut usize,
    errors: &mut Vec<String>,
) {
    *state += 1;
    if depth > MAX_SCAN_DEPTH {
        errors.push(format!("嵌套深度超过 {MAX_SCAN_DEPTH} 层上限（路径: {path}）"));
        return;
    }
    if *state > MAX_SCAN_NODES {
        errors.push(format!("节点数量超过 {MAX_SCAN_NODES} 上限（路径: {path}）"));
        return;
    }
    match val {
        Value::Object(map) => {
            for (k, v) in map {
                if FORBIDDEN_KEYS.contains(&k.as_str()) {
                    errors.push(format!("禁止危险键名 '{k}'（路径: {path}）"));
                    continue;
                }
                let child = if path.is_empty() {
                    k.clone()
                } else {
                    format!("{path}.{k}")
                };
                scan_forbidden_keys_bounded(v, &child, depth + 1, state, errors);
            }
        }
        Value::Array(arr) => {
            for (i, item) in arr.iter().enumerate() {
                scan_forbidden_keys_bounded(item, &format!("{path}[{i}]"), depth + 1, state, errors);
            }
        }
        _ => {}
    }
}

fn scan_forbidden_keys(val: &Value, path: &str, errors: &mut Vec<String>) {
    let mut state = 0usize;
    scan_forbidden_keys_bounded(val, path, 0, &mut state, errors);
}

/// 清洗并安全校验字符串字段：拒绝危险负载与 HTML 尖括号，移除控制字符与零宽字符。
fn sanitize_text_field(
    raw: &Value,
    field: &str,
    max_chars: usize,
    errors: &mut Vec<String>,
) -> Option<String> {
    let Some(s) = raw.as_str() else {
        errors.push(format!("{field} 必须是字符串"));
        return None;
    };
    let lower = s.to_ascii_lowercase();
    if s.contains('<') || s.contains('>') {
        errors.push(format!("{field} 不可包含 HTML 尖括号 '<' 或 '>'"));
        return None;
    }
    for pat in DANGEROUS_SUBSTRINGS {
        if lower.contains(pat) {
            errors.push(format!("{field} 包含不安全内容 '{pat}'，已拒绝"));
            return None;
        }
    }
    let cleaned: String = s
        .chars()
        .filter(|c| !c.is_control() && !is_zero_width(*c))
        .collect::<String>()
        .trim()
        .chars()
        .take(max_chars)
        .collect();
    if cleaned.is_empty() {
        return None;
    }
    Some(cleaned)
}

fn sanitize_id_field(
    raw: &Value,
    field: &str,
    max_chars: usize,
    errors: &mut Vec<String>,
) -> Option<String> {
    let cleaned = sanitize_text_field(raw, field, max_chars, errors)?;
    let safe: String = cleaned
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
        .take(max_chars)
        .collect();
    if safe.is_empty() {
        errors.push(format!("{field} 仅支持字母、数字、'-' 与 '_'"));
        return None;
    }
    Some(safe)
}

fn validate_color(
    obj: Option<&Map<String, Value>>,
    key: &str,
    path: &str,
    fallback: &str,
    errors: &mut Vec<String>,
) -> String {
    let Some(map) = obj else {
        return fallback.to_string();
    };
    let Some(val) = map.get(key) else {
        return fallback.to_string();
    };
    if val.is_null() {
        return fallback.to_string();
    }
    let Some(s) = val.as_str() else {
        errors.push(format!("{path} 必须是 #RRGGBB 格式颜色字符串"));
        return fallback.to_string();
    };
    let trimmed = s.trim();
    if !is_valid_hex6(trimmed) {
        errors.push(format!("{path} 颜色格式无效 '{trimmed}'，必须严格匹配 ^#[0-9a-fA-F]{{6}}$"));
        return fallback.to_string();
    }
    trimmed.to_ascii_lowercase()
}

fn validate_opt_color(
    map: &Map<String, Value>,
    key: &str,
    path: &str,
    errors: &mut Vec<String>,
) -> Value {
    let Some(val) = map.get(key) else {
        return Value::Null;
    };
    if val.is_null() {
        return Value::Null;
    }
    let Some(s) = val.as_str() else {
        errors.push(format!("{path} 必须是 #RRGGBB 格式颜色字符串或 null"));
        return Value::Null;
    };
    let trimmed = s.trim();
    if !is_valid_hex6(trimmed) {
        errors.push(format!("{path} 颜色格式无效 '{trimmed}'，必须严格匹配 ^#[0-9a-fA-F]{{6}}$"));
        return Value::Null;
    }
    Value::String(trimmed.to_ascii_lowercase())
}

fn validate_choice(
    obj: Option<&Map<String, Value>>,
    key: &str,
    path: &str,
    allowed: &[&str],
    fallback: &str,
    errors: &mut Vec<String>,
) -> String {
    let Some(map) = obj else {
        return fallback.to_string();
    };
    let Some(val) = map.get(key) else {
        return fallback.to_string();
    };
    if val.is_null() {
        return fallback.to_string();
    }
    let Some(s) = val.as_str() else {
        errors.push(format!("{path} 必须是字符串枚举"));
        return fallback.to_string();
    };
    if !allowed.contains(&s) {
        errors.push(format!(
            "{path} 枚举值无效 '{s}'，允许值: {}",
            allowed.join(", ")
        ));
        return fallback.to_string();
    }
    s.to_string()
}

#[allow(clippy::too_many_arguments)]
fn validate_number(
    obj: Option<&Map<String, Value>>,
    key: &str,
    path: &str,
    min: f64,
    max: f64,
    fallback: f64,
    errors: &mut Vec<String>,
    warnings: &mut Vec<String>,
) -> f64 {
    let Some(map) = obj else {
        return fallback;
    };
    let Some(val) = map.get(key) else {
        return fallback;
    };
    if val.is_null() {
        return fallback;
    }
    let Some(n) = val.as_f64() else {
        errors.push(format!("{path} 必须是有限数字"));
        return fallback;
    };
    if !n.is_finite() {
        errors.push(format!("{path} 不可为 NaN 或 Infinity"));
        return fallback;
    }
    let clamped = round2(n.clamp(min, max));
    if n < min || n > max {
        warnings.push(format!("{path}={n} 超出推荐范围 [{min}, {max}]，已收敛为 {clamped}"));
    }
    clamped
}

fn warn_unknown_keys(map: &Map<String, Value>, allowed: &[&str], scope: &str, warnings: &mut Vec<String>) {
    for k in map.keys() {
        if !allowed.contains(&k.as_str()) && !FORBIDDEN_KEYS.contains(&k.as_str()) {
            warnings.push(format!("已忽略未知字段 {scope}.{k}"));
        }
    }
}

fn body_archetype_inputs(root: &Map<String, Value>) -> [(&'static str, Option<&Value>); 3] {
    [
        ("body.bodyArchetype", root.get("body").and_then(|v| v.get("bodyArchetype"))),
        ("bodyArchetype", root.get("bodyArchetype")),
        ("parts.bodyArchetype", root.get("parts").and_then(|v| v.get("bodyArchetype"))),
    ]
}

// Matches the species supplied by declarative PET_PRESETS in pet-blueprint.js.
fn preset_body_archetype(preset: Option<&str>) -> &'static str {
    match preset {
        Some("shiba" | "corgi-pup") => "shiba",
        Some("yuzu-capy") => "capybara",
        Some("sakura-bunny") => "bunny",
        Some("panda-bao" | "matcha-bear" | "strawberry-bear") => "bear",
        Some("dragon-baby") => "dragon",
        Some("ducky") => "duck",
        Some("angel-cloud") => "whale",
        Some("cyber-bot") => "robot",
        _ => DEFAULT_BODY_ARCHETYPE,
    }
}

/// 严格校验并白名单重建规范化 v2 蓝图（同时支持校验原始字节大小上限 16 KiB）。
pub fn validate_blueprint_value(raw: &Value) -> ValidationResult {
    let encoded_bytes = serde_json::to_vec(raw).unwrap_or_default();
    let byte_size = encoded_bytes.len();
    let mut errors = Vec::new();
    let mut warnings = Vec::new();

    if byte_size > MAX_BLUEPRINT_BYTES {
        errors.push(format!(
            "蓝图体积过大 ({byte_size} 字节)，安全上限为 {MAX_BLUEPRINT_BYTES} 字节 (16 KiB)"
        ));
        return ValidationResult {
            valid: false,
            errors,
            warnings,
            normalized: None,
            byte_size,
        };
    }

    scan_forbidden_keys(raw, "root", &mut errors);

    let Some(root) = raw.as_object() else {
        errors.push("蓝图根节点必须是 JSON 对象".to_string());
        return ValidationResult {
            valid: false,
            errors,
            warnings,
            normalized: None,
            byte_size,
        };
    };

    const ROOT_ALLOWED: &[&str] = &[
        "format",
        "version",
        "id",
        "name",
        "author",
        "basePreset",
        "palettePreset",
        "stamps",
        "body",
        "bodyArchetype",
        "colors",
        "parts",
        "blocks",
        "keyboard",
        "poweredBy",
        "workshopUrl",
        "downloadUrl",
        "howToUse",
    ];
    warn_unknown_keys(root, ROOT_ALLOWED, "root", &mut warnings);

    if let Some(fmt_v) = root.get("format") {
        if fmt_v.as_str() != Some("vibepaw-pet") {
            errors.push("format 字段必须为 'vibepaw-pet'".to_string());
        }
    }
    if let Some(ver_v) = root.get("version") {
        if !matches!(ver_v.as_u64(), Some(1 | 2)) {
            errors.push("version 字段仅支持 1 或 2".to_string());
        }
    }

    let id = match root.get("id") {
        Some(v) if !v.is_null() => sanitize_id_field(v, "id", 32, &mut errors)
            .unwrap_or_else(|| format!("pet-{}", now_sec())),
        _ => format!("pet-{}", now_sec()),
    };
    let name = match root.get("name") {
        Some(v) if !v.is_null() => {
            sanitize_text_field(v, "name", 28, &mut errors).unwrap_or_else(|| "原创小萌宠".to_string())
        }
        _ => "原创小萌宠".to_string(),
    };
    let author = match root.get("author") {
        Some(v) if !v.is_null() => sanitize_text_field(v, "author", 28, &mut errors)
            .unwrap_or_else(|| "VibePaw Creator".to_string()),
        _ => "VibePaw Creator".to_string(),
    };

    // P1-A 声明式字段：basePreset / palettePreset / stamps —— 强校验并无损保留（未知值与 JS 一致降级警告不保留）
    let base_preset = match root.get("basePreset") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if BASE_PRESET_IDS.contains(&s.as_str()) => Some(s.clone()),
        Some(v) => {
            warnings.push(format!(
                "basePreset: unknown preset {}, falling back to default",
                serde_json::to_string(v).unwrap_or_default()
            ));
            None
        }
    };
    let palette_preset = match root.get("palettePreset") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if PALETTE_PRESET_IDS.contains(&s.as_str()) => Some(s.clone()),
        Some(v) => {
            warnings.push(format!(
                "palettePreset: unknown palette {}, ignored",
                serde_json::to_string(v).unwrap_or_default()
            ));
            None
        }
    };
    let mut normalized_stamps: Vec<Value> = Vec::new();
    match root.get("stamps") {
        None | Some(Value::Null) => {}
        Some(Value::Array(arr)) => {
            if arr.len() > MAX_STAMPS {
                warnings.push(format!(
                    "stamps: truncated {} stamps to MAX_STAMPS={MAX_STAMPS}",
                    arr.len()
                ));
            }
            for (i, entry) in arr.iter().take(MAX_STAMPS).enumerate() {
                let pfx = format!("stamps[{i}]");
                let (stamp_id, color_override) = match entry {
                    Value::String(s) => (Some(s.clone()), None),
                    Value::Object(m) => {
                        warn_unknown_keys(m, &["id", "color"], &pfx, &mut warnings);
                        let sid = m.get("id").and_then(|v| v.as_str()).map(str::to_string);
                        let col = match m.get("color") {
                            None | Some(Value::Null) => None,
                            Some(Value::String(cs)) => match clean_hex_color(cs) {
                                Some(c) => Some(c),
                                None => {
                                    warnings.push(format!("{pfx}.color: invalid hex '{cs}', ignored"));
                                    None
                                }
                            },
                            Some(_) => {
                                warnings.push(format!("{pfx}.color: must be a hex string, ignored"));
                                None
                            }
                        };
                        (sid, col)
                    }
                    _ => (None, None),
                };
                match stamp_id {
                    Some(sid) if BLOCK_STAMP_IDS.contains(&sid.as_str()) => {
                        normalized_stamps.push(match color_override {
                            Some(c) => json!({ "id": sid, "color": c }),
                            None => Value::String(sid),
                        });
                    }
                    Some(sid) => {
                        warnings.push(format!("{pfx}: unknown stamp \"{sid}\", skipped"));
                    }
                    None => {
                        warnings.push(format!("{pfx}: missing stamp id, skipped"));
                    }
                }
            }
        }
        Some(_) => {
            errors.push("stamps 必须是数组".to_string());
        }
    }

    // body
    const BODY_ALLOWED: &[&str] = &["archetype", "bodyArchetype", "headScale", "bodyScale", "chubbiness"];
    let body_obj = match root.get("body") {
        None | Some(Value::Null) => None,
        Some(Value::Object(m)) => {
            warn_unknown_keys(m, BODY_ALLOWED, "body", &mut warnings);
            Some(m)
        }
        Some(_) => {
            errors.push("body 必须是 JSON 对象".to_string());
            None
        }
    };
    let mut explicit_body_archetype = None;
    for (path, value) in body_archetype_inputs(root) {
        if let Some(value) = value {
            match value.as_str() {
                Some(species) if BODY_ARCHETYPES.contains(&species) => {
                    explicit_body_archetype.get_or_insert(species);
                }
                _ => errors.push(format!("{path} 必须是以下字符串枚举之一: {}", BODY_ARCHETYPES.join(", "))),
            }
        }
    }
    let body_archetype = explicit_body_archetype.unwrap_or_else(|| {
        // An explicit proportion field identifies old saved blueprints; don't change their skeleton.
        if body_obj.is_some_and(|body| body.contains_key("archetype")) {
            DEFAULT_BODY_ARCHETYPE
        } else {
            preset_body_archetype(base_preset.as_deref())
        }
    });
    let archetype = validate_choice(body_obj, "archetype", "body.archetype", ARCHETYPES, "chubby", &mut errors);
    let head_scale = validate_number(body_obj, "headScale", "body.headScale", 0.72, 1.32, 1.0, &mut errors, &mut warnings);
    let body_scale = validate_number(body_obj, "bodyScale", "body.bodyScale", 0.72, 1.32, 1.0, &mut errors, &mut warnings);
    let chubbiness = validate_number(body_obj, "chubbiness", "body.chubbiness", 0.78, 1.35, 1.0, &mut errors, &mut warnings);

    // colors
    let colors_obj = match root.get("colors") {
        None | Some(Value::Null) => None,
        Some(Value::Object(m)) => {
            warn_unknown_keys(
                m,
                &["primary", "secondary", "accent", "outline", "eye", "cheek"],
                "colors",
                &mut warnings,
            );
            Some(m)
        }
        Some(_) => {
            errors.push("colors 必须是 JSON 对象".to_string());
            None
        }
    };
    let c_primary = validate_color(colors_obj, "primary", "colors.primary", "#f7c873", &mut errors);
    let c_secondary = validate_color(colors_obj, "secondary", "colors.secondary", "#fff9ec", &mut errors);
    let c_accent = validate_color(colors_obj, "accent", "colors.accent", "#e8883c", &mut errors);
    let c_outline = validate_color(colors_obj, "outline", "colors.outline", "#2b211a", &mut errors);
    let c_eye = validate_color(colors_obj, "eye", "colors.eye", "#221812", &mut errors);
    let c_cheek = validate_color(colors_obj, "cheek", "colors.cheek", "#ff8c82", &mut errors);

    // parts
    const PARTS_ALLOWED: &[&str] = &[
        "bodyArchetype",
        "ears",
        "earSize",
        "earSpread",
        "eyes",
        "mouth",
        "blush",
        "tail",
        "accessory",
        "accessoryColor",
        "facewear",
        "facewearColor",
        "outfit",
        "outfitColor",
        "pattern",
        "finish",
    ];
    let parts_obj = match root.get("parts") {
        None | Some(Value::Null) => None,
        Some(Value::Object(m)) => {
            warn_unknown_keys(m, PARTS_ALLOWED, "parts", &mut warnings);
            Some(m)
        }
        Some(_) => {
            errors.push("parts 必须是 JSON 对象".to_string());
            None
        }
    };
    let ears = validate_choice(parts_obj, "ears", "parts.ears", EAR_STYLES, "cat", &mut errors);
    let ear_size = validate_number(parts_obj, "earSize", "parts.earSize", 0.55, 1.55, 1.0, &mut errors, &mut warnings);
    let ear_spread = validate_number(parts_obj, "earSpread", "parts.earSpread", 0.65, 1.45, 1.0, &mut errors, &mut warnings);
    let eyes = validate_choice(parts_obj, "eyes", "parts.eyes", EYE_STYLES, "round", &mut errors);
    let mouth = validate_choice(parts_obj, "mouth", "parts.mouth", MOUTH_STYLES, "cat", &mut errors);
    let blush = match parts_obj.and_then(|m| m.get("blush")) {
        None | Some(Value::Null) => true,
        Some(Value::Bool(b)) => *b,
        Some(_) => {
            errors.push("parts.blush 必须是布尔值".to_string());
            true
        }
    };
    let tail = validate_choice(parts_obj, "tail", "parts.tail", TAIL_STYLES, "cat", &mut errors);
    let accessory = validate_choice(parts_obj, "accessory", "parts.accessory", WORKSHOP_ACCESSORIES, "none", &mut errors);
    let accessory_color = validate_color(parts_obj, "accessoryColor", "parts.accessoryColor", "#38bdf8", &mut errors);
    let facewear = validate_choice(parts_obj, "facewear", "parts.facewear", FACEWEAR_STYLES, "none", &mut errors);
    let facewear_color = validate_color(parts_obj, "facewearColor", "parts.facewearColor", "#1e293b", &mut errors);
    let outfit = validate_choice(parts_obj, "outfit", "parts.outfit", OUTFIT_STYLES, "none", &mut errors);
    let outfit_color = validate_color(parts_obj, "outfitColor", "parts.outfitColor", "#f43f5e", &mut errors);
    let pattern = validate_choice(parts_obj, "pattern", "parts.pattern", PATTERN_STYLES, "none", &mut errors);
    let finish = validate_choice(parts_obj, "finish", "parts.finish", FINISH_STYLES, "vinyl", &mut errors);

    // blocks
    let mut normalized_blocks = Vec::new();
    match root.get("blocks") {
        None | Some(Value::Null) => {}
        Some(Value::Array(arr)) => {
            if arr.len() > MAX_BLOCKS {
                errors.push(format!("blocks 数量超过上限 ({} > {MAX_BLOCKS})", arr.len()));
            }
            for (idx, item) in arr.iter().take(MAX_BLOCKS).enumerate() {
                let pfx = format!("blocks[{idx}]");
                let Some(bm) = item.as_object() else {
                    errors.push(format!("{pfx} 必须是对象"));
                    continue;
                };
                warn_unknown_keys(
                    bm,
                    &[
                        "id", "attach", "shape", "anchor", "dx", "dy", "dz", "x", "y", "z", "sx",
                        "sy", "sz", "rx", "ry", "rz", "color",
                    ],
                    &pfx,
                    &mut warnings,
                );
                let bid = match bm.get("id") {
                    Some(v) if !v.is_null() => sanitize_id_field(v, &format!("{pfx}.id"), 24, &mut errors)
                        .unwrap_or_else(|| format!("blk-{}", idx + 1)),
                    _ => format!("blk-{}", idx + 1),
                };
                // P1-A 声明式锚点：合法枚举则展开为 anchor+dx/dy/dz；未知锚点与 JS 一致警告回退绝对坐标
                let anchor_name = match bm.get("anchor") {
                    None | Some(Value::Null) => None,
                    Some(Value::String(s)) if BLOCK_ANCHOR_NAMES.contains(&s.as_str()) => {
                        Some(s.clone())
                    }
                    Some(Value::String(s)) => {
                        warnings.push(format!(
                            "{pfx}.anchor: unknown anchor \"{s}\", falling back to raw coordinates"
                        ));
                        None
                    }
                    Some(_) => {
                        errors.push(format!("{pfx}.anchor 必须是字符串枚举"));
                        None
                    }
                };
                let anchor_def = anchor_name.as_deref().and_then(block_anchor_def);
                let attach_fallback = anchor_def.map(|d| d.0).unwrap_or("head");
                let attach = validate_choice(
                    Some(bm),
                    "attach",
                    &format!("{pfx}.attach"),
                    BLOCK_ATTACHES,
                    attach_fallback,
                    &mut errors,
                );
                let shape = validate_choice(Some(bm), "shape", &format!("{pfx}.shape"), BLOCK_SHAPES, "sphere", &mut errors);
                let pick_key = |prim: &'static str, alt: &'static str| -> &'static str {
                    match bm.get(prim) {
                        Some(v) if !v.is_null() => prim,
                        _ => alt,
                    }
                };
                let (x, y, z, offset) = match anchor_def {
                    Some((_, ax, ay, az)) => {
                        let dx = validate_number(
                            Some(bm),
                            pick_key("dx", "x"),
                            &format!("{pfx}.dx"),
                            -ANCHOR_OFFSET_LIMIT,
                            ANCHOR_OFFSET_LIMIT,
                            0.0,
                            &mut errors,
                            &mut warnings,
                        );
                        let dy = validate_number(
                            Some(bm),
                            pick_key("dy", "y"),
                            &format!("{pfx}.dy"),
                            -ANCHOR_OFFSET_LIMIT,
                            ANCHOR_OFFSET_LIMIT,
                            0.0,
                            &mut errors,
                            &mut warnings,
                        );
                        let dz = validate_number(
                            Some(bm),
                            pick_key("dz", "z"),
                            &format!("{pfx}.dz"),
                            -ANCHOR_OFFSET_LIMIT,
                            ANCHOR_OFFSET_LIMIT,
                            0.0,
                            &mut errors,
                            &mut warnings,
                        );
                        (
                            round2((ax + dx).clamp(-1.6, 1.6)),
                            round2((ay + dy).clamp(-1.4, 1.6)),
                            round2((az + dz).clamp(-1.4, 1.4)),
                            Some((dx, dy, dz)),
                        )
                    }
                    None => (
                        validate_number(Some(bm), "x", &format!("{pfx}.x"), -1.6, 1.6, 0.0, &mut errors, &mut warnings),
                        validate_number(Some(bm), "y", &format!("{pfx}.y"), -1.4, 1.6, 0.35, &mut errors, &mut warnings),
                        validate_number(Some(bm), "z", &format!("{pfx}.z"), -1.4, 1.4, 0.45, &mut errors, &mut warnings),
                        None,
                    ),
                };
                let sx = validate_number(Some(bm), "sx", &format!("{pfx}.sx"), 0.04, 0.8, 0.16, &mut errors, &mut warnings);
                let sy = validate_number(Some(bm), "sy", &format!("{pfx}.sy"), 0.04, 0.8, 0.16, &mut errors, &mut warnings);
                let sz = validate_number(Some(bm), "sz", &format!("{pfx}.sz"), 0.04, 0.8, 0.16, &mut errors, &mut warnings);
                let rx = validate_number(Some(bm), "rx", &format!("{pfx}.rx"), -3.15, 3.15, 0.0, &mut errors, &mut warnings);
                let ry = validate_number(Some(bm), "ry", &format!("{pfx}.ry"), -3.15, 3.15, 0.0, &mut errors, &mut warnings);
                let rz = validate_number(Some(bm), "rz", &format!("{pfx}.rz"), -3.15, 3.15, 0.0, &mut errors, &mut warnings);
                let color = validate_color(Some(bm), "color", &format!("{pfx}.color"), "#38bdf8", &mut errors);
                let mut blk = json!({
                    "id": bid,
                    "attach": attach,
                    "shape": shape,
                    "x": x,
                    "y": y,
                    "z": z,
                    "sx": sx,
                    "sy": sy,
                    "sz": sz,
                    "rx": rx,
                    "ry": ry,
                    "rz": rz,
                    "color": color,
                });
                if let (Some(an), Some((dx, dy, dz))) = (anchor_name, offset) {
                    if let Some(obj) = blk.as_object_mut() {
                        obj.insert("anchor".to_string(), Value::String(an));
                        obj.insert("dx".to_string(), json!(dx));
                        obj.insert("dy".to_string(), json!(dy));
                        obj.insert("dz".to_string(), json!(dz));
                    }
                }
                normalized_blocks.push(blk);
            }
        }
        Some(_) => {
            errors.push("blocks 必须是数组".to_string());
        }
    }

    // keyboard
    let keyboard = match root.get("keyboard") {
        None | Some(Value::Null) => Value::Null,
        Some(Value::Object(km)) => {
            warn_unknown_keys(
                km,
                &["board", "deck", "key", "mod", "accent", "hit"],
                "keyboard",
                &mut warnings,
            );
            let board = validate_opt_color(km, "board", "keyboard.board", &mut errors);
            let deck = validate_opt_color(km, "deck", "keyboard.deck", &mut errors);
            let key = validate_opt_color(km, "key", "keyboard.key", &mut errors);
            let mod_c = validate_opt_color(km, "mod", "keyboard.mod", &mut errors);
            let accent = validate_opt_color(km, "accent", "keyboard.accent", &mut errors);
            let hit = validate_opt_color(km, "hit", "keyboard.hit", &mut errors);
            let any = [&board, &deck, &key, &mod_c, &accent, &hit]
                .iter()
                .any(|v| !v.is_null());
            if any {
                json!({
                    "board": board,
                    "deck": deck,
                    "key": key,
                    "mod": mod_c,
                    "accent": accent,
                    "hit": hit,
                })
            } else {
                Value::Null
            }
        }
        Some(_) => {
            errors.push("keyboard 必须是对象或 null".to_string());
            Value::Null
        }
    };

    if !errors.is_empty() {
        return ValidationResult {
            valid: false,
            errors,
            warnings,
            normalized: None,
            byte_size,
        };
    }

    let mut normalized = json!({
        "format": "vibepaw-pet",
        "version": 2,
        "id": id,
        "name": name,
        "author": author,
        "body": {
            "archetype": archetype,
            "bodyArchetype": body_archetype,
            "headScale": head_scale,
            "bodyScale": body_scale,
            "chubbiness": chubbiness,
        },
        "colors": {
            "primary": c_primary,
            "secondary": c_secondary,
            "accent": c_accent,
            "outline": c_outline,
            "eye": c_eye,
            "cheek": c_cheek,
        },
        "parts": {
            "ears": ears,
            "earSize": ear_size,
            "earSpread": ear_spread,
            "eyes": eyes,
            "mouth": mouth,
            "blush": blush,
            "tail": tail,
            "accessory": accessory,
            "accessoryColor": accessory_color,
            "facewear": facewear,
            "facewearColor": facewear_color,
            "outfit": outfit,
            "outfitColor": outfit_color,
            "pattern": pattern,
            "finish": finish,
        },
        "blocks": normalized_blocks,
        "keyboard": keyboard,
    });

    // 无损保留 P1-A 声明式来源字段（与 JS `normalizePetBlueprint` 同构：仅在校验通过且存在时写入）
    if let Some(obj) = normalized.as_object_mut() {
        if let Some(bp) = base_preset {
            obj.insert("basePreset".to_string(), Value::String(bp));
        }
        if let Some(pp) = palette_preset {
            obj.insert("palettePreset".to_string(), Value::String(pp));
        }
        if !normalized_stamps.is_empty() {
            obj.insert("stamps".to_string(), Value::Array(normalized_stamps));
        }
    }

    ValidationResult {
        valid: true,
        errors,
        warnings,
        normalized: Some(normalized),
        byte_size,
    }
}

/// 从原始 JSON 文本解析并校验蓝图（可拦截超 16 KiB 或非有限数等非规范 JSON）。
#[allow(dead_code)]
pub fn validate_blueprint_str(raw_json: &str) -> ValidationResult {
    let byte_size = raw_json.len();
    if byte_size > MAX_BLUEPRINT_BYTES {
        return ValidationResult {
            valid: false,
            errors: vec![format!(
                "蓝图体积过大 ({byte_size} 字节)，安全上限为 {MAX_BLUEPRINT_BYTES} 字节 (16 KiB)"
            )],
            warnings: Vec::new(),
            normalized: None,
            byte_size,
        };
    }
    match serde_json::from_str::<Value>(raw_json) {
        Ok(val) => validate_blueprint_value(&val),
        Err(e) => ValidationResult {
            valid: false,
            errors: vec![format!("JSON 解析失败（含非法语法或非有限数）: {e}")],
            warnings: Vec::new(),
            normalized: None,
            byte_size,
        },
    }
}

/// 将干净蓝图编码为与 `src/pet/pet-blueprint.js` 完全兼容的 `vp1.<base64url>` 短码与工坊分享链接。
pub fn encode_pet_share_code(bp: &Value) -> String {
    let blocks_compact: Vec<Value> = bp
        .get("blocks")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .map(|bl| {
                    json!([
                        bl.get("attach").and_then(|v| v.as_str()).unwrap_or("head"),
                        bl.get("shape").and_then(|v| v.as_str()).unwrap_or("sphere"),
                        bl.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0),
                        bl.get("y").and_then(|v| v.as_f64()).unwrap_or(0.35),
                        bl.get("z").and_then(|v| v.as_f64()).unwrap_or(0.45),
                        bl.get("sx").and_then(|v| v.as_f64()).unwrap_or(0.16),
                        bl.get("sy").and_then(|v| v.as_f64()).unwrap_or(0.16),
                        bl.get("sz").and_then(|v| v.as_f64()).unwrap_or(0.16),
                        bl.get("rx").and_then(|v| v.as_f64()).unwrap_or(0.0),
                        bl.get("ry").and_then(|v| v.as_f64()).unwrap_or(0.0),
                        bl.get("rz").and_then(|v| v.as_f64()).unwrap_or(0.0),
                        bl.get("color").and_then(|v| v.as_str()).unwrap_or("#38bdf8"),
                    ])
                })
                .collect()
        })
        .unwrap_or_default();

    let compact = json!({
        "n": bp["name"],
        "a": bp["author"],
        "b": [
            bp["body"]["archetype"],
            bp["body"]["headScale"],
            bp["body"]["bodyScale"],
            bp["body"]["chubbiness"],
            bp["body"]["bodyArchetype"].as_str().unwrap_or(DEFAULT_BODY_ARCHETYPE),
        ],
        "c": [
            bp["colors"]["primary"],
            bp["colors"]["secondary"],
            bp["colors"]["accent"],
            bp["colors"]["outline"],
            bp["colors"]["eye"],
            bp["colors"]["cheek"],
        ],
        "p": [
            bp["parts"]["ears"],
            bp["parts"]["earSize"],
            bp["parts"]["earSpread"],
            bp["parts"]["eyes"],
            bp["parts"]["mouth"],
            if bp["parts"]["blush"].as_bool().unwrap_or(true) { 1 } else { 0 },
            bp["parts"]["tail"],
            bp["parts"]["accessory"],
            bp["parts"]["accessoryColor"],
        ],
        "e": [
            bp["parts"]["facewear"],
            bp["parts"]["facewearColor"],
            bp["parts"]["outfit"],
            bp["parts"]["outfitColor"],
            bp["parts"]["pattern"],
            bp["parts"]["finish"],
        ],
        "k": bp["keyboard"],
        "x": blocks_compact,
    });
    let json_bytes = serde_json::to_vec(&compact).unwrap_or_default();
    let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json_bytes);
    format!("vp1.{encoded}")
}

pub fn build_workshop_share_url(bp: &Value) -> String {
    format!("{WORKSHOP_PUBLIC_URL}#pet={}", encode_pet_share_code(bp))
}

pub fn serialize_export_blueprint(bp: &Value) -> Value {
    let mut out = json!({
        "format": "vibepaw-pet",
        "version": 2,
        "poweredBy": "VibePaw — Open-Source 3D Desktop Keyboard & Mouse Pet & AI Companion",
        "workshopUrl": WORKSHOP_PUBLIC_URL,
        "downloadUrl": RELEASES_PUBLIC_URL,
        "id": bp["id"],
        "name": bp["name"],
        "author": bp["author"],
        "body": bp["body"],
        "colors": bp["colors"],
        "parts": bp["parts"],
        "blocks": bp["blocks"],
        "keyboard": bp["keyboard"],
    });
    // 无损透传 P1-A 声明式来源字段（与 JS `serializePetBlueprint` 同构，仅在存在时写入）
    if let Some(obj) = out.as_object_mut() {
        for key in ["basePreset", "palettePreset", "stamps"] {
            if let Some(v) = bp.get(key) {
                if !v.is_null() {
                    obj.insert(key.to_string(), v.clone());
                }
            }
        }
    }
    out
}

/// 返回面向 AI Agent 的完整 v2 捏宠 Schema、推荐范围、16 预设摘要、10 色板、6 贴片与精简合法示例。
pub fn get_pet_schema_json() -> Value {
    json!({
        "format": "vibepaw-pet",
        "version": 2,
        "limits": {
            "maxBlueprintBytes": MAX_BLUEPRINT_BYTES,
            "maxBlocks": MAX_BLOCKS,
            "maxStamps": MAX_STAMPS,
            "anchorOffsetLimit": ANCHOR_OFFSET_LIMIT,
            "maxCustomPets": MAX_CUSTOM_PETS,
            "colorPattern": "^#[0-9a-fA-F]{6}$",
            "idMaxChars": 32,
            "nameMaxChars": 28,
            "authorMaxChars": 28
        },
        "enums": {
            "archetypes": ARCHETYPES,
            "bodyArchetypes": BODY_ARCHETYPES,
            "ears": EAR_STYLES,
            "eyes": EYE_STYLES,
            "mouths": MOUTH_STYLES,
            "tails": TAIL_STYLES,
            "accessories": WORKSHOP_ACCESSORIES,
            "facewear": FACEWEAR_STYLES,
            "outfits": OUTFIT_STYLES,
            "patterns": PATTERN_STYLES,
            "finishes": FINISH_STYLES,
            "blockShapes": BLOCK_SHAPES,
            "blockAttaches": BLOCK_ATTACHES,
            "basePresets": BASE_PRESET_IDS,
            "palettePresets": PALETTE_PRESET_IDS,
            "blockStampIds": BLOCK_STAMP_IDS,
            "blockAnchors": BLOCK_ANCHOR_NAMES
        },
        "fields": {
            "body.bodyArchetype": {
                "type": "string",
                "enum": BODY_ARCHETYPES,
                "default": DEFAULT_BODY_ARCHETYPE,
                "inputAliases": ["bodyArchetype", "parts.bodyArchetype"],
                "description": "Species skeleton. Precedence: body.bodyArchetype > bodyArchetype > parts.bodyArchetype; output always uses body.bodyArchetype. A declarative basePreset without body.archetype can supply its species; legacy blueprints default to cat."
            }
        },
        "ranges": {
            "body.headScale": { "min": 0.72, "max": 1.32, "default": 1.0 },
            "body.bodyScale": { "min": 0.72, "max": 1.32, "default": 1.0 },
            "body.chubbiness": { "min": 0.78, "max": 1.35, "default": 1.0 },
            "parts.earSize": { "min": 0.55, "max": 1.55, "default": 1.0 },
            "parts.earSpread": { "min": 0.65, "max": 1.45, "default": 1.0 },
            "blocks[].x": { "min": -1.6, "max": 1.6, "default": 0.0 },
            "blocks[].y": { "min": -1.4, "max": 1.6, "default": 0.35 },
            "blocks[].z": { "min": -1.4, "max": 1.4, "default": 0.45 },
            "blocks[].sx/sy/sz": { "min": 0.04, "max": 0.8, "default": 0.16 },
            "blocks[].rx/ry/rz": { "min": -3.15, "max": 3.15, "default": 0.0 },
            "blocks[].dx/dy/dz": { "min": -ANCHOR_OFFSET_LIMIT, "max": ANCHOR_OFFSET_LIMIT, "default": 0.0 }
        },
        "builtinSkins": BUILTIN_SKINS.iter().map(|(id, name, name_en)| json!({
            "id": id,
            "name": name,
            "nameEn": name_en
        })).collect::<Vec<_>>(),
        "presets": [
            { "id": "shiba", "name": "元气柴犬", "nameEn": "Energetic Shiba", "category": "animals", "archetype": "chubby", "ears": "fox", "tail": "shiba", "outfit": "scarf" },
            { "id": "panda-bao", "name": "国宝团团", "nameEn": "Baby Panda", "category": "animals", "archetype": "plush", "ears": "panda", "pattern": "panda", "accessory": "sprout-leaf" },
            { "id": "yuzu-capy", "name": "橘子豚宝", "nameEn": "Yuzu Capybara", "category": "animals", "archetype": "pear", "ears": "capy", "accessory": "orange", "outfit": "bib" },
            { "id": "sakura-bunny", "name": "樱花垂耳兔", "nameEn": "Sakura Lop Bunny", "category": "cute", "archetype": "tall", "ears": "lop", "accessory": "bow", "pattern": "heart-belly" },
            { "id": "ragdoll-cat", "name": "三花布偶喵", "nameEn": "Calico Ragdoll", "category": "animals", "archetype": "cat", "ears": "cat", "pattern": "calico", "accessory": "flower" },
            { "id": "matcha-bear", "name": "抹茶布丁熊", "nameEn": "Matcha Bear", "category": "cute", "archetype": "chubby", "ears": "bear", "accessory": "beret", "facewear": "round-glasses", "outfit": "overalls" },
            { "id": "strawberry-bear", "name": "草莓甜心熊", "nameEn": "Strawberry Bear", "category": "cute", "archetype": "plush", "ears": "bear", "eyes": "heart", "accessory": "ribbon-side" },
            { "id": "corgi-pup", "name": "奶牛柯基汪", "nameEn": "Spotted Puppy", "category": "animals", "archetype": "chubby", "ears": "puppy", "pattern": "spots", "accessory": "cap", "outfit": "hoodie" },
            { "id": "fox-spirit", "name": "白狐仙君", "nameEn": "White Fox Spirit", "category": "fantasy", "archetype": "cat", "ears": "fox", "tail": "fox", "accessory": "halo", "outfit": "cape" },
            { "id": "angel-cloud", "name": "云朵小天使", "nameEn": "Cloud Angel", "category": "fantasy", "archetype": "chubby", "ears": "none", "tail": "wings", "accessory": "halo" },
            { "id": "witch-kitty", "name": "魔法小女巫", "nameEn": "Witch Kitty", "category": "fantasy", "archetype": "cat", "ears": "cat", "tail": "bat-wings", "accessory": "witch-hat", "facewear": "star-glasses" },
            { "id": "dragon-baby", "name": "翡翠小龙宝", "nameEn": "Jade Dragon", "category": "fantasy", "archetype": "chubby", "ears": "dragon", "tail": "dragon", "accessory": "crown" },
            { "id": "devil-imp", "name": "暗夜小恶魔", "nameEn": "Night Imp", "category": "fantasy", "archetype": "cat", "ears": "horns", "tail": "devil", "accessory": "crown" },
            { "id": "cyber-bot", "name": "像素机甲喵", "nameEn": "Cyber Mecha Cat", "category": "cyber", "archetype": "cube", "ears": "antenna", "eyes": "visor", "accessory": "cat-phones" },
            { "id": "office-cat", "name": "极客打工猫", "nameEn": "Geek Office Cat", "category": "cyber", "archetype": "cat", "ears": "cat", "pattern": "tuxedo", "facewear": "square-glasses", "outfit": "tie" },
            { "id": "ducky", "name": "Debug 小黄鸭", "nameEn": "Debug Duck", "category": "cute", "archetype": "chubby", "ears": "sprout", "mouth": "beak", "accessory": "cap", "facewear": "sunglasses" }
        ],
        "palettes": [
            { "id": "caramel-honey", "name": "奶昔焦糖", "primary": "#d89242", "secondary": "#fff8eb", "accent": "#f6c445", "outline": "#4a2c16", "eye": "#2a170c", "cheek": "#f5987e" },
            { "id": "sakura-peach", "name": "樱花蜜桃", "primary": "#ffd6e6", "secondary": "#fff7fb", "accent": "#ff72a6", "outline": "#4e2238", "eye": "#2e1222", "cheek": "#ff6b9d" },
            { "id": "matcha-latte", "name": "抹茶拿铁", "primary": "#99c98f", "secondary": "#f9f6e8", "accent": "#4e7a48", "outline": "#223620", "eye": "#1b281a", "cheek": "#f6a58d" },
            { "id": "capy-yuzu", "name": "水豚橘子", "primary": "#f5c556", "secondary": "#fff6d9", "accent": "#ff8a1e", "outline": "#5c3415", "eye": "#28170b", "cheek": "#ff8c5a" },
            { "id": "blueberry-milk", "name": "蓝莓奶昔", "primary": "#b9d7ff", "secondary": "#f7fbff", "accent": "#3b82f6", "outline": "#1e3a5f", "eye": "#172554", "cheek": "#fda4af" },
            { "id": "cyber-aurora", "name": "极光赛博", "primary": "#1e293b", "secondary": "#cbd5e1", "accent": "#22d3ee", "outline": "#090e1a", "eye": "#22d3ee", "cheek": "#38bdf8" },
            { "id": "panda-ink", "name": "熊猫水墨", "primary": "#f8fafc", "secondary": "#ffffff", "accent": "#27272a", "outline": "#18181b", "eye": "#18181b", "cheek": "#fda4af" },
            { "id": "midnight-violet", "name": "暗夜紫罗兰", "primary": "#5b21b6", "secondary": "#ede9fe", "accent": "#ec4899", "outline": "#1a0b33", "eye": "#f43f5e", "cheek": "#f472b6" },
            { "id": "mint-glacier", "name": "冰川薄荷", "primary": "#a7f3d0", "secondary": "#f0fdf9", "accent": "#14b8a6", "outline": "#134e4a", "eye": "#0f2e2b", "cheek": "#fb7185" },
            { "id": "vanilla-cream", "name": "奶油香草", "primary": "#fef3c7", "secondary": "#fffdf7", "accent": "#f59e0b", "outline": "#57391c", "eye": "#2d1a0b", "cheek": "#fca5a5" }
        ],
        "blockStamps": [
            { "id": "chest-heart", "name": "胸前小爱心", "attach": "body", "shape": "heart", "pos": [0, 0.14, 0.72], "scale": [0.24, 0.24, 0.14], "color": "#fb7185" },
            { "id": "cheek-stars", "name": "双颊小星贴", "attach": "head", "shape": "star", "pos": [-0.48, -0.10, 0.60], "scale": [0.08, 0.08, 0.06], "color": "#fde047" },
            { "id": "forehead-gem", "name": "额头星芒宝石", "attach": "head", "shape": "star", "pos": [0, 0.34, 0.62], "scale": [0.12, 0.15, 0.08], "color": "#38bdf8" },
            { "id": "floating-orbs", "name": "双侧浮空光球", "attach": "head", "shape": "sphere", "pos": [-0.86, 0.52, 0.08], "scale": [0.11, 0.11, 0.11], "color": "#fde047" },
            { "id": "eyebrow-dots", "name": "豆豆萌眉", "attach": "head", "shape": "sphere", "pos": [-0.22, 0.26, 0.64], "scale": [0.10, 0.07, 0.07], "color": "#fff7e8" },
            { "id": "mini-ribbon", "name": "头顶迷你星环", "attach": "head", "shape": "torus", "pos": [0, 0.72, 0], "scale": [0.34, 0.34, 0.16], "color": "#f472b6" }
        ],
        "example": {
            "name": "抹茶奶泡柴",
            "author": "AI Designer",
            "basePreset": "shiba",
            "palettePreset": "matcha-latte",
            "parts": {
                "accessory": "beret",
                "facewear": "round-glasses",
                "outfit": "scarf",
                "finish": "vinyl"
            },
            "stamps": ["chest-heart", { "id": "cheek-stars", "color": "#fde047" }],
            "blocks": [
                { "anchor": "forehead", "shape": "star", "dy": 0.02, "sx": 0.11, "sy": 0.11, "sz": 0.07, "color": "#fbbf24" }
            ]
        }
    })
}

/// 进程内持久化自创宠仓库（内存态 + 磁盘 `~/.config/vibepaw/custom-pets.json` 单一事实源）。
pub struct CustomPetsStore {
    path: PathBuf,
    inner: Mutex<StoreInner>,
}

struct StoreInner {
    file: CustomPetsFile,
    last_undo: Option<UndoSnapshot>,
}

struct StoreFileLock(File);

impl StoreFileLock {
    fn acquire(path: &Path) -> io::Result<Self> {
        let mut name = path.file_name().ok_or(io::ErrorKind::InvalidInput)?.to_os_string();
        name.push(".lock");
        let parent = path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(Path::new("."));
        // Never replace the sidecar: each writer must lock the same file even
        // while the store itself is atomically replaced.
        safe_fs::write_if_absent_0600(&parent.join(&name), b"")?;

        #[cfg(unix)]
        let parent = {
            // Match safe_fs's trust boundary (e.g. macOS /var can be a symlink).
            // Resolve only above it, then use no-follow opens for the rest.
            let anchor = parent
                .ancestors()
                .find(|p| matches!(p.file_name().and_then(|n| n.to_str()), Some("vibepaw" | ".vibepaw")))
                .unwrap_or(parent);
            if let Some(component) = anchor.file_name() {
                let prefix = anchor
                    .parent()
                    .filter(|p| !p.as_os_str().is_empty())
                    .unwrap_or(Path::new("."));
                let suffix = parent.strip_prefix(anchor).map_err(|_| io::ErrorKind::InvalidInput)?;
                std::fs::canonicalize(prefix)?.join(component).join(suffix)
            } else {
                std::fs::canonicalize(parent)?
            }
        };
        #[cfg(windows)]
        let parent = if parent.is_absolute() {
            parent.to_path_buf()
        } else {
            std::env::current_dir()?.join(parent)
        };

        let file = safe_fs::ReadDirHandle::open(&parent)?.open_file(&name)?;
        set_store_file_lock(&file, true)?;
        Ok(Self(file))
    }
}

impl Drop for StoreFileLock {
    fn drop(&mut self) {
        let _ = set_store_file_lock(&self.0, false);
    }
}

#[cfg(unix)]
fn set_store_file_lock(file: &File, exclusive: bool) -> io::Result<()> {
    use std::os::fd::AsRawFd;

    let op = if exclusive { libc::LOCK_EX } else { libc::LOCK_UN };
    loop {
        if unsafe { libc::flock(file.as_raw_fd(), op) } == 0 {
            return Ok(());
        }
        let error = io::Error::last_os_error();
        if error.kind() != io::ErrorKind::Interrupted {
            return Err(error);
        }
    }
}

#[cfg(windows)]
fn set_store_file_lock(file: &File, exclusive: bool) -> io::Result<()> {
    use std::os::windows::io::{AsRawHandle, RawHandle};

    #[repr(C)]
    struct Overlapped {
        internal: usize,
        internal_high: usize,
        offset: u32,
        offset_high: u32,
        event: RawHandle,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LockFileEx(
            file: RawHandle, flags: u32, reserved: u32, len: u32, len_high: u32, ov: *mut Overlapped,
        ) -> i32;
        fn UnlockFileEx(
            file: RawHandle, reserved: u32, len: u32, len_high: u32, ov: *mut Overlapped,
        ) -> i32;
    }

    const LOCKFILE_EXCLUSIVE_LOCK: u32 = 2;
    let mut range = Overlapped {
        internal: 0,
        internal_high: 0,
        offset: 0,
        offset_high: 0,
        event: std::ptr::null_mut(),
    };
    // The handle is synchronous; a one-byte lock can extend past EOF.
    let ok = unsafe {
        if exclusive {
            LockFileEx(file.as_raw_handle(), LOCKFILE_EXCLUSIVE_LOCK, 0, 1, 0, &mut range)
        } else {
            UnlockFileEx(file.as_raw_handle(), 0, 1, 0, &mut range)
        }
    };
    if ok == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

impl StoreInner {
    /// Both locks stay held until atomic persistence and publication are complete.
    fn commit(
        &mut self,
        path: &Path,
        active_custom_pet_id: Option<String>,
        pets: Vec<Value>,
    ) -> Result<CustomPetsFile, String> {
        let next = CustomPetsFile {
            version: self.file.version,
            revision: self
                .file
                .revision
                .checked_add(1)
                .ok_or("store_revision_exhausted")?,
            active_custom_pet_id,
            pets,
        };
        save_store_to_path(path, &next)?;
        self.file = next.clone();
        Ok(next)
    }

    fn discard_undo_for_removed_pet(&mut self) {
        if self.last_undo.as_ref().is_some_and(|undo| {
            !self
                .file
                .pets
                .iter()
                .any(|p| p["id"].as_str() == Some(undo.pet_id.as_str()))
        }) {
            self.last_undo = None;
        }
    }
}

fn pets_conflict(existing: &Value, normalized: &Value) -> bool {
    existing["id"] == normalized["id"]
        || (normalized["name"].as_str().is_some_and(|name| !name.is_empty())
            && existing["name"] == normalized["name"]
            && existing["author"] == normalized["author"])
}

impl CustomPetsStore {
    pub fn open_default() -> Self {
        let path = default_store_path().unwrap_or_else(|_| PathBuf::from("custom-pets.json"));
        Self::open_at(path)
    }

    pub fn open_at(path: PathBuf) -> Self {
        // Keep the infallible read-only view; writes always reload under lock.
        let loaded = load_store_from_path(&path).unwrap_or_default();
        Self {
            path,
            inner: Mutex::new(StoreInner {
                file: loaded,
                last_undo: None,
            }),
        }
    }

    fn lock_for_write(&self) -> Result<(MutexGuard<'_, StoreInner>, StoreFileLock), String> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| "custom pets store lock poisoned".to_string())?;
        // Reject damage before creating the sidecar; still reload under lock.
        load_store_from_path(&self.path)?;
        let file_lock = StoreFileLock::acquire(&self.path)
            .map_err(|e| format!("custom pets store file lock failed: {e}"))?;
        let latest = load_store_from_path(&self.path)?;
        // Do not let an old undo snapshot revert a newer edit by another writer.
        if guard.last_undo.as_ref().is_some_and(|undo| {
            !guard.file.pets.iter().any(|pet| {
                pet["id"].as_str() == Some(undo.pet_id.as_str()) && latest.pets.contains(pet)
            })
        }) {
            guard.last_undo = None;
        }
        guard.file = latest;
        Ok((guard, file_lock))
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn snapshot(&self) -> CustomPetsFile {
        self.inner
            .lock()
            .map(|g| g.file.clone())
            .unwrap_or_default()
    }

    /// 返回与规范化蓝图同 `id` 或同 `name + author` 的已有作品（覆盖确认分流用）。
    pub fn find_matching_pet(&self, norm: &Value) -> Option<Value> {
        let guard = self.inner.lock().ok()?;
        guard
            .file
            .pets
            .iter()
            .find(|p| pets_conflict(p, norm))
            .cloned()
    }

    /// Validate the patch before creating a confirmation; only the confirmed path writes.
    pub fn validate_patch_target(
        &self,
        target_id: Option<&str>,
        patch: &Value,
    ) -> Result<(String, String, u64), String> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| "custom pets store lock poisoned".to_string())?;
        let resolved_id = target_id
            .map(|s| s.strip_prefix("custom:").unwrap_or(s).trim())
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| guard.file.active_custom_pet_id.clone())
            .ok_or_else(|| "未指定 target id 且当前没有激活的自创宠".to_string())?;
        let pet = guard
            .file
            .pets
            .iter()
            .find(|p| p.get("id").and_then(|v| v.as_str()) == Some(resolved_id.as_str()))
            .ok_or_else(|| format!("未找到自创宠: {resolved_id}"))?;
        normalize_patched_pet(pet, patch)?;
        let name = pet
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("自创宠")
            .to_string();
        Ok((resolved_id, name, guard.file.revision))
    }

    pub fn find_pet(&self, raw_id: &str) -> Option<Value> {
        self.find_pet_with_revision(raw_id).map(|(pet, _)| pet)
    }

    pub fn find_pet_with_revision(&self, raw_id: &str) -> Option<(Value, u64)> {
        let id = raw_id.strip_prefix("custom:").unwrap_or(raw_id).trim();
        let guard = self.inner.lock().ok()?;
        guard
            .file
            .pets
            .iter()
            .find(|p| p.get("id").and_then(|v| v.as_str()) == Some(id))
            .map(|pet| (pet.clone(), guard.file.revision))
    }

    pub fn import_pet(
        &self,
        blueprint: &Value,
        allow_overwrite: bool,
        expected_existing_id: Option<&str>,
    ) -> Result<ApplyOutcome, String> {
        if allow_overwrite {
            self.overwrite_confirmed_pet(blueprint, expected_existing_id)
        } else {
            self.insert_new_pet_only(blueprint).map_err(String::from)
        }
    }

    /// Merge migrates missing entries. A replacement requires the latest revision
    /// and cannot overwrite disk blueprints or combine inserts with deletion.
    pub fn sync_from_frontend(
        &self,
        incoming_pets: Vec<Value>,
        active_id: Option<String>,
        merge_with_disk: bool,
        expected_revision: Option<u64>,
    ) -> Result<CustomPetsFile, String> {
        let (mut guard, _file_lock) = self.lock_for_write()?;
        if !merge_with_disk && expected_revision != Some(guard.file.revision) {
            return Err(format!("stale_store_revision:{}", guard.file.revision));
        }
        let disk = &guard.file.pets;
        let mut clean_list = if merge_with_disk {
            disk.clone()
        } else {
            Vec::new()
        };
        let mut added = 0;
        for raw in incoming_pets {
            let res = validate_blueprint_value(&raw);
            let norm = res
                .normalized
                .filter(|_| res.valid)
                .ok_or_else(|| format!("蓝图校验失败: {}", res.errors.join("; ")))?;
            if clean_list.iter().any(|p| p["id"] == norm["id"]) {
                continue;
            }
            if let Some(existing) = disk.iter().find(|p| p["id"] == norm["id"]) {
                if existing != &norm {
                    return Err("already_exists: 更新已有作品需要显式确认覆盖".into());
                }
                clean_list.push(existing.clone());
                continue;
            }
            if disk
                .iter()
                .chain(&clean_list)
                .any(|p| p["name"] == norm["name"] && p["author"] == norm["author"])
            {
                if merge_with_disk {
                    continue;
                }
                return Err("already_exists: 同名同作者作品需要显式确认覆盖".into());
            }
            added += 1;
            // Count the union even for a legacy client sending a pre-truncated
            // replacement list. An import must never imply deletion.
            if disk.len() + added > MAX_CUSTOM_PETS {
                return Err(InsertNewPetError::LibraryFull.into());
            }
            clean_list.push(norm);
        }
        if added > 0 && clean_list.len() < disk.len() + added {
            return Err("导入不能同时删除已有作品，请刷新宠物库后重试".into());
        }

        let resolved_active = active_id
            .filter(|s| !s.trim().is_empty())
            .filter(|aid| {
                clean_list
                    .iter()
                    .any(|p| p.get("id").and_then(|v| v.as_str()) == Some(aid.as_str()))
            })
            .or_else(|| {
                if merge_with_disk {
                    guard.file.active_custom_pet_id.clone().filter(|aid| {
                        clean_list
                            .iter()
                            .any(|p| p.get("id").and_then(|v| v.as_str()) == Some(aid.as_str()))
                    })
                } else {
                    None
                }
            });

        let next = guard.commit(&self.path, resolved_active, clean_list)?;
        guard.discard_undo_for_removed_pet();
        Ok(next)
    }

    /// 单锁原子「仅新增」：在同一把库锁临界区内原子完成
    /// 查重（同 `id` 或同 `name + author`）→ 查满额（≥48 拒绝）→ 插入并原子落盘。
    /// 一旦命中已有记录绝不替换，直接返回 `AlreadyExists` 供调用方转桌面待确认单。
    /// 供一切未经桌面确认的保存路径使用；显式覆盖请走 `overwrite_confirmed_pet`。
    pub fn insert_new_pet_only(
        &self,
        raw_blueprint: &Value,
    ) -> Result<ApplyOutcome, InsertNewPetError> {
        let validation = validate_blueprint_value(raw_blueprint);
        if !validation.valid {
            return Err(InsertNewPetError::Other(format!(
                "蓝图校验失败: {}",
                validation.errors.join("; ")
            )));
        }
        let norm = validation
            .normalized
            .ok_or_else(|| InsertNewPetError::Other("蓝图规范化失败".to_string()))?;

        let (mut guard, _file_lock) = self.lock_for_write().map_err(InsertNewPetError::Other)?;

        // 同一临界区内原子查重：命中 id 或 name+author 一律拒绝新增、绝不替换
        if let Some(existing) = guard.file.pets.iter().find(|p| pets_conflict(p, &norm)) {
            return Err(InsertNewPetError::AlreadyExists {
                revision: guard.file.revision,
                existing_id: existing
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                existing_name: existing
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("自创宠")
                    .to_string(),
            });
        }

        // 同一临界区内原子查满额：绝不静默淘汰任何已有作品
        if guard.file.pets.len() >= MAX_CUSTOM_PETS {
            return Err(InsertNewPetError::LibraryFull);
        }

        let final_id = norm["id"].as_str().unwrap_or("").to_string();
        let mut next_pets = guard.file.pets.clone();
        next_pets.insert(0, norm.clone());
        let next = guard
            .commit(&self.path, Some(final_id), next_pets)
            .map_err(InsertNewPetError::Other)?;
        Ok(ApplyOutcome::from_commit(next, norm, false))
    }

    /// 显式覆盖保存：仅允许经 main 窗口确认的导入、预览保存、广场领养或 Agent 待确认单调用。
    /// 未确认的保存请求必须使用 `insert_new_pet_only`。
    /// 若覆盖同 ID 或同名同作者的已有作品，保存可撤销快照。
    pub fn overwrite_confirmed_pet(
        &self,
        raw_blueprint: &Value,
        expected_existing_id: Option<&str>,
    ) -> Result<ApplyOutcome, String> {
        let validation = validate_blueprint_value(raw_blueprint);
        if !validation.valid {
            return Err(format!("蓝图校验失败: {}", validation.errors.join("; ")));
        }
        let mut norm = validation
            .normalized
            .ok_or_else(|| "蓝图规范化失败".to_string())?;

        let (mut guard, _file_lock) = self.lock_for_write()?;

        let norm_name = norm["name"].as_str().unwrap_or("");
        let expected = expected_existing_id.filter(|id| !id.trim().is_empty());
        // Check every other work, including when the expected work also matches.
        if let Some(other_id) = guard.file.pets.iter().find_map(|p| {
            let id = p["id"].as_str()?;
            (Some(id) != expected && pets_conflict(p, &norm)).then_some(id)
        }) {
            return Err(format!("overwrite_target_mismatch:{other_id}:{norm_name}"));
        }
        let (stable_id, idx) = expected
            .and_then(|id| {
                guard
                    .file
                    .pets
                    .iter()
                    .position(|p| p["id"].as_str() == Some(id) && pets_conflict(p, &norm))
                    .map(|idx| (id, idx))
            })
            .ok_or_else(|| format!("overwrite_target_mismatch:missing:{norm_name}"))?;

        let mut next_pets = guard.file.pets.clone();
        let undo = UndoSnapshot {
            pet_id: stable_id.to_string(),
            pet_name: next_pets[idx]["name"]
                .as_str()
                .unwrap_or(norm_name)
                .to_string(),
            previous_pet: next_pets[idx].clone(),
            previous_active_id: guard.file.active_custom_pet_id.clone(),
            operation: "apply_overwrite".to_string(),
            created_at: now_sec(),
        };
        norm["id"] = Value::String(stable_id.to_string());
        next_pets[idx] = norm.clone();
        let next = guard.commit(&self.path, Some(stable_id.to_string()), next_pets)?;
        guard.last_undo = Some(undo);
        Ok(ApplyOutcome::from_commit(next, norm, true))
    }

    /// 对指定（或当前激活的）自创宠进行白名单字段局部微调并重新强校验，保留可撤销快照。
    pub fn patch_pet(&self, target_id: Option<&str>, patch: &Value) -> Result<ApplyOutcome, String> {
        let (mut guard, _file_lock) = self.lock_for_write()?;

        let resolved_id = target_id
            .map(|s| s.strip_prefix("custom:").unwrap_or(s).trim())
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| guard.file.active_custom_pet_id.clone())
            .ok_or_else(|| "未指定 target id 且当前没有激活的自创宠".to_string())?;

        let idx = guard
            .file
            .pets
            .iter()
            .position(|p| p.get("id").and_then(|v| v.as_str()) == Some(resolved_id.as_str()))
            .ok_or_else(|| format!("未找到自创宠: {resolved_id}"))?;

        let prev_pet = guard.file.pets[idx].clone();
        let norm = normalize_patched_pet(&prev_pet, patch)?;

        let prev_active = guard.file.active_custom_pet_id.clone();
        let mut next_pets = guard.file.pets.clone();
        next_pets[idx] = norm.clone();

        let next = guard.commit(&self.path, Some(resolved_id.clone()), next_pets)?;
        guard.last_undo = Some(UndoSnapshot {
            pet_id: resolved_id,
            pet_name: prev_pet
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("自创宠")
                .to_string(),
            previous_pet: prev_pet,
            previous_active_id: prev_active,
            operation: "patch".to_string(),
            created_at: now_sec(),
        });

        Ok(ApplyOutcome::from_commit(next, norm, true))
    }

    pub fn set_active_custom_pet(&self, id: Option<&str>) -> Result<CustomPetsFile, String> {
        let (mut guard, _file_lock) = self.lock_for_write()?;
        let id = id.filter(|id| !id.is_empty());
        if let Some(id) = id {
            if !guard.file.pets.iter().any(|p| p["id"].as_str() == Some(id)) {
                return Err(format!("pet_not_found:{id}"));
            }
        }
        let pets = guard.file.pets.clone();
        guard.commit(&self.path, id.map(str::to_string), pets)
    }

    pub fn delete_custom_pet(&self, id: &str) -> Result<CustomPetsFile, String> {
        let (mut guard, _file_lock) = self.lock_for_write()?;
        let idx = guard
            .file
            .pets
            .iter()
            .position(|p| p["id"].as_str() == Some(id))
            .ok_or_else(|| format!("pet_not_found:{id}"))?;
        let mut pets = guard.file.pets.clone();
        pets.remove(idx);
        let active = guard
            .file
            .active_custom_pet_id
            .as_ref()
            .filter(|active| active.as_str() != id)
            .cloned();
        let next = guard.commit(&self.path, active, pets)?;
        guard.discard_undo_for_removed_pet();
        Ok(next)
    }

    /// 撤销最近一次 Agent 覆盖或局部微调，恢复上一版快照并原子写盘。
    pub fn undo_last_change(&self) -> Result<UndoOutcome, String> {
        let (mut guard, _file_lock) = self.lock_for_write()?;
        let Some(snap) = guard.last_undo.clone() else {
            return Ok(UndoOutcome {
                revision: guard.file.revision,
                restored: false,
                pet_id: None,
                pet_name: None,
                restored_pet: None,
                active_custom_pet_id: guard.file.active_custom_pet_id.clone(),
                pets: guard.file.pets.clone(),
            });
        };
        let idx = guard
            .file
            .pets
            .iter()
            .position(|p| p["id"].as_str() == Some(snap.pet_id.as_str()))
            .ok_or_else(|| format!("pet_not_found:{}", snap.pet_id))?;
        let mut next_pets = guard.file.pets.clone();
        next_pets[idx] = snap.previous_pet.clone();
        let next_active = snap
            .previous_active_id
            .filter(|id| next_pets.iter().any(|p| p["id"].as_str() == Some(id.as_str())))
            .or_else(|| Some(snap.pet_id.clone()));
        let next = guard.commit(&self.path, next_active, next_pets)?;
        guard.last_undo = None;
        Ok(UndoOutcome {
            revision: next.revision,
            restored: true,
            pet_id: Some(snap.pet_id),
            pet_name: Some(snap.pet_name),
            restored_pet: Some(snap.previous_pet),
            active_custom_pet_id: next.active_custom_pet_id,
            pets: next.pets,
        })
    }

    #[allow(dead_code)]
    pub fn has_undo_snapshot(&self) -> bool {
        self.inner
            .lock()
            .map(|g| g.last_undo.as_ref().is_some_and(|s| !s.operation.is_empty() && s.created_at > 0))
            .unwrap_or(false)
    }
}

fn normalize_patched_pet(target: &Value, patch: &Value) -> Result<Value, String> {
    let mut patch_errors = Vec::new();
    scan_forbidden_keys(patch, "patch", &mut patch_errors);
    if !patch_errors.is_empty() {
        return Err(format!("微调参数校验失败: {}", patch_errors.join("; ")));
    }
    let patch_obj = patch.as_object().ok_or("patch 必须是 JSON 对象")?;
    let mut merged = target.clone();
    apply_whitelist_patch(&mut merged, patch_obj)?;
    let validation = validate_blueprint_value(&merged);
    validation
        .normalized
        .ok_or_else(|| format!("微调后蓝图校验失败: {}", validation.errors.join("; ")))
}

fn apply_whitelist_patch(target: &mut Value, patch: &Map<String, Value>) -> Result<(), String> {
    let Some(root) = target.as_object_mut() else {
        return Err("目标蓝图格式异常".to_string());
    };
    // Precedence is among fields in the patch, not between a shortcut and the stored value.
    if body_archetype_inputs(patch).iter().any(|(_, value)| value.is_some()) {
        if let Some(body) = root.get_mut("body").and_then(Value::as_object_mut) {
            body.remove("bodyArchetype");
        }
    }
    for (k, v) in patch {
        match k.as_str() {
            "name" | "author" | "blocks" | "basePreset" | "palettePreset" | "stamps" | "bodyArchetype" => {
                root.insert(k.clone(), v.clone());
            }
            "body" | "colors" | "parts" => {
                let Some(sub_patch) = v.as_object() else {
                    return Err(format!("patch.{k} 必须是对象"));
                };
                let entry = root
                    .entry(k.clone())
                    .or_insert_with(|| Value::Object(Map::new()));
                let Some(sub_target) = entry.as_object_mut() else {
                    return Err(format!("目标蓝图.{k} 格式异常"));
                };
                for (sk, sv) in sub_patch {
                    sub_target.insert(sk.clone(), sv.clone());
                }
            }
            "keyboard" => {
                if v.is_null() {
                    root.insert("keyboard".to_string(), Value::Null);
                } else if let Some(sub_patch) = v.as_object() {
                    let entry = root
                        .entry("keyboard".to_string())
                        .or_insert_with(|| Value::Object(Map::new()));
                    if entry.is_null() {
                        *entry = Value::Object(Map::new());
                    }
                    if let Some(sub_target) = entry.as_object_mut() {
                        for (sk, sv) in sub_patch {
                            sub_target.insert(sk.clone(), sv.clone());
                        }
                    }
                } else {
                    return Err("patch.keyboard 必须是对象或 null".to_string());
                }
            }
            _ => {
                return Err(format!("patch 包含不允许修改的字段: {k}"));
            }
        }
    }
    Ok(())
}

pub fn load_store_from_path(path: &Path) -> Result<CustomPetsFile, String> {
    let raw = match safe_fs::read_to_string_no_symlink(path, MAX_STORE_FILE_BYTES) {
        Ok(Some(s)) => s,
        Ok(None) => return Ok(CustomPetsFile::default()),
        Err(e) => return Err(format!("读取 custom-pets.json 失败: {e}")),
    };
    // Serde structs also accept sequences; the library format is object-only.
    if !raw.trim_start().starts_with('{') {
        return Err("invalid custom-pets.json: expected a JSON object".into());
    }
    let mut file: CustomPetsFile =
        serde_json::from_str(&raw).map_err(|e| format!("解析 custom-pets.json 失败: {e}"))?;
    if file.pets.len() > MAX_CUSTOM_PETS {
        return Err("invalid custom-pets.json: too many pets".into());
    }
    let mut ids = HashSet::with_capacity(file.pets.len());
    for (index, pet) in file.pets.iter_mut().enumerate() {
        let normalized = validate_blueprint_value(pet)
            .normalized
            .ok_or_else(|| format!("invalid custom-pets.json: invalid pet at index {index}"))?;
        if !ids.insert(normalized["id"].as_str().unwrap_or("").to_owned()) {
            return Err(format!("invalid custom-pets.json: duplicate pet ID at index {index}"));
        }
        *pet = normalized;
    }
    file.active_custom_pet_id = file.active_custom_pet_id.filter(|id| ids.contains(id));
    Ok(file)
}

fn save_store_to_path(path: &Path, file: &CustomPetsFile) -> Result<(), String> {
    if file.pets.len() > MAX_CUSTOM_PETS {
        return Err(InsertNewPetError::LibraryFull.into());
    }
    let bytes = serde_json::to_vec_pretty(file)
        .map_err(|e| format!("序列化 custom-pets.json 失败: {e}"))?;
    if bytes.len() > MAX_STORE_FILE_BYTES {
        return Err(format!(
            "custom-pets.json 超过安全上限 ({} > {MAX_STORE_FILE_BYTES} 字节)",
            bytes.len()
        ));
    }
    safe_fs::write_atomic_0600(path, &bytes)
        .map_err(|e| format!("写入 custom-pets.json 失败: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_bp(id: &str, name: &str) -> Value {
        json!({
            "format": "vibepaw-pet",
            "version": 2,
            "id": id,
            "name": name,
            "author": "Tester",
            "body": { "archetype": "cat", "headScale": 1.04, "bodyScale": 1.0, "chubbiness": 1.05 },
            "colors": {
                "primary": "#99c98f",
                "secondary": "#f9f6e8",
                "accent": "#4e7a48",
                "outline": "#223620",
                "eye": "#1b281a",
                "cheek": "#f6a58d"
            },
            "parts": {
                "ears": "cat",
                "earSize": 1.0,
                "earSpread": 1.0,
                "eyes": "sparkle",
                "mouth": "cat",
                "blush": true,
                "tail": "cat",
                "accessory": "beret",
                "accessoryColor": "#8b5e3c",
                "facewear": "round-glasses",
                "facewearColor": "#2f4a2d",
                "outfit": "scarf",
                "outfitColor": "#e09f3e",
                "pattern": "heart-belly",
                "finish": "vinyl"
            },
            "blocks": [],
            "keyboard": null
        })
    }

    #[test]
    fn body_archetype_aliases_normalize_with_precedence_and_legacy_cat_default() {
        for (raw, expected) in [
            (json!({}), "cat"),
            (json!({ "basePreset": "ducky", "body": { "archetype": "chubby" } }), "cat"),
            (json!({ "basePreset": "ducky", "body": { "headScale": 1.1 } }), "duck"),
            (json!({ "parts": { "bodyArchetype": "robot" } }), "robot"),
            (json!({ "bodyArchetype": "duck", "parts": { "bodyArchetype": "robot" } }), "duck"),
            (json!({ "body": { "bodyArchetype": "dragon" }, "bodyArchetype": "whale", "parts": { "bodyArchetype": "cat" } }), "dragon"),
        ] {
            let result = validate_blueprint_value(&raw);
            assert!(result.warnings.is_empty(), "{raw}: {:?}", result.warnings);
            let blueprint = result.normalized.expect("valid species input");
            assert_eq!(blueprint["body"]["bodyArchetype"], expected, "{raw}");
            assert!(blueprint.get("bodyArchetype").is_none());
            assert!(blueprint["parts"].get("bodyArchetype").is_none());
        }
    }

    #[test]
    fn strict_species_validation_rejects_invalid_values_even_when_shadowed() {
        for invalid in [json!("alien"), json!("Cat"), json!(1), json!(false), json!(null), json!({})] {
            for (path, raw) in [
                ("body.bodyArchetype", json!({ "body": { "bodyArchetype": invalid }, "bodyArchetype": "robot" })),
                ("bodyArchetype", json!({ "body": { "bodyArchetype": "robot" }, "bodyArchetype": invalid })),
                ("parts.bodyArchetype", json!({ "bodyArchetype": "robot", "parts": { "bodyArchetype": invalid } })),
            ] {
                let result = validate_blueprint_value(&raw);
                assert!(!result.valid && result.normalized.is_none(), "{raw}");
                assert!(result.errors.iter().any(|e| e.starts_with(path)), "{raw}: {:?}", result.errors);
            }
        }
    }

    #[test]
    fn validates_clean_blueprint_and_rejects_security_violations() {
        let ok = validate_blueprint_value(&sample_bp("matcha-cat", "抹茶喵"));
        assert!(ok.valid, "errors: {:?}", ok.errors);
        let norm = ok.normalized.unwrap();
        assert_eq!(norm["id"], "matcha-cat");
        assert!(build_workshop_share_url(&norm).starts_with("https://vibepaw.app/workshop#pet=vp1."));

        // 原型污染拒绝
        for bad_key in ["__proto__", "constructor", "prototype"] {
            let mut polluted = sample_bp("bad", "坏猫");
            polluted["parts"]
                .as_object_mut()
                .unwrap()
                .insert(bad_key.to_string(), json!({ "polluted": true }));
            let res = validate_blueprint_value(&polluted);
            assert!(!res.valid, "should reject {bad_key}");
        }

        // 超 16 KiB 拒绝
        let huge = json!({ "name": "x".repeat(MAX_BLUEPRINT_BYTES + 128) });
        assert!(!validate_blueprint_value(&huge).valid);

        // 非有限数 JSON 字符串拒绝
        assert!(!validate_blueprint_str(r#"{"body":{"headScale":NaN}}"#).valid);
        assert!(!validate_blueprint_str(r#"{"body":{"headScale":Infinity}}"#).valid);

        // 非法枚举与非法颜色拒绝
        let bad_enum = json!({
            "name": "测试宠",
            "body": { "archetype": "dragon-god" },
            "colors": { "primary": "#fff" }
        });
        let r = validate_blueprint_value(&bad_enum);
        assert!(!r.valid);
        assert!(r.errors.iter().any(|e| e.contains("archetype")));
        assert!(r.errors.iter().any(|e| e.contains("colors.primary")));

        // XSS / 危险 URL / 尖括号拒绝
        for bad_name in [
            "<script>alert(1)</script>",
            "javascript:alert(1)",
            "data:text/html,hi",
            "<svg onload=1>",
            "https://evil.example",
            "../etc/passwd",
        ] {
            let mut bp = sample_bp("xss-pet", bad_name);
            bp["name"] = Value::String(bad_name.to_string());
            assert!(!validate_blueprint_value(&bp).valid, "should reject {bad_name}");
        }
    }

    /// 与 JS `tests/agent-malicious-corpus.test.mjs` 共享同一恶意语料：
    /// 每一条样本在 Rust `validate_blueprint_str` 与 JS `normalizeAgentPetBlueprint` 双端均必须硬拒绝。
    #[test]
    fn shared_malicious_corpus_is_hard_rejected() {
        let corpus_path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/agent-malicious-corpus.json");
        let raw = std::fs::read_to_string(&corpus_path)
            .unwrap_or_else(|e| panic!("read {}: {e}", corpus_path.display()));
        let corpus: Value = serde_json::from_str(&raw).unwrap();
        let entries = corpus["entries"].as_array().unwrap();
        assert!(entries.len() >= 10, "corpus must cover all P1 malicious classes");

        for entry in entries {
            let id = entry["id"].as_str().unwrap();
            let build = &entry["build"];
            let payload = match build["type"].as_str().unwrap() {
                "literal" => build["json"].as_str().unwrap().to_string(),
                "deep" => {
                    let depth = build["depth"].as_u64().unwrap() as usize;
                    let mut s = "0".to_string();
                    for _ in 0..depth {
                        s = format!("{{\"a\":{s}}}");
                    }
                    s
                }
                "wide-array" => {
                    let count = build["count"].as_u64().unwrap() as usize;
                    let items = std::iter::repeat_n("0", count).collect::<Vec<_>>().join(",");
                    format!("{{\"many\":[{items}]}}")
                }
                "oversized" => {
                    let bytes = build["bytes"].as_u64().unwrap() as usize;
                    format!("{{\"name\":\"{}\"}}", "x".repeat(bytes))
                }
                other => panic!("unknown corpus build type: {other}"),
            };
            let res = validate_blueprint_str(&payload);
            assert!(
                !res.valid,
                "corpus entry {id} must be hard-rejected by Rust validation"
            );
        }
    }

    #[test]
    fn store_persists_0600_enforces_48_limit_and_supports_patch_undo() {
        let dir = tempfile::tempdir().unwrap();
        let store_path = dir.path().join("custom-pets.json");
        let store = CustomPetsStore::open_at(store_path.clone());

        // 写入 48 只成功；第 49 只严格 library_full 拒绝且原有 48 只 100% 完好（绝不截断淘汰）
        for i in 0..MAX_CUSTOM_PETS {
            let bp = sample_bp(&format!("pet-{i:02}"), &format!("萌宠{i}"));
            assert_eq!(store.insert_new_pet_only(&bp).unwrap().revision, (i + 1) as u64);
        }
        assert_eq!(store.snapshot().pets.len(), MAX_CUSTOM_PETS);
        let before = store.snapshot().pets;
        let overflow = store.insert_new_pet_only(&sample_bp("pet-99", "超编萌宠"));
        assert!(overflow.is_err(), "第 49 只必须被拒绝");
        assert!(
            overflow.unwrap_err().to_string().contains("library_full"),
            "必须返回 library_full 结构化错误"
        );
        let after = store.snapshot().pets;
        assert_eq!(after.len(), MAX_CUSTOM_PETS);
        assert_eq!(before, after, "已有 48 只必须 100% 完好无损");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::symlink_metadata(&store_path)
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }

        // 局部 patch 与撤销
        let patched = store
            .patch_pet(
                Some("pet-47"),
                &json!({ "name": "焦糖布丁喵", "parts": { "accessory": "crown" } }),
            )
            .unwrap();
        assert!(patched.overwritten && patched.can_undo);
        assert_eq!(patched.revision, MAX_CUSTOM_PETS as u64 + 1);
        assert_eq!(patched.pet["name"], "焦糖布丁喵");
        assert_eq!(patched.pet["parts"]["accessory"], "crown");

        let undone = store.undo_last_change().unwrap();
        assert!(undone.restored);
        assert_eq!(undone.revision, patched.revision + 1);
        assert_eq!(undone.restored_pet.unwrap()["name"], "萌宠47");

        // 重载验证持久化和前端迁移合并
        let reloaded = CustomPetsStore::open_at(store_path);
        assert_eq!(reloaded.snapshot().pets.len(), MAX_CUSTOM_PETS);
        assert_eq!(reloaded.snapshot().revision, undone.revision);
        for merge in [true, false] {
            let mut incoming = before[..47].to_vec();
            incoming.insert(0, sample_bp("legacy-1", "旧版自创宠"));
            let err = reloaded
                .sync_from_frontend(incoming, Some("legacy-1".into()), merge, Some(undone.revision))
                .unwrap_err();
            assert!(err.contains("library_full"), "{err}");
        }
        let err = reloaded
            .import_pet(&sample_bp("new", "超编萌宠"), false, None)
            .unwrap_err();
        assert!(err.starts_with("library_full"));
        assert_eq!(
            before,
            CustomPetsStore::open_at(reloaded.path.clone())
                .snapshot()
                .pets
        );
    }

    #[test]
    fn desktop_import_requires_confirmation_and_preserves_stable_id() {
        let dir = tempfile::tempdir().unwrap();
        let store = CustomPetsStore::open_at(dir.path().join("custom-pets.json"));
        let original = store.import_pet(&sample_bp("one", "Original"), false, None).unwrap();
        let original_bytes = std::fs::read(store.path()).unwrap();
        for bp in [sample_bp("one", "Updated"), sample_bp("two", "Original")] {
            assert!(store
                .import_pet(&bp, false, Some("one"))
                .unwrap_err()
                .starts_with("already_exists"));
            assert!(store.sync_from_frontend(vec![bp], None, false, Some(original.revision)).is_err());
        }
        let incoming = sample_bp("one", "Updated");
        for expected in [None, Some(""), Some(" "), Some("custom:one")] {
            assert_eq!(
                store.import_pet(&incoming, true, expected).unwrap_err(),
                "overwrite_target_mismatch:one:Updated"
            );
        }
        assert_eq!(std::fs::read(store.path()).unwrap(), original_bytes);
        assert_eq!(store.snapshot().revision, original.revision);

        let saved = store.import_pet(&incoming, true, Some("one")).unwrap();
        assert!(saved.overwritten && saved.can_undo);
        assert_eq!(saved.revision, original.revision + 1);
        assert_eq!(saved.pet["name"], "Updated");
        assert_eq!(saved.active_custom_pet_id.as_deref(), Some("one"));
        let mut updated = sample_bp("two", "Updated");
        updated["colors"]["primary"] = json!("#123456");
        let renamed = store.import_pet(&updated, true, Some("one")).unwrap();
        assert_eq!(renamed.pet["id"], "one");
        assert_eq!(renamed.pets.len(), 1);
        assert_eq!(renamed.revision, saved.revision + 1);
        let undo = store.undo_last_change().unwrap();
        assert_eq!(undo.restored_pet, Some(saved.pet));
        assert_eq!(undo.revision, renamed.revision + 1);
    }

    #[test]
    fn overwrite_cannot_retarget_a_deleted_work_or_displace_another_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let store = CustomPetsStore::open_at(dir.path().join("custom-pets.json"));
        let original = store.insert_new_pet_only(&sample_bp("old", "Design")).unwrap();
        let incoming = sample_bp("incoming", "Design");
        let deleted = store.delete_custom_pet("old").unwrap();
        assert_eq!(deleted.revision, original.revision + 1);
        assert!(deleted.active_custom_pet_id.is_none());
        let absent_bytes = std::fs::read(store.path()).unwrap();
        assert_eq!(
            store.import_pet(&incoming, true, Some("old")).unwrap_err(),
            "overwrite_target_mismatch:missing:Design"
        );
        assert_eq!(std::fs::read(store.path()).unwrap(), absent_bytes);

        let occupied = store.insert_new_pet_only(&sample_bp("other", "Design")).unwrap();
        let occupied_bytes = std::fs::read(store.path()).unwrap();
        assert_eq!(
            store.import_pet(&incoming, true, Some("old")).unwrap_err(),
            "overwrite_target_mismatch:other:Design"
        );
        assert_eq!(std::fs::read(store.path()).unwrap(), occupied_bytes);
        assert_eq!(store.snapshot().revision, occupied.revision);

        let kept = store.insert_new_pet_only(&sample_bp("kept", "Kept")).unwrap();
        let kept_bytes = std::fs::read(store.path()).unwrap();
        // ID matches the confirmed work, but name/author match another work.
        assert_eq!(
            store.import_pet(&sample_bp("kept", "Design"), true, Some("kept")).unwrap_err(),
            "overwrite_target_mismatch:other:Design"
        );
        // Name/author match the confirmed work, but the normalized ID matches another.
        assert_eq!(
            store.import_pet(&sample_bp("ot!her", "Kept"), true, Some("kept")).unwrap_err(),
            "overwrite_target_mismatch:other:Kept"
        );
        assert_eq!(std::fs::read(store.path()).unwrap(), kept_bytes);
        assert_eq!(store.snapshot().revision, kept.revision);
    }

    #[test]
    fn confirmed_overwrite_rejects_a_renamed_name_author_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("custom-pets.json");
        let store = CustomPetsStore::open_at(path.clone());
        store.insert_new_pet_only(&sample_bp("old", "Design")).unwrap();
        let incoming = sample_bp("incoming", "Design");
        let InsertNewPetError::AlreadyExists { existing_id, .. } =
            store.insert_new_pet_only(&incoming).unwrap_err()
        else {
            panic!("same name and author should require confirmation");
        };
        assert_eq!(existing_id, "old");

        let other = CustomPetsStore::open_at(path.clone());
        let renamed = other.patch_pet(Some("old"), &json!({"name": "Renamed"})).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(
            store.import_pet(&incoming, true, Some(&existing_id)).unwrap_err(),
            "overwrite_target_mismatch:missing:Design"
        );
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        let stored = CustomPetsStore::open_at(path).snapshot();
        assert_eq!(stored.revision, renamed.revision);
        assert_eq!(stored.pets, vec![renamed.pet]);
    }

    #[test]
    fn deleted_work_cannot_be_resurrected_by_undo() {
        let dir = tempfile::tempdir().unwrap();
        let store = CustomPetsStore::open_at(dir.path().join("custom-pets.json"));
        store.insert_new_pet_only(&sample_bp("one", "Original")).unwrap();
        store.overwrite_confirmed_pet(&sample_bp("one", "Edited"), Some("one")).unwrap();
        let removed = store.delete_custom_pet("one").unwrap();
        let undo = store.undo_last_change().unwrap();
        assert!(!undo.restored);
        assert!(undo.pets.is_empty());
        assert_eq!(undo.revision, removed.revision);
    }

    #[test]
    fn legacy_library_starts_at_zero_and_persists_its_first_revision() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("custom-pets.json");
        std::fs::write(&path, json!({
            "pets": [sample_bp("one", "Original")],
        }).to_string()).unwrap();
        let store = CustomPetsStore::open_at(path.clone());
        let original = store.snapshot();
        assert_eq!(original.version, 2);
        assert_eq!(original.revision, 0);
        assert!(original.active_custom_pet_id.is_none());

        let activated = store.set_active_custom_pet(Some("one")).unwrap();
        assert_eq!(activated.revision, 1);
        assert_eq!(activated.pets, original.pets);
        assert_eq!(activated.active_custom_pet_id.as_deref(), Some("one"));
        assert_eq!(CustomPetsStore::open_at(path).snapshot(), activated);
    }

    #[test]
    fn legacy_pet_sync_migrates_selects_and_deletes_without_combining_import_and_delete() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("custom-pets.json");
        let store = CustomPetsStore::open_at(path.clone());
        let saved = store.import_pet(&sample_bp("one", "One"), false, None).unwrap();
        let migrated = store
            .sync_from_frontend(vec![sample_bp("two", "Two")], Some("two".into()), true, None)
            .unwrap();
        assert_eq!(migrated.pets.len(), 2);
        assert_eq!(migrated.revision, saved.revision + 1);
        assert_eq!(migrated.active_custom_pet_id.as_deref(), Some("two"));
        assert_eq!(migrated.pets[0], saved.pet);

        let mixed = vec![saved.pet.clone(), sample_bp("three", "Three")];
        assert!(store.sync_from_frontend(mixed, None, false, Some(migrated.revision)).is_err());
        assert_eq!(CustomPetsStore::open_at(path.clone()).snapshot(), migrated);

        let replaced = store
            .sync_from_frontend(vec![saved.pet.clone()], Some("one".into()), false, Some(migrated.revision))
            .unwrap();
        assert_eq!(replaced.revision, migrated.revision + 1);
        let reloaded = CustomPetsStore::open_at(path).snapshot();
        assert_eq!(reloaded, replaced);
        assert_eq!(reloaded.pets, vec![saved.pet]);
        assert_eq!(reloaded.active_custom_pet_id.as_deref(), Some("one"));
    }

    #[test]
    fn independent_stores_reject_stale_sync_and_preserve_concurrent_writes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("custom-pets.json");
        let first = CustomPetsStore::open_at(path.clone());
        let second = CustomPetsStore::open_at(path.clone());
        let stale = second.snapshot();
        let one = first.insert_new_pet_only(&sample_bp("one", "One")).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(
            second
                .sync_from_frontend(stale.pets, None, false, Some(stale.revision))
                .unwrap_err(),
            format!("stale_store_revision:{}", one.revision)
        );
        assert_eq!(std::fs::read(&path).unwrap(), bytes);

        let two = second.insert_new_pet_only(&sample_bp("two", "Two")).unwrap();
        assert!(two.pets.contains(&one.pet));
        let ready = std::sync::Barrier::new(2);
        std::thread::scope(|scope| {
            let select = scope.spawn(|| {
                ready.wait();
                first.set_active_custom_pet(Some("two")).unwrap()
            });
            let insert = scope.spawn(|| {
                ready.wait();
                second.insert_new_pet_only(&sample_bp("three", "Three")).unwrap()
            });
            let selected = select.join().unwrap();
            assert_eq!(selected.active_custom_pet_id.as_deref(), Some("two"));
            let saved = insert.join().unwrap();
            let reloaded = CustomPetsStore::open_at(path).snapshot();
            assert_eq!(reloaded.revision, two.revision + 2);
            assert_eq!(reloaded.pets, vec![saved.pet, two.pet, one.pet]);
        });
    }

    #[test]
    fn damaged_store_rejects_every_mutation_without_touching_bytes() {
        assert_damaged_store_rejects_every_mutation(&[
            (b"{", "解析 custom-pets.json 失败"),
            (b"[2,0,null,[]]", "expected a JSON object"),
            (br#"{"revision": "bad", "pets": []}"#, "revision"),
            (br#"{"revision": -1}"#, "revision"),
            (br#"{"revision": null}"#, "revision"),
            (br#"{"revision": true}"#, "revision"),
            (br#"{"revision": 1.0}"#, "revision"),
            (br#"{"revision": 18446744073709551616}"#, "revision"),
            (br#"{"revision": 1, "revision": 0}"#, "revision"),
            (br#"{"pets": false}"#, "pets must be a JSON array"),
            (br#"{"pets": null}"#, "pets must be a JSON array"),
            (br#"{"pets": "[]"}"#, "pets must be a JSON array"),
            (br#"{"pets": [null]}"#, "invalid pet at index 0"),
        ]);
    }

    #[test]
    fn misnamed_or_nested_pets_rejects_all_writes_without_touching_bytes() {
        let blueprint = sample_bp("one", "Original");
        let misnamed = json!({"pet": [blueprint]}).to_string();
        let nested = json!({"pets": {"pet": [blueprint]}}).to_string();
        assert_damaged_store_rejects_every_mutation(&[
            (misnamed.as_bytes(), "missing field `pets`"),
            (nested.as_bytes(), "pets must be a JSON array"),
        ]);
    }

    fn assert_damaged_store_rejects_every_mutation(cases: &[(&[u8], &str)]) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("custom-pets.json");
        let blueprint = sample_bp("one", "Original");
        for &(original, expected_error) in cases {
            std::fs::write(&path, original).unwrap();
            let store = CustomPetsStore::open_at(path.clone());
            let rejects = |err: String| {
                assert!(err.contains(expected_error), "{original:?}: {err}");
                assert_eq!(std::fs::read(&path).unwrap(), original);
                assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
            };
            for merge in [false, true] {
                rejects(store.sync_from_frontend(vec![], None, merge, Some(0)).unwrap_err());
            }
            rejects(store.insert_new_pet_only(&blueprint).unwrap_err().into());
            rejects(store.import_pet(&blueprint, true, Some("one")).unwrap_err());
            rejects(store.patch_pet(Some("one"), &json!({"name": "Edited"})).unwrap_err());
            rejects(store.set_active_custom_pet(None).unwrap_err());
            rejects(store.delete_custom_pet("one").unwrap_err());
            rejects(store.undo_last_change().unwrap_err());
        }
    }

    #[test]
    fn desktop_import_read_failure_is_reported_without_memory_commit() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("custom-pets.json");
        let store = CustomPetsStore::open_at(path.clone());
        std::fs::create_dir(&path).unwrap();
        let err = store.import_pet(&sample_bp("one", "Original"), false, None).unwrap_err();
        assert!(err.contains("读取 custom-pets.json 失败"), "{err}");
        assert_eq!(store.snapshot(), CustomPetsFile::default());
    }

    #[test]
    fn concurrent_desktop_imports_only_insert_once() {
        let dir = tempfile::tempdir().unwrap();
        let store = CustomPetsStore::open_at(dir.path().join("custom-pets.json"));
        std::thread::scope(|scope| {
            let save = || store.import_pet(&sample_bp("one", "原作"), false, None);
            let first = scope.spawn(save);
            let second = scope.spawn(save);
            assert_ne!(
                first.join().unwrap().is_ok(),
                second.join().unwrap().is_ok()
            );
        });
        assert_eq!(store.snapshot().pets.len(), 1);
        assert_eq!(store.snapshot().revision, 1);
    }

    fn declarative_bp() -> Value {
        json!({
            "name": "抹茶奶泡柴",
            "author": "AI Designer",
            "basePreset": "shiba",
            "palettePreset": "matcha-latte",
            "stamps": ["chest-heart", { "id": "cheek-stars", "color": "#fde047" }],
            "blocks": [
                { "anchor": "forehead", "shape": "star", "dy": 0.02, "sx": 0.11, "sy": 0.11, "sz": 0.07, "color": "#fbbf24" }
            ]
        })
    }

    #[test]
    fn declarative_fields_validate_and_persist_losslessly() {
        // 完整声明式蓝图：basePreset / palettePreset / stamps / blocks[].anchor + dx/dy/dz
        let res = validate_blueprint_value(&declarative_bp());
        assert!(res.valid, "errors: {:?}", res.errors);
        let norm = res.normalized.unwrap();
        assert_eq!(norm["basePreset"], "shiba");
        assert_eq!(norm["palettePreset"], "matcha-latte");
        assert_eq!(
            norm["stamps"],
            json!(["chest-heart", { "id": "cheek-stars", "color": "#fde047" }])
        );
        let blk = &norm["blocks"][0];
        assert_eq!(blk["anchor"], "forehead");
        assert_eq!(blk["attach"], "head");
        assert_eq!(blk["dy"], 0.02);
        assert_eq!(blk["y"], 0.36); // forehead 0.34 + dy 0.02
        assert_eq!(blk["x"], 0.0);
        assert_eq!(blk["z"], 0.62);
        assert_eq!(blk["dx"], 0.0);
        assert_eq!(blk["dz"], 0.0);

        // 再校验幂等：规范化结果二次过校验零漂移
        let re = validate_blueprint_value(&norm);
        assert!(re.valid, "errors: {:?}", re.errors);
        assert_eq!(re.normalized.unwrap(), norm);

        // 未知预设 / 贴片 / 锚点 → 警告降级而非误拒，声明式字段不误留
        let messy = json!({
            "basePreset": "dragon-god",
            "palettePreset": "neon-vomit",
            "stamps": ["chest-heart", "bogus-stamp", 42, { "id": "mini-ribbon", "color": "#fb7" }],
            "blocks": [{ "anchor": "moon", "x": 0.2, "y": 0.3, "z": 0.4 }]
        });
        let mres = validate_blueprint_value(&messy);
        assert!(mres.valid, "errors: {:?}", mres.errors);
        let mnorm = mres.normalized.unwrap();
        assert!(mnorm.get("basePreset").is_none());
        assert!(mnorm.get("palettePreset").is_none());
        // "#fb7" 三位短码按 JS cleanHex 语义展开为 #ffbb77
        assert_eq!(
            mnorm["stamps"],
            json!(["chest-heart", { "id": "mini-ribbon", "color": "#ffbb77" }])
        );
        assert!(mnorm["blocks"][0].get("anchor").is_none());
        assert_eq!(mnorm["blocks"][0]["x"], 0.2);
        assert!(mres.warnings.iter().any(|w| w.contains("basePreset")));
        assert!(mres.warnings.iter().any(|w| w.contains("palettePreset")));
        assert!(mres.warnings.iter().any(|w| w.contains("bogus-stamp")));
        assert!(mres.warnings.iter().any(|w| w.contains("anchor")));

        // stamps 超上限 8 → 与 JS 一致截断 + 警告
        let too_many = json!({ "stamps": vec!["chest-heart"; 12] });
        let tres = validate_blueprint_value(&too_many);
        assert!(tres.valid);
        assert_eq!(tres.normalized.unwrap()["stamps"].as_array().unwrap().len(), MAX_STAMPS);
        assert!(tres.warnings.iter().any(|w| w.contains("truncated")));

        // stamps 非数组 → 硬错误
        let bad = json!({ "stamps": "chest-heart" });
        assert!(!validate_blueprint_value(&bad).valid);
    }

    #[test]
    fn pet_schema_json_matches_shared_constants() {
        let schema = get_pet_schema_json();
        let preset_ids: Vec<&str> = schema["presets"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|p| p["id"].as_str())
            .collect();
        assert_eq!(preset_ids, BASE_PRESET_IDS);
        let palette_ids: Vec<&str> = schema["palettes"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|p| p["id"].as_str())
            .collect();
        assert_eq!(palette_ids, PALETTE_PRESET_IDS);
        let stamp_ids: Vec<&str> = schema["blockStamps"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|p| p["id"].as_str())
            .collect();
        assert_eq!(stamp_ids, BLOCK_STAMP_IDS);
        assert_eq!(schema["enums"]["bodyArchetypes"], json!(BODY_ARCHETYPES));
        let species = &schema["fields"]["body.bodyArchetype"];
        assert_eq!(species["enum"], json!(BODY_ARCHETYPES));
        assert_eq!(species["default"], "cat");
        assert_eq!(species["inputAliases"], json!(["bodyArchetype", "parts.bodyArchetype"]));
        assert_eq!(schema["enums"]["basePresets"], json!(BASE_PRESET_IDS));
        assert_eq!(schema["enums"]["palettePresets"], json!(PALETTE_PRESET_IDS));
        assert_eq!(schema["enums"]["blockStampIds"], json!(BLOCK_STAMP_IDS));
        assert_eq!(schema["enums"]["blockAnchors"], json!(BLOCK_ANCHOR_NAMES));
        assert_eq!(schema["limits"]["maxStamps"], json!(MAX_STAMPS));
        assert_eq!(schema["limits"]["maxBlocks"], json!(MAX_BLOCKS));
        assert_eq!(
            schema["limits"]["anchorOffsetLimit"],
            json!(ANCHOR_OFFSET_LIMIT)
        );
        // Schema 示例必须通过校验并无损保留声明式字段
        let ex = validate_blueprint_value(&schema["example"]);
        assert!(ex.valid, "errors: {:?}", ex.errors);
        let exn = ex.normalized.unwrap();
        assert_eq!(exn["basePreset"], "shiba");
        assert_eq!(exn["body"]["bodyArchetype"], "shiba");
        assert_eq!(exn["palettePreset"], "matcha-latte");
        assert_eq!(exn["blocks"][0]["anchor"], "forehead");
    }

    #[test]
    fn patch_accepts_declarative_fields_and_roundtrips_via_disk() {
        let dir = tempfile::tempdir().unwrap();
        let store_path = dir.path().join("custom-pets.json");
        let store = CustomPetsStore::open_at(store_path.clone());
        let applied = store.insert_new_pet_only(&declarative_bp()).unwrap();
        let pet_id = applied.pet["id"].as_str().unwrap().to_string();

        // patch 白名单接受 basePreset / palettePreset / stamps
        let patched = store
            .patch_pet(
                Some(&pet_id),
                &json!({
                    "basePreset": "ducky",
                    "palettePreset": "panda-ink",
                    "stamps": ["mini-ribbon"],
                }),
            )
            .unwrap();
        assert_eq!(patched.pet["basePreset"], "ducky");
        assert_eq!(patched.pet["palettePreset"], "panda-ink");
        assert_eq!(patched.pet["stamps"], json!(["mini-ribbon"]));
        assert!(patched.can_undo);

        // 非白名单字段 patch 被拒
        assert!(store.patch_pet(Some(&pet_id), &json!({ "format": "evil" })).is_err());

        // 磁盘读写往返：重载后声明式字段零丢失
        let reloaded = CustomPetsStore::open_at(store_path);
        let pet = reloaded.find_pet(&pet_id).unwrap();
        assert_eq!(pet["basePreset"], "ducky");
        assert_eq!(pet["palettePreset"], "panda-ink");
        assert_eq!(pet["stamps"], json!(["mini-ribbon"]));
        assert_eq!(pet["blocks"][0]["anchor"], "forehead");

        // 导出序列化无损透传声明式字段
        let export = serialize_export_blueprint(&pet);
        assert_eq!(export["basePreset"], "ducky");
        assert_eq!(export["palettePreset"], "panda-ink");
        assert_eq!(export["stamps"], json!(["mini-ribbon"]));
    }
}
