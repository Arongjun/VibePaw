// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Windows 飘雪表面采集：顶层窗口、任务栏与省电状态。

use std::ffi::c_void;
use std::panic::{catch_unwind, AssertUnwindSafe};

use windows::Win32::Foundation::{BOOL, HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Dwm::{
    DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromPoint, HMONITOR, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::Win32::UI::Shell::{
    SHAppBarMessage, SHQueryUserNotificationState, ABE_BOTTOM, ABM_GETSTATE, ABM_GETTASKBARPOS,
    ABS_AUTOHIDE, APPBARDATA,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumChildWindows, EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowLongPtrW,
    GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetWindowLongPtrW,
    SetWindowPos, ShowWindow, GWL_EXSTYLE, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE,
    SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SW_SHOWNOACTIVATE, WS_EX_APPWINDOW, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
};

use crate::snow::{
    dock_surface, windows_local, BoundDisplay, PlatformSample, SnowOccluderDto, SnowWindowDto,
};

pub fn logical_origin(phys_x: f64, phys_y: f64, scale: f64) -> (f64, f64) {
    let _ = (phys_x, phys_y, scale);
    (0.0, 0.0)
}

fn hwnd_of(raw: usize) -> HWND {
    HWND(raw as *mut c_void)
}

pub fn configure_overlay(raw: usize, ignore: bool, present: bool) -> bool {
    if raw == 0 {
        return false;
    }
    let hwnd = hwnd_of(raw);
    unsafe {
        let mut style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        style |= WS_EX_LAYERED.0 | WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0;
        style &= !WS_EX_APPWINDOW.0;
        if ignore {
            style |= WS_EX_TRANSPARENT.0;
        } else {
            style &= !WS_EX_TRANSPARENT.0;
        }
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style as isize);
        let applied = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let passthrough_ok = if ignore {
            (applied & WS_EX_TRANSPARENT.0) != 0
        } else {
            (applied & WS_EX_TRANSPARENT.0) == 0
        };
        let flags = SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER | SWP_FRAMECHANGED;
        let _ = SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
        if present {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
        passthrough_ok
    }
}

pub fn enforce_mouse_passthrough(raw: usize) -> bool {
    configure_overlay(raw, true, false)
}

pub fn present_overlay(raw: usize) {
    if raw == 0 {
        return;
    }
    let hwnd = hwnd_of(raw);
    unsafe {
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    }
}

pub(crate) fn foreground_pid() -> u32 {
    window_pid(unsafe { GetForegroundWindow() })
}

pub fn raise_topmost(raw: usize) -> () {
    if raw == 0 {
        return;
    }
    let hwnd = hwnd_of(raw);
    unsafe {
        let flags = SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER;
        let _ = SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
    }
}

struct HwndSlot {
    ptr: *mut HWND,
    len: usize,
    cap: usize,
}

unsafe extern "system" fn push_hwnd(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let result = catch_unwind(AssertUnwindSafe(|| {
        if lparam.0 == 0 {
            return false;
        }
        let slot = &mut *(lparam.0 as *mut HwndSlot);
        if crate::snow::fixed_buf_can_write(slot.len, slot.cap) {
            std::ptr::write(slot.ptr.add(slot.len), hwnd);
            slot.len += 1;
        }
        crate::snow::fixed_buf_can_write(slot.len, slot.cap)
    }));
    match result {
        Ok(cont) => BOOL(i32::from(cont)),
        Err(_) => BOOL(0),
    }
}

unsafe extern "system" fn probe_child(hwnd: HWND, lparam: LPARAM) -> BOOL {
    if lparam.0 == 0 {
        return BOOL(1);
    }
    let found = &mut *(lparam.0 as *mut bool);
    if IsWindowVisible(hwnd).as_bool() {
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_ok() {
            let w = rect.right.saturating_sub(rect.left);
            let h = rect.bottom.saturating_sub(rect.top);
            if w > 40 && h > 20 {
                *found = true;
                return BOOL(0);
            }
        }
    }
    BOOL(1)
}

fn class_name(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let len = unsafe { GetClassNameW(hwnd, &mut buf) };
    if len <= 0 {
        String::new()
    } else {
        String::from_utf16_lossy(&buf[..len as usize])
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

fn has_real_child(hwnd: HWND) -> bool {
    let mut found = false;
    unsafe {
        let _ = EnumChildWindows(
            hwnd,
            Some(probe_child),
            LPARAM(&mut found as *mut bool as isize),
        );
    }
    found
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

fn is_shell_class(name: &str) -> bool {
    matches!(
        name,
        "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "Progman"
            | "WorkerW"
            | "Windows.UI.Core.CoreWindow"
    )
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
        Ok(state) => matches!(state.0, 2 | 3 | 4),
        Err(_) => false,
    }
}

fn battery_saver() -> bool {
    let mut status = SYSTEM_POWER_STATUS::default();
    if unsafe { GetSystemPowerStatus(&mut status).is_err() } {
        return false;
    }
    if status.SystemStatusFlag == 1 {
        return true;
    }
    status.ACLineStatus == 0 && status.BatteryLifePercent <= 25 && status.BatteryLifePercent != 255
}

fn monitor_bottom_gap(host: &BoundDisplay) -> f64 {
    let point = POINT {
        x: (host.phys_x + host.phys_w * 0.5) as i32,
        y: (host.phys_y + host.phys_h * 0.5) as i32,
    };
    let monitor: HMONITOR = unsafe { MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST) };
    if monitor.is_invalid() {
        return host.bottom_reserved;
    }
    let mut info = MONITORINFO::default();
    info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
    if unsafe { GetMonitorInfoW(monitor, &mut info).as_bool() } {
        let gap = info.rcMonitor.bottom.saturating_sub(info.rcWork.bottom);
        if gap > 0 {
            let scale = if host.scale.is_finite() && host.scale > 0.0 {
                host.scale
            } else {
                1.0
            };
            return gap as f64 / scale;
        }
    }
    host.bottom_reserved
}

fn taskbar_dock(host: &BoundDisplay) -> Option<crate::snow::SnowDockDto> {
    let mut state_data = APPBARDATA::default();
    state_data.cbSize = std::mem::size_of::<APPBARDATA>() as u32;
    let state = unsafe { SHAppBarMessage(ABM_GETSTATE, &mut state_data) };
    let autohide = (state & (ABS_AUTOHIDE as usize)) != 0;

    let mut pos = APPBARDATA::default();
    pos.cbSize = std::mem::size_of::<APPBARDATA>() as u32;
    let pos_ok = unsafe { SHAppBarMessage(ABM_GETTASKBARPOS, &mut pos) } != 0;
    if pos_ok && pos.uEdge == ABE_BOTTOM && !autohide {
        let (x, y, w, h) = rect_local(pos.rc, host);
        if h >= 8.0 {
            if let Some(dock) = dock_surface(x, y, w, h, 2.0, false) {
                return Some(dock);
            }
        }
    }
    if autohide {
        return None;
    }
    let height = monitor_bottom_gap(host);
    if height >= 8.0 {
        dock_surface(
            0.0,
            host.screen_h - height,
            host.screen_w,
            height,
            2.0,
            true,
        )
    } else {
        None
    }
}

fn foreground_fullscreen(host: &BoundDisplay, our_pid: u32) -> bool {
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.is_invalid() {
        return false;
    }
    let pid = window_pid(hwnd);
    if pid == 0 || pid == our_pid {
        return false;
    }
    let name = class_name(hwnd);
    if matches!(name.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd") {
        return false;
    }
    frame_rect(hwnd).is_some_and(|rect| covers_host(rect, host))
}

pub fn capture(host: &BoundDisplay, keep_fullscreen: bool) -> PlatformSample {
    let _ = keep_fullscreen;
    let mut hwnds: Vec<HWND> = Vec::with_capacity(crate::snow::MAX_SCANNED_WINDOWS);
    let mut slot = HwndSlot {
        ptr: hwnds.as_mut_ptr(),
        len: 0,
        cap: hwnds.capacity().min(crate::snow::MAX_SCANNED_WINDOWS),
    };
    let listed = unsafe {
        EnumWindows(Some(push_hwnd), LPARAM(&mut slot as *mut HwndSlot as isize)).is_ok()
    };
    if !listed {
        return PlatformSample::default();
    }
    let written = slot.len.min(slot.cap);
    // 回调只在 len < cap 时写入，缓冲区没有重新分配。
    unsafe { hwnds.set_len(written) };

    let our_pid = std::process::id();
    let mut windows = Vec::new();
    let mut occluders = Vec::new();
    let mut budget = crate::snow::ScanBudget::default();
    for hwnd in hwnds {
        if budget.should_stop() || !budget.begin_item() {
            break;
        }
        if hwnd.is_invalid()
            || !unsafe { IsWindowVisible(hwnd).as_bool() }
            || unsafe { IsIconic(hwnd).as_bool() }
        {
            continue;
        }
        if window_pid(hwnd) == our_pid {
            continue;
        }
        let style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 };
        let tool = (style & WS_EX_TOOLWINDOW.0) != 0;
        let appwindow = (style & WS_EX_APPWINDOW.0) != 0;
        if tool && !appwindow {
            continue;
        }
        if (style & WS_EX_NOACTIVATE.0) != 0 {
            continue;
        }
        if is_cloaked(hwnd) {
            continue;
        }
        let name = class_name(hwnd);
        if is_shell_class(&name) {
            continue;
        }
        if name == "ApplicationFrameWindow" && !has_real_child(hwnd) {
            continue;
        }
        let Some(rect) = frame_rect(hwnd) else {
            continue;
        };
        let (x, y, w, h) = rect_local(rect, host);
        if !w.is_finite() || !h.is_finite() || w < 80.0 || h < 40.0 {
            continue;
        }
        let maximized = w >= host.screen_w * 0.92 && h >= host.screen_h * 0.85;
        if maximized {
            if budget.accept_occluder() {
                occluders.push(SnowOccluderDto {
                    z_order: occluders.len() as u32,
                    x,
                    y,
                    w,
                    h,
                });
            }
        } else if budget.accept_window() {
            windows.push(SnowWindowDto {
                id: hwnd.0 as usize as u64,
                x,
                y,
                w,
                h,
            });
        }
        if budget.should_stop() {
            break;
        }
    }
    let (windows, occluders) = crate::snow::cap_surfaces(windows, occluders);
    let fullscreen = quns_fullscreen() || foreground_fullscreen(host, our_pid);
    PlatformSample {
        windows,
        occluders,
        dock: taskbar_dock(host),
        fullscreen,
        battery_saver: battery_saver(),
        front_pid: window_pid(unsafe { GetForegroundWindow() }),
    }
}
