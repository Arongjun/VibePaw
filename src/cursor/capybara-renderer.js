// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import {
  renderStickerFrame,
  drawThemedArrow,
  drawThemedPointingHand,
  drawThemedIBeam,
  drawThemedCrosshair,
  drawThemedProhibition,
  drawThemedDoubleArrow,
  drawThemedMoveArrows,
  drawThemedUpArrow,
  drawThemedPen,
  drawThemedSpinRing,
  drawThemedBadge,
} from "./cursor-kit.js";

/**
 * 2D sticker-style animated cursor renderer for 水豚噜噜 (Capybara Lulu) — 17 states.
 *
 * Character-faithful V4 design (matched to pixel measurements of original 水豚噜噜 refs):
 * - Strictly convex pear-dome head (#FFEB5E) with zero cheek pinch, elongated blunt-tip cupped ears
 *   reaching ±0.27H, snug crown tangerine (#FF9212) with short green stem, high 1.15:1 eyes with
 *   circular cobalt iris + black pupil, 25% outer white crescent & unified 1:30 catchlight, and
 *   92%-width airbrushed orange snout (#FCA40C -> #FA9111).
 * - Authentic chubby torso + arm width (~0.615H matching head width), soft golden chin/armpit
 *   shading instead of harsh internal black strokes, raised-waist boxy terracotta shorts (f=0.77..0.935),
 *   flat horizontal crotch (f=0.885), and short wide flat-bottomed yellow feet (0.065H).
 * - Natural crouching/cuddling/leaning poses against transformed Mint-Citrus cursor shapes (zero stiff
 *   horizontal "zombie" arm protruding into empty air; Photo-C 4-digit spread hands & wavy mouth on
 *   08 unavailable; Image-2 V-arm high cheer + single-leg kick + curved upper-tooth laugh on 14 alternate).
 * - Virtual coordinate space: 128 × 128, seamless 8-frame loop (f = 0..7).
 */

const PAL = {
  ink: "#5C3114",
  softInk: "#8F4A18",
  white: "#FFFFFF",
  fur: "#FFE266",
  furHi: "#FFF39A",
  furShade: "#EAA838",
  armpitShade: "#DC9A28",
  earInner: "#E3AD1E",
  snoutCore: "#FF970A",
  snoutMid: "#FFA924",
  tangerine: "#FFA216",
  tangerineHi: "#FFC954",
  leaf: "#69B342",
  leafDark: "#4B8B2B",
  shorts: "#F2843C",
  shortsShade: "#C9601C",
  iris: "#2668DC",
  irisLight: "#569BF5",
  pupil: "#10141D",
  mouth: "#381B10",
  tongue: "#B85346",
  tooth: "#FAFBFD",
  cursorTop: "#E8FDE4",
  cursorMid: "#B6F2B2",
  cursorBot: "#85DF82",
  coral: "#FF847A",
  pinkTick: "#FF7B9C",
  goldTick: "#FFB71B",
  laptopShell: "#EBF4EC",
  laptopShade: "#C5DCC9",
};

const CAPY_CURSOR_THEME = {
  style: "citrus",
  charm: "tangerine",
  ink: PAL.ink,
  white: PAL.white,
  top: "#F2FFF0",
  mid: PAL.cursorMid,
  bot: "#74D872",
  accent: PAL.tangerine,
  accentHi: PAL.tangerineHi,
  coral: PAL.coral,
  sparkle: PAL.fur,
};

const INK_W = 2.8;

function setInk(ctx, w = INK_W, color = PAL.ink) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
}

function drawTicks(ctx, x, y, rot = 0.2, color = PAL.goldTick, scale = 1.0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(scale, scale);
  const rays = [
    [-6, -2, -10, -10],
    [0, -4, 0, -13],
    [6, -2, 10, -10],
  ];
  ctx.lineCap = "round";
  for (const [x1, y1, x2, y2] of rays) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.7;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawFourPointStar(ctx, x, y, r, rot = 0, fill = PAL.fur) {
  if (r <= 0.4) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.35);
    ctx.quadraticCurveTo(r * 0.18, -r * 0.18, r * 1.15, 0);
    ctx.quadraticCurveTo(r * 0.18, r * 0.18, 0, r * 1.35);
    ctx.quadraticCurveTo(-r * 0.18, r * 0.18, -r * 1.15, 0);
    ctx.quadraticCurveTo(-r * 0.18, -r * 0.18, 0, -r * 1.35);
    ctx.closePath();
  };
  ctx.fillStyle = fill;
  trace();
  ctx.fill();
  setInk(ctx, 2.2);
  trace();
  ctx.stroke();
  ctx.restore();
}

function drawMiniHeart(ctx, x, y, r, alpha = 0.94, fill = PAL.pinkTick) {
  if (r <= 0.3 || alpha <= 0.02) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  const s = r / 5.2;
  ctx.scale(s, s);
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(0, 4.6);
    ctx.bezierCurveTo(-7.2, 0.5, -7.2, -5.0, -2.9, -5.4);
    ctx.bezierCurveTo(-0.9, -5.6, 0, -3.4, 0, -2.4);
    ctx.bezierCurveTo(0, -3.4, 0.9, -5.6, 2.9, -5.4);
    ctx.bezierCurveTo(7.2, -5.0, 7.2, 0.5, 0, 4.6);
    ctx.closePath();
  };
  ctx.fillStyle = fill;
  trace();
  ctx.fill();
  setInk(ctx, 1.9 / Math.max(0.5, s));
  trace();
  ctx.stroke();
  ctx.restore();
}

function drawCitrusBlossom(ctx, cx, cy, r, rot = 0) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);

  const petals = 8;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < petals; i++) {
      const a = (i / petals) * Math.PI * 2;
      const px = Math.cos(a) * r * 0.68;
      const py = Math.sin(a) * r * 0.68;
      ctx.beginPath();
      ctx.ellipse(px, py, r * 0.36, r * 0.28, a, 0, Math.PI * 2);
      if (pass === 0) {
        setInk(ctx, 2.6);
        ctx.stroke();
      } else {
        ctx.fillStyle = i % 2 === 0 ? PAL.cursorTop : PAL.cursorMid;
        ctx.fill();
      }
    }
  }
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.38, 0, Math.PI * 2);
  ctx.fillStyle = PAL.tangerine;
  ctx.fill();
  setInk(ctx, 2.2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-r * 0.10, -r * 0.10, r * 0.11, 0, Math.PI * 2);
  ctx.fillStyle = PAL.tangerineHi;
  ctx.fill();
  ctx.restore();
}

