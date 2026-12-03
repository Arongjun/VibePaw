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
    pub frame_count: u32,
    pub frame_duration_ms: u32,
    pub states: Vec<CursorStateInput>,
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
                return st;
            }
        }
    }
    PersistedCursorState {
        active: false,
        pack_id: None,
        pack_name: None,
        size_id: None,
        size_px: None,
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

fn write_windows_ani_directory(dir: &Path, payload: &CursorPackPayload) -> Result<Vec<(String, PathBuf)>, String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("无法创建指针目录: {e}"))?;
    let mut written = Vec::with_capacity(payload.states.len());
    for st in &payload.states {
        let mut frames = Vec::with_capacity(st.frames_png.len());
        for f_b64 in &st.frames_png {
            frames.push(decode_b64_png(f_b64)?);
        }
        if frames.is_empty() {
            return Err(format!("状态 {} 缺少动画帧数据", st.id));
        }
        let ani_bytes = encode_ani_from_png_frames(
            &frames,
            payload.size_px,
            payload.size_px,
            st.hot_x,
            st.hot_y,
            payload.frame_duration_ms,
        )?;
        let fname = format!("{}.ani", st.id);
        let path = dir.join(&fname);
        std::fs::write(&path, ani_bytes).map_err(|e| format!("写入 {fname} 失败: {e}"))?;
        written.push((st.win_key.clone(), path));
    }

    // Write a convenient Windows right-click install.inf alongside the .ani files
    let scheme_name = format!("VibePaw - {} ({}px)", payload.pack_name, payload.size_px);
    let inf = format!(
        "[Version]\r\nsignature=\"$CHICAGO$\"\r\n\r\n\
         [DefaultInstall]\r\nCopyFiles = Scheme.Cur\r\nAddReg    = Scheme.Reg\r\n\r\n\
         [DestinationDirs]\r\nScheme.Cur = 10,\"%CUR_DIR%\"\r\n\r\n\
         [Scheme.Reg]\r\nHKCU,\"Control Panel\\Cursors\\Schemes\",\"%SCHEME_NAME%\",,\"%10%\\%CUR_DIR%\\normal.ani,%10%\\%CUR_DIR%\\help.ani,%10%\\%CUR_DIR%\\working.ani,%10%\\%CUR_DIR%\\busy.ani,%10%\\%CUR_DIR%\\precision.ani,%10%\\%CUR_DIR%\\text.ani,%10%\\%CUR_DIR%\\handwriting.ani,%10%\\%CUR_DIR%\\unavailable.ani,%10%\\%CUR_DIR%\\vertical.ani,%10%\\%CUR_DIR%\\horizontal.ani,%10%\\%CUR_DIR%\\diagonal1.ani,%10%\\%CUR_DIR%\\diagonal2.ani,%10%\\%CUR_DIR%\\move.ani,%10%\\%CUR_DIR%\\alternate.ani,%10%\\%CUR_DIR%\\link.ani,%10%\\%CUR_DIR%\\pin.ani,%10%\\%CUR_DIR%\\person.ani\"\r\n\r\n\
         [Scheme.Cur]\r\nnormal.ani\r\nhelp.ani\r\nworking.ani\r\nbusy.ani\r\nprecision.ani\r\ntext.ani\r\nhandwriting.ani\r\nunavailable.ani\r\nvertical.ani\r\nhorizontal.ani\r\ndiagonal1.ani\r\ndiagonal2.ani\r\nmove.ani\r\nalternate.ani\r\nlink.ani\r\npin.ani\r\nperson.ani\r\n\r\n\
         [Strings]\r\nCUR_DIR     = \"Cursors\\VibePaw_{}\"\r\nSCHEME_NAME = \"{}\"\r\n",
        payload.pack_id, scheme_name
    );
    let _ = std::fs::write(dir.join("install.inf"), inf);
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
    const K_CG_IMAGE_ALPHA_PREMULTIPLIED_LAST: u32 = 1;
    const K_CG_BITMAP_BYTE_ORDER_DEFAULT: u32 = 0;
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
            K_CG_IMAGE_ALPHA_PREMULTIPLIED_LAST | K_CG_BITMAP_BYTE_ORDER_DEFAULT,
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
        let api = CgsCursorApi::load()?;
        let frame_count = (payload.frame_count as usize).clamp(1, 24);
        let frame_duration = (payload.frame_duration_ms as f64 / 1000.0).clamp(0.03, 1.0);
        let cursor_size = CGSize::new(payload.size_px as f64, payload.size_px as f64);

        unsafe {
            let cid = (api.main_conn)();
            api.backup_defaults_once(cid);

            let mut applied_slots = 0usize;
            for st in &payload.states {
                let idents = macos_identifiers_for_state(&st.id);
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
                    return Err(format!("状态 {} 缺少 macOS 精灵图数据", st.id));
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
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_READ, KEY_WRITE, REG_DWORD, REG_SZ, REG_VALUE_TYPE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        SystemParametersInfoW, SPIF_SENDCHANGE, SPIF_UPDATEINIFILE, SPI_SETCURSORS,
    };

    const WIN_CURSOR_KEYS: &[&str] = &[
        "Arrow",
        "Help",
        "AppStarting",
        "Wait",
        "Crosshair",
        "IBeam",
        "NWPen",
        "No",
        "SizeNS",
        "SizeWE",
        "SizeNWSE",
        "SizeNESW",
        "SizeAll",
        "UpArrow",
        "Hand",
        "Pin",
        "Person",
    ];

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

    fn write_reg_string(hkey: HKEY, name: &str, value: &str) -> Result<(), String> {
        let wname = to_wide(name);
        let wval = to_wide(value);
        let bytes: Vec<u8> = wval.iter().flat_map(|u| u.to_le_bytes()).collect();
        unsafe {
            RegSetValueExW(
                hkey,
                PCWSTR(wname.as_ptr()),
                0,
                REG_SZ,
                Some(&bytes),
            )
            .ok()
            .map_err(|e| format!("写入注册表 {name} 失败: {e}"))
        }
    }

    fn broadcast_cursors_changed() -> Result<(), String> {
        unsafe {
            SystemParametersInfoW(
                SPI_SETCURSORS,
                0,
                None,
                SPIF_UPDATEINIFILE | SPIF_SENDCHANGE,
            )
            .map_err(|e| format!("刷新 Windows 系统指针失败: {e}"))
        }
    }

    fn backup_file(app: &AppHandle) -> Result<PathBuf, String> {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let _ = std::fs::create_dir_all(&dir);
        Ok(dir.join("windows-cursor-backup.json"))
    }

    fn backup_registry_once(app: &AppHandle) -> Result<(), String> {
        let bak_path = backup_file(app)?;
        if bak_path.exists() {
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

        let mut map = BTreeMap::new();
        if let Some(def) = read_reg_string(hkey, "") {
            map.insert(String::new(), def);
        }
        for &k in WIN_CURSOR_KEYS {
            map.insert(k.to_string(), read_reg_string(hkey, k).unwrap_or_default());
        }
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        if let Ok(json) = serde_json::to_string_pretty(&map) {
            let _ = std::fs::write(bak_path, json);
        }
        Ok(())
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

    pub fn apply(app: &AppHandle, payload: &CursorPackPayload) -> Result<usize, String> {
        backup_registry_once(app)?;

        let app_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let cursors_root = app_dir.join("cursors");
        let out_dir = cursors_root.join(format!("{}_{}", payload.pack_id, payload.size_id));
        let written = write_windows_ani_directory(&out_dir, payload)?;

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

        let scheme_name = format!("VibePaw {}", payload.pack_name);
        let _ = write_reg_string(hkey, "", &scheme_name);
        let w_src = to_wide("Scheme Source");
        let one = 1u32.to_le_bytes();
        unsafe {
            let _ = RegSetValueExW(hkey, PCWSTR(w_src.as_ptr()), 0, REG_DWORD, Some(&one));
        }

        let mut count = 0usize;
        for (win_key, path) in &written {
            write_reg_string(hkey, win_key, &path.to_string_lossy())?;
            count += 1;
        }
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        broadcast_cursors_changed()?;
        prune_cursor_cache(&cursors_root, Some(&out_dir));
        Ok(count)
    }

    pub fn restore(app: &AppHandle) -> Result<(), String> {
        let bak_path = backup_file(app)?;
        let saved: BTreeMap<String, String> = std::fs::read_to_string(&bak_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();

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
        for &k in WIN_CURSOR_KEYS {
            let val = saved.get(k).map(|s| s.as_str()).unwrap_or("");
            let _ = write_reg_string(hkey, k, val);
        }
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        let _ = std::fs::remove_file(bak_path);
        broadcast_cursors_changed()?;
        if let Ok(app_dir) = app.path().app_data_dir() {
            prune_cursor_cache(&app_dir.join("cursors"), None);
        }
        Ok(())
    }
}

/* ==================== TAURI COMMANDS & WINDOW MANAGEMENT ==================== */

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
        if payload.states.is_empty() {
            return Err("指针状态列表不能为空".to_string());
        }

        #[cfg(target_os = "macos")]
        {
            mac_impl::apply(&payload)?;
            crate::input_mac::try_reenable_tap();
        }

        #[cfg(target_os = "windows")]
        {
            win_impl::apply(&app, &payload)?;
        }

        #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
        {
            return Err("当前操作系统暂不支持系统级鼠标指针美化".to_string());
        }

        let persisted = PersistedCursorState {
            active: true,
            pack_id: Some(payload.pack_id),
            pack_name: Some(payload.pack_name),
            size_id: Some(payload.size_id),
            size_px: Some(payload.size_px),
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

#[tauri::command]
pub async fn export_cursor_ani_pack(
    app: AppHandle,
    payload: CursorPackPayload,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let base_dir = app
            .path()
            .desktop_dir()
            .or_else(|_| app.path().download_dir())
            .or_else(|_| app.path().app_data_dir())
            .map_err(|e| e.to_string())?;
        let folder = base_dir.join(format!(
            "VibePaw-Cursor-{}-{}px",
            payload.pack_id, payload.size_px
        ));
        write_windows_ani_directory(&folder, &payload)?;
        let out_str = folder.to_string_lossy().to_string();
        let _ = crate::reveal_path(out_str.clone());
        Ok(out_str)
    })
    .await
    .map_err(|e| format!("导出 .ani 指针包异常: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
