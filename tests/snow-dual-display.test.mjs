// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import { SnowEngine } from "../src/snow-engine.js";
import { bindSnowOverlayStream, createSnowCanvasSizer, createSnowLoop,
  createSnowPointerController } from "../src/snow-overlay.js";

const platformSize = {
  primary: { w: 1280, h: 800, dpr: 2 },
  mirror: { w: 1706.667, h: 960, dpr: 1.5 },
};
const cfg = {
  enabled: true, autoClear: false, christmasTreesEnabled: false,
  desktopIconSpace: 3, targetFlakes: 40,
};
const repr = (w, h, dpr, tsMs, os, extra = {}) => {
  const dock = os === "windows"
    ? { x: 0, w, y: h - 48, h: 48, side: "bottom", cornerRadius: 0 }
    : { x: 0, w, y: h - 65, h: 65, side: "bottom", cornerRadius: 22 };
  return {
    tsMs, screenW: w, screenH: h, scaleFactor: dpr,
    workAreaTop: os === "windows" ? 0 : 28,
    windows: [{ id: 91, x: 120, y: 210, w: 760, h: 300, zOrder: 0 }],
    occluders: [{ x: 120, y: 210, w: 760, h: 300, zOrder: 0 }],
    dock, interactionExclusions: [dock], ...extra,
  };
};
function fakeHostCanvas() {
  const stats = { capture: 0, release: 0, transforms: [], clears: 0, frames: 0, resized: 0 };
  const canvas = { width: 0, height: 0, style: {},
    setPointerCapture() { stats.capture++; },
    releasePointerCapture() { stats.release++; },
  };
  const ctx = { setTransform(...t) { stats.transforms.push(t); } };
  canvas.getContext = () => ctx;
  const renderer = {
    draw() { stats.frames++; },
    clear() { stats.clears++; },
    setView() { stats.resized++; },
    releaseLedgeStrip() {},
  };
  return { canvas, ctx, renderer, stats };
}
function frames() {
  let serial = 0;
  const queue = new Map();
  return {
    raf(callback) {
      queue.set(++serial, callback);
      return serial;
    },
    cancel(id) { queue.delete(id); },
    run(ts) {
      const current = Array.from(queue.values());
      queue.clear();
      for (const f of current) f(ts);
    },
    get pending() { return queue.size; },
  };
}
const readSize = () => ({ w: 900, h: 620, dpr: 1 });

async function primary(os) {
  const e = new SnowEngine(cfg);
  const f = frames(), { canvas, ctx, renderer, stats } = fakeHostCanvas();
  const hover = [];
  const pointer = createSnowPointerController(e, canvas, { update: hit => hover.push(hit) });
  const sizer = createSnowCanvasSizer(canvas, ctx, e, true);
  const { w, h, dpr } = platformSize.primary;
  let stream;
  const core = {
    Channel: class { constructor() { stream = this; } },
    async invoke(name) {
      if (name === "snow_get_state") return {
        config: cfg, surfaces: repr(w, h, dpr, 1000, os),
        env: { platform: os, lowPower: false, reducedMotion: false },
      };
      assert.equal(name, "subscribe_snow_stream");
    },
  };
  await bindSnowOverlayStream(core, {
    engine: e,
    applyConfig: x => e.setConfig(x),
    onPointer: p => pointer.move(p.x, p.y, p.inside),
    onPaused: () => pointer.cancel(),
    onGeometry: () => pointer.geometryChanged(),
    onCaptureLost: () => pointer.captureLost(),
  });
  const loop = createSnowLoop({ engine: e, renderer, sizer, readSize,
    raf: f.raf.bind(f), cancel: f.cancel.bind(f) });
  loop.start();
  return {
    e, f, hover, pointer, canvas, stats, loop,
    send: (type, payload) => stream.onmessage({ type, payload }),
  };
}

