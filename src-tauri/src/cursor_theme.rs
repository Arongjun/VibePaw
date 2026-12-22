// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Cross-platform animated system mouse cursor beautification engine.
//!
//! - **macOS**: Dynamically binds CoreGraphics/HIServices cursor registration APIs
//!   (`CGSRegisterCursorWithImages`, `CGSCopyRegisteredCursorImages`,
//!   `CoreCursorUnregisterAll`, etc.) to register 1x + 2x Retina vertical sprite-sheet
//!   animations globally into WindowServer (including macOS 26/27 `ArrowS`/`IBeamS` aliases).
//!   Animations continue running natively even after VibePaw is closed, with full backup &
//!   one-click restore.
//! - **Windows**: Encodes all 17 states into standards-compliant RIFF `ACON` `.ani` files
//!   (32-bit PNG-in-CUR frames with accurate hotspots), backs up `HKCU\Control Panel\Cursors`,
//!   writes all 17 slots, and broadcasts `SPI_SETCURSORS`.

use base64::Engine;
use serde::{Deserialize, Serialize};
#[cfg(any(target_os = "windows", test))]
#[path = "cursor_cache.rs"]
mod cache;
#[cfg(any(target_os = "windows", test))]
#[path = "cursor_theme_journal.rs"]
mod journal;
#[cfg(any(target_os = "windows", test))]
#[path = "cursor_theme_recovery.rs"]
mod recovery;
#[cfg(any(target_os = "windows", test))]
#[path = "cursor_uninstall_policy.rs"]
mod uninstall_policy;

#[cfg(target_os = "macos")]
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

/// `kCGImageAlphaPremultipliedLast`. CoreGraphics only composites premultiplied
/// images. Straight alpha (`kCGImageAlphaLast` = 3) is treated as premultiplied,
/// so a light edge pixel overflows and blooms into a white fringe.
pub const CURSOR_CG_BITMAP_INFO: u32 = 1;

/// Composite straight (unassociated) RGBA over an opaque RGB background.
#[cfg(test)]
pub fn composite_straight_over(src: [u8; 4], dst: [u8; 3]) -> [u8; 3] {
    let a = u32::from(src[3]);
    let inv = 255 - a;
    let ch = |s: u8, d: u8| -> u8 { ((u32::from(s) * a + u32::from(d) * inv + 127) / 255) as u8 };
    [ch(src[0], dst[0]), ch(src[1], dst[1]), ch(src[2], dst[2])]
}

/// Straight RGB wrongly added as if it were already premultiplied.
/// A low-alpha white matte then floods a dark background.
#[cfg(test)]
pub fn composite_straight_as_premultiplied(src: [u8; 4], dst: [u8; 3]) -> [u8; 3] {
    let inv = 255 - u32::from(src[3]);
    let ch =
        |s: u8, d: u8| -> u8 { (u32::from(s) + (u32::from(d) * inv + 127) / 255).min(255) as u8 };
    [ch(src[0], dst[0]), ch(src[1], dst[1]), ch(src[2], dst[2])]
}

