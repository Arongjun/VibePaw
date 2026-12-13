// SPDX-License-Identifier: GPL-3.0-only

use super::{
    is_safe_size_token, valid_windows_pack_name, PersistedCursorState, CURSOR_SLOTS,
    CURSOR_THEME_IDS,
};
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::Path};

pub(super) const REG_SZ_KIND: u32 = 1;
pub(super) const REG_EXPAND_SZ_KIND: u32 = 2;
pub(super) const REG_DWORD_KIND: u32 = 4;
pub(super) const MAX_VALUE_BYTES: usize = 128 * 1024;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RawValue {
    pub present: bool,
    pub kind: u32,
    pub raw: Vec<u8>,
}

impl RawValue {
    pub fn wide(value: impl IntoIterator<Item = u16>) -> Self {
        Self {
            present: true,
            kind: REG_SZ_KIND,
            raw: value
                .into_iter()
                .chain([0])
                .flat_map(u16::to_le_bytes)
                .collect(),
        }
    }

    pub fn dword(value: u32) -> Self {
        Self {
            present: true,
            kind: REG_DWORD_KIND,
            raw: value.to_le_bytes().to_vec(),
        }
    }

    pub fn text(&self) -> Option<Vec<u16>> {
        (self.present
            && matches!(self.kind, REG_SZ_KIND | REG_EXPAND_SZ_KIND)
            && self.raw.len() % 2 == 0)
            .then(|| {
                self.raw
                    .chunks_exact(2)
                    .map(|chunk| u16::from_le_bytes([chunk[0], chunk[1]]))
                    .take_while(|unit| *unit != 0)
                    .collect()
            })
    }

