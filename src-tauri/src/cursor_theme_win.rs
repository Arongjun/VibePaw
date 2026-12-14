// SPDX-License-Identifier: GPL-3.0-only

use super::cache::{self, Access, Draft, JournalFs, Pinned, Segment};
use super::journal::{self, Active, ApplyChange, Journal, RawValue, Snapshot, Staging};
use super::{
    accept_cursor_theme_id, accessibility_cursor_size_step, build_status,
    clamp_win_cursor_base_size, now_unix_secs, validate_windows_frames, CursorPackPayload,
    PersistedCursorState, CURSOR_SLOTS, CURSOR_THEME_IDS,
};
use std::collections::HashSet;
use std::ffi::OsString;
use std::fs::File;
use std::io::Read;
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use windows::core::{w, PCWSTR, PWSTR};
use windows::Win32::Foundation::{
    ERROR_FILE_NOT_FOUND, ERROR_NO_MORE_ITEMS, ERROR_PATH_NOT_FOUND, HANDLE, WAIT_OBJECT_0,
    WIN32_ERROR,
};
use windows::Win32::System::Environment::ExpandEnvironmentStringsW;
use windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegEnumValueW, RegFlushKey,
    RegNotifyChangeKeyValue, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
    HKEY_CURRENT_USER, KEY_NOTIFY, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_NOTIFY_CHANGE_LAST_SET,
    REG_OPTION_NON_VOLATILE, REG_SAM_FLAGS, REG_VALUE_TYPE,
};
use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject, INFINITE};
use windows::Win32::UI::WindowsAndMessaging::{
    LoadCursorFromFileW, SystemParametersInfoW, SPIF_SENDCHANGE, SPI_SETCURSORS,
    SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
};

#[path = "cursor_cache_win.rs"]
mod cache_win;
use cache_win::{reference_identity, volume_path, WindowsFs};

const CURSORS: PCWSTR = w!("Control Panel\\Cursors");
const SCHEMES: PCWSTR = w!("Control Panel\\Cursors\\Schemes");
const ACCESSIBILITY: PCWSTR = w!("Software\\Microsoft\\Accessibility");
const SCHEME_NAMES: [&str; CURSOR_THEME_IDS.len()] = [
    "VibePaw 水豚噜噜",
    "VibePaw 轻松熊",
    "VibePaw Hello Kitty",
    "VibePaw 乌萨奇",
    "VibePaw 圣诞奶蛙",
    "VibePaw 迪莫",
    "VibePaw 小黑",
];
const JOURNAL: &str = "windows-cursor-journal.json";
pub(super) const SPI_SETCURSORS_BROADCAST_FLAGS: SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS =
    SPIF_SENDCHANGE;

fn wide_nul(value: impl IntoIterator<Item = u16>) -> Vec<u16> {
    value.into_iter().chain([0]).collect()
}

fn is_missing(status: WIN32_ERROR) -> bool {
    matches!(status, ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND)
}

struct Key(HKEY);

impl Drop for Key {
    fn drop(&mut self) {
        let _ = unsafe { RegCloseKey(self.0) };
    }
}

