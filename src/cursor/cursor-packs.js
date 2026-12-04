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

export const CURSOR_PACKS = [
  {
    id: "capybara",
    name: "水豚噜噜",
    petSkin: "capybara",
    petEmoji: "🍊",
    title: "水豚噜噜动态鼠标指针",
    subtitle: "头顶小橘子 × 改造交互光标 · 17 种情绪稳定动态",
    tagline: "水豚噜噜 橘系改造交互动态鼠标指针",
    brandTitle: "LULU",
    brandSub: "CAPYBARA",
    testHint: "应用后把鼠标滑过下方元素，看水豚噜噜骑在光标上切换各种萌态！",
    textSample: "文本选择 (Text) · 划过看水豚噜噜淡定看字",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#FF8A1E",
    cream: "#FFF9E2",
    ink: "#4A2610",
    hotspots: {
      normal: { hotX: 10, hotY: 8 },
      help: { hotX: 10, hotY: 8 },
      working: { hotX: 10, hotY: 8 },
      busy: { hotX: 64, hotY: 64 },
      precision: { hotX: 34, hotY: 34 },
      text: { hotX: 28, hotY: 58 },
      handwriting: { hotX: 10, hotY: 10 },
      unavailable: { hotX: 36, hotY: 36 },
      vertical: { hotX: 26, hotY: 62 },
      horizontal: { hotX: 64, hotY: 28 },
      diagonal1: { hotX: 36, hotY: 36 },
      diagonal2: { hotX: 36, hotY: 36 },
      move: { hotX: 34, hotY: 34 },
      alternate: { hotX: 64, hotY: 14 },
      link: { hotX: 30, hotY: 12 },
      pin: { hotX: 10, hotY: 8 },
      person: { hotX: 10, hotY: 8 },
    },
  },
  {
    id: "rilakkuma",
    name: "轻松熊",
    petSkin: "rilakkuma",
    petEmoji: "🐻",
    title: "轻松熊动态鼠标指针",
    subtitle: "焦糖蜂蜜棕 × 明黄内耳 × 奶油肚皮 · 17 种动态故事动作",
    tagline: "轻松熊 懒萌治愈动态鼠标指针",
    brandTitle: "RILAKKUMA",
    brandSub: "HONEY CAFE",
    testHint: "应用后把鼠标滑过下方元素，立刻体验轻松熊切换各种懒萌动作！",
    textSample: "文本选择 (Text) · 划过看轻松熊敲蜂蜜电脑",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#C6831A",
    cream: "#FFF7E4",
    ink: "#4E2E18",
  },
  {
    id: "hellokitty",
    name: "Hello Kitty",
    petSkin: "hellokitty",
    petEmoji: "🎀",
    title: "Hello Kitty 动态鼠标指针",
    subtitle: "经典蓝背带 × 樱花粉指针 · 17 种动态故事动作",
    tagline: "Hello Kitty 可爱灵动动态鼠标指针",
    brandTitle: "KITTY WHITE",
    brandSub: "HELLO KITTY",
    testHint: "应用后把鼠标滑过下方元素，立刻体验 Hello Kitty 切换各种可爱动作！",
    textSample: "文本选择 (Text) · 划过看 Kitty 敲奶粉电脑",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#F23B5B",
    cream: "#FFF3F7",
    ink: "#2D1C22",
  },
  {
    id: "usagi",
    name: "乌萨奇",
    petSkin: "usagi",
    petEmoji: "🐰",
    title: "乌萨奇动态鼠标指针",
    subtitle: "奶黄 × 蜜桃粉 · 17 种独立动态动作",
    tagline: "YAHA! 会动的乌萨奇动态鼠标指针",
    brandTitle: "YAHA!",
    brandSub: "USAGI",
    testHint: "应用后把鼠标滑过下方元素，立刻体验乌萨奇切换各种动作！",
    textSample: "文本选择 (Text) · 划过看乌萨奇看书",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#f4a498",
    cream: "#fff2c6",
    ink: "#4a2c1d",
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