    fn valid(&self) -> bool {
        if !self.present {
            return self.kind == 0 && self.raw.is_empty();
        }
        self.raw.len() <= MAX_VALUE_BYTES
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Snapshot {
    pub slots: [RawValue; CURSOR_SLOTS.len()],
    pub name: RawValue,
    pub source: RawValue,
    pub base_size: RawValue,
    pub accessibility_size: RawValue,
    pub schemes: [RawValue; CURSOR_THEME_IDS.len()],
}

impl Snapshot {
    fn valid(&self) -> bool {
        self.slots
            .iter()
            .chain(&self.schemes)
            .chain([
                &self.name,
                &self.source,
                &self.base_size,
                &self.accessibility_size,
            ])
            .all(RawValue::valid)
    }

    pub fn has_name(&self, name: &str) -> bool {
        self.name
            .text()
            .is_some_and(|text| text.into_iter().eq(name.encode_utf16()))
    }

    pub fn owns_scheme(&self, index: usize, name: &str, expected_scheme: &RawValue) -> bool {
        self.has_name(name)
            && self.source == RawValue::dword(1)
            && self.schemes[index] == *expected_scheme
    }

    pub fn with_original(
        &self,
        original: &Self,
        index: usize,
        name: &str,
        expected_scheme: &RawValue,
        owned_sizes: Option<(u32, u32)>,
    ) -> Self {
        let mut next = self.clone();
        if let Some((base_size, accessibility_size)) = owned_sizes {
            next.clone_from(original);
            // A subsequent Accessibility slider change belongs to the user, not our scheme.
            if self.base_size != RawValue::dword(base_size) {
                next.base_size.clone_from(&self.base_size);
            }
            if self.accessibility_size != RawValue::dword(accessibility_size) {
                next.accessibility_size.clone_from(&self.accessibility_size);
            }
        }
        next.schemes.clone_from(&self.schemes);
        if self.schemes[index] == *expected_scheme
            && (owned_sizes.is_some() || !self.has_name(name))
        {
            next.schemes[index].clone_from(&original.schemes[index]);
        }
        next
    }

    fn active_values(&self) -> impl Iterator<Item = &RawValue> {
        self.slots.iter().chain([
            &self.name,
            &self.source,
            &self.base_size,
            &self.accessibility_size,
        ])
    }

    pub fn rollback_target(&self, attempted: &Self, current: &Self) -> Option<Self> {
        // A partial app transaction only contains old/new values. A third value
        // indicates an external change, so leave the live selection and its files alone.
        if current
            .active_values()
            .zip(self.active_values().zip(attempted.active_values()))
            .any(|(now, (old, new))| now != old && now != new)
        {
            return None;
        }
        let mut restored = self.clone();
        for (i, value) in current.schemes.iter().enumerate() {
            if *value != attempted.schemes[i] {
                restored.schemes[i].clone_from(value);
            }
        }
        Some(restored)
    }
}

pub(super) fn path_units_ok(path: &[u16]) -> bool {
    !path.is_empty()
        && path.len() < 260
        && path
            .iter()
            .all(|&unit| !matches!(unit, 0..=31 | 37 | 44 | 34))
}

pub(super) fn generation_name(theme: &str, size: u32, dpr: u32, bitmap: u32, id: &str) -> String {
    format!("gen-{theme}-{size}px-{dpr}dpr-{bitmap}bmp-{id}")
}

pub(super) fn generation_theme(dir: &str) -> Option<&str> {
    let fields: Vec<_> = dir.split('-').collect();
    let ["gen", theme, size, dpr, bitmap, id] = fields.as_slice() else {
        return None;
    };
    let number = |s: &str, suffix| s.strip_suffix(suffix)?.parse::<u32>().ok();
    (CURSOR_THEME_IDS.contains(theme)
        && (32..=144).contains(&number(size, "px")?)
        && (1000..=2000).contains(&number(dpr, "dpr")?)
        && (32..=256).contains(&number(bitmap, "bmp")?)
        && id.len() == 32
        && id
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)))
    .then_some(*theme)
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Active {
    pub state: PersistedCursorState,
    pub original: Snapshot,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Pending {
    before: Snapshot,
    after: Snapshot,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Journal {
    pub active: Option<Active>,
    pub pending: Option<Pending>,
}

impl Journal {
    pub fn target(&self) -> Option<&Active> {
        // A pending snapshot is not proof that the theme is active.
        self.pending
            .is_none()
            .then_some(self.active.as_ref())
            .flatten()
    }

    pub fn read(path: &Path) -> Result<Self, String> {
        let bytes = match fs::read(path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(e) => return Err(format!("Could not read the Windows cursor backup: {e}")),
        };
        let damaged =
            || "Windows cursor backup is damaged; no registry values were changed.".to_string();
        let file: JournalFile = serde_json::from_slice(&bytes).map_err(|_| damaged())?;
        let encoded = serde_json::to_vec(&file.data).map_err(|_| damaged())?;
        if file.version != 1
            || file.checksum != crc32fast::hash(&encoded)
            || !file.data.pending.as_ref().map_or(true, |pending| {
                pending.before.valid() && pending.after.valid()
            })
            || !file.data.active.as_ref().map_or(true, |active| {
                active.state.active
                    && active
                        .state
                        .size_px
                        .is_some_and(|size| (32..=144).contains(&size))
                    && active
                        .state
                        .size_id
                        .as_deref()
                        .is_some_and(is_safe_size_token)
                    && active
                        .state
                        .pack_name
                        .as_deref()
                        .is_some_and(valid_windows_pack_name)
                    && active.state.applied_at.is_some()
                    && active
                        .state
                        .active_dir
                        .as_deref()
                        .and_then(generation_theme)
                        .is_some_and(|theme| active.state.pack_id.as_deref() == Some(theme))
                    && active.original.valid()
            })
        {
            return Err(damaged());
        }
        Ok(file.data)
    }

    fn save(&self, path: &Path) -> Result<(), String> {
        let encoded = serde_json::to_vec(self).map_err(|e| e.to_string())?;
        let file = JournalFile {
            version: 1,
            checksum: crc32fast::hash(&encoded),
            data: self.clone(),
        };
        let bytes = serde_json::to_vec(&file).map_err(|e| e.to_string())?;
        let write = || -> std::io::Result<()> {
            let mut temp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
            temp.write_all(&bytes)?;
            temp.as_file().sync_all()?;
            temp.persist(path)?;
            Ok(())
        };
        write().map_err(|e| format!("Could not commit the Windows cursor backup: {e}"))
    }

    pub fn recover(
        &mut self,
        path: &Path,
        mut install: impl FnMut(&Snapshot, &Snapshot, bool) -> Result<(), String>,
    ) -> Result<(), String> {
        if let Some(pending) = &self.pending {
            install(&pending.after, &pending.before, true)?;
            let settled = Self {
                active: self.active.clone(),
                pending: None,
            };
            settled.save(path)?;
            *self = settled;
        }
        Ok(())
    }

    pub fn commit(
        self,
        path: &Path,
        before: Snapshot,
        after: Snapshot,
        active: Option<Active>,
        mut install: impl FnMut(&Snapshot, &Snapshot, bool) -> Result<(), String>,
    ) -> Result<(), String> {
        let settled = Self {
            active,
            pending: None,
        };
        if before == after && self == settled {
            return Ok(());
        }
        let mut pending = Self {
            active: self.active,
            pending: Some(Pending { before, after }),
        };
        let write = pending
            .pending
            .as_ref()
            .expect("transaction has a pending snapshot");
        pending.save(path)?;
        match install(&write.before, &write.after, false).and_then(|()| settled.save(path)) {
            Ok(()) => Ok(()),
            Err(err) => match pending.recover(path, install) {
                Ok(()) => Err(err),
                Err(rollback) => Err(format!("{err}; cursor rollback is pending: {rollback}")),
            },
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct JournalFile {
    version: u32,
    checksum: u32,
    data: Journal,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn backup() -> Snapshot {
        let mut snap = Snapshot::default();
        snap.slots[0] = RawValue::wide("%SystemRoot%\\Cursors\\aero_arrow.cur".encode_utf16());
        snap.slots[0].kind = REG_EXPAND_SZ_KIND;
        snap.slots[1] = RawValue::wide([0xd801, 0x0061]);
        snap.slots[2] = RawValue {
            present: true,
            kind: 3,
            raw: vec![0, 1, 0xff, 0x81],
        };
        snap.name = RawValue::wide("Previous custom scheme".encode_utf16());
        snap.base_size = RawValue::dword(240);
        snap.accessibility_size = RawValue::dword(15);
        snap.schemes[0] = RawValue::wide("Existing named scheme".encode_utf16());
        snap
    }

    fn index(original: Snapshot) -> Active {
        Active {
            state: PersistedCursorState {
                active: true,
                pack_id: Some("naiwa".into()),
                pack_name: Some("Naiwa".into()),
                size_id: Some("md".into()),
                size_px: Some(64),
                active_dir: Some(generation_name(
                    "naiwa",
                    64,
                    1750,
                    112,
                    "aa".repeat(16).as_str(),
                )),
                applied_at: Some(1),
            },
            original,
        }
    }

    #[test]
    fn backup_preserves_all_slots_presence_type_raw_sizes_and_named_schemes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("journal");
        let original = backup();
        assert_eq!(original.slots[1].text(), Some(vec![0xd801, 0x0061]));
        let journal = Journal {
            active: Some(index(original.clone())),
            pending: Some(Pending {
                before: original,
                after: Snapshot::default(),
            }),
        };
        journal.save(&path).unwrap();
        let loaded = Journal::read(&path).unwrap();
        assert!(loaded.target().is_none());
        assert_eq!(loaded, journal);
        let before = loaded.pending.unwrap().before;
        assert!(
            before.slots[15..17].iter().all(|value| !value.present),
            "Pin and Person stay absent"
        );
        assert_eq!(before.slots[2].kind, 3);
        assert_eq!(before.slots[2].raw, [0, 1, 0xff, 0x81]);
    }

    #[test]
    fn corrupt_backup_cannot_reach_registry_and_missing_backup_writes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("journal");
        let mut missing = Journal::read(&path).unwrap();
        missing
            .recover(&path, |_, _, _| {
                panic!("missing backup wrote to the registry")
            })
            .unwrap();
        Journal {
            pending: Some(Pending {
                before: backup(),
                after: Snapshot::default(),
            }),
            active: None,
        }
        .save(&path)
        .unwrap();
        let raw = fs::read_to_string(&path)
            .unwrap()
            .replace("\"version\":1", "\"version\":2");
        fs::write(&path, raw).unwrap();
        assert!(Journal::read(&path)
            .and_then(|mut j| j.recover(&path, |_, _, _| panic!(
                "damaged backup wrote to the registry"
            )))
            .is_err());
    }

    #[test]
    fn pending_precedes_writes_and_mid_write_failure_rolls_everything_back() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("journal");
        let before = backup();
        let after = Snapshot::default();
        let mut registry = before.clone();
        let mut calls = 0;
        let result = Journal::default().commit(
            &path,
            before.clone(),
            after.clone(),
            Some(index(before.clone())),
            |_, target, rollback| {
                assert_eq!(
                    Journal::read(&path).unwrap().pending.unwrap().before,
                    before
                );
                calls += 1;
                if calls == 1 {
                    assert!(!rollback);
                    registry.slots[0].clone_from(&target.slots[0]);
                    return Err("Slot write failed".into());
                }
                assert!(rollback);
                registry.clone_from(target);
                Ok(())
            },
        );
        assert_eq!(result.unwrap_err(), "Slot write failed");
        assert_eq!(registry, before);
        assert_eq!(Journal::read(&path).unwrap(), Journal::default());
    }

    #[test]
    fn unfinished_transaction_recovers_and_second_restore_is_a_no_op() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("journal");
        let before = backup();
        let mut registry = Snapshot::default();
        Journal {
            active: None,
            pending: Some(Pending {
                before: before.clone(),
                after: registry.clone(),
            }),
        }
        .save(&path)
        .unwrap();
        let mut loaded = Journal::read(&path).unwrap();
        loaded
            .recover(&path, |expected, desired, rollback| {
                assert!(rollback);
                registry = desired.rollback_target(expected, &registry).unwrap();
                Ok(())
            })
            .unwrap();
        assert_eq!(registry, before);
        loaded
            .commit(&path, before.clone(), before, None, |_, _, _| {
                panic!("second restore wrote")
            })
            .unwrap();
    }

    #[test]
    fn aero_and_third_party_switches_detach_without_touching_slots_or_sizes() {
        let original = backup();
        let expected = RawValue::wide("generated scheme".encode_utf16());
        let mut installed = Snapshot::default();
        installed.schemes[0] = expected.clone();
        installed.name = RawValue::wide("VibePaw".encode_utf16());
        installed.source = RawValue::dword(1);
        assert!(installed.owns_scheme(0, "VibePaw", &expected));
        for name in ["", "Windows Aero", "Third Party"] {
            installed.name = RawValue::wide(name.encode_utf16());
            assert!(!installed.owns_scheme(0, "VibePaw", &expected));
            let mut expected_snapshot = installed.clone();
            expected_snapshot.schemes[0] = original.schemes[0].clone();
            assert_eq!(
                installed.with_original(&original, 0, "VibePaw", &expected, None),
                expected_snapshot
            );
        }
    }

    #[test]
    fn disk_failure_prevents_any_registry_write() {
        let dir = tempfile::tempdir().unwrap();
        let blocked = dir.path().join("not-a-directory");
        fs::write(&blocked, "inaccessible path").unwrap();
        let before = backup();
        assert!(Journal::default()
            .commit(
                &blocked.join("journal"),
                before.clone(),
                Snapshot::default(),
                Some(index(before)),
                |_, _, _| panic!("writes started without a durable journal"),
            )
            .is_err());
    }

    #[test]
    fn spi_failure_rolls_back_full_raw_snapshot() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("journal");
        let before = backup();
        let mut registry = before.clone();
        let after = Snapshot::default();
        let outcome = Journal::default().commit(
            &path,
            before.clone(),
            after,
            Some(index(before.clone())),
            |expected, desired, rollback| {
                assert_eq!(&registry, expected);
                registry.clone_from(desired);
                if rollback {
                    Ok(())
                } else {
                    Err("SPI_SETCURSORS failed".into())
                }
            },
        );
        assert_eq!(outcome.unwrap_err(), "SPI_SETCURSORS failed");
        assert_eq!(registry, before);
        assert_eq!(Journal::read(&path).unwrap(), Journal::default());
    }

    #[test]
    fn failing_to_publish_active_state_rolls_back_the_installed_values() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("journal");
        let pending = dir.path().join("saved-pending");
        let before = backup();
        let after = Snapshot::default();
        let mut registry = before.clone();
        let failure = Journal::default().commit(
            &path,
            before.clone(),
            after,
            Some(index(before.clone())),
            |expected, desired, rollback| {
                assert_eq!(&registry, expected);
                registry.clone_from(desired);
                if !rollback {
                    fs::rename(&path, &pending).unwrap();
                    fs::create_dir(&path).unwrap(); // Force durable publication to fail after the native writes.
                }
                Ok(())
            },
        );
        assert!(failure.unwrap_err().contains("rollback is pending"));
        assert_eq!(registry, before);
        assert!(Journal::read(&pending).unwrap().pending.is_some());
    }

