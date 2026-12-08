// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import {
  CAPY_IDLE_ACTS,
  CAPY_IDLE_LOUNGES,
  CAPY_PACING_CONFIG,
  CAPY_SLEEP_LOUNGES,
  createCapybaraPacingDirector,
} from "../src/pet/live3d-capybara.js";

function createSeededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function calcStats(values) {
  if (!values.length) return { mean: 0, std: 0, cv: 0, min: Infinity, max: -Infinity };
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  const std = Math.sqrt(variance);
  return {
    mean,
    std,
    cv: mean > 0 ? std / mean : 0,
    min: Math.min(...values),
    max: Math.max(...values),
  };
}

/**
 * 10 分钟典型办公时间轴仿真（步长 200ms）：
 * - 0–120s：间歇打字与短暂思考停顿（5–8s 输入 + 2–6s 思考）
 * - 120–135s：刚停手安静缓冲期（15s 无操作）
 * - 135–240s：浏览网页与间歇动鼠标/点击（4–7s 浏览 + 2–6s 停顿阅读）
 * - 240–600s：持续 6 分钟空闲，依次自然过渡 缓冲 → 轻度微动作 → 中度舒展 → 深度惬意长驻留 → 安稳入睡
 */
function simulateTenMinuteOffice({ seed = 42, enableSleep = true } = {}) {
  const rng = createSeededRng(seed);
  const director = createCapybaraPacingDirector({ now: 0, rng });
  const dtMs = 200;
  const totalMs = 600_000;

  // 预设真实间歇打字窗口（0–120s）与浏览动鼠标窗口（135–240s）
  const typingWindows = [
    [0, 8000], [11500, 19000], [23500, 32000], [37500, 46000],
    [51000, 60500], [66000, 74000], [79000, 88000], [93000, 102000],
    [107000, 118200], // 最后一键在 118.2s，typing hold 1.8s 刚好于 120.0s 结束
  ];
  const mousingWindows = [
    [135000, 141500], [146000, 152000], [157500, 164000], [170000, 177500],
    [183000, 190000], [195500, 203000], [209000, 217000], [223000, 231000],
    [235000, 240000], // 最后一次动鼠标刚好在 240.0s 结束
  ];
  const inRanges = (ms, ranges) => ranges.some(([a, b]) => ms >= a && ms <= b);

  const explicitEvents = [];
  const microEvents = [];
  let currentExplicit = null;
  let lastInputAt = 0;
  let sleepVal = 0;

  for (let t = 0; t <= totalMs; t += dtMs) {
    const typing = inRanges(t, typingWindows);
    const mousing = inRanges(t, mousingWindows);
    if (typing || mousing) lastInputAt = t;

    const idleSec = (t - lastInputAt) / 1000;
    const sleepTarget = enableSleep && idleSec > CAPY_PACING_CONFIG.sleepAfterSec ? 1 : 0;
    const sleepRate = sleepTarget < sleepVal ? 6.5 : 2.2;
    sleepVal += (sleepTarget - sleepVal) * Math.min(1, (dtMs / 1000) * sleepRate);

    const frame = director.step(t, {
      show: true,
      typing,
      mousing,
      follow: mousing,
      sleep: sleepVal,
      lastKeyAt: typing ? t : -1e12,
      lastMouseAt: mousing ? t : -1e12,
      zenSitActive: frameIsZen(currentExplicit),
    });

    const activeExplicitKind = frame.actKind || (frame.tier === "sleep" ? frame.sleepPose : frame.loungeKind);
    const activeExplicitType = frame.actKind ? "act" : (frame.tier === "sleep" ? "sleep" : (frame.loungeKind ? "lounge" : null));

    if (currentExplicit && (!activeExplicitKind || activeExplicitKind !== currentExplicit.kind || activeExplicitType !== currentExplicit.type)) {
      currentExplicit.endMs = t;
      currentExplicit.actualDurMs = t - currentExplicit.startMs;
      currentExplicit = null;
    }
    if (activeExplicitKind && !currentExplicit) {
      currentExplicit = {
        type: activeExplicitType,
        kind: activeExplicitKind,
        tier: frame.tier,
        startMs: t,
        endMs: t,
        plannedDurMs: frame.event?.durationMs ?? null,
        actualDurMs: 0,
      };
      explicitEvents.push(currentExplicit);
    }

    if (frame.event && (frame.event.type === "ear_flick" || frame.event.type === "glance")) {
      microEvents.push({ ...frame.event });
    }
  }
  if (currentExplicit) {
    currentExplicit.endMs = totalMs;
    currentExplicit.actualDurMs = totalMs - currentExplicit.startMs;
  }
  return { explicitEvents, microEvents };
}

