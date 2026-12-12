// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { getSafeLocalStorage } from "./safe-storage.js";

export const AI_DISABLED_TOOLS_KEY = "vibepaw.aiDisabledTools";

export const AI_TOOLS_CATALOG = Object.freeze([
  Object.freeze({ id: "orca", name: "Orca", shortName: "Orca", color: "#569f87" }),
  Object.freeze({ id: "antigravity", name: "Antigravity", shortName: "Antigravity", color: "#df9a57" }),
  Object.freeze({ id: "claude", name: "Claude Code", shortName: "Claude", color: "#d47e63" }),
  Object.freeze({ id: "codex", name: "Codex", shortName: "Codex", color: "#6b9d7b" }),
  Object.freeze({ id: "workbuddy", name: "WorkBuddy", shortName: "WorkBuddy", color: "#8594b8" }),
  Object.freeze({ id: "trae", name: "Trae", shortName: "Trae", color: "#72ae8e" }),
  Object.freeze({ id: "devin", name: "Devin", shortName: "Devin", color: "#7b9ec4" }),
  Object.freeze({ id: "deepseek_harness", name: "DeepSeek Harness", shortName: "DeepSeek", color: "#9691c4" }),
  Object.freeze({ id: "doubao", name: "豆包", shortName: "豆包", color: "#6ea7bc" }),
  Object.freeze({ id: "doubao_work", name: "豆包工作", shortName: "豆包工作", color: "#5c94ae" }),
  Object.freeze({ id: "cursor", name: "Cursor / Grok Build", shortName: "Cursor", color: "#917eb0" }),
  Object.freeze({ id: "grok", name: "Grok CLI", shortName: "Grok", color: "#c9855a" }),
]);

const CATALOG_MAP = new Map(AI_TOOLS_CATALOG.map((t) => [t.id, t]));

export function getAiToolMeta(id) {
  const key = String(id || "").trim();
  return CATALOG_MAP.get(key) || {
    id: key,
    name: key || "AI",
    shortName: key || "AI",
    color: "#d89655",
  };
}

export function getAiToolColor(id) {
  return getAiToolMeta(id).color;
}

/**
 * Missing key is a confirmed empty list. Only arrays of strings are trusted;
 * a failed read or corrupt entry must not be treated as "nothing disabled".
 */
export function readDisabledAiToolsState(storage = getSafeLocalStorage()) {
  if (!storage || typeof storage.getItem !== "function") {
    return { ok: false, missing: false, disabledTools: [] };
  }
  let raw;
  try {
    raw = storage.getItem(AI_DISABLED_TOOLS_KEY);
  } catch {
    return { ok: false, missing: false, disabledTools: [] };
  }
  if (raw === null) return { ok: true, missing: true, disabledTools: [] };
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { ok: false, missing: false, disabledTools: [] };
    const disabledTools = [];
    const seen = new Set();
    for (const item of parsed) {
      if (typeof item !== "string") return { ok: false, missing: false, disabledTools: [] };
      const id = item.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      disabledTools.push(id);
    }
    return { ok: true, missing: false, disabledTools };
  } catch {
    return { ok: false, missing: false, disabledTools: [] };
  }
}

export function loadDisabledAiTools(storage = getSafeLocalStorage()) {
  return new Set(readDisabledAiToolsState(storage).disabledTools);
}

export function saveDisabledAiTools(disabledSet, storage = getSafeLocalStorage()) {
  if (!storage) return;
  try {
    const list = [...disabledSet].filter((id) => typeof id === "string" && id.trim());
    if (list.length) {
      storage.setItem(AI_DISABLED_TOOLS_KEY, JSON.stringify(list));
    } else {
      storage.removeItem(AI_DISABLED_TOOLS_KEY);
    }
  } catch {}
}

export function toggleDisabledAiTool(disabledSet, id) {
  const key = String(id || "").trim();
  const next = new Set(disabledSet || []);
  if (!key) return { disabledSet: next, enabled: true };
  if (next.has(key)) {
    next.delete(key);
    return { disabledSet: next, enabled: true };
  }
  next.add(key);
  return { disabledSet: next, enabled: false };
}

export function filterEnabledAiStatuses(statuses, disabledSet) {
  const list = Array.isArray(statuses) ? statuses : [];
  if (!disabledSet || disabledSet.size === 0) return list;
  return list.map((s) => {
    if (!s || !disabledSet.has(s.id)) return s;
    return { ...s, state: "idle", detail: "", throughput: null };
  });
}

export function buildAiToolsMenuEntries(statuses, disabledSet) {
  const byId = new Map((Array.isArray(statuses) ? statuses : []).map((s) => [s.id, s]));
  return AI_TOOLS_CATALOG.map((meta) => {
    const cur = byId.get(meta.id);
    return {
      id: meta.id,
      name: cur?.name || meta.name,
      shortName: meta.id === "cursor" && cur?.name ? cur.name : meta.shortName,
      color: meta.color,
      installed: !!cur?.installed,
      enabled: !disabledSet?.has(meta.id),
      state: disabledSet?.has(meta.id) ? "idle" : (cur?.state || "idle"),
    };
  });
}
