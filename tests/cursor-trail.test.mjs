// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw)

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CursorTrailLayer, DEFAULT_TRAIL_CONFIG, TRAIL_THEMES,
  MAX_TRAIL_PARTICLES, MAX_TRAIL_RIPPLES, mountCursorTrailControls, resolveTrailTheme,
} from "../src/cursor-trail.js";
import { bindSnowOverlayStream, createOverlayEffects } from "../src/snow-overlay.js";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

function fixture(options = {}) {
  const draws = [], clears = [];
  const noop = () => {};
  const ctx = new Proxy({
    drawImage: (...args) => draws.push(args),
    clearRect: (...args) => clears.push(args),
  }, { get: (obj, key) => obj[key] ?? noop });
  const frames = new Map();
  const listeners = new Set();
  const motion = {
    matches: false,
    addEventListener: (_event, fn) => listeners.add(fn),
    removeEventListener: (_event, fn) => listeners.delete(fn),
    set(value) {
      this.matches = value;
      for (const fn of listeners) fn();
    },
  };
  let next = 0, time = 0, atlases = 0, canceled = 0;
  const canvas = { style: {}, getContext: () => ctx };
  const layer = new CursorTrailLayer(canvas, {
    raf(fn) {
      frames.set(++next, fn);
      return next;
    },
    cancel(id) {
      canceled += Number(frames.delete(id));
    },
    now: () => time,
    readSize: () => ({ w: 300, h: 200, dpr: 2 }),
    random: () => 0.5,
    makeCanvas() {
      atlases++;
      return { getContext: () => ctx };
    },
    motion, ...options,
  });
  return {
    canvas, layer, draws, clears, frames, motion, listeners,
    get atlases() { return atlases; },
    get canceled() { return canceled; },
    at(ts) { time = ts; },
    render(ts) {
      time = ts;
      const due = [...frames.values()];
      frames.clear();
      for (const frame of due) frame(ts);
    },
  };
}

const point = (x, y) => ({ x, y, inside: true });

test("all seven IP themes are distinct and auto follows applied cursor, then pet", () => {
  const ids = ["capybara", "naiwa", "hellokitty", "usagi", "rilakkuma", "dimo", "xiaohei"];
  assert.deepEqual(Object.keys(TRAIL_THEMES), ids);
  assert.equal(new Set(Object.values(TRAIL_THEMES).map((palette) => palette[0])).size, ids.length);
  assert.equal(new Set(Object.values(TRAIL_THEMES).map((palette) => palette[3])).size, ids.length);
  for (const id of ids) assert.equal(resolveTrailTheme("auto", id, "dimo"), id);
  assert.equal(resolveTrailTheme("auto", undefined, "cat"), "xiaohei");
  assert.equal(resolveTrailTheme("cat", "dimo"), "xiaohei");
  assert.equal(resolveTrailTheme("auto", "__proto__", "naiwa"), "naiwa");
  assert.equal(resolveTrailTheme("usagi", "naiwa", "cat"), "usagi");
  assert.equal(resolveTrailTheme("auto"), "dimo");
});

test("a busy cursor overwrites the oldest pooled particles and rings and only schedules one frame", () => {
  const fake = fixture();
  fake.layer.configure({ enabled: true, clickRipple: true, intensity: "vivid" });
  for (let i = 0; i < 1000; i++) {
    fake.at(i * 0.14);
    fake.layer.move(point(10 + i % 240, 40 + (i % 2) * 100));
    fake.layer.click({ x: 130, y: 50, button: i % 2 ? "primary" : "secondary" });
  }
  assert.equal(fake.frames.size, 1);
  assert.equal(fake.atlases, 1);
  assert.equal(fake.layer.particles.length, MAX_TRAIL_PARTICLES);
  assert.equal(fake.layer.ripples.length, MAX_TRAIL_RIPPLES);
  fake.render(145);
  const drawn = (tiles) => fake.draws.filter(([, x]) => tiles.includes(x / 64)).length;
  assert.equal(drawn([0, 1]), 64);
  assert.equal(drawn([2, 3]), 6);
  assert.equal(fake.canvas.width, 600);
});

