// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

//! Passive snowbank drag. Never toggles native hit testing, arms the overlay,
//! suppresses an OS event, or sends a standalone button edge. A new stroke
//! requires a real primary press; a move, even with a held button, cannot start it.
use super::*;

const MAX_AGE: Duration = Duration::from_millis(150);
const MAX_HOLD: Duration = Duration::from_secs(8);
const MAX_APPROACH: Duration = Duration::from_millis(1500);
const MAX_STEP: f64 = 96.0;
// An unstacked ball can reach 28 CSS px in radius. Only a press in this
// bottom strip can originate a gesture. A held ball can travel higher.
const BALL_DIAMETER: f64 = 56.;
const LIFT: f64 = 3. * BALL_DIAMETER;
#[cfg(target_os = "windows")]
const ACTIVATE: Duration = Duration::from_millis(250);

// Cheap interest filter only. The input hook never waits for the sampler.
// Recheck the real geometry twice on the worker, including after UIA/WindowServer.
static LANE: Mutex<Option<(SnowRect, f64)>> = Mutex::new(None);

pub(super) fn set_lane(inner: Option<&Inner>) {
    let lane = inner.and_then(|i| {
        let d = eligible(i, Instant::now())?;
        let host = i.bound.as_ref()?;
        let (x, y, k) = if cfg!(target_os = "macos") {
            (host.logical_x, host.logical_y, 1.)
        } else {
            (host.phys_x, host.phys_y, host.scale)
        };
        let h = height(i);
        Some((SnowRect {
            x: x + d.x * k,
            y: y + (d.y - h) * k,
            w: d.w * k,
            h: h * k,
        }, (LIFT - h) * k))
    });
    *LANE.lock().unwrap_or_else(|e| e.into_inner()) = lane;
}

pub(super) fn interested(x: f64, y: f64, moving: bool) -> bool {
    LANE.try_lock()
        .ok()
        .is_some_and(|v| v.is_some_and(|(mut r, extra)| {
            if moving {
                r.y -= extra;
                r.h += extra;
            }
            r.contains(x, y)
        }))
}

fn height(i: &Inner) -> f64 {
    (i.config.drift_depth * 0.85).max(BALL_DIAMETER).min(64.)
}

// Capability, not a hit test: panel hints must not promise direct play
// for estimated, side-mounted, auto-hidden or reduced-motion shelves.
pub(super) fn supported(host: &BoundDisplay, sample: &PlatformSample) -> bool {
    let Some(d) = &sample.dock else { return false };
    sample.measured_bank
        && !sample.reduced_motion
        && sample.windows.len() < MAX_WINDOWS
        && sample.occluders.len() < MAX_OCCLUDERS
        && d.side == DockSide::Bottom
        && d.w >= 48.
        && d.h >= 8.
        && d.x >= -1.
        && d.x + d.w <= host.screen_w + 1.
        && d.y + d.h <= host.screen_h + 1.
        && d.y + d.h >= host.screen_h - 24.
        && d.y >= host.screen_h - host.bottom_reserved - 6.
        && host.bottom_reserved >= 8.
}

fn eligible(i: &Inner, now: Instant) -> Option<&SnowDockDto> {
    let sample = &i.last_sample;
    let d = sample.dock.as_ref()?;
    let host = i.bound.as_ref()?;
    (i.active
        && i.config.enabled
        && i.config.snowballs_enabled
        && i.config.snow_on_dock
        && !i.watchdog.interactive
        && !i.watchdog.capture
        && !i.fs_hidden
        && !i.capture_failure
        && !i.blurred.load(Ordering::Acquire)
        && !SNOW_ESC_PRESSED.load(Ordering::Acquire)
        && !i.watchdog.esc_until.is_some_and(|end| now < end)
        && !sample.fullscreen
        && i.trail.native_ready
        && i.streams.overlay.is_some()
        && (!i.config.hide_from_screen_capture || i.screen_capture_hide.effective)
        && i.bank
            .sampled
            .is_some_and(|t| now.saturating_duration_since(t) <= MAX_AGE)
        && supported(host, sample)
        && d.y > host.work_area_top + height(i))
    .then_some(d)
}

