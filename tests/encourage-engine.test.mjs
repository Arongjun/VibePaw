// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_CHEER_COOLDOWN_MS,
  BREAK_REMINDER_MS,
  DAILY_COOLDOWN_MS,
  ENCOURAGE_PREFS_KEY,
  FOCUS_IDLE_RESET_MS,
  createEncourageEngine,
  getPersonaProfile,
} from "../src/encourage-engine.js";
import { createStatsTracker } from "../src/vibe-card.js";

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

test("prefs default to gentle + breakReminder=true, persist across reloads, and handle corrupt/old storage", () => {
  const storage = createMemoryStorage({
    [ENCOURAGE_PREFS_KEY]: "{not-valid-json",
  });
  const engine = createEncourageEngine({ storage });
  assert.deepEqual(engine.getPrefs(), { mode: "gentle", breakReminder: true });

  // Partial / old storage missing breakReminder
  storage.setItem(ENCOURAGE_PREFS_KEY, JSON.stringify({ mode: "ai_only" }));
  const engine2 = createEncourageEngine({ storage });
  assert.deepEqual(engine2.getPrefs(), { mode: "ai_only", breakReminder: true });

  // Switch modes and toggle break reminder -> persisted
  engine2.setMode("off");
  engine2.setBreakReminder(false);
  engine2.setMode("invalid-mode"); // ignored safely
  assert.deepEqual(engine2.getPrefs(), { mode: "off", breakReminder: false });

  const reloaded = createEncourageEngine({ storage });
  assert.deepEqual(reloaded.getPrefs(), { mode: "off", breakReminder: false });
});

test("canEmit enforces zero-disturbance silent gates, typing quiet window, mode switches, and independent cooldowns", () => {
  let clock = new Date(2026, 11, 7, 10, 0, 0).getTime();
  const storage = createMemoryStorage();
  const engine = createEncourageEngine({ storage, now: () => clock });

  const cleanCtx = {
    kind: "milestone",
    isObs: false,
    shield: false,
    privacy: false,
    dragging: false,
    menuOpen: false,
    sleeping: false,
    idleSinceKeyMs: 2500,
  };
  assert.equal(engine.canEmit(cleanCtx), true);

  // Disturbance blockers
  assert.equal(engine.canEmit({ ...cleanCtx, isObs: true }), false);
  assert.equal(engine.canEmit({ ...cleanCtx, shield: true }), false);
  assert.equal(engine.canEmit({ ...cleanCtx, privacy: true }), false);
  assert.equal(engine.canEmit({ ...cleanCtx, dragging: true }), false);
  assert.equal(engine.canEmit({ ...cleanCtx, menuOpen: true }), false);
  assert.equal(engine.canEmit({ ...cleanCtx, sleeping: true }), false);
  assert.equal(engine.canEmit({ ...cleanCtx, sleeping: true, wokenByEvent: true }), true);
  assert.equal(engine.canEmit({ ...cleanCtx, hasExternalMessage: true }), false);

  // Never interrupt rapid typing (< 2s) for daily triggers, but AI done is allowed
  assert.equal(engine.canEmit({ ...cleanCtx, idleSinceKeyMs: 500 }), false);
  assert.equal(engine.canEmit({ ...cleanCtx, idleSinceKeyMs: 1999 }), false);
  assert.equal(engine.canEmit({ ...cleanCtx, idleSinceKeyMs: 2000 }), true);
  assert.equal(engine.canEmit({ ...cleanCtx, kind: "ai_done", idleSinceKeyMs: 200 }), true);

  // Three-mode switching
  engine.setMode("ai_only");
  assert.equal(engine.canEmit({ ...cleanCtx, kind: "milestone" }), false);
  assert.equal(engine.canEmit({ ...cleanCtx, kind: "break" }), false);
  assert.equal(engine.canEmit({ ...cleanCtx, kind: "ai_done" }), true);

  engine.setMode("off");
  assert.equal(engine.canEmit({ ...cleanCtx, kind: "ai_done" }), false);

  // Independent cooldowns: 8 min for daily vs 90s for AI done
  engine.setMode("gentle");
  const ai1 = engine.onAiDone({ toolName: "Claude Code", todayRounds: 1 }, cleanCtx);
  assert.ok(ai1);
  // AI cheer is on 90s cooldown, but daily milestone is NOT blocked by AI cheer
  assert.equal(engine.canEmit({ ...cleanCtx, kind: "ai_done" }), false);
  assert.equal(engine.canEmit({ ...cleanCtx, kind: "milestone" }), true);

  const ms1 = engine.checkMilestones({ keys: 500, peakKpm: 60 }, cleanCtx);
  assert.ok(ms1);
  // Daily cooldown active for 8 min
  assert.equal(engine.canEmit({ ...cleanCtx, kind: "milestone" }), false);

  clock += AI_CHEER_COOLDOWN_MS;
  // After 90s: AI cheer unlocked, daily still cooling down
  assert.equal(engine.canEmit({ ...cleanCtx, kind: "ai_done" }), true);
  assert.equal(engine.canEmit({ ...cleanCtx, kind: "milestone" }), false);

  clock += DAILY_COOLDOWN_MS - AI_CHEER_COOLDOWN_MS;
  assert.equal(engine.canEmit({ ...cleanCtx, kind: "milestone" }), true);
});

