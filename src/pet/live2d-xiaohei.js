// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 小黑 · 2D 黑猫桌宠（2D Sprite-Rig 序列帧管线）：
 * - 基于通用 `sprite2d-engine.js` 加载 `assets/pets/xiaohei/` 下的正版序列帧图集与骨骼锚点清单：
 *   - `cat_sit` / `cat_sit_blank`（实时追视黑瞳）/ `cat_sit_shut`（自然眨眼）/ `cat_held` / `cat_sleep`
 *   - `type_keys`（前后双层猫爪）+ `kbd65.png` + `kbd65_caps.png`（透视 65% 机械键盘与键帽高亮）+ 2 只键盘助威小黑球
 *   - `pethand` / `pethand_hover` / `pethand_squish`（撸猫手悬停、31 帧搓揉、14 帧压扁充能弹小黑球）
 *   - `stow/`（收成圆球 / 展开长回猫逐帧变形）
 *   - `sleepchain`（垫子升起蜷睡 / 伸懒腰苏醒）、`body_smile`、`surprise_body`、`body_tilt`、`body_yawn`、`body_hum`、`body_wind`、`s20`+`eat_end`、`cat_bonk`、`cat_tailpoke`、`body_hxout`、`body_hxin`
 * - 在 Node 无头单元测试或未部署位图资源的演示环境，自动平滑回退到同比例矢量绘制，保证零报错。
 */

import {
  Sprite2DAssetPack,
  SpriteClipPlayer,
  compileAnimClip,
  compileStowClip,
  drawKbd65,
  drawRigPose,
  drawSpriteSheetCell,
} from "./sprite2d-engine.js";
import { drawHeixiuFace } from "./heixiu-face.js";

const BASE_W = 560;
const BASE_H = 520;
const CAT_ASSET_BASE = "assets/pets/xiaohei";

export const XIAOHEI_PALETTE = Object.freeze({
  fur: "#17140f",
  furSoft: "#221d17",
  outline: "#3a2414",
  earInner: "#a2dc9b",
  eyeCream: "#ffffdd",
  pupil: "#17140f",
  mouthBlue: "#3d9099",
  kbdBody: "#5d7f6d",
  kbdKey: "#f7faf6",
  kbdKeyActive: "#f08a24",
  accent: "#a2dc9b",
});

export const XIAOHEI_GEOMETRY = Object.freeze({
  cx: 280,
  footY: 506,
  headCy: 280,
  headRx: 112,
  headRy: 95,
  eyeSep: 49,
  eyeRx: 44,
  eyeRy: 62,
  pupilRx: 28,
  pupilRy: 44,
  bodyTopY: 356,
  bodyW: 118,
  bodyH: 138,
  kbdY: 404,
  kbdW: 316,
  kbdH: 94,
  ballCy: 478,
  ballRx: 48,
  ballRy: 40,
});

const CLICK_REACTION_POOL = ["surprise_body", "body_tilt", "body_smile", "body_meowc", "cat_bonk"];
const LEFT_KEYS = new Set(["q", "w", "e", "r", "t", "a", "s", "d", "f", "g", "z", "x", "c", "v", "b", "1", "2", "3", "4", "5", "tab", "caps", "shift", "ctrl", "alt", "cmd", "esc"]);

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * clamp(t, 0, 1);