/// Clear RGB on fully transparent texels so cursor scalers cannot bleed a matte.
#[cfg(test)]
pub fn settle_cursor_straight_alpha(buf: &mut [u8]) {
    for px in buf.chunks_exact_mut(4) {
        if px[3] == 0 {
            px[0] = 0;
            px[1] = 0;
            px[2] = 0;
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorThemeStatus {
    pub active: bool,
    pub pack_id: Option<String>,
    pub pack_name: Option<String>,
    pub size_id: Option<String>,
    pub size_px: Option<u32>,
    pub applied_at: Option<u64>,
    pub platform: String,
    pub supported: bool,
    #[serde(default)]
    pub kind: CursorKind,
    #[serde(default)]
    pub can_apply: bool,
    #[serde(default)]
    pub can_restore_original: bool,
    #[serde(default)]
    pub recovery_actions: Vec<RecoveryAction>,
    #[serde(default)]
    pub code: Option<CursorCode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notice: Option<CursorCode>,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CursorKind {
    #[default]
    External,
    Managed,
    Recovering,
    LegacyRecoverable,
    ResidueNoBackup,
    OwnershipConflict,
    BackupDamaged,
    StorageUnavailable,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RecoveryAction {
    OpenWindowsSettings,
    Recheck,
    RestoreLegacy,
    ResetBuiltIn,
    ArchiveDamaged,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CursorCode {
    UnsupportedPlatform,
    InvalidPack,
    NoOriginalBackup,
    PendingRecovery,
    LegacyBackupAvailable,
    LegacyBackupUnusable,
    OwnershipConflict,
    BackupDamaged,
    BackupUnrecognized,
    StorageUnavailable,
    RegistryUnavailable,
    CacheUnavailable,
    SchemeNameInUse,
    ActionUnavailable,
    ConfirmationExpired,
    StateChanged,
    WindowNotAllowed,
    SettingsUnavailable,
    OperationFailed,
}

#[derive(Debug, Serialize)]
pub struct CursorCommandError {
    pub code: CursorCode,
}

impl From<CursorCode> for CursorCommandError {
    fn from(code: CursorCode) -> Self {
        Self { code }
    }
}

impl CursorThemeStatus {
    fn new(kind: CursorKind, st: PersistedCursorState) -> Self {
        Self {
            active: kind == CursorKind::Managed,
            pack_id: st.pack_id,
            pack_name: st.pack_name,
            size_id: st.size_id,
            size_px: st.size_px,
            applied_at: st.applied_at,
            platform: current_platform().into(),
            supported: cfg!(any(target_os = "macos", target_os = "windows")),
            kind,
            can_apply: false,
            can_restore_original: false,
            recovery_actions: Vec::new(),
            code: None,
            notice: None,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedCursorState {
    active: bool,
    pack_id: Option<String>,
    pack_name: Option<String>,
    size_id: Option<String>,
    size_px: Option<u32>,
    #[serde(default)]
    active_dir: Option<String>,
    applied_at: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorStateInput {
    pub id: String,
    pub win_key: String,
    pub hot_x: u32,
    pub hot_y: u32,
    pub strip1x_png: Option<String>,
    pub strip2x_png: Option<String>,
    #[serde(default)]
    #[cfg_attr(not(any(target_os = "windows", test)), allow(dead_code))]
    pub frames_png: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorPackPayload {
    pub pack_id: String,
    pub pack_name: String,
    pub size_id: String,
    pub size_px: u32,
    /// Optional physical pixel size of embedded Windows `.ani` frames (defaults to `size_px`).
    /// On HiDPI Windows screens (125%–200%), rendering crisp higher-res frames while setting
    /// `CursorBaseSize = size_px` eliminates bilinear blur at any cursor size.
    #[serde(default)]
    #[cfg_attr(not(any(target_os = "windows", test)), allow(dead_code))]
    pub bitmap_px: Option<u32>,
    #[serde(default)]
    #[cfg_attr(not(any(target_os = "windows", test)), allow(dead_code))]
    pub bitmap_dpr: Option<f64>,
    pub frame_count: u32,
    pub frame_duration_ms: u32,
    pub states: Vec<CursorStateInput>,
}

/// Append only: indices match SCHEME_NAMES and the Windows journal's saved values.
pub const CURSOR_THEME_IDS: &[&str] = &[
    "capybara",
    "rilakkuma",
    "hellokitty",
    "usagi",
    "naiwa",
    "dimo",
    "xiaohei",
];

pub fn accept_cursor_theme_id(raw: &str) -> Result<&'static str, String> {
    CURSOR_THEME_IDS
        .iter()
        .copied()
        .find(|id| *id == raw)
        .ok_or_else(|| "未知或非法的鼠标指针主题".to_string())
}

#[cfg(test)]
fn theme_cache_dir_name(theme: &str, size_px: u32) -> Result<String, String> {
    let theme = accept_cursor_theme_id(theme)?;
    Ok(format!("{theme}_{size_px}px"))
}

fn is_safe_size_token(sid: &str) -> bool {
    (1..=16).contains(&sid.len()) && sid.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

#[cfg(any(target_os = "macos", test))]
fn persisted_cache_dir_ok(theme: &str, dir: &str) -> bool {
    if dir.contains(['/', '\\', '.', '\0']) {
        return false;
    }
    let Ok(theme) = accept_cursor_theme_id(theme) else {
        return false;
    };
    let Some(rest) = dir
        .strip_prefix(theme)
        .and_then(|rest| rest.strip_prefix('_'))
    else {
        return false;
    };
    let Some(px) = rest.strip_suffix("px") else {
        return false;
    };
    !px.is_empty() && px.bytes().all(|byte| byte.is_ascii_digit())
}

#[cfg(any(target_os = "macos", test))]
fn sanitize_persisted_cursor_state(mut st: PersistedCursorState) -> PersistedCursorState {
    let Some(raw) = st.pack_id.clone() else {
        st.active = false;
        st.active_dir = None;
        st.size_id = None;
        return st;
    };
    match accept_cursor_theme_id(&raw) {
        Ok(theme) => {
            st.pack_id = Some(theme.to_string());
            if st
                .active_dir
                .as_deref()
                .is_some_and(|dir| !persisted_cache_dir_ok(theme, dir))
            {
                st.active_dir = None;
            }
            if st
                .size_id
                .as_deref()
                .is_some_and(|sid| !is_safe_size_token(sid))
            {
                st.size_id = None;
            }
            st
        }
        Err(_) => PersistedCursorState {
            active: false,
            pack_id: None,
            pack_name: None,
            size_id: None,
            size_px: None,
            active_dir: None,
            applied_at: None,
        },
    }
}

fn current_platform() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        "other"
    }
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(target_os = "macos")]
fn state_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let _ = std::fs::create_dir_all(&dir);
    Ok(dir.join("cursor-theme-state.json"))
}

#[cfg(target_os = "macos")]
fn load_persisted(app: &AppHandle) -> PersistedCursorState {
    if let Ok(p) = state_file_path(app) {
        if let Ok(raw) = std::fs::read_to_string(p) {
            if let Ok(st) = serde_json::from_str::<PersistedCursorState>(&raw) {
                return sanitize_persisted_cursor_state(st);
            }
        }
    }
    PersistedCursorState {
        active: false,
        pack_id: None,
        pack_name: None,
        size_id: None,
        size_px: None,
        active_dir: None,
        applied_at: None,
    }
}

#[cfg(target_os = "macos")]
fn save_persisted(app: &AppHandle, st: &PersistedCursorState) {
    if let Ok(p) = state_file_path(app) {
        if let Ok(raw) = serde_json::to_string_pretty(st) {
            let _ = std::fs::write(p, raw);
        }
    }
}

pub(crate) fn build_status(app: &AppHandle) -> CursorThemeStatus {
    #[cfg(target_os = "macos")]
    {
        let st = load_persisted(app);
        let kind = if st.active {
            CursorKind::Managed
        } else {
            CursorKind::External
        };
        let mut status = CursorThemeStatus::new(kind, st);
        status.can_apply = true;
        status.can_restore_original = true;
        status
    }
    #[cfg(target_os = "windows")]
    {
        win_impl::status(app)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = app;
        let mut status = CursorThemeStatus::new(CursorKind::External, Default::default());
        status.code = Some(CursorCode::UnsupportedPlatform);
        status
    }
}

fn decode_b64_png(b64: &str) -> Result<Vec<u8>, String> {
    let clean = b64.split(',').next_back().unwrap_or(b64).trim();
    base64::engine::general_purpose::STANDARD
        .decode(clean)
        .map_err(|e| format!("PNG Base64 解码失败: {e}"))
}

/* ==================== PURE-RUST WINDOWS .CUR & .ANI ENCODER ==================== */

/// Builds a single 32-bit PNG-in-CUR binary frame (supported natively by Windows Vista+).
#[cfg(any(target_os = "windows", test))]
pub fn encode_cur_from_png(
    png_bytes: &[u8],
    width: u32,
    height: u32,
    hot_x: u32,
    hot_y: u32,
) -> Vec<u8> {
    let mut out = Vec::with_capacity(22 + png_bytes.len());
    // ICONDIR (6 bytes)
    out.extend_from_slice(&0u16.to_le_bytes()); // idReserved
    out.extend_from_slice(&2u16.to_le_bytes()); // idType = 2 (.CUR)
    out.extend_from_slice(&1u16.to_le_bytes()); // idCount = 1
                                                // ICONDIRENTRY (16 bytes)
    out.push(if width >= 256 { 0 } else { width as u8 });
    out.push(if height >= 256 { 0 } else { height as u8 });
    out.push(0u8); // bColorCount
    out.push(0u8); // bReserved
    out.extend_from_slice(&(hot_x.min(u16::MAX as u32) as u16).to_le_bytes());
    out.extend_from_slice(&(hot_y.min(u16::MAX as u32) as u16).to_le_bytes());
    out.extend_from_slice(&(png_bytes.len() as u32).to_le_bytes());
    out.extend_from_slice(&22u32.to_le_bytes()); // dwImageOffset = 6 + 16
    out.extend_from_slice(png_bytes);
    out
}

/// Builds a standards-compliant Windows RIFF `ACON` `.ani` animated cursor file.
#[cfg(any(target_os = "windows", test))]
pub fn encode_ani_from_png_frames(
    png_frames: &[Vec<u8>],
    width: u32,
    height: u32,
    hot_x: u32,
    hot_y: u32,
    frame_duration_ms: u32,
) -> Result<Vec<u8>, String> {
    if png_frames.is_empty() {
        return Err("至少需要 1 帧图像来生成 .ani 指针".to_string());
    }
    let n_frames = png_frames.len() as u32;
    // Windows ANI display rate is measured in jiffies (1/60 second)
    let jiffies = ((frame_duration_ms as f64 / 1000.0) * 60.0)
        .round()
        .max(1.0) as u32;

    // Build LIST/fram payload
    let mut fram_body = Vec::new();
    fram_body.extend_from_slice(b"fram");
    for png in png_frames {
        let cur = encode_cur_from_png(png, width, height, hot_x, hot_y);
        fram_body.extend_from_slice(b"icon");
        fram_body.extend_from_slice(&(cur.len() as u32).to_le_bytes());
        fram_body.extend_from_slice(&cur);
        if cur.len() % 2 == 1 {
            fram_body.push(0u8); // RIFF word alignment
        }
    }

    // Build anih chunk (36 bytes payload)
    let mut anih = Vec::with_capacity(36);
    anih.extend_from_slice(&36u32.to_le_bytes()); // cbSize
    anih.extend_from_slice(&n_frames.to_le_bytes()); // nFrames
    anih.extend_from_slice(&n_frames.to_le_bytes()); // nSteps
    anih.extend_from_slice(&0u32.to_le_bytes()); // iWidth (0 = embedded CUR defines size)
    anih.extend_from_slice(&0u32.to_le_bytes()); // iHeight
    anih.extend_from_slice(&0u32.to_le_bytes()); // iBitCount
    anih.extend_from_slice(&0u32.to_le_bytes()); // nPlanes
    anih.extend_from_slice(&jiffies.to_le_bytes()); // iDispRate (jiffies)
    anih.extend_from_slice(&1u32.to_le_bytes()); // bfAttributes = AF_ICON (0x01)

    // Total RIFF payload = "ACON"(4) + "anih"(4) + 4 + 36 + "LIST"(4) + 4 + fram_body.len()
    let riff_size = (4 + 8 + anih.len() + 8 + fram_body.len()) as u32;
    let mut out = Vec::with_capacity(8 + riff_size as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"ACON");
    out.extend_from_slice(b"anih");
    out.extend_from_slice(&(anih.len() as u32).to_le_bytes());
    out.extend_from_slice(&anih);
    out.extend_from_slice(b"LIST");
    out.extend_from_slice(&(fram_body.len() as u32).to_le_bytes());
    out.extend_from_slice(&fram_body);
    Ok(out)
}

/// Clamps requested logical cursor base size for Windows `CursorBaseSize` (32..=144).
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub fn clamp_win_cursor_base_size(size_px: u32) -> u32 {
    size_px.clamp(32, 144)
}

/// Maps Windows `CursorBaseSize` (32, 48, 64, 80, ...) to the Windows Settings Accessibility
/// `CursorSize` slider index (1..=15) so reboot/theme refresh stays aligned.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub fn accessibility_cursor_size_step(base_size: u32) -> u32 {
    let clamped = clamp_win_cursor_base_size(base_size);
    ((clamped.saturating_sub(16) + 8) / 16).clamp(1, 15)
}

/// Maps a logical pixel size to the closest UI size preset id (`xs`/`sm`/`md`/`lg`/`custom`).
#[cfg(test)]
pub fn size_id_for_px(px: u32) -> &'static str {
    match px {
        36 => "xs",
        48 => "sm",
        64 => "md",
        84 => "lg",
        _ => "custom",
    }
}

struct CursorSlot {
    id: &'static str,
    #[cfg_attr(not(any(target_os = "windows", test)), allow(dead_code))]
    ani_filename: &'static str,
    win_key: &'static str,
}

impl CursorSlot {
    const fn new(id: &'static str, ani_filename: &'static str, win_key: &'static str) -> Self {
        Self {
            id,
            ani_filename,
            win_key,
        }
    }
}

// Matches CURSOR_STATES in src/cursor/cursor-packs.js and preserves Windows scheme order.
const CURSOR_SLOTS: &[CursorSlot] = &[
    CursorSlot::new("normal", "normal.ani", "Arrow"),
    CursorSlot::new("help", "help.ani", "Help"),
    CursorSlot::new("working", "working.ani", "AppStarting"),
    CursorSlot::new("busy", "busy.ani", "Wait"),
    CursorSlot::new("precision", "precision.ani", "Crosshair"),
    CursorSlot::new("text", "text.ani", "IBeam"),
    CursorSlot::new("handwriting", "handwriting.ani", "NWPen"),
    CursorSlot::new("unavailable", "unavailable.ani", "No"),
    CursorSlot::new("vertical", "vertical.ani", "SizeNS"),
    CursorSlot::new("horizontal", "horizontal.ani", "SizeWE"),
    CursorSlot::new("diagonal1", "diagonal1.ani", "SizeNWSE"),
    CursorSlot::new("diagonal2", "diagonal2.ani", "SizeNESW"),
    CursorSlot::new("move", "move.ani", "SizeAll"),
    CursorSlot::new("alternate", "alternate.ani", "UpArrow"),
    CursorSlot::new("link", "link.ani", "Hand"),
    CursorSlot::new("pin", "pin.ani", "Pin"),
    CursorSlot::new("person", "person.ani", "Person"),
];

fn validate_cursor_states(
    states: &[CursorStateInput],
) -> Result<Vec<(&'static CursorSlot, &CursorStateInput)>, String> {
    if states.is_empty() {
        return Err("指针状态列表不能为空".to_string());
    }
    let mut seen = [false; CURSOR_SLOTS.len()];
    let mut validated = Vec::with_capacity(states.len().min(CURSOR_SLOTS.len()));
    for st in states {
        let (index, slot) = CURSOR_SLOTS
            .iter()
            .enumerate()
            .find(|(_, slot)| slot.id == st.id)
            .ok_or_else(|| format!("未知或非法的指针状态 ID: {:?}", st.id))?;
        if seen[index] {
            return Err(format!("重复的指针状态 ID: {}", slot.id));
        }
        if st.win_key != slot.win_key {
            return Err(format!(
                "指针状态 {} 的 win_key 必须为 {}",
                slot.id, slot.win_key
            ));
        }
        seen[index] = true;
        validated.push((slot, st));
    }
    Ok(validated)
}

#[cfg(any(target_os = "windows", test))]
fn validate_windows_frames(payload: &CursorPackPayload) -> Result<Vec<Vec<u8>>, String> {
    let states = validate_cursor_states(&payload.states)?;
    accept_cursor_theme_id(&payload.pack_id)?;
    let px = payload.bitmap_px.unwrap_or(payload.size_px);
    if states.len() != CURSOR_SLOTS.len()
        || payload.frame_count != 8
        || !(32..=144).contains(&payload.size_px)
        || !(32..=256).contains(&px)
        || !(1..=1_000).contains(&payload.frame_duration_ms)
        || !is_safe_size_token(&payload.size_id)
        || !valid_windows_pack_name(&payload.pack_name)
    {
        return Err("Windows 指针必须包含完整的 17 个状态、每个状态 8 帧及有效尺寸".into());
    }
    if let Some(dpr) = payload.bitmap_dpr {
        let expected = ((f64::from(payload.size_px) * dpr).round() as u32).clamp(32, 256);
        if !(1.0..=2.0).contains(&dpr) || px != expected {
            return Err(
                "Windows cursor bitmap dimensions do not match the device pixel ratio".into(),
            );
        }
    }
    let mut encoded = vec![Vec::new(); CURSOR_SLOTS.len()];
    for (slot, st) in states {
        if st.frames_png.len() != 8 || st.hot_x >= px || st.hot_y >= px {
            return Err(format!("状态 {} 的帧数或热点无效", slot.id));
        }
        let mut frames = Vec::with_capacity(8);
        for frame in &st.frames_png {
            if frame.len() > 1_500_000 {
                return Err(format!("状态 {} 的 PNG 帧过大", slot.id));
            }
            let bytes = decode_b64_png(frame)?;
            if !png_has_dimensions(&bytes, px) {
                return Err(format!("状态 {} 的 PNG IHDR 与指针尺寸不符", slot.id));
            }
            frames.push(bytes);
        }
        let index = CURSOR_SLOTS.iter().position(|s| s.id == slot.id).unwrap();
        encoded[index] = encode_ani_from_png_frames(
            &frames,
            px,
            px,
            st.hot_x,
            st.hot_y,
            payload.frame_duration_ms,
        )?;
    }
    Ok(encoded)
}

#[cfg(any(target_os = "windows", test))]
fn valid_windows_pack_name(name: &str) -> bool {
    (1..=120).contains(&name.len()) && !name.chars().any(char::is_control)
}

#[cfg(any(target_os = "windows", test))]
fn png_has_dimensions(bytes: &[u8], px: u32) -> bool {
    bytes.len() >= 33
        && bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
        && bytes[16..20] == px.to_be_bytes()
        && bytes[20..24] == px.to_be_bytes()
        && bytes[29..33] == crc32fast::hash(&bytes[12..29]).to_be_bytes()
}

/* ==================== macOS NATIVE CGS CURSOR ENGINE ==================== */

#[cfg(target_os = "macos")]
mod mac_impl {
    use super::*;
    use core_foundation::array::CFArrayRef;
    use core_foundation::base::{CFRelease, CFTypeRef};
    use core_foundation::data::CFDataRef;
    use core_graphics::geometry::{CGPoint, CGSize};
    use std::ffi::{c_char, c_int, c_void, CString};
    use std::ptr;

    type CGSConnectionID = c_int;
    type CGError = i32;
    type CGImageRef = *mut c_void;
    type CGImageSourceRef = *mut c_void;
    type CGContextRef = *mut c_void;
    type CGColorSpaceRef = *mut c_void;

    const K_CG_ERROR_SUCCESS: CGError = 0;
    const RTLD_LAZY: c_int = 0x1;
    const BACKUP_PREFIX: &str = "com.arong.vibepaw.backup.";

    /// Core default system cursors to back up before modifying and restore on reset.
    /// Includes macOS 26/27 `ArrowS` and `IBeamS` aliases!
    const DEFAULT_CURSORS: &[&str] = &[
        "com.apple.coregraphics.Arrow",
        "com.apple.coregraphics.ArrowS",
        "com.apple.coregraphics.IBeam",
        "com.apple.coregraphics.IBeamS",
        "com.apple.coregraphics.IBeamXOR",
        "com.apple.coregraphics.Alias",
        "com.apple.coregraphics.Copy",
        "com.apple.coregraphics.Move",
        "com.apple.coregraphics.ArrowCtx",
        "com.apple.coregraphics.Wait",
    ];

    #[link(name = "System")]
    extern "C" {
        fn dlopen(filename: *const c_char, flag: c_int) -> *mut c_void;
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFDataCreate(allocator: *const c_void, bytes: *const u8, length: isize) -> CFDataRef;
        fn CFArrayCreate(
            allocator: *const c_void,
            values: *const *const c_void,
            num_values: isize,
            callbacks: *const c_void,
        ) -> CFArrayRef;
        fn CFArrayGetCount(the_array: CFArrayRef) -> isize;
        static kCFTypeArrayCallBacks: c_void;
    }

    #[link(name = "ImageIO", kind = "framework")]
    extern "C" {
        fn CGImageSourceCreateWithData(data: CFDataRef, options: *const c_void)
            -> CGImageSourceRef;
        fn CGImageSourceCreateImageAtIndex(
            isrc: CGImageSourceRef,
            index: usize,
            options: *const c_void,
        ) -> CGImageRef;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGImageGetWidth(image: CGImageRef) -> usize;
        fn CGImageGetHeight(image: CGImageRef) -> usize;
        fn CGColorSpaceCreateDeviceRGB() -> CGColorSpaceRef;
        fn CGBitmapContextCreate(
            data: *mut c_void,
            width: usize,
            height: usize,
            bits_per_component: usize,
            bytes_per_row: usize,
            space: CGColorSpaceRef,
            bitmap_info: u32,
        ) -> CGContextRef;
        fn CGContextDrawImage(
            ctx: CGContextRef,
            rect: core_graphics::geometry::CGRect,
            image: CGImageRef,
        );
        fn CGBitmapContextCreateImage(ctx: CGContextRef) -> CGImageRef;
    }

    type FnMainConn = unsafe extern "C" fn() -> CGSConnectionID;
    type FnGetDataSize =
        unsafe extern "C" fn(CGSConnectionID, *const c_char, *mut usize) -> CGError;
    type FnCopyImages = unsafe extern "C" fn(
        CGSConnectionID,
        *const c_char,
        *mut CGSize,
        *mut CGPoint,
        *mut usize,
        *mut f64,
        *mut CFArrayRef,
    ) -> CGError;
    type FnRegisterImages = unsafe extern "C" fn(
        CGSConnectionID,
        *const c_char,
        bool,
        bool,
        CGSize,
        CGPoint,
        usize,
        f64,
        CFArrayRef,
        *mut c_int,
    ) -> CGError;
    type FnRemoveCursor = unsafe extern "C" fn(CGSConnectionID, *const c_char, bool) -> CGError;
    type FnCoreUnregisterAll = unsafe extern "C" fn(CGSConnectionID) -> CGError;
    type FnCoreSet = unsafe extern "C" fn(CGSConnectionID, c_int) -> CGError;
    type FnSetSysDefined = unsafe extern "C" fn(CGSConnectionID, c_int) -> CGError;

    struct CgsCursorApi {
        main_conn: FnMainConn,
        get_data_size: FnGetDataSize,
        copy_images: FnCopyImages,
        register_images: FnRegisterImages,
        remove_cursor: Option<FnRemoveCursor>,
        core_unregister_all: Option<FnCoreUnregisterAll>,
        core_set: Option<FnCoreSet>,
        set_sys_defined: Option<FnSetSysDefined>,
    }

    unsafe fn resolve_sym(handles: &[*mut c_void], name: &str) -> *mut c_void {
        let Ok(c_name) = CString::new(name) else {
            return ptr::null_mut();
        };
        for &h in handles {
            if h.is_null() {
                continue;
            }
            let p = dlsym(h, c_name.as_ptr());
            if !p.is_null() {
                return p;
            }
        }
        // RTLD_DEFAULT = (void*)-2 on macOS
        dlsym((-2isize) as *mut c_void, c_name.as_ptr())
    }

    impl CgsCursorApi {
        fn load() -> Result<Self, String> {
            unsafe {
                let cg_path =
                    CString::new("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
                        .unwrap();
                let as_path = CString::new(
                    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
                )
                .unwrap();
                let h_cg = dlopen(cg_path.as_ptr(), RTLD_LAZY);
                let h_as = dlopen(as_path.as_ptr(), RTLD_LAZY);
                let handles = [h_cg, h_as];

                let p_main = resolve_sym(&handles, "CGSMainConnectionID");
                let p_size = resolve_sym(&handles, "CGSGetRegisteredCursorDataSize");
                let p_copy = resolve_sym(&handles, "CGSCopyRegisteredCursorImages");
                let p_reg = resolve_sym(&handles, "CGSRegisterCursorWithImages");

                if p_main.is_null() || p_size.is_null() || p_copy.is_null() || p_reg.is_null() {
                    return Err("当前 macOS 版本缺少 CoreGraphics 指针注册接口".to_string());
                }

                let p_rm = resolve_sym(&handles, "CGSRemoveRegisteredCursor");
                let p_unreg = resolve_sym(&handles, "CoreCursorUnregisterAll");
                let p_cset = resolve_sym(&handles, "CoreCursorSet");
                let p_sys = resolve_sym(&handles, "CGSSetSystemDefinedCursor");

                Ok(Self {
                    main_conn: std::mem::transmute::<*mut c_void, FnMainConn>(p_main),
                    get_data_size: std::mem::transmute::<*mut c_void, FnGetDataSize>(p_size),
                    copy_images: std::mem::transmute::<*mut c_void, FnCopyImages>(p_copy),
                    register_images: std::mem::transmute::<*mut c_void, FnRegisterImages>(p_reg),
                    remove_cursor: if p_rm.is_null() {
                        None
                    } else {
                        Some(std::mem::transmute::<*mut c_void, FnRemoveCursor>(p_rm))
                    },
                    core_unregister_all: if p_unreg.is_null() {
                        None
                    } else {
                        Some(std::mem::transmute::<*mut c_void, FnCoreUnregisterAll>(
                            p_unreg,
                        ))
                    },
                    core_set: if p_cset.is_null() {
                        None
                    } else {
                        Some(std::mem::transmute::<*mut c_void, FnCoreSet>(p_cset))
                    },
                    set_sys_defined: if p_sys.is_null() {
                        None
                    } else {
                        Some(std::mem::transmute::<*mut c_void, FnSetSysDefined>(p_sys))
                    },
                })
            }
        }

        unsafe fn is_registered(&self, cid: CGSConnectionID, ident: &str) -> bool {
            let Ok(c) = CString::new(ident) else {
                return false;
            };
            let mut sz: usize = 0;
            (self.get_data_size)(cid, c.as_ptr(), &mut sz) == K_CG_ERROR_SUCCESS && sz > 0
        }

        unsafe fn backup_defaults_once(&self, cid: CGSConnectionID) {
            let probe = format!("{BACKUP_PREFIX}com.apple.coregraphics.Arrow");
            if self.is_registered(cid, &probe) {
                return;
            }
            for &ident in DEFAULT_CURSORS {
                if !self.is_registered(cid, ident) {
                    continue;
                }
                let backup_ident = format!("{BACKUP_PREFIX}{ident}");
                if self.is_registered(cid, &backup_ident) {
                    continue;
                }
                let Ok(c_src) = CString::new(ident) else {
                    continue;
                };
                let Ok(c_dst) = CString::new(backup_ident) else {
                    continue;
                };
                let mut size = CGSize::new(0.0, 0.0);
                let mut hot = CGPoint::new(0.0, 0.0);
                let mut frames: usize = 0;
                let mut dur: f64 = 0.0;
                let mut arr: CFArrayRef = ptr::null();
                let err = (self.copy_images)(
                    cid,
                    c_src.as_ptr(),
                    &mut size,
                    &mut hot,
                    &mut frames,
                    &mut dur,
                    &mut arr,
                );
                if err == K_CG_ERROR_SUCCESS && !arr.is_null() && CFArrayGetCount(arr) > 0 {
                    let mut seed: c_int = 0;
                    let _ = (self.register_images)(
                        cid,
                        c_dst.as_ptr(),
                        true,
                        false,
                        size,
                        hot,
                        frames.max(1),
                        dur,
                        arr,
                        &mut seed,
                    );
                }
                if !arr.is_null() {
                    CFRelease(arr as CFTypeRef);
                }
            }
        }
    }

    /// Decodes a PNG byte slice into a DeviceRGB 32-bit premultiplied RGBA `CGImageRef`.
    /// Caller owns the returned `CGImageRef` and must release it with `CFRelease`.
    unsafe fn decode_png_to_normalized_cgimage(png: &[u8]) -> Result<CGImageRef, String> {
        let cf_data = CFDataCreate(ptr::null(), png.as_ptr(), png.len() as isize);
        if cf_data.is_null() {
            return Err("无法创建 CFData".to_string());
        }
        let img_src = CGImageSourceCreateWithData(cf_data, ptr::null());
        CFRelease(cf_data as CFTypeRef);
        if img_src.is_null() {
            return Err("无法解析 PNG 图像源".to_string());
        }
        let raw_img = CGImageSourceCreateImageAtIndex(img_src, 0, ptr::null());
        CFRelease(img_src as CFTypeRef);
        if raw_img.is_null() {
            return Err("无法解码 PNG 帧".to_string());
        }

        let w = CGImageGetWidth(raw_img);
        let h = CGImageGetHeight(raw_img);
        if w == 0 || h == 0 {
            CFRelease(raw_img as CFTypeRef);
            return Err("无效的指针图像尺寸".to_string());
        }

        let cs = CGColorSpaceCreateDeviceRGB();
        let ctx = CGBitmapContextCreate(
            ptr::null_mut(),
            w,
            h,
            8,
            w * 4,
            cs,
            super::CURSOR_CG_BITMAP_INFO,
        );
        CFRelease(cs as CFTypeRef);
        if ctx.is_null() {
            CFRelease(raw_img as CFTypeRef);
            return Err("无法创建 DeviceRGB 位图上下文".to_string());
        }

        let rect = core_graphics::geometry::CGRect::new(
            &CGPoint::new(0.0, 0.0),
            &CGSize::new(w as f64, h as f64),
        );
        CGContextDrawImage(ctx, rect, raw_img);
        CFRelease(raw_img as CFTypeRef);

        let normalized = CGBitmapContextCreateImage(ctx);
        CFRelease(ctx as CFTypeRef);
        if normalized.is_null() {
            return Err("无法导出标准化 CGImage".to_string());
        }
        Ok(normalized)
    }

    fn macos_identifiers_for_state(state_id: &str) -> &'static [&'static str] {
        match state_id {
            "normal" => &[
                "com.apple.coregraphics.Arrow",
                "com.apple.coregraphics.ArrowS",
                "com.apple.coregraphics.ArrowCtx",
                "com.apple.cursor.24",
            ],
            "help" => &["com.apple.cursor.40"],
            "working" => &["com.apple.cursor.4"],
            "busy" => &["com.apple.coregraphics.Wait"],
            "precision" => &[
                "com.apple.cursor.7",
                "com.apple.cursor.8",
                "com.apple.cursor.20",
                "com.apple.cursor.41",
                "com.apple.cursor.9",
                "com.apple.cursor.10",
            ],
            "text" => &[
                "com.apple.coregraphics.IBeam",
                "com.apple.coregraphics.IBeamS",
                "com.apple.coregraphics.IBeamXOR",
                "com.apple.cursor.26",
            ],
            "handwriting" => &["com.apple.coregraphics.Copy", "com.apple.cursor.5"],
            "unavailable" => &["com.apple.cursor.3"],
            "vertical" => &[
                "com.apple.cursor.21",
                "com.apple.cursor.22",
                "com.apple.cursor.23",
                "com.apple.cursor.31",
                "com.apple.cursor.32",
                "com.apple.cursor.36",
            ],
            "horizontal" => &[
                "com.apple.cursor.17",
                "com.apple.cursor.18",
                "com.apple.cursor.19",
                "com.apple.cursor.27",
                "com.apple.cursor.28",
                "com.apple.cursor.38",
            ],
            "diagonal1" => &[
                "com.apple.cursor.33",
                "com.apple.cursor.34",
                "com.apple.cursor.35",
            ],
            "diagonal2" => &[
                "com.apple.cursor.29",
                "com.apple.cursor.30",
                "com.apple.cursor.37",
            ],
            "move" => &[
                "com.apple.coregraphics.Move",
                "com.apple.cursor.11",
                "com.apple.cursor.12",
                "com.apple.cursor.39",
            ],
            "alternate" => &["com.apple.coregraphics.Alias", "com.apple.cursor.2"],
            "link" => &["com.apple.cursor.13"],
            "pin" => &["com.apple.cursor.42", "com.apple.cursor.43"],
            "person" => &[
                "com.apple.cursor.14",
                "com.apple.cursor.15",
                "com.apple.cursor.16",
            ],
            _ => &[],
        }
    }

    pub fn apply(payload: &CursorPackPayload) -> Result<usize, String> {
        accept_cursor_theme_id(&payload.pack_id)?;
        let states = validate_cursor_states(&payload.states)?;
        let api = CgsCursorApi::load()?;
        let frame_count = (payload.frame_count as usize).clamp(1, 24);
        let frame_duration = (payload.frame_duration_ms as f64 / 1000.0).clamp(0.03, 1.0);
        let logical_px = payload.size_px.clamp(32, 128) as f64;
        let cursor_size = CGSize::new(logical_px, logical_px);

        unsafe {
            let cid = (api.main_conn)();
            api.backup_defaults_once(cid);

            let mut applied_slots = 0usize;
            for (slot, st) in states {
                let idents = macos_identifiers_for_state(slot.id);
                if idents.is_empty() {
                    continue;
                }

                let mut cg_imgs: Vec<CGImageRef> = Vec::with_capacity(2);
                if let Some(ref b64_1x) = st.strip1x_png {
                    let bytes = decode_b64_png(b64_1x)?;
                    cg_imgs.push(decode_png_to_normalized_cgimage(&bytes)?);
                }
                if let Some(ref b64_2x) = st.strip2x_png {
                    let bytes = decode_b64_png(b64_2x)?;
                    cg_imgs.push(decode_png_to_normalized_cgimage(&bytes)?);
                }
                if cg_imgs.is_empty() {
                    return Err(format!("状态 {} 缺少 macOS 精灵图数据", slot.id));
                }

                let raw_ptrs: Vec<*const c_void> =
                    cg_imgs.iter().map(|&p| p as *const c_void).collect();
                let arr = CFArrayCreate(
                    ptr::null(),
                    raw_ptrs.as_ptr(),
                    raw_ptrs.len() as isize,
                    &kCFTypeArrayCallBacks as *const c_void,
                );
                // CFArrayCreate retains each CGImageRef; release our local refs now
                for img in cg_imgs {
                    CFRelease(img as CFTypeRef);
                }
                if arr.is_null() {
                    return Err("无法创建指针图像 CFArray".to_string());
                }

                let hot = CGPoint::new(st.hot_x as f64, st.hot_y as f64);
                for &ident in idents {
                    if let Ok(c_ident) = CString::new(ident) {
                        let mut seed: c_int = 0;
                        let err = (api.register_images)(
                            cid,
                            c_ident.as_ptr(),
                            true,
                            true,
                            cursor_size,
                            hot,
                            frame_count,
                            frame_duration,
                            arr,
                            &mut seed,
                        );
                        if err == K_CG_ERROR_SUCCESS {
                            applied_slots += 1;
                        }
                    }
                }

                CFRelease(arr as CFTypeRef);
            }

            // Nudge WindowServer to refresh the active arrow immediately
            if let Some(set_sys) = api.set_sys_defined {
                let _ = set_sys(cid, 0);
            }

            if applied_slots == 0 {
                return Err("未能注册任何系统指针，请检查 macOS 权限设置".to_string());
            }
            Ok(applied_slots)
        }
    }

    pub fn restore() -> Result<(), String> {
        let api = CgsCursorApi::load()?;
        unsafe {
            let cid = (api.main_conn)();

            for &ident in DEFAULT_CURSORS {
                let backup_ident = format!("{BACKUP_PREFIX}{ident}");
                if !api.is_registered(cid, &backup_ident) {
                    continue;
                }
                let Ok(c_bak) = CString::new(backup_ident) else {
                    continue;
                };
                let Ok(c_dst) = CString::new(ident) else {
                    continue;
                };
                let mut size = CGSize::new(0.0, 0.0);
                let mut hot = CGPoint::new(0.0, 0.0);
                let mut frames: usize = 0;
                let mut dur: f64 = 0.0;
                let mut arr: CFArrayRef = ptr::null();
                let err = (api.copy_images)(
                    cid,
                    c_bak.as_ptr(),
                    &mut size,
                    &mut hot,
                    &mut frames,
                    &mut dur,
                    &mut arr,
                );
                if err == K_CG_ERROR_SUCCESS && !arr.is_null() && CFArrayGetCount(arr) > 0 {
                    let mut seed: c_int = 0;
                    let _ = (api.register_images)(
                        cid,
                        c_dst.as_ptr(),
                        true,
                        true,
                        size,
                        hot,
                        frames.max(1),
                        dur,
                        arr,
                        &mut seed,
                    );
                }
                if !arr.is_null() {
                    CFRelease(arr as CFTypeRef);
                }
                if let Some(rm) = api.remove_cursor {
                    let _ = rm(cid, c_bak.as_ptr(), false);
                }
            }

            if let Some(unreg) = api.core_unregister_all {
                let _ = unreg(cid);
            }
            if let Some(cset) = api.core_set {
                for x in 0..45 {
                    let _ = cset(cid, x);
                }
            }
            if let Some(set_sys) = api.set_sys_defined {
                let _ = set_sys(cid, 0);
            }
            Ok(())
        }
    }
}

/* ==================== WINDOWS NATIVE .ANI & REGISTRY ENGINE ==================== */

#[cfg(target_os = "windows")]
#[path = "cursor_theme_win.rs"]
mod win_impl;

/* ==================== TAURI COMMANDS & WINDOW MANAGEMENT ==================== */

const STUDIO_LABEL: &str = "cursor-studio";
static TRAY_NOTICE: std::sync::Mutex<Option<CursorCode>> = std::sync::Mutex::new(None);
static CURSOR_STUDIO_BUILDING: AtomicBool = AtomicBool::new(false);
static CURSOR_STUDIO_VISIBLE: AtomicBool = AtomicBool::new(false);
static CURSOR_STUDIO_READY: AtomicBool = AtomicBool::new(false);
static CURSOR_STUDIO_EPOCH: AtomicU64 = AtomicU64::new(0);
const CURSOR_STUDIO_WARM_SECS: u64 = 15;
const CURSOR_STUDIO_REVEAL_FAILSAFE_MS: u64 = 650;

struct StudioBuildGuard(&'static AtomicBool);
impl Drop for StudioBuildGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn schedule_cursor_studio_retire(app: &AppHandle) {
    let epoch = CURSOR_STUDIO_EPOCH
        .fetch_add(1, Ordering::SeqCst)
        .wrapping_add(1);
    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(CURSOR_STUDIO_WARM_SECS));
        if CURSOR_STUDIO_EPOCH.load(Ordering::SeqCst) != epoch {
            return;
        }
        let h = app_handle.clone();
        let _ = app_handle.run_on_main_thread(move || {
            if CURSOR_STUDIO_EPOCH.load(Ordering::SeqCst) != epoch {
                return;
            }
            if !CURSOR_STUDIO_VISIBLE.load(Ordering::SeqCst) {
                if let Some(win) = h.get_webview_window(STUDIO_LABEL) {
                    let _ = win.destroy();
                }
                CURSOR_STUDIO_READY.store(false, Ordering::SeqCst);
            }
        });
    });
}

fn schedule_cursor_studio_reveal_failsafe(app: &AppHandle, epoch: u64) {
    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(
            CURSOR_STUDIO_REVEAL_FAILSAFE_MS,
        ));
        if CURSOR_STUDIO_EPOCH.load(Ordering::SeqCst) != epoch
            || !CURSOR_STUDIO_VISIBLE.load(Ordering::SeqCst)
            || CURSOR_STUDIO_READY.load(Ordering::SeqCst)
        {
            return;
        }
        let h = app_handle.clone();
        let _ = app_handle.run_on_main_thread(move || {
            if CURSOR_STUDIO_EPOCH.load(Ordering::SeqCst) != epoch
                || !CURSOR_STUDIO_VISIBLE.load(Ordering::SeqCst)
                || CURSOR_STUDIO_READY.load(Ordering::SeqCst)
            {
                return;
            }
            CURSOR_STUDIO_READY.store(true, Ordering::SeqCst);
            if let Some(win) = h.get_webview_window(STUDIO_LABEL) {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        });
    });
}

pub fn spawn_guard(app: AppHandle) {
    #[cfg(target_os = "windows")]
    win_impl::spawn_guard(app);
    #[cfg(not(target_os = "windows"))]
    let _ = app;
}

fn sanitize_studio_query_token(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty() || s.len() > 32 {
        return None;
    }
    if s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
        Some(s.to_string())
    } else {
        None
    }
}

pub fn open_cursor_studio_inner(
    app: &AppHandle,
    pack: Option<&str>,
    skin: Option<&str>,
) -> Result<(), String> {
    let clean_pack = sanitize_studio_query_token(pack);
    let clean_skin = sanitize_studio_query_token(skin);
    let epoch = CURSOR_STUDIO_EPOCH
        .fetch_add(1, Ordering::SeqCst)
        .wrapping_add(1);

    if let Some(win) = app.get_webview_window(STUDIO_LABEL) {
        CURSOR_STUDIO_VISIBLE.store(true, Ordering::SeqCst);
        if clean_pack.is_some() || clean_skin.is_some() {
            let _ = win.emit(
                "cursor-studio-select-pack",
                serde_json::json!({
                    "pack": clean_pack,
                    "skin": clean_skin,
                }),
            );
        }
        if CURSOR_STUDIO_READY.load(Ordering::SeqCst) {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        } else {
            schedule_cursor_studio_reveal_failsafe(app, epoch);
        }
        return Ok(());
    }

    if CURSOR_STUDIO_BUILDING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(());
    }
    let _build_guard = StudioBuildGuard(&CURSOR_STUDIO_BUILDING);
    CURSOR_STUDIO_READY.store(false, Ordering::SeqCst);

    let mut params: Vec<String> = Vec::new();
    if let Some(p) = clean_pack {
        params.push(format!("pack={p}"));
    }
    if let Some(s) = clean_skin {
        params.push(format!("skin={s}"));
    }
    let url = if params.is_empty() {
        "cursor-studio.html".to_string()
    } else {
        format!("cursor-studio.html?{}", params.join("&"))
    };

    let win = WebviewWindowBuilder::new(
        app,
        STUDIO_LABEL,
        WebviewUrl::App(url.into()),
    )
    .title("VibePaw · 鼠标指针美化")
    .inner_size(980.0, 720.0)
    .min_inner_size(780.0, 580.0)
    .transparent(true)
    .decorations(false)
    .shadow(true)
    .resizable(true)
    .minimizable(true)
    .maximizable(true)
    .accept_first_mouse(true)
    .center()
    .focused(false)
    .visible(false)
    .build()
    .map_err(|e| format!("无法打开鼠标美化窗口: {e}"))?;

    let win_clone = win.clone();
    let app_clone = app.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = win_clone.hide();
            CURSOR_STUDIO_VISIBLE.store(false, Ordering::SeqCst);
            schedule_cursor_studio_retire(&app_clone);
        }
    });

    // 等前端首帧壁纸、Logo、主题栏与 17 态指针画布全部绘完后再主动 reveal_cursor_studio，
    // 消除首次开窗的空白骨架闪烁，同时保留 650ms 兜底显窗保证。
    CURSOR_STUDIO_VISIBLE.store(true, Ordering::SeqCst);
    schedule_cursor_studio_reveal_failsafe(app, epoch);
    Ok(())
}

