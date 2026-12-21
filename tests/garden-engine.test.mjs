// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ACTION_META,
  DEFAULT_GARDEN_CONFIG,
  FLOWER_SPECIES,
  WindowGardenerEngine,
  computePlantCount,
  normalizeGardenConfig,
  waterSpoutFrac,
} from "../src/garden-engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function makeSeededRng(seed = 123456789) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeSurfaces(overrides = {}) {
  return {
    screenW: 1440,
    screenH: 900,
    workAreaTop: 32,
    bottomReserved: 70,
    fullscreenActive: false,
    dock: { x: 0, y: 830, w: 1440, h: 70, side: "bottom", bottomGap: 0 },
    foregroundWindow: 101,
    windows: [
      { id: 101, x: 240, y: 180, w: 720, h: 500, zOrder: 1, cornerRadius: 10 },
      { id: 102, x: 560, y: 120, w: 480, h: 420, zOrder: 2, cornerRadius: 10 },
    ],
    occluders: [
      { x: 820, y: 140, w: 200, h: 200, zOrder: 0 },
    ],
    ...overrides,
  };
}

test("normalizeGardenConfig clamps values and preserves valid customPlan", () => {
  const def = normalizeGardenConfig();
  assert.deepEqual(def, DEFAULT_GARDEN_CONFIG);

  const clamped = normalizeGardenConfig({
    enabled: 1,
    catScale: 9.5,
    lawnDensity: -0.5,
    plantScale: Number.NaN,
    density: 9,
    santaOutfit: true,
    autoWaterWork: false,
    planMode: true,
    customPlan: [
      { u: 1.5, species: 99, stage: -2 },
      { u: Number.NaN, species: 1, stage: 1 },
      { u: 0.42, species: 3, stage: 2 },
    ],
  });

  assert.equal(clamped.enabled, true);
  assert.equal(clamped.catScale, 2.1);
  assert.equal(clamped.lawnDensity, 0);
  assert.equal(clamped.plantScale, DEFAULT_GARDEN_CONFIG.plantScale);
  assert.equal(clamped.density, 2);
  assert.equal(clamped.santaOutfit, true);
  assert.equal(clamped.autoWaterWork, false);
  assert.equal(clamped.planMode, true);
  assert.equal(clamped.customPlan.length, 2);
  assert.equal(clamped.customPlan[0].u, 0.98);
  assert.equal(clamped.customPlan[0].species, FLOWER_SPECIES.length - 1);
  assert.equal(clamped.customPlan[0].stage, 0);
  assert.equal(clamped.customPlan[1].species, 3);
  assert.equal(clamped.customPlan[1].stage, 2);
});

test("computePlantCount scales cleanly with width and density", () => {
  assert.ok(computePlantCount(720, 0) < computePlantCount(720, 1));
  assert.ok(computePlantCount(720, 1) < computePlantCount(720, 2));
  assert.ok(computePlantCount(200, 0) >= 1);
  assert.ok(computePlantCount(4000, 2) <= 16);
  for (const act of ["water", "tailcan", "pee"]) {
    const { fx, fu } = waterSpoutFrac(act);
    assert.ok(fx > 0 && fx < 1 && fu > 0 && fu < 1, `waterSpoutFrac(${act}) must return {fx, fu} inside (0,1)`);
  }
});

test("syncSurfaces picks foreground window, filters occluders, falls back to dock floor, and pauses in fullscreen", () => {
  const eng = new WindowGardenerEngine({ enabled: true }, { rng: makeSeededRng(7) });
  eng.syncSurfaces(makeSurfaces());

  assert.equal(eng.targetWin?.id, 101);
  const g = eng.getActiveGarden();
  assert.ok(g && g.plants.length >= 2);
  assert.equal(eng.getOccludingRects().length, 1);
  assert.ok(eng.getTargetFps() >= 24);

  // Fullscreen auto-pause drops target fps to 0
  eng.syncSurfaces(makeSurfaces({ fullscreenActive: true }));
  assert.equal(eng.getTargetFps(), 0);

  // No eligible windows falls back cleanly to Dock top floor
  eng.syncSurfaces(
    makeSurfaces({
      fullscreenActive: false,
      foregroundWindow: 0,
      windows: [],
      dock: { x: 200, y: 820, w: 1040, h: 80, side: "bottom", bottomGap: 0 },
    }),
  );
  assert.equal(eng.targetWin, null);
  assert.equal(eng.cat.y, 820);
});

