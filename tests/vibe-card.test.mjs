// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import {
  buildShareCaption,
  computeBadge,
  computeVibeAchievements,
  estimateAiOutputChars,
  estimateTypedChars,
  formatChineseWords,
  getEditorialToolColor,
  getEditorialToolLabel,
  getVibeCardSheetColors,
  getVibeCardSkinTheme,
} from "../src/vibe-card.js";

test("estimateTypedChars and estimateAiOutputChars convert raw counts intuitively", () => {
  assert.equal(estimateTypedChars(0), 0);
  assert.equal(estimateTypedChars(1), 1);
  assert.equal(estimateTypedChars(2500), 1000);
  assert.equal(estimateTypedChars(3200), 1280);

  assert.equal(estimateAiOutputChars(0), 0);
  assert.equal(estimateAiOutputChars(10_000), 8000);
  assert.equal(formatChineseWords(0), "0 字");
  assert.equal(formatChineseWords(1280), "1,280 字");
  assert.equal(formatChineseWords(1280, { compact: true }), "1.3千字");
  assert.equal(formatChineseWords(54_720), "5.47万字");
  assert.equal(formatChineseWords(54_720, { compact: true }), "5.5万字");
});

test("pure hand-typing mode bridges keystrokes to estimated words before equivalent output", () => {
  const ach = computeVibeAchievements({
    keys: 3200,
    peakKpm: 145,
    pets: 3,
    strikes: 0,
    totalTokens: 0,
  });

  assert.equal(ach.hasAi, false);
  assert.equal(ach.handChars, 1280);
  assert.equal(ach.handWordsText, "1,280 字");
  assert.match(ach.headlineFull, /手打约 1,280 字/);
  assert.match(ach.headlineFull, /千字长文/);
  assert.equal(ach.cards[0].label, "手打估算字数");
  assert.equal(ach.cards[0].value, "≈ 1.3千字");
  assert.match(ach.cards[0].sub, /行代码/);

  const caption = buildShareCaption({ stats: { keys: 3200, peakKpm: 145, pets: 3 } });
  assert.match(caption, /3,200 键（约 1,280 字/);
  assert.ok(caption.includes("https://vibepaw.app"));
  assert.ok(!caption.includes("arongjun.github.io"));
});

test("AI + hand mode exposes hand words, AI output words, word-to-word leverage, and grounded cards", () => {
  const ach = computeVibeAchievements({
    keys: 2500,
    peakKpm: 160,
    pets: 4,
    aiTurns: 18,
    totalTokens: 4_820_000,
    inputTokens: 651_600,
    cacheTokens: 4_100_000,
    outputTokens: 68_400,
  });

  assert.equal(ach.hasAi, true);
  assert.equal(ach.handChars, 1000);
  assert.equal(ach.aiOutputChars, 54_720);
  assert.equal(ach.totalOutputChars, 55_720);
  // 54,720 / 1,000 -> 55x word leverage (hand 1 char -> AI 55 chars)
  assert.equal(ach.leverage, 55);
  assert.match(ach.headlineFull, /共写 5\.6万字/);
  assert.equal(ach.cards[0].label, "人机实际产出");
  assert.equal(ach.cards[0].value, "≈ 5.6万字");
  assert.match(ach.cards[0].posterSub, /手 1\.0千字 \+ AI 5\.5万字/);

  const wordsPerspective = ach.perspectives.find((p) => p.id === "words");
  assert.ok(wordsPerspective, "should include explicit hand+AI word breakdown perspective");
  assert.match(wordsPerspective.prefix, /手打 1\.0千字 \+ AI 5\.5万字/);

  const caption = buildShareCaption({
    stats: { keys: 2500, peakKpm: 160, pets: 4, aiTotal: 18 },
    aiUsage: {
      total_tokens: 4_820_000,
      input_tokens: 651_600,
      cache_tokens: 4_100_000,
      output_tokens: 68_400,
      total_turns: 18,
    },
  });
  assert.match(caption, /2,500 键（约 1,000 字）/);
  assert.match(caption, /共写约 5\.57万字/);

  const priced = computeVibeAchievements({
    keys: 500,
    aiTurns: 4,
    totalTokens: 1_000_000,
    inputTokens: 200_000,
    cacheTokens: 700_000,
    outputTokens: 100_000,
    estCostUsd: 3.85,
    cacheSavedUsd: 3.15,
  });
  assert.equal(priced.apiUsd, 3.85);
  assert.equal(priced.cacheSavedUsd, 3.15);
});

