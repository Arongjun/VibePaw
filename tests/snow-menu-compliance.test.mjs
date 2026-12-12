// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'";

function read(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

function starRowIsDirectChild(html) {
  const marker = html.indexOf('id="menu"');
  assert.ok(marker > 0);
  const tagStart = html.lastIndexOf("<", marker);
  let cursor = html.indexOf(">", tagStart) + 1;
  let depth = 1;
  const voids = new Set(["img", "br", "meta", "link", "input", "hr", "source", "wbr"]);
  while (cursor < html.length && depth > 0) {
    if (html.startsWith("<!--", cursor)) {
      const end = html.indexOf("-->", cursor);
      cursor = end < 0 ? html.length : end + 3;
      continue;
    }
    const lt = html.indexOf("<", cursor);
    if (lt < 0) break;
    if (html.startsWith("<!--", lt)) {
      cursor = lt;
      continue;
    }
    const gt = html.indexOf(">", lt);
    const raw = html.slice(lt + 1, gt);
    const closing = raw.startsWith("/");
    const name = raw.replace(/^\//, "").trim().split(/[\s/]/)[0].toLowerCase();
    const selfClose = /\/\s*$/.test(raw) || voids.has(name);
    if (!closing && depth === 1 && /(?:^|\s)class="[^"]*\bmenu-star-row\b/.test(raw)) return true;
    if (closing) depth -= 1;
    else if (!selfClose) depth += 1;
    cursor = gt + 1;
  }
  return false;
}

test("pet menu keeps the star row outside the drawer and adds the snow entry", () => {
  const html = read("src/pet-menu.html");
  const js = read("src/pet-menu.js");
  assert.equal(starRowIsDirectChild(html), true);
  assert.match(html, /给 VibePaw 点个 Star/);
  assert.equal(html.includes("snow-companion-row"), true);
  assert.equal(html.slice(html.indexOf('id="ai-companion-drawer"'), html.indexOf('id="menu-more"')).includes("menu-star-row"), false);
  assert.match(html, /class="snow-companion-row"/);
  assert.match(html, /id="snow-panel-open"/);
  assert.match(html, /data-act="snow-toggle"/);
  assert.match(js, /snow-toggle/);
  assert.match(js, /set_snow_enabled/);
  assert.match(js, /open_snow_panel/);
  assert.match(js, /get_snow_config/);
  const keep = js.slice(js.indexOf("const KEEP_OPEN_ACTS"), js.indexOf("]);", js.indexOf("const KEEP_OPEN_ACTS")));
  assert.match(keep, /"snow-toggle"/);
});

test("new snow files carry the GPL header, a strict CSP, and none of the blocked patterns", () => {
  for (const rel of ["src/snow-engine.js", "src/snow-audio.js", "src/snow-overlay.js", "src/snow-panel.js"]) {
    const head = read(rel).split("\n").slice(0, 4).join("\n");
    assert.match(head, /SPDX-License-Identifier:\s*GPL-3\.0-only/);
  }
  for (const rel of ["src/snow-overlay.html", "src/snow-panel.html"]) {
    const html = read(rel);
    assert.match(html, new RegExp(CSP.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.equal(/<script(?![^>]*\bsrc=)/i.test(html), false, rel);
  }
  for (const rel of ["src/snow-panel.js", "src/snow-overlay.js"]) {
    const text = read(rel);
    assert.equal(/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/.test(text), false, rel);
    assert.equal(/\b(alert|confirm|prompt)\s*\(/.test(text), false, rel);
  }
  const scanned = [
    ...fs.readdirSync(path.join(root, "src")).filter((name) => name.startsWith("snow-")).map((name) => `src/${name}`),
    "src/pet-menu.html",
    "src/pet-menu.js",
    "README.md",
    "README.en.md",
  ];
  for (const rel of scanned) {
    assert.equal(/linux\s*do/i.test(read(rel)), false, rel);
  }
});

test("SnowTale MIT credit is present and snow capabilities stay unprivileged if they exist", () => {
  for (const rel of ["src/snow-panel.html", "README.md", "README.en.md"]) {
    const text = read(rel);
    assert.match(text, /Shi Yike/);
    assert.match(text, /SnowTale Contributors/);
    assert.match(text, /MIT/);
  }
  for (const rel of ["README.md", "README.en.md"]) {
    const text = read(rel);
    assert.match(text, /https:\/\/github\.com\/zeyu-snowtale\/SnowTale/);
    assert.match(text, /yike-shi\/WINTER_IS_COMING/);
  }
  const css = read("src/snow-panel.css");
  for (const hex of ["#FAC224", "#DB2933", "#BD7038", "#52B8F5", "#FF3D38", "#FFC747", "#3DD666", "#FFE6AD"]) {
    assert.match(css, new RegExp(hex, "i"));
  }
  assert.match(read("src/snow-panel.html"), /冰晶雪橇/);
  assert.match(css, /\.chips\s*\{[^}]*grid-template-columns:\s*1fr 1fr/);
  assert.match(css, /--on-bg:\s*#f4c98a/i);
  assert.match(css, /--on-ink:\s*#3f2616/i);
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.version, "1.8.2");
  assert.match(pkg.scripts.check, /tests\/snow-engine\.test\.mjs/);
  assert.match(pkg.scripts.check, /tests\/snow-audio\.test\.mjs/);
  assert.match(pkg.scripts.check, /tests\/snow-menu-compliance\.test\.mjs/);
  for (const rel of ["src-tauri/capabilities/snow-overlay.json", "src-tauri/capabilities/snow-panel.json"]) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, "utf8");
    for (const banned of ["process:", "autostart:", "updater:", "shell:", "fs:"]) {
      assert.equal(text.includes(banned), false, `${rel} ${banned}`);
    }
  }
});

test("snow overlay geometry keeps an upright tree, a level neck scarf, wired garlands, and wider reindeer spacing", () => {
  const text = read("src/snow-overlay.js");
  const boughs = [...text.matchAll(/drawBough\(ctx,\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/g)];
  assert.equal(boughs.length, 3);
  assert.equal(Number(boughs[0][1]), -14);
  const bases = boughs.map((item) => Number(item[1]));
  assert.ok(bases[0] > bases[1] && bases[1] > bases[2], "boughs stack upward");
  const tip = Number(boughs[2][1]) - Number(boughs[2][3]);
  assert.ok(Math.abs(tip - (-92)) <= 1, `top tip ${tip}`);
  assert.match(text, /function drawBough\(ctx, baseY, halfW, height, color\)/);
  assert.match(text, /const tipY = baseY - height/);
  assert.match(text, /-halfW, baseY/);
  assert.match(text, /halfW, baseY/);
  assert.match(text, /drawStar\(ctx, 0, -94,/);
  assert.match(text, /const neckY = yh \+ rh \* 0\.88/);
  assert.match(text, /roundRect\(ctx, -rh \* 0\.92, -rh \* 0\.18, rh \* 1\.84, rh \* 0\.36, rh \* 0\.18\)/);
  assert.equal(text.includes("rotate(-0.35)"), false);
  assert.match(text, /const ox = spec\.offsetX \|\| 0/);
  assert.match(text, /ox \+ spec\.inset/);
  assert.match(text, /winGarland\.offsetX = 188/);
  assert.match(text, /drawBulbGarlands\(ctx, engine\.bulbs/);
  assert.equal(/swags:\s*0/.test(text), false);
  const spacing = text.match(/drawReindeer\(ctx,\s*-78 \+ i \* (\d+)/);
  assert.ok(spacing, "reindeer spacing");
  assert.ok(Number(spacing[1]) >= 30 && Number(spacing[1]) <= 31, `spacing ${spacing?.[1]}`);
});

test("snow overlay and panel use the snow stream channel and none of the removed calls", () => {
  for (const rel of ["src/snow-overlay.js", "src/snow-panel.js"]) {
    const text = read(rel);
    assert.match(text, /subscribe_snow_stream/);
    assert.match(text, /const \{ Channel, invoke \} = core/);
    assert.equal((text.match(/event\.listen/g) || []).length, 0, `${rel} event.listen`);
    assert.equal((text.match(/event\.emit/g) || []).length, 0, `${rel} event.emit`);
    assert.equal((text.match(/getCurrentWindow\(\)\.close\(\)/g) || []).length, 0, `${rel} close`);
    assert.equal((text.match(/\binnerHTML\b/g) || []).length, 0, `${rel} innerHTML`);
    assert.equal((text.match(/\bouterHTML\b/g) || []).length, 0, `${rel} outerHTML`);
  }
  const panel = read("src/snow-panel.js");
  assert.match(panel, /invoke\("close_snow_panel"\)/);
  assert.match(panel, /startDragging\(\)/);
  assert.match(panel, /configChanged/);
  assert.match(panel, /seenEnabled/);
  const overlay = JSON.parse(read("src-tauri/capabilities/snow-overlay.json"));
  const panelCaps = JSON.parse(read("src-tauri/capabilities/snow-panel.json"));
  assert.deepEqual(overlay.permissions, []);
  assert.deepEqual(panelCaps.permissions, ["core:window:allow-start-dragging"]);
  assert.match(read("src/pet-menu.js"), /listen\("snow-config-changed"/);
});