function frameIsZen(cur) {
  return !!cur && cur.kind === "zen_sit";
}

test("Test 1: 10-minute office timeline enforces zero interruption during focus & quiet buffer, restrained idle cadence, >=12s cooldowns, natural CV >= 0.28, and zero consecutive repeats", () => {
  const seeds = Array.from({ length: 24 }, (_, i) => 101 + i * 37);
  const perMinRates = [];
  const onsetCvs = [];
  const gapCvs = [];
  const allMinCooldowns = [];

  for (const seed of seeds) {
    const { explicitEvents, microEvents } = simulateTenMinuteOffice({ seed, enableSleep: true });

    // 1. 专注输入期（0–120s）、停手安静缓冲期（120–135s）、浏览动鼠标期（135–240s）、停手后 12s 缓冲期（240–252s）内：
    //    严格 0 次自发待机小动作或 lounge 抢戏打断
    const forbiddenExplicit = explicitEvents.filter((e) => e.startMs < 252_000);
    assert.equal(
      forbiddenExplicit.length,
      0,
      `seed=${seed}: unexpected explicit spontaneous action before 252s: ${JSON.stringify(forbiddenExplicit)}`,
    );

    // 专注期（0–120s、135–240s）与刚停手前 12s（120–132s、240–252s）内，连轻抖耳/张望等微动作也严格为 0
    const forbiddenMicro = microEvents.filter(
      (e) => e.at < 132_000 || (e.at >= 135_000 && e.at < 252_000),
    );
    assert.equal(
      forbiddenMicro.length,
      0,
      `seed=${seed}: unexpected micro event during focus or >=12s quiet buffer: ${JSON.stringify(forbiddenMicro)}`,
    );

    // 2. 空闲 6 分钟（240–600s）自发显性动作分析
    const idleExplicit = explicitEvents.filter((e) => e.startMs >= 240_000);
    const ratePerMin = idleExplicit.length / 6;
    perMinRates.push(ratePerMin);

    // 单种子克制上限：绝不高频乱切（<= 2.2 次/分钟），且有适度生命感（>= 0.8 次/分钟）
    assert.ok(
      ratePerMin >= 0.8 && ratePerMin <= 2.2,
      `seed=${seed}: 6-min idle explicit rate ${ratePerMin.toFixed(2)}/min out of restrained range [0.8, 2.2]`,
    );

    // 轻/中度空闲（idleMs < deepIdleStartMs => t < 360s）绝不提前切入大 lounge 姿态
    const prematureLounges = idleExplicit.filter((e) => e.type === "lounge" && e.startMs < 240_000 + CAPY_PACING_CONFIG.deepIdleStartMs);
    assert.equal(
      prematureLounges.length,
      0,
      `seed=${seed}: premature lounge before deep idle: ${JSON.stringify(prematureLounges)}`,
    );

    // 深度空闲大姿态驻留应从容舒展（不被打断情况下 >= 20s）
    const completedLounges = idleExplicit.filter((e) => e.type === "lounge" && e.endMs < 509_000);
    for (const lg of completedLounges) {
      assert.ok(
        lg.actualDurMs >= 20_000,
        `seed=${seed}: lounge ${lg.kind} dwell too short (${(lg.actualDurMs / 1000).toFixed(1)}s < 20s)`,
      );
    }

    // 最小冷却间距 >= 12s（显性动作结束到下一非睡眠显性动作开始）
    const cooldownGaps = [];
    const onsetIntervals = [];
    for (let i = 1; i < idleExplicit.length; i++) {
      const prev = idleExplicit[i - 1];
      const curr = idleExplicit[i];
      onsetIntervals.push(curr.startMs - prev.startMs);
      if (curr.type !== "sleep") {
        const gap = curr.startMs - prev.endMs;
        cooldownGaps.push(gap);
        allMinCooldowns.push(gap);
        assert.ok(
          gap >= 12_000,
          `seed=${seed}: cooldown between ${prev.kind} and ${curr.kind} was ${(gap / 1000).toFixed(2)}s (< 12s)`,
        );
      }
      // 3. 连续两个自发显性动作绝不重复同类（注：深度空闲休息态无缝延续入睡保持原姿态除外）
      if (curr.type !== "sleep") {
        assert.notEqual(
          curr.kind,
          prev.kind,
          `seed=${seed}: consecutive spontaneous actions repeated ${curr.kind}`,
        );
      }
    }

    // 同类池内（act 序列、lounge 序列）同样绝不连续重复
    const actSeq = idleExplicit.filter((e) => e.type === "act").map((e) => e.kind);
    for (let i = 1; i < actSeq.length; i++) {
      assert.notEqual(actSeq[i], actSeq[i - 1], `seed=${seed}: repeated idleAct ${actSeq[i]}`);
    }
    const loungeSeq = idleExplicit.filter((e) => e.type === "lounge").map((e) => e.kind);
    for (let i = 1; i < loungeSeq.length; i++) {
      assert.notEqual(loungeSeq[i], loungeSeq[i - 1], `seed=${seed}: repeated lounge ${loungeSeq[i]}`);
    }

    onsetCvs.push(calcStats(onsetIntervals).cv);
    if (cooldownGaps.length >= 2) gapCvs.push(calcStats(cooldownGaps).cv);
  }

  const avgRate = calcStats(perMinRates).mean;
  const avgOnsetCv = calcStats(onsetCvs).mean;
  const avgGapCv = calcStats(gapCvs).mean;
  const globalMinCooldown = Math.min(...allMinCooldowns);

  assert.ok(
    avgRate >= 1.0 && avgRate <= 2.2,
    `Average 6-min idle explicit rate should stay in [1.0, 2.2]/min, got ${avgRate.toFixed(3)}/min`,
  );
  assert.ok(
    globalMinCooldown >= 12_000,
    `Global min cooldown must be >= 12s, got ${(globalMinCooldown / 1000).toFixed(2)}s`,
  );
  assert.ok(
    avgOnsetCv >= 0.28,
    `Average onset-interval CV must be >= 0.28 for natural non-uniform pacing, got ${avgOnsetCv.toFixed(3)}`,
  );
  assert.ok(
    avgGapCv >= 0.28,
    `Average cooldown-gap CV must be >= 0.28 for natural non-uniform pacing, got ${avgGapCv.toFixed(3)}`,
  );
});

