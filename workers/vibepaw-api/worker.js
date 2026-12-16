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
 * - Presence does not read or store source IPs. Plaza uses daily-salted SHA-256 for abuse limits;
 *   application code does not log or persist raw IPs.
 * - This API circuit-breaks its own writes; it does not isolate account-wide quotas.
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
export const PRESENCE_ACTIVE_WINDOW_MS = 65 * 60 * 1000;
// Anonymous global admission, never keyed by source, address, or device.
export const HB_NEW_GLOBAL_LIMIT = 256;
export const HB_NEW_GLOBAL_WINDOW_MS = 5 * 60 * 1000;
const HB_ADMISSION_EXPIRY_MS = 2 * 60 * 60 * 1000;
const HB_NEW_LIMIT = Symbol("presence global admission limited");
export const HB_MIN_RENEW_SEC = 1500; // below the desktop client's 30min floor
const HB_COOLDOWN_CACHE_LIMIT = 4096;
const heartbeatCooldownByBinding = new WeakMap();
export const HB_BASE_NEXT_SEC = 1800; // 30min
export const HB_MAX_NEXT_SEC = 3600; // 60min
export const HB_DEGRADED_NEXT_SEC = 3600;
export const HB_DEGRADED_SAMPLE_RATE = 0.25;
export const HB_PAUSE_SEC = 21600; // 6h hard circuit-break

// Self-imposed D1 write budget, not an account-wide quota reservation.
export const FREE_TIER_DAILY_WRITES = 100_000;
export const WRITE_BUDGET_HARD = Math.floor(FREE_TIER_DAILY_WRITES * 0.5); // 50k
export const WRITE_BUDGET_DEGRADE = Math.floor(WRITE_BUDGET_HARD * 0.8); // 40k
const BREAKER_CACHE_MS = 45_000;
const BREAKER_MARKER_TTL = 24 * 60 * 60;
const WRITE_PAUSED = Symbol("write budget paused");
const trippedByBinding = new WeakMap();