#[tauri::command]
pub fn reveal_cursor_studio(app: AppHandle, window: WebviewWindow) {
    if window.label() != STUDIO_LABEL {
        return;
    }
    CURSOR_STUDIO_READY.store(true, Ordering::SeqCst);
    if !CURSOR_STUDIO_VISIBLE.load(Ordering::SeqCst) {
        return;
    }
    let h = app.clone();
    let _ = app.run_on_main_thread(move || {
        if !CURSOR_STUDIO_VISIBLE.load(Ordering::SeqCst) {
            return;
        }
        if let Some(win) = h.get_webview_window(STUDIO_LABEL) {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        }
    });
}

#[tauri::command]
pub async fn open_cursor_studio(
    app: AppHandle,
    pack: Option<String>,
    skin: Option<String>,
) -> Result<(), String> {
    crate::snow::on_main(&app, move |app| {
        open_cursor_studio_inner(app, pack.as_deref(), skin.as_deref())
    })
    .await?
}

#[tauri::command]
pub async fn get_cursor_theme_status(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<CursorThemeStatus, CursorCommandError> {
    let studio = window.label() == STUDIO_LABEL;
    tauri::async_runtime::spawn_blocking(move || {
        let mut status = build_status(&app);
        if studio {
            status.notice = TRAY_NOTICE.lock().ok().and_then(|mut notice| notice.take());
        }
        status
    })
    .await
    .map_err(|_| CursorCode::OperationFailed.into())
}

fn emit_status(app: &AppHandle) -> CursorThemeStatus {
    let status = build_status(app);
    let _ = app.emit("cursor-theme-changed", &status);
    status
}

#[tauri::command]
pub async fn apply_cursor_pack(
    app: AppHandle,
    payload: CursorPackPayload,
) -> Result<CursorThemeStatus, CursorCommandError> {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        {
            let theme =
                accept_cursor_theme_id(&payload.pack_id).map_err(|_| CursorCode::InvalidPack)?;
            mac_impl::apply(&payload).map_err(|_| CursorCode::OperationFailed)?;
            crate::input_mac::try_reenable_tap();
            save_persisted(
                &app,
                &PersistedCursorState {
                    active: true,
                    pack_id: Some(theme.to_string()),
                    pack_name: Some(payload.pack_name),
                    size_id: Some(payload.size_id),
                    size_px: Some(payload.size_px),
                    active_dir: None,
                    applied_at: Some(now_unix_secs()),
                },
            );
        }

        #[cfg(target_os = "windows")]
        win_impl::apply(&app, &payload)?;

        #[cfg(any(target_os = "macos", target_os = "windows"))]
        return Ok(emit_status(&app));

        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let _ = (app, payload);
            Err(CursorCode::UnsupportedPlatform.into())
        }
    })
    .await
    .map_err(|_| CursorCode::OperationFailed)?
}