type Point = (f64, f64);

// A conservative bounding rectangle also rules out tunnelling through a thin
// exclusion on a coalesced move. No extrapolation to a missing endpoint.
fn clear(i: &Inner, d: &SnowDockDto, a: Point, b: Point) -> bool {
    let (l, r) = (a.0.min(b.0), a.0.max(b.0));
    let (t, u) = (a.1.min(b.1), a.1.max(b.1));
    let intersects = |x: f64, y: f64, w: f64, h: f64| l < x + w && r >= x && t < y + h && u >= y;
    let inset = if d.corner_radius > 0. { d.h / 2. } else { 1. };
    let sample = &i.last_sample;
    l >= d.x + inset
        && r < d.x + d.w - inset
        && r - l <= MAX_STEP
        && t >= d.y - LIFT
        && u < d.y
        && u - t <= 36.
        && !sample
            .interaction_exclusions
            .iter()
            .any(|q| intersects(q.x, q.y, q.w, q.h))
        && !sample
            .occluders
            .iter()
            .any(|q| intersects(q.x, q.y, q.w, q.h))
        && !sample
            .windows
            .iter()
            .any(|q| intersects(q.x, q.y, q.w, q.h))
}

#[derive(Clone, Copy, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Stroke {
    id: u64,
    start: Option<Point>,
    point: Point,
    shelf: [f64; 4],
    down_ms: u64,
    ts_ms: u64,
}

#[derive(Clone, Copy)]
struct Gesture {
    id: u64,
    start: Point,
    delivered: Option<Point>,
    last: Point,
    pending: Option<(Point, TrailInput)>,
    down: TrailInput,
    #[cfg(target_os = "windows")]
    handoff: Option<dock_handoff::Handoff>,
}

#[derive(Default)]
pub(super) struct Bank {
    pub(super) sampled: Option<Instant>,
    serial: u64,
    held: Option<Gesture>,
}

impl Gesture {
    #[cfg(target_os = "windows")]
    fn awaiting_scan(self, now: Instant) -> bool {
        self.handoff.is_some_and(|h| !h.scanned())
            && now.saturating_duration_since(self.down.captured) <= ACTIVATE
    }

    #[cfg(target_os = "windows")]
    fn verifying_handoff(self, sampled: Foreground) -> bool {
        self.handoff.is_some_and(|h| h.verified(sampled, crate::input::dock_foreground_snapshot()))
    }
}

impl Bank {
    #[cfg(target_os = "windows")]
    pub(super) fn accept_activation(&mut self, fg: Foreground, now: Instant) -> bool {
        let Some(g) = self.held.as_mut().filter(|g| g.awaiting_scan(now)) else { return false };
        // A scan can precede the final focused-control notification; it cannot
        // rebase the press. Commit only once an actual move passes every guard.
        g.handoff.as_mut().is_some_and(|h| h.accept_scan(fg))
    }

    #[cfg(not(target_os = "windows"))]
    pub(super) fn accept_activation(&mut self, _: Foreground, _: Instant) -> bool { false }
}

// The release commits only the last approved position, not a new coordinate.
// An escape, blur, exclusion, privacy transition or lost button only cancels.
pub(super) fn finish(i: &Inner, privacy: &TrailPrivacy<'_>, x: f64, y: f64, now: Instant) {
    let Some(g) = i.bank.held else { return };
    let (Some(last), Some(host), Some(d)) = (g.delivered, &i.bound, eligible(i, now)) else { return };
    let up = pointer_local(x, y, host);
    if (last.0 - up.0).hypot(last.1 - up.1) <= 12.
        && clear(i, d, last, up) && valid(i, privacy, g, now)
    {
        i.streams.send(SnowStreamEvent::DockDrop(g.id));
    }
}

pub(super) fn cancel(i: &mut Inner) {
    if i.bank.held.take().is_some_and(|g| g.delivered.is_some()) {
        i.streams.send(SnowStreamEvent::DockStroke(None));
    }
}

