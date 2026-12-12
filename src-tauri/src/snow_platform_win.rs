// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Windows 飘雪表面采集：顶层窗口、任务栏与省电状态。

use std::ffi::c_void;
use std::panic::{catch_unwind, AssertUnwindSafe};

use windows::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
use windows::Win32::Graphics::Dwm::{
    DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
};
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Shell::{
    SHAppBarMessage, SHQueryUserNotificationState, ABE_BOTTOM, ABE_LEFT, ABE_RIGHT, ABE_TOP,
    ABM_GETSTATE, ABM_GETTASKBARPOS, ABS_AUTOHIDE, APPBARDATA, QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumChildWindows, EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowLongPtrW,
    GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible, IsZoomed,
    SetWindowLongPtrW, SetWindowPos, ShowWindow, SystemParametersInfoW, GWL_EXSTYLE, HWND_TOP,
    HWND_TOPMOST, SPI_GETCLIENTAREAANIMATION, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE,
    SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE, SW_SHOWNOACTIVATE,
    SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, WS_EX_APPWINDOW, WS_EX_LAYERED, WS_EX_NOACTIVATE,
    WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
};

use crate::snow::{
    dock_surface, windows_local, BoundDisplay, DockSide, Foreground, PlatformSample, SnowDockDto,
    WindowsScan,
};

pub fn logical_origin(phys_x: f64, phys_y: f64, scale: f64) -> (f64, f64) {
    windows_local(phys_x, phys_y, 0.0, 0.0, scale)
}

fn window_on_owning_thread(raw: usize) -> Option<HWND> {
    let hwnd = HWND(raw as *mut c_void);
    (!hwnd.is_invalid() && unsafe { GetWindowThreadProcessId(hwnd, None) == GetCurrentThreadId() })
        .then_some(hwnd)
}

pub fn set_overlay_passthrough(raw: usize, ignore: bool) -> bool {
    let Some(hwnd) = window_on_owning_thread(raw) else {
        return false;
    };
    let required = WS_EX_LAYERED.0 | WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0;
    let checked = required | WS_EX_APPWINDOW.0 | WS_EX_TRANSPARENT.0;
    unsafe {
        let previous = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let desired = required | if ignore { WS_EX_TRANSPARENT.0 } else { 0 };
        let style = (previous & !checked) | desired;
        if previous != style {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style as isize);
            let flags = SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED;
            if SetWindowPos(hwnd, None, 0, 0, 0, 0, flags).is_err() {
                return false;
            }
        }
        (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 & checked) == desired
    }
}

pub fn set_overlay_visible(raw: usize, visible: bool) -> bool {
    let Some(hwnd) = window_on_owning_thread(raw) else {
        return false;
    };
    unsafe {
        if visible {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        } else {
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
        IsWindowVisible(hwnd).as_bool() == visible
    }
}

pub(crate) fn foreground() -> Foreground {
    let hwnd = unsafe { GetForegroundWindow() };
    Foreground {
        pid: window_pid(hwnd),
        window: hwnd.0 as usize as u64,
    }
}

pub fn overlay_level() -> i32 {
    1 // The Windows topmost band; individual siblings are ordered in that band.
}

pub fn set_overlay_level(raw: usize, level: i32) -> bool {
    level == overlay_level() && raise_sibling(raw)
}

pub fn raise_sibling(raw: usize) -> bool {
    let Some(hwnd) = window_on_owning_thread(raw) else {
        return false;
    };
    unsafe {
        let flags = SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER;
        let topmost = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0 != 0;
        let insert_after = if topmost { HWND_TOP } else { HWND_TOPMOST };
        SetWindowPos(hwnd, insert_after, 0, 0, 0, 0, flags).is_ok()
    }
}

pub fn place_overlay(raw: usize, host: &BoundDisplay) -> bool {
    let Some(hwnd) = window_on_owning_thread(raw) else {
        return false;
    };
    unsafe {
        SetWindowPos(
            hwnd,
            None,
            host.phys_x.round() as i32,
            host.phys_y.round() as i32,
            host.phys_w.round() as i32,
            host.phys_h.round() as i32,
            SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOOWNERZORDER,
        )
        .is_ok()
    }
}

struct EnumCapture<'a> {
    host: &'a BoundDisplay,
    our_pid: u32,
    scan: WindowsScan,
    taskbar: Option<SnowDockDto>,
}

unsafe extern "system" fn collect_window(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let capture = lparam.0 as *mut EnumCapture<'_>;
    if capture.is_null() {
        return BOOL(0);
    }
    match catch_unwind(AssertUnwindSafe(|| {
        let capture = &mut *capture;
        if !capture.scan.begin_item() {
            return false;
        }
        sample_window(hwnd, capture);
        capture.scan.continue_listing()
    })) {
        Ok(cont) => BOOL(i32::from(cont)),
        Err(payload) => {
            // A panic payload's destructor must not unwind through Win32 either.
            std::mem::forget(payload);
            (*capture).scan.fail_callback();
            BOOL(0)
        }
    }
}