impl Key {
    fn open(path: PCWSTR, access: REG_SAM_FLAGS) -> Result<Option<Self>, String> {
        let mut key = HKEY::default();
        let status = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, path, 0, access, &mut key) };
        if is_missing(status) {
            return Ok(None);
        }
        status
            .ok()
            .map_err(|e| format!("Could not open cursor registry key: {e}"))?;
        Ok(Some(Self(key)))
    }

    fn for_write(path: PCWSTR) -> Result<Self, String> {
        if let Some(key) = Self::open(path, KEY_SET_VALUE)? {
            return Ok(key);
        }
        let mut key = HKEY::default();
        unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                path,
                0,
                PCWSTR::null(),
                REG_OPTION_NON_VOLATILE,
                KEY_SET_VALUE,
                None,
                &mut key,
                None,
            )
        }
        .ok()
        .map_err(|e| format!("Could not create cursor registry key: {e}"))?;
        Ok(Self(key))
    }

    fn read(key: Option<&Self>, name: &str) -> Result<RawValue, String> {
        let Some(key) = key else {
            return Ok(RawValue::default());
        };
        let name_wide = wide_nul(name.encode_utf16());
        let name_ptr = PCWSTR(name_wide.as_ptr());
        let mut size = 0;
        let status =
            unsafe { RegQueryValueExW(key.0, name_ptr, None, None, None, Some(&mut size)) };
        if is_missing(status) {
            return Ok(RawValue::default());
        }
        status
            .ok()
            .map_err(|e| format!("Could not read cursor value {name:?}: {e}"))?;
        if size as usize > journal::MAX_VALUE_BYTES {
            return Err(format!(
                "Cursor registry value {name:?} exceeds the backup limit"
            ));
        }
        let mut kind = REG_VALUE_TYPE(0);
        let mut raw = vec![0; size as usize];
        unsafe {
            RegQueryValueExW(
                key.0,
                name_ptr,
                None,
                Some(&mut kind),
                Some(raw.as_mut_ptr()),
                Some(&mut size),
            )
        }
        .ok()
        .map_err(|e| format!("Could not read cursor value {name:?}: {e}"))?;
        raw.truncate(size as usize);
        Ok(RawValue {
            present: true,
            kind: kind.0,
            raw,
        })
    }

    fn write(&self, name: &str, value: &RawValue) -> Result<(), String> {
        let name_wide = wide_nul(name.encode_utf16());
        let name_ptr = PCWSTR(name_wide.as_ptr());
        let status = unsafe {
            if value.present {
                RegSetValueExW(
                    self.0,
                    name_ptr,
                    0,
                    REG_VALUE_TYPE(value.kind),
                    Some(&value.raw),
                )
            } else {
                let status = RegDeleteValueW(self.0, name_ptr);
                if is_missing(status) {
                    return Ok(());
                }
                status
            }
        };
        status
            .ok()
            .map_err(|e| format!("Could not set cursor value {name:?}: {e}"))
    }
}

fn snapshot() -> Result<Snapshot, String> {
    let c = Key::open(CURSORS, KEY_QUERY_VALUE)?;
    let s = Key::open(SCHEMES, KEY_QUERY_VALUE)?;
    let a = Key::open(ACCESSIBILITY, KEY_QUERY_VALUE)?;
    let mut snap = Snapshot {
        name: Key::read(c.as_ref(), "")?,
        source: Key::read(c.as_ref(), "Scheme Source")?,
        base_size: Key::read(c.as_ref(), "CursorBaseSize")?,
        accessibility_size: Key::read(a.as_ref(), "CursorSize")?,
        ..Default::default()
    };
    for (value, slot) in snap.slots.iter_mut().zip(CURSOR_SLOTS) {
        *value = Key::read(c.as_ref(), slot.win_key)?;
    }
    for (value, name) in snap.schemes.iter_mut().zip(SCHEME_NAMES) {
        *value = Key::read(s.as_ref(), name)?;
    }
    Ok(snap)
}

fn reload_cursors(rollback: bool) -> Result<(), String> {
    // SPI_SETCURSORS reloads existing registry settings; UPDATEINIFILE fails on Win11.
    unsafe {
        SystemParametersInfoW(SPI_SETCURSORS, 0, None, SPI_SETCURSORS_BROADCAST_FLAGS).or_else(
            |err| {
                if rollback {
                    SystemParametersInfoW(
                        SPI_SETCURSORS,
                        0,
                        None,
                        SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
                    )
                } else {
                    Err(err)
                }
            },
        )
    }
    .map_err(|e| format!("Could not reload Windows cursors: {e}"))
}

