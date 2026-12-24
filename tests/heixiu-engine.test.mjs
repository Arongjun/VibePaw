// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import test from "node:test";
import assert from "node:assert/strict";
import {
  BUDDY_THEMES,
  HeixiuEngine,
  MERGE_HOLD_SEC,
  clampCompanionConfig,
  radiusForTier,
  resolveBuddyTheme,
} from "../src/heixiu-engine.js";
import {
  HAND_CHARGE_SEC,
  createUniversalStageFx,
  getStageFxPalette,
} from "../src/pet-stage-fx.js";
import { getPackForPetSkin } from "../src/cursor/cursor-packs.js";

test("companion config clamps count to 3..12 and normalizes mode/style", () => {
  const high = clampCompanionConfig({ enabled: true, count: 99, mode: "bad", style: "human" });
  assert.equal(high.enabled, true);
  assert.equal(high.count, 12);
  assert.equal(high.mode, "always");
  assert.equal(high.style, "auto");

  const low = clampCompanionConfig({ enabled: false, count: 1, mode: "idle", style: "heixiu" });
  assert.equal(low.enabled, false);
  assert.equal(low.count, 3);
  assert.equal(low.mode, "idle");
  assert.equal(low.style, "heixiu");

  const def = clampCompanionConfig();
  assert.equal(def.enabled, true);
  assert.equal(def.style, "auto");
});

test("all 8 built-in skins have distinct buddy themes in auto style and classic heixiu in heixiu style", () => {
  const skins = ["capybara", "naiwa", "dimo", "usagi", "hellokitty", "rilakkuma", "cat", "xiaohei2d"];
  for (const skin of skins) {
    assert.ok(BUDDY_THEMES[skin], `missing theme for ${skin}`);
    assert.equal(resolveBuddyTheme(skin, "heixiu").body, BUDDY_THEMES.xiaohei2d.body);
    assert.equal(resolveBuddyTheme(skin, "auto").body, BUDDY_THEMES[skin].body);
  }
  assert.ok(radiusForTier(12) > radiusForTier(2));
  assert.ok(radiusForTier(2) > radiusForTier(1));
});

test("spawn, Dock landing, merge hold -> double-click burst, and bowling collision", () => {
  const events = [];
  const engine = new HeixiuEngine({
    width: 1280,
    height: 800,
    onEvent: (type, payload) => events.push({ type, payload }),
  });
  engine.setViewport(1280, 800, { x: 200, y: 740, w: 880, h: 60, side: "bottom" }, [
    { x: 120, y: 260, w: 600, h: 380 },
  ]);
  engine.setConfig({ enabled: true, count: 6, mode: "always" });
  assert.equal(engine.buddies.length, 6);

  // 推进物理落地到 Dock 顶边
  for (let i = 0; i < 90; i++) engine.step(0.016);
  assert.ok(engine.buddies.every((b) => b.y <= 740));

  // 合体：拖动第 0 只靠近地板上的第 1 只保持超过 MERGE_HOLD_SEC 后松手
  const a = engine.buddies[0];
  const b = engine.buddies[1];
  const floorRestY = engine.floorY - radiusForTier(1);
  a.x = 480; a.y = floorRestY; a.vx = 0; a.vy = 0; a.grounded = true;
  b.x = 532; b.y = floorRestY; b.vx = 0; b.vy = 0; b.grounded = true;
  engine.pointerDown(a.x, a.y, { button: 0 });
  engine.pointerMove(b.x - 10, b.y);
  for (let i = 0; i < 30; i++) {
    b.vx = 0; b.x = 532; b.y = floorRestY;
    engine.step(0.02);
  }
  assert.ok(engine.drag.mergeHoldSec >= MERGE_HOLD_SEC);
  engine.pointerUp(b.x - 10, b.y);
  assert.equal(engine.buddies.length, 5);
  const merged = engine.buddies.find((x) => x.tier === 2);
  assert.ok(merged, "merged tier-2 buddy exists");
  assert.ok(events.some((e) => e.type === "merge"));

  // 双击合体大球扇形炸散还原
  engine.pointerDown(merged.x, merged.y, { button: 0 });
  engine.pointerUp(merged.x, merged.y);
  engine.step(0.05);
  engine.pointerDown(merged.x, merged.y, { button: 0 });
  engine.pointerUp(merged.x, merged.y);
  assert.equal(engine.buddies.length, 6);
  assert.ok(events.some((e) => e.type === "explode"));
});

