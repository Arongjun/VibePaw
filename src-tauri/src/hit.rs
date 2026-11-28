// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 窗口命中测试：鼠标在宠物身上时不穿透，其余区域穿透。
//!
//! 注意：窗口几何必须缓存。CGEventTap / 低级钩子的回调运行在独立线程，
//! 直接访问 NSWindow 的几何接口会有线程安全问题。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex};
use tauri::Manager;

pub const BASE_W: f64 = 560.0;
pub const BASE_H: f64 = 520.0;

#[derive(Clone, Copy, Default)]
pub struct Geo {
    /// 窗口左上角（逻辑坐标）
    pub x: f64,
    pub y: f64,
    /// 窗口宽（逻辑像素）
    pub w: f64,
    /// 屏幕缩放
    pub scale: f64,
    pub ready: bool,
}

pub static GEO: LazyLock<Mutex<Geo>> = LazyLock::new(|| Mutex::new(Geo::default()));
static LAST_IGNORE: AtomicBool = AtomicBool::new(true);
static LOCKED: AtomicBool = AtomicBool::new(false);
/// 当前是不是 3D 皮肤：它的轮廓和 2D 皮肤不一样
static LIVE: AtomicBool = AtomicBool::new(false);

/// 3D 皮肤的命中区域（基准坐标 560x520），由前端 `live.hit` 传入。
/// 椭圆 `[cx, cy, rx, ry]`，矩形 `[x0, y0, x1, y1]`。都为空时用小黑的默认区域。
struct LiveShape {
    ellipses: Vec<[f64; 4]>,
    rects: Vec<[f64; 4]>,
}

static LIVE_SHAPE: Mutex<LiveShape> = Mutex::new(LiveShape {
    ellipses: Vec::new(),
    rects: Vec::new(),
});

/// 小黑的默认区域：身子+头、尾巴、键盘和鼠标
const CAT_ELLIPSES: [[f64; 4]; 1] = [[276.0, 214.0, 112.0, 194.0]];
const CAT_RECTS: [[f64; 4]; 2] = [
    [340.0, 236.0, 478.0, 340.0],
    [40.0, 372.0, 536.0, 496.0],
];

/// 右键菜单打开时，整个窗口都接收鼠标，避免菜单区域被判成穿透
static MENU_OPEN: AtomicBool = AtomicBool::new(false);
/// 左键按下期间不能重新开启穿透，否则拖到猫轮廓外会中断原生拖动
static BUTTON_DOWN: AtomicBool = AtomicBool::new(false);

/// 从主线程刷新缓存的窗口几何
pub fn refresh(app: &tauri::AppHandle) {
    let Some(win) = app.get_webview_window("main") else { return };
    let Ok(pos) = win.outer_position() else { return };
    let Ok(size) = win.outer_size() else { return };
    let Ok(scale) = win.scale_factor() else { return };
    if scale <= 0.0 {
        return;
    }
    let mut g = GEO.lock().unwrap();
    g.x = pos.x as f64 / scale;
    g.y = pos.y as f64 / scale;
    g.w = size.width as f64 / scale;
    g.scale = scale;
    g.ready = true;
}

/// 在输入回调线程调用：只读缓存，命中则取消穿透
pub fn update(app: &tauri::AppHandle, sx: f64, sy: f64) {
    let g = *GEO.lock().unwrap();
    update_with_geo(app, g, sx, sy);
}

fn update_with_geo(app: &tauri::AppHandle, g: Geo, sx: f64, sy: f64) {
    if LOCKED.load(Ordering::Relaxed) {
        return;
    }
    if BUTTON_DOWN.load(Ordering::Relaxed) {
        if LAST_IGNORE.load(Ordering::Relaxed) {
            set_ignore(app, false);
        }
        return;
    }
    if !g.ready || g.w <= 1.0 {
        return;
    }

    let ui = g.w / BASE_W;
    let lx = (sx - g.x) / ui;
    let ly = (sy - g.y) / ui;

    let inside = if MENU_OPEN.load(Ordering::Relaxed) {
        true
    } else if LIVE.load(Ordering::Relaxed) {
        // 只读不拷贝：这里在输入回调线程，不分配内存
        let shape = LIVE_SHAPE.lock().unwrap();
        if shape.ellipses.is_empty() && shape.rects.is_empty() {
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

/// Windows 钩子给的是物理像素，只加锁一次换算成逻辑坐标并返回给调用方
#[cfg(target_os = "windows")]
pub fn update_physical(app: &tauri::AppHandle, px: f64, py: f64) -> (f64, f64) {
    let g = *GEO.lock().unwrap();
    let scale = if g.scale > 0.0 { g.scale } else { 1.0 };
    let sx = px / scale;
    let sy = py / scale;
    update_with_geo(app, g, sx, sy);
    (sx, sy)
}

pub fn set_locked(locked: bool) {
    LOCKED.store(locked, Ordering::Relaxed);
}

/// 切换皮肤时由前端调用。半径不为正的椭圆丢掉，矩形两角按大小重排。
pub fn set_live_shape(live: bool, mut ellipses: Vec<[f64; 4]>, mut rects: Vec<[f64; 4]>) {
    ellipses.retain(|e| e[2] > 0.0 && e[3] > 0.0);
    for r in &mut rects {
        *r = [r[0].min(r[2]), r[1].min(r[3]), r[0].max(r[2]), r[1].max(r[3])];
    }
    {
        let mut shape = LIVE_SHAPE.lock().unwrap();
        shape.ellipses = ellipses;
        shape.rects = rects;
    }
    LIVE.store(live, Ordering::Relaxed);
}

fn should_latch_button_down(locked: bool, last_ignore: bool) -> bool {
    !locked && !last_ignore
}

pub fn set_button_down(_app: &tauri::AppHandle, down: bool) {
    if down {
        // 仅当光标已位于宠物命中区域且未开启点击穿透时，按下期间保持非穿透防止拖动中途脱手；
        // 点击屏幕其他应用时绝不触碰窗口属性，避免拖慢全局鼠标点击。
        if should_latch_button_down(LOCKED.load(Ordering::Relaxed), LAST_IGNORE.load(Ordering::Relaxed)) {
            BUTTON_DOWN.store(true, Ordering::Relaxed);
        }
    } else {
        BUTTON_DOWN.store(false, Ordering::Relaxed);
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
    use super::should_latch_button_down;

    #[test]
    fn latch_button_down_only_when_unlocked_and_cursor_inside() {
        assert!(should_latch_button_down(false, false));
        assert!(!should_latch_button_down(true, false));
        assert!(!should_latch_button_down(false, true));
        assert!(!should_latch_button_down(true, true));
    }
}
