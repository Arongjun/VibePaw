// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * skins.js — 内置桌面键鼠宠皮肤定义。小黑保留原有 3D 版本，另提供独立的 2D 黑猫版本。
 * 旧版「帽兜娃娃」(doll / hoodie) 已由「圣诞奶蛙」(naiwa) 替换，老用户持久化 ID 经 resolveSkinId 平滑迁移。
 */
export const SKINS = [
  {
    id: "capybara",
    name: "水豚噜噜",
    tag: "水豚噜噜 · 头顶小橘子",
    renderType: "3d",
    live3d: "capybara",
    profile: {
      buddyName: "橘子怪",
      defaultKeyboardMode: "always",
      defaultBuddyStyle: "auto",
      capabilities: { gaze: true, sleep: true, hand: true, wind: true, eat: true, hum: true, yawn: true, compact: false, companion: true },
    },
    accent: {
      main: "#FF8A1E",
      soft: "#FFF5CE",
      line: "rgba(107,61,24,0.82)",
      text: "#5C3415",
      glow: "255,200,56",
    },
  },
  {
    id: "naiwa",
    name: "圣诞奶蛙",
    tag: "圣诞奶蛙 · 暖奶油红绒",
    renderType: "3d",
    live3d: "naiwa",
    profile: {
      buddyName: "奶豆",
      defaultKeyboardMode: "always",
      defaultBuddyStyle: "auto",
      capabilities: { gaze: true, sleep: true, hand: true, wind: true, eat: true, hum: true, yawn: true, compact: false, companion: true },
    },
    accent: {
      main: "#B23A36",
      soft: "#FDF7EF",
      line: "rgba(153,46,43,0.78)",
      text: "#8F2A27",
      glow: "244,218,160",
    },
  },
  {
    id: "dimo",
    name: "迪莫",
    tag: "迪莫 · 光系",
    renderType: "3d",
    live3d: "dimo",
    profile: {
      buddyName: "星光小灵",
      defaultKeyboardMode: "always",
      defaultBuddyStyle: "auto",
      capabilities: { gaze: true, sleep: true, hand: true, wind: true, eat: true, hum: true, yawn: true, compact: false, companion: true },
    },
    accent: {
      main: "#5C9FF5",
      soft: "#C9E4FF",
      line: "rgba(44,108,192,0.8)",
      text: "#1F4F8E",
      glow: "254,204,51",
    },
  },
  {
    id: "usagi",
    name: "乌萨奇",
    tag: "乌萨奇 · 奶黄蜜桃",
    renderType: "3d",
    live3d: "usagi",
    profile: {
      buddyName: "奶油兔团",
      defaultKeyboardMode: "always",
      defaultBuddyStyle: "auto",
      capabilities: { gaze: true, sleep: true, hand: true, wind: true, eat: true, hum: true, yawn: true, compact: false, companion: true },
    },
    accent: {
      main: "#F2988F",
      soft: "#FCF0CC",
      line: "rgba(78,47,29,0.78)",
      text: "#4E2F1D",
      glow: "254,213,100",
    },
  },
  {
    id: "hellokitty",
    name: "Hello Kitty",
    tag: "Hello Kitty · 经典红蝴蝶结",
    renderType: "3d",
    live3d: "hellokitty",
    profile: {
      buddyName: "蝴蝶结喵团",
      defaultKeyboardMode: "always",
      defaultBuddyStyle: "auto",
      capabilities: { gaze: true, sleep: true, hand: true, wind: true, eat: true, hum: true, yawn: true, compact: false, companion: true },
    },
    accent: {
      main: "#F23B5B",
      soft: "#FFE1EC",
      line: "rgba(45,28,34,0.80)",
      text: "#8F142C",
      glow: "255,154,186",
    },
  },
  {
    id: "rilakkuma",
    name: "轻松熊",
    tag: "轻松熊 · 焦糖蜂蜜",
    renderType: "3d",
    live3d: "rilakkuma",
    profile: {
      buddyName: "蜂蜜熊团",
      defaultKeyboardMode: "always",
      defaultBuddyStyle: "auto",
      capabilities: { gaze: true, sleep: true, hand: true, wind: true, eat: true, hum: true, yawn: true, compact: false, companion: true },
    },
    accent: {
      main: "#C6831A",
      soft: "#FFF3D1",
      line: "rgba(86,52,28,0.82)",
      text: "#56341C",
      glow: "255,216,41",
    },
  },
  {
    id: "cat",
    name: "小黑",
    tag: "小黑 · 一体",
    renderType: "3d",
    live3d: "cat",
    profile: {
      buddyName: "小黑球",
      defaultKeyboardMode: "always",
      defaultBuddyStyle: "heixiu",
      capabilities: { gaze: true, sleep: true, hand: true, wind: true, eat: true, hum: true, yawn: true, compact: false, companion: true },
    },
    accent: {
      main: "#4E9BF0",
      soft: "#BFE0FF",
      line: "rgba(50,124,206,0.8)",
      text: "#17569C",
      glow: "94,178,246",
    },
  },
  {
    id: "xiaohei2d",
    name: "小黑 · 2D",
    tag: "小黑 · 2D 精绘序列帧黑猫",
    renderType: "2d",
    assetBase: "assets/pets/xiaohei",
    live3d: "xiaohei2d",
    profile: {
      buddyName: "小黑球",
      defaultKeyboardMode: "typing",
      defaultBuddyStyle: "heixiu",
      capabilities: { gaze: true, sleep: true, hand: true, wind: true, eat: true, hum: true, yawn: true, compact: true, companion: true },
    },
    accent: {
      main: "#D29B50",
      soft: "#FFF0C7",
      line: "rgba(64,49,33,0.82)",
      text: "#5C3D1D",
      glow: "236,190,95",
    },
  },
];

