// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Windows 飘雪表面采集：顶层窗口、任务栏与省电状态。

use std::ffi::c_void;
use std::mem::size_of;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::OnceLock;

use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{BOOL, HINSTANCE, HWND, LPARAM, POINT, RECT, RPC_E_CHANGED_MODE};
use windows::Win32::Graphics::Dwm::{
    DwmGetWindowAttribute, DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CLOAKED,
    DWMWA_EXTENDED_FRAME_BOUNDS, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DEFAULT, DWMWCP_DONOTROUND,
    DWMWCP_ROUND, DWMWCP_ROUNDSMALL,
};
use windows::Win32::Graphics::Gdi::{
    ClientToScreen, CombineRgn, CreateRectRgn, DeleteObject, GetMonitorInfoW, MonitorFromPoint,
    MonitorFromWindow, SetWindowRgn, HMONITOR, HRGN, MONITORINFO, MONITOR_DEFAULTTONULL, RGN_DIFF,
    RGN_ERROR,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
};
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetCapture, ReleaseCapture};
use windows::Win32::UI::Shell::{
    IVirtualDesktopManager, SHAppBarMessage, SHQueryUserNotificationState, VirtualDesktopManager,
    ABE_BOTTOM, ABE_LEFT, ABE_RIGHT, ABE_TOP, ABM_GETAUTOHIDEBAREX, APPBARDATA,
    QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumChildWindows, EnumWindows, FindWindowExW, GetAncestor, GetClassInfoExW, GetClassLongPtrW,
    GetClassNameW, GetClientRect, GetForegroundWindow, GetGUIThreadInfo, GetLayeredWindowAttributes,
    GetPhysicalCursorPos, GetShellWindow, GetWindowDisplayAffinity, GetWindowLongPtrW, GetWindowRect,
    GetWindowThreadProcessId, IsIconic, IsWindowVisible, IsZoomed, RegisterClassExW,
    SetWindowDisplayAffinity, SetWindowLongPtrW, SetWindowPos, ShowWindow, SystemParametersInfoW,
    CS_CLASSDC, CS_OWNDC, GA_ROOT, GCL_STYLE, GUI_INMENUMODE, GUI_INMOVESIZE,
    GUI_POPUPMENUMODE, GUI_SYSTEMMENUMODE, GUITHREADINFO, GWLP_HINSTANCE, GWL_EXSTYLE, HWND_TOP, HWND_TOPMOST,
    LAYERED_WINDOW_ATTRIBUTES_FLAGS, LWA_ALPHA, SPI_GETCLIENTAREAANIMATION, SWP_FRAMECHANGED,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE,
    SW_SHOWNOACTIVATE, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, WDA_EXCLUDEFROMCAPTURE, WDA_NONE,
    WINDOW_DISPLAY_AFFINITY, WNDCLASSEXW, WS_EX_APPWINDOW, WS_EX_LAYERED, WS_EX_NOACTIVATE,
    WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_EX_CLIENTEDGE, WS_EX_DLGMODALFRAME,
    WS_EX_STATICEDGE, WS_EX_WINDOWEDGE, GWL_STYLE, WS_CAPTION, WS_MAXIMIZE,
    WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
};

use crate::snow::{
    dock_surface, windows_local, BoundDisplay, DockSide, Foreground, PlatformSample,
    ScreenCaptureHide, SnowDockDto, SnowRect, WindowsScan, WindowsShell,
};

mod location;
pub(crate) use location::DragWake;

const OVERLAY_CLASS: &str = "VibePaw Snow Overlay";
const DC_STYLES: u32 = CS_CLASSDC.0 | CS_OWNDC.0;

#[repr(C)]
struct OsVersion {
    size: u32,
    major: u32,
    minor: u32,
    build: u32,
    platform: u32,
    service_pack: [u16; 128],
}

#[link(name = "ntdll")]
extern "system" {
    fn RtlGetVersion(version: *mut OsVersion) -> i32;
}

fn nt_build() -> Option<u32> {
    static BUILD: OnceLock<Option<u32>> = OnceLock::new();
    *BUILD.get_or_init(|| {
        let mut version = OsVersion {
            size: size_of::<OsVersion>() as u32,
            major: 0,
            minor: 0,
            build: 0,
            platform: 0,
            service_pack: [0; 128],
        };
        (unsafe { RtlGetVersion(&mut version) } == 0 && version.major >= 10 && version.build != 0)
            .then_some(version.build)
    })
}

fn capture_support(build: Option<u32>) -> ScreenCaptureHide {
    match build {
        Some(19041..) => ScreenCaptureHide::supported(),
        Some(_) => ScreenCaptureHide::unsupported("windowsBuildTooOld"),
        None => ScreenCaptureHide::unsupported("windowsBuildUnknown"),
    }
}

pub(crate) fn screen_capture_support() -> ScreenCaptureHide {
    capture_support(nt_build())
}

fn verified_affinity(
    hide: bool,
    build: Option<u32>,
    mut set_and_read: impl FnMut(WINDOW_DISPLAY_AFFINITY) -> Option<u32>,
) -> bool {
    if hide && capture_support(build).support != "supported" {
        return false;
    }
    let value = if hide {
        WDA_EXCLUDEFROMCAPTURE
    } else {
        WDA_NONE
    };
    set_and_read(value) == Some(value.0)
}

pub(crate) fn set_capture_exclusion(raw: usize, hide: bool) -> bool {
    let Some(hwnd) = overlay_hwnd(raw) else {
        return false;
    };
    verified_affinity(hide, nt_build(), |value| unsafe {
        SetWindowDisplayAffinity(hwnd, value).ok()?;
        let mut applied = 0;
        GetWindowDisplayAffinity(hwnd, &mut applied).ok()?;
        Some(applied)
    })
}

