// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Faithful 2D vector animation renderer for the Usagi ("乌萨奇") 17-state
 * animated cursor pack (奶黄 × 蜜桃粉).
 *
 * Proportions, silhouette, eyebrows, double-highlight eyes, nose-dot ω mouth,
 * chin dimple, seamless mochi head/arm/foot contour, and ear geometry are
 * carefully calibrated to match the reference Usagi cursor pack.
 *
 * Virtual coordinate system: 128 × 128 (scales cleanly to 48 / 64 / 84 / 128 / 168px).
 * Each state loops seamlessly over 8 keyframes (f = 0..7).
 */

import { CURSOR_STATES, getSizeById, getPackById } from "./cursor-packs.js";
import {
  createScratchCanvas,
  releaseScratchCanvas,
  renderStateVerticalStripPngBase64 as renderStripShared,
  renderStateFramesPngBase64 as renderFramesShared,
  buildCursorPackPayloadAsync,
  buildWindowsAniPackPayloadAsync,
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
  drawCleanMittenPaw,
} from "./cursor-kit.js";

const PAL = {
  ink: "#4E2F1D",
  body: "#FCF0CC",
  earInner: "#FBCAC4",
  blush: "#FBCAC3",
  mouth: "#F19B92",
  gold: "#FED564",
  goldHi: "#FFE68A",
  sparkle: "#F2A197",
  blue: "#95CBEB",
  lens: "#D2ECFA",
  white: "#FFFFFF",
  creamPaper: "#FFFBF2",
  forbid: "#DF8F85",
  wood: "#C99A79",
  glass: "#D4EBF8",
  pillow: "#FBCAC3",
  pudding: "#FAD86C",
  caramel: "#8A532E",
  heart: "#F2988F",
  pin: "#EC867D",
  dotRing: "#EE9A90",
  personBg: "#DF9287",
};

const USAGI_CURSOR_THEME = {
  style: "comic",
  charm: "star",
  ink: PAL.ink,
  white: PAL.white,
  top: "#FFFBE6",
  mid: PAL.goldHi,
  bot: "#F8BA50",
  accent: PAL.heart,
  accentHi: PAL.goldHi,
  coral: PAL.pin,
  sparkle: PAL.gold,
  blue: PAL.blue,
  body: PAL.body,
  pillow: PAL.pillow,
};

const INK_W = 3.7;

function drawUsagiMittenPaw(ctx, x, y, rot = 0, scale = 1) {
  drawCleanMittenPaw(ctx, x, y, rot, {
    fill: PAL.body,
    shade: "#F0DFAD",
    ink: PAL.ink,
    rx: 5.6 * scale,
    ry: 4.4 * scale,
    lineW: 2.8,
  });
}

function setInk(ctx, w = INK_W) {
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = w;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
}

/* ========================= FAITHFUL CHIIKAWA USAGI ANATOMY ========================= */

/**
 * Draws one tall, plush, rounded Usagi bunny ear with large soft pastel-pink inner ear.
 * Supports smooth upright posture AND graceful curved banana-flop (01 Normal wink!).
 */
function drawEar(ctx, x, y, tilt = 0, bend = 0, len = 30, w = 5.6) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);

  const tipX = bend;
  const tipY = -len;
  const midW = w * 1.15;

  // Outer cream ear contour (wider in upper-middle, plump rounded tip)
  ctx.beginPath();
  ctx.moveTo(-w * 0.85, 3.0);
  ctx.bezierCurveTo(
    -midW + bend * 0.16, -len * 0.42,
    tipX - midW * 0.92, tipY + 0.5,
    tipX, tipY
  );
  ctx.bezierCurveTo(
    tipX + midW * 0.98, tipY + 0.5,
    midW + bend * 0.48, -len * 0.42,
    w * 0.88, 3.0
  );
  ctx.closePath();
  ctx.fillStyle = PAL.body;
  ctx.fill();
  setInk(ctx, INK_W);
  ctx.stroke();

  // Large soft pastel-pink inner ear (matching hero_usagi_grid.png!)
  ctx.beginPath();
  ctx.moveTo(-w * 0.50, 0.5);
  ctx.bezierCurveTo(
    -w * 0.66 + bend * 0.18, -len * 0.40,
    tipX * 0.88 - w * 0.52, tipY * 0.85 + 0.5,
    tipX * 0.88, tipY * 0.85
  );
  ctx.bezierCurveTo(
    tipX * 0.88 + w * 0.52, tipY * 0.85 + 0.5,
    w * 0.62 + bend * 0.40, -len * 0.40,
    w * 0.48, 0.5
  );
  ctx.closePath();
  ctx.fillStyle = PAL.earInner;
  ctx.fill();
  ctx.restore();
}

/**
 * Draws the iconic single-contour Chiikawa Usagi silhouette:
 * Wide chubby mochi head -> distinct neck pinch -> seamless stubby arms ->
 * plump little torso -> two seamless stubby rounded feet with soft arch between them!
 */
