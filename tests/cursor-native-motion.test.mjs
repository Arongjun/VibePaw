// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CURSOR_PACKS } from "../src/cursor/cursor-packs.js";

const root = path.resolve(import.meta.dirname, "..");

function existingFile(candidates) {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return "";
}

function resolveBrowser() {
  const fromEnv = existingFile([process.env.CHROME_BIN, process.env.CHROMIUM_BIN]);
  if (fromEnv) return fromEnv;
  if (process.platform === "darwin") {
    return existingFile([
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ]);
  }
  if (process.platform === "win32") {
    const roots = [
      process.env.PROGRAMFILES,
      process.env["PROGRAMFILES(X86)"],
      process.env.LOCALAPPDATA,
      "C:\\Program Files",
      "C:\\Program Files (x86)",
    ].filter(Boolean);
    const suffixes = [
      ["Google", "Chrome", "Application", "chrome.exe"],
      ["Microsoft", "Edge", "Application", "msedge.exe"],
    ];
    return existingFile(roots.flatMap((dir) => suffixes.map((parts) => path.join(dir, ...parts))));
  }
  if (process.platform === "linux") {
    return existingFile([
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
    ]);
  }
  return "";
}

function stopBrowser(child) {
  if (!child?.pid) return Promise.resolve();
  let escalate;
  const exited = new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, 3000);
    child.once("exit", () => {
      clearTimeout(timer);
      clearTimeout(escalate);
      resolve();
    });
  });
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
      stdio: "ignore",
      windowsHide: true,
    });
    killer.on("error", () => {
      try { child.kill(); } catch { /* already exited */ }
    });
  } else {
    escalate = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try { child.kill("SIGKILL"); } catch { /* already exited */ }
      }
    }, 500);
    try { child.kill(); } catch { /* already exited */ }
  }
  return exited;
}

const PACKS = ["naiwa", "hellokitty", "capybara", "usagi", "rilakkuma", "dimo", "xiaohei"];
const FOCUS = ["normal", "link", "working", "busy"];
const ORBIT_BUSY = new Set(["capybara", "usagi", "rilakkuma", "dimo", "xiaohei"]);
const CURSOR_FILES = [
  "cursor/cursor-kit.js",
  "cursor/cursor-packs.js",
  "cursor/pack-builder.js",
  "cursor/capybara-renderer.js",
  "cursor/rilakkuma-renderer.js",
  "cursor/hellokitty-renderer.js",
  "cursor/usagi-renderer.js",
  "cursor/naiwa-renderer.js",
  "cursor/winter-ribbon.js",
  "cursor/winter-strike.js",
  "cursor/citrus-custard.js",
  "cursor/light-honey.js",
  "cursor/moon-cat.js",
];

test("cursor sources stay byte-identical to the demo copies", () => {
  for (const rel of CURSOR_FILES) {
    const src = fs.readFileSync(path.join(root, "src", rel));
    const docs = fs.readFileSync(path.join(root, "docs", rel));
    assert.equal(src.equals(docs), true, rel);
  }
});

test("native export keeps 8 frames and the existing frame delay", () => {
  assert.equal(CURSOR_PACKS.length, 7);
  for (const pack of CURSOR_PACKS) {
    assert.equal(pack.frameCount, 8, pack.id);
    assert.equal(pack.frameDurationMs, 135, pack.id);
  }
});