pub(crate) fn register_overlay_class(main_raw: usize) -> Result<&'static str, String> {
    let main = window_on_owning_thread(main_raw).ok_or("Main HWND is not on the UI thread")?;
    unsafe {
        let name = WindowClass::read(main);
        if name.len == 0 {
            return Err("Could not read the Tao window class".into());
        }
        let module = HINSTANCE(GetWindowLongPtrW(main, GWLP_HINSTANCE) as *mut c_void);
        let class_name: Vec<_> = OVERLAY_CLASS.encode_utf16().chain([0]).collect();
        let class_pcw = PCWSTR(class_name.as_ptr());
        let mut source = WNDCLASSEXW {
            cbSize: size_of::<WNDCLASSEXW>() as u32,
            ..Default::default()
        };
        GetClassInfoExW(module, PCWSTR(name.buf.as_ptr()), &mut source)
            .map_err(|e| e.to_string())?;
        let mut existing = WNDCLASSEXW {
            cbSize: source.cbSize,
            ..Default::default()
        };
        if GetClassInfoExW(module, class_pcw, &mut existing).is_ok() {
            if existing.style.0 & DC_STYLES == 0
                && existing.lpfnWndProc.map(|f| f as usize)
                    == source.lpfnWndProc.map(|f| f as usize)
            {
                return Ok(OVERLAY_CLASS);
            }
            return Err("Unexpected pre-existing snow overlay window class".into());
        }
        // Tao's named builder reuses an already registered class. Keep its window procedure,
        // but give the overlay its own class without CS_OWNDC; never mutate the shared class.
        source.style.0 &= !DC_STYLES;
        source.lpszClassName = class_pcw;
        if RegisterClassExW(&source) == 0 {
            return Err(format!(
                "Could not register the snow HWND class: {}",
                windows::core::Error::from_win32()
            ));
        }
    }
    Ok(OVERLAY_CLASS)
}

pub(crate) fn configure_overlay(raw: usize) -> bool {
    let Some(hwnd) = overlay_hwnd(raw) else {
        return false;
    };
    apply_win11_frameless_dwm_attrs(hwnd);
    true
}

/// 消除 Windows 11 无边框透明弹窗（主宠、扇形右键菜单、快捷菜单）的 1px 灰色系统描边与圆角裁切伪影
pub(crate) fn configure_transparent_popup(raw: usize) -> bool {
    let Some(hwnd) = window_on_owning_thread(raw) else {
        return false;
    };
    apply_win11_frameless_dwm_attrs(hwnd);
    true
}

fn apply_win11_frameless_dwm_attrs(hwnd: HWND) {
    if nt_build().is_some_and(|build| build >= 22000) {
        let corners = DWMWCP_DONOTROUND.0;
        let no_border = 0xFFFF_FFFEu32; // DWMWA_COLOR_NONE
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                (&corners as *const i32).cast(),
                4,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                (&no_border as *const u32).cast(),
                4,
            );
        }
    }
}

pub fn logical_origin(phys_x: f64, phys_y: f64, scale: f64) -> (f64, f64) {
    windows_local(phys_x, phys_y, 0.0, 0.0, scale)
}

fn window_on_owning_thread(raw: usize) -> Option<HWND> {
    let hwnd = HWND(raw as *mut c_void);
    (!hwnd.is_invalid() && unsafe { GetWindowThreadProcessId(hwnd, None) == GetCurrentThreadId() })
        .then_some(hwnd)
}

fn overlay_hwnd(raw: usize) -> Option<HWND> {
    let hwnd = window_on_owning_thread(raw)?;
    (unsafe {
        GetAncestor(hwnd, GA_ROOT) == hwnd
            && GetClassLongPtrW(hwnd, GCL_STYLE) as u32 & DC_STYLES == 0
    } && window_pid(hwnd) == std::process::id()
        && WindowClass::read(hwnd).is(OVERLAY_CLASS))
    .then_some(hwnd)
}

pub fn set_overlay_passthrough(raw: usize, ignore: bool) -> bool {
    let Some(hwnd) = overlay_hwnd(raw) else {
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
        if (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 & checked) != desired {
            return false;
        }
        if ignore {
            let capture = GetCapture();
            if !capture.is_invalid() && GetAncestor(capture, GA_ROOT) == hwnd {
                let _ = ReleaseCapture();
            }
            return SetWindowRgn(hwnd, HRGN::default(), true) != 0;
        }
        true
    }
}

pub fn set_overlay_visible(raw: usize, visible: bool) -> bool {
    // Hiding remains available if a style/class verification has failed.
    let Some(hwnd) = (if visible {
        overlay_hwnd(raw)
    } else {
        window_on_owning_thread(raw)
    }) else {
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

/// 不抢焦点地显示或隐藏普通顶级窗口（供全屏看视频自动隐藏/恢复主宠窗口使用）
pub(crate) fn set_window_visible_no_activate(raw: usize, visible: bool) -> bool {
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
    let Some(hwnd) = overlay_hwnd(raw) else {
        return false;
    };
    let target = host_rect(host);
    let place = |rect: RECT| unsafe {
        SetWindowPos(
            hwnd,
            None,
            rect.left,
            rect.top,
            rect.right - rect.left,
            rect.bottom - rect.top,
            SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOOWNERZORDER,
        )
        .is_ok()
    };
    if !place(target) {
        return false;
    }
    let Some(client) = client_rect_in_screen(hwnd) else {
        return false;
    };
    if client == target {
        return true;
    }
    let mut outer = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut outer).is_err() } {
        return false;
    }
    place(RECT {
        left: outer.left + target.left - client.left,
        top: outer.top + target.top - client.top,
        right: outer.right + target.right - client.right,
        bottom: outer.bottom + target.bottom - client.bottom,
    }) && client_rect_in_screen(hwnd) == Some(target)
}

fn client_rect_in_screen(hwnd: HWND) -> Option<RECT> {
    let mut rect = RECT::default();
    let mut origin = POINT::default();
    unsafe {
        GetClientRect(hwnd, &mut rect).ok()?;
        ClientToScreen(hwnd, &mut origin).ok().ok()?;
    }
    Some(RECT {
        left: origin.x,
        top: origin.y,
        right: origin.x + rect.right,
        bottom: origin.y + rect.bottom,
    })
}

pub(crate) fn set_capture_area(raw: usize, host: &BoundDisplay, exclusions: &[SnowRect]) -> bool {
    let Some(hwnd) = overlay_hwnd(raw) else {
        return false;
    };
    let mut outer = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut outer).is_err() } {
        return false;
    }
    let target = host_rect(host);
    let x = target.left - outer.left;
    let y = target.top - outer.top;
    unsafe {
        let region = CreateRectRgn(
            x,
            y,
            x + target.right - target.left,
            y + target.bottom - target.top,
        );
        if region.is_invalid() {
            return false;
        }
        for rect in exclusions {
            let cut = CreateRectRgn(
                x + (rect.x * host.scale).floor() as i32,
                y + (rect.y * host.scale).floor() as i32,
                x + ((rect.x + rect.w) * host.scale).ceil() as i32,
                y + ((rect.y + rect.h) * host.scale).ceil() as i32,
            );
            if cut.is_invalid() {
                let _ = DeleteObject(region);
                return false;
            }
            let ok = CombineRgn(region, region, cut, RGN_DIFF) != RGN_ERROR;
            let _ = DeleteObject(cut);
            if !ok {
                let _ = DeleteObject(region);
                return false;
            }
        }
        if SetWindowRgn(hwnd, region, true) != 0 {
            return true; // User32 owns the region after success.
        }
        let _ = DeleteObject(region);
        false
    }
}

