// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { INTEGRATED_HOTSPOTS } from "../src/cursor/cursor-kit.js";
import { CURSOR_PACKS, CURSOR_STATES, getPackById } from "../src/cursor/cursor-packs.js";

/**
 * Minimal recording 2D context: tracks the affine transform and logs every
 * geometric anchor (path vertices, arc/ellipse centers, rect corners) in
 * 128×128 cursor space so tests can check hotspots and framing without a GPU.
 */
function createRecordingContext() {
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const points = [];
  const paths = [];
  let currentPath = [];
  const ops = [];
  const apply = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const mul = (a, b, c, d, e, f) => {
    m = [
      m[0] * a + m[2] * b,
      m[1] * a + m[3] * b,
      m[0] * c + m[2] * d,
      m[1] * c + m[3] * d,
      m[0] * e + m[2] * f + m[4],
      m[1] * e + m[3] * f + m[5],
    ];
  };
  const pt = (x, y) => {
    const [px, py] = apply(x, y);
    assert.ok(Number.isFinite(px) && Number.isFinite(py), "non-finite path point");
    points.push([px, py]);
    currentPath.push([px, py]);
    ops.push(`${px.toFixed(2)},${py.toFixed(2)}`);
  };
  const gradient = () => ({ addColorStop() {} });
  const ctx = {
    canvas: { width: 128, height: 128 },
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    globalAlpha: 1,
    save() { stack.push(m.slice()); },
    restore() { if (stack.length) m = stack.pop(); },
    translate(x, y) { if (!ops.length) ops.push("origin:" + x + "," + y); mul(1, 0, 0, 1, x, y); },
    scale(x, y) { mul(x, 0, 0, y, 0, 0); },
    rotate(a) { const c = Math.cos(a), s = Math.sin(a); mul(c, s, -s, c, 0, 0); },
    setTransform(a, b, c, d, e, f) { m = [a, b, c, d, e, f]; },
    setLineDash() {},
    strokeRect() {},
    transform: mul,
    beginPath() {
      currentPath = [];
      paths.push(currentPath);
    },
    closePath() {},
    moveTo: pt,
    lineTo: pt,
    quadraticCurveTo(_cx, _cy, x, y) { pt(x, y); },
    bezierCurveTo(_a, _b, _c, _d, x, y) { pt(x, y); },
    arc(x, y) { pt(x, y); },
    ellipse(x, y) { pt(x, y); },
    rect(x, y, w, h) { pt(x, y); pt(x + w, y + h); },
    roundRect(x, y, w, h) { pt(x, y); pt(x + w, y + h); },
    fillRect(x, y, w, h) { pt(x, y); pt(x + w, y + h); ops.push("fillRect"); },
    clearRect() {},
    fill(path) { ops.push(`fill:${ctx.fillStyle}:${path?.data ?? ""}`); },
    stroke() { ops.push(`stroke:${ctx.strokeStyle}`); },
    clip() {},
    drawImage() {},
    createLinearGradient: gradient,
    createRadialGradient: gradient,
  };
  return { ctx, points, paths, ops };
}

const { drawNaiwaCursorFrame } = await import("../src/cursor/naiwa-renderer.js");

function recordFrame(stateId, f) {
  const rec = createRecordingContext();
  drawNaiwaCursorFrame(rec.ctx, stateId, f, 128);
  return rec;
}

test("Windows and Cursor Studio agree on exactly seven packs and all 17 slot IDs and keys", () => {
  const rust = fs.readFileSync(new URL("../src-tauri/src/cursor_theme.rs", import.meta.url), "utf8");
  const ids = rust.match(/const CURSOR_THEME_IDS: &\[&str\] = &\[([^\]]+)\]/)[1];
  const themes = [...ids.matchAll(/"([^"]+)"/g)].map(([, id]) => id);
  assert.deepEqual(themes, ["capybara", "rilakkuma", "hellokitty", "usagi", "naiwa", "dimo", "xiaohei"]);
  assert.deepEqual(CURSOR_PACKS.map(({ id }) => id), themes);

  const table = rust.match(/const CURSOR_SLOTS: &\[CursorSlot\] = &\[([\s\S]+?)\];/)[1];
  const slots = [...table.matchAll(/CursorSlot::new\("([^"]+)", "[^"]+", "([^"]+)"\)/g)]
    .map(([, id, winKey]) => ({ id, winKey }));
  assert.equal(slots.length, 17);
  assert.equal(new Set(slots.map(({ id }) => id)).size, 17);
  assert.equal(new Set(slots.map(({ winKey }) => winKey)).size, 17);
  assert.deepEqual(CURSOR_STATES.map(({ id, winKey }) => ({ id, winKey })), slots);
});

