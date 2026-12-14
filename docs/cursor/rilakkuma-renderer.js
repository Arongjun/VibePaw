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
  drawThemedTicks,
  drawCleanMittenPaw,
} from "./cursor-kit.js";

/**
 * Faithful 2D sticker-style vector animation renderer for the Rilakkuma (轻松熊) 17-state
 * animated cursor pack (焦糖蜂蜜棕 × 明黄内耳 × 奶油吻部肚皮 × 蜂蜜咖啡馆故事场景).
 *
 * Designed to match the 17-state cursor studio standard at 48 / 64 / 84px:
 * - Warm dark-cocoa outline (#56341C) on the character and pointer badges.
 * - Caramel honey fur (#C6831A) + bright sunny yellow inner ears (#FFD829) with cocoa inner rim +
 *   flush creamy-white muzzle & belly (#FFFDF7, strictly NO dark outline) + calm round cocoa eyes +
 *   unmistakable inverted-Y / '人' bear mouth.
 * - Top-left honey-gold pointer badges accurately aligned to CURSOR_STATES hotspots.
 *
 * Virtual coordinate system: 128 × 128. Loops seamlessly over 8 keyframes (f = 0..7).
 */

const PAL = {
  ink: "#56341C",
  faceInk: "#3F2312",
  white: "#FFFFFF",
  fur: "#C88518",
  furHi: "#D69726",
  furShade: "#BA7812",
  earYellow: "#FFE024",
  cream: "#FFFDF7",
  creamShade: "#F4EAD9",
  honeyTop: "#FFE678",
  honeyBot: "#F5A623",
  honeyDeep: "#D97E14",
  honeySoft: "#FFF4C8",
  chickYellow: "#FFE347",
  chickShade: "#F0C319",
  beakOrange: "#F47E2A",
  wood: "#C99268",
  woodDark: "#9E6A44",
  berry: "#EA3B4F",
  mint: "#6DC985",
  blush: "#F4A07E",
  cushion: "#FFE36B",
  cushionShade: "#F5C33B",
  dangoPink: "#FFAEC3",
  dangoGreen: "#A7DCA0",
};

const RILAKKUMA_CURSOR_THEME = {
  style: "honey",
  charm: "honey",
  ink: PAL.ink,
  white: PAL.white,
  top: "#FFF7D4",
  mid: PAL.honeyTop,
  bot: PAL.honeyBot,
  accent: PAL.honeyDeep,
  accentHi: PAL.earYellow,
  coral: PAL.berry,
  sparkle: PAL.chickYellow,
};

const INK_W = 3.0;

function drawBearMittenPaw(ctx, x, y, rot = 0, scale = 1) {
  drawCleanMittenPaw(ctx, x, y, rot, {
    fill: PAL.fur,
    shade: PAL.furShade,
    ink: PAL.ink,
    rx: 5.8 * scale,
    ry: 4.5 * scale,
    lineW: 2.5,
  });
}

function setInk(ctx, w = INK_W) {
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = w;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
}

function drawMiniHeart(ctx, x, y, r, alpha = 0.92, fill = PAL.berry, outline = false) {
  if (r <= 0.2 || alpha <= 0.02) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  const s = r / 5.2;
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.moveTo(0, 4.6);
  ctx.bezierCurveTo(-7.2, 0.5, -7.2, -5.0, -2.9, -5.4);
  ctx.bezierCurveTo(-0.9, -5.6, 0, -3.4, 0, -2.4);
  ctx.bezierCurveTo(0, -3.4, 0.9, -5.6, 2.9, -5.4);
  ctx.bezierCurveTo(7.2, -5.0, 7.2, 0.5, 0, 4.6);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (outline) {
    setInk(ctx, 2.1 / Math.max(0.45, s));
    ctx.stroke();
  }
  ctx.restore();
}

function drawMiniStar(ctx, x, y, r, rot = 0, fill = PAL.earYellow) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const rad = i % 2 === 0 ? r : r * 0.48;
    const px = Math.cos(a) * rad;
    const py = Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  setInk(ctx, 2.2);
  ctx.stroke();
  ctx.restore();
}

/* ========================= RILAKKUMA PROPS & CHARACTER HELPERS ========================= */

