// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_BAR_PET_GAP,
  BASE_H,
  BASE_W,
  BUBBLE_TAIL_GAP,
  HUD_HEADROOM,
  HUD_STACK_GAP,
  SKIN_TOP_RATIO,
  TOP_EDGE_PAD,
  computeAiPillLayoutMode,
  computeBubbleHorizontalLayout,
  computeHudVerticalLayout,
  computePetSafeTopY,
  computeStageLayout,
  formatRateNum,
  windowSizeForScale,
} from "../src/hud-layout.js";

test("windowSizeForScale adds fixed HUD_HEADROOM above scaled 560x520 stage", () => {
  for (const s of [0.35, 0.4, 0.5, 0.65, 0.8, 1, 1.5, 2]) {
    const win = windowSizeForScale(s);
    assert.equal(win.width, Math.round(BASE_W * s));
    assert.equal(win.height, Math.round(BASE_H * s) + HUD_HEADROOM);

    const stage = computeStageLayout(win.width, win.height);
    assert.ok(Math.abs(stage.scale - win.width / BASE_W) < 1e-6);
    assert.ok(Math.abs(stage.offY - (win.height - stage.stageH)) < 1e-6);
    assert.ok(stage.offY >= HUD_HEADROOM - 1);
  }
});

test("computeStageLayout stays backward compatible (offY = 0) on standard 560:520 viewports", () => {
  const obs = computeStageLayout(560, 520);
  assert.equal(obs.scale, 1);
  assert.equal(obs.offX, 0);
  assert.equal(obs.offY, 0);

  const half = computeStageLayout(280, 260);
  assert.equal(half.scale, 0.5);
  assert.equal(half.offX, 0);
  assert.equal(half.offY, 0);
});

test("computePetSafeTopY lifts ceiling for tall ears, headwear accessories, and live head bounce", () => {
  const stage = computeStageLayout(364, 454); // scale 0.65 with headroom
  const capyBase = computePetSafeTopY({
    skinId: "capybara",
    stageOffY: stage.offY,
    stageH: stage.stageH,
    stageScale: stage.scale,
  });
  const capyCrown = computePetSafeTopY({
    skinId: "capybara",
    accessory: "crown",
    stageOffY: stage.offY,
    stageH: stage.stageH,
    stageScale: stage.scale,
  });
  const capyHeadphones = computePetSafeTopY({
    skinId: "capybara",
    accessory: "headphones",
    stageOffY: stage.offY,
    stageH: stage.stageH,
    stageScale: stage.scale,
  });
  const usagi = computePetSafeTopY({
    skinId: "usagi",
    stageOffY: stage.offY,
    stageH: stage.stageH,
    stageScale: stage.scale,
  });
  const capyJump = computePetSafeTopY({
    skinId: "capybara",
    stageOffY: stage.offY,
    stageH: stage.stageH,
    stageScale: stage.scale,
    headPointY: stage.offY + 40,
  });

  assert.ok(capyCrown < capyBase - 15, "crown should raise safe ceiling above orange");
  assert.ok(capyHeadphones < capyBase - 10, "headphones should raise safe ceiling");
  assert.ok(usagi < capyBase, "usagi tall ears should require higher clearance than capybara");
  assert.ok(capyJump < capyBase, "live upward head jump should dynamically lift safe ceiling");
});

test("bubble + AI HUD never overlap pet or top edge across all desktop scales and skins", () => {
  const skins = Object.keys(SKIN_TOP_RATIO);
  const scales = [0.35, 0.4, 0.5, 0.65, 0.8, 1, 1.5];

  for (const skinId of skins) {
    for (const s of scales) {
      const win = windowSizeForScale(s);
      const stage = computeStageLayout(win.width, win.height);
      const safePetTopY = computePetSafeTopY({
        skinId,
        stageOffY: stage.offY,
        stageH: stage.stageH,
        stageScale: stage.scale,
      });

      // Bubble alone (multi-line 46px)
      const soloBubble = computeHudVerticalLayout({
        viewportH: win.height,
        safePetTopY,
        bubbleVisible: true,
        bubbleH: 46,
        aiBarVisible: false,
      });
      assert.ok(soloBubble.bubbleTop >= TOP_EDGE_PAD, `${skinId}@${s} bubble clipped top`);
      assert.ok(
        soloBubble.bubbleTop + 46 <= safePetTopY - BUBBLE_TAIL_GAP + 0.5,
        `${skinId}@${s} bubble touched pet`,
      );

      // AI bar alone (2-row 44px)
      const soloAi = computeHudVerticalLayout({
        viewportH: win.height,
        safePetTopY,
        bubbleVisible: false,
        aiBarVisible: true,
        aiBarH: 44,
      });
      assert.ok(soloAi.aiBarTop >= TOP_EDGE_PAD, `${skinId}@${s} aiBar clipped top`);
      assert.ok(
        soloAi.aiBarTop + 44 <= safePetTopY - AI_BAR_PET_GAP + 0.5,
        `${skinId}@${s} aiBar touched pet`,
      );

      // Both AI bar (44px) + multi-line bubble (44px) simultaneously
      const both = computeHudVerticalLayout({
        viewportH: win.height,
        safePetTopY,
        bubbleVisible: true,
        bubbleH: 44,
        aiBarVisible: true,
        aiBarH: 44,
      });
      assert.equal(both.aiBarSuppressed, false, `${skinId}@${s} desktop headroom should fit both HUDs`);
      assert.ok(both.aiBarTop >= TOP_EDGE_PAD, `${skinId}@${s} stacked aiBar clipped top`);
      assert.ok(
        both.aiBarTop + 44 + HUD_STACK_GAP <= both.bubbleTop + 0.5,
        `${skinId}@${s} aiBar overlapped bubble`,
      );
      assert.ok(
        both.bubbleTop + 44 <= safePetTopY - BUBBLE_TAIL_GAP + 0.5,
        `${skinId}@${s} stacked bubble overlapped pet`,
      );
    }
  }
});

