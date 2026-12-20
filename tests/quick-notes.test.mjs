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
