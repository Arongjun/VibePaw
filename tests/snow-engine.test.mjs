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
  WORKSHOP_RADII,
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
  assert.ok(rebuild.windows[0].pile.total() > 0, "width resize resamples the bank");
  assert.equal(rebuild.clumps.length, 0, "resize no longer throws all the old snow");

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
  // Proximity can suggest a snap, but only a release creates a real joint.
  assert.equal(formSnowmanIfStacked([base, mid, head]), null);
  mid.on = base;
  head.on = mid;
  base.surfaceId = mid.surfaceId = "ground";
  head.surfaceId = "window:other";
  assert.equal(formSnowmanIfStacked([base, mid, head]), null);
  head.surfaceId = "ground";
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
  assert.equal(eng.pointerMove(150, 598), null);
  eng.setConfig({ interactiveMode: true });
  assert.equal(eng.pointerDown(80, 598).kind, "roll");
  const ball = eng.pointerMove(150, 598);
  eng.pointerUp(150, 598);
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

// ---------------------------------------------------------------------------
// Track B rebuild: prefill, behind-window flakes, swept settling, zOrder clipping,
// garland diffing, Dock migration, cascades, plows, sleigh, interaction, renderer loop.
// ---------------------------------------------------------------------------

import {
  FRONT_FLAKE_SHARE,
  SNOW_ACTIONS,
  crossesSurface,
  flightFacing,
  legSwing,
  normalizeRects,
  occludedAt,
  pickOpenColumn,
  popScale,
  auroraState,
  snowmanCenters,
  spawnFlake,
  mulberry32,
  plowWaveHeight,
} from "../src/snow-engine.js";
import {
  SnowRenderer,
  SpriteAtlas,
  buildPilePaths,
  createCanvasSizer,
  createFrameGate,
  createHoverReporter,
  createSnowCanvasSizer,
  createSnowLoop,
  createSnowPointerController,
  createDockStrokePlayer,
  drawBulb,
  drawSleighTeam,
  drawSnowman,
} from "../src/snow-overlay.js";

const STACK = [
  { id: 3, x: 300, y: 100, w: 400, h: 300, zOrder: 0 },
  { id: 2, x: 500, y: 140, w: 400, h: 300, zOrder: 1 },
  { id: 1, x: 100, y: 200, w: 500, h: 300, zOrder: 2 },
];

function stackEngine(extra = {}) {
  const eng = new SnowEngine({ enabled: true, autoClear: false, ...extra });
  eng.resize(1200, 800);
  eng.syncSurfaces({
    tsMs: 1000,
    screenW: 1200,
    screenH: 800,
    workAreaTop: 28,
    windows: STACK,
    occluders: [],
    dock: { x: 300, y: 730, w: 600, h: 64, side: "bottom", bottomGap: 6, cornerRadius: 16 },
  });
  return eng;
}

test("first frame is already full of snow and ~12.6% of flakes drift in front of windows", () => {
  const eng = new SnowEngine({ enabled: true, targetFlakes: 340, autoClear: false });
  eng.resize(1440, 900);
  eng.step(1 / 60);
  assert.equal(eng.flakes.length, 340, "pre-seeded to the full target on frame one");
  assert.ok(eng.flakes.filter((f) => f.y > 450).length > 100, "spread over the whole screen");
  assert.ok(Math.abs(FRONT_FLAKE_SHARE - 0.126) < 1e-12);
  const rng = mulberry32(42);
  let front = 0;
  for (let i = 0; i < 20000; i++) if (spawnFlake(rng, 100, 100).inFront) front += 1;
  assert.ok(Math.abs(front / 20000 - 0.126) < 0.012, `front share ${front / 20000}`);
  const stack = stackEngine({ targetFlakes: 600 });
  stack.step(1 / 60);
  const before = stack.frontShare();
  for (let i = 0; i < 600; i++) stack.step(1 / 30);
  assert.ok(Math.abs(stack.frontShare() - before) < 1e-9, "recycling keeps the front/back mix");
  assert.ok(stack.stats.hiddenBehind > 0, "back flakes vanish behind windows");
});

test("back flakes vanish inside any window, front flakes pass in front of it", () => {
  const eng = stackEngine({ targetFlakes: 40 });
  eng.step(1 / 60);
  const back = eng.flakes.find((f) => !f.inFront);
  back.x = 400;
  back.y = 250;
  back.prevY = 250;
  const front = eng.flakes.find((f) => f.inFront) || Object.assign(eng.flakes[1], { inFront: true, layer: 0 });
  front.x = 420;
  front.y = 250;
  front.prevY = 250;
  eng.step(1 / 120);
  assert.ok(back.y < 0, "back flake recycled to the top once inside a window");
  assert.ok(front.y > 250 && front.y < 260, "front flake keeps drifting over the window");
});

test("snow only settles on a strict swept crossing — no 14px hover-vanish", () => {
  assert.equal(crossesSurface(99, 101, 100), true);
  assert.equal(crossesSurface(100, 100, 100), false);
  assert.equal(crossesSurface(101, 103, 100), false);
  const eng = stackEngine({ targetFlakes: 40 });
  eng.step(1 / 60);
  const top = eng.windows.find((w) => w.id === 3);
  const f = eng.flakes.find((fl) => !fl.inFront);
  f.x = 450;
  f.y = top.topY - 14;
  f.speed = 40;
  f.swayAmp = 0;
  f.pvx = 0;
  const total0 = top.pile.total();
  eng.step(1 / 240);
  assert.ok(f.y > top.topY - 14 && f.y < top.topY, "still falling 14px above the snow line");
  assert.equal(top.pile.total(), total0);
  let crossed = false;
  for (let i = 0; i < 60 && !crossed; i++) {
    const prev = f.y;
    eng.step(1 / 60);
    crossed = f.y < prev;
  }
  assert.ok(crossed, "recycled exactly when it crossed the surface");
  assert.ok(top.pile.total() > total0, "and its snow was added to the pile");
});

test("unified zOrder: front windows clip back window snow, legacy payloads stay compatible", () => {
  const rects = normalizeRects(STACK, [{ x: 0, y: 0, w: 50, h: 50, zOrder: 9 }]);
  assert.deepEqual(rects.map((r) => r.zOrder), [0, 1, 2, 9]);
  assert.equal(occludedAt(rects, 600, 141, 1), true, "C covers B's top edge");
  assert.equal(occludedAt(rects, 600, 101, 0), false, "nothing in front of C");
  assert.equal(occludedAt(rects, 600, 141, 0), false, "B never occludes C");
  const legacy = normalizeRects([{ id: 1, x: 0, y: 0, w: 10, h: 10 }, { id: 2, x: 0, y: 0, w: 10, h: 10 }], [{ x: 0, y: 0, w: 5, h: 5, zOrder: 0 }]);
  assert.deepEqual(legacy.map((r) => r.zOrder), [-1, 0, 1], "legacy occluders stay front-most, windows keep enumeration order");
  const eng = stackEngine();
  const b = eng.windows.find((w) => w.id === 2);
  const c = eng.windows.find((w) => w.id === 3);
  let covered = 0;
  for (let i = 0; i < b.pile.n; i++) {
    const x = b.x + b.inset + (i + 0.5) * COL_W;
    if (x >= 300 && x <= 700) {
      covered += 1;
      assert.equal(b.pile.occ[i], 1);
    } else assert.equal(b.pile.occ[i], 0);
  }
  assert.ok(covered > 20);
  assert.equal(c.pile.occ.reduce((a, v) => a + v, 0), 0, "front window is never clipped by back ones");
  assert.equal(eng.isOccluded(600, 141, eng.surfaceZ(b)), true);
  assert.equal(eng.isOccluded(600, 760, eng.surfaceZ(eng.dock)), false, "Dock sits above every app window");
  assert.ok(eng.frontRects(eng.surfaceZ(b)).every((r) => r.zOrder < 1));
  assert.deepEqual(eng.garlands.map(g => g.key), ["top"]);
  eng.setConfig({ windowGarlands: true });
  assert.ok(eng.garlands.some((g) => g.key === "w:2"), "partly covered window still gets its lights (clipped at render)");
});

test("garlands diff by window id: heartbeats never reset swinging bulbs, small moves translate", () => {
  const eng = stackEngine({ windowGarlands: true });
  const g = eng.garlands.find((item) => item.key === "w:3");
  const bulb = g.bulbs[2];
  bulb.boost = 0.8;
  bulb.swingStart = 1.5;
  eng.syncSurfaces({ tsMs: 1500, screenW: 1200, screenH: 800, workAreaTop: 28, windows: STACK, occluders: [], dock: null });
  const again = eng.garlands.find((item) => item.key === "w:3");
  assert.equal(again, g);
  assert.equal(again.bulbs[2], bulb);
  assert.equal(bulb.boost, 0.8);
  assert.equal(bulb.swingStart, 1.5);
  const x0 = bulb.x;
  eng.syncSurfaces({ tsMs: 2000, screenW: 1200, screenH: 800, windows: STACK.map((w) => (w.id === 3 ? { ...w, x: w.x + 2, w: w.w + 2 } : w)), occluders: [] });
  assert.equal(eng.garlands.find((item) => item.key === "w:3").bulbs[2], bulb);
  assert.ok(Math.abs(bulb.x - (x0 + 2)) < 1e-9);
  eng.setConfig({ garlandsEnabled: false });
  assert.equal(eng.bulbs.length, 0, "turning garlands off applies immediately");
});

test("Dock: wire side, bottomGap and cornerRadius feed the raw geometry without extra insets", () => {
  const eng = stackEngine();
  assert.equal(eng.dock.inset, 0);
  assert.equal(eng.dock.bottomGap, 6);
  assert.equal(eng.dock.cornerRadius, 16);
  eng.dock.pile.add(50, 6);
  const total = eng.dock.pile.total();
  eng.syncSurfaces({ tsMs: 1100, screenW: 1200, screenH: 800, windows: STACK, dock: { x: 296, y: 730, w: 608, h: 64, side: "bottom", bottomGap: 6, cornerRadius: 0 } });
  assert.ok(eng.dock.pile.total() > total * 0.8, "Dock magnification keeps the snow");
  assert.equal(eng.dock.cornerRadius, 0, "Windows taskbar stays square");
  const groundCol = Math.floor(600 / COL_W);
  assert.equal(eng.ground.pile.gap[groundCol], 0, "clearance is not a second shelf");
  eng.ground.pile.add(groundCol, 40);
  assert.equal(eng.ground.pile.h[groundCol], 0);
  eng.syncSurfaces({ tsMs: 1200, windows: STACK, dock: { x: 0, y: 180, w: 64, h: 550, side: "left", bottomGap: 70, cornerRadius: 16 } });
  assert.equal(eng.dock, null, "side Dock is not treated as a bottom shelf");
});

test("Mac Dock snow follows both shoulders; a flake can land lower without granting a click", () => {
  for (const saveBattery of [true, false]) {
    for (const [dpr, x, w, h] of [[2, 139, 1191, 81], [1, 401, 640, 42], [1.75, 94.5, 565.75, 56.25]]) {
      const e = new SnowEngine({ enabled: true, saveBattery, christmasTreesEnabled: false,
        snowballsEnabled: true, interactiveMode: true });
      const dock = { x, y: 950 - h, w, h, side: "bottom", cornerRadius: 16 };
      const sync = (tsMs, patch = {}) => e.syncSurfaces({ tsMs, screenW: 1470, screenH: 956,
        scaleFactor: dpr, dock: { ...dock, ...patch } });
      sync(1000);
      const { pile: p, contactRadius: r } = e.dock;
      const { supportLo: left, supportHi: end } = p;
      assert.ok(r > 0 && r <= h / 2);
      assert.ok(left > 0 && end < p.n);
      assert.equal(r, h / 3, "the unmeasured profile and its cutout use the conservative end");
      assert.ok(p.powderLo < left, "powder can move beyond the bank");
      const maxR = h / 2;
      const dx = Math.max(0, maxR - left * p.pitch);
      assert.ok(maxR - Math.sqrt(maxR * maxR - dx * dx) <= 0.5);
      assert.equal(p.capAt(left), p.capAt(end - 1));
      for (const i of [p.powderLo, p.n - 1 - p.powderLo]) {
        const u = (i + 0.5) * p.pitch, edge = Math.min(u, w - u);
        const sag = r - Math.sqrt(r * r - (r - edge) ** 2);
        assert.ok(sag > 0.1 && Math.abs(p.baseY[i] - sag) < 1e-4);
        const y = dock.y + sag;
        assert.equal(e._sweep(x + u, dock.y - 2, y - 0.1, true, null, null), null);
        assert.equal(e._sweep(x + u, y - 0.1, y + 0.1, true, null, null), null, "no stationary object");
        const hit = e._sweep(x + u, y - 0.1, y + 0.1, true, null, null, true);
        assert.equal(hit?.surface, e.dock);
        assert.ok(Math.abs(hit.y - y) < 1e-4);
        assert.equal(e.blocksInteractionAt(x + u, y - 0.05), true);
        assert.equal(e.hitTest(x + u, y - 0.05), null);
      }
      for (let i = 0; i < p.n; i++) p.add(i, 50);
      p.relax();
      for (let i = 0; i < p.n; i++) {
        const solid = i >= left && i < end;
        assert.equal(p.h[i] > 0, solid);
        assert.equal(p.capAt(i) > 0, solid);
        assert.equal(!!p.occ[i], !solid);
      }
      assert.ok(p.h[left] < p.h[left + 1] && p.h[end - 1] < p.h[end - 2]);
      const body = [];
      buildPilePaths(p, { body: recordingCtx(body) });
      assert.deepEqual(body[0], ["moveTo", left * p.pitch, 0]);
      assert.equal(e.hitTest(x + 1, dock.y - 1), null);
      assert.equal(e.hitTest(x + w / 2, dock.y - 2)?.kind, "roll");
      assert.equal(e.blocksInteractionAt(x + w / 2, 955), true);
      sync(1100, { x: x + 1 });
      assert.equal(e.dock.pile, p, "translation keeps the cached profile");
      sync(1200, { h: h + 18, y: dock.y - 18 });
      assert.notEqual(e.dock.pile, p);
      assert.ok(e.dock.contactRadius > r && e.dock.pile.total() > p.total() * 0.8);
      sync(1300, { cornerRadius: 0 });
      assert.ok(e.dock.pile.capAt(0) > 0, "explicit square ends invalidate the old profile");
    }
  }
});

test("a full curved lip sheds the actual arriving flake; no extra burst budget or resting click", () => {
  for (const [platform, kind, radius] of [["macos", "dock", 34], ["macos", "window", 18], ["windows", "window", 8]]) {
    for (const dir of [-1, 1]) {
      const e = new SnowEngine({ enabled: true, saveBattery: true, christmasTreesEnabled: false });
      e.setPlatform(platform);
      const shelf = { x: 120, y: kind === "dock" ? 510 : 180, w: 480, h: 80, cornerRadius: radius };
      e.syncSurfaces({ screenW: 760, screenH: 600, scaleFactor: 2, tsMs: 1000,
        windows: kind === "window" ? [{ ...shelf, id: "arc", zOrder: 0 }] : [],
        dock: kind === "dock" ? { ...shelf, side: "bottom" } : null });
      const surface = kind === "dock" ? e.dock : e.windows[0];
      const p = surface.pile, i = dir < 0 ? p.supportLo : p.supportHi - 1;
      p.h[i] = p.capAt(i);
      const y = shelf.y + p.baseY[i] - p.h[i];
      const x = shelf.x + surface.inset + (i + 0.5) * p.pitch;
      const f = spawnFlake(mulberry32(42), 760, 600, { x, y: y - 0.01 });
      Object.assign(f, { speed: 85, windFactor: 0, swayAmp: 0, inFront: false });
      e.flakes.push(f);
      const env = { ...e._flakeEnv(), front: false, fallSpeed: 1, gust: 0 };
      e._stepFlakes(1 / 60, env);
      assert.equal(e.stats.settled, 0);
      assert.ok(dir * f.pvx > 0 && Math.abs(f.y - y) < 0.01);
      for (let frame = 0; frame < 7; frame++) e._stepFlakes(1 / 60, env);
      assert.ok(dir * (f.x - x) > 10 && f.y > y + 5);
      assert.equal(p.h[i], p.capAt(i));
      assert.equal(e.flakes.length, 1);
      assert.equal(e.clumps.length, 0);
      assert.equal(e.flakes[0], f);
      Object.assign(f, { x, y: y - 0.01, pvx: 0 });
      e._stepFlakes(1 / 60, { ...env, reducedMotion: true });
      assert.equal(e.stats.settled, 1, "reduce motion skips the outward kick");
      assert.equal(f.pvx, 0);
    }
  }
});

test("estimated Dock: transient snow slides down each shoulder and leaves no stationary line", () => {
  for (const dir of [-1, 1]) {
    const e = new SnowEngine({ enabled: true, saveBattery: true, christmasTreesEnabled: false });
    const dock = { x: 139, y: 875, w: 1191, h: 81, side: "bottom", cornerRadius: 16 };
    e.syncSurfaces({ screenW: 1470, screenH: 956, scaleFactor: 2, dock });
    const x = dir < 0 ? dock.x + 30 : dock.x + dock.w - 30;
    const f = spawnFlake(mulberry32(42), 1470, 956, { x, y: dock.y - 0.1 });
    Object.assign(f, { speed: 85, windFactor: 0, swayAmp: 0, inFront: false });
    e.flakes.push(f);
    const env = { ...e._flakeEnv(), front: false, fallSpeed: 1, gust: 0 };
    e._stepFlakes(1 / 60, env);
    assert.ok(dir * f.pvx > 0 && f.y === dock.y);
    let followed = false;
    for (let frame = 0; frame < 50; frame++) {
      e._stepFlakes(1 / 60, env);
      if (f.y > dock.y + 1 && f.y < dock.y + 8 && Math.abs(f.x - x) < 23) followed = true;
    }
    assert.ok(followed && dir * (f.x - x) > 30 && f.y > dock.y + 10);
    assert.equal(e.stats.settled, 0);
    assert.equal(e.dock.pile.total(), 0);
    assert.equal(e.flakes[0], f);
    assert.equal(e.clumps.length, 0);
    Object.assign(f, { x, y: dock.y - 0.1, pvx: 0 });
    e._stepFlakes(1 / 60, { ...env, reducedMotion: true });
    assert.equal(f.pvx, 0, "no outward kick in reduced motion");
    assert.equal(e.dock.pile.total(), 0);
  }
});

test("the shared Dock mask admits only the upper two arcs; input and central ground stay rectangular", () => {
  const e = new SnowEngine({ enabled: true, christmasTreesEnabled: false, garlandsEnabled: false });
  const log = [], renderer = new SnowRenderer(recordingCtx(log), e, { atlas: {} });
  const dock = { x: 90.1, y: 674.25, w: 584.1, h: 80, side: "bottom", cornerRadius: 34 };
  for (const [platform, snowOnDock, open] of [["macos", true, true], ["macos", false, false], ["windows", true, false]]) {
    e.setPlatform(platform);
    e.setConfig({ snowOnDock });
    e.syncSurfaces({ screenW: 800, screenH: 760, scaleFactor: 2, dock });
    log.length = 0;
    renderer.draw();
    const arcs = log.slice(0, log.findIndex(op => op[0] === "clip")).filter(op => op[0] === "arc");
    assert.equal(arcs.length, open ? 2 : 0);
    if (open) {
      assert.equal(arcs[0][1], dock.x + 34);
      assert.equal(arcs[1][1], dock.x + dock.w - 34);
      assert.ok(arcs.every(op => op[2] === dock.y + 34 && op[3] === 34));
    }
    assert.equal(e.blocksInteractionAt(dock.x + 12, dock.y + 2), true);
    const lower = e.ground.pile.gap[Math.floor((dock.x + 12) / COL_W)];
    assert.equal(lower > 0, open);
    assert.equal(e.ground.pile.gap[Math.floor((dock.x + dock.w / 2) / COL_W)], 0);
  }
});

