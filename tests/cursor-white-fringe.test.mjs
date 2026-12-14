// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { composeCursorFrame, INTEGRATED_HOTSPOTS } from "../src/cursor/cursor-kit.js";
import { CURSOR_PACKS, CURSOR_SIZE_RANGE, CURSOR_SIZES, CURSOR_STATES } from "../src/cursor/cursor-packs.js";

const INK = [92, 49, 20];

/**
 * Pre-fix `renderStickerFrame` (634c4f0): fill the silhouette white, stamp it
 * on 8 inner and 16 outer offsets, then source-over the scene. Fractional
 * stamps accumulate a white halo and bake anti-aliased ink onto opaque white.
 */
function legacyStampVinylRim(src, size) {
  const scale = size / 128;
  const rimR = Math.max(1.4, 2.75 * scale);
  const innerR = rimR * 0.52;
  const rim = new Uint8ClampedArray(src.length);
  for (let i = 0; i < src.length; i += 4) {
    rim[i] = 255;
    rim[i + 1] = 255;
    rim[i + 2] = 255;
    rim[i + 3] = src[i + 3];
  }
  const out = new Uint8ClampedArray(src.length);

  function sample(buf, x, y) {
    if (x < 0 || y < 0 || x > size - 1 || y > size - 1) return [0, 0, 0, 0];
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.min(size - 1, x0 + 1);
    const y1 = Math.min(size - 1, y0 + 1);
    const tx = x - x0;
    const ty = y - y0;
    const at = (px, py) => {
      const i = (py * size + px) * 4;
      return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
    };
    const p00 = at(x0, y0);
    const p10 = at(x1, y0);
    const p01 = at(x0, y1);
    const p11 = at(x1, y1);
    const mix = (c) =>
      p00[c] * (1 - tx) * (1 - ty) +
      p10[c] * tx * (1 - ty) +
      p01[c] * (1 - tx) * ty +
      p11[c] * tx * ty;
    return [mix(0), mix(1), mix(2), mix(3)];
  }

  function sourceOver(dstI, r, g, b, a) {
    const sa = a / 255;
    const da = out[dstI + 3] / 255;
    const oa = sa + da * (1 - sa);
    if (oa <= 0) return;
    out[dstI] = Math.round((r * sa + out[dstI] * da * (1 - sa)) / oa);
    out[dstI + 1] = Math.round((g * sa + out[dstI + 1] * da * (1 - sa)) / oa);
    out[dstI + 2] = Math.round((b * sa + out[dstI + 2] * da * (1 - sa)) / oa);
    out[dstI + 3] = Math.round(oa * 255);
  }

  function stamp(dx, dy) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const [r, g, b, a] = sample(rim, x - dx, y - dy);
        if (a <= 0.5) continue;
        sourceOver((y * size + x) * 4, r, g, b, a);
      }
    }
  }

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    stamp(Math.cos(a) * innerR, Math.sin(a) * innerR);
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    stamp(Math.cos(a) * rimR, Math.sin(a) * rimR);
  }
  for (let i = 0; i < src.length; i += 4) {
    if (src[i + 3] === 0) continue;
    sourceOver(i, src[i], src[i + 1], src[i + 2], src[i + 3]);
  }
  return out;
}

function paintDisc(size, cx, cy, radius) {
  const src = new Uint8ClampedArray(size * size * 4);
  src[0] = 255;
  src[1] = 255;
  src[2] = 255;
  src[3] = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      let a = 0;
      if (d <= radius - 0.5) a = 255;
      else if (d < radius + 0.5) a = Math.round((radius + 0.5 - d) * 255);
      if (a <= 0) continue;
      const i = (y * size + x) * 4;
      src[i] = INK[0];
      src[i + 1] = INK[1];
      src[i + 2] = INK[2];
      src[i + 3] = Math.min(255, a);
    }
  }
  const mid = (Math.round(cy) * size + Math.round(cx)) * 4;
  src[mid] = 255;
  src[mid + 1] = 255;
  src[mid + 2] = 255;
  src[mid + 3] = 255;
  return src;
}