function getSide(label) {
  const key = String(label || "").trim().toLowerCase();
  if (!key) return "L";
  if (key === "space") return Math.random() < 0.5 ? "L" : "R";
  return LEFT_KEYS.has(key) ? "L" : "R";
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function fillEllipse(ctx, x, y, rx, ry, fill, stroke = null, lw = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}

/** 复用共享 heixiu-face.js 高性能渲染小黑球（键盘助威球 / 收成球）。 */
export function drawMiniHeixiu(ctx, x, y, radius, opts = {}) {
  const R = Math.max(8, radius);
  const sleeping = !!opts.sleeping;
  const footY = y + R * 0.76;
  drawHeixiuFace(ctx, x, footY, R, {
    gazeX: opts.gazeX || 0,
    gazeY: opts.gazeY || 0,
    sleeping,
    happy: !!opts.happy,
    blinking: !!opts.blinking,
    calling: !!opts.calling,
    rot: opts.rot || 0,
    squashX: (opts.squashX || 1) * (sleeping ? 1.05 : 1),
    squashY: (opts.squashY || 1) * (sleeping ? 0.88 : 1),
  });
}

export function createXiaoheiLive(canvas, opts = {}) {
  const ctx = canvas.getContext("2d", { alpha: true });
  const assetBase = opts.assetBase || CAT_ASSET_BASE;
  const pack = new Sprite2DAssetPack(assetBase);
  const clipPlayer = new SpriteClipPlayer();

  // 启动仅常驻预加载 8 张最高频核心姿态与键盘图；大动作图集（boot_swim / lift / tea / sleepchain / pethand）按需加载并由 LRU 自动回收显存
  pack.boot([
    "cat_sit.png",
    "cat_sit_blank.png",
    "cat_sit_shut.png",
    "anim/turn.png",
    "anim/turn_shut.png",
    "kbd65.png",
    "kbd65_caps.png",
    "anim/type_keys.png",
  ]);
  let lastEvictAt = 0;

  let disposed = false;
  let width = BASE_W;
  let height = BASE_H;
  let scale = 1;
  let lastFrameAt = 0;
  let frameCount = 0;
  let hitVersion = 1;
  let lastPoseSignature = "";

  // 状态机
  let compactMode = false;
  let stowAnimating = null; // "to_ball" | "to_cat" | null
  let lastCompactToggleAt = -1e9;
  let handMode = false;
  let handDown = false;
  let handHover = false;
  let handDownAt = 0;
  let handSquish = 0;
  let handRub = 0;
  let handRubSpeed = 0;
  let handLastX = 0;
  let handLocalPt = { x: 280, y: 220 };
  let handPoppedCount = 0;
  let handPopCallback = typeof opts.onPopHeixiu === "function" ? opts.onPopHeixiu : null;
  let sfxCallback = typeof opts.onCatSfx === "function" ? opts.onCatSfx : null;

  let manualSleep = false;
  let sleepInPlayed = false;
  let currentAction = null; // "wind" | "eat" | "tea" | "hum" | "yawn" | "smile" | "surprised" | "tilt" | "entrance" | ...
  let actionUntil = 0;
  let lastClickReaction = "";
  let gazeX = 0;
  let gazeY = 0;
  let targetGazeXLast = 0;
  let targetGazeYLast = 0;
  let blinkHold = 0;
  let nextBlinkAt = 3.2;

  // 原版青色布绳拎起拖拽状态机（lift_W 缠绳 → lift_S2/S3 悬空晃荡 + 青色布绳 → 轻放 lift_D / 甩飞 lift_S4→lift_L 落地缓冲）
  let wasGrabbed = false;
  let liftPhase = null; // "wrap" | "swing" | "drop" | "fling" | "land" | null
  let liftSeg = "W";
  let liftCell = 0;
  let liftAccMs = 0;
  let liftPendulum = 0;
  let liftPendulumVel = 0;
  let lastDragVx = 0;

  // 原版划游泳圈 360° 翻滚水花出场动画（boot_swim）
  let bootSwim = null; // { phase: "glide" | "flip", t: 0, cell: 0, accMs: 0, fromDir: 1 }
  let pendingBootEntrance = opts.playEntrance !== false;
  let bootReadySince = 0;

  // 原版散步 / 奔跑（walk / run）舞台巡游状态 + 自主闲时微动作 + 满头问号泡泡（qbubble）
  let patrol = null; // { kind: "walk" | "run", phase: "start" | "loop" | "stop", x: 0, dir: 1, t: 0, maxT: 3.2 }
  let nextIdleBitAt = 16 + Math.random() * 12;
  let idleBitAge = 0;
  let qbubbleStartedAt = 0;

  // 打字状态（22 帧循环：0..11 敲键循环，18 歇爪，22..43 为前景覆盖爪层）
  const heldKeys = new Set();
  let lastKeyAt = -1e9;
  let lastKeySide = "left";
  let typeCell = 18; // 18 = rest
  let typeQueueSteps = 0;
  let typeStepMs = 0;
  let typeTargetHalf = 0; // 0 或 6
  let kbdBounce = 0;
  let pawLeft = 0;
  let pawRight = 0;
  let pokeTimer = 0;
  let pokeSide = 0;
  let annoy = 0;
  let grumpy = 0;
  let strike = 0;
  let showKeyboardCached = true;
  let peekFaceRect = null;

  // 2 只在键盘上蹦跳助威的小黑球（对齐原版 keeper & mate 随敲键在键帽间轻蹦）
  const miniHeixiu = [
    { side: -1, u: -0.34, targetU: -0.34, y: 0, vy: 0, jump: 0, happyUntil: 0 },
    { side: 1, u: 0.34, targetU: 0.34, y: 0, vy: 0, jump: 0, happyUntil: 0 },
  ];

  // 飘落元素（吹风落叶 / 音符 / Zzz）
  const fxItems = [];
  let cachedBounds = { left: 140, top: 120, right: 420, bottom: 520 };
  let lastDrawCtxState = { t: 0, now: 0 };

  function emitCatSfx(name) {
    try { sfxCallback?.(name); } catch {}
  }

  function syncCanvasSize(w, h) {
    const rawW = Number(w) || canvas.clientWidth || BASE_W;
    const rawH = Number(h) || canvas.clientHeight || BASE_H;
    const nextW = Math.max(120, Math.round(rawW));
    const nextH = Math.max(120, Math.round(rawH));
    const dpr = Math.min(typeof window !== "undefined" ? (window.devicePixelRatio || 1) : 1, 2);
    const pw = Math.round(nextW * dpr);
    const ph = Math.round(nextH * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    width = nextW;
    height = nextH;
    scale = Math.min(width / BASE_W, height / BASE_H);
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
  }
  syncCanvasSize();

  function playNamedClip(clipName, { loop = false, onDone = null, sfx = null } = {}) {
    if (sfx) emitCatSfx(sfx);
    if (!pack.ready || !pack.anim) return false;
    const frames = compileAnimClip(pack.anim, clipName);
    if (!frames || !frames.length) return false;
    // 预请求所需图集
    const seen = new Set();
    for (const f of frames) {
      if (f.sheet && !seen.has(f.sheet)) {
        seen.add(f.sheet);
        const sh = pack.anim.sheets?.[f.sheet];
        if (sh?.file) pack.requestImage(sh.file);
      }
    }
    return clipPlayer.play(clipName, frames, { loop, onDone });
  }

  function triggerAction(action, now = performance.now()) {
    if (action === "sleep") {
      manualSleep = true;
      currentAction = "sleep";
      actionUntil = Infinity;
      sleepInPlayed = false;
      if (pack.ready && !compactMode) {
        playNamedClip("sleep_in", {
          onDone: () => { sleepInPlayed = true; },
        });
      }
      hitVersion += 1;
      return true;
    }
    if (action === "wake") {
      const wasSleeping = manualSleep || sleepInPlayed;
      manualSleep = false;
      sleepInPlayed = false;
      if (currentAction === "sleep") currentAction = null;
      actionUntil = 0;
      if (wasSleeping && pack.ready && !compactMode) {
        playNamedClip("wake", { sfx: "wake_stretch" });
      } else {
        clipPlayer.stop();
      }
      hitVersion += 1;
      return true;
    }
    if (action === "compact") return toggleCompact(now);
    if (action === "hxout") {
      manualSleep = false;
      currentAction = "hxout";
      actionUntil = now + 2600;
      playNamedClip("body_hxout", { sfx: "meow" });
      return true;
    }
    if (action === "hxin") {
      manualSleep = false;
      currentAction = "hxin";
      actionUntil = now + 2000;
      playNamedClip("body_hxin");
      return true;
    }
    if (action === "entrance" || action === "swim" || action === "boot_swim") {
      manualSleep = false;
      sleepInPlayed = false;
      compactMode = false;
      stowAnimating = null;
      liftPhase = null;
      clipPlayer.stop();
      currentAction = "entrance";
      actionUntil = now + 3800;
      pack.requestImage("anim/boot_swim.png");
      bootSwim = { phase: "glide", t: 0, cell: 0, accMs: 0, fromDir: Math.random() < 0.5 ? 1 : -1 };
      pendingBootEntrance = false;
      emitCatSfx("meow");
      hitVersion += 1;
      return true;
    }

    const durMap = {
      wind: 2400,
      eat: 4200,
      tea: 6200,
      hum: 3200,
      yawn: 3800,
      smile: 1800,
      surprised: 1700,
      tilt: 3800,
      earflick: 1100,
      earflickL: 1300,
      meowc: 1200,
      bonk: 1200,
      tailpoke: 1400,
      lookback: 2600,
      bored: 5400,
      peek_pose: 3600,
      back: 3400,
      walk: 3800,
      run: 3000,
    };
    if (!durMap[action]) return false;
    manualSleep = false;
    sleepInPlayed = false;
    bootSwim = null;
    patrol = null;
    currentAction = action;
    actionUntil = now + durMap[action];
    if (action === "surprised" || action === "tilt") qbubbleStartedAt = now;

    if (action === "walk" || action === "run") {
      const isRun = action === "run";
      const startClip = isRun ? "run_start" : "walk_start";
      const loopClip = isRun ? "run" : "walk_loop";
      patrol = { kind: action, phase: "start", x: 0, dir: Math.random() < 0.5 ? -1 : 1, t: 0, maxT: isRun ? 2.1 : 2.9 };
      if (pack.ready) {
        playNamedClip(startClip, {
          flipX: patrol.dir < 0,
          onDone: () => {
            if (!patrol || patrol.kind !== action) return;
            patrol.phase = "loop";
            playNamedClip(loopClip, { loop: true, flipX: patrol.dir < 0 });
          },
        });
      }
      return true;
    }

    const clipMap = {
      wind: ["body_wind", null],
      eat: ["eat", "eat"],
      tea: ["body_tea", "meow"],
      hum: ["body_hum", "meow"],
      yawn: ["body_yawn", "yawn"],
      smile: ["body_smile", "meow"],
      surprised: ["surprise_body", "surprise"],
      tilt: ["body_tilt", "tilt"],
      earflick: ["body_earflick", null],
      earflickL: ["body_earflickL", null],
      meowc: ["body_meowc", "meow"],
      bonk: ["body_bonk", "surprise"],
      tailpoke: ["cat_tailpoke", "meow"],
      lookback: ["body_lookback", null],
      bored: ["daze_body", null],
      peek_pose: ["body_peek", null],
      back: ["body_back", null],
    };
    const [clipName, sfxName] = clipMap[action] || [];
    if (action === "eat" && pack.ready) {
      playNamedClip("eat", {
        sfx: "eat",
        onDone: () => {
          playNamedClip("eat_end", { sfx: "chew" });
        },
      });
    } else if (action === "wind" && pack.ready) {
      playNamedClip("body_wind", { loop: true });
    } else if (clipName) {
      playNamedClip(clipName, { sfx: sfxName });
    }

    if (action === "wind") {
      for (let i = 0; i < 6; i++) {
        fxItems.push({
          kind: "leaf",
          x: 110 + Math.random() * 60,
          y: 130 + Math.random() * 210,
          vx: 115 + Math.random() * 75,
          vy: 14 + Math.random() * 28,
          rot: Math.random() * Math.PI,
          life: 2.2,
        });
      }
    } else if (action === "hum") {
      for (let i = 0; i < 4; i++) {
        fxItems.push({
          kind: "note",
          x: 245 + i * 26,
          y: 175 - i * 10,
          vx: (i % 2 ? 1 : -1) * 14,
          vy: -36 - i * 6,
          rot: 0,
          life: 2.0,
        });
      }
    }
    return true;
  }

  function toggleCompact(now = performance.now()) {
    if (now - lastCompactToggleAt < 600) return compactMode;
    lastCompactToggleAt = now;
    const nextCompact = !compactMode;
    manualSleep = false;
    sleepInPlayed = false;
    currentAction = null;
    actionUntil = 0;

    if (pack.ready && pack.stow) {
      const branch = nextCompact ? "A" : "B";
      const frames = compileStowClip(pack.stow, branch);
      if (frames && frames.length) {
        for (const f of frames) pack.requestImage(f.file);
        stowAnimating = nextCompact ? "to_ball" : "to_cat";
        compactMode = nextCompact;
        clipPlayer.play(`stow_${branch}`, frames, {
          onDone: () => {
            stowAnimating = null;
          },
        });
        hitVersion += 1;
        return compactMode;
      }
    }

    compactMode = nextCompact;
    stowAnimating = null;
    hitVersion += 1;
    return compactMode;
  }

  function setHandMode(on) {
    const next = !!on;
    if (handMode === next) return handMode;
    handMode = next;
    handDown = false;
    handHover = false;
    handSquish = 0;
    handRub = 0;
    handRubSpeed = 0;
    if (!handMode && clipPlayer.isPlaying("petted_body")) clipPlayer.stop();
    hitVersion += 1;
    return handMode;
  }

  function handPointerDown(pt, now = performance.now()) {
    if (!handMode) return false;
    handDown = true;
    handHover = true;
    handDownAt = now;
    handLastX = pt?.x ?? 280;
    handLocalPt = { x: pt?.x ?? 280, y: pt?.y ?? 220 };
    handSquish = Math.max(handSquish, 0.14);
    emitCatSfx("hand_sq");
    return true;
  }

  function handPointerMove(pt) {
    if (!handMode) return;
    if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
      handLocalPt = { x: pt.x / (scale || 1), y: pt.y / (scale || 1) };
      handHover = Math.hypot(handLocalPt.x - XIAOHEI_GEOMETRY.cx, handLocalPt.y - 290) < 160;
    }
    if (!handDown || !pt) return;
    const dx = Math.abs((pt.x ?? handLastX) - handLastX);
    handLastX = pt.x ?? handLastX;
    handRubSpeed = Math.min(1, handRubSpeed + dx * 0.015);
    handRub = Math.min(1, handRub + dx * 0.008);
    if (dx > 8) emitCatSfx("hand_rub");
  }

  function handPointerUp(now = performance.now()) {
    if (!handDown) return { poppedHeixiu: false };
    const heldSec = Math.max(0, (now - handDownAt) / 1000);
    const popped = handSquish >= 0.82 || heldSec >= 0.92;
    handDown = false;
    handSquish = 0;
    handRub = 0;
    handRubSpeed = 0;
    if (popped) {
      handPoppedCount += 1;
      emitCatSfx("hand_pop");
      if (handPopCallback) handPopCallback({ count: handPoppedCount, x: XIAOHEI_GEOMETRY.cx, y: 205 });
      triggerAction("surprised", now);
    }
    return { poppedHeixiu: popped, count: handPoppedCount };
  }

  // ── 矢量回退渲染（用于 Node 单元测试或无位图环境）─────────────────────────
  function drawVectorFallbackCat(g, optsVec) {
    const { cx, footY, breath, tilt, sqX, sqY, sleeping, blinking, shield, thinking, happy, surprised, eating, kbVisible } = optsVec;
    const anchorY = kbVisible ? footY - 82 : footY;
    const bodyScale = 0.95;

    ctx.save();
    ctx.translate(cx, anchorY);
    ctx.rotate(tilt);
    ctx.scale(sqX * bodyScale, sqY * bodyScale);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    if (sleeping) {
      const rx = 104, ry = 56;
      ctx.beginPath();
      ctx.ellipse(0, -ry * 0.72, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = XIAOHEI_PALETTE.fur;
      ctx.fill();
      ctx.strokeStyle = XIAOHEI_PALETTE.outline;
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.strokeStyle = "#7a6354";
      ctx.lineWidth = 5;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(-24 + s * 22 - 14, -ry * 0.8);
        ctx.quadraticCurveTo(-24 + s * 22, -ry * 0.56, -24 + s * 22 + 14, -ry * 0.8);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    // 坐姿身体
    ctx.beginPath();
    ctx.moveTo(-48, -118);
    ctx.bezierCurveTo(-56, -68, -68, -22, -52, -4);
    ctx.quadraticCurveTo(0, 6, 52, -4);
    ctx.bezierCurveTo(68, -22, 56, -68, 48, -118);
    ctx.closePath();
    ctx.fillStyle = XIAOHEI_PALETTE.fur;
    ctx.fill();
    ctx.strokeStyle = XIAOHEI_PALETTE.outline;
    ctx.lineWidth = 7;
    ctx.stroke();

    // 猫头（精确贴合截图 1 比例）
    const hy = -205 + breath * 2.5;
    const hrx = g.headRx;
    const hry = g.headRy;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * (hrx * 0.96), hy - hry * 0.2);
      ctx.quadraticCurveTo(side * (hrx * 1.04), hy - hry * 0.96, side * (hrx * 0.92), hy - hry * 1.18);
      ctx.quadraticCurveTo(side * (hrx * 0.52), hy - hry * 1.1, side * (hrx * 0.2), hy - hry * 0.84);
      ctx.closePath();
      ctx.fillStyle = XIAOHEI_PALETTE.fur;
      ctx.fill();
      ctx.strokeStyle = XIAOHEI_PALETTE.outline;
      ctx.lineWidth = 7;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(side * (hrx * 0.92), hy - hry * 0.34);
      ctx.quadraticCurveTo(side * (hrx * 0.98), hy - hry * 0.86, side * (hrx * 0.87), hy - hry * 1.06);
      ctx.quadraticCurveTo(side * (hrx * 0.66), hy - hry * 0.86, side * (hrx * 0.52), hy - hry * 0.66);
      ctx.closePath();
      ctx.fillStyle = XIAOHEI_PALETTE.earInner;
      ctx.fill();
      ctx.strokeStyle = XIAOHEI_PALETTE.outline;
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.ellipse(0, hy, hrx, hry, 0, 0, Math.PI * 2);
    ctx.fillStyle = XIAOHEI_PALETTE.fur;
    ctx.fill();
    ctx.strokeStyle = XIAOHEI_PALETTE.outline;
    ctx.lineWidth = 7.5;
    ctx.stroke();

    for (const side of [-1, 1]) {
      const ex = side * g.eyeSep;
      const ey = hy + 6;
      if (blinking) {
        ctx.strokeStyle = XIAOHEI_PALETTE.outline;
        ctx.lineWidth = 5.5;
        ctx.beginPath();
        ctx.moveTo(ex - g.eyeRx * 0.72, ey + 4);
        ctx.quadraticCurveTo(ex, ey + 14, ex + g.eyeRx * 0.72, ey + 4);
        ctx.stroke();
      } else if (happy) {
        ctx.strokeStyle = XIAOHEI_PALETTE.eyeCream;
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(ex - g.eyeRx * 0.7, ey + 8);
        ctx.quadraticCurveTo(ex, ey - 22, ex + g.eyeRx * 0.7, ey + 8);
        ctx.stroke();
      } else {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(ex, ey, g.eyeRx, g.eyeRy, 0, 0, Math.PI * 2);
        ctx.fillStyle = XIAOHEI_PALETTE.eyeCream;
        ctx.fill();
        ctx.clip();
        const k = surprised ? 0.68 : 1;
        fillEllipse(ctx, ex + gazeX * 14, ey + gazeY * 10, g.pupilRx * k, g.pupilRy * k, XIAOHEI_PALETTE.pupil);
        ctx.restore();
        ctx.beginPath();
        ctx.ellipse(ex, ey, g.eyeRx, g.eyeRy, 0, 0, Math.PI * 2);
        ctx.strokeStyle = XIAOHEI_PALETTE.outline;
        ctx.lineWidth = 5.2;
        ctx.stroke();
      }
    }

    if (shield) {
      for (const side of [-1, 1]) {
        fillEllipse(ctx, side * 48, hy + 16, 26, 30, XIAOHEI_PALETTE.furSoft, XIAOHEI_PALETTE.outline, 5);
      }
    }
    if (eating) {
      fillEllipse(ctx, 0, -2, 46, 15, "#f7f3e8", XIAOHEI_PALETTE.outline, 4);
    }
    ctx.restore();

    if (kbVisible) {
      drawRoundedRect(ctx, cx - g.kbdW * 0.5, footY - 82, g.kbdW, 74, 14);
      ctx.fillStyle = XIAOHEI_PALETTE.kbdBody;
      ctx.fill();
      ctx.strokeStyle = XIAOHEI_PALETTE.outline;
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    if (thinking) {
      fillEllipse(ctx, cx + 108, footY - 310, 26, 18, "#ffffff", XIAOHEI_PALETTE.outline, 3);
    }
  }

  function drawCheeringMiniHeixiu(now, anchorX, kbdRect) {
    if (!kbdRect) return;
    const baseY = kbdRect.y + kbdRect.h * 0.22;
    for (const h of miniHeixiu) {
      const hx = anchorX + h.u * kbdRect.w;
      const hy = baseY + h.y;
      drawMiniHeixiu(ctx, hx, hy, 20, {
        gazeX: -h.side * 0.28 + gazeX * 0.35,
        gazeY: gazeY * 0.25,
        happy: now < h.happyUntil,
        squashX: h.jump > 0.1 ? 0.9 : 1.04,
        squashY: h.jump > 0.1 ? 1.14 : 0.96,
      });
    }
  }

  function drawOverlayDecor(t, now, cx, headTopY, sleeping, thinking, shield) {
    if (sleeping) {
      ctx.save();
      ctx.fillStyle = "rgba(251, 245, 204, 0.92)";
      ctx.strokeStyle = XIAOHEI_PALETTE.outline;
      ctx.lineWidth = 3;
      const z1 = (t * 0.7) % 1;
      const z2 = (t * 0.7 + 0.5) % 1;
      for (const [zp, sz, dx] of [[z1, 18, 62], [z2, 13, 88]]) {
        ctx.globalAlpha = Math.sin(zp * Math.PI);
        ctx.font = `800 ${sz}px system-ui,sans-serif`;
        ctx.strokeText("Z", cx + dx + zp * 14, headTopY - zp * 44);
        ctx.fillText("Z", cx + dx + zp * 14, headTopY - zp * 44);
      }
      ctx.restore();
    }
    if (thinking) {
      const bob = Math.sin(t * 4) * 4;
      ctx.save();
      fillEllipse(ctx, cx + 92, headTopY - 22 + bob, 11, 8, "#ffffff", XIAOHEI_PALETTE.outline, 2.8);
      fillEllipse(ctx, cx + 116, headTopY - 46 + bob, 28, 20, "#ffffff", XIAOHEI_PALETTE.outline, 3.2);
      ctx.fillStyle = XIAOHEI_PALETTE.outline;
      for (let i = 0; i < 3; i++) {
        const a = 0.35 + 0.65 * Math.max(0, Math.sin(t * 5 - i * 0.9));
        ctx.globalAlpha = a;
        fillEllipse(ctx, cx + 104 + i * 12, headTopY - 46 + bob, 3.2, 3.2, XIAOHEI_PALETTE.outline);
      }
      ctx.restore();
    }
    if (shield) {
      ctx.save();
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.strokeStyle = XIAOHEI_PALETTE.outline;
      ctx.lineWidth = 2.6;
      drawRoundedRect(ctx, cx - 42, headTopY - 26, 84, 24, 12);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = XIAOHEI_PALETTE.outline;
      ctx.font = "700 11px system-ui,sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("密码遮眼中", cx, headTopY - 14);
      ctx.restore();
    }
    // 飘落元素（秋叶 / 音符）
    for (const item of fxItems) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, item.life / 0.6);
      if (item.kind === "leaf") {
        ctx.translate(item.x, item.y);
        ctx.rotate(item.rot);
        fillEllipse(ctx, 0, 0, 9, 4.5, "#e6863d", XIAOHEI_PALETTE.outline, 1.8);
      } else if (item.kind === "note") {
        ctx.fillStyle = XIAOHEI_PALETTE.accent;
        ctx.strokeStyle = XIAOHEI_PALETTE.outline;
        ctx.lineWidth = 2.5;
        ctx.font = "900 20px system-ui,sans-serif";
        ctx.strokeText("♪", item.x, item.y);
        ctx.fillText("♪", item.x, item.y);
      }
      ctx.restore();
    }
  }

  return {
    id: "xiaohei2d",
    renderer: "canvas2d-rig",
    renderType: "2d",
    tier: "high",
    sleepIdleSec: 120,
    get hitVersion() { return hitVersion; },
    get compactMode() { return compactMode; },
    get handMode() { return handMode; },

    resize(w, h) {
      syncCanvasSize(w, h);
    },

    setOnPopHeixiu(fn) {
      handPopCallback = typeof fn === "function" ? fn : null;
    },

    setOnCatSfx(fn) {
      sfxCallback = typeof fn === "function" ? fn : null;
    },

    toggleCompact,
    setHandMode,
    handPointerDown,
    handPointerMove,
    handPointerUp,
    triggerAction,

    setTheme() {},

    press(label) {
      if (disposed) return null;
      const key = String(label || "").trim().toLowerCase() || "a";
      const now = performance.now();
      heldKeys.add(key);
      lastKeyAt = now;
      lastKeySide = getSide(key);
      if (manualSleep) triggerAction("wake", now);
      kbdBounce = 1;
      if (lastKeySide === "L") pawLeft = 1;
      else pawRight = 1;

      // 推进 type_keys 12 帧左右交替循环（每击一次键推进 half=6 格）
      typeTargetHalf = lastKeySide === "L" ? 0 : 6;
      if (typeCell === 18) typeCell = typeTargetHalf;
      typeQueueSteps = Math.min(12, typeQueueSteps + 6);

      // 键盘上小黑球随敲键在对应半区键帽间欢呼蹦跳
      const h = miniHeixiu[lastKeySide === "L" ? 0 : 1];
      if (h) {
        h.vy = -(155 + Math.random() * 55);
        h.jump = 1;
        h.targetU = h.side * (0.24 + Math.random() * 0.18);
        h.happyUntil = now + 520;
      }

      const pt = lastKeySide === "L" ? { x: 224 * scale, y: 452 * scale } : { x: 336 * scale, y: 452 * scale };
      return { side: lastKeySide, delay: 0, point: pt, strike: false };
    },

    release(label) {
      const key = String(label || "").trim().toLowerCase();
      if (key) heldKeys.delete(key);
      else heldKeys.clear();
    },

    poke(part = "body", side = 0, combo = 1) {
      const now = performance.now();
      if (manualSleep) {
        triggerAction("wake", now);
        return;
      }
      if (combo >= 2) {
        annoy = Math.min(1, annoy + 0.35);
        strike = Math.max(strike, 0.45);
      }
      if (compactMode) {
        pokeTimer = 0.45;
        pokeSide = side || 1;
        emitCatSfx("meow");
        return;
      }
      pokeTimer = 0.5;
      pokeSide = side || (Math.random() < 0.5 ? -1 : 1);

      if (part === "tail") {
        triggerAction("tailpoke", now);
        return;
      }
      if (part === "ear") {
        triggerAction("earflick", now);
        return;
      }
      // 随机且不连续重复的点击反应池
      const candidates = CLICK_REACTION_POOL.filter((r) => r !== lastClickReaction);
      const picked = candidates[Math.floor(Math.random() * candidates.length)] || "body_smile";
      lastClickReaction = picked;
      const actMap = {
        surprise_body: "surprised",
        body_tilt: "tilt",
        body_smile: "smile",
        body_meowc: "meowc",
        cat_bonk: "bonk",
      };
      triggerAction(actMap[picked] || "smile", now);
    },

    hitTest(x, y) {
      const lx = x / (scale || 1);
      const ly = y / (scale || 1);
      if (compactMode) {
        const d = Math.hypot((lx - XIAOHEI_GEOMETRY.cx) / 56, (ly - XIAOHEI_GEOMETRY.ballCy) / 48);
        return d <= 1.25 ? { part: "head", side: lx < XIAOHEI_GEOMETRY.cx ? -1 : 1 } : null;
      }
      const g = XIAOHEI_GEOMETRY;
      const headOffsetY = showKeyboardCached ? -86 : 0;
      const side = lx < g.cx ? -1 : 1;
      const inHead = Math.hypot((lx - g.cx) / (g.headRx * 1.08), (ly - (g.headCy + headOffsetY)) / (g.headRy * 1.15)) <= 1;
      if (inHead) {
        if (ly < g.headCy + headOffsetY - g.headRy * 0.52 && Math.abs(lx - g.cx) > 36) {
          return { part: "ear", side };
        }
        return { part: "head", side };
      }
      if (showKeyboardCached && lx >= g.cx - 210 && lx <= g.cx + 210 && ly >= 398 && ly <= 516) {
        return { part: "desk", side };
      }
      if (lx >= g.cx - 92 && lx <= g.cx + 92 && ly >= g.bodyTopY + headOffsetY && ly <= g.footY + 12) {
        return { part: "body", side };
      }
      return null;
    },

    headPoint() {
      const headY = compactMode ? XIAOHEI_GEOMETRY.ballCy - 52 : (showKeyboardCached ? 122 : 206);
      return { x: XIAOHEI_GEOMETRY.cx * scale, y: headY * scale };
    },

    visiblePetBounds() {
      return {
        left: cachedBounds.left * scale,
        top: cachedBounds.top * scale,
        right: cachedBounds.right * scale,
        bottom: cachedBounds.bottom * scale,
      };
    },

    visibleHeadBounds() {
      const top = compactMode ? XIAOHEI_GEOMETRY.ballCy - 56 : (showKeyboardCached ? 112 : 202);
      const bottom = compactMode ? XIAOHEI_GEOMETRY.ballCy + 42 : top + 195;
      return {
        left: (XIAOHEI_GEOMETRY.cx - 118) * scale,
        top: top * scale,
        right: (XIAOHEI_GEOMETRY.cx + 118) * scale,
        bottom: bottom * scale,
      };
    },

    peekFaceBounds() {
      if (!peekFaceRect) return this.visiblePetBounds();
      return {
        left: peekFaceRect.left * scale,
        top: peekFaceRect.top * scale,
        right: peekFaceRect.right * scale,
        bottom: peekFaceRect.bottom * scale,
      };
    },

    moodState() {
      return { annoy, grumpy, strike, dir: pokeSide || 1 };
    },

    isAnimating() {
      const now = performance.now();
      return (
        clipPlayer.isPlaying() ||
        stowAnimating !== null ||
        liftPhase !== null ||
        bootSwim !== null ||
        patrol !== null ||
        now - lastKeyAt < 1200 ||
        pokeTimer > 0.01 ||
        now < actionUntil ||
        handDown ||
        fxItems.length > 0 ||
        Math.abs(gazeX - targetGazeXLast) > 0.015 ||
        Math.abs(gazeY - targetGazeYLast) > 0.015
      );
    },

    frame(state = {}) {
      if (disposed) return false;
      if (canvas.clientWidth > 0 && canvas.clientHeight > 0 &&
          (Math.round(canvas.clientWidth) !== width || Math.round(canvas.clientHeight) !== height)) {
        syncCanvasSize(canvas.clientWidth, canvas.clientHeight);
      }
      frameCount += 1;
      const now = Number.isFinite(state.now) ? state.now : performance.now();
      const dt = lastFrameAt ? clamp((now - lastFrameAt) / 1000, 0.001, 0.08) : 0.016;
      lastFrameAt = now;
      const t = Number.isFinite(state.t) ? state.t : now / 1000;
      lastDrawCtxState = { t, now };

      const showKb = state.showKeyboard !== false && !compactMode && !stowAnimating;
      showKeyboardCached = showKb;
      const poseSig = `${showKb ? 1 : 0}:${state.peekSide || ""}:${compactMode ? 1 : 0}`;
      if (lastPoseSignature && poseSig !== lastPoseSignature) {
        hitVersion += 1;
      }
      lastPoseSignature = poseSig;
      const grabbed = !!state.grabbed;
      const sleeping = (manualSleep || (state.sleep || 0) > 0.72) && !grabbed && !compactMode;
      const shield = !!state.shield;
      const thinking = !!(state.ai && (state.ai.waiting || state.ai.working));
      const peeking = !!state.peekSide;

      if (currentAction && currentAction !== "sleep" && now >= actionUntil) {
        currentAction = null;
        if (clipPlayer.isPlaying("body_wind")) clipPlayer.stop();
      }
      if (state.moodDebug === "grumpy") grumpy = 0.85;
      else grumpy = Math.max(0, grumpy - dt * 1.4);
      annoy = Math.max(0, annoy - dt * 0.9);
      strike = Math.max(0, strike - dt * 1.6);

      // 定期回收闲置超过 18 秒的非核心大动作图集（最多保留最近 2 张），零画质损失显著压低显存与内存
      if (now - lastEvictAt > 4000) {
        lastEvictAt = now;
        pack.evictIdle({ maxDynamic: 2, idleMs: 18000, now });
      }

      // 首次加载完成且启用出场动画时自动播划水 360° 前空翻出场；若首次安装正在后台同步高清包，超 1.4s 则平滑坐稳不打断后续输入
      if (pendingBootEntrance && pack.ready && !pack.unavailable && !compactMode && !grabbed && !sleeping) {
        if (!bootReadySince) bootReadySince = now;
        const bsImg = pack.requestImage("anim/boot_swim.png");
        if (bsImg) {
          pendingBootEntrance = false;
          bootSwim = { phase: "glide", t: 0, cell: 0, accMs: 0, fromDir: 1 };
          currentAction = "entrance";
          actionUntil = now + 3800;
        } else if (now - bootReadySince > 1400) {
          pendingBootEntrance = false;
        }
      }

      // 拎绳拖拽状态机步进（grabbed 缠绳 → 悬空晃荡 + 青色布绳 → 轻放 lift_D / 甩飞 lift_S4→lift_L 缓冲落地）
      if (grabbed && !wasGrabbed && !compactMode) {
        bootSwim = null;
        patrol = null;
        clipPlayer.stop();
        liftPhase = "wrap";
        liftSeg = "W";
        liftCell = 0;
        liftAccMs = 0;
        liftPendulum = 0;
        liftPendulumVel = 0;
        lastDragVx = 0;
        emitCatSfx("meow");
      } else if (grabbed) {
        const curVx = Number(state.dragVx) || 0;
        if (Math.abs(curVx) > 20) lastDragVx = curVx;
      } else if (!grabbed && wasGrabbed) {
        if (liftPhase === "wrap" || liftPhase === "swing") {
          const flung = Math.abs(lastDragVx) > 220;
          liftPhase = flung ? "fling" : "drop";
          liftSeg = flung ? "S4" : "D";
          liftCell = 0;
          liftAccMs = 0;
        }
      }
      wasGrabbed = grabbed;

      if (liftPhase && pack.ready && pack.anim) {
        const sh = pack.anim.sheets?.[`lift_${liftSeg}`];
        if (sh) {
          liftAccMs += dt * 1000 * (liftPhase === "wrap" ? 1.8 : 1.0);
          const msArr = sh.ms || [];
          let guard = 0;
          while (guard++ < 8) {
            const dur = Math.max(24, msArr[liftCell] || 65);
            if (liftAccMs < dur) break;
            liftAccMs -= dur;
            if (liftCell + 1 < sh.n) {
              liftCell += 1;
            } else if (liftPhase === "wrap") {
              liftPhase = "swing";
              liftSeg = "S1";
              liftCell = 0;
              break;
            } else if (liftPhase === "swing") {
              liftSeg = liftSeg === "S1" ? "S2" : liftSeg === "S2" ? "S3" : "S2";
              liftCell = 0;
              break;
            } else if (liftPhase === "fling") {
              liftPhase = "land";
              liftSeg = "L";
              liftCell = 0;
              break;
            } else {
              liftPhase = null;
              break;
            }
          }
        }
        // 绳索钟摆物理：拖拽水平速度激发软摆动
        const dragImpulse = clamp((Number(state.dragVx) || 0) * -0.00045, -0.34, 0.34);
        const targetAng = grabbed ? dragImpulse + Math.sin(t * 4.4) * 0.055 : 0;
        liftPendulumVel += ((targetAng - liftPendulum) * 58 - liftPendulumVel * 6.5) * dt;
        liftPendulum = clamp(liftPendulum + liftPendulumVel * dt, -0.36, 0.36);
      }

      // 舞台散步 / 奔跑（walk / run）步进与平滑折返
      if (patrol) {
        patrol.t += dt;
        const speed = patrol.kind === "run" ? 132 : 68;
        const limitX = patrol.kind === "run" ? 54 : 68;
        if (patrol.phase === "loop") {
          patrol.x += patrol.dir * speed * dt;
          if (patrol.x > limitX) {
            patrol.x = limitX;
            patrol.dir = -1;
            if (clipPlayer.active) clipPlayer.active.flipX = true;
          } else if (patrol.x < -limitX) {
            patrol.x = -limitX;
            patrol.dir = 1;
            if (clipPlayer.active) clipPlayer.active.flipX = false;
          }
          if (patrol.t >= patrol.maxT && Math.abs(patrol.x) < 16) {
            patrol.phase = "stop";
            patrol.x = 0;
            const stopClip = patrol.kind === "run" ? "run_stop" : "walk_stop";
            playNamedClip(stopClip, {
              flipX: patrol.dir < 0,
              onDone: () => {
                patrol = null;
                if (currentAction === "walk" || currentAction === "run") currentAction = null;
              },
            });
          } else if (patrol.t >= patrol.maxT + 1.4) {
            patrol.x = lerp(patrol.x, 0, dt * 8);
            if (Math.abs(patrol.x) < 3) {
              patrol.phase = "stop";
              patrol.x = 0;
              playNamedClip(patrol.kind === "run" ? "run_stop" : "walk_stop", {
                onDone: () => {
                  patrol = null;
                  if (currentAction === "walk" || currentAction === "run") currentAction = null;
                },
              });
            }
          }
        }
      }

      // 自主闲时小动作（静坐 16~28 秒无打字拖拽时，随机抖左耳/右耳、探头偷看、回头张望、背身看风景或犯懒伸懒腰）
      const calmIdle =
        pack.ready &&
        !compactMode &&
        !handMode &&
        !grabbed &&
        !liftPhase &&
        !bootSwim &&
        !patrol &&
        !sleeping &&
        !clipPlayer.isPlaying() &&
        now - lastKeyAt > 8000 &&
        (state.sleep || 0) < 0.25;
      if (calmIdle) {
        idleBitAge += dt;
        if (idleBitAge >= nextIdleBitAt) {
          idleBitAge = 0;
          nextIdleBitAt = 16 + Math.random() * 14;
          const pool = ["earflickL", "earflick", "lookback", "peek_pose", "back", "bored"];
          const pick = pool[Math.floor(Math.random() * pool.length)];
          triggerAction(pick, now);
        }
      } else if (now - lastKeyAt < 1000 || grabbed) {
        idleBitAge = 0;
      }

      // 划水出场动画步进（0..3 滑水入场 → 4..47 360° 前空翻落地坐稳）
      if (bootSwim && pack.ready && pack.anim) {
        const bsSh = pack.anim.sheets?.boot_swim;
        if (!bsSh) {
          bootSwim = null;
        } else {
          bootSwim.t += dt;
          if (bootSwim.phase === "glide") {
            bootSwim.accMs += dt * 1000;
            while (bootSwim.accMs >= 85) {
              bootSwim.accMs -= 85;
              bootSwim.cell = (bootSwim.cell + 1) % 4;
            }
            if (bootSwim.t >= 0.72) {
              bootSwim.phase = "flip";
              bootSwim.t = 0;
              bootSwim.cell = 4;
              bootSwim.accMs = 0;
            }
          } else {
            bootSwim.accMs += dt * 1000;
            const msArr = bsSh.ms || [];
            let guard = 0;
            while (bootSwim.cell < bsSh.n && guard++ < 8) {
              const dur = Math.max(24, msArr[bootSwim.cell] || 48);
              if (bootSwim.accMs < dur) break;
              bootSwim.accMs -= dur;
              bootSwim.cell += 1;
            }
            if (bootSwim.cell >= bsSh.n) {
              bootSwim = null;
              if (currentAction === "entrance") currentAction = null;
            }
          }
        }
      }

      // 推进时间轴动画
      const clipFrame = clipPlayer.step(dt);

      // 自然眨眼
      if (blinkHold > 0) {
        blinkHold = Math.max(0, blinkHold - dt);
      } else {
        nextBlinkAt -= dt;
        if (nextBlinkAt <= 0) {
          blinkHold = 0.13;
          nextBlinkAt = 2.6 + Math.random() * 3.4;
        }
      }
      const isBlinking = blinkHold > 0 || (state.close || 0) > 0.5;

      // 指针追视：优先使用相对宠物窗口的实时光标向量 state.pointer（跨屏全局精准指向鼠标），
      // 仅在无本地坐标（如 OBS 独立源）时回退至 screenPtr
      const catScale = 0.98;
      const baseDrawY = showKb ? XIAOHEI_GEOMETRY.footY - 94 : XIAOHEI_GEOMETRY.footY;
      const eyeCenterY = compactMode ? XIAOHEI_GEOMETRY.ballCy : (baseDrawY - 190 * catScale);
      let targetGazeX = 0;
      let targetGazeY = 0;
      if (state.pointer && Number.isFinite(state.pointer.x) && Number.isFinite(state.pointer.y)) {
        const dxScreen = state.pointer.x - XIAOHEI_GEOMETRY.cx * (scale || 1);
        const dyScreen = state.pointer.y - eyeCenterY * (scale || 1);
        targetGazeX = clamp(dxScreen / 260, -1, 1);
        targetGazeY = clamp(dyScreen / 210, -1, 1);
      } else if (state.screenPtr && Number.isFinite(state.screenPtr.x)) {
        targetGazeX = clamp(state.screenPtr.x, -1, 1);
        targetGazeY = clamp(state.screenPtr.y, -1, 1);
      }
      targetGazeXLast = targetGazeX;
      targetGazeYLast = targetGazeY;
      gazeX = lerp(gazeX, targetGazeX, dt * 14);
      gazeY = lerp(gazeY, targetGazeY, dt * 14);

      // 撸猫手充能
      if (handMode && handDown) {
        handSquish = Math.min(1, handSquish + dt * 0.95);
        handRubSpeed = Math.max(0, handRubSpeed - dt * 1.6);
      } else {
        handSquish = Math.max(0, handSquish - dt * 4.5);
        handRub = Math.max(0, handRub - dt * 2.4);
      }

      // 敲键帧推进
      kbdBounce = Math.max(0, kbdBounce - dt * 8);
      pawLeft = Math.max(0, pawLeft - dt * 6);
      pawRight = Math.max(0, pawRight - dt * 6);
      pokeTimer = Math.max(0, pokeTimer - dt);

      const typingActive = showKb && !sleeping && !grabbed && (heldKeys.size > 0 || now - lastKeyAt < 280 || typeQueueSteps > 0);
      if (typingActive && typeQueueSteps > 0) {
        typeStepMs += dt * 1000;
        const stepDur = typeQueueSteps > 6 ? 26 : 36;
        while (typeStepMs >= stepDur && typeQueueSteps > 0) {
          typeStepMs -= stepDur;
          typeCell = (typeCell + 1) % 12;
          typeQueueSteps -= 1;
        }
      } else if (!typingActive) {
        typeCell = 18; // 停手后立刻收爪落回休息姿态，不尴尬悬爪定格
        typeQueueSteps = 0;
        typeStepMs = 0;
      }

      // 助威小黑球物理（沿键盘左右半区自然滑步与蹦跳）
      for (const h of miniHeixiu) {
        h.u = lerp(h.u, h.targetU, dt * 8);
        if (h.jump > 0 || h.y < 0) {
          h.vy += 940 * dt;
          h.y += h.vy * dt;
          if (h.y >= 0) {
            h.y = 0;
            h.vy = 0;
            h.jump = 0;
          }
        }
      }

      // 飘落特效粒子
      for (let i = fxItems.length - 1; i >= 0; i--) {
        const it = fxItems[i];
        it.x += it.vx * dt;
        it.y += it.vy * dt;
        it.rot += dt * 2.4;
        it.life -= dt;
        if (it.life <= 0) fxItems.splice(i, 1);
      }

      // ── 正式绘制 ──
      ctx.clearRect(0, 0, BASE_W, BASE_H);

      const cx =
        XIAOHEI_GEOMETRY.cx +
        (patrol ? patrol.x : 0) +
        (state.sway || 0) * 14 +
        (peeking ? (state.peekSide === "left" ? -120 : 120) : 0);
      const breath = Math.sin(t * (sleeping ? 1.8 : 3.2));
      const hopY = -(state.hop || 0) * 16;
      const footY = XIAOHEI_GEOMETRY.footY + hopY;
      const tilt = (state.sway || 0) * 0.04 + (pokeTimer > 0 ? Math.sin(pokeTimer * 24) * 0.07 * pokeSide : 0);
      const sqX = 1 + breath * 0.012 + handSquish * 0.16;
      const sqY = 1 - breath * 0.014 - handSquish * 0.14;

      let drewSprite = false;

      if (pack.ready && !pack.unavailable) {
        // 1. 收成球 / 展开变形逐帧动画（stow.json）
        if (clipFrame?.file) {
          const img = pack.requestImage(clipFrame.file);
          if (img) {
            const [cw, ch] = clipFrame.canvas || [336, 477];
            const [ax, ay] = clipFrame.anchor || [187, 453];
            ctx.save();
            ctx.translate(cx, footY);
            ctx.scale(catScale, catScale);
            ctx.drawImage(img, -ax, -ay, cw, ch);
            ctx.restore();
            drewSprite = true;
          }
        }
        // 2. 已收成小黑球态
        else if (compactMode) {
          drawMiniHeixiu(ctx, cx, XIAOHEI_GEOMETRY.ballCy + hopY, 44, {
            gazeX,
            gazeY,
            blinking: isBlinking,
            happy: !!state.petting,
            squashX: sqX,
            squashY: sqY,
            rot: tilt,
          });
          drewSprite = true;
        }
        // 3. 撸猫手模式（真实 pethand / pethand_squish / pethand_hover 图集）
        else if (handMode && (handDown || handHover)) {
          if (handDown && handSquish > 0.12) {
            const sh = pack.anim?.sheets?.pethand_squish;
            const img = sh ? pack.requestImage(sh.file) : null;
            if (img && sh) {
              const cell = Math.min(sh.n - 1, Math.floor(handSquish * sh.n));
              drewSprite = drawSpriteSheetCell(ctx, img, sh, cell, cx, footY, catScale);
              // 充能弹小黑球薄荷绿环
              if (handSquish > 0.25) {
                ctx.save();
                ctx.strokeStyle = handSquish >= 0.82 ? "#7ce89a" : "rgba(162,220,155,0.85)";
                ctx.lineWidth = 4.5;
                ctx.beginPath();
                ctx.arc(cx, footY - 190, 96, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * handSquish);
                ctx.stroke();
                ctx.restore();
              }
            }
          }
          if (!drewSprite && handDown) {
            const sh = pack.anim?.sheets?.pethand;
            const img = sh ? pack.requestImage(sh.file) : null;
            if (img && sh) {
              const cell = Math.floor((t * 24) % sh.n);
              drewSprite = drawSpriteSheetCell(ctx, img, sh, cell, cx, footY, catScale);
            }
          }
          if (!drewSprite) {
            const baseRig = pack.rig?.cat_sit;
            const sitImg = pack.requestImage(isBlinking ? "cat_sit_shut.png" : "cat_sit_blank.png") || pack.requestImage("cat_sit.png");
            if (sitImg && baseRig) {
              drewSprite = drawRigPose(ctx, sitImg, baseRig, cx, footY, catScale, {
                gazeX,
                gazeY,
                drawPupils: !isBlinking && (sitImg._isBlank ?? sitImg.src.includes("cat_sit_blank")),
                squashX: sqX,
                squashY: sqY,
              });
            }
            const hoverSh = pack.anim?.sheets?.pethand_hover;
            const hoverImg = hoverSh ? pack.requestImage(hoverSh.file) : null;
            if (hoverImg && hoverSh) {
              const hoverY = footY + Math.sin(t * 5) * 6;
              drawSpriteSheetCell(ctx, hoverImg, hoverSh, 0, cx, hoverY, catScale);
            }
          }
        }
        // 4. 拎绳拖拽态（原版青色布绳 + lift_W 缠绳 / lift_S2・S3 悬空晃荡 / lift_D 落地解绳；高清包未就绪时无缝回退内置 lift_S3）
        else if (grabbed || liftPhase) {
          const rawSegKey = liftPhase ? `lift_${liftSeg}` : "lift_S2";
          let liftSh = pack.anim?.sheets?.[rawSegKey];
          let liftImg = liftSh ? pack.requestImage(liftSh.file) : null;
          if (!liftImg && rawSegKey === "lift_S2" && pack.anim?.sheets?.lift_S3) {
            liftSh = pack.anim.sheets.lift_S3;
            liftImg = pack.requestImage(liftSh.file);
          }
          if (liftImg && liftSh) {
            const liftScale = catScale * 0.9;
            const shK = liftSh.k || 1;
            const hangY = 396;
            let liftAnchorY = hangY;
            if (liftPhase === "wrap") {
              const p = clamp(liftCell / Math.max(1, (liftSh.n || 8) - 1), 0, 1);
              liftAnchorY = lerp(footY, hangY, p * p);
            } else if (liftPhase === "drop") {
              const p = clamp(liftCell / Math.max(1, (liftSh.n || 12) - 1), 0, 1);
              liftAnchorY = lerp(hangY, footY, 1 - Math.pow(1 - p, 2));
            } else if (liftPhase === "fling") {
              const p = clamp(liftCell / Math.max(1, (liftSh.n || 11) - 1), 0, 1);
              liftAnchorY = lerp(hangY, footY - 36, p * p);
            } else if (liftPhase === "land") {
              const p = clamp(liftCell / Math.max(1, (liftSh.n || 14) - 1), 0, 1);
              liftAnchorY = lerp(footY - 36, footY, 1 - Math.pow(1 - p, 2));
            }
            const pinArr = Array.isArray(liftSh.pin) ? liftSh.pin[liftCell] : null;
            const pinLocal = Array.isArray(pinArr) ? pinArr : (pack.anim?.lift?.T || [3.1, -82.2]);
            const drawRope = liftPhase === "swing" || (liftPhase === "wrap" && Array.isArray(pinArr));

            if (drawRope) {
              // 按原版 tv_posture.js 参数在猫头后方绘制青色布绳（rgb(112,159,163) + 深棕描边 rgb(67,43,33)）
              const strip = pack.anim?.lift?.strip || { rgb: [112, 159, 163], outline: [67, 43, 33] };
              const cosA = Math.cos(liftPendulum);
              const sinA = Math.sin(liftPendulum);
              const rpx = pinLocal[0] * shK * liftScale;
              const rpy = pinLocal[1] * shK * liftScale;
              const pinX = cx + rpx * cosA - rpy * sinA;
              const pinY = liftAnchorY + rpx * sinA + rpy * cosA;
              const handleX = cx + clamp(liftPendulum * -95, -52, 52);
              const handleY = Math.max(12, pinY - 230);
              const midX = (pinX + handleX) * 0.5 + liftPendulum * 32;
              const midY = (pinY + handleY) * 0.5;
              const ropeW = 11.5 * liftScale;

              ctx.save();
              ctx.lineCap = "round";
              ctx.lineJoin = "round";
              const traceRope = () => {
                ctx.beginPath();
                ctx.moveTo(pinX, pinY);
                ctx.quadraticCurveTo(midX, midY, handleX, handleY);
              };
              traceRope();
              ctx.strokeStyle = `rgb(${strip.outline[0]},${strip.outline[1]},${strip.outline[2]})`;
              ctx.lineWidth = ropeW + 5.2;
              ctx.stroke();
              traceRope();
              ctx.strokeStyle = `rgb(${strip.rgb[0]},${strip.rgb[1]},${strip.rgb[2]})`;
              ctx.lineWidth = ropeW;
              ctx.stroke();
              ctx.restore();
            }

            drewSprite = drawSpriteSheetCell(ctx, liftImg, liftSh, liftCell, cx, liftAnchorY, liftScale, {
              tilt: liftPhase === "drop" ? 0 : liftPendulum,
            });
          } else {
            const rig = pack.rig?.cat_held;
            const img = pack.requestImage(isBlinking ? "cat_held_shut.png" : "cat_held_blank.png") || pack.requestImage("cat_held.png");
            if (img && rig) {
              const swayHeld = Math.sin(t * 7) * 0.08;
              drewSprite = drawRigPose(ctx, img, rig, cx, footY - 16, catScale, {
                gazeX,
                gazeY,
                drawPupils: !isBlinking && (img._isBlank ?? img.src.includes("_blank")),
                tilt: swayHeld,
              });
            }
          }
        }
        // 4b. 划游泳圈 360° 前空翻出场动画（boot_swim）
        else if (bootSwim) {
          const bsSh = pack.anim?.sheets?.boot_swim;
          const bsImg = bsSh ? pack.requestImage(bsSh.file) : null;
          if (bsImg && bsSh) {
            let drawX = cx;
            let drawY = footY;
            let flipX = false;
            if (bootSwim.phase === "glide") {
              const p = clamp(bootSwim.t / 0.72, 0, 1);
              const ease = 1 - Math.pow(1 - p, 3);
              drawX = cx + bootSwim.fromDir * (1 - ease) * 140;
              drawY = footY - (1 - ease) * 72 + Math.sin(p * Math.PI * 3) * 6;
              flipX = bootSwim.fromDir < 0;
            }
            drewSprite = drawSpriteSheetCell(ctx, bsImg, bsSh, bootSwim.cell, drawX, drawY, catScale * 0.72, {
              flipX,
            });
          }
        }
        // 5. 正在播放动作剪辑（睡觉入眠/苏醒、笑、惊讶、歪头、打哈欠、哼歌、吹风、干饭、拍尾巴、放/收小黑球）
        else if (clipFrame?.sheet && pack.anim?.sheets?.[clipFrame.sheet]) {
          const sh = pack.anim.sheets[clipFrame.sheet];
          const img = pack.requestImage(sh.file);
          if (img) {
            const isSleepClip = clipFrame.name === "sleep_in" || clipFrame.name === "wake";
            const yAdj = showKb && !isSleepClip ? footY - 94 : footY;
            drewSprite = drawSpriteSheetCell(ctx, img, sh, clipFrame.cell, cx, yAdj, catScale, {
              flipX: !!clipFrame.flipX,
            });
            if (showKb && !isSleepClip) {
              const kbdImg = pack.requestImage("kbd65.png");
              const capsImg = pack.requestImage("kbd65_caps.png");
              const kbdSpec = pack.anim?.clips?.type?.kbd;
              const kbdRect = drawKbd65(ctx, kbdImg, capsImg, pack.kbdKeys, pack.kbdKeyMap, heldKeys, cx, yAdj - 4, catScale, kbdSpec, kbdBounce * 3);
              drawCheeringMiniHeixiu(now, cx, kbdRect);
            }
          }
        }
        // 6. 深度蜷睡定格（cat_sleep / sleepchain[56]）
        else if (sleeping) {
          const sleepSh = pack.anim?.sheets?.sleepchain;
          const sleepSheetImg = sleepInPlayed && sleepSh ? pack.requestImage(sleepSh.file) : null;
          if (sleepSheetImg && sleepSh) {
            drewSprite = drawSpriteSheetCell(ctx, sleepSheetImg, sleepSh, 56, cx, footY, catScale, {
              squashX: 1 + breath * 0.012,
              squashY: 1 - breath * 0.015,
            });
          } else {
            const rig = pack.rig?.cat_sleep;
            const img = pack.requestImage("cat_sleep.png");
            if (img && rig) {
              drewSprite = drawRigPose(ctx, img, rig, cx, footY, catScale * 0.92, {
                squashX: 1 + breath * 0.014,
                squashY: 1 - breath * 0.018,
              });
            }
          }
        }
        // 7. 正在敲键态：单键用 type_keys 双层猫爪；双手同时按 >=2 键用原版 type_chord 和弦砸键 + type_tv_heads 转头看鼠标！
        else if (showKb && typingActive) {
          const kbdImg = pack.requestImage("kbd65.png");
          const capsImg = pack.requestImage("kbd65_caps.png");
          const kbdSpec = pack.anim?.clips?.type?.kbd;
          const liftY = footY - 94;
          const chordSpec = pack.anim?.clips?.type?.chord;
          const chordSh = heldKeys.size >= 2 && chordSpec ? pack.anim?.sheets?.[chordSpec.sheet] : null;
          const chordImg = chordSh ? pack.requestImage(chordSh.file) : null;
          const headsSh = pack.anim?.sheets?.type_tv_heads;
          const headsImg = headsSh && heldKeys.size >= 2 ? pack.requestImage(headsSh.file) : null;

          if (chordImg && chordSh && kbdImg && kbdSpec) {
            // ① 和弦身躯层 + 追视头部层（type_tv_heads）
            drawSpriteSheetCell(ctx, chordImg, chordSh, chordSpec.body ?? 4, cx, liftY, catScale, {
              squashX: 1 + breath * 0.012,
              squashY: 1 - breath * 0.014,
              tilt,
            });
            if (headsImg && headsSh) {
              const headCell =
                gazeY < -0.3 ? (chordSpec.look?.H ?? 1)
                : gazeX < -0.25 ? (chordSpec.look?.DL ?? 2)
                : gazeX > 0.25 ? (chordSpec.look?.DR ?? 3)
                : (chordSpec.front ?? 0);
              drawSpriteSheetCell(ctx, headsImg, headsSh, headCell, cx, liftY, catScale, {
                squashX: 1 + breath * 0.01,
                squashY: 1 - breath * 0.012,
                tilt,
              });
            }
            const kbdRect = drawKbd65(ctx, kbdImg, capsImg, pack.kbdKeys, pack.kbdKeyMap, heldKeys, cx, liftY, catScale, kbdSpec, kbdBounce * 4);
            drawCheeringMiniHeixiu(now, cx, kbdRect);
            // ② 双手前景猫爪盖在键帽上
            drawSpriteSheetCell(ctx, chordImg, chordSh, chordSpec.paws ?? 5, cx, liftY, catScale, {
              squashX: 1 + breath * 0.012,
              squashY: 1 - breath * 0.014,
              tilt,
            });
            drewSprite = true;
          } else {
            const typeSh = pack.anim?.sheets?.type_keys;
            const typeImg = typeSh ? pack.requestImage(typeSh.file) : null;
            if (typeImg && typeSh && kbdImg && kbdSpec) {
              // ① 层：猫本体在键盘后
              drawSpriteSheetCell(ctx, typeImg, typeSh, typeCell, cx, liftY, catScale, {
                squashX: 1 + breath * 0.01,
                squashY: 1 - breath * 0.012,
                tilt,
              });
              // 中层：65% 机械键盘与按下键帽高亮
              const kbdRect = drawKbd65(ctx, kbdImg, capsImg, pack.kbdKeys, pack.kbdKeyMap, heldKeys, cx, liftY, catScale, kbdSpec, kbdBounce * 3.5);
              // 助威小黑球
              drawCheeringMiniHeixiu(now, cx, kbdRect);
              // ② 层：前景猫爪严格盖在键盘和按键上方！
              const overlayCell = typeCell + (pack.anim?.clips?.type?.layer ?? 22);
              if (overlayCell < typeSh.n) {
                drawSpriteSheetCell(ctx, typeImg, typeSh, overlayCell, cx, liftY, catScale, {
                  squashX: 1 + breath * 0.01,
                  squashY: 1 - breath * 0.012,
                  tilt,
                });
              }
              drewSprite = true;
            }
          }
        }

        // 8. 默认正版坐姿：近处正脸 cat_sit_blank 动态瞳孔实时追视 + 远侧 9 向转头 (turn) + 上下抬头低头 (turnud)
        if (!drewSprite) {
          const drawY = showKb ? footY - 94 : footY;
          const absX = Math.abs(gazeX);
          const absY = Math.abs(gazeY);

          // 8a. 明显抬头或低头时使用 turnud（0..4 抬头，5..9 低头）
          if (absY > 0.44 && !state.petting) {
            const shName = isBlinking ? "turnud_shut" : "turnud";
            const sh = pack.anim?.sheets?.[shName] || pack.anim?.sheets?.turnud;
            const img = sh ? pack.requestImage(sh.file) : null;
            if (img && sh) {
              const col5 = clamp(Math.round(2 + gazeX * 2.1), 0, 4);
              const cell = gazeY < 0 ? col5 : 5 + col5;
              drewSprite = drawSpriteSheetCell(ctx, img, sh, cell, cx, drawY, catScale, {
                squashX: sqX,
                squashY: sqY,
                tilt,
              });
            }
          }

          // 8b. 左右看超出正脸区域时使用原版 9 向转头 turn.png（0=最左侧脸，4=正脸，8=最右侧脸）
          if (!drewSprite && absX > 0.28 && !state.petting) {
            const shName = isBlinking ? "turn_shut" : "turn";
            const sh = pack.anim?.sheets?.[shName] || pack.anim?.sheets?.turn;
            const img = sh ? pack.requestImage(sh.file) : null;
            if (img && sh) {
              const cell = clamp(Math.round(4 + gazeX * 4.1), 0, 8);
              if (cell !== 4) {
                drewSprite = drawSpriteSheetCell(ctx, img, sh, cell, cx, drawY, catScale, {
                  squashX: sqX,
                  squashY: sqY,
                  tilt,
                });
              }
            }
          }

          // 8c. 正脸与近距离：cat_sit_blank + 动态大黑瞳连续追视 / cat_sit_shut 眨眼 + face 表情贴层 + eyelid 犯困半眯眼皮
          if (!drewSprite) {
            const faceMap = pack.anim?.clips?.face?.map;
            const faceSh = pack.anim?.sheets?.face;
            const wantFaceKey = state.petting ? "petted" : grumpy > 0.45 ? "meh" : null;
            if (wantFaceKey && faceSh && faceMap && faceMap[wantFaceKey] != null) {
              const faceImg = pack.requestImage(faceSh.file);
              if (faceImg) {
                drewSprite = drawSpriteSheetCell(ctx, faceImg, faceSh, faceMap[wantFaceKey], cx, drawY, catScale, {
                  squashX: sqX,
                  squashY: sqY,
                  tilt,
                });
              }
            }
            if (!drewSprite) {
              const rig = pack.rig?.cat_sit;
              const useBlank = !isBlinking && !state.petting;
              const img =
                (isBlinking ? pack.requestImage("cat_sit_shut.png") : null) ||
                (useBlank ? pack.requestImage("cat_sit_blank.png") : null) ||
                pack.requestImage("cat_sit.png");
              if (img && rig) {
                drewSprite = drawRigPose(ctx, img, rig, cx, drawY, catScale, {
                  gazeX: clamp(gazeX * 1.65, -1, 1),
                  gazeY: clamp(gazeY * 1.35, -1, 1),
                  drawPupils: useBlank && (img._isBlank ?? img.src.includes("cat_sit_blank")),
                  squashX: sqX,
                  squashY: sqY,
                  tilt,
                });
                // 犯困过渡态（将睡未睡）叠加原版半眯眼皮 eyelid.png
                if ((state.sleep || 0) > 0.25 && !sleeping) {
                  const lidSh = pack.anim?.sheets?.eyelid;
                  const lidImg = lidSh ? pack.requestImage(lidSh.file) : null;
                  if (lidImg && lidSh) {
                    const lidCell = (state.sleep || 0) > 0.56 ? (pack.anim?.clips?.eyelid?.shut ?? 1) : (pack.anim?.clips?.eyelid?.half ?? 0);
                    drawSpriteSheetCell(ctx, lidImg, lidSh, lidCell, cx, drawY, catScale, {
                      squashX: sqX,
                      squashY: sqY,
                      tilt,
                    });
                  }
                }
              }
            }
          }

          if (drewSprite && showKb) {
            const kbdImg = pack.requestImage("kbd65.png");
            const capsImg = pack.requestImage("kbd65_caps.png");
            const kbdSpec = pack.anim?.clips?.type?.kbd;
            const kbdRect = drawKbd65(ctx, kbdImg, capsImg, pack.kbdKeys, pack.kbdKeyMap, heldKeys, cx, drawY - 4, catScale, kbdSpec, kbdBounce * 3);
            drawCheeringMiniHeixiu(now, cx, kbdRect);
          }
        }
      }

      // 回退：若图集仍在异步解码中或处于无头 Node 测试环境，绘制同比例矢量猫
      if (!drewSprite) {
        if (compactMode) {
          drawMiniHeixiu(ctx, cx, XIAOHEI_GEOMETRY.ballCy + hopY, 44, {
            gazeX, gazeY, blinking: isBlinking, happy: !!state.petting, squashX: sqX, squashY: sqY, rot: tilt,
          });
        } else {
          drawVectorFallbackCat(XIAOHEI_GEOMETRY, {
            cx,
            footY,
            breath,
            tilt,
            sqX,
            sqY,
            sleeping,
            blinking: isBlinking,
            shield,
            thinking,
            happy: !!state.petting || currentAction === "smile" || currentAction === "hum",
            surprised: currentAction === "surprised",
            eating: currentAction === "eat",
            kbVisible: showKb,
          });
        }
      }

      // 满头问号泡泡（qbubble.png）：惊讶 / 歪头 / AI 等待确认时环绕猫头逐个弹出
      const showQ =
        pack.ready &&
        !compactMode &&
        !sleeping &&
        (currentAction === "surprised" || currentAction === "tilt" || !!state.ai?.waiting);
      if (showQ) {
        if (!qbubbleStartedAt) qbubbleStartedAt = now;
        const qbSpec = pack.anim?.clips?.qbubble;
        const qbSh = pack.anim?.sheets?.qbubble;
        const qbImg = qbSh ? pack.requestImage(qbSh.file) : null;
        if (qbImg && qbSh && Array.isArray(qbSpec?.items)) {
          const elSec = (now - qbubbleStartedAt) / 1000;
          const headBaseY = (showKb ? footY - 94 : footY) - 245 * catScale;
          for (const it of qbSpec.items) {
            const age = elSec - (qbSpec.start || 0.1) - (it.at || 0);
            if (age <= 0) continue;
            const pop = clamp(age / (qbSpec.pop || 0.16), 0, 1);
            const s = (0.45 + 0.55 * (1 - Math.pow(1 - pop, 3))) * 0.44 * catScale;
            const bob = Math.sin(t * 4.2 + it.i * 1.1) * 4;
            const qx = cx + (it.x - 120) * 0.48 * catScale;
            const qy = headBaseY + (it.y + 40) * 0.42 * catScale + bob;
            ctx.save();
            ctx.globalAlpha = pop;
            drawSpriteSheetCell(ctx, qbImg, qbSh, it.i, qx, qy, s);
            ctx.restore();
          }
        }
      } else {
        qbubbleStartedAt = 0;
      }

      const headTopY = compactMode ? XIAOHEI_GEOMETRY.ballCy - 52 : (showKb ? 124 : 210);
      drawOverlayDecor(t, now, cx, headTopY, sleeping, thinking, shield);

      // 更新命中与可见边界
      if (compactMode) {
        cachedBounds = { left: cx - 64, top: XIAOHEI_GEOMETRY.ballCy - 60, right: cx + 64, bottom: XIAOHEI_GEOMETRY.ballCy + 48 };
      } else if (showKb) {
        cachedBounds = { left: cx - 210, top: 112, right: cx + 210, bottom: 514 };
      } else {
        cachedBounds = { left: cx - 140, top: 204, right: cx + 140, bottom: 512 };
      }
      peekFaceRect = { left: cachedBounds.left + 20, top: cachedBounds.top, right: cachedBounds.right - 20, bottom: cachedBounds.top + 220 };

      const since = Number.isFinite(state.checkTapSince) ? state.checkTapSince : Infinity;
      return lastKeyAt >= since;
    },

    stats() {
      return {
        renderer: pack.ready ? "sprite2d" : "canvas2d-rig",
        frames: frameCount,
        id: "xiaohei2d",
        renderType: "2d",
        compactMode,
        handMode,
        spriteReady: pack.ready,
        heldKeys: heldKeys.size,
      };
    },

    dispose() {
      disposed = true;
      heldKeys.clear();
      clipPlayer.stop();
      pack.dispose();
    },
  };
}

export const createXiaohei2DLive = createXiaoheiLive;