test("only a bottom Mac Dock splits the paint into adjacent device-pixel tiles", () => {
  const dock = { x: 90.1, y: 674.25, w: 584.1, h: 80, side: "bottom", cornerRadius: 34 };
  const run = (platform, side, on, dpr) => {
    const log = [], atlas = { softFlake: {}, clump: {} };
    const e = new SnowEngine({ enabled: true, snowOnDock: on, christmasTreesEnabled: false, garlandsEnabled: false });
    e.setPlatform(platform);
    e.syncSurfaces({ screenW: 800, screenH: 760, scaleFactor: dpr, dock: { ...dock, side }, workAreaTop: 27 });
    const r = new SnowRenderer(recordingCtx(log), e, { atlas, dpr });
    const y = Math.floor((dock.y - 16) * dpr) / dpr;
    // One flake far above the Dock, another straddling the seam.
    e.flakes = [40, y].map(py => ({ x: 270, y: py, layer: 0, visual: 8, drawAlpha: 1 }));
    e.clumps = [{ x: 250, y: y + 1, size: 6 }];
    r.draw();
    const split = platform === "macos" && side === "bottom" && on;
    const clips = log.filter(op => op[0] === "clip");
    assert.equal(clips.length, split ? 2 : 1);
    assert.equal(log.filter(op => op[0] === "clearRect").length, 1);
    assert.equal(log.filter(op => op[0] === "save").length, log.filter(op => op[0] === "restore").length);
    assert.equal(log.filter(op => op[0] === "drawImage" && op[1] === atlas.softFlake).length, split ? 3 : 2);
    assert.equal(log.filter(op => op[0] === "drawImage" && op[1] === atlas.clump).length, split ? 2 : 1);
    if (split) {
      assert.deepEqual(clips, [["clip", "evenodd"], ["clip"]]);
      const tiles = log.filter(op => op[0] === "rect" && op[1] === 0 && op[3] === 800);
      assert.deepEqual(tiles, [["rect", 0, y, 800, 760 - y], ["rect", 0, 27, 800, y - 27]]);
      assert.equal(log.filter(op => op[0] === "arc").length, 2);
    }
  };
  for (const dpr of [1, 1.5, 2, 2.5]) run("macos", "bottom", true, dpr);
  for (const side of ["left", "right"]) run("macos", side, true, 2);
  run("macos", "bottom", false, 2);
  run("windows", "bottom", true, 2);
});

test("an unknown Dock profile clips shade against the same shallow arc, never inventing a display-edge curve", () => {
  const e = new SnowEngine({ enabled: true, christmasTreesEnabled: false, garlandsEnabled: false });
  const log = [], renderer = new SnowRenderer(recordingCtx(log), e, { atlas: {} });
  for (const [x, w, n] of [[139, 1191, 2], [0, 1470, 2], [-50, 880, 1], [800, 880, 1], [-100, 1650, 0]]) {
    const dock = { x, y: 875, w, h: 81, side: "bottom", cornerRadius: 16 };
    e.syncSurfaces({ screenW: 1470, screenH: 956, scaleFactor: 2, dock });
    log.length = 0;
    renderer.draw();
    const arcs = log.slice(0, log.findIndex(op => op[0] === "clip")).filter(op => op[0] === "arc");
    assert.equal(arcs.length, n);
    assert.equal(e.dock.pile.cornerRadius, 27);
    for (const [, cx, cy, r] of arcs) {
      assert.equal(r, e.dock.pile.cornerRadius);
      assert.ok(cx === x + r || cx === x + w - r);
      assert.equal(cy, dock.y + r);
    }
  }
});

test("Dock support never changes the physical cutout, side docks, or square Windows taskbar", () => {
  const e = new SnowEngine({ enabled: true, christmasTreesEnabled: true, christmasTreePlacement: 0 });
  let t = 10;
  const sync = (patch = {}) => e.syncSurfaces({ tsMs: ++t, screenW: 1000, screenH: 680,
    dock: { x: 260, y: 610, w: 480, h: 64, side: "bottom", cornerRadius: 16, ...patch } });
  sync();
  assert.equal(e.trees.filter(tree => tree.surfaceId === "dock").length, 2);
  assert.ok(e.trees.every(tree => tree.x > 292 && tree.x < 708));
  e.setConfig({ snowOnDock: false });
  assert.equal(e.dock, null);
  assert.equal(e.blocksInteractionAt(261, 678), true);
  e.setConfig({ snowOnDock: true });
  assert.equal(e.dock.pile.capAt(0), 0);
  sync({ w: 40 });
  assert.equal(e.dock, null, "a pill with no flat contact cannot hold a ridge");
  assert.equal(e.blocksInteractionAt(265, 678), true);
  for (const side of ["left", "right"]) {
    const x = side === "left" ? 5 : 931;
    sync({ side, x, y: 100, w: 64, h: 420 });
    assert.equal(e.dock, null);
    assert.equal(e.blocksInteractionAt(side === "left" ? 1 : 999, 120), true);
  }
  e.setPlatform("windows");
  sync({ x: 0, w: 1000 });
  assert.ok(e.dock.pile.capAt(0) > 0 && e.dock.pile.capAt(e.dock.pile.n - 1) > 0);
});

test("canonical SnowTale actions execute even though Rust forwards the spelling unchanged", () => {
  const eng = stackEngine();
  const win = eng.windows[0];
  win.pile.add(20, 6);
  assert.equal(eng.trigger("shake"), true);
  assert.ok(eng.clumps.length > 0, "shake dislodges window snow");
  const clumps = eng.clumps.length;
  assert.equal(eng.trigger("blizzard"), true);
  assert.ok(eng.clumps.length > clumps, "blizzard adds snow");
  assert.equal(eng.trigger("add_tree"), true);
  assert.equal(eng.trigger("remove_tree"), true);
  assert.equal(eng.trigger("spawn_snowman"), true);
  assert.equal(eng.balls.filter((ball) => ball.snowmanId).length, 3);
  assert.equal(eng.trigger("spawn_plow"), true);
  assert.ok(eng.plows.length > 0);
  assert.equal(eng.trigger("spawn_santa"), true);
  assert.equal(eng.flight.withSanta, true);
  assert.equal(eng.trigger("reset_snow"), true);
  assert.equal(eng.balls.length + eng.clumps.length + win.pile.total(), 0);
});

test("window snow avalanches onto the window, Dock or ground below", () => {
  const eng = stackEngine({ targetFlakes: 40 });
  const a = eng.windows.find((w) => w.id === 1);
  const c = eng.windows.find((w) => w.id === 3);
  for (let i = 0; i < c.pile.n; i++) c.pile.h[i] = Math.min(c.pile.caps[i], 10);
  const lower = () => a.pile.total() + eng.ground.pile.total() + eng.dock.pile.total();
  const before = lower();
  eng._burstPile(c, 0, 0);
  assert.ok(eng.clumps.length > 0);
  for (let i = 0; i < 120; i++) eng.step(1 / 60);
  assert.ok(lower() > before + 5, "clumps re-settled on lower surfaces");
});

test("snowman proportions, open-column placement and spring pop", () => {
  const [yb, ym, yh] = snowmanCenters(100, [22, 16, 11.5]);
  assert.equal(yb, 78);
  assert.ok(Math.abs(yb - ym - (22 + 0.82 * 16)) < 1e-9);
  assert.ok(Math.abs(ym - yh - (16 + 0.82 * 11.5)) < 1e-9);
  assert.equal(popScale(-0.1), 0);
  assert.ok(Math.abs(popScale(0.16) - 1.08) < 1e-9);
  assert.equal(popScale(1), 1);
  const x = pickOpenColumn({ x: 0, w: 400 }, 10, [200], () => 0);
  assert.ok(Math.abs(x - 200) > 120, "far from the existing snowman");
  const eng = stackEngine();
  eng.config.snowballsEnabled = true;
  eng.trigger("build_snowman");
  eng.trigger("build_snowman");
  const bases = eng.balls.filter((b) => b.snowmanId && !b.on);
  assert.equal(bases.length, 2);
  assert.ok(Math.abs(bases[0].x - bases[1].x) > 30, "two snowmen do not overlap");
  const parts = eng.balls.filter((b) => b.snowmanId === bases[0].snowmanId).sort((p, q) => q.y - p.y);
  assert.ok(Math.abs(parts[0].y - parts[1].y - (parts[0].r + parts[1].r * 0.82)) < 1e-9);
});

test("plows sweep every surface with spinning wheels, a growing wave, spray and a cliff-edge tumble", () => {
  assert.ok(plowWaveHeight(20) > plowWaveHeight(0));
  const eng = stackEngine({ targetFlakes: 40 });
  for (const s of [eng.ground, eng.dock, ...eng.windows]) for (let i = 0; i < s.pile.n; i++) if (!s.pile.occ[i]) s.pile.h[i] = Math.min(s.pile.capAt(i), 6);
  eng.trigger("plow_now");
  const kinds = eng.plows.map((p) => p.kind).sort();
  assert.ok(kinds.includes("ground") && kinds.includes("dock") && kinds.includes("window"), kinds.join(","));
  assert.equal(eng.plows.find((p) => p.kind === "dock").scale, 0.78);
  assert.equal(eng.plows.find((p) => p.kind === "window").scale, 0.65);
  for (let i = 0; i < 40; i++) eng.step(1 / 60);
  const ground = eng.plows.find((p) => p.kind === "ground");
  assert.ok(ground.waveMass > 0, "waveMass feeds the push wave");
  assert.ok(ground.wheelRot !== 0, "wheels roll");
  assert.ok(eng.sprays.length > 0, "snow spray");
  eng.setConfig({ plowStyle: 2 });
  assert.ok(eng.plows.every((p) => p.style === 2), "livery change recolours plows on screen");
  let tipped = false;
  let clumps = 0;
  for (let i = 0; i < 600 && eng.plows.length; i++) {
    eng.step(1 / 60);
    if (eng.plows.some((p) => p.kind !== "ground" && p.tip != null)) {
      tipped = true;
      clumps = Math.max(clumps, eng.clumps.length);
    }
  }
  assert.ok(tipped, "window/Dock plow tips over the edge");
  assert.ok(clumps > 0, "waterfall of snow at the edge");
});

test("sleigh faces its direction, legs gallop over time, and santaWithReindeer is respected", () => {
  assert.equal(flightFacing(1), 1);
  assert.equal(flightFacing(-1), -1);
  assert.notEqual(legSwing(0, 0), legSwing(0.08, 0));
  assert.ok(Math.abs(legSwing(0.1, 1, 0) + legSwing(0.1, 1, 1)) < 1e-9, "front/back pairs alternate");
  const eng = stackEngine({ santaWithReindeer: false });
  eng.trigger("reindeer_now");
  assert.equal(eng.flight.withSanta, false);
  assert.equal(eng.flight.reindeer, 2);
  for (let i = 0; i < 30; i++) eng.step(1 / 60);
  assert.ok(eng.trail.length > 0, "stardust trail");
  eng.setConfig({ santaWithReindeer: true });
  eng.flight = null;
  eng.trigger("reindeer_now");
  assert.equal(eng.flight.reindeer, 4);
  const st = auroraState(0.425);
  assert.ok(st.radius > 16 && st.radius < 88 && st.alpha < 0.88);
  assert.equal(auroraState(1), null);
});

test("pointer interaction: drag a ball onto a stack to build a snowman, click gifts, triple-tap trees", () => {
  assert.ok(SNOW_ACTIONS.includes("add_tree") && SNOW_ACTIONS.includes("remove_tree"));
  assert.equal(DEFAULT_SNOW_CONFIG.hideFromScreenCapture, false);
  const eng = stackEngine({ snowballsEnabled: true, christmasTreePlacement: 1, interactiveMode: true });
  // This exercise uses the ground, not the reserved Dock footprint.
  eng.syncSurfaces({ tsMs: 1100, windows: STACK, dock: null });
  const g = eng.ground;
  const mk = (x, r) => {
    const ball = { x, y: g.topY - r, r, rot: 0, vx: 0, vy: 0, resting: true, surfaceId: "ground", surfaceKind: "ground", on: null, pop: 1 };
    eng.balls.push(ball);
    return ball;
  };
  const base = mk(500, 18);
  const mid = mk(560, 13);
  const head = mk(620, 9);
  assert.equal(eng.hitTest(560, mid.y).kind, "ball");
  eng.pointerDown(560, mid.y);
  assert.equal(eng.dragging, true);
  eng.pointerMove(530, 700);
  eng.pointerMove(500, base.y - base.r - 14);
  eng.pointerUp(500, base.y - base.r - 14);
  assert.equal(mid.on, base);
  eng.pointerDown(620, head.y);
  // A quick drop can skip the last pointermove. Mouse-up is authoritative.
  eng.pointerMove(593, mid.y - mid.r - 10);
  eng.pointerUp(500, mid.y - mid.r - 10);
  assert.ok(base.snowmanId && base.snowmanId === mid.snowmanId && mid.snowmanId === head.snowmanId, "three stacked balls become a snowman");
  eng.pointerDown(500, base.y);
  eng.pointerMove(700, base.y);
  assert.equal(mid.x, base.x, "whole snowman moves with its base");
  eng.pointerUp(700, base.y);
  const gift = eng._newGift(300, g.topY, 0, 0, 1);
  gift.landed = true;
  gift.surfaceId = "ground";
  gift.lx = 300;
  eng.gifts.push(gift);
  eng.step(1 / 60);
  assert.equal(eng.pointerDown(300, gift.y - 6).kind, "gift");
  assert.equal(gift.opened, 0);
  assert.ok(eng.sparks.some((p) => p.kind === "heart"));
  const tree = eng.trees[0];
  for (let i = 0; i < 3; i++) {
    eng.pointerDown(tree.x, tree.y - 40);
    eng.pointerUp(tree.x, tree.y - 40);
  }
  assert.ok(eng.auroras.length > 0, "three taps light the aurora");
  const n = eng.trees.length;
  eng.trigger("add_tree");
  assert.equal(eng.trees.length, n + 1);
  eng.trigger("remove_tree");
  for (let i = 0; i < 60; i++) eng.step(1 / 60);
  assert.equal(eng.trees.length, n);
});

// ---------- renderer / loop (fake 2D context) ----------

function recordingCtx(log) {
  const state = { canvas: { width: 2400, height: 1600 } };
  const handler = {
    get(target, prop) {
      if (prop in state) return state[prop];
      if (prop === "createRadialGradient" || prop === "createLinearGradient") {
        return (...args) => {
          log.push([prop, ...args]);
          return { addColorStop() {} };
        };
      }
      return (...args) => {
        log.push([prop, ...args]);
      };
    },
    set(target, prop, value) {
      log.push(["set:" + String(prop), value]);
      state[prop] = value;
      return true;
    },
  };
  return new Proxy({}, handler);
}

function fakeCanvasFactory(w, h) {
  const log = [];
  return { width: w, height: h, operations: log, getContext: () => recordingCtx(log) };
}

globalThis.Path2D ??= class {
  moveTo() {}
  lineTo() {}
  quadraticCurveTo() {}
  closePath() {}
};

test("only sustained fullscreen avoidance sheds the canvas; resume redraws at the live scale", () => {
  const engine = new SnowEngine({ enabled: true, avoidFullscreen: true, saveBattery: true });
  engine.setPlatform("windows");
  engine.syncSurfaces({ screenW: 1536, screenH: 864, scaleFactor: 1.25 });
  const canvas = { width: 0, height: 0, style: {} };
  const sizer = createSnowCanvasSizer(canvas, { setTransform() {} }, engine, true);
  const frames = [];
  const renderer = {
    setView() {}, clear() {},
    draw() { frames.push([canvas.width, canvas.height]); },
  };
  const loop = createSnowLoop({
    engine, renderer, sizer,
    readSize: () => ({ w: 1536, h: 864, dpr: 1.25 }), raf: () => 1, now: () => 0,
  });
  loop.frame(0);
  assert.deepEqual(frames.at(-1), [1920, 1080]);
  engine.setEnvironment({ fullscreenActive: true });
  loop.frame(50);
  loop.frame(2990);
  assert.equal(canvas.width, 1920, "no churn during short app switches");
  engine.setEnvironment({ fullscreenActive: false });
  loop.frame(3000);
  assert.equal(sizer.state.canvasWidthWrites, 1);
  engine.setEnvironment({ fullscreenActive: true });
  loop.frame(3100);
  loop.frame(6010);
  assert.equal(canvas.width, 1920, "pause time does not accumulate across switches");
  loop.frame(6200);
  assert.equal(canvas.width, 0);
  engine.syncSurfaces({ screenW: 2560 / 1.75, screenH: 1600 / 1.75, scaleFactor: 1.75, fullscreenActive: true });
  for (let i = 0; i < 300; i++) loop.frame(6300 + i * 16);
  assert.equal(sizer.state.canvasWidthWrites, 2, "one release, no repeated allocations");
  assert.equal(frames.length, 2);
  engine.setEnvironment({ fullscreenActive: false });
  loop.frame(11200);
  assert.deepEqual(frames.at(-1), [2560, 1600], "restore in the first resumed frame");
  assert.equal(sizer.state.canvasWidthWrites, 3);
});

test("canvas backing store is written only when (w, h, dpr) changes", () => {
  const canvas = { width: 0, height: 0 };
  const ctx = { setTransform() {} };
  let resized = 0;
  const sizer = createCanvasSizer(canvas, ctx, () => { resized += 1; });
  sizer.sync(1440, 900, 2);
  const first = sizer.state.canvasWidthWrites;
  for (let i = 0; i < 600; i++) sizer.sync(1440, 900, 2);
  assert.equal(sizer.state.canvasWidthWrites - first, 0, "steady state: zero writes");
  assert.equal(resized, 1, "engine.resize only on real change");
  sizer.sync(1440, 900, 1);
  assert.equal(canvas.width, 1440);
  assert.equal(resized, 2);
});

