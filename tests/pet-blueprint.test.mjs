// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import {
  decodePetInput as decodeDemoPetInput,
  InvalidBodyArchetypeError as DemoBodyArchetypeError,
} from "../docs/pet/pet-blueprint.js";
import { AI_DISABLED_TOOLS_KEY, readDisabledAiToolsState } from "../src/ai-tools.js";
import { createAutostartNudgeController } from "../src/autostart-nudge.js";
import { hasPriorInstallStorage } from "../src/default-pet.js";
import { createEncourageEngine } from "../src/encourage-engine.js";
import { applyStartupAiMonitor, getSafeLocalStorage, readStorageItem } from "../src/safe-storage.js";
import { createStatsTracker } from "../src/vibe-card.js";
import { createStarPromptController } from "../src/star-prompt.js";
import {
  AGENT_SAFE_RANGES,
  ARCHETYPES,
  BODY_ARCHETYPES,
  BODY_ARCHETYPE_DEFAULT_PARTS,
  BODY_ARCHETYPE_INFO,
  BODY_ARCHETYPE_RADII,
  DEFAULT_BODY_ARCHETYPE,
  BLOCK_ANCHORS,
  BLOCK_ANCHOR_NAMES,
  BLOCK_SHAPES,
  BLOCK_STAMPS,
  EAR_STYLES,
  EYE_STYLES,
  FACEWEAR_STYLES,
  FINISH_STYLES,
  MAX_BLOCKS,
  MAX_BLUEPRINT_JSON_BYTES,
  MAX_SHARE_CODE_LENGTH,
  MOUTH_STYLES,
  OUTFIT_STYLES,
  PATTERN_STYLES,
  PET_PRESETS,
  QUICK_PALETTES,
  TAIL_STYLES,
  WEBSITE_PUBLIC_URL,
  WORKSHOP_ACCESSORIES,
  WORKSHOP_PUBLIC_URL,
  buildAgentBlueprintJsonSchema,
  buildViralShareCopy,
  buildWorkshopShareUrl,
  decodePetInput,
  encodePetShareCode,
  extractPlazaCode,
  InvalidBodyArchetypeError,
  normalizeAgentPetBlueprint,
  normalizePetBlueprint,
  serializePetBlueprint,
} from "../src/pet/pet-blueprint.js";

test("all 16 curated presets use valid enumerations and preserve fields across normalization", () => {
  assert.ok(PET_PRESETS.length >= 16);
  for (const preset of PET_PRESETS) {
    const norm = normalizePetBlueprint(preset);
    assert.equal(norm.id, preset.id);
    assert.equal(norm.name, preset.name);
    assert.ok(ARCHETYPES.includes(norm.body.archetype), `${preset.id} archetype`);
    assert.ok(EAR_STYLES.includes(norm.parts.ears), `${preset.id} ears`);
    assert.ok(EYE_STYLES.includes(norm.parts.eyes), `${preset.id} eyes`);
    assert.ok(MOUTH_STYLES.includes(norm.parts.mouth), `${preset.id} mouth`);
    assert.ok(TAIL_STYLES.includes(norm.parts.tail), `${preset.id} tail`);
    assert.ok(WORKSHOP_ACCESSORIES.includes(norm.parts.accessory), `${preset.id} accessory`);
    assert.ok(FACEWEAR_STYLES.includes(norm.parts.facewear), `${preset.id} facewear`);
    assert.ok(OUTFIT_STYLES.includes(norm.parts.outfit), `${preset.id} outfit`);
    assert.ok(PATTERN_STYLES.includes(norm.parts.pattern), `${preset.id} pattern`);
    assert.ok(FINISH_STYLES.includes(norm.parts.finish), `${preset.id} finish`);
    assert.equal(norm.parts.facewear, preset.parts.facewear);
    assert.equal(norm.parts.outfit, preset.parts.outfit);
    assert.equal(norm.parts.pattern, preset.parts.pattern);
    assert.equal(norm.parts.finish, preset.parts.finish);
  }
});

test("round-trip encode/decode preserves new facewear, outfit, pattern, finish and blocks", () => {
  const witch = PET_PRESETS.find((p) => p.id === "witch-kitty");
  assert.ok(witch);
  const custom = {
    ...witch,
    name: "测试小女巫",
    blocks: [
      { id: "h1", attach: "body", shape: "heart", x: 0, y: 0.14, z: 0.72, sx: 0.24, sy: 0.24, sz: 0.14, rx: 0.1, ry: -0.2, rz: 0.3, color: "#fb7185" },
    ],
  };
  const code = encodePetShareCode(custom);
  assert.ok(code.startsWith("vp1."));
  const decoded = decodePetInput(code);
  assert.ok(decoded);
  assert.equal(decoded.name, "测试小女巫");
  assert.equal(decoded.parts.accessory, "witch-hat");
  assert.equal(decoded.parts.facewear, "star-glasses");
  assert.equal(decoded.parts.outfit, "cape");
  assert.equal(decoded.parts.pattern, "star-belly");
  assert.equal(decoded.parts.finish, "vinyl");
  assert.equal(decoded.blocks.length, 1);
  assert.equal(decoded.blocks[0].shape, "heart");
  assert.equal(decoded.blocks[0].rx, 0.1);
  assert.equal(decoded.blocks[0].ry, -0.2);
  assert.equal(decoded.blocks[0].rz, 0.3);
});

test("decodes legacy v1 share code and supports both vibepaw.app and legacy GitHub Pages URLs", () => {
  const legacyCompact = {
    n: "老版本柴犬",
    a: "Tester",
    b: ["chubby", 1.04, 1.0, 1.08],
    c: ["#eaa44f", "#fff7e8", "#d97236", "#2d1d12", "#1b1410", "#ff857a"],
    p: ["fox", 0.92, 1.05, "round", "cat", 1, "fox", "crown", "#fbbf24"],
    k: null,
    x: [],
  };
  const b64u = Buffer.from(JSON.stringify(legacyCompact), "utf8").toString("base64url");
  const urls = [
    `https://vibepaw.app/workshop#pet=vp1.${b64u}`,
    `https://vibepaw.app/workshop.html#pet=vp1.${b64u}`,
    `https://vibepaw.app/workshop?pet=vp1.${b64u}`,
    `https://arongjun.github.io/VibePaw/workshop.html#pet=vp1.${b64u}`,
  ];
  for (const sampleUrl of urls) {
    const decoded = decodePetInput(sampleUrl);
    assert.ok(decoded, `failed to decode ${sampleUrl}`);
    assert.equal(decoded.name, "老版本柴犬");
    assert.equal(decoded.parts.ears, "fox");
    assert.equal(decoded.parts.accessory, "crown");
    assert.equal(decoded.parts.facewear, "none");
    assert.equal(decoded.parts.outfit, "none");
    assert.equal(decoded.parts.pattern, "none");
    assert.equal(decoded.parts.finish, "vinyl");
  }
});

test("decodes viral chat share copy even when wrapped across lines, uses vibepaw.app URLs, and reads serialized JSON", () => {
  assert.equal(WEBSITE_PUBLIC_URL, "https://vibepaw.app");
  assert.equal(WORKSHOP_PUBLIC_URL, "https://vibepaw.app/workshop");

  const panda = PET_PRESETS.find((p) => p.id === "panda-bao");
  const shareTextZh = buildViralShareCopy(panda, "zh");
  const shareTextEn = buildViralShareCopy(panda, "en");
  assert.ok(shareTextZh.includes("https://vibepaw.app/workshop#pet=vp1."));
  assert.ok(shareTextZh.includes("https://vibepaw.app\n") || shareTextZh.endsWith("https://vibepaw.app"));
  assert.ok(shareTextEn.includes("https://vibepaw.app/workshop#pet=vp1."));
  assert.ok(shareTextEn.endsWith("https://vibepaw.app"));

  const decodedFromShare = decodePetInput(shareTextZh);
  assert.ok(decodedFromShare);
  assert.equal(decodedFromShare.name, panda.name);
  assert.equal(decodedFromShare.parts.pattern, "panda");

  const url = buildWorkshopShareUrl(panda);
  assert.ok(url.startsWith("https://vibepaw.app/workshop#pet=vp1."));
  const splitUrl = `${url.slice(0, 70)}\n${url.slice(70)}`;
  const decodedSplit = decodePetInput(splitUrl);
  assert.ok(decodedSplit);
  assert.equal(decodedSplit.name, panda.name);

  const jsonStr = JSON.stringify(serializePetBlueprint(panda));
  const decodedJson = decodePetInput(jsonStr);
  assert.ok(decodedJson);
  assert.equal(decodedJson.parts.accessory, "sprout-leaf");
  assert.equal(decodedJson.parts.outfit, "scarf");
});

test("quick palettes and beginner stamps produce valid blueprints", () => {
  assert.ok(QUICK_PALETTES.length >= 10);
  assert.ok(BLOCK_STAMPS.length >= 6);
  for (const st of BLOCK_STAMPS) {
    assert.ok(st.blocks.length >= 1);
    for (const blk of st.blocks) {
      assert.ok(BLOCK_SHAPES.includes(blk.shape), `${st.id} shape`);
    }
  }
});

function hexToHslTest(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  return { h: 0, s, l };
}

