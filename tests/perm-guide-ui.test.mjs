// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  PERM_AUTO_RELAUNCH_MS,
  PERM_POLL_INTERVAL_MS,
  createPermGuidePoller,
  derivePermGuideViewModel,
  resolvePermGuideLocale,
  resolvePermGuidePrimaryCommand,
} from "../src/perm-guide-ui.js";

test("resolvePermGuideLocale resolves Chinese and English locales accurately", () => {
  assert.equal(resolvePermGuideLocale("zh-CN"), "zh");
  assert.equal(resolvePermGuideLocale("zh-Hans"), "zh");
  assert.equal(resolvePermGuideLocale("en-US"), "en");
  assert.equal(resolvePermGuideLocale({ languages: ["en-GB", "zh-CN"] }), "en");
  assert.equal(resolvePermGuideLocale({ language: "ja-JP" }), "zh");
});

test("first-time install state shows warm 2-step guide with Finder fallback and clean CTA", () => {
  const vm = derivePermGuideViewModel(
    {
      trusted: false,
      isPostUpdate: false,
      cleanedStaleEntry: false,
      cleanupAttempted: false,
    },
    {},
    "zh",
  );
  assert.equal(vm.mode, "first_install");
  assert.equal(vm.shouldPoll, true);
  assert.equal(vm.showDiagram, true);
  assert.equal(vm.badge, null);
  assert.equal(vm.steps.length, 2);
  assert.equal(vm.primaryBtn.action, "repair");
  assert.equal(vm.primaryBtn.tone, "tangerine");
  assert.equal(vm.primaryBtn.text, "一键清理并去授权");
  assert.equal(vm.secondaryBtn?.action, "finder");
  assert.equal(vm.secondaryBtn?.text, "查看应用位置");
});

test("post-update state shows pre-click upgrade prompt without claiming cleaned, and only shows sage badge after CTA cleans", () => {
  // 点击前（启动后仅检测到版本升级，绝不后台静默执行 tccutil）
  const beforeClickZh = derivePermGuideViewModel(
    {
      trusted: false,
      isPostUpdate: true,
      previousAuthorizedVersion: "1.6.12",
      currentVersion: "1.6.13",
      cleanedStaleEntry: false,
      cleanupAttempted: false,
    },
    {},
    "zh",
  );
  assert.equal(beforeClickZh.mode, "post_update");
  assert.equal(beforeClickZh.badge?.tone, "warm");
  assert.match(beforeClickZh.badge?.text || "", /检测到版本升级/);
  assert.doesNotMatch(beforeClickZh.badge?.text || "", /已自动清理/);
  assert.equal(beforeClickZh.primaryBtn.text, "一键清理并去授权");
  assert.equal(beforeClickZh.primaryBtn.action, "repair");
  assert.equal(beforeClickZh.hint.tone, "muted");
  assert.match(beforeClickZh.hint.text, /检测到版本升级/);

  // 用户显式点击 CTA 且后端返回 cleanedStaleEntry: true 后才展示绿色清理徽章
  const afterClickZh = derivePermGuideViewModel(
    {
      trusted: false,
      isPostUpdate: true,
      previousAuthorizedVersion: "1.6.12",
      currentVersion: "1.6.13",
      cleanedStaleEntry: true,
      cleanupAttempted: true,
    },
    { openedSettings: true },
    "zh",
  );
  assert.equal(afterClickZh.mode, "post_update");
  assert.equal(afterClickZh.badge?.tone, "sage");
  assert.match(afterClickZh.badge?.text || "", /已自动清理旧版失效记录/);
  assert.match(afterClickZh.badge?.text || "", /无需手动点 − 删除/);
  assert.equal(afterClickZh.primaryBtn.text, "再次打开设置");
  assert.equal(afterClickZh.primaryBtn.action, "open-settings");
  assert.equal(afterClickZh.hint.tone, "waiting");
  assert.equal(afterClickZh.hint.pulsing, true);

  const beforeClickEn = derivePermGuideViewModel(
    {
      trusted: false,
      isPostUpdate: true,
      previousAuthorizedVersion: "1.6.12",
      currentVersion: "1.6.13",
      cleanedStaleEntry: false,
      cleanupAttempted: false,
    },
    {},
    "en",
  );
  assert.equal(beforeClickEn.badge?.tone, "warm");
  assert.doesNotMatch(beforeClickEn.badge?.text || "", /auto-cleared/i);
  assert.equal(beforeClickEn.primaryBtn.text, "Clean & Authorize");

  const afterClickEn = derivePermGuideViewModel(
    {
      trusted: false,
      isPostUpdate: true,
      previousAuthorizedVersion: "1.6.12",
      currentVersion: "1.6.13",
      cleanedStaleEntry: true,
      cleanupAttempted: true,
    },
    { openedSettings: true },
    "en",
  );
  assert.equal(afterClickEn.mode, "post_update");
  assert.equal(afterClickEn.badge?.tone, "sage");
  assert.match(afterClickEn.badge?.text || "", /auto-cleared/i);
  assert.equal(afterClickEn.secondaryBtn?.text, "Show in Finder");
});

