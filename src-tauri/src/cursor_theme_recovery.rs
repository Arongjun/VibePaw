// SPDX-License-Identifier: GPL-3.0-only

use super::journal::{generation_theme, RawValue, Snapshot};
use super::{CursorCode, CursorKind, RecoveryAction, CURSOR_SLOTS, CURSOR_THEME_IDS, STUDIO_LABEL};
use serde::de::{MapAccess, Visitor};
use serde::{Deserialize, Deserializer};
use std::collections::BTreeMap;
use std::fmt;
use std::time::{Duration, Instant};

pub(super) const LEGACY_FILES: [&str; 3] = [
    "windows-cursor-backup.json",
    "windows-cursor-meta-backup.json",
    "cursor-theme-state.json",
];
pub(super) const SCHEME_NAMES: [&str; CURSOR_THEME_IDS.len()] = [
    "VibePaw 水豚噜噜",
    "VibePaw 轻松熊",
    "VibePaw Hello Kitty",
    "VibePaw 乌萨奇",
    "VibePaw 圣诞奶蛙",
    "VibePaw 迪莫",
    "VibePaw 小黑",
];
const OLD_THEMES: &[&str] = &["capybara", "rilakkuma", "hellokitty", "usagi", "naiwa"];
const OLD_SIZES: &[&str] = &["xs", "sm", "md", "lg", "custom"];
const CONFIRMATION_TTL: Duration = Duration::from_secs(90);

pub(super) fn require_studio(label: &str) -> Result<(), CursorCode> {
    (label == STUDIO_LABEL)
        .then_some(())
        .ok_or(CursorCode::WindowNotAllowed)
}

pub(super) struct Confirmation<T> {
    token: String,
    action: RecoveryAction,
    expires: Instant,
    evidence: T,
}

impl<T: Eq> Confirmation<T> {
    pub fn issue(action: RecoveryAction, now: Instant, evidence: T) -> Self {
        Self {
            token: uuid::Uuid::new_v4().simple().to_string(),
            action,
            expires: now + CONFIRMATION_TTL,
            evidence,
        }
    }

    pub fn token(&self) -> &str {
        &self.token
    }

    pub fn consume(slot: &mut Option<Self>, label: &str, token: &str) -> Result<Self, CursorCode> {
        require_studio(label)?;
        if !slot.as_ref().is_some_and(|grant| grant.token == token) {
            return Err(CursorCode::ConfirmationExpired);
        }
        Ok(slot.take().expect("matching cursor confirmation"))
    }

    pub fn action(&self) -> RecoveryAction {
        self.action
    }

    pub fn verify(&self, now: Instant, evidence: &T) -> Result<(), CursorCode> {
        self.check_expiry(now)?;
        if &self.evidence != evidence {
            return Err(CursorCode::StateChanged);
        }
        Ok(())
    }

