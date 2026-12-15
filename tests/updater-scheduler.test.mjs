// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  AUTOSTART_SILENT_WINDOW_MS,
  AVAILABLE_CACHE_TTL_MS,
  ERROR_RETRY_DELAYS_MS,
  INITIAL_CHECK_DELAY_MS,
  ONLINE_RECHECK_DELAY_MS,
  PERIODIC_CHECK_INTERVAL_MS,
  REACTIVE_RECHECK_COOLDOWN_MS,
  WAKE_HEARTBEAT_INTERVAL_MS,
  WAKE_JUMP_THRESHOLD_MS,
  WAKE_RECHECK_DELAY_MS,
  createUpdaterScheduler,
  isAvailableCacheStale,
  isUpdateInfoError,
  shouldCheckOnMenuClick,
} from "../src/updater-scheduler.js";

function createFakeRuntime(startMs = 1_700_000_000_000) {
  let currentMs = startMs;
  let nextId = 1;
  const timers = new Map();
  const listeners = new Map();

  function setTimeoutFn(fn, delay) {
    const id = nextId++;
    timers.set(id, { id, fn, runAt: currentMs + Math.max(0, delay), interval: null });
    return id;
  }

  function clearTimeoutFn(id) {
    timers.delete(id);
  }

  function setIntervalFn(fn, interval) {
    const id = nextId++;
    timers.set(id, { id, fn, runAt: currentMs + Math.max(1, interval), interval: Math.max(1, interval) });
    return id;
  }

  function clearIntervalFn(id) {
    timers.delete(id);
  }

  async function flushMicrotasks(turns = 4) {
    for (let i = 0; i < turns; i += 1) {
      await Promise.resolve();
    }
  }

  async function advanceBy(ms) {
    const targetMs = currentMs + ms;
    while (true) {
      let earliest = null;
      for (const t of timers.values()) {
        if (t.runAt <= targetMs && (!earliest || t.runAt < earliest.runAt)) {
          earliest = t;
        }
      }
      if (!earliest) break;
      currentMs = earliest.runAt;
      if (earliest.interval !== null) {
        earliest.runAt = currentMs + earliest.interval;
      } else {
        timers.delete(earliest.id);
      }
      earliest.fn();
      await flushMicrotasks();
    }
    currentMs = targetMs;
    await flushMicrotasks();
  }

  /**
   * Simulate wall-clock sleep jump without running intermediate intervals,
   * then fire the next heartbeat tick as happens on macOS/Windows wake.
   */
  async function jumpWallClock(jumpMs) {
    currentMs += jumpMs;
    // Fire only currently overdue intervals once (simulating OS wake)
    const due = [...timers.values()]
      .filter((t) => t.runAt <= currentMs)
      .sort((a, b) => a.runAt - b.runAt);
    for (const t of due) {
      if (!timers.has(t.id)) continue;
      if (t.interval !== null) {
        t.runAt = currentMs + t.interval;
      } else {
        timers.delete(t.id);
      }
      t.fn();
      await flushMicrotasks();
    }
  }

  const eventTarget = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of [...(listeners.get(type) || [])]) {
        fn({ type });
      }
    },
  };

  return {
    now: () => currentMs,
    setTimeoutFn,
    clearTimeoutFn,
    setIntervalFn,
    clearIntervalFn,
    eventTarget,
    advanceBy,
    jumpWallClock,
    flushMicrotasks,
  };
}

