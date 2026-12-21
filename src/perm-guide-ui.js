// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * macOS「输入监控」权限引导卡片的状态映射、双语（ZH/EN）文案与可见性驱动轮询控制器。
 *
 * - 零空闲 CPU 浪费：仅在引导卡片可见且尚未获得权限时按 ~800ms 轮询；隐藏或授权完成后立即暂停；
 * - 区分首次安装 / 升级后失效重授权 / 已授权自动重启或实时恢复三种核心态；
 * - 真实反映 Rust 侧 `cleanedStaleEntry` 清理结果，失败时给出平滑兜底提示。
 */

export const PERM_POLL_INTERVAL_MS = 800;
export const PERM_AUTO_RELAUNCH_MS = 900;
export const PERM_LIVE_CLOSE_MS = 1100;

export function resolvePermGuideLocale(source = null) {
  let raw = "";
  if (typeof source === "string") {
    raw = source;
  } else if (source && typeof source === "object") {
    raw = source.language || (Array.isArray(source.languages) ? source.languages[0] : "") || "";
  } else if (typeof navigator !== "undefined") {
    raw = navigator.language || (Array.isArray(navigator.languages) ? navigator.languages[0] : "") || "";
  }
  return String(raw).toLowerCase().startsWith("en") ? "en" : "zh";
}

function sanitizeVersionTag(ver) {
  if (typeof ver !== "string") return "";
  const trimmed = ver.trim().replace(/^v/i, "");
  return /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(trimmed) ? trimmed : "";
}

/**
 * 将后端 `InputMonitoringStatus` 与本地 UI 交互状态归一化为纯数据视图模型。
 *
 * @param {object} status
 * @param {object} [uiState]
 * @param {"zh"|"en"} [locale]
 */