fn install(expected: &Snapshot, requested: &Snapshot, rollback: bool) -> Result<(), String> {
    let before = snapshot()?;
    let target;
    let desired = if rollback {
        let Some(merged) = requested.rollback_target(expected, &before) else {
            // The user changed cursors after the failure (possibly while VibePaw was closed).
            return Ok(());
        };
        target = merged;
        &target
    } else if before == *expected {
        requested
    } else {
        return Err("Windows cursors changed while the new scheme was being prepared".into());
    };
    let mut first_error = None;
    let mut write = |path, group: &[(&str, &RawValue, &RawValue)]| -> Result<bool, String> {
        if !group.iter().any(|(_, old, new)| old != new) {
            return Ok(false);
        }
        let result = (|| {
            let key = Key::for_write(path)?;
            let read = Key::open(path, KEY_QUERY_VALUE)?;
            for &(name, old, new) in group {
                if old != new {
                    let result = Key::read(read.as_ref(), name).and_then(|current| {
                        if current != *old {
                            return Err(format!(
                                "Windows cursor value {name:?} changed during the transaction"
                            ));
                        }
                        key.write(name, new)
                    });
                    if let Err(err) = result {
                        if !rollback {
                            return Err(err);
                        }
                        first_error.get_or_insert(err);
                    }
                }
            }
            Ok(())
        })();
        if let Err(err) = result {
            if !rollback {
                return Err(err);
            }
            first_error.get_or_insert(err);
        }
        Ok(true)
    };
    let mut cursors = Vec::with_capacity(CURSOR_SLOTS.len() + 3);
    cursors.extend(
        CURSOR_SLOTS
            .iter()
            .enumerate()
            .map(|(i, slot)| (slot.win_key, &before.slots[i], &desired.slots[i])),
    );
    cursors.extend([
        ("CursorBaseSize", &before.base_size, &desired.base_size),
        ("Scheme Source", &before.source, &desired.source),
        ("", &before.name, &desired.name),
    ]);
    let schemes: Vec<_> = SCHEME_NAMES
        .iter()
        .enumerate()
        .map(|(i, name)| (*name, &before.schemes[i], &desired.schemes[i]))
        .collect();
    // Publish the new scheme before selecting it. Remove old references only after the
    // new active slots have been written; no files are deleted until the journal commits.
    let added: Vec<_> = schemes
        .iter()
        .copied()
        .filter(|(_, _, new)| new.present)
        .collect();
    let deleted: Vec<_> = schemes
        .iter()
        .copied()
        .filter(|(_, _, new)| !new.present)
        .collect();
    let added = write(SCHEMES, &added)?;
    let changed = write(CURSORS, &cursors)?;
    let size_changed = write(
        ACCESSIBILITY,
        &[(
            "CursorSize",
            &before.accessibility_size,
            &desired.accessibility_size,
        )],
    )?;
    let removed = write(SCHEMES, &deleted)?;
    if let Some(err) = first_error {
        return Err(err);
    }
    if changed || size_changed || rollback {
        reload_cursors(rollback)?;
    }
    if snapshot()? != *desired {
        return Err("Windows cursor registry did not match the transaction after reload".into());
    }
    if changed || size_changed || added || removed || rollback {
        // Retiring an old generation is safe only after HKCU is durable, not just readable.
        unsafe { RegFlushKey(HKEY_CURRENT_USER) }
            .ok()
            .map_err(|e| format!("Could not flush Windows cursor values: {e}"))?;
    }
    Ok(())
}

struct Store {
    chain: Vec<Pinned<File>>,
    app_index: usize,
    app_segment: Segment,
    root: PathBuf,
    created_app_dir: bool,
    created_cache_dir: bool,
    _lock: File,
}

impl Store {
    fn open(app_data: &Path) -> Result<(Self, Journal), String> {
        let (mut chain, app_segment) = WindowsFs.profile_parent(app_data)?;
        let app_index = chain.len();
        // The empty lock is in the verified Roaming profile so a refused first
        // application need not create either the app data or cache directory.
        let lock = cache::open_lock(&WindowsFs, &chain)?;
        if let Some(profile) = cache::open_child(
            &WindowsFs,
            chain.last().unwrap(),
            &app_segment,
            true,
            Access::JournalParent { create: false },
            None,
        )? {
            chain.push(profile);
            if let Some(root) = cache::open_child(
                &WindowsFs,
                chain.last().unwrap(),
                &Segment::literal("cursors"),
                true,
                Access::Inspect,
                None,
            )? {
                chain.push(root);
            }
        }
        let store = Self {
            chain,
            app_index,
            app_segment,
            root: app_data.join("cursors"),
            created_app_dir: false,
            created_cache_dir: false,
            _lock: lock,
        };
        // A previous process may have exited immediately after a rename.
        // Confirm the journal we actually read before recovery touches HKCU.
        let mut journal = store.read_journal(true)?;
        if journal.pending.is_some() {
            journal.recover(|journal| store.save_journal(journal, &mut false), install)?;
        }
        if let Some(profile) = store.chain.get(store.app_index) {
            cache::discard_unpublished_journals(&WindowsFs, profile)?;
        }
        Ok((store, journal))
    }

