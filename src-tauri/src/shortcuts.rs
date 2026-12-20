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

const WINDOWS_PEEK_KEYS: [&str; 3] = ["Ctrl+Shift+H", "Ctrl+Shift+Alt+X", "Ctrl+Alt+X"];
const MACOS_PEEK_KEYS: [&str; 3] = ["Cmd+Shift+H", "Cmd+Shift+Alt+X", "Cmd+Alt+X"];

fn first_available(
    action: Action,
    candidates: &[&'static str],
    bind: &mut impl FnMut(Action, &'static str) -> bool,
) -> Option<&'static str> {
    candidates.iter().copied().find(|keys| bind(action, keys))
}

pub(crate) fn register(
    macos: bool,
    mut bind: impl FnMut(Action, &'static str) -> bool,
) -> Registered {
    // Shift-Command-Q belongs to macOS Log Out. Do not claim a substitute globally.
    let quit = (!macos).then_some("Ctrl+Shift+Q");
    let peek_candidates = if macos {
        &MACOS_PEEK_KEYS[..]
    } else {
        &WINDOWS_PEEK_KEYS[..]
    };
    Registered {
        quit: quit.filter(|keys| bind(Action::Quit, keys)),
        peek: first_available(Action::Peek, peek_candidates, &mut bind),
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
            let expected = if accepted {
                vec![(Action::Peek, "Cmd+Shift+H")]
            } else {
                vec![
                    (Action::Peek, "Cmd+Shift+H"),
                    (Action::Peek, "Cmd+Shift+Alt+X"),
                    (Action::Peek, "Cmd+Alt+X"),
                ]
            };
            assert_eq!(attempted, expected);
            assert_eq!(result.quit, None);
            assert_eq!(result.peek, accepted.then_some("Cmd+Shift+H"));
        }
    }

    #[test]
    fn windows_shortcut_conflicts_are_independent() {
        for quit in [false, true] {
            for peek in [false, true] {
                let result = register(false, |action, keys| match action {
                    Action::Quit => quit,
                    Action::Peek => peek && keys == "Ctrl+Shift+H",
                });
                assert_eq!(result.quit, quit.then_some("Ctrl+Shift+Q"));
                assert_eq!(result.peek, peek.then_some("Ctrl+Shift+H"));
            }
        }
    }

    #[test]
    fn peek_uses_first_free_fallback() {
        let mut attempted = Vec::new();
        let result = register(false, |action, keys| {
            attempted.push((action, keys));
            action == Action::Peek && keys == "Ctrl+Alt+X"
        });
        assert_eq!(result.quit, None);
        assert_eq!(result.peek, Some("Ctrl+Alt+X"));
        assert_eq!(
            attempted,
            [
                (Action::Quit, "Ctrl+Shift+Q"),
                (Action::Peek, "Ctrl+Shift+H"),
                (Action::Peek, "Ctrl+Shift+Alt+X"),
                (Action::Peek, "Ctrl+Alt+X"),
            ]
        );
    }
}
