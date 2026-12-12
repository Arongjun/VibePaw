// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import {
  BALL_MAX_RADIUS,
  BATTERY_FLAKE_CAP,
  COL_W,
  DEFAULT_SNOW_CONFIG,
  FLAKE_MAX,
  FLAKE_MIN,
  GARLAND_PALETTES,
  GIFT_SLOTS,
  GRAVITY,
  MAX_BALLS,
  MAX_CLUMPS,
  MAX_GIFTS,
  MAX_GLINTS,
  MAX_WINDOW_SURFACES,
  PLOW_STYLES,
  SPREAD_KERNEL,
  WATERFALL_BURST,
  Pile,
  SnowEngine,
  auroraFromShakes,
  blendScale,
  bulbPendulumTriggered,
  clampSnowConfig,
  clumpBudget,
  classifyMotion,
  decaySlide,
  decayTouchBoost,
  edgeFallVelocity,
  effectiveTargetFlakes,
  fallSpeedFor,
  formSnowmanIfStacked,
  frameIntervalMs,
  giftImpactBounce,
  glintState,
  growRadius,
  gustAt,
  gustScaleFor,
  intensityFraction,
  isStackTarget,
  layerForUnit,
  makeSnowman,
  pendulumAngle,
  pileMaxima,
  planClumps,
  planGarland,
  plowBaseDuration,
  plowNearLeftEdge,
  plowVelocity,
  pushChain,
  santaDropChance,
  scrapeFraction,
  shedWave,
  shouldDispatchPlow,
  shouldShatter,
  shouldSkipFrame,
  slideVx,
  snowmanRecipe,
  splatCount,
  splatDeposit,
  poofCount,
  stackedY,
  stepClump,
  stepFlake,
  stepWaveMass,
  treeTargetScale,
  twinkleState,
  verticalFade,
  windAt,
} from "../src/snow-engine.js";

test("heightfield uses 3px columns, tapered caps, a 7-wide kernel, occlusion and mound ceiling", () => {
  assert.equal(COL_W, 3);
  const pile = new Pile(120, 24);
  assert.equal(pile.n, 40);
  const edge = Math.min(0.5, pile.n - 0.5) * COL_W;
  const edgeT = Math.min(1, edge / (24 * 2.2));
  assert.ok(Math.abs(pile.caps[0] - 24 * Math.sqrt(edgeT)) < 1e-9);
  assert.ok(Math.abs(pile.caps[20] - 24) < 1e-9);

  const spread = new Pile(90, 80);
  spread.add(15, 2);
  assert.ok(Math.abs(spread.h[15] - 2) < 1e-9);
  assert.ok(Math.abs(spread.h[16] - 1.5) < 1e-9);
  assert.ok(Math.abs(spread.h[14] - 1.5) < 1e-9);
  assert.ok(Math.abs(spread.h[12] - 0.4) < 1e-9);
  assert.equal(SPREAD_KERNEL.length, 7);
  spread.occ[16] = 1;
  spread.h.fill(0);
  spread.add(15, 2);
  assert.equal(spread.h[16], 0);
  assert.ok(spread.h[15] > 0);

  const covered = new Pile(90, 24);
  covered.add(10, 6);
  covered.applyOcclusion(0, 100, [{ x: 0, y: 0, w: 400, h: 200 }]);
  assert.equal(covered.h[10], 0);
  assert.equal(covered.occ[10], 1);

  const pair = new Pile(6, 40);
  assert.equal(pair.n, 2);
  pair.caps[0] = 40;
  pair.caps[1] = 40;
  pair.h[0] = 10;
  pair.h[1] = 0;
  assert.equal(pair.relax(), true);
  assert.ok(Math.abs(pair.h[0] - 7.3) < 1e-9);
  assert.ok(Math.abs(pair.h[1] - 2.7) < 1e-9);

  const slope = new Pile(60, 30);
  slope.caps.fill(30);
  for (let i = 0; i < slope.n; i++) slope.h[i] = i % 2 ? 0 : 18;
  let dirty = true;
  let guard = 0;
  while (dirty && guard < 500) {
    dirty = slope.relax();
    guard += 1;
  }
  assert.equal(dirty, false);
  for (let i = 0; i < slope.n - 1; i++) {
    assert.ok(Math.abs(slope.h[i] - slope.h[i + 1]) <= 1.05);
  }

  const mound = new Pile(120, 24, { allowMoundGrowth: true });
  for (let n = 0; n < 24; n++) mound.add(20, 50);
  assert.ok(mound.caps[20] > 24);
  assert.ok(mound.caps[20] <= 24 * 2.3 + 1e-6);
  assert.ok(mound.h[20] <= mound.caps[20] + 1e-6);

  const gap = new Pile(90, 24, { allowMoundGrowth: true });
  gap.setGap(15, 5.5);
  gap.add(15, 40);
  assert.ok(gap.h[15] <= 5.5 + 1e-6);

  const maxima = pileMaxima(24);
  assert.ok(Math.abs(maxima.window - 24 * 0.68) < 1e-9);
  assert.ok(Math.abs(maxima.dock - 24 * 0.85) < 1e-9);
  assert.equal(maxima.ground, 24);
});

