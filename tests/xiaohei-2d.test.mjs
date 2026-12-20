import test from "node:test";
import assert from "node:assert/strict";

import { createXiaohei2DLive } from "../src/pet/live2d-xiaohei.js";

function mockContext() {
  return new Proxy({}, {
    get(target, key) {
      if (!(key in target)) target[key] = () => {};
      return target[key];
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  });
}

function mockCanvas() {
  const context = mockContext();
  return { clientWidth: 560, clientHeight: 520, width: 0, height: 0, getContext: () => context };
}

test("独立 2D 小黑实现遵守 live 适配器契约", () => {
  const live = createXiaohei2DLive(mockCanvas());
  assert.equal(live.id, "xiaohei2d");
  assert.equal(live.renderer, "canvas2d-rig");
  assert.equal(live.hitTest(280, 150)?.part, "head");
  assert.equal(live.hitTest(100, 450)?.part, "desk");
  assert.ok(live.visiblePetBounds().right > live.visiblePetBounds().left);
  assert.ok(live.visibleHeadBounds().bottom > live.visibleHeadBounds().top);
  const t = performance.now();
  assert.equal(live.frame({ now: t, showKeyboard: true }), false);
  const strike = live.press("a");
  assert.equal(strike.side, "L");
  assert.ok(strike.point);
  assert.equal(live.frame({ now: t + 40, showKeyboard: true }), false);
  assert.equal(live.stats().frames, 2);
  const hitVersion = live.hitVersion;
  live.frame({ now: t + 80, showKeyboard: false, peekSide: "left" });
  assert.ok(live.hitVersion > hitVersion);
  live.poke("head", 1, 2);
  assert.equal(live.moodState().strike > 0, true);
  live.release("a");
  live.dispose();
  assert.equal(live.frame({ now: t + 100 }), false);
});
