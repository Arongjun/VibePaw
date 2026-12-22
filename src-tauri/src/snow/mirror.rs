// SPDX-License-Identifier: GPL-3.0-only
//! One read-only secondary display, with a separate presentation worker.
use super::*;

pub(crate) const LABEL: &str = "snow-mirror";
const TICK: Duration = Duration::from_millis(90);
const INACTIVE: Duration = Duration::from_millis(450);
const FRESH: Duration = Duration::from_millis(280);
const HEARTBEAT: Duration = Duration::from_millis(360);

pub(super) fn wanted(config: &SnowSceneConfig) -> bool {
    config.enabled && config.external_display_snow
}

#[derive(Default)]
pub(super) struct Store {
    slot: Option<Mirror>,
    serial: u64,
    retry_at: Option<Instant>,
}
struct Mirror {
    win: WebviewWindow,
    raw: usize,
    host: BoundDisplay,
    started: Instant,
    generation: u64,
    seq: u64,
    loaded: Arc<AtomicBool>,
    invalid: Arc<AtomicBool>,
    visible: bool,
    capture: bool,
}

fn lock_store(state: &SnowState) -> MutexGuard<'_, Store> {
    state.mirror.lock().unwrap_or_else(|e| e.into_inner())
}
fn placement_rect(host: &BoundDisplay) -> (f64, f64, f64, f64) {
    if cfg!(target_os = "macos") {
        // Tao converts each AppKit desktop origin with *that display's* scale.
        // Two adjacent mixed-DPI screens can therefore overlap in reported
        // backing-pixel coordinates. Compare the global logical rectangles.
        (host.logical_x, host.logical_y, host.screen_w, host.screen_h)
    } else {
        // On Windows physical pixels share one virtual-desktop coordinate space.
        (host.phys_x, host.phys_y, host.phys_w, host.phys_h)
    }
}

fn target(primary: &BoundDisplay, monitors: &[BoundDisplay], previous: Option<&BoundDisplay>) -> Option<BoundDisplay> {
    if !monitors.iter().any(|m| same_host(m, primary)) { return None; }
    let (px, py, pw, ph) = placement_rect(primary);
    // Accommodate less than one backing pixel of rounding in a Mac logical origin.
    let eps = if cfg!(target_os = "macos") { 0.5 } else { 0. };
    let separated = |h: &BoundDisplay| {
        let (x, y, w, h) = placement_rect(h);
        x + eps >= px + pw || x + w <= px + eps || y + eps >= py + ph || y + h <= py + eps
    };
    let same = previous.and_then(|old| monitors.iter().find(|h| separated(h) && same_host(h, old)));
    same.or_else(|| {
        monitors.iter().filter(|h| separated(h)).min_by(|a, b| {
            let (ax, ay, _, _) = placement_rect(a);
            let (bx, by, _, _) = placement_rect(b);
            (ax - px).hypot(ay - py).total_cmp(&(bx - px).hypot(by - py))
                .then_with(|| ax.total_cmp(&bx)).then_with(|| ay.total_cmp(&by))
        })
    }).cloned()
}

fn retire_slot(store: &mut Store) {
    if let Some(m) = &mut store.slot {
        m.invalid.store(true, Ordering::Release);
        let _ = native::set_overlay_passthrough(m.raw, true);
        let _ = native::set_overlay_visible(m.raw, false);
        let _ = m.win.hide();
        m.visible = false;
        if m.win.destroy().is_ok() || !m.win.is_registered() {
            store.slot = None;
        }
    }
}
pub(super) fn shutdown(state: &SnowState) {
    let mut store = lock_store(state);
    store.retry_at = None;
    retire_slot(&mut store);
}

fn conceal(m: &mut Mirror) -> bool {
    m.visible = false;
    native::set_overlay_visible(m.raw, false)
        || (m.win.hide().is_ok() && m.win.is_visible().is_ok_and(|visible| !visible))
}

pub(super) fn hide_for_transition(state: &SnowState) {
    let mut store = lock_store(state);
    store.retry_at = None;
    if store.slot.as_mut().is_some_and(|m| m.visible && !conceal(m)) {
        retire_slot(&mut store);
    }
}

fn capture_affinity(raw: usize, hide: bool) -> bool {
    #[cfg(target_os = "windows")]
    return native::set_capture_exclusion(raw, hide);
    #[cfg(target_os = "macos")]
    return native::set_sharing_type(raw, native::sharing_type(hide));
}

