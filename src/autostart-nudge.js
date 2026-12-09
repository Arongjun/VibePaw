// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 轻量、零打扰的开机自启动温和提醒策略模块：
 * 1. 菜单内单行上下文提示（shouldShowMenuAutostartNudge）：
 *    仅在开机自启未开启且用户未主动关闭（dismissed !== true）时显示；
 *    用户一键开启或点 × 关闭后即永久隐藏，菜单保持极致紧凑。
 * 2. 桌宠头顶适时暖心气泡（shouldTriggerAutostartBubble）：
 *    绝不打扰刚装好软件的新用户（至少第 2 次启动满 60 秒，或首次使用满 20 分钟）；
 *    绝不在密码隐私护盾、权限引导/升级弹窗、贴边躲藏、鼠标穿透、菜单展开或打字正酣时弹出；
 *    单次运行最多提示 1 次；点「不再提醒」永久静默，忽略/「下次再说」自动静默 7 天。
 */

export const AUTOSTART_NUDGE_STORAGE_KEY = "vibepaw_autostart_nudge_v1";
export const AUTOSTART_NUDGE_SNOOZE_MS = 7 * 24 * 3600 * 1000;
export const AUTOSTART_NUDGE_SECOND_LAUNCH_UPTIME_MS = 60_000;
export const AUTOSTART_NUDGE_FIRST_LAUNCH_UPTIME_MS = 20 * 60_000;
export const AUTOSTART_NUDGE_TYPING_QUIET_MS = 2_500;

export function defaultAutostartNudgePrefs() {
  return {
    launchCount: 0,
    dismissed: false,
    snoozedUntil: 0,
  };
}

export function normalizeAutostartNudgePrefs(raw) {
  if (!raw || typeof raw !== "object") return defaultAutostartNudgePrefs();
  const launchCount = Math.max(0, Math.floor(Number(raw.launchCount) || 0));
  const dismissed = raw.dismissed === true;
  const snoozedUntil = Math.max(0, Number(raw.snoozedUntil) || 0);
  return { launchCount, dismissed, snoozedUntil };
}

export function loadAutostartNudgePrefs(
  storage = typeof localStorage !== "undefined" ? localStorage : null,
) {
  if (!storage) return defaultAutostartNudgePrefs();
  try {
    const raw = storage.getItem(AUTOSTART_NUDGE_STORAGE_KEY);
    if (!raw) return defaultAutostartNudgePrefs();
    return normalizeAutostartNudgePrefs(JSON.parse(raw));
  } catch {
    return defaultAutostartNudgePrefs();
  }
}

export function saveAutostartNudgePrefs(
  prefs,
  storage = typeof localStorage !== "undefined" ? localStorage : null,
) {
  const normalized = normalizeAutostartNudgePrefs(prefs);
  if (!storage) return normalized;
  try {
    storage.setItem(AUTOSTART_NUDGE_STORAGE_KEY, JSON.stringify(normalized));
  } catch {}
  return normalized;
}

/**
 * 菜单内极简 1 行开机自启提示条展示条件：
 * 仅在 autostartEnabled === false 且 dismissed !== true（且桌面端支持）时返回 true。
 */
export function shouldShowMenuAutostartNudge(state) {
  if (!state || typeof state !== "object") return false;
  if (state.supported === false) return false;
  if (state.autostartEnabled !== false) return false;
  if (state.dismissed === true) return false;
  return true;
}

/**
 * 桌宠头顶暖心自启气泡触发条件（严格遵循「适当适时、零打扰」原则）。
 */
export function shouldTriggerAutostartBubble(state, nowMs = Date.now()) {
  if (!state || typeof state !== "object") return false;
  if (state.supported === false) return false;
  if (state.autostartEnabled !== false) return false;
  if (state.dismissed === true) return false;
  if (state.shownInSession === true) return false;

  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const snoozedUntil = Math.max(0, Number(state.snoozedUntil) || 0);
  if (snoozedUntil > now) return false;

  // 安全时机守卫：绝不在隐私护盾、弹窗、贴边躲藏、鼠标穿透、菜单展开、拖拽或 OBS 推流时打扰
  if (
    state.passwordShield === true ||
    state.permissionModalOpen === true ||
    state.permission === false ||
    state.updaterModalOpen === true ||
    state.peekHidden === true ||
    state.clickThrough === true ||
    state.menuOpen === true ||
    state.dragging === true ||
    state.isObs === true ||
    state.busyUi === true
  ) {
    return false;
  }

  // 若调用方提供最近打字间隔，等待短暂停顿再温和浮现
  if (Number.isFinite(state.idleSinceKeyMs) && state.idleSinceKeyMs < AUTOSTART_NUDGE_TYPING_QUIET_MS) {
    return false;
  }

  // 熟悉度门槛：至少第 2 次启动满 60 秒，或单次陪伴满 20 分钟
  const launchCount = Math.max(0, Math.floor(Number(state.launchCount) || 0));
  const sessionUptimeMs = Math.max(0, Number(state.sessionUptimeMs) || 0);
  const settledOnReturn = launchCount >= 2 && sessionUptimeMs >= AUTOSTART_NUDGE_SECOND_LAUNCH_UPTIME_MS;
  const settledLongSession = sessionUptimeMs >= AUTOSTART_NUDGE_FIRST_LAUNCH_UPTIME_MS;
  return settledOnReturn || settledLongSession;
}

/**
 * 持久化 + 会话态控制器（供主窗口 app.js 与弹出菜单 pet-menu.js 共用）。
 */
export function createAutostartNudgeController({
  storage = typeof localStorage !== "undefined" ? localStorage : null,
  now = () => Date.now(),
} = {}) {
  let prefs = loadAutostartNudgePrefs(storage);
  let shownInSession = false;

  function snapshot() {
    return {
      ...prefs,
      shownInSession,
    };
  }

  function reload() {
    prefs = loadAutostartNudgePrefs(storage);
    return snapshot();
  }

  function recordLaunch() {
    prefs = loadAutostartNudgePrefs(storage);
    prefs = saveAutostartNudgePrefs(
      {
        ...prefs,
        launchCount: prefs.launchCount + 1,
      },
      storage,
    );
    return snapshot();
  }

  function markDismissed() {
    prefs = loadAutostartNudgePrefs(storage);
    prefs = saveAutostartNudgePrefs(
      {
        ...prefs,
        dismissed: true,
      },
      storage,
    );
    return snapshot();
  }

  function snooze(nowMs = now()) {
    const t = Number.isFinite(nowMs) ? nowMs : Date.now();
    prefs = loadAutostartNudgePrefs(storage);
    prefs = saveAutostartNudgePrefs(
      {
        ...prefs,
        snoozedUntil: t + AUTOSTART_NUDGE_SNOOZE_MS,
      },
      storage,
    );
    return snapshot();
  }

  function markShownInSession() {
    shownInSession = true;
    return snapshot();
  }

  return {
    getState: snapshot,
    reload,
    recordLaunch,
    markDismissed,
    snooze,
    markShownInSession,
  };
}