function drawMiniLaptop(ctx, cx, cy, f = 0) {
  ctx.save();
  ctx.translate(cx, cy);
  const pulse = Math.sin((f / 8) * Math.PI * 2);

  ctx.beginPath();
  ctx.roundRect(-14, 3, 29, 6, 2.2);
  ctx.fillStyle = PAL.laptopShade;
  ctx.fill();
  setInk(ctx, 2.2);
  ctx.stroke();

  ctx.save();
  ctx.translate(-2, 3);
  ctx.rotate(-0.14 + pulse * 0.04);
  ctx.beginPath();
  ctx.roundRect(-11, -17, 23, 17, 3);
  ctx.fillStyle = PAL.laptopShell;
  ctx.fill();
  setInk(ctx, 2.4);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0.5, -8.5, 3.5 + pulse * 0.45, 0, Math.PI * 2);
  ctx.fillStyle = PAL.tangerine;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0.5, -12.0);
  ctx.lineTo(1.8, -14.2);
  ctx.strokeStyle = PAL.leafDark;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

/* ==================== V4 实测像素比例水豚噜噜角色渲染器 ==================== */

function tracePearHead(ctx) {
  // Ref 1 实测全凸梨形豚头：上颅平滑收窄（眼睛紧靠外眼缘斜坡），下颊丰盈展开 (W/H=0.617H)，零内凹
  ctx.beginPath();
  ctx.moveTo(0, -27.4);
  ctx.bezierCurveTo(10.8, -27.4, 21.6, -16.8, 22.2, -7.2);
  ctx.bezierCurveTo(22.4, 1.4, 14.2, 4.6, 0, 4.6);
  ctx.bezierCurveTo(-14.2, 4.6, -22.4, 1.4, -22.2, -7.2);
  ctx.bezierCurveTo(-21.6, -16.8, -10.8, -27.4, 0, -27.4);
  ctx.closePath();
}

function traceEarPath(ctx, side, kick = 0) {
  // Ref 1~4 统一斜展圆润钝头小拇指耳（绝不尖缩）
  ctx.save();
  ctx.translate(side * 13.8, -22.0);
  ctx.rotate(side * (0.65 + kick));
  ctx.beginPath();
  ctx.moveTo(0, -5.6);
  ctx.bezierCurveTo(2.75, -5.6, 3.6, -1.6, 3.5, 3.0);
  ctx.quadraticCurveTo(3.5, 5.4, 0, 5.4);
  ctx.quadraticCurveTo(-3.5, 5.4, -3.5, 3.0);
  ctx.bezierCurveTo(-3.6, -1.6, -2.75, -5.6, 0, -5.6);
  ctx.closePath();
  ctx.restore();
}

function drawEarInnerCup(ctx, side, kick = 0) {
  ctx.save();
  ctx.translate(side * 13.9, -22.0);
  ctx.rotate(side * (0.65 + kick));
  ctx.beginPath();
  ctx.ellipse(0, 0.2, 1.0, 3.2, 0, 0, Math.PI * 2);
  ctx.fillStyle = PAL.earInner;
  ctx.fill();
  ctx.restore();
}

function traceLuluBody(ctx, legMode = "stand", legKick = 0) {
  // Ref 1 实测比例：厚实上胸 (0.48H) + 柔圆平角短裤 + 平滑倒 U 裤裆 + 微收锥形胖乎小黄脚
  ctx.beginPath();
  ctx.moveTo(-16.2, -0.5);
  ctx.bezierCurveTo(-17.4, 7.5, -18.2, 15.0, -18.4, 21.0);
  if (legMode === "cheer") {
    // 左腿俏皮向外上踢起（对齐图二欢呼，支持动态踢脚幅度）
    const kx = legKick * 1.4;
    const ky = legKick * 2.4;
    ctx.quadraticCurveTo(-19.6, 27.6, -18.2 - kx * 0.5, 32.5 - ky * 0.6);
    ctx.lineTo(-19.5 - kx, 35.6 - ky);
    ctx.quadraticCurveTo(-18.8 - kx, 38.2 - ky, -14.8 - kx * 0.7, 37.8 - ky);
    ctx.quadraticCurveTo(-10.8 - kx * 0.4, 37.4 - ky * 0.8, -10.2 - kx * 0.3, 34.4 - ky * 0.6);
    ctx.lineTo(-9.0 - kx * 0.2, 31.8 - ky * 0.4);
    ctx.quadraticCurveTo(-6.2, 30.2, -4.4, 29.5);
    ctx.quadraticCurveTo(0, 28.2, 3.8, 29.8);
    // 右支撑短腿
    ctx.quadraticCurveTo(4.2, 31.6, 4.8, 32.8);
    ctx.lineTo(5.4, 36.4);
    ctx.quadraticCurveTo(5.6, 38.0, 9.4, 38.0);
    ctx.quadraticCurveTo(13.4, 38.0, 13.7, 36.4);
    ctx.lineTo(14.3, 33.2);
    ctx.quadraticCurveTo(15.6, 33.1, 16.6, 32.5);
    ctx.bezierCurveTo(18.2, 30.8, 18.6, 26.8, 18.4, 21.0);
  } else {
    // 柔圆弧线拳击短裤裤脚 + 平滑倒 U 裆部弧线 + 微微收窄的可爱小黄脚
    ctx.bezierCurveTo(-18.6, 26.8, -18.2, 30.8, -16.6, 32.5);
    ctx.quadraticCurveTo(-15.4, 33.2, -14.0, 33.2);
    ctx.lineTo(-13.3, 36.4);
    ctx.quadraticCurveTo(-13.0, 38.0, -9.4, 38.0);
    ctx.quadraticCurveTo(-5.8, 38.0, -5.6, 36.4);
    ctx.lineTo(-5.0, 33.2);
    ctx.quadraticCurveTo(-4.4, 33.0, -4.0, 32.2);
    ctx.quadraticCurveTo(0, 25.0, 4.0, 32.2);
    ctx.quadraticCurveTo(4.4, 33.0, 5.0, 33.2);
    ctx.lineTo(5.6, 36.4);
    ctx.quadraticCurveTo(5.8, 38.0, 9.4, 38.0);
    ctx.quadraticCurveTo(13.0, 38.0, 13.3, 36.4);
    ctx.lineTo(14.0, 33.2);
    ctx.quadraticCurveTo(15.4, 33.2, 16.6, 32.5);
    ctx.bezierCurveTo(18.2, 30.8, 18.6, 26.8, 18.4, 21.0);
  }
  ctx.bezierCurveTo(18.2, 15.0, 17.4, 7.5, 16.2, -0.5);
  ctx.closePath();
}

