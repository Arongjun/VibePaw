// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Windows 全局输入监听：低级钩子（WH_KEYBOARD_LL / WH_MOUSE_LL）。
//!
//! 钩子回调运行在系统输入关键路径上：回调内仅做无锁节流与去重，
//! 通过有界 channel 异步投递给后台线程执行命中测试和 Tauri IPC，避免拖慢全局鼠标与键盘。

use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{sync_channel, RecvTimeoutError, SyncSender, TrySendError};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use windows::core::{Interface, PCWSTR};
use windows::Win32::Foundation::{BOOL, HANDLE, HINSTANCE, HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::StationsAndDesktops::{
    GetThreadDesktop, GetUserObjectInformationW, HDESK, UOI_IO,
};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::System::Variant::VT_BOOL;
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomation2, IUIAutomationCacheRequest, SetWinEventHook,
    TreeScope_Element, UIA_AppBarControlTypeId, UIA_ButtonControlTypeId, UIA_ControlTypePropertyId,
    UIA_CustomControlTypeId, UIA_DocumentControlTypeId, UIA_GroupControlTypeId,
    UIA_HasKeyboardFocusPropertyId, UIA_IsPasswordPropertyId, UIA_NativeWindowHandlePropertyId,
    UIA_PaneControlTypeId, UIA_ProcessIdPropertyId, UIA_WindowControlTypeId, UnhookWinEvent,
    HWINEVENTHOOK,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetAncestor, GetClassNameW, GetForegroundWindow,
    GetGUIThreadInfo, GetMessageW, GetPhysicalCursorPos, GetWindowLongW, GetWindowThreadProcessId,
    KillTimer, SetTimer, SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx,
    EVENT_SYSTEM_DESKTOPSWITCH, GA_ROOT, GUITHREADINFO, GWL_STYLE, HHOOK, KBDLLHOOKSTRUCT, MSG,
    MSLLHOOKSTRUCT, WH_KEYBOARD_LL, WH_MOUSE_LL, WINEVENT_OUTOFCONTEXT, WM_KEYDOWN, WM_KEYUP,
    WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SYSKEYDOWN,
    WM_SYSKEYUP, WM_TIMER,
};

use crate::bridge::BridgeState;
use crate::focus_policy::{
    is_text_input_vk, FocusAssessment, FocusCheckKind, FocusDecision, FocusEvidence,
    FocusObservation, FocusPolicy, FocusStamp, KeyDispatch, KeyEdge, PasswordProperty,
};
use crate::keys::{win_label, InputEvent};

const ES_MULTILINE: i32 = 0x0004;
const ES_PASSWORD: i32 = 0x0020;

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

// Construct and use the UIA client on its own MTA keyboard/privacy worker, outside the low-level hook.
struct FocusPrivacy {
    automation: Option<(IUIAutomation, IUIAutomationCacheRequest)>,
    initialized: bool,
    policy: FocusPolicy,
}

impl FocusPrivacy {
    unsafe fn client() -> windows::core::Result<(IUIAutomation, IUIAutomationCacheRequest)> {
        let client: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
        let timeouts: IUIAutomation2 = client.cast()?;
        timeouts.SetConnectionTimeout(100)?;
        timeouts.SetTransactionTimeout(100)?;
        let request = client.CreateCacheRequest()?;
        request.SetTreeScope(TreeScope_Element)?;
        for property in [
            UIA_IsPasswordPropertyId,
            UIA_ProcessIdPropertyId,
            UIA_HasKeyboardFocusPropertyId,
            UIA_ControlTypePropertyId,
            UIA_NativeWindowHandlePropertyId,
        ] {
            request.AddProperty(property)?;
        }
        Ok((client, request))
    }

    fn new() -> Self {
        unsafe {
            let initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            Self {
                automation: initialized.then(|| Self::client().ok()).flatten(),
                initialized,
                policy: FocusPolicy::new(),
            }
        }
    }

