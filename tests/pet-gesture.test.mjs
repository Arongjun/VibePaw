// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { HIT_BYTES, createPetContextPress, createVisibleHitReader, alphaHitAt } from "../src/pet-visible-click.js";
import {
  classifyPetRelease, createPetDragMotion, PET_SETTLE_DURATION_MS, PET_SETTLE_FRAMES,
} from "../src/pet-gesture.js";

const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
const handlers = app.slice(app.indexOf('listen("pet-input"'), app.indexOf("// 浏览器预览/窗口内"));
const interaction = app.slice(app.indexOf("/* ---------------- 窗口内交互"), app.indexOf("function spawnHearts("));

function harness({ part = "head", reduced = false, obs = false } = {}) {
  let now = 1000, nextId = 1, monitor = { x: 0, w: 1920 }, nativeDragFails = false;
  const timers = new Map(), raf = new Map(), marks = [], calls = [], anims = [];
  const hooks = {}, mouse = {}, windowListeners = {};
  let motionListener = null;
  const S = { winPos: { x: 500, y: 80 }, peekSide: null, sfxEnabled: true };
  const window = { addEventListener: (e, cb) => { windowListeners[e] = cb; } };
  const canvas = { addEventListener: (e, cb) => { mouse[e] = cb; } };
  const canvas3d = {
    addEventListener() {},
    hidden: false,
    animate: (frames, duration) => {
      const anim = { frames, duration, cancel() { this.cancelled = true; } };
      anims.push(anim);
      return anim;
    },
  };
  const document = { hidden: false };
  const context = vm.createContext({
    S, document, window, canvas, canvas3d, sessionPets: 0, BASE_W: 560, T: {},
    isObsMode: obs, petReducedMotion: { matches: reduced, addEventListener: (_, cb) => { motionListener = cb; } }, isMacPlatform: true,
    performance: { now: () => now },
    listen: (e, cb) => { hooks[e] = cb; },
    invoke: async (cmd, payload) => {
      calls.push([cmd, payload]);
      if (nativeDragFails && cmd === "start_drag") throw Error("simulated native fallback failure");
    },
    refreshWinPos: async () => {},
    getMonitorArea: async () => monitor,
    HIT_BYTES, createPetContextPress, createVisibleHitReader, alphaHitAt,
    classifyPetRelease, createPetDragMotion, PET_SETTLE_DURATION_MS, PET_SETTLE_FRAMES,
    setTimeout(cb, delay) { const id = nextId++; timers.set(id, { cb, at: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(cb) { const id = nextId++; raf.set(id, cb); return id; },
    cancelAnimationFrame(id) { raf.delete(id); },
    SKIN: () => ({ live3d: true }), live: {
      hitTest: () => ({ part, side: 1 }),
      poke: (...args) => marks.push(["poke", ...args]),
    },
    inputCheck: null, wakeFrame() {}, touchPresenceActivity() {},
    sfx: { playPet: () => marks.push(["pet-sound"]), playTouch: p => marks.push(["touch-sound", p]) },
    stats: { recordPet: () => marks.push(["pet"]), recordClick() {} },
    encourage: { onPetHead: () => null }, buildEncourageContext() {}, getActiveSkinId() {},
    spawnHearts() {}, spawnStars() {},
    openMenu() { S.menuOpen = true; }, closeMenu() { S.menuOpen = false; },
    setPeekMode: p => { S.peekSide = p; marks.push(["peek", p]); },
  });
  vm.runInContext(handlers + "\n" + interaction, context);
  const event = (button = 0) => ({ button, clientX: 40, clientY: 50, buttons: button === 0 ? 1 : 2 });
  return {
    S, document, marks, calls, anims,
    down: (button = 0) => mouse.mousedown(event(button)),
    up: (button = 0) => windowListeners.mouseup(event(button)),
    nativeUp: () => hooks["pet-input"]({ payload: { kind: "mouseup", button: "left" } }),
    reset: () => hooks["pet-input"]({ payload: { kind: "reset-pointer" } }),
    blur: () => windowListeners.blur(),
    hide: () => windowListeners.pagehide(),
    reduceMotion: () => motionListener({ matches: true }),
    lostMove: () => windowListeners.mousemove({ ...event(), buttons: 0 }),
    global: (x, y) => hooks["pet-pointer"]({ payload: { x, y } }),
    flushRaf: () => { const toRun = [...raf.values()]; raf.clear(); toRun.forEach(fn => fn()); },
    advance: ms => { now += ms; for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.cb(); } },
    setMonitor: area => { monitor = area; },
    failNativeDrag: () => { nativeDragFails = true; S.winPos = null; },
    flags: () => vm.runInContext("[!!downAt, dragging, !!S.grabbed, !!dragFrame]", context),
  };
}

const types = (h, type) => h.marks.filter(a => a[0] === type).length;
const native = (h, cmd) => h.calls.filter(a => a[0] === cmd).length;
const flags = (h, want) => assert.equal(JSON.stringify(h.flags()), JSON.stringify(want));
const debounce = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

test("head press does not react until genuine left release; native/WebView duplicates finish only once in either order", () => {
  for (const nativeFirst of [true, false]) {
    const h = harness();
    h.down(); h.advance(70);
    assert.equal(types(h, "pet"), 0);
    if (nativeFirst) { h.nativeUp(); h.up(); } else { h.up(); h.nativeUp(); }
    assert.equal(types(h, "pet"), 1);
    assert.equal(types(h, "pet-sound"), 1);
    h.down(); h.advance(70); h.up();
    assert.equal(types(h, "pet"), 2);
    assert.equal(types(h, "poke"), 1, "head combo has its existing single extra visual");
  }
});

test("short body hit preserves sound/animation exactly once; right release cannot complete a left press", () => {
  const h = harness({ part: "body" });
  h.down(); h.advance(60); h.up(2);
  assert.equal(types(h, "poke"), 0);
  flags(h, [true, false, false, false]);
  h.up(); h.nativeUp();
  assert.equal(types(h, "touch-sound"), 1);
  assert.equal(types(h, "poke"), 1);
  flags(h, [false, false, false, false]);
});

test("slow real drag release uses one short in-place canvas settle and never emits a tap or another window move", async () => {
  const h = harness();
  h.down(); h.advance(310);
  flags(h, [true, true, true, false]);
  h.advance(35); h.global(542, 131); h.flushRaf();
  assert.equal(native(h, "move_window"), 1);
  h.advance(16); h.nativeUp(); h.up();
  await debounce();
  assert.equal(types(h, "pet"), 0);
  assert.equal(types(h, "poke"), 0);
  assert.equal(native(h, "move_window"), 1);
  assert.equal(native(h, "sync_geometry"), 1);
  assert.equal(h.anims.length, 1);
  assert.equal(h.anims[0].duration, 240);
  assert.equal(h.anims[0].frames[0].transform, h.anims[0].frames.at(-1).transform);
  flags(h, [false, false, false, false]);
  h.down(); h.advance(80); h.up();
  assert.equal(h.anims[0].cancelled, true);
  assert.equal(types(h, "pet"), 1);
});

test("fast release, cancel, reduced motion and OBS do not settle; edge docking still uses current monitor", async () => {
  for (const feature of ["fast", "cancel", "reduced", "obs", "edge", "hidden", "native fallback fails"]) {
    const h = harness({ part: "body", reduced: feature === "reduced", obs: feature === "obs" });
    if (feature === "native fallback fails") h.failNativeDrag();
    if (feature === "edge") { h.setMonitor({ x: -1920, w: 1920 }); h.S.winPos = { x: -1914, y: 80 }; }
    h.down(); h.advance(310); h.advance(30);
    if (feature === "fast") h.global(642, 131);
    if (feature === "hidden") h.document.hidden = true;
    if (feature === "cancel") h.reset(); else if (feature !== "native fallback fails") h.up();
    await debounce();
    assert.equal(h.anims.length, 0, feature);
    assert.equal(types(h, "poke"), 0, feature);
    if (feature === "edge") assert.equal(h.S.peekSide, "left");
    flags(h, [false, false, false, false]);
  }
});

test("blur/lost pointer/quit cancel a short press and pending old async release cannot grab or animate a new press", async () => {
  for (const source of ["blur", "lostMove", "hide", "reset"]) {
    const h = harness();
    h.down(); h.advance(45); h[source](); h.up(); await debounce();
    assert.equal(types(h, "pet"), 0, source);
    assert.equal(h.anims.length, 0, source);
    flags(h, [false, false, false, false]);
  }
  const h = harness();
  h.down(); h.advance(310); h.up();
  h.down(); await debounce();
  assert.equal(h.anims.length, 0);
  flags(h, [true, false, false, false]);
  h.advance(35); h.up();
  assert.equal(types(h, "pet"), 1);
});

test("motion is continuous across negative monitor coordinates; a fast movement only earns settle after a genuine pause", () => {
  const m = createPetDragMotion();
  assert.equal(m.gentleAt(200), false);
  m.reset({ x: -10, y: 10 }, 200);
  m.observe({ x: -8, y: 10 }, 240);
  assert.equal(m.gentleAt(243), true);
  m.observe({ x: 15, y: 12 }, 245);
  assert.equal(m.gentleAt(256), false);
  m.observe({ x: -5000, y: 40 }, 243);
  assert.equal(m.gentleAt(390), true);
  assert.equal(classifyPetRelease({ pressed: true, elapsed: 300, holdMs: 300 }), "cancel");
});


test("reduced motion changed during a live settle cancels the visual immediately", async () => {
  const h = harness();
  h.down(); h.advance(315); h.up(); await debounce();
  assert.equal(h.anims.length, 1);
  h.reduceMotion();
  assert.equal(h.anims[0].cancelled, true);
  assert.equal(native(h, "move_window"), 0);
});
