// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 2D vector animation renderer for the Santa Naiwa ("圣诞奶蛙") 17-state
 * animated cursor pack (鹅蛋黄 × 圣诞红 × 暖奶白).
 *
 * Signature read at 32px: egg-yolk yellow egg head without ears or snout,
 * sage-green eye rings with glossy black side-glancing pupils, a flat calm
 * mouth, a three-lobe cloud beard, a crimson felt Santa hat with a cream
 * brim and swinging pom-pom, a red coat over a cream belly with a black and
 * gold belt, olive-brown frog paws and a plump red gift sack.
 *
 * Virtual coordinate system: 128 × 128. Each state loops over 8 keyframes.
 */

import {
  renderStateVerticalStripPngBase64 as renderStripShared,
  renderStateFramesPngBase64 as renderFramesShared,
  buildCursorPackPayloadAsync,
} from "./pack-builder.js";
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
  drawThemedStar,
  drawThemedTicks,
  drawCharmMini,
  drawMiniSantaHat,
  drawCleanMittenPaw,
} from "./cursor-kit.js";

const PAL = {
  ink: "#4A2A18",
  skin: "#FFCF3D",
  skinHi: "#FFE27A",
  skinShade: "#F2B42A",
  belly: "#F2DFC4",
  iris: "#8AB26B",
  irisHi: "#B2CC96",
  pupil: "#17120E",
  white: "#FFFFFF",
  paw: "#6E5A3A",
  pawShade: "#5C4A2E",
  hat: "#B51F22",
  hatHi: "#D2413A",
  coat: "#B8242A",
  coatShade: "#951B20",
  fur: "#F7EEE2",
  furShade: "#E6D8C6",
  belt: "#231D1A",
  buckle: "#D9A438",
  sack: "#C83E32",
  sackShade: "#A22B24",
  giftMoss: "#6B8E3D",
  giftCream: "#F7EBD5",
  gold: "#E8B64A",
  paper: "#FDF6F0",
};

const NAIWA_CURSOR_THEME = {
  style: "festive",
  charm: "gift",
  ink: PAL.ink,
  white: PAL.white,
  top: "#FFF3C4",
  mid: "#FFD95A",
  bot: "#F2B42A",
  accent: PAL.sack,
  accentHi: "#FFE38A",
  coral: PAL.sack,
  sparkle: PAL.gold,
  hatRed: PAL.hat,
  fur: PAL.fur,
  giftMoss: PAL.giftMoss,
};

/** Olive-brown frog-paw variant of the theme for the Link pointing hand. */
const NAIWA_PAW_THEME = {
  ...NAIWA_CURSOR_THEME,
  top: "#B39466",
  mid: "#8C7550",
  bot: "#6E5A3A",
  white: "#D9C6A2",
};

const INK_W = 3.2;

function setInk(ctx, w = INK_W) {
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = w;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
}

/* ========================= SANTA NAIWA ANATOMY ========================= */

function drawFeet(ctx, legPose) {
  if (legPose === "hidden") return;
  const liftL = legPose === "stepA" ? 2.6 : legPose === "hop" ? 1.6 : 0;
  const liftR = legPose === "stepB" ? 2.6 : legPose === "hop" ? 1.6 : 0;
  for (const [side, lift] of [[-1, liftL], [1, liftR]]) {
    const x = side * 9;
    const y = 44 - lift;
    ctx.fillStyle = PAL.skin;
    ctx.beginPath();
    ctx.roundRect(x - 4.4, 36, 8.8, y - 36, 3);
    ctx.fill();
    setInk(ctx, 2.6);
    ctx.stroke();
    ctx.fillStyle = PAL.paw;
    ctx.beginPath();
    ctx.ellipse(x + side * 1.6, y, 6.8, 3.2, 0, 0, Math.PI * 2);
    ctx.fill();
    setInk(ctx, 2.6);
    ctx.stroke();
  }
}

function coatPath(ctx) {
  ctx.beginPath();
  ctx.moveTo(-13, 9);
  ctx.bezierCurveTo(-20.5, 13, -23.5, 25, -21.5, 33);
  ctx.bezierCurveTo(-20, 39, -12, 41.5, 0, 41.5);
  ctx.bezierCurveTo(12, 41.5, 20, 39, 21.5, 33);
  ctx.bezierCurveTo(23.5, 25, 20.5, 13, 13, 9);
  ctx.closePath();
}

