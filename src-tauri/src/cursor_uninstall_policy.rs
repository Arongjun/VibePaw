// SPDX-License-Identifier: GPL-3.0-only

pub(super) const PRESERVE_DATA: i32 = 2;
pub(super) const MEDIUM_INTEGRITY: u32 = 0x2000; // SECURITY_MANDATORY_MEDIUM_RID

#[derive(Clone)]
pub(super) struct TokenIdentity {
    pub sid: Vec<u8>,
    pub session: u32,
    pub integrity_rid: u32,
    pub elevated: bool,
    pub elevation_type: i32,
}

#[derive(Clone)]
pub(super) struct InteractiveIdentity {
    pub sid: Vec<u8>,
    pub session: u32,
    pub shell_process_session: u32,
    pub own_process_session: u32,
    pub shell: TokenIdentity,
    pub own: TokenIdentity,
}

impl InteractiveIdentity {
    fn verified(&self) -> bool {
        !self.sid.is_empty()
            && !matches!(self.session, 0 | u32::MAX)
            && self.session == self.shell_process_session
            && self.session == self.own_process_session
            && [&self.shell, &self.own].into_iter().all(|token| {
                token.sid == self.sid
                    && token.session == self.session
                    && token.integrity_rid == MEDIUM_INTEGRITY
                    && !token.elevated
                    // TokenElevationTypeDefault or TokenElevationTypeLimited, not Full/unknown.
                    && matches!(token.elevation_type, 1 | 3)
            })
    }
}

// The parent may only dispatch using its own verified, inheritable token.
pub(super) fn dispatch_verified_user(
    identity: Option<InteractiveIdentity>,
    dispatch: impl FnOnce() -> Result<i32, String>,
) -> Result<i32, String> {
    if !identity.is_some_and(|identity| identity.verified()) {
        return Ok(PRESERVE_DATA);
    }
    dispatch()
}

// The child (including direct launches) independently repeats the same check.
pub(super) fn restore_verified_user(
    identity: Option<InteractiveIdentity>,
    restore_cursors: impl FnOnce() -> Result<bool, String>,
    clear_autostart: impl FnOnce() -> Result<(), String>,
) -> Result<i32, String> {
    dispatch_verified_user(identity, || {
        let files_still_referenced = restore_cursors()?;
        clear_autostart()?;
        Ok(if files_still_referenced {
            PRESERVE_DATA
        } else {
            0
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn interactive() -> InteractiveIdentity {
        let token = TokenIdentity {
            sid: vec![1, 5, 21, 42],
            session: 3,
            integrity_rid: MEDIUM_INTEGRITY,
            elevated: false,
            elevation_type: 3,
        };
        InteractiveIdentity {
            sid: token.sid.clone(),
            session: token.session,
            shell_process_session: token.session,
            own_process_session: token.session,
            shell: token.clone(),
            own: token,
        }
    }

    fn assert_preserved(change: impl FnOnce(&mut InteractiveIdentity)) {
        let mut identity = interactive();
        change(&mut identity);
        assert_eq!(
            dispatch_verified_user(Some(identity.clone()), || panic!(
                "unverified parent dispatched a child"
            )),
            Ok(2),
        );
        assert_denied(Some(identity));
    }

    fn assert_denied(identity: Option<InteractiveIdentity>) {
        assert_eq!(
            restore_verified_user(
                identity,
                || panic!("profile/registry access"),
                || panic!("HKCU access")
            ),
            Ok(2),
        );
    }

    #[test]
    fn both_elevated_shell_elevated_and_direct_elevated_entry_preserve_data() {
        assert_preserved(|id| {
            id.own.elevated = true;
            id.shell.elevated = true;
        });
        assert_preserved(|id| id.shell.elevated = true);
        assert_preserved(|id| id.shell.elevation_type = 2);
        assert_preserved(|id| id.own.elevated = true); // independent direct/helper entry
        assert_preserved(|id| id.own.elevation_type = 2);
        assert_preserved(|id| id.shell.elevation_type = 0);
    }

    #[test]
    fn requires_exact_medium_on_both_tokens() {
        for rid in [0, 0x1000, 0x2100, 0x3000, 0x4000, 0x5000, u32::MAX] {
            assert_preserved(|id| id.own.integrity_rid = rid);
            assert_preserved(|id| id.shell.integrity_rid = rid);
        }
    }

    #[test]
    fn needs_nonzero_active_session_and_every_kernel_session_agrees() {
        for session in [0, 4, u32::MAX] {
            assert_preserved(|id| id.session = session);
            assert_preserved(|id| id.own_process_session = session);
            assert_preserved(|id| id.shell_process_session = session);
            assert_preserved(|id| id.own.session = session);
            assert_preserved(|id| id.shell.session = session);
        }
    }

    #[test]
    fn cross_account_uninstall_does_not_touch_either_users_data_or_hkcu() {
        assert_preserved(|id| id.own.sid = vec![1, 5, 21, 66]);
        assert_preserved(|id| id.shell.sid = vec![1, 5, 21, 66]);
        assert_preserved(|id| id.sid.clear());
        assert_denied(None); // any failed kernel/WTS query produces no identity at all
        assert_eq!(
            dispatch_verified_user(None, || panic!("missing kernel evidence")),
            Ok(2)
        );
    }

    #[test]
    fn verified_same_user_restores_cursors_before_clearing_own_run_value() {
        for elevation_type in [1, 3] {
            let mut identity = interactive();
            identity.own.elevation_type = elevation_type;
            let restored = Cell::new(false);
            let own_run_value = Cell::new(true);
            let other_users_run_value = Cell::new(true);
            let code = dispatch_verified_user(Some(interactive()), || {
                restore_verified_user(
                    Some(identity),
                    || {
                        restored.set(true);
                        Ok(false)
                    },
                    || {
                        assert!(restored.get());
                        own_run_value.set(false);
                        Ok(())
                    },
                )
            });
            assert_eq!(code, Ok(0));
            assert!(!own_run_value.get());
            assert!(other_users_run_value.get());
        }
    }
}
