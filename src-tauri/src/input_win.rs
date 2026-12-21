// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Windows 全局输入监听：低级钩子（WH_KEYBOARD_LL / WH_MOUSE_LL）。
//!
//! 钩子回调运行在系统输入关键路径上：回调内仅做无锁节流与去重，
//! 通过有界 channel 异步投递给后台线程执行命中测试和 Tauri IPC，避免拖慢全局鼠标与键盘。

use std::cell::RefCell;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{sync_channel, RecvTimeoutError, SyncSender, TrySendError};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use windows::core::{w, Interface, IUnknown, IUnknown_Vtbl, GUID, HRESULT, PCWSTR};
use windows::Win32::Foundation::{
    GetLastError, SetLastError, BOOL, ERROR_SUCCESS, E_NOINTERFACE, E_POINTER, HANDLE, HINSTANCE,
    HWND, LPARAM, LRESULT, POINT, S_OK, WPARAM,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, IAgileObject, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
};
use windows::Win32::System::Power::{
    PowerRegisterSuspendResumeNotification, PowerUnregisterSuspendResumeNotification,
    DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS, HPOWERNOTIFY,
};
use windows::Win32::System::RemoteDesktop::{
    WTSRegisterSessionNotification, WTSUnRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::StationsAndDesktops::{
    GetThreadDesktop, GetUserObjectInformationW, HDESK, UOI_IO,
};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::System::Variant::{VT_BOOL, VT_UNKNOWN};
use windows::Win32::UI::Accessibility::{
    CUIAutomation8, IUIAutomation, IUIAutomation2, IUIAutomationCacheRequest,
    IUIAutomationFocusChangedEventHandler, IUIAutomationFocusChangedEventHandler_Vtbl,
    SetWinEventHook, TreeScope_Element, UIA_AppBarControlTypeId, UIA_ButtonControlTypeId,
    UIA_ControlTypePropertyId, UIA_CustomControlTypeId, UIA_DocumentControlTypeId,
    UIA_GroupControlTypeId, UIA_HasKeyboardFocusPropertyId, UIA_IsPasswordPropertyId,
    UIA_NativeWindowHandlePropertyId, UIA_PaneControlTypeId, UIA_ProcessIdPropertyId,
    UIA_WindowControlTypeId, UnhookWinEvent, HWINEVENTHOOK, UIA_PROPERTY_ID,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, CreateWindowExW, DestroyWindow, DispatchMessageW, GetAncestor, GetClassNameW,
    GetForegroundWindow, GetGUIThreadInfo, GetMessageW, GetPhysicalCursorPos, GetWindowLongW,
    GetWindowThreadProcessId, KillTimer, SetTimer, SetWindowsHookExW,
    TranslateMessage, UnhookWindowsHookEx, DEVICE_NOTIFY_CALLBACK, EVENT_OBJECT_FOCUS,
    EVENT_SYSTEM_DESKTOPSWITCH, EVENT_SYSTEM_FOREGROUND, GA_ROOT, GUITHREADINFO, GWL_STYLE, HHOOK,
    HWND_MESSAGE, KBDLLHOOKSTRUCT, MSG, MSLLHOOKSTRUCT, PBT_APMRESUMEAUTOMATIC, PBT_APMSUSPEND,
    WH_KEYBOARD_LL, WH_MOUSE_LL, WINEVENT_OUTOFCONTEXT, WM_KEYDOWN, WM_KEYUP, WM_LBUTTONDOWN,
    WM_LBUTTONUP, WM_MOUSEMOVE, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SYSKEYDOWN, WM_SYSKEYUP, WM_TIMER,
    WM_WTSSESSION_CHANGE, WTS_SESSION_LOCK, WTS_SESSION_UNLOCK,
};

use crate::bridge::BridgeState;
use crate::cursor_trail::{PointerButton, PointerEventKind};
use crate::focus_policy::{
    dispatch_windows_keyboard, is_text_input_vk, CaptureFocus, FocusAssessment, FocusCheckKind,
    FocusDecision, FocusEvidence, FocusGeneration, FocusObservation, FocusPolicy, FocusStamp,
    KeyDispatch, KeyEdge, PasswordProperty, PublicPress, KEY_FRESHNESS,
};
use crate::keys::{win_label, InputEvent};
use crate::snow::{dock_handoff::NativeForeground, windows_trail_password_style_blocked, Foreground, ES_PASSWORD};

const ES_MULTILINE: i32 = 0x0004;

static FOCUS_GENERATION: FocusGeneration = FocusGeneration::new();
static FOCUS_NOTIFICATIONS_READY: AtomicBool = AtomicBool::new(false);
static SESSION_LOCKED: AtomicBool = AtomicBool::new(false);
static SYSTEM_SUSPENDED: AtomicBool = AtomicBool::new(false);
static TRAIL_SESSION_NOTIFICATIONS_READY: AtomicBool = AtomicBool::new(false);
// Track only top-level foreground switches, separately from accessibility
// or keyboard focus changes within a window. Only the first snowbank edge
// consumes this witness; the ordinary cursor and keyboard policies do not.
static DOCK_FOREGROUND: Mutex<NativeForeground> = Mutex::new(NativeForeground::INITIAL);

fn foreground_identity(hwnd: HWND) -> Foreground {
    let mut pid = 0;
    if !hwnd.is_invalid() && unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) } != 0 && pid != 0 {
        Foreground { pid, window: hwnd.0 as usize as u64 }
    } else { Foreground::default() }
}

fn note_dock_foreground(identity: Foreground) {
    // Notification callbacks already run off the low-level mouse hot path.
    if let Ok(mut state) = DOCK_FOREGROUND.lock() { state.notice(identity); }
}

#[cfg(test)]
std::thread_local! {
    static TEST_DOCK_FOREGROUND: std::cell::Cell<Option<NativeForeground>> = const { std::cell::Cell::new(None) };
}

#[cfg(test)]
pub(crate) fn set_test_dock_foreground(v: Option<NativeForeground>) {
    TEST_DOCK_FOREGROUND.with(|value| value.set(v));
}

pub(crate) fn dock_foreground_snapshot() -> Option<NativeForeground> {
    #[cfg(test)]
    if let Some(test) = TEST_DOCK_FOREGROUND.with(std::cell::Cell::get) { return Some(test); }
    if !FOCUS_NOTIFICATIONS_READY.load(Ordering::Acquire) { return None; }
    let before = *DOCK_FOREGROUND.try_lock().ok()?;
    let hwnd = unsafe { GetForegroundWindow() };
    let actual = foreground_identity(hwnd);
    (before.agrees(actual)
        && hwnd == unsafe { GetForegroundWindow() }
        && before == *DOCK_FOREGROUND.try_lock().ok()?).then_some(before)
}

#[cfg(test)]
std::thread_local! {
    static TEST_DOCK_FOCUS: std::cell::Cell<Option<CaptureFocus>> = const { std::cell::Cell::new(None) };
}

#[cfg(test)]
pub(crate) fn set_test_dock_focus(v: Option<CaptureFocus>) {
    TEST_DOCK_FOCUS.with(|value| value.set(v));
}

pub(crate) fn trail_focus_generation() -> CaptureFocus {
    #[cfg(test)]
    if let Some(test) = TEST_DOCK_FOCUS.with(std::cell::Cell::get) { return test; }
    FOCUS_GENERATION.capture()
}

pub(crate) fn trail_capture_focus() -> Option<CaptureFocus> {
    // The mouse hook reads only User32 metadata here, never window messages or UIA.
    check_trail_capture_focus(focus_stamp)
}

fn check_trail_capture_focus(read_focus: impl Fn() -> FocusStamp) -> Option<CaptureFocus> {
    let generation = trail_focus_generation();
    let focus = read_focus();
    (focus.foreground != 0
        && !native_trail_password_blocked(HWND(focus.focused as _))
        && focus == read_focus()
        && generation == trail_focus_generation())
    .then_some(generation)
}

pub(crate) fn trail_input_blocked(captured: Option<CaptureFocus>) -> bool {
    !TRAIL_SESSION_NOTIFICATIONS_READY.load(Ordering::Acquire)
        || SESSION_LOCKED.load(Ordering::Acquire)
        || SYSTEM_SUSPENDED.load(Ordering::Acquire)
        || !unsafe { GetThreadDesktop(GetCurrentThreadId()) }.is_ok_and(desktop_receives_input)
        || captured.is_some_and(|captured| captured != trail_focus_generation())
        || {
            let focus = focus_stamp();
            focus.foreground == 0 || native_trail_password_blocked(HWND(focus.focused as _))
        }
}

fn native_trail_password_blocked(hwnd: HWND) -> bool {
    if hwnd.is_invalid() {
        return true;
    }
    let style = unsafe {
        SetLastError(ERROR_SUCCESS);
        GetWindowLongW(hwnd, GWL_STYLE)
    };
    (style == 0 && unsafe { GetLastError() } != ERROR_SUCCESS)
        || windows_trail_password_style_blocked(style)
}

