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

/// `kCGImageAlphaPremultipliedLast`. CoreGraphics only composites premultiplied
/// images. Straight alpha (`kCGImageAlphaLast` = 3) is treated as premultiplied,
/// so a light edge pixel overflows and blooms into a white fringe.
pub const CURSOR_CG_BITMAP_INFO: u32 = 1;

/// Composite straight (unassociated) RGBA over an opaque RGB background.
#[cfg(test)]
pub fn composite_straight_over(src: [u8; 4], dst: [u8; 3]) -> [u8; 3] {
    let a = u32::from(src[3]);
    let inv = 255 - a;
    let ch = |s: u8, d: u8| -> u8 {
        ((u32::from(s) * a + u32::from(d) * inv + 127) / 255) as u8
    };
    [ch(src[0], dst[0]), ch(src[1], dst[1]), ch(src[2], dst[2])]
}

/// Straight RGB wrongly added as if it were already premultiplied.
/// A low-alpha white matte then floods a dark background.
#[cfg(test)]
pub fn composite_straight_as_premultiplied(src: [u8; 4], dst: [u8; 3]) -> [u8; 3] {
    let inv = 255 - u32::from(src[3]);
    let ch = |s: u8, d: u8| -> u8 {
        (u32::from(s) + (u32::from(d) * inv + 127) / 255).min(255) as u8
    };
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
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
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
    pub bitmap_px: Option<u32>,
    pub frame_count: u32,
    pub frame_duration_ms: u32,
    pub states: Vec<CursorStateInput>,
}

/// Built-in animated cursor themes. `naiwa` ranks with the other pet packs.
pub const CURSOR_THEME_IDS: &[&str] = &["capybara", "rilakkuma", "hellokitty", "usagi", "naiwa"];

pub fn accept_cursor_theme_id(raw: &str) -> Result<&'static str, String> {
    CURSOR_THEME_IDS
        .iter()
        .copied()
        .find(|id| *id == raw)
        .ok_or_else(|| "未知或非法的鼠标指针主题".to_string())
}

fn theme_cache_dir_name(theme: &str, size_px: u32) -> Result<String, String> {
    let theme = accept_cursor_theme_id(theme)?;
    Ok(format!("{theme}_{size_px}px"))
}

fn is_safe_size_token(sid: &str) -> bool {
    (1..=16).contains(&sid.len()) && sid.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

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

fn state_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let _ = std::fs::create_dir_all(&dir);
    Ok(dir.join("cursor-theme-state.json"))
}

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

fn save_persisted(app: &AppHandle, st: &PersistedCursorState) {
    if let Ok(p) = state_file_path(app) {
        if let Ok(raw) = serde_json::to_string_pretty(st) {
            let _ = std::fs::write(p, raw);
        }
    }
}

