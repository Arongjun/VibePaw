// SPDX-License-Identifier: GPL-3.0-only

use super::{restore_or_guard, wide_nul, Key};
use std::ffi::{c_void, OsString};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::PathBuf;
use windows::core::{w, PCWSTR, PWSTR};
use windows::Win32::Foundation::{HANDLE, WAIT_OBJECT_0};
use windows::Win32::Security::{
    DuplicateTokenEx, EqualSid, GetTokenInformation, SecurityImpersonation, TokenElevation,
    TokenPrimary, TokenUser, TOKEN_ACCESS_MASK, TOKEN_ASSIGN_PRIMARY, TOKEN_DUPLICATE,
    TOKEN_ELEVATION, TOKEN_QUERY, TOKEN_USER,
};
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::System::Registry::KEY_SET_VALUE;
use windows::Win32::System::Threading::{
    CreateProcessWithTokenW, GetCurrentProcess, GetExitCodeProcess, OpenProcess, OpenProcessToken,
    WaitForSingleObject, CREATE_UNICODE_ENVIRONMENT, LOGON_WITH_PROFILE, PROCESS_INFORMATION,
    PROCESS_QUERY_LIMITED_INFORMATION, STARTUPINFOW,
};
use windows::Win32::UI::Shell::{FOLDERID_RoamingAppData, SHGetKnownFolderPath, KF_FLAG_DEFAULT};
use windows::Win32::UI::WindowsAndMessaging::{GetShellWindow, GetWindowThreadProcessId};

const CHILD_ARG: &str = "--restore-cursors-for-uninstall-child";
const PRESERVE_DATA: i32 = 2;

fn token(process: HANDLE, access: TOKEN_ACCESS_MASK) -> windows::core::Result<OwnedHandle> {
    let mut token = HANDLE::default();
    unsafe {
        OpenProcessToken(process, access, &mut token)?;
        Ok(OwnedHandle::from_raw_handle(token.0))
    }
}

fn user(token: &OwnedHandle) -> windows::core::Result<Vec<usize>> {
    let token = HANDLE(token.as_raw_handle());
    let mut size = 0;
    let _ = unsafe { GetTokenInformation(token, TokenUser, None, 0, &mut size) };
    let mut buffer = vec![0usize; (size as usize).div_ceil(std::mem::size_of::<usize>())];
    unsafe {
        GetTokenInformation(
            token,
            TokenUser,
            Some(buffer.as_mut_ptr().cast()),
            size,
            &mut size,
        )?;
    }
    Ok(buffer)
}

fn elevated(token: &OwnedHandle) -> windows::core::Result<bool> {
    let mut value = TOKEN_ELEVATION::default();
    let mut size = 0;
    unsafe {
        GetTokenInformation(
            HANDLE(token.as_raw_handle()),
            TokenElevation,
            Some((&mut value as *mut TOKEN_ELEVATION).cast()),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut size,
        )?;
    }
    Ok(value.TokenIsElevated != 0)
}

fn same_user(left: &OwnedHandle, right: &OwnedHandle) -> windows::core::Result<bool> {
    let left = user(left)?;
    let right = user(right)?;
    unsafe {
        let left_sid = (*left.as_ptr().cast::<TOKEN_USER>()).User.Sid;
        let right_sid = (*right.as_ptr().cast::<TOKEN_USER>()).User.Sid;
        Ok(EqualSid(left_sid, right_sid).is_ok())
    }
}

