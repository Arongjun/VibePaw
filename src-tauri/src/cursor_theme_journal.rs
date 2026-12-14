// SPDX-License-Identifier: GPL-3.0-only

use super::cache::{self, JournalFs, Pinned, Segment};
use super::{
    is_safe_size_token, valid_windows_pack_name, PersistedCursorState, CURSOR_SLOTS,
    CURSOR_THEME_IDS,
};
use serde::{Deserialize, Serialize};
use std::fmt;
#[cfg(test)]
use std::{fs, io::Write, path::Path};

pub(super) const REG_SZ_KIND: u32 = 1;
pub(super) const REG_EXPAND_SZ_KIND: u32 = 2;
pub(super) const REG_DWORD_KIND: u32 = 4;
pub(super) const MAX_VALUE_BYTES: usize = 128 * 1024;
const LEGACY_SCHEMES: usize = 5;
const JOURNAL_VERSION: u32 = 2;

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

    pub fn expanded(text: &str) -> Self {
        let mut value = Self::wide(text.encode_utf16());
        value.kind = REG_EXPAND_SZ_KIND;
        value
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

    pub fn evidence_text(&self) -> Option<String> {
        let text = self.text()?;
        if self.raw[text.len() * 2..].iter().any(|byte| *byte != 0) {
            return None;
        }
        String::from_utf16(&text).ok()
    }

    fn valid(&self) -> bool {
        if !self.present {
            return self.kind == 0 && self.raw.is_empty();
        }
        self.raw.len() <= MAX_VALUE_BYTES
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Snapshot {
    pub slots: [RawValue; CURSOR_SLOTS.len()],
    pub name: RawValue,
    pub source: RawValue,
    pub base_size: RawValue,
    pub accessibility_size: RawValue,
    // Keep the original wire length until the journal checksum has been verified.
    pub schemes: Vec<RawValue>,
}

impl Default for Snapshot {
    fn default() -> Self {
        Self {
            slots: Default::default(),
            name: RawValue::default(),
            source: RawValue::default(),
            base_size: RawValue::default(),
            accessibility_size: RawValue::default(),
            schemes: vec![RawValue::default(); CURSOR_THEME_IDS.len()],
        }
    }
}

impl Snapshot {
    fn valid(&self, scheme_count: usize) -> bool {
        if self.schemes.len() != scheme_count {
            return false;
        }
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
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum RegistryValue {
    Slot(usize),
    Scheme(usize),
    BaseSize,
    Source,
    Name,
    AccessibilitySize,
}

impl RegistryValue {
    fn ordered(target: &Snapshot) -> impl Iterator<Item = Self> + '_ {
        // Register new schemes before selecting them; remove old schemes last.
        let schemes = target.schemes.iter().enumerate();
        schemes
            .clone()
            .filter(|(_, v)| v.present)
            .map(|(i, _)| Self::Scheme(i))
            .chain((0..CURSOR_SLOTS.len()).map(Self::Slot))
            .chain([
                Self::BaseSize,
                Self::Source,
                Self::Name,
                Self::AccessibilitySize,
            ])
            .chain(
                schemes
                    .filter(|(_, v)| !v.present)
                    .map(|(i, _)| Self::Scheme(i)),
            )
    }

    fn in_snapshot(self, snapshot: &Snapshot) -> &RawValue {
        match self {
            Self::Slot(i) => &snapshot.slots[i],
            Self::Scheme(i) => &snapshot.schemes[i],
            Self::BaseSize => &snapshot.base_size,
            Self::Source => &snapshot.source,
            Self::Name => &snapshot.name,
            Self::AccessibilitySize => &snapshot.accessibility_size,
        }
    }
}

#[derive(Debug)]
pub(super) enum TransactionError {
    Rejected(String),
    Conflict(String),
    Failed(String),
}

impl fmt::Display for TransactionError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected(message) | Self::Conflict(message) | Self::Failed(message) => {
                f.write_str(message)
            }
        }
    }
}

impl From<String> for TransactionError {
    fn from(message: String) -> Self {
        Self::Failed(message)
    }
}

impl From<&str> for TransactionError {
    fn from(message: &str) -> Self {
        message.to_owned().into()
    }
}

pub(super) trait Registry {
    fn snapshot(&mut self) -> Result<Snapshot, String>;
    fn read(&mut self, value: RegistryValue) -> Result<RawValue, String>;
    fn write(&mut self, value: RegistryValue, raw: &RawValue) -> Result<(), String>;
    fn sync(&mut self, reload: bool, rollback: bool) -> Result<(), String>;
}

#[derive(Default)]
pub(super) struct RegistryInstall {
    // Startup recovery has no in-memory write set; a live rollback has one.
    written: Option<Vec<RegistryValue>>,
}

fn rollback_target(
    key: RegistryValue,
    attempted: &RawValue,
    original: &RawValue,
    current: &RawValue,
) -> Result<bool, TransactionError> {
    if current == original {
        Ok(false)
    } else if current == attempted {
        Ok(true)
    } else {
        Err(TransactionError::Conflict(format!(
            "Windows cursor rollback conflict at {key:?}: preserved the external value"
        )))
    }
}

