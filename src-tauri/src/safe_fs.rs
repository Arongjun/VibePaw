// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 跨平台本机安全文件系统原语：
//! - 拒绝符号链接（目标文件、关键父目录、以及可信根 `vibepaw` 之下的每一级祖先均校验）
//! - Unix（macOS / Linux）：从可信根目录（路径中最末一个 `vibepaw` / `.vibepaw` 组件；
//!   若不存在则回退为父目录本身）逐段 `openat(O_NOFOLLOW | O_DIRECTORY)` 拿到
//!   **固定不漂移的最终父目录 `OwnedFd`**，此后读/写/删/替换全部严格基于该
//!   `parent_fd` 执行相对系统调用（`openat` / `renameat` / `unlinkat` / `linkat` /
//!   `fstatat` / `fchmod` / `mkdirat`），绝不把拼接后的完整路径交给第二次路径解析，
//!   从而在可信根之内消除「检查通过后被换软链」的 TOCTOU 窗口。
//!   注意边界：可信根之上的系统级祖先（如 macOS `/var` → `/private/var`）仍按路径
//!   解析一次（与既有策略一致，刻意放行）；真正锚定的范围是可信根及其子树。
//! - Windows：读/写任何敏感字节之前先完成祖先目录与父目录句柄级重解析点校验
//!   （逐级 `FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS` 打开 +
//!   `GetFileInformationByHandleEx(FileAttributeTagInfo)` 校验**已打开句柄自身**）；
//!   临时文件以 `CREATE_NEW | FILE_FLAG_OPEN_REPARSE_POINT` 创建并先校验自身句柄后才
//!   写入字节，再以 `MoveFileExW`（`MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH`）
//!   原子替换；读取路径同样对最终用于读取的句柄完成非重解析点 + 常规文件校验。
//!   这些配置文件 API 检查与替换之间仍有路径重解析窗口；只读扫描的 `ReadDirHandle`
//!   则通过 `NtOpenFile` 执行句柄相对打开，使用已校验的同一个句柄枚举与读取。
//!   Windows directory creation uses `NtCreateFile` relative to a pinned chain
//!   from the volume root; it never resolves a full descendant path.
//! - 防止 TOCTOU 覆盖、符号链接劫持与任意大文件读取 DoS
//!
//! 权限边界如实界定：Unix 侧文件严格 `0600`、目录严格 `0700`（设置失败一律返回 Err）；
//! Windows 无 POSIX 权限位，文件仅继承用户目录 ACL（等价于「仅当前用户可读写」的常见默认），
//! 不作“等同 0600”的不实承诺。

use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(unix)]
use std::ffi::{CStr, CString};
#[cfg(unix)]
use std::os::unix::ffi::OsStrExt;
#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
#[cfg(unix)]
use std::os::unix::io::{AsRawFd, FromRawFd, OwnedFd, RawFd};
#[cfg(windows)]
use std::os::windows::ffi::{OsStrExt, OsStringExt};
#[cfg(windows)]
use std::os::windows::fs::OpenOptionsExt;
#[cfg(windows)]
use std::os::windows::io::{AsRawHandle, FromRawHandle};
#[cfg(windows)]
use std::sync::Arc;
#[cfg(windows)]
use windows::core::PWSTR;
#[cfg(windows)]
use windows::Wdk::{Foundation::OBJECT_ATTRIBUTES, Storage::FileSystem as ntfile};
#[cfg(windows)]
use windows::Win32::{
    Foundation::{HANDLE, STATUS_NO_SUCH_FILE, STATUS_OBJECT_NAME_NOT_FOUND, UNICODE_STRING},
    Storage::FileSystem as winfile,
    System::IO::IO_STATUS_BLOCK,
};

static TEMP_WRITE_SEQ: AtomicU64 = AtomicU64::new(0);

/// 确认路径本身不是符号链接；若不存在返回 `Ok(None)`，若为符号链接返回 `PermissionDenied`。
pub fn ensure_not_symlink(path: &Path, label: &str) -> io::Result<Option<fs::Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    format!("安全拦截：{label}为符号链接，拒绝访问"),
                ));
            }
            Ok(Some(meta))
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

#[cfg(windows)]
fn is_absolute_drive_prefix(path: &Path, component: Component<'_>) -> bool {
    use std::path::Prefix;

    // A bare verbatim drive prefix opens the volume device, not its root directory.
    path.is_absolute()
        && matches!(component, Component::Prefix(prefix)
            if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
}

/// 逐级确保从 `root` 到 `target_dir`（含 `target_dir`）均非符号链接且为目录，
/// 不存在时以 `0700`（Unix）创建。
#[cfg(not(windows))]
pub fn ensure_secure_dir(dir: &Path) -> io::Result<()> {
    // 若目录已存在，先检验目录自身以及其直接父目录非符号链接
    if let Some(parent) = dir.parent() {
        if !parent.as_os_str().is_empty() && parent != Path::new("/") {
            if let Some(meta) = ensure_not_symlink(parent, "父目录")? {
                if !meta.is_dir() {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        "父目录路径不是普通目录",
                    ));
                }
            }
        }
    }

    // 沿相对路径逐级创建并检查符号链接
    let mut current = PathBuf::new();
    for comp in dir.components() {
        current.push(comp);
        if current.as_os_str().is_empty() {
            continue;
        }
        match fs::symlink_metadata(&current) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    // 仅对最末级或用户配置子目录拦截；macOS 上 /var -> /private/var 等系统根软链除外
                    if current == dir || dir.parent().is_some_and(|p| p == current) {
                        return Err(io::Error::new(
                            io::ErrorKind::PermissionDenied,
                            "安全拦截：目标目录或其父目录为符号链接，拒绝访问",
                        ));
                    }
                    continue;
                }
                if !meta.is_dir() {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        "目录路径节点不是普通目录",
                    ));
                }
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                #[cfg(unix)]
                let builder = {
                    let mut builder = fs::DirBuilder::new();
                    builder.mode(0o700);
                    builder
                };
                #[cfg(not(unix))]
                let builder = fs::DirBuilder::new();
                match builder.create(&current) {
                    Ok(()) => {}
                    Err(ce) if ce.kind() == io::ErrorKind::AlreadyExists => {}
                    Err(ce) => return Err(ce),
                }
                let created = ensure_not_symlink(&current, "目录")?;
                if !created.is_some_and(|m| m.is_dir()) {
                    return Err(io::Error::new(
                        io::ErrorKind::PermissionDenied,
                        "目录校验失败，拒绝继续",
                    ));
                }
            }
            Err(e) => return Err(e),
        }
    }

    #[cfg(unix)]
    {
        if let Ok(meta) = fs::symlink_metadata(dir) {
            if meta.is_dir() && (meta.permissions().mode() & 0o077) != 0 {
                // 权限收紧失败绝不静默忽略：一律返回 Err，防止凭据目录可被他者读取
                fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
            }
        }
    }
    Ok(())
}

/// Create missing directories from an absolute, local drive path without
/// following reparse points in any component.
#[cfg(windows)]
pub fn ensure_secure_dir(dir: &Path) -> io::Result<()> {
    let path: Vec<_> = dir.as_os_str().encode_wide().collect();
    ensure_windows_directory(&NativeDirectoryOps, &path)
}

/// 检查目标文件路径及其父目录（含祖父目录若存在）均非符号链接（仅 Windows 路径使用）。
#[cfg(windows)]
fn ensure_file_ancestors_safe(path: &Path) -> io::Result<&Path> {
    let dir = path.parent().ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidInput, "目标文件缺少父目录")
    })?;
    if let Some(meta) = ensure_not_symlink(dir, "目标目录")? {
        if !meta.is_dir() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "目标父路径不是普通目录",
            ));
        }
    }
    // 可信根（路径中最末一个 `vibepaw` / `.vibepaw` 组件）之下的每一级祖先目录
    // 均校验非符号链接，杜绝「中间目录被替换为软链」的劫持路径
    let comps: Vec<_> = dir.components().collect();
    if let Some(root_idx) = comps.iter().rposition(|c| {
        matches!(c.as_os_str().to_str(), Some("vibepaw") | Some(".vibepaw"))
    }) {
        let mut cur = PathBuf::new();
        for (i, c) in comps.iter().enumerate() {
            cur.push(c);
            if i >= root_idx {
                if let Some(meta) = ensure_not_symlink(&cur, "可信根内祖先目录")? {
                    if !meta.is_dir() {
                        return Err(io::Error::new(
                            io::ErrorKind::InvalidInput,
                            "可信根内路径节点不是普通目录",
                        ));
                    }
                }
            }
        }
    }
    Ok(dir)
}

// ---------------------------------------------------------------------------
// Unix：基于可信目录句柄的相对读写/替换（openat / renameat / unlinkat / linkat）
// ---------------------------------------------------------------------------

/// 把 `ELOOP`（O_NOFOLLOW 命中符号链接）统一翻译为 `PermissionDenied`。
#[cfg(unix)]
fn map_fd_err(e: io::Error) -> io::Error {
    if e.raw_os_error() == Some(libc::ELOOP) {
        io::Error::new(
            io::ErrorKind::PermissionDenied,
            "安全拦截：路径组件为符号链接，拒绝访问",
        )
    } else {
        e
    }
}

#[cfg(unix)]
fn c_name(os: &std::ffi::OsStr) -> io::Result<CString> {
    CString::new(os.as_bytes()).map_err(|_| {
        io::Error::new(io::ErrorKind::InvalidInput, "路径组件含 NUL 字节")
    })
}