test("Test 2: pure awake idle avoids fixed showcase sequences, prevents mid-act preemption, and keeps natural variety across seeds", () => {
  const firstLoungeKinds = new Set();
  const sequences = new Set();

  for (const seed of [11, 29, 47, 73, 109, 151, 199, 257, 313, 401]) {
    const rng = createSeededRng(seed);
    const director = createCapybaraPacingDirector({ now: 0, rng });
    const events = [];
    let current = null;

    // 连续 10 分钟清醒空闲，验证无固定顺序、无中途抢断、长短错落
    for (let t = 0; t <= 600_000; t += 200) {
      const frame = director.step(t, { show: true, sleep: 0 });
      const kind = frame.actKind || frame.loungeKind;
      const type = frame.actKind ? "act" : (frame.loungeKind ? "lounge" : null);

      if (current && kind && (kind !== current.kind || type !== current.type)) {
        assert.fail(`seed=${seed}: action ${current.kind} was preempted mid-act by ${kind} at t=${t}`);
      }
      if (current && !kind) {
        current.endMs = t;
        // 完整播完（允许 <= 200ms 步长误差）
        assert.ok(
          t - current.startMs >= current.plannedDurMs - 220,
          `seed=${seed}: action ${current.kind} ended prematurely (${t - current.startMs}ms vs planned ${current.plannedDurMs}ms)`,
        );
        current = null;
      }
      if (kind && !current) {
        current = { type, kind, startMs: t, endMs: t, plannedDurMs: frame.event.durationMs };
        events.push(current);
      }
    }

    const lounges = events.filter((e) => e.type === "lounge");
    assert.ok(lounges.length >= 4, `seed=${seed}: expected >= 4 lounges over 10 min awake idle`);
    firstLoungeKinds.add(lounges[0].kind);
    sequences.add(events.slice(0, 4).map((e) => e.kind).join("->"));

    // 校验 10 分钟内显性动作速率与 CV
    const gaps = [];
    for (let i = 1; i < events.length; i++) {
      assert.notEqual(events[i].kind, events[i - 1].kind);
      const gap = events[i].startMs - events[i - 1].endMs;
      assert.ok(gap >= 12_000, `seed=${seed}: gap ${(gap / 1000).toFixed(2)}s < 12s`);
      gaps.push(gap);
    }
    const rate = events.length / 10;
    assert.ok(rate >= 0.9 && rate <= 2.1, `seed=${seed}: 10-min awake rate ${rate.toFixed(2)}/min out of bounds`);
    assert.ok(calcStats(gaps).cv >= 0.25, `seed=${seed}: gap CV ${calcStats(gaps).cv.toFixed(3)} too uniform`);
  }

  // 不同种子应呈现自然随机起始与序列，彻底告别旧版固定 0→1→2→3 表演队列
  assert.ok(firstLoungeKinds.size >= 3, `Expected varied first lounge kinds across seeds, got ${[...firstLoungeKinds].join(",")}`);
  assert.ok(sequences.size >= 8, `Expected diverse opening sequences across 10 seeds, got only ${sequences.size}`);
});