function exteriorNearWhite(rgba, size) {
  let count = 0;
  const aAt = (x, y) => rgba[(y * size + x) * 4 + 3];
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const i = (y * size + x) * 4;
      const a = rgba[i + 3];
      if (a <= 16) continue;
      if (rgba[i] <= 235 || rgba[i + 1] <= 235 || rgba[i + 2] <= 235) continue;
      let touchesClear = false;
      for (let dy = -1; dy <= 1 && !touchesClear; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (aAt(x + dx, y + dy) === 0) touchesClear = true;
        }
      }
      if (touchesClear) count++;
    }
  }
  return count;
}

test("legacy white stamp fringes and straight-alpha compose does not", () => {
  const size = 48;
  const src = paintDisc(size, 24, 24, 10);
  const before = legacyStampVinylRim(src, size);
  const after = composeCursorFrame(src, size);

  assert.ok(exteriorNearWhite(before, size) > 20, "pre-fix stamp must leave an exterior white halo");
  assert.equal(exteriorNearWhite(after, size), 0);

  let baked = 0;
  for (let i = 0; i < src.length; i += 4) {
    if (src[i + 3] === 0 || src[i + 3] === 255) continue;
    if (src[i] !== INK[0]) continue;
    if (before[i + 3] > src[i + 3] && before[i] > src[i] + 40) baked++;
  }
  assert.ok(baked > 0, "pre-fix source-over bakes partial ink onto white");

  assert.equal(after[0], 0);
  assert.equal(after[1], 0);
  assert.equal(after[2], 0);
  assert.equal(after[3], 0);
  const mid = (24 * size + 24) * 4;
  assert.deepEqual(Array.from(after.slice(mid, mid + 4)), [255, 255, 255, 255]);
  for (let i = 0; i < src.length; i += 4) {
    if (src[i + 3] === 0) {
      assert.equal(after[i + 3], 0);
      assert.equal(after[i], 0);
    } else {
      assert.equal(after[i], src[i]);
      assert.equal(after[i + 1], src[i + 1]);
      assert.equal(after[i + 2], src[i + 2]);
      assert.equal(after[i + 3], src[i + 3]);
    }
  }
});

test("cursor frame compose keeps 32, 64 and 128 pixel buffers", () => {
  for (const size of [32, 64, 128]) {
    const src = new Uint8ClampedArray(size * size * 4);
    src[3] = 255;
    const out = composeCursorFrame(src, size);
    assert.equal(out.length, size * size * 4);
    assert.equal(out[0], 0);
    assert.equal(out[3], 255);
  }
});

