// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inputCheckCopy } from "../src/input-check.js";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("input check: no permission, mouse-only or generic animation shortcut to success", () => {
  for (const en of [true, false]) {
    for (let bits = 0; bits < 32; bits++) {
      const [pointer, keyboard, tapped, hidden, expired] = [1, 2, 4, 8, 16].map(flag => !!(bits & flag));
      const state = { pointer, keyboard, tapped, hidden, expired, en };
      const result = inputCheckCopy({ ...state, permission: true, saw_key_event: true });
      assert.deepEqual(result, inputCheckCopy(state));
      assert.equal(result.tone === "success", pointer && keyboard && tapped && !hidden);
      assert.equal(result.done, expired || (pointer && keyboard && (tapped || hidden)));
      assert.equal(/宠物已做出敲键动作|Pet typing shown/.test(result.text), keyboard && tapped && !hidden);
    }
  }
});

test("input check: partial states tell users what is missing in both locales", () => {
  assert.match(inputCheckCopy({ pointer: true, expired: true, mac: true }).text, /鼠标已动.*未收到按键\n.*输入监控/);
  assert.match(inputCheckCopy({ pointer: true, expired: true, en: true }).text, /No key yet\n.*plain text/);
  assert.match(inputCheckCopy({ keyboard: true, hidden: true }).text, /已收到按键\n键盘已隐藏/);
  assert.match(inputCheckCopy({ keyboard: true, expired: true }).text, /未确认敲键动作/);
});

test("desktop-only try action uses the existing menu, activity gate and pointer, without a new listener", () => {
  const app = read("src/app.js");
  assert.match(read("src/pet-menu.html"), /<button [^>]*data-act="try-input"[^>]*aria-label=/);
  assert.match(read("src-tauri/src/lib.rs"), /const ALLOWED_PET_MENU_ACTIONS:[^;]*"try-input"/);
  assert.match(app, /act === "try-input"\) \{\s*closeMenu\(\);\s*startInputCheck\(\);/);
  assert.match(app, /pressKey\(p\.label\);[^{}]+S\.lastKeyAt !== previous/);
  assert.match(app, /p\.x !== S\.pointer\.x \|\| p\.y !== S\.pointer\.y/);
  // The session ends on success, but the result remains on screen for six seconds.
  assert.match(app, /if \(document.hidden \|\| activeBubbleKind === "input-check"\) return;[\s\S]*encourage\.checkDailyGreeting/);
  const session = app.slice(app.indexOf("function stopInputCheck()"), app.indexOf("function hidePetBubble()"));
  assert.match(session, /!T \|\| isObsMode/);
  assert.match(session, /S\.privacy \|\| S\.passwordShield/);
  assert.match(session, /inputCheck === session/);
  assert.doesNotMatch(session, /addEventListener|invoke\(|localStorage|fetch\(|console\.|\.label\b|\.code\b/);
  assert.match(app, /function hidePetBubble\(\) \{\s*stopInputCheck\(\)/);
});

test("all desktop renderers report a fresh tap only after drawing; anonymous default tap has no key output", () => {
  for (const id of ["cat", "naiwa", "capybara", "custom", "hellokitty", "usagi", "rilakkuma", "dimo"]) {
    const path = "pet/live3d-" + id + ".js";
    const src = read("src/" + path);
    assert.equal(src, read("docs/" + path));
    assert.match(src, /tapAt >= state\.checkTapSince[^;]+drewKeyTap = true;[\s\S]*renderer\.render\(scene, camera\);[\s\S]*return drewKeyTap;/);
  }
  const capy = read("src/pet/live3d-capybara.js");
  const branch = capy.slice(capy.indexOf('if (label === "keyboard-activity")'), capy.indexOf('held.add(label)'));
  assert.match(branch, /strike\(pawRig\[side\], target\.x, target\.z\);\s*return \{ strike: true \};/);
  assert.doesNotMatch(branch, /\.lit\s*=|heldAt|keyPoint|playKey/);
});

test("tight input check fits two status lines in the 28px HUD above the pet", () => {
  const css = read("src/style.css").match(/\.pet-bubble\.input-check\.is-tight\s*\{([^}]+)\}/)[1];
  const value = name => Number(css.match(new RegExp(name + ": +([0-9.]+)"))[1]);
  assert.ok(2 * (value("font-size") * value("line-height") + value("padding") + 1) <= 28);
});
