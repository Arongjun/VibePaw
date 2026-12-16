// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Interrupt only the verified title-drag wait. A LOCATIONCHANGE carries
//! no coordinates: the ensuing ordinary poll rechecks HWND, PID, foreground,
//! DWM frame, size, bounds and session before publishing anything.

use super::{active_move_thread, Foreground};
use std::cell::Cell;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, WAIT_OBJECT_0, WAIT_TIMEOUT};
use windows::Win32::System::Threading::{
    CreateWaitableTimerExW, SetWaitableTimer, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
    SYNCHRONIZATION_SYNCHRONIZE, TIMER_MODIFY_STATE,
};
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::WindowsAndMessaging::{
    MsgWaitForMultipleObjectsEx, PeekMessageW, CHILDID_SELF, EVENT_OBJECT_LOCATIONCHANGE, MSG,
    MWMO_INPUTAVAILABLE, OBJID_WINDOW, PM_NOREMOVE, QS_ALLINPUT, WINEVENT_OUTOFCONTEXT,
    WINEVENT_SKIPOWNPROCESS,
};

// Out-of-context WinEvents are delivered to the installer. Keep precisely
// one bit on the poll thread. No mutex, channel, heap or geometry in the FFI.
#[derive(Clone, Copy, Default)]
struct Pending {
    hook: usize,
    hwnd: usize,
    tid: u32,
    dirty: bool,
}

thread_local! {
    static PENDING: Cell<Pending> = const { Cell::new(Pending { hook: 0, hwnd: 0, tid: 0, dirty: false }) };
}

unsafe extern "system" fn moved(
    hook: HWINEVENTHOOK,
    event: u32,
    hwnd: HWND,
    object: i32,
    child: i32,
    thread: u32,
    _: u32,
) {
    if event != EVENT_OBJECT_LOCATIONCHANGE
        || object != OBJID_WINDOW.0
        || child != CHILDID_SELF as i32
    {
        return;
    }
    let _ = PENDING.try_with(|cell| {
        let p = cell.get();
        if p.hook != 0 && p.hook == hook.0 as usize && p.hwnd == hwnd.0 as usize && p.tid == thread
        {
            cell.set(Pending { dirty: true, ..p });
        }
    });
}

fn take_move() -> bool {
    PENDING.with(|cell| {
        let p = cell.get();
        cell.set(Pending { dirty: false, ..p });
        p.dirty
    })
}

struct Watch {
    target: Foreground,
    tid: u32,
    timer: HANDLE,
    hook: HWINEVENTHOOK,
    last_wake: Option<Instant>,
}

impl Drop for Watch {
    fn drop(&mut self) {
        PENDING.with(|cell| cell.set(Pending::default()));
        // Created, polled and removed on the same thread. Closing the last
        // handle also discards any unfinished, non-periodic timer.
        unsafe {
            if !self.hook.is_invalid() {
                let _ = UnhookWinEvent(self.hook);
            }
            let _ = CloseHandle(self.timer);
        }
    }
}

impl Watch {
    fn start(target: Foreground, tid: u32) -> Option<Self> {
        // Zero means system-wide: never pass wildcard selectors to user32.
        if target.pid == 0 || target.pid == std::process::id() || tid == 0 || target.window == 0 {
            return None;
        }
        let timer = unsafe {
            CreateWaitableTimerExW(
                None,
                None,
                CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
                (TIMER_MODIFY_STATE | SYNCHRONIZATION_SYNCHRONIZE).0,
            )
        }
        .ok()?;
        let hook = unsafe {
            SetWinEventHook(
                EVENT_OBJECT_LOCATIONCHANGE,
                EVENT_OBJECT_LOCATIONCHANGE,
                None,
                Some(moved),
                target.pid,
                tid,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            )
        };
        let watch = Self {
            target,
            tid,
            timer,
            hook,
            last_wake: None,
        };
        if hook.is_invalid() {
            return None;
        }
        PENDING.with(|cell| {
            cell.set(Pending {
                hook: hook.0 as usize,
                hwnd: target.window as usize,
                tid,
                dirty: false,
            })
        });
        Some(watch)
    }

