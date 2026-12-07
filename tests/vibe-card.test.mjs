// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import {
  buildShareCaption,
  computeVibeAchievements,
  estimateAiOutputChars,
  estimateTypedChars,
  formatChineseWords,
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
});
