// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

// 阻止 Windows release 模式弹出控制台窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "macos")]
    if std::env::args_os()
        .nth(1)
        .as_deref()
        .and_then(std::ffi::OsStr::to_str)
        == Some("--register-listen-event")
    {
        std::process::exit(vibepaw_lib::register_macos_listen_event_child());
    }
    #[cfg(target_os = "windows")]
    match std::env::args_os()
        .nth(1)
        .as_deref()
        .and_then(std::ffi::OsStr::to_str)
    {
        Some("--restore-cursors-for-uninstall") => {
            std::process::exit(vibepaw_lib::restore_windows_cursors_for_uninstall(true));
        }
        Some("--restore-cursors-for-uninstall-child") => {
            std::process::exit(vibepaw_lib::restore_windows_cursors_for_uninstall(false));
        }
        _ => {}
    }
    if std::env::args().any(|a| a == "--mcp") {
        vibepaw_lib::mcp::run_stdio();
        return;
    }
    vibepaw_lib::run()
}
