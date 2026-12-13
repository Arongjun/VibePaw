// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Cursor theme pack registry & metadata for VibePaw Mouse Beautification.
 * Extensible architecture: each pack binds to its own lazy 2D renderer & 3D keyboard pet skin.
 */

export const CURSOR_SIZE_RANGE = {
  min: 32,
  max: 112,
  step: 4,
  defaultPx: 64,
};

export const CURSOR_SIZES = [
  { id: "xs", label: "超小", px: 36, desc: "紧凑精致 · 36px" },
  { id: "sm", label: "小号", px: 48, desc: "轻巧顺手 · 48px" },
  { id: "md", label: "中号", px: 64, desc: "均衡推荐 · 64px" },
  { id: "lg", label: "大号", px: 84, desc: "高辨识度 · 84px" },
];

/**
 * The 17 standard animated cursor states (Windows 17 slots + macOS full CGS mapping).
 * Hotspot coordinates are defined in virtual 128×128 space and scaled to the active pixel size.
 */
export const CURSOR_STATES = [
  { id: "normal",      num: "01", zh: "普通选择", en: "Normal",      winKey: "Arrow",       hotX: 8,  hotY: 6,  cssCursor: "default" },
  { id: "help",        num: "02", zh: "帮助选择", en: "Help",        winKey: "Help",        hotX: 8,  hotY: 6,  cssCursor: "help" },
  { id: "working",     num: "03", zh: "后台工作", en: "Working",     winKey: "AppStarting", hotX: 8,  hotY: 6,  cssCursor: "progress" },
  { id: "busy",        num: "04", zh: "忙碌",     en: "Busy",        winKey: "Wait",        hotX: 24, hotY: 24, cssCursor: "wait" },
  { id: "precision",   num: "05", zh: "精确选择", en: "Precision",   winKey: "Crosshair",   hotX: 24, hotY: 24, cssCursor: "crosshair" },
  { id: "text",        num: "06", zh: "文本选择", en: "Text",        winKey: "IBeam",       hotX: 22, hotY: 24, cssCursor: "text" },
  { id: "handwriting", num: "07", zh: "手写",     en: "HandWriting", winKey: "NWPen",       hotX: 8,  hotY: 6,  cssCursor: "default" },
  { id: "unavailable", num: "08", zh: "不可用",   en: "Unavailable", winKey: "No",          hotX: 22, hotY: 22, cssCursor: "not-allowed" },
  { id: "vertical",    num: "09", zh: "垂直调整", en: "Vertical",    winKey: "SizeNS",      hotX: 20, hotY: 24, cssCursor: "ns-resize" },
  { id: "horizontal",  num: "10", zh: "水平调整", en: "Horizontal",  winKey: "SizeWE",      hotX: 24, hotY: 20, cssCursor: "ew-resize" },
  { id: "diagonal1",   num: "11", zh: "对角调整 1", en: "Diagonal1", winKey: "SizeNWSE",    hotX: 24, hotY: 24, cssCursor: "nwse-resize" },
  { id: "diagonal2",   num: "12", zh: "对角调整 2", en: "Diagonal2", winKey: "SizeNESW",    hotX: 24, hotY: 24, cssCursor: "nesw-resize" },
  { id: "move",        num: "13", zh: "移动",     en: "Move",        winKey: "SizeAll",     hotX: 24, hotY: 24, cssCursor: "move" },
  { id: "alternate",   num: "14", zh: "候选选择", en: "Alternate",   winKey: "UpArrow",     hotX: 18, hotY: 6,  cssCursor: "n-resize" },
  { id: "link",        num: "15", zh: "链接选择", en: "Link",        winKey: "Hand",        hotX: 8,  hotY: 6,  cssCursor: "pointer" },
  { id: "pin",         num: "16", zh: "位置选择", en: "Pin",         winKey: "Pin",         hotX: 8,  hotY: 6,  cssCursor: "zoom-in" },
  { id: "person",      num: "17", zh: "人员选择", en: "Person",      winKey: "Person",      hotX: 8,  hotY: 6,  cssCursor: "alias" },
];

import { INTEGRATED_HOTSPOTS } from "./cursor-kit.js";