test("Test 3: real input, password shield, petting, and AI cheer gracefully interrupt active acts/lounges, re-arm quiet buffer, and sleep hands off seamlessly", () => {
  const interruptions = [
    { name: "typing", ctx: { typing: true } },
    { name: "mousing", ctx: { mousing: true } },
    { name: "shielding", ctx: { shielding: true } },
    { name: "aiCelebrating", ctx: { aiCelebrating: true, cheering: true } },
    { name: "petting", ctx: { petting: true } },
    { name: "aiWaiting", ctx: { aiWaiting: true } },
  ];

  for (const intr of interruptions) {
    const director = createCapybaraPacingDirector({ now: 0, rng: createSeededRng(777) });
    // 推进至深度空闲并命中一个活跃 lounge
    let activeAt = -1;
    let activeKind = null;
    for (let t = 0; t <= 260_000; t += 200) {
      const f = director.step(t, { show: true });
      if (f.loungeKind) {
        activeAt = t + 2000;
        activeKind = f.loungeKind;
        break;
      }
    }
    assert.ok(activeAt > 0 && activeKind, `${intr.name}: failed to enter deep-idle lounge`);

    // 真实交互到来：立即柔和退出当前动作并进入 active 态
    const hitFrame = director.step(activeAt, { show: true, ...intr.ctx });
    assert.equal(hitFrame.tier, "active", `${intr.name}: expected active tier on interrupt`);
    assert.equal(hitFrame.actKind, null, `${intr.name}: actKind must clear on interrupt`);
    assert.equal(hitFrame.loungeKind, null, `${intr.name}: loungeKind must clear on interrupt`);

    // 交互持续 2 秒后结束，进入新的 >= 12s 安静缓冲期，绝不卡死也不立刻回弹抢戏
    const releaseAt = activeAt + 2000;
    director.step(releaseAt - 200, { show: true, ...intr.ctx });
    for (let t = releaseAt; t < releaseAt + 11_800; t += 200) {
      const f = director.step(t, { show: true });
      assert.equal(f.tier, "buffer", `${intr.name}: expected buffer tier at +${t - releaseAt}ms`);
      assert.equal(f.actKind, null, `${intr.name}: unexpected act during post-interrupt buffer`);
      assert.equal(f.loungeKind, null, `${intr.name}: unexpected lounge during post-interrupt buffer`);
      assert.equal(f.earFlickSide, 0, `${intr.name}: unexpected ear flick during post-interrupt buffer`);
      assert.equal(f.glance.active, false, `${intr.name}: unexpected glance during post-interrupt buffer`);
    }

    // 确认恢复正常调度，无卡死（继续空闲一段时间后仍能自然触发后续动作）
    let resumed = false;
    for (let t = releaseAt + 12_000; t <= releaseAt + 120_000; t += 250) {
      const f = director.step(t, { show: true });
      if (f.actKind || f.loungeKind) {
        resumed = true;
        break;
      }
    }
    assert.equal(resumed, true, `${intr.name}: director stalled after interruption recovery`);
  }

  // 校验可入睡休息态（nap_floor / keyboard_pillow / zen_sit）无缝衔接 sleep，不生硬跳切另一睡姿
  const sleepDir = createCapybaraPacingDirector({ now: 0, rng: createSeededRng(2026) });
  let loungeBeforeSleep = null;
  let sleepAt = -1;
  for (let t = 0; t <= 360_000; t += 200) {
    const f = sleepDir.step(t, { show: true, sleep: 0 });
    if (f.loungeKind && CAPY_SLEEP_LOUNGES.includes(f.loungeKind)) {
      loungeBeforeSleep = f.loungeKind;
      sleepAt = t + 2000;
      break;
    }
  }
  assert.ok(loungeBeforeSleep, "Expected to reach a sleep-compatible lounge pose");
  const asleepFrame = sleepDir.step(sleepAt, { show: true, sleep: 0.65 });
  assert.equal(asleepFrame.tier, "sleep");
  assert.equal(
    asleepFrame.sleepPose,
    loungeBeforeSleep,
    `Expected seamless sleep handoff preserving ${loungeBeforeSleep}, got ${asleepFrame.sleepPose}`,
  );

  // 睡醒后重新进入安静缓冲期，避免刚睡醒立刻切动作
  const wakeFrame = sleepDir.step(sleepAt + 5000, { show: true, sleep: 0 });
  assert.equal(wakeFrame.tier, "buffer");
  assert.ok(wakeFrame.quietBufferRemainingMs >= 11_500);
});