struct EnumCapture<'a> {
    host: &'a BoundDisplay,
    our_pid: u32,
    shell: WindowsShell,
    scan: WindowsScan,
    desktop: DesktopProbe,
    first_regular: Option<Foreground>,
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
    desktop: &'a mut DesktopProbe,
    found: bool,
    frame: RECT,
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
            && probe.desktop.visible(hwnd)
            && !transparent_layered(hwnd, GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32)
            && {
                let class = WindowClass::read(hwnd);
                [
                    "Windows.UI.Core.CoreWindow",
                    "Windows.UI.Composition.DesktopWindowContentBridge",
                ]
                .iter()
                .any(|name| class.is(name))
            }
            && GetWindowRect(hwnd, &mut rect).is_ok()
            && rect
                .right
                .min(probe.frame.right)
                .saturating_sub(rect.left.max(probe.frame.left))
                > 40
            && rect
                .bottom
                .min(probe.frame.bottom)
                .saturating_sub(rect.top.max(probe.frame.top))
                > 20;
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

fn is_cloaked(hwnd: HWND) -> Option<bool> {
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
    ok.then_some(cloaked != 0)
}

#[derive(Default)]
struct DesktopProbe {
    manager: Option<IVirtualDesktopManager>,
    initialized: bool,
    attempted: bool,
    queries: u8,
}

impl Drop for DesktopProbe {
    fn drop(&mut self) {
        drop(self.manager.take());
        if self.initialized {
            unsafe { CoUninitialize() };
        }
    }
}

impl DesktopProbe {
    fn visible(&mut self, hwnd: HWND) -> bool {
        if let Some(cloaked) = is_cloaked(hwnd) {
            return !cloaked;
        }
        if self.queries >= 24 {
            return false;
        }
        self.queries += 1;
        unsafe {
            if !self.attempted {
                self.attempted = true;
                let status = CoInitializeEx(None, COINIT_MULTITHREADED);
                self.initialized = status.is_ok();
                if self.initialized || status == RPC_E_CHANGED_MODE {
                    self.manager =
                        CoCreateInstance(&VirtualDesktopManager, None, CLSCTX_INPROC_SERVER).ok();
                }
            }
            self.manager
                .as_ref()
                .and_then(|manager| {
                    let root = GetAncestor(hwnd, GA_ROOT);
                    manager.IsWindowOnCurrentVirtualDesktop(root).ok()
                })
                .is_some_and(|visible| visible.as_bool())
        }
    }
}

fn transparent_layered(hwnd: HWND, style: u32) -> bool {
    if style & WS_EX_LAYERED.0 == 0 {
        return false;
    }
    let mut alpha = 255;
    let mut flags = LAYERED_WINDOW_ATTRIBUTES_FLAGS(0);
    (unsafe { GetLayeredWindowAttributes(hwnd, None, Some(&mut alpha), Some(&mut flags)).is_ok() })
        && (flags.0 & LWA_ALPHA.0 != 0 && alpha == 0)
}

fn extended_frame(hwnd: HWND) -> Option<RECT> {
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
    (ok && rect.right > rect.left && rect.bottom > rect.top).then_some(rect)
}

fn fallback_frame(hwnd: HWND) -> Option<RECT> {
    let mut rect = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut rect).ok().map(|()| rect) }
}

fn frame_rect(hwnd: HWND) -> Option<RECT> {
    extended_frame(hwnd).or_else(|| fallback_frame(hwnd))
}

// The preference is a hint, not a measured mask. Do not infer corners from
// GetWindowRect (which may contain invisible resize borders), popup styles,
// layered content, maximized windows or a failed DWM read.
fn standard_frame(style: u32) -> bool {
    let frame = WS_CAPTION.0 | WS_THICKFRAME.0;
    style & (frame | WS_MAXIMIZE.0 | WS_POPUP.0) == frame
}

fn corner_hint(hwnd: HWND, ex_style: u32) -> Option<u8> {
    if !matches!(nt_build(), Some(22000..))
        || ex_style & (WS_EX_LAYERED.0 | WS_EX_TOOLWINDOW.0) != 0
    {
        return None;
    }
    let style = unsafe { GetWindowLongPtrW(hwnd, GWL_STYLE) } as u32;
    if !standard_frame(style) {
        return None;
    }
    let mut pref = DWMWCP_DONOTROUND.0;
    unsafe {
        DwmGetWindowAttribute(
            hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, std::ptr::addr_of_mut!(pref).cast(),
            size_of::<i32>() as u32,
        ).ok()?;
    }
    preferred_corner(pref, style)
}

// DWM coordinates here are DIPs. A default preference is not an explicit
// request for the larger corner; only assume the smaller supported radius
// on a conventional caption with a system menu.
fn preferred_corner(pref: i32, style: u32) -> Option<u8> {
    if pref == DWMWCP_ROUND.0 {
        Some(8)
    } else if pref == DWMWCP_ROUNDSMALL.0
        || (pref == DWMWCP_DEFAULT.0 && style & WS_SYSMENU.0 != 0)
    {
        Some(4)
    } else {
        None
    }
}

fn has_real_child(
    hwnd: HWND,
    frame: RECT,
    scan: &mut WindowsScan,
    desktop: &mut DesktopProbe,
) -> bool {
    if !scan.continue_listing() {
        return false;
    }
    let mut probe = ChildProbe {
        scan,
        desktop,
        frame,
        found: false,
    };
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
    if unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) } == 0 {
        return 0;
    }
    pid
}