fn build_status(app: &AppHandle) -> CursorThemeStatus {
    let st = load_persisted(app);
    CursorThemeStatus {
        active: st.active,
        pack_id: st.pack_id,
        pack_name: st.pack_name,
        size_id: st.size_id,
        size_px: st.size_px,
        applied_at: st.applied_at,
        platform: current_platform().to_string(),
        supported: cfg!(any(target_os = "macos", target_os = "windows")),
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
pub fn encode_cur_from_png(png_bytes: &[u8], width: u32, height: u32, hot_x: u32, hot_y: u32) -> Vec<u8> {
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
    let jiffies = ((frame_duration_ms as f64 / 1000.0) * 60.0).round().max(1.0) as u32;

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
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub fn size_id_for_px(px: u32) -> &'static str {
    match px {
        36 => "xs",
        48 => "sm",
        64 => "md",
        84 => "lg",
        _ => "custom",
    }
}

/// Detects whether a Windows `HKCU\Control Panel\Cursors\Arrow` registry value was reset back
/// to a built-in Windows Aero/system default cursor (e.g. by the Windows Accessibility slider
/// or a Windows theme switch), while deliberately returning `false` for third-party custom packs.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub fn is_windows_default_or_empty_cursor(val: &str) -> bool {
    let trimmed = val.trim();
    if trimmed.is_empty() {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase().replace('/', "\\");
    if lower.contains("vibepaw") {
        return false;
    }
    lower.contains("%systemroot%\\cursors\\")
        || lower.contains("\\windows\\cursors\\")
        || lower.ends_with("\\aero_arrow.cur")
        || lower.ends_with("\\aero_arrow_l.cur")
        || lower.ends_with("\\aero_arrow_xl.cur")
}

struct CursorSlot {
    id: &'static str,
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

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn write_windows_ani_directory(
    dir: &Path,
    payload: &CursorPackPayload,
    backup_registry: impl FnOnce() -> Result<(), String>,
) -> Result<Vec<(&'static str, PathBuf)>, String> {
    let states = validate_cursor_states(&payload.states)?;
    backup_registry()?;
    std::fs::create_dir_all(dir).map_err(|e| format!("无法创建指针目录: {e}"))?;
    let frame_px = payload.bitmap_px.unwrap_or(payload.size_px).clamp(32, 256);
    let mut written = Vec::with_capacity(states.len());
    for (slot, st) in states {
        let mut frames = Vec::with_capacity(st.frames_png.len());
        for f_b64 in &st.frames_png {
            frames.push(decode_b64_png(f_b64)?);
        }
        if frames.is_empty() {
            return Err(format!("状态 {} 缺少动画帧数据", slot.id));
        }
        let ani_bytes = encode_ani_from_png_frames(
            &frames,
            frame_px,
            frame_px,
            st.hot_x,
            st.hot_y,
            payload.frame_duration_ms,
        )?;
        let fname = slot.ani_filename;
        let path = dir.join(fname);
        std::fs::write(&path, ani_bytes).map_err(|e| format!("写入 {fname} 失败: {e}"))?;
        written.push((slot.win_key, path));
    }

    Ok(written)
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
        fn CGImageSourceCreateWithData(data: CFDataRef, options: *const c_void) -> CGImageSourceRef;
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
    type FnGetDataSize = unsafe extern "C" fn(CGSConnectionID, *const c_char, *mut usize) -> CGError;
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
                let cg_path = CString::new("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics").unwrap();
                let as_path = CString::new("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices").unwrap();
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
                        Some(std::mem::transmute::<*mut c_void, FnCoreUnregisterAll>(p_unreg))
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

                let raw_ptrs: Vec<*const c_void> = cg_imgs.iter().map(|&p| p as *const c_void).collect();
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
mod win_impl {
    use super::*;
    use std::collections::BTreeMap;
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::Duration;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegNotifyChangeKeyValue, RegOpenKeyExW, RegQueryValueExW,
        RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_NOTIFY, KEY_READ, KEY_WRITE, REG_DWORD,
        REG_EXPAND_SZ, REG_NOTIFY_CHANGE_LAST_SET, REG_SZ, REG_VALUE_TYPE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        SystemParametersInfoW, SPIF_SENDCHANGE, SPIF_UPDATEINIFILE, SPI_SETCURSORS,
        SYSTEM_PARAMETERS_INFO_ACTION, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
    };

    /// Undocumented Win32 `SystemParametersInfoW` action (`SPI_SETMOUSECURSORSIZE`) used by
    /// Windows 10/11 Settings to update `CursorBaseSize` live without signing out.
    const SPI_SETMOUSECURSORSIZE: SYSTEM_PARAMETERS_INFO_ACTION =
        SYSTEM_PARAMETERS_INFO_ACTION(0x2029);

    /// Flags for `SPI_SETCURSORS`: MUST omit `SPIF_UPDATEINIFILE` because `SPI_SETCURSORS`
    /// reloads cursors *from* the registry rather than writing back to the user profile.
    /// Passing `SPIF_UPDATEINIFILE` fails on Windows 11 with `ERROR_INVALID_HANDLE (0x80070006)`.
    pub(super) const SPI_SETCURSORS_BROADCAST_FLAGS: SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS =
        SPIF_SENDCHANGE;

    fn windows_scheme_name(theme_id: &str) -> &'static str {
        match theme_id {
            "capybara" => "VibePaw 水豚噜噜",
            "rilakkuma" => "VibePaw 轻松熊",
            "hellokitty" => "VibePaw Hello Kitty",
            "usagi" => "VibePaw 乌萨奇",
            "naiwa" => "VibePaw 圣诞奶蛙",
            _ => "VibePaw",
        }
    }

    static SELF_WRITE_UNTIL_MS: AtomicU64 = AtomicU64::new(0);

    #[derive(Debug, Clone, Serialize, Deserialize, Default)]
    #[serde(rename_all = "camelCase")]
    struct WinCursorMetaBackup {
        cursor_base_size: Option<u32>,
        scheme_source: Option<u32>,
        accessibility_cursor_size: Option<u32>,
    }

    fn now_unix_millis() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    fn mark_self_write() {
        SELF_WRITE_UNTIL_MS.store(now_unix_millis().saturating_add(1600), Ordering::Relaxed);
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn read_reg_string(hkey: HKEY, name: &str) -> Option<String> {
        let wname = to_wide(name);
        let mut reg_type = REG_VALUE_TYPE(0);
        let mut len: u32 = 0;
        unsafe {
            if RegQueryValueExW(
                hkey,
                PCWSTR(wname.as_ptr()),
                None,
                Some(&mut reg_type),
                None,
                Some(&mut len),
            )
            .is_err()
                || len == 0
            {
                return None;
            }
            let mut buf = vec![0u8; len as usize];
            if RegQueryValueExW(
                hkey,
                PCWSTR(wname.as_ptr()),
                None,
                Some(&mut reg_type),
                Some(buf.as_mut_ptr()),
                Some(&mut len),
            )
            .is_err()
            {
                return None;
            }
            let u16s: Vec<u16> = buf
                .chunks_exact(2)
                .map(|c| u16::from_le_bytes([c[0], c[1]]))
                .take_while(|&v| v != 0)
                .collect();
            Some(String::from_utf16_lossy(&u16s))
        }
    }

    fn read_reg_dword(hkey: HKEY, name: &str) -> Option<u32> {
        let wname = to_wide(name);
        let mut reg_type = REG_VALUE_TYPE(0);
        let mut buf = [0u8; 4];
        let mut len: u32 = 4;
        unsafe {
            if RegQueryValueExW(
                hkey,
                PCWSTR(wname.as_ptr()),
                None,
                Some(&mut reg_type),
                Some(buf.as_mut_ptr()),
                Some(&mut len),
            )
            .is_err()
                || len < 4
            {
                return None;
            }
            Some(u32::from_le_bytes(buf))
        }
    }

    fn write_reg_string_typed(
        hkey: HKEY,
        name: &str,
        value: &str,
        reg_type: REG_VALUE_TYPE,
    ) -> Result<(), String> {
        let wname = to_wide(name);
        let wval = to_wide(value);
        let bytes: Vec<u8> = wval.iter().flat_map(|u| u.to_le_bytes()).collect();
        unsafe {
            RegSetValueExW(
                hkey,
                PCWSTR(wname.as_ptr()),
                0,
                reg_type,
                Some(&bytes),
            )
            .ok()
            .map_err(|e| format!("写入注册表 {name} 失败: {e}"))
        }
    }

    fn write_reg_string(hkey: HKEY, name: &str, value: &str) -> Result<(), String> {
        write_reg_string_typed(hkey, name, value, REG_SZ)
    }

    fn write_reg_expand_string(hkey: HKEY, name: &str, value: &str) -> Result<(), String> {
        write_reg_string_typed(hkey, name, value, REG_EXPAND_SZ)
    }

    fn write_reg_dword(hkey: HKEY, name: &str, value: u32) -> Result<(), String> {
        let wname = to_wide(name);
        let bytes = value.to_le_bytes();
        unsafe {
            RegSetValueExW(
                hkey,
                PCWSTR(wname.as_ptr()),
                0,
                REG_DWORD,
                Some(&bytes),
            )
            .ok()
            .map_err(|e| format!("写入注册表 DWORD {name} 失败: {e}"))
        }
    }

    fn sync_accessibility_cursor_size(step: Option<u32>) {
        let subkey = to_wide("Software\\Microsoft\\Accessibility");
        let mut hkey = HKEY::default();
        unsafe {
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                0,
                KEY_WRITE,
                &mut hkey,
            )
            .is_err()
            {
                return;
            }
            match step {
                Some(v) => {
                    let _ = write_reg_dword(hkey, "CursorSize", v);
                }
                None => {
                    let wname = to_wide("CursorSize");
                    let _ = RegDeleteValueW(hkey, PCWSTR(wname.as_ptr()));
                }
            }
            let _ = RegCloseKey(hkey);
        }
    }

    fn read_accessibility_cursor_size() -> Option<u32> {
        let subkey = to_wide("Software\\Microsoft\\Accessibility");
        let mut hkey = HKEY::default();
        unsafe {
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                0,
                KEY_READ,
                &mut hkey,
            )
            .is_err()
            {
                return None;
            }
            let val = read_reg_dword(hkey, "CursorSize");
            let _ = RegCloseKey(hkey);
            val
        }
    }

    fn apply_win_cursor_size_live(base_size: u32) {
        let clamped = clamp_win_cursor_base_size(base_size);
        unsafe {
            let _ = SystemParametersInfoW(
                SPI_SETMOUSECURSORSIZE,
                0,
                Some(clamped as usize as *mut c_void),
                SPIF_UPDATEINIFILE | SPIF_SENDCHANGE,
            );
        }
    }

    fn broadcast_cursors_changed() -> Result<(), String> {
        unsafe {
            if SystemParametersInfoW(SPI_SETCURSORS, 0, None, SPI_SETCURSORS_BROADCAST_FLAGS)
                .is_ok()
            {
                return Ok(());
            }
            // Fallback without broadcast flags in case a stalled top-level window blocks WM_SETTINGCHANGE
            SystemParametersInfoW(
                SPI_SETCURSORS,
                0,
                None,
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
            )
            .map_err(|e| format!("刷新 Windows 系统指针失败: {e}"))
        }
    }

    fn backup_file(app: &AppHandle) -> Result<PathBuf, String> {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let _ = std::fs::create_dir_all(&dir);
        Ok(dir.join("windows-cursor-backup.json"))
    }

    fn meta_backup_file(app: &AppHandle) -> Result<PathBuf, String> {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let _ = std::fs::create_dir_all(&dir);
        Ok(dir.join("windows-cursor-meta-backup.json"))
    }

    fn backup_registry_once(app: &AppHandle) -> Result<(), String> {
        let bak_path = backup_file(app)?;
        let meta_path = meta_backup_file(app)?;
        if bak_path.exists() && meta_path.exists() {
            return Ok(());
        }

        let subkey = to_wide("Control Panel\\Cursors");
        let mut hkey = HKEY::default();
        unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                0,
                KEY_READ,
                &mut hkey,
            )
            .ok()
            .map_err(|e| format!("无法读取 Windows 指针注册表: {e}"))?;
        }

        if !bak_path.exists() {
            let mut map = BTreeMap::new();
            if let Some(def) = read_reg_string(hkey, "") {
                map.insert(String::new(), def);
            }
            for slot in CURSOR_SLOTS {
                let win_key = slot.win_key;
                map.insert(
                    win_key.to_string(),
                    read_reg_string(hkey, win_key).unwrap_or_default(),
                );
            }
            if let Ok(json) = serde_json::to_string_pretty(&map) {
                let _ = std::fs::write(&bak_path, json);
            }
        }

        if !meta_path.exists() {
            let meta = WinCursorMetaBackup {
                cursor_base_size: read_reg_dword(hkey, "CursorBaseSize"),
                scheme_source: read_reg_dword(hkey, "Scheme Source"),
                accessibility_cursor_size: read_accessibility_cursor_size(),
            };
            if let Ok(json) = serde_json::to_string_pretty(&meta) {
                let _ = std::fs::write(&meta_path, json);
            }
        }

        unsafe {
            let _ = RegCloseKey(hkey);
        }
        Ok(())
    }

    fn write_scheme_and_size(
        scheme_name: &'static str,
        written: &[(&'static str, PathBuf)],
        base_size: u32,
    ) -> Result<(), String> {
        let subkey = to_wide("Control Panel\\Cursors");
        let mut hkey = HKEY::default();
        unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                0,
                KEY_WRITE,
                &mut hkey,
            )
            .ok()
            .map_err(|e| format!("无法写入 Windows 指针注册表: {e}"))?;
        }

        let _ = write_reg_string(hkey, "", scheme_name);
        let _ = write_reg_dword(hkey, "Scheme Source", 1);
        let _ = write_reg_dword(hkey, "CursorBaseSize", base_size);

        for (win_key, path) in written {
            write_reg_expand_string(hkey, win_key, &path.to_string_lossy())?;
        }
        unsafe {
            let _ = RegCloseKey(hkey);
        }

        // Also register named scheme string under Control Panel\Cursors\Schemes so main.cpl recognizes it
        let schemes_subkey = to_wide("Control Panel\\Cursors\\Schemes");
        let mut h_schemes = HKEY::default();
        unsafe {
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(schemes_subkey.as_ptr()),
                0,
                KEY_WRITE,
                &mut h_schemes,
            )
            .is_ok()
            {
                let mut ordered = Vec::with_capacity(CURSOR_SLOTS.len());
                for slot in CURSOR_SLOTS {
                    let p = written
                        .iter()
                        .find(|(k, _)| *k == slot.win_key)
                        .map(|(_, path)| path.to_string_lossy().to_string())
                        .unwrap_or_default();
                    ordered.push(p);
                }
                let _ = write_reg_string(h_schemes, scheme_name, &ordered.join(","));
                let _ = RegCloseKey(h_schemes);
            }
        }

        sync_accessibility_cursor_size(Some(accessibility_cursor_size_step(base_size)));
        Ok(())
    }

    fn read_current_arrow_and_size() -> Option<(String, Option<u32>)> {
        let subkey = to_wide("Control Panel\\Cursors");
        let mut hkey = HKEY::default();
        unsafe {
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                0,
                KEY_READ,
                &mut hkey,
            )
            .is_err()
            {
                return None;
            }
            let arrow = read_reg_string(hkey, "Arrow").unwrap_or_default();
            let base_size = read_reg_dword(hkey, "CursorBaseSize");
            let _ = RegCloseKey(hkey);
            Some((arrow, base_size))
        }
    }

    fn prune_cursor_cache(cursors_root: &Path, keep: Option<&Path>) {
        let Ok(entries) = std::fs::read_dir(cursors_root) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if keep.map(|k| k == path.as_path()).unwrap_or(false) {
                continue;
            }
            if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                let _ = std::fs::remove_dir_all(&path);
            }
        }
    }

    pub fn apply(app: &AppHandle, payload: &CursorPackPayload) -> Result<String, String> {
        let theme = accept_cursor_theme_id(&payload.pack_id)?;

        let base_size = clamp_win_cursor_base_size(payload.size_px);
        let app_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let cursors_root = app_dir.join("cursors");
        let dir_name = theme_cache_dir_name(theme, base_size)?;
        let out_dir = cursors_root.join(&dir_name);
        let written = write_windows_ani_directory(&out_dir, payload, || backup_registry_once(app))?;
        let scheme_name = windows_scheme_name(theme);

        mark_self_write();
        // 1. Write all 17 .ani paths, CursorBaseSize, named scheme, and Accessibility sync
        write_scheme_and_size(scheme_name, &written, base_size)?;
        // 2. Push kernel CursorBaseSize live (0x2029) without requiring Windows sign-out
        apply_win_cursor_size_live(base_size);
        // 3. Guard against any Windows build where 0x2029 resets custom paths
        if let Some((arrow, _)) = read_current_arrow_and_size() {
            if is_windows_default_or_empty_cursor(&arrow) {
                let _ = write_scheme_and_size(scheme_name, &written, base_size);
            }
        }
        // 4. Reload all 17 .ani cursors at the newly active kernel CursorBaseSize
        broadcast_cursors_changed()?;
        mark_self_write();
        prune_cursor_cache(&cursors_root, Some(&out_dir));
        Ok(dir_name)
    }

    pub fn restore(app: &AppHandle) -> Result<(), String> {
        mark_self_write();
        let bak_path = backup_file(app)?;
        let meta_path = meta_backup_file(app)?;
        let saved: BTreeMap<String, String> = std::fs::read_to_string(&bak_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        let meta: WinCursorMetaBackup = std::fs::read_to_string(&meta_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();

        let orig_base_size = clamp_win_cursor_base_size(meta.cursor_base_size.unwrap_or(32));
        let subkey = to_wide("Control Panel\\Cursors");
        let mut hkey = HKEY::default();
        unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                0,
                KEY_WRITE,
                &mut hkey,
            )
            .ok()
            .map_err(|e| format!("无法恢复 Windows 指针注册表: {e}"))?;
        }

        let def_name = saved.get("").map(|s| s.as_str()).unwrap_or("");
        let _ = write_reg_string(hkey, "", def_name);
        if let Some(src) = meta.scheme_source {
            let _ = write_reg_dword(hkey, "Scheme Source", src);
        }
        let _ = write_reg_dword(hkey, "CursorBaseSize", orig_base_size);
        for slot in CURSOR_SLOTS {
            let win_key = slot.win_key;
            let val = saved.get(win_key).map(|s| s.as_str()).unwrap_or("");
            let _ = write_reg_expand_string(hkey, win_key, val);
        }
        unsafe {
            let _ = RegCloseKey(hkey);
        }

        sync_accessibility_cursor_size(meta.accessibility_cursor_size);

        apply_win_cursor_size_live(orig_base_size);
        broadcast_cursors_changed()?;
        mark_self_write();

        let _ = std::fs::remove_file(bak_path);
        let _ = std::fs::remove_file(meta_path);

        if let Ok(app_dir) = app.path().app_data_dir() {
            prune_cursor_cache(&app_dir.join("cursors"), None);
        }
        Ok(())
    }

    fn resolve_cached_cursor_dir(app: &AppHandle, st: &PersistedCursorState) -> Option<PathBuf> {
        let theme = accept_cursor_theme_id(st.pack_id.as_deref()?).ok()?;
        let cursors_root = app.path().app_data_dir().ok()?.join("cursors");
        if let Some(dir) = st
            .active_dir
            .as_deref()
            .filter(|dir| persisted_cache_dir_ok(theme, dir))
        {
            let candidate = cursors_root.join(dir);
            if candidate.join("normal.ani").is_file() {
                return Some(candidate);
            }
        }
        if let Some(px) = st.size_px {
            if let Ok(name) = theme_cache_dir_name(theme, px) {
                let candidate = cursors_root.join(name);
                if candidate.join("normal.ani").is_file() {
                    return Some(candidate);
                }
            }
        }
        if let Some(sid) = st.size_id.as_deref().filter(|sid| is_safe_size_token(sid)) {
            let candidate = cursors_root.join(format!("{theme}_{sid}"));
            if candidate.join("normal.ani").is_file() {
                return Some(candidate);
            }
        }
        let prefix = format!("{theme}_");
        let entries = std::fs::read_dir(&cursors_root).ok()?;
        for entry in entries.flatten() {
            let path = entry.path();
            let name = path.file_name().and_then(|n| n.to_str())?;
            if path.is_dir()
                && name.starts_with(&prefix)
                && persisted_cache_dir_ok(theme, name)
                && path.join("normal.ani").is_file()
            {
                return Some(path);
            }
        }
        None
    }

    fn heal_if_wiped_by_windows(app: &AppHandle) {
        let mut st = load_persisted(app);
        if !st.active {
            return;
        }
        let Some((arrow, current_base_size)) = read_current_arrow_and_size() else {
            return;
        };
        if !is_windows_default_or_empty_cursor(&arrow) {
            return;
        }
        let Some(dir) = resolve_cached_cursor_dir(app, &st) else {
            return;
        };

        let mut written = Vec::with_capacity(CURSOR_SLOTS.len());
        for slot in CURSOR_SLOTS {
            let p = dir.join(slot.ani_filename);
            if p.is_file() {
                written.push((slot.win_key, p));
            }
        }
        if written.is_empty() {
            return;
        }

        // Adopt the new CursorBaseSize the user just dragged to in Windows Settings!
        let effective_size = clamp_win_cursor_base_size(
            current_base_size.unwrap_or_else(|| st.size_px.unwrap_or(64)),
        );
        let scheme_name = windows_scheme_name(st.pack_id.as_deref().unwrap_or_default());

        mark_self_write();
        if write_scheme_and_size(scheme_name, &written, effective_size).is_ok() {
            apply_win_cursor_size_live(effective_size);
            let _ = broadcast_cursors_changed();
            mark_self_write();

            if st.size_px != Some(effective_size) {
                st.size_px = Some(effective_size);
                st.size_id = Some(size_id_for_px(effective_size).to_string());
                save_persisted(app, &st);
                let status = build_status(app);
                let _ = app.emit("cursor-theme-changed", &status);
            }
        }
    }

    /// Zero-CPU kernel-blocking watcher on `HKCU\Control Panel\Cursors`.
    /// If Windows Settings (e.g., Accessibility pointer size slider) or a Windows Light/Dark
    /// theme change wipes VibePaw's custom `.ani` cursor paths back to default Aero cursors,
    /// this automatically restores all 17 VibePaw `.ani` pointers while honoring the newly
    /// selected `CursorBaseSize`.
    pub fn spawn_guard(app: AppHandle) {
        let _ = std::thread::Builder::new()
            .name("vibepaw-cursor-guard".to_string())
            .spawn(move || {
                // One-shot gentle check on startup in case Windows Update/theme wiped pointers while closed
                heal_if_wiped_by_windows(&app);

                let subkey = to_wide("Control Panel\\Cursors");
                let mut hkey = HKEY::default();
                let opened = unsafe {
                    RegOpenKeyExW(
                        HKEY_CURRENT_USER,
                        PCWSTR(subkey.as_ptr()),
                        0,
                        KEY_NOTIFY | KEY_READ,
                        &mut hkey,
                    )
                    .is_ok()
                };
                if !opened {
                    return;
                }

                loop {
                    let wait_err = unsafe {
                        RegNotifyChangeKeyValue(
                            hkey,
                            false,
                            REG_NOTIFY_CHANGE_LAST_SET,
                            HANDLE::default(),
                            false,
                        )
                    };
                    if wait_err.is_err() {
                        std::thread::sleep(Duration::from_secs(5));
                        continue;
                    }
                    // Debounce slightly so Windows Settings finishes writing all 17 keys + CursorBaseSize
                    std::thread::sleep(Duration::from_millis(220));
                    if now_unix_millis() < SELF_WRITE_UNTIL_MS.load(Ordering::Relaxed) {
                        continue;
                    }
                    heal_if_wiped_by_windows(&app);
                }
            });
    }
}

