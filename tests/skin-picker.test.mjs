// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import { computeSkinPickerLayout } from "../src/skin-picker.js";

const BUILTINS = ["cat", "dimo", "naiwa", "usagi", "hellokitty", "rilakkuma", "capybara"];

test("caps collapsed grid at 2 rows (5 skins + toggle) when total roles exceed 6", () => {
  const layout = computeSkinPickerLayout({
    skinIds: BUILTINS,
    activeSkin: "usagi",
    customPets: [],
    activeCustomPetId: "",
    expanded: false,
  });
  assert.equal(layout.needsToggle, true);
  assert.equal(layout.expanded, false);
  assert.deepEqual(layout.visibleSkinIndices, [0, 1, 2, 3, 4]);
  assert.equal(layout.showInlineMore, true);
  assert.equal(layout.showCollapseBar, false);
  assert.equal(layout.hiddenCount, 2);
  assert.equal(layout.lastRowSpan, "normal");
});

test("keeps active built-in skin visible in slot 5 when collapsed", () => {
  const layout = computeSkinPickerLayout({
    skinIds: BUILTINS,
    activeSkin: "capybara",
    customPets: [],
    activeCustomPetId: "",
    expanded: false,
  });
  assert.deepEqual(layout.visibleSkinIndices, [0, 1, 2, 3, 6]);
  assert.equal(layout.hiddenCount, 2);
  assert.equal(layout.showInlineMore, true);
});

test("folds inactive custom pets into hiddenCount and surfaces only active custom pet when collapsed", () => {
  const customPets = [
    { id: "cp1", name: "星际猫", color: "#38bdf8" },
    { id: "cp2", name: "抹茶熊", color: "#34d399" },
    { id: "cp3", name: "草莓兔", color: "#fb7185" },
  ];
  const withBuiltinActive = computeSkinPickerLayout({
    skinIds: BUILTINS,
    activeSkin: "usagi",
    customPets,
    activeCustomPetId: "",
    expanded: false,
  });
  assert.equal(withBuiltinActive.visibleCustomPets.length, 0);
  assert.equal(withBuiltinActive.hiddenCount, 5); // 2 built-ins + 3 custom pets

  const withCustomActive = computeSkinPickerLayout({
    skinIds: BUILTINS,
    activeSkin: "usagi",
    customPets,
    activeCustomPetId: "cp2",
    expanded: false,
  });
  assert.deepEqual(withCustomActive.visibleCustomPets.map((c) => c.id), ["cp2"]);
  assert.equal(withCustomActive.hiddenCount, 4); // 2 built-ins + 2 other custom pets
});

test("shows all built-in and custom pets with collapse bar when expanded", () => {
  const customPets = [{ id: "cp1", name: "星际猫", color: "#38bdf8" }];
  const layout = computeSkinPickerLayout({
    skinIds: BUILTINS,
    activeSkin: "usagi",
    customPets,
    activeCustomPetId: "",
    expanded: true,
  });
  assert.equal(layout.expanded, true);
  assert.deepEqual(layout.visibleSkinIndices, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(layout.visibleCustomPets.length, 1);
  assert.equal(layout.showInlineMore, false);
  assert.equal(layout.showCollapseBar, true);
  assert.equal(layout.hiddenCount, 0);
  assert.equal(layout.lastRowSpan, "full"); // 7 % 3 === 1 -> centered final cell
});

test("handles future growth to 8+ and 15+ roles cleanly", () => {
  const eight = [...BUILTINS, "panda"];
  const expanded8 = computeSkinPickerLayout({ skinIds: eight, activeSkin: "panda", expanded: true });
  assert.equal(expanded8.lastRowSpan, "half"); // 8 % 3 === 2 -> symmetric 2-col final row

  const collapsed8 = computeSkinPickerLayout({ skinIds: eight, activeSkin: "panda", expanded: false });
  assert.deepEqual(collapsed8.visibleSkinIndices, [0, 1, 2, 3, 7]);
  assert.equal(collapsed8.hiddenCount, 3);
  assert.equal(collapsed8.lastRowSpan, "normal");
});

test("does not show toggle when total roles fit within 6 slots", () => {
  const small = BUILTINS.slice(0, 6);
  const layout = computeSkinPickerLayout({ skinIds: small, activeSkin: "usagi", expanded: false });
  assert.equal(layout.needsToggle, false);
  assert.equal(layout.showInlineMore, false);
  assert.equal(layout.showCollapseBar, false);
  assert.equal(layout.visibleSkinIndices.length, 6);
});
