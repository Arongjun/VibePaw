// SPDX-License-Identifier: GPL-3.0-only

use super::cache::{self, Access, Draft, Identity, JournalFs, Pinned, RelativeFs, Segment};
use super::journal::{
    self, Active, ApplyChange, Journal, RawValue, Registry, RegistryInstall, RegistryValue,
    Snapshot, Staging, TransactionError,
};
use super::recovery::{
    self, Baseline, Confirmation, Decision, LegacyBackup, Modern, SlotEvidence, LEGACY_FILES,
    SCHEME_NAMES,
};
use super::{
    accept_cursor_theme_id, accessibility_cursor_size_step, build_status,
    clamp_win_cursor_base_size, now_unix_secs, validate_windows_frames, CursorCode, CursorKind,
    CursorPackPayload, CursorThemeStatus, PersistedCursorState, RecoveryAction, CURSOR_SLOTS,
    CURSOR_THEME_IDS,
};
use sha2::{Digest, Sha256};
use std::cell::{Cell, RefCell};
use std::collections::HashSet;
use std::ffi::OsString;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use windows::core::{w, PCWSTR, PWSTR};
use windows::Win32::Foundation::{
    ERROR_FILE_NOT_FOUND, ERROR_NO_MORE_ITEMS, ERROR_PATH_NOT_FOUND, HANDLE, WAIT_ABANDONED,
    WAIT_OBJECT_0, WIN32_ERROR,
};
use windows::Win32::Globalization::{CompareStringOrdinal, CSTR_EQUAL};
use windows::Win32::System::Environment::ExpandEnvironmentStringsW;
use windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegEnumValueW, RegFlushKey,
    RegNotifyChangeKeyValue, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
    HKEY_CURRENT_USER, KEY_NOTIFY, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_NOTIFY_CHANGE_LAST_SET,
    REG_OPTION_NON_VOLATILE, REG_SAM_FLAGS, REG_VALUE_TYPE,
};
use windows::Win32::System::SystemInformation::{GetSystemDirectoryW, GetSystemWindowsDirectoryW};
use windows::Win32::System::Threading::{
    CreateEventW, CreateMutexW, ReleaseMutex, WaitForSingleObject, INFINITE,
};
use windows::Win32::UI::WindowsAndMessaging::{
    LoadCursorFromFileW, SystemParametersInfoW, SPIF_SENDCHANGE, SPI_SETCURSORS,
    SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
};

#[path = "cursor_cache_win.rs"]
mod cache_win;
use cache_win::{dos_path, reference_identity, volume_path, CursorReference, WindowsFs};

const CURSORS: PCWSTR = w!("Control Panel\\Cursors");
const SCHEMES: PCWSTR = w!("Control Panel\\Cursors\\Schemes");
const ACCESSIBILITY: PCWSTR = w!("Software\\Microsoft\\Accessibility");
const JOURNAL: &str = "windows-cursor-journal.json";
const MAX_JOURNAL_BYTES: u64 = 64 * 1024 * 1024;
const MAX_LEGACY_BYTES: u64 = 64 * 1024;
static CONFIRMATION: Mutex<Option<Confirmation<RecoveryEvidence>>> = Mutex::new(None);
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
        let status = unsafe {
            RegQueryValueExW(
                key.0,
                name_ptr,
                None,
                Some(&mut kind),
                Some(raw.as_mut_ptr()),
                Some(&mut size),
            )
        };
        if is_missing(status) {
            return Ok(RawValue::default());
        }
        status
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

fn install() -> impl FnMut(&Snapshot, &Snapshot, bool) -> Result<(), TransactionError> {
    let mut transaction = RegistryInstall::default();
    move |expected, requested, rollback| {
        transaction.run(&mut WindowsRegistry, expected, requested, rollback, || {
            Ok(())
        })
    }
}

struct WindowsRegistry;

fn registry_location(value: RegistryValue) -> (PCWSTR, &'static str) {
    match value {
        RegistryValue::Slot(i) => (CURSORS, CURSOR_SLOTS[i].win_key),
        RegistryValue::Scheme(i) => (SCHEMES, SCHEME_NAMES[i]),
        RegistryValue::BaseSize => (CURSORS, "CursorBaseSize"),
        RegistryValue::Source => (CURSORS, "Scheme Source"),
        RegistryValue::Name => (CURSORS, ""),
        RegistryValue::AccessibilitySize => (ACCESSIBILITY, "CursorSize"),
    }
}

impl Registry for WindowsRegistry {
    fn snapshot(&mut self) -> Result<Snapshot, String> {
        snapshot()
    }

    fn read(&mut self, value: RegistryValue) -> Result<RawValue, String> {
        let (path, name) = registry_location(value);
        Key::read(Key::open(path, KEY_QUERY_VALUE)?.as_ref(), name)
    }

    fn write(&mut self, value: RegistryValue, raw: &RawValue) -> Result<(), String> {
        // Win32 HKCU has no per-value compare-and-swap. The snapshot and immediate
        // per-value reads reject observable drift; they cannot lock out other writers.
        let (path, name) = registry_location(value);
        Key::for_write(path)?.write(name, raw)
    }

    fn sync(&mut self, reload: bool, rollback: bool) -> Result<(), String> {
        let refresh = if reload {
            reload_cursors(rollback)
        } else {
            Ok(())
        };
        // Retiring an old generation is safe only after HKCU is durable, not just readable.
        let flush = unsafe { RegFlushKey(HKEY_CURRENT_USER) }
            .ok()
            .map_err(|e| format!("Could not flush Windows cursor values: {e}"));
        refresh.and(flush)
    }
}

struct Store {
    chain: Vec<Pinned<File>>,
    app_index: usize,
    app_segment: Segment,
    roaming_segment: Segment,
    root: PathBuf,
    created_app_dir: bool,
    created_cache_dir: bool,
    journal_file: RefCell<Option<Pinned<File>>>,
    _lock: Option<File>,
    _mutex: Option<ProfileMutex>,
}

// Keep the on-disk lock for compatibility with older VibePaw processes.
// The kernel mutex also serializes today's writers when a legacy profile has
// no lock file: checking a stale confirmation must not create that file.
struct ProfileMutex(OwnedHandle);

impl ProfileMutex {
    fn lock(roaming: Identity) -> Result<Self, String> {
        let id = u128::from_le_bytes(roaming.file_id);
        let name = format!("Global\\VibePaw.Cursor.{:016x}.{id:032x}", roaming.volume);
        let wide = wide_nul(name.encode_utf16());
        let mutex = unsafe { CreateMutexW(None, false, PCWSTR(wide.as_ptr())) }
            .map_err(|e| e.to_string())?;
        let owned = unsafe { OwnedHandle::from_raw_handle(mutex.0) };
        match unsafe { WaitForSingleObject(mutex, 5000) } {
            WAIT_OBJECT_0 | WAIT_ABANDONED => Ok(Self(owned)),
            _ => Err("Windows cursor profile is busy".into()),
        }
    }
}

