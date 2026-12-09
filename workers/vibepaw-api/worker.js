// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw `api.vibepaw.app` — zero-cost Cloudflare Worker (Workers free + D1 free + KV free).
 *
 * Routes:
 * - GET  /api/v1/plaza/pets?sort=popular|latest&q=&page=&limit=   -> paged active plaza pets (s-maxage=60)
 * - GET  /api/v1/plaza/pets/:code                                 -> pet metadata + sanitized blueprint
 * - POST /api/v1/plaza/pets                                       -> publish a validated v2 blueprint (VP-XXXXXX)
 * - POST /api/v1/plaza/pets/:code/like|adopt|report               -> salted-fingerprint deduped counters
 * - POST /api/v1/presence/hb                                      -> anonymous heartbeat {sid, petKind}
 * - GET  /api/v1/presence/stats                                   -> KV-only global presence stats (0 D1 reads)
 * - GET  /api/v1/health                                           -> liveness probe
 * - Cron (every 10 min)                                           -> heartbeat GC + KV stats:latest publish
 *
 * Hard guarantees:
 * - 100% parameterized SQL — user input is NEVER interpolated into SQL text.
 * - CORS is locked to https://vibepaw.app (+ explicit EXTRA_ALLOWED_ORIGINS); write routes never return "*".
 * - v2 blueprint strict whitelist validation mirrors src-tauri/src/custom_pets.rs:
 *   <=16 KiB, recursive __proto__/constructor/prototype rejection, non-finite number rejection,
 *   depth/node scan caps, <> / control-char stripping, HTML/SVG/JS/URL/path payload rejection.
 * - No raw IP is ever persisted: voters & rate buckets use server-side daily-salted SHA-256.
 * - 50% free-tier circuit breaker protects dl.vibepaw.app budget first.
 */

export const PLAZA_CODE_RE = /^VP-[A-Z0-9]{6}$/;
// Code alphabet excludes visually ambiguous 0/O/1/I.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const MAX_REQUEST_BODY_BYTES = 20 * 1024;
export const MAX_BLUEPRINT_BYTES = 16 * 1024;
export const MAX_SCAN_DEPTH = 24;
export const MAX_SCAN_NODES = 4096;
export const MAX_BLOCKS = 24;
export const MAX_STAMPS = 8;
export const ANCHOR_OFFSET_LIMIT = 0.8;

export const PLAZA_PAGE_LIMIT_MAX = 24;
export const SHARE_BASE_URL = "https://vibepaw.app";
export const PLAZA_CACHE_CONTROL = "public, max-age=30, s-maxage=60";

// Publish rate limits (per salted IP fingerprint).
export const PUBLISH_HOURLY_LIMIT = 5;
export const PUBLISH_DAILY_LIMIT = 15;
export const ACTION_DAILY_LIMIT = 500;

// Presence heartbeat tuning.
export const HEARTBEAT_EXPIRY_MS = 90 * 60 * 1000; // GC >90min rows
export const PRESENCE_ACTIVE_WINDOW_MS = 65 * 60 * 1000; // "online" = beat within last 65min
export const HB_BASE_NEXT_SEC = 1800; // 30min
export const HB_MAX_NEXT_SEC = 3600; // 60min
export const HB_DEGRADED_NEXT_SEC = 3600;
export const HB_DEGRADED_SAMPLE_RATE = 0.25;
export const HB_PAUSE_SEC = 21600; // 6h hard circuit-break

// Free-tier circuit breaker: D1 free = ~100k writes/day; hard-stop writes at 50%.
export const FREE_TIER_DAILY_WRITES = 100_000;
export const WRITE_BUDGET_HARD = Math.floor(FREE_TIER_DAILY_WRITES * 0.5); // 50k
export const WRITE_BUDGET_DEGRADE = Math.floor(WRITE_BUDGET_HARD * 0.8); // 40k

export const BUILTIN_PET_KINDS = Object.freeze([
  "cat",
  "dimo",
  "doll",
  "usagi",
  "hellokitty",
  "rilakkuma",
  "capybara",
]);
export const ALLOWED_PET_KINDS = Object.freeze([...BUILTIN_PET_KINDS, "custom"]);

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const DANGEROUS_SUBSTRINGS = [
  "<script",
  "</script",
  "javascript:",
  "data:",
  "<svg",
  "http://",
  "https://",
  "file://",
  "../",
  "..\\",
];

/* ------------------------------ blueprint enums (mirror custom_pets.rs) ------------------------------ */

const ARCHETYPES = ["chubby", "cat", "tall", "cube", "pear", "plush"];
const EAR_STYLES = [
  "cat", "bunny", "lop", "bear", "fox", "puppy", "panda", "mouse", "capy", "horns", "dragon",
  "antenna", "sprout", "none",
];
const EYE_STYLES = [
  "round", "sparkle", "star", "heart", "happy", "wink", "cat", "dot", "angry", "visor", "sleepy",
];
const MOUTH_STYLES = [
  "cat", "smile", "open", "fang", "tongue", "beak", "mustache", "kiss", "wavy", "flat",
];
const TAIL_STYLES = [
  "cat", "fox", "shiba", "bunny", "devil", "dragon", "mermaid", "wings", "bat-wings", "backpack",
  "ribbon-back", "none",
];
const WORKSHOP_ACCESSORIES = [
  "none", "headphones", "visor", "halo", "crown", "bow", "ribbon-side", "beret", "orange",
  "sprout-leaf", "flower", "cap", "witch-hat", "tophat", "chef-hat", "santa-hat", "cat-phones",
];
const FACEWEAR_STYLES = [
  "none", "round-glasses", "square-glasses", "sunglasses", "star-glasses", "monocle", "bandaid",
  "mask",
];
const OUTFIT_STYLES = [
  "none", "scarf", "bowtie", "bell-collar", "tie", "bib", "cape", "overalls", "hoodie",
];
const PATTERN_STYLES = [
  "none", "panda", "calico", "tabby", "tuxedo", "spots", "heart-belly", "star-belly",
];
const FINISH_STYLES = ["vinyl", "matte", "glossy", "flat"];
const BLOCK_SHAPES = ["sphere", "box", "capsule", "cone", "torus", "star", "heart", "cylinder"];
const BLOCK_ATTACHES = ["head", "body"];
const BASE_PRESET_IDS = [
  "shiba", "panda-bao", "yuzu-capy", "sakura-bunny", "ragdoll-cat", "matcha-bear",
  "strawberry-bear", "corgi-pup", "fox-spirit", "angel-cloud", "witch-kitty", "dragon-baby",
  "devil-imp", "cyber-bot", "office-cat", "ducky",
];
const PALETTE_PRESET_IDS = [
  "caramel-honey", "sakura-peach", "matcha-latte", "capy-yuzu", "blueberry-milk", "cyber-aurora",
  "panda-ink", "midnight-violet", "mint-glacier", "vanilla-cream",
];
const BLOCK_STAMP_IDS = [
  "chest-heart", "cheek-stars", "forehead-gem", "floating-orbs", "eyebrow-dots", "mini-ribbon",
];
const BLOCK_ANCHOR_DEFS = {
  top: ["head", 0.0, 0.72, 0.04],
  forehead: ["head", 0.0, 0.34, 0.62],
  cheekL: ["head", -0.48, -0.1, 0.6],
  cheekR: ["head", 0.48, -0.1, 0.6],
  chest: ["body", 0.0, 0.14, 0.72],
  back: ["body", 0.0, 0.16, -0.76],
};
const BLOCK_ANCHOR_NAMES = Object.keys(BLOCK_ANCHOR_DEFS);

