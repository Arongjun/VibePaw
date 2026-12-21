// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 角色自适应暖感手账纸面 UI 主题引擎（纯函数、零外部依赖）。
 *
 * 设计约束：
 * 1. 每只内置角色与工坊自创角色均映射一套高可读性浅色手账纸面（纸面明度 >= 93%，拒绝沉重黑块与刺眼荧光色）；
 * 2. 严格满足 WCAG 2.1 对比度门禁：
 *    - 主墨色在纸面与 HUD 底色上对比度 >= 7.0 (AAA)
 *    - 次墨色在纸面与 HUD 底色上对比度 >= 4.5 (AA)
 *    - 主强调按钮白字 (#ffffff) 在 --vp-accent-strong 上对比度 >= 4.5 (AA)
 *    - 胶囊徽章文字在 --vp-hud-badge-bg 上对比度 >= 4.5 (AA)
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function normalizeHex(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(s)) {
    return (
      "#" +
      s
        .split("")
        .map((c) => c + c)
        .join("")
        .toUpperCase()
    );
  }
  if (/^[0-9a-fA-F]{6}$/.test(s)) {
    return "#" + s.toUpperCase();
  }
  return null;
}

export function hexToRgb(hex) {
  const clean = normalizeHex(hex);
  if (!clean) return null;
  return {
    r: parseInt(clean.slice(1, 3), 16),
    g: parseInt(clean.slice(3, 5), 16),
    b: parseInt(clean.slice(5, 7), 16),
  };
}

export function rgbToHex(r, g, b) {
  const toHex = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0").toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hexToHsl(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return { h: (h + 360) % 360, s: s * 100, l: l * 100 };
}

