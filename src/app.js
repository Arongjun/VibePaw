// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import { SKINS, resolveSkinId } from "./pet/skins.js";
import { createLiveCat } from "./pet/live3d.js";
import { bindPetSnow } from "./pet-snow.js";
import { inputCheckCopy } from "./input-check.js";
import { classifyPetRelease, createPetDragMotion, PET_SETTLE_DURATION_MS, PET_SETTLE_FRAMES } from "./pet-gesture.js";
import { EDGE_RELEASE_GAP_DIP, planPetEdgeDock } from "./pet-edge-dock.js";
import { HIT_BYTES, alphaHitAt, createVisibleHitReader, createPetContextPress } from "./pet-visible-click.js";
import { buildShareCaption, computeVibeAchievements, createStatsTracker, formatTokens, renderVibeCardDataUrl } from "./vibe-card.js";
import { createSfxEngine } from "./sfx.js";
import { normalizeTheme } from "./pet/theme-kit.js";
import {
  MAX_BLUEPRINT_JSON_BYTES,
  PLAZA_PUBLIC_URL,
  WORKSHOP_PUBLIC_URL,
  buildWorkshopShareUrl,
  decodePetInput,
  InvalidBodyArchetypeError,
  extractPlazaCode,
  normalizeAgentPetBlueprint,
  normalizePetBlueprint,
} from "./pet/pet-blueprint.js";
import { createStarPromptController } from "./star-prompt.js";
import { createEncourageEngine } from "./encourage-engine.js";
import { applySkinPickerDOM } from "./skin-picker.js";
import {
  applyAutostartDOM,
  createAutostartController,
  formatAutostartError,
  getAutostartCopy,
  resolveAutostartLocale,
} from "./autostart-ui.js";
import {
  createAutostartNudgeController,
  shouldShowMenuAutostartNudge,
  shouldTriggerAutostartBubble,
} from "./autostart-nudge.js";
import {
  buildAiToolsMenuEntries,
  filterEnabledAiStatuses,
  getAiToolColor,
  readDisabledAiToolsState,
  saveDisabledAiTools,
  toggleDisabledAiTool,
} from "./ai-tools.js";
import {
  BASE_H,
  BASE_W,
  MAX_SCALE,
  MIN_SCALE,
  computeAiPillLayoutMode,
  computeBubbleHorizontalLayout,
  computeHudVerticalLayout,
  computeStageLayout,
  computeSteadyHudAnchor,
  HUD_STACK_GAP,
  placeReminderAbovePet,
  TOP_EDGE_PAD,
  windowSizeForScale,
} from "./hud-layout.js";
import { createRatePresenter } from "./ai-rate.js";
import { applyStartupAiMonitor, getSafeLocalStorage, readStartupScalar, readStorageItem } from "./safe-storage.js";
import { applyPetUiTheme, getPetUiTheme } from "./pet-theme.js";
import { DEFAULT_PET_ID, hasPriorInstallStorage, readSavedSkinId, resolveBootSkinId } from "./default-pet.js";
import { syncShortcutHints } from "./shortcut-hints.js";
import { consumeLegacyPresenceReminder, createPresenceSaver, isPresenceEnabled, legacyPresenceReminderDueAt, presenceSaveErrorText, PRESENCE_DETAILS, PRESENCE_RETRY_LABEL, stopLegacyPresenceReminders } from "./presence-ui.js";
import {
  createUpdaterScheduler,
  getUpdateCheckedAtMs,
  isUpdateInfoError,
  shouldCheckOnMenuClick,
} from "./updater-scheduler.js";

// 必须在 createStatsTracker / createStarPromptController 等首次写入 vibepaw.* 之前取快照，
// 否则全新安装会被误判为“老用户升级”而回落到旧默认迪莫。
// localStorage 的 getter 本身可能抛 SecurityError；读不到时用空存储，避免模块加载崩溃。
const INERT_LOCAL_STORAGE = {
  getItem() { return null; },
  setItem() {},
  removeItem() {},
  key() { return null; },
  get length() { return 0; },
};
const SAFE_LOCAL_STORAGE = getSafeLocalStorage();
const BOOT_STORAGE = SAFE_LOCAL_STORAGE || INERT_LOCAL_STORAGE;
const BOOT_HAD_PRIOR_INSTALL = hasPriorInstallStorage(SAFE_LOCAL_STORAGE);

const PET_CX = 250;
const PET_CY = 206;
const GITHUB_URL = "https://github.com/Arongjun/VibePaw";

const canvas = document.getElementById("stage");
let canvas3d = document.getElementById("stage3d");
const keyBadge = document.getElementById("key-badge");
const aiBar = document.getElementById("ai-bar");
const petBubbleEl = document.getElementById("pet-bubble");
const updateToastEl = document.getElementById("update-toast");
const dropHintEl = document.getElementById("drop-hint");
const themeFileInput = document.getElementById("theme-file-input");
const stats = createStatsTracker({ storage: BOOT_STORAGE });
const sfx = createSfxEngine();
const starPrompt = createStarPromptController({ storage: BOOT_STORAGE });
const autostartNudge = createAutostartNudgeController({ storage: BOOT_STORAGE });
const encourage = createEncourageEngine({
  onMilestoneRecorded: (id) => stats.recordMilestone(id),
  storage: BOOT_STORAGE,
});
const sessionStartedAt = performance.now();
let sessionPets = 0;
let userSwitchedSkin = false;
let peakKpmRefreshedInSession = false;
let activeBubbleKind = null;
let inputCheck = null;
let petBubbleHovered = false;
let petBubbleDurationMs = 0;
let petBubbleOnTimeout = null;
let lastExternalBubbleAt = -1e9;
let lastFocusPointerRecordAt = -1e9;
const isObsMode =
  location.pathname === "/obs" ||
  location.pathname === "/obs/" ||
  new URLSearchParams(location.search).get("obs") === "1";
const ctx = canvas.getContext("2d", { alpha: true });
let live = null;

const T = window.__TAURI__;
const invoke = T?.core?.invoke ?? (async () => {});
const listen = T?.event?.listen ?? (async () => () => {});
// 让原生命中层知道主 WebView 仍在处理事件。页面卡死时由 Rust 看门狗释放
// 遗留的鼠标按下锁存，避免宠物窗口长期保持非穿透状态。
let inputHeartbeatTimer = 0;
if (T && !isObsMode) {
  const beat = () => { void invoke("input_heartbeat").catch(() => {}); };
  beat();
  inputHeartbeatTimer = window.setInterval(beat, 900);
  window.addEventListener("pagehide", () => {
    if (inputHeartbeatTimer) window.clearInterval(inputHeartbeatTimer);
    inputHeartbeatTimer = 0;
  }, { once: true });
}
let petSnowActive = false;
const petReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
if (T && !isObsMode) {
  void bindPetSnow(listen, invoke, (active) => { petSnowActive = active; });
}
const isMacPlatform = /Mac/i.test(navigator.platform || navigator.userAgent);
const autostartLocale = resolveAutostartLocale();
const autostartCopy = getAutostartCopy(autostartLocale);
let traySyncTimer = 0;

const DEFAULT_SKIN_ID = DEFAULT_PET_ID;
const DEFAULT_SKIN_INDEX = Math.max(0, SKINS.findIndex((s) => s.id === DEFAULT_SKIN_ID));

/* ---------------- 状态 ---------------- */
const S = {
  t: 0,
  pressed: new Set(),
  liveHeld: new Set(),
  hearts: [],
  stars: [],
  puffs: [],
  lastPuffAt: -1e9,
  wasStriking: false,
  sleep: 0,
  sleepRaw: 0,
  squint: 0,
  close: 0,
  blinkTimer: 2.5,
  blinkPhase: 0,
  bobY: 0,
  bobV: 0,
  tilt: 0,
  tiltV: 0,
  mouseLeft: false,
  mouseRight: false,
  lastInput: performance.now(),
  headHover: false,
  pointer: null,
  skinIndex: DEFAULT_SKIN_INDEX,
  showKeyboard: true,
  privacy: false,
  sfxEnabled: false,
  peekSide: null,     // null | "left" | "right"
  peekViewport: null, // work area projected into the existing 3D canvas on a Windows drop
  peekFaceHit: null,
  peekDetachPending: false,
  peekPopped: false,
  peekHover: false,
  peekToggleAt: -1e9,
  peekListening: false,
  rhythmBeat: 0,
  rhythmSide: 1,
  prePeekPos: null,
  customTheme: null,
  customPets: [],
  activeCustomPetId: null,
  activeCustomPet: null,
  agentApi: { enabled: false, port: 27520, hasToken: false },
  locked: false,
  aiEnabled: true,
  aiMonitorConfirmed: false,
  aiDisabledToolsOk: false,
  aiDisabledTools: new Set(),
  aiRawStatuses: [],
  aiStatuses: [],
  menuAiOpen: false,
  menuAiToolsOpen: false,
  aiCelebrateAt: 0,
  aiCelebrateUntil: -1e9,
  aiWaitSince: -1e9,
  aiBarAnimUntil: -1e9,
  passwordShield: false,
  mcpWaveUntil: -1e9,
  mcpGrumpyUntil: -1e9,
  mcpAiMap: new Map(),
  appVersion: "1.9.10",
  updateInfo: null, // { available, version, message, checking, installing, percent }
  uiScale: 1,
  menuOpen: false,
  permission: true,
  permGuideOpen: false,
  updaterModalOpen: false,
  autostartSilent: false,
  leanX: 0,
  headTilt: 0,
  headNod: 0,
  lastSide: -1,
  energy: 0,
  lastMouseMove: -1e9,
  lastKeyAt: -1e9,      // 仅键盘（不含鼠标/触摸）
  lastStrikeAt: -9,
  // —— 打字律动（groove 系统）——
  recentKeys: [],       // 近 950ms 击键时刻
  typingEnergy: 0,      // 0..1 打字强度
  groovePhase: 0,       // 摇摆振荡相位
  sway: 0, swayVel: 0,  // 身体左右摇摆弹簧（-1.2..1.2）
  rock: 0, rockVel: 0,  // 击键晃动弹簧（-1..1）
  hunch: 0,             // 打字专注低头（0..1）
  hop: 0,               // 击键身体小跳
  kbBounce: 0,          // 键盘下沉弹回
  keyBias: 0,           // 最近键的横向偏置 -1..1
  earKick: 0,           // 击键耳抖
  wakeAt: -1e9,         // 唤醒时刻（抖动一下）
  act: null, actUntil: 0, nextActAt: 0,   // 待机随机小动作
  mouseOff: { x: 0, y: 0 },   // 画中鼠标的平滑跟动偏移
  mouseOffT: { x: 0, y: 0 },  // 目标偏移（由全局光标位置驱动）
  mon: null,            // 主显示器尺寸缓存（归一化光标用）
  screenPtr: null,      // 屏幕归一化光标 { x: -1..1, y: -1..1 }（供右下角停靠与 OBS 融合跟随）
  screenPtrAt: -1e9,
};

const SKIN = () => SKINS[S.skinIndex];

const KEY_BADGE_TEXT = {
  ret: "⏎", shift: "⇧", cmd: "⌘", ctrl: "ctrl", alt: "alt",
  del: "⌫", space: "space", tab: "tab", caps: "caps", esc: "esc",
};
const keyBadgeTimers = { L: 0, R: 0 };
const KEY_BADGE_LIFT = 34;
let keyBadgeSide = null;
let keyBadgeUntil = 0;
let keyBadgePoint = null;
let keyBadgeExitTimer = 0;
function hideKeyBadge() {
  clearTimeout(keyBadgeTimers.L);
  clearTimeout(keyBadgeTimers.R);
  const shown = !!keyBadgeSide;
  keyBadgeSide = null;
  keyBadgeUntil = 0;
  keyBadgePoint = null;
  // 没在显示时不播退场动画，否则会闪出上一次的白块
  if (!keyBadge || !shown) return;
  clearTimeout(keyBadgeExitTimer);
  keyBadge.classList.remove("show");
  keyBadge.classList.add("leaving");
  keyBadgeExitTimer = setTimeout(() => {
    keyBadge.classList.remove("leaving");
  }, 520);
}
function positionKeyBadge() {
  if (!keyBadge || !keyBadgePoint) return;
  const p = keyBadgePoint;
  const w = keyBadge.offsetWidth || 20;
  const h = keyBadge.offsetHeight || 20;
  const left = Math.max(2, Math.min(p.x - w / 2, window.innerWidth - w - 2));
  const restTop = Math.max(2, Math.min(p.y - h / 2, window.innerHeight - h - 2));
  const lift = restTop - Math.max(2, restTop - KEY_BADGE_LIFT);
  keyBadge.style.left = left + "px";
  keyBadge.style.top = restTop + "px";
  keyBadge.style.setProperty("--key-badge-lift", `-${lift}px`);
}
function applyStage3dRect() {
  if (!canvas3d) return;
  const stageW = S.stageW || Math.round(BASE_W * (S.uiScale || 1));
  const stageH = S.stageH || Math.round(BASE_H * (S.uiScale || 1));
  canvas3d.style.left = `${S.offX || 0}px`;
  canvas3d.style.top = `${S.offY || 0}px`;
  canvas3d.style.width = `${stageW}px`;
  canvas3d.style.height = `${stageH}px`;
}
function fromStage3dPoint(p) {
  return p ? { x: p.x + (S.offX || 0), y: p.y + (S.offY || 0) } : null;
}
function toStage3dPoint(p) {
  return p ? { x: p.x - (S.offX || 0), y: p.y - (S.offY || 0) } : null;
}
function flashKeyBadge(label, side, point) {
  if (!keyBadge || S.privacy || !SKIN().live3d) return;
  const text = KEY_BADGE_TEXT[label] || (label.length === 1 ? label.toUpperCase() : label);
  keyBadge.textContent = text;
  keyBadge.style.fontSize = text.length > 3 ? "8px" : text.length > 1 ? "9px" : "10px";
  keyBadgeSide = side;
  keyBadgeUntil = performance.now() + 900;
  keyBadgePoint = fromStage3dPoint(point || live?.pawPoint?.(side) || null);
  positionKeyBadge();
  clearTimeout(keyBadgeExitTimer);
  keyBadge.classList.remove("show", "leaving");
  void keyBadge.offsetWidth;
  keyBadge.classList.add("show");
}

function scheduleKeyBadge(label, side, delay, point) {
  if (!keyBadge || S.privacy || !SKIN().live3d) return;
  if (keyBadgeSide && keyBadgeSide !== side) hideKeyBadge();
  clearTimeout(keyBadgeTimers[side]);
  keyBadgeTimers[side] = setTimeout(() => flashKeyBadge(label, side, point), Math.max(0, delay || 0));
}

function updateKeyBadge(now) {
  if (!keyBadge) return;
  if (!keyBadgeSide || now >= keyBadgeUntil) {
    if (keyBadgeSide) hideKeyBadge();
  }
}
const clampNum = (v, a, b) => Math.max(a, Math.min(b, v));
const easeDt = (dt, k) => 1 - Math.exp(-dt * k);

/* ---------------- 尺寸 ---------------- */
function fit() {
  const w = window.innerWidth || document.documentElement.clientWidth || BASE_W;
  const h = window.innerHeight || document.documentElement.clientHeight || BASE_H;
  if (!w || !h) return;
  const maxDpr = document.documentElement.dataset.perf === "low" ? (w <= 380 ? 2 : 1.5) : 2;
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  const targetW = Math.round(w * dpr);
  const targetH = Math.round(h * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  canvas.style.width = w + "px";
  canvas.style.height = h + "px";
  const layout = computeStageLayout(w, h);
  S.uiScale = layout.scale;
  S.offX = Math.round(layout.offX);
  S.offY = Math.round(layout.offY);
  S.stageW = Math.round(layout.stageW);
  S.stageH = Math.round(layout.stageH);
  document.body.classList.toggle("compact-hud", w <= 300);
  document.body.classList.toggle("mini-hud", w <= 236);
  applyStage3dRect();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.translate(S.offX, S.offY);
  ctx.scale(S.uiScale, S.uiScale);
  if (live) live.resize();
  layoutTopHud();
}
window.addEventListener("resize", fit);

/* ---------------- 事件 ---------------- */
const CODE_LABEL = {
  Escape: "esc", Tab: "tab", CapsLock: "caps", Backspace: "del", Enter: "ret",
  Space: "space", ShiftLeft: "shift", ShiftRight: "shift",
  ControlLeft: "ctrl", ControlRight: "ctrl", AltLeft: "alt", AltRight: "alt",
  MetaLeft: "cmd", MetaRight: "cmd",
  Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]",
  Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".",
  Slash: "/", Backquote: "`",
  ArrowLeft: "←", ArrowUp: "↑", ArrowRight: "→", ArrowDown: "↓",
};