impl Drop for ProfileMutex {
    fn drop(&mut self) {
        let _ = unsafe { ReleaseMutex(HANDLE(self.0.as_raw_handle())) };
    }
}

#[derive(PartialEq, Eq)]
struct FileStamp {
    identity: Identity,
    digest: [u8; 32],
}

struct PinnedBytes {
    file: Pinned<File>,
    bytes: Vec<u8>,
}

fn read_pinned(
    file: &Pinned<File>,
    limit: u64,
    too_large: CursorCode,
) -> Result<Vec<u8>, CursorCode> {
    let mut handle = &file.handle;
    handle.seek(SeekFrom::Start(0)).map_err(storage_error)?;
    let mut bytes = Vec::new();
    handle
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(storage_error)?;
    if bytes.len() as u64 > limit {
        return Err(too_large);
    }
    file.verify(&WindowsFs).map_err(storage_error)?;
    Ok(bytes)
}

impl PinnedBytes {
    fn stamp(&self) -> FileStamp {
        FileStamp {
            identity: self.file.identity(),
            digest: Sha256::digest(&self.bytes).into(),
        }
    }

    fn verify_contents(&self, limit: u64) -> Result<(), CursorCode> {
        if read_pinned(&self.file, limit, CursorCode::StateChanged)? != self.bytes {
            return Err(CursorCode::StateChanged);
        }
        Ok(())
    }
}

#[derive(PartialEq, Eq)]
struct RecoveryEvidence {
    live: [u8; 32],
    roaming: Identity,
    profile: Option<Identity>,
    modern: Option<FileStamp>,
    legacy: [Option<FileStamp>; LEGACY_FILES.len()],
}

type LegacyFiles = [Option<PinnedBytes>; LEGACY_FILES.len()];

struct Plan {
    decision: Decision,
    legacy_after: Option<Snapshot>,
    legacy: LegacyFiles,
    _original_paths: Vec<CursorReference>,
}

impl Store {
    fn inspect(app_data: &Path) -> CursorThemeStatus {
        let inspect = || {
            let store = Self::layout(app_data, None)?;
            let live = snapshot().map_err(|_| CursorCode::RegistryUnavailable)?;
            let modern = store.modern(Access::Read);
            let journal = match &modern {
                Ok(file) => decode(file.as_ref()),
                Err(CursorCode::BackupUnrecognized) => Err(CursorCode::BackupUnrecognized),
                Err(CursorCode::PendingRecovery) => {
                    return Ok(windows_status(
                        Decision::new(CursorKind::Recovering, Some(CursorCode::PendingRecovery)),
                        Default::default(),
                    ));
                }
                Err(code) => return Err(*code),
            };
            let plan = store.plan(&live, journal.as_ref().map_err(|err| *err), false)?;
            if let Ok(Some(file)) = modern {
                if file
                    .file
                    .handle
                    .metadata()
                    .map_err(storage_error)?
                    .permissions()
                    .readonly()
                {
                    return Err(CursorCode::StorageUnavailable);
                }
            }
            let st = journal
                .ok()
                .and_then(|j| j.active)
                .map(|a| a.state)
                .unwrap_or_default();
            Ok(windows_status(plan.decision, st))
        };
        inspect().unwrap_or_else(storage_status)
    }

    fn layout(app_data: &Path, write: Option<bool>) -> Result<Self, CursorCode> {
        let (mut chain, app_segment, roaming_segment) =
            WindowsFs.profile_parent(app_data).map_err(storage_error)?;
        let app_index = chain.len();
        let (_mutex, _lock) = match write {
            Some(create) => {
                let mutex =
                    ProfileMutex::lock(chain.last().unwrap().identity()).map_err(storage_error)?;
                let lock = if create {
                    Some(cache::open_lock(&WindowsFs, &chain).map_err(storage_error)?)
                } else {
                    cache::open_existing_lock(&WindowsFs, &chain).map_err(storage_error)?
                };
                (Some(mutex), lock)
            }
            None => (None, None),
        };
        if let Some(profile) = cache::open_child(
            &WindowsFs,
            chain.last().unwrap(),
            &app_segment,
            true,
            Access::JournalParent { create: false },
            None,
        )
        .map_err(storage_error)?
        {
            chain.push(profile);
            if let Some(root) = cache::open_child(
                &WindowsFs,
                chain.last().unwrap(),
                &Segment::literal("cursors"),
                true,
                Access::Inspect,
                None,
            )
            .map_err(storage_error)?
            {
                chain.push(root);
            }
        }
        Ok(Self {
            chain,
            app_index,
            app_segment,
            roaming_segment,
            root: app_data.join("cursors"),
            created_app_dir: false,
            created_cache_dir: false,
            journal_file: RefCell::new(None),
            _lock,
            _mutex,
        })
    }

    fn open(app_data: &Path, create_lock: bool) -> Result<(Self, Journal), CursorCode> {
        let store = Self::layout(app_data, Some(create_lock))?;
        let mut journal = store.load_writable_journal()?;
        if journal.pending.is_some() {
            journal
                .recover(|journal| store.save_journal(journal, &mut false), install())
                .map_err(|_| CursorCode::PendingRecovery)?;
        }
        Ok((store, journal))
    }

    fn load_writable_journal(&self) -> Result<Journal, CursorCode> {
        let mut file = self.read_file(
            JOURNAL,
            Access::JournalArchive,
            MAX_JOURNAL_BYTES,
            CursorCode::BackupUnrecognized,
        )?;
        if let Some(profile) = self.profile() {
            if let Some((name, id)) = cache::journal_rollover(&WindowsFs, profile)
                .map_err(|_| CursorCode::PendingRecovery)?
            {
                // A distinct destination may belong to a concurrent writer.
                // Neither backup is authoritative enough to discard the other.
                if file.as_ref().is_some_and(|current| {
                    name != cache::journal_rollover_name(current.file.identity())
                }) {
                    return Err(CursorCode::PendingRecovery);
                }
                let old = cache::open_child(
                    &WindowsFs,
                    profile,
                    &name,
                    false,
                    Access::JournalArchive,
                    Some(id),
                )
                .map_err(|_| CursorCode::PendingRecovery)?
                .ok_or(CursorCode::PendingRecovery)?;
                if let Some(current) = &file {
                    decode(Some(current))?;
                    self.confirm_publication(&current.file)?;
                    self.verify_journal_entry(Some(&current.file))
                        .map_err(|_| CursorCode::PendingRecovery)?;
                    // The new file is durable; keep the interrupted checkpoint as an archive.
                    cache::archive_journal(
                        &WindowsFs,
                        profile,
                        &old,
                        &name,
                        &journal_archive_name("interrupted"),
                    )
                    .map_err(|_| CursorCode::PendingRecovery)?;
                } else {
                    let old = PinnedBytes {
                        bytes: read_pinned(
                            &old,
                            MAX_JOURNAL_BYTES,
                            CursorCode::BackupUnrecognized,
                        )?,
                        file: old,
                    };
                    decode(Some(&old))?;
                    cache::archive_journal(
                        &WindowsFs,
                        profile,
                        &old.file,
                        &name,
                        &Segment::literal(JOURNAL),
                    )
                    .map_err(|_| CursorCode::PendingRecovery)?;
                    file = Some(old);
                }
            }
        }
        let journal = decode(file.as_ref())?;
        if let Some(record) = file {
            // Recovery is allowed only after a barrier on the object we decoded.
            self.confirm_publication(&record.file)?;
            self.verify_journal_entry(Some(&record.file))
                .map_err(|_| CursorCode::PendingRecovery)?;
            self.journal_file.replace(Some(record.file));
        }
        Ok(journal)
    }

