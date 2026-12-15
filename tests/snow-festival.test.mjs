// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import { SnowEngine, DEFAULT_SNOW_CONFIG, MAX_WINDOW_SURFACES } from "../src/snow-engine.js";
import { bindSnowOverlayStream } from "../src/snow-overlay.js";
import { drawSnowBuddies } from "../src/snow-buddies.js";

function snap(extra = {}) {
  return { tsMs: 10, screenW: 1200, screenH: 800, scaleFactor: 1.5, windows: [], occluders: [],
    dock: { x: 0, y: 752, w: 1200, h: 48, side: "bottom", cornerRadius: 0 },
    interactionExclusions: [{ x: 0, y: 752, w: 1200, h: 48 }], ...extra };
}
function instance(opts = {}, platform = "windows", extra = {}) {
  const e = new SnowEngine({ enabled: true, targetFlakes: 40, autoClear: false, christmasTreesEnabled: false,
    desktopIconSpace: 3, ...opts });
  e.setPlatform(platform);
  e.syncSurfaces(snap(extra));
  e._nextMeteor = Infinity;
  return e;
}
const tick = (e, seconds, fps = 60) => {
  for (let i = 0; i < Math.round(seconds * fps); i++) e.step(1 / fps);
};

const action = "snow_buddy_now";
const blocked = { x: 0, y: 620, w: 1200, h: 180 };

test("theatre: first slot 30–60s, then 60–120s, a single 5.6s performance and no missed-slot queue", () => {
  const e = instance(), f = e.festival;
  assert.ok(f.playAt >= 30 && f.playAt <= 60);
  e.t = f.playAt - .04;
  e.step(.02);
  assert.equal(f.scene, null);
  e.step(.03);
  assert.ok(f.scene);
  const next = f.playAt;
  assert.ok(next - e.t >= 60 && next - e.t <= 120);
  tick(e, 5.4);
  assert.ok(f.scene);
  tick(e, .3);
  assert.equal(f.scene, null);
  e.t = next;
  e.setConfig({ interactiveMode: true });
  e.step(.02);
  assert.equal(f.scene, null);
  assert.ok(f.playAt - e.t >= 60);
  e.setConfig({ interactiveMode: false });
  tick(e, 5);
  assert.equal(f.scene, null);
});

test("manual snow buddies are visual-only, click-through, short-lived and never queue behind another request", async () => {
  const e = instance();
  let channel;
  await bindSnowOverlayStream({
    Channel: class { constructor() { channel = this; } },
    invoke: async () => null,
  }, { engine: e, onPointer: p => e.pointerMove(p.x, p.y), onPaused: () => {} });
  const send = () => channel.onmessage({ type: "action", payload: { action } });
  send();
  const s = e.festival.scene;
  assert.ok(s && !e.config.interactiveMode && !e.dragging);
  assert.equal(e.balls.length, 0);
  send();
  assert.equal(e.festival.scene, s);
  assert.equal(e.trigger(action), false);
  channel.onmessage({ type: "pointer", payload: { x: s.x - 52, y: s.y - 22 } });
  assert.equal(e.festival.scene, null);
  assert.equal(e.trigger(action), false);
  tick(e, 10);
  assert.equal(e.festival.scene, null);
  e.pointerMove(50, 100);
  assert.ok(e.trigger(action));
  assert.ok(e.trigger("reindeer_now"));
  assert.equal(e.festival.scene, null);
  const plane = e.flight;
  assert.equal(e.trigger("reindeer_now"), false);
  assert.equal(e.flight, plane);
  assert.equal(e.trigger(action), false);
});

