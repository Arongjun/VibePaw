// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 3D 角色创意工坊（Workshop）通用角色蓝图架构：
 * - 完全基于参数化骨骼 + 丰富预设部位（体型/耳角/眼眸/嘴型/花纹/头饰/面饰/穿搭/尾翼）+ 自由 3D 积木组合
 * - 零外部重模型依赖（仅 1–3 KB JSON / vp1 短码即可秒传），老版本短码 100% 向后兼容
 * - 支持直接复制到微信/QQ的带推广链接文案，以及一键粘贴或拖拽 `.vibepaw-pet.json` 导入桌面端
 */

import { ACCESSORY_TYPES } from "./theme-kit.js";

export const WEBSITE_PUBLIC_URL = "https://vibepaw.app";
export const WORKSHOP_PUBLIC_URL = "https://vibepaw.app/workshop";
export const REPO_PUBLIC_URL = "https://github.com/Arongjun/VibePaw";
export const RELEASES_PUBLIC_URL = "https://github.com/Arongjun/VibePaw/releases";

export const ARCHETYPES = ["chubby", "cat", "tall", "cube", "pear", "plush"];

export const EAR_STYLES = [
  "cat",
  "bunny",
  "lop",
  "bear",
  "fox",
  "puppy",
  "panda",
  "mouse",
  "capy",
  "horns",
  "dragon",
  "antenna",
  "sprout",
  "none",
];

export const EYE_STYLES = [
  "round",
  "sparkle",
  "star",
  "heart",
  "happy",
  "wink",
  "cat",
  "dot",
  "angry",
  "visor",
  "sleepy",
];

export const MOUTH_STYLES = [
  "cat",
  "smile",
  "open",
  "fang",
  "tongue",
  "beak",
  "mustache",
  "kiss",
  "wavy",
  "flat",
];

export const TAIL_STYLES = [
  "cat",
  "fox",
  "shiba",
  "bunny",
  "devil",
  "dragon",
  "mermaid",
  "wings",
  "bat-wings",
  "backpack",
  "ribbon-back",
  "none",
];

export const WORKSHOP_ACCESSORIES = [
  ...ACCESSORY_TYPES,
  "bow",
  "ribbon-side",
  "beret",
  "orange",
  "sprout-leaf",
  "flower",
  "cap",
  "witch-hat",
  "tophat",
  "chef-hat",
  "santa-hat",
  "cat-phones",
];

export const FACEWEAR_STYLES = [
  "none",
  "round-glasses",
  "square-glasses",
  "sunglasses",
  "star-glasses",
  "monocle",
  "bandaid",
  "mask",
];

export const OUTFIT_STYLES = [
  "none",
  "scarf",
  "bowtie",
  "bell-collar",
  "tie",
  "bib",
  "cape",
  "overalls",
  "hoodie",
];

export const PATTERN_STYLES = [
  "none",
  "panda",
  "calico",
  "tabby",
  "tuxedo",
  "spots",
  "heart-belly",
  "star-belly",
];

export const FINISH_STYLES = ["vinyl", "matte", "glossy", "flat"];

export const BLOCK_SHAPES = ["sphere", "box", "capsule", "cone", "torus", "star", "heart", "cylinder"];

export const MAX_BLOCKS = 24;

export const DEFAULT_BLUEPRINT = {
  format: "vibepaw-pet",
  version: 2,
  id: "custom-pet",
  name: "原创小萌宠",
  author: "VibePaw Creator",
  body: {
    archetype: "chubby",
    headScale: 1.0,
    bodyScale: 1.0,
    chubbiness: 1.0,
  },
  colors: {
    primary: "#f7c873",
    secondary: "#fff9ec",
    accent: "#e8883c",
    outline: "#2b211a",
    eye: "#221812",
    cheek: "#ff8c82",
  },
  parts: {
    ears: "cat",
    earSize: 1.0,
    earSpread: 1.0,
    eyes: "round",
    mouth: "cat",
    blush: true,
    tail: "cat",
    accessory: "none",
    accessoryColor: "#38bdf8",
    facewear: "none",
    facewearColor: "#1e293b",
    outfit: "none",
    outfitColor: "#f43f5e",
    pattern: "none",
    finish: "vinyl",
  },
  blocks: [],
  keyboard: null,
};

/**
 * 面向普通用户的一键审美配色方案：点击即可让角色、配饰、穿搭与键鼠呈现协调配色。
 */