    fn profile(&self) -> Option<&Pinned<File>> {
        self.chain.get(self.app_index)
    }

    fn read_file(
        &self,
        name: &str,
        access: Access,
        limit: u64,
        too_large: CursorCode,
    ) -> Result<Option<PinnedBytes>, CursorCode> {
        cache::verify_chain(&WindowsFs, &self.chain).map_err(storage_error)?;
        let Some(profile) = self.profile() else {
            return Ok(None);
        };
        let Some(file) = cache::open_child(
            &WindowsFs,
            profile,
            &Segment::literal(name),
            false,
            access,
            None,
        )
        .map_err(storage_error)?
        else {
            return Ok(None);
        };
        let bytes = read_pinned(&file, limit, too_large)?;
        profile.verify(&WindowsFs).map_err(storage_error)?;
        Ok(Some(PinnedBytes { file, bytes }))
    }

    fn modern(&self, access: Access) -> Result<Option<PinnedBytes>, CursorCode> {
        if let Some(profile) = self.profile() {
            if cache::journal_rollover(&WindowsFs, profile)
                .map_err(|_| CursorCode::PendingRecovery)?
                .is_some()
            {
                return Err(CursorCode::PendingRecovery);
            }
        }
        self.read_file(
            JOURNAL,
            access,
            MAX_JOURNAL_BYTES,
            CursorCode::BackupUnrecognized,
        )
    }

    fn confirm_publication(&self, file: &Pinned<File>) -> Result<(), CursorCode> {
        WindowsFs
            .flush_published_journal(&file.handle)
            .map_err(storage_error)?;
        file.verify(&WindowsFs).map_err(storage_error)?;
        cache::verify_chain(&WindowsFs, &self.chain).map_err(storage_error)
    }

    fn archive_confirmed(&self, source: &PinnedBytes, category: &str) -> Result<(), CursorCode> {
        let profile = self.profile().ok_or(CursorCode::StateChanged)?;
        cache::verify_chain(&WindowsFs, &self.chain).map_err(storage_error)?;
        source.verify_contents(MAX_JOURNAL_BYTES)?;
        self.verify_journal_entry(Some(&source.file))
            .map_err(|_| CursorCode::StateChanged)?;
        cache::archive_journal(
            &WindowsFs,
            profile,
            &source.file,
            &Segment::literal(JOURNAL),
            &journal_archive_name(category),
        )
        .map_err(storage_error)
    }

    fn read_legacy(&self) -> Result<LegacyFiles, CursorCode> {
        let mut files: LegacyFiles = Default::default();
        for (file, name) in files.iter_mut().zip(LEGACY_FILES) {
            *file = self.read_file(
                name,
                Access::Read,
                MAX_LEGACY_BYTES,
                CursorCode::StorageUnavailable,
            )?;
        }
        Ok(files)
    }

    fn evidence(
        &self,
        live: &Snapshot,
        modern: Option<&PinnedBytes>,
        legacy: &LegacyFiles,
    ) -> Result<RecoveryEvidence, CursorCode> {
        let live = serde_json::to_vec(live).map_err(|_| CursorCode::RegistryUnavailable)?;
        Ok(RecoveryEvidence {
            live: Sha256::digest(live).into(),
            roaming: self.chain[self.app_index - 1].identity(),
            profile: self.profile().map(Pinned::identity),
            modern: modern.map(PinnedBytes::stamp),
            legacy: legacy
                .each_ref()
                .map(|file| file.as_ref().map(PinnedBytes::stamp)),
        })
    }

    fn verify_recovery_files(
        &self,
        modern: Option<&Pinned<File>>,
        legacy: &LegacyFiles,
    ) -> Result<(), CursorCode> {
        cache::verify_chain(&WindowsFs, &self.chain).map_err(storage_error)?;
        let Some(profile) = self.profile() else {
            return if cache::open_child(
                &WindowsFs,
                self.chain.last().unwrap(),
                &self.app_segment,
                true,
                Access::JournalParent { create: false },
                None,
            )
            .map_err(storage_error)?
            .is_some()
            {
                Err(CursorCode::StateChanged)
            } else {
                Ok(())
            };
        };
        for (record, name) in std::iter::once(modern)
            .chain(
                legacy
                    .iter()
                    .map(|file| file.as_ref().map(|file| &file.file)),
            )
            .zip(std::iter::once(JOURNAL).chain(LEGACY_FILES))
        {
            let found = cache::open_child(
                &WindowsFs,
                profile,
                &Segment::literal(name),
                false,
                Access::VerifyEntry,
                None,
            )
            .map_err(storage_error)?;
            if found.as_ref().map(Pinned::identity) != record.map(Pinned::identity) {
                return Err(CursorCode::StateChanged);
            }
            if let Some(record) = record {
                record.verify(&WindowsFs).map_err(storage_error)?;
            }
        }
        Ok(())
    }

    fn check_writable(&self) -> Result<(), CursorCode> {
        let (parent, name, child, new_dir) = if let Some(profile) = self.profile() {
            (
                &self.chain[self.app_index - 1],
                &self.app_segment,
                profile,
                false,
            )
        } else {
            (
                &self.chain[self.app_index - 2],
                &self.roaming_segment,
                &self.chain[self.app_index - 1],
                true,
            )
        };
        cache::open_child(
            &WindowsFs,
            parent,
            name,
            true,
            Access::CheckWritable { new_dir },
            Some(child.identity().file_id),
        )
        .map_err(storage_error)?;
        Ok(())
    }

    fn discard_unpublished_journals(&self) -> Result<(), String> {
        if let Some(profile) = self.profile() {
            cache::discard_unpublished_journals(&WindowsFs, profile)?;
        }
        Ok(())
    }

