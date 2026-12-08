// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 跨平台开机自启动前端状态控制器与中英文国际化文案。
 *
 * - 始终以系统真实状态 `get_autostart_state` 为准，绝不缓存假开关；
 * - 支持中英文自动适配（`zh` / `en`）；
 * - 当开启被路径安全校验拦截（macOS DMG / AppTranslocation / Windows Temp）或系统拒绝时，
 *   自动回退为真实关闭态并给出清晰的友好提示。
 */

export const AUTOSTART_COPY = Object.freeze({
  zh: Object.freeze({
    label: "开机自启动",
    trayLabel: "开机自启动",
    tooltipEnabled: "已开启开机自启动（登录后静默出现在桌角，不弹窗打扰）",
    tooltipDisabled: "开启后登录系统时自动在桌角静默启动 VibePaw",
    tooltipUnsupported: "仅桌面版支持开机自启动",
    enabledToast: "已开启开机自启动（下次登录将静默启动）",
    disabledToast: "已关闭开机自启动",
    desktopOnlyError: "仅桌面版支持开机自启动",
    genericError: "切换开机自启动失败，请检查系统登录项设置后重试",
    blockMessages: Object.freeze({
      dmg_volume: "请先将 VibePaw 拖入「应用程序」文件夹后再开启开机自启动",
      app_translocation:
        "当前正从临时安全隔离路径运行，请先将 VibePaw 拖入「应用程序」文件夹并重新打开后再开启开机自启动",
      temp_directory:
        "当前正从系统临时目录运行，请先将 VibePaw 安装或移动到固定目录后再开启开机自启动",
      invalid_path: "无法识别当前应用安装路径，请重新安装 VibePaw 后再试",
    }),
  }),
  en: Object.freeze({
    label: "Launch at Login",
    trayLabel: "Launch at Login",
    tooltipEnabled: "Launch at Login is enabled (starts silently in the corner without popups)",
    tooltipDisabled: "Start VibePaw silently in the desktop corner when you log in",
    tooltipUnsupported: "Launch at Login is only available in the desktop app",
    enabledToast: "Launch at Login enabled (starts silently on next login)",
    disabledToast: "Launch at Login disabled",
    desktopOnlyError: "Launch at Login is only available in the desktop app",
    genericError: "Failed to update Launch at Login. Please check system login items and try again",
    blockMessages: Object.freeze({
      dmg_volume: "Please drag VibePaw into the Applications folder before enabling Launch at Login",
      app_translocation:
        "VibePaw is running from a temporary Gatekeeper translocation path. Move it to Applications and relaunch first",
      temp_directory:
        "VibePaw is running from a temporary directory. Please install or move it to a permanent folder first",
      invalid_path:
        "Unable to determine the current VibePaw executable path. Please reinstall and try again",
    }),
  }),
});

export function resolveAutostartLocale(source = null) {
  let raw = "";
  if (typeof source === "string") {
    raw = source;
  } else if (source && typeof source === "object") {
    raw = source.language || (Array.isArray(source.languages) ? source.languages[0] : "") || "";
  } else if (typeof navigator !== "undefined") {
    raw =
      navigator.language ||
      (Array.isArray(navigator.languages) ? navigator.languages[0] : "") ||
      "";
  }
  const norm = String(raw || "").trim().toLowerCase();
  if (norm === "en" || norm.startsWith("en-") || norm.startsWith("en_")) {
    return "en";
  }
  return "zh";
}

export function getAutostartCopy(locale = "zh") {
  return locale === "en" ? AUTOSTART_COPY.en : AUTOSTART_COPY.zh;
}