test("declarative shortcuts expand basePreset, palettePreset, stamps, and block anchors cleanly", () => {
  const res = normalizeAgentPetBlueprint({
    name: "抹茶奶泡柴",
    author: "Agent Studio",
    basePreset: "shiba",
    palettePreset: "matcha-latte",
    parts: {
      accessory: "beret",
      facewear: "round-glasses",
    },
    stamps: ["chest-heart", { id: "cheek-stars", color: "#fbbf24" }],
    blocks: [
      { anchor: "forehead", shape: "star", dy: 0.04, sx: 0.12, sy: 0.12, sz: 0.08, color: "#f59e0b" },
      { anchor: "back", shape: "heart", dz: -0.04, sx: 0.18, sy: 0.18, sz: 0.10, color: "#fb7185" },
    ],
  });
  assert.equal(res.errors.length, 0);
  assert.equal(res.warnings.length, 0);
  const bp = res.blueprint;
  assert.equal(bp.body.archetype, "chubby");
  assert.equal(bp.parts.ears, "fox"); // inherited from shiba
  assert.equal(bp.parts.tail, "shiba"); // inherited from shiba
  assert.equal(bp.parts.accessory, "beret"); // overridden
  assert.equal(bp.parts.facewear, "round-glasses"); // overridden
  assert.equal(bp.colors.primary, "#99c98f"); // from matcha-latte
  assert.equal(bp.parts.outfitColor, "#5c8d58"); // from matcha-latte
  assert.equal(bp.keyboard?.board, "#3f4f3c"); // from matcha-latte
  // 2 explicit anchored blocks + 1 chest-heart + 2 cheek-stars = 5 blocks
  assert.equal(bp.blocks.length, 5);
  assert.equal(bp.blocks[0].attach, "head");
  assert.equal(bp.blocks[0].y, 0.38); // forehead 0.34 + dy 0.04
  assert.equal(bp.blocks[1].attach, "body");
  assert.equal(bp.blocks[1].z, -0.80); // back -0.76 + dz -0.04
  assert.equal(bp.blocks[3].color, "#fbbf24"); // stamp color override
  assert.equal(bp.blocks[4].color, "#fbbf24");
});

test("guardrail 1: locks designer-toy head/body ratio, strictAgent scale ranges, and lop/puppy earSpread", () => {
  const tinyHead = normalizeAgentPetBlueprint({
    body: { headScale: 0.72, bodyScale: 1.32, chubbiness: 1.35 },
    parts: { ears: "lop", earSpread: 0.65 },
  });
  assert.equal(tinyHead.errors.length, 0);
  const b = tinyHead.blueprint.body;
  assert.ok(b.headScale >= AGENT_SAFE_RANGES.headScale[0] && b.headScale <= AGENT_SAFE_RANGES.headScale[1]);
  assert.ok(b.bodyScale >= AGENT_SAFE_RANGES.bodyScale[0] && b.bodyScale <= AGENT_SAFE_RANGES.bodyScale[1]);
  assert.ok(b.chubbiness >= AGENT_SAFE_RANGES.chubbiness[0] && b.chubbiness <= AGENT_SAFE_RANGES.chubbiness[1]);
  const ratio = b.headScale / b.bodyScale;
  assert.ok(ratio >= 0.85 && ratio <= 1.35, `ratio ${ratio} out of [0.85, 1.35]`);
  assert.ok(tinyHead.blueprint.parts.earSpread >= 0.95);
  assert.ok(tinyHead.warnings.length >= 4);

  const puppy = normalizeAgentPetBlueprint({ parts: { ears: "puppy", earSpread: 0.72 } });
  assert.ok(puppy.blueprint.parts.earSpread >= 0.95);
});

test("guardrail 2: auto-resolves all 4 mutual-exclusion clipping groups with clear warnings", () => {
  // Group A: sprout vs top hat
  const gA = normalizeAgentPetBlueprint({ parts: { ears: "sprout", accessory: "tophat" } });
  assert.equal(gA.blueprint.parts.accessory, "tophat");
  assert.equal(gA.blueprint.parts.ears, "none");
  assert.ok(gA.warnings.some((w) => w.includes("sprout")));

  // Group B: cat-phones vs tall ears / horns
  const gB = normalizeAgentPetBlueprint({ parts: { ears: "bunny", accessory: "cat-phones" } });
  assert.equal(gB.blueprint.parts.ears, "bunny");
  assert.equal(gB.blueprint.parts.accessory, "none");
  assert.ok(gB.warnings.some((w) => w.includes("cat-phones")));

  // Group C: eyes visor vs accessory visor & glasses facewear
  const gC = normalizeAgentPetBlueprint({
    parts: { eyes: "visor", accessory: "visor", facewear: "round-glasses" },
  });
  assert.equal(gC.blueprint.parts.eyes, "visor");
  assert.equal(gC.blueprint.parts.accessory, "none");
  assert.equal(gC.blueprint.parts.facewear, "none");
  assert.ok(gC.warnings.some((w) => w.includes("visor")));
  assert.ok(gC.warnings.some((w) => w.includes("round-glasses")));

  // Group D: cap vs tall ears/horns AND mask vs protruding mouth
  const gD = normalizeAgentPetBlueprint({
    parts: { ears: "dragon", accessory: "cap", facewear: "mask", mouth: "beak" },
  });
  assert.equal(gD.blueprint.parts.ears, "dragon");
  assert.equal(gD.blueprint.parts.accessory, "none");
  assert.equal(gD.blueprint.parts.facewear, "mask");
  assert.equal(gD.blueprint.parts.mouth, "flat");
});

test("guardrail 3: blocks clamp oversized dimensions, exit facial protection zone, and pull back floating blocks", () => {
  const res = normalizeAgentPetBlueprint({
    blocks: [
      { id: "eye-blocker", attach: "head", shape: "box", x: 0.05, y: 0.02, z: 0.72, sx: 0.75, sy: 0.75, sz: 0.75, color: "#ff0000" },
      { id: "cheek-blocker", attach: "head", shape: "sphere", x: -0.32, y: -0.05, z: 0.70, sx: 0.2, sy: 0.2, sz: 0.2 },
      { id: "satellite", attach: "head", shape: "star", x: 1.5, y: 1.4, z: 1.2, sx: 0.2, sy: 0.2, sz: 0.2 },
    ],
  });
  assert.equal(res.errors.length, 0);
  const [b0, b1, b2] = res.blueprint.blocks;
  assert.ok(b0.sx <= 0.42 && b0.sy <= 0.42 && b0.sz <= 0.42);
  // Center eye-blocker pushed up to forehead safe position (y >= 0.34)
  assert.ok(b0.y >= 0.34, `expected b0.y >= 0.34, got ${b0.y}`);
  // Side blocker pushed outward to cheek safe position (|x| >= 0.48)
  assert.ok(Math.abs(b1.x) >= 0.48, `expected |b1.x| >= 0.48, got ${b1.x}`);
  // Floating satellite pulled back <= 1.35
  const r2 = Math.hypot(b2.x, b2.y, b2.z);
  assert.ok(r2 <= 1.35, `expected satellite r <= 1.35, got ${r2}`);

  // Hard cap MAX_BLOCKS = 24
  const many = Array.from({ length: 32 }, (_, i) => ({ anchor: "top", shape: "sphere", dy: i * 0.01 }));
  const capped = normalizeAgentPetBlueprint({ blocks: many });
  assert.equal(capped.blueprint.blocks.length, MAX_BLOCKS);
  assert.ok(capped.warnings.some((w) => w.includes("truncated")));
});

test("guardrail 4: softens harsh neon colors, derives deep warm outline, and ensures eye contrast", () => {
  const res = normalizeAgentPetBlueprint({
    colors: {
      primary: "#00ff00",
      secondary: "#ff00ff",
      outline: "#f5f5f5",
      eye: "#1fe01f",
    },
  });
  assert.equal(res.errors.length, 0);
  const c = res.blueprint.colors;
  const pri = hexToHslTest(c.primary);
  const sec = hexToHslTest(c.secondary);
  const out = hexToHslTest(c.outline);
  const eye = hexToHslTest(c.eye);

  assert.ok(pri.s <= 0.72 + 1e-3 && pri.l >= 0.16 && pri.l <= 0.96, `primary ${c.primary} S=${pri.s} L=${pri.l}`);
  assert.ok(sec.s <= 0.72 + 1e-3 && sec.l >= 0.16 && sec.l <= 0.96, `secondary ${c.secondary} S=${sec.s} L=${sec.l}`);
  assert.ok(out.l <= 0.26 + 1e-3, `outline ${c.outline} L=${out.l}`);
  assert.ok(Math.abs(eye.l - pri.l) >= 0.275, `eye contrast vs primary too low: ${Math.abs(eye.l - pri.l)}`);
  assert.ok(Math.abs(eye.l - sec.l) >= 0.275, `eye contrast vs secondary too low: ${Math.abs(eye.l - sec.l)}`);
  assert.ok(res.warnings.length >= 4);
});

test("guardrail 5: enforces 16KB JSON cap, 4096 vp1 cap, prototype-pollution immunity, finite numbers, and HTML/control-char stripping", () => {
  // 16 KB JSON rejection
  const hugeJson = JSON.stringify({ name: "a".repeat(MAX_BLUEPRINT_JSON_BYTES + 100) });
  const hugeRes = normalizeAgentPetBlueprint(hugeJson);
  assert.ok(hugeRes.errors.length > 0);
  assert.equal(decodePetInput(hugeJson), null);

  // 4096 vp1 share code rejection
  const hugeVp1 = `vp1.${"A".repeat(MAX_SHARE_CODE_LENGTH + 10)}`;
  const vpRes = normalizeAgentPetBlueprint(hugeVp1);
  assert.ok(vpRes.errors.length > 0);
  assert.equal(decodePetInput(hugeVp1), null);

  // Prototype pollution + non-finite numbers + HTML/script payloads: strictAgent 硬拒绝（与 Rust 一致）
  const maliciousJson = `{"__proto__":{"polluted":true},"constructor":{"prototype":{"hacked":1}},"name":"<b>Evil\\u0007Pet</b><script>x</script>","author":"<i>Bot\\n\\t123456789012345678901234567890</i>","body":{"headScale":"Infinity","bodyScale":"NaN"}}`;
  const cleanRes = normalizeAgentPetBlueprint(maliciousJson);
  assert.ok(cleanRes.errors.length > 0, "strictAgent must hard-reject malicious payload");
  assert.equal(({}).polluted, undefined);
  assert.equal(({}).hacked, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(cleanRes.blueprint, "__proto__"), false);
  assert.ok(cleanRes.errors.some((w) => w.includes("prototype-pollution")));
  assert.ok(cleanRes.errors.some((w) => w.includes("non-finite")));

  // Direct object with NaN / Infinity：strictAgent 硬拒绝
  const nanRes = normalizeAgentPetBlueprint({ body: { headScale: Number.NaN, bodyScale: Number.POSITIVE_INFINITY } });
  assert.ok(nanRes.errors.length > 0);

  // 非 strict 模式仍保持「警告 + 清洗放行」行为
  const softRes = normalizePetBlueprint(maliciousJson, { withWarnings: true });
  assert.equal(softRes.errors.length, 0);
  assert.equal(softRes.blueprint.name, "EvilPetx");
  assert.ok(softRes.blueprint.author.length <= 28);
  assert.ok(!softRes.blueprint.author.includes("<"));
  assert.ok(Number.isFinite(softRes.blueprint.body.headScale));
  assert.ok(Number.isFinite(softRes.blueprint.body.bodyScale));
  assert.ok(softRes.warnings.some((w) => w.includes("prototype-pollution")));
  assert.ok(softRes.warnings.some((w) => w.includes("non-finite")));
});

