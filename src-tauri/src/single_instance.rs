// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Cross-platform, OS-enforced single-instance lock & handoff.
//!
//! - **Windows**: Primary enforcement uses a per-session kernel Named Mutex
//!   (`Local\VibePaw.SingleInstance.v1`) so duplicate launches are blocked even
//!   across different install paths, missing/differing `LOCALAPPDATA`, UAC
//!   elevation boundaries, or deleted lock files. A secondary `fs2` file lock
//!   preserves mutual exclusion with older `v2.0.0–v2.1.3` builds and handles
//!   `ERROR_LOCK_VIOLATION` (`os error 33`) explicitly.
//! - **macOS / Unix**: Always resolves one canonical per-user directory (never
//!   splitting between `XDG_RUNTIME_DIR` and `HOME` on macOS, and never using
//!   PID in fallback paths) and verifies `(dev, ino)` after `flock` so an
//!   unlinked lock file can never split-brain into multiple pets.
//! - Normal second launches atomically hand off their arguments and exit;
//!   `--relaunch` waits briefly for the outgoing primary process to release.

use fs2::FileExt;
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const INSTANCE_DIR: &str = "vibepaw-instance-v1";
const LOCK_FILE: &str = "instance.lock";
const REQUEST_POLL: Duration = Duration::from_millis(180);
const RELAUNCH_WAIT: Duration = Duration::from_secs(8);
const MAX_INODE_RETRIES: usize = 16;

#[derive(Debug, Serialize, Deserialize)]
struct HandoffRequest {
    args: Vec<String>,
}

pub(crate) enum AcquireResult {
    Primary(SingleInstanceGuard),
    Secondary,
}

#[cfg(target_os = "windows")]
struct WindowsInstanceMutex(std::os::windows::io::OwnedHandle);

#[cfg(target_os = "windows")]
impl Drop for WindowsInstanceMutex {
    fn drop(&mut self) {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::HANDLE;
        use windows::Win32::System::Threading::ReleaseMutex;
        let _ = unsafe { ReleaseMutex(HANDLE(self.0.as_raw_handle())) };
    }
}

#[cfg(target_os = "windows")]
enum WindowsMutexAcquire {
    Owned(WindowsInstanceMutex),
    Contended,
}

#[cfg(target_os = "windows")]
fn acquire_windows_mutex(wait_timeout: Duration) -> Result<WindowsMutexAcquire, String> {
    use std::os::windows::io::FromRawHandle;
    use windows::core::w;
    use windows::Win32::Foundation::{
        ERROR_ACCESS_DENIED, WAIT_ABANDONED, WAIT_OBJECT_0, WAIT_TIMEOUT,
    };
    use windows::Win32::System::Threading::{CreateMutexW, WaitForSingleObject};

    // Session-scoped kernel mutex: blocks duplicates across all install paths,
    // env variations, and file cleanup within the same user logon session.
    let handle = match unsafe { CreateMutexW(None, false, w!("Local\\VibePaw.SingleInstance.v1")) } {
        Ok(h) => h,
        Err(err) if err.code() == ERROR_ACCESS_DENIED.to_hresult() => {
            // An elevated primary instance owns this session mutex with a stricter DACL.
            return Ok(WindowsMutexAcquire::Contended);
        }
        Err(err) => return Err(format!("无法创建 Windows 单实例互斥量: {err}")),
    };
    let owned = unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(handle.0) };
    let wait_ms = wait_timeout.as_millis().min(u32::MAX as u128) as u32;
    let wait = unsafe { WaitForSingleObject(handle, wait_ms) };
    if wait == WAIT_OBJECT_0 || wait == WAIT_ABANDONED {
        Ok(WindowsMutexAcquire::Owned(WindowsInstanceMutex(owned)))
    } else if wait == WAIT_TIMEOUT {
        // Do not release a mutex we do not own; dropping `owned` simply closes our handle.
        drop(owned);
        Ok(WindowsMutexAcquire::Contended)
    } else {
        drop(owned);
        Err(format!("等待 Windows 单实例互斥量失败: {:?}", wait))
    }
}

