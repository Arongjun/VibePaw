import { switchSnowMinigame } from "./snow-minigame-menu.js";
// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { DEFAULT_SNOW_CONFIG, clampSnowConfig, createSnowConfigQueue } from "./snow-engine.js";
import { resolveSaveFailureLang, saveFailureLabel } from "./save-failure-copy.js";
import { BUILT_IN_PET_IDS, applyPetUiTheme, getPetUiTheme } from "./pet-theme.js";
import { resolveBootPetSelection } from "./default-pet.js";
import { getSafeLocalStorage } from "./safe-storage.js";

const T = window.__TAURI__;
const INTERNALS = window.__TAURI_INTERNALS__;
const invoke = T?.core?.invoke
  ? (cmd, args) => T.core.invoke(cmd, args)
  : INTERNALS?.invoke
    ? (cmd, args) => INTERNALS.invoke(cmd, args)
    : null;
/** Slider drags preview live with `commit: false`; the last value is persisted 250ms after the user stops. */
export const COMMIT_DEBOUNCE_MS = 250;
export const SCREEN_CAPTURE_HINT_SUPPORTED =
  "默认关闭：开启后请系统在受支持的截屏和录屏中排除雪景；不保证所有第三方工具都遵循。";
export const SCREEN_CAPTURE_HINT_PENDING = "正在检测系统录屏隐藏能力，确认前不可用。";

export function screenCaptureHideLocked(capability) {
  return capability?.support !== "supported";
}

function screenCaptureHintText(capability) {
  switch (capability?.reason) {
    case "windowsBuildTooOld":
      return "此版本不支持系统级录屏隐藏；需要 Windows 10 2004 或更新版本。";
    case "windowsBuildUnknown":
      return "无法确认 Windows 版本，录屏隐藏不可用。";
    case "affinityFailed":
      return "系统未能验证录屏隐藏，雪层已隐藏。点此恢复普通飘雪（录屏可见）。";
    case "awaitingOverlay":
      return "已设置录屏隐藏，将在雪景开启并经系统验证后生效。";
    default:
      if (capability?.support === "unsupported") return "此系统不支持录屏隐藏。";
      return screenCaptureHideLocked(capability) ? SCREEN_CAPTURE_HINT_PENDING : SCREEN_CAPTURE_HINT_SUPPORTED;
  }
}

/** `null` means the click or change must not write `hideFromScreenCapture`. */
export function screenCaptureTogglePatch(capability, requested) {
  if (screenCaptureHideLocked(capability)) return null;
  return { hideFromScreenCapture: capability.reason === "affinityFailed" ? false : !(capability.effective || requested) };
}
let bindGeneration = 0;
let seenEnabled = null;
let buddyFailed = false;

const state = { ...DEFAULT_SNOW_CONFIG };
const env = {
  fullscreenActive: false,
  effectiveSaveBattery: false,
  batterySaverActive: false,
};

const el = {
  state: document.getElementById("snow-state"),
  saveError: document.getElementById("snow-save-error"),
  enabled: document.getElementById("snow-enabled"),
  flakes: document.getElementById("target-flakes"),
  size: document.getElementById("flake-size"),
  sizeOut: document.getElementById("flake-size-out"),
  twinkle: document.getElementById("garland-twinkle"),
  twinkleOut: document.getElementById("garland-twinkle-out"),
  plowSpeed: document.getElementById("plow-speed"),
  plowSpeedOut: document.getElementById("plow-speed-out"),
  snowballs: document.getElementById("snowballs-enabled"),
  santa: document.getElementById("santa-enabled"),
  hideCapture: document.getElementById("hide-capture"),
  hideCaptureHint: document.getElementById("hide-capture-hint"),
  flakesOut: document.getElementById("target-flakes-out"),
  wind: document.getElementById("wind-bias"),
  windOut: document.getElementById("wind-bias-out"),
  depth: document.getElementById("drift-depth"),
  depthOut: document.getElementById("drift-depth-out"),
  windows: document.getElementById("snow-windows"),
  dock: document.getElementById("snow-dock"),
  garlands: document.getElementById("garlands-enabled"),
  windowGarlands: document.getElementById("window-garlands"),
  trees: document.getElementById("trees-enabled"),
  autoClear: document.getElementById("auto-clear"),
  interactive: document.getElementById("interactive-mode"),
  buddy: document.getElementById("buddy-now"),
  buddyNote: document.getElementById("buddy-note"),
  audio: document.getElementById("audio-enabled"),
  volume: document.getElementById("audio-volume"),
  volumeOut: document.getElementById("audio-volume-out"),
  avoid: document.getElementById("avoid-fullscreen"),
  battery: document.getElementById("save-battery"),
  externalDisplay: document.getElementById("external-display-snow"),
  includeVirtual: document.getElementById("include-virtual-displays"),
};