/* ==================== TAURI COMMANDS & WINDOW MANAGEMENT ==================== */

pub fn spawn_guard(app: AppHandle) {
    #[cfg(target_os = "windows")]
    win_impl::spawn_guard(app);
    #[cfg(not(target_os = "windows"))]
    let _ = app;
}

pub fn open_cursor_studio_inner(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("cursor-studio") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.center();
        let _ = win.set_focus();
        return Ok(());
    }

    let win = WebviewWindowBuilder::new(
        app,
        "cursor-studio",
        WebviewUrl::App("cursor-studio.html".into()),
    )
    .title("VibePaw · 鼠标指针美化")
    .inner_size(940.0, 720.0)
    .min_inner_size(760.0, 580.0)
    .resizable(true)
    .decorations(true)
    .center()
    .focused(true)
    .build()
    .map_err(|e| format!("无法打开鼠标美化窗口: {e}"))?;

    let _ = win.show();
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
pub async fn open_cursor_studio(app: AppHandle) -> Result<(), String> {
    open_cursor_studio_inner(&app)
}

#[tauri::command]
pub fn get_cursor_theme_status(app: AppHandle) -> CursorThemeStatus {
    build_status(&app)
}

#[tauri::command]
pub async fn apply_cursor_pack(
    app: AppHandle,
    payload: CursorPackPayload,
) -> Result<CursorThemeStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let theme = accept_cursor_theme_id(&payload.pack_id)?;
        theme_cache_dir_name(theme, payload.size_px)?;

        #[cfg(target_os = "macos")]
        let active_dir: Option<String> = {
            mac_impl::apply(&payload)?;
            crate::input_mac::try_reenable_tap();
            None
        };

        #[cfg(target_os = "windows")]
        let active_dir: Option<String> = Some(win_impl::apply(&app, &payload)?);

        #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
        let active_dir: Option<String> = {
            return Err("当前操作系统暂不支持系统级鼠标指针美化".to_string());
        };

        let persisted = PersistedCursorState {
            active: true,
            pack_id: Some(theme.to_string()),
            pack_name: Some(payload.pack_name),
            size_id: Some(payload.size_id),
            size_px: Some(payload.size_px),
            active_dir,
            applied_at: Some(now_unix_secs()),
        };
        save_persisted(&app, &persisted);

        let status = build_status(&app);
        let _ = app.emit("cursor-theme-changed", &status);
        Ok(status)
    })
    .await
    .map_err(|e| format!("应用指针任务异常: {e}"))?
}

