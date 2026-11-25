import { SKINS } from "./pet/skins.js";
import { createLiveCat } from "./pet/live3d.js";
import { makePaw, strike, release, updatePaw } from "./pet/paws.js";
import {
  drawKeyboard, drawMouse, drawBubbles, drawDeskShadow,
  withKeyboardTilt, buildKeyboard, findKey, KB, MOUSE,
} from "./scene/desk.js";

const BASE_W = 560;
const BASE_H = 520;
const MIN_SCALE = 0.35;
const MAX_SCALE = 2;
const PET_CX = 250;
const PET_CY = 206;
const GITHUB_URL = "https://github.com/Arongjun/KeyPet";

const canvas = document.getElementById("stage");
let canvas3d = document.getElementById("stage3d");
const keyBadge = document.getElementById("key-badge");
const aiBar = document.getElementById("ai-bar");
const updateToastEl = document.getElementById("update-toast");
const ctx = canvas.getContext("2d", { alpha: true });
let live = null;

const T = window.__TAURI__;
const invoke = T?.core?.invoke ?? (async () => {});
const listen = T?.event?.listen ?? (async () => () => {});
let traySyncTimer = 0;

/* ---------------- 状态 ---------------- */
const S = {
  t: 0,
  pressed: new Set(),
  bubbles: [],
  sparks: [],
  hearts: [],
  stars: [],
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
  skinIndex: 0,
  showKeyboard: true,
  privacy: false,
  locked: false,
  aiEnabled: true,
  aiStatuses: [],
  appVersion: "1.0.0",
  updateInfo: null, // { available, version, message, checking, installing, percent }
  uiScale: 1,
  menuOpen: false,
  permission: true,
  pawMarks: [],
  pawL: makePaw(-1),
  pawR: makePaw(1),
  leanX: 0,
  headTilt: 0,
  headNod: 0,
  lastSide: -1,
  energy: 0,
  lastMouseMove: -1e9,
  lastKeyAt: -1e9,      // 仅键盘（不含鼠标/触摸）
  keySide: new Map(),   // label -> paw side（keyup 时找归属）
  lastStrikeAt: -9,
  // —— 打字律动（参考 KuroCat 的 groove 系统）——
  recentKeys: [],       // 近 950ms 击键时刻
  typingEnergy: 0,      // 0..1 打字强度
  groovePhase: 0,       // 摇摆振荡相位
  sway: 0, swayVel: 0,  // 身体左右摇摆弹簧（-1.2..1.2）
  rock: 0, rockVel: 0,  // 击键晃动弹簧（-1..1）
  hunch: 0,             // 打字专注低头（0..1）
  hop: 0,               // 击键身体小跳
  kbBounce: 0,          // 键盘下沉弹回
  keyBias: 0,           // 最近键的横向偏置 -1..1
  lastSpacePaw: -1,     // 空格拇指轮换
  earKick: 0,           // 击键耳抖
  wakeAt: -1e9,         // 唤醒时刻（抖动一下）
  act: null, actUntil: 0, nextActAt: 0,   // 待机随机小动作
  mouseOff: { x: 0, y: 0 },   // 画中鼠标的平滑跟动偏移
  mouseOffT: { x: 0, y: 0 },  // 目标偏移（由全局光标位置驱动）
  mon: null,            // 主显示器尺寸缓存（归一化光标用）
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
function flashKeyBadge(label, side, point) {
  if (!keyBadge || S.privacy || !SKIN().live3d) return;
  const text = KEY_BADGE_TEXT[label] || (label.length === 1 ? label.toUpperCase() : label);
  keyBadge.textContent = text;
  keyBadge.style.fontSize = text.length > 3 ? "8px" : text.length > 1 ? "9px" : "10px";
  keyBadgeSide = side;
  keyBadgeUntil = performance.now() + 900;
  keyBadgePoint = point || live?.pawPoint?.(side) || null;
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
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth || document.documentElement.clientWidth || BASE_W;
  const h = window.innerHeight || document.documentElement.clientHeight || BASE_H;
  if (!w || !h) return;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = w + "px";
  canvas.style.height = h + "px";
  const s = Math.max(0.2, Math.min(w / BASE_W, h / BASE_H));
  S.uiScale = s;
  S.offX = (w - BASE_W * s) / 2;
  S.offY = (h - BASE_H * s) / 2;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.translate(S.offX, S.offY);
  ctx.scale(s, s);
  if (live) live.resize();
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

function pressKey(label, x) {
  if (!label) {
    // 未识别的键也给一点反应
    S.bobV -= 34;
    S.lastInput = performance.now();
    return;
  }
  if (S.pressed.has(label)) return;
  S.pressed.add(label);
  const livePress = live && SKIN().live3d ? live.press(label) : null;
  if (livePress?.side) scheduleKeyBadge(label, livePress.side, livePress.delay, livePress.point);
  const t = performance.now();
  S.lastInput = t;
  S.lastKeyAt = t;
  if (S.sleep > 0.4) S.wakeAt = t;   // 睡醒抖一下

  // 打字律动：记录节奏、给摇摆/晃动弹簧一脚
  S.recentKeys.push(t);
  S.groovePhase += 1.22;
  S.hop = Math.min(1.15, S.hop + 0.62);
  S.kbBounce = Math.min(1, S.kbBounce + 0.45);
  if (Math.random() < 0.16) S.earKick = (Math.random() < 0.5 ? -1 : 1);
  const energy = Math.min(1, S.recentKeys.length / 7);

  // 弹跳
  S.bobV -= 40;
  S.tiltV += ((x ?? PET_CX) - PET_CX) * 0.014 + (Math.random() - 0.5) * 2.4;

  // 气泡 + 爪子拍到键位（找键含修饰键映射；落点钳在键床上部，避免面条臂）
  const k = findKey(label);
  if (k) {
    if (S.showKeyboard && !S.privacy) {
      S.bubbles.push({ label, x: k.cx, y: k.y, t: 0 });
      if (S.bubbles.length > 8) S.bubbles.shift();
    }
    // 右爪被鼠标占用时，所有键交给左爪（空格也换手）
    const mousing = S.showKeyboard && t - S.lastMouseMove < 1600 && S.sleep < 0.3;
    let side;
    let strikeX = k.cx;
    if (label === "space") {
      // 空格：左右拇指轮换，落点偏该爪一侧
      side = mousing ? -1 : (S.lastSpacePaw = -S.lastSpacePaw);
      strikeX += side * 26;
    } else if (mousing) {
      side = -1;
    } else {
      side = k.cx < KB.cx ? -1 : 1;
    }
    const paw = side < 0 ? S.pawL : S.pawR;
    const ty = Math.min(k.y + k.h * 0.42, KB.top + (KB.bottom - KB.top) * 0.8);
    // 律动冲量：身体向出爪侧晃、摇摆偏向该键所在侧
    S.keyBias = clampNum((k.cx - KB.cx) / (KB.width * 0.38), -1, 1);
    S.rockVel += side * (1.4 + energy * 1.0);
    S.swayVel += (S.keyBias * 2.1 + Math.cos(S.groovePhase) * 1.65) * (0.9 + energy * 0.45);
    strike(paw, strikeX - PET_CX, ty - SKIN().baseY, label, S.t);
    paw.holdUntil = S.t + 1.4;   // 系统丢 keyup 时保底
    S.keySide.set(label, side);
    S.lastSide = side;
  } else {
    // 键不在小键盘上：就近的爪盲拍一下
    const side = (x ?? PET_CX) < PET_CX ? -1 : 1;
    const paw = side < 0 ? S.pawL : S.pawR;
    S.rockVel += side * 0.9;
    strike(paw, side * 70, 320 - SKIN().baseY, null, S.t);
    paw.held = 0;
    S.lastSide = side;
  }

  // 星光
  const n = 2 + Math.floor(Math.random() * 2);
  for (let i = 0; i < n; i++) {
    S.sparks.push({
      x: PET_CX + (Math.random() - 0.5) * 180,
      y: 300 + (Math.random() - 0.5) * 40,
      t: 0,
      vy: -18 - Math.random() * 22,
      vx: (Math.random() - 0.5) * 30,
    });
  }
  if (S.sparks.length > 40) S.sparks.splice(0, S.sparks.length - 40);

  setTimeout(() => S.pressed.delete(label), 110);
}

listen("pet-input", (e) => {
  const p = e.payload;
  if (p.kind === "keydown") {
    pressKey(p.label);
  } else if (p.kind === "keyup") {
    S.pressed.delete(p.label);
    if (live && SKIN().live3d) live.release(p.label);
    const side = S.keySide.get(p.label);
    if (side != null) {
      release(side < 0 ? S.pawL : S.pawR);
      S.keySide.delete(p.label);
    }
  } else if (p.kind === "mousedown") {
    // 点的是猫自己（窗口内），不当成用鼠标
    if (downAt || performance.now() - (S.localPressAt || -1e9) < 400) return;
    if (p.button === "left") S.mouseLeft = true;
    if (p.button === "right") S.mouseRight = true;
    S.lastInput = performance.now();
    S.lastMouseMove = performance.now();
    S.bobV -= 22;
  } else if (p.kind === "mouseup") {
    if (p.button === "left" && (downAt || dragging)) endPress();
    if (p.button === "left") S.mouseLeft = false;
    if (p.button === "right") S.mouseRight = false;
  } else if (p.kind === "ready") {
    S.permission = true;
    scheduleTraySync();
  }
});

listen("pet-pointer", (e) => {
  const p = e.payload;
  S.pointer = p;
  if (dragging && dragOrigin) {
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
  if (downAt || dragging) return;
  S.lastMouseMove = performance.now();
  // 画中鼠标跟随全局光标位置小范围挪动（归一化到主显示器，参考 KuroCat (nx-0.5)*32）
  if (S.mon) {
    const nx = (p.x - S.mon.x) / S.mon.w;
    const ny = (p.y - S.mon.y) / S.mon.h;
    S.mouseOffT.x = clampNum((nx - 0.5) * 30, -15, 15);
    S.mouseOffT.y = clampNum((ny - 0.5) * 18, -9, 9);
  }
});

listen("pet-command", (e) => {
  const cmd = e.payload;
  if (cmd.startsWith("skin:")) {
    switchSkin(cmd.slice(5));
  } else if (cmd === "toggle:keyboard") {
    S.showKeyboard = !S.showKeyboard;
  } else if (cmd === "toggle:privacy") {
    S.privacy = !S.privacy;
    if (S.privacy) hideKeyBadge();
    renderAiBar();
    renderAiMenuList();
  } else if (cmd === "toggle:ai") {
    setAiMonitorEnabled(!S.aiEnabled);
  } else if (cmd === "toggle:lock") {
    S.locked = !S.locked;
    invoke("set_lock", { locked: S.locked });
  } else if (cmd.startsWith("scale:")) {
    applyScale(parseFloat(cmd.slice(6)));
  } else if (cmd === "action:recenter") {
    recenter();
  } else if (cmd === "action:perms") {
    checkPermission(true).finally(() => {
      updateMenuState();
      scheduleTraySync(0);
    });
  } else if (cmd === "action:update") {
    handleUpdateAction();
  } else if (cmd === "action:quit") {
    invoke("quit_app");
  }
  updateMenuState();
  scheduleTraySync();
});

listen("ai-status", (e) => {
  applyAiStatuses(Array.isArray(e.payload) ? e.payload : []);
});

listen("update-progress", (e) => {
  const p = e.payload || {};
  S.updateInfo = {
    ...(S.updateInfo || {}),
    installing: !p.finished,
    phase: p.phase || (p.finished ? "restarting" : "downloading"),
    percent: p.percent,
  };
  const label =
    p.phase === "opened"
      ? "安装界面已打开，请将 KeyPet 拖入「应用程序」"
      : p.phase === "restarting"
        ? "安装完成，正在重启…"
        : p.phase === "installing"
          ? "正在打开安装界面…"
          : p.percent != null
            ? `正在下载更新 ${p.percent}%…`
            : "正在下载更新…";
  showUpdateToast({
    kind: p.phase === "opened" ? "latest" : "available",
    text: label,
    autoHideMs: p.phase === "opened" ? 8000 : 0,
  });
  updateMenuState();
  scheduleTraySync(40);
});

listen("pet-permission", (e) => {
  S.permission = !!e.payload.accessibility;
  if (!S.permission) showPermissionTip();
});

/* 浏览器本地降级 */
if (!T) {
  window.addEventListener("keydown", (e) => {
    pressKey(codeToLabel(e.code));
  });
  window.addEventListener("keyup", (e) => {
    const label = codeToLabel(e.code);
    S.pressed.delete(label);
    if (label && live && SKIN().live3d) live.release(label);
  });
  window.addEventListener("mousedown", (e) => {
    if (e.button === 0) S.mouseLeft = true;
    if (e.button === 2) S.mouseRight = true;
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
const LONG_PRESS = 300;
const liveOn = () => !!(live && SKIN().live3d);

function petHead(side) {
  const t = performance.now();
  S.petSide = side || -1;
  S.petUntil = t + 1400;
  S.lastInput = t;
  S.squint = Math.min(1, S.squint + 0.6);
  spawnHearts(3);
}

function beginDrag() {
  if (dragging) return;
  clearTimeout(holdTimer);
  dragging = true;
  S.grabbed = true;
  S.petUntil = 0;
  S.lastInput = performance.now();
  const local = S.lastLocal || downAt;
  const point = S.winPos && local
    ? { x: S.winPos.x + local.x, y: S.winPos.y + local.y }
    : null;
  if (T && S.winPos && point) {
    dragOrigin = {
      pointerX: point.x,
      pointerY: point.y,
      windowX: S.winPos.x,
      windowY: S.winPos.y,
    };
  } else if (T) {
    // 极端情况下拿不到窗口坐标时退回原生拖动
    invoke("start_drag").catch(() => {
      dragging = false;
      S.grabbed = false;
    });
  }
}

function queueDragMove(x, y) {
  if (!T) return;
  dragTarget = { x, y };
  if (dragFrame) return;
  dragFrame = requestAnimationFrame(() => {
    dragFrame = 0;
    if (!dragging || !dragTarget) return;
    const p = dragTarget;
    dragTarget = null;
    invoke("move_window", p).catch(() => {});
  });
}

function endPress() {
  clearTimeout(holdTimer);
  const wasDragging = dragging;
  const now = performance.now();
  if (S.pokeArmed && !dragging && downAt && now - pressStarted < LONG_PRESS && liveOn()) {
    const hit = S.clickHit || { part: "body", side: 0 };
    const combo = now - (S.lastClickAt || -1e9) < 1100 && S.lastClickPart === hit.part ? (S.clickCombo || 1) + 1 : 1;
    S.lastClickAt = now;
    S.lastClickPart = hit.part;
    S.clickCombo = combo;
    S.lastInput = now;
    live.poke?.(hit.part, hit.side, combo);
    const pos = S.clickPos;
    if (hit.part === "ear") {
      if (pos) spawnStars(pos.x, pos.y, 3);
      spawnHearts(1);
    } else if (hit.part === "tail") {
      if (pos) spawnStars(pos.x, pos.y, 5);
    } else if (hit.part === "paw") {
      if (pos) spawnStars(pos.x, pos.y, 3);
      spawnHearts(3);
    } else if (hit.part === "desk" || hit.part === "mouse") {
      if (pos) spawnStars(pos.x, pos.y, 2);
    } else {
      if (pos) spawnStars(pos.x, pos.y, combo >= 2 ? 6 : 3);
      if (combo >= 2) spawnHearts(4);
    }
  }
  S.pokeArmed = false;
  S.clickHit = null;
  S.clickPos = null;
  downAt = null;
  dragging = false;
  S.grabbed = false;
  dragOrigin = null;
  dragTarget = null;
  if (dragFrame) {
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
  }
  if (wasDragging) {
    refreshWinPos();
    if (T) invoke("sync_geometry");
  }
}

canvas.addEventListener("mousedown", (e) => {
  if (e.button === 2) {
    if (S.menuOpen) closeMenu();
    else openMenu(e.clientX, e.clientY);
    return;
  }
  if (e.button !== 0) return;
  const t = performance.now();
  downAt = { x: e.clientX, y: e.clientY };
  S.lastLocal = { x: e.clientX, y: e.clientY };
  pressStarted = t;
  S.localPressAt = t;
  // 点在猫身上不算"主人在用鼠标"，免得猫把爪子伸去摸鼠标
  S.mouseLeft = false;
  S.lastMouseMove = -1e9;
  if (liveOn()) {
    const hit = live.hitTest(e.clientX, e.clientY);
    if (hit && hit.part === "head") {
      const combo = t - (S.lastClickAt || -1e9) < 950 && S.lastClickPart === "head" ? (S.clickCombo || 1) + 1 : 1;
      S.lastClickAt = t;
      S.lastClickPart = "head";
      S.clickCombo = combo;
      petHead(hit.side);
      if (combo >= 2) {
        spawnStars(e.clientX, e.clientY, 4);
        live.poke?.("head", hit.side, combo);
      }
      S.pokeArmed = false;
    } else if (hit && live.poke) {
      S.pokeArmed = true;
      S.clickHit = hit;
      S.clickPos = { x: e.clientX, y: e.clientY };
    } else {
      S.pokeArmed = false;
      S.clickHit = null;
    }
  } else {
    const lx = (e.clientX - (S.offX || 0)) / S.uiScale;
    const ly = (e.clientY - (S.offY || 0)) / S.uiScale;
    if (Math.hypot((lx - PET_CX) / 120, (ly - 120) / 110) < 1) petHead(lx < PET_CX ? -1 : 1);
  }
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
  if (downAt && e.buttons === 0) {
    endPress();
    return;
  }
  if (liveOn()) {
    S.headHover = false;
  } else {
    const lx = (e.clientX - (S.offX || 0)) / S.uiScale;
    const ly = (e.clientY - (S.offY || 0)) / S.uiScale;
    S.headHover = Math.hypot((lx - PET_CX) / 120, (ly - 118) / 108) < 1;
    if (S.headHover && !downAt) S.squint = Math.max(S.squint, 0.15);
  }
  if (downAt && !dragging && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) beginDrag();
});

window.addEventListener("mouseup", endPress);
window.addEventListener("blur", () => {
  if (!dragging) endPress();
});

function spawnHearts(n) {
  let cx = PET_CX;
  let cy = 104;
  if (liveOn() && live.headPoint) {
    const p = live.headPoint();
    cx = (p.x - (S.offX || 0)) / S.uiScale;
    cy = (p.y - (S.offY || 0)) / S.uiScale - 6;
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
  const rects = [...(live?.hit?.rects ?? [])];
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
  if (aiBar && !aiBar.hidden && aiPillMap.size > 0) pushElRect(aiBar);
  if (updateToastEl && !updateToastEl.hidden && updateToastEl.classList.contains("show")) pushElRect(updateToastEl);
  invoke("set_hit_shape", {
    live: liveOn(),
    ellipses: live?.hit?.ellipses ?? [],
    rects,
  }).catch((err) => console.warn("set_hit_shape failed", err));
}

/* ---------------- AI 对话进度胶囊 & 菜单联动 ---------------- */
const prevAiStates = new Map();
const aiPillMap = new Map();
const AI_PILL_ENTER_MS = 340;
const AI_PILL_LEAVE_MS = 430;
let aiBarHovered = false;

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
  entry.el.classList.remove("entering");
  entry.el.classList.add("leaving");
  entry.leaveTimer = setTimeout(() => {
    entry.leaveTimer = 0;
    entry.el.remove();
    aiPillMap.delete(id);
    if (aiPillMap.size === 0 && aiBar) {
      aiBar.hidden = true;
    }
    syncHitShape();
  }, AI_PILL_LEAVE_MS);
}

function triggerLocalDismiss(id) {
  const entry = aiPillMap.get(id);
  if (entry) startPillLeave(id, entry);
  if (T) invoke("dismiss_ai_tool", { id }).catch(() => {});
}

function setAiMonitorEnabled(next) {
  S.aiEnabled = !!next;
  localStorage.setItem("keypet.aiMonitor", S.aiEnabled ? "1" : "0");
  if (T) invoke("set_ai_monitor_enabled", { enabled: S.aiEnabled }).catch(() => {});
  if (!S.aiEnabled) applyAiStatuses([]);
  updateMenuState();
  scheduleTraySync();
}

function applyAiStatuses(list) {
  // 新进入 attention 状态时在宠物头顶轻冒 2 颗提示星/心（不惊扰睡眠动画）
  let newlyAttention = false;
  for (const s of list) {
    const prev = prevAiStates.get(s.id);
    if (s.state === "attention" && prev !== "attention") newlyAttention = true;
    prevAiStates.set(s.id, s.state);
  }
  if (newlyAttention && S.aiEnabled && S.hearts.length < 6) {
    spawnHearts(2);
  }

  S.aiStatuses = list;
  renderAiBar();
  renderAiMenuList();
  syncHitShape();
  updateMenuState();
}

function formatAiDetail(s) {
  if (S.privacy) return s.state === "attention" ? "待处理" : "运行中…";
  return s.detail || (s.state === "attention" ? "待处理" : "运行中…");
}

function syncPillMarquee(entry) {
  if (!entry?.detailWrap || !entry?.detailTrack) return;
  const wrap = entry.detailWrap;
  const track = entry.detailTrack;
  wrap.classList.remove("scrolling");
  track.style.removeProperty("--ai-scroll-x");
  track.style.removeProperty("--ai-scroll-dur");
  const overflow = Math.ceil(track.scrollWidth - wrap.clientWidth);
  if (overflow > 2) {
    track.style.setProperty("--ai-scroll-x", `-${overflow + 6}px`);
    track.style.setProperty("--ai-scroll-dur", `${clampNum(4.6 + overflow / 28, 5.5, 13).toFixed(2)}s`);
    wrap.classList.add("scrolling");
  }
}

let aiResizeTimer = 0;
window.addEventListener("resize", () => {
  if (!aiPillMap.size) return;
  clearTimeout(aiResizeTimer);
  aiResizeTimer = setTimeout(() => {
    for (const entry of aiPillMap.values()) syncPillMarquee(entry);
    syncHitShape();
  }, 120);
});

function renderAiBar(forceImmediateLeaveIds = null) {
  if (!aiBar) return;
  const active = S.aiEnabled
    ? S.aiStatuses.filter((s) => s.state === "working" || s.state === "attention")
    : [];
  const activeMap = new Map(active.map((s) => [s.id, s]));
  let layoutChanged = false;
  const marqueeQueue = [];

  if (active.length > 0) {
    aiBar.hidden = false;
  }

  for (const s of active) {
    const detailText = formatAiDetail(s);
    const pillTitle = S.privacy ? `点击切回 ${s.name}` : `${s.name} · ${detailText}\n点击切回 ${s.name}`;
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
      const hideClose = s.state !== "attention";
      if (entry.closeEl.hidden !== hideClose) {
        entry.closeEl.hidden = hideClose;
      }
      continue;
    }

    const pill = document.createElement("div");
    pill.className = `ai-pill ${s.state} entering`;
    pill.dataset.toolId = s.id;
    pill.title = pillTitle;

    const dot = document.createElement("i");
    dot.className = "ai-dot";

    const name = document.createElement("span");
    name.className = "ai-name";
    name.textContent = s.name;

    const sep = document.createElement("span");
    sep.className = "ai-sep";

    const detail = document.createElement("span");
    detail.className = "ai-detail";
    const detailTrack = document.createElement("span");
    detailTrack.className = "ai-detail-track";
    detailTrack.textContent = detailText;
    detail.append(detailTrack);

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

    pill.append(dot, name, sep, detail, close);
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
      closeEl: close,
      enterTimer: 0,
      leaveTimer: 0,
    };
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
  } else if (layoutChanged || marqueeQueue.length) {
    requestAnimationFrame(() => {
      for (const entry of marqueeQueue) syncPillMarquee(entry);
      if (layoutChanged) syncHitShape();
    });
  }
}

function renderAiMenuList() {
  const listEl = document.getElementById("ai-menu-list");
  if (!listEl) return;
  const active = S.aiEnabled
    ? S.aiStatuses.filter((s) => s.state === "working" || s.state === "attention")
    : [];
  if (!active.length) {
    listEl.hidden = true;
    listEl.innerHTML = "";
    return;
  }
  listEl.hidden = false;
  listEl.replaceChildren(
    ...active.map((s) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.addEventListener("click", () => {
        if (T) invoke("focus_ai_tool", { id: s.id }).catch(() => {});
        closeMenu();
      });
      const dot = document.createElement("i");
      dot.className = "ai-dot";
      dot.style.background = s.state === "attention" ? "#f57c20" : "#4d8ef2";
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
  syncHitShape();
  updateToastHideTimer = setTimeout(() => {
    if (!updateToastEl.classList.contains("show")) updateToastEl.hidden = true;
  }, 240);
}

function showUpdateToast({ kind = "latest", text = "", action = null, actions = null, autoHideMs = 0 }) {
  if (!updateToastEl || !text) return;
  clearTimeout(updateToastTimer);
  clearTimeout(updateToastHideTimer);
  updateToastAutoMs = autoHideMs;

  updateToastEl.className = `update-toast ${kind}`;
  const dot = document.createElement("i");
  dot.className = "ut-dot";
  const span = document.createElement("span");
  span.className = "ut-text";
  span.textContent = text;
  const nodes = [dot, span];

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
    nodes.push(btn);
  }

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "ut-close";
  closeBtn.setAttribute("aria-label", "关闭更新提示");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    hideUpdateToast();
  });
  nodes.push(closeBtn);

  updateToastEl.replaceChildren(...nodes);
  const wasHidden = updateToastEl.hidden;
  updateToastEl.hidden = false;
  if (wasHidden) void updateToastEl.offsetWidth;
  updateToastEl.classList.add("show");
  requestAnimationFrame(() => syncHitShape());

  if (autoHideMs > 0 && !updateToastHovered) {
    updateToastTimer = setTimeout(hideUpdateToast, autoHideMs);
  }
}

function trayUpdateLabel(u) {
  if (!u) return null;
  if (u.installing) {
    if (u.phase === "opened") return "安装界面已打开…";
    if (u.phase === "restarting") return "安装完成，正在重启…";
    if (u.phase === "installing") return "正在打开安装界面…";
    return u.percent != null ? `正在下载更新 ${u.percent}%…` : "正在下载更新…";
  }
  if (u.checking) return "正在检查更新…";
  if (u.available && u.version) return `升级到 v${u.version}…`;
  if (u.error) return "检查更新（检查失败，点击重试）";
  if (u.checked && !u.available) return `检查更新（已是最新 v${u.current || S.appVersion || "1.0.0"}）`;
  return null;
}

async function checkUpdates(silent = false) {
  if (!T) {
    if (!silent) {
      S.updateInfo = { available: false, error: true, message: "仅桌面版支持在线升级" };
      updateMenuState();
      showUpdateToast({ kind: "error", text: "仅桌面版支持在线升级", autoHideMs: 3200 });
    }
    return;
  }
  if (S.updateInfo?.checking) {
    if (!silent) {
      showUpdateToast({ kind: "checking", text: "正在检查更新…" });
    }
    return;
  }
  S.updateInfo = { ...(S.updateInfo || {}), checking: true, error: false };
  if (!silent) {
    updateMenuState();
    showUpdateToast({ kind: "checking", text: "正在检查更新…" });
    scheduleTraySync(0);
  }
  try {
    const res = await invoke("check_for_update");
    const msg = res?.message || "";
    const isError =
      !res?.available &&
      (msg.includes("超时") || msg.includes("失败") || msg.includes("无法连接") || msg.includes("未就绪"));
    S.updateInfo = { ...res, checking: false, checked: true, error: isError };
    if (res?.available) {
      showUpdateToast({
        kind: "available",
        text: `发现新版本 v${res.version}`,
        action: { label: "下载并安装", variant: "upgrade", onClick: () => handleUpdateAction() },
      });
    } else if (!silent) {
      if (isError) {
        showUpdateToast({
          kind: "error",
          text: msg,
          action: {
            label: "GitHub",
            variant: "link",
            onClick: () => invoke("open_external_url", { url: GITHUB_URL }).catch(() => {}),
          },
          autoHideMs: 5500,
        });
      } else {
        const ver = res?.current || S.appVersion || "1.0.0";
        const src = res?.source ? `（${res.source}）` : "";
        showUpdateToast({
          kind: "latest",
          text: `已是最新版本 v${ver}${src}`,
          autoHideMs: 3800,
        });
      }
    }
  } catch (err) {
    S.updateInfo = {
      available: false,
      checking: false,
      checked: true,
      error: true,
      message: silent ? null : "检查失败，请稍后重试",
    };
    if (!silent) {
      showUpdateToast({
        kind: "error",
        text: "检查更新失败，请稍后重试",
        action: {
          label: "GitHub",
          variant: "link",
          onClick: () => invoke("open_external_url", { url: GITHUB_URL }).catch(() => {}),
        },
        autoHideMs: 5500,
      });
    }
  }
  updateMenuState();
  scheduleTraySync(0);
}

async function handleUpdateAction() {
  if (!T) return;
  if (S.updateInfo?.available && !S.updateInfo?.installing) {
    S.updateInfo = { ...S.updateInfo, installing: true, phase: "downloading", percent: 0 };
    showUpdateToast({ kind: "available", text: "正在下载更新…" });
    updateMenuState();
    scheduleTraySync(0);
    try {
      await invoke("install_update");
      S.updateInfo = {
        ...S.updateInfo,
        installing: false,
        phase: "opened",
        error: false,
        message: "安装界面已打开，请拖入「应用程序」",
      };
      showUpdateToast({
        kind: "latest",
        text: "安装界面已打开，请将 KeyPet 拖入「应用程序」",
        autoHideMs: 8000,
      });
      updateMenuState();
      scheduleTraySync(0);
    } catch (err) {
      S.updateInfo = {
        ...S.updateInfo,
        installing: false,
        phase: null,
        error: true,
        message: "打开安装界面失败，点击重试",
      };
      showUpdateToast({
        kind: "error",
        text: "打开安装界面失败，请重试",
        actions: [
          { label: "重试", variant: "upgrade", onClick: () => handleUpdateAction() },
          {
            label: "GitHub",
            variant: "link",
            onClick: () => invoke("open_external_url", { url: GITHUB_URL }).catch(() => {}),
          },
        ],
        autoHideMs: 7500,
      });
      updateMenuState();
      scheduleTraySync(0);
    }
    return;
  }
  await checkUpdates(false);
}

/* 3D 皮肤：旧实例先释放，再换一个新 canvas，保证拿到干净的 WebGL 上下文 */
function mountLive(id) {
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
  canvas3d.dataset.design = id || "";
  if (aiBar) aiBar.dataset.design = id || "";
  if (id) {
    try {
      live = createLiveCat(canvas3d, id);
    } catch (err) {
      console.error("live3d create failed", id, err);
    }
  }
  canvas3d.hidden = !live;
}

/* ---------------- 皮肤 / 缩放 ---------------- */
async function switchSkin(id) {
  const i = SKINS.findIndex((s) => s.id === id);
  if (i < 0) return;
  const skin = SKINS[i];
  S.skinIndex = i;
  // 先换 3D 实例再等图片，免得新皮肤配着旧模型渲染几帧；旧版 live3d 没有 id，也会重建
  if (skin.live3d !== live?.id) mountLive(skin.live3d);
  hideKeyBadge();
  S.pressed.clear();
  localStorage.setItem("keypet.skin", id);
  syncHitShape();
  updateMenuState();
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
    if (persist) localStorage.setItem("keypet.scale", String(next));
    return;
  }
  S.uiScaleTarget = next;
  await invoke("resize_window", { scale: next });
  // 以脚底中点为锚缩放：宠物原地变大变小，不会往右下角长出屏幕
  if (S.winPos) {
    await invoke("move_window", {
      x: S.winPos.x + (BASE_W * (prev - next)) / 2,
      y: S.winPos.y + BASE_H * (prev - next),
    }).catch(() => {});
  }
  if (persist) localStorage.setItem("keypet.scale", String(next));
  fit();
  await refreshWinPos();
  updateMenuState();
}

async function recenter() {
  if (!T?.window) return;
  const w = T.window.getCurrentWindow();
  const area = await getMonitorArea();
  if (!area) return;
  // 用可用区域（去掉菜单栏和程序坞），否则窗口下半截会钻到程序坞后面，右键菜单也被挡住
  const s = S.uiScaleTarget || 1;
  const x = area.x + Math.max(8, area.w - BASE_W * s - 24);
  const y = area.y + Math.max(8, area.h - BASE_H * s - 8);
  await w.setPosition(new T.dpi.LogicalPosition(x, y));
  await refreshWinPos();
  if (T) invoke("sync_geometry");
}

async function checkPermission(interactive) {
  if (!T) return true;
  const ok = await invoke("accessibility_trusted");
  S.permission = !!ok;
  if (!ok) {
    if (interactive) invoke("open_accessibility_settings");
    showPermissionTip();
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
{
  const kbd = menuEl.querySelector("kbd");
  if (kbd && !/Mac/i.test(navigator.platform || navigator.userAgent)) kbd.textContent = "Ctrl+Shift+Q";
}
function openMenu(x, y) {
  S.menuAt = { x, y };
  if (!S.menuOpen) invoke("set_menu_open", { open: true });
  S.menuOpen = true;
  updateMenuState();
  // 窗口缩小后菜单可能比窗口还高：先按原尺寸量一次，再整体缩放到放得下（四周留 6px）
  menuEl.style.zoom = "1";
  const mw = menuEl.offsetWidth || 176;
  const mh = menuEl.offsetHeight || 260;
  const zoom = Math.max(0.5, Math.min(1, (window.innerWidth - 12) / mw, (window.innerHeight - 12) / mh));
  menuEl.style.zoom = String(zoom);
  const w = mw * zoom;
  const h = mh * zoom;
  // CSS zoom 下 left/top 也按缩放后的坐标算，所以先换回未缩放的像素
  const left = Math.max(6, Math.min(x, window.innerWidth - w - 6));
  const top = Math.max(6, Math.min(y + h > window.innerHeight - 6 ? y - h : y, window.innerHeight - h - 6));
  menuEl.style.left = left / zoom + "px";
  menuEl.style.top = top / zoom + "px";
  menuEl.classList.add("open");
}
function closeMenu() {
  if (!S.menuOpen) return;
  S.menuOpen = false;
  invoke("set_menu_open", { open: false });
  menuEl.classList.remove("open");
}
window.addEventListener("contextmenu", (e) => e.preventDefault());
window.addEventListener("mousedown", (e) => {
  // 画布上的右键由画布自己开关菜单；不跳过的话，刚打开的菜单会被同一次冒泡关掉
  if (e.target === canvas && e.button === 2) return;
  if (S.menuOpen && !menuEl.contains(e.target)) closeMenu();
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && S.menuOpen) closeMenu();
});

function updateMenuState() {
  const verEl = document.getElementById("app-version");
  if (verEl) {
    verEl.textContent = `v${S.appVersion || "1.0.0"}`;
    verEl.classList.toggle("has-update", !!S.updateInfo?.available);
  }
  menuEl.querySelectorAll("[data-skin]").forEach((el) => {
    const on = el.dataset.skin === SKIN().id;
    el.classList.toggle("active", on);
    el.setAttribute("aria-checked", String(on));
  });
  const scale = S.uiScaleTarget || 1;
  if (scaleValue) scaleValue.textContent = `${Math.round(scale * 100)}%`;
  const down = menuEl.querySelector('[data-act="size-down"]');
  const up = menuEl.querySelector('[data-act="size-up"]');
  if (down) down.disabled = scale <= SCALE_STEPS[0] + 0.005;
  if (up) up.disabled = scale >= SCALE_STEPS[SCALE_STEPS.length - 1] - 0.005;
  const map = { keyboard: S.showKeyboard, privacy: S.privacy, ai: S.aiEnabled, lock: S.locked };
  menuEl.querySelectorAll("[data-toggle]").forEach((el) => {
    const on = !!map[el.dataset.toggle];
    el.classList.toggle("on", on);
    el.setAttribute("aria-checked", String(on));
  });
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
  // 在线升级按钮
  const upBtn = document.getElementById("menu-update");
  const upLabel = document.getElementById("update-label");
  const upBadge = document.getElementById("update-badge");
  if (upBtn && upLabel && upBadge) {
    const u = S.updateInfo;
    upBtn.classList.toggle("update-ready", !!u?.available);
    upBadge.hidden = !u?.available;
    if (u?.installing) {
      upLabel.textContent =
        u.phase === "opened"
          ? "安装界面已打开…"
          : u.phase === "restarting"
            ? "安装完成，正在重启…"
            : u.phase === "installing"
              ? "正在打开安装界面…"
              : u.percent != null
                ? `正在下载更新 ${u.percent}%…`
                : "正在下载更新…";
    } else if (u?.checking) {
      upLabel.textContent = "正在检查更新…";
    } else if (u?.available && u.version) {
      upLabel.textContent = `升级到 v${u.version}`;
    } else if (u?.message) {
      upLabel.textContent = u.message;
    } else {
      upLabel.textContent = "检查更新…";
    }
  }
  // 有权限时不占一行；没权限才显示成醒目的橙色入口
  const permEl = menuEl.querySelector("[data-perm]");
  if (permEl) permEl.hidden = !!S.permission;
  scheduleTraySync();
}

function scheduleTraySync(delay = 60) {
  if (!T) return;
  clearTimeout(traySyncTimer);
  traySyncTimer = setTimeout(() => {
    traySyncTimer = 0;
    invoke("sync_tray_state", {
      skin: SKIN().id,
      scale: S.uiScaleTarget || 1,
      keyboard: !!S.showKeyboard,
      privacy: !!S.privacy,
      locked: !!S.locked,
      permission: !!S.permission,
      aiEnabled: !!S.aiEnabled,
      updateVersion: S.updateInfo?.available ? S.updateInfo.version : null,
      updateLabel: trayUpdateLabel(S.updateInfo),
    }).catch(() => {});
  }, Math.max(0, delay));
}

if (scaleValue) {
  scaleValue.addEventListener("dblclick", async () => {
    localStorage.removeItem("keypet.scale");
    localStorage.removeItem("starpet.scale");
    const area = (await getMonitorArea()) || S.mon;
    const autoScale = area ? recommendedScale(area.w, area.h) : 0.65;
    await applyScale(autoScale, { persist: false });
    await recenter();
    updateMenuState();
    if (S.menuOpen && S.menuAt) openMenu(S.menuAt.x, S.menuAt.y);
  });
}

menuEl.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-act]");
  if (!t) return;
  const act = t.dataset.act;
  // 大小按钮连点调整，菜单保持打开
  if (act === "size-down" || act === "size-up") {
    await stepScale(act === "size-up" ? 1 : -1);
    updateMenuState();
    openMenu(S.menuAt.x, S.menuAt.y);
    return;
  }
  if (act === "skin") await switchSkin(t.dataset.skin);
  else if (act === "recenter") await recenter();
  else if (act === "keyboard") S.showKeyboard = !S.showKeyboard;
  else if (act === "privacy") {
    S.privacy = !S.privacy;
    if (S.privacy) hideKeyBadge();
    renderAiBar();
    renderAiMenuList();
  } else if (act === "ai") {
    setAiMonitorEnabled(!S.aiEnabled);
  } else if (act === "lock") {
    S.locked = !S.locked;
    invoke("set_lock", { locked: S.locked });
  } else if (act === "perm") {
    checkPermission(true);
  } else if (act === "update") {
    await handleUpdateAction();
    return;
  } else if (act === "github") {
    if (T) invoke("open_external_url", { url: GITHUB_URL }).catch(() => {});
    else window.open(GITHUB_URL, "_blank");
  } else if (act === "quit") invoke("quit_app");
  updateMenuState();
  if (act !== "perm") closeMenu();
});