/* ------------------------------ shared helpers ------------------------------ */

function getNowMs(env) {
  return typeof env?.now === "function" ? env.now() : Date.now();
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function utf8ByteLength(str) {
  return new TextEncoder().encode(str).length;
}

function dayKey(nowMs) {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}

function hourKey(nowMs) {
  return `${dayKey(nowMs)}${String(new Date(nowMs).getUTCHours()).padStart(2, "0")}`;
}

/**
 * Daily-salted anonymous fingerprint. The server salt rotates per UTC day by
 * hashing `VOTER_SALT + day`, so raw IPs are never persisted and cross-day
 * linkage is impossible.
 */
export async function saltedFingerprint(env, ip, scope = "") {
  const secret = typeof env?.VOTER_SALT === "string" && env.VOTER_SALT ? env.VOTER_SALT : "vibepaw-api-dev-salt";
  const daySalt = await sha256Hex(`${secret}:${dayKey(getNowMs(env))}`);
  return sha256Hex(`${daySalt}:${scope}:${ip || "noip"}`);
}

function generatePlazaCode(randomBytes) {
  let code = "VP-";
  for (const b of randomBytes) {
    code += CODE_ALPHABET[b % CODE_ALPHABET.length];
  }
  return code;
}

/* ------------------------------ CORS ------------------------------ */

export function allowedOrigins(env) {
  const extra = typeof env?.EXTRA_ALLOWED_ORIGINS === "string" && env.EXTRA_ALLOWED_ORIGINS.trim()
    ? env.EXTRA_ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)
    : [];
  return new Set(["https://vibepaw.app", ...extra]);
}

export function isAllowedOrigin(origin, env) {
  if (typeof origin !== "string" || !origin) return false;
  return allowedOrigins(env).has(origin);
}

function corsHeaders(request, env, { methods = "GET, HEAD, POST, OPTIONS", headers = "Content-Type" } = {}) {
  const origin = request.headers.get("Origin");
  const out = {
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": headers,
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
  if (origin && isAllowedOrigin(origin, env)) {
    out["Access-Control-Allow-Origin"] = origin;
  }
  return out;
}

function jsonResponse(request, env, body, { status = 200, cacheControl = "no-store", extraHeaders = {} } = {}) {
  const text = `${JSON.stringify(body)}\n`;
  return new Response(text, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
      ...corsHeaders(request, env),
      ...extraHeaders,
    },
  });
}

function errorResponse(request, env, status, error, extra = {}) {
  return jsonResponse(request, env, { ok: false, error, ...extra }, { status });
}

/* ------------------------------ blueprint validation (Rust mirror) ------------------------------ */

function isPlainRecord(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function isZeroWidth(cp) {
  return (
    cp === 0x200b || cp === 0x200c || cp === 0x200d || cp === 0x200e || cp === 0x200f ||
    (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2060 && cp <= 0x206f) || cp === 0xfeff
  );
}

/** Recursive bounded scan: depth<=24, nodes<=4096, reject dangerous keys & non-finite numbers. */
function scanForbiddenBounded(val, path, depth, state, errors) {
  state.nodes += 1;
  if (depth > MAX_SCAN_DEPTH) {
    errors.push(`嵌套深度超过 ${MAX_SCAN_DEPTH} 层上限（路径: ${path}）`);
    return;
  }
  if (state.nodes > MAX_SCAN_NODES) {
    errors.push(`节点数量超过 ${MAX_SCAN_NODES} 上限（路径: ${path}）`);
    return;
  }
  if (typeof val === "number" && !Number.isFinite(val)) {
    errors.push(`非有限数字已拒绝（路径: ${path}）`);
    return;
  }
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      scanForbiddenBounded(val[i], `${path}[${i}]`, depth + 1, state, errors);
    }
    return;
  }
  if (isPlainRecord(val)) {
    // A JS literal `__proto__` key mutates the real prototype instead of becoming
    // an enumerable key, so also reject any non-standard prototype outright.
    const proto = Object.getPrototypeOf(val);
    if (proto !== Object.prototype && proto !== null) {
      errors.push(`非标准原型对象已拒绝（路径: ${path}）`);
      return;
    }
    for (const k of Object.keys(val)) {
      if (FORBIDDEN_KEYS.has(k)) {
        errors.push(`禁止危险键名 '${k}'（路径: ${path}）`);
        continue;
      }
      scanForbiddenBounded(val[k], path ? `${path}.${k}` : k, depth + 1, state, errors);
    }
  }
}