// Match the control center, without opening a pet-menu IPC channel or
// persisting anything. A skin switch must not reset a tab or a live slider.
function syncPetPaper() {
  const storage = getSafeLocalStorage(window);
  const { skin, activeCustomPetId } = resolveBootPetSelection(storage, BUILT_IN_PET_IDS);
  let pet;
  if (activeCustomPetId) {
    try {
      const pets = JSON.parse(storage.getItem("vibepaw.customPets"));
      pet = pets.find(item => item?.id === activeCustomPetId);
    } catch { /* Storage may change or become unavailable between reads. */ }
  }
  applyPetUiTheme(document.documentElement, getPetUiTheme(pet ? "custom" : skin, pet));
}

syncPetPaper();
window.addEventListener("storage", ({ key }) => {
  if (key === null || ["vibepaw.skin", "keypet.skin", "starpet.skin", "vibepaw.activeCustomPetId", "vibepaw.customPets"].includes(key)) {
    syncPetPaper();
  }
});

// Pure view state. Switching a tab must not send IPC, renew the play
// timer, or interrupt a pending slider save.
function bindSnowTabs(list, scroll) {
  if (!list || !scroll) return;
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  const panels = tabs.map(tab => document.getElementById(tab.getAttribute("aria-controls")));
  const select = (selected) => {
    if (tabs[selected].getAttribute("aria-selected") === "true") return;
    tabs.forEach((tab, i) => {
      const active = selected === i;
      tab.tabIndex = active ? 0 : -1;
      tab.setAttribute("aria-selected", String(active));
      panels[i].hidden = !active;
    });
    scroll.scrollTop = 0;
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => {
      select(i);
      tab.focus();
    });
    tab.addEventListener("keydown", (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      let next;
      switch (event.key) {
        case "ArrowLeft": next = (i + tabs.length - 1) % tabs.length; break;
        case "ArrowRight": next = (i + 1) % tabs.length; break;
        case "Home": next = 0; break;
        case "End": next = tabs.length - 1; break;
        default: return;
      }
      event.preventDefault();
      select(next);
      tabs[next].focus();
    });
  });
}

bindSnowTabs(document.getElementById("snow-tabs"), document.querySelector(".sheet-scroll"));

function windLabel(value) {
  if (value <= -0.08) return `左风 ${value.toFixed(2)}`;
  if (value >= 0.08) return `右风 ${value.toFixed(2)}`;
  return "静风";
}

let unsaved = false;
function badgeText() {
  if (!state.enabled) return "已关闭";
  if (env.screenCaptureHide?.reason === "affinityFailed") return "雪层已隐藏";
  if (env.fullscreenActive) return "全屏暂停";
  if (state.interactiveMode) return env.captureActive ? "已对准" : "互动中";
  if (state.saveBattery || env.effectiveSaveBattery || env.batterySaverActive) return "省电 30fps";
  return "飘雪中";
}

function setPressed(node, on) {
  if (!node) return;
  node.classList.toggle("is-on", on);
  node.setAttribute("aria-pressed", on ? "true" : "false");
  if (node.getAttribute("role") === "switch") node.setAttribute("aria-checked", on ? "true" : "false");
}