    fn read_journal(&self, confirm_publication: bool) -> Result<Journal, String> {
        cache::verify_chain(&WindowsFs, &self.chain)?;
        read_journal(self.chain.get(self.app_index), confirm_publication)
    }

    fn save_journal(&self, journal: &Journal, published_on_disk: &mut bool) -> Result<(), String> {
        cache::verify_chain(&WindowsFs, &self.chain)?;
        let profile = self
            .chain
            .get(self.app_index)
            .ok_or("Missing verified cursor journal directory")?;
        journal.publish(&WindowsFs, profile, &Segment::literal(JOURNAL), published_on_disk)
    }

    fn cache_exists(&self) -> bool {
        self.chain.len() == self.app_index + 2
    }

    fn create_cache_if_missing(&mut self) -> Result<(), String> {
        cache::verify_chain(&WindowsFs, &self.chain)?;
        if self.chain.len() == self.app_index {
            let dir = cache::open_child(
                &WindowsFs,
                self.chain.last().unwrap(),
                &self.app_segment,
                true,
                Access::JournalParent { create: true },
                None,
            )?
            .ok_or("Could not create cursor profile directory")?;
            self.chain.push(dir);
            self.created_app_dir = true;
        }
        if !self.cache_exists() {
            cache::verify_chain(&WindowsFs, &self.chain)?;
            let dir = cache::open_child(
                &WindowsFs,
                self.chain.last().unwrap(),
                &Segment::literal("cursors"),
                true,
                Access::CreateDir,
                None,
            )?
            .ok_or("Could not create cursor cache root")?;
            self.chain.push(dir);
            self.created_cache_dir = true;
        }
        Ok(())
    }

    fn pin_generation_files(
        &self,
        name: &str,
    ) -> Result<(Pinned<File>, Vec<Pinned<File>>), String> {
        let segment = cache::generation_segment(name)?;
        cache::verify_chain(&WindowsFs, &self.chain)?;
        if !self.cache_exists() {
            return Err("Missing active Windows cursor cache".into());
        }
        let dir = cache::open_child(
            &WindowsFs,
            self.chain.last().unwrap(),
            &segment,
            true,
            Access::Inspect,
            None,
        )?
        .ok_or("Missing active Windows cursor generation")?;
        let files = cache::pin_slots(&WindowsFs, &self.chain, &dir, None)?;
        Ok((dir, files))
    }

    fn generation(&self, dir: &str) -> Result<Generation, String> {
        let theme = journal::generation_theme(dir).ok_or("Invalid Windows cursor generation")?;
        let index = CURSOR_THEME_IDS.iter().position(|id| *id == theme).unwrap();
        let path = self.root.join(dir);
        let units: Vec<_> = CURSOR_SLOTS.iter().map(|slot| {
            let file = path.join(slot.ani_filename);
            let units: Vec<_> = file.as_os_str().encode_wide().collect();
            if !journal::path_units_ok(&units) {
                return Err("Windows cursor path is too long or contains an unsafe character (%, comma, quote or control character)".to_string());
            }
            Ok(units)
        }).collect::<Result<_, _>>()?;
        let mut csv = Vec::new();
        for units in &units {
            if !csv.is_empty() {
                csv.push(u16::from(b','));
            }
            csv.extend(units);
        }
        let slots = std::array::from_fn(|i| {
            let mut value = RawValue::wide(units[i].iter().copied());
            value.kind = journal::REG_EXPAND_SZ_KIND;
            value
        });
        Ok(Generation {
            index,
            slots,
            scheme: RawValue::wide(csv),
        })
    }