export const QUICK_PALETTES = [
  {
    id: "caramel-honey",
    name: "奶昔焦糖",
    nameEn: "Caramel Honey",
    colors: { primary: "#d89242", secondary: "#fff8eb", accent: "#f6c445", outline: "#4a2c16", eye: "#2a170c", cheek: "#f5987e" },
    accessoryColor: "#f59e0b",
    outfitColor: "#c25932",
    facewearColor: "#4a2c16",
    keyboard: { board: "#56341c", deck: "#fbe192", key: "#fffdf6", mod: "#e8b878", accent: "#f5a623", hit: "#ff9b6a" },
  },
  {
    id: "sakura-peach",
    name: "樱花蜜桃",
    nameEn: "Sakura Peach",
    colors: { primary: "#ffd6e6", secondary: "#fff7fb", accent: "#ff72a6", outline: "#4e2238", eye: "#2e1222", cheek: "#ff6b9d" },
    accessoryColor: "#ff5c93",
    outfitColor: "#ff85b3",
    facewearColor: "#831843",
    keyboard: { board: "#7a3b58", deck: "#c97a9e", key: "#fff5f8", mod: "#fbd3e2", accent: "#ff6b9d", hit: "#ffd166" },
  },
  {
    id: "matcha-latte",
    name: "抹茶拿铁",
    nameEn: "Matcha Latte",
    colors: { primary: "#99c98f", secondary: "#f9f6e8", accent: "#4e7a48", outline: "#223620", eye: "#1b281a", cheek: "#f6a58d" },
    accessoryColor: "#8b5e3c",
    outfitColor: "#5c8d58",
    facewearColor: "#2f4a2d",
    keyboard: { board: "#3f4f3c", deck: "#6b8462", key: "#f7f5eb", mod: "#d7e4c0", accent: "#e09f3e", hit: "#95d5b2" },
  },
  {
    id: "capy-yuzu",
    name: "水豚橘子",
    nameEn: "Capybara Yuzu",
    colors: { primary: "#f5c556", secondary: "#fff6d9", accent: "#ff8a1e", outline: "#5c3415", eye: "#28170b", cheek: "#ff8c5a" },
    accessoryColor: "#ff8c1a",
    outfitColor: "#e6732c",
    facewearColor: "#5c3415",
    keyboard: { board: "#7a461c", deck: "#ffe082", key: "#fffdf2", mod: "#ffb74d", accent: "#ff8a1e", hit: "#ff702a" },
  },
  {
    id: "blueberry-milk",
    name: "蓝莓奶昔",
    nameEn: "Blueberry Milk",
    colors: { primary: "#b9d7ff", secondary: "#f7fbff", accent: "#3b82f6", outline: "#1e3a5f", eye: "#172554", cheek: "#fda4af" },
    accessoryColor: "#38bdf8",
    outfitColor: "#2563eb",
    facewearColor: "#1e3a8a",
    keyboard: { board: "#1e3a6e", deck: "#406bb5", key: "#ffffff", mod: "#dbeafe", accent: "#60a5fa", hit: "#fde047" },
  },
  {
    id: "cyber-aurora",
    name: "极光赛博",
    nameEn: "Cyber Aurora",
    colors: { primary: "#1e293b", secondary: "#cbd5e1", accent: "#22d3ee", outline: "#090e1a", eye: "#22d3ee", cheek: "#38bdf8" },
    accessoryColor: "#22d3ee",
    outfitColor: "#6366f1",
    facewearColor: "#22d3ee",
    keyboard: { board: "#0f172a", deck: "#1e293b", key: "#1f2937", mod: "#334155", accent: "#22d3ee", hit: "#a855f7" },
  },
  {
    id: "panda-ink",
    name: "熊猫水墨",
    nameEn: "Panda Ink",
    colors: { primary: "#f8fafc", secondary: "#ffffff", accent: "#27272a", outline: "#18181b", eye: "#18181b", cheek: "#fda4af" },
    accessoryColor: "#22c55e",
    outfitColor: "#ef4444",
    facewearColor: "#18181b",
    keyboard: { board: "#18181b", deck: "#3f3f46", key: "#fafafa", mod: "#d4d4d8", accent: "#22c55e", hit: "#4ade80" },
  },
  {
    id: "midnight-violet",
    name: "暗夜紫罗兰",
    nameEn: "Midnight Violet",
    colors: { primary: "#5b21b6", secondary: "#ede9fe", accent: "#ec4899", outline: "#1a0b33", eye: "#f43f5e", cheek: "#f472b6" },
    accessoryColor: "#f43f5e",
    outfitColor: "#7c3aed",
    facewearColor: "#f59e0b",
    keyboard: { board: "#1f1238", deck: "#392066", key: "#2b1a4a", mod: "#4c2c85", accent: "#ec4899", hit: "#a855f7" },
  },
  {
    id: "mint-glacier",
    name: "冰川薄荷",
    nameEn: "Mint Glacier",
    colors: { primary: "#a7f3d0", secondary: "#f0fdf9", accent: "#14b8a6", outline: "#134e4a", eye: "#0f2e2b", cheek: "#fb7185" },
    accessoryColor: "#06b6d4",
    outfitColor: "#0d9488",
    facewearColor: "#115e59",
    keyboard: { board: "#134e4a", deck: "#2dd4bf", key: "#f0fdfa", mod: "#99f6e4", accent: "#0ea5e9", hit: "#fde047" },
  },
  {
    id: "vanilla-cream",
    name: "奶油香草",
    nameEn: "Vanilla Cream",
    colors: { primary: "#fef3c7", secondary: "#fffdf7", accent: "#f59e0b", outline: "#57391c", eye: "#2d1a0b", cheek: "#fca5a5" },
    accessoryColor: "#ef4444",
    outfitColor: "#3b82f6",
    facewearColor: "#78350f",
    keyboard: { board: "#78350f", deck: "#d97706", key: "#fffbeb", mod: "#fde68a", accent: "#ef4444", hit: "#38bdf8" },
  },
];

/**
 * 零门槛一键 3D 装饰贴片：无需懂 XYZ 坐标，一键添加到头部或身体！
 */