    #[test]
    fn recovery_preserves_later_manual_selection_and_accessibility_size() {
        let before = backup();
        let mut after = Snapshot::default();
        after.schemes[0] = RawValue::wide("own generated scheme".encode_utf16());
        after.name = RawValue::wide("VibePaw".encode_utf16());
        after.source = RawValue::dword(1);
        after.base_size = RawValue::dword(64);
        after.accessibility_size = RawValue::dword(3);
        let mut current = after.clone();
        current.name = RawValue::wide("Third Party".encode_utf16());
        assert!(
            before.rollback_target(&after, &current).is_none(),
            "do not reclaim a user selection on startup"
        );
        current.name.clone_from(&after.name);
        current.base_size = RawValue::dword(160);
        current.accessibility_size = RawValue::dword(9);
        let restored =
            current.with_original(&before, 0, "VibePaw", &after.schemes[0], Some((64, 3)));
        assert_eq!(restored.name, before.name);
        assert_eq!(restored.slots, before.slots);
        assert_eq!(restored.schemes, before.schemes);
        assert_eq!(restored.base_size, current.base_size);
        assert_eq!(restored.accessibility_size, current.accessibility_size);
        assert_eq!(
            after.with_original(&before, 0, "VibePaw", &after.schemes[0], Some((64, 3))),
            before,
            "exactly restore the custom scheme, missing values and original 240px size",
        );
    }

    #[test]
    fn dpr_partitions_generations_even_if_resulting_bitmap_size_is_equal() {
        let id = "1".repeat(32);
        let smaller = generation_name("naiwa", 64, 1250, 80, &id);
        let larger = generation_name("naiwa", 64, 1251, 80, &id);
        assert_ne!(smaller, larger);
        assert_eq!(generation_theme(&larger), Some("naiwa"));
        assert_eq!(
            generation_theme("../gen-naiwa-64px-1250dpr-80bmp-xxx"),
            None
        );
    }

    #[test]
    fn native_cursor_paths_allow_wide_units_but_reject_csv_and_environment_expansion() {
        assert!(path_units_ok(&[b'C' as u16, b':' as u16, 0x5faa, 0xd801]));
        for path in [
            "",
            "C:\\a,b\\x.ani",
            "C:\\%USERPROFILE%\\x.ani",
            "C:\\ab\0c",
        ] {
            assert!(
                !path_units_ok(&path.encode_utf16().collect::<Vec<_>>()),
                "{path:?}"
            );
        }
        assert!(!path_units_ok(&vec![65; 260]));
    }
}