pub fn restore_system_cursors_inner(
    app: &AppHandle,
) -> Result<CursorThemeStatus, CursorCommandError> {
    #[cfg(target_os = "macos")]
    {
        mac_impl::restore().map_err(|_| CursorCode::OperationFailed)?;
        crate::input_mac::try_reenable_tap();
        save_persisted(app, &PersistedCursorState::default());
    }

    #[cfg(target_os = "windows")]
    {
        win_impl::restore(app)?;
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    return Ok(emit_status(app));
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = app;
        Err(CursorCode::UnsupportedPlatform.into())
    }
}

#[tauri::command]
pub async fn restore_system_cursors(
    app: AppHandle,
) -> Result<CursorThemeStatus, CursorCommandError> {
    tauri::async_runtime::spawn_blocking(move || restore_system_cursors_inner(&app))
        .await
        .map_err(|_| CursorCode::OperationFailed)?
}

pub async fn restore_from_tray(app: AppHandle) {
    let handle = app.clone();
    let result =
        tauri::async_runtime::spawn_blocking(move || restore_system_cursors_inner(&handle)).await;
    let code = match result {
        Ok(Ok(_)) => return,
        Ok(Err(error)) => error.code,
        Err(_) => CursorCode::OperationFailed,
    };
    if let Ok(mut notice) = TRAY_NOTICE.lock() {
        *notice = Some(code);
    }
    if matches!(
        crate::snow::on_main(&app, |h| open_cursor_studio_inner(h, None, None)).await,
        Ok(Ok(()))
    ) {
        let _ = app.emit_to(STUDIO_LABEL, "cursor-restore-failed", ());
    }
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub async fn open_windows_cursor_settings(window: WebviewWindow) -> Result<(), CursorCommandError> {
    recovery::require_studio(window.label())?;
    win_impl::open_settings()?;
    Ok(())
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub async fn prepare_windows_cursor_recovery(
    app: AppHandle,
    window: WebviewWindow,
    action: RecoveryAction,
) -> Result<String, CursorCommandError> {
    recovery::require_studio(window.label())?;
    tauri::async_runtime::spawn_blocking(move || {
        win_impl::prepare_recovery(&app, action).map_err(Into::into)
    })
    .await
    .map_err(|_| CursorCode::OperationFailed)?
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub async fn commit_windows_cursor_recovery(
    app: AppHandle,
    window: WebviewWindow,
    token: String,
) -> Result<CursorThemeStatus, CursorCommandError> {
    recovery::require_studio(window.label())?;
    let label = window.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        win_impl::commit_recovery(&app, &label, &token)?;
        Ok(emit_status(&app))
    })
    .await
    .map_err(|_| CursorCode::OperationFailed)?
}

#[cfg(target_os = "windows")]
pub(crate) fn uninstall_entry(dispatch_child: bool) -> i32 {
    win_impl::uninstall_entry(dispatch_child)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cursor_state(id: &str, win_key: &str) -> CursorStateInput {
        CursorStateInput {
            id: id.to_string(),
            win_key: win_key.to_string(),
            hot_x: 0,
            hot_y: 0,
            strip1x_png: None,
            strip2x_png: None,
            frames_png: vec!["iVBORw0KGgo=".to_string()],
        }
    }

    fn assert_rejected_without_cursor_writes(
        invalid_state: CursorStateInput,
        expected_error: &str,
    ) {
        let payload = CursorPackPayload {
            pack_id: "capybara".to_string(),
            pack_name: "Capybara".to_string(),
            size_id: "md".to_string(),
            size_px: 64,
            bitmap_px: None,
            bitmap_dpr: None,
            frame_count: 1,
            frame_duration_ms: 135,
            states: vec![cursor_state("normal", "Arrow"), invalid_state],
        };
        let error = validate_windows_frames(&payload).unwrap_err();
        assert_eq!(error, expected_error);
    }

    #[test]
    fn rejects_cursor_state_paths_without_backup_or_writes() {
        for id in ["../escape", r"..\escape", "help/extra", "help\0"] {
            assert_rejected_without_cursor_writes(
                cursor_state(id, "Help"),
                &format!("未知或非法的指针状态 ID: {id:?}"),
            );
        }
    }

    #[test]
    fn rejects_unknown_cursor_state_without_backup_or_writes() {
        assert_rejected_without_cursor_writes(
            cursor_state("unknown", "Help"),
            "未知或非法的指针状态 ID: \"unknown\"",
        );
    }

    #[test]
    fn rejects_duplicate_cursor_state_without_backup_or_writes() {
        assert_rejected_without_cursor_writes(
            cursor_state("normal", "Arrow"),
            "重复的指针状态 ID: normal",
        );
    }

    #[test]
    fn rejects_forged_cursor_win_key_without_backup_or_writes() {
        for win_key in ["NotCursorSlot", "Arrow", "help"] {
            assert_rejected_without_cursor_writes(
                cursor_state("help", win_key),
                "指针状态 help 的 win_key 必须为 Help",
            );
        }
    }

    #[test]
    fn preflight_requires_every_slot_eight_sized_png_frames_and_in_bounds_hotspots() {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend_from_slice(&64u32.to_be_bytes());
        png.extend_from_slice(&64u32.to_be_bytes());
        png.extend_from_slice(&[8, 6, 0, 0, 0]);
        png.extend_from_slice(&crc32fast::hash(&png[12..]).to_be_bytes());
        let frame = base64::engine::general_purpose::STANDARD.encode(png);
        let mut payload = CursorPackPayload {
            pack_id: "naiwa".into(),
            pack_name: "Naiwa".into(),
            size_id: "md".into(),
            size_px: 64,
            bitmap_px: Some(64),
            bitmap_dpr: Some(1.0),
            frame_count: 8,
            frame_duration_ms: 135,
            states: CURSOR_SLOTS
                .iter()
                .rev()
                .map(|slot| CursorStateInput {
                    hot_x: 63,
                    hot_y: 63,
                    frames_png: vec![frame.clone(); 8],
                    ..cursor_state(slot.id, slot.win_key)
                })
                .collect(),
        };
        for (slot, ani) in CURSOR_SLOTS
            .iter()
            .zip(validate_windows_frames(&payload).unwrap())
        {
            assert_eq!(slot.ani_filename, format!("{}.ani", slot.id));
            assert_eq!(&ani[24..28], &8u32.to_le_bytes());
        }
        let removed = payload.states.pop().unwrap();
        assert!(validate_windows_frames(&payload).is_err());
        payload.states.push(removed);
        payload.states[0].hot_x = 64;
        assert!(validate_windows_frames(&payload).is_err());
        payload.states[0].hot_x = 0;
        payload.states[0].frames_png[7] = "iVBORw0KGgo=".into();
        assert!(validate_windows_frames(&payload).is_err());
        payload.states[0].frames_png.pop();
        assert!(validate_windows_frames(&payload).is_err());
    }

    // Optional end-to-end export of real Cursor Studio payloads, without touching HKCU.
    // Set VIBEPAW_CURSOR_FIXTURES to a directory of <pack-id>.json and run with --ignored.
    #[test]
    #[ignore = "requires local Windows payload fixtures from Cursor Studio"]
    fn export_windows_cursor_pack_fixture() {
        use std::{fs, path::PathBuf};

        let root = PathBuf::from(std::env::var_os("VIBEPAW_CURSOR_FIXTURES").unwrap());
        let out = root.join("ani");
        fs::create_dir(&out).unwrap(); // Never overwrite a previous export.
        for &theme in CURSOR_THEME_IDS {
            let bytes = fs::read(root.join(format!("{theme}.json"))).unwrap();
            let payload: CursorPackPayload = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(payload.pack_id, theme);
            let frames = validate_windows_frames(&payload).unwrap();
            assert_eq!(frames.len(), CURSOR_SLOTS.len());
            let dir = out.join(theme);
            fs::create_dir(&dir).unwrap();
            for (slot, ani) in CURSOR_SLOTS.iter().zip(frames) {
                fs::write(dir.join(slot.ani_filename), ani).unwrap();
            }
        }
    }

    #[test]
    fn encodes_valid_cur_header_and_hotspot() {
        let fake_png = vec![0x89, b'P', b'N', b'G', 1, 2, 3, 4];
        let cur = encode_cur_from_png(&fake_png, 64, 64, 4, 3);
        assert_eq!(cur.len(), 22 + fake_png.len());
        // idReserved=0, idType=2 (.CUR), idCount=1
        assert_eq!(&cur[0..6], &[0, 0, 2, 0, 1, 0]);
        assert_eq!(cur[6], 64);
        assert_eq!(cur[7], 64);
        assert_eq!(u16::from_le_bytes([cur[10], cur[11]]), 4);
        assert_eq!(u16::from_le_bytes([cur[12], cur[13]]), 3);
        assert_eq!(
            u32::from_le_bytes([cur[14], cur[15], cur[16], cur[17]]),
            fake_png.len() as u32
        );
        assert_eq!(u32::from_le_bytes([cur[18], cur[19], cur[20], cur[21]]), 22);
        assert_eq!(&cur[22..], &fake_png[..]);
        // PNG-in-CUR keeps the alpha channel. A DIB XOR/AND cursor would start
        // with BITMAPINFOHEADER.biSize = 40 and paint transparent texels white.
        assert_eq!(&cur[22..26], &[0x89, b'P', b'N', b'G']);
        assert_ne!(u32::from_le_bytes([cur[22], cur[23], cur[24], cur[25]]), 40);
    }

    #[test]
    fn encodes_valid_riff_acon_ani_structure() {
        let f1 = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1]; // odd length tests RIFF padding!
        let f2 = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 2, 3];
        let ani = encode_ani_from_png_frames(&[f1, f2], 64, 64, 4, 3, 135).unwrap();
        assert_eq!(&ani[0..4], b"RIFF");
        let riff_len = u32::from_le_bytes([ani[4], ani[5], ani[6], ani[7]]) as usize;
        assert_eq!(riff_len + 8, ani.len());
        assert_eq!(&ani[8..12], b"ACON");
        assert_eq!(&ani[12..16], b"anih");
        assert_eq!(u32::from_le_bytes([ani[16], ani[17], ani[18], ani[19]]), 36);
        // nFrames = 2, nSteps = 2, jiffies = round(0.135*60) = 8, bfAttributes = AF_ICON (1)
        assert_eq!(u32::from_le_bytes([ani[24], ani[25], ani[26], ani[27]]), 2);
        assert_eq!(u32::from_le_bytes([ani[28], ani[29], ani[30], ani[31]]), 2);
        assert_eq!(u32::from_le_bytes([ani[48], ani[49], ani[50], ani[51]]), 8);
        assert_eq!(u32::from_le_bytes([ani[52], ani[53], ani[54], ani[55]]), 1);
        assert_eq!(&ani[56..60], b"LIST");
        assert_eq!(&ani[64..68], b"fram");
    }

    #[test]
    fn windows_cursor_size_mapping() {
        assert_eq!(clamp_win_cursor_base_size(16), 32);
        assert_eq!(clamp_win_cursor_base_size(48), 48);
        assert_eq!(clamp_win_cursor_base_size(84), 84);
        assert_eq!(clamp_win_cursor_base_size(300), 144);

        assert_eq!(accessibility_cursor_size_step(32), 1);
        assert_eq!(accessibility_cursor_size_step(48), 2);
        assert_eq!(accessibility_cursor_size_step(64), 3);
        assert_eq!(accessibility_cursor_size_step(84), 4);
        assert_eq!(accessibility_cursor_size_step(96), 5);
        assert_eq!(accessibility_cursor_size_step(112), 6);

        assert_eq!(size_id_for_px(36), "xs");
        assert_eq!(size_id_for_px(48), "sm");
        assert_eq!(size_id_for_px(64), "md");
        assert_eq!(size_id_for_px(84), "lg");
        assert_eq!(size_id_for_px(72), "custom");
    }

    #[test]
    fn cursor_bitmap_is_premultiplied_so_light_edges_do_not_overflow() {
        assert_eq!(CURSOR_CG_BITMAP_INFO & 0x1F, 1, "premultiplied last");
        assert_ne!(CURSOR_CG_BITMAP_INFO & 0x1F, 3, "straight alpha fringes");

        let dark = [0x18, 0x18, 0x1b];
        let white_matte = [255, 255, 255, 40];
        let ink_edge = [92, 49, 20, 40];
        let bloom = composite_straight_as_premultiplied(white_matte, dark);
        let settled_white = composite_straight_over(white_matte, dark);
        let settled_ink = composite_straight_over(ink_edge, dark);
        assert!(bloom[0] > 200 && bloom[1] > 200 && bloom[2] > 200);
        assert!(u16::from(bloom[0]) > u16::from(settled_white[0]) + 120);
        assert!(settled_ink[0] < 90 && settled_ink[1] < 70 && settled_ink[2] < 60);

        let mut clear = [255u8, 255, 255, 0, 92, 49, 20, 255];
        settle_cursor_straight_alpha(&mut clear);
        assert_eq!(&clear[..4], &[0, 0, 0, 0]);
        assert_eq!(&clear[4..], &[92, 49, 20, 255]);
    }

    #[test]
    fn built_in_cursor_themes_are_accepted_and_illegal_ids_are_rejected() {
        for id in [
            "capybara",
            "rilakkuma",
            "hellokitty",
            "usagi",
            "naiwa",
            "dimo",
            "xiaohei",
        ] {
            assert!(persisted_cache_dir_ok(id, &format!("{id}_64px")));
            assert_eq!(accept_cursor_theme_id(id).unwrap(), id);
            assert_eq!(theme_cache_dir_name(id, 64).unwrap(), format!("{id}_64px"));
        }
        for id in [
            "",
            " ",
            "naiwa ",
            "Naiwa",
            "unknown",
            "cat", // Pet skin ID, not the cursor pack ID.
            "custom",
            ".",
            "..",
            "../naiwa",
            "naiwa/..",
            "naiwa/../../etc",
            r"..\..\Windows",
            "/etc/passwd",
            r"naiwa\..\system",
            "capybara/naiwa",
            "naiwa\u{0}",
            "....//naiwa",
            "usagi/../capybara",
        ] {
            assert!(accept_cursor_theme_id(id).is_err(), "{id:?}");
            assert!(theme_cache_dir_name(id, 64).is_err(), "{id:?}");
        }

        let kept = sanitize_persisted_cursor_state(PersistedCursorState {
            active: true,
            pack_id: Some("naiwa".to_string()),
            pack_name: Some("Naiwa".to_string()),
            size_id: Some("md".to_string()),
            size_px: Some(64),
            active_dir: Some("naiwa_64px".to_string()),
            applied_at: Some(1),
        });
        assert!(kept.active);
        assert_eq!(kept.pack_id.as_deref(), Some("naiwa"));
        assert_eq!(kept.active_dir.as_deref(), Some("naiwa_64px"));
        assert_eq!(kept.size_id.as_deref(), Some("md"));

        let traversed = sanitize_persisted_cursor_state(PersistedCursorState {
            active: true,
            pack_id: Some("../naiwa".to_string()),
            pack_name: Some("bad".to_string()),
            size_id: Some("md".to_string()),
            size_px: Some(64),
            active_dir: Some("../../tmp".to_string()),
            applied_at: Some(1),
        });
        assert!(!traversed.active);
        assert!(traversed.pack_id.is_none());
        assert!(traversed.active_dir.is_none());

        let empty = sanitize_persisted_cursor_state(PersistedCursorState {
            active: true,
            pack_id: Some(String::new()),
            pack_name: None,
            size_id: None,
            size_px: None,
            active_dir: Some("naiwa_64px".to_string()),
            applied_at: None,
        });
        assert!(!empty.active);
        assert!(empty.pack_id.is_none());
        assert!(empty.active_dir.is_none());

        let dropped_dir = sanitize_persisted_cursor_state(PersistedCursorState {
            active: true,
            pack_id: Some("naiwa".to_string()),
            pack_name: Some("Naiwa".to_string()),
            size_id: Some("../../etc".to_string()),
            size_px: Some(64),
            active_dir: Some("naiwa_64px/../../tmp".to_string()),
            applied_at: Some(2),
        });
        assert!(dropped_dir.active);
        assert_eq!(dropped_dir.pack_id.as_deref(), Some("naiwa"));
        assert!(dropped_dir.active_dir.is_none());
        assert!(dropped_dir.size_id.is_none());
        assert!(persisted_cache_dir_ok("naiwa", "naiwa_84px"));
        assert!(!persisted_cache_dir_ok("naiwa", "capybara_64px"));
        assert!(!persisted_cache_dir_ok("rilakkuma", "../rilakkuma_64px"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn spi_setcursors_flags_omit_updateinifile() {
        use windows::Win32::UI::WindowsAndMessaging::{SPIF_SENDCHANGE, SPIF_UPDATEINIFILE};
        assert_eq!(
            win_impl::SPI_SETCURSORS_BROADCAST_FLAGS.0 & SPIF_UPDATEINIFILE.0,
            0,
            "SPI_SETCURSORS must not pass SPIF_UPDATEINIFILE (fails with ERROR_INVALID_HANDLE 0x80070006 on Windows 11)"
        );
        assert_ne!(
            win_impl::SPI_SETCURSORS_BROADCAST_FLAGS.0 & SPIF_SENDCHANGE.0,
            0
        );
    }
}