test("Test 4: biological blink and zen_sit drowsy nod cycles use non-uniform organic timing (zero fixed metronome)", () => {
  const director = createCapybaraPacingDirector({ now: 0, rng: createSeededRng(888) });
  const blinkStarts = [];
  let wasClosed = false;

  // 10 分钟自然眨眼采样（步长 25ms）
  for (let t = 0; t <= 600_000; t += 25) {
    const f = director.step(t, { show: true });
    if (f.blinkClosed && !wasClosed) {
      blinkStarts.push(t);
    }
    wasClosed = f.blinkClosed;
  }

  const singleIntervals = [];
  let doubleCount = 0;
  for (let i = 1; i < blinkStarts.length; i++) {
    const dt = blinkStarts[i] - blinkStarts[i - 1];
    if (dt < 500) doubleCount += 1;
    else singleIntervals.push(dt);
  }
  const blinkStats = calcStats(singleIntervals);
  assert.ok(blinkStats.mean >= 3400 && blinkStats.mean <= 5800, `Mean blink interval ${(blinkStats.mean / 1000).toFixed(2)}s out of natural range`);
  assert.ok(blinkStats.cv >= 0.24, `Blink interval CV ${blinkStats.cv.toFixed(3)} too metronomic`);
  const doubleRatio = doubleCount / Math.max(1, singleIntervals.length);
  assert.ok(doubleRatio >= 0.04 && doubleRatio <= 0.26, `Double-blink ratio ${(doubleRatio * 100).toFixed(1)}% out of natural range`);

  // 禅坐点头周期验证：彻底摆脱固定 4.6s 节拍，每次周期在 [5.2s, 9.6s] 内有机变化
  const zenDir = createCapybaraPacingDirector({ now: 0, rng: createSeededRng(555) });
  const cycleLengths = [];
  let cycleStart = 0;
  let prevU = 0;
  for (let t = 0; t <= 90_000; t += 50) {
    const u = zenDir.stepZenNod(t, true);
    if (u < prevU - 0.5) {
      cycleLengths.push(t - cycleStart);
      cycleStart = t;
    }
    prevU = u;
  }
  assert.ok(cycleLengths.length >= 10, `Expected >= 10 zen nod cycles in 90s, got ${cycleLengths.length}`);
  const zenStats = calcStats(cycleLengths);
  assert.ok(zenStats.min >= 5100 && zenStats.max <= 9750, `Zen nod cycle bounds [${zenStats.min}, ${zenStats.max}] out of range`);
  assert.ok(zenStats.std >= 600, `Zen nod cycle std ${zenStats.std.toFixed(1)}ms too mechanical`);

  // 基础动作池完整性校验
  assert.equal(CAPY_IDLE_ACTS.length, 5);
  assert.equal(CAPY_IDLE_LOUNGES.length, 4);
  assert.equal(CAPY_SLEEP_LOUNGES.length, 3);
});