/// 一次性以 `O_NOFOLLOW | O_DIRECTORY | O_CLOEXEC` 打开目录路径（仅可信锚点本身；
/// 其之上的系统级祖先如 `/var` 按内核语义解析一次，刻意放行）。
#[cfg(unix)]
fn open_dir_path(path: &Path) -> io::Result<OwnedFd> {
    let c = c_name(path.as_os_str())?;
    let fd = unsafe {
        libc::open(
            c.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(map_fd_err(io::Error::last_os_error()));
    }
    Ok(unsafe { OwnedFd::from_raw_fd(fd) })
}

/// 在 `dirfd` 目录句柄内以 `O_NOFOLLOW | O_DIRECTORY` 打开子目录组件。
#[cfg(unix)]
fn open_dir_at(dirfd: RawFd, name: &CString) -> io::Result<OwnedFd> {
    let fd = unsafe {
        libc::openat(
            dirfd,
            name.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(map_fd_err(io::Error::last_os_error()));
    }
    Ok(unsafe { OwnedFd::from_raw_fd(fd) })
}

#[cfg(unix)]
fn fstat_fd(fd: RawFd) -> io::Result<libc::stat> {
    let mut st = unsafe { std::mem::zeroed::<libc::stat>() };
    if unsafe { libc::fstat(fd, &mut st) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(st)
}

/// Read-only traversal from a filesystem root. Child names are always resolved
/// relative to the verified directory handle, never via a reconstructed path.
pub(crate) struct ReadDirHandle {
    #[cfg(unix)]
    fd: OwnedFd,
    #[cfg(windows)]
    dir: Arc<WindowsReadDir>,
}

fn single_component(name: &OsStr) -> io::Result<()> {
    let mut parts = Path::new(name).components();
    if matches!(parts.next(), Some(Component::Normal(part)) if part == name)
        && parts.next().is_none()
    {
        Ok(())
    } else {
        Err(io::ErrorKind::InvalidInput.into())
    }
}

impl ReadDirHandle {
    pub(crate) fn open(path: &Path) -> io::Result<Self> {
        if !path.is_absolute() {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let mut parts = path.components();
        #[cfg(windows)]
        let root = {
            use std::path::Prefix;
            let Some(Component::Prefix(prefix)) = parts.next() else {
                return Err(io::ErrorKind::InvalidInput.into());
            };
            if !matches!(
                prefix.kind(),
                Prefix::Disk(_) | Prefix::VerbatimDisk(_) | Prefix::UNC(..) | Prefix::VerbatimUNC(..)
            ) {
                return Err(io::ErrorKind::InvalidInput.into());
            }
            let mut root = prefix.as_os_str().to_os_string();
            root.push(r"\");
            PathBuf::from(root)
        };
        if parts.next() != Some(Component::RootDir) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        #[cfg(unix)]
        let mut dir = Self { fd: open_dir_path(Path::new("/"))? };
        #[cfg(windows)]
        let mut dir = Self { dir: Arc::new(WindowsReadDir::open_root(&root)?) };
        for part in parts {
            let Component::Normal(name) = part else {
                return Err(io::ErrorKind::InvalidInput.into());
            };
            dir = dir.open_dir(name)?;
        }
        Ok(dir)
    }

    pub(crate) fn open_dir(&self, name: &OsStr) -> io::Result<Self> {
        single_component(name)?;
        #[cfg(unix)]
        return Ok(Self { fd: open_dir_at(self.fd.as_raw_fd(), &c_name(name)?)? });
        #[cfg(windows)]
        return Ok(Self {
            dir: Arc::new(WindowsReadDir {
                file: windows_open_child(&self.dir.file, name, true, false)?,
                _parent: Some(Arc::clone(&self.dir)),
            }),
        });
    }

    pub(crate) fn open_file(&self, name: &OsStr) -> io::Result<fs::File> {
        single_component(name)?;
        #[cfg(unix)]
        {
            let name = c_name(name)?;
            let fd = unsafe {
                libc::openat(
                    self.fd.as_raw_fd(),
                    name.as_ptr(),
                    libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK,
                )
            };
            if fd < 0 {
                return Err(map_fd_err(io::Error::last_os_error()));
            }
            let fd = unsafe { OwnedFd::from_raw_fd(fd) };
            if fstat_fd(fd.as_raw_fd())?.st_mode & libc::S_IFMT != libc::S_IFREG {
                return Err(io::ErrorKind::InvalidData.into());
            }
            Ok(fs::File::from(fd))
        }
        #[cfg(windows)]
        windows_open_child(&self.dir.file, name, false, true)
    }

    /// One enumeration pass. On Unix the duplicate shares the directory offset;
    /// closing it leaves the original handle available for relative opens.
    pub(crate) fn names(&self) -> io::Result<DirNames> {
        #[cfg(unix)]
        {
            let dup = unsafe { libc::fcntl(self.fd.as_raw_fd(), libc::F_DUPFD_CLOEXEC, 0) };
            if dup < 0 {
                return Err(io::Error::last_os_error());
            }
            let Some(dir) = std::ptr::NonNull::new(unsafe { libc::fdopendir(dup) }) else {
                let error = io::Error::last_os_error();
                drop(unsafe { OwnedFd::from_raw_fd(dup) });
                return Err(error);
            };
            Ok(DirNames(dir))
        }
        #[cfg(windows)]
        Ok(DirNames {
            dir: Arc::clone(&self.dir),
            buffer: [0; 512],
            offset: None,
            first: true,
        })
    }
}

#[cfg(unix)]
pub(crate) struct DirNames(std::ptr::NonNull<libc::DIR>);

#[cfg(unix)]
impl Iterator for DirNames {
    type Item = OsString;

    fn next(&mut self) -> Option<Self::Item> {
        loop {
            let entry = std::ptr::NonNull::new(unsafe { libc::readdir(self.0.as_ptr()) })?;
            let name = unsafe { CStr::from_ptr(entry.as_ref().d_name.as_ptr()) }.to_bytes();
            if !matches!(name, b"." | b"..") {
                return Some(OsStr::from_bytes(name).to_owned());
            }
        }
    }
}

#[cfg(unix)]
impl Drop for DirNames {
    fn drop(&mut self) {
        unsafe { libc::closedir(self.0.as_ptr()) };
    }
}

/// 在 `dirfd` 内查询 `name` 的元数据（`AT_SYMLINK_NOFOLLOW`：符号链接返回其自身）。
#[cfg(unix)]
fn fstatat_nofollow(dirfd: RawFd, name: &CString) -> io::Result<libc::stat> {
    let mut st = unsafe { std::mem::zeroed::<libc::stat>() };
    if unsafe { libc::fstatat(dirfd, name.as_ptr(), &mut st, libc::AT_SYMLINK_NOFOLLOW) } != 0 {
        return Err(map_fd_err(io::Error::last_os_error()));
    }
    Ok(st)
}

/// 目标若存在必须为普通文件（符号链接 `S_IFLNK` 与其余类型一律拒绝）；不存在返回 `Ok(())`。
#[cfg(unix)]
fn check_target_regular(dirfd: RawFd, name: &CString) -> io::Result<()> {
    match fstatat_nofollow(dirfd, name) {
        Ok(st) => {
            if (st.st_mode & libc::S_IFMT) == libc::S_IFREG {
                Ok(())
            } else {
                Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "安全拦截：目标路径不是普通文件，拒绝访问",
                ))
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

/// 取得**固定不漂移**的 `dir` 目录句柄：
/// 从可信根（路径中最末 `vibepaw` / `.vibepaw` 组件）开始，逐段执行
/// `openat(dirfd, comp, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)`；
/// `create` 为真且组件不存在时先 `mkdirat(dirfd, comp, 0o700)`，随后立即
/// `openat` + `fstat` 确认为目录并 `fchmod(fd, 0o700)`。
/// 无可信根组件时回退为一次性 `O_NOFOLLOW` 打开 `dir` 本身。
#[cfg(unix)]
fn secure_parent_fd(dir: &Path, create: bool) -> io::Result<OwnedFd> {
    let comps: Vec<Component> = dir.components().collect();
    let root_idx = comps.iter().rposition(|c| {
        matches!(c.as_os_str().to_str(), Some("vibepaw") | Some(".vibepaw"))
    });
    let Some(root_idx) = root_idx else {
        // 无可信根：沿用旧语义，确保目录存在后一次性 O_NOFOLLOW 打开
        if create {
            ensure_secure_dir(dir)?;
        }
        return open_dir_path(dir);
    };

    // 锚点之上的祖先允许系统级软链（如 /var），但锚点自身严禁符号链接（O_NOFOLLOW）
    let anchor: PathBuf = comps[..=root_idx].iter().collect();
    let mut fd = match open_dir_path(&anchor) {
        Ok(fd) => fd,
        Err(e) if e.kind() == io::ErrorKind::NotFound && create => {
            ensure_secure_dir(dir)?;
            open_dir_path(&anchor)?
        }
        Err(e) => return Err(e),
    };

    for comp in &comps[root_idx + 1..] {
        let Component::Normal(name) = comp else {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "可信根内路径组件不合法",
            ));
        };
        let c = c_name(name)?;
        match open_dir_at(fd.as_raw_fd(), &c) {
            Ok(child) => fd = child,
            Err(e) if e.kind() == io::ErrorKind::NotFound && create => {
                let rc = unsafe { libc::mkdirat(fd.as_raw_fd(), c.as_ptr(), 0o700) };
                if rc != 0 {
                    let me = map_fd_err(io::Error::last_os_error());
                    if me.kind() != io::ErrorKind::AlreadyExists {
                        return Err(me);
                    }
                }
                let child = open_dir_at(fd.as_raw_fd(), &c)?;
                let st = fstat_fd(child.as_raw_fd())?;
                if (st.st_mode & libc::S_IFMT) != libc::S_IFDIR {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        "目录校验失败，拒绝继续",
                    ));
                }
                if unsafe { libc::fchmod(child.as_raw_fd(), 0o700) } != 0 {
                    return Err(io::Error::last_os_error());
                }
                fd = child;
            }
            Err(e) => return Err(e),
        }
    }
    // 末级父目录权限收紧为 0700（与 ensure_secure_dir 语义一致；失败一律返回 Err）
    if create {
        let st = fstat_fd(fd.as_raw_fd())?;
        if (st.st_mode & 0o077) != 0 && unsafe { libc::fchmod(fd.as_raw_fd(), 0o700) } != 0 {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(fd)
}

/// 目标路径的父目录与文件名字段（供 fd 相对操作使用）。
#[cfg(unix)]
fn split_parent_name(path: &Path) -> io::Result<(PathBuf, CString)> {
    let parent = path.parent().ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidInput, "目标文件缺少父目录")
    })?;
    // 裸文件名（如 "custom-pets.json"）的 parent 为空路径，归一为 "."
    let parent = if parent.as_os_str().is_empty() {
        PathBuf::from(".")
    } else {
        parent.to_path_buf()
    };
    let name = c_name(
        path.file_name()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "目标缺少文件名"))?,
    )?;
    Ok((parent, name))
}

#[cfg(unix)]
fn unique_tmp_name(path: &Path) -> io::Result<CString> {
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let seq = TEMP_WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
    c_name(std::ffi::OsStr::new(&format!(
        ".{file_name}.{}.{seq}.tmp",
        std::process::id()
    )))
}

#[cfg(unix)]
fn read_file_unix(path: &Path, max_bytes: usize) -> io::Result<Option<Vec<u8>>> {
    let (parent, name) = split_parent_name(path)?;
    let pfd = match secure_parent_fd(&parent, false) {
        Ok(fd) => fd,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    let raw = unsafe {
        libc::openat(
            pfd.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if raw < 0 {
        let e = map_fd_err(io::Error::last_os_error());
        if e.kind() == io::ErrorKind::NotFound {
            return Ok(None);
        }
        return Err(e);
    }
    let fd = unsafe { OwnedFd::from_raw_fd(raw) };
    let st = fstat_fd(fd.as_raw_fd())?;
    if (st.st_mode & libc::S_IFMT) != libc::S_IFREG {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "安全拦截：目标路径不是普通文件",
        ));
    }
    if st.st_size as u64 > max_bytes as u64 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("文件体积超过安全上限 ({max_bytes} 字节)"),
        ));
    }
    let file = fs::File::from(fd);
    let mut buf = Vec::new();
    file.take((max_bytes as u64).saturating_add(1))
        .read_to_end(&mut buf)?;
    if buf.len() > max_bytes {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("文件体积超过安全上限 ({max_bytes} 字节)"),
        ));
    }
    Ok(Some(buf))
}

