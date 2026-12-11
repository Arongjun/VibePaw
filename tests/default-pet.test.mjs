// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { SKINS } from "../src/pet/skins.js";
import { getPetUiTheme } from "../src/pet-theme.js";
import { createStarPromptController } from "../src/star-prompt.js";
import { createStatsTracker } from "../src/vibe-card.js";
import {
  DEFAULT_PET_ID,
  LEGACY_DEFAULT_PET_ID,
  hasPriorInstallStorage,
  readSavedSkinId,
  resolveBootPetSelection,
  resolveBootSkinId,
} from "../src/default-pet.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const SKIN_IDS = SKINS.map((s) => s.id);

function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    get length() { return m.size; },
    key: (i) => Array.from(m.keys())[i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

test("default pet constants: capybara is default, dimo stays a built-in skin", () => {
  assert.equal(DEFAULT_PET_ID, "capybara");
  assert.equal(LEGACY_DEFAULT_PET_ID, "dimo");
  assert.ok(SKIN_IDS.includes("capybara"));
  assert.ok(SKIN_IDS.includes("dimo"), "dimo character definition must stay");
});

test("scenario 1: empty storage cold start loads capybara with warm amber paper (not dimo blue)", () => {
  const storage = memStorage();
  assert.equal(hasPriorInstallStorage(storage), false);
  assert.equal(readSavedSkinId(storage), null);
  const boot = resolveBootSkinId({ savedSkin: null, hadPriorInstall: false, skinIds: SKIN_IDS });
  assert.deepEqual(boot, { skinId: "capybara", persist: true });

  const sel = resolveBootPetSelection(storage, SKIN_IDS);
  assert.deepEqual(sel, { skin: "capybara", activeCustomPetId: "" });

  const theme = getPetUiTheme(sel.skin);
  assert.equal(theme.id, "capybara");
  assert.equal(theme.vars["--vp-accent"], "#D96A26");
  assert.notEqual(theme.vars["--vp-accent"], getPetUiTheme("dimo").vars["--vp-accent"]);
  // unknown / empty id also resolves to capybara theme
  assert.equal(getPetUiTheme("").id, "capybara");
  assert.equal(getPetUiTheme(undefined).id, "capybara");
});

test("scenario 1: CSS first paint (:root) already matches capybara theme so there is no blue flash", () => {
  const css = read("src/style.css");
  const rootBlock = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
  const vars = getPetUiTheme("capybara").vars;
  for (const key of ["--vp-paper", "--vp-paper-bottom", "--vp-ink", "--vp-accent", "--vp-accent-strong", "--vp-dot", "--vp-hud-bg"]) {
    const m = rootBlock.match(new RegExp(`${key}:\\s*([^;]+);`));
    assert.ok(m, `${key} missing in :root`);
    assert.equal(m[1].trim().toUpperCase(), String(vars[key]).toUpperCase(), `${key} first paint must equal capybara`);
  }
  for (const rel of ["src/index.html", "src/pet-menu.html"]) {
    const html = read(rel);
    assert.doesNotMatch(html, /data-pet-theme="dimo"/, `${rel} must not hardcode dimo theme`);
    assert.doesNotMatch(html, /data-skin="dimo"[^>]*(class="[^"]*active|aria-checked="true")/, `${rel} must not preselect dimo`);
  }
});

test("scenario 1: fresh install is detected before boot-time self-initialising writes", () => {
  const storage = memStorage();
  const hadPrior = hasPriorInstallStorage(storage);
  // these run in app.js module body before start() and write vibepaw.* keys on an empty store
  createStatsTracker({ storage });
  createStarPromptController({ storage }).getState?.();
  assert.ok(storage.length > 0, "boot-time modules seed vibepaw.* keys");
  assert.equal(hasPriorInstallStorage(storage), true, "a late check would misread a fresh install as an upgrade");
  assert.equal(resolveBootSkinId({ savedSkin: null, hadPriorInstall: hadPrior, skinIds: SKIN_IDS }).skinId, "capybara");

  const appJs = read("src/app.js");
  const snapAt = appJs.indexOf("const BOOT_HAD_PRIOR_INSTALL = hasPriorInstallStorage(");
  assert.ok(snapAt > 0, "app.js must snapshot prior-install state at module top");
  for (const call of ["createStatsTracker(", "createStarPromptController(", "createEncourageEngine(", "createAutostartNudgeController("]) {
    const at = appJs.indexOf(`= ${call}`);
    assert.ok(at > snapAt, `${call} must run after the prior-install snapshot`);
  }
  assert.match(appJs, /const hadPriorInstall = BOOT_HAD_PRIOR_INSTALL;/);
});