function drawUsagiSilhouette(ctx, opts) {
  const {
    armL = "down",
    armR = "down",
    legPose = "stand",
  } = opts;

  const traceRightSide = () => {
    // From top-center of head (0, -22) -> wide puffy right cheek -> neck pinch (21, 19.5)
    ctx.bezierCurveTo(18.5, -22, 32.0, -10.5, 32.0, 2.5);
    ctx.bezierCurveTo(32.0, 12.0, 26.8, 17.5, 21.2, 20.0);

    // Right arm seamlessly emerging from under-cheek!
    if (armR === "down") {
      ctx.bezierCurveTo(27.5, 21.5, 29.0, 27.8, 25.0, 29.0);
      ctx.bezierCurveTo(22.2, 29.8, 20.5, 27.6, 19.8, 26.8);
    } else if (armR === "up") {
      ctx.bezierCurveTo(29.0, 17.2, 35.8, 10.2, 33.8, 5.2);
      ctx.bezierCurveTo(31.8, 1.8, 27.2, 5.2, 24.5, 11.5);
      // Drop cleanly down to right waist
      ctx.bezierCurveTo(23.5, 17.0, 21.8, 23.0, 19.8, 26.8);
    } else if (armR === "wave") {
      ctx.bezierCurveTo(30.5, 17.5, 38.2, 9.2, 36.2, 3.8);
      ctx.bezierCurveTo(34.2, 0.2, 29.0, 4.0, 25.2, 11.2);
      ctx.bezierCurveTo(23.6, 17.0, 21.8, 23.0, 19.8, 26.8);
    } else if (armR === "out") {
      ctx.bezierCurveTo(29.5, 19.5, 34.5, 19.0, 34.0, 14.5);
      ctx.bezierCurveTo(33.5, 10.8, 28.0, 13.0, 23.2, 17.5);
      ctx.bezierCurveTo(22.2, 21.5, 21.0, 24.8, 19.8, 26.8);
    } else {
      // Smooth hip when arm is hidden / front / chin / crossed
      ctx.bezierCurveTo(21.4, 22.8, 20.8, 25.0, 19.8, 26.8);
    }

    // Plump lower right hip to outer right ankle
    ctx.bezierCurveTo(18.5, 32.5, 15.8, 36.5, 12.2, 38.2);
  };

  const traceLegs = () => {
    if (legPose === "hidden") {
      ctx.bezierCurveTo(7.5, 40.5, -7.5, 40.5, -12.2, 38.2);
      return;
    }

    let rFootY = 43.2, rFootX = 8.4;
    let lFootY = 43.2, lFootX = -8.4;
    if (legPose === "runA") {
      rFootY = 44.2; rFootX = 11.2;
      lFootY = 39.2; lFootX = -11.5;
    } else if (legPose === "runB") {
      rFootY = 39.2; rFootX = 12.0;
      lFootY = 44.2; lFootX = -10.0;
    } else if (legPose === "trotA") {
      rFootY = 40.2; rFootX = 11.8;
      lFootY = 43.2; lFootX = -8.6;
    } else if (legPose === "trotB") {
      rFootY = 43.2; rFootX = 8.6;
      lFootY = 40.2; lFootX = -11.8;
    }

    // Right stubby rounded foot
    ctx.bezierCurveTo(rFootX + 4.4, rFootY - 0.5, rFootX + 3.2, rFootY + 1.2, rFootX, rFootY + 0.8);
    ctx.bezierCurveTo(rFootX - 3.4, rFootY + 0.6, 4.4, 41.2, 3.6, 38.6);
    // Soft belly arch between the two stubby legs
    ctx.bezierCurveTo(1.6, 38.9, -1.6, 38.9, -3.6, 38.6);
    // Left stubby rounded foot
    ctx.bezierCurveTo(-4.4, 41.2, lFootX + 3.4, lFootY + 0.6, lFootX, lFootY + 0.8);
    ctx.bezierCurveTo(lFootX - 3.2, lFootY + 1.2, lFootX - 4.4, lFootY - 0.5, -12.2, 38.2);
  };

  const traceLeftSide = () => {
    // Plump lower left hip up to left armpit
    ctx.bezierCurveTo(-15.8, 36.5, -18.5, 32.5, -19.8, 26.8);

    // Left arm seamlessly integrated!
    if (armL === "down") {
      ctx.bezierCurveTo(-20.5, 27.6, -22.2, 29.8, -25.0, 29.0);
      ctx.bezierCurveTo(-29.0, 27.8, -27.5, 21.5, -21.2, 20.0);
    } else if (armL === "up") {
      ctx.bezierCurveTo(-21.8, 23.0, -23.5, 17.0, -24.5, 11.5);
      ctx.bezierCurveTo(-27.2, 5.2, -31.8, 1.8, -33.8, 5.2);
      ctx.bezierCurveTo(-35.8, 10.2, -29.0, 17.2, -21.2, 20.0);
    } else if (armL === "wave") {
      ctx.bezierCurveTo(-21.8, 23.0, -23.6, 17.0, -25.2, 11.2);
      ctx.bezierCurveTo(-29.0, 4.0, -34.2, 0.2, -36.2, 3.8);
      ctx.bezierCurveTo(-38.2, 9.2, -30.5, 17.5, -21.2, 20.0);
    } else if (armL === "out") {
      ctx.bezierCurveTo(-21.0, 24.8, -22.2, 21.5, -23.2, 17.5);
      ctx.bezierCurveTo(-28.0, 13.0, -33.5, 10.8, -34.0, 14.5);
      ctx.bezierCurveTo(-34.5, 19.0, -29.5, 19.5, -21.2, 20.0);
    } else {
      ctx.bezierCurveTo(-20.8, 25.0, -21.4, 22.8, -21.2, 20.0);
    }

    // Left cheek up to top-center of head
    ctx.bezierCurveTo(-26.8, 17.5, -32.0, 12.0, -32.0, 2.5);
    ctx.bezierCurveTo(-32.0, -10.5, -18.5, -22, 0, -22);
  };

  ctx.beginPath();
  ctx.moveTo(0, -22);
  traceRightSide();
  traceLegs();
  traceLeftSide();
  ctx.closePath();

  ctx.fillStyle = PAL.body;
  ctx.fill();
  setInk(ctx, INK_W);
  ctx.stroke();
}