impl RegistryInstall {
    pub fn run(
        &mut self,
        registry: &mut impl Registry,
        expected: &Snapshot,
        target: &Snapshot,
        rollback: bool,
        authorize_first_write: impl FnOnce() -> Result<(), TransactionError>,
    ) -> Result<(), TransactionError> {
        if !rollback {
            self.written = Some(Vec::new());
            if registry.snapshot()? != *expected {
                return Err(TransactionError::Conflict(
                    "Windows cursor snapshot changed before the first registry write".into(),
                ));
            }
        } else if self.written.as_ref().is_some_and(Vec::is_empty) {
            return Ok(());
        }

        let mut problem = None;
        let mut authorize = Some(authorize_first_write);
        let mut changed = false;
        let mut reload = rollback;
        for key in RegistryValue::ordered(target) {
            let from = key.in_snapshot(expected);
            let to = key.in_snapshot(target);
            let step = (|| {
                if from == to && (!rollback || matches!(key, RegistryValue::Scheme(_))) {
                    return Ok(false);
                }
                let current = registry.read(key).map_err(|error| {
                    TransactionError::Conflict(format!(
                        "Could not verify Windows cursor value {key:?}: {error}"
                    ))
                })?;
                if rollback {
                    if !rollback_target(key, from, to, &current)?
                        || self
                            .written
                            .as_ref()
                            .is_some_and(|written| !written.contains(&key))
                    {
                        return Ok(false);
                    }
                } else if current != *from {
                    return Err(TransactionError::Conflict(format!(
                        "Windows cursor value {key:?} changed during the transaction"
                    )));
                } else if !changed {
                    if registry.snapshot()? != *expected {
                        return Err(TransactionError::Conflict(
                            "Windows cursor snapshot changed before the first registry write"
                                .into(),
                        ));
                    }
                    authorize.take().unwrap()()?;
                }
                registry.write(key, to)?;
                Ok(true)
            })();
            match step {
                Ok(true) => {
                    changed = true;
                    reload |= !matches!(key, RegistryValue::Scheme(_));
                    if !rollback {
                        self.written.as_mut().unwrap().push(key);
                    }
                }
                Ok(false) => {}
                Err(error) if !rollback => return Err(error),
                Err(error) => {
                    if problem.is_none() || matches!(error, TransactionError::Conflict(_)) {
                        problem = Some(error);
                    }
                }
            }
        }
        if changed || rollback {
            // Refresh even after a partial rollback so restored slots take effect.
            if let Err(error) = registry.sync(reload, rollback) {
                problem.get_or_insert(error.into());
            }
        }
        let drift = match registry.snapshot() {
            Ok(now)
                if RegistryValue::ordered(target).any(|key| {
                    let desired = key.in_snapshot(target);
                    (desired != key.in_snapshot(expected)
                        || !rollback
                        || !matches!(key, RegistryValue::Scheme(_)))
                        && key.in_snapshot(&now) != desired
                }) =>
            {
                Some("Windows cursors differ from the transaction snapshot after the registry update".into())
            }
            Err(error) => Some(format!("Could not verify Windows cursors after the registry update: {error}")),
            _ => None,
        };
        if let Some(drift) = drift {
            if !matches!(problem, Some(TransactionError::Conflict(_))) {
                let message = match problem {
                    Some(error) => format!("{drift}; {error}"),
                    None => drift,
                };
                problem = Some(TransactionError::Conflict(message));
            }
        }
        problem.map_or(Ok(()), Err)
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

pub(super) struct ApplyChange {
    pub before: Snapshot,
    pub after: Snapshot,
    pub active: Option<Active>,
}

pub(super) trait Staging {
    fn stage(&mut self) -> Result<(), String>;
    fn discard(&mut self) -> Result<(), String>;
    fn save_journal(&self, journal: &Journal, published_on_disk: &mut bool) -> Result<(), String>;
}

pub(super) fn apply_staged<S: Staging>(
    preflight: impl FnOnce() -> Result<(S, Journal, ApplyChange), String>,
    install: impl FnMut(&Snapshot, &Snapshot, bool) -> Result<(), TransactionError>,
) -> Result<S, TransactionError> {
    let (mut staging, journal, change) = preflight()?;
    let mut published_on_disk = false;
    let result = staging
        .stage()
        .map_err(TransactionError::from)
        .and_then(|()| {
            journal.transact(
                change,
                install,
                |journal, published_on_disk| staging.save_journal(journal, published_on_disk),
                Some(&mut published_on_disk),
            )
        });
    if let Err(error) = result {
        if !published_on_disk {
            staging.discard().map_err(|cleanup| {
                format!("{error}; safe cursor staging cleanup stopped: {cleanup}")
            })?;
        }
        return Err(error);
    }
    Ok(staging)
}

impl Journal {
    pub fn known_version(bytes: &[u8]) -> bool {
        #[derive(Deserialize)]
        struct Header {
            version: u32,
        }
        bytes.iter().find(|byte| !byte.is_ascii_whitespace()) == Some(&b'{')
            && serde_json::from_slice::<Header>(bytes)
                .is_ok_and(|header| matches!(header.version, 1 | JOURNAL_VERSION))
    }

    pub fn target(&self) -> Option<&Active> {
        // A pending snapshot is not proof that the theme is active.
        self.pending
            .is_none()
            .then_some(self.active.as_ref())
            .flatten()
    }

    #[cfg(target_os = "windows")]
    pub fn is_confirmed_recovery(&self, before: &Snapshot, after: &Snapshot) -> bool {
        self.active.is_none()
            && self
                .pending
                .as_ref()
                .is_some_and(|pending| &pending.before == before && &pending.after == after)
    }

    #[cfg(test)]
    pub fn read(path: &Path) -> Result<Self, String> {
        let bytes = match fs::read(path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(e) => return Err(format!("Could not read the Windows cursor backup: {e}")),
        };
        Self::decode(&bytes)
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, String> {
        let damaged =
            || "Windows cursor backup is damaged; no registry values were changed.".to_string();
        let mut file: JournalFile = serde_json::from_slice(bytes).map_err(|_| damaged())?;
        let scheme_count = match file.version {
            1 => LEGACY_SCHEMES,
            JOURNAL_VERSION => CURSOR_THEME_IDS.len(),
            _ => return Err(damaged()),
        };
        let encoded = serde_json::to_vec(&file.data).map_err(|_| damaged())?;
        if file.checksum != crc32fast::hash(&encoded)
            || !file.data.pending.as_ref().map_or(true, |pending| {
                pending.before.valid(scheme_count) && pending.after.valid(scheme_count)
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
                        .is_some_and(|theme| {
                            CURSOR_THEME_IDS[..scheme_count].contains(&theme)
                                && active.state.pack_id.as_deref() == Some(theme)
                        })
                    && active.original.valid(scheme_count)
            })
        {
            return Err(damaged());
        }
        if file.version == 1 {
            // v1 could never own either appended scheme. Equal padding on both sides
            // of a pending change never authorizes a write to either new scheme, and
            // with_original restores only the single (validated v1) owned index.
            let expand = |snapshot: &mut Snapshot| {
                snapshot
                    .schemes
                    .resize_with(CURSOR_THEME_IDS.len(), RawValue::default);
            };
            if let Some(active) = &mut file.data.active {
                expand(&mut active.original);
            }
            if let Some(pending) = &mut file.data.pending {
                expand(&mut pending.before);
                expand(&mut pending.after);
            }
        }
        Ok(file.data)
    }

    fn encode(&self) -> Result<Vec<u8>, String> {
        let mut data = self.clone();
        // Older builds can still read a completed restore or a lossless old-theme
        // backup. Never omit user values or truncate an in-flight transaction.
        let mut version = JOURNAL_VERSION;
        if data.pending.is_none() {
            match &mut data.active {
                None => version = 1,
                Some(active)
                    if active
                        .state
                        .pack_id
                        .as_deref()
                        .is_some_and(|id| CURSOR_THEME_IDS[..LEGACY_SCHEMES].contains(&id))
                        && active.original.schemes[LEGACY_SCHEMES..]
                            .iter()
                            .all(|value| *value == RawValue::default()) =>
                {
                    active.original.schemes.truncate(LEGACY_SCHEMES);
                    version = 1;
                }
                _ => {}
            }
        }
        let encoded = serde_json::to_vec(&data).map_err(|e| e.to_string())?;
        let file = JournalFile {
            version,
            checksum: crc32fast::hash(&encoded),
            data,
        };
        serde_json::to_vec(&file).map_err(|e| e.to_string())
    }

    pub(super) fn publish<F: JournalFs>(
        &self,
        fs: &F,
        parent: &Pinned<F::Handle>,
        target: &Segment,
        previous: Option<&Pinned<F::Handle>>,
        published_on_disk: &mut bool,
    ) -> Result<Pinned<F::Handle>, String> {
        let bytes = self.encode()?;
        let name = cache::journal_temporary_name();
        cache::publish_journal(
            fs,
            parent,
            &name,
            target,
            &bytes,
            previous,
            published_on_disk,
        )
    }

    #[cfg(test)]
    pub(super) fn save(&self, path: &Path) -> Result<(), String> {
        self.save_tracked(path, &mut false)
    }

    #[cfg(test)]
    pub(super) fn save_tracked(
        &self,
        path: &Path,
        published_on_disk: &mut bool,
    ) -> Result<(), String> {
        let bytes = self.encode()?;
        let mut write = || -> std::io::Result<()> {
            let mut temp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
            temp.write_all(&bytes)?;
            temp.as_file().sync_all()?;
            temp.persist(path)?;
            *published_on_disk = true;
            Ok(())
        };
        write().map_err(|e| format!("Could not commit the Windows cursor backup: {e}"))
    }

    pub fn recover(
        &mut self,
        persist: impl FnOnce(&Self) -> Result<(), String>,
        mut install: impl FnMut(&Snapshot, &Snapshot, bool) -> Result<(), TransactionError>,
    ) -> Result<(), TransactionError> {
        if let Some(pending) = &self.pending {
            install(&pending.after, &pending.before, true)?;
            let settled = Self {
                active: self.active.clone(),
                pending: None,
            };
            persist(&settled)?;
            *self = settled;
        }
        Ok(())
    }

    pub fn commit(
        self,
        persist: impl Fn(&Self, &mut bool) -> Result<(), String>,
        before: Snapshot,
        after: Snapshot,
        active: Option<Active>,
        install: impl FnMut(&Snapshot, &Snapshot, bool) -> Result<(), TransactionError>,
    ) -> Result<(), TransactionError> {
        self.transact(
            ApplyChange {
                before,
                after,
                active,
            },
            install,
            persist,
            None,
        )
    }

    fn transact(
        self,
        ApplyChange {
            before,
            after,
            active,
        }: ApplyChange,
        mut install: impl FnMut(&Snapshot, &Snapshot, bool) -> Result<(), TransactionError>,
        persist: impl Fn(&Self, &mut bool) -> Result<(), String>,
        published_on_disk: Option<&mut bool>,
    ) -> Result<(), TransactionError> {
        let settled = Self {
            active,
            pending: None,
        };
        if before == after && self == settled {
            return Ok(());
        }
        let pending = Self {
            active: self.active,
            pending: Some(Pending { before, after }),
        };
        let write = pending
            .pending
            .as_ref()
            .expect("transaction has a pending snapshot");
        let keep_pending_on_rollback = published_on_disk.is_some();
        // The publisher records the rename even if the subsequent flush fails.
        // Do not enter the HKCU installer unless both steps succeeded.
        persist(&pending, published_on_disk.unwrap_or(&mut false))?;
        let mut settled_on_disk = false;
        match install(&write.before, &write.after, false)
            .and_then(|()| persist(&settled, &mut settled_on_disk).map_err(TransactionError::from))
        {
            Ok(()) => Ok(()),
            // HKCU is already installed. If the settled name is live, a
            // rollback could leave it pointing at the wrong registry state.
            Err(err) if settled_on_disk => Err(err),
            // Stale evidence cannot authorize an install or a rollback.
            Err(err @ TransactionError::Rejected(_)) => Err(err),
            Err(err) => {
                let conflict = matches!(err, TransactionError::Conflict(_));
                let rollback = install(&write.after, &write.before, true).and_then(|()| {
                    if conflict || keep_pending_on_rollback {
                        Ok(())
                    } else {
                        persist(
                            &Self {
                                active: pending.active,
                                pending: None,
                            },
                            &mut false,
                        )
                        .map_err(TransactionError::from)
                    }
                });
                match rollback {
                    Ok(()) => Err(err),
                    Err(rollback) => {
                        let message = format!("{err}; cursor rollback is pending: {rollback}");
                        if conflict || matches!(rollback, TransactionError::Conflict(_)) {
                            Err(TransactionError::Conflict(message))
                        } else {
                            Err(TransactionError::Failed(message))
                        }
                    }
                }
            }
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
    use super::super::cache::{Access, Entry, Identity, Info, RelativeFs};
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::panic::{catch_unwind, panic_any, AssertUnwindSafe};

    const JOURNAL_NAME: &str = "windows-cursor-journal.json";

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

    struct ModelRegistry<'a> {
        live: &'a mut Snapshot,
        writes: Vec<RegistryValue>,
        reloads: Vec<bool>,
        drift: Option<(usize, usize, RawValue)>,
        drift_on_read: Option<(usize, RawValue)>,
    }

    impl<'a> ModelRegistry<'a> {
        fn new(live: &'a mut Snapshot) -> Self {
            Self {
                live,
                writes: Vec::new(),
                reloads: Vec::new(),
                drift: None,
                drift_on_read: None,
            }
        }

        fn race(&mut self) {
            if self
                .drift
                .as_ref()
                .is_some_and(|(after, _, _)| *after == self.writes.len())
            {
                let (_, slot, value) = self.drift.take().unwrap();
                self.live.slots[slot] = value;
            }
        }
    }

    impl Registry for ModelRegistry<'_> {
        fn snapshot(&mut self) -> Result<Snapshot, String> {
            self.race();
            Ok(self.live.clone())
        }

        fn read(&mut self, value: RegistryValue) -> Result<RawValue, String> {
            let observed = value.in_snapshot(self.live).clone();
            if let Some((slot, external)) = self.drift_on_read.take() {
                self.live.slots[slot] = external;
            }
            Ok(observed)
        }

        fn write(&mut self, value: RegistryValue, raw: &RawValue) -> Result<(), String> {
            let field = match value {
                RegistryValue::Slot(i) => &mut self.live.slots[i],
                RegistryValue::Scheme(i) => &mut self.live.schemes[i],
                RegistryValue::BaseSize => &mut self.live.base_size,
                RegistryValue::Source => &mut self.live.source,
                RegistryValue::Name => &mut self.live.name,
                RegistryValue::AccessibilitySize => &mut self.live.accessibility_size,
            };
            field.clone_from(raw);
            self.writes.push(value);
            self.race();
            Ok(())
        }

        fn sync(&mut self, reload: bool, rollback: bool) -> Result<(), String> {
            if reload {
                self.reloads.push(rollback);
            }
            Ok(())
        }
    }

    fn rollback_model(
        attempted: &Snapshot,
        original: &Snapshot,
        live: &mut Snapshot,
    ) -> Result<(), TransactionError> {
        RegistryInstall::default().run(
            &mut ModelRegistry::new(live),
            attempted,
            original,
            true,
            || Ok(()),
        )
    }

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum PublishFault {
        None,
        Write,
        Flush,
        Volume,
        FileId,
        Reparse,
        Rename,
        CrashBeforeRename,
        CrashAfterRename,
        Barrier,
        PublishedFileId,
    }

    struct HandlePublisher {
        fault: Cell<PublishFault>,
        calls: RefCell<Vec<&'static str>>,
        parent: Cell<Info>,
        staged: RefCell<Option<(Segment, Vec<u8>)>>,
        temporary: Cell<u8>,
        published: RefCell<Option<Journal>>,
        published_id: Cell<u8>,
        pinned: RefCell<Option<Pinned<u8>>>,
        rotated: RefCell<Option<(Segment, u8, Journal)>>,
        durable: RefCell<Option<Journal>>,
        flushed_data: Cell<bool>,
        flushed_publish_barrier: Cell<bool>,
        generation_files: RefCell<Vec<Vec<u8>>>,
    }

    impl HandlePublisher {
        const PARENT: u8 = 1;
        const TEMPORARY: u8 = 2;

        fn new(fault: PublishFault) -> Self {
            Self {
                fault: Cell::new(fault),
                calls: RefCell::default(),
                parent: Cell::new(Info {
                    identity: Identity {
                        volume: 1,
                        file_id: [1; 16],
                    },
                    directory: true,
                    reparse: false,
                    single_link: false,
                }),
                staged: RefCell::default(),
                temporary: Cell::new(Self::TEMPORARY - 1),
                published: RefCell::default(),
                published_id: Cell::new(0),
                pinned: RefCell::default(),
                rotated: RefCell::default(),
                durable: RefCell::default(),
                flushed_data: Cell::new(false),
                flushed_publish_barrier: Cell::new(false),
                generation_files: RefCell::default(),
            }
        }

        fn note(&self, call: &'static str) {
            self.calls.borrow_mut().push(call);
        }

        fn seed(&self, journal: &Journal) {
            self.published.replace(Some(journal.clone()));
            self.published_id.set(200);
            self.durable.replace(Some(journal.clone()));
        }

        fn restart_after_power_loss(&self) -> Journal {
            let durable = self.durable.borrow().clone();
            self.published.replace(durable.clone());
            self.published_id
                .set(if durable.is_some() { 200 } else { 0 });
            self.pinned.take();
            self.rotated.take();
            self.staged.take();
            durable.unwrap_or_default()
        }

        fn save(
            &self,
            parent: &Pinned<u8>,
            journal: &Journal,
            published_on_disk: &mut bool,
        ) -> Result<(), String> {
            let target = Segment::literal(JOURNAL_NAME);
            let mut pinned = self.pinned.borrow_mut();
            if pinned.is_none() && self.published.borrow().is_some() {
                *pinned = cache::open_child(self, parent, &target, false, Access::Inspect, None)?;
            }
            *pinned =
                Some(journal.publish(self, parent, &target, pinned.as_ref(), published_on_disk)?);
            Ok(())
        }
    }

    impl RelativeFs for HandlePublisher {
        type Handle = u8;

        fn info(&self, handle: &u8) -> Result<Info, String> {
            if *handle == Self::PARENT {
                self.note("verify_parent_identity");
                Ok(self.parent.get())
            } else {
                self.note("verify_file_identity");
                let file_id = if self.flushed_publish_barrier.get()
                    && self.fault.get() == PublishFault::PublishedFileId
                    && *handle == self.temporary.get()
                {
                    [255; 16]
                } else {
                    [*handle; 16]
                };
                Ok(Info {
                    identity: Identity { volume: 1, file_id },
                    directory: false,
                    reparse: false,
                    single_link: true,
                })
            }
        }

        fn open(
            &self,
            parent: &u8,
            name: &Segment,
            directory: bool,
            access: Access,
        ) -> Result<Option<u8>, String> {
            assert_eq!(*parent, Self::PARENT);
            assert!(!directory);
            match access {
                Access::Inspect => {
                    assert_eq!(*name, Segment::literal(JOURNAL_NAME));
                    return Ok(self
                        .published
                        .borrow()
                        .as_ref()
                        .map(|_| self.published_id.get()));
                }
                Access::JournalTemp => {
                    assert!(self
                        .staged
                        .replace(Some((name.clone(), Vec::new())))
                        .is_none());
                    self.temporary.set(self.temporary.get() + 1);
                    self.flushed_data.set(false);
                    self.flushed_publish_barrier.set(false);
                    self.note("exclusive_create_under_parent_handle");
                }
                Access::Delete => {
                    assert_eq!(&self.staged.borrow().as_ref().unwrap().0, name);
                    self.note("open_unpublished_by_handle");
                }
                _ => unreachable!("unexpected journal access"),
            }
            Ok(Some(self.temporary.get()))
        }

        fn entries(&self, parent: &u8) -> Result<Vec<Entry>, String> {
            assert_eq!(*parent, Self::PARENT);
            let mut entries = Vec::new();
            if self.published.borrow().is_some() {
                entries.push(Entry {
                    name: JOURNAL_NAME.encode_utf16().collect(),
                    file_id: [self.published_id.get(); 16],
                });
            }
            if let Some((name, _)) = self.staged.borrow().as_ref() {
                entries.push(Entry {
                    name: name.units().to_vec(),
                    file_id: [self.temporary.get(); 16],
                });
            }
            if let Some((name, id, _)) = self.rotated.borrow().as_ref() {
                entries.push(Entry {
                    name: name.units().to_vec(),
                    file_id: [*id; 16],
                });
            }
            Ok(entries)
        }

        fn write(&self, _: &mut u8, _: &[u8]) -> Result<(), String> {
            unreachable!("journal writes and flushes are separate")
        }

        fn delete(&self, handle: &u8) -> Result<(), String> {
            if *handle == self.temporary.get() {
                assert!(self.staged.take().is_some());
                self.note("delete_by_handle");
            } else {
                assert_eq!(self.rotated.take().unwrap().1, *handle);
                self.note("retire_checkpoint");
            }
            Ok(())
        }
    }

    impl JournalFs for HandlePublisher {
        fn write_journal(&self, handle: &mut u8, bytes: &[u8]) -> Result<(), String> {
            assert_eq!(*handle, self.temporary.get());
            self.note("write");
            self.staged
                .borrow_mut()
                .as_mut()
                .unwrap()
                .1
                .extend_from_slice(bytes);
            if self.fault.get() == PublishFault::Write {
                return Err("write failed".into());
            }
            Ok(())
        }

        fn flush_journal_data(&self, handle: &u8) -> Result<(), String> {
            assert_eq!(*handle, self.temporary.get());
            self.note("flush_data");
            let mut info = self.parent.get();
            match self.fault.get() {
                PublishFault::Flush => return Err("flush failed".into()),
                PublishFault::Volume => info.identity.volume += 1,
                PublishFault::FileId => info.identity.file_id[0] ^= 1,
                PublishFault::Reparse => info.reparse = true,
                _ => {}
            }
            self.parent.set(info);
            self.flushed_data.set(true);
            Ok(())
        }

        fn rename_no_replace(&self, file: &u8, root: &u8, target: &Segment) -> std::io::Result<()> {
            assert_eq!(*root, Self::PARENT);
            if *target != Segment::literal(JOURNAL_NAME) {
                if self.rotated.borrow().is_some() {
                    return Err(std::io::ErrorKind::AlreadyExists.into());
                }
                assert_eq!(*file, self.published_id.get());
                self.note("archive_by_handle");
                let old = self.published.take().unwrap();
                self.rotated.replace(Some((target.clone(), *file, old)));
                return Ok(());
            }
            if self.published.borrow().is_some() {
                return Err(std::io::ErrorKind::AlreadyExists.into());
            }
            if self
                .rotated
                .borrow()
                .as_ref()
                .is_some_and(|(_, id, _)| id == file)
            {
                self.published.replace(Some(self.rotated.take().unwrap().2));
                self.published_id.set(*file);
                return Ok(());
            }
            assert_eq!(*file, self.temporary.get());
            assert!(self.flushed_data.get());
            self.note("rename_by_handle(root=parent_handle)");
            let fault = self.fault.get();
            if fault == PublishFault::CrashBeforeRename {
                panic_any(fault);
            }
            if fault == PublishFault::Rename {
                return Err(std::io::Error::other("rename failed"));
            }
            let (_, bytes) = self.staged.take().unwrap();
            self.published.replace(Some(
                Journal::decode(&bytes).map_err(std::io::Error::other)?,
            ));
            self.published_id.set(*file);
            if fault == PublishFault::CrashAfterRename {
                panic_any(fault);
            }
            Ok(())
        }

        fn flush_published_journal(&self, file: &u8) -> Result<(), String> {
            if self
                .rotated
                .borrow()
                .as_ref()
                .is_some_and(|(_, id, _)| id == file)
            {
                self.note("flush_archive_barrier");
                return Ok(());
            }
            assert_eq!(*file, self.published_id.get());
            assert!(self.flushed_data.get());
            assert!(self.staged.borrow().is_none());
            self.note("flush_publish_barrier");
            if self.fault.get() == PublishFault::Barrier {
                return Err("publish barrier failed".into());
            }
            self.durable.replace(self.published.borrow().clone());
            self.flushed_publish_barrier.set(true);
            Ok(())
        }
    }

    const HANDLE_PUBLISH: [&str; 10] = [
        "verify_parent_identity",
        "exclusive_create_under_parent_handle",
        "write",
        "flush_data",
        "verify_file_identity",
        "verify_parent_identity",
        "rename_by_handle(root=parent_handle)",
        "flush_publish_barrier",
        "verify_file_identity",
        "verify_parent_identity",
    ];

    fn transact_by_handle(
        fs: &HandlePublisher,
        mut install: impl FnMut() -> Result<(), String>,
    ) -> Result<(), TransactionError> {
        let parent = cache::walk(fs, HandlePublisher::PARENT, &[])?;
        fs.calls.borrow_mut().clear();
        Journal::default().commit(
            |journal, published_on_disk| fs.save(&parent[0], journal, published_on_disk),
            Snapshot::default(),
            backup(),
            None,
            |_, _, _| {
                fs.note("write_hkcu");
                install().map_err(TransactionError::from)
            },
        )
    }

    #[test]
    fn handle_journal_flushes_and_publishes_pending_before_registry_install() {
        let fs = HandlePublisher::new(PublishFault::None);
        transact_by_handle(&fs, || {
            assert!(fs.flushed_data.get() && fs.flushed_publish_barrier.get());
            let published = fs.published.borrow();
            let pending = published.as_ref().unwrap().pending.as_ref().unwrap();
            assert_eq!(pending.before, Snapshot::default());
            assert_eq!(pending.after, backup());
            Ok(())
        })
        .unwrap();
        let calls = fs.calls.borrow();
        let mut in_order = calls.iter();
        for step in HANDLE_PUBLISH.iter().copied().chain([
            "write_hkcu",
            "flush_data",
            "archive_by_handle",
            "flush_archive_barrier",
            "rename_by_handle(root=parent_handle)",
            "flush_publish_barrier",
            "retire_checkpoint",
        ]) {
            assert!(
                in_order.any(|call| *call == step),
                "missing or out of order: {step}"
            );
        }
        assert!(fs.staged.borrow().is_none());
        assert_eq!(*fs.published.borrow(), Some(Journal::default()));
        assert_eq!(*fs.durable.borrow(), *fs.published.borrow());
    }

    #[test]
    fn built_in_reset_respects_publish_barrier_and_rolls_back_a_partial_install() {
        use super::super::recovery::built_in;
        for fault in [PublishFault::Barrier, PublishFault::None] {
            let fs = HandlePublisher::new(fault);
            let root = cache::walk(&fs, HandlePublisher::PARENT, &[]).unwrap();
            let mut before = backup();
            before.slots[15] = RawValue::expanded(r"C:\Profile\cursors\capybara_48px\pin.ani");
            let mut registry = before.clone();
            let next = built_in(&before);
            let writes = Cell::new(0);
            let result = Journal::default().commit(
                |j, published| fs.save(&root[0], j, published),
                before.clone(),
                next,
                None,
                |expected, target, rollback| {
                    assert!(fs.durable.borrow().as_ref().unwrap().pending.is_some());
                    writes.set(writes.get() + 1);
                    if rollback {
                        rollback_model(expected, target, &mut registry)
                    } else {
                        assert_eq!(registry, *expected);
                        assert_eq!(registry.base_size, target.base_size);
                        assert_eq!(registry.schemes, target.schemes);
                        registry.slots[15].clone_from(&target.slots[15]);
                        Err("reload failed".into())
                    }
                },
            );
            assert!(result.is_err());
            assert_eq!(registry, before);
            if fault == PublishFault::Barrier {
                assert_eq!(writes.get(), 0);
                assert_eq!(fs.restart_after_power_loss(), Journal::default());
            } else {
                assert_eq!(writes.get(), 2);
                assert_eq!(*fs.durable.borrow(), Some(Journal::default()));
            }
        }
    }

    #[test]
    fn registry_or_confirmation_drift_before_first_write_does_not_install_or_rollback() {
        for (reject_confirmation, during_first_read) in
            [(true, false), (false, false), (false, true)]
        {
            let fs = HandlePublisher::new(PublishFault::None);
            let parent = cache::walk(&fs, HandlePublisher::PARENT, &[]).unwrap();
            let before = backup();
            let after = Snapshot::default();
            let mut live = before.clone();
            let mut registry = ModelRegistry::new(&mut live);
            let mut installer = RegistryInstall::default();
            let external = RawValue::expanded(r"C:\User\new.cur");
            let slot = if during_first_read {
                registry.drift_on_read = Some((1, external.clone()));
                1
            } else {
                if !reject_confirmation {
                    registry.drift = Some((0, 0, external.clone()));
                }
                0
            };
            let outcome = Journal::default().commit(
                |j, published| fs.save(&parent[0], j, published),
                before.clone(),
                after.clone(),
                None,
                |expected, target, rollback| {
                    assert!(fs.durable.borrow().as_ref().unwrap().pending.is_some());
                    if reject_confirmation {
                        assert!(
                            !rollback,
                            "rejected evidence cannot authorize registry rollback"
                        );
                    }
                    installer.run(&mut registry, expected, target, rollback, || {
                        if reject_confirmation {
                            Err(TransactionError::Rejected(
                                "confirmation evidence changed".into(),
                            ))
                        } else {
                            Ok(())
                        }
                    })
                },
            );
            assert!(matches!(
                outcome,
                Err(TransactionError::Conflict(_) | TransactionError::Rejected(_))
            ));
            assert!(registry.writes.is_empty());
            assert!(registry.reloads.is_empty());
            if reject_confirmation {
                assert_eq!(live, before);
            } else {
                assert_eq!(live.slots[slot], external);
            }
            assert_eq!(
                fs.durable.borrow().as_ref().unwrap().pending,
                Some(Pending { before, after }),
            );
        }
    }

    #[test]
    fn third_value_mid_install_preserves_it_and_rolls_back_other_slots_without_settling() {
        // A third value can be seen at the next slot or overwrite one we already wrote.
        for (conflict_slot, resolves_before_rollback) in [(3, false), (1, false), (3, true)] {
            let fs = HandlePublisher::new(PublishFault::None);
            let parent = cache::walk(&fs, HandlePublisher::PARENT, &[]).unwrap();
            let before = backup();
            let mut after = before.clone();
            for (i, value) in after.slots.iter_mut().enumerate() {
                *value = RawValue::expanded(&format!(r"C:\Profile\theme\slot{i}.ani"));
            }
            let external = RawValue::expanded(r"C:\User\new.cur");
            let mut live = before.clone();
            let mut installer = RegistryInstall::default();
            let mut registry = ModelRegistry::new(&mut live);
            registry.drift = Some((3, conflict_slot, external.clone()));
            let error = Journal::default()
                .commit(
                    |j, published| fs.save(&parent[0], j, published),
                    before.clone(),
                    after.clone(),
                    None,
                    |expected, target, rollback| {
                        assert!(fs.durable.borrow().as_ref().unwrap().pending.is_some());
                        if rollback && resolves_before_rollback {
                            registry.live.slots[conflict_slot]
                                .clone_from(&before.slots[conflict_slot]);
                        }
                        installer.run(&mut registry, expected, target, rollback, || Ok(()))
                    },
                )
                .unwrap_err();
            assert!(matches!(error, TransactionError::Conflict(_)));
            if !resolves_before_rollback {
                assert!(error.to_string().contains("cursor rollback is pending"));
            }
            assert_eq!(
                registry
                    .writes
                    .iter()
                    .filter(|&&id| id == RegistryValue::Slot(conflict_slot))
                    .count(),
                usize::from(conflict_slot < 3), // Never write back over the external value.
            );
            assert_eq!(registry.reloads.last(), Some(&true));
            let mut expected_live = before.clone();
            if !resolves_before_rollback {
                expected_live.slots[conflict_slot] = external;
            }
            assert_eq!(live, expected_live);
            let pending = Some(Pending { before, after });
            assert_eq!(fs.durable.borrow().as_ref().unwrap().pending, pending);
            assert_eq!(fs.published.borrow().as_ref().unwrap().pending, pending);
            assert!(!fs.calls.borrow().contains(&"archive_by_handle"));
            if resolves_before_rollback {
                continue;
            }

            // A later startup also must not declare success while the conflict persists.
            let mut loaded = fs.published.borrow().clone().unwrap();
            let outcome = loaded.recover(
                |_| panic!("unresolved conflict tried to settle on startup"),
                |attempted, original, rollback| {
                    assert!(rollback);
                    rollback_model(attempted, original, &mut live)
                },
            );
            assert!(matches!(outcome, Err(TransactionError::Conflict(_))));
            assert_eq!(loaded.pending, pending);
            assert_eq!(live, expected_live);
        }
    }

    #[test]
    fn handle_journal_parent_drift_reparse_or_publish_failure_cleans_up_without_hkcu() {
        for (fault, attempted_steps, expected_error) in [
            (PublishFault::Write, 3, "write failed"),
            (PublishFault::Flush, 4, "flush failed"),
            (PublishFault::Volume, 6, "identity or attributes changed"),
            (PublishFault::FileId, 6, "identity or attributes changed"),
            (PublishFault::Reparse, 6, "identity or attributes changed"),
            (PublishFault::Rename, 7, "rename failed"),
        ] {
            let fs = HandlePublisher::new(fault);
            let writes = Cell::new(0);
            let error = transact_by_handle(&fs, || {
                writes.set(writes.get() + 1);
                Ok(())
            })
            .unwrap_err();
            assert!(
                error.to_string().contains(expected_error),
                "{fault:?}: {error}"
            );
            let expected = [&HANDLE_PUBLISH[..attempted_steps], &["delete_by_handle"]].concat();
            assert_eq!(*fs.calls.borrow(), expected, "{fault:?}");
            assert!(fs.staged.borrow().is_none());
            assert!(fs.published.borrow().is_none());
            assert_eq!(writes.get(), 0);
        }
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

    fn generation_change() -> ApplyChange {
        let before = backup();
        let active = index(before.clone());
        let generation = active.state.active_dir.as_ref().unwrap();
        let mut after = before.clone();
        let path = format!(r"C:\profile\cursors\{generation}\arrow.ani");
        after.slots[0] = RawValue::wide(path.encode_utf16());
        after.name = RawValue::wide("Naiwa".encode_utf16());
        after.base_size = RawValue::dword(64);
        after.schemes[0] = RawValue::wide(path.encode_utf16());
        ApplyChange {
            before,
            after,
            active: Some(active),
        }
    }

    fn generation_bytes() -> Vec<Vec<u8>> {
        (0..CURSOR_SLOTS.len())
            .map(|i| vec![i as u8; i + 1])
            .collect()
    }

    struct ModelStage<'a> {
        fs: &'a HandlePublisher,
        parent: &'a Pinned<u8>,
    }

    impl Staging for ModelStage<'_> {
        fn stage(&mut self) -> Result<(), String> {
            self.fs.generation_files.replace(generation_bytes());
            Ok(())
        }

        fn discard(&mut self) -> Result<(), String> {
            self.fs.note("discard_generation");
            self.fs.generation_files.take();
            Ok(())
        }

        fn save_journal(
            &self,
            journal: &Journal,
            published_on_disk: &mut bool,
        ) -> Result<(), String> {
            self.fs.save(self.parent, journal, published_on_disk)
        }
    }

    fn apply_by_handle(
        fs: &HandlePublisher,
        mut install: impl FnMut(&Snapshot, &Snapshot, bool) -> Result<(), String>,
    ) -> Result<(), TransactionError> {
        let parent = cache::walk(fs, HandlePublisher::PARENT, &[])?;
        let old = fs.published.borrow().clone().unwrap_or_default();
        apply_staged(
            || {
                Ok((
                    ModelStage {
                        fs,
                        parent: &parent[0],
                    },
                    old,
                    generation_change(),
                ))
            },
            |before, after, rollback| {
                fs.note("write_hkcu");
                install(before, after, rollback).map_err(TransactionError::from)
            },
        )
        .map(|_| ())
    }

    fn recover_by_handle(
        fs: &HandlePublisher,
        mut journal: Journal,
        registry: &mut Snapshot,
    ) -> Journal {
        let parent = cache::walk(fs, HandlePublisher::PARENT, &[]).unwrap();
        journal
            .recover(
                |journal| fs.save(&parent[0], journal, &mut false),
                |attempted, wanted, rollback| {
                    assert!(rollback);
                    rollback_model(attempted, wanted, registry)
                },
            )
            .unwrap();
        journal
    }

    #[test]
    fn process_exit_before_rename_reaps_staging_and_after_rename_recovers_pending() {
        let change = generation_change();
        let old = Journal {
            active: Some(index(backup())),
            pending: None,
        };
        for fault in [
            PublishFault::CrashBeforeRename,
            PublishFault::CrashAfterRename,
        ] {
            let fs = HandlePublisher::new(fault);
            fs.seed(&old);
            let crash = catch_unwind(AssertUnwindSafe(|| {
                apply_by_handle(&fs, |_, _, _| panic!("unexpected HKCU write"))
            }))
            .unwrap_err();
            assert_eq!(crash.downcast_ref::<PublishFault>(), Some(&fault));
            assert!(fs.flushed_data.get());
            assert!(!fs.flushed_publish_barrier.get());
            assert!(!fs.calls.borrow().contains(&"delete_by_handle"));

            // Only the process is gone: completed namespace operations are still live.
            fs.fault.set(PublishFault::None);
            fs.pinned.take();
            let parent = cache::walk(&fs, HandlePublisher::PARENT, &[]).unwrap();
            if fault == PublishFault::CrashBeforeRename {
                assert!(fs.published.borrow().is_none());
                let (_, _, previous) = fs.rotated.borrow().clone().unwrap();
                assert_eq!(previous, old);
                assert!(fs.staged.borrow().is_some());
                cache::discard_unpublished_journals(&fs, &parent[0]).unwrap();
                assert!(fs.staged.borrow().is_none());
                assert!(fs.calls.borrow().contains(&"delete_by_handle"));
                assert_eq!(fs.rotated.borrow().as_ref().unwrap().2, old);
            } else {
                let loaded = fs.published.borrow().clone().unwrap();
                let pending = loaded.pending.as_ref().unwrap();
                assert_eq!(pending.before, change.before);
                assert_eq!(pending.after, change.after);
                assert_eq!(*fs.generation_files.borrow(), generation_bytes());
                fs.flush_published_journal(&HandlePublisher::TEMPORARY)
                    .unwrap();
                fs.rotated.take(); // The locked opener preserves the interrupted checkpoint.
                let mut registry = change.before.clone();
                let recovered = recover_by_handle(&fs, loaded, &mut registry);
                cache::discard_unpublished_journals(&fs, &parent[0]).unwrap();
                assert_eq!(registry, change.before);
                assert_eq!(recovered, old);
                assert!(!fs.calls.borrow().contains(&"delete_by_handle"));
            }
        }
    }

    #[test]
    fn sudden_power_loss_requires_durable_pending_before_every_hkcu_write() {
        let change = generation_change();
        let old = Journal::default();
        let fs = HandlePublisher::new(PublishFault::CrashAfterRename);
        fs.seed(&old);
        let crash = catch_unwind(AssertUnwindSafe(|| {
            apply_by_handle(&fs, |_, _, _| panic!("HKCU entered before publish barrier"))
        }))
        .unwrap_err();
        assert_eq!(
            crash.downcast_ref::<PublishFault>(),
            Some(&PublishFault::CrashAfterRename)
        );
        assert!(fs.flushed_data.get() && !fs.flushed_publish_barrier.get());
        assert!(fs.published.borrow().as_ref().unwrap().pending.is_some());
        assert!(!fs.calls.borrow().contains(&"write_hkcu"));
        assert_eq!(fs.restart_after_power_loss(), old);

        #[derive(Debug)]
        struct PowerCut;
        for completed_writes in 0..=4 {
            let fs = HandlePublisher::new(PublishFault::None);
            fs.seed(&old);
            let mut registry = change.before.clone();
            let crash = catch_unwind(AssertUnwindSafe(|| {
                apply_by_handle(&fs, |before, after, rollback| {
                    assert!(!rollback);
                    assert_eq!(before, &change.before);
                    for (slot, value) in [
                        (&mut registry.schemes[0], &after.schemes[0]),
                        (&mut registry.slots[0], &after.slots[0]),
                        (&mut registry.base_size, &after.base_size),
                        (&mut registry.name, &after.name),
                    ]
                    .into_iter()
                    .take(completed_writes)
                    {
                        assert!(fs.flushed_data.get() && fs.flushed_publish_barrier.get());
                        assert!(fs.durable.borrow().as_ref().unwrap().pending.is_some());
                        slot.clone_from(value);
                    }
                    panic_any(PowerCut);
                })
            }))
            .unwrap_err();
            assert!(crash.is::<PowerCut>());
            let loaded = fs.restart_after_power_loss();
            let pending = loaded.pending.as_ref().unwrap();
            assert_eq!(pending.before, change.before);
            assert_eq!(pending.after, change.after);
            assert_eq!(*fs.generation_files.borrow(), generation_bytes());
            assert_eq!(recover_by_handle(&fs, loaded, &mut registry), old);
            assert_eq!(registry, change.before);
        }
    }

    #[test]
    fn post_rename_confirmation_failure_retains_pending_and_generation_with_zero_hkcu_writes() {
        let change = generation_change();
        for (fault, expected) in [
            (PublishFault::Barrier, "publish barrier failed"),
            (
                PublishFault::PublishedFileId,
                "identity or attributes changed",
            ),
        ] {
            let fs = HandlePublisher::new(fault);
            fs.seed(&Journal::default());
            let error = apply_by_handle(&fs, |_, _, _| panic!("HKCU entered without confirmation"))
                .unwrap_err();
            assert!(error.to_string().contains(expected));
            let published = fs.published.borrow();
            let pending = published.as_ref().unwrap().pending.as_ref().unwrap();
            assert_eq!(pending.before, change.before);
            assert_eq!(pending.after, change.after);
            assert_eq!(*fs.generation_files.borrow(), generation_bytes());
            assert!(fs.staged.borrow().is_none());
            let calls = fs.calls.borrow();
            for forbidden in ["write_hkcu", "delete_by_handle", "discard_generation"] {
                assert!(!calls.contains(&forbidden));
            }
            if fault == PublishFault::Barrier {
                assert!(fs.flushed_data.get() && !fs.flushed_publish_barrier.get());
                assert_eq!(*fs.durable.borrow(), Some(Journal::default()));
            }
        }
    }

    #[test]
    fn unconfirmed_settled_replacement_keeps_registry_and_both_recovery_versions_consistent() {
        let fs = HandlePublisher::new(PublishFault::None);
        let change = generation_change();
        let mut registry = change.before.clone();
        let error = apply_by_handle(&fs, |_, after, rollback| {
            assert!(!rollback, "settled journal is already visible");
            registry.clone_from(after);
            fs.fault.set(PublishFault::Barrier);
            Ok(())
        })
        .unwrap_err();
        assert_eq!(error.to_string(), "publish barrier failed");
        assert_eq!(registry, change.after);
        assert_eq!(*fs.generation_files.borrow(), generation_bytes());
        assert!(fs.published.borrow().as_ref().unwrap().pending.is_none());
        assert!(fs.durable.borrow().as_ref().unwrap().pending.is_some());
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

    fn wire_journal(version: u32, data: Journal) -> Vec<u8> {
        let checksum = crc32fast::hash(&serde_json::to_vec(&data).unwrap());
        serde_json::to_vec(&JournalFile {
            version,
            checksum,
            data,
        })
        .unwrap()
    }

    #[test]
    fn original_five_pack_wire_fixtures_settle_and_keep_the_weak_original_name() {
        let settled = Journal::decode(include_bytes!(
            "../../tests/windows-cursor/v1.9.2/settled.json"
        ))
        .unwrap();
        let mut pending = Journal::decode(include_bytes!(
            "../../tests/windows-cursor/v1.9.2/pending.json"
        ))
        .unwrap();
        assert!(pending.target().is_none());
        let original = &settled.target().unwrap().original;
        assert_eq!(original.name.evidence_text().unwrap(), "VibePaw 迪莫");
        assert_eq!(original.schemes.len(), 7);
        let mut registry = original.clone();
        registry.schemes[5] = RawValue::wide("Already defined in Windows".encode_utf16());
        let user_value = registry.schemes[5].clone();
        pending
            .recover(
                |write| {
                    assert_eq!(write, &settled);
                    Ok(())
                },
                |expected, restore, rollback| {
                    assert!(rollback);
                    rollback_model(expected, restore, &mut registry)
                },
            )
            .unwrap();
        assert_eq!(pending, settled);
        assert_eq!(registry.name.evidence_text().unwrap(), "VibePaw 水豚噜噜");
        assert_eq!(registry.schemes[5], user_value);
    }

    #[test]
    fn writes_legacy_format_only_when_lossless_and_settled() {
        let wire_version = |journal: &Journal| {
            let bytes = journal.encode().unwrap();
            assert_eq!(Journal::decode(&bytes).unwrap(), *journal);
            serde_json::from_slice::<JournalFile>(&bytes)
                .unwrap()
                .version
        };
        let mut data = Journal::default();
        assert_eq!(wire_version(&data), 1);
        data.active = Some(index(backup()));
        assert_eq!(wire_version(&data), 1);
        data.active.as_mut().unwrap().original.schemes[6] = RawValue::dword(8);
        assert_eq!(wire_version(&data), 2);
        data.active = None;
        data.pending = Some(Pending {
            before: backup(),
            after: backup(),
        });
        assert_eq!(wire_version(&data), 2);
    }

    #[test]
    fn upgrading_five_theme_backup_preserves_both_new_scheme_names() {
        let mut original = backup();
        original.schemes[4] = RawValue::wide("original Naiwa value".encode_utf16());
        original.schemes.truncate(5);
        let active = index(original.clone());
        let mut before = original.clone();
        let own = RawValue::wide("own generated scheme".encode_utf16());
        let name = "VibePaw 圣诞奶蛙";
        before.name = RawValue::wide(name.encode_utf16());
        before.source = RawValue::dword(1);
        before.schemes[4] = own.clone();
        let mut after = before.clone();
        after.schemes[4] = RawValue::default();
        after.name = original.name.clone();

        // A crash during restore: v1 never backed up these two unrelated user values.
        let mut live = after.clone();
        live.schemes
            .push(RawValue::wide("existing Dimo".encode_utf16()));
        live.schemes
            .push(RawValue::wide("existing black cat".encode_utf16()));
        let mut expected = original.clone();
        expected.schemes.extend_from_slice(&live.schemes[5..]);
        let mut journal = Journal::decode(&wire_journal(
            1,
            Journal {
                active: Some(active.clone()),
                pending: Some(Pending { before, after }),
            },
        ))
        .unwrap();
        journal
            .recover(
                |settled| {
                    assert_eq!(Journal::decode(&settled.encode()?)?, *settled);
                    Ok(())
                },
                |attempted, previous, rollback| {
                    assert!(rollback);
                    rollback_model(attempted, previous, &mut live)
                },
            )
            .unwrap();
        assert!(live.owns_scheme(4, name, &own));

        let settled = Journal::decode(&wire_journal(
            1,
            Journal {
                active: Some(active),
                pending: None,
            },
        ))
        .unwrap();
        assert_eq!(journal, settled);
        let saved = &settled.target().unwrap().original;
        assert_eq!(
            live.with_original(saved, 4, name, &own, Some((64, 3))),
            expected
        );
    }

    #[test]
    fn new_scheme_saved_values_round_trip_and_restore_by_owned_index_only() {
        for (i, theme, name) in [(5, "dimo", "VibePaw 迪莫"), (6, "xiaohei", "VibePaw 小黑")] {
            let mut original = backup();
            original.schemes[i] = RawValue::wide("previous user scheme".encode_utf16());
            let mut active = index(original.clone());
            active.state.pack_id = Some(theme.into());
            active.state.active_dir = Some(generation_name(theme, 64, 1250, 80, &"a".repeat(32)));
            let mut live = original.clone();
            live.name = RawValue::wide(name.encode_utf16());
            live.source = RawValue::dword(1);
            let own = RawValue::wide("VibePaw generation".encode_utf16());
            live.schemes[i] = own.clone();
            let saved = Journal {
                active: Some(active.clone()),
                pending: None,
            };
            let decoded = Journal::decode(&saved.encode().unwrap()).unwrap();
            assert_eq!(decoded, saved);
            let prior = &decoded.target().unwrap().original;
            assert_eq!(
                live.with_original(prior, i, name, &own, Some((64, 3))),
                original
            );

            // No v1 snapshot could legitimately have backed up either new index.
            active.original.schemes.truncate(5);
            let invalid = Journal {
                active: Some(active),
                pending: None,
            };
            assert!(Journal::decode(&wire_journal(1, invalid)).is_err());
        }
    }

    #[test]
    fn rejects_wrong_backup_width_or_checksum_before_migration() {
        let mut original = backup();
        original.schemes.truncate(5);
        let mut data = Journal {
            active: Some(index(original.clone())),
            pending: None,
        };
        assert!(Journal::decode(&wire_journal(2, data.clone())).is_err());
        let mut corrupt: JournalFile =
            serde_json::from_slice(&wire_journal(1, data.clone())).unwrap();
        corrupt.checksum ^= 1;
        assert!(Journal::decode(&serde_json::to_vec(&corrupt).unwrap()).is_err());
        data.pending = Some(Pending {
            before: original,
            after: backup(),
        });
        assert!(Journal::decode(&wire_journal(1, data)).is_err());
    }

    #[test]
    fn corrupt_backup_cannot_reach_registry_and_missing_backup_writes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("journal");
        let mut missing = Journal::read(&path).unwrap();
        missing
            .recover(
                |journal| journal.save(&path),
                |_, _, _| panic!("missing backup wrote to the registry"),
            )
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
            .replace("\"version\":2", "\"version\":999");
        fs::write(&path, raw).unwrap();
        assert!(Journal::read(&path)
            .and_then(|mut j| {
                j.recover(
                    |journal| journal.save(&path),
                    |_, _, _| panic!("damaged backup wrote to the registry"),
                )
                .map_err(|error| error.to_string())
            })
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
            |journal, published_on_disk| journal.save_tracked(&path, published_on_disk),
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
        assert_eq!(result.unwrap_err().to_string(), "Slot write failed");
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
            .recover(
                |journal| journal.save(&path),
                |expected, desired, rollback| {
                    assert!(rollback);
                    rollback_model(expected, desired, &mut registry)
                },
            )
            .unwrap();
        assert_eq!(registry, before);
        loaded
            .commit(
                |journal, published_on_disk| journal.save_tracked(&path, published_on_disk),
                before.clone(),
                before,
                None,
                |_, _, _| panic!("second restore wrote"),
            )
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
                |journal, published_on_disk| {
                    journal.save_tracked(&blocked.join("journal"), published_on_disk)
                },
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
            |journal, published_on_disk| journal.save_tracked(&path, published_on_disk),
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
        assert_eq!(outcome.unwrap_err().to_string(), "SPI_SETCURSORS failed");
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
            |journal, published_on_disk| journal.save_tracked(&path, published_on_disk),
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
        assert!(failure
            .unwrap_err()
            .to_string()
            .contains("rollback is pending"));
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
        let mut recovery = current.clone();
        assert!(matches!(
            rollback_model(&after, &before, &mut recovery),
            Err(TransactionError::Conflict(_))
        ));
        assert_eq!(
            recovery.name, current.name,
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
