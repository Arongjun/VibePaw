// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 轻量、零打扰的 GitHub Star 温和提醒控制器：
 * - 绝不在刚启动、未授权、隐私/密码保护、打字正酣、菜单展开或已有提示时打扰
 * - 优先在用户获得正向体验的「愉悦时刻」（生成战报、应用鼠标指针、敲满 66 键停顿或多次互动后）轻柔浮现
 * - 终身最多展示 2 次：点过 Star 或手动点 × 关闭即永久静默；仅自然淡出时至少冷却 14 天
 */

export const STAR_PROMPT_STORAGE_KEY = "vibepaw.starPrompt.v1";
export const STAR_PROMPT_MAX_SHOWS = 2;
export const STAR_PROMPT_COOLDOWN_MS = 14 * 24 * 3600 * 1000;
export const STAR_PROMPT_TYPING_KEYS = 66;
export const STAR_PROMPT_TYPING_UPTIME_MS = 180_000;
export const STAR_PROMPT_INTERACT_UPTIME_MS = 90_000;
export const STAR_PROMPT_DELIGHT_UPTIME_MS = 30_000;
export const STAR_PROMPT_TYPING_QUIET_MS = 2_500;

function defaultState(nowMs) {
  return {
    status: "pending", // pending | snoozed | starred | dismissed
    shownCount: 0,
    lastShownAt: 0,
    firstSeenAt: nowMs,
  };
}

function normalizeState(raw, nowMs) {
  const base = defaultState(nowMs);
  if (!raw || typeof raw !== "object") return base;
  const status =
    raw.status === "starred" || raw.status === "dismissed" || raw.status === "snoozed"
      ? raw.status
      : "pending";
  const shownCount = Math.max(0, Math.min(STAR_PROMPT_MAX_SHOWS, Math.floor(Number(raw.shownCount) || 0)));
  const lastShownAt = Math.max(0, Number(raw.lastShownAt) || 0);
  const firstSeenAt = Math.max(0, Number(raw.firstSeenAt) || nowMs);
  return { status, shownCount, lastShownAt, firstSeenAt };
}

export function createStarPromptController({ storage = null, now = () => Date.now() } = {}) {
  const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);

  function read() {
    const t = now();
    if (!store) return defaultState(t);
    try {
      const raw = store.getItem(STAR_PROMPT_STORAGE_KEY);
      if (!raw) {
        const init = defaultState(t);
        store.setItem(STAR_PROMPT_STORAGE_KEY, JSON.stringify(init));
        return init;
      }
      return normalizeState(JSON.parse(raw), t);
    } catch {
      return defaultState(t);
    }
  }

  function write(next) {
    if (!store) return;
    try {
      store.setItem(STAR_PROMPT_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  }

  let state = read();

  function isFinished() {
    return state.status === "starred" || state.status === "dismissed" || state.shownCount >= STAR_PROMPT_MAX_SHOWS;
  }

  function canShow(ctx = {}) {
    if (isFinished()) return false;
    if (!ctx.isDesktop || ctx.isObs) return false;
    if (!ctx.permission) return false;
    if (ctx.privacy || ctx.shield || ctx.menuOpen || ctx.peekHidden || ctx.toastVisible || ctx.dragging) {
      return false;
    }

    const t = now();
    if (state.shownCount > 0 && t - state.lastShownAt < STAR_PROMPT_COOLDOWN_MS) {
      return false;
    }

    const uptimeMs = Math.max(0, Number(ctx.uptimeMs) || 0);
    const reason = ctx.reason || "milestone";

    if (reason === "delight") {
      return uptimeMs >= STAR_PROMPT_DELIGHT_UPTIME_MS;
    }

    const idleSinceKeyMs = Number.isFinite(ctx.idleSinceKeyMs) ? ctx.idleSinceKeyMs : Infinity;
    if (idleSinceKeyMs < STAR_PROMPT_TYPING_QUIET_MS) {
      return false;
    }

    const keys = Math.max(0, Number(ctx.keys) || 0);
    const pets = Math.max(0, Number(ctx.pets) || 0);
    const switchedSkin = !!ctx.switchedSkin;

    const hitTypingMilestone = keys >= STAR_PROMPT_TYPING_KEYS && uptimeMs >= STAR_PROMPT_TYPING_UPTIME_MS;
    const hitInteractMilestone = (pets >= 2 || switchedSkin) && uptimeMs >= STAR_PROMPT_INTERACT_UPTIME_MS;
    return hitTypingMilestone || hitInteractMilestone;
  }

  function markShown() {
    const nextCount = Math.min(STAR_PROMPT_MAX_SHOWS, state.shownCount + 1);
    state = {
      ...state,
      shownCount: nextCount,
      lastShownAt: now(),
      status: nextCount >= STAR_PROMPT_MAX_SHOWS ? "dismissed" : "snoozed",
    };
    write(state);
    return { ...state };
  }

  function markStarred() {
    state = {
      ...state,
      status: "starred",
      lastShownAt: state.lastShownAt || now(),
    };
    write(state);
    return { ...state };
  }

  function markDismissed() {
    state = {
      ...state,
      status: "dismissed",
      lastShownAt: state.lastShownAt || now(),
    };
    write(state);
    return { ...state };
  }

  function getState() {
    return { ...state };
  }

  return {
    getState,
    isFinished,
    canShow,
    markShown,
    markStarred,
    markDismissed,
  };
}