test("a quiet cursor clears its last dirty region and has no queued frames by 500 ms", () => {
  const fake = fixture();
  fake.layer.configure({ enabled: true, clickRipple: true });
  fake.layer.move(point(70, 90));
  fake.layer.click({ x: 70, y: 90, button: "primary" });
  fake.render(16);
  assert.equal(fake.frames.size, 1);
  fake.render(500);
  assert.ok(fake.clears.length > 0);
  assert.equal(fake.frames.size, 0);
  assert.equal(fake.layer.frameId, null);
  fake.render(900);
  assert.equal(fake.draws.length, 2);
  fake.layer.move(point(51, 80));
  assert.equal(fake.frames.size, 1, "real input wakes the stopped layer");
});

test("ClearTrail cancels rAF, drops both pools, and erases the canvas immediately", () => {
  const fake = fixture();
  fake.layer.configure({ enabled: true, clickRipple: true });
  fake.layer.move(point(42, 22));
  fake.layer.click({ x: 42, y: 22, button: "secondary" });
  fake.render(16);
  fake.layer.clear();
  assert.equal(fake.frames.size, 0);
  assert.equal(fake.canceled, 1);
  assert.equal(fake.clears.length, 1);
  assert.equal(fake.layer.previous, null);
  assert.ok([...fake.layer.particles, ...fake.layer.ripples].every((p) => p.end === 0));
});

test("reduced motion stops active drawing and rejects new movement and clicks until changed", () => {
  const fake = fixture();
  fake.layer.configure({ enabled: true, clickRipple: true });
  fake.layer.move(point(40, 42));
  fake.render(16);
  fake.motion.set(true);
  assert.equal(fake.clears.length, 1);
  assert.equal(fake.frames.size, 0);
  fake.layer.move(point(41, 42));
  fake.layer.click({ x: 41, y: 42, button: "primary" });
  assert.equal(fake.frames.size, 0);
  fake.motion.set(false);
  fake.layer.click({ x: 41, y: 42, button: "secondary" });
  assert.equal(fake.frames.size, 1);
  fake.layer.dispose();
  assert.equal(fake.listeners.size, 0);
  assert.equal(fake.frames.size, 0);
});

test("disabled, malformed and off-screen input never draws; a disabled ripple cannot wake rAF", () => {
  const fake = fixture();
  fake.layer.move(point(41, 42));
  fake.layer.click({ x: 41, y: 42, button: "primary" });
  assert.equal(fake.atlases, 0);
  for (const clickRipple of [undefined, false, "true"]) {
    fake.layer.configure({ enabled: true, clickRipple });
    fake.layer.click({ x: 10, y: 10, button: "primary" });
    assert.equal(fake.frames.size, 0);
  }
  fake.layer.move(point(NaN, 1));
  fake.layer.move(point(300, 2));
  fake.layer.move(point(2, Infinity));
  assert.equal(fake.frames.size, 0);
  fake.layer.configure({ enabled: true, clickRipple: true });
  fake.layer.click({ x: 50, y: 50, button: "space" });
  assert.equal(fake.frames.size, 0);
  fake.layer.move(point(2, 2));
  assert.equal(fake.frames.size, 1);
});

