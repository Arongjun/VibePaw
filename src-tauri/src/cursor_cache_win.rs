// SPDX-License-Identifier: GPL-3.0-only

use super::super::cache::{
    self, Access, Entry, Identity, Info, JournalFs, Pinned, RelativeFs, Segment,
};
use std::ffi::OsString;
use std::fs::File;
use std::io::Write;
use std::mem::{offset_of, size_of, size_of_val};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::io::{AsRawHandle, FromRawHandle};
use std::path::{Path, PathBuf};
use windows::core::{PCWSTR, PWSTR};
use windows::Wdk::Foundation::OBJECT_ATTRIBUTES;
use windows::Wdk::Storage::FileSystem::{
    FileIdExtdDirectoryInformation, FileRenameInformation, FileRenameInformationEx, NtCreateFile,
    NtQueryDirectoryFile, NtSetInformationFile, FILE_CREATE, FILE_DIRECTORY_FILE,
    FILE_ID_EXTD_DIR_INFORMATION, FILE_NON_DIRECTORY_FILE, FILE_OPEN, FILE_OPEN_IF,
    FILE_OPEN_REPARSE_POINT, FILE_RENAME_INFORMATION, FILE_RENAME_POSIX_SEMANTICS,
    FILE_RENAME_REPLACE_IF_EXISTS, FILE_SYNCHRONOUS_IO_NONALERT, FILE_WRITE_THROUGH,
};
use windows::Win32::Foundation::{
    BOOLEAN, ERROR_CALL_NOT_IMPLEMENTED, ERROR_FILE_NOT_FOUND, ERROR_INVALID_FUNCTION,
    ERROR_INVALID_NAME, ERROR_INVALID_PARAMETER, ERROR_NOT_SUPPORTED, ERROR_PATH_NOT_FOUND, HANDLE,
    STATUS_INVALID_DEVICE_REQUEST, STATUS_INVALID_INFO_CLASS, STATUS_INVALID_PARAMETER,
    STATUS_NOT_IMPLEMENTED, STATUS_NOT_SUPPORTED, STATUS_NO_MORE_FILES, STATUS_NO_SUCH_FILE,
    STATUS_OBJECT_NAME_NOT_FOUND, UNICODE_STRING,
};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FileAttributeTagInfo, FileDispositionInfo, FileDispositionInfoEx, FileIdInfo,
    FileRenameInfo, FileRenameInfoEx, FlushFileBuffers, GetDriveTypeW, GetFileInformationByHandle,
    GetFileInformationByHandleEx, GetFinalPathNameByHandleW, GetVolumeInformationByHandleW,
    SetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, DELETE, FILE_ADD_FILE,
    FILE_ADD_SUBDIRECTORY, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_NORMAL,
    FILE_ATTRIBUTE_REPARSE_POINT, FILE_ATTRIBUTE_TAG_INFO, FILE_DISPOSITION_FLAG_DELETE,
    FILE_DISPOSITION_FLAG_POSIX_SEMANTICS, FILE_DISPOSITION_INFO, FILE_DISPOSITION_INFO_EX,
    FILE_DISPOSITION_INFO_EX_FLAGS, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
    FILE_GENERIC_READ, FILE_GENERIC_WRITE, FILE_ID_INFO, FILE_LIST_DIRECTORY, FILE_NAME_NORMALIZED,
    FILE_READ_ATTRIBUTES, FILE_READ_DATA, FILE_RENAME_INFO, FILE_SHARE_DELETE, FILE_SHARE_MODE,
    FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_TRAVERSE, GETFINALPATHNAMEBYHANDLE_FLAGS,
    OPEN_EXISTING, SYNCHRONIZE, VOLUME_NAME_GUID,
};
use windows::Win32::System::IO::IO_STATUS_BLOCK;

const OBJ_CASE_INSENSITIVE: u32 = 0x40;
const OBJ_DONT_REPARSE: u32 = 0x1000;
const DRIVE_FIXED: u32 = 3;

fn handle(file: &File) -> HANDLE {
    HANDLE(file.as_raw_handle())
}