export const BUILTIN_PET_KINDS = Object.freeze([
  "cat",
  "dimo",
  "naiwa",
  // 使用帽兜娃娃的旧版客户端仍可能上报 doll，保留兼容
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
const BODY_ARCHETYPES = [
  "cat", "capybara", "shiba", "bunny", "bear", "dragon", "duck", "whale", "robot",
];
const DEFAULT_BODY_ARCHETYPE = "cat";
// Non-cat species supplied by declarative PET_PRESETS in pet-blueprint.js.
const PRESET_BODY_ARCHETYPES = {
  shiba: "shiba", "corgi-pup": "shiba", "yuzu-capy": "capybara", "sakura-bunny": "bunny",
  "panda-bao": "bear", "matcha-bear": "bear", "strawberry-bear": "bear", "dragon-baby": "dragon",
  ducky: "duck", "angel-cloud": "whale", "cyber-bot": "robot",
};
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

function voterSalt(env) {
  return typeof env.VOTER_SALT === "string" && env.VOTER_SALT.trim() ? env.VOTER_SALT : null;
}

function saltedFingerprint(salt, utcDay, scope, value) {
  return sha256Hex(`${salt}:${utcDay}:${scope}:${value}`);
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
  const partsObj = objOrNull(raw, "parts", "parts", errors);
  let bodyArchetype;
  for (const [path, obj] of [
    ["body.bodyArchetype", bodyObj],
    ["bodyArchetype", raw],
    ["parts.bodyArchetype", partsObj],
  ]) {
    if (!obj || !Object.hasOwn(obj, "bodyArchetype")) continue;
    const value = obj.bodyArchetype;
    if (!BODY_ARCHETYPES.includes(value)) {
      errors.push(`${path} 必须是以下字符串枚举之一: ${BODY_ARCHETYPES.join(", ")}`);
    } else {
      bodyArchetype ??= value;
    }
  }
  if (bodyArchetype === undefined) {
    // Old saved blueprints have an explicit proportion field and keep the cat skeleton.
    bodyArchetype = (basePreset && (!bodyObj || !Object.hasOwn(bodyObj, "archetype"))
      ? PRESET_BODY_ARCHETYPES[basePreset]
      : undefined) ?? DEFAULT_BODY_ARCHETYPE;
  }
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
    body: { archetype, bodyArchetype, headScale, bodyScale, chubbiness },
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
  } catch {
    return {
      valid: false,
      errors: ["JSON 解析失败（含非法语法或非有限数）"],
      warnings: [],
      normalized: null,
      byteSize,
    };
  }
  return validateBlueprintValue(parsed);
}

/* ------------------------------ D1 helpers (always parameterized) ------------------------------ */

function reservedAfter(paramCount) {
  return `EXISTS (SELECT 1 FROM write_budget WHERE utc_day = ?${paramCount + 1} AND reservation = ?${paramCount + 2})`;
}

const HB_FRESH = "NOT EXISTS (SELECT 1 FROM presence_heartbeats WHERE session_hash = ?5 AND updated_at > ?6)";

function reserveWritesSql(guard = "1") {
  return `INSERT INTO write_budget (utc_day, used, reservation)
    SELECT ?1, min(?2, ?4), CASE WHEN ?2 <= ?4 THEN ?3 END WHERE ${guard}
    ON CONFLICT(utc_day) DO UPDATE SET
      reservation = CASE WHEN used + ?2 <= ?4 THEN ?3 END,
      used = min(used + ?2, ?4)
    WHERE used < ?4 RETURNING used, reservation`;
}

const SQL = {
  LIST_PETS:
    "SELECT code, name, author, ai_agent, content_hash, likes_count, adopts_count, created_at FROM pets WHERE status = 'active'",
  COUNT_PETS: "SELECT COUNT(*) AS n FROM pets WHERE status = 'active'",
  GET_PET:
    "SELECT code, name, author, ai_agent, blueprint_json, content_hash, likes_count, adopts_count, report_count, status, created_at FROM pets WHERE code = ?1 LIMIT 1",
  GET_BY_HASH: "SELECT code, status FROM pets WHERE content_hash = ?1 LIMIT 1",
  INSERT_PET: `INSERT INTO pets (code, name, author, ai_agent, blueprint_json, content_hash, created_at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE ${reservedAfter(7)} ON CONFLICT DO NOTHING`,
  INSERT_VOTE: `INSERT OR IGNORE INTO pet_votes (pet_code, kind, voter_hash, created_at)
    SELECT ?1, ?2, ?3, ?4 WHERE ${reservedAfter(4)}
    AND EXISTS (SELECT 1 FROM pets WHERE code = ?1 AND status = 'active')`,
  BUMP_LIKES: `UPDATE pets SET likes_count = likes_count + 1
    WHERE code = ?1 AND status = 'active' AND changes() = 1 AND ${reservedAfter(1)}`,
  BUMP_ADOPTS: `UPDATE pets SET adopts_count = adopts_count + 1
    WHERE code = ?1 AND status = 'active' AND changes() = 1 AND ${reservedAfter(1)}`,
  GET_COUNTERS:
    "SELECT likes_count, adopts_count, report_count, status FROM pets WHERE code = ?1 LIMIT 1",
  INSERT_REPORT: `INSERT OR IGNORE INTO pet_reports (pet_code, window_day, voter_hash, created_at)
    SELECT ?1, ?2, ?3, ?4 WHERE ${reservedAfter(4)}
    AND EXISTS (SELECT 1 FROM pets WHERE code = ?1 AND status = 'active')`,
  APPLY_REPORTS: `UPDATE pets SET (report_count, status) = (
      SELECT n, CASE WHEN n >= 3 THEN 'hidden' ELSE 'active' END
      FROM (SELECT COUNT(*) AS n FROM pet_reports WHERE pet_code = ?1 AND window_day = ?2)
    ) WHERE code = ?1 AND status = 'active' AND changes() = 1 AND ${reservedAfter(2)}`,
  UPSERT_RATE: `INSERT INTO rate_counters (bucket, count, updated_at)
    SELECT ?1, 1, ?2 WHERE ${reservedAfter(3)}
    ON CONFLICT(bucket) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at
    WHERE count < ?3`,
  GET_RATE: "SELECT count FROM rate_counters WHERE bucket = ?1 LIMIT 1",
  GET_HB: "SELECT updated_at FROM presence_heartbeats WHERE session_hash = ?1",
  GET_HB_ADMISSION: "SELECT count FROM presence_admissions WHERE bucket = ?1",
  RENEW_HB: `UPDATE presence_heartbeats SET pet_kind = ?1, updated_at = ?2
    WHERE session_hash = ?3 AND updated_at <= ?4 AND updated_at >= ?5 AND ${reservedAfter(5)}`,
  REGISTER_HB: `INSERT INTO presence_heartbeats (session_hash, pet_kind, updated_at)
    SELECT ?1, ?2, ?3 WHERE ${reservedAfter(4)}
    ON CONFLICT(session_hash) DO UPDATE SET pet_kind = excluded.pet_kind, updated_at = excluded.updated_at
    WHERE presence_heartbeats.updated_at < ?4`,
  ADD_HB_ADMISSION: `INSERT INTO presence_admissions (bucket, count)
    SELECT ?1, 1 WHERE changes() = 1 AND ${reservedAfter(2)}
    ON CONFLICT(bucket) DO UPDATE SET count = count + 1 WHERE count < ?2`,
  HB_STATS: "SELECT pet_kind, COUNT(*) AS n FROM presence_heartbeats WHERE updated_at >= ?1 GROUP BY pet_kind",
  GET_BUDGET: "SELECT used FROM write_budget WHERE utc_day = ?1",
  RESERVE_WRITES: reserveWritesSql(),
  RESERVE_HB_WRITES: reserveWritesSql(HB_FRESH),
  RESERVE_NEW_HB_WRITES: reserveWritesSql(`${HB_FRESH}
    AND coalesce((SELECT count FROM presence_admissions WHERE bucket = ?7), 0) < ?8`),
};

// Conservative billable row ceilings, including indexes (both sides of a re-key).
// The reservation itself costs one additional row; no-ops can also consume reservations.
const ROW_COST = {
  PUBLISH: 5, // pets row + code, hash, status/created, status/likes indexes
  LIKE: 5, // vote row + time index; pets row + likes index re-key
  ADOPT: 3, // vote row + time index; pets row
  REPORT: 7, // report row + time index; pets row + two status index re-keys
  RATE: 3, // counter row + timestamp re-key
  HEARTBEAT: 3, // heartbeat row + timestamp re-key
  NEW_HEARTBEAT: 4, // same, plus one global time-bucket row
};

async function d1First(env, sql, params = []) {
  return env.DB.prepare(sql).bind(...params).first();
}

async function d1All(env, sql, params = []) {
  const res = await env.DB.prepare(sql).bind(...params).all();
  return res?.results || [];
}

function cachedTrip(env, budget) {
  const cached = trippedByBinding.get(env.STATS_KV);
  return cached?.day === budget.day && cached.expiresAt > budget.nowMs;
}

function rememberTrip(env, budget) {
  budget.tripped = true;
  if (env.STATS_KV) {
    trippedByBinding.set(env.STATS_KV, { day: budget.day, expiresAt: budget.nowMs + BREAKER_CACHE_MS });
  }
}

function breakerKey(budget) {
  return `cb:tripped:${budget.day}`;
}

async function tripWriteBudget(env, budget) {
  if (cachedTrip(env, budget)) {
    budget.tripped = true;
    return;
  }
  rememberTrip(env, budget);
  try {
    await env.STATS_KV?.put(breakerKey(budget), "1", { expirationTtl: BREAKER_MARKER_TTL });
  } catch {
    // The latched D1 budget still blocks writes if KV is unavailable.
  }
}

async function readWriteBudget(env) {
  const nowMs = getNowMs(env);
  const budget = { day: dayKey(nowMs), nowMs, used: 0, tripped: false };
  if (cachedTrip(env, budget)) {
    budget.tripped = true;
    return budget;
  }
  let marker;
  try {
    marker = await env.STATS_KV?.get(breakerKey(budget));
  } catch {
    // D1 is authoritative when the fast path is unavailable.
  }
  if (marker === "1") {
    rememberTrip(env, budget);
    return budget;
  }
  budget.used = Number((await d1First(env, SQL.GET_BUDGET, [budget.day]))?.used) || 0;
  if (budget.used >= WRITE_BUDGET_HARD) await tripWriteBudget(env, budget);
  return budget;
}

async function budgetedBatch(env, budget, rowCost, statements, heartbeat) {
  if (budget.tripped || cachedTrip(env, budget)) throw WRITE_PAUSED;
  const token = crypto.randomUUID();
  const reserveParams = [budget.day, rowCost + 1, token, WRITE_BUDGET_HARD];
  // Reservation and guarded mutations commit together. When a batch cannot fit, its
  // last available budget row latches the day without granting any mutation.
  const { sessionHash, renewBefore, admissionBucket } = heartbeat || {};
  const reserve = heartbeat
    ? (admissionBucket == null
        ? env.DB.prepare(SQL.RESERVE_HB_WRITES).bind(...reserveParams, sessionHash, renewBefore)
        : env.DB.prepare(SQL.RESERVE_NEW_HB_WRITES)
            .bind(...reserveParams, sessionHash, renewBefore, admissionBucket, HB_NEW_GLOBAL_LIMIT))
    : env.DB.prepare(SQL.RESERVE_WRITES).bind(...reserveParams);
  const [reserved, ...results] = await env.DB.batch([
    reserve, ...statements.map(([sql, params]) => env.DB.prepare(sql).bind(...params, budget.day, token)),
  ]);
  const reservation = reserved.results?.[0];
  // A concurrent heartbeat or a full admission bucket must not consume
  // budget or latch unrelated Plaza writes. D1 serializes these guards.
  if (!reservation && heartbeat) {
    if (await getHeartbeatUpdatedAt(env, sessionHash, renewBefore) > renewBefore) return null;
    if (admissionBucket != null && !(await allowNewHeartbeat(env, admissionBucket))) throw HB_NEW_LIMIT;
  }
  budget.used = Number(reservation?.used ?? WRITE_BUDGET_HARD);
  if (budget.used >= WRITE_BUDGET_HARD) await tripWriteBudget(env, budget);
  if (reservation?.reservation !== token) throw WRITE_PAUSED;
  return results;
}

async function takeRateSlot(env, budget, bucket, limit) {
  const row = await d1First(env, SQL.GET_RATE, [bucket]);
  if (Number(row?.count) >= limit) return false;
  const [result] = await budgetedBatch(env, budget, ROW_COST.RATE, [
    [SQL.UPSERT_RATE, [bucket, budget.nowMs, limit]],
  ]);
  return result.meta.changes > 0;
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
    listParams.push(needle, needle, needle);
    countParams.push(needle, needle, needle);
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

async function readCappedRequestBody(request, env) {
  const len = Number(request.headers.get("Content-Length")) || 0;
  if (len > MAX_REQUEST_BODY_BYTES) {
    await request.body?.cancel().catch(() => {});
    return { error: errorResponse(request, env, 413, "payload_too_large") };
  }
  if (!request.body) return { bytes: new Uint8Array(0) };

  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_REQUEST_BODY_BYTES);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return { bytes: bytes.subarray(0, size) };
      if (value.byteLength > MAX_REQUEST_BODY_BYTES - size) {
        await reader.cancel().catch(() => {});
        return { error: errorResponse(request, env, 413, "payload_too_large") };
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
  } catch {
    return { error: errorResponse(request, env, 400, "bad_body") };
  } finally {
    reader.releaseLock();
  }
}

async function readJsonBody(request, env) {
  const { bytes, error } = await readCappedRequestBody(request, env);
  if (error) return { error };
  try {
    return { body: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) };
  } catch {
    return { error: errorResponse(request, env, 400, "invalid_json") };
  }
}