    fn verify_unmanaged(&self, current: &Snapshot) -> Result<(), String> {
        current.verify_unmanaged(&SCHEME_NAMES, |slot| {
            reference_paths(slot, false)
                .iter()
                .any(|path| path_is_inside(path, &self.root))
        })
    }

    fn prune(&self, keep: Option<&str>) -> Result<bool, String> {
        let mut refs = registry_references()?;
        let saved = self.read_journal(false)?;
        if saved.pending.is_some() {
            return Err("Cursor transaction recovery has not finished".into());
        }
        if let Some(active) = saved.target() {
            // A user-defined scheme may have chosen one of our previous files.
            for slot in &active.original.slots {
                refs.extend(reference_paths(slot, false));
            }
            for scheme in &active.original.schemes {
                refs.extend(reference_paths(scheme, true));
            }
        }
        let mut retained_by_id = false;
        if self.cache_exists() {
            let mut identities = HashSet::new();
            for path in &refs {
                if let Some(identity) = reference_identity(path)? {
                    identities.insert(identity);
                }
            }
            retained_by_id = cache::prune(&WindowsFs, &self.chain, &identities, |name| {
                Some(name) == keep
                    || refs
                        .iter()
                        .any(|path| path_is_inside(path, &self.root.join(name)))
            })?;
        }
        Ok(retained_by_id || refs.iter().any(|path| path_is_inside(path, &self.root)))
    }
}

fn read_journal(
    profile: Option<&Pinned<File>>,
    confirm_publication: bool,
) -> Result<Journal, String> {
    const MAX_JOURNAL_BYTES: u64 = 64 * 1024 * 1024;
    if let Some(profile) = profile {
        if let Some(file) = cache::open_child(
            &WindowsFs,
            profile,
            &Segment::literal(JOURNAL),
            false,
            if confirm_publication {
                Access::JournalRecovery
            } else {
                Access::Read
            },
            None,
        )? {
            let mut bytes = Vec::new();
            (&file.handle)
                .take(MAX_JOURNAL_BYTES + 1)
                .read_to_end(&mut bytes)
                .map_err(|e| format!("Could not read Windows cursor backup: {e}"))?;
            if bytes.len() as u64 > MAX_JOURNAL_BYTES {
                return Err("Windows cursor backup exceeds its maximum size".into());
            }
            let journal = Journal::decode(&bytes)?;
            if confirm_publication {
                WindowsFs.flush_published_journal(&file.handle)?;
                file.verify(&WindowsFs)?;
                profile.verify(&WindowsFs)?;
            }
            return Ok(journal);
        }
    }
    Ok(Journal::default())
}

fn path_is_inside(path: &Path, parent: &Path) -> bool {
    // Match the exact original path or the resolved path (aliases, 8.3 names and junctions).
    let normalized = |p: &Path| p.to_string_lossy().replace('/', "\\").to_lowercase();
    let has_prefix = |path: &Path, parent: &Path| {
        normalized(path)
            .strip_prefix(&normalized(parent))
            .is_some_and(|suffix| suffix.starts_with('\\'))
    };
    has_prefix(path, parent)
        || path
            .canonicalize()
            .ok()
            .zip(parent.canonicalize().ok())
            .is_some_and(|(p, root)| has_prefix(&p, &root))
}

fn reference_paths(value: &RawValue, csv: bool) -> Vec<PathBuf> {
    let Some(raw) = value.text() else {
        return Vec::new();
    };
    let strings: Vec<_> = if csv {
        raw.split(|&ch| ch == u16::from(b',')).collect()
    } else {
        vec![&raw]
    };
    let mut paths = Vec::new();
    for units in strings {
        let start = units
            .iter()
            .position(|&ch| !matches!(ch, 9 | 32 | 34))
            .unwrap_or(units.len());
        let end = units
            .iter()
            .rposition(|&ch| !matches!(ch, 9 | 32 | 34))
            .map_or(start, |end| end + 1);
        let units = &units[start..end];
        if units.is_empty() {
            continue;
        }
        paths.push(PathBuf::from(OsString::from_wide(units)));
        if units.contains(&u16::from(b'%')) {
            let input = wide_nul(units.iter().copied());
            let input = PCWSTR(input.as_ptr());
            let size = unsafe { ExpandEnvironmentStringsW(input, None) } as usize;
            if (1..=32768).contains(&size) {
                let mut output = vec![0; size];
                let got = unsafe { ExpandEnvironmentStringsW(input, Some(&mut output)) } as usize;
                if (1..=size).contains(&got) {
                    paths.push(PathBuf::from(OsString::from_wide(&output[..got - 1])));
                }
            }
        }
    }
    paths
}