test("buildAgentBlueprintJsonSchema is single source of truth and its example passes strictAgent with zero warnings", () => {
  const schema = buildAgentBlueprintJsonSchema();
  assert.equal(schema.type, "object");
  assert.deepEqual(schema.properties.basePreset.enum, PET_PRESETS.map((p) => p.id));
  assert.deepEqual(schema.properties.palettePreset.enum, QUICK_PALETTES.map((p) => p.id));
  assert.deepEqual(schema.properties.body.properties.archetype.enum, ARCHETYPES);
  assert.deepEqual(schema.properties.parts.properties.ears.enum, EAR_STYLES);
  assert.deepEqual(schema.properties.parts.properties.eyes.enum, EYE_STYLES);
  assert.deepEqual(schema.properties.parts.properties.mouth.enum, MOUTH_STYLES);
  assert.deepEqual(schema.properties.parts.properties.tail.enum, TAIL_STYLES);
  assert.deepEqual(schema.properties.parts.properties.accessory.enum, WORKSHOP_ACCESSORIES);
  assert.deepEqual(schema.properties.parts.properties.facewear.enum, FACEWEAR_STYLES);
  assert.deepEqual(schema.properties.parts.properties.outfit.enum, OUTFIT_STYLES);
  assert.deepEqual(schema.properties.parts.properties.pattern.enum, PATTERN_STYLES);
  assert.deepEqual(schema.properties.parts.properties.finish.enum, FINISH_STYLES);
  assert.deepEqual(schema.properties.blocks.items.properties.anchor.enum, BLOCK_ANCHOR_NAMES);
  assert.equal(Object.keys(BLOCK_ANCHORS).length, 6);
  assert.ok(Array.isArray(schema.examples) && schema.examples.length >= 1);

  const exRes = normalizeAgentPetBlueprint(schema.examples[0]);
  assert.equal(exRes.errors.length, 0);
  assert.equal(exRes.warnings.length, 0, `schema example should have 0 warnings, got: ${exRes.warnings.join("; ")}`);
});


/* ================= 物种骨架 bodyArchetype ================= */

const b64url = (str) => Buffer.from(str, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const unb64url = (code) => JSON.parse(Buffer.from(code.slice(4).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));

test("BODY_ARCHETYPES whitelist: exactly 9 species, each with zh/en sculpt notes, default parts and radii", () => {
  assert.deepEqual(BODY_ARCHETYPES, ["cat", "capybara", "shiba", "bunny", "bear", "dragon", "duck", "whale", "robot"]);
  assert.equal(DEFAULT_BODY_ARCHETYPE, "cat");
  for (const id of BODY_ARCHETYPES) {
    const info = BODY_ARCHETYPE_INFO[id];
    assert.ok(info && info.name && info.nameEn && info.feature && info.featureEn, `${id} info`);
    assert.ok(BODY_ARCHETYPE_DEFAULT_PARTS[id], `${id} default parts`);
    for (const [k, v] of Object.entries(BODY_ARCHETYPE_DEFAULT_PARTS[id])) {
      const list = { ears: EAR_STYLES, eyes: EYE_STYLES, mouth: MOUTH_STYLES, tail: TAIL_STYLES }[k];
      assert.ok(list?.includes(v), `${id}.${k}=${v} must be a valid enum`);
    }
    if (id !== "cat") assert.equal(BODY_ARCHETYPE_RADII[id].headR.length, 3);
  }
  assert.equal(BODY_ARCHETYPE_RADII.cat, undefined, "cat keeps legacy ARCH_RADII proportions");
});

test("bodyArchetype normalizes into body.bodyArchetype from body / top-level / parts shortcuts; unknown & missing fall back to cat", () => {
  assert.equal(normalizePetBlueprint({}).body.bodyArchetype, "cat");
  assert.equal(normalizePetBlueprint(null).body.bodyArchetype, "cat");
  assert.equal(normalizePetBlueprint({ body: { bodyArchetype: "whale" } }).body.bodyArchetype, "whale");
  assert.equal(normalizePetBlueprint({ bodyArchetype: "robot" }).body.bodyArchetype, "robot");
  assert.equal(normalizePetBlueprint({ parts: { bodyArchetype: "duck" } }).body.bodyArchetype, "duck");
  // 优先级：body > 顶层 > parts
  assert.equal(normalizePetBlueprint({ body: { bodyArchetype: "bear" }, bodyArchetype: "duck", parts: { bodyArchetype: "robot" } }).body.bodyArchetype, "bear");
  assert.equal(normalizePetBlueprint({ bodyArchetype: "duck", parts: { bodyArchetype: "robot" } }).body.bodyArchetype, "duck");
  const bad = normalizePetBlueprint({ bodyArchetype: "unicorn" }, { withWarnings: true });
  assert.equal(bad.blueprint.body.bodyArchetype, "cat");
  assert.ok(bad.warnings.some((w) => w.includes("body.bodyArchetype")));
  for (const evil of ["__proto__", "constructor", 42, null, { a: 1 }]) {
    assert.equal(normalizePetBlueprint({ bodyArchetype: evil }).body.bodyArchetype, "cat");
  }
  // 快捷字段只规范到 body，绝不残留在顶层或 parts
  const bp = normalizePetBlueprint({ bodyArchetype: "shiba", parts: { bodyArchetype: "shiba" } });
  assert.equal(bp.bodyArchetype, undefined);
  assert.equal(bp.parts.bodyArchetype, undefined);
  assert.equal(serializePetBlueprint(bp).body.bodyArchetype, "shiba");
  // 幂等
  assert.deepEqual(normalizePetBlueprint(bp), bp);
});

test("legacy blueprints stay cat: saved JSON with full body (even with basePreset metadata) never changes skeleton", () => {
  const legacy = {
    format: "vibepaw-pet",
    version: 2,
    name: "旧版柴",
    basePreset: "shiba",
    body: { archetype: "chubby", headScale: 1.04, bodyScale: 1.0, chubbiness: 1.08 },
    parts: { ears: "fox", tail: "shiba" },
  };
  const bp = normalizePetBlueprint(legacy);
  assert.equal(bp.body.bodyArchetype, "cat");
  assert.equal(bp.parts.ears, "fox");
  assert.equal(decodePetInput(JSON.stringify(legacy)).body.bodyArchetype, "cat");
  assert.equal(decodePetInput({ ...legacy, bodyArchetype: undefined }).body.bodyArchetype, "cat");
  // 新的声明式输入（未给 body.archetype）才继承 basePreset 的物种骨架
  assert.equal(normalizePetBlueprint({ basePreset: "shiba" }).body.bodyArchetype, "shiba");
  assert.equal(normalizePetBlueprint({ basePreset: "ducky", body: { headScale: 1.1 } }).body.bodyArchetype, "duck");
});

test("species default parts apply only when not explicitly given (duck: no ears + beak; whale: no ears/tail; shiba: fox ears + curl)", () => {
  const duck = normalizePetBlueprint({ bodyArchetype: "duck" });
  assert.equal(duck.parts.ears, "none");
  assert.equal(duck.parts.mouth, "beak");
  assert.equal(duck.parts.tail, "none");
  const whale = normalizePetBlueprint({ bodyArchetype: "whale" });
  assert.equal(whale.parts.ears, "none");
  assert.equal(whale.parts.tail, "none");
  const shiba = normalizePetBlueprint({ bodyArchetype: "shiba" });
  assert.equal(shiba.parts.ears, "fox");
  assert.equal(shiba.parts.tail, "shiba");
  // 显式字段优先，非 strict 模式无损保留
  const explicit = normalizePetBlueprint({ bodyArchetype: "duck", parts: { ears: "cat", mouth: "smile" } });
  assert.equal(explicit.parts.ears, "cat");
  assert.equal(explicit.parts.mouth, "smile");
  // cat 骨架默认值与旧版一致
  const cat = normalizePetBlueprint({});
  assert.equal(cat.parts.ears, "cat");
  assert.equal(cat.parts.mouth, "cat");
  assert.equal(cat.parts.tail, "cat");
});

test("vp1 share code: legacy 4-element b decodes to cat; new codes append b[4] and round-trip losslessly for all 9 species", () => {
  const legacyCompact = {
    n: "老短码",
    a: "Old",
    b: ["chubby", 1.04, 1.0, 1.08],
    c: ["#eaa44f", "#fff7e8", "#d97236", "#3a2314", "#1b1410", "#ff857a"],
    p: ["fox", 0.9, 1.05, "round", "cat", 1, "shiba", "none", "#fbbf24"],
    e: ["none", "#1e293b", "scarf", "#ef4444", "none", "vinyl"],
    k: null,
    x: [],
  };
  const legacy = decodePetInput(`vp1.${b64url(JSON.stringify(legacyCompact))}`);
  assert.equal(legacy.body.bodyArchetype, "cat");
  assert.equal(legacy.parts.ears, "fox");
  assert.equal(legacy.parts.tail, "shiba");

  for (const arch of BODY_ARCHETYPES) {
    const src = normalizePetBlueprint({ body: { bodyArchetype: arch, archetype: "plush", headScale: 1.1 } });
    const code = encodePetShareCode(src);
    const compact = unb64url(code);
    assert.equal(compact.b.length, 5);
    assert.deepEqual(compact.b.slice(0, 4), ["plush", 1.1, 1, 1], "old decoders read b[0..3] unchanged");
    assert.equal(compact.b[4], arch);
    const back = decodePetInput(code);
    assert.equal(back.body.bodyArchetype, arch);
    assert.deepEqual(back.body, src.body);
    assert.deepEqual(back.parts, src.parts);
    assert.deepEqual(back.colors, src.colors);
    assert.equal(decodePetInput({ bodyArchetype: arch }).body.bodyArchetype, arch);
    assert.equal(decodePetInput(JSON.stringify({ body: { bodyArchetype: arch } })).body.bodyArchetype, arch);
    assert.equal(decodePetInput(JSON.stringify({ parts: { bodyArchetype: arch } })).body.bodyArchetype, arch);
  }
});

test("external object, JSON and vp1 imports reject all explicit invalid species, even shadowed aliases", () => {
  const validCode = encodePetShareCode({ bodyArchetype: "duck" });
  const compact = unb64url(validCode);
  const errorAt = (field) => (err) =>
    err instanceof InvalidBodyArchetypeError && err.field === field && /expected a valid bodyArchetype/.test(err.message);
  const asCode = (raw) => `vp1.${b64url(JSON.stringify(raw))}`;
  for (const value of [null, "alien", 123, "", {}, false, "<script>"]) {
    for (const [field, raw] of [
      ["body.bodyArchetype", { body: { bodyArchetype: value }, bodyArchetype: "duck" }],
      ["bodyArchetype", { bodyArchetype: value, body: { bodyArchetype: "cat" } }],
      ["parts.bodyArchetype", { parts: { bodyArchetype: value }, bodyArchetype: "robot" }],
    ]) {
      assert.throws(() => decodePetInput(raw), errorAt(field));
      assert.throws(() => decodePetInput(JSON.stringify(raw)), errorAt(field));
      assert.throws(() => decodePetInput(asCode({ ...compact, ...raw })), errorAt(field));
    }
    const tampered = asCode({ ...compact, b: [...compact.b.slice(0, 4), value] });
    assert.throws(() => decodePetInput(tampered), errorAt("vp1.b[4]"));
    assert.throws(() => decodePetInput(`https://vibepaw.app/workshop#pet=${tampered.slice(0, 45)}\n${tampered.slice(45)}`),
      errorAt("vp1.b[4]"));
  }
  assert.throws(() => decodePetInput({ bodyArchetype: "alien" }), errorAt("bodyArchetype"));
  assert.throws(() => decodePetInput(JSON.stringify({ bodyArchetype: "alien", name: validCode })), errorAt("bodyArchetype"));
});

test("workshop file and desktop import show a field error instead of applying invalid JSON", async () => {
  function entryPoint(path, start, end) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    const first = source.indexOf(start);
    const last = source.indexOf(end, first);
    assert.ok(first >= 0 && last > first);
    return source.slice(first, last);
  }
  const raw = JSON.stringify({
    format: "vibepaw-pet",
    name: "Invalid skeleton",
    body: { bodyArchetype: "alien" },
    keyboard: { board: "#aabbcc" },
  });

  let importFile;
  const importModal = { hidden: false };
  const workshopMessages = [];
  runInNewContext(entryPoint("../docs/workshop.js", "function decodeWorkshopImport", "function tryLoadInitialPet"), {
    decodePetInput: decodeDemoPetInput,
    InvalidBodyArchetypeError: DemoBodyArchetypeError,
    lang: "en",
    document: { getElementById: () => ({ addEventListener() {} }) },
    imFile: {
      files: [{ text: async () => raw }],
      addEventListener: (_type, fn) => { importFile = fn; },
    },
    importModal,
    applyBlueprint: () => assert.fail("the workshop must reject the invalid pet"),
    showToast: (msg) => workshopMessages.push(msg),
  });
  await importFile();
  assert.equal(importModal.hidden, false);
  assert.match(workshopMessages[0], /body\.bodyArchetype: expected/);

  const desktopMessages = [];
  let attemptedFallback = false;
  let appliedTheme = false;
  const importDesktop = runInNewContext(`
    ${entryPoint("../src/app.js", "function showPetArchetypeImportError", "async function openNativeImportPicker")}
    loadThemeOrPetText;
  `, {
    decodePetInput,
    InvalidBodyArchetypeError,
    MAX_BLUEPRINT_JSON_BYTES,
    TextEncoder,
    extractPlazaCode: (text) => { attemptedFallback = true; return extractPlazaCode(text); },
    importCustomPetBlueprint: () => assert.fail("the desktop must reject the invalid pet"),
    adoptPlazaByCode: () => assert.fail("a code embedded in the JSON must not be adopted"),
    normalizeTheme: () => { appliedTheme = true; },
    showUpdateToast: ({ text }) => desktopMessages.push(text),
  });
  assert.equal(await importDesktop(raw), false);
  assert.equal(attemptedFallback, false, "invalid pet JSON must not fall back to a plaza code or theme");
  assert.match(desktopMessages[0], /body\.bodyArchetype/);

  const oversized = JSON.stringify({ ...JSON.parse(raw), name: "VP-AAAAAA", note: " ".repeat(MAX_BLUEPRINT_JSON_BYTES) });
  assert.equal(await importDesktop(oversized), false);
  assert.equal(appliedTheme, false);
  assert.match(desktopMessages[1], /16 KB/);
  assert.equal(extractPlazaCode(raw.replace("Invalid skeleton", "VP-AAAAAA")), "");
});