/// The held OS lock(s) are intentionally stored in Tauri state for the full
/// process lifetime. Dropping them permits a waiting `--relaunch` process to
/// become the primary instance.
pub(crate) struct SingleInstanceGuard {
    request_dir: PathBuf,
    _lock: File,
    #[cfg(target_os = "windows")]
    _windows_mutex: Option<WindowsInstanceMutex>,
}

#[cfg(unix)]
fn passwd_home_dir() -> Option<PathBuf> {
    use std::ffi::CStr;
    unsafe {
        let pw = libc::getpwuid(libc::geteuid());
        if pw.is_null() || (*pw).pw_dir.is_null() {
            return None;
        }
        let raw = CStr::from_ptr((*pw).pw_dir).to_string_lossy();
        if raw.is_empty() {
            None
        } else {
            Some(PathBuf::from(raw.as_ref()))
        }
    }
}

fn non_empty_path(val: Option<OsString>) -> Option<PathBuf> {
    val.filter(|v| !v.is_empty()).map(PathBuf::from)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PlatformKind {
    Windows,
    MacOs,
    OtherUnix,
}

fn resolve_instance_dir(
    platform: PlatformKind,
    local_app_data: Option<OsString>,
    user_profile: Option<OsString>,
    xdg_runtime: Option<OsString>,
    home: Option<OsString>,
    passwd_home: Option<PathBuf>,
    uid: u32,
    temp_dir: &Path,
) -> PathBuf {
    match platform {
        PlatformKind::Windows => {
            if let Some(root) = non_empty_path(local_app_data) {
                return root.join("VibePaw").join(INSTANCE_DIR);
            }
            if let Some(profile) = non_empty_path(user_profile) {
                return profile
                    .join("AppData")
                    .join("Local")
                    .join("VibePaw")
                    .join(INSTANCE_DIR);
            }
            // Deterministic shared fallback — NEVER include PID in lock path.
            temp_dir.join("VibePaw").join(INSTANCE_DIR)
        }
        PlatformKind::MacOs => {
            // On macOS, intentionally ignore XDG_RUNTIME_DIR so Finder, LaunchAgent,
            // Spotlight, and terminal/IDE launches always converge on the exact same lock.
            if let Some(root) = non_empty_path(home).or(passwd_home) {
                return root.join(".vibepaw").join(INSTANCE_DIR);
            }
            temp_dir
                .join(format!("vibepaw-uid-{uid}"))
                .join(INSTANCE_DIR)
        }
        PlatformKind::OtherUnix => {
            if let Some(root) = non_empty_path(xdg_runtime) {
                return root.join(INSTANCE_DIR);
            }
            if let Some(root) = non_empty_path(home).or(passwd_home) {
                return root.join(".vibepaw").join(INSTANCE_DIR);
            }
            temp_dir
                .join(format!("vibepaw-uid-{uid}"))
                .join(INSTANCE_DIR)
        }
    }
}

fn instance_dir() -> PathBuf {
    let platform = if cfg!(target_os = "windows") {
        PlatformKind::Windows
    } else if cfg!(target_os = "macos") {
        PlatformKind::MacOs
    } else {
        PlatformKind::OtherUnix
    };
    #[cfg(unix)]
    let (passwd_home, uid) = (passwd_home_dir(), unsafe { libc::geteuid() });
    #[cfg(not(unix))]
    let (passwd_home, uid) = (None, 0);

    resolve_instance_dir(
        platform,
        std::env::var_os("LOCALAPPDATA"),
        std::env::var_os("USERPROFILE"),
        std::env::var_os("XDG_RUNTIME_DIR"),
        std::env::var_os("HOME"),
        passwd_home,
        uid,
        &std::env::temp_dir(),
    )
}

fn ensure_instance_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|err| format!("无法创建单实例目录: {err}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))
            .map_err(|err| format!("无法收紧单实例目录权限: {err}"))?;
        let metadata = fs::metadata(dir).map_err(|err| format!("无法检查单实例目录: {err}"))?;
        if metadata.uid() != unsafe { libc::geteuid() }
            || metadata.permissions().mode() & 0o077 != 0
        {
            return Err("单实例目录不是当前用户私有目录".to_string());
        }
    }
    Ok(())
}

