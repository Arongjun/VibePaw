// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import {
  PERM_AUTO_RELAUNCH_MS,
  PERM_LIVE_CLOSE_MS,
  PERM_POLL_INTERVAL_MS,
  createPermGuidePoller,
  derivePermGuideViewModel,
  resolvePermGuideLocale,
  resolvePermGuidePrimaryCommand,
} from "./perm-guide-ui.js";

const tauriCore = window.__TAURI__?.core;
const tauriEvent = window.__TAURI__?.event;

const cardEl = document.getElementById("pg-card");
const markEl = document.getElementById("pg-mark");
const titleEl = document.getElementById("pg-title");
const badgeEl = document.getElementById("pg-badge");
const visualEl = document.getElementById("pg-visual");
const leftSubEl = document.getElementById("pv-left-sub");
const arrowTextEl = document.getElementById("pv-arrow-text");
const rightTitleEl = document.getElementById("pv-right-title");
const rightSubEl = document.getElementById("pv-right-sub");
const stepsEl = document.getElementById("pg-steps");
const grantedEl = document.getElementById("pg-granted");
const grantedHeadlineEl = document.getElementById("pg-granted-headline");
const grantedSubEl = document.getElementById("pg-granted-sub");
const grantedDetailEl = document.getElementById("pg-granted-detail");
const progressTrackEl = document.getElementById("pg-progress-track");
const hintEl = document.getElementById("pg-hint");
const pulseEl = document.getElementById("pg-pulse");
const hintTextEl = document.getElementById("pg-hint-text");
const openBtn = document.getElementById("pg-open");
const finderBtn = document.getElementById("pg-finder");
const closeBtn = document.getElementById("pg-close");

const searchParams = new URLSearchParams(window.location.search);
const locale = resolvePermGuideLocale(searchParams.get("lang") || navigator);

let currentStatus = {
  trusted: false,
  sawKeyEvent: false,
  tapActive: false,
  needsRelaunch: false,
  isPostUpdate: false,
  previousAuthorizedVersion: null,
  currentVersion: "",
  cleanedStaleEntry: false,
  cleanupAttempted: false,
  cleanupError: null,
};

const uiState = {
  openedSettings: false,
  relaunching: false,
  finderOpened: false,
};

let autoRelaunchTimer = null;
let autoCloseTimer = null;
let currentPrimaryAction = "repair";

function clearScheduledTimers() {
  if (autoRelaunchTimer !== null) {
    clearTimeout(autoRelaunchTimer);
    autoRelaunchTimer = null;
  }
  if (autoCloseTimer !== null) {
    clearTimeout(autoCloseTimer);
    autoCloseTimer = null;
  }
}

async function closeGuide() {
  clearScheduledTimers();
  poller.setVisible(false);
  try {
    await tauriCore?.invoke("close_permission_guide");
  } catch (_) {}
}

async function triggerRelaunch() {
  if (uiState.relaunching) return;
  clearScheduledTimers();
  poller.setEnabled(false);
  uiState.relaunching = true;
  render();
  try {
    await tauriCore?.invoke("relaunch_app");
  } catch (_) {
    uiState.relaunching = false;
    render();
  }
}

function renderSteps(steps) {
  if (!stepsEl) return;
  stepsEl.textContent = "";
  steps.forEach((segments, idx) => {
    const li = document.createElement("li");
    const num = document.createElement("span");
    num.className = "pg-step-num";
    num.textContent = String(idx + 1);
    const body = document.createElement("span");
    for (const seg of segments) {
      if (seg.strong) {
        const strong = document.createElement("strong");
        strong.textContent = seg.strong;
        body.appendChild(strong);
      } else if (seg.text) {
        body.appendChild(document.createTextNode(seg.text));
      }
    }
    li.appendChild(num);
    li.appendChild(body);
    stepsEl.appendChild(li);
  });
}