    fn evaluate(
        &mut self,
        stamp: FocusStamp,
        kind: FocusCheckKind,
        currently_shielded: bool,
        now: Instant,
    ) -> FocusAssessment {
        let evidence = unsafe { self.observe(stamp) };
        self.policy.assess(evidence, kind, currently_shielded, now)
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
        let mut obs = FocusObservation {
            window_hwnd: stamp.foreground,
            foreground_pid: fg_pid,
            has_focus_hwnd: true,
            is_chromium: is_chromium(&class)
                || (fg != focused && class_name(fg).is_some_and(|class| is_chromium(&class))),
            owner_pid,
            has_element: false,
            element_pid: 0,
            has_keyboard_focus: false,
            is_container: true,
            is_password: PasswordProperty::NotSupported,
        };
        if class == "edit" || class.starts_with("richedit") || class.contains(".edit.") {
            let style = GetWindowLongW(focused, GWL_STYLE);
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
        FocusEvidence::Observed(obs)
    }
}

impl Drop for FocusPrivacy {
    fn drop(&mut self) {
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
    focus: FocusStamp,
    shield_generation: u64,
}

#[derive(Clone, Copy)]
enum MouseEvent {
    Btn {
        kind: &'static str,
        button: &'static str,
        left_down: Option<bool>,
        px: i32,
        py: i32,
    },
    Move {
        px: i32,
        py: i32,
    },
}

struct InputHook {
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