test("buildAgentBlueprintJsonSchema exposes body.bodyArchetype + top-level/parts shortcuts with 9 enums, descriptions and species guardrails", () => {
  const schema = buildAgentBlueprintJsonSchema();
  const bodyArch = schema.properties.body.properties.bodyArchetype;
  assert.deepEqual(bodyArch.enum, BODY_ARCHETYPES);
  assert.equal(bodyArch.default, "cat");
  for (const id of BODY_ARCHETYPES) assert.ok(bodyArch.description.includes(id), `description mentions ${id}`);
  assert.deepEqual(schema.properties.bodyArchetype.enum, BODY_ARCHETYPES);
  assert.deepEqual(schema.properties.parts.properties.bodyArchetype.enum, BODY_ARCHETYPES);
  const g = schema["x-guardrails"];
  assert.deepEqual(Object.keys(g.bodyArchetypes), BODY_ARCHETYPES);
  assert.equal(g.bodyArchetypes.duck.defaultParts.ears, "none");
  const rules = g.bodyArchetypeRules.map((r) => r.rule);
  for (const r of ["duck-whale-no-mammal-ears", "duck-bill", "built-in-tail", "dragon-tail-wings", "robot-crt-screen", "muzzle-vs-mask"]) {
    assert.ok(rules.includes(r), `rule ${r}`);
  }
  // 示例保持与 SKILL.md 同步，不受新增字段影响
  assert.equal(schema.examples[0].basePreset, "shiba");
});

test("strictAgent species guardrails: duck/whale ears, duck bill, built-in tails, robot CRT screen and muzzle masks resolve with warnings", () => {
  const duck = normalizeAgentPetBlueprint({ bodyArchetype: "duck", parts: { ears: "bunny", mouth: "fang", tail: "fox", facewear: "mask" } });
  assert.equal(duck.errors.length, 0);
  assert.equal(duck.blueprint.parts.ears, "none");
  assert.equal(duck.blueprint.parts.mouth, "beak");
  assert.equal(duck.blueprint.parts.tail, "none");
  assert.equal(duck.blueprint.parts.facewear, "none");
  assert.ok(duck.warnings.some((w) => w.includes('bodyArchetype "duck"') && w.includes("parts.ears")));
  assert.ok(!duck.warnings.some((w) => w.includes('-> "flat"')), "species rule wins before generic mask rule");

  const whale = normalizeAgentPetBlueprint({ bodyArchetype: "whale", parts: { ears: "cat", tail: "mermaid", accessory: "crown" } });
  assert.equal(whale.blueprint.parts.ears, "none");
  assert.equal(whale.blueprint.parts.tail, "none");
  assert.equal(whale.blueprint.parts.accessory, "crown", "crown/halo stay compatible on the clear crown");
  const angel = normalizeAgentPetBlueprint({ bodyArchetype: "whale", parts: { tail: "wings" } });
  assert.equal(angel.blueprint.parts.tail, "wings", "back items stay compatible");

  const dragon = normalizeAgentPetBlueprint({ bodyArchetype: "dragon", parts: { tail: "bat-wings" } });
  assert.equal(dragon.blueprint.parts.tail, "dragon");

  const robot = normalizeAgentPetBlueprint({ bodyArchetype: "robot", parts: { facewear: "sunglasses", accessory: "visor", ears: "antenna", mouth: "cat" } });
  assert.equal(robot.blueprint.parts.facewear, "none");
  assert.equal(robot.blueprint.parts.accessory, "none");
  assert.equal(robot.blueprint.parts.ears, "antenna", "antenna stays compatible");
  assert.ok(robot.warnings.some((w) => w.includes("CRT")));
  const robotHat = normalizeAgentPetBlueprint({ bodyArchetype: "robot", parts: { accessory: "tophat" } });
  assert.equal(robotHat.blueprint.parts.accessory, "tophat");

  for (const arch of ["capybara", "shiba", "bear", "dragon"]) {
    const r = normalizeAgentPetBlueprint({ bodyArchetype: arch, parts: { facewear: "mask" } });
    assert.equal(r.blueprint.parts.facewear, "none", `${arch} mask cleared`);
  }
  // cat 骨架不受物种护栏影响
  const cat = normalizeAgentPetBlueprint({ parts: { ears: "bunny", facewear: "mask", mouth: "smile" } });
  assert.equal(cat.blueprint.parts.ears, "bunny");
  assert.equal(cat.blueprint.parts.facewear, "mask");
  // 物种骨架积木包络使用物种半径
  const far = normalizeAgentPetBlueprint({ bodyArchetype: "whale", blocks: [{ attach: "head", x: 1.5, y: 1.5, z: 1.3 }] });
  const b = far.blueprint.blocks[0];
  assert.ok(Math.hypot(b.x, b.y, b.z) <= 1.22 + 1e-6);
});