test("native 8-frame loop stays visibly alive without moving the hotspot", async (t) => {
  const report = await loadNativeReport(t);
  if (!report) return;
  const problems = [];
  const check = (ok, message) => {
    if (!ok) problems.push(message);
  };
  for (const row of report.rows) {
    const label = `${row.id} ${row.state}`;
    check(row.clearRGB === 0, `${label} transparent pixels carry RGB`);
    // A stamped white outline is hundreds of pixels. A handful are the art's own
    // anti-aliased cream or white edge, which straight-alpha keeps.
    check(row.ghost <= 24, `${label} has an exterior white fringe (${row.ghost})`);
    const covered = row.state === "busy" && ORBIT_BUSY.has(row.id);
    if (!covered) check(row.tip === 0, `${label} hotspot disc drifts by ${row.tip}`);
    // The busy mascot covers the center pixel. The ring's outer centroid stays put;
    // a rotating bead can shift it by about a pixel, a translated ring would not.
    else {
      const pick = row.id === "xiaohei" ? 2 : row.id === "rilakkuma" || row.id === "dimo" ? 1 : 0;
      check(row.rings[pick] <= 1.15, `${label} spinner center drifts ${row.rings.map((n) => n.toFixed(2)).join("/")}`);
    }
    if (row.state === "text") check(row.textStrip === 0, `${label} I-beam moves`);
    if (!FOCUS.includes(row.state)) continue;
    const span = motionSpan(row);
    check(row.diff04 > 100, `${label} frame 0 matches frame 4 (${row.diff04})`);
    check(row.diffAdj > 20, `${label} has a frozen adjacent pair (${row.diffAdj})`);
    const wrap = row.adj[7];
    const others = row.adj.slice(0, 7).sort((a, b) => a - b);
    const mid = others[3];
    check(wrap > 0 && wrap < mid * 3 + 80, `${label} loop seam pops (${wrap} vs ${mid})`);
    if (row.state === "normal") {
      check(span >= 1.8 && span <= 2.6, `${label} centroid span ${span.toFixed(2)}pt is outside 1.8–2.6`);
      const blink = row.eye;
      const at = blink[6];
      const rest = blink.filter((_, i) => i !== 6);
      const gap = Math.min(...rest) - at;
      check(gap >= row.gap, `${label} blink gap ${gap} < ${row.gap} [${blink.join(",")}]`);
      check(rest.every((n) => n > at), `${label} blink is not unique to frame 6 [${blink.join(",")}]`);
    } else check(span >= 1.2, `${label} centroid span ${span.toFixed(2)}pt is under 1.2`);
  }
  assert.deepEqual(problems, []);
});

test("native 64px frames leave all four edges clear, including x=63", async (t) => {
  const report = await loadNativeReport(t);
  if (!report) return;
  const problems = [];
  for (const row of report.rows) {
    const edge = row.edge64;
    const label = `${row.id} ${row.state}`;
    if (edge.left) problems.push(`${label} left edge α>20 ×${edge.left}`);
    if (edge.right) problems.push(`${label} x=63 α>20 ×${edge.right}`);
    if (edge.top) problems.push(`${label} top edge α>20 ×${edge.top}`);
    if (edge.bottom) problems.push(`${label} bottom edge α>20 ×${edge.bottom}`);
  }
  assert.deepEqual(problems, []);
});

test("Kitty's five wand states keep the filled point at the exported Windows/Mac hotspot", async (t) => {
  const report = await loadNativeReport(t);
  if (!report) return;
  assert.equal(report.kittyHotspots.length, 45);
  for (const row of report.kittyHotspots) {
    const label = `${row.platform} ${row.bitmap}px (DPR ${row.dpr}) ${row.id}`;
    assert.deepEqual(row.hot, row.expectedHot, label);
    assert.equal(row.validSize, true, label);
    assert.equal(row.samples.length, 8, label);
    assert.ok(row.samples.every((sample) => sample[3] >= 248), `${label}: ${JSON.stringify(row.samples)}`);
    assert.ok(row.samples.every((sample) => sample.join() === row.samples[0].join()), label);
  }
});

test("Kitty's click ribbon never overpaints the visible point in the playground", async (t) => {
  const report = await loadNativeReport(t);
  if (!report) return;
  assert.ok(report.kittyStrike.retained > 0, "the original ribbon still animates away from the point");
  assert.equal(report.kittyStrike.tipChanges, 0, "click decor must stay clear of the fixed tip");
});

let nativeReport;
function loadNativeReport(t) {
  const browser = resolveBrowser();
  if (!browser) {
    t.skip("no Chrome, Chromium, or Edge binary found");
    return null;
  }
  nativeReport ??= measureNativeFrames(browser);
  return nativeReport;
}

