// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import {
  ARCHETYPES,
  BLOCK_SHAPES,
  BLOCK_STAMPS,
  EAR_STYLES,
  EYE_STYLES,
  FACEWEAR_STYLES,
  FINISH_STYLES,
  MOUTH_STYLES,
  OUTFIT_STYLES,
  PATTERN_STYLES,
  PET_PRESETS,
  QUICK_PALETTES,
  TAIL_STYLES,
  WEBSITE_PUBLIC_URL,
  WORKSHOP_ACCESSORIES,
  WORKSHOP_PUBLIC_URL,
  buildViralShareCopy,
  buildWorkshopShareUrl,
  decodePetInput,
  encodePetShareCode,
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
