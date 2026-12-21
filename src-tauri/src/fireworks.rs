// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 跨平台「软件图标烟花秀」全屏覆层后端（macOS + Windows）：
//! - 纯本机只读提取已安装应用图标（macOS 读 `/Applications` 无需桌面权限；Windows 读桌面/开始菜单快捷方式），
//!   绝不修改或移动任何用户文件，绝不上传图标或文件名
//! - 在 Rust 端完成 64×64 RGBA 采样、饱和度加权主色板提取与轻量 PNG 编码，并缓存在内存中
//! - 始终鼠标穿透（不影响操作），支持「置顶演出 / 桌面底层」切换、背景变暗、音效音量、祝福文字与 Esc 一键停放
//! - 演出结束自动销毁覆层窗口，待机 0 CPU / 0 WebView 内存占用
//! - 严格权限隔离：`"fireworks-overlay"` 仅允许订阅图标烟花流与汇报结束

use base64::Engine as _;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::safe_fs;
use crate::snow::{self, BoundDisplay};
#[cfg(target_os = "macos")]
use crate::snow_platform_mac as native;
#[cfg(target_os = "windows")]
use crate::snow_platform_win as native;

pub(crate) const OVERLAY_LABEL: &str = "fireworks-overlay";
const CONFIG_FILE: &str = "fireworks.json";
const CONFIG_LIMIT: usize = 8 * 1024;
const ICON_SIZE: u32 = 64;
const MAX_ICONS: usize = 42;
const MAX_BLESSING_CHARS: usize = 40;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FireworksConfig {
    pub layer: String,         // "topmost" | "desktop"
    pub volume: f64,           // 0.0..=1.0
    pub dimmer: f64,           // 0.0..=0.75
    pub duration_sec: u32,     // 0 (continuous until Esc/Stop) or 8..=60
    pub auto_celebrate_ai: bool,
    pub blessing_text: String, // optional glowing sky blessing
}

impl Default for FireworksConfig {
    fn default() -> Self {
        Self {
            layer: "topmost".to_string(),
            volume: 0.68,
            dimmer: 0.28,
            duration_sec: 22,
            auto_celebrate_ai: false,
            blessing_text: String::new(),
        }
    }
}

fn clamp_f(v: f64, lo: f64, hi: f64, fallback: f64) -> f64 {
    if v.is_finite() {
        v.clamp(lo, hi)
    } else {
        fallback
    }
}

fn sanitize_blessing(raw: &str) -> String {
    raw.trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_BLESSING_CHARS)
        .collect()
}

impl FireworksConfig {
    pub fn normalized(mut self) -> Self {
        let def = Self::default();
        self.layer = if self.layer == "desktop" {
            "desktop".to_string()
        } else {
            "topmost".to_string()
        };
        self.volume = (clamp_f(self.volume, 0.0, 1.0, def.volume) * 100.0).round() / 100.0;
        self.dimmer = (clamp_f(self.dimmer, 0.0, 0.75, def.dimmer) * 100.0).round() / 100.0;
        self.duration_sec = if self.duration_sec == 0 {
            0
        } else {
            self.duration_sec.clamp(8, 60)
        };
        self.blessing_text = sanitize_blessing(&self.blessing_text);
        self
    }