export const BLOCK_STAMPS = [
  {
    id: "chest-heart",
    name: "胸前小爱心",
    nameEn: "Chest Heart",
    icon: "💗",
    blocks: [
      { attach: "body", shape: "heart", x: 0, y: 0.14, z: 0.72, sx: 0.24, sy: 0.24, sz: 0.14, rx: 0, ry: 0, rz: 0, color: "#fb7185" },
    ],
  },
  {
    id: "cheek-stars",
    name: "双颊小星贴",
    nameEn: "Cheek Stars",
    icon: "⭐",
    blocks: [
      { attach: "head", shape: "star", x: -0.48, y: -0.10, z: 0.60, sx: 0.08, sy: 0.08, sz: 0.06, rx: 0, ry: 0, rz: 0.2, color: "#fde047" },
      { attach: "head", shape: "star", x: 0.48, y: -0.10, z: 0.60, sx: 0.08, sy: 0.08, sz: 0.06, rx: 0, ry: 0, rz: -0.2, color: "#fde047" },
    ],
  },
  {
    id: "forehead-gem",
    name: "额头星芒宝石",
    nameEn: "Forehead Gem",
    icon: "💎",
    blocks: [
      { attach: "head", shape: "star", x: 0, y: 0.34, z: 0.62, sx: 0.12, sy: 0.15, sz: 0.08, rx: 0, ry: 0, rz: 0, color: "#38bdf8" },
    ],
  },
  {
    id: "floating-orbs",
    name: "双侧浮空光球",
    nameEn: "Floating Orbs",
    icon: "✨",
    blocks: [
      { attach: "head", shape: "sphere", x: -0.86, y: 0.52, z: 0.08, sx: 0.11, sy: 0.11, sz: 0.11, rx: 0, ry: 0, rz: 0, color: "#fde047" },
      { attach: "head", shape: "sphere", x: 0.86, y: 0.52, z: 0.08, sx: 0.11, sy: 0.11, sz: 0.11, rx: 0, ry: 0, rz: 0, color: "#38bdf8" },
    ],
  },
  {
    id: "eyebrow-dots",
    name: "豆豆萌眉",
    nameEn: "Cute Eyebrows",
    icon: "🐾",
    blocks: [
      { attach: "head", shape: "sphere", x: -0.22, y: 0.26, z: 0.64, sx: 0.10, sy: 0.07, sz: 0.07, rx: 0, ry: 0, rz: 0, color: "#fff7e8" },
      { attach: "head", shape: "sphere", x: 0.22, y: 0.26, z: 0.64, sx: 0.10, sy: 0.07, sz: 0.07, rx: 0, ry: 0, rz: 0, color: "#fff7e8" },
    ],
  },
  {
    id: "mini-ribbon",
    name: "头顶迷你星环",
    nameEn: "Mini Crown Ring",
    icon: "🪐",
    blocks: [
      { attach: "head", shape: "torus", x: 0, y: 0.72, z: 0, sx: 0.34, sy: 0.34, sz: 0.16, rx: 1.48, ry: 0, rz: 0, color: "#f472b6" },
    ],
  },
];