fn mirror_url(url: &tauri::Url) -> bool {
    url.path() == "/snow-mirror.html" && url.query().is_none()
        && matches!((url.scheme(), url.host_str()), ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost")))
}

fn window_matches_host(window: &WebviewWindow, host: &BoundDisplay) -> bool {
    let close = |a: f64, b: f64| (a - b).abs() <= 1.0;
    window.inner_position().is_ok_and(|p| close(f64::from(p.x), host.phys_x) && close(f64::from(p.y), host.phys_y))
        && window.inner_size().is_ok_and(|p| close(f64::from(p.width), host.phys_w) && close(f64::from(p.height), host.phys_h))
        && window.scale_factor().is_ok_and(|d| (d - host.scale).abs() < 0.02)
}

fn create(app: &AppHandle, host: BoundDisplay, generation: u64, protected: bool) -> Option<Mirror> {
    if app.get_webview_window(LABEL).is_some() { return None; }
    let loaded = Arc::new(AtomicBool::new(false));
    let page = Arc::clone(&loaded);
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("snow-mirror.html".into()))
        .title("VibePaw · Secondary Snow")
        .inner_size(host.screen_w, host.screen_h).position(host.logical_x, host.logical_y)
        .transparent(true).decorations(false).shadow(false).resizable(false)
        .minimizable(false).maximizable(false).skip_taskbar(true).focusable(false).focused(false).visible(false)
        .on_navigation(mirror_url)
        .on_page_load(move |_, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) && mirror_url(payload.url()) {
                page.store(true, Ordering::Release);
            }
        });
    #[cfg(target_os = "windows")]
    let builder = {
        let main = app.get_webview_window("main")?;
        let raw = native_handle(&main).ok()?;
        builder.window_classname(native::register_overlay_class(raw).ok()?)
    };
    let win = builder.build().ok()?;
    let configured = (|| {
        let raw = native_handle(&win).ok()?;
        if !native::configure_overlay(raw) || !native::set_overlay_passthrough(raw, true)
            || !native::place_overlay(raw, &host)
            || !native::set_overlay_level(raw, native::overlay_level())
        { return None; }
        #[cfg(target_os = "macos")]
        if !native::set_collection_behavior(raw, native::collection_behavior(true)) { return None; }
        if protected && !capture_affinity(raw, true) { return None; }
        Some(raw)
    })();
    let Some(raw) = configured else {
        let _ = win.hide();
        let _ = win.destroy();
        return None;
    };
    let invalid = Arc::new(AtomicBool::new(false));
    let stale = Arc::clone(&invalid);
    let window = win.clone();
    let own = host.clone();
    win.on_window_event(move |event| {
        let mismatch = match event {
            // Deferred startup events can describe an intermediate position.
            // Check the current native viewport, not the event's old payload.
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)
            | tauri::WindowEvent::ScaleFactorChanged { .. } => !window_matches_host(&window, &own),
            tauri::WindowEvent::Focused(true) => true,
            tauri::WindowEvent::Destroyed => { stale.store(true, Ordering::Release); return; }
            _ => false,
        };
        if mismatch && !stale.swap(true, Ordering::AcqRel) {
            let _ = window.hide();
        }
    });
    Some(Mirror {
        win, raw, host, generation, started: Instant::now(), seq: 0, loaded, invalid,
        visible: false, capture: protected,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MirrorEnv {
    platform: &'static str,
    fullscreen_active: bool,
    reduced_motion: bool,
    battery_saver_active: bool,
    capture_blocked: bool,
}
struct Frame {
    host: BoundDisplay,
    snapshot: SnowSurfacesEvent,
    env: MirrorEnv,
    at: Instant,
}

fn apply(app: &AppHandle, state: &SnowState, main_gen: u64, frame: Option<Frame>) {
    let (primary, cfg, capture_blocked) = {
        let i = lock(state);
        if !i.session_live(main_gen) { return; }
        (i.bound.clone(), i.config.clone(), i.capture_failure)
    };
    let mut store = lock_store(state);
    let Some(f) = frame.filter(|f| wanted(&cfg) && f.at.elapsed() <= FRESH) else {
        return retire_slot(&mut store);
    };
    let Some(primary) = primary else { return retire_slot(&mut store); };
    let monitors = resolve_external_monitors(app, &[], cfg.include_virtual_displays);
    if target(&primary, &monitors, Some(&f.host)).as_ref().is_none_or(|h| !same_host(h, &f.host)) {
        return retire_slot(&mut store);
    }
    if store.slot.as_ref().is_some_and(|m| {
        m.invalid.load(Ordering::Acquire) || !same_host(&m.host, &f.host) || !m.win.is_registered()
            || (!m.loaded.load(Ordering::Acquire) && m.started.elapsed() > Duration::from_secs(2))
    }) {
        retire_slot(&mut store);
        return;
    }
    let hide = capture_blocked || f.env.fullscreen_active;
    if store.slot.is_none() {
        if hide || store.retry_at.is_some_and(|at| Instant::now() < at) { return; }
        store.serial = store.serial.wrapping_add(1);
        store.slot = create(app, f.host.clone(), store.serial, cfg.hide_from_screen_capture);
        store.retry_at = store.slot.is_none().then(|| Instant::now() + Duration::from_secs(2));
    }
    let Some(m) = &mut store.slot else { return; };
    if cfg.hide_from_screen_capture != m.capture {
        if !conceal(m) || !capture_affinity(m.raw, cfg.hide_from_screen_capture) {
            retire_slot(&mut store);
            store.retry_at = Some(Instant::now() + Duration::from_secs(2));
            return;
        }
        m.capture = cfg.hide_from_screen_capture;
    }
    if hide && m.visible && !conceal(m) { return retire_slot(&mut store); }
    if !m.loaded.load(Ordering::Acquire) { return; }
    if !window_matches_host(&m.win, &m.host) { return retire_slot(&mut store); }
    m.seq += 1;
    let env = MirrorEnv { capture_blocked, ..f.env };
    let packet = serde_json::json!({
        "generation": m.generation, "seq":m.seq, "cfg":cfg, "surfaces":f.snapshot, "env":env,
    });
    if m.win.eval(format!("window.__VP_SNOW_MIRROR__?.({packet})")).is_err() { return retire_slot(&mut store); }
    if !hide && !m.visible {
        if !native::set_overlay_passthrough(m.raw, true) || !native::set_overlay_visible(m.raw, true) {
            return retire_slot(&mut store);
        }
        m.visible = true;
    }
}

fn worker_wait(requested: bool, has_target: bool, needs_retirement: bool) -> Option<Duration> {
    if !requested && !needs_retirement { None }
    else if has_target { Some(TICK) }
    else { Some(INACTIVE) }
}

pub(super) fn worker(app: AppHandle, state: Arc<SnowState>, gen: u64) {
    let busy = Arc::new(AtomicBool::new(false));
    let mut previous = None;
    let mut prior_signature = Vec::new();
    let mut last_sent = None;
    loop {
        let (primary, cfg) = {
            let i = lock(&state);
            if !i.session_live(gen) { break; }
            (i.bound.clone(), i.config.clone())
        };
        let requested = wanted(&cfg);
        let needs_retirement = !requested && lock_store(&state).slot.is_some();
        if !busy.load(Ordering::Acquire) {
            let host = primary.filter(|_| requested)
                .and_then(|h| target(
                    &h,
                    &resolve_external_monitors(&app, &[], cfg.include_virtual_displays),
                    previous.as_ref(),
                ));
            previous = host.clone();
            let sample = host.as_ref().map(sample_platform);
            let shape = host.as_ref().zip(sample.as_ref()).map(|(h, s)| {
                let blocked = snow_suppressed(&cfg, Some(h), s);
                SnowSurfacesEvent::from_sample(Some(h), s, blocked, 0, false, false)
            });
            let key = shape.as_ref().zip(sample.as_ref()).zip(host.as_ref())
                .and_then(|((g, s), h)| serde_json::to_vec(&(g, s.battery_saver, s.reduced_motion,
                    h.phys_x, h.phys_y, &cfg)).ok())
                .unwrap_or_default();
            let refresh = last_sent.is_none_or(|at: Instant| at.elapsed() >= HEARTBEAT);
            if key != prior_signature || (refresh && !key.is_empty()) || needs_retirement {
                prior_signature = key;
                last_sent = Some(Instant::now());
                let frame = host.zip(sample).zip(shape).map(|((host, s), mut snapshot)| {
                    snapshot.ts_ms = geometry_ms();
                    let blocked = snapshot.fullscreen_active;
                    Frame {
                        host, snapshot, at: Instant::now(),
                        env: MirrorEnv {
                            platform: platform_name(), fullscreen_active: blocked, battery_saver_active: s.battery_saver,
                            reduced_motion: s.reduced_motion, capture_blocked: false,
                        },
                    }
                });
                let queued = Arc::clone(&busy);
                let outer = app.clone();
                let state = Arc::clone(&state);
                busy.store(true, Ordering::Release);
                if app.run_on_main_thread(move || {
                    apply(&outer, &state, gen, frame);
                    queued.store(false, Ordering::Release);
                }).is_err() {
                    busy.store(false, Ordering::Release);
                }
            }
        }
        if let Some(wait) = worker_wait(requested, previous.is_some(), needs_retirement) {
            std::thread::park_timeout(wait);
        } else {
            // Preference commits and the retirement barrier unpark this worker,
            // even if the wake happens just before we enter the idle wait.
            previous = None;
            prior_signature.clear();
            last_sent = None;
            std::thread::park();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn display(x: f64, y: f64, w: f64, h: f64, dpi: f64) -> BoundDisplay {
        BoundDisplay {
            phys_x:x, phys_y:y, phys_w:w, phys_h:h, scale:dpi,
            logical_x:x/dpi, logical_y:y/dpi, screen_w:w/dpi, screen_h:h/dpi,
            work_area_top:0., bottom_reserved:56./dpi, left_reserved:0., right_reserved:0.,
        }
    }
    #[test]
    fn disabled_secondary_sleeps_without_ticks_and_can_be_woken_again() {
        assert_eq!(worker_wait(false, false, false), None);
        assert_eq!(worker_wait(false, false, true), Some(INACTIVE));
        assert_eq!(worker_wait(true, false, false), Some(INACTIVE));
        assert_eq!(worker_wait(true, true, false), Some(TICK));

        let (tx, rx) = std::sync::mpsc::channel();
        let wanted = Arc::new(AtomicBool::new(false));
        let worker_wanted = Arc::clone(&wanted);
        let worker = std::thread::spawn(move || {
            let sleeping = worker_wait(worker_wanted.load(Ordering::Acquire), false, false).is_none();
            tx.send(0).unwrap();
            if sleeping {
                std::thread::park();
            }
            tx.send(if worker_wanted.load(Ordering::Acquire) { 1 } else { 9 }).unwrap();
            std::thread::park();
            tx.send(if !worker_wanted.load(Ordering::Acquire) { 2 } else { 9 }).unwrap();
        });
        let timeout = Duration::from_secs(2);
        assert_eq!(rx.recv_timeout(timeout).unwrap(), 0);
        wanted.store(true, Ordering::Release);
        worker.thread().unpark();
        assert_eq!(rx.recv_timeout(timeout).unwrap(), 1);
        wanted.store(false, Ordering::Release);
        worker.thread().unpark();
        assert_eq!(rx.recv_timeout(timeout).unwrap(), 2);
        worker.join().unwrap();
    }

    #[test]
    fn one_independently_anchored_secondary_survives_reorder_but_not_unplug() {
        let primary = display(0., 0., 2560., 1600., 1.5);
        let left = display(-3840., 0., 3840., 2160., 1.25);
        let right = display(2560., -215., 1920., 1080., 1.);
        let monitors = [right.clone(), left.clone(), primary.clone()];
        let anchored = target(&primary, &monitors, Some(&left)).unwrap();
        assert!(same_host(&anchored, &left));
        assert_eq!((anchored.phys_x, anchored.screen_w, anchored.scale), (-3840., 3072., 1.25));
        assert!(target(&primary, &[primary.clone()], Some(&left)).is_none());
        assert!(target(&primary, &[left.clone()], Some(&left)).is_none(), "loss of primary waits for rebind");
        assert!(target(&primary, &[primary.clone(), primary.clone()], None).is_none(), "duplicate driven outputs");
        assert!(same_host(&target(&primary, &[right.clone(), primary.clone()], Some(&left)).unwrap(), &right));
        let dpi = BoundDisplay { scale: 2., ..left.clone() };
        let changed = target(&primary, &[primary.clone(), dpi], Some(&left)).unwrap();
        assert!(!same_host(&changed, &left));
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn adjacent_standard_and_retina_mirrors_use_macos_logical_desktop_coordinates() {
        // The native monitor reports each screen's logical origin multiplied
        // by that screen's DPR. A 1x screen to the right or below the local 2x
        // Mac looks overlapped until both rectangles use global points.
        let mac = display(0., 0., 2940., 1912., 2.);
        let candidates = [
            display(1470., 0., 1920., 1080., 1.),
            display(211., 956., 1920., 1080., 1.),
            display(-1920., 80., 1920., 1080., 1.),
            display(132., -1080., 1920., 1080., 1.),
        ];
        for external in candidates {
            let hosts = [external.clone(), mac.clone()];
            assert!(same_host(&target(&mac, &hosts, None).unwrap(), &external));
            assert!(same_host(&target(&external, &hosts, None).unwrap(), &mac));
        }
        let overlapping_output = display(0., 0., 1470., 956., 1.);
        assert!(target(&mac, &[overlapping_output, mac.clone()], None).is_none());
        let right_hidpi = display(2940., 0., 3840., 2160., 2.);
        let left_1x = display(-1920., 0., 1920., 1080., 1.);
        let hosts = [left_1x, mac.clone(), right_hidpi.clone()];
        assert!(same_host(&target(&mac, &hosts, None).unwrap(), &right_hidpi), "choose by distance in global logical coordinates");
    }

}