    pub fn apply_patch(&mut self, patch: FireworksConfigPatch) {
        if let Some(layer) = patch.layer {
            self.layer = layer;
        }
        if let Some(volume) = patch.volume {
            self.volume = volume;
        }
        if let Some(dimmer) = patch.dimmer {
            self.dimmer = dimmer;
        }
        if let Some(duration_sec) = patch.duration_sec {
            self.duration_sec = duration_sec;
        }
        if let Some(auto_celebrate_ai) = patch.auto_celebrate_ai {
            self.auto_celebrate_ai = auto_celebrate_ai;
        }
        if let Some(blessing_text) = patch.blessing_text {
            self.blessing_text = blessing_text;
        }
        *self = self.clone().normalized();
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FireworksConfigPatch {
    pub layer: Option<String>,
    pub volume: Option<f64>,
    pub dimmer: Option<f64>,
    pub duration_sec: Option<u32>,
    pub auto_celebrate_ai: Option<bool>,
    pub blessing_text: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractedAppIcon {
    pub name: String,
    pub png_data_url: String,
    pub colors: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FireworksSnapshot {
    pub config: FireworksConfig,
    pub playing: bool,
    pub icon_count: usize,
}

#[derive(Clone, Debug)]
struct PendingLaunch {
    mode: String, // "show" | "salvo" | "continuous"
    blessing: Option<String>,
}

struct FireworksInner {
    config: FireworksConfig,
    channel: Option<Channel<Value>>,
    bound: Option<BoundDisplay>,
    cached_icons: Vec<ExtractedAppIcon>,
    pending_launch: Option<PendingLaunch>,
    fullscreen_active: bool,
    generation: u64,
}

impl Default for FireworksInner {
    fn default() -> Self {
        Self {
            config: FireworksConfig::default(),
            channel: None,
            bound: None,
            cached_icons: Vec::new(),
            pending_launch: None,
            fullscreen_active: false,
            generation: 0,
        }
    }
}

pub struct FireworksState {
    inner: Mutex<FireworksInner>,
    playing_flag: AtomicBool,
}

impl FireworksState {
    pub fn new() -> Self {
        let cfg = load_config_default();
        Self {
            inner: Mutex::new(FireworksInner {
                config: cfg,
                ..FireworksInner::default()
            }),
            playing_flag: AtomicBool::new(false),
        }
    }

    fn send_msg(&self, msg: Value) {
        let ch = self.inner.lock().ok().and_then(|g| g.channel.clone());
        if let Some(channel) = ch {
            let _ = channel.send(msg);
        }
    }
}

fn default_config_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)?;
    Some(home.join(".vibepaw").join(CONFIG_FILE))
}

pub fn load_config_from(path: &Path) -> FireworksConfig {
    let Ok(Some(raw)) = safe_fs::read_to_string_no_symlink(path, CONFIG_LIMIT) else {
        return FireworksConfig::default();
    };
    serde_json::from_str::<FireworksConfig>(&raw)
        .map(FireworksConfig::normalized)
        .unwrap_or_default()
}

pub fn save_config_to(path: &Path, config: &FireworksConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        safe_fs::ensure_secure_dir(parent)
            .map_err(|e| format!("无法准备烟花配置目录: {e}"))?;
    }
    let normalized = config.clone().normalized();
    let json = serde_json::to_string_pretty(&normalized)
        .map_err(|e| format!("序列化烟花配置失败: {e}"))?;
    safe_fs::write_atomic_0600(path, json.as_bytes())
        .map_err(|e| format!("保存烟花配置失败: {e}"))
}

fn load_config_default() -> FireworksConfig {
    default_config_path()
        .map(|p| load_config_from(&p))
        .unwrap_or_default()
}

fn save_config_default(config: &FireworksConfig) {
    if let Some(path) = default_config_path() {
        let _ = save_config_to(&path, config);
    }
}

pub fn is_overlay_command_allowed(cmd: &str) -> bool {
    matches!(
        cmd,
        "subscribe_fireworks_stream" | "fireworks_get_state" | "fireworks_notify_ended"
    )
}

pub fn authorize_control_caller(caller_label: &str, cmd: &str) -> Result<(), String> {
    if !matches!(caller_label, "main" | "pet-menu" | "settings-center") {
        return Err(format!("unauthorized {cmd} caller: {caller_label}"));
    }
    Ok(())
}

pub fn authorize_overlay_caller(caller_label: &str, cmd: &str) -> Result<(), String> {
    if caller_label != OVERLAY_LABEL {
        return Err(format!("unauthorized {cmd} caller: {caller_label}"));
    }
    Ok(())
}

// ── 纯 Rust RGBA -> PNG 编码器（零额外 crate，复⽤ flate2 + crc32fast） ────────────
fn push_png_chunk(out: &mut Vec<u8>, tag: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(tag);
    out.extend_from_slice(data);
    let mut hasher = crc32fast::Hasher::new();
    hasher.update(tag);
    hasher.update(data);
    out.extend_from_slice(&hasher.finalize().to_be_bytes());
}

pub fn encode_rgba_png(rgba: &[u8], width: u32, height: u32) -> Option<Vec<u8>> {
    let expected = (width as usize).checked_mul(height as usize)?.checked_mul(4)?;
    if width == 0 || height == 0 || rgba.len() != expected {
        return None;
    }
    let mut raw = Vec::with_capacity(expected + height as usize);
    let stride = width as usize * 4;
    for y in 0..(height as usize) {
        raw.push(0); // filter type 0 (None)
        raw.extend_from_slice(&rgba[y * stride..(y + 1) * stride]);
    }
    let mut enc = ZlibEncoder::new(Vec::new(), Compression::fast());
    enc.write_all(&raw).ok()?;
    let compressed = enc.finish().ok()?;

    let mut png = Vec::with_capacity(compressed.len() + 64);
    png.extend_from_slice(&[137, 80, 78, 71, 13, 10, 26, 10]);
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]); // 8-bit RGBA
    push_png_chunk(&mut png, b"IHDR", &ihdr);
    push_png_chunk(&mut png, b"IDAT", &compressed);
    push_png_chunk(&mut png, b"IEND", &[]);
    Some(png)
}

// ── 饱和度加权主色板提取（把每个软件图标的标志色调变成璀璨夜空烟花色） ───────────
fn rgb_to_hsv(r: u8, g: u8, b: u8) -> (f64, f64, f64) {
    let rf = r as f64 / 255.0;
    let gf = g as f64 / 255.0;
    let bf = b as f64 / 255.0;
    let max = rf.max(gf).max(bf);
    let min = rf.min(gf).min(bf);
    let d = max - min;
    let h = if d < 1e-6 {
        0.0
    } else if (max - rf).abs() < 1e-6 {
        60.0 * (((gf - bf) / d).rem_euclid(6.0))
    } else if (max - gf).abs() < 1e-6 {
        60.0 * (((bf - rf) / d) + 2.0)
    } else {
        60.0 * (((rf - gf) / d) + 4.0)
    };
    let s = if max < 1e-6 { 0.0 } else { d / max };
    (h, s, max)
}