fn current_shell_window() -> WindowsShell {
    let hwnd = unsafe { GetShellWindow() };
    if hwnd.is_invalid() {
        return WindowsShell::default();
    }
    let pid = window_pid(hwnd);
    if unsafe { GetShellWindow() } != hwnd {
        return WindowsShell::default();
    }
    WindowsShell { hwnd: hwnd.0 as usize, pid }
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

// Chromium fullscreen removes frame styles and fills rcMonitor, but can
// retain WS_MAXIMIZE from the pre-fullscreen window. The client area proves
// this is more than a framed maximized window with a hidden taskbar.
// Don't use global presentation state to hide snow on a different monitor.
fn fullscreen_bounds(
    host: &BoundDisplay,
    frame: RECT,
    zoomed: bool,
    window_style: u32,
    ex_style: u32,
    client: impl FnOnce() -> Option<RECT>,
) -> bool {
    if !covers_host(frame, host) {
        return false;
    }
    if !zoomed {
        return true;
    }
    let frame_bits = WS_CAPTION.0 | WS_THICKFRAME.0;
    let edge_bits = WS_EX_CLIENTEDGE.0 | WS_EX_DLGMODALFRAME.0 | WS_EX_STATICEDGE.0 | WS_EX_WINDOWEDGE.0;
    window_style != 0
        && (window_style & frame_bits) == 0
        && (ex_style & edge_bits) == 0
        && client().is_some_and(|pixel_rect| pixel_rect == host_rect(host))
}

pub(crate) fn trail_fullscreen(host: &BoundDisplay) -> bool {
    if host_monitor(host).is_none() || unsafe { SHQueryUserNotificationState() }
        .map_or(true, |state| state == QUNS_RUNNING_D3D_FULL_SCREEN)
    {
        return true;
    }
    // A fullscreen window on the target monitor need not be the foreground window.
    let mut scan = TrailWindowScan {
        host, shell: current_shell_window(), budget: TrailWindowBudget::default(), blocked: false,
    };
    let listed = unsafe {
        EnumWindows(Some(check_trail_window), LPARAM(&mut scan as *mut TrailWindowScan<'_> as isize))
    };
    scan.blocked || listed.is_err()
}

struct TrailWindowScan<'a> {
    host: &'a BoundDisplay,
    shell: WindowsShell,
    budget: TrailWindowBudget,
    blocked: bool,
}

// EnumWindows includes invisible utility windows (often hundreds for a single
// browser session). Bound those cheap checks separately from the DWM probes.
// Exhausting either budget is still an incomplete scan, never a safe verdict.
#[derive(Default)]
struct TrailWindowBudget {
    enumerated: usize,
    visible: usize,
}

impl TrailWindowBudget {
    fn blocked(&mut self, visible: bool, inspect: impl FnOnce() -> bool) -> bool {
        self.enumerated += 1;
        if self.enumerated > crate::snow::MAX_SCANNED_WINDOWS * 16 {
            return true;
        }
        if !visible {
            return false;
        }
        self.visible += 1;
        self.visible > crate::snow::MAX_SCANNED_WINDOWS || inspect()
    }
}

unsafe extern "system" fn check_trail_window(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let scan = &mut *(lparam.0 as *mut TrailWindowScan<'_>);
    let visible = IsWindowVisible(hwnd).as_bool() && !IsIconic(hwnd).as_bool();
    scan.blocked = scan.budget.blocked(visible, || {
        match catch_unwind(AssertUnwindSafe(|| trail_window_blocks(hwnd, scan.host, scan.shell))) {
            Ok(blocked) => blocked,
            Err(payload) => {
                std::mem::forget(payload);
                true
            }
        }
    });
    BOOL(i32::from(!scan.blocked))
}

fn trail_window_blocks(hwnd: HWND, host: &BoundDisplay, shell: WindowsShell) -> bool {
    trail_geometry_blocks(frame_rect(hwnd), || is_cloaked(hwnd), |rect| {
        trail_frame_blocks(rect, host, hwnd, shell, || WindowClass::read(hwnd), || window_pid(hwnd))
    }, |first| {
        // A visible zero-area helper cannot cover the display. Confirm that a
        // successful WindowRect read is stable and not contradicted by DWM.
        let owner = || {
            let mut pid = 0;
            let thread = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
            (thread != 0 && pid != 0).then_some((thread, pid))
        };
        let Some(before) = owner() else { return false };
        extended_frame(hwnd).is_none()
            && fallback_frame(hwnd).is_some_and(|again| {
                (again.left, again.top, again.right, again.bottom)
                    == (first.left, first.top, first.right, first.bottom)
            })
            && owner() == Some(before)
    })
}

fn trail_geometry_blocks(
    frame: Option<RECT>,
    cloaked: impl FnOnce() -> Option<bool>,
    covers: impl FnOnce(RECT) -> bool,
    confirmed_empty: impl FnOnce(RECT) -> bool,
) -> bool {
    // Unavailable or inverted geometry is not evidence of an empty window.
    // Skip only a stable, verified zero-area frame or confirmed cloaking.
    let blocks = match frame {
        Some(rect) if rect.right > rect.left && rect.bottom > rect.top => covers(rect),
        Some(rect) if rect.right >= rect.left && rect.bottom >= rect.top => !confirmed_empty(rect),
        _ => true,
    };
    blocks && cloaked() != Some(true)
}

fn trail_frame_blocks(
    rect: RECT,
    host: &BoundDisplay,
    hwnd: HWND,
    shell: WindowsShell,
    read_class: impl FnOnce() -> WindowClass,
    owner_pid: impl FnOnce() -> u32,
) -> bool {
    let covers_target = f64::from(rect.left) <= host.phys_x + 2.0
        && f64::from(rect.top) <= host.phys_y + 2.0
        && f64::from(rect.right) >= host.phys_x + host.phys_w - 2.0
        && f64::from(rect.bottom) >= host.phys_y + host.phys_h - 2.0;
    if !covers_target {
        return false;
    }
    let class = read_class();
    if class.is(OVERLAY_CLASS) {
        return owner_pid() != std::process::id();
    }
    !shell.exempts(hwnd.0 as usize, owner_pid, |name| class.is(name))
}

pub(crate) fn trail_environment() -> PlatformSample {
    PlatformSample {
        battery_saver: battery_saver(),
        reduced_motion: reduced_motion(),
        ..PlatformSample::default()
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

fn host_rect(host: &BoundDisplay) -> RECT {
    let left = host.phys_x.round() as i32;
    let top = host.phys_y.round() as i32;
    RECT {
        left,
        top,
        right: left + host.phys_w.round() as i32,
        bottom: top + host.phys_h.round() as i32,
    }
}

fn host_monitor(host: &BoundDisplay) -> Option<HMONITOR> {
    let rect = host_rect(host);
    let center = POINT {
        x: rect.left + (rect.right - rect.left) / 2,
        y: rect.top + (rect.bottom - rect.top) / 2,
    };
    let monitor = unsafe { MonitorFromPoint(center, MONITOR_DEFAULTTONULL) };
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    (!monitor.is_invalid()
        && unsafe { GetMonitorInfoW(monitor, &mut info).as_bool() }
        && info.rcMonitor == rect)
        .then_some(monitor)
}

fn clip_to_host(rect: RECT, host: &BoundDisplay) -> Option<SnowRect> {
    let bounds = host_rect(host);
    let clipped = RECT {
        left: rect.left.max(bounds.left),
        top: rect.top.max(bounds.top),
        right: rect.right.min(bounds.right),
        bottom: rect.bottom.min(bounds.bottom),
    };
    if clipped.right <= clipped.left || clipped.bottom <= clipped.top {
        return None;
    }
    let (x, y, w, h) = rect_local(clipped, host);
    Some(SnowRect { x, y, w, h })
}

fn hot_edge(bounds: RECT, edge: u32, thickness: i32) -> RECT {
    let thickness = thickness.max(8);
    match edge {
        ABE_LEFT => RECT {
            right: bounds.left + thickness,
            ..bounds
        },
        ABE_TOP => RECT {
            bottom: bounds.top + thickness,
            ..bounds
        },
        ABE_RIGHT => RECT {
            left: bounds.right - thickness,
            ..bounds
        },
        _ => RECT {
            top: bounds.bottom - thickness,
            ..bounds
        },
    }
}

#[derive(Default)]
pub(crate) struct TaskbarGeometry {
    auto_hide_bottom: bool,
    dock: Option<SnowDockDto>,
    pub(crate) exclusions: Vec<SnowRect>,
}

pub(crate) fn taskbar_geometry(host: &BoundDisplay) -> Option<TaskbarGeometry> {
    let monitor = host_monitor(host)?;
    Some(taskbars_on_monitor(host, monitor))
}

fn taskbars_on_monitor(host: &BoundDisplay, monitor: HMONITOR) -> TaskbarGeometry {
    let mut result = TaskbarGeometry::default();
    for class in [w!("Shell_TrayWnd"), w!("Shell_SecondaryTrayWnd")] {
        let mut prev = HWND::default();
        for _ in 0..32 {
            let Ok(hwnd) = (unsafe { FindWindowExW(None, prev, class, PCWSTR::null()) }) else {
                break;
            };
            prev = hwnd;
            if unsafe {
                !IsWindowVisible(hwnd).as_bool()
                    || MonitorFromWindow(hwnd, MONITOR_DEFAULTTONULL) != monitor
            } {
                continue;
            }
            let mut rect = RECT::default();
            if unsafe { GetWindowRect(hwnd, &mut rect).is_err() } {
                continue;
            }
            if let Some(exclusion) = clip_to_host(rect, host) {
                result.exclusions.push(exclusion);
            }
            if result.dock.is_none() {
                result.dock = taskbar_from_rect(rect, None, host);
            }
        }
    }
    let bounds = host_rect(host);
    for edge in [ABE_LEFT, ABE_TOP, ABE_RIGHT, ABE_BOTTOM] {
        let mut bar = APPBARDATA {
            cbSize: size_of::<APPBARDATA>() as u32,
            uEdge: edge,
            rc: bounds,
            ..Default::default()
        };
        let hwnd = HWND(unsafe { SHAppBarMessage(ABM_GETAUTOHIDEBAREX, &mut bar) } as *mut c_void);
        if hwnd.is_invalid() {
            continue;
        }
        result.auto_hide_bottom |= edge == ABE_BOTTOM;
        // EX identifies the owning monitor even if the retracted HWND overlaps its neighbor.
        let mut rect = RECT::default();
        let thickness = if unsafe { GetWindowRect(hwnd, &mut rect).is_ok() } {
            if matches!(edge, ABE_TOP | ABE_BOTTOM) {
                rect.bottom - rect.top
            } else {
                rect.right - rect.left
            }
        } else {
            8
        };
        // Reserve the revealed bar's depth as well as the triggering edge: otherwise it can
        // animate under an already interactive HWND between the Explorer and sampler ticks.
        if let Some(rect) = clip_to_host(hot_edge(bounds, edge, thickness), host) {
            result.exclusions.push(rect);
        }
    }
    result
}

pub(crate) fn capture_pointer_allowed(host: &BoundDisplay, exclusions: &[SnowRect]) -> bool {
    let mut point = POINT::default();
    if unsafe { GetPhysicalCursorPos(&mut point).is_err() } {
        return false;
    }
    let (x, y) = windows_local(
        point.x.into(),
        point.y.into(),
        host.phys_x,
        host.phys_y,
        host.scale,
    );
    x >= 0.0
        && y >= 0.0
        && x < host.screen_w
        && y < host.screen_h
        && !exclusions.iter().any(|rect| rect.contains(x, y))
}

fn window_fullscreen(
    hwnd: HWND,
    pid: u32,
    host: &BoundDisplay,
    our_pid: u32,
    monitor: Option<HMONITOR>,
    shell: WindowsShell,
    desktop: &mut DesktopProbe,
) -> bool {
    let on_monitor = || monitor
        .is_some_and(|hm| unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONULL) == hm });
    if hwnd.is_invalid() || pid == 0 || pid == our_pid || !on_monitor()
    {
        return false;
    }
    let class = WindowClass::read(hwnd);
    let style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 };
    if shell.exempts(hwnd.0 as usize, || pid, |name| class.is(name))
        || !desktop.visible(hwnd)
        || unsafe { !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() }
        || (style & WS_EX_TRANSPARENT.0) != 0
        || transparent_layered(hwnd, style)
    {
        return false;
    }
    let Some(rect) = frame_rect(hwnd) else { return false };
    let zoomed = unsafe { IsZoomed(hwnd).as_bool() };
    let window_style = if zoomed { unsafe { GetWindowLongPtrW(hwnd, GWL_STYLE) as u32 } } else { 0 };
    fullscreen_bounds(host, rect, zoomed, window_style, style, || client_rect_in_screen(hwnd))
        && window_pid(hwnd) == pid
        && on_monitor()
}

fn sample_window(hwnd: HWND, capture: &mut EnumCapture<'_>) {
    if hwnd.is_invalid()
        || !unsafe { IsWindowVisible(hwnd).as_bool() }
        || unsafe { IsIconic(hwnd).as_bool() }
    {
        return;
    }
    let pid = window_pid(hwnd);
    if pid == capture.our_pid {
        return;
    }
    let class = WindowClass::read(hwnd);
    let style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 };
    if capture.shell.exempts(hwnd.0 as usize, || pid, |name| class.is(name))
        || class.is("Windows.UI.Core.CoreWindow")
        || !capture.desktop.visible(hwnd)
        || (style & WS_EX_TRANSPARENT.0) != 0
        || transparent_layered(hwnd, style)
    {
        return;
    }
    let frame = extended_frame(hwnd);
    let Some(rect) = frame.or_else(|| fallback_frame(hwnd)) else {
        return;
    };
    let (x, y, w, h) = rect_local(rect, capture.host);
    if w < 80.0
        || h < 40.0
        || x >= capture.host.screen_w
        || y >= capture.host.screen_h
        || x + w <= 0.0
        || y + h <= 0.0
        || (class.is("ApplicationFrameWindow")
            && !has_real_child(hwnd, rect, &mut capture.scan, &mut capture.desktop))
    {
        return;
    }
    let tool = (style & WS_EX_TOOLWINDOW.0) != 0 && (style & WS_EX_APPWINDOW.0) == 0;
    let regular = !tool && (style & WS_EX_NOACTIVATE.0) == 0;
    if let Some(win) = capture.scan.record(hwnd.0 as usize as u64, pid, (x, y, w, h), regular) {
        capture.first_regular.get_or_insert(Foreground { pid, window: win.id });
        // Do not apply a rounded default to snapped work-area edges.
        if frame.is_some() && capture.host.floating_ledge(x, y, w, h) {
            win.corner_radius = corner_hint(hwnd, style);
        }
    }
}

// A title click alone never starts the post-activation fast path. The
// foreground thread must be in the real native move/size loop for this HWND.
pub(crate) fn active_move_loop(expected: Foreground) -> bool {
    active_move_thread(expected).is_some()
}

fn active_move_thread(expected: Foreground) -> Option<u32> {
    if let TitleMoveState::Moving(thread) = held_title_move(expected) {
        return Some(thread);
    }
    None
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TitleMoveState {
    Moving(u32),
    // Only a confirmed held foreground, not a missing or ambiguous HWND.
    Waiting,
    Unknown,
}

fn classify_title_move(thread: u32, hwnd: HWND, info: &GUITHREADINFO) -> TitleMoveState {
    if (info.flags.0 & GUI_INMOVESIZE.0) != 0 {
        return if info.hwndMoveSize == hwnd { TitleMoveState::Moving(thread) } else { TitleMoveState::Unknown };
    }
    let menus = GUI_INMENUMODE.0 | GUI_SYSTEMMENUMODE.0 | GUI_POPUPMENUMODE.0;
    if (info.flags.0 & menus) == 0 && info.hwndActive == hwnd
        && info.hwndMoveSize == HWND::default()
        && (info.hwndCapture == HWND::default() || info.hwndCapture == hwnd)
    {
        TitleMoveState::Waiting
    } else {
        TitleMoveState::Unknown
    }
}

pub(crate) fn held_title_move(expected: Foreground) -> TitleMoveState {
    let hwnd = HWND(expected.window as usize as *mut c_void);
    if hwnd.is_invalid() || !crate::input::dock_primary_held()
        || unsafe { GetForegroundWindow() } != hwnd
    { return TitleMoveState::Unknown; }
    let mut pid = 0;
    let thread = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if thread == 0 || pid == 0 || pid != expected.pid { return TitleMoveState::Unknown; }
    let mut info = GUITHREADINFO {
        cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    if unsafe { GetGUIThreadInfo(thread, &mut info) }.is_err()
        || unsafe { GetForegroundWindow() } != hwnd
        || window_pid(hwnd) != expected.pid || !crate::input::dock_primary_held()
    { return TitleMoveState::Unknown; }
    classify_title_move(thread, hwnd, &info)
}

/// Same frame convention and DPI conversion as the full desktop sample.
/// Only the previously confirmed front window is ever queried here.
pub(crate) fn live_frame(host: &BoundDisplay, focus: Foreground, expected: Foreground) -> Option<SnowRect> {
    let front = foreground();
    let hwnd = HWND(expected.window as usize as *mut c_void);
    if front.pid != focus.pid || front.window != focus.window || hwnd.is_invalid()
        || window_pid(hwnd) != expected.pid
        || !unsafe { IsWindowVisible(hwnd).as_bool() }
        || unsafe { IsIconic(hwnd).as_bool() || IsZoomed(hwnd).as_bool() }
        || is_cloaked(hwnd) != Some(false)
    {
        return None;
    }
    let (x, y, w, h) = rect_local(frame_rect(hwnd)?, host);
    Some(SnowRect { x, y, w, h })
}

fn background_fullscreen_target(
    listed: bool,
    focus_elsewhere: bool,
    enumerated_first: Option<Foreground>,
    windows: &[crate::snow::SnowWindowDto],
) -> Option<Foreground> {
    // Preserve the z-order from the existing scan. Never look past an
    // ordinary foreground window or infer which screen owns unknown focus.
    if !listed || !focus_elsewhere { return None; }
    let front = enumerated_first?;
    windows.first().filter(|w| w.id == front.window && front.pid != 0).map(|_| front)
}

pub fn capture(host: &BoundDisplay) -> PlatformSample {
    let our_pid = std::process::id();
    let mut capture = EnumCapture {
        host,
        our_pid,
        shell: current_shell_window(),
        scan: WindowsScan::new(),
        desktop: DesktopProbe::default(),
        first_regular: None,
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
    let monitor = host_monitor(host);
    let mut sample = capture.scan.finish(listed, || {
        window_fullscreen(
            foreground,
            front_pid,
            host,
            our_pid,
            monitor,
            capture.shell,
            &mut capture.desktop,
        ) && foreground == unsafe { GetForegroundWindow() }
    });
    if !sample.fullscreen && listed && !foreground.is_invalid() {
        let focus_display = unsafe { MonitorFromWindow(foreground, MONITOR_DEFAULTTONULL) };
        let elsewhere = !focus_display.0.is_null() && monitor.is_some_and(|h| h != focus_display);
        if let Some(front) = background_fullscreen_target(listed, elsewhere, capture.first_regular, &sample.windows) {
            let target = HWND(front.window as usize as *mut c_void);
            sample.fullscreen = window_fullscreen(
                target, front.pid, host, our_pid, monitor, capture.shell, &mut capture.desktop,
            ) && foreground == unsafe { GetForegroundWindow() };
        }
    }
    if let Some(monitor) = monitor {
        let taskbar = taskbars_on_monitor(host, monitor);
        sample.measured_bank = listed && front_pid != 0 && !taskbar.auto_hide_bottom
            && taskbar.dock.is_some() && host.bottom_reserved >= 8.0;
        sample.dock = taskbar.dock;
        sample.interaction_exclusions = taskbar.exclusions;
    }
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
    fn waiting_title_requires_a_quiet_exact_foreground_thread() {
        let target = HWND(42usize as _);
        let other = HWND(43usize as _);
        let mut gui = GUITHREADINFO { hwndActive: target, ..Default::default() };
        assert_eq!(classify_title_move(7, target, &gui), TitleMoveState::Waiting);
        gui.hwndCapture = other;
        assert_eq!(classify_title_move(7, target, &gui), TitleMoveState::Unknown);
        gui.hwndCapture = HWND::default();
        gui.hwndActive = other;
        assert_eq!(classify_title_move(7, target, &gui), TitleMoveState::Unknown);
        gui.hwndActive = target;
        gui.flags = GUI_POPUPMENUMODE;
        assert_eq!(classify_title_move(7, target, &gui), TitleMoveState::Unknown);
        gui.flags = GUI_INMOVESIZE;
        gui.hwndMoveSize = other;
        assert_eq!(classify_title_move(7, target, &gui), TitleMoveState::Unknown);
        gui.hwndMoveSize = target;
        assert_eq!(classify_title_move(7, target, &gui), TitleMoveState::Moving(7));
        gui.flags = Default::default(); // stale hwndMoveSize without the flag.
        assert_eq!(classify_title_move(7, target, &gui), TitleMoveState::Unknown);
    }

    #[test]
    fn fullscreen_on_unfocused_display_consults_only_first_regular_sampled_window() {
        let mut scan = WindowsScan::new();
        let background = Foreground { pid: 12, window: 41 };
        let normal = Foreground { pid: 20, window: 19 };
        scan.record(normal.window, normal.pid, (86., 123., 480., 200.), true).unwrap();
        scan.record(background.window, background.pid, (0., 0., 1280., 720.), true).unwrap();
        let sample = scan.finish(true, || false);
        let pick = |listed, elsewhere, w, rr| background_fullscreen_target(listed, elsewhere, w, rr);
        assert!(pick(true, true, Some(background), &sample.windows).is_none(), "cannot look through an ordinary front window");
        assert_eq!(pick(true, true, Some(normal), &sample.windows).unwrap().window, normal.window);
        assert_eq!(pick(true, true, Some(background), &sample.windows[1..]).unwrap().window, background.window);
        assert!(pick(false, true, Some(background), &sample.windows[1..]).is_none(), "incomplete scan");
        assert!(pick(true, false, Some(background), &sample.windows[1..]).is_none(), "same or unknown focus screen");
    }

    #[test]
    fn video_fullscreen_is_per_monitor_even_with_a_residual_maximize_bit() {
        let host = host(); // negative physical origin and 150% scale
        let whole = host_rect(&host);
        let near = RECT { bottom: whole.bottom - 30, ..whole };
        let adjacent = RECT { left: 0, right: 1920, ..whole };
        let offset = RECT { top: whole.top + 1, ..whole };
        let framed = WS_MAXIMIZE.0 | WS_CAPTION.0 | WS_THICKFRAME.0;
        let borderless = WS_MAXIMIZE.0 | WS_SYSMENU.0;
        let avoid_api = || panic!("client rect is only needed for confirmed borderless maximize");
        assert!(fullscreen_bounds(&host, whole, false, 0, 0, avoid_api));
        assert!(fullscreen_bounds(&host, whole, true, borderless, 0, || Some(whole)));
        assert!(!fullscreen_bounds(&host, whole, true, framed, 0, avoid_api), "auto-hidden taskbar");
        assert!(!fullscreen_bounds(&host, whole, true, WS_MAXIMIZE.0 | WS_THICKFRAME.0, 0, avoid_api), "chromeless ordinary maximize retains resize border");
        assert!(!fullscreen_bounds(&host, whole, true, borderless, WS_EX_WINDOWEDGE.0, avoid_api));
        assert!(!fullscreen_bounds(&host, whole, true, 0, 0, avoid_api), "unknown style is not evidence");
        assert!(!fullscreen_bounds(&host, whole, true, borderless, 0, || Some(offset)));
        assert!(!fullscreen_bounds(&host, whole, true, borderless, 0, || None));
        assert!(!fullscreen_bounds(&host, near, true, borderless, 0, avoid_api), "exit to work area");
        assert!(!fullscreen_bounds(&host, adjacent, false, borderless, 0, avoid_api));
    }

    #[test]
    fn only_normal_framed_windows_are_corner_candidates() {
        let frame = WS_CAPTION.0 | WS_THICKFRAME.0;
        assert!(standard_frame(frame));
        assert_eq!(preferred_corner(DWMWCP_DEFAULT.0, frame), None);
        assert_eq!(preferred_corner(DWMWCP_DEFAULT.0, frame | WS_SYSMENU.0), Some(4));
        assert_eq!(preferred_corner(DWMWCP_ROUND.0, frame), Some(8));
        assert_eq!(preferred_corner(DWMWCP_ROUNDSMALL.0, frame), Some(4));
        assert_eq!(preferred_corner(DWMWCP_DONOTROUND.0, frame), None);
        assert_eq!(preferred_corner(-1, frame), None);
        for style in [0, WS_THICKFRAME.0, WS_CAPTION.0, frame | WS_MAXIMIZE.0, frame | WS_POPUP.0] {
            assert!(!standard_frame(style));
        }
    }

    #[test]
    fn trail_scan_skips_hidden_helpers_but_still_checks_late_fullscreen_windows() {
        for blocked in [false, true] {
            crate::snow::assert_fullscreen_probe_on_pointer_route(host(), |_| {
                let mut budget = TrailWindowBudget::default();
                for _ in 0..700 {
                    assert!(!budget.blocked(false, || panic!("hidden window received a DWM probe")));
                }
                for _ in 0..5 {
                    assert!(!budget.blocked(true, || {
                        trail_geometry_blocks(Some(RECT::default()), || Some(true), |_| panic!(), |_| false)
                    }));
                }
                budget.blocked(true, || blocked)
            }, blocked);
        }
        let mut budget = TrailWindowBudget::default();
        for _ in 0..MAX_SCANNED_WINDOWS {
            assert!(!budget.blocked(true, || false));
        }
        assert!(budget.blocked(true, || false));
        let mut budget = TrailWindowBudget::default();
        for _ in 0..MAX_SCANNED_WINDOWS * 16 {
            assert!(!budget.blocked(false, || false));
        }
        assert!(budget.blocked(false, || false));
    }

    #[test]
    fn trail_scan_only_exempts_uncertain_frames_with_confirmed_cloaking() {
        for frame in [None, Some(RECT::default()), Some(host_rect(&host()))] {
            for cloak in [None, Some(false), Some(true)] {
                assert_eq!(trail_geometry_blocks(frame, || cloak, |_| true, |_| false), cloak != Some(true));
            }
        }
        assert!(!trail_geometry_blocks(Some(host_rect(&host())), || panic!(), |_| false, |_| panic!()));
    }

    #[test]
    fn stable_empty_native_frames_cannot_block_the_click_route() {
        let origin = (-1600, -120);
        for (w, h) in [(0, 0), (0, 48), (21, 0)] {
            let empty = RECT { left: origin.0, top: origin.1, right: origin.0 + w, bottom: origin.1 + h };
            for confirm in [false, true] {
                crate::snow::assert_fullscreen_probe_on_pointer_route(host(), |_| {
                    trail_geometry_blocks(Some(empty), || Some(false), |_| panic!(), |rect| {
                        assert_eq!((rect.right, rect.bottom), (origin.0 + w, origin.1 + h));
                        confirm
                    })
                }, !confirm);
            }
        }
        let inverted = RECT { left: 16, top: 16, right: 0, bottom: 9 };
        for bad in [None, Some(inverted)] {
            assert!(trail_geometry_blocks(bad, || None, |_| panic!(), |_| panic!("not a known empty rectangle")));
        }
        for (x, y, w, h) in [(0., 0., 2560., 1600.), (-1600., -120., 1600., 900.)] {
            let mut target = host();
            target.phys_x = x; target.phys_y = y; target.phys_w = w; target.phys_h = h;
            crate::snow::assert_fullscreen_probe_on_pointer_route(target, |mon| {
                trail_geometry_blocks(Some(host_rect(mon)), || Some(false), |rect| {
                    trail_frame_blocks(rect, mon, HWND(4 as *mut _), WindowsShell::default(),
                        || WindowClass { buf: [0; 256], len: 0 }, || 500)
                }, |_| panic!("fullscreen goes through the covering-frame gate"))
            }, true);
        }
    }

    #[test]
    fn fullscreen_shell_lookalikes_block_move_and_down_without_a_verified_owner() {
        let shell = WindowsShell { hwnd: 1, pid: 42 };
        for name in ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"] {
            let read_class = || {
                let mut buf = [0; 256];
                for (slot, unit) in buf.iter_mut().zip(name.encode_utf16()) {
                    *slot = unit;
                }
                WindowClass { buf, len: name.len() }
            };
            for (hwnd, owner, pid, blocked) in [
                (2, shell, 99, true),
                (2, shell, 0, true),
                (2, WindowsShell { pid: 0, ..shell }, 99, true),
                (2, WindowsShell::default(), 42, true),
                (2, shell, 42, false),
                (1, shell, 42, false),
            ] {
                let hwnd = HWND(hwnd as *mut c_void);
                crate::snow::assert_fullscreen_probe_on_pointer_route(host(), |host| {
                    trail_frame_blocks(host_rect(host), host, hwnd, owner, read_class, || pid)
                }, blocked);
            }
        }
    }

    #[test]
    fn child_callback_consumes_the_last_shared_slot_and_then_stops_top_level() {
        let host = host();
        let mut capture = EnumCapture {
            host: &host,
            our_pid: 1,
            shell: WindowsShell::default(),
            scan: WindowsScan::new(),
            desktop: DesktopProbe::default(),
            first_regular: None,
        };
        let capture_ptr = LPARAM(&mut capture as *mut EnumCapture<'_> as isize);
        for _ in 0..MAX_SCANNED_WINDOWS - 1 {
            assert!(unsafe { collect_window(HWND::default(), capture_ptr) }.as_bool());
        }
        let mut probe = ChildProbe {
            scan: &mut capture.scan,
            desktop: &mut capture.desktop,
            found: false,
            frame: RECT::default(),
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

    #[test]
    fn recording_exclusion_requires_a_real_supported_nt_build() {
        for build in [None, Some(17763), Some(18363), Some(19040)] {
            assert_eq!(capture_support(build).support, "unsupported");
            assert!(!verified_affinity(true, build, |_| panic!(
                "0x11 would become a Win10 black box"
            )));
        }
        for build in [19041, 19045, 22000, 22621, 22631, 26100] {
            assert_eq!(capture_support(Some(build)).support, "supported");
            assert!(verified_affinity(true, Some(build), |value| {
                assert_eq!(value.0, 0x11);
                Some(0x11)
            }));
        }
    }

    #[test]
    fn affinity_readback_must_confirm_the_requested_value() {
        let build = Some(22621);
        for actual in [None, Some(0), Some(1)] {
            assert!(!verified_affinity(true, build, |_| actual));
        }
        assert!(!verified_affinity(false, build, |_| Some(0x11)));
        assert!(verified_affinity(false, build, |value| {
            assert_eq!(value.0, 0);
            Some(0)
        }));
    }

    #[test]
    fn autohide_protects_all_four_edges_of_only_the_bound_monitor() {
        let host = host();
        let bounds = host_rect(&host);
        for (edge, x, y) in [
            (ABE_LEFT, 0.0, 300.0),
            (ABE_TOP, 400.0, 0.0),
            (ABE_RIGHT, 1279.0, 300.0),
            (ABE_BOTTOM, 400.0, 719.0),
        ] {
            let band = clip_to_host(hot_edge(bounds, edge, 60), &host).unwrap();
            assert!(band.contains(x, y));
            assert!(!band.contains(640.0, 360.0));
        }
        let other = RECT {
            left: 0,
            right: 1920,
            top: 1040,
            bottom: 1080,
        };
        assert!(clip_to_host(other, &host).is_none());
        let strip = clip_to_host(hot_edge(bounds, ABE_BOTTOM, 0), &host).unwrap();
        assert!(strip.contains(1279.0, 716.0));
    }
}