function codeToLabel(code) {
  if (!code) return "";
  if (CODE_LABEL[code]) return CODE_LABEL[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code.toLowerCase();
  return "";
}

const KEY_BIAS_LEFT = new Set([
  "`", "1", "2", "3", "4", "5", "6", "esc",
  "tab", "q", "w", "e", "r", "t",
  "caps", "a", "s", "d", "f", "g",
  "shift", "z", "x", "c", "v", "b",
  "ctrl", "alt", "cmd",
]);
const KEY_BIAS_RIGHT = new Set([
  "7", "8", "9", "0", "-", "=", "del",
  "y", "u", "i", "o", "p", "[", "]", "\\",
  "h", "j", "k", "l", ";", "'", "ret",
  "n", "m", ",", ".", "/",
]);
function keyBiasOf(label) {
  if (KEY_BIAS_LEFT.has(label)) return -0.55;
  if (KEY_BIAS_RIGHT.has(label)) return 0.55;
  return 0;
}

function isKeyboardVisible() {
  return S.showKeyboard && (!S.peekSide || S.peekPopped);
}

function isPeekingHidden() {
  return !!S.peekSide && !S.peekPopped && !S.menuOpen;
}

function releaseKey(label) {
  if (!label) return;
  S.pressed.delete(label);
  S.liveHeld.delete(label);
  if (live && SKIN().live3d) live.release(label);
}

function releaseAllLiveKeys() {
  if (live && SKIN().live3d) {
    const held = new Set([...S.pressed, ...S.liveHeld]);
    for (const lbl of held) live.release(lbl);
  }
  S.pressed.clear();
  S.liveHeld.clear();
  hideKeyBadge();
}

function pressKey(label, x) {
  if (S.passwordShield) return;
  // 贴边待机时只要用户开启了键盘显示，敲击任意键即平滑滑出并召出 3D 键鼠陪打字；停敲约 3.6 秒后自动收键盘退回屏边
  if (S.peekSide && S.showKeyboard) {
    popPeekTemporarily(3600);
  }
  if (!label) {
    // 未识别的键也给一点反应
    S.bobV -= isKeyboardVisible() ? 34 : 16;
    S.lastInput = performance.now();
    wakeFrame();
    return;
  }
  if (S.pressed.has(label)) return;
  S.pressed.add(label);
  const keyRes = stats.recordKey();
  if (keyRes?.peakRefreshed) peakKpmRefreshedInSession = true;
  trackFocusActivity();
  wakeFrame();

  const t = performance.now();
  const kbVisible = isKeyboardVisible();
  const peeking = isPeekingHidden();
  S.lastInput = t;
  S.lastKeyAt = t;
  if (S.sleep > 0.4) S.wakeAt = t;   // 睡醒抖一下

  // 贴边躲猫猫或隐藏键盘时：不触发“空打字”挥爪，改为可爱的探头倾听 + 节奏点头律动
  if (!kbVisible) {
    if (S.sfxEnabled && !S.privacy) sfx.playKey(label);
    S.recentKeys.push(t);
    S.groovePhase += 0.95;
    const bias = keyBiasOf(label);
    const side = bias !== 0 ? Math.sign(bias) : -(S.rhythmSide || 1);
    S.rhythmSide = side;
    S.rhythmBeat = Math.min(1, (S.rhythmBeat || 0) + 0.62);
    if (peeking && !S.peekListening) {
      S.peekListening = true;
      document.body.classList.add("peek-listening");
    }
    S.hop = Math.min(0.36, (S.hop || 0) + 0.16);
    S.bobV -= 14;
    S.keyBias = bias;
    S.swayVel += side * 0.42;
    S.lastSide = side;
    if (Math.random() < 0.28) S.earKick = side;
    setTimeout(() => S.pressed.delete(label), 110);
    return;
  }

  const livePress = live && SKIN().live3d ? live.press(label) : null;
  if (livePress && !livePress.strike) S.liveHeld.add(label);
  const onStrike = !!livePress?.strike;
  if (!onStrike && S.sfxEnabled && !S.privacy) sfx.playKey(label);
  if (livePress?.side && !onStrike) scheduleKeyBadge(label, livePress.side, livePress.delay, livePress.point);

  if (onStrike) {
    if (t - S.lastPuffAt > 420) {
      S.lastPuffAt = t;
      spawnPuffs(2);
    }
    S.bobV -= 18;
    setTimeout(() => S.pressed.delete(label), 110);
    return;
  }

  // 打字律动：记录节奏、给摇摆/晃动弹簧一脚
  S.recentKeys.push(t);
  S.groovePhase += 1.22;
  S.hop = Math.min(1.15, S.hop + 0.62);
  S.kbBounce = Math.min(1, S.kbBounce + 0.45);
  if (Math.random() < 0.16) S.earKick = (Math.random() < 0.5 ? -1 : 1);
  const energy = Math.min(1, S.recentKeys.length / 7);

  // 弹跳与倾斜律动
  S.bobV -= 40;
  S.tiltV += ((x ?? PET_CX) - PET_CX) * 0.014 + (Math.random() - 0.5) * 2.4;
  const side = livePress?.side === "L" ? -1 : livePress?.side === "R" ? 1 : (keyBiasOf(label) < 0 ? -1 : 1);
  S.keyBias = keyBiasOf(label);
  S.rockVel += side * (1.2 + energy * 0.9);
  S.swayVel += (S.keyBias * 2.1 + Math.cos(S.groovePhase) * 1.65) * (0.9 + energy * 0.45);
  S.lastSide = side;

  setTimeout(() => S.pressed.delete(label), 110);
}

listen("pet-input", (e) => {
  const p = e.payload;
  if (p.kind === "reset-keyboard") {
    releaseAllLiveKeys();
    wakeFrame();
    return;
  }
  if (p.kind === "reset-pointer") {
    petContextPress.cancel();
    pressGeneration += 1;
    cancelPetLanding();
    S.mouseLeft = S.mouseRight = false;
    if (downAt || dragging) endPress(true);
    wakeFrame();
    return;
  }
  touchPresenceActivity();
  if (p.kind === "keydown") {
    const previous = S.lastKeyAt;
    pressKey(p.label);
    // Only a fresh activity accepted by the pet counts. Never copy the key.
    if (inputCheck && inputCheck.keyAt == null && S.lastKeyAt !== previous) {
      inputCheck.keyAt = S.lastKeyAt;
      refreshInputCheck();
    }
  } else if (p.kind === "keyup") {
    releaseKey(p.label);
  } else if (p.kind === "mousedown") {
    // 点的是猫自己（窗口内）或正在操作菜单，不当成用鼠标
    if (downAt || S.menuOpen || performance.now() - (S.localPressAt || -1e9) < 400) return;
    if (p.button === "left") S.mouseLeft = true;
    if (p.button === "right") S.mouseRight = true;
    S.lastInput = performance.now();
    S.lastMouseMove = performance.now();
    if (!S.passwordShield) {
      stats.recordClick();
      trackFocusActivity();
    }
    S.bobV -= 22;
    wakeFrame();
  } else if (p.kind === "mouseup") {
    if (p.button === "left" && (downAt || dragging)) endPress();
    if (p.button === "left") S.mouseLeft = false;
    if (p.button === "right") S.mouseRight = false;
    wakeFrame();
  } else if (p.kind === "ready") {
    S.permission = true;
    hidePermissionTip();
    scheduleTraySync();
  }
});

listen("pet-pointer", (e) => {
  const p = e.payload;
  touchPresenceActivity();
  if (inputCheck && !inputCheck.pointer && S.pointer && !S.menuOpen && !dragging && !downAt
      && Number.isFinite(p.x) && Number.isFinite(p.y)
      && (p.x !== S.pointer.x || p.y !== S.pointer.y)) {
    inputCheck.pointer = true;
    refreshInputCheck();
  }
  S.pointer = p;
  if (dragging && dragOrigin) {
    petDragMotion.observe(p, performance.now());
    queueDragMove(
      dragOrigin.windowX + p.x - dragOrigin.pointerX,
      dragOrigin.windowY + p.y - dragOrigin.pointerY,
    );
    return;
  }
  if (S.winPos && !dragging) {
    S.ptrLocal = { x: p.x - S.winPos.x, y: p.y - S.winPos.y };
    S.ptrAt = performance.now();
  }
  if (downAt || dragging || S.menuOpen) return;
  const nowPtr = performance.now();
  S.lastMouseMove = nowPtr;
  trackFocusActivity({ isPointerMove: true });
  // 画中鼠标跟随全局光标位置小范围挪动（归一化到主显示器，参考 KuroCat (nx-0.5)*32）
  if (S.mon && S.mon.w > 0 && S.mon.h > 0) {
    const nx = (p.x - S.mon.x) / S.mon.w;
    const ny = (p.y - S.mon.y) / S.mon.h;
    S.mouseOffT.x = clampNum((nx - 0.5) * 30, -15, 15);
    S.mouseOffT.y = clampNum((ny - 0.5) * 18, -9, 9);
    S.screenPtr = { x: clampNum(nx * 2 - 1, -1, 1), y: clampNum(ny * 2 - 1, -1, 1) };
    S.screenPtrAt = nowPtr;
  }
  wakeFrame();
});

// 浏览器预览/窗口内直接移动鼠标时也刷新窗口本地指针坐标，确保头部实时跟随
window.addEventListener("mousemove", (e) => {
  if (dragging) return;
  S.ptrLocal = { x: e.clientX, y: e.clientY };
  S.ptrAt = performance.now();
  wakeFrame();
});

// High-P1：Tauri 事件只承载纯唤醒信号，指令一律经 main 专属 `take_pending_*` 命令取回，
// 任何窗口伪造的事件都不携带可复用秘密，也无法驱动本窗口。
function dispatchPetCommand(cmd) {
  if (typeof cmd !== "string" || !cmd) return;
  if (cmd === "action:open-menu") {
    if (S.menuOpen) closeMenu();
    else openMenu(BASE_W * 0.5, BASE_H * 0.5);
    return;
  }
  if (cmd.startsWith("skin:")) {
    userSwitchedSkin = true;
    switchSkin(cmd.slice(5));
  } else if (cmd === "toggle:keyboard") {
    S.showKeyboard = !S.showKeyboard;
    S.peekToggleAt = performance.now();
    if (!S.showKeyboard) releaseAllLiveKeys();
    wakeFrame();
  } else if (cmd === "toggle:privacy") {
    if (T) {
      invoke("set_bridge_privacy", { enabled: !S.privacy }).catch(console.error);
      return;
    }
    S.privacy = !S.privacy;
    syncSfxGuards();
    if (S.privacy) hideKeyBadge();
    renderAiBar();
    renderAiMenuList();
  } else if (cmd === "toggle:sfx") {
    setSfxEnabled(!S.sfxEnabled);
  } else if (cmd === "toggle:peek") {
    togglePeekMode();
  } else if (cmd === "action:cursor-studio") {
    if (T) invoke("open_cursor_studio").catch(() => {});
  } else if (cmd === "action:vibe-card" || cmd.startsWith("action:vibe-card:")) {
    const themeArg = cmd.includes(":light") ? "light" : cmd.includes(":dark") ? "dark" : null;
    const nextAngle = cmd.endsWith(":next");
    generateVibeCard(null, themeArg, nextAngle);
  } else if (cmd === "action:quota-widget") {
    if (T) invoke("open_quota_widget", { mode: "card" }).catch(() => {});
  } else if (cmd === "action:widget-guide") {
    if (T) invoke("open_quota_widget", { mode: "guide" }).catch(() => {});
  } else if (cmd === "action:vibe-widget") {
    if (T) invoke("open_vibe_widget", { alwaysOnTop: null }).catch(() => {});
  } else if (cmd === "action:both-widgets") {
    if (T) invoke("open_both_desktop_widgets").catch(() => {});
  } else if (cmd === "action:workshop-paste") {
    importWorkshopFromClipboard();
  } else if (cmd === "action:theme-import") {
    openNativeImportPicker();
  } else if (cmd === "toggle:ai") {
    setAiMonitorEnabled(!S.aiEnabled);
  } else if (cmd.startsWith("encourage:")) {
    setEncourageMode(cmd.slice(10));
  } else if (cmd === "toggle:break-reminder") {
    setBreakReminder(!encourage.getPrefs().breakReminder);
  } else if (cmd === "toggle:lock") {
    S.locked = !S.locked;
    invoke("set_lock", { locked: S.locked });
  } else if (cmd.startsWith("scale:")) {
    applyScale(parseFloat(cmd.slice(6)));
  } else if (cmd === "action:recenter") {
    recenter();
  } else if (cmd === "action:obs-copy") {
    copyObsUrl();
  } else if (cmd === "action:mcp-copy") {
    copyMcpConfig();
  } else if (cmd === "action:perms") {
    checkPermission(true).finally(() => {
      updateMenuState();
      scheduleTraySync(0);
    });
  } else if (cmd === "action:update") {
    handleUpdateAction();
  }
  updateMenuState();
  scheduleTraySync();
}

async function drainPendingMainActions() {
  if (!T) return;
  const items = await invoke("take_pending_main_actions").catch(() => []);
  if (!Array.isArray(items)) return;
  for (const a of items) {
    if (!a || typeof a !== "object") continue;
    if (a.kind === "command") {
      dispatchPetCommand(a.command);
    } else if (a.kind === "menu_action" && typeof a.act === "string" && a.act) {
      handleMenuAction(a.act, a);
    }
  }
}

listen("pet-pending-action", () => {
  drainPendingMainActions();
});

listen("ai-status", (e) => {
  applyAiStatuses(Array.isArray(e.payload) ? e.payload : []);
});

listen("pet-privacy-shield", (e) => {
  setPasswordShield(!!e.payload?.active);
});

listen("pet-mcp-pending", () => {
  if (!T) return;
  invoke("take_pending_pet_mcp_actions")
    .then((items) => {
      if (!Array.isArray(items)) return;
      for (const mcpPayload of items) {
        handleMcpPayload(mcpPayload);
      }
    })
    .catch(() => {});
});

listen("presence-changed", (e) => applyPresenceSettings(e?.payload));

listen("agent-api-changed", (e) => {
  const st = e?.payload;
  if (!st || typeof st !== "object") return;
  S.agentApi = {
    enabled: !!st.enabled,
    port: Number(st.port) || S.agentApi?.port || 27520,
    hasToken: !!st.hasToken,
  };
  updateMenuState();
});

listen("update-progress", (e) => {
  const p = e.payload || {};
  S.updateInfo = {
    ...(S.updateInfo || {}),
    installing: !p.finished,
    checking: false,
    phase: p.phase || (p.finished ? "restarting" : "downloading"),
    percent: p.percent,
    error: false,
    message:
      p.phase === "opened"
        ? "安装界面已打开，请拖入「应用程序」"
        : p.phase === "restarting"
          ? "安装完成，正在重启…"
          : S.updateInfo?.message,
  };
  updateMenuState();
  scheduleTraySync(40);
});

listen("update-status", (e) => {
  const res = e.payload;
  if (!res) return;
  const isError = isUpdateInfoError(res);
  S.updateInfo = {
    ...res,
    checking: false,
    checked: true,
    error: isError,
    checkedAt: getUpdateCheckedAtMs(res) ?? Date.now(),
  };
  updateScheduler?.notifyExternalResult(S.updateInfo);
  updateMenuState();
  scheduleTraySync(40);
});

function renderInlineAutostartNudgeBanner(autoSt = autostartCtrl.getState()) {
  const bannerEl = document.getElementById("autostart-nudge-banner");
  if (!bannerEl) return;
  const nudgeSt = autostartNudge.reload();
  const show = shouldShowMenuAutostartNudge({
    supported: autoSt?.supported !== false,
    autostartEnabled: !!autoSt?.enabled,
    dismissed: !!nudgeSt.dismissed,
  });
  bannerEl.hidden = !show;
}

const autostartCtrl = createAutostartController({
  invoke,
  isDesktop: !!T,
  locale: autostartLocale,
  onChange: (st) => {
    applyAutostartDOM({
      btnEl: document.getElementById("menu-autostart"),
      labelEl: document.getElementById("autostart-label"),
      noticeEl: document.getElementById("autostart-notice"),
      state: st,
    });
    renderInlineAutostartNudgeBanner(st);
    if (st?.enabled && activeBubbleKind === "autostart-nudge") {
      hidePetBubble();
    }
  },
});
applyAutostartDOM({
  btnEl: document.getElementById("menu-autostart"),
  labelEl: document.getElementById("autostart-label"),
  noticeEl: document.getElementById("autostart-notice"),
  state: autostartCtrl.getState(),
});
renderInlineAutostartNudgeBanner(autostartCtrl.getState());

listen("autostart-changed", (e) => {
  autostartCtrl.applyExternalState(e.payload);
});

listen("autostart-error", (e) => {
  autostartCtrl.applyExternalError(e.payload);
  showUpdateToast({
    kind: "error",
    text: formatAutostartError(e.payload, autostartLocale),
    autoHideMs: 5200,
  });
});

listen("pet-permission", (e) => {
  const trusted = !!e.payload?.accessibility;
  const needsRelaunch = !!e.payload?.needsRelaunch;
  S.permission = trusted;
  if (trusted) {
    if (needsRelaunch) {
      if (!S.autostartSilent) showPermissionTip(null, { interactive: false });
    } else {
      hidePermissionTip();
    }
  } else if (!S.autostartSilent) {
    showPermissionTip();
  }
  updateMenuState();
});

listen("perm-guide-visibility", (e) => {
  S.permGuideOpen = !!e?.payload?.visible;
  if (S.permGuideOpen && activeBubbleKind === "autostart-nudge") {
    hidePetBubble();
  }
});

listen("updater-visibility", (e) => {
  S.updaterModalOpen = !!e?.payload?.visible;
  if (S.updaterModalOpen && activeBubbleKind === "autostart-nudge") {
    hidePetBubble();
  }
});

listen("pet-menu-closed", () => {
  if (S.menuOpen) {
    S.menuOpen = false;
    S.menuMoreOpen = false;
    S.menuAiOpen = false;
    S.menuSkinsOpen = false;
    S.menuImportOpen = false;
    S.menuAiToolsOpen = false;
    invoke("set_menu_open", { open: false }).catch(() => {});
  }
});

listen("cursor-theme-changed", (e) => {
  if (e.payload?.active) {
    setTimeout(() => maybePromptStar("delight"), 2200);
  }
});

listen("github-opened", () => {
  starPrompt.markStarred();
});

/* 浏览器本地降级 */
if (!T) {
  window.addEventListener("keydown", (e) => {
    pressKey(codeToLabel(e.code));
  });
  window.addEventListener("keyup", (e) => {
    releaseKey(codeToLabel(e.code));
  });
  window.addEventListener("mousedown", (e) => {
    if (e.button === 0) S.mouseLeft = true;
    if (e.button === 2) S.mouseRight = true;
    if (!S.passwordShield && e.target !== canvas && !e.target.closest("#menu")) {
      stats.recordClick();
      trackFocusActivity();
    }
  });
  window.addEventListener("mouseup", (e) => {
    if (e.button === 0) S.mouseLeft = false;
    if (e.button === 2) S.mouseRight = false;
  });
  window.addEventListener("mousemove", (e) => {
    S.ptrLocal = { x: e.clientX, y: e.clientY };
  });
}

/* ---------------- 窗口内交互（摸头 / 长按拖动 / 右键菜单） ---------------- */
let dragging = false;
let downAt = null;
let pressStarted = 0;
let holdTimer = 0;
let dragOrigin = null;
let dragFrame = 0;
let dragTarget = null;
let dragPeekEdge = null;
const windowsDragMoves = new Set();
const hasWindowsDock = () => !isMacPlatform && !isObsMode && !!T?.window?.availableMonitors;
let pressGeneration = 0;
let landingAnimation = null;
const petDragMotion = createPetDragMotion();
const LONG_PRESS = 300;
const liveOn = () => !!(live && SKIN().live3d);

function petHead(side, combo = 1) {
  const t = performance.now();
  sessionPets += 1;
  S.petSide = side || -1;
  S.petUntil = t + 1400;
  S.lastInput = t;
  S.squint = Math.min(1, S.squint + 0.6);
  stats.recordPet();
  if (S.sfxEnabled && !S.passwordShield && !S.privacy) sfx.playPet();
  spawnHearts(3);
  if (combo >= 3) {
    const petEv = encourage.onPetHead(
      { combo, skinId: getActiveSkinId() },
      buildEncourageContext({ wokenByEvent: true }),
    );
    if (petEv) emitEncourageBubble(petEv);
  }
  wakeFrame();
}

function cancelPetLanding() {
  if (!landingAnimation) return;
  const animation = landingAnimation;
  landingAnimation = null;
  animation.cancel();
}

function playPetLanding() {
  if (document.hidden || isObsMode || S.menuOpen || S.passwordShield || petReducedMotion?.matches
      || !liveOn() || canvas3d.hidden || typeof canvas3d.animate !== "function") return;
  cancelPetLanding();
  const animation = canvas3d.animate(PET_SETTLE_FRAMES, PET_SETTLE_DURATION_MS);
  landingAnimation = animation;
  animation.onfinish = () => {
    if (landingAnimation === animation) landingAnimation = null;
  };
}

function beginDrag() {
  if (dragging) return;
  clearTimeout(holdTimer);
  cancelPetLanding();
  dragging = true;
  dragPeekEdge = null;
  S.grabbed = true;
  S.petUntil = 0;
  S.lastInput = performance.now();
  const originGeneration = pressGeneration;
  const local = S.lastLocal || downAt;
  const point = S.winPos && local
    ? { x: S.winPos.x + local.x, y: S.winPos.y + local.y }
    : null;
  // Native dragging uses global coordinates. Mixing them with WebView-local
  // samples would look like a throw when crossing screens or DPI boundaries.
  petDragMotion.reset(T ? point : local, S.lastInput);
  if (T && S.winPos && point) {
    dragOrigin = {
      pointerX: point.x,
      pointerY: point.y,
      windowX: S.winPos.x,
      screenX: S.winPos.x * (S.winScale || 1),
      windowY: S.winPos.y,
    };
    // The face may already be partially outside the drawing area. Anchor to
    // the exposed contour at the edge, not the pointer or transparent frame.
    if (hasWindowsDock() && isPeekingHidden()) {
      const face = live?.peekFaceBounds?.();
      const stage = canvas3d.getBoundingClientRect();
      const side = S.peekSide;
      const rim = (S.peekViewport?.[side] ?? (side === "left" ? 0 : 1)) * stage.width;
      if (face && Number.isFinite(rim) && Number.isFinite(face[side])) {
        dragPeekEdge = { direction: side === "left" ? 1 : -1,
          gap: Math.abs(face[side] - rim), origin: dragOrigin.windowX };
      }
    }
  } else if (T) {
    // Do not invent a release reaction when the native fallback cannot start.
    invoke("start_drag").catch(() => {
      if (originGeneration === pressGeneration && dragging) endPress(true);
    });
  }
}

function queueDragMove(x, y) {
  if (!T) return;
  dragTarget = { x, y };
  if (dragPeekEdge) {
    const away = dragPeekEdge.direction * (x - dragPeekEdge.origin);
    if (away > 0 && dragPeekEdge.gap + away > EDGE_RELEASE_GAP_DIP) {
      dragPeekEdge = null;
      setReleasedPeek(null);
    }
  }
  if (dragFrame) return;
  dragFrame = requestAnimationFrame(() => {
    dragFrame = 0;
    if (!dragging || !dragTarget) return;
    const p = dragTarget;
    dragTarget = null;
    const move = invoke("move_window", p).catch(() => {});
    if (hasWindowsDock()) {
      windowsDragMoves.add(move);
      void move.then(() => windowsDragMoves.delete(move));
    }
  });
}

async function finishWindowsDrop(generation, release, cancelled, lastTarget, dragStartX) {
  const peekAtRelease = peekRequestGeneration;
  const current = () => generation === pressGeneration && peekAtRelease === peekRequestGeneration
    && !dragging && !downAt
    && !document.hidden && !S.locked && !S.menuOpen && !S.passwordShield;
  // Keep ordinary drag input unchanged, but measure after the last native move.
  // A quick reversal can leave its newest position queued in the current frame.
  await Promise.allSettled([...windowsDragMoves]);
  if (generation !== pressGeneration) return;
  if (!cancelled && current() && lastTarget) await invoke("move_window", lastTarget).catch(() => {});
  if (generation !== pressGeneration) return;
  if (cancelled) {
    await refreshWinPos();
    void invoke("sync_geometry").catch(() => {});
    return;
  }
  let dock = null;
  const win = T.window.getCurrentWindow();
  try {
    const [position, windowScale, monitors, outer] = await Promise.all([
      win.innerPosition(), win.scaleFactor(), T.window.availableMonitors(), win.outerPosition(),
    ]);
    if (!current()) return;
    if (Number.isFinite(windowScale) && windowScale > 0) {
      S.winScale = windowScale;
      S.winPos = { x: outer.x / windowScale, y: outer.y / windowScale };
    }
    // No approximate fallback to the window rectangle, release pointer, or a
    // stale monitor. Non-3D mode also declines automatic docking if unmeasured.
    if (liveOn() && !canvas3d.hidden && !S.peekDetachPending) dock = planPetEdgeDock({
      // A tucked body extends past the usable area. Its exposed face gives
      // the release gap until the drag exits the peek pose.
      bounds: (S.peekSide && live.peekFaceBounds?.()) || live.visiblePetBounds?.(),
      stage: canvas3d.getBoundingClientRect(),
      position, windowScale, monitors,
      dragDeltaX: Number.isFinite(dragStartX) ? outer.x - dragStartX : 0,
    });
  } catch {
    await refreshWinPos();
  }
  if (!current()) return;
  void invoke("sync_geometry").catch(() => {});
  if (dock || S.peekSide) setReleasedPeek(dock);
  if (!dock && release === "settle") playPetLanding();
}

function endPress(cancelled = false) {
  const wasDragging = dragging;
  const now = performance.now();
  const release = classifyPetRelease({
    pressed: !!downAt, dragging: wasDragging, cancelled, elapsed: now - pressStarted,
    holdMs: LONG_PRESS, gentle: petDragMotion.gentleAt(now),
  });
  if (release === "none") return;
  clearTimeout(holdTimer);
  const generation = pressGeneration;
  const lastTarget = dragTarget;
  const dragStartX = dragOrigin?.screenX;
  const hit = S.pokeArmed ? S.clickHit : null;
  const pos = S.clickPos;
  // Claim the gesture before dispatching feedback. Native and local mouseup
  // can both arrive, but either order must finish this press only once.
  S.pokeArmed = false;
  S.clickHit = null;
  S.clickPos = null;
  downAt = null;
  dragging = false;
  S.grabbed = false;
  dragOrigin = null;
  dragTarget = null;
  dragPeekEdge = null;
  petDragMotion.reset();
  if (dragFrame) {
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
  }

  if (release === "tap") {
    if (S.peekSide) setPeekMode(null);
    if (hit && liveOn()) {
      const gap = hit.part === "head" ? 950 : 1100;
      const combo = now - (S.lastClickAt || -1e9) < gap && S.lastClickPart === hit.part ? (S.clickCombo || 1) + 1 : 1;
      S.lastClickAt = now;
      S.lastClickPart = hit.part;
      S.clickCombo = combo;
      if (hit.part === "head") {
        petHead(hit.side, combo);
        if (combo >= 2) {
          if (pos) spawnStars(pos.x, pos.y, 4);
          live.poke?.("head", hit.side, combo);
        }
      } else {
        if ((hit.part === "ear" || hit.part === "body") && S.sfxEnabled && !S.passwordShield && !S.privacy) {
          sfx.playTouch(hit.part);
        }
        S.lastInput = now;
        live.poke?.(hit.part, hit.side, combo);
        if (hit.part === "ear" || hit.part === "paw") {
          if (pos) spawnStars(pos.x, pos.y, 3);
          spawnHearts(hit.part === "paw" ? 3 : 1);
        } else if (hit.part === "tail") {
          if (pos) spawnStars(pos.x, pos.y, 5);
        } else if (hit.part === "desk" || hit.part === "mouse") {
          if (pos) spawnStars(pos.x, pos.y, 2);
        } else {
          if (pos) spawnStars(pos.x, pos.y, combo >= 2 ? 6 : 3);
          if (combo >= 2) spawnHearts(4);
        }
      }
    }
  }
  if (wasDragging && hasWindowsDock()) {
    void finishWindowsDrop(generation, release, cancelled, lastTarget, dragStartX).catch(() => {});
  } else if (wasDragging) {
    refreshWinPos().then(async () => {
      if (T) void invoke("sync_geometry").catch(() => {});
      if (cancelled || generation !== pressGeneration) return;
      const area = (await getMonitorArea()) || S.mon;
      if (generation !== pressGeneration || document.hidden) return;
      if (area && S.winPos) {
        const s = S.uiScaleTarget || 1;
        const winW = BASE_W * s;
        if (S.winPos.x <= area.x + 18) {
          setPeekMode("left");
          return;
        } else if (S.winPos.x + winW >= area.x + area.w - 18) {
          setPeekMode("right");
          return;
        } else if (S.peekSide) {
          setPeekMode(null);
        }
      }
      if (release === "settle") playPetLanding();
    });
  }
}

const petContextPress = createPetContextPress();
const visibleHitReader = createVisibleHitReader(() => document.createElement("canvas"));
const EMPTY_PET_SILHOUETTE = Array(HIT_BYTES).fill(0);
let petVisibleHit = null, petVisibleBytes = null, visibleHitRig = null, visibleHitPose = "", visibleHitAt = -Infinity;
function clearPetVisibleHit() {
  petVisibleHit = petVisibleBytes = null;
  visibleHitPose = "";
  visibleHitAt = -Infinity;
  visibleHitReader.clear();
}
canvas3d.addEventListener("webglcontextlost", () => { clearPetVisibleHit(); syncHitShape(); });
canvas3d.addEventListener("webglcontextrestored", () => { clearPetVisibleHit(); wakeFrame(true); });

function isPetCanvas(target) {
  return target === canvas || target === canvas3d;
}
function visiblePetAt(clientX, clientY) {
  if (dragging || downAt || document.hidden || isObsMode) return false;
  if (!liveOn()) return true; // the legacy 2D window has its own native ellipse
  const pt = toStage3dPoint({ x: clientX, y: clientY });
  const ui = S.uiScale || 1;
  if (petVisibleHit && visibleHitRig === live) return alphaHitAt(petVisibleHit, pt.x / ui, pt.y / ui);
  return false; // a 3D renderer with no usable frame must not catch an invisible click
}
function togglePetContextMenu(clientX, clientY) {
  if (S.menuOpen) closeMenu();
  else openMenu(clientX, clientY);
}
function finishPetContext(token, x, y) {
  if (petContextPress.take(token, visiblePetAt(x, y))) togglePetContextMenu(x,y);
}
function updateVisibleHitFromFrame(now, viewport, kbVisible) {
  const pose = JSON.stringify([kbVisible, viewport, canvas3d.width, canvas3d.height]);
  const rigChanged = visibleHitRig !== live;
  if (rigChanged) {
    visibleHitRig = live;
    clearPetVisibleHit();
  }
  // No GPU readback on idle desktops or in a hidden/OBS window. Every read,
  // including a moving peek viewport, shares the same 112ms rate limit.
  const sampledAt = performance.now();
  if (document.hidden || isObsMode || sampledAt - visibleHitAt < 112) return;
  if (pose === visibleHitPose) {
    if (dragging || S.menuOpen) return;
    const pointer = S.ptrLocal && toStage3dPoint(S.ptrLocal);
    if (!pointer || now - S.ptrAt > 650 || pointer.x < -20 || pointer.y < -20 ||
        pointer.x > canvas3d.clientWidth + 20 || pointer.y > canvas3d.clientHeight + 20) return;
  }
  visibleHitPose = pose;
  visibleHitAt = sampledAt;
  const next = visibleHitReader.read(canvas3d, viewport);
  if (next) {
    petVisibleHit = next;
    petVisibleBytes = Array.from(next);
    syncHitShape();
  }
}

canvas.addEventListener("mousedown", (e) => {
  // Right presses are routed once by the window handler, not the pet/drag path.
  if (e.button === 2) return;
  if (e.button !== 0 || downAt) return;
  cancelPetLanding();
  pressGeneration += 1;
  const t = performance.now();
  wakeFrame();
  downAt = { x: e.clientX, y: e.clientY };
  S.lastLocal = { x: e.clientX, y: e.clientY };
  pressStarted = t;
  S.localPressAt = t;
  // 点在猫身上不算"主人在用鼠标"，免得猫把爪子伸去摸鼠标
  S.mouseLeft = false;
  S.lastMouseMove = -1e9;
  const hit = liveOn() ? live.hitTest(e.clientX - (S.offX || 0), e.clientY - (S.offY || 0)) : null;
  S.pokeArmed = !!hit && (hit.part === "head" || typeof live.poke === "function");
  S.clickHit = S.pokeArmed ? hit : null;
  S.clickPos = S.pokeArmed ? { x: e.clientX, y: e.clientY } : null;
  // 长按一会儿就把猫"拎起来"拖着走
  clearTimeout(holdTimer);
  holdTimer = setTimeout(() => {
    if (downAt && !dragging) beginDrag();
  }, LONG_PRESS);
});

window.addEventListener("mousemove", (e) => {
  S.ptrLocal = { x: e.clientX, y: e.clientY };
  S.lastLocal = { x: e.clientX, y: e.clientY };
  S.ptrAt = performance.now();
  wakeFrame();
  if (downAt && e.buttons === 0) {
    endPress(true);
    return;
  }
  S.headHover = false;
  if (downAt && !dragging && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) beginDrag();
  if (!T && dragging) petDragMotion.observe(S.lastLocal, S.ptrAt);
});

window.addEventListener("mouseup", (e) => {
  if (e.button === 2) {
    const token = petContextPress.current();
    const { clientX:x, clientY:y } = e;
    // Contextmenu normally arrives first; same-token fallback is for WebView2.
    if (token) setTimeout(() => finishPetContext(token,x,y),24);
    return;
  }
  if (e.button === 0) endPress();
});
window.addEventListener("blur", () => {
  petContextPress.cancel();
  cancelPetLanding();
  if (!dragging) {
    pressGeneration += 1;
    endPress(true);
  }
  if (S.menuOpen && !T) closeMenu();
});
window.addEventListener("pagehide", () => {
  petContextPress.cancel();
  pressGeneration += 1;
  cancelPetLanding();
  if (downAt || dragging) endPress(true);
});
petReducedMotion?.addEventListener?.("change", (event) => {
  if (event.matches) cancelPetLanding();
});

function spawnHearts(n) {
  let cx = PET_CX;
  let cy = 104;
  if (liveOn() && live.headPoint) {
    const p = live.headPoint();
    cx = p.x / (S.uiScale || 1);
    cy = p.y / (S.uiScale || 1) - 6;
  }
  for (let i = 0; i < n; i++) {
    S.hearts.push({
      x: cx + (Math.random() - 0.5) * 90,
      y: cy + Math.random() * 24,
      t: 0,
      vy: -22 - Math.random() * 14,
    });
  }
}

function spawnStars(clientX, clientY, n) {
  const cx = (clientX - (S.offX || 0)) / (S.uiScale || 1);
  const cy = (clientY - (S.offY || 0)) / (S.uiScale || 1);
  for (let i = 0; i < n; i++) {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.1;
    const spd = 28 + Math.random() * 44;
    S.stars.push({
      x: cx + (Math.random() - 0.5) * 14,
      y: cy + (Math.random() - 0.5) * 10,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd - 10,
      r: 3.4 + Math.random() * 2.4,
      rot: Math.random() * Math.PI,
      t: 0,
    });
  }
  if (S.stars.length > 18) S.stars.splice(0, S.stars.length - 18);
}

function drawStars(stars) {
  for (const st of stars) {
    const a = 1 - st.t;
    if (a <= 0) continue;
    const rad = st.r * (1 - st.t * 0.45);
    const inn = rad * 0.36;
    ctx.save();
    ctx.globalAlpha = a * 0.95;
    ctx.translate(st.x, st.y);
    ctx.rotate(st.rot + st.t * 1.4);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const rr = i % 2 === 0 ? rad : inn;
      if (i === 0) ctx.moveTo(Math.cos(ang) * rr, Math.sin(ang) * rr);
      else ctx.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr);
    }
    ctx.closePath();
    ctx.fillStyle = "rgba(255,212,72,0.98)";
    ctx.fill();
    ctx.restore();
  }
}

function drawHearts(hearts) {
  for (const h of hearts) {
    const a = 1 - h.t;
    if (a <= 0) continue;
    const s = 0.9 + h.t * 0.7;
    ctx.save();
    ctx.globalAlpha = a * 0.92;
    ctx.translate(h.x, h.y);
    ctx.scale(s, s);
    ctx.beginPath();
    ctx.moveTo(0, 5);
    ctx.bezierCurveTo(-8, -2, -6, -9, 0, -4.4);
    ctx.bezierCurveTo(6, -9, 8, -2, 0, 5);
    ctx.fillStyle = "rgba(255,128,160,0.95)";
    ctx.fill();
    ctx.restore();
  }
}

function spawnPuffs(n = 2) {
  let cx = PET_CX;
  let cy = 92;
  if (liveOn() && live.headPoint) {
    const p = live.headPoint();
    cx = p.x / (S.uiScale || 1);
    cy = p.y / (S.uiScale || 1) + 4;
  }
  for (let i = 0; i < n; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    S.puffs.push({
      x: cx + side * (28 + Math.random() * 14),
      y: cy + Math.random() * 10,
      vx: side * (22 + Math.random() * 14),
      vy: -24 - Math.random() * 14,
      r: 5.5 + Math.random() * 2.8,
      t: 0,
    });
  }
  if (S.puffs.length > 16) S.puffs.splice(0, S.puffs.length - 16);
}

