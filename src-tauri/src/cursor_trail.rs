// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw)

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum TrailTheme {
    #[default]
    Auto,
    Capybara,
    Naiwa,
    Hellokitty,
    Usagi,
    Rilakkuma,
    Dimo,
    #[serde(alias = "cat")] // The pet skin ID; cursor packs use xiaohei.
    Xiaohei,
}

impl TrailTheme {
    pub(crate) fn built_in(id: &str) -> Option<Self> {
        let theme: Self = serde_json::from_value(Value::String(id.into())).ok()?;
        (theme != Self::Auto).then_some(theme)
    }

    pub(crate) fn resolve(self, cursor: Option<Self>, skin: Option<Self>) -> Self {
        if self == Self::Auto {
            cursor.or(skin).unwrap_or(Self::Dimo)
        } else {
            self
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum TrailIntensity {
    #[default]
    Soft,
    Vivid,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CursorTrailConfig {
    pub(crate) enabled: bool,
    pub(crate) click_ripple: bool,
    pub(crate) intensity: TrailIntensity,
    pub(crate) theme: TrailTheme,
}

impl Default for CursorTrailConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            click_ripple: false,
            intensity: TrailIntensity::Soft,
            theme: TrailTheme::Auto,
        }
    }
}

impl CursorTrailConfig {
    fn normalize(value: &Value) -> Self {
        Self {
            enabled: value["enabled"].as_bool().unwrap_or(false),
            click_ripple: value["clickRipple"].as_bool().unwrap_or(false),
            intensity: serde_json::from_value(value["intensity"].clone()).unwrap_or_default(),
            theme: serde_json::from_value(value["theme"].clone()).unwrap_or_default(),
        }
    }

    pub(crate) fn from_ipc(value: &Value) -> Result<Self, String> {
        let fields = value.as_object().ok_or("cursor trail config must be an object")?;
        if fields.keys().any(|key| {
            !matches!(key.as_str(), "enabled" | "clickRipple" | "intensity" | "theme")
        }) {
            return Err("unknown cursor trail config field".into());
        }
        Ok(Self::normalize(value))
    }
}

fn config_path() -> Option<PathBuf> {
    crate::custom_pets::config_dir().ok().map(|dir| dir.join("cursor-trail.json"))
}

fn load_config_at(path: &Path) -> CursorTrailConfig {
    crate::safe_fs::read_to_string_no_symlink(path, 1024)
        .ok()
        .flatten()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .map(|value| CursorTrailConfig::normalize(&value))
        .unwrap_or_default()
}

fn save_config_at(path: &Path, config: CursorTrailConfig) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(&config).map_err(|err| err.to_string())?;
    crate::safe_fs::write_atomic_0600(path, &bytes).map_err(|err| err.to_string())
}

pub(crate) fn load_config() -> CursorTrailConfig {
    config_path().as_deref().map(load_config_at).unwrap_or_default()
}