function drawCoat(ctx) {
  coatPath(ctx);
  const g = ctx.createLinearGradient(-20, 10, 20, 40);
  g.addColorStop(0, PAL.coat);
  g.addColorStop(1, PAL.coatShade);
  ctx.fillStyle = g;
  ctx.fill();

  ctx.save();
  coatPath(ctx);
  ctx.clip();
  // Open coat front: warm cream belly framed by fluffy fur trim
  ctx.fillStyle = PAL.belly;
  ctx.beginPath();
  ctx.ellipse(0, 25, 10.5, 12.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = PAL.fur;
  ctx.lineWidth = 4.2;
  ctx.stroke();
  ctx.strokeStyle = PAL.furShade;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.ellipse(0, 25, 12.6, 14.6, 0, 0.2, Math.PI - 0.2);
  ctx.stroke();
  // Black belt + gold buckle
  ctx.fillStyle = PAL.belt;
  ctx.fillRect(-26, 29.4, 52, 5.4);
  ctx.fillStyle = PAL.buckle;
  ctx.beginPath();
  ctx.roundRect(-4.2, 28.2, 8.4, 7.8, 1.6);
  ctx.fill();
  ctx.fillStyle = PAL.belt;
  ctx.fillRect(-1.9, 30.4, 3.8, 3.4);
  // Hem fur band
  ctx.fillStyle = PAL.fur;
  ctx.fillRect(-26, 37.6, 52, 6);
  ctx.restore();

  coatPath(ctx);
  setInk(ctx, INK_W);
  ctx.stroke();
}

/**
 * Sleeve + cream cuff + olive-brown frog paw. `angle` is measured from
 * straight down, positive = away from the body.
 */
function drawArm(ctx, side, angle, len = 15, pawRot = 0) {
  if (angle == null) return;
  const sx = side * 14.5;
  const sy = 14;
  const ex = sx + side * Math.sin(angle) * len;
  const ey = sy + Math.cos(angle) * len;
  ctx.save();
  ctx.lineCap = "round";
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = 10.6;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(ex, ey);
  ctx.stroke();
  ctx.strokeStyle = PAL.coat;
  ctx.lineWidth = 7.4;
  ctx.stroke();
  const ux = (ex - sx) / len;
  const uy = (ey - sy) / len;
  ctx.fillStyle = PAL.fur;
  setInk(ctx, 2.2);
  ctx.beginPath();
  ctx.ellipse(ex, ey, 5.0, 3.6, Math.atan2(uy, ux) + Math.PI / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  drawFrogPaw(ctx, ex + ux * 4.2, ey + uy * 4.2, Math.atan2(uy, ux) - Math.PI / 2 + pawRot);
  ctx.restore();
}

function drawFrogPaw(ctx, x, y, rot = 0, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(scale, scale);
  drawCleanMittenPaw(ctx, 0, 0, 0, {
    fill: PAL.paw,
    shade: PAL.pawShade,
    ink: PAL.ink,
    rx: 4.2,
    ry: 3.8,
    lineW: 2.2,
  });
  // three tiny frog toes
  ctx.fillStyle = PAL.paw;
  setInk(ctx, 1.6);
  for (const tx of [-2.6, 0, 2.6]) {
    ctx.beginPath();
    ctx.arc(tx, 3.4, 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function headPath(ctx) {
  ctx.beginPath();
  ctx.moveTo(0, -24);
  ctx.bezierCurveTo(12, -24, 18.6, -13, 18.6, -2);
  ctx.bezierCurveTo(18.6, 9, 10.8, 14, 0, 14);
  ctx.bezierCurveTo(-10.8, 14, -18.6, 9, -18.6, -2);
  ctx.bezierCurveTo(-18.6, -13, -12, -24, 0, -24);
  ctx.closePath();
}

function drawHead(ctx) {
  headPath(ctx);
  const g = ctx.createRadialGradient(-6, -10, 2, 0, -2, 22);
  g.addColorStop(0, PAL.skinHi);
  g.addColorStop(0.55, PAL.skin);
  g.addColorStop(1, PAL.skinShade);
  ctx.fillStyle = g;
  ctx.fill();
  setInk(ctx, INK_W);
  ctx.stroke();
}

function drawEye(ctx, x, y, type, lookX, lookY) {
  if (type === "happy" || type === "closed") {
    setInk(ctx, 2.4);
    ctx.beginPath();
    if (type === "happy") ctx.arc(x, y + 1.4, 3.8, Math.PI * 1.1, Math.PI * 1.9);
    else {
      ctx.moveTo(x - 3.8, y + 0.4);
      ctx.quadraticCurveTo(x, y + 2.6, x + 3.8, y + 0.4);
    }
    ctx.stroke();
    return;
  }
  const r = type === "wide" ? 6.2 : 5.7;
  ctx.fillStyle = PAL.iris;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  setInk(ctx, 1.9);
  ctx.stroke();
  ctx.fillStyle = PAL.irisHi;
  ctx.beginPath();
  ctx.arc(x - 1.6, y - 1.8, r * 0.42, 0, Math.PI * 2);
  ctx.fill();

  const pr = type === "wide" ? 3.8 : 3.4;
  const px = x + lookX * 1.9;
  const py = y + lookY * 1.6;
  ctx.fillStyle = PAL.pupil;
  ctx.beginPath();
  ctx.arc(px, py, pr, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PAL.white;
  ctx.beginPath();
  ctx.arc(px - 1.2, py - 1.3, 1.25, 0, Math.PI * 2);
  ctx.fill();

  if (type === "deadpan") {
    // Calm half-lid: flat skin cap with a straight ink lid line
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r + 1.2, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = PAL.skin;
    ctx.fillRect(x - r - 2, y - r - 2, r * 2 + 4, r * 0.85 + 2);
    ctx.restore();
    setInk(ctx, 2.0);
    ctx.beginPath();
    ctx.moveTo(x - r, y - r * 0.15);
    ctx.lineTo(x + r, y - r * 0.15);
    ctx.stroke();
  }
}

function drawMouth(ctx, type) {
  setInk(ctx, 1.9);
  ctx.beginPath();
  if (type === "o") {
    ctx.fillStyle = "#7A3A26";
    ctx.ellipse(0, 4.6, 1.9, 2.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    return;
  }
  if (type === "smile") {
    ctx.moveTo(-4, 3.6);
    ctx.quadraticCurveTo(0, 6.2, 4, 3.6);
  } else if (type === "wavy") {
    ctx.moveTo(-4.4, 4.4);
    ctx.lineTo(-2.2, 3.4);
    ctx.lineTo(0, 4.4);
    ctx.lineTo(2.2, 3.4);
    ctx.lineTo(4.4, 4.4);
  } else {
    ctx.moveTo(-4, 4.2);
    ctx.quadraticCurveTo(0, 4.8, 4, 4.0);
  }
  ctx.stroke();
}

const BEARD_LOBES = [
  [-7.6, 10.2, 5.0],
  [0, 12.6, 5.6],
  [7.6, 10.2, 5.0],
];

function drawBeard(ctx, puff = 0) {
  const lobes = BEARD_LOBES.map(([x, y, r]) => [x, y + puff * 0.4, r + puff * 0.3]);
  ctx.fillStyle = PAL.ink;
  for (const [x, y, r] of lobes) {
    ctx.beginPath();
    ctx.arc(x, y, r + 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.ellipse(0, 7.6, 12.6, 4.0, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = PAL.fur;
  for (const [x, y, r] of lobes) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.ellipse(0, 7.6, 11.0, 2.6, 0, 0, Math.PI * 2);
  ctx.fill();
  // cloud seam curls
  ctx.strokeStyle = PAL.furShade;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.arc(-3.8, 12.4, 2.6, 0.3, 1.9);
  ctx.moveTo(6.4, 12.4);
  ctx.arc(3.8, 12.4, 2.6, 0.3, 1.9);
  ctx.stroke();
}

function drawHat(ctx, sway = 0, squash = 0) {
  const tipX = 15.5 + sway * 3.6;
  const tipY = -40 + Math.abs(sway) * 1.4 + squash * 2;
  ctx.beginPath();
  ctx.moveTo(-14.5, -17);
  ctx.bezierCurveTo(-12.5, -31, 1.5, -41.5, tipX, tipY);
  ctx.bezierCurveTo(10 + sway * 1.4, -33, 12.5, -25, 14.5, -17);
  ctx.closePath();
  const g = ctx.createLinearGradient(-12, -34, 12, -14);
  g.addColorStop(0, PAL.hatHi);
  g.addColorStop(1, PAL.hat);
  ctx.fillStyle = g;
  ctx.fill();
  setInk(ctx, INK_W);
  ctx.stroke();
  // felt crease
  ctx.strokeStyle = "#8E161A";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(3, -22);
  ctx.quadraticCurveTo(6, -28, 10 + sway * 1.4, -33);
  ctx.stroke();

  // puffy brim
  ctx.lineCap = "round";
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = 10.8;
  ctx.beginPath();
  ctx.moveTo(-16.6, -15.6);
  ctx.quadraticCurveTo(0, -23.4, 16.6, -15.6);
  ctx.stroke();
  ctx.strokeStyle = PAL.fur;
  ctx.lineWidth = 7.6;
  ctx.stroke();
  ctx.strokeStyle = PAL.furShade;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(-12, -15);
  ctx.quadraticCurveTo(0, -20.4, 12, -15);
  ctx.stroke();

  // swinging pom-pom
  ctx.fillStyle = PAL.fur;
  setInk(ctx, 2.6);
  ctx.beginPath();
  ctx.arc(tipX + 1, tipY + 1, 4.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = PAL.white;
  ctx.beginPath();
  ctx.arc(tipX - 0.6, tipY - 0.6, 1.5, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Plump red gift sack; neck/tie at (x, y), body hangs below.
 */
function drawSack(ctx, x, y, scale = 1, rot = 0, squeeze = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(scale * (1 + squeeze * 0.06), scale * (1 - squeeze * 0.05));
  // gifts peeking out
  ctx.fillStyle = PAL.giftMoss;
  setInk(ctx, 2.2);
  ctx.beginPath();
  ctx.roundRect(-8.5, -9.5, 8.4, 8.6, 1.4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = PAL.giftCream;
  ctx.fillRect(-5.4, -9.0, 2.2, 7.8);
  ctx.fillStyle = PAL.giftCream;
  ctx.beginPath();
  ctx.roundRect(-1, -11.5, 9, 10.4, 1.4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = PAL.sack;
  ctx.fillRect(2.4, -11, 2.2, 9.6);
  ctx.beginPath();
  ctx.ellipse(1.8, -12.6, 2.4, 1.6, 0.4, 0, Math.PI * 2);
  ctx.ellipse(5.2, -12.6, 2.4, 1.6, -0.4, 0, Math.PI * 2);
  ctx.fill();
  setInk(ctx, 1.6);
  ctx.stroke();

  // sack body
  ctx.beginPath();
  ctx.moveTo(-7, 0);
  ctx.bezierCurveTo(-17, 4, -18, 22, -6, 25);
  ctx.bezierCurveTo(2, 27, 16, 25, 16, 13);
  ctx.bezierCurveTo(16, 5, 11, 1, 7, 0);
  ctx.quadraticCurveTo(0, -2.4, -7, 0);
  ctx.closePath();
  const g = ctx.createLinearGradient(-14, 2, 14, 24);
  g.addColorStop(0, PAL.sack);
  g.addColorStop(1, PAL.sackShade);
  ctx.fillStyle = g;
  ctx.fill();
  setInk(ctx, INK_W);
  ctx.stroke();
  // soft felt fold + gloss
  ctx.strokeStyle = "#7E1F1A";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(2, 4);
  ctx.quadraticCurveTo(5, 12, 2, 20);
  ctx.stroke();
  ctx.strokeStyle = "#E0675A";
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(-6, 12, 6, Math.PI * 1.05, Math.PI * 1.45);
  ctx.stroke();
  // cinch tie
  ctx.fillStyle = PAL.sackShade;
  setInk(ctx, 2.2);
  ctx.beginPath();
  ctx.roundRect(-7.5, -1.6, 15, 4, 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/**
 * Draws Santa Naiwa with head center at (cx, cy).
 */
function drawNaiwa(ctx, opts = {}) {
  const {
    cx = 76,
    cy = 72,
    s = 0.8,
    rot = 0,
    armL = 0.35,
    armR = 0.35,
    armLLen = 15,
    armRLen = 15,
    legPose = "stand",
    eyeL = "open",
    eyeR = "open",
    lookX = -0.7,
    lookY = -0.4,
    mouth = "flat",
    hatSway = 0,
    hatSquash = 0,
    sack = null,
    beforeBody = null,
    afterFace = null,
    beardPuff = 0,
    squash = 0,
  } = opts;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.scale(s * (1 + squash * 0.05), s * (1 - squash * 0.05));

  if (sack) drawSack(ctx, sack.x, sack.y, sack.s || 1, sack.rot || 0, sack.squeeze || 0);
  if (beforeBody) beforeBody(ctx);

  drawFeet(ctx, legPose);
  drawCoat(ctx);
  drawArm(ctx, -1, armL, armLLen);
  drawArm(ctx, 1, armR, armRLen);
  drawHead(ctx);
  drawEye(ctx, -8.2, -5.2, eyeL, lookX, lookY);
  drawEye(ctx, 8.2, -5.2, eyeR, lookX, lookY);
  drawMouth(ctx, mouth);
  drawBeard(ctx, beardPuff);
  drawHat(ctx, hatSway, hatSquash);

  if (afterFace) afterFace(ctx);
  ctx.restore();
}

/* Front-held props (drawn in Naiwa local space, after the face) */

function heldPaws(ctx, lx, ly, rx, ry) {
  drawFrogPaw(ctx, lx, ly, 0.5);
  drawFrogPaw(ctx, rx, ry, -0.5);
}

function drawGiftBox(ctx, x, y, w, h, rot = 0, box = PAL.giftMoss, ribbon = PAL.sack) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.fillStyle = box;
  setInk(ctx, 2.6);
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = ribbon;
  ctx.fillRect(-1.6, -h / 2 + 1, 3.2, h - 2);
  ctx.fillRect(-w / 2 + 1, -1.4, w - 2, 2.8);
  ctx.beginPath();
  ctx.ellipse(-3.2, -h / 2 - 1.8, 3.4, 2.2, 0.4, 0, Math.PI * 2);
  ctx.fill();
  setInk(ctx, 1.8);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(3.2, -h / 2 - 1.8, 3.4, 2.2, -0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawWishList(ctx, x, y, rot = 0, lines = 3) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.fillStyle = PAL.paper;
  setInk(ctx, 2.4);
  ctx.beginPath();
  ctx.roundRect(-11, -8, 22, 16, 2.4);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = PAL.sack;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let i = 0; i < lines; i++) {
    const ly = -4 + i * 4;
    ctx.moveTo(-7, ly);
    ctx.lineTo(i === lines - 1 ? 1 : 7, ly);
  }
  ctx.stroke();
  ctx.restore();
}

function drawSnowDot(ctx, x, y, r = 2.4) {
  ctx.fillStyle = PAL.fur;
  setInk(ctx, 1.6);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

/* ========================= ALL 17 STATE CHOREOGRAPHIES ========================= */

function drawStateNaiwa(ctx, stateId, f) {
  const T = NAIWA_CURSOR_THEME;
  const phase = (f / 8) * Math.PI * 2;
  const wave = Math.sin(phase);
  const cosWave = Math.cos(phase);
  const bounce = Math.abs(wave);
  const blink = f === 5;
  const tickScale = 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(phase * 2));
  const step = f % 2 === 0 ? "stepA" : "stepB";

  switch (stateId) {
    case "normal": {
      drawThemedArrow(ctx, T, 10, 8, 1.0);
      drawNaiwa(ctx, {
        cx: 74,
        cy: 74 - bounce * 1.8,
        rot: wave * 0.05,
        armL: 2.3 + wave * 0.3,
        armR: 0.9,
        armRLen: 13,
        eyeL: blink ? "closed" : "open",
        eyeR: blink ? "closed" : "open",
        lookX: -0.8,
        lookY: -0.5,
        hatSway: wave,
        legPose: step,
        sack: { x: 25, y: -6, s: 1.12, rot: 0.38 + wave * 0.05 },
      });
      drawThemedTicks(ctx, 104, 34 - bounce * 1.4, 0.45 + wave * 0.12, PAL.gold, tickScale);
      break;
    }

    case "help": {
      drawThemedArrow(ctx, T, 10, 8, 0.98);
      drawNaiwa(ctx, {
        cx: 72,
        cy: 75 - bounce * 1.2,
        rot: -0.12 + wave * 0.05,
        armL: 2.75,
        armLLen: 13,
        armR: 0.3,
        eyeL: "open",
        eyeR: blink ? "closed" : "wide",
        lookX: 0.8,
        lookY: -0.8,
        mouth: "o",
        hatSway: -0.6 + wave * 0.5,
        sack: { x: 25, y: -6, s: 1.12, rot: 0.38 },
      });
      drawThemedBadge(ctx, T, 104, 34, "question", -wave * 3, wave * 0.16, 0.96);
      break;
    }

    case "working": {
      const shake = Math.sin(phase * 2);
      drawThemedArrow(ctx, T, 10, 8, 0.98);
      drawNaiwa(ctx, {
        cx: 74,
        cy: 73 - bounce * 1.2,
        armL: null,
        armR: null,
        lookX: 0.2,
        lookY: 0.9,
        mouth: "flat",
        hatSway: shake * 0.6,
        afterFace: (c) => {
          drawGiftBox(c, shake * 2, 27, 18, 13, shake * 0.12);
          heldPaws(c, -10 + shake * 2, 29, 10 + shake * 2, 29);
        },
      });
      drawThemedBadge(ctx, T, 104, 36, "clock", -wave * 2, wave * 0.1, 0.94);
      break;
    }

    case "busy": {
      drawThemedSpinRing(ctx, T, 64, 64, 43, f);
      drawNaiwa(ctx, {
        cx: 64 + wave * 1.4,
        cy: 60 - Math.abs(Math.sin(phase * 2)) * 1.8,
        s: 0.6,
        rot: wave * 0.12,
        armL: 1.6 + wave * 0.5,
        armR: null,
        eyeL: "wide",
        eyeR: "wide",
        lookX: wave,
        lookY: 0,
        mouth: "wavy",
        hatSway: -wave * 1.4,
        legPose: step,
        afterFace: (c) => {
          drawSack(c, 25 + wave * 3, 9, 0.78, wave * 0.35, bounce);
          drawFrogPaw(c, 23 + wave * 3, 8, -0.4);
        },
      });
      break;
    }

    case "precision": {
      drawThemedCrosshair(ctx, T, 38, 44, 21 + wave * 0.8, 0.9 + bounce * 0.22);
      drawNaiwa(ctx, {
        cx: 84,
        cy: 74 - bounce * 1.4,
        armL: 2.2,
        armLLen: 13,
        armR: 0.35,
        eyeL: f === 4 ? "closed" : "deadpan",
        eyeR: "open",
        lookX: -1,
        lookY: -0.7,
        hatSway: wave * 0.7,
        sack: { x: 25, y: -6, s: 1.12, rot: 0.38 },
      });
      drawThemedStar(ctx, 108, 30, 4.4 + bounce * 2, phase * 0.45, PAL.gold, PAL.ink);
      break;
    }

    case "text": {
      drawThemedIBeam(ctx, T, 30, 60, 42, wave * 0.4, 0);
      drawMiniSantaHat(ctx, T, 31, 16.5, 0.92, -0.08, wave);
      drawNaiwa(ctx, {
        cx: 78,
        cy: 73 - bounce * 1.2,
        rot: 0.02 + wave * 0.03,
        armL: null,
        armR: null,
        eyeL: blink ? "closed" : "open",
        eyeR: blink ? "closed" : "open",
        lookX: -0.4 + wave * 0.6,
        lookY: 1,
        hatSway: wave * 0.6,
        afterFace: (c) => {
          drawWishList(c, 0, 27, -0.05, 3);
          heldPaws(c, -12, 28, 12, 28);
        },
      });
      drawCharmMini(ctx, T, 108, 32 - bounce * 2, 1.0, wave * 0.2);
      break;
    }

    case "handwriting": {
      const drawWobble = Math.sin(phase * 2) * 0.11;
      drawThemedPen(ctx, T, 10, 10, drawWobble, 0, phase);
      drawNaiwa(ctx, {
        cx: 78,
        cy: 73 - bounce * 1.4,
        rot: -0.04 + wave * 0.04,
        armL: null,
        armR: 0.4,
        eyeL: f === 4 ? "happy" : "open",
        eyeR: f === 4 ? "happy" : "open",
        lookX: -0.9,
        lookY: 0.2,
        mouth: f === 4 ? "smile" : "flat",
        hatSway: wave * 0.8,
        afterFace: (c) => {
          drawWishList(c, -6, 26, -0.18, 2 + (f % 4 > 1 ? 1 : 0));
          drawFrogPaw(c, -16, 27, 0.6);
        },
      });
      drawThemedTicks(ctx, 106, 32 - bounce * 1.4, 0.5, PAL.gold, tickScale * 0.88);
      break;
    }

    case "unavailable": {
      const shake = Math.sin(phase * 2) * 2.0;
      drawThemedProhibition(ctx, T, 38, 44, 20, shake * 0.06);
      drawNaiwa(ctx, {
        cx: 84 + shake * 0.5,
        cy: 74 - bounce * 0.6,
        rot: shake * 0.035,
        armL: 2.55,
        armLLen: 12,
        armR: 0.3,
        eyeL: blink ? "closed" : "deadpan",
        eyeR: blink ? "closed" : "deadpan",
        lookX: -1,
        lookY: 0,
        mouth: "flat",
        hatSway: -shake * 0.4 + wave * 0.25,
        sack: { x: 25, y: -6, s: 1.12, rot: 0.38 + wave * 0.04 },
      });
      drawThemedTicks(ctx, 108, 30, 0.5 + shake * 0.08, PAL.sack, tickScale * 0.88);
      break;
    }

    case "vertical": {
      const pogo = wave;
      drawThemedDoubleArrow(ctx, T, 30, 62, Math.PI / 2, 43 + pogo * 2.8);
      drawNaiwa(ctx, {
        cx: 78,
        cy: 74 - pogo * 4,
        squash: -pogo,
        armL: 2.7,
        armR: 2.7,
        armLLen: 13,
        armRLen: 13,
        eyeL: pogo > 0.3 ? "happy" : "open",
        eyeR: pogo > 0.3 ? "happy" : "open",
        lookX: -0.6,
        lookY: -pogo,
        mouth: pogo > 0 ? "smile" : "flat",
        hatSway: -pogo,
        hatSquash: pogo,
        legPose: pogo > 0 ? "hop" : "stand",
      });
      drawSnowDot(ctx, 108, 30 - pogo * 2, 2.6);
      break;
    }

    case "horizontal": {
      const slide = wave * 2.5;
      drawThemedDoubleArrow(ctx, T, 64, 98, 0, 30 + cosWave * 1.8);
      drawNaiwa(ctx, {
        cx: 64 + slide,
        cy: 50 - bounce * 1.6,
        s: 0.66,
        rot: wave * 0.08,
        armL: 1.5 - wave * 0.4,
        armR: 1.5 + wave * 0.4,
        lookX: wave,
        lookY: 0.3,
        hatSway: -wave * 1.2,
        legPose: step,
      });
      drawSnowDot(ctx, 22, 70 - wave * 2, 2.6);
      drawSnowDot(ctx, 106, 66 + wave * 2, 2.2);
      break;
    }

    case "diagonal1": {
      const d = wave;
      drawThemedDoubleArrow(ctx, T, 38, 44, Math.PI / 4, 26 + d * 2.2);
      drawNaiwa(ctx, {
        cx: 84 - d * 1.8,
        cy: 74 - d * 1.8,
        rot: -0.08 + d * 0.05,
        armL: 2.3,
        armR: 0.5,
        eyeL: f === 4 ? "happy" : "open",
        eyeR: f === 4 ? "happy" : "open",
        lookX: -0.8,
        lookY: -0.8,
        hatSway: d,
        legPose: step,
        sack: { x: 25, y: -6, s: 1.12, rot: 0.38 },
      });
      drawThemedStar(ctx, 108, 30, 4.4 + bounce * 2, phase * 0.5, PAL.gold, PAL.ink);
      break;
    }

    case "diagonal2": {
      const lift = [0, 0.1, 0.35, 0.72, 1.0, 0.85, 0.45, 0.12][f];
      drawThemedDoubleArrow(ctx, T, 38, 44, -Math.PI / 4, 26 + wave * 2.2);
      drawNaiwa(ctx, {
        cx: 84 - lift * 1.2,
        cy: 76 - lift * 2.4,
        rot: lift * 0.1,
        armL: null,
        armR: null,
        eyeL: lift > 0.6 ? "happy" : "open",
        eyeR: lift > 0.6 ? "happy" : "open",
        lookX: -0.8,
        lookY: 0.6,
        mouth: lift > 0.6 ? "smile" : "flat",
        hatSway: -lift,
        afterFace: (c) => {
          drawGiftBox(c, -15 + lift * 2, 26 - lift * 6, 14, 12, -0.2 - lift * 0.2, PAL.giftCream, PAL.sack);
          heldPaws(c, -22 + lift * 2, 28 - lift * 6, -8 + lift * 2, 29 - lift * 6);
        },
      });
      drawThemedStar(ctx, 108, 30, 4.4 + bounce * 2, -phase * 0.5, PAL.sack, PAL.ink);
      break;
    }

    case "move": {
      const bob = [0, -1, -2.5, -1, 0, -2.5, -1.5, -0.5][f];
      const tug = Math.sin(phase * 2);
      drawThemedMoveArrows(ctx, T, 38, 44, 21.5 + wave * 1.8);
      drawNaiwa(ctx, {
        cx: 84,
        cy: 72 + bob,
        rot: tug * 0.04,
        armL: null,
        armR: null,
        lookX: -0.9,
        lookY: -0.3,
        hatSway: -tug,
        legPose: step,
        afterFace: (c) => {
          drawSack(c, 1 + tug, 18, 0.9, tug * 0.05, 0.5 + 0.5 * tug);
          // both paws clench the sack neck
          heldPaws(c, -6 + tug, 18, 7 + tug, 18);
        },
      });
      drawThemedTicks(ctx, 108, 30 + bob * 0.6, 0.45, PAL.gold, tickScale * 0.86);
      break;
    }

    case "alternate": {
      const jump = Math.abs(wave);
      drawThemedUpArrow(ctx, T, 34, 14, 44.5);
      drawNaiwa(ctx, {
        cx: 82,
        cy: 74 - jump * 3.6,
        rot: -0.06,
        armL: 2.8,
        armR: 2.5 + wave * 0.2,
        armLLen: 13,
        armRLen: 13,
        eyeL: "open",
        eyeR: jump > 0.7 ? "happy" : "open",
        lookX: -0.9,
        lookY: -1,
        mouth: "smile",
        hatSway: -wave,
        legPose: jump > 0.4 ? "hop" : "stand",
      });
      drawCharmMini(ctx, T, 26 + wave * 2, 86 + jump * 2.5, 1.1, wave * 0.3);
      drawThemedStar(ctx, 46 - wave * 2, 90 + jump * 2, 3.8, -phase * 0.5, PAL.gold, PAL.ink);
      break;
    }

    case "link": {
      // Fingertip stays pinned on the hotspot; the tap reads through the burst ticks and Naiwa's paw.
      const clickWave = Math.max(0, Math.sin(phase * 2)) * 1.4;
      const burst = f === 2 || f === 3 ? 1.0 : 0;
      drawThemedPointingHand(ctx, NAIWA_PAW_THEME, 32, 12, 0, burst);
      drawNaiwa(ctx, {
        cx: 80,
        cy: 75 - bounce * 1.6,
        armL: 2.2 + clickWave * 0.12,
        armLLen: 14,
        armR: 0.35,
        eyeL: f === 3 ? "closed" : "open",
        eyeR: "open",
        lookX: -1,
        lookY: -0.8,
        mouth: burst ? "smile" : "flat",
        hatSway: wave,
        legPose: step,
        sack: { x: 25, y: -6, s: 1.12, rot: 0.38 },
      });
      drawThemedTicks(ctx, 108, 34 - bounce * 1.4, 0.42 + wave * 0.12, PAL.gold, tickScale);
      break;
    }

    case "pin": {
      const hop = Math.abs(wave);
      const pinSq = hop < 0.25 ? 0.88 : 1 + hop * 0.08;
      drawThemedArrow(ctx, T, 10, 8, 0.98);
      drawNaiwa(ctx, {
        cx: 72,
        cy: 75 - bounce * 1.4,
        armL: 0.4,
        armR: 2.3,
        armRLen: 13,
        lookX: 1,
        lookY: -0.9,
        mouth: f === 4 || f === 5 ? "smile" : "flat",
        hatSway: -wave * 0.6,
        legPose: step,
      });
      drawThemedBadge(ctx, T, 104, 36, "pin", -hop * 5, wave * 0.14, pinSq);
      break;
    }

    case "person":
    default: {
      const u = f / 8;
      const heartR = 2.0 + Math.sin(u * Math.PI) * 3.0;
      drawThemedArrow(ctx, T, 10, 8, 0.98);
      drawNaiwa(ctx, {
        cx: 72,
        cy: 75 - bounce * 1.6,
        rot: f >= 4 && f <= 6 ? 0.1 : wave * 0.03,
        armL: 2.5 + wave * 0.25,
        armR: 0.4,
        eyeL: "happy",
        eyeR: "happy",
        mouth: "smile",
        hatSway: wave,
        legPose: step,
        sack: { x: 25, y: -6, s: 1.12, rot: 0.38 },
      });
      drawThemedBadge(ctx, T, 104, 36, "person", wave * 2, wave * 0.09, 0.94);
      if (heartR > 0.3) drawThemedStar(ctx, 112, 60 - u * 10, heartR, phase * 0.5, PAL.sack, PAL.ink);
      break;
    }
  }
}

/* ========================= PUBLIC RENDERING & EXPORT API ========================= */

/**
 * Draws one frame of a Santa Naiwa cursor state in straight alpha with the
 * ink contour intact and no outer white halo.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} stateId
 * @param {number} frameIndex  0..7
 * @param {number} sizePx      Output square size in pixels
 */
export function drawNaiwaCursorFrame(ctx, stateId, frameIndex, sizePx = 128) {
  const f = ((frameIndex % 8) + 8) % 8;
  renderStickerFrame(ctx, sizePx, (sCtx) => drawStateNaiwa(sCtx, stateId, f), PAL.white);
}

export function drawCursorFrame(ctx, stateId, frameIndex, sizePx = 128) {
  return drawNaiwaCursorFrame(ctx, stateId, frameIndex, sizePx);
}

export function renderStateVerticalStripPngBase64(stateId, sizePx, frameCount = 8, scratch = null) {
  return renderStripShared(drawNaiwaCursorFrame, stateId, sizePx, frameCount, scratch);
}

export function renderStateFramesPngBase64(stateId, sizePx, frameCount = 8, scratchFrame = null) {
  return renderFramesShared(drawNaiwaCursorFrame, stateId, sizePx, frameCount, scratchFrame);
}

export { buildCursorPackPayloadAsync };

export { drawNaiwa };