test("Test 5: Pacing Director skips balance (tangerine balancing) when headwear hides native tangerine and gracefully exits mid-balance", () => {
  // 1. 佩戴皇冠/耳机/星光环收起小橘子（hasTangerine: false）时，10 分钟清醒空闲内绝不调度 balance
  const seenActs = new Set();
  for (const seed of [13, 37, 89, 149, 233]) {
    const director = createCapybaraPacingDirector({ now: 0, rng: createSeededRng(seed) });
    let prevAct = null;
    for (let t = 0; t <= 600_000; t += 200) {
      const f = director.step(t, { show: true, sleep: 0, hasTangerine: false });
      assert.notEqual(f.actKind, "balance", `seed=${seed}: should never trigger balance when tangerine is hidden`);
      if (f.event?.type === "act") {
        assert.notEqual(f.event.kind, "balance");
        assert.notEqual(f.event.kind, prevAct, `seed=${seed}: consecutive acts repeated ${f.event.kind}`);
        prevAct = f.event.kind;
        seenActs.add(f.event.kind);
      }
    }
  }
  // 其余 4 个自然动作仍正常调度
  assert.deepEqual([...seenActs].sort(), ["peek_mouse", "stretch", "swing", "wave_hi"]);

  // 2. 若正在做 balance 动作中途佩戴头饰收起小橘子，立即平滑退出且不卡死后续调度
  let hitBalanceAt = -1;
  let director = null;
  for (const seed of [1, 2, 3, 5, 7, 11, 17, 19, 23, 29, 31, 41]) {
    const d = createCapybaraPacingDirector({ now: 0, rng: createSeededRng(seed) });
    for (let t = 0; t <= 400_000; t += 200) {
      const f = d.step(t, { show: true, sleep: 0, hasTangerine: true });
      if (f.actKind === "balance") {
        hitBalanceAt = t;
        director = d;
        break;
      }
    }
    if (hitBalanceAt >= 0) break;
  }
  assert.ok(hitBalanceAt >= 0 && director, "Expected to observe a balance act with hasTangerine=true");

  // 下一帧切为 hasTangerine=false，balance 立刻优雅退出
  const exitFrame = director.step(hitBalanceAt + 200, { show: true, sleep: 0, hasTangerine: false });
  assert.equal(exitFrame.actKind, null, "Active balance should exit gracefully when tangerine is hidden");

  // 后续继续空闲仍能恢复正常调度（且不再触发 balance）
  let resumedNonBalance = false;
  for (let t = hitBalanceAt + 400; t <= hitBalanceAt + 120_000; t += 250) {
    const f = director.step(t, { show: true, sleep: 0, hasTangerine: false });
    assert.notEqual(f.actKind, "balance");
    if (f.actKind || f.loungeKind) resumedNonBalance = true;
  }
  assert.equal(resumedNonBalance, true, "Director should keep scheduling normally after exiting balance");
});