fn registry_references() -> Result<Vec<PathBuf>, String> {
    let mut refs = Vec::new();
    for (path, csv) in [(CURSORS, false), (SCHEMES, true)] {
        let Some(key) = Key::open(path, KEY_QUERY_VALUE)? else {
            continue;
        };
        let mut name = vec![0u16; 16_384];
        for index in 0.. {
            let mut len = name.len() as u32;
            let status = unsafe {
                RegEnumValueW(
                    key.0,
                    index,
                    PWSTR(name.as_mut_ptr()),
                    &mut len,
                    None,
                    None,
                    None,
                    None,
                )
            };
            if status == ERROR_NO_MORE_ITEMS {
                break;
            }
            status
                .ok()
                .map_err(|e| format!("Could not check cursor file references: {e}"))?;
            let name = String::from_utf16(&name[..len as usize]).map_err(|e| e.to_string())?;
            if !csv && name.is_empty() {
                continue;
            }
            refs.extend(reference_paths(&Key::read(Some(&key), &name)?, csv));
        }
    }
    Ok(refs)
}

struct Generation {
    index: usize,
    slots: [RawValue; CURSOR_SLOTS.len()],
    scheme: RawValue,
}

impl Generation {
    fn name(&self) -> &'static str {
        SCHEME_NAMES[self.index]
    }

    fn can_repair(&self, snapshot: &Snapshot) -> bool {
        snapshot.owns_scheme(self.index, self.name(), &self.scheme)
            && snapshot
                .slots
                .iter()
                .zip(&self.slots)
                .all(|(actual, expected)| {
                    !actual.present
                        || actual.text().is_some_and(|value| {
                            value.is_empty()
                                || expected.text().is_some_and(|units| units == value)
                                || windows_default_cursor(actual)
                        })
                })
    }

    fn restored(&self, current: &Snapshot, active: &Active) -> Snapshot {
        let sizes = self.can_repair(current).then(|| {
            let base = clamp_win_cursor_base_size(
                active.state.size_px.expect("validated generation size"),
            );
            (base, accessibility_cursor_size_step(base))
        });
        current.with_original(
            &active.original,
            self.index,
            self.name(),
            &self.scheme,
            sizes,
        )
    }

    fn load(files: &[Pinned<File>]) -> Result<(), String> {
        for (slot, file) in CURSOR_SLOTS.iter().zip(files) {
            // Windows only accepts a path for native preload. The volume GUID
            // and pinned ancestors/files keep it bound to the checked object.
            let path = volume_path(&file.handle)?;
            let path = wide_nul(path.as_os_str().encode_wide());
            unsafe {
                // LoadCursorFromFileW returns a shared cursor; do not destroy it.
                LoadCursorFromFileW(PCWSTR(path.as_ptr()))
                    .map_err(|e| format!("Windows could not load {}: {e}", slot.ani_filename))?;
            }
        }
        Ok(())
    }
}

struct StagedGeneration {
    store: Store,
    name: String,
    bytes: Vec<Vec<u8>>,
    draft: Option<Draft<File>>,
    files: Vec<Pinned<File>>,
    previous: Option<(Pinned<File>, Vec<Pinned<File>>)>,
}