export const PET_PRESETS = [
  {
    id: "shiba",
    category: "animals",
    name: "元气柴犬",
    nameEn: "Energetic Shiba",
    author: "VibePaw Studio",
    body: { archetype: "chubby", headScale: 1.04, bodyScale: 1.0, chubbiness: 1.08 },
    colors: { primary: "#eaa44f", secondary: "#fff7e8", accent: "#d97236", outline: "#3a2314", eye: "#1b1410", cheek: "#ff857a" },
    parts: {
      ears: "fox", earSize: 0.90, earSpread: 1.05, eyes: "round", mouth: "cat", blush: true, tail: "shiba",
      accessory: "none", accessoryColor: "#fbbf24", facewear: "none", facewearColor: "#1e293b",
      outfit: "scarf", outfitColor: "#ef4444", pattern: "none", finish: "vinyl",
    },
    blocks: [
      { id: "b1", attach: "head", shape: "sphere", x: -0.22, y: 0.24, z: 0.65, sx: 0.11, sy: 0.08, sz: 0.08, rx: 0, ry: 0, rz: 0, color: "#fff7e8" },
      { id: "b2", attach: "head", shape: "sphere", x: 0.22, y: 0.24, z: 0.65, sx: 0.11, sy: 0.08, sz: 0.08, rx: 0, ry: 0, rz: 0, color: "#fff7e8" },
    ],
    keyboard: { board: "#7c4a26", deck: "#b67746", key: "#fffaf0", mod: "#fde2b8", accent: "#f97316", hit: "#fde047" },
  },
  {
    id: "panda-bao",
    category: "animals",
    name: "国宝团团",
    nameEn: "Baby Panda",
    author: "VibePaw Studio",
    body: { archetype: "plush", headScale: 1.08, bodyScale: 1.02, chubbiness: 1.14 },
    colors: { primary: "#f8fafc", secondary: "#ffffff", accent: "#27272a", outline: "#18181b", eye: "#111113", cheek: "#fda4af" },
    parts: {
      ears: "panda", earSize: 1.04, earSpread: 1.04, eyes: "sparkle", mouth: "smile", blush: true, tail: "bunny",
      accessory: "sprout-leaf", accessoryColor: "#4ade80", facewear: "none", facewearColor: "#18181b",
      outfit: "scarf", outfitColor: "#22c55e", pattern: "panda", finish: "vinyl",
    },
    blocks: [],
    keyboard: { board: "#18181b", deck: "#3f3f46", key: "#fafafa", mod: "#d4d4d8", accent: "#22c55e", hit: "#4ade80" },
  },
  {
    id: "yuzu-capy",
    category: "animals",
    name: "橘子豚宝",
    nameEn: "Yuzu Capybara",
    author: "VibePaw Studio",
    body: { archetype: "pear", headScale: 1.06, bodyScale: 1.02, chubbiness: 1.12 },
    colors: { primary: "#e5a95e", secondary: "#fff3d6", accent: "#c7742e", outline: "#543018", eye: "#24150b", cheek: "#f6926c" },
    parts: {
      ears: "capy", earSize: 1.0, earSpread: 1.0, eyes: "dot", mouth: "smile", blush: true, tail: "none",
      accessory: "orange", accessoryColor: "#ff8c1a", facewear: "none", facewearColor: "#543018",
      outfit: "bib", outfitColor: "#fde047", pattern: "none", finish: "vinyl",
    },
    blocks: [],
    keyboard: { board: "#7a461c", deck: "#ffe082", key: "#fffdf2", mod: "#ffb74d", accent: "#ff8a1e", hit: "#ff702a" },
  },
  {
    id: "sakura-bunny",
    category: "cute",
    name: "樱花垂耳兔",
    nameEn: "Sakura Lop Bunny",
    author: "VibePaw Studio",
    body: { archetype: "tall", headScale: 1.0, bodyScale: 0.96, chubbiness: 1.04 },
    colors: { primary: "#ffd9e8", secondary: "#fff6fa", accent: "#ff7aa8", outline: "#4d2337", eye: "#2b1320", cheek: "#ff6b9d" },
    parts: {
      ears: "lop", earSize: 1.12, earSpread: 1.08, eyes: "sparkle", mouth: "cat", blush: true, tail: "ribbon-back",
      accessory: "bow", accessoryColor: "#ff5c93", facewear: "none", facewearColor: "#4d2337",
      outfit: "bell-collar", outfitColor: "#ff5c93", pattern: "heart-belly", finish: "vinyl",
    },
    blocks: [],
    keyboard: { board: "#7a3b58", deck: "#c97a9e", key: "#fff5f8", mod: "#fbd3e2", accent: "#ff6b9d", hit: "#ffd166" },
  },
  {
    id: "ragdoll-cat",
    category: "animals",
    name: "三花布偶喵",
    nameEn: "Calico Ragdoll",
    author: "VibePaw Studio",
    body: { archetype: "cat", headScale: 1.02, bodyScale: 0.98, chubbiness: 1.04 },
    colors: { primary: "#fff7ed", secondary: "#ffffff", accent: "#f59e0b", outline: "#3f2618", eye: "#0284c7", cheek: "#fda4af" },
    parts: {
      ears: "cat", earSize: 1.04, earSpread: 1.02, eyes: "sparkle", mouth: "cat", blush: true, tail: "cat",
      accessory: "flower", accessoryColor: "#fb7185", facewear: "none", facewearColor: "#3f2618",
      outfit: "bell-collar", outfitColor: "#ef4444", pattern: "calico", finish: "vinyl",
    },
    blocks: [],
    keyboard: { board: "#5c3a28", deck: "#d99b66", key: "#fffaf2", mod: "#fde6c4", accent: "#fb7185", hit: "#38bdf8" },
  },
  {
    id: "matcha-bear",
    category: "cute",
    name: "抹茶布丁熊",
    nameEn: "Matcha Bear",
    author: "VibePaw Studio",
    body: { archetype: "chubby", headScale: 1.04, bodyScale: 1.06, chubbiness: 1.15 },
    colors: { primary: "#95c48d", secondary: "#f8f5e6", accent: "#52794d", outline: "#233622", eye: "#1b2619", cheek: "#f6a58d" },
    parts: {
      ears: "bear", earSize: 1.05, earSpread: 1.04, eyes: "round", mouth: "smile", blush: true, tail: "bunny",
      accessory: "beret", accessoryColor: "#8b5e3c", facewear: "round-glasses", facewearColor: "#5c3d28",
      outfit: "overalls", outfitColor: "#6d4c3d", pattern: "none", finish: "matte",
    },
    blocks: [],
    keyboard: { board: "#3f4f3c", deck: "#6b8462", key: "#f7f5eb", mod: "#d7e4c0", accent: "#e09f3e", hit: "#95d5b2" },
  },
  {
    id: "strawberry-bear",
    category: "cute",
    name: "草莓甜心熊",
    nameEn: "Strawberry Bear",
    author: "VibePaw Studio",
    body: { archetype: "plush", headScale: 1.08, bodyScale: 0.98, chubbiness: 1.14 },
    colors: { primary: "#fda4af", secondary: "#fff1f2", accent: "#e11d48", outline: "#5c1730", eye: "#2e0d1a", cheek: "#fb7185" },
    parts: {
      ears: "bear", earSize: 1.02, earSpread: 1.04, eyes: "heart", mouth: "open", blush: true, tail: "bunny",
      accessory: "ribbon-side", accessoryColor: "#e11d48", facewear: "none", facewearColor: "#5c1730",
      outfit: "bib", outfitColor: "#ffe4e6", pattern: "heart-belly", finish: "vinyl",
    },
    blocks: [],
    keyboard: { board: "#881337", deck: "#e11d48", key: "#fff1f2", mod: "#fecdd3", accent: "#fb7185", hit: "#fde047" },
  },
  {
    id: "corgi-pup",
    category: "animals",
    name: "奶牛柯基汪",
    nameEn: "Spotted Puppy",
    author: "VibePaw Studio",
    body: { archetype: "chubby", headScale: 1.02, bodyScale: 1.04, chubbiness: 1.12 },
    colors: { primary: "#fffaf0", secondary: "#ffffff", accent: "#334155", outline: "#1e293b", eye: "#0f172a", cheek: "#fca5a5" },
    parts: {
      ears: "puppy", earSize: 1.08, earSpread: 1.0, eyes: "wink", mouth: "tongue", blush: true, tail: "shiba",
      accessory: "cap", accessoryColor: "#38bdf8", facewear: "bandaid", facewearColor: "#fcd34d",
      outfit: "hoodie", outfitColor: "#3b82f6", pattern: "spots", finish: "vinyl",
    },
    blocks: [],
    keyboard: { board: "#1e3a5f", deck: "#3b82f6", key: "#f8fafc", mod: "#bfdbfe", accent: "#fbbf24", hit: "#38bdf8" },
  },
  {
    id: "fox-spirit",
    category: "fantasy",
    name: "白狐仙君",
    nameEn: "White Fox Spirit",
    author: "VibePaw Studio",
    body: { archetype: "cat", headScale: 1.0, bodyScale: 0.96, chubbiness: 0.95 },
    colors: { primary: "#f8fafc", secondary: "#fee2e2", accent: "#ef4444", outline: "#291820", eye: "#b91c1c", cheek: "#fb7185" },
    parts: {
      ears: "fox", earSize: 1.16, earSpread: 1.06, eyes: "happy", mouth: "cat", blush: true, tail: "fox",
      accessory: "halo", accessoryColor: "#f87171", facewear: "none", facewearColor: "#991b1b",
      outfit: "cape", outfitColor: "#dc2626", pattern: "none", finish: "vinyl",
    },
    blocks: [
      { id: "b1", attach: "head", shape: "star", x: 0, y: 0.34, z: 0.62, sx: 0.11, sy: 0.14, sz: 0.08, rx: 0, ry: 0, rz: 0, color: "#ef4444" },
    ],
    keyboard: { board: "#4c1d24", deck: "#882936", key: "#fffafa", mod: "#fecdd3", accent: "#ef4444", hit: "#fbbf24" },
  },
  {
    id: "angel-cloud",
    category: "fantasy",
    name: "云朵小天使",
    nameEn: "Cloud Angel",
    author: "VibePaw Studio",
    body: { archetype: "chubby", headScale: 1.08, bodyScale: 0.94, chubbiness: 1.18 },
    colors: { primary: "#eef7ff", secondary: "#ffffff", accent: "#60a5fa", outline: "#264066", eye: "#1e3a5f", cheek: "#fda4af" },
    parts: {
      ears: "none", earSize: 1.0, earSpread: 1.0, eyes: "star", mouth: "open", blush: true, tail: "wings",
      accessory: "halo", accessoryColor: "#fde047", facewear: "none", facewearColor: "#264066",
      outfit: "bowtie", outfitColor: "#60a5fa", pattern: "star-belly", finish: "glossy",
    },
    blocks: [
      { id: "b1", attach: "head", shape: "star", x: -0.58, y: 0.66, z: 0.12, sx: 0.12, sy: 0.12, sz: 0.12, rx: 0, ry: 0, rz: 0.25, color: "#fde047" },
      { id: "b2", attach: "head", shape: "star", x: 0.58, y: 0.66, z: 0.12, sx: 0.12, sy: 0.12, sz: 0.12, rx: 0, ry: 0, rz: -0.25, color: "#fde047" },
    ],
    keyboard: { board: "#1e3a6e", deck: "#406bb5", key: "#ffffff", mod: "#dbeafe", accent: "#fde047", hit: "#7dd3fc" },
  },
  {
    id: "witch-kitty",
    category: "fantasy",
    name: "魔法小女巫",
    nameEn: "Witch Kitty",
    author: "VibePaw Studio",
    body: { archetype: "cat", headScale: 1.04, bodyScale: 0.96, chubbiness: 1.0 },
    colors: { primary: "#2e2445", secondary: "#ede9fe", accent: "#f59e0b", outline: "#0f0a1a", eye: "#fbbf24", cheek: "#f472b6" },
    parts: {
      ears: "cat", earSize: 1.04, earSpread: 1.06, eyes: "cat", mouth: "fang", blush: true, tail: "bat-wings",
      accessory: "witch-hat", accessoryColor: "#6d28d9", facewear: "star-glasses", facewearColor: "#fbbf24",
      outfit: "cape", outfitColor: "#7c3aed", pattern: "star-belly", finish: "vinyl",
    },
    blocks: [],
    keyboard: { board: "#1e1233", deck: "#4c1d95", key: "#2b1c4a", mod: "#5b21b6", accent: "#fbbf24", hit: "#c084fc" },
  },
  {
    id: "dragon-baby",
    category: "fantasy",
    name: "翡翠小龙宝",
    nameEn: "Jade Dragon",
    author: "VibePaw Studio",
    body: { archetype: "chubby", headScale: 1.06, bodyScale: 1.02, chubbiness: 1.1 },
    colors: { primary: "#6ee7b7", secondary: "#fef9c3", accent: "#f59e0b", outline: "#064e3b", eye: "#065f46", cheek: "#fb923c" },
    parts: {
      ears: "dragon", earSize: 1.08, earSpread: 1.02, eyes: "sparkle", mouth: "fang", blush: true, tail: "dragon",
      accessory: "crown", accessoryColor: "#fbbf24", facewear: "none", facewearColor: "#064e3b",
      outfit: "scarf", outfitColor: "#f97316", pattern: "none", finish: "vinyl",
    },
    blocks: [],
    keyboard: { board: "#064e3b", deck: "#10b981", key: "#ecfdf5", mod: "#a7f3d0", accent: "#fbbf24", hit: "#34d399" },
  },
  {
    id: "devil-imp",
    category: "fantasy",
    name: "暗夜小恶魔",
    nameEn: "Night Imp",
    author: "VibePaw Studio",
    body: { archetype: "cat", headScale: 1.02, bodyScale: 1.0, chubbiness: 1.0 },
    colors: { primary: "#4c1d95", secondary: "#ede9fe", accent: "#ec4899", outline: "#140826", eye: "#f43f5e", cheek: "#f472b6" },
    parts: {
      ears: "horns", earSize: 1.08, earSpread: 0.96, eyes: "angry", mouth: "fang", blush: false, tail: "devil",
      accessory: "crown", accessoryColor: "#f43f5e", facewear: "none", facewearColor: "#f43f5e",
      outfit: "bowtie", outfitColor: "#ec4899", pattern: "none", finish: "vinyl",
    },
    blocks: [],
    keyboard: { board: "#1f1238", deck: "#392066", key: "#2b1a4a", mod: "#4c2c85", accent: "#ec4899", hit: "#a855f7" },
  },
  {
    id: "cyber-bot",
    category: "cyber",
    name: "像素机甲喵",
    nameEn: "Cyber Mecha Cat",
    author: "VibePaw Studio",
    body: { archetype: "cube", headScale: 1.06, bodyScale: 0.96, chubbiness: 0.95 },
    colors: { primary: "#1e293b", secondary: "#94a3b8", accent: "#22d3ee", outline: "#090e1a", eye: "#22d3ee", cheek: "#38bdf8" },
    parts: {
      ears: "antenna", earSize: 1.05, earSpread: 0.95, eyes: "visor", mouth: "flat", blush: false, tail: "cat",
      accessory: "cat-phones", accessoryColor: "#22d3ee", facewear: "none", facewearColor: "#22d3ee",
      outfit: "hoodie", outfitColor: "#334155", pattern: "none", finish: "glossy",
    },
    blocks: [
      { id: "b1", attach: "head", shape: "box", x: 0, y: 0.88, z: 0.02, sx: 0.14, sy: 0.12, sz: 0.14, rx: 0, ry: 0.78, rz: 0, color: "#22d3ee" },
    ],
    keyboard: { board: "#0f172a", deck: "#1e293b", key: "#1f2937", mod: "#334155", accent: "#22d3ee", hit: "#a855f7" },
  },
  {
    id: "office-cat",
    category: "cyber",
    name: "极客打工猫",
    nameEn: "Geek Office Cat",
    author: "VibePaw Studio",
    body: { archetype: "cat", headScale: 1.04, bodyScale: 1.0, chubbiness: 1.06 },
    colors: { primary: "#334155", secondary: "#f8fafc", accent: "#38bdf8", outline: "#0f172a", eye: "#0f172a", cheek: "#fda4af" },
    parts: {
      ears: "cat", earSize: 1.0, earSpread: 1.0, eyes: "round", mouth: "wavy", blush: true, tail: "backpack",
      accessory: "headphones", accessoryColor: "#38bdf8", facewear: "square-glasses", facewearColor: "#0f172a",
      outfit: "tie", outfitColor: "#ef4444", pattern: "tuxedo", finish: "vinyl",
    },
    blocks: [],
    keyboard: { board: "#1e293b", deck: "#475569", key: "#f8fafc", mod: "#cbd5e1", accent: "#ef4444", hit: "#38bdf8" },
  },
  {
    id: "ducky",
    category: "cute",
    name: "Debug 小黄鸭",
    nameEn: "Debug Duck",
    author: "VibePaw Studio",
    body: { archetype: "chubby", headScale: 1.04, bodyScale: 1.04, chubbiness: 1.14 },
    colors: { primary: "#fde047", secondary: "#fef9c3", accent: "#fb923c", outline: "#422006", eye: "#1c1917", cheek: "#fb7185" },
    parts: {
      ears: "sprout", earSize: 0.92, earSpread: 0.65, eyes: "round", mouth: "beak", blush: true, tail: "backpack",
      accessory: "cap", accessoryColor: "#f97316", facewear: "sunglasses", facewearColor: "#1c1917",
      outfit: "bowtie", outfitColor: "#ef4444", pattern: "none", finish: "glossy",
    },
    blocks: [],
    keyboard: { board: "#713f12", deck: "#a16207", key: "#fefce8", mod: "#fef08a", accent: "#f97316", hit: "#38bdf8" },
  },
];

