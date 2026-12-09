// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  AUTOSTART_NUDGE_FIRST_LAUNCH_UPTIME_MS,
  AUTOSTART_NUDGE_SECOND_LAUNCH_UPTIME_MS,
  AUTOSTART_NUDGE_SNOOZE_MS,
  AUTOSTART_NUDGE_STORAGE_KEY,
  createAutostartNudgeController,
  loadAutostartNudgePrefs,
  shouldShowMenuAutostartNudge,
  shouldTriggerAutostartBubble,
} from "../src/autostart-nudge.js";

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

test("shouldShowMenuAutostartNudge shows only when autostart is off and not dismissed", () => {
  assert.equal(shouldShowMenuAutostartNudge({ autostartEnabled: false, dismissed: false }), true);
  assert.equal(shouldShowMenuAutostartNudge({ autostartEnabled: false }), true);
  assert.equal(shouldShowMenuAutostartNudge({ autostartEnabled: true, dismissed: false }), false);
  assert.equal(shouldShowMenuAutostartNudge({ autostartEnabled: false, dismissed: true }), false);
  assert.equal(shouldShowMenuAutostartNudge({ autostartEnabled: false, dismissed: false, supported: false }), false);
  assert.equal(shouldShowMenuAutostartNudge(null), false);
});

test("first-launch quiet grace period suppresses early bubble and triggers after 20 minutes", () => {
  const now = 1_700_000_000_000;
  const base = {
    autostartEnabled: false,
    dismissed: false,
    snoozedUntil: 0,
    launchCount: 1,
    shownInSession: false,
  };

  // Never bombards a brand-new user in the first 30s or even 19 minutes on launch 1
  assert.equal(shouldTriggerAutostartBubble({ ...base, sessionUptimeMs: 15_000 }, now), false);
  assert.equal(shouldTriggerAutostartBubble({ ...base, sessionUptimeMs: 60_000 }, now), false);
  assert.equal(
    shouldTriggerAutostartBubble({ ...base, sessionUptimeMs: AUTOSTART_NUDGE_FIRST_LAUNCH_UPTIME_MS - 1 }, now),
    false,
  );
  // Triggers once first-launch session reaches 20 minutes
  assert.equal(
    shouldTriggerAutostartBubble({ ...base, sessionUptimeMs: AUTOSTART_NUDGE_FIRST_LAUNCH_UPTIME_MS }, now),
    true,
  );
});

test("second-launch triggers once session uptime reaches 60 seconds", () => {
  const now = 1_700_000_000_000;
  const base = {
    autostartEnabled: false,
    dismissed: false,
    snoozedUntil: 0,
    launchCount: 2,
    shownInSession: false,
  };

  assert.equal(
    shouldTriggerAutostartBubble({ ...base, sessionUptimeMs: AUTOSTART_NUDGE_SECOND_LAUNCH_UPTIME_MS - 1 }, now),
    false,
  );
  assert.equal(
    shouldTriggerAutostartBubble({ ...base, sessionUptimeMs: AUTOSTART_NUDGE_SECOND_LAUNCH_UPTIME_MS }, now),
    true,
  );
});

test("autostartEnabled, dismissed, 7-day snooze, and once-per-session guards strictly hold", () => {
  const now = 1_700_000_000_000;
  const eligible = {
    autostartEnabled: false,
    dismissed: false,
    snoozedUntil: 0,
    launchCount: 3,
    sessionUptimeMs: 120_000,
    shownInSession: false,
  };

  assert.equal(shouldTriggerAutostartBubble(eligible, now), true);
  // Already enabled -> never trigger
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, autostartEnabled: true }, now), false);
  // Permanently dismissed -> never trigger
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, dismissed: true }, now), false);
  // Max 1 prompt per session
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, shownInSession: true }, now), false);
  // Snoozed for 7 days -> silent until snoozedUntil <= now
  const snoozedUntil = now + AUTOSTART_NUDGE_SNOOZE_MS;
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, snoozedUntil }, now + AUTOSTART_NUDGE_SNOOZE_MS - 1), false);
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, snoozedUntil }, now + AUTOSTART_NUDGE_SNOOZE_MS), true);
});

test("unsafe UI moments (password shield, modals, edge-peek, click-through, active typing) suppress bubble", () => {
  const now = 1_700_000_000_000;
  const eligible = {
    autostartEnabled: false,
    dismissed: false,
    snoozedUntil: 0,
    launchCount: 2,
    sessionUptimeMs: 90_000,
    shownInSession: false,
  };

  assert.equal(shouldTriggerAutostartBubble({ ...eligible, passwordShield: true }, now), false);
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, permissionModalOpen: true }, now), false);
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, permission: false }, now), false);
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, updaterModalOpen: true }, now), false);
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, peekHidden: true }, now), false);
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, clickThrough: true }, now), false);
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, menuOpen: true }, now), false);
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, dragging: true }, now), false);
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, isObs: true }, now), false);
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, busyUi: true }, now), false);
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, supported: false }, now), false);
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, idleSinceKeyMs: 800 }, now), false);
  assert.equal(shouldTriggerAutostartBubble({ ...eligible, idleSinceKeyMs: 3_000 }, now), true);
});