/** 已下线皮肤 ID → 现役皮肤 ID（帽兜娃娃 doll / hoodie → 圣诞奶蛙 naiwa）。 */
export const LEGACY_SKIN_ALIASES = Object.freeze({
  doll: "naiwa",
  hoodie: "naiwa",
  santa_naiwa: "naiwa",
});

/** 按 3D 模型管线 / 2D 精绘序列帧管线分区，方便菜单筛选与后续 2D 角色扩展。 */
export const SKINS_3D = Object.freeze(SKINS.filter((s) => s.renderType !== "2d"));
export const SKINS_2D = Object.freeze(SKINS.filter((s) => s.renderType === "2d"));

export function getSkinRenderType(id) {
  const resolved = resolveSkinId(id);
  const found = SKINS.find((s) => s.id === resolved);
  return found?.renderType || "3d";
}

const DEFAULT_CUSTOM_PROFILE = Object.freeze({
  renderType: "3d",
  buddyName: "桌面小跟班",
  defaultKeyboardMode: "always",
  defaultBuddyStyle: "auto",
  capabilities: Object.freeze({
    gaze: true,
    sleep: true,
    hand: true,
    wind: true,
    eat: true,
    hum: true,
    yawn: true,
    compact: false,
    companion: true,
  }),
});

/** 获取任意角色（内置 3D / 内置 2D / 创意工坊自创宠）的通用能力画像与默认偏好，便于所有角色统一向同一标准演进。 */
export function getSkinProfile(id) {
  const resolved = resolveSkinId(id);
  const found = SKINS.find((s) => s.id === resolved);
  if (!found?.profile) return DEFAULT_CUSTOM_PROFILE;
  return {
    renderType: found.renderType || "3d",
    buddyName: found.profile.buddyName || "桌面小跟班",
    defaultKeyboardMode: found.profile.defaultKeyboardMode || "always",
    defaultBuddyStyle: found.profile.defaultBuddyStyle || "auto",
    capabilities: { ...DEFAULT_CUSTOM_PROFILE.capabilities, ...(found.profile.capabilities || {}) },
  };
}

/** 把任意持久化/外部传入的皮肤 ID 解析为现役内置 ID（未知 ID 原样返回，交由调用方回退）。 */
export function resolveSkinId(id) {
  const raw = typeof id === "string" ? id.trim() : "";
  return LEGACY_SKIN_ALIASES[raw] || raw;
}