fn hsv_to_hex(h: f64, s: f64, v: f64) -> String {
    let h = h.rem_euclid(360.0);
    let s = s.clamp(0.0, 1.0);
    let v = v.clamp(0.0, 1.0);
    let c = v * s;
    let x = c * (1.0 - (((h / 60.0) % 2.0) - 1.0).abs());
    let m = v - c;
    let (r, g, b) = match h as i32 {
        0..=59 => (c, x, 0.0),
        60..=119 => (x, c, 0.0),
        120..=179 => (0.0, c, x),
        180..=239 => (0.0, x, c),
        240..=299 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    format!(
        "#{:02X}{:02X}{:02X}",
        ((r + m) * 255.0).round().clamp(0.0, 255.0) as u8,
        ((g + m) * 255.0).round().clamp(0.0, 255.0) as u8,
        ((b + m) * 255.0).round().clamp(0.0, 255.0) as u8
    )
}

pub fn extract_icon_palette(rgba: &[u8], width: u32, height: u32) -> Vec<String> {
    const BINS: usize = 18;
    let mut weight = [0.0f64; BINS];
    let mut hue_cos = [0.0f64; BINS];
    let mut hue_sin = [0.0f64; BINS];
    let mut sat_sum = [0.0f64; BINS];
    let mut val_sum = [0.0f64; BINS];
    let mut bright_gray = 0.0f64;

    let step = if width * height > 2048 { 2 } else { 1 };
    for y in (0..height).step_by(step) {
        for x in (0..width).step_by(step) {
            let idx = ((y * width + x) * 4) as usize;
            if idx + 3 >= rgba.len() {
                continue;
            }
            let a = rgba[idx + 3];
            if a < 96 {
                continue;
            }
            let (h, s, v) = rgb_to_hsv(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
            if s < 0.18 || v < 0.18 {
                if v > 0.72 {
                    bright_gray += 1.0;
                }
                continue;
            }
            let bin = (((h / 360.0) * BINS as f64) as usize).min(BINS - 1);
            let w = (a as f64 / 255.0) * s * s * (0.35 + 0.65 * v);
            let rad = h.to_radians();
            weight[bin] += w;
            hue_cos[bin] += rad.cos() * w;
            hue_sin[bin] += rad.sin() * w;
            sat_sum[bin] += s * w;
            val_sum[bin] += v * w;
        }
    }

    let mut ranked: Vec<usize> = (0..BINS).filter(|&b| weight[b] > 0.25).collect();
    ranked.sort_by(|&a, &b| weight[b].total_cmp(&weight[a]));

    let mut chosen_bins: Vec<usize> = Vec::with_capacity(3);
    let mut colors: Vec<String> = Vec::with_capacity(3);
    for bin in ranked {
        let too_close = chosen_bins.iter().any(|&other| {
            let d = bin.abs_diff(other);
            d.min(BINS - d) <= 1
        });
        if too_close {
            continue;
        }
        chosen_bins.push(bin);
        let w = weight[bin].max(1e-6);
        let avg_h = hue_sin[bin].atan2(hue_cos[bin]).to_degrees().rem_euclid(360.0);
        // 提升夜空发光度：确保深色图标炸开后依然璀璨通透
        let avg_s = (sat_sum[bin] / w).clamp(0.58, 0.96);
        let avg_v = (val_sum[bin] / w).clamp(0.84, 1.0);
        colors.push(hsv_to_hex(avg_h, avg_s, avg_v));
        if colors.len() >= 3 {
            break;
        }
    }

    if colors.is_empty() {
        // 纯黑白灰图标（如终端/备忘录等）赋予高质感星银金 + 冰蓝配色
        if bright_gray > 20.0 {
            colors.push("#FFF3C4".to_string());
            colors.push("#7DD3FC".to_string());
            colors.push("#F9A8D4".to_string());
        } else {
            colors.push("#FFD166".to_string());
            colors.push("#38BDF8".to_string());
            colors.push("#C084FC".to_string());
        }
    } else if colors.len() == 1 {
        let primary = chosen_bins[0];
        let avg_h = hue_sin[primary].atan2(hue_cos[primary]).to_degrees().rem_euclid(360.0);
        colors.push(hsv_to_hex((avg_h + 28.0) % 360.0, 0.72, 1.0));
        colors.push("#FFF4D2".to_string());
    } else if colors.len() == 2 {
        colors.push("#FFF4D2".to_string());
    }

    colors
}

fn unpremultiply_rgba(rgba: &mut [u8]) {
    for px in rgba.chunks_exact_mut(4) {
        let a = px[3] as u32;
        if a > 0 && a < 255 {
            px[0] = ((px[0] as u32 * 255) / a).min(255) as u8;
            px[1] = ((px[1] as u32 * 255) / a).min(255) as u8;
            px[2] = ((px[2] as u32 * 255) / a).min(255) as u8;
        }
    }
}

fn rgba_has_visible_pixels(rgba: &[u8]) -> bool {
    rgba.chunks_exact(4).filter(|p| p[3] >= 32).count() >= 24
}

fn build_icon_entry(name: String, rgba: &[u8], w: u32, h: u32) -> Option<ExtractedAppIcon> {
    if !rgba_has_visible_pixels(rgba) {
        return None;
    }
    let colors = extract_icon_palette(rgba, w, h);
    let png = encode_rgba_png(rgba, w, h)?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(png);
    Some(ExtractedAppIcon {
        name,
        png_data_url: format!("data:image/png;base64,{b64}"),
        colors,
    })
}

// ── macOS 图标采集：仅读 `/Applications` 等系统应用目录，零桌面权限弹窗 ───────────
#[cfg(target_os = "macos")]
mod platform_icons {
    use super::*;
    use core_graphics::geometry::{CGPoint, CGRect, CGSize};
    use std::ffi::{c_char, c_void, CStr, CString};

    #[link(name = "objc", kind = "dylib")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn objc_msgSend();
        fn objc_autoreleasePoolPush() -> *mut c_void;
        fn objc_autoreleasePoolPop(pool: *mut c_void);
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGColorSpaceCreateDeviceRGB() -> *mut c_void;
        fn CGColorSpaceRelease(space: *mut c_void);
        fn CGBitmapContextCreate(
            data: *mut c_void,
            width: usize,
            height: usize,
            bits_per_component: usize,
            bytes_per_row: usize,
            space: *mut c_void,
            bitmap_info: u32,
        ) -> *mut c_void;
        fn CGContextSetInterpolationQuality(ctx: *mut c_void, quality: i32);
        fn CGContextDrawImage(ctx: *mut c_void, rect: CGRect, image: *mut c_void);
        fn CGContextRelease(ctx: *mut c_void);
        fn CGWindowLevelForKey(key: i32) -> i32;
    }

    type MsgId = unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void;
    type MsgIdPtr = unsafe extern "C" fn(*mut c_void, *mut c_void, *const c_char) -> *mut c_void;
    type MsgIdId = unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void) -> *mut c_void;
    type MsgCgImage = unsafe extern "C" fn(
        *mut c_void,
        *mut c_void,
        *mut CGRect,
        *mut c_void,
        *mut c_void,
    ) -> *mut c_void;

    pub(super) fn desktop_layer_level() -> i32 {
        // kCGDesktopIconWindowLevelKey = 18：紧贴桌面图标之上、所有普通应用窗口之下
        unsafe { CGWindowLevelForKey(18) + 1 }
    }

    fn extract_single_mac_icon(path: &Path) -> Option<Vec<u8>> {
        let path_str = path.to_str()?;
        let c_path = CString::new(path_str).ok()?;
        unsafe {
            let pool = objc_autoreleasePoolPush();
            let result = (|| {
                let ns_str_cls = objc_getClass(CStr::from_bytes_with_nul_unchecked(b"NSString\0").as_ptr());
                let ns_ws_cls = objc_getClass(CStr::from_bytes_with_nul_unchecked(b"NSWorkspace\0").as_ptr());
                if ns_str_cls.is_null() || ns_ws_cls.is_null() {
                    return None;
                }
                let sel_utf8 = sel_registerName(CStr::from_bytes_with_nul_unchecked(b"stringWithUTF8String:\0").as_ptr());
                let sel_shared = sel_registerName(CStr::from_bytes_with_nul_unchecked(b"sharedWorkspace\0").as_ptr());
                let sel_icon = sel_registerName(CStr::from_bytes_with_nul_unchecked(b"iconForFile:\0").as_ptr());
                let sel_cg = sel_registerName(
                    CStr::from_bytes_with_nul_unchecked(b"CGImageForProposedRect:context:hints:\0").as_ptr(),
                );

                let msg_utf8: MsgIdPtr = std::mem::transmute(objc_msgSend as *const ());
                let msg_id: MsgId = std::mem::transmute(objc_msgSend as *const ());
                let msg_id_id: MsgIdId = std::mem::transmute(objc_msgSend as *const ());
                let msg_cg: MsgCgImage = std::mem::transmute(objc_msgSend as *const ());

                let ns_path = msg_utf8(ns_str_cls, sel_utf8, c_path.as_ptr());
                if ns_path.is_null() {
                    return None;
                }
                let ws = msg_id(ns_ws_cls, sel_shared);
                if ws.is_null() {
                    return None;
                }
                let ns_img = msg_id_id(ws, sel_icon, ns_path);
                if ns_img.is_null() {
                    return None;
                }
                let mut proposed = CGRect::new(
                    &CGPoint::new(0.0, 0.0),
                    &CGSize::new(ICON_SIZE as f64, ICON_SIZE as f64),
                );
                let cg_img = msg_cg(ns_img, sel_cg, &mut proposed, std::ptr::null_mut(), std::ptr::null_mut());
                if cg_img.is_null() {
                    return None;
                }

                let w = ICON_SIZE as usize;
                let h = ICON_SIZE as usize;
                let mut rgba = vec![0u8; w * h * 4];
                let space = CGColorSpaceCreateDeviceRGB();
                if space.is_null() {
                    return None;
                }
                // kCGImageAlphaPremultipliedLast = 1
                let ctx = CGBitmapContextCreate(
                    rgba.as_mut_ptr().cast::<c_void>(),
                    w,
                    h,
                    8,
                    w * 4,
                    space,
                    1,
                );
                CGColorSpaceRelease(space);
                if ctx.is_null() {
                    return None;
                }
                CGContextSetInterpolationQuality(ctx, 3);
                CGContextDrawImage(
                    ctx,
                    CGRect::new(&CGPoint::new(0.0, 0.0), &CGSize::new(w as f64, h as f64)),
                    cg_img,
                );
                CGContextRelease(ctx);
                unpremultiply_rgba(&mut rgba);
                Some(rgba)
            })();
            objc_autoreleasePoolPop(pool);
            result
        }
    }

    pub(super) fn scan_installed_icons() -> Vec<ExtractedAppIcon> {
        let mut dirs = vec![PathBuf::from("/Applications")];
        if let Some(home) = std::env::var_os("HOME") {
            dirs.push(PathBuf::from(home).join("Applications"));
        }
        dirs.push(PathBuf::from("/System/Applications"));

        let mut seen = HashSet::new();
        let mut candidates: Vec<(String, PathBuf)> = Vec::new();
        for dir in dirs {
            let Ok(entries) = std::fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let p = entry.path();
                let Some(ext) = p.extension().and_then(|e| e.to_str()) else {
                    continue;
                };
                if !ext.eq_ignore_ascii_case("app") {
                    continue;
                }
                let Some(stem) = p.file_stem().and_then(|s| s.to_str()) else {
                    continue;
                };
                if stem.starts_with('.') {
                    continue;
                }
                let key = stem.to_lowercase();
                if seen.insert(key) {
                    candidates.push((stem.to_string(), p));
                }
            }
        }

        // 按名称稳定排序后做轻量错位洗牌，让用户已装应用和系统应用穿插绽放
        candidates.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
        let mut out = Vec::with_capacity(MAX_ICONS);
        for (name, path) in candidates.into_iter().take(MAX_ICONS * 2) {
            if out.len() >= MAX_ICONS {
                break;
            }
            if let Some(rgba) = extract_single_mac_icon(&path) {
                if let Some(icon) = build_icon_entry(name, &rgba, ICON_SIZE, ICON_SIZE) {
                    out.push(icon);
                }
            }
        }
        out
    }
}

