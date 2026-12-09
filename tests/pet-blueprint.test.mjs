// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import {
  AGENT_SAFE_RANGES,
  ARCHETYPES,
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