function traceArmLimb(ctx, side, mode = "rest") {
  const s = side === "L" ? -1 : 1;
  ctx.beginPath();
  if (mode === "cheer") {
    // 高举过头大 V 字粗壮欢呼手臂 + 圆润收握小拳头与内收拇指（对齐图二）
    ctx.moveTo(s * 14.8, 8.2);
    ctx.bezierCurveTo(s * 22.8, 2.8, s * 29.4, -7.8, s * 29.6, -15.4);
    ctx.bezierCurveTo(s * 30.8, -18.2, s * 29.2, -21.8, s * 25.4, -21.8);
    ctx.bezierCurveTo(s * 22.0, -21.8, s * 20.4, -19.2, s * 20.6, -16.2);
    ctx.quadraticCurveTo(s * 19.8, -14.8, s * 21.2, -13.8);
    ctx.bezierCurveTo(s * 18.8, -8.8, s * 15.0, -3.2, s * 11.4, 3.0);
    ctx.closePath();
  } else if (mode === "wave") {
    // 元气打招呼抬起挥手（绕肩关节动态摆动）
    ctx.moveTo(s * 15.2, 6.2);
    ctx.bezierCurveTo(s * 23.0, 4.0, s * 28.6, -0.8, s * 28.8, -4.4);
    ctx.quadraticCurveTo(s * 28.8, -8.2, s * 24.4, -8.0);
    ctx.quadraticCurveTo(s * 21.2, -7.6, s * 20.4, -4.4);
    ctx.bezierCurveTo(s * 18.8, -0.6, s * 16.0, 2.4, s * 13.4, 5.2);
    ctx.bezierCurveTo(s * 13.2, 8.4, s * 13.6, 10.6, s * 14.0, 12.2);
    ctx.closePath();
  } else if (mode === "spread") {
    // 对齐特写 C：斜向下自然展开的四指扇贝小胖手
    ctx.moveTo(s * 15.6, 6.2);
    ctx.bezierCurveTo(s * 22.5, 9.5, s * 28.0, 14.5, s * 29.8, 17.8);
    ctx.quadraticCurveTo(s * 31.4, 20.0, s * 29.0, 20.8);
    ctx.quadraticCurveTo(s * 29.8, 23.0, s * 27.2, 22.4);
    ctx.quadraticCurveTo(s * 26.6, 24.6, s * 24.0, 23.0);
    ctx.quadraticCurveTo(s * 22.6, 24.6, s * 20.6, 22.0);
    ctx.bezierCurveTo(s * 18.6, 18.4, s * 16.2, 14.8, s * 13.0, 13.0);
    ctx.closePath();
  } else if (mode === "type") {
    // 前伸轻拍键盘/蜡笔动态短手
    ctx.moveTo(s * 14.8, 6.4);
    ctx.bezierCurveTo(s * 23.2, 8.8, s * 26.2, 15.0, s * 22.8, 18.4);
    ctx.bezierCurveTo(s * 19.8, 21.0, s * 15.2, 18.6, s * 13.2, 13.4);
    ctx.closePath();
  } else if (mode === "lean") {
    // 前屈轻弯短手（仅用于手写蜡笔/抱着笔记本边缘，自然弯向斜下不僵硬水平）
    ctx.moveTo(s * 15.2, 6.8);
    ctx.bezierCurveTo(s * 22.0, 10.2, s * 24.4, 16.8, s * 21.4, 19.8);
    ctx.bezierCurveTo(s * 18.8, 22.2, s * 14.6, 19.6, s * 13.2, 14.2);
    ctx.closePath();
  } else {
    // Ref 1 实测自然弧线括号臂 (  )：中段微外鼓 ±22.4，手腕内收至 ±18.6 贴近短裤并带小巧圆拇指
    ctx.moveTo(s * 15.2, 5.2);
    ctx.bezierCurveTo(s * 21.8, 10.6, s * 23.2, 18.0, s * 19.6, 24.4);
    ctx.quadraticCurveTo(s * 18.4, 26.8, s * 16.0, 25.8);
    ctx.quadraticCurveTo(s * 14.8, 26.4, s * 14.4, 23.8);
    ctx.bezierCurveTo(s * 14.2, 20.2, s * 14.2, 15.2, s * 13.8, 12.2);
    ctx.closePath();
  }
}

function drawLuluEye(ctx, x, y, mode, dir = 1, gazeX = 0, gazeY = 0) {
  ctx.save();
  ctx.translate(x, y);
  if (mode === "happy") {
    ctx.beginPath();
    ctx.moveTo(-4.0, 1.2);
    ctx.quadraticCurveTo(0, -3.2, 4.0, 1.2);
    ctx.strokeStyle = PAL.mouth;
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (mode === "zen") {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, 0, 4.7, 4.0, dir * 0.08, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = PAL.white;
    ctx.fillRect(-6, -6, 12, 12);
    const zx = -dir * 1.10 + gazeX * 0.5;
    ctx.beginPath();
    ctx.arc(zx, 0.9 + gazeY * 0.4, 3.10, 0, Math.PI * 2);
    ctx.fillStyle = PAL.iris;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(zx, 0.9 + gazeY * 0.4, 2.20, 0, Math.PI * 2);
    ctx.fillStyle = PAL.pupil;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(zx + 0.78, 0.2 + gazeY * 0.4, 0.85, 0, Math.PI * 2);
    ctx.fillStyle = PAL.white;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-6, -6);
    ctx.lineTo(6, -6);
    ctx.lineTo(6, -0.2);
    ctx.quadraticCurveTo(0, -1.6, -6, -0.2);
    ctx.closePath();
    ctx.fillStyle = PAL.fur;
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.moveTo(-4.6, -0.2);
    ctx.quadraticCurveTo(0, -1.6, 4.6, -0.2);
    ctx.strokeStyle = PAL.mouth;
    ctx.lineWidth = 1.9;
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.restore();
    return;
  }

  const isShock = mode === "shock";
  const rx = isShock ? 4.8 : 4.7;
  const ry = isShock ? 4.3 : 4.0;

  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, dir * 0.08, 0, Math.PI * 2);
  ctx.fillStyle = PAL.white;
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, dir * 0.08, 0, Math.PI * 2);
  ctx.clip();

  // Ref 1 实测正圆皇家蓝虹膜 + 黑瞳：内侧紧贴鼻边、外及外下留出 ~32% 亮白新月
  const inX = isShock ? gazeX * 0.5 : -dir * 1.15 + gazeX * 0.6;
  const inY = isShock ? 0.1 + gazeY * 0.4 : 0.20 + gazeY * 0.5;
  const irisR = isShock ? 3.05 : 3.15;
  const pupilR = isShock ? 2.15 : 2.25;

  const irisGrad = ctx.createRadialGradient(inX, inY, pupilR * 0.78, inX, inY, irisR);
  irisGrad.addColorStop(0, PAL.iris);
  irisGrad.addColorStop(1, PAL.irisLight);
  ctx.beginPath();
  ctx.arc(inX, inY, irisR, 0, Math.PI * 2);
  ctx.fillStyle = irisGrad;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(inX, inY, pupilR, 0, Math.PI * 2);
  ctx.fillStyle = PAL.pupil;
  ctx.fill();

  // 双眼瞳孔统一右上 1:30 清晰亮白高光（对齐 Ref 1 实测）
  ctx.beginPath();
  ctx.arc(inX + 0.78, inY - 0.80, 0.95, 0, Math.PI * 2);
  ctx.fillStyle = PAL.white;
  ctx.fill();

  if (mode === "sparkle") {
    ctx.beginPath();
    ctx.arc(inX - 0.85, inY + 0.85, 0.52, 0, Math.PI * 2);
    ctx.fillStyle = PAL.white;
    ctx.fill();
  }
  ctx.restore();
  ctx.restore();
}