test("Santa Naiwa is registered as the fifth 17-state cursor pack", async () => {
  assert.deepEqual(
    CURSOR_PACKS.map((p) => p.id),
    ["capybara", "rilakkuma", "hellokitty", "usagi", "naiwa", "dimo", "xiaohei"]
  );
  const pack = getPackById("naiwa");
  assert.equal(pack.id, "naiwa");
  assert.equal(pack.name, "圣诞奶蛙");
  assert.equal(pack.petSkin, "naiwa");
  assert.equal(pack.frameCount, 8);
  assert.equal(pack.frameDurationMs, 135);
  for (const p of CURSOR_PACKS) {
    for (const field of ["name", "title", "subtitle", "tagline", "testHint", "textSample"]) {
      assert.doesNotMatch(String(p[field]), new RegExp(`${"奶"}${"娃"}|${"奶"}${"龙"}`), `${p.id}.${field}`);
    }
  }

  const { loadCursorRenderer } = await import("../src/cursor/pack-builder.js");
  const fn = await loadCursorRenderer("naiwa");
  assert.notEqual(fn, drawNaiwaCursorFrame, "use the new companion rather than the legacy arrow");
  assert.equal(fn, await loadCursorRenderer("naiwa"));
});

test("the Tauri frontend includes Naiwa's renderer and invalid pack IDs are never substituted", async () => {
  const configFile = new URL("../src-tauri/tauri.conf.json", import.meta.url);
  const config = JSON.parse(fs.readFileSync(configFile, "utf8"));
  const frontend = path.resolve(path.dirname(fileURLToPath(configFile)), config.build.frontendDist);
  const { loadCursorRenderer, buildCursorPackPayloadAsync } = await import("../src/cursor/pack-builder.js");
  assert.equal(fs.readFileSync(path.join(frontend, "cursor/naiwa-renderer.js"), "utf8"),
    fs.readFileSync(new URL("../docs/cursor/naiwa-renderer.js", import.meta.url), "utf8"));
  for (const id of ["typo", "", "__proto__", "constructor"]) {
    assert.equal(getPackById(id), undefined);
    await assert.rejects(loadCursorRenderer(id), /未知/);
    await assert.rejects(buildCursorPackPayloadAsync(id), /未知/);
  }
});

