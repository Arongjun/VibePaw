// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 窗口命中测试：鼠标在宠物身上时不穿透，其余区域穿透。
//!
//! 注意：窗口几何必须缓存。CGEventTap / 低级钩子的回调运行在独立线程，
//! 直接访问 NSWindow 的几何接口会有线程安全问题。

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

pub const BASE_W: f64 = 560.0;
pub const BASE_H: f64 = 520.0;
pub const MIN_SCALE: f64 = 0.2;
pub const MAX_SCALE: f64 = 2.0;
/// 桌面主窗口顶部为 AI 状态条与激励气泡预留的透明留白（逻辑像素），与前端 `HUD_HEADROOM` 保持一致。
pub const HUD_HEADROOM: f64 = 116.0;

pub fn window_size_for_scale(scale: f64) -> (f64, f64) {
    let s = scale.clamp(MIN_SCALE, MAX_SCALE);
    ((BASE_W * s).round(), (BASE_H * s).round() + HUD_HEADROOM)
}

#[derive(Clone, Copy, Default)]
pub struct Geo {
    /// 窗口左上角（逻辑坐标）
    pub x: f64,
    pub y: f64,
    /// 窗口宽高（逻辑像素）
    pub w: f64,
    pub h: f64,
    /// 窗口左上角与尺寸（物理像素，用于 Windows 多 DPI 精确命中测试）
    pub phys_x: f64,
    pub phys_y: f64,
    pub phys_w: f64,
    pub phys_h: f64,
    /// 屏幕缩放
    pub scale: f64,
    /// 用户请求的舞台缩放（用于 Windows 最小窗口宽度高于 560*scale 时仍保持精准居中命中）
    pub target_scale: f64,
    pub ready: bool,
}

pub static GEO: LazyLock<Mutex<Geo>> = LazyLock::new(|| Mutex::new(Geo::default()));
#[derive(Clone, Copy)]
enum ScreenPointer {
    Logical(f64, f64),
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    Physical(f64, f64),
}
static LAST_POINTER: Mutex<Option<ScreenPointer>> = Mutex::new(None);
static LAST_IGNORE: AtomicBool = AtomicBool::new(true);
static LOCKED: AtomicBool = AtomicBool::new(false);
/// 当前是不是 3D 皮肤：它的轮廓和 2D 皮肤不一样
static LIVE: AtomicBool = AtomicBool::new(false);
static SURFACE_VISIBLE: AtomicBool = AtomicBool::new(true);
/// 全屏免打扰隐藏主宠时强制穿透，避免隐藏期间全局鼠标命中重新开启交互
static FULLSCREEN_HIDDEN: AtomicBool = AtomicBool::new(false);

/// 3D 皮肤的命中区域（基准坐标 560x520），由前端 `live.hit` 传入。
/// 椭圆 `[cx, cy, rx, ry]`，矩形 `[x0, y0, x1, y1]`。都为空时用小黑的默认区域。
struct LiveShape {
    ellipses: Vec<[f64; 4]>,
    rects: Vec<[f64; 4]>,
    silhouette: Option<Vec<u8>>,
}

static LIVE_SHAPE: Mutex<LiveShape> = Mutex::new(LiveShape {
    ellipses: Vec::new(),
    rects: Vec::new(),
    silhouette: None,
});

/// 小黑的默认区域：身子+头、尾巴、键盘和鼠标
const CAT_ELLIPSES: [[f64; 4]; 1] = [[276.0, 214.0, 112.0, 194.0]];
const CAT_RECTS: [[f64; 4]; 2] = [[340.0, 236.0, 478.0, 340.0], [40.0, 372.0, 536.0, 496.0]];

/// 右键菜单打开时，整个窗口都接收鼠标，避免菜单区域被判成穿透
static MENU_OPEN: AtomicBool = AtomicBool::new(false);
/// 左键按下期间不能重新开启穿透，否则拖到猫轮廓外会中断原生拖动
static BUTTON_DOWN: AtomicBool = AtomicBool::new(false);
/// 前端主窗口心跳。WebView 卡死或睡眠唤醒后，原生层可以释放遗留的拖拽锁存。
static LAST_RENDERER_HEARTBEAT_MS: AtomicU64 = AtomicU64::new(0);
const RENDERER_HEARTBEAT_STALE_MS: u64 = 3_000;

/// 记录用户请求的舞台缩放比例，确保 Windows 最小窗口宽度夹紧时命中区仍与前端缩小后的宠物完全对齐
pub fn set_target_scale(scale: f64) {
    let clamped = scale.clamp(MIN_SCALE, MAX_SCALE);
    if let Ok(mut g) = GEO.lock() {
        g.target_scale = clamped;
    }
}