test("controller persists launchCount, 7-day snooze, and permanent dismissal to vibepaw_autostart_nudge_v1", () => {
  const storage = makeMemoryStorage();
  let fakeNow = 1_700_000_000_000;

  const ctrlA = createAutostartNudgeController({ storage, now: () => fakeNow });
  assert.deepEqual(ctrlA.getState(), {
    launchCount: 0,
    dismissed: false,
    snoozedUntil: 0,
    shownInSession: false,
  });

  ctrlA.recordLaunch();
  ctrlA.recordLaunch();
  assert.equal(ctrlA.getState().launchCount, 2);
  assert.equal(JSON.parse(storage.getItem(AUTOSTART_NUDGE_STORAGE_KEY)).launchCount, 2);

  ctrlA.snooze();
  assert.equal(ctrlA.getState().snoozedUntil, fakeNow + AUTOSTART_NUDGE_SNOOZE_MS);

  // Separate window controller reloads persisted state cleanly
  const ctrlB = createAutostartNudgeController({ storage, now: () => fakeNow });
  assert.equal(ctrlB.getState().launchCount, 2);
  assert.equal(ctrlB.getState().snoozedUntil, fakeNow + AUTOSTART_NUDGE_SNOOZE_MS);

  ctrlB.markDismissed();
  ctrlA.reload();
  assert.equal(ctrlA.getState().dismissed, true);
  assert.equal(loadAutostartNudgePrefs(storage).dismissed, true);
});

test("main app drains menu/command actions via main-only one-shot pending queues (zero reusable tokens over events)", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const appSrc = fs.readFileSync(path.join(root, "src", "app.js"), "utf8");
  // High-P1：前端不再信任事件正文令牌，只在纯唤醒信号后调用 main 专属 take_pending_*
  assert.match(appSrc, /invoke\(\s*"take_pending_main_actions"\s*\)/, "main must drain pending actions via main-only command");
  assert.match(appSrc, /invoke\(\s*"take_pending_pet_mcp_actions"\s*\)/, "main must drain pending MCP actions via main-only command");
  assert.match(
    appSrc,
    /listen\(\s*"pet-pending-action"[\s\S]{0,200}drainPendingMainActions\(/,
    "pet-pending-action wake signal must trigger main-actions drain",
  );
  assert.doesNotMatch(
    appSrc,
    /get_pet_menu_event_token|internalMenuToken|\bp\._token\b/,
    "no reusable in-event token path may remain",
  );
  assert.doesNotMatch(
    appSrc,
    /listen\(\s*"(pet-menu-action|pet-command|pet-mcp)"/,
    "payload-bearing pet-menu-action/pet-command/pet-mcp listeners must be removed",
  );
  assert.doesNotMatch(
    appSrc,
    /cmd\s*===\s*"action:quit"/,
    "pet-command listener must not expose a spoofable frontend quit path",
  );
  assert.match(
    appSrc,
    /async function checkPermission\(interactive\)[\s\S]{0,600}open_accessibility_settings/,
    "checkPermission interactive shortcut should only open System Settings",
  );
  assert.doesNotMatch(
    appSrc,
    /async function checkPermission\(interactive\)[\s\S]{0,600}request_input_monitoring_auth/,
    "checkPermission shortcut must never invoke tccutil reset via request_input_monitoring_auth",
  );
});

test("Tauri capabilities never grant process:default or autostart:default to secondary windows", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const capDir = path.join(root, "src-tauri", "capabilities");
  const defaultCap = JSON.parse(fs.readFileSync(path.join(capDir, "default.json"), "utf8"));
  assert.ok(Array.isArray(defaultCap.permissions), "default.json must define permissions array");
  for (const perm of defaultCap.permissions) {
    assert.ok(
      !String(perm).startsWith("process:") && !String(perm).startsWith("autostart:"),
      `default.json must not grant ${perm}`,
    );
  }
  for (const file of fs.readdirSync(capDir)) {
    if (!file.endsWith(".json")) continue;
    const cap = JSON.parse(fs.readFileSync(path.join(capDir, file), "utf8"));
    const windows = Array.isArray(cap.windows) ? cap.windows : [];
    const perms = Array.isArray(cap.permissions) ? cap.permissions : [];
    const hasSecondary = windows.some((w) => w !== "main");
    if (hasSecondary) {
      for (const perm of perms) {
        assert.ok(
          !String(perm).startsWith("process:") && !String(perm).startsWith("autostart:"),
          `${file} must not grant ${perm} to secondary windows (${windows.join(", ")})`,
        );
      }
    }
  }
});
