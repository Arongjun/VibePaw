// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import {
  applyAutostartDOM,
  createAutostartController,
  formatAutostartError,
  getAutostartCopy,
  normalizeAutostartState,
  resolveAutostartLocale,
} from "../src/autostart-ui.js";

function makeFakeElement() {
  const classes = new Set();
  const attrs = new Map();
  return {
    textContent: "",
    title: "",
    hidden: false,
    className: "",
    classList: {
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) classes.delete(name);
          else classes.add(name);
        } else if (force) {
          classes.add(name);
        } else {
          classes.delete(name);
        }
      },
      contains(name) {
        return classes.has(name);
      },
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.get(k) ?? null;
    },
  };
}

test("resolves zh and en locales accurately with bilingual copy", () => {
  assert.equal(resolveAutostartLocale("zh-CN"), "zh");
  assert.equal(resolveAutostartLocale("zh-Hans-CN"), "zh");
  assert.equal(resolveAutostartLocale("en-US"), "en");
  assert.equal(resolveAutostartLocale("en"), "en");
  assert.equal(resolveAutostartLocale({ languages: ["en-GB", "zh-CN"] }), "en");
  assert.equal(resolveAutostartLocale({ language: "" }), "zh");

  assert.equal(getAutostartCopy("zh").label, "开机自启动");
  assert.equal(getAutostartCopy("en").label, "Launch at Login");
  assert.match(getAutostartCopy("zh").blockMessages.dmg_volume, /应用程序/);
  assert.match(getAutostartCopy("en").blockMessages.dmg_volume, /Applications/);
});

test("refresh reads real OS state live and reflects external OS disable", async () => {
  let osEnabled = true;
  const calls = [];
  const ctrl = createAutostartController({
    isDesktop: true,
    locale: "zh",
    invoke: async (cmd) => {
      calls.push(cmd);
      assert.equal(cmd, "get_autostart_state");
      return {
        supported: true,
        enabled: osEnabled,
        launchedByAutostart: true,
        canEnable: true,
        blockReason: null,
      };
    },
  });

  const first = await ctrl.refresh();
  assert.equal(first.enabled, true);
  assert.equal(first.launchedByAutostart, true);
  assert.equal(first.canEnable, true);

  // 模拟用户在 macOS 登录项或 Windows 任务管理器中手动关闭
  osEnabled = false;
  const second = await ctrl.refresh();
  assert.equal(second.enabled, false);
  assert.equal(calls.length, 2);
});

test("enabling rolls back to false with friendly message when blocked by macOS DMG or AppTranslocation", async () => {
  const feedback = [];
  const ctrl = createAutostartController({
    isDesktop: true,
    locale: "zh",
    invoke: async (cmd, args) => {
      if (cmd === "get_autostart_state") {
        return {
          supported: true,
          enabled: false,
          launchedByAutostart: false,
          canEnable: false,
          blockReason: "dmg_volume",
          blockMessage: "请先将 VibePaw 拖入「应用程序」文件夹后再开启开机自启动",
        };
      }
      if (cmd === "set_autostart_enabled" && args?.enabled === true) {
        throw {
          code: "dmg_volume",
          message: "请先将 VibePaw 拖入「应用程序」文件夹后再开启开机自启动",
          messageEn: "Please drag VibePaw into the Applications folder before enabling Launch at Login",
          state: {
            supported: true,
            enabled: false,
            launchedByAutostart: false,
            canEnable: false,
            blockReason: "dmg_volume",
          },
        };
      }
      throw new Error("unexpected command");
    },
    onFeedback: (fb) => feedback.push(fb),
  });

  await ctrl.refresh();
  const res = await ctrl.toggle();
  assert.equal(res.ok, false);
  assert.equal(res.rolledBack, true);
  assert.equal(res.state.enabled, false);
  assert.equal(res.state.canEnable, false);
  assert.match(res.message, /应用程序/);
  assert.equal(res.state.notice?.kind, "warn");
  assert.equal(feedback.length, 1);

  assert.match(
    formatAutostartError({ code: "app_translocation" }, "en"),
    /Gatekeeper translocation/i,
  );
  assert.match(
    formatAutostartError({ code: "temp_directory" }, "zh"),
    /临时目录/,
  );
});

test("rolls back by re-querying real OS state on unexpected failure without state payload", async () => {
  let getCount = 0;
  const ctrl = createAutostartController({
    isDesktop: true,
    locale: "en",
    invoke: async (cmd) => {
      if (cmd === "set_autostart_enabled") {
        throw "OS denied write";
      }
      if (cmd === "get_autostart_state") {
        getCount += 1;
        return {
          supported: true,
          enabled: false,
          launchedByAutostart: false,
          canEnable: true,
          blockReason: null,
        };
      }
      return null;
    },
  });

  const res = await ctrl.setEnabled(true);
  assert.equal(res.ok, false);
  assert.equal(res.rolledBack, true);
  assert.equal(res.state.enabled, false);
  assert.equal(res.message, "OS denied write");
  assert.equal(res.state.notice?.kind, "error");
  assert.equal(getCount, 1);
});

