// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  createRatePresenter,
  describeToolRate,
  formatElapsed,
  resolveRateLocale,
} from "../src/ai-rate.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const NOW = 50_000;

function at(phaseMs, extra = {}, state = "working") {
  return {
    id: "claude",
    state,
    throughput: {
      supported: true,
      output_tps: 0,
      phase_started_at: phaseMs,
      ...extra,
    },
  };
}

test("resolveRateLocale follows explicit, English, and Chinese tags", () => {
  assert.equal(resolveRateLocale("en"), "en");
  assert.equal(resolveRateLocale("zh"), "zh");
  assert.equal(resolveRateLocale("en-US"), "en");
  assert.equal(resolveRateLocale("zh-CN"), "zh");
  assert.equal(resolveRateLocale("fr"), "zh");
  const prevDoc = globalThis.document;
  globalThis.document = { documentElement: { lang: "zh-CN" } };
  try {
    assert.equal(resolveRateLocale(), "zh");
    globalThis.document = { documentElement: { lang: "en-US" } };
    assert.equal(resolveRateLocale(), "en");
    globalThis.document = { documentElement: { lang: "" } };
    assert.equal(resolveRateLocale(""), "zh");
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("elapsed labels stay compact so the rate chip cannot cover the pet", () => {
  assert.equal(formatElapsed(0), "0s");
  assert.equal(formatElapsed(12_000), "12s");
  assert.equal(formatElapsed(15_000), "15s");
  assert.equal(formatElapsed(99_000), "99s");
  assert.equal(formatElapsed(100_000), "1m");
  assert.equal(formatElapsed(10 * 24 * 3600 * 1000), "99m");
});

test("all six rate_state values render honest zh and en copy", () => {
  const streaming = describeToolRate(at(NOW - 2_000, {
    rate_state: "streaming",
    output_tps: 42.3,
    measured_at: NOW - 500,
  }), { now: NOW, locale: "zh" });
  assert.equal(streaming.kind, "streaming");
  assert.equal(streaming.num, "42.3");
  assert.equal(streaming.unit, "tok/s");
  assert.equal(streaming.live, true);
  assert.equal(streaming.ticking, false);
  assert.equal(streaming.measuredAt, NOW - 500);
  assert.match(streaming.tip, /实时/);
  assert.equal(describeToolRate(at(NOW - 2_000, {
    rate_state: "streaming",
    output_tps: 42.3,
  }), { now: NOW, locale: "en" }).tip.startsWith("Live "), true);

  const measuring = describeToolRate(at(NOW - 4_000, { rate_state: "estimating" }), { now: NOW, locale: "zh" });
  assert.equal(measuring.num, "测速中");
  assert.equal(measuring.warming, true);
  assert.equal(measuring.ticking, true);
  assert.equal(describeToolRate(at(NOW - 4_000, { rate_state: "estimating" }), { now: NOW, locale: "en" }).num, "Measuring…");

  const edged = describeToolRate(at(NOW - 10_000, { rate_state: "estimating" }), { now: NOW, locale: "zh" });
  assert.equal(edged.num, "测速中");
  const overtime = describeToolRate(at(NOW - 10_001, { rate_state: "estimating" }), { now: NOW, locale: "zh" });
  assert.equal(overtime.num, "运行中 · 10s");
  assert.equal(overtime.kind, "working");
  assert.equal(overtime.warming, false);
  const twelve = describeToolRate(at(NOW - 12_000, { rate_state: "estimating" }), { now: NOW, locale: "zh" });
  assert.equal(twelve.num, "运行中 · 12s");
  assert.equal(describeToolRate(at(NOW - 12_000, { rate_state: "estimating" }), { now: NOW, locale: "en" }).num, "Working · 12s");
  assert.equal(describeToolRate(at(undefined, { rate_state: "estimating", phase_started_at: undefined }), {
    now: NOW,
    locale: "zh",
  }).num, "运行中");

  const thinking = describeToolRate(at(NOW - 12_000, { rate_state: "thinking" }), { now: NOW, locale: "zh" });
  assert.equal(thinking.kind, "thinking");
  assert.equal(thinking.num, "思考中 · 12s");
  assert.equal(thinking.ticking, true);
  assert.equal(describeToolRate(at(NOW - 12_000, { rate_state: "thinking" }), { now: NOW, locale: "en" }).num, "Thinking · 12s");

  const executing = describeToolRate(at(NOW - 15_000, { rate_state: "executing" }), { now: NOW, locale: "zh" });
  assert.equal(executing.kind, "executing");
  assert.equal(executing.num, "执行中 · 15s");
  assert.equal(describeToolRate(at(NOW - 15_000, { rate_state: "executing" }), { now: NOW, locale: "en" }).num, "Running · 15s");

  const lastTps = describeToolRate(at(NOW, {
    rate_state: "last_turn",
    output_tps: 99,
    last_turn_tps: 42.3,
    last_turn_tokens: 1200,
    last_turn_elapsed_secs: 8.2,
  }), { now: NOW, locale: "zh" });
  assert.equal(lastTps.kind, "last_turn");
  assert.equal(lastTps.num, "上轮 42.3 tok/s");
  assert.equal(lastTps.live, false);
  assert.equal(lastTps.ticking, false);
  assert.equal(lastTps.lastTurnElapsedSecs, 8.2);
  assert.equal(lastTps.num.includes("99"), false);
  assert.equal(lastTps.num.includes("1.2k"), false);
  assert.equal(describeToolRate(at(NOW, {
    rate_state: "last_turn",
    last_turn_tps: 42.3,
  }), { now: NOW, locale: "en" }).num, "Last 42.3 tok/s");

  const lastTok = describeToolRate(at(NOW, {
    rate_state: "last_turn",
    last_turn_tps: 0,
    last_turn_tokens: 1200,
  }), { now: NOW, locale: "zh" });
  assert.equal(lastTok.num, "上轮 1.2k tok");
  assert.equal(describeToolRate(at(NOW, {
    rate_state: "last_turn",
    last_turn_tps: 0,
    last_turn_tokens: 1200,
  }), { now: NOW, locale: "en" }).num, "Last 1.2k tok");
  assert.equal(describeToolRate(at(NOW, {
    rate_state: "last_turn",
    last_turn_tps: 0,
    last_turn_tokens: 0,
  }), { now: NOW, locale: "zh" }), null);

  assert.equal(describeToolRate(at(NOW, { rate_state: "unsupported", output_tps: 80 }), { now: NOW }), null);
  assert.equal(describeToolRate(at(NOW, { rate_state: "streaming", supported: false, output_tps: 80 }), { now: NOW }), null);

  for (const info of [streaming, measuring, twelve, thinking, executing, lastTps, lastTok]) {
    assert.ok(info.num.length <= 22, info.num);
    assert.equal(/\d{4,}/.test(info.num), false, info.num);
  }
});

test("streaming without tokens does not pretend to be a live rate", () => {
  const stalled = describeToolRate(at(NOW - 12_000, { rate_state: "streaming", output_tps: 0 }), { now: NOW, locale: "zh" });
  assert.equal(stalled.num, "运行中 · 12s");
  assert.equal(stalled.unit, "");
  assert.equal(describeToolRate({
    state: "working",
    throughput: { supported: true, output_tps: 0, rate_state: "streaming" },
  }, { now: NOW, locale: "zh" }), null);
});

test("attention never keeps a stale tok/s or measuring label", () => {
  const attention = {
    id: "codex",
    state: "attention",
    detail: "待确认",
    throughput: { supported: true, output_tps: 42.3, rate_state: "streaming", phase_started_at: NOW - 1_000 },
  };
  assert.equal(describeToolRate(attention, { now: NOW, locale: "zh" }), null);
  assert.equal(describeToolRate({
    state: "attention",
    detail: "已完成",
    throughput: { supported: true, output_tps: 12, rate_state: "estimating" },
  }, { now: NOW, locale: "en" }), null);
});

test("old payloads stay compatible and cannot sit on measuring forever", () => {
  const live = describeToolRate({
    state: "working",
    throughput: { supported: true, output_tps: 8.4 },
  }, { now: NOW, locale: "zh" });
  assert.equal(live.num, "8.4");
  assert.equal(live.unit, "tok/s");
  assert.equal(live.kind, "streaming");

  const legacy = {
    id: "grok",
    state: "working",
    throughput: { supported: true, output_tps: 0 },
  };
  const first = describeToolRate(legacy, { now: 999_999, locale: "zh" });
  assert.equal(first.num, "测速中");
  assert.equal(first.kind, "legacy-measuring");
  assert.equal(first.rememberMeasuring, true);
  assert.equal(describeToolRate(legacy, { now: 10_000, measuringSince: 0, locale: "zh" }).num, "测速中");
  assert.equal(describeToolRate(legacy, { now: 12_000, measuringSince: 0, locale: "en" }).num, "Working · 12s");
  assert.equal(describeToolRate({ state: "idle", throughput: { supported: true, output_tps: 0 } }, { now: NOW }), null);
  assert.equal(describeToolRate({ state: "working" }, { now: NOW }), null);

  const rooted = describeToolRate({
    id: "grok",
    state: "working",
    rate_state: "thinking",
    phase_started_at: String(NOW - 12_000),
    throughput: { supported: true, output_tps: 0 },
  }, { now: NOW, locale: "zh" });
  assert.equal(rooted.num, "思考中 · 12s");
});

test("the presenter leaves measuring after 10s and drops memory on attention or prune", () => {
  const presenter = createRatePresenter();
  const legacy = {
    id: "claude",
    state: "working",
    throughput: { supported: true, output_tps: 0 },
  };
  assert.equal(presenter.describe(legacy, { now: 1_000, locale: "zh" }).num, "测速中");
  assert.equal(presenter.describe(legacy, { now: 11_000, locale: "zh" }).num, "测速中");
  assert.equal(presenter.describe(legacy, { now: 13_000, locale: "zh" }).num, "运行中 · 12s");
  assert.equal(presenter.describe(legacy, { now: 14_000, locale: "en" }).num, "Working · 13s");

  const fresh = createRatePresenter();
  fresh.describe(legacy, { now: 1_000, locale: "zh" });
  assert.equal(fresh.describe({
    id: "claude",
    state: "attention",
    detail: "待确认",
    throughput: { supported: true, output_tps: 42.3 },
  }, { now: 2_000, locale: "zh" }), null);
  assert.equal(fresh.describe(legacy, { now: 50_000, locale: "zh" }).num, "测速中");

  const pruned = createRatePresenter();
  pruned.describe(legacy, { now: 1_000, locale: "zh" });
  pruned.prune(new Set());
  assert.equal(pruned.describe(legacy, { now: 50_000, locale: "zh" }).num, "测速中");

  const huge = describeToolRate(at(1_600_000_000_000, { rate_state: "estimating" }), {
    now: 1_700_000_000_000,
    locale: "zh",
  });
  assert.equal(huge.num, "运行中 · 99m");
});

test("estimating uses local monotonic clock floor even when phase_started_at is ahead or wall clock rolls back", () => {
  let mono = 1_000;
  const presenter = createRatePresenter({ monoNow: () => mono });
  const futurePhase = at(NOW + 60_000, { rate_state: "estimating" });

  const start = presenter.describe(futurePhase, { now: NOW, locale: "zh" });
  assert.equal(start.kind, "estimating");
  assert.equal(start.num, "测速中");
  assert.equal(start.warming, true);

  mono += 10_000;
  const atBoundary = presenter.describe(futurePhase, { now: NOW + 10_000, locale: "zh" });
  assert.equal(atBoundary.num, "测速中");

  mono += 1_000;
  const overtime = presenter.describe(futurePhase, { now: NOW + 11_000, locale: "zh" });
  assert.equal(overtime.kind, "working");
  assert.equal(overtime.warming, false);
  assert.equal(overtime.num, "运行中 · 11s");
  assert.equal(presenter.describe(futurePhase, { now: NOW - 30_000, locale: "en" }).num, "Working · 11s");

  mono += 2_000;
  assert.equal(presenter.describe(futurePhase, { now: NOW - 40_000, locale: "zh" }).num, "运行中 · 13s");

  const nextEstimating = at(NOW + 90_000, { rate_state: "estimating" });
  const resetOnNewPhase = presenter.describe(nextEstimating, { now: NOW + 13_000, locale: "zh" });
  assert.equal(resetOnNewPhase.kind, "estimating");
  assert.equal(resetOnNewPhase.num, "测速中");

  mono += 11_000;
  assert.equal(presenter.describe(nextEstimating, { now: NOW + 24_000, locale: "zh" }).num, "运行中 · 11s");

  assert.equal(
    presenter.describe(at(NOW + 24_000, { rate_state: "thinking" }), { now: NOW + 25_000, locale: "zh" }).kind,
    "thinking",
  );
  mono += 5_000;
  const reentered = presenter.describe(nextEstimating, { now: NOW + 30_000, locale: "zh" });
  assert.equal(reentered.kind, "estimating");
  assert.equal(reentered.num, "测速中");
});

test("explicit unknown or non-string rate_state fails closed instead of falling back to live tok/s", () => {
  const invalidStates = ["unknown_state", "  bad_phase  ", "", "   ", 123, 0, false, {}, []];
  for (const rate_state of invalidStates) {
    assert.equal(
      describeToolRate(at(NOW - 2_000, { rate_state, output_tps: 50 }), { now: NOW, locale: "zh" }),
      null,
      `nested rate_state=${JSON.stringify(rate_state)} must fail closed`,
    );
    assert.equal(
      describeToolRate({
        id: "claude",
        state: "working",
        rate_state,
        throughput: { supported: true, output_tps: 50 },
      }, { now: NOW, locale: "zh" }),
      null,
      `root rate_state=${JSON.stringify(rate_state)} must fail closed`,
    );
  }

  for (const missing of [undefined, null]) {
    const compat = describeToolRate(at(NOW - 2_000, { rate_state: missing, output_tps: 50 }), { now: NOW, locale: "zh" });
    assert.equal(compat.kind, "streaming");
    assert.equal(compat.num, "50.0");
    assert.equal(compat.unit, "tok/s");
    assert.equal(compat.live, true);
  }
});

test("the HUD keeps phase digits in tabular-nums and the app consumes rate_state", () => {
  const css = read("src/style.css");
  const app = read("src/app.js");
  const rate = read("src/ai-rate.js");
  assert.match(css, /\.ai-rate-num\s*\{[^}]*font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /\.ai-pill \.ai-rate\s*\{[^}]*font-variant-numeric:\s*tabular-nums/);
  assert.match(app, /fontVariantNumeric = "tabular-nums"/);
  assert.match(app, /ratePresenter\.describe/);
  assert.match(app, /ratePresenter\.prune/);
  assert.match(app, /待确认/);
  assert.equal(/\b(alert|confirm|prompt)\s*\(/.test(rate), false);
  assert.equal(/\binnerHTML\b/.test(rate), false);
  assert.equal(rate.includes("\u5976\u5a03"), false);
});