test("theatre: respect both desktop gutters, true dock bounds, window occlusion, scale/layout change, no unsafe fallback", () => {
  for (const os of ["macos", "windows"]) {
    for (const extra of [
      { windows: [{ ...blocked, id: 42, zOrder: 0 }] },
      { occluders: [blocked] }, { interactionExclusions: [blocked] },
      { dock: { x: 470, y: 752, h: 48, w: 160, side: "bottom" } },
      { windows: Array.from({ length: MAX_WINDOW_SURFACES }, (_, id) => ({ id, x: 5, y: 6, w: 40, h: 50 })) },
    ]) {
      const e = instance({}, os, extra);
      assert.equal(e.trigger(action), false);
      e.t = e.festival.playAt;
      e.step(.02);
      assert.equal(e.festival.scene, null);
      e.syncSurfaces(snap({ tsMs: 50 }));
      tick(e, .2);
      assert.equal(e.festival.scene, null);
    }
    const dock = os === "macos" ? { x: 216, y: 728, w: 768, h: 67, side: "bottom", cornerRadius: 22 } : snap().dock;
    for (const change of [{ spaceSwitched: true }, { scaleFactor: 2 }, { occluders: [blocked] },
      { interactionExclusions: [blocked] }, { dock: { ...dock, x: 6, y: 714 } }]) {
      const e = instance({}, os, { dock });
      assert.ok(e.trigger(action));
      const s = e.festival.scene;
      assert.ok(s.y <= dock.y && s.x - 216 > e.snowBounds.left && s.x + 216 < e.snowBounds.right);
      e.syncSurfaces(snap({ dock, tsMs: 40, ...change }));
      e.step(.02);
      assert.equal(e.festival.scene, null);
    }
    const ground = instance({}, os, { dock: null, interactionExclusions: [] });
    assert.ok(ground.trigger(action));
    assert.equal(ground.festival.scene.id, "ground");
  }
  assert.equal(new SnowEngine({ enabled: true }).trigger(action), false);
});

test("both automatic activities yield to power, motion, fullscreen, visibility, direct play, plows and night deliveries", () => {
  for (const guard of [
    e => e.setEnvironment({ batterySaverActive: true }),
    e => e.setEnvironment({ reducedMotion: true }),
    e => e.setConfig({ saveBattery: true }),
    e => { e.reducedMotion = true; },
    e => e.setEnvironment({ fullscreenActive: true }),
    e => { e.festival.hidden = true; },
    e => e.setConfig({ interactiveMode: true }),
    e => e.trigger("plow_now"),
    e => e.trigger("night_route"),
  ]) {
    const e = instance();
    assert.ok(e.trigger(action));
    guard(e);
    e.festival.flightAt = e.t;
    e.step(.02);
    assert.equal(e.festival.scene, null);
    assert.ok(!e.flight?.automatic);
    assert.equal(e.trigger(action), false);
  }
  const e = instance();
  e.festival.flightAt = 0;
  e.step(.01);
  assert.ok(e.flight?.automatic);
  tick(e, 5);
  assert.ok(e.gifts.length > 0);
  e.setConfig({ interactiveMode: true });
  assert.equal(e.flight, null);
  assert.equal(e.gifts.length, 0);
  assert.equal(e.trail.length, 0);
});

test("clock keeps 2/5/10/20/40 minute choices; sleigh has priority, bounded deferral and a full cooldown after a miss", () => {
  assert.equal(DEFAULT_SNOW_CONFIG.reindeerIntervalSec, 300);
  for (const seconds of [120, 300, 600, 1200, 2400]) {
    const e = instance({ reindeerIntervalSec: seconds });
    const f = e.festival;
    assert.equal(f.flightAt, seconds);
    e.t = seconds - 4;
    f.playAt = e.t;
    e.step(.01);
    assert.equal(f.scene, null);
    e.t = seconds;
    e.step(.01);
    assert.ok(e.flight?.automatic);
    assert.equal(f.flightAt, e.t + seconds);
    assert.equal(e.trigger(action), false);
  }
  const e = instance(), f = e.festival;
  e.t = f.flightAt;
  e.setConfig({ interactiveMode: true });
  e.step(.01);
  e.setConfig({ interactiveMode: false });
  e.t += 18.01;
  e.step(.01);
  assert.ok(e.flight?.automatic);
  e.setConfig({ reindeerIntervalSec: 600, interactiveMode: true });
  assert.equal(f.flightAt, e.t + 600);
  e.t = f.flightAt + 21;
  e.step(.01);
  e.setConfig({ interactiveMode: false });
  assert.equal(f.flightAt, e.t + 600);
  tick(e, 1);
  assert.equal(e.flight, null);
});