test("flake budget, depth layers, gust and vertical fade follow the warm-night table", () => {
  assert.equal(FLAKE_MIN, 40);
  assert.equal(FLAKE_MAX, 950);
  assert.equal(DEFAULT_SNOW_CONFIG.targetFlakes, 340);
  assert.equal(intensityFraction(40), 0);
  assert.equal(intensityFraction(950), 1);
  assert.equal(fallSpeedFor(40), 1.15);
  assert.ok(Math.abs(fallSpeedFor(950) - 3.1) < 1e-12);
  assert.equal(gustScaleFor(40), 0.75);
  assert.ok(Math.abs(gustScaleFor(950) - 1.85) < 1e-12);
  const fraction = (340 - 40) / 910;
  assert.ok(Math.abs(fallSpeedFor(340) - (1.15 + fraction * 1.95)) < 1e-12);
  assert.ok(Math.abs(gustScaleFor(340) - (0.75 + fraction * 1.1)) < 1e-12);
  assert.equal(effectiveTargetFlakes(340, false), 340);
  assert.equal(effectiveTargetFlakes(340, true), BATTERY_FLAKE_CAP);
  assert.equal(effectiveTargetFlakes(80, true), 80);
  assert.equal(effectiveTargetFlakes(10, false), 40);
  assert.equal(effectiveTargetFlakes(5000, false), 950);

  assert.equal(layerForUnit(0).id, 0);
  assert.equal(layerForUnit(0.279).id, 0);
  assert.equal(layerForUnit(0.28).id, 1);
  assert.equal(layerForUnit(0.619).id, 1);
  assert.equal(layerForUnit(0.62).id, 2);
  assert.equal(layerForUnit(0).sparkle, 0);
  assert.equal(layerForUnit(0.4).sparkle, 0.35);
  assert.equal(layerForUnit(0.9).sparkle, 0.75);
  assert.equal(layerForUnit(0).wind, 0.5);
  assert.equal(layerForUnit(0.9).z, 7);

  const t = 1.25;
  const scale = 1.2;
  const expectedGust = (14 * Math.sin(t * 0.11) + 9 * Math.sin(t * 0.37 + 1.3) + 6 * Math.sin(t * 0.9 + 0.4)) * scale;
  assert.ok(Math.abs(gustAt(t, scale) - expectedGust) < 1e-12);
  assert.ok(Math.abs(windAt(0.25, expectedGust) - (0.25 * 150 + expectedGust)) < 1e-12);
  assert.equal(verticalFade(0, 800), 1);
  assert.ok(Math.abs(verticalFade(800, 800) - 0.45) < 1e-12);

  const flake = {
    x: 10, y: 20, size: 4, speed: 50, alpha: 0.8, swayAmp: 8, swayFreq: 1,
    windFactor: 1, phase: 0.4, sparkle: false, rot: 0,
  };
  const moved = stepFlake(flake, 0.5, {
    t: 2, screenW: 400, screenH: 800, windBias: 0, fallSpeed: 2, gustScale: 1, flakeSizeScale: 1,
  });
  assert.ok(moved.y > flake.y);
  assert.ok(moved.visual > 0);
});