test("tricks (bowling, tower, mergeAll, sneeze), slingshot, and 4-button radial menu work cleanly", () => {
  const events = [];
  const engine = new HeixiuEngine({
    width: 1280,
    height: 800,
    onEvent: (type) => events.push(type),
  });
  engine.setConfig({ enabled: true, count: 6, mode: "always" });
  for (let i = 0; i < 30; i++) engine.step(0.02);

  engine.arrangeTower();
  assert.ok(engine.buddies.some((b) => b.stackedOnId !== null));

  engine.triggerSneeze();
  assert.ok(events.includes("sneeze"));

  engine.arrangeBowling();
  // 排好队：1 只保龄球在左侧，其余瓶阵在右侧
  const xs = engine.buddies.map((b) => b.x).sort((x, y) => x - y);
  assert.ok(xs.at(-1) - xs[0] > 200, "bowling formation separates striker and pins");

  // 右键弹出四键圆弧菜单并点击「发呆/回家/召唤/变花样」按钮
  const target = engine.buddies[0];
  engine.pointerDown(target.x, target.y, { button: 2 });
  const btns = engine.getRadialButtons();
  assert.equal(btns.length, 4);
  const trickBtn = btns.find((x) => x.id === "trick");
  assert.ok(trickBtn);
  engine.pointerDown(trickBtn.x, trickBtn.y, { button: 0 });
  assert.equal(engine.radialMenu, null);

  // Shift+拖拽弹弓发射
  const b0 = engine.buddies[0];
  engine.pointerDown(b0.x, b0.y, { button: 0, shiftKey: true });
  assert.ok(engine.sling);
  engine.pointerMove(b0.x - 100, b0.y + 40);
  engine.pointerUp(b0.x - 100, b0.y + 40);
  assert.equal(engine.sling, null);
  assert.ok(b0.vx > 150);

  // 合体成一只大球并召回
  engine.mergeAll();
  assert.equal(engine.buddies.length, 1);
  assert.ok(engine.buddies[0].tier >= 2);
  engine.recallAll(true);
  assert.equal(engine.buddies.length, 0);
});

test("sleeping buddies flank beside main pet near screen edge instead of bunching underneath its belly", () => {
  const engine = new HeixiuEngine({ width: 1440, height: 900 });
  engine.setViewport(1440, 900, { x: 200, y: 830, w: 1040, h: 70, side: "bottom" }, []);
  // 模拟右下角主宠窗口（外框 280x376）
  engine.setPetAnchor({ x: 1140, y: 454, w: 280, h: 376 });
  engine.setConfig({ enabled: true, count: 4, mode: "always" });
  engine.setPetSleeping(true);
  for (let i = 0; i < 240; i++) engine.step(0.02);

  const catCenterX = 1140 + 140;
  for (const b of engine.buddies) {
    assert.ok(
      Math.abs(b.x - catCenterX) >= 65,
      `buddy ${b.id} at x=${b.x.toFixed(1)} must stay clear of cat center ${catCenterX}`,
    );
  }
});

test("buddies stay awake and round while user types or moves mouse, and wake when main pet wakes", () => {
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const engine = new HeixiuEngine({ width: 1440, height: 900, rand });
  engine.setConfig({ enabled: true, count: 6, mode: "always" });
  engine.setPetAnchor({ x: 1140, y: 454, w: 280, h: 376, sleeping: false });
  // 模拟日常办公 100 秒（每 20 秒敲键或移动鼠标）
  for (let sec = 0; sec < 100; sec++) {
    for (let i = 0; i < 20; i++) engine.step(0.05);
    if (sec % 20 === 0) engine.noteTyping();
    if (sec % 15 === 0) engine.pointerMove(300 + sec * 3, 240);
  }
  assert.ok(engine.buddies.every((b) => b.state !== "sleep" && b.state !== "drowsy"));

  // 主宠入睡则一起睡，主宠苏醒立刻全员醒来
  engine.setPetSleeping(true);
  for (let i = 0; i < 1100; i++) engine.step(0.02);
  assert.ok(engine.buddies.some((b) => b.state === "sleep"));
  engine.setPetSleeping(false);
  assert.ok(engine.buddies.every((b) => b.state !== "sleep"));
});