function drawKiiroitori(ctx, x, y, s = 1, rot = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(s, s);
  setInk(ctx, 2.4 / Math.max(0.65, s));

  // Two cute orange feet drawn behind the round body
  for (const dir of [-1, 1]) {
    ctx.fillStyle = PAL.beakOrange;
    ctx.beginPath();
    ctx.ellipse(dir * 4.2, 10.2, 2.5, 1.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Two cute top tuft hairs
  ctx.beginPath();
  ctx.moveTo(-1.5, -10.5);
  ctx.quadraticCurveTo(-4.0, -15.5, -1.5, -16.5);
  ctx.moveTo(1.5, -10.5);
  ctx.quadraticCurveTo(4.0, -15.5, 1.5, -16.5);
  ctx.stroke();

  // Plump round yellow chick body
  ctx.fillStyle = PAL.chickYellow;
  ctx.beginPath();
  ctx.ellipse(0, 0, 10.6, 10.0, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Tiny side wings
  for (const dir of [-1, 1]) {
    ctx.fillStyle = PAL.chickShade;
    ctx.beginPath();
    ctx.ellipse(dir * 10.0, 1.2, 2.5, 3.6, dir * 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Round dark eyes + round orange beak
  ctx.fillStyle = PAL.faceInk;
  ctx.beginPath();
  ctx.arc(-4.2, -1.8, 1.45, 0, Math.PI * 2);
  ctx.arc(4.2, -1.8, 1.45, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = PAL.beakOrange;
  ctx.beginPath();
  ctx.ellipse(0, 0.8, 3.0, 2.1, 0, 0, Math.PI * 2);
  ctx.fill();
  setInk(ctx, 1.8 / Math.max(0.65, s));
  ctx.stroke();

  ctx.restore();
}

function drawHoneyPot(ctx, x, y, s = 1, rot = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(s, s);
  setInk(ctx, 2.4 / Math.max(0.65, s));

  // Honey pot body
  ctx.fillStyle = PAL.honeyBot;
  ctx.beginPath();
  ctx.roundRect(-10, -6, 20, 18, 7.5);
  ctx.fill();
  ctx.stroke();

  // Cream label band
  ctx.fillStyle = PAL.cream;
  ctx.beginPath();
  ctx.roundRect(-7.5, 0, 15, 7.5, 2.5);
  ctx.fill();
  setInk(ctx, 1.7 / Math.max(0.65, s));
  ctx.stroke();

  // Dripping honey collar at rim
  ctx.fillStyle = PAL.earYellow;
  ctx.beginPath();
  ctx.moveTo(-8.5, -7);
  ctx.lineTo(8.5, -7);
  ctx.quadraticCurveTo(9, -2, 6, -2.5);
  ctx.quadraticCurveTo(4, 2, 2.2, -2.5);
  ctx.quadraticCurveTo(-1, 3, -3.5, -2.5);
  ctx.quadraticCurveTo(-7, -1, -8.5, -7);
  ctx.closePath();
  ctx.fill();
  setInk(ctx, 2.0 / Math.max(0.65, s));
  ctx.stroke();

  // Wooden rim
  ctx.fillStyle = PAL.wood;
  ctx.beginPath();
  ctx.roundRect(-9.5, -9.5, 19, 4.2, 2.1);
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

function drawPancakeStack(ctx, x, y, s = 1, rot = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(s, s);
  setInk(ctx, 2.3 / Math.max(0.65, s));

  // Plate
  ctx.fillStyle = PAL.white;
  ctx.beginPath();
  ctx.ellipse(0, 8, 15.5, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 2 fluffy pancake layers
  for (const py of [4.2, -0.5]) {
    ctx.fillStyle = PAL.furHi;
    ctx.beginPath();
    ctx.ellipse(0, py, 11.5, 3.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Honey drizzle + butter pat
  ctx.fillStyle = PAL.honeyBot;
  ctx.beginPath();
  ctx.ellipse(0, -1.8, 7.2, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PAL.earYellow;
  ctx.beginPath();
  ctx.roundRect(-3.6, -5.2, 7.2, 3.8, 1.1);
  ctx.fill();
  setInk(ctx, 1.8 / Math.max(0.65, s));
  ctx.stroke();

  ctx.restore();
}

function drawRilakkumaEye(ctx, x, y, mode, dir = 1) {
  ctx.save();
  ctx.translate(x, y);
  setInk(ctx, 2.4);
  ctx.strokeStyle = PAL.faceInk;
  if (mode === "open") {
    ctx.fillStyle = PAL.faceInk;
    ctx.beginPath();
    ctx.arc(0, 0, 3.05, 0, Math.PI * 2);
    ctx.fill();
  } else if (mode === "closed") {
    ctx.beginPath();
    ctx.arc(0, 0.6, 3.1, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else if (mode === "happy") {
    ctx.beginPath();
    ctx.arc(0, 1.8, 3.3, 1.15 * Math.PI, 1.85 * Math.PI);
    ctx.stroke();
  } else if (mode === "wink") {
    const s = dir > 0 ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(s * 3.1, -2.3);
    ctx.lineTo(-s * 2.0, 0.0);
    ctx.lineTo(s * 3.1, 2.3);
    ctx.stroke();
  }
  ctx.restore();
}

function traceRilakkumaArmPath(ctx, side, pose = "down") {
  const dir = side === "L" ? -1 : 1;
  const sx = dir * 11.2;
  const sy = 19.8;
  let tx = dir * 19.2;
  let ty = 34.4;

  if (pose === "wave") {
    tx = dir * 25.0;
    ty = 21.8;
  } else if (pose === "up") {
    tx = dir * 22.8;
    ty = 12.2;
  } else if (pose === "hug") {
    tx = dir * 8.0;
    ty = 30.0;
  } else if (pose === "reachOut") {
    tx = dir * 24.2;
    ty = 27.6;
  } else if (pose === "reachFront") {
    tx = dir * 9.5;
    ty = 28.5;
  } else if (pose === "typing") {
    tx = dir * 10.0;
    ty = 31.0;
  }

  // Continuous paw target in bear-local coordinates, also valid during a drag.
  if (pose && typeof pose === "object") {
    tx = pose.x;
    ty = pose.y;
  }
  const dx = tx - sx;
  const dy = ty - sy;
  const len = Math.max(8, Math.hypot(dx, dy));
  const ang = Math.atan2(dy, dx);
  const armR = 4.6;

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(ang);
  ctx.beginPath();
  ctx.moveTo(-1.0, -armR);
  ctx.lineTo(len - 4.0, -armR * 0.96);
  ctx.bezierCurveTo(len + 4.8, -armR * 0.85, len + 4.8, armR * 0.85, len - 4.0, armR * 0.96);
  ctx.lineTo(-1.0, armR);
  ctx.closePath();
  ctx.restore();
}

function drawRilakkumaFrontArm(ctx, side, pose) {
  if (pose === "hidden") return;
  ctx.save();
  traceRilakkumaArmPath(ctx, side, pose);
  ctx.fillStyle = PAL.fur;
  ctx.fill();
  setInk(ctx, 2.8);
  ctx.stroke();
  ctx.restore();
}

function traceRilakkumaBodyWithLegs(ctx, legPose = "stand") {
  ctx.beginPath();
  ctx.moveTo(-12.2, 16.5);
  ctx.lineTo(12.2, 16.5);

  if (legPose === "sit") {
    ctx.bezierCurveTo(16.6, 25.0, 17.6, 35.0, 15.2, 40.5);
    ctx.quadraticCurveTo(12.0, 43.2, 0, 43.2);
    ctx.quadraticCurveTo(-12.0, 43.2, -15.2, 40.5);
    ctx.bezierCurveTo(-17.6, 35.0, -16.6, 25.0, -12.2, 16.5);
    ctx.closePath();
    return;
  }

  if (legPose === "walk") {
    // Right leg slightly raised
    ctx.bezierCurveTo(15.6, 23.8, 16.6, 33.5, 15.4, 39.2);
    ctx.lineTo(14.5, 43.4);
    ctx.quadraticCurveTo(13.8, 44.8, 9.0, 44.8);
    ctx.quadraticCurveTo(4.2, 44.8, 3.4, 43.0);
    ctx.lineTo(2.8, 41.0);
    // Crotch arch
    ctx.quadraticCurveTo(0, 39.0, -2.8, 41.2);
    // Left leg planted
    ctx.lineTo(-3.3, 45.6);
    ctx.quadraticCurveTo(-4.0, 47.4, -8.8, 47.4);
    ctx.quadraticCurveTo(-13.6, 47.4, -14.4, 46.0);
    ctx.lineTo(-15.6, 40.5);
    ctx.bezierCurveTo(-16.6, 33.5, -15.6, 23.8, -12.2, 16.5);
    ctx.closePath();
    return;
  }

  if (legPose === "tiptoe") {
    ctx.bezierCurveTo(15.2, 23.8, 16.0, 33.5, 14.2, 40.2);
    ctx.lineTo(13.4, 46.8);
    ctx.quadraticCurveTo(12.6, 48.2, 8.0, 48.2);
    ctx.quadraticCurveTo(3.6, 48.2, 3.0, 46.2);
    ctx.lineTo(2.5, 41.0);
    ctx.quadraticCurveTo(0, 39.0, -2.5, 41.0);
    ctx.lineTo(-3.0, 46.2);
    ctx.quadraticCurveTo(-3.6, 48.2, -8.0, 48.2);
    ctx.quadraticCurveTo(-12.6, 48.2, -13.4, 46.8);
    ctx.lineTo(-14.2, 40.2);
    ctx.bezierCurveTo(-16.0, 33.5, -15.2, 23.8, -12.2, 16.5);
    ctx.closePath();
    return;
  }

  // Default "stand": seamless plush torso flowing into plump rounded bear legs
  ctx.bezierCurveTo(15.6, 23.8, 16.6, 33.5, 15.6, 40.5);
  ctx.lineTo(14.4, 46.0);
  ctx.quadraticCurveTo(13.6, 47.4, 8.8, 47.4);
  ctx.quadraticCurveTo(4.0, 47.4, 3.3, 45.6);
  ctx.lineTo(2.8, 41.2);
  ctx.quadraticCurveTo(0, 39.0, -2.8, 41.2);
  ctx.lineTo(-3.3, 45.6);
  ctx.quadraticCurveTo(-4.0, 47.4, -8.8, 47.4);
  ctx.quadraticCurveTo(-13.6, 47.4, -14.4, 46.0);
  ctx.lineTo(-15.6, 40.5);
  ctx.bezierCurveTo(-16.6, 33.5, -15.6, 23.8, -12.2, 16.5);
  ctx.closePath();
}

function traceRilakkumaHead(ctx) {
  ctx.beginPath();
  ctx.moveTo(0, -20.4);
  ctx.bezierCurveTo(16.8, -20.4, 26.6, -11.4, 26.6, 1.0);
  ctx.bezierCurveTo(26.6, 13.0, 17.4, 20.0, 0, 20.0);
  ctx.bezierCurveTo(-17.4, 20.0, -26.6, 13.0, -26.6, 1.0);
  ctx.bezierCurveTo(-26.6, -11.4, -16.8, -20.4, 0, -20.4);
  ctx.closePath();
}

/**
 * Renders Classic San-X Rilakkuma centered near (cx, cy).
 */
function drawRilakkuma(ctx, opts = {}) {
  const {
    cx = 76,
    cy = 67,
    sx = 1,
    sy = 1,
    rot = 0,
    headRot = 0,
    headY = 0,
    eyeL = "open",
    eyeR = "open",
    armL = "down",
    armR = "down",
    legPose = "stand",
    showBody = true,
    beforeBody = null,
    afterBody = null,
    frontProp = null,
    accentR = 0,
    faceX = 0,
    faceY = 0,
  } = opts;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.scale(sx, sy);

  if (beforeBody) beforeBody(ctx);

  if (showBody) {
    const isFrontArm = (p) => p === "hug" || p === "reachFront" || p === "typing";
    const sideArmL = armL !== "hidden" && !isFrontArm(armL);
    const sideArmR = armR !== "hidden" && !isFrontArm(armR);

    // 1. Unified 2-pass silhouette: outer ink stroke for body + legs + side arms (zero hip/shoulder seams!)
    ctx.save();
    setInk(ctx, 5.8);
    traceRilakkumaBodyWithLegs(ctx, legPose);
    ctx.stroke();
    if (sideArmL) {
      traceRilakkumaArmPath(ctx, "L", armL);
      ctx.stroke();
    }
    if (sideArmR) {
      traceRilakkumaArmPath(ctx, "R", armR);
      ctx.stroke();
    }

    // 2. Unified warm caramel fill over body + legs + side arms
    const bodyGrad = ctx.createLinearGradient(0, 16, 0, 47);
    bodyGrad.addColorStop(0, PAL.fur);
    bodyGrad.addColorStop(1, PAL.furShade);
    ctx.fillStyle = bodyGrad;
    traceRilakkumaBodyWithLegs(ctx, legPose);
    ctx.fill();

    ctx.fillStyle = PAL.fur;
    if (sideArmL) {
      traceRilakkumaArmPath(ctx, "L", armL);
      ctx.fill();
    }
    if (sideArmR) {
      traceRilakkumaArmPath(ctx, "R", armR);
      ctx.fill();
    }

    // 3. Subtle inner armpit crease line for hanging arms (matches reference front view)
    setInk(ctx, 2.5);
    if (sideArmL && armL === "down") {
      ctx.beginPath();
      ctx.moveTo(-14.6, 34.4);
      ctx.quadraticCurveTo(-13.8, 29.8, -13.6, 25.4);
      ctx.stroke();
    }
    if (sideArmR && armR === "down") {
      ctx.beginPath();
      ctx.moveTo(14.6, 34.4);
      ctx.quadraticCurveTo(13.8, 29.8, 13.6, 25.4);
      ctx.stroke();
    }

    // 4. Flush creamy-white oval belly patch (strictly NO dark outline)
    ctx.fillStyle = PAL.cream;
    ctx.beginPath();
    ctx.ellipse(0, 28.8, 8.6, 8.9, 0, 0, Math.PI * 2);
    ctx.fill();

    // 5. Cute rounded seated paws on lower front when sitting
    if (legPose === "sit") {
      setInk(ctx, 2.6);
      ctx.fillStyle = PAL.fur;
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(dir * 9.0, 41.5, 5.4, 3.9, dir * 0.16, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();

    if (isFrontArm(armL)) drawRilakkumaFrontArm(ctx, "L", armL);
    if (isFrontArm(armR)) drawRilakkumaFrontArm(ctx, "R", armR);

    if (afterBody) afterBody(ctx);
  }

  // 6. Plump Bear Head + Larger Flush-Crescent Sunny Yellow Inner Ears + Cream Muzzle + Nose & '人' Mouth
  ctx.save();
  ctx.translate(0, headY);
  ctx.rotate(headRot);

  // Round bear ears (large sunny yellow inner crescents flush against head contour)
  for (const dir of [-1, 1]) {
    const ex = dir * 20.6;
    const ey = -16.8;
    ctx.fillStyle = PAL.fur;
    setInk(ctx, 3.0);
    ctx.beginPath();
    ctx.arc(ex, ey, 9.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = PAL.earYellow;
    setInk(ctx, 2.2);
    ctx.beginPath();
    ctx.ellipse(ex - dir * 1.4, ey + 2.2, 6.2, 6.0, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Plump rounded caramel head
  traceRilakkumaHead(ctx);
  const headGrad = ctx.createRadialGradient(-6, -10, 4, 0, 0, 34);
  headGrad.addColorStop(0, PAL.furHi);
  headGrad.addColorStop(0.55, PAL.fur);
  headGrad.addColorStop(1, PAL.furShade);
  ctx.fillStyle = headGrad;
  ctx.fill();
  setInk(ctx, 3.0);
  ctx.stroke();

  // Flush creamy-white horizontal oval muzzle (strictly NO dark outline)
  ctx.fillStyle = PAL.cream;
  ctx.beginPath();
  ctx.ellipse(faceX, 6.4 + faceY, 8.6, 5.6, 0, 0, Math.PI * 2);
  ctx.fill();

  // Calm wide-set round dark cocoa eyes
  drawRilakkumaEye(ctx, -11.8 + faceX, 2.0 + faceY, eyeL, -1);
  drawRilakkumaEye(ctx, 11.8 + faceX, 2.0 + faceY, eyeR, 1);

  // Dark cocoa nose + unmistakable '人' bear mouth inside muzzle
  ctx.save();
  ctx.fillStyle = PAL.faceInk;
  ctx.beginPath();
  ctx.ellipse(faceX, 4.4 + faceY, 2.65, 1.95, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = PAL.faceInk;
  ctx.lineWidth = 2.25;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(faceX, 5.6 + faceY);
  ctx.lineTo(faceX, 7.4 + faceY);
  ctx.moveTo(faceX, 7.4 + faceY);
  ctx.quadraticCurveTo(faceX - 2.0, 9.0 + faceY, faceX - 4.3, 9.6 + faceY);
  ctx.moveTo(faceX, 7.4 + faceY);
  ctx.quadraticCurveTo(faceX + 2.0, 9.0 + faceY, faceX + 4.3, 9.6 + faceY);
  ctx.stroke();
  ctx.restore();

  if (accentR > 0) {
    drawMiniHeart(ctx, -23, -24, accentR, 0.9, PAL.berry);
  }

  ctx.restore();

  if (frontProp) frontProp(ctx);

  ctx.restore();
}

/* ========================= 17 ANIMATED STORY SCENES ========================= */

function drawStateRilakkuma(ctx, stateId, f) {
  const phase = (f / 8) * Math.PI * 2;
  const wave = Math.sin(phase);
  const cosWave = Math.cos(phase);
  const bounce = Math.abs(wave);
  const tickScale = 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(phase * 2));

  switch (stateId) {
    case "normal": {
      const winkNow = f === 3 || f === 4;
      const blinkNow = f === 6;
      drawThemedArrow(ctx, RILAKKUMA_CURSOR_THEME, 10, 8, 1.0);
      drawRilakkuma(ctx, {
        cx: 70,
        cy: 69 - bounce * 1.8,
        sx: 0.88,
        sy: 0.88,
        headRot: wave * 0.035,
        eyeL: blinkNow ? "closed" : "open",
        eyeR: blinkNow ? "closed" : winkNow ? "happy" : "open",
        armL: "wave",
        armR: "down",
        legPose: "sit",
        accentR: winkNow ? 3.2 : 0,
      });
      drawKiiroitori(ctx, 99, 93 - bounce * 1.6, 0.74, wave * 0.08);
      drawThemedTicks(ctx, 100, 28 - bounce * 1.5, 0.45 + wave * 0.14, PAL.honeyDeep, tickScale * 0.9);
      break;
    }

    case "help": {
      const badgeBob = -wave * 3.0;
      drawThemedArrow(ctx, RILAKKUMA_CURSOR_THEME, 10, 8, 0.98);
      drawRilakkuma(ctx, {
        cx: 69,
        cy: 69 - bounce * 1.5,
        sx: 0.87,
        sy: 0.87,
        headRot: -0.06 + wave * 0.04,
        armL: "reachFront",
        armR: "down",
        legPose: "sit",
        faceX: 1.4,
        faceY: -0.4,
      });
      drawKiiroitori(ctx, 99, 71 + badgeBob * 0.4, 0.7, -0.08 + wave * 0.08);
      drawThemedBadge(ctx, RILAKKUMA_CURSOR_THEME, 98, 36, "question", badgeBob, wave * 0.12, 1.0);
      break;
    }

    case "working": {
      const stir = wave * 2.8;
      const badgeBob = -wave * 2.0;
      drawThemedArrow(ctx, RILAKKUMA_CURSOR_THEME, 10, 8, 0.98);
      drawRilakkuma(ctx, {
        cx: 73,
        cy: 70 - bounce * 1.4,
        sx: 0.86,
        sy: 0.86,
        headRot: -0.04 + wave * 0.03,
        eyeL: f === 4 ? "happy" : "open",
        eyeR: f === 4 ? "happy" : "open",
        armL: "reachFront",
        armR: "down",
        legPose: "sit",
        faceX: 1.0,
        frontProp: (c) => {
          drawHoneyPot(c, -18, 35, 0.84, 0);
          c.save();
          c.translate(-16 + stir * 0.35, 22);
          c.rotate(-0.32 + wave * 0.1);
          setInk(c, 2.1);
          c.fillStyle = PAL.wood;
          c.beginPath();
          c.roundRect(-1.8, -9, 3.6, 16, 1.8);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.earYellow;
          c.beginPath();
          c.ellipse(0, 6.5, 4.0, 3.0, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      drawThemedBadge(ctx, RILAKKUMA_CURSOR_THEME, 98, 34, "clock", badgeBob, wave * 0.08, 0.96);
      break;
    }

    case "busy": {
      drawThemedSpinRing(ctx, RILAKKUMA_CURSOR_THEME, 64, 64, 43, f);
      drawRilakkuma(ctx, {
        cx: 63,
        cy: 63 - Math.sin(phase) * 1.0,
        sx: 0.65,
        sy: 0.65,
        rot: Math.sin(phase) * 0.04,
        eyeL: "closed",
        eyeR: "closed",
        armL: "hug",
        armR: "hug",
        legPose: "sit",
        beforeBody: (c) => {
          c.save();
          c.fillStyle = PAL.cushion;
          setInk(c, 2.5);
          c.beginPath();
          c.ellipse(1, 41, 25, 9, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      drawKiiroitori(ctx, 77, 43 - Math.abs(wave) * 1.0, 0.56, wave * 0.08);
      const zy = 41 - (f % 4) * 1.8;
      ctx.save();
      ctx.strokeStyle = PAL.ink;
      ctx.lineWidth = 1.9;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(86, zy - 3.5);
      ctx.lineTo(91, zy - 3.5);
      ctx.lineTo(86, zy + 1.5);
      ctx.lineTo(91, zy + 1.5);
      ctx.stroke();
      ctx.restore();
      break;
    }

    case "precision": {
      drawThemedCrosshair(ctx, RILAKKUMA_CURSOR_THEME, 38, 44, 21 + wave * 0.8, 0.9 + bounce * 0.22);
      drawKiiroitori(ctx, 38, 15 - Math.abs(wave) * 1.0, 0.58, wave * 0.08);
      drawRilakkuma(ctx, {
        cx: 79,
        cy: 69 - bounce * 1.5,
        sx: 0.86,
        sy: 0.86,
        headRot: -0.04 + wave * 0.03,
        armL: "reachFront",
        armR: "down",
        legPose: "sit",
        faceX: -1.6,
        faceY: -0.3,
      });
      drawMiniStar(ctx, 102, 26, 4.4 + bounce * 2.0, phase * 0.45, PAL.earYellow);
      break;
    }

    case "text": {
      drawThemedIBeam(ctx, RILAKKUMA_CURSOR_THEME, 30, 60, 42, wave * 0.08, f % 4 < 2 ? 1.0 : 0.0);
      drawRilakkuma(ctx, {
        cx: 72,
        cy: 70 - bounce * 1.5,
        sx: 0.87,
        sy: 0.87,
        headRot: wave * 0.04,
        eyeL: f === 5 ? "happy" : "open",
        eyeR: f === 5 ? "happy" : "open",
        armL: "reachOut",
        armR: "down",
        legPose: "sit",
        faceX: -0.8 + wave * 1.2,
      });
      drawKiiroitori(ctx, 99, 91 - bounce * 1.4, 0.7, wave * 0.1);
      drawMiniStar(ctx, 99, 26, 4.2 + Math.abs(cosWave) * 2.0, phase * 0.35, PAL.earYellow);
      break;
    }

    case "handwriting": {
      const drawWobble = Math.sin(phase * 2) * 0.11;
      const press = Math.abs(Math.sin(phase * 2)) * 1.4;
      drawThemedPen(ctx, RILAKKUMA_CURSOR_THEME, 10, 10, drawWobble, press, phase);
      drawRilakkuma(ctx, {
        cx: 74,
        cy: 69 - bounce * 1.6,
        sx: 0.87,
        sy: 0.87,
        headRot: -0.04 + wave * 0.04,
        armL: "reachFront",
        armR: "down",
        legPose: "sit",
        faceX: -1.5,
        faceY: -0.4,
      });
      drawKiiroitori(ctx, 100, 91 - bounce * 1.4, 0.7, -wave * 0.1);
      drawThemedTicks(ctx, 99, 27 - bounce * 1.6, 0.5, PAL.honeyDeep, tickScale * 0.88);
      break;
    }

    case "unavailable": {
      const shake = Math.sin(phase * 2) * 1.8;
      drawThemedProhibition(ctx, RILAKKUMA_CURSOR_THEME, 38 + shake, 44, 20, shake * 0.05);
      drawRilakkuma(ctx, {
        cx: 80 + shake * 0.4,
        cy: 68,
        sx: 0.86,
        sy: 0.86,
        headRot: Math.sin(phase * 2) * 0.06,
        eyeL: "closed",
        eyeR: "closed",
        armL: "hug",
        armR: "hug",
        legPose: "sit",
        frontProp: (c) => {
          c.save();
          c.fillStyle = PAL.cushion;
          setInk(c, 2.2);
          c.beginPath();
          c.roundRect(-12, 23, 24, 15, 6);
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      drawKiiroitori(ctx, 100, 34 - Math.abs(shake) * 1.2, 0.68, shake * 0.12);
      break;
    }

    case "vertical": {
      const dy = wave * 2.4;
      drawThemedDoubleArrow(ctx, RILAKKUMA_CURSOR_THEME, 30, 62, Math.PI / 2, 43 + wave * 2.8);
      drawRilakkuma(ctx, {
        cx: 73,
        cy: 67 - dy,
        sx: 0.88,
        sy: 0.88,
        rot: 0.03,
        headRot: -0.04,
        eyeL: f === 3 || f === 4 ? "happy" : "open",
        eyeR: "open",
        armL: "up",
        armR: "down",
        legPose: "tiptoe",
      });
      drawKiiroitori(ctx, 100, 91 - dy * 0.6, 0.7, -wave * 0.08);
      break;
    }

    case "horizontal": {
      const slideX = wave * 3.5;
      const barX = 64 + slideX * 0.4;
      drawRilakkuma(ctx, {
        cx: 60 + slideX * 0.55,
        cy: 47 - Math.abs(Math.sin(phase * 2)) * 1.0,
        sx: 0.78,
        sy: 0.78,
        rot: -0.06 + wave * 0.03,
        headRot: wave * 0.04,
        eyeL: f === 4 ? "closed" : "happy",
        eyeR: f === 4 ? "closed" : "open",
        armL: "hidden",
        armR: "hidden",
        legPose: "sit",
        faceX: wave * 1.1,
      });
      drawThemedDoubleArrow(ctx, RILAKKUMA_CURSOR_THEME, barX, 86, 0, 44 + cosWave * 2.0);
      drawBearMittenPaw(ctx, barX - 18, 84, 0.14, 0.82);
      drawBearMittenPaw(ctx, barX + 12, 84, -0.14, 0.82);
      drawKiiroitori(ctx, barX + 27, 72 - Math.abs(wave) * 1.3, 0.66, wave * 0.1);
      break;
    }

    case "diagonal1": {
      const d = wave;
      drawThemedDoubleArrow(ctx, RILAKKUMA_CURSOR_THEME, 38, 44, Math.PI / 4, 26 + d * 2.2);
      drawRilakkuma(ctx, {
        cx: 79 - d * 1.8,
        cy: 68 - d * 1.8,
        sx: 0.86,
        sy: 0.86,
        rot: -0.06 + d * 0.04,
        headRot: -0.04,
        armL: "reachFront",
        armR: "down",
        legPose: "sit",
        frontProp: (c) => drawHoneyPot(c, -18, 34, 0.78, -0.15),
      });
      drawKiiroitori(ctx, 99, 34 - d * 1.5, 0.66, wave * 0.12);
      break;
    }

    case "diagonal2": {
      const d = wave;
      drawThemedDoubleArrow(ctx, RILAKKUMA_CURSOR_THEME, 38, 44, -Math.PI / 4, 26 + d * 2.2);
      drawRilakkuma(ctx, {
        cx: 79 + d * 1.8,
        cy: 68 - d * 1.8,
        sx: 0.86,
        sy: 0.86,
        rot: 0.05 - d * 0.04,
        headRot: 0.04,
        armL: "reachOut",
        armR: "up",
        legPose: "sit",
      });
      drawKiiroitori(ctx, 100, 92 - Math.abs(d) * 1.4, 0.68, -wave * 0.12);
      drawMiniStar(ctx, 99, 25, 4.4 + bounce * 2.0, -phase * 0.5, PAL.honeyBot);
      break;
    }

    case "move": {
      const stepBob = Math.abs(Math.sin(phase * 2)) * 1.6;
      drawThemedMoveArrows(ctx, RILAKKUMA_CURSOR_THEME, 38, 44, 21.5 + wave * 1.8);
      drawKiiroitori(ctx, 38, 15 - Math.abs(wave) * 1.0, 0.58, wave * 0.08);
      drawRilakkuma(ctx, {
        cx: 80,
        cy: 67 - stepBob,
        sx: 0.86,
        sy: 0.86,
        headRot: -0.04 + wave * 0.04,
        armL: "reachFront",
        armR: "reachFront",
        legPose: "walk",
        faceX: -1.2,
        frontProp: (c) => drawPancakeStack(c, -2, 33, 0.82, wave * 0.05),
      });
      drawThemedTicks(ctx, 102, 24 - stepBob * 0.7, 0.45, PAL.berry, tickScale * 0.84);
      break;
    }

    case "alternate": {
      const jump = Math.abs(wave);
      const arrowY = 14 - jump * 2.2;
      drawThemedUpArrow(ctx, RILAKKUMA_CURSOR_THEME, 42, arrowY, 44.5);
      drawKiiroitori(ctx, 20, 72 - jump * 2.0, 0.72, 0.12);
      drawRilakkuma(ctx, {
        cx: 80,
        cy: 68 - jump * 2.5,
        sx: 0.86,
        sy: 0.86,
        headRot: wave * 0.04,
        eyeL: "happy",
        eyeR: "happy",
        armL: "up",
        armR: "wave",
        legPose: "sit",
      });
      drawMiniStar(ctx, 107, 30 + wave * 2.0, 4.0 + (1 - jump) * 1.8, -phase * 0.45, PAL.honeyBot);
      break;
    }

    case "link": {
      const clickWave = Math.max(0, Math.sin(phase * 2)) * 1.4;
      const burst = f === 2 || f === 3 ? 1.0 : 0;
      drawThemedPointingHand(ctx, RILAKKUMA_CURSOR_THEME, 32, 12, clickWave, burst);
      drawRilakkuma(ctx, {
        cx: 76,
        cy: 68 - bounce * 1.6,
        sx: 0.87,
        sy: 0.87,
        headRot: -0.05 + wave * 0.04,
        eyeL: "happy",
        eyeR: "happy",
        armL: "hug",
        armR: "hug",
        legPose: "sit",
        faceX: -1.0,
        frontProp: (c) => drawKiiroitori(c, 1, 31, 0.78, wave * 0.08),
      });
      drawMiniHeart(ctx, 99, 32 - bounce * 2.8, 4.8, 1.0, PAL.berry, true);
      break;
    }

    case "pin": {
      const hop = Math.abs(wave);
      const pinSq = hop < 0.25 ? 0.88 : 1 + hop * 0.08;
      const pinBob = -hop * 5.2;
      drawThemedArrow(ctx, RILAKKUMA_CURSOR_THEME, 10, 8, 0.98);
      drawRilakkuma(ctx, {
        cx: 68,
        cy: 69 - bounce * 1.5,
        sx: 0.87,
        sy: 0.87,
        headRot: 0.03 + hop * 0.04,
        armL: "reachFront",
        armR: "down",
        legPose: "sit",
        faceX: 1.4,
        faceY: -0.4,
      });
      drawKiiroitori(ctx, 98, 70, 0.72, wave * 0.08);
      drawThemedBadge(ctx, RILAKKUMA_CURSOR_THEME, 98, 39, "pin", pinBob, wave * 0.12, pinSq);
      break;
    }

    case "person":
    default: {
      const u = f / 8;
      const flash = f === 3 || f === 4;
      const heartY = 54 - u * 9;
      const heartR = 2.0 + Math.sin(u * Math.PI) * 3.4;
      drawThemedArrow(ctx, RILAKKUMA_CURSOR_THEME, 10, 8, 0.98);
      drawRilakkuma(ctx, {
        cx: 69,
        cy: 69 - bounce * 1.6,
        sx: 0.87,
        sy: 0.87,
        headRot: wave * 0.04,
        eyeL: flash ? "happy" : "open",
        eyeR: "open",
        armL: "reachFront",
        armR: "reachFront",
        legPose: "sit",
        frontProp: (c) => {
          c.save();
          c.translate(0, 31);
          setInk(c, 2.3);
          c.fillStyle = PAL.honeySoft;
          c.beginPath();
          c.roundRect(-12, -7.5, 24, 15.5, 4.2);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.white;
          c.beginPath();
          c.arc(0, 0.5, 5.6, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.fur;
          c.beginPath();
          c.arc(0, 0.5, 3.0, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = flash ? PAL.earYellow : PAL.honeyBot;
          c.beginPath();
          c.roundRect(-9.5, -10.5, 5.5, 3.2, 1.4);
          c.fill();
          c.stroke();
          if (flash) {
            drawMiniStar(c, -8, -16, 4.8, 0, PAL.earYellow);
          }
          c.restore();
        },
      });
      drawThemedBadge(ctx, RILAKKUMA_CURSOR_THEME, 97, 33, "person", wave * 2.0, wave * 0.09, 0.94);
      drawKiiroitori(ctx, 98, 70 - bounce * 1.2, 0.68, -wave * 0.08);
      drawMiniHeart(ctx, 111 + wave * 1.4, heartY, heartR, 1.0, PAL.berry, true);
      break;
    }
  }
}

/* ========================= PUBLIC RENDERING API ========================= */

/**
 * Draws a single frame of a given Rilakkuma cursor state onto any 2D canvas context
 * in straight alpha, keeping the cocoa contour and no outer white halo.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} stateId
 * @param {number} frameIndex  0..7
 * @param {number} sizePx      Output square size in pixels
 */
export function drawRilakkumaCursorFrame(ctx, stateId, frameIndex, sizePx = 128) {
  const f = ((frameIndex % 8) + 8) % 8;
  renderStickerFrame(ctx, sizePx, (sCtx) => drawStateRilakkuma(sCtx, stateId, f), PAL.white);
}

export { drawRilakkuma, drawPancakeStack };
