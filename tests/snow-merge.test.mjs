// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw
import test from "node:test";
import assert from "node:assert/strict";
import { SnowEngine } from "../src/snow-engine.js";
import {
  SNOW_MERGE as C, SnowMerge, createSnowMergeRound, dropSnowMergeBall,
  stepSnowMergePhysics, findSnowMergeBoard, drawSnowMerge,
} from "../src/snow-merge.js";

const large = { screenW: 1280, screenH: 800, workAreaTop: 25 };
function scene(options = {}) {
  const e = new SnowEngine({ enabled: true, interactiveMode: true });
  e.syncSurfaces({ tsMs: 1, ...large, windows: [], occluders: [], interactionExclusions: [], ...options });
  return e;
}
function rig(options = {}) {
  const e = scene(options);
  const m = new SnowMerge();
  assert.equal(m.start(e, 17), true);
  return { e, m };
}
const launcher = m => [m.game.box.x + m.game.aim, m.game.box.y + 68];
function tick(e, m, seconds) {
  for (let i = 0; i < Math.round(seconds * 60); i++) m.step(e, 1 / 60);
}
function ball(id, level, r, x, y, age = 0) { return { id, level, r, x, y, vx: 0, vy: 0, age }; }
function fixed(e) {
  const g = createSnowMergeRound(findSnowMergeBoard(e), 3);
  g.nextId = 100;
  return g;
}

test("real overlay engine: two player drops of the same level fall, touch, and make one higher ball", () => {
  const { e, m } = rig();
  const [x, y] = launcher(m);
  assert.equal(m.down(e, x, y, 4), true);
  assert.equal(m.up(e, x, y, 4), true);
  assert.equal(m.game.drops, 1);
  assert.equal(m.game.next, 0);
  assert.equal(m.game.balls[0].level, 0);
  assert.equal(m.hit(e, x, y), false, "cooldown cannot trap the next ordinary click");
  assert.equal(m.key(e, "Enter", { focused: true }), false);
  tick(e, m, 1);
  assert.ok(m.game.balls[0].y > 240, "the first ball actually falls under gravity");
  assert.equal(m.down(e, x, y, 7), true);
  assert.equal(m.up(e, x, y, 7), true);
  tick(e, m, 1.2);
  assert.equal(m.game.balls.length, 1);
  assert.equal(m.game.balls[0].level, 1);
  assert.equal(m.game.score, 10);
  assert.equal(m.game.best, 2);
  assert.equal(m.game.drops, 2);
  assert.equal(m.game.ended, false);
});

test("three-way overlap consumes each ball once, and replacement only participates in the next solve", () => {
  const g = fixed(scene());
  g.balls = [ball(1, 0, 10, 100, 174), ball(2, 0, 10, 111, 174), ball(3, 0, 10, 109, 179),
    ball(4, 1, 14, 105, 172)];
  stepSnowMergePhysics(g);
  assert.deepEqual(g.balls.map(b => b.id), [3, 4, 100]);
  assert.equal(g.score, 10);
  assert.equal(g.best, 2);
  stepSnowMergePhysics(g);
  assert.equal(g.balls.length, 2);
  assert.deepEqual(g.balls.map(b => b.level), [0, 2]);
  assert.equal(g.score, 35);
  assert.equal(g.best, 3);
});

test("unrelated pairs can merge simultaneously, different levels separate, and top level never overflows the level table", () => {
  const g = fixed(scene());
  g.balls = [
    ball(1, 0, 10, 35, 181), ball(2, 0, 10, 44, 179),
    ball(3, 1, 14, 101, 242), ball(4, 1, 14, 118, 241),
    ball(5, 7, 52, 187, 104), ball(6, 7, 52, 218, 106),
    ball(7, 0, 10, 60, 124), ball(8, 1, 14, 63, 128),
  ];
  const prior = Math.hypot(g.balls[6].x - g.balls[7].x, g.balls[6].y - g.balls[7].y);
  stepSnowMergePhysics(g);
  assert.deepEqual(g.balls.map(b => b.level), [7, 7, 0, 1, 1, 2]);
  assert.equal(g.score, 35);
  assert.ok(Math.hypot(g.balls[2].x - g.balls[3].x, g.balls[2].y - g.balls[3].y) > prior);
  assert.equal(g.balls.filter(b => b.level === 7).length, 2);
  assert.equal(new Set(g.balls.map(b => b.id)).size, g.balls.length);
});