test("175% Windows Channel geometry retains every window and taskbar pile through rounded DOM sizing", () => {
  const w = 1920 / 1.75;
  const h = 1080 / 1.75;
  const surfaces = {
    tsMs: 1500, screenW: w, screenH: h,
    windows: [{ ...STACK[0] }],
    dock: { x: 0, y: h - 40, w, h: 40, side: "bottom" },
  };
  for (const domFirst of [true, false]) {
    const engine = new SnowEngine();
    engine.setPlatform("windows");
    const canvas = { width: 0, height: 0 };
    const sizer = createSnowCanvasSizer(canvas, { setTransform() {} }, engine, true);
    if (domFirst) sizer.sync(1440, 900, 1);
    engine.syncSurfaces(surfaces);
    const windowPile = engine.windows[0].pile;
    const dockPile = engine.dock.pile;
    windowPile.h.fill(7);
    dockPile.h.fill(9);
    for (let frame = 0; frame < 60; frame++) {
      const rounded = frame % 2 === 0;
      sizer.sync(rounded ? Math.round(w) : w, rounded ? Math.round(h) : h, 1.75);
      assert.equal(engine.screenW, w);
      assert.equal(engine.screenH, h);
      assert.strictEqual(engine.windows[0].pile, windowPile);
      assert.strictEqual(engine.dock.pile, dockPile);
      assert.ok(windowPile.h.every(value => value === 7));
      assert.ok(dockPile.h.every(value => value === 9));
    }
    assert.deepEqual([canvas.width, canvas.height], [1920, 1080]);
    engine.syncSurfaces({ ...surfaces, tsMs: 2600, screenW: 1920, screenH: 1080,
      windows: [{ ...STACK[0], w: 650 }], dock: { ...surfaces.dock, w: 1920, y: 1040 } });
    assert.ok(engine.windows[0].pile.h.some(value => value > 0), "real DPI change remaps the same window pile");
    assert.ok(engine.dock.pile.h.some(value => value > 0), "real DPI change remaps the taskbar pile");
    assert.equal(engine.clumps.length, 0, "resizing the host is not a window avalanche");
  }
  const preview = new SnowEngine();
  createSnowCanvasSizer({ width: 0, height: 0 }, { setTransform() {} }, preview, false).sync(900, 600, 1);
  assert.deepEqual([preview.screenW, preview.screenH], [900, 600]);
});

test("taskbar and auto-hide strips release a snow drag without catching the next click", () => {
  for (const rect of [
    { x: 0, y: 0, w: 1200, h: 8 },
    { x: 0, y: 0, w: 8, h: 800 },
    { x: 1192, y: 0, w: 8, h: 800 },
    { x: 0, y: 748, w: 1200, h: 52 },
  ]) {
    const engine = stackEngine({ snowballsEnabled: true, interactiveMode: true });
    engine.syncSurfaces({ tsMs: 1500, screenW: 1200, screenH: 800, interactionExclusions: [rect] });
    const centre = { x: 60, y: 60, r: 12, resting: true };
    const protectedBall = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, r: 12 };
    engine.balls.push(centre, protectedBall);
    const captures = [];
    const reports = [];
    const pointer = createSnowPointerController(engine, {
      setPointerCapture: id => captures.push(["set", id]),
      releasePointerCapture: id => captures.push(["release", id]),
    }, createHoverReporter(hit => reports.push(hit)));
    pointer.move(centre.x, centre.y);
    pointer.reportHover();
    pointer.down(centre.x, centre.y, 1);
    assert.equal(engine.dragging, true);
    pointer.move(protectedBall.x, protectedBall.y);
    assert.equal(engine.dragging, false);
    assert.equal(centre.held, false);
    pointer.down(protectedBall.x, protectedBall.y, 2);
    pointer.reportHover();
    assert.equal(engine.hitTest(protectedBall.x, protectedBall.y), null);
    assert.deepEqual(captures, [["set", 1], ["release", 1]]);
    assert.deepEqual(reports, [true, false]);
  }
});

test("battery-saver skipped frames return early and never clear the canvas", () => {
  const gate = createFrameGate();
  assert.equal(gate.shouldDraw(0, true), true);
  gate.mark(16);
  assert.equal(gate.shouldDraw(32, true), false);
  assert.equal(gate.shouldDraw(50, true), true);
  assert.equal(gate.shouldDraw(20, false), true, "normal mode follows every vsync");
  const eng = new SnowEngine({ enabled: true, saveBattery: true, autoClear: false });
  let clears = 0;
  let draws = 0;
  const renderer = { clear: () => { clears += 1; }, draw: () => { draws += 1; }, setView() {} };
  const canvas = { width: 0, height: 0 };
  const sizer = createCanvasSizer(canvas, { setTransform() {} }, (w, h) => eng.resize(w, h));
  const queue = [];
  const loop = createSnowLoop({ engine: eng, renderer, sizer, readSize: () => ({ w: 800, h: 600, dpr: 2 }), raf: (fn) => queue.push(fn), now: () => 0 });
  loop.start();
  for (let i = 0; i < 60; i++) queue.shift()(i * (1000 / 60));
  assert.equal(loop.metrics.frames, 60);
  assert.ok(loop.metrics.skipped >= 28, `skipped ${loop.metrics.skipped}`);
  assert.equal(draws, loop.metrics.drawn);
  assert.equal(clears, 0, "skipped frames keep the previous picture");
  assert.equal(sizer.state.canvasWidthWrites, 1, "only the initial allocation");
  eng.setConfig({ saveBattery: false });
  const before = loop.metrics.drawn;
  for (let i = 60; i < 120; i++) queue.shift()(i * (1000 / 60));
  assert.equal(loop.metrics.drawn - before, 60, "normal mode draws every vsync");
});

test("renderer hot loop: zero radial gradients, zero shadowBlur, sprite drawImage only", () => {
  const atlas = new SpriteAtlas({ makeCanvas: fakeCanvasFactory, scale: 2 }).bake();
  const eng = stackEngine({ targetFlakes: 340, snowballsEnabled: true });
  eng.trigger("build_snowman");
  eng.trigger("plow_now");
  eng.trigger("reindeer_now");
  for (let i = 0; i < 30; i++) eng.step(1 / 60);
  const log = [];
  const ctx = recordingCtx(log);
  const renderer = new SnowRenderer(ctx, eng, { atlas, dpr: 2 });
  renderer.setView(1200, 800, 2);
  renderer.draw();
  log.length = 0;
  for (let i = 0; i < 5; i++) {
    eng.step(1 / 60);
    renderer.draw();
  }
  assert.equal(log.filter((e) => e[0] === "createRadialGradient").length, 0);
  assert.equal(log.filter((e) => e[0] === "createLinearGradient").length, 0, "pile gradients are cached");
  assert.equal(log.filter((e) => e[0] === "set:shadowBlur").length, 0);
  assert.ok(log.filter((e) => e[0] === "drawImage").length > 340 * 5 * 0.9);
  assert.ok(log.filter((e) => e[0] === "clip").length > 0, "front windows clip back-window elements");
});

test("bulb hangs below the wire, sleigh mirrors for dir -1, snowman uses real part positions", () => {
  const atlas = new SpriteAtlas({ makeCanvas: fakeCanvasFactory }).bake();
  const log = [];
  const ctx = recordingCtx(log);
  drawBulb(ctx, atlas, 10, 20, "#FF3D38", 1, 1, 0);
  const baked = atlas.bulb("#FF3D38").operations;
  const cap = baked.find((e) => e[0] === "fillRect");
  assert.ok(cap[2] > 0, "cap starts below y = 0 (Y-down)");
  const glass = baked.find((e) => e[0] === "ellipse");
  assert.ok(glass[2] > cap[2], "glass below the cap");
  assert.equal(log.filter(e => e[0] === "transform").length, 1);
  log.length = 0;
  drawSleighTeam(ctx, atlas, { dir: -1, x: 100, y: 50, withSanta: true, reindeer: 4, scale: 0.76 }, 0.3);
  const scale = log.find((e) => e[0] === "scale");
  assert.ok(scale[1] < 0 && scale[2] > 0, "mirrored horizontally only");
  log.length = 0;
  drawSnowman(ctx, atlas, [{ x: 50, y: 78, r: 22 }, { x: 50, y: 78 - 22 - 16 * 0.82, r: 16 }, { x: 50, y: 78 - 22 - 16 * 0.82 - 16 - 11.5 * 0.82, r: 11.5 }]);
  const balls = log.filter((e) => e[0] === "drawImage" && e[1] === atlas.snowballBody);
  assert.equal(balls.length, 3);
  assert.ok(Math.abs((balls[0][3] + 22) - (balls[1][3] + 16) - (22 + 16 * 0.82)) < 1e-9);
});

test("Windows dense snow ledges share one native-scale bounded strip, preserving clipped and sparse paths", () => {
  const saved = globalThis.OffscreenCanvas;
  const sheets = [];
  globalThis.OffscreenCanvas = class {
    constructor(w, h) {
      this.width = w;
      this.height = h;
      this.ops = [];
      sheets.push(this);
    }
    getContext(kind, options) {
      assert.equal(kind, "2d");
      assert.equal(options.willReadFrequently, true);
      this.context = recordingCtx(this.ops);
      this.context.isContextLost = () => false;
      return this.context;
    }
  };
  try {
    const e = new SnowEngine({ enabled: true });
    e.setPlatform("windows");
    const pile = new Pile(1400, 24);
    pile.h.fill(10);
    const surface = { kind: "window", pile, x: 134, topY: 222.25, z: 2, inset: 2 };
    const log = [];
    const ctx = recordingCtx(log);
    const r = new SnowRenderer(ctx, e, { atlas: {} });
    const paint = () => {
      log.length = 0;
      r.drawPile(surface);
      return log.find(op => op[0] === "drawImage");
    };
    r.setView(1720, 1066, 1.5, 120);
    const image = paint();
    assert.equal(sheets.length, 1);
    assert.equal(image[1], sheets[0]);
    assert.equal(sheets[0].width, ctx.canvas.width);
    assert.ok(sheets[0].width * sheets[0].height <= 1024 * 1024);
    assert.deepEqual(image.slice(4, 6), image.slice(8, 10), "pixel-for-pixel copy, not resampling");
    assert.ok(sheets[0].ops.some(op => op[0] === "setTransform" && op[1] === 1.5 && op[5] === -180));
    surface.x -= 230;
    surface.topY -= 13.5;
    const moved = paint();
    assert.equal(moved[2], 0);
    assert.notEqual(moved[7], image[7]);
    assert.equal(sheets.length, 1);
    assert.equal(sheets[0].ops.filter(op => op[0] === "clearRect").length, 2);
    // Do not combine overlapping foreground rects into one even-odd path:
    // doubly covered areas would turn visible again.
    e.rects = [
      { x: 240, y: 60, w: 300, h: 200, zOrder: 0 },
      { x: 430, y: 40, w: 310, h: 200, zOrder: 1 },
    ];
    assert.ok(paint(), "integer clips apply to the composed strip");
    assert.equal(log.filter(op => op[0] === "clip" && op[1] === "evenodd").length, 2);
    assert.ok(log.findLastIndex(op => op[0] === "clip") < log.findIndex(op => op[0] === "drawImage"));
    e.rects[1].x += 0.25;
    assert.equal(paint(), undefined, "fractional intersection keeps the original vector clipping");
    assert.equal(log.filter(op => op[0] === "clip" && op[1] === "evenodd").length, 2);
    assert.equal(log.filter(op => op[0] === "fill").length, 2);
    assert.equal(log.filter(op => op[0] === "stroke").length, 2);
    e.rects[1].x -= 0.25;
    pile.h.fill(0, 0, 180);
    pile.h.fill(0, 240);
    pile.touch();
    const partial = paint();
    assert.equal(partial[4], 60 * 3 * 1.5 + 8, "copy only visible snow extent with edge padding");
    assert.equal(partial[4], partial[8]);
    e.rects = [];
    pile.h.fill(10);
    pile.touch();
    sheets[0].context.isContextLost = () => true;
    assert.equal(paint(), undefined);
    sheets[0].context.isContextLost = () => false;
    e.setPlatform("macos");
    assert.equal(paint(), undefined);
    e.setPlatform("windows");
    surface.kind = "ground";
    assert.equal(paint(), undefined);
    surface.kind = "dock";
    assert.ok(paint());
    pile.h[0] = 48;
    pile.touch();
    assert.equal(paint(), undefined);
    pile.h.fill(0.2);
    pile.touch();
    assert.equal(paint(), undefined);
    pile.h.fill(0.6001);
    pile.touch();
    assert.equal(paint(), undefined, "subpixel ridge just above the rim cutoff keeps its original antialiasing");
    r.releaseLedgeStrip();
    assert.equal(sheets[0].width, 0);
    assert.equal(r._ledgeStrip, null);
    pile.h.fill(8);
    pile.touch();
    ctx.canvas.width = 8400;
    assert.equal(paint(), undefined);
    ctx.canvas.width = 2400;
    assert.ok(paint());
    assert.equal(sheets.length, 2);
    r.releaseLedgeStrip();
    globalThis.OffscreenCanvas = class {
      getContext() { return null; }
    };
    assert.equal(paint(), undefined);
    assert.equal(log.filter(op => op[0] === "stroke").length, 2);
  } finally {
    if (saved === undefined) delete globalThis.OffscreenCanvas;
    else globalThis.OffscreenCanvas = saved;
  }
});

test("smooth snow mound paths and edge-triggered hover IPC", () => {
  const pile = new Pile(60, 20);
  for (let i = 0; i < pile.n; i++) pile.h[i] = 6 + Math.sin(i);
  const paths = buildPilePaths(pile);
  assert.ok(paths.total > 0);
  assert.equal(paths.segs, 1);
  pile.occ[10] = 1;
  pile.h[10] = 0;
  assert.equal(buildPilePaths(pile).segs, 2, "occluded columns split the mound");
  const sent = [];
  const hover = createHoverReporter((hit) => sent.push(hit));
  for (const v of [false, false, true, true, true, false, false, true]) hover.update(v);
  assert.deepEqual(sent, [true, false, true]);
  assert.equal(hover.calls, 3);
});

test("stationary geometry survives toggles, depth changes update every cap without bursts", () => {
  const eng = stackEngine({ driftDepth: 24, snowOnWindows: true, snowOnDock: true });
  const original = eng.windows.map(win => win.id);
  const time = eng._lastTsMs;
  const bursts = eng.clumps.length;
  for (const depth of [48, 16]) {
    eng.windows[0].pile.h.fill(60);
    eng.setConfig({ driftDepth: depth });
    assert.equal(eng.windows[0].pile.maxH, depth * 0.68);
    assert.equal(eng.dock.pile.maxH, depth * 0.85);
    assert.equal(eng.ground.pile.maxH, depth);
    assert.ok(eng.windows[0].pile.h.every((h, i) => h <= eng.windows[0].pile.capAt(i)));
    eng.setConfig({ snowOnWindows: false, snowOnDock: false });
    assert.equal(eng.windows.length, 0);
    assert.equal(eng.dock, null);
    assert.equal(eng.ground.pile.gap[200], 0, "turning off shelf snow must not uncover the icon strip");
    eng.setConfig({ snowOnWindows: true, snowOnDock: true });
    assert.deepEqual(eng.windows.map(win => win.id), original);
    assert.equal(eng.dock.x, 300);
    assert.ok(eng.ground.pile.gap.some(value => value >= 0));
  }
  assert.equal(eng.clumps.length, bursts);
  assert.equal(eng._lastTsMs, time);
  eng.resize(1550, 850);
  eng.setConfig({ driftDepth: 40 });
  assert.equal(eng.dock, null);
  assert.equal(eng.windows.length, 0);
});

test("native timeout, Escape, fullscreen and disable cancel grabs without fling or pointerup", () => {
  for (const exit of [
    e => e.setConfig({ interactiveMode: false }),
    e => e.setEnvironment({ interactiveMode: false }),
    e => e.setEnvironment({ fullscreenActive: true }),
    e => e.setConfig({ enabled: false }),
  ]) {
    const eng = stackEngine({ snowballsEnabled: true, interactiveMode: true });
    const ball = { x: 50, y: 50, r: 12, vx: 0, vy: 0, resting: true };
    eng.balls.push(ball);
    eng.pointerDown(50, 50);
    assert.equal(ball.held, true);
    eng.pointerMove(90, 80);
    exit(eng);
    assert.equal(eng.drag, null);
    assert.equal(eng.press, null);
    assert.equal(ball.held, false);
    assert.deepEqual([ball.vx, ball.vy], [0, 0]);
    const previous = ball.x;
    eng.pointerMove(180, 130);
    assert.equal(ball.x, previous);
    assert.equal(eng.pointerDown(ball.x, ball.y), null);
    assert.equal(eng.pointerUp(ball.x, ball.y), null);
  }
});

test("winter depth uses mostly powder; crystals never pass over an app", () => {
  const eng = new SnowEngine({ enabled: true, targetFlakes: 950 });
  eng.step(1 / 60);
  const crystals = eng.flakes.filter(f => f.crystal);
  assert.ok(crystals.length > 25 && crystals.length < 95, "a sparse but visible foreground layer");
  assert.ok(crystals.every(f => f.layer === 2 && f.sparkle && !f.inFront && f.visual < 23));
  const overText = eng.flakes.filter(f => f.inFront);
  assert.ok(overText.length > 0);
  assert.ok(overText.every(f => f.drawAlpha < 0.25 && f.visual < 7));

  const atlas = new SpriteAtlas({ makeCanvas: fakeCanvasFactory }).bake();
  const log = [];
  const renderer = new SnowRenderer(recordingCtx(log), eng, { atlas });
  for (const layer of [0, 1, 2]) renderer.drawFlakes(layer);
  const sprites = log.filter(([op]) => op === "drawImage").map(([, image]) => image);
  assert.equal(sprites.length, eng.flakes.length);
  assert.equal(sprites.filter(img => img === atlas.crystalFlake).length, crystals.length);
  assert.ok(sprites.includes(atlas.softFlake) && sprites.includes(atlas.powderFlake));
});

test("desktop lights stay behind maximized apps and window bulbs stay above Chrome and title controls", () => {
  for (const platform of ["macos", "windows"]) {
    const eng = new SnowEngine({ enabled: true });
    eng.setPlatform(platform);
    const workAreaTop = platform === "macos" ? 28 : 0;
    const screenW = 1920 / 1.75;
    const screenH = 1080 / 1.75;
    const normal = { id: 1, x: 203.75, y: 134.25, w: 488, h: 256, zOrder: 0 };
    const surface = { screenW, screenH, workAreaTop, tsMs: 1, windows: [normal] };
    eng.syncSurfaces(surface);
    assert.deepEqual(eng.garlands.map(g => g.key), ["top"]);
    eng.setConfig({ windowGarlands: true });
    const strand = eng.garlands.find(g => g.winId === 1);
    assert.ok(strand.bulbs.length > 0);
    assert.ok(strand.bulbs.every(b => b.y + 6 <= normal.y));
    const max = { ...normal, x: 0, y: workAreaTop, w: screenW, h: screenH - workAreaTop };
    eng.syncSurfaces({ ...surface, tsMs: 2, windows: [max] });
    assert.equal(eng.garlands.length, 1);
    const top = eng.garlands[0];
    assert.equal(top.key, "top");
    assert.ok(top.bulbs.every(b => eng.isOccluded(b.x, b.y, top.z)));
    const log = [];
    const atlas = new SpriteAtlas({ makeCanvas: fakeCanvasFactory }).bake();
    new SnowRenderer(recordingCtx(log), eng, { atlas }).drawGarlands();
    const clip = log.findIndex(([op]) => op === "clip");
    const star = log.findIndex(([op, item]) => op === "drawImage" && item === atlas.pendant);
    assert.ok(clip >= 0 && star > clip, "clip in front of the top strand before painting pendants");
  }
});