function drawPuffs(puffs) {
  for (const pf of puffs) {
    const a = Math.sin(Math.min(1, pf.t * 4) * Math.PI * 0.5) * Math.pow(Math.max(0, 1 - pf.t), 0.72);
    if (a <= 0.01) continue;
    const rad = pf.r * (0.88 + pf.t * 0.85);
    ctx.save();
    ctx.globalAlpha = a * 0.96;
    ctx.translate(pf.x, pf.y);
    ctx.fillStyle = "rgba(255, 255, 255, 0.98)";
    ctx.strokeStyle = "rgba(255, 128, 110, 0.65)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, rad, 0, Math.PI * 2);
    ctx.arc(-rad * 0.54, rad * 0.16, rad * 0.7, 0, Math.PI * 2);
    ctx.arc(rad * 0.54, rad * 0.14, rad * 0.66, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function drawAngerMark(mood) {
  const amt = Math.max(mood.strike, Math.max(0, (mood.grumpy - 0.55) / 0.45) * 0.78);
  if (amt <= 0.04) return;
  let cx = PET_CX + 56;
  let cy = 96;
  if (liveOn() && live.headPoint) {
    const p = live.headPoint();
    const isNaiwa = live.id === "naiwa";
    const isUsagi = live.id === "usagi" || live.id === "hellokitty" || live.id === "rilakkuma" || live.id === "capybara";
    const dx = isNaiwa ? 56 : isUsagi ? 54 : 48;
    const dy = isNaiwa ? 12 : 14;
    cx = p.x / (S.uiScale || 1) + (mood.dir >= 0 ? dx : -dx);
    cy = p.y / (S.uiScale || 1) + dy;
  }
  const pulse = 1 + Math.sin(S.t * 11) * 0.09 * amt;
  const sc = (0.9 + amt * 0.34) * pulse;
  ctx.save();
  ctx.globalAlpha = Math.min(1, amt * 1.2);
  ctx.translate(cx, cy);
  ctx.scale(sc, sc);
  ctx.rotate(mood.dir >= 0 ? 0.18 : -0.18);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const pass of [
    { stroke: "rgba(255, 255, 255, 0.9)", width: 5.6 },
    { stroke: "#ff4757", width: 3.3 },
  ]) {
    ctx.strokeStyle = pass.stroke;
    ctx.lineWidth = pass.width;
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 2);
      ctx.beginPath();
      ctx.moveTo(4, -9.5);
      ctx.quadraticCurveTo(4.5, -4.5, 9.5, -4);
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();
}

function getHeadStageAnchor(dx = 46, dy = 10) {
  let cx = PET_CX + dx;
  let cy = 96 + dy;
  if (liveOn() && live.headPoint) {
    const p = live.headPoint();
    cx = p.x / (S.uiScale || 1) + dx;
    cy = p.y / (S.uiScale || 1) + dy;
  }
  return { cx, cy };
}

function drawAiWaitMark() {
  const isNaiwa = live?.id === "naiwa";
  const isUsagi = live?.id === "usagi" || live?.id === "hellokitty" || live?.id === "rilakkuma" || live?.id === "capybara";
  const { cx, cy } = getHeadStageAnchor(isNaiwa ? 54 : isUsagi ? 54 : 46, isUsagi ? 14 : 10);
  const bob = Math.sin(S.t * 6.5) * 3.5;
  const pulse = 1 + Math.sin(S.t * 7.5) * 0.08;
  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.scale(pulse, pulse);
  ctx.rotate(0.14);
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 9.6, 0, Math.PI * 2);
  ctx.fillStyle = "#f59e0b";
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.roundRect(-1.8, -5.6, 3.6, 7.0, 1.8);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 4.1, 1.85, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawShieldMark() {
  const isNaiwa = live?.id === "naiwa";
  const isUsagi = live?.id === "usagi" || live?.id === "hellokitty" || live?.id === "rilakkuma" || live?.id === "capybara";
  const { cx, cy } = getHeadStageAnchor(isNaiwa ? 52 : isUsagi ? 54 : 44, isUsagi ? 14 : 10);
  const bob = Math.sin(S.t * 4.2) * 2.2;
  ctx.save();
  ctx.translate(cx, cy + bob);
  // Crisp sky-blue padlock badge with white outline halo
  ctx.beginPath();
  ctx.arc(0, 0, 12.5, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 10.2, 0, Math.PI * 2);
  ctx.fillStyle = "#3b82f6";
  ctx.fill();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.9;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(0, -2.0, 3.1, Math.PI, 0, false);
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.roundRect(-4.6, -1.3, 9.2, 7.0, 2.0);
  ctx.fill();
  ctx.fillStyle = "#2563eb";
  ctx.beginPath();
  ctx.arc(0, 2.1, 1.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPeekBezelOverlay(side, hover, beat) {
  if (side !== "left" && side !== "right") return;
  const isLeft = side === "left";
  const edgeX = BASE_W * (S.peekViewport?.[side] ?? (isLeft ? 0 : 1));
  const cy = 265;
  const alpha = hover ? 0.24 : 0.19;
  ctx.save();
  ctx.translate(edgeX, cy);
  ctx.scale(18, 128);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, `rgba(15, 23, 42, ${alpha})`);
  g.addColorStop(0.55, `rgba(15, 23, 42, ${(alpha * 0.45).toFixed(3)})`);
  g.addColorStop(1, "rgba(15, 23, 42, 0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 1, isLeft ? -Math.PI / 2 : Math.PI / 2, isLeft ? Math.PI / 2 : Math.PI * 1.5);
  ctx.fill();
  ctx.restore();

  if (beat > 0.45) {
    const k = clampNum((beat - 0.45) / 0.55, 0, 1);
    const sx = edgeX + (isLeft ? 12 : -12);
    const sy = 258;
    const dir = isLeft ? 1 : -1;
    ctx.save();
    ctx.strokeStyle = `rgba(255, 255, 255, ${(k * 0.85).toFixed(3)})`;
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    for (let i = -1; i <= 1; i++) {
      const ang = i * 0.42;
      const r0 = 5 + (1 - k) * 4;
      const r1 = 11 + (1 - k) * 6;
      ctx.beginPath();
      ctx.moveTo(sx + dir * Math.cos(ang) * r0, sy + Math.sin(ang) * r0);
      ctx.lineTo(sx + dir * Math.cos(ang) * r1, sy + Math.sin(ang) * r1);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/* 窗口在屏幕上的位置（逻辑像素），把全局光标换算成窗口内坐标 */
async function refreshWinPos() {
  if (!T?.window?.getCurrentWindow) return;
  try {
    const w = T.window.getCurrentWindow();
    const [pos, f] = await Promise.all([w.outerPosition(), w.scaleFactor()]);
    S.winScale = f || 1;
    S.winPos = { x: pos.x / S.winScale, y: pos.y / S.winScale };
  } catch {}
}

function syncHitShape() {
  if (!T) return;
  const surfaceVisible = !document.hidden && !isObsMode;
  const silhouette = liveOn() ? ((visibleHitRig === live && petVisibleBytes) || EMPTY_PET_SILHOUETTE) : null;
  const rects = silhouette ? [] : S.peekSide && !S.peekPopped
    ? [S.peekFaceHit || (S.peekSide === "left" ? [0, 64, 200, 450] : [360, 64, 560, 450])]
    : [...(live?.hit?.rects ?? [])];
  const pushElRect = (el) => {
    const r = el.getBoundingClientRect();
    const ui = S.uiScale || 1;
    const ox = S.offX || 0;
    const oy = S.offY || 0;
    if (r.width > 1 && r.height > 1) {
      rects.push([
        (r.left - ox) / ui - 4,
        (r.top - oy) / ui - 4,
        (r.right - ox) / ui + 4,
        (r.bottom - oy) / ui + 4,
      ]);
    }
  };
  if (aiBar && !aiBar.hidden && !aiBar.classList.contains("is-yielded") && aiPillMap.size > 0) pushElRect(aiBar);
  if (petBubbleEl && !petBubbleEl.hidden && petBubbleEl.classList.contains("show")) pushElRect(petBubbleEl);
  if (updateToastEl && !updateToastEl.hidden && updateToastEl.classList.contains("show")) pushElRect(updateToastEl);
  const tipEl = document.getElementById("tip");
  if (tipEl && tipEl.classList.contains("show")) pushElRect(tipEl);
  invoke("set_hit_shape", {
    live: liveOn(),
    ellipses: silhouette || (S.peekSide && !S.peekPopped) ? [] : (live?.hit?.ellipses ?? []),
    rects,
    silhouette,
    visible: surfaceVisible,
  }).catch((err) => console.warn("set_hit_shape failed", err));
}

/* ---------------- AI 对话进度胶囊 & 菜单联动 ---------------- */
const prevAiStates = new Map();
const aiPillMap = new Map();
const ratePresenter = createRatePresenter();
const AI_PILL_ENTER_MS = 340;
const AI_PILL_LEAVE_MS = 430;
let aiBarHovered = false;

function applyPillRate(entry, rateInfo) {
  if (!entry?.rateEl) return false;
  const prevSig = entry.rateSig || "";
  const wave = entry.rateEl.querySelector(".ai-rate-wave");
  if (!rateInfo) {
    entry.rateSig = "";
    entry.el?.classList.remove("has-rate");
    if (wave) wave.hidden = false;
    if (!entry.rateEl.hidden) {
      entry.rateEl.hidden = true;
      return true;
    }
    return false;
  }
  const nextSig = `${rateInfo.kind || ""}|${rateInfo.num}|${rateInfo.unit}|${rateInfo.tier}|${rateInfo.warming ? 1 : 0}`;
  const changed = entry.rateEl.hidden || prevSig !== nextSig;
  entry.rateSig = nextSig;
  entry.rateEl.hidden = false;
  entry.el?.classList.add("has-rate");
  entry.rateEl.className = `ai-rate ${rateInfo.tier}${rateInfo.warming ? " is-warming" : ""}`;
  entry.rateEl.title = rateInfo.tip;
  entry.rateNumEl.style.fontVariantNumeric = "tabular-nums";
  entry.rateUnitEl.style.fontVariantNumeric = "tabular-nums";
  if (wave) wave.hidden = rateInfo.kind === "last_turn";
  if (entry.rateNumEl.textContent !== rateInfo.num) entry.rateNumEl.textContent = rateInfo.num;
  entry.rateUnitEl.hidden = !rateInfo.unit;
  if (entry.rateUnitEl.textContent !== rateInfo.unit) entry.rateUnitEl.textContent = rateInfo.unit;
  return changed;
}

const AI_WAIT_RE = /待确认|待拍板|等你确认|等待交互|待审批|需确认|等待确认|等待批准|confirm|approv|permission|waiting/i;
function isAiWaitingDetail(detail) {
  return typeof detail === "string" && AI_WAIT_RE.test(detail);
}

function spawnAiHeadStars(n = 6) {
  if (liveOn() && live.headPoint) {
    const p = fromStage3dPoint(live.headPoint());
    spawnStars(p.x, p.y - 6, n);
  } else {
    const cx = (S.offX || 0) + PET_CX * (S.uiScale || 1);
    const cy = (S.offY || 0) + 104 * (S.uiScale || 1);
    spawnStars(cx, cy, n);
  }
}

function getAiPerf(now = performance.now()) {
  if (!S.aiEnabled) {
    return {
      workingCount: 0,
      waitingCount: 0,
      attentionCount: 0,
      waiting: false,
      celebrating: false,
      celebrateAt: 0,
    };
  }
  let workingCount = 0;
  let waitingCount = 0;
  let attentionCount = 0;
  for (const s of S.aiStatuses) {
    if (s.state === "working") workingCount++;
    else if (s.state === "attention") {
      attentionCount++;
      if (isAiWaitingDetail(s.detail)) waitingCount++;
    }
  }
  const strikeAmt = live?.moodState?.()?.strike ?? 0;
  const userTyping = now - S.lastKeyAt < 2200;
  const userMousing = now - S.lastMouseMove < 2200 || S.mouseLeft || S.mouseRight;
  const petting = now < (S.petUntil || 0);
  const interactiveBusy = dragging || !!downAt || petting || !!S.grabbed;
  const celebrating = now < (S.aiCelebrateUntil || 0) && !dragging && !S.grabbed && strikeAmt < 0.25;
  const waiting = waitingCount > 0 && !celebrating && !interactiveBusy && !userTyping && !userMousing && strikeAmt < 0.25;
  return {
    workingCount,
    waitingCount,
    attentionCount,
    waiting,
    celebrating,
    celebrateAt: S.aiCelebrateAt || 0,
  };
}

if (aiBar) {
  aiBar.addEventListener("mouseenter", () => {
    aiBarHovered = true;
  });
  aiBar.addEventListener("mouseleave", () => {
    aiBarHovered = false;
    renderAiBar();
  });
}

function startPillLeave(id, entry) {
  if (!entry || entry.leaveTimer) return;
  if (entry.enterTimer) {
    clearTimeout(entry.enterTimer);
    entry.enterTimer = 0;
  }
  S.aiBarAnimUntil = Math.max(S.aiBarAnimUntil || 0, performance.now() + 520);
  wakeFrame(true);
  entry.el.classList.remove("entering");
  entry.el.classList.add("leaving");
  entry.leaveTimer = setTimeout(() => {
    entry.leaveTimer = 0;
    entry.el.remove();
    aiPillMap.delete(id);
    if (aiPillMap.size === 0 && aiBar) {
      aiBar.hidden = true;
      aiBar.classList.remove("is-yielded");
    }
    layoutTopHud(true);
    syncHitShape();
  }, AI_PILL_LEAVE_MS);
}

let petBubbleTimer = 0;
let petBubbleHideTimer = 0;
let lastHudAiTop = null;
let lastHudBubbleTop = null;
let hudHitSyncTimer = 0;

function scheduleHudHitSync(delay = 250) {
  if (!T) return;
  clearTimeout(hudHitSyncTimer);
  hudHitSyncTimer = setTimeout(() => {
    hudHitSyncTimer = 0;
    syncHitShape();
  }, delay);
}

if (petBubbleEl) {
  petBubbleEl.addEventListener("mouseenter", () => {
    petBubbleHovered = true;
    clearTimeout(petBubbleTimer);
  });
  petBubbleEl.addEventListener("mouseleave", () => {
    petBubbleHovered = false;
    if (petBubbleDurationMs > 0 && petBubbleEl.classList.contains("show")) {
      const cb = petBubbleOnTimeout;
      petBubbleTimer = setTimeout(() => {
        if (typeof cb === "function") cb();
        hidePetBubble();
      }, Math.min(petBubbleDurationMs, 5000));
    }
  });
  petBubbleEl.addEventListener("click", (ev) => {
    if (ev.target.closest("button")) return;
    ev.stopPropagation();
    if (activeBubbleKind === "break") {
      encourage.acknowledgeBreak();
    } else if (activeBubbleKind === "autostart-nudge") {
      autostartNudge.snooze();
    }
    hidePetBubble();
  });
}

function stopInputCheck() {
  if (!inputCheck) return;
  clearTimeout(inputCheck.timer);
  inputCheck = null;
}

function startInputCheck() {
  if (!T || isObsMode || !petBubbleEl) return;
  if (S.privacy || S.passwordShield) {
    const text = autostartLocale === "en"
      ? "Privacy protection is on. Input check paused."
      : "隐私保护中，暂不检测键鼠";
    showUpdateToast({ kind: "latest", text, autoHideMs: 4000 });
    return;
  }
  if (S.peekSide) popPeekTemporarily(20000);
  stopInputCheck();
  // The deadline is independent of hover, activity and animation frame rate.
  const session = { pointer: false, keyAt: null, tapped: false };
  inputCheck = session;
  session.timer = setTimeout(() => {
    if (inputCheck === session) refreshInputCheck(true);
  }, 18000);
  refreshInputCheck();
}

function refreshInputCheck(expired = false) {
  if (!inputCheck) return;
  if (S.passwordShield || S.privacy) {
    hidePetBubble();
    return;
  }
  const { text, done, tone } = inputCheckCopy({
    pointer: inputCheck.pointer,
    keyboard: inputCheck.keyAt != null,
    tapped: inputCheck.tapped,
    hidden: !S.showKeyboard,
    mac: isMacPlatform,
    en: autostartLocale === "en",
    expired,
  });
  if (done) stopInputCheck();
  showPetBubble({ text, kind: "input-check", tone, durationMs: done ? 6000 : 0 });
}

function hidePetBubble() {
  stopInputCheck();
  clearTimeout(petBubbleTimer);
  clearTimeout(petBubbleHideTimer);
  activeBubbleKind = null;
  petBubbleDurationMs = 0;
  petBubbleOnTimeout = null;
  petBubbleHovered = false;
  if (!petBubbleEl || petBubbleEl.hidden) return;
  petBubbleEl.classList.remove("show");
  layoutTopHud(true);
  syncHitShape();
  scheduleHudHitSync(260);
  petBubbleHideTimer = setTimeout(() => {
    if (!petBubbleEl.classList.contains("show")) {
      petBubbleEl.hidden = true;
      layoutTopHud(true);
      syncHitShape();
    }
  }, 240);
}

function getSteadyHudAnchor(viewportW = window.innerWidth || BASE_W) {
  return computeSteadyHudAnchor({
    skinId: getActiveSkinId(),
    accessory: S.customTheme?.accessory || "none",
    customHeadwear: S.activeCustomPet?.parts?.accessory || S.activeCustomPet?.headwear || "none",
    stageOffX: S.offX || 0,
    stageOffY: S.offY || 0,
    stageW: S.stageW || BASE_W * (S.uiScale || 1),
    stageH: S.stageH || BASE_H * (S.uiScale || 1),
    stageScale: S.uiScale || 1,
    peekSide: S.peekSide,
    peekPopped: !!(S.peekPopped || S.menuOpen),
    viewportW,
  });
}

function layoutReminderStack(viewportH, safePetTopY, reserveHud) {
  const nodes = [];
  if (updateToastEl && !updateToastEl.hidden && updateToastEl.classList.contains("show")) nodes.push(updateToastEl);
  const tipNode = document.getElementById("tip");
  if (tipNode && tipNode.classList.contains("show")) nodes.push(tipNode);
  const dropNode = document.getElementById("drop-hint");
  if (dropNode && !dropNode.hidden) nodes.push(dropNode);
  let cursor = TOP_EDGE_PAD;
  const reserve = reserveHud ? 52 + HUD_STACK_GAP : 0;
  const limit = Math.max(cursor, Number(safePetTopY) - 4 - reserve);
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    node.style.maxHeight = "";
    const placed = placeReminderAbovePet({
      safePetTopY: limit + 4,
      reminderH: node.scrollHeight || node.offsetHeight || 28,
      top: cursor,
      gap: 4,
    });
    node.style.bottom = "auto";
    node.style.left = "50%";
    node.style.top = `${placed.top}px`;
    node.style.transform = "translate(-50%, 0)";
    node.style.maxHeight = placed.maxHeight > 0 ? `${placed.maxHeight}px` : "0px";
    const used = placed.height;
    cursor = placed.top + used;
    if (i < nodes.length - 1 && limit - cursor > HUD_STACK_GAP) cursor += HUD_STACK_GAP;
  }
  return Math.max(TOP_EDGE_PAD, cursor + (nodes.length ? HUD_STACK_GAP : 0));
}

function layoutTopHud(forceSyncHit = false) {
  const bubbleVisible = isPetBubbleVisible();
  const aiBarVisible = !!(aiBar && !aiBar.hidden && aiPillMap.size > 0);
  if (!bubbleVisible && !aiBarVisible) {
    if (aiBar) aiBar.classList.remove("is-yielded");
    lastHudAiTop = null;
    lastHudBubbleTop = null;
    const vw = window.innerWidth || BASE_W;
    const vh = window.innerHeight || BASE_H;
    layoutReminderStack(vh, getSteadyHudAnchor(vw).safePetTopY, false);
    return;
  }

  const vw = window.innerWidth || BASE_W;
  const vh = window.innerHeight || BASE_H;
  const anchor = getSteadyHudAnchor(vw);
  const safePetTopY = anchor.safePetTopY;
  const topEdge = layoutReminderStack(vh, safePetTopY, bubbleVisible || aiBarVisible);

  if (bubbleVisible && petBubbleEl) {
    // 测量自然高度前先移除上次紧缩上限
    petBubbleEl.style.maxHeight = "";
    petBubbleEl.classList.remove("is-tight");
  }

  const aiBarH = aiBarVisible ? (aiBar.offsetHeight || 26) : 0;
  let bubbleH = bubbleVisible && petBubbleEl ? (petBubbleEl.offsetHeight || 36) : 0;

  let hud = computeHudVerticalLayout({
    viewportH: vh,
    safePetTopY,
    bubbleVisible,
    bubbleH,
    aiBarVisible,
    aiBarH,
    topEdge,
  });

  if (bubbleVisible && petBubbleEl) {
    const tight = hud.bubbleMaxHeight != null && hud.bubbleMaxHeight < 54;
    petBubbleEl.classList.toggle("is-tight", tight);
    petBubbleEl.style.maxHeight = hud.bubbleMaxHeight != null ? `${hud.bubbleMaxHeight}px` : "";
    const measuredH = petBubbleEl.offsetHeight || bubbleH;
    if (Math.abs(measuredH - bubbleH) > 1) {
      bubbleH = measuredH;
      hud = computeHudVerticalLayout({
        viewportH: vh,
        safePetTopY,
        bubbleVisible,
        bubbleH,
        aiBarVisible,
        aiBarH,
        topEdge,
      });
    }
    const bubbleW = petBubbleEl.offsetWidth || 160;
    const horiz = computeBubbleHorizontalLayout({
      viewportW: vw,
      bubbleW,
      headX: anchor.anchorX,
    });
    petBubbleEl.style.left = `${horiz.left}px`;
    petBubbleEl.style.top = `${hud.bubbleTop}px`;
    petBubbleEl.style.setProperty("--pb-tail-x", `${horiz.tailX}px`);
  }

  let moved = false;
  if (aiBarVisible && aiBar) {
    const prevYield = aiBar.classList.contains("is-yielded");
    aiBar.classList.toggle("is-yielded", hud.aiBarSuppressed);
    if (prevYield !== hud.aiBarSuppressed) moved = true;
    if (lastHudAiTop == null || Math.abs(lastHudAiTop - hud.aiBarTop) >= 0.5) {
      if (lastHudAiTop == null || Math.abs(lastHudAiTop - hud.aiBarTop) > 2) moved = true;
      lastHudAiTop = hud.aiBarTop;
      aiBar.style.top = `${hud.aiBarTop}px`;
    }
  } else if (aiBar) {
    aiBar.classList.remove("is-yielded");
    lastHudAiTop = null;
  }

  if (bubbleVisible) {
    if (lastHudBubbleTop == null || Math.abs(lastHudBubbleTop - hud.bubbleTop) > 2) moved = true;
    lastHudBubbleTop = hud.bubbleTop;
  } else {
    lastHudBubbleTop = null;
  }

  if (forceSyncHit || moved) {
    scheduleHudHitSync(240);
  }
}

function showPetBubble({
  text = "",
  sender = "",
  tone = "info",
  durationMs = 5200,
  kind = "external",
  actions = null,
  onTimeout = null,
} = {}) {
  if (!petBubbleEl || !text || S.passwordShield) return;
  if (kind !== "input-check") stopInputCheck();
  clearTimeout(petBubbleTimer);
  clearTimeout(petBubbleHideTimer);
  activeBubbleKind = kind || "external";
  petBubbleDurationMs = Math.max(0, Number(durationMs) || 0);
  petBubbleOnTimeout = typeof onTimeout === "function" ? onTimeout : null;
  if (activeBubbleKind === "external") {
    lastExternalBubbleAt = performance.now();
  }
  const rawText = S.privacy && activeBubbleKind !== "autostart-nudge" ? "收到一条新消息" : String(text);
  const cleanSender = !S.privacy && sender ? String(sender).trim() : "";
  // 避免「[Claude Code] Claude Code 刚帮你搞定了…」重复显示工具名并占多一行
  let displayText = rawText;
  if (cleanSender && displayText.startsWith(cleanSender)) {
    const stripped = displayText.slice(cleanSender.length).replace(/^[\s·:：,，-]+/, "");
    if (stripped) displayText = stripped;
  }
  const actionList = Array.isArray(actions) ? actions.filter((a) => a && a.label && typeof a.onClick === "function") : [];
  const validTone = tone === "success" || tone === "warn" || tone === "cheer" ? tone : "info";
  const careBubble = activeBubbleKind && activeBubbleKind !== "external" && activeBubbleKind !== "autostart-nudge";
  petBubbleEl.className = `pet-bubble ${validTone}${actionList.length ? " has-actions" : ""}${careBubble ? " care-bubble" : ""}`;
  petBubbleEl.classList.toggle("input-check", kind === "input-check");
  petBubbleEl.title = rawText;
  const body = document.createElement("div");
  body.className = "pb-body";
  if (cleanSender) {
    const badge = document.createElement("span");
    badge.className = "pb-sender";
    badge.textContent = cleanSender;
    body.append(badge);
  }
  const msg = document.createElement("span");
  msg.className = "pb-text";
  msg.textContent = displayText;
  body.append(msg);
  const nodes = [body];
  if (actionList.length) {
    const actionsRow = document.createElement("div");
    actionsRow.className = "pb-actions";
    for (const act of actionList) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = act.variant === "close" ? "pb-close" : `pb-btn ${act.variant || "ghost"}`;
      btn.textContent = act.label;
      if (act.title) btn.title = act.title;
      if (act.ariaLabel) btn.setAttribute("aria-label", act.ariaLabel);
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        act.onClick(btn);
      });
      actionsRow.append(btn);
    }
    nodes.push(actionsRow);
  }
  petBubbleEl.replaceChildren(...nodes);
  const wasHidden = petBubbleEl.hidden;
  petBubbleEl.hidden = false;
  if (wasHidden) void petBubbleEl.offsetWidth;
  petBubbleEl.classList.add("show");
  layoutTopHud(true);
  requestAnimationFrame(() => {
    layoutTopHud(true);
    syncHitShape();
  });
  if (petBubbleDurationMs > 0 && !petBubbleHovered) {
    const cb = petBubbleOnTimeout;
    petBubbleTimer = setTimeout(() => {
      if (typeof cb === "function") cb();
      hidePetBubble();
    }, petBubbleDurationMs);
  }
  wakeFrame();
}

function getActiveSkinId() {
  return S.activeCustomPet ? "custom" : SKIN().id;
}

function syncActivePetUiTheme() {
  const petId = getActiveSkinId();
  const theme = getPetUiTheme(petId, S.activeCustomPet || null);
  applyPetUiTheme(document.documentElement, theme);
  return theme;
}

function isPetBubbleVisible() {
  return !!(petBubbleEl && !petBubbleEl.hidden && petBubbleEl.classList.contains("show"));
}

function buildEncourageContext(overrides = {}) {
  const nowPerf = performance.now();
  const hasRecentExternal = isPetBubbleVisible() && activeBubbleKind === "external";
  return {
    isObs: isObsMode,
    shield: !!S.passwordShield,
    privacy: !!S.privacy,
    dragging: !!dragging || !!S.grabbed,
    menuOpen: !!S.menuOpen,
    sleeping: S.sleep > 0.5,
    wokenByEvent: false,
    idleSinceKeyMs: nowPerf - (S.lastKeyAt || -1e9),
    hasExternalMessage: hasRecentExternal,
    ...overrides,
  };
}

function emitEncourageBubble(ev) {
  if (!ev || !ev.text) return;
  if (ev.kind === "milestone" || ev.kind === "peak_kpm") playMilestoneSfx();
  showPetBubble({
    text: ev.text,
    sender: ev.sender || "",
    tone: ev.tone || "info",
    durationMs: ev.durationMs || 5200,
    kind: ev.kind || "encourage",
  });
  if (ev.effect === "happy") {
    if (S.hearts.length < 10) spawnHearts(3);
    spawnAiHeadStars(5);
    if (liveOn() && live.poke) live.poke("body", 0, 1);
    else S.bobV -= 28;
  } else if (ev.effect === "hearts") {
    if (S.hearts.length < 10) spawnHearts(3);
    spawnAiHeadStars(4);
  }
  wakeFrame();
}

function trackFocusActivity({ isPointerMove = false } = {}) {
  if (S.passwordShield || isObsMode) return;
  const nowPerf = performance.now();
  if (isPointerMove) {
    if (nowPerf - lastFocusPointerRecordAt < 5000) return;
    lastFocusPointerRecordAt = nowPerf;
  }
  const res = encourage.recordActivity();
  if (res && res.deltaMs > 0) {
    stats.recordFocusMs(res.deltaMs);
  }
}

function setEncourageMode(mode) {
  const next = encourage.setMode(mode);
  if (next.mode === "off" && activeBubbleKind && activeBubbleKind !== "external") {
    hidePetBubble();
  }
  updateMenuState();
  return next;
}

function setBreakReminder(enabled) {
  const next = encourage.setBreakReminder(!!enabled);
  if (!next.breakReminder && activeBubbleKind === "break") {
    hidePetBubble();
  }
  updateMenuState();
  return next;
}

function setPasswordShield(active) {
  const next = !!active;
  if (S.passwordShield === next) return;
  S.passwordShield = next;
  if (next) {
    releaseAllLiveKeys();
    hidePetBubble();
  }
  syncSfxGuards();
  wakeFrame();
}

async function copyTextSafe(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0;pointer-events:none;";
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function copyObsUrl() {
  const url = T && await invoke("get_obs_url").catch(() => null);
  const ok = url && await copyTextSafe(url);
  showUpdateToast({
    kind: ok ? "latest" : "error",
    text: ok ? "已复制专属 OBS 地址，请粘贴到浏览器源" : "无法复制 OBS 地址，请确认桌面桥接已启动",
    autoHideMs: 3600,
  });
}

async function copyMcpConfig() {
  const fallback = JSON.stringify(
    {
      mcpServers: {
        vibepaw: {
          command: isMacPlatform
            ? "/Applications/VibePaw.app/Contents/MacOS/VibePaw"
            : "C:\\Program Files\\VibePaw\\VibePaw.exe",
          args: ["--mcp"],
        },
      },
    },
    null,
    2,
  );
  const cfg = T ? await invoke("get_mcp_config").catch(() => fallback) : fallback;
  const ok = await copyTextSafe(cfg);
  showUpdateToast({
    kind: ok ? "latest" : "error",
    text: ok ? "已复制 MCP 配置 JSON（可粘贴到 Claude/Cursor）" : "复制 MCP 配置失败",
    autoHideMs: 3600,
  });
}

const AGENT_PET_PROMPT =
  "请先阅读 https://vibepaw.app/SKILL.md，按 VibePaw v2 规范帮我设计一只专属 3D 桌面宠（你可以先问我喜欢的动物、配色、头饰和穿搭风格），校验通过后直接帮我热加载到 VibePaw 桌面端！";

async function copyAgentPetPrompt() {
  const ok = await copyTextSafe(AGENT_PET_PROMPT);
  showUpdateToast({
    kind: ok ? "latest" : "error",
    text: ok ? "已复制 AI 捏宠指令（可直接发给豆包 / WorkBuddy / Claude Code）" : "复制 AI 捏宠指令失败",
    autoHideMs: 3600,
  });
}

let petGeneration = 0;
let importGeneration = 0;
let plazaRequest = 0;
let agentPreviewRevertTimer = 0;
let agentPreviewOrigin = null;

function beginPetSwitch() {
  ++plazaRequest;
  if (agentPreviewOrigin) hideUpdateToast();
  cancelAgentPreviewTimer();
  return ++petGeneration;
}

function cancelAgentPreviewTimer({ restore = false } = {}) {
  clearTimeout(agentPreviewRevertTimer);
  agentPreviewRevertTimer = 0;
  const origin = agentPreviewOrigin;
  agentPreviewOrigin = null;
  if (restore && origin) {
    if (origin.customPetId && S.customPets.some((p) => p.id === origin.customPetId)) {
      switchToCustomPet(origin.customPetId, { syncDisk: false }).catch(() => {});
    } else if (origin.skinId) {
      switchSkin(origin.skinId).catch(() => {});
    }
  }
}

async function applyAgentPetOutcome(outcome) {
  if (!outcome?.pet || !applyPetListSnapshot(outcome)) return null;
  const applied = normalizePetBlueprint(outcome.pet);
  await switchToCustomPet(applied.id, { syncDisk: false });
  return snapshotRevisionAccepted(outcome.revision) && S.activeCustomPetId === applied.id ? applied : null;
}

function saveAgentPreviewAsPet(normBp) {
  return importCustomPetBlueprint(normBp);
}

async function previewCustomPetTemporarily(rawBp, previewSeconds = 15) {
  const normRes = normalizeAgentPetBlueprint(rawBp);
  if (normRes.errors.length) {
    showUpdateToast({
      kind: "error",
      text: "AI 提交的蓝图未通过安全校验，已拒绝预览",
      autoHideMs: 3600,
    });
    return;
  }
  ++plazaRequest;
  const norm = normRes.blueprint;
  const secs = Math.max(5, Math.min(60, Math.round(Number(previewSeconds) || 15)));
  const generation = ++petGeneration;
  if (!agentPreviewOrigin) {
    agentPreviewOrigin = {
      skinId: SKIN().id,
      customPetId: S.activeCustomPetId || null,
    };
  }
  clearTimeout(agentPreviewRevertTimer);
  S.activeCustomPet = norm;
  syncActivePetUiTheme();
  if (live?.id === "custom" && live?.setBlueprint) {
    live.setBlueprint(norm);
    layoutTopHud(true);
  } else {
    await mountLive("custom", norm);
    if (generation !== petGeneration) return false;
  }
  syncHitShape();
  wakeFrame();
  // High-P1：预览绝不落盘；仅当用户点「保存为自创宠」且经 main 专属命令后才持久化
  showUpdateToast({
    kind: "latest",
    text: `AI 正在预览「${norm.name}」（${secs} 秒后自动恢复）`,
    actions: [
      {
        label: "保存为自创宠",
        variant: "upgrade",
        onClick: () => {
          hideUpdateToast();
          saveAgentPreviewAsPet(norm);
        },
      },
      {
        label: "取消预览",
        variant: "link",
        onClick: () => {
          cancelAgentPreviewTimer({ restore: true });
          hideUpdateToast();
        },
      },
    ],
    autoHideMs: secs * 1000,
  });
  agentPreviewRevertTimer = setTimeout(() => {
    if (generation === petGeneration) cancelAgentPreviewTimer({ restore: true });
  }, secs * 1000);
}

// ---- P2 工坊广场领养闭环：VP-XXXXXX → 拉取 → 非模态预览确认条 → Rust 严格落盘 ----

async function adoptPlazaByCode(code) {
  if (!T) {
    window.open(`${PLAZA_PUBLIC_URL}?adopt=${encodeURIComponent(code)}`, "_blank");
    return true;
  }
  showUpdateToast({
    kind: "latest",
    text: `正在从工坊广场拉取领养码 ${code}…`,
    autoHideMs: 3000,
  });
  const request = ++plazaRequest;
  let res;
  try {
    res = await invoke("fetch_plaza_pet_by_code", { code });
    if (request !== plazaRequest) return false;
  } catch (err) {
    if (request !== plazaRequest) return false;
    showUpdateToast({
      kind: "error",
      text: `领养失败：${String(err || "").slice(0, 120)}`,
      autoHideMs: 4200,
    });
    return false;
  }
  if (!res?.ok || !res.pet?.blueprint) {
    showUpdateToast({
      kind: "error",
      text: res?.error === "not_found" ? `广场上没有找到领养码 ${code}` : `领养失败：${res?.error || "unknown"}`,
      autoHideMs: 4200,
    });
    return false;
  }
  const pet = res.pet;
  const norm = normalizePetBlueprint(pet.blueprint);
  // 预览复用 agent 临时挂载通道：绝不落盘，60 秒无操作自动恢复原宠物
  const generation = ++petGeneration;
  if (!agentPreviewOrigin) {
    agentPreviewOrigin = {
      skinId: SKIN().id,
      customPetId: S.activeCustomPetId || null,
    };
  }
  clearTimeout(agentPreviewRevertTimer);
  S.activeCustomPet = norm;
  syncActivePetUiTheme();
  if (live?.id === "custom" && live?.setBlueprint) {
    live.setBlueprint(norm);
    layoutTopHud(true);
  } else {
    await mountLive("custom", norm);
    if (generation !== petGeneration) return false;
  }
  syncHitShape();
  wakeFrame();
  const byBits = [pet.author || "广场玩家", pet.aiAgent].filter(Boolean).join(" × ");
  showUpdateToast({
    kind: "latest",
    text: `领养预览「${pet.name || norm.name}」· ${byBits}（${code}）· 60 秒后自动恢复`,
    actions: [
      {
        label: "确认领养",
        variant: "upgrade",
        onClick: () => {
          hideUpdateToast();
          confirmPlazaAdoption(code, norm);
        },
      },
      {
        label: "取消",
        variant: "link",
        onClick: () => {
          cancelAgentPreviewTimer({ restore: true });
          hideUpdateToast();
        },
      },
    ],
    autoHideMs: 60000,
  });
  agentPreviewRevertTimer = setTimeout(() => {
    if (generation === petGeneration) cancelAgentPreviewTimer({ restore: true });
  }, 60000);
  return true;
}

function writePlazaPet(command, code, blueprint, expectedExistingId) {
  return enqueuePetWrite(async () => {
    const args = { blueprint, code };
    if (expectedExistingId) args.expectedExistingId = expectedExistingId;
    const response = await invoke(command, args);
    if (response?.status === "already_exists") {
      if (!snapshotRevisionAccepted(response.revision)) return null;
      S.customPetsRevision = response.revision;
      return response;
    }
    const outcome = response?.outcome ?? response;
    // A later selection may supersede activation while this command commits.
    // Mirror the committed list before queued selection writes can use it.
    return outcome?.pet && applyPetListSnapshot(outcome) ? response : null;
  });
}

function promptPlazaOverwrite(code, norm, conflict, { refreshed = false } = {}) {
  if (!snapshotRevisionAccepted(conflict.revision)) return;
  const name = conflict.existingName || norm.name;
  showUpdateToast({
    kind: "latest custom-conflict",
    text: refreshed
      ? `作品库已更新。仍要用广场版本覆盖「${name}」吗？`
      : `宠物列表已有同名作品「${name}」，要用广场版本覆盖吗？`,
    actions: [
      {
        label: "覆盖领养",
        variant: "upgrade",
        onClick: () => {
          hideUpdateToast();
          return overwritePlazaAdoption(code, norm, conflict.existingId);
        },
      },
      {
        label: "保留原作品",
        variant: "link",
        onClick: () => {
          hideUpdateToast();
          cancelAgentPreviewTimer({ restore: true });
        },
      },
    ],
    autoHideMs: 30000,
  });
}

async function reconfirmPlazaOverwrite(code, norm) {
  const snap = await readPetSnapshotForOverwrite();
  if (!snap) {
    abortPetOverwriteRefresh();
    return;
  }
  if (!applyDiskPetSnapshot(snap)) return;
  const again = matchingPet(S.customPets, norm);
  if (!again?.id) {
    S.customConflict = null;
    showUpdateToast({
      kind: "error",
      text: "作品库已变化，已取消替换，没有覆盖其他作品",
      autoHideMs: 4200,
    });
    return;
  }
  promptPlazaOverwrite(code, norm, { existingId: again.id, existingName: again.name || again.id, revision: snap.revision }, { refreshed: true });
}

async function confirmPlazaAdoption(code, norm) {
  if (!T) return;
  const generation = petGeneration;
  try {
    const res = await writePlazaPet("adopt_plaza_pet", code, norm);
    if (generation !== petGeneration) return;
    if (res?.status === "already_exists") {
      if (!snapshotRevisionAccepted(res.revision)) return;
      const conflict = res.existingId ? res : await lookupExistingPet(norm);
      if (!conflict || generation !== petGeneration || !snapshotRevisionAccepted(res.revision)) return;
      promptPlazaOverwrite(code, norm, conflict);
      return;
    }
    const applied = await applyAgentPetOutcome(res?.outcome ?? res);
    if (!applied) return;
    showUpdateToast({
      kind: "latest",
      text: `已领养广场作品「${applied.name || norm.name}」上桌 🎉`,
      action: {
        label: "撤销",
        variant: "link",
        onClick: () => undoLastAgentPetChange(),
      },
      autoHideMs: 6000,
    });
  } catch (e) {
    if (generation !== petGeneration) return;
    const message = String(e || "");
    const isFull = message.includes("library_full");
    showUpdateToast({
      kind: "error",
      text: isFull ? "已达 48 只自创宠上限，请先删除旧作品后再领养" : `领养失败：${message.slice(0, 120)}`,
      autoHideMs: 4200,
    });
  }
}

async function overwritePlazaAdoption(code, norm, expectedExistingId) {
  if (!T || !expectedExistingId) return;
  const generation = petGeneration;
  try {
    const res = await writePlazaPet("overwrite_plaza_pet", code, norm, expectedExistingId);
    if (generation !== petGeneration) return;
    const applied = await applyAgentPetOutcome(res?.outcome ?? res);
    if (!applied) return;
    showUpdateToast({
      kind: "latest",
      text: `已覆盖领养「${applied.name || norm.name}」上桌 🎉`,
      action: {
        label: "撤销",
        variant: "link",
        onClick: () => undoLastAgentPetChange(),
      },
      autoHideMs: 6000,
    });
  } catch (e) {
    const message = String(e || "");
    if (message.includes("overwrite_target_mismatch:") || message.includes("stale_store_revision:")) {
      await reconfirmPlazaOverwrite(code, norm);
      return;
    }
    showUpdateToast({
      kind: "error",
      text: `领养失败：${message.slice(0, 120)}`,
      autoHideMs: 4200,
    });
  }
}

// ---- P3 匿名在线计数：菜单开关同步 + 宠种/活动信号 ----

const savePresenceEnabled = createPresenceSaver(invoke, {
  onSaved: applyPresenceSettings,
  onFailure(enabled, persistError) {
    if (persistError) applyPresenceSettings({ enabled: false, persistError: true }, true);
    else showPresenceSaveError(enabled, !!S.presencePersistError);
  },
});

function applyPresenceSettings(st, showFailure = false) {
  if (typeof st?.enabled !== "boolean") return;
  S.presenceEnabled = isPresenceEnabled(st);
  S.presencePersistError = !!st.persistError;
  cachePresenceReminderDue(st);
  updateMenuState();

  const presenceToastVisible = updateToastEl && !updateToastEl.hidden && updateToastEl.classList.contains("presence");
  if (S.presencePersistError) {
    if (showFailure || presenceToastVisible) showPresenceSaveError(false, true);
  } else if (presenceToastVisible && (st.noticeAcked || updateToastEl.classList.contains("presence-save-error"))) {
    hideUpdateToast();
  }
}

function showPresenceSaveError(enabled, persistError) {
  showUpdateToast({
    kind: "presence presence-save-error",
    text: presenceSaveErrorText(enabled, persistError),
    actions: [
      { label: PRESENCE_RETRY_LABEL, variant: "upgrade", onClick: () => savePresenceEnabled(enabled) },
      ...(enabled ? [{ label: "不参与", variant: "link", onClick: () => savePresenceEnabled(false) }] : []),
    ],
  });
}

function cachePresenceReminderDue(st) {
  S.presenceReminderDueAt = legacyPresenceReminderDueAt(st, BOOT_STORAGE);
  S.presenceReminderReady = false;
  markPresenceReminderReady();
}

function markPresenceReminderReady(now = Date.now()) {
  if (typeof S.presenceReminderDueAt !== "number" || now < S.presenceReminderDueAt) return;
  // Ready can be marked by the existing idle tick when the pet is hidden;
  // never surface a popup or focus a window from this background path.
  S.presenceReminderReady = true;
  S.presenceReminderDueAt = null;
}

async function initPresence() {
  if (!T) return;
  try {
    const st = await invoke("get_presence_settings");
    if (typeof st?.enabled === "boolean") {
      applyPresenceSettings(st, true);
      if (S.presenceReminderReady && !S.autostartSilent && !S.passwordShield && !document.hidden &&
          document.hasFocus?.() && updateToastEl?.hidden &&
          consumeLegacyPresenceReminder(st, BOOT_STORAGE, { initialOnly: true, now: Date.now() })) {
        cachePresenceReminderDue(st);
        showPresenceUpgradeReminder();
      }
    } else {
      console.warn("[vibepaw] presence: get_presence_settings returned an unexpected payload; keeping menu toggle off", st);
      S.presenceEnabled = false;
      updateMenuState();
    }
  } catch (e) {
    // IPC 失败不再静默吞掉：保留诊断上下文，并稳妥回退为「计数关闭」展示态（不弹告知、不伪造开启状态）
    console.warn("[vibepaw] presence: get_presence_settings IPC failed; falling back to presence-off UI state", e);
    S.presenceEnabled = false;
    updateMenuState();
  }
  syncPresencePetKind();
}

function showPresenceUpgradeReminder() {
  const choose = (enabled) => {
    stopLegacyPresenceReminders(BOOT_STORAGE);
    return savePresenceEnabled(enabled);
  };
  showUpdateToast({
    kind: "presence",
    text: `可选的联网统计：${PRESENCE_DETAILS}`,
    actions: [
      { label: "开启计数", variant: "upgrade", onClick: () => choose(true) },
      { label: "暂不开启", variant: "link", onClick: () => hideUpdateToast() },
      { label: "不再提醒", variant: "link", onClick: () => choose(false) },
    ],
    autoHideMs: 8500,
  });
}

function syncPresencePetKind() {
  if (!T) return;
  const kind = S.activeCustomPetId ? "custom" : SKIN().id;
  invoke("set_presence_pet_kind", { kind }).catch(() => {});
}

function touchPresenceActivity() {
  if (!T || !S.presenceEnabled) return;
  const now = performance.now();
  if (now - (S.lastPresenceTouchAt || -1e9) < 60000) return;
  S.lastPresenceTouchAt = now;
  invoke("touch_presence_activity").catch(() => {});
}

async function undoLastAgentPetChange() {
  if (!T) return;
  try {
    const res = await invoke("undo_last_custom_pet_change");
    if (!snapshotRevisionAccepted(res?.revision)) return;
    if (!res.restored) {
      showUpdateToast({ kind: "latest", text: "暂无可撤销的修改快照", autoHideMs: 2400 });
      return;
    }
    const targetId = res.activeCustomPetId || res.petId;
    if (!applyDiskPetSnapshot({ ...res, activeCustomPetId: targetId })) return;
    cancelAgentPreviewTimer({ restore: false });
    if (S.activeCustomPetId) {
      await switchToCustomPet(S.activeCustomPetId, { syncDisk: false });
    } else {
      updateMenuState();
    }
    if (!snapshotRevisionAccepted(res.revision)) return;
    showUpdateToast({
      kind: "latest",
      text: `已撤销修改，恢复「${res.petName || "上一版自创宠"}」`,
      autoHideMs: 3200,
    });
  } catch {
    showUpdateToast({ kind: "error", text: "撤销失败，请重试", autoHideMs: 2800 });
  }
}

function handleMcpPayload(p) {
  if (!p || typeof p !== "object") return;
  const action = p.action;
  if (action === "say") {
    showPetBubble(p);
    return;
  }
  if (action === "preview_custom_pet" && p.blueprint) {
    previewCustomPetTemporarily(p.blueprint, p.previewSeconds ?? p.preview_seconds ?? 15).catch(() => {});
    return;
  }
  // High-P1：Agent 覆盖/修改待确认单 — 仅当用户点击「确认保存」调用 main 专属命令后才落盘
  if (action === "confirm_pet_change" && p.pendingId) {
    const petName = String(p.petName || p.name || "自创宠");
    const verb = p.changeKind === "patch" ? "修改" : "覆盖";
    showUpdateToast({
      kind: "latest",
      text: `AI 请求${verb}已有作品「${petName}」`,
      actions: [
        {
          label: "确认保存",
          variant: "upgrade",
          onClick: () => {
            hideUpdateToast();
            invoke("confirm_pending_pet_change", { pendingId: p.pendingId })
              .then((res) => {
                applyAgentPetOutcome(res)
                  .then((applied) => {
                    if (!applied) return;
                    showUpdateToast({
                      kind: "latest",
                      text: `已保存 AI ${verb}「${applied.name || petName}」`,
                      action: {
                        label: "撤销",
                        variant: "link",
                        onClick: () => undoLastAgentPetChange(),
                      },
                      autoHideMs: 6000,
                    });
                  })
                  .catch(() => {});
              })
              .catch(() => {
                showUpdateToast({
                  kind: "error",
                  text: "确认单已过期或不存在，磁盘未改动",
                  autoHideMs: 3200,
                });
              });
          },
        },
        {
          label: "放弃",
          variant: "link",
          onClick: () => {
            hideUpdateToast();
            invoke("reject_pending_pet_change", { pendingId: p.pendingId }).catch(() => {});
          },
        },
      ],
    });
    return;
  }
  if (action === "apply_custom_pet" && p.pet) {
    // main-only commands already return this outcome. A delayed echo must not
    // reactivate the imported pet after a manual switch.
    if (p.operation === "adopt" || p.operation === "import") return;
    const agentNorm = (item) => normalizePetBlueprint(item);
    if (Array.isArray(p.pets)) {
      // 整库事件缺 revision 或晚于当前代次时整包丢弃，避免已删作品复活。
      if (!snapshotRevisionAccepted(p.revision)) return;
      cancelAgentPreviewTimer({ restore: false });
      S.customPets = p.pets.map(agentNorm).slice(0, MAX_SAVED_CUSTOM_PETS);
      S.customPetsRevision = p.revision;
      const requested = p.activeCustomPetId || p.pet?.id || null;
      const found = requested ? S.customPets.find((item) => item.id === requested) : null;
      S.activeCustomPetId = found ? found.id : null;
      S.activeCustomPet = found || null;
      saveCustomPets({ syncDisk: false });
    } else {
      cancelAgentPreviewTimer({ restore: false });
      const norm = agentNorm(p.pet);
      const idx = S.customPets.findIndex((item) => item.id === norm.id);
      if (idx >= 0) S.customPets[idx] = norm;
      else S.customPets.unshift(norm);
      if (S.customPets.length > MAX_SAVED_CUSTOM_PETS) S.customPets.length = MAX_SAVED_CUSTOM_PETS;
    }
    const applied = agentNorm(p.pet);
    switchToCustomPet(applied.id, { syncDisk: false })
      .then(() => {
        if (p.overwritten || p.canUndo) {
          const verb = p.operation === "patch" ? "微调" : "更新";
          showUpdateToast({
            kind: "latest",
            text: `AI 已${verb}「${applied.name}」`,
            action: {
              label: "撤销",
              variant: "upgrade",
              onClick: () => {
                undoLastAgentPetChange();
              },
            },
            autoHideMs: 9000,
          });
        } else {
          showUpdateToast({
            kind: "latest",
            text: `AI 已上桌新宠「${applied.name}」`,
            autoHideMs: 4200,
          });
        }
      })
      .catch(() => {});
    return;
  }
  if (action === "switch_pet") {
    cancelAgentPreviewTimer({ restore: false });
    if (p.kind === "builtin" && typeof p.skin === "string") {
      userSwitchedSkin = true;
      switchSkin(p.skin).catch(() => {});
    } else if (p.kind === "custom" && p.petId) {
      if (p.pet && !S.customPets.some((item) => item.id === p.petId)) {
        S.customPets.unshift(normalizePetBlueprint(p.pet));
        if (S.customPets.length > MAX_SAVED_CUSTOM_PETS) S.customPets.length = MAX_SAVED_CUSTOM_PETS;
      }
      switchToCustomPet(p.petId, { syncDisk: false }).catch(() => {});
    }
    return;
  }
  if (action === "set_privacy") {
    S.privacy = !!p.enabled;
    if (S.privacy && activeBubbleKind === "input-check") hidePetBubble();
    syncSfxGuards();
    if (S.privacy) hideKeyBadge();
    renderAiBar();
    renderAiMenuList();
    updateMenuState();
    return;
  }
  if (action === "ai_progress") {
    if (p.entry && p.id) S.mcpAiMap.set(p.id, p.entry);
    else if (p.id) S.mcpAiMap.delete(p.id);
    applyAiStatuses(Array.isArray(p.statuses) ? p.statuses : S.aiStatuses, {
      hasExternalMessage: !!p.say,
    });
    if (p.say) {
      showPetBubble({
        text: p.say,
        sender: p.name || p.id || "AI",
        tone: p.entry?.state === "working" ? "info" : p.entry?.detail?.includes("待确认") ? "warn" : "success",
        kind: "external",
      });
    }
    return;
  }
  if (action === "react") {
    const now = performance.now();
    const r = p.reaction;
    if (r === "celebrate") {
      S.aiCelebrateAt = now;
      S.aiCelebrateUntil = now + 1500;
      if (S.hearts.length < 10) spawnHearts(3);
      spawnAiHeadStars(8);
    } else if (r === "wave") {
      S.mcpWaveUntil = now + 1800;
      spawnAiHeadStars(3);
    } else if (r === "happy" || r === "pet") {
      petHead(1);
    } else if (r === "grumpy") {
      S.mcpGrumpyUntil = now + 2200;
      spawnPuffs(3);
    } else if (r === "jump") {
      live?.poke?.("body", 0, 1);
      spawnAiHeadStars(4);
    } else if (r === "spin") {
      live?.poke?.("body", 0, 2);
      spawnAiHeadStars(6);
      spawnHearts(3);
    } else if (r === "ear_twitch") {
      live?.poke?.("ear", 1, 1);
      spawnAiHeadStars(3);
    } else if (r === "tail_flick") {
      live?.poke?.("tail", 1, 1);
      spawnAiHeadStars(3);
    }
    if (p.message) {
      showPetBubble({
        text: p.message,
        sender: p.sender || "",
        tone: r === "celebrate" ? "cheer" : r === "grumpy" ? "warn" : "info",
      });
    }
    wakeFrame();
  }
}

function triggerLocalDismiss(id) {
  const entry = aiPillMap.get(id);
  if (entry) startPillLeave(id, entry);
  S.mcpAiMap.delete(id);
  S.aiRawStatuses = S.aiRawStatuses.map((s) => (s.id === id ? { ...s, state: "idle", detail: "" } : s));
  S.aiStatuses = S.aiStatuses.map((s) => (s.id === id ? { ...s, state: "idle", detail: "" } : s));
  prevAiStates.set(id, "idle");
  renderAiMenuList();
  wakeFrame();
  if (T) invoke("dismiss_ai_tool", { id }).catch(() => {});
}

function applyBootAiMonitor(storage) {
  const aiBoot = applyStartupAiMonitor(storage);
  S.aiMonitorConfirmed = aiBoot.confirmed === true;
  S.aiEnabled = S.aiMonitorConfirmed ? !!aiBoot.enabled : false;
  const disabledState = readDisabledAiToolsState(storage);
  S.aiDisabledToolsOk = disabledState.ok === true;
  S.aiDisabledTools = new Set(disabledState.disabledTools);
  if (T && !isObsMode) syncAiMonitorBackend();
}

function syncAiMonitorBackend() {
  if (T) {
    const enabled = S.aiMonitorConfirmed === true && S.aiDisabledToolsOk === true && !!S.aiEnabled;
    invoke("set_ai_monitor_prefs", {
      enabled,
      disabledTools: S.aiDisabledToolsOk === true ? [...S.aiDisabledTools] : [],
    }).catch(() => {});
  }
}

function setAiMonitorEnabled(next) {
  S.aiEnabled = !!next;
  S.aiMonitorConfirmed = true;
  try {
    localStorage.setItem("vibepaw.aiMonitor", S.aiEnabled ? "1" : "0");
  } catch {}
  syncAiMonitorBackend();
  if (!S.aiEnabled) {
    applyAiStatuses(
      S.aiRawStatuses.map((s) => ({ ...s, state: "idle", detail: "", throughput: null })),
    );
  }
  updateMenuState();
  scheduleTraySync();
}

function toggleAiToolMonitor(id, explicitEnabled = null) {
  const key = String(id || "").trim();
  if (!key) return;
  let nextSet;
  if (typeof explicitEnabled === "boolean") {
    nextSet = new Set(S.aiDisabledTools);
    if (explicitEnabled) nextSet.delete(key);
    else nextSet.add(key);
  } else {
    nextSet = toggleDisabledAiTool(S.aiDisabledTools, key).disabledSet;
  }
  S.aiDisabledTools = nextSet;
  saveDisabledAiTools(S.aiDisabledTools);
  if (S.aiDisabledTools.has(key)) {
    const entry = aiPillMap.get(key);
    if (entry) startPillLeave(key, entry);
    prevAiStates.set(key, "idle");
  }
  syncAiMonitorBackend();
  applyAiStatuses(S.aiRawStatuses);
  updateMenuState();
}

function applyAiStatuses(rawList, opts = {}) {
  const baseRaw = Array.isArray(rawList) ? rawList.slice() : [];
  S.aiRawStatuses = baseRaw;
  let list = baseRaw.slice();
  if (S.mcpAiMap.size) {
    const idxById = new Map(list.map((s, idx) => [s.id, idx]));
    for (const [id, entry] of S.mcpAiMap.entries()) {
      const idx = idxById.get(id);
      if (idx != null) list[idx] = entry;
      else list.push(entry);
    }
  }
  list = filterEnabledAiStatuses(list, S.aiDisabledTools);
  let newlyDone = false;
  let newlyWaiting = false;
  const doneTools = [];
  const doneEntries = [];
  const seenIds = new Set();
  let doneCue = null;
  let waitCue = null;

  for (const s of list) {
    seenIds.add(s.id);
    const prev = prevAiStates.get(s.id);
    const nextKey =
      s.state === "attention" ? (isAiWaitingDetail(s.detail) ? "waiting" : "done") : s.state;
    if (nextKey === "done" && prev !== "done") {
      newlyDone = true;
      doneTools.push(s.name || s.id);
      doneEntries.push(s);
      if (!doneCue) doneCue = s;
    } else if (nextKey === "waiting" && prev !== "waiting") {
      newlyWaiting = true;
      if (!waitCue) waitCue = s;
    }
    prevAiStates.set(s.id, nextKey);
  }
  for (const id of [...prevAiStates.keys()]) {
    if (!seenIds.has(id)) prevAiStates.set(id, "idle");
  }

  S.aiStatuses = list;
  if (!S.aiEnabled) {
    S.aiCelebrateUntil = -1e9;
  } else if (newlyDone) {
    const now = performance.now();
    S.aiCelebrateAt = now;
    S.aiCelebrateUntil = now + 1500;
    for (const tool of doneTools) stats.recordAiDone(tool);
    if (S.sfxEnabled && !S.passwordShield) {
      sfx.playAiDone(doneCue?.id || "", doneCue?.throughput?.phase_started_at ?? doneCue?.phase_started_at ?? "");
    }
    if (S.peekSide) popPeekTemporarily(3200);
    if (S.hearts.length < 10) spawnHearts(3);
    spawnAiHeadStars(8);
    const primaryDone = doneEntries[0];
    const hasExternalMessage =
      !!opts.hasExternalMessage || now - lastExternalBubbleAt < 10_000;
    const snap = stats.getSnapshot();
    const cheer = encourage.onAiDone(
      {
        toolName: primaryDone?.name || primaryDone?.id || doneTools[0] || "AI",
        todayRounds: snap.aiTotal || 1,
        outputTokens: Number(primaryDone?.throughput?.recent_output) || 0,
        skinId: getActiveSkinId(),
      },
      buildEncourageContext({
        wokenByEvent: true,
        hasExternalMessage,
      }),
    );
    if (cheer) emitEncourageBubble(cheer);
    wakeFrame(true);
  } else if (newlyWaiting) {
    S.aiWaitSince = performance.now();
    if (S.sfxEnabled && !S.passwordShield) {
      sfx.playAiWait(waitCue?.id || "", waitCue?.throughput?.phase_started_at ?? waitCue?.phase_started_at ?? "");
    }
    if (S.peekSide) popPeekTemporarily(3200);
    spawnAiHeadStars(4);
    wakeFrame(true);
  }

  renderAiBar();
  renderAiMenuList();
  syncHitShape();
  updateMenuState();
}

function formatAiDetail(s) {
  if (S.privacy) return s.state === "attention" ? "待处理" : "运行中…";
  return s.detail || (s.state === "attention" ? "待处理" : "运行中…");
}

function syncPillLayoutMode(entry, multiCount = aiPillMap.size) {
  if (!entry?.el) return false;
  const mode = computeAiPillLayoutMode({
    viewportW: window.innerWidth || BASE_W,
    hasRate: !!(entry.rateEl && !entry.rateEl.hidden),
    detailText: entry.detailTrack?.textContent || "",
    multiCount,
  });
  const wasStacked = entry.el.classList.contains("is-stacked");
  entry.el.classList.toggle("is-stacked", mode.stacked);
  return wasStacked !== mode.stacked;
}

function syncPillMarquee(entry) {
  if (!entry?.detailWrap || !entry?.detailTrack) return;
  const wrap = entry.detailWrap;
  const track = entry.detailTrack;
  wrap.classList.remove("scrolling");
  track.style.removeProperty("--ai-scroll-x");
  track.style.removeProperty("--ai-scroll-dur");
  // 双行布局模式下正文独享 100% 满宽并自动换行，无需跑马灯遮罩
  if (entry.el?.classList.contains("is-stacked")) return;
  const overflow = Math.ceil(track.scrollWidth - wrap.clientWidth);
  if (overflow > 2) {
    track.style.setProperty("--ai-scroll-x", `-${overflow + 6}px`);
    track.style.setProperty("--ai-scroll-dur", `${clampNum(4.6 + overflow / 28, 5.5, 13).toFixed(2)}s`);
    wrap.classList.add("scrolling");
  }
}

let aiResizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(aiResizeTimer);
  aiResizeTimer = setTimeout(() => {
    const count = aiPillMap.size;
    for (const entry of aiPillMap.values()) {
      syncPillLayoutMode(entry, count);
      syncPillMarquee(entry);
    }
    layoutTopHud(true);
    syncHitShape();
  }, 100);
});

let aiRateTick = 0;
function syncAiRateClock(needed) {
  if (!needed) {
    if (aiRateTick) {
      clearInterval(aiRateTick);
      aiRateTick = 0;
    }
    return;
  }
  if (aiRateTick) return;
  aiRateTick = setInterval(() => {
    try { renderAiBar(); } catch (err) { console.warn("ai rate tick failed", err); }
  }, 1000);
}

function renderAiBar(forceImmediateLeaveIds = null) {
  if (!aiBar) return;
  let rateClockNeeded = false;
  const active = S.aiEnabled
    ? S.aiStatuses.filter((s) => s.state === "working" || s.state === "attention")
    : [];
  const activeMap = new Map(active.map((s) => [s.id, s]));
  const activeCount = active.length;
  let layoutChanged = false;
  const marqueeQueue = [];

  if (activeCount > 0) {
    aiBar.hidden = false;
  }
  const nextMulti = activeCount > 1;
  const multiChanged = aiBar.classList.contains("multi") !== nextMulti;
  aiBar.classList.toggle("multi", nextMulti);
  if (multiChanged) {
    layoutChanged = true;
    for (const existing of aiPillMap.values()) {
      syncPillLayoutMode(existing, activeCount);
      marqueeQueue.push(existing);
    }
  }

  for (const s of active) {
    const detailText = formatAiDetail(s);
    const attentionDone = !S.privacy && !isAiWaitingDetail(s.detail);
    const attentionLabel = S.privacy ? "待处理" : attentionDone ? "已完成" : "待确认";
    const rateInfo = ratePresenter.describe(s, { now: Date.now() });
    if (rateInfo?.ticking) rateClockNeeded = true;
    const rateHint = rateInfo && !rateInfo.warming ? ` · ${rateInfo.tip}` : "";
    const pillTitle = S.privacy
      ? `点击切回 ${s.name}${rateHint}`
      : `${s.name} · ${detailText}${rateHint}\n点击切回 ${s.name}`;
    let entry = aiPillMap.get(s.id);
    if (entry) {
      if (entry.leaveTimer) {
        clearTimeout(entry.leaveTimer);
        entry.leaveTimer = 0;
        entry.el.classList.remove("leaving");
        layoutChanged = true;
      }
      entry.el.classList.toggle("working", s.state === "working");
      entry.el.classList.toggle("attention", s.state === "attention");
      entry.el.title = pillTitle;
      if (entry.nameEl.textContent !== s.name) {
        entry.nameEl.textContent = s.name;
        layoutChanged = true;
      }
      if (entry.detailTrack.textContent !== detailText) {
        entry.detailTrack.textContent = detailText;
        marqueeQueue.push(entry);
        layoutChanged = true;
      }
      if (applyPillRate(entry, rateInfo)) {
        marqueeQueue.push(entry);
        layoutChanged = true;
      }
      if (syncPillLayoutMode(entry, activeCount)) {
        marqueeQueue.push(entry);
        layoutChanged = true;
      }
      const hideClose = s.state !== "attention";
      if (entry.closeEl.hidden !== hideClose) {
        entry.closeEl.hidden = hideClose;
        layoutChanged = true;
      }
      if (entry.attnBadgeEl) {
        const showAttn = s.state === "attention" && !rateInfo;
        if (entry.attnBadgeEl.hidden !== !showAttn) {
          entry.attnBadgeEl.hidden = !showAttn;
          layoutChanged = true;
        }
        if (showAttn && entry.attnBadgeEl.textContent !== attentionLabel) {
          entry.attnBadgeEl.textContent = attentionLabel;
          layoutChanged = true;
        }
        entry.attnBadgeEl.classList.toggle("is-done", attentionDone);
      }
      continue;
    }

    const pill = document.createElement("div");
    pill.className = `ai-pill ${s.state} entering`;
    pill.dataset.toolId = s.id;
    pill.style.setProperty("--ai-brand-color", getAiToolColor(s.id));
    pill.title = pillTitle;

    const brand = document.createElement("span");
    brand.className = "ai-brand";

    const dot = document.createElement("i");
    dot.className = "ai-dot";

    const name = document.createElement("span");
    name.className = "ai-name";
    name.textContent = s.name;

    const sep = document.createElement("span");
    sep.className = "ai-sep";

    brand.append(dot, name, sep);

    const detail = document.createElement("span");
    detail.className = "ai-detail";
    const detailTrack = document.createElement("span");
    detailTrack.className = "ai-detail-track";
    detailTrack.textContent = detailText;
    detail.append(detailTrack);

    const meta = document.createElement("span");
    meta.className = "ai-meta";

    const rate = document.createElement("span");
    rate.className = "ai-rate";
    rate.hidden = true;
    const rateWave = document.createElement("span");
    rateWave.className = "ai-rate-wave";
    rateWave.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 3; i++) rateWave.append(document.createElement("i"));
    const rateNum = document.createElement("span");
    rateNum.className = "ai-rate-num";
    const rateUnit = document.createElement("span");
    rateUnit.className = "ai-rate-unit";
    rate.append(rateWave, rateNum, rateUnit);

    const attnBadge = document.createElement("span");
    attnBadge.className = `ai-attn-badge${attentionDone ? " is-done" : ""}`;
    attnBadge.textContent = attentionLabel;
    attnBadge.hidden = !(s.state === "attention" && !rateInfo);

    const close = document.createElement("button");
    close.type = "button";
    close.className = "ai-close";
    close.textContent = "×";
    close.title = "标记已处理";
    close.hidden = s.state !== "attention";
    close.addEventListener("click", (ev) => {
      ev.stopPropagation();
      triggerLocalDismiss(s.id);
    });

    meta.append(rate, attnBadge, close);
    pill.append(brand, detail, meta);
    pill.addEventListener("click", () => {
      if (pill.classList.contains("attention")) {
        triggerLocalDismiss(s.id);
      }
      if (T) invoke("focus_ai_tool", { id: s.id }).catch(() => {});
    });

    entry = {
      el: pill,
      nameEl: name,
      detailWrap: detail,
      detailTrack,
      rateEl: rate,
      rateNumEl: rateNum,
      rateUnitEl: rateUnit,
      rateSig: "",
      attnBadgeEl: attnBadge,
      closeEl: close,
      enterTimer: 0,
      leaveTimer: 0,
    };
    applyPillRate(entry, rateInfo);
    syncPillLayoutMode(entry, activeCount);
    entry.enterTimer = setTimeout(() => {
      entry.enterTimer = 0;
      pill.classList.remove("entering");
    }, AI_PILL_ENTER_MS);

    aiBar.append(pill);
    aiPillMap.set(s.id, entry);
    marqueeQueue.push(entry);
    layoutChanged = true;
  }

  for (const [id, entry] of aiPillMap.entries()) {
    if (activeMap.has(id)) continue;
    const bypassHover = !S.aiEnabled || (forceImmediateLeaveIds && forceImmediateLeaveIds.has(id));
    if (aiBarHovered && !bypassHover) continue;
    startPillLeave(id, entry);
  }

  if (aiPillMap.size === 0) {
    aiBar.hidden = true;
    aiBar.classList.remove("is-yielded");
    layoutTopHud(true);
  } else if (layoutChanged || marqueeQueue.length) {
    layoutTopHud(true);
    if (layoutChanged) {
      S.aiBarAnimUntil = Math.max(S.aiBarAnimUntil || 0, performance.now() + 520);
      wakeFrame(true);
    }
    requestAnimationFrame(() => {
      for (const entry of marqueeQueue) syncPillMarquee(entry);
      layoutTopHud(true);
      if (layoutChanged) syncHitShape();
    });
  }
  ratePresenter.prune(new Set(active.map((s) => s.id)));
  syncAiRateClock(rateClockNeeded);
}

function renderAiMenuList(syncRemote = true) {
  const listEl = document.getElementById("ai-menu-list");
  if (!listEl) return;
  const activeEl = document.getElementById("ai-active-list");
  const toggleBtn = document.getElementById("ai-tools-toggle");
  const summaryEl = document.getElementById("ai-tools-summary");
  const hintEl = document.getElementById("ai-tools-hint");
  const gridEl = document.getElementById("ai-tools-grid");
  const active = S.aiEnabled
    ? S.aiStatuses.filter((s) => s.state === "working" || s.state === "attention")
    : [];
  const tools = buildAiToolsMenuEntries(S.aiRawStatuses, S.aiDisabledTools);

  if (!S.aiEnabled) {
    listEl.hidden = true;
    if (activeEl) {
      activeEl.hidden = true;
      activeEl.replaceChildren();
    }
    if (gridEl) gridEl.hidden = true;
    if (syncRemote && T && S.menuOpen) {
      invoke("sync_pet_menu_state", { state: buildMenuStateSnapshot() }).catch(() => {});
    }
    return;
  }

  listEl.hidden = false;
  if (activeEl) {
    if (!active.length) {
      activeEl.hidden = true;
      activeEl.replaceChildren();
    } else {
      activeEl.hidden = false;
      activeEl.replaceChildren(
        ...active.map((s) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.addEventListener("click", () => {
            if (T) invoke("focus_ai_tool", { id: s.id }).catch(() => {});
            closeMenu();
          });
          const dot = document.createElement("i");
          dot.className = "ai-dot";
          dot.style.background = s.state === "attention" ? "#df8446" : getAiToolColor(s.id);
          const nm = document.createElement("span");
          nm.textContent = s.name;
          const dt = document.createElement("span");
          dt.className = "ai-detail";
          dt.textContent = formatAiDetail(s);
          btn.append(dot, nm, dt);
          return btn;
        }),
      );
    }
  }
  const enabledCount = tools.filter((t) => t.enabled).length;
  const installedCount = tools.filter((t) => t.installed).length;
  if (summaryEl) summaryEl.textContent = `监控子项 · ${enabledCount}/${tools.length}`;
  if (hintEl) hintEl.textContent = installedCount > 0 ? `已检 ${installedCount} 款` : "单独开关";
  if (toggleBtn) toggleBtn.setAttribute("aria-expanded", String(!!S.menuAiToolsOpen));
  if (gridEl) {
    gridEl.hidden = !S.menuAiToolsOpen;
    gridEl.replaceChildren(
      ...tools.map((tool) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `ai-tool-chip${tool.enabled ? " on" : ""}${tool.installed ? " is-installed" : ""}`;
        btn.dataset.act = "ai-tool-toggle";
        btn.dataset.aiId = tool.id;
        btn.setAttribute("role", "menuitemcheckbox");
        btn.setAttribute("aria-checked", String(tool.enabled));
        btn.title = `${tool.name}（${tool.installed ? "本机已检测到" : "未检测到"} · 点击${tool.enabled ? "关闭" : "开启"}监控）`;
        const dot = document.createElement("i");
        dot.className = "ai-tool-dot";
        dot.style.background = tool.enabled ? tool.color : "currentColor";
        const label = document.createElement("span");
        label.className = "ai-tool-name";
        label.textContent = tool.shortName || tool.name;
        btn.append(dot, label);
        return btn;
      }),
    );
  }
  if (syncRemote && T && S.menuOpen) {
    invoke("sync_pet_menu_state", { state: buildMenuStateSnapshot() }).catch(() => {});
  }
}