/// 原子安全写入（Unix fd 锚定版）：
/// `openat(parent_fd, tmp, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)`
/// → `fchmod(tmp_fd, 0o600)`（失败返 Err）→ 写入并 `sync_all` →
/// `renameat(parent_fd, tmp, parent_fd, final)` → `fsync(parent_fd)`；
/// 任一步出错即 `unlinkat(parent_fd, tmp, 0)` 清理。
#[cfg(unix)]
fn write_atomic_unix(path: &Path, content: &[u8]) -> io::Result<()> {
    let (parent, name) = split_parent_name(path)?;
    let pfd = secure_parent_fd(&parent, true)?;
    // 早期拦截：目标已存在且为符号链接/非普通文件 → 拒绝（rename 前还会复检）
    check_target_regular(pfd.as_raw_fd(), &name)?;
    let tmp_c = unique_tmp_name(path)?;

    let res = (|| -> io::Result<()> {
        let raw = unsafe {
            libc::openat(
                pfd.as_raw_fd(),
                tmp_c.as_ptr(),
                libc::O_WRONLY
                    | libc::O_CREAT
                    | libc::O_EXCL
                    | libc::O_NOFOLLOW
                    | libc::O_CLOEXEC,
                0o600,
            )
        };
        if raw < 0 {
            return Err(map_fd_err(io::Error::last_os_error()));
        }
        let tfd = unsafe { OwnedFd::from_raw_fd(raw) };
        if unsafe { libc::fchmod(tfd.as_raw_fd(), 0o600) } != 0 {
            return Err(io::Error::last_os_error());
        }
        let mut file = fs::File::from(tfd);
        file.write_all(content)?;
        file.sync_all()?;
        drop(file);

        // rename 前二次校验：目标期间被替换为符号链接/非普通文件时拒绝覆盖
        check_target_regular(pfd.as_raw_fd(), &name)?;
        if unsafe {
            libc::renameat(
                pfd.as_raw_fd(),
                tmp_c.as_ptr(),
                pfd.as_raw_fd(),
                name.as_ptr(),
            )
        } != 0
        {
            return Err(io::Error::last_os_error());
        }
        // 目录项提交耐久性：fsync 父目录句柄
        if unsafe { libc::fsync(pfd.as_raw_fd()) } != 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    })();

    if res.is_err() {
        unsafe {
            libc::unlinkat(pfd.as_raw_fd(), tmp_c.as_ptr(), 0);
        }
    }
    res
}

/// 仅当目标不存在时原子写入（Unix fd 锚定版）：`linkat` 天然不覆盖已存在目标。
#[cfg(unix)]
fn write_if_absent_unix(path: &Path, content: &[u8]) -> io::Result<bool> {
    let (parent, name) = split_parent_name(path)?;
    let pfd = secure_parent_fd(&parent, true)?;
    match fstatat_nofollow(pfd.as_raw_fd(), &name) {
        Ok(st) => {
            if (st.st_mode & libc::S_IFMT) != libc::S_IFREG {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "安全拦截：目标路径不是普通文件",
                ));
            }
            return Ok(false);
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    let tmp_c = unique_tmp_name(path)?;

    let res = (|| -> io::Result<bool> {
        let raw = unsafe {
            libc::openat(
                pfd.as_raw_fd(),
                tmp_c.as_ptr(),
                libc::O_WRONLY
                    | libc::O_CREAT
                    | libc::O_EXCL
                    | libc::O_NOFOLLOW
                    | libc::O_CLOEXEC,
                0o600,
            )
        };
        if raw < 0 {
            return Err(map_fd_err(io::Error::last_os_error()));
        }
        let tfd = unsafe { OwnedFd::from_raw_fd(raw) };
        if unsafe { libc::fchmod(tfd.as_raw_fd(), 0o600) } != 0 {
            return Err(io::Error::last_os_error());
        }
        let mut file = fs::File::from(tfd);
        file.write_all(content)?;
        file.sync_all()?;
        drop(file);

        // linkat 原子发布：目标已存在必然 EEXIST，绝不覆盖
        if unsafe {
            libc::linkat(
                pfd.as_raw_fd(),
                tmp_c.as_ptr(),
                pfd.as_raw_fd(),
                name.as_ptr(),
                0,
            )
        } == 0
        {
            unsafe {
                libc::unlinkat(pfd.as_raw_fd(), tmp_c.as_ptr(), 0);
            }
            // 目录项变更（linkat 发布 + tmp 清理）耐久落盘：fsync 父目录句柄
            if unsafe { libc::fsync(pfd.as_raw_fd()) } != 0 {
                return Err(io::Error::last_os_error());
            }
            return Ok(true);
        }
        let e = io::Error::last_os_error();
        unsafe {
            libc::unlinkat(pfd.as_raw_fd(), tmp_c.as_ptr(), 0);
        }
        if e.kind() == io::ErrorKind::AlreadyExists {
            // 二次确认已有目标不是符号链接
            match fstatat_nofollow(pfd.as_raw_fd(), &name) {
                Ok(st) if (st.st_mode & libc::S_IFMT) == libc::S_IFREG => return Ok(false),
                Ok(_) => {
                    return Err(io::Error::new(
                        io::ErrorKind::PermissionDenied,
                        "安全拦截：目标路径不是普通文件",
                    ))
                }
                Err(e2) => return Err(e2),
            }
        }
        Err(e)
    })();

    if res.is_err() {
        unsafe {
            libc::unlinkat(pfd.as_raw_fd(), tmp_c.as_ptr(), 0);
        }
    }
    res
}

#[cfg(unix)]
fn remove_file_unix(path: &Path) -> io::Result<()> {
    let (parent, name) = split_parent_name(path)?;
    let pfd = match secure_parent_fd(&parent, false) {
        Ok(fd) => fd,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    match fstatat_nofollow(pfd.as_raw_fd(), &name) {
        Ok(st) => {
            if (st.st_mode & libc::S_IFMT) != libc::S_IFREG {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "安全拦截：待清理路径不是普通文件",
                ));
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    }
    let rc = unsafe { libc::unlinkat(pfd.as_raw_fd(), name.as_ptr(), 0) };
    if rc != 0 {
        let e = map_fd_err(io::Error::last_os_error());
        if e.kind() == io::ErrorKind::NotFound {
            return Ok(());
        }
        return Err(e);
    }
    // 目录项删除耐久落盘：fsync 父目录句柄（与 renameat/linkat 提交语义一致）
    if unsafe { libc::fsync(pfd.as_raw_fd()) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Windows directory walk, with a backend that can also be exercised off Windows
// ---------------------------------------------------------------------------

#[cfg(any(windows, test))]
#[derive(Clone, Copy, PartialEq, Eq)]
struct DirectoryId {
    volume: u64,
    file_id: [u8; 16],
}

#[cfg(any(windows, test))]
#[derive(Clone, Copy)]
enum DirectoryState {
    Directory(DirectoryId),
    ReparsePoint,
    NotDirectory,
}

#[cfg(any(windows, test))]
trait WindowsDirectoryOps {
    type Handle;

    fn open_root(&self, root: &[u16]) -> io::Result<Self::Handle>;
    fn state(&self, dir: &Self::Handle) -> io::Result<DirectoryState>;
    fn open_dir(&self, parent: &Self::Handle, name: &[u16]) -> io::Result<Option<Self::Handle>>;
    fn open_or_create_dir(&self, parent: &Self::Handle, name: &[u16]) -> io::Result<Self::Handle>;
}

#[cfg(any(windows, test))]
fn validate_windows_dir_name(name: &[u16]) -> io::Result<()> {
    if !(1..=255).contains(&name.len())
        || matches!(name.last(), Some(32 | 46))
        || name.iter().any(|&c| {
            matches!(c, 0..=31 | 34 | 42 | 47 | 58 | 60 | 62 | 63 | 92 | 124)
        })
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }

    // Reject DOS device aliases, including aliases followed by an extension.
    let stem = String::from_utf16_lossy(name.split(|&c| c == 46).next().unwrap_or_default());
    let stem = stem.trim_end_matches(' ').to_ascii_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || stem
            .strip_prefix("COM")
            .or_else(|| stem.strip_prefix("LPT"))
            .is_some_and(|n| matches!(n.as_bytes(), [b'1'..=b'9'] | [0xc2, 0xb2 | 0xb3 | 0xb9]))
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(())
}

#[cfg(any(windows, test))]
fn checked_dir_id<F: WindowsDirectoryOps>(fs: &F, dir: &F::Handle) -> io::Result<DirectoryId> {
    match fs.state(dir)? {
        DirectoryState::Directory(id) if id.file_id != [0; 16] => Ok(id),
        DirectoryState::Directory(_) => Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "directory has no verifiable file ID",
        )),
        DirectoryState::ReparsePoint => Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "directory component is a reparse point",
        )),
        DirectoryState::NotDirectory => Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "path component is not a directory",
        )),
    }
}

#[cfg(any(windows, test))]
fn verify_windows_dir_chain<F: WindowsDirectoryOps>(
    fs: &F,
    chain: &[(F::Handle, DirectoryId)],
) -> io::Result<()> {
    for (dir, id) in chain {
        if checked_dir_id(fs, dir)? != *id {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "directory identity changed",
            ));
        }
    }
    Ok(())
}

#[cfg(any(windows, test))]
fn ensure_windows_directory<F: WindowsDirectoryOps>(fs: &F, path: &[u16]) -> io::Result<()> {
    // Keep the root separator even for verbatim drives: `\\?\C:` is a device.
    let (drive, root_len, verbatim) = match path {
        [92, 92, 63, 92, drive, 58, 92, ..] => (*drive, 7, true),
        [drive, 58, 47 | 92, ..] => (*drive, 3, false),
        _ => return Err(io::ErrorKind::InvalidInput.into()),
    };
    if !matches!(drive, 65..=90 | 97..=122) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let mut root = path[..root_len].to_vec();
    root[root_len - 1] = 92;
    let names = path[root_len..]
        .split(|&c| c == 92 || (!verbatim && c == 47))
        .filter(|name| !name.is_empty());
    for name in names.clone() {
        validate_windows_dir_name(name)?;
    }

    let root = fs.open_root(&root)?;
    let root_id = checked_dir_id(fs, &root)?;
    // Keep all ancestors open without delete sharing until traversal finishes.
    let mut chain = vec![(root, root_id)];
    for name in names {
        verify_windows_dir_chain(fs, &chain)?;
        let (parent, _) = chain.last().expect("chain contains the volume root");
        let child = match fs.open_dir(parent, name)? {
            Some(dir) => dir,
            None => {
                // A miss is not permission to create if any ancestor has drifted.
                verify_windows_dir_chain(fs, &chain)?;
                fs.open_or_create_dir(parent, name)?
            }
        };
        let id = checked_dir_id(fs, &child)?;
        if id.volume != root_id.volume {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "directory left the root volume",
            ));
        }
        chain.push((child, id));
    }
    verify_windows_dir_chain(fs, &chain)
}

// ---------------------------------------------------------------------------
// Windows：路径校验 + 句柄级重解析点校验 + MoveFileExW 原子替换
// ---------------------------------------------------------------------------

