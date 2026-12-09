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
export const PLAZA_PUBLIC_URL = "https://vibepaw.app/plaza";
export const REPO_PUBLIC_URL = "https://github.com/Arongjun/VibePaw";
export const RELEASES_PUBLIC_URL = "https://github.com/Arongjun/VibePaw/releases";

export const ARCHETYPES = ["chubby", "cat", "tall", "cube", "pear", "plush"];

/**
 * 物种 / 体型骨架（`body.bodyArchetype`）：决定头型、吻部/鸭喙/CRT 屏幕、躯干、四肢与尾部的整体 3D 雕塑轮廓。
 * - `cat` 为经典猫猫团子骨架（旧蓝图与旧 vp1 短码缺省时一律回退 `cat`，渲染 100% 与旧版一致）；
 * - `body.archetype`（chubby/cat/tall/cube/pear/plush）仅微调 `cat` 骨架的头身比例，其余物种骨架使用各自的专属雕塑比例。
 */
export const BODY_ARCHETYPES = [
  "cat",
  "capybara",
  "shiba",
  "bunny",
  "bear",
  "dragon",
  "duck",
  "whale",
  "robot",
];

export const DEFAULT_BODY_ARCHETYPE = "cat";

/** 每种物种骨架的中英文立体特征说明（供工坊 UI、AI Agent Schema 与广场标签直接复用）。 */
export const BODY_ARCHETYPE_INFO = {
  cat: {
    name: "经典猫猫团子",
    nameEn: "Classic Cat",
    feature: "经典圆润猫头 + 小巧浅色猫吻 + 柔和团子身躯 + 小圆爪",
    featureEn: "Round kitty head, small light muzzle, soft dumpling body, tiny paws",
  },
  capybara: {
    name: "水豚吐司长吻",
    nameEn: "Capybara Loaf",
    feature: "圆角方形大长吻 + 宽扁鼻头与呆萌弧嘴 + 吐司梨形厚身 + 贴顶小圆耳 + 短胖手足，默认无尾",
    featureEn: "Long rounded-box snout with wide flat nose, loaf-shaped thick body, tiny top ears, stubby limbs, no tail by default",
  },
  shiba: {
    name: "柴犬微笑犬",
    nameEn: "Shiba Pup",
    feature: "前突立体犬吻 + 黑鼻头 + 蓬松外扩双颊与奶油心形面具 + 三角犬耳 + 上卷柴犬尾 + 胸毛",
    featureEn: "Protruding dog snout with black nose, puffy cheeks and cream heart mask, pointed ears, curled shiba tail, chest fluff",
  },
  bunny: {
    name: "软糯梨形垂耳兔",
    nameEn: "Pear Bunny",
    feature: "上窄下宽梨形胖身 + 小巧萌脸 + 粉鼻三瓣嘴 + 立体垂耳 + 大圆毛球兔尾",
    featureEn: "Pear-shaped body, small round face, pink nose with Y-mouth, long lop ears, big pom-pom tail",
  },
  bear: {
    name: "胖墩憨厚小熊",
    nameEn: "Chunky Bear",
    feature: "宽大浑圆熊头 + 奶油色前突大圆吻与大黑鼻 + 宽肩厚肚 + 半圆熊耳 + 大熊掌 + 小圆球尾",
    featureEn: "Wide round head, big cream muzzle with large black nose, broad chunky body, round ears, big paws, tiny ball tail",
  },
  dragon: {
    name: "圆肚幼龙",
    nameEn: "Baby Dragon",
    feature: "宽厚前突龙吻与小鼻孔 + 龙角 + 后脑至脊背渐变圆润背棘 + 一对轻扇小肉翼 + 粗壮微翘锥形龙尾 + 横纹圆肚皮",
    featureEn: "Wide snout with nostrils, horns, graded dorsal spikes from head to back, flapping mini wings, thick tapered tail, striped belly",
  },
  duck: {
    name: "蛋形胖鸭",
    nameEn: "Egg Duck",
    feature: "头身一体鹅蛋胖身 + 橙黄上下双片扁鸭喙 + 两撮呆毛（无兽耳）+ 贴身鸭翅 + 橙黄鸭掌 + 小翘尾羽",
    featureEn: "Egg-shaped merged head and body, wide two-piece orange bill, two head tufts (no mammal ears), flipper wings, webbed feet, perky tail feathers",
  },
  whale: {
    name: "云鲸精灵",
    nameEn: "Cloud Whale",
    feature: "头身相融水滴鲸体 + 浅色褶纹腹面 + 无兽耳（头顶净空）+ 圆鳍小手 + 后方翘起分叉月牙尾鳍",
    featureEn: "Merged teardrop whale body with pleated light belly, no ears (clear crown), round flipper hands, raised forked crescent fluke",
  },
  robot: {
    name: "复古 CRT 小机甲",
    nameEn: "Retro CRT Bot",
    feature: "圆角复古电视头 + 微发光 CRT 像素屏脸 + 侧面旋钮 + 球顶天线 + 圆角方块机身与胸口指示灯 + 机械钳爪",
    featureEn: "Rounded retro TV head with glowing CRT pixel face, side knobs, ball antenna, rounded box body with chest lights, mechanical pincer claws",
  },
};

/**
 * 物种骨架默认部位：仅当输入未显式指定该字段（且未继承同骨架的 basePreset）时生效，
 * 例如 `duck` 默认不长兽耳、默认鸭喙，`whale` 默认无兽耳 / 无额外尾巴（保留鲸尾鳍）。
 */
export const BODY_ARCHETYPE_DEFAULT_PARTS = {
  cat: {},
  capybara: { ears: "capy", mouth: "smile", tail: "none" },
  shiba: { ears: "fox", mouth: "cat", tail: "shiba" },
  bunny: { ears: "lop", mouth: "cat", tail: "bunny" },
  bear: { ears: "bear", mouth: "smile", tail: "bunny" },
  dragon: { ears: "dragon", mouth: "fang", tail: "dragon" },
  duck: { ears: "none", mouth: "beak", tail: "none" },
  whale: { ears: "none", mouth: "smile", tail: "none" },
  robot: { ears: "none", mouth: "smile", tail: "none" },
};

/** 非哺乳骨架（duck / whale）不渲染的兽耳类型。 */
export const MAMMAL_EAR_STYLES = ["cat", "bunny", "lop", "bear", "fox", "puppy", "panda", "mouse", "capy"];
/** 自带身体尾部雕塑的骨架会忽略这些“身体类”尾巴（背包 / 背后蝴蝶结 / 翅膀等背饰仍兼容）。 */
export const BODY_TAIL_STYLES = ["cat", "fox", "shiba", "bunny", "devil", "dragon", "mermaid"];
/** 带明显前突吻部 / 鸭喙的骨架：口罩会被吻部顶穿。 */
export const MUZZLE_BODY_ARCHETYPES = ["capybara", "shiba", "bear", "dragon", "duck"];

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
export const MAX_BLUEPRINT_JSON_BYTES = 16384;
export const MAX_SHARE_CODE_LENGTH = 4096;

/**
 * 工坊标准 3D 积木锚点：供 AI Agent 声明式挂载积木，避免裸算 XYZ 坐标导致遮脸或飞天。
 */
export const BLOCK_ANCHORS = {
  top: { attach: "head", x: 0, y: 0.72, z: 0.04 },
  forehead: { attach: "head", x: 0, y: 0.34, z: 0.62 },
  cheekL: { attach: "head", x: -0.48, y: -0.10, z: 0.60 },
  cheekR: { attach: "head", x: 0.48, y: -0.10, z: 0.60 },
  chest: { attach: "body", x: 0, y: 0.14, z: 0.72 },
  back: { attach: "body", x: 0, y: 0.16, z: -0.76 },
};

export const BLOCK_ANCHOR_NAMES = Object.keys(BLOCK_ANCHORS);

/** 声明式贴片数量上限与锚点微偏移上限（与 Rust `custom_pets.rs` 的 MAX_STAMPS / ANCHOR_OFFSET_LIMIT 一致）。 */
export const MAX_STAMPS = 8;
export const ANCHOR_OFFSET_LIMIT = 0.8;

export const AGENT_SAFE_RANGES = {
  headScale: [0.88, 1.18],
  bodyScale: [0.88, 1.12],
  chubbiness: [0.88, 1.24],
  headBodyRatio: [0.85, 1.35],
  lopMinEarSpread: 0.95,
  maxBlockSize: 0.42,
  maxBlockRadius: 1.35,
  maxPrimarySaturation: 0.72,
  primaryLightness: [0.16, 0.96],
  maxOutlineLightness: 0.26,
  minEyeContrastDeltaL: 0.28,
};

const TOP_CENTER_HATS = new Set([
  "beret",
  "orange",
  "sprout-leaf",
  "cap",
  "witch-hat",
  "tophat",
  "chef-hat",
  "santa-hat",
  "crown",
  "bow",
]);
const CAT_PHONES_CONFLICT_EARS = new Set(["cat", "fox", "bunny", "horns", "dragon"]);
const GLASSES_FACEWEAR = new Set(["round-glasses", "square-glasses", "sunglasses", "star-glasses", "monocle"]);
const CAP_CONFLICT_EARS = new Set(["bunny", "fox", "antenna", "horns", "dragon"]);
const MASK_CONFLICT_MOUTHS = new Set(["beak", "mustache", "tongue"]);
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const ARCH_RADII = {
  chubby: { headR: [0.76, 0.64, 0.64], bodyR: [0.84, 0.96, 0.72] },
  cat: { headR: [0.70, 0.57, 0.60], bodyR: [0.74, 0.94, 0.66] },
  tall: { headR: [0.68, 0.62, 0.58], bodyR: [0.64, 1.04, 0.58] },
  cube: { headR: [0.68, 0.62, 0.62], bodyR: [0.70, 0.90, 0.60] },
  pear: { headR: [0.74, 0.62, 0.66], bodyR: [0.86, 0.96, 0.74] },
  plush: { headR: [0.84, 0.68, 0.66], bodyR: [0.72, 0.84, 0.64] },
};