test("plant/replace/remove/reset mutate active garden and mark custom plan dirty", () => {
  const eng = new WindowGardenerEngine({ enabled: true }, { rng: makeSeededRng(11) });
  eng.syncSurfaces(makeSurfaces());

  const g = eng.getActiveGarden();
  const initialLen = g.plants.length;
  eng.plantOrReplaceFlower(0.5, 4, -1);
  assert.equal(g.plants.length, Math.min(16, initialLen + 1));

  const dirty1 = eng.consumeDirtyPlan();
  assert.ok(dirty1 && dirty1.planMode === true);
  assert.equal(eng.consumeDirtyPlan(), null);

  eng.plantOrReplaceFlower(0.5, 9, 0);
  assert.equal(g.plants[0].species, 9);
  const dirty2 = eng.consumeDirtyPlan();
  assert.ok(dirty2 && dirty2.customPlan[0].species === 9);

  const countBeforeDel = g.plants.length;
  eng.removeFlower(0);
  assert.equal(g.plants.length, countBeforeDel - 1);
  assert.ok(eng.consumeDirtyPlan());

  eng.resetGarden();
  const dirtyReset = eng.consumeDirtyPlan();
  assert.ok(dirtyReset && dirtyReset.planMode === false && dirtyReset.customPlan.length === 0);
});

test("triggerWorkWater hydrates flowers for typing and AI completion and respects autoWaterWork toggle", () => {
  const eng = new WindowGardenerEngine({ enabled: true, autoWaterWork: true }, { rng: makeSeededRng(23) });
  eng.syncSurfaces(makeSurfaces());
  const g = eng.getActiveGarden();
  for (const p of g.plants) {
    p.water = 0.2;
    p.growth = 0.4;
    p.stage = 0;
  }

  eng.triggerWorkWater("typing");
  assert.ok(g.plants.some((p) => p.water > 0.2), "typing work_water should hydrate a flower");
  assert.ok(eng.badges.length >= 1, "typing work_water should emit a floating badge");

  const prevBadges = eng.badges.length;
  eng.triggerWorkWater("ai_done");
  assert.ok(eng.badges.length > prevBadges, "ai_done should emit a celebration badge");
  assert.ok(
    g.plants.some((p) => p.water >= 0.7),
    "ai_done should strongly hydrate thirsty flowers",
  );

  // Disabled autoWaterWork must be a safe no-op
  eng.setConfig({ autoWaterWork: false });
  const beforeWater = g.plants.map((p) => p.water);
  const beforeBadgeLen = eng.badges.length;
  eng.triggerWorkWater("ai_done");
  assert.deepEqual(
    g.plants.map((p) => p.water),
    beforeWater,
  );
  assert.equal(eng.badges.length, beforeBadgeLen);
});

test("drag, fling, fall, land and side-wall climb return cat to window top", () => {
  const eng = new WindowGardenerEngine({ enabled: true }, { rng: makeSeededRng(42) });
  eng.syncSurfaces(makeSurfaces());

  const box = eng.getCatBox();
  const cx = box.x + box.w * 0.5;
  const cy = box.y + box.h * 0.5;
  assert.equal(eng.hitTestCat(cx, cy), true);

  // Pick up cat and drop it to the left floor below the window
  eng.beginDrag(cx, cy);
  assert.equal(eng.cat.dragging, true);
  assert.equal(eng.cat.state, "dangle");
  eng.updatePointer(160, 420, 0.016);
  eng.step(0.05);
  eng.endDrag();
  assert.ok(eng.cat.state === "fall" || eng.cat.state === "flung");

  let sawLand = false;
  let sawClimbWall = false;
  let sawClimbLedge = false;
  let returnedToTop = false;

  for (let i = 0; i < 650; i++) {
    eng.step(0.033);
    if (eng.cat.state === "land") sawLand = true;
    if (eng.cat.state === "wall" || eng.cat.climbPhase === "wall") sawClimbWall = true;
    if (eng.cat.state === "ledge" || eng.cat.climbPhase === "ledge") sawClimbLedge = true;
    if (sawClimbLedge && !eng.cat.climbPhase && Math.abs(eng.cat.y - eng.targetWin.y) < 3 && eng.cat.state === "idle") {
      returnedToTop = true;
      break;
    }
  }

  assert.equal(sawLand, true, "cat should land on floor after falling");
  assert.equal(sawClimbWall, true, "cat should climb the side wall of the target window");
  assert.equal(sawClimbLedge, true, "cat should vault over the top corner ledge");
  assert.equal(returnedToTop, true, "cat should return to idle on top of the window");
});