export function normalizeAutostartState(raw, fallbackSupported = true) {
  if (!raw || typeof raw !== "object") {
    const supported = !!fallbackSupported;
    return {
      supported,
      enabled: false,
      launchedByAutostart: false,
      canEnable: supported,
      blockReason: null,
      blockMessage: null,
      blockMessageEn: null,
    };
  }
  const supported = raw.supported === true;
  const blockReason =
    typeof raw.blockReason === "string" && raw.blockReason.trim() ? raw.blockReason.trim() : null;
  const canEnable = supported && raw.canEnable !== false && !blockReason;
  return {
    supported,
    enabled: supported && raw.enabled === true,
    launchedByAutostart: raw.launchedByAutostart === true,
    canEnable,
    blockReason,
    blockMessage:
      typeof raw.blockMessage === "string" && raw.blockMessage.trim() ? raw.blockMessage.trim() : null,
    blockMessageEn:
      typeof raw.blockMessageEn === "string" && raw.blockMessageEn.trim()
        ? raw.blockMessageEn.trim()
        : null,
  };
}

export function formatAutostartBlockReason(state, locale = "zh") {
  if (!state || state.canEnable) return "";
  const copy = getAutostartCopy(locale);
  if (!state.supported) return copy.tooltipUnsupported;
  if (state.blockReason && copy.blockMessages[state.blockReason]) {
    return copy.blockMessages[state.blockReason];
  }
  if (locale === "en" && state.blockMessageEn) return state.blockMessageEn;
  if (locale !== "en" && state.blockMessage) return state.blockMessage;
  return state.blockMessage || state.blockMessageEn || copy.genericError;
}

export function formatAutostartError(err, locale = "zh") {
  const copy = getAutostartCopy(locale);
  if (!err) return copy.genericError;
  if (typeof err === "string") {
    const trimmed = err.trim();
    return trimmed || copy.genericError;
  }
  const code = typeof err.code === "string" ? err.code.trim() : "";
  if (code && copy.blockMessages[code]) {
    return copy.blockMessages[code];
  }
  if (locale === "en") {
    if (typeof err.messageEn === "string" && err.messageEn.trim()) return err.messageEn.trim();
    if (typeof err.message === "string" && err.message.trim()) return err.message.trim();
  } else {
    if (typeof err.message === "string" && err.message.trim()) return err.message.trim();
    if (typeof err.messageEn === "string" && err.messageEn.trim()) return err.messageEn.trim();
  }
  if (err.state && !err.state.canEnable) {
    return formatAutostartBlockReason(normalizeAutostartState(err.state, true), locale);
  }
  return copy.genericError;
}

const BLOCK_CODES = new Set(["dmg_volume", "app_translocation", "temp_directory", "invalid_path"]);

