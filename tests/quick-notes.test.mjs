// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_NOTE_BODY,
  createQuickNotesStore,
  readQuickNotes,
  writeQuickNotes,
} from "../src/quick-notes.js";

function memoryStorage() {
  const data = new Map();
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
  };
}

test("quick notes are bounded, normalized and sorted by update time", () => {
  const storage = memoryStorage();
  assert.equal(writeQuickNotes(storage, [
    { id: "a", body: " old ", createdAt: 1, updatedAt: 1 },
    { id: "b", title: "new", body: "fresh", createdAt: 2, updatedAt: 3 },
    { id: "a", body: "duplicate", createdAt: 1, updatedAt: 4 },
    { id: "empty", body: "\0" },
  ]), true);
  const notes = readQuickNotes(storage);
  assert.equal(notes.length, 2);
  assert.equal(notes[0].id, "a");
  assert.equal(notes[0].body, "duplicate");
  assert.ok(notes.every((note) => note.body.length <= MAX_NOTE_BODY));
});

test("store upsert, remove and clear keep a recoverable snapshot", () => {
  const storage = memoryStorage();
  let now = 100;
  const store = createQuickNotesStore(storage, { now: () => now, id: () => "generated" });
  const first = store.upsert({ body: "first" });
  assert.equal(first.id, "generated");
  now = 200;
  const updated = store.upsert({ id: first.id, title: "Title", body: "second" });
  assert.equal(updated.updatedAt, 200);
  assert.equal(store.get(first.id).title, "Title");
  assert.equal(store.remove(first.id), true);
  assert.deepEqual(store.list(), []);
  assert.equal(store.clear(), true);
  assert.deepEqual(readQuickNotes(storage), []);
});

test("failed storage writes roll back the in-memory note snapshot", () => {
  const data = new Map();
  let fail = false;
  const storage = {
    getItem(key) { return data.get(key) ?? null; },
    setItem(key, value) {
      if (fail && key.endsWith(".v1")) throw new Error("quota");
      data.set(key, String(value));
    },
    removeItem(key) { data.delete(key); },
  };
  const store = createQuickNotesStore(storage, { id: () => "stable" });
  assert.equal(store.upsert({ body: "kept" }).body, "kept");
  fail = true;
  assert.equal(store.upsert({ id: "stable", body: "lost" }), null);
  assert.equal(store.get("stable").body, "kept");
  assert.equal(store.remove("stable"), false);
  assert.equal(store.get("stable").body, "kept");
  assert.equal(store.clear(), false);
  assert.equal(store.get("stable").body, "kept");
});


import {
  REMINDER_PRESETS,
  computeOffworkRemaining,
  createCloudReminderStore,
  parseQuickReminder,
} from "../src/quick-notes.js";

test("parseQuickReminder parses Chinese relative durations, clock times, and plain todos", () => {
  const base = new Date(2026, 5, 10, 10, 0, 0).getTime(); // 2026-06-10 10:00 (Wed)

  const rel1 = parseQuickReminder("10分看锅", base);
  assert.equal(rel1.kind, "timer");
  assert.equal(rel1.durationMs, 10 * 60_000);
  assert.equal(rel1.text, "看锅");

  const rel2 = parseQuickReminder("1小时30分复盘", base);
  assert.equal(rel2.kind, "timer");
  assert.equal(rel2.durationMs, 90 * 60_000);
  assert.equal(rel2.text, "复盘");

  const rel3 = parseQuickReminder("半小时后喝水", base);
  assert.equal(rel3.kind, "timer");
  assert.equal(rel3.durationMs, 30 * 60_000);
  assert.equal(rel3.text, "喝水");

  const clk1 = parseQuickReminder("明天下午3点开会", base);
  assert.equal(clk1.kind, "timer");
  assert.equal(clk1.text, "开会");
  const d1 = new Date(clk1.dueAt);
  assert.equal(d1.getDate(), 11);
  assert.equal(d1.getHours(), 15);
  assert.equal(d1.getMinutes(), 0);

  const clk2 = parseQuickReminder("18:30 吃饭", base);
  assert.equal(clk2.kind, "timer");
  assert.equal(clk2.text, "吃饭");
  assert.equal(new Date(clk2.dueAt).getHours(), 18);
  assert.equal(new Date(clk2.dueAt).getMinutes(), 30);

  const todo = parseQuickReminder("买猫粮和罐头", base);
  assert.equal(todo.kind, "todo");
  assert.equal(todo.text, "买猫粮和罐头");
});

test("createCloudReminderStore handles presets, pinned head todo, firing timers, and offwork countdown", () => {
  const storage = memoryStorage();
  let now = new Date(2026, 5, 10, 17, 30, 0).getTime(); // Wed 17:30
  let seq = 0;
  const store = createCloudReminderStore(storage, { now: () => now, id: () => `id-${++seq}` });

  assert.equal(REMINDER_PRESETS.length, 4);
  const presetItem = store.addPreset("noodle");
  assert.ok(presetItem);
  const addedTodo = store.addInput("提交周报");
  assert.equal(addedTodo.kind, "todo");
  assert.equal(store.togglePinTodo(addedTodo.item.id), true);

  let tick = store.tick(now);
  assert.equal(tick.pinnedText, "📌 提交周报");
  assert.equal(tick.dueEvents.length, 0);

  // 推进 3 分钟触发泡面倒计时
  now += 3 * 60_000 + 1000;
  tick = store.tick(now);
  assert.equal(tick.dueEvents.length, 1);
  assert.equal(tick.dueEvents[0].kind, "timer");

  // 开启下班倒计时（18:30，工作日）
  store.setOffwork({ enabled: true, time: "18:30", cycle: "workday" });
  const offBefore = computeOffworkRemaining(store.getState().offwork, now);
  assert.equal(offBefore.active, true);
  assert.equal(offBefore.reached, false);
  assert.match(offBefore.label, /距下班/);

  // 到达 18:30 触发下班提醒，且同一天只响一次
  now = new Date(2026, 5, 10, 18, 30, 5).getTime();
  tick = store.tick(now);
  assert.ok(tick.dueEvents.some((e) => e.kind === "offwork"));
  assert.equal(store.tick(now + 1000).dueEvents.length, 0);

  // 今日跳过功能
  store.skipOffworkToday();
  assert.equal(computeOffworkRemaining(store.getState().offwork, now).active, false);
});

test("fresh cloud reminders default on offwork countdown, water, and stand-up habits while preserving explicit opt-out", () => {
  const fresh = createCloudReminderStore(memoryStorage(), { now: () => 1_700_000_000_000 });
  const st = fresh.getState();
  assert.equal(st.enabled, true);
  assert.equal(st.offwork.enabled, true);
  assert.equal(st.habits.waterMin, 60);
  assert.equal(st.habits.standMin, 45);

  fresh.setOffwork({ enabled: false });
  fresh.setHabits({ waterMin: 0, standMin: 0 });
  const optedOut = fresh.getState();
  assert.equal(optedOut.offwork.enabled, false);
  assert.equal(optedOut.habits.waterMin, 0);
  assert.equal(optedOut.habits.standMin, 0);
});