test("PET_PRESETS cover all 9 body archetypes with curated species mapping", () => {
  const byArch = new Map();
  for (const p of PET_PRESETS) {
    assert.ok(BODY_ARCHETYPES.includes(p.body.bodyArchetype), `${p.id} bodyArchetype`);
    byArch.set(p.body.bodyArchetype, [...(byArch.get(p.body.bodyArchetype) || []), p.id]);
    const bp = normalizePetBlueprint({ basePreset: p.id });
    assert.equal(bp.body.bodyArchetype, p.body.bodyArchetype, `${p.id} basePreset inherits its skeleton`);
    // 官方预设本身通过物种 strict 护栏不再被改写（预设已与骨架匹配）
    const strict = normalizeAgentPetBlueprint({ basePreset: p.id });
    assert.equal(strict.errors.length, 0);
    for (const k of ["ears", "mouth", "tail", "facewear", "accessory"]) {
      assert.equal(strict.blueprint.parts[k], bp.parts[k], `${p.id}.${k} must already satisfy species guardrails`);
    }
  }
  assert.deepEqual([...byArch.keys()].sort(), [...BODY_ARCHETYPES].sort());
  const expect = {
    "yuzu-capy": "capybara", shiba: "shiba", "corgi-pup": "shiba", "sakura-bunny": "bunny",
    "matcha-bear": "bear", "strawberry-bear": "bear", "panda-bao": "bear", "dragon-baby": "dragon",
    ducky: "duck", "angel-cloud": "whale", "cyber-bot": "robot", "ragdoll-cat": "cat", "office-cat": "cat", "witch-kitty": "cat",
  };
  for (const [id, arch] of Object.entries(expect)) {
    assert.equal(PET_PRESETS.find((p) => p.id === id).body.bodyArchetype, arch, id);
  }
});

function desktopHarness(overrides = {}) {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  const part = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)));
  const noop = () => {};
  const storage = new Map(), storageWrites = [], timers = new Map(), messages = [];
  const S = {
    customPets: [], pressed: new Set(), liveHeld: new Set(), hearts: [], stars: [], puffs: [],
    skinIndex: 0, activeCustomPet: null, activeCustomPetId: null,
  };
  const SKINS = ["cat", "dimo", "naiwa"].map(id => ({ id, live3d: id }));
  const ctx = {
    S, T: {}, isObsMode: false, normalizePetBlueprint, normalizeAgentPetBlueprint,
    SKINS, SKIN: () => SKINS[S.skinIndex], live: null,
    autostartCopy: {}, trayUpdateLabel: noop, resolveSkinId: id => id, syncActivePetUiTheme: noop,
    mountLive: async () => {}, hideKeyBadge: noop, wakeFrame: noop, syncHitShape: noop,
    syncPresencePetKind: noop, updateMenuState: noop, hideUpdateToast: noop, traySyncTimer: 0,
    showUpdateToast: msg => messages.push(msg),
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => { storageWrites.push(key); storage.set(key, String(value)); },
      removeItem: key => { storageWrites.push(key); storage.delete(key); },
    },
    applyStartupAiMonitor,
    readDisabledAiToolsState,
    readStorageItem,
    getSafeLocalStorage() { return ctx.localStorage; },
    setTimeout: (fn, ms) => { timers.set(ms, fn); return ms; }, clearTimeout: id => timers.delete(id),
    ...overrides,
  };
  runInNewContext([
    part("function getActiveSkinId", "function syncActivePetUiTheme"),
    part("let petGeneration", "// ---- P2"),
    part("async function adoptPlazaByCode", "// ---- P3"),
    part("const MAX_SAVED_CUSTOM_PETS", "function showPetArchetypeImportError"),
    part("async function switchSkin", "const RECOMMEND_SCALES"),
    part("function scheduleTraySync", "async function resetScaleToRecommended"),
    part("function applyBootAiMonitor", "function applyAiStatuses"),
    part("async function undoLastAgentPetChange", "function triggerLocalDismiss"),
  ].join("\n"), ctx);
  return { ...ctx, messages, storage, storageWrites, timers };
}

test("desktop direct import preserves all 48 pets and never mirrors failed or pending writes", async () => {
  const pending = Promise.withResolvers();
  const calls = [];
  const h = desktopHarness({ invoke(cmd) { calls.push(cmd); return pending.promise; } });
  const list = Array.from({ length: 48 }, (_, i) => ({ id: "p" + i, name: "pet" + i }));
  h.S.customPets = structuredClone(list);
  assert.equal(await h.importCustomPetBlueprint(PET_PRESETS[0]), null);
  assert.match(h.messages.pop().text, /48/);
  assert.deepEqual(h.S.customPets, list);
  assert.equal(calls.length, 0);
  h.S.customPets = [];
  const imported = h.importCustomPetBlueprint(PET_PRESETS[0]);
  await Promise.resolve();
  assert.equal(h.storage.size, 0);
  assert.equal(h.messages.length, 0);
  pending.reject(new Error("disk full"));
  assert.equal(await imported, null);
  assert.deepEqual(calls, ["import_custom_pet"]);
  assert.match(h.messages.pop().text, /未保存.*disk full/);
  assert.equal(h.storage.size, 0);
  assert.equal(h.S.customPets.length, 0);
});

test("desktop duplicate binds expectedExistingId and refuses a mismatched overwrite", async () => {
  const incoming = normalizePetBlueprint(PET_PRESETS[0]);
  const existing = { ...incoming, id: "stable" };
  const moved = { ...existing, id: "moved" };
  const imports = [];
  let library = [existing];
  let revision = 3;
  const h = desktopHarness({ async invoke(cmd, args) {
    if (cmd === "get_custom_pets_store") throw new Error("read the library with load_custom_pets_store");
    if (cmd === "load_custom_pets_store") {
      assert.equal(args && Object.keys(args).length, 0);
      return { version: 1, pets: library, revision, activeCustomPetId: library[0]?.id || null };
    }
    if (cmd === "set_active_custom_pet") return { version: 1, revision, activeCustomPetId: args.activeCustomPetId, pets: library };
    assert.equal(cmd, "import_custom_pet");
    imports.push(args);
    assert.equal(args.blueprint.id, incoming.id);
    if (args.expectedExistingId) assert.notEqual(args.blueprint.id, args.expectedExistingId);
    if (!args.allowOverwrite) throw `already_exists:${existing.id}:${existing.name}`;
    if (args.expectedExistingId !== library[0].id) throw `overwrite_target_mismatch:${library[0].id}:${library[0].name}`;
    const saved = { ...args.blueprint, id: args.expectedExistingId };
    library = [saved];
    return { pet: saved, pets: library, revision: ++revision };
  } });
  h.S.customPets = [existing];
  await h.importCustomPetBlueprint(incoming);
  assert.equal(imports[0].allowOverwrite, false);
  assert.equal(imports[0].expectedExistingId, undefined);
  assert.equal(h.storage.size, 0);
  assert.equal(h.S.customConflict.existingId, "stable");
  assert.equal(h.S.customConflict.revision, revision);
  const promptBar = h.messages.pop();
  assert.match(promptBar.text, /替换/);
  assert.match(promptBar.kind, /custom-conflict/);
  library = [moved];
  await promptBar.actions[0].onClick();
  assert.equal(imports.length, 2);
  assert.equal(imports[1].allowOverwrite, true);
  assert.equal(imports[1].expectedExistingId, "stable");
  const again = h.messages.pop();
  assert.match(again.text, /作品库已更新/);
  assert.equal(h.S.customConflict.existingId, "moved");
  await again.actions[0].onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(imports[2].expectedExistingId, "moved");
  assert.equal(imports[2].allowOverwrite, true);
  assert.equal(JSON.parse(h.storage.get("vibepaw.customPets"))[0].id, "moved");
  assert.equal(h.S.customPetsRevision, revision);
});

test("the atomic plaza fallback sends no plaza code and preserves both revisioned imports", async () => {
  const disk = [];
  const h = desktopHarness({ async invoke(cmd, args) {
    if (cmd === "import_custom_pet") throw "Command import_custom_pet not found";
    if (cmd === "set_active_custom_pet") return { revision: 1, activeCustomPetId: args.activeCustomPetId };
    assert.equal(cmd, "adopt_plaza_pet");
    assert.equal(args.code, null);
    disk.unshift(args.blueprint);
    return { status: "adopted", outcome: { pet: args.blueprint, pets: [...disk], revision: disk.length } };
  } });
  await Promise.all(PET_PRESETS.slice(0, 2).map(bp => h.importCustomPetBlueprint(bp)));
  assert.equal(JSON.parse(h.storage.get("vibepaw.customPets")).length, 2);
  assert.equal(h.S.activeCustomPetId, PET_PRESETS[1].id);
});

test("confirmed replace keeps the incoming blueprint id beside expectedExistingId", async () => {
  const incoming = normalizePetBlueprint(PET_PRESETS[0]);
  const calls = [];
  const h = desktopHarness({ async invoke(cmd, args) {
    calls.push([cmd, args]);
    if (cmd === "import_custom_pet") {
      assert.equal(args.blueprint.id, incoming.id);
      if (!args.allowOverwrite) throw `already_exists:stable:${incoming.name}`;
      assert.equal(args.expectedExistingId, "stable");
      assert.notEqual(args.blueprint.id, args.expectedExistingId);
      throw "Command import_custom_pet not found";
    }
    if (cmd === "load_custom_pets_store") return { revision: 3, pets: [{ ...incoming, id: "stable" }] };
    if (cmd === "overwrite_plaza_pet") {
      assert.equal(args.code, null);
      assert.equal(args.blueprint.id, incoming.id);
      assert.equal(args.expectedExistingId, "stable");
      return {
        version: 1,
        revision: 4,
        activeCustomPetId: "stable",
        pet: { ...args.blueprint, id: "stable" },
        pets: [{ ...args.blueprint, id: "stable" }],
      };
    }
    if (cmd === "set_active_custom_pet") {
      return { version: 1, revision: 4, activeCustomPetId: args.activeCustomPetId, pets: [] };
    }
    throw new Error(cmd);
  } });
  await h.importCustomPetBlueprint(incoming);
  const prompt = h.messages.pop();
  await prompt.actions[0].onClick();
  const overwrite = calls.find(([cmd]) => cmd === "overwrite_plaza_pet");
  assert.ok(overwrite);
  assert.equal(overwrite[1].blueprint.id, incoming.id);
  assert.notEqual(overwrite[1].blueprint.id, overwrite[1].expectedExistingId);
  assert.equal(h.S.customPetsRevision, 4);
});

