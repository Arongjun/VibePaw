// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { DEFAULT_SNOW_CONFIG, clampSnowConfig, createSnowConfigQueue } from "./snow-engine.js";
import { resolveSaveFailureLang, saveFailureLabel } from "./save-failure-copy.js";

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
  audio: document.getElementById("audio-enabled"),
  volume: document.getElementById("audio-volume"),
  volumeOut: document.getElementById("audio-volume-out"),
  avoid: document.getElementById("avoid-fullscreen"),
  battery: document.getElementById("save-battery"),
};

document.body.classList.add("resolved-light");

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

function render() {
  if (el.state) el.state.textContent = badgeText();
  paintSaveError(unsaved);
  setPressed(el.enabled, !!state.enabled);
  if (el.flakes) el.flakes.value = String(state.targetFlakes);
  if (el.flakesOut) el.flakesOut.textContent = String(state.targetFlakes);
  if (el.size) el.size.value = String(state.flakeSizeScale);
  if (el.sizeOut) el.sizeOut.textContent = `${state.flakeSizeScale.toFixed(2)}×`;
  if (el.twinkle) el.twinkle.value = String(state.garlandTwinkle);
  if (el.twinkleOut) el.twinkleOut.textContent = `${Math.round(state.garlandTwinkle * 100)}%`;
  if (el.plowSpeed) el.plowSpeed.value = String(state.plowSpeedScale);
  if (el.plowSpeedOut) el.plowSpeedOut.textContent = `${state.plowSpeedScale.toFixed(1)}×`;
  if (el.wind) el.wind.value = String(state.windBias);
  if (el.windOut) el.windOut.textContent = windLabel(state.windBias);
  if (el.depth) el.depth.value = String(state.driftDepth);
  if (el.depthOut) el.depthOut.textContent = String(Math.round(state.driftDepth));
  if (el.volume) el.volume.value = String(Math.round(state.audioVolume * 100));
  if (el.volumeOut) el.volumeOut.textContent = `${Math.round(state.audioVolume * 100)}%`;
  setPressed(el.windows, !!state.snowOnWindows);
  setPressed(el.dock, !!state.snowOnDock);
  setPressed(el.garlands, !!state.garlandsEnabled);
  setPressed(el.windowGarlands, !!state.windowGarlands && !!state.garlandsEnabled);
  if (el.windowGarlands) el.windowGarlands.disabled = !state.garlandsEnabled;
  setPressed(el.trees, !!state.christmasTreesEnabled);
  setPressed(el.autoClear, !!state.autoClear);
  setPressed(el.interactive, !!state.interactiveMode);
  setPressed(el.audio, !!state.audioEnabled);
  setPressed(el.avoid, !!state.avoidFullscreen);
  setPressed(el.battery, !!state.saveBattery);
  setPressed(el.snowballs, !!state.snowballsEnabled);
  const workshop = document.getElementById("workshop-start");
  const note = document.getElementById("workshop-note");
  const nightHint = document.getElementById("night-hint");
  const nightBlocked = !state.enabled ? "请先开启冬日飘雪。"
    : env.fullscreenActive ? "请先退出全屏应用。"
    : env.screenCaptureHide?.reason === "affinityFailed" ? "录屏保护未生效，雪层已隐藏。" : "";
  if (nightHint) nightHint.textContent = nightBlocked || (state.saveBattery || env.batterySaverActive && state.autoBatterySaver
    ? "省电时直接点亮小屋，不播放飞行和投递动画。"
    : "留出一段空雪沿，礼物会自己打开。试试摇一摇窗口，看灯光接力。");
  for (const action of ["night_route", "stop_night_route"]) {
    const button = document.querySelector(`[data-action="${action}"]`);
    if (button) button.disabled = !state.enabled || (action === "night_route" && !!nightBlocked);
  }
  if (workshop && note) {
    const reason = !state.enabled ? "请先开启冬日飘雪。"
      : !state.snowballsEnabled ? "请先在「雪球与互动」开启滚雪球。"
          : env.fullscreenActive ? "请先退出全屏应用。"
            : env.screenCaptureHide?.reason === "affinityFailed" ? "录屏保护未生效，雪层已隐藏。" : "";
    workshop.disabled = !!reason;
    note.textContent = reason || "按 Esc 或到时暂停，点「继续」接着堆。抖落窗沿雪可助力。";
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

const INTERVALS = [300, 600, 1200, 2400];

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