test("enables and disables cleanly and syncs external tray updates", async () => {
  let osEnabled = false;
  const changes = [];
  const ctrl = createAutostartController({
    isDesktop: true,
    locale: "zh",
    invoke: async (cmd, args) => {
      if (cmd === "set_autostart_enabled") {
        osEnabled = !!args.enabled;
        return {
          supported: true,
          enabled: osEnabled,
          launchedByAutostart: false,
          canEnable: true,
          blockReason: null,
        };
      }
      return {
        supported: true,
        enabled: osEnabled,
        launchedByAutostart: false,
        canEnable: true,
        blockReason: null,
      };
    },
    onChange: (st) => changes.push(st),
  });

  const onRes = await ctrl.toggle();
  assert.equal(onRes.ok, true);
  assert.equal(onRes.state.enabled, true);
  assert.equal(onRes.state.notice, null);

  // 模拟托盘菜单外部切换为关闭
  const ext = ctrl.applyExternalState({
    supported: true,
    enabled: false,
    launchedByAutostart: false,
    canEnable: true,
    blockReason: null,
  });
  assert.equal(ext.enabled, false);

  // 模拟托盘切换触发 DMG 拦截错误
  const errState = ctrl.applyExternalError({
    code: "dmg_volume",
    state: {
      supported: true,
      enabled: false,
      launchedByAutostart: false,
      canEnable: false,
      blockReason: "dmg_volume",
    },
  });
  assert.equal(errState.enabled, false);
  assert.equal(errState.notice?.kind, "warn");
  assert.match(errState.notice?.text || "", /应用程序/);
  assert.ok(changes.length >= 3);
});

test("guards concurrent toggle clicks and handles non-desktop preview cleanly", async () => {
  let resolveCall;
  const ctrl = createAutostartController({
    isDesktop: true,
    locale: "zh",
    invoke: () =>
      new Promise((resolve) => {
        resolveCall = resolve;
      }),
  });

  const p1 = ctrl.toggle();
  const p2 = ctrl.toggle();
  const r2 = await p2;
  assert.equal(r2.ok, false);
  assert.equal(r2.busy, true);

  resolveCall({
    supported: true,
    enabled: true,
    launchedByAutostart: false,
    canEnable: true,
    blockReason: null,
  });
  const r1 = await p1;
  assert.equal(r1.ok, true);
  assert.equal(r1.state.enabled, true);

  const webCtrl = createAutostartController({ isDesktop: false, locale: "en" });
  const webRes = await webCtrl.toggle();
  assert.equal(webRes.ok, false);
  assert.equal(webRes.state.enabled, false);
  assert.match(webRes.message, /desktop app/i);
});

test("applyAutostartDOM updates button toggle, localized label, tooltip, and inline notice", () => {
  const btnEl = makeFakeElement();
  const labelEl = makeFakeElement();
  const noticeEl = makeFakeElement();

  applyAutostartDOM({
    btnEl,
    labelEl,
    noticeEl,
    locale: "en",
    state: {
      ...normalizeAutostartState({
        supported: true,
        enabled: true,
        launchedByAutostart: false,
        canEnable: true,
        blockReason: null,
      }),
      busy: false,
      notice: null,
    },
  });
  assert.equal(labelEl.textContent, "Launch at Login");
  assert.equal(btnEl.classList.contains("on"), true);
  assert.equal(btnEl.getAttribute("aria-checked"), "true");
  assert.equal(noticeEl.hidden, true);

  applyAutostartDOM({
    btnEl,
    labelEl,
    noticeEl,
    locale: "zh",
    state: {
      ...normalizeAutostartState({
        supported: true,
        enabled: false,
        launchedByAutostart: false,
        canEnable: false,
        blockReason: "dmg_volume",
      }),
      busy: false,
      notice: {
        kind: "warn",
        text: "请先将 VibePaw 拖入「应用程序」文件夹后再开启开机自启动",
      },
    },
  });
  assert.equal(labelEl.textContent, "开机自启动");
  assert.equal(btnEl.classList.contains("on"), false);
  assert.equal(btnEl.classList.contains("is-blocked"), true);
  assert.equal(btnEl.getAttribute("aria-checked"), "false");
  assert.equal(noticeEl.hidden, false);
  assert.equal(noticeEl.className, "autostart-notice is-warn");
  assert.match(noticeEl.textContent, /应用程序/);
});
