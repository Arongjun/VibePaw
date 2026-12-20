// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Small, dependency-light single-instance handoff.
//!
//! The lock is held for the entire application lifetime. A normal second
//! launch writes its arguments into a private temporary request directory and
//! exits. The primary process polls that directory and lets the application
//! decide how to handle the request. Relaunches wait briefly for the old
//! process to release the lock, which avoids the macOS `open -n` duplicate
//! process race.

use fs2::FileExt;
use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::ErrorKind;
use std::path::PathBuf;
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const INSTANCE_DIR: &str = "vibepaw-instance-v1";
const LOCK_FILE: &str = "instance.lock";
const REQUEST_POLL: Duration = Duration::from_millis(180);
const RELAUNCH_WAIT: Duration = Duration::from_secs(5);

#[derive(Debug, Serialize, Deserialize)]
struct HandoffRequest {
    args: Vec<String>,
}

pub(crate) enum AcquireResult {
    Primary(SingleInstanceGuard),
    Secondary,
}

/// The held file lock is intentionally stored in Tauri state for the full
/// process lifetime. Dropping it permits a waiting `--relaunch` process to
/// become the primary instance.
pub(crate) struct SingleInstanceGuard {
    request_dir: PathBuf,
    _lock: File,
}

fn instance_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Some(root) = std::env::var_os("LOCALAPPDATA") {
            return PathBuf::from(root).join("VibePaw").join(INSTANCE_DIR);
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(root) = std::env::var_os("XDG_RUNTIME_DIR") {
            return PathBuf::from(root).join(INSTANCE_DIR);
        }
        if let Some(root) = std::env::var_os("HOME") {
            return PathBuf::from(root).join(".vibepaw").join(INSTANCE_DIR);
        }
    }
    std::env::temp_dir().join(format!("{INSTANCE_DIR}-{}", std::process::id()))
}

fn ensure_instance_dir(dir: &std::path::Path) -> Result<(), String> {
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

fn write_handoff_request(dir: &std::path::Path, args: Vec<String>) -> Result<(), String> {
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

pub(crate) fn acquire() -> Result<AcquireResult, String> {
    let dir = instance_dir();
    ensure_instance_dir(&dir)?;
    let lock_path = dir.join(LOCK_FILE);
    let lock = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .open(&lock_path)
        .map_err(|err| format!("无法打开单实例锁: {err}"))?;

    let args: Vec<String> = std::env::args().skip(1).collect();
    let relaunch = is_relaunch(&args);
    let started = std::time::Instant::now();
    loop {
        match lock.try_lock_exclusive() {
            Ok(()) => {
                return Ok(AcquireResult::Primary(SingleInstanceGuard {
                    request_dir: dir,
                    _lock: lock,
                }));
            }
            Err(err) if err.kind() == ErrorKind::WouldBlock => {
                if relaunch && started.elapsed() < RELAUNCH_WAIT {
                    thread::sleep(Duration::from_millis(80));
                    continue;
                }
                write_handoff_request(&dir, args)?;
                return Ok(AcquireResult::Secondary);
            }
            Err(err) => return Err(format!("无法获取单实例锁: {err}")),
        }
    }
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