// Plant a real pile (no stubbed hitTest, interaction, geometry or SnowLoop).
function armOnWindow(c, col = 80) {
  const e = c.e;
  const s = e.windows[0];
  assert.ok(s && s.pile.n > col);
  s.pile.h.fill(12);
  s.pile.touch();
  const x = s.x + s.inset + (col + .5) * s.pile.pitch;
  const y = s.topY - 7;
  c.send("configChanged", { ...cfg, interactiveMode: true });
  c.send("pointer", { x, y, inside: true });
  c.pointer.down(x, y, 101);
  assert.equal(e.press?.hit?.kind, "roll");
  return { x, y };
}

test("primary overlay keeps interaction on its own host during foreign fullscreen, pause and teardown", async () => {
  for (const os of ["windows", "macos"]) {
    const a = await primary(os);
    const b = await primary(os); // minimal second-view isolation/teardown control
    const { w, h, dpr } = platformSize.mirror;
    b.send("surfaces", repr(w, h, dpr, 1010, os));
    a.f.run(16);
    b.f.run(16);
    assert.equal(a.canvas.width, Math.round((1280 - 2 * (os === "windows" ? 281 : 0)) * 2));
    assert.equal(b.canvas.width, Math.round((w - 2 * (os === "windows" ? 288 : 0)) * dpr));
    assert.equal(b.canvas.height, Math.round(h * dpr));
    const screenA = a.e.windows[0].pile;
    const screenB = b.e.windows[0].pile;
    assert.notEqual(screenA, screenB, "same native window id is scoped to its local monitor");
    const { x, y } = armOnWindow(a);
    assert.equal(a.stats.capture, 1);
    assert.equal(b.stats.capture, 0);
    const previously = b.e.t;
    b.send("envChanged", { fullscreenActive: true, captureActive: false, interactiveMode: false });
    b.f.run(32);
    b.f.run(3201);
    assert.equal(b.e.t, previously);
    if (os === "windows") assert.equal(b.canvas.width, 0, "release only the fullscreen view backing bitmap");
    a.f.run(32);
    a.pointer.move(x + 12, y, true, 1, 101);
    assert.ok(a.e.dragging);
    assert.equal(a.stats.release, 0, "foreign pause cannot revoke a held gesture");
    b.loop.stop();
    assert.equal(b.f.pending, 0);
    assert.equal(a.f.pending, 1);
    assert.equal(a.e.windows[0].pile, screenA);
    a.pointer.up(x + 12, y, 101);
    assert.equal(a.stats.release, 1);
    a.loop.stop();
  }
});

function mirrorPacket(os, seq, surfaces = {}, env = {}, opts = {}) {
  const { w, h, dpr } = platformSize.mirror;
  return {
    generation: 601, seq,
    surfaces: repr(w, h, dpr, 1500 + seq * 16, os, surfaces),
    env: { platform: os, batterySaverActive: false, reducedMotion: false,
      fullscreenActive: false, ...env },
    ...opts,
  };
}

async function mirror(os, extra = {}) {
  const { createSnowMirror } = await import("../src/snow-mirror.js");
  const f = frames(), { canvas, renderer, stats } = fakeHostCanvas();
  const m = createSnowMirror(canvas, {
    platformDefault: os, raf: f.raf.bind(f), cancel: f.cancel.bind(f),
    readSize, makeRenderer: () => renderer, ...extra,
  });
  return { ...m, f, canvas, stats };
}