function publishResponse(request, env, pet, contentHash, deduplicated) {
  if (pet.status === "hidden") return errorResponse(request, env, 409, "content_hidden");
  return jsonResponse(request, env, {
    ok: true,
    code: pet.code,
    shareUrl: `${SHARE_BASE_URL}/plaza?adopt=${pet.code}`,
    contentHash,
    deduplicated,
  }, { status: deduplicated ? 200 : 201 });
}

async function handlePlazaPublish(request, env, salt, budget) {
  const { body, error } = await readJsonBody(request, env);
  if (error) return error;
  if (!isPlainRecord(body)) {
    return errorResponse(request, env, 400, "bad_request");
  }

  const ip = request.headers.get("CF-Connecting-IP") || "";
  const ipHash = await saltedFingerprint(salt, budget.day, "pub", ip);

  // Publish rate limits: <=5/hour and <=15/day per salted fingerprint.
  if (!(await takeRateSlot(env, budget, `pub:h:${hourKey(budget.nowMs)}:${ipHash}`, PUBLISH_HOURLY_LIMIT))) {
    return errorResponse(request, env, 429, "rate_limited", { retryAfterSec: 3600 });
  }
  if (!(await takeRateSlot(env, budget, `pub:d:${budget.day}:${ipHash}`, PUBLISH_DAILY_LIMIT))) {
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
  if (existing) return publishResponse(request, env, existing, contentHash, true);

  // Generate a unique VP-XXXXXX (alphabet excludes 0/O/1/I), bounded retries.
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = generatePlazaCode(crypto.getRandomValues(new Uint8Array(6)));
    const [result] = await budgetedBatch(env, budget, ROW_COST.PUBLISH, [
      [SQL.INSERT_PET, [code, normalized.name, normalized.author, aiAgent, blueprintJson, contentHash, budget.nowMs]],
    ]);
    if (result.meta.changes > 0) {
      return publishResponse(request, env, { code }, contentHash, false);
    }
    const concurrent = await d1First(env, SQL.GET_BY_HASH, [contentHash]);
    if (concurrent) return publishResponse(request, env, concurrent, contentHash, true);
  }
  return errorResponse(request, env, 503, "code_exhausted");
}