fn focus_stamp() -> FocusStamp {
    unsafe {
        let fg = GetForegroundWindow();
        let mut info = GUITHREADINFO {
            cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        let focused = if !fg.is_invalid()
            && GetGUIThreadInfo(0, &mut info).is_ok()
            && GetForegroundWindow() == fg
        {
            info.hwndFocus.0 as usize
        } else {
            0
        };
        FocusStamp {
            foreground: fg.0 as usize,
            focused,
        }
    }
}

fn password_property(
    property: &windows::core::VARIANT,
    not_supported: Option<&IUnknown>,
) -> Option<PasswordProperty> {
    let value = unsafe { property.as_raw().Anonymous.Anonymous };
    match value.vt {
        vt if vt == VT_BOOL.0 => match unsafe { value.Anonymous.boolVal } {
            -1 => Some(PasswordProperty::True),
            0 => Some(PasswordProperty::False),
            _ => None,
        },
        vt if vt == VT_UNKNOWN.0 && not_supported.is_some_and(|sentinel| {
            (unsafe { value.Anonymous.punkVal }) == sentinel.as_raw()
        }) => Some(PasswordProperty::NotSupported),
        _ => None,
    }
}

// Only the client and request are reused. Every delivery reads the focused UIA element anew,
// off the hook, pet input worker and UI thread; no IsPassword result survives the check.
struct TrailAutomation {
    client: Option<(IUIAutomation, IUIAutomationCacheRequest, IUnknown)>,
    initialized: bool,
}

impl TrailAutomation {
    fn new() -> Self {
        unsafe {
            let initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let client = initialized.then(|| {
                let (client, request) = FocusPrivacy::client(&[UIA_IsPasswordPropertyId]).ok()?;
                let not_supported = client.ReservedNotSupportedValue().ok()?;
                Some((client, request, not_supported))
            }).flatten();
            Self { client, initialized }
        }
    }

    fn password(&self) -> Option<PasswordProperty> {
        let (client, request, not_supported) = self.client.as_ref()?;
        let property = unsafe {
            client.GetFocusedElementBuildCache(request).ok()?
                .GetCachedPropertyValueEx(UIA_IsPasswordPropertyId, true).ok()?
        };
        password_property(&property, Some(not_supported))
    }
}

impl Drop for TrailAutomation {
    fn drop(&mut self) {
        self.client.take();
        if self.initialized {
            unsafe { windows::Win32::System::Com::CoUninitialize() };
        }
    }
}

// Secondary check for a *previously observed* primary press. Never infer
// a press from polling, and never use this from the low-level callback.
pub(crate) fn dock_primary_held() -> bool {
    ACTIVE_HOOKS.load(Ordering::Acquire) & MOUSE_HOOK != 0
        && BUTTONS_DOWN.load(Ordering::Acquire) == LEFT_BUTTON
        && unsafe { GetAsyncKeyState(i32::from(VK_LBUTTON.0)) < 0 }
        && unsafe { GetAsyncKeyState(i32::from(VK_RBUTTON.0)) >= 0 }
}

// Resolve only the real Explorer desktop, never a folder, app or taskbar.
// This User32 check runs on workers, never in the low-level mouse hook.
fn desktop_at(point: POINT) -> Option<(HWND, HWND, HWND)> {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetShellWindow, WindowFromPhysicalPoint, GA_PARENT,
    };

    // A folder's list has the same child classes, but is not a desktop.
    let class = |h, name: &str| {
        let mut buf = [0u16; 48];
        let n = unsafe { GetClassNameW(h, &mut buf) };
        n > 0 && buf[..n as usize].iter().copied().eq(name.encode_utf16())
    };
    let pid = |h| {
        let mut p = 0;
        unsafe { GetWindowThreadProcessId(h, Some(&mut p)) };
        p
    };
    let h = unsafe { WindowFromPhysicalPoint(point) };
    if h.is_invalid() || !class(h, "SysListView32") {
        return None;
    }
    let dir = unsafe { GetAncestor(h, GA_PARENT) };
    let root = unsafe { GetAncestor(h, GA_ROOT) };
    let shell = unsafe { GetShellWindow() };
    if dir.is_invalid() || root.is_invalid() || shell.is_invalid()
        || !class(dir, "SHELLDLL_DefView") || !(class(root, "Progman") || class(root, "WorkerW"))
    {
        return None;
    }
    let owner = pid(shell);
    (owner != 0 && [h, dir, root].into_iter().all(|w| pid(w) == owner))
        .then_some((h, root, shell))
}

// A desktop press can activate Explorer *after* the low-level down edge.
// Pin its owner on that edge; do not guess from the subsequent mouse move.
pub(crate) fn dock_down_hit(x: f64, y: f64) -> Option<Foreground> {
    use windows::Win32::UI::WindowsAndMessaging::WindowFromPhysicalPoint;
    // This is one cheap identity probe, on a primary button edge in the
    // measured snow lane. The worker does the class, root and UIA proofs.
    let hit = unsafe { WindowFromPhysicalPoint(dock_physical_point(x, y)?) };
    let identity = foreground_identity(hit);
    (identity.pid != 0).then_some(identity)
}

pub(crate) fn dock_desktop_root(x: f64, y: f64, down_hit: Foreground) -> Option<Foreground> {
    let (list, root, shell) = desktop_at(dock_physical_point(x, y)?)?;
    let identity = foreground_identity(root);
    // Do not reinterpret an app click if its window hid before this worker.
    (foreground_identity(list) == down_hit && identity.pid == down_hit.pid
        && identity.pid == foreground_identity(shell).pid).then_some(identity)
}

// Only the snow guard calls this, after a fresh button edge and a narrow
// geometry hit. No user text, item enumeration or Explorer memory access.
pub(crate) fn dock_background(x: f64, y: f64, target: Option<Foreground>) -> bool {
    let Some(point) = dock_physical_point(x, y) else { return false };
    if !dock_primary_held() {
        return false;
    }
    let start = Instant::now();
    let focus = trail_focus_generation();
    let fg = unsafe { GetForegroundWindow() };
    if fg.is_invalid() {
        return false;
    }
    let Some(before) = desktop_at(point) else { return false };
    if fg != before.1 || Some(foreground_identity(before.1)) != target { return false; }
    let ty = dock_point_type(point);
    dock_blank(ty, start.elapsed())
        && Some(before) == desktop_at(point)
        && fg == unsafe { GetForegroundWindow() }
        && focus == trail_focus_generation()
        && dock_primary_held()
}

fn dock_physical_point(x: f64, y: f64) -> Option<POINT> {
    let valid = |v: f64| v.fract() == 0.0 && v >= i32::MIN as f64 && v <= i32::MAX as f64;
    (valid(x) && valid(y)).then_some(POINT { x: x as i32, y: y as i32 })
}

fn dock_blank(control: Option<windows::Win32::UI::Accessibility::UIA_CONTROLTYPE_ID>, dt: Duration) -> bool {
    // An icon has its own ListItem (or child) provider. Refuse the whole
    // stroke on a slow, missing or unrecognised provider, not just the frame.
    dt < Duration::from_millis(55)
        && control == Some(windows::Win32::UI::Accessibility::UIA_ListControlTypeId)
}

fn dock_point_type(point: POINT) -> Option<windows::Win32::UI::Accessibility::UIA_CONTROLTYPE_ID> {
    // Cache only the thread's COM client and the single-property request,
    // not an element, coordinate, type or result between guard samples.
    struct DesktopProbe {
        client: Option<(IUIAutomation, IUIAutomationCacheRequest)>,
        initialized: bool,
    }
    impl Drop for DesktopProbe {
        fn drop(&mut self) {
            self.client.take();
            if self.initialized {
                unsafe { windows::Win32::System::Com::CoUninitialize() }
            }
        }
    }
    thread_local! {
        static PROBE: DesktopProbe = unsafe {
            use windows::Win32::UI::Accessibility::AutomationElementMode_None;
            let initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let client = initialized.then(|| {
                // Reuse the bounded production MTA client settings. The provider
                // timeout can exceed our local budget; discard such results.
                let (automation, request) = FocusPrivacy::client(&[UIA_ControlTypePropertyId]).ok()?;
                request.SetAutomationElementMode(AutomationElementMode_None).ok()?;
                Some((automation, request))
            }).flatten();
            DesktopProbe { client, initialized }
        };
    }
    PROBE.with(|probe| {
        let (client, request) = probe.client.as_ref()?;
        unsafe { client.ElementFromPointBuildCache(point, request).ok()?.CachedControlType().ok() }
    })
}


pub(crate) fn trail_uia_blocked() -> bool {
    thread_local! {
        static AUTOMATION: TrailAutomation = TrailAutomation::new();
    }
    let focus = focus_stamp();
    let generation = trail_focus_generation();
    let password = AUTOMATION.with(TrailAutomation::password);
    trail_password_blocked(password) || focus != focus_stamp() || generation != trail_focus_generation()
}

pub(crate) fn trail_password_blocked(property: Option<PasswordProperty>) -> bool {
    // NotSupported is not evidence that a custom widget is non-password. With no
    // reported password signal we rely on the other live gates, not app/class deny lists.
    !matches!(property, Some(PasswordProperty::False | PasswordProperty::NotSupported))
}

// Free-threaded UIA subscriber. It revokes proof before doing anything else
// and never calls back into UIA from a provider's notification.
#[repr(C)]
struct FocusChanged {
    vtable: &'static IUIAutomationFocusChangedEventHandler_Vtbl,
    refs: AtomicU32,
}