test("window drags fling clumps, width rebuilds, and a space switch stays quiet for one second", () => {
  assert.equal(MAX_CLUMPS, 900);
  const still = classifyMotion({ x: 0, y: 0, w: 100 }, { x: 0.2, y: 0, w: 100 }, 0.016, 5000, 0);
  assert.equal(still.kind, "still");
  const fling = classifyMotion({ x: 0, y: 0, w: 100 }, { x: 10, y: -4, w: 100 }, 0.05, 5000, 0);
  assert.equal(fling.kind, "fling");
  assert.ok(Math.abs(fling.flingX - 100) < 1e-9);
  assert.ok(Math.abs(fling.flingY - (-32)) < 1e-9);
  assert.equal(classifyMotion({ x: 0, y: 0, w: 100 }, { x: 30, y: 0, w: 100 }, 0.05, 500, 1000).kind, "silent");
  assert.equal(classifyMotion({ x: 0, y: 0, w: 100 }, { x: 0, y: 0, w: 108 }, 0.05, 5000, 0).kind, "rebuild");

  const quiet = clumpBudget(900, 80);
  assert.equal(quiet.budget, 0);
  assert.equal(quiet.k, 0);
  const open = clumpBudget(0, 35);
  assert.equal(open.budget, 900);
  assert.equal(open.k, 1);
  const clumps = planClumps({
    heights: [3.5, 0, 7],
    k: 1,
    flingX: 0,
    flingY: 0,
    rng: () => 0,
    ignoreId: 7,
    t: 2,
    originX: 0,
    topY: 40,
  });
  assert.equal(clumps.length, 3);
  assert.equal(clumps[0].size, 2.5);
  assert.equal(clumps[0].vx, -40);
  assert.equal(clumps[0].vy, -10);
  assert.equal(clumps[0].ignoreId, 7);
  assert.equal(clumps[0].ignoreUntil, 2.35);
  assert.equal(clumps[0].canSettle, true);
  assert.equal(planClumps({ heights: [10], k: 0, flingX: 0, flingY: 0, rng: () => 0, ignoreId: 1, t: 0 }).length, 0);

  const stepped = stepClump({ x: 0, y: 0, vx: 100, vy: 0 }, 0.1, 0);
  assert.ok(Math.abs(stepped.vy - GRAVITY * 0.1) < 1e-9);
  assert.ok(stepped.vx < 100);

  const eng = new SnowEngine({ enabled: true, snowOnWindows: true });
  eng.resize(900, 600);
  eng.syncSurfaces({
    tsMs: 1000,
    screenW: 900,
    screenH: 600,
    spaceSwitched: true,
    windows: [{ id: 4, x: 40, y: 80, w: 220, h: 140 }],
    occluders: [],
  });
  eng.windows[0].pile.add(12, 8);
  const kept = eng.windows[0].pile.total();
  assert.ok(kept > 1);
  eng.syncSurfaces({
    tsMs: 1500,
    screenW: 900,
    screenH: 600,
    windows: [{ id: 4, x: 90, y: 80, w: 220, h: 140 }],
  });
  assert.equal(eng.clumps.length, 0);
  assert.ok(eng.windows[0].pile.total() > 1);
  eng.syncSurfaces({
    tsMs: 2700,
    screenW: 900,
    screenH: 600,
    windows: [{ id: 4, x: 140, y: 80, w: 220, h: 140 }],
  });
  assert.ok(eng.clumps.length > 0);
  assert.ok(eng.clumps.length <= MAX_CLUMPS);

  const rebuild = new SnowEngine({ enabled: true });
  rebuild.syncSurfaces({
    tsMs: 1000,
    screenW: 800,
    screenH: 500,
    windows: [{ id: 1, x: 10, y: 40, w: 180, h: 120 }],
  });
  rebuild.windows[0].pile.add(8, 9);
  rebuild.syncSurfaces({
    tsMs: 1300,
    screenW: 800,
    screenH: 500,
    windows: [{ id: 1, x: 10, y: 40, w: 260, h: 120 }],
  });
  assert.equal(rebuild.windows[0].pile.total(), 0);
  assert.ok(rebuild.clumps.length > 0);

  const capped = new SnowEngine({ enabled: true });
  capped.syncSurfaces({
    tsMs: 10,
    screenW: 1200,
    screenH: 700,
    windows: Array.from({ length: 30 }, (_, i) => ({ id: i + 1, x: i, y: 20, w: 100, h: 80 })),
    occluders: Array.from({ length: 60 }, (_, i) => ({ x: i, y: i, w: 10, h: 10 })),
  });
  assert.equal(capped.windows.length, MAX_WINDOW_SURFACES);
  assert.equal(capped.occluders.length, 48);

  const full = new SnowEngine({ enabled: true });
  full.syncSurfaces({
    tsMs: 10,
    screenW: 600,
    screenH: 400,
    windows: [{ id: 2, x: 0, y: 30, w: 160, h: 90 }],
  });
  full.windows[0].pile.add(6, 8);
  full.clumps = Array.from({ length: MAX_CLUMPS }, () => ({ x: 0, y: 0 }));
  full.syncSurfaces({
    tsMs: 80,
    screenW: 600,
    screenH: 400,
    windows: [{ id: 2, x: 30, y: 30, w: 160, h: 90 }],
  });
  assert.equal(full.clumps.length, MAX_CLUMPS);
});