let updateToastTimer = 0;
let updateToastHideTimer = 0;
let updateToastAutoMs = 0;
let updateToastHovered = false;

if (updateToastEl) {
  updateToastEl.addEventListener("mouseenter", () => {
    updateToastHovered = true;
    clearTimeout(updateToastTimer);
  });
  updateToastEl.addEventListener("mouseleave", () => {
    updateToastHovered = false;
    if (updateToastAutoMs > 0 && updateToastEl.classList.contains("show")) {
      clearTimeout(updateToastTimer);
      updateToastTimer = setTimeout(hideUpdateToast, Math.min(updateToastAutoMs, 1800));
    }
  });
}

function hideUpdateToast() {
  clearTimeout(updateToastTimer);
  clearTimeout(updateToastHideTimer);
  updateToastAutoMs = 0;
  if (!updateToastEl || updateToastEl.hidden) return;
  updateToastEl.classList.remove("show");
  layoutTopHud(true);
  syncHitShape();
  updateToastHideTimer = setTimeout(() => {
    if (!updateToastEl.classList.contains("show")) updateToastEl.hidden = true;
  }, 240);
}

function showUpdateToast({ kind = "latest", text = "", action = null, actions = null, autoHideMs = 0, onClose = null }) {
  if (!updateToastEl || !text) return;
  clearTimeout(updateToastTimer);
  clearTimeout(updateToastHideTimer);
  updateToastAutoMs = autoHideMs;

  updateToastEl.className = `update-toast ${kind}`;
  const head = document.createElement("span");
  head.className = "ut-head";
  const dot = document.createElement("i");
  dot.className = "ut-dot";
  const span = document.createElement("span");
  span.className = "ut-text";
  span.textContent = text;
  head.append(dot, span);

  const actionsWrap = document.createElement("span");
  actionsWrap.className = "ut-actions";

  const actionList = Array.isArray(actions) ? actions : action ? [action] : [];
  for (const act of actionList) {
    if (!act?.label || typeof act.onClick !== "function") continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ut-btn ${act.variant || "link"}`;
    btn.textContent = act.label;
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      act.onClick();
    });
    actionsWrap.append(btn);
  }

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "ut-close";
  closeBtn.setAttribute("aria-label", "关闭提示");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    if (typeof onClose === "function") onClose();
    hideUpdateToast();
  });
  actionsWrap.append(closeBtn);

  updateToastEl.replaceChildren(head, actionsWrap);
  const wasHidden = updateToastEl.hidden;
  updateToastEl.hidden = false;
  if (wasHidden) void updateToastEl.offsetWidth;
  updateToastEl.classList.add("show");
  layoutTopHud(true);
  requestAnimationFrame(() => {
    layoutTopHud(true);
    syncHitShape();
  });
  setTimeout(() => {
    if (updateToastEl && !updateToastEl.hidden && updateToastEl.classList.contains("show")) {
      syncHitShape();
    }
  }, 260);

  if (autoHideMs > 0 && !updateToastHovered) {
    updateToastTimer = setTimeout(hideUpdateToast, autoHideMs);
  }
}

function openGithubStarPage({ celebrate = false } = {}) {
  starPrompt.markStarred();
  if (T) invoke("open_external_url", { url: GITHUB_URL }).catch(() => {});
  else window.open(GITHUB_URL, "_blank");
  if (celebrate) {
    spawnHearts(5);
    spawnAiHeadStars(7);
    showPetBubble({
      text: "谢谢你的 Star！我会继续陪你写代码 ✨",
      tone: "cheer",
      durationMs: 3600,
    });
  }
}

function showStarPromptToast() {
  starPrompt.markShown();
  showUpdateToast({
    kind: "star",
    text: "开源免费 · 喜欢求个 Star",
    action: {
      label: "★ 点 Star",
      variant: "star",
      onClick: () => {
        hideUpdateToast();
        openGithubStarPage({ celebrate: true });
      },
    },
    autoHideMs: 14000,
    onClose: () => {
      starPrompt.markDismissed();
    },
  });
}

function showAutostartNudgeBubble() {
  autostartNudge.markShownInSession();
  showPetBubble({
    text: "🍊 要不要开启开机自启？下次开机我会自动来桌角陪你~",
    tone: "warn",
    kind: "autostart-nudge",
    durationMs: 18000,
    onTimeout: () => {
      autostartNudge.snooze();
    },
    actions: [
      {
        label: "一键开启",
        variant: "pri",
        title: "开启开机自启动（登录后静默出现在桌角）",
        onClick: async (btn) => {
          if (btn) {
            btn.disabled = true;
            btn.textContent = "开启中…";
          }
          const res = await autostartCtrl.setEnabled(true);
          if (res?.ok && res.state?.enabled) {
            spawnHearts(4);
            spawnAiHeadStars(6);
            showPetBubble({
              text: "✓ 已开启开机自启动！下次开机我会乖乖来桌角陪你 ✨",
              tone: "success",
              kind: "encourage",
              durationMs: 3600,
            });
          } else {
            autostartNudge.snooze();
            hidePetBubble();
            if (res?.message) {
              showUpdateToast({
                kind: res.state?.notice?.kind === "error" ? "error" : "latest",
                text: res.message,
                autoHideMs: 5200,
              });
            }
          }
        },
      },
      {
        label: "不再提醒",
        variant: "ghost",
        title: "以后不再提醒开启开机自启动",
        onClick: () => {
          autostartNudge.markDismissed();
          renderInlineAutostartNudgeBanner(autostartCtrl.getState());
          hidePetBubble();
        },
      },
      {
        label: "×",
        variant: "close",
        ariaLabel: "下次再说",
        title: "下次再说（7 天内不再提醒）",
        onClick: () => {
          autostartNudge.snooze();
          hidePetBubble();
        },
      },
    ],
  });
}

function maybePromptAutostartNudge() {
  const autoSt = autostartCtrl.getState();
  const nudgeSt = autostartNudge.reload();
  const nowPerf = performance.now();
  const toastVisible = !!(updateToastEl && !updateToastEl.hidden && updateToastEl.classList.contains("show"));
  const tipVisible = !!(tipEl && tipEl.classList.contains("show"));
  const ok = shouldTriggerAutostartBubble(
    {
      supported: !!T && autoSt.supported !== false,
      autostartEnabled: !!autoSt.enabled,
      dismissed: !!nudgeSt.dismissed,
      snoozedUntil: nudgeSt.snoozedUntil,
      launchCount: nudgeSt.launchCount,
      shownInSession: !!nudgeSt.shownInSession,
      sessionUptimeMs: nowPerf - sessionStartedAt,
      idleSinceKeyMs: nowPerf - (S.lastKeyAt || -1e9),
      passwordShield: !!S.passwordShield,
      permission: !!S.permission,
      permissionModalOpen: tipVisible || !!S.permGuideOpen,
      updaterModalOpen: !!S.updaterModalOpen || !!(S.updateInfo?.checking || S.updateInfo?.installing),
      peekHidden: isPeekingHidden(),
      clickThrough: !!S.locked,
      menuOpen: !!S.menuOpen,
      dragging: !!dragging || !!S.grabbed,
      isObs: isObsMode,
      busyUi: isPetBubbleVisible() || toastVisible,
    },
    Date.now(),
  );
  if (!ok) return false;
  showAutostartNudgeBubble();
  return true;
}

function maybePromptStar(reason = "milestone") {
  if (starPrompt.isFinished()) return false;
  const now = performance.now();
  const snap = stats.getSnapshot();
  const toastVisible = !!(updateToastEl && !updateToastEl.hidden && updateToastEl.classList.contains("show"));
  const ok = starPrompt.canShow({
    isDesktop: !!T,
    isObs: isObsMode,
    permission: !!S.permission,
    privacy: !!S.privacy,
    shield: !!S.passwordShield,
    menuOpen: !!S.menuOpen,
    peekHidden: isPeekingHidden(),
    toastVisible,
    dragging: !!dragging,
    uptimeMs: now - sessionStartedAt,
    idleSinceKeyMs: now - (S.lastKeyAt || -1e9),
    keys: snap.keys || 0,
    pets: sessionPets,
    switchedSkin: userSwitchedSkin,
    reason,
  });
  if (!ok) return false;
  showStarPromptToast();
  return true;
}

function trayUpdateLabel(u) {
  if (!u) return null;
  if (u.installing) {
    if (u.phase === "opened") return isMacPlatform ? "安装镜像已打开…" : "安装程序已启动…";
    if (u.phase === "restarting") return "安装完成，正在重启…";
    if (u.phase === "installing") return isMacPlatform ? "正在自动安装更新…" : "正在启动安装程序…";
    return u.percent != null ? `正在下载更新 ${u.percent}%…` : "正在下载更新…";
  }
  if (u.checking) return "正在检查更新…";
  if (u.available && u.version) return `升级到 v${u.version}…`;
  if (u.error) return "检查更新（检查失败，点击重试）";
  if (u.checked && !u.available) return `检查更新（已是最新 v${u.current || S.appVersion || "1.9.10"}）`;
  return null;
}

let updateScheduler = null;

async function checkUpdates(silent = false, { managePrompt = true } = {}) {
  if (!T) {
    if (!silent) {
      S.updateInfo = { available: false, error: true, message: "仅桌面版支持在线升级", checkedAt: Date.now() };
      updateMenuState();
      showUpdateToast({ kind: "error", text: "仅桌面版支持在线升级", autoHideMs: 3200 });
    }
    return S.updateInfo;
  }
  if (!silent) {
    await invoke("open_updater_window", { autoCheck: true }).catch(() => {});
    return S.updateInfo;
  }
  if (S.updateInfo?.checking) return S.updateInfo;
  S.updateInfo = { ...(S.updateInfo || {}), checking: true, error: false };
  try {
    const res = await invoke("check_for_update", { manual: false });
    const isError = isUpdateInfoError(res);
    S.updateInfo = {
      ...res,
      checking: false,
      checked: true,
      error: isError,
      checkedAt: getUpdateCheckedAtMs(res) ?? Date.now(),
    };
    if (managePrompt && res?.available && !S.autostartSilent) {
      // 启动后台检查发现新版本时，直接弹出屏幕居中的软件更新窗口（开机静默启动仅更新角标不弹窗）
      updateScheduler?.markPromptedVersion(res.version);
      await invoke("open_updater_window", { autoCheck: false }).catch(() => {});
    }
  } catch {
    S.updateInfo = {
      available: false,
      checking: false,
      checked: true,
      error: true,
      message: "检查更新失败，请检查网络或代理后重试",
      checkedAt: Date.now(),
    };
  }
  updateMenuState();
  scheduleTraySync(0);
  return S.updateInfo;
}

async function handleUpdateAction() {
  if (S.menuOpen) closeMenu();
  if (!T) {
    checkUpdates(false);
    return;
  }
  hideUpdateToast();
  if (S.updateInfo?.available && S.updateInfo?.version) {
    updateScheduler?.markPromptedVersion(S.updateInfo.version);
  }
  const shouldCheck = shouldCheckOnMenuClick(S.updateInfo);
  await invoke("open_updater_window", { autoCheck: shouldCheck }).catch(() => {
    checkUpdates(false);
  });
}

/* ---------------- 自适应性能档位（高配 / 低配电脑均最优运行） ---------------- */
const forcedPerf = (() => {
  const p = new URLSearchParams(location.search).get("perf");
  return p === "low" || p === "high" ? p : null;
})();
function detectBasePerfTier() {
  if (forcedPerf) return forcedPerf;
  const cores = navigator.hardwareConcurrency || 8;
  const mem = navigator.deviceMemory || 8;
  return cores <= 4 || mem <= 4 ? "low" : "high";
}
let basePerfTier = detectBasePerfTier();
let perfTier = basePerfTier;
let perfEma = 4;
let perfSlowSince = 0;
let perfFastSince = 0;
let perfBootAt = performance.now();

function applyPerfTier(next) {
  const prev = perfTier;
  const target = forcedPerf || (next === "low" ? "low" : "high");
  const changed = prev !== target;
  perfTier = target;
  document.documentElement.dataset.perf = target;
  if (changed || (live && live.tier !== target)) {
    live?.setQuality?.(target);
  }
  if (changed) {
    fit();
    // 切换清晰度导致底层 WebGL 重建画布尺寸后立即同步补绘，避免帧末清空后出现整帧空白闪烁
    if (!document.hidden && live) render();
  }
}

function updatePerfGovernor(now, workMs, isActive) {
  if (forcedPerf || !isActive || document.hidden || now - perfBootAt < 2000) {
    perfSlowSince = 0;
    perfFastSince = 0;
    return;
  }
  perfEma = perfEma * 0.92 + workMs * 0.08;
  if (perfTier === "high") {
    if (perfEma > 16.0) {
      if (!perfSlowSince) perfSlowSince = now;
      else if (now - perfSlowSince > 2500) {
        perfSlowSince = 0;
        applyPerfTier("low");
      }
    } else {
      perfSlowSince = 0;
    }
  } else if (basePerfTier === "high") {
    if (perfEma < 5.0) {
      if (!perfFastSince) perfFastSince = now;
      else if (now - perfFastSince > 6000) {
        perfFastSince = 0;
        applyPerfTier("high");
      }
    } else {
      perfFastSince = 0;
    }
  }
}

window.__VIBEPAW_PERF = () => ({
  tier: perfTier,
  baseTier: basePerfTier,
  emaMs: +perfEma.toFixed(2),
  live: live?.stats?.() || null,
});

/* ---------------- 治愈音效 / 贴边躲猫猫 / 战报卡片 / 主题热加载 ---------------- */
function syncSfxGuards() {
  sfx.setGuards({ privacy: !!S.privacy, shield: !!S.passwordShield });
}

function playCharacterSfx() {
  if (isObsMode || !S.sfxEnabled || S.passwordShield || S.privacy) return;
  sfx.playSwitch();
}

function playMilestoneSfx() {
  if (isObsMode || !S.sfxEnabled || S.passwordShield || S.privacy) return;
  sfx.playMilestone();
}

function setSfxEnabled(next) {
  S.sfxEnabled = !!next;
  syncSfxGuards();
  sfx.setEnabled(S.sfxEnabled);
  try { BOOT_STORAGE?.setItem?.("vibepaw.sfx", S.sfxEnabled ? "1" : "0"); } catch {}
  updateMenuState();
}

let peekPopTimer = 0;
let peekPopUntil = 0;
let lastPeekVisualKey = "";
let peekRequestGeneration = 0;
function updatePeekBodyClasses() {
  const visualKey = `${S.peekSide || ""}:${S.peekPopped ? 1 : 0}:${S.menuOpen ? 1 : 0}`;
  const changed = visualKey !== lastPeekVisualKey;
  if (changed) {
    lastPeekVisualKey = visualKey;
    S.peekToggleAt = performance.now();
  }
  document.body.classList.toggle("peeking", !!S.peekSide);
  document.body.classList.toggle("peeking-left", S.peekSide === "left");
  document.body.classList.toggle("peeking-right", S.peekSide === "right");
  document.body.classList.toggle("peek-popped", !!S.peekSide && (S.peekPopped || S.menuOpen));
  if (!isPeekingHidden() && S.peekListening) {
    S.peekListening = false;
    document.body.classList.remove("peek-listening");
  }
  if (changed) {
    layoutTopHud(true);
  }
}

function setPeekPopped(popped) {
  const next = !!popped && !!S.peekSide;
  if (S.peekPopped === next) return;
  S.peekPopped = next;
  S.peekToggleAt = performance.now();
  if (!next) releaseAllLiveKeys();
  updatePeekBodyClasses();
  syncHitShape();
  wakeFrame();
}

function schedulePeekRetractCheck() {
  clearTimeout(peekPopTimer);
  const wait = Math.max(220, Math.round(peekPopUntil - performance.now()));
  peekPopTimer = setTimeout(() => {
    peekPopTimer = 0;
    if (!S.peekSide || !S.peekPopped) return;
    const now = performance.now();
    if (now < peekPopUntil - 40) {
      schedulePeekRetractCheck();
      return;
    }
    // 菜单打开、正在摸头/按住/拖拽时暂缓退回，避免在鼠标下方溜走
    if (S.menuOpen || dragging || downAt || S.headHover) {
      peekPopUntil = now + 900;
      schedulePeekRetractCheck();
      return;
    }
    setPeekPopped(false);
  }, wait);
}

function popPeekTemporarily(ms = 2200) {
  if (!S.peekSide) return;
  const now = performance.now();
  peekPopUntil = Math.max(peekPopUntil, now + ms);
  setPeekPopped(true);
  schedulePeekRetractCheck();
}

// A drag drop never runs manual peek's window move/restore. The edge pose
// instead follows the work-area line inside the existing transparent viewport.
function setReleasedPeek(dock) {
  ++peekRequestGeneration;
  clearTimeout(peekPopTimer);
  peekPopTimer = 0;
  peekPopUntil = 0;
  S.prePeekPos = null;
  S.peekDetachPending = !dock && !!S.peekSide;
  S.peekSide = dock?.side ?? null;
  S.peekViewport = dock?.viewport ?? null;
  S.peekFaceHit = null;
  S.peekPopped = false;
  S.peekListening = false;
  S.peekToggleAt = performance.now();
  if (dock) releaseAllLiveKeys();
  updatePeekBodyClasses();
  syncHitShape();
  updateMenuState();
  wakeFrame();
}

async function setPeekMode(side) {
  const next = side === "left" || side === "right" ? side : null;
  if (!next && S.peekViewport) {
    setReleasedPeek(null);
    return;
  }
  const epoch = ++peekRequestGeneration;
  const press = pressGeneration;
  clearTimeout(peekPopTimer);
  peekPopTimer = 0;
  peekPopUntil = 0;
  S.peekToggleAt = performance.now();
  if (next === S.peekSide) {
    if (next && S.peekPopped) setPeekPopped(false);
    return;
  }

  const area = T ? ((await getMonitorArea()) || S.mon) : null;
  if (epoch !== peekRequestGeneration || press !== pressGeneration || dragging) return;
  S.peekViewport = null;
  S.peekFaceHit = null;
  const s = S.uiScaleTarget || 1;
  const winSize = windowSizeForScale(s);
  if (next) {
    if (!S.peekSide && S.winPos) S.prePeekPos = { ...S.winPos };
    S.peekSide = next;
    S.peekPopped = false;
    S.peekListening = false;
    releaseAllLiveKeys();
    if (T && area) {
      const x = next === "left" ? area.x : area.x + area.w - winSize.width;
      const y = S.winPos ? clampNum(S.winPos.y, area.y + 8, area.y + area.h - winSize.height - 8) : area.y + Math.max(8, area.h - winSize.height - 28);
      await invoke("move_window", { x, y }).catch(() => {});
      await refreshWinPos();
    }
  } else {
    S.peekSide = null;
    S.peekPopped = false;
    if (T && area) {
      const restore = S.prePeekPos;
      S.prePeekPos = null;
      const x = restore
        ? clampNum(restore.x, area.x + 28, Math.max(area.x + 28, area.x + area.w - winSize.width - 24))
        : area.x + Math.max(8, area.w - winSize.width - 24);
      const y = restore ? restore.y : area.y + Math.max(8, area.h - winSize.height - 8);
      await invoke("move_window", { x, y }).catch(() => {});
      await refreshWinPos();
    }
  }
  updatePeekBodyClasses();
  if (T) invoke("sync_geometry").catch(() => {});
  syncHitShape();
  updateMenuState();
  wakeFrame();
}

function togglePeekMode() {
  if (S.peekSide) {
    setPeekMode(null);
    return;
  }
  const midX = S.mon ? S.mon.x + S.mon.w * 0.5 : 800;
  const side = S.winPos && S.winPos.x + (BASE_W * (S.uiScaleTarget || 1)) * 0.5 < midX ? "left" : "right";
  setPeekMode(side);
}

async function applyCustomTheme(raw, { persist = true, toast = true, switchIfSpecified = false } = {}) {
  const norm = normalizeTheme(raw);
  S.customTheme = norm;
  if (persist) {
    try {
      if (norm) BOOT_STORAGE?.setItem?.("vibepaw.theme", JSON.stringify(norm));
      else BOOT_STORAGE?.removeItem?.("vibepaw.theme");
    } catch {}
  }
  if (switchIfSpecified && norm?.skin && norm.skin !== SKIN().id) {
    await switchSkin(norm.skin);
  } else if (live?.setTheme) {
    live.setTheme(norm);
  }
  layoutTopHud(true);
  updateMenuState();
  wakeFrame();
  if (toast) {
    showUpdateToast({
      kind: "latest",
      text: norm ? `已加载主题：${norm.name}` : "已恢复原版默认主题",
      autoHideMs: 3200,
    });
  }
}

const MAX_SAVED_CUSTOM_PETS = 48;
let storeQueue = Promise.resolve();

function enqueuePetWrite(write) {
  const result = storeQueue.then(write);
  // A failed write is reported by its caller and must not block later writes.
  storeQueue = result.catch(() => {});
  return result;
}

function currentCustomPetsRevision() {
  const value = S.customPetsRevision;
  return Number.isInteger(value) && value >= 0 ? value : null;
}

function snapshotRevisionAccepted(raw) {
  if (!Number.isInteger(raw) || raw < 0) return false;
  const current = currentCustomPetsRevision();
  return current === null || raw >= current;
}

function noteStoreRevision(payload) {
  if (snapshotRevisionAccepted(payload?.revision)) S.customPetsRevision = payload.revision;
}

function applyDiskPetSnapshot(snap, { keepActive = false } = {}) {
  if (!snap || typeof snap !== "object" || !Array.isArray(snap.pets)) return false;
  if (!snapshotRevisionAccepted(snap.revision)) return false;
  const keptId = keepActive ? S.activeCustomPetId : null;
  const keptPet = keepActive ? S.activeCustomPet : null;
  S.customPets = snap.pets.map((p) => normalizePetBlueprint(p)).slice(0, MAX_SAVED_CUSTOM_PETS);
  if (keepActive) {
    if (keptId && keptPet && !S.customPets.some((p) => p.id === keptId)) {
      S.customPets.unshift(keptPet);
      if (S.customPets.length > MAX_SAVED_CUSTOM_PETS) S.customPets.length = MAX_SAVED_CUSTOM_PETS;
    }
    S.activeCustomPetId = keptId || null;
    S.activeCustomPet = keptId ? (S.customPets.find((p) => p.id === keptId) || keptPet) : null;
  } else if ("activeCustomPetId" in snap || "active_custom_pet_id" in snap) {
    const diskActive = snap.activeCustomPetId || snap.active_custom_pet_id || null;
    const found = diskActive ? S.customPets.find((p) => p.id === diskActive) : null;
    S.activeCustomPetId = found ? found.id : null;
    S.activeCustomPet = found || null;
  }
  S.customPetsRevision = snap.revision;
  saveCustomPets({ syncDisk: false });
  return true;
}

function applyPetListSnapshot(snap) {
  // Applying the list must not replace an in-flight preview or a newer selection.
  return applyDiskPetSnapshot({ pets: snap.pets, revision: snap.revision });
}

async function pullCustomPetsFromDisk(opts = {}) {
  const snap = await invoke("load_custom_pets_store", {});
  if (!applyDiskPetSnapshot(snap, opts)) return null;
  return snap;
}

function abortPetOverwriteRefresh() {
  S.customConflict = null;
  hideUpdateToast();
  showUpdateToast({
    kind: "error",
    text: "作品库刷新失败，已取消替换，请重试",
    autoHideMs: 4200,
  });
}

async function readPetSnapshotForOverwrite() {
  try {
    return await invoke("load_custom_pets_store", {});
  } catch {
    return null;
  }
}

async function invokePetStore(cmd, args, { retryOnStale = false, keepActive = false } = {}) {
  try {
    const res = await invoke(cmd, args);
    noteStoreRevision(res);
    return res;
  } catch (error) {
    const message = String(error);
    if (message.includes("pet_not_found:")) {
      const snap = await pullCustomPetsFromDisk();
      return snap ? { status: "pet_not_found", revision: snap.revision } : null;
    }
    if (!message.includes("stale_store_revision:")) throw error;
    await pullCustomPetsFromDisk({ keepActive });
    if (!retryOnStale) return null;
    const res = await invoke(cmd, args);
    noteStoreRevision(res);
    return res;
  }
}

function saveCustomPets({ syncDisk = true } = {}) {
  try {
    localStorage.setItem("vibepaw.customPets", JSON.stringify(S.customPets.slice(0, MAX_SAVED_CUSTOM_PETS)));
    if (S.activeCustomPetId) localStorage.setItem("vibepaw.activeCustomPetId", S.activeCustomPetId);
    else localStorage.removeItem("vibepaw.activeCustomPetId");
  } catch {}
  if (T && syncDisk && !isObsMode) {
    const activeCustomPetId = S.activeCustomPetId || null;
    enqueuePetWrite(() => invokePetStore(
      "set_active_custom_pet",
      { activeCustomPetId },
      { retryOnStale: true, keepActive: true },
    )).catch(() => showUpdateToast({ kind: "error", text: "宠物列表未保存，请重试", autoHideMs: 3600 }));
  }
}

async function switchToCustomPet(petId, { syncDisk = true } = {}) {
  const found = S.customPets.find((p) => p.id === petId);
  if (!found) return;
  const changed = S.activeCustomPetId !== found.id;
  const generation = beginPetSwitch();
  S.activeCustomPetId = found.id;
  S.activeCustomPet = found;
  syncActivePetUiTheme();
  if (live?.id === "custom" && live?.setBlueprint) {
    live.setBlueprint(found);
    layoutTopHud(true);
  } else {
    await mountLive("custom", found);
  }
  if (generation !== petGeneration) return;
  saveCustomPets({ syncDisk });
  hideKeyBadge();
  S.pressed.clear();
  S.liveHeld.clear();
  S.hearts.length = 0;
  S.stars.length = 0;
  S.puffs.length = 0;
  S.wasStriking = false;
  syncHitShape();
  syncPresencePetKind();
  updateMenuState();
  if (!isObsMode && changed && typeof playCharacterSfx === "function") playCharacterSfx();
  wakeFrame();
}

function matchingPet(pets, incoming) {
  return pets.find(p => p.id === incoming.id || (p.name === incoming.name && p.author === incoming.author));
}

async function lookupExistingPet(norm) {
  const snap = await invoke("load_custom_pets_store", {});
  if (!snapshotRevisionAccepted(snap?.revision) || !Array.isArray(snap.pets)) return null;
  S.customPetsRevision = snap.revision;
  const existing = matchingPet(snap.pets, norm);
  if (!existing?.id) throw new Error("作品库已变化，无法确认原作品，请重试");
  return { status: "already_exists", existingId: existing.id, existingName: existing.name || existing.id, revision: snap.revision };
}

async function classifyImportError(norm, replaceId, error) {
  const message = String(error ?? "");
  if (message.includes("overwrite_target_mismatch:")) return { status: "overwrite_target_mismatch" };
  if (!replaceId && message.includes("already_exists")) return lookupExistingPet(norm);
  return undefined; // Unlike null, this error was not handled as a conflict.
}

async function writeImportedPet(norm, replaceId) {
  const args = replaceId
    ? { blueprint: norm, allowOverwrite: true, expectedExistingId: replaceId }
    : { blueprint: norm, allowOverwrite: false };
  try {
    return await invoke("import_custom_pet", args);
  } catch (error) {
    const message = String(error);
    if (message.includes("stale_store_revision:")) {
      await pullCustomPetsFromDisk();
      if (replaceId) return { status: "stale_store_revision" };
      try {
        return await invoke("import_custom_pet", args);
      } catch (retryError) {
        const classified = await classifyImportError(norm, replaceId, retryError);
        if (classified !== undefined) return classified;
        throw retryError;
      }
    }
    const classified = await classifyImportError(norm, replaceId, error);
    if (classified !== undefined) return classified;
    // Only older hosts lack this command. Never retry a rejected disk write.
    if (!/command [`'"]?import_custom_pet[`'"]? not found/i.test(message)) throw error;
    try {
      return await invoke(
        replaceId ? "overwrite_plaza_pet" : "adopt_plaza_pet",
        replaceId
          ? { blueprint: norm, code: null, expectedExistingId: replaceId }
          : { blueprint: norm, code: null },
      );
    } catch (legacyError) {
      const legacyClassified = await classifyImportError(norm, replaceId, legacyError);
      if (legacyClassified !== undefined) return legacyClassified;
      throw legacyError;
    }
  }
}