test("radial menu 'add' genuinely spawns an extra buddy without syncSquadTarget deleting it, and 'recall' keeps it recalled", () => {
  const engine = new HeixiuEngine({ width: 1440, height: 900 });
  engine.setConfig({ enabled: true, count: 6, mode: "always" });
  for (let i = 0; i < 40; i++) engine.step(0.02);
  assert.equal(engine.totalUnits(), 6);

  // 右键点击某只球并选择「再放 1 只」
  const b0 = engine.buddies[0];
  engine.pointerDown(b0.x, b0.y, { button: 2 });
  const addBtn = engine.getRadialButtons().find((b) => b.id === "add");
  assert.ok(addBtn);
  engine.pointerDown(addBtn.x, addBtn.y, { button: 0 });
  for (let i = 0; i < 80; i++) engine.step(0.02);
  assert.equal(engine.totalUnits(), 7, "new buddy stays alive instead of being trimmed on next frame");

  // 右键选择「叫回这只」
  const b1 = engine.buddies[0];
  engine.pointerDown(b1.x, b1.y, { button: 2 });
  const recallBtn = engine.getRadialButtons().find((b) => b.id === "recall");
  assert.ok(recallBtn);
  engine.pointerDown(recallBtn.x, recallBtn.y, { button: 0 });
  for (let i = 0; i < 80; i++) engine.step(0.02);
  assert.equal(engine.totalUnits(), 6, "recalled buddy stays recalled instead of instantly respawning");
});

test("evolved character companion species (orange_monster, naidou, etc.) and 2D Xiaohei cursor pack reuse", () => {
  assert.equal(resolveBuddyTheme("capybara", "auto").species, "orange_monster");
  assert.equal(resolveBuddyTheme("capybara", "auto").label, "橘子怪");
  assert.equal(resolveBuddyTheme("naiwa", "auto").species, "naidou");
  assert.equal(resolveBuddyTheme("naiwa", "auto").label, "奶豆");
  assert.equal(resolveBuddyTheme("usagi", "auto").species, "bunny_mochi");
  assert.equal(resolveBuddyTheme("hellokitty", "auto").species, "kitty_mochi");
  assert.equal(resolveBuddyTheme("rilakkuma", "auto").species, "honey_bear");
  assert.equal(resolveBuddyTheme("dimo", "auto").species, "star_sprite");
  assert.equal(resolveBuddyTheme("xiaohei2d", "auto").species, "heixiu");

  // 2D 小黑复用 3D 小黑的「月光巡游」指针套装
  assert.equal(getPackForPetSkin("xiaohei2d")?.id, "xiaohei");
  assert.equal(getPackForPetSkin("cat")?.id, "xiaohei");
  assert.equal(getPackForPetSkin("capybara")?.id, "capybara");
  assert.equal(getPackForPetSkin("naiwa")?.id, "naiwa");
});

test("universal stage FX drives 360° swim entrance, wake stretch, rope drag pendulum, and hand-charge pop", () => {
  const fx = createUniversalStageFx({ rand: () => 0.25 });
  assert.equal(fx.isActive(), false);
  assert.equal(getStageFxPalette("capybara").rope, "#ff9b2e");
  assert.equal(getStageFxPalette("naiwa").clasp, "#f7e272");

  // 1. 划水 360° 翻滚冲场并触发落地波纹
  assert.equal(fx.startEntrance("swim"), "swim");
  assert.equal(fx.isActive(), true);
  let landed = false;
  let sawSpin = false;
  for (let i = 0; i < 110; i++) {
    const ev = fx.step(0.016);
    if (ev.entranceLanded) landed = true;
    const tf = fx.getTransform();
    if (Math.abs(tf.rotDeg) > 45) sawSpin = true;
  }
  assert.equal(sawSpin, true, "swim entrance should rotate through 360° flip");
  assert.equal(landed, true, "swim entrance should emit entranceLanded impact");
  assert.equal(fx.isActive(), false, "entrance should settle cleanly back to idle");

  // 2. 3D 拖拽时彻底让位给原生 WebGL 悬空摆荡，零 2D 线条叠层与零 CSS transform 干扰
  fx.startAction("hum");
  assert.equal(fx.isActive(), true);
  fx.step(0.016, { grabbed: true });
  assert.equal(fx.isActive(), false, "3D drag must yield cleanly to native WebGL grab without CSS/2D overhead");
  assert.equal(fx.getTransform().active, false);

  // 3. 撸猫手压扁充能达到阈值后弹出小跟班
  fx.handDown();
  for (let i = 0; i < Math.ceil((HAND_CHARGE_SEC / 0.02) + 5); i++) fx.step(0.02);
  assert.ok(fx.getOverlayState().chargeRing?.ready, "charge ring turns ready at full squish");
  const pop = fx.handUp();
  assert.equal(pop.popped, true);
});