test("shared overlay tears down snow for pure trail and uses the original single Channel", async () => {
  const events = [];
  const snow = {
    engine: { setEnvironment() {}, syncSurfaces() {} },
    applyConfig() { events.push("snow-config"); },
    pointer: { move() { events.push("snow-move"); }, cancel() {} },
    dispose() { events.push("snow-stop"); },
  };
  const trail = {
    configure() { events.push("trail-config"); },
    move() { events.push("trail-move"); },
    click() { events.push("trail-click"); },
    clear() { events.push("trail-clear"); },
    dispose() { events.push("trail-stop"); },
  };
  const effects = createOverlayEffects(() => {
    events.push("snow-start");
    return snow;
  }, () => {
    events.push("trail-start");
    return trail;
  });
  let channel;
  const calls = [];
  await bindSnowOverlayStream({
    Channel: class {},
    async invoke(cmd, args) {
      calls.push(cmd);
      if (cmd === "subscribe_snow_stream") channel = args.channel;
      return { config: { enabled: false } };
    },
  }, effects);
  const send = (type, payload) => channel.onmessage({ type, payload });
  send("trailConfig", { enabled: true });
  send("pointer", point(2, 3));
  send("pointerClick", { x: 2, y: 3, button: "primary" });
  send("clearTrail");
  assert.deepEqual(events, ["trail-start", "trail-config", "trail-move", "trail-click", "trail-clear"]);
  assert.equal(effects.getEngine(), undefined);
  send("configChanged", { enabled: true });
  send("pointer", point(2, 4));
  send("configChanged", { enabled: false });
  send("pointer", point(2, 5));
  send("trailConfig", { enabled: false });
  assert.deepEqual(events.slice(5), ["snow-start", "snow-config", "snow-move", "trail-move", "snow-stop", "trail-move", "trail-stop"]);
  assert.deepEqual(calls, ["subscribe_snow_stream", "snow_get_state"]);
});