test("plaza overwrite binds expectedExistingId and reconfirms when the target moved", async () => {
  const incoming = normalizePetBlueprint(PET_PRESETS[0]);
  const calls = [];
  let library = [{ ...incoming, id: "stable" }];
  let revision = 2;
  const h = desktopHarness({ async invoke(cmd, args) {
    calls.push([cmd, args]);
    if (cmd === "fetch_plaza_pet_by_code") return { ok: true, pet: { blueprint: incoming, author: "广场玩家", name: incoming.name } };
    if (cmd === "load_custom_pets_store") {
      assert.equal(args && Object.keys(args).length, 0);
      return { version: 1, revision, activeCustomPetId: library[0]?.id || null, pets: library };
    }
    if (cmd === "adopt_plaza_pet") {
      assert.equal(args.blueprint.id, incoming.id);
      assert.equal(args.expectedExistingId, undefined);
      return { status: "already_exists", existingId: "stable", existingName: library[0].name, revision };
    }
    if (cmd === "overwrite_plaza_pet") {
      assert.equal(args.code, "VP-ABC123");
      assert.equal(args.blueprint.id, incoming.id);
      assert.notEqual(args.blueprint.id, args.expectedExistingId);
      if (args.expectedExistingId !== library[0].id) throw `overwrite_target_mismatch:${library[0].id}:${library[0].name}`;
      revision += 1;
      const saved = { ...args.blueprint, id: args.expectedExistingId };
      library = [saved];
      return { version: 1, revision, activeCustomPetId: saved.id, pet: saved, pets: library };
    }
    throw new Error(`unexpected ${cmd}`);
  } });
  await h.adoptPlazaByCode("VP-ABC123");
  await h.messages.at(-1).actions[0].onClick();
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
  const ask = h.messages.at(-1);
  assert.match(ask.text, /要用广场版本覆盖/);
  library = [{ ...incoming, id: "moved" }];
  await ask.actions[0].onClick();
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
  const again = h.messages.at(-1);
  assert.match(again.text, /作品库已更新/);
  assert.equal(calls.filter(([cmd]) => cmd === "overwrite_plaza_pet").at(-1)[1].expectedExistingId, "stable");
  await again.actions[0].onClick();
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
  const done = calls.filter(([cmd]) => cmd === "overwrite_plaza_pet").at(-1)[1];
  assert.equal(done.expectedExistingId, "moved");
  assert.equal(done.blueprint.id, incoming.id);
  assert.equal(h.S.customPetsRevision, revision);
});

test("selecting and deleting pets use active and delete commands and reload a stale revision", async () => {
  const pet = normalizePetBlueprint(PET_PRESETS[0]);
  const other = normalizePetBlueprint(PET_PRESETS[1]);
  const calls = [];
  let stale = true;
  const h = desktopHarness({ async invoke(cmd, args) {
    calls.push([cmd, args]);
    if (cmd === "set_active_custom_pet") {
      if (stale) {
        stale = false;
        throw "stale_store_revision: 1";
      }
      return { revision: 8, activeCustomPetId: args.activeCustomPetId };
    }
    if (cmd === "get_custom_pets_store") throw new Error("read the library with load_custom_pets_store");
    if (cmd === "load_custom_pets_store") return { version: 1, revision: 7, pets: [pet, other], activeCustomPetId: pet.id };
    if (cmd === "delete_custom_pet") return { revision: 9, pets: [pet], activeCustomPetId: pet.id };
    return { revision: 6 };
  } });
  h.S.customPets = [pet, other];
  await h.switchToCustomPet(pet.id);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.filter(([cmd]) => cmd === "set_active_custom_pet").length, 2);
  assert.equal(calls.some(([cmd, args]) => cmd === "load_custom_pets_store" && args && Object.keys(args).length === 0), true);
  assert.equal(calls.some(([cmd]) => cmd === "get_custom_pets_store"), false);
  assert.equal(calls.some(([cmd, args]) => cmd === "sync_custom_pets_store" && args?.mergeWithDisk === false), false);
  assert.equal(h.S.customPetsRevision, 8);
  assert.equal(h.S.activeCustomPetId, pet.id);
  await h.removeCustomPet(other.id);
  assert.equal(calls.some(([cmd, args]) => cmd === "delete_custom_pet" && args.petId === other.id), true);
  assert.equal(h.S.customPets.some((item) => item.id === other.id), false);
  assert.equal(h.S.customPetsRevision, 9);
});

test("manual switch invalidates plaza timeout, slow loads and late fetches, tray agrees with bridge", async () => {
  const slow = Promise.withResolvers(), calls = [];
  const pet = normalizePetBlueprint(PET_PRESETS[0]);
  const h = desktopHarness({
    async invoke(cmd, args) {
      calls.push([cmd, args]);
      if (cmd === "fetch_plaza_pet_by_code") return { ok: true, pet: { blueprint: pet } };
    },
    mountLive: async id => { if (id === "dimo") await slow.promise; },
  });
  await h.adoptPlazaByCode("VP-ABC123");
  const expired = h.timers.get(60000);
  assert.equal(typeof expired, "function");
  const first = h.switchSkin("dimo");
  assert.equal(h.timers.has(60000), false);
  await h.switchSkin("naiwa");
  slow.resolve();
  await first;
  expired();
  assert.equal(h.storage.get("vibepaw.skin"), "naiwa");
  const lookup = h.adoptPlazaByCode("VP-ABC123");
  h.S.customPets = [pet];
  await h.switchToCustomPet(pet.id);
  await lookup;
  assert.equal(h.timers.has(60000), false);
  h.scheduleTraySync();
  h.timers.get(60)();
  assert.deepEqual(calls.slice(-2).map(([cmd, args]) => [cmd, args.skin]), [
    ["sync_bridge_state", "custom"], ["sync_tray_state", "custom"],
  ]);
});