test("only the active launcher or restart controls accept mouse/touch; wrong buttons, ids and drags do not drop", () => {
  const { e, m } = rig();
  const [x, y] = launcher(m);
  assert.equal(m.hit(e, x, y + 135), false, "board body passes through");
  assert.equal(m.hit(e, -5, -5), false);
  assert.equal(m.down(e, x, y, 8, 2), false);
  assert.equal(m.up(e, x, y, 8, 2), false);
  assert.equal(m.down(e, x, y + 130, 8), false);
  assert.equal(m.down(e, x, y, -1), false);
  assert.equal(m.down(e, x, y, 21), true);
  assert.equal(m.down(e, x, y, 22), false);
  assert.equal(m.up(e, x, y, 22), false);
  assert.equal(m.move(e, x, y + 80, 21), false, "moving outside cancels the capture");
  assert.equal(m.up(e, x, y, 21), false);
  assert.equal(m.down(e, x, y, 33), true);
  assert.equal(m.move(e, x + 46, y, 33), true);
  assert.equal(m.up(e, x + 46, y, 33), true);
  assert.equal(m.up(e, x + 46, y, 33), false);
  assert.equal(m.game.balls[0].x, C.width / 2 + 46);
  assert.equal(m.game.drops, 1);
});

test("changing local focus, reduced motion, hiding or losing the layout never activates ambient input", () => {
  const { e, m } = rig();
  const [x, y] = launcher(m);
  assert.equal(m.key(e, "Enter"), false);
  assert.equal(m.key(e, "Enter", { focused: true, repeat: true }), false);
  assert.equal(m.key(e, "ArrowLeft", { focused: false }), false);
  const aim = m.game.aim;
  assert.equal(m.key(e, "ArrowLeft", { focused: true }), true);
  assert.equal(m.game.aim, aim - 13);
  assert.equal(m.key(e, "a", { focused: true }), false);
  assert.equal(m.down(e, x, y, 10), true);
  e.setConfig({ interactiveMode: false });
  assert.equal(m.check(e), false);
  assert.equal(m.game.paused, true);
  assert.equal(m.up(e, x, y, 10), false);
  e.setConfig({ interactiveMode: true });
  assert.equal(m.key(e, "Enter", { focused: true }), false, "being rearmed elsewhere does not resume the board");
  assert.equal(m.start(e), true, "explicit menu resume");
  assert.equal(m.key(e, "Enter", { focused: true }), true);
  assert.equal(m.game.drops, 1);
  m.game.lastMerge = { life: 1 };
  e.reducedMotion = true;
  assert.equal(m.check(e), true);
  assert.equal(m.game.lastMerge, null, "cosmetic ring never plays in reduced motion");
  const score = m.game.score;
  tick(e, m, 0.5);
  assert.equal(m.game.score, score);
  e.festival.hidden = true;
  assert.equal(m.check(e), false);
  assert.equal(m.game, null);
  assert.equal(m.takeExitRequested(), true);
  assert.equal(m.takeExitRequested(), false);
  assert.equal(m.key(e, "Enter", { focused: true }), false);
});

test("sustained settled overflow ends the game; the visible restart control opens a fresh, bounded round", () => {
  const { e, m } = rig();
  m.game.balls = [ball(1, 7, 52, 146, 259, 2), ball(2, 7, 52, 146, 155, 2), ball(3, 7, 52, 146, 73, 2)];
  m.game.nextId = 4;
  m.game.score = 320; m.game.best = 8;
  tick(e, m, 0.3);
  assert.equal(m.game.ended, false, "not a one-frame overflow");
  tick(e, m, 3.6);
  assert.equal(m.game.ended, true);
  const [x, y] = launcher(m);
  assert.equal(m.hit(e, x, y), false);
  const bx = m.game.box.x + 146, by = m.game.box.y + 202;
  assert.equal(m.hit(e, bx, by), true);
  assert.equal(m.down(e, bx, by, 9), true);
  assert.equal(m.up(e, bx, by, 9), true);
  assert.deepEqual(m.game.balls, []);
  assert.equal(m.game.score, 0);
  assert.equal(m.game.best, 0);
  assert.equal(m.game.ended, false);
  assert.equal(m.key(e, "Escape", { focused: true }), true);
  assert.equal(m.game, null);
});

