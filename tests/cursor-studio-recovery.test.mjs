// SPDX-License-Identifier: GPL-3.0-only

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import * as packs from "../src/cursor/cursor-packs.js";

const html = readFileSync(new URL("../src/cursor-studio.html", import.meta.url), "utf8");
const source = readFileSync(new URL("../src/cursor-studio.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const script = source.replace(/^import\b[\s\S]+?;\r?\n/gm, "");
const actions = ["openWindowsSettings", "recheck"];

class Element {
  constructor(tag = "") {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.attributes = new Map();
    this.events = new Map();
    this.classList = { add() {}, remove() {}, toggle() {} };
    this.textContent = "";
  }
  append(...items) { this.children.push(...items.flatMap(el => el.tag === "fragment" ? el.children : el)); }
  replaceChildren(...items) { this.children = []; this.append(...items); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  addEventListener(type, handler) { this.events.set(type, [...(this.events.get(type) ?? []), handler]); }
  fire(type, event = {}) { return Promise.all((this.events.get(type) ?? []).map(fn => fn(event))); }
  querySelectorAll(selector) {
    const [_, key] = selector.match(/\[data-(\w+)\]/) ?? [];
    return this.children.filter(el => el.tag === "button" && (!key || key in el.dataset));
  }
  getContext() { return { clearRect() {}, drawImage() {} }; }
  focus() {}
}

function status(kind, fields = {}) {
  return {
    kind, platform: "windows", supported: true,
    active: kind === "managed",
    canApply: ["external", "managed"].includes(kind),
    canRestoreOriginal: ["managed", "legacyRecoverable"].includes(kind),
    recoveryActions: actions,
    ...fields,
  };
}

function studio(ipc) {
  const nodes = new Map();
  for (const [, tag, id, attrs] of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"([^>]*)>/g)) {
    const node = new Element(tag);
    node.hidden = /\bhidden\b/.test(attrs);
    node.disabled = /\bdisabled\b/.test(attrs);
    nodes.set(id, node);
  }
  const calls = [];
  const renders = [];
  const timers = new Map();
  const events = new Map();
  let timerId = 0;
  const win = new Element();
  if (ipc) {
    win.__TAURI__ = {
      core: { invoke: async (command, args) => { calls.push([command, args]); return ipc(command, args); } },
      event: { listen: async (name, fn) => events.set(name, fn) },
    };
  }
  runInNewContext(script, {
    ...packs,
    loadCursorRenderer: async () => () => {},
    createCursorArtist: async () => ({}),
    buildCursorPackPayloadAsync: async (pack, size) => { renders.push(size); return { packId: pack, sizePx: size }; },
    createPlayground: () => ({ setArtist() {}, setSelectedState() {} }),
    mountCursorTrailControls() {},
    window: win,
    navigator: { platform: "Win32" },
    document: Object.assign(new Element(), {
      body: new Element(),
      hasFocus: () => true,
      getElementById: id => nodes.get(id),
      createElement: tag => new Element(tag),
      createDocumentFragment: () => new Element("fragment"),
    }),
    location: { search: "" },
    localStorage: { getItem: () => null, setItem() {} },
    URLSearchParams,
    requestAnimationFrame: cb => { cb(); return 0; },
    cancelAnimationFrame() {},
    setTimeout: (fn, ms) => { timers.set(++timerId, [fn, ms]); return timerId; },
    clearTimeout: id => timers.delete(id),
  });
  return {
    node: id => nodes.get(id), win, calls, renders, events,
    count: command => calls.filter(([name]) => name === command).length,
    async size(px) {
      const slider = nodes.get("size-slider");
      slider.value = String(px);
      await slider.fire("input");
      await slider.fire("change");
    },
    async runStatusTimer() {
      for (const [id, [fn, ms]] of [...timers]) {
        if (ms === 100) { timers.delete(id); fn(); }
      }
      await setImmediate();
    },
  };
}

test("all eight Windows status capsules, with no apply or resize render in blocked states", async () => {
  for (const [kind, text] of Object.entries({
    external: "当前：Windows 指针",
    managed: "当前：已应用 VibePaw 动态指针",
    recovering: "正在恢复指针状态…",
    legacyRecoverable: "找到旧版指针备份",
    residueNoBackup: "检测到 VibePaw 指针残留",
    ownershipConflict: "检测到混合指针配置",
    backupDamaged: "指针备份文件损坏",
    storageUnavailable: "暂不支持当前存储路径",
  })) {
    const ui = studio(() => status(kind));
    await setImmediate();
    assert.equal(ui.node("status-pill").textContent, text);
    const blocked = !["external", "managed"].includes(kind);
    assert.equal(ui.node("btn-apply").disabled, blocked);
    assert.equal(ui.node("cursor-recovery").hidden, !blocked);
    if (blocked) {
      await ui.node("btn-apply").fire("click");
      await ui.size(84);
      assert.equal(ui.count("apply_cursor_pack"), 0);
      assert.deepEqual(ui.renders, []);
      assert.match(ui.node("size-live-tip").textContent, /只能预览/);
    }
  }
});

test("reset preview, cancellation, one-time submission, and no automatic reapply", async () => {
  const pending = Promise.withResolvers();
  const ui = studio(command => {
    if (command === "get_cursor_theme_status") return status("residueNoBackup", { recoveryActions: [...actions, "resetBuiltIn"] });
    if (command === "prepare_windows_cursor_recovery") return "mock-grant";
    if (command === "commit_windows_cursor_recovery") return pending.promise;
    assert.fail(`Unexpected command ${command}`);
  });
  await setImmediate();
  assert.equal(ui.node("recovery-action").textContent, "改用 Windows 内置指针");
  await ui.node("recovery-action").fire("click");
  assert.equal(ui.node("recovery-review").hidden, false);
  assert.match(ui.node("recovery-risk").textContent, /17 个指针槽.*保留指针大小.*无法找回/);
  assert.equal(ui.count("commit_windows_cursor_recovery"), 0);
  await ui.node("recovery-cancel").fire("click");
  assert.equal(ui.node("recovery-review").hidden, true);
  await ui.node("recovery-commit").fire("click");
  assert.equal(ui.count("commit_windows_cursor_recovery"), 0);
  await ui.node("recovery-action").fire("click");
  const first = ui.node("recovery-commit").fire("click");
  await ui.node("recovery-commit").fire("click");
  assert.equal(ui.count("commit_windows_cursor_recovery"), 1);
  assert.equal(ui.calls.at(-1)[1].token, "mock-grant");
  assert.equal(ui.node("btn-apply").disabled, true);
  pending.resolve(status("external"));
  await first;
  assert.match(ui.node("feedback-bar").textContent, /已改用 Windows 内置指针.*一键应用指针/);
  assert.equal(ui.node("btn-apply").disabled, false);
  assert.equal(ui.count("apply_cursor_pack"), 0);
});

test("legacy and archive actions only use the authorized inline flow; stale tokens show Chinese", async () => {
  for (const [kind, action, label] of [
    ["legacyRecoverable", "restoreLegacy", "恢复旧版备份（推荐）"],
    ["backupDamaged", "archiveDamaged", "归档损坏备份并重新建备份"],
  ]) {
    const ui = studio((command, args) => {
      if (command === "get_cursor_theme_status") return status(kind, { recoveryActions: [...actions, action] });
      if (command === "prepare_windows_cursor_recovery") { assert.equal(args.action, action); return "mock-token"; }
      if (command === "commit_windows_cursor_recovery") throw { code: "stateChanged", message: "SECRET NATIVE ERROR" };
      assert.fail(`Unexpected command ${command}`);
    });
    await setImmediate();
    assert.equal(ui.node("recovery-action").textContent, label);
    await ui.node(kind === "legacyRecoverable" ? "btn-restore" : "recovery-action").fire("click");
    assert.equal(ui.node("recovery-review").hidden, false);
    await ui.node("recovery-commit").fire("click");
    assert.match(ui.node("feedback-bar").textContent, /指针或备份已经变化/);
    assert.doesNotMatch(ui.node("feedback-bar").textContent + ui.node("recovery-hint").textContent, /SECRET/);
    assert.equal(ui.node("recovery-review").hidden, true);
  }
});

test("Windows settings use fixed IPC; a focus recheck, not a stale guard payload or read, wins", async () => {
  const oldRead = Promise.withResolvers();
  let n = 0;
  const ui = studio(command => {
    if (command === "get_cursor_theme_status") {
      n += 1;
      if (n === 2) return oldRead.promise;
      return status(n === 1 ? "ownershipConflict" : "external");
    }
    if (command !== "open_windows_cursor_settings") assert.fail(`Unexpected command ${command}`);
  });
  await setImmediate();
  const stale = ui.node("recovery-recheck").fire("click");
  await ui.node("recovery-settings").fire("click");
  assert.equal(ui.calls.at(-1)[1], undefined);
  ui.events.get("cursor-theme-changed")({ payload: status("managed") });
  await ui.win.fire("focus");
  await ui.runStatusTimer();
  oldRead.resolve(status("ownershipConflict"));
  await stale;
  assert.equal(ui.node("status-pill").textContent, "当前：Windows 指针");
});

test("a guard refresh re-disables apply and drops auto-resize for the still-selected pack", async () => {
  let live = status("managed", { packId: "capybara", sizePx: 32 });
  const ui = studio(command => {
    assert.equal(command, "get_cursor_theme_status");
    return live;
  });
  await setImmediate();
  assert.equal(ui.node("btn-apply").disabled, false);
  live = status("ownershipConflict", { active: true, packId: "capybara", sizePx: 32 });
  ui.events.get("cursor-theme-changed")({ payload: live });
  await ui.runStatusTimer();
  assert.equal(ui.node("btn-apply").disabled, true);
  assert.equal(ui.node("btn-restore").disabled, true);
  await ui.size(84);
  assert.deepEqual(ui.renders, []);
  assert.equal(ui.count("apply_cursor_pack"), 0);
});

test("failed status, apply and tray restore never expose raw messages or use native JS dialogs", async () => {
  const secret = "No complete Windows cursor backup is available";
  let read = 0;
  const ui = studio(command => {
    if (command === "get_cursor_theme_status") {
      if (++read === 1) throw secret;
      if (read === 4) return status("external", { notice: "operationFailed" });
      return status("external");
    }
    if (command === "apply_cursor_pack") throw secret;
  });
  await setImmediate();
  assert.equal(ui.node("status-pill").textContent, "暂时无法读取指针状态");
  assert.equal(ui.node("btn-apply").disabled, true);
  await ui.node("recovery-recheck").fire("click");
  await ui.node("btn-apply").fire("click");
  assert.match(ui.node("feedback-bar").textContent, /未能应用指针/);
  assert.doesNotMatch(ui.node("feedback-bar").textContent, /No complete/);
  ui.events.get("cursor-restore-failed")();
  await ui.runStatusTimer();
  assert.equal(ui.node("cursor-recovery").hidden, false);
  assert.match(ui.node("recovery-hint").textContent, /没有完成恢复/);
  assert.doesNotMatch(source + html, /\b(?:alert|confirm|prompt)\s*\(/);
});

test("macOS system-default semantics and browser preview remain available", async () => {
  const desktop = studio(() => status("external", { platform: "macos", recoveryActions: [] }));
  await setImmediate();
  assert.equal(desktop.node("status-pill").textContent, "当前：系统默认");
  assert.equal(desktop.node("btn-apply").disabled, false);
  const browser = studio();
  assert.equal(browser.node("status-pill").textContent, "浏览器预览");
  assert.equal(browser.node("cursor-recovery").hidden, true);
});

test("cursor resize keeps the last target during busy work, including the original size", async () => {
  for (const target of [32, 48, 56]) {
    const first = Promise.withResolvers();
    let attempts = 0;
    const managed = sizePx => status("managed", { packId: "capybara", sizePx });
    const ui = studio(async (command, args) => {
      if (command === "get_cursor_theme_status") return managed(32);
      assert.equal(command, "apply_cursor_pack");
      if (++attempts === 1) await first.promise;
      return managed(args.payload.sizePx);
    });
    await setImmediate();
    await ui.size(48);
    await ui.size(target);
    assert.deepEqual(ui.renders, [48]);
    first.resolve();
    await setImmediate();
    assert.equal(ui.node("size-slider-val").textContent, `${target}px`);
    assert.deepEqual(ui.renders, target === 48 ? [48] : [48, target]);
    assert.match(ui.node("status-pill").textContent, new RegExp(`${target}px`));
  }
});
