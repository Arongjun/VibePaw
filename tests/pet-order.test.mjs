// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LEGACY_SKIN_ALIASES, SKINS } from "../src/pet/skins.js";
import { computeSkinPickerLayout } from "../src/skin-picker.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** 桌面菜单与 SKINS 目录：水豚、圣诞奶蛙提前，其余 4 款保持原相对顺序，小黑收尾。 */
const DESKTOP_ORDER = ["capybara", "naiwa", "dimo", "usagi", "hellokitty", "rilakkuma", "cat"];
/** 官网画廊与舞台胶囊：同样把水豚、圣诞奶蛙提前、小黑收尾，中间保持官网原相对顺序。 */
const WEB_ORDER = ["capybara", "naiwa", "rilakkuma", "hellokitty", "usagi", "dimo", "cat"];

function attrOrder(html, attr) {
  return [...html.matchAll(new RegExp(`${attr}="([^"]+)"`, "g"))].map((m) => m[1]);
}

function assertCast(label, ids) {
  assert.equal(ids.length, 7, `${label} has 7 built-in skins (小黑 is last, not an 8th id)`);
  assert.equal(ids[0], "capybara", `${label} slot 1`);
  assert.equal(ids[1], "naiwa", `${label} slot 2`);
  assert.equal(ids.at(-1), "cat", `${label} last slot is 小黑 (skin id cat)`);
  assert.equal(ids.includes("dimo"), true, `${label} still includes dimo`);
  assert.equal(new Set(ids).size, 7, `${label} skin ids stay unique`);
}

test("desktop menu, in-app menu, and SKINS share capybara → naiwa → original middle → cat", () => {
  const ids = SKINS.map((s) => s.id);
  assert.deepEqual(ids, DESKTOP_ORDER);
  assert.equal(SKINS[0].name, "水豚噜噜");
  assert.equal(SKINS[1].name, "圣诞奶蛙");
  assert.equal(SKINS.at(-1).name, "小黑");
  assert.equal(SKINS.at(-1).id, "cat");
  assert.deepEqual(LEGACY_SKIN_ALIASES, { doll: "naiwa", hoodie: "naiwa", santa_naiwa: "naiwa" });
  for (const rel of ["src/pet-menu.html", "src/index.html"]) {
    const html = read(rel);
    assert.deepEqual(attrOrder(html, "data-skin"), DESKTOP_ORDER, rel);
    assert.equal(html.includes("奶娃"), false, rel);
    assert.ok(html.indexOf('id="skin-picker"') < html.indexOf("menu-star-row"), `${rel} Star stays outside the skin grid`);
    assert.match(html, /给 VibePaw 点个 Star/);
  }
});

test("collapsed desktop grid keeps 水豚 and 圣诞奶蛙 in the first two slots and 小黑 in the expanded tail", () => {
  const collapsed = computeSkinPickerLayout({
    skinIds: DESKTOP_ORDER,
    activeSkin: "capybara",
    expanded: false,
  });
  assert.deepEqual(
    collapsed.visibleSkinIndices.map((i) => DESKTOP_ORDER[i]),
    ["capybara", "naiwa", "dimo", "usagi", "hellokitty"],
  );
  assert.equal(collapsed.showInlineMore, true);
  assert.equal(collapsed.hiddenCount, 2);
  assert.equal(collapsed.visibleSkinIndices.includes(DESKTOP_ORDER.indexOf("cat")), false);

  const opened = computeSkinPickerLayout({
    skinIds: DESKTOP_ORDER,
    activeSkin: "capybara",
    expanded: true,
  });
  assert.deepEqual(opened.visibleSkinIndices.map((i) => DESKTOP_ORDER[i]), DESKTOP_ORDER);
  assert.equal(DESKTOP_ORDER[opened.visibleSkinIndices.at(-1)], "cat");
});

test("website hero tabs and figurine gallery put naiwa second and 小黑 last without reshuffling the old middle", () => {
  const html = read("docs/index.html");
  const tabs = attrOrder(html.slice(html.indexOf('class="skin-tabs"'), html.indexOf("action-bar")), "data-skin");
  const cards = attrOrder(html.slice(html.indexOf('class="cast-gallery"'), html.indexOf("cursor-lab")), "data-pick-skin");
  assert.deepEqual(tabs, WEB_ORDER);
  assert.deepEqual(cards, WEB_ORDER);
  assertCast("website", tabs);
  assert.equal(html.includes("奶娃"), false);
  const demo = read("docs/demo.js");
  assert.match(demo, /SKINS\.find\(\(s\) => s\.id === "capybara"\)/);
  assert.doesNotMatch(demo, /SKINS\[6\]/);
  assert.equal(demo.includes("奶娃"), false);
  assert.equal(demo.includes('skinNaiwa: "Santa Naiwa"'), true);
  assert.equal(demo.includes('skinCat: "Kuro"'), true);
});