/// 从主线程刷新缓存的窗口几何
pub fn refresh(app: &tauri::AppHandle) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let Ok(pos) = win.outer_position() else {
        return;
    };
    let Ok(size) = win.outer_size() else { return };
    let Ok(scale) = win.scale_factor() else {
        return;
    };
    if scale <= 0.0 {
        return;
    }
    let mut g = GEO.lock().unwrap();
    g.phys_x = pos.x as f64;
    g.phys_y = pos.y as f64;
    g.phys_w = size.width as f64;
    g.phys_h = size.height as f64;
    g.x = g.phys_x / scale;
    g.y = g.phys_y / scale;
    g.w = g.phys_w / scale;
    g.h = g.phys_h / scale;
    g.scale = scale;
    g.ready = true;
}

fn logical_to_local(g: Geo, sx: f64, sy: f64) -> Option<(f64, f64)> {
    if !g.ready || g.w <= 1.0 {
        return None;
    }
    let h = if g.h > 1.0 {
        g.h
    } else {
        g.w * (BASE_H / BASE_W)
    };
    let fit_ui = (g.w / BASE_W).min(h / BASE_H);
    let ui = if g.target_scale >= MIN_SCALE {
        fit_ui.min(g.target_scale).max(MIN_SCALE)
    } else {
        fit_ui
    };
    if ui <= 0.0 {
        return None;
    }
    let off_x = (g.w - BASE_W * ui) * 0.5;
    let off_y = (h - BASE_H * ui).max(0.0);
    Some(((sx - g.x - off_x) / ui, (sy - g.y - off_y) / ui))
}

#[cfg_attr(not(any(target_os = "windows", test)), allow(dead_code))]
fn physical_to_local(g: Geo, px: f64, py: f64) -> Option<(f64, f64)> {
    if !g.ready || g.phys_w <= 1.0 || g.phys_h <= 1.0 {
        return None;
    }
    let fit_ui = (g.phys_w / BASE_W).min(g.phys_h / BASE_H);
    let ui = if g.target_scale >= MIN_SCALE && g.scale > 0.0 {
        let target_phys = g.target_scale * g.scale;
        fit_ui.min(target_phys).max(MIN_SCALE * g.scale)
    } else {
        fit_ui
    };
    if ui <= 0.0 {
        return None;
    }
    let off_x = (g.phys_w - BASE_W * ui) * 0.5;
    let off_y = (g.phys_h - BASE_H * ui).max(0.0);
    Some(((px - g.phys_x - off_x) / ui, (py - g.phys_y - off_y) / ui))
}

/// 在输入回调线程调用：只读缓存，命中则取消穿透
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn update(app: &tauri::AppHandle, sx: f64, sy: f64) {
    *LAST_POINTER.lock().unwrap() = Some(ScreenPointer::Logical(sx, sy));
    let g = *GEO.lock().unwrap();
    update_with_local(app, logical_to_local(g, sx, sy));
}

fn update_with_local(app: &tauri::AppHandle, local: Option<(f64, f64)>) {
    if LOCKED.load(Ordering::Relaxed) {
        return;
    }
    if FULLSCREEN_HIDDEN.load(Ordering::Relaxed) || !SURFACE_VISIBLE.load(Ordering::Relaxed) {
        if !LAST_IGNORE.load(Ordering::Relaxed) {
            set_ignore(app, true);
        }
        return;
    }
    if BUTTON_DOWN.load(Ordering::Relaxed) {
        if LAST_IGNORE.load(Ordering::Relaxed) {
            set_ignore(app, false);
        }
        return;
    }
    let Some((lx, ly)) = local else {
        return;
    };

    let inside = if MENU_OPEN.load(Ordering::Relaxed) {
        true
    } else if LIVE.load(Ordering::Relaxed) {
        // 只读不拷贝：这里在输入回调线程，不分配内存
        let shape = LIVE_SHAPE.lock().unwrap();
        if let Some(bits) = &shape.silhouette {
            alpha_hit(bits, lx, ly) || in_shapes(&[], &shape.rects, lx, ly)
        } else if shape.ellipses.is_empty() && shape.rects.is_empty() {
            in_shapes(&CAT_ELLIPSES, &CAT_RECTS, lx, ly)
        } else {
            in_shapes(&shape.ellipses, &shape.rects, lx, ly)
        }
    } else {
        // 2D 皮肤的包围椭圆
        let dx = (lx - 250.0) / 176.0;
        let dy = (ly - 204.0) / 164.0;
        dx * dx + dy * dy <= 1.0
    };
    let ignore = !inside;

    if LAST_IGNORE.load(Ordering::Relaxed) != ignore {
        LAST_IGNORE.store(ignore, Ordering::Relaxed);
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.set_ignore_cursor_events(ignore);
        }
    }
}

