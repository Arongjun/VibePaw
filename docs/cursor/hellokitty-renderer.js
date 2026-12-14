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
 * Faithful 2D sticker-style vector animation renderer for the Hello Kitty 17-state
 * animated cursor pack (经典皇室蓝背带 × 明黄内搭 × 樱桃红五件套蝴蝶结 × 樱花粉故事场景).
 *
 * Designed to match the 17-state Sakura Pink Hello Kitty cursor reference sheet at 48 / 64 / 84px:
 * - Crisp warm-espresso outline (#3B2128) for contrast on light and dark wallpapers.
 * - Pure-white wide oval head + plump rounded ears (NO pink inner triangles) + bold outward whiskers.
 * - Chunky 5-piece cherry-red bow at Kitty's left ear + sunny-yellow short-sleeve shirt + royal-blue overalls.
 * - Top-left sakura-pink pointer badges accurately aligned to CURSOR_STATES hotspots.
 *
 * Virtual coordinate system: 128 × 128. Loops seamlessly over 8 keyframes (f = 0..7).
 */

const PAL = {
  ink: "#2E181E",
  white: "#FFFFFF",
  whiteShade: "#F7EFF2",
  overall: "#185CD0",
  overallHi: "#4E8DF0",
  overallShade: "#1045A8",
  shirt: "#FFD62E",
  shirtShade: "#E8B616",
  button: "#FFFFFF",
  bowRed: "#E81E35",
  bowHi: "#FF6B7F",
  bowShade: "#BF1227",
  noseYellow: "#FFD426",
  noseHi: "#FFF3A1",
  blush: "#FF98BC",
  sakura: "#FF9EBC",
  sakuraSoft: "#FFDCE8",
  sakuraGradTop: "#FFD2E2",
  sakuraGradBot: "#F7789E",
  sakuraDeep: "#EE5582",
  bear: "#E8CEAE",
  bearInner: "#F7E8D4",
  bearShade: "#D3B28C",
  wood: "#C9947A",
  woodDark: "#A7735B",
  gold: "#FFD646",
  mint: "#74D392",
  berry: "#F2334D",
};

const KITTY_CURSOR_THEME = {
  style: "sakura",
  charm: "bow",
  ink: PAL.ink,
  white: PAL.white,
  top: "#FFF0F5",
  mid: "#FFC2D8",
  bot: "#F4729C",
  accent: PAL.bowRed,
  bowRed: PAL.bowRed,
  shirt: PAL.shirt,
  accentHi: PAL.gold,
  coral: PAL.berry,
  sparkle: PAL.gold,
};

const INK_W = 3.1;

function drawKittyMittenPaw(ctx, x, y, rot = 0, scale = 1) {
  drawCleanMittenPaw(ctx, x, y, rot, {
    fill: PAL.white,
    shade: PAL.whiteShade,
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

function drawMiniHeart(ctx, x, y, r, alpha = 0.92, fill = PAL.sakuraDeep, outline = false) {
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

function drawMiniStar(ctx, x, y, r, rot = 0, fill = PAL.sakura) {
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

/* ========================= CHIBI PROPS & CHARACTER HELPERS ========================= */

function drawTeddyBear(ctx, x, y, s = 1, rot = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(s, s);
  setInk(ctx, 2.4 / Math.max(0.65, s));

  // Ears
  for (const dir of [-1, 1]) {
    ctx.fillStyle = PAL.bear;
    ctx.beginPath();
    ctx.arc(dir * 7.8, -11.2, 4.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = PAL.bearInner;
    ctx.beginPath();
    ctx.arc(dir * 7.8, -11.2, 2.0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Body + paws
  ctx.fillStyle = PAL.bear;
  ctx.beginPath();
  ctx.ellipse(0, 6.8, 8.6, 8.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = PAL.bearInner;
  ctx.beginPath();
  ctx.ellipse(0, 7.2, 4.8, 4.6, 0, 0, Math.PI * 2);
  ctx.fill();

  for (const dir of [-1, 1]) {
    ctx.fillStyle = PAL.bear;
    ctx.beginPath();
    ctx.ellipse(dir * 7.6, 4.8, 3.6, 4.5, dir * 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(dir * 4.5, 13.8, 3.6, 2.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Head
  ctx.fillStyle = PAL.bear;
  ctx.beginPath();
  ctx.ellipse(0, -4.6, 9.6, 8.0, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Snout + nose + button eyes
  ctx.fillStyle = PAL.bearInner;
  ctx.beginPath();
  ctx.ellipse(0, -2.5, 4.2, 3.0, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PAL.ink;
  ctx.beginPath();
  ctx.ellipse(0, -3.5, 1.7, 1.1, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(-4.0, -5.6, 1.25, 0, Math.PI * 2);
  ctx.arc(4.0, -5.6, 1.25, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawChunkyRedBow(ctx, x, y, scale = 1.02, rot = 0.52) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(scale, scale);

  // Outer cherry-red bow wings
  setInk(ctx, 2.6);
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(dir * 8.6, 0, 8.2, 6.8, dir * 0.10, 0, Math.PI * 2);
    ctx.fillStyle = PAL.bowRed;
    ctx.fill();
    ctx.stroke();

    // Inner crease rounded oval
    ctx.beginPath();
    ctx.ellipse(dir * 5.0, 0.2, 2.9, 3.6, dir * 0.06, 0, Math.PI * 2);
    ctx.fillStyle = PAL.bowShade;
    ctx.fill();
    setInk(ctx, 1.8);
    ctx.stroke();
  }

  // Center plump round knot
  setInk(ctx, 2.6);
  ctx.beginPath();
  ctx.ellipse(0, 0, 5.2, 5.0, 0, 0, Math.PI * 2);
  ctx.fillStyle = PAL.bowRed;
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

function traceKittyHeadSilhouette(ctx) {
  ctx.beginPath();
  // Gentle curved crown between ears
  ctx.moveTo(-10.2, -17.4);
  ctx.quadraticCurveTo(0, -19.2, 10.2, -17.4);
  // Right ear (viewer right, Hello Kitty's left ear) — wide base, soft rounded tip
  ctx.bezierCurveTo(14.5, -24.6, 20.6, -26.8, 23.4, -23.4);
  ctx.bezierCurveTo(26.0, -20.2, 25.6, -13.2, 24.4, -8.2);
  // Plump right cheek
  ctx.bezierCurveTo(28.0, -1.5, 27.6, 9.8, 21.0, 14.8);
  // Soft wide chin
  ctx.bezierCurveTo(13.2, 19.4, -13.2, 19.4, -21.0, 14.8);
  // Plump left cheek
  ctx.bezierCurveTo(-27.6, 9.8, -28.0, -1.5, -24.4, -8.2);
  // Left ear (viewer left, Hello Kitty's right ear)
  ctx.bezierCurveTo(-25.6, -13.2, -26.0, -20.2, -23.4, -23.4);
  ctx.bezierCurveTo(-20.6, -26.8, -14.5, -24.6, -10.2, -17.4);
  ctx.closePath();
}

function drawKittyEye(ctx, x, y, mode, dir = 1) {
  ctx.save();
  ctx.translate(x, y);
  setInk(ctx, 2.5);
  if (mode === "open") {
    ctx.fillStyle = PAL.ink;
    ctx.beginPath();
    ctx.ellipse(0, 0, 2.6, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (mode === "closed") {
    ctx.beginPath();
    ctx.arc(0, 0.5, 3.2, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else if (mode === "happy") {
    ctx.beginPath();
    ctx.arc(0, 1.8, 3.4, 1.15 * Math.PI, 1.85 * Math.PI);
    ctx.stroke();
  } else if (mode === "wink") {
    const s = dir > 0 ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(s * 3.1, -2.5);
    ctx.lineTo(-s * 2.1, 0.0);
    ctx.lineTo(s * 3.1, 2.5);
    ctx.stroke();
  }
  ctx.restore();
}

function drawKittyArm(ctx, side, pose = "down") {
  if (pose === "hidden") return;
  const dir = side === "L" ? -1 : 1;
  ctx.save();

  const sx = dir * 12.6;
  const sy = 20.8;
  let tx = dir * 20.5;
  let ty = 33.5;
  let hasThumb = false;

  if (pose === "wave") {
    tx = dir * 25.5;
    ty = 22.0;
    hasThumb = true;
  } else if (pose === "up") {
    tx = dir * 23.5;
    ty = 12.5;
    hasThumb = true;
  } else if (pose === "hug") {
    tx = dir * 7.8;
    ty = 30.0;
  } else if (pose === "reachOut") {
    tx = dir * 24.5;
    ty = 27.5;
    hasThumb = true;
  } else if (pose === "reachFront") {
    tx = dir * 9.5;
    ty = 28.5;
  } else if (pose === "typing") {
    tx = dir * 10.0;
    ty = 31.0;
  }

  const dx = tx - sx;
  const dy = ty - sy;
  const len = Math.max(8, Math.hypot(dx, dy));
  const ang = Math.atan2(dy, dx);

  ctx.translate(sx, sy);
  ctx.rotate(ang);

  // Determine which local side points upward in screen space for subtle thumb bump
  const thumbSign = Math.cos(ang) >= 0 ? -1 : 1;
  const armR = 4.3;

  // 1. One continuous white arm + plump mitten paw path
  ctx.beginPath();
  ctx.moveTo(-1.0, -armR);
  ctx.lineTo(len - 4.2, -armR * 0.96);
  if (hasThumb && thumbSign < 0) {
    ctx.quadraticCurveTo(len - 2.0, -armR - 2.6, len + 0.5, -armR * 0.92);
  }
  ctx.bezierCurveTo(len + 4.8, -armR * 0.85, len + 4.8, armR * 0.85, len + 0.5, armR * 0.92);
  if (hasThumb && thumbSign > 0) {
    ctx.quadraticCurveTo(len - 2.0, armR + 2.6, len - 4.2, armR * 0.96);
  } else {
    ctx.lineTo(len - 4.2, armR * 0.96);
  }
  ctx.lineTo(-1.0, armR);
  ctx.closePath();

  ctx.fillStyle = PAL.white;
  ctx.fill();
  setInk(ctx, 2.8);
  ctx.stroke();

  // 2. Clearly visible sunny-yellow puffed short sleeve covering proximal ~42% of arm
  const sleeveEnd = Math.min(8.5, Math.max(5.8, len * 0.44));
  ctx.beginPath();
  ctx.moveTo(-1.5, -5.4);
  ctx.lineTo(sleeveEnd, -5.7);
  ctx.quadraticCurveTo(sleeveEnd + 1.4, 0, sleeveEnd, 5.7);
  ctx.lineTo(-1.5, 5.4);
  ctx.closePath();

  ctx.fillStyle = PAL.shirt;
  ctx.fill();
  setInk(ctx, 2.6);
  ctx.stroke();

  ctx.restore();
}

/**
 * Renders Classic Sanrio Hello Kitty centered near (cx, cy).
 */
function drawHelloKitty(ctx, opts = {}) {
  const {
    cx = 76,
    cy = 67,
    sx = 1,
    sy = 1,
    rot = 0,
    headRot = 0,
    headY = 0,
    bowRot = 0.52,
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
    // 1. Plump flat-bottomed white legs & feet cleanly standing below overalls
    ctx.save();
    setInk(ctx, 2.8);
    ctx.fillStyle = PAL.white;
    if (legPose === "sit") {
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(dir * 8.0, 42.5, 6.2, 4.4, dir * 0.20, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else if (legPose === "walk") {
      ctx.beginPath();
      ctx.roundRect(-13.2, 37.5, 11.4, 10.0, [4, 4, 5, 5]);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(1.8, 35.8, 11.4, 9.6, [4, 4, 5, 5]);
      ctx.fill();
      ctx.stroke();
    } else if (legPose === "tiptoe") {
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.roundRect(dir < 0 ? -12.2 : 1.4, 37.5, 10.8, 10.5, [4, 4, 5, 5]);
        ctx.fill();
        ctx.stroke();
      }
    } else {
      for (const x0 of [-13.5, 1.0]) {
        ctx.beginPath();
        ctx.roundRect(x0, 37.0, 12.5, 10.0, [3, 3, 5.5, 5.5]);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();

    // 2. Side/outward arms drawn behind overalls border
    const isFrontArm = (p) => p === "hug" || p === "reachFront" || p === "typing";
    if (!isFrontArm(armL)) drawKittyArm(ctx, "L", armL);
    if (!isFrontArm(armR)) drawKittyArm(ctx, "R", armR);

    // 3. Royal-Blue Overalls + Visible Sunny-Yellow U-Neck Collar + Twin White Buttons
    ctx.save();
    // Rounded-trapezoid blue overalls
    ctx.beginPath();
    ctx.moveTo(-12.8, 17.5);
    ctx.lineTo(12.8, 17.5);
    ctx.bezierCurveTo(15.6, 25.0, 16.8, 34.5, 15.8, 39.2);
    ctx.quadraticCurveTo(15.2, 41.2, 12.4, 41.2);
    ctx.lineTo(2.4, 41.2);
    ctx.lineTo(0, 38.6);
    ctx.lineTo(-2.4, 41.2);
    ctx.lineTo(-12.4, 41.2);
    ctx.quadraticCurveTo(-15.2, 41.2, -15.8, 39.2);
    ctx.bezierCurveTo(-16.8, 34.5, -15.6, 25.0, -12.8, 17.5);
    ctx.closePath();

    const ovGrad = ctx.createLinearGradient(0, 17, 0, 41);
    ovGrad.addColorStop(0, PAL.overall);
    ovGrad.addColorStop(1, PAL.overallShade);
    ctx.fillStyle = ovGrad;
    ctx.fill();
    setInk(ctx, 2.9);
    ctx.stroke();

    // Bright sunny-yellow U-neck collar ON TOP of upper overalls center (framed by blue straps)
    ctx.beginPath();
    ctx.moveTo(-7.2, 16.8);
    ctx.bezierCurveTo(-7.2, 23.6, 7.2, 23.6, 7.2, 16.8);
    ctx.closePath();
    ctx.fillStyle = PAL.shirt;
    ctx.fill();
    setInk(ctx, 2.5);
    ctx.stroke();

    // Twin white overall buttons neatly below yellow U-collar
    for (const dir of [-1, 1]) {
      ctx.fillStyle = PAL.button;
      setInk(ctx, 2.1);
      ctx.beginPath();
      ctx.arc(dir * 8.6, 26.8, 2.65, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    // Front-reaching/hugging/typing arms drawn over overalls
    if (isFrontArm(armL)) drawKittyArm(ctx, "L", armL);
    if (isFrontArm(armR)) drawKittyArm(ctx, "R", armR);

    if (afterBody) afterBody(ctx);
  }

  // 4. Wide Plump Pure-White Head + Soft Ears + Features + Bold Bow
  ctx.save();
  ctx.translate(0, headY);
  ctx.rotate(headRot);

  traceKittyHeadSilhouette(ctx);
  const headGrad = ctx.createRadialGradient(-6, -10, 4, 0, 0, 34);
  headGrad.addColorStop(0, PAL.white);
  headGrad.addColorStop(0.82, PAL.white);
  headGrad.addColorStop(1, PAL.whiteShade);
  ctx.fillStyle = headGrad;
  ctx.fill();
  setInk(ctx, 3.1);
  ctx.stroke();

  // Soft airbrushed pink cheek glow
  for (const dir of [-1, 1]) {
    const bx = dir * 15.8 + faceX * 0.7;
    const by = 6.4 + faceY * 0.7;
    const blushG = ctx.createRadialGradient(bx, by, 0.4, bx, by, 5.8);
    blushG.addColorStop(0, "rgba(255, 152, 188, 0.44)");
    blushG.addColorStop(1, "rgba(255, 152, 188, 0)");
    ctx.fillStyle = blushG;
    ctx.beginPath();
    ctx.ellipse(bx, by, 5.6, 3.4, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Wide-set crisp dark oval eyes + golden yellow nose (strictly NO mouth)
  drawKittyEye(ctx, -10.6 + faceX, 2.2 + faceY, eyeL, -1);
  drawKittyEye(ctx, 10.6 + faceX, 2.2 + faceY, eyeR, 1);

  ctx.save();
  ctx.fillStyle = PAL.noseYellow;
  setInk(ctx, 2.1);
  ctx.beginPath();
  ctx.ellipse(faceX, 5.8 + faceY, 3.4, 2.3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = PAL.noseHi;
  ctx.beginPath();
  ctx.ellipse(-0.9 + faceX, 5.1 + faceY, 1.0, 0.55, -0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Crisp 3 whiskers per side cleanly past cheek contour
  setInk(ctx, 2.2);
  for (const dir of [-1, 1]) {
    const wx = dir * 22.4 + faceX * 0.35;
    const ox = dir * 30.8 + faceX * 0.35;
    const lines = [
      [wx, -0.5 + faceY * 0.4, ox - dir * 0.8, -2.6 + faceY * 0.4],
      [wx + dir * 0.6, 4.2 + faceY * 0.4, ox, 4.3 + faceY * 0.4],
      [wx, 8.9 + faceY * 0.4, ox - dir * 0.8, 11.4 + faceY * 0.4],
    ];
    for (const [x1, y1, x2, y2] of lines) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  // Chunky cherry-red bow tilted clockwise over Kitty's left ear base
  drawChunkyRedBow(ctx, 15.5, -16.8, 1.02, bowRot);

  if (accentR > 0) {
    drawMiniHeart(ctx, -22, -25, accentR, 0.9, PAL.sakuraDeep);
  }

  ctx.restore();

  if (frontProp) frontProp(ctx);

  ctx.restore();
}

/* ========================= 17 ANIMATED STORY SCENES (IMAGE 9) ========================= */

function drawStateHelloKitty(ctx, stateId, f) {
  const phase = (f / 8) * Math.PI * 2;
  const wave = Math.sin(phase);
  const cosWave = Math.cos(phase);
  const bounce = Math.abs(wave);
  const tickScale = 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(phase * 2));

  switch (stateId) {
    case "normal": {
      const winkNow = f === 3 || f === 4;
      const blinkNow = f === 6;
      drawThemedArrow(ctx, KITTY_CURSOR_THEME, 10, 8, 1.0);
      drawHelloKitty(ctx, {
        cx: 70,
        cy: 67 - bounce * 2.0,
        sx: 0.9,
        sy: 0.9,
        headRot: wave * 0.04,
        bowRot: 0.52 + wave * 0.08,
        eyeL: blinkNow ? "closed" : "open",
        eyeR: blinkNow ? "closed" : winkNow ? "happy" : "open",
        armL: "wave",
        armR: "down",
        legPose: "tiptoe",
        accentR: winkNow ? 3.4 : 0,
      });
      drawThemedTicks(ctx, 100, 27 - bounce * 1.8, 0.45 + wave * 0.14, PAL.sakuraDeep, tickScale);
      break;
    }

    case "help": {
      const badgeBob = -wave * 3.0;
      drawThemedArrow(ctx, KITTY_CURSOR_THEME, 10, 8, 0.98);
      drawHelloKitty(ctx, {
        cx: 69,
        cy: 67 - bounce * 1.8,
        sx: 0.89,
        sy: 0.89,
        headRot: -0.07 + wave * 0.04,
        bowRot: 0.52 + wave * 0.06,
        armL: "down",
        armR: "reachFront",
        legPose: "tiptoe",
        faceX: 1.4,
        faceY: -0.4,
      });
      drawThemedBadge(ctx, KITTY_CURSOR_THEME, 98, 40, "question", badgeBob, wave * 0.12, 1.0);
      drawMiniStar(ctx, 101, 86 - bounce * 1.6, 4.2 + bounce * 2.0, phase * 0.35, PAL.gold);
      break;
    }

    case "working": {
      const badgeBob = -wave * 2.0;
      drawThemedArrow(ctx, KITTY_CURSOR_THEME, 10, 8, 0.98);
      drawHelloKitty(ctx, {
        cx: 69,
        cy: 67 - bounce * 1.8,
        sx: 0.88,
        sy: 0.88,
        headRot: wave * 0.03,
        bowRot: 0.52 + wave * 0.05,
        eyeL: f === 4 ? "happy" : "open",
        eyeR: f === 4 ? "happy" : "open",
        armL: "hug",
        armR: "hug",
        legPose: "tiptoe",
        faceX: 1.0,
        frontProp: (c) => drawTeddyBear(c, 2, 31, 0.66, wave * 0.06),
      });
      drawThemedBadge(ctx, KITTY_CURSOR_THEME, 98, 35, "clock", badgeBob, wave * 0.08, 0.96);
      break;
    }

    case "busy": {
      const swing = Math.sin(phase) * 2.2;
      drawThemedSpinRing(ctx, KITTY_CURSOR_THEME, 64, 64, 43, f);
      drawHelloKitty(ctx, {
        cx: 64 + swing,
        cy: 59 - Math.cos(phase * 2) * 1.2,
        sx: 0.66,
        sy: 0.66,
        rot: wave * 0.07,
        headRot: wave * 0.04,
        bowRot: 0.52 + wave * 0.05,
        eyeL: f % 5 === 4 ? "closed" : "happy",
        eyeR: f % 5 === 4 ? "closed" : "happy",
        armL: "hug",
        armR: "hug",
        legPose: "sit",
        beforeBody: (c) => {
          c.save();
          c.fillStyle = PAL.sakuraSoft;
          setInk(c, 2.5);
          c.beginPath();
          c.ellipse(0, 42, 24, 9, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
        },
        frontProp: (c) => drawTeddyBear(c, 15, 29, 0.58, -0.14),
      });
      drawChunkyRedBow(ctx, 64, 21, 0.4, wave * 0.06);
      break;
    }

    case "precision": {
      drawThemedCrosshair(ctx, KITTY_CURSOR_THEME, 38, 44, 21 + wave * 0.8, 0.9 + bounce * 0.22);
      drawHelloKitty(ctx, {
        cx: 80,
        cy: 66 - bounce * 1.8,
        sx: 0.87,
        sy: 0.87,
        headRot: -0.04 + wave * 0.03,
        bowRot: 0.52 + wave * 0.05,
        armL: "reachFront",
        armR: "down",
        legPose: "tiptoe",
        faceX: -1.6,
        faceY: -0.3,
      });
      drawMiniStar(ctx, 102, 26, 4.4 + bounce * 2.2, phase * 0.45, PAL.sakura);
      break;
    }

    case "text": {
      drawHelloKitty(ctx, {
        cx: 65,
        cy: 67 - bounce * 1.4,
        sx: 0.87,
        sy: 0.87,
        rot: -0.04 + wave * 0.03,
        headRot: wave * 0.04,
        bowRot: 0.52 + wave * 0.08,
        eyeL: f === 5 ? "happy" : "open",
        eyeR: f === 5 ? "happy" : "open",
        armL: "hidden",
        armR: "wave",
        legPose: "tiptoe",
        faceX: -1.6,
      });
      drawThemedIBeam(ctx, KITTY_CURSOR_THEME, 30, 60, 43, wave * 0.08, f % 4 < 2 ? 1.0 : 0.0);
      drawKittyMittenPaw(ctx, 32, 46, 0.08, 0.78);
      drawKittyMittenPaw(ctx, 32, 74, -0.08, 0.78);
      drawMiniStar(ctx, 100, 26, 4.2 + Math.abs(cosWave) * 2.0, phase * 0.35, PAL.gold);
      break;
    }

    case "handwriting": {
      const drawWobble = Math.sin(phase * 2) * 0.11;
      const press = Math.abs(Math.sin(phase * 2)) * 1.4;
      drawThemedPen(ctx, KITTY_CURSOR_THEME, 10, 10, drawWobble, press, phase);
      drawHelloKitty(ctx, {
        cx: 74,
        cy: 66 - bounce * 1.8,
        sx: 0.89,
        sy: 0.89,
        headRot: -0.04 + wave * 0.04,
        bowRot: 0.52 + wave * 0.05,
        armL: "reachFront",
        armR: "wave",
        legPose: "tiptoe",
        faceX: -1.5,
        faceY: -0.4,
      });
      drawMiniHeart(ctx, 100, 89 - bounce * 1.2, 4.4, 1.0, PAL.bowRed, true);
      drawThemedTicks(ctx, 99, 27 - bounce * 1.6, 0.5, PAL.sakuraDeep, tickScale * 0.88);
      break;
    }

    case "unavailable": {
      const shake = Math.sin(phase * 2) * 1.8;
      drawThemedProhibition(ctx, KITTY_CURSOR_THEME, 38 + shake, 44, 20, shake * 0.05);
      drawHelloKitty(ctx, {
        cx: 80 + shake * 0.4,
        cy: 67,
        sx: 0.86,
        sy: 0.86,
        headRot: Math.sin(phase * 2) * 0.07,
        bowRot: 0.52 + wave * 0.04,
        eyeL: "closed",
        eyeR: "closed",
        armL: "hug",
        armR: "hug",
        legPose: "sit",
        frontProp: (c) => drawTeddyBear(c, 2, 31, 0.65, -0.1),
      });
      drawThemedTicks(ctx, 102, 26, 0.5 + shake * 0.08, PAL.berry, tickScale * 0.86);
      break;
    }

    case "vertical": {
      const dy = wave * 2.4;
      drawThemedDoubleArrow(ctx, KITTY_CURSOR_THEME, 30, 62, Math.PI / 2, 43 + wave * 2.8);
      drawHelloKitty(ctx, {
        cx: 74,
        cy: 67 - dy,
        sx: 0.89,
        sy: 0.89,
        headRot: -0.04,
        bowRot: 0.52 + wave * 0.07,
        armL: "reachOut",
        armR: "up",
        legPose: "tiptoe",
      });
      drawThemedTicks(ctx, 99, 25 - dy * 0.8, 0.48, PAL.sakuraDeep, tickScale * 0.88);
      break;
    }

    case "horizontal": {
      const slideX = wave * 3.5;
      const barX = 64 + slideX * 0.4;
      drawHelloKitty(ctx, {
        cx: 64 + slideX * 0.55,
        cy: 52 - Math.abs(Math.sin(phase * 2)) * 1.4,
        sx: 0.82,
        sy: 0.82,
        rot: wave * 0.08,
        headRot: wave * 0.04,
        bowRot: 0.52 + wave * 0.09,
        eyeL: f === 4 ? "happy" : "open",
        eyeR: f === 4 ? "happy" : "open",
        armL: "reachOut",
        armR: "reachOut",
        legPose: f % 2 === 0 ? "walk" : "tiptoe",
        faceX: wave * 1.1,
      });
      drawThemedDoubleArrow(ctx, KITTY_CURSOR_THEME, barX, 96, 0, 45 + cosWave * 2.0);
      drawMiniStar(ctx, 22, 54 - wave * 2.0, 4.0 + bounce * 1.8, phase * 0.4, PAL.gold);
      drawMiniStar(ctx, 106, 54 + wave * 2.0, 4.0 + (1 - bounce) * 1.8, -phase * 0.4, PAL.sakura);
      break;
    }

    case "diagonal1": {
      const d = wave;
      const bobS = Math.sin(phase * 2) * 1.5;
      drawThemedDoubleArrow(ctx, KITTY_CURSOR_THEME, 38, 44, Math.PI / 4, 26 + d * 2.2);
      drawHelloKitty(ctx, {
        cx: 80 - d * 1.6,
        cy: 64 + bobS,
        sx: 0.83,
        sy: 0.83,
        rot: -0.05 + d * 0.04,
        headRot: -0.04,
        bowRot: 0.52 + d * 0.1,
        armL: "reachFront",
        armR: "down",
        legPose: "walk",
        beforeBody: (c) => {
          c.save();
          setInk(c, 2.4);
          for (const wx of [-11, 16]) {
            c.fillStyle = PAL.sakuraDeep;
            c.beginPath();
            c.arc(wx, 47, 5.6, 0, Math.PI * 2);
            c.fill();
            c.stroke();
          }
          c.fillStyle = PAL.sakura;
          c.beginPath();
          c.roundRect(-14, 41, 33, 6.0, 3.0);
          c.fill();
          c.stroke();
          c.beginPath();
          c.moveTo(14, 42);
          c.lineTo(11, 20);
          c.lineTo(6, 20);
          setInk(c, 2.8);
          c.stroke();
          c.restore();
        },
      });
      drawMiniStar(ctx, 99, 25, 4.4 + bounce * 2.2, phase * 0.5, PAL.sakura);
      break;
    }

    case "diagonal2": {
      const d = wave;
      drawThemedDoubleArrow(ctx, KITTY_CURSOR_THEME, 38, 44, -Math.PI / 4, 26 + d * 2.2);
      drawHelloKitty(ctx, {
        cx: 79 + d * 2.0,
        cy: 65 - d * 2.0,
        sx: 0.87,
        sy: 0.87,
        rot: 0.05 - d * 0.04,
        headRot: 0.04,
        bowRot: 0.52 - d * 0.12,
        armL: "wave",
        armR: "up",
        legPose: "tiptoe",
      });
      drawMiniStar(ctx, 99, 25, 4.4 + bounce * 2.2, -phase * 0.5, PAL.gold);
      break;
    }

    case "move": {
      const stepBob = Math.abs(Math.sin(phase * 2)) * 1.8;
      drawThemedMoveArrows(ctx, KITTY_CURSOR_THEME, 38, 44, 21.5 + wave * 1.8);
      drawHelloKitty(ctx, {
        cx: 80,
        cy: 66 - stepBob,
        sx: 0.86,
        sy: 0.86,
        headRot: -0.04 + wave * 0.04,
        bowRot: 0.52 + wave * 0.06,
        armL: "reachFront",
        armR: "down",
        legPose: "walk",
        faceX: -1.4,
        frontProp: (c) => {
          c.save();
          c.translate(-21, 30 + wave * 1.2);
          c.rotate(wave * 0.08);
          setInk(c, 2.2);
          c.beginPath();
          c.arc(0, -3, 7.8, Math.PI, 0);
          c.stroke();
          for (const bx of [-4.0, 0.4, 4.5]) {
            c.fillStyle = PAL.berry;
            c.beginPath();
            c.arc(bx, -2, 3.4, 0, Math.PI * 2);
            c.fill();
            c.stroke();
          }
          c.fillStyle = PAL.wood;
          c.beginPath();
          c.moveTo(-9.5, -2);
          c.lineTo(9.5, -2);
          c.lineTo(7.0, 8.5);
          c.lineTo(-7.0, 8.5);
          c.closePath();
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      drawThemedTicks(ctx, 102, 24 - stepBob * 0.7, 0.45, PAL.berry, tickScale * 0.86);
      break;
    }

    case "alternate": {
      const jump = Math.abs(wave);
      const arrowY = 14 - jump * 2.2;
      drawThemedUpArrow(ctx, KITTY_CURSOR_THEME, 34, arrowY, 44.5);
      drawHelloKitty(ctx, {
        cx: 76,
        cy: 65 - jump * 2.6,
        sx: 0.87,
        sy: 0.87,
        headRot: wave * 0.04,
        bowRot: 0.52 + wave * 0.06,
        eyeL: "happy",
        eyeR: "happy",
        armL: "wave",
        armR: "up",
        legPose: "tiptoe",
      });
      drawTeddyBear(ctx, 102, 86 - jump * 2.0, 0.62, -0.12 + wave * 0.08);
      drawMiniStar(ctx, 107, 30 + wave * 2.0, 3.8 + (1 - jump) * 2.0, -phase * 0.45, PAL.gold);
      break;
    }

    case "link": {
      const clickWave = Math.max(0, Math.sin(phase * 2)) * 1.4;
      const burst = f === 2 || f === 3 ? 1.0 : 0;
      drawThemedPointingHand(ctx, KITTY_CURSOR_THEME, 32, 12, clickWave, burst);
      drawHelloKitty(ctx, {
        cx: 74,
        cy: 67 - bounce * 1.8,
        sx: 0.88,
        sy: 0.88,
        headRot: -0.05 + wave * 0.04,
        bowRot: 0.52 + wave * 0.06,
        eyeL: "happy",
        eyeR: f === 4 ? "open" : "happy",
        armL: "hug",
        armR: "hug",
        legPose: "sit",
        faceX: -1.0,
        frontProp: (c) => drawTeddyBear(c, 1, 31, 0.64, wave * 0.06),
      });
      drawMiniHeart(ctx, 100, 31 - bounce * 2.6, 4.8, 1.0, PAL.sakuraDeep, true);
      break;
    }

    case "pin": {
      const hop = Math.abs(wave);
      const pinSq = hop < 0.25 ? 0.88 : 1 + hop * 0.08;
      const pinBob = -hop * 5.2;
      drawThemedArrow(ctx, KITTY_CURSOR_THEME, 10, 8, 0.98);
      drawHelloKitty(ctx, {
        cx: 68,
        cy: 67 - bounce * 1.8,
        sx: 0.89,
        sy: 0.89,
        headRot: 0.03 + hop * 0.04,
        bowRot: 0.52 + wave * 0.05,
        armL: "down",
        armR: "reachFront",
        legPose: "tiptoe",
        faceX: 1.4,
        faceY: -0.4,
      });
      drawThemedBadge(ctx, KITTY_CURSOR_THEME, 98, 40, "pin", pinBob, wave * 0.12, pinSq);
      break;
    }

    case "person":
    default: {
      const u = f / 8;
      const heartY = 58 - u * 10;
      const heartR = 2.0 + Math.sin(u * Math.PI) * 3.4;
      drawThemedArrow(ctx, KITTY_CURSOR_THEME, 10, 8, 0.98);
      drawHelloKitty(ctx, {
        cx: 69,
        cy: 67 - bounce * 2.0,
        sx: 0.88,
        sy: 0.88,
        headRot: wave * 0.04,
        bowRot: 0.52 + wave * 0.06,
        eyeL: "happy",
        eyeR: "happy",
        armL: "wave",
        armR: "down",
        legPose: "tiptoe",
      });
      drawThemedBadge(ctx, KITTY_CURSOR_THEME, 97, 34, "person", wave * 2.2, wave * 0.09, 0.96);
      drawTeddyBear(ctx, 99, 87 - bounce * 1.4, 0.62, -0.12);
      drawMiniHeart(ctx, 110 + wave * 1.6, heartY, heartR, 1.0, PAL.sakuraDeep, true);
      break;
    }
  }
}

/* ========================= PUBLIC RENDERING API ========================= */

/**
 * Draws a single frame of a given Hello Kitty cursor state onto any 2D canvas context
 * in straight alpha, keeping the espresso contour and no outer white halo.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} stateId
 * @param {number} frameIndex  0..7
 * @param {number} sizePx      Output square size in pixels
 */
export function drawHelloKittyCursorFrame(ctx, stateId, frameIndex, sizePx = 128) {
  const f = ((frameIndex % 8) + 8) % 8;
  renderStickerFrame(ctx, sizePx, (sCtx) => drawStateHelloKitty(sCtx, stateId, f), PAL.white);
}

export { drawHelloKitty };
