// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! macOS 飘雪表面采集。窗口列表只用屏幕上的几何与所有者，Dock 矩形弱符号加载。

use std::collections::HashMap;
use std::ffi::{c_char, c_void, CStr};

use core_foundation::array::CFArray;
use core_foundation::base::{CFType, CFTypeRef, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::string::{CFString, CFStringRef};
use core_graphics::display::CGDisplay;
use core_graphics::geometry::{CGPoint, CGRect, CGSize};
use core_graphics::window::{
    copy_window_info, create_description_from_array, create_window_list, kCGNullWindowID,
    kCGWindowAlpha, kCGWindowBounds, kCGWindowIsOnscreen,
    kCGWindowLayer, kCGWindowListExcludeDesktopElements, kCGWindowListOptionOnScreenOnly,
    kCGWindowNumber, kCGWindowOwnerName, kCGWindowOwnerPID, kCGWindowStoreType,
};

use crate::snow::{
    dock_surface, macos_local, BoundDisplay, DockSide, Foreground, PlatformSample, ScanBudget,
    SurfaceList,
};

#[cfg(target_arch = "aarch64")]
pub(crate) type ObjcBool = bool;
#[cfg(not(target_arch = "aarch64"))]
pub(crate) type ObjcBool = std::ffi::c_schar;

#[cfg(target_arch = "aarch64")]
const OBJC_YES: ObjcBool = true;
#[cfg(not(target_arch = "aarch64"))]
const OBJC_YES: ObjcBool = 1;
#[cfg(target_arch = "aarch64")]
const OBJC_NO: ObjcBool = false;
#[cfg(not(target_arch = "aarch64"))]
const OBJC_NO: ObjcBool = 0;

#[link(name = "objc", kind = "dylib")]
extern "C" {
    fn objc_getClass(name: *const c_char) -> *mut c_void;
    fn sel_registerName(name: *const c_char) -> *mut c_void;
    fn objc_msgSend();
    #[cfg(target_arch = "x86_64")]
    fn objc_msgSend_stret();
    #[cfg(test)]
    fn class_getInstanceMethod(class: *mut c_void, selector: *mut c_void) -> *mut c_void;
    #[cfg(test)]
    fn method_getTypeEncoding(method: *mut c_void) -> *const c_char;
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGWindowLevelForKey(key: i32) -> i32;
    fn CGSessionCopyCurrentDictionary() -> CFDictionaryRef;
    fn CGGetActiveDisplayList(max_displays: u32, displays: *mut u32, count: *mut u32) -> i32;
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
type MsgBool = unsafe extern "C" fn(*mut c_void, *mut c_void) -> ObjcBool;
type MsgBoolArg = unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void) -> ObjcBool;
type MsgI32 = unsafe extern "C" fn(*mut c_void, *mut c_void) -> i32;
type MsgIsize = unsafe extern "C" fn(*mut c_void, *mut c_void) -> isize;
type MsgPtr = unsafe extern "C" fn(*mut c_void, *mut c_void) -> *const c_char;
type MsgSetBool = unsafe extern "C" fn(*mut c_void, *mut c_void, ObjcBool);
type MsgSetUsize = unsafe extern "C" fn(*mut c_void, *mut c_void, usize);
type MsgSetIsize = unsafe extern "C" fn(*mut c_void, *mut c_void, isize);
type MsgSetId = unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void);
type MsgSetFrame = unsafe extern "C" fn(*mut c_void, *mut c_void, CGRect, ObjcBool);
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