function sanitizeTextField(raw, field, maxChars, errors) {
  if (typeof raw !== "string") {
    errors.push(`${field} 必须是字符串`);
    return null;
  }
  const lower = raw.toLowerCase();
  if (raw.includes("<") || raw.includes(">")) {
    errors.push(`${field} 不可包含 HTML 尖括号 '<' 或 '>'`);
    return null;
  }
  for (const pat of DANGEROUS_SUBSTRINGS) {
    if (lower.includes(pat)) {
      errors.push(`${field} 包含不安全内容 '${pat}'，已拒绝`);
      return null;
    }
  }
  const cleaned = [...raw]
    .filter((ch) => {
      const cp = ch.codePointAt(0);
      const isControl = (cp < 0x20) || (cp >= 0x7f && cp <= 0x9f);
      return !isControl && !isZeroWidth(cp);
    })
    .join("")
    .trim()
    .slice(0, maxChars);
  return cleaned || null;
}

function sanitizeIdField(raw, field, maxChars, errors) {
  const cleaned = sanitizeTextField(raw, field, maxChars, errors);
  if (cleaned === null) return null;
  const safe = [...cleaned].filter((c) => /[a-zA-Z0-9_-]/.test(c)).join("").slice(0, maxChars);
  if (!safe) {
    errors.push(`${field} 仅支持字母、数字、'-' 与 '_'`);
    return null;
  }
  return safe;
}

function isValidHex6(s) {
  return /^#[0-9a-fA-F]{6}$/.test(s);
}

function cleanHexColor(s) {
  if (typeof s !== "string") return null;
  const t = s.trim();
  if (isValidHex6(t)) return t.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(t)) {
    return `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}`.toLowerCase();
  }
  return null;
}

function validateColor(obj, key, path, fallback, errors) {
  if (!isPlainRecord(obj)) return fallback;
  const val = obj[key];
  if (val === undefined || val === null) return fallback;
  if (typeof val !== "string") {
    errors.push(`${path} 必须是 #RRGGBB 格式颜色字符串`);
    return fallback;
  }
  const trimmed = val.trim();
  if (!isValidHex6(trimmed)) {
    errors.push(`${path} 颜色格式无效 '${trimmed}'，必须严格匹配 ^#[0-9a-fA-F]{6}$`);
    return fallback;
  }
  return trimmed.toLowerCase();
}

function validateOptColor(obj, key, path, errors) {
  const val = obj[key];
  if (val === undefined || val === null) return null;
  if (typeof val !== "string") {
    errors.push(`${path} 必须是 #RRGGBB 格式颜色字符串或 null`);
    return null;
  }
  const trimmed = val.trim();
  if (!isValidHex6(trimmed)) {
    errors.push(`${path} 颜色格式无效 '${trimmed}'，必须严格匹配 ^#[0-9a-fA-F]{6}$`);
    return null;
  }
  return trimmed.toLowerCase();
}

function validateChoice(obj, key, path, allowed, fallback, errors) {
  if (!isPlainRecord(obj)) return fallback;
  const val = obj[key];
  if (val === undefined || val === null) return fallback;
  if (typeof val !== "string") {
    errors.push(`${path} 必须是字符串枚举`);
    return fallback;
  }
  if (!allowed.includes(val)) {
    errors.push(`${path} 枚举值无效 '${val}'，允许值: ${allowed.join(", ")}`);
    return fallback;
  }
  return val;
}

function validateNumber(obj, key, path, min, max, fallback, errors, warnings) {
  if (!isPlainRecord(obj)) return fallback;
  const val = obj[key];
  if (val === undefined || val === null) return fallback;
  if (typeof val !== "number" || !Number.isFinite(val)) {
    errors.push(`${path} 必须是有限数字`);
    return fallback;
  }
  const clamped = round2(Math.min(max, Math.max(min, val)));
  if (val < min || val > max) {
    warnings.push(`${path}=${val} 超出推荐范围 [${min}, ${max}]，已收敛为 ${clamped}`);
  }
  return clamped;
}

function objOrNull(root, key, label, errors) {
  const val = root[key];
  if (val === undefined || val === null) return null;
  if (!isPlainRecord(val)) {
    errors.push(`${label} 必须是 JSON 对象`);
    return null;
  }
  return val;
}

/**
 * Strict v2 whitelist validation mirroring src-tauri/src/custom_pets.rs
 * `validate_blueprint_value`. Returns { valid, errors, warnings, normalized }.
 */