function motionSpan(row) {
  const k = Math.max(row.char.dx, row.char.dy);
  if (k >= 1.15 && k <= 3.4 && row.char.dx < 4.5 && row.char.dy < 4.5) return k;
  const s9 = Math.max(row.shell9.dx, row.shell9.dy);
  const s15 = Math.max(row.shell15.dx, row.shell15.dy);
  if (s15 >= 1.2 && s15 <= 3.2 && s15 >= s9) return s15;
  if (s9 >= 1.2 && s9 <= 3.2) return s9;
  return Math.max(k, s9, s15);
}

async function measureNativeFrames(browser) {
  const html = `<!doctype html><meta charset="utf-8">
<script type="module">
import { loadCursorRenderer, buildCursorPackPayloadAsync, createCursorArtist } from "/src/cursor/pack-builder.js";
import { paintWinterStrike } from "/src/cursor/winter-strike.js";
import { CURSOR_PACKS, CURSOR_STATES } from "/src/cursor/cursor-packs.js";
const SIZE = 48;
const PACKS = ${JSON.stringify(PACKS)};
const EYES = {
  naiwa: [0x17, 0x12, 0x0e], hellokitty: [0x2e, 0x18, 0x1e], capybara: [0x26, 0x68, 0xdc],
  usagi: [0x4e, 0x2f, 0x1d], rilakkuma: [0x12, 0x0d, 0x12], dimo: [0x12, 0x0d, 0x12], xiaohei: [0xe2, 0xb9, 0x3b],
};
const GAPS = { naiwa: 6, hellokitty: 3, capybara: 3, usagi: 6, rilakkuma: 8, dimo: 6, xiaohei: 40 };
function span(points) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of points) {
    if (!p) continue;
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  return { dx: maxX - minX, dy: maxY - minY };
}
function clusters(data, hotX, hotY) {
  const pts = [];
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const a = data[(y * SIZE + x) * 4 + 3];
    if (a < 32) continue;
    pts.push({ x: x + 0.5, y: y + 0.5, a });
  }
  if (pts.length < 6) return { char: null };
  let far = pts[0], fd = -1;
  for (const p of pts) {
    const d = (p.x - hotX) ** 2 + (p.y - hotY) ** 2;
    if (d > fd) { fd = d; far = p; }
  }
  let c0 = { x: hotX, y: hotY }, c1 = { x: far.x, y: far.y };
  const assign = new Uint8Array(pts.length);
  for (let iter = 0; iter < 14; iter++) {
    let w0 = 0, w1 = 0, x0 = 0, y0 = 0, x1 = 0, y1 = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const k = (p.x - c1.x) ** 2 + (p.y - c1.y) ** 2 < (p.x - c0.x) ** 2 + (p.y - c0.y) ** 2 ? 1 : 0;
      assign[i] = k;
      if (k) { w1 += p.a; x1 += p.a * p.x; y1 += p.a * p.y; }
      else { w0 += p.a; x0 += p.a * p.x; y0 += p.a * p.y; }
    }
    if (w0) c0 = { x: x0 / w0, y: y0 / w0 };
    if (w1) c1 = { x: x1 / w1, y: y1 / w1 };
  }
  const glyph = Math.hypot(c0.x - hotX, c0.y - hotY) <= Math.hypot(c1.x - hotX, c1.y - hotY) ? 0 : 1;
  let w = 0, x = 0, y = 0;
  for (let i = 0; i < pts.length; i++) if (assign[i] !== glyph) {
    w += pts[i].a; x += pts[i].a * pts[i].x; y += pts[i].a * pts[i].y;
  }
  return { char: w ? { x: x / w, y: y / w } : null };
}
function changed(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]) > 18) n++;
  }
  return n;
}
function shellSpan(frames, hotX, hotY, R) {
  const n = SIZE * SIZE, stable = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    let same = frames[0][i + 3] > 24;
    for (let f = 1; f < frames.length && same; f++) {
      const d = Math.abs(frames[0][i] - frames[f][i]) + Math.abs(frames[0][i + 1] - frames[f][i + 1]) + Math.abs(frames[0][i + 2] - frames[f][i + 2]) + Math.abs(frames[0][i + 3] - frames[f][i + 3]);
      if (d > 24) same = false;
    }
    stable[p] = same ? 1 : 0;
  }
  const pts = frames.map((data) => {
    let w = 0, x = 0, y = 0, count = 0;
    for (let yy = 0; yy < SIZE; yy++) for (let xx = 0; xx < SIZE; xx++) {
      const p = yy * SIZE + xx;
      if (stable[p]) continue;
      const a = data[p * 4 + 3];
      if (a < 32) continue;
      if ((xx + 0.5 - hotX) ** 2 + (yy + 0.5 - hotY) ** 2 > R * R) continue;
      w += a; x += a * (xx + 0.5); y += a * (yy + 0.5); count++;
    }
    return count > 8 ? { x: x / w, y: y / w } : null;
  });
  if (pts.some((p) => !p)) return { dx: 0, dy: 0 };
  return span(pts);
}
function tipDisc(frames, hotX, hotY) {
  let max = 0;
  const r = 2.25;
  const x0 = Math.max(0, Math.floor(hotX - r)), x1 = Math.min(SIZE - 1, Math.ceil(hotX + r));
  const y0 = Math.max(0, Math.floor(hotY - r)), y1 = Math.min(SIZE - 1, Math.ceil(hotY + r));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if ((x + 0.5 - hotX) ** 2 + (y + 0.5 - hotY) ** 2 > r * r) continue;
    const i = (y * SIZE + x) * 4;
    for (let f = 1; f < frames.length; f++) {
      const d = Math.abs(frames[0][i] - frames[f][i]) + Math.abs(frames[0][i + 1] - frames[f][i + 1]) + Math.abs(frames[0][i + 2] - frames[f][i + 2]) + Math.abs(frames[0][i + 3] - frames[f][i + 3]);
      if (d > max) max = d;
    }
  }
  return max;
}
function stripDiff(frames, hotX) {
  const x0 = Math.max(0, Math.round(hotX) - 1);
  const x1 = Math.min(SIZE - 1, Math.round(hotX) + 1);
  let max = 0;
  for (let y = 0; y < SIZE; y++) for (let x = x0; x <= x1; x++) {
    const i = (y * SIZE + x) * 4;
    for (let f = 1; f < frames.length; f++) {
      const d = Math.abs(frames[0][i] - frames[f][i]) + Math.abs(frames[0][i + 1] - frames[f][i + 1]) + Math.abs(frames[0][i + 2] - frames[f][i + 2]) + Math.abs(frames[0][i + 3] - frames[f][i + 3]);
      if (d > max) max = d;
    }
  }
  return max;
}
function edgeTouch(draw, stateId) {
  const S = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const edge = { left: 0, right: 0, top: 0, bottom: 0 };
  for (let f = 0; f < 8; f++) {
    draw(ctx, stateId, f, S);
    const data = ctx.getImageData(0, 0, S, S).data;
    for (let i = 0; i < S; i++) {
      if (data[i * S * 4 + 3] > 20) edge.left++;
      if (data[(i * S + 63) * 4 + 3] > 20) edge.right++;
      if (data[i * 4 + 3] > 20) edge.top++;
      if (data[((S - 1) * S + i) * 4 + 3] > 20) edge.bottom++;
    }
  }
  return edge;
}
function fringe(frames) {
  let clearRGB = 0, ghost = 0;
  for (const data of frames) {
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a === 0) {
        if (data[i] || data[i + 1] || data[i + 2]) clearRGB++;
      } else if (a < 12 && data[i] > 230 && data[i + 1] > 230 && data[i + 2] > 230) ghost++;
    }
  }
  return { clearRGB, ghost };
}
function ringSpan(frames, r0, r1) {
  const pts = frames.map((data) => {
    let w = 0, x = 0, y = 0, n = 0;
    for (let yy = 0; yy < SIZE; yy++) for (let xx = 0; xx < SIZE; xx++) {
      const a = data[(yy * SIZE + xx) * 4 + 3];
      if (a < 32) continue;
      const dx = xx + 0.5 - SIZE / 2, dy = yy + 0.5 - SIZE / 2;
      const r = Math.hypot(dx, dy);
      if (r < r0 || r > r1) continue;
      w += a; x += a * (xx + 0.5); y += a * (yy + 0.5); n++;
    }
    return n > 12 ? { x: x / w, y: y / w } : null;
  });
  if (pts.some((p) => !p)) return 99;
  const s = span(pts);
  return Math.max(s.dx, s.dy);
}
function eyeSeries(draw, id, pack) {
  const S = 128;
  const hot = pack.hotspots.normal;
  const hotX = hot.hotX * S / 128, hotY = hot.hotY * S / 128;
  const rgb = EYES[id];
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const counts = [];
  for (let f = 0; f < 8; f++) {
    draw(ctx, "normal", f, S);
    const data = ctx.getImageData(0, 0, S, S).data;
    const pts = [];
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const a = data[(y * S + x) * 4 + 3];
      if (a >= 32) pts.push({ x: x + 0.5, y: y + 0.5, a });
    }
    let far = pts[0], fd = -1;
    for (const p of pts) {
      const d = (p.x - hotX) ** 2 + (p.y - hotY) ** 2;
      if (d > fd) { fd = d; far = p; }
    }
    let c0 = { x: hotX, y: hotY }, c1 = { x: far.x, y: far.y };
    const assign = new Uint8Array(pts.length);
    for (let iter = 0; iter < 10; iter++) {
      let w0 = 0, w1 = 0, x0 = 0, y0 = 0, x1 = 0, y1 = 0;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const k = (p.x - c1.x) ** 2 + (p.y - c1.y) ** 2 < (p.x - c0.x) ** 2 + (p.y - c0.y) ** 2 ? 1 : 0;
        assign[i] = k;
        if (k) { w1 += p.a; x1 += p.a * p.x; y1 += p.a * p.y; }
        else { w0 += p.a; x0 += p.a * p.x; y0 += p.a * p.y; }
      }
      if (w0) c0 = { x: x0 / w0, y: y0 / w0 };
      if (w1) c1 = { x: x1 / w1, y: y1 / w1 };
    }
    const glyph = Math.hypot(c0.x - hotX, c0.y - hotY) <= Math.hypot(c1.x - hotX, c1.y - hotY) ? 0 : 1;
    let w = 0, sx = 0, sy = 0, minY = S, maxY = 0;
    for (let i = 0; i < pts.length; i++) if (assign[i] !== glyph) {
      w += pts[i].a; sx += pts[i].a * pts[i].x; sy += pts[i].a * pts[i].y;
      if (pts[i].y < minY) minY = pts[i].y;
      if (pts[i].y > maxY) maxY = pts[i].y;
    }
    const cx = sx / w;
    const hit = (xx, yy) => {
      if (xx < 0 || yy < 0 || xx >= S || yy >= S) return false;
      const i = (yy * S + xx) * 4;
      if (data[i + 3] < 160) return false;
      return Math.abs(data[i] - rgb[0]) + Math.abs(data[i + 1] - rgb[1]) + Math.abs(data[i + 2] - rgb[2]) <= 70;
    };
    let n = 0;
    if (id === "hellokitty") {
      const y0 = minY + (maxY - minY) * 0.28;
      const y1 = y0 + (maxY - minY) * 0.16;
      for (let yy = Math.floor(y0); yy <= Math.ceil(y1); yy++) for (let xx = Math.floor(cx - 16); xx <= Math.ceil(cx + 16); xx++) {
        const adx = Math.abs(xx + 0.5 - cx);
        if (adx < 4 || adx > 15) continue;
        if (hit(xx, yy)) n++;
      }
    } else {
      const band = id === "usagi" ? [0.32, 0.68] : id === "xiaohei" ? [0.22, 0.55] : [0, 0.42];
      const y0 = minY + (maxY - minY) * band[0];
      const y1 = minY + (maxY - minY) * band[1];
      for (let yy = Math.floor(y0); yy <= Math.ceil(y1); yy++) for (let xx = Math.floor(cx - 18); xx <= Math.ceil(cx + 18); xx++) {
        if (hit(xx, yy)) n++;
      }
    }
    counts.push(n);
  }
  return counts;
}
const rows = [];
for (const id of PACKS) {
  const pack = CURSOR_PACKS.find((p) => p.id === id);
  const draw = await loadCursorRenderer(id);
  const eye = eyeSeries(draw, id, pack);
  for (const state of CURSOR_STATES) {
    const hot = pack.hotspots[state.id];
    const hotX = hot.hotX * SIZE / 128, hotY = hot.hotY * SIZE / 128;
    const frames = [];
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    for (let f = 0; f < 8; f++) {
      draw(ctx, state.id, f, SIZE);
      frames.push(ctx.getImageData(0, 0, SIZE, SIZE).data);
    }
    const parts = frames.map((data) => clusters(data, hotX, hotY));
    const edge = fringe(frames);
    const edge64 = edgeTouch(draw, state.id);
    const adj = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => changed(frames[i], frames[(i + 1) % 8]));
    rows.push({
      id, state: state.id, gap: GAPS[id],
      char: span(parts.map((p) => p.char)),
      shell9: shellSpan(frames, hotX, hotY, 9),
      shell15: shellSpan(frames, hotX, hotY, 15),
      diff04: changed(frames[0], frames[4]),
      diffAdj: Math.min(...adj),
      adj,
      tip: tipDisc(frames, hotX, hotY),
      textStrip: state.id === "text" ? stripDiff(frames, hotX) : 0,
      clearRGB: edge.clearRGB,
      ghost: edge.ghost,
      edge64,
      rings: state.id === "busy" ? [ringSpan(frames, 14, 24), ringSpan(frames, 11, 13.6), ringSpan(frames, 9.5, 12.2)] : [0, 0, 0],
      eye: state.id === "normal" ? eye : [],
    });
  }
}
const kittyHotspots = [];
const wandIds = ["normal", "help", "working", "pin", "person"];
for (const [platform, dpr, size] of [
  ["Win32", .75, 20], ["Win32", 1, 36], ["Win32", 1.25, 36],
  ["Win32", 1.5, 36], ["Win32", 2, 36], ["Win32", 2.5, 140],
  ["Win32", 1.25, 64], ["MacIntel", 2, 36],
]) {
  Object.defineProperty(window, "devicePixelRatio", { value: dpr, configurable: true });
  Object.defineProperty(navigator, "platform", { value: platform, configurable: true });
  const payload = await buildCursorPackPayloadAsync("hellokitty", size);
  const base = Math.min(112, Math.max(32, size));
  const bitmap = Math.round(base * Math.min(2, Math.max(1, dpr)));
  const platformIsMac = platform === "MacIntel";
  for (const id of wandIds) {
    const st = payload.states.find((state) => state.id === id);
    const [hotX, hotY] = id === "normal" ? [16, 18] : [12, 26];
    for (const scale of platformIsMac ? [1, 2] : [1]) {
      const images = platformIsMac ? [scale === 1 ? st.strip1xPng : st.strip2xPng] : st.framesPng;
      const physical = platformIsMac ? base * scale : bitmap;
      const expectedHot = [hotX, hotY].map((v) => Math.round(v * (platformIsMac ? base : bitmap) / 128) * scale);
      const hot = [st.hotX * scale, st.hotY * scale];
      const samples = [];
      let validSize = payload.sizePx === base && payload.bitmapPx === (platformIsMac ? base : bitmap);
      for (const src of images) {
        const image = new Image();
        image.src = "data:image/png;base64," + src;
        await image.decode();
        validSize &&= image.width === physical && image.height === physical * (platformIsMac ? 8 : 1);
        const checkCanvas = document.createElement("canvas");
        checkCanvas.width = image.width; checkCanvas.height = image.height;
        const check = checkCanvas.getContext("2d", { willReadFrequently: true });
        check.drawImage(image, 0, 0);
        for (let frame = 0; frame < (platformIsMac ? 8 : 1); frame++)
          samples.push(Array.from(check.getImageData(hot[0], hot[1] + frame * physical, 1, 1).data));
      }
      kittyHotspots.push({ platform, dpr, id, bitmap: physical, hot, expectedHot, validSize, samples });
    }
  }
}

const kittyStrike = { tipChanges: 0, retained: 0 };
const kitty = await createCursorArtist("hellokitty");
const asCanvas = () => Object.assign(document.createElement("canvas"), { width: 160, height: 160 }).getContext("2d");
for (const scale of [.5, 1, 1.75]) for (const age of [0, 18, 38, 64, 93, 152, 245, 350]) {
  const before = asCanvas(), after = asCanvas(), bow = asCanvas();
  kitty.draw(before, 76, 80, age, { scale, duetLayer: "both", tapAgeMs: age, propDetail: false, trail: false });
  kitty.draw(after, 76, 80, age, { scale, duetLayer: "both", tapAgeMs: age, trail: false });
  kittyStrike.tipChanges += changed(before.getImageData(76, 80, 1, 1).data, after.getImageData(76, 80, 1, 1).data);
  bow.translate(76, 80); paintWinterStrike(bow, false, age, scale, true);
  const px = bow.getImageData(0, 0, 160, 160).data;
  for (let i = 3; i < px.length; i += 4) if (px[i] > 32) kittyStrike.retained++;
  kittyStrike.tipChanges += px[(80 * 160 + 76) * 4 + 3] > 0 ? 1 : 0;
}
window.__result = { rows, kittyHotspots, kittyStrike };
</script>`;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/" || url.pathname === "/measure.html") {
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end(html);
      return;
    }
    const file = path.normalize(path.join(root, decodeURIComponent(url.pathname)));
    if (!file.startsWith(root)) {
      res.statusCode = 403;
      res.end("no");
      return;
    }
    fs.readFile(file, (err, buf) => {
      if (err) {
        res.statusCode = 404;
        res.end("missing");
        return;
      }
      res.setHeader("content-type", file.endsWith(".js") ? "text/javascript" : "application/octet-stream");
      res.end(buf);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "cursor-motion-"));
  const child = spawn(browser, [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${profile}`,
    "--remote-debugging-port=0",
    `http://127.0.0.1:${port}/measure.html`,
  ], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let debugPort = 0;
  const logs = [];
  try {
    await new Promise((resolve, reject) => {
      let settled = false;
      let timer;
      const finish = (fn) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      timer = setTimeout(() => finish(() => reject(new Error("chrome debug port timeout\n" + logs.join("")))), 15000);
      let pending = "";
      const onChunk = (buf) => {
        const text = buf.toString();
        logs.push(text);
        pending += text;
        const match = pending.match(/DevTools listening on ws:\/\/(?:127\.0\.0\.1|\[::1\]|localhost):(\d+)\//);
        if (match) {
          debugPort = Number(match[1]);
          finish(resolve);
        }
      };
      child.on("error", (err) => finish(() => reject(err)));
      child.stdout?.on("data", onChunk);
      child.stderr?.on("data", onChunk);
      child.on("exit", (code) => finish(() => reject(new Error("chrome exited " + code + "\n" + logs.join("")))));
    });
    const list = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((r) => r.json());
    const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (!page) throw new Error("no chrome page");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve);
      ws.addEventListener("error", reject);
    });
    let seq = 0;
    const waiters = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && waiters.has(msg.id)) {
        waiters.get(msg.id)(msg);
        waiters.delete(msg.id);
      }
    });
    const rpc = (method, params) => new Promise((resolve) => {
      const id = ++seq;
      waiters.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
    await rpc("Runtime.enable");
    await rpc("Page.enable");
    let value = null;
    for (let i = 0; i < 160; i++) {
      const evaluated = await rpc("Runtime.evaluate", {
        expression: "window.__result || null",
        returnByValue: true,
      });
      value = evaluated.result?.result?.value;
      if (value) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    ws.close();
    if (!value) throw new Error("renderer did not report frames");
    return value;
  } finally {
    await stopBrowser(child);
    server.close();
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch { /* Windows may still hold the profile */ }
  }
}