async function importCustomPetBlueprint(rawBp, { activate = true, toast = true, replaceId = null } = {}) {
  const norm = normalizePetBlueprint(rawBp);
  if (!norm.id || norm.id === "custom-pet") norm.id = `pet-${Date.now().toString(36)}`;
  const generation = petGeneration;
  const request = ++importGeneration;
  try {
    if (!T || isObsMode) throw new Error("请在桌面宠物主窗口导入");
    const result = await enqueuePetWrite(async () => {
      if (!matchingPet(S.customPets, norm) && S.customPets.length >= MAX_SAVED_CUSTOM_PETS) throw new Error("library_full");
      const response = await writeImportedPet(norm, replaceId);
      if (response?.status === "already_exists") {
        if (!snapshotRevisionAccepted(response.revision)) return null;
        S.customPetsRevision = response.revision;
        return response;
      }
      if (response?.status === "overwrite_target_mismatch" || response?.status === "stale_store_revision") return response;
      const outcome = response?.outcome ?? response;
      if (!snapshotRevisionAccepted(outcome?.revision)) return null;
      if (!outcome.pet || !Array.isArray(outcome.pets) || outcome.pets.length > MAX_SAVED_CUSTOM_PETS ||
          !outcome.pets.some(p => p.id === outcome.pet.id)) throw new Error("未收到有效的保存结果");
      return applyPetListSnapshot(outcome) ? outcome : null;
    });
    if (!result) return null;
    if (result.status === "overwrite_target_mismatch" || result.status === "stale_store_revision") {
      if (generation !== petGeneration || request !== importGeneration) return null;
      await refreshConflictAfterStoreChange(norm, { activate, toast });
      return null;
    }
    if (!snapshotRevisionAccepted(result.revision)) return null;
    if (result.status === "already_exists") {
      if (generation !== petGeneration || request !== importGeneration) return null;
      if (!result.existingId) throw new Error("无法确认原作品");
      const conflict = { existingId: result.existingId, existingName: result.existingName || result.existingId, revision: result.revision };
      S.customConflict = conflict;
      showUpdateToast({
        kind: "latest custom-conflict",
        text: `用「${norm.name}」替换已有的「${conflict.existingName}」吗？`,
        actions: [
          { label: "确认替换", variant: "upgrade", onClick: () => {
            hideUpdateToast();
            return importCustomPetBlueprint(norm, { activate, toast, replaceId: conflict.existingId });
          } },
          { label: "保留原作", variant: "link", onClick: () => {
            S.customConflict = null;
            hideUpdateToast();
          } },
        ],
      });
      return null;
    }
    const saved = normalizePetBlueprint(result.pet);
    if (activate && generation === petGeneration && request === importGeneration) {
      await switchToCustomPet(saved.id, { syncDisk: false });
      if (S.activeCustomPetId !== saved.id) return saved;
    } else {
      updateMenuState();
    }
    if (!snapshotRevisionAccepted(result.revision)) return saved;
    if (toast) showUpdateToast({
      kind: "latest",
      text: `已导入 3D 工坊角色「${saved.name}」！已保存至宠物列表`,
      action: result.canUndo ? { label: "撤销", variant: "link", onClick: undoLastAgentPetChange } : null,
      autoHideMs: 3800,
    });
    return saved;
  } catch (error) {
    showUpdateToast({
      kind: "error",
      text: String(error).includes("library_full")
        ? "已达 48 只自创宠上限，请先删除旧作品后再导入"
        : `导入未保存：${String(error).slice(0, 96)}`,
      autoHideMs: 4200,
    });
    return null;
  }
}