test("cleanup failure gracefully shows amber manual fallback hint", () => {
  const vm = derivePermGuideViewModel(
    {
      trusted: false,
      isPostUpdate: true,
      cleanedStaleEntry: false,
      cleanupAttempted: true,
      cleanupError: "OSStatus -10814",
    },
    { openedSettings: true },
    "zh",
  );
  assert.equal(vm.mode, "post_update");
  assert.equal(vm.hint.tone, "amber");
  assert.match(vm.hint.text, /未能自动清理旧记录/);
  assert.match(vm.hint.text, /「\+」/);
  assert.equal(vm.primaryBtn.text, "再次打开设置");
  assert.equal(vm.primaryBtn.action, "open-settings");
});

test("initial -> repair -> first cleanup fails -> CTA becomes open-settings and clicking does NOT invoke reset again", () => {
  // 1. Initial state before any user click: CTA action is explicitly "repair"
  const initialStatus = {
    trusted: false,
    isPostUpdate: true,
    previousAuthorizedVersion: "1.6.12",
    currentVersion: "1.6.13",
    cleanedStaleEntry: false,
    cleanupAttempted: false,
    cleanupError: null,
  };
  const initialVm = derivePermGuideViewModel(initialStatus, { openedSettings: false }, "zh");
  assert.equal(initialVm.primaryBtn.action, "repair");
  assert.equal(resolvePermGuidePrimaryCommand(initialVm.primaryBtn.action), "request_input_monitoring_auth");

  // 2. First click executes repair, backend cleanup fails (cleanedStaleEntry: false, still untrusted)
  const invoked = [];
  const simulateClick = (vm) => {
    const cmd = resolvePermGuidePrimaryCommand(vm.primaryBtn.action);
    invoked.push(cmd);
    return cmd;
  };
  assert.equal(simulateClick(initialVm), "request_input_monitoring_auth");

  const failedStatus = {
    ...initialStatus,
    trusted: false,
    cleanedStaleEntry: false,
    cleanupAttempted: true,
    cleanupError: "tccutil exited with status 1",
  };

  // Both with openedSettings: true (same window session) and openedSettings: false (reopened window),
  // CTA strictly becomes "open-settings" and NEVER re-invokes request_input_monitoring_auth
  for (const openedSettings of [true, false]) {
    const afterFailVm = derivePermGuideViewModel(failedStatus, { openedSettings }, "zh");
    assert.equal(afterFailVm.primaryBtn.action, "open-settings");
    assert.equal(afterFailVm.primaryBtn.text, "再次打开设置");
    assert.equal(simulateClick(afterFailVm), "open_accessibility_settings");

    const afterFailEnVm = derivePermGuideViewModel(failedStatus, { openedSettings }, "en");
    assert.equal(afterFailEnVm.primaryBtn.action, "open-settings");
    assert.equal(afterFailEnVm.primaryBtn.text, "Open Settings Again");
    assert.equal(resolvePermGuidePrimaryCommand(afterFailEnVm.primaryBtn.action), "open_accessibility_settings");
  }

  assert.deepEqual(invoked, [
    "request_input_monitoring_auth",
    "open_accessibility_settings",
    "open_accessibility_settings",
  ]);

  // Also verify first_install mode transitions repair -> open-settings cleanly
  const firstInstallInit = derivePermGuideViewModel(
    { trusted: false, isPostUpdate: false, cleanedStaleEntry: false, cleanupAttempted: false },
    { openedSettings: false },
    "zh",
  );
  assert.equal(firstInstallInit.primaryBtn.action, "repair");
  const firstInstallReopen = derivePermGuideViewModel(
    { trusted: false, isPostUpdate: false, cleanedStaleEntry: false, cleanupAttempted: true },
    { openedSettings: true },
    "zh",
  );
  assert.equal(firstInstallReopen.primaryBtn.action, "open-settings");
  assert.equal(resolvePermGuidePrimaryCommand(firstInstallReopen.primaryBtn.action), "open_accessibility_settings");

  // Verify perm-guide.js dispatches through resolvePermGuidePrimaryCommand and gates request_input_monitoring_auth strictly on repair
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const guideSrc = fs.readFileSync(path.join(root, "src", "perm-guide.js"), "utf8");
  assert.match(
    guideSrc,
    /const cmd = resolvePermGuidePrimaryCommand\(action\);\s*if \(cmd === "request_input_monitoring_auth"\)/,
    "perm-guide.js must only invoke request_input_monitoring_auth when primary action resolves to it",
  );
});