pub(crate) fn save_config(config: CursorTrailConfig) -> Result<(), String> {
    let path = config_path().ok_or("无法定位桌面拖尾配置目录")?;
    save_config_at(&path, config)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum OverlayMode {
    Off,
    Snow,
    Trail,
    Both,
}

impl OverlayMode {
    pub(crate) fn new(snow: bool, trail: bool) -> Self {
        match (snow, trail) {
            (false, false) => Self::Off,
            (true, false) => Self::Snow,
            (false, true) => Self::Trail,
            (true, true) => Self::Both,
        }
    }

    pub(crate) fn needed(self) -> bool {
        self != Self::Off
    }

    pub(crate) fn scan_surfaces(self) -> bool {
        matches!(self, Self::Snow | Self::Both)
    }

    pub(crate) fn pointer_gap_ms(self, battery: bool) -> u64 {
        match (self, battery) {
            (_, true) => 50,
            (Self::Trail | Self::Both, false) => 16,
            _ => 33,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum PointerButton {
    Primary,
    Secondary,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PointerEventKind {
    Move,
    Down(PointerButton),
    Up(PointerButton),
}

impl PointerEventKind {
    pub(crate) fn button_edge(self) -> Option<(&'static str, &'static str, Option<bool>)> {
        let (button, down) = match self {
            Self::Move => return None,
            Self::Down(button) => (button, true),
            Self::Up(button) => (button, false),
        };
        let kind = if down { "mousedown" } else { "mouseup" };
        Some(match button {
            PointerButton::Primary => (kind, "left", Some(down)),
            PointerButton::Secondary => (kind, "right", None),
        })
    }
}

#[derive(Clone, Copy, Debug, Serialize)]
pub(crate) struct PointerClick {
    pub(crate) x: f64,
    pub(crate) y: f64,
    button: PointerButton,
}

impl PointerClick {
    pub(crate) fn new(x: f64, y: f64, w: f64, h: f64, button: PointerButton) -> Option<Self> {
        if ![x, y, w, h].into_iter().all(f64::is_finite) || w <= 0.0 || h <= 0.0 {
            return None;
        }
        Some(Self { x: x.clamp(0.0, w), y: y.clamp(0.0, h), button })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn trail_config_strict_types_and_canonical_theme_round_trip() {
        let defaults = json!({"enabled": false, "clickRipple": false, "intensity": "soft", "theme": "auto"});
        assert_eq!(serde_json::to_value(CursorTrailConfig::default()).unwrap(), defaults);
        assert_eq!(CursorTrailConfig::from_ipc(&json!({})).unwrap(), CursorTrailConfig::default());
        assert!(CursorTrailConfig::from_ipc(&json!({"clickRipple": true})).unwrap().click_ripple);
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cursor-trail.json");
        assert_eq!(load_config_at(&path), CursorTrailConfig::default());
        std::fs::write(&path, r#"{"enabled":true,"clickRipple":"off","intensity":"loud","theme":"foreign","extra":42}"#).unwrap();
        let dirty = load_config_at(&path);
        assert_eq!(dirty, CursorTrailConfig { enabled: true, ..Default::default() });
        std::fs::write(&path, r#"{"enabled":"true","clickRipple":false,"intensity":"vivid","theme":"cat"}"#).unwrap();
        let clean = load_config_at(&path);
        assert!(!clean.enabled && !clean.click_ripple);
        save_config_at(&path, clean).unwrap();
        assert_eq!(load_config_at(&path), clean);
        assert_eq!(serde_json::to_value(clean).unwrap(), json!({
            "enabled": false, "clickRipple": false, "intensity": "vivid", "theme": "xiaohei"
        }));
        std::fs::write(&path, b"{").unwrap();
        assert_eq!(load_config_at(&path), CursorTrailConfig::default());
        assert!(CursorTrailConfig::from_ipc(&json!({"extra":false})).is_err());
        assert!(CursorTrailConfig::from_ipc(&json!(null)).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn trail_config_write_is_private_and_never_follows_links() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cursor-trail.json");
        let cfg = CursorTrailConfig { enabled: true, ..Default::default() };
        save_config_at(&path, cfg).unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        let link = dir.path().join("link.json");
        symlink(&path, &link).unwrap();
        assert_eq!(load_config_at(&link), CursorTrailConfig::default());
        assert!(save_config_at(&link, CursorTrailConfig::default()).is_err());
        assert_eq!(load_config_at(&path), cfg);
    }

    #[test]
    fn pointer_click_has_only_finite_clamped_coordinates_and_a_button() {
        for nonfinite in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert!(PointerClick::new(nonfinite, 0.0, 100.0, 80.0, PointerButton::Primary).is_none());
            assert!(PointerClick::new(0.0, nonfinite, 100.0, 80.0, PointerButton::Primary).is_none());
        }
        for (button, name) in [(PointerButton::Primary, "primary"), (PointerButton::Secondary, "secondary")] {
            let data = PointerClick::new(-1.0, 1e8, 100.0, 80.0, button).unwrap();
            assert_eq!(serde_json::to_value(data).unwrap(), json!({"x":0.0, "y":80.0, "button":name}));
        }
    }
}