test("Cursor Studio has independent accessible controls, no native dialogs, and rolls back a failed write", async () => {
  const page = read("src/cursor-studio.html");
  const js = read("src/cursor-studio.js") + read("src/cursor-trail.js");
  assert.match(page, /桌面全局拖尾与点击特效/);
  assert.match(page, /静止自动休眠 0% 占用 · 系统安全输入 \/ 隐私模式 \/ 全屏自动隐身/);
  assert.doesNotMatch(page, /id="cursor-trail-ripple"[^>]*\bchecked\b/);
  assert.deepEqual(DEFAULT_TRAIL_CONFIG, {
    enabled: false, clickRipple: false, intensity: "soft", theme: "auto",
  });
  assert.match(page, /role="switch" id="cursor-trail-enabled"[^>]*disabled/);
  assert.match(page, /role="status" aria-live="polite" hidden/);
  assert.doesNotMatch(js, /\b(?:alert|confirm|prompt)\s*\(/);

  const enabled = {}, ripple = {}, options = {}, theme = {}, feedback = {};
  const soft = { value: "soft" }, vivid = { value: "vivid" };
  let change;
  const root = {
    querySelector: (id) => ({
      "#cursor-trail-enabled": enabled, "#cursor-trail-ripple": ripple,
      "#cursor-trail-options": options, "#cursor-trail-theme": theme, "#cursor-trail-feedback": feedback,
    })[id],
    querySelectorAll: () => [soft, vivid],
    addEventListener(_type, fn) { change = fn; },
  };
  const requests = [];
  let resolve, reject;
  await mountCursorTrailControls(root, async (cmd, arg) => {
    if (cmd === "get_cursor_trail_config") return DEFAULT_TRAIL_CONFIG;
    requests.push({ cmd, ...arg });
    return new Promise((yes, no) => { resolve = yes; reject = no; });
  });
  assert.equal(enabled.checked, false);
  assert.equal(options.disabled, true);
  enabled.checked = true;
  const attempt = change({ target: enabled });
  assert.equal(enabled.disabled, true);
  reject(new Error("write refused"));
  await attempt;
  assert.equal(enabled.checked, false);
  assert.equal(ripple.checked, false);
  assert.equal(soft.checked, true);
  assert.equal(theme.value, "auto");
  assert.equal(options.disabled, true);
  assert.equal(feedback.hidden, false);
  assert.match(feedback.textContent, /已恢复原设置/);
  enabled.checked = true;
  const retry = change({ target: enabled });
  resolve({ ...DEFAULT_TRAIL_CONFIG, enabled: true });
  await retry;
  assert.equal(options.disabled, false);
  assert.equal(feedback.hidden, true);
  assert.deepEqual(requests, Array(2).fill({
    cmd: "set_cursor_trail_config", config: { ...DEFAULT_TRAIL_CONFIG, enabled: true },
  }));
  ripple.checked = true;
  const optIn = change({ target: ripple });
  const optedIn = { ...DEFAULT_TRAIL_CONFIG, enabled: true, clickRipple: true };
  assert.deepEqual(requests.at(-1), { cmd: "set_cursor_trail_config", config: optedIn });
  resolve(optedIn);
  await optIn;
  assert.equal(ripple.checked, true);
});

test("a native-density crop follows full-screen coordinates and never clips a surviving particle or ring", () => {
  let screen = { w: 2400, h: 1600, dpr: 1.5 };
  const f = fixture({ readSize: () => screen });
  const { layer, canvas } = f;
  layer.configure({ enabled: true, clickRipple: true, intensity: "vivid" });
  for (const dpr of [1, 1.25, 1.5, 2, 3]) {
    screen = { w: 2400, h: 1600, dpr };
    layer.clear(); // The overlay clears on resize before next input.
    f.at(0);
    layer.move(point(1102, 717));
    f.render(8);
    assert.ok(canvas.width * canvas.height < screen.w * screen.h * dpr ** 2 / 8);
    assert.equal(layer.dpr, dpr);
    assert.ok(layer.px > 0 && layer.py > 0);
    assert.equal(Math.round(parseFloat(canvas.style.left) * dpr), layer.px);
    assert.equal(Math.round(parseFloat(canvas.style.top) * dpr), layer.py);
    const cap = [canvas.width, canvas.height];
    for (let i = 1; i < 8; i++) {
      f.at(10 * i);
      layer.move(point(1102 + 2 * i, 717 + i));
      f.render(10 * i + 4);
      assert.deepEqual([canvas.width, canvas.height], cap);
    }
    for (const [x, y, time] of [[0, 0, 90], [2399, 1599, 170], [1010, 1414, 500], [200, 5, 541]]) {
      f.at(time);
      layer.move(point(x, y));
      layer.click({ x, y, button: "primary" });
      f.render(time + 8);
      const { l, t, r, b } = layer.dirty;
      assert.ok(layer.px <= Math.max(0, l * dpr));
      assert.ok(layer.py <= Math.max(0, t * dpr));
      assert.ok(layer.px + canvas.width >= Math.min(screen.w, r) * dpr);
      assert.ok(layer.py + canvas.height >= Math.min(screen.h, b) * dpr);
    }
    assert.ok(canvas.width <= Math.ceil(screen.w * dpr));
    assert.ok(canvas.height <= Math.ceil(screen.h * dpr));
  }
  layer.dispose();
});

test("idle trim releases only oversized backing stores, cancels on wake, and cannot wipe a new scene", () => {
  const jobs = new Map();
  let id = 0;
  const f = fixture({
    readSize: () => ({ w: 3840, h: 2160, dpr: 1 }),
    defer: (fn, ms) => { assert.ok(ms >= 2000); jobs.set(++id, fn); return id; },
    cancelDeferred: (key) => jobs.delete(key),
  });
  const { layer, canvas } = f;
  layer.configure({ enabled: true, clickRipple: true });
  layer.move(point(4, 4));
  f.render(8);
  f.render(508);
  assert.equal(jobs.size, 0);
  layer.move(point(8, 4));
  layer.click({ x: 3800, y: 2110, button: "primary" });
  f.render(524);
  assert.equal(canvas.width, 3840);
  f.render(1024);
  assert.equal(jobs.size, 1);
  layer.move(point(1720, 1412));
  assert.equal(jobs.size, 0);
  f.render(1029);
  assert.ok(layer.dirty);
  f.render(1530);
  for (const fn of jobs.values()) fn();
  jobs.clear();
  assert.deepEqual([canvas.width, canvas.height], [0, 0]);
  layer.move(point(3000, 1500));
  f.render(1538);
  assert.ok(layer.dirty && canvas.width > 0 && canvas.width < 3840);
  layer.click({ x: 4, y: 4, button: "primary" });
  f.render(1542);
  layer.clear();
  assert.equal(jobs.size, 1);
  layer.dispose();
  assert.equal(jobs.size, 0);
  assert.equal(canvas.width, 0);
  assert.equal(layer.atlas, null);
});
