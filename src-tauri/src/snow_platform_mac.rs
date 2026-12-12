// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! macOS 飘雪表面采集。窗口列表只用屏幕上的几何与所有者，Dock 矩形弱符号加载。

use std::collections::HashMap;
use std::ffi::{c_char, c_void, CStr};

use core_foundation::base::{CFType, CFTypeRef, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::string::{CFString, CFStringRef};
use core_graphics::display::CGDisplay;
use core_graphics::geometry::CGRect;
use core_graphics::window::{
    copy_window_info, kCGNullWindowID, kCGWindowAlpha, kCGWindowBounds, kCGWindowIsOnscreen,
    kCGWindowLayer, kCGWindowListExcludeDesktopElements, kCGWindowListOptionOnScreenOnly,
    kCGWindowNumber, kCGWindowOwnerName, kCGWindowOwnerPID, kCGWindowStoreType,
};

use crate::snow::{
    dock_surface, macos_local, BoundDisplay, PlatformSample, SnowOccluderDto, SnowWindowDto,
};

#[link(name = "objc", kind = "dylib")]
extern "C" {
    fn objc_getClass(name: *const c_char) -> *mut c_void;
    fn sel_registerName(name: *const c_char) -> *mut c_void;
    fn objc_msgSend();
}

#[link(name = "System")]
extern "C" {
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFPreferencesCopyAppValue(key: CFStringRef, application_id: CFStringRef) -> CFTypeRef;
}

type Msg0 = unsafe extern "C" fn(*mut c_void, *mut c_void);
type MsgId = unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void;
type MsgIdI32 = unsafe extern "C" fn(*mut c_void, *mut c_void, i32) -> *mut c_void;
type MsgI8 = unsafe extern "C" fn(*mut c_void, *mut c_void) -> i8;
type MsgI32 = unsafe extern "C" fn(*mut c_void, *mut c_void) -> i32;
type MsgIsize = unsafe extern "C" fn(*mut c_void, *mut c_void) -> isize;
type MsgPtr = unsafe extern "C" fn(*mut c_void, *mut c_void) -> *const c_char;
type MsgSetI8 = unsafe extern "C" fn(*mut c_void, *mut c_void, i8);
type MsgSetUsize = unsafe extern "C" fn(*mut c_void, *mut c_void, usize);
type MsgSetIsize = unsafe extern "C" fn(*mut c_void, *mut c_void, isize);
type MsgOrder = unsafe extern "C" fn(*mut c_void, *mut c_void, isize, isize);
type MsgResponds = unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void) -> i8;
type DockRectFn = unsafe extern "C" fn(*mut CGRect);
type DockOriFn = unsafe extern "C" fn(*mut i32, *mut i32);

fn cls(name: &CStr) -> *mut c_void {
    unsafe { objc_getClass(name.as_ptr()) }
}

fn sel(name: &CStr) -> *mut c_void {
    unsafe { sel_registerName(name.as_ptr()) }
}

fn msg_void(recv: *mut c_void, selector: *mut c_void) {
    if recv.is_null() {
        return;
    }
    unsafe {
        let f: Msg0 = std::mem::transmute(objc_msgSend as *const ());
        f(recv, selector);
    }
}

fn msg_id(recv: *mut c_void, selector: *mut c_void) -> *mut c_void {
    if recv.is_null() {
        return std::ptr::null_mut();
    }
    unsafe {
        let f: MsgId = std::mem::transmute(objc_msgSend as *const ());
        f(recv, selector)
    }
}

fn msg_id_i32(recv: *mut c_void, selector: *mut c_void, arg: i32) -> *mut c_void {
    if recv.is_null() {
        return std::ptr::null_mut();
    }
    unsafe {
        let f: MsgIdI32 = std::mem::transmute(objc_msgSend as *const ());
        f(recv, selector, arg)
    }
}

fn msg_i8(recv: *mut c_void, selector: *mut c_void) -> i8 {
    if recv.is_null() {
        return 0;
    }
    unsafe {
        let f: MsgI8 = std::mem::transmute(objc_msgSend as *const ());
        f(recv, selector)
    }
}

fn msg_i32(recv: *mut c_void, selector: *mut c_void) -> i32 {
    if recv.is_null() {
        return 0;
    }
    unsafe {
        let f: MsgI32 = std::mem::transmute(objc_msgSend as *const ());
        f(recv, selector)
    }
}