test("AI preferences are sent before startup awaits the library, model or autostart", () => {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  const start = app.slice(app.indexOf("async function start()"));
  const bootCall = start.indexOf("applyBootAiMonitor(");
  assert.ok(bootCall > start.indexOf("SAFE_LOCAL_STORAGE") && bootCall < start.indexOf("await "));
  assert.equal(start.match(/applyBootAiMonitor\(/g).length, 1);
  const bootFn = app.slice(app.indexOf("function applyBootAiMonitor"), app.indexOf("function syncAiMonitorBackend"));
  assert.match(bootFn, /syncAiMonitorBackend\(\)/);
  assert.match(bootFn, /readDisabledAiToolsState\(/);
  assert.doesNotMatch(bootFn, /await /);
  assert.match(app, /invoke\("set_ai_monitor_prefs"/);
  assert.match(app, /S\.aiMonitorConfirmed === true && S\.aiDisabledToolsOk === true && !!S\.aiEnabled/);
  assert.match(app, /hasPriorInstallStorage\(SAFE_LOCAL_STORAGE\)/);
  assert.match(app, /getSafeLocalStorage\(\)/);
  assert.doesNotMatch(app, /globalThis\.localStorage/);
  assert.doesNotMatch(app, /set_ai_monitor_enabled/);
  assert.match(app, /invoke\("load_custom_pets_store", \{\}\)/);
  assert.match(app, /vibepaw\.customPets\.migratedV1/);
  assert.doesNotMatch(app, /get_custom_pets_store/);
  assert.doesNotMatch(app, /\{\s*\.\.\.norm,\s*id:\s*replaceId\s*\}/);
  assert.match(app, /expectedExistingId: replaceId/);
  assert.match(app, /writePlazaPet\("overwrite_plaza_pet", code, norm, expectedExistingId\)/);
});

test("a throwing localStorage getter does not crash boot and stays fail-closed", () => {
  const scope = {};
  Object.defineProperty(scope, "localStorage", {
    configurable: true,
    get() { throw new Error("SecurityError"); },
  });
  const inert = {
    getItem() { return null; },
    setItem() {},
    removeItem() {},
    key() { return null; },
    get length() { return 0; },
  };
  let storage;
  assert.doesNotThrow(() => { storage = getSafeLocalStorage(scope); });
  assert.equal(storage, null);
  assert.doesNotThrow(() => {
    assert.equal(hasPriorInstallStorage(storage), false);
    const safeStore = storage || inert;
    createStatsTracker({ storage: safeStore });
    createStarPromptController({ storage: safeStore });
    createAutostartNudgeController({ storage: safeStore });
    createEncourageEngine({ storage: safeStore });
  });
  const calls = [];
  const h = desktopHarness({
    invoke(cmd, args) {
      calls.push([cmd, args]);
      return Promise.resolve();
    },
  });
  assert.doesNotThrow(() => h.applyBootAiMonitor(storage));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "set_ai_monitor_prefs");
  assert.equal(calls[0][1].enabled, false);
  assert.equal(calls.some(([, args]) => args?.enabled === true), false);
});

test("a corrupt or unreadable disabled-tool list never sends enabled true", () => {
  const calls = [];
  const h = desktopHarness({
    invoke(cmd, args) {
      calls.push([cmd, args]);
      return Promise.resolve();
    },
  });
  const corrupt = {
    getItem(key) {
      if (key === "vibepaw.aiMonitor") return "1";
      if (key === AI_DISABLED_TOOLS_KEY) return "{bad";
      return null;
    },
  };
  h.applyBootAiMonitor(corrupt);
  assert.equal(calls.some(([, args]) => args?.enabled === true), false);
  assert.equal(calls.at(-1)[1].enabled, false);
  h.syncAiMonitorBackend();
  assert.equal(calls.every(([, args]) => args.enabled === false), true);

  calls.length = 0;
  const throwing = {
    getItem(key) {
      if (key === AI_DISABLED_TOOLS_KEY) throw new Error("denied");
      if (key === "vibepaw.aiMonitor") return null;
      return null;
    },
  };
  h.applyBootAiMonitor(throwing);
  assert.equal(calls.some(([, args]) => args?.enabled === true), false);
  assert.equal(h.S.aiMonitorConfirmed, true);
  assert.equal(h.S.aiDisabledToolsOk, false);

  calls.length = 0;
  const open = {
    getItem(key) {
      if (key === "vibepaw.aiMonitor") return "1";
      if (key === AI_DISABLED_TOOLS_KEY) return JSON.stringify(["grok"]);
      return null;
    },
  };
  h.applyBootAiMonitor(open);
  assert.equal(calls.at(-1)[1].enabled, true);
  assert.deepEqual([...calls.at(-1)[1].disabledTools], ["grok"]);
});

test("stale or revision-less pet snapshots cannot resurrect a deleted pet", async () => {
  const deleted = normalizePetBlueprint(PET_PRESETS[0]);
  const survivor = normalizePetBlueprint(PET_PRESETS[1]);
  const calls = [];
  const h = desktopHarness({
    async invoke(cmd, args) {
      calls.push([cmd, args]);
      if (cmd === "load_custom_pets_store") {
        return { version: 1, revision: 1, pets: [deleted, survivor], activeCustomPetId: deleted.id };
      }
      if (cmd === "sync_custom_pets_store") throw new Error("mirror write");
      return {};
    },
  });
  h.S.customPets = [survivor];
  h.S.activeCustomPetId = survivor.id;
  h.S.activeCustomPet = survivor;
  h.S.customPetsRevision = 5;
  h.localStorage.setItem("vibepaw.customPets", JSON.stringify([survivor]));
  h.localStorage.setItem("vibepaw.activeCustomPetId", survivor.id);
  const mirror = h.storage.get("vibepaw.customPets");
  const active = h.storage.get("vibepaw.activeCustomPetId");

  assert.equal(await h.pullCustomPetsFromDisk(), null);
  assert.equal(h.applyDiskPetSnapshot({ pets: [deleted], activeCustomPetId: deleted.id }), false);
  h.handleMcpPayload({
    action: "apply_custom_pet",
    operation: "apply",
    pet: deleted,
    pets: [deleted, survivor],
    activeCustomPetId: deleted.id,
    revision: 2,
  });
  h.handleMcpPayload({
    action: "apply_custom_pet",
    operation: "patch",
    pet: deleted,
    pets: [deleted],
    activeCustomPetId: deleted.id,
  });

  assert.deepEqual(h.S.customPets.map((p) => p.id), [survivor.id]);
  assert.equal(h.S.activeCustomPetId, survivor.id);
  assert.equal(h.S.customPetsRevision, 5);
  assert.equal(h.storage.get("vibepaw.customPets"), mirror);
  assert.equal(h.storage.get("vibepaw.activeCustomPetId"), active);
  assert.equal(calls.some(([cmd]) => cmd === "sync_custom_pets_store"), false);
});

function desktopPetState(h) {
  return {
    pets: Array.from(h.S.customPets),
    revision: h.S.customPetsRevision,
    activeId: h.S.activeCustomPetId,
    activePet: h.S.activeCustomPet,
    previewTimer: h.timers.get(15000),
    mirror: new Map(h.storage),
    writes: h.storageWrites.length,
  };
}

test("late import and undo snapshots cannot overwrite a newer Agent library or cancel its preview", async (t) => {
  const [oldPet, latestPet, preview] = PET_PRESETS.slice(0, 3).map(p => normalizePetBlueprint(p));
  for (const revision of [4, undefined, null, -1, 4.5, "6"]) {
    await t.test(`reply revision ${JSON.stringify(revision)}`, async () => {
      const importSent = Promise.withResolvers();
      const importReply = Promise.withResolvers();
      const undoReply = Promise.withResolvers();
      const h = desktopHarness({
        invoke(cmd) {
          if (cmd === "import_custom_pet") {
            importSent.resolve();
            return importReply.promise;
          }
          assert.equal(cmd, "undo_last_custom_pet_change");
          return undoReply.promise;
        },
      });
      const imported = h.importCustomPetBlueprint(oldPet);
      const undone = h.undoLastAgentPetChange();
      await importSent.promise;
      h.handleMcpPayload({
        action: "apply_custom_pet", pet: latestPet, pets: [latestPet], activeCustomPetId: latestPet.id, revision: 5,
      });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(h.S.activeCustomPetId, latestPet.id);
      assert.equal(h.S.activeCustomPet.id, latestPet.id);
      assert.deepEqual(Array.from(h.S.customPets, p => p.id), [latestPet.id]);
      assert.deepEqual(JSON.parse(h.storage.get("vibepaw.customPets")).map(p => p.id), [latestPet.id]);
      assert.equal(h.storage.get("vibepaw.activeCustomPetId"), latestPet.id);
      await h.previewCustomPetTemporarily(preview);
      assert.equal(h.S.activeCustomPet.id, preview.id);
      assert.equal(typeof h.timers.get(15000), "function");

      const before = desktopPetState(h);
      const snapshot = { pets: [oldPet], activeCustomPetId: oldPet.id, revision };
      // A revision on the wrapper must not authenticate the enclosed snapshot.
      importReply.resolve({ revision: 7, outcome: { ...snapshot, pet: oldPet } });
      const result = await imported;
      const afterImport = desktopPetState(h);
      undoReply.resolve({ ...snapshot, restored: true, petId: oldPet.id });
      await undone;

      assert.equal(before.revision, 5);
      assert.deepEqual(afterImport, before, "import changed the newer state");
      assert.deepEqual(desktopPetState(h), before, "undo changed the newer state");
      assert.equal(result, null);
      before.previewTimer();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(h.S.activeCustomPet.id, latestPet.id);
    });
  }
});

test("other stale store replies do not touch the library or dismiss a live preview", async (t) => {
  const [oldPet, latestPet, preview] = PET_PRESETS.slice(0, 3).map(p => normalizePetBlueprint(p));
  const stale = { pet: oldPet, pets: [oldPet], activeCustomPetId: oldPet.id, revision: 4 };
  const conflict = { status: "already_exists", existingId: oldPet.id, existingName: oldPet.name };
  const adopt = h => h.confirmPlazaAdoption("VP-ABC123", oldPet);
  const actions = [
    ["confirm_pending_pet_change", stale, h => {
      h.handleMcpPayload({ action: "confirm_pet_change", pendingId: "confirmation" });
      return h.messages.at(-1).actions[0].onClick();
    }],
    ["adopt_plaza_pet", { status: "adopted", outcome: stale, revision: 4 }, adopt],
    ["adopt_plaza_pet", { ...conflict, revision: 4 }, adopt, "stale conflict"],
    ["adopt_plaza_pet", conflict, adopt, "missing conflict revision"],
    ["delete_custom_pet", stale, h => h.removeCustomPet(latestPet.id)],
  ];
  for (const [command, reply, start, scenario] of actions) {
    await t.test(scenario ? `${command}: ${scenario}` : command, async () => {
      const h = desktopHarness({
        async invoke(cmd) {
          assert.equal(cmd, command);
          return reply;
        },
      });
      h.handleMcpPayload({
        action: "apply_custom_pet", pet: latestPet, pets: [latestPet], activeCustomPetId: latestPet.id, revision: 5,
      });
      await new Promise(resolve => setImmediate(resolve));
      await h.previewCustomPetTemporarily(preview);
      const before = desktopPetState(h);
      await start(h);
      await new Promise(resolve => setImmediate(resolve));
      assert.ok(!h.messages.some(msg => msg.kind?.includes("custom-conflict")));
      assert.equal(h.S.customConflict, undefined);
      assert.deepEqual(desktopPetState(h), before);
    });
  }
});

test("an import conflict lookup cannot prompt after a newer library snapshot", async (t) => {
  const [existing, latest] = PET_PRESETS.slice(0, 2).map(p => normalizePetBlueprint(p));
  for (const updateFirst of [true, false]) {
    await t.test(updateFirst ? "advance before lookup reply" : "advance before confirmation", async () => {
      const lookupSent = Promise.withResolvers();
      const lookupReply = Promise.withResolvers();
      const refreshReply = Promise.withResolvers();
      let loads = 0;
      const h = desktopHarness({
        invoke(cmd) {
          if (cmd === "import_custom_pet") throw "already_exists";
          assert.equal(cmd, "load_custom_pets_store");
          if (++loads !== 1) return refreshReply.promise;
          lookupSent.resolve();
          return lookupReply.promise;
        },
      });
      const old = { revision: 5, pets: [existing], activeCustomPetId: existing.id };
      assert.equal(h.applyDiskPetSnapshot(old), true);
      const imported = h.importCustomPetBlueprint(existing);
      await lookupSent.promise;
      const refreshed = h.pullCustomPetsFromDisk();
      if (!updateFirst) lookupReply.resolve({ ...old, revision: 6 });
      refreshReply.resolve({ revision: 7, pets: [latest], activeCustomPetId: latest.id });
      assert.equal((await refreshed).revision, 7);
      const before = desktopPetState(h);
      if (updateFirst) lookupReply.resolve(old);

      assert.equal(await imported, null);
      assert.ok(!h.messages.some(msg => msg.kind?.includes("custom-conflict")));
      assert.equal(h.S.customConflict, undefined);
      assert.deepEqual(desktopPetState(h), before);
    });
  }
});

test("a committed undo publishes the restored pet and advances the mirror revision", async () => {
  const pet = normalizePetBlueprint(PET_PRESETS[0]);
  const h = desktopHarness({
    async invoke(cmd) {
      assert.equal(cmd, "undo_last_custom_pet_change");
      return { restored: true, petId: pet.id, pets: [pet], activeCustomPetId: pet.id, revision: 6 };
    },
  });
  h.S.customPetsRevision = 5;
  await h.undoLastAgentPetChange();
  assert.equal(h.S.customPetsRevision, 6);
  assert.equal(h.S.activeCustomPetId, pet.id);
  assert.equal(h.storage.get("vibepaw.activeCustomPetId"), pet.id);
  assert.deepEqual(JSON.parse(h.storage.get("vibepaw.customPets")).map(p => p.id), [pet.id]);
});

test("startup with a newer disk library does not merge the browser mirror back", async () => {
  const deleted = normalizePetBlueprint(PET_PRESETS[0]);
  const survivor = normalizePetBlueprint(PET_PRESETS[1]);
  const calls = [];
  const h = desktopHarness({
    async invoke(cmd, args) {
      calls.push([cmd, args]);
      if (cmd === "load_custom_pets_store") {
        return { version: 1, revision: 4, pets: [survivor], activeCustomPetId: survivor.id };
      }
      if (cmd === "sync_custom_pets_store") throw new Error("resurrected");
      throw new Error(cmd);
    },
  });
  h.localStorage.setItem("vibepaw.customPets", JSON.stringify([deleted, survivor]));
  h.localStorage.setItem("vibepaw.activeCustomPetId", deleted.id);
  h.S.customPets = [deleted];
  h.S.activeCustomPetId = deleted.id;
  h.S.activeCustomPet = deleted;
  await h.bootCustomPetsFromDisk(h.localStorage);
  assert.equal(calls.filter(([cmd]) => cmd === "load_custom_pets_store").length, 1);
  assert.deepEqual(Object.keys(calls.find(([cmd]) => cmd === "load_custom_pets_store")[1]), []);
  assert.equal(calls.some(([cmd]) => cmd === "sync_custom_pets_store"), false);
  assert.equal(h.S.customPets.some((p) => p.id === deleted.id), false);
  assert.equal(h.S.customPets.some((p) => p.id === survivor.id), true);
  assert.equal(h.S.activeCustomPetId, survivor.id);
  assert.equal(h.localStorage.getItem("vibepaw.customPets.migratedV1"), "1");
  assert.equal(JSON.parse(h.storage.get("vibepaw.customPets")).some((p) => p.id === deleted.id), false);
});

test("an empty disk migrates a browser mirror once and later deletes stay deleted", async () => {
  const pet = normalizePetBlueprint(PET_PRESETS[0]);
  const calls = [];
  let library = [];
  let revision = 0;
  const h = desktopHarness({
    async invoke(cmd, args) {
      calls.push([cmd, args]);
      if (cmd === "load_custom_pets_store") return { version: 1, revision, pets: library, activeCustomPetId: null };
      if (cmd === "sync_custom_pets_store") {
        library = args.pets;
        revision = 1;
        return { version: 1, revision, pets: library, activeCustomPetId: args.activeCustomPetId || null };
      }
      throw new Error(cmd);
    },
  });
  h.localStorage.setItem("vibepaw.customPets", JSON.stringify([pet]));
  await h.bootCustomPetsFromDisk(h.localStorage);
  const synced = calls.filter(([cmd]) => cmd === "sync_custom_pets_store");
  assert.equal(synced.length, 1);
  assert.equal(synced[0][1].mergeWithDisk, false);
  assert.equal(synced[0][1].expectedRevision, 0);
  assert.equal(synced[0][1].pets[0].id, pet.id);
  assert.equal(h.S.customPetsRevision, 1);
  assert.equal(h.localStorage.getItem("vibepaw.customPets.migratedV1"), "1");
  calls.length = 0;
  library = [];
  revision = 4;
  h.localStorage.setItem("vibepaw.customPets", JSON.stringify([pet]));
  await h.bootCustomPetsFromDisk(h.localStorage);
  assert.equal(calls.some(([cmd]) => cmd === "sync_custom_pets_store"), false);
  assert.equal(h.S.customPets.some((item) => item.id === pet.id), false);
});

test("a stale one-time migration marks completion and reloads the disk without retrying", async () => {
  const [legacy, committed] = PET_PRESETS.slice(0, 2).map(p => normalizePetBlueprint(p));
  const calls = [];
  const marker = "vibepaw.customPets.migratedV1";
  let beforeReload;
  const h = desktopHarness({
    async invoke(cmd, args) {
      calls.push([cmd, args]);
      if (calls.length === 1) return { revision: 0, pets: [], activeCustomPetId: null };
      if (cmd === "sync_custom_pets_store") throw new Error("stale_store_revision:2");
      beforeReload = {
        marker: h.localStorage.getItem(marker), pets: Array.from(h.S.customPets),
        activeId: h.S.activeCustomPetId, writes: h.storageWrites.slice(writesBefore),
      };
      return { revision: 2, pets: [committed], activeCustomPetId: committed.id };
    },
  });
  h.localStorage.setItem("vibepaw.customPets", JSON.stringify([legacy]));
  h.localStorage.setItem("vibepaw.activeCustomPetId", legacy.id);
  const writesBefore = h.storageWrites.length;
  await h.bootCustomPetsFromDisk(h.localStorage);

  assert.deepEqual(structuredClone(calls), [
    ["load_custom_pets_store", {}],
    ["sync_custom_pets_store", { pets: [legacy], activeCustomPetId: legacy.id, mergeWithDisk: false, expectedRevision: 0 }],
    ["load_custom_pets_store", {}],
  ]);
  assert.deepEqual(beforeReload, { marker: "1", pets: [], activeId: null, writes: [marker] });
  assert.equal(h.S.customPetsRevision, 2);
  assert.equal(h.S.activeCustomPetId, committed.id);
  assert.deepEqual(JSON.parse(h.storage.get("vibepaw.customPets")).map(p => p.id), [committed.id]);
  assert.equal(h.storage.get("vibepaw.activeCustomPetId"), committed.id);
});

test("a pending or failed migration never publishes the uncommitted library or active pet", async () => {
  const legacy = normalizePetBlueprint(PET_PRESETS[0]);
  const writeSent = Promise.withResolvers();
  const writeReply = Promise.withResolvers();
  const calls = [];
  const h = desktopHarness({
    invoke(cmd) {
      calls.push(cmd);
      if (cmd === "load_custom_pets_store") return Promise.resolve({ revision: 0, pets: [], activeCustomPetId: null });
      assert.equal(cmd, "sync_custom_pets_store");
      writeSent.resolve();
      return writeReply.promise;
    },
  });
  h.localStorage.setItem("vibepaw.customPets", JSON.stringify([legacy], null, 2));
  h.localStorage.setItem("vibepaw.activeCustomPetId", legacy.id);
  const mirror = new Map(h.storage);
  const writesBefore = h.storageWrites.length;
  const boot = h.bootCustomPetsFromDisk(h.localStorage);
  await writeSent.promise;
  const pendingState = desktopPetState(h);
  writeReply.reject(new Error("disk full"));
  await boot;

  const unchanged = {
    pets: [], activeId: null, activePet: null, revision: undefined, previewTimer: undefined,
    mirror, writes: writesBefore,
  };
  assert.deepEqual(pendingState, unchanged);
  assert.deepEqual(desktopPetState(h), unchanged);
  assert.deepEqual(calls, ["load_custom_pets_store", "sync_custom_pets_store"]);
});

test("a late committed migration marks completion without overwriting a newer Agent snapshot", async () => {
  const [legacy, latest] = PET_PRESETS.slice(0, 2).map(p => normalizePetBlueprint(p));
  const writeSent = Promise.withResolvers();
  const writeReply = Promise.withResolvers();
  const h = desktopHarness({
    invoke(cmd) {
      if (cmd === "load_custom_pets_store") return Promise.resolve({ revision: 0, pets: [], activeCustomPetId: null });
      assert.equal(cmd, "sync_custom_pets_store");
      writeSent.resolve();
      return writeReply.promise;
    },
  });
  h.localStorage.setItem("vibepaw.customPets", JSON.stringify([legacy]));
  const boot = h.bootCustomPetsFromDisk(h.localStorage);
  await writeSent.promise;
  h.handleMcpPayload({
    action: "apply_custom_pet", pet: latest, pets: [latest], activeCustomPetId: latest.id, revision: 2,
  });
  await new Promise(resolve => setImmediate(resolve));
  const before = desktopPetState(h);
  writeReply.resolve({ revision: 1, pets: [legacy], activeCustomPetId: legacy.id });
  await boot;

  const marker = "vibepaw.customPets.migratedV1";
  assert.equal(before.revision, 2);
  assert.deepEqual(h.storageWrites.slice(before.writes), [marker]);
  before.mirror.set(marker, "1");
  before.writes += 1;
  assert.deepEqual(desktopPetState(h), before);
});

test("failed overwrite refresh cancels confirmation and does not send a second overwrite", async () => {
  const incoming = normalizePetBlueprint(PET_PRESETS[0]);
  const existing = { ...incoming, id: "stable" };
  const imports = [];
  let failRefresh = false;
  const h = desktopHarness({
    async invoke(cmd, args) {
      if (cmd === "load_custom_pets_store") {
        if (failRefresh) throw new Error("refresh failed");
        return { version: 1, revision: 3, pets: [existing], activeCustomPetId: existing.id };
      }
      if (cmd === "import_custom_pet") {
        imports.push(args);
        if (!args.allowOverwrite) throw `already_exists:${existing.id}:${existing.name}`;
        failRefresh = true;
        throw `overwrite_target_mismatch:${existing.id}:${existing.name}`;
      }
      if (cmd === "sync_custom_pets_store" || cmd === "overwrite_plaza_pet") throw new Error(cmd);
      return { revision: 3 };
    },
  });
  h.S.customPets = [existing];
  await h.importCustomPetBlueprint(incoming);
  const prompt = h.messages.at(-1);
  assert.match(prompt.kind, /custom-conflict/);
  await prompt.actions[0].onClick();
  const last = h.messages.at(-1);
  assert.match(last.text, /请重试/);
  assert.doesNotMatch(last.text, /作品库已更新/);
  assert.equal(last.actions, undefined);
  assert.equal(h.S.customConflict, null);
  assert.equal(imports.length, 2);
  assert.equal(imports.filter((args) => args.allowOverwrite).length, 1);
});

test("plaza overwrite refresh failure does not open a second confirm", async () => {
  const incoming = normalizePetBlueprint(PET_PRESETS[0]);
  const calls = [];
  const h = desktopHarness({
    async invoke(cmd, args) {
      calls.push([cmd, args]);
      if (cmd === "fetch_plaza_pet_by_code") return { ok: true, pet: { blueprint: incoming, author: "广场玩家", name: incoming.name } };
      if (cmd === "load_custom_pets_store") throw new Error("refresh failed");
      if (cmd === "adopt_plaza_pet") return { status: "already_exists", existingId: "stable", existingName: incoming.name, revision: 2 };
      if (cmd === "overwrite_plaza_pet") throw `overwrite_target_mismatch:moved:${incoming.name}`;
      throw new Error(cmd);
    },
  });
  await h.adoptPlazaByCode("VP-ABC123");
  await h.messages.at(-1).actions[0].onClick();
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
  const ask = h.messages.at(-1);
  assert.match(ask.text, /要用广场版本覆盖/);
  await ask.actions[0].onClick();
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
  const last = h.messages.at(-1);
  assert.match(last.text, /请重试/);
  assert.doesNotMatch(last.text, /作品库已更新/);
  assert.equal(h.S.customConflict, null);
  assert.equal(calls.filter(([cmd]) => cmd === "overwrite_plaza_pet").length, 1);
});