test("reduced motion is reversible, suppresses ambient effects and keeps explicit actions available", () => {
  const eng = new SnowEngine({ enabled: true, targetFlakes: 340, autoClear: false, reindeerIntervalSec: 60 });
  eng.syncSurfaces({ tsMs: 1, screenW: 1200, screenH: 800 });
  const saved = { ...eng.config };
  eng.reducedMotion = true;
  eng.t = 61;
  eng.step(1 / 60);
  assert.equal(eng.lightRendering, true);
  assert.equal(eng.flakes.length, BATTERY_FLAKE_CAP);
  assert.equal(eng.flight, null);
  assert.equal(eng.meteor, null);
  const crystal = eng.flakes.find(f => f.crystal);
  Object.assign(crystal, { x: 100, y: 100 });
  const { x, y, rot } = crystal;
  eng.step(1 / 30);
  assert.equal(crystal.x, x);
  assert.equal(crystal.rot, rot);
  assert.ok(crystal.y > y && crystal.y - y < crystal.speed / 30);
  assert.deepEqual(twinkleState(1, 1, 0), twinkleState(8, 1, 0));
  assert.ok(eng.trigger("reindeer_now") && eng.flight);
  eng.reducedMotion = false;
  assert.equal(eng.lightRendering, false);
  for (let k = 0; k < 16; k++) eng.step(1 / 60);
  assert.equal(eng.flakes.length, 340);
  assert.deepEqual(eng.config, saved);
});

test("both snowman sizes use the real bottom shelf and follow changes in taskbar height", () => {
  for (const platform of ["macos", "windows"]) {
    for (const snowOnDock of [true, false]) {
      const eng = new SnowEngine({ enabled: true, snowOnDock, autoClear: false, christmasTreesEnabled: false });
      eng.setPlatform(platform);
      const shelf = platform === "macos" ? { x: 250, w: 700 } : { x: 0, w: 1200 };
      const sync = (tsMs, y) => eng.syncSurfaces({
        tsMs, screenW: 1200, screenH: 800,
        dock: { ...shelf, y, h: 800 - y, side: "bottom" },
      });
      sync(1, 748.25);
      eng._rng = () => 0.96; // formerly the screen-bottom branch, behind the app icons
      eng.trigger("build_snowman");
      const base = eng.balls.find(b => !b.on);
      assert.equal(base.r, 22);
      assert.equal(base.y + base.r, 748.25);
      if (snowOnDock) assert.equal(base.surfaceId, "dock");
      eng._rng = () => 0.1;
      eng.trigger("spawn_snowman");
      const small = eng.balls.find(b => !b.on && b !== base);
      assert.equal(small.r, 17);
      sync(250, 726.5);
      for (let i = 0; i < 40; i++) eng.step(1 / 60);
      assert.equal(base.y + base.r, 726.5);
      if (snowOnDock || platform === "windows") assert.equal(small.y + small.r, 726.5);
      else assert.equal(small.y + small.r, 800, "clear ground at the side of a floating Dock");
    }
  }
});

test("Windows desktop icon space keeps the same snow density per visible width with less simulation", () => {
  const scenarios = [[0, 0, 1280, 340], [1, 281, 1280, 265], [2, 0, 999, 265], [3, 281, 999, 191]];
  for (const [mode, left, right, target] of scenarios) {
    const e = new SnowEngine({ enabled: true, desktopIconSpace: mode });
    e.setPlatform("windows");
    e.resize(1280, 800);
    e.step(1 / 60);
    assert.deepEqual(e.snowBounds, { left, right });
    assert.equal(e.flakes.length, target);
    assert.equal(e.blocksInteractionAt(0, 350), (mode & 1) !== 0);
    assert.equal(e.blocksInteractionAt(1279, 350), (mode & 2) !== 0);
    assert.equal(e.blocksInteractionAt(640, 350), false);
    for (const tree of e.trees) assert.ok(tree.x > left && tree.x < right);
    e.trigger("build_snowman");
    for (const ball of e.balls) if (ball.snowmanId) assert.ok(ball.x - ball.r >= left && ball.x + ball.r <= right);
  }
  const e = new SnowEngine({ enabled: true, desktopIconSpace: 3 });
  e.setPlatform("macos");
  e.step(1 / 60);
  assert.deepEqual(e.snowBounds, { left: 0, right: 1280 });
  assert.equal(e.flakes.length, 340);
});

test("Windows icon strips shrink the actual backing canvas, not merely clip its drawing", () => {
  const e = new SnowEngine({ enabled: true });
  e.setPlatform("windows");
  const canvas = {width:0, height:0, style:{}};
  const ctx = { canvas, setTransform(){} };
  const sizer = createSnowCanvasSizer(canvas, ctx, e, false);
  assert.equal(sizer.sync(1536,864,1.25),true);
  assert.equal(canvas.width,1920);
  e.setConfig({desktopIconSpace:3});
  assert.equal(sizer.sync(1536,864,1.25),true);
  assert.equal(canvas.width,1200);
  assert.equal(canvas.height,1080);
  assert.equal(canvas.style.left,"288px");
  assert.equal(sizer.sync(1536,864,1.25),false);
  assert.equal(sizer.state.canvasWidthWrites,2);
  e.setConfig({desktopIconSpace:0});
  assert.equal(sizer.sync(1536,864,1.25),true);
  assert.equal(canvas.width,1920);
  assert.equal(canvas.style.left,"");
});

test("winter glass lamps cache one baked body per color and keep two sprite draws in the frame", () => {
  const atlas = new SpriteAtlas({ makeCanvas: fakeCanvasFactory }).bake();
  const log = [];
  const ctx = recordingCtx(log);
  const color = "#FF3D38";
  const body = atlas.bulb(color);
  assert.equal(atlas.bulb(color), body);
  drawBulb(ctx, atlas, 20, 30, color, 0.6, 1, 0.03);
  const draws = log.filter(x => x[0] === "drawImage");
  assert.equal(draws.length, 2);
  assert.equal(draws[1][1], body);
  assert.equal(log.some(x => x[0] === "fill" || x[0] === "ellipse"), false);
});

test("range-union occlusion exactly matches inclusive fractional center tests and never dirties unchanged piles", () => {
  const rnd = mulberry32(5);
  for (let sample = 0; sample < 100; sample++) {
    const p = new Pile(462.1, 30);
    const x = sample / 7 - 12, topY = 80.4, y = topY - 1, z = 4;
    for (let i = 0; i < p.n; i++) p.h[i] = .75;
    const rects = Array.from({length: 23}, (_, i) => {
      const start = x + (Math.floor(rnd()*p.n)+.5) * COL_W;
      return { x: i%2 ? start : start+.13, w: Math.floor(rnd()*27)*COL_W, y: i%3===0 ? y : y+1, h: 55.0, zOrder:i%7 };
    });
    const expected = Array.from({length:p.n}, (_,i) => {
      const cx=x+(i+.5)*COL_W;
      return Number(rects.some(o=>o.zOrder<z&&cx>=o.x&&cx<=o.x+o.w&&y>=o.y&&y<=o.y+o.h));
    });
    p.applyOcclusion(x,topY,rects,z);
    assert.deepEqual(Array.from(p.occ),expected);
    assert.deepEqual(Array.from(p.h),expected.map(v=>v?0:.75));
    const v=p.version;
    p.applyOcclusion(x,topY,rects,z);
    assert.equal(p.version,v);
  }
});

test("native viewport changes width and scale atomically at 125 to 175 percent across a monitor handoff", () => {
  const e = new SnowEngine({enabled:true,desktopIconSpace:0});
  e.setPlatform("windows");
  const canvas={width:0,height:0,style:{}};
  const sizer=createSnowCanvasSizer(canvas,{setTransform(){}},e,true);
  e.syncSurfaces({screenW:1920/1.25,screenH:1080/1.25,scaleFactor:1.25});
  assert.equal(sizer.sync(1536,864,1.25),true);
  assert.equal(canvas.width,1920);
  // OS delivers a new CSS size, then a scale tick, before the complete native packet.
  assert.equal(sizer.sync(1463,823,1.25),false);
  assert.equal(sizer.sync(1463,823,1.75),false);
  e.syncSurfaces({screenW:2561/1.75,screenH:1440/1.75,scaleFactor:1.75});
  assert.equal(sizer.sync(1463,823,1.75),true);
  assert.equal(canvas.width,2561);
  assert.equal(canvas.height,1440);
  assert.equal(sizer.state.canvasWidthWrites,2);
});

function ledgeScene(platform, config = {}) {
  const e = new SnowEngine({ enabled: true, autoClear: false, christmasTreesEnabled: false, ...config });
  e.setPlatform(platform);
  const win = { id: 1, x: 280, y: 125, w: 400, h: 195, zOrder: 0 };
  const lower = { id: 2, x: 25, y: 235, w: 930, h: 300, zOrder: 1 };
  function sync(tsMs, rect = {}, payload = {}) {
    e.syncSurfaces({ tsMs, screenW: 1000, screenH: 650, scaleFactor: platform === "windows" ? 1.25 : 2,
      windows: [{ ...win, ...rect }, lower], ...payload });
  }
  sync(1000);
  const pile = e.windows[0].pile;
  for (let i = 0; i < pile.n; i++) pile.h[i] = Math.min(10, pile.capAt(i));
  pile.touch();
  return { e, win, lower, sync, pile };
}

test("loose window snow separates during a fall with one bounded blit, without changing weather, physics or balls", () => {
  const atlas = new SpriteAtlas({ makeCanvas: fakeCanvasFactory, scale: 3 }).bake();
  const sheet = atlas.ledgePowder;
  assert.ok(sheet.width * sheet.height * 4 < 192 * 1024, "fixed-size powder sheet even at 3×");
  for (const platform of ["windows", "macos"]) {
    for (const saveBattery of [false, true]) {
      for (const cause of ["drag", "shake", "shrink", "minimize", "shake_off"]) {
        const { e, win, lower, sync } = ledgeScene(platform, { saveBattery });
        if (cause === "drag") sync(1040, { x: win.x + 34 });
        if (cause === "shake") {
          [30, 0, 30, 0].forEach((dx, i) => sync(1040 + 40 * i, { x: win.x + dx }));
          for (let i = 0; i < 12; i++) e.step(1 / 60);
        }
        if (cause === "shrink") sync(1040, { w: win.w - 147 });
        if (cause === "minimize") sync(1040, {}, { windows: [lower] });
        if (cause === "shake_off") e.trigger("shake_off");
        assert.ok(e.clumps.length && e.clumps.every(c => cause === "shake_off" ? c.windowPowder && !c.ledge : c.ledge));
        const log = [], r = new SnowRenderer(recordingCtx(log), e, { atlas });
        const before = e.clumps.map(c => ({ ...c }));
        r.drawClumps();
        assert.deepEqual(e.clumps, before);
        assert.equal(log.length, e.clumps.length);
        for (const [i, c] of e.clumps.entries()) {
          const s = Math.max(2.4, c.size * 1.5);
          assert.equal(log[i][1], sheet);
          assert.deepEqual(log[i].slice(6), [c.x - s, c.y - s, 2 * s, 2 * s]);
        }
        const frame = log[0][2], row = log[0][3];
        for (let i = 0; i < 9; i++) e._stepClumps(1 / 60);
        log.length = 0;
        r.drawClumps();
        assert.ok(log[0][2] > frame, "gravity advances the bake");
        assert.equal(log[0][3], row, "same tuft, not random flicker");
      }
    }
  }
  const { e } = ledgeScene("macos");
  e.trigger("snow_burst");
  const log = [], r = new SnowRenderer(recordingCtx(log), e, { atlas });
  r.drawClumps();
  assert.ok(log.length && log.every(op => op[1] === atlas.clump));
  e.trigger("build_snowman");
  for (let i = 0; i < 50; i++) e.step(1 / 60);
  log.length = 0;
  r.drawBalls();
  assert.equal(log.filter(op => op[1] === atlas.snowballBody).length, 3);
});


test("drag releases a local, capped trailing curl, leaves real snow and deposits no more than it removed", () => {
  for (const platform of ["windows", "macos"]) {
    for (const dx of [-34, 34]) {
      const { e, win, sync, pile } = ledgeScene(platform);
      const start = pile.total();
      const initialDepths = pile.h.slice();
      const version = pile.version;
      sync(1050, { x: win.x + dx });
      assert.equal(e.windows[0].pile, pile);
      assert.ok(pile.version > version);
      const removed = start - pile.total();
      assert.ok(removed > 0 && removed < 0.15 * start);
      assert.ok(e.clumps.length > 1 && e.clumps.length <= 15);
      assert.ok(e.clumps.every(c => c.vx * dx < 0 && c.vy < 0 && c.ignoreId === win.id));
      const change = pile.h.filter((h, i) => initialDepths[i] !== h);
      assert.equal(change.length, e.clumps.length);
      const weight = SPREAD_KERNEL.reduce((n, [, w]) => n + w, 0);
      assert.ok(Math.abs(e.clumps.reduce((n, c) => n + c.deposit * weight, 0) - removed) < 1e-8);
      const count = e.clumps.length;
      for (let i = 1; i <= 20; i++) sync(1050 + 16 * i, { x: win.x + dx + Math.sign(dx) * 2 * i });
      assert.equal(e.clumps.length, count, "no repeated spray per native packet");
      const lower = e.windows[1].pile;
      for (let i = 0; i < 90; i++) e._stepClumps(1 / 60);
      assert.equal(e.clumps.length, 0);
      assert.ok(lower.total() > 0 && lower.total() <= removed + 1e-8);
      const low = pile.total();
      for (let i = 0; i < 240; i++) e.step(1 / 60);
      assert.ok(pile.total() > low, "natural snowfall resumes on the same ledge");
      assert.equal(e.flakes.length, 340);
    }
  }
});

test("jitter is silent, a gradual drag accumulates, and changing order/viewport/size makes no chips", () => {
  for (const platform of ["windows", "macos"]) {
    const { e, win, sync, pile } = ledgeScene(platform);
    const start = pile.total();
    for (let k = 1; k <= 10; k++) sync(1000 + k * 20, { x: win.x + (k % 2 ? 0.8 : 0) });
    for (let k = 1; k < 24; k++) sync(1200 + k * 16, { x: win.x + k / 4 });
    assert.equal(e.clumps.length, 0);
    assert.equal(pile.total(), start);
    sync(1584, { x: win.x + 6 });
    assert.ok(e.clumps.length > 0, "slow fractional movement still counts");
    sync(2000, { x: win.x + 75 }, { scaleFactor: 1.5 });
    assert.equal(e.clumps.length, 0, "DPI-only handoff clears airborne wisps");
    sync(2100, { x: win.x + 40 }, { scaleFactor: 1.5, screenW: 1200 });
    sync(2200, { x: win.x + 25, w: 425 }, { scaleFactor: 1.5, screenW: 1200 });
    sync(2300, { x: win.x + 25, w: 425, y: 110, h: 210 }, { scaleFactor: 1.5, screenW: 1200 });
    sync(2400, { x: win.x, w: 425, y: 110, h: 210, zOrder: 2 }, { scaleFactor: 1.5, screenW: 1200 });
    assert.ok(e.windows[0].pile.total() > 0);
    sync(2500, {}, { scaleFactor: 1.5, screenW: 1200, windows: [] });
    assert.ok(e.clumps.length > 0 && e.clumps.every(c => c.detached), "minimizing releases unsupported snow");
  }
});

test("visibility, reduced motion, menu state and icon gutters constrain the ledge effect", () => {
  for (const mode of ["reduced", "fullscreen", "hidden", "empty", "disabled", "noWindows", "space"]) {
    const { e, win, sync, pile } = ledgeScene("windows");
    const payload = {};
    if (mode === "reduced") e.reducedMotion = true;
    if (mode === "fullscreen") payload.fullscreenActive = true;
    if (mode === "hidden") payload.occluders = [{x: 0, y: 0, w: 900, h: 200, zOrder: -2}];
    if (mode === "empty") pile.clear();
    if (mode === "disabled") e.setConfig({ enabled: false });
    if (mode === "noWindows") e.setConfig({ snowOnWindows: false });
    if (mode === "space") payload.spaceSwitched = true;
    sync(1060, { x: win.x + 32 }, payload);
    assert.equal(e.clumps.length, 0, mode);
  }
  const { e, sync, pile } = ledgeScene("windows", { desktopIconSpace: 3, saveBattery: true });
  sync(1050, { x: 130 });
  assert.ok(e.clumps.length > 0 && e.clumps.length <= 7);
  for (let i = 0; i < 60; i++) {
    assert.ok(e.clumps.every(c => c.x >= e.snowBounds.left && c.x < e.snowBounds.right));
    e._stepClumps(1 / 60);
  }
  const old = pile.total();
  e.clumps = Array.from({ length: MAX_CLUMPS }, () => ({}));
  sync(1750, { x: 175 });
  assert.equal(pile.total(), old, "never erase snow with no capacity for chips");
  assert.equal(e.clumps.length, MAX_CLUMPS);
});

test("the same travel at slow, medium and fast speeds releases increasing numbers and mass", () => {
  for (const platform of ["windows", "macos"]) {
    const sample = (dx, elapsed, config = {}) => {
      const { e, win, sync, pile } = ledgeScene(platform, config);
      const total = pile.total();
      sync(1000 + elapsed, { x: win.x + dx });
      return { count: e.clumps.length, removed: total - pile.total(), retained: pile.total() / total };
    };
    const [slow, medium, fast] = [200, 50, 24].map(dt => sample(18, dt));
    assert.deepEqual([slow.count, medium.count, fast.count], [3, 7, 15]);
    assert.ok(slow.removed > 0 && medium.removed > slow.removed * 2 && fast.removed > medium.removed * 2);
    assert.ok(fast.retained > 0.90);
    assert.equal(sample(18, 24, { saveBattery: true }).count, 7);
    const lowerRate = sample(36, 48);
    assert.equal(fast.count, lowerRate.count);
    assert.equal(fast.removed, lowerRate.removed);
  }
});

test("a stale first position after idle does not consume the fast-drag burst", () => {
  for (const platform of ["windows", "macos"]) {
    const { e, win, sync, pile } = ledgeScene(platform);
    const total = pile.total();
    sync(5000, { x: win.x + 8 });
    assert.equal(e.clumps.length, 0);
    assert.equal(pile.total(), total);
    sync(5020, { x: win.x + 28 });
    assert.equal(e.clumps.length, 15);
    const current = pile.total();
    sync(5040, { x: win.x + 48 });
    assert.equal(pile.total(), current);
  }
});

test("only a deliberate fast back-and-forth clears this ledge and snow returns naturally", () => {
  for (const platform of ["windows", "macos"]) {
    const { e, win, sync, pile } = ledgeScene(platform);
    const lower = e.windows[1].pile;
    for (let i = 0; i < 50; i++) lower.h[i] = lower.capAt(i) * 0.25;
    const other = lower.total();
    for (const [i, x] of [30, 0, 30].entries()) {
      sync(1040 + i * 40, { x: win.x + x });
      assert.ok(pile.total() > 0);
    }
    const before = e.clumps.length;
    const snowBefore = pile.total();
    sync(1160, { x: win.x });
    assert.equal(pile.total(), snowBefore, "the gesture itself does not erase any snow");
    assert.equal(lower.total(), other);
    e.step(1 / 60);
    assert.ok(pile.total() > snowBefore * 0.95);
    let prior = pile.total();
    for (let i = 0; i < 17; i++) e.step(1 / 60);
    assert.ok(pile.total() > snowBefore * 0.4 && pile.total() < prior, "several bands still carry snow at 300 ms");
    for (let i = 0; i < 20; i++) {
      prior = pile.total();
      e.step(1 / 60);
      assert.ok(pile.total() <= prior + 1e-8);
    }
    assert.ok(e.clumps.length > before && e.clumps.length - before <= 15);
    assert.equal(pile.total(), 0);
    for (let i = 0; i < 360; i++) e.step(1 / 60);
    assert.ok(pile.total() > 0);
  }
});