async function handlePlazaAction(request, env, salt, budget, code, kind) {
  if (!PLAZA_CODE_RE.test(code)) {
    return errorResponse(request, env, 400, "invalid_code");
  }
  const { error } = await readCappedRequestBody(request, env);
  if (error) return error;
  const row = await d1First(env, SQL.GET_COUNTERS, [code]);
  if (row?.status !== "active") {
    return errorResponse(request, env, 404, "not_found");
  }

  const ip = request.headers.get("CF-Connecting-IP") || "";
  const ipHash = await saltedFingerprint(salt, budget.day, "act", ip);
  if (!(await takeRateSlot(env, budget, `act:d:${budget.day}:${ipHash}`, ACTION_DAILY_LIMIT))) {
    return errorResponse(request, env, 429, "rate_limited", { retryAfterSec: 86400 });
  }

  const voterHash = await saltedFingerprint(salt, budget.day, `${kind}:${code}`, ip);

  if (kind === "report") {
    const [ins] = await budgetedBatch(env, budget, ROW_COST.REPORT, [
      [SQL.INSERT_REPORT, [code, budget.day, voterHash, budget.nowMs]],
      [SQL.APPLY_REPORTS, [code, budget.day]],
    ]);
    const counters = await d1First(env, SQL.GET_COUNTERS, [code]);
    return jsonResponse(request, env, {
      ok: true,
      deduplicated: ins.meta.changes === 0,
      reportCount: Number(counters?.report_count) || 0,
      hidden: counters?.status === "hidden",
    });
  }

  const [ins] = await budgetedBatch(env, budget, kind === "like" ? ROW_COST.LIKE : ROW_COST.ADOPT, [
    [SQL.INSERT_VOTE, [code, kind, voterHash, budget.nowMs]],
    [kind === "like" ? SQL.BUMP_LIKES : SQL.BUMP_ADOPTS, [code]],
  ]);
  const counters = await d1First(env, SQL.GET_COUNTERS, [code]);
  if (counters?.status !== "active") return errorResponse(request, env, 404, "not_found");
  return jsonResponse(request, env, {
    ok: true,
    deduplicated: ins.meta.changes === 0,
    likes: Number(counters?.likes_count) || 0,
    adopts: Number(counters?.adopts_count) || 0,
  });
}