const HIT_COLS: usize = 224;
const HIT_ROWS: usize = 208;
const HIT_BYTES: usize = HIT_COLS * HIT_ROWS / 8;

fn alpha_hit(bits: &[u8], x: f64, y: f64) -> bool {
    if bits.len() != HIT_BYTES || !(0.0..BASE_W).contains(&x) || !(0.0..BASE_H).contains(&y) {
        return false;
    }
    let col = (x * HIT_COLS as f64 / BASE_W) as usize;
    let row = (y * HIT_ROWS as f64 / BASE_H) as usize;
    let i = row * HIT_COLS + col;
    bits[i >> 3] & (1u8 << (i & 7)) != 0
}

fn in_shapes(ellipses: &[[f64; 4]], rects: &[[f64; 4]], x: f64, y: f64) -> bool {
    ellipses.iter().any(|&[cx, cy, rx, ry]| {
        let dx = (x - cx) / rx;
        let dy = (y - cy) / ry;
        dx * dx + dy * dy <= 1.0
    }) || rects
        .iter()
        .any(|&[x0, y0, x1, y1]| x >= x0 && x <= x1 && y >= y0 && y <= y1)
}

pub fn set_ignore(app: &tauri::AppHandle, ignore: bool) {
    LAST_IGNORE.store(ignore, Ordering::Relaxed);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_ignore_cursor_events(ignore);
    }
}

/// Windows 钩子给的是物理像素：直接按物理坐标做命中测试避免多 DPI 舍入误差，
/// 同时返回换算后的逻辑坐标供前端抬头跟随与拖动使用。
#[cfg(target_os = "windows")]
pub fn update_physical(app: &tauri::AppHandle, px: f64, py: f64) -> (f64, f64) {
    *LAST_POINTER.lock().unwrap() = Some(ScreenPointer::Physical(px, py));
    let g = *GEO.lock().unwrap();
    let scale = if g.scale > 0.0 { g.scale } else { 1.0 };
    let local =
        physical_to_local(g, px, py).or_else(|| logical_to_local(g, px / scale, py / scale));
    update_with_local(app, local);
    (px / scale, py / scale)
}

pub fn update_last_pointer(app: &tauri::AppHandle) {
    let point = *LAST_POINTER.lock().unwrap();
    let geo = *GEO.lock().unwrap();
    match point {
        Some(ScreenPointer::Logical(x, y)) => update_with_local(app, logical_to_local(geo, x, y)),
        Some(ScreenPointer::Physical(x, y)) => update_with_local(app, physical_to_local(geo, x, y)),
        None => {}
    }
}

pub fn set_locked(locked: bool) {
    LOCKED.store(locked, Ordering::Relaxed);
}

pub fn set_fullscreen_hidden(app: &tauri::AppHandle, hidden: bool) {
    FULLSCREEN_HIDDEN.store(hidden, Ordering::Relaxed);
    if hidden {
        BUTTON_DOWN.store(false, Ordering::Relaxed);
        set_ignore(app, true);
    } else {
        update_last_pointer(app);
    }
}

/// 切换皮肤时由前端调用。半径不为正的椭圆丢掉，矩形两角按大小重排。
pub fn set_live_shape(
    live: bool,
    mut ellipses: Vec<[f64; 4]>,
    mut rects: Vec<[f64; 4]>,
    silhouette: Option<Vec<u8>>,
    visible: bool,
) {
    ellipses.retain(|e| e[2] > 0.0 && e[3] > 0.0);
    for r in &mut rects {
        *r = [
            r[0].min(r[2]),
            r[1].min(r[3]),
            r[0].max(r[2]),
            r[1].max(r[3]),
        ];
    }
    {
        let mut shape = LIVE_SHAPE.lock().unwrap();
        shape.ellipses = ellipses;
        shape.rects = rects;
        shape.silhouette = silhouette.filter(|mask| mask.len() == HIT_BYTES);
    }
    SURFACE_VISIBLE.store(visible, Ordering::Relaxed);
    LIVE.store(live, Ordering::Relaxed);
}

fn should_latch_button_down(locked: bool, last_ignore: bool) -> bool {
    !locked && !last_ignore
}