export function createAutostartController({
  invoke = async () => null,
  isDesktop = true,
  locale = resolveAutostartLocale(),
  onChange = null,
  onFeedback = null,
} = {}) {
  const loc = locale === "en" ? "en" : "zh";
  const copy = getAutostartCopy(loc);
  let state = normalizeAutostartState(null, !!isDesktop);
  let busy = false;
  let notice = null;
  let refreshInFlight = null;

  function snapshot() {
    return {
      ...state,
      busy,
      notice: notice ? { ...notice } : null,
      locale: loc,
    };
  }

  function emitChange() {
    if (typeof onChange === "function") onChange(snapshot());
  }

  function emitFeedback(fb) {
    if (typeof onFeedback === "function" && fb) onFeedback({ ...fb });
  }

  async function refresh() {
    if (!isDesktop) {
      state = normalizeAutostartState({ supported: false, enabled: false, canEnable: false }, false);
      emitChange();
      return snapshot();
    }
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = (async () => {
      try {
        const raw = await invoke("get_autostart_state");
        if (raw && typeof raw === "object") {
          state = normalizeAutostartState(raw, true);
          if (state.canEnable && notice?.kind === "warn") {
            notice = null;
          }
        }
      } catch {
        // 保持上一次已知真实状态，绝不伪造开启态
      } finally {
        refreshInFlight = null;
        emitChange();
      }
      return snapshot();
    })();
    return refreshInFlight;
  }

  function applyExternalState(raw) {
    if (!raw || typeof raw !== "object") return snapshot();
    state = normalizeAutostartState(raw, !!isDesktop);
    if (state.enabled && notice) {
      notice = null;
    }
    emitChange();
    return snapshot();
  }

  function applyExternalError(err) {
    if (err && typeof err === "object" && err.state) {
      state = normalizeAutostartState(err.state, !!isDesktop);
    } else {
      state = { ...state, enabled: false };
    }
    const text = formatAutostartError(err, loc);
    const kind = BLOCK_CODES.has(err?.code) ? "warn" : "error";
    notice = { kind, text };
    emitChange();
    emitFeedback(notice);
    return snapshot();
  }

  function clearNotice() {
    if (!notice) return;
    notice = null;
    emitChange();
  }

  async function setEnabled(nextEnabled) {
    const target = !!nextEnabled;
    if (busy) {
      return { ok: false, busy: true, rolledBack: false, state: snapshot() };
    }
    if (!isDesktop) {
      state = normalizeAutostartState({ supported: false, enabled: false, canEnable: false }, false);
      notice = { kind: "warn", text: copy.desktopOnlyError };
      emitChange();
      emitFeedback(notice);
      return { ok: false, rolledBack: true, message: copy.desktopOnlyError, state: snapshot() };
    }

    const prevEnabled = state.enabled;
    busy = true;
    emitChange();

    try {
      const raw = await invoke("set_autostart_enabled", { enabled: target });
      state = normalizeAutostartState(raw, true);
      notice = null;
      const fb = {
        kind: "success",
        text: state.enabled ? copy.enabledToast : copy.disabledToast,
      };
      busy = false;
      emitChange();
      emitFeedback(fb);
      return { ok: true, rolledBack: false, message: fb.text, state: snapshot() };
    } catch (err) {
      if (err && typeof err === "object" && err.state) {
        state = normalizeAutostartState(err.state, true);
      } else {
        let refreshed = null;
        try {
          refreshed = await invoke("get_autostart_state");
        } catch {}
        if (refreshed && typeof refreshed === "object") {
          state = normalizeAutostartState(refreshed, true);
        } else {
          state = { ...state, enabled: target ? false : prevEnabled };
        }
      }
      const message = formatAutostartError(err, loc);
      const kind = BLOCK_CODES.has(err?.code) ? "warn" : "error";
      notice = { kind, text: message };
      busy = false;
      emitChange();
      emitFeedback(notice);
      return { ok: false, rolledBack: true, message, state: snapshot() };
    }
  }

  async function toggle() {
    return setEnabled(!state.enabled);
  }

  return {
    locale: loc,
    copy,
    getState: snapshot,
    refresh,
    setEnabled,
    toggle,
    applyExternalState,
    applyExternalError,
    clearNotice,
  };
}

export function applyAutostartDOM({ btnEl, labelEl, noticeEl, state, locale = null } = {}) {
  if (!state) return;
  const loc = locale || state.locale || resolveAutostartLocale();
  const copy = getAutostartCopy(loc);

  if (labelEl) {
    labelEl.textContent = copy.label;
  }
  if (btnEl) {
    const enabled = !!state.enabled;
    const blocked = !state.supported || !state.canEnable;
    btnEl.classList.toggle("on", enabled);
    btnEl.classList.toggle("is-busy", !!state.busy);
    btnEl.classList.toggle("is-blocked", blocked);
    btnEl.setAttribute("aria-checked", String(enabled));
    btnEl.setAttribute("aria-busy", String(!!state.busy));
    btnEl.title = !state.supported
      ? copy.tooltipUnsupported
      : !state.canEnable
        ? formatAutostartBlockReason(state, loc)
        : enabled
          ? copy.tooltipEnabled
          : copy.tooltipDisabled;
  }
  if (noticeEl) {
    const text = state.notice?.text || "";
    const kind = state.notice?.kind || "warn";
    if (text) {
      noticeEl.textContent = text;
      noticeEl.className = `autostart-notice is-${kind}`;
      noticeEl.hidden = false;
    } else {
      noticeEl.textContent = "";
      noticeEl.className = "autostart-notice";
      noticeEl.hidden = true;
    }
  }
}
