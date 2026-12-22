// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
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
  computeSteadyHudAnchor,
  formatRateNum,
  placeReminderAbovePet,
  windowSizeForScale,
} from "../src/hud-layout.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("windowSizeForScale adds fixed HUD_HEADROOM above scaled 560x520 stage", () => {
  for (const s of [0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.65, 0.8, 1, 1.5, 2]) {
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
  const scales = [0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.65, 0.8, 1, 1.5];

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

test("computeSteadyHudAnchor stays strictly invariant to per-frame bounce/breathe/headPoint phase", () => {
  const win = windowSizeForScale(0.65);
  const stage = computeStageLayout(win.width, win.height);

  for (const skinId of Object.keys(SKIN_TOP_RATIO)) {
    const base = computeSteadyHudAnchor({
      skinId,
      stageOffX: stage.offX,
      stageOffY: stage.offY,
      stageW: stage.stageW,
      stageH: stage.stageH,
      stageScale: stage.scale,
      viewportW: win.width,
    });

    // Simulate extreme per-frame breathing, typing bounce, arm swing, and head projection jitter
    for (const phase of [0, 0.25, 0.5, 0.75, 1]) {
      const animated = computeSteadyHudAnchor({
        skinId,
        stageOffX: stage.offX,
        stageOffY: stage.offY,
        stageW: stage.stageW,
        stageH: stage.stageH,
        stageScale: stage.scale,
        viewportW: win.width,
        headPointX: stage.offX + stage.stageW * (0.3 + phase * 0.4),
        headPointY: stage.offY + 20 + Math.sin(phase * Math.PI * 2) * 35,
        breathePhase: phase,
        bounceY: -18 * phase,
        bobY: 12 * Math.cos(phase * Math.PI),
        hop: phase,
        sway: (phase - 0.5) * 1.6,
      });

      assert.equal(animated.safePetTopY, base.safePetTopY, `${skinId} vertical anchor must ignore live animation`);
      assert.equal(animated.anchorX, base.anchorX, `${skinId} horizontal anchor must ignore live animation`);
    }
  }

  // Still smoothly re-anchors on static state transitions (skin switch, resize, accessory, edge-peek)
  const capy = computeSteadyHudAnchor({
    skinId: "capybara",
    stageOffX: stage.offX,
    stageOffY: stage.offY,
    stageW: stage.stageW,
    stageH: stage.stageH,
    stageScale: stage.scale,
    viewportW: win.width,
  });
  const usagi = computeSteadyHudAnchor({
    skinId: "usagi",
    stageOffX: stage.offX,
    stageOffY: stage.offY,
    stageW: stage.stageW,
    stageH: stage.stageH,
    stageScale: stage.scale,
    viewportW: win.width,
  });
  const peekLeft = computeSteadyHudAnchor({
    skinId: "capybara",
    stageOffX: stage.offX,
    stageOffY: stage.offY,
    stageW: stage.stageW,
    stageH: stage.stageH,
    stageScale: stage.scale,
    viewportW: win.width,
    peekSide: "left",
    peekPopped: false,
  });
  const peekRight = computeSteadyHudAnchor({
    skinId: "capybara",
    stageOffX: stage.offX,
    stageOffY: stage.offY,
    stageW: stage.stageW,
    stageH: stage.stageH,
    stageScale: stage.scale,
    viewportW: win.width,
    peekSide: "right",
    peekPopped: false,
  });

  assert.ok(usagi.safePetTopY < capy.safePetTopY, "switching to taller-eared pet should re-anchor upward");
  assert.ok(peekLeft.anchorX < capy.anchorX, "left edge-peek should shift steady crown anchor left");
  assert.ok(peekRight.anchorX > capy.anchorX, "right edge-peek should shift steady crown anchor right");
});

test("HUD CSS & render loop enforce anti-jitter locks (tabular-nums, single-line ellipsis, zero shell scale/bob, no per-frame HUD chase)", () => {
  const css = fs.readFileSync(path.join(ROOT, "src", "style.css"), "utf8");
  const appSrc = fs.readFileSync(path.join(ROOT, "src", "app.js"), "utf8");

  // 1. render() must NEVER call layoutTopHud / positionPetBubble every animation frame
  const renderBlock = appSrc.slice(appSrc.indexOf("function render("), appSrc.indexOf("async function syncObsSkin("));
  assert.doesNotMatch(renderBlock, /positionPetBubble\s*\(/, "render() must not chase pet head per-frame");
  assert.doesNotMatch(renderBlock, /layoutTopHud\s*\(/, "render() must not re-layout HUD per-frame");
  assert.match(appSrc, /const anchor = getSteadyHudAnchor\(vw\)/, "layoutTopHud must use steady anchor");

  // 2. tok/s badge enforces tabular-nums + stable min-width
  const rateRule = css.match(/\.ai-pill\s+\.ai-rate\s*\{([^}]*)\}/);
  assert.ok(rateRule, "missing .ai-pill .ai-rate rule");
  assert.match(rateRule[1], /font-variant-numeric:\s*tabular-nums/, ".ai-rate must lock tabular-nums");
  assert.match(rateRule[1], /min-width:\s*\d+px/, ".ai-rate must lock a stable min-width");

  // 3. Stacked AI HUD card locks steady width/height and single-line ellipsis on detail
  const stackedPillRule = css.match(/\.ai-pill\.is-stacked\s*\{([^}]*)\}/);
  assert.ok(stackedPillRule, "missing .ai-pill.is-stacked rule");
  assert.match(stackedPillRule[1], /width:\s*100%/, "stacked AI card must fill steady .ai-bar width");
  assert.match(stackedPillRule[1], /height:\s*\d+px/, "stacked AI card must lock steady height");

  const stackedDetailRule = css.match(/\.ai-pill\.is-stacked\s+\.ai-detail\s*\{([^}]*)\}/);
  assert.ok(stackedDetailRule, "missing .ai-pill.is-stacked .ai-detail rule");
  assert.match(stackedDetailRule[1], /white-space:\s*nowrap/, "stacked detail must never wrap 1<->2 lines");
  assert.match(stackedDetailRule[1], /overflow:\s*hidden/, "stacked detail must clip overflow");
  assert.match(stackedDetailRule[1], /text-overflow:\s*ellipsis/, "stacked detail must use single-line ellipsis");

  // 4. Zero shell scale() or vertical translateY() animations on HUD pill/bubble containers
  for (const kfName of ["ai-pill-in", "ai-pill-out", "ai-pulse", "ai-rate-dot"]) {
    const kfMatch = css.match(new RegExp(`@keyframes\\s+${kfName}\\s*\\{([\\s\\S]*?)\\r?\\n\\}`));
    assert.ok(kfMatch, `missing @keyframes ${kfName}`);
    assert.doesNotMatch(kfMatch[1], /scale\s*\(/, `@keyframes ${kfName} must not use scale()`);
    assert.doesNotMatch(kfMatch[1], /translateY\s*\(/, `@keyframes ${kfName} must not use translateY()`);
  }

  const bubbleRule = css.match(/\.pet-bubble\s*\{([^}]*)\}/);
  assert.ok(bubbleRule, "missing .pet-bubble rule");
  assert.doesNotMatch(bubbleRule[1], /scale\s*\(/, ".pet-bubble container must not animate scale()");
  assert.doesNotMatch(bubbleRule[1], /translateY\s*\(/, ".pet-bubble container must not animate translateY()");
});

test("reminders stay a full gap above the rendered pet top", () => {
  const safe = computePetSafeTopY({ skinId: "naiwa", stageOffY: 116, stageH: 520, stageScale: 1 });
  const placed = placeReminderAbovePet({ safePetTopY: safe, reminderH: 36, top: 6, gap: 4 });
  assert.equal(placed.clearsPet, true);
  assert.ok(placed.bottom <= safe - 4);
  const stacked = computeHudVerticalLayout({
    viewportH: 636,
    safePetTopY: safe,
    topEdge: placed.bottom + HUD_STACK_GAP,
    bubbleVisible: true,
    aiBarVisible: true,
    bubbleH: 36,
    aiBarH: 28,
  });
  assert.ok(stacked.bubbleTop + 36 <= safe - BUBBLE_TAIL_GAP + 0.6);
  assert.ok(stacked.aiBarTop + 28 <= stacked.bubbleTop);
});

test("computeStageLayout honors requestedScale below 40% even when Windows clamps viewport width to 224px", () => {
  const stage20 = computeStageLayout(224, 220, 0.2);
  assert.equal(stage20.scale, 0.2);
  assert.equal(stage20.stageW, 112);
  assert.equal(stage20.stageH, 104);
  assert.equal(stage20.offX, 56);
  assert.equal(stage20.offY, 116);

  const stage30 = computeStageLayout(224, 272, 0.3);
  assert.equal(stage30.scale, 0.3);
  assert.equal(stage30.stageW, 168);
  assert.equal(stage30.offX, 28);
});
