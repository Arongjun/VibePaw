// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  ANCHOR_OFFSET_LIMIT,
  BLOCK_ANCHORS,
  BLOCK_ANCHOR_NAMES,
  BODY_ARCHETYPES,
  DEFAULT_BODY_ARCHETYPE,
  MAX_BLOCKS,
  MAX_BLUEPRINT_JSON_BYTES,
  MAX_STAMPS,
  PET_PRESETS,
  buildAgentBlueprintJsonSchema,
  normalizeAgentPetBlueprint,
  serializePetBlueprint,
} from "../src/pet/pet-blueprint.js";
import { validateBlueprintValue } from "../workers/vibepaw-api/worker.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const customPetsRs = read("src-tauri/src/custom_pets.rs");
const mcpRs = read("src-tauri/src/mcp.rs");
const workerJs = read("workers/vibepaw-api/worker.js");
const skillMd = read("SKILL.md");
const schema = buildAgentBlueprintJsonSchema();

function rustConstStrings(name) {
  const m = customPetsRs.match(new RegExp(`pub const ${name}: &\\[&str\\] = &\\[([\\s\\S]*?)\\];`));
  assert.ok(m, `custom_pets.rs missing pub const ${name}`);
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

function rustConstNumber(name) {
  const m = customPetsRs.match(new RegExp(`pub const ${name}: (?:usize|f64) = ([0-9.* ]+);`));
  assert.ok(m, `custom_pets.rs missing pub const ${name}`);
  const expr = m[1].trim();
  if (/^\d+(\.\d+)?$/.test(expr)) return Number(expr);
  // Support simple `a * b` expressions like `16 * 1024`
  if (/^\d+\s*\*\s*\d+$/.test(expr)) {
    const [a, b] = expr.split("*").map((s) => Number(s.trim()));
    return a * b;
  }
  assert.fail(`unsupported const expression for ${name}: ${expr}`);
}

test("Rust const enums are 100% identical to JS schema enums (basePreset/palettePreset/stamps/anchor)", () => {
  const rustBasePresets = rustConstStrings("BASE_PRESET_IDS");
  const rustPalettes = rustConstStrings("PALETTE_PRESET_IDS");
  const rustStamps = rustConstStrings("BLOCK_STAMP_IDS");
  const rustAnchors = rustConstStrings("BLOCK_ANCHOR_NAMES");

  assert.deepEqual(rustBasePresets, schema.properties.basePreset.enum);
  assert.equal(rustBasePresets.length, 16);
  assert.deepEqual(rustPalettes, schema.properties.palettePreset.enum);
  assert.equal(rustPalettes.length, 10);
  assert.deepEqual(rustStamps, schema.properties.stamps.items.oneOf[0].enum);
  assert.deepEqual(rustStamps, schema.properties.stamps.items.oneOf[1].properties.id.enum);
  assert.equal(rustStamps.length, 6);
  assert.deepEqual(rustAnchors, schema.properties.blocks.items.properties.anchor.enum);
  assert.equal(rustAnchors.length, 6);
  assert.deepEqual(rustAnchors, BLOCK_ANCHOR_NAMES);

  // Limits parity: MAX_STAMPS / ANCHOR_OFFSET_LIMIT / MAX_BLOCKS / 16 KiB
  assert.equal(rustConstNumber("MAX_STAMPS"), MAX_STAMPS);
  assert.equal(rustConstNumber("ANCHOR_OFFSET_LIMIT"), ANCHOR_OFFSET_LIMIT);
  assert.equal(rustConstNumber("MAX_BLOCKS"), MAX_BLOCKS);
  assert.equal(rustConstNumber("MAX_BLUEPRINT_BYTES"), MAX_BLUEPRINT_JSON_BYTES);
  assert.equal(MAX_BLUEPRINT_JSON_BYTES, 16 * 1024);

  // Anchor (attach, x, y, z) definitions match JS BLOCK_ANCHORS exactly
  const anchorArms = [
    ...customPetsRs.matchAll(/"([a-zA-Z]+)" => Some\(\("(head|body)", (-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\)\)/g),
  ];
  const rustAnchorMap = Object.fromEntries(
    anchorArms.map((m) => [m[1], { attach: m[2], x: Number(m[3]), y: Number(m[4]), z: Number(m[5]) }]),
  );
  assert.deepEqual(rustAnchorMap, BLOCK_ANCHORS);

  // get_pet_schema_json must export the shared enum consts (verified deep in Rust unit tests)
  for (const needle of [
    '"basePresets": BASE_PRESET_IDS',
    '"palettePresets": PALETTE_PRESET_IDS',
    '"blockStampIds": BLOCK_STAMP_IDS',
    '"blockAnchors": BLOCK_ANCHOR_NAMES',
    '"maxStamps": MAX_STAMPS',
    '"anchorOffsetLimit": ANCHOR_OFFSET_LIMIT',
  ]) {
    assert.ok(customPetsRs.includes(needle), `get_pet_schema_json missing ${needle}`);
  }
});

test("BODY_ARCHETYPES is identical in the JS schema, Rust, Worker, and SKILL.md", () => {
  assert.deepEqual(BODY_ARCHETYPES, ["cat", "capybara", "shiba", "bunny", "bear", "dragon", "duck", "whale", "robot"]);
  const workerEnum = workerJs.match(/const BODY_ARCHETYPES = \[([\s\S]*?)\];/);
  assert.ok(workerEnum, "Worker missing BODY_ARCHETYPES");
  const skillEnum = skillMd.match(/^- \*\*`body\.bodyArchetype`\*\*: `([^`]+)`$/m);
  assert.ok(skillEnum, "SKILL.md missing the species enum");
  assert.deepEqual(rustConstStrings("BODY_ARCHETYPES"), BODY_ARCHETYPES);
  assert.deepEqual([...workerEnum[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]), BODY_ARCHETYPES);
  assert.deepEqual(skillEnum[1].split(" | "), BODY_ARCHETYPES);
  for (const field of [schema.properties.body.properties.bodyArchetype, schema.properties.bodyArchetype, schema.properties.parts.properties.bodyArchetype]) {
    assert.deepEqual(field.enum, BODY_ARCHETYPES);
    assert.equal(field.default, DEFAULT_BODY_ARCHETYPE);
  }
});

test("strict Agent JS and Worker agree on species precedence, legacy defaults, and presets", () => {
  for (const [raw, expected] of [
    [{}, "cat"],
    [{ basePreset: "ducky", body: { archetype: "chubby" } }, "cat"],
    [{ body: { bodyArchetype: "dragon" }, bodyArchetype: "duck", parts: { bodyArchetype: "whale" } }, "dragon"],
    [{ bodyArchetype: "duck", parts: { bodyArchetype: "robot" } }, "duck"],
    [{ parts: { bodyArchetype: "bear" } }, "bear"],
    ...PET_PRESETS.map((p) => [{ basePreset: p.id }, p.body.bodyArchetype]),
  ]) {
    const js = normalizeAgentPetBlueprint(raw);
    const worker = validateBlueprintValue(raw);
    assert.deepEqual(js.errors, []);
    assert.deepEqual(worker.errors, []);
    for (const blueprint of [js.blueprint, worker.normalized]) {
      assert.equal(blueprint.body.bodyArchetype, expected, JSON.stringify(raw));
      assert.ok(!Object.hasOwn(blueprint, "bodyArchetype"));
      assert.ok(!Object.hasOwn(blueprint.parts, "bodyArchetype"));
    }
  }

  for (const [path, raw] of [
    ["body.bodyArchetype", { body: { bodyArchetype: "alien" }, bodyArchetype: "duck" }],
    ["bodyArchetype", { body: { bodyArchetype: "whale" }, bodyArchetype: 1 }],
    ["parts.bodyArchetype", { bodyArchetype: "robot", parts: { bodyArchetype: null } }],
  ]) {
    const js = normalizeAgentPetBlueprint(raw);
    const worker = validateBlueprintValue(raw);
    assert.ok(js.errors.some((e) => e.startsWith(path)), `JS must reject ${path}`);
    assert.ok(worker.errors.some((e) => e.startsWith(path)), `Worker must reject ${path}`);
    assert.equal(worker.normalized, null);
  }
});

test("SKILL.md documents every declarative enum verbatim and mirrors the schema example", () => {
  for (const id of [
    ...schema.properties.basePreset.enum,
    ...schema.properties.palettePreset.enum,
    ...schema.properties.stamps.items.oneOf[0].enum,
    ...schema.properties.blocks.items.properties.anchor.enum,
  ]) {
    assert.ok(skillMd.includes(`\`${id}\``) || skillMd.includes(`"${id}"`) || skillMd.includes(`| ${id}`) || skillMd.includes(`${id} |`), `SKILL.md missing enum value: ${id}`);
  }
  assert.ok(skillMd.includes("`basePreset`"), "SKILL.md must document basePreset");
  assert.ok(skillMd.includes("`palettePreset`"), "SKILL.md must document palettePreset");
  assert.ok(skillMd.includes("`stamps`"), "SKILL.md must document stamps");
  assert.ok(skillMd.includes("`blocks[].anchor`"), "SKILL.md must document blocks[].anchor");
  assert.ok(skillMd.includes("-0.8..0.8"), "SKILL.md must document anchor offset limit");

  // Patch whitelist parity between SKILL.md, mcp.rs tool description, and Rust apply_whitelist_patch
  assert.ok(
    skillMd.includes("(`name`, `author`, `basePreset`, `palettePreset`, `stamps`, `body`, `bodyArchetype`, `colors`, `parts`, `blocks`, `keyboard`)"),
    "SKILL.md patch whitelist must include bodyArchetype and the declarative fields",
  );
  assert.ok(
    mcpRs.includes("name, author, basePreset, palettePreset, stamps, body, bodyArchetype, colors, parts, blocks, keyboard"),
    "mcp.rs patch_custom_pet description must list the same whitelist",
  );
  assert.ok(
    customPetsRs.includes('"name" | "author" | "blocks" | "basePreset" | "palettePreset" | "stamps" | "bodyArchetype"'),
    "apply_whitelist_patch must accept declarative fields",
  );

  // SKILL.md JSON example must match the schema's canonical example exactly.
  // 兼容 Windows CI 的 CRLF 检出：```json 行尾可能是 \r\n，正则必须同时接受两种换行。
  const jsonBlock = skillMd.match(/```json\r?\n([\s\S]*?)```/);
  assert.ok(jsonBlock, "SKILL.md missing json example block");
  assert.deepEqual(JSON.parse(jsonBlock[1]), schema.examples[0]);
});