#[cfg(windows)]
const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
#[cfg(windows)]
const MOVEFILE_WRITE_THROUGH: u32 = 0x8;
#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
#[cfg(windows)]
const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
#[cfg(windows)]
const INVALID_FILE_ATTRIBUTES: u32 = 0xFFFF_FFFF;
#[cfg(windows)]
const OPEN_EXISTING: u32 = 3;
#[cfg(windows)]
const FILE_SHARE_ALL: u32 = 0x7;
#[cfg(windows)]
const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
#[cfg(windows)]
const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
#[cfg(windows)]
const FILE_ATTRIBUTE_TAG_INFO_CLASS: i32 = 9;
#[cfg(windows)]
const GENERIC_READ: u32 = 0x8000_0000;
#[cfg(windows)]
const ERROR_FILE_EXISTS: i32 = 80;
#[cfg(windows)]
const ERROR_ALREADY_EXISTS: i32 = 183;

#[cfg(windows)]
#[repr(C)]
struct FileAttributeTagInfo {
    file_attributes: u32,
    reparse_tag: u32,
}

#[cfg(windows)]
extern "system" {
    fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
    fn GetFileAttributesW(name: *const u16) -> u32;
    fn CreateFileW(
        name: *const u16,
        access: u32,
        share: u32,
        security: *const core::ffi::c_void,
        creation: u32,
        flags: u32,
        template: *mut core::ffi::c_void,
    ) -> *mut core::ffi::c_void;
    fn GetFileInformationByHandleEx(
        file: *mut core::ffi::c_void,
        class: i32,
        info: *mut core::ffi::c_void,
        size: u32,
    ) -> i32;
    fn GetFileType(file: *mut core::ffi::c_void) -> u32;
    fn CloseHandle(h: *mut core::ffi::c_void) -> i32;
}

#[cfg(windows)]
fn wide(p: &Path) -> Vec<u16> {
    p.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

#[cfg(windows)]
fn handle_attribute_tag(h: *mut core::ffi::c_void) -> io::Result<FileAttributeTagInfo> {
    let mut info = FileAttributeTagInfo {
        file_attributes: 0,
        reparse_tag: 0,
    };
    let ok = unsafe {
        GetFileInformationByHandleEx(
            h,
            FILE_ATTRIBUTE_TAG_INFO_CLASS,
            &mut info as *mut FileAttributeTagInfo as *mut core::ffi::c_void,
            std::mem::size_of::<FileAttributeTagInfo>() as u32,
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(info)
}

/// 对**已打开句柄自身**执行 `GetFileInformationByHandleEx(FileAttributeTagInfo)` 校验：
/// 返回 `file_attributes`；若该句柄为重解析点返回 `PermissionDenied`。
/// 直接作用于最终用于读/写的同一个句柄，不依赖第二次路径解析。
#[cfg(windows)]
fn assert_handle_not_reparse(h: *mut core::ffi::c_void, what: &str) -> io::Result<u32> {
    let info = handle_attribute_tag(h)?;
    if info.file_attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            format!("安全拦截：{what}为重解析点，拒绝访问"),
        ));
    }
    Ok(info.file_attributes)
}

#[cfg(windows)]
const FILE_TYPE_DISK: u32 = 1;

#[cfg(windows)]
const DIRECTORY_ACCESS: winfile::FILE_ACCESS_RIGHTS = winfile::FILE_ACCESS_RIGHTS(
    winfile::FILE_TRAVERSE.0 | winfile::FILE_READ_ATTRIBUTES.0 | winfile::SYNCHRONIZE.0,
);

#[cfg(windows)]
struct NativeDirectoryOps;

#[cfg(windows)]
impl WindowsDirectoryOps for NativeDirectoryOps {
    type Handle = fs::File;

    fn open_root(&self, root: &[u16]) -> io::Result<fs::File> {
        let root = OsString::from_wide(root);
        let dir = fs::OpenOptions::new()
            .access_mode(DIRECTORY_ACCESS.0)
            .share_mode(FILE_SHARE_ALL & !FILE_SHARE_DELETE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(Path::new(&root))?;

        // A drive letter can be a SUBST alias for a subdirectory. The open
        // handle must name the volume itself, in the form \\?\Volume{GUID}\.
        let mut resolved = [0; 64];
        let len = unsafe {
            winfile::GetFinalPathNameByHandleW(
                HANDLE(dir.as_raw_handle()),
                &mut resolved,
                winfile::GETFINALPATHNAMEBYHANDLE_FLAGS(
                    winfile::VOLUME_NAME_GUID.0 | winfile::FILE_NAME_OPENED.0,
                ),
            )
        } as usize;
        if len == 0 {
            return Err(io::Error::last_os_error());
        }
        if !(len == 48 || len == 49 && resolved[48] == 92)
            || !resolved[..11].iter().copied().eq(r"\\?\Volume{".encode_utf16())
            || resolved[47] != 125
        {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "drive is not a volume root",
            ));
        }
        Ok(dir)
    }

    fn state(&self, dir: &fs::File) -> io::Result<DirectoryState> {
        let handle = dir.as_raw_handle();
        let info = handle_attribute_tag(handle)?;
        if info.file_attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 || info.reparse_tag != 0 {
            return Ok(DirectoryState::ReparsePoint);
        }
        if info.file_attributes & FILE_ATTRIBUTE_DIRECTORY == 0
            || unsafe { GetFileType(handle) } != FILE_TYPE_DISK
        {
            return Ok(DirectoryState::NotDirectory);
        }

        let mut id = winfile::FILE_ID_INFO::default();
        let ok = unsafe {
            GetFileInformationByHandleEx(
                handle,
                winfile::FileIdInfo.0,
                (&mut id as *mut winfile::FILE_ID_INFO).cast(),
                std::mem::size_of_val(&id) as u32,
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(DirectoryState::Directory(DirectoryId {
            volume: id.VolumeSerialNumber,
            file_id: id.FileId.Identifier,
        }))
    }

    fn open_dir(&self, parent: &fs::File, name: &[u16]) -> io::Result<Option<fs::File>> {
        open_windows_directory_at(parent, name, ntfile::FILE_OPEN)
    }

    fn open_or_create_dir(&self, parent: &fs::File, name: &[u16]) -> io::Result<fs::File> {
        open_windows_directory_at(parent, name, ntfile::FILE_OPEN_IF)?
            .ok_or_else(|| io::ErrorKind::NotFound.into())
    }
}

#[cfg(windows)]
fn open_windows_directory_at(
    parent: &fs::File,
    name: &[u16],
    disposition: ntfile::NTCREATEFILE_CREATE_DISPOSITION,
) -> io::Result<Option<fs::File>> {
    const OBJ_CASE_INSENSITIVE: u32 = 0x40;
    const OBJ_DONT_REPARSE: u32 = 0x1000;
    let len = u16::try_from(std::mem::size_of_val(name)).map_err(|_| io::ErrorKind::InvalidInput)?;
    let name = UNICODE_STRING {
        Length: len,
        MaximumLength: len,
        Buffer: PWSTR(name.as_ptr().cast_mut()),
    };
    let object = OBJECT_ATTRIBUTES {
        Length: std::mem::size_of::<OBJECT_ATTRIBUTES>() as u32,
        RootDirectory: HANDLE(parent.as_raw_handle()),
        ObjectName: &name,
        // Refuse to follow a reparse even if one appears after verification.
        Attributes: OBJ_CASE_INSENSITIVE | OBJ_DONT_REPARSE,
        ..Default::default()
    };
    let mut handle = HANDLE::default();
    let mut io = IO_STATUS_BLOCK::default();
    let status = unsafe {
        ntfile::NtCreateFile(
            &mut handle,
            DIRECTORY_ACCESS,
            &object,
            &mut io,
            None,
            winfile::FILE_ATTRIBUTE_NORMAL,
            winfile::FILE_SHARE_READ | winfile::FILE_SHARE_WRITE,
            disposition,
            ntfile::FILE_DIRECTORY_FILE
                | ntfile::FILE_OPEN_REPARSE_POINT
                | ntfile::FILE_SYNCHRONOUS_IO_NONALERT,
            None,
            0,
        )
    };
    if disposition == ntfile::FILE_OPEN
        && matches!(status, STATUS_OBJECT_NAME_NOT_FOUND | STATUS_NO_SUCH_FILE)
    {
        return Ok(None);
    }
    if status.0 < 0 {
        return Err(io::Error::from_raw_os_error(
            unsafe { RtlNtStatusToDosError(status.0) } as i32,
        ));
    }
    Ok(Some(unsafe { fs::File::from_raw_handle(handle.0) }))
}

#[cfg(windows)]
struct WindowsReadDir {
    file: fs::File,
    _parent: Option<Arc<Self>>,
}

#[cfg(windows)]
impl WindowsReadDir {
    fn open_root(path: &Path) -> io::Result<Self> {
        let file = fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_ALL & !FILE_SHARE_DELETE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)?;
        check_windows_read_handle(&file, true)?;
        Ok(Self { file, _parent: None })
    }
}

#[cfg(windows)]
const FILE_SHARE_DELETE: u32 = 0x4;