fn is_relaunch(args: &[String]) -> bool {
    args.iter().any(|arg| arg == "--relaunch")
}

/// On Windows, `fs2::FileExt::try_lock_exclusive` returns `ERROR_LOCK_VIOLATION`
/// (os error 33), whose `ErrorKind` is `Other` rather than `WouldBlock`.
fn is_lock_contended(err: &std::io::Error) -> bool {
    if err.kind() == ErrorKind::WouldBlock {
        return true;
    }
    let raw = err.raw_os_error();
    if raw.is_some() && raw == fs2::lock_contended_error().raw_os_error() {
        return true;
    }
    // Windows ERROR_SHARING_VIOLATION (32) & ERROR_LOCK_VIOLATION (33)
    matches!(raw, Some(32 | 33))
}

#[cfg(unix)]
fn lock_file_matches_path(lock: &File, lock_path: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let Ok(fd_meta) = lock.metadata() else {
        return false;
    };
    let Ok(path_meta) = fs::metadata(lock_path) else {
        return false;
    };
    fd_meta.dev() == path_meta.dev() && fd_meta.ino() == path_meta.ino()
}

fn write_handoff_request(dir: &Path, args: Vec<String>) -> Result<(), String> {
    let request = serde_json::to_vec(&HandoffRequest { args })
        .map_err(|err| format!("无法编码单实例启动请求: {err}"))?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let stem = format!("request-{}-{stamp}", std::process::id());
    let temp = dir.join(format!("{stem}.tmp"));
    let ready = dir.join(format!("{stem}.json"));
    fs::write(&temp, request).map_err(|err| format!("无法写入单实例启动请求: {err}"))?;
    if let Err(err) = fs::rename(&temp, &ready) {
        let _ = fs::remove_file(&temp);
        return Err(format!("无法提交单实例启动请求: {err}"));
    }
    Ok(())
}

fn cleanup_stale_tmp_files(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) == Some("tmp") {
            let _ = fs::remove_file(&path);
        }
    }
}

fn acquire_file_lock_in_dir(
    dir: &Path,
    args: Vec<String>,
    relaunch_wait: Duration,
) -> Result<AcquireResult, String> {
    ensure_instance_dir(dir)?;
    let lock_path = dir.join(LOCK_FILE);
    let relaunch = is_relaunch(&args);
    let started = Instant::now();
    let mut inode_retries = 0usize;

    loop {
        let mut lock = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .open(&lock_path)
            .map_err(|err| format!("无法打开单实例锁: {err}"))?;

        match lock.try_lock_exclusive() {
            Ok(()) => {
                #[cfg(unix)]
                if !lock_file_matches_path(&lock, &lock_path) {
                    drop(lock);
                    inode_retries += 1;
                    if inode_retries >= MAX_INODE_RETRIES {
                        return Err("单实例锁文件持续变化，已中止启动以防多开".to_string());
                    }
                    thread::sleep(Duration::from_millis(20));
                    continue;
                }
                let _ = inode_retries;
                let _ = lock.set_len(0);
                let _ = write!(lock, "{}\n", std::process::id());
                let _ = lock.flush();
                cleanup_stale_tmp_files(dir);
                return Ok(AcquireResult::Primary(SingleInstanceGuard {
                    request_dir: dir.to_path_buf(),
                    _lock: lock,
                    #[cfg(target_os = "windows")]
                    _windows_mutex: None,
                }));
            }
            Err(err) if is_lock_contended(&err) => {
                if relaunch && started.elapsed() < relaunch_wait {
                    thread::sleep(Duration::from_millis(80));
                    continue;
                }
                let _ = write_handoff_request(dir, args);
                return Ok(AcquireResult::Secondary);
            }
            Err(err) => return Err(format!("无法获取单实例锁: {err}")),
        }
    }
}