struct ChildProbe<'a> {
    scan: &'a mut WindowsScan,
    found: bool,
}

unsafe extern "system" fn probe_child(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let probe = lparam.0 as *mut ChildProbe<'_>;
    if probe.is_null() {
        return BOOL(0);
    }
    match catch_unwind(AssertUnwindSafe(|| {
        let probe = &mut *probe;
        if !probe.scan.begin_item() {
            return false;
        }
        let mut rect = RECT::default();
        probe.found = !hwnd.is_invalid()
            && IsWindowVisible(hwnd).as_bool()
            && GetWindowRect(hwnd, &mut rect).is_ok()
            && rect.right.saturating_sub(rect.left) > 40
            && rect.bottom.saturating_sub(rect.top) > 20;
        !probe.found && probe.scan.continue_listing()
    })) {
        Ok(cont) => BOOL(i32::from(cont)),
        Err(payload) => {
            std::mem::forget(payload);
            (*probe).scan.fail_callback();
            BOOL(0)
        }
    }
}

struct WindowClass {
    buf: [u16; 256],
    len: usize,
}

impl WindowClass {
    fn read(hwnd: HWND) -> Self {
        let mut buf = [0u16; 256];
        let len = unsafe { GetClassNameW(hwnd, &mut buf) };
        Self {
            buf,
            len: len.clamp(0, 256) as usize,
        }
    }

    fn is(&self, name: &str) -> bool {
        self.buf[..self.len].iter().copied().eq(name.encode_utf16())
    }
}

fn is_cloaked(hwnd: HWND) -> bool {
    let mut cloaked = 0u32;
    let ok = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut c_void,
            std::mem::size_of::<u32>() as u32,
        )
        .is_ok()
    };
    ok && cloaked != 0
}

fn frame_rect(hwnd: HWND) -> Option<RECT> {
    let mut rect = RECT::default();
    let ok = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut rect as *mut RECT as *mut c_void,
            std::mem::size_of::<RECT>() as u32,
        )
        .is_ok()
    };
    if ok && rect.right > rect.left && rect.bottom > rect.top {
        return Some(rect);
    }
    let mut rect = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut rect).is_ok() } {
        Some(rect)
    } else {
        None
    }
}

fn has_real_child(hwnd: HWND, scan: &mut WindowsScan) -> bool {
    if !scan.continue_listing() {
        return false;
    }
    let mut probe = ChildProbe { scan, found: false };
    unsafe {
        // The return value is not a success indicator; the synchronous probe records its result.
        let _ = EnumChildWindows(
            hwnd,
            Some(probe_child),
            LPARAM(&mut probe as *mut ChildProbe<'_> as isize),
        );
    }
    probe.found
}

fn window_pid(hwnd: HWND) -> u32 {
    let mut pid = 0u32;
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid as *mut u32));
    }
    pid
}

fn rect_local(rect: RECT, host: &BoundDisplay) -> (f64, f64, f64, f64) {
    let (x1, y1) = windows_local(
        rect.left as f64,
        rect.top as f64,
        host.phys_x,
        host.phys_y,
        host.scale,
    );
    let (x2, y2) = windows_local(
        rect.right as f64,
        rect.bottom as f64,
        host.phys_x,
        host.phys_y,
        host.scale,
    );
    ((x1.min(x2)), (y1.min(y2)), (x2 - x1).abs(), (y2 - y1).abs())
}

fn is_shell_class(class: &WindowClass) -> bool {
    [
        "Shell_TrayWnd",
        "Shell_SecondaryTrayWnd",
        "Progman",
        "WorkerW",
        "Windows.UI.Core.CoreWindow",
    ]
    .iter()
    .any(|name| class.is(name))
}

fn covers_host(rect: RECT, host: &BoundDisplay) -> bool {
    let left = f64::from(rect.left);
    let top = f64::from(rect.top);
    let right = f64::from(rect.right);
    let bottom = f64::from(rect.bottom);
    let host_right = host.phys_x + host.phys_w;
    let host_bottom = host.phys_y + host.phys_h;
    (left - host.phys_x).abs() <= 2.0
        && (top - host.phys_y).abs() <= 2.0
        && (right - host_right).abs() <= 2.0
        && (bottom - host_bottom).abs() <= 2.0
        && (right - left) >= host.phys_w * 0.99
        && (bottom - top) >= host.phys_h * 0.99
}