export function validateBlueprintValue(raw) {
  const errors = [];
  const warnings = [];
  const byteSize = utf8ByteLength(JSON.stringify(raw ?? null));

  if (!isPlainRecord(raw)) {
    errors.push("蓝图根节点必须是 JSON 对象");
    return { valid: false, errors, warnings, normalized: null, byteSize };
  }
  if (byteSize > MAX_BLUEPRINT_BYTES) {
    errors.push(`蓝图体积过大 (${byteSize} 字节)，安全上限为 ${MAX_BLUEPRINT_BYTES} 字节 (16 KiB)`);
    return { valid: false, errors, warnings, normalized: null, byteSize };
  }

  scanForbiddenBounded(raw, "root", 0, { nodes: 0 }, errors);

  if (raw.format !== undefined && raw.format !== "vibepaw-pet") {
    errors.push("format 字段必须为 'vibepaw-pet'");
  }
  if (raw.version !== undefined && raw.version !== 1 && raw.version !== 2) {
    errors.push("version 字段仅支持 1 或 2");
  }

  const id = raw.id !== undefined && raw.id !== null
    ? (sanitizeIdField(raw.id, "id", 32, errors) ?? "custom-pet")
    : "custom-pet";
  const name = raw.name !== undefined && raw.name !== null
    ? (sanitizeTextField(raw.name, "name", 28, errors) ?? "原创小萌宠")
    : "原创小萌宠";
  const author = raw.author !== undefined && raw.author !== null
    ? (sanitizeTextField(raw.author, "author", 28, errors) ?? "VibePaw Creator")
    : "VibePaw Creator";

  const basePreset = typeof raw.basePreset === "string" && BASE_PRESET_IDS.includes(raw.basePreset)
    ? raw.basePreset
    : null;
  const palettePreset = typeof raw.palettePreset === "string" && PALETTE_PRESET_IDS.includes(raw.palettePreset)
    ? raw.palettePreset
    : null;

  const normalizedStamps = [];
  if (raw.stamps !== undefined && raw.stamps !== null) {
    if (!Array.isArray(raw.stamps)) {
      errors.push("stamps 必须是数组");
    } else {
      for (const entry of raw.stamps.slice(0, MAX_STAMPS)) {
        let stampId = null;
        let colorOverride = null;
        if (typeof entry === "string") {
          stampId = entry;
        } else if (isPlainRecord(entry)) {
          stampId = typeof entry.id === "string" ? entry.id : null;
          colorOverride = cleanHexColor(entry.color);
        }
        if (stampId && BLOCK_STAMP_IDS.includes(stampId)) {
          normalizedStamps.push(colorOverride ? { id: stampId, color: colorOverride } : stampId);
        }
      }
    }
  }

  // body
  const bodyObj = objOrNull(raw, "body", "body", errors);
  const archetype = validateChoice(bodyObj, "archetype", "body.archetype", ARCHETYPES, "chubby", errors);
  const headScale = validateNumber(bodyObj, "headScale", "body.headScale", 0.72, 1.32, 1.0, errors, warnings);
  const bodyScale = validateNumber(bodyObj, "bodyScale", "body.bodyScale", 0.72, 1.32, 1.0, errors, warnings);
  const chubbiness = validateNumber(bodyObj, "chubbiness", "body.chubbiness", 0.78, 1.35, 1.0, errors, warnings);

  // colors
  const colorsObj = objOrNull(raw, "colors", "colors", errors);
  const colors = {
    primary: validateColor(colorsObj, "primary", "colors.primary", "#f7c873", errors),
    secondary: validateColor(colorsObj, "secondary", "colors.secondary", "#fff9ec", errors),
    accent: validateColor(colorsObj, "accent", "colors.accent", "#e8883c", errors),
    outline: validateColor(colorsObj, "outline", "colors.outline", "#2b211a", errors),
    eye: validateColor(colorsObj, "eye", "colors.eye", "#221812", errors),
    cheek: validateColor(colorsObj, "cheek", "colors.cheek", "#ff8c82", errors),
  };

  // parts
  const partsObj = objOrNull(raw, "parts", "parts", errors);
  const blushRaw = isPlainRecord(partsObj) ? partsObj.blush : undefined;
  let blush = true;
  if (blushRaw !== undefined && blushRaw !== null) {
    if (typeof blushRaw === "boolean") blush = blushRaw;
    else errors.push("parts.blush 必须是布尔值");
  }
  const parts = {
    ears: validateChoice(partsObj, "ears", "parts.ears", EAR_STYLES, "cat", errors),
    earSize: validateNumber(partsObj, "earSize", "parts.earSize", 0.55, 1.55, 1.0, errors, warnings),
    earSpread: validateNumber(partsObj, "earSpread", "parts.earSpread", 0.65, 1.45, 1.0, errors, warnings),
    eyes: validateChoice(partsObj, "eyes", "parts.eyes", EYE_STYLES, "round", errors),
    mouth: validateChoice(partsObj, "mouth", "parts.mouth", MOUTH_STYLES, "cat", errors),
    blush,
    tail: validateChoice(partsObj, "tail", "parts.tail", TAIL_STYLES, "cat", errors),
    accessory: validateChoice(partsObj, "accessory", "parts.accessory", WORKSHOP_ACCESSORIES, "none", errors),
    accessoryColor: validateColor(partsObj, "accessoryColor", "parts.accessoryColor", "#38bdf8", errors),
    facewear: validateChoice(partsObj, "facewear", "parts.facewear", FACEWEAR_STYLES, "none", errors),
    facewearColor: validateColor(partsObj, "facewearColor", "parts.facewearColor", "#1e293b", errors),
    outfit: validateChoice(partsObj, "outfit", "parts.outfit", OUTFIT_STYLES, "none", errors),
    outfitColor: validateColor(partsObj, "outfitColor", "parts.outfitColor", "#f43f5e", errors),
    pattern: validateChoice(partsObj, "pattern", "parts.pattern", PATTERN_STYLES, "none", errors),
    finish: validateChoice(partsObj, "finish", "parts.finish", FINISH_STYLES, "vinyl", errors),
  };

  // blocks
  const normalizedBlocks = [];
  if (raw.blocks !== undefined && raw.blocks !== null) {
    if (!Array.isArray(raw.blocks)) {
      errors.push("blocks 必须是数组");
    } else {
      if (raw.blocks.length > MAX_BLOCKS) {
        errors.push(`blocks 数量超过上限 (${raw.blocks.length} > ${MAX_BLOCKS})`);
      }
      raw.blocks.slice(0, MAX_BLOCKS).forEach((bm, idx) => {
        const pfx = `blocks[${idx}]`;
        if (!isPlainRecord(bm)) {
          errors.push(`${pfx} 必须是对象`);
          return;
        }
        const bid = bm.id !== undefined && bm.id !== null
          ? (sanitizeIdField(bm.id, `${pfx}.id`, 24, errors) ?? `blk-${idx + 1}`)
          : `blk-${idx + 1}`;
        let anchorName = null;
        let anchorDef = null;
        if (bm.anchor !== undefined && bm.anchor !== null) {
          if (typeof bm.anchor === "string" && BLOCK_ANCHOR_NAMES.includes(bm.anchor)) {
            anchorName = bm.anchor;
            anchorDef = BLOCK_ANCHOR_DEFS[bm.anchor];
          } else if (typeof bm.anchor === "string") {
            warnings.push(`${pfx}.anchor: unknown anchor "${bm.anchor}", falling back to raw coordinates`);
          } else {
            errors.push(`${pfx}.anchor 必须是字符串枚举`);
          }
        }
        const attach = validateChoice(bm, "attach", `${pfx}.attach`, BLOCK_ATTACHES, anchorDef ? anchorDef[0] : "head", errors);
        const shape = validateChoice(bm, "shape", `${pfx}.shape`, BLOCK_SHAPES, "sphere", errors);
        const pickKey = (prim, alt) => (bm[prim] !== undefined && bm[prim] !== null ? prim : alt);
        let x, y, z, offset = null;
        if (anchorDef) {
          const dx = validateNumber(bm, pickKey("dx", "x"), `${pfx}.dx`, -ANCHOR_OFFSET_LIMIT, ANCHOR_OFFSET_LIMIT, 0.0, errors, warnings);
          const dy = validateNumber(bm, pickKey("dy", "y"), `${pfx}.dy`, -ANCHOR_OFFSET_LIMIT, ANCHOR_OFFSET_LIMIT, 0.0, errors, warnings);
          const dz = validateNumber(bm, pickKey("dz", "z"), `${pfx}.dz`, -ANCHOR_OFFSET_LIMIT, ANCHOR_OFFSET_LIMIT, 0.0, errors, warnings);
          x = round2(Math.min(1.6, Math.max(-1.6, anchorDef[1] + dx)));
          y = round2(Math.min(1.6, Math.max(-1.4, anchorDef[2] + dy)));
          z = round2(Math.min(1.4, Math.max(-1.4, anchorDef[3] + dz)));
          offset = [dx, dy, dz];
        } else {
          x = validateNumber(bm, "x", `${pfx}.x`, -1.6, 1.6, 0.0, errors, warnings);
          y = validateNumber(bm, "y", `${pfx}.y`, -1.4, 1.6, 0.35, errors, warnings);
          z = validateNumber(bm, "z", `${pfx}.z`, -1.4, 1.4, 0.45, errors, warnings);
        }
        const blk = {
          id: bid,
          attach,
          shape,
          x,
          y,
          z,
          sx: validateNumber(bm, "sx", `${pfx}.sx`, 0.04, 0.8, 0.16, errors, warnings),
          sy: validateNumber(bm, "sy", `${pfx}.sy`, 0.04, 0.8, 0.16, errors, warnings),
          sz: validateNumber(bm, "sz", `${pfx}.sz`, 0.04, 0.8, 0.16, errors, warnings),
          rx: validateNumber(bm, "rx", `${pfx}.rx`, -3.15, 3.15, 0.0, errors, warnings),
          ry: validateNumber(bm, "ry", `${pfx}.ry`, -3.15, 3.15, 0.0, errors, warnings),
          rz: validateNumber(bm, "rz", `${pfx}.rz`, -3.15, 3.15, 0.0, errors, warnings),
          color: validateColor(bm, "color", `${pfx}.color`, "#38bdf8", errors),
        };
        if (anchorName && offset) {
          blk.anchor = anchorName;
          blk.dx = offset[0];
          blk.dy = offset[1];
          blk.dz = offset[2];
        }
        normalizedBlocks.push(blk);
      });
    }
  }

  // keyboard
  let keyboard = null;
  if (raw.keyboard !== undefined && raw.keyboard !== null) {
    if (!isPlainRecord(raw.keyboard)) {
      errors.push("keyboard 必须是对象或 null");
    } else {
      const km = raw.keyboard;
      const kb = {
        board: validateOptColor(km, "board", "keyboard.board", errors),
        deck: validateOptColor(km, "deck", "keyboard.deck", errors),
        key: validateOptColor(km, "key", "keyboard.key", errors),
        mod: validateOptColor(km, "mod", "keyboard.mod", errors),
        accent: validateOptColor(km, "accent", "keyboard.accent", errors),
        hit: validateOptColor(km, "hit", "keyboard.hit", errors),
      };
      if (Object.values(kb).some((v) => v !== null)) keyboard = kb;
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings, normalized: null, byteSize };
  }

  const normalized = {
    format: "vibepaw-pet",
    version: 2,
    id,
    name,
    author,
    body: { archetype, headScale, bodyScale, chubbiness },
    colors,
    parts,
    blocks: normalizedBlocks,
    keyboard,
  };
  if (basePreset) normalized.basePreset = basePreset;
  if (palettePreset) normalized.palettePreset = palettePreset;
  if (normalizedStamps.length > 0) normalized.stamps = normalizedStamps;

  return { valid: true, errors, warnings, normalized, byteSize };
}

