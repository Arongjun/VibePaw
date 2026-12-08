// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_DISABLED_TOOLS_KEY,
  AI_TOOLS_CATALOG,
  buildAiToolsMenuEntries,
  filterEnabledAiStatuses,
  getAiToolColor,
  getAiToolMeta,
  loadDisabledAiTools,
  saveDisabledAiTools,
  toggleDisabledAiTool,
} from "../src/ai-tools.js";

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
