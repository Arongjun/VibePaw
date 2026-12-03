// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 3D 角色创意工坊（Workshop）通用角色蓝图架构：
 * - 完全基于参数化骨骼 + 自由 3D 积木组合，零外部重模型依赖（仅 1–3 KB JSON / 短码即可分享）
 * - 支持直接复制到微信/QQ的带推广链接文案，以及一键拖拽 `.vibepaw-pet.json` 导入桌面端
 */

import { ACCESSORY_TYPES } from "./theme-kit.js";

export const WORKSHOP_PUBLIC_URL = "https://arongjun.github.io/VibePaw/workshop.html";
export const REPO_PUBLIC_URL = "https://github.com/Arongjun/VibePaw";
export const RELEASES_PUBLIC_URL = "https://github.com/Arongjun/VibePaw/releases";

export const ARCHETYPES = ["chubby", "cat", "tall", "cube"];
export const EAR_STYLES = ["cat", "bunny", "lop", "bear", "fox", "horns", "antenna", "none"];
export const EYE_STYLES = ["round", "star", "happy", "visor", "sleepy"];
export const MOUTH_STYLES = ["cat", "smile", "open", "beak", "flat"];
export const TAIL_STYLES = ["cat", "fox", "bunny", "devil", "wings", "none"];
export const WORKSHOP_ACCESSORIES = [...ACCESSORY_TYPES, "bow", "beret"];
export const BLOCK_SHAPES = ["sphere", "box", "capsule", "cone", "torus", "star"];

export const DEFAULT_BLUEPRINT = {
  format: "vibepaw-pet",
  version: 1,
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
  },
  blocks: [],
  keyboard: null,
};