impl FocusChanged {
    fn handler() -> IUIAutomationFocusChangedEventHandler {
        static VTABLE: IUIAutomationFocusChangedEventHandler_Vtbl =
            IUIAutomationFocusChangedEventHandler_Vtbl {
                base__: IUnknown_Vtbl {
                    QueryInterface: FocusChanged::query_interface,
                    AddRef: FocusChanged::add_ref,
                    Release: FocusChanged::release,
                },
                HandleFocusChangedEvent: FocusChanged::changed,
            };
        let object = Box::new(Self {
            vtable: &VTABLE,
            refs: AtomicU32::new(1),
        });
        unsafe { IUIAutomationFocusChangedEventHandler::from_raw(Box::into_raw(object).cast()) }
    }

    unsafe extern "system" fn query_interface(
        this: *mut c_void,
        iid: *const GUID,
        interface: *mut *mut c_void,
    ) -> HRESULT {
        if interface.is_null() {
            return E_POINTER;
        }
        *interface = std::ptr::null_mut();
        if iid.is_null() {
            return E_POINTER;
        }
        if [
            IUnknown::IID,
            IAgileObject::IID,
            IUIAutomationFocusChangedEventHandler::IID,
        ]
        .contains(&*iid)
        {
            Self::add_ref(this);
            *interface = this;
            S_OK
        } else {
            E_NOINTERFACE
        }
    }

    unsafe extern "system" fn add_ref(this: *mut c_void) -> u32 {
        (*this.cast::<Self>()).refs.fetch_add(1, Ordering::Relaxed) + 1
    }

    unsafe extern "system" fn release(this: *mut c_void) -> u32 {
        let this = this.cast::<Self>();
        let remaining = (*this).refs.fetch_sub(1, Ordering::AcqRel) - 1;
        if remaining == 0 {
            drop(Box::from_raw(this));
        }
        remaining
    }

    unsafe extern "system" fn changed(_: *mut c_void, _: *mut c_void) -> HRESULT {
        invalidate_key_focus();
        S_OK
    }
}

// Construct and use the UIA client on its own MTA keyboard/privacy worker, outside the low-level hook.
struct FocusPrivacy {
    automation: Option<(IUIAutomation, IUIAutomationCacheRequest)>,
    handler: Option<IUIAutomationFocusChangedEventHandler>,
    initialized: bool,
    policy: FocusPolicy,
    last_hwnds: Option<FocusStamp>,
}

impl FocusPrivacy {
    unsafe fn client(properties: &[UIA_PROPERTY_ID]) -> windows::core::Result<(IUIAutomation, IUIAutomationCacheRequest)> {
        // The legacy CUIAutomation CLSID does not implement IUIAutomation2.
        // Use the newer class so the privacy check has bounded provider timeouts.
        let client: IUIAutomation = CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER)?;
        let timeouts: IUIAutomation2 = client.cast()?;
        timeouts.SetConnectionTimeout(100)?;
        timeouts.SetTransactionTimeout(100)?;
        let request = client.CreateCacheRequest()?;
        request.SetTreeScope(TreeScope_Element)?;
        for &property in properties {
            request.AddProperty(property)?;
        }
        Ok((client, request))
    }

    fn new() -> Self {
        unsafe {
            let initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let automation = initialized.then(|| Self::client(&[
                UIA_IsPasswordPropertyId,
                UIA_ProcessIdPropertyId,
                UIA_HasKeyboardFocusPropertyId,
                UIA_ControlTypePropertyId,
                UIA_NativeWindowHandlePropertyId,
            ]).ok()).flatten();
            let handler = automation.as_ref().and_then(|(client, _)| {
                let handler = FocusChanged::handler();
                client.AddFocusChangedEventHandler(None, &handler).ok()?;
                Some(handler)
            });
            Self {
                automation,
                handler,
                initialized,
                policy: FocusPolicy::new(),
                last_hwnds: None,
            }
        }
    }

    fn evaluate(
        &mut self,
        kind: FocusCheckKind,
        currently_shielded: bool,
        now: Instant,
    ) -> (FocusAssessment, Option<CaptureFocus>) {
        let mut started = FOCUS_GENERATION.capture();
        let stamp = focus_stamp();
        if self.last_hwnds.replace(stamp) != Some(stamp) {
            FOCUS_GENERATION.invalidate();
            started = FOCUS_GENERATION.capture();
        }
        let monitored = || {
            self.handler.is_some()
                && FOCUS_NOTIFICATIONS_READY.load(Ordering::Acquire)
                && unsafe { GetThreadDesktop(GetCurrentThreadId()) }.is_ok_and(desktop_receives_input)
        };
        let monitored_before = monitored();
        let evidence = unsafe { self.observe(stamp) };
        let assessment = self.policy.assess(evidence, kind, currently_shielded, now);
        let current = (monitored_before && monitored() && self.capture_is_current(started))
            .then_some(started);
        (assessment, current)
    }

    fn capture_is_current(&self, captured: CaptureFocus) -> bool {
        if self.last_hwnds != Some(focus_stamp()) {
            invalidate_key_focus();
            return false;
        }
        FOCUS_GENERATION.capture() == captured
    }

    unsafe fn observe(&self, stamp: FocusStamp) -> FocusEvidence {
        let fg = HWND(stamp.foreground as _);
        let focused = HWND(stamp.focused as _);
        if fg.is_invalid() || focused.is_invalid() || GetAncestor(focused, GA_ROOT) != fg {
            return FocusEvidence::Unknown;
        }
        let mut fg_pid = 0;
        let mut owner_pid = 0;
        if GetWindowThreadProcessId(fg, Some(&mut fg_pid)) == 0
            || GetWindowThreadProcessId(focused, Some(&mut owner_pid)) == 0
        {
            return FocusEvidence::Unknown;
        }
        let class_name = |hwnd| {
            let mut buf = [0u16; 128];
            let len = GetClassNameW(hwnd, &mut buf);
            (len > 0).then(|| String::from_utf16_lossy(&buf[..len as usize]).to_ascii_lowercase())
        };
        let Some(class) = class_name(focused) else {
            return FocusEvidence::Unknown;
        };
        let is_chromium = |class: &str| {
            class.starts_with("chrome_widgetwin_") || class == "chrome_renderwidgethosthwnd"
        };
        let foreground_is_chromium = if fg == focused {
            false
        } else if let Some(class) = class_name(fg) {
            is_chromium(&class)
        } else {
            return FocusEvidence::Unknown;
        };
        let mut obs = FocusObservation {
            window_hwnd: stamp.foreground,
            foreground_pid: fg_pid,
            has_focus_hwnd: true,
            is_chromium: is_chromium(&class) || foreground_is_chromium,
            owner_pid,
            has_element: false,
            element_pid: 0,
            has_keyboard_focus: false,
            is_container: true,
            is_password: PasswordProperty::NotSupported,
        };
        if class == "edit" || class.starts_with("richedit") || class.contains(".edit.") {
            SetLastError(ERROR_SUCCESS);
            let style = GetWindowLongW(focused, GWL_STYLE);
            if style == 0 && GetLastError() != ERROR_SUCCESS {
                return FocusEvidence::QueryFailed(obs);
            }
            if style & ES_PASSWORD != 0 && style & ES_MULTILINE == 0 {
                obs.is_password = PasswordProperty::True;
                return FocusEvidence::Observed(obs);
            }
        }
        let Some((client, request)) = &self.automation else {
            return if self.initialized {
                FocusEvidence::AutomationUnavailable
            } else {
                FocusEvidence::ComUnavailable
            };
        };
        let Ok(element) = client.GetFocusedElementBuildCache(request) else {
            return FocusEvidence::QueryFailed(obs);
        };
        let Ok(property) = element.GetCachedPropertyValueEx(UIA_IsPasswordPropertyId, true) else {
            return FocusEvidence::QueryFailed(obs);
        };
        // Do not coerce a sentinel, default, or mistyped property into false.
        let value = property.as_raw().Anonymous.Anonymous;
        if value.vt == VT_BOOL.0 {
            obs.is_password = match value.Anonymous.boolVal {
                -1 => PasswordProperty::True,
                0 => PasswordProperty::False,
                _ => PasswordProperty::NotSupported,
            };
        }
        if obs.is_password == PasswordProperty::True {
            return FocusEvidence::Observed(obs);
        }
        let (Ok(pid), Ok(has_focus), Ok(control), Ok(native)) = (
            element.CachedProcessId(),
            element.CachedHasKeyboardFocus(),
            element.CachedControlType(),
            element.CachedNativeWindowHandle(),
        ) else {
            return FocusEvidence::QueryFailed(obs);
        };
        obs.has_element = true;
        obs.element_pid = u32::try_from(pid).unwrap_or_default();
        obs.has_keyboard_focus = has_focus.as_bool() && (native.0.is_null() || native == focused);
        obs.is_container = !(UIA_ButtonControlTypeId.0..=UIA_AppBarControlTypeId.0)
            .contains(&control.0)
            || [
                UIA_DocumentControlTypeId,
                UIA_WindowControlTypeId,
                UIA_PaneControlTypeId,
                UIA_CustomControlTypeId,
                UIA_GroupControlTypeId,
            ]
            .contains(&control);
        // Even a native control can change its mask in place without a focus
        // event. A deferred UIA query is only for the shield and anonymous activity.
        FocusEvidence::Observed(obs)
    }
}