/** Locked hosts stay unchecked and disabled even when saved config is still true. */
export function paintScreenCaptureToggle(node, hint, capability) {
  const locked = screenCaptureHideLocked(capability);
  const on = !locked && capability.effective === true;
  if (node) {
    node.disabled = locked;
    node.checked = on;
    if (typeof node.setAttribute === "function") {
      node.setAttribute("aria-disabled", locked ? "true" : "false");
      node.setAttribute("aria-checked", on ? "true" : "false");
    }
    setPressed(node, on);
  }
  if (hint) hint.textContent = screenCaptureHintText(capability);
  return locked;
}

export function bindScreenCaptureToggle(node, read, commitPatch) {
  if (!node?.addEventListener) return;
  const reject = (event) => {
    if (!screenCaptureHideLocked(read().capability)) return false;
    event?.preventDefault?.();
    event?.stopPropagation?.();
    node.disabled = true;
    node.checked = false;
    if (typeof node.setAttribute === "function") {
      node.setAttribute("aria-disabled", "true");
      node.setAttribute("aria-checked", "false");
    }
    setPressed(node, false);
    return true;
  };
  node.addEventListener("click", (event) => {
    if (reject(event)) return;
    const { capability, requested } = read();
    const patch = screenCaptureTogglePatch(capability, requested);
    if (patch) commitPatch(patch);
  });
  node.addEventListener("change", (event) => {
    reject(event);
  });
}

function markGroup(container, attr, value) {
  if (!container) return;
  for (const button of container.querySelectorAll("button")) {
    const on = Number(button.dataset[attr]) === value;
    button.classList.toggle("is-on", on);
    button.setAttribute("aria-checked", on ? "true" : "false");
  }
}

function currentSaveFailureLabel() {
  let docLang = "";
  try { docLang = document.documentElement?.lang || ""; } catch { docLang = ""; }
  return saveFailureLabel(resolveSaveFailureLang(docLang));
}

function paintSaveError(failed) {
  const banner = el.saveError;
  if (!banner) return;
  const text = banner.querySelector("[data-save-error-text]");
  if (failed) {
    if (text) text.textContent = currentSaveFailureLabel();
    if (banner.hidden) {
      banner.hidden = false;
      banner.classList.remove("is-open");
      const open = () => banner.classList.add("is-open");
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(open);
      else open();
    } else {
      banner.classList.add("is-open");
    }
    return;
  }
  banner.classList.remove("is-open");
  banner.hidden = true;
}

function paintRange(node, value) {
  if (!node) return;
  node.value = String(value);
  const level = (node.valueAsNumber - Number(node.min)) / (Number(node.max) - Number(node.min));
  if (Number.isFinite(level)) node.style.setProperty("--level", (level * 100) + "%");
}