fn fresh(stamp: TrailInput, now: Instant) -> bool {
    stamp.bank
        && now.saturating_duration_since(stamp.captured) <= MAX_AGE
        && stamp.wall_time.elapsed().is_ok_and(|dt| dt <= MAX_AGE)
}

pub(super) fn route(
    i: &mut Inner,
    kind: PointerEventKind,
    x: f64,
    y: f64,
    stamp: Option<TrailInput>,
    now: Instant,
) {
    let down = kind == PointerEventKind::Down(PointerButton::Primary);
    if kind != PointerEventKind::Move {
        cancel(i);
    }
    if !down && i.bank.held.is_none() {
        return;
    }
    let Some(stamp) = stamp.filter(|s| fresh(*s, now)) else {
        return cancel(i);
    };
    let Some(d) = eligible(i, now) else {
        return cancel(i);
    };
    let Some(host) = &i.bound else {
        return cancel(i);
    };
    let p = pointer_local(x, y, host);
    let previous = i.bank.held.map_or(p, |g| g.last);
    if !x.is_finite() || !y.is_finite() || !clear(i, d, previous, p) {
        return cancel(i);
    }
    if down {
        if p.1 < d.y - height(i) {
            return cancel(i);
        }
        #[cfg(target_os = "windows")]
        let handoff = match stamp.desktop_root {
            Some(root) if root != i.last_sample.foreground
                || stamp.dock_down.is_some_and(|start| start.identity != root) => {
                let Some(before) = stamp.dock_down else { return cancel(i); };
                Some(dock_handoff::Handoff::new(before, root, i.last_sample.foreground))
            }
            _ => None,
        };
        i.bank.serial = i.bank.serial.wrapping_add(1);
        i.bank.held = Some(Gesture {
            id: i.bank.serial,
            start: p,
            delivered: None,
            last: p,
            pending: None,
            down: stamp,
            #[cfg(target_os = "windows")]
            handoff,
        });
    } else if let Some(mut g) = i.bank.held {
        #[cfg(target_os = "windows")]
        if g.down.dock_press != stamp.dock_press
            || (g.down.focus != stamp.focus && g.handoff.is_none())
        {
            return cancel(i);
        }
        if stamp.shield_generation != g.down.shield_generation
            || stamp.captured < g.down.captured
            || !clear(i, d, g.delivered.unwrap_or(g.start), p)
        {
            return cancel(i);
        }
        g.last = p;
        if g.delivered.is_some() || (p.0 - g.start.0).hypot(p.1 - g.start.1) >= 3. {
            g.pending = Some((p, stamp));
            wake_worker(&GUARD_THREAD);
        }
        i.bank.held = Some(g);
    }
}

fn valid(i: &Inner, p: &TrailPrivacy<'_>, g: Gesture, now: Instant) -> bool {
    #[cfg(target_os = "windows")]
    if g.down.dock_press != crate::input::dock_press_epoch()
        || (g.handoff.is_none() && g.down.focus != crate::input::trail_focus_generation())
        || (g.handoff.is_some_and(|h| !h.scanned()) && !g.awaiting_scan(now))
    {
        return false;
    }
    let max = if g.delivered.is_some() {
        MAX_HOLD
    } else {
        MAX_APPROACH
    };
    now.saturating_duration_since(g.down.captured) <= max
        && g.down.wall_time.elapsed().is_ok_and(|d| d <= max)
        && !p.bridge.is_shield_active()
        && !p.bridge.is_privacy_active()
        && g.down.shield_generation == p.bridge.shield_generation()
        && eligible(i, now).is_some_and(|d| clear(i, d, g.last, g.last))
}