test("Scenario 1: AI completion cheer formats output words, respects external Claude Hook/MCP messages, and cools down", () => {
  let clock = new Date(2026, 11, 7, 14, 0, 0).getTime();
  const storage = createMemoryStorage();
  const engine = createEncourageEngine({ storage, now: () => clock });

  // Claude Code with 1000 output tokens (~800 chars), round 3
  const ev1 = engine.onAiDone(
    { toolName: "Claude Code", todayRounds: 3, outputTokens: 1000 },
    { idleSinceKeyMs: 100 },
  );
  assert.ok(ev1);
  assert.equal(ev1.tone, "cheer");
  assert.equal(ev1.sender, "Claude Code");
  assert.match(ev1.text, /Claude Code/);
  assert.match(ev1.text, /800 字/);
  assert.match(ev1.text, /第 3 轮/);

  // Blocked within 90s cooldown
  clock += 45_000;
  assert.equal(engine.onAiDone({ toolName: "Codex", todayRounds: 4 }, {}), null);

  // Allowed after 90s, non-token tool like 豆包
  clock += 50_000;
  const ev2 = engine.onAiDone({ toolName: "豆包", todayRounds: 1 }, {});
  assert.ok(ev2);
  assert.equal(ev2.tone, "cheer");
  assert.match(ev2.text, /豆包搞定啦/);

  // Never overwrite external Hook/MCP message
  clock += AI_CHEER_COOLDOWN_MS + 1000;
  const skipped = engine.onAiDone(
    { toolName: "Claude Code", todayRounds: 5, hasExternalMessage: true },
    {},
  );
  assert.equal(skipped, null);

  // Works in ai_only mode too
  engine.setMode("ai_only");
  const ev3 = engine.onAiDone({ toolName: "Antigravity", todayRounds: 5 }, {});
  assert.ok(ev3);
  assert.match(ev3.text, /Antigravity/);
});

test("Scenario 2: keystroke milestones deduplicate across restarts and peak KPM triggers once per day", () => {
  let clock = new Date(2026, 11, 7, 9, 0, 0).getTime();
  const storage = createMemoryStorage();
  const recorded = [];
  const engine = createEncourageEngine({
    storage,
    now: () => clock,
    onMilestoneRecorded: (id) => recorded.push(id),
  });

  // Held back while actively typing (< 2s pause)
  assert.equal(engine.checkMilestones({ keys: 520, peakKpm: 90 }, { idleSinceKeyMs: 400 }), null);

  // Fires once typing pauses >= 2s
  const m500 = engine.checkMilestones({ keys: 520, peakKpm: 90, skinId: "capybara" }, { idleSinceKeyMs: 2200 });
  assert.ok(m500);
  assert.equal(m500.milestoneId, "keys:500");
  assert.equal(m500.tone, "cheer");
  assert.match(m500.text, /500 键/);
  assert.deepEqual(recorded, ["keys:500"]);

  // Recreating engine on same day does NOT re-trigger keys:500
  clock += DAILY_COOLDOWN_MS + 1000;
  const engineRestarted = createEncourageEngine({ storage, now: () => clock });
  assert.equal(
    engineRestarted.checkMilestones({ keys: 600, peakKpm: 95 }, { idleSinceKeyMs: 3000 }),
    null,
  );

  // Jumping across 1500 & 3000 triggers 3000 and marks both so 1500 never fires retroactively
  const m3000 = engineRestarted.checkMilestones({ keys: 3200, peakKpm: 110 }, { idleSinceKeyMs: 3000 });
  assert.ok(m3000);
  assert.equal(m3000.milestoneId, "keys:3000");

  clock += DAILY_COOLDOWN_MS + 1000;
  // Peak KPM >= 120 triggers once per day
  assert.equal(
    engineRestarted.checkMilestones({ keys: 3300, peakKpm: 148, peakKpmRefreshed: false }, { idleSinceKeyMs: 3000 }),
    null,
  );
  const peakEv = engineRestarted.checkMilestones(
    { keys: 3300, peakKpm: 148, peakKpmRefreshed: true },
    { idleSinceKeyMs: 3000 },
  );
  assert.ok(peakEv);
  assert.equal(peakEv.kind, "peak_kpm");
  assert.match(peakEv.text, /148 KPM/);

  // Same day does not trigger peak_kpm again even if KPM goes higher
  clock += DAILY_COOLDOWN_MS + 1000;
  assert.equal(
    engineRestarted.checkMilestones({ keys: 3500, peakKpm: 190, peakKpmRefreshed: true }, { idleSinceKeyMs: 3000 }),
    null,
  );

  // Next calendar day resets daily milestone dedupe
  clock = new Date(2026, 11, 8, 9, 0, 0).getTime();
  const nextDay500 = engineRestarted.checkMilestones({ keys: 510, peakKpm: 80 }, { idleSinceKeyMs: 3000 });
  assert.ok(nextDay500);
  assert.equal(nextDay500.milestoneId, "keys:500");
});