    fn save_journal(&self, journal: &Journal, published_on_disk: &mut bool) -> Result<(), String> {
        cache::verify_chain(&WindowsFs, &self.chain)?;
        let profile = self
            .chain
            .get(self.app_index)
            .ok_or("Missing verified cursor journal directory")?;
        let target = Segment::literal(JOURNAL);
        let mut current = self.journal_file.borrow_mut();
        self.verify_journal_entry(current.as_ref())?;
        let file = journal.publish(
            &WindowsFs,
            profile,
            &target,
            current.as_ref(),
            published_on_disk,
        )?;
        *current = Some(file);
        Ok(())
    }

    fn verify_journal_entry(&self, expected: Option<&Pinned<File>>) -> Result<(), String> {
        let actual = if let Some(profile) = self.profile() {
            cache::open_child(
                &WindowsFs,
                profile,
                &Segment::literal(JOURNAL),
                false,
                Access::VerifyEntry,
                None,
            )?
            .map(|file| file.identity())
        } else {
            None
        };
        if actual != expected.map(Pinned::identity) {
            return Err(
                "Cursor journal publication conflict: current file identity changed".into(),
            );
        }
        if let Some(file) = expected {
            file.verify(&WindowsFs)?;
        }
        Ok(())
    }

    fn cache_exists(&self) -> bool {
        self.chain.len() == self.app_index + 2
    }

    fn create_profile_if_missing(&mut self) -> Result<(), String> {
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
        Ok(())
    }

    fn create_cache_if_missing(&mut self) -> Result<(), String> {
        self.create_profile_if_missing()?;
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

    fn prune(&self, keep: Option<&str>) -> Result<bool, String> {
        let mut refs = registry_references()?;
        let file = self.journal_file.borrow();
        self.verify_journal_entry(file.as_ref())?;
        let saved = match file.as_ref() {
            Some(file) => Journal::decode(
                &read_pinned(file, MAX_JOURNAL_BYTES, CursorCode::BackupUnrecognized)
                    .map_err(|_| "Could not read pinned cursor backup references")?,
            )?,
            None => Journal::default(),
        };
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
        let old = self
            .read_file(
                LEGACY_FILES[0],
                Access::Read,
                MAX_LEGACY_BYTES,
                CursorCode::StorageUnavailable,
            )
            .map_err(|_| "Could not check legacy cursor references")?;
        let mut legacy_refs = Vec::new();
        let mut legacy_pins = Vec::new();
        if let Some(old) = &old {
            let paths = recovery::legacy_paths(&old.bytes)
                .ok_or("Could not verify legacy cursor references")?;
            let windows = windows_dir(false).map_err(|_| "Could not verify Windows path")?;
            for (slot, path) in paths {
                if slot.is_empty() || path.is_empty() {
                    continue;
                }
                let path = recovery::legacy_absolute(&path, &windows)
                    .ok_or("Unverified legacy cursor path")?;
                if let Some(resolved) = WindowsFs.resolve_local_cursor(&path)? {
                    legacy_refs.push(PathBuf::from(&resolved.path));
                    legacy_pins.push(resolved);
                } else {
                    legacy_refs.push(PathBuf::from(path));
                }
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
                let generation = self.root.join(name);
                Some(name) == keep
                    || refs.iter().any(|path| path_is_inside(path, &generation))
                    || generation.to_str().is_some_and(|dir| {
                        legacy_refs
                            .iter()
                            .any(|path| path.to_str().is_some_and(|path| under(path, dir)))
                    })
            })?;
        }
        Ok(retained_by_id
            || self.has_preserved_backups(old.is_some())?
            || refs.iter().any(|path| path_is_inside(path, &self.root))
            || self.root.to_str().is_some_and(|root| {
                legacy_refs
                    .iter()
                    .any(|path| path.to_str().is_some_and(|path| under(path, root)))
            }))
    }

    fn has_preserved_backups(&self, has_legacy_slots: bool) -> Result<bool, String> {
        let Some(profile) = self.profile() else {
            return Ok(false);
        };
        if has_legacy_slots {
            return Ok(true);
        }
        profile.verify(&WindowsFs)?;
        Ok(WindowsFs.entries(&profile.handle)?.iter().any(|entry| {
            let name = String::from_utf16_lossy(&entry.name).to_ascii_lowercase();
            LEGACY_FILES.contains(&name.as_str())
                || name.starts_with("windows-cursor-journal.damaged-")
                || name.starts_with("windows-cursor-journal.previous-")
        }))
    }
}

fn decode(file: Option<&PinnedBytes>) -> Result<Journal, CursorCode> {
    let Some(file) = file else {
        return Ok(Journal::default());
    };
    Journal::decode(&file.bytes).map_err(|_| {
        if Journal::known_version(&file.bytes) {
            CursorCode::BackupDamaged
        } else {
            CursorCode::BackupUnrecognized
        }
    })
}

fn storage_error<E>(_: E) -> CursorCode {
    CursorCode::StorageUnavailable
}

fn transaction_error(error: TransactionError) -> CursorCode {
    match error {
        TransactionError::Conflict(_) | TransactionError::Rejected(_) => CursorCode::StateChanged,
        TransactionError::Failed(_) => CursorCode::OperationFailed,
    }
}

fn journal_archive_name(category: &str) -> Segment {
    Segment::literal(&format!(
        "windows-cursor-journal.{category}-{}.json",
        uuid::Uuid::new_v4().simple()
    ))
}

fn storage_status(code: CursorCode) -> CursorThemeStatus {
    windows_status(
        Decision::new(CursorKind::StorageUnavailable, Some(code)),
        Default::default(),
    )
}

fn windows_status(decision: Decision, active: PersistedCursorState) -> CursorThemeStatus {
    let state = if decision.kind == CursorKind::Managed {
        active
    } else {
        Default::default()
    };
    let mut status = CursorThemeStatus::new(decision.kind, state);
    status.can_apply = decision.can_apply;
    status.can_restore_original = decision.can_restore_original;
    status.code = decision.code;
    status.recovery_actions = vec![RecoveryAction::OpenWindowsSettings, RecoveryAction::Recheck];
    status.recovery_actions.extend(decision.action);
    status
}

fn ordinal(a: &str, b: &str) -> bool {
    let a: Vec<_> = a.encode_utf16().collect();
    let b: Vec<_> = b.encode_utf16().collect();
    unsafe { CompareStringOrdinal(&a, &b, true) == CSTR_EQUAL }
}

fn under(path: &str, parent: &str) -> bool {
    let mut components = path.split('\\');
    parent
        .split('\\')
        .all(|segment| components.next().is_some_and(|p| ordinal(p, segment)))
        && components.next().is_some()
}