pub fn restore_system_cursors_inner(app: &AppHandle) -> Result<CursorThemeStatus, String> {
    #[cfg(target_os = "macos")]
    {
        mac_impl::restore()?;
        crate::input_mac::try_reenable_tap();
    }

    #[cfg(target_os = "windows")]
    {
        win_impl::restore(app)?;
    }

    let persisted = PersistedCursorState {
        active: false,
        pack_id: None,
        pack_name: None,
        size_id: None,
        size_px: None,
        active_dir: None,
        applied_at: None,
    };
    save_persisted(app, &persisted);

    let status = build_status(app);
    let _ = app.emit("cursor-theme-changed", &status);
    Ok(status)
}

#[tauri::command]
pub async fn restore_system_cursors(app: AppHandle) -> Result<CursorThemeStatus, String> {
    tauri::async_runtime::spawn_blocking(move || restore_system_cursors_inner(&app))
        .await
        .map_err(|e| format!("恢复指针任务异常: {e}"))?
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

    fn assert_rejected_without_cursor_writes(invalid_state: CursorStateInput, expected_error: &str) {
        let parent = tempfile::tempdir().unwrap();
        let cache = parent.path().join("cache");
        let payload = CursorPackPayload {
            pack_id: "capybara".to_string(),
            pack_name: "Capybara".to_string(),
            size_id: "md".to_string(),
            size_px: 64,
            bitmap_px: None,
            frame_count: 1,
            frame_duration_ms: 135,
            states: vec![cursor_state("normal", "Arrow"), invalid_state],
        };
        let error = write_windows_ani_directory(&cache, &payload, || {
            panic!("invalid cursor pack reached registry backup")
        })
        .unwrap_err();
        assert_eq!(error, expected_error);
        assert!(!cache.exists(), "rejected pack created the cursor cache");
        assert!(
            parent.path().read_dir().unwrap().next().is_none(),
            "rejected pack left entries outside the cursor cache"
        );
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
        assert_eq!(u32::from_le_bytes([cur[14], cur[15], cur[16], cur[17]]), fake_png.len() as u32);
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
    fn windows_cursor_size_mapping_and_reset_detection() {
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

        assert!(is_windows_default_or_empty_cursor(""));
        assert!(is_windows_default_or_empty_cursor("%SystemRoot%\\cursors\\aero_arrow.cur"));
        assert!(is_windows_default_or_empty_cursor("C:\\Windows\\Cursors\\aero_arrow_xl.cur"));
        assert!(!is_windows_default_or_empty_cursor("C:\\Users\\arong\\AppData\\Roaming\\com.arong.vibepaw\\cursors\\rilakkuma_64px\\normal.ani"));
        assert!(!is_windows_default_or_empty_cursor("D:\\MyCustomPack\\pointer.ani"));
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
    fn naiwa_cursor_theme_is_accepted_and_illegal_ids_are_rejected() {
        for id in ["capybara", "rilakkuma", "hellokitty", "usagi", "naiwa"] {
            assert_eq!(accept_cursor_theme_id(id).unwrap(), id);
            assert_eq!(theme_cache_dir_name(id, 64).unwrap(), format!("{id}_64px"));
        }
        for id in [
            "",
            " ",
            "naiwa ",
            "Naiwa",
            "unknown",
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