fn msg_isize(recv: *mut c_void, selector: *mut c_void) -> isize {
    if recv.is_null() {
        return 0;
    }
    unsafe {
        let f: MsgIsize = std::mem::transmute(objc_msgSend as *const ());
        f(recv, selector)
    }
}

fn msg_set_i8(recv: *mut c_void, selector: *mut c_void, value: i8) {
    if recv.is_null() {
        return;
    }
    unsafe {
        let f: MsgSetI8 = std::mem::transmute(objc_msgSend as *const ());
        f(recv, selector, value);
    }
}

fn msg_set_usize(recv: *mut c_void, selector: *mut c_void, value: usize) {
    if recv.is_null() {
        return;
    }
    unsafe {
        let f: MsgSetUsize = std::mem::transmute(objc_msgSend as *const ());
        f(recv, selector, value);
    }
}

fn msg_set_isize(recv: *mut c_void, selector: *mut c_void, value: isize) {
    if recv.is_null() {
        return;
    }
    unsafe {
        let f: MsgSetIsize = std::mem::transmute(objc_msgSend as *const ());
        f(recv, selector, value);
    }
}

fn responds_to(recv: *mut c_void, selector: *mut c_void) -> bool {
    if recv.is_null() || selector.is_null() {
        return false;
    }
    unsafe {
        let f: MsgResponds = std::mem::transmute(objc_msgSend as *const ());
        f(recv, sel(c"respondsToSelector:"), selector) != 0
    }
}

fn msg_order(recv: *mut c_void, selector: *mut c_void, place: isize, relative: isize) {
    if recv.is_null() {
        return;
    }
    unsafe {
        let f: MsgOrder = std::mem::transmute(objc_msgSend as *const ());
        f(recv, selector, place, relative);
    }
}

struct AutoreleasePool(*mut c_void);

impl AutoreleasePool {
    fn new() -> Self {
        let pool = msg_id(cls(c"NSAutoreleasePool"), sel(c"new"));
        Self(pool)
    }
}

impl Drop for AutoreleasePool {
    fn drop(&mut self) {
        msg_void(self.0, sel(c"drain"));
    }
}

fn ns_to_string(ns: *mut c_void) -> String {
    if ns.is_null() {
        return String::new();
    }
    unsafe {
        let f: MsgPtr = std::mem::transmute(objc_msgSend as *const ());
        let bytes = f(ns, sel(c"UTF8String"));
        if bytes.is_null() {
            return String::new();
        }
        CStr::from_ptr(bytes).to_string_lossy().into_owned()
    }
}

fn app_info(pid: i32) -> (bool, bool, String) {
    let app = msg_id_i32(
        cls(c"NSRunningApplication"),
        sel(c"runningApplicationWithProcessIdentifier:"),
        pid,
    );
    if app.is_null() {
        return (false, false, String::new());
    }
    let terminated = msg_i8(app, sel(c"isTerminated")) != 0;
    let hidden = msg_i8(app, sel(c"isHidden")) != 0;
    let alive = !terminated && !hidden;
    let regular = alive && msg_isize(app, sel(c"activationPolicy")) == 0;
    let bundle = ns_to_string(msg_id(app, sel(c"bundleIdentifier")));
    (alive, regular, bundle)
}

pub(crate) fn front_pid() -> u32 {
    let workspace = msg_id(cls(c"NSWorkspace"), sel(c"sharedWorkspace"));
    let app = msg_id(workspace, sel(c"frontmostApplication"));
    if app.is_null() {
        return 0;
    }
    let pid = msg_i32(app, sel(c"processIdentifier"));
    if pid <= 0 {
        0
    } else {
        pid as u32
    }
}

pub(crate) fn low_power_from_selector(responds: bool, enabled_flag: i8) -> bool {
    responds && enabled_flag != 0
}

fn low_power() -> bool {
    let info = msg_id(cls(c"NSProcessInfo"), sel(c"processInfo"));
    if info.is_null() {
        return false;
    }
    let selector = sel(c"isLowPowerModeEnabled");
    if !responds_to(info, selector) {
        return false;
    }
    low_power_from_selector(true, msg_i8(info, selector))
}

fn dict_ptr(dict: &CFDictionary, key: CFStringRef) -> Option<*const c_void> {
    let key = key as *const c_void;
    dict.find(key)
        .map(|item| *item)
        .filter(|ptr| !ptr.is_null())
}

fn dict_f64(dict: &CFDictionary, key: CFStringRef) -> Option<f64> {
    let ptr = dict_ptr(dict, key)?;
    let value = unsafe { CFType::wrap_under_get_rule(ptr as CFTypeRef) };
    value.downcast_into::<CFNumber>().and_then(|n| n.to_f64())
}