test("initial check fires at T+8s and bounded error backoff retries at +30s, +2m, +5m then resets on success", async () => {
  const rt = createFakeRuntime();
  const callTimes = [];
  let shouldFail = true;

  const scheduler = createUpdaterScheduler({
    ...rt,
    checkUpdate: async ({ reason }) => {
      callTimes.push({ at: rt.now(), reason });
      if (shouldFail) {
        return { available: false, error: true, message: "检查更新失败，请检查网络或代理后重试" };
      }
      return { available: false, error: false, message: "已是最新版本" };
    },
  });

  const t0 = rt.now();
  scheduler.start();

  // Not yet at 7999ms
  await rt.advanceBy(INITIAL_CHECK_DELAY_MS - 1);
  assert.equal(callTimes.length, 0);

  // Initial check at T+8s
  await rt.advanceBy(1);
  assert.equal(callTimes.length, 1);
  assert.equal(callTimes[0].at - t0, 8_000);
  assert.equal(callTimes[0].reason, "initial");

  // Retry 1: +30s
  await rt.advanceBy(ERROR_RETRY_DELAYS_MS[0] - 1);
  assert.equal(callTimes.length, 1);
  await rt.advanceBy(1);
  assert.equal(callTimes.length, 2);
  assert.equal(callTimes[1].at - callTimes[0].at, 30_000);

  // Retry 2: +2min (120s)
  await rt.advanceBy(ERROR_RETRY_DELAYS_MS[1]);
  assert.equal(callTimes.length, 3);
  assert.equal(callTimes[2].at - callTimes[1].at, 120_000);

  // Retry 3: +5min (300s)
  await rt.advanceBy(ERROR_RETRY_DELAYS_MS[2]);
  assert.equal(callTimes.length, 4);
  assert.equal(callTimes[3].at - callTimes[2].at, 300_000);

  // Bounded: no 4th retry even after another 15 minutes
  await rt.advanceBy(15 * 60 * 1000);
  assert.equal(callTimes.length, 4);
  assert.equal(scheduler.getState().retryIndex, 3);

  // Succeeding on next check resets retry counter to 0
  shouldFail = false;
  await scheduler.runCheck("manual-recovery");
  assert.equal(scheduler.getState().retryIndex, 0);

  // Subsequent error starts fresh from +30s again
  shouldFail = true;
  await scheduler.runCheck("later-error");
  const errAt = rt.now();
  await rt.advanceBy(30_000);
  assert.equal(callTimes[callTimes.length - 1].at - errAt, 30_000);

  scheduler.stop();
});

test("4-hour periodic polling deduplicates active prompts via lastPromptedVersion while notifying results persistently", async () => {
  const rt = createFakeRuntime();
  let remoteVersion = "1.6.13";
  const results = [];
  const prompts = [];

  const scheduler = createUpdaterScheduler({
    ...rt,
    checkUpdate: async () => ({
      available: true,
      error: false,
      version: remoteVersion,
      message: `发现新版本 v${remoteVersion}`,
    }),
    onResult: (info) => results.push(info.version),
    onPromptUpdate: (info) => prompts.push(info.version),
  });

  scheduler.start();

  // T+8s initial check discovers v1.6.13 -> prompts once
  await rt.advanceBy(INITIAL_CHECK_DELAY_MS);
  assert.deepEqual(results, ["1.6.13"]);
  assert.deepEqual(prompts, ["1.6.13"]);

  // T+8h periodic poll still sees v1.6.13 -> updates result/badge, does NOT re-prompt
  await rt.advanceBy(PERIODIC_CHECK_INTERVAL_MS);
  assert.equal(results.length, 2);
  assert.deepEqual(prompts, ["1.6.13"]);

  // Next 8h periodic poll sees v1.6.14 -> prompts for the new version
  remoteVersion = "1.6.14";
  await rt.advanceBy(PERIODIC_CHECK_INTERVAL_MS);
  assert.equal(results.length, 3);
  assert.deepEqual(prompts, ["1.6.13", "1.6.14"]);

  scheduler.stop();
});