test("computeBadge differentiates office-friendly warm badges from AI Vibe Coding badges", () => {
  // Pure office / writing / study (no AI tokens, no AI rounds)
  assert.equal(computeBadge({ keys: 0, clicks: 0 }), "佛系陪伴中 🐾");
  assert.equal(computeBadge({ keys: 1500, peakKpm: 110 }), "专注码字中 ✨");
  assert.equal(computeBadge({ keys: 5200, peakKpm: 130 }), "高能输出达人 🌟");
  assert.equal(computeBadge({ keys: 900, peakKpm: 175 }), "手速小马达 ⚡");

  // With AI activity: preserves original Vibe Coding badges
  assert.equal(computeBadge({ keys: 1500, totalTokens: 200_000 }), "人机合一中 ✨");
  assert.equal(computeBadge({ keys: 5200, totalTokens: 2_000_000 }), "Vibe 架构师 ⚡");
  assert.equal(computeBadge({ keys: 500, totalTokens: 12_000_000 }), "赛博包工头 👑");
  assert.equal(computeBadge({ keys: 500, totalTokens: 60_000_000 }), "Token 焚烧炉 🔥");
});

test("office mode surfaces clicks, focusMins, and streakDays cleanly in achievements and caption", () => {
  const ach = computeVibeAchievements({
    keys: 2400,
    clicks: 680,
    peakKpm: 135,
    pets: 2,
    focusMins: 90,
    streakDays: 5,
    totalTokens: 0,
  });
  assert.equal(ach.hasAi, false);
  assert.equal(ach.badge, "专注码字中 ✨");
  assert.equal(ach.cards[1].label, "今日专注时长");
  assert.equal(ach.cards[1].value, "1.5h");
  assert.equal(ach.cards[2].label, "桌宠陪伴连签");
  assert.equal(ach.cards[2].value, "第 5 天");
  assert.match(ach.stagePlaque, /陪伴第 5 天/);

  const caption = buildShareCaption({
    stats: { keys: 2400, clicks: 680, peakKpm: 135, pets: 2, focusMins: 90, streakDays: 5 },
  });
  assert.match(caption, /专注码字中/);
  assert.match(caption, /专注 1\.5h/);
  assert.match(caption, /鼠标 680 次/);
  assert.match(caption, /陪伴第 5 天/);

  // Pure mouse/focus user with 0 keys
  const mouseOnly = computeVibeAchievements({
    keys: 0,
    clicks: 320,
    focusMins: 55,
    streakDays: 3,
    totalTokens: 0,
  });
  assert.equal(mouseOnly.hasWork, true);
  assert.equal(mouseOnly.badge, "专注码字中 ✨");
  assert.equal(mouseOnly.cards[0].label, "鼠标互动点击");
  assert.equal(mouseOnly.cards[1].value, "55m");
});

function relLuminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