pub(crate) fn acquire() -> Result<AcquireResult, String> {
    let dir = instance_dir();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let relaunch = is_relaunch(&args);

    #[cfg(target_os = "windows")]
    let windows_mutex = {
        let wait = if relaunch {
            RELAUNCH_WAIT
        } else {
            Duration::ZERO
        };
        match acquire_windows_mutex(wait)? {
            WindowsMutexAcquire::Owned(mutex) => Some(mutex),
            WindowsMutexAcquire::Contended => {
                if ensure_instance_dir(&dir).is_ok() {
                    let _ = write_handoff_request(&dir, args);
                }
                return Ok(AcquireResult::Secondary);
            }
        }
    };

    #[cfg(not(target_os = "windows"))]
    let _ = relaunch;

    let result = acquire_file_lock_in_dir(&dir, args, RELAUNCH_WAIT)?;
    #[cfg(target_os = "windows")]
    let result = match result {
        AcquireResult::Primary(mut guard) => {
            guard._windows_mutex = windows_mutex;
            AcquireResult::Primary(guard)
        }
        AcquireResult::Secondary => {
            drop(windows_mutex);
            AcquireResult::Secondary
        }
    };
    Ok(result)
}

impl SingleInstanceGuard {
    /// Polls immutable, atomically renamed request files. The callback runs
    /// on a small background thread and must hand work back to Tauri's main
    /// runtime when it touches windows or app state.
    pub(crate) fn start_handoff_poller<F>(&self, callback: F)
    where
        F: Fn(Vec<String>) + Send + Sync + 'static,
    {
        let dir = self.request_dir.clone();
        let callback = std::sync::Arc::new(callback);
        let _ = thread::Builder::new()
            .name("vibepaw-single-instance".to_string())
            .spawn(move || loop {
                thread::sleep(REQUEST_POLL);
                let Ok(entries) = fs::read_dir(&dir) else {
                    continue;
                };
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
                        continue;
                    }
                    let parsed = fs::read(&path)
                        .ok()
                        .and_then(|bytes| serde_json::from_slice::<HandoffRequest>(&bytes).ok());
                    let _ = fs::remove_file(&path);
                    if let Some(request) = parsed {
                        callback(request.args);
                    }
                }
            });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_relaunch_argument_enables_wait_mode() {
        assert!(is_relaunch(&["--relaunch".to_string()]));
        assert!(!is_relaunch(&["--updated".to_string()]));
        assert!(!is_relaunch(&[]));
    }

    #[test]
    fn lock_contention_matches_would_block_and_windows_lock_violation() {
        assert!(is_lock_contended(&std::io::Error::from(
            ErrorKind::WouldBlock
        )));
        assert!(is_lock_contended(&fs2::lock_contended_error()));
        assert!(is_lock_contended(&std::io::Error::from_raw_os_error(33)));
        assert!(is_lock_contended(&std::io::Error::from_raw_os_error(32)));
        assert!(!is_lock_contended(&std::io::Error::from(
            ErrorKind::NotFound
        )));
    }

    #[test]
    fn instance_dir_is_deterministic_never_uses_pid_and_macos_ignores_xdg_runtime() {
        let tmp = Path::new("/tmp/test-root");

        // macOS: Finder (no XDG_RUNTIME_DIR) and Terminal (with XDG_RUNTIME_DIR) MUST share the same lock dir
        let mac_finder = resolve_instance_dir(
            PlatformKind::MacOs,
            None,
            None,
            None,
            Some(OsString::from("/Users/alice")),
            Some(PathBuf::from("/Users/alice")),
            501,
            tmp,
        );
        let mac_term = resolve_instance_dir(
            PlatformKind::MacOs,
            None,
            None,
            Some(OsString::from("/tmp/xdg-501")),
            Some(OsString::from("/Users/alice")),
            Some(PathBuf::from("/Users/alice")),
            501,
            tmp,
        );
        assert_eq!(mac_finder, mac_term);
        assert_eq!(mac_finder, PathBuf::from("/Users/alice/.vibepaw/vibepaw-instance-v1"));

        // Missing HOME on macOS falls back to passwd home, then deterministic uid dir (never PID)
        let mac_no_home = resolve_instance_dir(
            PlatformKind::MacOs,
            None,
            None,
            None,
            None,
            None,
            501,
            tmp,
        );
        assert_eq!(mac_no_home, tmp.join("vibepaw-uid-501").join(INSTANCE_DIR));
        assert!(!mac_no_home
            .to_string_lossy()
            .contains(&std::process::id().to_string()));

        // Windows: LOCALAPPDATA -> USERPROFILE\AppData\Local -> deterministic temp\VibePaw (never PID)
        let win_local = resolve_instance_dir(
            PlatformKind::Windows,
            Some(OsString::from(r"C:\Users\Alice\AppData\Local")),
            Some(OsString::from(r"C:\Users\Alice")),
            None,
            None,
            None,
            0,
            tmp,
        );
        assert_eq!(
            win_local,
            PathBuf::from(r"C:\Users\Alice\AppData\Local")
                .join("VibePaw")
                .join(INSTANCE_DIR)
        );
        let win_fallback = resolve_instance_dir(
            PlatformKind::Windows,
            None,
            None,
            None,
            None,
            None,
            0,
            tmp,
        );
        assert_eq!(win_fallback, tmp.join("VibePaw").join(INSTANCE_DIR));
        assert!(!win_fallback
            .to_string_lossy()
            .contains(&std::process::id().to_string()));
    }

    #[test]
    fn second_instance_hands_off_and_relaunch_waits_for_primary_drop() {
        let dir = tempfile::tempdir().expect("temp dir");
        let primary = match acquire_file_lock_in_dir(dir.path(), vec![], Duration::from_millis(50))
            .expect("primary")
        {
            AcquireResult::Primary(g) => g,
            AcquireResult::Secondary => panic!("first acquire must be primary"),
        };

        // Normal second launch immediately yields Secondary and writes handoff JSON
        let second = acquire_file_lock_in_dir(
            dir.path(),
            vec!["--updated".into()],
            Duration::from_millis(500),
        )
        .expect("secondary");
        assert!(matches!(second, AcquireResult::Secondary));
        let has_req = fs::read_dir(dir.path())
            .expect("read dir")
            .flatten()
            .any(|e| e.path().extension().and_then(|s| s.to_str()) == Some("json"));
        assert!(has_req, "secondary launch must emit handoff request");

        // Relaunch waits for primary to drop, then cleanly takes over Primary
        let dir_path = dir.path().to_path_buf();
        let dropper = thread::spawn(move || {
            thread::sleep(Duration::from_millis(120));
            drop(primary);
        });
        let relaunched = acquire_file_lock_in_dir(
            &dir_path,
            vec!["--relaunch".into()],
            Duration::from_secs(2),
        )
        .expect("relaunch");
        dropper.join().expect("dropper");
        assert!(matches!(relaunched, AcquireResult::Primary(_)));
    }

    #[test]
    fn handoff_request_round_trips_through_atomic_rename() {
        let dir = tempfile::tempdir().expect("temp dir");
        write_handoff_request(dir.path(), vec!["--updated".into(), "--quit".into()])
            .expect("write request");
        let path = fs::read_dir(dir.path())
            .expect("read dir")
            .flatten()
            .map(|entry| entry.path())
            .find(|path| path.extension().and_then(|ext| ext.to_str()) == Some("json"))
            .expect("request file");
        let request: HandoffRequest =
            serde_json::from_slice(&fs::read(path).expect("request bytes")).expect("request");
        assert_eq!(request.args, ["--updated", "--quit"]);
    }
}