function showPermissionTip() {
  const el = document.getElementById("tip");
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 9000);
}

/* ---------------- 循环 ---------------- */
let last = performance.now();
/* 闲着时降帧省电：有输入、拖动、摸头、开菜单时满帧；安静几秒后 30 帧，睡着后 20 帧。
   动画都按 dt 算，降帧只是没那么细，不会变慢。 */
function frameInterval(now) {
  const active = now - S.lastInput < 3000 || now - S.lastMouseMove < 3000 || now - (S.ptrAt || -1e9) < 1500
    || downAt || dragging || S.menuOpen || S.hearts.length || S.stars.length || now < (S.petUntil || 0);
  if (active) return 0;
  return S.sleep > 0.9 ? 1000 / 15 : 1000 / 24;
}
function frame(now) {
  const gap = frameInterval(now);
  if (gap && now - last < gap - 4) {
    requestAnimationFrame(frame);
    return;
  }
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  S.t += dt;

  // 窗口尺寸变化时重建变换
  if (S.lastW !== window.innerWidth || S.lastH !== window.innerHeight) {
    S.lastW = window.innerWidth;
    S.lastH = window.innerHeight;
    fit();
  }

  // 睡眠判定（75 秒无键鼠输入）
  const idle = (now - Math.max(S.lastInput, S.lastMouseMove)) / 1000;
  S.sleepRaw = idle > 75 ? 1 : 0;
  S.sleep += (S.sleepRaw - S.sleep) * Math.min(1, dt * 2.2);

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

  // 弹簧：弹跳
  S.bobV += (-S.bobY * 180 - S.bobV * 15) * dt;
  S.bobY += S.bobV * dt;
  S.bobY = Math.max(-16, Math.min(6, S.bobY));

  // 弹簧：倾斜
  S.tiltV += (-S.tilt * 120 - S.tiltV * 13) * dt;
  S.tilt += S.tiltV * dt;
  S.tilt = Math.max(-0.06, Math.min(0.06, S.tilt));

  // —— 打字律动引擎（参考 KuroCat：能量/摇摆/击晃/低头/弹跳） ——
  const nowMs2 = performance.now();
  const typing = nowMs2 - S.lastKeyAt < 2600;
  const isTyping = nowMs2 - S.lastKeyAt < 650;
  const mousing = S.showKeyboard && nowMs2 - S.lastMouseMove < 1600 && S.sleep < 0.3;
  const idleSec = (nowMs2 - S.lastInput) / 1000;
  const calm = !typing && !mousing && idleSec > 5 && S.sleep < 0.3;
  const pureTyping = isTyping && !mousing;

  // 打字能量：近 950ms 的击键密度
  while (S.recentKeys.length && nowMs2 - S.recentKeys[0] > 950) S.recentKeys.shift();
  const eT = Math.min(1, S.recentKeys.length / 7);
  S.typingEnergy += (eT - S.typingEnergy) * easeDt(dt, 9);
  S.energy = S.typingEnergy;

  // 低头弓背（专注打字姿态）
  S.hunch += ((isTyping ? 0.45 + S.typingEnergy * 0.55 : 0) - S.hunch) * easeDt(dt, 10);
  // 击键晃动弹簧：每键给一脚，衰减回正
  S.rockVel += (-S.rock * 140 - S.rockVel * 14) * dt;
  S.rock = clampNum(S.rock + S.rockVel * dt, -1, 1);
  // 身体小跳 / 键盘下沉
  S.hop = Math.max(0, S.hop - dt * 11.5);
  S.kbBounce = Math.max(0, S.kbBounce - dt * 15);
  // 摇摆振荡器 + 弹簧：打字时有节奏地左右晃（偏向最后敲击侧）
  if (pureTyping) S.groovePhase += dt * (4.8 + S.typingEnergy * 5.2);
  const wave = Math.sin(S.groovePhase) * (0.58 + S.typingEnergy * 0.44);
  const swayT = pureTyping
    ? clampNum(wave * 0.5 + S.keyBias * 0.38, -0.9, 0.9)
    : mousing && isTyping
      ? Math.sin(S.groovePhase) * 0.12
      : 0;
  S.swayVel += ((swayT - S.sway) * 118 - S.swayVel * 16) * dt;
  S.sway = clampNum(S.sway + S.swayVel * dt, -1.2, 1.2);
  S.earKick *= Math.exp(-dt * 8);
  // 画中鼠标跟动
  S.mouseOff.x += (S.mouseOffT.x - S.mouseOff.x) * easeDt(dt, 22);
  S.mouseOff.y += (S.mouseOffT.y - S.mouseOff.y) * easeDt(dt, 22);

  const skin = SKIN();
  // 粒子：3D 皮肤只需要飘爱心；无用的 2D 爪子/气泡计算直接跳过以省电
  if (skin.live3d && live) {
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
    if (S.bubbles.length) S.bubbles.length = 0;
    if (S.sparks.length) S.sparks.length = 0;
    if (S.pawMarks.length) S.pawMarks.length = 0;
  } else {
    const kbTopLocal = KB.top - skin.baseY;
    const tucked = !!skin.tucked;
    const pawCfg = {
      restX: skin.paw.restX, restY: tucked ? skin.paw.restY : kbTopLocal + 8,
      hoverX: skin.paw.hoverX, hoverY: tucked ? skin.paw.hoverY : kbTopLocal - 12,
      curlX: skin.paw.curlX, curlY: skin.paw.curlY,
      mouseX: MOUSE.cx - PET_CX, mouseY: MOUSE.cy - MOUSE.h * 0.3 - skin.baseY,
      onLand: (paw, keyLabel) => {
        S.thumpSide = paw.side;
        if (keyLabel) {
          const kk = buildKeyboard().find((q) => q.label === keyLabel);
          if (kk) S.pawMarks.push({ x: kk.cx, y: kk.y + kk.h * 0.34, t: 0, side: paw.side });
          if (S.pawMarks.length > 6) S.pawMarks.shift();
        }
      },
    };
    const pctx = {
      dt, typing, mousing, calm,
      mousePaw: 1,
      mouseOff: S.mouseOff,
      mouseDown: S.mouseLeft || S.mouseRight,
      energy: S.typingEnergy,
    };
    for (const paw of [S.pawL, S.pawR]) {
      if (paw.holdUntil && S.t > paw.holdUntil) release(paw);
      updatePaw(paw, pawCfg, pctx, S.t);
    }
    for (const m of S.pawMarks) m.t += dt * 1.6;
    S.pawMarks = S.pawMarks.filter((m) => m.t < 1);

    // 粒子
    for (const b of S.bubbles) b.t += dt * 1.5;
    S.bubbles = S.bubbles.filter((b) => b.t < 1);
    for (const s of S.sparks) {
      s.t += dt * 1.6;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
    S.sparks = S.sparks.filter((s) => s.t < 1);
    for (const h of S.hearts) {
      h.t += dt * 1.1;
      h.y += h.vy * dt;
      h.x += Math.sin(h.t * 6) * 12 * dt;
    }
    S.hearts = S.hearts.filter((h) => h.t < 1);
  }

  render();
  requestAnimationFrame(frame);
}

function applyTransform() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.translate(S.offX || 0, S.offY || 0);
  ctx.scale(S.uiScale || 1, S.uiScale || 1);
}