function blendEarSeam(ctx, x, y, tilt = 0, w = 5.8) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt * 0.45);
  ctx.fillStyle = PAL.body;
  // Cleanly erases the forehead outline stroke crossing inside the ear base
  ctx.beginPath();
  ctx.ellipse(0, 0.5, w * 0.78, 5.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawFrontArm(ctx, side, mode) {
  if (mode !== "front" && mode !== "chin") return;
  const s = side;
  ctx.save();
  setInk(ctx, 2.8);
  ctx.fillStyle = PAL.body;
  if (mode === "chin") {
    ctx.translate(s * 9.5, 22.0);
    ctx.rotate(s * 0.4);
    ctx.beginPath();
    ctx.ellipse(0, 0, 4.5, 5.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.translate(s * 11.5, 24.5);
    ctx.rotate(-s * 0.3);
    ctx.beginPath();
    ctx.ellipse(0, 0, 4.5, 5.0, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawCrossedArms(ctx) {
  ctx.save();
  setInk(ctx, 2.7);
  ctx.fillStyle = PAL.body;
  ctx.beginPath();
  ctx.ellipse(-2.5, 24.5, 9.2, 3.3, 0.34, 0, Math.PI * 2);
  ctx.fill(); ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(2.5, 24.5, 9.2, 3.3, -0.34, 0, Math.PI * 2);
  ctx.fill(); ctx.stroke();
  ctx.restore();
}

/* ========================= ICONIC CHIIKAWA USAGI FACE ========================= */

function drawEyebrows(ctx, fx, fy, style = "normal") {
  if (style === "none") return;
  ctx.save();
  setInk(ctx, 2.5);
  if (style === "normal") {
    // Classic Usagi wide curved arching eyebrows wrapping over upper-outer eyes!
    ctx.beginPath();
    ctx.moveTo(fx - 9.2, fy - 14.2);
    ctx.quadraticCurveTo(fx - 17.8, fy - 13.0, fx - 21.4, fy - 4.2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(fx + 9.2, fy - 14.2);
    ctx.quadraticCurveTo(fx + 17.8, fy - 13.0, fx + 21.4, fy - 4.2);
    ctx.stroke();
  } else if (style === "curious") {
    // Raised curious eyebrows (for 02 Help)
    ctx.beginPath();
    ctx.moveTo(fx - 9.0, fy - 15.2);
    ctx.quadraticCurveTo(fx - 17.2, fy - 14.2, fx - 20.8, fy - 6.2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(fx + 9.0, fy - 13.8);
    ctx.quadraticCurveTo(fx + 17.4, fy - 12.2, fx + 20.8, fy - 4.2);
    ctx.stroke();
  } else if (style === "happy") {
    // Softly lifted happy eyebrows
    ctx.beginPath();
    ctx.moveTo(fx - 9.5, fy - 15.0);
    ctx.quadraticCurveTo(fx - 17.5, fy - 13.8, fx - 21.0, fy - 5.5);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(fx + 9.5, fy - 15.0);
    ctx.quadraticCurveTo(fx + 17.5, fy - 13.8, fx + 21.0, fy - 5.5);
    ctx.stroke();
  }
  ctx.restore();
}

function drawCheek(ctx, x, y) {
  ctx.save();
  ctx.fillStyle = PAL.blush;
  ctx.beginPath();
  ctx.ellipse(x, y, 6.4, 3.6, 0, 0, Math.PI * 2);
  ctx.fill();

  // 3 bold iconic diagonal hatch strokes '///'
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = 1.85;
  ctx.lineCap = "round";
  for (let i = -1; i <= 1; i++) {
    const ox = x + i * 2.55;
    ctx.beginPath();
    ctx.moveTo(ox - 0.9, y + 1.55);
    ctx.lineTo(ox + 1.0, y - 1.55);
    ctx.stroke();
  }
  ctx.restore();
}

function drawEye(ctx, x, y, type = "open") {
  ctx.save();
  ctx.translate(x, y);
  setInk(ctx, 2.9);

  if (type === "open" || type === "big") {
    // Nagano's iconic glossy round dark eye with BIG top catchlight + tiny bottom-left sparkle!
    const r = type === "big" ? 5.6 : 4.4;
    ctx.fillStyle = PAL.ink;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Primary large white catchlight (top-center / slightly left)
    ctx.fillStyle = PAL.white;
    ctx.beginPath();
    ctx.arc(-0.35, -r * 0.34, r * 0.40, 0, Math.PI * 2);
    ctx.fill();

    // Tiny secondary lower catchlight
    ctx.beginPath();
    ctx.arc(-r * 0.25, r * 0.42, r * 0.16, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === "down") {
    const r = 3.9;
    ctx.fillStyle = PAL.ink;
    ctx.beginPath();
    ctx.arc(0, 1.2, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PAL.white;
    ctx.beginPath();
    ctx.arc(-0.3, -0.1, r * 0.38, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === "winkR") {
    // Crisp '<' wink matching hero_usagi_grid.png
    ctx.beginPath();
    ctx.moveTo(4.2, -2.5);
    ctx.lineTo(-3.2, 0.3);
    ctx.lineTo(4.2, 2.6);
    ctx.stroke();
  } else if (type === "winkL") {
    ctx.beginPath();
    ctx.moveTo(-4.2, -2.5);
    ctx.lineTo(3.2, 0.3);
    ctx.lineTo(-4.2, 2.6);
    ctx.stroke();
  } else if (type === "happy") {
    ctx.beginPath();
    ctx.arc(0, 1.8, 4.1, Math.PI * 1.15, Math.PI * 1.85, false);
    ctx.stroke();
  } else if (type === "closed") {
    ctx.beginPath();
    ctx.arc(0, -1.2, 3.9, Math.PI * 0.15, Math.PI * 0.85, false);
    ctx.stroke();
  }
  ctx.restore();
}

function drawMouth(ctx, x, y, type = "open") {
  ctx.save();
  ctx.translate(x, y);
  setInk(ctx, 2.5);

  if (type === "open") {
    // Open U-shaped soft coral-pink mouth
    ctx.beginPath();
    ctx.moveTo(-3.0, 2.0);
    ctx.bezierCurveTo(-3.0, 9.2, -1.5, 11.0, 0, 11.0);
    ctx.bezierCurveTo(1.5, 11.0, 3.0, 9.2, 3.0, 2.0);
    ctx.closePath();
    ctx.fillStyle = PAL.mouth;
    ctx.fill();
    ctx.stroke();

    // Cute tiny dark-brown nose dot sitting on center peak of 'ω'
    ctx.fillStyle = PAL.ink;
    ctx.beginPath();
    ctx.arc(0, -0.2, 1.55, 0, Math.PI * 2);
    ctx.fill();

    // Classic Usagi 'ω' upper lip
    ctx.beginPath();
    ctx.moveTo(-5.0, 1.5);
    ctx.quadraticCurveTo(-2.5, 4.2, 0, 0.9);
    ctx.quadraticCurveTo(2.5, 4.2, 5.0, 1.5);
    ctx.stroke();

    // Signature tiny curved chin dimple underneath!
    setInk(ctx, 2.0);
    ctx.beginPath();
    ctx.arc(0, 12.2, 2.5, Math.PI * 0.2, Math.PI * 0.8, false);
    ctx.stroke();
  } else if (type === "w") {
    ctx.fillStyle = PAL.ink;
    ctx.beginPath();
    ctx.arc(0, 0.2, 1.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(-4.8, 1.8);
    ctx.quadraticCurveTo(-2.4, 4.3, 0, 1.2);
    ctx.quadraticCurveTo(2.4, 4.3, 4.8, 1.8);
    ctx.stroke();
  } else if (type === "o") {
    ctx.beginPath();
    ctx.arc(0, 3.6, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = PAL.mouth;
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawAccentLines(ctx, x, y, dir = 1, count = 3) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir, 1);
  setInk(ctx, 3.3);
  const segs = count === 2
    ? [
        [2, -8, 8.5, -13],
        [4,  1, 11.5, -1],
      ]
    : [
        [1, -11, 7.5, -17],
        [4,  -2, 12.2, -4.5],
        [4,   7, 12.0,  8.2],
      ];
  for (const [x0, y0, x1, y1] of segs) {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.restore();
}

function drawMotionArcs(ctx, x, y, dir = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir, 1);
  setInk(ctx, 2.1);
  ctx.beginPath();
  ctx.arc(0, 0, 5.5, -0.65, 0.65);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(3.6, 0, 5.5, -0.55, 0.55);
  ctx.stroke();
  ctx.restore();
}

function drawSweatDrop(ctx, x, y, s = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.moveTo(0, -4.8);
  ctx.quadraticCurveTo(3.8, 1.2, 0, 4.0);
  ctx.quadraticCurveTo(-3.8, 1.2, 0, -4.8);
  ctx.closePath();
  ctx.fillStyle = PAL.lens;
  ctx.fill();
  setInk(ctx, 2.0);
  ctx.stroke();
  ctx.restore();
}

/**
 * Draws full Chiikawa Usagi at (cx, cy) = head center!
 * Default scale (0.94) fits ears + head + legs + pointer icon cleanly inside 128×128.
 */
function drawUsagi(ctx, opts = {}) {
  const {
    cx = 76,
    cy = 74,
    rot = 0,
    sx = 0.92,
    sy = 0.92,
    earLTilt = -0.05,
    earLBend = 0,
    earRTilt = 0.05,
    earRBend = 0,
    earLen = 30,
    armL = "down",
    armR = "down",
    armsCrossed = false,
    legPose = "stand",
    brows = "normal",
    eyeL = "open",
    eyeR = "open",
    mouth = "open",
    faceX = 0,
    faceY = 0,
    sweat = 0,
    accentR = 0,
    accentL = 0,
    shakeL = false,
    shakeR = false,
    beforeBody = null,
    afterBody = null,
    afterFace = null,
  } = opts;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.scale(sx, sy);

  if (beforeBody) beforeBody(ctx);

  // Plush bunny ears springing from top of head (-21.0)
  drawEar(ctx, -6.2, -21.0, earLTilt, earLBend, earLen, 5.8);
  drawEar(ctx, 6.2, -21.0, earRTilt, earRBend, earLen, 5.8);

  // Seamless single-contour mochi head + neck pinch + arms + torso + legs
  drawUsagiSilhouette(ctx, { armL, armR, legPose });

  // Seamlessly merge ear bases into top of forehead (zero line crossing ear base!)
  blendEarSeam(ctx, -6.2, -20.5, earLTilt, 5.6);
  blendEarSeam(ctx, 6.2, -20.5, earRTilt, 5.6);

  // Re-touch the lower tip of the soft pink inner ears so they flow cleanly into the forehead
  const drawInnerEarBase = (ex, ey, etilt) => {
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(etilt);
    ctx.fillStyle = PAL.earInner;
    ctx.beginPath();
    ctx.ellipse(0, -3.5, 2.7, 4.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  drawInnerEarBase(-6.2, -21.0, earLTilt);
  drawInnerEarBase(6.2, -21.0, earRTilt);

  if (afterBody) afterBody(ctx);

  // Iconic Chiikawa Usagi Face
  drawEyebrows(ctx, faceX, faceY, brows);
  drawCheek(ctx, faceX - 20.2, faceY + 5.6);
  drawCheek(ctx, faceX + 20.2, faceY + 5.6);
  drawEye(ctx, faceX - 10.6, faceY + 0.2, eyeL);
  drawEye(ctx, faceX + 10.6, faceY + 0.2, eyeR);
  drawMouth(ctx, faceX, faceY + 6.0, mouth);

  // Foreground paws
  drawFrontArm(ctx, -1, armL);
  drawFrontArm(ctx, 1, armR);
  if (armsCrossed) drawCrossedArms(ctx);

  // Sweat drops
  if (sweat >= 1) drawSweatDrop(ctx, 31, -4, 0.92);
  if (sweat >= 2) drawSweatDrop(ctx, 39, -14, 0.8);

  if (afterFace) afterFace(ctx);

  // Radiating joy accents / shake lines
  if (accentR > 0) drawAccentLines(ctx, 36.5, -2, 1, accentR);
  if (accentL > 0) drawAccentLines(ctx, -36.5, -2, -1, accentL);
  if (shakeL) drawMotionArcs(ctx, -37, 2, -1);
  if (shakeR) drawMotionArcs(ctx, 37, 2, 1);

  ctx.restore();
}

/* ========================= ALL 17 STATE ANIMATION CHOREOGRAPHIES ========================= */

function drawStateUsagi(ctx, stateId, f) {
  const phase = (f / 8) * Math.PI * 2;
  const wave = Math.sin(phase);
  const cosWave = Math.cos(phase);
  const bounce = Math.abs(wave);
  const tickScale = 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(phase * 2));

  switch (stateId) {
    case "normal": {
      const winkNow = f === 3 || f === 5 || f === 6;
      drawThemedArrow(ctx, USAGI_CURSOR_THEME, 10, 8, 1.0);
      drawUsagi(ctx, {
        cx: 72,
        cy: 73 - bounce * 2.4,
        sx: 0.84,
        sy: 0.84,
        rot: wave * 0.07,
        earLTilt: -0.08 + wave * 0.16,
        earLBend: Math.max(-4, wave * 5),
        earRTilt: 0.12 + Math.max(0, wave) * 0.42,
        earRBend: Math.max(0, wave * 13),
        eyeL: "open",
        eyeR: winkNow ? "winkR" : "open",
        mouth: "open",
        legPose: f % 2 === 0 ? "trotA" : "trotB",
        armL: winkNow ? "up" : "wave",
        armR: winkNow ? "up" : "wave",
        accentR: 2,
      });
      drawThemedTicks(ctx, 103, 29 - bounce * 1.6, 0.45 + wave * 0.14, PAL.heart, tickScale);
      break;
    }

    case "help": {
      const tilt = wave * 0.06 - 0.14;
      const badgeBob = -wave * 3.2;
      drawThemedArrow(ctx, USAGI_CURSOR_THEME, 10, 8, 0.98);
      drawUsagi(ctx, {
        cx: 71,
        cy: 74 - bounce * 1.6,
        sx: 0.84,
        sy: 0.84,
        rot: tilt,
        earLTilt: -0.18 + wave * 0.08,
        earLBend: -5,
        earRTilt: 0.12,
        earRBend: 4,
        brows: "curious",
        eyeL: "open",
        eyeR: "open",
        mouth: "o",
        armL: "chin",
        armR: "down",
        faceX: 1.4,
      });
      drawThemedBadge(ctx, USAGI_CURSOR_THEME, 99, 36, "question", badgeBob, wave * 0.16, 1.0);
      break;
    }

    case "working": {
      const leftTap = f % 2 === 0;
      const badgeBob = -wave * 2.0;
      drawThemedArrow(ctx, USAGI_CURSOR_THEME, 10, 8, 0.98);
      drawUsagi(ctx, {
        cx: 73,
        cy: 71 - (leftTap ? 0 : 1.8),
        sx: 0.82,
        sy: 0.82,
        legPose: "hidden",
        armL: "hidden",
        armR: "hidden",
        eyeL: "open",
        eyeR: "open",
        mouth: "open",
        faceY: -2,
        afterFace: (c) => {
          c.save();
          c.translate(0, 32);
          c.beginPath();
          c.roundRect(-27, -7, 54, 16, 5.5);
          c.fillStyle = PAL.blue;
          c.fill();
          setInk(c, 2.8);
          c.stroke();

          c.fillStyle = PAL.creamPaper;
          c.beginPath();
          c.roundRect(-21, -4.5, 42, 7.2, 2.2);
          c.fill();
          setInk(c, 1.8);
          c.stroke();

          for (let kx = -14; kx <= 14; kx += 7) {
            c.beginPath();
            c.moveTo(kx, -4.5);
            c.lineTo(kx, 2.7);
            c.stroke();
          }

          const lY = leftTap ? -4.5 : -9.5;
          const rY = leftTap ? -9.5 : -4.5;
          c.fillStyle = PAL.body;
          setInk(c, 2.6);
          c.beginPath();
          c.ellipse(-10.5, lY, 5.0, 4.0, 0.2, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.beginPath();
          c.ellipse(10.5, rY, 5.0, 4.0, -0.2, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      drawThemedBadge(ctx, USAGI_CURSOR_THEME, 98, 36, "clock", badgeBob, wave * 0.1, 0.96);
      break;
    }

    case "busy": {
      drawThemedSpinRing(ctx, USAGI_CURSOR_THEME, 64, 64, 43, f);
      drawUsagi(ctx, {
        cx: 64 + wave * 1.8,
        cy: 70 - Math.abs(Math.sin(phase * 2)) * 2.2,
        sx: 0.64,
        sy: 0.64,
        rot: wave * 0.12,
        earLTilt: -0.4,
        earLBend: -9,
        earRTilt: 0.4,
        earRBend: 9,
        earLen: 18,
        legPose: f % 2 === 0 ? "runA" : "runB",
        armL: "out",
        armR: "out",
        eyeL: f % 6 === 5 ? "happy" : "big",
        eyeR: "big",
        mouth: "open",
        sweat: 2,
        accentL: 2,
        accentR: 2,
      });
      break;
    }

    case "precision": {
      drawThemedCrosshair(ctx, USAGI_CURSOR_THEME, 38, 44, 21 + wave * 0.8, 0.9 + bounce * 0.22);
      drawUsagi(ctx, {
        cx: 81,
        cy: 72 - bounce * 1.8,
        sx: 0.84,
        sy: 0.84,
        brows: "curious",
        eyeL: f === 4 ? "winkL" : "big",
        eyeR: "big",
        mouth: "w",
        armL: "chin",
        armR: "out",
        faceX: -1.6,
        faceY: -0.3,
      });
      drawThemedStar(ctx, 102, 28, 4.6 + bounce * 2.2, phase * 0.45, PAL.goldHi, PAL.ink);
      break;
    }

    case "text": {
      const pageFlip = f / 8;
      drawThemedIBeam(ctx, USAGI_CURSOR_THEME, 30, 60, 42, wave * 0.4, f % 4 < 2 ? 1.0 : 0.0);
      drawUsagi(ctx, {
        cx: 75,
        cy: 73 - bounce * 1.4,
        sx: 0.8,
        sy: 0.8,
        rot: 0.02 + wave * 0.04,
        earLTilt: -0.06,
        earRTilt: 0.1,
        eyeL: f === 4 ? "happy" : "down",
        eyeR: f === 4 ? "happy" : "down",
        mouth: f === 4 ? "open" : "w",
        armL: "hidden",
        armR: "hidden",
        faceX: -1.0 + wave * 0.8,
        afterFace: (c) => {
          c.save();
          c.translate(-1, 29);
          c.beginPath();
          c.moveTo(0, -5);
          c.lineTo(-22, -9);
          c.lineTo(-23, 10);
          c.lineTo(0, 13);
          c.lineTo(23, 10);
          c.lineTo(22, -9);
          c.closePath();
          c.fillStyle = PAL.blue;
          c.fill();
          setInk(c, 2.6);
          c.stroke();
          c.beginPath();
          c.moveTo(0, -5);
          c.lineTo(0, 13);
          c.stroke();

          if (pageFlip > 0.1) {
            const px = (0.5 - pageFlip) * 26;
            c.beginPath();
            c.moveTo(0, 11);
            c.quadraticCurveTo(px * 0.7, -11 - pageFlip * 5, px, -12 - pageFlip * 4);
            c.quadraticCurveTo(px * 0.4, -5, 0, -5);
            c.closePath();
            c.fillStyle = PAL.white;
            c.fill();
            setInk(c, 2.0);
            c.stroke();
          }

          c.fillStyle = PAL.body;
          setInk(c, 2.5);
          c.beginPath();
          c.ellipse(-18, -1, 4.4, 4.8, 0.2, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.beginPath();
          c.ellipse(18, -1, 4.4, 4.8, -0.2, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      drawThemedStar(ctx, 101, 28, 4.4 + Math.abs(cosWave) * 2.0, phase * 0.35, PAL.goldHi, PAL.ink);
      break;
    }

    case "handwriting": {
      const drawWobble = Math.sin(phase * 2) * 0.11;
      const press = Math.abs(Math.sin(phase * 2)) * 1.4;
      const proud = f === 4;
      drawThemedPen(ctx, USAGI_CURSOR_THEME, 10, 10, drawWobble, press, phase);
      drawUsagi(ctx, {
        cx: 75,
        cy: 72 - bounce * 2.0,
        sx: 0.84,
        sy: 0.84,
        rot: -0.05 + wave * 0.05,
        brows: proud ? "happy" : "normal",
        eyeL: proud ? "happy" : "big",
        eyeR: proud ? "happy" : "big",
        mouth: proud ? "open" : "w",
        armL: "out",
        armR: "wave",
        legPose: f % 2 === 0 ? "trotA" : "trotB",
        accentR: 2,
        faceX: -1.5,
        faceY: -0.4,
      });
      drawThemedTicks(ctx, 101, 29 - bounce * 1.5, 0.5, PAL.heart, tickScale * 0.88);
      break;
    }

    case "unavailable": {
      const shake = Math.sin(phase * 2) * 2.0;
      drawThemedProhibition(ctx, USAGI_CURSOR_THEME, 38 + shake, 44, 20, shake * 0.06);
      drawUsagi(ctx, {
        cx: 82 + shake * 0.6,
        cy: 72,
        sx: 0.84,
        sy: 0.84,
        rot: 0.06 + shake * 0.04,
        earLTilt: -0.2,
        earLBend: -5,
        earRTilt: 0.2,
        earRBend: 5,
        brows: "curious",
        eyeL: f % 2 === 0 ? "winkL" : "open",
        eyeR: "open",
        mouth: "w",
        armsCrossed: true,
        armL: "hidden",
        armR: "hidden",
        shakeL: f === 2 || f === 5,
        shakeR: true,
      });
      drawThemedTicks(ctx, 104, 27, 0.5 + shake * 0.08, PAL.pin, tickScale * 0.88);
      break;
    }

    case "vertical": {
      const pogo = wave;
      const stretch = 1 + pogo * 0.1;
      const sx = 0.84 / Math.sqrt(stretch);
      const sy = 0.84 * stretch;
      drawThemedDoubleArrow(ctx, USAGI_CURSOR_THEME, 30, 62, Math.PI / 2, 43 + pogo * 2.8);
      drawUsagi(ctx, {
        cx: 75,
        cy: 74 - pogo * 4.0,
        sx,
        sy,
        earLTilt: -0.1,
        earLBend: -pogo * 6,
        earRTilt: 0.1,
        earRBend: pogo * 8,
        brows: pogo > 0.2 ? "happy" : "normal",
        eyeL: pogo > 0.3 ? "happy" : "open",
        eyeR: pogo > 0.3 ? "happy" : "open",
        mouth: pogo > 0 ? "open" : "w",
        armL: "up",
        armR: "up",
        legPose: pogo > 0 ? "runA" : "stand",
      });
      drawThemedTicks(ctx, 99, 27 - pogo * 1.2, 0.48, PAL.heart, tickScale * 0.88);
      break;
    }

    case "horizontal": {
      const slideX = wave * 2.5;
      const barX = 46 + slideX * 0.35;
      const r = 0.72 + wave * 0.08;
      drawThemedDoubleArrow(ctx, USAGI_CURSOR_THEME, barX, 62, 0, 30 + cosWave * 1.8);
      drawUsagi(ctx, {
        cx: 90 + slideX * 0.4,
        cy: 62 + wave * 2.8,
        sx: 0.76,
        sy: 0.76,
        rot: r,
        earLTilt: -0.35,
        earLBend: 6,
        earRTilt: 0.28,
        earRBend: 10,
        earLen: 22,
        brows: "happy",
        eyeL: "big",
        eyeR: f % 3 === 0 ? "winkR" : "big",
        mouth: "open",
        armL: "hidden",
        armR: "wave",
        legPose: f % 2 === 0 ? "runA" : "runB",
        accentR: 2,
      });
      drawUsagiMittenPaw(ctx, barX + 18, 62, 0.2, 0.78);
      drawThemedStar(ctx, 18, 40 - wave * 1.8, 4.0 + bounce * 1.5, phase * 0.4, PAL.goldHi, PAL.ink);
      break;
    }

    case "diagonal1": {
      const d = wave;
      drawThemedDoubleArrow(ctx, USAGI_CURSOR_THEME, 38, 44, Math.PI / 4, 26 + d * 2.2);
      drawUsagi(ctx, {
        cx: 80 - d * 2.0,
        cy: 72 - d * 2.0,
        sx: 0.83,
        sy: 0.83,
        rot: -0.09 + d * 0.06,
        earLBend: -5,
        earRBend: 8,
        eyeL: f === 4 ? "happy" : "open",
        eyeR: f === 4 ? "happy" : "open",
        mouth: "open",
        armL: "out",
        armR: "wave",
        legPose: f % 2 === 0 ? "runA" : "runB",
      });
      drawThemedStar(ctx, 99, 27, 4.6 + bounce * 2.2, phase * 0.5, PAL.goldHi, PAL.ink);
      break;
    }

    case "diagonal2": {
      const d = wave;
      const lift = [0, 0.08, 0.35, 0.72, 1.0, 0.85, 0.45, 0.12][f];
      const happy = f >= 3 && f <= 5;
      drawThemedDoubleArrow(ctx, USAGI_CURSOR_THEME, 38, 44, -Math.PI / 4, 26 + d * 2.2);
      drawUsagi(ctx, {
        cx: 81 - lift * 1.5,
        cy: 73 - lift * 2.5,
        sx: 0.8,
        sy: 0.8,
        rot: lift * 0.14,
        brows: happy ? "happy" : "normal",
        eyeL: happy ? "happy" : "open",
        eyeR: happy ? "happy" : "open",
        mouth: happy ? "open" : "w",
        armL: "hidden",
        armR: "hidden",
        faceX: 2,
        faceY: -2,
        accentR: f === 4 ? 2 : 0,
        afterFace: (c) => {
          c.save();
          c.translate(-17 + lift * 2, 32 - lift * 6);
          c.rotate(-0.15 - lift * 0.22);
          c.beginPath();
          c.roundRect(-14, -9, 28, 18, 7.5);
          c.fillStyle = PAL.pillow;
          c.fill();
          setInk(c, 2.5);
          c.stroke();
          c.fillStyle = PAL.body;
          setInk(c, 2.4);
          c.beginPath();
          c.ellipse(10, -1.5, 4.2, 4.0, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.beginPath();
          c.ellipse(8.5, 6.0, 4.1, 3.8, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      drawThemedStar(ctx, 99, 27, 4.4 + bounce * 2.0, -phase * 0.5, PAL.heart, PAL.ink);
      break;
    }

    case "move": {
      const bob = [0, -1, -2.5, -1, 0, -2.5, -1.5, -0.5][f];
      const tilt = [0, 0.04, 0.09, 0.06, -0.04, 0.09, 0.06, 0.02][f];
      drawThemedMoveArrows(ctx, USAGI_CURSOR_THEME, 38, 44, 21.5 + wave * 1.8);
      drawUsagi(ctx, {
        cx: 81,
        cy: 73 + bob,
        sx: 0.8,
        sy: 0.8,
        rot: tilt,
        legPose: f % 2 === 0 ? "trotA" : "trotB",
        armL: "hidden",
        armR: "hidden",
        eyeL: "open",
        eyeR: "open",
        mouth: "open",
        faceY: -2,
        afterFace: (c) => {
          c.save();
          c.translate(-1, 26);
          c.rotate(tilt * 0.6);
          c.fillStyle = PAL.creamPaper;
          c.beginPath();
          c.roundRect(-14, -8.5, 28, 17, 3.5);
          c.fill();
          setInk(c, 2.5);
          c.stroke();
          c.fillStyle = PAL.pudding;
          c.beginPath();
          c.moveTo(-6.0, 5.0);
          c.lineTo(-4.4, -3.0);
          c.lineTo(4.4, -3.0);
          c.lineTo(6.0, 5.0);
          c.closePath();
          c.fill();
          setInk(c, 1.8);
          c.stroke();
          c.fillStyle = PAL.caramel;
          c.beginPath();
          c.ellipse(0, -3.0, 4.6, 2.0, 0, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = PAL.body;
          setInk(c, 2.4);
          c.beginPath();
          c.ellipse(-14, 0, 4.0, 4.2, 0.2, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.beginPath();
          c.ellipse(14, 0, 4.0, 4.2, -0.2, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      drawThemedTicks(ctx, 102, 26 + bob * 0.7, 0.45, PAL.pin, tickScale * 0.86);
      break;
    }

    case "alternate": {
      const jump = Math.abs(wave);
      const arrowY = 14 - jump * 2.6;
      drawThemedUpArrow(ctx, USAGI_CURSOR_THEME, 34, arrowY, 44.5);
      drawUsagi(ctx, {
        cx: 77,
        cy: 72 - jump * 3.8,
        sx: 0.83,
        sy: 0.83,
        rot: -0.07,
        earLTilt: -0.15,
        earLBend: -8,
        earRTilt: 0.22,
        earRBend: 10,
        brows: "happy",
        eyeL: "big",
        eyeR: "happy",
        mouth: "open",
        armL: "wave",
        armR: "up",
        legPose: f % 2 === 0 ? "runA" : "runB",
        accentR: 2,
      });
      drawThemedStar(ctx, 25 + wave * 2.0, 84 + jump * 2.5, 4.4, phase * 0.5, PAL.goldHi, PAL.ink);
      drawThemedStar(ctx, 43 - wave * 2.0, 85 + jump * 2.0, 4.0, -phase * 0.5, PAL.heart, PAL.ink);
      break;
    }

    case "link": {
      const clickWave = Math.max(0, Math.sin(phase * 2)) * 1.4;
      const burst = f === 2 || f === 3 ? 1.0 : 0;
      drawThemedPointingHand(ctx, USAGI_CURSOR_THEME, 32, 12, clickWave, burst);
      drawUsagi(ctx, {
        cx: 75,
        cy: 73 - bounce * 2.2,
        sx: 0.85,
        sy: 0.85,
        brows: "happy",
        eyeL: f === 3 || f === 4 ? "winkL" : "big",
        eyeR: "happy",
        mouth: "open",
        armL: "up",
        armR: "wave",
        legPose: f % 2 === 0 ? "trotA" : "trotB",
        accentR: 2,
        faceX: -1.4,
      });
      drawThemedTicks(ctx, 100, 29 - bounce * 1.6, 0.42 + wave * 0.12, PAL.heart, tickScale);
      break;
    }

    case "pin": {
      const hop = Math.abs(wave);
      const pinSq = hop < 0.25 ? 0.88 : 1 + hop * 0.08;
      const pinBob = -hop * 5.2;
      const openAmt = [0.4, 0.55, 0.85, 0.95, 1.0, 1.0, 0.85, 0.65][f];
      const showPin = f === 4 || f === 5;
      drawThemedArrow(ctx, USAGI_CURSOR_THEME, 10, 8, 0.98);
      drawUsagi(ctx, {
        cx: 71,
        cy: 74 - bounce * 1.6,
        sx: 0.81,
        sy: 0.81,
        brows: showPin ? "happy" : "normal",
        eyeL: showPin ? "happy" : "open",
        eyeR: showPin ? "happy" : "open",
        mouth: showPin ? "open" : "w",
        armL: "hidden",
        armR: "hidden",
        faceY: -2,
        afterFace: (c) => {
          const mw = 13 + openAmt * 10;
          c.save();
          c.translate(0, 29);
          c.beginPath();
          c.moveTo(-mw, -8.5);
          c.lineTo(-mw * 0.33, -6.5);
          c.lineTo(mw * 0.33, -9.0);
          c.lineTo(mw, -6.5);
          c.lineTo(mw - 1.5, 9.5);
          c.lineTo(mw * 0.33, 7.5);
          c.lineTo(-mw * 0.33, 10.0);
          c.lineTo(-mw + 1.5, 7.5);
          c.closePath();
          c.fillStyle = PAL.creamPaper;
          c.fill();
          setInk(c, 2.4);
          c.stroke();

          c.fillStyle = PAL.body;
          setInk(c, 2.4);
          c.beginPath();
          c.ellipse(-mw - 0.5, 0, 4.0, 4.2, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.beginPath();
          c.ellipse(mw + 0.5, 0, 4.0, 4.2, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      drawThemedBadge(ctx, USAGI_CURSOR_THEME, 98, 40, "pin", pinBob, wave * 0.14, pinSq);
      break;
    }

    case "person":
    default: {
      const u = f / 8;
      const bow = f >= 4 && f <= 6 ? 0.15 : wave * 0.04;
      const heartY = 58 - u * 10;
      const heartR = 2.0 + Math.sin(u * Math.PI) * 3.4;
      drawThemedArrow(ctx, USAGI_CURSOR_THEME, 10, 8, 0.98);
      drawUsagi(ctx, {
        cx: 71,
        cy: 73 - bounce * 2.2,
        sx: 0.84,
        sy: 0.84,
        rot: bow,
        earLTilt: -0.06,
        earRTilt: 0.14,
        earRBend: 6,
        brows: "happy",
        eyeL: "happy",
        eyeR: "happy",
        mouth: "open",
        armL: "wave",
        armR: "wave",
        legPose: f % 2 === 0 ? "trotA" : "trotB",
        accentR: 2,
      });
      drawThemedBadge(ctx, USAGI_CURSOR_THEME, 97, 36, "person", wave * 2.2, wave * 0.09, 0.98);
      if (heartR > 0.3) {
        drawThemedStar(ctx, 109 + wave * 1.6, heartY, heartR, phase * 0.5, PAL.heart, PAL.ink);
      }
      break;
    }
  }
}

/* ========================= PUBLIC RENDERING & EXPORT API ========================= */

/**
 * Draws a single frame of a given Usagi cursor state onto any 2D canvas context
 * with unified outer white vinyl sticker rim via cursor-kit.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} stateId
 * @param {number} frameIndex  0..7
 * @param {number} sizePx      Output square size in pixels
 */
export function drawUsagiCursorFrame(ctx, stateId, frameIndex, sizePx = 128) {
  const f = ((frameIndex % 8) + 8) % 8;
  renderStickerFrame(ctx, sizePx, (sCtx) => drawStateUsagi(sCtx, stateId, f), PAL.white);
}

export function drawCursorFrame(ctx, stateId, frameIndex, sizePx = 128) {
  return drawUsagiCursorFrame(ctx, stateId, frameIndex, sizePx);
}

export function renderStateVerticalStripPngBase64(stateId, sizePx, frameCount = 8, scratch = null) {
  return renderStripShared(drawUsagiCursorFrame, stateId, sizePx, frameCount, scratch);
}

export function renderStateFramesPngBase64(stateId, sizePx, frameCount = 8, scratchFrame = null) {
  return renderFramesShared(drawUsagiCursorFrame, stateId, sizePx, frameCount, scratchFrame);
}

export { buildCursorPackPayloadAsync, buildWindowsAniPackPayloadAsync };
