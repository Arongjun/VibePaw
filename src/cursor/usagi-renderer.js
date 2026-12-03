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

const INK_W = 3.7;

function setInk(ctx, w = INK_W) {
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = w;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
}

function drawDiamond(ctx, x, y, r, alpha = 0.92) {
  if (r <= 0.2 || alpha <= 0.02) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = PAL.sparkle;
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.65);
  ctx.quadraticCurveTo(x + r * 0.14, y - r * 0.14, x + r, y);
  ctx.quadraticCurveTo(x + r * 0.14, y + r * 0.14, x, y + r * 1.65);
  ctx.quadraticCurveTo(x - r * 0.14, y + r * 0.14, x - r, y);
  ctx.quadraticCurveTo(x - r * 0.14, y - r * 0.14, x, y - r * 1.65);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSparkles(ctx, f) {
  const p1 = 0.72 + 0.28 * Math.sin((f / 8) * Math.PI * 2);
  const p2 = 0.72 + 0.28 * Math.cos((f / 8) * Math.PI * 2);
  drawDiamond(ctx, 114, 21, 3.8 * p1, 0.72 + 0.25 * p1);
  drawDiamond(ctx, 41, 112, 2.9 * p2, 0.60 + 0.30 * p2);
}

/* ========================= 17 TOP-LEFT CURSOR ICONS ========================= */

function drawPointerArrow(ctx, x = 7, y = 6, scale = 1.0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  // Clean sharp classic arrow matching hero poster silhouette
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(27.5, 20.5);
  ctx.lineTo(15.2, 21.8);
  ctx.lineTo(21.4, 34.8);
  ctx.lineTo(14.5, 38.2);
  ctx.lineTo(8.5, 25.2);
  ctx.lineTo(0.8, 32.8);
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, 0, 22, 36);
  grad.addColorStop(0, PAL.goldHi);
  grad.addColorStop(1, PAL.gold);
  ctx.fillStyle = grad;
  ctx.fill();
  setInk(ctx, 3.3);
  ctx.lineJoin = "miter";
  ctx.miterLimit = 4;
  ctx.stroke();
  ctx.restore();
}

function drawDoubleArrow(ctx, cx, cy, angleRad, len = 19) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angleRad);

  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(0, -len);
    ctx.lineTo(7.2, -len + 7.6);
    ctx.lineTo(2.7, -len + 7.6);
    ctx.lineTo(2.7, len - 7.6);
    ctx.lineTo(7.2, len - 7.6);
    ctx.lineTo(0, len);
    ctx.lineTo(-7.2, len - 7.6);
    ctx.lineTo(-2.7, len - 7.6);
    ctx.lineTo(-2.7, -len + 7.6);
    ctx.lineTo(-7.2, -len + 7.6);
    ctx.closePath();
  };

  trace();
  ctx.fillStyle = PAL.gold;
  ctx.fill();
  setInk(ctx, 2.6);
  ctx.stroke();
  ctx.restore();
}

