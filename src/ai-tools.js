// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

export const AI_DISABLED_TOOLS_KEY = "vibepaw.aiDisabledTools";

export const AI_TOOLS_CATALOG = Object.freeze([
  Object.freeze({ id: "orca", name: "Orca", shortName: "Orca", color: "#14b8a6" }),
  Object.freeze({ id: "antigravity", name: "Antigravity", shortName: "Antigravity", color: "#d8b46c" }),
  Object.freeze({ id: "claude", name: "Claude Code", shortName: "Claude", color: "#d4856a" }),
  Object.freeze({ id: "codex", name: "Codex", shortName: "Codex", color: "#5f9c80" }),
  Object.freeze({ id: "workbuddy", name: "WorkBuddy", shortName: "WorkBuddy", color: "#7b8db8" }),
  Object.freeze({ id: "trae", name: "Trae", shortName: "Trae", color: "#34d399" }),
  Object.freeze({ id: "devin", name: "Devin", shortName: "Devin", color: "#60a5fa" }),
  Object.freeze({ id: "deepseek_harness", name: "DeepSeek Harness", shortName: "DeepSeek", color: "#818cf8" }),
  Object.freeze({ id: "doubao", name: "豆包", shortName: "豆包", color: "#38bdf8" }),
  Object.freeze({ id: "doubao_work", name: "豆包工作", shortName: "豆包工作", color: "#0ea5e9" }),
]);

const CATALOG_MAP = new Map(AI_TOOLS_CATALOG.map((t) => [t.id, t]));

export function getAiToolMeta(id) {
  const key = String(id || "").trim();
  return CATALOG_MAP.get(key) || {
    id: key,
    name: key || "AI",
    shortName: key || "AI",
    color: "#38bdf8",
  };
}

export function getAiToolColor(id) {
  return getAiToolMeta(id).color;
}

export function loadDisabledAiTools(storage = typeof localStorage !== "undefined" ? localStorage : null) {
  const set = new Set();
  if (!storage) return set;
  try {
    const raw = storage.getItem(AI_DISABLED_TOOLS_KEY);
    if (!raw) return set;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === "string" && item.trim()) {
          set.add(item.trim());
        }
      }
    }
  } catch {}
  return set;
}

export function saveDisabledAiTools(disabledSet, storage = typeof localStorage !== "undefined" ? localStorage : null) {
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
      shortName: meta.shortName,
      color: meta.color,
      installed: !!cur?.installed,
      enabled: !disabledSet?.has(meta.id),
      state: disabledSet?.has(meta.id) ? "idle" : (cur?.state || "idle"),
    };
  });
}