test("wake-from-sleep wall-clock jump (>5m) triggers +10s re-check and shares 30-minute cooldown with online event", async () => {
  const rt = createFakeRuntime();
  const reasons = [];

  const scheduler = createUpdaterScheduler({
    ...rt,
    checkUpdate: async ({ reason }) => {
      reasons.push({ reason, at: rt.now() });
      return { available: false, error: false, message: "已是最新版本" };
    },
  });

  scheduler.start();
  await rt.advanceBy(INITIAL_CHECK_DELAY_MS);
  assert.equal(reasons.length, 1);
  assert.equal(reasons[0].reason, "initial");

  // Normal 60s heartbeat ticks do NOT trigger wake re-check
  await rt.advanceBy(WAKE_HEARTBEAT_INTERVAL_MS * 2);
  assert.equal(reasons.length, 1);

  // Wall-clock jump of 6 minutes (>5m threshold) schedules wake re-check at +10s
  await rt.jumpWallClock(WAKE_JUMP_THRESHOLD_MS + 60_000);
  const wakeAt = rt.now();
  await rt.advanceBy(WAKE_RECHECK_DELAY_MS - 1);
  assert.equal(reasons.length, 1);
  await rt.advanceBy(1);
  assert.equal(reasons.length, 2);
  assert.equal(reasons[1].reason, "wake");
  assert.equal(reasons[1].at - wakeAt, WAKE_RECHECK_DELAY_MS);

  // Online event 2 minutes later is throttled by the 30-minute reactive cooldown
  await rt.advanceBy(2 * 60 * 1000);
  rt.eventTarget.dispatch("online");
  await rt.advanceBy(ONLINE_RECHECK_DELAY_MS + 1000);
  assert.equal(reasons.length, 2);

  // Another wake jump 10 minutes later is still inside 30-minute cooldown -> throttled
  await rt.jumpWallClock(10 * 60 * 1000);
  await rt.advanceBy(WAKE_RECHECK_DELAY_MS + 1000);
  assert.equal(reasons.length, 2);

  // After 30 minutes have elapsed since wakeAt, online event fires re-check after 5s
  const remaining = REACTIVE_RECHECK_COOLDOWN_MS - (rt.now() - wakeAt) + 1000;
  await rt.advanceBy(Math.max(0, remaining));
  const onlineAt = rt.now();
  rt.eventTarget.dispatch("online");
  await rt.advanceBy(ONLINE_RECHECK_DELAY_MS - 1);
  assert.equal(reasons.length, 2);
  await rt.advanceBy(1);
  assert.equal(reasons.length, 3);
  assert.equal(reasons[2].reason, "online");
  assert.equal(reasons[2].at - onlineAt, ONLINE_RECHECK_DELAY_MS);

  scheduler.stop();
});

test("autostartSilent suppresses modal only for the first 60s after autostart, then clears automatically", async () => {
  const rt = createFakeRuntime();
  const silentChanges = [];
  const prompts = [];
  const results = [];

  const scheduler = createUpdaterScheduler({
    ...rt,
    launchedByAutostart: true,
    onAutostartSilentChange: (silent) => silentChanges.push({ silent, at: rt.now() }),
    checkUpdate: async () => ({
      available: true,
      error: false,
      version: "1.6.13",
      message: "发现新版本 v1.6.13",
    }),
    onResult: (info) => results.push(info),
    onPromptUpdate: (info) => prompts.push(info.version),
  });

  const t0 = rt.now();
  scheduler.start();
  assert.equal(scheduler.isAutostartSilent(), true);

  // T+8s check finds v1.6.13: badge/result updated, popup suppressed during first 60s
  await rt.advanceBy(INITIAL_CHECK_DELAY_MS);
  assert.equal(results.length, 1);
  assert.equal(prompts.length, 0);
  assert.equal(scheduler.getState().lastPromptedVersion, null);

  // At T+59.999s still silent
  await rt.advanceBy(AUTOSTART_SILENT_WINDOW_MS - INITIAL_CHECK_DELAY_MS - 1);
  assert.equal(scheduler.isAutostartSilent(), true);

  // At T+60s autostartSilent expires automatically
  await rt.advanceBy(1);
  assert.equal(scheduler.isAutostartSilent(), false);
  assert.equal(silentChanges.length, 1);
  assert.equal(silentChanges[0].silent, false);
  assert.equal(silentChanges[0].at - t0, AUTOSTART_SILENT_WINDOW_MS);

  // Subsequent check after 60s window gently prompts the user once
  await scheduler.runCheck("after-silent-window");
  assert.deepEqual(prompts, ["1.6.13"]);

  scheduler.stop();
});