export const PET_PRESETS = [
  {
    id: "shiba",
    name: "元气柴犬",
    author: "VibePaw Studio",
    body: { archetype: "chubby", headScale: 1.04, bodyScale: 1.0, chubbiness: 1.08 },
    colors: { primary: "#eaa44f", secondary: "#fff7e8", accent: "#d97236", outline: "#2d1d12", eye: "#1b1410", cheek: "#ff857a" },
    parts: { ears: "fox", earSize: 0.92, earSpread: 1.05, eyes: "round", mouth: "cat", blush: true, tail: "fox", accessory: "none", accessoryColor: "#fbbf24" },
    blocks: [
      { id: "b1", attach: "head", shape: "sphere", x: -0.22, y: 0.24, z: 0.65, sx: 0.11, sy: 0.08, sz: 0.08, rx: 0, ry: 0, rz: 0, color: "#fff7e8" },
      { id: "b2", attach: "head", shape: "sphere", x: 0.22, y: 0.24, z: 0.65, sx: 0.11, sy: 0.08, sz: 0.08, rx: 0, ry: 0, rz: 0, color: "#fff7e8" },
    ],
    keyboard: { board: "#7c4a26", deck: "#b67746", key: "#fffaf0", mod: "#fde2b8", accent: "#f97316", hit: "#fde047" },
  },
  {
    id: "sakura-bunny",
    name: "樱花垂耳兔",
    author: "VibePaw Studio",
    body: { archetype: "tall", headScale: 1.0, bodyScale: 0.96, chubbiness: 1.04 },
    colors: { primary: "#ffd9e8", secondary: "#fff6fa", accent: "#ff7aa8", outline: "#4d2337", eye: "#2b1320", cheek: "#ff6b9d" },
    parts: { ears: "lop", earSize: 1.12, earSpread: 1.08, eyes: "star", mouth: "cat", blush: true, tail: "bunny", accessory: "bow", accessoryColor: "#ff5c93" },
    blocks: [],
    keyboard: { board: "#7a3b58", deck: "#c97a9e", key: "#fff5f8", mod: "#fbd3e2", accent: "#ff6b9d", hit: "#ffd166" },
  },
  {
    id: "cyber-bot",
    name: "像素机甲喵",
    author: "VibePaw Studio",
    body: { archetype: "cube", headScale: 1.06, bodyScale: 0.96, chubbiness: 0.95 },
    colors: { primary: "#1e293b", secondary: "#94a3b8", accent: "#22d3ee", outline: "#090e1a", eye: "#22d3ee", cheek: "#38bdf8" },
    parts: { ears: "antenna", earSize: 1.05, earSpread: 0.95, eyes: "visor", mouth: "flat", blush: false, tail: "cat", accessory: "headphones", accessoryColor: "#22d3ee" },
    blocks: [
      { id: "b1", attach: "head", shape: "box", x: 0, y: 0.88, z: 0.02, sx: 0.14, sy: 0.12, sz: 0.14, rx: 0, ry: 0.78, rz: 0, color: "#22d3ee" },
    ],
    keyboard: { board: "#0f172a", deck: "#1e293b", key: "#1f2937", mod: "#334155", accent: "#22d3ee", hit: "#a855f7" },
  },
  {
    id: "matcha-bear",
    name: "抹茶布丁熊",
    author: "VibePaw Studio",
    body: { archetype: "chubby", headScale: 1.04, bodyScale: 1.06, chubbiness: 1.15 },
    colors: { primary: "#95c48d", secondary: "#f8f5e6", accent: "#52794d", outline: "#233622", eye: "#1b2619", cheek: "#f6a58d" },
    parts: { ears: "bear", earSize: 1.05, earSpread: 1.04, eyes: "round", mouth: "smile", blush: true, tail: "bunny", accessory: "beret", accessoryColor: "#8b5e3c" },
    blocks: [],
    keyboard: { board: "#3f4f3c", deck: "#6b8462", key: "#f7f5eb", mod: "#d7e4c0", accent: "#e09f3e", hit: "#95d5b2" },
  },
  {
    id: "fox-spirit",
    name: "白狐仙君",
    author: "VibePaw Studio",
    body: { archetype: "cat", headScale: 1.0, bodyScale: 0.96, chubbiness: 0.95 },
    colors: { primary: "#f8fafc", secondary: "#fee2e2", accent: "#ef4444", outline: "#291820", eye: "#b91c1c", cheek: "#fb7185" },
    parts: { ears: "fox", earSize: 1.16, earSpread: 1.06, eyes: "happy", mouth: "cat", blush: true, tail: "fox", accessory: "halo", accessoryColor: "#f87171" },
    blocks: [
      { id: "b1", attach: "head", shape: "torus", x: 0, y: 0.62, z: -0.02, sx: 0.28, sy: 0.28, sz: 0.14, rx: 1.45, ry: 0, rz: 0, color: "#fca5a5" },
    ],
    keyboard: { board: "#4c1d24", deck: "#882936", key: "#fffafa", mod: "#fecdd3", accent: "#ef4444", hit: "#fbbf24" },
  },
  {
    id: "angel-cloud",
    name: "云朵小天使",
    author: "VibePaw Studio",
    body: { archetype: "chubby", headScale: 1.08, bodyScale: 0.94, chubbiness: 1.18 },
    colors: { primary: "#eef7ff", secondary: "#ffffff", accent: "#60a5fa", outline: "#264066", eye: "#1e3a5f", cheek: "#fda4af" },
    parts: { ears: "none", earSize: 1.0, earSpread: 1.0, eyes: "star", mouth: "open", blush: true, tail: "wings", accessory: "halo", accessoryColor: "#fde047" },
    blocks: [
      { id: "b1", attach: "head", shape: "star", x: -0.58, y: 0.66, z: 0.12, sx: 0.12, sy: 0.12, sz: 0.12, rx: 0, ry: 0, rz: 0.25, color: "#fde047" },
      { id: "b2", attach: "head", shape: "star", x: 0.58, y: 0.66, z: 0.12, sx: 0.12, sy: 0.12, sz: 0.12, rx: 0, ry: 0, rz: -0.25, color: "#fde047" },
    ],
    keyboard: { board: "#1e3a6e", deck: "#406bb5", key: "#ffffff", mod: "#dbeafe", accent: "#fde047", hit: "#7dd3fc" },
  },
  {
    id: "devil-imp",
    name: "暗夜小恶魔",
    author: "VibePaw Studio",
    body: { archetype: "cat", headScale: 1.02, bodyScale: 1.0, chubbiness: 1.0 },
    colors: { primary: "#4c1d95", secondary: "#ede9fe", accent: "#ec4899", outline: "#140826", eye: "#f43f5e", cheek: "#f472b6" },
    parts: { ears: "horns", earSize: 1.08, earSpread: 0.96, eyes: "round", mouth: "cat", blush: false, tail: "devil", accessory: "crown", accessoryColor: "#f43f5e" },
    blocks: [],
    keyboard: { board: "#1f1238", deck: "#392066", key: "#2b1a4a", mod: "#4c2c85", accent: "#ec4899", hit: "#a855f7" },
  },
  {
    id: "ducky",
    name: "Debug 小黄鸭",
    author: "VibePaw Studio",
    body: { archetype: "chubby", headScale: 1.04, bodyScale: 1.04, chubbiness: 1.14 },
    colors: { primary: "#fde047", secondary: "#fef9c3", accent: "#fb923c", outline: "#422006", eye: "#1c1917", cheek: "#fb7185" },
    parts: { ears: "antenna", earSize: 0.82, earSpread: 0.4, eyes: "round", mouth: "beak", blush: true, tail: "bunny", accessory: "headphones", accessoryColor: "#f97316" },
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
  const rawBlocks = Array.isArray(raw.blocks) ? raw.blocks.slice(0, 16) : [];
  const blocks = rawBlocks.map((b, i) => normalizeBlock(b, i)).filter(Boolean);

  return {
    format: "vibepaw-pet",
    version: 1,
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
    version: 1,
    poweredBy: "VibePaw — Open-Source 3D Desktop Keyboard & Mouse Pet & AI Companion",
    workshopUrl: WORKSHOP_PUBLIC_URL,
    downloadUrl: RELEASES_PUBLIC_URL,
    howToUse: "免费下载开源 3D 桌面键鼠宠 VibePaw 后，直接将此文件拖进宠物窗口或粘贴分享链接即可变身！",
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
      `💻 Free & Open-Source (macOS / Windows): ${REPO_PUBLIC_URL}`,
    ].join("\n");
  }
  return [
    `🐾 我在 VibePaw 3D 创意工坊捏了一只「${bp.name}」！`,
    `✨ 点链接立刻在浏览器敲键盘互动；整段复制粘贴到开源桌面宠「VibePaw」里就能直接养在桌面（支持 macOS / Windows）：`,
    `🔗 ${url}`,
    `⭐ 开源项目免费下载：${REPO_PUBLIC_URL}`,
  ].join("\n");
}

function expandCompact(obj) {
  if (!obj || typeof obj !== "object") return null;
  if (Array.isArray(obj.b) && Array.isArray(obj.c) && Array.isArray(obj.p)) {
    return normalizePetBlueprint({
      format: "vibepaw-pet",
      version: 1,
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

  const vpMatch = text.match(/vp1\.[A-Za-z0-9_-]+/);
  if (vpMatch) {
    try {
      const jsonStr = fromBase64Url(vpMatch[0].slice(4));
      return expandCompact(JSON.parse(jsonStr));
    } catch {
      // fall through to JSON attempt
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
