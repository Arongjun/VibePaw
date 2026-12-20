// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Display topology and main-window recovery.
//!
//! Tauri reports monitor changes through several runtime-specific events and
//! those events can be missed while a display is being unplugged.  This small
//! watcher keeps a debounced physical snapshot and repairs the pet position
//! after a hot-plug, DPI change, or virtual-desktop reset.

use serde::Serialize;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Monitor, PhysicalPosition};

const POLL_INTERVAL: Duration = Duration::from_millis(450);
const VIRTUAL_DISPLAY_MARKERS: &[&str] = &[
    "virtual",
    "虚拟",
    "todesk",
    "parsec",
    "spacedesk",
    "iddsample",
    "idd",
    "sunlogin",
    "oray",
    "mtt1337",
    "usbmmidd",
    "splashtop",
    "anydesk",
    "rustdesk",
    "sunshine",
    "deskreen",
    "duet",
];

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MonitorSnapshot {
    pub name: Option<String>,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_milli: u32,
    pub virtual_display: bool,
}

pub(crate) fn is_probably_virtual_display(name: Option<&str>, primary: bool) -> bool {
    if primary {
        return false;
    }
    let Some(name) = name else { return false };
    let normalized = name.trim().to_ascii_lowercase();
    !normalized.is_empty()
        && VIRTUAL_DISPLAY_MARKERS
            .iter()
            .any(|marker| normalized.contains(marker))
}

fn monitor_snapshot(mon: &Monitor, primary_position: Option<(i32, i32)>) -> MonitorSnapshot {
    let pos = mon.position();
    let size = mon.size();
    let primary = primary_position == Some((pos.x, pos.y));
    MonitorSnapshot {
        name: mon.name().cloned(),
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
        scale_milli: (mon.scale_factor().clamp(0.01, 32.0) * 1000.0).round() as u32,
        virtual_display: is_probably_virtual_display(mon.name().map(String::as_str), primary),
    }
}

pub(crate) fn snapshot(
    monitors: &[Monitor],
    primary_position: Option<(i32, i32)>,
) -> Vec<MonitorSnapshot> {
    let mut out: Vec<_> = monitors
        .iter()
        .map(|mon| monitor_snapshot(mon, primary_position))
        .collect();
    out.sort_by_key(|mon| (mon.x, mon.y, mon.width, mon.height, mon.scale_milli));
    out
}

fn contains_center(mon: &Monitor, x: i32, y: i32) -> bool {
    let pos = mon.position();
    let size = mon.size();
    x >= pos.x
        && y >= pos.y
        && x < pos.x.saturating_add(size.width.min(i32::MAX as u32) as i32)
        && y < pos
            .y
            .saturating_add(size.height.min(i32::MAX as u32) as i32)
}

fn recover_main_window(app: &AppHandle, monitors: &[Monitor]) -> bool {
    let Some(main) = app.get_webview_window("main") else {
        return false;
    };
    let Ok(pos) = main.outer_position() else {
        return false;
    };
    let Ok(size) = main.outer_size() else {
        return false;
    };
    let center_x = pos
        .x
        .saturating_add((size.width / 2).min(i32::MAX as u32) as i32);
    let center_y = pos
        .y
        .saturating_add((size.height / 2).min(i32::MAX as u32) as i32);
    if monitors
        .iter()
        .any(|mon| contains_center(mon, center_x, center_y))
    {
        let _ = main.set_always_on_top(true);
        return false;
    }

    let current = main.current_monitor().ok().flatten().filter(|candidate| {
        monitors.iter().any(|mon| {
            mon.position() == candidate.position()
                && mon.size() == candidate.size()
                && (mon.scale_factor() - candidate.scale_factor()).abs() < 0.01
        })
    });
    let fallback = current
        .or_else(|| app.primary_monitor().ok().flatten())
        .or_else(|| monitors.first().cloned());
    let Some(mon) = fallback else { return false };
    let area = mon.work_area();
    let max_x = area.position.x.saturating_add(
        area.size
            .width
            .saturating_sub(size.width)
            .min(i32::MAX as u32) as i32,
    );
    let max_y = area.position.y.saturating_add(
        area.size
            .height
            .saturating_sub(size.height)
            .min(i32::MAX as u32) as i32,
    );
    let next = PhysicalPosition::new(
        pos.x.clamp(area.position.x, max_x),
        pos.y.clamp(area.position.y, max_y),
    );
    let moved = next.x != pos.x || next.y != pos.y;
    if moved {
        let _ = main.set_position(next);
    }
    let _ = main.set_always_on_top(true);
    moved
}

fn poll_once(app: &AppHandle, previous: &mut Vec<MonitorSnapshot>) {
    let Ok(monitors) = app.available_monitors() else {
        return;
    };
    let primary_position = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|mon| (mon.position().x, mon.position().y));
    let current = snapshot(&monitors, primary_position);
    if *previous == current {
        return;
    }
    let recovered = recover_main_window(app, &monitors);
    crate::hit::refresh(app);
    let _ = app.emit(
        "display-layout-changed",
        serde_json::json!({ "monitors": current, "recovered": recovered }),
    );
    *previous = current;
}

pub(crate) fn spawn(app: AppHandle) {
    std::thread::Builder::new()
        .name("vibepaw-display-watch".to_string())
        .spawn(move || {
            let mut previous = Vec::new();
            loop {
                poll_once(&app, &mut previous);
                std::thread::sleep(POLL_INTERVAL);
            }
        })
        .expect("failed to start display watcher");
}

#[cfg(test)]
mod tests {
    use super::is_probably_virtual_display;

    #[test]
    fn primary_display_is_never_classified_as_virtual() {
        assert!(!is_probably_virtual_display(
            Some("Parsec Virtual Display"),
            true
        ));
    }

    #[test]
    fn known_virtual_display_markers_are_conservative() {
        assert!(is_probably_virtual_display(
            Some("Parsec Virtual Display"),
            false
        ));
        assert!(is_probably_virtual_display(
            Some("spacedesk Graphics Adapter"),
            false
        ));
        assert!(!is_probably_virtual_display(Some("DELL U2720Q"), false));
        assert!(!is_probably_virtual_display(None, false));
    }
}