function render() {
  if (el.state) el.state.textContent = badgeText();
  paintSaveError(unsaved);
  setPressed(el.enabled, !!state.enabled);
  paintRange(el.flakes, state.targetFlakes);
  if (el.flakesOut) el.flakesOut.textContent = String(state.targetFlakes);
  paintRange(el.size, state.flakeSizeScale);
  if (el.sizeOut) el.sizeOut.textContent = `${state.flakeSizeScale.toFixed(2)}×`;
  paintRange(el.twinkle, state.garlandTwinkle);
  if (el.twinkleOut) el.twinkleOut.textContent = `${Math.round(state.garlandTwinkle * 100)}%`;
  paintRange(el.plowSpeed, state.plowSpeedScale);
  if (el.plowSpeedOut) el.plowSpeedOut.textContent = `${state.plowSpeedScale.toFixed(1)}×`;
  paintRange(el.wind, state.windBias);
  if (el.windOut) el.windOut.textContent = windLabel(state.windBias);
  paintRange(el.depth, state.driftDepth);
  if (el.depthOut) el.depthOut.textContent = String(Math.round(state.driftDepth));
  paintRange(el.volume, Math.round(state.audioVolume * 100));
  if (el.volumeOut) el.volumeOut.textContent = `${Math.round(state.audioVolume * 100)}%`;
  setPressed(el.windows, !!state.snowOnWindows);
  setPressed(el.dock, !!state.snowOnDock);
  const dockLabel = env.platform === "windows" ? "底部任务栏积雪"
    : env.platform === "macos" ? "底部程序坞积雪" : "底栏积雪";
  if (el.dock && el.dock.textContent !== dockLabel) el.dock.textContent = dockLabel;
  setPressed(el.garlands, !!state.garlandsEnabled);
  setPressed(el.windowGarlands, !!state.windowGarlands && !!state.garlandsEnabled);
  if (el.windowGarlands) el.windowGarlands.disabled = !state.garlandsEnabled;
  setPressed(el.trees, !!state.christmasTreesEnabled);
  setPressed(el.autoClear, !!state.autoClear);
  setPressed(el.interactive, !!state.interactiveMode);
  setPressed(el.audio, !!state.audioEnabled);
  setPressed(el.avoid, !!state.avoidFullscreen);
  setPressed(el.battery, !!state.saveBattery);
  setPressed(el.externalDisplay, !!state.externalDisplaySnow);
  setPressed(el.includeVirtual, !!state.includeVirtualDisplays);
  if (el.includeVirtual) el.includeVirtual.disabled = !state.externalDisplaySnow;
  setPressed(el.snowballs, !!state.snowballsEnabled);
  const workshop = document.getElementById("workshop-start");
  const note = document.getElementById("workshop-note");
  const nightHint = document.getElementById("night-hint");
  const nightBlocked = !state.enabled ? "请先开启冬日飘雪。"
    : env.fullscreenActive ? "请先退出全屏应用。"
    : env.screenCaptureHide?.reason === "affinityFailed" ? "录屏保护未生效，雪层已隐藏。" : "";
  const saving = state.saveBattery || env.effectiveSaveBattery || (env.batterySaverActive && state.autoBatterySaver);
  const sleigh = document.querySelector('[data-action="reindeer_now"]');
  if (sleigh) sleigh.disabled = !!nightBlocked;
  if (el.buddy && el.buddyNote) {
    const blocked = nightBlocked || (state.interactiveMode ? "结束玩雪后，可以看小剧场。"
      : saving ? "省电模式下，小剧场暂停。" : "");
    el.buddy.disabled = !!blocked;
    if (blocked) buddyFailed = false;
    const hint = blocked || (buddyFailed ? "小剧场暂不可用，请稍后再试。" : "小剧场在空地登场，忙时会跳过。");
    if (el.buddyNote.textContent !== hint) el.buddyNote.textContent = hint;
  }
  if (nightHint) nightHint.textContent = nightBlocked || (saving
    ? "省电时直接点亮小屋。"
    : "摇一摇窗口，点亮窗沿小屋。");
  if (el.interactive) {
    el.interactive.disabled = !!nightBlocked && !state.interactiveMode;
    el.interactive.textContent = state.interactiveMode ? "停止玩雪" : "开始玩雪 · 15 秒";
  }
  const playHelp = document.getElementById("interactive-help");
  if (playHelp) {
    playHelp.textContent = nightBlocked || (!state.snowballsEnabled
      ? "滚雪球已关闭，仍可在互动时拍树、开礼物。"
      : !state.interactiveMode ? state.snowOnDock && env.dockPlayable && !env.reducedMotion
        ? "在底栏积雪上按住左键拖动，松开后再拖起雪球叠三层。玩窗沿请点「开始玩雪」。"
        : "点「开始玩雪」，按住左键在积雪上拖动。"
      : env.captureActive ? "已对准，按住左键滚动，松开再拖起叠放。"
      : "在积雪上按住左键滚动，松开再拖动叠放。");
  }
  for (const action of ["night_route", "stop_night_route"]) {
    const button = document.querySelector(`[data-action="${action}"]`);
    if (button) button.disabled = !state.enabled || (action === "night_route" && !!nightBlocked);
  }
  if (workshop && note) {
    const reason = !state.enabled ? "请先开启冬日飘雪。"
      : !state.snowballsEnabled ? "请先允许滚雪球和叠雪人。"
          : env.fullscreenActive ? "请先退出全屏应用。"
            : env.screenCaptureHide?.reason === "affinityFailed" ? "录屏保护未生效，雪层已隐藏。" : "";
    workshop.disabled = !!reason;
    document.getElementById("bowling-start").disabled = !!reason;
    document.getElementById("merge-start").disabled = !!reason;
    note.textContent = reason || "无需积雪，暂停后可继续。";
  }
  setPressed(el.santa, !!state.santaWithReindeer);
  paintScreenCaptureToggle(el.hideCapture, el.hideCaptureHint, env.screenCaptureHide);
  const icons = document.getElementById("desktop-icons-option");
  if (icons) icons.hidden = env.platform !== "windows";
  markGroup(document.getElementById("desktop-icons-space"), "iconSpace", state.desktopIconSpace);
  markGroup(document.getElementById("reindeer-interval"), "interval", nearestInterval(state.reindeerIntervalSec));
  markGroup(document.getElementById("garland-presets"), "preset", state.garlandPreset);
  markGroup(document.getElementById("tree-placement"), "place", state.christmasTreePlacement);
  markGroup(document.getElementById("plow-styles"), "plow", state.plowStyle);
}