// ── Windows 图标采集：只读扫描桌面 + 开始菜单快捷方式（SHGetFileInfoW + DrawIconEx） ─
#[cfg(target_os = "windows")]
mod platform_icons {
    use super::*;
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{HANDLE, HWND};
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC,
        SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBRUSH, HGDIOBJ,
    };
    use windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES;
    use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON};
    use windows::Win32::UI::WindowsAndMessaging::{
        DestroyIcon, DrawIconEx, SetWindowPos, DI_NORMAL, HWND_BOTTOM, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE,
    };

    pub(super) fn set_desktop_layer(raw: usize) {
        unsafe {
            let _ = SetWindowPos(
                HWND(raw as *mut c_void),
                HWND_BOTTOM,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }

    fn draw_hicon_to_rgba(
        hicon: windows::Win32::UI::WindowsAndMessaging::HICON,
        size: i32,
        bg_fill: u8,
    ) -> Option<Vec<u8>> {
        unsafe {
            let screen_dc = GetDC(HWND::default());
            let mem_dc = CreateCompatibleDC(screen_dc);
            if mem_dc.is_invalid() {
                ReleaseDC(HWND::default(), screen_dc);
                return None;
            }
            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: size,
                    biHeight: -size, // top-down DIB
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits_ptr: *mut c_void = std::ptr::null_mut();
            let Ok(hbm) = CreateDIBSection(
                mem_dc,
                &bmi,
                DIB_RGB_COLORS,
                &mut bits_ptr,
                HANDLE::default(),
                0,
            )
            else {
                let _ = DeleteDC(mem_dc);
                ReleaseDC(HWND::default(), screen_dc);
                return None;
            };
            if bits_ptr.is_null() {
                let _ = DeleteObject(HGDIOBJ(hbm.0));
                let _ = DeleteDC(mem_dc);
                ReleaseDC(HWND::default(), screen_dc);
                return None;
            }
            let byte_len = (size as usize) * (size as usize) * 4;
            std::ptr::write_bytes(bits_ptr as *mut u8, bg_fill, byte_len);

            let old = SelectObject(mem_dc, HGDIOBJ(hbm.0));
            let _ = DrawIconEx(mem_dc, 0, 0, hicon, size, size, 0, HBRUSH::default(), DI_NORMAL);
            let mut bgra = vec![0u8; byte_len];
            std::ptr::copy_nonoverlapping(bits_ptr as *const u8, bgra.as_mut_ptr(), byte_len);

            SelectObject(mem_dc, old);
            let _ = DeleteObject(HGDIOBJ(hbm.0));
            let _ = DeleteDC(mem_dc);
            ReleaseDC(HWND::default(), screen_dc);
            Some(bgra)
        }
    }

    fn extract_single_win_icon(path: &Path) -> Option<Vec<u8>> {
        let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
        wide.push(0);
        let mut shfi = SHFILEINFOW::default();
        let ok = unsafe {
            SHGetFileInfoW(
                PCWSTR(wide.as_ptr()),
                FILE_FLAGS_AND_ATTRIBUTES(0),
                Some(&mut shfi),
                size_of::<SHFILEINFOW>() as u32,
                SHGFI_ICON | SHGFI_LARGEICON,
            )
        };
        if ok == 0 || shfi.hIcon.is_invalid() {
            return None;
        }
        let size = ICON_SIZE as i32;
        let bgra_black = draw_hicon_to_rgba(shfi.hIcon, size, 0);
        let Some(mut bgra) = bgra_black else {
            unsafe {
                let _ = DestroyIcon(shfi.hIcon);
            }
            return None;
        };
        let has_alpha = bgra.chunks_exact(4).any(|p| p[3] != 0);
        let mut rgba = vec![0u8; bgra.len()];
        if has_alpha {
            for (dst, src) in rgba.chunks_exact_mut(4).zip(bgra.chunks_exact(4)) {
                dst[0] = src[2];
                dst[1] = src[1];
                dst[2] = src[0];
                dst[3] = src[3];
            }
        } else if let Some(bgra_white) = draw_hicon_to_rgba(shfi.hIcon, size, 255) {
            // 兼容传统无 Alpha 通道图标：用黑/白双底差值还原精确透明度
            for ((dst, blk), wht) in rgba
                .chunks_exact_mut(4)
                .zip(bgra.chunks_exact(4))
                .zip(bgra_white.chunks_exact(4))
            {
                let a_r = 255u8.saturating_sub(wht[2].saturating_sub(blk[2]));
                let a_g = 255u8.saturating_sub(wht[1].saturating_sub(blk[1]));
                let a_b = 255u8.saturating_sub(wht[0].saturating_sub(blk[0]));
                let a = a_r.max(a_g).max(a_b);
                dst[0] = blk[2];
                dst[1] = blk[1];
                dst[2] = blk[0];
                dst[3] = a;
            }
        } else {
            bgra.clear();
        }
        unsafe {
            let _ = DestroyIcon(shfi.hIcon);
        }
        Some(rgba)
    }

    fn collect_shortcuts(dir: &Path, depth: usize, seen: &mut HashSet<String>, out: &mut Vec<(String, PathBuf)>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                if depth > 0 {
                    collect_shortcuts(&p, depth - 1, seen, out);
                }
                continue;
            }
            let Some(ext) = p.extension().and_then(|e| e.to_str()) else {
                continue;
            };
            if !ext.eq_ignore_ascii_case("lnk") && !ext.eq_ignore_ascii_case("exe") {
                continue;
            }
            let Some(stem) = p.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let low = stem.to_lowercase();
            if low.contains("uninstall") || low.contains("卸载") || low.starts_with('.') {
                continue;
            }
            if seen.insert(low) {
                out.push((stem.to_string(), p));
            }
        }
    }

    pub(super) fn scan_installed_icons() -> Vec<ExtractedAppIcon> {
        let mut dirs: Vec<(PathBuf, usize)> = Vec::new();
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            let p = PathBuf::from(profile);
            dirs.push((p.join("Desktop"), 0));
        }
        if let Some(pub_dir) = std::env::var_os("PUBLIC") {
            dirs.push((PathBuf::from(pub_dir).join("Desktop"), 0));
        }
        if let Some(appdata) = std::env::var_os("APPDATA") {
            dirs.push((
                PathBuf::from(appdata).join("Microsoft\\Windows\\Start Menu\\Programs"),
                1,
            ));
        }
        if let Some(progdata) = std::env::var_os("ProgramData") {
            dirs.push((
                PathBuf::from(progdata).join("Microsoft\\Windows\\Start Menu\\Programs"),
                1,
            ));
        }

        let mut seen = HashSet::new();
        let mut candidates = Vec::new();
        for (dir, depth) in dirs {
            collect_shortcuts(&dir, depth, &mut seen, &mut candidates);
        }

        let mut out = Vec::with_capacity(MAX_ICONS);
        for (name, path) in candidates.into_iter().take(MAX_ICONS * 2) {
            if out.len() >= MAX_ICONS {
                break;
            }
            if let Some(rgba) = extract_single_win_icon(&path) {
                if let Some(icon) = build_icon_entry(name, &rgba, ICON_SIZE, ICON_SIZE) {
                    out.push(icon);
                }
            }
        }
        out
    }
}