impl Staging for StagedGeneration {
    fn stage(&mut self) -> Result<(), String> {
        self.store.create_cache_if_missing()?;
        self.draft = Some(Draft::create(&WindowsFs, &self.store.chain, &self.name)?);
        self.files = self.draft.as_mut().unwrap().write_and_pin(
            &WindowsFs,
            &self.store.chain,
            std::mem::take(&mut self.bytes),
        )?;
        self.verify()?;
        Generation::load(&self.files)
    }

    fn discard(&mut self) -> Result<(), String> {
        self.files.clear();
        if let Some(draft) = self.draft.take() {
            draft.discard(&WindowsFs, &self.store.chain)?;
        }
        if self.store.created_cache_dir {
            cache::remove_empty_leaf(&WindowsFs, &self.store.chain)?;
            self.store.chain.pop();
        }
        if self.store.created_app_dir {
            cache::remove_empty_journal_parent(
                &WindowsFs,
                &mut self.store.chain,
                &self.store.app_segment,
            )?;
        }
        Ok(())
    }

    fn save_journal(&self, journal: &Journal, published_on_disk: &mut bool) -> Result<(), String> {
        self.verify()?;
        self.store.save_journal(journal, published_on_disk)
    }
}

impl StagedGeneration {
    fn verify(&self) -> Result<(), String> {
        if let Some((dir, files)) = &self.previous {
            dir.verify(&WindowsFs)?;
            for file in files {
                file.verify(&WindowsFs)?;
            }
        }
        self.draft
            .as_ref()
            .ok_or("Missing unpublished cursor generation")?
            .verify(&WindowsFs, &self.store.chain, &self.files)
    }
}

fn windows_default_cursor(value: &RawValue) -> bool {
    let Some(root) = std::env::var_os("SystemRoot") else {
        return false;
    };
    let cursors = PathBuf::from(root).join("Cursors");
    reference_paths(value, false).iter().any(|path| {
        path.file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.to_ascii_lowercase().starts_with("aero_"))
            && path_is_inside(path, &cursors)
    })
}

