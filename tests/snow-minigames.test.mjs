// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { SnowEngine } from "../src/snow-engine.js";
import { switchSnowMinigame } from "../src/snow-minigame-menu.js";
import { bindSnowOverlayStream, createOverlayEffects, createSnowPointerController } from "../src/snow-overlay.js";

const geometry = { tsMs: 1, screenW: 1280, screenH: 800, workAreaTop: 25,
  windows: [], occluders: [], interactionExclusions: [] };

async function setup(platform) {
  const e = new SnowEngine({ enabled: true, snowballsEnabled: true });
  e.setEnvironment({ platform });
  e.syncSurfaces(geometry);
  const records = [];
  let pointer, hover = false, stream;
  const display = { engine: e,
    applyConfig(config) {
      e.setConfig(config);
      if (!e.config.interactiveMode) pointer.cancel();
      pointer.syncMinigames();
    },
  };
  const effects = createOverlayEffects(() => display, () => { throw Error("not a trail test"); });
  const send = (type, payload) => stream.onmessage({ v: 1, type, payload });
  class Channel { constructor() { stream = this; } }
  const setInput = (enabled) => {
    records.push(enabled ? "native-on" : "native-off");
    effects.applyConfig({ enabled: true, interactiveMode: enabled });
    return { interactiveMode: enabled };
  };
  const call = async (cmd, args) => {
    if (cmd === "snow_get_state") return null;
    if (cmd === "subscribe_snow_stream") return true;
    if (cmd === "set_snow_interactive") return setInput(args.enabled);
    assert.equal(cmd, "snow_action");
    records.push(args.action);
    send("action", { action: args.action });
    return true;
  };
  pointer = display.pointer = createSnowPointerController(e, {
    setPointerCapture(id) { records.push(`capture:${id}`); },
    releasePointerCapture(id) { records.push(`release:${id}`); },
  }, { update(value) { hover = value; } }, () => {}, () => setInput(false));
  effects.applyConfig({ enabled: true, interactiveMode: false });
  await bindSnowOverlayStream({ Channel, invoke: call }, effects);
  return { e, p: pointer, records, send, open: action => switchSnowMinigame(call, action),
    clicked: () => hover, close: () => call("snow_action", { action: "close_workshop" }) };
}
const launch = b => [b.box.x + b.aim, b.box.y + 68];
const bowling = b => [b.box.x + 32, b.center];
const ball = (id, level, r, x, y) => ({ id, level, r, x, y, vx: 0, vy: 0, age: 2 });
function tick(e, duration) {
  for (let i = 0; i < Math.round(duration * 60); i++) e.step(1 / 60);
}

for (const platform of ["windows", "macos"]) {
  test(`${platform}: real panel request → overlay stream → game switching releases the old capture before rearming`, async () => {
    const { e, p, open, records, clicked } = await setup(platform);
    await open("snow_bowling");
    let [x, y] = bowling(e.bowling.game);
    p.move(x, y, true, 0, 41);
    assert.equal(clicked(), true);
    p.down(x, y, 41);
    await open("snow_merge");
    assert.equal(e.bowling.game, null);
    assert.deepEqual(records.slice(-5), ["close_snow_minigame", "release:41", "native-off", "native-on", "snow_merge"]);
    assert.equal(clicked(), false);
    p.up(x + 84, y, 41);
    let m = e.snowMerge.game;
    assert.equal(m.drops, 0);
    [x, y] = launch(m);
    p.move(x, y + 75, true, 0, 50);
    assert.equal(clicked(), false, "tray body cannot intercept a desktop click");
    p.down(x, y + 75, 50); p.up(x, y + 75, 50);
    p.down(x, y, 51, 2); p.up(x, y, 51, 2);
    assert.equal(m.drops, 0);
    p.down(x, y, 52); p.move(x + 2, y, true, undefined, undefined); p.up(x, y, 52);
    tick(e, 1);
    p.down(x, y, 53); p.up(x, y, 53); p.up(x, y, 53);
    tick(e, 1.25);
    assert.deepEqual([m.drops, m.score, m.best, m.balls.length], [2, 10, 2, 1]);
    p.down(x, y, 54);
    await open("snow_bowling");
    assert.equal(e.snowMerge.game, null);
    assert.deepEqual(records.slice(-5), ["close_snow_minigame", "release:54", "native-off", "native-on", "snow_bowling"]);
    p.up(x + 100, y, 54);
    assert.equal(e.bowling.game.shots, 0);
  });
}