    fn send<T>(&self, sender: &SyncSender<Stamped<T>>, event: T, is_edge: bool) {
        let stamped = Stamped {
            epoch: self.current(),
            event,
        };
        if matches!(sender.try_send(stamped), Err(TrySendError::Full(_))) && is_edge {
            // A full queue can drop an up edge. Invalidate queued input and clear held state.
            self.invalidate();
        }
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

fn poll_cursor_physical() -> Option<(i32, i32)> {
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
                            focus: focus_stamp(),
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
        let msg = wparam.0 as u32;
        if let Some(hook) = HOOK.get() {
            let tx = &hook.mouse_tx;
            match msg {
                WM_MOUSEMOVE => {
                    let interval = if BUTTONS_DOWN.load(Ordering::Relaxed) & LEFT_BUTTON != 0 {
                        12
                    } else {
                        16
                    };
                    let last = LAST_MOVE_MS.load(Ordering::Relaxed);
                    if ms.time.wrapping_sub(last) >= interval {
                        LAST_MOVE_MS.store(ms.time, Ordering::Relaxed);
                        MOUSE_EPOCH.send(
                            tx,
                            MouseEvent::Move {
                                px: ms.pt.x,
                                py: ms.pt.y,
                            },
                            false,
                        );
                    }
                }
                WM_LBUTTONDOWN | WM_LBUTTONUP | WM_RBUTTONDOWN | WM_RBUTTONUP => {
                    let left = matches!(msg, WM_LBUTTONDOWN | WM_LBUTTONUP);
                    let down = matches!(msg, WM_LBUTTONDOWN | WM_RBUTTONDOWN);
                    let bit = if left { LEFT_BUTTON } else { RIGHT_BUTTON };
                    if down {
                        BUTTONS_DOWN.fetch_or(bit, Ordering::Relaxed);
                    } else {
                        BUTTONS_DOWN.fetch_and(!bit, Ordering::Relaxed);
                    }
                    MOUSE_EPOCH.send(
                        tx,
                        MouseEvent::Btn {
                            kind: if down { "mousedown" } else { "mouseup" },
                            button: if left { "left" } else { "right" },
                            left_down: left.then_some(down),
                            px: ms.pt.x,
                            py: ms.pt.y,
                        },
                        true,
                    );
                }
                _ => {}
            }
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
        KEY_EPOCH.invalidate();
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

unsafe extern "system" fn desktop_switched(
    _: HWINEVENTHOOK,
    _: u32,
    _: HWND,
    _: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    KEY_EPOCH.invalidate();
    MOUSE_EPOCH.invalidate();
    LAST_MOUSE.store(0, Ordering::Relaxed);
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
    let desktop_hook = unsafe {
        SetWinEventHook(
            EVENT_SYSTEM_DESKTOPSWITCH,
            EVENT_SYSTEM_DESKTOPSWITCH,
            None,
            Some(desktop_switched),
            0,
            0,
            WINEVENT_OUTOFCONTEXT,
        )
    };
    if desktop_hook.is_invalid() {
        eprintln!("VibePaw Windows desktop notification unavailable; using focus polling");
    }
    let result = (|| {
        let mut installed = InstalledHooks::default();
        let mut active = false;
        let mut focus = InputFocus::default();
        let mut retries = RetrySchedule::new(Instant::now());
        let mut health_tick = || {
            let live = desktop_receives_input(desktop);
            if live != active {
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
                KEY_EPOCH.invalidate();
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
    if !desktop_hook.is_invalid() {
        let _ = unsafe { UnhookWinEvent(desktop_hook) };
    }
    let _ = unsafe { KillTimer(None, timer) };
    result
}

pub fn spawn(app: AppHandle) {
    let bridge = app.state::<Arc<BridgeState>>().inner().clone();
    let (key_tx, key_rx) = sync_channel(128);
    let (mouse_tx, mouse_rx) = sync_channel(256);
    if HOOK
        .set(InputHook {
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
                Err(RecvTimeoutError::Disconnected) => break,
                _ => continue,
            };
            LAST_MOUSE.store(now_ms(), Ordering::Relaxed);
            match ev {
                MouseEvent::Btn {
                    kind,
                    button,
                    left_down,
                    px,
                    py,
                } => {
                    crate::snow::on_global_pointer_physical(&mouse_app, px as f64, py as f64);
                    // 按下或抬起前都先按当前坐标刷新穿透状态，避免快速甩鼠标后左/右键点空穿透
                    match left_down {
                        Some(true) => {
                            let _ = crate::hit::update_physical(&mouse_app, px as f64, py as f64);
                            crate::hit::set_button_down(&mouse_app, true);
                        }
                        Some(false) => {
                            crate::hit::set_button_down(&mouse_app, false);
                            let _ = crate::hit::update_physical(&mouse_app, px as f64, py as f64);
                        }
                        None => {
                            let _ = crate::hit::update_physical(&mouse_app, px as f64, py as f64);
                        }
                    }
                    let ev_mouse = InputEvent::mouse(kind, button);
                    let _ = mouse_app.emit_to("main", "pet-input", &ev_mouse);
                    mouse_bridge.broadcast_input(&ev_mouse, None);
                }
                MouseEvent::Move { px, py } => {
                    let (lx, ly) = crate::hit::update_physical(&mouse_app, px as f64, py as f64);
                    crate::snow::on_global_pointer_physical(&mouse_app, px as f64, py as f64);
                    let _ = mouse_app.emit("pet-pointer", serde_json::json!({ "x": lx, "y": ly }));
                    mouse_bridge.broadcast_pointer(lx, ly);
                }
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
        let mut system_shield = false;
        let mut last_shield_gen = key_bridge.shield_generation();
        let mut next_poll = Instant::now();
        loop {
            let now = Instant::now();
            if now >= next_poll {
                let assessment =
                    focus.evaluate(focus_stamp(), FocusCheckKind::Poll, system_shield, now);
                let next_shield = assessment.decision == FocusDecision::Shield;
                system_shield = next_shield;
                key_bridge.set_system_shield(Some(&key_app), next_shield);
                let gen = key_bridge.shield_generation();
                if gen != last_shield_gen {
                    public_presses = [None; 256];
                    last_shield_gen = gen;
                }
                next_poll = Instant::now() + POLL_INTERVAL;
            }
            let wait = next_poll
                .saturating_duration_since(Instant::now())
                .min(HEALTH_INTERVAL);
            let incoming = key_rx.recv_timeout(wait);
            if KEY_EPOCH.changed(&mut epoch) {
                public_presses = [None; 256];
                let reset = InputEvent::key("reset-keyboard", "");
                let _ = key_app.emit_to("main", "pet-input", &reset);
                key_bridge.broadcast_input(&reset, None);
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
                    }
                    let gen = key_bridge.shield_generation();
                    if gen != last_shield_gen {
                        public_presses = [None; 256];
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
                    let checked_focus = focus_stamp();
                    let assessment =
                        focus.evaluate(checked_focus, check_kind, system_shield, check_now);
                    if epoch != KEY_EPOCH.current() {
                        continue;
                    }
                    match assessment.decision {
                        FocusDecision::Shield => {
                            system_shield = true;
                            key_bridge.set_system_shield(Some(&key_app), true);
                            public_presses = [None; 256];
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
                        public_presses = [None; 256];
                        last_shield_gen = gen;
                    }
                    if gen != shield_generation || key_bridge.is_shield_active() {
                        continue;
                    }
                    let Some(slot) = public_presses.get_mut(vk as usize) else {
                        continue;
                    };
                    // Reject a focus change either before or during the UIA query.
                    let after_query = focus_stamp();
                    let current = if after_query == checked_focus {
                        after_query
                    } else {
                        FocusStamp {
                            foreground: 0,
                            focused: 0,
                        }
                    };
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
                    if !key_bridge.dispatch_windows_input(
                        dispatch,
                        || {
                            epoch == KEY_EPOCH.current()
                                && shield_generation == key_bridge.shield_generation()
                        },
                        |event| {
                            let _ = key_app.emit_to("main", "pet-input", event);
                        },
                    ) {
                        public_presses = [None; 256];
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
                    let (lx, ly) = crate::hit::update_physical(&fallback_app, px as f64, py as f64);
                    crate::snow::on_global_pointer_physical(&fallback_app, px as f64, py as f64);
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
