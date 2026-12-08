#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Repository preflight checker:
 * 1. JS/MJS syntax check (`node --check`) across src/, scripts/, and docs/
 * 2. SPDX GPL-3.0-only header check on source & script files
 * 3. Byte-for-byte sync parity between src/ (and root docs like llms.txt) and docs/ for shared assets
 * 4. Version parity across package.json, Cargo.toml, tauri.conf.json, and homebrew-cask.rb
 * 5. Website ES module importmap & version query parity in docs/index.html and docs/workshop.html
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

function walk(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "target" || entry.name === "vendor") continue;
      walk(full, results);
    } else {
      results.push(full);
    }
  }
  return results;
}

// 1. JS / MJS syntax check
const jsFiles = [
  ...walk(path.join(root, "src")).filter((f) => f.endsWith(".js")),
  ...walk(path.join(root, "scripts")).filter((f) => f.endsWith(".mjs") || f.endsWith(".js")),
  ...walk(path.join(root, "tests")).filter((f) => f.endsWith(".mjs") || f.endsWith(".js")),
  ...walk(path.join(root, "docs")).filter((f) => f.endsWith(".js")),
];
for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  } catch (err) {
    failures.push(`Syntax error in ${path.relative(root, file)}: ${err.stderr?.toString() || err.message}`);
  }
}

// 2. SPDX GPL-3.0-only header check
const spdxTargets = [
  ...walk(path.join(root, "src")).filter((f) => f.endsWith(".js")),
  ...walk(path.join(root, "src-tauri", "src")).filter((f) => f.endsWith(".rs")),
  ...walk(path.join(root, "scripts")).filter((f) => f.endsWith(".mjs") || f.endsWith(".js")),
];
for (const file of spdxTargets) {
  const head = fs.readFileSync(file, "utf8").split("\n").slice(0, 4).join("\n");
  if (!head.includes("SPDX-License-Identifier: GPL-3.0-only")) {
    failures.push(`Missing SPDX-License-Identifier: GPL-3.0-only header in ${path.relative(root, file)}`);
  }
}

// 3. src/ <-> docs/ synced runtime parity
const SYNC_FILES = [
  "logo.png",
  "sfx.js",
  "vibe-card.js",
  "vendor/three.module.js",
  "pet/skins.js",
  "pet/theme-kit.js",
  "pet/pet-blueprint.js",
  "pet/live3d.js",
  "pet/live3d-dimo.js",
  "pet/live3d-cat.js",
  "pet/live3d-doll.js",
  "pet/live3d-usagi.js",
  "pet/live3d-hellokitty.js",
  "pet/live3d-rilakkuma.js",
  "pet/live3d-capybara.js",
  "pet/live3d-custom.js",
];
const ROOT_SYNC_FILES = [
  "llms.txt",
];
for (const rel of SYNC_FILES) {
  const srcFile = path.join(root, "src", rel);
  const docsFile = path.join(root, "docs", rel);
  if (!fs.existsSync(srcFile) || !fs.existsSync(docsFile)) {
    failures.push(`Missing synced asset pair for ${rel}`);
    continue;
  }
  const a = fs.readFileSync(srcFile);
  const b = fs.readFileSync(docsFile);
  if (!a.equals(b)) {
    failures.push(`Out-of-sync docs asset: docs/${rel} differs from src/${rel} (run npm run demo:sync)`);
  }
}
for (const rel of ROOT_SYNC_FILES) {
  const rootFile = path.join(root, rel);
  const docsFile = path.join(root, "docs", rel);
  if (!fs.existsSync(rootFile) || !fs.existsSync(docsFile)) {
    failures.push(`Missing synced root asset pair for ${rel}`);
    continue;
  }
  const a = fs.readFileSync(rootFile);
  const b = fs.readFileSync(docsFile);
  if (!a.equals(b)) {
    failures.push(`Out-of-sync docs asset: docs/${rel} differs from ${rel} (run npm run demo:sync)`);
  }
}