test("stationary mouse & edge sleepCircle settle calmly without crowding, bowling loops, or spinning", () => {
  const mkRand = (seed) => {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0x100000000;
    };
  };

  // 1. 120s stationary desktop: zero spontaneous bowling hits, zero dizzy spins, spacious spacing
  let idleHits = 0;
  const idleEng = new HeixiuEngine({
    width: 1440,
    height: 900,
    rand: mkRand(1),
    onEvent: (t) => { if (t === "bowling-hit") idleHits += 1; },
  });
  idleEng.setPetAnchor({ x: 1140, y: 500, w: 280, h: 360, sleeping: false });
  idleEng.setConfig({ enabled: true, count: 6, mode: "always" });
  let maxRot = 0;
  for (let i = 0; i < 6000; i++) {
    idleEng.step(0.02);
    for (const b of idleEng.buddies) {
      assert.notEqual(b.state, "dizzy", "idle buddies must never spontaneously knock each other dizzy");
      if (Math.abs(b.rot) > maxRot) maxRot = Math.abs(b.rot);
    }
  }
  assert.equal(idleHits, 0);
  assert.ok(maxRot < 0.15, `expected zero idle spin, got maxRot=${maxRot}`);

  // 2. Left-edge sleepCircle with all 6 buddies jammed in corner: settles peacefully with zero spin/overlap
  let sleepHits = 0;
  const sleepEng = new HeixiuEngine({
    width: 1280,
    height: 720,
    rand: mkRand(9),
    onEvent: (t) => { if (t === "bowling-hit") sleepHits += 1; },
  });
  sleepEng.setPetAnchor({ x: 20, y: 360, w: 280, h: 360, sleeping: true });
  sleepEng.setConfig({ enabled: true, count: 6, mode: "always" });
  sleepEng.buddies.forEach((b, i) => {
    b.x = 60 + i * 15;
    b.y = sleepEng.floorY - radiusForTier(1);
    b.grounded = true;
  });
  let airAfterSettle = 0;
  let maxSleepRot = 0;
  for (let i = 0; i < 900; i++) {
    sleepEng.step(0.02);
    for (const b of sleepEng.buddies) {
      if (i > 350 && !b.grounded) airAfterSettle += 1;
      if (Math.abs(b.rot) > maxSleepRot) maxSleepRot = Math.abs(b.rot);
    }
  }
  assert.equal(sleepHits, 0);
  assert.equal(airAfterSettle, 0, "sleeping buddies must stay peacefully grounded once settled");
  assert.ok(maxSleepRot < 0.1, `expected zero spin during sleep settle, got ${maxSleepRot}`);
  assert.ok(sleepEng.buddies.every((b) => b.state === "sleep"));
  const xs = sleepEng.buddies.map((b) => b.x).sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i++) {
    assert.ok(xs[i] - xs[i - 1] >= radiusForTier(1) * 2 - 1, `sleeping buddies must not overlap (${xs[i - 1]} vs ${xs[i]})`);
  }

  // 3. Explicit slingshot throw STILL triggers real bowling knockdown!
  let realHits = 0;
  const bowlEng = new HeixiuEngine({
    width: 1280,
    height: 800,
    rand: mkRand(3),
    onEvent: (t) => { if (t === "bowling-hit") realHits += 1; },
  });
  bowlEng.setConfig({ enabled: true, count: 6, mode: "always" });
  bowlEng.arrangeBowling();
  const striker = bowlEng.buddies[0];
  bowlEng.startSlingshot(striker.id, striker.x - 160, striker.y + 18);
  bowlEng.releaseSlingshot(striker.x - 160, striker.y + 18);
  for (let i = 0; i < 120; i++) bowlEng.step(0.016);
  assert.ok(realHits >= 1, "explicit slingshot into bowling pins must still trigger bowling-hit");
});