    fn wait(&mut self, deadline: Instant) -> Option<()> {
        let left = deadline
            .checked_duration_since(Instant::now())
            .unwrap_or_default();
        if left.is_zero() {
            return Some(());
        }
        let due = -(left.as_nanos().div_ceil(100) as i64);
        unsafe { SetWaitableTimer(self.timer, &due, 0, None, None, false) }.ok()?;
        // The timer and absolute deadline survive unrelated notifications.
        // The upper bound also fails back under sustained queue pressure.
        for _ in 0..8 {
            if take_move() {
                // Coalesce storms, even from high-rate mice, to one reread
                // per millisecond. Never postpone the original deadline.
                if let Some(t) = self.last_wake {
                    let next = (t + Duration::from_millis(1)).min(deadline);
                    if let Some(left) = next.checked_duration_since(Instant::now()) {
                        std::thread::sleep(left);
                    }
                }
                self.last_wake = Some(Instant::now());
                return Some(());
            }
            let Some(left) = deadline.checked_duration_since(Instant::now()) else {
                return Some(());
            };
            let ms = left.as_nanos().div_ceil(1_000_000).clamp(1, 4) as u32;
            let result = unsafe {
                MsgWaitForMultipleObjectsEx(
                    Some(&[self.timer]),
                    ms,
                    QS_ALLINPUT,
                    MWMO_INPUTAVAILABLE,
                )
            };
            if result == WAIT_OBJECT_0 || result == WAIT_TIMEOUT {
                return Some(());
            }
            if result.0 != WAIT_OBJECT_0.0 + 1 {
                return None;
            }
            // Peek dispatches out-of-context WinEvents even when no MSG was
            // posted. Never remove, dispatch or steal an unrelated message.
            if unsafe { PeekMessageW(&mut MSG::default(), None, 0, 0, PM_NOREMOVE) }.as_bool() {
                return None;
            }
        }
        None
    }
}

#[derive(Default)]
pub(crate) struct DragWake {
    watch: Option<Watch>,
    unavailable: bool,
}

impl DragWake {
    // False always resumes the original high-resolution sleep with only
    // its unspent time. No polling method changes on unsupported systems.
    pub(crate) fn wait_until(&mut self, target: Option<Foreground>, deadline: Instant) -> bool {
        if self.unavailable {
            return false;
        }
        let Some((target, tid)) = target.and_then(|t| active_move_thread(t).map(|tid| (t, tid)))
        else {
            self.watch = None;
            return false;
        };
        if !self.watch.as_ref().is_some_and(|w| {
            w.target.window == target.window && w.target.pid == target.pid && w.tid == tid
        }) {
            self.watch = None;
            self.watch = Watch::start(target, tid);
        }
        if self.watch.as_mut().and_then(|w| w.wait(deadline)).is_some() {
            return true;
        }
        self.watch = None;
        self.unavailable = true;
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn location_events_match_only_the_verified_top_level_and_coalesce() {
        let hook = HWINEVENTHOOK(9usize as _);
        let hwnd = HWND(42usize as _);
        let change = EVENT_OBJECT_LOCATIONCHANGE;
        PENDING.with(|p| {
            p.set(Pending {
                hook: 9,
                hwnd: 42,
                tid: 7,
                dirty: false,
            })
        });
        unsafe {
            moved(HWINEVENTHOOK(8usize as _), change, hwnd, 0, 0, 7, 0);
            moved(hook, change, HWND(43usize as _), 0, 0, 7, 0);
            moved(hook, change, hwnd, 0, 0, 8, 0);
            moved(hook, change, hwnd, -4, 0, 7, 0);
            moved(hook, change, hwnd, 0, 1, 7, 0);
            moved(hook, change + 1, hwnd, 0, 0, 7, 0);
        }
        assert!(!take_move());
        for _ in 0..300 {
            unsafe {
                moved(hook, change, hwnd, 0, 0, 7, 0);
            }
        }
        assert!(take_move());
        assert!(!take_move());
        PENDING.with(|p| p.set(Pending::default()));
        unsafe {
            moved(hook, change, hwnd, 0, 0, 7, 0);
        }
        assert!(!take_move());
    }

    #[test]
    fn no_wildcards_or_self_hook_and_no_watch_while_idle() {
        for (pid, window, tid) in [
            (0, 42, 7),
            (11, 0, 7),
            (11, 42, 0),
            (std::process::id(), 42, 7),
        ] {
            assert!(Watch::start(Foreground { pid, window }, tid).is_none());
        }
        let mut wake = DragWake::default();
        assert!(!wake.wait_until(None, Instant::now() + Duration::from_millis(4)));
        assert!(wake.watch.is_none());
        assert!(!wake.unavailable);
    }
}
