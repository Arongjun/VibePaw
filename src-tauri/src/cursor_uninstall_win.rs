// SPDX-License-Identifier: GPL-3.0-only

use super::super::uninstall_policy::{
    dispatch_verified_user, restore_verified_user, InteractiveIdentity, TokenIdentity,
    PRESERVE_DATA,
};
use super::{restore_or_guard, wide_nul, Key};
use crate::autostart::AUTOSTART_ENTRY_NAME;
use std::ffi::{c_void, OsString};
use std::os::windows::ffi::OsStringExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::PathBuf;
use std::process::Command;
use windows::core::{w, PCWSTR, PWSTR};
use windows::Win32::Foundation::{ERROR_INSUFFICIENT_BUFFER, ERROR_NO_TOKEN, HANDLE};
use windows::Win32::Security::{
    GetLengthSid, GetTokenInformation, IsValidSid, IsWellKnownSid, LookupAccountNameW, SidTypeUser,
    TokenElevation, TokenElevationType, TokenIntegrityLevel, TokenSessionId, TokenUser,
    WinBuiltinAdministratorsSid, WinLocalServiceSid, WinLocalSystemSid, WinNetworkServiceSid, PSID,
    SID_NAME_USE, TOKEN_ELEVATION, TOKEN_ELEVATION_TYPE, TOKEN_INFORMATION_CLASS,
    TOKEN_MANDATORY_LABEL, TOKEN_QUERY, TOKEN_USER,
};
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::System::Registry::KEY_SET_VALUE;
use windows::Win32::System::RemoteDesktop::{
    ProcessIdToSessionId, WTSDomainName, WTSFreeMemory, WTSGetActiveConsoleSessionId,
    WTSQuerySessionInformationW, WTSUserName, WTS_CURRENT_SERVER_HANDLE, WTS_INFO_CLASS,
};
use windows::Win32::System::SystemInformation::GetSystemWindowsDirectoryW;
use windows::Win32::System::Threading::{
    GetCurrentProcess, GetCurrentProcessId, GetCurrentThread, OpenProcess, OpenProcessToken,
    OpenThreadToken, QueryFullProcessImageNameW, PROCESS_NAME_FORMAT,
    PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Shell::{FOLDERID_RoamingAppData, SHGetKnownFolderPath, KF_FLAG_DEFAULT};
use windows::Win32::UI::WindowsAndMessaging::{GetShellWindow, GetWindowThreadProcessId};

fn token(process: HANDLE) -> windows::core::Result<OwnedHandle> {
    let mut token = HANDLE::default();
    unsafe {
        OpenProcessToken(process, TOKEN_QUERY, &mut token)?;
        Ok(OwnedHandle::from_raw_handle(token.0))
    }
}

fn token_value<T: Default>(token: HANDLE, class: TOKEN_INFORMATION_CLASS) -> Option<T> {
    let mut value = T::default();
    let expected = std::mem::size_of::<T>() as u32;
    let mut got = 0;
    unsafe {
        GetTokenInformation(
            token,
            class,
            Some((&mut value as *mut T).cast()),
            expected,
            &mut got,
        )
        .ok()?;
    }
    (got == expected).then_some(value)
}

fn token_bytes(token: HANDLE, class: TOKEN_INFORMATION_CLASS) -> Option<Vec<usize>> {
    let mut size = 0;
    let error = unsafe { GetTokenInformation(token, class, None, 0, &mut size) }.err()?;
    if error.code() != ERROR_INSUFFICIENT_BUFFER.to_hresult() || !(16..=4096).contains(&size) {
        return None;
    }
    let mut got = 0;
    let mut buffer = vec![0usize; (size as usize).div_ceil(std::mem::size_of::<usize>())];
    unsafe {
        GetTokenInformation(
            token,
            class,
            Some(buffer.as_mut_ptr().cast()),
            size,
            &mut got,
        )
        .ok()?;
    }
    (got == size).then_some(buffer)
}

unsafe fn sid_bytes(sid: PSID) -> Option<Vec<u8>> {
    if sid.0.is_null() || !IsValidSid(sid).as_bool() {
        return None;
    }
    Some(std::slice::from_raw_parts(sid.0.cast(), GetLengthSid(sid) as usize).to_vec())
}

fn read_token(token: &OwnedHandle) -> Option<TokenIdentity> {
    let token = HANDLE(token.as_raw_handle());
    let user = token_bytes(token, TokenUser)?;
    let label = token_bytes(token, TokenIntegrityLevel)?;
    let (sid, integrity) = unsafe {
        (
            sid_bytes((*user.as_ptr().cast::<TOKEN_USER>()).User.Sid)?,
            sid_bytes((*label.as_ptr().cast::<TOKEN_MANDATORY_LABEL>()).Label.Sid)?,
        )
    };
    // A mandatory label is S-1-16-<RID>, not an arbitrary account SID.
    let rid = integrity
        .strip_prefix(&[1, 1, 0, 0, 0, 0, 0, 16])?
        .try_into()
        .ok()?;
    Some(TokenIdentity {
        sid,
        session: token_value::<u32>(token, TokenSessionId)?,
        integrity_rid: u32::from_le_bytes(rid),
        elevated: token_value::<TOKEN_ELEVATION>(token, TokenElevation)?.TokenIsElevated != 0,
        elevation_type: token_value::<TOKEN_ELEVATION_TYPE>(token, TokenElevationType)?.0,
    })
}

fn session_string(session: u32, class: WTS_INFO_CLASS) -> Option<Vec<u16>> {
    let mut ptr = PWSTR::null();
    let mut size = 0;
    unsafe {
        WTSQuerySessionInformationW(
            WTS_CURRENT_SERVER_HANDLE,
            session,
            class,
            &mut ptr,
            &mut size,
        )
        .ok()?;
        let result = if !ptr.is_null() && size % 2 == 0 && (4..=2048).contains(&size) {
            let wide = std::slice::from_raw_parts(ptr.as_ptr(), size as usize / 2);
            wide.strip_suffix(&[0])
                .filter(|units| !units.contains(&0) && !units.contains(&u16::from(b'\\')))
                .map(<[u16]>::to_vec)
        } else {
            None
        };
        WTSFreeMemory(ptr.as_ptr().cast());
        result
    }
}

fn session_user_sid(session: u32) -> Option<Vec<u8>> {
    let domain = session_string(session, WTSDomainName)?;
    let user = session_string(session, WTSUserName)?;
    let account = wide_nul(domain.into_iter().chain([u16::from(b'\\')]).chain(user));
    let mut storage = [0usize; 16];
    let sid = PSID(storage.as_mut_ptr().cast());
    let mut sid_len = std::mem::size_of_val(&storage) as u32;
    let mut resolved_domain = [0u16; 512];
    let mut domain_len = resolved_domain.len() as u32;
    let mut kind = SID_NAME_USE::default();
    unsafe {
        LookupAccountNameW(
            PCWSTR::null(),
            PCWSTR(account.as_ptr()),
            sid,
            &mut sid_len,
            PWSTR(resolved_domain.as_mut_ptr()),
            &mut domain_len,
            &mut kind,
        )
        .ok()?;
        if kind != SidTypeUser
            || [
                WinLocalSystemSid,
                WinLocalServiceSid,
                WinNetworkServiceSid,
                WinBuiltinAdministratorsSid,
            ]
            .into_iter()
            .any(|kind| IsWellKnownSid(sid, kind).as_bool())
        {
            return None;
        }
        sid_bytes(sid)
    }
}

fn explorer_image(process: HANDLE) -> Option<()> {
    let mut root = [0u16; 260];
    let mut image = [0u16; 260];
    let mut image_len = image.len() as u32;
    let len = unsafe { GetSystemWindowsDirectoryW(Some(&mut root)) } as usize;
    if len == 0 || len >= root.len() {
        return None;
    }
    unsafe {
        QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_FORMAT(0),
            PWSTR(image.as_mut_ptr()),
            &mut image_len,
        )
        .ok()?;
    }
    let expected = PathBuf::from(OsString::from_wide(&root[..len])).join("explorer.exe");
    expected
        .as_os_str()
        .eq_ignore_ascii_case(&OsString::from_wide(&image[..image_len as usize]))
        .then_some(())
}