const INTERVALS = [120, 300, 600, 1200, 2400];

function nearestInterval(sec) {
  let best = INTERVALS[0];
  for (const v of INTERVALS) if (Math.abs(v - sec) < Math.abs(best - sec)) best = v;
  return best;
}

function applyConfig(config) {
  if (!config || typeof config !== "object") return;
  Object.assign(state, clampSnowConfig({ ...state, ...config }));
  render();
}

function applyEnv(next) {
  if (!next || typeof next !== "object") return;
  Object.assign(env, next);
  render();
}

const snowQueue = createSnowConfigQueue(
  state,
  () => invoke("get_snow_config"),
  (patch, preview) => {
    if ("enabled" in patch) return invoke("set_snow_enabled", { enabled: patch.enabled });
    if ("interactiveMode" in patch) {
      return invoke("set_snow_interactive", { enabled: patch.interactiveMode })
        .then(status => ({ interactiveMode: status.interactiveMode }));
    }
    if ("hideFromScreenCapture" in patch && screenCaptureHideLocked(env.screenCaptureHide)) {
      throw new Error("Screen capture exclusion is unavailable");
    }
    return preview
      ? invoke("snow_set_config", { patch, commit: false })
      : invoke("snow_set_config", { patch, commit: true });
  },
  (config, failed) => {
    if (seenEnabled === null) seenEnabled = !!config.enabled;
    unsaved = failed;
    applyConfig({ ...config, ...persistPatch });
  },
);

function commit(patch) {
  if (!invoke) return applyConfig(patch);
  flushPersist();
  snowQueue.submit(patch);
}

// ---- slider preview / debounced persist ----
let previewPatch = null;
let previewQueued = false;
let persistPatch = null;
let persistTimer = 0;

function sendPreview() {
  previewQueued = false;
  const patch = previewPatch;
  previewPatch = null;
  if (!patch || !invoke) return;
  snowQueue.submit(patch, true);
}

function flushPersist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = 0;
  const patch = persistPatch;
  persistPatch = null;
  previewPatch = null;
  if (!patch || !invoke) return;
  snowQueue.submit(patch);
}

function preview(patch) {
  Object.assign(state, clampSnowConfig({ ...state, ...patch }));
  render();
  previewPatch = { ...(previewPatch || {}), ...patch };
  persistPatch = { ...(persistPatch || {}), ...patch };
  if (!previewQueued) {
    previewQueued = true;
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
    raf(sendPreview);
  }
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(flushPersist, COMMIT_DEBOUNCE_MS);
}