test("render path no longer stamps a white silhouette", () => {
  const kit = fs.readFileSync(new URL("../src/cursor/cursor-kit.js", import.meta.url), "utf8");
  const body = kit.slice(kit.indexOf("export function renderStickerFrame"));
  assert.match(body, /composeCursorFrame\(/);
  assert.doesNotMatch(body, /source-in/);
  assert.doesNotMatch(body, /2\.75 \* scale/);
  assert.doesNotMatch(body, /for \(let i = 0; i < 16; i\+\+\)/);
});

test("seven packs keep 17-state hotspots, 8 frames and size presets", () => {
  assert.deepEqual(
    INTEGRATED_HOTSPOTS,
    {
      normal: { hotX: 10, hotY: 8 },
      help: { hotX: 10, hotY: 8 },
      working: { hotX: 10, hotY: 8 },
      busy: { hotX: 64, hotY: 64 },
      precision: { hotX: 38, hotY: 44 },
      text: { hotX: 30, hotY: 60 },
      handwriting: { hotX: 10, hotY: 10 },
      unavailable: { hotX: 38, hotY: 44 },
      vertical: { hotX: 30, hotY: 62 },
      horizontal: { hotX: 64, hotY: 86 },
      diagonal1: { hotX: 38, hotY: 44 },
      diagonal2: { hotX: 38, hotY: 44 },
      move: { hotX: 38, hotY: 44 },
      alternate: { hotX: 34, hotY: 14 },
      link: { hotX: 32, hotY: 12 },
      pin: { hotX: 10, hotY: 8 },
      person: { hotX: 10, hotY: 8 },
    }
  );
  assert.deepEqual(
    CURSOR_PACKS.map((p) => p.id),
    ["capybara", "rilakkuma", "hellokitty", "usagi", "naiwa", "dimo", "xiaohei"]
  );
  assert.equal(CURSOR_STATES.length, 17);
  assert.deepEqual(CURSOR_SIZE_RANGE, { min: 32, max: 112, step: 4, defaultPx: 64 });
  assert.deepEqual(
    CURSOR_SIZES.map((s) => [s.id, s.px]),
    [
      ["xs", 36],
      ["sm", 48],
      ["md", 64],
      ["lg", 84],
    ]
  );
  const standard = [[8,9],[6,13],[6,13],[32,32],[19,28],[22,32],[5,12],
    [19,29],[15,26],[32,43],[18,34],[18,30],[19,29],[16,11],[15,11],[6,13],[6,13]];
  const winter = { busy: [22,29], handwriting: [13,39], horizontal: [21,24], move: [43,26] };
  const overrides = {
    naiwa: winter, hellokitty: winter,
    capybara: { normal: [6,9] }, dimo: { normal: [6,9] },
    xiaohei: { diagonal2: [39,32], pin: [20,48] },
  };
  for (const pack of CURSOR_PACKS) {
    assert.equal(pack.frameCount, 8);
    assert.equal(pack.frameDurationMs, 135);
    for (const [index, state] of CURSOR_STATES.entries()) {
      const [x,y] = overrides[pack.id]?.[state.id] ?? standard[index];
      const expected = { hotX: 2 * x, hotY: 2 * y };
      assert.deepEqual(pack.hotspots[state.id], expected, `${pack.id}:${state.id}`);
      assert.ok(expected.hotX >= 0 && expected.hotX <= 128);
      assert.ok(expected.hotY >= 0 && expected.hotY <= 128);
    }
  }
});

test("cursor resize keeps the last target during busy work, including the original size", async () => {
  const { runInNewContext } = await import("node:vm");
  const src = fs.readFileSync(new URL("../src/cursor-studio.js", import.meta.url), "utf8");
  for (const target of [32, 48, 56]) {
    const calls = [];
    const first = Promise.withResolvers();
    const noop = () => {};
    const context = {
      localStorage: { setItem: noop }, activePack: { id: "test" }, appliedStatus: { active: true, packId: "test", sizePx: 32 },
      resolveCursorSize: px => ({ id: "custom", px }), busy: false, pendingResizePx: null,
      updateSizeUi: noop, setFeedback: noop, updateLiveTip: noop,
      btnApplyText: {}, platformBadge: {}, statusPill: { classList: { add: noop } },
      requestAnimationFrame: cb => cb(), setBusy: flag => { context.busy = flag; },
      buildCursorPackPayloadAsync: async (_, px) => px,
      invoke: async (_, { payload }) => {
        calls.push(payload);
        if (calls.length === 1) await first.promise;
        return { active: true, packId: "test", sizePx: payload };
      },
    };
    const commit = runInNewContext(src.slice(src.indexOf("function isCurrentPackActive"), src.indexOf("function updateLiveTip")) +
      src.slice(src.indexOf("function applyStatusSnapshot"), src.indexOf("async function handleSyncPet")) + "\ncommitSizeSelection", context);
    commit(48);
    await new Promise(resolve => setImmediate(resolve));
    commit(target);
    assert.deepEqual(calls, [48]);
    first.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(context.appliedStatus.sizePx, target);
    assert.deepEqual(calls, target === 48 ? [48] : [48, target]);
  }
});