export function derivePermGuideViewModel(status = {}, uiState = {}, locale = "zh") {
  const lang = locale === "en" ? "en" : "zh";
  const trusted = Boolean(status?.trusted);
  const needsRelaunch = Boolean(status?.needsRelaunch);
  const isPostUpdate = Boolean(status?.isPostUpdate);
  const cleanedStaleEntry = Boolean(status?.cleanedStaleEntry);
  const cleanupAttempted = Boolean(status?.cleanupAttempted);
  const prevVer = sanitizeVersionTag(status?.previousAuthorizedVersion);
  const curVer = sanitizeVersionTag(status?.currentVersion);

  const openedSettings = Boolean(uiState?.openedSettings);
  const relaunching = Boolean(uiState?.relaunching);
  const finderOpened = Boolean(uiState?.finderOpened);

  if (trusted) {
    if (needsRelaunch) {
      return {
        mode: "granted_relaunch",
        shouldPoll: false,
        title: lang === "en" ? "Input Monitoring Enabled!" : "输入监控权限已开启！",
        badge: {
          tone: "sage",
          text: lang === "en" ? "✓ Permission verified" : "✓ 权限已生效",
        },
        showDiagram: false,
        diagram: null,
        steps: [],
        grantedPanel: {
          headline:
            lang === "en"
              ? "✓ Input Monitoring detected!"
              : "✓ 已检测到输入监控权限！",
          subtext: relaunching
            ? lang === "en"
              ? "Relaunching VibePaw…"
              : "正在重启 VibePaw…"
            : lang === "en"
              ? "Auto-relaunching to activate…"
              : "正在自动重启生效…",
          detail:
            lang === "en"
              ? "macOS requires a quick relaunch once after granting Input Monitoring."
              : "macOS 授权后需快速重启一次激活键盘监听，马上回来 ✨",
          progressActive: true,
        },
        hint: {
          tone: "sage",
          text:
            lang === "en"
              ? "No manual restart needed — completing automatically."
              : "无需手动退出重开，即将自动完成恢复。",
          pulsing: true,
        },
        primaryBtn: {
          text: relaunching
            ? lang === "en"
              ? "Relaunching…"
              : "正在重启…"
            : lang === "en"
              ? "Relaunch Now"
              : "立即重启生效",
          action: "relaunch",
          tone: "sage",
          disabled: relaunching,
        },
        secondaryBtn: null,
      };
    }

    return {
      mode: "granted_live",
      shouldPoll: false,
      title: lang === "en" ? "Input Monitoring Active!" : "输入监控权限已生效！",
      badge: {
        tone: "sage",
        text: lang === "en" ? "✓ Live restored · no restart needed" : "✓ 无需重启 · 实时恢复",
      },
      showDiagram: false,
      diagram: null,
      steps: [],
      grantedPanel: {
        headline:
          lang === "en"
            ? "✓ Input Monitoring detected!"
            : "✓ 已检测到输入监控权限！",
        subtext:
          lang === "en"
            ? "Keyboard listener restored live — ready to type along ✨"
            : "键盘监听已实时恢复，现在可以跟着打字啦 ✨",
        detail:
          lang === "en"
            ? "This guide will close automatically in a moment."
            : "本窗口将在片刻后自动收起。",
        progressActive: false,
      },
      hint: {
        tone: "sage",
        text: lang === "en" ? "All set — happy coding!" : "一切就绪，祝你敲代码愉快！",
        pulsing: false,
      },
      primaryBtn: {
        text: lang === "en" ? "Done" : "太棒了",
        action: "close",
        tone: "sage",
        disabled: false,
      },
      secondaryBtn: null,
    };
  }

  const cleanupFailed = cleanupAttempted && !cleanedStaleEntry;

  if (isPostUpdate) {
    const versionNote =
      prevVer && curVer
        ? lang === "en"
          ? `Updated v${prevVer} → v${curVer} · Click below to clean & authorize`
          : `检测到版本升级（v${prevVer} → v${curVer}）· 点下方一键清理旧记录`
        : lang === "en"
          ? "Version updated · Click below to clean old record & authorize"
          : "检测到版本升级 · 点下方一键清理旧记录";

    return {
      mode: "post_update",
      shouldPoll: true,
      title:
        lang === "en"
          ? "Re-enable Input Monitoring after update"
          : "升级后需重新开启「输入监控」",
      badge: cleanedStaleEntry
        ? {
            tone: "sage",
            text:
              lang === "en"
                ? '✓ Stale record auto-cleared — no manual "−" delete needed'
                : "✓ 已自动清理旧版失效记录，无需手动点 − 删除",
          }
        : {
            tone: "warm",
            text: versionNote,
          },
      showDiagram: true,
      diagram: {
        leftSub:
          cleanedStaleEntry
            ? lang === "en"
              ? "Old record cleared"
              : "已清理旧记录"
            : lang === "en"
              ? "Clean & request"
              : "一键清旧授权",
        arrowText: lang === "en" ? "Toggle ON" : "打开开关",
        rightTitle: lang === "en" ? "Input Monitoring" : "输入监控",
        rightSub: lang === "en" ? "Auto-relaunch" : "自动重启生效",
      },
      steps:
        lang === "en"
          ? [
              cleanedStaleEntry
                ? [
                    { text: "Old record cleared! In " },
                    { strong: "Input Monitoring" },
                    { text: ", find VibePaw (or click " },
                    { strong: openedSettings ? "Open Settings Again" : "Open Settings & Enable" },
                    { text: ")." },
                  ]
                : [
                    { text: "After updating, click " },
                    { strong: "Clean & Authorize" },
                    { text: ' below to clear the old record and open Input Monitoring — no manual "−" delete needed.' },
                  ],
              [
                { text: "Switch " },
                { strong: "VibePaw" },
                { text: ' ON (if missing, click ' },
                { strong: '"+"' },
                { text: " at bottom-left → Applications → VibePaw) — activates automatically!" },
              ],
            ]
          : [
              cleanedStaleEntry
                ? [
                    { text: "旧版失效记录已清理；在" },
                    { strong: "「输入监控」" },
                    { text: "列表中找到 VibePaw 即可（未弹出可点下方再次打开）。" },
                  ]
                : [
                    { text: "升级后点下方" },
                    { strong: "「一键清理并去授权」" },
                    { text: "一键清理旧记录并重新登记，无需手动点 − 删除。" },
                  ],
              [
                { text: "打开 " },
                { strong: "VibePaw" },
                { text: " 右侧开关（若未出现，点列表左下角" },
                { strong: "「+」" },
                { text: "→ 应用程序 → 选 VibePaw）→ 自动生效！" },
              ],
            ],
      hint: cleanupFailed
        ? {
            tone: "amber",
            text:
              lang === "en"
                ? 'Could not auto-clear the old record. Select any old VibePaw and click "−", then click "+" at bottom-left to add VibePaw from Applications.'
                : "未能自动清理旧记录；若列表中仍有旧 VibePaw，请先选中点左下角「−」删除，再点「+」从应用程序添加 VibePaw。",
            pulsing: false,
          }
        : finderOpened
          ? {
              tone: "waiting",
              text:
                lang === "en"
                  ? 'Revealed VibePaw in Finder — in Input Monitoring click "+" at bottom-left and choose VibePaw from this folder.'
                  : "已在访达定位 VibePaw 所在目录；新版 macOS 不支持拖入列表，请点列表左下角「+」按该目录选择 VibePaw。",
              pulsing: true,
            }
          : cleanedStaleEntry || openedSettings
          ? {
              tone: "waiting",
              text:
                lang === "en"
                  ? "Listening for permission change — will auto-relaunch once enabled…"
                  : "正在自动监测授权状态，打开开关（或点左下角 + 添加）后将自动重启生效…",
              pulsing: true,
            }
          : {
              tone: "muted",
              text:
                lang === "en"
                  ? "Click below to clear the stale entry and open Settings — auto-relaunches once enabled."
                  : "检测到版本升级，点下方一键清理旧记录并打开授权，开启开关后将自动重启生效。",
              pulsing: false,
            },
      primaryBtn: {
        text:
          openedSettings || cleanupAttempted
            ? lang === "en"
              ? "Open Settings Again"
              : "再次打开设置"
            : cleanedStaleEntry
              ? lang === "en"
                ? "Open Settings & Enable"
                : "去授权开启开关"
              : lang === "en"
                ? "Clean & Authorize"
                : "一键清理并去授权",
        action: openedSettings || cleanupAttempted || cleanedStaleEntry ? "open-settings" : "repair",
        tone: "tangerine",
        disabled: false,
      },
      secondaryBtn: {
        text: lang === "en" ? "Show in Finder" : "查看应用位置",
        action: "finder",
        disabled: false,
      },
    };
  }

  return {
    mode: "first_install",
    shouldPoll: true,
    title:
      lang === "en"
        ? "Enable Input Monitoring to type along"
        : "需要开启「输入监控」才能跟着打字",
    badge: cleanedStaleEntry
      ? {
          tone: "sage",
          text:
            lang === "en"
              ? '✓ Stale record auto-cleared — no manual "−" delete needed'
              : "✓ 已自动清理旧版本失效记录，无需手动点 − 删除",
        }
      : null,
    showDiagram: true,
    diagram: {
      leftSub: lang === "en" ? "One-click request" : "一键发起授权",
      arrowText: lang === "en" ? "Toggle ON" : "打开开关",
      rightTitle: lang === "en" ? "Input Monitoring" : "输入监控",
      rightSub: lang === "en" ? "Auto-activates" : "授权后自动生效",
    },
    steps:
      lang === "en"
        ? [
            [
              { text: "Click " },
              { strong: "Clean & Authorize" },
              { text: " below to open " },
              { strong: "Input Monitoring" },
              { text: "." },
            ],
            [
              { text: "Toggle " },
              { strong: "VibePaw" },
              { text: ' ON (if not listed, click ' },
              { strong: '"+"' },
              { text: " at bottom-left → Applications → VibePaw) — auto-activates once granted!" },
            ],
          ]
        : [
            [
              { text: "点下方" },
              { strong: "「一键清理并去授权」" },
              { text: "打开系统" },
              { strong: "「输入监控」" },
              { text: "列表。" },
            ],
            [
              { text: "打开 " },
              { strong: "VibePaw" },
              { text: " 右侧开关（若未出现，点列表左下角" },
              { strong: "「+」" },
              { text: "→ 应用程序 → 选 VibePaw）→ 自动生效！" },
            ],
          ],
    hint: cleanupFailed
      ? {
          tone: "amber",
          text:
            lang === "en"
              ? 'Could not auto-clear old entries. Select any old VibePaw and click "−", then click "+" at bottom-left to add VibePaw from Applications.'
              : "未能自动清理旧记录；若列表中已有旧 VibePaw，请先点左下角「−」删除，再点「+」从应用程序添加 VibePaw。",
          pulsing: false,
        }
      : finderOpened
        ? {
            tone: "waiting",
            text:
              lang === "en"
                ? 'Revealed VibePaw in Finder — in Input Monitoring click "+" at bottom-left and select VibePaw from this folder.'
                : "已在访达定位 VibePaw 所在目录；新版 macOS 不支持拖入列表，请点列表左下角「+」按该目录选择 VibePaw。",
            pulsing: true,
          }
        : openedSettings
          ? {
              tone: "waiting",
              text:
                lang === "en"
                  ? "Waiting for Input Monitoring switch — will activate automatically once enabled…"
                  : "正在自动监测授权状态，打开开关（或点左下角 + 添加）后将自动生效…",
              pulsing: true,
            }
          : {
              tone: "muted",
              text:
                lang === "en"
                  ? "Auto-detects as soon as you flip the switch — no manual recheck needed."
                  : "打开开关后会自动检测并生效，无需手动点击检测或手动重开。",
              pulsing: false,
            },
    primaryBtn: {
      text:
        openedSettings || cleanupAttempted || cleanedStaleEntry
          ? lang === "en"
            ? "Open Settings Again"
            : "再次打开设置"
          : lang === "en"
            ? "Clean & Authorize"
            : "一键清理并去授权",
      action: openedSettings || cleanupAttempted || cleanedStaleEntry ? "open-settings" : "repair",
      tone: "tangerine",
      disabled: false,
    },
    secondaryBtn: {
      text: lang === "en" ? "Show in Finder" : "查看应用位置",
      action: "finder",
      disabled: false,
    },
  };
}