fn msg_bool(recv: *mut c_void, selector: *mut c_void) -> ObjcBool {
    if recv.is_null() {
        return OBJC_NO;
    }
    unsafe {
        let f: MsgBool = std::mem::transmute(objc_msgSend as *const ());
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

fn msg_set_bool(recv: *mut c_void, selector: *mut c_void, value: ObjcBool) {
    if recv.is_null() {
        return;
    }
    unsafe {
        let f: MsgSetBool = std::mem::transmute(objc_msgSend as *const ());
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

fn msg_bool_arg(recv: *mut c_void, selector: *mut c_void, arg: *mut c_void) -> bool {
    if recv.is_null() || arg.is_null() {
        return false;
    }
    unsafe {
        let f: MsgBoolArg = std::mem::transmute(objc_msgSend as *const ());
        f(recv, selector, arg) != OBJC_NO
    }
}

fn responds_to(recv: *mut c_void, selector: *mut c_void) -> bool {
    msg_bool_arg(recv, sel(c"respondsToSelector:"), selector)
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
    let terminated = msg_bool(app, sel(c"isTerminated")) != OBJC_NO;
    let hidden = msg_bool(app, sel(c"isHidden")) != OBJC_NO;
    let alive = !terminated && !hidden;
    let regular = alive && msg_isize(app, sel(c"activationPolicy")) == 0;
    let bundle = ns_to_string(msg_id(app, sel(c"bundleIdentifier")));
    (alive, regular, bundle)
}

pub(crate) fn foreground() -> Foreground {
    let _pool = AutoreleasePool::new();
    let workspace = msg_id(cls(c"NSWorkspace"), sel(c"sharedWorkspace"));
    let app = msg_id(workspace, sel(c"frontmostApplication"));
    Foreground {
        pid: msg_i32(app, sel(c"processIdentifier")).max(0) as u32,
        window: 0,
    }
}

fn reduced_motion() -> bool {
    let workspace = msg_id(cls(c"NSWorkspace"), sel(c"sharedWorkspace"));
    let selector = sel(c"accessibilityDisplayShouldReduceMotion");
    responds_to(workspace, selector) && msg_bool(workspace, selector) != OBJC_NO
}

fn low_power_from_selector(responds: bool, enabled_flag: ObjcBool) -> bool {
    responds && enabled_flag != OBJC_NO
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
    low_power_from_selector(true, msg_bool(info, selector))
}

pub(crate) fn trail_session_locked() -> bool {
    let session = unsafe { CGSessionCopyCurrentDictionary() };
    if session.is_null() {
        return true;
    }
    let session = unsafe { CFDictionary::wrap_under_create_rule(session) };
    !trail_session_open(&session)
}

fn trail_session_open(session: &CFDictionary) -> bool {
    // CGSession.h and the live dictionary can spell LoginDone differently.
    // Require affirmative login proof, not just the absence of a lock key.
    // A false or malformed value under either spelling always wins.
    let flag = |name| -> Option<bool> {
        let key = CFString::new(name);
        let Some(ptr) = dict_ptr(session, key.as_concrete_TypeRef()) else { return None };
        let value = unsafe { CFType::wrap_under_get_rule(ptr as CFTypeRef) };
        if value.instance_of::<CFBoolean>() {
            return value.downcast_into::<CFBoolean>().map(bool::from);
        }
        // Older sessions may bridge booleans as CFNumber. Do not accept
        // arbitrary truthy values as evidence that login completed.
        match value.downcast_into::<CFNumber>()?.to_f64()? {
            0.0 => Some(false),
            1.0 => Some(true),
            _ => None,
        }
    };
    if flag("kCGSSessionOnConsoleKey") != Some(true) {
        return false;
    }
    let locked = CFString::new("CGSSessionScreenIsLocked");
    if dict_ptr(session, locked.as_concrete_TypeRef()).is_some()
        && flag("CGSSessionScreenIsLocked") != Some(false)
    {
        return false;
    }
    let mut confirmed = false;
    for name in ["kCGSessionLoginDoneKey", "kCGSSessionLoginDoneKey"] {
        if dict_ptr(session, CFString::new(name).as_concrete_TypeRef()).is_some() {
            if flag(name) != Some(true) {
                return false;
            }
            confirmed = true;
        }
    }
    confirmed
}

const TRAIL_WINDOWS: u32 = kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements;
const MAX_TRAIL_WINDOWS_ON_DISPLAY: usize = 24;

fn trail_bounds(rect: CGRect) -> Option<Rect> {
    let (x, y, w, h) = (rect.origin.x, rect.origin.y, rect.size.width, rect.size.height);
    ([x, y, w, h, x + w, y + h].into_iter().all(f64::is_finite) && w > 0.0 && h > 0.0)
        .then_some((x, y, w, h))
}

fn target_display_bounds(host: &BoundDisplay) -> Option<Rect> {
    let mut displays = [0; 32];
    let mut count = 0;
    let result = unsafe { CGGetActiveDisplayList(displays.len() as u32, displays.as_mut_ptr(), &mut count) };
    if result != 0 || count as usize >= displays.len() {
        return None;
    }
    let mut target = None;
    for &id in &displays[..count as usize] {
        if id == 0 {
            return None;
        }
        let display = CGDisplay::new(id);
        let (x, y, w, h) = trail_bounds(display.bounds())?;
        if [(x, host.logical_x), (y, host.logical_y), (w, host.screen_w), (h, host.screen_h)]
            .into_iter().all(|(native, expected)| (native - expected).abs() < 1.0)
        {
            if display.is_asleep() {
                return None;
            }
            target = Some((x, y, w, h));
        }
    }
    target
}

pub(crate) fn trail_fullscreen(host: &BoundDisplay) -> bool {
    let Some(target) = target_display_bounds(host) else {
        return true;
    };
    let Some(ids) = create_window_list(TRAIL_WINDOWS, kCGNullWindowID) else {
        return true;
    };
    if ids.is_empty() {
        return false;
    }
    if ids.len() as usize > crate::snow::MAX_SCANNED_WINDOWS {
        return true;
    }
    let Some(info) = create_description_from_array(ids.clone()) else {
        return true;
    };
    trail_windows_blocked(target, ids.iter().map(|id| *id), &info.into_untyped())
}

// The system Dock can expose a display-sized layer-20 backing
// window even when no app is fullscreen. Validate its executable against the
// read-only system volume; neither a localized owner name nor a bundle ID is
// an identity check. Unknown processes and other layers remain protected.
fn system_dock(pid: i32) -> bool {
    let mut path = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    let len = unsafe { libc::proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) };
    len > 0 && CStr::from_bytes_until_nul(&path).is_ok_and(|name| {
        name == c"/System/Library/CoreServices/Dock.app/Contents/MacOS/Dock"
    })
}

fn trail_cover_blocks(layer: f64, owner: f64, is_dock: impl FnOnce(i32) -> bool) -> bool {
    layer != 20.0 || !is_dock(owner as i32)
}

fn trail_windows_blocked(
    (left, top, width, height): Rect,
    ids: impl ExactSizeIterator<Item = u32>,
    info: &CFArray,
) -> bool {
    if ids.len() > crate::snow::MAX_SCANNED_WINDOWS || ids.len() != info.len() as usize {
        return true;
    }
    let mut candidates = 0;
    let our_pid = f64::from(std::process::id());
    let trail_layer = f64::from(overlay_level());
    for (id, item) in ids.zip(info.iter()) {
        if item.is_null() || id == kCGNullWindowID {
            return true;
        }
        let raw = unsafe { CFType::wrap_under_get_rule(*item as CFTypeRef) };
        let Some(dict) = raw.downcast_into::<CFDictionary>() else {
            return true;
        };
        if dict_f64(&dict, unsafe { kCGWindowNumber }) != Some(f64::from(id)) {
            return true;
        }
        let Some((x, y, w, h)) = dict_rect(&dict, unsafe { kCGWindowBounds }).and_then(trail_bounds) else {
            return true;
        };
        if x >= left + width || x + w <= left || y >= top + height || y + h <= top {
            continue;
        }
        let Some(layer) = dict_f64(&dict, unsafe { kCGWindowLayer }).filter(|&value| {
            (f64::from(i32::MIN)..=f64::from(i32::MAX)).contains(&value) && value.fract() == 0.0
        }) else {
            return true;
        };
        let Some(owner) = dict_f64(&dict, unsafe { kCGWindowOwnerPID }).filter(|&value| {
            (1.0..=f64::from(i32::MAX)).contains(&value) && value.fract() == 0.0
        }) else {
            return true;
        };
        if layer < 0.0 || (owner == our_pid && layer == trail_layer) {
            continue;
        }
        let Some(alpha) = dict_f64(&dict, unsafe { kCGWindowAlpha }).filter(|value| (0.0..=1.0).contains(value)) else {
            return true;
        };
        if alpha == 0.0 {
            continue;
        }
        let covers_target = x <= left + 2.0 && y <= top + 2.0
            && x + w >= left + width - 2.0 && y + h >= top + height - 2.0;
        // High-layer system chrome that cannot cover the screen doesn't consume the app budget.
        if layer <= 19.0 {
            candidates += 1;
        }
        if candidates > MAX_TRAIL_WINDOWS_ON_DISPLAY
            || (covers_target && trail_cover_blocks(layer, owner, system_dock))
        {
            return true;
        }
    }
    false
}

pub(crate) fn trail_environment() -> PlatformSample {
    let _pool = AutoreleasePool::new();
    PlatformSample {
        reduced_motion: reduced_motion(),
        battery_saver: low_power(),
        ..PlatformSample::default()
    }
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
    matches!(
        owner.to_ascii_lowercase().as_str(),
        "dock"
            | "程序坞"
            | "controlcenter"
            | "control center"
            | "notificationcenter"
            | "notification center"
            | "screencaptureui"
            | "windowmanager"
            | "window manager"
            | "systemuiserver"
            | "wallpaper"
    ) || bundle
        .to_ascii_lowercase()
        .strip_prefix("com.apple.")
        .is_some_and(|name| {
            [
                "dock",
                "controlcenter",
                "notificationcenter",
                "screencaptureui",
                "windowmanager",
                "systemuiserver",
                "wallpaper",
            ]
            .iter()
            .any(|prefix| name.starts_with(prefix))
        })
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

type Rect = (f64, f64, f64, f64);

fn dock_ok(rect: Rect, side: DockSide, host: &BoundDisplay) -> bool {
    let (x, y, w, h) = rect;
    if ![x, y, w, h].into_iter().all(f64::is_finite) || !intersects_host(x, y, w, h, host) {
        return false;
    }
    let (length, thickness, cross_screen, gap) = match side {
        DockSide::Bottom => (
            w,
            h,
            host.screen_h,
            host.logical_y + host.screen_h - (y + h),
        ),
        DockSide::Left => (h, w, host.screen_w, x - host.logical_x),
        DockSide::Right => (
            h,
            w,
            host.screen_w,
            host.logical_x + host.screen_w - (x + w),
        ),
        DockSide::Top => (w, h, host.screen_h, y - host.logical_y),
    };
    length >= 40.0
        && thickness >= 8.0
        && thickness <= cross_screen * 0.25
        && gap.abs() <= 80.0
        && thickness + gap.min(0.0) >= 8.0
}

fn dock_side() -> DockSide {
    let orientation = pref_value("orientation")
        .and_then(|value| value.downcast_into::<CFString>())
        .map(|value| value.to_string());
    match orientation.as_deref() {
        Some("left") => DockSide::Left,
        Some("right") => DockSide::Right,
        Some("top") => DockSide::Top,
        _ => DockSide::Bottom,
    }
}

fn choose_core_rect(
    rect: CGRect,
    primary_h: f64,
    host: &BoundDisplay,
    side: DockSide,
) -> Option<Rect> {
    let w = rect.size.width;
    let h = rect.size.height;
    let raw = (rect.origin.x, rect.origin.y, w, h);
    let flipped = (rect.origin.x, primary_h - rect.origin.y - h, w, h);
    let raw_ok = dock_ok(raw, side, host);
    let flip_ok = dock_ok(flipped, side, host);
    match (raw_ok, flip_ok) {
        (true, false) => Some(raw),
        (false, true) => Some(flipped),
        (true, true) => {
            if side != DockSide::Bottom {
                return Some(raw);
            }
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

fn core_dock_rect(host: &BoundDisplay) -> Option<(Rect, DockSide)> {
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
        let side = match orientation {
            0 => DockSide::Left,
            1 => DockSide::Right,
            2 => DockSide::Bottom,
            _ => return None,
        };
        let mut rect = CGRect::default();
        get_rect(&mut rect);
        let primary_h = CGDisplay::main().bounds().size.height;
        choose_core_rect(rect, primary_h, host, side).map(|rect| (rect, side))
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
    global: Rect,
    host: &BoundDisplay,
    side: DockSide,
) -> Option<crate::snow::SnowDockDto> {
    let (x, y) = macos_local(global.0, global.1, host.logical_x, host.logical_y);
    dock_surface((x, y, global.2, global.3), side, host.screen_h, 16.0)
}

fn estimate_dock(host: &BoundDisplay, side: DockSide) -> Option<crate::snow::SnowDockDto> {
    let (screen_len, thickness) = match side {
        DockSide::Left => (host.screen_h, host.left_reserved),
        DockSide::Right => (host.screen_h, host.right_reserved),
        DockSide::Bottom => (host.screen_w, host.bottom_reserved),
        DockSide::Top => return None,
    };
    if thickness < 8.0 {
        return None;
    }
    let tile = pref_f64("tilesize").unwrap_or(48.0);
    let tiles = pref_count("persistent-apps");
    let len = estimated_width(tiles, tile, screen_len);
    let start = (screen_len - len) / 2.0;
    let rect = match side {
        DockSide::Left => (0.0, start, thickness, len),
        DockSide::Right => (host.screen_w - thickness, start, thickness, len),
        _ => (start, host.screen_h - thickness, len, thickness),
    };
    dock_surface(rect, side, host.screen_h, 16.0)
}

struct RawSurface {
    opaque: bool,
    pid: u32,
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

fn is_menu_bar(layer: i32, rect: Rect, alpha: f64, owner: &str, host: &BoundDisplay) -> bool {
    let (x, y, w, h) = rect;
    layer == 24
        && w >= 80.0
        && (16.0..=64.0).contains(&h)
        && alpha >= 0.5
        && owner.eq_ignore_ascii_case("Window Server")
        && (y - host.logical_y).abs() <= 2.0
        && intersects_host(x, y, w, h, host)
}

enum SurfaceKind {
    MenuBar,
    Dock,
    Window,
    Ignore,
}

fn surface_kind(
    layer: i32,
    rect: Rect,
    alpha: f64,
    owner: &str,
    host: &BoundDisplay,
) -> SurfaceKind {
    let (x, y, w, h) = rect;
    if ![x, y, w, h].into_iter().all(f64::is_finite) || !intersects_host(x, y, w, h, host) {
        return SurfaceKind::Ignore;
    }
    match layer {
        24 if is_menu_bar(layer, rect, alpha, owner, host) => SurfaceKind::MenuBar,
        20 => SurfaceKind::Dock,
        0..=19 if w >= 80.0 && h >= 40.0 => SurfaceKind::Window,
        _ => SurfaceKind::Ignore,
    }
}

fn native_fullscreen(raw: &RawSurface, host: &BoundDisplay, menu_bar: bool) -> bool {
    if !(0..=19).contains(&raw.layer) || (raw.layer != 0 && is_finder(&raw.owner, &raw.bundle)) {
        return false;
    }
    // Even with a hidden menu, a maximized window that starts at the work area is not fullscreen.
    let covers_screen = raw.x <= 2.0
        && raw.x + raw.w >= host.screen_w - 2.0
        && raw.w >= host.screen_w - 2.0
        && raw.global_y <= host.logical_y + 2.0
        && raw.y + raw.h >= host.screen_h - 2.0;
    covers_screen && (!menu_bar || raw.h >= host.screen_h - 2.0)
}

pub fn logical_origin(phys_x: f64, phys_y: f64, scale: f64) -> (f64, f64) {
    if let Ok(displays) = CGDisplay::active_displays() {
        for id in displays {
            let display = CGDisplay::new(id);
            let bounds = display.bounds();
            if bounds.size.width <= 0.0 || bounds.size.height <= 0.0 {
                continue;
            }
            // The crate's owned mode wraps CopyDisplayMode and drops via CGDisplayModeRelease.
            let Some(mode) = display.display_mode() else {
                continue;
            };
            let sx = mode.pixel_width() as f64 / bounds.size.width;
            let sy = mode.pixel_height() as f64 / bounds.size.height;
            let ox = bounds.origin.x * sx;
            let oy = bounds.origin.y * sy;
            if (sx - scale).abs() < 0.01
                && (sy - scale).abs() < 0.01
                && (ox - phys_x).abs() < 1.5
                && (oy - phys_y).abs() < 1.5
            {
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

/// One WindowServer geometry record, not an AX observer or a screen capture.
pub(crate) fn live_frame(
    host: &BoundDisplay, focus: Foreground, expected: Foreground,
) -> Option<crate::snow::SnowRect> {
    let _pool = AutoreleasePool::new();
    if foreground().pid != focus.pid {
        return None;
    }
    let id = u32::try_from(expected.window).ok()?;
    let info = copy_window_info(core_graphics::window::kCGWindowListOptionIncludingWindow, id)?;
    if info.len() != 1 {
        return None;
    }
    let item = *info.get(0)?;
    if item.is_null() {
        return None;
    }
    let dict = unsafe { CFDictionary::wrap_under_get_rule(item as CFDictionaryRef) };
    if dict_f64(&dict, unsafe { kCGWindowNumber })? != f64::from(id)
        || dict_f64(&dict, unsafe { kCGWindowOwnerPID })? != f64::from(expected.pid)
        || dict_f64(&dict, unsafe { kCGWindowLayer })? != 0.0
        || !dict_bool(&dict, unsafe { kCGWindowIsOnscreen })?
        || dict_f64(&dict, unsafe { kCGWindowAlpha })? < 0.05
    {
        return None;
    }
    let rect = dict_rect(&dict, unsafe { kCGWindowBounds })?;
    let (x, y) = macos_local(rect.origin.x, rect.origin.y, host.logical_x, host.logical_y);
    Some(crate::snow::SnowRect { x, y, w: rect.size.width, h: rect.size.height })
}

pub fn capture(host: &BoundDisplay) -> PlatformSample {
    let _pool = AutoreleasePool::new();
    let mut front = foreground();
    let battery_saver = low_power();
    let reduced_motion = reduced_motion();
    let Some(info) = copy_window_info(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
        kCGNullWindowID,
    ) else {
        return PlatformSample {
            battery_saver,
            reduced_motion,
            foreground: front,
            ..PlatformSample::default()
        };
    };

    let our_pid = std::process::id();
    let auto_hide = pref_bool("autohide");
    let dock_side = dock_side();
    let mut apps: HashMap<i32, (bool, bool, String)> = HashMap::new();
    let mut raws: Vec<RawSurface> = Vec::new();
    let mut menu_bar = false;
    let mut layer_dock: Option<Rect> = None;
    let mut layer_dock_pid = 0;

    let mut index = 0isize;
    let count = info.len();
    let mut budget = ScanBudget::default();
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
        let onscreen = dict_bool(&dict, unsafe { kCGWindowIsOnscreen }).unwrap_or(true);
        if !onscreen {
            continue;
        }
        let reported_alpha = dict_f64(&dict, unsafe { kCGWindowAlpha });
        let alpha = reported_alpha.unwrap_or(1.0);
        if !alpha.is_finite() || alpha < 0.05 {
            continue;
        }
        let Some(bounds) = dict_rect(&dict, unsafe { kCGWindowBounds }) else {
            continue;
        };
        let w = bounds.size.width;
        let h = bounds.size.height;
        let rect = (bounds.origin.x, bounds.origin.y, w, h);
        if front.window == 0 && front.pid == pid && layer == 0 && w >= 80.0 && h >= 40.0 {
            front.window = dict_f64(&dict, unsafe { kCGWindowNumber }).unwrap_or(0.0) as u64;
        }
        let menu_owner = if layer == 24 {
            dict_string(&dict, unsafe { kCGWindowOwnerName })
        } else {
            String::new()
        };
        match surface_kind(layer, rect, alpha, &menu_owner, host) {
            SurfaceKind::MenuBar => {
                menu_bar = true;
                continue;
            }
            SurfaceKind::Dock => {
                if dock_ok(rect, dock_side, host) {
                    layer_dock = Some(match layer_dock {
                        Some(prev) if prev.2 * prev.3 >= w * h => prev,
                        _ => { layer_dock_pid = pid; rect },
                    });
                }
                continue;
            }
            SurfaceKind::Ignore => continue,
            SurfaceKind::Window => {}
        }
        if dict_f64(&dict, unsafe { kCGWindowStoreType }).unwrap_or(2.0) == 0.0 {
            continue;
        }
        let id = dict_f64(&dict, unsafe { kCGWindowNumber }).unwrap_or(0.0) as u64;
        if pid == our_pid {
            continue;
        }
        let owner = dict_string(&dict, unsafe { kCGWindowOwnerName });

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
        let (x, y) = macos_local(
            bounds.origin.x,
            bounds.origin.y,
            host.logical_x,
            host.logical_y,
        );
        raws.push(RawSurface {
            opaque: reported_alpha.is_some() && (0.99..=1.0).contains(&alpha),
            pid,
            id,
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
    }

    let core = core_dock_rect(host);
    let measured = core
        .or_else(|| layer_dock.map(|rect| (rect, dock_side)))
        .and_then(|(rect, side)| local_dock(rect, host, side));
    let measured_bank = measured.is_some() && !auto_hide && index == count && front.pid != 0
        && (core.is_some() || (layer_dock_pid > 0 && layer_dock_pid <= i32::MAX as u32
            && app_info(layer_dock_pid as i32).2 == "com.apple.dock"));
    let dock = measured.or_else(|| {
            (!auto_hide)
                .then(|| estimate_dock(host, dock_side))
                .flatten()
        });

    PlatformSample {
        measured_bank,
        dock,
        battery_saver,
        reduced_motion,
        foreground: front,
        ..sample_surfaces(&raws, host, menu_bar)
    }
}

// CGWindowBounds is a rectangle in points, not a per-window corner mask.
// Restrict this conservative support hint to floating, normal app windows;
// no screen capture, AX access, or private WindowServer APIs.
fn floating_corner(raw: &RawSurface, host: &BoundDisplay) -> Option<u8> {
    if !raw.opaque || raw.bundle.is_empty() || raw.w < 160.0 || raw.h < 96.0
        || !host.floating_ledge(raw.x, raw.y, raw.w, raw.h)
    {
        return None;
    }
    static HINT: std::sync::OnceLock<Option<u8>> = std::sync::OnceLock::new();
    *HINT.get_or_init(|| {
        let mut version = [0u8; 64];
        let mut len = version.len();
        let result = unsafe {
            libc::sysctlbyname(
                c"kern.osproductversion".as_ptr(), version.as_mut_ptr().cast(), &mut len,
                std::ptr::null_mut(), 0,
            )
        };
        if result != 0 {
            return None;
        }
        let os = CStr::from_bytes_until_nul(&version).ok()?.to_str().ok()?;
        system_corner(os)
    })
}

// Even on macOS 26/27, ordinary windows can have the narrower 11pt style.
// The shared conservative curvature avoids painting into those title bars.
fn system_corner(os: &str) -> Option<u8> {
    match os.split('.').next()?.parse::<u32>().ok()? {
        11..=15 | 26 | 27 => Some(11),
        _ => None,
    }
}

fn sample_surfaces(raws: &[RawSurface], host: &BoundDisplay, menu_bar: bool) -> PlatformSample {
    let mut surfaces = SurfaceList::new();
    let mut front_fullscreen = None;
    for raw in raws {
        if is_chrome(&raw.owner, &raw.bundle) {
            continue;
        }
        let regular = raw.layer == 0 && raw.regular && !is_quicklook(&raw.owner, &raw.bundle);
        if front_fullscreen.is_none() {
            let fullscreen = native_fullscreen(raw, host, menu_bar);
            if regular || fullscreen {
                front_fullscreen = Some(fullscreen);
            }
        }
        if let Some(win) = surfaces.record(raw.id, raw.pid, (raw.x, raw.y, raw.w, raw.h), regular) {
            win.corner_radius = floating_corner(raw, host);
        }
    }
    PlatformSample {
        fullscreen: front_fullscreen.unwrap_or(false),
        ..surfaces.finish()
    }
}

fn window_on_main_thread(ns: *mut c_void) -> bool {
    !ns.is_null() && unsafe { libc::pthread_main_np() == 1 }
}

pub fn configure_overlay(raw: usize) -> bool {
    let ns = raw as *mut c_void;
    if !window_on_main_thread(ns) {
        return false;
    }
    // Leave Tao's window class intact: AppKit or WebKit may already be observing it via KVO.
    msg_set_bool(ns, sel(c"setOpaque:"), OBJC_NO);
    msg_set_bool(ns, sel(c"setHasShadow:"), OBJC_NO);
    msg_set_bool(ns, sel(c"setHidesOnDeactivate:"), OBJC_NO);
    const ANIMATION_NONE: isize = 2; // NSWindowAnimationBehaviorNone
    msg_set_isize(ns, sel(c"setAnimationBehavior:"), ANIMATION_NONE);
    unsafe {
        let f: MsgSetId = std::mem::transmute(objc_msgSend as *const ());
        f(
            ns,
            sel(c"setBackgroundColor:"),
            msg_id(cls(c"NSColor"), sel(c"clearColor")),
        );
    }
    // Tao's focusable(false) prevents key/main status, not WindowServer activation on click.
    // Keep that separate tag; never enable capture unless we can verify it.
    let prevents_activation = sel(c"_setPreventsActivation:");
    if responds_to(ns, prevents_activation) {
        msg_set_bool(ns, prevents_activation, OBJC_YES);
    }
    true
}

pub fn set_overlay_passthrough(raw: usize, ignore_mouse: bool) -> bool {
    let ns = raw as *mut c_void;
    if !window_on_main_thread(ns) {
        return false;
    }
    if !ignore_mouse {
        let prevents_activation = sel(c"_preventsActivation");
        if !responds_to(ns, prevents_activation)
            || msg_bool(ns, prevents_activation) == OBJC_NO
            || msg_bool(ns, sel(c"canBecomeKeyWindow")) != OBJC_NO
            || msg_bool(ns, sel(c"canBecomeMainWindow")) != OBJC_NO
        {
            return false;
        }
    }
    msg_set_bool(
        ns,
        sel(c"setIgnoresMouseEvents:"),
        if ignore_mouse { OBJC_YES } else { OBJC_NO },
    );
    (msg_bool(ns, sel(c"ignoresMouseEvents")) != OBJC_NO) == ignore_mouse
}

pub fn overlay_level() -> i32 {
    const STATUS_WINDOW: i32 = 9; // kCGStatusWindowLevelKey
    unsafe { CGWindowLevelForKey(STATUS_WINDOW) + 1 }
}

pub fn collection_behavior(avoid_fullscreen: bool) -> usize {
    1 | 16 | 64 | if avoid_fullscreen { 0 } else { 256 }
}

pub fn sharing_type(hide_from_screen_capture: bool) -> usize {
    if hide_from_screen_capture {
        0
    } else {
        1
    }
}

pub fn set_overlay_level(raw: usize, level: i32) -> bool {
    set_window_level(raw, level as isize)
}

pub(crate) fn window_level(raw: usize) -> Option<isize> {
    let ns = raw as *mut c_void;
    window_on_main_thread(ns).then(|| msg_isize(ns, sel(c"level")))
}

pub(crate) fn set_window_level(raw: usize, level: isize) -> bool {
    let ns = raw as *mut c_void;
    if window_on_main_thread(ns) {
        msg_set_isize(ns, sel(c"setLevel:"), level);
        return msg_isize(ns, sel(c"level")) == level;
    }
    false
}

pub fn set_collection_behavior(raw: usize, behavior: usize) -> bool {
    let ns = raw as *mut c_void;
    if window_on_main_thread(ns) {
        msg_set_usize(ns, sel(c"setCollectionBehavior:"), behavior);
        return true;
    }
    false
}

pub fn set_sharing_type(raw: usize, sharing: usize) -> bool {
    let ns = raw as *mut c_void;
    if window_on_main_thread(ns) {
        msg_set_usize(ns, sel(c"setSharingType:"), sharing);
        return msg_isize(ns, sel(c"sharingType")) as usize == sharing;
    }
    false
}

pub fn set_overlay_visible(raw: usize, visible: bool) -> bool {
    let ns = raw as *mut c_void;
    if window_on_main_thread(ns) {
        if visible {
            msg_void(ns, sel(c"orderFrontRegardless"));
        } else {
            unsafe {
                let f: MsgSetId = std::mem::transmute(objc_msgSend as *const ());
                f(ns, sel(c"orderOut:"), std::ptr::null_mut());
            }
        }
        return (msg_bool(ns, sel(c"isVisible")) != OBJC_NO) == visible;
    }
    false
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct SiblingHandle {
    pub(crate) raw: usize,
    pub(crate) number: isize,
}

pub(crate) fn sibling_handle(raw: usize) -> Option<SiblingHandle> {
    let ns = raw as *mut c_void;
    // The window number distinguishes a reopened window even if AppKit reuses its address.
    window_on_main_thread(ns).then(|| SiblingHandle {
        raw,
        number: msg_isize(ns, sel(c"windowNumber")),
    })
}

fn screen_frame(host: &BoundDisplay, primary_height: f64) -> CGRect {
    // The host uses Quartz top-left screen coordinates in points; AppKit uses bottom-left.
    CGRect::new(
        &CGPoint::new(
            host.logical_x,
            primary_height - host.logical_y - host.screen_h,
        ),
        &CGSize::new(host.screen_w, host.screen_h),
    )
}

unsafe fn read_frame(ns: *mut c_void) -> CGRect {
    #[cfg(target_arch = "x86_64")]
    {
        let mut frame = CGRect::default();
        let f: unsafe extern "C" fn(*mut CGRect, *mut c_void, *mut c_void) =
            std::mem::transmute(objc_msgSend_stret as *const ());
        f(&mut frame, ns, sel(c"frame"));
        frame
    }
    #[cfg(target_arch = "aarch64")]
    {
        let f: unsafe extern "C" fn(*mut c_void, *mut c_void) -> CGRect =
            std::mem::transmute(objc_msgSend as *const ());
        f(ns, sel(c"frame"))
    }
}

pub fn place_overlay(raw: usize, host: &BoundDisplay) -> bool {
    let ns = raw as *mut c_void;
    if !window_on_main_thread(ns) {
        return false;
    }
    let frame = screen_frame(host, CGDisplay::main().bounds().size.height);
    unsafe {
        let f: MsgSetFrame = std::mem::transmute(objc_msgSend as *const ());
        f(ns, sel(c"setFrame:display:"), frame, OBJC_YES);
        let actual = read_frame(ns);
        [
            actual.origin.x - frame.origin.x,
            actual.origin.y - frame.origin.y,
            actual.size.width - frame.size.width,
            actual.size.height - frame.size.height,
        ]
        .into_iter()
        .all(|delta| delta.abs() < 0.5)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn host() -> BoundDisplay {
        BoundDisplay {
            phys_x: -2940.0,
            phys_y: -200.0,
            phys_w: 2940.0,
            phys_h: 1912.0,
            scale: 2.0,
            logical_x: -1470.0,
            logical_y: -100.0,
            screen_w: 1470.0,
            screen_h: 956.0,
            work_area_top: 33.0,
            bottom_reserved: 0.0,
            left_reserved: 0.0,
            right_reserved: 0.0,
        }
    }

    fn trail_window(id: i32, rect: Rect, omit: Option<&str>) -> CFType {
        let (x, y, w, h) = rect;
        let bounds = CFDictionary::from_CFType_pairs(&[
            (CFString::new("X"), CFNumber::from(x)),
            (CFString::new("Y"), CFNumber::from(y)),
            (CFString::new("Width"), CFNumber::from(w)),
            (CFString::new("Height"), CFNumber::from(h)),
        ]);
        let mut fields = Vec::new();
        for (key, value) in [
            ("kCGWindowNumber", CFNumber::from(id).as_CFType()),
            ("kCGWindowBounds", bounds.as_CFType()),
            ("kCGWindowLayer", CFNumber::from(0).as_CFType()),
            ("kCGWindowOwnerPID", CFNumber::from(i32::MAX).as_CFType()),
            ("kCGWindowAlpha", CFNumber::from(1.0).as_CFType()),
        ] {
            if Some(key) != omit {
                fields.push((CFString::new(key), value));
            }
        }
        CFDictionary::from_CFType_pairs(&fields).as_CFType()
    }

    fn assert_trail_window_scan(windows: Vec<CFType>, expected_count: u32, blocked: bool) {
        let info = CFArray::from_CFTypes(&windows).into_untyped();
        crate::snow::assert_fullscreen_probe_on_pointer_route(host(), |host| {
            trail_windows_blocked(
                (host.logical_x, host.logical_y, host.screen_w, host.screen_h),
                (0..expected_count).map(|index| index + 1),
                &info,
            )
        }, blocked);
    }

    #[test]
    fn trail_fullscreen_exempts_only_the_verified_dock_layer() {
        let dock = |pid| pid == 42;
        for (layer, owner, blocked) in [
            (20.0, 42.0, false), (20.0, 43.0, true),
            (0.0, 42.0, true), (21.0, 42.0, true),
        ] {
            crate::snow::assert_fullscreen_probe_on_pointer_route(host(), |_| {
                trail_cover_blocks(layer, owner, dock)
            }, blocked);
        }
        assert!(!system_dock(std::process::id() as i32));
    }

    #[test]
    fn trail_session_recognizes_both_login_keys_and_rejects_ambiguous_sessions() {
        let console = "kCGSSessionOnConsoleKey";
        let login = "kCGSessionLoginDoneKey";
        let legacy = "kCGSSessionLoginDoneKey";
        let locked = "CGSSessionScreenIsLocked";
        let open = |flags: &[(&str, Option<bool>)]| {
            let entries = flags.iter().map(|&(name, value)| {
                let value = match value {
                    Some(value) => CFBoolean::from(value).as_CFType(),
                    None => CFString::new("not a boolean").as_CFType(),
                };
                (CFString::new(name), value)
            }).collect::<Vec<_>>();
            trail_session_open(&CFDictionary::from_CFType_pairs(&entries).into_untyped())
        };
        let yes = Some(true);
        let no = Some(false);
        for key in [login, legacy] {
            assert!(open(&[(console, yes), (key, yes)]));
            assert!(open(&[(console, yes), (key, yes), (locked, no)]));
            assert!(!open(&[(console, yes), (key, yes), (locked, yes)]));
            assert!(!open(&[(console, yes), (key, yes), (locked, None)]));
            assert!(!open(&[(console, no), (key, yes)]));
            assert!(!open(&[(key, yes)]));
            assert!(!open(&[(console, yes), (key, None)]));
        }
        assert!(open(&[(console, yes), (login, yes), (legacy, yes)]));
        assert!(!open(&[(console, yes), (login, yes), (legacy, no)]));
        assert!(!open(&[(console, yes), (login, None), (legacy, yes)]));
        assert!(!open(&[(console, yes)]));
        for (done, lock, expected) in [
            (1.0, 0.0, true), (0.0, 0.0, false), (1.0, 1.0, false),
            (-1.0, 0.0, false), (2.0, 0.0, false), (0.5, 0.0, false),
            (1.0, 0.5, false), (f64::NAN, 0.0, false),
        ] {
            let session = CFDictionary::from_CFType_pairs(&[
                (CFString::new(console), CFNumber::from(1.0)),
                (CFString::new(legacy), CFNumber::from(done)),
                (CFString::new(locked), CFNumber::from(lock)),
            ]).into_untyped();
            assert_eq!(trail_session_open(&session), expected);
        }
    }

    #[test]
    fn trail_fullscreen_finds_the_target_after_more_than_24_other_display_windows() {
        let host = host();
        let other_display = (host.logical_x + host.screen_w, host.logical_y, 100.0, 100.0);
        let mut windows = (1..=40).map(|id| {
            // With valid off-display bounds, these are irrelevant even without app metadata.
            trail_window(id, other_display, Some("kCGWindowOwnerPID"))
        }).collect::<Vec<_>>();
        assert_trail_window_scan(windows.clone(), 40, false);
        windows.push(trail_window(41, (host.logical_x, host.logical_y, host.screen_w, host.screen_h), None));
        assert_trail_window_scan(windows, 41, true);
    }

    #[test]
    fn trail_fullscreen_fails_closed_on_target_or_global_scan_truncation() {
        let host = host();
        let small = (host.logical_x + 10.0, host.logical_y + 10.0, 100.0, 100.0);
        let limit = MAX_TRAIL_WINDOWS_ON_DISPLAY as u32;
        let windows = (1..=limit + 1).map(|id| trail_window(id as i32, small, None)).collect::<Vec<_>>();
        assert_trail_window_scan(windows[..limit as usize].to_vec(), limit, false);
        assert_trail_window_scan(windows, limit + 1, true);
        let count = crate::snow::MAX_SCANNED_WINDOWS as u32 + 1;
        let off_display = (host.logical_x + host.screen_w, host.logical_y, 100.0, 100.0);
        let windows = (1..=count).map(|id| trail_window(id as i32, off_display, None)).collect();
        assert_trail_window_scan(windows, count, true);
        assert_trail_window_scan(vec![trail_window(1, small, None)], 2, true);
    }

    #[test]
    fn trail_fullscreen_fails_closed_on_missing_or_malformed_window_metadata() {
        let host = host();
        let small = (host.logical_x + 10.0, host.logical_y + 10.0, 100.0, 100.0);
        for key in ["kCGWindowBounds", "kCGWindowLayer", "kCGWindowOwnerPID", "kCGWindowAlpha"] {
            assert_trail_window_scan(vec![trail_window(1, small, Some(key))], 1, true);
        }
        assert_trail_window_scan(vec![trail_window(1, (f64::NAN, small.1, small.2, small.3), None)], 1, true);
        assert_trail_window_scan(vec![trail_window(2, small, None)], 1, true);
    }

    #[test]
    fn trail_fullscreen_allows_a_complete_non_fullscreen_target() {
        let host = host();
        let maximized = (
            host.logical_x, host.logical_y + host.work_area_top,
            host.screen_w, host.screen_h - host.work_area_top,
        );
        let small = (host.logical_x + 10.0, host.logical_y + 100.0, 150.0, 200.0);
        assert_trail_window_scan(vec![trail_window(1, maximized, None), trail_window(2, small, None)], 2, false);
    }

    #[test]
    fn objc_bool_ffi_matches_architecture_and_appkit_encoding() {
        #[cfg(target_arch = "aarch64")]
        let (yes, no, encoding): (bool, bool, &CStr) = (true, false, c"B16@0:8");
        #[cfg(not(target_arch = "aarch64"))]
        let (yes, no, encoding): (std::ffi::c_schar, std::ffi::c_schar, &CStr) = (1, 0, c"c16@0:8");
        assert_eq!((OBJC_YES, OBJC_NO), (yes, no));
        assert_eq!(std::mem::size_of::<ObjcBool>(), 1);
        assert_eq!(std::mem::align_of::<ObjcBool>(), 1);
        unsafe {
            let method = class_getInstanceMethod(cls(c"NSWindow"), sel(c"canBecomeKeyWindow"));
            assert!(!method.is_null());
            assert_eq!(CStr::from_ptr(method_getTypeEncoding(method)), encoding);
        }
    }

    #[test]
    fn overlay_never_mutates_the_window_class_or_overrides_its_methods() {
        let src = include_str!("snow_platform_mac.rs");
        for forbidden in [
            concat!("object_", "setClass"),
            concat!("objc_", "allocateClassPair"),
            concat!("class_", "addMethod"),
            concat!("class_", "replaceMethod"),
            concat!("method_", "setImplementation"),
            concat!("method_", "exchangeImplementations"),
        ] {
            assert!(
                !src.contains(forbidden),
                "{forbidden} breaks the KVO window class contract"
            );
        }
    }

    #[test]
    fn low_power_selector_returns_false_when_unimplemented() {
        assert!(!low_power_from_selector(false, OBJC_YES));
        assert!(!low_power_from_selector(true, OBJC_NO));
        assert!(low_power_from_selector(true, OBJC_YES));
    }

    #[test]
    fn short_menu_bars_and_docks_are_classified_before_regular_window_limits() {
        let host = host();
        for height in [24.0, 33.0, 38.0] {
            let rect = (host.logical_x, host.logical_y, host.screen_w, height);
            assert!(matches!(
                surface_kind(24, rect, 1.0, "Window Server", &host),
                SurfaceKind::MenuBar
            ));
            assert!(matches!(
                surface_kind(0, rect, 1.0, "Browser", &host),
                SurfaceKind::Ignore
            ));
        }
        let dock = (host.logical_x, host.logical_y + 200.0, 35.0, 560.0);
        assert!(matches!(
            surface_kind(20, dock, 1.0, "", &host),
            SurfaceKind::Dock
        ));
        assert!(dock_ok(dock, DockSide::Left, &host));
        assert!(!dock_ok(
            (host.logical_x, host.logical_y, host.screen_w, host.screen_h),
            DockSide::Bottom,
            &host
        ));
        let dock = local_dock(dock, &host, DockSide::Left).unwrap();
        assert_eq!(
            (dock.x, dock.y, dock.w, dock.h, dock.side),
            (0.0, 200.0, 35.0, 560.0, DockSide::Left)
        );
    }

    #[test]
    fn system_hints_allow_small_corners_on_known_releases_only() {
        for os in ["10.15.7", "99.0", "", "not a version"] {
            assert_eq!(system_corner(os), None);
        }
        for os in ["11.0", "15.2.1", "26.0", "27.2.1"] {
            assert_eq!(system_corner(os), Some(11));
        }
    }

    #[test]
    fn floating_corners_require_a_known_opaque_app_on_all_supported_systems() {
        let host = host();
        let mut raw = RawSurface {
            opaque: true, pid: 8, id: 1, layer: 0, regular: true,
            x: 121.5, y: 158.0, w: 803.5, h: 420.0, global_y: host.logical_y + 158.0,
            owner: "Demo".into(), bundle: "org.example.Demo".into(),
        };
        let sample = sample_surfaces(std::slice::from_ref(&raw), &host, true);
        assert_eq!(sample.windows.len(), 1);
        assert!(matches!(sample.windows[0].corner_radius, Some(11) | None));
        raw.opaque = false;
        assert_eq!(floating_corner(&raw, &host), None);
        raw.opaque = true;
        raw.bundle.clear();
        assert_eq!(floating_corner(&raw, &host), None);
    }

    #[test]
    fn normal_maximization_is_not_fullscreen_when_dock_is_hidden_or_on_a_side() {
        let host = host();
        let mut raw = RawSurface {
            opaque: true,
            pid: 8,
            id: 1,
            layer: 0,
            x: 0.0,
            y: host.work_area_top,
            w: host.screen_w,
            h: host.screen_h - host.work_area_top,
            global_y: host.logical_y + host.work_area_top,
            owner: "Browser".into(),
            bundle: "com.example.Browser".into(),
            regular: true,
        };
        for (x, w) in [
            (0.0, host.screen_w),
            (45.0, host.screen_w - 45.0),
            (0.0, host.screen_w - 45.0),
        ] {
            raw.x = x;
            raw.w = w;
            assert!(!native_fullscreen(&raw, &host, true));
            assert!(!native_fullscreen(&raw, &host, false));
        }
        raw.x = 0.0;
        raw.y = 0.0;
        raw.w = host.screen_w;
        raw.h = host.screen_h;
        raw.global_y = host.logical_y;
        assert!(native_fullscreen(&raw, &host, true));
        assert!(native_fullscreen(&raw, &host, false));
        raw.x = 48.0;
        assert!(!native_fullscreen(&raw, &host, false));
        raw.x = 0.0;
        raw.layer = 1;
        raw.owner = "Finder".into();
        assert!(!native_fullscreen(&raw, &host, false));

        let maximized = RawSurface {
            id: 2,
            layer: 0,
            y: host.work_area_top,
            global_y: host.logical_y + host.work_area_top,
            h: host.screen_h - host.work_area_top,
            owner: "Docker".into(),
            bundle: "com.docker.docker".into(),
            ..raw
        };
        let behind = RawSurface {
            opaque: true,
            pid: 9,
            id: 3,
            layer: 0,
            x: 0.0,
            y: 0.0,
            w: host.screen_w,
            h: host.screen_h,
            global_y: host.logical_y,
            owner: "Player".into(),
            bundle: "com.example.Player".into(),
            regular: true,
        };
        let sample = sample_surfaces(&[maximized, behind], &host, true);
        assert!(sample.windows.iter().all(|win| win.corner_radius.is_none()));
        assert!(!sample.fullscreen);
        assert_eq!(
            sample
                .windows
                .iter()
                .map(|win| win.z_order)
                .collect::<Vec<_>>(),
            [0, 1]
        );
    }

    #[test]
    fn overlay_contract_uses_full_screen_frame_and_read_only_sharing_by_default() {
        let mut host = host();
        let frame = screen_frame(&host, host.screen_h);
        assert_eq!((frame.origin.x, frame.origin.y), (-1470.0, 100.0));
        assert_eq!((frame.size.width, frame.size.height), (1470.0, 956.0));
        host.logical_x = 0.0;
        host.logical_y = 0.0;
        let frame = screen_frame(&host, host.screen_h);
        assert_eq!((frame.origin.x, frame.origin.y), (0.0, 0.0));
        assert_eq!((frame.size.width, frame.size.height), (1470.0, 956.0));
        assert_eq!(overlay_level(), 26);
        assert_eq!(
            sharing_type(crate::snow::SnowSceneConfig::default().hide_from_screen_capture),
            1
        );
        assert_eq!(sharing_type(true), 0);
        assert_eq!(collection_behavior(true) & 256, 0);
        assert_eq!(collection_behavior(false) & 256, 256);
    }
}
