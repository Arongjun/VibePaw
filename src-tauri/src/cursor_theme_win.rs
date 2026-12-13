// SPDX-License-Identifier: GPL-3.0-only

use super::journal::{self, Active, Journal, RawValue, Snapshot};
use super::{
    accept_cursor_theme_id, accessibility_cursor_size_step, build_status,
    clamp_win_cursor_base_size, now_unix_secs, validate_windows_frames, CursorPackPayload,
    PersistedCursorState, CURSOR_SLOTS, CURSOR_THEME_IDS,
};
use fs2::FileExt;
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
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

const CURSORS: PCWSTR = w!("Control Panel\\Cursors");
const SCHEMES: PCWSTR = w!("Control Panel\\Cursors\\Schemes");
const ACCESSIBILITY: PCWSTR = w!("Software\\Microsoft\\Accessibility");
const SCHEME_NAMES: [&str; CURSOR_THEME_IDS.len()] = [
    "VibePaw 水豚噜噜",
    "VibePaw 轻松熊",
    "VibePaw Hello Kitty",
    "VibePaw 乌萨奇",
    "VibePaw 圣诞奶蛙",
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
    root: PathBuf,
    journal: PathBuf,
    _lock: File,
}

impl Store {
    fn open(app_data: &Path) -> Result<(Self, Journal), String> {
        fs::create_dir_all(app_data).map_err(|e| e.to_string())?;
        // A kernel file lock serializes threads and also the separate NSIS process.
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(app_data.join("windows-cursor.lock"))
            .map_err(|e| e.to_string())?;
        FileExt::lock_exclusive(&lock)
            .map_err(|e| format!("Could not lock Windows cursor state: {e}"))?;
        let store = Self {
            root: app_data.join("cursors"),
            journal: app_data.join(JOURNAL),
            _lock: lock,
        };
        let mut journal = Journal::read(&store.journal)?;
        journal.recover(&store.journal, install)?;
        Ok((store, journal))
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
            path,
            index,
            slots,
            scheme: RawValue::wide(csv),
        })
    }

    fn verify_unmanaged(&self, current: &Snapshot) -> Result<(), String> {
        let name_is_ours = current.name.text().is_some_and(|name| {
            SCHEME_NAMES
                .iter()
                .any(|candidate| name.iter().copied().eq(candidate.encode_utf16()))
        });
        let paths_are_ours = current.slots.iter().any(|slot| {
            reference_paths(slot, false)
                .iter()
                .any(|path| path_is_inside(path, &self.root))
        });
        if name_is_ours || paths_are_ours {
            return Err("No complete Windows cursor backup is available. Select your original scheme in Windows before applying VibePaw again.".into());
        }
        Ok(())
    }

    fn prune(&self, keep: Option<&str>) -> Result<bool, String> {
        let mut refs = registry_references()?;
        let saved = Journal::read(&self.journal)?;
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
        if let Ok(entries) = fs::read_dir(&self.root) {
            for entry in entries.flatten() {
                let name = entry.file_name();
                let Some(name) = name.to_str() else { continue };
                if Some(name) == keep || journal::generation_theme(name).is_none() {
                    continue;
                }
                let dir = entry.path();
                if entry
                    .file_type()
                    .is_ok_and(|kind| kind.is_dir() && !kind.is_symlink())
                    && !refs.iter().any(|path| path_is_inside(path, &dir))
                {
                    remove_generation(&dir);
                }
            }
        }
        Ok(refs.iter().any(|path| path_is_inside(path, &self.root)))
    }
}

fn remove_generation(dir: &Path) {
    // Delete only our known files; never recurse through the cache.
    for slot in CURSOR_SLOTS {
        let _ = fs::remove_file(dir.join(slot.ani_filename));
    }
    let _ = fs::remove_dir(dir);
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
    path: PathBuf,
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

    fn load(&self) -> Result<(), String> {
        for slot in CURSOR_SLOTS {
            let path = wide_nul(self.path.join(slot.ani_filename).as_os_str().encode_wide());
            unsafe {
                // LoadCursorFromFileW returns a shared cursor; do not destroy it.
                LoadCursorFromFileW(PCWSTR(path.as_ptr()))
                    .map_err(|e| format!("Windows could not load {}: {e}", slot.ani_filename))?;
            }
        }
        Ok(())
    }

    fn stage(&self, encoded: Vec<Vec<u8>>) -> Result<(), String> {
        fs::create_dir(&self.path).map_err(|e| e.to_string())?;
        let stage = || {
            for (slot, bytes) in CURSOR_SLOTS.iter().zip(encoded) {
                let mut file =
                    File::create(self.path.join(slot.ani_filename)).map_err(|e| e.to_string())?;
                file.write_all(&bytes)
                    .and_then(|()| file.sync_all())
                    .map_err(|e| format!("Could not stage {}: {e}", slot.ani_filename))?;
            }
            self.load()
        };
        let result = stage();
        if result.is_err() {
            remove_generation(&self.path);
        }
        result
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
        .and_then(|dir| Journal::read(&dir.join(JOURNAL)).ok())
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
    let (store, journal) = Store::open(&app_data(app)?)?;
    let generation = store.generation(&dir)?;
    fs::create_dir_all(&store.root).map_err(|e| e.to_string())?;
    generation.stage(encoded)?;
    let before = snapshot()?;
    let mut original = before.clone();
    let mut after = before.clone();
    if let Some(previous) = journal.target() {
        let old = store.generation(previous.state.active_dir.as_deref().unwrap_or_default())?;
        let restored = old.restored(&before, previous);
        original.clone_from(&restored);
        after.schemes = restored.schemes;
    } else {
        store.verify_unmanaged(&before)?;
    }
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
    journal.commit(&store.journal, before, after, Some(active), install)?;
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
    let generation = store.generation(active.state.active_dir.as_deref().unwrap_or_default())?;
    if guard && generation.can_repair(&before) {
        if before.slots == generation.slots {
            return Ok(false);
        }
        generation.load()?;
        let mut after = before.clone();
        after.slots = generation.slots;
        let keep = journal.active.clone();
        journal.commit(&store.journal, before, after, keep, install)?;
        return Ok(false);
    }
    let after = generation.restored(&before, active);
    journal.commit(&store.journal, before, after, None, install)?;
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