function bindSlider(node, key, toValue = Number) {
  if (!node) return;
  node.addEventListener("input", () => preview({ [key]: toValue(node.value) }));
  node.addEventListener("change", () => {
    preview({ [key]: toValue(node.value) });
    flushPersist();
  });
}

async function trigger(action) {
  if (!invoke) return;
  if (action === "reindeer_now") {
    if (!state.enabled || env.fullscreenActive || env.screenCaptureHide?.reason === "affinityFailed") return;
    const requested = await invoke("snow_action", { action }).catch(() => false);
    // Rust acknowledges dispatch, not a flight or a safe landing.
    if (el.buddyNote) el.buddyNote.textContent = !requested ? "雪橇暂不可用，请稍后再试。"
      : state.santaWithReindeer ? "已请求雪橇，空地充足时派礼。"
      : "已请求雪橇，未搭载圣诞老人。";
    return;
  }
  if (action === "snow_buddy_now") {
    if (el.buddy?.disabled !== false) return;
    // Acknowledges dispatch only, not whether the scene has room to play.
    buddyFailed = !await invoke("snow_action", { action }).catch(() => false);
    render();
    return;
  }
  const isMinigame = action === "snow_bowling" || action === "snow_merge";
  if (isMinigame) {
    if (trigger.switching) return;
    trigger.switching = true;
    try {
      await switchSnowMinigame(invoke, action);
    } catch {
      const note = document.getElementById("workshop-note");
      if (note) note.textContent = "小游戏未开启。请退出全屏，或在桌面底部留出空地后重试。";
    } finally { trigger.switching = false; }
    return;
  }
  const workshop = action === "snow_workshop";
  const note = document.getElementById("workshop-note");
  let armed = false;
  try {
    // The button explicitly says 15 seconds. Neither the animation loop nor
    // pointer motion ever renews the existing hard deadline.
    if (workshop && !state.interactiveMode) {
      const status = await invoke("set_snow_interactive", { enabled: true });
      if (!status?.interactiveMode) throw new Error("Interaction unavailable");
      armed = true;
    }
    if (!await invoke("snow_action", { action }) && (workshop || action === "night_route")) throw new Error("Snow unavailable");
    if (action === "close_workshop" && state.interactiveMode) commit({ interactiveMode: false });
  } catch {
    if (armed) await invoke("set_snow_interactive", { enabled: false }).catch(() => {});
    if (action === "night_route") {
      const hint = document.getElementById("night-hint");
      if (hint) hint.textContent = "夜邮未开启，请确认飘雪已开启、已退出全屏，然后重试。";
    }
    if (workshop && note) note.textContent = "工坊未开启，请确认雪道有空间、已退出全屏，然后重试。";
  }
}

function bindToggle(node, key) {
  node?.addEventListener("click", () => commit({ [key]: !state[key] }));
}

bindToggle(el.enabled, "enabled");
bindToggle(el.windows, "snowOnWindows");
bindToggle(el.dock, "snowOnDock");
bindToggle(el.garlands, "garlandsEnabled");
bindToggle(el.windowGarlands, "windowGarlands");
bindToggle(el.trees, "christmasTreesEnabled");
bindToggle(el.autoClear, "autoClear");
bindToggle(el.interactive, "interactiveMode");
bindToggle(el.audio, "audioEnabled");
bindToggle(el.avoid, "avoidFullscreen");
bindToggle(el.battery, "saveBattery");
bindToggle(el.externalDisplay, "externalDisplaySnow");
bindToggle(el.includeVirtual, "includeVirtualDisplays");
bindToggle(el.snowballs, "snowballsEnabled");
bindToggle(el.santa, "santaWithReindeer");
bindScreenCaptureToggle(
  el.hideCapture,
  () => ({ capability: env.screenCaptureHide, requested: !!state.hideFromScreenCapture }),
  commit,
);

