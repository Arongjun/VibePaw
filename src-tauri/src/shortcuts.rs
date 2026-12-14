// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Only advertise accelerators that the OS accepted. Both tray actions work without one.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Action {
    Quit,
    Peek,
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct Registered {
    pub quit: Option<&'static str>,
    pub peek: Option<&'static str>,
}

pub(crate) fn register(
    macos: bool,
    mut bind: impl FnMut(Action, &'static str) -> bool,
) -> Registered {
    // Shift-Command-Q belongs to macOS Log Out. Do not claim a substitute globally.
    let quit = (!macos).then_some("Ctrl+Shift+Q");
    let peek = if macos { "Cmd+Shift+H" } else { "Ctrl+Shift+H" };
    Registered {
        quit: quit.filter(|keys| bind(Action::Quit, keys)),
        peek: bind(Action::Peek, peek).then_some(peek),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macos_never_attempts_to_bind_quit() {
        for accepted in [false, true] {
            let mut attempted = Vec::new();
            let result = register(true, |action, keys| {
                attempted.push((action, keys));
                accepted
            });
            assert_eq!(attempted, [(Action::Peek, "Cmd+Shift+H")]);
            assert_eq!(result.quit, None);
            assert_eq!(result.peek, accepted.then_some("Cmd+Shift+H"));
        }
    }

    #[test]
    fn windows_shortcut_conflicts_are_independent() {
        for quit in [false, true] {
            for peek in [false, true] {
                let result = register(false, |action, _| match action {
                    Action::Quit => quit,
                    Action::Peek => peek,
                });
                assert_eq!(result.quit, quit.then_some("Ctrl+Shift+Q"));
                assert_eq!(result.peek, peek.then_some("Ctrl+Shift+H"));
            }
        }
    }
}