/**
 * 非 `cat` 物种骨架的基础头 / 身半径（单一事实源：3D 雕塑引擎与 Agent 积木包络护栏共用）。
 * `cat` 骨架继续使用 `body.archetype` 对应的 ARCH_RADII，保证旧蓝图渲染零变化。
 */
export const BODY_ARCHETYPE_RADII = {
  capybara: { headR: [0.70, 0.56, 0.62], bodyR: [0.86, 0.90, 0.72] },
  shiba: { headR: [0.74, 0.60, 0.62], bodyR: [0.80, 0.94, 0.68] },
  bunny: { headR: [0.64, 0.56, 0.58], bodyR: [0.86, 0.94, 0.70] },
  bear: { headR: [0.82, 0.66, 0.66], bodyR: [0.90, 0.94, 0.72] },
  dragon: { headR: [0.74, 0.62, 0.64], bodyR: [0.84, 0.96, 0.72] },
  duck: { headR: [0.66, 0.62, 0.64], bodyR: [0.88, 1.00, 0.76] },
  whale: { headR: [0.86, 0.72, 0.78], bodyR: [0.92, 0.84, 0.76] },
  robot: { headR: [0.80, 0.62, 0.60], bodyR: [0.76, 0.80, 0.64] },
};

export const DEFAULT_BLUEPRINT = {
  format: "vibepaw-pet",
  version: 2,
  id: "custom-pet",
  name: "原创小萌宠",
  author: "VibePaw Creator",
  body: {
    archetype: "chubby",
    bodyArchetype: "cat",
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
    body: { bodyArchetype: "shiba", archetype: "chubby", headScale: 1.04, bodyScale: 1.0, chubbiness: 1.08 },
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
    body: { bodyArchetype: "bear", archetype: "plush", headScale: 1.08, bodyScale: 1.02, chubbiness: 1.14 },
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
    body: { bodyArchetype: "capybara", archetype: "pear", headScale: 1.06, bodyScale: 1.02, chubbiness: 1.12 },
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
    body: { bodyArchetype: "bunny", archetype: "tall", headScale: 1.0, bodyScale: 0.96, chubbiness: 1.04 },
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
    body: { bodyArchetype: "cat", archetype: "cat", headScale: 1.02, bodyScale: 0.98, chubbiness: 1.04 },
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
    body: { bodyArchetype: "bear", archetype: "chubby", headScale: 1.04, bodyScale: 1.06, chubbiness: 1.15 },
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
    body: { bodyArchetype: "bear", archetype: "plush", headScale: 1.08, bodyScale: 0.98, chubbiness: 1.14 },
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
    body: { bodyArchetype: "shiba", archetype: "chubby", headScale: 1.02, bodyScale: 1.04, chubbiness: 1.12 },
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
    body: { bodyArchetype: "cat", archetype: "cat", headScale: 1.0, bodyScale: 0.96, chubbiness: 0.95 },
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
    body: { bodyArchetype: "whale", archetype: "chubby", headScale: 1.08, bodyScale: 0.94, chubbiness: 1.18 },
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
    body: { bodyArchetype: "cat", archetype: "cat", headScale: 1.04, bodyScale: 0.96, chubbiness: 1.0 },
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
    body: { bodyArchetype: "dragon", archetype: "chubby", headScale: 1.06, bodyScale: 1.02, chubbiness: 1.1 },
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
    body: { bodyArchetype: "cat", archetype: "cat", headScale: 1.02, bodyScale: 1.0, chubbiness: 1.0 },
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
    body: { bodyArchetype: "robot", archetype: "cube", headScale: 1.06, bodyScale: 0.96, chubbiness: 0.95 },
    colors: { primary: "#1e293b", secondary: "#94a3b8", accent: "#22d3ee", outline: "#090e1a", eye: "#22d3ee", cheek: "#38bdf8" },
    parts: {
      ears: "cat", earSize: 0.86, earSpread: 1.0, eyes: "round", mouth: "smile", blush: true, tail: "none",
      accessory: "none", accessoryColor: "#22d3ee", facewear: "none", facewearColor: "#22d3ee",
      outfit: "none", outfitColor: "#334155", pattern: "none", finish: "glossy",
    },
    blocks: [],
    keyboard: { board: "#0f172a", deck: "#1e293b", key: "#1f2937", mod: "#334155", accent: "#22d3ee", hit: "#a855f7" },
  },
  {
    id: "office-cat",
    category: "cyber",
    name: "极客打工猫",
    nameEn: "Geek Office Cat",
    author: "VibePaw Studio",
    body: { bodyArchetype: "cat", archetype: "cat", headScale: 1.04, bodyScale: 1.0, chubbiness: 1.06 },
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
    body: { bodyArchetype: "duck", archetype: "chubby", headScale: 1.04, bodyScale: 1.04, chubbiness: 1.14 },
    colors: { primary: "#fde047", secondary: "#fef9c3", accent: "#fb923c", outline: "#422006", eye: "#1c1917", cheek: "#fb7185" },
    parts: {
      ears: "none", earSize: 0.92, earSpread: 1.0, eyes: "round", mouth: "beak", blush: true, tail: "backpack",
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

function round2(n) {
  return Math.round(n * 100) / 100;
}

function clampNum(v, min, max, fallback) {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, round2(n)));
}

function cleanChoice(v, list, fallback) {
  return typeof v === "string" && list.includes(v) ? v : fallback;
}

function isPlainRecord(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function ownGet(obj, key) {
  if (!isPlainRecord(obj) || DANGEROUS_KEYS.has(key)) return undefined;
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

function bodyArchetypeInputs(raw) {
  return [
    ["body.bodyArchetype", ownGet(ownGet(raw, "body"), "bodyArchetype")],
    ["bodyArchetype", ownGet(raw, "bodyArchetype")],
    ["parts.bodyArchetype", ownGet(ownGet(raw, "parts"), "bodyArchetype")],
  ];
}

function utf8ByteLength(str) {
  return new TextEncoder().encode(str).length;
}

function sanitizeText(v, fallback, maxLen = 28) {
  if (typeof v !== "string") return fallback;
  const cleaned = v
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned ? cleaned.slice(0, maxLen) : fallback;
}

function hexToRgb(hex) {
  const clean = cleanHex(hex, "#000000");
  return {
    r: parseInt(clean.slice(1, 3), 16) / 255,
    g: parseInt(clean.slice(3, 5), 16) / 255,
    b: parseInt(clean.slice(5, 7), 16) / 255,
  };
}

function rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return { h, s, l };
}

function hslToHex(h, s, l) {
  const hh = ((h % 1) + 1) % 1;
  const ss = Math.max(0, Math.min(1, s));
  const ll = Math.max(0, Math.min(1, l));
  const hue2rgb = (p, q, t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  let r, g, b;
  if (ss === 0) {
    r = g = b = ll;
  } else {
    const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
    const p = 2 * ll - q;
    r = hue2rgb(p, q, hh + 1 / 3);
    g = hue2rgb(p, q, hh);
    b = hue2rgb(p, q, hh - 1 / 3);
  }
  const toByte = (x) => Math.max(0, Math.min(255, Math.round(x * 255))).toString(16).padStart(2, "0");
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function hexToHsl(hex) {
  const { r, g, b } = hexToRgb(hex);
  return rgbToHsl(r, g, b);
}

function softenDesignerToyColor(hex, label, warnings) {
  const hsl = hexToHsl(hex);
  const [minL, maxL] = AGENT_SAFE_RANGES.primaryLightness;
  const maxS = AGENT_SAFE_RANGES.maxPrimarySaturation;
  const needS = hsl.s > maxS;
  const needL = hsl.l < minL || hsl.l > maxL;
  if (!needS && !needL) return hex;
  // Soften slightly inside limits so 8-bit hex quantization never spills back over thresholds
  const targetS = needS ? Math.min(0.68, maxS - 0.02) : hsl.s;
  const targetL = Math.max(minL + 0.01, Math.min(maxL - 0.01, hsl.l));
  const next = hslToHex(hsl.h, targetS, targetL);
  warnings.push(
    `colors.${label}: softened harsh color ${hex} (S=${round2(hsl.s)}, L=${round2(hsl.l)}) -> ${next} for vinyl designer-toy harmony`,
  );
  return next;
}

function deriveDeepWarmOutline(primaryHex) {
  const hsl = hexToHsl(primaryHex);
  // Warm brown tint anchored around primary hue with L strictly <= 0.22 (<= 0.26)
  const warmH = hsl.s < 0.08 ? 0.07 : hsl.h;
  const outS = Math.min(0.45, Math.max(0.24, hsl.s * 0.68));
  const outL = Math.min(0.20, Math.max(0.11, hsl.l * 0.24));
  return hslToHex(warmH, outS, outL);
}

function ensureEyeContrast(eyeHex, primaryHex, secondaryHex, warnings) {
  const eyeHsl = hexToHsl(eyeHex);
  const priHsl = hexToHsl(primaryHex);
  const secHsl = hexToHsl(secondaryHex);
  const minDelta = AGENT_SAFE_RANGES.minEyeContrastDeltaL;
  const dPri = Math.abs(eyeHsl.l - priHsl.l);
  const dSec = Math.abs(eyeHsl.l - secHsl.l);
  if (dPri >= minDelta && dSec >= minDelta) return eyeHex;

  // Pick a target lightness maximizing contrast with both primary and secondary (prioritizing primary where eyes sit)
  const candidates = [
    { l: 0.08, s: Math.min(0.32, eyeHsl.s || 0.24) },
    { l: 0.04, s: Math.min(0.25, eyeHsl.s || 0.20) },
    { l: 0.92, s: Math.min(0.50, Math.max(0.25, eyeHsl.s)) },
    { l: 0.62, s: Math.min(0.68, Math.max(0.42, eyeHsl.s)) },
    { l: Math.max(0.05, Math.min(0.95, (priHsl.l + secHsl.l) / 2)), s: Math.min(0.62, Math.max(0.35, eyeHsl.s)) },
    { l: Math.max(0.05, Math.min(0.95, priHsl.l + 0.42)), s: Math.min(0.65, Math.max(0.38, eyeHsl.s)) },
    { l: Math.max(0.05, Math.min(0.95, priHsl.l - 0.42)), s: Math.min(0.35, eyeHsl.s || 0.22) },
  ];

  let bestHex = eyeHex;
  let bestScore = -1;
  for (const cand of candidates) {
    const h = cand.l < 0.2 ? (eyeHsl.s > 0.05 ? eyeHsl.h : 0.07) : (eyeHsl.s > 0.05 ? eyeHsl.h : priHsl.h);
    const hex = hslToHex(h, cand.s, cand.l);
    const actualL = hexToHsl(hex).l;
    const pDelta = Math.abs(actualL - priHsl.l);
    const sDelta = Math.abs(actualL - secHsl.l);
    const bothPass = pDelta >= minDelta && sDelta >= minDelta ? 1 : 0;
    const priPass = pDelta >= minDelta ? 1 : 0;
    const darkPref = actualL < 0.2 ? 0.02 : 0;
    const score = bothPass * 10 + priPass * 4 + Math.min(pDelta, sDelta) + pDelta * 0.25 + darkPref;
    if (score > bestScore) {
      bestScore = score;
      bestHex = hex;
    }
  }
  warnings.push(
    `colors.eye: boosted eye contrast ${eyeHex} -> ${bestHex} (ΔL vs primary=${round2(Math.abs(hexToHsl(bestHex).l - priHsl.l))}, vs secondary=${round2(Math.abs(hexToHsl(bestHex).l - secHsl.l))})`,
  );
  return bestHex;
}

/** 安全扫描上限：与 Rust `custom_pets.rs` 的 MAX_SCAN_DEPTH / MAX_SCAN_NODES 严格一致。 */
export const MAX_SCAN_DEPTH = 24;
export const MAX_SCAN_NODES = 4096;

/** 文本字段危险子串：与 Rust `custom_pets.rs` 的 DANGEROUS_SUBSTRINGS 严格一致。 */
const AGENT_DANGEROUS_SUBSTRINGS = [
  "<script", "</script", "javascript:", "data:", "<svg",
  "http://", "https://", "file://", "../", "..\\",
];

function auditRawSecurity(val, issues, path = "$", depth = 0, state = { nodes: 0 }) {
  state.nodes += 1;
  if (depth > MAX_SCAN_DEPTH) {
    issues.push(`security: depth limit ${MAX_SCAN_DEPTH} exceeded at ${path}`);
    return;
  }
  if (state.nodes > MAX_SCAN_NODES) {
    issues.push(`security: node limit ${MAX_SCAN_NODES} exceeded at ${path}`);
    return;
  }
  if (val === null || val === undefined) return;
  if (typeof val === "number") {
    if (!Number.isFinite(val)) {
      issues.push(`security: rejected non-finite number at ${path}`);
    }
    return;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed === "NaN" || trimmed === "Infinity" || trimmed === "-Infinity") {
      issues.push(`security: rejected non-finite numeric string "${trimmed}" at ${path}`);
    }
    return;
  }
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      auditRawSecurity(val[i], issues, `${path}[${i}]`, depth + 1, state);
    }
    return;
  }
  if (typeof val === "object") {
    const keys = Object.getOwnPropertyNames(val);
    for (const k of keys) {
      if (DANGEROUS_KEYS.has(k)) {
        issues.push(`security: stripped prototype-pollution key "${k}" at ${path}`);
        continue;
      }
      auditRawSecurity(val[k], issues, `${path}.${k}`, depth + 1, state);
    }
  }
}

function normalizeKeyboard(rawKb, baseKb = null) {
  const hasRaw = isPlainRecord(rawKb);
  const hasBase = isPlainRecord(baseKb);
  if (!hasRaw && !hasBase) return null;
  const src = hasRaw ? rawKb : {};
  const fb = hasBase ? baseKb : {};
  const kb = {
    board: cleanHex(ownGet(src, "board"), cleanHex(ownGet(fb, "board"), null)),
    deck: cleanHex(ownGet(src, "deck"), cleanHex(ownGet(fb, "deck"), null)),
    key: cleanHex(ownGet(src, "key"), cleanHex(ownGet(fb, "key"), null)),
    mod: cleanHex(ownGet(src, "mod"), cleanHex(ownGet(fb, "mod"), null)),
    accent: cleanHex(ownGet(src, "accent"), cleanHex(ownGet(fb, "accent"), null)),
    hit: cleanHex(ownGet(src, "hit"), cleanHex(ownGet(fb, "hit"), null)),
  };
  return Object.values(kb).some(Boolean) ? kb : null;
}

function normalizeBlock(raw, idx, { strictAgent = false, warnings = null } = {}) {
  if (!isPlainRecord(raw)) return null;
  const anchorName = ownGet(raw, "anchor");
  const anchorDef = typeof anchorName === "string" && Object.prototype.hasOwnProperty.call(BLOCK_ANCHORS, anchorName)
    ? BLOCK_ANCHORS[anchorName]
    : null;
  if (anchorName !== undefined && !anchorDef && warnings) {
    warnings.push(`blocks[${idx}].anchor: unknown anchor "${String(anchorName)}", falling back to raw coordinates`);
  }

  let attach;
  const rawAttach = ownGet(raw, "attach");
  if (rawAttach === "body" || rawAttach === "head") attach = rawAttach;
  else if (anchorDef) attach = anchorDef.attach;
  else attach = "head";

  let x, y, z;
  if (anchorDef) {
    const dx = clampNum(ownGet(raw, "dx") !== undefined ? ownGet(raw, "dx") : ownGet(raw, "x"), -0.8, 0.8, 0);
    const dy = clampNum(ownGet(raw, "dy") !== undefined ? ownGet(raw, "dy") : ownGet(raw, "y"), -0.8, 0.8, 0);
    const dz = clampNum(ownGet(raw, "dz") !== undefined ? ownGet(raw, "dz") : ownGet(raw, "z"), -0.8, 0.8, 0);
    x = clampNum(anchorDef.x + dx, -1.6, 1.6, anchorDef.x);
    y = clampNum(anchorDef.y + dy, -1.4, 1.6, anchorDef.y);
    z = clampNum(anchorDef.z + dz, -1.4, 1.4, anchorDef.z);
  } else {
    x = clampNum(ownGet(raw, "x"), -1.6, 1.6, 0);
    y = clampNum(ownGet(raw, "y"), -1.4, 1.6, 0.35);
    z = clampNum(ownGet(raw, "z"), -1.4, 1.4, 0.45);
  }

  const maxSize = strictAgent ? AGENT_SAFE_RANGES.maxBlockSize : 0.8;
  const rawSx = ownGet(raw, "sx");
  const rawSy = ownGet(raw, "sy");
  const rawSz = ownGet(raw, "sz");
  const sx = clampNum(rawSx, 0.04, maxSize, 0.16);
  const sy = clampNum(rawSy, 0.04, maxSize, 0.16);
  const sz = clampNum(rawSz, 0.04, maxSize, 0.16);
  if (strictAgent && warnings) {
    if (Number(rawSx) > maxSize || Number(rawSy) > maxSize || Number(rawSz) > maxSize) {
      warnings.push(`blocks[${idx}]: clamped oversized dimensions to <= ${maxSize} ([${sx}, ${sy}, ${sz}])`);
    }
  }

  const rawId = ownGet(raw, "id");
  const cleanId = typeof rawId === "string"
    ? rawId.replace(/[^a-zA-Z0-9_-]/g, "").trim().slice(0, 24)
    : "";

  const out = {
    id: cleanId || `blk-${idx + 1}`,
    attach,
    shape: cleanChoice(ownGet(raw, "shape"), BLOCK_SHAPES, "sphere"),
    x,
    y,
    z,
    sx,
    sy,
    sz,
    rx: clampNum(ownGet(raw, "rx"), -3.15, 3.15, 0),
    ry: clampNum(ownGet(raw, "ry"), -3.15, 3.15, 0),
    rz: clampNum(ownGet(raw, "rz"), -3.15, 3.15, 0),
    color: cleanHex(ownGet(raw, "color"), "#38bdf8"),
  };
  if (anchorDef) {
    // 无损保留声明式锚点：anchor + 生效微偏移 dx/dy/dz（x/y/z 为已展开的绝对坐标），
    // 再次归一化时优先读取 dx/dy/dz，保证 JS ↔ Rust 往返幂等、零二次偏移。
    out.anchor = anchorName;
    out.dx = round2(x - anchorDef.x);
    out.dy = round2(y - anchorDef.y);
    out.dz = round2(z - anchorDef.z);
  }
  return out;
}

/**
 * 护栏可能移动锚点积木：按最终坐标回写生效偏移；若偏移超出 ±0.8 则降级为纯绝对坐标积木，
 * 确保持久化后再次归一化（含 Rust `validate_blueprint`）结果与当前渲染完全一致。
 */
function finalizeAnchoredBlocks(blocks) {
  for (const blk of blocks) {
    if (typeof blk.anchor !== "string") continue;
    const def = BLOCK_ANCHORS[blk.anchor];
    if (!def) {
      delete blk.anchor;
      delete blk.dx;
      delete blk.dy;
      delete blk.dz;
      continue;
    }
    const dx = round2(blk.x - def.x);
    const dy = round2(blk.y - def.y);
    const dz = round2(blk.z - def.z);
    if (Math.abs(dx) > ANCHOR_OFFSET_LIMIT || Math.abs(dy) > ANCHOR_OFFSET_LIMIT || Math.abs(dz) > ANCHOR_OFFSET_LIMIT) {
      delete blk.anchor;
      delete blk.dx;
      delete blk.dy;
      delete blk.dz;
      continue;
    }
    blk.dx = dx;
    blk.dy = dy;
    blk.dz = dz;
  }
}

/**
 * 展开声明式贴片：返回 `{ blocks, stamps }`，其中 `stamps` 为可无损持久化的规范化贴片清单
 * （纯 ID 字符串或 `{ id, color }`）。若基础积木中已存在该贴片的物化积木（`<stampId>-1`），
 * 视为已展开、跳过重复物化，保证 JS ↔ Rust 多次归一化幂等。
 */
function expandStamps(rawStamps, warnings, existingIds = new Set()) {
  const out = [];
  const normalized = [];
  if (!Array.isArray(rawStamps)) return { blocks: out, stamps: normalized };
  if (rawStamps.length > MAX_STAMPS) {
    warnings?.push(`stamps: truncated ${rawStamps.length} stamps to MAX_STAMPS=${MAX_STAMPS}`);
  }
  const lim = Math.min(rawStamps.length, MAX_STAMPS);
  for (let i = 0; i < lim; i++) {
    const entry = rawStamps[i];
    const stampId = typeof entry === "string" ? entry : (isPlainRecord(entry) ? ownGet(entry, "id") : null);
    const colorOverride = isPlainRecord(entry) ? cleanHex(ownGet(entry, "color"), null) : null;
    const stamp = typeof stampId === "string" ? BLOCK_STAMPS.find((s) => s.id === stampId) : null;
    if (!stamp) {
      warnings?.push(`stamps[${i}]: unknown stamp "${String(stampId)}", skipped`);
      continue;
    }
    normalized.push(colorOverride ? { id: stamp.id, color: colorOverride } : stamp.id);
    if (existingIds.has(`${stamp.id}-1`)) continue;
    for (let j = 0; j < stamp.blocks.length; j++) {
      const b = stamp.blocks[j];
      out.push({
        id: `${stamp.id}-${j + 1}`,
        attach: b.attach,
        shape: b.shape,
        x: b.x,
        y: b.y,
        z: b.z,
        sx: b.sx,
        sy: b.sy,
        sz: b.sz,
        rx: b.rx,
        ry: b.ry,
        rz: b.rz,
        color: colorOverride || b.color,
      });
    }
  }
  return { blocks: out, stamps: normalized };
}

const MAMMAL_EAR_SET = new Set(MAMMAL_EAR_STYLES);
const BODY_TAIL_SET = new Set(BODY_TAIL_STYLES);
const MUZZLE_ARCH_SET = new Set(MUZZLE_BODY_ARCHETYPES);
const ROBOT_SCREEN_BLOCKERS = new Set([...GLASSES_FACEWEAR, "mask", "bandaid"]);

/**
 * 物种骨架防翻车护栏（仅 strictAgent）：
 * - duck / whale：清除兽耳（鸭保留两撮呆毛、鲸头顶净空，均兼容帽饰 / 皇冠 / 光环）；
 * - duck：嘴型统一为鸭喙（`beak`，`open` 视为张喙保留）；
 * - whale / duck：忽略身体类尾巴（保留鲸尾鳍 / 鸭尾羽，背包 / 翅膀 / 背后蝴蝶结仍兼容）；
 * - dragon：身体类尾巴与翅膀统一为自带龙尾 + 小肉翼（`dragon`）；
 * - robot：清除会穿过 CRT 屏幕的眼镜 / 口罩 / 创可贴与 `visor` 头饰（天线 / 帽子 / 耳机兼容）；
 * - capybara / shiba / bear / dragon / duck：清除会被前突吻部 / 鸭喙顶穿的口罩。
 */
function applyBodyArchetypeGuardrails(bp, warnings) {
  const arch = bp.body.bodyArchetype;
  if (!arch || arch === "cat") return;
  const p = bp.parts;
  if ((arch === "duck" || arch === "whale") && MAMMAL_EAR_SET.has(p.ears)) {
    warnings.push(`parts.ears: cleared mammal ears "${p.ears}" -> "none" because bodyArchetype "${arch}" has no animal ears (head crown stays clear for hats)`);
    p.ears = "none";
  }
  if (arch === "duck" && p.mouth !== "beak" && p.mouth !== "open") {
    warnings.push(`parts.mouth: "${p.mouth}" -> "beak" because bodyArchetype "duck" always sculpts a 3D duck bill`);
    p.mouth = "beak";
  }
  if ((arch === "whale" || arch === "duck") && BODY_TAIL_SET.has(p.tail)) {
    warnings.push(`parts.tail: "${p.tail}" -> "none" because bodyArchetype "${arch}" keeps its built-in ${arch === "whale" ? "crescent fluke" : "tail feathers"}`);
    p.tail = "none";
  }
  if (arch === "dragon" && p.tail !== "dragon" && (BODY_TAIL_SET.has(p.tail) || p.tail === "wings" || p.tail === "bat-wings")) {
    warnings.push(`parts.tail: "${p.tail}" -> "dragon" because bodyArchetype "dragon" keeps its built-in tapered tail and mini wings`);
    p.tail = "dragon";
  }
  if (arch === "robot") {
    if (ROBOT_SCREEN_BLOCKERS.has(p.facewear)) {
      warnings.push(`parts.facewear: cleared "${p.facewear}" -> "none" because bodyArchetype "robot" keeps its CRT screen face`);
      p.facewear = "none";
    }
    if (p.accessory === "visor") {
      warnings.push(`parts.accessory: cleared "visor" -> "none" because it would cover the robot CRT screen`);
      p.accessory = "none";
    }
  }
  if (MUZZLE_ARCH_SET.has(arch) && p.facewear === "mask") {
    warnings.push(`parts.facewear: cleared "mask" -> "none" because the protruding ${arch === "duck" ? "duck bill" : "muzzle"} of bodyArchetype "${arch}" would pierce it`);
    p.facewear = "none";
  }
}

function applyAgentGuardrails(bp, meta, warnings) {
  // 1. Designer-toy golden head/body ratio hard lock & lop/puppy ear interlock
  const [minH, maxH] = AGENT_SAFE_RANGES.headScale;
  const [minB, maxB] = AGENT_SAFE_RANGES.bodyScale;
  const [minC, maxC] = AGENT_SAFE_RANGES.chubbiness;
  const [minRatio, maxRatio] = AGENT_SAFE_RANGES.headBodyRatio;

  const origH = bp.body.headScale;
  const origB = bp.body.bodyScale;
  const origC = bp.body.chubbiness;

  bp.body.headScale = clampNum(origH, minH, maxH, 1.0);
  if (bp.body.headScale !== origH) {
    warnings.push(`body.headScale: clamped ${origH} -> ${bp.body.headScale} (recommended [${minH}, ${maxH}])`);
  }
  bp.body.bodyScale = clampNum(origB, minB, maxB, 1.0);
  if (bp.body.bodyScale !== origB) {
    warnings.push(`body.bodyScale: clamped ${origB} -> ${bp.body.bodyScale} (recommended [${minB}, ${maxB}])`);
  }
  bp.body.chubbiness = clampNum(origC, minC, maxC, 1.0);
  if (bp.body.chubbiness !== origC) {
    warnings.push(`body.chubbiness: clamped ${origC} -> ${bp.body.chubbiness} (recommended [${minC}, ${maxC}])`);
  }

  let ratio = bp.body.headScale / bp.body.bodyScale;
  if (ratio < minRatio) {
    const prevH = bp.body.headScale;
    const prevB = bp.body.bodyScale;
    let nextH = Math.min(maxH, round2(bp.body.bodyScale * minRatio));
    let nextB = bp.body.bodyScale;
    if (nextH / nextB < minRatio) {
      nextB = Math.max(minB, round2(nextH / minRatio));
    }
    if (nextH / nextB < minRatio) {
      nextH = Math.min(maxH, round2(nextH + 0.01));
    }
    bp.body.headScale = nextH;
    bp.body.bodyScale = nextB;
    warnings.push(
      `body.headScale/bodyScale: ratio ${round2(ratio)} < ${minRatio}, locked (${prevH}/${prevB}) -> (${nextH}/${nextB})`,
    );
  } else if (ratio > maxRatio) {
    const prevH = bp.body.headScale;
    const prevB = bp.body.bodyScale;
    let nextH = Math.max(minH, round2(bp.body.bodyScale * maxRatio));
    let nextB = bp.body.bodyScale;
    if (nextH / nextB > maxRatio) {
      nextB = Math.min(maxB, round2(nextH / maxRatio));
    }
    bp.body.headScale = nextH;
    bp.body.bodyScale = nextB;
    warnings.push(
      `body.headScale/bodyScale: ratio ${round2(ratio)} > ${maxRatio}, locked (${prevH}/${prevB}) -> (${nextH}/${nextB})`,
    );
  }

  if ((bp.parts.ears === "lop" || bp.parts.ears === "puppy") && bp.parts.earSpread < AGENT_SAFE_RANGES.lopMinEarSpread) {
    const prev = bp.parts.earSpread;
    bp.parts.earSpread = AGENT_SAFE_RANGES.lopMinEarSpread;
    warnings.push(
      `parts.earSpread: "${bp.parts.ears}" ears require earSpread >= ${AGENT_SAFE_RANGES.lopMinEarSpread} (${prev} -> ${bp.parts.earSpread}) to prevent head clipping`,
    );
  }

  // 1b. Body-archetype (species skeleton) anti-clipping guardrails (run first so species rules win over generic ones)
  applyBodyArchetypeGuardrails(bp, warnings);

  // 2. Four-group clipping / overlap mutual-exclusion auto-resolution
  // Group A: sprout ears vs centered top hats -> keep hat, set ears = "none"
  if (bp.parts.ears === "sprout" && TOP_CENTER_HATS.has(bp.parts.accessory)) {
    warnings.push(
      `parts.ears: downgraded "sprout" -> "none" because centered hat "${bp.parts.accessory}" occupies the crown`,
    );
    bp.parts.ears = "none";
  }
  // Group B: cat-phones vs tall upright ears / horns -> avoid double-ear / horn clip
  if (bp.parts.accessory === "cat-phones" && CAT_PHONES_CONFLICT_EARS.has(bp.parts.ears)) {
    warnings.push(
      `parts.accessory: cleared "cat-phones" -> "none" because native ears "${bp.parts.ears}" clip with built-in cat ears`,
    );
    bp.parts.accessory = "none";
  }
  // Group C: eyes: "visor" vs accessory: "visor" or glasses facewear -> keep eyes: "visor"
  if (bp.parts.eyes === "visor") {
    if (bp.parts.accessory === "visor") {
      warnings.push(`parts.accessory: cleared duplicate "visor" -> "none" because eyes is already "visor"`);
      bp.parts.accessory = "none";
    }
    if (GLASSES_FACEWEAR.has(bp.parts.facewear)) {
      warnings.push(
        `parts.facewear: cleared "${bp.parts.facewear}" -> "none" because glasses conflict with eyes: "visor"`,
      );
      bp.parts.facewear = "none";
    }
  }
  // Group D1: cap vs tall upright ears / horns -> clear cap to preserve species silhouette without dome piercing
  if (bp.parts.accessory === "cap" && CAP_CONFLICT_EARS.has(bp.parts.ears)) {
    warnings.push(
      `parts.accessory: cleared "cap" -> "none" because tall ears/horns "${bp.parts.ears}" pierce the cap dome`,
    );
    bp.parts.accessory = "none";
  }
  // Group D2: mask vs protruding mouth (beak / mustache / tongue) -> flatten mouth behind mask
  if (bp.parts.facewear === "mask" && MASK_CONFLICT_MOUTHS.has(bp.parts.mouth)) {
    warnings.push(
      `parts.mouth: adjusted "${bp.parts.mouth}" -> "flat" to prevent protruding through facewear "mask"`,
    );
    bp.parts.mouth = "flat";
  }

  // 3. Free blocks facial protection zone & anti-floating radial envelope
  const arch = BODY_ARCHETYPE_RADII[bp.body.bodyArchetype] || ARCH_RADII[bp.body.archetype] || ARCH_RADII.chubby;
  const hs = bp.body.headScale;
  const bs = bp.body.bodyScale;
  const ch = bp.body.chubbiness;
  const headRx = arch.headR[0] * hs * (0.9 + ch * 0.1);
  const headRy = arch.headR[1] * hs;
  const headRz = arch.headR[2] * hs * (0.9 + ch * 0.1);
  const bodyRx = arch.bodyR[0] * bs * ch;
  const bodyRy = arch.bodyR[1] * bs;
  const bodyRz = arch.bodyR[2] * bs * ch;

  const faceYMin = Math.min(-0.32, -0.32 * hs);
  const faceYMax = Math.max(0.24, 0.24 * hs);
  const faceXLimit = Math.min(headRx * 0.62, 0.46);

  for (let i = 0; i < bp.blocks.length; i++) {
    const blk = bp.blocks[i];
    // Facial protection box for head-attached blocks (covers eyes & mouth without clipping official cheekL/cheekR anchors at ±0.48)
    if (
      blk.attach === "head"
      && Math.abs(blk.x) < faceXLimit
      && blk.y >= faceYMin
      && blk.y <= faceYMax
      && blk.z > headRz * 0.65
    ) {
      const oldPos = `(${blk.x}, ${blk.y}, ${blk.z})`;
      if (Math.abs(blk.x) < headRx * 0.25) {
        blk.y = round2(Math.max(0.34, headRy * 0.56));
        blk.z = round2(Math.min(blk.z, Math.max(0.60, headRz * 0.96)));
      } else {
        const sgn = blk.x < 0 ? -1 : 1;
        blk.x = round2(sgn * Math.max(0.48, headRx * 0.66));
      }
      warnings.push(
        `blocks[${i}]: moved head block out of facial protection zone ${oldPos} -> (${blk.x}, ${blk.y}, ${blk.z})`,
      );
    }

    // Anti-floating radial envelope check
    const dist = Math.hypot(blk.x, blk.y, blk.z);
    if (dist > AGENT_SAFE_RANGES.maxBlockRadius) {
      const oldPos = `(${blk.x}, ${blk.y}, ${blk.z})`;
      const ux = blk.x / dist;
      const uy = blk.y / dist;
      const uz = blk.z / dist;
      const rx = blk.attach === "body" ? bodyRx : headRx;
      const ry = blk.attach === "body" ? bodyRy : headRy;
      const rz = blk.attach === "body" ? bodyRz : headRz;
      const envR = 1 / Math.max(1e-4, Math.hypot(ux / rx, uy / ry, uz / rz));
      const targetR = Math.min(1.22, envR + 0.14);
      blk.x = round2(ux * targetR);
      blk.y = round2(uy * targetR);
      blk.z = round2(uz * targetR);
      warnings.push(
        `blocks[${i}]: pulled floating block (r=${round2(dist)} > ${AGENT_SAFE_RANGES.maxBlockRadius}) ${oldPos} -> (${blk.x}, ${blk.y}, ${blk.z})`,
      );
    }
  }

  // 4. Designer-toy color softening & contrast guardrails
  bp.colors.primary = softenDesignerToyColor(bp.colors.primary, "primary", warnings);
  bp.colors.secondary = softenDesignerToyColor(bp.colors.secondary, "secondary", warnings);

  const outlineHsl = hexToHsl(bp.colors.outline);
  if (!meta.outlineExplicit || outlineHsl.l > AGENT_SAFE_RANGES.maxOutlineLightness) {
    const derived = deriveDeepWarmOutline(bp.colors.primary);
    if (derived !== bp.colors.outline) {
      warnings.push(
        !meta.outlineExplicit
          ? `colors.outline: auto-derived deep warm outline ${derived} from primary ${bp.colors.primary}`
          : `colors.outline: darkened pale outline ${bp.colors.outline} (L=${round2(outlineHsl.l)} > ${AGENT_SAFE_RANGES.maxOutlineLightness}) -> ${derived}`,
      );
      bp.colors.outline = derived;
    }
  }

  bp.colors.eye = ensureEyeContrast(bp.colors.eye, bp.colors.primary, bp.colors.secondary, warnings);
}

/**
 * 归一化角色蓝图：
 * - 默认 `normalizePetBlueprint(raw)` 100% 兼容旧调用，直接返回干净的 blueprint 对象；
 * - 支持 `basePreset`、`palettePreset`、`stamps`、`blocks[].anchor` 声明式快捷展开；
 * - 传入 `{ strictAgent: true, withWarnings: true }` 返回 `{ blueprint, warnings, errors }` 并执行全部 6 条防翻车硬护栏。
 */
export function normalizePetBlueprint(raw, options = {}) {
  const strictAgent = !!options?.strictAgent;
  const withWarnings = !!options?.withWarnings;
  const warnings = [];
  const errors = [];

  const finish = (bp) => (withWarnings ? { blueprint: bp, warnings, errors } : bp);

  if (raw === null || raw === undefined) {
    return finish(structuredClone(DEFAULT_BLUEPRINT));
  }

  let rawObj = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      errors.push("Input blueprint string is empty");
      return finish(structuredClone(DEFAULT_BLUEPRINT));
    }
    const vpMatch = trimmed.match(/vp1\.[A-Za-z0-9_-]+/);
    if (vpMatch && vpMatch[0].length > MAX_SHARE_CODE_LENGTH) {
      errors.push(`Share code exceeds ${MAX_SHARE_CODE_LENGTH} character limit (${vpMatch[0].length})`);
      return finish(structuredClone(DEFAULT_BLUEPRINT));
    }
    const bytes = utf8ByteLength(trimmed);
    if (bytes > MAX_BLUEPRINT_JSON_BYTES) {
      errors.push(`Blueprint JSON exceeds ${MAX_BLUEPRINT_JSON_BYTES} bytes (16 KB) limit (${bytes} bytes)`);
      return finish(structuredClone(DEFAULT_BLUEPRINT));
    }
    try {
      rawObj = JSON.parse(trimmed);
    } catch {
      errors.push("Blueprint input is not valid JSON");
      return finish(structuredClone(DEFAULT_BLUEPRINT));
    }
  } else if (typeof raw === "object") {
    try {
      const serialized = JSON.stringify(raw);
      if (typeof serialized === "string") {
        const bytes = utf8ByteLength(serialized);
        if (bytes > MAX_BLUEPRINT_JSON_BYTES) {
          errors.push(`Blueprint JSON exceeds ${MAX_BLUEPRINT_JSON_BYTES} bytes (16 KB) limit (${bytes} bytes)`);
          return finish(structuredClone(DEFAULT_BLUEPRINT));
        }
      }
    } catch {
      errors.push("Blueprint object cannot be serialized as pure JSON");
      return finish(structuredClone(DEFAULT_BLUEPRINT));
    }
  } else {
    errors.push("Blueprint input must be an object or JSON string");
    return finish(structuredClone(DEFAULT_BLUEPRINT));
  }

  if (!isPlainRecord(rawObj)) {
    errors.push("Blueprint root must be a JSON object");
    return finish(structuredClone(DEFAULT_BLUEPRINT));
  }

  // Audit raw object for prototype pollution keys & non-finite values without ever mutating prototypes.
  // strictAgent（AI Agent 通道）：与 Rust `custom_pets.rs` 100% 一致的硬拒绝——
  // 原型污染键 / 非有限数 / 深度与节点超限 / 危险文本负载一律进入 errors 并拒绝整份蓝图，
  // 绝不禁默警告放行；非 strict 模式保持原有“警告 + 清洗放行”行为。
  const secIssues = [];
  auditRawSecurity(rawObj, secIssues);
  if (strictAgent) {
    for (const field of ["name", "author"]) {
      const rawV = ownGet(rawObj, field);
      if (rawV === undefined) continue;
      if (typeof rawV !== "string") {
        secIssues.push(`security: ${field} must be a string`);
        continue;
      }
      if (rawV.includes("<") || rawV.includes(">")) {
        secIssues.push(`security: ${field} must not contain HTML angle brackets '<' or '>'`);
      }
      const lower = rawV.toLowerCase();
      for (const pat of AGENT_DANGEROUS_SUBSTRINGS) {
        if (lower.includes(pat)) {
          secIssues.push(`security: ${field} contains unsafe content '${pat}'`);
          break;
        }
      }
    }
  }
  for (const issue of secIssues) (strictAgent ? errors : warnings).push(issue);
  if (strictAgent && errors.length) {
    return finish(structuredClone(DEFAULT_BLUEPRINT));
  }

  // Resolve declarative basePreset & palettePreset layers into clean defaults
  const basePresetId = ownGet(rawObj, "basePreset");
  const basePreset = typeof basePresetId === "string"
    ? PET_PRESETS.find((p) => p.id === basePresetId) || null
    : null;
  if (basePresetId !== undefined && !basePreset) {
    warnings.push(`basePreset: unknown preset "${String(basePresetId)}", falling back to default`);
  }

  const palettePresetId = ownGet(rawObj, "palettePreset");
  const palettePreset = typeof palettePresetId === "string"
    ? QUICK_PALETTES.find((p) => p.id === palettePresetId) || null
    : null;
  if (palettePresetId !== undefined && !palettePreset) {
    warnings.push(`palettePreset: unknown palette "${String(palettePresetId)}", ignored`);
  }

  const baseBody = basePreset?.body || DEFAULT_BLUEPRINT.body;
  const baseColors = palettePreset?.colors || basePreset?.colors || DEFAULT_BLUEPRINT.colors;
  const baseParts = basePreset?.parts || DEFAULT_BLUEPRINT.parts;
  const baseAccColor = palettePreset?.accessoryColor || baseParts.accessoryColor || DEFAULT_BLUEPRINT.parts.accessoryColor;
  const baseFacewearColor = palettePreset?.facewearColor || baseParts.facewearColor || DEFAULT_BLUEPRINT.parts.facewearColor;
  const baseOutfitColor = palettePreset?.outfitColor || baseParts.outfitColor || DEFAULT_BLUEPRINT.parts.outfitColor;
  const baseKeyboard = palettePreset?.keyboard || basePreset?.keyboard || null;

  const rawId = ownGet(rawObj, "id");
  const idClean = typeof rawId === "string" ? rawId.trim().replace(/[^a-zA-Z0-9_-]/g, "") : "";
  const bodyIn = isPlainRecord(ownGet(rawObj, "body")) ? ownGet(rawObj, "body") : {};
  const colIn = isPlainRecord(ownGet(rawObj, "colors")) ? ownGet(rawObj, "colors") : {};
  const partIn = isPlainRecord(ownGet(rawObj, "parts")) ? ownGet(rawObj, "parts") : {};

  const speciesInputs = bodyArchetypeInputs(rawObj);
  if (strictAgent) {
    for (const [path, value] of speciesInputs) {
      if (value !== undefined && !BODY_ARCHETYPES.includes(value)) {
        errors.push(`${path} must be one of: ${BODY_ARCHETYPES.join(", ")}`);
      }
    }
    if (errors.length) return finish(structuredClone(DEFAULT_BLUEPRINT));
  }

  // Assemble blocks from raw.blocks (or basePreset.blocks if omitted) + expanded stamps
  const rawBlocksProp = ownGet(rawObj, "blocks");
  const baseBlocks = Array.isArray(rawBlocksProp)
    ? rawBlocksProp
    : (Array.isArray(basePreset?.blocks) ? basePreset.blocks : []);
  const existingBlockIds = new Set(
    baseBlocks
      .map((b) => (isPlainRecord(b) ? ownGet(b, "id") : null))
      .filter((v) => typeof v === "string"),
  );
  const { blocks: stampBlocks, stamps: normalizedStamps } = expandStamps(
    ownGet(rawObj, "stamps"),
    warnings,
    existingBlockIds,
  );
  const combinedRawBlocks = [...baseBlocks, ...stampBlocks];
  if (combinedRawBlocks.length > MAX_BLOCKS) {
    warnings.push(`blocks: truncated ${combinedRawBlocks.length} blocks to MAX_BLOCKS=${MAX_BLOCKS}`);
  }
  const blocks = combinedRawBlocks
    .slice(0, MAX_BLOCKS)
    .map((b, i) => normalizeBlock(b, i, { strictAgent, warnings }))
    .filter(Boolean);

  const rawBlush = ownGet(partIn, "blush");
  const blushVal = rawBlush !== undefined ? rawBlush !== false : baseParts.blush !== false;

  // 物种骨架：规范字段 body.bodyArchetype，兼容顶层 / parts 快捷输入；缺省回退 "cat"（旧蓝图 / 旧短码零破坏）。
  // basePreset 的骨架仅在输入未显式给出 body.archetype 时继承，确保旧版已保存（含完整 body）的蓝图仍按猫骨架还原。
  const rawBodyArch = speciesInputs.find(([, value]) => value !== undefined && value !== null)?.[1];
  const inheritedBodyArch = basePreset && ownGet(bodyIn, "archetype") === undefined
    ? cleanChoice(basePreset.body?.bodyArchetype, BODY_ARCHETYPES, DEFAULT_BODY_ARCHETYPE)
    : DEFAULT_BODY_ARCHETYPE;
  const bodyArchetype = cleanChoice(rawBodyArch, BODY_ARCHETYPES, inheritedBodyArch);
  if (rawBodyArch !== undefined && bodyArchetype !== rawBodyArch) {
    warnings.push(`body.bodyArchetype: unknown "${String(rawBodyArch)}", falling back to "${bodyArchetype}"`);
  }
  const presetSameArch = !!basePreset
    && cleanChoice(basePreset.body?.bodyArchetype, BODY_ARCHETYPES, DEFAULT_BODY_ARCHETYPE) === bodyArchetype;
  const speciesParts = presetSameArch ? {} : (BODY_ARCHETYPE_DEFAULT_PARTS[bodyArchetype] || {});
  const partFallback = (key) => (speciesParts[key] !== undefined ? speciesParts[key] : baseParts[key]);

  const rawKeyboard = ownGet(rawObj, "keyboard");
  const keyboardVal = rawKeyboard === null
    ? null
    : normalizeKeyboard(rawKeyboard, baseKeyboard);

  const bp = {
    format: "vibepaw-pet",
    version: 2,
    id: idClean ? idClean.slice(0, 32) : `pet-${Date.now().toString(36)}`,
    name: sanitizeText(ownGet(rawObj, "name"), basePreset?.name || "原创小萌宠", 28),
    author: sanitizeText(ownGet(rawObj, "author"), basePreset?.author || "VibePaw Creator", 28),
    body: {
      archetype: cleanChoice(ownGet(bodyIn, "archetype"), ARCHETYPES, baseBody.archetype),
      bodyArchetype,
      headScale: clampNum(ownGet(bodyIn, "headScale"), 0.72, 1.32, baseBody.headScale),
      bodyScale: clampNum(ownGet(bodyIn, "bodyScale"), 0.72, 1.32, baseBody.bodyScale),
      chubbiness: clampNum(ownGet(bodyIn, "chubbiness"), 0.78, 1.35, baseBody.chubbiness),
    },
    colors: {
      primary: cleanHex(ownGet(colIn, "primary"), baseColors.primary),
      secondary: cleanHex(ownGet(colIn, "secondary"), baseColors.secondary),
      accent: cleanHex(ownGet(colIn, "accent"), baseColors.accent),
      outline: cleanHex(ownGet(colIn, "outline"), baseColors.outline),
      eye: cleanHex(ownGet(colIn, "eye"), baseColors.eye),
      cheek: cleanHex(ownGet(colIn, "cheek"), baseColors.cheek),
    },
    parts: {
      ears: cleanChoice(ownGet(partIn, "ears"), EAR_STYLES, partFallback("ears")),
      earSize: clampNum(ownGet(partIn, "earSize"), 0.55, 1.55, baseParts.earSize),
      earSpread: clampNum(ownGet(partIn, "earSpread"), 0.65, 1.45, baseParts.earSpread),
      eyes: cleanChoice(ownGet(partIn, "eyes"), EYE_STYLES, partFallback("eyes")),
      mouth: cleanChoice(ownGet(partIn, "mouth"), MOUTH_STYLES, partFallback("mouth")),
      blush: blushVal,
      tail: cleanChoice(ownGet(partIn, "tail"), TAIL_STYLES, partFallback("tail")),
      accessory: cleanChoice(ownGet(partIn, "accessory"), WORKSHOP_ACCESSORIES, baseParts.accessory),
      accessoryColor: cleanHex(ownGet(partIn, "accessoryColor"), baseAccColor),
      facewear: cleanChoice(ownGet(partIn, "facewear"), FACEWEAR_STYLES, baseParts.facewear),
      facewearColor: cleanHex(ownGet(partIn, "facewearColor"), baseFacewearColor),
      outfit: cleanChoice(ownGet(partIn, "outfit"), OUTFIT_STYLES, baseParts.outfit),
      outfitColor: cleanHex(ownGet(partIn, "outfitColor"), baseOutfitColor),
      pattern: cleanChoice(ownGet(partIn, "pattern"), PATTERN_STYLES, baseParts.pattern),
      finish: cleanChoice(ownGet(partIn, "finish"), FINISH_STYLES, baseParts.finish),
    },
    blocks,
    keyboard: keyboardVal,
  };

  if (strictAgent) {
    const outlineExplicit = Boolean(
      cleanHex(ownGet(colIn, "outline"), null)
      || palettePreset?.colors?.outline
      || basePreset?.colors?.outline,
    );
    applyAgentGuardrails(bp, { outlineExplicit }, warnings);
  }
  finalizeAnchoredBlocks(bp.blocks);

  // 无损保留 P1-A 声明式来源字段（Rust `validate_blueprint` / custom-pets.json 同构保留）
  if (basePreset) bp.basePreset = basePreset.id;
  if (palettePreset) bp.palettePreset = palettePreset.id;
  if (normalizedStamps.length) bp.stamps = normalizedStamps;

  return finish(bp);
}

