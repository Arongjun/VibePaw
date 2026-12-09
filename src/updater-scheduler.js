// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Pure, dependency-injectable auto-update scheduler & state helpers.
 *
 * Responsibilities:
 * - T+8s silent initial check after startup
 * - Bounded exponential backoff on errors (+30s -> +2min -> +5min), resetting on success
 * - 4-hour periodic background poll with `lastPromptedVersion` modal/toast deduplication
 * - Sleep-wake wall-clock jump detection (60s heartbeat, jump > 5min -> +10s check)
 * - Network `online` recovery re-check (+5s), sharing a 30-minute reactive cooldown
 * - Scoped 60-second `autostartSilent` window so autostart users still receive later notices
 * - Structured `UpdateInfo.error` detection and 10-minute `available` cache TTL checks
 */

export const INITIAL_CHECK_DELAY_MS = 8_000;
export const ERROR_RETRY_DELAYS_MS = Object.freeze([30_000, 120_000, 300_000]);
export const PERIODIC_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
export const WAKE_HEARTBEAT_INTERVAL_MS = 60_000;
export const WAKE_JUMP_THRESHOLD_MS = 5 * 60 * 1000;
export const WAKE_RECHECK_DELAY_MS = 10_000;
export const ONLINE_RECHECK_DELAY_MS = 5_000;
export const REACTIVE_RECHECK_COOLDOWN_MS = 30 * 60 * 1000;
export const AUTOSTART_SILENT_WINDOW_MS = 60_000;
export const AVAILABLE_CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * Determine whether an UpdateInfo payload represents a structured check error.
 * Relies directly on the backend's boolean `error` field rather than matching substrings.
 */
export function isUpdateInfoError(info) {
  if (!info || typeof info !== "object") return false;
  if (info.available) return false;
  return info.error === true;
}

/**
 * Extract the timestamp (epoch ms) when an UpdateInfo was checked.
 */
export function getUpdateCheckedAtMs(info) {
  if (!info || typeof info !== "object") return null;
  if (typeof info.checkedAt === "number" && Number.isFinite(info.checkedAt)) {
    return info.checkedAt;
  }
  if (typeof info.checked_at_ms === "number" && Number.isFinite(info.checked_at_ms)) {
    return info.checked_at_ms;
  }
  return null;
}

/**
 * Return true when a cached `available: true` result is older than the TTL (default 10 minutes)
 * and should be re-verified so the user never stays stuck on an intermediate release.
 */
export function isAvailableCacheStale(info, nowMs = Date.now(), ttlMs = AVAILABLE_CACHE_TTL_MS) {
  if (!info || typeof info !== "object" || !info.available) return false;
  const checkedAt = getUpdateCheckedAtMs(info);
  if (checkedAt === null) return true;
  return nowMs - checkedAt >= ttlMs;
}

/**
 * Determine whether clicking the menu update entry should trigger a fresh remote check.
 */
export function shouldCheckOnMenuClick(info, nowMs = Date.now(), ttlMs = AVAILABLE_CACHE_TTL_MS) {
  if (info?.installing) return false;
  if (!info?.available) return true;
  return isAvailableCacheStale(info, nowMs, ttlMs);
}

/**
 * Create a testable auto-update scheduler with injectable clock, timers, and event target.
 */