test("manual theatre borrows the paused workshop space without discarding it; flights go around the panel", () => {
  for (const os of ["windows", "macos"]) {
    const e = instance({}, os), f = e.festival;
    e.setConfig({ interactiveMode: true });
    assert.ok(e.trigger("snow_workshop"));
    const w = e.workshop;
    Object.assign(w, { stage: 1, progress: .77, powder: .22 });
    assert.equal(e.trigger(action), false);
    e.setConfig({ interactiveMode: false });
    assert.equal(e.workshopVisible, true);
    const state = () => [e.workshop.stage, e.workshop.progress, e.workshop.powder];
    const saved = state();
    e.t = f.playAt;
    e.step(.02);
    assert.equal(f.scene, null, "the automatic slot must be skipped even after the timeout");
    assert.ok(f.playAt > e.t + 59);
    e.syncSurfaces(snap({ tsMs: 15, occluders: [blocked] }));
    assert.equal(e.trigger(action), false);
    assert.equal(e.workshopVisible, true);
    assert.equal(f.nextShow, 0);
    e.syncSurfaces(snap({ tsMs: 18 }));
    assert.ok(e.trigger(action));
    assert.equal(e.workshopVisible, false);
    assert.equal(w.visible, true, "do not rewrite layout state");
    assert.equal(e.trigger(action), false);
    tick(e, 1);
    assert.ok(f.scene?.manual);
    assert.equal(e.dragging, false);
    assert.equal(e.config.interactiveMode, false);
    tick(e, 9);
    assert.equal(f.scene, null);
    assert.equal(e.workshopVisible, true);
    assert.equal(e.workshop, w);
    assert.deepEqual(state(), saved);
    f.flightAt = e.t;
    tick(e, 21);
    assert.ok(e.flight?.automatic);
    assert.equal(e.santaFlightCount, 1);
    tick(e, 6);
    assert.equal(e.flight, null);
    assert.ok(e.gifts.length > 0 && e.gifts.every(g => g.landed && Math.abs(g.x - w.x) >= 160));
    assert.deepEqual(state(), saved);
    tick(e, 40); // let the presents fade before borrowing the stage again
    assert.ok(e.trigger(action));
    e.setConfig({ interactiveMode: true });
    assert.equal(f.scene, null, "re-arming interaction pre-empts the manual performance");
    assert.equal(e.workshopVisible, true);
    assert.ok(e.trigger("snow_workshop"));
    assert.equal(e.workshop, w);
    assert.deepEqual(state(), saved);
    e.setConfig({ interactiveMode: false });
    tick(e, 11);
    assert.ok(e.trigger(action));
    e.pointerMove(f.scene.x, f.scene.y - 5);
    assert.equal(f.scene, null);
    assert.equal(e.workshopVisible, true);
    assert.deepEqual(state(), saved);
  }
});

test("one Santa flight = at most one 1–3 parcel batch; no Santa, unsafe corridor or changed layout means no retry", () => {
  for (const fps of [30, 60, 120]) for (const os of ["macos", "windows"]) {
    const e = instance({ windBias: 1.5 }, os);
    e.trigger("reindeer_now");
    let batches = 0, previous = 0;
    for (let i = 0; i < 10 * fps; i++) {
      e.step(1 / fps);
      if (e.gifts.length > previous) batches++;
      previous = e.gifts.length;
    }
    assert.equal(batches, 1);
    assert.ok(previous >= 1 && previous <= 3 && e.gifts.every(g => g.landed && g.surfaceId === "dock"));
    e.syncSurfaces(snap({ tsMs: 60, interactionExclusions: [blocked] }));
    e.step(.02);
    assert.equal(e.gifts.length, 0);
  }
  for (const santaWithReindeer of [false, true]) {
    const e = instance({ santaWithReindeer }, "macos", santaWithReindeer ? { occluders: [blocked] } : {});
    e.trigger("reindeer_now");
    e.setConfig({ santaWithReindeer: true });
    tick(e, 5.4);
    e.syncSurfaces(snap({ tsMs: 100 }));
    tick(e, 4);
    assert.equal(e.gifts.length, 0);
  }
  const e = instance();
  e.trigger("reindeer_now");
  e.setConfig({ santaWithReindeer: false });
  tick(e, 10);
  assert.equal(e.gifts.length, 0);
});