/**
 * 将主按钮 action 显式映射为唯一对应的后端 Tauri 命令：
 * - "repair"        -> 仅首次显式修复 CTA，调用 request_input_monitoring_auth（允许受保护的一次性清理）
 * - "open-settings" -> 再次打开设置，仅调用 open_accessibility_settings（绝不再次触发 tccutil reset）
 */
export function resolvePermGuidePrimaryCommand(action) {
  if (action === "repair") return "request_input_monitoring_auth";
  if (action === "open-settings") return "open_accessibility_settings";
  if (action === "relaunch") return "relaunch_app";
  if (action === "close") return "close_permission_guide";
  return "open_accessibility_settings";
}

/**
 * 轻量级可见性驱动轮询器：仅在 active && visible 时工作，暂停时彻底清除定时器（0 空闲 CPU）。
 */
export function createPermGuidePoller({
  intervalMs = PERM_POLL_INTERVAL_MS,
  onPoll,
  setIntervalFn = globalThis.setInterval,
  clearIntervalFn = globalThis.clearInterval,
} = {}) {
  let timerId = null;
  let visible = false;
  let enabled = true;
  let inFlight = false;

  async function tick() {
    if (!visible || !enabled || inFlight || typeof onPoll !== "function") return;
    inFlight = true;
    try {
      await onPoll();
    } catch (_) {
      // ignore transient poll failures
    } finally {
      inFlight = false;
    }
  }

  function syncTimer() {
    const shouldRun = visible && enabled;
    if (shouldRun && timerId === null) {
      timerId = setIntervalFn(() => {
        void tick();
      }, intervalMs);
    } else if (!shouldRun && timerId !== null) {
      clearIntervalFn(timerId);
      timerId = null;
    }
  }

  return {
    setVisible(nextVisible, { pollImmediately = false } = {}) {
      visible = Boolean(nextVisible);
      syncTimer();
      if (visible && enabled && pollImmediately) {
        void tick();
      }
    },
    setEnabled(nextEnabled) {
      enabled = Boolean(nextEnabled);
      syncTimer();
    },
    isRunning() {
      return timerId !== null;
    },
    pollNow() {
      return tick();
    },
    destroy() {
      visible = false;
      enabled = false;
      syncTimer();
    },
  };
}