fn dict_bool(dict: &CFDictionary, key: CFStringRef) -> Option<bool> {
    let ptr = dict_ptr(dict, key)?;
    let value = unsafe { CFType::wrap_under_get_rule(ptr as CFTypeRef) };
    if value.instance_of::<CFBoolean>() {
        return value.downcast_into::<CFBoolean>().map(bool::from);
    }
    value
        .downcast_into::<CFNumber>()
        .and_then(|n| n.to_i64())
        .map(|n| n != 0)
}

fn dict_string(dict: &CFDictionary, key: CFStringRef) -> String {
    let Some(ptr) = dict_ptr(dict, key) else {
        return String::new();
    };
    let value = unsafe { CFType::wrap_under_get_rule(ptr as CFTypeRef) };
    value
        .downcast_into::<CFString>()
        .map(|text| text.to_string())
        .unwrap_or_default()
}

fn dict_rect(dict: &CFDictionary, key: CFStringRef) -> Option<CGRect> {
    let ptr = dict_ptr(dict, key)?;
    let value = unsafe { CFType::wrap_under_get_rule(ptr as CFTypeRef) };
    let nested = value.downcast_into::<CFDictionary>()?;
    CGRect::from_dict_representation(&nested)
}

fn pref_value(key: &str) -> Option<CFType> {
    let key = CFString::new(key);
    let app = CFString::from_static_string("com.apple.dock");
    let raw =
        unsafe { CFPreferencesCopyAppValue(key.as_concrete_TypeRef(), app.as_concrete_TypeRef()) };
    if raw.is_null() {
        None
    } else {
        Some(unsafe { CFType::wrap_under_create_rule(raw) })
    }
}

fn pref_bool(key: &str) -> bool {
    let Some(value) = pref_value(key) else {
        return false;
    };
    if value.instance_of::<CFBoolean>() {
        return value
            .downcast_into::<CFBoolean>()
            .map(bool::from)
            .unwrap_or(false);
    }
    value
        .downcast_into::<CFNumber>()
        .and_then(|n| n.to_i64())
        .map(|n| n != 0)
        .unwrap_or(false)
}

fn pref_f64(key: &str) -> Option<f64> {
    let value = pref_value(key)?;
    let number = value.to_f64_number();
    number
}

trait NumberValue {
    fn to_f64_number(self) -> Option<f64>;
}

impl NumberValue for CFType {
    fn to_f64_number(self) -> Option<f64> {
        self.downcast_into::<CFNumber>().and_then(|n| n.to_f64())
    }
}

fn pref_count(key: &str) -> f64 {
    let Some(value) = pref_value(key) else {
        return 1.0;
    };
    let Some(array) = value.downcast_into::<core_foundation::array::CFArray>() else {
        return 1.0;
    };
    let count = array.len();
    if count > 0 {
        count as f64
    } else {
        1.0
    }
}

fn contains_token(owner: &str, bundle: &str, token: &str) -> bool {
    let owner = owner.to_ascii_lowercase();
    let bundle = bundle.to_ascii_lowercase();
    owner.contains(token) || bundle.contains(token)
}

fn is_chrome(owner: &str, bundle: &str) -> bool {
    const TOKENS: &[&str] = &[
        "com.apple.dock",
        "dock",
        "程序坞",
        "controlcenter",
        "control center",
        "notificationcenter",
        "notification center",
        "screencaptureui",
        "windowmanager",
        "window manager",
        "systemuiserver",
        "wallpaper",
    ];
    TOKENS
        .iter()
        .any(|token| contains_token(owner, bundle, token))
}

fn is_quicklook(owner: &str, bundle: &str) -> bool {
    contains_token(owner, bundle, "quicklook") || contains_token(owner, bundle, "quick look")
}

fn is_finder(owner: &str, bundle: &str) -> bool {
    owner.eq_ignore_ascii_case("Finder") || bundle.eq_ignore_ascii_case("com.apple.finder")
}

fn intersects_host(x: f64, y: f64, w: f64, h: f64, host: &BoundDisplay) -> bool {
    let left = host.logical_x;
    let top = host.logical_y;
    let right = left + host.screen_w;
    let bottom = top + host.screen_h;
    x < right && x + w > left && y < bottom && y + h > top
}