async function refreshConflictAfterStoreChange(norm, opts) {
  const snap = await readPetSnapshotForOverwrite();
  if (!snap) {
    abortPetOverwriteRefresh();
    return;
  }
  if (!applyDiskPetSnapshot(snap)) return;
  const again = matchingPet(S.customPets, norm);
  if (!again?.id) {
    S.customConflict = null;
    showUpdateToast({
      kind: "error",
      text: "作品库已变化，已取消替换，没有覆盖其他作品",
      autoHideMs: 4200,
    });
    return;
  }
  const conflict = { existingId: again.id, existingName: again.name || again.id, revision: snap.revision };
  S.customConflict = conflict;
  showUpdateToast({
    kind: "latest custom-conflict",
    text: `作品库已更新。仍要用「${norm.name}」替换「${conflict.existingName}」吗？`,
    actions: [
      { label: "确认替换", variant: "upgrade", onClick: () => {
        hideUpdateToast();
        return importCustomPetBlueprint(norm, { ...opts, replaceId: conflict.existingId });
      } },
      { label: "保留原作", variant: "link", onClick: () => {
        S.customConflict = null;
        hideUpdateToast();
      } },
    ],
  });
}

async function removeCustomPet(petId) {
  const wasActive = S.activeCustomPetId === petId;
  if (!(T && !isObsMode)) {
    S.customPets = S.customPets.filter((p) => p.id !== petId);
    if (wasActive) {
      S.activeCustomPetId = null;
      S.activeCustomPet = null;
    }
    saveCustomPets({ syncDisk: false });
    if (wasActive) await switchSkin(SKIN().id);
    else updateMenuState();
    return;
  }
  try {
    const res = await enqueuePetWrite(() => invokePetStore("delete_custom_pet", { petId }, { retryOnStale: true }));
    if (!snapshotRevisionAccepted(res?.revision)) return;
    if (res.status === "pet_not_found") {
      S.customPets = S.customPets.filter((p) => p.id !== petId);
      if (wasActive) {
        S.activeCustomPetId = null;
        S.activeCustomPet = null;
      }
      saveCustomPets({ syncDisk: false });
    } else if (!applyDiskPetSnapshot(res)) {
      return;
    }
  } catch {
    showUpdateToast({ kind: "error", text: "宠物列表未保存，请重试", autoHideMs: 3600 });
    return;
  }
  if (S.activeCustomPetId === petId) {
    S.activeCustomPetId = null;
    S.activeCustomPet = null;
  }
  if (wasActive) await switchSkin(SKIN().id);
  else updateMenuState();
}

const CUSTOM_PETS_MIGRATED_KEY = "vibepaw.customPets.migratedV1";

function readCustomPetMirror(storage) {
  const petsRead = readStorageItem(storage, "vibepaw.customPets");
  const activeRead = readStorageItem(storage, "vibepaw.activeCustomPetId");
  let pets = [];
  if (petsRead.ok && petsRead.value) {
    try {
      const parsed = JSON.parse(petsRead.value);
      if (Array.isArray(parsed)) {
        pets = parsed.map((p) => normalizePetBlueprint(p)).slice(0, MAX_SAVED_CUSTOM_PETS);
      }
    } catch {}
  }
  const active = activeRead.ok && activeRead.value
    ? pets.find((p) => p.id === activeRead.value) || null
    : null;
  return { pets, active, petsRead };
}

function hydrateCustomPetsFromMirror(storage) {
  const mirror = readCustomPetMirror(storage);
  if (!mirror.petsRead.ok) return;
  S.customPets = mirror.pets;
  S.activeCustomPetId = mirror.active ? mirror.active.id : null;
  S.activeCustomPet = mirror.active || null;
}

function writeCustomPetsMigrationMarker(storage) {
  try {
    if (storage && typeof storage.setItem === "function") storage.setItem(CUSTOM_PETS_MIGRATED_KEY, "1");
  } catch {}
}

async function bootCustomPetsFromDisk(storage) {
  if (!(T && !isObsMode)) {
    hydrateCustomPetsFromMirror(storage);
    return;
  }
  const mirror = readCustomPetMirror(storage);
  const migratedRead = readStorageItem(storage, CUSTOM_PETS_MIGRATED_KEY);
  let snap;
  try {
    snap = await invoke("load_custom_pets_store", {});
  } catch (error) {
    if (String(error).includes("stale_store_revision:")) {
      try { await pullCustomPetsFromDisk(); } catch {}
    }
    return;
  }
  if (!Array.isArray(snap?.pets) || !snapshotRevisionAccepted(snap.revision)) {
    return;
  }
  const markerSet = !!(migratedRead.ok && migratedRead.value);
  const canMigrate = snap.revision === 0
    && snap.pets.length === 0
    && mirror.pets.length > 0
    && migratedRead.ok
    && !markerSet;
  if (canMigrate) {
    try {
      const synced = await invoke("sync_custom_pets_store", {
        pets: mirror.pets,
        activeCustomPetId: mirror.active?.id ?? null,
        mergeWithDisk: false,
        expectedRevision: 0,
      });
      applyDiskPetSnapshot(synced);
      writeCustomPetsMigrationMarker(storage);
    } catch (error) {
      if (String(error).includes("stale_store_revision:")) {
        writeCustomPetsMigrationMarker(storage);
        try { await pullCustomPetsFromDisk(); } catch {}
      }
    }
    return;
  }
  if (snap.revision > 0 || snap.pets.length > 0) writeCustomPetsMigrationMarker(storage);
  applyDiskPetSnapshot(snap);
}

function showPetArchetypeImportError(err) {
  showUpdateToast({
    kind: "error",
    text: `导入失败：${err.field} 不是有效的物种骨架`,
    autoHideMs: 3600,
  });
  return false;
}

async function loadThemeOrPetText(text, _fileName = "") {
  const raw = String(text || "").trim();
  if (!raw) return false;
  try {
    const pet = decodePetInput(raw);
    if (pet) {
      return !!(await importCustomPetBlueprint(pet, { activate: true, toast: true }));
    }
    const plazaCode = extractPlazaCode(raw);
    if (plazaCode) {
      return await adoptPlazaByCode(plazaCode);
    }
    if (new TextEncoder().encode(raw).length > MAX_BLUEPRINT_JSON_BYTES) {
      showUpdateToast({ kind: "error", text: "JSON 文件过大（上限 16 KB）", autoHideMs: 3600 });
      return false;
    }
    const parsed = JSON.parse(raw);
    const norm = normalizeTheme(parsed);
    if (!norm) {
      await applyCustomTheme(null, { persist: true, toast: true });
      return true;
    }
    await applyCustomTheme(norm, { persist: true, toast: true, switchIfSpecified: true });
    return true;
  } catch (err) {
    if (err instanceof InvalidBodyArchetypeError) return showPetArchetypeImportError(err);
    showUpdateToast({
      kind: "error",
      text: "解析失败，请确认是有效的工坊链接、.vibepaw-pet.json 或 .vibepaw.json",
      autoHideMs: 3600,
    });
    return false;
  }
}

async function openNativeImportPicker() {
  if (T) {
    try {
      const picked = await invoke("pick_import_file");
      if (!picked || !picked.content) return false;
      return await loadThemeOrPetText(picked.content, picked.name || "");
    } catch (err) {
      showUpdateToast({
        kind: "error",
        text: `打开文件选择器失败：${String(err || "")}`,
        autoHideMs: 3600,
      });
      return false;
    }
  }
  themeFileInput?.click();
  return true;
}

async function importWorkshopFromClipboard() {
  let raw = "";
  if (T) {
    raw = (await invoke("read_clipboard_text").catch(() => "")) || "";
  }
  if (!raw && navigator.clipboard?.readText) {
    raw = (await navigator.clipboard.readText().catch(() => "")) || "";
  }
  let decoded;
  try {
    decoded = decodePetInput(raw);
  } catch (err) {
    if (err instanceof InvalidBodyArchetypeError) return showPetArchetypeImportError(err);
    throw err;
  }
  if (decoded) {
    return !!(await importCustomPetBlueprint(decoded, { activate: true, toast: true }));
  }
  const plazaCode = extractPlazaCode(raw);
  if (plazaCode) {
    return await adoptPlazaByCode(plazaCode);
  }
  // 剪贴板中尚未识别到工坊短码：自动展开控制中心内的可聚焦粘贴导入面板（避开 WKWebView 失效的 window.prompt）
  S.menuMoreOpen = true;
  S.menuImportOpen = true;
  S.menuImportHint = "剪贴板未检测到工坊链接，请直接粘贴下方或点「选文件」导入：";
  S.menuImportHintErr = true;
  openMenu(S.menuAt?.x ?? 180, S.menuAt?.y ?? 40);
  return false;
}

async function loadThemeFromFile(file) {
  if (!file) return;
  // 蓝图正文上限 16 KiB：读取前先拒绝超大文件，绝不把超大内容读进内存
  if (file.size > MAX_BLUEPRINT_JSON_BYTES) {
    showUpdateToast({
      kind: "error",
      text: "文件过大（蓝图上限 16 KB），请导入有效的 .vibepaw-pet.json 或 .vibepaw.json",
      autoHideMs: 3400,
    });
    return;
  }
  try {
    const text = await file.text();
    await loadThemeOrPetText(text, file.name || "");
  } catch {
    showUpdateToast({
      kind: "error",
      text: "文件读取失败，请确认是有效的 .vibepaw-pet.json 或 .vibepaw.json",
      autoHideMs: 3400,
    });
  }
}

if (themeFileInput) {
  themeFileInput.addEventListener("change", () => {
    const file = themeFileInput.files?.[0];
    themeFileInput.value = "";
    if (file) loadThemeFromFile(file);
  });
}

let dragFileDepth = 0;
function hasDropPayload(dt) {
  const types = dt?.types ? Array.from(dt.types) : [];
  return types.includes("Files") || types.includes("text/uri-list") || types.includes("text/plain");
}
window.addEventListener("dragenter", (e) => {
  if (hasDropPayload(e.dataTransfer)) {
    dragFileDepth++;
    if (dropHintEl) dropHintEl.hidden = false;
  }
});
window.addEventListener("dragover", (e) => {
  if (hasDropPayload(e.dataTransfer)) {
    e.preventDefault();
  }
});
window.addEventListener("dragleave", () => {
  dragFileDepth = Math.max(0, dragFileDepth - 1);
  if (dragFileDepth === 0 && dropHintEl) dropHintEl.hidden = true;
});
window.addEventListener("drop", (e) => {
  dragFileDepth = 0;
  if (dropHintEl) dropHintEl.hidden = true;
  const file = e.dataTransfer?.files?.[0];
  if (file && /\.(json|vibepaw)$/i.test(file.name)) {
    e.preventDefault();
    loadThemeFromFile(file);
    return;
  }
  const droppedText = e.dataTransfer?.getData("text/uri-list") || e.dataTransfer?.getData("text/plain") || "";
  if (!droppedText) return;
  try {
    if (!decodePetInput(droppedText) && !extractPlazaCode(droppedText)) return;
    e.preventDefault();
    loadThemeOrPetText(droppedText);
  } catch (err) {
    if (!(err instanceof InvalidBodyArchetypeError)) throw err;
    e.preventDefault();
    showPetArchetypeImportError(err);
  }
});

const POSTER_THEME_KEY = "vibepaw.posterTheme";
const PAYOFF_IDX_KEY = "vibepaw.payoffIdx";

function resolvePosterTheme(override = null) {
  if (override === "light" || override === "dark") {
    try { localStorage.setItem(POSTER_THEME_KEY, override); } catch {}
    return override;
  }
  try {
    const saved = localStorage.getItem(POSTER_THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {}
  return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches === false ? "light" : "dark";
}

function resolvePayoffIndex(advance = false) {
  let idx = 0;
  try { idx = Math.max(0, Number(localStorage.getItem(PAYOFF_IDX_KEY)) || 0); } catch {}
  if (advance) {
    idx += 1;
    try { localStorage.setItem(PAYOFF_IDX_KEY, String(idx)); } catch {}
  }
  return idx;
}

async function generateVibeCard(mockAiUsage = null, posterThemeOverride = null, advanceAngle = false) {
  if (S.menuOpen) closeMenu();
  const snap = stats.getSnapshot();
  const nowDate = new Date();
  const sinceMs = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
  const aiUsage =
    mockAiUsage ||
    (T ? await invoke("get_daily_ai_usage", { sinceMs }).catch(() => null) : null);

  const posterTheme = resolvePosterTheme(posterThemeOverride);
  const perspectiveIndex = resolvePayoffIndex(advanceAngle);
  const ach = computeVibeAchievements({
    keys: snap.keys || 0,
    clicks: snap.clicks || 0,
    peakKpm: snap.peakKpm || 0,
    pets: snap.pets || 0,
    strikes: snap.strikes || 0,
    focusMins: snap.focusMins || 0,
    streakDays: snap.streakDays || 0,
    aiTurns: Math.max(Number(aiUsage?.total_turns) || 0, snap.aiTotal || 0),
    totalTokens: Number(aiUsage?.total_tokens) || 0,
    inputTokens: Number(aiUsage?.input_tokens) || 0,
    outputTokens: Number(aiUsage?.output_tokens) || 0,
    cacheTokens: Number(aiUsage?.cache_tokens) || 0,
    perspectiveIndex,
  });
  const angleLabel = ach.perspectives.length > 1 ? `${ach.activeIndex + 1}/${ach.perspectives.length}` : "";

  // 确保 WebGL canvas 在同一同步帧内拥有有效绘制缓冲
  render();
  const activeSkinMeta = S.activeCustomPet
    ? {
        id: "custom",
        name: S.activeCustomPet.name || "自创工坊宠",
        tag: `${S.activeCustomPet.name || "自创工坊宠"} · 3D 创意工坊`,
        accent: {
          main: S.activeCustomPet.colors?.accent || "#38bdf8",
          soft: S.activeCustomPet.colors?.secondary || "#e0f2fe",
          line: S.activeCustomPet.colors?.outline || "#2b211a",
          text: S.activeCustomPet.colors?.outline || "#1e293b",
          glow: "56,189,248",
        },
      }
    : SKIN();
  const dataUrl = renderVibeCardDataUrl({
    stats: snap,
    aiUsage,
    skin: activeSkinMeta,
    petCanvas: canvas3d && !canvas3d.hidden ? canvas3d : canvas,
    themeName: S.activeCustomPet ? "" : (S.customTheme?.name || ""),
    appVersion: S.appVersion,
    posterTheme,
    perspectiveIndex: ach.activeIndex,
  });
  const filename = `VibePaw-Report-${snap.date}.png`;
  const tokText = aiUsage?.total_tokens ? `${formatTokens(aiUsage.total_tokens)} Token · ` : "";
  const focusText = !aiUsage?.total_tokens && snap.focusMins > 0 ? `专注 ${snap.focusMins}m · ` : "";
  const clickText = !aiUsage?.total_tokens && snap.clicks > 0 ? `点击 ${snap.clicks.toLocaleString()} 次 · ` : "";
  const wordsText = snap.keys > 0 && ach.handWordsText ? `（约 ${ach.handWordsText}）` : "";
  const summary = `${snap.date} · ${tokText}${focusText}${clickText}${snap.keys.toLocaleString()} 键${wordsText} · 峰值 ${snap.peakKpm} KPM`;
  const caption = buildShareCaption({ stats: snap, aiUsage, perspectiveIndex: ach.activeIndex });

  if (T) {
    try {
      await invoke("open_vibe_card_window", {
        data: dataUrl,
        filename,
        date: snap.date,
        summary,
        caption,
        posterTheme,
        angleLabel,
      });
      setTimeout(() => maybePromptStar("delight"), 2400);
      return { ok: true, filename, dataUrl, aiUsage, caption, posterTheme, angleLabel };
    } catch (err) {
      console.warn("open_vibe_card_window failed", err);
    }
  }
  return { ok: true, filename, dataUrl, aiUsage, caption, posterTheme, angleLabel };
}

window.__VIBEPAW_AI_DEBUG = {
  set: (list) => {
    S.mcpAiMap.clear();
    applyAiStatuses(Array.isArray(list) ? list : []);
  },
  dismiss: (id) => triggerLocalDismiss(id),
  setToolEnabled: (id, enabled) => toggleAiToolMonitor(id, !!enabled),
  switchSkin: (id) => switchSkin(id),
  pressKey: (label) => pressKey(label),
  setShield: (active) => setPasswordShield(active),
  setPeek: (side) => setPeekMode(side),
  setSfx: (on) => setSfxEnabled(on),
  setTheme: (raw) => applyCustomTheme(raw, { persist: false, toast: false }),
  petHead: (side = 1) => petHead(side),
  stats: () => stats.getSnapshot(),
  exportVibeCard: (mockAiUsage = null) => generateVibeCard(mockAiUsage),
  openMenu: (x = 180, y = 40) => openMenu(x, y),
  closeMenu: () => closeMenu(),
  decodePet: (raw) => decodePetInput(raw),
  importCustomPet: (raw) => {
    const d = decodePetInput(raw);
    return d ? importCustomPetBlueprint(d, { activate: true, toast: false }) : null;
  },
  bubble: (opts) => showPetBubble(opts),
  showToast: (opts) => showUpdateToast(opts),
  hideToast: () => hideUpdateToast(),
  react: (action, message = "") => handleMcpPayload({ action: "react", reaction: action, message }),
  previewStarPrompt: () => showStarPromptToast(),
  starState: () => starPrompt.getState(),
  previewAutostartNudge: () => showAutostartNudgeBubble(),
  autostartNudgeState: () => autostartNudge.getState(),
  encourageState: () => encourage.getState(),
  setEncourageMode: (mode) => setEncourageMode(mode),
  setBreakReminder: (enabled) => setBreakReminder(enabled),
  setPetTheme: (petId, bp = null) => applyPetUiTheme(document.documentElement, getPetUiTheme(petId, bp)),
  layoutHud: () => layoutTopHud(true),
  state: () => {
    const now = performance.now();
    return {
      skin: SKIN().id,
      ai: getAiPerf(now),
      shield: !!S.passwordShield,
      peekSide: S.peekSide,
      sfxEnabled: S.sfxEnabled,
      themeName: S.customTheme?.name || null,
      bubbleVisible: !!(petBubbleEl && !petBubbleEl.hidden && petBubbleEl.classList.contains("show")),
      rateCount: [...aiPillMap.values()].filter((e) => e.rateEl && !e.rateEl.hidden).length,
      keyBadgeVisible: !!(keyBadge && keyBadge.classList.contains("show")),
      sleep: +S.sleep.toFixed(3),
      hearts: S.hearts.length,
      stars: S.stars.length,
      mood: live?.moodState?.() || null,
    };
  },
};

/* 3D 皮肤：旧实例先释放，再换一个新 canvas，保证拿到干净的 WebGL 上下文 */
let liveMountGen = 0;
async function mountLive(id, blueprint = null) {
  const gen = ++liveMountGen;
  try {
    live?.dispose?.();
  } catch (err) {
    console.error("live3d dispose failed", err);
  }
  live = null;
  if (!canvas3d) return;
  const fresh = canvas3d.cloneNode(false);
  canvas3d.replaceWith(fresh);
  canvas3d = fresh;
  applyStage3dRect();
  canvas3d.dataset.design = id || "";
  if (aiBar) aiBar.dataset.design = id || "";
  if (keyBadge) keyBadge.dataset.design = id || "";
  syncActivePetUiTheme();
  if (id) {
    try {
      const nextLive = await createLiveCat(canvas3d, id, blueprint);
      if (gen !== liveMountGen) {
        nextLive?.dispose?.();
        return;
      }
      live = nextLive;
      // 仅内置皮肤叠加全局自定义主题，避免覆盖工坊自创角色的专属键鼠与头饰
      if (id !== "custom" && live?.setTheme && S.customTheme) live.setTheme(S.customTheme);
    } catch (err) {
      console.error("live3d create failed", id, err);
    }
  }
  if (gen !== liveMountGen) return;
  canvas3d.hidden = !live;
  basePerfTier = forcedPerf || live?.tier || detectBasePerfTier();
  perfEma = 4;
  perfBootAt = performance.now();
  applyPerfTier(basePerfTier);
  layoutTopHud(true);
}

/* ---------------- 皮肤 / 缩放 ---------------- */
async function switchSkin(rawId) {
  // 旧版帽兜娃娃 doll / hoodie 指令（托盘 / MCP / 老菜单）自动迁移为圣诞奶蛙
  const id = resolveSkinId(rawId);
  const i = SKINS.findIndex((s) => s.id === id);
  if (i < 0) return;
  const prevKey = S.activeCustomPetId ? `custom:${S.activeCustomPetId}` : (SKINS[S.skinIndex]?.id || "");
  const generation = beginPetSwitch();
  S.activeCustomPetId = null;
  S.activeCustomPet = null;
  const skin = SKINS[i];
  S.skinIndex = i;
  syncActivePetUiTheme();
  // 先换 3D 实例再等图片，免得新皮肤配着旧模型渲染几帧；旧版 live3d 没有 id，也会重建
  if (skin.live3d !== live?.id) await mountLive(skin.live3d);
  if (generation !== petGeneration) return;
  saveCustomPets();
  hideKeyBadge();
  S.pressed.clear();
  S.liveHeld.clear();
  S.hearts.length = 0;
  S.stars.length = 0;
  S.puffs.length = 0;
  S.wasStriking = false;
  try { localStorage.setItem("vibepaw.skin", id); } catch {}
  syncHitShape();
  syncPresencePetKind();
  updateMenuState();
  if (!isObsMode && prevKey !== id && typeof playCharacterSfx === "function") playCharacterSfx();
  wakeFrame();
}

const RECOMMEND_SCALES = [0.4, 0.5, 0.65, 0.8, 1];
function recommendedScale(w, h) {
  if (!w || !h) return 0.65;
  const raw = Math.max(0.4, Math.min(1, Math.min((h * 0.3) / BASE_H, (w * 0.22) / BASE_W)));
  return RECOMMEND_SCALES.reduce((best, s) => (Math.abs(s - raw) < Math.abs(best - raw) ? s : best), 0.65);
}

async function getMonitorArea() {
  if (!T?.window?.currentMonitor) return null;
  try {
    const mon = (await T.window.currentMonitor()) || (await T.window.primaryMonitor?.());
    if (!mon) return null;
    const f = mon.scaleFactor || 1;
    const area = mon.workArea || { position: mon.position, size: mon.size };
    return {
      x: area.position.x / f,
      y: area.position.y / f,
      w: area.size.width / f,
      h: area.size.height / f,
    };
  } catch {
    return null;
  }
}

async function applyScale(v, { persist = true } = {}) {
  const next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v));
  const prev = S.uiScaleTarget || 1;
  if (Math.abs(next - prev) < 0.005) {
    if (persist) {
      try { BOOT_STORAGE?.setItem?.("vibepaw.scale", String(next)); } catch {}
    }
    return;
  }
  S.uiScaleTarget = next;
  const prevSize = windowSizeForScale(prev);
  const nextSize = windowSizeForScale(next);
  await invoke("resize_window", { scale: next });
  // 以脚底中点为锚缩放：宠物原地变大变小，不会往右下角长出屏幕
  if (S.winPos) {
    await invoke("move_window", {
      x: S.winPos.x + (prevSize.width - nextSize.width) / 2,
      y: S.winPos.y + (prevSize.height - nextSize.height),
    }).catch(() => {});
  }
  if (persist) {
    try { BOOT_STORAGE?.setItem?.("vibepaw.scale", String(next)); } catch {}
  }
  fit();
  await refreshWinPos();
  updateMenuState();
}