test("small or slow alternating moves, interrupted movements and vertical shakes do not empty a ledge", () => {
  for (const platform of ["windows", "macos"]) {
    for (const [distance, delay, axis] of [[10, 20, "x"], [30, 180, "x"], [30, 420, "x"], [30, 40, "y"]]) {
      const { win, sync, pile } = ledgeScene(platform);
      for (let n = 0; n < 10; n++) {
        sync(1000 + (n + 1) * delay, { [axis]: win[axis] + (n % 2 === 0 ? distance : 0) });
      }
      assert.ok(pile.total() > 0, JSON.stringify({distance, delay, axis, platform}));
    }
  }
});

test("a display handoff interrupts an in-progress ledge wave instead of clearing its tail", () => {
  for (const platform of ["windows", "macos"]) {
    const { e, win, sync, pile } = ledgeScene(platform);
    for (const [i, x] of [30, 0, 30, 0].entries()) sync(1040 + i * 40, { x: win.x + x });
    for (let i = 0; i < 10; i++) e.step(1 / 60);
    assert.ok(pile.total() > 0 && e._ledgeRelease);
    sync(1180, {}, { scaleFactor: platform === "windows" ? 1.75 : 1 });
    assert.equal(e._ledgeRelease, null);
    assert.equal(e.clumps.filter(c => c.ledge).length, 0);
    for (let i = 0; i < 40; i++) e.step(1 / 60);
    assert.ok(pile.total() > 0);
  }
});


test("a pixel-aligned full-width taskbar leaves one rectangular snow clip; smaller or fractional masks keep their cutout", () => {
  for (const dpr of [1, 1.25, 1.5, 1.75, 2, 3]) {
    const e = new SnowEngine({ enabled: true, garlandsEnabled: false, christmasTreesEnabled: false });
    e.setPlatform("windows");
    const w = 2560 / dpr, h = 1600 / dpr, y = 1528 / dpr;
    const log = [];
    const renderer = new SnowRenderer(recordingCtx(log), e, { dpr, atlas: {} });
    for (const [x, edge, full] of [[0, y, true], [1, y, false], [0, y + 0.125, false]]) {
      const dock = { x, y: edge, w: w - x, h: h - edge, side: "bottom" };
      e.syncSurfaces({ tsMs: 1010, screenW: w, screenH: h, dock, scaleFactor: dpr });
      log.length = 0;
      renderer.draw();
      const rects = log.filter(([op]) => op === "rect");
      if (full) {
        assert.deepEqual(rects, [["rect", 0, 0, w, edge]]);
        assert.deepEqual(log.find(([op]) => op === "clip"), ["clip"]);
      } else {
        assert.equal(rects.length, 2);
        assert.deepEqual(log.find(([op]) => op === "clip"), ["clip", "evenodd"]);
      }
    }
  }
});

test("the entire physical shelf, but not its neighbors, stays transparent with the pile on or off", () => {
  for (const platform of ["macos", "windows"]) {
    const dock = { x: platform === "windows" ? 0 : 175, y: 549.5,
      w: platform === "windows" ? 950 : 615, h: 43, side: "bottom", bottomGap: 7.5 };
    const e = new SnowEngine({ enabled: true, christmasTreesEnabled: false, garlandsEnabled: false });
    e.setPlatform(platform);
    for (const snowOnDock of [true, false]) {
      e.setConfig({ snowOnDock });
      e.syncSurfaces({ tsMs: 1001, screenW: 950, screenH: 600, scaleFactor: 1.75, dock });
      const g = e.ground.pile;
      g.add(140, 20);
      g.add(20, 20);
      assert.equal(g.h[140], 0);
      assert.equal(e.blocksInteractionAt(420, 599), true);
      assert.equal(e.blocksInteractionAt(420, 547), false);
      assert.equal(g.h[20] > 0, platform === "macos");
      const log = [];
      new SnowRenderer(recordingCtx(log), e, { atlas: {} }).draw();
      assert.ok(log.some(op => op[0] === "rect" && op[1] === dock.x && op[2] === dock.y &&
        op[3] === dock.w && op[4] === 600 - dock.y), "cutout extends to the bottom edge");
      assert.ok(log.some(op => op[0] === "clip" && op[1] === "evenodd"));
      assert.equal(!!e.dock, snowOnDock);
    }
    e.syncSurfaces({ tsMs: 1100, dock: null });
    e.ground.pile.add(140, 20);
    assert.ok(e.ground.pile.h[140] > 0, "the real desktop is usable again when the shelf moves away");
  }
});

test("a dry shoulder makes no snow; a thick band creeps downhill without crossing a masked cell", () => {
  const p = new Pile(300, 24, { cornerRadius: 18, inset: 8 });
  assert.equal(p.relax(), false);
  assert.equal(p.total(), 0);
  assert.equal(new Pile(300, 24).baseY, null, "flat ledges have no offset buffer");
  p.h.fill(2);
  p.h[0] = 0;
  p.occ[p.n - 1] = 1;
  p.h[p.n - 1] = 0;
  const before = p.total();
  p.relax();
  assert.ok(p.h[0] > 0 && p.h[0] <= p.capAt(0));
  assert.equal(p.h[p.n - 1], 0);
  assert.ok(Math.abs(before - p.total()) < 1e-6);
});

test("rounded ledges use the same sloping contact for sweep, paint and frost at fractional scale", () => {
  for (const [platform, cornerRadius] of [["macos", 18], ["macos", 11], ["windows", 8], ["windows", 4]]) {
    for (const scaleFactor of [1, 1.25, 1.5, 1.75, 2]) {
      const { e, win, sync } = ledgeScene(platform);
      const rect = { cornerRadius, w: 403 / scaleFactor };
      sync(1050, rect, { scaleFactor });
      const { pile, inset } = e.windows[0];
      for (let i = 0; i < pile.n; i++) pile.add(i, 30);
      e.setConfig({ driftDepth: 38 });
      sync(1100, rect, { scaleFactor });
      const { first, last } = buildPilePaths(pile);
      const lo = inset + first * pile.pitch, hi = inset + (last + 1) * pile.pitch;
      const arcY = d => cornerRadius - Math.sqrt(cornerRadius ** 2 - Math.max(0, cornerRadius - d) ** 2);
      const ops = [];
      buildPilePaths(pile, { body: recordingCtx(ops) });
      assert.ok(pile.baseY && Math.abs(ops[0][2] - arcY(lo)) < 1e-5 && ops[0][2] > 0);
      assert.ok(ops.some(op => op[0] === "lineTo" && Math.abs(op[1] - (hi - inset)) < 1e-5 && Math.abs(op[2] - arcY(rect.w - hi)) < 1e-5));
      for (const i of [first, last]) {
        const x = inset + (i + 0.5) * pile.pitch;
        const edge = Math.min(x, rect.w - x);
        const floor = win.y + arcY(edge);
        assert.ok(edge - pile.pitch / 2 >= cornerRadius / 4 - 1e-6, "steep faces stay clear");
        assert.ok(Math.abs(pile.baseY[i] - arcY(edge)) < 1e-5);
        const y = floor - pile.h[i];
        assert.equal(e._sweep(win.x + x, y - 1, y - 0.01, true, null, null), null);
        const hit = e._sweep(win.x + x, y - 0.01, y + 0.01, true, null, null);
        assert.equal(hit.col, i);
        assert.ok(Math.abs(hit.y - y) < 1e-5);
      }
      assert.ok(pile.h[first] < pile.h[first + 1] && pile.h[last] < pile.h[last - 1]);
      const sweep = x => e._sweep(win.x + x, win.y - 60, win.y + 8, true, null, null);
      for (const x of [lo - 0.1, hi + 0.1]) assert.equal(sweep(x), null);
      for (const x of [lo + 0.1, hi - 0.1]) assert.equal(sweep(x).surface.id, win.id);
      sync(1120, { ...rect, x: win.x + 1 }, { scaleFactor });
      assert.equal(e.windows[0].pile, pile, "ordinary movement cannot rebuild the ridge");
    }
  }
});

test("the first and last frost samples mirror at narrow widths and subpixel DPI phases", () => {
  for (const [cornerRadius, inset] of [[18, 8], [11, 8], [8, 2], [4, 2]]) {
    for (const width of [80, 401, 1481]) for (let k = 0; k < 24; k++) {
      const w = width + k / 8 - 2 * inset;
      const p = new Pile(w, 18, { cornerRadius, inset });
      assert.ok(Math.abs(p.pitch * p.n - w) < 1e-9);
      assert.ok(Math.abs(p.maxDrop - p.contactY(w)) < 1e-9);
      assert.equal(p.supportLo, 0);
      assert.equal(p.supportHi, p.n);
      assert.equal(p.baseY[0], p.baseY[p.n - 1]);
      assert.equal(p.capAt(0), p.capAt(p.n - 1));
    }
  }
});

test("subpixel resizes cannot walk the window out from under its right shoulder", () => {
  for (const platform of ["macos", "windows"]) {
    const { e, sync } = ledgeScene(platform);
    const cornerRadius = platform === "macos" ? 18 : 8;
    for (let i = 0; i < 12; i++) {
      const w = 400 - i * 0.5;
      sync(1040 + i * 16, { cornerRadius, w }, { scaleFactor: 2 });
      const { pile, inset, x } = e.windows[0];
      const edge = x + w - inset;
      assert.ok(Math.abs(pile.n * pile.pitch + 2 * inset - w) < 1e-6);
      assert.equal(e._sweep(edge - 0.01, 40, 140, true, null, null)?.col, pile.n - 1);
      assert.equal(e._sweep(edge + 0.01, 40, 140, true, null, null), null);
    }
  }
});

test("changing the frame shape sheds unsupported ends once; shrink and minimize keep both falls", () => {
  for (const [platform, cornerRadius] of [["macos", 18], ["windows", 8]]) {
    const { e, win, lower, sync, pile } = ledgeScene(platform);
    for (const invalid of [undefined, null, -1, 1000, NaN, Infinity]) {
      sync(1020, { cornerRadius: invalid });
      assert.equal(e.windows[0].pile, pile);
    }
    sync(1040, { cornerRadius });
    const first = e.clumps.length;
    assert.ok(first > 0 && e.clumps.every(c => c.detached));
    sync(1080, { cornerRadius, w: win.w - 90 });
    const second = e.clumps.length;
    assert.ok(second > first);
    sync(1120, { cornerRadius });
    assert.equal(e.clumps.length, second);
    sync(1160, {}, { windows: [lower] });
    assert.ok(e.clumps.length > second && e.clumps.every(c => Number.isFinite(c.x)));
  }
});

test("left and right resizes keep snow in place, shed only the unsupported side and re-open bare", () => {
  for (const platform of ["macos", "windows"]) {
    for (const fromLeft of [false, true]) {
      const { e, win, sync, pile } = ledgeScene(platform);
      const before = pile.total();
      const held = e.windows[0];
      const old = pile.h.slice();
      sync(1040, { x: win.x + (fromLeft ? 120 : 0), w: win.w - 120 });
      const live = held.pile;
      assert.equal(e.windows[0], held);
      assert.ok(live.total() > 0 && live.total() < before);
      for (let j = 0; j < live.n; j++) {
        assert.equal(live.h[j], Math.min(old[j + (fromLeft ? 40 : 0)], live.capAt(j)));
      }
      const count = e.clumps.length;
      assert.ok(count > 0 && count <= 40);
      assert.ok(e.clumps.every(c => c.detached && (fromLeft ? c.x <= win.x + 120 + e.inset :
        c.x >= win.x + win.w - 120 - e.inset)));
      const removed = e.clumps.reduce((mass, c) => mass + c.deposit * SPREAD_KERNEL.reduce((n, [, k]) => n + k, 0), 0);
      assert.ok(removed + live.total() <= before + 1e-6);
      const lower = e.windows[1].pile;
      for (let i = 0; i < 90; i++) e._stepClumps(1 / 60);
      assert.equal(e.clumps.length, 0);
      assert.ok(lower.total() > 0 && lower.total() <= removed + 1e-6);
      sync(2610);
      assert.equal(held.pile.total(), live.total(), "growth cannot clone the pile");
      assert.equal(e.clumps.length, 0);
    }
  }
});

test("a large shrink leaves room for an immediate minimize without deleting the first fall", () => {
  for (const platform of ["macos", "windows"]) {
    for (const saveBattery of [false, true]) {
      for (const reduced of [false, true]) {
        const { e, win, sync } = ledgeScene(platform, { saveBattery });
        e.reducedMotion = reduced;
        const wide = { ...win, x: 100, w: 1600 };
        const small = { ...wide, w: 736 };
        const send = (t, windows) => sync(t, {}, { screenW: 1920, windows });
        send(1100, [wide]);
        const pile = e.windows[0].pile;
        for (let i = 0; i < pile.n; i++) pile.h[i] = Math.min(10, pile.capAt(i));
        send(1140, [small]);
        const first = e.clumps.slice();
        send(1180, []);
        const second = e.clumps.slice(first.length);
        if (reduced) {
          assert.equal(first.length + second.length, 0);
          continue;
        }
        assert.ok(first.length > 2 && second.length > 2);
        assert.ok(first.every(c => c.x > small.x + small.w - e.inset));
        assert.ok(second.every(c => c.x < small.x + small.w));
        assert.ok(e.clumps.length <= (saveBattery ? 40 : 96));
        for (let i = 0; i < 15; i++) e._stepClumps(1 / 60);
        assert.ok([...first, ...second].every(c => e.clumps.includes(c) && c.y > c.sourceTopY));
      }
    }
  }
});

test("a snow burst cannot erase a simultaneous window shrink or minimize", () => {
  for (const platform of ["macos", "windows"]) {
    for (const saveBattery of [false, true]) {
      const { e, win, lower, sync } = ledgeScene(platform, { saveBattery });
      const budget = saveBattery ? 40 : 96;
      assert.ok(e.trigger("snow_burst"));
      const burst = e.clumps.slice();
      assert.ok(burst.length > budget);
      sync(1040, { w: win.w - 120 });
      const edge = e.clumps.slice(burst.length);
      assert.ok(edge.length > 1 && edge.length <= Math.ceil(budget / 6));
      sync(1080, {}, { windows: [lower] });
      const fall = e.clumps.slice(burst.length + edge.length);
      assert.ok(fall.length > 1 && fall.length <= Math.ceil(budget / 6));
      assert.ok(burst.every((c, i) => e.clumps[i] === c), "do not evict weather to make space");
      for (let i = 0; i < 10; i++) e._stepClumps(1 / 60);
      assert.ok([...edge, ...fall].every(c => c.detached && c.y > c.sourceTopY));
      for (const free of [0, 1, 3]) {
        const full = ledgeScene(platform, { saveBattery });
        full.e.clumps = Array.from({ length: MAX_CLUMPS - free }, () => ({}));
        full.sync(1100, {}, { windows: [full.lower] });
        assert.equal(full.e.clumps.length, MAX_CLUMPS);
      }
      const occupied = ledgeScene(platform, { saveBattery });
      occupied.e.clumps = Array.from({ length: budget }, () => ({ detached: true }));
      occupied.sync(1100, {}, { windows: [occupied.lower] });
      assert.equal(occupied.e.clumps.length, budget);
    }
  }
});

test("repeated blizzards leave room for a two-sided shrink and minimize without evicting snow", () => {
  for (const platform of ["windows", "macos"]) {
    for (const saveBattery of [false, true]) {
      for (const centered of [false, true]) {
        const e = new SnowEngine({ enabled: true, targetFlakes: 340, autoClear: false,
          christmasTreesEnabled: false, saveBattery });
        e.setPlatform(platform);
        const win = { id: 1, x: 280, y: 265, w: 860, h: 365, zOrder: 0 };
        const sync = (tsMs, windows) => e.syncSurfaces({ tsMs, screenW: 1706, screenH: 1066,
          scaleFactor: platform === "windows" ? 1.5 : 2, windows });
        sync(1000, [win]);
        const { pile } = e.windows[0];
        for (let i = 0; i < pile.n; i++) pile.h[i] = Math.min(10, pile.capAt(i));
        pile.touch();
        // Five clicks at 100ms on mains. Also test queued clicks without a frame
        // in between so the smaller battery bursts saturate the same pool.
        const clicks = saveBattery ? 12 : 5;
        for (let j = 0; j < clicks; j++) {
          e.trigger("snow_burst");
          if (!j) assert.equal(e.clumps.length, saveBattery ? 110 : 220);
          if (!saveBattery) for (let f = 0; f < 6; f++) e.step(1 / 60);
        }
        const weather = e.clumps.slice();
        assert.ok(weather.length >= MAX_CLUMPS * 0.95, "only trim near capacity");
        const small = { ...win, w: 580, x: centered ? 420 : win.x };
        sync(1500, [small]);
        const edges = e.clumps.slice(weather.length);
        assert.ok(edges.some(c => c.x > small.x + small.w - e.inset));
        assert.equal(edges.some(c => c.x < small.x + e.inset), centered);
        e.trigger("blizzard");
        assert.equal(e.clumps.length, weather.length + edges.length);
        sync(1560, []);
        const fall = e.clumps.slice(weather.length + edges.length);
        assert.ok(fall.length >= (saveBattery ? 6 : 14));
        assert.ok(e.clumps.length <= MAX_CLUMPS);
        assert.ok([...weather, ...edges].every((c, i) => e.clumps[i] === c));
        for (let f = 0; f < 12; f++) e.step(1 / 60);
        assert.ok([...edges, ...fall].every(c => c.detached && e.clumps.includes(c) && c.y > c.sourceTopY));
      }
    }
  }
});

test("without falling window snow a blizzard can still use the entire pool", () => {
  for (const mode of ["noWindows", "reducedMotion"]) {
    const { e, sync } = ledgeScene("macos");
    if (mode === "noWindows") sync(1050, {}, { windows: [] });
    else e.reducedMotion = true;
    for (let i = 0; i < 10; i++) e.trigger("snow_burst");
    assert.equal(e.clumps.length, MAX_CLUMPS);
  }
});

test("minimize yields a visible bounded fall onto lower windows; hidden and remapped snow stays quiet", () => {
  for (const platform of ["macos", "windows"]) {
    for (const saveBattery of [true, false]) {
      const { e, lower, sync } = ledgeScene(platform, { saveBattery });
      sync(1050, {}, { windows: [lower] });
      const count = e.clumps.length;
      assert.ok(count > 2 && count <= (saveBattery ? 40 : 96));
      sync(1066, {}, { windows: [lower] });
      for (let i = 0; i < 10; i++) e._stepClumps(1 / 60);
      assert.equal(e.clumps.length, count, "detached fragments survive after their window disappears");
      assert.ok(e.clumps.some(c => c.y > c.sourceTopY));
      for (let i = 0; i < 70; i++) e._stepClumps(1 / 60);
      assert.equal(e.clumps.length, 0);
      assert.ok(e.windows[0].pile.total() > 0);
    }
    for (const mode of ["space", "reduced", "hidden", "fullscreen", "remap", "noWindows"]) {
      const { e, lower, sync } = ledgeScene(platform);
      const payload = { windows: [lower] };
      if (mode === "space") payload.spaceSwitched = true;
      if (mode === "reduced") e.reducedMotion = true;
      if (mode === "hidden") payload.occluders = [{ x: 0, y: 0, w: 1000, h: 600, zOrder: -1 }];
      if (mode === "fullscreen") payload.fullscreenActive = true;
      if (mode === "remap") payload.scaleFactor = 1.75;
      if (mode === "noWindows") e.setConfig({ snowOnWindows: false });
      sync(1020, {}, payload);
      assert.equal(e.clumps.length, 0, mode);
    }
  }
});