test("scenario 1: pet menu boots from shared storage and app.js uses the shared resolver", () => {
  const menuJs = read("src/pet-menu.js");
  assert.match(menuJs, /resolveBootPetSelection\(window\.localStorage/);
  assert.match(menuJs, /renderSkinPicker\(\{ skin: bootPetSelection\.skin \}\)/);
  const appJs = read("src/app.js");
  assert.match(appJs, /resolveBootSkinId\(\{/);
  assert.match(appJs, /const DEFAULT_SKIN_ID = DEFAULT_PET_ID;/);
});

test("scenario 2: invalid skin id or deleted custom pet falls back to capybara", () => {
  for (const bad of ["not-a-pet", "custom", "DIMO", "dimoo-x", "  "]) {
    const boot = resolveBootSkinId({ savedSkin: bad, hadPriorInstall: true, skinIds: SKIN_IDS });
    assert.deepEqual(boot, { skinId: "capybara", persist: true }, `bad id ${JSON.stringify(bad)}`);
  }
  // active custom pet id points at a pet that no longer exists
  const storage = memStorage({
    "vibepaw.skin": "bogus",
    "vibepaw.activeCustomPetId": "cp_deleted",
    "vibepaw.customPets": JSON.stringify([{ id: "cp_other", name: "x" }]),
  });
  assert.deepEqual(resolveBootPetSelection(storage, SKIN_IDS), { skin: "capybara", activeCustomPetId: "" });
  // corrupted customPets JSON falls back to a built-in (invalid saved skin -> capybara)
  const broken = memStorage({ "vibepaw.skin": "gone", "vibepaw.activeCustomPetId": "cp_1", "vibepaw.customPets": "{oops" });
  assert.deepEqual(resolveBootPetSelection(broken, SKIN_IDS), { skin: "capybara", activeCustomPetId: "" });
  // existing custom pet keeps custom selection (no built-in highlight)
  const live = memStorage({
    "vibepaw.activeCustomPetId": "cp_1",
    "vibepaw.customPets": JSON.stringify([{ id: "cp_1", name: "y" }]),
  });
  assert.deepEqual(resolveBootPetSelection(live, SKIN_IDS), { skin: null, activeCustomPetId: "cp_1" });
});

test("scenario 3: users who saved dimo keep dimo and its blue theme (no forced migration)", () => {
  for (const key of ["vibepaw.skin", "keypet.skin", "starpet.skin"]) {
    const storage = memStorage({ [key]: "dimo" });
    assert.equal(readSavedSkinId(storage), "dimo");
    const boot = resolveBootSkinId({ savedSkin: readSavedSkinId(storage), hadPriorInstall: true, skinIds: SKIN_IDS });
    assert.deepEqual(boot, { skinId: "dimo", persist: false }, `${key}=dimo must not be rewritten`);
    const sel = resolveBootPetSelection(storage, SKIN_IDS);
    assert.equal(sel.skin, "dimo");
    assert.equal(getPetUiTheme(sel.skin).id, "dimo");
  }
  // other saved built-ins are kept too
  assert.deepEqual(resolveBootSkinId({ savedSkin: "usagi", skinIds: SKIN_IDS }), { skinId: "usagi", persist: false });
  // upgrade from a pre-1.6 build that never wrote a skin key keeps the old default dimo
  assert.deepEqual(
    resolveBootSkinId({ savedSkin: null, hadPriorInstall: true, skinIds: SKIN_IDS }),
    { skinId: "dimo", persist: true },
  );
});

test("storage helpers tolerate throwing storage", () => {
  const evil = {
    get length() { throw new Error("denied"); },
    key() { throw new Error("denied"); },
    getItem() { throw new Error("denied"); },
  };
  assert.equal(hasPriorInstallStorage(evil), false);
  assert.equal(readSavedSkinId(evil), null);
  assert.deepEqual(resolveBootPetSelection(evil, SKIN_IDS), { skin: "capybara", activeCustomPetId: "" });
  assert.equal(readSavedSkinId(null), null);
});

test("vibe card falls back to capybara palette for unknown skins (e.g. custom pets)", () => {
  const src = read("src/vibe-card.js");
  assert.match(src, /SKIN_CARD_THEME\[skinId\] \|\| SKIN_CARD_THEME\.capybara/);
  assert.match(src, /skin\?\.id \|\| "capybara"/);
});