function drawCoolSunglasses(ctx, faceX = 0, faceY = 0, glintT = 0) {
  ctx.save();
  ctx.translate(faceX, faceY - 18.2);
  ctx.fillStyle = "#1F1D24";
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = 1.7;
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.roundRect(s * 9.0 - 6.4, -3.8, 12.8, 8.2, 2.2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(-2.4, -1.0);
  ctx.lineTo(2.4, -1.0);
  ctx.lineWidth = 2.0;
  ctx.stroke();

  ctx.save();
  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  const gx = -2.0 + glintT * 3.0;
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(s * 9.0 + gx - 1.8, -1.8);
    ctx.lineTo(s * 9.0 + gx + 0.5, 1.8);
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();
}

/**
 * 绘制 V5 一体贴纸流式水豚噜噜角色（全局外白描边前置，彻底消除颈部白条与厚黑切线）。
 */
function drawLulu(ctx, opts = {}) {
  const {
    cx = 72,
    cy = 80,
    scale = 1.0,
    legMode = "stand", // "stand" | "cheer"
    legKick = 0,
    armL = "rest",     // "rest" | "wave" | "type" | "lean" | "spread" | "cheer" | "none"
    armR = "rest",
    armRotL = 0,
    armRotR = 0,
    earKick = 0,
    eyeL = "normal",
    eyeR = "normal",
    mouth = "smile",   // "smile" | "laugh" | "cheeky" | "shock"
    cool = false,
    glintT = 0,
    headRot = 0,
    bodyRot = 0,
    squashX = 1.0,
    squashY = 1.0,
    tanRot = 0,
    tanBob = 0,
    gazeX = 0,
    gazeY = 0,
    faceX = 0,
    faceY = 0,
  } = opts;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(bodyRot);
  ctx.scale(scale * squashX, scale * squashY);

  const traceTan = () => {
    ctx.beginPath();
    ctx.ellipse(0, 0, 6.0, 4.3, 0, 0, Math.PI * 2);
  };

  const withArmTransform = (side, rot, fn) => {
    const s = side === "L" ? -1 : 1;
    ctx.save();
    if (rot) {
      ctx.translate(s * 14.8, 7.6);
      ctx.rotate(rot);
      ctx.translate(-s * 14.8, -7.6);
    }
    fn(s);
    ctx.restore();
  };

  // 全局外圈深棕描边（移除局部白边以免遮挡咬缺前层图形；最终外白边由画布后处理统一生成）
  const strokeFullSilhouette = (color, lw) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    traceLuluBody(ctx, legMode, legKick);
    ctx.stroke();
    if (armL !== "none") {
      withArmTransform("L", armRotL, () => {
        traceArmLimb(ctx, "L", armL);
        ctx.stroke();
      });
    }
    if (armR !== "none") {
      withArmTransform("R", armRotR, () => {
        traceArmLimb(ctx, "R", armR);
        ctx.stroke();
      });
    }
    ctx.save();
    ctx.rotate(headRot);
    traceEarPath(ctx, -1, earKick);
    ctx.stroke();
    traceEarPath(ctx, 1, earKick);
    ctx.stroke();
    tracePearHead(ctx);
    ctx.stroke();
    ctx.save();
    ctx.translate(0, -30.2 + tanBob);
    ctx.rotate(tanRot);
    traceTan();
    ctx.stroke();
    // 橘子绿蒂也计入外轮廓，保证统一白边完整包裹绿蒂
    ctx.beginPath();
    ctx.moveTo(0, -3.9);
    ctx.quadraticCurveTo(0.5, -6.2, 1.5, -6.5);
    ctx.stroke();
    ctx.restore();
    ctx.restore();
  };

  strokeFullSilhouette(PAL.ink, 3.0);

  // Pass 2.1: 身体填充（奶黄胸腹 + 暖金下颌投影 + 柔顺珊瑚橘平角短裤 + 微收锥形胖乎小黄脚）
  ctx.save();
  traceLuluBody(ctx, legMode, legKick);
  ctx.clip();

  ctx.fillStyle = PAL.fur;
  ctx.fillRect(-26, -4, 52, 46);

  // 实测暖金下颌投影 (#F1B43F) 温柔烘托胸腹立体感
  const chinGrad = ctx.createRadialGradient(0, 4.2, 2.0, 0, 5.6, 18.0);
  chinGrad.addColorStop(0.0, "rgba(241, 180, 63, 0.58)");
  chinGrad.addColorStop(0.65, "rgba(241, 180, 63, 0.22)");
  chinGrad.addColorStop(1.0, "rgba(241, 180, 63, 0.0)");
  ctx.fillStyle = chinGrad;
  ctx.fillRect(-22, 0, 44, 18);

  // 柔圆弧线珊瑚橘短裤（裤腰微拱于 y=20.6..21.8，柔圆裤脚至 y=33.2）
  ctx.fillStyle = PAL.shorts;
  ctx.beginPath();
  ctx.moveTo(-24, 20.6);
  ctx.quadraticCurveTo(0, 21.8, 24, 20.6);
  if (legMode === "cheer") {
    ctx.lineTo(24, 33.4);
    ctx.lineTo(-2.0, 33.4);
    ctx.lineTo(-9.0, 31.8);
    ctx.lineTo(-19.5, 33.0);
    ctx.lineTo(-24, 33.0);
  } else {
    ctx.lineTo(24, 33.4);
    ctx.lineTo(-24, 33.4);
  }
  ctx.closePath();
  ctx.fill();

  // 柔和短裤细节：轻柔腰缝 + 双侧斜口袋微线 + 圆弧裤脚下柔影（告别硬直线条）
  ctx.strokeStyle = PAL.shortsShade;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.05;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-18, 21.0);
  ctx.quadraticCurveTo(0, 22.1, 18, 21.0);
  ctx.moveTo(-17.8, 22.8);
  ctx.lineTo(-13.2, 25.4);
  ctx.moveTo(17.8, 22.8);
  ctx.lineTo(13.2, 25.4);
  ctx.stroke();
  ctx.globalAlpha = 1.0;

  ctx.fillStyle = "rgba(190, 83, 21, 0.16)";
  ctx.fillRect(-22, 32.8, 44, 1.9);
  ctx.strokeStyle = "rgba(201, 96, 28, 0.70)";
  ctx.lineWidth = 1.15;
  ctx.beginPath();
  if (legMode === "cheer") {
    ctx.moveTo(-18.6, 32.4);
    ctx.quadraticCurveTo(-13.8, 32.8, -9.0, 31.8);
    ctx.moveTo(4.6, 32.4);
    ctx.quadraticCurveTo(10.6, 33.4, 16.8, 32.4);
  } else {
    ctx.moveTo(-16.8, 32.4);
    ctx.quadraticCurveTo(-10.4, 33.5, -4.4, 32.3);
    ctx.moveTo(4.4, 32.3);
    ctx.quadraticCurveTo(10.4, 33.5, 16.8, 32.4);
  }
  ctx.stroke();

  ctx.restore();

  // Pass 2.2: 双臂填充 + 暖金腋窝折痕（支持肩关节旋转，与胸腹柔顺一体）
  for (const [side, mode, rot] of [["L", armL, armRotL], ["R", armR, armRotR]]) {
    if (mode === "none") continue;
    withArmTransform(side, rot, (s) => {
      ctx.fillStyle = PAL.fur;
      traceArmLimb(ctx, side, mode);
      ctx.fill();

      ctx.save();
      traceArmLimb(ctx, side, mode);
      ctx.clip();
      ctx.fillStyle = "rgba(224, 164, 38, 0.38)";
      ctx.fillRect(s > 0 ? 11.5 : -17.5, 4, 6, 22);
      ctx.restore();

      if (mode === "rest") {
        ctx.beginPath();
        ctx.moveTo(s * 14.0, 12.8);
        ctx.quadraticCurveTo(s * 14.2, 19.6, s * 14.5, 23.6);
        ctx.strokeStyle = PAL.armpitShade;
        ctx.lineWidth = 1.5;
        ctx.lineCap = "round";
        ctx.stroke();
      } else {
        ctx.strokeStyle = PAL.softInk;
        ctx.lineWidth = 1.7;
        ctx.lineJoin = "round";
        traceArmLimb(ctx, side, mode);
        ctx.stroke();
        ctx.fillStyle = PAL.fur;
        ctx.beginPath();
        ctx.ellipse(s * 14.2, 8.6, 3.3, 4.7, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  // Pass 2.3: 头部组填色与五官（不再画全周白边/粗黑外框，头胸衔接如奶油雕塑）
  ctx.save();
  ctx.rotate(headRot);

  // 双耳填色 + 狭长暖金内耳窝
  ctx.fillStyle = PAL.fur;
  traceEarPath(ctx, -1, earKick);
  ctx.fill();
  traceEarPath(ctx, 1, earKick);
  ctx.fill();
  drawEarInnerCup(ctx, -1, earKick);
  drawEarInnerCup(ctx, 1, earKick);

  // 柔光奶油黄梨形头本体
  const headGrad = ctx.createLinearGradient(0, -27.4, 0, 4.8);
  headGrad.addColorStop(0, PAL.furHi);
  headGrad.addColorStop(0.55, PAL.fur);
  headGrad.addColorStop(1, "#FAD452");
  ctx.fillStyle = headGrad;
  tracePearHead(ctx);
  ctx.fill();

  // 柔雾空气感橘红大鼻头（92% 颊宽，贴近眼下自然渐变至饱满下巴）
  ctx.save();
  tracePearHead(ctx);
  ctx.clip();
  ctx.save();
  ctx.translate(faceX * 0.5, -5.8 + faceY * 0.35);
  ctx.scale(1.68, 0.94);
  const snoutGrad = ctx.createRadialGradient(0, 0, 1.5, 0, 0, 13.2);
  snoutGrad.addColorStop(0.0, PAL.snoutCore);
  snoutGrad.addColorStop(0.55, PAL.snoutCore);
  snoutGrad.addColorStop(0.84, "rgba(255, 169, 36, 0.72)");
  snoutGrad.addColorStop(1.0, "rgba(255, 235, 94, 0.0)");
  ctx.fillStyle = snoutGrad;
  ctx.beginPath();
  ctx.arc(0, 0, 13.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.restore();

  // 仅画一笔极温柔暖琥珀下颌微弧影（彻底消灭白条/重黑线颈箍）
  ctx.beginPath();
  ctx.moveTo(-12.5, 3.2);
  ctx.quadraticCurveTo(0, 4.9, 12.5, 3.2);
  ctx.strokeStyle = "rgba(196, 108, 18, 0.40)";
  ctx.lineWidth = 1.25;
  ctx.lineCap = "round";
  ctx.stroke();

  // 高位大眼（外及外下 ~32% 亮白新月 + 统一右上 1:30 高光）或墨镜
  if (cool) {
    drawCoolSunglasses(ctx, faceX, faceY, glintT);
  } else {
    drawLuluEye(ctx, -9.2 + faceX, -18.2 + faceY, eyeL, -1, gazeX, gazeY);
    drawLuluEye(ctx, 9.2 + faceX, -18.2 + faceY, eyeR, 1, gazeX, gazeY);
  }

  // 四款神态嘴型（日常微笑提拉至吻部中下，下巴保留 1/3 软萌厚肉感）
  ctx.save();
  ctx.translate(faceX * 0.7, -4.2 + faceY * 0.45);
  if (mouth === "laugh" || mouth === "cheeky") {
    const isCheeky = mouth === "cheeky";
    ctx.save();
    if (isCheeky) ctx.rotate(-0.12);
    ctx.beginPath();
    ctx.moveTo(-6.8, -2.2);
    ctx.quadraticCurveTo(0, -1.5, 6.8, -2.2);
    if (isCheeky) {
      ctx.bezierCurveTo(6.2, 4.6, -6.2, 4.6, -6.8, -2.2);
    } else {
      ctx.bezierCurveTo(6.6, 6.2, -6.6, 6.2, -6.8, -2.2);
    }
    ctx.closePath();
    ctx.fillStyle = PAL.mouth;
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.beginPath();
    ctx.ellipse(0, isCheeky ? 3.5 : 4.4, 4.6, 2.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = PAL.tongue;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-3.6, -2.4);
    ctx.quadraticCurveTo(0, 0.3, 3.6, -2.4);
    ctx.closePath();
    ctx.fillStyle = PAL.tooth;
    ctx.fill();
    ctx.restore();
    ctx.restore();
  } else if (mouth === "shock") {
    ctx.beginPath();
    ctx.moveTo(-7.2, 2.1);
    ctx.bezierCurveTo(-6.7, -2.3, -0.7, -4.6, 4.2, -4.6);
    ctx.bezierCurveTo(7.2, -4.6, 7.6, 1.2, 6.1, 2.5);
    ctx.quadraticCurveTo(1.8, 0.9, -1.8, 2.1);
    ctx.quadraticCurveTo(-6.0, 3.2, -7.2, 2.1);
    ctx.closePath();
    ctx.fillStyle = PAL.mouth;
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.beginPath();
    ctx.ellipse(1.4, -3.5, 3.9, 1.6, -0.1, 0, Math.PI * 2);
    ctx.fillStyle = PAL.tooth;
    ctx.fill();
    ctx.restore();
  } else {
    ctx.beginPath();
    ctx.moveTo(-5.0, -2.6);
    ctx.quadraticCurveTo(0, 0.2, 5.0, -2.6);
    ctx.strokeStyle = PAL.mouth;
    ctx.lineWidth = 1.15;
    ctx.lineCap = "round";
    ctx.stroke();
  }
  ctx.restore();

  // Pass 2.4: 头顶饱满明亮金橘 + 轻巧轮廓线 + 绿蒂
  ctx.save();
  ctx.translate(0, -30.2 + tanBob);
  ctx.rotate(tanRot);

  ctx.fillStyle = PAL.tangerine;
  traceTan();
  ctx.fill();
  setInk(ctx, 1.85);
  traceTan();
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(-1.7, -1.3, 1.7, 0.85, -0.3, 0, Math.PI * 2);
  ctx.fillStyle = PAL.tangerineHi;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(0, -3.9);
  ctx.quadraticCurveTo(0.5, -6.2, 1.5, -6.5);
  ctx.strokeStyle = PAL.leafDark;
  ctx.lineWidth = 2.1;
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();

  ctx.restore(); // 结束头部组
  ctx.restore(); // 结束全身
}

/* ==================== 17 种改造交互光标状态分发 ==================== */

function drawStateCapybara(ctx, stateId, f) {
  const phase = (f / 8) * Math.PI * 2;
  const bob = Math.sin(phase) * 3.0;
  const bounce = Math.abs(Math.sin(phase));
  const tanBob = -Math.abs(Math.sin(phase - 0.85)) * 3.8;
  const tanRot = Math.sin(phase - 0.7) * 0.22;
  const earKick = Math.sin(phase - 0.4) * 0.16;
  const tickScale = 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(phase * 2));
  const stretch = 1 + (bounce - 0.5) * 0.09;

  switch (stateId) {
    case "normal": {
      drawThemedArrow(ctx, CAPY_CURSOR_THEME, 10, 8, 1.0);
      drawLulu(ctx, {
        cx: 73,
        cy: 79 - bounce * 2.8,
        scale: 0.94,
        armL: "rest",
        armR: "wave",
        armRotL: -Math.sin(phase) * 0.14,
        armRotR: Math.sin(phase * 2) * 0.28,
        earKick,
        eyeL: f === 4 || f === 5 ? "happy" : "normal",
        eyeR: f === 4 || f === 5 ? "happy" : "normal",
        gazeX: -0.65,
        gazeY: -0.35,
        squashX: 1 / Math.sqrt(stretch),
        squashY: stretch,
        tanRot,
        tanBob,
        headRot: Math.sin(phase) * 0.08,
      });
      drawTicks(ctx, 96, 27 - bounce * 2.0, 0.45 + Math.sin(phase) * 0.14, PAL.goldTick, tickScale);
      break;
    }

    case "help": {
      drawThemedArrow(ctx, CAPY_CURSOR_THEME, 10, 8, 0.98);
      drawLulu(ctx, {
        cx: 71,
        cy: 79 - bounce * 2.2,
        scale: 0.94,
        armL: "rest",
        armR: "rest",
        armRotR: Math.sin(phase * 2) * 0.16,
        earKick,
        headRot: -0.15 + Math.sin(phase) * 0.1,
        gazeX: 0.78 + Math.sin(phase) * 0.3,
        gazeY: -0.5 + Math.cos(phase) * 0.2,
        tanRot,
        tanBob,
      });
      drawThemedBadge(ctx, CAPY_CURSOR_THEME, 97, 32, "question", -Math.sin(phase) * 3.8, Math.sin(phase) * 0.16);
      break;
    }

    case "working": {
      drawThemedArrow(ctx, CAPY_CURSOR_THEME, 10, 8, 0.98);
      drawLulu(ctx, {
        cx: 71,
        cy: 79 - bounce * 2.6,
        scale: 0.94,
        armL: "rest",
        armR: "rest",
        armRotL: Math.sin(phase * 2) * 0.12,
        armRotR: -Math.sin(phase * 2) * 0.12,
        earKick,
        headRot: Math.sin(phase) * 0.09,
        cool: true,
        glintT: (f % 4) / 3,
        squashX: 1 / Math.sqrt(stretch),
        squashY: stretch,
        tanRot,
        tanBob,
      });
      drawCitrusBlossom(ctx, 97, 30, 12.5 + Math.sin(phase * 2) * 1.2, phase * 0.45);
      break;
    }

    case "busy": {
      drawThemedSpinRing(ctx, CAPY_CURSOR_THEME, 64, 64, 44, f);
      drawLulu(ctx, {
        cx: 64 + Math.sin(phase) * 1.2,
        cy: 65 - bounce * 1.8,
        scale: 0.76,
        armL: "rest",
        armR: "rest",
        armRotL: Math.sin(phase) * 0.1,
        armRotR: Math.sin(phase) * 0.1,
        earKick: earKick * 0.6,
        bodyRot: Math.sin(phase) * 0.07,
        eyeL: "zen",
        eyeR: "zen",
        tanRot: tanRot * 0.85,
        tanBob: tanBob * 0.72,
      });
      break;
    }

    case "precision": {
      drawThemedCrosshair(ctx, CAPY_CURSOR_THEME, 38, 44, 21 + Math.sin(phase) * 1.0, 0.9 + bounce * 0.25);
      drawLulu(ctx, {
        cx: 80,
        cy: 80 - bounce * 2.0,
        scale: 0.92,
        armL: "lean",
        armR: "rest",
        armRotL: -0.08 + Math.sin(phase) * 0.14,
        earKick,
        headRot: -0.05 + Math.sin(phase) * 0.07,
        gazeX: -0.85 + Math.sin(phase) * 0.35,
        gazeY: -0.55 + Math.cos(phase) * 0.25,
        tanRot,
        tanBob,
      });
      drawFourPointStar(ctx, 102, 26, 4.4 + bounce * 2.8, phase * 0.45, PAL.fur);
      break;
    }

    case "text": {
      const scan = Math.sin(phase);
      drawThemedIBeam(ctx, CAPY_CURSOR_THEME, 30, 60, 44, 0.45 + scan * 0.25, f % 4 < 2 ? 1.0 : 0.0);
      drawLulu(ctx, {
        cx: 77,
        cy: 74 - bounce * 1.8,
        scale: 0.86,
        armL: "type",
        armR: "type",
        armRotL: -0.1 + Math.sin(phase * 2) * 0.18,
        armRotR: 0.1 - Math.sin(phase * 2) * 0.18,
        earKick,
        eyeL: f === 5 || f === 6 ? "zen" : "normal",
        eyeR: f === 5 || f === 6 ? "zen" : "normal",
        gazeX: -0.55 + scan * 0.75,
        gazeY: Math.cos(phase) * 0.25,
        headRot: scan * 0.07,
        tanRot,
        tanBob,
      });
      drawMiniLaptop(ctx, 81, 98, f);
      break;
    }

    case "handwriting": {
      const drawWobble = Math.sin(phase * 2) * 0.11;
      const press = Math.abs(Math.sin(phase * 2)) * 1.4;
      drawThemedPen(ctx, CAPY_CURSOR_THEME, 10, 10, drawWobble, press, phase);
      drawLulu(ctx, {
        cx: 76,
        cy: 79 - bounce * 2.0,
        scale: 0.92,
        armL: "lean",
        armR: "rest",
        armRotL: -Math.sin(phase * 2) * 0.16,
        earKick,
        eyeL: "sparkle",
        eyeR: "sparkle",
        gazeX: -0.9 + Math.sin(phase) * 0.28,
        gazeY: -0.42,
        headRot: -0.06 + Math.sin(phase) * 0.06,
        tanRot,
        tanBob,
      });
      drawTicks(ctx, 99, 27 - bounce * 1.6, 0.5, PAL.goldTick, tickScale * 0.88);
      break;
    }

    case "unavailable": {
      const panic = Math.sin(phase * 2);
      drawThemedProhibition(ctx, CAPY_CURSOR_THEME, 38 + panic * 1.8, 44, 20.5, panic * 0.09);
      drawLulu(ctx, {
        cx: 80,
        cy: 79 - Math.abs(panic) * 2.0,
        scale: 0.91,
        armL: "rest",
        armR: "spread",
        armRotR: panic * 0.22,
        earKick: panic * 0.18,
        eyeL: "shock",
        eyeR: "shock",
        mouth: "shock",
        headRot: panic * 0.09,
        tanRot: panic * 0.22,
        tanBob: -Math.abs(panic) * 2.8,
      });
      drawTicks(ctx, 104, 26, 0.5 + panic * 0.15, PAL.pinkTick, tickScale * 0.88);
      break;
    }

    case "vertical": {
      const stretchY = 1 + Math.sin(phase) * 0.09;
      const dy = Math.sin(phase) * 2.4;
      drawThemedDoubleArrow(ctx, CAPY_CURSOR_THEME, 30, 62, Math.PI / 2, 43 + Math.sin(phase) * 2.8);
      drawLulu(ctx, {
        cx: 74,
        cy: 79 - dy,
        scale: 0.94,
        armL: "rest",
        armR: "rest",
        armRotR: Math.sin(phase) * 0.15,
        earKick,
        squashX: 1 / Math.sqrt(stretchY),
        squashY: stretchY,
        tanRot,
        tanBob: -Math.max(0, Math.sin(phase - 0.6)) * 4.2,
      });
      drawTicks(ctx, 98, 25 - dy * 0.8, 0.48, PAL.goldTick, tickScale * 0.88);
      break;
    }

    case "horizontal": {
      const slideX = Math.sin(phase) * 4.5;
      const barX = 64 + slideX * 0.38;
      drawLulu(ctx, {
        cx: 64 + slideX * 0.55,
        cy: 67 - Math.abs(Math.sin(phase * 2)) * 1.6,
        scale: 0.87,
        armL: "rest",
        armR: "rest",
        earKick,
        bodyRot: Math.sin(phase) * 0.07,
        gazeX: Math.sin(phase) * 1.2,
        headRot: Math.sin(phase) * 0.06,
        tanRot: Math.sin(phase - 0.5) * 0.2,
        tanBob: tanBob * 0.8,
      });
      drawThemedDoubleArrow(ctx, CAPY_CURSOR_THEME, barX, 86, 0, 44 + Math.cos(phase) * 2.0);
      break;
    }

    case "diagonal1": {
      const d = Math.sin(phase);
      drawThemedDoubleArrow(ctx, CAPY_CURSOR_THEME, 38, 44, Math.PI / 4, 25 + d * 2.2);
      drawLulu(ctx, {
        cx: 80 - d * 2.0,
        cy: 79 - d * 2.0,
        scale: 0.91,
        armL: "rest",
        armR: "rest",
        armRotR: -d * 0.16,
        earKick,
        bodyRot: -0.09 + d * 0.07,
        tanRot,
        tanBob,
      });
      drawFourPointStar(ctx, 100, 25, 4.4 + bounce * 2.4, phase * 0.5, PAL.fur);
      break;
    }

    case "diagonal2": {
      const d = Math.sin(phase);
      drawThemedDoubleArrow(ctx, CAPY_CURSOR_THEME, 38, 44, -Math.PI / 4, 25 + d * 2.2);
      drawLulu(ctx, {
        cx: 80 + d * 2.0,
        cy: 79 - d * 2.0,
        scale: 0.91,
        armL: "rest",
        armR: "rest",
        armRotR: d * 0.16,
        earKick,
        bodyRot: 0.09 - d * 0.07,
        tanRot,
        tanBob,
      });
      drawFourPointStar(ctx, 100, 25, 4.4 + bounce * 2.4, -phase * 0.5, PAL.tangerineHi);
      break;
    }

    case "move": {
      const pat = Math.sin(phase * 2);
      drawThemedMoveArrows(ctx, CAPY_CURSOR_THEME, 38, 44, 21.5 + Math.sin(phase) * 1.8);
      drawLulu(ctx, {
        cx: 80,
        cy: 79 - Math.abs(pat) * 1.8,
        scale: 0.91,
        armL: "type",
        armR: "rest",
        armRotL: pat * 0.22,
        armRotR: -pat * 0.16,
        earKick: pat * 0.12,
        gazeX: -0.9,
        gazeY: -0.25,
        headRot: -0.05 + Math.sin(phase) * 0.05,
        tanRot: tanRot * 0.9,
        tanBob: -Math.abs(pat) * 2.4,
      });
      drawTicks(ctx, 104, 24 - Math.abs(pat) * 1.4, 0.45, PAL.pinkTick, tickScale * 0.86);
      break;
    }

    case "alternate": {
      const jump = Math.abs(Math.sin(phase));
      const jSquash = 1 + (jump - 0.35) * 0.11;
      drawThemedUpArrow(ctx, CAPY_CURSOR_THEME, 34, 14 - jump * 2.2, 44.5);
      drawLulu(ctx, {
        cx: 78,
        cy: 76 - jump * 3.2,
        scale: 0.89,
        legMode: "cheer",
        legKick: jump,
        armL: "rest",
        armR: "cheer",
        armRotR: -Math.sin(phase * 2) * 0.18,
        earKick: jump * 0.18,
        eyeL: "sparkle",
        eyeR: "sparkle",
        mouth: "laugh",
        headRot: Math.sin(phase) * 0.06,
        squashX: 1 / Math.sqrt(jSquash),
        squashY: jSquash,
        tanRot,
        tanBob: -jump * 3.6,
      });
      drawFourPointStar(ctx, 20, 48 - bob * 0.6, 3.8 + jump * 2.2, phase * 0.45, PAL.fur);
      drawFourPointStar(ctx, 107, 30 + bob * 0.6, 4.0 + (1 - jump) * 2.2, -phase * 0.45, PAL.tangerineHi);
      break;
    }

    case "link": {
      const clickWave = Math.max(0, Math.sin(phase * 2)) * 1.4;
      const burst = f === 2 || f === 3 ? 1.0 : 0;
      drawThemedPointingHand(ctx, CAPY_CURSOR_THEME, 32, 12, clickWave, burst);
      drawLulu(ctx, {
        cx: 75,
        cy: 79 - bounce * 2.4,
        scale: 0.92,
        armL: "rest",
        armR: "wave",
        armRotR: Math.sin(phase * 2) * 0.26,
        earKick,
        eyeL: f === 5 ? "happy" : "sparkle",
        eyeR: "sparkle",
        mouth: "cheeky",
        gazeX: -0.65,
        gazeY: -0.45,
        headRot: -0.14 + Math.sin(phase) * 0.08,
        tanRot,
        tanBob,
      });
      drawTicks(ctx, 97, 28 - bounce * 2.0, 0.42 + Math.sin(phase) * 0.12, PAL.pinkTick, tickScale);
      break;
    }

    case "pin": {
      const hop = Math.abs(Math.sin(phase));
      const pinSq = hop < 0.25 ? 0.88 : 1 + hop * 0.08;
      const pinBob = -hop * 5.2;
      drawThemedArrow(ctx, CAPY_CURSOR_THEME, 10, 8, 0.98);
      drawThemedBadge(ctx, CAPY_CURSOR_THEME, 97, 36, "pin", pinBob, Math.sin(phase) * 0.12, pinSq);
      drawLulu(ctx, {
        cx: 71,
        cy: 79 - bounce * 2.2,
        scale: 0.93,
        armL: "rest",
        armR: "rest",
        armRotR: Math.sin(phase) * 0.08,
        earKick,
        gazeX: 0.75,
        gazeY: -0.48 - hop * 0.25,
        headRot: 0.04 + hop * 0.07,
        tanRot,
        tanBob,
      });
      break;
    }

    case "person":
    default: {
      const u = f / 8;
      const heartY = 58 - u * 10;
      const heartR = 2.0 + Math.sin(u * Math.PI) * 3.6;
      drawThemedArrow(ctx, CAPY_CURSOR_THEME, 10, 8, 0.98);
      drawThemedBadge(ctx, CAPY_CURSOR_THEME, 96, 34, "person", Math.sin(phase) * 2.4, Math.sin(phase) * 0.09, 1.0);
      drawLulu(ctx, {
        cx: 71,
        cy: 79 - bounce * 2.4,
        scale: 0.93,
        armL: "rest",
        armR: "wave",
        armRotR: Math.sin(phase * 2) * 0.26,
        earKick,
        eyeL: "sparkle",
        eyeR: "sparkle",
        mouth: "laugh",
        headRot: Math.sin(phase) * 0.08,
        squashX: 1 / Math.sqrt(stretch),
        squashY: stretch,
        tanRot,
        tanBob,
      });
      drawMiniHeart(ctx, 108 + Math.sin(phase) * 1.8, heartY, heartR, 1.0, PAL.pinkTick);
      break;
    }
  }
}

/**
 * Draws a single frame of a given 水豚噜噜 cursor state onto any 2D canvas context.
 * Draws the character art in straight alpha, with its ink contour and no outer white halo.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} stateId
 * @param {number} frameIndex
 * @param {number} sizePx
 */
export function drawCapybaraCursorFrame(ctx, stateId, frameIndex, sizePx = 128) {
  const f = ((frameIndex % 8) + 8) % 8;
  renderStickerFrame(ctx, sizePx, (sCtx) => drawStateCapybara(sCtx, stateId, f), PAL.white);
}

export { drawLulu };