test("Scenario 3: 50-minute gentle break reminder tracks continuous focus, resets on >5m idle or dismiss, and respects toggle", () => {
  let clock = new Date(2026, 11, 7, 10, 0, 0).getTime();
  const storage = createMemoryStorage();
  const engine = createEncourageEngine({ storage, now: () => clock });

  // Simulate continuous focus with 4-minute intervals for 50 minutes
  engine.recordActivity(clock);
  for (let i = 0; i < 12; i++) {
    clock += 4 * 60_000;
    const step = engine.recordActivity(clock);
    assert.equal(step.rested, false);
    assert.equal(step.deltaMs, 4 * 60_000);
  }
  // 48 minutes so far -> no reminder yet
  assert.equal(engine.checkFocusBreak({}, { idleSinceKeyMs: 3000 }), null);

  clock += 2 * 60_000;
  engine.recordActivity(clock); // reaches 50 minutes
  clock += 2500;

  // Held back if still rapidly typing
  assert.equal(engine.checkFocusBreak({}, { idleSinceKeyMs: 500 }), null);

  // Emits gentle info reminder after >=2s quiet pause
  const b50 = engine.checkFocusBreak({}, { idleSinceKeyMs: 2500 });
  assert.ok(b50);
  assert.equal(b50.kind, "break");
  assert.equal(b50.tone, "info");
  assert.match(b50.text, /50 分钟/);
  assert.match(b50.text, /喝口水/);

  // User continues without dismissing or resting > 5m -> reminds again at 100m
  for (let i = 0; i < 13; i++) {
    clock += 4 * 60_000;
    engine.recordActivity(clock);
  }
  clock += 3000;
  const b100 = engine.checkFocusBreak({}, { idleSinceKeyMs: 3000 });
  assert.ok(b100);
  assert.equal(b100.tone, "info");
  assert.match(b100.text, /100 分钟/);

  // Clicking bubble dismisses & resets round back to 0
  engine.acknowledgeBreak(clock);
  assert.equal(engine.getFocusSession().accumulatedMs, 0);

  // Idle > 5 minutes automatically resets focus session
  for (let i = 0; i < 10; i++) {
    clock += 4 * 60_000;
    engine.recordActivity(clock);
  }
  assert.equal(engine.getFocusSession().accumulatedMs, 40 * 60_000);
  clock += FOCUS_IDLE_RESET_MS + 1000;
  const afterRest = engine.recordActivity(clock);
  assert.equal(afterRest.rested, true);
  assert.equal(afterRest.accumulatedMs, 0);

  // When breakReminder=false, focus time still accumulates for stats, but reminder is suppressed
  engine.setBreakReminder(false);
  for (let i = 0; i < 13; i++) {
    clock += 4 * 60_000;
    const step = engine.recordActivity(clock);
    assert.equal(step.deltaMs, 4 * 60_000);
  }
  clock += 3000;
  assert.ok(engine.getFocusSession().accumulatedMs >= BREAK_REMINDER_MS);
  assert.equal(engine.checkFocusBreak({}, { idleSinceKeyMs: 3000 }), null);
});