function cleanHex(v, fallback) {
  if (typeof v !== "string") return fallback;
  const s = v.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  return fallback;
}

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}

function cleanChoice(v, list, fallback) {
  return typeof v === "string" && list.includes(v) ? v : fallback;
}

function normalizeKeyboard(rawKb) {
  if (!rawKb || typeof rawKb !== "object") return null;
  const kb = {
    board: cleanHex(rawKb.board, null),
    deck: cleanHex(rawKb.deck, null),
    key: cleanHex(rawKb.key, null),
    mod: cleanHex(rawKb.mod, null),
    accent: cleanHex(rawKb.accent, null),
    hit: cleanHex(rawKb.hit, null),
  };
  return Object.values(kb).some(Boolean) ? kb : null;
}

function normalizeBlock(raw, idx) {
  if (!raw || typeof raw !== "object") return null;
  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 24) : `blk-${idx + 1}`,
    attach: raw.attach === "body" ? "body" : "head",
    shape: cleanChoice(raw.shape, BLOCK_SHAPES, "sphere"),
    x: clampNum(raw.x, -1.6, 1.6, 0),
    y: clampNum(raw.y, -1.4, 1.6, 0.35),
    z: clampNum(raw.z, -1.4, 1.4, 0.45),
    sx: clampNum(raw.sx, 0.04, 0.8, 0.16),
    sy: clampNum(raw.sy, 0.04, 0.8, 0.16),
    sz: clampNum(raw.sz, 0.04, 0.8, 0.16),
    rx: clampNum(raw.rx, -3.15, 3.15, 0),
    ry: clampNum(raw.ry, -3.15, 3.15, 0),
    rz: clampNum(raw.rz, -3.15, 3.15, 0),
    color: cleanHex(raw.color, "#38bdf8"),
  };
}