#[cfg(windows)]
fn check_windows_read_handle(file: &fs::File, directory: bool) -> io::Result<()> {
    let handle = file.as_raw_handle();
    let attrs = assert_handle_not_reparse(handle, "scan entry")?;
    if (attrs & FILE_ATTRIBUTE_DIRECTORY != 0) != directory
        || unsafe { GetFileType(handle) } != FILE_TYPE_DISK
    {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(())
}

#[cfg(windows)]
#[repr(C)]
struct UnicodeString {
    len: u16,
    max_len: u16,
    buffer: *const u16,
}

#[cfg(windows)]
#[repr(C)]
struct ObjectAttributes {
    length: u32,
    root_directory: std::os::windows::io::RawHandle,
    object_name: *const UnicodeString,
    attributes: u32,
    security_descriptor: *const core::ffi::c_void,
    security_qos: *const core::ffi::c_void,
}

#[cfg(windows)]
#[link(name = "ntdll")]
extern "system" {
    fn NtOpenFile(
        file: *mut std::os::windows::io::RawHandle,
        access: u32,
        object: *const ObjectAttributes,
        io_status: *mut [usize; 2],
        share: u32,
        options: u32,
    ) -> i32;
    fn RtlNtStatusToDosError(status: i32) -> u32;
}

#[cfg(windows)]
fn windows_open_child(
    parent: &fs::File,
    name: &OsStr,
    directory: bool,
    share_delete: bool,
) -> io::Result<fs::File> {
    const DIRECTORY: u32 = 0x1;
    const SYNCHRONOUS_IO_NONALERT: u32 = 0x20;
    const NON_DIRECTORY: u32 = 0x40;
    const OPEN_FOR_BACKUP_INTENT: u32 = 0x4000;
    const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    const SYNCHRONIZE: u32 = 0x0010_0000;
    const OBJ_CASE_INSENSITIVE: u32 = 0x40;
    const OBJ_DONT_REPARSE: u32 = 0x1000;
    let name: Vec<u16> = name.encode_wide().collect();
    if name.iter().any(|&c| matches!(c, 0 | 47 | 58 | 92))
        || matches!(name.last(), Some(32 | 46))
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let len = u16::try_from(name.len() * 2).map_err(|_| io::ErrorKind::InvalidInput)?;
    let name = UnicodeString { len, max_len: len, buffer: name.as_ptr() };
    let object = ObjectAttributes {
        length: std::mem::size_of::<ObjectAttributes>() as u32,
        root_directory: parent.as_raw_handle(),
        object_name: &name,
        attributes: OBJ_CASE_INSENSITIVE | OBJ_DONT_REPARSE,
        security_descriptor: std::ptr::null(),
        security_qos: std::ptr::null(),
    };
    // Native equivalents of BACKUP_SEMANTICS / OPEN_REPARSE_POINT, with
    // RootDirectory set so that no previously verified prefix is reparsed.
    let options = OPEN_REPARSE_POINT | SYNCHRONOUS_IO_NONALERT
        | if directory { DIRECTORY | OPEN_FOR_BACKUP_INTENT } else { NON_DIRECTORY };
    let share = if share_delete { FILE_SHARE_ALL } else { FILE_SHARE_ALL & !FILE_SHARE_DELETE };
    let mut handle = std::ptr::null_mut();
    let mut status_block = [0usize; 2]; // IO_STATUS_BLOCK (status/pointer, information).
    let status = unsafe {
        NtOpenFile(&mut handle, GENERIC_READ | SYNCHRONIZE, &object, &mut status_block, share, options)
    };
    if status < 0 {
        return Err(io::Error::from_raw_os_error(unsafe { RtlNtStatusToDosError(status) } as i32));
    }
    let file = unsafe { fs::File::from_raw_handle(handle) };
    check_windows_read_handle(&file, directory)?;
    Ok(file)
}

#[cfg(windows)]
pub(crate) struct DirNames {
    dir: Arc<WindowsReadDir>,
    buffer: [u64; 512], // FILE_FULL_DIR_INFO records require 8-byte alignment.
    offset: Option<usize>,
    first: bool,
}

#[cfg(windows)]
impl Iterator for DirNames {
    type Item = OsString;

    fn next(&mut self) -> Option<Self::Item> {
        const FILE_FULL_DIRECTORY_INFO: i32 = 14;
        const FILE_FULL_DIRECTORY_RESTART_INFO: i32 = 15;
        // FILE_FULL_DIR_INFO: NextEntryOffset at 0, FileNameLength at 60, FileName at 68.
        const NAME_LEN: usize = 60;
        const NAME: usize = 68;
        loop {
            if self.offset.is_none() {
                let class = if std::mem::take(&mut self.first) {
                    FILE_FULL_DIRECTORY_RESTART_INFO
                } else {
                    FILE_FULL_DIRECTORY_INFO
                };
                let ok = unsafe {
                    GetFileInformationByHandleEx(
                        self.dir.file.as_raw_handle(), class, self.buffer.as_mut_ptr().cast(),
                        std::mem::size_of_val(&self.buffer) as u32,
                    )
                };
                if ok == 0 {
                    return None;
                }
                self.offset = Some(0);
            }
            let offset = self.offset.take()?;
            let bytes = unsafe {
                std::slice::from_raw_parts(self.buffer.as_ptr().cast::<u8>(), std::mem::size_of_val(&self.buffer))
            };
            let record = bytes.get(offset..)?;
            let next = u32::from_le_bytes(record.get(..4)?.try_into().ok()?) as usize;
            let len = u32::from_le_bytes(record.get(NAME_LEN..NAME_LEN + 4)?.try_into().ok()?) as usize;
            let end = NAME.checked_add(len)?;
            if len == 0 || len % 2 != 0 || next != 0 && !(end..record.len()).contains(&next) {
                return None;
            }
            let name: Vec<u16> = record.get(NAME..end)?.chunks_exact(2)
                .map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect();
            self.offset = (next != 0).then(|| offset + next);
            if !matches!(name.as_slice(), [46] | [46, 46]) {
                return Some(OsString::from_wide(&name));
            }
        }
    }
}

/// 打开已存在对象的句柄并用 FileAttributeTagInfo 校验句柄自身非重解析点；
/// 不存在返回 `Ok(false)`，存在且通过校验返回 `Ok(true)`。
#[cfg(windows)]
fn open_handle_not_reparse(p: &Path, dir: bool) -> io::Result<bool> {
    let flags = FILE_FLAG_OPEN_REPARSE_POINT | if dir { FILE_FLAG_BACKUP_SEMANTICS } else { 0 };
    let access = if dir { 0 } else { GENERIC_READ };
    let h = unsafe {
        CreateFileW(
            wide(p).as_ptr(),
            access,
            FILE_SHARE_ALL,
            core::ptr::null(),
            OPEN_EXISTING,
            flags,
            core::ptr::null_mut(),
        )
    };
    if h.is_null() || h == (-1isize as *mut core::ffi::c_void) {
        let e = io::Error::last_os_error();
        if e.kind() == io::ErrorKind::NotFound {
            return Ok(false);
        }
        return Err(e);
    }
    let res = assert_handle_not_reparse(h, "已打开句柄");
    unsafe {
        CloseHandle(h);
    }
    res.map(|_| true)
}

/// 逐级打开 `dir` 的可信根内祖先目录句柄（含 `dir` 自身），校验已打开句柄自身非重解析点。
/// 平台边界：无法 `openat` 锚定，仅能在打开瞬间校验句柄自身属性。
#[cfg(windows)]
fn assert_ancestor_handles_not_reparse(dir: &Path) -> io::Result<()> {
    let comps: Vec<_> = dir.components().collect();
    let start = comps
        .iter()
        .rposition(|c| matches!(c.as_os_str().to_str(), Some("vibepaw") | Some(".vibepaw")))
        .unwrap_or(0);
    let mut cur = PathBuf::new();
    for (i, c) in comps.iter().enumerate() {
        cur.push(c);
        if i < start || is_absolute_drive_prefix(dir, *c) {
            continue;
        }
        open_handle_not_reparse(&cur, true)?;
    }
    Ok(())
}

/// 重解析点校验：目录联接（junction）等不会被 `file_type().is_symlink()` 覆盖。
#[cfg(windows)]
fn is_reparse_point(p: &Path) -> io::Result<bool> {
    let attrs = unsafe { GetFileAttributesW(wide(p).as_ptr()) };
    if attrs == INVALID_FILE_ATTRIBUTES {
        let e = io::Error::last_os_error();
        if e.kind() == io::ErrorKind::NotFound {
            return Ok(false);
        }
        return Err(e);
    }
    Ok(attrs & FILE_ATTRIBUTE_REPARSE_POINT != 0)
}

/// 以 `CREATE_NEW | FILE_FLAG_OPEN_REPARSE_POINT` 创建临时文件；创建成功**立即**
/// 托管进 `TmpFileGuard`（先于句柄重解析点校验），此后任何早退皆由守卫兜底删除
/// `.tmp`。校验通过后返回 `(File, TmpFileGuard)`，调用方按「先 `drop(file)` 关句柄、
/// 再放行守卫清理」的顺序使用，避免 Windows 上句柄锁住 `.tmp` 删除。
#[cfg(windows)]
fn create_checked_tmp_file(dir: &Path, file_name: &str) -> io::Result<(fs::File, TmpFileGuard)> {
    let seq = TEMP_WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = dir.join(format!(".{file_name}.{}.{seq}.tmp", std::process::id()));
    let file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(&tmp_path)?;
    // 创建即托管：下方校验失败早退时守卫兜底删除 .tmp
    let guard = TmpFileGuard::new(tmp_path);
    // 已打开句柄自身校验：临时文件竟是重解析点时立即拒绝，绝不写入敏感字节。
    // Windows 语义：先 drop(file) 关闭句柄，再触发 guard 清理，避免句柄锁住 .tmp 删除
    if let Err(e) = assert_handle_not_reparse(file.as_raw_handle(), "临时文件") {
        drop(file);
        drop(guard);
        return Err(e);
    }
    Ok((file, guard))
}

/// `#[cfg(test)]` 注入钩子（仅 Windows 测试构建存在）：精准覆盖「删不掉 `.tmp`」
/// 与「检查通过后、发布前目标被并发创建」两类竞态路径。
#[cfg(all(windows, test))]
struct TestHooks {
    /// 删除该目录下 `.tmp` 时注入 `PermissionDenied` 失败
    delete_fail_under: Option<PathBuf>,
    /// `write_if_absent_impl` 发布前创建该文件，模拟目标被并发抢先创建
    create_before_publish: Option<PathBuf>,
}

#[cfg(all(windows, test))]
thread_local! {
    static TEST_HOOKS: std::cell::RefCell<Option<TestHooks>> = const { std::cell::RefCell::new(None) };
}

/// `#[cfg(test)]` 发布前钩子：`write_if_absent_impl` 在内核发布前调用，
/// 用于在测试中确定性地模拟「检查与发布之间目标被并发创建」。
#[cfg(all(windows, test))]
fn test_hook_before_publish(path: &Path) -> io::Result<()> {
    let inject = TEST_HOOKS.with(|hooks| {
        hooks.borrow().as_ref().and_then(|h| h.create_before_publish.as_deref()) == Some(path)
    });
    if inject {
        fs::write(path, b"test-race")?;
    }
    Ok(())
}

/// 删除 `.tmp` 的封装点：`#[cfg(test)]` 允许按目录注入删除失败以精准测试
/// 「共享冲突/权限拒绝删不掉 `.tmp`」路径；非测试构建直接 `fs::remove_file`。
#[cfg(windows)]
fn remove_tmp_file(p: &Path) -> io::Result<()> {
    #[cfg(test)]
    {
        let armed = TEST_HOOKS.with(|hooks| {
            hooks.borrow().as_ref().and_then(|h| h.delete_fail_under.as_deref())
                .is_some_and(|dir| p.starts_with(dir))
        });
        if armed {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "测试注入：删除 .tmp 失败",
            ));
        }
    }
    fs::remove_file(p)
}

/// RAII 临时文件清理守卫：临时文件创建成功即托管 `.tmp`。正常未发布路径一律走
/// `cleanup_checked()` 如实上报删除结果（删不掉返回 `Err`，绝不静默吞掉）；
/// `Drop` 仅作异常/早退兜底尽力删除；发布成功（`MoveFileExW` 完成）后 `defuse()` 豁免。
/// 保证任何未成功发布的路径都不遗留含候选凭据的 `.tmp`。
#[cfg(windows)]
struct TmpFileGuard {
    /// `Some`：武装中，`.tmp` 仍待清理；`None`：已解除（发布成功或已受控清理）
    path: Option<PathBuf>,
}