async function recenter() {
  if (S.peekSide) {
    S.peekSide = null;
    S.peekPopped = false;
    S.prePeekPos = null;
    S.peekViewport = null;
    S.peekFaceHit = null;
    S.peekDetachPending = hasWindowsDock();
    ++peekRequestGeneration;
    updatePeekBodyClasses();
  }
  if (!T?.window) return;
  const w = T.window.getCurrentWindow();
  const area = await getMonitorArea();
  if (!area) return;
  // 用可用区域（去掉菜单栏和程序坞），否则窗口下半截会钻到程序坞后面，右键菜单也被挡住
  const s = S.uiScaleTarget || 1;
  const winSize = windowSizeForScale(s);
  const x = area.x + Math.max(8, area.w - winSize.width - 24);
  const y = area.y + Math.max(8, area.h - winSize.height - 8);
  await w.setPosition(new T.dpi.LogicalPosition(x, y));
  await refreshWinPos();
  if (T) invoke("sync_geometry");
}

async function checkPermission(interactive) {
  if (!T) return true;
  if (interactive) {
    S.autostartSilent = false;
    updateScheduler?.clearAutostartSilent();
  }
  const ok = await invoke("accessibility_trusted");
  S.permission = !!ok;
  if (!ok) {
    if (interactive) {
      // 托盘/菜单快捷入口仅打开系统设置页与权限引导卡，绝不触发 tccutil reset；
      // 清理旧 TCC 条目严格限定在权限引导卡内用户显式点击「一键清理并去授权」CTA。
      invoke("open_accessibility_settings").catch(() => {});
    }
    if (interactive || !S.autostartSilent) {
      showPermissionTip(null, { interactive: !!interactive });
    }
  } else {
    hidePermissionTip();
  }
  scheduleTraySync();
  return ok;
}

/* ---------------- 菜单 ---------------- */
const menuEl = document.getElementById("menu");
const scaleValue = document.getElementById("scale-value");
/* 菜单里 − / + 一档一档走；和状态栏「大小」子菜单的档位一致，两头再各多一档 */
const SCALE_STEPS = [0.35, 0.4, 0.5, 0.65, 0.8, 1, 1.25, 1.5, 1.75, 2];
function stepScale(dir) {
  const cur = S.uiScaleTarget || 1;
  const next = dir > 0
    ? SCALE_STEPS.find((v) => v > cur + 0.005)
    : [...SCALE_STEPS].reverse().find((v) => v < cur - 0.005);
  if (next != null) applyScale(next);
}
if (T && !isObsMode) syncShortcutHints(menuEl, invoke);
function buildMenuStateSnapshot() {
  const scale = S.uiScaleTarget || 1;
  const active = S.aiEnabled
    ? S.aiStatuses.filter((s) => s.state === "working" || s.state === "attention")
    : [];
  const attnN = active.filter((s) => s.state === "attention").length;
  const workN = active.filter((s) => s.state === "working").length;
  const encPrefs = encourage.getPrefs();
  return {
    appVersion: S.appVersion || "1.9.10",
    skin: SKIN().id,
    scale,
    canSizeDown: scale > SCALE_STEPS[0] + 0.005,
    canSizeUp: scale < SCALE_STEPS[SCALE_STEPS.length - 1] - 0.005,
    toggles: {
      keyboard: !!S.showKeyboard,
      privacy: !!S.privacy,
      sfx: !!S.sfxEnabled,
      peek: !!S.peekSide,
      ai: !!S.aiEnabled,
      lock: !!S.locked,
      presence: !!S.presenceEnabled,
      breakReminder: !!encPrefs.breakReminder,
    },
    encourage: {
      mode: encPrefs.mode,
      breakReminder: !!encPrefs.breakReminder,
    },
    customThemeName: S.customTheme ? S.customTheme.name : "",
    customPets: S.customPets.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.colors?.primary || "#38bdf8",
      accent: p.colors?.accent || "",
    })),
    activeCustomPetId: S.activeCustomPetId || "",
    activeCustomPetColors: S.activeCustomPet?.colors
      ? {
          primary: S.activeCustomPet.colors.primary || "",
          accent: S.activeCustomPet.colors.accent || "",
          secondary: S.activeCustomPet.colors.secondary || "",
        }
      : null,
    menuMoreOpen: !!S.menuMoreOpen,
    presenceReminderReady: !!S.presenceReminderReady,
    menuAiOpen: !!S.menuAiOpen,
    menuSkinsOpen: !!S.menuSkinsOpen,
    menuImportOpen: !!S.menuImportOpen,
    menuAiToolsOpen: !!S.menuAiToolsOpen,
    menuImportHint: S.menuImportHint || "",
    menuImportHintErr: !!S.menuImportHintErr,
    aiCount: attnN + workN,
    aiWorkingOnly: attnN === 0 && workN > 0,
    aiItems: active.map((s) => ({
      id: s.id,
      name: s.name,
      state: s.state,
      detail: formatAiDetail(s),
    })),
    aiTools: buildAiToolsMenuEntries(S.aiRawStatuses, S.aiDisabledTools),
    updateInfo: S.updateInfo || null,
    permission: !!S.permission,
    agentApi: {
      enabled: !!S.agentApi?.enabled,
      port: Number(S.agentApi?.port) || 27520,
      hasToken: !!S.agentApi?.hasToken,
    },
  };
}

function openMenu(x, y, preserveScroll = false) {
  if (activeBubbleKind === "input-check") hidePetBubble();
  S.menuAt = { x, y };
  if (T) {
    markPresenceReminderReady();
    S.menuOpen = true;
    invoke("open_pet_menu", { state: buildMenuStateSnapshot() }).catch(() => {});
    return;
  }
  if (!S.menuOpen) invoke("set_menu_open", { open: true });
  S.menuOpen = true;
  if (S.peekSide) updatePeekBodyClasses();
  updateMenuState();
  // 原生 1:1 渲染 + 自适应滚动条：避免 WKWebView CSS zoom 模糊及小屏底部裁剪
  menuEl.style.zoom = "";
  const margin = 6;
  const maxW = Math.max(160, window.innerWidth - margin * 2);
  const maxH = Math.max(140, window.innerHeight - margin * 2);
  const mw = Math.min(Math.ceil(menuEl.offsetWidth || 224), maxW);
  const mh = Math.min(Math.ceil(menuEl.scrollHeight || 340), maxH);
  const left = Math.max(margin, Math.min(x, window.innerWidth - mw - margin));
  const rawTop = y + mh > window.innerHeight - margin ? y - mh : y;
  const top = Math.max(margin, Math.min(rawTop, window.innerHeight - mh - margin));
  menuEl.style.left = left + "px";
  menuEl.style.top = top + "px";
  if (!preserveScroll) menuEl.scrollTop = 0;
  menuEl.classList.add("open");
}
function closeMenu() {
  if (!S.menuOpen) return;
  S.menuOpen = false;
  S.menuMoreOpen = false;
  S.menuAiOpen = false;
  S.menuSkinsOpen = false;
  S.menuImportOpen = false;
  S.menuAiToolsOpen = false;
  S.menuImportHint = "";
  S.menuImportHintErr = false;
  if (T) invoke("close_pet_menu").catch(() => {});
  invoke("set_menu_open", { open: false });
  menuEl.classList.remove("open");
  if (S.peekSide) updatePeekBodyClasses();
}
window.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  if (isPetCanvas(e.target)) finishPetContext(petContextPress.current(),e.clientX,e.clientY);
});
window.addEventListener("mousedown", (e) => {
  if (e.button === 2 && isPetCanvas(e.target)) {
    const token = petContextPress.begin(visiblePetAt(e.clientX,e.clientY));
    // Preserve Mac's established on-press behavior without toggling again on release.
    if (isMacPlatform) finishPetContext(token,e.clientX,e.clientY);
    return;
  }
  if (e.button === 2) petContextPress.cancel();
  if (S.menuOpen && !menuEl.contains(e.target)) closeMenu();
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && S.menuOpen) closeMenu();
});

function updateMenuState() {
  const verEl = document.getElementById("app-version");
  if (verEl) {
    verEl.textContent = `v${S.appVersion || "1.9.10"}`;
    verEl.classList.toggle("has-update", !!S.updateInfo?.available);
    verEl.title = S.updateInfo?.available && S.updateInfo?.version
      ? `发现新版本 v${S.updateInfo.version}，点击立即升级`
      : "点击检查版本更新";
  }
  applySkinPickerDOM({
    pickerEl: document.getElementById("skin-picker"),
    activeSkin: SKIN().id,
    customPets: S.customPets,
    activeCustomPetId: S.activeCustomPetId || "",
    expanded: !!S.menuSkinsOpen,
  });
  const scale = S.uiScaleTarget || 1;
  if (scaleValue) scaleValue.textContent = `${Math.round(scale * 100)}%`;
  const down = menuEl.querySelector('[data-act="size-down"]');
  const up = menuEl.querySelector('[data-act="size-up"]');
  if (down) down.disabled = scale <= SCALE_STEPS[0] + 0.005;
  if (up) up.disabled = scale >= SCALE_STEPS[SCALE_STEPS.length - 1] - 0.005;
  const encPrefs = encourage.getPrefs();
  const map = {
    keyboard: S.showKeyboard,
    privacy: S.privacy,
    sfx: S.sfxEnabled,
    peek: !!S.peekSide,
    ai: S.aiEnabled,
    lock: S.locked,
    breakReminder: !!encPrefs.breakReminder,
  };
  menuEl.querySelectorAll("[data-toggle]").forEach((el) => {
    const on = !!map[el.dataset.toggle];
    el.classList.toggle("on", on);
    el.setAttribute("aria-checked", String(on));
  });
  menuEl.querySelectorAll("[data-encourage-mode]").forEach((el) => {
    const on = el.dataset.encourageMode === encPrefs.mode;
    el.classList.toggle("active", on);
    el.setAttribute("aria-checked", String(on));
  });
  const breakBtn = document.getElementById("encourage-break-btn");
  if (breakBtn) breakBtn.classList.toggle("is-muted", encPrefs.mode !== "gentle");
  const themeResetBtn = document.getElementById("menu-theme-reset");
  const themeLabelEl = document.getElementById("theme-label");
  const themeKbdEl = document.getElementById("theme-kbd");
  if (themeResetBtn) themeResetBtn.hidden = !S.customTheme;
  if (themeLabelEl) themeLabelEl.textContent = S.customTheme ? `主题：${S.customTheme.name}` : "导入角色 / 主题文件";
  if (themeKbdEl) themeKbdEl.textContent = S.customTheme ? "已应用" : "JSON";
  const moreEl = document.getElementById("menu-more");
  const moreBtn = menuEl.querySelector('[data-act="toggle-more"]');
  if (moreEl) moreEl.hidden = !S.menuMoreOpen;
  const aiDrawerEl = document.getElementById("ai-companion-drawer");
  const aiDrawerBtn = document.getElementById("ai-drawer-toggle");
  if (aiDrawerEl) aiDrawerEl.hidden = !S.menuAiOpen;
  if (aiDrawerBtn) aiDrawerBtn.setAttribute("aria-expanded", String(!!S.menuAiOpen));
  const impPanel = document.getElementById("workshop-import-panel");
  const impBtn = document.getElementById("ws-import-toggle");
  const impHint = document.getElementById("ws-imp-hint");
  if (impPanel) impPanel.hidden = !S.menuImportOpen;
  if (impBtn) impBtn.setAttribute("aria-expanded", String(!!S.menuImportOpen));
  if (impHint && S.menuImportHint) {
    impHint.textContent = S.menuImportHint;
    impHint.classList.toggle("is-err", !!S.menuImportHintErr);
  }
  if (moreBtn) moreBtn.setAttribute("aria-expanded", String(!!S.menuMoreOpen));
  // AI 计数小徽章
  const aiCountEl = document.getElementById("ai-menu-count");
  if (aiCountEl) {
    const attnN = S.aiEnabled ? S.aiStatuses.filter((s) => s.state === "attention").length : 0;
    const workN = S.aiEnabled ? S.aiStatuses.filter((s) => s.state === "working").length : 0;
    const total = attnN + workN;
    aiCountEl.hidden = total === 0;
    aiCountEl.textContent = String(total);
    aiCountEl.classList.toggle("working", attnN === 0 && workN > 0);
  }
  renderAiMenuList(false);
  // 在线升级按钮
  const upBtn = document.getElementById("menu-update");
  const upLabel = document.getElementById("update-label");
  const upBadge = document.getElementById("update-badge");
  if (upBtn && upLabel && upBadge) {
    const u = S.updateInfo;
    const isErr = isUpdateInfoError(u);
    upBtn.classList.toggle("update-ready", !!u?.available);
    upBtn.classList.toggle("muted", !u?.available && !u?.installing && !u?.checking && isErr);
    upBadge.hidden = !u?.available;
    if (u?.installing) {
      upLabel.textContent =
        u.phase === "opened"
          ? (isMacPlatform ? "安装镜像已打开…" : "安装程序已启动…")
          : u.phase === "restarting"
            ? "安装完成，正在重启…"
            : u.phase === "installing"
              ? (isMacPlatform ? "正在自动安装更新…" : "正在启动安装程序…")
              : u.percent != null
                ? `正在下载更新 ${u.percent}%…`
                : "正在下载更新…";
    } else if (u?.checking) {
      upLabel.textContent = "正在检查更新…";
    } else if (u?.available && u.version) {
      upLabel.textContent = `升级到 v${u.version}`;
    } else if (isErr) {
      upLabel.textContent = "检查更新失败 · 点击重试";
    } else if (u?.message) {
      upLabel.textContent = u.message;
    } else {
      upLabel.textContent = "检查更新";
    }
    upBtn.title = isErr ? (u?.message || "检查更新失败，点击重试") : upLabel.textContent;
  }
  // 有权限时不占一行；没权限才显示成醒目的橙色入口
  const permEl = menuEl.querySelector("[data-perm]");
  if (permEl) permEl.hidden = !!S.permission;
  const agentToggleEl = document.getElementById("menu-agent-api");
  const agentSubEl = document.getElementById("agent-api-sub");
  const agentPanelEl = document.getElementById("agent-api-panel");
  const agentPortEl = document.getElementById("agent-api-port-label");
  const agentOn = !!S.agentApi?.enabled;
  if (agentToggleEl) {
    agentToggleEl.classList.toggle("on", agentOn);
    agentToggleEl.setAttribute("aria-checked", String(agentOn));
  }
  if (agentSubEl) {
    agentSubEl.textContent = agentOn
      ? "已开启 · AI 助手可实时热上桌"
      : "默认关闭 · 允许 AI 助手热捏 3D 宠";
  }
  if (agentPanelEl) agentPanelEl.hidden = !agentOn;
  if (agentPortEl) agentPortEl.textContent = `127.0.0.1:${Number(S.agentApi?.port) || 27520}`;
  if (T && S.menuOpen) {
    invoke("sync_pet_menu_state", { state: buildMenuStateSnapshot() }).catch(() => {});
  }
  scheduleTraySync();
}

function scheduleTraySync(delay = 60) {
  if (!T) return;
  clearTimeout(traySyncTimer);
  traySyncTimer = setTimeout(() => {
    traySyncTimer = 0;
    const skin = getActiveSkinId();
    invoke("sync_bridge_state", {
      skin,
      keyboard: !!S.showKeyboard,
      theme: S.customTheme,
      customPet: S.activeCustomPet,
    }).catch(() => {});
    invoke("sync_tray_state", {
      skin,
      scale: S.uiScaleTarget || 1,
      keyboard: !!S.showKeyboard,
      privacy: !!S.privacy,
      sfx: !!S.sfxEnabled,
      peeking: !!S.peekSide,
      locked: !!S.locked,
      permission: !!S.permission,
      aiEnabled: !!S.aiEnabled,
      autostartLabel: autostartCopy.trayLabel,
      updateVersion: S.updateInfo?.available ? S.updateInfo.version : null,
      updateLabel: trayUpdateLabel(S.updateInfo),
    }).catch(() => {});
  }, Math.max(0, delay));
}

async function resetScaleToRecommended() {
  try {
    BOOT_STORAGE?.removeItem?.("vibepaw.scale");
    BOOT_STORAGE?.removeItem?.("keypet.scale");
    BOOT_STORAGE?.removeItem?.("starpet.scale");
  } catch {}
  const area = (await getMonitorArea()) || S.mon;
  const autoScale = area ? recommendedScale(area.w, area.h) : 0.65;
  await applyScale(autoScale, { persist: false });
  await recenter();
  updateMenuState();
  if (!T && S.menuOpen && S.menuAt) openMenu(S.menuAt.x, S.menuAt.y);
}

if (scaleValue) {
  scaleValue.addEventListener("dblclick", resetScaleToRecommended);
}

async function handleMenuAction(act, data = {}) {
  if (act === "try-input") {
    closeMenu();
    startInputCheck();
    return;
  }
  if (act === "ai-focus") {
    if (T && data.aiId) invoke("focus_ai_tool", { id: data.aiId }).catch(() => {});
    closeMenu();
    return;
  }
  if (act === "toggle-ai-drawer") {
    S.menuAiOpen = typeof data.open === "boolean" ? data.open : !S.menuAiOpen;
    updateMenuState();
    if (!T) openMenu(S.menuAt?.x ?? 180, S.menuAt?.y ?? 40, true);
    return;
  }
  if (act === "toggle-ai-tools") {
    S.menuAiToolsOpen = typeof data.open === "boolean" ? data.open : !S.menuAiToolsOpen;
    renderAiMenuList();
    updateMenuState();
    if (!T) openMenu(S.menuAt?.x ?? 180, S.menuAt?.y ?? 40, true);
    return;
  }
  if (act === "ai-tool-toggle" && data.aiId) {
    toggleAiToolMonitor(data.aiId);
    if (!T) openMenu(S.menuAt?.x ?? 180, S.menuAt?.y ?? 40, true);
    return;
  }
  if (act === "size-reset") {
    await resetScaleToRecommended();
    return;
  }
  // 大小按钮连点调整，菜单保持打开
  if (act === "size-down" || act === "size-up") {
    await stepScale(act === "size-up" ? 1 : -1);
    updateMenuState();
    if (!T) openMenu(S.menuAt.x, S.menuAt.y);
    return;
  }
  if (act === "skin") {
    userSwitchedSkin = true;
    await switchSkin(data.skin);
  }
  else if (act === "custom-pet" && data.petId) await switchToCustomPet(data.petId);
  else if (act === "custom-pet-edit" && data.petId) {
    const found = S.customPets.find((p) => p.id === data.petId);
    closeMenu();
    const url = found ? buildWorkshopShareUrl(found) : WORKSHOP_PUBLIC_URL;
    if (T) invoke("open_external_url", { url }).catch(() => {});
    else window.open(url, "_blank");
    return;
  }
  else if (act === "custom-pet-del" && data.petId) {
    await removeCustomPet(data.petId);
    return;
  }
  else if (act === "toggle-import") {
    S.menuImportOpen = typeof data.open === "boolean" ? data.open : !S.menuImportOpen;
    if (!S.menuImportOpen) {
      S.menuImportHint = "";
      S.menuImportHintErr = false;
    }
    updateMenuState();
    if (!T) openMenu(S.menuAt?.x ?? 180, S.menuAt?.y ?? 40, true);
    return;
  }
  else if (act === "workshop-import-text") {
    closeMenu();
    await loadThemeOrPetText(data.text || "", data.fileName || "");
    return;
  }
  else if (act === "import-submit") {
    const txtEl = document.getElementById("ws-imp-text");
    const raw = txtEl?.value || "";
    const ok = await loadThemeOrPetText(raw);
    if (ok) {
      if (txtEl) txtEl.value = "";
      closeMenu();
    }
    return;
  }
  else if (act === "import-clip") {
    closeMenu();
    await importWorkshopFromClipboard();
    return;
  }
  else if (act === "workshop-open") {
    closeMenu();
    if (T) invoke("open_external_url", { url: WORKSHOP_PUBLIC_URL }).catch(() => {});
    else window.open(WORKSHOP_PUBLIC_URL, "_blank");
    return;
  }
  else if (act === "plaza-open") {
    closeMenu();
    if (T) invoke("open_external_url", { url: PLAZA_PUBLIC_URL }).catch(() => {});
    else window.open(PLAZA_PUBLIC_URL, "_blank");
    return;
  }
  else if (act === "presence-toggle") {
    if (T) {
      await savePresenceEnabled(!S.presenceEnabled && !S.presencePersistError);
      return;
    }
    S.presenceEnabled = !S.presenceEnabled;
    updateMenuState();
    return;
  } else if (act === "workshop-paste") {
    closeMenu();
    await importWorkshopFromClipboard();
    return;
  }
  else if (act === "recenter") await recenter();
  else if (act === "keyboard") {
    S.showKeyboard = !S.showKeyboard;
    S.peekToggleAt = performance.now();
    if (!S.showKeyboard) releaseAllLiveKeys();
    wakeFrame();
  }
  else if (act === "privacy") {
    if (T) {
      invoke("set_bridge_privacy", { enabled: !S.privacy }).catch(console.error);
      return;
    }
    S.privacy = !S.privacy;
    syncSfxGuards();
    if (S.privacy) hideKeyBadge();
    renderAiBar();
    renderAiMenuList();
  } else if (act === "sfx") {
    setSfxEnabled(!S.sfxEnabled);
  } else if (act === "peek") {
    togglePeekMode();
  } else if (act === "cursor-studio") {
    closeMenu();
    if (T) invoke("open_cursor_studio").catch(() => {});
    else window.open("cursor-studio.html", "_blank");
    return;
  } else if (act === "vibe-card") {
    closeMenu();
    await generateVibeCard();
    return;
  } else if (act === "quota-widget") {
    closeMenu();
    if (T) invoke("open_quota_widget", { mode: "card" }).catch(() => {});
    return;
  } else if (act === "quota-widget-desktop") {
    closeMenu();
    if (T) invoke("open_quota_widget", { mode: "desktop" }).catch(() => {});
    return;
  } else if (act === "widget-guide") {
    closeMenu();
    if (T) invoke("open_quota_widget", { mode: "guide" }).catch(() => {});
    return;
  } else if (act === "vibe-widget") {
    closeMenu();
    if (T) invoke("open_vibe_widget", { alwaysOnTop: null }).catch(() => {});
    return;
  } else if (act === "both-widgets") {
    closeMenu();
    if (T) invoke("open_both_desktop_widgets").catch(() => {});
    return;
  } else if (act === "close-widgets") {
    closeMenu();
    if (T) invoke("close_all_desktop_widgets").catch(() => {});
    return;
  } else if (act === "toggle-skins") {
    S.menuSkinsOpen = typeof data.open === "boolean" ? data.open : !S.menuSkinsOpen;
    updateMenuState();
    if (!T) {
      openMenu(S.menuAt?.x ?? 180, S.menuAt?.y ?? 40, true);
    }
    return;
  } else if (act === "toggle-more") {
    S.menuMoreOpen = typeof data.open === "boolean" ? data.open : !S.menuMoreOpen;
    updateMenuState();
    if (!T) {
      openMenu(S.menuAt?.x ?? 180, S.menuAt?.y ?? 40, true);
      if (S.menuMoreOpen) {
        requestAnimationFrame(() => {
          const moreEl = document.getElementById("menu-more");
          moreEl?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        });
      }
    }
    return;
  } else if (act === "theme-import") {
    closeMenu();
    await openNativeImportPicker();
    return;
  } else if (act === "theme-reset") {
    await applyCustomTheme(null, { persist: true, toast: true });
  } else if (act === "ai") {
    setAiMonitorEnabled(!S.aiEnabled);
    updateMenuState();
    if (!T) openMenu(S.menuAt?.x ?? 180, S.menuAt?.y ?? 40, true);
    return;
  } else if (act === "encourage-mode" && data.mode) {
    setEncourageMode(data.mode);
    return;
  } else if (act === "encourage-break") {
    setBreakReminder(!encourage.getPrefs().breakReminder);
    return;
  } else if (act === "lock") {
    S.locked = !S.locked;
    invoke("set_lock", { locked: S.locked });
  } else if (act === "perm") {
    checkPermission(true);
  } else if (act === "autostart") {
    await autostartCtrl.toggle();
    return;
  } else if (act === "autostart-nudge-enable") {
    const res = await autostartCtrl.setEnabled(true);
    if (res?.ok && res.state?.enabled) {
      renderInlineAutostartNudgeBanner(res.state);
    }
    return;
  } else if (act === "autostart-nudge-dismiss") {
    autostartNudge.markDismissed();
    renderInlineAutostartNudgeBanner(autostartCtrl.getState());
    if (activeBubbleKind === "autostart-nudge") hidePetBubble();
    return;
  } else if (act === "agent-api-toggle") {
    const nextEnabled = !S.agentApi?.enabled;
    if (T) {
      const res = await invoke("set_agent_api_enabled", { enabled: nextEnabled }).catch(() => null);
      if (res && typeof res === "object") {
        S.agentApi = { enabled: !!res.enabled, port: Number(res.port) || 27520, hasToken: !!res.hasToken };
      }
    } else {
      S.agentApi = { ...(S.agentApi || {}), enabled: nextEnabled };
    }
    updateMenuState();
    return;
  } else if (act === "agent-api-copy-prompt") {
    await copyAgentPetPrompt();
    return;
  } else if (act === "agent-api-rotate") {
    if (T) {
      const res = await invoke("rotate_agent_api_token").catch(() => null);
      if (res && typeof res === "object") {
        S.agentApi = { enabled: !!res.enabled, port: Number(res.port) || 27520, hasToken: !!res.hasToken };
      }
    }
    showUpdateToast({
      kind: "latest",
      text: "本机 Agent 密钥已重置，旧密钥立即失效",
      autoHideMs: 3200,
    });
    updateMenuState();
    return;
  } else if (act === "obs-copy") {
    await copyObsUrl();
  } else if (act === "mcp-copy") {
    await copyMcpConfig();
  } else if (act === "update") {
    await handleUpdateAction();
    return;
  } else if (act === "github") {
    openGithubStarPage({ celebrate: false });
  } else if (act === "quit") invoke("quit_app");
  updateMenuState();
  if (act !== "perm") closeMenu();
}

menuEl.addEventListener("click", (e) => {
  const t = e.target.closest("[data-act]");
  if (!t) return;
  handleMenuAction(t.dataset.act, {
    skin: t.dataset.skin,
    aiId: t.dataset.aiId,
    petId: t.dataset.petId,
    mode: t.dataset.encourageMode,
  });
});


const tipEl = document.getElementById("tip");
const tipDescEl = document.getElementById("tip-desc");
const DEFAULT_TIP_DESC =
  "右键菜单与拖动已可用；前往「系统设置 → 隐私与安全性 → 输入监控」勾选 VibePaw（调试版勾选当前终端 / IDE）即可同步敲键盘。";