function contrast(a, b) {
  const [l1, l2] = [relLuminance(a), relLuminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

test("DailyTokenReport with grok / cursor tokens renders with friendly labels and high-contrast colors", () => {
  assert.equal(getEditorialToolColor("grok", "dark"), "#dda076");
  assert.equal(getEditorialToolColor("grok", "light"), "#a85d34");
  assert.ok(getEditorialToolColor("cursor", "dark"));
  assert.ok(getEditorialToolColor("cursor", "light"));
  assert.equal(getEditorialToolColor("unknown_tool", "dark"), null);

  // Backend dynamic name wins; missing name falls back to friendly label
  assert.equal(getEditorialToolLabel({ id: "cursor", name: "Grok Build" }), "Grok Build");
  assert.equal(getEditorialToolLabel({ id: "cursor" }), "Cursor / Grok Build");
  assert.equal(getEditorialToolLabel({ id: "grok", name: "" }), "Grok CLI");

  // Legend swatches must stay distinguishable on every skin's card sheet (>= 3:1 non-text contrast)
  for (const { dark, light } of getVibeCardSheetColors()) {
    for (const id of ["grok", "cursor"]) {
      assert.ok(contrast(getEditorialToolColor(id, "dark"), dark) >= 3, `${id} dark on ${dark}`);
      assert.ok(contrast(getEditorialToolColor(id, "light"), light) >= 3, `${id} light on ${light}`);
    }
  }

  const report = {
    total_tokens: 1_200_000,
    input_tokens: 300_000,
    cache_tokens: 850_000,
    output_tokens: 50_000,
    total_turns: 9,
    tools: [
      { id: "grok", name: "Grok CLI", total_tokens: 700_000 },
      { id: "cursor", name: "Grok Build", total_tokens: 500_000 },
    ],
  };
  const caption = buildShareCaption({ stats: { keys: 1500, aiTotal: 9 }, aiUsage: report });
  assert.ok(typeof caption === "string" && caption.length > 0);
  assert.match(caption, /分类明细：输入 300\.0K · 缓存 850\.0K\(71%\) · 输出 50\.0K/);
  assert.match(caption, /引擎：Grok CLI 700\.0K\(58%\) · Grok Build 500\.0K\(42%\)/);
  const xiaohei = getVibeCardSkinTheme("xiaohei2d");
  assert.equal(xiaohei.cnName, "小黑 · 2D");
  assert.ok(contrast(xiaohei.dark.ink1, xiaohei.dark.sheet) >= 7.0);
  assert.ok(contrast(xiaohei.light.ink1, xiaohei.light.sheet) >= 7.0);
  const ach = computeVibeAchievements({
    keys: 1500,
    aiTurns: 9,
    totalTokens: report.total_tokens,
    inputTokens: report.input_tokens,
    cacheTokens: report.cache_tokens,
    outputTokens: report.output_tokens,
  });
  assert.equal(ach.hasAi, true);
});

test("Santa Naiwa Vibe Card (naiwa & legacy doll/hoodie aliases) uses warm cream x vintage Christmas red velvet palette with high contrast", () => {
  const naiwa = getVibeCardSkinTheme("naiwa");
  assert.equal(naiwa.cnName, "圣诞奶蛙");
  assert.equal(naiwa.dark.sheet, "#1f1413");
  assert.equal(naiwa.dark.accent, "#e6c07b");
  assert.equal(naiwa.dark.glow, "#b8443f");
  assert.equal(naiwa.light.sheet, "#fdf7ef");
  assert.equal(naiwa.light.accent, "#992e2b");
  assert.equal(naiwa.light.ink1, "#3b2722");

  const dump = JSON.stringify(naiwa).toLowerCase();
  assert.ok(!dump.includes("#eef4fb") && !dump.includes("#3b78c2"), "must not contain legacy cold-blue colors");

  for (const legacy of ["doll", "hoodie", "santa_naiwa"]) {
    assert.deepEqual(getVibeCardSkinTheme(legacy), naiwa, `legacy alias ${legacy} must map to naiwa card theme`);
  }

  // Strict WCAG contrast locks on both dark & light card sheets
  assert.ok(contrast(naiwa.dark.ink1, naiwa.dark.sheet) >= 7.0, "dark card ink1 AAA");
  assert.ok(contrast(naiwa.dark.accent, naiwa.dark.sheet) >= 4.5, "dark card accent AA+");
  assert.ok(contrast(naiwa.light.ink1, naiwa.light.sheet) >= 7.0, "light card ink1 AAA");
  assert.ok(contrast(naiwa.light.ink2, naiwa.light.sheet) >= 4.5, "light card ink2 AA+");
  assert.ok(contrast(naiwa.light.accent, naiwa.light.sheet) >= 4.5, "light card accent AA+");
});

test("a batch counts each completed tool, celebrates once and resets dedup at local midnight", async () => {
  const { createStatsTracker } = await import("../src/vibe-card.js");
  const { readFileSync } = await import("node:fs");
  const { runInNewContext } = await import("node:vm");
  const src = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  let now = new Date(2026, 11, 12, 23, 59, 55).getTime();
  const stats = createStatsTracker({ now: () => now });
  let cheers = 0;
  const noop = () => {};
  const apply = runInNewContext(src.slice(src.indexOf("function applyAiStatuses"), src.indexOf("function formatAiDetail")) + "\napplyAiStatuses", {
    stats, S: { mcpAiMap: new Map(), aiEnabled: true, hearts: [] },
    prevAiStates: new Map(), filterEnabledAiStatuses: rows => rows, isAiWaitingDetail: () => false,
    lastExternalBubbleAt: 0, performance: { now: () => now },
    encourage: { onAiDone() { cheers++; } }, buildEncourageContext: noop,
    spawnHearts: noop, spawnAiHeadStars: noop, getActiveSkinId: noop,
    renderAiBar: noop, renderAiMenuList: noop, syncHitShape: noop, updateMenuState: noop, wakeFrame: noop,
  });
  const batch = ["Claude", "Codex"].map(name => ({ id: name, name, state: "attention" }));
  apply(batch);
  apply(batch);
  assert.equal(cheers, 1);
  assert.deepEqual(stats.getSnapshot().aiRounds, { Claude: 1, Codex: 1 });
  stats.recordAiDone("Claude");
  assert.equal(stats.getSnapshot().aiTotal, 2);
  now += 10000;
  apply([]);
  apply(batch);
  assert.deepEqual(stats.getSnapshot().aiRounds, { Claude: 1, Codex: 1 });
});