fn is_bottom_dock(y: f64, h: f64, host: &BoundDisplay) -> bool {
    let bottom = y + h;
    let screen_bottom = host.logical_y + host.screen_h;
    let near_bottom = (screen_bottom - bottom).abs() <= 80.0;
    let lower = y + h * 0.5 >= host.logical_y + host.screen_h * 0.55;
    near_bottom && lower
}

fn dock_ok(rect: (f64, f64, f64, f64), host: &BoundDisplay) -> bool {
    let (x, y, w, h) = rect;
    w >= 40.0
        && h >= 20.0
        && x.is_finite()
        && y.is_finite()
        && intersects_host(x, y, w, h, host)
        && y + h * 0.5 >= host.logical_y + host.screen_h * 0.5
        && is_bottom_dock(y, h, host)
}

fn choose_core_rect(
    rect: CGRect,
    primary_h: f64,
    host: &BoundDisplay,
) -> Option<(f64, f64, f64, f64)> {
    let w = rect.size.width;
    let h = rect.size.height;
    let raw = (rect.origin.x, rect.origin.y, w, h);
    let flipped = (rect.origin.x, primary_h - rect.origin.y - h, w, h);
    let raw_ok = dock_ok(raw, host);
    let flip_ok = dock_ok(flipped, host);
    match (raw_ok, flip_ok) {
        (true, false) => Some(raw),
        (false, true) => Some(flipped),
        (true, true) => {
            let host_bottom = host.logical_y + host.screen_h;
            let raw_dist = (host_bottom - (raw.1 + raw.3)).abs();
            let flip_dist = (host_bottom - (flipped.1 + flipped.3)).abs();
            if flip_dist < raw_dist {
                Some(flipped)
            } else {
                Some(raw)
            }
        }
        (false, false) => None,
    }
}

fn core_dock_rect(host: &BoundDisplay) -> Option<(f64, f64, f64, f64)> {
    unsafe {
        let rect_sym = dlsym(
            -2isize as *mut c_void,
            b"CoreDockGetRect\0".as_ptr() as *const c_char,
        );
        let ori_sym = dlsym(
            -2isize as *mut c_void,
            b"CoreDockGetOrientationAndPinning\0".as_ptr() as *const c_char,
        );
        if rect_sym.is_null() || ori_sym.is_null() {
            return None;
        }
        let get_rect: DockRectFn = std::mem::transmute(rect_sym);
        let get_ori: DockOriFn = std::mem::transmute(ori_sym);
        let mut orientation = 0i32;
        let mut pinning = 0i32;
        get_ori(&mut orientation, &mut pinning);
        if orientation != 2 {
            return None;
        }
        let mut rect = CGRect::default();
        get_rect(&mut rect);
        let primary_h = CGDisplay::main().bounds().size.height;
        choose_core_rect(rect, primary_h, host)
    }
}

fn estimated_width(tiles: f64, tile: f64, screen_w: f64) -> f64 {
    let tiles = if tiles.is_finite() && tiles >= 1.0 {
        tiles
    } else {
        1.0
    };
    let tile = if tile.is_finite() && tile > 0.0 {
        tile
    } else {
        48.0
    };
    let raw = tiles * (tile + 6.4) + 14.0 + 22.0;
    let max_w = (screen_w - 40.0).max(64.0);
    let min_w = 340.0_f64.min(max_w);
    raw.clamp(min_w, max_w)
}

fn local_dock(
    global: (f64, f64, f64, f64),
    host: &BoundDisplay,
    estimated: bool,
) -> Option<crate::snow::SnowDockDto> {
    let (x, y) = macos_local(global.0, global.1, host.logical_x, host.logical_y);
    dock_surface(x, y, global.2, global.3, 8.0, estimated)
}

struct RawSurface {
    id: u64,
    layer: i32,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    global_y: f64,
    owner: String,
    bundle: String,
    regular: bool,
}

fn native_fullscreen(
    raw: &RawSurface,
    host: &BoundDisplay,
    auto_hide: bool,
    dock_on_screen: bool,
    menu_bar: bool,
    keep: bool,
) -> bool {
    if raw.w < host.screen_w * 0.99 {
        return false;
    }
    let host_bottom = host.logical_y + host.screen_h;
    if raw.global_y + raw.h < host_bottom - 2.0 {
        return false;
    }
    let notch = (host.screen_h * 0.055).max(56.0);
    if raw.global_y - host.logical_y > notch {
        return false;
    }
    raw.h >= host.screen_h * 0.99 || !auto_hide || !dock_on_screen || !menu_bar || keep
}

