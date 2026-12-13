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
use windows::core::PCWSTR;
use windows::Win32::Foundation::{BOOL, HANDLE, HINSTANCE, HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::StationsAndDesktops::{
    GetThreadDesktop, GetUserObjectInformationW, HDESK, UOI_IO,
};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetForegroundWindow, GetGUIThreadInfo, GetMessageW,
    GetPhysicalCursorPos, GetWindowLongW, KillTimer, SetTimer, SetWindowsHookExW, TranslateMessage,
    UnhookWindowsHookEx, EVENT_SYSTEM_DESKTOPSWITCH, GUITHREADINFO, GWL_STYLE, HHOOK,
    KBDLLHOOKSTRUCT, MSG, MSLLHOOKSTRUCT, WH_KEYBOARD_LL, WH_MOUSE_LL, WINEVENT_OUTOFCONTEXT,
    WM_KEYDOWN, WM_KEYUP, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_RBUTTONDOWN, WM_RBUTTONUP,
    WM_SYSKEYDOWN, WM_SYSKEYUP, WM_TIMER,
};

use crate::bridge::BridgeState;
use crate::focus_policy::{
    FocusCheckKind, FocusDecision, FocusObservation, FocusPolicy, PasswordProperty,
};
use crate::keys::{win_label, InputEvent};

const ES_MULTILINE: i32 = 0x0004;
const ES_PASSWORD: i32 = 0x0020;

fn is_text_input_vk(vk: u32) -> bool {
    matches!(
        vk,
        0x30..=0x39 // 0-9
        | 0x41..=0x5A // A-Z
        | 0x60..=0x6F // Numpad digits & operators
        | 0xBA..=0xC0 // OEM punctuation
        | 0xDB..=0xDF // OEM brackets & quotes
        | 0xE2 // OEM_102
        | 0x20 // Space
        | 0x08 // Backspace
        | 0x2E // Delete
        | 0xE5 // VK_PROCESSKEY (IME)
    )
}

// Construct and use the UIA client on its own MTA keyboard/privacy worker, outside the low-level hook.
struct FocusPrivacy {
    automation: Option<windows::Win32::UI::Accessibility::IUIAutomation>,
    initialized: bool,
    policy: FocusPolicy,
}

impl FocusPrivacy {
    fn new() -> Self {
        use windows::Win32::{System::Com::*, UI::Accessibility::CUIAutomation};
        unsafe {
            let initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let automation = if initialized {
                CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()
            } else {
                None
            };
            Self {
                automation,
                initialized,
                policy: FocusPolicy::new(),
            }
        }
    }

