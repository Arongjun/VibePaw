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

// Hotspots in the 64px review space. These offsets allow for a companion
// on either side of the point, including the elevated pen and hanging pin.
// Keep one immutable registration across all eight frames / DPI scales.
const standard = {
  normal: [8, 9], help: [6, 13], working: [6, 13], busy: [32, 32],
  precision: [19, 28], text: [22, 32], handwriting: [5, 12],
  unavailable: [19, 29], vertical: [15, 26], horizontal: [32, 43],
  diagonal1: [18, 34], diagonal2: [18, 30], move: [19, 29],
  alternate: [16, 11], link: [15, 11], pin: [6, 13], person: [6, 13],
};
const winter = {
  busy: [22, 29], handwriting: [13, 39], horizontal: [21, 24], move: [43, 26],
};
function hotspots(overrides = {}) {
  return Object.fromEntries(CURSOR_STATES.map(({ id }) => {
    const [x, y] = overrides[id] || standard[id];
    return [id, { hotX: x * 2, hotY: y * 2 }];
  }));
}

export const CURSOR_PACKS = [
  {
    id: "capybara",
    name: "水豚噜噜",
    petSkin: "capybara",
    petEmoji: "🍊",
    title: "水豚噜噜动态鼠标指针",
    subtitle: "蜜橘切瓣 × 温泉水豚 · 17 种状态",
    tagline: "水豚噜噜 橘系改造交互动态鼠标指针",
    brandTitle: "LULU",
    brandSub: "CAPYBARA",
    testHint: "移动、点击或拖选文字，体验区内可见互动特效；系统光标使用原生循环动画。",
    textSample: "拖选这段文字，看看噜噜的反应",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#FF8A1E",
    cream: "#FFF9E2",
    ink: "#4A2610",
    hotspots: hotspots({ normal: [6, 9] }),
  },
  {
    id: "rilakkuma",
    name: "轻松熊",
    petSkin: "rilakkuma",
    petEmoji: "🐻",
    title: "轻松熊动态鼠标指针",
    subtitle: "蜂蜜松饼 × 暖棕小熊 · 17 种状态",
    tagline: "轻松熊 懒萌治愈动态鼠标指针",
    brandTitle: "RILAKKUMA",
    brandSub: "HONEY CAFE",
    testHint: "移动、点击或拖选文字，体验区内可见互动特效；系统光标使用原生循环动画。",
    textSample: "拖选这段文字，看看轻松熊的反应",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#C6831A",
    cream: "#FFF7E4",
    ink: "#4E2E18",
    hotspots: hotspots(),
  },
  {
    id: "hellokitty",
    name: "Hello Kitty",
    petSkin: "hellokitty",
    petEmoji: "🎀",
    title: "Hello Kitty 动态鼠标指针",
    subtitle: "珍珠星杖 × 樱花蝴蝶结 · 17 种状态",
    tagline: "Hello Kitty 可爱灵动动态鼠标指针",
    brandTitle: "KITTY WHITE",
    brandSub: "HELLO KITTY",
    testHint: "移动、点击或拖选文字，体验区内可见互动特效；系统光标使用原生循环动画。",
    textSample: "拖选这段文字，看看Kitty的反应",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#F23B5B",
    cream: "#FFF3F7",
    ink: "#2D1C22",
    hotspots: hotspots(winter),
  },
  {
    id: "usagi",
    name: "乌萨奇",
    petSkin: "usagi",
    petEmoji: "🐰",
    title: "乌萨奇动态鼠标指针",
    subtitle: "兔耳流星 × 焦糖布丁 · 17 种状态",
    tagline: "YAHA! 会动的乌萨奇动态鼠标指针",
    brandTitle: "YAHA!",
    brandSub: "USAGI",
    testHint: "移动、点击或拖选文字，体验区内可见互动特效；系统光标使用原生循环动画。",
    textSample: "拖选这段文字，看看乌萨奇的反应",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#f4a498",
    cream: "#fff2c6",
    ink: "#4a2c1d",
    hotspots: hotspots(),
  },
  {
    id: "naiwa",
    name: "圣诞奶蛙",
    petSkin: "naiwa",
    petEmoji: "🎅",
    title: "圣诞奶蛙动态鼠标指针",
    subtitle: "红白拐杖 × 暖冬礼袋 · 17 种状态",
    tagline: "圣诞奶蛙 暖冬礼物袋动态鼠标指针",
    brandTitle: "NAIWA",
    brandSub: "SANTA NAIWA",
    testHint: "移动、点击或拖选文字，体验区内可见互动特效；系统光标使用原生循环动画。",
    textSample: "拖选这段文字，看看奶蛙的反应",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#C83E32",
    cream: "#FFF6E8",
    ink: "#4A2A18",
    hotspots: hotspots(winter),
  },
  {
    id: "dimo",
    name: "迪莫",
    petSkin: "dimo",
    petEmoji: "🌟",
    title: "迪莫动态鼠标指针",
    subtitle: "星光法杖 × 蓝金小斗篷 · 17 种状态",
    tagline: "迪莫 光系星芒动态鼠标指针",
    brandTitle: "DIMO",
    brandSub: "STARLIGHT",
    testHint: "移动、点击或拖选文字，体验区内可见互动特效；系统光标使用原生循环动画。",
    textSample: "拖选这段文字，看看迪莫的反应",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#295DAF",
    cream: "#EAF2FF",
    ink: "#203660",
    hotspots: hotspots({ normal: [6, 9] }),
  },
  {
    id: "xiaohei",
    name: "小黑",
    petSkin: "cat",
    petSkins: ["cat", "xiaohei2d"],
    petEmoji: "🐈‍⬛",
    title: "小黑动态鼠标指针",
    subtitle: "月牙星铃 × 白袜黑猫（2D / 3D 小黑通用）· 17 种状态",
    tagline: "小黑 月光巡游动态鼠标指针（2D / 3D 小黑共享）",
    brandTitle: "XIAOHEI",
    brandSub: "MOON WALK",
    testHint: "移动、点击或拖选文字，体验区内可见互动特效；系统光标使用原生循环动画。",
    textSample: "拖选这段文字，看看小黑的反应",
    frameCount: 8,
    frameDurationMs: 135,
    accent: "#49576D",
    cream: "#EAEFF6",
    ink: "#212432",
    hotspots: hotspots({ diagonal2: [39, 32], pin: [20, 48] }),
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
  return CURSOR_PACKS.find((p) => p.id === packId);
}

/** 按当前桌宠皮肤 ID 解析对应的动态鼠标指针套装（2D 小黑复用 3D 小黑的 xiaohei 套装）。 */
export function getPackForPetSkin(skinId) {
  const key = String(skinId || "").trim().toLowerCase();
  if (!key) return null;
  return (
    CURSOR_PACKS.find(
      (p) => p.petSkin === key || (Array.isArray(p.petSkins) && p.petSkins.includes(key)),
    ) || null
  );
}