test("Scenario 4: persona phrases differ by skin, daily greeting respects 10s uptime & streakDays, and head-pet combo praises selectively", () => {
  let clock = new Date(2026, 11, 7, 9, 30, 0).getTime();
  const storage = createMemoryStorage();
  let rollVal = 0.1;
  const engine = createEncourageEngine({
    storage,
    now: () => clock,
    random: () => rollVal,
  });

  // Verify persona differentiation across all skins
  assert.match(getPersonaProfile("capybara").petPraise[0], /稳得很|🍊/);
  assert.match(getPersonaProfile("rilakkuma").petPraise[0], /放松|🍯/);
  assert.match(getPersonaProfile("usagi").petPraise[0], /YAHA!/);
  assert.match(getPersonaProfile("hellokitty").petPraise[0], /闪亮|🎀/);
  assert.equal(getPersonaProfile("dimo"), getPersonaProfile("custom"));
  assert.equal(getPersonaProfile("doll"), getPersonaProfile("cat"));

  // Daily greeting waits for 10s uptime
  assert.equal(
    engine.checkDailyGreeting({ skinId: "capybara", streakDays: 3, uptimeMs: 5000 }, { idleSinceKeyMs: 3000 }),
    null,
  );
  const greet = engine.checkDailyGreeting(
    { skinId: "capybara", streakDays: 3, uptimeMs: 11_000 },
    { idleSinceKeyMs: 3000 },
  );
  assert.ok(greet);
  assert.equal(greet.kind, "greeting");
  assert.match(greet.text, /早安/);
  assert.match(greet.text, /陪伴第 3 天/);
  assert.match(greet.text, /🍊/);

  // Greeting only fires once per day
  clock += DAILY_COOLDOWN_MS + 1000;
  assert.equal(
    engine.checkDailyGreeting({ skinId: "capybara", streakDays: 3, uptimeMs: 900_000 }, { idleSinceKeyMs: 3000 }),
    null,
  );

  // Pet head combo < 3 never triggers
  assert.equal(engine.onPetHead({ combo: 2, skinId: "usagi" }, { idleSinceKeyMs: 3000 }), null);

  // High random roll skips to keep surprise low-frequency
  rollVal = 0.9;
  assert.equal(engine.onPetHead({ combo: 3, skinId: "usagi" }, { idleSinceKeyMs: 3000 }), null);

  // Low random roll after burst debounce triggers persona praise
  clock += 5000;
  rollVal = 0.1;
  const petPraise = engine.onPetHead({ combo: 3, skinId: "usagi" }, { idleSinceKeyMs: 3000 });
  assert.ok(petPraise);
  assert.equal(petPraise.kind, "pet_combo");
  assert.equal(petPraise.tone, "cheer");
  assert.match(petPraise.text, /YAHA!/);

  // Respects 8-minute daily cooldown afterwards
  clock += 60_000;
  assert.equal(engine.onPetHead({ combo: 4, skinId: "hellokitty" }, { idleSinceKeyMs: 3000 }), null);
});

test("createStatsTracker preserves legacy storage compatibility, tracks clicks/focusMins/milestones, and maintains streakDays across dates", () => {
  // Legacy storage with yesterday's record and today's record missing new fields
  const storage = createMemoryStorage({
    "vibepaw.stats.2026-12-06": JSON.stringify({
      date: "2026-12-06",
      keys: 800,
      peakKpm: 90,
      pets: 1,
      strikes: 0,
      aiRounds: {},
    }),
    "vibepaw.stats.2026-12-07": JSON.stringify({
      date: "2026-12-07",
      keys: 420,
      peakKpm: 75,
      pets: 2,
      strikes: 0,
      aiRounds: {},
    }),
  });

  let clock = new Date(2026, 11, 7, 11, 0, 0).getTime();
  const tracker = createStatsTracker({ storage, now: () => clock });
  const initSnap = tracker.getSnapshot();
  assert.equal(initSnap.keys, 420);
  assert.equal(initSnap.clicks, 0);
  assert.equal(initSnap.focusMins, 0);
  assert.deepEqual(initSnap.milestones, []);
  assert.equal(initSnap.streakDays, 2); // recovered 2-day streak from legacy yesterday + today!

  tracker.recordClick();
  tracker.recordClick();
  tracker.recordFocusMs(3 * 60_000);
  assert.equal(tracker.recordMilestone("keys:500"), true);
  assert.equal(tracker.recordMilestone("keys:500"), false);
  assert.equal(tracker.hasMilestone("keys:500"), true);
  tracker.flush();

  const updatedSnap = tracker.getSnapshot();
  assert.equal(updatedSnap.clicks, 2);
  assert.equal(updatedSnap.focusMins, 3);
  assert.deepEqual(updatedSnap.milestones, ["keys:500"]);

  // Next consecutive day increments streak to 3 and resets daily counters
  clock = new Date(2026, 11, 8, 9, 0, 0).getTime();
  const day3Snap = tracker.getSnapshot();
  assert.equal(day3Snap.date, "2026-12-08");
  assert.equal(day3Snap.streakDays, 3);
  assert.equal(day3Snap.clicks, 0);
  assert.equal(day3Snap.focusMins, 0);
  assert.deepEqual(day3Snap.milestones, []);

  // Skipping a day resets streak back to 1
  clock = new Date(2026, 11, 10, 9, 0, 0).getTime();
  const afterGapSnap = tracker.getSnapshot();
  assert.equal(afterGapSnap.date, "2026-12-10");
  assert.equal(afterGapSnap.streakDays, 1);
});
