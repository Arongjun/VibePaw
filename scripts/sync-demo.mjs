// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(root, "src");
const docsDir = path.join(root, "docs");

const FILES = [
  "logo.png",
  "sfx.js",
  "vibe-card.js",
  "vendor/three.module.js",
  "pet/skins.js",
  "pet/theme-kit.js",
  "pet/pet-blueprint.js",
  "pet/live3d.js",
  "pet/sprite2d-engine.js",
  "pet/heixiu-face.js",
  "pet/live2d-xiaohei.js",
  "pet/live3d-dimo.js",
  "pet/live3d-cat.js",
  "pet/live3d-naiwa.js",
  "pet/live3d-usagi.js",
  "pet/live3d-hellokitty.js",
  "pet/live3d-rilakkuma.js",
  "pet/live3d-capybara.js",
  "pet/live3d-custom.js",
  "pet/plaza-thumb-renderer.js",
  "cursor/cursor-kit.js",
  "cursor/cursor-packs.js",
  "cursor/pack-builder.js",
  "cursor/capybara-renderer.js",
  "cursor/rilakkuma-renderer.js",
  "cursor/hellokitty-renderer.js",
  "cursor/usagi-renderer.js",
  "cursor/naiwa-renderer.js",
  "cursor/winter-ribbon.js",
  "cursor/winter-strike.js",
  "cursor/citrus-custard.js",
  "cursor/light-honey.js",
  "cursor/moon-cat.js",
];

const ROOT_FILES = [
  "llms.txt",
  "SKILL.md",
];

for (const rel of FILES) {
  const from = path.join(srcDir, rel);
  const to = path.join(docsDir, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

for (const rel of ROOT_FILES) {
  const from = path.join(root, rel);
  const to = path.join(docsDir, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

console.log(`[vibepaw] Synced ${FILES.length + ROOT_FILES.length} assets into docs/`);