/** Parse + validate a raw blueprint JSON string (mirrors validate_blueprint_str). */
export function validateBlueprintStr(rawJson) {
  const byteSize = utf8ByteLength(String(rawJson ?? ""));
  if (byteSize > MAX_BLUEPRINT_BYTES) {
    return {
      valid: false,
      errors: [`蓝图体积过大 (${byteSize} 字节)，安全上限为 ${MAX_BLUEPRINT_BYTES} 字节 (16 KiB)`],
      warnings: [],
      normalized: null,
      byteSize,
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (e) {
    return {
      valid: false,
      errors: [`JSON 解析失败（含非法语法或非有限数）: ${e.message}`],
      warnings: [],
      normalized: null,
      byteSize,
    };
  }
  return validateBlueprintValue(parsed);
}

/* ------------------------------ D1 helpers (always parameterized) ------------------------------ */

const SQL = {
  LIST_PETS:
    "SELECT code, name, author, ai_agent, content_hash, likes_count, adopts_count, created_at FROM pets WHERE status = 'active'",
  COUNT_PETS: "SELECT COUNT(*) AS n FROM pets WHERE status = 'active'",
  GET_PET:
    "SELECT code, name, author, ai_agent, blueprint_json, content_hash, likes_count, adopts_count, report_count, status, created_at FROM pets WHERE code = ?1 LIMIT 1",
  GET_BY_HASH:
    "SELECT code, name, author, ai_agent, blueprint_json, content_hash, likes_count, adopts_count, created_at FROM pets WHERE content_hash = ?1 AND status = 'active' LIMIT 1",
  HAS_CODE: "SELECT code FROM pets WHERE code = ?1 LIMIT 1",
  INSERT_PET:
    "INSERT INTO pets (code, name, author, ai_agent, blueprint_json, content_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
  INSERT_VOTE:
    "INSERT OR IGNORE INTO pet_votes (pet_code, kind, voter_hash, created_at) VALUES (?1, ?2, ?3, ?4)",
  BUMP_LIKES: "UPDATE pets SET likes_count = likes_count + 1 WHERE code = ?1 AND status = 'active'",
  BUMP_ADOPTS: "UPDATE pets SET adopts_count = adopts_count + 1 WHERE code = ?1 AND status = 'active'",
  GET_COUNTERS:
    "SELECT likes_count, adopts_count, report_count, status FROM pets WHERE code = ?1 LIMIT 1",
  INSERT_REPORT:
    "INSERT OR IGNORE INTO pet_reports (pet_code, voter_hash, created_at) VALUES (?1, ?2, ?3)",
  BUMP_REPORTS: "UPDATE pets SET report_count = report_count + 1 WHERE code = ?1",
  HIDE_PET: "UPDATE pets SET status = 'hidden' WHERE code = ?1",
  UPSERT_RATE:
    "INSERT INTO rate_counters (bucket, count, updated_at) VALUES (?1, 1, ?2) ON CONFLICT(bucket) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at",
  GET_RATE: "SELECT count FROM rate_counters WHERE bucket = ?1 LIMIT 1",
  UPSERT_HB:
    "INSERT INTO heartbeats (session_hash, pet_kind, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(session_hash) DO UPDATE SET pet_kind = excluded.pet_kind, updated_at = excluded.updated_at",
  GC_HB: "DELETE FROM heartbeats WHERE updated_at < ?1",
  HB_STATS:
    "SELECT pet_kind, COUNT(DISTINCT session_hash) AS n FROM heartbeats WHERE updated_at >= ?1 GROUP BY pet_kind",
  GC_VOTES: "DELETE FROM pet_votes WHERE created_at < ?1",
  GC_REPORTS: "DELETE FROM pet_reports WHERE created_at < ?1",
  GC_RATES: "DELETE FROM rate_counters WHERE updated_at < ?1",
};

async function d1First(env, sql, params = []) {
  return env.DB.prepare(sql).bind(...params).first();
}

async function d1All(env, sql, params = []) {
  const res = await env.DB.prepare(sql).bind(...params).all();
  return res?.results || [];
}

async function d1Run(env, sql, params = []) {
  return env.DB.prepare(sql).bind(...params).run();
}

async function bumpRateCounter(env, bucket, nowMs) {
  await d1Run(env, SQL.UPSERT_RATE, [bucket, nowMs]);
  const row = await d1First(env, SQL.GET_RATE, [bucket]);
  return Number(row?.count) || 1;
}

/* ------------------------------ plaza handlers ------------------------------ */

function petRowToJson(row, { includeBlueprint = false } = {}) {
  const out = {
    code: row.code,
    name: row.name,
    author: row.author,
    aiAgent: row.ai_agent || "",
    likes: Number(row.likes_count) || 0,
    adopts: Number(row.adopts_count) || 0,
    createdAt: Number(row.created_at) || 0,
    contentHash: row.content_hash,
  };
  if (includeBlueprint) {
    try {
      out.blueprint = JSON.parse(row.blueprint_json);
    } catch {
      out.blueprint = null;
    }
  }
  return out;
}

async function handlePlazaList(request, env, url) {
  const sort = url.searchParams.get("sort") === "latest" ? "latest" : "popular";
  const q = (url.searchParams.get("q") || "").trim().slice(0, 48);
  const page = Math.max(1, Math.min(1000, Math.floor(Number(url.searchParams.get("page")) || 1)));
  const limit = Math.max(1, Math.min(PLAZA_PAGE_LIMIT_MAX, Math.floor(Number(url.searchParams.get("limit")) || 24)));
  const offset = (page - 1) * limit;

  let listSql = SQL.LIST_PETS;
  let countSql = SQL.COUNT_PETS;
  const listParams = [];
  const countParams = [];
  if (q) {
    // LIKE stays parameterized; escape %, _ and \ so user input stays a literal needle.
    const needle = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const clause = " AND (name LIKE ? ESCAPE '\\' OR author LIKE ? ESCAPE '\\' OR ai_agent LIKE ? ESCAPE '\\')";
    listSql += clause;
    countSql += clause;
    listParams.push(needle);
    countParams.push(needle);
  }
  listSql += sort === "latest"
    ? " ORDER BY created_at DESC LIMIT ? OFFSET ?"
    : " ORDER BY likes_count DESC, created_at DESC LIMIT ? OFFSET ?";
  listParams.push(limit, offset);

  const rows = await d1All(env, listSql, listParams);
  const totalRow = await d1First(env, countSql, countParams);

  return jsonResponse(
    request,
    env,
    {
      ok: true,
      pets: rows.map((r) => petRowToJson(r)),
      page,
      limit,
      total: Number(totalRow?.n) || 0,
      sort,
    },
    { cacheControl: PLAZA_CACHE_CONTROL },
  );
}

async function handlePlazaGet(request, env, code) {
  if (!PLAZA_CODE_RE.test(code)) {
    return errorResponse(request, env, 400, "invalid_code");
  }
  const row = await d1First(env, SQL.GET_PET, [code]);
  if (!row || row.status !== "active") {
    return errorResponse(request, env, 404, "not_found");
  }
  return jsonResponse(
    request,
    env,
    { ok: true, pet: petRowToJson(row, { includeBlueprint: true }) },
    { cacheControl: PLAZA_CACHE_CONTROL },
  );
}

async function readJsonBody(request, env) {
  const len = Number(request.headers.get("Content-Length")) || 0;
  if (len > MAX_REQUEST_BODY_BYTES) {
    return { error: errorResponse(request, env, 413, "payload_too_large") };
  }
  let text;
  try {
    text = await request.text();
  } catch {
    return { error: errorResponse(request, env, 400, "bad_body") };
  }
  if (utf8ByteLength(text) > MAX_REQUEST_BODY_BYTES) {
    return { error: errorResponse(request, env, 413, "payload_too_large") };
  }
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { error: errorResponse(request, env, 400, "invalid_json") };
  }
}

async function handlePlazaPublish(request, env) {
  const { body, error } = await readJsonBody(request, env);
  if (error) return error;
  if (!isPlainRecord(body)) {
    return errorResponse(request, env, 400, "bad_request");
  }

  const nowMs = getNowMs(env);
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const ipHash = await saltedFingerprint(env, ip, "pub");

  // Publish rate limits: <=5/hour and <=15/day per salted fingerprint.
  const hourly = await bumpRateCounter(env, `pub:h:${hourKey(nowMs)}:${ipHash}`, nowMs);
  if (hourly > PUBLISH_HOURLY_LIMIT) {
    return errorResponse(request, env, 429, "rate_limited", { retryAfterSec: 3600 });
  }
  const daily = await bumpRateCounter(env, `pub:d:${dayKey(nowMs)}:${ipHash}`, nowMs);
  if (daily > PUBLISH_DAILY_LIMIT) {
    return errorResponse(request, env, 429, "rate_limited", { retryAfterSec: 86400 });
  }

  const aiAgent = sanitizeTextField(String(body.aiAgent ?? body.ai_agent ?? ""), "aiAgent", 28, []) || "";
  const blueprintRaw = body.blueprint ?? body.pet ?? body;
  const validation = isPlainRecord(blueprintRaw)
    ? validateBlueprintValue(blueprintRaw)
    : validateBlueprintStr(String(blueprintRaw));
  if (!validation.valid) {
    return errorResponse(request, env, 400, "blueprint_rejected", { reasons: validation.errors.slice(0, 8) });
  }
  const normalized = validation.normalized;
  const blueprintJson = JSON.stringify(normalized);
  if (utf8ByteLength(blueprintJson) > MAX_BLUEPRINT_BYTES) {
    return errorResponse(request, env, 413, "blueprint_too_large");
  }

  const contentHash = await sha256Hex(blueprintJson);
  const existing = await d1First(env, SQL.GET_BY_HASH, [contentHash]);
  if (existing) {
    return jsonResponse(request, env, {
      ok: true,
      code: existing.code,
      shareUrl: `${SHARE_BASE_URL}/plaza?adopt=${existing.code}`,
      contentHash,
      deduplicated: true,
    });
  }

  // Generate a unique VP-XXXXXX (alphabet excludes 0/O/1/I), bounded retries.
  let code = null;
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = generatePlazaCode(crypto.getRandomValues(new Uint8Array(6)));
    const clash = await d1First(env, SQL.HAS_CODE, [candidate]);
    if (!clash) {
      code = candidate;
      break;
    }
  }
  if (!code) {
    return errorResponse(request, env, 503, "code_exhausted");
  }

  await d1Run(env, SQL.INSERT_PET, [
    code,
    normalized.name,
    normalized.author,
    aiAgent,
    blueprintJson,
    contentHash,
    nowMs,
  ]);

  return jsonResponse(
    request,
    env,
    {
      ok: true,
      code,
      shareUrl: `${SHARE_BASE_URL}/plaza?adopt=${code}`,
      contentHash,
      deduplicated: false,
    },
    { status: 201 },
  );
}