/* ------------------------------ presence handlers ------------------------------ */

const SID_RE = /^[0-9a-fA-F-]{16,64}$/;

function rememberHeartbeat(env, sessionHash, updatedAt) {
  let recent = heartbeatCooldownByBinding.get(env.DB);
  if (!recent) heartbeatCooldownByBinding.set(env.DB, (recent = new Map()));
  recent.delete(sessionHash);
  if (recent.size >= HB_COOLDOWN_CACHE_LIMIT) recent.delete(recent.keys().next().value);
  recent.set(sessionHash, updatedAt);
}

async function getHeartbeatUpdatedAt(env, sessionHash, renewBefore) {
  const cached = heartbeatCooldownByBinding.get(env.DB)?.get(sessionHash);
  if (cached > renewBefore) return cached;
  const updatedAt = (await d1First(env, SQL.GET_HB, [sessionHash]))?.updated_at;
  if (updatedAt > renewBefore) rememberHeartbeat(env, sessionHash, updatedAt);
  return updatedAt;
}

async function allowNewHeartbeat(env, bucket) {
  return (Number((await d1First(env, SQL.GET_HB_ADMISSION, [bucket]))?.count) || 0) < HB_NEW_GLOBAL_LIMIT;
}

async function handlePresenceHeartbeat(request, env, salt, budget) {
  const { body, error } = await readJsonBody(request, env);
  if (error) return error;
  if (!isPlainRecord(body) || Object.keys(body).some((key) => key !== "sid" && key !== "petKind")) {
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

  const sessionHash = await saltedFingerprint(salt, budget.day, "sid", sid);
  const renewBefore = budget.nowMs - HB_MIN_RENEW_SEC * 1000;
  const updatedAt = await getHeartbeatUpdatedAt(env, sessionHash, renewBefore);
  if (updatedAt > renewBefore) return heartbeatSchedule(request, env, budget, true);

  const expiredBefore = budget.nowMs - HEARTBEAT_EXPIRY_MS;
  const limited = () => errorResponse(request, env, 429, "rate_limited", { retryAfterSec: HB_NEW_GLOBAL_WINDOW_MS / 1000 });
  const live = updatedAt >= expiredBefore;
  const admissionBucket = live ? null : Math.floor(budget.nowMs / HB_NEW_GLOBAL_WINDOW_MS) * HB_NEW_GLOBAL_WINDOW_MS;
  if (!live && !(await allowNewHeartbeat(env, admissionBucket))) {
    // A concurrent request with this same SID may have used the last slot.
    return (await getHeartbeatUpdatedAt(env, sessionHash, renewBefore)) > renewBefore
      ? heartbeatSchedule(request, env, budget, true)
      : limited();
  }
  const statements = live
    ? [[SQL.RENEW_HB, [petKind, budget.nowMs, sessionHash, renewBefore, expiredBefore]]]
    : [
        [SQL.REGISTER_HB, [sessionHash, petKind, budget.nowMs, expiredBefore]],
        [SQL.ADD_HB_ADMISSION, [admissionBucket, HB_NEW_GLOBAL_LIMIT]],
      ];
  let results;
  try {
    results = await budgetedBatch(env, budget, live ? ROW_COST.HEARTBEAT : ROW_COST.NEW_HEARTBEAT,
      statements, { sessionHash, renewBefore, admissionBucket });
  } catch (err) {
    if (err === HB_NEW_LIMIT) return limited();
    throw err;
  }
  if (!results) return heartbeatSchedule(request, env, budget, true);
  if (results[0].meta.changes === 0) return limited();
  rememberHeartbeat(env, sessionHash, budget.nowMs);
  return heartbeatSchedule(request, env, budget);
}

function heartbeatSchedule(request, env, budget, deduped = false) {
  const payload = { ok: true, ...(deduped ? { deduped } : {}) };
  if (budget.tripped) {
    return jsonResponse(request, env, { ...payload, pauseSec: HB_PAUSE_SEC, degraded: true });
  }
  if (budget.used >= WRITE_BUDGET_DEGRADE) {
    return jsonResponse(request, env, {
      ...payload,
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
  return jsonResponse(request, env, { ...payload, nextSec, sampleRate: 1 });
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

const GC_LIMIT = 256;

async function cleanExpiredRows(env, budget) {
  const stale = budget.nowMs - 48 * 3600 * 1000;
  const cleanup = [
    ["presence_heartbeats", "session_hash", "updated_at", budget.nowMs - HEARTBEAT_EXPIRY_MS, 2],
    ["presence_admissions", "bucket", "bucket", budget.nowMs - HB_ADMISSION_EXPIRY_MS, 1],
    ["pet_votes", "pet_code, kind, voter_hash", "created_at", stale, 2],
    ["pet_reports", "pet_code, window_day, voter_hash", "created_at", stale, 2],
    ["rate_counters", "bucket", "updated_at", stale, 2],
    ["write_budget", "utc_day", "utc_day", dayKey(stale), 1],
  ];
  for (const [table, keys, column, cutoff, rowsPerDelete] of cleanup) {
    if (budget.tripped || cachedTrip(env, budget)) break;
    // Table names, key columns and unit costs come only from the static list above.
    const candidates = `FROM ${table} WHERE ${column} < ?1 LIMIT ?2`;
    const { n } = await d1First(env, `SELECT COUNT(*) AS n FROM (SELECT 1 ${candidates})`, [cutoff, GC_LIMIT]);
    if (!n) continue;
    await budgetedBatch(env, budget, rowsPerDelete * n, [
      [`DELETE FROM ${table} WHERE (${keys}) IN (SELECT ${keys} ${candidates}) AND ${reservedAfter(2)}`, [cutoff, n]],
    ]);
  }
}

export async function runScheduled(env) {
  const budget = await readWriteBudget(env);
  try {
    await cleanExpiredRows(env, budget);
  } catch (err) {
    if (err !== WRITE_PAUSED) throw err;
    budget.tripped = true;
  }
  const rows = await d1All(env, SQL.HB_STATS, [budget.nowMs - PRESENCE_ACTIVE_WINDOW_MS]);
  const byPet = {};
  let onlineCount = 0;
  for (const row of rows) {
    if (!ALLOWED_PET_KINDS.includes(row.pet_kind)) continue;
    const n = Number(row.n) || 0;
    byPet[row.pet_kind] = n;
    onlineCount += n;
  }
  const payload = {
    onlineCount,
    byPet,
    updatedAt: budget.nowMs,
    degraded: budget.tripped || cachedTrip(env, budget) || budget.used >= WRITE_BUDGET_DEGRADE,
  };
  await env.STATS_KV?.put("stats:latest", JSON.stringify(payload), { expirationTtl: 1200 });
  return payload;
}

/* ------------------------------ router ------------------------------ */

const PET_ACTION_RE = /^\/api\/v1\/plaza\/pets\/([A-Za-z0-9-]+)\/(like|adopt|report)$/;

async function handleWrite(request, env, handler, { heartbeat = false } = {}) {
  const unavailable = () => errorResponse(request, env, 503, "service_unavailable", { message: "Service unavailable" });
  const salt = voterSalt(env);
  if (!salt) return unavailable();
  try {
    const budget = await readWriteBudget(env);
    if (budget.tripped) throw WRITE_PAUSED;
    return await handler(request, env, salt, budget);
  } catch (err) {
    if (err !== WRITE_PAUSED) throw err;
    return heartbeat
      ? jsonResponse(request, env, { ok: true, pauseSec: HB_PAUSE_SEC, degraded: true })
      : unavailable();
  }
}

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
      return handleWrite(request, env, handlePlazaPublish);
    }
    return errorResponse(request, env, 405, "method_not_allowed");
  }

  const actionMatch = pathname.match(PET_ACTION_RE);
  if (actionMatch) {
    if (request.method !== "POST") {
      return errorResponse(request, env, 405, "method_not_allowed");
    }
    return handleWrite(request, env, (req, bindings, salt, budget) =>
      handlePlazaAction(req, bindings, salt, budget, actionMatch[1], actionMatch[2]));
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
    return handleWrite(request, env, handlePresenceHeartbeat, { heartbeat: true });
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
    } catch {
      return jsonResponse(request, env, { error: "internal_error", message: "Internal server error" }, { status: 500 });
    }
  },
  async scheduled(event, env, ctx) {
    const p = runScheduled(env);
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(p);
    else await p;
  },
};
