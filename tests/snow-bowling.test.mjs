// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { SnowEngine } from "../src/snow-engine.js";
import { createSnowPointerController } from "../src/snow-overlay.js";

const surface = (patch = {}) => ({ tsMs: 1, screenW: 1100, screenH: 760, workAreaTop: 32, windows: [],
  dock: { x: 340, y: 713, w: 420, h: 47, side: "bottom" }, ...patch });
function fixture(platform = "windows", patch = {}) {
  const e = new SnowEngine({ enabled: true, snowballsEnabled: true, interactiveMode: false, intensity: 0.2 });
  e.setEnvironment({ platform });
  e.syncSurfaces(surface(patch));
  const messages = [], captures = [];
  const hover = { last: null, update(hit) { this.last = !!hit; } };
  const canvas = {
    setPointerCapture(id) { captures.push(id); },
    releasePointerCapture(id) { captures.push(-id); },
  };
  const p = createSnowPointerController(e, canvas, hover, () => {}, () => messages.push("off"));
  const arm = () => { e.setConfig({ interactiveMode: true }); return e.trigger("snow_bowling"); };
  const xy = () => [e.bowling.game.box.x + 32, e.bowling.game.center];
  const finish = () => {
    for (let i = 0; i < 32; i++) e.step(0.05);
    p.syncMinigames();
  };
  const play = (dx, dy) => {
    const [x, y] = xy();
    p.move(x, y, true, 0, 1);
    p.down(x, y, 1, 0);
    for (let i = 1; i <= 96; i++) p.move(x + (dx * i) / 96, y + (dy * i) / 96, true, 1, 1);
    p.up(x + dx, y + dy, 1, 0);
    p.up(x + dx, y + dy, 1, 0);
    finish();
  };
  return { e, p, messages, captures, hover, arm, xy, play };
}

for (const platform of ["windows", "macos"]) {
  test(`${platform}: explicitly open through snow_action target, three directed rolls hit three different snowmen`, () => {
    const { e, p, captures, messages, hover, arm, xy, play } = fixture(platform);
    assert.equal(e.trigger("snow_bowling"), false);
    assert.equal(arm(), true);
    const [x, y] = xy();
    p.move(x + 180, y, true, 0, 1);
    p.down(x + 180, y, 1, 0);
    p.up(x + 180, y, 1, 0);
    assert.deepEqual(captures, []);
    assert.equal(hover.last, false);
    p.move(x, y, true, 0, 1);
    p.down(x, y, 1, 2);
    p.move(x + 60, y, true, 0, 1);
    p.up(x + 60, y, 1, 2);
    assert.equal(e.bowling.game.shots, 0);
    play(85, 0);
    assert.equal(e.bowling.game.score, 1);
    play(85, -7);
    assert.equal(e.bowling.game.score, 2);
    play(85, 7);
    assert.equal(e.bowling.game.score, 3);
    assert.equal(e.bowling.game.shots, 3);
    assert.equal(e.config.interactiveMode, false);
    assert.equal(hover.last, false);
    assert.deepEqual(captures, [1, -1, 1, -1, 1, -1]);
    assert.deepEqual(messages, ["off"]);
    p.down(x, y, 1, 0);
    assert.equal(captures.length, 6);
    assert.equal(arm(), true);
    assert.equal(e.bowling.game.score, 0);
  });
}

test("small drag doesn't count, clean miss consumes one ball and scores zero", () => {
  const { e, arm, play } = fixture();
  assert.ok(arm());
  play(5, 0);
  assert.equal(e.bowling.game.shots, 0);
  play(70, -27);
  assert.equal(e.bowling.game.shots, 1);
  assert.equal(e.bowling.game.score, 0);
  play(70, -27); play(70, -27);
  assert.equal(e.bowling.game.shots, 3);
  assert.equal(e.bowling.game.score, 0);
  assert.equal(e.config.interactiveMode, false);
});

test("overlap, capture loss, invalid left-button mask, close and native timeout release safely", () => {
  const { e, p, arm, xy, messages, captures, hover } = fixture();
  assert.ok(arm());
  let [x, y] = xy();
  p.down(x, y, 1, 0);
  p.move(x + 28, y, true, 1, 77);  // foreign touch cannot steer
  assert.equal(e.bowling.game.aim.x, x);
  p.move(x + 28, y, true, undefined, undefined); // native hover is not a held drag
  assert.equal(e.bowling.game.aim.x, x);
  p.move(x + 28, y, true, 0, 1); // left no longer down
  p.up(x + 60, y, 1, 0);
  assert.equal(e.bowling.game, null);
  assert.equal(e.config.interactiveMode, false);
  assert.equal(hover.last, false);
  assert.ok(arm());
  [x, y] = xy();
  p.down(x, y, 1, 0);
  p.captureLost();
  assert.equal(e.bowling.game, null);

  assert.ok(arm());
  [x, y] = xy();
  p.down(x, y, 1, 0);
  e.syncSurfaces(surface({ tsMs: 2, windows:[{ id: 7, x: x + 165, y: y - 68, w:160, h:112, zOrder: 0 }] }));
  p.geometryChanged();
  assert.equal(e.bowling.game, null);
  assert.equal(e.config.interactiveMode, false);
  assert.deepEqual(captures, [1, -1, 1, -1, 1, -1]);
  assert.deepEqual(messages, ["off", "off", "off"]);

  assert.ok(arm());
  [x, y] = xy();
  p.down(x, y, 1, 0);
  e.trigger("close_workshop");
  p.syncMinigames();
  assert.equal(e.bowling.game, null);
  assert.equal(e.config.interactiveMode, false);

  assert.ok(arm());
  e.setConfig({ interactiveMode: false }); // existing native watchdog publishes this
  p.cancel(); // existing overlay config handler releases DOM capture/hover
  assert.equal(e.bowling.game, null);
  assert.equal(hover.last, false);
});

test("no safe lane does not arm gameplay; reduced motion scores synchronously without a rolling animation", () => {
  const blocked = fixture("windows", {
    windows: [{ id: 7, x: 0, y: 490, w: 1100, h: 240, zOrder: 0 }],
  });
  assert.equal(blocked.arm(), false);
  blocked.p.syncMinigames();
  assert.equal(blocked.e.config.interactiveMode, false);
  assert.equal(blocked.e.bowling.game, null);

  const { e, p, arm, xy } = fixture("macos");
  e.reducedMotion = true;
  assert.ok(arm());
  const [x, y] = xy();
  p.down(x, y, 1, 0);
  p.move(x + 85, y, true, 1, 1);
  p.up(x + 85, y, 1, 0);
  assert.equal(e.bowling.game.score, 1);
  assert.equal(e.bowling.game.roll, null);
});
