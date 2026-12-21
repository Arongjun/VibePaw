// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import test from "node:test";
import assert from "node:assert/strict";
import { SKINS, getSkinProfile } from "../src/pet/skins.js";
import {
  PET_PREFS_STORAGE_KEY,
  createPetPrefsStore,
  normalizePetPrefsState,
  resolveCharacterPrefs,
} from "../src/pet-prefs.js";

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

test("every built-in skin and custom pet exposes a complete universal capability profile", () => {
  for (const skin of SKINS) {
    const p = getSkinProfile(skin.id);
    assert.ok(p.buddyName.length >= 2, `${skin.id} buddyName`);
    assert.ok(["always", "typing", "off"].includes(p.defaultKeyboardMode));
    assert.ok(["auto", "heixiu"].includes(p.defaultBuddyStyle));
    assert.equal(p.capabilities.gaze, true);
    assert.equal(p.capabilities.sleep, true);
    assert.equal(p.capabilities.hand, true);
    assert.equal(p.capabilities.companion, true);
  }
  assert.equal(getSkinProfile("xiaohei2d").defaultKeyboardMode, "typing");
  assert.equal(getSkinProfile("capybara").buddyName, "橘子怪");
  assert.equal(getSkinProfile("capybara").defaultBuddyStyle, "auto");
  assert.equal(getSkinProfile("naiwa").buddyName, "奶豆");
  assert.equal(getSkinProfile("custom").buddyName, "桌面小跟班");
});

test("pet prefs store persists per-character overrides while sharing global fps/sound/sleep prefs", () => {
  const storage = memoryStorage();
  const store = createPetPrefsStore(storage);

  // 默认：2D 小黑打字弹出，水豚键盘常驻且跟随角色小橘豚球
  assert.equal(store.resolve("xiaohei2d").keyboardMode, "typing");
  assert.equal(store.resolve("capybara").keyboardMode, "always");
  assert.equal(store.resolve("capybara").buddyStyle, "auto");

  // 为水豚改成打字弹出 + 全局 120fps + 麻将音 + 睡着点他才醒
  store.update("capybara", {
    keyboardMode: "typing",
    fpsCap: 120,
    sfxPack: "mahjong",
    sleepClickOnly: true,
  });

  // 重新实例化验证持久化与角色隔离
  const reloaded = createPetPrefsStore(storage);
  assert.ok(storage.getItem(PET_PREFS_STORAGE_KEY));
  const cap = reloaded.resolve("capybara");
  assert.equal(cap.keyboardMode, "typing");
  assert.equal(cap.fpsCap, 120);
  assert.equal(cap.sfxPack, "mahjong");
  assert.equal(cap.sleepClickOnly, true);

  // 乌萨奇继承全局 120fps/麻将音，但保留自身默认的键盘常驻
  const usa = reloaded.resolve("usagi");
  assert.equal(usa.keyboardMode, "always");
  assert.equal(usa.fpsCap, 120);
  assert.equal(usa.sfxPack, "mahjong");
  assert.equal(usa.buddyName, "奶油兔团");

  // 恶意原型污染键会被严格忽略
  const safe = normalizePetPrefsState({
    global: { fpsCap: 999, sfxPack: "bad" },
    perSkin: { __proto__: { keyboardMode: "off" }, dimo: { keyboardMode: "off", buddyStyle: "heixiu" } },
  });
  assert.equal(safe.global.fpsCap, 60);
  assert.equal(safe.global.sfxPack, "wood");
  assert.equal(resolveCharacterPrefs(safe, "dimo").keyboardMode, "off");
  assert.equal(resolveCharacterPrefs(safe, "dimo").buddyStyle, "heixiu");
});