test("only measured desktop free space can start; shelf, foreground cover, fullscreen, and viewport changes fail closed", () => {
  const empty = new SnowEngine({ enabled: true, interactiveMode: true });
  assert.equal(findSnowMergeBoard(empty), null);
  const stacked = { windows: [{ id: 7, x: 0, y: 30, w: 1280, h: 770, zOrder: 0 }] };
  assert.equal(findSnowMergeBoard(scene(stacked)), null);
  const tiny = scene({ screenW: 190, screenH: 270 });
  assert.equal(findSnowMergeBoard(tiny), null);
  const { e, m } = rig({ dock: { x: 350, y: 716, w: 580, h: 84, side: "bottom", bottomGap: 0 } });
  assert.ok(m.game.box.y + C.height < e.shelfMask.y);
  const [x, y] = launcher(m);
  assert.equal(m.down(e, x, y, 3), true);
  e.syncSurfaces({tsMs: 10, ...large,
    windows: [{ id: 44, ...m.game.box, zOrder: 0 }], occluders: [], interactionExclusions: []});
  assert.equal(m.check(e), false);
  assert.equal(m.up(e, x, y, 3), false);
  assert.equal(m.game, null);
  const w = rig();
  w.e.fullscreenActive = true;
  assert.equal(w.m.hit(w.e, ...launcher(w.m)), false);
  assert.equal(w.m.game, null);
  const z = rig();
  z.e.screenW += 2;
  assert.equal(z.m.check(z.e), false);
  assert.equal(z.m.takeExitRequested(), true);
});

test("stalled frameworks have a hard work budget, bounded heap, and no oversized elapsed jump", () => {
  const { e, m } = rig();
  m.game.balls = Array.from({ length: C.limit - 1 }, (_, i) =>
    ball(i + 1, (i % 2) + 1, i % 2 ? 18 : 14, 24 + (i % 7) * 37, 115 + Math.floor(i / 7) * 37, 2));
  assert.equal(m.step(e, 90), C.maxSteps);
  assert.ok(m.game.pairChecks <= C.maxSteps * C.limit * (C.limit - 1) / 2);
  assert.ok(m.game.balls.length <= C.limit);
  assert.ok(m.game.balls.every(b => b.y <= C.floor - b.r && b.x >= b.r && Number.isFinite(b.vx)));
  assert.equal(m.step(e, NaN), 0);
  assert.equal(m.step(e, -42), 0);
  const cg = fixed(e);
  cg.balls = Array.from({ length: C.limit }, (_, i) => ball(i + 1, i % 8, 10, 140, 80, 0));
  assert.equal(dropSnowMergeBall(cg), false);
  assert.equal(cg.balls.length, C.limit);
});

test("canvas painter only writes bounded board art; label/score/soft pause remain verifiable with no assets", () => {
  const { e, m } = rig();
  const draw = [];
  const ctx = new Proxy({}, { get(_, name) { return (...args) => draw.push([name, ...args]); } });
  assert.equal(drawSnowMerge(ctx, m.game), true);
  assert.deepEqual(draw.filter(([n]) => n === "rect"), [["rect", 0, 0, C.width, C.height]]);
  assert.ok(draw.some(([n, v]) => n === "fillText" && v === "雪球合成"));
  assert.ok(draw.some(([n, v]) => n === "fillText" && v.includes("分数 0")));
  assert.equal(draw.at(0)[0], "save");
  assert.equal(draw.at(-1)[0], "restore");
  e.setConfig({ interactiveMode: false }); m.check(e);
  draw.length = 0;
  assert.equal(drawSnowMerge(ctx, m.game), true);
  assert.ok(draw.some(([n, v]) => n === "fillText" && v === "已暂停"));
  m.stop();
  assert.equal(drawSnowMerge(ctx, m.game), false);
});
