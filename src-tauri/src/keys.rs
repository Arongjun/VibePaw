// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! 键码 → 键帽标签。只关心画面表现，不记录按键内容。

#[derive(Clone, serde::Serialize)]
pub struct InputEvent {
    pub kind: &'static str,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub button: Option<String>,
}

impl InputEvent {
    pub fn key(kind: &'static str, label: &str) -> Self {
        Self { kind, label: label.to_string(), button: None }
    }
    pub fn mouse(kind: &'static str, button: &str) -> Self {
        Self { kind, label: String::new(), button: Some(button.to_string()) }
    }
}

/// macOS 虚拟键码（ANSI 布局）
#[cfg(target_os = "macos")]
pub fn mac_label(code: u16) -> Option<&'static str> {
    Some(match code {
        0 => "a", 1 => "s", 2 => "d", 3 => "f", 4 => "h", 5 => "g",
        6 => "z", 7 => "x", 8 => "c", 9 => "v", 11 => "b",
        12 => "q", 13 => "w", 14 => "e", 15 => "r", 16 => "y", 17 => "t",
        18 => "1", 19 => "2", 20 => "3", 21 => "4", 22 => "6", 23 => "5",
        24 => "=", 25 => "9", 26 => "7", 27 => "-", 28 => "8", 29 => "0",
        30 => "]", 31 => "o", 32 => "u", 33 => "[", 34 => "i", 35 => "p",
        36 => "ret", 37 => "l", 38 => "j", 39 => "'", 40 => "k", 41 => ";",
        42 => "\\", 43 => ",", 44 => "/", 45 => "n", 46 => "m", 47 => ".",
        48 => "tab", 49 => "space", 50 => "`",
        51 => "del", 53 => "esc",
        54 => "cmd", 55 => "cmd", 56 => "shift", 57 => "caps",
        58 => "alt", 59 => "ctrl", 60 => "shift", 61 => "alt", 62 => "ctrl",
        123 => "←", 124 => "→", 125 => "↓", 126 => "↑",
        _ => return None,
    })
}

/// Windows 虚拟键码
#[cfg(target_os = "windows")]
pub fn win_label(vk: u32) -> Option<&'static str> {
    Some(match vk {
        0x41 => "a", 0x42 => "b", 0x43 => "c", 0x44 => "d", 0x45 => "e",
        0x46 => "f", 0x47 => "g", 0x48 => "h", 0x49 => "i", 0x4A => "j",
        0x4B => "k", 0x4C => "l", 0x4D => "m", 0x4E => "n", 0x4F => "o",
        0x50 => "p", 0x51 => "q", 0x52 => "r", 0x53 => "s", 0x54 => "t",
        0x55 => "u", 0x56 => "v", 0x57 => "w", 0x58 => "x", 0x59 => "y",
        0x5A => "z",
        0x30 => "0", 0x31 => "1", 0x32 => "2", 0x33 => "3", 0x34 => "4",
        0x35 => "5", 0x36 => "6", 0x37 => "7", 0x38 => "8", 0x39 => "9",
        0x20 => "space", 0x0D => "ret", 0x08 => "del", 0x1B => "esc",
        0x09 => "tab", 0x14 => "caps",
        0x10 => "shift", 0xA0 => "shift", 0xA1 => "shift",
        0x11 => "ctrl", 0xA2 => "ctrl", 0xA3 => "ctrl",
        0x12 => "alt", 0xA4 => "alt", 0xA5 => "alt",
        0x5B => "cmd", 0x5C => "cmd",
        0xBA => ";", 0xBB => "=", 0xBC => ",", 0xBD => "-", 0xBE => ".",
        0xBF => "/", 0xC0 => "`", 0xDB => "[", 0xDC => "\\", 0xDD => "]",
        0xDE => "'",
        0x25 => "←", 0x26 => "↑", 0x27 => "→", 0x28 => "↓",
        _ => return None,
    })
}