    fn evaluate(
        &mut self,
        kind: FocusCheckKind,
        currently_shielded: bool,
        now: Instant,
    ) -> FocusDecision {
        use windows::Win32::UI::{
            Accessibility::{
                UIA_CustomControlTypeId, UIA_DocumentControlTypeId, UIA_IsPasswordPropertyId,
                UIA_PaneControlTypeId, UIA_WindowControlTypeId,
            },
            WindowsAndMessaging::{GetClassNameW, GetWindowThreadProcessId},
        };
        unsafe {
            let fg = GetForegroundWindow();
            let mut info = GUITHREADINFO {
                cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
                ..Default::default()
            };
            let mut gui_ok = GetGUIThreadInfo(0, &mut info).is_ok();
            let mut fg_pid = 0u32;
            let fg_tid = if !fg.is_invalid() {
                GetWindowThreadProcessId(fg, Some(&mut fg_pid))
            } else {
                0
            };
            if !gui_ok && fg_tid != 0 {
                gui_ok = GetGUIThreadInfo(fg_tid, &mut info).is_ok();
            }
            if !gui_ok && fg.is_invalid() {
                // 无前景窗口（桌面过渡、锁屏、Alt+Tab 视图等）：绝不误触发遮眼。
                self.policy.reset_non_chromium();
                return FocusDecision::Allow;
            }
            // VibePaw 自身窗口（桌宠、控制中心、指针工坊、AI 额度卡等）没有密码框，避免 WebView2 预热误遮眼。
            if fg_pid != 0 && fg_pid == std::process::id() {
                self.policy.reset_non_chromium();
                return FocusDecision::Allow;
            }

            let has_focus_hwnd = gui_ok && !info.hwndFocus.is_invalid();
            let target_hwnd = if has_focus_hwnd {
                info.hwndFocus
            } else if gui_ok && !info.hwndActive.is_invalid() {
                info.hwndActive
            } else if !fg.is_invalid() {
                fg
            } else {
                self.policy.reset_non_chromium();
                return FocusDecision::Allow;
            };
            let window_hwnd = if !fg.is_invalid() {
                fg.0 as usize
            } else {
                target_hwnd.0 as usize
            };

            let mut class_buf = [0u16; 128];
            let mut len = GetClassNameW(target_hwnd, &mut class_buf);
            let mut class_hwnd = target_hwnd;
            if len == 0 && !fg.is_invalid() && fg != target_hwnd {
                len = GetClassNameW(fg, &mut class_buf);
                class_hwnd = fg;
            }
            if len == 0 {
                // 目标窗口刚刚销毁（例如菜单/气泡/弹窗关闭瞬间）：不误触发遮眼。
                self.policy.reset_non_chromium();
                return FocusDecision::Allow;
            }
            let class = String::from_utf16_lossy(&class_buf[..len as usize]).to_ascii_lowercase();
            let is_win32_edit =
                class == "edit" || class.starts_with("richedit") || class.contains(".edit.");
            if is_win32_edit {
                let style = GetWindowLongW(class_hwnd, GWL_STYLE);
                if (style & ES_PASSWORD != 0) && (style & ES_MULTILINE == 0) {
                    return self.policy.evaluate(
                        FocusObservation {
                            window_hwnd,
                            foreground_pid: fg_pid,
                            has_focus_hwnd,
                            is_chromium: false,
                            owner_pid: fg_pid,
                            has_element: true,
                            element_pid: fg_pid,
                            has_keyboard_focus: true,
                            is_container: false,
                            is_password: PasswordProperty::True,
                        },
                        kind,
                        currently_shielded,
                        now,
                    );
                }
            }

            let mut is_chromium =
                class.starts_with("chrome_widgetwin_") || class == "chrome_renderwidgethosthwnd";
            if !is_chromium && !fg.is_invalid() && fg != class_hwnd {
                let mut fg_class_buf = [0u16; 128];
                let fg_len = GetClassNameW(fg, &mut fg_class_buf);
                if fg_len > 0 {
                    let fg_class = String::from_utf16_lossy(&fg_class_buf[..fg_len as usize])
                        .to_ascii_lowercase();
                    is_chromium = fg_class.starts_with("chrome_widgetwin_")
                        || fg_class == "chrome_renderwidgethosthwnd";
                }
            }

            let mut owner_pid = 0u32;
            GetWindowThreadProcessId(target_hwnd, Some(&mut owner_pid));
            if owner_pid == 0 {
                owner_pid = fg_pid;
            }

            let Some(client) = &self.automation else {
                return FocusDecision::Allow;
            };

            // 按键检查遇到瞬态 UIA_E_ELEMENTNOTAVAILABLE（如中文输入法候选框提交消失、DOM 重绘）时立即重试一次。
            let element = match client.GetFocusedElement() {
                Ok(el) => Some(el),
                Err(_) if kind != FocusCheckKind::Poll => client.GetFocusedElement().ok(),
                Err(_) => None,
            };

            let obs = match element {
                Some(element) => {
                    let is_password =
                        match element.GetCurrentPropertyValueEx(UIA_IsPasswordPropertyId, true) {
                            Ok(property) => {
                                let not_supported = client
                                    .CheckNotSupported(&property)
                                    .map(|b| b.as_bool())
                                    .unwrap_or(false);
                                if not_supported {
                                    PasswordProperty::NotSupported
                                } else {
                                    match bool::try_from(&property) {
                                        Ok(true) => PasswordProperty::True,
                                        Ok(false) => PasswordProperty::False,
                                        Err(_) => PasswordProperty::NotSupported,
                                    }
                                }
                            }
                            Err(_) => PasswordProperty::NotSupported,
                        };

                    let (has_element, element_pid, has_keyboard_focus, is_container) =
                        if is_chromium && is_password != PasswordProperty::True {
                            let containers = [
                                UIA_DocumentControlTypeId,
                                UIA_WindowControlTypeId,
                                UIA_PaneControlTypeId,
                                UIA_CustomControlTypeId,
                            ];
                            match (
                                element.CurrentProcessId(),
                                element.CurrentHasKeyboardFocus(),
                                element.CurrentControlType(),
                            ) {
                                (Ok(pid), Ok(hkf), Ok(ct)) => {
                                    (true, pid as u32, hkf.as_bool(), containers.contains(&ct))
                                }
                                _ => (false, 0, false, false),
                            }
                        } else {
                            (true, owner_pid, true, false)
                        };

                    FocusObservation {
                        window_hwnd,
                        foreground_pid: fg_pid,
                        has_focus_hwnd,
                        is_chromium,
                        owner_pid,
                        has_element,
                        element_pid,
                        has_keyboard_focus,
                        is_container,
                        is_password,
                    }
                }
                None => FocusObservation {
                    window_hwnd,
                    foreground_pid: fg_pid,
                    has_focus_hwnd,
                    is_chromium,
                    owner_pid,
                    has_element: false,
                    element_pid: 0,
                    has_keyboard_focus: false,
                    is_container: false,
                    is_password: PasswordProperty::NotSupported,
                },
            };

            self.policy.evaluate(obs, kind, currently_shielded, now)
        }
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
    foreground: usize,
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

fn public_edge(last_down: &mut Option<u64>, down: bool, press: u64) -> bool {
    if down {
        *last_down = Some(press);
        true
    } else if *last_down == Some(press) {
        *last_down = None;
        true
    } else {
        false
    }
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
                if esc_down || !hook.bridge.is_shield_active() {
                    KEY_EPOCH.send(
                        &hook.key_tx,
                        KeyEvent {
                            down,
                            press,
                            vk: kb.vkCode,
                            captured: Instant::now(),
                            foreground: GetForegroundWindow().0 as usize,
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
                let decision = focus.evaluate(FocusCheckKind::Poll, system_shield, now);
                let next_shield = decision == FocusDecision::Shield;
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
                            foreground,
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
                    if key_bridge.is_shield_active() {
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
                    let decision = focus.evaluate(check_kind, system_shield, check_now);
                    if epoch != KEY_EPOCH.current() {
                        continue;
                    }
                    match decision {
                        FocusDecision::Shield => {
                            system_shield = true;
                            key_bridge.set_system_shield(Some(&key_app), true);
                            public_presses = [None; 256];
                            last_shield_gen = key_bridge.shield_generation();
                            next_poll = check_now + FAST_POLL_INTERVAL;
                            continue;
                        }
                        FocusDecision::SuppressKeyQuietly => {
                            // 切窗或瞬态 UIA 抖动时静默抑制本次存疑按键，不误闪遮眼动画；
                            // 80ms 后快速复查，若是真实密码框立即拉起遮眼。
                            next_poll = check_now + FAST_POLL_INTERVAL;
                            if !down {
                                if let Some(slot) = public_presses.get_mut(vk as usize) {
                                    if *slot == Some(press) && public_edge(slot, down, press) {
                                        let ev_key = InputEvent::key("keyup", label);
                                        let _ = key_app.emit_to("main", "pet-input", &ev_key);
                                        key_bridge.broadcast_input(&ev_key, Some((vk, captured)));
                                    }
                                }
                            }
                            continue;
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
                    if key_bridge.is_shield_active() {
                        continue;
                    }
                    let Some(slot) = public_presses.get_mut(vk as usize) else {
                        continue;
                    };
                    let paired_public_up = !down && *slot == Some(press);
                    // A queued keydown may belong to a control that has already lost focus.
                    // Allow releasing an already-public press on unprotected focus so dialog-closing keys do not stick.
                    if !paired_public_up
                        && (foreground == 0
                            || foreground != unsafe { GetForegroundWindow() }.0 as usize
                            || captured.elapsed() > Duration::from_millis(100))
                    {
                        continue;
                    }
                    // Releasing after leaving a protected field must not name a private press.
                    if !public_edge(slot, down, press) {
                        continue;
                    }
                    let kind = if down { "keydown" } else { "keyup" };
                    let ev_key = InputEvent::key(kind, label);
                    let _ = key_app.emit_to("main", "pet-input", &ev_key);
                    key_bridge.broadcast_input(&ev_key, Some((vk, captured)));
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