pub fn set_button_down(_app: &tauri::AppHandle, down: bool) {
    if down {
        // 仅当光标已位于宠物命中区域且未开启点击穿透时，按下期间保持非穿透防止拖动中途脱手；
        // 点击屏幕其他应用时绝不触碰窗口属性，避免拖慢全局鼠标点击。
        if should_latch_button_down(
            LOCKED.load(Ordering::Relaxed),
            LAST_IGNORE.load(Ordering::Relaxed),
        ) {
            BUTTON_DOWN.store(true, Ordering::Relaxed);
        }
    } else {
        BUTTON_DOWN.store(false, Ordering::Relaxed);
    }
}

fn epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis().min(u128::from(u64::MAX)) as u64)
        .unwrap_or(0)
}

/// 由主 WebView 周期调用。只记录时间戳，不从输入线程访问 WebView。
pub fn touch_renderer_heartbeat() {
    LAST_RENDERER_HEARTBEAT_MS.store(epoch_ms(), Ordering::Release);
}

/// 定时释放 WebView 卡死后遗留的按下锁存。
///
/// 只有之前确实有按键锁存且心跳过期时才触碰窗口属性，因此后台没有输入时不会
/// 周期性改变穿透状态。恢复时重新按最后一个原生指针位置计算命中区域。
pub fn watchdog_tick(app: &tauri::AppHandle) {
    let last = LAST_RENDERER_HEARTBEAT_MS.load(Ordering::Acquire);
    if last == 0 || epoch_ms().saturating_sub(last) <= RENDERER_HEARTBEAT_STALE_MS {
        return;
    }
    let released = BUTTON_DOWN.swap(false, Ordering::AcqRel);
    if released || !LAST_IGNORE.load(Ordering::Acquire) {
        // A dead renderer cannot close a menu or send the next pointer move.
        // Fail open to desktop clicks. A later native pointer sample will
        // immediately re-enable hit testing when the pet is alive again.
        MENU_OPEN.store(false, Ordering::Release);
        set_ignore(app, true);
        if released {
            eprintln!("[vibepaw] renderer heartbeat stale, released pointer latch");
        }
    }
}

