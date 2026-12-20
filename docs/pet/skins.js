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
    live3d: "capybara",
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
    live3d: "naiwa",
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
    live3d: "dimo",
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
    live3d: "usagi",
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
    live3d: "hellokitty",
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
    live3d: "rilakkuma",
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
    live3d: "cat",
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
    tag: "小黑 · 黑猫桌宠",
    live3d: "xiaohei2d",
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

/** 把任意持久化/外部传入的皮肤 ID 解析为现役内置 ID（未知 ID 原样返回，交由调用方回退）。 */
export function resolveSkinId(id) {
  const raw = typeof id === "string" ? id.trim() : "";
  return LEGACY_SKIN_ALIASES[raw] || raw;
}