async function handlePlazaAction(request, env, code, kind) {
  if (!PLAZA_CODE_RE.test(code)) {
    return errorResponse(request, env, 400, "invalid_code");
  }
  const row = await d1First(env, SQL.GET_PET, [code]);
  if (!row || row.status !== "active") {
    return errorResponse(request, env, 404, "not_found");
  }

  const nowMs = getNowMs(env);
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const ipHash = await saltedFingerprint(env, ip, "act");
  const actions = await bumpRateCounter(env, `act:d:${dayKey(nowMs)}:${ipHash}`, nowMs);
  if (actions > ACTION_DAILY_LIMIT) {
    return errorResponse(request, env, 429, "rate_limited", { retryAfterSec: 86400 });
  }

  const voterHash = await saltedFingerprint(env, ip, `${kind}:${code}`);

  if (kind === "report") {
    const ins = await d1Run(env, SQL.INSERT_REPORT, [code, voterHash, nowMs]);
    const inserted = Number(ins?.meta?.changes) || 0;
    if (inserted > 0) {
      await d1Run(env, SQL.BUMP_REPORTS, [code]);
    }
    const counters = await d1First(env, SQL.GET_COUNTERS, [code]);
    const reportCount = Number(counters?.report_count) || 0;
    if (reportCount >= 3 && counters?.status === "active") {
      // >=3 distinct salted fingerprints -> auto-hide.
      await d1Run(env, SQL.HIDE_PET, [code]);
    }
    return jsonResponse(request, env, {
      ok: true,
      deduplicated: inserted === 0,
      reportCount,
      hidden: reportCount >= 3,
    });
  }

  const ins = await d1Run(env, SQL.INSERT_VOTE, [code, kind, voterHash, nowMs]);
  const inserted = Number(ins?.meta?.changes) || 0;
  if (inserted > 0) {
    await d1Run(env, kind === "like" ? SQL.BUMP_LIKES : SQL.BUMP_ADOPTS, [code]);
  }
  const counters = await d1First(env, SQL.GET_COUNTERS, [code]);
  return jsonResponse(request, env, {
    ok: true,
    deduplicated: inserted === 0,
    likes: Number(counters?.likes_count) || 0,
    adopts: Number(counters?.adopts_count) || 0,
  });
}