fn quns_fullscreen() -> bool {
    match unsafe { SHQueryUserNotificationState() } {
        Ok(state) => state == QUNS_RUNNING_D3D_FULL_SCREEN,
        Err(_) => false,
    }
}

fn battery_saver() -> bool {
    let mut status = SYSTEM_POWER_STATUS::default();
    if unsafe { GetSystemPowerStatus(&mut status).is_err() } {
        return false;
    }
    status.SystemStatusFlag == 1
}

fn reduced_motion() -> bool {
    let mut animations = BOOL(1);
    unsafe {
        SystemParametersInfoW(
            SPI_GETCLIENTAREAANIMATION,
            0,
            Some((&mut animations as *mut BOOL).cast()),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
        .is_ok()
            && !animations.as_bool()
    }
}

fn taskbar_from_rect(
    rect: RECT,
    side: Option<DockSide>,
    host: &BoundDisplay,
) -> Option<SnowDockDto> {
    let (x, y, w, h) = rect_local(rect, host);
    let visible_w = (x + w).min(host.screen_w) - x.max(0.0);
    let visible_h = (y + h).min(host.screen_h) - y.max(0.0);
    if visible_w < 8.0 || visible_h < 8.0 {
        return None;
    }
    let side = side.unwrap_or_else(|| {
        if w >= h {
            if y.abs() < (host.screen_h - y - h).abs() {
                DockSide::Top
            } else {
                DockSide::Bottom
            }
        } else if x.abs() < (host.screen_w - x - w).abs() {
            DockSide::Left
        } else {
            DockSide::Right
        }
    });
    dock_surface((x, y, w, h), side, host.screen_h, 0.0)
}

fn taskbar_dock(host: &BoundDisplay, observed: Option<SnowDockDto>) -> Option<SnowDockDto> {
    let mut state_data = APPBARDATA::default();
    state_data.cbSize = std::mem::size_of::<APPBARDATA>() as u32;
    let state = unsafe { SHAppBarMessage(ABM_GETSTATE, &mut state_data) };
    let autohide = (state & (ABS_AUTOHIDE as usize)) != 0;

    if autohide {
        return observed;
    }
    let mut pos = APPBARDATA::default();
    pos.cbSize = std::mem::size_of::<APPBARDATA>() as u32;
    let pos_ok = unsafe { SHAppBarMessage(ABM_GETTASKBARPOS, &mut pos) } != 0;
    if pos_ok {
        let edge = match pos.uEdge {
            ABE_BOTTOM => Some(DockSide::Bottom),
            ABE_LEFT => Some(DockSide::Left),
            ABE_RIGHT => Some(DockSide::Right),
            ABE_TOP => Some(DockSide::Top),
            _ => None,
        };
        if let Some(dock) = taskbar_from_rect(pos.rc, edge, host) {
            return Some(dock);
        }
    }
    observed.or_else(|| {
        let (w, h) = (host.screen_w, host.screen_h);
        let (bottom, left, right, top) = (
            host.bottom_reserved,
            host.left_reserved,
            host.right_reserved,
            host.work_area_top,
        );
        [
            ((0.0, h - bottom, w, bottom), DockSide::Bottom),
            ((0.0, 0.0, left, h), DockSide::Left),
            ((w - right, 0.0, right, h), DockSide::Right),
            ((0.0, 0.0, w, top), DockSide::Top),
        ]
        .into_iter()
        .find_map(|(rect, side)| dock_surface(rect, side, h, 0.0))
    })
}

fn foreground_fullscreen(hwnd: HWND, pid: u32, host: &BoundDisplay, our_pid: u32) -> bool {
    if pid == 0 || pid == our_pid {
        return false;
    }
    let class = WindowClass::read(hwnd);
    if ["Progman", "WorkerW", "Shell_TrayWnd"]
        .iter()
        .any(|name| class.is(name))
    {
        return false;
    }
    frame_rect(hwnd).is_some_and(|rect| covers_host(rect, host))
        && (!unsafe { IsZoomed(hwnd).as_bool() } || quns_fullscreen())
}

fn sample_window(hwnd: HWND, capture: &mut EnumCapture<'_>) {
    if hwnd.is_invalid()
        || !unsafe { IsWindowVisible(hwnd).as_bool() }
        || unsafe { IsIconic(hwnd).as_bool() }
        || window_pid(hwnd) == capture.our_pid
    {
        return;
    }
    let class = WindowClass::read(hwnd);
    if class.is("Shell_TrayWnd") || class.is("Shell_SecondaryTrayWnd") {
        let mut rect = RECT::default();
        if capture.taskbar.is_none() && unsafe { GetWindowRect(hwnd, &mut rect).is_ok() } {
            capture.taskbar = taskbar_from_rect(rect, None, capture.host);
        }
        return;
    }
    let style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 };
    if is_shell_class(&class) || is_cloaked(hwnd) || (style & WS_EX_TRANSPARENT.0) != 0 {
        return;
    }
    let Some(rect) = frame_rect(hwnd) else {
        return;
    };
    let (x, y, w, h) = rect_local(rect, capture.host);
    if w < 80.0
        || h < 40.0
        || x >= capture.host.screen_w
        || y >= capture.host.screen_h
        || x + w <= 0.0
        || y + h <= 0.0
        || (class.is("ApplicationFrameWindow") && !has_real_child(hwnd, &mut capture.scan))
    {
        return;
    }
    let tool = (style & WS_EX_TOOLWINDOW.0) != 0 && (style & WS_EX_APPWINDOW.0) == 0;
    let regular = !tool && (style & WS_EX_NOACTIVATE.0) == 0;
    capture
        .scan
        .record(hwnd.0 as usize as u64, (x, y, w, h), regular);
}