fn process_session(pid: u32) -> Option<u32> {
    let mut session = 0;
    unsafe { ProcessIdToSessionId(pid, &mut session) }.ok()?;
    Some(session)
}

fn verified_session_evidence() -> Option<InteractiveIdentity> {
    unsafe {
        // Registry and known folders must run as the primary token, never under thread impersonation.
        let mut thread_token = HANDLE::default();
        match OpenThreadToken(GetCurrentThread(), TOKEN_QUERY, true, &mut thread_token) {
            Ok(()) => {
                drop(OwnedHandle::from_raw_handle(thread_token.0));
                return None;
            }
            Err(e) if e.code() == ERROR_NO_TOKEN.to_hresult() => {}
            Err(_) => return None,
        }
        let session = WTSGetActiveConsoleSessionId();
        if matches!(session, 0 | u32::MAX) {
            return None;
        }
        let hwnd = GetShellWindow();
        let mut pid = 0;
        if hwnd.is_invalid() || GetWindowThreadProcessId(hwnd, Some(&mut pid)) == 0 {
            return None;
        }
        let shell = OwnedHandle::from_raw_handle(
            OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
                .ok()?
                .0,
        );
        let handle = HANDLE(shell.as_raw_handle());
        explorer_image(handle)?;
        let evidence = InteractiveIdentity {
            sid: session_user_sid(session)?,
            session,
            shell_process_session: process_session(pid)?,
            own_process_session: process_session(GetCurrentProcessId())?,
            shell: read_token(&token(handle).ok()?)?,
            own: read_token(&token(GetCurrentProcess()).ok()?)?,
        };
        let mut current_pid = 0;
        (WTSGetActiveConsoleSessionId() == session
            && GetShellWindow() == hwnd
            && GetWindowThreadProcessId(hwnd, Some(&mut current_pid)) != 0
            && current_pid == pid)
            .then_some(evidence)
    }
}