test("passive view: local packets only, malformed or stale generations cannot remap or revive it", async () => {
  for (const os of ["macos", "windows"]) {
    const b = await mirror(os);
    const { w, h, dpr } = platformSize.mirror;
    assert.equal(b.receive(mirrorPacket(os, 1, {}, {}, { cfg })), true);
    b.f.run(16);
    assert.equal(b.engine.screenW, w);
    assert.equal(b.engine.screenH, h);
    assert.equal(b.engine.surfaceViewport.dpr, dpr);
    const bogus = { screenW: 800, scaleFactor: 2 };
    assert.equal(b.receive(mirrorPacket(os, 2, bogus, {}, { generation: 602 })), false);
    assert.equal(b.receive(mirrorPacket(os, 1, bogus)), false);
    assert.equal(b.receive(mirrorPacket(os, .5, bogus)), false);
    assert.equal(b.engine.screenW, w);
    assert.equal(b.receive(mirrorPacket(os, 2, { scaleFactor: 2 })), false,
      "a changed monitor/DPI retires this view and keeps stale geometry hidden");
    b.f.run(32);
    assert.equal(b.canvas.width, 0);
    assert.equal(b.engine.surfaceViewport.dpr, dpr);
    b.dispose();
    assert.equal(b.f.pending, 0);
    assert.equal(b.receive(mirrorPacket(os, 3)), false);
    assert.equal(b.f.pending, 0, "a queued native packet cannot restart the disposed mirror");
    assert.equal(b.canvas.width, 0);
  }
});

test("live primary input outlasts passive fullscreen, DPI remap, teardown and reconnect", async () => {
  for (const os of ["macos", "windows"]) {
    const a = await primary(os);
    const b = await mirror(os);
    const switched = { ...cfg, audioEnabled: true, interactiveMode: true, autoClear: true,
      reindeerIntervalSec: 120, snowballsEnabled: true };
    assert.equal(b.receive(mirrorPacket(os, 1, {}, {}, {
      cfg: switched,
      action: "reindeer_now", pointer: { x: 500, y: 203, inside: true },
      dockStroke: { id: 1 },
    })), true);
    const { x, y } = armOnWindow(a);
    a.f.run(16);
    b.f.run(16);
    const ae = a.e, be = b.engine, before = be.t;
    const pileA = ae.windows[0].pile, pileB = be.windows[0].pile;
    pileB.h[87] = 7;
    assert.equal(be.config.audioEnabled, false);
    assert.equal(be.config.interactiveMode, false);
    assert.equal(be.config.autoClear, false);
    be.t = 300;
    b.f.run(34);
    assert.equal(be.flight, null);
    assert.equal(be.festival.scene, null);
    assert.equal(be.meteor, null);
    assert.deepEqual(be.drainEvents(), null);
    assert.ok(be.t > before);
    assert.equal(b.stats.capture, 0);
    assert.equal(be.pointer, null);
    const t = be.t;
    assert.equal(b.receive(mirrorPacket(os, 2, { fullscreenActive: true }, { fullscreenActive: true })), true);
    b.f.run(50);
    b.f.run(3100);
    assert.equal(be.t, t);
    a.f.run(50);
    a.pointer.move(x + 25, y, true, 1, 101);
    assert.ok(ae.dragging && !ae.fullscreenActive);
    assert.equal(a.stats.release, 0);
    assert.equal(ae.windows[0].pile, pileA);
    assert.equal(b.receive(mirrorPacket(os, 3)), true);
    b.f.run(3116);
    assert.equal(be.windows[0].pile, pileB);
    assert.equal(be.surfaceViewport.dpr, platformSize.mirror.dpr);
    b.dispose();
    assert.equal(b.f.pending, 0);
    const replug = await mirror(os);
    assert.equal(replug.receive(mirrorPacket(os, 1, { scaleFactor: 2 }, {}, { cfg, generation: 602 })), true);
    replug.f.run(16);
    assert.equal(replug.engine.surfaceViewport.dpr, 2);
    assert.notEqual(replug.engine.windows[0].pile, pileB);
    assert.equal(replug.engine.windows[0].pile.h[87], 0, "a reconnected new view starts fresh");
    assert.equal(ae.windows[0].pile, pileA);
    assert.ok(ae.dragging);
    a.pointer.up(x + 25, y, 101);
    assert.equal(a.stats.release, 1);
    replug.dispose();
    a.loop.stop();
  }
});