/**
 * AI Agent 专用防翻车归一化入口：开启全部 6 条护栏并返回 `{ blueprint, warnings, errors }`，
 * 便于 Agent 根据 `warnings` 进行多轮自纠或直接送入 3D 渲染与快照。
 */
export function normalizeAgentPetBlueprint(raw) {
  return normalizePetBlueprint(raw, { strictAgent: true, withWarnings: true });
}

/**
 * 单一事实源（Single Source of Truth）JSON Schema 构造器：
 * 直接由 `pet-blueprint.js` 枚举与安全护栏常量自动生成，供 Rust `get_pet_schema` 与 `SKILL.md` 直接复用。
 */
export function buildAgentBlueprintJsonSchema() {
  const hexColorSchema = {
    type: "string",
    pattern: "^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$",
  };
  const bodyArchetypeDesc = BODY_ARCHETYPES
    .map((id) => `${id} = ${BODY_ARCHETYPE_INFO[id].nameEn} / ${BODY_ARCHETYPE_INFO[id].name}: ${BODY_ARCHETYPE_INFO[id].featureEn}`)
    .join("; ");
  const bodyArchetypeSchema = {
    type: "string",
    enum: [...BODY_ARCHETYPES],
    default: DEFAULT_BODY_ARCHETYPE,
    description:
      `Species skeleton that re-sculpts head, muzzle/bill/CRT screen, torso, limbs and tail into a distinct silhouette. Defaults to "cat"; a declarative basePreset without body.archetype can supply its species. Legacy blueprints and vp1 codes stay unchanged. Values: ${bodyArchetypeDesc}.`,
  };
  const bodyArchetypeShortcut = {
    ...bodyArchetypeSchema,
    description: "Shortcut input for body.bodyArchetype (precedence: body.bodyArchetype > bodyArchetype > parts.bodyArchetype). Always normalized into body.bodyArchetype.",
  };
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "VibePaw 3D Pet Blueprint (AI Agent Declarative Schema)",
    description:
      "Declarative 3D designer-toy blueprint for VibePaw. Prefer starting from basePreset / palettePreset / stamps / block anchors, then overriding specific parts. All agent inputs pass 6 automatic anti-clipping, proportion, color-harmony, and security guardrails.",
    type: "object",
    additionalProperties: false,
    properties: {
      format: { type: "string", const: "vibepaw-pet", description: "Optional file marker; always 'vibepaw-pet'." },
      version: { type: "integer", enum: [1, 2], default: 2, description: "Optional blueprint version (normalized to 2)." },
      basePreset: {
        type: "string",
        enum: PET_PRESETS.map((p) => p.id),
        description: "Optional curated blind-box preset ID to use as the starting base before applying overrides.",
      },
      palettePreset: {
        type: "string",
        enum: QUICK_PALETTES.map((p) => p.id),
        description: "Optional harmonious color palette preset ID (applies colors, accessoryColor, outfitColor, facewearColor, and keyboard).",
      },
      stamps: {
        type: "array",
        maxItems: MAX_STAMPS,
        description: "Optional semantic 3D decorative stamp IDs (string or { id, color }) expanded into blocks.",
        items: {
          oneOf: [
            { type: "string", enum: BLOCK_STAMPS.map((s) => s.id) },
            {
              type: "object",
              additionalProperties: false,
              required: ["id"],
              properties: {
                id: { type: "string", enum: BLOCK_STAMPS.map((s) => s.id) },
                color: hexColorSchema,
              },
            },
          ],
        },
      },
      bodyArchetype: bodyArchetypeShortcut,
      id: { type: "string", maxLength: 32, pattern: "^[a-zA-Z0-9_-]*$" },
      name: { type: "string", maxLength: 28, description: "Pet display name (HTML/control chars stripped, max 28 chars)." },
      author: { type: "string", maxLength: 28, description: "Creator or Agent name (HTML/control chars stripped, max 28 chars)." },
      body: {
        type: "object",
        additionalProperties: false,
        properties: {
          archetype: {
            type: "string",
            enum: [...ARCHETYPES],
            default: "chubby",
            description: "Head/body proportion flavor of the classic cat skeleton (ignored by non-cat bodyArchetypes, which use their own sculpted proportions).",
          },
          bodyArchetype: bodyArchetypeSchema,
          headScale: {
            type: "number",
            minimum: AGENT_SAFE_RANGES.headScale[0],
            maximum: AGENT_SAFE_RANGES.headScale[1],
            default: 1.0,
            description: "Head scale (jointly locked with bodyScale so headScale / bodyScale ∈ [0.85, 1.35]).",
          },
          bodyScale: {
            type: "number",
            minimum: AGENT_SAFE_RANGES.bodyScale[0],
            maximum: AGENT_SAFE_RANGES.bodyScale[1],
            default: 1.0,
          },
          chubbiness: {
            type: "number",
            minimum: AGENT_SAFE_RANGES.chubbiness[0],
            maximum: AGENT_SAFE_RANGES.chubbiness[1],
            default: 1.0,
          },
        },
      },
      colors: {
        type: "object",
        additionalProperties: false,
        properties: {
          primary: { ...hexColorSchema, description: "Main body/head color (strictAgent softens S <= 0.72, L ∈ [0.16, 0.96])." },
          secondary: { ...hexColorSchema, description: "Belly/muzzle/paw color (strictAgent softens S <= 0.72, L ∈ [0.16, 0.96])." },
          accent: hexColorSchema,
          outline: { ...hexColorSchema, description: "Ink rim color (auto-derived deep warm outline L <= 0.26 if omitted or too pale)." },
          eye: { ...hexColorSchema, description: "Eye color (strictAgent ensures ΔL >= 0.28 against primary/secondary)." },
          cheek: hexColorSchema,
        },
      },
      parts: {
        type: "object",
        additionalProperties: false,
        properties: {
          bodyArchetype: bodyArchetypeShortcut,
          ears: {
            type: "string",
            enum: [...EAR_STYLES],
            default: "cat",
            description: "Defaults follow bodyArchetype when omitted (e.g. duck/whale/robot -> 'none', shiba -> 'fox', bunny -> 'lop'). duck/whale never render mammal ears.",
          },
          earSize: { type: "number", minimum: 0.55, maximum: 1.55, default: 1.0 },
          earSpread: {
            type: "number",
            minimum: 0.65,
            maximum: 1.45,
            default: 1.0,
            description: "Enforced >= 0.95 when ears is 'lop' or 'puppy'.",
          },
          eyes: { type: "string", enum: [...EYE_STYLES], default: "round" },
          mouth: {
            type: "string",
            enum: [...MOUTH_STYLES],
            default: "cat",
            description: "duck always sculpts a two-piece 3D bill ('beak'); robot draws the mouth as glowing pixels on its CRT screen.",
          },
          blush: { type: "boolean", default: true },
          tail: {
            type: "string",
            enum: [...TAIL_STYLES],
            default: "cat",
            description: "dragon/whale/duck keep their built-in sculpted tail (body tails are ignored; backpack/ribbon-back/wings stay compatible, except dragon which already has wings).",
          },
          accessory: { type: "string", enum: [...WORKSHOP_ACCESSORIES], default: "none" },
          accessoryColor: hexColorSchema,
          facewear: { type: "string", enum: [...FACEWEAR_STYLES], default: "none" },
          facewearColor: hexColorSchema,
          outfit: { type: "string", enum: [...OUTFIT_STYLES], default: "none" },
          outfitColor: hexColorSchema,
          pattern: { type: "string", enum: [...PATTERN_STYLES], default: "none" },
          finish: { type: "string", enum: [...FINISH_STYLES], default: "vinyl" },
        },
      },
      blocks: {
        type: "array",
        maxItems: MAX_BLOCKS,
        description: `Optional free 3D accent blocks (max ${MAX_BLOCKS}; strictAgent clamps size <= ${AGENT_SAFE_RANGES.maxBlockSize}, protects face zone, and pulls floating blocks with r > ${AGENT_SAFE_RANGES.maxBlockRadius} back to envelope).`,
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            id: { type: "string", maxLength: 24 },
            anchor: {
              type: "string",
              enum: [...BLOCK_ANCHOR_NAMES],
              description: "Semantic attachment anchor; add optional dx/dy/dz (or x/y/z) micro-offsets.",
            },
            attach: { type: "string", enum: ["head", "body"] },
            shape: { type: "string", enum: [...BLOCK_SHAPES], default: "sphere" },
            dx: { type: "number", minimum: -ANCHOR_OFFSET_LIMIT, maximum: ANCHOR_OFFSET_LIMIT },
            dy: { type: "number", minimum: -ANCHOR_OFFSET_LIMIT, maximum: ANCHOR_OFFSET_LIMIT },
            dz: { type: "number", minimum: -ANCHOR_OFFSET_LIMIT, maximum: ANCHOR_OFFSET_LIMIT },
            x: { type: "number", minimum: -1.6, maximum: 1.6 },
            y: { type: "number", minimum: -1.4, maximum: 1.6 },
            z: { type: "number", minimum: -1.4, maximum: 1.4 },
            sx: { type: "number", minimum: 0.04, maximum: AGENT_SAFE_RANGES.maxBlockSize, default: 0.16 },
            sy: { type: "number", minimum: 0.04, maximum: AGENT_SAFE_RANGES.maxBlockSize, default: 0.16 },
            sz: { type: "number", minimum: 0.04, maximum: AGENT_SAFE_RANGES.maxBlockSize, default: 0.16 },
            rx: { type: "number", minimum: -3.15, maximum: 3.15, default: 0 },
            ry: { type: "number", minimum: -3.15, maximum: 3.15, default: 0 },
            rz: { type: "number", minimum: -3.15, maximum: 3.15, default: 0 },
            color: hexColorSchema,
          },
        },
      },
      keyboard: {
        type: ["object", "null"],
        additionalProperties: false,
        properties: {
          board: hexColorSchema,
          deck: hexColorSchema,
          key: hexColorSchema,
          mod: hexColorSchema,
          accent: hexColorSchema,
          hit: hexColorSchema,
        },
      },
    },
    "x-guardrails": {
      maxJsonBytes: MAX_BLUEPRINT_JSON_BYTES,
      maxShareCodeLength: MAX_SHARE_CODE_LENGTH,
      maxBlocks: MAX_BLOCKS,
      maxStamps: MAX_STAMPS,
      anchorOffsetLimit: ANCHOR_OFFSET_LIMIT,
      safeRanges: { ...AGENT_SAFE_RANGES },
      blockAnchors: { ...BLOCK_ANCHORS },
      bodyArchetypes: Object.fromEntries(
        BODY_ARCHETYPES.map((id) => [id, { ...BODY_ARCHETYPE_INFO[id], defaultParts: { ...BODY_ARCHETYPE_DEFAULT_PARTS[id] } }]),
      ),
      bodyArchetypeRules: [
        { rule: "duck-whale-no-mammal-ears", bodyArchetypes: ["duck", "whale"], ears: [...MAMMAL_EAR_STYLES], resolution: "Clear ears to 'none' (duck keeps two head tufts; crown stays clear for hats/halo/crown)" },
        { rule: "duck-bill", bodyArchetypes: ["duck"], resolution: "mouth becomes 'beak' ('open' keeps an open bill)" },
        { rule: "built-in-tail", bodyArchetypes: ["whale", "duck"], tails: [...BODY_TAIL_STYLES], resolution: "Body tails become 'none' (whale fluke / duck tail feathers kept)" },
        { rule: "dragon-tail-wings", bodyArchetypes: ["dragon"], tails: [...BODY_TAIL_STYLES, "wings", "bat-wings"], resolution: "Tail becomes 'dragon' (built-in tapered tail + mini wings)" },
        { rule: "robot-crt-screen", bodyArchetypes: ["robot"], facewear: [...ROBOT_SCREEN_BLOCKERS], accessory: "visor", resolution: "Clear facewear/visor that would cover the CRT screen; antenna, hats and headphones stay compatible" },
        { rule: "muzzle-vs-mask", bodyArchetypes: [...MUZZLE_BODY_ARCHETYPES], facewear: "mask", resolution: "Clear mask pierced by the protruding muzzle/bill" },
      ],
      mutualExclusions: [
        { rule: "sprout-vs-top-hats", ears: ["sprout"], accessories: [...TOP_CENTER_HATS], resolution: "Keep hat, downgrade ears to 'none'" },
        { rule: "cat-phones-vs-tall-ears", accessory: "cat-phones", ears: [...CAT_PHONES_CONFLICT_EARS], resolution: "Clear accessory to 'none'" },
        { rule: "visor-eyes-vs-visor-or-glasses", eyes: "visor", accessory: "visor", facewear: [...GLASSES_FACEWEAR], resolution: "Keep eyes 'visor', clear conflicting visor/glasses" },
        { rule: "cap-vs-tall-ears", accessory: "cap", ears: [...CAP_CONFLICT_EARS], resolution: "Keep ears, clear cap to 'none'" },
        { rule: "mask-vs-protruding-mouth", facewear: "mask", mouths: [...MASK_CONFLICT_MOUTHS], resolution: "Keep mask, set mouth to 'flat'" },
      ],
    },
    examples: [
      {
        name: "抹茶奶泡柴",
        author: "AI Designer",
        basePreset: "shiba",
        palettePreset: "matcha-latte",
        parts: {
          accessory: "beret",
          facewear: "round-glasses",
          outfit: "scarf",
          finish: "vinyl",
        },
        stamps: ["chest-heart", { id: "cheek-stars", color: "#fde047" }],
        blocks: [
          { anchor: "forehead", shape: "star", dy: 0.02, sx: 0.11, sy: 0.11, sz: 0.07, color: "#fbbf24" },
        ],
      },
    ],
  };
}