pub fn logical_origin(phys_x: f64, phys_y: f64, scale: f64) -> (f64, f64) {
    if let Ok(displays) = CGDisplay::active_displays() {
        for id in displays {
            let display = CGDisplay::new(id);
            let bounds = display.bounds();
            if bounds.size.width <= 0.0 || bounds.size.height <= 0.0 {
                continue;
            }
            let px_scale = display.pixels_wide() as f64 / bounds.size.width;
            if !px_scale.is_finite() || px_scale <= 0.0 {
                continue;
            }
            let ox = bounds.origin.x * px_scale;
            let oy = bounds.origin.y * px_scale;
            if (ox - phys_x).abs() < 1.5 && (oy - phys_y).abs() < 1.5 {
                return (bounds.origin.x, bounds.origin.y);
            }
        }
    }
    let scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    (phys_x / scale, phys_y / scale)
}

pub fn capture(host: &BoundDisplay, keep_fullscreen: bool) -> PlatformSample {
    let _pool = AutoreleasePool::new();
    let Some(info) = copy_window_info(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
        kCGNullWindowID,
    ) else {
        return PlatformSample::default();
    };

    let our_pid = std::process::id();
    let auto_hide = pref_bool("autohide");
    let mut apps: HashMap<i32, (bool, bool, String)> = HashMap::new();
    let mut raws: Vec<RawSurface> = Vec::new();
    let mut menu_bar = false;
    let mut layer_dock: Option<(f64, f64, f64, f64)> = None;

    let mut index = 0isize;
    let count = info.len();
    let mut budget = crate::snow::ScanBudget::default();
    while index < count {
        if budget.should_stop() || !budget.begin_item() {
            break;
        }
        let item = match info.get(index) {
            Some(item) => *item,
            None => break,
        };
        index += 1;
        if item.is_null() {
            continue;
        }
        let dict = unsafe { CFDictionary::wrap_under_get_rule(item as CFDictionaryRef) };
        let layer = dict_f64(&dict, unsafe { kCGWindowLayer }).unwrap_or(0.0) as i32;
        let pid_n = dict_f64(&dict, unsafe { kCGWindowOwnerPID }).unwrap_or(0.0);
        if !pid_n.is_finite() || pid_n < 0.0 || pid_n > u32::MAX as f64 {
            continue;
        }
        let pid = pid_n as u32;
        if pid == our_pid {
            continue;
        }
        let onscreen = dict_bool(&dict, unsafe { kCGWindowIsOnscreen }).unwrap_or(true);
        if !onscreen {
            continue;
        }
        if dict_f64(&dict, unsafe { kCGWindowStoreType }).unwrap_or(2.0) == 0.0 {
            continue;
        }
        let alpha = dict_f64(&dict, unsafe { kCGWindowAlpha }).unwrap_or(1.0);
        if !alpha.is_finite() || alpha < 0.05 {
            continue;
        }
        let Some(bounds) = dict_rect(&dict, unsafe { kCGWindowBounds }) else {
            continue;
        };
        let w = bounds.size.width;
        let h = bounds.size.height;
        if !w.is_finite() || !h.is_finite() || w < 80.0 || h < 40.0 {
            continue;
        }
        if !intersects_host(bounds.origin.x, bounds.origin.y, w, h, host) {
            continue;
        }
        let owner = dict_string(&dict, unsafe { kCGWindowOwnerName });
        if layer == 24
            && alpha >= 0.5
            && owner.eq_ignore_ascii_case("Window Server")
            && bounds.origin.y <= host.logical_y + 2.0
        {
            menu_bar = true;
            continue;
        }
        if layer == 20 {
            let candidate = (bounds.origin.x, bounds.origin.y, w, h);
            if dock_ok(candidate, host) {
                layer_dock = Some(match layer_dock {
                    Some(prev) if prev.2 * prev.3 >= candidate.2 * candidate.3 => prev,
                    _ => candidate,
                });
            }
            continue;
        }

        let (alive, regular, bundle) = if pid == 0 {
            (false, false, String::new())
        } else {
            apps.entry(pid as i32)
                .or_insert_with(|| app_info(pid as i32))
                .clone()
        };
        if !alive {
            continue;
        }
        let id = dict_f64(&dict, unsafe { kCGWindowNumber }).unwrap_or(0.0);
        let (x, y) = macos_local(
            bounds.origin.x,
            bounds.origin.y,
            host.logical_x,
            host.logical_y,
        );
        raws.push(RawSurface {
            id: if id.is_finite() && id >= 0.0 {
                id as u64
            } else {
                0
            },
            layer,
            x,
            y,
            w,
            h,
            global_y: bounds.origin.y,
            owner,
            bundle,
            regular,
        });
        if budget.should_stop() {
            break;
        }
    }

    let visible = core_dock_rect(host).or(layer_dock);
    let dock_on_screen = visible.is_some();
    let dock = if let Some(rect) = visible {
        local_dock(rect, host, false)
    } else if !auto_hide && host.bottom_reserved >= 8.0 {
        let tile = pref_f64("tilesize").unwrap_or(48.0);
        let tiles = pref_count("persistent-apps");
        let width = estimated_width(tiles, tile, host.screen_w);
        let glass_x = (host.screen_w - width) / 2.0;
        let glass_y = host.screen_h - host.bottom_reserved;
        dock_surface(glass_x, glass_y, width, host.bottom_reserved, 8.0, true)
    } else {
        None
    };

    let mut windows = Vec::new();
    let mut occluders = Vec::new();
    let mut fullscreen = false;
    for raw in &raws {
        if is_chrome(&raw.owner, &raw.bundle) {
            continue;
        }
        let finder_desktop = is_finder(&raw.owner, &raw.bundle) && raw.layer != 0;
        if !finder_desktop
            && native_fullscreen(
                raw,
                host,
                auto_hide,
                dock_on_screen,
                menu_bar,
                keep_fullscreen,
            )
        {
            fullscreen = true;
        }
        let quick = is_quicklook(&raw.owner, &raw.bundle) || (1..=19).contains(&raw.layer);
        let maximized = raw.w >= host.screen_w * 0.92 && raw.h >= host.screen_h * 0.85;
        if quick || (raw.layer == 0 && raw.regular && maximized) {
            if budget.accept_occluder() {
                occluders.push(SnowOccluderDto {
                    z_order: occluders.len() as u32,
                    x: raw.x,
                    y: raw.y,
                    w: raw.w,
                    h: raw.h,
                });
            }
        } else if raw.layer == 0 && raw.regular && budget.accept_window() {
            windows.push(SnowWindowDto {
                id: raw.id,
                x: raw.x,
                y: raw.y,
                w: raw.w,
                h: raw.h,
            });
        }
        if budget.surfaces_full() && fullscreen {
            break;
        }
    }

    let (windows, occluders) = crate::snow::cap_surfaces(windows, occluders);
    PlatformSample {
        windows,
        occluders,
        dock,
        fullscreen,
        battery_saver: low_power(),
        front_pid: front_pid(),
    }
}