test("UpdateInfo.error structured classification and 10-minute available cache TTL helpers", () => {
  // Structured error flag is authoritative — never relies on Chinese substrings
  assert.equal(isUpdateInfoError({ available: false, error: true, message: "any opaque message" }), true);
  assert.equal(isUpdateInfoError({ available: false, error: true, message: "已是最新版本" }), true);
  assert.equal(isUpdateInfoError({ available: false, error: false, message: "已是最新版本" }), false);
  assert.equal(isUpdateInfoError({ available: false, error: false, message: "失败" }), false);
  assert.equal(isUpdateInfoError({ available: true, error: true, version: "1.6.13" }), false);
  assert.equal(isUpdateInfoError(null), false);

  const t0 = 1_700_000_000_000;
  const freshAvailable = { available: true, error: false, version: "1.6.13", checkedAt: t0 };
  assert.equal(isAvailableCacheStale(freshAvailable, t0 + AVAILABLE_CACHE_TTL_MS - 1), false);
  assert.equal(shouldCheckOnMenuClick(freshAvailable, t0 + AVAILABLE_CACHE_TTL_MS - 1), false);

  // At 10 minutes: stale -> clicking menu update row triggers refresh
  assert.equal(isAvailableCacheStale(freshAvailable, t0 + AVAILABLE_CACHE_TTL_MS), true);
  assert.equal(shouldCheckOnMenuClick(freshAvailable, t0 + AVAILABLE_CACHE_TTL_MS), true);

  // Rust snake_case checked_at_ms is also supported
  const fromRust = { available: true, error: false, version: "1.6.13", checked_at_ms: t0 };
  assert.equal(isAvailableCacheStale(fromRust, t0 + 5 * 60 * 1000), false);
  assert.equal(isAvailableCacheStale(fromRust, t0 + 11 * 60 * 1000), true);

  // Installing never re-checks; error or latest always re-checks
  assert.equal(shouldCheckOnMenuClick({ available: true, installing: true, checkedAt: 0 }, t0), false);
  assert.equal(shouldCheckOnMenuClick({ available: false, error: true }, t0), true);
  assert.equal(shouldCheckOnMenuClick({ available: false, error: false }, t0), true);
});

const macRelay = fileURLToPath(new URL("../src-tauri/src/macos-relaunch.sh", import.meta.url));

test("macOS update relay waits out an actual departing process before requesting a bundle launch", {
  skip: process.platform === "win32",
  timeout: 8000,
}, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vibepaw-relay-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // A recording stub stands in for LaunchServices, without launching any app.
  const launcher = join(dir, "fixture launcher");
  await writeFile(launcher, '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o700 });
  const departing = spawn(process.execPath, ["-e", "process.stdin.resume()"], {
    stdio: ["pipe", "ignore", "ignore"],
  });
  t.after(() => departing.stdin.end());
  const retired = once(departing, "close");
  const bundle = "/fixture/VibePaw Test & Space.app";
  const relay = spawn("/bin/sh", [macRelay, String(departing.pid), launcher, bundle]);
  let stdout = "";
  relay.stdout.setEncoding("utf8");
  relay.stdout.on("data", (data) => { stdout += data; });
  const relaunched = once(relay, "close");
  await new Promise(resolve => setTimeout(resolve, 650));
  assert.equal(departing.exitCode, null);
  assert.equal(stdout, "", "the old half-second delay would have launched too early");
  departing.stdin.end();
  await retired;
  const [code] = await relaunched;
  assert.equal(code, 0);
  assert.equal(stdout.trim(), "-n\n" + bundle);
});

test("macOS update relay refuses a PID that could identify a process group", {
  skip: process.platform === "win32",
}, async () => {
  for (const pid of ["", "0", "00", "01", "-1", "41x"]) {
    const relay = spawn("/bin/sh", [macRelay, pid, "/bin/false", "/fixture/never.app"]);
    const [code] = await once(relay, "close");
    assert.equal(code, 64);
  }
});