    pub fn check_expiry(&self, now: Instant) -> Result<(), CursorCode> {
        if now >= self.expires {
            Err(CursorCode::ConfirmationExpired)
        } else {
            Ok(())
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum SlotEvidence {
    Empty,
    WindowsFallback,
    External,
    Owned(String),
    Uncertain,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Baseline {
    External,
    Residue(String),
    Conflict,
}

pub(super) fn baseline(
    slots: &[SlotEvidence; CURSOR_SLOTS.len()],
    weak_name: bool,
    external_name: bool,
) -> Baseline {
    use SlotEvidence::*;
    if slots.iter().any(|slot| *slot == Uncertain) {
        return Baseline::Conflict;
    }
    let mut owned = slots.iter().filter_map(|slot| match slot {
        Owned(dir) => Some(dir),
        _ => None,
    });
    match owned.next() {
        Some(dir) => {
            if external_name || slots.contains(&External) || owned.any(|other| other != dir) {
                Baseline::Conflict
            } else {
                Baseline::Residue(dir.clone())
            }
        }
        // A name alone is never permission to erase anything. An explicitly
        // external set of slots wins over a coincidentally identical name.
        None if weak_name && slots.contains(&Empty) => Baseline::Conflict,
        None => Baseline::External,
    }
}

pub(super) enum Modern {
    Inactive,
    Pending,
    Active { owned: bool, can_apply: bool },
    Damaged { known_version: bool },
}

pub(super) struct Decision {
    pub kind: CursorKind,
    pub code: Option<CursorCode>,
    pub can_apply: bool,
    pub can_restore_original: bool,
    pub action: Option<RecoveryAction>,
}

impl Decision {
    pub fn new(kind: CursorKind, code: Option<CursorCode>) -> Self {
        Self {
            kind,
            code,
            can_apply: false,
            can_restore_original: false,
            action: None,
        }
    }

    pub fn require_action(&self, action: RecoveryAction) -> Result<(), CursorCode> {
        (self.action == Some(action))
            .then_some(())
            .ok_or(CursorCode::ActionUnavailable)
    }
}

pub(super) fn decide(
    modern: Modern,
    live: &Baseline,
    legacy_usable: bool,
    legacy_present: bool,
) -> Decision {
    use CursorKind::*;
    match modern {
        Modern::Pending => return Decision::new(Recovering, Some(CursorCode::PendingRecovery)),
        Modern::Damaged { known_version } => {
            let mut result = Decision::new(
                BackupDamaged,
                Some(if known_version {
                    CursorCode::BackupDamaged
                } else {
                    CursorCode::BackupUnrecognized
                }),
            );
            if known_version && *live == Baseline::External {
                result.action = Some(RecoveryAction::ArchiveDamaged);
            }
            return result;
        }
        Modern::Active {
            owned: true,
            can_apply,
        } => {
            let mut result = Decision::new(
                Managed,
                (!can_apply).then_some(CursorCode::CacheUnavailable),
            );
            result.can_apply = can_apply;
            result.can_restore_original = true;
            return result;
        }
        Modern::Active { owned: false, .. } if *live != Baseline::External => {
            return Decision::new(OwnershipConflict, Some(CursorCode::OwnershipConflict));
        }
        _ => {}
    }
    match live {
        Baseline::External => Decision {
            can_apply: true,
            ..Decision::new(External, None)
        },
        Baseline::Conflict => Decision::new(OwnershipConflict, Some(CursorCode::OwnershipConflict)),
        Baseline::Residue(_) if legacy_usable => Decision {
            can_restore_original: true,
            action: Some(RecoveryAction::RestoreLegacy),
            ..Decision::new(LegacyRecoverable, Some(CursorCode::LegacyBackupAvailable))
        },
        Baseline::Residue(_) => Decision {
            action: Some(RecoveryAction::ResetBuiltIn),
            ..Decision::new(
                ResidueNoBackup,
                Some(if legacy_present {
                    CursorCode::LegacyBackupUnusable
                } else {
                    CursorCode::NoOriginalBackup
                }),
            )
        },
    }
}

pub(super) fn local_path(text: &str) -> Option<String> {
    if text.len() > 4096 {
        return None;
    }
    let path = text.replace('/', "\\");
    let [drive, b':', b'\\', ..] = *path.as_bytes() else {
        return None;
    };
    if !drive.is_ascii_alphabetic() {
        return None;
    }
    for component in path[3..].split('\\') {
        super::cache::Segment::new(component.encode_utf16().collect()).ok()?;
        let device = component.split('.').next()?.trim_end().to_ascii_uppercase();
        if matches!(
            device.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        ) || device
            .strip_prefix("COM")
            .or_else(|| device.strip_prefix("LPT"))
            .is_some_and(|number| {
                matches!(
                    number,
                    "1" | "2"
                        | "3"
                        | "4"
                        | "5"
                        | "6"
                        | "7"
                        | "8"
                        | "9"
                        | "\u{b9}"
                        | "\u{b2}"
                        | "\u{b3}"
                )
            })
            || component.contains('%')
        {
            return None;
        }
    }
    Some(path)
}

pub(super) fn cursor_file(name: &str) -> bool {
    name.rsplit_once('.').is_some_and(|(stem, ext)| {
        !stem.is_empty() && (ext.eq_ignore_ascii_case("cur") || ext.eq_ignore_ascii_case("ani"))
    })
}

#[rustfmt::skip]
fn windows_cursor_names(slot: &str) -> &[&str] {
    // Shipped Windows Default (Aero), Standard, Black, Inverted and Magnified
    // scheme files. Aero uses the built-in resources for Crosshair and IBeam.
    match slot {
        "Arrow" => &[
            "aero_arrow.cur", "aero_arrow_l.cur", "aero_arrow_xl.cur",
            "arrow.cur", "arrow_m.cur", "arrow_l.cur",
            "arrow_r.cur", "arrow_rm.cur", "arrow_rl.cur",
            "arrow_i.cur", "arrow_im.cur", "arrow_il.cur", "larrow.cur",
        ],
        "Help" => &[
            "aero_helpsel.cur", "aero_helpsel_l.cur", "aero_helpsel_xl.cur",
            "help.cur", "help_m.cur", "help_l.cur",
            "help_r.cur", "help_rm.cur", "help_rl.cur",
            "help_i.cur", "help_im.cur", "help_il.cur",
        ],
        "AppStarting" => &[
            "aero_working.ani", "aero_working_l.ani", "aero_working_xl.ani",
            "wait.cur", "wait_m.cur", "wait_l.cur",
            "wait_r.cur", "wait_rm.cur", "wait_rl.cur",
            "wait_i.cur", "wait_im.cur", "wait_il.cur", "lappstrt.cur",
        ],
        "Wait" => &[
            "aero_busy.ani", "aero_busy_l.ani", "aero_busy_xl.ani",
            "busy.cur", "busy_m.cur", "busy_l.cur",
            "busy_r.cur", "busy_rm.cur", "busy_rl.cur",
            "busy_i.cur", "busy_im.cur", "busy_il.cur", "lwait.cur",
        ],
        "Crosshair" => &[
            "cross.cur", "cross_m.cur", "cross_l.cur",
            "cross_r.cur", "cross_rm.cur", "cross_rl.cur",
            "cross_i.cur", "cross_im.cur", "cross_il.cur", "lcross.cur",
        ],
        "IBeam" => &[
            "beam.cur", "beam_m.cur", "beam_l.cur",
            "beam_r.cur", "beam_rm.cur", "beam_rl.cur",
            "beam_i.cur", "beam_im.cur", "beam_il.cur", "libeam.cur",
        ],
        "NWPen" => &[
            "aero_pen.cur", "aero_pen_l.cur", "aero_pen_xl.cur",
            "pen.cur", "pen_m.cur", "pen_l.cur",
            "pen_r.cur", "pen_rm.cur", "pen_rl.cur",
            "pen_i.cur", "pen_im.cur", "pen_il.cur",
        ],
        "No" => &[
            "aero_unavail.cur", "aero_unavail_l.cur", "aero_unavail_xl.cur",
            "no.cur", "no_m.cur", "no_l.cur",
            "no_r.cur", "no_rm.cur", "no_rl.cur",
            "no_i.cur", "no_im.cur", "no_il.cur", "lnodrop.cur",
        ],
        "SizeNS" => &[
            "aero_ns.cur", "aero_ns_l.cur", "aero_ns_xl.cur",
            "size4.cur", "size4_m.cur", "size4_l.cur",
            "size4_r.cur", "size4_rm.cur", "size4_rl.cur",
            "size4_i.cur", "size4_im.cur", "size4_il.cur", "lns.cur",
        ],
        "SizeWE" => &[
            "aero_ew.cur", "aero_ew_l.cur", "aero_ew_xl.cur",
            "size3.cur", "size3_m.cur", "size3_l.cur",
            "size3_r.cur", "size3_rm.cur", "size3_rl.cur",
            "size3_i.cur", "size3_im.cur", "size3_il.cur", "lwe.cur",
        ],
        "SizeNWSE" => &[
            "aero_nwse.cur", "aero_nwse_l.cur", "aero_nwse_xl.cur",
            "size2.cur", "size2_m.cur", "size2_l.cur",
            "size2_r.cur", "size2_rm.cur", "size2_rl.cur",
            "size2_i.cur", "size2_im.cur", "size2_il.cur", "lnwse.cur",
        ],
        "SizeNESW" => &[
            "aero_nesw.cur", "aero_nesw_l.cur", "aero_nesw_xl.cur",
            "size1.cur", "size1_m.cur", "size1_l.cur",
            "size1_r.cur", "size1_rm.cur", "size1_rl.cur",
            "size1_i.cur", "size1_im.cur", "size1_il.cur", "lnesw.cur",
        ],
        "SizeAll" => &[
            "aero_move.cur", "aero_move_l.cur", "aero_move_xl.cur",
            "move.cur", "move_m.cur", "move_l.cur",
            "move_r.cur", "move_rm.cur", "move_rl.cur",
            "move_i.cur", "move_im.cur", "move_il.cur", "lmove.cur",
        ],
        "UpArrow" => &[
            "aero_up.cur", "aero_up_l.cur", "aero_up_xl.cur",
            "up.cur", "up_m.cur", "up_l.cur",
            "up_r.cur", "up_rm.cur", "up_rl.cur",
            "up_i.cur", "up_im.cur", "up_il.cur",
        ],
        "Hand" => &[
            "aero_link.cur", "aero_link_l.cur", "aero_link_xl.cur",
            "aero_link_i.cur", "aero_link_im.cur", "aero_link_il.cur",
        ],
        "Pin" => &[
            "aero_pin.cur", "aero_pin_l.cur", "aero_pin_xl.cur",
            "pin.cur", "pin_m.cur", "pin_l.cur",
            "pin_r.cur", "pin_rm.cur", "pin_rl.cur",
            "pin_i.cur", "pin_im.cur", "pin_il.cur", "lpin.cur",
        ],
        "Person" => &[
            "aero_person.cur", "aero_person_l.cur", "aero_person_xl.cur",
            "person.cur", "person_m.cur", "person_l.cur",
            "person_r.cur", "person_rm.cur", "person_rl.cur",
            "person_i.cur", "person_im.cur", "person_il.cur", "lperson.cur",
        ],
        _ => &[],
    }
}

pub(super) fn external_slot(
    slot: usize,
    path: &str,
    system_cursors: &str,
    verified_exists: bool,
    same_dir: impl FnOnce(&str, &str) -> bool,
) -> SlotEvidence {
    let Some((dir, name)) = path.rsplit_once('\\') else {
        return SlotEvidence::Uncertain;
    };
    if !cursor_file(name) {
        SlotEvidence::Uncertain
    } else if verified_exists
        && same_dir(dir, system_cursors)
        && windows_cursor_names(CURSOR_SLOTS[slot].win_key)
            .iter()
            .any(|known| known.eq_ignore_ascii_case(name))
    {
        SlotEvidence::WindowsFallback
    } else {
        SlotEvidence::External
    }
}

pub(super) fn legacy_theme(dir: &str) -> Option<&str> {
    let (pack, size) = dir.split_once('_')?;
    (OLD_THEMES.contains(&pack)
        && (OLD_SIZES.contains(&size)
            || size
                .strip_suffix("px")
                .and_then(|n| n.parse::<u32>().ok())
                .is_some_and(|px| (32..=144).contains(&px) && size == format!("{px}px"))))
    .then_some(pack)
}

pub(super) fn owned_dir(dir: &str) -> bool {
    generation_theme(dir).is_some() || legacy_theme(dir).is_some()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LegacyMeta {
    #[serde(rename = "cursorBaseSize")]
    _cursor_base_size: Option<u32>,
    scheme_source: Option<u32>,
    #[serde(rename = "accessibilityCursorSize")]
    _accessibility_cursor_size: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LegacyState {
    active: bool,
    pack_id: String,
    pack_name: String,
    size_id: String,
    size_px: u32,
    active_dir: Option<String>,
    applied_at: u64,
}

struct PathStrings(BTreeMap<String, String>);

impl<'de> Deserialize<'de> for PathStrings {
    fn deserialize<D: Deserializer<'de>>(input: D) -> Result<Self, D::Error> {
        struct UniqueSlots;
        impl<'de> Visitor<'de> for UniqueSlots {
            type Value = PathStrings;

            fn expecting(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
                out.write_str("unique Windows cursor registry slot names")
            }

            fn visit_map<M: MapAccess<'de>>(self, mut input: M) -> Result<PathStrings, M::Error> {
                let mut map = BTreeMap::new();
                while let Some(key) = input.next_key::<String>()? {
                    if !(key.is_empty() || CURSOR_SLOTS.iter().any(|slot| slot.win_key == key))
                        || map.contains_key(&key)
                    {
                        return Err(serde::de::Error::custom(
                            "unexpected or repeated cursor slot",
                        ));
                    }
                    map.insert(key, input.next_value()?);
                }
                Ok(PathStrings(map))
            }
        }
        input.deserialize_map(UniqueSlots)
    }
}

pub(super) fn legacy_paths(bytes: &[u8]) -> Option<BTreeMap<String, String>> {
    let PathStrings(map) = serde_json::from_slice(bytes).ok()?;
    CURSOR_SLOTS
        .iter()
        .all(|slot| map.contains_key(slot.win_key))
        .then_some(map)
}

fn legacy_record<'a, T: Deserialize<'a>>(bytes: &'a [u8]) -> Option<T> {
    if bytes.iter().find(|byte| !byte.is_ascii_whitespace()) != Some(&b'{') {
        return None;
    }
    serde_json::from_slice(bytes).ok()
}

pub(super) struct LegacyBackup {
    slots: [String; CURSOR_SLOTS.len()],
    name: Option<String>,
    source: Option<u32>,
    state: LegacyState,
}

pub(super) fn system_variable(path: &str) -> Option<&str> {
    let (var, rest) = path.strip_prefix('%')?.split_once('%')?;
    (var.eq_ignore_ascii_case("SystemRoot") || var.eq_ignore_ascii_case("windir"))
        .then_some(rest)
        .filter(|rest| rest.starts_with(['\\', '/']))
}

pub(super) fn bare_cursor(path: &str) -> bool {
    !path.contains(['\\', '/', ':', '%']) && cursor_file(path)
}

pub(super) fn legacy_absolute(text: &str, windows: &str) -> Option<String> {
    let path = if let Some(rest) = system_variable(text) {
        local_path(&format!("{windows}{rest}"))
    } else if bare_cursor(text) {
        local_path(&format!("{windows}\\Cursors\\{text}"))
    } else {
        local_path(text)
    }?;
    (path.encode_utf16().count() < 260).then_some(path)
}

impl LegacyBackup {
    pub fn parse(paths: &[u8], meta: Option<&[u8]>, state: &[u8]) -> Option<Self> {
        let mut map = legacy_paths(paths)?;
        let name = map.remove("");
        if name.as_ref().is_some_and(|name| {
            name.encode_utf16().count() > 255
                || name.chars().any(char::is_control)
                || SCHEME_NAMES
                    .iter()
                    .any(|known| name.eq_ignore_ascii_case(known))
        }) {
            return None;
        }
        let slots = std::array::from_fn(|i| map.remove(CURSOR_SLOTS[i].win_key).unwrap());
        if !slots.iter().all(|text| {
            text.is_empty()
                || (text.encode_utf16().count() < 260
                    && legacy_absolute(text, r"C:\Windows").is_some_and(|path| {
                        path.rsplit_once('\\')
                            .is_some_and(|(_, name)| cursor_file(name))
                    }))
        }) {
            return None;
        }
        let source = match meta {
            Some(bytes) => legacy_record::<LegacyMeta>(bytes)?.scheme_source,
            None => None,
        };
        if source.is_some_and(|src| src > 2) {
            return None;
        }
        let state: LegacyState = legacy_record(state)?;
        let index = CURSOR_THEME_IDS
            .iter()
            .position(|&id| id == state.pack_id)?;
        if !state.active
            || !OLD_THEMES.contains(&state.pack_id.as_str())
            || SCHEME_NAMES[index].strip_prefix("VibePaw ") != Some(state.pack_name.as_str())
            || !OLD_SIZES.contains(&state.size_id.as_str())
            || !(32..=144).contains(&state.size_px)
            || state.applied_at == 0
        {
            return None;
        }
        Some(Self {
            slots,
            name,
            source,
            state,
        })
    }

    pub fn plan(
        &self,
        live: &Snapshot,
        dir: &str,
        slots: &[SlotEvidence; CURSOR_SLOTS.len()],
        is_old_csv: impl FnOnce(&RawValue, &str) -> bool,
        mut checked_original_path: impl FnMut(&str) -> Option<String>,
    ) -> Option<Snapshot> {
        let theme = legacy_theme(dir)?;
        let index = CURSOR_THEME_IDS.iter().position(|&id| id == theme)?;
        let matching = slots
            .iter()
            .filter(|slot| matches!(slot, SlotEvidence::Owned(old) if old == dir))
            .count();
        let named = &live.schemes[index];
        if theme != self.state.pack_id
            || !live.has_name(SCHEME_NAMES[index])
            || live.source != RawValue::dword(1)
            || self
                .state
                .active_dir
                .as_ref()
                .is_some_and(|saved| !saved.eq_ignore_ascii_case(dir))
            || (self.state.active_dir.is_none()
                && !dir.ends_with("px")
                && dir != format!("{theme}_{}", self.state.size_id))
            || matching == 0
            || if named.present {
                !is_old_csv(named, dir)
            } else {
                matching <= slots.len() / 2
            }
        {
            return None;
        }
        let mut next = live.clone();
        for (target, text) in next.slots.iter_mut().zip(&self.slots) {
            *target = if text.is_empty() {
                RawValue::expanded("")
            } else {
                RawValue::expanded(&checked_original_path(text)?)
            };
        }
        next.name = RawValue::wide(self.name.as_deref().unwrap_or("").encode_utf16());
        if let Some(source) = self.source {
            next.source = RawValue::dword(source);
        }
        Some(next)
    }
}

pub(super) fn built_in(live: &Snapshot) -> Snapshot {
    let mut after = live.clone();
    after.slots = std::array::from_fn(|_| RawValue::expanded(""));
    after.name = RawValue::wide([]);
    after.source = RawValue::dword(0);
    after
}

#[cfg(test)]
mod tests {
    use super::super::journal::{Journal, REG_EXPAND_SZ_KIND};
    use super::*;
    use std::cell::RefCell;
    const STUDIO: &str = STUDIO_LABEL;

    const PATHS: &[u8] =
        include_bytes!("../../tests/windows-cursor/v1.9.1/windows-cursor-backup.json");
    const META: &[u8] =
        include_bytes!("../../tests/windows-cursor/v1.9.1/windows-cursor-meta-backup.json");
    const STATE: &[u8] =
        include_bytes!("../../tests/windows-cursor/v1.9.1/cursor-theme-state.json");

    fn prior_live() -> Snapshot {
        let mut live = Snapshot {
            name: RawValue::wide(SCHEME_NAMES[0].encode_utf16()),
            source: RawValue::dword(1),
            base_size: RawValue::dword(84),
            accessibility_size: RawValue::dword(7),
            ..Snapshot::default()
        };
        live.slots = std::array::from_fn(|i| {
            RawValue::expanded(&format!(
                r"C:\Users\Fixture\AppData\Roaming\com.arong.vibepaw\cursors\capybara_48px\{}",
                CURSOR_SLOTS[i].ani_filename
            ))
        });
        live.schemes[0] = RawValue::wide(
            live.slots
                .iter()
                .map(|v| v.evidence_text().unwrap())
                .collect::<Vec<_>>()
                .join(",")
                .encode_utf16(),
        );
        live.schemes[6] = RawValue::wide("Unrelated user scheme".encode_utf16());
        live
    }

    fn legacy_plan(backup: &LegacyBackup, live: &Snapshot) -> Option<Snapshot> {
        let slots = std::array::from_fn(|_| SlotEvidence::Owned("capybara_48px".into()));
        backup.plan(
            live,
            "capybara_48px",
            &slots,
            |value, dir| dir == "capybara_48px" && value == &prior_live().schemes[0],
            |text| {
                if bare_cursor(text) {
                    legacy_absolute(text, r"C:\Windows")
                } else {
                    system_variable(text).map(|_| text.to_owned())
                }
            },
        )
    }

    #[test]
    fn v191_restores_compatibility_values_without_inventing_a_modern_backup() {
        let folder = tempfile::tempdir().unwrap();
        for (name, data) in LEGACY_FILES.into_iter().zip([PATHS, META, STATE]) {
            std::fs::write(folder.path().join(name), data).unwrap();
        }
        let live = prior_live();
        let backup = LegacyBackup::parse(PATHS, Some(META), STATE).unwrap();
        let after = legacy_plan(&backup, &live).unwrap();
        let decision = decide(
            Modern::Inactive,
            &Baseline::Residue("capybara_48px".into()),
            true,
            true,
        );
        assert_eq!(decision.kind, CursorKind::LegacyRecoverable);
        assert_eq!(decision.action, Some(RecoveryAction::RestoreLegacy));
        assert!(decision.can_restore_original && !decision.can_apply);
        let current = RefCell::new(live.clone());
        let journal = folder.path().join("modern.json");
        Journal::default()
            .commit(
                |j, written| j.save_tracked(&journal, written),
                live.clone(),
                after,
                None,
                |expected, wanted, rollback| {
                    assert!(!rollback && *expected == *current.borrow());
                    assert!(Journal::read(&journal).unwrap().pending.is_some());
                    current.replace(wanted.clone());
                    Ok(())
                },
            )
            .unwrap();
        let actual_raw = current.into_inner();
        assert_eq!(
            actual_raw.name.evidence_text().as_deref(),
            Some("Windows Default")
        );
        assert_eq!(
            actual_raw.slots[0],
            RawValue::expanded(r"C:\Windows\Cursors\aero_arrow.cur")
        );
        assert_eq!(actual_raw.source, RawValue::dword(2));
        assert_eq!(actual_raw.base_size, live.base_size);
        assert_eq!(actual_raw.accessibility_size, live.accessibility_size);
        assert_eq!(actual_raw.schemes, live.schemes);
        assert_eq!(Journal::read(&journal).unwrap(), Journal::default());
        for (name, data) in LEGACY_FILES.into_iter().zip([PATHS, META, STATE]) {
            assert_eq!(std::fs::read(folder.path().join(name)).unwrap(), data);
        }
    }

    #[test]
    fn legacy_compatibility_rejects_unproven_paths_keys_and_ownership() {
        let mut paths = legacy_paths(PATHS).unwrap();
        let live = prior_live();
        for value in [
            "C:\\Cursor\0suffix.cur",
            r"\\server\share\pointer.cur",
            r"\\?\C:\Windows\Cursors\aero_arrow.cur",
            r"C:\Temp\NUL.cur",
            r"C:\Windows\Cursors\..\evil.cur",
            "C:\\Windows\\Cursors\\\u{0080}.cur",
            r"%UNTRUSTED%\Cursors\pointer.cur",
            r"C:\foo\Pointer.cur:Stream",
        ] {
            paths.insert("Arrow".into(), value.into());
            assert!(
                LegacyBackup::parse(&serde_json::to_vec(&paths).unwrap(), Some(META), STATE)
                    .is_none(),
                "{value}"
            );
        }
        for value in [
            r"C:\Users\Fixture\AppData\Roaming\com.arong.vibepaw\cursors\capybara_48px\normal.ani",
            r"C:\Unknown\unwitnessed.cur",
        ] {
            paths.insert("Arrow".into(), value.into());
            let parsed =
                LegacyBackup::parse(&serde_json::to_vec(&paths).unwrap(), Some(META), STATE)
                    .unwrap();
            assert!(legacy_plan(&parsed, &live).is_none(), "{value}");
        }
        paths.insert("Arrow".into(), Default::default());
        paths.insert("Unexpected".into(), Default::default());
        assert!(
            LegacyBackup::parse(&serde_json::to_vec(&paths).unwrap(), Some(META), STATE).is_none()
        );
        paths.remove("Unexpected");
        paths.remove("Person");
        assert!(
            LegacyBackup::parse(&serde_json::to_vec(&paths).unwrap(), Some(META), STATE).is_none()
        );
        let duplicate = String::from_utf8_lossy(PATHS).replacen('{', r#"{"Arrow":"","#, 1);
        assert!(LegacyBackup::parse(duplicate.as_bytes(), Some(META), STATE).is_none());
        assert!(LegacyBackup::parse(PATHS, Some(br#"{"schemeSource":3}"#), STATE).is_none());
        assert!(
            LegacyBackup::parse(PATHS, Some(br#"{"cursorBaseSize":4294967296}"#), STATE).is_none()
        );
        assert!(LegacyBackup::parse(PATHS, Some(b"[32,2,null]"), STATE).is_none());
        assert!(LegacyBackup::parse(
            PATHS,
            Some(br#"{"schemeSource":1,"schemeSource":2}"#),
            STATE,
        )
        .is_none());
        assert!(LegacyBackup::parse(
            PATHS,
            Some(META),
            br#"[true,"capybara","test","sm",48,null,123]"#,
        )
        .is_none());
        let parsed = LegacyBackup::parse(PATHS, Some(META), STATE).unwrap();
        let mut unowned = live;
        unowned.source = RawValue::dword(2);
        assert!(legacy_plan(&parsed, &unowned).is_none());
    }

    #[test]
    fn pre_meta_legacy_writer_size_id_shape_still_recovers() {
        let state = br#"{"active":true,"packId":"hellokitty","packName":"Hello Kitty","sizeId":"sm","sizePx":48,"appliedAt":123}"#;
        let backup = LegacyBackup::parse(PATHS, None, state).unwrap();
        let dir = "hellokitty_sm";
        let live = Snapshot {
            name: RawValue::wide(SCHEME_NAMES[2].encode_utf16()),
            source: RawValue::dword(1),
            ..Snapshot::default()
        };
        let enough = std::array::from_fn(|_| SlotEvidence::Owned(dir.into()));
        assert!(owned_dir(dir));
        assert!(backup
            .plan(
                &live,
                dir,
                &enough,
                |_, _| false,
                |text| legacy_absolute(text, r"C:\Windows")
            )
            .is_some());
        let only_pin = std::array::from_fn(|i| {
            if i == 15 {
                SlotEvidence::Owned(dir.into())
            } else {
                SlotEvidence::Empty
            }
        });
        assert!(backup
            .plan(
                &live,
                dir,
                &only_pin,
                |_, _| false,
                |text| legacy_absolute(text, r"C:\Windows")
            )
            .is_none());
    }

    #[test]
    fn none_aero_partial_third_party_and_all_seven_weak_names_are_external() {
        for slots in [
            std::array::from_fn(|_| SlotEvidence::Empty),
            std::array::from_fn(|_| SlotEvidence::WindowsFallback),
            std::array::from_fn(|i| {
                if i >= 15 {
                    SlotEvidence::Empty
                } else {
                    SlotEvidence::External
                }
            }),
        ] {
            let selection = baseline(&slots, false, false);
            let result = decide(Modern::Inactive, &selection, false, true);
            assert_eq!(result.kind, CursorKind::External);
            assert!(result.can_apply);
            assert!(!result.can_restore_original);
        }
        let slots = std::array::from_fn(|_| SlotEvidence::External);
        for name in SCHEME_NAMES {
            let current = Snapshot {
                name: RawValue::wide(name.encode_utf16()),
                ..Snapshot::default()
            };
            assert_eq!(
                baseline(&slots, current.has_name(name), false),
                Baseline::External
            );
            let restored =
                current.with_original(&current, 0, SCHEME_NAMES[0], &RawValue::dword(1), None);
            assert_eq!(current.name, restored.name);
        }
    }

    #[test]
    fn one_residual_slot_is_not_a_normal_baseline_and_valid_active_takes_precedence() {
        for index in [15, 16] {
            let mut slots = std::array::from_fn(|_| SlotEvidence::Empty);
            slots[index] = SlotEvidence::Owned("capybara_48px".into());
            let live = baseline(&slots, false, false);
            let result = decide(Modern::Inactive, &live, false, false);
            assert_eq!(result.kind, CursorKind::ResidueNoBackup);
            assert_eq!(result.action, Some(RecoveryAction::ResetBuiltIn));
            let result = decide(
                Modern::Active {
                    owned: false,
                    can_apply: false,
                },
                &live,
                true,
                true,
            );
            assert_eq!(result.kind, CursorKind::OwnershipConflict);
            assert!(result.action.is_none() && !result.can_restore_original);
            slots[0] = SlotEvidence::External;
            assert_eq!(baseline(&slots, false, false), Baseline::Conflict);
        }
        assert_eq!(
            decide(Modern::Pending, &Baseline::Conflict, true, true).kind,
            CursorKind::Recovering
        );
        let missing_cache = decide(
            Modern::Active {
                owned: true,
                can_apply: false,
            },
            &Baseline::Conflict,
            false,
            false,
        );
        assert_eq!(missing_cache.kind, CursorKind::Managed);
        assert!(missing_cache.can_restore_original && !missing_cache.can_apply);
    }

    #[test]
    fn only_existing_in_slot_windows_files_allow_reset_with_residue_and_an_empty_name() {
        const SYSTEM: &str = r"C:\Windows\Cursors";
        let mut slots = std::array::from_fn(|_| SlotEvidence::Empty);
        slots[15] = SlotEvidence::Owned("capybara_48px".into());
        for (path, exists, fallback) in [
            (r"C:\Windows\Cursors\aero_custom.cur", true, false),
            (r"C:\Windows\Cursors\aero_link.cur", true, false),
            (r"C:\Windows\Cursors\aero_arrow.cur", false, false),
            (r"C:\Elsewhere\Cursors\aero_arrow.cur", true, false),
            (r"C:\Windows\Cursors\aero_arrow.cur", true, true),
            (r"c:\windows\cursors\AERO_ARROW_XL.CUR", true, true),
        ] {
            slots[0] = external_slot(0, path, SYSTEM, exists, str::eq_ignore_ascii_case);
            let live = baseline(&slots, false, false); // Empty scheme name.
            let result = decide(Modern::Inactive, &live, false, false);
            if fallback {
                assert_eq!(slots[0], SlotEvidence::WindowsFallback);
                assert_eq!(result.kind, CursorKind::ResidueNoBackup, "{path}");
                assert!(result.require_action(RecoveryAction::ResetBuiltIn).is_ok());
            } else {
                assert_eq!(slots[0], SlotEvidence::External);
                assert_eq!(result.kind, CursorKind::OwnershipConflict, "{path}");
                assert_eq!(result.code, Some(CursorCode::OwnershipConflict));
                assert_eq!(result.action, None); // No reset capability in the serialized status.
                assert_eq!(
                    result.require_action(RecoveryAction::ResetBuiltIn),
                    Err(CursorCode::ActionUnavailable)
                );
            }
        }
    }

    #[test]
    fn windows_fallback_names_are_bound_to_each_of_the_seventeen_slots() {
        const SYSTEM: &str = r"C:\Windows\Cursors";
        for (slot, name) in [
            "aero_arrow_l.cur",
            "aero_helpsel.cur",
            "aero_working_xl.ani",
            "aero_busy_l.ani",
            "cross.cur",
            "beam_r.cur",
            "aero_pen.cur",
            "aero_unavail.cur",
            "aero_ns.cur",
            "aero_ew.cur",
            "aero_nwse.cur",
            "aero_nesw.cur",
            "aero_move.cur",
            "aero_up.cur",
            "aero_link.cur",
            "aero_pin.cur",
            "aero_person.cur",
        ]
        .into_iter()
        .enumerate()
        {
            let path = format!("{SYSTEM}\\{name}");
            for i in 0..CURSOR_SLOTS.len() {
                let expected = if i == slot {
                    SlotEvidence::WindowsFallback
                } else {
                    SlotEvidence::External
                };
                assert_eq!(
                    external_slot(i, &path, SYSTEM, true, str::eq_ignore_ascii_case),
                    expected
                );
            }
        }
    }

    #[test]
    fn confirmations_refuse_wrong_window_expiry_replay_and_registry_or_file_drift_without_install()
    {
        let now = Instant::now();
        let start = (1, Some(2), [None, Some(3), None]);
        let changes = [
            (4, Some(2), [None, Some(3), None]),
            (1, Some(4), start.2),
            (1, None, start.2),
            (1, Some(2), [Some(3), Some(3), None]),
            (1, Some(2), [None, Some(4), None]),
        ];
        for (label, delay, evidence, error) in [
            ("main", Duration::ZERO, start, CursorCode::WindowNotAllowed),
            (
                STUDIO,
                CONFIRMATION_TTL,
                start,
                CursorCode::ConfirmationExpired,
            ),
        ]
        .into_iter()
        .chain(
            changes
                .into_iter()
                .map(|e| (STUDIO, Duration::ZERO, e, CursorCode::StateChanged)),
        ) {
            let grant = Confirmation::issue(RecoveryAction::ResetBuiltIn, now, start);
            let token = grant.token().to_owned();
            let mut slot = Some(grant);
            let result = Confirmation::consume(&mut slot, label, &token)
                .and_then(|grant| grant.verify(now + delay, &evidence))
                .map(|()| panic!("invalid confirmation reached install"));
            assert_eq!(result, Err(error));
            if label == STUDIO {
                assert!(matches!(
                    Confirmation::consume(&mut slot, label, &token),
                    Err(CursorCode::ConfirmationExpired)
                ));
            }
        }
        let grant = Confirmation::issue(RecoveryAction::ArchiveDamaged, now, start);
        let token = grant.token().to_owned();
        let mut slot = Some(grant);
        let valid = Confirmation::consume(&mut slot, STUDIO, &token).unwrap();
        assert_eq!(valid.action(), RecoveryAction::ArchiveDamaged);
        valid.check_expiry(now).unwrap();
        valid.verify(now, &start).unwrap();
        assert!(matches!(
            Confirmation::consume(&mut slot, STUDIO, &token),
            Err(CursorCode::ConfirmationExpired)
        ));
        assert!(require_studio(STUDIO).is_ok());
        for label in [
            "main",
            "cursor-studio-child",
            "Cursor-Studio",
            "updater",
            "",
        ] {
            assert_eq!(require_studio(label), Err(CursorCode::WindowNotAllowed));
        }
    }

    #[test]
    fn internal_reset_leaves_sizes_and_all_named_schemes_byte_identical() {
        let live = prior_live();
        let after = built_in(&live);
        assert!(after
            .slots
            .iter()
            .all(|v| v.present && v.kind == REG_EXPAND_SZ_KIND && v.raw == [0, 0]));
        assert_eq!(after.source, RawValue::dword(0));
        assert_eq!(after.name, RawValue::wide([]));
        assert_eq!(after.schemes, live.schemes);
        assert_eq!(after.base_size, live.base_size);
        assert_eq!(after.accessibility_size, live.accessibility_size);
    }

    #[test]
    fn damaged_archive_requires_known_wire_version_and_external_baseline() {
        for bytes in [
            &br#"{"version":1,"checksum":0,"data":{"active":null,"pending":null}}"#[..],
            &br#"{"version":2,"checksum":0,"data":null}"#[..],
        ] {
            assert!(Journal::decode(bytes).is_err());
            let known_version = Journal::known_version(bytes);
            let plan = decide(
                Modern::Damaged { known_version },
                &Baseline::External,
                false,
                false,
            );
            assert_eq!(plan.kind, CursorKind::BackupDamaged);
            assert_eq!(plan.code, Some(CursorCode::BackupDamaged));
            assert_eq!(plan.action, Some(RecoveryAction::ArchiveDamaged));
            for live in [
                Baseline::Conflict,
                Baseline::Residue("capybara_48px".into()),
            ] {
                assert!(
                    decide(Modern::Damaged { known_version }, &live, false, false)
                        .action
                        .is_none()
                );
            }
        }
        for bytes in [
            &br#"{"version":3,"data":null}"#[..],
            &br#"{"version":1,"version":2}"#[..],
            &br#"{"version":1,"#[..],
            &br#"[1]"#[..],
        ] {
            assert!(!Journal::known_version(bytes));
            let plan = decide(
                Modern::Damaged {
                    known_version: false,
                },
                &Baseline::External,
                false,
                false,
            );
            assert_eq!(plan.code, Some(CursorCode::BackupUnrecognized));
            assert!(plan.action.is_none() && !plan.can_apply);
        }
    }
}