function showPermissionTip(subText = null, { interactive = false } = {}) {
  if (T) {
    if (tipEl) tipEl.classList.remove("show");
    invoke("open_permission_guide", { interactive: !!interactive }).catch(() => {});
    return;
  }
  if (!tipEl) return;
  if (tipDescEl) tipDescEl.textContent = subText || DEFAULT_TIP_DESC;
  tipEl.classList.add("show");
  layoutTopHud(true);
  requestAnimationFrame(() => syncHitShape());
}

function hidePermissionTip() {
  if (T) invoke("close_permission_guide").catch(() => {});
  if (!tipEl || !tipEl.classList.contains("show")) return;
  tipEl.classList.remove("show");
  requestAnimationFrame(() => syncHitShape());
}

document.getElementById("tip-open-perm")?.addEventListener("click", (e) => {
  e.stopPropagation();
  if (T) invoke("open_accessibility_settings").catch(() => {});
  showPermissionTip("已为你打开「输入监控」设置页，勾选后点击「重新检测」（如系统提示需重启，重启应用即可生效）。");
});

document.getElementById("tip-recheck")?.addEventListener("click", async (e) => {
  e.stopPropagation();
  const ok = await checkPermission(false);
  if (ok) {
    hidePermissionTip();
    showPetBubble({ title: "输入监控已就绪", text: "现在可以实时同步敲键啦 ✨", ttlMs: 3600 });
  } else {
    showPermissionTip("暂未检测到键盘权限；确认在系统设置勾选后，重启应用即可生效。");
  }
});

document.getElementById("tip-close")?.addEventListener("click", (e) => {
  e.stopPropagation();
  hidePermissionTip();
});

/* ---------------- 循环 ---------------- */
let last = performance.now();
let frameRaf = 0;
let forceRenderNext = false;
function scheduleNextFrame() {
  if (document.hidden || frameRaf) return;
  frameRaf = requestAnimationFrame(frame);
}
function wakeFrame(force = false) {
  if (document.hidden) return;
  if (force) forceRenderNext = true;
  if (!frameRaf) frameRaf = requestAnimationFrame(frame);
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    petContextPress.cancel();
    clearPetVisibleHit();
    syncHitShape();
    pressGeneration += 1;
    cancelPetLanding();
    if (downAt || dragging) endPress(true);
    if (frameRaf) {
      cancelAnimationFrame(frameRaf);
      frameRaf = 0;
    }
  } else {
    last = performance.now();
    syncHitShape();
    wakeFrame(true);
  }
});
/* 原生 rAF 分频限帧 + 隐身暂停：去除 setTimeout 叠层早醒抖帧；
   高配活跃 60fps / 待机 30fps / 深睡 15fps；低配活跃 40fps / 待机 20fps / 深睡 10fps。 */
function isFrameActive(now) {
  const ai = getAiPerf(now);
  return (
    now - S.lastInput < 3000 ||
    now - S.lastMouseMove < 3000 ||
    now - (S.ptrAt || -1e9) < 1500 ||
    now - (S.peekToggleAt || -1e9) < 950 ||
    S.peekHover ||
    downAt ||
    dragging ||
    S.menuOpen ||
    S.hearts.length > 0 ||
    S.stars.length > 0 ||
    S.puffs.length > 0 ||
    (live?.moodState?.()?.strike ?? 0) > 0.08 ||
    !!live?.isAnimating?.() ||
    now < (S.petUntil || 0) ||
    S.passwordShield ||
    now < (S.mcpWaveUntil || 0) ||
    now < (S.mcpGrumpyUntil || 0) ||
    now < (S.aiBarAnimUntil || 0) ||
    ai.waiting ||
    ai.celebrating
  );
}
function frameInterval(now, active) {
  if (document.hidden) return 250;
  if (perfTier === "low") {
    if (active) return 1000 / 40;
    return S.sleep > 0.9 ? 1000 / 10 : 1000 / 20;
  }
  if (active) return 1000 / 60;
  return S.sleep > 0.9 ? 1000 / 15 : 1000 / 30;
}
function frame(now) {
  frameRaf = 0;
  const frameNow = Number.isFinite(now) ? Math.max(now, last) : performance.now();
  const active = isFrameActive(frameNow);
  const gap = frameInterval(frameNow, active);
  if (!forceRenderNext && gap && frameNow - last < gap - 4.0) {
    scheduleNextFrame();
    return;
  }
  forceRenderNext = false;
  const tWorkStart = performance.now();
  const dt = Math.min(0.11, Math.max(0.001, (frameNow - last) / 1000));
  last = frameNow;
  S.t += dt;

  // 窗口尺寸变化时重建变换
  if (S.lastW !== window.innerWidth || S.lastH !== window.innerHeight) {
    S.lastW = window.innerWidth;
    S.lastH = window.innerHeight;
    fit();
  }

  const ai = getAiPerf(frameNow);

  // 睡眠判定（默认 75 秒无键鼠输入；水豚等分层节奏皮肤由 live.sleepIdleSec 接管，AI 等确认 / 庆祝 / 密码护盾 / MCP 反应时不睡着）
  const idle = (frameNow - Math.max(S.lastInput, S.lastMouseMove)) / 1000;
  const sleepIdleSec = Number.isFinite(live?.sleepIdleSec) ? live.sleepIdleSec : 75;
  const aiAwake = ai.waiting || ai.celebrating || S.passwordShield || frameNow < (S.mcpWaveUntil || 0);
  S.sleepRaw = idle > sleepIdleSec && !aiAwake ? 1 : 0;
  const sleepRate = S.sleepRaw < S.sleep ? 6.5 : 2.2;
  S.sleep += (S.sleepRaw - S.sleep) * Math.min(1, dt * sleepRate);

  // 摸头 / 眯眼回落
  if (!S.headHover && !downAt) S.squint += (0 - S.squint) * Math.min(1, dt * 5);
  else if (S.headHover) S.squint += (0.9 - S.squint) * Math.min(1, dt * 8);

  // 眨眼
  S.blinkTimer -= dt;
  if (S.blinkTimer <= 0) {
    S.blinkPhase = 1;
    S.blinkTimer = 2.2 + Math.random() * 3.6;
  }
  if (S.blinkPhase > 0) {
    S.blinkPhase -= dt * 9;
    S.close = Math.max(0, S.blinkPhase);
  } else {
    S.close = 0;
  }

  // 显式弹簧按固定最大子步 <= 1/60s 积分，放宽 dt 上限至 0.11s 同时杜绝低帧变慢动作或发散
  const springSteps = Math.max(1, Math.ceil(dt * 60));
  const subDt = dt / springSteps;

  // 弹簧：弹跳 & 倾斜
  for (let i = 0; i < springSteps; i++) {
    S.bobV += (-S.bobY * 180 - S.bobV * 15) * subDt;
    S.bobY = Math.max(-16, Math.min(6, S.bobY + S.bobV * subDt));
    S.tiltV += (-S.tilt * 120 - S.tiltV * 13) * subDt;
    S.tilt = Math.max(-0.06, Math.min(0.06, S.tilt + S.tiltV * subDt));
  }

  // —— 打字律动引擎（能量/摇摆/击晃/低头/弹跳） ——
  const nowMs2 = frameNow;
  const kbVisNow = isKeyboardVisible();
  const isTyping = nowMs2 - S.lastKeyAt < 650;
  const mousing = kbVisNow && nowMs2 - S.lastMouseMove < 850 && S.sleep < 0.3;
  const pureTyping = isTyping && !mousing;

  // 打字能量：近 950ms 的击键密度
  while (S.recentKeys.length && nowMs2 - S.recentKeys[0] > 950) S.recentKeys.shift();
  const eT = Math.min(1, S.recentKeys.length / 7);
  S.typingEnergy += (eT - S.typingEnergy) * easeDt(dt, 9);
  S.energy = S.typingEnergy;

  // 低头弓背（专注打字姿态）
  S.hunch += ((isTyping && kbVisNow ? 0.45 + S.typingEnergy * 0.55 : 0) - S.hunch) * easeDt(dt, 10);
  // 身体小跳 / 键盘下沉 / 无键盘听节奏律动与贴边探头倾听
  S.hop = Math.max(0, S.hop - dt * 11.5);
  S.kbBounce = Math.max(0, S.kbBounce - dt * 15);
  S.rhythmBeat = (S.rhythmBeat || 0) * Math.exp(-dt * 7.5);
  if (S.rhythmBeat < 0.004) S.rhythmBeat = 0;
  const wantPeekListen = isPeekingHidden() && nowMs2 - (S.lastKeyAt || -1e9) < 1150;
  if (!!S.peekListening !== wantPeekListen) {
    S.peekListening = wantPeekListen;
    document.body.classList.toggle("peek-listening", wantPeekListen);
  }
  let wantPeekHover = false;
  if (isPeekingHidden() && !S.menuOpen && S.ptrLocal && nowMs2 - (S.ptrAt || -1e9) < 1200) {
    const ui = S.uiScale || 1;
    const lx = (S.ptrLocal.x - (S.offX || 0)) / ui;
    const ly = (S.ptrLocal.y - (S.offY || 0)) / ui;
    const hit = S.peekFaceHit;
    if (hit) wantPeekHover = lx >= hit[0] && lx <= hit[2] && ly >= hit[1] && ly <= hit[3];
    else if (ly >= 45 && ly <= 465) {
      wantPeekHover = S.peekSide === "left" ? lx >= -12 && lx <= 205 : lx >= 355 && lx <= 572;
    }
  }
  S.peekHover = wantPeekHover;
  // 摇摆振荡器 + 弹簧：打字时有节奏地左右晃（无键盘/贴边时保持柔和微律动）
  if (pureTyping) S.groovePhase += dt * (4.8 + S.typingEnergy * 5.2);
  const wave = Math.sin(S.groovePhase) * (0.58 + S.typingEnergy * 0.44);
  const swayT = pureTyping
    ? kbVisNow
      ? clampNum(wave * 0.5 + S.keyBias * 0.38, -0.9, 0.9)
      : clampNum(wave * 0.22, -0.32, 0.32)
    : mousing && isTyping
      ? Math.sin(S.groovePhase) * 0.12
      : 0;
  for (let i = 0; i < springSteps; i++) {
    S.rockVel += (-S.rock * 140 - S.rockVel * 14) * subDt;
    S.rock = clampNum(S.rock + S.rockVel * subDt, -1, 1);
    S.swayVel += ((swayT - S.sway) * 118 - S.swayVel * 16) * subDt;
    S.sway = clampNum(S.sway + S.swayVel * subDt, -1.2, 1.2);
  }
  S.earKick *= Math.exp(-dt * 8);
  // 画中鼠标跟动
  S.mouseOff.x += (S.mouseOffT.x - S.mouseOff.x) * easeDt(dt, 22);
  S.mouseOff.y += (S.mouseOffT.y - S.mouseOff.y) * easeDt(dt, 22);

  if (S.hearts.length) {
    for (const h of S.hearts) {
      h.t += dt * 1.1;
      h.y += h.vy * dt;
      h.x += Math.sin(h.t * 6) * 12 * dt;
    }
    S.hearts = S.hearts.filter((h) => h.t < 1);
  }
  if (S.stars.length) {
    for (const st of S.stars) {
      st.t += dt * 1.75;
      st.x += st.vx * dt;
      st.y += st.vy * dt;
      st.vy += 65 * dt;
    }
    S.stars = S.stars.filter((st) => st.t < 1);
  }
  if (S.puffs.length) {
    for (const pf of S.puffs) {
      pf.t += dt * 1.1;
      pf.x += pf.vx * dt;
      pf.y += pf.vy * dt;
      pf.vx *= Math.pow(0.28, dt);
    }
    S.puffs = S.puffs.filter((pf) => pf.t < 1);
  }

  if (!document.hidden) {
    render(ai, frameNow);
    const workMs = performance.now() - tWorkStart;
    updatePerfGovernor(tWorkStart, workMs, active);
  }
  scheduleNextFrame();
}

function applyTransform() {
  const w = window.innerWidth || document.documentElement.clientWidth || BASE_W;
  const maxDpr = document.documentElement.dataset.perf === "low" ? (w <= 380 ? 2 : 1.5) : 2;
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.translate(S.offX || 0, S.offY || 0);
  ctx.scale(S.uiScale || 1, S.uiScale || 1);
}

let stageHad2d = false;
let peekClipCanvas = null, peekClipViewport = null;
function render(aiArg = null, frameNowArg = null) {
  const skin = SKIN();
  const now = Number.isFinite(frameNowArg) ? frameNowArg : performance.now();
  const ai = aiArg || getAiPerf(now);
  const effectiveAi = now < (S.mcpWaveUntil || 0) ? { ...ai, waiting: true } : ai;
  const moodDebug =
    (now < (S.mcpGrumpyUntil || 0) ? "grumpy" : null) || window.__DIMO_MOOD_DEBUG || null;
  document.body.classList.toggle("fallback-2d", !liveOn());
  if (skin.live3d && live) {
    canvas3d.hidden = false;
    const kbVisible = isKeyboardVisible();
    const peekHidden = isPeekingHidden();
    const viewport = peekHidden ? S.peekViewport : null;
    if (peekClipCanvas !== canvas3d || peekClipViewport !== viewport) {
      peekClipCanvas = canvas3d;
      peekClipViewport = viewport;
      canvas3d.style.clipPath = viewport
        ? `inset(${viewport.top*100}% ${(1-viewport.right)*100}% ${(1-viewport.bottom)*100}% ${viewport.left*100}%)` : "";
    }
    const screenPtr = S.screenPtr && now - (S.screenPtrAt || -1e9) < 5000 ? S.screenPtr : null;
    const drewKeyTap = live.frame({
      checkTapSince: inputCheck?.keyAt ?? Infinity,
      t: S.t,
      now,
      sleep: S.sleep,
      close: S.close,
      squint: 0,
      showKeyboard: kbVisible,
      snowActive: petSnowActive && live.id === "naiwa" && !petReducedMotion?.matches
        && !S.menuOpen && !downAt && !S.mouseLeft && !S.mouseRight
        && now - Math.max(S.lastInput, S.lastMouseMove) > 3000,
      peekSide: peekHidden ? S.peekSide : null,
      peekViewport: viewport,
      peekLimitCrop: peekHidden && hasWindowsDock(),
      peekDetached: S.peekDetachPending,
      peekHover: peekHidden && !!S.peekHover,
      rhythmBeat: S.rhythmBeat || 0,
      rhythmSide: S.rhythmSide || 1,
      rhythmActive: !kbVisible && now - (S.lastKeyAt || -1e9) < 1200,
      mouseDown: kbVisible && (S.mouseLeft || S.mouseRight),
      lastMouse: kbVisible ? S.lastMouseMove : -1e9,
      hop: S.hop || 0,
      sway: S.sway || 0,
      earKick: S.earKick || 0,
      pointer: S.ptrLocal && now - (S.ptrAt || -1e9) < 5000 ? toStage3dPoint(S.ptrLocal) : null,
      screenPtr,
      screenPtrX: screenPtr ? screenPtr.x : null,
      screenPtrY: screenPtr ? screenPtr.y : null,
      petting: now < (S.petUntil || 0),
      petSide: S.petSide || -1,
      grabbed: !!S.grabbed,
      shield: !!S.passwordShield,
      moodDebug,
      ai: effectiveAi,
    });
    S.peekDetachPending = false;
    // The WebGL frame is still current here, before the browser clears its buffer.
    updateVisibleHitFromFrame(now, viewport, kbVisible);
    // When the actual face moves, clicks must follow the same visible shape.
    // Use the renderer's cached projection, not a second mesh walk per tick.
    if (peekHidden && hasWindowsDock()) {
      const r = live.peekFaceBounds?.();
      const u = S.uiScale || 1;
      const hit = r ? [r.left / u - 4, r.top / u - 4, r.right / u + 4, r.bottom / u + 4] : null;
      const old = S.peekFaceHit;
      if (hit && (!old || hit.some((v, i) => Math.abs(v - old[i]) >= 8))) {
        S.peekFaceHit = hit;
        syncHitShape();
      }
    }
    // A completed typing frame, not a hook flag, general bounce or queued press.
    if (inputCheck && !inputCheck.tapped && inputCheck.keyAt != null && drewKeyTap === true
        && kbVisible && !peekHidden && !S.grabbed && S.sleep < 0.5 && now >= (S.petUntil || 0)) {
      inputCheck.tapped = true;
      refreshInputCheck();
    }
    // 迪莫站起来、坐下时轮廓会变，命中区域跟着更新
    if ((live.hitVersion ?? 0) !== S.liveHitVersion) {
      S.liveHitVersion = live.hitVersion ?? 0;
      syncHitShape();
    }
    updateKeyBadge(now);
    const mood = live.moodState?.() || { annoy: 0, grumpy: 0, strike: 0, dir: 1 };
    if (mood.strike > 0.35 && !S.wasStriking) {
      S.wasStriking = true;
      S.lastPuffAt = now;
      stats.recordStrike();
      if (S.sfxEnabled && !S.passwordShield) sfx.playGrumpy();
      spawnPuffs(3);
    } else if (mood.strike < 0.15) {
      S.wasStriking = false;
    }
    const showAnger = mood.grumpy > 0.55 || mood.strike > 0.05;
    const showShield = !!S.passwordShield;
    const showAiWait = effectiveAi.waiting && !showAnger && !showShield;
    const showPeekEdge = peekHidden && !S.menuOpen;
    // 仅在需要画爱心/星光/气鼓鼓粒子/AI提示/护盾/贴边阴影或调试文字时触碰 2D canvas，减少每帧双层合成开销
    if (S.hearts.length || S.stars.length || S.puffs.length || showAnger || showShield || showAiWait || showPeekEdge || window.__DBG) {
      stageHad2d = true;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      applyTransform();
      if (showPeekEdge) drawPeekBezelOverlay(S.peekSide, !!S.peekHover, S.rhythmBeat || 0);
      drawHearts(S.hearts);
      drawStars(S.stars);
      drawPuffs(S.puffs);
      if (showAnger) drawAngerMark(mood);
      if (showShield) drawShieldMark();
      if (showAiWait) drawAiWaitMark();
      if (window.__DBG) {
        const m = ctx.getTransform();
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = "#c00";
        ctx.font = "15px monospace";
        ctx.fillText(`w=${window.innerWidth} h=${window.innerHeight}`, 12, 22);
        ctx.fillText(`M a=${m.a.toFixed(2)} d=${m.d.toFixed(2)}`, 12, 42);
        ctx.restore();
      }
    } else if (stageHad2d) {
      stageHad2d = false;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      applyTransform();
    }
    return;
  }
  if (canvas3d) canvas3d.hidden = true;
  if (stageHad2d) {
    stageHad2d = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    applyTransform();
  }
}
async function syncObsSkin(config) {
  if (config.skin === "custom" && config.customPet) {
    await importCustomPetBlueprint(config.customPet, { activate: true, toast: false });
  } else if (config.skin && (S.activeCustomPet || config.skin !== live?.id)) {
    await switchSkin(config.skin);
  }
}

function startObsEventStream() {
  if (typeof EventSource === "undefined") return;
  const key = new URLSearchParams(location.hash.slice(1)).get("key");
  if (!key) {
    document.body.classList.add("obs-needs-key");
    showUpdateToast({ kind: "error", text: "请在桌宠菜单复制专属 OBS 地址，再更新浏览器源" });
    return;
  }
  const es = new EventSource("/events?key=" + encodeURIComponent(key));
  es.onerror = () => {
    releaseAllLiveKeys();
    S.mouseLeft = false;
    S.mouseRight = false;
    wakeFrame();
  };
  let appearance = Promise.resolve();
  es.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (!msg) return;
    if (msg.type === "snapshot" || msg.type === "config") {
      const config = msg.type === "snapshot" ? msg.payload : msg;
      if (!config) return;
      if (typeof config.privacy === "boolean" && config.privacy !== S.privacy) {
        releaseAllLiveKeys();
        S.privacy = config.privacy;
        syncSfxGuards();
      }
      if (typeof config.showKeyboard === "boolean") S.showKeyboard = config.showKeyboard;
      if (typeof config.shield === "boolean") setPasswordShield(config.shield);
      if (Array.isArray(config.aiStatuses)) applyAiStatuses(config.aiStatuses);
      if (config.lastBubble?.action === "say") showPetBubble(config.lastBubble);
      renderAiBar();
      wakeFrame();
      // Finish appearance changes in stream order. Privacy and shield take effect immediately.
      if (config.skin || "theme" in config) {
        appearance = appearance.then(async () => {
          await syncObsSkin(config);
          if ("theme" in config) await applyCustomTheme(config.theme, { persist: false, toast: false });
          wakeFrame();
        }).catch((error) => console.error("OBS appearance update failed", error));
        return appearance;
      }
    } else if (msg.type === "input" && msg.payload) {
      const p = msg.payload;
      if (p.kind === "keydown") pressKey(p.label);
      else if (p.kind === "keyup") {
        releaseKey(p.label);
      } else if (p.kind === "mousedown") {
        if (p.button === "left") S.mouseLeft = true;
        if (p.button === "right") S.mouseRight = true;
        S.lastInput = performance.now();
        S.lastMouseMove = performance.now();
        wakeFrame();
      } else if (p.kind === "mouseup") {
        if (p.button === "left") S.mouseLeft = false;
        if (p.button === "right") S.mouseRight = false;
        wakeFrame();
      } else if (p.kind === "reset-keyboard") {
        releaseAllLiveKeys();
        wakeFrame();
      } else if (p.kind === "reset-pointer") {
        S.mouseLeft = S.mouseRight = false;
        wakeFrame();
      }
    } else if (msg.type === "pointer" && msg.payload) {
      const nowPtr = performance.now();
      S.lastMouseMove = nowPtr;
      const mon = S.mon && S.mon.w > 0 && S.mon.h > 0
        ? S.mon
        : { x: 0, y: 0, w: window.screen?.width || 1920, h: window.screen?.height || 1080 };
      const nx = (msg.payload.x - mon.x) / mon.w;
      const ny = (msg.payload.y - mon.y) / mon.h;
      S.mouseOffT.x = clampNum((nx - 0.5) * 30, -15, 15);
      S.mouseOffT.y = clampNum((ny - 0.5) * 18, -9, 9);
      S.screenPtr = { x: clampNum(nx * 2 - 1, -1, 1), y: clampNum(ny * 2 - 1, -1, 1) };
      S.screenPtrAt = nowPtr;
      wakeFrame();
    } else if (msg.type === "shield") {
      setPasswordShield(!!msg.active);
    } else if (msg.type === "ai") {
      S.mcpAiMap.clear();
      applyAiStatuses(Array.isArray(msg.payload) ? msg.payload : []);
    } else if (msg.type === "mcp") {
      handleMcpPayload(msg.payload);
    }
  };
}

/* ---------------- 启动 ---------------- */
window.__DBG = false;
async function start() {
  if (isObsMode) {
    document.body.classList.add("obs-mode");
  }
  fit();
  const hadPriorInstall = BOOT_HAD_PRIOR_INSTALL;
  const savedSkin = readSavedSkinId(SAFE_LOCAL_STORAGE);
  const scaleRead = readStartupScalar(SAFE_LOCAL_STORAGE, ["vibepaw.scale", "keypet.scale", "starpet.scale"]);
  const rawSavedScale = scaleRead.ok ? scaleRead.value : null;
  applyBootAiMonitor(SAFE_LOCAL_STORAGE);
  const sfxRead = readStorageItem(SAFE_LOCAL_STORAGE, "vibepaw.sfx");
  S.sfxEnabled = sfxRead.ok && sfxRead.value === "1";
  syncSfxGuards();
  sfx.setEnabled(S.sfxEnabled, { announce: false });
  const themeRead = readStorageItem(SAFE_LOCAL_STORAGE, "vibepaw.theme");
  if (themeRead.ok && themeRead.value) {
    try { S.customTheme = normalizeTheme(JSON.parse(themeRead.value)); } catch {}
  }
  await bootCustomPetsFromDisk(SAFE_LOCAL_STORAGE);
  {
    // 默认水豚噜噜；已保存的迪莫等合法角色原样保留；非法 ID 回退水豚；老用户升级且未选过皮肤时沿用旧版默认迪莫
    const boot = resolveBootSkinId({
      savedSkin,
      hadPriorInstall: !isObsMode && hadPriorInstall,
      skinIds: SKINS.map((s) => s.id),
    });
    const i = SKINS.findIndex((s) => s.id === boot.skinId);
    S.skinIndex = i >= 0 ? i : DEFAULT_SKIN_INDEX;
    if (boot.persist && !isObsMode) {
      try { BOOT_STORAGE?.setItem?.("vibepaw.skin", SKINS[S.skinIndex].id); } catch {}
    }
  }
  syncActivePetUiTheme();
  await mountLive(S.activeCustomPet ? "custom" : SKIN().live3d, S.activeCustomPet);
  const monArea = await getMonitorArea();
  if (monArea) S.mon = monArea;
  const autoScale = monArea ? recommendedScale(monArea.w, monArea.h) : (T ? 0.65 : 1);
  const targetScale = rawSavedScale
    ? Math.max(MIN_SCALE, Math.min(MAX_SCALE, parseFloat(rawSavedScale) || autoScale))
    : autoScale;
  S.uiScaleTarget = targetScale;
  if (T) {
    await invoke("resize_window", { scale: targetScale });
    await recenter();
    setTimeout(() => invoke("sync_geometry"), 260);
  }
  syncHitShape();
  await refreshWinPos();
  if (T?.window?.getCurrentWindow) {
    try {
      T.window.getCurrentWindow().onMoved(({ payload }) => {
        const f = S.winScale || 1;
        S.winPos = { x: payload.x / f, y: payload.y / f };
      });
    } catch {}
  }
  if (T) {
    autostartNudge.recordLaunch();
    const autoSt = await autostartCtrl.refresh();
    S.autostartSilent = !!autoSt?.launchedByAutostart;
    invoke("get_app_version").then((v) => { S.appVersion = v || "1.9.10"; updateMenuState(); }).catch(() => {});
    initPresence();
    invoke("get_agent_api_status")
      .then((st) => {
        if (st && typeof st === "object") {
          S.agentApi = { enabled: !!st.enabled, port: Number(st.port) || 27520, hasToken: !!st.hasToken };
          updateMenuState();
        }
      })
      .catch(() => {});
    if (S.aiEnabled) {
      invoke("get_ai_statuses").then((list) => applyAiStatuses(Array.isArray(list) ? list : [])).catch(() => {});
    }
    updateScheduler = createUpdaterScheduler({
      launchedByAutostart: S.autostartSilent,
      onAutostartSilentChange: (silent) => {
        S.autostartSilent = silent;
      },
      checkUpdate: () => checkUpdates(true, { managePrompt: false }),
      onPromptUpdate: async (info) => {
        if (info?.available && !S.autostartSilent) {
          await invoke("open_updater_window", { autoCheck: false }).catch(() => {});
        }
      },
    });
    updateScheduler.start();
    if (!isObsMode && !starPrompt.isFinished()) {
      const starTimer = setInterval(() => {
        if (starPrompt.isFinished()) {
          clearInterval(starTimer);
          return;
        }
        maybePromptStar("milestone");
      }, 25000);
    }
    if (!isObsMode) {
      const autostartNudgeTimer = setInterval(() => {
        const st = autostartNudge.getState();
        if (st.dismissed || st.shownInSession || autostartCtrl.getState().enabled) {
          clearInterval(autostartNudgeTimer);
          return;
        }
        maybePromptAutostartNudge();
      }, 30000);
    }
  }
  if (!isObsMode) {
    setInterval(() => {
      if (T && typeof S.presenceReminderDueAt === "number") markPresenceReminderReady();
      if (document.hidden || activeBubbleKind === "input-check") return;
      const nowPerf = performance.now();
      const ctx = buildEncourageContext();
      const snap = stats.getSnapshot();
      const skinId = getActiveSkinId();

      const breakEv = encourage.checkFocusBreak({ skinId }, ctx);
      if (breakEv) {
        emitEncourageBubble(breakEv);
        return;
      }

      const milestoneEv = encourage.checkMilestones(
        {
          keys: snap.keys,
          peakKpm: snap.peakKpm,
          milestones: snap.milestones,
          peakKpmRefreshed: peakKpmRefreshedInSession,
          skinId,
        },
        ctx,
      );
      if (milestoneEv) {
        emitEncourageBubble(milestoneEv);
        return;
      }

      if (!S.autostartSilent) {
        const greetEv = encourage.checkDailyGreeting(
          {
            skinId,
            streakDays: snap.streakDays,
            milestones: snap.milestones,
            uptimeMs: nowPerf - sessionStartedAt,
          },
          ctx,
        );
        if (greetEv) {
          emitEncourageBubble(greetEv);
        }
      }
    }, 2500);
  }
  await checkPermission(false);
  updateMenuState();
  if (isObsMode && !T) {
    startObsEventStream();
  }
  wakeFrame();
}

/** 仅调试：VIBEPAW_SHOT=/path 时连拍 4 帧（rest / 左爪 / 右爪 / 鼠标）到 /path-0..3.png */
async function maybeDebugShot() {
  if (!T) return;
  try {
    if (!await invoke("debug_shot_enabled")) return;
    const snap = (index) => invoke("save_frame", { data: canvas.toDataURL("image/png"), index });
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      await sleep(1600);
      await snap(0);
      // 快速连打一串，看身体摇摆/低头/键盘弹跳
      for (const l of ["a", "s", "d", "j", "k", "l", "a", "k"]) {
        pressKey(l);
        await sleep(95);
      }
      await snap(1);
      await sleep(500);
      await snap(2);
      S.lastMouseMove = performance.now();
      S.mouseOffT = { x: 8, y: 3 };
      await sleep(700);
      await snap(3);
    })();
  } catch {}
}

start()
  .catch((err) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#c0392b";
    ctx.font = "14px monospace";
    const msg = [
      "ERROR: " + (err && err.message ? err.message : String(err)),
      ...String((err && err.stack) || "").split("\n").slice(0, 6),
    ];
    msg.forEach((line, i) => ctx.fillText(line, 16, 30 + i * 18));
  })
  .finally(() => maybeDebugShot());
