// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { syncShortcutHints } from "../src/shortcut-hints.js";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("only successfully registered shortcuts appear in either desktop menu", async () => {
  const quit = {}, peek = {};
  const menu = { querySelector: selector => selector === '[data-act="quit"]' ? quit : peek };
  async function render(status) {
    const requested = [];
    await syncShortcutHints(menu, async command => {
      requested.push(command);
      if (status instanceof Error) throw status;
      return status;
    });
    assert.deepEqual(requested, ["get_shortcut_status"]);
    assert.match(quit.title, /退出 VibePaw/);
    assert.match(peek.title, /贴边躲猫猫/);
  }

  await render({ quit: "Ctrl+Shift+Q", peek: "Ctrl+Shift+H" });
  assert.match(quit.title, /Ctrl\+Shift\+Q/);
  assert.match(peek.title, /Ctrl\+Shift\+H/);
  await render({ quit: null, peek: "Cmd+Shift+H" });
  assert.equal(quit.title, "退出 VibePaw");
  assert.match(peek.title, /⇧⌘H/);
  for (const status of [{ quit: null, peek: null }, null, { quit: "Cmd+Shift+Q" }, new Error("IPC")]) {
    await render(status);
    assert.equal(quit.title, "退出 VibePaw");
    assert.doesNotMatch(peek.title, /Shift|⌘/);
  }
});

test("tray and control center keep a clickable Quit entry without a default accelerator", () => {
  for (const [page, entry] of [["index", "app"], ["pet-menu", "pet-menu"]]) {
    const html = read("src/" + page + ".html");
    assert.match(html, /data-act="quit" title="退出 VibePaw"/);
    assert.doesNotMatch(html, /⇧⌘[QH]|Ctrl\+Shift\+[QH]/);
    assert.match(read("src/" + entry + ".js"), /syncShortcutHints\(menuEl, invoke\)/);
  }
  const rust = read("src-tauri/src/lib.rs");
  assert.match(rust, /"action:quit",\s*"退出 VibePaw",\s*true,\s*registered.quit/);
  assert.match(rust, /if id == "action:quit" \{\s*hard_quit\(app\)/);
  assert.match(read("src/app.js"), /act === "quit"\) invoke\("quit_app"\)/);
});