test("a confirmed window shift is applied once at draw time, including its occluder and the reversal", async () => {
  const { bindSnowOverlayStream } = await import("../src/snow-overlay.js");
  for (const platform of ["windows", "macos"]) {
    const { e, win, lower, pile } = ledgeScene(platform);
    const snapshots = (tsMs, x) => ({
      tsMs, windows: [{ ...win, x }, lower], occluders: [{ ...win, x }, { ...lower }],
    });
    let stream;
    await bindSnowOverlayStream({
      Channel: class {},
      async invoke(cmd, args) {
        if (cmd === "subscribe_snow_stream") stream = args.channel;
        else return { surfaces: snapshots(1020, 300) };
      },
    }, { engine: e, onPaused: () => {} });
    const paints = [];
    const loop = createSnowLoop({
      engine: e, renderer: { draw() { paints.push(e.windows[0].x); } },
      sizer: { sync: () => false }, raf: () => 1, readSize: () => ({}), now: () => 0,
    });
    const shift = (tsMs, x, override = {}) => stream.onmessage({
      type: "surfaceShift", payload: { tsMs, window: { ...win, x, ...override } },
    });
    shift(1023, 308);
    shift(1027, 316);
    shift(1024, 310);
    stream.onmessage({ type: "surfaces", payload: snapshots(1025, 290) });
    assert.equal(e.windows[0].x, 300, "IPC bursts do not step the world per packet");
    loop.frame(16);
    assert.equal(e._geometry.occluders[0].x, 316);
    assert.equal(e.rects.length, 2, "no duplicate occluder at the old position");
    assert.equal(e.windows[1].x, lower.x);
    assert.equal(e.windows[0].pile, pile);
    shift(1032, 304);
    loop.frame(32);
    shift(1038, 286);
    stream.onmessage({ type: "surfaces", payload: snapshots(1040, 300) });
    loop.frame(48);
    assert.deepEqual(paints, [316, 304, 300], "authoritative return wins even at previous origin");
    for (const overrides of [{ id: 3 }, { zOrder: 1 }, { w: 380 }, { h: 185 }, { y: NaN }]) {
      shift(1045, 400, overrides);
      e.flushSurfaceShift();
      assert.equal(e.windows[0].x, 300);
    }
    stream.onmessage({ type: "surfaces", payload: snapshots(1039, 250) });
    shift(1030, 123);
    e.flushSurfaceShift();
    assert.equal(e.windows[0].x, 300);
    shift(1050, 320);
    stream.onmessage({ type: "surfaces", payload: { tsMs: 1060, windows: [lower] } });
    loop.frame(64);
    assert.equal(e.windows[0].id, lower.id);
    assert.ok(e.clumps.some(c => c.detached), "a minimize still releases the old ledge");
  }
});

test("moving native geometry can paint on the next vsync in saver mode without changing idle cadence", () => {
  const { e, sync } = ledgeScene("windows", { saveBattery: true });
  const positions = [];
  const loop = createSnowLoop({
    engine: e, renderer: { draw() { positions.push(e.windows[0].x); } },
    sizer: { sync: () => false }, raf: () => 1, readSize: () => ({}), now: () => 0,
  });
  loop.frame(16);
  sync(1032, { x: 312 }, { moving: true });
  loop.frame(32);
  loop.frame(48);
  assert.deepEqual(positions, [280, 312]);
  assert.equal(loop.metrics.skipped, 1);
});

function stepCraft(e, seconds) {
  for (let i = 0; i < Math.ceil(seconds * 60); i++) e.step(1 / 60);
}

function rollTiers(e) {
  const w = e.workshop;
  for (let tier = 0; tier < 3; tier++) {
    const y = w.floor - 30;
    assert.equal(e.pointerDown(w.x - 21, y).kind, "track");
    for (const dx of [111, -21]) e.pointerMove(w.x + dx, y);
    assert.equal(w.progress, 1);
    e.pointerUp(w.x - 21, y);
    stepCraft(e, 0.44);
    assert.equal(w.stage, tier, "full balls wait to be picked up");
    assert.equal(e.pointerDown(w.x + w.u, w.floor - 18 - w.parts[tier].r).kind, "pickup");
    e.pointerMove(w.x - 91, w.centers[tier]);
    assert.equal(w.stage, tier, "a preview is not a drop");
    assert.equal(e.pointerUp(w.x - 91, w.centers[tier]), "stack");
    assert.equal(w.stage, tier + 1);
  }
}

test("manual workshop rolls and drops only with a left press; hat preview never commits itself", () => {
  for (const platform of ["windows", "macos"]) {
    for (const style of [0, 1, 2]) {
      const e = stackEngine({ desktopIconSpace: 3 });
      e.setPlatform(platform);
      assert.equal(e.workshop, null);
      assert.equal(e.trigger("snow_workshop"), false);
      e.setConfig({ interactiveMode: true });
      assert.equal(e.trigger("snow_workshop"), true);
      const w = e.workshop;
      const signal = [];
      const pointer = createSnowPointerController(e, {}, createHoverReporter(hit => signal.push(hit)));
      pointer.move(w.x, w.floor - 35);
      pointer.reportHover();
      assert.deepEqual(signal, [true]);
      pointer.move(w.x + 100, w.floor - 35);
      assert.equal(w.progress, 0);
      pointer.move(w.x, w.floor - 125);
      pointer.reportHover();
      assert.deepEqual(signal, [true, false]);
      rollTiers(e);
      const hx = w.x + 45 + (style - 1) * 56;
      pointer.move(hx, w.floor - 34);
      stepCraft(e, 1.2);
      assert.equal(w.hover, style);
      assert.equal(e.workshop, w);
      pointer.move(w.x, w.floor + 2);
      assert.equal(w.hover, -1);
      pointer.down(hx, w.floor - 34, 1);
      pointer.up(hx, w.floor - 34, 1);
      assert.equal(e.workshop, null);
      assert.deepEqual(e.balls.map(b => b.r), [24, 18, 15]);
      const [base, mid, head] = e.balls;
      assert.equal(base.y + base.r, 730);
      assert.equal(base.outfit, style);
      assert.ok(e.sparks.some(s => s.kind === ["star", "heart", "leaf"][style]));
      assert.ok(base.snowmanId === head.snowmanId && mid.on === base && head.on === mid);
      assert.equal(e.config.interactiveMode, false);
      assert.equal(e.pointerDown(head.x, head.y), null, "ordinary mode does not capture the next click");
      e.setConfig({ interactiveMode: true });
      assert.equal(e.pointerDown(head.x, head.y).kind, "snowman");
      const x = head.x;
      e.pointerMove(x + 26, head.y - 5);
      assert.equal(base.x, x + 26);
      assert.equal(head.x, base.x);
    }
  }
});

test("workshop feedback only follows committed left drops; hat choice immediately restores ordinary clicks", () => {
  for (const platform of ["windows", "macos"]) {
    const e = stackEngine({ interactiveMode: false, snowballsEnabled: true });
    e.setPlatform(platform);
    const feedback = [], hits = [];
    const p = createSnowPointerController(e, {}, createHoverReporter(hit => hits.push(hit)), kind => feedback.push(kind));
    assert.equal(e.trigger("snow_workshop"), false);
    e.setConfig({ interactiveMode: true });
    assert.equal(e.trigger("snow_workshop"), true);
    const w = e.workshop;
    const id = 19;
    const y = w.floor - 34;
    p.move(w.x, y);
    p.down(w.x, y, id, 2);
    p.move(w.x + 55, y, true, 2, id);
    p.up(w.x + 55, y, id, 2);
    assert.equal(w.progress, 0);
    w.progress = 1;
    let pickup = () => [w.x + w.u, w.floor - 18 - WORKSHOP_RADII[w.stage]];
    let [x, by] = pickup();
    p.down(x, by, id);
    p.up(w.x + 65, y, id); // wrong target
    p.down(x, by, id);
    p.captureLost(); // external focus or capture loss
    p.up(w.x - 91, w.centers[0], id);
    assert.deepEqual(feedback, []);
    for (let tier = 0; tier < 3; tier++) {
      w.progress = 1;
      [x, by] = pickup();
      p.down(x, by, id);
      p.up(w.x - 91, w.centers[tier], id + 1);
      assert.equal(e.workshop.stage, tier);
      p.up(w.x - 91, w.centers[tier], id);
      p.up(w.x - 91, w.centers[tier], id); // duplicate release
    }
    assert.deepEqual(feedback, ["placed", "placed", "placed"]);
    assert.equal(w.stage, 3);
    assert.equal(e.config.interactiveMode, true, "keep playing until the hat is picked");
    p.move(w.x + 45, y);
    p.down(w.x + 45, y, id);
    p.up(w.x + 45, y, id);
    p.up(w.x + 45, y, id);
    assert.deepEqual(feedback, ["placed", "placed", "placed", "completed"]);
    assert.equal(hits.at(-1), false);
    assert.equal(e.workshop, null);
    assert.equal(e.config.interactiveMode, false);
    p.down(w.x - 91, w.centers[2], id);
    assert.equal(e.dragging, false);
  }
});

test("snow track scrapes real piles only along the stroke, with assistance from landed window powder, never auto-completing", () => {
  for (const platform of ["windows", "macos"]) {
    const { e, win, sync } = ledgeScene(platform, { interactiveMode: true });
    e.trigger("snow_workshop");
    const w = e.workshop;
    sync(1050, { x: win.x + 34 });
    assert.equal(w.progress, 0, "airborne powder has not landed yet");
    stepCraft(e, 1.1);
    assert.equal(w.progress, 0);
    assert.ok(w.powder > 0 && w.powder <= 0.551);
    assert.ok(w.assist > 0);
    const pile = e.ground.pile;
    pile.h.fill(6);
    pile.touch();
    const before = pile.total();
    e.pointerMove(30, 45);
    e.pointerMove(w.x, w.floor - 18);
    assert.equal(pile.total(), before, "entering the track cannot scrape across the desktop");
    const start = w.progress;
    e.pointerDown(w.x, w.floor - 18);
    e.pointerMove(w.x + 15, w.floor - 18);
    assert.ok(pile.total() < before && w.progress - start > 15 / 228);
    assert.equal(pile.h[0], 6);
    assert.equal(e.balls.length, 0);
    assert.equal(w.stage, 0);
  }
});

test("workshop respects desktop exclusions, display changes, reduced motion, fullscreen, and quick build fallback", () => {
  const e = stackEngine({ desktopIconSpace: 3, interactiveMode: true });
  e.setPlatform("windows");
  e.reducedMotion = true;
  e.trigger("build_snowman");
  e.trigger("snow_workshop");
  const w = e.workshop;
  e.syncSurfaces({ screenW: 1050, screenH: 600, scaleFactor: 1.75, windows: [], dock: { x: 0, y: 565.25, w: 1050, h: 35, side: "bottom" } });
  assert.ok(w.x - 140 >= e.snowBounds.left && w.x + 140 <= e.snowBounds.right);
  assert.equal(w.floor, 565.25);
  e.pointerDown(w.x, w.floor - 35);
  e.pointerMove(w.x + 15, w.floor - 35);
  assert.ok(w.progress > 0);
  e.setEnvironment({ fullscreenActive: true });
  const before = w.progress;
  e.pointerMove(w.x + 82, w.floor - 35);
  stepCraft(e, 0.5);
  assert.equal(w.progress, before);
  e.setEnvironment({ fullscreenActive: false });
  assert.equal(e.config.interactiveMode, false);
  e.pointerMove(w.x, w.floor - 35);
  assert.equal(w.progress, before);
  e.setConfig({ interactiveMode: true });
  rollTiers(e);
  e.pointerDown(w.x - 11, w.floor - 30);
  e.pointerUp(w.x - 11, w.floor - 30);
  assert.equal(e.balls.filter(b => b.outfit === 0).length, 3);
  assert.equal(e.balls.filter(b => b.outfit == null).length, 3);
  assert.equal(e.sparks.length, 0);
  assert.equal(e.config.interactiveMode, true);
  e.trigger("snow_workshop");
  e.trigger("close_workshop");
  assert.equal(e.workshop, null);
  assert.equal(e.balls.length, 6);
  e.trigger("snow_workshop");
  e.trigger("clear_snow");
  assert.equal(e.workshop, null);
  assert.equal(e.balls.length, 0);
  e.trigger("snow_workshop");
  e.setConfig({ snowballsEnabled: false });
  assert.equal(e.workshop, null);
  assert.equal(e.trigger("snow_workshop"), false);
  e.setConfig({ snowballsEnabled: true });
  e.trigger("snow_workshop");
  e.setConfig({ enabled: false });
  assert.equal(e.workshop, null);
});

test("workshop renders its guidance and three hat samples only when requested, reusing the existing atlas", () => {
  const e = stackEngine({ saveBattery: true, interactiveMode: true });
  const log = [];
  const atlas = new SpriteAtlas({ makeCanvas: fakeCanvasFactory, scale: 2 }).bake();
  const renderer = new SnowRenderer(recordingCtx(log), e, { atlas, dpr: 2 });
  renderer.draw();
  assert.equal(log.some(row => row[0] === "fillText"), false);
  log.length = 0;
  e.trigger("snow_workshop");
  renderer.draw();
  assert.ok(log.some(row => row[1] === "左键按住左右滚"));
  rollTiers(e);
  renderer.draw();
  for (const label of ["圣诞", "麋鹿", "奶蛙"]) assert.ok(log.some(row => row[1] === label));
  assert.equal(log.some(row => row[0] === "createRadialGradient" || row[0] === "set:shadowBlur"), false);
  assert.equal(e.flakes.length, BATTERY_FLAKE_CAP);
});

test("replaying a workshop replaces only its own completed snowman and small displays never start a hidden round", () => {
  const e = stackEngine({ saveBattery: true, interactiveMode: true });
  e.trigger("build_snowman");
  const original = e.balls[0];
  for (let i = 0; i < 10; i++) {
    e.trigger("snow_workshop");
    rollTiers(e);
    const w = e.workshop;
    e.pointerDown(w.x - 11, w.floor - 30);
    e.pointerUp(w.x - 11, w.floor - 30);
    assert.equal(e.workshop, null);
    assert.equal(e.balls.length, 6);
    assert.equal(e.balls[0], original);
    assert.equal(e.sparks.length, 0);
  }
  e.resize(261, 400);
  assert.equal(e.trigger("snow_workshop"), false);
  assert.equal(e.workshop, null);
});

test("free play: only a left stroke over real snow rolls one ball; release freezes, then pick up and stack", () => {
  for (const platform of ["macos", "windows"]) {
    const e = stackEngine({ snowballsEnabled: true, christmasTreesEnabled: false });
    e.setPlatform(platform);
    const pile = e.dock.pile;
    pile.h.fill(10);
    const pointer = createSnowPointerController(e, {}, createHoverReporter(() => {}));
    for (let i = 0; i < 30; i++) pointer.move(420 + i * 6, 725);
    assert.equal(e.balls.length, 0);
    e.setConfig({ interactiveMode: true });
    assert.equal(e.hitTest(460, 730), null);
    assert.equal(e.hitTest(460, 716), null);
    pointer.down(450, 725, 1, 2);
    pointer.move(460, 725, true, 2, 1);
    pointer.up(460, 725, 1, 2);
    assert.equal(e.balls.length, 0);
    for (const [from, to] of [[350, 460], [535, 610], [730, 775]]) {
      pointer.down(from, 725, 1);
      assert.equal(e.press.hit.kind, "roll");
      pointer.move(from + 6, 725, true, 1, 1);
      const b = e.balls.at(-1);
      pointer.move(to + 25, 725);
      assert.equal(b.x, from + 6, "stale global hover cannot move the stroke");
      pointer.move(to, 725, true, 1, 1);
      pointer.up(to, 725, 1);
      assert.equal(e.dragging, false);
      const r = b.r;
      pointer.move(to + 12, 725, true, 0, 1);
      assert.deepEqual([b.x, b.r], [to, r]);
    }
    assert.equal(e.balls.length, 3);
    const [base, mid, head] = e.balls;
    for (const [a,b] of [[mid,base],[head,mid]]) {
      pointer.down(a.x,a.y,1);
      assert.ok(a.held);
      pointer.move(b.x, stackedY(b, a), true, 1, 1);
      assert.equal(e.stackTarget(a), b);
      assert.equal(a.on, null);
      pointer.up(b.x, stackedY(b,a), 1);
      assert.equal(a.on,b);
    }
    assert.equal(head.snowmanId, base.snowmanId);
    assert.ok(head.snowmanId);
  }
});

test("a paused workshop no longer steals ordinary snow after the next explicit play session", () => {
  for (const platform of ["macos", "windows"]) {
    const e = stackEngine({ interactiveMode: true, snowballsEnabled: true, christmasTreesEnabled: false });
    e.setPlatform(platform);
    e.dock.pile.h.fill(10);
    e.trigger("snow_workshop");
    const w = e.workshop, y = w.floor - 30;
    const sent = [];
    const p = createSnowPointerController(e, {}, createHoverReporter(hit => sent.push(hit)));
    p.move(w.x, y);
    assert.deepEqual(sent, [true], "first move reports even before the next paint");
    p.down(w.x, y, 1);
    p.move(w.x + 32, y, true, 1, 1);
    const partial = w.progress;
    assert.ok(partial > 0 && partial < 1);
    e.setEnvironment({ interactiveMode: false });
    p.cancel();
    p.move(350, 725);
    p.down(350, 725, 1);
    p.move(380, 725, true, 1, 1);
    assert.deepEqual(sent, [true, false]);
    assert.equal(e.balls.length, 0);
    e.setConfig({ interactiveMode: true });
    p.move(350, 725);
    p.move(355, 725);
    assert.deepEqual(sent, [true, false, true], "no per-frame IPC");
    assert.equal(e.balls.length, 0, "hover still does not roll snow");
    assert.equal(e.hitTest(w.x, w.floor - 4), null, "no interaction with snow hidden under the workshop");
    for (const x of [350, 765]) {
      p.down(x, 725, 1);
      p.move(x + 38, 725, true, 1, 1);
      p.up(x + 38, 725, 1);
    }
    assert.equal(e.balls.length, 2);
    const [b, a] = e.balls;
    p.down(a.x, a.y, 2);
    assert.equal(a.held, true);
    const top = stackedY(b, a);
    p.move(b.x, top, true, 1, 2);
    p.up(b.x, top, 2);
    assert.equal(a.on, b, "a desktop drag belongs to the ball, not to the workshop");
    assert.equal(a.held, false);
    assert.equal(w.progress, partial);
    p.move(w.x, y);
    p.down(w.x, y, 3);
    p.move(w.x + 32, y, true, 1, 3);
    p.up(w.x + 32, y, 3);
    assert.ok(w.progress > partial);
    assert.equal(e.balls.length, 2);
    p.move(w.x, w.floor + 1);
    assert.equal(sent.at(-1), false, "Dock stays click-through before the next paint");
  }
});