pub fn set_menu_open(app: &tauri::AppHandle, open: bool) {
    MENU_OPEN.store(open, Ordering::Relaxed);
    if open {
        set_ignore(app, false);
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn rendered_silhouette_matches_click_at_native_scales() {
        use super::{alpha_hit, HIT_BYTES, HIT_COLS};
        let mut mask = vec![0u8; HIT_BYTES];
        let i = 60 * HIT_COLS + 80;
        mask[i >> 3] |= 1 << (i & 7);
        assert!(alpha_hit(&mask, 201.0, 151.0));
        assert!(!alpha_hit(&mask, 203.0, 151.0));
        assert!(!alpha_hit(&mask, 201.0, 153.0));
        assert!(!alpha_hit(&mask, f64::NAN, 151.0));
        assert!(!alpha_hit(&mask[..HIT_BYTES - 1], 201.0, 151.0));
        for dpi in [1.0, 1.25, 1.5, 2.0] {
            let origin_x = -1680.0;
            let origin_y = 62.0;
            let g = Geo {
                phys_x: origin_x,
                phys_y: origin_y,
                phys_w: 560.0 * dpi,
                phys_h: 636.0 * dpi,
                ready: true,
                ..Geo::default()
            };
            let (x, y) =
                physical_to_local(g, origin_x + 201.0 * dpi, origin_y + 267.0 * dpi).unwrap();
            assert!(alpha_hit(&mask, x, y));
        }
    }

    use super::{
        epoch_ms, logical_to_local, physical_to_local, should_latch_button_down,
        touch_renderer_heartbeat, window_size_for_scale, Geo, BASE_H, BASE_W, HUD_HEADROOM,
        LAST_RENDERER_HEARTBEAT_MS,
    };
    use std::sync::atomic::Ordering;

    #[test]
    fn latch_button_down_only_when_unlocked_and_cursor_inside() {
        assert!(should_latch_button_down(false, false));
        assert!(!should_latch_button_down(true, false));
        assert!(!should_latch_button_down(false, true));
        assert!(!should_latch_button_down(true, true));
    }

    #[test]
    fn heartbeat_timestamp_is_monotonic_enough_for_watchdog() {
        touch_renderer_heartbeat();
        let stamp = LAST_RENDERER_HEARTBEAT_MS.load(Ordering::Acquire);
        assert!(stamp > 0);
        assert!(epoch_ms().saturating_sub(stamp) < 1_000);
    }

    #[test]
    fn physical_hit_coords_stay_exact_across_windows_dpi_and_multi_monitor() {
        // 150% DPI monitor, window scaled to 0.65x, positioned on a secondary monitor at x = -600
        let scale = 1.5;
        let ui_scale = 0.65;
        let phys_w = BASE_W * ui_scale * scale;
        let phys_h = BASE_H * ui_scale * scale;
        let g = Geo {
            x: -600.0 / scale,
            y: 420.0 / scale,
            w: BASE_W * ui_scale,
            h: BASE_H * ui_scale,
            phys_x: -600.0,
            phys_y: 420.0,
            phys_w,
            phys_h,
            scale,
            target_scale: 0.0,
            ready: true,
        };
        let center_px = -600.0 + phys_w * 0.5;
        let center_py = 420.0 + phys_h * 0.5;
        let (lx, ly) = physical_to_local(g, center_px, center_py).expect("valid local coords");
        assert!((lx - BASE_W * 0.5).abs() < 1e-6);
        assert!((ly - BASE_H * 0.5).abs() < 1e-6);
    }

    #[test]
    fn hud_headroom_anchors_stage_at_bottom_for_logical_and_physical_hits() {
        let (w, h) = window_size_for_scale(0.5);
        assert_eq!(w, 280.0);
        assert_eq!(h, 260.0 + HUD_HEADROOM);

        let scale = 2.0;
        let g = Geo {
            x: 100.0,
            y: 200.0,
            w,
            h,
            phys_x: 100.0 * scale,
            phys_y: 200.0 * scale,
            phys_w: w * scale,
            phys_h: h * scale,
            scale,
            target_scale: 0.0,
            ready: true,
        };

        // Stage center in logical space sits below HUD_HEADROOM
        let (lx, ly) = logical_to_local(g, 100.0 + w * 0.5, 200.0 + HUD_HEADROOM + 130.0)
            .expect("logical stage hit");
        assert!((lx - BASE_W * 0.5).abs() < 1e-6);
        assert!((ly - BASE_H * 0.5).abs() < 1e-6);

        // Point inside top HUD headroom maps to negative stage-local Y (matching JS syncHitShape)
        let (_, hud_ly) =
            logical_to_local(g, 100.0 + w * 0.5, 200.0 + 16.0).expect("logical hud hit");
        assert!((hud_ly - ((16.0 - HUD_HEADROOM) / 0.5)).abs() < 1e-6);

        // Windows physical coordinates map identically
        let (plx, ply) = physical_to_local(
            g,
            g.phys_x + g.phys_w * 0.5,
            g.phys_y + (HUD_HEADROOM + 130.0) * scale,
        )
        .expect("physical stage hit");
        assert!((plx - BASE_W * 0.5).abs() < 1e-6);
        assert!((ply - BASE_H * 0.5).abs() < 1e-6);
    }

    #[test]
    fn windows_clamped_min_window_width_still_maps_20_percent_pet_hits_accurately() {
        // Simulate Windows clamping HWND width to 224 logical px (40%) while user asked for 20% (112x104)
        let dpi = 1.5;
        let win_w = 224.0;
        let win_h = 220.0; // 104 + 116 HUD headroom
        let g = Geo {
            x: 300.0,
            y: 400.0,
            w: win_w,
            h: win_h,
            phys_x: 300.0 * dpi,
            phys_y: 400.0 * dpi,
            phys_w: win_w * dpi,
            phys_h: win_h * dpi,
            scale: dpi,
            target_scale: 0.2,
            ready: true,
        };
        // Center of 20% stage sits horizontally centered (x=300+112) and at bottom (y=400+116+52)
        let (lx, ly) = logical_to_local(g, 300.0 + 112.0, 400.0 + 116.0 + 52.0).unwrap();
        assert!((lx - BASE_W * 0.5).abs() < 1e-6);
        assert!((ly - BASE_H * 0.5).abs() < 1e-6);

        let (plx, ply) = physical_to_local(
            g,
            (300.0 + 112.0) * dpi,
            (400.0 + 116.0 + 52.0) * dpi,
        )
        .unwrap();
        assert!((plx - BASE_W * 0.5).abs() < 1e-6);
        assert!((ply - BASE_H * 0.5).abs() < 1e-6);

        // Transparent side margin (x=300+10, outside 56..168) maps to negative X -> click-through!
        let (margin_x, _) = logical_to_local(g, 300.0 + 10.0, 400.0 + 116.0 + 52.0).unwrap();
        assert!(margin_x < 0.0);
    }
}