test("night route has its own stations, not a second parcel lottery; manual snow activities remain available", () => {
  const e = instance();
  assert.ok(e.trigger("night_route"));
  assert.ok(e.flight.night && e.flight.batchSize === 0);
  assert.equal(e.trigger("reindeer_now"), false);
  tick(e, 6);
  assert.ok(e.night.stops.some(s => s.sent));
  assert.ok(e.gifts.every(g => g.delivery));
  e.trigger("stop_night_route");
  assert.ok(e.trigger("build_snowman"));
  assert.equal(e.balls.length, 3);
  assert.ok(e.trigger("snow_burst"));
});

test("render passes, frame rate and gift clearance cannot resample snow or the next sleigh's route", () => {
  const route = e => [e.flight.dir, e.flight.y, e.flight.dropAt, e.flight.batchSize];
  const a = instance(), b = instance();
  const data = { x: 600, y: 750, side: -1, age: 1.03, story: "chase", duration: 8.8, scale: 1, bank: new Float32Array(37) };
  const sample = () => {
    const log = [];
    const g = new Proxy({ globalAlpha: 1 }, { get: (o, k) => k in o ? o[k] : (...args) => log.push([k, ...args]) });
    drawSnowBuddies(g, data);
    return log;
  };
  for (const story of ["chase", "pine", "post", "present"]) {
    data.story = story;
    const poses = new Set();
    for (let i = 1; i < 18; i++) {
      data.age = i * .48;
      const trace = sample();
      assert.deepEqual(trace, sample());
      assert.equal(trace.filter(a => a[0] === "save").length, trace.filter(a => a[0] === "restore").length);
      assert.ok(trace.every(a => a.every(x => typeof x !== "number" || Number.isFinite(x))));
      poses.add(JSON.stringify(trace));
    }
    assert.equal(poses.size, 17);
  }
  b.syncSurfaces(snap({ tsMs: 21, interactionExclusions: [blocked] }));
  for (let pass = 0; pass < 4; pass++) {
    a.trigger("reindeer_now");
    b.trigger("reindeer_now");
    assert.deepEqual(route(a), route(b));
    for (let i = 0; i < 281; i++) a._stepFlight(1 / 30);
    for (let i = 0; i < 1100; i++) b._stepFlight(1 / 120);
    assert.equal(a._rng(), b._rng());
  }
});

test("the theatre rotates six friends across four acts; only successful starts advance the shared bill", () => {
  const e = instance();
  const f = e.festival;
  const programme = [["chase", 8.8], ["pine", 9], ["post", 9.4], ["present", 9.2]];
  for (const [i, [story, duration]] of programme.entries()) {
    e.syncSurfaces(snap({ tsMs: i * 2 + 70, occluders: [blocked] }));
    assert.equal(e.trigger(action), false);
    assert.equal(f.nextShow, i);
    e.syncSurfaces(snap({ tsMs: i * 2 + 71 }));
    assert.ok(e.trigger(action));
    assert.equal(f.scene.story, story);
    assert.equal(f.scene.duration, duration);
    assert.equal(f.scene.manual, true);
    assert.equal(e.trigger(action), false);
    assert.equal(f.nextShow, (i + 1) % 4);
    tick(e, duration + 1.1);
    assert.equal(f.scene, null);
  }
  for (const [story] of programme) {
    f.flightAt = f.playAt + 180;
    e.t = f.playAt;
    e.step(.02);
    assert.equal(f.scene.story, story);
    assert.equal(f.scene.duration, 5.6);
    assert.equal(f.scene.manual, false);
    tick(e, 5.7);
    assert.equal(e.gifts.length, 0);
    assert.equal(e.balls.length, 0);
    assert.equal(e.flight, null);
  }
  tick(e, 1.2);
  assert.ok(e.trigger(action));
  tick(e, 10);
  f.flightAt = f.playAt + 180;
  e.t = f.playAt;
  e.step(.02);
  assert.equal(f.scene.story, "pine", "an automatic slot does not repeat the manual act");
});


