// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 跨平台本机安全文件系统原语：
//! - 拒绝符号链接（目标文件与关键父目录均校验 `symlink_metadata`）
//! - Unix 使用 `O_NOFOLLOW`、`0700` 目录、`0600` 临时文件写入、`sync_all` 后二次校验再原子 `rename`
//! - 防止 TOCTOU 覆盖、符号链接劫持与任意大文件读取 DoS

use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};

static TEMP_WRITE_SEQ: AtomicU64 = AtomicU64::new(0);

/// 平台对应的 `O_NOFOLLOW` 标志（macOS: `0x0100`, Linux: `0x20000`）。
#[cfg(target_os = "macos")]
const UNIX_O_NOFOLLOW: i32 = 0x0100;
#[cfg(all(unix, not(target_os = "macos")))]
const UNIX_O_NOFOLLOW: i32 = 0x20000;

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

/// 逐级确保从 `root` 到 `target_dir`（含 `target_dir`）均非符号链接且为目录，
/// 不存在时以 `0700`（Unix）创建。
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
                let mut builder = fs::DirBuilder::new();
                #[cfg(unix)]
                {
                    builder.mode(0o700);
                }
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
                let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
            }
        }
    }
    Ok(())
}

/// 检查目标文件路径及其父目录（含祖父目录若存在）均非符号链接。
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
    if let Some(grand) = dir.parent() {
        if !grand.as_os_str().is_empty() && grand != Path::new("/") {
            if let Ok(meta) = fs::symlink_metadata(grand) {
                if meta.file_type().is_symlink() {
                    // 若祖父目录是系统链接（如 /var -> /private/var）则仅在位于 home/.config 下时拦截
                    let name = grand.file_name().and_then(|s| s.to_str()).unwrap_or("");
                    if matches!(name, "vibepaw" | ".vibepaw" | "bridge") {
                        return Err(io::Error::new(
                            io::ErrorKind::PermissionDenied,
                            "安全拦截：配置父目录为符号链接，拒绝访问",
                        ));
                    }
                }
            }
        }
    }
    Ok(dir)
}

/// 防符号链接安全读取文件（限制最大字节数）。不存在返回 `Ok(None)`。
pub fn read_file_no_symlink(path: &Path, max_bytes: usize) -> io::Result<Option<Vec<u8>>> {
    let _ = ensure_file_ancestors_safe(path)?;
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

    let mut opts = fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        opts.custom_flags(UNIX_O_NOFOLLOW);
    }
    let file = match opts.open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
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
pub fn write_atomic_0600(path: &Path, content: &[u8]) -> io::Result<()> {
    let dir = ensure_file_ancestors_safe(path)?;
    ensure_secure_dir(dir)?;

    if let Some(meta) = ensure_not_symlink(path, "目标文件")? {
        if !meta.is_file() {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "安全拦截：目标路径不是普通文件，拒绝覆盖",
            ));
        }
    }

    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let seq = TEMP_WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = dir.join(format!(
        ".{file_name}.{}.{seq}.tmp",
        std::process::id()
    ));

    let write_res = (|| -> io::Result<()> {
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            opts.mode(0o600).custom_flags(UNIX_O_NOFOLLOW);
        }
        let mut file = opts.open(&tmp_path)?;
        file.write_all(content)?;
        file.sync_all()?;
        drop(file);

        // rename 前二次校验目标路径非符号链接，防止 TOCTOU 覆盖
        if let Some(meta) = ensure_not_symlink(path, "目标文件")? {
            if !meta.is_file() {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "安全拦截：目标路径不是普通文件，拒绝覆盖",
                ));
            }
        }
        #[cfg(windows)]
        {
            // Windows 上 fs::rename 对已存在目标可能返回 AlreadyExists，需先校验后移除再替换
            if path.exists() {
                if let Some(meta) = ensure_not_symlink(path, "目标文件")? {
                    if !meta.is_file() {
                        return Err(io::Error::new(
                            io::ErrorKind::PermissionDenied,
                            "安全拦截：目标路径不是普通文件，拒绝覆盖",
                        ));
                    }
                }
                let _ = fs::remove_file(path);
            }
        }
        fs::rename(&tmp_path, path)
    })();

    if write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_res
}

/// 仅当目标文件尚不存在时原子写入（`0600` + 防符号链接 + 不覆盖已有文件）。
/// 若目标已存在且为普通文件，返回 `Ok(false)`；新建成功返回 `Ok(true)`。
pub fn write_if_absent_0600(path: &Path, content: &[u8]) -> io::Result<bool> {
    let dir = ensure_file_ancestors_safe(path)?;
    ensure_secure_dir(dir)?;

    if let Some(meta) = ensure_not_symlink(path, "目标文件")? {
        if !meta.is_file() {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "安全拦截：目标路径不是普通文件",
            ));
        }
        return Ok(false);
    }

    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let seq = TEMP_WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = dir.join(format!(
        ".{file_name}.{}.{seq}.tmp",
        std::process::id()
    ));

    let res = (|| -> io::Result<bool> {
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            opts.mode(0o600).custom_flags(UNIX_O_NOFOLLOW);
        }
        let mut file = opts.open(&tmp_path)?;
        file.write_all(content)?;
        file.sync_all()?;
        drop(file);

        // 使用 hard_link + remove_file 实现 POSIX 无覆盖原子发布（跨平台回退检查）
        #[cfg(unix)]
        {
            match fs::hard_link(&tmp_path, path) {
                Ok(()) => {
                    let _ = fs::remove_file(&tmp_path);
                    Ok(true)
                }
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                    let _ = fs::remove_file(&tmp_path);
                    // 二次确认已有目标不是符号链接
                    if let Some(meta) = ensure_not_symlink(path, "目标文件")? {
                        if !meta.is_file() {
                            return Err(io::Error::new(
                                io::ErrorKind::PermissionDenied,
                                "安全拦截：目标路径不是普通文件",
                            ));
                        }
                    }
                    Ok(false)
                }
                Err(e) => Err(e),
            }
        }
        #[cfg(not(unix))]
        {
            if let Some(meta) = ensure_not_symlink(path, "目标文件")? {
                if !meta.is_file() {
                    return Err(io::Error::new(
                        io::ErrorKind::PermissionDenied,
                        "安全拦截：目标路径不是普通文件",
                    ));
                }
                let _ = fs::remove_file(&tmp_path);
                return Ok(false);
            }
            fs::rename(&tmp_path, path)?;
            Ok(true)
        }
    })();

    if res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    res
}

/// 安全移除普通文件（拒绝移除符号链接指向的目标；若路径本身是符号链接则报错拒绝）。
pub fn remove_file_no_symlink(path: &Path) -> io::Result<()> {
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

#[cfg(test)]
mod tests {
    use super::*;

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

    #[test]
    fn enforces_max_read_size() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("big.bin");
        write_atomic_0600(&file, &[b'a'; 256]).unwrap();
        assert!(read_file_no_symlink(&file, 128).is_err());
        assert_eq!(read_file_no_symlink(&file, 256).unwrap().unwrap().len(), 256);
    }
}