test("snowballs conserve area, push in a chain, stack into a snowman, and shatter on a hard landing", () => {
  assert.equal(MAX_BALLS, 20);
  const grown = growRadius(3, 10);
  const expected = Math.min(28, Math.sqrt((Math.PI * 9 + 10 * COL_W * 0.8) / Math.PI));
  assert.ok(Math.abs(grown - expected) < 1e-9);
  assert.equal(growRadius(27, 5000), BALL_MAX_RADIUS);
  assert.ok(Math.abs(scrapeFraction(20, 4) - Math.min(0.6, 0.6 * 20 / (1.6 * 4))) < 1e-12);

  const pusher = { x: 0, y: 0, r: 10, surfaceId: "d", resting: true };
  const neighbor = { x: 15, y: 0, r: 10, surfaceId: "d", resting: true };
  const moved = pushChain([pusher, neighbor], pusher, 1);
  assert.equal(moved.length, 1);
  assert.equal(neighbor.x, 20);
  const fall = edgeFallVelocity(8, 1, false);
  assert.ok(Math.abs(fall.vx - (clampish(160, -220, 220) + 45)) < 1e-9);
  assert.deepEqual(edgeFallVelocity(1, -1, true), { vx: -140, vy: -25 });
  assert.ok(Math.abs(slideVx(500) - 170) < 1e-9);
  assert.ok(decaySlide(10, 0.1) < 10);

  const base = { x: 100, y: 200, r: 17, resting: true };
  const mid = { x: 100, y: 200 - 17 - 12.5 * 0.82, r: 12.5, resting: true };
  const head = { x: 100, y: mid.y - 12.5 - 9 * 0.82, r: 9, resting: true };
  assert.equal(isStackTarget(mid, base), true);
  assert.equal(isStackTarget({ x: 100, y: 80, r: 9 }, base), false);
  assert.ok(Math.abs(stackedY(base, mid) - mid.y) < 1e-9);
  const man = formSnowmanIfStacked([base, mid, head]);
  assert.equal(man.kind, "snowman");
  assert.equal(man.nose, "#F58521");
  assert.equal(man.scarf, "#D1292E");
  assert.equal(man.hat, "#242424");
  assert.equal(man.eyes, "#141414");
  assert.equal(man.buttons, 3);
  assert.equal(man.parts.length, 3);
  assert.equal(formSnowmanIfStacked([{ x: 0, y: 0, r: 4, resting: true }]), null);
  assert.equal(makeSnowman([base, mid, head]).arms, "#6B4729");
  assert.deepEqual(snowmanRecipe(() => 0).radii, [17, 12.5, 9]);
  assert.deepEqual(snowmanRecipe(() => 0.9).radii, [22, 16, 11.5]);

  assert.equal(shouldShatter({ surface: "ground", fallDist: 4, vy: 10 }), true);
  assert.equal(shouldShatter({ surface: "dock", fallDist: 96, vy: 10 }), true);
  assert.equal(shouldShatter({ surface: "dock", fallDist: 20, vy: -260 }), true);
  assert.equal(shouldShatter({ surface: "dock", fallDist: 40, vy: -100 }), false);
  assert.equal(shouldShatter({ surface: "window", fallDist: 400, vy: -900 }), false);
  assert.equal(shouldShatter({ surface: "window", burstOnLand: true, fallDist: 0, vy: 0 }), true);
  assert.ok(splatDeposit(10) > 0);
  assert.equal(splatCount(10), Math.min(14, Math.floor(6) + 2));
  assert.equal(poofCount(30), 40);

  const eng = new SnowEngine({ enabled: true, snowballsEnabled: true, autoClear: false });
  eng.resize(800, 600);
  for (let i = 0; i < eng.ground.pile.n; i += 1) eng.ground.pile.add(i, 6);
  eng.pointerMove(80, 598);
  const ball = eng.pointerMove(150, 598);
  assert.ok(ball);
  assert.ok(ball.r > 3);
  assert.ok(ball.r <= 28);
  eng.trigger("build_snowman");
  const stacked = eng.balls.filter((item) => item.snowmanId);
  assert.equal(stacked.length, 3);
  const radii = stacked.map((item) => item.r).sort((a, b) => b - a);
  const dock = radii[0] === 17;
  assert.deepEqual(radii, dock ? [17, 12.5, 9] : [22, 16, 11.5]);
  assert.ok(Math.min(...stacked.map((item) => item.y)) < Math.max(...stacked.map((item) => item.y)));
});