test("overflow uses sustained time, reaches the level ceiling, and real pointer restart clears the round", async () => {
  const { e, p, open } = await setup("windows");
  await open("snow_merge");
  const g = e.snowMerge.game;
  g.balls = [ball(1, 6, 44, 120, 240), ball(2, 6, 44, 133, 240)];
  g.nextId = 3;
  tick(e, 1/60);
  assert.deepEqual([g.score, g.best, g.balls.length, g.balls[0].level], [210, 8, 1, 7]);
  assert.equal(g.ended, false);
  // Deterministic fixture: a settled stack with its top above the danger line.
  g.balls = [ball(3, 7, 52, 146, 259), ball(4, 7, 52, 146, 155), ball(5, 7, 52, 146, 73)];
  g.nextId = 6;
  let acceptedAt = -1;
  for (let i = 0; i < 300; i++) {
    const before = g.danger;
    tick(e, 1/60);
    if (g.ended) {
      assert.ok(before < 0.85 && g.danger >= 0.85 && g.danger < 0.85 + 1/60 + 1e-8);
      acceptedAt = i;
      break;
    }
  }
  assert.ok(acceptedAt >= 50);
  const x = g.box.x + 146, y = g.box.y + 205;
  p.down(x, y, 2); p.up(x, y, 2);
  assert.notEqual(e.snowMerge.game, g);
  assert.deepEqual([e.snowMerge.game.score, e.snowMerge.game.best, e.snowMerge.game.balls.length], [0, 0, 0]);
});

test("close, focus/capture loss, window cover, screen change and timeout restore ordinary pointer", async () => {
  const { e, p, open, records, clicked, close, send } = await setup("macos");
  await open("snow_merge");
  let [x, y] = launch(e.snowMerge.game);
  p.down(x, y, 10); p.stopMinigames(); // DOM blur/pagehide handler
  assert.equal(e.snowMerge.game, null);
  assert.equal(clicked(), false);
  assert.equal(e.config.interactiveMode, false);
  assert.deepEqual(records.slice(-2), ["release:10", "native-off"]);

  await open("snow_merge");
  [x, y] = launch(e.snowMerge.game);
  p.down(x, y, 11);
  const b = e.snowMerge.game.box;
  send("surfaces", { ...geometry, tsMs: 2, windows: [{ id: 7, ...b, zOrder: 0 }] });
  assert.equal(e.snowMerge.game, null);
  assert.equal(e.config.interactiveMode, false);
  assert.deepEqual(records.slice(-2), ["release:11", "native-off"]);
  send("surfaces", { ...geometry, tsMs: 3 });

  await open("snow_bowling");
  [x, y] = bowling(e.bowling.game);
  p.down(x, y, 12);
  send("surfaces", { ...geometry, tsMs: 4, screenW: 1320 });
  assert.equal(e.bowling.game, null);
  assert.deepEqual(records.slice(-2), ["release:12", "native-off"]);

  await open("snow_merge");
  [x, y] = launch(e.snowMerge.game);
  p.down(x, y, 13);
  await close();
  assert.equal(e.snowMerge.game, null);
  assert.equal(e.config.interactiveMode, false);
  assert.deepEqual(records.slice(-2), ["release:13", "native-off"]);

  await open("snow_merge");
  [x, y] = launch(e.snowMerge.game);
  p.down(x, y, 14);
  send("configChanged", { enabled: true, interactiveMode: false });
  p.up(x, y, 14);
  assert.equal(e.snowMerge.game, null);
  assert.equal(clicked(), false);
  assert.equal(e.config.interactiveMode, false);
  assert.equal(records.at(-1), "release:14");
});

test("the legacy stacking workshop is not reset by switching between mini-games", async () => {
  const { e, open, send } = await setup("windows");
  send("configChanged", { enabled: true, interactiveMode: true });
  send("action", { action: "snow_workshop" });
  const workshop = e.workshop;
  assert.ok(workshop?.visible);
  await open("snow_bowling");
  assert.equal(e.workshop, workshop);
  assert.equal(e.workshopVisible, false);
  await open("snow_merge");
  assert.equal(e.workshop, workshop);
  send("action", { action: "snow_workshop" });
  assert.equal(e.workshop, workshop);
  assert.equal(e.snowMerge.game, null);
  assert.equal(e.workshopVisible, true);
});