let stageHad2d = false;
function render() {
  const skin = SKIN();
  if (skin.live3d && live) {
    canvas3d.hidden = false;
    live.frame({
      t: S.t,
      now: performance.now(),
      sleep: S.sleep,
      close: S.close,
      squint: 0,
      showKeyboard: S.showKeyboard,
      mouseDown: S.mouseLeft || S.mouseRight,
      lastMouse: S.lastMouseMove,
      hop: S.hop || 0,
      sway: S.sway || 0,
      pointer: S.ptrLocal && performance.now() - (S.ptrAt || -1e9) < 2500 ? S.ptrLocal : null,
      petting: performance.now() < (S.petUntil || 0),
      petSide: S.petSide || -1,
      grabbed: !!S.grabbed,
    });
    // 迪莫站起来、坐下时轮廓会变，命中区域跟着更新
    if ((live.hitVersion ?? 0) !== S.liveHitVersion) {
      S.liveHitVersion = live.hitVersion ?? 0;
      syncHitShape();
    }
    updateKeyBadge(performance.now());
    // 仅在需要画爱心/星光粒子或调试文字时触碰 2D canvas，减少每帧双层合成开销
    if (S.hearts.length || S.stars.length || window.__DBG) {
      stageHad2d = true;
      applyTransform();
      ctx.clearRect(0, 0, BASE_W, BASE_H);
      drawHearts(S.hearts);
      drawStars(S.stars);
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
      applyTransform();
      ctx.clearRect(0, 0, BASE_W, BASE_H);
    }
    return;
  }
  // WebGL 起不来（没有 3D 实例）时只画桌面、键盘和鼠标，没有宠物
  applyTransform();
  ctx.clearRect(0, 0, BASE_W, BASE_H);
  if (canvas3d) canvas3d.hidden = true;
  drawDeskShadow(ctx);
  if (S.showKeyboard) {
    withKeyboardTilt(ctx, () => {
      drawKeyboard(ctx, S, skin.accent);
      drawBubbles(ctx, S.bubbles, skin.accent);
    });
    drawMouse(ctx, S, skin.accent);
  }
}
/* ---------------- 启动 ---------------- */
window.__DBG = false;
async function start() {
  fit();
  const savedSkin = localStorage.getItem("keypet.skin") || localStorage.getItem("starpet.skin");
  const rawSavedScale = localStorage.getItem("keypet.scale") || localStorage.getItem("starpet.scale");
  const savedAi = localStorage.getItem("keypet.aiMonitor");
  S.aiEnabled = savedAi !== "0";
  if (savedSkin) {
    const i = SKINS.findIndex((s) => s.id === savedSkin);
    if (i >= 0) S.skinIndex = i;
    else localStorage.setItem("keypet.skin", SKINS[0].id);
  }
  mountLive(SKIN().live3d);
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
    invoke("get_app_version").then((v) => { S.appVersion = v || "1.0.0"; updateMenuState(); }).catch(() => {});
    invoke("set_ai_monitor_enabled", { enabled: S.aiEnabled }).catch(() => {});
    if (S.aiEnabled) {
      invoke("get_ai_statuses").then((list) => applyAiStatuses(Array.isArray(list) ? list : [])).catch(() => {});
    }
    setTimeout(() => checkUpdates(true), 8000);
  }
  await checkPermission(false);
  updateMenuState();
  requestAnimationFrame(frame);
}

/** 仅调试：KEYPET_SHOT=/path 时连拍 4 帧（rest / 左爪 / 右爪 / 鼠标）到 /path-0..3.png */
async function maybeDebugShot() {
  if (!T) return;
  try {
    const p = await invoke("debug_shot_path");
    if (!p) return;
    const base = p.replace(/\.png$/, "");
    const snap = (i) => invoke("save_frame", { data: canvas.toDataURL("image/png"), path: `${base}-${i}.png` });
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