test("sleigh: use a clear shoulder or a higher route on busy desktops, never behind the app or in icon columns", () => {
  for (const os of ["windows", "macos"]) for (const fps of [30, 60, 120]) {
    const win = os === "windows";
    for (const windows of [
      [{ id: 7, x: 375, y: 68, w: 465, h: 684, zOrder: 0 }, { id: 8, x: 0, y: 296, w: 320, h: 384, zOrder: 1 }],
      [{ id: 37, x: 0, y: 192, w: 1200, h: 560, zOrder: 0 }],
    ]) {
      const dock = win ? snap().dock : { x: 215, y: 728, w: 770, h: 66, side: "bottom", cornerRadius: 16 };
      const e = instance({ christmasTreesEnabled: true, reindeerIntervalSec: 120 }, os, {
        workAreaTop: win ? 0 : 28, scaleFactor: win ? 1.5 : 2, dock, windows,
        interactionExclusions: [dock], occluders: [{ x: 870, y: 380, w: 230, h: 300 }],
      });
      e.t = e.festival.flightAt;
      e.step(1 / fps);
      const f = e.flight;
      assert.ok(f?.automatic && f.release);
      const first = f.release.site;
      assert.ok(windows.length === 1 ? first.id === 37 : first.x < 355);
      tick(e, f.release.at, fps);
      assert.ok(e.gifts.length > 0 && e.gifts.length <= 3);
      assert.equal(f.sent, e.gifts.length);
      assert.equal(f.batchSize, 0);
      assert.ok(e.gifts.every(g => g.site.fromX === first.x && g.site.fromY === first.fromY));
      for (const g of e.gifts) {
        assert.ok(g.site.x >= e.snowBounds.left + 26 && g.site.x <= e.snowBounds.right - 26);
        assert.ok(g.site.base <= dock.y);
      }
      tick(e, 5, fps);
      assert.equal(e.gifts.length, f.sent);
      assert.ok(e.gifts.every(g => g.landed));
    }
  }
});

test("sleigh: defer briefly behind a maximized app or meteor, never replay a missed slot", () => {
  const full = { windows: [{ id: 16, x: 0, y: 20, w: 1200, h: 732, zOrder: 0 }] };
  const e = instance({}, "windows", full);
  assert.equal(e.trigger("reindeer_now"), false);
  e.t = e.festival.flightAt;
  tick(e, 22);
  assert.equal(e.santaFlightCount, 0);
  e.syncSurfaces(snap({ tsMs: 78 }));
  tick(e, 1);
  assert.equal(e.flight, null);
  e.t = e.festival.flightAt;
  e._nextMeteor = e.t;
  e._stepMeteor(.01);
  tick(e, 1);
  assert.equal(e.flight, null);
  tick(e, .5);
  assert.ok(e.flight?.automatic);
  assert.equal(e.santaFlightCount, 1);
});

test("sleigh: recheck planned airspace and layout epoch before releasing a single batch", () => {
  for (const change of [{ spaceSwitched: true }, { scaleFactor: 2 }, { interactionExclusions: [blocked] }]) {
    const e = instance();
    assert.ok(e.trigger("reindeer_now"));
    const f = e.flight;
    tick(e, f.release.at - .2);
    e.syncSurfaces(snap({ tsMs: 55, ...change }));
    tick(e, 1);
    e.syncSurfaces(snap({ tsMs: 96 }));
    tick(e, 5);
    assert.equal(f.sent, 0);
    assert.equal(e.gifts.length, 0);
  }
});

test("sleigh: a rising snow ridge still catches a moving parcel after its visual floor shifts upward", () => {
  const e = instance();
  assert.ok(e.trigger("reindeer_now"));
  tick(e, e.flight.release.at + .1);
  const g = e.gifts.find(g => g.vx);
  assert.ok(g);
  const floor = e.dock.topY;
  g.y = floor - 3;
  g.vy = 80;
  e.dock.pile.h.fill(12);
  e._stepGifts(.02);
  assert.ok(g.landed && g.y === floor - 12 && g.surfaceId === "dock");
});