function render() {
  const vm = derivePermGuideViewModel(currentStatus, uiState, locale);
  currentPrimaryAction = vm.primaryBtn.action;

  if (cardEl) cardEl.dataset.mode = vm.mode;
  if (markEl) markEl.textContent = vm.mode.startsWith("granted") ? "✓" : "⌘";
  if (titleEl) titleEl.textContent = vm.title;

  if (badgeEl) {
    if (vm.badge) {
      badgeEl.hidden = false;
      badgeEl.dataset.tone = vm.badge.tone;
      badgeEl.textContent = vm.badge.text;
    } else {
      badgeEl.hidden = true;
    }
  }

  if (visualEl) visualEl.hidden = !vm.showDiagram;
  if (vm.diagram) {
    if (leftSubEl) leftSubEl.textContent = vm.diagram.leftSub;
    if (arrowTextEl) arrowTextEl.textContent = vm.diagram.arrowText;
    if (rightTitleEl) rightTitleEl.textContent = vm.diagram.rightTitle;
    if (rightSubEl) rightSubEl.textContent = vm.diagram.rightSub;
  }

  if (stepsEl) {
    stepsEl.hidden = !vm.showDiagram;
    if (vm.showDiagram) renderSteps(vm.steps);
  }

  if (grantedEl) {
    if (vm.grantedPanel) {
      grantedEl.hidden = false;
      if (grantedHeadlineEl) grantedHeadlineEl.textContent = vm.grantedPanel.headline;
      if (grantedSubEl) grantedSubEl.textContent = vm.grantedPanel.subtext;
      if (grantedDetailEl) grantedDetailEl.textContent = vm.grantedPanel.detail;
      if (progressTrackEl) progressTrackEl.hidden = !vm.grantedPanel.progressActive;
    } else {
      grantedEl.hidden = true;
    }
  }

  if (hintEl) hintEl.dataset.tone = vm.hint.tone;
  if (pulseEl) pulseEl.hidden = !vm.hint.pulsing;
  if (hintTextEl) hintTextEl.textContent = vm.hint.text;

  if (openBtn) {
    openBtn.textContent = vm.primaryBtn.text;
    openBtn.dataset.tone = vm.primaryBtn.tone;
    openBtn.disabled = Boolean(vm.primaryBtn.disabled);
  }

  if (finderBtn) {
    if (vm.secondaryBtn) {
      finderBtn.hidden = false;
      finderBtn.textContent = vm.secondaryBtn.text;
      finderBtn.disabled = Boolean(vm.secondaryBtn.disabled);
    } else {
      finderBtn.hidden = true;
    }
  }

  if (closeBtn) {
    closeBtn.setAttribute("aria-label", locale === "en" ? "Close" : "关闭");
  }
}

function applyStatus(nextStatus) {
  if (!nextStatus || typeof nextStatus !== "object") return;
  const wasTrusted = Boolean(currentStatus.trusted);
  currentStatus = { ...currentStatus, ...nextStatus };
  render();

  if (currentStatus.trusted) {
    poller.setEnabled(false);
    if (!wasTrusted) {
      try {
        void tauriEvent?.emitTo("main", "pet-permission", {
          accessibility: true,
          needsRelaunch: Boolean(currentStatus.needsRelaunch),
          sawKeyEvent: Boolean(currentStatus.sawKeyEvent),
        });
      } catch (_) {}
    }

    if (currentStatus.needsRelaunch && !currentStatus.sawKeyEvent) {
      if (autoRelaunchTimer === null && !uiState.relaunching && tauriCore) {
        autoRelaunchTimer = setTimeout(() => {
          autoRelaunchTimer = null;
          void triggerRelaunch();
        }, PERM_AUTO_RELAUNCH_MS);
      }
    } else {
      // 实时恢复（无需重启），取消待执行的自动重启并温和关闭引导卡片
      if (autoRelaunchTimer !== null) {
        clearTimeout(autoRelaunchTimer);
        autoRelaunchTimer = null;
      }
      if (autoCloseTimer === null && tauriCore) {
        autoCloseTimer = setTimeout(() => {
          autoCloseTimer = null;
          void closeGuide();
        }, PERM_LIVE_CLOSE_MS);
      }
    }
  } else {
    poller.setEnabled(true);
  }
}

async function fetchStatus() {
  if (!tauriCore) return;
  try {
    const status = await tauriCore.invoke("get_input_monitoring_status");
    applyStatus(status);
  } catch (_) {
    try {
      const trusted = await tauriCore.invoke("accessibility_trusted");
      applyStatus({ trusted: Boolean(trusted) });
    } catch (_) {}
  }
}