test("garlands, trees, plows and the sleigh use the festive constants", () => {
  assert.deepEqual(GARLAND_PALETTES.map((item) => item.colors), [
    ["#FF3D38", "#FFC747", "#3DD666", "#FFE6AD"],
    ["#FFDB8F", "#FFB84D", "#FFEDC7"],
    ["#9EE0FF", "#57B3FF", "#F0FAFF"],
    ["#FF4D85", "#52EBB8", "#FFB3D9", "#FAF5FF"],
  ]);
  const garland = planGarland({ width: 600, sag: 18, swagTargetW: 148, y0: 12 });
  assert.ok(garland.swags >= 2);
  assert.equal(garland.cable, "#173D24");
  const first = garland.bulbs[0];
  const u = 0.5 / 4;
  assert.ok(Math.abs(first.y - (12 + 1 + 4 * u * (1 - u) * 18)) < 1e-9);
  const tw = twinkleState(1.2, 3, 0.45, 0);
  const freq = 1.2 + 0.45 * 7.8;
  const amp = 0.22 + 0.45 * 0.65;
  const s = 0.5 + 0.5 * Math.sin(1.2 * freq + 3 * 0.85);
  assert.ok(Math.abs(tw.alpha - Math.min(1, Math.max(0.18, (1 - amp) + amp * s))) < 1e-9);
  assert.equal(bulbPendulumTriggered(19.9, 1.51, 0.36), true);
  assert.equal(bulbPendulumTriggered(20, 4, 1), false);
  assert.equal(bulbPendulumTriggered(8, 1.5, 1), false);
  assert.equal(bulbPendulumTriggered(8, 4, 0.35), false);
  assert.equal(pendulumAngle(0), 0.44);
  assert.equal(pendulumAngle(0.25), 0.14);
  assert.equal(pendulumAngle(0.5), 0);
  assert.ok(decayTouchBoost(1, 0.2) < 1);

  assert.equal(GIFT_SLOTS.length, 9);
  assert.equal(treeTargetScale(1, 0), 1);
  assert.equal(treeTargetScale(1, 9), 2.26);
  assert.ok(Math.abs(treeTargetScale(0.84, 3) - Math.min(0.84 * 2.26, 0.84 * (1 + 0.42))) < 1e-12);
  assert.ok(blendScale(1, 2, 0.016) > 1);
  assert.equal(auroraFromShakes([0, 1.0, 2.2], 2.4), true);
  assert.equal(auroraFromShakes([0, 1, 2], 6), false);

  assert.deepEqual(PLOW_STYLES.map((item) => item.bodyMain), ["#FAC224", "#DB2933", "#BD7038", "#52B8F5"]);
  assert.equal(PLOW_STYLES[3].name, "冰晶雪橇铲");
  assert.equal(shouldDispatchPlow({ autoClear: true, fullness: 0.8, t: 10, lastSweepT: 0 }), true);
  assert.equal(shouldDispatchPlow({ autoClear: true, fullness: 0.2, t: 180, lastSweepT: 0 }), true);
  assert.equal(shouldDispatchPlow({ autoClear: true, fullness: 0.2, t: 179, lastSweepT: 0 }), false);
  assert.equal(shouldDispatchPlow({ autoClear: false, fullness: 1, t: 999, lastSweepT: 0 }), false);
  assert.equal(plowBaseDuration(1000, 1000), 7);
  assert.equal(plowBaseDuration(100, 1000), 1.8);
  assert.ok(Math.abs(plowBaseDuration(500, 1000) - 3.5) < 1e-12);
  assert.ok(Math.abs(plowVelocity(1000, 0, 5, 1) - (-200)) < 1e-9);
  assert.ok(Math.abs(shedWave(10, 0.1) - 9) < 1e-9);
  assert.equal(plowNearLeftEdge(30, 10), true);
  assert.equal(plowNearLeftEdge(80, 10), false);
  assert.ok(stepWaveMass(10, 4, 0.1) <= 32);
  assert.equal(WATERFALL_BURST, 12);

  assert.ok(Math.abs(santaDropChance(1) - 0.98) < 1e-12);
  assert.ok(Math.abs(santaDropChance(2) - (0.5 + 0.48 * 0.74)) < 1e-12);
  assert.ok(santaDropChance(80) < 0.51);
  assert.ok(santaDropChance(80) >= 0.5);
  assert.equal(giftImpactBounce(100).vyScale, 0.28);
  assert.equal(giftImpactBounce(100).vxScale, 0.45);
  assert.equal(giftImpactBounce(40).bounce, false);
  assert.equal(MAX_GIFTS, 72);
  assert.equal(MAX_GLINTS, 24);
  const glint = glintState(0.18);
  assert.ok(Math.abs(glint.scale - 1.15) < 1e-9);
  assert.equal(glintState(0.8), null);

  const gifts = new SnowEngine({ enabled: true, autoClear: false });
  gifts.resize(500, 320);
  for (let i = 0; i < 90; i++) {
    gifts.gifts.push({ x: 1, y: 1, vx: 0, vy: 0, age: 0, landed: true, bounces: 1, variant: i % 4 });
  }
  gifts.step(0.016);
  assert.ok(gifts.gifts.length <= MAX_GIFTS);
  assert.equal(gifts.trigger("nope"), false);
  assert.equal(new SnowEngine().trigger("plow_now"), false);
});