export function normalizePetBlueprint(raw) {
  if (!raw || typeof raw !== "object") return structuredClone(DEFAULT_BLUEPRINT);
  const idRaw = typeof raw.id === "string" ? raw.id.trim().replace(/[^a-zA-Z0-9_-]/g, "") : "";
  const bodyIn = raw.body && typeof raw.body === "object" ? raw.body : {};
  const colIn = raw.colors && typeof raw.colors === "object" ? raw.colors : {};
  const partIn = raw.parts && typeof raw.parts === "object" ? raw.parts : {};
  const rawBlocks = Array.isArray(raw.blocks) ? raw.blocks.slice(0, MAX_BLOCKS) : [];
  const blocks = rawBlocks.map((b, i) => normalizeBlock(b, i)).filter(Boolean);

  return {
    format: "vibepaw-pet",
    version: 2,
    id: idRaw ? idRaw.slice(0, 32) : `pet-${Date.now().toString(36)}`,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 28) : "原创小萌宠",
    author: typeof raw.author === "string" && raw.author.trim() ? raw.author.trim().slice(0, 28) : "VibePaw Creator",
    body: {
      archetype: cleanChoice(bodyIn.archetype, ARCHETYPES, "chubby"),
      headScale: clampNum(bodyIn.headScale, 0.72, 1.32, 1.0),
      bodyScale: clampNum(bodyIn.bodyScale, 0.72, 1.32, 1.0),
      chubbiness: clampNum(bodyIn.chubbiness, 0.78, 1.35, 1.0),
    },
    colors: {
      primary: cleanHex(colIn.primary, DEFAULT_BLUEPRINT.colors.primary),
      secondary: cleanHex(colIn.secondary, DEFAULT_BLUEPRINT.colors.secondary),
      accent: cleanHex(colIn.accent, DEFAULT_BLUEPRINT.colors.accent),
      outline: cleanHex(colIn.outline, DEFAULT_BLUEPRINT.colors.outline),
      eye: cleanHex(colIn.eye, DEFAULT_BLUEPRINT.colors.eye),
      cheek: cleanHex(colIn.cheek, DEFAULT_BLUEPRINT.colors.cheek),
    },
    parts: {
      ears: cleanChoice(partIn.ears, EAR_STYLES, "cat"),
      earSize: clampNum(partIn.earSize, 0.55, 1.55, 1.0),
      earSpread: clampNum(partIn.earSpread, 0.65, 1.45, 1.0),
      eyes: cleanChoice(partIn.eyes, EYE_STYLES, "round"),
      mouth: cleanChoice(partIn.mouth, MOUTH_STYLES, "cat"),
      blush: partIn.blush !== false,
      tail: cleanChoice(partIn.tail, TAIL_STYLES, "cat"),
      accessory: cleanChoice(partIn.accessory, WORKSHOP_ACCESSORIES, "none"),
      accessoryColor: cleanHex(partIn.accessoryColor, "#38bdf8"),
      facewear: cleanChoice(partIn.facewear, FACEWEAR_STYLES, "none"),
      facewearColor: cleanHex(partIn.facewearColor, "#1e293b"),
      outfit: cleanChoice(partIn.outfit, OUTFIT_STYLES, "none"),
      outfitColor: cleanHex(partIn.outfitColor, "#f43f5e"),
      pattern: cleanChoice(partIn.pattern, PATTERN_STYLES, "none"),
      finish: cleanChoice(partIn.finish, FINISH_STYLES, "vinyl"),
    },
    blocks,
    keyboard: normalizeKeyboard(raw.keyboard),
  };
}