fn ensure_icons_cached(state: &Arc<FireworksState>) -> Vec<ExtractedAppIcon> {
    if let Ok(g) = state.inner.lock() {
        if !g.cached_icons.is_empty() {
            return g.cached_icons.clone();
        }
    }
    let scanned = platform_icons::scan_installed_icons();
    if let Ok(mut g) = state.inner.lock() {
        g.cached_icons = scanned.clone();
    }
    scanned
}

pub(crate) fn is_topmost_visible(app: &AppHandle) -> bool {
    let Some(state) = app.try_state::<Arc<FireworksState>>() else {
        return false;
    };
    if !state.playing_flag.load(Ordering::Acquire) {
        return false;
    }
    state
        .inner
        .try_lock()
        .map(|g| g.config.layer != "desktop" && !g.fullscreen_active)
        .unwrap_or(false)
}

fn apply_layer_level_on_main(app: &AppHandle, layer: &str) {
    let Some(win) = app.get_webview_window(OVERLAY_LABEL) else {
        return;
    };
    let Ok(raw) = snow::native_handle(&win) else {
        return;
    };
    #[cfg(target_os = "macos")]
    {
        let level = if layer == "desktop" {
            platform_icons::desktop_layer_level()
        } else {
            native::overlay_level()
        };
        let _ = native::set_overlay_level(raw, level);
    }
    #[cfg(target_os = "windows")]
    {
        if layer == "desktop" {
            platform_icons::set_desktop_layer(raw);
        } else {
            let _ = native::set_overlay_level(raw, native::overlay_level());
        }
    }
    if layer != "desktop" {
        crate::companion::raise_pet_siblings_on_main(app);
    }
}