/* ------------------------------ presence handlers ------------------------------ */

const SID_RE = /^[0-9a-fA-F-]{16,64}$/;

async function writeBudgetCount(env, nowMs) {
  return bumpRateCounter(env, `wb:${dayKey(nowMs)}`, nowMs);
}

async function handlePresenceHeartbeat(request, env) {
  const { body, error } = await readJsonBody(request, env);
  if (error) return error;
  if (!isPlainRecord(body)) {
    return errorResponse(request, env, 400, "bad_request");
  }
  const sid = typeof body.sid === "string" ? body.sid.trim() : "";
  if (!SID_RE.test(sid)) {
    return errorResponse(request, env, 400, "invalid_sid");
  }
  const petKind = typeof body.petKind === "string" ? body.petKind : "";
  if (!ALLOWED_PET_KINDS.includes(petKind)) {
    return errorResponse(request, env, 400, "invalid_pet_kind");
  }

  const nowMs = getNowMs(env);
  const writes = await writeBudgetCount(env, nowMs);

  // 50% free-tier hard circuit breaker (dl.vibepaw.app keeps priority).
  if (writes > WRITE_BUDGET_HARD) {
    return jsonResponse(request, env, { ok: true, pauseSec: HB_PAUSE_SEC, degraded: true });
  }

  const sessionHash = await sha256Hex(`hb:${sid}`);
  await d1Run(env, SQL.UPSERT_HB, [sessionHash, petKind, nowMs]);

  if (writes > WRITE_BUDGET_DEGRADE) {
    return jsonResponse(request, env, {
      ok: true,
      nextSec: HB_DEGRADED_NEXT_SEC,
      sampleRate: HB_DEGRADED_SAMPLE_RATE,
      degraded: true,
    });
  }

  // 30-60min next-beat window with ±15% jitter so fleet heartbeats never align.
  const jitter = (crypto.getRandomValues(new Uint32Array(1))[0] / 0xffffffff) * 0.3 - 0.15;
  const nextSec = Math.round(
    Math.min(HB_MAX_NEXT_SEC, Math.max(HB_BASE_NEXT_SEC, HB_BASE_NEXT_SEC * (1 + jitter))),
  );
  return jsonResponse(request, env, { ok: true, nextSec, sampleRate: 1 });
}