fn window_on_main_thread(ns: *mut c_void) -> bool {
    !ns.is_null() && unsafe { libc::pthread_main_np() == 1 }
}

pub fn set_overlay_passthrough(ns: *mut c_void, ignore_mouse: bool) -> bool {
    if !window_on_main_thread(ns) {
        return false;
    }
    msg_set_i8(
        ns,
        sel(c"setIgnoresMouseEvents:"),
        if ignore_mouse { 1 } else { 0 },
    );
    msg_set_i8(ns, sel(c"setHidesOnDeactivate:"), 0);
    msg_set_usize(ns, sel(c"setCollectionBehavior:"), 1 | 16 | 64 | 256);
    msg_set_usize(ns, sel(c"setSharingType:"), 0);
    (msg_i8(ns, sel(c"ignoresMouseEvents")) != 0) == ignore_mouse
}

pub fn present_overlay(ns: *mut c_void) -> bool {
    if !window_on_main_thread(ns) {
        return false;
    }
    msg_set_isize(ns, sel(c"setLevel:"), 3);
    msg_void(ns, sel(c"orderFrontRegardless"));
    msg_void(ns, sel(c"resignKeyWindow"));
    msg_i8(ns, sel(c"isVisible")) != 0
}

pub fn window_number(ns: *mut c_void) -> isize {
    if window_on_main_thread(ns) {
        msg_isize(ns, sel(c"windowNumber"))
    } else {
        0
    }
}

pub fn order_above(ns: *mut c_void, relative_number: isize) {
    if relative_number > 0 && window_on_main_thread(ns) {
        msg_order(ns, sel(c"orderWindow:relativeTo:"), 1, relative_number);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn low_power_selector_returns_false_when_unimplemented() {
        assert!(!low_power_from_selector(false, 1));
        assert!(!low_power_from_selector(true, 0));
        assert!(low_power_from_selector(true, 1));
    }
}