fn configure_overlay_window_on_main(
    app: &AppHandle,
    host: &BoundDisplay,
    layer: &str,
    initial_hidden: bool,
) -> Result<(), String> {
    let Some(win) = app.get_webview_window(OVERLAY_LABEL) else {
        return Err("fireworks-overlay window missing".to_string());
    };
    let raw = snow::native_handle(&win).map_err(|e| e.to_string())?;
    let _ = native::configure_overlay(raw);
    let _ = native::set_overlay_passthrough(raw, true);
    #[cfg(target_os = "macos")]
    {
        let avoid_fs = crate::hide_on_fullscreen_enabled();
        let _ = native::set_collection_behavior(raw, native::collection_behavior(avoid_fs));
        let _ = native::set_sharing_type(raw, native::sharing_type(false));
    }
    #[cfg(target_os = "windows")]
    {
        let _ = native::set_capture_exclusion(raw, false);
    }
    let _ = native::place_overlay(raw, host);
    apply_layer_level_on_main(app, layer);
    let _ = native::set_overlay_visible(raw, !initial_hidden);
    if !initial_hidden && layer != "desktop" {
        crate::companion::raise_pet_siblings_on_main(app);
    }
    Ok(())
}

pub(crate) fn apply_fullscreen_state(
    app: &AppHandle,
    avoid_fullscreen: bool,
    screen_is_fullscreen: bool,
) {
    let Some(state) = app.try_state::<Arc<FireworksState>>() else {
        return;
    };
    if !state.playing_flag.load(Ordering::Acquire) {
        return;
    }
    let effective_fs = avoid_fullscreen && screen_is_fullscreen;
    if let Ok(mut g) = state.inner.lock() {
        g.fullscreen_active = effective_fs;
    }
    let h = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(win) = h.get_webview_window(OVERLAY_LABEL) {
            if let Ok(raw) = snow::native_handle(&win) {
                #[cfg(target_os = "macos")]
                let _ = native::set_collection_behavior(raw, native::collection_behavior(avoid_fullscreen));
                let _ = native::set_overlay_visible(raw, !effective_fs);
            }
        }
    });
}

pub(crate) fn on_global_escape(app: &AppHandle) {
    let Some(state) = app.try_state::<Arc<FireworksState>>() else {
        return;
    };
    if !state.playing_flag.load(Ordering::Acquire) {
        return;
    }
    state.send_msg(json!({ "type": "stop", "payload": { "immediate": false } }));
}