/**
 * 序列化 `.vibepaw-pet.json`：自带项目署名与下载引导字段，文件传播即自带开源项目安利。
 */
export function serializePetBlueprint(raw) {
  const bp = normalizePetBlueprint(raw);
  return {
    format: "vibepaw-pet",
    version: 2,
    poweredBy: "VibePaw — Open-Source 3D Desktop Keyboard & Mouse Pet & AI Companion",
    workshopUrl: WORKSHOP_PUBLIC_URL,
    downloadUrl: RELEASES_PUBLIC_URL,
    howToUse: "免费下载开源 3D 桌面键鼠宠 VibePaw 后，直接将此文件拖进宠物窗口，或右键桌面宠物（Windows 也可左键点托盘图标），展开「偏好与工具」后点击「📥 导入自创宠」即可变身！",
    id: bp.id,
    name: bp.name,
    author: bp.author,
    body: bp.body,
    colors: bp.colors,
    parts: bp.parts,
    blocks: bp.blocks,
    keyboard: bp.keyboard,
  };
}

function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(b64u) {
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodePetShareCode(raw) {
  const bp = normalizePetBlueprint(raw);
  const compact = {
    n: bp.name,
    a: bp.author,
    b: [bp.body.archetype, bp.body.headScale, bp.body.bodyScale, bp.body.chubbiness],
    c: [bp.colors.primary, bp.colors.secondary, bp.colors.accent, bp.colors.outline, bp.colors.eye, bp.colors.cheek],
    p: [
      bp.parts.ears,
      bp.parts.earSize,
      bp.parts.earSpread,
      bp.parts.eyes,
      bp.parts.mouth,
      bp.parts.blush ? 1 : 0,
      bp.parts.tail,
      bp.parts.accessory,
      bp.parts.accessoryColor,
    ],
    e: [
      bp.parts.facewear,
      bp.parts.facewearColor,
      bp.parts.outfit,
      bp.parts.outfitColor,
      bp.parts.pattern,
      bp.parts.finish,
    ],
    k: bp.keyboard,
    x: bp.blocks.map((bl) => [bl.attach, bl.shape, bl.x, bl.y, bl.z, bl.sx, bl.sy, bl.sz, bl.rx, bl.ry, bl.rz, bl.color]),
  };
  return `vp1.${toBase64Url(JSON.stringify(compact))}`;
}

export function buildWorkshopShareUrl(raw, baseUrl = WORKSHOP_PUBLIC_URL) {
  const code = encodePetShareCode(raw);
  const cleanBase = String(baseUrl || WORKSHOP_PUBLIC_URL).split("#")[0].split("?")[0];
  return `${cleanBase}#pet=${code}`;
}

export function buildWorkshopCommandCode(raw) {
  return `vibepaw://pet/${encodePetShareCode(raw)}`;
}

export function buildViralShareCopy(raw, lang = "zh") {
  const bp = normalizePetBlueprint(raw);
  const url = buildWorkshopShareUrl(bp);
  if (lang === "en") {
    return [
      `🐾 I crafted "${bp.name}" in the VibePaw 3D Pet Workshop!`,
      `✨ Play in browser right now or paste this message into VibePaw Desktop to summon it on your screen:`,
      `🔗 ${url}`,
      `💻 Free & Open-Source (macOS / Windows): ${WEBSITE_PUBLIC_URL}`,
    ].join("\n");
  }
  return [
    `🐾 我在 VibePaw 3D 创意工坊捏了一只「${bp.name}」！`,
    `✨ 点链接立刻在浏览器/手机互动试玩；整段复制粘贴到开源桌面宠「VibePaw」里就能直接养在桌面（支持 macOS / Windows）：`,
    `🔗 ${url}`,
    `⭐ 官网免费下载（macOS / Windows）：${WEBSITE_PUBLIC_URL}`,
  ].join("\n");
}

function expandCompact(obj) {
  if (!obj || typeof obj !== "object") return null;
  if (Array.isArray(obj.b) && Array.isArray(obj.c) && Array.isArray(obj.p)) {
    const ext = Array.isArray(obj.e) ? obj.e : [];
    return normalizePetBlueprint({
      format: "vibepaw-pet",
      version: 2,
      name: obj.n,
      author: obj.a,
      body: { archetype: obj.b[0], headScale: obj.b[1], bodyScale: obj.b[2], chubbiness: obj.b[3] },
      colors: {
        primary: obj.c[0],
        secondary: obj.c[1],
        accent: obj.c[2],
        outline: obj.c[3],
        eye: obj.c[4],
        cheek: obj.c[5],
      },
      parts: {
        ears: obj.p[0],
        earSize: obj.p[1],
        earSpread: obj.p[2],
        eyes: obj.p[3],
        mouth: obj.p[4],
        blush: obj.p[5] !== 0,
        tail: obj.p[6],
        accessory: obj.p[7],
        accessoryColor: obj.p[8],
        facewear: ext[0],
        facewearColor: ext[1],
        outfit: ext[2],
        outfitColor: ext[3],
        pattern: ext[4],
        finish: ext[5],
      },
      keyboard: obj.k || null,
      blocks: Array.isArray(obj.x)
        ? obj.x.map((bl, idx) => ({
            id: `blk-${idx + 1}`,
            attach: bl[0],
            shape: bl[1],
            x: bl[2],
            y: bl[3],
            z: bl[4],
            sx: bl[5],
            sy: bl[6],
            sz: bl[7],
            rx: bl[8],
            ry: bl[9],
            rz: bl[10],
            color: bl[11],
          }))
        : [],
    });
  }
  if (obj.format === "vibepaw-pet" || obj.body || obj.colors || obj.parts) {
    return normalizePetBlueprint(obj);
  }
  return null;
}

/**
 * 智能解析用户粘过来的任何角色分享内容：
 * 支持完整微信/QQ推广文案、浏览器工坊 URL (`#pet=vp1...` / `?pet=vp1...`)、`vibepaw://pet/vp1...`、裸 `vp1...` 短码，以及 `.vibepaw-pet.json` 原文。
 */
export function decodePetInput(input) {
  if (!input) return null;
  if (typeof input === "object") {
    return expandCompact(input);
  }
  const text = String(input).trim();
  if (!text) return null;

  // 允许微信/QQ 复制时偶尔在 URL 中被折行或插入空白字符
  const vpMatch = text.match(/vp1\.[A-Za-z0-9_-]+/);
  if (vpMatch) {
    try {
      const jsonStr = fromBase64Url(vpMatch[0].slice(4));
      return expandCompact(JSON.parse(jsonStr));
    } catch {
      // fall through to JSON attempt
    }
  }

  // 若用户在微信/聊天软件里复制被自动折行，尝试去除空白后再次提取 vp1 短码
  const collapsed = text.replace(/[\r\n\t]+/g, "");
  const vpCollapsed = collapsed.match(/vp1\.[A-Za-z0-9_-]+/);
  if (vpCollapsed && vpCollapsed[0] !== vpMatch?.[0]) {
    try {
      const jsonStr = fromBase64Url(vpCollapsed[0].slice(4));
      return expandCompact(JSON.parse(jsonStr));
    } catch {
      // fall through
    }
  }

  try {
    const parsed = JSON.parse(text);
    return expandCompact(parsed);
  } catch {
    return null;
  }
}

export function petToThemeExtract(bp) {
  if (!bp?.keyboard && (!bp?.parts?.accessory || bp.parts.accessory === "none")) return null;
  return {
    format: "vibepaw-theme",
    version: 1,
    id: bp.id,
    name: bp.name,
    keyboard: bp.keyboard || null,
    accessory: ACCESSORY_TYPES.includes(bp.parts?.accessory) ? bp.parts.accessory : "none",
    accessoryColor: bp.parts?.accessoryColor || "#38bdf8",
  };
}