function drawCursorIcon(ctx, stateId, f) {
  switch (stateId) {
    case "normal":
    case "handwriting":
      drawPointerArrow(ctx, 7, 6, 1.0);
      break;

    case "help": {
      drawPointerArrow(ctx, 7, 6, 0.96);
      ctx.save();
      ctx.translate(35.5, 15);
      ctx.strokeStyle = PAL.ink;
      ctx.lineWidth = 5.6;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(0, -4.5, 4.5, Math.PI * 1.05, Math.PI * 0.25, false);
      ctx.quadraticCurveTo(3.2, 0.2, 0.2, 1.7);
      ctx.lineTo(0.2, 3.3);
      ctx.stroke();

      ctx.strokeStyle = PAL.heart;
      ctx.lineWidth = 2.6;
      ctx.stroke();

      ctx.fillStyle = PAL.ink;
      ctx.beginPath();
      ctx.arc(0.2, 8.6, 2.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PAL.heart;
      ctx.beginPath();
      ctx.arc(0.2, 8.6, 1.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      break;
    }

    case "working": {
      drawPointerArrow(ctx, 7, 6, 0.96);
      const cx = 23, cy = 17, R = 12.0;
      for (let i = 0; i < 8; i++) {
        const ang = ((i - f) / 8) * Math.PI * 2 - Math.PI / 2;
        const step = (i - f + 8) % 8;
        const alpha = 0.24 + (step / 7) * 0.76;
        const rad = 1.8 + (step / 7) * 1.25;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = PAL.dotRing;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      break;
    }

    case "busy": {
      const cx = 24, cy = 24, R = 13.5;
      for (let i = 0; i < 8; i++) {
        const ang = ((i + f) / 8) * Math.PI * 2 - Math.PI / 2;
        const alpha = 0.22 + (i / 7) * 0.78;
        const rad = 2.0 + (i / 7) * 1.5;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = PAL.dotRing;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      break;
    }

    case "precision": {
      const cx = 24, cy = 24, gap = 3.5, arm = 17.5, d = 2.4;
      const drawBars = (color, w) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = w;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(cx - d, cy - arm); ctx.lineTo(cx - d, cy - gap);
        ctx.moveTo(cx + d, cy - arm); ctx.lineTo(cx + d, cy - gap);
        ctx.moveTo(cx - d, cy + gap); ctx.lineTo(cx - d, cy + arm);
        ctx.moveTo(cx + d, cy + gap); ctx.lineTo(cx + d, cy + arm);
        ctx.moveTo(cx - arm, cy - d); ctx.lineTo(cx - gap, cy - d);
        ctx.moveTo(cx - arm, cy + d); ctx.lineTo(cx - gap, cy + d);
        ctx.moveTo(cx + gap, cy - d); ctx.lineTo(cx + arm, cy - d);
        ctx.moveTo(cx + gap, cy + d); ctx.lineTo(cx + arm, cy + d);
        ctx.stroke();
      };
      drawBars("rgba(255,255,255,0.85)", 4.2);
      drawBars(PAL.ink, 2.0);
      break;
    }

    case "text": {
      const cx = 22, cy = 24, h = 15, sw = 9.0;
      const drawBeam = (color, w) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = w;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(cx - sw, cy - h - 2.2); ctx.lineTo(cx + sw, cy - h - 2.2);
        ctx.moveTo(cx - sw, cy - h + 1.2); ctx.lineTo(cx + sw, cy - h + 1.2);
        ctx.moveTo(cx - sw, cy + h - 1.2); ctx.lineTo(cx + sw, cy + h - 1.2);
        ctx.moveTo(cx - sw, cy + h + 2.2); ctx.lineTo(cx + sw, cy + h + 2.2);
        ctx.moveTo(cx - 2.2, cy - h + 1.2); ctx.lineTo(cx - 2.2, cy + h - 1.2);
        ctx.moveTo(cx + 2.2, cy - h + 1.2); ctx.lineTo(cx + 2.2, cy + h - 1.2);
        ctx.stroke();
      };
      drawBeam("rgba(255,255,255,0.85)", 4.0);
      drawBeam(PAL.ink, 1.9);
      break;
    }

    case "unavailable": {
      const cx = 22, cy = 22, R = 13.8, r = 9.0;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fillStyle = PAL.forbid;
      ctx.fill();
      setInk(ctx, 2.7);
      ctx.stroke();

      ctx.save();
      ctx.globalCompositeOperation = "destination-out";
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      setInk(ctx, 2.3);
      ctx.stroke();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = PAL.forbid;
      ctx.beginPath();
      ctx.rect(-R + 1.2, -2.6, (R - 1.2) * 2, 5.2);
      ctx.fill();
      setInk(ctx, 2.2);
      ctx.beginPath();
      ctx.moveTo(-r + 0.5, -2.6); ctx.lineTo(r - 0.5, -2.6);
      ctx.moveTo(-r + 0.5, 2.6); ctx.lineTo(r - 0.5, 2.6);
      ctx.stroke();
      ctx.restore();
      ctx.restore();
      break;
    }

    case "vertical":
      drawDoubleArrow(ctx, 20, 24, 0, 18.5);
      break;

    case "horizontal":
      drawDoubleArrow(ctx, 24, 20, Math.PI / 2, 18.5);
      break;

    case "diagonal1":
      drawDoubleArrow(ctx, 24, 24, -Math.PI / 4, 19.5);
      break;

    case "diagonal2":
      drawDoubleArrow(ctx, 24, 24, Math.PI / 4, 19.5);
      break;

    case "move": {
      ctx.save();
      ctx.translate(24, 24);
      const L = 17.5, H = 6.2, S = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, -L);
      ctx.lineTo(H, -L + 6.4); ctx.lineTo(S, -L + 6.4);
      ctx.lineTo(S, -S);
      ctx.lineTo(L - 6.4, -S); ctx.lineTo(L - 6.4, -H);
      ctx.lineTo(L, 0);
      ctx.lineTo(L - 6.4, H); ctx.lineTo(L - 6.4, S);
      ctx.lineTo(S, S);
      ctx.lineTo(S, L - 6.4); ctx.lineTo(H, L - 6.4);
      ctx.lineTo(0, L);
      ctx.lineTo(-H, L - 6.4); ctx.lineTo(-S, L - 6.4);
      ctx.lineTo(-S, S);
      ctx.lineTo(-L + 6.4, S); ctx.lineTo(-L + 6.4, H);
      ctx.lineTo(-L, 0);
      ctx.lineTo(-L + 6.4, -H); ctx.lineTo(-L + 6.4, -S);
      ctx.lineTo(-S, -S);
      ctx.lineTo(-S, -L + 6.4); ctx.lineTo(-H, -L + 6.4);
      ctx.closePath();
      ctx.fillStyle = PAL.gold;
      ctx.fill();
      setInk(ctx, 2.3);
      ctx.stroke();
      ctx.restore();
      break;
    }

    case "alternate": {
      ctx.save();
      ctx.translate(18, 6);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(8.2, 10.0);
      ctx.lineTo(3.0, 10.0);
      ctx.lineTo(3.0, 34);
      ctx.lineTo(-3.0, 34);
      ctx.lineTo(-3.0, 10.0);
      ctx.lineTo(-8.2, 10.0);
      ctx.closePath();
      ctx.fillStyle = PAL.gold;
      ctx.fill();
      setInk(ctx, 2.6);
      ctx.stroke();
      ctx.restore();
      break;
    }

    case "link": {
      drawPointerArrow(ctx, 7, 6, 0.96);
      ctx.save();
      ctx.beginPath();
      ctx.arc(35.5, 14.5, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = PAL.heart;
      ctx.fill();
      setInk(ctx, 2.4);
      ctx.stroke();
      ctx.restore();
      break;
    }

    case "pin": {
      drawPointerArrow(ctx, 7, 6, 0.96);
      ctx.save();
      ctx.beginPath();
      ctx.arc(35.5, 14.5, 5.8, 0, Math.PI * 2);
      ctx.fillStyle = PAL.heart;
      ctx.fill();
      setInk(ctx, 2.3);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(35.5, 14.5, 2.1, 0, Math.PI * 2);
      ctx.fillStyle = PAL.ink;
      ctx.fill();
      ctx.restore();
      break;
    }

    case "person": {
      drawPointerArrow(ctx, 7, 6, 0.96);
      ctx.save();
      ctx.beginPath();
      ctx.arc(35.5, 14.5, 6.2, 0, Math.PI * 2);
      ctx.fillStyle = PAL.personBg;
      ctx.fill();
      setInk(ctx, 2.2);
      ctx.stroke();
      ctx.fillStyle = PAL.ink;
      ctx.beginPath();
      ctx.arc(35.5, 12.6, 2.0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(35.5, 18.8, 3.6, Math.PI * 1.12, Math.PI * 1.88, false);
      ctx.fill();
      ctx.restore();
      break;
    }
  }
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
  switch (stateId) {
    /* 01 普通选择 Normal: iconic right-ear flop + left-ear lean + wink '<' + joyful arm pop! */
    case "normal": {
      const cfg = [
        { cy: 76, earLTilt: -0.04, earLBend: 0,  earRTilt: 0.06, earRBend: 0,  eyeR: "open",  armL: "down", armR: "down", accentR: 0, accentL: 0 },
        { cy: 75, earLTilt: 0.04,  earLBend: 1,  earRTilt: 0.16, earRBend: 4,  eyeR: "open",  armL: "down", armR: "down", accentR: 0, accentL: 0 },
        { cy: 74, earLTilt: 0.16,  earLBend: 4,  earRTilt: 0.52, earRBend: 14, eyeR: "open",  armL: "down", armR: "down", accentR: 2, accentL: 0 },
        { cy: 74, earLTilt: 0.20,  earLBend: 5,  earRTilt: 0.62, earRBend: 16, eyeR: "winkR", armL: "down", armR: "down", accentR: 3, accentL: 0 },
        { cy: 72, earLTilt: -0.05, earLBend: 0,  earRTilt: 0.08, earRBend: 1,  eyeR: "winkR", armL: "up",   armR: "up",   accentR: 2, accentL: 2 },
        { cy: 74, earLTilt: 0.18,  earLBend: 4,  earRTilt: 0.60, earRBend: 15, eyeR: "winkR", armL: "down", armR: "down", accentR: 3, accentL: 0 },
        { cy: 75, earLTilt: 0.12,  earLBend: 3,  earRTilt: 0.42, earRBend: 11, eyeR: "winkR", armL: "down", armR: "down", accentR: 2, accentL: 0 },
        { cy: 76, earLTilt: 0.04,  earLBend: 1,  earRTilt: 0.15, earRBend: 3,  eyeR: "open",  armL: "down", armR: "down", accentR: 0, accentL: 0 },
      ][f];
      drawUsagi(ctx, {
        cx: 75,
        cy: cfg.cy,
        earLTilt: cfg.earLTilt,
        earLBend: cfg.earLBend,
        earRTilt: cfg.earRTilt,
        earRBend: cfg.earRBend,
        eyeL: "open",
        eyeR: cfg.eyeR,
        mouth: "open",
        armL: cfg.armL,
        armR: cfg.armR,
        accentR: cfg.accentR,
        accentL: cfg.accentL,
      });
      break;
    }

    /* 02 帮助选择 Help: curious head tilt left + paw on chin + 'o' mouth */
    case "help": {
      const rots = [0, -0.04, -0.10, -0.16, -0.22, -0.20, -0.12, -0.04];
      const chin = f >= 2 && f <= 6;
      drawUsagi(ctx, {
        cx: 76,
        cy: 76 - (chin ? 1 : 0),
        rot: rots[f],
        earLTilt: -0.08 + rots[f] * 0.35,
        earRTilt: 0.04 + rots[f] * 0.35,
        brows: "curious",
        eyeL: "open",
        eyeR: "open",
        mouth: "o",
        armL: chin ? "chin" : "down",
        armR: "down",
        accentR: f === 4 || f === 5 ? 2 : 0,
      });
      break;
    }

    /* 03 后台工作 Working: energetic keyboard typing */
    case "working": {
      const bob = f % 2 === 0 ? 0 : -1.8;
      const leftTap = f % 2 === 0;
      drawUsagi(ctx, {
        cx: 76,
        cy: 72 + bob,
        sx: 0.90,
        sy: 0.90,
        legPose: "hidden",
        armL: "hidden",
        armR: "hidden",
        eyeL: "open",
        eyeR: "open",
        mouth: "open",
        faceY: -2,
        afterFace: (c) => {
          c.save();
          c.translate(0, 33);
          c.beginPath();
          c.roundRect(-30, -8, 60, 18, 6.5);
          c.fillStyle = PAL.blue;
          c.fill();
          setInk(c, 3.0);
          c.stroke();

          c.fillStyle = PAL.creamPaper;
          c.beginPath();
          c.roundRect(-23.5, -5.2, 47, 8.2, 2.5);
          c.fill();
          setInk(c, 2.0);
          c.stroke();

          for (let kx = -15.5; kx <= 15.5; kx += 7.75) {
            c.beginPath();
            c.moveTo(kx, -5.2);
            c.lineTo(kx, 3.0);
            c.stroke();
          }

          const lY = leftTap ? -5.0 : -10.5;
          const rY = leftTap ? -10.5 : -5.0;
          c.fillStyle = PAL.body;
          setInk(c, 2.8);
          c.beginPath();
          c.ellipse(-12, lY, 5.4, 4.4, 0.2, 0, Math.PI * 2);
          c.fill(); c.stroke();
          c.beginPath();
          c.ellipse(12, rY, 5.4, 4.4, -0.2, 0, Math.PI * 2);
          c.fill(); c.stroke();

          if (f === 3 || f === 5 || f === 7) {
            drawMotionArcs(c, leftTap ? -30 : 30, -6, leftTap ? -1 : 1);
          }
          c.restore();
        },
      });
      break;
    }

    /* 04 忙碌 Busy: frantic running in place with flying sweat drops */
    case "busy": {
      const lean = [0.02, 0.05, 0.10, 0.12, 0.08, 0.12, 0.08, 0.04][f];
      const bob = [0, -2, -1, -3, 0, -3, -1, -2][f];
      const leg = f % 2 === 0 ? "runA" : "runB";
      drawUsagi(ctx, {
        cx: 76,
        cy: 76 + bob,
        rot: lean,
        earLTilt: -0.10,
        earRTilt: 0.12,
        armL: f % 2 === 0 ? "up" : "down",
        armR: f % 2 === 0 ? "down" : "up",
        legPose: leg,
        eyeL: "open",
        eyeR: "open",
        mouth: "open",
        sweat: (f === 4 || f === 5) ? 2 : 1,
        afterFace: (c) => {
          if (f >= 2 && f <= 6) {
            setInk(c, 2.1);
            c.beginPath();
            c.moveTo(-24, 38); c.lineTo(-19, 41);
            c.moveTo(20, 41);  c.lineTo(25, 37);
            c.stroke();
          }
        },
      });
      break;
    }

    /* 05 精确选择 Precision: raises magnifying glass over right eye! */
    case "precision": {
      const lensFrames = [
        { show: false },
        { show: false },
        { show: true, lx: 28, ly: 12, r: 9.5,  eyeL: "open",  inEye: null,    acc: 2 },
        { show: true, lx: 19, ly: 4,  r: 11.2, eyeL: "open",  inEye: "open",  acc: 2 },
        { show: true, lx: 13, ly: 0,  r: 12.5, eyeL: "winkL", inEye: "winkR", acc: 3 },
        { show: true, lx: 13, ly: 0,  r: 12.5, eyeL: "open",  inEye: "big",   acc: 3 },
        { show: true, lx: 19, ly: 5,  r: 10.8, eyeL: "open",  inEye: null,    acc: 2 },
        { show: true, lx: 27, ly: 13, r: 9.2,  eyeL: "open",  inEye: null,    acc: 2 },
      ][f];
      drawUsagi(ctx, {
        cx: 74,
        cy: 76,
        eyeL: lensFrames.show ? lensFrames.eyeL : "open",
        eyeR: lensFrames.show && lensFrames.inEye ? "closed" : "open",
        mouth: "open",
        armL: "down",
        armR: lensFrames.show ? "out" : "down",
        accentR: lensFrames.show ? lensFrames.acc : 0,
        afterFace: (c) => {
          if (!lensFrames.show) return;
          const { lx, ly, r, inEye } = lensFrames;
          c.save();
          setInk(c, 4.0);
          c.beginPath();
          c.moveTo(lx + r * 0.50, ly + r * 0.72);
          c.lineTo(lx + r * 1.00, ly + r * 1.55);
          c.stroke();

          c.beginPath();
          c.arc(lx, ly, r, 0, Math.PI * 2);
          c.fillStyle = "rgba(205, 236, 252, 0.90)";
          c.fill();

          if (inEye) {
            drawEye(c, lx - 0.6, ly, inEye);
          }

          c.strokeStyle = "rgba(255,255,255,0.92)";
          c.lineWidth = 2.1;
          c.beginPath();
          c.arc(lx, ly, r * 0.68, Math.PI * 1.15, Math.PI * 1.55);
          c.stroke();

          c.beginPath();
          c.arc(lx, ly, r, 0, Math.PI * 2);
          setInk(c, 3.0);
          c.stroke();
          c.restore();
        },
      });
      break;
    }

    /* 06 文本选择 Text: reading sky-blue open book + flipping white page */
    case "text": {
      const pageFlip = [0, 0, 0.55, 0.9, 0.25, 0, 0.45, 0.15][f];
      const nod = [0, 0.6, 0, -0.6, 0, 0.6, 0, 0][f];
      drawUsagi(ctx, {
        cx: 76,
        cy: 75 + nod,
        eyeL: "down",
        eyeR: "down",
        mouth: f === 4 || f === 5 ? "open" : "w",
        armL: "hidden",
        armR: "hidden",
        faceY: -3,
        afterFace: (c) => {
          c.save();
          c.translate(0, 29);
          c.beginPath();
          c.moveTo(0, -5);
          c.lineTo(-22, -10);
          c.lineTo(-20, 10);
          c.lineTo(0, 14);
          c.lineTo(20, 10);
          c.lineTo(22, -10);
          c.closePath();
          c.fillStyle = PAL.blue;
          c.fill();
          setInk(c, 2.9);
          c.stroke();

          c.beginPath();
          c.moveTo(0, -5);
          c.lineTo(0, 14);
          c.stroke();

          if (pageFlip > 0.1) {
            const px = (0.5 - pageFlip) * 28;
            c.beginPath();
            c.moveTo(0, 12);
            c.quadraticCurveTo(px * 0.7, -12 - pageFlip * 6, px, -13 - pageFlip * 4);
            c.quadraticCurveTo(px * 0.4, -5, 0, -5);
            c.closePath();
            c.fillStyle = PAL.white;
            c.fill();
            setInk(c, 2.2);
            c.stroke();
          }

          c.fillStyle = PAL.body;
          setInk(c, 2.7);
          c.beginPath();
          c.ellipse(-20, -1, 4.6, 5.0, 0.2, 0, Math.PI * 2);
          c.fill(); c.stroke();
          c.beginPath();
          c.ellipse(20, -1, 4.6, 5.0, -0.2, 0, Math.PI * 2);
          c.fill(); c.stroke();

          if (f === 3 || f === 6) {
            drawMotionArcs(c, 27, 4, 1);
          }
          c.restore();
        },
      });
      break;
    }

    /* 07 手写 HandWriting: scribbling in open notebook + proud happy look up */
    case "handwriting": {
      const proud = f === 4;
      const penX = [-9, -2, 6, -4, -17, -8, 1, 8][f];
      const penY = [27, 29, 27, 29, 20, 28, 27, 29][f];
      drawUsagi(ctx, {
        cx: 76,
        cy: 74 + (proud ? -1.5 : 0),
        brows: proud ? "happy" : "normal",
        eyeL: proud ? "happy" : "down",
        eyeR: proud ? "happy" : "down",
        mouth: proud ? "open" : "w",
        armL: "hidden",
        armR: "down",
        faceY: proud ? -3 : -1,
        accentR: proud ? 3 : 0,
        afterFace: (c) => {
          c.save();
          c.translate(0, 34);
          c.beginPath();
          c.moveTo(0, -4.5);
          c.lineTo(-24, -6.5);
          c.lineTo(-25, 8);
          c.lineTo(0, 10);
          c.lineTo(25, 8);
          c.lineTo(24, -6.5);
          c.closePath();
          c.fillStyle = PAL.white;
          c.fill();
          setInk(c, 2.7);
          c.stroke();
          c.beginPath();
          c.moveTo(0, -4.5);
          c.lineTo(0, 10);
          c.stroke();

          c.strokeStyle = "#B59C8C";
          c.lineWidth = 1.5;
          c.beginPath();
          c.moveTo(-17, -1); c.lineTo(-5, -1);
          c.moveTo(-17, 3.5); c.lineTo(-7, 3.5);
          c.moveTo(5, -1); c.lineTo(16, -1);
          c.stroke();
          c.restore();

          c.save();
          c.translate(penX, penY);
          c.rotate(proud ? -0.75 : -0.45);
          c.fillStyle = PAL.gold;
          c.beginPath();
          c.roundRect(-2.4, -12, 4.8, 16, 1.5);
          c.fill();
          setInk(c, 2.1);
          c.stroke();
          c.fillStyle = PAL.ink;
          c.beginPath();
          c.moveTo(-2.2, 4); c.lineTo(2.2, 4); c.lineTo(0, 9);
          c.closePath();
          c.fill();
          c.fillStyle = PAL.body;
          c.beginPath();
          c.ellipse(-2.8, -2, 4.8, 4.5, 0, 0, Math.PI * 2);
          c.fill();
          setInk(c, 2.6);
          c.stroke();
          c.restore();

          if (f === 2 || f === 7) {
            drawMotionArcs(c, -29, 26, -1);
          }
        },
      });
      break;
    }

    /* 08 不可用 Unavailable: arms crossed X + vigorous head shake */
    case "unavailable": {
      const fx = [0, 0, -6.5, -1.5, 1.5, 6.5, 1.5, -5.5][f];
      const rot = [0, 0, -0.09, -0.02, 0.02, 0.09, 0.02, -0.08][f];
      drawUsagi(ctx, {
        cx: 76 + fx * 0.45,
        cy: 76,
        rot,
        eyeL: "open",
        eyeR: "open",
        mouth: "w",
        faceX: fx * 0.55,
        armL: "hidden",
        armR: "hidden",
        armsCrossed: true,
        shakeL: f === 2 || f === 7,
        shakeR: f === 5,
      });
      break;
    }

    /* 09 垂直调整 Vertical: joyful vertical jump + squash-and-stretch landing! */
    case "vertical": {
      const frames = [
        { cy: 77, sx: 0.92, sy: 0.92, arm: "down",  eye: "open",  mouth: "w",    acc: 0, dust: false },
        { cy: 77, sx: 0.94, sy: 0.90, arm: "down",  eye: "open",  mouth: "w",    acc: 0, dust: false },
        { cy: 69, sx: 0.87, sy: 0.98, arm: "up",    eye: "open",  mouth: "open", acc: 2, dust: false },
        { cy: 65, sx: 0.86, sy: 1.00, arm: "up",    eye: "happy", mouth: "open", acc: 2, dust: false },
        { cy: 84, sx: 1.03, sy: 0.78, arm: "front", eye: "happy", mouth: "w",    acc: 0, dust: true  },
        { cy: 76, sx: 0.92, sy: 0.92, arm: "down",  eye: "open",  mouth: "w",    acc: 0, dust: false },
        { cy: 67, sx: 0.87, sy: 0.98, arm: "up",    eye: "happy", mouth: "open", acc: 2, dust: false },
        { cy: 72, sx: 0.90, sy: 0.95, arm: "up",    eye: "open",  mouth: "open", acc: 2, dust: false },
      ][f];
      drawUsagi(ctx, {
        cx: 76,
        cy: frames.cy,
        sx: frames.sx,
        sy: frames.sy,
        brows: frames.eye === "happy" ? "happy" : "normal",
        eyeL: frames.eye,
        eyeR: frames.eye,
        mouth: frames.mouth,
        armL: frames.arm,
        armR: frames.arm,
        accentR: frames.acc,
        accentL: frames.acc,
        afterFace: (c) => {
          if (!frames.dust) return;
          setInk(c, 2.2);
          c.beginPath();
          c.moveTo(-34, 34); c.lineTo(-34, 41);
          c.moveTo(-29, 35); c.lineTo(-29, 41);
          c.moveTo(29, 35);  c.lineTo(29, 41);
          c.moveTo(34, 34);  c.lineTo(34, 41);
          c.stroke();
        },
      });
      break;
    }

    /* 10 水平调整 Horizontal: stretching peach-pink bowtie horizontally */
    case "horizontal": {
      const stretch = [0, 0.1, 0.65, 1.0, 1.0, 0.9, 0.55, 0.15][f];
      const happy = f === 4 || f === 5;
      drawUsagi(ctx, {
        cx: 76,
        cy: 76,
        sx: 0.92 * (1 + stretch * 0.05),
        sy: 0.92 * (1 - stretch * 0.025),
        brows: happy ? "happy" : "normal",
        eyeL: happy ? "happy" : "open",
        eyeR: happy ? "happy" : "open",
        mouth: f >= 2 && f <= 6 ? "open" : "w",
        armL: "hidden",
        armR: "hidden",
        accentR: stretch > 0.7 ? 2 : 0,
        accentL: stretch > 0.7 ? 2 : 0,
        afterFace: (c) => {
          const bw = 9.5 + stretch * 12.5;
          c.save();
          c.translate(0, 26);
          if (stretch > 0.25) {
            c.fillStyle = PAL.blush;
            setInk(c, 2.5);
            c.beginPath();
            c.roundRect(-bw - 8, -2.8, (bw + 8) * 2, 5.6, 2.6);
            c.fill();
            c.stroke();
          }
          c.fillStyle = PAL.heart;
          setInk(c, 2.6);
          c.beginPath();
          c.ellipse(-7.2, 0, 6.6, 5.0, -0.15, 0, Math.PI * 2);
          c.fill(); c.stroke();
          c.beginPath();
          c.ellipse(7.2, 0, 6.6, 5.0, 0.15, 0, Math.PI * 2);
          c.fill(); c.stroke();
          c.beginPath();
          c.arc(0, 0, 3.6, 0, Math.PI * 2);
          c.fill(); c.stroke();

          c.fillStyle = PAL.body;
          setInk(c, 2.7);
          const px = 12 + stretch * 16;
          c.beginPath();
          c.ellipse(-px, 0.5, 4.6, 4.3, 0, 0, Math.PI * 2);
          c.fill(); c.stroke();
          c.beginPath();
          c.ellipse(px, 0.5, 4.6, 4.3, 0, 0, Math.PI * 2);
          c.fill(); c.stroke();
          c.restore();
        },
      });
      break;
    }

    /* 11 对角调整 1 Diagonal1 (NW-SE): swishing golden star magic wand NW <-> SE */
    case "diagonal1": {
      const starX = [-36, -34, -27, -15, 16, 4, -24, -34][f];
      const starY = [-14, -12, 10, 27, 34, 30, 12, -10][f];
      const wandAng = [-0.65, -0.58, -1.25, -1.75, -2.25, -1.9, -1.3, -0.78][f];
      const happy = f === 4;
      drawUsagi(ctx, {
        cx: 83,
        cy: 76,
        sx: 0.90,
        sy: 0.90,
        rot: f <= 1 ? -0.05 : f === 4 ? 0.08 : 0,
        brows: happy ? "happy" : "normal",
        eyeL: happy ? "happy" : "open",
        eyeR: happy ? "happy" : "open",
        mouth: f >= 3 && f <= 5 ? "w" : "open",
        armL: "front",
        armR: "down",
        afterFace: (c) => {
          c.save();
          setInk(c, 3.1);
          c.beginPath();
          c.moveTo(-12, 23);
          c.lineTo(starX, starY);
          c.stroke();

          c.translate(starX, starY);
          c.rotate(wandAng * 0.4);
          c.beginPath();
          for (let i = 0; i < 10; i++) {
            const rad = i % 2 === 0 ? 8.8 : 4.4;
            const a = (i * Math.PI) / 5 - Math.PI / 2;
            if (i === 0) c.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
            else c.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
          }
          c.closePath();
          c.fillStyle = PAL.goldHi;
          c.fill();
          setInk(c, 2.4);
          c.stroke();

          if (f >= 2 && f <= 6) {
            drawAccentLines(c, 6, -4, 1, 2);
          }
          c.restore();
        },
      });
      break;
    }

    /* 12 对角调整 2 Diagonal2 (NE-SW): hugging fluffy pink pillow diagonally */
    case "diagonal2": {
      const lift = [0, 0.08, 0.35, 0.72, 1.0, 0.85, 0.45, 0.12][f];
      const happy = f >= 3 && f <= 5;
      drawUsagi(ctx, {
        cx: 82 - lift * 2,
        cy: 76 - lift * 3,
        sx: 0.90,
        sy: 0.90,
        rot: lift * 0.14,
        brows: happy ? "happy" : "normal",
        eyeL: happy ? "happy" : "open",
        eyeR: happy ? "happy" : "open",
        mouth: happy ? "open" : "w",
        armL: "hidden",
        armR: "hidden",
        faceX: 3,
        faceY: -3,
        accentR: f === 4 ? 3 : 0,
        afterFace: (c) => {
          c.save();
          c.translate(-21 + lift * 2, 34 - lift * 7);
          c.rotate(-0.15 - lift * 0.24);
          c.beginPath();
          c.roundRect(-16, -10, 32, 20, 8.5);
          c.fillStyle = PAL.pillow;
          c.fill();
          setInk(c, 2.8);
          c.stroke();
          for (const [nx, ny] of [[-14, -8.5], [14, -8.5], [-14, 8.5], [14, 8.5]]) {
            c.beginPath();
            c.arc(nx, ny, 2.8, 0, Math.PI * 2);
            c.fillStyle = PAL.pillow;
            c.fill();
            setInk(c, 2.2);
            c.stroke();
          }
          c.fillStyle = PAL.body;
          setInk(c, 2.6);
          c.beginPath();
          c.ellipse(12, -1.5, 4.6, 4.3, 0, 0, Math.PI * 2);
          c.fill(); c.stroke();
          c.beginPath();
          c.ellipse(10, 6.8, 4.5, 4.1, 0, 0, Math.PI * 2);
          c.fill(); c.stroke();
          c.restore();
        },
      });
      break;
    }

    /* 13 移动 Move: trotting happily carrying a caramel pudding box! */
    case "move": {
      const bob = [0, -1, -2.5, -1, 0, -2.5, -1.5, -0.5][f];
      const tilt = [0, 0.04, 0.09, 0.06, -0.04, 0.09, 0.06, 0.02][f];
      const leg = f % 2 === 0 ? "trotA" : "trotB";
      drawUsagi(ctx, {
        cx: 76,
        cy: 75 + bob,
        rot: tilt,
        legPose: leg,
        armL: "hidden",
        armR: "hidden",
        eyeL: "open",
        eyeR: "open",
        mouth: "open",
        faceY: -3,
        afterFace: (c) => {
          c.save();
          c.translate(-1, 27);
          c.rotate(tilt * 0.6);
          c.fillStyle = PAL.creamPaper;
          c.beginPath();
          c.roundRect(-15, -9.5, 30, 19, 3.8);
          c.fill();
          setInk(c, 2.7);
          c.stroke();

          c.fillStyle = PAL.pudding;
          c.beginPath();
          c.moveTo(-6.5, 5.5);
          c.lineTo(-4.8, -3.2);
          c.lineTo(4.8, -3.2);
          c.lineTo(6.5, 5.5);
          c.closePath();
          c.fill();
          setInk(c, 1.8);
          c.stroke();
          c.fillStyle = PAL.caramel;
          c.beginPath();
          c.ellipse(0, -3.2, 5.0, 2.3, 0, 0, Math.PI * 2);
          c.fill();

          c.fillStyle = PAL.body;
          setInk(c, 2.6);
          c.beginPath();
          c.ellipse(-15.5, 0, 4.3, 4.6, 0.2, 0, Math.PI * 2);
          c.fill(); c.stroke();
          c.beginPath();
          c.ellipse(15.5, 0, 4.3, 4.6, -0.2, 0, Math.PI * 2);
          c.fill(); c.stroke();
          c.restore();

          if (f === 2 || f === 3 || f === 5 || f === 6) {
            drawMotionArcs(c, 22, 38, 1);
          }
        },
      });
      break;
    }

    /* 14 候选选择 Alternate: peek-a-boo up & down in an arched wooden window! */
    case "alternate": {
      const peekY = [110, 108, 90, 86, 108, 90, 85, 92][f];
      const isUp = peekY < 96;
      const winCx = 76, winBot = 109, winW = 35, winArchY = 66;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(winCx - winW, winBot);
      ctx.lineTo(winCx - winW, winArchY);
      ctx.arc(winCx, winArchY, winW, Math.PI, 0, false);
      ctx.lineTo(winCx + winW, winBot);
      ctx.closePath();
      ctx.fillStyle = PAL.glass;
      ctx.fill();

      ctx.strokeStyle = PAL.wood;
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.moveTo(winCx, winArchY - winW + 2);
      ctx.lineTo(winCx, winBot);
      ctx.moveTo(winCx - winW + 2, winArchY + 2);
      ctx.lineTo(winCx + winW - 2, winArchY + 2);
      ctx.stroke();

      setInk(ctx, 2.0);
      ctx.beginPath();
      ctx.moveTo(winCx - 2.1, winArchY - winW + 3); ctx.lineTo(winCx - 2.1, winBot);
      ctx.moveTo(winCx + 2.1, winArchY - winW + 3); ctx.lineTo(winCx + 2.1, winBot);
      ctx.moveTo(winCx - winW + 3, winArchY); ctx.lineTo(winCx + winW - 3, winArchY);
      ctx.moveTo(winCx - winW + 3, winArchY + 4.2); ctx.lineTo(winCx + winW - 3, winArchY + 4.2);
      ctx.stroke();

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(winCx - winW + 2, winBot);
      ctx.lineTo(winCx - winW + 2, winArchY);
      ctx.arc(winCx, winArchY, winW - 2, Math.PI, 0, false);
      ctx.lineTo(winCx + winW - 2, winBot);
      ctx.closePath();
      ctx.clip();

      drawUsagi(ctx, {
        cx: winCx,
        cy: peekY,
        sx: 0.86,
        sy: 0.86,
        earLen: 27,
        legPose: "hidden",
        armL: "hidden",
        armR: "hidden",
        eyeL: "open",
        eyeR: "open",
        mouth: "open",
        faceY: 2,
        accentR: isUp ? 3 : (f === 4 ? 2 : 0),
      });
      ctx.restore();

      ctx.strokeStyle = PAL.wood;
      ctx.lineWidth = 6.2;
      ctx.beginPath();
      ctx.moveTo(winCx - winW, winBot);
      ctx.lineTo(winCx - winW, winArchY);
      ctx.arc(winCx, winArchY, winW, Math.PI, 0, false);
      ctx.lineTo(winCx + winW, winBot);
      ctx.stroke();

      setInk(ctx, 2.4);
      ctx.beginPath();
      ctx.moveTo(winCx - winW - 3, winBot);
      ctx.lineTo(winCx - winW - 3, winArchY);
      ctx.arc(winCx, winArchY, winW + 3, Math.PI, 0, false);
      ctx.lineTo(winCx + winW + 3, winBot);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(winCx - winW + 3, winBot);
      ctx.lineTo(winCx - winW + 3, winArchY);
      ctx.arc(winCx, winArchY, winW - 3, Math.PI, 0, false);
      ctx.lineTo(winCx + winW - 3, winBot);
      ctx.stroke();

      ctx.fillStyle = PAL.wood;
      ctx.beginPath();
      ctx.roundRect(winCx - winW - 6, winBot - 2, (winW + 6) * 2, 7.5, 2.5);
      ctx.fill();
      setInk(ctx, 2.5);
      ctx.stroke();

      if (isUp) {
        ctx.fillStyle = PAL.body;
        setInk(ctx, 2.5);
        ctx.beginPath();
        ctx.ellipse(winCx - 15, winBot - 1, 4.8, 3.8, 0, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(winCx + 15, winBot - 1, 4.8, 3.8, 0, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
      }
      ctx.restore();
      break;
    }

    /* 15 链接选择 Link: reaching joyfully toward a floating coral-pink heart! */
    case "link": {
      const heartY = [70, 68, 66, 67, 69, 66, 65, 69][f];
      const heartS = [0.95, 1.0, 1.08, 1.12, 1.0, 1.15, 1.1, 0.98][f];
      const shy = f === 4;
      const reach = f === 2 || f === 3 || f === 5 || f === 6;
      const happy = f === 4 || f === 5;
      drawUsagi(ctx, {
        cx: 66,
        cy: 77 + (reach ? -1.5 : 0),
        sx: 0.90,
        sy: 0.90,
        rot: reach ? 0.05 : 0,
        brows: happy ? "happy" : "normal",
        eyeL: happy ? "happy" : "open",
        eyeR: happy ? "happy" : "open",
        mouth: f >= 2 && f <= 6 ? "open" : "w",
        armL: shy ? "front" : "down",
        armR: shy ? "front" : reach ? "wave" : "down",
        accentR: f === 4 ? 2 : 0,
      });

      ctx.save();
      ctx.translate(111, heartY);
      ctx.scale(heartS, heartS);
      ctx.beginPath();
      ctx.moveTo(0, 7.8);
      ctx.bezierCurveTo(-11.5, 1, -11.5, -8.2, -4.6, -8.8);
      ctx.bezierCurveTo(-1.5, -9.0, 0, -5.8, 0, -4.2);
      ctx.bezierCurveTo(0, -5.8, 1.5, -9.0, 4.6, -8.8);
      ctx.bezierCurveTo(11.5, -8.2, 11.5, 1, 0, 7.8);
      ctx.closePath();
      ctx.fillStyle = PAL.heart;
      ctx.fill();
      setInk(ctx, 2.5);
      ctx.stroke();
      ctx.restore();
      break;
    }

    /* 16 位置选择 Pin: unfolding cream map + coral location pin pops up! */
    case "pin": {
      const openAmt = [0.2, 0.25, 0.85, 0.95, 1.0, 1.0, 0.85, 0.6][f];
      const showPin = f === 4 || f === 5;
      const pinPop = f === 4 ? 1.0 : f === 5 ? 1.12 : 0;
      drawUsagi(ctx, {
        cx: 76,
        cy: 75,
        brows: showPin ? "happy" : "normal",
        eyeL: showPin ? "happy" : "open",
        eyeR: showPin ? "happy" : "open",
        mouth: showPin ? "open" : "w",
        armL: "hidden",
        armR: "hidden",
        faceY: -3,
        accentR: showPin ? 2 : 0,
        afterFace: (c) => {
          const mw = 14 + openAmt * 13;
          c.save();
          c.translate(0, 29);
          c.beginPath();
          c.moveTo(-mw, -9.5);
          c.lineTo(-mw * 0.33, -7.2);
          c.lineTo(mw * 0.33, -10.0);
          c.lineTo(mw, -7.2);
          c.lineTo(mw - 1.5, 10.5);
          c.lineTo(mw * 0.33, 8.2);
          c.lineTo(-mw * 0.33, 11.0);
          c.lineTo(-mw + 1.5, 8.2);
          c.closePath();
          c.fillStyle = PAL.creamPaper;
          c.fill();
          setInk(c, 2.6);
          c.stroke();

          c.strokeStyle = "#CDBBA8";
          c.lineWidth = 1.6;
          c.beginPath();
          c.moveTo(-mw * 0.33, -7.2); c.lineTo(-mw * 0.33, 10.5);
          c.moveTo(mw * 0.33, -9.5);  c.lineTo(mw * 0.33, 8.2);
          c.stroke();

          if (openAmt > 0.5) {
            c.save();
            c.strokeStyle = "#9C8470";
            c.lineWidth = 1.7;
            c.setLineDash([3, 3]);
            c.beginPath();
            c.moveTo(-mw * 0.65, 3);
            c.quadraticCurveTo(0, -3.5, mw * 0.6, 2);
            c.stroke();
            c.restore();
          }

          if (showPin) {
            c.save();
            c.translate(2, -1 - (pinPop - 1) * 8);
            c.scale(pinPop, pinPop);
            c.beginPath();
            c.moveTo(0, 6.5);
            c.bezierCurveTo(-5.8, 1, -6.5, -5.8, 0, -6.8);
            c.bezierCurveTo(6.5, -5.8, 5.8, 1, 0, 6.5);
            c.closePath();
            c.fillStyle = PAL.pin;
            c.fill();
            setInk(c, 2.2);
            c.stroke();
            c.fillStyle = PAL.white;
            c.beginPath();
            c.arc(0, -2, 1.9, 0, Math.PI * 2);
            c.fill();
            c.restore();
          }

          c.fillStyle = PAL.body;
          setInk(c, 2.6);
          c.beginPath();
          c.ellipse(-mw - 0.5, 0, 4.3, 4.6, 0, 0, Math.PI * 2);
          c.fill(); c.stroke();
          c.beginPath();
          c.ellipse(mw + 0.5, 0, 4.3, 4.6, 0, 0, Math.PI * 2);
          c.fill(); c.stroke();
          c.restore();
        },
      });
      break;
    }

    /* 17 人员选择 Person: cheerful wave + polite bow! */
    case "person": {
      const frames = [
        { cy: 76, sy: 0.92, eye: "open",   mouth: "w",    armR: "down", earTilt: 0.05, faceY: 0, acc: 0 },
        { cy: 76, sy: 0.92, eye: "open",   mouth: "w",    armR: "down", earTilt: 0.05, faceY: 0, acc: 0 },
        { cy: 75, sy: 0.94, eye: "open",   mouth: "open", armR: "wave", earTilt: 0.09, faceY: 0, acc: 3 },
        { cy: 74, sy: 0.95, eye: "happy",  mouth: "open", armR: "wave", earTilt: 0.12, faceY: 0, acc: 3 },
        { cy: 82, sy: 0.84, eye: "closed", mouth: "w",    armR: "down", earTilt: 0.22, faceY: 7, acc: 0 },
        { cy: 80, sy: 0.88, eye: "closed", mouth: "w",    armR: "down", earTilt: 0.14, faceY: 4, acc: 0 },
        { cy: 74, sy: 0.95, eye: "happy",  mouth: "open", armR: "wave", earTilt: 0.10, faceY: 0, acc: 3 },
        { cy: 75, sy: 0.93, eye: "open",   mouth: "open", armR: "wave", earTilt: 0.07, faceY: 0, acc: 2 },
      ][f];
      drawUsagi(ctx, {
        cx: 74,
        cy: frames.cy,
        sx: 0.92,
        sy: frames.sy,
        earLTilt: -frames.earTilt,
        earRTilt: frames.earTilt,
        brows: frames.eye === "happy" ? "happy" : "normal",
        eyeL: frames.eye,
        eyeR: frames.eye,
        mouth: frames.mouth,
        armL: "down",
        armR: frames.armR,
        faceY: frames.faceY,
        accentR: frames.acc,
      });
      break;
    }

    default:
      drawUsagi(ctx, { cx: 76, cy: 76 });
      break;
  }
}

/* ========================= PUBLIC RENDERING & EXPORT API ========================= */

/**
 * Draws a single frame of a given Usagi cursor state onto any 2D canvas context.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} stateId
 * @param {number} frameIndex  0..7
 * @param {number} sizePx      Output square size in pixels
 */
export function drawUsagiCursorFrame(ctx, stateId, frameIndex, sizePx = 128) {
  const f = ((frameIndex % 8) + 8) % 8;
  ctx.save();
  ctx.clearRect(0, 0, sizePx, sizePx);
  const scale = sizePx / 128;
  ctx.scale(scale, scale);

  drawSparkles(ctx, f);
  drawStateUsagi(ctx, stateId, f);
  drawCursorIcon(ctx, stateId, f);
  ctx.restore();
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