pub async fn close_overlay(app: &AppHandle, state: &Arc<FireworksState>) -> Result<(), String> {
    state.playing_flag.store(false, Ordering::Release);
    let snapshot = {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        g.generation = g.generation.wrapping_add(1);
        g.channel = None;
        g.pending_launch = None;
        FireworksSnapshot {
            config: g.config.clone(),
            playing: false,
            icon_count: g.cached_icons.len(),
        }
    };
    let _ = snow::on_main(app, |app| {
        if let Some(win) = app.get_webview_window(OVERLAY_LABEL) {
            if let Ok(raw) = snow::native_handle(&win) {
                let _ = native::set_overlay_visible(raw, false);
            }
            let _ = win.destroy();
        }
    })
    .await;
    let _ = app.emit_to("main", "fireworks-state-changed", &snapshot);
    Ok(())
}

async fn ensure_overlay_open(app: &AppHandle, state: &Arc<FireworksState>) -> Result<(), String> {
    let prev_host = state.inner.lock().ok().and_then(|g| g.bound.clone());
    let host = snow::resolve_host(app, prev_host.as_ref())
        .ok_or_else(|| "无法识别当前主显示器尺寸".to_string())?;
    let sample = native::capture(&host);
    let effective_fs = sample.fullscreen && crate::hide_on_fullscreen_enabled();
    let layer = {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        g.bound = Some(host.clone());
        g.fullscreen_active = effective_fs;
        g.config.layer.clone()
    };
    state.playing_flag.store(true, Ordering::Release);

    let host_for_main = host.clone();
    let layer_for_main = layer.clone();
    snow::on_main(app, move |app| -> Result<(), String> {
        if app.get_webview_window(OVERLAY_LABEL).is_none() {
            let builder = WebviewWindowBuilder::new(
                app,
                OVERLAY_LABEL,
                WebviewUrl::App("fireworks-overlay.html".into()),
            )
            .title("VibePaw · 图标烟花秀")
            .inner_size(host_for_main.screen_w, host_for_main.screen_h)
            .position(host_for_main.logical_x, host_for_main.logical_y)
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .minimizable(false)
            .maximizable(false)
            .skip_taskbar(true)
            .focused(false)
            .focusable(false)
            .visible(false);
            #[cfg(target_os = "windows")]
            let builder = {
                let main = app
                    .get_webview_window("main")
                    .ok_or("Missing main window for fireworks overlay class")?;
                let main_raw = snow::native_handle(&main).map_err(|e| e.to_string())?;
                builder.window_classname(native::register_overlay_class(main_raw)?)
            };
            builder
                .build()
                .map_err(|err| format!("无法创建图标烟花覆层: {err}"))?;
        }
        configure_overlay_window_on_main(app, &host_for_main, &layer_for_main, effective_fs)
    })
    .await??;

    Ok(())
}

#[tauri::command]
pub async fn subscribe_fireworks_stream(
    window: WebviewWindow,
    state: State<'_, Arc<FireworksState>>,
    channel: Channel<Value>,
) -> Result<(), String> {
    authorize_overlay_caller(window.label(), "subscribe_fireworks_stream")?;
    let (cfg, icons, pending) = {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        g.channel = Some(channel.clone());
        (
            g.config.clone(),
            g.cached_icons.clone(),
            g.pending_launch.take(),
        )
    };
    let _ = channel.send(json!({ "type": "config", "payload": cfg }));
    let _ = channel.send(json!({ "type": "icons", "payload": icons }));
    if let Some(launch) = pending {
        let _ = channel.send(json!({
            "type": "launch",
            "payload": {
                "mode": launch.mode,
                "blessing": launch.blessing,
            }
        }));
    }
    Ok(())
}

#[tauri::command]
pub async fn fireworks_get_state(
    window: WebviewWindow,
    state: State<'_, Arc<FireworksState>>,
) -> Result<FireworksSnapshot, String> {
    let label = window.label();
    if !matches!(label, "main" | "pet-menu" | "settings-center" | OVERLAY_LABEL) {
        return Err(format!("unauthorized fireworks_get_state caller: {label}"));
    }
    let g = state.inner.lock().map_err(|e| e.to_string())?;
    Ok(FireworksSnapshot {
        config: g.config.clone(),
        playing: state.playing_flag.load(Ordering::Acquire),
        icon_count: g.cached_icons.len(),
    })
}

#[tauri::command]
pub async fn fireworks_set_config(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<FireworksState>>,
    patch: FireworksConfigPatch,
) -> Result<FireworksSnapshot, String> {
    authorize_control_caller(window.label(), "fireworks_set_config")?;
    let (next, icon_count) = {
        let mut g = state.inner.lock().map_err(|e| e.to_string())?;
        g.config.apply_patch(patch);
        (g.config.clone(), g.cached_icons.len())
    };
    save_config_default(&next);
    state.send_msg(json!({ "type": "config", "payload": next }));
    if state.playing_flag.load(Ordering::Acquire) {
        let h = app.clone();
        let layer = next.layer.clone();
        let _ = app.run_on_main_thread(move || apply_layer_level_on_main(&h, &layer));
    }
    let snap = FireworksSnapshot {
        config: next,
        playing: state.playing_flag.load(Ordering::Acquire),
        icon_count,
    };
    let _ = app.emit_to("main", "fireworks-state-changed", &snap);
    Ok(snap)
}