fn windows_dir(system: bool) -> Result<String, CursorCode> {
    let mut path = [0u16; 260];
    let count = unsafe {
        if system {
            GetSystemDirectoryW(Some(&mut path))
        } else {
            GetSystemWindowsDirectoryW(Some(&mut path))
        }
    } as usize;
    if count == 0 || count >= path.len() {
        return Err(CursorCode::SettingsUnavailable);
    }
    String::from_utf16(&path[..count])
        .ok()
        .and_then(|path| recovery::local_path(&path))
        .ok_or(CursorCode::SettingsUnavailable)
}

fn expand(units: &[u16]) -> Option<Vec<u16>> {
    let input = wide_nul(units.iter().copied());
    let input = PCWSTR(input.as_ptr());
    let size = unsafe { ExpandEnvironmentStringsW(input, None) } as usize;
    if !(1..=32768).contains(&size) {
        return None;
    }
    let mut output = vec![0; size];
    let got = unsafe { ExpandEnvironmentStringsW(input, Some(&mut output)) } as usize;
    if !(1..=size).contains(&got) {
        return None;
    }
    output.truncate(got - 1);
    Some(output)
}

struct Paths {
    cache: String,
    windows: String,
    system_cursors: String,
}

impl Paths {
    fn new(store: &Store) -> Result<Self, CursorCode> {
        let roaming = &store.chain[store.app_index - 1].handle;
        let cache = if store.cache_exists() {
            dos_path(&store.chain.last().unwrap().handle).map_err(storage_error)?
        } else if let Some(profile) = store.profile() {
            format!(
                "{}\\cursors",
                dos_path(&profile.handle).map_err(storage_error)?
            )
        } else {
            format!(
                "{}\\com.arong.vibepaw\\cursors",
                dos_path(roaming).map_err(storage_error)?
            )
        };
        let windows = windows_dir(false).map_err(storage_error)?;
        let system_cursors = format!("{windows}\\Cursors");
        Ok(Self {
            cache,
            windows,
            system_cursors,
        })
    }

    fn system_file(&self, path: &str) -> bool {
        path.rsplit_once('\\').is_some_and(|(dir, name)| {
            ordinal(dir, &self.system_cursors) && recovery::cursor_file(name)
        })
    }

    fn owned_dir(&self, path: &str, slot: usize) -> Option<String> {
        let (dir, file) = path.rsplit_once('\\')?;
        let (root, dir) = dir.rsplit_once('\\')?;
        let dir = dir.to_ascii_lowercase();
        (ordinal(root, &self.cache)
            && file.eq_ignore_ascii_case(CURSOR_SLOTS[slot].ani_filename)
            && recovery::owned_dir(&dir))
        .then_some(dir)
    }

    fn slot(&self, slot: usize, value: &RawValue) -> SlotEvidence {
        use SlotEvidence::*;
        if !value.present {
            return Empty;
        }
        let Some(text) = value.evidence_text() else {
            return Uncertain;
        };
        if text.is_empty() {
            return Empty;
        }
        let expanded = if text.contains('%') {
            expand(&text.encode_utf16().collect::<Vec<_>>())
                .and_then(|wide| String::from_utf16(&wide).ok())
        } else if recovery::bare_cursor(&text) {
            Some(format!("{}\\{text}", self.system_cursors))
        } else {
            Some(text)
        };
        let Some(path) = expanded.as_deref().and_then(recovery::local_path) else {
            return Uncertain;
        };
        let (path, exists) = match WindowsFs.resolve_local_cursor(&path) {
            Ok(Some(resolved)) if resolved.single_link || self.system_file(&resolved.path) => {
                (resolved.path, true)
            }
            Ok(None) => (path, false),
            _ => return Uncertain,
        };
        if let Some(dir) = self.owned_dir(&path, slot) {
            // A real 8.3 alias must resolve via handles, not by guessing its long name.
            return Owned(dir);
        }
        if under(&path, &self.cache)
            || (!exists && path.contains('~'))
            || path
                .to_ascii_lowercase()
                .contains("\\com.arong.vibepaw\\cursors\\")
        {
            return Uncertain;
        }
        recovery::external_slot(slot, &path, &self.system_cursors, exists, ordinal)
    }

    fn live(&self, live: &Snapshot) -> (Baseline, [SlotEvidence; CURSOR_SLOTS.len()]) {
        let slots = std::array::from_fn(|i| self.slot(i, &live.slots[i]));
        let name = live.name.evidence_text();
        let named_theme = name
            .as_ref()
            .and_then(|name| SCHEME_NAMES.iter().position(|known| ordinal(name, known)));
        let external =
            live.name.present && named_theme.is_none() && !name.is_some_and(|name| name.is_empty());
        let baseline = recovery::baseline(&slots, named_theme.is_some(), external);
        if let (Baseline::Residue(dir), Some(index)) = (&baseline, named_theme) {
            let theme = CURSOR_THEME_IDS[index];
            let definition = &live.schemes[index];
            if journal::generation_theme(dir).or_else(|| recovery::legacy_theme(dir)) != Some(theme)
                || live.source != RawValue::dword(1)
                || (definition.present && !self.app_scheme(definition, theme, Some(dir)))
            {
                return (Baseline::Conflict, slots);
            }
        }
        (baseline, slots)
    }

    fn app_scheme(&self, value: &RawValue, theme: &str, exact_dir: Option<&str>) -> bool {
        let Some(csv) = value.evidence_text() else {
            return false;
        };
        let mut parts = csv.split(',');
        let mut seen = None;
        for i in 0..CURSOR_SLOTS.len() {
            let Some(path) = parts.next().and_then(recovery::local_path) else {
                return false;
            };
            let SlotEvidence::Owned(dir) = self.slot(i, &RawValue::expanded(&path)) else {
                return false;
            };
            if exact_dir.is_some_and(|exact| exact != dir)
                || journal::generation_theme(&dir).or_else(|| recovery::legacy_theme(&dir))
                    != Some(theme)
                || seen.as_ref().is_some_and(|seen| seen != &dir)
            {
                return false;
            }
            seen = Some(dir);
        }
        parts.next().is_none()
    }

    fn legacy_original(&self, text: &str) -> Option<CursorReference> {
        let path = recovery::legacy_absolute(text, &self.windows)?;
        // The old JSON is not evidence that an arbitrary cursor file was ever
        // loaded. Named third-party schemes should be selected in Windows.
        if !self.system_file(&path) {
            return None;
        }
        WindowsFs
            .resolve_local_cursor(&path)
            .ok()
            .flatten()
            .filter(|pinned| ordinal(&path, &pinned.path) && self.system_file(&pinned.path))
    }
}

