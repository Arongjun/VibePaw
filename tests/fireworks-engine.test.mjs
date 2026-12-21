// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_FIREWORKS_CONFIG,
  IconFireworksEngine,
  SHELL_PATTERNS,
  normalizeFireworksConfig,
  pickShellPattern,
} from "../src/fireworks-engine.js";
import { createFireworksAudio } from "../src/fireworks-audio.js";

function makeRng(seed = 2026) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test("normalizeFireworksConfig clamps ranges and sanitizes blessingText", () => {
  assert.deepEqual(normalizeFireworksConfig(), DEFAULT_FIREWORKS_CONFIG);

  const cfg = normalizeFireworksConfig({
    layer: "desktop",
    volume: 4.5,
    dimmer: 0.99,
    durationSec: 120,
    autoCelebrateAi: true,
    blessingText: "  \nBug 清零 · 上线大吉\t ",
  });
  assert.equal(cfg.layer, "desktop");
  assert.equal(cfg.volume, 1);
  assert.equal(cfg.dimmer, 0.75);
  assert.equal(cfg.durationSec, 60);
  assert.equal(cfg.autoCelebrateAi, true);
  assert.equal(cfg.blessingText, "Bug 清零 · 上线大吉");

  assert.equal(normalizeFireworksConfig({ durationSec: 0 }).durationSec, 0);
  assert.equal(normalizeFireworksConfig({ durationSec: 2 }).durationSec, 8);
});

test("salvo launches app icons, bursts into matching colors, emits audio events, and finishes cleanly", () => {
  const events = [];
  const eng = new IconFireworksEngine(
    { dimmer: 0.3, blessingText: "测试烟花" },
    { width: 1280, height: 800, rng: makeRng(7), onEvent: (ev) => events.push(ev) },
  );
  eng.setIcons([
    { name: "VS Code", colors: ["#007ACC", "#38BDF8", "#FFF4D2"] },
    { name: "WeChat", colors: ["#07C160", "#34D399", "#FEF08A"] },
    { name: "Figma", colors: ["#F24E1E", "#A259FF", "#0ACF83"] },
  ]);

  eng.launch("salvo");
  assert.ok(eng.queue.length >= 6);
  assert.ok(eng.blessingBanner && eng.blessingBanner.text === "测试烟花");

  let maxRockets = 0;
  let maxParticles = 0;
  let sawShards = false;
  let sawDimmer = false;

  for (let i = 0; i < 450; i++) {
    eng.step(0.033);
    maxRockets = Math.max(maxRockets, eng.rockets.length);
    maxParticles = Math.max(maxParticles, eng.particles.length);
    if (eng.shards.length > 0) sawShards = true;
    if (eng.dimmerAlpha > 0.1) sawDimmer = true;
    if (eng.finished) break;
  }

  assert.ok(maxRockets >= 1, "icons should launch as rockets");
  assert.ok(maxParticles >= 150, "rockets should burst into firework particles");
  assert.ok(maxParticles <= 1850, "particle hard cap must be respected");
  assert.equal(sawShards, true, "bursts should emit micro-icon echo shards");
  assert.equal(sawDimmer, true, "dimmer should smoothly fade in during show");
  assert.ok(events.some((e) => e.type === "launch"), "should emit launch audio events");
  assert.ok(events.some((e) => e.type === "burst"), "should emit burst audio events");
  assert.equal(eng.finished, true, "finite salvo must terminate cleanly so overlay self-destructs");
  assert.equal(eng.dimmerAlpha, 0, "dimmer should fade back to 0 when finished");
});

test("continuous show keeps launching until requestStop and pickShellPattern covers valid patterns", () => {
  const rng = makeRng(19);
  for (let i = 0; i < 20; i++) {
    assert.ok(SHELL_PATTERNS.includes(pickShellPattern(i, rng)));
  }

  const eng = new IconFireworksEngine({ durationSec: 0 }, { width: 1440, height: 900, rng: makeRng(33) });
  eng.launch("continuous");
  for (let i = 0; i < 180; i++) eng.step(0.033);
  assert.equal(eng.finished, false, "continuous mode must not finish early");

  eng.requestStop(false);
  for (let i = 0; i < 240; i++) {
    eng.step(0.033);
    if (eng.finished) break;
  }
  assert.equal(eng.finished, true, "requestStop(false) should finish smoothly after trails fade");
});

test("createFireworksAudio degrades safely without WebAudio AudioContext", () => {
  const audio = createFireworksAudio();
  audio.setVolume(0.75);
  assert.doesNotThrow(() => {
    audio.playLaunch(-0.4, 0.8);
    audio.playBurst(0.3, 0.9);
    audio.playCrackle(0, 0.5);
    audio.close();
  });
});