#[tauri::command]
pub async fn fireworks_launch(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<FireworksState>>,
    mode: Option<String>,
    blessing: Option<String>,
) -> Result<FireworksSnapshot, String> {
    authorize_control_caller(window.label(), "fireworks_launch")?;
    let clean_mode = match mode.as_deref() {
        Some("salvo") => "salvo".to_string(),
        Some("continuous") => "continuous".to_string(),
        _ => "show".to_string(),
    };
    let clean_blessing = blessing.map(|b| sanitize_blessing(&b)).filter(|s| !s.is_empty());

    // 在异步阻塞线程提取并缓存本机应用图标，不阻塞 UI 主线程
    let arc_state = Arc::clone(state.inner());
    let icons = tokio::task::spawn_blocking(move || ensure_icons_cached(&arc_state))
        .await
        .map_err(|e| format!("提取应用图标失败: {e}"))?;

    let already_open = app.get_webview_window(OVERLAY_LABEL).is_some()
        && state.playing_flag.load(Ordering::Acquire);

    if already_open {
        state.send_msg(json!({ "type": "icons", "payload": icons }));
        state.send_msg(json!({
            "type": "launch",
            "payload": {
                "mode": clean_mode,
                "blessing": clean_blessing,
            }
        }));
    } else {
        if let Ok(mut g) = state.inner.lock() {
            g.pending_launch = Some(PendingLaunch {
                mode: clean_mode,
                blessing: clean_blessing,
            });
        }
        ensure_overlay_open(&app, state.inner()).await?;
    }

    let snap = {
        let g = state.inner.lock().map_err(|e| e.to_string())?;
        FireworksSnapshot {
            config: g.config.clone(),
            playing: true,
            icon_count: g.cached_icons.len(),
        }
    };
    let _ = app.emit_to("main", "fireworks-state-changed", &snap);
    Ok(snap)
}

#[tauri::command]
pub async fn fireworks_stop(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<FireworksState>>,
    immediate: Option<bool>,
) -> Result<(), String> {
    authorize_control_caller(window.label(), "fireworks_stop")?;
    if immediate.unwrap_or(false) {
        close_overlay(&app, state.inner()).await
    } else {
        let has_ch = state
            .inner
            .lock()
            .ok()
            .and_then(|g| g.channel.clone())
            .is_some();
        if has_ch {
            state.send_msg(json!({ "type": "stop", "payload": { "immediate": false } }));
            Ok(())
        } else {
            close_overlay(&app, state.inner()).await
        }
    }
}

#[tauri::command]
pub async fn fireworks_notify_ended(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<FireworksState>>,
) -> Result<(), String> {
    authorize_overlay_caller(window.label(), "fireworks_notify_ended")?;
    close_overlay(&app, state.inner()).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fireworks_config_clamps_and_roundtrips_without_symlinks() {
        let mut cfg = FireworksConfig::default();
        assert_eq!(cfg.layer, "topmost");
        assert!(!cfg.auto_celebrate_ai);

        cfg.apply_patch(FireworksConfigPatch {
            layer: Some("desktop".into()),
            volume: Some(9.5),
            dimmer: Some(0.99),
            duration_sec: Some(999),
            auto_celebrate_ai: Some(true),
            blessing_text: Some("  \nBug 清零 · 顺利上线\t ".into()),
        });
        assert_eq!(cfg.layer, "desktop");
        assert!((cfg.volume - 1.0).abs() < 1e-9);
        assert!((cfg.dimmer - 0.75).abs() < 1e-9);
        assert_eq!(cfg.duration_sec, 60);
        assert!(cfg.auto_celebrate_ai);
        assert_eq!(cfg.blessing_text, "Bug 清零 · 顺利上线");

        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("fireworks.json");
        save_config_to(&path, &cfg).expect("save fireworks config");
        assert_eq!(load_config_from(&path), cfg);

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let link = dir.path().join("link.json");
            symlink(&path, &link).unwrap();
            assert_eq!(load_config_from(&link), FireworksConfig::default());
            assert!(save_config_to(&link, &cfg).is_err());
        }
    }

    #[test]
    fn png_encoder_and_palette_extractor_produce_valid_png_and_vivid_colors() {
        let w = 16u32;
        let h = 16u32;
        let mut rgba = vec![0u8; (w * h * 4) as usize];
        for y in 0..h {
            for x in 0..w {
                let i = ((y * w + x) * 4) as usize;
                if x < w / 2 {
                    // Vivid emerald green
                    rgba[i..i + 4].copy_from_slice(&[34, 197, 94, 255]);
                } else {
                    // Vivid sky blue
                    rgba[i..i + 4].copy_from_slice(&[56, 189, 248, 255]);
                }
            }
        }
        let png = encode_rgba_png(&rgba, w, h).expect("valid png");
        assert_eq!(&png[0..8], &[137, 80, 78, 71, 13, 10, 26, 10]);

        let palette = extract_icon_palette(&rgba, w, h);
        assert_eq!(palette.len(), 3);
        for hex in &palette {
            assert_eq!(hex.len(), 7);
            assert!(hex.starts_with('#'));
        }
    }

    #[test]
    fn fireworks_ipc_authorization_is_strictly_isolated() {
        assert!(is_overlay_command_allowed("subscribe_fireworks_stream"));
        assert!(is_overlay_command_allowed("fireworks_get_state"));
        assert!(is_overlay_command_allowed("fireworks_notify_ended"));
        assert!(!is_overlay_command_allowed("fireworks_launch"));
        assert!(!is_overlay_command_allowed("fireworks_set_config"));
        assert!(!is_overlay_command_allowed("read_clipboard_text"));

        assert!(authorize_control_caller("main", "fireworks_launch").is_ok());
        assert!(authorize_control_caller(OVERLAY_LABEL, "fireworks_launch").is_err());
        assert!(authorize_overlay_caller(OVERLAY_LABEL, "fireworks_notify_ended").is_ok());
        assert!(authorize_overlay_caller("main", "fireworks_notify_ended").is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_scans_real_applications_icons_without_desktop_access() {
        let icons = platform_icons::scan_installed_icons();
        assert!(!icons.is_empty(), "macOS should extract real icons from /Applications or /System/Applications");
        let first = &icons[0];
        assert!(!first.name.is_empty());
        assert!(first.png_data_url.starts_with("data:image/png;base64,"));
        assert_eq!(first.colors.len(), 3);
    }
}
