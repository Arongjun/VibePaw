// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 全角色通用交互与体验配置存储（零 DOM、零 Tauri，可在 Node 独立单测）：
 * - 统一管理所有 3D / 2D / 自创角色的通用偏好：智能键盘模式、桌面小跟班风格、高刷上限、
 *   睡着后点他才醒、机械键盘音包；
 * - 键盘模式与跟班风格支持按角色记忆（切到 2D 小黑默认「打字弹出 + 经典小黑球」，
 *   切到水豚/奶蛙/乌萨奇/Kitty/轻松熊/迪莫默认「键盘常驻 + 跟随当前角色」），
 *   任意角色一旦被用户调整即持久化记忆，后续新增角色直接复用同一套协议。
 */

import { getSkinProfile } from "./pet/skins.js";

export const PET_PREFS_STORAGE_KEY = "vibepaw.petUniversalPrefs.v1";

const VALID_KB_MODES = new Set(["always", "typing", "off"]);
const VALID_BUDDY_STYLES = new Set(["auto", "heixiu"]);
const VALID_FPS_CAPS = new Set([60, 120, 240]);
const VALID_SFX_PACKS = new Set(["wood", "mahjong", "raindrop", "brown", "blue", "typewriter"]);
const VALID_ENTRANCE_MODES = new Set(["swim", "wake", "random", "off"]);

export function createDefaultPetPrefsState() {
  return {
    version: 1,
    global: {
      fpsCap: 60,
      sleepClickOnly: false,
      sfxPack: "wood",
      entranceMode: "swim",
    },
    perSkin: {},
  };
}

export function normalizePetPrefsState(raw) {
  const base = createDefaultPetPrefsState();
  if (!raw || typeof raw !== "object") return base;
  const g = raw.global && typeof raw.global === "object" ? raw.global : {};
  const fps = Number(g.fpsCap);
  base.global.fpsCap = VALID_FPS_CAPS.has(fps) ? fps : 60;
  base.global.sleepClickOnly = !!g.sleepClickOnly;
  base.global.sfxPack = VALID_SFX_PACKS.has(g.sfxPack) ? g.sfxPack : "wood";
  base.global.entranceMode = VALID_ENTRANCE_MODES.has(g.entranceMode) ? g.entranceMode : "swim";

  if (raw.perSkin && typeof raw.perSkin === "object") {
    for (const [k, v] of Object.entries(raw.perSkin)) {
      if (!k || k === "__proto__" || k === "constructor" || k === "prototype") continue;
      if (!v || typeof v !== "object") continue;
      const entry = {};
      if (VALID_KB_MODES.has(v.keyboardMode)) entry.keyboardMode = v.keyboardMode;
      if (VALID_BUDDY_STYLES.has(v.buddyStyle)) entry.buddyStyle = v.buddyStyle;
      if (Object.keys(entry).length > 0) base.perSkin[k] = entry;
    }
  }
  return base;
}

/** 解析指定角色当前生效的完整通用配置（合并全局偏好 + 角色默认能力画像 + 用户分角色覆写）。 */
export function resolveCharacterPrefs(state, skinId = "capybara") {
  const st = normalizePetPrefsState(state);
  const id = String(skinId || "capybara").trim().toLowerCase() || "capybara";
  const profile = getSkinProfile(id);
  const ov = st.perSkin[id] || {};
  return {
    skinId: id,
    renderType: profile.renderType,
    buddyName: profile.buddyName,
    keyboardMode: ov.keyboardMode || profile.defaultKeyboardMode,
    hasExplicitKeyboardMode: !!ov.keyboardMode,
    buddyStyle: ov.buddyStyle || profile.defaultBuddyStyle,
    hasExplicitBuddyStyle: !!ov.buddyStyle,
    fpsCap: st.global.fpsCap,
    sleepClickOnly: st.global.sleepClickOnly,
    sfxPack: st.global.sfxPack,
    entranceMode: st.global.entranceMode,
    capabilities: profile.capabilities,
  };
}

/** 更新通用配置（全局项写入 global，角色体验项写入当前 skinId 的分角色槽位）。 */
export function updateCharacterPref(state, skinId, patch = {}) {
  const next = normalizePetPrefsState(state);
  const id = String(skinId || "capybara").trim().toLowerCase() || "capybara";
  const p = patch && typeof patch === "object" ? patch : {};

  if (VALID_FPS_CAPS.has(Number(p.fpsCap))) {
    next.global.fpsCap = Number(p.fpsCap);
  }
  if (typeof p.sleepClickOnly === "boolean") {
    next.global.sleepClickOnly = p.sleepClickOnly;
  }
  if (VALID_SFX_PACKS.has(p.sfxPack)) {
    next.global.sfxPack = p.sfxPack;
  }
  if (VALID_ENTRANCE_MODES.has(p.entranceMode)) {
    next.global.entranceMode = p.entranceMode;
  }

  const skinEntry = { ...(next.perSkin[id] || {}) };
  let touchedSkin = false;
  if (VALID_KB_MODES.has(p.keyboardMode)) {
    skinEntry.keyboardMode = p.keyboardMode;
    touchedSkin = true;
  }
  if (VALID_BUDDY_STYLES.has(p.buddyStyle)) {
    skinEntry.buddyStyle = p.buddyStyle;
    touchedSkin = true;
  }
  if (touchedSkin) next.perSkin[id] = skinEntry;
  return next;
}

export function createPetPrefsStore(storage = null) {
  let state = createDefaultPetPrefsState();
  function load() {
    try {
      const raw = storage?.getItem?.(PET_PREFS_STORAGE_KEY);
      if (raw) state = normalizePetPrefsState(JSON.parse(raw));
    } catch {
      state = createDefaultPetPrefsState();
    }
    return state;
  }
  function save() {
    try {
      storage?.setItem?.(PET_PREFS_STORAGE_KEY, JSON.stringify(state));
    } catch {}
  }
  load();
  return {
    getState: () => state,
    reload: () => load(),
    resolve: (skinId) => resolveCharacterPrefs(state, skinId),
    update: (skinId, patch) => {
      state = updateCharacterPref(state, skinId, patch);
      save();
      return resolveCharacterPrefs(state, skinId);
    },
  };
}