test("Markdown json-block regex stays green under Windows CRLF checkouts", () => {
  // 显式构造 \r\n 输入回归断言：即使 SKILL.md 被 core.autocrlf 检出为 CRLF，
  // 代码块提取正则也必须精确命中同一 JSON 负载。
  const crlfSkill = "intro\r\n```json\r\n{\"a\":1}\r\n```\r\noutro";
  const m = crlfSkill.match(/```json\r?\n([\s\S]*?)```/);
  assert.ok(m, "regex must match fenced json block followed by CRLF");
  assert.deepEqual(JSON.parse(m[1]), { a: 1 });
  const lfSkill = "intro\n```json\n{\"a\":1}\n```\noutro";
  assert.deepEqual(JSON.parse(lfSkill.match(/```json\r?\n([\s\S]*?)```/)[1]), { a: 1 });
});

test("JS normalized blueprints only carry keys inside Rust ROOT_ALLOWED whitelist (zero field loss)", () => {
  const rootAllowedMatch = customPetsRs.match(/const ROOT_ALLOWED: &\[&str\] = &\[([\s\S]*?)\];/);
  assert.ok(rootAllowedMatch, "custom_pets.rs missing ROOT_ALLOWED");
  const rootAllowed = new Set([...rootAllowedMatch[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));

  const res = normalizeAgentPetBlueprint({
    name: "抹茶奶泡柴",
    author: "AI Designer",
    basePreset: "shiba",
    palettePreset: "matcha-latte",
    parts: { accessory: "beret", facewear: "round-glasses", outfit: "scarf", finish: "vinyl" },
    stamps: ["chest-heart", { id: "cheek-stars", color: "#fde047" }],
    blocks: [
      { anchor: "forehead", shape: "star", dy: 0.02, sx: 0.11, sy: 0.11, sz: 0.07, color: "#fbbf24" },
      { anchor: "back", shape: "heart", dz: -0.04, sx: 0.18, sy: 0.18, sz: 0.1, color: "#fb7185" },
    ],
  });
  assert.equal(res.errors.length, 0, `unexpected errors: ${res.errors.join("; ")}`);
  const bp = res.blueprint;

  for (const key of Object.keys(bp)) {
    assert.ok(rootAllowed.has(key) || ["shareCode", "signature"].includes(key), `normalized bp key "${key}" is not whitelisted in Rust ROOT_ALLOWED — would be silently dropped`);
  }

  // Declarative provenance preserved losslessly
  assert.equal(bp.basePreset, "shiba");
  assert.equal(bp.palettePreset, "matcha-latte");
  assert.deepEqual(bp.stamps, ["chest-heart", { id: "cheek-stars", color: "#fde047" }]);
  const anchored = bp.blocks.find((b) => b.anchor === "forehead");
  assert.ok(anchored, "anchor block must be preserved");
  assert.equal(anchored.dy, 0.02);
  assert.equal(anchored.y, 0.36); // forehead 0.34 + 0.02
  assert.equal(anchored.attach, "head");

  // Rust block whitelist must accept all keys emitted on anchored blocks
  for (const k of ["anchor", "dx", "dy", "dz"]) {
    assert.ok(customPetsRs.includes(`"${k}"`), `custom_pets.rs block whitelist missing "${k}"`);
  }

  // Idempotent re-normalization (Rust validate -> JS normalize -> disk -> JS normalize)
  const res2 = normalizeAgentPetBlueprint(bp);
  assert.equal(res2.errors.length, 0);
  assert.deepEqual(res2.blueprint.stamps, bp.stamps);
  assert.equal(res2.blueprint.basePreset, bp.basePreset);
  assert.equal(res2.blueprint.palettePreset, bp.palettePreset);
  const reAnchored = res2.blueprint.blocks.find((b) => b.anchor === "forehead");
  assert.ok(reAnchored);
  assert.equal(reAnchored.dy, anchored.dy);
  assert.equal(reAnchored.y, anchored.y);

  // serializePetBlueprint keeps declarative fields for .vibepaw-pet.json export
  const exported = serializePetBlueprint(bp);
  assert.equal(exported.basePreset, "shiba");
  assert.equal(exported.palettePreset, "matcha-latte");
  assert.deepEqual(exported.stamps, bp.stamps);

  // Rust must whitelist the same normalized stamp item shape: string or {id, color}
  assert.ok(customPetsRs.includes("BLOCK_STAMP_IDS.contains"), "Rust must validate stamp ids against BLOCK_STAMP_IDS");
  assert.ok(customPetsRs.includes("clean_hex_color"), "Rust must normalize stamp color like JS cleanHex");
});

test("app.js routes pet-mcp preview/apply/patch payloads through normalizeAgentPetBlueprint before setBlueprint", () => {
  const appJs = read("src/app.js");
  assert.ok(appJs.includes("normalizeAgentPetBlueprint"), "app.js must import & use normalizeAgentPetBlueprint");
  assert.ok(
    appJs.includes("const normRes = normalizeAgentPetBlueprint(rawBp)"),
    "preview path must normalize via normalizeAgentPetBlueprint",
  );
  assert.ok(
    appJs.includes("normRes.errors.length"),
    "preview path must hard-refuse strictAgent-rejected blueprints",
  );
  assert.ok(appJs.includes("setBlueprint"), "hot reload must go through live3d-custom setBlueprint");
  assert.ok(appJs.includes("undo_last_custom_pet_change"), "undo snapshot restore hook missing");
});

test("276px menu closed-state copy is the concise variant in both HTML initial state and JS toggle", () => {
  const html = read("src/pet-menu.html");
  const js = read("src/pet-menu.js");
  assert.ok(html.includes("默认关闭 · 允许本机 AI 热捏宠"), "pet-menu.html closed-state sub copy");
  assert.ok(js.includes("默认关闭 · 允许本机 AI 热捏宠"), "pet-menu.js closed-state sub copy");
  assert.ok(js.includes("已开启 · AI 助手可实时热上桌"), "pet-menu.js on-state sub copy");
});
