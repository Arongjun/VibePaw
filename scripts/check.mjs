#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Repository preflight checker:
 * 1. JS/MJS syntax check (`node --check`) across src/, scripts/, and docs/
 * 2. SPDX GPL-3.0-only header check on source & script files
 * 3. Byte-for-byte sync parity between src/ (incl. pet/plaza-thumb-renderer.js) plus root docs (llms.txt, SKILL.md) and docs/ for shared assets (npm run demo:sync)
 * 4. Version parity across package.json, Cargo.toml, tauri.conf.json, and homebrew-cask.rb
 * 5. Website ES module importmap & version query parity in docs/index.html, docs/workshop.html and docs/plaza.html
 * 6. Builtin dual-channel download manifest (dl.vibepaw.app & GitHub Releases) and static HTML URL parity with package.json version
 * 7. macOS installer script (docs/install.sh) POSIX syntax & fallback version parity with package.json version
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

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
  ...walk(path.join(root, "workers")).filter((f) => f.endsWith(".mjs") || f.endsWith(".js")),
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
  ...walk(path.join(root, "workers")).filter((f) => f.endsWith(".mjs") || f.endsWith(".js")),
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
const ROOT_SYNC_FILES = [
  "llms.txt",
  "SKILL.md",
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

// 4b. Updater config consistency (Tauri v2 schema & endpoint hygiene)
const updaterConf = tauriConf?.plugins?.updater;
if (!updaterConf || typeof updaterConf !== "object") {
  failures.push("src-tauri/tauri.conf.json: missing plugins.updater configuration");
} else {
  if ("active" in updaterConf) {
    failures.push("src-tauri/tauri.conf.json: remove obsolete Tauri v1 plugins.updater.active field");
  }
  if (updaterConf.requireSignedVersion !== true) {
    failures.push("src-tauri/tauri.conf.json: plugins.updater.requireSignedVersion must be true");
  }
  if (!Array.isArray(updaterConf.endpoints) || updaterConf.endpoints.length === 0) {
    failures.push("src-tauri/tauri.conf.json: plugins.updater.endpoints must be a non-empty array");
  } else {
    if (updaterConf.endpoints[0] !== "https://dl.vibepaw.app/latest/latest.json") {
      failures.push(
        `src-tauri/tauri.conf.json: primary updater endpoint should be https://dl.vibepaw.app/latest/latest.json (got ${JSON.stringify(updaterConf.endpoints[0])})`,
      );
    }
    for (const ep of updaterConf.endpoints) {
      if (typeof ep !== "string" || !ep.startsWith("https://")) {
        failures.push(`src-tauri/tauri.conf.json: updater endpoint must use HTTPS: ${JSON.stringify(ep)}`);
      }
    }
  }
  if (typeof updaterConf.pubkey !== "string" || !updaterConf.pubkey.trim()) {
    failures.push("src-tauri/tauri.conf.json: plugins.updater.pubkey must be a non-empty string");
  }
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
  { file: "docs/plaza.html", entry: "plaza.js" },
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

// 6. Dual-channel download manifest (dl.vibepaw.app + GitHub Releases) & static URL version parity
const expectedDirectUrls = {
  mac_arm64: `https://dl.vibepaw.app/releases/v${pkg.version}/VibePaw_${pkg.version}_aarch64.dmg`,
  mac_intel: `https://dl.vibepaw.app/releases/v${pkg.version}/VibePaw_${pkg.version}_x64.dmg`,
  windows_x64: `https://dl.vibepaw.app/releases/v${pkg.version}/VibePaw_${pkg.version}_x64-setup.exe`,
};
const expectedGithubUrls = {
  mac_arm64: `https://github.com/Arongjun/VibePaw/releases/download/v${pkg.version}/VibePaw_${pkg.version}_aarch64.dmg`,
  mac_intel: `https://github.com/Arongjun/VibePaw/releases/download/v${pkg.version}/VibePaw_${pkg.version}_x64.dmg`,
  windows_x64: `https://github.com/Arongjun/VibePaw/releases/download/v${pkg.version}/VibePaw_${pkg.version}_x64-setup.exe`,
};

try {
  const helperMod = await import(pathToFileURL(path.join(root, "docs", "download-helper.js")).href);
  const builtin = helperMod?.BUILTIN_FALLBACK_MANIFEST;
  if (!builtin || typeof builtin !== "object") {
    failures.push("docs/download-helper.js: missing BUILTIN_FALLBACK_MANIFEST export");
  } else {
    if (builtin.version !== pkg.version) {
      failures.push(
        `docs/download-helper.js: BUILTIN_FALLBACK_MANIFEST.version (${builtin.version}) !== package.json (${pkg.version})`
      );
    }
    if (builtin.tag !== `v${pkg.version}` || builtin.versionTag !== `v${pkg.version}`) {
      failures.push(
        `docs/download-helper.js: BUILTIN_FALLBACK_MANIFEST tag/versionTag (${builtin.tag}/${builtin.versionTag}) !== v${pkg.version}`
      );
    }
    for (const [k, expectedUrl] of Object.entries(expectedDirectUrls)) {
      const actual = builtin.downloads?.[k];
      if (actual !== expectedUrl) {
        failures.push(
          `docs/download-helper.js: BUILTIN_FALLBACK_MANIFEST.downloads.${k} should be "${expectedUrl}" (got ${JSON.stringify(actual)})`
        );
      }
    }
    for (const [k, expectedUrl] of Object.entries(expectedGithubUrls)) {
      const actual = builtin.githubDownloads?.[k];
      if (actual !== expectedUrl) {
        failures.push(
          `docs/download-helper.js: BUILTIN_FALLBACK_MANIFEST.githubDownloads.${k} should be "${expectedUrl}" (got ${JSON.stringify(actual)})`
        );
      }
    }
  }
} catch (err) {
  failures.push(`docs/download-helper.js: failed to import for version parity check: ${err.message}`);
}

const directUrlRe = /https:\/\/dl\.vibepaw\.app\/releases\/v([^/"'\s<>]+)\/([^"'\s<>]+)/g;
const githubReleaseUrlRe = /https:\/\/github\.com\/Arongjun\/VibePaw\/releases\/download\/v([^/"'\s<>]+)\/([^"'\s<>]+)/g;
for (const file of ["docs/index.html", "docs/workshop.html"]) {
  const html = fs.readFileSync(path.join(root, file), "utf8");
  const matches = [...html.matchAll(directUrlRe)];
  if (matches.length === 0) {
    failures.push(`${file}: missing static dl.vibepaw.app direct release links`);
  }
  for (const m of matches) {
    const dirVer = m[1];
    const filename = m[2];
    if (dirVer !== pkg.version) {
      failures.push(`${file}: static direct link "${m[0]}" version v${dirVer} !== v${pkg.version}`);
    }
    if (!filename.startsWith(`VibePaw_${pkg.version}_`)) {
      failures.push(`${file}: static direct link filename "${filename}" does not match package.json version ${pkg.version}`);
    }
  }
  for (const [k, expectedUrl] of Object.entries(expectedDirectUrls)) {
    if (!html.includes(expectedUrl)) {
      failures.push(`${file}: missing expected static direct link for ${k}: ${expectedUrl}`);
    }
  }
  const ghMatches = [...html.matchAll(githubReleaseUrlRe)];
  for (const m of ghMatches) {
    const dirVer = m[1];
    const filename = m[2];
    if (dirVer !== pkg.version) {
      failures.push(`${file}: static GitHub link "${m[0]}" version v${dirVer} !== v${pkg.version}`);
    }
    if (!filename.startsWith(`VibePaw_${pkg.version}_`)) {
      failures.push(`${file}: static GitHub link filename "${filename}" does not match package.json version ${pkg.version}`);
    }
  }
  if (file === "docs/index.html") {
    for (const [k, expectedUrl] of Object.entries(expectedGithubUrls)) {
      if (!html.includes(expectedUrl)) {
        failures.push(`${file}: missing expected static GitHub link for ${k}: ${expectedUrl}`);
      }
    }
  }
}

// 7. docs/install.sh POSIX syntax & fallback version parity
const installShPath = path.join(root, "docs", "install.sh");
if (!fs.existsSync(installShPath)) {
  failures.push("docs/install.sh: missing macOS installer script");
} else {
  const installSh = fs.readFileSync(installShPath, "utf8");
  const fallbackMatch = installSh.match(/^FALLBACK_VERSION="([^"]+)"/m);
  if (!fallbackMatch) {
    failures.push('docs/install.sh: missing FALLBACK_VERSION="<version>" declaration');
  } else if (fallbackMatch[1] !== pkg.version) {
    failures.push(
      `docs/install.sh: FALLBACK_VERSION (${fallbackMatch[1]}) !== package.json (${pkg.version})`
    );
  }
  if (process.platform !== "win32") {
    try {
      execFileSync("/bin/sh", ["-n", installShPath], { stdio: "pipe" });
    } catch (err) {
      failures.push(`docs/install.sh: POSIX sh syntax check failed: ${err.stderr?.toString() || err.message}`);
    }
  }
}

if (failures.length > 0) {
  console.error("[vibepaw check] FAILED:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log(
  `[vibepaw check] OK: ${jsFiles.length} JS syntax checks, ${spdxTargets.length} SPDX headers, ${SYNC_FILES.length + ROOT_SYNC_FILES.length} docs/ assets synced, ${allDocsJsRel.length} importmap entries × ${websitePages.length} pages, dual-channel download & install.sh parity, version ${pkg.version}`
);