#[cfg(windows)]
impl TmpFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path: Some(path) }
    }

    /// 武装期托管的 `.tmp` 路径（解除武装后不可再取）
    fn path(&self) -> &Path {
        self.path.as_deref().expect("TmpFileGuard 已解除武装")
    }

    /// 发布成功后解除武装：`Drop` 不再删除已移交的 `.tmp` 路径。
    fn defuse(&mut self) {
        self.path = None;
    }

    /// 受控清理（未发布返回的正式出口）：先解除 Drop 兜底（置为 `None`）再删除
    /// `.tmp`；`NotFound` 视为已清理返回 `Ok(())`，其余所有错误如实向上返回 `Err`。
    fn cleanup_checked(mut self) -> io::Result<()> {
        let Some(p) = self.path.take() else {
            return Ok(());
        };
        match remove_tmp_file(&p) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e),
        }
    }
}

#[cfg(windows)]
impl Drop for TmpFileGuard {
    fn drop(&mut self) {
        // 异常/早退兜底：尽力删除，不掩盖正在传播的错误
        if let Some(p) = self.path.take() {
            let _ = remove_tmp_file(&p);
        }
    }
}

/// 防符号链接安全读取文件（限制最大字节数）。不存在返回 `Ok(None)`。
#[cfg(windows)]
fn read_file_impl(path: &Path, max_bytes: usize) -> io::Result<Option<Vec<u8>>> {
    let dir = ensure_file_ancestors_safe(path)?;
    // 打开目标文件之前：先完成祖先目录与父目录句柄级重解析点校验
    assert_ancestor_handles_not_reparse(dir)?;
    match ensure_not_symlink(path, "目标文件")? {
        None => return Ok(None),
        Some(meta) => {
            if !meta.is_file() {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "安全拦截：目标路径不是普通文件",
                ));
            }
            if meta.len() as usize > max_bytes {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    format!("文件体积超过安全上限 ({max_bytes} 字节)"),
                ));
            }
        }
    }

    // FILE_FLAG_OPEN_REPARSE_POINT：打开重解析点本身而非其指向，绝不跟随
    let file = match fs::OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
    {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    // 对最终用于读取的同一个句柄完成校验：非重解析点且为常规文件（排除目录/设备）
    let attrs = assert_handle_not_reparse(file.as_raw_handle(), "目标文件")?;
    if attrs & FILE_ATTRIBUTE_DIRECTORY != 0 {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "安全拦截：目标路径不是普通文件",
        ));
    }
    let mut buf = Vec::new();
    file.take((max_bytes as u64).saturating_add(1))
        .read_to_end(&mut buf)?;
    if buf.len() > max_bytes {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("文件体积超过安全上限 ({max_bytes} 字节)"),
        ));
    }
    Ok(Some(buf))
}

/// 原子安全写入（Windows）：祖先句柄级校验 → 同目录 `CREATE_NEW | FILE_FLAG_OPEN_REPARSE_POINT`
/// 临时文件（已打开句柄自身 FileAttributeTagInfo 校验后**才**写入敏感字节）→ `sync_all` →
/// 校验目标非符号链接/重解析点 → `MoveFileExW` 原子替换；失败自动清理临时文件。
#[cfg(windows)]
fn write_atomic_impl(path: &Path, content: &[u8]) -> io::Result<()> {
    let dir = ensure_file_ancestors_safe(path)?;
    ensure_secure_dir(dir)?;
    // 在创建临时文件或写入任何敏感字节之前：祖先目录与父目录句柄级重解析点校验
    assert_ancestor_handles_not_reparse(dir)?;

    if let Some(meta) = ensure_not_symlink(path, "目标文件")? {
        if !meta.is_file() {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "安全拦截：目标路径不是普通文件，拒绝覆盖",
            ));
        }
    }

    let file_name = path.file_name().and_then(|s| s.to_str()).unwrap_or("file");

    let (mut file, mut guard) = create_checked_tmp_file(dir, file_name)?;
    // 写完即关句柄：任何后续早退 file 均先于 guard 释放，.tmp 删除不被句柄锁住
    let write_res = (|| -> io::Result<()> {
        file.write_all(content)?;
        file.sync_all()
    })();
    drop(file);
    write_res?;

    // rename 前二次校验目标路径非符号链接，防止 TOCTOU 覆盖
    if let Some(meta) = ensure_not_symlink(path, "目标文件")? {
        if !meta.is_file() {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "安全拦截：目标路径不是普通文件，拒绝覆盖",
            ));
        }
    }
    atomic_replace_windows(guard.path(), path)?;
    guard.defuse();
    Ok(())
}

/// Windows 原子替换：使用 Win32 `MoveFileExW`（`MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH`），
/// 替换失败时旧文件 100% 完好；绝不采用「先 remove_file 再 rename」的危险竞态写法。
/// 替换前逐级打开祖先目录句柄（`FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS`）
/// 并用 `GetFileInformationByHandleEx(FileAttributeTagInfo)` 校验已打开句柄自身非重解析点；
/// 目标与临时文件同样校验。平台边界如实界定：Win32 无 `openat`/`renameat` 式句柄锚定原语，
/// 检查与 `MoveFileExW` 之间仍存在固有的路径重解析窗口。
#[cfg(windows)]
fn atomic_replace_windows(tmp: &Path, dst: &Path) -> io::Result<()> {
    if let Some(parent) = dst.parent() {
        assert_ancestor_handles_not_reparse(parent)?;
    }
    if is_reparse_point(dst)? || is_reparse_point(tmp)? {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "安全拦截：目标或临时文件为重解析点，拒绝替换",
        ));
    }
    // 已打开句柄级校验：确认被替换目标与临时文件本身非重解析点
    open_handle_not_reparse(tmp, false)?;
    open_handle_not_reparse(dst, false)?;

    let src_w = wide(tmp);
    let dst_w = wide(dst);
    let ok = unsafe {
        MoveFileExW(
            src_w.as_ptr(),
            dst_w.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

/// 仅当目标文件尚不存在时原子写入（Windows 路径）。
/// 发布步骤使用**不带 `MOVEFILE_REPLACE_EXISTING`** 的
/// `MoveFileExW(tmp, dest, MOVEFILE_WRITE_THROUGH)`：由内核原子保证目标已存在时绝不覆盖，
/// 命中 `ERROR_ALREADY_EXISTS`（183）/ `ERROR_FILE_EXISTS`（80）返回 `Ok(false)`。
/// `.tmp` 由 RAII 守卫托管：除 `MoveFileExW` 发布成功（`defuse()`）之外的任何返回
/// ——含 `Ok(false)`（目标已存在）与一切 `Err`——都 100% 删除临时文件，绝不遗留
/// 含候选凭据的临时文件。
#[cfg(windows)]
fn write_if_absent_impl(path: &Path, content: &[u8]) -> io::Result<bool> {
    let dir = ensure_file_ancestors_safe(path)?;
    ensure_secure_dir(dir)?;
    // 与 write_atomic_impl 一致：任何敏感字节落盘前先完成祖先目录句柄级校验
    assert_ancestor_handles_not_reparse(dir)?;

    if let Some(meta) = ensure_not_symlink(path, "目标文件")? {
        if !meta.is_file() {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "安全拦截：目标路径不是普通文件",
            ));
        }
        return Ok(false);
    }

    let file_name = path.file_name().and_then(|s| s.to_str()).unwrap_or("file");

    let (mut file, mut guard) = create_checked_tmp_file(dir, file_name)?;
    // 写完即关句柄：任何后续早退 file 均先于 guard 释放，.tmp 删除不被句柄锁住
    let write_res = (|| -> io::Result<()> {
        file.write_all(content)?;
        file.sync_all()
    })();
    drop(file);
    write_res?;

    if let Some(meta) = ensure_not_symlink(path, "目标文件")? {
        if !meta.is_file() {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "安全拦截：目标路径不是普通文件",
            ));
        }
        // 目标已存在（检查后到达）：未发布返回前强制校验 .tmp 清理结果——
        // 删不掉时绝不返回 Ok(false)，如实返回 Err
        return guard.cleanup_checked().map(|()| false);
    }

    // 内核级原子拒覆盖：目标在检查与发布之间出现时由内核拒绝，绝不覆盖既有文件
    #[cfg(test)]
    {
        test_hook_before_publish(path)?;
    }
    let src_w = wide(guard.path());
    let dst_w = wide(path);
    let ok = unsafe { MoveFileExW(src_w.as_ptr(), dst_w.as_ptr(), MOVEFILE_WRITE_THROUGH) };
    if ok == 0 {
        let e = io::Error::last_os_error();
        return match e.raw_os_error() {
            Some(ERROR_FILE_EXISTS) | Some(ERROR_ALREADY_EXISTS) => {
                // 并发已创建目标：未发布，.tmp 删不掉时如实返回 Err 而非 Ok(false)
                guard.cleanup_checked().map(|()| false)
            }
            _ => Err(e),
        };
    }
    guard.defuse();
    Ok(true)
}

/// 安全移除普通文件（Windows 路径）。
#[cfg(windows)]
fn remove_file_impl(path: &Path) -> io::Result<()> {
    let _ = ensure_file_ancestors_safe(path)?;
    match ensure_not_symlink(path, "待清理文件")? {
        None => Ok(()),
        Some(meta) => {
            if !meta.is_file() {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "安全拦截：待清理路径不是普通文件",
                ));
            }
            match fs::remove_file(path) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
                Err(e) => Err(e),
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 公共 API（签名跨平台稳定；Unix 走 fd 锚定实现，Windows 走句柄校验实现）
// ---------------------------------------------------------------------------

/// 防符号链接安全读取文件（限制最大字节数）。不存在返回 `Ok(None)`。
pub fn read_file_no_symlink(path: &Path, max_bytes: usize) -> io::Result<Option<Vec<u8>>> {
    #[cfg(unix)]
    {
        read_file_unix(path, max_bytes)
    }
    #[cfg(windows)]
    {
        read_file_impl(path, max_bytes)
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (path, max_bytes);
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "safe_fs unsupported platform",
        ))
    }
}

/// 防符号链接安全读取 UTF-8 文本文件（限制最大字节数）。不存在返回 `Ok(None)`。
pub fn read_to_string_no_symlink(path: &Path, max_bytes: usize) -> io::Result<Option<String>> {
    match read_file_no_symlink(path, max_bytes)? {
        None => Ok(None),
        Some(bytes) => String::from_utf8(bytes)
            .map(Some)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e)),
    }
}

/// 原子安全写入文件：
/// 1. 校验父目录非符号链接并以 `0700` 确保存在；
/// 2. 校验目标路径若存在必须为普通文件且非符号链接；
/// 3. 同目录下以 `create_new` + `0600` + `O_NOFOLLOW` 创建临时文件，写入后 `sync_all`；
/// 4. `rename` 前二次校验目标路径非符号链接，原子替换；失败自动清理临时文件。
/// Unix 侧全部基于可信父目录句柄执行 `openat`/`renameat`/`fsync`，
/// 全程不再把拼接后的完整路径交给第二次路径解析。
pub fn write_atomic_0600(path: &Path, content: &[u8]) -> io::Result<()> {
    #[cfg(unix)]
    {
        write_atomic_unix(path, content)
    }
    #[cfg(windows)]
    {
        write_atomic_impl(path, content)
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (path, content);
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "safe_fs unsupported platform",
        ))
    }
}