pub fn capture(host: &BoundDisplay) -> PlatformSample {
    let our_pid = std::process::id();
    let mut capture = EnumCapture {
        host,
        our_pid,
        scan: WindowsScan::new(),
        taskbar: None,
    };
    let listed = unsafe {
        EnumWindows(
            Some(collect_window),
            LPARAM(&mut capture as *mut EnumCapture<'_> as isize),
        )
        .is_ok()
    };
    let foreground = unsafe { GetForegroundWindow() };
    let front_pid = window_pid(foreground);
    let mut sample = capture.scan.finish(listed, || {
        foreground_fullscreen(foreground, front_pid, host, our_pid)
    });
    sample.dock = taskbar_dock(host, capture.taskbar);
    sample.battery_saver = battery_saver();
    sample.reduced_motion = reduced_motion();
    sample.foreground = Foreground {
        pid: front_pid,
        window: foreground.0 as usize as u64,
    };
    sample
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::snow::MAX_SCANNED_WINDOWS;

    fn host() -> BoundDisplay {
        BoundDisplay {
            phys_x: -1920.0,
            phys_y: 0.0,
            phys_w: 1920.0,
            phys_h: 1080.0,
            scale: 1.5,
            logical_x: -1280.0,
            logical_y: 0.0,
            screen_w: 1280.0,
            screen_h: 720.0,
            work_area_top: 0.0,
            bottom_reserved: 0.0,
            left_reserved: 0.0,
            right_reserved: 0.0,
        }
    }

    #[test]
    fn child_callback_consumes_the_last_shared_slot_and_then_stops_top_level() {
        let host = host();
        let mut capture = EnumCapture {
            host: &host,
            our_pid: 1,
            scan: WindowsScan::new(),
            taskbar: None,
        };
        let capture_ptr = LPARAM(&mut capture as *mut EnumCapture<'_> as isize);
        for _ in 0..MAX_SCANNED_WINDOWS - 1 {
            assert!(unsafe { collect_window(HWND::default(), capture_ptr) }.as_bool());
        }
        let mut probe = ChildProbe {
            scan: &mut capture.scan,
            found: false,
        };
        let child_ptr = LPARAM(&mut probe as *mut ChildProbe<'_> as isize);
        assert!(!unsafe { probe_child(HWND::default(), child_ptr) }.as_bool());
        assert!(!probe.found);
        let capture_ptr = LPARAM(&mut capture as *mut EnumCapture<'_> as isize);
        assert!(!unsafe { collect_window(HWND::default(), capture_ptr) }.as_bool());
        assert!(capture.scan.finish(false, || true).fullscreen);
    }

    #[test]
    fn taskbar_preserves_raw_rect_on_negative_origin_scaled_monitor() {
        let host = host();
        let rect = RECT {
            left: -1920,
            right: 0,
            top: 1011,
            bottom: 1071,
        };
        let dock = taskbar_from_rect(rect, None, &host).unwrap();
        assert_eq!(logical_origin(-1920.0, 1080.0, 1.5), (-1280.0, 720.0));
        assert_eq!((dock.x, dock.y, dock.w, dock.h), (0.0, 674.0, 1280.0, 40.0));
        assert_eq!(
            (dock.side, dock.bottom_gap, dock.corner_radius),
            (DockSide::Bottom, 6.0, 0.0)
        );
        let rect = RECT {
            left: -36,
            right: 0,
            top: 0,
            bottom: 1080,
        };
        assert_eq!(
            taskbar_from_rect(rect, None, &host).unwrap().side,
            DockSide::Right
        );
        let other = RECT {
            left: 0,
            right: 1920,
            top: 1020,
            bottom: 1080,
        };
        assert!(taskbar_from_rect(other, Some(DockSide::Bottom), &host).is_none());
    }
}