test("fullscreen pauses the world and battery saver caps flakes at 140 and 30fps", () => {
  assert.equal(frameIntervalMs(false), 1000 / 60);
  assert.equal(frameIntervalMs(true), 1000 / 30);
  assert.equal(shouldSkipFrame(10, true), true);
  assert.equal(shouldSkipFrame(34, true), false);
  assert.equal(shouldSkipFrame(20, false), false);

  const paused = new SnowEngine({ enabled: true, targetFlakes: 80, autoClear: false, avoidFullscreen: true });
  paused.resize(640, 400);
  paused.step(0.05);
  assert.ok(paused.flakes.length > 0);
  const y = paused.flakes[0].y;
  const count = paused.flakes.length;
  paused.setEnvironment({ fullscreenActive: true });
  paused.step(0.5);
  assert.equal(paused.paused, true);
  assert.equal(paused.config.interactiveMode, false);
  assert.equal(paused.flakes.length, count);
  assert.equal(paused.flakes[0].y, y);

  const saver = new SnowEngine({ enabled: true, targetFlakes: 340, saveBattery: true, autoClear: false });
  saver.resize(720, 420);
  for (let i = 0; i < 16; i++) saver.step(0.016);
  assert.ok(saver.flakes.length <= 140);
  assert.ok(saver.flakes.length >= 140);

  const config = clampSnowConfig({
    targetFlakes: 99999,
    windBias: Number.NaN,
    driftDepth: -4,
    audioVolume: Number.POSITIVE_INFINITY,
    garlandPreset: 8.2,
    plowStyle: -2,
    flakeSizeScale: 9,
    reindeerIntervalSec: 8,
    interactiveMode: true,
    enabled: true,
  });
  assert.equal(config.targetFlakes, 950);
  assert.equal(config.windBias, 0);
  assert.equal(config.driftDepth, 10);
  assert.equal(config.audioVolume, 0.45);
  assert.equal(config.garlandPreset, 3);
  assert.equal(config.plowStyle, 0);
  assert.equal(config.flakeSizeScale, 1.65);
  assert.equal(config.reindeerIntervalSec, 60);
  assert.equal(config.interactiveMode, true);
  assert.equal(config.enabled, true);
  assert.equal(DEFAULT_SNOW_CONFIG.enabled, false);
  assert.equal(DEFAULT_SNOW_CONFIG.audioEnabled, false);
  assert.equal(DEFAULT_SNOW_CONFIG.interactiveMode, false);
  assert.equal(clampSnowConfig(config, { persist: true }).interactiveMode, false);

  const session = new SnowEngine({ enabled: false, interactiveMode: true });
  session.setConfig({ enabled: true, interactiveMode: true });
  assert.equal(session.config.enabled, true);
  assert.equal(session.config.interactiveMode, false);
  session.setConfig({ interactiveMode: true });
  assert.equal(session.config.interactiveMode, true);
});

function clampish(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}
