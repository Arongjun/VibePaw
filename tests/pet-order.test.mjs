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

/** 桌面菜单与 SKINS 目录：水豚、圣诞奶蛙提前，其余 4 款保持原相对顺序，小黑系列收尾。 */
const DESKTOP_ORDER = ["capybara", "naiwa", "dimo", "usagi", "hellokitty", "rilakkuma", "cat", "xiaohei2d"];
const BANNED_DISPLAY_NAME = "奶" + "娃";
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
  assert.equal(new Set(ids).size, ids.length, `${label} skin ids stay unique`);
}

test("desktop menu, in-app menu, and SKINS share capybara → naiwa → original middle → cat", () => {
  const ids = SKINS.map((s) => s.id);
  assert.deepEqual(ids, DESKTOP_ORDER);
  assert.equal(SKINS[0].name, "水豚噜噜");
  assert.equal(SKINS[1].name, "圣诞奶蛙");
  assert.equal(SKINS.at(-1).name, "小黑 · 2D");
  assert.equal(SKINS.at(-1).id, "xiaohei2d");
  assert.deepEqual(LEGACY_SKIN_ALIASES, { doll: "naiwa", hoodie: "naiwa", santa_naiwa: "naiwa" });
  for (const rel of ["src/pet-menu.html", "src/index.html"]) {
    const html = read(rel);
    assert.deepEqual(attrOrder(html, "data-skin"), DESKTOP_ORDER, rel);
    assert.equal(html.includes(BANNED_DISPLAY_NAME), false, rel);
    assert.ok(html.indexOf('id="skin-picker"') < html.indexOf("menu-star-row"), `${rel} Star stays outside the skin grid`);
    assert.match(html, /给 VibePaw 点个 Star/);
    assert.match(html, /<small>7款动态<\/small>/);
  }
  const menu = read("src/pet-menu.html");
  assert.match(menu, /data-skin="naiwa"[^>]*title="切换为圣诞奶蛙（配套动态鼠标指针）"/);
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
  assert.equal(collapsed.hiddenCount, 3);
  assert.equal(collapsed.visibleSkinIndices.includes(DESKTOP_ORDER.indexOf("cat")), false);

  const opened = computeSkinPickerLayout({
    skinIds: DESKTOP_ORDER,
    activeSkin: "capybara",
    expanded: true,
  });
  assert.deepEqual(opened.visibleSkinIndices.map((i) => DESKTOP_ORDER[i]), DESKTOP_ORDER);
  assert.equal(DESKTOP_ORDER[opened.visibleSkinIndices.at(-1)], "xiaohei2d");
});

test("website hero tabs and figurine gallery put naiwa second and 小黑 last without reshuffling the old middle", () => {
  const html = read("docs/index.html");
  const tabs = attrOrder(html.slice(html.indexOf('class="skin-tabs"'), html.indexOf("action-bar")), "data-skin");
  const cards = attrOrder(html.slice(html.indexOf('class="cast-gallery"'), html.indexOf('id="cursor-lab"')), "data-pick-skin");
  assert.deepEqual(tabs, WEB_ORDER);
  assert.deepEqual(cards, WEB_ORDER);
  assertCast("website", tabs);
  assert.equal(html.includes(BANNED_DISPLAY_NAME), false);
  const demo = read("docs/demo.js");
  assert.match(demo, /SKINS\.find\(\(s\) => s\.id === "capybara"\)/);
  assert.doesNotMatch(demo, /SKINS\[6\]/);
  assert.equal(demo.includes(BANNED_DISPLAY_NAME), false);
  assert.equal(demo.includes('skinNaiwa: "Santa Naiwa"'), true);
  assert.equal(demo.includes('skinCat: "Kuro"'), true);
  const naiwaCard = html.slice(html.indexOf('data-pick-skin="naiwa"'), html.indexOf('data-pick-skin="rilakkuma"'));
  assert.match(naiwaCard, /<span class="cursor-tag" data-i18n="tagCursor17">17 态光标<\/span>/);
  assert.match(html, /7 × 17 态系统级动态鼠标指针/);
  assert.match(html, /data-cursor-pack="naiwa"/);
});

test("native tray pet submenu follows the desktop order and keeps skin menu ids", () => {
  const rs = read("src-tauri/src/lib.rs");
  const menuStart = rs.indexOf("let pet_menu = Submenu::with_items");
  assert.ok(menuStart > 0, "tray pet submenu exists");
  const menu = rs.slice(menuStart, rs.indexOf(")?;", menuStart));
  assert.match(menu, /"切换宠物"/);
  const refs = [...menu.matchAll(/&([A-Za-z0-9_]+)/g)].map((m) => m[1]);
  const sep = refs.indexOf("pet_sep");
  assert.deepEqual(refs.slice(0, sep), DESKTOP_ORDER);
  assert.deepEqual(refs.slice(sep), ["pet_sep", "workshop_item", "workshop_paste", "workshop_file"]);

  const declared = [
    ...rs.matchAll(/CheckMenuItem::with_id\(\s*app,\s*"(skin:[^"]+)",\s*"([^"]+)",\s*(true|false),\s*(true|false)/g),
  ];
  const byId = Object.fromEntries(declared.map((m) => [m[1], { label: m[2], checked: m[4] === "true" }]));
  assert.deepEqual(byId, {
    "skin:xiaohei2d": { label: "小黑 · 2D", checked: false },
    "skin:cat": { label: "小黑", checked: false },
    "skin:dimo": { label: "迪莫", checked: false },
    "skin:naiwa": { label: "圣诞奶蛙", checked: false },
    "skin:usagi": { label: "乌萨奇", checked: false },
    "skin:hellokitty": { label: "Hello Kitty", checked: false },
    "skin:rilakkuma": { label: "轻松熊", checked: false },
    "skin:capybara": { label: "水豚噜噜", checked: true },
  });
});