pub(super) fn require_journal_ntfs(file: &File) -> Result<(), String> {
    let mut fs_name = [0u16; 32];
    unsafe {
        GetVolumeInformationByHandleW(handle(file), None, None, None, None, Some(&mut fs_name))
    }
    .map_err(|e| format!("Could not verify the cursor journal filesystem: {e}"))?;
    if !fs_name
        .into_iter()
        .take_while(|&unit| unit != 0)
        .eq("NTFS".encode_utf16())
    {
        return Err("Durable cursor journal publication requires NTFS".into());
    }
    Ok(())
}

fn unsupported_info_class(error: &windows::core::Error) -> bool {
    [
        ERROR_INVALID_PARAMETER,
        ERROR_INVALID_FUNCTION,
        ERROR_CALL_NOT_IMPLEMENTED,
        ERROR_NOT_SUPPORTED,
    ]
    .iter()
    .any(|status| error.code() == status.to_hresult())
}

fn final_path(file: &File, flags: GETFINALPATHNAMEBYHANDLE_FLAGS) -> Result<PathBuf, String> {
    let mut units = vec![0u16; 32768];
    let len = unsafe { GetFinalPathNameByHandleW(handle(file), &mut units, flags) } as usize;
    if len == 0 || len >= units.len() {
        return Err("Could not resolve pinned cursor object to its local volume path".into());
    }
    Ok(PathBuf::from(OsString::from_wide(&units[..len])))
}

pub(super) fn volume_path(file: &File) -> Result<PathBuf, String> {
    // FILE_NAME_NORMALIZED is the default naming mode (zero).
    final_path(file, VOLUME_NAME_GUID)
}

fn file_identity(h: HANDLE) -> windows::core::Result<Identity> {
    let mut id = FILE_ID_INFO::default();
    unsafe {
        GetFileInformationByHandleEx(
            h,
            FileIdInfo,
            (&mut id as *mut FILE_ID_INFO).cast(),
            size_of_val(&id) as u32,
        )?;
    }
    Ok(Identity {
        volume: id.VolumeSerialNumber,
        file_id: id.FileId.Identifier,
    })
}

pub(super) fn reference_identity(path: &Path) -> Result<Option<Identity>, String> {
    if !path.is_absolute() {
        return Ok(None);
    }
    let name: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    // Registry cursor paths resolve aliases normally. Open for metadata only;
    // all actual cache mutations use the non-reparsing relative handles.
    let opened = unsafe {
        CreateFileW(
            PCWSTR(name.as_ptr()),
            FILE_READ_ATTRIBUTES.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS,
            None,
        )
    };
    let file = match opened {
        Ok(handle) => unsafe { File::from_raw_handle(handle.0) },
        Err(err)
            if [
                ERROR_FILE_NOT_FOUND,
                ERROR_PATH_NOT_FOUND,
                ERROR_INVALID_NAME,
            ]
            .iter()
            .any(|status| err.code() == status.to_hresult()) =>
        {
            return Ok(None)
        }
        Err(err) => {
            return Err(format!(
                "Could not verify a registered cursor reference: {err}"
            ))
        }
    };
    let id = file_identity(handle(&file))
        .map_err(|err| format!("Could not identify a registered cursor reference: {err}"))?;
    if id.file_id == [0; 16] {
        return Err("Could not verify the file ID of a registered cursor reference".into());
    }
    Ok(Some(id))
}

pub(super) struct WindowsFs;