fn as_shell(shell_process: HANDLE) -> Result<i32, Box<dyn std::error::Error>> {
    let shell = token(shell_process, TOKEN_DUPLICATE | TOKEN_QUERY)?;
    let mut primary = HANDLE::default();
    unsafe {
        DuplicateTokenEx(
            HANDLE(shell.as_raw_handle()),
            TOKEN_ASSIGN_PRIMARY | TOKEN_DUPLICATE | TOKEN_QUERY,
            None,
            SecurityImpersonation,
            TokenPrimary,
            &mut primary,
        )?;
    }
    let primary = unsafe { OwnedHandle::from_raw_handle(primary.0) };
    let exe = std::env::current_exe()?;
    let path = exe.as_os_str().encode_wide();
    let application = wide_nul(path.clone());
    let quote = u16::from(b'"');
    let mut command = wide_nul(
        [quote]
            .into_iter()
            .chain(path)
            .chain([quote, u16::from(b' ')])
            .chain(CHILD_ARG.encode_utf16()),
    );
    let mut desktop = wide_nul("winsta0\\default".encode_utf16());
    let start = STARTUPINFOW {
        cb: std::mem::size_of::<STARTUPINFOW>() as u32,
        lpDesktop: PWSTR(desktop.as_mut_ptr()),
        ..Default::default()
    };
    let mut child = PROCESS_INFORMATION::default();
    unsafe {
        CreateProcessWithTokenW(
            HANDLE(primary.as_raw_handle()),
            LOGON_WITH_PROFILE,
            PCWSTR(application.as_ptr()),
            PWSTR(command.as_mut_ptr()),
            CREATE_UNICODE_ENVIRONMENT,
            None,
            PCWSTR::null(),
            &start,
            &mut child,
        )?;
        let process = OwnedHandle::from_raw_handle(child.hProcess.0);
        let _thread = OwnedHandle::from_raw_handle(child.hThread.0);
        let handle = HANDLE(process.as_raw_handle());
        if WaitForSingleObject(handle, 45_000) != WAIT_OBJECT_0 {
            return Err("Timed out waiting for interactive-user cursor recovery".into());
        }
        let mut code = 1;
        GetExitCodeProcess(handle, &mut code)?;
        Ok(code as i32)
    }
}

fn run(spawn_as_shell: bool) -> Result<i32, Box<dyn std::error::Error>> {
    let mut pid = 0;
    let shell = unsafe { GetShellWindow() };
    if shell.is_invalid() || unsafe { GetWindowThreadProcessId(shell, Some(&mut pid)) } == 0 {
        return Err("Could not identify this session's interactive Windows shell".into());
    }
    let shell = unsafe {
        OwnedHandle::from_raw_handle(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)?.0)
    };
    let handle = HANDLE(shell.as_raw_handle());
    let own_token = token(unsafe { GetCurrentProcess() }, TOKEN_QUERY)?;
    let shell_token = token(handle, TOKEN_QUERY)?;
    let same_account = same_user(&own_token, &shell_token)?;
    if !same_account || elevated(&own_token)? != elevated(&shell_token)? {
        if !spawn_as_shell {
            return Err("Cursor recovery is not running as the interactive Windows user".into());
        }
        let code = as_shell(handle)?;
        return Ok(if code == 0 && !same_account {
            PRESERVE_DATA
        } else {
            code
        });
    }

    // Resolve the profile under the verified token, never through the elevated installer's env.
    let roaming = unsafe {
        SHGetKnownFolderPath(&FOLDERID_RoamingAppData, KF_FLAG_DEFAULT, HANDLE::default())?
    };
    let app_data = unsafe {
        let folder = PathBuf::from(OsString::from_wide(roaming.as_wide()));
        CoTaskMemFree(Some(roaming.as_ptr() as *const c_void));
        folder.join("com.arong.vibepaw")
    };
    let referenced = restore_or_guard(&app_data, false)?;
    for key in [
        w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run"),
        w!("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run"),
    ] {
        if let Ok(Some(key)) = Key::open(key, KEY_SET_VALUE) {
            let _ = key.write("VibePaw", &Default::default());
        }
    }
    Ok(if referenced { PRESERVE_DATA } else { 0 })
}

pub(in super::super) fn uninstall_entry(spawn_as_shell: bool) -> i32 {
    match run(spawn_as_shell) {
        Ok(code) => code,
        Err(err) => {
            eprintln!("Windows cursor uninstall: {err}");
            1
        }
    }
}