impl Drop for FocusPrivacy {
    fn drop(&mut self) {
        FOCUS_GENERATION.invalidate();
        if let (Some((client, _)), Some(handler)) = (&self.automation, self.handler.take()) {
            let _ = unsafe { client.RemoveFocusChangedEventHandler(&handler) };
        }
        self.automation.take();
        if self.initialized {
            unsafe {
                windows::Win32::System::Com::CoUninitialize();
            }
        }
    }
}

#[derive(Clone, Copy)]
struct KeyEvent {
    down: bool,
    press: u64,
    vk: u32,
    captured: Instant,
    focus: CaptureFocus,
    shield_generation: u64,
}

#[derive(Clone, Copy)]
struct MouseEvent {
    kind: PointerEventKind,
    dock_press: u64,
    px: i32,
    py: i32,
    trail: Option<crate::snow::TrailInput>,
}

pub(crate) fn pointer_event_kind(message: u32) -> Option<PointerEventKind> {
    use PointerButton::{Primary, Secondary};
    Some(match message {
        WM_MOUSEMOVE => PointerEventKind::Move,
        WM_LBUTTONDOWN => PointerEventKind::Down(Primary),
        WM_RBUTTONDOWN => PointerEventKind::Down(Secondary),
        WM_LBUTTONUP => PointerEventKind::Up(Primary),
        WM_RBUTTONUP => PointerEventKind::Up(Secondary),
        _ => return None,
    })
}

struct InputHook {
    app: AppHandle,
    key_tx: SyncSender<Stamped<KeyEvent>>,
    mouse_tx: SyncSender<Stamped<MouseEvent>>,
    bridge: Arc<BridgeState>,
}
static HOOK: OnceLock<InputHook> = OnceLock::new();
static LAST_MOVE_MS: AtomicU32 = AtomicU32::new(0);
static LAST_MOUSE: AtomicU32 = AtomicU32::new(0);
static SAW_KEY_EVENT: AtomicBool = AtomicBool::new(false);
static ACTIVE_HOOKS: AtomicU32 = AtomicU32::new(0);
const KEYBOARD_HOOK: u32 = 1;
const MOUSE_HOOK: u32 = 2;
const LEFT_BUTTON: u32 = 1;
const RIGHT_BUTTON: u32 = 2;
static BUTTONS_DOWN: AtomicU32 = AtomicU32::new(0);
const HEALTH_INTERVAL: Duration = Duration::from_millis(100);
const RETRY_OFFSETS_MS: [u64; 4] = [0, 250, 1_000, 3_000];

#[derive(Clone, Copy)]
struct Stamped<T> {
    epoch: u32,
    event: T,
}

#[derive(Default)]
struct InputEpoch(AtomicU32);

static KEY_EPOCH: InputEpoch = InputEpoch(AtomicU32::new(0));
static MOUSE_EPOCH: InputEpoch = InputEpoch(AtomicU32::new(0));
// The pet pointer queue can reset on any foreground change. The passive
// shelf must distinguish that from an actually lost edge or a new press.
static DOCK_PRESS_EPOCH: AtomicU64 = AtomicU64::new(1);

#[cfg(test)]
std::thread_local! {
    static TEST_DOCK_PRESS: std::cell::Cell<Option<u64>> = const { std::cell::Cell::new(None) };
}

#[cfg(test)]
pub(crate) fn set_test_dock_press(v: Option<u64>) {
    TEST_DOCK_PRESS.with(|value| value.set(v));
}

pub(crate) fn dock_press_epoch() -> u64 {
    #[cfg(test)]
    if let Some(test) = TEST_DOCK_PRESS.with(std::cell::Cell::get) { return test; }
    DOCK_PRESS_EPOCH.load(Ordering::Acquire)
}

fn discard_dock_edge(press: u64) {
    // A stale queued up may belong to a different, older press. Never wipe
    // out the next genuine edge for that old delivery.
    let _ = DOCK_PRESS_EPOCH.compare_exchange(
        press, press.wrapping_add(1), Ordering::AcqRel, Ordering::Acquire,
    );
}

fn invalidate_dock_press() {
    DOCK_PRESS_EPOCH.fetch_add(1, Ordering::AcqRel);
}

impl InputEpoch {
    fn current(&self) -> u32 {
        self.0.load(Ordering::Acquire)
    }

    fn invalidate(&self) {
        self.0.fetch_add(1, Ordering::AcqRel);
    }

    fn changed(&self, seen: &mut u32) -> bool {
        let current = self.current();
        std::mem::replace(seen, current) != current
    }

    fn send<T>(&self, sender: &SyncSender<Stamped<T>>, event: T, is_edge: bool) -> bool {
        let stamped = Stamped {
            epoch: self.current(),
            event,
        };
        let result = sender.try_send(stamped);
        if matches!(result, Err(TrySendError::Full(_))) && is_edge {
            // A full queue can drop an up edge. Invalidate queued input and clear held state.
            self.invalidate();
        }
        is_edge && result.is_err()
    }
}

fn mouse_fresh(last: u32, now: u32) -> bool {
    last != 0 && now.wrapping_sub(last) < 600
}

#[derive(Clone, Copy)]
struct PhysicalKey {
    down: bool,
    press: u64,
}

impl PhysicalKey {
    fn edge(&mut self, down: bool) -> Option<u64> {
        if self.down == down {
            return None;
        }
        self.down = down;
        if down {
            self.press = self.press.wrapping_add(1);
        }
        Some(self.press)
    }

    fn clear_missed_release(&mut self, still_down: impl FnOnce() -> bool) -> bool {
        if self.down && !still_down() {
            self.down = false;
            return true;
        }
        false
    }
}

thread_local! {
    static PHYSICAL_KEYS: RefCell<[PhysicalKey; 256]> =
        const { RefCell::new([PhysicalKey { down: false, press: 0 }; 256]) };
}

fn now_ms() -> u32 {
    static START: OnceLock<Instant> = OnceLock::new();
    1u32.wrapping_add(START.get_or_init(Instant::now).elapsed().as_millis() as u32)
}

pub(crate) fn poll_cursor_physical() -> Option<(i32, i32)> {
    let mut pt = POINT::default();
    unsafe {
        if GetPhysicalCursorPos(&mut pt).is_ok() {
            return Some((pt.x, pt.y));
        }
    }
    None
}