test("granted state differentiates auto-relaunch vs instant live restoration", () => {
  const relaunch = derivePermGuideViewModel(
    {
      trusted: true,
      needsRelaunch: true,
      sawKeyEvent: false,
    },
    { relaunching: false },
    "zh",
  );
  assert.equal(relaunch.mode, "granted_relaunch");
  assert.equal(relaunch.shouldPoll, false);
  assert.equal(relaunch.showDiagram, false);
  assert.equal(relaunch.grantedPanel?.progressActive, true);
  assert.match(relaunch.grantedPanel?.headline || "", /已检测到输入监控权限/);
  assert.match(relaunch.grantedPanel?.subtext || "", /正在自动重启生效/);
  assert.equal(relaunch.primaryBtn.action, "relaunch");
  assert.equal(relaunch.primaryBtn.tone, "sage");
  assert.equal(relaunch.secondaryBtn, null);

  const live = derivePermGuideViewModel(
    {
      trusted: true,
      needsRelaunch: false,
      sawKeyEvent: true,
    },
    {},
    "zh",
  );
  assert.equal(live.mode, "granted_live");
  assert.equal(live.shouldPoll, false);
  assert.equal(live.grantedPanel?.progressActive, false);
  assert.equal(live.primaryBtn.action, "close");
});

test("createPermGuidePoller only runs while visible & enabled (0 idle CPU when hidden)", async () => {
  assert.ok(PERM_POLL_INTERVAL_MS >= 750 && PERM_POLL_INTERVAL_MS <= 900);
  assert.ok(PERM_AUTO_RELAUNCH_MS >= 800 && PERM_AUTO_RELAUNCH_MS <= 1000);

  let scheduledCb = null;
  let clearedCount = 0;
  let pollCount = 0;

  const poller = createPermGuidePoller({
    intervalMs: PERM_POLL_INTERVAL_MS,
    onPoll: async () => {
      pollCount += 1;
    },
    setIntervalFn: (cb) => {
      scheduledCb = cb;
      return 42;
    },
    clearIntervalFn: (id) => {
      assert.equal(id, 42);
      clearedCount += 1;
      scheduledCb = null;
    },
  });

  assert.equal(poller.isRunning(), false);
  poller.setVisible(true, { pollImmediately: true });
  assert.equal(poller.isRunning(), true);
  assert.equal(pollCount, 1);

  // 同 tick 内重入被 inFlight 守卫拦截
  scheduledCb();
  assert.equal(pollCount, 1);

  // 微任务完成后下一次周期轮询正常执行
  await Promise.resolve();
  scheduledCb();
  assert.equal(pollCount, 2);

  // 隐藏窗口时立即停止定时器，防止空闲轮询
  poller.setVisible(false);
  assert.equal(poller.isRunning(), false);
  assert.equal(clearedCount, 1);

  // 重新显示后恢复
  poller.setVisible(true);
  assert.equal(poller.isRunning(), true);
  // 权限生效后禁用轮询
  poller.setEnabled(false);
  assert.equal(poller.isRunning(), false);
  assert.equal(clearedCount, 2);
});