test("0.3s hover petting triggers pet1/pet2, hearts, gaze tracking, and butterfly summoning", () => {
  const eng = new WindowGardenerEngine({ enabled: true }, { rng: makeSeededRng(99) });
  eng.syncSurfaces(makeSurfaces());

  // Summon butterfly via action
  eng.triggerAction("summon_butterfly");
  assert.ok(eng.butterflies.length >= 1);

  // Hover on cat for > 0.3s to trigger petting + kind=3 heart particle
  const box = eng.getCatBox();
  const cx = box.x + box.w * 0.5;
  const cy = box.y + box.h * 0.5;
  let petTriggered = false;
  for (let i = 0; i < 30; i++) {
    eng.updatePointer(cx + (i % 2 === 0 ? 1 : -1), cy, 0.02);
    eng.step(0.02);
    if (eng.cat.state === "pet1" || eng.cat.state === "pet2") {
      petTriggered = true;
      break;
    }
  }
  assert.equal(petTriggered, true, "hovering over cat for >0.3s should enter pet1/pet2");
  assert.ok(eng.particles.some((p) => p.kind === 3), "petting should spawn heart particles (kind=3)");

  // Hit test on window top garden band
  const hit = eng.hitTestGarden(eng.targetWin.x + 120, eng.targetWin.y - 4);
  assert.ok(hit && hit.u > 0 && hit.u < 1);
});

test("Window Gardener MIT asset bundle and manifest are complete and consistent", () => {
  const dir = path.join(ROOT, "src", "assets", "gardener");
  for (const name of [
    "manifest.json",
    "cat_atlas.webp",
    "plants_atlas.webp",
    "bfly_atlas.webp",
    "LICENSE-MIT.txt",
  ]) {
    const p = path.join(dir, name);
    assert.ok(fs.existsSync(p), `missing gardener asset: ${name}`);
    assert.ok(fs.statSync(p).size > 100, `gardener asset too small: ${name}`);
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  assert.equal(manifest.species?.length, FLOWER_SPECIES.length);
  assert.equal(Object.keys(manifest.bflyFrames || {}).length, 4);
  assert.equal(Object.keys(manifest.plantFrames || {}).length, FLOWER_SPECIES.length * 3);

  for (const act of Object.keys(ACTION_META)) {
    const def = manifest.actions?.[act];
    assert.ok(def && Array.isArray(def.frames) && def.frames.length > 0, `manifest missing action: ${act}`);
    for (const frameKey of def.frames) {
      const f = manifest.catFrames?.[frameKey];
      assert.ok(f && f.w > 0 && f.h > 0, `manifest missing cat frame ${frameKey} for action ${act}`);
    }
  }

  for (let i = 1; i <= FLOWER_SPECIES.length * 3; i++) {
    const f = manifest.plantFrames?.[`p${i}`];
    assert.ok(f && f.w > 0 && f.h > 0, `manifest missing plant frame p${i}`);
  }
  for (let i = 1; i <= 4; i++) {
    const f = manifest.bflyFrames?.[`b${i}`];
    assert.ok(f && f.w > 0 && f.h > 0, `manifest missing butterfly frame b${i}`);
  }
});
