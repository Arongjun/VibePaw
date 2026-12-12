// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as presenceUi from "../src/presence-ui.js";

const menu = readFileSync(new URL("../src/pet-menu.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
const NOT_SAVED = "本次已停发，未保存，重启可能恢复";

// Run the real entry-point handlers without bootstrapping the desktop renderer.
function section(source, start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, `Missing UI section starting with ${start}`);
  return source.slice(first, last);
}

function element() {
  const attrs = new Map();
  const clicks = [];
  const el = {
    hidden: true,
    className: "",
    textContent: "",
    children: [],
    setAttribute(key, value) { attrs.set(key, value); },
    getAttribute(key) { return attrs.get(key); },
    append(...children) { el.children.push(...children); },
    replaceChildren(...children) { el.children = children; },
    addEventListener(type, listener) { if (type === "click") clicks.push(listener); },
    click() { return Promise.all(clicks.map((fn) => fn({ stopPropagation() {} }))); },
    get innerHTML() { assert.fail("render via safe DOM"); },
    set innerHTML(_) { assert.fail("render via safe DOM"); },
  };
  el.classList = {
    contains(name) { return el.className.split(" ").includes(name); },
    toggle(name, force) {
      const names = new Set(el.className.split(" ").filter(Boolean));
      if (force) names.add(name);
      else names.delete(name);
      el.className = [...names].join(" ");
    },
    add(name) { this.toggle(name, true); },
    remove(name) { this.toggle(name, false); },
  };
  return el;
}

function createHarness() {
  const calls = [];
  let allowSave = false;
  return {
    calls,
    allowSave() { allowSave = true; },
    bindings: {
      ...presenceUi,
      T: true,
      async invoke(cmd, args) {
        calls.push([cmd, { ...args }]);
        if (!allowSave) throw "presence_disable_not_saved: presence_write: read-only";
        return { enabled: false, noticeAcked: true, persistError: false };
      },
    },
  };
}

const disableCall = ["set_presence_enabled", { enabled: false, ackNotice: true }];

test("pet-menu opt-out renders a safe inline retry and clears it after the opt-out is saved", async () => {
  const { bindings, calls, allowSave } = createHarness();
  const toggle = element();
  const notice = element();
  const toggleInMenu = runInNewContext(`
    ${section(menu, "const presenceBtnEl =", "async function copyAgentPromptSafe")}
    renderPresenceSettings({ enabled: true });
    async (act) => {
      ${section(menu, '  if (act === "presence-toggle")', '  if (act === "agent-api-toggle")')}
    };
  `, {
    ...bindings,
    document: {
      createElement: element,
      getElementById: (id) => ({ "menu-presence": toggle, "menu-presence-notice": notice })[id],
    },
    syncMenuHeight() {},
  });

  await toggleInMenu("presence-toggle");
  assert.equal(notice.hidden, false);
  assert.equal(notice.children[0].textContent, NOT_SAVED);
  assert.equal(notice.children[1].textContent, "重试保存");
  assert.equal(toggle.getAttribute("aria-checked"), "false");

  allowSave();
  await notice.children[1].click();
  assert.deepEqual(calls, [disableCall, disableCall]);
  assert.equal(notice.hidden, true);
  assert.equal(notice.children.length, 0);
  assert.equal(toggle.getAttribute("aria-checked"), "false");
});

test("main first-run opt-out renders the warm retry in the actual notice and clears it on save", async () => {
  const { bindings, calls, allowSave } = createHarness();
  const updateToastEl = element();
  const S = { presenceEnabled: true };
  const timers = [];
  runInNewContext(`
    ${section(app, "// ---- P3 匿名陪伴计数：", "function syncPresencePetKind")}
    ${section(app, "let updateToastTimer =", "function openGithubStarPage")}
    showPresenceNotice();
  `, {
    ...bindings,
    document: { createElement: element },
    S,
    updateToastEl,
    updateMenuState() {},
    layoutTopHud() {},
    syncHitShape() {},
    requestAnimationFrame() {},
    setTimeout: (fn) => timers.push(fn),
    clearTimeout() {},
  });
  const button = (label) => updateToastEl.children[1].children.find((el) => el.textContent === label);

  await button("关闭计数").click();
  assert.equal(updateToastEl.hidden, false);
  assert.ok(updateToastEl.classList.contains("presence"));
  assert.equal(updateToastEl.children[0].children[1].textContent, NOT_SAVED);
  assert.equal(S.presenceEnabled, false);
  assert.equal(S.presencePersistError, true);

  allowSave();
  await button("重试保存").click();
  for (const timer of timers) timer();
  assert.deepEqual(calls, [disableCall, disableCall]);
  assert.equal(updateToastEl.hidden, true);
  assert.equal(S.presenceEnabled, false);
  assert.equal(S.presencePersistError, false);
});