fn restore_user_cursors() -> Result<bool, String> {
    let roaming = unsafe {
        SHGetKnownFolderPath(&FOLDERID_RoamingAppData, KF_FLAG_DEFAULT, HANDLE::default())
    }
    .map_err(|e| e.to_string())?;
    let app_data = unsafe {
        let folder = PathBuf::from(OsString::from_wide(roaming.as_wide()));
        CoTaskMemFree(Some(roaming.as_ptr() as *const c_void));
        folder.join("com.arong.vibepaw")
    };
    restore_or_guard(&app_data, false).map_err(|code| format!("{code:?}"))
}

fn clear_user_autostart() -> Result<(), String> {
    for path in [
        w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run"),
        w!("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run"),
    ] {
        if let Some(key) = Key::open(path, KEY_SET_VALUE)? {
            key.write(AUTOSTART_ENTRY_NAME, &Default::default())?;
        }
    }
    Ok(())
}

pub(in super::super) fn uninstall_entry(dispatch_child: bool) -> i32 {
    let evidence = verified_session_evidence();
    let result = if dispatch_child {
        dispatch_verified_user(evidence, || {
            // Inherit the verified token; never open a token with duplication rights.
            let exe = std::env::current_exe().map_err(|err| err.to_string())?;
            Command::new(exe)
                .arg("--restore-cursors-for-uninstall-child")
                .status()
                .map(|exit| exit.code().unwrap_or(PRESERVE_DATA))
                .map_err(|err| err.to_string())
        })
    } else {
        restore_verified_user(evidence, restore_user_cursors, clear_user_autostart)
    };
    match result {
        Ok(code) => code,
        Err(err) => {
            eprintln!("Windows cursor uninstall: {err}");
            1
        }
    }
}