export const CURSOR_PACKS = [
  {
    id: "capybara",
    name: "水豚噜噜",
    petSkin: "capybara",
    petEmoji: "🍊",
    title: "水豚噜噜动态鼠标指针",
    subtitle: "柑橘薄荷果冻指针 × 温泉稳重风 · 17 种互动动态",
    tagline: "水豚噜噜 橘系改造交互动态鼠标指针",
    brandTitle: "LULU",
    brandSub: "CAPYBARA",
    testHint: "应用后把鼠标滑过下方元素，看淡定水豚噜噜与柑橘薄荷光标的疗愈互动！",
    textSample: "文本选择 (Text) · 划过看水豚噜噜敲着小电脑扫描文本",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#FF8A1E",
    cream: "#FFF9E2",
    ink: "#4A2610",
    hotspots: {
      ...INTEGRATED_HOTSPOTS,
      horizontal: { hotX: 64, hotY: 86 },
    },
  },
  {
    id: "rilakkuma",
    name: "轻松熊",
    petSkin: "rilakkuma",
    petEmoji: "🐻",
    title: "轻松熊动态鼠标指针",
    subtitle: "蜂蜜咖啡馆 × 熊掌松饼搭档风 · 17 种懒萌动态",
    tagline: "轻松熊 懒萌治愈动态鼠标指针",
    brandTitle: "RILAKKUMA",
    brandSub: "HONEY CAFE",
    testHint: "应用后把鼠标滑过下方元素，看轻松熊和小黄鸡伴着蜂蜜咖啡指针慵懒卖萌！",
    textSample: "文本选择 (Text) · 划过看小黄鸡与轻松熊陪伴蜂蜜搅拌棒光标",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#C6831A",
    cream: "#FFF7E4",
    ink: "#4E2E18",
    hotspots: {
      ...INTEGRATED_HOTSPOTS,
      horizontal: { hotX: 64, hotY: 86 },
      alternate: { hotX: 42, hotY: 14 },
    },
  },
  {
    id: "hellokitty",
    name: "Hello Kitty",
    petSkin: "hellokitty",
    petEmoji: "🎀",
    title: "Hello Kitty 动态鼠标指针",
    subtitle: "樱花蝴蝶结 × 糖果魔杖优雅风 · 17 种灵动互动",
    tagline: "Hello Kitty 可爱灵动动态鼠标指针",
    brandTitle: "KITTY WHITE",
    brandSub: "HELLO KITTY",
    testHint: "应用后把鼠标滑过下方元素，看 Hello Kitty 带着泰迪小熊玩转蝴蝶结魔法指针！",
    textSample: "文本选择 (Text) · 划过看 Kitty 从樱花珍珠魔杖后探头躲猫猫",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#F23B5B",
    cream: "#FFF3F7",
    ink: "#2D1C22",
    hotspots: {
      ...INTEGRATED_HOTSPOTS,
      horizontal: { hotX: 64, hotY: 96 },
      alternate: { hotX: 34, hotY: 14 },
    },
  },
  {
    id: "usagi",
    name: "乌萨奇",
    petSkin: "usagi",
    petEmoji: "🐰",
    title: "乌萨奇动态鼠标指针",
    subtitle: "YAHA! 魔法讨伐棒 × 魔性漫画涂鸦风 · 17 种搞怪互动",
    tagline: "YAHA! 会动的乌萨奇动态鼠标指针",
    brandTitle: "YAHA!",
    brandSub: "USAGI",
    testHint: "应用后把鼠标滑过下方元素，看乌萨奇挥舞漫画讨伐棒 YAHA 疯狂暴走！",
    textSample: "文本选择 (Text) · 划过看乌萨奇抱着天蓝书在讨伐棒旁狂读",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#f4a498",
    cream: "#fff2c6",
    ink: "#4a2c1d",
    hotspots: {
      ...INTEGRATED_HOTSPOTS,
      horizontal: { hotX: 46, hotY: 62 },
      alternate: { hotX: 34, hotY: 14 },
    },
  },
  {
    id: "naiwa",
    name: "圣诞奶蛙",
    petSkin: "naiwa",
    petEmoji: "🎅",
    title: "圣诞奶蛙动态鼠标指针",
    subtitle: "暖冬红绒圣诞帽 × 礼物袋手账风 · 17 种淡定互动",
    tagline: "圣诞奶蛙 暖冬礼物袋动态鼠标指针",
    brandTitle: "NAIWA",
    brandSub: "SANTA NAIWA",
    testHint: "应用后把鼠标滑过下方元素，看淡定瞟人的圣诞奶蛙晃着小绒球、攥紧红礼物袋陪你点点点！",
    textSample: "文本选择 (Text) · 划过看圣诞奶蛙捧着心愿清单，I 形光标戴上迷你圣诞帽",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#C83E32",
    cream: "#FFF6E8",
    ink: "#4A2A18",
    hotspots: {
      ...INTEGRATED_HOTSPOTS,
      horizontal: { hotX: 64, hotY: 98 },
    },
  },
];

export function clampCursorPx(px) {
  const n = Number(px);
  if (!Number.isFinite(n)) return CURSOR_SIZE_RANGE.defaultPx;
  const clamped = Math.max(CURSOR_SIZE_RANGE.min, Math.min(CURSOR_SIZE_RANGE.max, n));
  return Math.round(clamped / 2) * 2;
}

export function getSizeById(sizeId) {
  return CURSOR_SIZES.find((s) => s.id === sizeId) || CURSOR_SIZES.find((s) => s.id === "md") || CURSOR_SIZES[0];
}

export function resolveCursorSize(sizeIdOrPx) {
  if (typeof sizeIdOrPx === "number" && Number.isFinite(sizeIdOrPx)) {
    const px = clampCursorPx(sizeIdOrPx);
    const preset = CURSOR_SIZES.find((s) => s.px === px);
    if (preset) return preset;
    return { id: "custom", label: "自定义", px, desc: `自定义 · ${px}px` };
  }
  if (typeof sizeIdOrPx === "string") {
    const asNum = Number(sizeIdOrPx);
    if (sizeIdOrPx.trim() !== "" && Number.isFinite(asNum)) {
      return resolveCursorSize(asNum);
    }
    return getSizeById(sizeIdOrPx);
  }
  return getSizeById("md");
}

export function getPackById(packId) {
  return CURSOR_PACKS.find((p) => p.id === packId) || CURSOR_PACKS[0];
}