/// 仅当目标文件尚不存在时原子写入（`0600` + 防符号链接 + 不覆盖已有文件）。
/// 若目标已存在且为普通文件，返回 `Ok(false)`；新建成功返回 `Ok(true)`。
pub fn write_if_absent_0600(path: &Path, content: &[u8]) -> io::Result<bool> {
    #[cfg(unix)]
    {
        write_if_absent_unix(path, content)
    }
    #[cfg(windows)]
    {
        write_if_absent_impl(path, content)
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (path, content);
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "safe_fs unsupported platform",
        ))
    }
}

/// 安全移除普通文件（拒绝移除符号链接指向的目标；若路径本身是符号链接则报错拒绝）。
/// 不存在视作已删除返回 `Ok(())`。
pub fn remove_file_no_symlink(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        remove_file_unix(path)
    }
    #[cfg(windows)]
    {
        remove_file_impl(path)
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = path;
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "safe_fs unsupported platform",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::BTreeMap;

    type DirectoryCall = (&'static str, usize, String);

    #[derive(Default)]
    struct DirectoryModel {
        states: RefCell<Vec<DirectoryState>>,
        entries: RefCell<BTreeMap<(usize, String), usize>>,
        calls: RefCell<Vec<DirectoryCall>>,
        roots: RefCell<Vec<String>>,
        junction: Option<(usize, usize)>,
        drift_on_miss: Option<(usize, DirectoryId)>,
    }

    impl DirectoryModel {
        fn new() -> Self {
            Self {
                states: RefCell::new(vec![Self::directory(0)]),
                ..Self::default()
            }
        }

        fn directory(handle: usize) -> DirectoryState {
            DirectoryState::Directory(DirectoryId {
                volume: 1,
                file_id: (handle as u128 + 1).to_le_bytes(),
            })
        }

        fn add_dir(&self, parent: usize, name: &str) -> usize {
            let mut states = self.states.borrow_mut();
            let handle = states.len();
            states.push(Self::directory(handle));
            assert!(self
                .entries
                .borrow_mut()
                .insert((parent, name.into()), handle)
                .is_none());
            handle
        }

        fn resolved_parent(&self, parent: usize) -> usize {
            match self.junction {
                Some((junction, target)) if parent == junction => target,
                _ => parent,
            }
        }

        fn walk(&self, path: &str) -> io::Result<()> {
            ensure_windows_directory(self, &path.encode_utf16().collect::<Vec<_>>())
        }
    }

    impl WindowsDirectoryOps for DirectoryModel {
        type Handle = usize;

        fn open_root(&self, root: &[u16]) -> io::Result<usize> {
            self.roots.borrow_mut().push(String::from_utf16(root).unwrap());
            Ok(0)
        }

        fn state(&self, dir: &usize) -> io::Result<DirectoryState> {
            Ok(self.states.borrow()[*dir])
        }

        fn open_dir(&self, parent: &usize, name: &[u16]) -> io::Result<Option<usize>> {
            let name = String::from_utf16(name).unwrap();
            self.calls.borrow_mut().push(("open", *parent, name.clone()));
            let entry = self.entries.borrow()
                .get(&(self.resolved_parent(*parent), name))
                .copied();
            if entry.is_none() {
                if let Some((ancestor, identity)) = self.drift_on_miss {
                    self.states.borrow_mut()[ancestor] = DirectoryState::Directory(identity);
                }
            }
            Ok(entry)
        }

        fn open_or_create_dir(&self, parent: &usize, name: &[u16]) -> io::Result<usize> {
            let name = String::from_utf16(name).unwrap();
            self.calls.borrow_mut().push(("create", *parent, name.clone()));
            Ok(self.add_dir(self.resolved_parent(*parent), &name))
        }
    }

    #[test]
    fn directory_walk_rejects_a_high_junction_or_invalid_ancestor_without_side_effects() {
        use io::ErrorKind::{InvalidInput, PermissionDenied};
        for (state, kind) in [
            (DirectoryState::ReparsePoint, PermissionDenied),
            (DirectoryState::NotDirectory, InvalidInput),
            (DirectoryState::Directory(DirectoryId { volume: 2, file_id: [7; 16] }), PermissionDenied),
        ] {
            let mut fs = DirectoryModel::new();
            let ancestor = fs.add_dir(0, "ancestor");
            let target = fs.add_dir(0, "target");
            fs.junction = Some((ancestor, target));
            fs.states.borrow_mut()[ancestor] = state;
            let target_child = fs.add_dir(target, "unchanged");
            fs.add_dir(target_child, "nested");
            let before = fs.entries.borrow().clone();

            let result = fs.walk(r"\\?\C:\ancestor\missing_parent\missing_child");
            assert_eq!(result.unwrap_err().kind(), kind);
            assert_eq!(*fs.calls.borrow(), [("open", 0, "ancestor".to_owned())]);
            assert_eq!(*fs.entries.borrow(), before);
        }
    }

    #[test]
    fn directory_walk_rejects_high_ancestor_identity_drift_before_creating() {
        for identity in [
            DirectoryId { volume: 2, file_id: 2u128.to_le_bytes() },
            DirectoryId { volume: 1, file_id: [7; 16] },
        ] {
            let mut fs = DirectoryModel::new();
            let ancestor = fs.add_dir(0, "ancestor");
            let parent = fs.add_dir(ancestor, "verified");
            fs.drift_on_miss = Some((ancestor, identity));
            let before = fs.entries.borrow().clone();

            let result = fs.walk(r"\\?\C:\ancestor\verified\missing_parent\missing_child");
            assert_eq!(result.unwrap_err().kind(), io::ErrorKind::PermissionDenied);
            assert_eq!(*fs.calls.borrow(), [
                ("open", 0, "ancestor".to_owned()),
                ("open", ancestor, "verified".to_owned()),
                ("open", parent, "missing_parent".to_owned()),
            ]);
            assert_eq!(*fs.entries.borrow(), before);
        }
    }

    #[test]
    fn directory_walk_keeps_the_verbatim_root_and_creates_relative_to_each_parent() {
        let fs = DirectoryModel::new();
        let parent = fs.add_dir(0, "existing");
        fs.walk(r"\\?\C:\existing\missing_parent\missing_child").unwrap();

        let entries = fs.entries.borrow();
        let created_parent = entries[&(parent, "missing_parent".to_owned())];
        assert!(entries.contains_key(&(created_parent, "missing_child".to_owned())));
        assert_eq!(entries.len(), 3);
        assert_eq!(*fs.roots.borrow(), [r"\\?\C:\"]);
        assert_eq!(*fs.calls.borrow(), [
            ("open", 0, "existing".to_owned()),
            ("open", parent, "missing_parent".to_owned()),
            ("create", parent, "missing_parent".to_owned()),
            ("open", created_parent, "missing_child".to_owned()),
            ("create", created_parent, "missing_child".to_owned()),
        ]);
    }

    #[test]
    fn directory_walk_rejects_invalid_path_syntax_before_opening_or_creating() {
        let fs = DirectoryModel::new();
        for path in [
            r"\\?\C:",
            r"C:relative",
            r"C:\missing\..\child",
            r"\\?\C:\missing\child/other",
            r"\\?\C:\missing\name:stream",
            r"C:\missing\CON.txt",
            r"C:\missing\name.",
        ] {
            assert_eq!(fs.walk(path).unwrap_err().kind(), io::ErrorKind::InvalidInput, "{path}");
        }
        assert!(fs.roots.borrow().is_empty());
        assert!(fs.calls.borrow().is_empty());
        assert!(fs.entries.borrow().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn read_dir_handle_refuses_symlink_ancestors_children_and_files() {
        use std::os::unix::fs::symlink;

        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let sessions = root.join("real/sessions");
        let child = sessions.join("child");
        fs::create_dir_all(&child).unwrap();
        fs::write(child.join("regular"), b"fixture").unwrap();
        symlink(root.join("real"), root.join("alias")).unwrap();
        symlink("child", sessions.join("linked-child")).unwrap();
        symlink("regular", child.join("linked-file")).unwrap();

        assert!(ReadDirHandle::open(&root.join("alias/sessions/child")).is_err());
        let parent = ReadDirHandle::open(&sessions).unwrap();
        fs::rename(&sessions, root.join("renamed-sessions")).unwrap();
        let entries: Vec<_> = parent.names().unwrap().collect();
        assert!(entries.contains(&OsString::from("child")));
        assert!(entries.contains(&OsString::from("linked-child")));
        assert!(parent.open_dir(OsStr::new("linked-child")).is_err());
        let child = parent.open_dir(OsStr::new("child")).unwrap();
        assert!(child.names().unwrap().any(|name| name == "linked-file"));
        assert!(child.open_file(OsStr::new("linked-file")).is_err());
        let mut bytes = String::new();
        child.open_file(OsStr::new("regular")).unwrap().read_to_string(&mut bytes).unwrap();
        assert_eq!(bytes, "fixture");
    }

    #[test]
    fn write_atomic_sets_0600_and_roundtrips() {
        let dir = tempfile::tempdir().unwrap();
        let nested = dir.path().join("vibepaw").join("bridge");
        let file = nested.join("secret.txt");
        write_atomic_0600(&file, b"hello-secret").unwrap();
        let read = read_to_string_no_symlink(&file, 1024).unwrap().unwrap();
        assert_eq!(read, "hello-secret");

        #[cfg(unix)]
        {
            assert_eq!(
                fs::symlink_metadata(&file).unwrap().permissions().mode() & 0o777,
                0o600
            );
            assert_eq!(
                fs::symlink_metadata(&nested).unwrap().permissions().mode() & 0o777,
                0o700
            );
        }

        // 覆盖写后保持 0600 且内容更新
        write_atomic_0600(&file, b"rotated-secret").unwrap();
        assert_eq!(
            read_to_string_no_symlink(&file, 1024).unwrap().unwrap(),
            "rotated-secret"
        );
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_file_and_symlink_parent_dir() {
        use std::os::unix::fs::symlink;

        let dir = tempfile::tempdir().unwrap();
        let victim = dir.path().join("victim.txt");
        fs::write(&victim, "original").unwrap();

        // 1. 目标文件是符号链接：读、写、删均应拒绝且不破坏 victim
        let link_file = dir.path().join("link.json");
        symlink(&victim, &link_file).unwrap();
        assert!(write_atomic_0600(&link_file, b"pwned").is_err());
        assert!(read_to_string_no_symlink(&link_file, 1024).is_err());
        assert!(remove_file_no_symlink(&link_file).is_err());
        assert_eq!(fs::read_to_string(&victim).unwrap(), "original");

        // 2. 父目录是符号链接：拒绝写入与读取
        let real_dir = dir.path().join("real_dir");
        fs::create_dir(&real_dir).unwrap();
        let link_dir = dir.path().join("link_dir");
        symlink(&real_dir, &link_dir).unwrap();
        let through_link = link_dir.join("data.json");
        assert!(write_atomic_0600(&through_link, b"nope").is_err());
        assert!(read_to_string_no_symlink(&through_link, 1024).is_err());
        assert!(!real_dir.join("data.json").exists());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_ancestor_within_trusted_root() {
        use std::os::unix::fs::symlink;

        let dir = tempfile::tempdir().unwrap();
        let vibepaw = dir.path().join("vibepaw");
        let real = vibepaw.join("real");
        fs::create_dir_all(&real).unwrap();
        // 可信根内「中间级」祖先（非末级、非直接父级）被替换为软链也必须拒绝
        let link_top = vibepaw.join("link_top");
        symlink(&real, &link_top).unwrap();
        let deep = link_top.join("mid").join("data.json");
        assert!(write_atomic_0600(&deep, b"nope").is_err());
        assert!(read_to_string_no_symlink(&deep, 1024).is_err());
        assert!(!real.join("mid").join("data.json").exists());
    }

    #[test]
    fn enforces_max_read_size() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("big.bin");
        write_atomic_0600(&file, &[b'a'; 256]).unwrap();
        assert!(read_file_no_symlink(&file, 128).is_err());
        assert_eq!(read_file_no_symlink(&file, 256).unwrap().unwrap().len(), 256);
    }

    #[cfg(unix)]
    #[test]
    fn unix_write_if_absent_and_remove_roundtrip_and_cleanup() {
        let dir = tempfile::tempdir().unwrap();
        let nested = dir.path().join("vibepaw").join("bridge");
        let file = nested.join("obs.key");

        // write_if_absent：第一次创建成功，第二次不覆盖
        assert!(write_if_absent_0600(&file, b"key-1").unwrap());
        assert!(!write_if_absent_0600(&file, b"key-2").unwrap());
        assert_eq!(
            read_to_string_no_symlink(&file, 1024).unwrap().unwrap(),
            "key-1"
        );

        // remove_file_no_symlink：删除后读返回 None，幂等
        remove_file_no_symlink(&file).unwrap();
        assert!(read_file_no_symlink(&file, 1024).unwrap().is_none());
        remove_file_no_symlink(&file).unwrap();

        // 目录型目标：写与删一律拒绝
        let dir_target = nested.join("a-dir");
        fs::create_dir_all(&dir_target).unwrap();
        assert!(write_atomic_0600(&dir_target, b"x").is_err());
        assert!(remove_file_no_symlink(&dir_target).is_err());
        assert!(read_file_no_symlink(&dir_target, 16).is_err());

        // 临时文件失败清理：同名 .tmp 残骸被 openat(EXCL) 拒绝后不污染终态
        let victim = nested.join("note.txt");
        write_atomic_0600(&victim, b"final").unwrap();
        assert!(!nested
            .read_dir()
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().contains(".tmp")));
        assert_eq!(
            read_to_string_no_symlink(&victim, 1024).unwrap().unwrap(),
            "final"
        );
    }

    #[cfg(unix)]
    #[test]
    fn unix_rejects_symlink_swap_between_write_calls() {
        use std::os::unix::fs::symlink;

        let dir = tempfile::tempdir().unwrap();
        let nested = dir.path().join("vibepaw").join("bridge");
        let file = nested.join("cfg.json");
        write_atomic_0600(&file, b"good").unwrap();

        // 静态软链替换目标后：openat/fstatat 均不跟随，写入被拒绝且原文件不破坏
        fs::remove_file(&file).unwrap();
        let victim = dir.path().join("victim.txt");
        fs::write(&victim, "keep").unwrap();
        symlink(&victim, &file).unwrap();
        assert!(write_atomic_0600(&file, b"pwned").is_err());
        assert_eq!(fs::read_to_string(&victim).unwrap(), "keep");
        // 拒绝路径不留临时文件残骸
        assert!(!nested
            .read_dir()
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().contains(".tmp")));
    }

    #[cfg(windows)]
    fn mk_junction(link: &Path, target: &Path) {
        let status = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .status()
            .unwrap();
        assert!(status.success(), "mklink /J failed");
    }

    /// Windows 静态 junction（目录联接）拒止：`file_type().is_symlink()` 覆盖不到的重解析点，
    /// 由句柄级 `GetFileInformationByHandleEx(FileAttributeTagInfo)` 校验拦截；
    /// 仅静态校验，不构成并发 TOCTOU 竞态证明。
    #[cfg(windows)]
    #[test]
    fn windows_rejects_junction_reparse_points() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("vibepaw").join("real");
        fs::create_dir_all(&real).unwrap();

        // 1. 可信根内「中间级」祖先为 junction：写/读一律拒绝，绝不写入联接指向的真实目录
        let junc_top = dir.path().join("vibepaw").join("junc_top");
        mk_junction(&junc_top, &real);
        let through_junction = junc_top.join("bridge").join("cfg.json");
        assert!(write_atomic_0600(&through_junction, b"nope").is_err());
        assert!(write_if_absent_0600(&through_junction, b"nope").is_err());
        assert!(read_to_string_no_symlink(&through_junction, 1024).is_err());
        assert!(!real.join("bridge").join("cfg.json").exists());

        // 2. 目标路径本身是 junction（目录联接）：写/读/删一律拒绝
        let junc_target = dir.path().join("vibepaw").join("target_junc");
        mk_junction(&junc_target, &real);
        assert!(write_atomic_0600(&junc_target, b"x").is_err());
        assert!(read_to_string_no_symlink(&junc_target, 16).is_err());
        assert!(remove_file_no_symlink(&junc_target).is_err());

        let canonical = dir.path().canonicalize().unwrap().join("vibepaw");
        let through_junction = canonical.join(r"junc_top\bridge\cfg.json");
        assert!(write_atomic_0600(&through_junction, b"nope").is_err());
        assert!(write_if_absent_0600(&through_junction, b"nope").is_err());
        assert!(read_to_string_no_symlink(&through_junction, 1024).is_err());
        assert!(!real.join("bridge").join("cfg.json").exists());

        assert!(ReadDirHandle::open(&canonical.join("junc_top/bridge")).is_err());
        let parent = ReadDirHandle::open(&canonical).unwrap();
        assert!(parent.names().unwrap().any(|name| name == "real"));
        assert!(parent.open_dir(OsStr::new("target_junc")).is_err());
        let child = parent.open_dir(OsStr::new("real")).unwrap();
        fs::write(real.join("fixture"), b"ok").unwrap();
        let mut bytes = Vec::new();
        child.open_file(OsStr::new("fixture")).unwrap().read_to_end(&mut bytes).unwrap();
        assert_eq!(bytes, b"ok");
    }

    #[cfg(windows)]
    #[test]
    fn windows_ensure_secure_dir_refuses_a_high_junction_without_creating_descendants() {
        fn snapshot_tree(root: &Path) -> Vec<PathBuf> {
            let mut dirs = vec![root.to_path_buf()];
            let mut entries = Vec::new();
            while let Some(dir) = dirs.pop() {
                for entry in fs::read_dir(dir).unwrap() {
                    let entry = entry.unwrap();
                    let path = entry.path();
                    if entry.file_type().unwrap().is_dir() {
                        dirs.push(path.clone());
                    }
                    entries.push(path);
                }
            }
            entries.sort_unstable();
            entries
        }

        let temp = tempfile::tempdir().unwrap();
        let verbatim = temp.path().canonicalize().unwrap();
        let units: Vec<_> = verbatim.as_os_str().encode_wide().collect();
        assert!(units.starts_with(&[92, 92, 63, 92]));
        let plain = PathBuf::from(OsString::from_wide(&units[4..]));
        let target = plain.join("target");
        fs::create_dir(&target).unwrap();
        mk_junction(&plain.join("ancestor_junction"), &target);
        assert!(snapshot_tree(&target).is_empty());

        for (root, control) in [(&verbatim, "verbatim_control"), (&plain, "plain_control")] {
            let clean = root.join(control).join("missing_parent").join("missing_child");
            ensure_secure_dir(&clean).unwrap();
            assert!(clean.is_dir());

            let nested = root
                .join("ancestor_junction")
                .join("missing_parent")
                .join("missing_child");
            assert!(ensure_secure_dir(&nested).is_err(), "accepted {nested:?}");
            assert!(
                snapshot_tree(&target).is_empty(),
                "changed the junction target for {nested:?}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn windows_verbatim_drive_paths_roundtrip_without_a_named_trusted_root() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().canonicalize().unwrap().join("bridge");
        let key = dir.join("obs.key");

        ensure_secure_dir(&dir).unwrap();
        assert!(write_if_absent_0600(&key, b"original").unwrap());
        assert!(!write_if_absent_0600(&key, b"must not overwrite").unwrap());
        assert_eq!(
            read_file_no_symlink(&key, 32).unwrap().as_deref(),
            Some(b"original".as_slice())
        );
        write_atomic_0600(&key, b"rotated").unwrap();
        assert_eq!(
            read_file_no_symlink(&key, 32).unwrap().as_deref(),
            Some(b"rotated".as_slice())
        );
        remove_file_no_symlink(&key).unwrap();
        assert_eq!(read_file_no_symlink(&key, 32).unwrap(), None);
    }

    /// 删除 `.tmp` 失败时 `write_if_absent_impl` 绝不返回 `Ok(false)`：
    /// 注入「检查通过后、发布前目标被并发创建」+「`.tmp` 删除失败」，
    /// 真实走完内核 `ERROR_ALREADY_EXISTS` → `cleanup_checked` → 注入失败，
    /// 必须如实返回 `Err`（共享冲突/权限拒绝删不掉 `.tmp` 不得被静默吞掉）。
    #[cfg(windows)]
    #[test]
    fn windows_tmp_cleanup_failure_returns_err_not_ok_false() {
        let dir = tempfile::tempdir().unwrap();
        let nested = dir.path().join("vibepaw").join("bridge");
        let file = nested.join("obs.key");

        ensure_secure_dir(&nested).unwrap();
        TEST_HOOKS.with(|hooks| hooks.replace(Some(TestHooks {
            delete_fail_under: Some(nested.clone()),
            create_before_publish: Some(file.clone()),
        })));
        // A peer test publishing on another thread must not trigger this fixture.
        let peer = nested.join("peer.key");
        std::thread::scope(|scope| {
            assert!(scope.spawn(|| write_if_absent_impl(&peer, b"peer"))
                .join().unwrap().unwrap());
        });
        let peer_left_target_absent = !file.exists();
        let res = write_if_absent_impl(&file, b"candidate-key");
        TEST_HOOKS.with(|hooks| hooks.replace(None));
        assert!(peer_left_target_absent, "another writer leaked into this test");
        assert!(res.is_err(), "删除 .tmp 失败时不得返回 Ok(false)");
        assert_eq!(res.unwrap_err().kind(), io::ErrorKind::PermissionDenied);

        // 发布目标内容来自竞态到达者（未被覆盖）；残留 .tmp 人工清理
        assert_eq!(fs::read_to_string(&file).unwrap(), "test-race");
        let leftovers: Vec<_> = fs::read_dir(&nested)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert_eq!(leftovers.len(), 1, "注入删除失败后 .tmp 应残留供断言");
        for e in leftovers {
            let _ = fs::remove_file(e.path());
        }
    }
}