/**
 * 序列化 `.vibepaw-pet.json`：自带项目署名与下载引导字段，文件传播即自带开源项目安利。
 */
export function serializePetBlueprint(raw) {
  const bp = normalizePetBlueprint(raw);
  const declarative = {};
  if (bp.basePreset) declarative.basePreset = bp.basePreset;
  if (bp.palettePreset) declarative.palettePreset = bp.palettePreset;
  if (Array.isArray(bp.stamps) && bp.stamps.length) declarative.stamps = bp.stamps;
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
    ...declarative,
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
    // b[4]：物种骨架（新增尾元素；旧解码器忽略、旧短码缺失时新解码器回退 "cat"）
    b: [bp.body.archetype, bp.body.headScale, bp.body.bodyScale, bp.body.chubbiness, bp.body.bodyArchetype || DEFAULT_BODY_ARCHETYPE],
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

export class InvalidBodyArchetypeError extends Error {
  constructor(field) {
    super(`${field}: expected a valid bodyArchetype (${BODY_ARCHETYPES.join(", ")})`);
    this.name = "InvalidBodyArchetypeError";
    this.field = field;
  }
}

function expandCompact(obj) {
  if (!isPlainRecord(obj)) return null;
  const b = ownGet(obj, "b");
  const compactBodyArchetype = Array.isArray(b) && Object.hasOwn(b, 4) ? b[4] : undefined;
  const species = bodyArchetypeInputs(obj);
  if (compactBodyArchetype !== undefined) species.push(["vp1.b[4]", compactBodyArchetype]);
  // Check every explicit alias before normalization can discard it or apply a fallback.
  for (const [path, value] of species) {
    if (value !== undefined && !BODY_ARCHETYPES.includes(value)) {
      throw new InvalidBodyArchetypeError(path);
    }
  }

  if (Array.isArray(b) && Array.isArray(obj.c) && Array.isArray(obj.p)) {
    const ext = Array.isArray(obj.e) ? obj.e : [];
    if (Array.isArray(obj.x) && obj.x.some((block) => block == null)) return null;
    return normalizePetBlueprint({
      format: "vibepaw-pet",
      version: 2,
      name: obj.n,
      author: obj.a,
      body: {
        archetype: b[0],
        bodyArchetype: compactBodyArchetype === undefined ? DEFAULT_BODY_ARCHETYPE : compactBodyArchetype,
        headScale: b[1],
        bodyScale: b[2],
        chubbiness: b[3],
      },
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
  if (
    ownGet(obj, "format") === "vibepaw-pet"
    || ownGet(obj, "body")
    || Object.hasOwn(obj, "bodyArchetype")
    || ownGet(obj, "colors")
    || ownGet(obj, "parts")
    || ownGet(obj, "basePreset")
    || ownGet(obj, "palettePreset")
    || ownGet(obj, "stamps")
  ) {
    const res = normalizePetBlueprint(obj, { withWarnings: true });
    return res.errors.length ? null : res.blueprint;
  }
  return null;
}

function parsePetJson(text) {
  if (utf8ByteLength(text) > MAX_BLUEPRINT_JSON_BYTES) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * 智能解析用户粘过来的任何角色分享内容：
 * 支持完整微信/QQ推广文案、浏览器工坊 URL (`#pet=vp1...` / `?pet=vp1...`)、`vibepaw://pet/vp1...`、裸 `vp1...` 短码，以及 `.vibepaw-pet.json` 原文。
 * Throws InvalidBodyArchetypeError for an explicit unknown species; returns null for unrecognized input.
 */
export function decodePetInput(input) {
  if (!input) return null;
  if (typeof input === "object") {
    return expandCompact(input);
  }
  const text = String(input).trim();
  if (!text) return null;
  // A code embedded in a JSON string field must not replace the JSON being imported.
  if (text.startsWith("{")) return expandCompact(parsePetJson(text));

  // 允许微信/QQ 复制时偶尔在 URL 中被折行或插入空白字符
  const codePattern = /vp1\.[A-Za-z0-9_-]+/;
  const candidates = [text.match(codePattern)?.[0], text.replace(/[\r\n\t]+/g, "").match(codePattern)?.[0]];
  for (const code of new Set(candidates)) {
    if (!code) continue;
    if (code.length > MAX_SHARE_CODE_LENGTH) return null;
    let parsed;
    try {
      parsed = parsePetJson(fromBase64Url(code.slice(4)));
    } catch {
      continue;
    }
    if (parsed !== null) return expandCompact(parsed);
  }
  return null;
}

/**
 * 从自由输入中提取工坊广场领养码：支持裸 `VP-XXXXXX` 与
 * `https://vibepaw.app/plaza?adopt=VP-XXXXXX` 分享链接（大小写归一）。
 */
export function extractPlazaCode(input) {
  const text = String(input || "").trim();
  if (!text || text.startsWith("{") || text.length > MAX_SHARE_CODE_LENGTH) return "";
  const m = text.match(/VP-[A-Za-z0-9]{6}/);
  if (!m) return "";
  const code = m[0].toUpperCase();
  return /^VP-[A-Z0-9]{6}$/.test(code) ? code : "";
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