const poller = createPermGuidePoller({
  intervalMs: PERM_POLL_INTERVAL_MS,
  onPoll: fetchStatus,
});

openBtn?.addEventListener("click", async () => {
  const action = currentPrimaryAction;
  if (action === "relaunch") {
    await triggerRelaunch();
    return;
  }
  if (action === "close") {
    await closeGuide();
    return;
  }

  uiState.openedSettings = true;
  render();
  const cmd = resolvePermGuidePrimaryCommand(action);
  if (cmd === "request_input_monitoring_auth") {
    try {
      const status = await tauriCore?.invoke("request_input_monitoring_auth");
      if (status) applyStatus(status);
    } catch (_) {
      try {
        await tauriCore?.invoke("open_accessibility_settings");
      } catch (_) {}
    }
  } else {
    try {
      await tauriCore?.invoke("open_accessibility_settings");
    } catch (_) {}
  }
  poller.setVisible(true);
});

finderBtn?.addEventListener("click", async () => {
  uiState.finderOpened = true;
  render();
  try {
    await tauriCore?.invoke("reveal_app_in_finder");
  } catch (_) {}
});

closeBtn?.addEventListener("click", () => {
  void closeGuide();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    poller.setVisible(false);
  } else if (tauriCore) {
    poller.setVisible(true, { pollImmediately: true });
  }
});

tauriEvent?.listen("perm-guide-visibility", (event) => {
  const visible = Boolean(event?.payload?.visible);
  if (visible) {
    poller.setVisible(true, { pollImmediately: true });
  } else {
    clearScheduledTimers();
    poller.setVisible(false);
  }
});

tauriEvent?.listen("perm-status-updated", (event) => {
  if (event?.payload) {
    applyStatus(event.payload);
  }
});

tauriEvent?.listen("pet-permission", (event) => {
  const payload = event?.payload;
  if (!payload || typeof payload !== "object") return;
  if (payload.accessibility) {
    applyStatus({
      trusted: true,
      sawKeyEvent: Boolean(payload.sawKeyEvent),
      needsRelaunch:
        typeof payload.needsRelaunch === "boolean"
          ? payload.needsRelaunch
          : currentStatus.needsRelaunch,
    });
  }
});

// 浏览器预览模式（用于本地 2x 视觉回归校验，不影响桌面端 Tauri 运行）
function applyPreviewIfRequested() {
  if (tauriCore) return false;
  const preview = searchParams.get("preview");
  if (!preview) return false;

  if (preview === "post_update") {
    applyStatus({
      trusted: false,
      isPostUpdate: true,
      previousAuthorizedVersion: "1.6.12",
      currentVersion: "1.6.13",
      cleanedStaleEntry: false,
      cleanupAttempted: false,
    });
    return true;
  }
  if (preview === "post_update_cleaned") {
    uiState.openedSettings = true;
    applyStatus({
      trusted: false,
      isPostUpdate: true,
      previousAuthorizedVersion: "1.6.12",
      currentVersion: "1.6.13",
      cleanedStaleEntry: true,
      cleanupAttempted: true,
    });
    return true;
  }
  if (preview === "granted_relaunch") {
    applyStatus({
      trusted: true,
      needsRelaunch: true,
      sawKeyEvent: false,
      isPostUpdate: true,
      cleanedStaleEntry: true,
      cleanupAttempted: true,
    });
    return true;
  }
  if (preview === "granted_live") {
    applyStatus({
      trusted: true,
      needsRelaunch: false,
      sawKeyEvent: true,
    });
    return true;
  }
  if (preview === "cleanup_fallback") {
    applyStatus({
      trusted: false,
      isPostUpdate: true,
      cleanedStaleEntry: false,
      cleanupAttempted: true,
      cleanupError: "OSStatus -10814",
    });
    return true;
  }
  // default: first_install
  applyStatus({
    trusted: false,
    isPostUpdate: false,
    cleanedStaleEntry: false,
    cleanupAttempted: false,
  });
  return true;
}

if (!applyPreviewIfRequested()) {
  render();
  if (tauriCore) {
    poller.setVisible(!document.hidden, { pollImmediately: true });
  }
}