test("capture loss, missing left button or a blocked taskbar end a stroke and retain an unfinished craft", () => {
  for (const mode of ["taskbar", "buttons", "capture", "timeout", "cancel"]) {
    const e=stackEngine({interactiveMode:true});
    e.trigger("snow_workshop");
    const w=e.workshop;
    const p=createSnowPointerController(e,{},createHoverReporter(()=>{}));
    p.down(w.x, w.floor-30, 9);
    p.move(w.x+40,w.floor-30,true,1,9);
    const progress=w.progress;
    assert.ok(progress>0);
    if(mode==="taskbar") p.move(w.x,w.floor+1);
    if(mode==="buttons") p.move(w.x,w.floor-30,true,0,9);
    if(mode==="capture") p.captureLost();
    if(mode==="timeout") e.setConfig({interactiveMode:false});
    if(mode==="cancel") p.cancel();
    p.move(w.x+72,w.floor-30,true,1,9);
    assert.equal(w.progress,progress);
    assert.equal(e.dragging,false);
  }
});

test("Escape preserves the rolled ball without accepting a late drop, then start resumes it", () => {
  const e = stackEngine({ interactiveMode: true });
  e.trigger("snow_workshop");
  const w = e.workshop;
  const y = w.floor - 32;
  e.pointerDown(w.x - 21, y);
  e.pointerMove(w.x + 111, y);
  e.pointerMove(w.x - 21, y);
  e.pointerUp(w.x - 21, y);
  assert.equal(w.progress, 1);
  e.pointerDown(w.x + w.u, w.floor - 18 - w.parts[0].r);
  e.pointerMove(w.x - 91, w.centers[0]);
  assert.ok(w.carry);
  e.setConfig({ interactiveMode: false });
  assert.equal(w.carry, null);
  assert.equal(e.pointerUp(w.x - 91, w.centers[0]), null);
  assert.equal(w.stage, 0);
  e.setConfig({ interactiveMode: true });
  assert.equal(e.trigger("snow_workshop"), true);
  assert.equal(e.workshop, w);
  assert.equal(w.progress, 1);
  assert.equal(e.pointerDown(w.x + w.u, w.floor - 18 - w.parts[0].r).kind, "pickup");
  assert.equal(e.pointerUp(w.x - 91, w.centers[0]), "stack");
});

const NIGHT_SCENE = {
  screenW: 1280, screenH: 720, workAreaTop: 25, occluders: [], tsMs: 1000,
  windows: [
    { id: 11, x: 102, y: 241, w: 304, h: 229, zOrder: 0 },
    { id: 12, x: 477, y: 163, w: 254, h: 188, zOrder: 1 },
    { id: 13, x: 799, y: 290, w: 275, h: 161, zOrder: 2 },
  ],
  dock: { x: 360, y: 670, w: 560, h: 50, side: "bottom" },
};

function postEngine(extra = {}) {
  const e = new SnowEngine({ enabled: true, autoClear: false, ...extra });
  e.resize(1280, 720);
  e.syncSurfaces(NIGHT_SCENE);
  return e;
}

test("night post delivers to three real ledges without arming the pointer; only explicit interaction opens a parcel early", () => {
  for (const interactiveMode of [true, false]) {
    const e = postEngine({ interactiveMode });
    assert.equal(e.night, null);
    assert.equal(e.trigger("night_route"), true);
    const { stops } = e.night;
    assert.deepEqual(stops.map(s => s.surfaceId), [11, 12, 13]);
    assert.equal(e.flight.night, true);
    stepCraft(e, 3.7);
    const gift = e.gifts.find(g => g.delivery === stops[0]);
    assert.ok(gift?.landed && gift.opened == null);
    assert.notEqual(e.hitTest(gift.x, gift.y + 1)?.kind, "gift");
    assert.equal(e.pointerDown(gift.x, gift.y - 10)?.kind, interactiveMode ? "gift" : undefined);
    assert.equal(stops[0].openAt != null, interactiveMode);
    assert.equal(e.config.interactiveMode, interactiveMode);
    assert.equal(e.press, null);
    stepCraft(e, 7);
    assert.ok(stops.every(s => s.live && s.openAt != null && s.ringAt != null));
    assert.ok(stops[0].openAt < stops[1].openAt && stops[1].openAt < stops[2].openAt);
    assert.ok(e.bulbs.some(b => b.ringAt != null));
    assert.equal(e.flight, null);
    assert.equal(e.gifts.length, 0);
    stepCraft(e, 13.5);
    assert.equal(e.night, null);
    assert.ok(e.bulbs.every(b => b.ringAt == null));
  }
});

test("the village follows moving ledges, relays real shedding, and never floats over a removed window", () => {
  const e = postEngine();
  e.trigger("night_route");
  stepCraft(e, 11);
  const stop = e.night.stops[0];
  const before = stop.x, last = stop.ringAt;
  e.surfaceById(stop.surfaceId).pile.h.fill(10);
  const windows = NIGHT_SCENE.windows.map(w => w.id === 11 ? { ...w, x: w.x + 42 } : w);
  e.syncSurfaces({ ...NIGHT_SCENE, tsMs: 1040, windows });
  assert.equal(stop.x, before + 42);
  assert.ok(stop.ringAt > last);
  e.syncSurfaces({ ...NIGHT_SCENE, tsMs: 1110, windows: windows.slice(1) });
  assert.equal(stop.live, false);
  assert.equal(e.night.stops[1].live, true);
  e.trigger("clear_snow");
  assert.equal(e.night, null);
  assert.equal(e.flight, null);
});

test("wind ripples across a fixed population; low power or reduced motion switches night post to a quiet still town", () => {
  const e = postEngine({ targetFlakes: 340 });
  stepCraft(e, 2.5);
  assert.equal(e.flakes.length, 340);
  assert.equal(e._env.front, true);
  assert.ok(e.bulbs.some(b => b.gust) && e.bulbs.some(b => !b.gust));
  e.trigger("night_route");
  stepCraft(e, 2.8);
  assert.ok(e.gifts.some(g => g.delivery));
  e.setConfig({ saveBattery: true });
  e.step(1 / 60);
  assert.equal(e.flight, null);
  assert.equal(e.trail.length, 0);
  assert.equal(e.gifts.length, 0);
  assert.ok(e.night.stops.every(s => s.live && s.openAt != null));
  assert.ok(e.flakes.length <= BATTERY_FLAKE_CAP);
  const quiet = postEngine();
  quiet.reducedMotion = true;
  quiet.trigger("night_route");
  stepCraft(quiet, 2);
  assert.equal(quiet._env.front, false);
  assert.ok(quiet.bulbs.every(b => !b.gust && !b.glow));
  assert.equal(quiet.flight, null);
  assert.equal(quiet.gifts.length, 0);
  assert.ok(quiet.night.still);
  quiet.setConfig({ enabled: false });
  assert.equal(quiet.night, null);
});

test("top lamps stay on by default; optional ledge bulbs and a lazily baked village always sit behind the snow", () => {
  const e = postEngine({ saveBattery: true });
  const renderer = new SnowRenderer(recordingCtx([]), e, { atlas: new SpriteAtlas({ makeCanvas: fakeCanvasFactory }).bake() });
  renderer.draw();
  assert.equal(renderer._town, null);
  assert.deepEqual(e.garlands.map(g => g.key), ["top"]);
  e.setConfig({ windowGarlands: true });
  assert.equal(e.garlands.length, 4);
  for (const g of e.garlands) if (g.winId != null) assert.ok(g.y0 <= e.surfaceById(g.winId).topY - 18);
  const order = [];
  for (const name of ["drawGarlands", "drawSnowTown", "drawPile"]) {
    const draw = renderer[name].bind(renderer);
    renderer[name] = (...args) => { order.push(name); draw(...args); };
  }
  e.trigger("night_route");
  renderer.draw();
  const sheet = renderer._town;
  assert.ok(sheet);
  assert.deepEqual(order.slice(0, 3), ["drawGarlands", "drawSnowTown", "drawPile"]);
  renderer.draw();
  assert.equal(renderer._town, sheet);
  e.setConfig({ garlandsEnabled: false });
  assert.equal(e.garlands.length, 0);
  e.trigger("stop_night_route");
  renderer.draw();
  assert.equal(renderer._town, null);
  e.setEnvironment({ fullscreenActive: true });
  assert.equal(e.trigger("night_route"), false);
  assert.equal(e.night, null);
});

test("passive shelf needs real painted snow and a held stroke, and leaves the explicit workshop intact", () => {
  for (const platform of ["macos", "windows"]) {
    const e = stackEngine({ snowballsEnabled: true, christmasTreesEnabled: false });
    e.setPlatform(platform);
    let now = 1000, pathOK = true, probes = 0;
    const p = e.dock.pile;
    const ctx = { save() {}, restore() {}, setTransform() {},
      isPointInPath(path, x, y) { probes++; return pathOK && path.snow && x >= 0 && y < 0 && y >= -10; } };
    const renderer = { ctx, cache: new WeakMap() };
    const player = createDockStrokePlayer(e, renderer, () => now);
    const paint = h => {
      p.h.fill(h); p.touch();
      renderer.cache.set(p, { version: p.version, total: h * p.n, body: { snow: !!h } });
      player.paint();
    };
    const packet = (id, x, start = [450, 725]) => ({
      id, point: [x, 725], start, tsMs: now, downMs: now - 12, shelf: [300, 730, 600, 64],
    });
    paint(0);
    now += 20;
    assert.equal(player.move(packet(1, 468)), false);
    paint(10);
    assert.equal(player.move(packet(2, 468)), false, "never start from a formerly bare surface");
    now += 100; paint(10); now += 20;
    pathOK = false;
    assert.equal(player.move(packet(3, 468)), false, "path must contain the pressed point");
    pathOK = true;
    assert.equal(player.move(packet(4, 468, [450, 730])), false);
    assert.equal(player.move(packet(5, 468, null)), false);
    assert.equal(player.move(packet(6, 600)), false);
    assert.equal(player.move({ ...packet(7, 468), tsMs: now - 700 }), false);
    e._geometry.interactionExclusions.push({ x: 460, y: 720, w: 1, h: 10 });
    assert.equal(player.move(packet(8, 468)), false);
    e._geometry.interactionExclusions.length = 0;
    assert.equal(e.balls.length, 0);
    const start = packet(9, 468);
    assert.equal(player.move(start), true);
    const b = e.balls[0], r = b.r;
    assert.ok(b.resting && b.surfaceId === "dock" && !e.dragging && !e.config.interactiveMode);
    for (const x of [480, 482, 490, 512]) {
      now += 15;
      assert.equal(player.move({ ...start, start: null, point: [x, 725], tsMs: now }), true);
    }
    assert.equal(e.balls.length, 1);
    assert.ok(b.r > r && b.x === 512);
    player.move(null);
    e.pointerMove(565, 725);
    assert.equal(player.move({ ...start, start: null, point: [580, 725], tsMs: now }), false);
    assert.equal(b.x, 512);
    assert.equal(player.move(start), false, "released stroke cannot be replayed");
    assert.ok(probes > 1);
    e.setConfig({ interactiveMode: true });
    e.trigger("snow_workshop");
    const w = e.workshop;
    w.progress = .41;
    assert.equal(player.move(packet(12, 460)), false);
    e.setConfig({ interactiveMode: false });
    now += 100; paint(10); now += 20;
    assert.equal(player.move(packet(13, w.x + 15, [w.x, 725])), false);
    assert.equal(w.progress, .41);
    e.festival.hidden = true;
    assert.equal(player.move(packet(14, 756, [730, 725])), false);
    e.festival.hidden = false;
    now += 500;
    assert.equal(player.move(packet(15, 750, [724, 725])), false, "stalled renderer");
    assert.equal(e.balls.length, 1);
  }
});

test("direct roll waits for horizontal travel through valid painted snow after initial jitter", () => {
  for (const platform of ["macos", "windows"]) {
    const e = stackEngine({ snowballsEnabled: true, christmasTreesEnabled: false });
    e.setPlatform(platform);
    const p = e.dock.pile;
    const ctx = { save() {}, restore() {}, setTransform() {},
      isPointInPath(path, x, y) { return y < 0 && y >= -12; } };
    const renderer = { ctx, cache: new WeakMap() };
    const player = createDockStrokePlayer(e, renderer, () => 1000);
    p.h.fill(12); p.touch();
    renderer.cache.set(p, { version: p.version, total: p.total(), body: {} });
    player.paint();
    const move = (id, point, start = null) => player.move({
      id, start, point, tsMs: 1000, downMs: 1000, shelf: [300, 730, 600, 64],
    });
    const mass = p.total();
    assert.equal(move(1, [450, 721], [450, 724]), false);
    assert.equal(move(1, [450, 728]), false);
    player.move(null);
    assert.equal(move(2, [452, 727], [450, 724]), false);
    assert.equal(move(2, [451, 710]), false);
    assert.equal(move(2, [500, 724]), false, "leaving the paint cancels pending play");
    assert.equal(p.total(), mass);
    assert.equal(move(3, [452, 727], [450, 724]), false);
    assert.equal(move(3, [453, 724]), true, "count horizontal travel from down, not last jitter");
    player.move(null);
    assert.equal(move(4, [550, 721], [550, 724]), false);
    assert.equal(move(4, [600, 724]), true);
    assert.equal(e.balls.length, 2);
  }
});

test("passive Explorer desktop: a delayed first move remembers painted snow, then two left lifts build a snowman", () => {
  const e = new SnowEngine({ enabled: true, snowballsEnabled: true, christmasTreesEnabled: false });
  e.setPlatform("windows");
  e.resize(1200, 800);
  const dock = { x: 0, y: 752, w: 1200, h: 48, side: "bottom", cornerRadius: 0 };
  e.syncSurfaces({ tsMs: 1000, screenW: 1200, screenH: 800, scaleFactor: 1.5,
    dock, windows: [], occluders: [], interactionExclusions: [dock] });
  let now = 1000;
  const p = e.dock.pile;
  const ctx = { save() {}, restore() {}, setTransform() {},
    isPointInPath(path, x, y) { return y < 0 && y >= -path.h; } };
  const renderer = { ctx, cache: new WeakMap() };
  const player = createDockStrokePlayer(e, renderer, () => now);
  const paint = () => {
    now += 90;
    renderer.cache.set(p, { version: p.version, total: p.total(), body: { h: p.h[0] } });
    player.paint();
  };
  const move = (id, downMs, start, point) => player.move({
    id, start, point, tsMs: now, downMs, shelf: [0, 752, 1200, 48],
  });
  paint();
  const bare = now + 2;
  p.h.fill(12); p.touch();
  for (let i = 0; i < 11; i++) paint();
  assert.equal(move(1, bare, [350, 747], [420, 747]), false, "snow that arrived after down is not a hit");
  const roll = (id, x) => {
    const down = now + 2;
    for (let i = 0; i < 11; i++) paint();
    assert.equal(move(id, down, [x - 70, 747], [x, 747]), true);
    player.move(null);
    paint();
  };
  roll(2, 420); roll(3, 530); roll(4, 640);
  assert.equal(e.balls.length, 3);
  const [base, mid, head] = e.balls;
  const lift = (id, ball, onto, commit) => {
    const down = now;
    const { x, y } = ball;
    assert.equal(move(id, down, [x, y], [x, y - 22]), true, "lift an existing ball on fresh left drag");
    assert.ok(ball.held);
    const ty = onto.y - onto.r - ball.r * .82;
    for (let i = 1; i <= 4; i++) {
      paint();
      assert.equal(move(id, down, null, [x + (onto.x - x) * i / 4, y - 22 + (ty - y + 22) * i / 4]), true);
    }
    assert.equal(player.drop(id - 1), false, "no stale release");
    if (commit) assert.equal(player.drop(id), true);
    player.move(null);
    if (!commit) assert.deepEqual([ball.x, ball.y, ball.on], [x, y, null]);
    assert.equal(ball.held, false);
    paint();
  };
  lift(5, mid, base, false);
  lift(6, mid, base, true);
  assert.strictEqual(mid.on, base);
  lift(7, head, mid, true);
  assert.ok(base.snowmanId && e.balls.every(b => b.snowmanId === base.snowmanId));
  assert.ok(!e.dragging && !e.config.interactiveMode && !e.workshop);
});

test("Windows taskbar snow sits behind foreground app bodies without deleting its pile", () => {
  const e = stackEngine({ interactiveMode: true, snowballsEnabled: true,
    christmasTreesEnabled: false, garlandsEnabled: false });
  e.setPlatform("windows");
  const dock = { x: 0, y: 744, w: 1200, h: 56, side: "bottom", cornerRadius: 0 };
  const windows = [
    { id: 7, x: 195, y: 90, w: 620, h: 682, zOrder: 0, cornerRadius: 4 },
    { id: 9, x: 615, y: 170, w: 315, h: 586, zOrder: 2, cornerRadius: 8 },
  ];
  const popup = { x: 1000, y: 710, w: 90, h: 43, zOrder: 1 };
  const sync = (tsMs, activeWindows, occluders) => e.syncSurfaces({
    tsMs, screenW: 1200, screenH: 800, scaleFactor: 1.5,
    dock, windows: activeWindows, occluders, interactionExclusions: [dock],
  });
  sync(1080, windows, [popup]);
  const pile = e.dock.pile;
  pile.h.fill(12);
  pile.touch();
  assert.equal(e.surfaceZ(e.dock), -Infinity, "leave existing object/collision priority intact");
  assert.equal(e.pileZ(e.dock), Infinity);
  const y = 738, ys = 746;
  for (const x of [240, 750, 895, 1040]) assert.equal(e.hitTest(x, y), null);
  for (const x of [140, 950, 1140]) assert.equal(e.hitTest(x, y)?.target, e.dock);
  assert.equal(e.hitTest(140, ys), null, "the OS shelf below never becomes an input surface");
  const log = [], renderer = new SnowRenderer(recordingCtx(log), e, { dpr: 1.5, atlas: {} });
  renderer.setView(1200, 800, 1.5);
  renderer.draw();
  for (const r of [...windows, popup]) assert.ok(log.some(a =>
    a[0] === "rect" && a[1] === r.x && a[2] === r.y && a[3] === r.w && a[4] === r.h));
  const cx = x => Math.floor(x / pile.pitch);
  assert.ok(e._roll(150, 950, y), "ordinary snow is still rollable after an app hides the middle");
  assert.equal(pile.h[cx(410)], 12, "fast drag cannot scrape hidden snow");
  assert.ok(pile.h[cx(180)] < 12, "exposed snow is still scraped");
  const mass = pile.total();
  sync(1140, [], []);
  assert.strictEqual(e.dock.pile, pile);
  assert.equal(pile.total(), mass, "reveal the same snow after the window closes");
  assert.equal(e.hitTest(410, y)?.target, e.dock);
  e.setPlatform("macos");
  assert.equal(e.pileZ(e.dock), -Infinity, "leave macOS Dock priority and round-shoulder draw unchanged");
});