bindSlider(el.flakes, "targetFlakes");
bindSlider(el.size, "flakeSizeScale");
bindSlider(el.wind, "windBias");
bindSlider(el.depth, "driftDepth");
bindSlider(el.twinkle, "garlandTwinkle");
bindSlider(el.plowSpeed, "plowSpeedScale");
bindSlider(el.volume, "audioVolume", (v) => Number(v) / 100);

document.getElementById("reindeer-interval")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-interval]");
  if (!button) return;
  commit({ reindeerIntervalSec: Number(button.dataset.interval) });
});

document.getElementById("garland-presets")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-preset]");
  if (!button) return;
  commit({ garlandPreset: Number(button.dataset.preset) });
});
document.getElementById("tree-placement")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-place]");
  if (!button) return;
  commit({ christmasTreePlacement: Number(button.dataset.place) });
});
document.getElementById("desktop-icons-space")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-icon-space]");
  if (env.platform === "windows" && button) commit({ desktopIconSpace: Number(button.dataset.iconSpace) });
});
document.getElementById("plow-styles")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-plow]");
  if (!button) return;
  commit({ plowStyle: Number(button.dataset.plow) });
  // Instant preview: send a plow out in the new livery (recolours plows already on screen).
  if (state.enabled) trigger("plow_now");
});

document.body.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button || !invoke) return;
  trigger(button.dataset.action);
});

document.getElementById("snow-close")?.addEventListener("click", () => {
  if (invoke) invoke("close_snow_panel").catch(() => {});
});

document.querySelector(".topbar")?.addEventListener("mousedown", (event) => {
  if (event.button !== 0) return;
  if (event.target.closest("button, a, input, textarea, select, label")) return;
  const win = T?.window?.getCurrentWindow?.();
  if (win) win.startDragging().catch(() => {});
});

window.addEventListener("keydown", async (event) => {
  if (event.key === "Escape" && !event.repeat && invoke) {
    // Pause rather than discard the craft. Release before destroying this IPC caller.
    await invoke("set_snow_interactive", { enabled: false }).catch(() => {});
    await invoke("close_snow_panel").catch(() => {});
  }
});
window.addEventListener("pagehide", flushPersist);

function readSnowStream(message) {
  if (typeof message === "string") {
    try {
      message = JSON.parse(message);
    } catch {
      return null;
    }
  }
  if (!message || typeof message !== "object") return null;
  return message;
}

function bind() {
  const core = window.__TAURI__?.core;
  if (!core || typeof core.Channel !== "function" || typeof core.invoke !== "function") return;
  const generation = ++bindGeneration;
  const { Channel, invoke } = core;
  const channel = new Channel();
  let gotEnv = false;
  let gotEnvironmentCapability = false;
  channel.onmessage = (message) => {
    if (generation !== bindGeneration) return;
    const event = readSnowStream(message);
    if (event?.type === "configChanged" && typeof event.payload?.enabled === "boolean") {
      const previous = seenEnabled;
      seenEnabled = event.payload.enabled;
      snowQueue.receive(event.payload);
      // Rebind once after the overlay session ends, not on later disabled updates.
      if (seenEnabled === false && previous !== false) {
        applyEnv({ screenCaptureHide: undefined });
        bind();
      }
    } else if (event?.type === "envChanged") {
      gotEnv = true;
      applyEnv({ ...event.payload, screenCaptureHide: event.payload?.screenCaptureHide });
    }
  };
  invoke("subscribe_snow_stream", { channel }).catch(() => {});
  void snowQueue.refresh();
  invoke("get_snow_environment").then((next) => {
    if (generation !== bindGeneration || gotEnv) return;
    gotEnvironmentCapability = !!next?.screenCaptureHide;
    applyEnv(next);
  }).catch(() => {});
  invoke("snow_get_state").then((snapshot) => {
    if (generation !== bindGeneration || gotEnv || gotEnvironmentCapability) return;
    applyEnv(snapshot?.env);
  }).catch(() => {});
}

bind();

render();