test("cramped zero-headroom viewport yields AI bar rather than covering pet", () => {
  const cramped = computeHudVerticalLayout({
    viewportH: 208,
    safePetTopY: 52,
    bubbleVisible: true,
    bubbleH: 44,
    aiBarVisible: true,
    aiBarH: 44,
  });
  assert.equal(cramped.aiBarSuppressed, true);
  assert.ok(cramped.bubbleTop >= TOP_EDGE_PAD);
  assert.ok(cramped.bubbleMaxHeight != null && cramped.bubbleTop + cramped.bubbleMaxHeight <= 52 - BUBBLE_TAIL_GAP + 0.5);
});

test("computeBubbleHorizontalLayout keeps symmetric margins and tracks head tail offset", () => {
  // Full-width bubble at 280px compact viewport -> symmetric 6px/6px padding
  const compact = computeBubbleHorizontalLayout({ viewportW: 280, bubbleW: 268, headX: 132 });
  assert.equal(compact.left, 140);
  assert.ok(compact.tailX >= 18 && compact.tailX <= 250);
  assert.ok(Math.abs(compact.tailX - (132 - (140 - 134))) < 0.2);

  // Off-center right head clamps bubble inside right margin while shifting tail right
  const rightClamped = computeBubbleHorizontalLayout({ viewportW: 364, bubbleW: 220, headX: 310 });
  assert.ok(rightClamped.left + 110 <= 364 - 8 + 0.1);
  assert.ok(rightClamped.tailX > 110);
});

test("computeAiPillLayoutMode always separates tok/s rate onto header row so detail is never crushed", () => {
  // Any visible rate => stacked 2-row card regardless of viewport width
  for (const vw of [196, 224, 280, 364, 560]) {
    const mode = computeAiPillLayoutMode({
      viewportW: vw,
      hasRate: true,
      detailText: "执行中 · 排查遮挡",
      multiCount: 1,
    });
    assert.equal(mode.stacked, true, `hasRate must stack at vw=${vw}`);
    assert.equal(mode.maxDetailLines, 2);
  }

  // Multi-tool stacks with compact 1-line detail
  const multi = computeAiPillLayoutMode({
    viewportW: 560,
    hasRate: false,
    detailText: "运行中…",
    multiCount: 2,
  });
  assert.equal(multi.stacked, true);
  assert.equal(multi.maxDetailLines, 1);

  // Compact viewport or long prompt without rate also stacks
  assert.equal(
    computeAiPillLayoutMode({ viewportW: 280, hasRate: false, detailText: "运行中…", multiCount: 1 }).stacked,
    true,
  );
  assert.equal(
    computeAiPillLayoutMode({
      viewportW: 560,
      hasRate: false,
      detailText: "待确认 · Run cargo test --manifest-path src-tauri/Cargo.toml",
      multiCount: 1,
    }).stacked,
    true,
  );

  // Short status without rate on wide viewport stays compact single-row capsule
  assert.equal(
    computeAiPillLayoutMode({ viewportW: 560, hasRate: false, detailText: "待确认", multiCount: 1 }).stacked,
    false,
  );
});

test("formatRateNum formats single, double, triple digit, and K rates stably", () => {
  assert.equal(formatRateNum(8.4), "8.4");
  assert.equal(formatRateNum(68.42), "68.4");
  assert.equal(formatRateNum(128.5), "128.5");
  assert.equal(formatRateNum(1250), "1.3K");
});