test("Windows taskbar trees, balls, plows and gifts stay behind app bodies, including edge hit tests", () => {
  const e = stackEngine({ interactiveMode: true, snowballsEnabled: true,
    christmasTreesEnabled: true, christmasTreePlacement: 0, garlandsEnabled: false });
  e.setPlatform("windows");
  const dock = { x: 0, y: 744, w: 1200, h: 56, side: "bottom", cornerRadius: 0 };
  const sync = (tsMs, windows = [], occluders = []) => e.syncSurfaces({
    tsMs, screenW: 1200, screenH: 800, scaleFactor: 1.5,
    dock, windows, occluders, interactionExclusions: [dock],
  });
  sync(1080);
  const t = e.trees.find(tree => tree.slot === "dock-r");
  assert.equal(e.hitTest(t.x, t.y - 40)?.target, t);
  const cover = { id: 9, x: t.x - 3, y: 200, w: 440, h: 556, zOrder: 0 };
  const popup = { x: 444, y: 684, w: 164, h: 91, zOrder: 1 };
  sync(1100, [cover], [popup]);
  const ball = { x: 600, y: 720, r: 19, resting: true, surfaceId: "dock", rot: 0 };
  e.balls.push(ball);
  const prop = { x: 458, y: 737, landed: true, surfaceId: "dock", rot: 0, variant: 1 };
  e.gifts.push(prop);
  e._launchPlow(0);
  e.plows = e.plows.filter(a => a.kind === "dock");
  e.plows[0].x = 540;
  assert.equal(e.hitTest(t.x + 6, t.y - 40), null, "covered branch");
  assert.equal(e.hitTest(t.x - 8, t.y - 40)?.target, t, "exposed branch when trunk is hidden");
  assert.equal(e.hitTest(ball.x + 4, ball.y), null, "covered snowball");
  assert.equal(e.hitTest(ball.x + 11, ball.y)?.target, ball);
  assert.equal(e.hitTest(prop.x, prop.y - 10), null, "covered gift");
  assert.equal(e._nightSite(e.dock, 0.42), null, "no delivery inside a popup");
  const log = [];
  const atlas = new SpriteAtlas({ makeCanvas: fakeCanvasFactory }).bake();
  const r = new SnowRenderer(recordingCtx(log), e, { dpr: 1.5, atlas });
  r.setView(1200, 800, 1.5);
  for (const [draw, target] of [["drawTrees", cover], ["drawBalls", popup], ["drawPlows", popup], ["drawGifts", popup]]) {
    log.length = 0;
    r[draw]();
    assert.ok(log.some(([op, x, y, w, h]) => op === "rect" && x === target.x && y === target.y &&
      w === target.w && h === target.h), draw);
    assert.ok(log.some(([op, rule]) => op === "clip" && rule === "evenodd"), draw);
  }
  sync(1140);
  assert.equal(e.hitTest(t.x, t.y - 40)?.target, t);
  assert.equal(e.hitTest(prop.x, prop.y - 10)?.target, prop);
  assert.equal(e._nightSite(e.dock, 0.42).z, Infinity);
  sync(1160, [], [popup]);
  e.setConfig({ snowOnDock: false });
  e._stepPlows(1 / 60);
  assert.equal(e.surfaceById("dock"), null);
  assert.ok(e.plows[0].tip != null);
  log.length = 0;
  r.drawPlows();
  assert.ok(log.some(([op, rule]) => op === "clip" && rule === "evenodd"), "tipping plow stays behind the popup");
  e.plows = [];
  e._spark("spray", 539, 710, 0, 0, 1, "#FFFFFF");
  log.length = 0;
  r.drawPlows();
  assert.ok(log.some(([op, rule]) => op === "clip" && rule === "evenodd"), "no orphan spray on top of apps");
});

test("foreground drag below a pinned window moves its own occluder on the next frame", () => {
  const e = stackEngine({ christmasTreesEnabled: false });
  e.setPlatform("windows");
  const pin = { id: 1, x: 90, y: 108, w: 175, h: 205, zOrder: 0 };
  const win = { id: 2, x: 190, y: 200, w: 480, h: 310, zOrder: 1 };
  const windows = [pin, win];
  e.syncSurfaces({ tsMs: 1050, windows, occluders: windows, screenW: 1200, screenH: 800 });
  const surf = e.windows[1], pile = surf.pile;
  const paints = [];
  const loop = createSnowLoop({
    engine: e, renderer: { draw() { paints.push(e.windows[1].x); } },
    sizer: { sync: () => false }, raf: () => 1, readSize: () => ({}), now: () => 0,
  });
  for (const [i, x] of [205, 221, 297, 233, 190].entries()) {
    const tsMs = 1052 + i * 15;
    e.queueSurfaceShift({ tsMs, window: { ...win, x: x - 5 } });
    e.queueSurfaceShift({ tsMs: tsMs + 1, window: { ...win, x } });
    loop.frame(16 + i * 16);
    assert.equal(e.windows[0].x, pin.x);
    assert.equal(e._geometry.occluders[0].x, pin.x);
    assert.equal(e._geometry.occluders[1].x, x);
    assert.equal(e.windows[1].pile, pile);
    assert.equal(!!pile.occ[0], x < pin.x + pin.w);
  }
  assert.deepEqual(paints, [205, 221, 297, 233, 190]);
});

test("a broad Windows window keeps a fixed, uneven snowbank at saturation without thinning the measured shoulder", () => {
  const make = (platform, id = 7) => {
    const e = new SnowEngine({ enabled: true, driftDepth: 32 });
    e.setPlatform(platform);
    e.resize(1920, 1000);
    e.syncSurfaces({
      screenW: 1920, screenH: 1000, workAreaTop: 0, windows: [
        { id, x: 12, y: 126, w: 1896, h: 770, cornerRadius: 8, zOrder: 0 },
      ], occluders: [], dock: null, tsMs: 100,
    });
    return e;
  };
  const win = make("windows"), mac = make("macos");
  const a = win.windows[0].pile, b = mac.windows[0].pile;
  const inner = [...a.caps.slice(38, -38)];
  assert.ok(Math.max(...inner) - Math.min(...inner) > 9, "too flat at 1900 CSS px");
  const oldWin = new Pile(a.width, a.maxH, { cornerRadius: 8, inset: win.inset });
  assert.deepEqual(a.baseY, oldWin.baseY, "do not change geometric support");
  assert.deepEqual(a.caps.slice(0, 3), oldWin.caps.slice(0, 3), "keep the measured lip");
  assert.deepEqual(a.caps, make("windows").windows[0].pile.caps);
  assert.notDeepEqual(a.caps, make("windows", 169).windows[0].pile.caps);
  assert.ok(b.caps[100] === b.caps[310], "macOS unchanged");
  a.h.set(a.caps);
  const full = a.total();
  for (let frame = 0; frame < 90; frame++) a.relax();
  assert.ok(Math.abs(a.total() - full) < 1e-8, "filled target columns never eat transferred snow");
});

test("calm Windows settlement peels off a little visible powder without losing mass or changing drag paths", () => {
  const e = new SnowEngine({ enabled: true, driftDepth: 32, interactiveMode: false });
  e.setPlatform("windows");
  e.resize(1920, 1000);
  const windows = [{ id: 7, x: 12, y: 126, w: 1896, h: 765, cornerRadius: 8, zOrder: 2 }];
  const payload = { screenW: 1920, screenH: 1000, workAreaTop: 0, windows, occluders: [], dock: null, tsMs: 100 };
  e.syncSurfaces(payload);
  const p = e.windows[0].pile;
  const kernelMass = SPREAD_KERNEL.reduce((sum, pair) => sum + pair[1], 0);
  e.t = 2;
  p.h.fill(.8);
  e._settleWindowLedges();
  assert.equal(e.clumps.length, 0, "thin bank does not shed");
  p.h.set(p.caps);
  const full = p.total();
  e.windows[0].ledgeTouched = e.t;
  e._settleWindowLedges();
  assert.equal(e.clumps.length, 0, "motion earns a quiet period");
  e.t += 1.2;
  e.drag = {};
  e._settleWindowLedges();
  assert.equal(e.clumps.length, 0, "manual play owns the stage");
  e.drag = null;
  e.config.saveBattery = true;
  e._settleWindowLedges();
  assert.equal(e.clumps.length, 0, "save battery");
  e.config.saveBattery = false;
  e.rects.unshift({ x: 0, y: 80, w: 1920, h: 70, zOrder: 1, kind: "occluder" });
  e._settleWindowLedges();
  assert.equal(e.clumps.length, 0, "foreground windows cover the shoulders even with stale pile columns");
  e.rects.shift();
  e._settleWindowLedges();
  assert.ok(e.clumps.length >= 2 && e.clumps.length <= 4);
  assert.equal(e.clumps.some(c => !c.ledge || !c.settledLedge || c.ignoreId !== windows[0].id), false);
  assert.ok(Math.abs(p.total() + kernelMass * e.clumps.reduce((n, c) => n + c.deposit, 0) - full) < 1e-8);
  assert.ok(p.total() > full * .98, "retain the original bank");
  assert.ok(e._calmAt >= e.t + 2.7, "bounded cadence");
  const clump = e.clumps[0], y = clump.y;
  for (let i = 0; i < 15; i++) e._stepClumps(1 / 60);
  assert.ok(clump.y > y + 4, "particle follows the existing gravity path");
  e.clumps = Array.from({ length: MAX_CLUMPS - 9 }, () => ({}));
  e._settleWindowLedges();
  assert.equal(e.clumps.length, MAX_CLUMPS - 9, "reserve room for normal effects");
});

test("fullscreen snapshots preserve desktop piles until fresh geometry returns", () => {
  for (const platform of ["windows", "macos"]) {
    const { e, win, lower, pile, sync } = ledgeScene(platform);
    const dock = { x: 100, y: 590, w: 800, h: 60, side: "bottom", cornerRadius: 16 };
    sync(1040, {}, { dock });
    const dockPile = e.dock.pile;
    const ground = e.ground.pile;
    dockPile.add(Math.floor(dockPile.n / 2), 8);
    ground.add(Math.floor(ground.n / 2), 8);
    const frozen = [pile, dockPile, ground].map(p => Array.from(p.h));
    sync(1080, {}, { fullscreenActive: true, dock: null, windows: [{ ...win, x: 0, y: 0, w: 1000, h: 650 }] });
    sync(9020, {}, { fullscreenActive: true, dock: null, windows: [] });
    assert.equal(e.renderingPaused, true);
    assert.equal(e.windows.length, 2);
    assert.equal(e.windows[0].pile, pile);
    assert.deepEqual([e.windows[0].pile, e.dock.pile, e.ground.pile].map(p => Array.from(p.h)), frozen);
    e.setEnvironment({ fullscreenActive: false });
    sync(9060, { x: win.x + 30 }, { dock, windows: [{ ...win, x: win.x + 30 }, lower] });
    assert.equal(e.windows[0].x, win.x + 30);
    assert.deepEqual([e.windows[0].pile, e.dock.pile, e.ground.pile].map(p => Array.from(p.h)), frozen);
    assert.equal(e.clumps.length, 0, "fullscreen and resume are not a window shake");
    sync(9100, {}, { dock, windows: [lower] });
    assert.ok(!e.windows.some(w => w.id === win.id), "removed windows cannot restore stale piles");
  }
});

test("settled Mac Dock snow follows both safe shoulders and leaves no new stationary shelf", () => {
  const kernel = SPREAD_KERNEL.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [dpr, height] of [[2, 81], [1.75, 55.5], [1, 45]]) {
    for (const dir of [-1, 1]) {
      const e = new SnowEngine({ enabled: true, christmasTreesEnabled: false });
      const dock = { x: 139, y: 880 - height, w: 1105.5, h: height, side: "bottom", cornerRadius: 16 };
      e.syncSurfaces({ screenW: 1470, screenH: 894, scaleFactor: dpr, dock });
      const p = e.dock.pile;
      e._dockSlipDir = dir;
      p.h.fill(0.25, p.supportLo, p.supportHi);
      const thin = p.total();
      e._settleDockRims();
      assert.equal(e.clumps.length, 0);
      assert.equal(p.total(), thin);
      p.h.set(p.caps);
      const bank = p.total();
      e._settleDockRims();
      assert.ok(e.clumps.length >= 2 && e.clumps.length <= 3, "release a pinch from the standing bank");
      assert.ok(Math.abs(bank - p.total() - kernel * e.clumps.reduce((sum, c) => sum + c.deposit, 0)) < 1e-8);
      assert.ok(bank - p.total() < 3 && e._dockSlipAt >= e.t + 2.5);
      assert.equal(e._dockSlipDir, -dir);
      const first = e.clumps[0], y0 = first.y;
      let crossed = false;
      for (let i = 0; i < 31; i++) {
        e._stepClumps(1 / 60);
        for (const c of e.clumps) {
          const { dockSlip: slip } = c;
          if (!slip) continue;
          const edge = dir < 0 ? c.x - dock.x : dock.x + dock.w - c.x;
          if (edge > p.powderLo * p.pitch && edge < p.supportLo * p.pitch) crossed = true;
          const inward = Math.max(0, edge + slip.pad);
          assert.ok(c.y + slip.pad <= dock.y + Math.min(p.contactY(inward), p.cornerRadius / 2) + 1e-8, "entire sprite stays outside the glass");
        }
      }
      assert.ok(crossed, "not just a new flake dropping vertically: standing snow traverses the empty shoulder");
      assert.ok(first.dockFall && first.y > y0 + 13, "release continues into gravity beyond the real edge");
      assert.equal(p.h.slice(0, p.supportLo).some(Boolean), false);
      assert.equal(p.h.slice(p.supportHi).some(Boolean), false);
      assert.ok(e.blocksInteractionAt(dock.x + 8, dock.y + 2), "the paint path never changes input shape");
    }
  }
});

test("Dock shoulder runoff is bounded and fails closed on hidden, moved, or unmeasured surfaces", () => {
  const dock = { x: 110, y: 630, w: 680, h: 67, side: "bottom", cornerRadius: 16 };
  const setup = (platform = "macos", patch = {}) => {
    const e = new SnowEngine({ enabled: true, christmasTreesEnabled: false });
    e.setPlatform(platform);
    e.syncSurfaces({ screenW: 900, screenH: 703, scaleFactor: 2, dock: {...dock, ...patch} });
    if (e.dock) e.dock.pile.h.set(e.dock.pile.caps);
    return e;
  };
  for (const e of [setup("windows"), setup("macos", { side: "left" }), setup("macos", { cornerRadius: 22 })]) {
    e._settleDockRims();
    assert.equal(e.clumps.length, 0);
  }
  for (const configure of [
    (e) => e.setEnvironment({ reducedMotion: true }),
    (e) => { e.festival.hidden = true; },
    (e) => { e.setConfig({ interactiveMode: true }); },
    (e) => { e.rects.push({ x: 0, y: 595, w: 900, h: 104, zOrder: 1 }); },
    (e) => { e.clumps = Array.from({ length: MAX_CLUMPS - 10 }, () => ({})); },
  ]) {
    const e = setup();
    configure(e);
    const before = e.clumps.length, mass = e.dock.pile.total();
    e._settleDockRims();
    assert.equal(e.clumps.length, before);
    assert.equal(e.dock.pile.total(), mass);
  }
  const e = setup();
  const p = e.dock.pile, mass = p.total();
  e._settleDockRims();
  assert.ok(e.clumps.length > 0 && p.total() < mass);
  e.syncSurfaces({ tsMs: 10, screenW: 900, screenH: 703, scaleFactor: 2, dock: {...dock, x: dock.x + 4} });
  e._stepClumps(1 / 60);
  assert.equal(e.dock.pile, p);
  assert.equal(e.clumps.length, 0);
  assert.ok(Math.abs(p.total() - mass) < 1e-8, "cancelled transit returns snow to the remaining bed");
});


test("Mac Dock ground corners continue the same pile, taper both ends and keep the central shelf input opaque", () => {
  for (const dpr of [1, 1.75, 2]) {
    const e = new SnowEngine({ enabled: true, christmasTreesEnabled: false, garlandsEnabled: false });
    const dock = { x: 115.25, y: 630, w: 668.5, h: 67, side: "bottom", cornerRadius: 16 };
    const sync = (tsMs, extra = {}) => {
      e.syncSurfaces({ tsMs, screenW: 900, screenH: 703, scaleFactor: dpr, dock: { ...dock, ...extra } });
    };
    sync(1);
    const p = e.ground.pile, near = e.dockGroundCorners;
    const at = x => Math.floor(x / p.pitch);
    const cap = x => p.capAt(at(x));
    assert.ok(near.openLeft && near.openRight && near.r < e.dock.contactRadius);
    for (let run = 0; run < 6; run++) for (let i = 0; i < p.n; i++) p.add(i, 30);
    const right = dock.x + dock.w;
    for (const [x, dir] of [[dock.x, 1], [right, -1]]) {
      const shallow = cap(x + dir * 3), tip = cap(x + dir * 8);
      assert.ok(shallow > tip && tip > 0 && shallow <= 10);
      assert.ok(p.h[at(x + dir * 8)] > 0);
      // Saturation used to expose a near-vertical wall at the seam between
      // a growing mound and the fixed-depth corner. Its rise must be shared
      // across the neighbouring ground columns, not one discontinuity.
      for (let u = -33; u < -2; u += COL_W) {
        const i = at(x + dir * u);
        assert.ok(Math.abs(p.h[i] - p.h[i + dir]) < 12,
          `continuous ramp at ${x + dir * u}`);
      }
      assert.equal(cap(x + dir * 30), 0);
      assert.equal(p.h[at(x + dir * 30)], 0);
      assert.ok(e.blocksInteractionAt(x + dir * 3, 701));
      assert.equal(e.hitTest(x + dir * 3, 701), null);
    }
    // No lower mixed clip for the rest of the scene. Only after the two
    // main draw bands are restored does the 1× ground outline fill twice.
    const log = [], ren = new SnowRenderer(recordingCtx(log), e, { atlas: {}, dpr });
    ren.setView(900, 703, dpr);
    ren.draw();
    assert.equal(log.filter(v => v[0] === "clip").length, 3);
    const arcs = log.filter(v => v[0] === "arc");
    assert.equal(arcs.length, 4);
    assert.ok(arcs.slice(2).every(([, x, y, r]) => r === near.r && y === near.floor - r));
    assert.equal(cap((dock.x + right) / 2), 0);
    const sample = p.h[at(right - 2.5)];
    sync(4);
    assert.equal(e.dockGroundCorners, near, "identical geometry does not rebuild the taper");
    assert.equal(p.h[at(right - 2.5)], sample);
    sync(8, { x: -12 });
    assert.equal(e.dockGroundCorners?.openLeft, false, "no invented arc at a screen-cut edge");
    assert.equal(e.ground.pile, p);
    e.setConfig({ snowOnDock: false });
    assert.equal(e.dockGroundCorners, null);
    assert.equal(p.capAt(20), 0);
  }
});

test("Mac Dock upper lips are connected to loaded snow without making the inferred shoulder interactive", () => {
  const e = new SnowEngine({ enabled: true, christmasTreesEnabled: false });
  const dock = { x: 115, y: 628, w: 670, h: 69, side: "bottom", cornerRadius: 16 };
  e.syncSurfaces({ tsMs: 1, screenW: 900, screenH: 703, scaleFactor: 2, dock });
  const p = e.dock.pile;
  const ops = () => {
    const log = [];
    buildPilePaths(p, { body: recordingCtx(log) });
    return log;
  };
  p.h.fill(.3, p.supportLo, p.supportHi);
  assert.equal(ops().filter(([op]) => op === "moveTo").length, 1, "light dust does not grow a standalone white edge");
  p.h.set(p.caps);
  const draw = ops();
  const [bed, left, right] = draw.filter(([op]) => op === "moveTo");
  assert.equal(bed[1], p.supportLo * p.pitch);
  assert.ok(left[1] < bed[1] - 5 && right[1] > p.width - bed[1] - 5);
  assert.ok(draw.some(([op, cx, cy, x]) => op === "quadraticCurveTo" && Math.abs(x - (p.width - left[1])) < 1e-8));
  assert.equal(e._sweep(dock.x + left[1], dock.y - 10, dock.y + 4, true, null, null), null);
  assert.equal(e.hitTest(dock.x + left[1], dock.y + 1), null);
  assert.ok(e.blocksInteractionAt(dock.x + left[1], dock.y + 1));
});