test("Windows Naiwa payload uses the 175% bitmap size and all 17 animated hotspots", async (t) => {
  let frames = 0;
  const globals = {
    Path2D: class { constructor(data) { this.data = data; } },
    navigator: { platform: "Win32" },
    window: { devicePixelRatio: 1.75 },
    document: {
      createElement() {
        const canvas = { width: 0, height: 0 };
        const recording = createRecordingContext().ctx;
        let painted = false;
        const ctx = {
          ...recording, canvas,
          clearRect() { painted = false; },
          fill(...args) { recording.fill(...args); painted = true; },
          stroke(...args) { recording.stroke(...args); painted = true; },
          fillRect(...args) { recording.fillRect(...args); painted = true; },
          getImageData: (_x, _y, w, h) => {
            const data = new Uint8ClampedArray(w * h * 4);
            if (painted) data[3] = 255;
            return { data };
          },
          putImageData(image) { painted = image.data[3] !== 0; },
          drawImage(source) {
            painted ||= source.getContext("2d").getImageData(0, 0, 1, 1).data[3] !== 0;
          },
        };
        return Object.assign(canvas, {
          getContext: () => ctx,
          toDataURL: () => `data:image/png;base64,${canvas.width}x${canvas.height}:${++frames}`,
        });
      },
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  const { buildCursorPackPayloadAsync } = await import("../src/cursor/pack-builder.js");
  const payload = await buildCursorPackPayloadAsync("naiwa", 64);
  assert.equal(payload.packId, "naiwa");
  assert.equal(payload.sizePx, 64);
  assert.equal(payload.bitmapPx, 112);
  assert.equal(payload.bitmapDpr, 1.75);
  assert.equal(frames, 17 * 8);
  assert.deepEqual(payload.states.map(({ id }) => id), CURSOR_STATES.map(({ id }) => id));
  for (const state of payload.states) {
    const { hotX, hotY } = getPackById("naiwa").hotspots[state.id];
    assert.equal(state.hotX, Math.round(hotX * 112 / 128));
    assert.equal(state.hotY, Math.round(hotY * 112 / 128));
    assert.equal(new Set(state.framesPng).size, 8);
    assert.ok(state.framesPng.every(frame => frame.startsWith("112x112:")));
  }
});

test("all 17 legacy Naiwa states render 8 animated frames inside the 128px canvas", () => {
  assert.equal(CURSOR_STATES.length, 17);
  for (const st of CURSOR_STATES) {
    const signatures = new Set();
    for (let f = 0; f < 8; f++) {
      const rec = recordFrame(st.id, f);
      assert.ok(rec.points.length > 80, `${st.id}#${f} draws a full scene (${rec.points.length} anchors)`);
      assert.ok(rec.ops.some((o) => o === "stroke:#4A2A18"), `${st.id}#${f} keeps the dark brown ink contour`);
      for (const [x, y] of rec.points) {
        assert.ok(x >= 2 && x <= 126 && y >= 2 && y <= 126, `${st.id}#${f} anchor (${x.toFixed(1)}, ${y.toFixed(1)}) is cropped`);
      }
      signatures.add(rec.ops.join("|"));
    }
    assert.ok(signatures.size >= 4, `${st.id} needs real animation (${signatures.size} distinct frames)`);
  }
  // Frame index wraps the same way as the other packs.
  assert.equal(recordFrame("normal", 9).ops.join("|"), recordFrame("normal", 1).ops.join("|"));
});

test("legacy Naiwa hotspots stay pinned to the pointer tip or semantic center on every frame", () => {
  const pack = { hotspots: { ...INTEGRATED_HOTSPOTS, horizontal: { hotX: 64, hotY: 98 } } };
  for (const st of CURSOR_STATES) {
    const hs = pack.hotspots[st.id];
    assert.ok(Number.isInteger(hs.hotX) && Number.isInteger(hs.hotY));
    assert.ok(hs.hotX >= 0 && hs.hotX < 128 && hs.hotY >= 0 && hs.hotY < 128, st.id);
    for (const px of [32, 48, 64]) {
      const x = Math.round((hs.hotX / 128) * px);
      const y = Math.round((hs.hotY / 128) * px);
      assert.ok(x >= 0 && x < px && y >= 0 && y < px, `${st.id}@${px}`);
    }
    for (let f = 0; f < 8; f++) {
      const rec = recordFrame(st.id, f);
      const exact = rec.points.some(([x, y]) => Math.hypot(x - hs.hotX, y - hs.hotY) <= 0.01);
      // Symmetric glyphs with no center vertex (I-beam ticks and double-headed resize arrows)
      // must keep symmetric vertices inside the same path straddling the exact hotspot.
      const straddled = rec.paths.some((pathPts) =>
        pathPts.some(([ax, ay], i) =>
          pathPts.slice(i + 1).some(([bx, by]) =>
            (ax !== bx || ay !== by) && Math.hypot((ax + bx) / 2 - hs.hotX, (ay + by) / 2 - hs.hotY) <= 0.01
          )
        )
      );
      assert.ok(exact || straddled, `${st.id}#${f} glyph anchor drifts from hotspot (${hs.hotX}, ${hs.hotY})`);
    }
  }
});

test("Naiwa frames go through the straight-alpha compose: clear texels RGB 0, no white pad", () => {
  const src = fs.readFileSync(new URL("../src/cursor/naiwa-renderer.js", import.meta.url), "utf8");
  assert.match(src, /renderStickerFrame\(ctx, sizePx, \(sCtx\) => drawStateNaiwa\(sCtx, stateId, f\)/);
  assert.doesNotMatch(src, /source-in|shadowBlur|shadowColor|globalCompositeOperation/);

  // Drive renderStickerFrame's offscreen path with a buffer whose clear pixels carry
  // stale white RGB, as a GPU canvas can after bilinear resampling.
  const size = 32;
  let put = null;
  const sceneCtx = {
    ...createRecordingContext().ctx,
    getImageData() {
      const data = new Uint8ClampedArray(size * size * 4);
      for (let i = 0; i < data.length; i += 4) {
        const inside = (i / 4) % 7 === 0;
        data[i] = inside ? 74 : 255;
        data[i + 1] = inside ? 42 : 255;
        data[i + 2] = inside ? 24 : 255;
        data[i + 3] = inside ? 255 : 0;
      }
      return { data };
    },
    putImageData(img) { put = img.data; },
  };
  const prev = globalThis.OffscreenCanvas;
  globalThis.OffscreenCanvas = class {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() { return sceneCtx; }
  };
  try {
    const out = createRecordingContext();
    drawNaiwaCursorFrame(out.ctx, "normal", 0, size);
  } finally {
    if (prev === undefined) delete globalThis.OffscreenCanvas;
    else globalThis.OffscreenCanvas = prev;
  }
  assert.ok(put, "offscreen compose ran");
  let clear = 0;
  for (let i = 0; i < put.length; i += 4) {
    if (put[i + 3] === 0) {
      clear++;
      assert.equal(put[i] + put[i + 1] + put[i + 2], 0, "transparent texel keeps RGB 0");
    } else {
      assert.deepEqual([put[i], put[i + 1], put[i + 2], put[i + 3]], [74, 42, 24, 255]);
    }
  }
  assert.ok(clear > 0);
});


test("every companion exports its own art, stable point and repeatable eight-frame cycle", async (t) => {
  const { loadCursorRenderer, createCursorArtist } = await import("../src/cursor/pack-builder.js");
  const { SKINS } = await import("../src/pet/skins.js");
  const before = Object.getOwnPropertyDescriptor(globalThis, "Path2D");
  Object.defineProperty(globalThis, "Path2D", {
    configurable: true, value: class { constructor(data) { this.data = data; } },
  });
  t.after(() => before ? Object.defineProperty(globalThis, "Path2D", before) : delete globalThis.Path2D);
  // 小黑 · 2D 是桌宠专属版本，没有配套系统级动态鼠标指针。
  assert.deepEqual(new Set(CURSOR_PACKS.map(p => p.petSkin)), new Set(SKINS.map(p => p.id).filter((id) => id !== "xiaohei2d")));
  const all = new Set();
  for (const pack of CURSOR_PACKS) {
    const draw = await loadCursorRenderer(pack.id);
    const interactive = await createCursorArtist(pack.id);
    const record = (state, frame) => {
      const rec = createRecordingContext();
      draw(rec.ctx, state, frame, 128);
      return rec;
    };
    assert.throws(() => record("__proto__", 0), /未知/);
    for (const { id } of CURSOR_STATES) {
      const signatures = new Set();
      for (let frame = 0; frame < 8; frame++) {
        const { points, ops } = record(id, frame);
        assert.ok(ops.length > 20, pack.id + "/" + id);
        const { hotX, hotY } = pack.hotspots[id];
        // Exported scenes start at the requested point, never at the pet.
        assert.deepEqual(ops[0], "origin:" + hotX + "," + hotY);
        assert.ok(points.length > 0);
        signatures.add(ops.join("|"));
      }
      const first = signatures.values().next().value;
      all.add(first);
      assert.ok(signatures.size > 1, pack.id + "/" + id + " must animate");
      interactive.input({type: "pointerdown", state: id, x: 5, y: 6, timeMs: 1, buttons: 1});
      interactive.input({type: "pointermove", state: id, x: 53, y: 10, timeMs: 33, buttons: 1});
      assert.equal(record(id, 8).ops.join("|"), first, "a local drag must not leak into native frames");
    }
  }
  assert.equal(all.size, 119);
});