export function createUpdaterScheduler({
  checkUpdate,
  onResult = null,
  onPromptUpdate = null,
  onAutostartSilentChange = null,
  launchedByAutostart = false,
  now = () => Date.now(),
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (id) => clearTimeout(id),
  setIntervalFn = (fn, ms) => setInterval(fn, ms),
  clearIntervalFn = (id) => clearInterval(id),
  eventTarget = typeof window !== "undefined" ? window : null,
  initialDelayMs = INITIAL_CHECK_DELAY_MS,
  errorRetryDelaysMs = ERROR_RETRY_DELAYS_MS,
  periodicIntervalMs = PERIODIC_CHECK_INTERVAL_MS,
  wakeHeartbeatMs = WAKE_HEARTBEAT_INTERVAL_MS,
  wakeJumpThresholdMs = WAKE_JUMP_THRESHOLD_MS,
  wakeRecheckDelayMs = WAKE_RECHECK_DELAY_MS,
  onlineRecheckDelayMs = ONLINE_RECHECK_DELAY_MS,
  reactiveCooldownMs = REACTIVE_RECHECK_COOLDOWN_MS,
  autostartSilentWindowMs = AUTOSTART_SILENT_WINDOW_MS,
} = {}) {
  if (typeof checkUpdate !== "function") {
    throw new TypeError("createUpdaterScheduler requires a checkUpdate function");
  }

  let started = false;
  let stopped = false;
  let checking = false;
  let retryIndex = 0;
  let lastPromptedVersion = null;
  let lastReactiveAt = -Infinity;
  let lastTickAt = now();
  let autostartSilent = !!launchedByAutostart;

  let initialTimer = null;
  let retryTimer = null;
  let periodicTimer = null;
  let heartbeatTimer = null;
  let reactiveTimer = null;
  let autostartTimer = null;

  function clearTimer(id) {
    if (id !== null && id !== undefined) {
      clearTimeoutFn(id);
    }
    return null;
  }

  function clearIntervalTimer(id) {
    if (id !== null && id !== undefined) {
      clearIntervalFn(id);
    }
    return null;
  }

  function setAutostartSilent(next) {
    const normalized = !!next;
    if (autostartSilent === normalized) return;
    autostartSilent = normalized;
    if (typeof onAutostartSilentChange === "function") {
      onAutostartSilentChange(autostartSilent);
    }
  }

  function clearAutostartSilent() {
    autostartTimer = clearTimer(autostartTimer);
    setAutostartSilent(false);
  }

  function scheduleErrorRetry() {
    if (stopped) return;
    if (retryIndex >= errorRetryDelaysMs.length) return;
    const delay = errorRetryDelaysMs[retryIndex];
    retryIndex += 1;
    retryTimer = clearTimer(retryTimer);
    retryTimer = setTimeoutFn(() => {
      retryTimer = null;
      void runCheck(`retry-${retryIndex}`);
    }, delay);
  }

  function handleNormalizedResult(info, reason) {
    if (isUpdateInfoError(info)) {
      scheduleErrorRetry();
      return;
    }

    // Successful check (either newer version available or confirmed up-to-date) resets retry state.
    retryIndex = 0;
    retryTimer = clearTimer(retryTimer);

    if (info?.available && info.version) {
      if (!autostartSilent && info.version !== lastPromptedVersion) {
        lastPromptedVersion = info.version;
        if (typeof onPromptUpdate === "function") {
          Promise.resolve(onPromptUpdate(info, { reason })).catch(() => {});
        }
      }
    }
  }

  async function runCheck(reason = "scheduled") {
    if (stopped || checking) return null;
    checking = true;
    let info;
    try {
      const res = await checkUpdate({ reason });
      info =
        res && typeof res === "object"
          ? {
              ...res,
              error: isUpdateInfoError(res),
              checkedAt: getUpdateCheckedAtMs(res) ?? now(),
            }
          : {
              available: false,
              error: true,
              message: "检查更新失败，请检查网络或代理后重试",
              checkedAt: now(),
            };
    } catch (err) {
      info = {
        available: false,
        error: true,
        message: String(err?.message || err || "检查更新失败，请检查网络或代理后重试"),
        checkedAt: now(),
      };
    } finally {
      checking = false;
    }

    if (stopped) return info;
    if (typeof onResult === "function") {
      onResult(info, { reason });
    }
    handleNormalizedResult(info, reason);
    return info;
  }

  function scheduleReactiveRecheck(reason, delayMs) {
    if (stopped) return false;
    const currentNow = now();
    if (currentNow - lastReactiveAt < reactiveCooldownMs) {
      return false;
    }
    lastReactiveAt = currentNow;
    // Cancel pending error retry so reactive reconnect/wake drives the next check cleanly.
    retryTimer = clearTimer(retryTimer);
    reactiveTimer = clearTimer(reactiveTimer);
    reactiveTimer = setTimeoutFn(() => {
      reactiveTimer = null;
      void runCheck(reason);
    }, delayMs);
    return true;
  }

  function onOnline() {
    scheduleReactiveRecheck("online", onlineRecheckDelayMs);
  }

  function onHeartbeatTick() {
    if (stopped) return;
    const currentNow = now();
    const jump = currentNow - lastTickAt;
    lastTickAt = currentNow;
    if (jump > wakeJumpThresholdMs) {
      scheduleReactiveRecheck("wake", wakeRecheckDelayMs);
    }
  }

  function start() {
    if (started || stopped) return;
    started = true;
    lastTickAt = now();

    if (autostartSilent && autostartSilentWindowMs > 0) {
      autostartTimer = setTimeoutFn(() => {
        autostartTimer = null;
        setAutostartSilent(false);
      }, autostartSilentWindowMs);
    }

    initialTimer = setTimeoutFn(() => {
      initialTimer = null;
      void runCheck("initial");
    }, initialDelayMs);

    periodicTimer = setIntervalFn(() => {
      void runCheck("periodic");
    }, periodicIntervalMs);

    heartbeatTimer = setIntervalFn(onHeartbeatTick, wakeHeartbeatMs);

    if (eventTarget && typeof eventTarget.addEventListener === "function") {
      eventTarget.addEventListener("online", onOnline);
    }
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    initialTimer = clearTimer(initialTimer);
    retryTimer = clearTimer(retryTimer);
    reactiveTimer = clearTimer(reactiveTimer);
    autostartTimer = clearTimer(autostartTimer);
    periodicTimer = clearIntervalTimer(periodicTimer);
    heartbeatTimer = clearIntervalTimer(heartbeatTimer);
    if (eventTarget && typeof eventTarget.removeEventListener === "function") {
      eventTarget.removeEventListener("online", onOnline);
    }
  }

  function notifyExternalResult(info) {
    if (!info || typeof info !== "object") return;
    if (!isUpdateInfoError(info)) {
      retryIndex = 0;
      retryTimer = clearTimer(retryTimer);
      if (info.available && info.version) {
        lastPromptedVersion = info.version;
      }
    }
  }

  return {
    start,
    stop,
    runCheck,
    clearAutostartSilent,
    isAutostartSilent: () => autostartSilent,
    markPromptedVersion: (version) => {
      lastPromptedVersion = version || null;
    },
    notifyExternalResult,
    getState: () => ({
      started,
      stopped,
      checking,
      retryIndex,
      lastPromptedVersion,
      lastReactiveAt,
      autostartSilent,
    }),
  };
}