// 4. Version parity
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const tauriConf = JSON.parse(fs.readFileSync(path.join(root, "src-tauri", "tauri.conf.json"), "utf8"));
const cargoToml = fs.readFileSync(path.join(root, "src-tauri", "Cargo.toml"), "utf8");
const caskRb = fs.readFileSync(path.join(root, "scripts", "homebrew-cask.rb"), "utf8");

const cargoMatch = cargoToml.match(/^version\s*=\s*"([^"]+)"/m);
const caskMatch = caskRb.match(/^\s*version\s+"([^"]+)"/m);
const versions = {
  "package.json": pkg.version,
  "src-tauri/tauri.conf.json": tauriConf.version,
  "src-tauri/Cargo.toml": cargoMatch?.[1] || "<missing>",
  "scripts/homebrew-cask.rb": caskMatch?.[1] || "<missing>",
};
const uniqueVersions = new Set(Object.values(versions));
if (uniqueVersions.size !== 1) {
  failures.push(`Version mismatch across manifests: ${JSON.stringify(versions)}`);
}

// 5. Website importmap & entry script version parity (prevents cross-version ES module cache skew)
const DOCS_ENTRY_SCRIPTS = new Set(["demo.js", "workshop.js"]);
const allDocsJsRel = walk(path.join(root, "docs"))
  .concat(
    fs.existsSync(path.join(root, "docs", "vendor"))
      ? fs
          .readdirSync(path.join(root, "docs", "vendor"))
          .filter((n) => n.endsWith(".js"))
          .map((n) => path.join(root, "docs", "vendor", n))
      : [],
  )
  .filter((f) => f.endsWith(".js"))
  .map((f) => path.relative(path.join(root, "docs"), f).split(path.sep).join("/"))
  .filter((rel) => !DOCS_ENTRY_SCRIPTS.has(rel))
  .sort();

const expectedQuery = `?v=${pkg.version}`;
const websitePages = [
  { file: "docs/index.html", entry: "demo.js" },
  { file: "docs/workshop.html", entry: "workshop.js" },
];
for (const { file, entry } of websitePages) {
  const html = fs.readFileSync(path.join(root, file), "utf8");
  const entryTag = new RegExp(`<script\\s+type="module"[^>]*\\bsrc="${entry.replace(".", "\\.")}\\?v=([^"]+)"`);
  const entryMatch = html.match(entryTag);
  if (!entryMatch) {
    failures.push(`${file}: missing versioned module entry script for ${entry}`);
  } else if (entryMatch[1] !== pkg.version) {
    failures.push(`${file}: ${entry}?v=${entryMatch[1]} does not match package.json version ${pkg.version}`);
  }
  const mapMatch = html.match(/<script\s+type="importmap">([\s\S]*?)<\/script>/i);
  if (!mapMatch) {
    failures.push(`${file}: missing <script type="importmap"> for versioned ES module cache busting`);
    continue;
  }
  if (entryMatch && mapMatch.index > entryMatch.index) {
    failures.push(`${file}: <script type="importmap"> must appear before <script type="module">`);
  }
  let parsedMap;
  try {
    parsedMap = JSON.parse(mapMatch[1]);
  } catch (err) {
    failures.push(`${file}: invalid JSON inside <script type="importmap">: ${err.message}`);
    continue;
  }
  const imports = parsedMap?.imports || {};
  for (const rel of allDocsJsRel) {
    const key = `./${rel}`;
    const expectedVal = `${key}${expectedQuery}`;
    if (imports[key] !== expectedVal) {
      failures.push(`${file}: importmap entry "${key}" should be "${expectedVal}" (got ${JSON.stringify(imports[key])})`);
    }
  }
}

if (failures.length > 0) {
  console.error("[vibepaw check] FAILED:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log(
  `[vibepaw check] OK: ${jsFiles.length} JS syntax checks, ${spdxTargets.length} SPDX headers, ${SYNC_FILES.length + ROOT_SYNC_FILES.length} docs/ assets synced, ${allDocsJsRel.length} importmap entries × ${websitePages.length} pages, version ${pkg.version}`
);