fn app_data(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

pub(super) fn status(app: &AppHandle) -> PersistedCursorState {
    app_data(app)
        .ok()
        .and_then(|dir| {
            let (chain, name) = WindowsFs.profile_parent(&dir).ok()?;
            let profile = cache::open_child(
                &WindowsFs,
                chain.last()?,
                &name,
                true,
                Access::JournalParent { create: false },
                None,
            )
            .ok()?;
            read_journal(profile.as_ref(), false).ok()
        })
        .and_then(|journal| journal.target().map(|active| active.state.clone()))
        .unwrap_or_default()
}

pub(super) fn apply(app: &AppHandle, payload: &CursorPackPayload) -> Result<(), String> {
    let theme = accept_cursor_theme_id(&payload.pack_id)?;
    let encoded = validate_windows_frames(payload)?;
    let base_size = clamp_win_cursor_base_size(payload.size_px);
    let bitmap = payload.bitmap_px.unwrap_or(payload.size_px);
    let dpr = payload
        .bitmap_dpr
        .unwrap_or_else(|| f64::from(bitmap) / f64::from(payload.size_px.max(1)));
    if !dpr.is_finite() || payload.bitmap_dpr.is_some() && !(1.0..=2.0).contains(&dpr) {
        return Err("Invalid Windows cursor device pixel ratio".into());
    }
    let dir = journal::generation_name(
        theme,
        base_size,
        (dpr.clamp(1.0, 2.0) * 1000.0).round() as u32,
        bitmap,
        &uuid::Uuid::new_v4().simple().to_string(),
    );
    let staged = journal::apply_staged(
        || {
            let (store, journal) = Store::open(&app_data(app)?)?;
            let before = snapshot()?;
            let mut after = before.clone();
            let mut previous_files = None;
            let original = if let Some(previous) = journal.target() {
                let old_dir = previous.state.active_dir.as_deref().unwrap_or_default();
                let old = store.generation(old_dir)?;
                if old.can_repair(&before) {
                    previous_files = Some(store.pin_generation_files(old_dir)?);
                }
                let restored = old.restored(&before, previous);
                after.schemes.clone_from(&restored.schemes);
                restored
            } else {
                before.clone()
            };
            store.verify_unmanaged(&original)?;
            let generation = store.generation(&dir)?;
            after.slots = generation.slots;
            after.name = RawValue::wide(SCHEME_NAMES[generation.index].encode_utf16());
            after.source = RawValue::dword(1);
            after.base_size = RawValue::dword(base_size);
            after.accessibility_size = RawValue::dword(accessibility_cursor_size_step(base_size));
            after.schemes[generation.index] = generation.scheme;
            let active = Active {
                state: PersistedCursorState {
                    active: true,
                    pack_id: Some(theme.into()),
                    pack_name: Some(payload.pack_name.clone()),
                    size_id: Some(payload.size_id.clone()),
                    size_px: Some(payload.size_px),
                    active_dir: Some(dir.clone()),
                    applied_at: Some(now_unix_secs()),
                },
                original,
            };
            Ok((
                StagedGeneration {
                    store,
                    name: dir.clone(),
                    bytes: encoded,
                    draft: None,
                    files: Vec::new(),
                    previous: previous_files,
                },
                journal,
                ApplyChange {
                    before,
                    after,
                    active: Some(active),
                },
            ))
        },
        install,
    )?;
    let StagedGeneration {
        store,
        draft,
        files,
        previous,
        ..
    } = staged;
    drop((files, draft, previous));
    let _ = store.prune(Some(&dir));
    Ok(())
}

fn restore_or_guard(app_data: &Path, guard: bool) -> Result<bool, String> {
    let (store, journal) = Store::open(app_data)?;
    let before = snapshot()?;
    let Some(active) = journal.target() else {
        if !guard {
            store.verify_unmanaged(&before)?;
        }
        return if guard { Ok(false) } else { store.prune(None) };
    };
    let active_dir = active.state.active_dir.as_deref().unwrap_or_default();
    let generation = store.generation(active_dir)?;
    if guard && generation.can_repair(&before) {
        if before.slots == generation.slots {
            return Ok(false);
        }
        let (_dir, files) = store.pin_generation_files(active_dir)?;
        Generation::load(&files)?;
        let mut after = before.clone();
        after.slots = generation.slots;
        let keep = journal.active.clone();
        journal.commit(
            |journal, published_on_disk| store.save_journal(journal, published_on_disk),
            before,
            after,
            keep,
            install,
        )?;
        return Ok(false);
    }
    let after = generation.restored(&before, active);
    journal.commit(
        |journal, published_on_disk| store.save_journal(journal, published_on_disk),
        before,
        after,
        None,
        install,
    )?;
    store.prune(None)
}

pub(super) fn restore(app: &AppHandle) -> Result<(), String> {
    restore_or_guard(&app_data(app)?, false).map(|_| ())
}

pub(super) fn spawn_guard(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("vibepaw-cursor-guard".into())
        .spawn(move || {
            let Ok(data) = app_data(&app) else { return };
            let check = || {
                if let Err(err) = restore_or_guard(&data, true) {
                    eprintln!("Windows cursor guard: {err}");
                }
                let _ = app.emit("cursor-theme-changed", build_status(&app));
            };
            let Ok(Some(key)) = Key::open(CURSORS, KEY_NOTIFY) else {
                check();
                return;
            };
            let Ok(event) = (unsafe { CreateEventW(None, false, false, PCWSTR::null()) }) else {
                check();
                return;
            };
            let event = unsafe { OwnedHandle::from_raw_handle(event.0) };
            let handle = HANDLE(event.as_raw_handle());
            let watch = || unsafe {
                RegNotifyChangeKeyValue(key.0, true, REG_NOTIFY_CHANGE_LAST_SET, handle, true)
            };
            let mut armed = watch().is_ok();
            check();
            while armed && unsafe { WaitForSingleObject(handle, INFINITE) } == WAIT_OBJECT_0 {
                // Rearm before debouncing so a write racing the ownership check is not lost.
                armed = watch().is_ok();
                // Settings may write all slots and the scheme name in separate operations.
                std::thread::sleep(Duration::from_millis(220));
                check();
            }
        });
}

#[path = "cursor_uninstall_win.rs"]
mod uninstall;

pub(super) use uninstall::uninstall_entry;