test("passive 4K: render real snow at a bounded backing size; capture-block pauses without clearing metadata", async () => {
  for (const os of ["macos", "windows"]) {
    const b = await mirror(os);
    const large = { screenW: 3840, screenH: 2160, scaleFactor: 1,
      dock: { x: 0, w: 3840, y: 2112, h: 48, side: "bottom", cornerRadius: 0 },
      interactionExclusions: [] };
    assert.equal(b.receive(mirrorPacket(os, 1, large, {}, { cfg: { ...cfg, desktopIconSpace: 0 } })), true);
    for (let i = 1; i <= 60; i++) b.f.run(i * 1000 / 60);
    assert.equal(b.engine.screenW, 3840);
    assert.equal(b.engine.screenH, 2160);
    assert.equal(b.canvas.style.width, "3840px");
    assert.ok(b.canvas.width < 3840 && b.canvas.width * b.canvas.height <= 4_000_000);
    assert.ok(b.stats.frames >= 29 && b.stats.frames <= 31);
    assert.ok(b.engine.flakes.length > 0);
    const p = b.engine.windows[0].pile;
    assert.equal(b.receive(mirrorPacket(os, 2, large, { captureBlocked: true })), true);
    assert.equal(b.canvas.width, 0);
    assert.equal(b.f.pending, 0);
    assert.equal(b.engine.windows[0].pile, p, "a protection block hides the bitmap but not the scene");
    assert.equal(b.receive(mirrorPacket(os, 3, large)), true);
    b.f.run(1800);
    assert.equal(b.engine.windows[0].pile, p);
    assert.ok(b.canvas.width && b.canvas.width * b.canvas.height <= 4_000_000);
    b.dispose();
  }
});

test("mirror document startup tolerates initial and duplicate no-op native resize events", async (t) => {
  const handlers = new Map();
  const canvas = fakeHostCanvas().canvas;
  const window = {
    innerWidth: 1200, innerHeight: 800, devicePixelRatio: 2,
    addEventListener(event, handler) { handlers.set(event, handler); },
  };
  const globals = {
    window, document: { getElementById: id => id === "snow-mirror" ? canvas : null },
    innerWidth: window.innerWidth, innerHeight: window.innerHeight, devicePixelRatio: window.devicePixelRatio,
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  };
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  await import("../src/snow-mirror.js?document-startup-fixture");
  assert.equal(typeof window.__VP_SNOW_MIRROR__, "function");
  const packet = seq => mirrorPacket("macos", seq,
    { screenW: 1200, screenH: 800, scaleFactor: 2 }, {}, { cfg });
  handlers.get("resize")?.(); // Native construction can dispatch before the first envelope.
  assert.equal(window.__VP_SNOW_MIRROR__(packet(1)), true);
  handlers.get("resize")?.(); // Native presentation can report the same viewport again.
  assert.equal(window.__VP_SNOW_MIRROR__(packet(2)), true);
  handlers.get("pagehide")?.();
  assert.equal(window.__VP_SNOW_MIRROR__(packet(3)), false);
});


test("passive visible viewport disagreement releases backing until a matching viewport returns", async () => {
  let size = { ...platformSize.mirror };
  const b = await mirror("windows", { viewport: () => size });
  assert.equal(b.receive(mirrorPacket("windows", 1, {}, {}, { cfg })), true);
  b.f.run(16);
  const baked = b.canvas.width, t = b.engine.t;
  assert.ok(baked > 0);
  size = { ...size, dpr: 1.525 };
  b.checkViewport();
  assert.equal(b.canvas.width, 0);
  assert.equal(b.f.pending, 0);
  // A valid envelope may arrive during the native resize, without ever
  // drawing stale geometry to the newly exposed portion of the monitor.
  assert.equal(b.receive(mirrorPacket("windows", 2)), true);
  b.f.run(32);
  assert.equal(b.canvas.width, 0);
  assert.equal(b.engine.t, t);
  size = { ...platformSize.mirror, w: platformSize.mirror.w - 1 };
  b.checkViewport();
  b.f.run(48);
  assert.equal(b.canvas.width, baked);
  assert.ok(b.engine.t > t);
  b.dispose();
});
