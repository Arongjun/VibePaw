// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * default-pet.js — 启动时默认桌宠角色的唯一判定来源（纯函数，主窗口与弹出菜单共用）。
 *
 * - 全新安装 / 空 localStorage：水豚噜噜（capybara）
 * - 已保存的角色 ID 合法：原样保留（包括老用户已选的迪莫 dimo，绝不迁移覆盖）
 * - 已保存的角色 ID 非法 / 已下线：回退水豚噜噜
 * - 老用户升级（有 vibepaw.* 旧数据但从未写入过皮肤）：沿用旧版默认迪莫，不强行替换
 * - 已下线的旧皮肤 ID（帽兜娃娃 doll / hoodie）：平滑迁移为圣诞奶娃 naiwa 并写回存储（零报错、零白屏）
 */

import { resolveSkinId } from "./pet/skins.js";

export const DEFAULT_PET_ID = "capybara";
export const LEGACY_DEFAULT_PET_ID = "dimo";

const STORAGE_PREFIXES = ["vibepaw.", "keypet.", "starpet."];
const SKIN_KEYS = ["vibepaw.skin", "keypet.skin", "starpet.skin"];

function safeGet(storage, key) {
  try {
    return storage?.getItem?.(key) ?? null;
  } catch {
    return null;
  }
}

/** 读取已持久化的皮肤 ID（兼容 keypet./starpet. 旧前缀），不存在返回 null。 */
export function readSavedSkinId(storage) {
  for (const key of SKIN_KEYS) {
    const v = safeGet(storage, key);
    if (v) return v;
  }
  return null;
}

/** 本地是否存在任何 VibePaw 旧数据（用来区分“全新安装”与“老用户升级”）。 */
export function hasPriorInstallStorage(storage) {
  try {
    const n = Number(storage?.length) || 0;
    for (let i = 0; i < n; i++) {
      const k = storage.key(i) || "";
      if (STORAGE_PREFIXES.some((p) => k.startsWith(p))) return true;
    }
  } catch {}
  return false;
}

/**
 * 计算启动时应加载的内置角色 ID。
 * @param {{ savedSkin?: string|null, hadPriorInstall?: boolean, skinIds?: string[] }} opts
 * @returns {{ skinId: string, persist: boolean }} persist=true 表示应把结果写回存储
 */
export function resolveBootSkinId({ savedSkin = null, hadPriorInstall = false, skinIds = [] } = {}) {
  const ids = Array.isArray(skinIds) ? skinIds : [];
  const fallback = ids.includes(DEFAULT_PET_ID) ? DEFAULT_PET_ID : ids[0] || DEFAULT_PET_ID;
  if (savedSkin) {
    if (ids.includes(savedSkin)) return { skinId: savedSkin, persist: false };
    const migrated = resolveSkinId(savedSkin);
    if (migrated !== savedSkin && ids.includes(migrated)) return { skinId: migrated, persist: true };
    return { skinId: fallback, persist: true };
  }
  if (hadPriorInstall && ids.includes(LEGACY_DEFAULT_PET_ID)) {
    return { skinId: LEGACY_DEFAULT_PET_ID, persist: true };
  }
  return { skinId: fallback, persist: true };
}

/**
 * 弹出菜单在主窗口状态到达前的临时选中态：与主窗口同源共享 localStorage，
 * 按同一规则推算，避免冷启动时菜单无选中或错配迪莫蓝。
 * 若存储里有仍存在的自创宠处于激活，则返回 activeCustomPetId，由调用方跳过内置高亮。
 */
export function resolveBootPetSelection(storage, skinIds = []) {
  const activeCid = safeGet(storage, "vibepaw.activeCustomPetId");
  if (activeCid) {
    try {
      const pets = JSON.parse(safeGet(storage, "vibepaw.customPets") || "[]");
      if (Array.isArray(pets) && pets.some((p) => p && p.id === activeCid)) {
        return { skin: null, activeCustomPetId: activeCid };
      }
    } catch {}
  }
  const { skinId } = resolveBootSkinId({
    savedSkin: readSavedSkinId(storage),
    hadPriorInstall: hasPriorInstallStorage(storage),
    skinIds,
  });
  return { skin: skinId, activeCustomPetId: "" };
}