test("theatre: fit the real gap between firs on shorter Docks and narrow taskbars without stealing icon columns", () => {
  for (const os of ["windows", "macos"]) {
    const win = os === "windows";
    const dock = win ? { ...snap().dock, w: 960 } : { x: 205, y: 728, w: 550, h: 66, side: "bottom", cornerRadius: 16 };
    const layout = { screenW: 960, dock, interactionExclusions: [dock], scaleFactor: win ? 1.5 : 2 };
    const e = instance({ christmasTreesEnabled: true }, os, layout);
    assert.equal(e.trees.length, 2);
    const f = e.festival;
    e.t = f.playAt;
    e.step(.02);
    const s = f.scene;
    assert.ok(s && !s.manual && s.scale >= .72 && s.scale < 1);
    const l = s.x - 216 * s.scale, r = s.x + 216 * s.scale;
    assert.ok(l >= e.snowBounds.left + 6 && r <= e.snowBounds.right - 6);
    assert.ok(e.trees.every(tree => tree.x + 54 <= l || tree.x - 54 >= r));
    e.syncSurfaces(snap({ ...layout, tsMs: 50, occluders: [{ x: l + 1, y: dock.y - 4, h: 4, w: 1 }] }));
    e.step(.02);
    assert.equal(f.scene, null, "a new foreground occluder stops the act, not just the next one");
  }
});

test("theatre: find an off-centre shoulder and respect pointer, paused panel and existing progress", () => {
  for (const os of ["windows", "macos"]) {
    const dock = os === "windows" ? { ...snap().dock, w: 1920 }
      : { x: 240, y: 728, w: 1440, h: 66, side: "bottom", cornerRadius: 16 };
    const e = instance({ christmasTreesEnabled: true }, os, { screenW: 1920, dock,
      windows: [{ id: 7, x: 0, y: 150, w: 640, h: 610, zOrder: 0 }], interactionExclusions: [dock] });
    e.setConfig({ interactiveMode: true });
    assert.ok(e.trigger("snow_workshop"));
    e.workshop.progress = .6;
    e.setConfig({ interactiveMode: false });
    const f = e.festival;
    e.t = f.playAt;
    e.step(.02);
    assert.ok(f.scene && !f.scene.manual && e.workshopVisible);
    assert.ok(f.scene.x - f.scene.scale * 216 >= e.workshop.x + 140);
    e.pointerMove(f.scene.x, f.scene.y - 20);
    assert.equal(f.scene, null);
    assert.equal(e.workshop.progress, .6);
    assert.equal(e.workshopVisible, true);
    assert.equal(e.config.interactiveMode, false);
  }
});

test("theatre: one brief second chance for a meteor or temporary blockage, no late queue or priority inversion", () => {
  for (const meteor of [false, true]) {
    const e = instance({}, "windows", meteor ? {} : { occluders: [blocked] });
    const f = e.festival;
    e.t = f.playAt;
    if (meteor) { e._nextMeteor = e.t; e._stepMeteor(.01); }
    e.step(.02);
    assert.equal(f.scene, null);
    assert.equal(f.nextShow, 0);
    assert.equal(f.retryAt - e.t, meteor ? 1.5 : 12);
    e.syncSurfaces(snap({ tsMs: 68 }));
    tick(e, meteor ? 1.6 : 12.1);
    assert.ok(f.scene && !f.scene.manual && f.scene.story === "chase");
    assert.equal(f.retryAt, Infinity);
  }
  for (const stop of ["guard", "late", "sleigh", "blocked"]) {
    const e = instance({}, "macos", { occluders: [blocked] });
    const f = e.festival;
    e.t = f.playAt;
    e.step(.02);
    const retry = f.retryAt;
    if (stop !== "blocked") e.syncSurfaces(snap({ tsMs: 68 }));
    if (stop === "guard") e.setEnvironment({ batterySaverActive: true });
    if (stop === "sleigh") f.flightAt = retry + 5;
    e.t = retry + (stop === "late" ? 1.2 : 0);
    e.step(.02);
    assert.equal(f.scene, null);
    assert.equal(f.nextShow, 0);
    assert.equal(f.retryAt, Infinity);
  }
});