async function handlePresenceStats(request, env) {
  // Zero D1 reads: stats are published by the cron into KV only.
  let stats = null;
  try {
    stats = await env.STATS_KV?.get("stats:latest", { type: "json" });
  } catch {
    stats = null;
  }
  const payload = {
    ok: true,
    onlineCount: Number(stats?.onlineCount) || 0,
    byPet: isPlainRecord(stats?.byPet) ? stats.byPet : {},
    updatedAt: Number(stats?.updatedAt) || 0,
    degraded: !!stats?.degraded,
  };
  return jsonResponse(request, env, payload, { cacheControl: PLAZA_CACHE_CONTROL });
}

/* ------------------------------ cron ------------------------------ */

export async function runScheduled(env) {
  const nowMs = getNowMs(env);
  const cutoff = nowMs - HEARTBEAT_EXPIRY_MS;
  await d1Run(env, SQL.GC_HB, [cutoff]);
  const rows = await d1All(env, SQL.HB_STATS, [nowMs - PRESENCE_ACTIVE_WINDOW_MS]);
  const byPet = {};
  let onlineCount = 0;
  for (const row of rows) {
    if (!ALLOWED_PET_KINDS.includes(row.pet_kind)) continue;
    const n = Number(row.n) || 0;
    byPet[row.pet_kind] = n;
    onlineCount += n;
  }
  const writes = Number((await d1First(env, SQL.GET_RATE, [`wb:${dayKey(nowMs)}`]))?.count) || 0;
  const payload = {
    onlineCount,
    byPet,
    updatedAt: nowMs,
    degraded: writes > WRITE_BUDGET_DEGRADE,
  };
  await env.STATS_KV?.put("stats:latest", JSON.stringify(payload), { expirationTtl: 1200 });

  // Hygiene: stale vote/report dedupe rows (>48h) and rate buckets (>48h).
  const stale = nowMs - 48 * 3600 * 1000;
  await d1Run(env, SQL.GC_VOTES, [stale]);
  await d1Run(env, SQL.GC_REPORTS, [stale]);
  await d1Run(env, SQL.GC_RATES, [stale]);
  return payload;
}

/* ------------------------------ router ------------------------------ */

const PET_ACTION_RE = /^\/api\/v1\/plaza\/pets\/([A-Za-z0-9-]+)\/(like|adopt|report)$/;

export async function handleRequest(request, env, ctx) {
  const url = new URL(request.url);
  const { pathname } = url;
  const origin = request.headers.get("Origin");

  if (request.method === "OPTIONS") {
    if (origin && !isAllowedOrigin(origin, env)) {
      return new Response(null, { status: 403 });
    }
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }

  // Disallowed Origin header -> hard 403 on every API route (never ACAO:"*" on writes).
  if (origin && !isAllowedOrigin(origin, env)) {
    return errorResponse(request, env, 403, "forbidden_origin");
  }

  if (pathname === "/api/v1/health") {
    return jsonResponse(request, env, { ok: true });
  }

  if (pathname === "/api/v1/plaza/pets" || pathname === "/api/v1/plaza/pets/") {
    if (request.method === "GET" || request.method === "HEAD") {
      return handlePlazaList(request, env, url);
    }
    if (request.method === "POST") {
      return handlePlazaPublish(request, env);
    }
    return errorResponse(request, env, 405, "method_not_allowed");
  }

  const actionMatch = pathname.match(PET_ACTION_RE);
  if (actionMatch) {
    if (request.method !== "POST") {
      return errorResponse(request, env, 405, "method_not_allowed");
    }
    return handlePlazaAction(request, env, actionMatch[1], actionMatch[2]);
  }

  const petMatch = pathname.match(/^\/api\/v1\/plaza\/pets\/([A-Za-z0-9-]+)$/);
  if (petMatch) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return errorResponse(request, env, 405, "method_not_allowed");
    }
    return handlePlazaGet(request, env, petMatch[1]);
  }

  if (pathname === "/api/v1/presence/hb") {
    if (request.method !== "POST") {
      return errorResponse(request, env, 405, "method_not_allowed");
    }
    return handlePresenceHeartbeat(request, env);
  }

  if (pathname === "/api/v1/presence/stats") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return errorResponse(request, env, 405, "method_not_allowed");
    }
    return handlePresenceStats(request, env);
  }

  return errorResponse(request, env, 404, "not_found");
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await handleRequest(request, env, ctx);
    } catch (err) {
      return errorResponse(request, env, 500, "internal_error", {
        detail: String(err?.message || err),
      });
    }
  },
  async scheduled(event, env, ctx) {
    const p = runScheduled(env);
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(p);
    else await p;
  },
};