pub(super) fn drain(
    state: &SnowState,
    gen: u64,
    privacy: &TrailPrivacy<'_>,
    now: Instant,
    primary: impl Fn() -> bool,
    background: impl Fn(Point, Option<Foreground>) -> bool,
) {
    let (g, pt, stamp, host) = {
        let mut i = lock(state);
        if !i.session_live(gen) {
            return;
        }
        let Some(g) = i.bank.held else { return };
        if !valid(&i, privacy, g, now) {
            return cancel(&mut i);
        }
        let Some((pt, stamp)) = g.pending else { return };
        #[cfg(target_os = "windows")]
        if g.handoff.is_some() && !g.verifying_handoff(i.last_sample.foreground) {
            // Allow the independent foreground notification to catch up, but
            // never publish a coordinate while its identity is uncertain.
            if now.saturating_duration_since(g.down.captured) <= ACTIVATE { return; }
            return cancel(&mut i);
        }
        if g.down.desktop_root.is_some_and(|root| root != i.last_sample.foreground) {
            return cancel(&mut i);
        }
        #[cfg(target_os = "windows")]
        if stamp.focus != crate::input::trail_focus_generation() {
            // Wait for a fresh move; never promote an old stamp.
            i.bank.held.as_mut().unwrap().pending = None;
            return;
        }
        let Some(host) = i.bound.clone() else {
            return cancel(&mut i);
        };
        i.bank.held.as_mut().unwrap().pending = None;
        (g, pt, stamp, host)
    };
    let origin = g.delivered.unwrap_or(g.start);
    // Slow system queries are guarded, never on the hook and never with state locked.
    let external = |p: Point| {
        if cfg!(target_os = "windows") {
            (
                (p.0 * host.scale + host.phys_x).round(),
                (p.1 * host.scale + host.phys_y).round(),
            )
        } else {
            (p.0 + host.logical_x, p.1 + host.logical_y)
        }
    };
    let allowed = fresh(stamp, now)
        && primary()
        && !(privacy.input_blocked)(Some(stamp))
        && !(privacy.fullscreen)(&host)
        && !(privacy.uia_blocked)()
        && (g.delivered.is_some() || background(external(origin), g.down.desktop_root))
        && background(external(pt), g.down.desktop_root)
        && !(privacy.input_blocked)(Some(stamp))
        && primary();
    let finish = |open: bool| {
        let mut i = lock(state);
        if !i.session_live(gen) || !i.bank.held.is_some_and(|live| live.id == g.id) {
            return;
        }
        let now = now.max(Instant::now());
        #[cfg(target_os = "windows")]
        {
            let handoff_verified = g.handoff.is_some() && g.verifying_handoff(i.last_sample.foreground);
            if g.handoff.is_some() && !handoff_verified { return cancel(&mut i); }
            if stamp.focus != crate::input::trail_focus_generation() {
                // The same Explorer root can emit more than one focus
                // notification as the click reaches its list. Wait for a
                // new movement, never turn the old stamp into fresh evidence.
                if handoff_verified { return; }
                return cancel(&mut i);
            }
        }
        if !open || !fresh(stamp, now) || !valid(&i, privacy, g, now) {
            return cancel(&mut i);
        }
        let Some(d) = eligible(&i, now).filter(|d| clear(&i, d, origin, pt)) else {
            return cancel(&mut i);
        };
        let ms = |s: TrailInput| {
            s.wall_time
                .duration_since(UNIX_EPOCH)
                .map_or(0, |v| v.as_millis() as u64)
        };
        let msg = Stroke {
            id: g.id,
            start: g.delivered.is_none().then_some(g.start),
            point: pt,
            shelf: [d.x, d.y, d.w, d.h],
            down_ms: ms(g.down),
            ts_ms: ms(stamp),
        };
        let live = i.bank.held.as_mut().unwrap();
        #[cfg(target_os = "windows")]
        if live.handoff.take().is_some() {
            // This is now a proven Explorer stroke with a fresh, non-password
            // focus stamp. Any subsequent focus change cancels as before.
            live.down.focus = stamp.focus;
        }
        live.delivered = Some(pt);
        i.streams.send(SnowStreamEvent::DockStroke(Some(msg)));
    };
    if !allowed || !privacy.bridge.with_open_trail_input(|| finish(true)) {
        finish(false)
    }
}
