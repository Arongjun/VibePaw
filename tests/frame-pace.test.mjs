// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import test from "node:test";
import assert from "node:assert/strict";
import { FramePacer, normalizeFpsCap } from "../src/frame-pace.js";

test("normalizeFpsCap restricts values to 60, 120, or 240", () => {
  assert.equal(normalizeFpsCap(60), 60);
  assert.equal(normalizeFpsCap(120), 120);
  assert.equal(normalizeFpsCap(240), 240);
  assert.equal(normalizeFpsCap(999), 60);
  assert.equal(normalizeFpsCap("abc"), 60);
});

test("FramePacer adapts to high-refresh displays and downclocks to 15fps when sleeping", () => {
  const pacer = new FramePacer({ cap: 120 });
  // 模拟 120Hz 显示器 rAF 间隔 (~8.33ms)
  let t = 1000;
  for (let i = 0; i < 20; i++) {
    t += 8.33;
    pacer.observeMs(t);
  }
  assert.equal(pacer.detectedHz, 120);
  assert.ok(Math.abs(pacer.intervalMs({ active: true }) - 1000 / 120) < 0.2);
  assert.ok(Math.abs(pacer.intervalMs({ active: false, sleeping: false }) - 1000 / 30) < 0.2);
  assert.ok(Math.abs(pacer.intervalMs({ active: false, sleeping: true }) - 1000 / 15) < 0.2);
  assert.equal(pacer.intervalMs({ hidden: true }), 250);
  assert.ok(Math.abs(pacer.intervalMs({ lowTier: true, active: true }) - 1000 / 40) < 0.2);
  assert.ok(Math.abs(pacer.intervalMs({ lowTier: true, active: false, sleeping: true }) - 1000 / 10) < 0.2);

  // 降低上限至 60fps
  pacer.setCap(60);
  assert.ok(Math.abs(pacer.intervalMs({ active: true }) - 1000 / 60) < 0.2);
});