unsafe extern "system" fn low_level_keyboard(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let focus = FOCUS_GENERATION.capture();
        let kb = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        let msg = wparam.0 as u32;
        let down = match msg {
            WM_KEYDOWN | WM_SYSKEYDOWN => true,
            WM_KEYUP | WM_SYSKEYUP => false,
            _ => return CallNextHookEx(None, code, wparam, lparam),
        };
        // Esc 在钩子热路径原子置位，不依赖可能满队丢包的 try_send。
        if down && kb.vkCode == 0x1B {
            crate::snow::note_escape_pressed();
        }
        SAW_KEY_EVENT.store(true, Ordering::Relaxed);
        let press =
            PHYSICAL_KEYS.with(|keys| keys.borrow_mut().get_mut(kb.vkCode as usize)?.edge(down));
        if let Some(press) = press {
            if let Some(hook) = HOOK.get() {
                let esc_down = down && kb.vkCode == 0x1B;
                let shield_generation = hook.bridge.shield_generation();
                if esc_down || !hook.bridge.is_shield_active() {
                    KEY_EPOCH.send(
                        &hook.key_tx,
                        KeyEvent {
                            down,
                            press,
                            vk: kb.vkCode,
                            captured: Instant::now(),
                            focus,
                            shield_generation,
                        },
                        true,
                    );
                }
            }
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

unsafe extern "system" fn low_level_mouse(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let ms = &*(lparam.0 as *const MSLLHOOKSTRUCT);
        if let (Some(hook), Some(kind)) = (HOOK.get(), pointer_event_kind(wparam.0 as u32)) {
            let is_edge = match kind {
                PointerEventKind::Move => {
                    let interval = if BUTTONS_DOWN.load(Ordering::Relaxed) & LEFT_BUTTON != 0 {
                        12
                    } else {
                        16
                    };
                    let last = LAST_MOVE_MS.load(Ordering::Relaxed);
                    if ms.time.wrapping_sub(last) < interval {
                        return CallNextHookEx(None, code, wparam, lparam);
                    }
                    LAST_MOVE_MS.store(ms.time, Ordering::Relaxed);
                    false
                }
                PointerEventKind::Down(button) | PointerEventKind::Up(button) => {
                    let bit = if button == PointerButton::Primary { LEFT_BUTTON } else { RIGHT_BUTTON };
                    if matches!(kind, PointerEventKind::Down(_)) {
                        invalidate_dock_press();
                        BUTTONS_DOWN.fetch_or(bit, Ordering::Relaxed);
                    } else {
                        BUTTONS_DOWN.fetch_and(!bit, Ordering::Relaxed);
                    }
                    true
                }
            };
            let lost_edge = MOUSE_EPOCH.send(
                &hook.mouse_tx,
                MouseEvent {
                    kind,
                    dock_press: dock_press_epoch(),
                    px: ms.pt.x,
                    py: ms.pt.y,
                    trail: crate::snow::capture_overlay_input(
                        &hook.bridge, kind, BUTTONS_DOWN.load(Ordering::Relaxed) == LEFT_BUTTON,
                        f64::from(ms.pt.x), f64::from(ms.pt.y),
                    ),
                },
                is_edge,
            );
            if lost_edge { invalidate_dock_press(); }
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

pub fn is_trusted() -> bool {
    ACTIVE_HOOKS.load(Ordering::Acquire) & KEYBOARD_HOOK != 0
}

pub(crate) fn hook_status() -> (bool, bool, bool) {
    let active = ACTIVE_HOOKS.load(Ordering::Acquire);
    (
        active & KEYBOARD_HOOK != 0,
        active & MOUSE_HOOK != 0,
        SAW_KEY_EVENT.load(Ordering::Relaxed),
    )
}

pub fn open_privacy_settings() {}

struct RetrySchedule {
    started: Instant,
    attempts: usize,
}

impl RetrySchedule {
    fn new(started: Instant) -> Self {
        Self {
            started,
            attempts: 0,
        }
    }

    fn due(&mut self, now: Instant) -> bool {
        let Some(offset) = RETRY_OFFSETS_MS.get(self.attempts) else {
            return false;
        };
        if now.saturating_duration_since(self.started) < Duration::from_millis(*offset) {
            return false;
        }
        self.attempts += 1;
        true
    }
}

#[derive(Default)]
struct InstalledHooks {
    keyboard: Option<HHOOK>,
    mouse: Option<HHOOK>,
}

impl InstalledHooks {
    fn connect(&mut self, mut install: impl FnMut(u32) -> windows::core::Result<HHOOK>) -> u32 {
        let mut active = 0;
        for (bit, slot) in [
            (KEYBOARD_HOOK, &mut self.keyboard),
            (MOUSE_HOOK, &mut self.mouse),
        ] {
            if slot.is_none() {
                match install(bit) {
                    Ok(handle) => *slot = Some(handle),
                    Err(err) => eprintln!("VibePaw Windows input hook {bit}: {err}"),
                }
            }
            if slot.is_some() {
                active |= bit;
            }
        }
        active
    }
}

impl Drop for InstalledHooks {
    fn drop(&mut self) {
        ACTIVE_HOOKS.store(0, Ordering::Release);
        for hook in [self.keyboard.take(), self.mouse.take()]
            .into_iter()
            .flatten()
        {
            if let Err(err) = unsafe { UnhookWindowsHookEx(hook) } {
                eprintln!("VibePaw Windows input unhook: {err}");
            }
        }
        invalidate_key_focus();
        invalidate_dock_press();
        MOUSE_EPOCH.invalidate();
        LAST_MOUSE.store(0, Ordering::Relaxed);
    }
}

fn pump_message(value: i32) -> windows::core::Result<bool> {
    match value {
        0 => Ok(false),
        1.. => Ok(true),
        _ => Err(windows::core::Error::from_win32()),
    }
}

fn desktop_receives_input(desktop: HDESK) -> bool {
    let mut active = BOOL::default();
    (unsafe {
        GetUserObjectInformationW(
            HANDLE(desktop.0),
            UOI_IO,
            Some((&mut active as *mut BOOL).cast()),
            std::mem::size_of::<BOOL>() as u32,
            None,
        )
    })
    .is_ok()
        && active.as_bool()
}

fn invalidate_key_focus() {
    FOCUS_GENERATION.invalidate();
    KEY_EPOCH.invalidate();
}

unsafe extern "system" fn native_focus_changed(
    _: HWINEVENTHOOK,
    event: u32,
    hwnd: HWND,
    _: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    invalidate_key_focus();
    if event == EVENT_SYSTEM_FOREGROUND {
        // Use the event's window, not the current foreground. A fast
        // unrelated switch and return must count as two separate transitions.
        note_dock_foreground(foreground_identity(hwnd));
    }
    if event == EVENT_SYSTEM_DESKTOPSWITCH {
        note_dock_foreground(Foreground::default());
        invalidate_dock_press();
        MOUSE_EPOCH.invalidate();
        LAST_MOUSE.store(0, Ordering::Relaxed);
        clear_native_trail();
    }
}

unsafe extern "system" fn session_changed(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _: usize,
    _: usize,
) -> LRESULT {
    if message == WM_WTSSESSION_CHANGE {
        match wparam.0 as u32 {
            WTS_SESSION_LOCK => {
                SESSION_LOCKED.store(true, Ordering::Release);
                clear_native_trail();
            }
            WTS_SESSION_UNLOCK => SESSION_LOCKED.store(false, Ordering::Release),
            _ => {}
        }
        invalidate_key_focus();
    }
    DefSubclassProc(hwnd, message, wparam, lparam)
}

fn clear_native_trail() {
    if let Some(hook) = HOOK.get() {
        crate::snow::clear_private_trail(&hook.app);
    }
}

unsafe extern "system" fn suspend_changed(_: *const c_void, event: u32, _: *const c_void) -> u32 {
    match event {
        PBT_APMSUSPEND => {
            SYSTEM_SUSPENDED.store(true, Ordering::Release);
            invalidate_key_focus();
            clear_native_trail();
        }
        PBT_APMRESUMEAUTOMATIC => {
            invalidate_key_focus();
            SYSTEM_SUSPENDED.store(false, Ordering::Release);
        }
        _ => {}
    }
    ERROR_SUCCESS.0
}

struct FocusNotifications {
    events: [HWINEVENTHOOK; 3],
    session: Option<HWND>,
    suspend: Option<HPOWERNOTIFY>,
}

impl FocusNotifications {
    unsafe fn start(module: HINSTANCE) -> Self {
        let events = [
            EVENT_SYSTEM_DESKTOPSWITCH,
            EVENT_SYSTEM_FOREGROUND,
            EVENT_OBJECT_FOCUS,
        ]
        .map(|event| {
            SetWinEventHook(
                event,
                event,
                None,
                Some(native_focus_changed),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            )
        });
        let session = CreateWindowExW(
            Default::default(),
            w!("STATIC"),
            PCWSTR::null(),
            Default::default(),
            0,
            0,
            0,
            0,
            HWND_MESSAGE,
            None,
            module,
            None,
        )
        .ok()
        .and_then(|hwnd| {
            if SetWindowSubclass(hwnd, Some(session_changed), 1, 0).as_bool()
                && WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION).is_ok()
            {
                Some(hwnd)
            } else {
                let _ = DestroyWindow(hwnd);
                None
            }
        });
        let mut registration = std::ptr::null_mut();
        let subscription = DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS {
            Callback: Some(suspend_changed),
            Context: std::ptr::null_mut(),
        };
        let result = PowerRegisterSuspendResumeNotification(
            DEVICE_NOTIFY_CALLBACK,
            HANDLE((&subscription as *const DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS).cast_mut().cast()),
            &mut registration,
        );
        let suspend = (result == ERROR_SUCCESS && !registration.is_null())
            .then_some(HPOWERNOTIFY(registration as isize));
        TRAIL_SESSION_NOTIFICATIONS_READY.store(session.is_some() && suspend.is_some(), Ordering::Release);
        let ready = session.is_some() && events.iter().all(|hook| !hook.is_invalid());
        if ready { note_dock_foreground(foreground_identity(GetForegroundWindow())); }
        FOCUS_NOTIFICATIONS_READY.store(ready, Ordering::Release);
        if !ready {
        eprintln!("VibePaw Windows focus notifications unavailable; keyboard activity suppressed");
        }
        Self { events, session, suspend }
    }
}

impl Drop for FocusNotifications {
    fn drop(&mut self) {
        FOCUS_NOTIFICATIONS_READY.store(false, Ordering::Release);
        note_dock_foreground(Foreground::default());
        TRAIL_SESSION_NOTIFICATIONS_READY.store(false, Ordering::Release);
        invalidate_key_focus();
        clear_native_trail();
        unsafe {
            if let Some(suspend) = self.suspend {
                let _ = PowerUnregisterSuspendResumeNotification(suspend);
            }
            if let Some(hwnd) = self.session {
                let _ = WTSUnRegisterSessionNotification(hwnd);
                let _ = DestroyWindow(hwnd);
            }
            for hook in self.events.into_iter().filter(|hook| !hook.is_invalid()) {
                let _ = UnhookWinEvent(hook);
            }
        }
    }
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
struct InputFocus {
    foreground: HWND,
    control: HWND,
}

impl InputFocus {
    fn read() -> Self {
        let mut info = GUITHREADINFO {
            cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        let foreground = unsafe { GetForegroundWindow() };
        let control = if unsafe { GetGUIThreadInfo(0, &mut info) }.is_ok() {
            info.hwndFocus
        } else {
            HWND::default()
        };
        Self {
            foreground,
            control,
        }
    }

    fn releases(self, next: Self) -> (bool, bool) {
        (self != next, self.foreground != next.foreground)
    }
}

fn reconcile_held_edges() {
    let down = |vk| unsafe { GetAsyncKeyState(vk) < 0 };
    let missing_key_up = PHYSICAL_KEYS.with(|keys| {
        keys.borrow_mut()
            .iter_mut()
            .enumerate()
            .fold(false, |missed, (vk, key)| {
                key.clear_missed_release(|| down(vk as i32)) || missed
            })
    });
    if missing_key_up {
        KEY_EPOCH.invalidate();
    }
    let buttons = BUTTONS_DOWN.load(Ordering::Relaxed);
    for (bit, vk) in [(LEFT_BUTTON, VK_LBUTTON), (RIGHT_BUTTON, VK_RBUTTON)] {
        if buttons & bit != 0 && !down(i32::from(vk.0)) {
            BUTTONS_DOWN.fetch_and(!bit, Ordering::Relaxed);
            invalidate_dock_press();
            MOUSE_EPOCH.invalidate();
        }
    }
}

fn run_input_pump(app: &AppHandle, bridge: &BridgeState) -> windows::core::Result<()> {
    let desktop = unsafe { GetThreadDesktop(GetCurrentThreadId()) }?;
    let module = HINSTANCE(unsafe { GetModuleHandleW(PCWSTR::null()) }?.0);
    let timer = unsafe { SetTimer(None, 0, HEALTH_INTERVAL.as_millis() as u32, None) };
    if timer == 0 {
        return Err(windows::core::Error::from_win32());
    }
    let _notifications = unsafe { FocusNotifications::start(module) };
    let result = (|| {
        let mut installed = InstalledHooks::default();
        let mut active = false;
        let mut focus = InputFocus::default();
        let mut retries = RetrySchedule::new(Instant::now());
        let mut health_tick = || {
            let live = desktop_receives_input(desktop);
            if live != active {
                invalidate_key_focus();
                active = live;
                if live {
                    retries = RetrySchedule::new(Instant::now());
                    focus = InputFocus::read();
                    reconcile_held_edges();
                } else {
                    installed = InstalledHooks::default();
                }
            }
            if !active {
                return;
            }
            let next = InputFocus::read();
            let (release_keys, release_mouse) = focus.releases(next);
            focus = next;
            if release_keys {
                invalidate_key_focus();
            }
            if release_mouse {
                MOUSE_EPOCH.invalidate();
            }
            // Query only already-held inputs on our active desktop, never synthesize a press.
            reconcile_held_edges();
            let before = ACTIVE_HOOKS.load(Ordering::Relaxed);
            if before != (KEYBOARD_HOOK | MOUSE_HOOK) && retries.due(Instant::now()) {
                let after = installed.connect(|bit| unsafe {
                    if bit == KEYBOARD_HOOK {
                        SetWindowsHookExW(WH_KEYBOARD_LL, Some(low_level_keyboard), module, 0)
                    } else {
                        SetWindowsHookExW(WH_MOUSE_LL, Some(low_level_mouse), module, 0)
                    }
                });
                ACTIVE_HOOKS.store(after, Ordering::Release);
                if before & KEYBOARD_HOOK == 0 && after & KEYBOARD_HOOK != 0 {
                    let ready = InputEvent::key("ready", "");
                    let _ = app.emit_to("main", "pet-input", &ready);
                    bridge.broadcast_input(&ready, None);
                }
            }
        };
        health_tick();
        let mut msg = MSG::default();
        while pump_message(unsafe { GetMessageW(&mut msg, None, 0, 0) }.0)? {
            if msg.message == WM_TIMER && msg.wParam.0 == timer {
                health_tick();
            } else {
                unsafe {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
        }
        Ok(())
    })();
    let _ = unsafe { KillTimer(None, timer) };
    result
}

pub fn spawn(app: AppHandle) {
    let bridge = app.state::<Arc<BridgeState>>().inner().clone();
    let (key_tx, key_rx) = sync_channel(128);
    let (mouse_tx, mouse_rx) = sync_channel(256);
    if HOOK
        .set(InputHook {
            app: app.clone(),
            key_tx,
            mouse_tx,
            bridge: bridge.clone(),
        })
        .is_err()
    {
        return;
    }

    // 独立鼠标通道：命中测试与拖拽完全不经过 UIA，避免慢速前台进程阻塞鼠标交互
    let mouse_app = app.clone();
    let mouse_bridge = bridge.clone();
    std::thread::spawn(move || {
        let mut epoch = MOUSE_EPOCH.current();
        loop {
            let incoming = mouse_rx.recv_timeout(HEALTH_INTERVAL);
            if MOUSE_EPOCH.changed(&mut epoch) {
                crate::hit::set_button_down(&mouse_app, false);
                let reset = InputEvent::key("reset-pointer", "");
                let _ = mouse_app.emit_to("main", "pet-input", &reset);
                mouse_bridge.broadcast_input(&reset, None);
            }
            let ev = match incoming {
                Ok(stamped) if stamped.epoch == epoch => stamped.event,
                Ok(stamped) => {
                    if stamped.event.kind.button_edge().is_some() {
                        discard_dock_edge(stamped.event.dock_press);
                    }
                    continue;
                }
                Err(RecvTimeoutError::Disconnected) => break,
                _ => continue,
            };
            LAST_MOUSE.store(now_ms(), Ordering::Relaxed);
            let MouseEvent { kind, px, py, trail, .. } = ev;
            let (x, y) = (f64::from(px), f64::from(py));
            if let Some((edge, button, left_down)) = kind.button_edge() {
                crate::snow::on_global_pointer(&mouse_app, &mouse_bridge, kind, x, y, trail);
                crate::companion::on_global_pointer(&mouse_app, x, y);
                crate::garden::on_global_pointer(&mouse_app, x, y);
                // 按下或抬起前都先按当前坐标刷新穿透状态，避免快速甩鼠标后左/右键点空穿透
                match left_down {
                    Some(true) => {
                        let _ = crate::hit::update_physical(&mouse_app, x, y);
                        crate::hit::set_button_down(&mouse_app, true);
                    }
                    Some(false) => {
                        crate::hit::set_button_down(&mouse_app, false);
                        let _ = crate::hit::update_physical(&mouse_app, x, y);
                    }
                    None => {
                        let _ = crate::hit::update_physical(&mouse_app, x, y);
                    }
                }
                let ev_mouse = InputEvent::mouse(edge, button);
                let _ = mouse_app.emit_to("main", "pet-input", &ev_mouse);
                mouse_bridge.broadcast_input(&ev_mouse, None);
            } else {
                let (lx, ly) = crate::hit::update_physical(&mouse_app, x, y);
                crate::snow::on_global_pointer(&mouse_app, &mouse_bridge, kind, x, y, trail);
                crate::companion::on_global_pointer(&mouse_app, x, y);
                crate::garden::on_global_pointer(&mouse_app, x, y);
                let _ = mouse_app.emit("pet-pointer", serde_json::json!({ "x": lx, "y": ly }));
                mouse_bridge.broadcast_pointer(lx, ly);
            }
        }
    });

    // 单一键盘 + 焦点隐私工作线程：共享同一份 UIA 客户端与 Chromium 预热状态，兼顾即时首键拦截与 350ms 周期轮询
    let key_app = app.clone();
    let key_bridge = bridge.clone();
    std::thread::spawn(move || {
        const POLL_INTERVAL: Duration = Duration::from_millis(350);
        const FAST_POLL_INTERVAL: Duration = Duration::from_millis(80);
        let mut focus = FocusPrivacy::new();
        let mut epoch = KEY_EPOCH.current();
        let mut public_presses = [None; 256];
        let emit_main = |event: &InputEvent| {
            let _ = key_app.emit_to("main", "pet-input", event);
        };
        let reset_keyboard = |presses: &mut [Option<PublicPress>; 256]| {
            presses.fill(None);
            key_bridge.dispatch_windows_input(KeyDispatch::Reset, || true, emit_main);
        };
        let mut system_shield = false;
        let mut last_shield_gen = key_bridge.shield_generation();
        let mut next_poll = Instant::now();
        loop {
            let now = Instant::now();
            if now >= next_poll {
                let (assessment, current) = focus.evaluate(FocusCheckKind::Poll, system_shield, now);
                let next_shield = assessment.decision == FocusDecision::Shield;
                system_shield = next_shield;
                key_bridge.set_system_shield(Some(&key_app), next_shield);
                let gen = key_bridge.shield_generation();
                if public_presses
                    .iter()
                    .flatten()
                    .any(|&(_, held_focus)| gen != last_shield_gen || Some(held_focus) != current)
                {
                    reset_keyboard(&mut public_presses);
                }
                last_shield_gen = gen;
                next_poll = Instant::now() + POLL_INTERVAL;
            }
            let wait = next_poll
                .saturating_duration_since(Instant::now())
                .min(HEALTH_INTERVAL);
            let incoming = key_rx.recv_timeout(wait);
            if KEY_EPOCH.changed(&mut epoch) {
                reset_keyboard(&mut public_presses);
            }
            match incoming {
                Ok(Stamped {
                    epoch: event_epoch,
                    event:
                        KeyEvent {
                            down,
                            press,
                            vk,
                            captured,
                            focus: captured_focus,
                            shield_generation,
                        },
                }) if event_epoch == epoch => {
                    if down && vk == 0x1B {
                        crate::snow::on_global_escape(&key_app);
                        crate::companion::on_global_escape(&key_app);
                        crate::garden::on_global_escape(&key_app);
                        crate::fireworks::on_global_escape(&key_app);
                    }
                    let gen = key_bridge.shield_generation();
                    if gen != last_shield_gen {
                        if public_presses.iter().any(Option::is_some) {
                            reset_keyboard(&mut public_presses);
                        }
                        last_shield_gen = gen;
                    }
                    if gen != shield_generation || key_bridge.is_shield_active() {
                        continue;
                    }
                    // 无展示标签的功能键/媒体键不触发无谓的 UIA 检查或遮眼
                    let Some(label) = win_label(vk) else {
                        continue;
                    };
                    let check_now = Instant::now();
                    let check_kind = if down && is_text_input_vk(vk) {
                        FocusCheckKind::TextKeyDown
                    } else {
                        FocusCheckKind::NonTextKey
                    };
                    let (assessment, current) = focus.evaluate(check_kind, system_shield, check_now);
                    if epoch != KEY_EPOCH.current() {
                        continue;
                    }
                    match assessment.decision {
                        FocusDecision::Shield => {
                            system_shield = true;
                            key_bridge.set_system_shield(Some(&key_app), true);
                            if public_presses.iter().any(Option::is_some) {
                                reset_keyboard(&mut public_presses);
                            }
                            last_shield_gen = key_bridge.shield_generation();
                            next_poll = check_now + FAST_POLL_INTERVAL;
                            continue;
                        }
                        FocusDecision::SuppressKeyQuietly => {
                            next_poll = check_now + FAST_POLL_INTERVAL;
                        }
                        FocusDecision::Allow => {
                            system_shield = false;
                            key_bridge.set_system_shield(Some(&key_app), false);
                            next_poll = check_now + POLL_INTERVAL;
                        }
                    }
                    if epoch != KEY_EPOCH.current() {
                        continue;
                    }
                    let gen = key_bridge.shield_generation();
                    if gen != last_shield_gen {
                        if public_presses.iter().any(Option::is_some) {
                            reset_keyboard(&mut public_presses);
                        }
                        last_shield_gen = gen;
                    }
                    if gen != shield_generation || key_bridge.is_shield_active() {
                        continue;
                    }
                    let Some(slot) = public_presses.get_mut(vk as usize) else {
                        continue;
                    };
                    let was_public = slot.is_some();
                    let dispatch = assessment.filter_key(
                        KeyEdge {
                            vk,
                            down,
                            press,
                            label,
                            captured,
                            focus: captured_focus,
                        },
                        current,
                        Instant::now(),
                        slot,
                    );
                    if matches!(dispatch, KeyDispatch::Reset) {
                        public_presses = [None; 256];
                    }
                    if !dispatch_windows_keyboard(
                        &key_bridge,
                        dispatch,
                        || {
                            epoch == KEY_EPOCH.current()
                                && shield_generation == key_bridge.shield_generation()
                                && !key_bridge.is_shield_active()
                                && focus.capture_is_current(captured_focus)
                                && captured.elapsed() <= KEY_FRESHNESS
                        },
                        emit_main,
                    ) && (was_public || public_presses.iter().any(Option::is_some)) {
                        reset_keyboard(&mut public_presses);
                    }
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break,
                Ok(_) => {}
            }
        }
    });

    // 兜底光标追踪：若系统因 UAC / 钩子超时导致 WH_MOUSE_LL 静默，仍保持宠物命中测试与右键交互可用
    let fallback_app = app.clone();
    let fallback_bridge = bridge.clone();
    std::thread::spawn(move || {
        let mut last_pt: Option<(i32, i32)> = None;
        let mut tick: u32 = 0;
        loop {
            let hook_fresh = mouse_fresh(LAST_MOUSE.load(Ordering::Relaxed), now_ms());
            if hook_fresh {
                tick = tick.wrapping_add(1);
                std::thread::sleep(std::time::Duration::from_millis(300));
                continue;
            }
            if let Some((px, py)) = poll_cursor_physical() {
                let moved = last_pt
                    .replace((px, py))
                    .is_some_and(|prev| prev != (px, py));
                if moved {
                    let kind = PointerEventKind::Move;
                    let stamp = crate::snow::capture_trail_input(&fallback_bridge, kind);
                    let (lx, ly) = crate::hit::update_physical(&fallback_app, px as f64, py as f64);
                    crate::snow::on_global_pointer(&fallback_app, &fallback_bridge, kind, f64::from(px), f64::from(py), stamp);
                    crate::companion::on_global_pointer(&fallback_app, f64::from(px), f64::from(py));
                    crate::garden::on_global_pointer(&fallback_app, f64::from(px), f64::from(py));
                    let _ =
                        fallback_app.emit("pet-pointer", serde_json::json!({ "x": lx, "y": ly }));
                    fallback_bridge.broadcast_pointer(lx, ly);
                } else if tick % 6 == 0 {
                    let _ = crate::hit::update_physical(&fallback_app, px as f64, py as f64);
                }
            }
            tick = tick.wrapping_add(1);
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    });

    std::thread::spawn(move || {
        let mut previous = 0;
        for offset in RETRY_OFFSETS_MS {
            std::thread::sleep(Duration::from_millis(offset - previous));
            previous = offset;
            match run_input_pump(&app, &bridge) {
                Ok(()) => break, // WM_QUIT is terminal, not a reason to reinstall.
                Err(err) => eprintln!("VibePaw Windows input message loop: {err}"),
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::focus_policy::public_edge;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassInfoExW, RegisterClassExW, SetWindowLongW, UnregisterClassW, BS_AUTOCHECKBOX,
        BS_LEFTTEXT, CS_GLOBALCLASS, WINDOW_STYLE, WNDCLASSEXW, WS_CHILD, WS_POPUP,
    };

    #[test]
    fn dock_click_accepts_only_fresh_empty_lists_not_icons_or_unknown_targets() {
        use windows::Win32::UI::Accessibility::{
            UIA_ListControlTypeId, UIA_ListItemControlTypeId, UIA_TextControlTypeId,
        };
        let fresh = Duration::from_millis(3);
        assert!(dock_blank(Some(UIA_ListControlTypeId), fresh));
        for other in [UIA_ListItemControlTypeId, UIA_TextControlTypeId, UIA_ButtonControlTypeId,
            UIA_PaneControlTypeId, UIA_WindowControlTypeId]
        {
            assert!(!dock_blank(Some(other), fresh));
        }
        assert!(!dock_blank(None, fresh));
        assert!(!dock_blank(Some(UIA_ListControlTypeId), Duration::from_millis(55)));
        for v in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, 2.2, i32::MAX as f64 + 1.0] {
            assert!(dock_physical_point(v, 32.0).is_none());
            assert!(dock_physical_point(18.0, v).is_none());
        }
        let p = dock_physical_point(-1980.0, 540.0).unwrap();
        assert_eq!((p.x, p.y), (-1980, 540));
    }


    struct TestWindow(HWND);

    impl TestWindow {
        fn hidden(
            class: PCWSTR,
            style: WINDOW_STYLE,
            parent: Option<HWND>,
            module: Option<HINSTANCE>,
        ) -> Self {
            Self(unsafe {
                CreateWindowExW(
                    Default::default(), class, PCWSTR::null(), style,
                    0, 0, 100, 20, parent.unwrap_or_default(), None, module.unwrap_or_default(), None,
                ).expect("create a hidden Win32 test window")
            })
        }

        fn focus(&self, root: HWND) -> FocusStamp {
            let HWND(focused) = self.0;
            FocusStamp { foreground: root.0 as usize, focused: focused as usize }
        }

        fn set_password(&self, enabled: bool) {
            let old_style = unsafe { GetWindowLongW(self.0, GWL_STYLE) };
            assert_ne!(old_style, 0);
            let new_style = (old_style & !ES_PASSWORD) | if enabled { ES_PASSWORD } else { 0 };
            assert_eq!(unsafe { SetWindowLongW(self.0, GWL_STYLE, new_style) }, old_style);
            let style = unsafe { GetWindowLongW(self.0, GWL_STYLE) };
            assert_eq!(style & ES_PASSWORD != 0, enabled);
        }
    }

    impl Drop for TestWindow {
        fn drop(&mut self) {
            let _ = unsafe { DestroyWindow(self.0) };
        }
    }

    #[test]
    fn live_trail_uia_distinguishes_password_unsupported_and_failed_queries() {
        use windows::core::VARIANT;
        assert!(!trail_password_blocked(password_property(&VARIANT::from(false), None)));
        assert!(trail_password_blocked(password_property(&VARIANT::from(true), None)));
        assert!(trail_password_blocked(password_property(&VARIANT::from(0i32), None)));
        assert!(!trail_password_blocked(Some(PasswordProperty::NotSupported)));
        assert!(trail_password_blocked(None));
    }

    #[test]
    fn native_edit_password_style_is_read_again_on_the_same_hwnd() {
        let edit = TestWindow::hidden(w!("Edit"), WS_POPUP, None, None);
        assert!(!native_trail_password_blocked(edit.0));
        edit.set_password(true);
        assert!(native_trail_password_blocked(edit.0));
    }

    #[test]
    fn queued_move_and_down_captured_at_a_native_password_edit_never_reach_the_overlay() {
        let edit = TestWindow::hidden(w!("Edit"), WS_POPUP, None, None);
        let focus = edit.focus(edit.0);
        // Supply a stable focus snapshot without changing the user's foreground window.
        crate::snow::assert_password_capture_drops_queued_pointer(
            "native Edit",
            |enabled| edit.set_password(enabled),
            || check_trail_capture_focus(|| focus),
        );
        assert!(check_trail_capture_focus(|| FocusStamp { focused: 0, ..focus }).is_none());
    }

    #[test]
    fn destroyed_focus_hwnd_fails_closed_on_style_read() {
        let edit = TestWindow::hidden(w!("Edit"), WS_POPUP, None, None);
        let focus = edit.focus(edit.0);
        assert!(check_trail_capture_focus(|| focus).is_some());
        drop(edit);
        assert!(check_trail_capture_focus(|| focus).is_none());
    }

    #[test]
    fn formerly_exempt_superclassed_edit_cannot_stamp_password_pointer_events() {
        const CLASS_NAME: PCWSTR = w!("Chrome_WidgetWin_1");
        struct RegisteredClass(HINSTANCE);
        impl Drop for RegisteredClass {
            fn drop(&mut self) {
                let _ = unsafe { UnregisterClassW(CLASS_NAME, self.0) };
            }
        }

        let module = HINSTANCE(unsafe { GetModuleHandleW(PCWSTR::null()) }.unwrap().0);
        let mut class = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            ..Default::default()
        };
        unsafe { GetClassInfoExW(None, w!("Edit"), &mut class) }.expect("clone the Win32 edit class");
        class.hInstance = module;
        class.lpszClassName = CLASS_NAME;
        class.style.0 &= !CS_GLOBALCLASS.0;
        assert_ne!(unsafe { RegisterClassExW(&class) }, 0, "register the cloned edit class");
        let _registered = RegisteredClass(module);

        let root = TestWindow::hidden(w!("Static"), WS_POPUP, None, None);
        for (style, parent) in [(WS_POPUP, None), (WS_CHILD, Some(root.0))] {
            let edit = TestWindow::hidden(
                CLASS_NAME, style | WINDOW_STYLE(ES_PASSWORD as u32), parent, Some(module),
            );
            let mut buf = [0u16; 256];
            let len = unsafe { GetClassNameW(edit.0, &mut buf) };
            assert!(len > 0 && (len as usize) < buf.len() - 1);
            assert_eq!(&buf[..len as usize], unsafe { CLASS_NAME.as_wide() });
            assert_ne!(unsafe { GetWindowLongW(edit.0, GWL_STYLE) } & ES_PASSWORD, 0);

            let focus = edit.focus(parent.unwrap_or(edit.0));
            crate::snow::assert_password_capture_drops_queued_pointer(
                "Edit registered as Chrome_WidgetWin_1",
                |enabled| edit.set_password(enabled),
                || check_trail_capture_focus(|| focus),
            );
        }
    }

    #[test]
    fn button_with_lefttext_is_blocked_but_ordinary_button_can_capture() {
        let root = TestWindow::hidden(w!("Static"), WS_POPUP, None, None);
        for (style, blocked) in [
            (BS_AUTOCHECKBOX, false),
            (BS_AUTOCHECKBOX | BS_LEFTTEXT, true),
        ] {
            let button = TestWindow::hidden(
                w!("Button"), WS_CHILD | WINDOW_STYLE(style as u32), Some(root.0), None,
            );
            assert_eq!(unsafe { GetWindowLongW(button.0, GWL_STYLE) } & ES_PASSWORD != 0, blocked);
            assert_eq!(check_trail_capture_focus(|| button.focus(root.0)).is_none(), blocked);
        }
    }

    #[test]
    fn focus_privacy_client_supports_bounded_uia_queries() {
        std::thread::spawn(|| unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED)
                .ok()
                .expect("initialize the privacy worker's MTA");
            struct ComGuard;
            impl Drop for ComGuard {
                fn drop(&mut self) {
                    unsafe { windows::Win32::System::Com::CoUninitialize() };
                }
            }
            let _guard = ComGuard;
            let (client, _cache) = FocusPrivacy::client(&[UIA_IsPasswordPropertyId])
                .expect("create the bounded UIA client");
            let timeouts: IUIAutomation2 = client.cast().expect("UIA client supports timeouts");
            assert_eq!(timeouts.ConnectionTimeout().unwrap(), 100);
            assert_eq!(timeouts.TransactionTimeout().unwrap(), 100);
        })
        .join()
        .expect("privacy worker can initialize on Windows");
    }


    #[test]
    fn dropped_edge_invalidates_stale_input_and_clears_only_the_correct_domain() {
        let keys = InputEpoch::default();
        let mouse = InputEpoch::default();
        let (tx, rx) = sync_channel(1);
        keys.send(&tx, "keydown", true);
        keys.send(&tx, "keyup", true);
        let mut seen = 0;
        assert!(keys.changed(&mut seen));
        assert_ne!(rx.recv().unwrap().epoch, seen);
        assert!(!mouse.changed(&mut 0));
        assert!(!keys.changed(&mut seen));
        keys.send(&tx, "next keydown", true);
        assert_eq!(rx.recv().unwrap().epoch, seen);
        mouse.send(&tx, "move", false);
        mouse.send(&tx, "dropped move", false);
        assert_eq!(mouse.current(), 0);
    }

    #[test]
    fn focus_and_desktop_loss_release_held_input_without_new_pressed_edges() {
        let first = InputFocus {
            foreground: HWND(1usize as *mut _),
            control: HWND(2usize as *mut _),
        };
        let next_control = InputFocus {
            control: HWND(3usize as *mut _),
            ..first
        };
        assert_eq!(first.releases(next_control), (true, false));
        assert_eq!(first.releases(InputFocus::default()), (true, true));
        assert_eq!(first.releases(first), (false, false));
        let mut held = PhysicalKey {
            down: false,
            press: 0,
        };
        assert!(!held.clear_missed_release(|| panic!("do not poll untracked keys")));
        assert_eq!(held.edge(true), Some(1));
        assert!(!held.clear_missed_release(|| true));
        assert!(held.clear_missed_release(|| false));
        assert_eq!(held.edge(false), None);
        let mut published = Some(2);
        assert!(!public_edge(&mut published, false, 1));
        assert!(public_edge(&mut published, false, 2));
    }

    #[test]
    fn hook_install_failures_and_message_errors_cannot_spin_or_report_ready() {
        let mut hooks = InstalledHooks::default();
        assert_eq!(
            hooks.connect(|_| Err(windows::core::Error::from_win32())),
            0
        );
        assert!(pump_message(-1).is_err());
        assert!(!pump_message(0).unwrap());
        assert!(pump_message(1).unwrap());
        let start = Instant::now();
        let mut retries = RetrySchedule::new(start);
        let attempts = (0..=10_000)
            .filter(|ms| retries.due(start + Duration::from_millis(*ms)))
            .collect::<Vec<_>>();
        assert_eq!(attempts, RETRY_OFFSETS_MS);
        assert!(!retries.due(start + Duration::from_secs(120)));
    }

    #[test]
    fn keyboard_activity_cannot_suppress_mouse_fallback_and_clock_wrap_is_safe() {
        for now in 1_000..3_000 {
            assert_eq!(mouse_fresh(1_000, now), now < 1_600);
        }
        assert!(mouse_fresh(u32::MAX - 20, 10));
        assert!(!mouse_fresh(0, 10));
    }

    #[test]
    fn releasing_a_private_press_never_reveals_its_name() {
        let mut key = PhysicalKey {
            down: false,
            press: 0,
        };
        let mut public = None;
        assert_eq!(key.edge(false), None);
        let first = key.edge(true).unwrap();
        assert!(public_edge(&mut public, true, first));
        assert_eq!(key.edge(true), None);
        // The first release and the next press were shielded before reaching the worker.
        key.edge(false).unwrap();
        key.edge(true).unwrap();
        assert!(!public_edge(&mut public, false, key.edge(false).unwrap()));
        assert!(public_edge(&mut public, true, key.edge(true).unwrap()));
        assert!(public_edge(&mut public, false, key.edge(false).unwrap()));
    }

    #[test]
    fn text_input_vk_excludes_modifiers_and_navigation_keys() {
        assert!(is_text_input_vk(0x37)); // '7'
        assert!(is_text_input_vk(0x41)); // 'A'
        assert!(is_text_input_vk(0x20)); // Space
        assert!(is_text_input_vk(0x08)); // Backspace
        assert!(!is_text_input_vk(0x09)); // Tab
        assert!(!is_text_input_vk(0x12)); // Alt
        assert!(!is_text_input_vk(0xA4)); // Left Alt
        assert!(!is_text_input_vk(0x11)); // Ctrl
        assert!(!is_text_input_vk(0x1B)); // Esc
        assert!(!is_text_input_vk(0x28)); // ArrowDown
    }
}
