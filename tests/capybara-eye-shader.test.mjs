// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const capySrc = fs.readFileSync(path.join(root, "src", "pet", "live3d-capybara.js"), "utf8");

function extractEyeMaterialBlock(src) {
  const start = src.indexOf("function createCapyEyeMaterial(");
  assert.ok(start >= 0, "createCapyEyeMaterial must exist");
  const end = src.indexOf("function createCapyEarMaterial(", start);
  assert.ok(end > start, "createCapyEarMaterial boundary must exist");
  return src.slice(start, end);
}

test("Capybara eye shader gates brown eyeliner rim strictly to upper eyelid arc (zero 360° under-eye dark ring)", () => {
  const eyeBlock = extractEyeMaterialBlock(capySrc);

  // Must compute an upper eyelid arc mask gated on es.y > 0
  const upperArcMatch = eyeBlock.match(/float\s+upperArc\s*=\s*smoothstep\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*es\.y\s*\)/);
  assert.ok(upperArcMatch, "upperArc must gate on es.y via smoothstep");
  const lowEdge = Number(upperArcMatch[1]);
  assert.ok(lowEdge > 0, `upperArc lower edge (${lowEdge}) must be > 0 so es.y <= 0 gets strictly 0.0 dark brown rim`);

  // The dark brown rim mix must be multiplied by upperArc (never ungated 360°)
  assert.match(
    eyeBlock,
    /eyeCol\s*=\s*mix\(\s*eyeCol\s*,\s*vec3\(\s*0\.4[0-9]\s*,\s*0\.[23][0-9]\s*,\s*0\.1[0-9]\s*\)\s*,\s*smoothstep\([^)]*rimDist\)\s*\*\s*0\.\d+\s*\*\s*upperArc\s*\)/,
    "brown eyeliner rim must be gated by upperArc so no dark brown ring wraps under the lower eye",
  );
  assert.doesNotMatch(
    eyeBlock,
    /vec3\(\s*0\.42\s*,\s*0\.28\s*,\s*0\.16\s*\)\s*,\s*smoothstep\(\s*0\.885\s*,\s*0\.965\s*,\s*rimDist\s*\)\s*\*\s*0\.88/,
    "legacy ungated 360° dark brown under-eye rim must not reappear",
  );
});

test("Capybara eye shader uses warm-white sclera and restrained outer iris edge to prevent cool bruise cast", () => {
  const eyeBlock = extractEyeMaterialBlock(capySrc);

  // Sclera base & shadow must be warm (red >= blue), never cool slate-blue (0.86, 0.90, 0.95)
  const scleraMatch = eyeBlock.match(
    /vec3\s+eyeCol\s*=\s*mix\(\s*vec3\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)\s*\)\s*,\s*vec3\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)\s*\)/,
  );
  assert.ok(scleraMatch, "sclera mix definition must exist");
  const [, r1, g1, b1, r2, g2, b2] = scleraMatch.map(Number);
  assert.ok(r1 >= b1 && g1 >= b1, `lit sclera rgb(${r1},${g1},${b1}) must be warm-white, not cool-blue`);
  assert.ok(r2 > b2 && g2 > b2, `shaded sclera rgb(${r2},${g2},${b2}) must be warm cream, not slate-blue`);
  assert.ok(r2 >= 0.91, `shaded sclera red channel (${r2}) must stay bright to avoid gray eye-bag shadow`);

  // Outer iris edge darkening must stay gentle (<= 0.35)
  const irisEdgeMatch = eyeBlock.match(/smoothstep\(\s*irisR\s*-\s*0\.10\s*,\s*irisR\s*,\s*rIris\s*\)\s*\*\s*([0-9.]+)/);
  assert.ok(irisEdgeMatch, "outer iris edge mix must exist");
  assert.ok(Number(irisEdgeMatch[1]) <= 0.35, `outer iris darkening (${irisEdgeMatch[1]}) must stay <= 0.35`);
});
