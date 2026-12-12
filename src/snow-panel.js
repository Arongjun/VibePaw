// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { DEFAULT_SNOW_CONFIG, clampSnowConfig } from "./snow-engine.js";

const T = window.__TAURI__;
const invoke = T?.core?.invoke ? (cmd, args) => T.core.invoke(cmd, args) : null;
const listen = T?.event?.listen ?? (async () => () => {});

const state = { ...DEFAULT_SNOW_CONFIG };
const env = {
  fullscreenActive: false,
  effectiveSaveBattery: false,
  batterySaverActive: false,
};

const el = {
  state: document.getElementById("snow-state"),
  enabled: document.getElementById("snow-enabled"),
  flakes: document.getElementById("target-flakes"),
  flakesOut: document.getElementById("target-flakes-out"),
  wind: document.getElementById("wind-bias"),
  windOut: document.getElementById("wind-bias-out"),
  depth: document.getElementById("drift-depth"),
  depthOut: document.getElementById("drift-depth-out"),
  windows: document.getElementById("snow-windows"),
  dock: document.getElementById("snow-dock"),
  garlands: document.getElementById("garlands-enabled"),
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

function badgeText() {
  if (!state.enabled) return "已关闭";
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

function markGroup(container, attr, value) {
  if (!container) return;
  for (const button of container.querySelectorAll("button")) {
    const on = Number(button.dataset[attr]) === value;
    button.classList.toggle("is-on", on);
    button.setAttribute("aria-checked", on ? "true" : "false");
  }
}

function render() {
  if (el.state) el.state.textContent = badgeText();
  setPressed(el.enabled, !!state.enabled);
  if (el.flakes) el.flakes.value = String(state.targetFlakes);
  if (el.flakesOut) el.flakesOut.textContent = String(state.targetFlakes);
  if (el.wind) el.wind.value = String(state.windBias);
  if (el.windOut) el.windOut.textContent = windLabel(state.windBias);
  if (el.depth) el.depth.value = String(state.driftDepth);
  if (el.depthOut) el.depthOut.textContent = String(Math.round(state.driftDepth));
  if (el.volume) el.volume.value = String(Math.round(state.audioVolume * 100));
  if (el.volumeOut) el.volumeOut.textContent = `${Math.round(state.audioVolume * 100)}%`;
  setPressed(el.windows, !!state.snowOnWindows);
  setPressed(el.dock, !!state.snowOnDock);
  setPressed(el.garlands, !!state.garlandsEnabled);
  setPressed(el.trees, !!state.christmasTreesEnabled);
  setPressed(el.autoClear, !!state.autoClear);
  setPressed(el.interactive, !!state.interactiveMode);
  setPressed(el.audio, !!state.audioEnabled);
  setPressed(el.avoid, !!state.avoidFullscreen);
  setPressed(el.battery, !!state.saveBattery);
  markGroup(document.getElementById("garland-presets"), "preset", state.garlandPreset);
  markGroup(document.getElementById("tree-placement"), "place", state.christmasTreePlacement);
  markGroup(document.getElementById("plow-styles"), "plow", state.plowStyle);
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

function commit(patch) {
  Object.assign(state, clampSnowConfig({ ...state, ...patch }));
  render();
  if (!invoke) return;
  const enabledChanged = Object.prototype.hasOwnProperty.call(patch, "enabled");
  const interactiveChanged = Object.prototype.hasOwnProperty.call(patch, "interactiveMode");
  if (enabledChanged) {
    invoke("set_snow_enabled", { enabled: !!state.enabled }).then(applyConfig).catch(() => {});
  }
  if (interactiveChanged) {
    invoke("set_snow_interactive", { enabled: !!state.interactiveMode }).catch(() => {});
  }
  const rest = { ...patch };
  delete rest.enabled;
  delete rest.interactiveMode;
  if (Object.keys(rest).length) {
    invoke("update_snow_config", { patch: rest }).then(applyConfig).catch(() => {});
  }
}

function bindToggle(node, key) {
  node?.addEventListener("click", () => commit({ [key]: !state[key] }));
}

bindToggle(el.enabled, "enabled");
bindToggle(el.windows, "snowOnWindows");
bindToggle(el.dock, "snowOnDock");
bindToggle(el.garlands, "garlandsEnabled");
bindToggle(el.trees, "christmasTreesEnabled");
bindToggle(el.autoClear, "autoClear");
bindToggle(el.interactive, "interactiveMode");
bindToggle(el.audio, "audioEnabled");
bindToggle(el.avoid, "avoidFullscreen");
bindToggle(el.battery, "saveBattery");

el.flakes?.addEventListener("input", () => commit({ targetFlakes: Number(el.flakes.value) }));
el.wind?.addEventListener("input", () => commit({ windBias: Number(el.wind.value) }));
el.depth?.addEventListener("input", () => commit({ driftDepth: Number(el.depth.value) }));
el.volume?.addEventListener("input", () => commit({ audioVolume: Number(el.volume.value) / 100 }));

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
document.getElementById("plow-styles")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-plow]");
  if (!button) return;
  commit({ plowStyle: Number(button.dataset.plow) });
});

document.body.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button || !invoke) return;
  invoke("trigger_snow_action", { action: button.dataset.action }).catch(() => {});
});

document.getElementById("snow-close")?.addEventListener("click", () => {
  if (invoke) invoke("close_snow_panel").catch(() => {});
});

document.getElementById("snow-source")?.addEventListener("click", () => {
  if (invoke) invoke("open_external_url", { url: "https://github.com/zeyu-snowtale/SnowTale" }).catch(() => {});
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && invoke) invoke("close_snow_panel").catch(() => {});
});

listen("snow-config-changed", (event) => applyConfig(event?.payload));
listen("snow-env-changed", (event) => applyEnv(event?.payload));

if (invoke) {
  invoke("get_snow_config").then(applyConfig).catch(() => {});
  invoke("get_snow_environment").then(applyEnv).catch(() => {});
}

if (new URLSearchParams(location.search).get("expand") === "1") {
  const sheet = document.getElementById("snow-sheet");
  if (sheet) {
    sheet.style.maxHeight = "none";
    sheet.style.overflow = "visible";
  }
}

render();
