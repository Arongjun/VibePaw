// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import {
  AI_DISABLED_TOOLS_KEY,
  AI_TOOLS_CATALOG,
  buildAiToolsMenuEntries,
  filterEnabledAiStatuses,
  getAiToolColor,
  getAiToolMeta,
  loadDisabledAiTools,
  readDisabledAiToolsState,
  saveDisabledAiTools,
  toggleDisabledAiTool,
} from "../src/ai-tools.js";
import { applyStartupAiMonitor, readAiMonitorPreference } from "../src/safe-storage.js";

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("AI_TOOLS_CATALOG exposes Orca metadata and distinct brand accent color", () => {
  const orca = AI_TOOLS_CATALOG.find((t) => t.id === "orca");
  assert.ok(orca, "Orca should be registered in AI_TOOLS_CATALOG");
  assert.equal(orca.name, "Orca");
  assert.equal(orca.shortName, "Orca");
  assert.match(orca.color, /^#[0-9a-f]{6}$/i);
  assert.equal(getAiToolColor("orca"), orca.color);
  assert.equal(getAiToolMeta("orca").name, "Orca");
  assert.ok(AI_TOOLS_CATALOG.length >= 10);
});

test("disabled AI tools round-trip cleanly through storage and toggle individually", () => {
  const store = createMemoryStorage();
  assert.equal(loadDisabledAiTools(store).size, 0);

  const off = toggleDisabledAiTool(new Set(), "orca");
  assert.equal(off.enabled, false);
  assert.ok(off.disabledSet.has("orca"));
  saveDisabledAiTools(off.disabledSet, store);
  assert.ok(store.getItem(AI_DISABLED_TOOLS_KEY).includes("orca"));

  const loaded = loadDisabledAiTools(store);
  assert.deepEqual([...loaded], ["orca"]);

  const backOn = toggleDisabledAiTool(loaded, "orca");
  assert.equal(backOn.enabled, true);
  assert.equal(backOn.disabledSet.size, 0);
  saveDisabledAiTools(backOn.disabledSet, store);
  assert.equal(store.getItem(AI_DISABLED_TOOLS_KEY), null);
});

test("filterEnabledAiStatuses silences disabled Orca without affecting other tools", () => {
  const statuses = [
    { id: "orca", name: "Orca", state: "working", detail: "运行中 (2) · feat-orca-monitor", installed: true, throughput: { output_tps: 42 } },
    { id: "claude", name: "Claude Code", state: "attention", detail: "已完成 · fix", installed: true, throughput: null },
  ];
  const filtered = filterEnabledAiStatuses(statuses, new Set(["orca"]));
  assert.equal(filtered[0].state, "idle");
  assert.equal(filtered[0].detail, "");
  assert.equal(filtered[0].throughput, null);
  assert.equal(filtered[1].state, "attention");
  assert.equal(filtered[1].detail, "已完成 · fix");

  const entries = buildAiToolsMenuEntries(statuses, new Set(["orca"]));
  const orcaEntry = entries.find((e) => e.id === "orca");
  const claudeEntry = entries.find((e) => e.id === "claude");
  assert.equal(orcaEntry.installed, true);
  assert.equal(orcaEntry.enabled, false);
  assert.equal(orcaEntry.state, "idle");
  assert.equal(claudeEntry.installed, true);
  assert.equal(claudeEntry.enabled, true);
  assert.equal(claudeEntry.state, "attention");
});

test("AI_TOOLS_CATALOG lists 12 tools including Cursor / Grok Build and Grok CLI with warm-paper colors", () => {
  assert.equal(AI_TOOLS_CATALOG.length, 12);
  const ids = AI_TOOLS_CATALOG.map((t) => t.id);
  assert.equal(new Set(ids).size, 12, "tool ids must be unique");
  const cursor = getAiToolMeta("cursor");
  assert.equal(cursor.name, "Cursor / Grok Build");
  assert.equal(cursor.shortName, "Cursor");
  assert.equal(cursor.color, "#917eb0");
  const grok = getAiToolMeta("grok");
  assert.equal(grok.name, "Grok CLI");
  assert.equal(grok.shortName, "Grok");
  assert.equal(grok.color, "#c9855a");
  assert.equal(getAiToolColor("grok"), "#c9855a");
});

test("backend dynamic status.name (e.g. Grok Build) passes through menu entries and per-tool toggles", () => {
  const statuses = [
    { id: "cursor", name: "Grok Build", state: "working", detail: "思考中…", installed: true },
    { id: "grok", name: "Grok CLI", state: "attention", detail: "待确认", installed: true },
  ];
  const entries = buildAiToolsMenuEntries(statuses, new Set());
  assert.equal(entries.length, 12);
  const cursor = entries.find((e) => e.id === "cursor");
  assert.equal(cursor.name, "Grok Build", "dynamic backend name must not be overridden by catalog name");
  assert.equal(cursor.shortName, "Grok Build", "the Cursor toggle must show the active app's name");
  assert.equal(cursor.state, "working");
  assert.equal(cursor.color, "#917eb0");
  const grok = entries.find((e) => e.id === "grok");
  assert.equal(grok.name, "Grok CLI");
  assert.equal(grok.state, "attention");

  // Absent from backend → catalog fallback name
  const fallback = buildAiToolsMenuEntries([], new Set()).find((e) => e.id === "cursor");
  assert.equal(fallback.name, "Cursor / Grok Build");
  assert.equal(fallback.shortName, "Cursor");
  assert.equal(fallback.installed, false);

  // Disabling grok silences only grok
  const off = toggleDisabledAiTool(new Set(), "grok");
  const filtered = filterEnabledAiStatuses(statuses, off.disabledSet);
  assert.equal(filtered[0].name, "Grok Build");
  assert.equal(filtered[0].state, "working");
  assert.equal(filtered[1].state, "idle");
  assert.equal(filtered[1].detail, "");
  const offEntries = buildAiToolsMenuEntries(statuses, off.disabledSet);
  assert.equal(offEntries.find((e) => e.id === "grok").enabled, false);
  assert.equal(offEntries.find((e) => e.id === "cursor").enabled, true);
  assert.equal(offEntries.filter((e) => e.enabled).length, 11);
});

test("disabled-tool reads distinguish a missing key from a bad read", () => {
  const store = createMemoryStorage();
  assert.deepEqual(readDisabledAiToolsState(store), { ok: true, missing: true, disabledTools: [] });
  assert.equal(loadDisabledAiTools(store).size, 0);

  store.setItem(AI_DISABLED_TOOLS_KEY, JSON.stringify([" grok ", "grok", ""]));
  assert.deepEqual(readDisabledAiToolsState(store), { ok: true, missing: false, disabledTools: ["grok"] });

  store.setItem(AI_DISABLED_TOOLS_KEY, "{");
  assert.deepEqual(readDisabledAiToolsState(store), { ok: false, missing: false, disabledTools: [] });
  store.setItem(AI_DISABLED_TOOLS_KEY, JSON.stringify({ nope: true }));
  assert.deepEqual(readDisabledAiToolsState(store), { ok: false, missing: false, disabledTools: [] });

  const throwing = { getItem() { throw new Error("denied"); } };
  assert.deepEqual(readDisabledAiToolsState(throwing), { ok: false, missing: false, disabledTools: [] });
  assert.equal(loadDisabledAiTools(throwing).size, 0);
  assert.deepEqual(readDisabledAiToolsState(null), { ok: false, missing: false, disabledTools: [] });
});

test("getSafeLocalStorage returns null when the localStorage getter throws", async () => {
  const { getSafeLocalStorage } = await import("../src/safe-storage.js");
  const scope = {};
  Object.defineProperty(scope, "localStorage", {
    configurable: true,
    get() { throw new Error("SecurityError"); },
  });
  assert.equal(getSafeLocalStorage(scope), null);
  assert.equal(getSafeLocalStorage(null), null);
  const blocked = { getItem() { throw new Error("denied"); } };
  const holder = { localStorage: blocked };
  assert.equal(getSafeLocalStorage(holder), blocked);
});

test("a blocked preference store fails closed and never starts AI scanning", async () => {
  const { applyStartupAiMonitor, aiMonitorPrefsPayload, readAiMonitorPreference } = await import("../src/safe-storage.js");
  const blocked = {
    getItem() { throw new Error("storage denied"); },
  };
  const pref = applyStartupAiMonitor(blocked);
  assert.equal(pref.confirmed, false);
  assert.equal(pref.enabled, false);
  assert.equal(pref.prefs.cmd, "set_ai_monitor_prefs");
  assert.equal(pref.prefs.args.enabled, false);
  const thrown = readAiMonitorPreference(blocked);
  assert.equal(aiMonitorPrefsPayload(thrown, ["grok"]).args.enabled, false);
  const missing = { getItem() { return null; } };
  assert.equal(applyStartupAiMonitor(missing).enabled, true);
  assert.equal(applyStartupAiMonitor(missing).prefs.args.enabled, true);
});

function assertAiStartupAndSyncDisabled(storage) {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  const bootAndSync = app.slice(app.indexOf("function applyBootAiMonitor("), app.indexOf("function setAiMonitorEnabled("));
  const calls = [];
  runInNewContext(`${bootAndSync}\napplyBootAiMonitor(storage);\nsyncAiMonitorBackend();`, {
    storage, S: {}, T: {}, isObsMode: false, applyStartupAiMonitor, readDisabledAiToolsState,
    invoke(cmd, args) {
      calls.push([cmd, args.enabled]);
      return Promise.resolve();
    },
  });
  assert.deepEqual(calls, [
    ["set_ai_monitor_prefs", false],
    ["set_ai_monitor_prefs", false],
  ]);
}

test("only the written AI monitor encodings are trusted for either preference key", () => {
  const store = createMemoryStorage();
  const primary = "vibepaw.aiMonitor";
  const legacy = "keypet.aiMonitor";
  const corrupt = { ok: false, missing: false, enabled: false };
  assert.deepEqual(readAiMonitorPreference(store), { ok: true, missing: true, enabled: true });
  store.setItem(legacy, "1");
  assert.deepEqual(readAiMonitorPreference(store), { ok: true, missing: false, enabled: true });
  store.setItem(primary, "0");
  assert.deepEqual(readAiMonitorPreference(store), { ok: true, missing: false, enabled: false });

  for (const raw of ["invalid", "true", "", " 1"]) {
    store.setItem(primary, raw);
    assert.deepEqual(readAiMonitorPreference(store), corrupt, JSON.stringify(raw));
    assertAiStartupAndSyncDisabled(store);
  }
  store.removeItem(primary);
  store.setItem(legacy, "invalid");
  assert.deepEqual(readAiMonitorPreference(store), corrupt);
  assertAiStartupAndSyncDisabled(store);
});

test("any non-string disabled-tool entry rejects the entire list and keeps monitoring off", () => {
  const store = createMemoryStorage();
  store.setItem("vibepaw.aiMonitor", "1");
  for (const raw of ["[null]", "[123]", "[{}]", "[true]", '["grok",null]']) {
    store.setItem(AI_DISABLED_TOOLS_KEY, raw);
    assert.deepEqual(readDisabledAiToolsState(store), { ok: false, missing: false, disabledTools: [] }, raw);
    assertAiStartupAndSyncDisabled(store);
  }
});

test("static menu fallback summary matches the 12-tool catalog", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const file of ["../src/pet-menu.html", "../src/index.html"]) {
    const html = await readFile(new URL(file, import.meta.url), "utf8");
    assert.ok(html.includes(`监控子项 · ${AI_TOOLS_CATALOG.length}/${AI_TOOLS_CATALOG.length}`), file);
  }
});