fn open_drive(letter: u16) -> Result<File, String> {
    if !u8::try_from(letter).is_ok_and(|letter| letter.is_ascii_alphabetic()) {
        return Err("Windows cursor drive is invalid".into());
    }
    let drive = [letter, 58, 92, 0];
    let root = unsafe {
        let drive = PCWSTR(drive.as_ptr());
        if GetDriveTypeW(drive) != DRIVE_FIXED {
            return Err("Windows cursor path is not on a fixed local volume".into());
        }
        let h = CreateFileW(
            drive,
            (FILE_TRAVERSE | FILE_READ_ATTRIBUTES | SYNCHRONIZE).0,
            FILE_SHARE_READ,
            None,
            OPEN_EXISTING,
            FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS,
            None,
        )
        .map_err(|e| format!("Could not open cursor volume: {e}"))?;
        File::from_raw_handle(h.0)
    };
    let expected = OsString::from_wide(&[92, 92, 63, 92, letter, 58, 92]);
    if !final_path(&root, FILE_NAME_NORMALIZED)?
        .as_os_str()
        .eq_ignore_ascii_case(&expected)
    {
        return Err("Windows cursor drive is aliased".into());
    }
    Ok(root)
}

pub(super) fn dos_path(file: &File) -> Result<String, String> {
    let path = final_path(file, FILE_NAME_NORMALIZED)?;
    path.to_str()
        .and_then(|p| p.strip_prefix(r"\\?\"))
        .map(str::to_owned)
        .ok_or("Could not resolve a local cursor path".into())
}

pub(super) struct CursorReference {
    pub path: String,
    pub single_link: bool,
    // Holding these prevents a cursor file or one of its ancestors from being
    // swapped while a verified legacy path is handed back to Windows.
    _chain: Vec<Pinned<File>>,
    _file: File,
}

impl WindowsFs {
    pub fn profile_parent(
        &self,
        app_data: &Path,
    ) -> Result<(Vec<Pinned<File>>, Segment, Segment), String> {
        let units: Vec<_> = app_data.as_os_str().encode_wide().collect();
        let [letter, 58, 92, rest @ ..] = units.as_slice() else {
            return Err("Windows cursor profile is not a local absolute drive path".into());
        };
        let mut components = rest
            .split(|&unit| unit == 92)
            .map(|units| Segment::new(units.to_vec()))
            .collect::<Result<Vec<_>, _>>()?;
        let app = components
            .pop()
            .ok_or("Missing cursor app data directory")?;
        if app != Segment::literal("com.arong.vibepaw") || components.is_empty() {
            return Err("Unexpected Windows cursor profile location".into());
        }

        let roaming = components.pop().unwrap();
        let mut chain = cache::walk(self, open_drive(*letter)?, &components)?;
        let parent = cache::open_child(
            self,
            chain.last().unwrap(),
            &roaming,
            true,
            Access::JournalParent { create: false },
            None,
        )?
        .ok_or("Missing verified Roaming directory")?;
        chain.push(parent);
        require_journal_ntfs(&chain[0].handle)?;
        Ok((chain, app, roaming))
    }

    pub fn resolve_local_cursor(&self, path: &str) -> Result<Option<CursorReference>, String> {
        let mut components = path[3..]
            .split('\\')
            .map(|p| Segment::new(p.encode_utf16().collect()))
            .collect::<Result<Vec<_>, _>>()?;
        let name = components.pop().ok_or("Missing cursor filename")?;
        let mut chain = cache::walk(self, open_drive(u16::from(path.as_bytes()[0]))?, &[])?;
        for segment in &components {
            let Some(dir) = cache::open_child(
                self,
                chain.last().unwrap(),
                segment,
                true,
                Access::Inspect,
                None,
            )?
            else {
                return Ok(None);
            };
            chain.push(dir);
        }
        let parent = chain.last().unwrap();
        let Some(file) = self.open(&parent.handle, &name, false, Access::Read)? else {
            return Ok(None);
        };
        let info = self.info(&file)?;
        if info.reparse
            || info.directory
            || info.identity.volume != parent.identity().volume
            || info.identity.file_id == [0; 16]
        {
            return Err("Unable to verify a registered cursor reference".into());
        }
        cache::verify_chain(self, &chain)?;
        Ok(Some(CursorReference {
            path: dos_path(&file)?,
            single_link: info.single_link,
            _chain: chain,
            _file: file,
        }))
    }
}

impl RelativeFs for WindowsFs {
    type Handle = File;

    fn info(&self, file: &File) -> Result<Info, String> {
        let h = handle(file);
        let mut tag = FILE_ATTRIBUTE_TAG_INFO::default();
        let mut basic = BY_HANDLE_FILE_INFORMATION::default();
        let read = |err| format!("Could not verify pinned cursor object: {err}");
        unsafe {
            GetFileInformationByHandleEx(
                h,
                FileAttributeTagInfo,
                (&mut tag as *mut FILE_ATTRIBUTE_TAG_INFO).cast(),
                size_of_val(&tag) as u32,
            )
            .map_err(read)?;
            let identity = file_identity(h).map_err(read)?;
            let directory = tag.FileAttributes & FILE_ATTRIBUTE_DIRECTORY.0 != 0;
            if !directory {
                GetFileInformationByHandle(h, &mut basic).map_err(read)?;
            }
            Ok(Info {
                identity,
                directory,
                reparse: tag.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0
                    || tag.ReparseTag != 0,
                single_link: basic.nNumberOfLinks == 1,
            })
        }
    }

    fn open(
        &self,
        parent: &File,
        name: &Segment,
        directory: bool,
        access: Access,
    ) -> Result<Option<File>, String> {
        let len = (name.units().len() * size_of::<u16>()) as u16;
        let name = UNICODE_STRING {
            Length: len,
            MaximumLength: len,
            Buffer: PWSTR(name.units().as_ptr().cast_mut()),
        };
        let attributes = OBJECT_ATTRIBUTES {
            Length: size_of::<OBJECT_ATTRIBUTES>() as u32,
            RootDirectory: handle(parent),
            ObjectName: &name,
            Attributes: OBJ_CASE_INSENSITIVE | OBJ_DONT_REPARSE,
            ..Default::default()
        };
        let kind = if directory {
            FILE_DIRECTORY_FILE
        } else {
            FILE_NON_DIRECTORY_FILE
        };
        let mut rights = FILE_READ_ATTRIBUTES | SYNCHRONIZE;
        if directory {
            rights |= FILE_LIST_DIRECTORY | FILE_TRAVERSE;
        }
        let mut options = FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT | kind;
        let (disposition, share) = match access {
            Access::Inspect => (FILE_OPEN, FILE_SHARE_READ),
            Access::Read => {
                rights |= FILE_READ_DATA;
                (FILE_OPEN, FILE_SHARE_READ)
            }
            Access::Delete | Access::CreateDir => {
                rights |= DELETE;
                (
                    if matches!(access, Access::CreateDir) {
                        FILE_CREATE
                    } else {
                        FILE_OPEN
                    },
                    FILE_SHARE_READ,
                )
            }
            Access::WriteNew => {
                rights |= FILE_GENERIC_WRITE;
                (FILE_CREATE, FILE_SHARE_READ)
            }
            Access::JournalTemp => {
                rights |= FILE_GENERIC_WRITE | DELETE;
                options |= FILE_WRITE_THROUGH;
                (FILE_CREATE, FILE_SHARE_MODE(0))
            }
            Access::JournalRecovery | Access::JournalArchive => {
                rights |= FILE_READ_DATA | FILE_GENERIC_WRITE;
                if matches!(access, Access::JournalArchive) {
                    rights |= DELETE;
                }
                (FILE_OPEN, FILE_SHARE_READ)
            }
            Access::JournalParent { create } => {
                // The I/O manager opens this directory for FILE_ADD_FILE during
                // rooted rename. Permit that open, but still deny delete sharing.
                (
                    if create { FILE_CREATE } else { FILE_OPEN },
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                )
            }
            Access::CheckWritable { new_dir } => {
                rights |= if new_dir {
                    FILE_ADD_SUBDIRECTORY
                } else {
                    FILE_ADD_FILE
                };
                (FILE_OPEN, FILE_SHARE_READ | FILE_SHARE_WRITE)
            }
            Access::VerifyEntry => (
                FILE_OPEN,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            ),
            Access::Lock | Access::ExistingLock => {
                rights |= FILE_GENERIC_READ | FILE_GENERIC_WRITE;
                (
                    if matches!(access, Access::Lock) {
                        FILE_OPEN_IF
                    } else {
                        FILE_OPEN
                    },
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                )
            }
        };
        let mut h = HANDLE::default();
        let mut io = IO_STATUS_BLOCK::default();
        let status = unsafe {
            NtCreateFile(
                &mut h,
                rights,
                &attributes,
                &mut io,
                None,
                FILE_ATTRIBUTE_NORMAL,
                share,
                disposition,
                options,
                None,
                0,
            )
        };
        if disposition == FILE_OPEN && status == STATUS_OBJECT_NAME_NOT_FOUND {
            return Ok(None);
        }
        status.ok().map_err(|e| {
            format!("Could not open cursor path relative to its verified directory: {e}")
        })?;
        Ok(Some(unsafe { File::from_raw_handle(h.0) }))
    }

    fn entries(&self, directory: &File) -> Result<Vec<Entry>, String> {
        let mut entries = Vec::new();
        let mut restart = true;
        const NAME: usize = offset_of!(FILE_ID_EXTD_DIR_INFORMATION, FileName);
        loop {
            let mut buffer = [0u64; 128];
            let mut io = IO_STATUS_BLOCK::default();
            let status = unsafe {
                NtQueryDirectoryFile(
                    handle(directory),
                    None,
                    None,
                    None,
                    &mut io,
                    buffer.as_mut_ptr().cast(),
                    size_of_val(&buffer) as u32,
                    FileIdExtdDirectoryInformation,
                    BOOLEAN(1),
                    None,
                    BOOLEAN(u8::from(restart)),
                )
            };
            if status == STATUS_NO_MORE_FILES || (restart && status == STATUS_NO_SUCH_FILE) {
                return Ok(entries);
            }
            status
                .ok()
                .map_err(|e| format!("Could not enumerate pinned cursor directory: {e}"))?;
            restart = false;
            let info = unsafe { &*buffer.as_ptr().cast::<FILE_ID_EXTD_DIR_INFORMATION>() };
            let len = info.FileNameLength as usize;
            if len == 0
                || len % 2 != 0
                || len > 510
                || NAME + len > io.Information
                || info.NextEntryOffset != 0
                || entries.len() >= 8192
            {
                return Err("Unexpected pinned cursor directory entry".into());
            }
            let units = unsafe {
                std::slice::from_raw_parts(
                    buffer.as_ptr().cast::<u8>().add(NAME).cast::<u16>(),
                    len / 2,
                )
            };
            if units != [46] && units != [46, 46] {
                entries.push(Entry {
                    name: units.to_vec(),
                    file_id: info.FileId.Identifier,
                });
            }
        }
    }

    fn write(&self, file: &mut File, bytes: &[u8]) -> Result<(), String> {
        file.write_all(bytes)
            .and_then(|()| file.sync_all())
            .map_err(|e| format!("Could not stage cursor animation: {e}"))
    }

    fn delete(&self, object: &File) -> Result<(), String> {
        let h = handle(object);
        let disposition = FILE_DISPOSITION_INFO_EX {
            Flags: FILE_DISPOSITION_INFO_EX_FLAGS(
                FILE_DISPOSITION_FLAG_DELETE.0 | FILE_DISPOSITION_FLAG_POSIX_SEMANTICS.0,
            ),
        };
        let result = unsafe {
            SetFileInformationByHandle(
                h,
                FileDispositionInfoEx,
                (&disposition as *const FILE_DISPOSITION_INFO_EX).cast(),
                size_of_val(&disposition) as u32,
            )
        };
        if let Err(e) = result {
            if !unsupported_info_class(&e) {
                return Err(format!("Could not delete pinned cursor object: {e}"));
            }
            let disposition = FILE_DISPOSITION_INFO {
                DeleteFile: BOOLEAN(1),
            };
            unsafe {
                SetFileInformationByHandle(
                    h,
                    FileDispositionInfo,
                    (&disposition as *const FILE_DISPOSITION_INFO).cast(),
                    size_of_val(&disposition) as u32,
                )
            }
            .map_err(|e| format!("Could not delete pinned cursor object: {e}"))?;
        }
        Ok(())
    }
}

impl JournalFs for WindowsFs {
    fn write_journal(&self, file: &mut File, bytes: &[u8]) -> Result<(), String> {
        file.write_all(bytes)
            .map_err(|e| format!("Could not write cursor journal: {e}"))
    }

    fn flush_journal_data(&self, file: &File) -> Result<(), String> {
        require_journal_ntfs(file)?;
        unsafe { FlushFileBuffers(handle(file)) }
            .map_err(|e| format!("Could not flush cursor journal data: {e}"))
    }

    fn rename_by_handle(
        &self,
        source: &File,
        parent: &File,
        target: &Segment,
        replace: bool,
    ) -> Result<(), String> {
        const NAME_OFFSET: usize = offset_of!(FILE_RENAME_INFO, FileName);
        const _: () = {
            assert!(size_of::<FILE_RENAME_INFO>() == size_of::<FILE_RENAME_INFORMATION>());
            assert!(NAME_OFFSET == offset_of!(FILE_RENAME_INFORMATION, FileName));
            assert!(
                offset_of!(FILE_RENAME_INFO, RootDirectory)
                    == offset_of!(FILE_RENAME_INFORMATION, RootDirectory)
            );
        };
        let flags = if replace {
            FILE_RENAME_REPLACE_IF_EXISTS | FILE_RENAME_POSIX_SEMANTICS
        } else {
            0
        };
        // Aligned FILE_RENAME_INFO with a variable-length UTF-16 tail and terminator.
        let mut buffer = [0u64; (NAME_OFFSET + 256 * size_of::<u16>()).div_ceil(size_of::<u64>())];
        let info = buffer.as_mut_ptr().cast::<FILE_RENAME_INFO>();
        let name_bytes = size_of_val(target.units());
        let buffer_bytes =
            (NAME_OFFSET + name_bytes + size_of::<u16>()).max(size_of::<FILE_RENAME_INFO>()) as u32;
        let rename = |info: *const FILE_RENAME_INFO, class| unsafe {
            SetFileInformationByHandle(handle(source), class, info.cast(), buffer_bytes)
        };
        unsafe {
            (*info).Anonymous.Flags = flags;
            (*info).RootDirectory = handle(parent);
            (*info).FileNameLength = name_bytes as u32;
            std::ptr::copy_nonoverlapping(
                target.units().as_ptr(),
                buffer
                    .as_mut_ptr()
                    .cast::<u8>()
                    .add(NAME_OFFSET)
                    .cast::<u16>(),
                target.units().len(),
            );
        }
        let win32 = match rename(info, FileRenameInfoEx) {
            Err(err) if unsupported_info_class(&err) => {
                unsafe { (*info).Anonymous.ReplaceIfExists = BOOLEAN(u8::from(replace)) };
                rename(info, FileRenameInfo)
            }
            result => result,
        };
        match win32 {
            Ok(()) => return Ok(()),
            Err(e) if !unsupported_info_class(&e) => {
                return Err(format!("Could not publish cursor journal by handle: {e}"));
            }
            Err(_) => {}
        };
        // Some Win32 wrappers reject a rooted relative name after attempting
        // DOS path conversion. Retry with the same handles and unchanged
        // segment at the NT layer, never with a reconstructed absolute name.
        let mut io = IO_STATUS_BLOCK::default();
        let mut rename_native = |info: *const FILE_RENAME_INFO, class| unsafe {
            NtSetInformationFile(handle(source), &mut io, info.cast(), buffer_bytes, class)
        };
        let status = unsafe {
            (*info).Anonymous.Flags = flags;
            let status = rename_native(info, FileRenameInformationEx);
            if [
                STATUS_INVALID_DEVICE_REQUEST,
                STATUS_INVALID_INFO_CLASS,
                STATUS_INVALID_PARAMETER,
                STATUS_NOT_IMPLEMENTED,
                STATUS_NOT_SUPPORTED,
            ]
            .contains(&status)
            {
                (*info).Anonymous.ReplaceIfExists = BOOLEAN(u8::from(replace));
                rename_native(info, FileRenameInformation)
            } else {
                status
            }
        };
        status
            .ok()
            .map_err(|e| format!("Could not publish cursor journal by handle: {e}"))
    }

    fn flush_published_journal(&self, file: &File) -> Result<(), String> {
        require_journal_ntfs(file)?;
        // On NTFS the flush must follow the rename to persist its log record.
        // Flush the still-open file, not the directory or a name-based reopen.
        unsafe { FlushFileBuffers(handle(file)) }
            .map_err(|e| format!("Could not confirm cursor journal publication: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;

    #[test]
    fn native_rooted_journal_replaces_the_file_without_temporary_residue() {
        let root = tempfile::tempdir().unwrap();
        let handle = File::options()
            .access_mode((FILE_LIST_DIRECTORY | FILE_TRAVERSE | FILE_READ_ATTRIBUTES).0)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0 | FILE_FLAG_OPEN_REPARSE_POINT.0)
            .open(root.path())
            .unwrap();
        let chain = cache::walk(&WindowsFs, handle, &[]).unwrap();
        let app_dir = cache::open_child(
            &WindowsFs,
            &chain[0],
            &Segment::literal("app"),
            true,
            Access::JournalParent { create: true },
            None,
        )
        .unwrap()
        .unwrap();
        let dir = root.path().join("app");
        let target = Segment::literal("windows-cursor-journal.json");
        for bytes in [b"pending", b"settled"] {
            let mut published_on_disk = false;
            cache::publish_journal(
                &WindowsFs,
                &app_dir,
                &Segment::literal("journal.tmp"),
                &target,
                bytes,
                true,
                &mut published_on_disk,
            )
            .unwrap();
            assert!(published_on_disk);
            assert_eq!(
                std::fs::read(dir.join("windows-cursor-journal.json")).unwrap(),
                bytes
            );
            assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        }
    }

    #[test]
    fn native_damaged_archive_and_new_publication_never_overwrite_a_destination() {
        let root = tempfile::tempdir().unwrap();
        let handle = File::options()
            .access_mode((FILE_LIST_DIRECTORY | FILE_TRAVERSE | FILE_READ_ATTRIBUTES).0)
            .share_mode((FILE_SHARE_READ | FILE_SHARE_WRITE).0)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0 | FILE_FLAG_OPEN_REPARSE_POINT.0)
            .open(root.path())
            .unwrap();
        let chain = cache::walk(&WindowsFs, handle, &[]).unwrap();
        let parent = &chain[0];
        let original = Segment::literal("journal.json");
        let archive = Segment::literal("archive.json");
        let path = root.path().join("journal.json");
        std::fs::write(&path, b"damaged").unwrap();
        std::fs::write(root.path().join("archive.json"), b"previous archive").unwrap();
        let source = cache::open_child(
            &WindowsFs,
            parent,
            &original,
            false,
            Access::JournalArchive,
            None,
        )
        .unwrap()
        .unwrap();
        let id = source.identity();
        assert!(cache::archive_journal(&WindowsFs, parent, &source, &original, &archive).is_err());
        source.verify(&WindowsFs).unwrap();
        assert_eq!(
            std::fs::read(root.path().join("archive.json")).unwrap(),
            b"previous archive"
        );
        let unique = Segment::literal("archive-unique.json");
        cache::archive_journal(&WindowsFs, parent, &source, &original, &unique).unwrap();
        assert!(!path.exists());
        assert_eq!(source.identity(), id);
        drop(source);
        assert_eq!(
            std::fs::read(root.path().join("archive-unique.json")).unwrap(),
            b"damaged"
        );

        std::fs::write(&path, b"another writer").unwrap();
        let mut published = false;
        assert!(cache::publish_journal(
            &WindowsFs,
            parent,
            &Segment::literal("new.tmp"),
            &original,
            b"new empty journal",
            false,
            &mut published
        )
        .is_err());
        assert!(!published);
        assert_eq!(std::fs::read(path).unwrap(), b"another writer");
        assert!(!root.path().join("new.tmp").exists());
    }
}