export function hslToHex(h, s, l) {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

export function relativeLuminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const chan = [rgb.r, rgb.g, rgb.b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}

export function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function rgba(hex, alpha) {
  const rgb = hexToRgb(hex);
  if (!rgb) return `rgba(61, 40, 24, ${alpha})`;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

function rgbTriplet(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return "61, 40, 24";
  return `${rgb.r}, ${rgb.g}, ${rgb.b}`;
}

function ensureContrastDark(h, s, startL, bgHexList, minRatio) {
  let l = clamp(startL, 12, 65);
  let candidate = hslToHex(h, s, l);
  for (let i = 0; i < 60; i++) {
    const worst = Math.min(...bgHexList.map((bg) => contrastRatio(candidate, bg)));
    if (worst >= minRatio) return candidate;
    l = Math.max(8, l - 1.2);
    candidate = hslToHex(h, clamp(s + 1, 0, 78), l);
  }
  return candidate;
}

function buildThemeRecord({
  id,
  name,
  paper,
  paperBottom,
  paperElev,
  paperSoft,
  borderBase,
  ink,
  ink2,
  inkMuted,
  accent,
  accentStrong,
  accentStrongHover,
  accentSoft,
  hudBg,
  hudBgBottom,
  hudBadgeBg,
  hudBadgeInk,
  dot,
  featuredABg,
  featuredAHover,
  featuredABorder,
  featuredAInk,
  featuredBBg,
  featuredBHover,
  featuredBBorder,
  featuredBInk,
}) {
  const shadowRgb = rgbTriplet(ink);
  const vars = Object.freeze({
    "--vp-paper": paper,
    "--vp-paper-bottom": paperBottom,
    "--vp-paper-elev": paperElev,
    "--vp-paper-soft": paperSoft,
    "--vp-border": rgba(borderBase, 0.24),
    "--vp-border-strong": rgba(borderBase, 0.42),
    "--vp-divider": rgba(borderBase, 0.16),
    "--vp-ink": ink,
    "--vp-ink-2": ink2,
    "--vp-ink-muted": inkMuted,
    "--vp-accent": accent,
    "--vp-accent-strong": accentStrong,
    "--vp-accent-strong-hover": accentStrongHover,
    "--vp-accent-soft": accentSoft,
    "--vp-accent-soft-hover": rgba(accent, 0.16),
    "--vp-accent-border": rgba(accentStrong, 0.30),
    "--vp-hud-bg": hudBg,
    "--vp-hud-bg-grad": `linear-gradient(180deg, ${rgba(paperElev, 0.97)} 0%, ${rgba(hudBgBottom, 0.95)} 100%)`,
    "--vp-hud-bg-hover": `linear-gradient(180deg, ${rgba(paperElev, 0.99)} 0%, ${rgba(hudBg, 0.98)} 100%)`,
    "--vp-hud-border": rgba(borderBase, 0.38),
    "--vp-hud-border-hover": rgba(borderBase, 0.56),
    "--vp-hud-badge-bg": hudBadgeBg,
    "--vp-hud-badge-border": rgba(accentStrong, 0.26),
    "--vp-hud-badge-ink": hudBadgeInk,
    "--vp-dot": dot,
    "--vp-shadow-rgb": shadowRgb,
    "--vp-featured-a-bg": featuredABg,
    "--vp-featured-a-hover": featuredAHover,
    "--vp-featured-a-border": featuredABorder,
    "--vp-featured-a-ink": featuredAInk,
    "--vp-featured-b-bg": featuredBBg,
    "--vp-featured-b-hover": featuredBHover,
    "--vp-featured-b-border": featuredBBorder,
    "--vp-featured-b-ink": featuredBInk,
  });

  return Object.freeze({
    id,
    name,
    paper,
    paperBottom,
    paperElev,
    paperSoft,
    ink,
    ink2,
    inkMuted,
    accent,
    accentStrong,
    accentSoft,
    hudBg,
    hudBadgeBg,
    hudBadgeInk,
    dot,
    vars,
  });
}

/**
 * 全部内置桌宠专属浅色手账纸面配色方案。
 */
export const BUILT_IN_PET_THEMES = Object.freeze({
  capybara: buildThemeRecord({
    id: "capybara",
    name: "水豚噜噜 · 暖橘奶油纸",
    paper: "#FCF7EE",
    paperBottom: "#F5EBDC",
    paperElev: "#FFFDF9",
    paperSoft: "#F3E9DA",
    borderBase: "#9A6B40",
    ink: "#3D2818",
    ink2: "#573C26",
    inkMuted: "#6B4D35",
    accent: "#D96A26",
    accentStrong: "#B54E12",
    accentStrongHover: "#9F430E",
    accentSoft: "#FFF0DF",
    hudBg: "#FCF6EC",
    hudBgBottom: "#F7ECD9",
    hudBadgeBg: "#FFF0DF",
    hudBadgeInk: "#A24610",
    dot: "#D96A26",
    featuredABg: "rgba(217, 106, 38, 0.095)",
    featuredAHover: "rgba(217, 106, 38, 0.155)",
    featuredABorder: "rgba(181, 78, 18, 0.24)",
    featuredAInk: "#9D420F",
    featuredBBg: "rgba(196, 126, 32, 0.105)",
    featuredBHover: "rgba(196, 126, 32, 0.165)",
    featuredBBorder: "rgba(164, 98, 18, 0.25)",
    featuredBInk: "#884E0E",
  }),

  cat: buildThemeRecord({
    id: "cat",
    name: "小黑 · 象牙珍珠纸",
    paper: "#F7F6F4",
    paperBottom: "#EEEDE9",
    paperElev: "#FCFBF9",
    paperSoft: "#ECEAE6",
    borderBase: "#686674",
    ink: "#27272E",
    ink2: "#3E3D48",
    inkMuted: "#575663",
    accent: "#B8792A",
    accentStrong: "#8A5816",
    accentStrongHover: "#754A11",
    accentSoft: "#F4ECE0",
    hudBg: "#F8F7F4",
    hudBgBottom: "#F0EEEA",
    hudBadgeBg: "#ECEAF2",
    hudBadgeInk: "#3F3D54",
    dot: "#B8792A",
    featuredABg: "rgba(92, 90, 122, 0.09)",
    featuredAHover: "rgba(92, 90, 122, 0.15)",
    featuredABorder: "rgba(74, 72, 104, 0.22)",
    featuredAInk: "#403E59",
    featuredBBg: "rgba(184, 121, 42, 0.105)",
    featuredBHover: "rgba(184, 121, 42, 0.165)",
    featuredBBorder: "rgba(138, 88, 22, 0.25)",
    featuredBInk: "#825214",
  }),

  xiaohei2d: buildThemeRecord({
    id: "xiaohei2d",
    name: "小黑 · 2D 瓷白竹青纸",
    paper: "#F7FAF7",
    paperBottom: "#EDF4EE",
    paperElev: "#FDFEFD",
    paperSoft: "#E9F2EC",
    borderBase: "#4C7D64",
    ink: "#1E2B24",
    ink2: "#33473C",
    inkMuted: "#486053",
    accent: "#2D8A62",
    accentStrong: "#1E6B4A",
    accentStrongHover: "#17543A",
    accentSoft: "#E4F4EB",
    hudBg: "#F7FBF8",
    hudBgBottom: "#EBF5EE",
    hudBadgeBg: "#E3F4EA",
    hudBadgeInk: "#19563B",
    dot: "#2E8F64",
    featuredABg: "rgba(45, 138, 98, 0.10)",
    featuredAHover: "rgba(45, 138, 98, 0.16)",
    featuredABorder: "rgba(30, 107, 74, 0.24)",
    featuredAInk: "#19563B",
    featuredBBg: "rgba(184, 138, 44, 0.10)",
    featuredBHover: "rgba(184, 138, 44, 0.16)",
    featuredBBorder: "rgba(146, 104, 24, 0.24)",
    featuredBInk: "#765012",
  }),

  dimo: buildThemeRecord({
    id: "dimo",
    name: "迪莫 · 云空澄蓝纸",
    paper: "#F4F8FD",
    paperBottom: "#E9F1FA",
    paperElev: "#FAFDFE",
    paperSoft: "#E7F0FA",
    borderBase: "#547DA8",
    ink: "#1E324A",
    ink2: "#324A66",
    inkMuted: "#47607E",
    accent: "#3B7CC4",
    accentStrong: "#2861A3",
    accentStrongHover: "#20518B",
    accentSoft: "#E4F0FC",
    hudBg: "#F3F8FD",
    hudBgBottom: "#E7F1FC",
    hudBadgeBg: "#E4F0FC",
    hudBadgeInk: "#235794",
    dot: "#3B7CC4",
    featuredABg: "rgba(59, 124, 196, 0.095)",
    featuredAHover: "rgba(59, 124, 196, 0.155)",
    featuredABorder: "rgba(40, 97, 163, 0.24)",
    featuredAInk: "#245896",
    featuredBBg: "rgba(188, 134, 34, 0.10)",
    featuredBHover: "rgba(188, 134, 34, 0.16)",
    featuredBBorder: "rgba(154, 104, 18, 0.24)",
    featuredBInk: "#85570F",
  }),

  naiwa: buildThemeRecord({
    id: "naiwa",
    name: "圣诞奶蛙 · 暖奶油红绒纸",
    paper: "#FDF7EF",
    paperBottom: "#F6ECE0",
    paperElev: "#FFFDFA",
    paperSoft: "#F5E5DC",
    borderBase: "#9C6158",
    ink: "#3B2722",
    ink2: "#553B34",
    inkMuted: "#6E544B",
    accent: "#B23A36",
    accentStrong: "#992E2B",
    accentStrongHover: "#822522",
    accentSoft: "#FAECE6",
    hudBg: "#FDF7EF",
    hudBgBottom: "#F7EDE0",
    hudBadgeBg: "#FAECE6",
    hudBadgeInk: "#8F2A27",
    dot: "#B23A36",
    featuredABg: "rgba(178, 58, 54, 0.088)",
    featuredAHover: "rgba(178, 58, 54, 0.148)",
    featuredABorder: "rgba(153, 46, 43, 0.24)",
    featuredAInk: "#8F2A27",
    featuredBBg: "rgba(216, 174, 98, 0.16)",
    featuredBHover: "rgba(216, 174, 98, 0.24)",
    featuredBBorder: "rgba(164, 120, 48, 0.28)",
    featuredBInk: "#764E1E",
  }),

  usagi: buildThemeRecord({
    id: "usagi",
    name: "乌萨奇 · 蜜糖黄油纸",
    paper: "#FDF9EC",
    paperBottom: "#F6EED6",
    paperElev: "#FFFDFA",
    paperSoft: "#F5ECD4",
    borderBase: "#A17A42",
    ink: "#3E2B16",
    ink2: "#573E23",
    inkMuted: "#6D5233",
    accent: "#C97E1D",
    accentStrong: "#95580B",
    accentStrongHover: "#7F4A08",
    accentSoft: "#FBF0D2",
    hudBg: "#FCF8EA",
    hudBgBottom: "#F6ECD1",
    hudBadgeBg: "#FBF0D2",
    hudBadgeInk: "#8A500A",
    dot: "#C97E1D",
    featuredABg: "rgba(216, 108, 98, 0.10)",
    featuredAHover: "rgba(216, 108, 98, 0.16)",
    featuredABorder: "rgba(176, 74, 66, 0.24)",
    featuredAInk: "#9E3E37",
    featuredBBg: "rgba(201, 126, 29, 0.105)",
    featuredBHover: "rgba(201, 126, 29, 0.165)",
    featuredBBorder: "rgba(149, 88, 11, 0.24)",
    featuredBInk: "#8B510A",
  }),

  hellokitty: buildThemeRecord({
    id: "hellokitty",
    name: "Hello Kitty · 樱莓奶油纸",
    paper: "#FDF5F7",
    paperBottom: "#F6E7EC",
    paperElev: "#FFFBFC",
    paperSoft: "#F6E7EC",
    borderBase: "#A66376",
    ink: "#421F2A",
    ink2: "#5D3140",
    inkMuted: "#734453",
    accent: "#C93252",
    accentStrong: "#B22443",
    accentStrongHover: "#991D38",
    accentSoft: "#FCE7EE",
    hudBg: "#FDF4F7",
    hudBgBottom: "#F8E7ED",
    hudBadgeBg: "#FCE7EE",
    hudBadgeInk: "#A11E3B",
    dot: "#C93252",
    featuredABg: "rgba(201, 50, 82, 0.095)",
    featuredAHover: "rgba(201, 50, 82, 0.155)",
    featuredABorder: "rgba(178, 36, 67, 0.24)",
    featuredAInk: "#9E1F3B",
    featuredBBg: "rgba(196, 104, 52, 0.095)",
    featuredBHover: "rgba(196, 104, 52, 0.155)",
    featuredBBorder: "rgba(162, 78, 32, 0.24)",
    featuredBInk: "#934418",
  }),

  rilakkuma: buildThemeRecord({
    id: "rilakkuma",
    name: "轻松熊 · 焦糖饼干纸",
    paper: "#FBF6ED",
    paperBottom: "#F2E7D5",
    paperElev: "#FFFDF9",
    paperSoft: "#F1E6D4",
    borderBase: "#967044",
    ink: "#3B2614",
    ink2: "#543A22",
    inkMuted: "#6A4D33",
    accent: "#A96818",
    accentStrong: "#8A520D",
    accentStrongHover: "#75450A",
    accentSoft: "#F6E9CE",
    hudBg: "#FBF5EB",
    hudBgBottom: "#F3E7D2",
    hudBadgeBg: "#F6E9CE",
    hudBadgeInk: "#7E4A0B",
    dot: "#A96818",
    featuredABg: "rgba(176, 98, 42, 0.095)",
    featuredAHover: "rgba(176, 98, 42, 0.155)",
    featuredABorder: "rgba(142, 74, 24, 0.24)",
    featuredAInk: "#894816",
    featuredBBg: "rgba(169, 104, 24, 0.105)",
    featuredBHover: "rgba(169, 104, 24, 0.165)",
    featuredBBorder: "rgba(138, 82, 13, 0.25)",
    featuredBInk: "#7E4A0B",
  }),
});

export const BUILT_IN_PET_IDS = Object.freeze(Object.keys(BUILT_IN_PET_THEMES));

const PET_ID_ALIASES = Object.freeze({
  black: "cat",
  kitty: "hellokitty",
  doll: "naiwa",
  hoodie: "naiwa",
  santa: "naiwa",
  santa_naiwa: "naiwa",
  dimoo: "dimo",
  lulu: "capybara",
});

function pickSeedHex(customBlueprint) {
  if (!customBlueprint) return null;
  if (typeof customBlueprint === "string") return normalizeHex(customBlueprint);
  const candidates = [
    customBlueprint?.colors?.accent,
    customBlueprint?.accent,
    customBlueprint?.colors?.primary,
    customBlueprint?.primary,
    customBlueprint?.color,
    customBlueprint?.colors?.cheek,
  ]
    .map(normalizeHex)
    .filter(Boolean);
  if (!candidates.length) return null;

  // Prefer the most chromatic candidate so pure black/white primary fur still picks a vivid accent
  let best = candidates[0];
  let bestScore = -1;
  for (const hex of candidates) {
    const hsl = hexToHsl(hex);
    if (!hsl) continue;
    const chroma = hsl.s * (1 - Math.abs(2 * (hsl.l / 100) - 1));
    if (chroma > bestScore) {
      bestScore = chroma;
      best = hex;
    }
  }
  return best;
}

/**
 * 为 3D 创意工坊自创角色自动派生协调的高可读浅色手账纸面主题。
 * 任何极端输入（#000000 / #FFFFFF / #FFFF00 / #00FF00 / 非法字符串）均可保证：
 * - 纸面明度 >= 94%
 * - 主墨色对比度 >= 7.0 (AAA)
 * - 次墨色对比度 >= 4.5 (AA)
 * - 白字按钮对比度 >= 4.5 (AA)
 */
export function deriveCustomPetTheme(customBlueprint) {
  const seedHex = pickSeedHex(customBlueprint);
  const hsl = seedHex ? hexToHsl(seedHex) : null;
  const isAchromatic = !hsl || hsl.s < 8 || hsl.l < 4 || hsl.l > 96;

  // For pure black/white/gray custom pets, default to warm ivory-champagne hue
  const h = isAchromatic ? 34 : hsl.h;
  const paperSat = isAchromatic ? 14 : clamp(hsl.s * 0.34, 16, 30);
  const softSat = isAchromatic ? 16 : clamp(hsl.s * 0.42, 18, 36);
  const badgeSat = isAchromatic ? 22 : clamp(hsl.s * 0.56, 26, 48);
  const accentSat = isAchromatic ? 44 : clamp(hsl.s * 0.72, 42, 66);

  const paper = hslToHex(h, paperSat, 96.4);
  const paperBottom = hslToHex(h, clamp(paperSat + 4, 14, 34), 93.8);
  const paperElev = hslToHex(h, clamp(paperSat * 0.65, 8, 20), 98.8);
  const paperSoft = hslToHex(h, softSat, 92.6);
  const hudBg = hslToHex(h, paperSat, 96.2);
  const hudBgBottom = hslToHex(h, clamp(paperSat + 5, 14, 34), 93.6);
  const accentSoft = hslToHex(h, badgeSat, 92.4);
  const hudBadgeBg = accentSoft;
  const borderBase = hslToHex(h, clamp(accentSat * 0.55, 18, 36), 48);

  const ink = ensureContrastDark(h, clamp(paperSat * 0.85, 12, 26), 16, [paper, hudBg, paperElev, paperSoft], 8.5);
  const ink2 = ensureContrastDark(h, clamp(paperSat * 0.75, 10, 24), 25, [paper, hudBg, paperElev], 6.5);
  const inkMuted = ensureContrastDark(h, clamp(paperSat * 0.65, 10, 22), 36, [paper, hudBg, paperElev], 5.0);

  // Pull harsh yellow/lime hues into gentle warm-ochre / botanical-sage lightness for decorative accent
  const isBrightYellowGreen = h >= 48 && h <= 155;
  const accentL = isBrightYellowGreen ? 42 : 48;
  const accent = hslToHex(h, accentSat, accentL);

  // Primary CTA button bg & badge foreground: strictly >= 5.0 against #FFFFFF AND >= 4.7 against hudBadgeBg
  const accentStrong = ensureContrastDark(
    h,
    clamp(accentSat + 6, 44, 74),
    isBrightYellowGreen ? 36 : 42,
    ["#FFFFFF", hudBadgeBg, paper, hudBg],
    5.0,
  );
  const strongHsl = hexToHsl(accentStrong) || { h, s: accentSat, l: 34 };
  const accentStrongHover = hslToHex(strongHsl.h, clamp(strongHsl.s + 4, 44, 78), Math.max(16, strongHsl.l - 5));

  const companionHue = (h + 26) % 360;
  const featuredAInk = ensureContrastDark(
    companionHue,
    clamp(accentSat, 40, 66),
    36,
    [paper, paperElev],
    5.0,
  );

  const customName =
    typeof customBlueprint === "object" && customBlueprint?.name
      ? `${customBlueprint.name} · 专属纸面`
      : "工坊自创 · 专属纸面";

  return buildThemeRecord({
    id: "custom",
    name: customName,
    paper,
    paperBottom,
    paperElev,
    paperSoft,
    borderBase,
    ink,
    ink2,
    inkMuted,
    accent,
    accentStrong,
    accentStrongHover,
    accentSoft,
    hudBg,
    hudBgBottom,
    hudBadgeBg,
    hudBadgeInk: accentStrong,
    dot: accent,
    featuredABg: rgba(featuredAInk, 0.095),
    featuredAHover: rgba(featuredAInk, 0.155),
    featuredABorder: rgba(featuredAInk, 0.24),
    featuredAInk,
    featuredBBg: rgba(accentStrong, 0.10),
    featuredBHover: rgba(accentStrong, 0.16),
    featuredBBorder: rgba(accentStrong, 0.25),
    featuredBInk: accentStrong,
  });
}

/**
 * 获取指定桌宠的角色自适应手账主题。
 */
export function getPetUiTheme(petId, customBlueprint = null) {
  const rawId = String(petId || "").trim().toLowerCase();
  if (rawId === "custom") {
    return deriveCustomPetTheme(customBlueprint);
  }
  const resolvedId = PET_ID_ALIASES[rawId] || rawId;
  if (BUILT_IN_PET_THEMES[resolvedId]) {
    return BUILT_IN_PET_THEMES[resolvedId];
  }
  if (customBlueprint) {
    return deriveCustomPetTheme(customBlueprint);
  }
  return BUILT_IN_PET_THEMES.capybara;
}

/**
 * 将角色主题 CSS 自定义属性应用到目标根元素（document.documentElement 或任意容器）。
 */
export function applyPetUiTheme(rootEl, theme) {
  const resolved = typeof theme === "string" ? getPetUiTheme(theme) : theme && theme.vars ? theme : getPetUiTheme("capybara");
  if (!rootEl || !rootEl.style || typeof rootEl.style.setProperty !== "function") {
    return resolved;
  }
  for (const [key, value] of Object.entries(resolved.vars)) {
    rootEl.style.setProperty(key, value);
  }
  if (rootEl.dataset) {
    rootEl.dataset.petTheme = resolved.id;
  }
  return resolved;
}