impl Store {
    fn plan(
        &self,
        live: &Snapshot,
        journal: Result<&Journal, CursorCode>,
        bind_all: bool,
    ) -> Result<Plan, CursorCode> {
        let paths = Paths::new(self)?;
        let (baseline, slots) = paths.live(live);
        let modern = match journal {
            Ok(journal) if journal.pending.is_some() => Modern::Pending,
            Ok(journal) => match journal.target() {
                None => Modern::Inactive,
                Some(active) => {
                    let dir = active
                        .state
                        .active_dir
                        .as_deref()
                        .expect("validated generation");
                    let generation = self.generation(dir).map_err(storage_error)?;
                    let owned = generation.can_repair(live, &slots);
                    let can_apply = owned
                        && self.pin_generation_files(dir).is_ok()
                        && paths.live(&active.original).0 == Baseline::External;
                    Modern::Active { owned, can_apply }
                }
            },
            Err(code) => Modern::Damaged {
                known_version: code == CursorCode::BackupDamaged,
            },
        };
        let mut legacy_after = None;
        let mut originals = Vec::new();
        let mut legacy = Default::default();
        let is_residue = matches!(
            (&modern, &baseline),
            (Modern::Inactive, Baseline::Residue(_))
        );
        let archive = matches!(
            (&modern, &baseline),
            (
                Modern::Damaged {
                    known_version: true
                },
                Baseline::External
            )
        );
        if bind_all || is_residue || archive {
            legacy = self.read_legacy()?;
        }
        if let (true, Baseline::Residue(dir)) = (is_residue, &baseline) {
            let [paths_file, meta, state] = legacy
                .each_ref()
                .map(|f| f.as_ref().map(|f| f.bytes.as_slice()));
            if let (Some(paths_file), Some(state)) = (paths_file, state) {
                legacy_after = LegacyBackup::parse(paths_file, meta, state).and_then(|backup| {
                    backup.plan(
                        live,
                        dir,
                        &slots,
                        |value, dir| {
                            paths.app_scheme(value, recovery::legacy_theme(dir).unwrap(), Some(dir))
                        },
                        |text| {
                            let path = paths.legacy_original(text)?;
                            let absolute = path.path.clone();
                            originals.push(path);
                            Some(absolute)
                        },
                    )
                });
            }
        }
        let decision = recovery::decide(
            modern,
            &baseline,
            legacy_after.is_some(),
            legacy.iter().any(Option::is_some),
        );
        if decision.can_apply || decision.can_restore_original || decision.action.is_some() {
            self.check_writable()?;
        }
        Ok(Plan {
            decision,
            legacy_after,
            legacy,
            _original_paths: originals,
        })
    }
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
            if let Some(expanded) = expand(units) {
                paths.push(PathBuf::from(OsString::from_wide(&expanded)));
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

    fn can_repair(
        &self,
        snapshot: &Snapshot,
        evidence: &[SlotEvidence; CURSOR_SLOTS.len()],
    ) -> bool {
        snapshot.owns_scheme(self.index, self.name(), &self.scheme)
            && snapshot.slots.iter().zip(&self.slots).zip(evidence).all(
                |((actual, expected), evidence)| {
                    !actual.present
                        || actual.text() == expected.text()
                            && matches!(evidence, SlotEvidence::Owned(_))
                        || matches!(
                            evidence,
                            SlotEvidence::Empty | SlotEvidence::WindowsFallback
                        )
                },
            )
    }

    fn restored(&self, current: &Snapshot, active: &Active, owned: bool) -> Snapshot {
        let sizes = owned.then(|| {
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
        self.store.discard_unpublished_journals()?;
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

fn app_data(app: &AppHandle) -> Result<PathBuf, CursorCode> {
    app.path().app_data_dir().map_err(storage_error)
}

pub(super) fn status(app: &AppHandle) -> CursorThemeStatus {
    app_data(app)
        .map(|dir| Store::inspect(&dir))
        .unwrap_or_else(storage_status)
}

pub(super) fn apply(app: &AppHandle, payload: &CursorPackPayload) -> Result<(), CursorCode> {
    let theme = accept_cursor_theme_id(&payload.pack_id).map_err(|_| CursorCode::InvalidPack)?;
    let encoded = validate_windows_frames(payload).map_err(|_| CursorCode::InvalidPack)?;
    let base_size = clamp_win_cursor_base_size(payload.size_px);
    let bitmap = payload.bitmap_px.unwrap_or(payload.size_px);
    let dpr = payload
        .bitmap_dpr
        .unwrap_or_else(|| f64::from(bitmap) / f64::from(payload.size_px.max(1)));
    if !dpr.is_finite() || payload.bitmap_dpr.is_some() && !(1.0..=2.0).contains(&dpr) {
        return Err(CursorCode::InvalidPack);
    }
    let dir = journal::generation_name(
        theme,
        base_size,
        (dpr.clamp(1.0, 2.0) * 1000.0).round() as u32,
        bitmap,
        &uuid::Uuid::new_v4().simple().to_string(),
    );
    let (store, journal) = Store::open(&app_data(app)?, true)?;
    let before = snapshot().map_err(|_| CursorCode::RegistryUnavailable)?;
    let decision = store.plan(&before, Ok(&journal), false)?.decision;
    if !decision.can_apply {
        return Err(decision.code.unwrap_or(CursorCode::ActionUnavailable));
    }
    let owned = decision.kind == CursorKind::Managed;
    let mut previous_files = None;
    let original = if let Some(previous) = journal.target() {
        let old_dir = previous
            .state
            .active_dir
            .as_deref()
            .expect("validated generation");
        let old = store.generation(old_dir).map_err(storage_error)?;
        if owned {
            previous_files = Some(
                store
                    .pin_generation_files(old_dir)
                    .map_err(|_| CursorCode::CacheUnavailable)?,
            );
        }
        old.restored(&before, previous, owned)
    } else {
        before.clone()
    };
    let generation = store.generation(&dir).map_err(storage_error)?;
    let name_value = &original.schemes[generation.index];
    if name_value.present && !Paths::new(&store)?.app_scheme(name_value, theme, None) {
        return Err(CursorCode::SchemeNameInUse);
    }
    let mut after = original.clone();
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
    let staged = journal::apply_staged(
        || {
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
        install(),
    )
    .map_err(transaction_error)?;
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

fn restore_or_guard(app_data: &Path, guard: bool) -> Result<bool, CursorCode> {
    let (store, journal) = Store::open(app_data, !guard)?;
    if guard && journal.target().is_none() {
        return Ok(false);
    }
    let before = snapshot().map_err(|_| CursorCode::RegistryUnavailable)?;
    restore_live(&store, journal, before, guard, install())
}

fn restore_live(
    store: &Store,
    journal: Journal,
    before: Snapshot,
    guard: bool,
    install: impl FnMut(&Snapshot, &Snapshot, bool) -> Result<(), TransactionError>,
) -> Result<bool, CursorCode> {
    let decision = store.plan(&before, Ok(&journal), false)?.decision;
    if !matches!(decision.kind, CursorKind::Managed | CursorKind::External) {
        // A failed ownership check is not proof that the app's scheme was
        // retired. Keep the entire valid backup, including its cache references.
        return if guard {
            Ok(false)
        } else {
            Err(decision.code.unwrap_or(CursorCode::ActionUnavailable))
        };
    }
    let Some(active) = journal.target() else {
        return store.prune(None).map_err(storage_error);
    };
    let active_dir = active
        .state
        .active_dir
        .as_deref()
        .expect("validated generation");
    let generation = store.generation(active_dir).map_err(storage_error)?;
    let owned = decision.kind == CursorKind::Managed;
    if guard && owned {
        if before.slots == generation.slots {
            return Ok(false);
        }
        let (_dir, files) = store
            .pin_generation_files(active_dir)
            .map_err(|_| CursorCode::CacheUnavailable)?;
        Generation::load(&files).map_err(|_| CursorCode::CacheUnavailable)?;
        let mut after = before.clone();
        after.slots = generation.slots;
        let keep = journal.active.clone();
        journal
            .commit(
                |journal, published_on_disk| store.save_journal(journal, published_on_disk),
                before,
                after,
                keep,
                install,
            )
            .map_err(transaction_error)?;
        return Ok(false);
    }
    let after = generation.restored(&before, active, owned);
    journal
        .commit(
            |journal, published_on_disk| store.save_journal(journal, published_on_disk),
            before,
            after,
            None,
            install,
        )
        .map_err(transaction_error)?;
    // A completed cursor restore stays successful when cleanup is unavailable.
    // The uninstaller must retain the profile in that case.
    Ok(store.prune(None).unwrap_or(true))
}

pub(super) fn restore(app: &AppHandle) -> Result<(), CursorCode> {
    restore_or_guard(&app_data(app)?, false).map(|_| ())
}

fn confirmation_access(action: RecoveryAction) -> Result<Access, CursorCode> {
    match action {
        RecoveryAction::ArchiveDamaged
        | RecoveryAction::ResetBuiltIn
        | RecoveryAction::RestoreLegacy => Ok(Access::JournalArchive),
        _ => Err(CursorCode::ActionUnavailable),
    }
}

pub(super) fn prepare_recovery(
    app: &AppHandle,
    action: RecoveryAction,
) -> Result<String, CursorCode> {
    let access = confirmation_access(action)?;
    let store = Store::layout(&app_data(app)?, None)?;
    let live = snapshot().map_err(|_| CursorCode::RegistryUnavailable)?;
    let modern = store.modern(access)?;
    let journal = decode(modern.as_ref());
    let plan = store.plan(&live, journal.as_ref().map_err(|err| *err), true)?;
    plan.decision.require_action(action)?;
    store.verify_recovery_files(modern.as_ref().map(|file| &file.file), &plan.legacy)?;
    if snapshot().map_err(|_| CursorCode::RegistryUnavailable)? != live {
        return Err(CursorCode::StateChanged);
    }
    let grant = Confirmation::issue(
        action,
        Instant::now(),
        store.evidence(&live, modern.as_ref(), &plan.legacy)?,
    );
    let token = grant.token().to_owned();
    *CONFIRMATION
        .lock()
        .map_err(|_| CursorCode::OperationFailed)? = Some(grant);
    Ok(token)
}

pub(super) fn commit_recovery(app: &AppHandle, label: &str, token: &str) -> Result<(), CursorCode> {
    let grant = Confirmation::consume(
        &mut *CONFIRMATION
            .lock()
            .map_err(|_| CursorCode::OperationFailed)?,
        label,
        token,
    )?;
    grant.check_expiry(Instant::now())?;
    let action = grant.action();
    let mut store = Store::layout(&app_data(app)?, Some(false))?;
    let live = snapshot().map_err(|_| CursorCode::RegistryUnavailable)?;
    let modern = store.modern(confirmation_access(action)?)?;
    let journal = decode(modern.as_ref());
    let plan = store.plan(&live, journal.as_ref().map_err(|err| *err), true)?;
    grant.verify(
        Instant::now(),
        &store.evidence(&live, modern.as_ref(), &plan.legacy)?,
    )?;
    plan.decision
        .require_action(action)
        .map_err(|_| CursorCode::StateChanged)?;
    store.verify_recovery_files(modern.as_ref().map(|file| &file.file), &plan.legacy)?;
    if snapshot().map_err(|_| CursorCode::RegistryUnavailable)? != live {
        return Err(CursorCode::StateChanged);
    }
    grant.check_expiry(Instant::now())?;
    if action == RecoveryAction::ArchiveDamaged {
        let source = modern.as_ref().ok_or(CursorCode::StateChanged)?;
        store.archive_confirmed(source, "damaged")?;
        // The replacement is create-only, even if another writer restored the
        // original filename while the archive's flush was in flight.
        return store
            .save_journal(&Journal::default(), &mut false)
            .map_err(storage_error);
    }
    let journal = journal?;
    let after = match action {
        RecoveryAction::RestoreLegacy => plan.legacy_after.ok_or(CursorCode::StateChanged)?,
        RecoveryAction::ResetBuiltIn => recovery::built_in(&live),
        _ => return Err(CursorCode::ActionUnavailable),
    };
    store.create_profile_if_missing().map_err(storage_error)?;
    store.verify_recovery_files(modern.as_ref().map(|file| &file.file), &plan.legacy)?;
    if snapshot().map_err(|_| CursorCode::RegistryUnavailable)? != live {
        return Err(CursorCode::StateChanged);
    }
    if let Some(file) = &modern {
        // A confirmed reset/migration can only have bound a settled journal
        // without an original. Move that exact object out of the way instead
        // of replacing a pathname that could now point to a different backup.
        store.archive_confirmed(file, "previous")?;
        store.verify_recovery_files(None, &plan.legacy)?;
    }
    let state_error = Cell::new(None);
    let mut install = RegistryInstall::default();
    journal
        .commit(
            |journal, published| store.save_journal(journal, published),
            live,
            after,
            None,
            |expected, target, rollback| {
                if !rollback {
                    let result = (|| {
                        let file = store.journal_file.borrow();
                        let pending = file.as_ref().ok_or(CursorCode::StateChanged)?;
                        store.verify_recovery_files(Some(pending), &plan.legacy)?;
                        if let Some(previous) = &modern {
                            previous.verify_contents(MAX_JOURNAL_BYTES)?;
                        }
                        for legacy in plan.legacy.iter().flatten() {
                            legacy.verify_contents(MAX_LEGACY_BYTES)?;
                        }
                        let bytes = read_pinned(
                            pending,
                            MAX_JOURNAL_BYTES,
                            CursorCode::BackupUnrecognized,
                        )?;
                        if !Journal::decode(&bytes)
                            .map_err(|_| CursorCode::StateChanged)?
                            .is_confirmed_recovery(expected, target)
                        {
                            return Err(CursorCode::StateChanged);
                        }
                        grant.check_expiry(Instant::now())
                    })();
                    if let Err(code) = result {
                        state_error.set(Some(code));
                        return Err(TransactionError::Rejected(
                            "Cursor recovery evidence changed before install".into(),
                        ));
                    }
                }
                install.run(&mut WindowsRegistry, expected, target, rollback, || {
                    grant.check_expiry(Instant::now()).map_err(|code| {
                        state_error.set(Some(code));
                        TransactionError::Rejected(
                            "Cursor recovery confirmation expired before the first write".into(),
                        )
                    })
                })
            },
        )
        .map_err(|error| {
            state_error
                .get()
                .unwrap_or_else(|| transaction_error(error))
        })?;
    // The compatibility snapshot is never an Active.original. A later apply
    // captures raw values from HKCU again, after the system reload and flush.
    snapshot().map_err(|_| CursorCode::RegistryUnavailable)?;
    Ok(())
}

pub(super) fn open_settings() -> Result<(), CursorCode> {
    let system = PathBuf::from(windows_dir(true)?);
    let mut applet = system.join("main.cpl").into_os_string();
    applet.push(",,1");
    std::process::Command::new(system.join("control.exe"))
        .current_dir(&system)
        .arg(applet)
        .spawn()
        .map(|_| ())
        .map_err(|_| CursorCode::SettingsUnavailable)
}

pub(super) fn spawn_guard(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("vibepaw-cursor-guard".into())
        .spawn(move || {
            let Ok(data) = app_data(&app) else { return };
            let check = || {
                if let Err(err) = restore_or_guard(&data, true) {
                    eprintln!("Windows cursor guard: {err:?}");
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

#[cfg(test)]
mod tests {
    use super::*;

    fn isolated_app() -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let roaming = tmp.path().canonicalize().unwrap();
        let roaming = PathBuf::from(roaming.to_str().unwrap().trim_start_matches(r"\\?\"));
        let app = roaming.join("com.arong.vibepaw");
        (tmp, app)
    }

    #[test]
    fn guard_keeps_valid_active_backup_when_live_slots_are_no_longer_repairable() {
        let (_tmp, app) = isolated_app();
        let mut store = Store::layout(&app, Some(false)).unwrap();
        store.create_profile_if_missing().unwrap();
        let dir = journal::generation_name("capybara", 48, 1000, 48, &"a".repeat(32));
        let mut before = Snapshot::default();
        let generation = store.generation(&dir).unwrap();
        before.slots[16].clone_from(&generation.slots[16]);
        // A live slot survives but the selected name, source, and scheme registration do not.
        let journal = Journal {
            active: Some(Active {
                state: PersistedCursorState {
                    active: true,
                    pack_id: Some("capybara".into()),
                    pack_name: Some("Capybara".into()),
                    size_id: Some("sm".into()),
                    size_px: Some(48),
                    active_dir: Some(dir),
                    applied_at: Some(1),
                },
                original: Snapshot::default(),
            }),
            pending: None,
        };
        store.save_journal(&journal, &mut false).unwrap();
        let file = app.join(JOURNAL);
        let bytes = std::fs::read(&file).unwrap();
        assert_eq!(
            store
                .plan(&before, Ok(&journal), false)
                .unwrap()
                .decision
                .kind,
            CursorKind::OwnershipConflict
        );
        assert!(!restore_live(&store, journal, before, true, |_, _, _| {
            panic!("guard must not touch HKCU while it cannot prove ownership")
        })
        .unwrap());
        assert_eq!(std::fs::read(file).unwrap(), bytes);
    }

    #[test]
    fn binding_changes_for_registry_content_file_content_identity_and_presence() {
        let (_tmp, app) = isolated_app();
        let mut store = Store::layout(&app, Some(false)).unwrap();
        let before = Snapshot::default();
        let missing = store.evidence(&before, None, &Default::default()).unwrap();
        assert!(!app.exists());
        assert!(!app.parent().unwrap().join(cache::PROFILE_LOCK).exists());
        store.create_profile_if_missing().unwrap();
        assert!(store.evidence(&before, None, &Default::default()).unwrap() != missing);
        let path = app.join(LEGACY_FILES[0]);
        std::fs::write(&path, b"one").unwrap();
        let files = store.read_legacy().unwrap();
        let seed = store.evidence(&before, None, &files).unwrap();
        let mut live = before.clone();
        live.base_size = RawValue::dword(48);
        assert!(store.evidence(&live, None, &files).unwrap() != seed);
        drop(files);
        std::fs::write(&path, b"two").unwrap();
        assert!(
            store
                .evidence(&before, None, &store.read_legacy().unwrap())
                .unwrap()
                != seed
        );
        std::fs::rename(&path, app.join("kept.json")).unwrap();
        std::fs::write(&path, b"one").unwrap();
        assert!(
            store
                .evidence(&before, None, &store.read_legacy().unwrap())
                .unwrap()
                != seed
        );
        assert!(store.evidence(&before, None, &Default::default()).unwrap() != seed);
    }

    #[test]
    fn interrupted_journal_rotation_restores_the_same_file_when_the_primary_name_is_missing() {
        let (_tmp, app) = isolated_app();
        let mut store = Store::layout(&app, Some(false)).unwrap();
        store.create_profile_if_missing().unwrap();
        let journal = Journal::decode(include_bytes!(
            "../../tests/windows-cursor/v1.9.2/pending.json"
        ))
        .unwrap();
        store.save_journal(&journal, &mut false).unwrap();
        let original = store.journal_file.borrow_mut().take().unwrap();
        let old_id = original.identity();
        let rollover = cache::journal_rollover_name(Identity {
            volume: old_id.volume,
            file_id: [1; 16],
        });
        cache::archive_journal(
            &WindowsFs,
            store.profile().unwrap(),
            &original,
            &Segment::literal(JOURNAL),
            &rollover,
        )
        .unwrap();
        drop((original, store));

        let store = Store::layout(&app, None).unwrap();
        assert!(matches!(
            store.modern(Access::Read),
            Err(CursorCode::PendingRecovery)
        ));
        assert!(!app.join(JOURNAL).exists());
        drop(store);

        let store = Store::layout(&app, Some(false)).unwrap();
        assert_eq!(store.load_writable_journal().unwrap(), journal);
        assert_eq!(
            store.journal_file.borrow().as_ref().unwrap().identity(),
            old_id
        );
        assert!(
            cache::journal_rollover(&WindowsFs, store.profile().unwrap())
                .unwrap()
                .is_none()
        );
    }
}
