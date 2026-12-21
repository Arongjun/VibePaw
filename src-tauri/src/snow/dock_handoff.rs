// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

use super::Foreground;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct NativeForeground {
    pub serial: u64,
    pub identity: Foreground,
}

impl NativeForeground {
    pub(crate) const INITIAL: Self = Self {
        serial: 0,
        identity: Foreground { pid: 0, window: 0 },
    };

    pub(crate) fn notice(&mut self, identity: Foreground) {
        if identity != self.identity {
            self.serial = self.serial.saturating_add(1);
            self.identity = identity;
        }
    }

    pub(crate) fn agrees(self, actual: Foreground) -> bool {
        self.serial > 0 && self.serial < u64::MAX
            && actual.pid != 0 && actual.window != 0 && actual == self.identity
    }
}

#[derive(Clone, Copy, Debug)]
pub(super) struct Handoff {
    before: NativeForeground,
    target: Foreground,
    scanned: bool,
}

impl Handoff {
    pub(super) fn new(before: NativeForeground, target: Foreground, scanned: Foreground) -> Self {
        Self { before, target, scanned: target == scanned }
    }

    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub(super) fn scanned(self) -> bool { self.scanned }

    // A full scan can arrive before the independent WinEvent notification.
    // Only the first matching scan can preserve the down edge; delivery
    // still needs the native transition and live focus proofs.
    pub(super) fn accept_scan(&mut self, observed: Foreground) -> bool {
        if self.scanned || self.target != observed { return false; }
        self.scanned = true;
        true
    }

    pub(super) fn verified(self, sampled: Foreground, live: Option<NativeForeground>) -> bool {
        let Some(live) = live else { return false; };
        let transitions = u64::from(self.before.identity != self.target);
        self.scanned
            && self.before.agrees(self.before.identity)
            && sampled == self.target
            && live.agrees(self.target)
            && self.before.serial.checked_add(transitions) == Some(live.serial)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fg(pid: u32, window: u64) -> Foreground { Foreground { pid, window } }

    #[test]
    fn one_exact_transition_survives_duplicate_same_root_notifications() {
        let app = fg(1, 11);
        let shell = fg(2, 22);
        let mut live = NativeForeground::INITIAL;
        live.notice(app);
        let mut handoff = Handoff::new(live, shell, app);
        assert!(!handoff.verified(app, Some(live)));
        assert!(handoff.accept_scan(shell));
        assert!(!handoff.verified(shell, Some(live)), "sampled focus is not notification proof");
        live.notice(shell);
        let anchored = live;
        live.notice(shell);
        assert_eq!(live, anchored);
        assert!(handoff.verified(shell, Some(live)));
        assert!(!handoff.accept_scan(shell), "not a second transition permit");
        assert!(!handoff.verified(shell, None), "missed/mismatched native state is closed");
    }

    #[test]
    fn cannot_reenter_through_an_unrelated_window_pid_or_desktop_switch() {
        let app = fg(1, 11);
        let shell = fg(2, 22);
        for foreign in [fg(3, 33), fg(3, 22), fg(2, 33), fg(0, 0)] {
            let mut live = NativeForeground::INITIAL;
            live.notice(app);
            let mut handoff = Handoff::new(live, shell, app);
            assert!(!handoff.accept_scan(foreign));
            assert!(handoff.accept_scan(shell));
            live.notice(foreign);
            live.notice(shell);
            assert!(!handoff.verified(shell, Some(live)));
        }
    }

    #[test]
    fn stale_sampling_does_not_mistake_an_already_focused_desktop_for_a_transition() {
        let other = fg(1, 55);
        let shell = fg(2, 44);
        let mut live = NativeForeground::INITIAL;
        live.notice(shell);
        let mut handoff = Handoff::new(live, shell, other);
        assert!(handoff.accept_scan(shell));
        assert!(handoff.verified(shell, Some(live)));
        live.notice(other);
        live.notice(shell);
        assert!(!handoff.verified(shell, Some(live)));
    }
}
