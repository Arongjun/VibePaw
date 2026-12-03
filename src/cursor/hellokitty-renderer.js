// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Faithful 2D sticker-style vector animation renderer for the Hello Kitty 17-state
 * animated cursor pack (经典皇室蓝背带 × 明黄内搭 × 樱桃红五件套蝴蝶结 × 樱花粉故事场景).
 *
 * Designed to match the 17-state Sakura Pink Hello Kitty cursor reference sheet at 48 / 64 / 84px:
 * - Crisp warm-espresso outline (#3B2128) with sticker outer white halo for high contrast on any wallpaper.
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

const INK_W = 3.1;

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

function drawDiamond(ctx, x, y, r, alpha = 0.9, fill = PAL.gold) {
  if (r <= 0.2 || alpha <= 0.02) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.45);
  ctx.quadraticCurveTo(x + r * 0.16, y - r * 0.16, x + r, y);
  ctx.quadraticCurveTo(x + r * 0.16, y + r * 0.16, x, y + r * 1.45);
  ctx.quadraticCurveTo(x - r * 0.16, y + r * 0.16, x - r, y);
  ctx.quadraticCurveTo(x - r * 0.16, y - r * 0.16, x, y - r * 1.45);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/* ========================= 17 TOP-LEFT SAKURA POINTER ICONS ========================= */

function drawSakuraArrow(ctx, x = 7, y = 6) {
  ctx.save();
  ctx.translate(x, y);

  const traceArrow = () => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(27.0, 19.8);
    ctx.lineTo(14.8, 21.2);
    ctx.lineTo(20.6, 33.8);
    ctx.lineTo(14.0, 37.0);
    ctx.lineTo(8.2, 24.4);
    ctx.lineTo(0.8, 32.0);
    ctx.closePath();
  };

  // Subtle white sticker halo
  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 6.0;
  ctx.lineJoin = "miter";
  ctx.miterLimit = 4;
  traceArrow();
  ctx.stroke();

  // Sharp sakura gradient body
  const grad = ctx.createLinearGradient(0, 0, 22, 36);
  grad.addColorStop(0, PAL.sakuraGradTop);
  grad.addColorStop(1, PAL.sakuraGradBot);
  ctx.fillStyle = grad;
  traceArrow();
  ctx.fill();

  setInk(ctx, 3.0);
  ctx.lineJoin = "miter";
  ctx.miterLimit = 4;
  traceArrow();
  ctx.stroke();

  // Crisp top-edge gloss highlight
  ctx.beginPath();
  ctx.moveTo(4.0, 5.6);
  ctx.lineTo(18.2, 16.0);
  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();
}

function drawSakuraSpinner(ctx, cx, cy, r, f) {
  ctx.save();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const dist = ((i - f + 8) % 8);
    const alpha = Math.max(0.20, 1 - dist * 0.12);
    const dotR = dist === 0 ? 3.2 : dist < 3 ? 2.5 : 1.9;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = PAL.white;
    ctx.beginPath();
    ctx.arc(px, py, dotR + 1.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = dist <= 1 ? PAL.sakuraDeep : PAL.sakura;
    ctx.beginPath();
    ctx.arc(px, py, dotR, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawDoubleArrowIcon(ctx, cx, cy, angle, len = 17) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  const traceShape = () => {
    const h = len;
    const w = 3.0;
    const head = 7.4;
    const wing = 7.2;
    ctx.beginPath();
    ctx.moveTo(0, -h);
    ctx.lineTo(-wing, -h + head);
    ctx.lineTo(-w, -h + head);
    ctx.lineTo(-w, h - head);
    ctx.lineTo(-wing, h - head);
    ctx.lineTo(0, h);
    ctx.lineTo(wing, h - head);
    ctx.lineTo(w, h - head);
    ctx.lineTo(w, -h + head);
    ctx.lineTo(wing, -h + head);
    ctx.closePath();
  };

  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 5.4;
  ctx.lineJoin = "miter";
  ctx.miterLimit = 4;
  traceShape();
  ctx.stroke();

  const grad = ctx.createLinearGradient(0, -len, 0, len);
  grad.addColorStop(0, PAL.sakuraGradTop);
  grad.addColorStop(1, PAL.sakuraGradBot);
  ctx.fillStyle = grad;
  traceShape();
  ctx.fill();

  setInk(ctx, 2.5);
  ctx.lineJoin = "miter";
  ctx.miterLimit = 4;
  traceShape();
  ctx.stroke();
  ctx.restore();
}

function drawSakuraHand(ctx, x = 8, y = 6) {
  ctx.save();
  ctx.translate(x, y);

  const traceHand = () => {
    ctx.beginPath();
    ctx.moveTo(0, 2);
    ctx.quadraticCurveTo(0, -1, 3.2, -1);
    ctx.quadraticCurveTo(6.4, -1, 6.4, 2);
    ctx.lineTo(6.4, 12);
    ctx.quadraticCurveTo(10.5, 10.4, 11.4, 13.8);
    ctx.quadraticCurveTo(15.2, 12.2, 16.2, 15.6);
    ctx.quadraticCurveTo(20.0, 14.4, 20.5, 18.2);
    ctx.lineTo(19.6, 26.8);
    ctx.quadraticCurveTo(17.8, 31.8, 10.6, 31.8);
    ctx.quadraticCurveTo(4.0, 31.8, 1.0, 25.5);
    ctx.lineTo(-4.8, 18.8);
    ctx.quadraticCurveTo(-7.2, 15.8, -4.6, 13.8);
    ctx.quadraticCurveTo(-2.4, 12.2, 0, 15.0);
    ctx.closePath();
  };

  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 5.6;
  ctx.lineJoin = "round";
  traceHand();
  ctx.stroke();

  ctx.fillStyle = PAL.sakuraSoft;
  traceHand();
  ctx.fill();

  setInk(ctx, 2.6);
  traceHand();
  ctx.stroke();
  ctx.restore();
}

function drawCursorIcon(ctx, stateId, f) {
  switch (stateId) {
    case "normal":
      drawSakuraArrow(ctx, 7, 6);
      break;

    case "help": {
      drawSakuraArrow(ctx, 7, 6);
      const bob = Math.sin((f / 8) * Math.PI * 2) * 1.4;
      ctx.save();
      ctx.font = "900 22px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.strokeStyle = PAL.white;
      ctx.lineWidth = 5.2;
      ctx.strokeText("?", 39, 19 + bob);
      ctx.strokeStyle = PAL.ink;
      ctx.lineWidth = 3.2;
      ctx.strokeText("?", 39, 19 + bob);
      ctx.fillStyle = PAL.sakuraDeep;
      ctx.fillText("?", 39, 19 + bob);
      ctx.restore();
      break;
    }

    case "working":
      drawSakuraArrow(ctx, 7, 6);
      drawSakuraSpinner(ctx, 41, 21, 8.2, f);
      break;

    case "busy":
      drawSakuraSpinner(ctx, 24, 24, 12.5, f);
      break;

    case "precision": {
      const cx = 24;
      const cy = 24;
      const traceCross = () => {
        const w = 3.2;
        const arm = 16;
        ctx.beginPath();
        ctx.moveTo(cx - w, cy - arm);
        ctx.lineTo(cx + w, cy - arm);
        ctx.lineTo(cx + w, cy - w);
        ctx.lineTo(cx + arm, cy - w);
        ctx.lineTo(cx + arm, cy + w);
        ctx.lineTo(cx + w, cy + w);
        ctx.lineTo(cx + w, cy + arm);
        ctx.lineTo(cx - w, cy + arm);
        ctx.lineTo(cx - w, cy + w);
        ctx.lineTo(cx - arm, cy + w);
        ctx.lineTo(cx - arm, cy - w);
        ctx.lineTo(cx - w, cy - w);
        ctx.closePath();
      };
      ctx.strokeStyle = PAL.white;
      ctx.lineWidth = 5.4;
      ctx.lineJoin = "miter";
      ctx.miterLimit = 4;
      traceCross();
      ctx.stroke();

      ctx.fillStyle = PAL.sakura;
      traceCross();
      ctx.fill();

      setInk(ctx, 2.5);
      ctx.lineJoin = "miter";
      ctx.miterLimit = 4;
      traceCross();
      ctx.stroke();

      ctx.fillStyle = PAL.sakuraDeep;
      ctx.beginPath();
      ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case "text": {
      const cx = 22;
      const cy = 24;
      const traceIBeam = () => {
        ctx.beginPath();
        ctx.moveTo(cx - 9, cy - 15);
        ctx.lineTo(cx + 9, cy - 15);
        ctx.lineTo(cx + 9, cy - 10.5);
        ctx.lineTo(cx + 2.6, cy - 10.5);
        ctx.lineTo(cx + 2.6, cy + 10.5);
        ctx.lineTo(cx + 9, cy + 10.5);
        ctx.lineTo(cx + 9, cy + 15);
        ctx.lineTo(cx - 9, cy + 15);
        ctx.lineTo(cx - 9, cy + 10.5);
        ctx.lineTo(cx - 2.6, cy + 10.5);
        ctx.lineTo(cx - 2.6, cy - 10.5);
        ctx.lineTo(cx - 9, cy - 10.5);
        ctx.closePath();
      };
      ctx.strokeStyle = PAL.white;
      ctx.lineWidth = 5.4;
      ctx.lineJoin = "miter";
      ctx.miterLimit = 4;
      traceIBeam();
      ctx.stroke();

      ctx.fillStyle = PAL.sakuraSoft;
      traceIBeam();
      ctx.fill();
      setInk(ctx, 2.5);
      ctx.lineJoin = "miter";
      ctx.miterLimit = 4;
      traceIBeam();
      ctx.stroke();
      break;
    }

    case "handwriting": {
      ctx.save();
      ctx.translate(8, 6);
      const traceNib = () => {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(18, 6);
        ctx.lineTo(24, 21);
        ctx.lineTo(19, 26);
        ctx.lineTo(6, 18);
        ctx.closePath();
      };
      ctx.strokeStyle = PAL.white;
      ctx.lineWidth = 5.5;
      ctx.lineJoin = "miter";
      ctx.miterLimit = 4;
      traceNib();
      ctx.stroke();

      ctx.fillStyle = PAL.sakura;
      traceNib();
      ctx.fill();
      setInk(ctx, 2.6);
      ctx.lineJoin = "miter";
      ctx.miterLimit = 4;
      traceNib();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(2, 2);
      ctx.lineTo(11.5, 11.5);
      setInk(ctx, 2.1);
      ctx.stroke();
      ctx.fillStyle = PAL.sakuraDeep;
      ctx.beginPath();
      ctx.arc(12.2, 12.2, 2.3, 0, Math.PI * 2);
      ctx.fill();

      drawMiniHeart(ctx, 27, 13, 3.6, 0.9, PAL.sakuraDeep);
      ctx.restore();
      break;
    }

    case "unavailable": {
      const cx = 22;
      const cy = 22;
      const r = 13.5;
      ctx.save();
      ctx.strokeStyle = PAL.white;
      ctx.lineWidth = 10.2;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      setInk(ctx, 7.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = PAL.sakura;
      ctx.lineWidth = 3.8;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(cx - 8.5, cy - 8.5);
      ctx.lineTo(cx + 8.5, cy + 8.5);
      setInk(ctx, 6.8);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 8.5, cy - 8.5);
      ctx.lineTo(cx + 8.5, cy + 8.5);
      ctx.strokeStyle = PAL.sakura;
      ctx.lineWidth = 3.2;
      ctx.stroke();
      ctx.restore();
      break;
    }

    case "vertical":
      drawDoubleArrowIcon(ctx, 20, 24, 0, 17);
      break;

    case "horizontal":
      drawDoubleArrowIcon(ctx, 24, 20, Math.PI / 2, 17);
      break;

    case "diagonal1":
      drawDoubleArrowIcon(ctx, 24, 24, -Math.PI / 4, 17);
      break;

    case "diagonal2":
      drawDoubleArrowIcon(ctx, 24, 24, Math.PI / 4, 17);
      break;

    case "move":
      drawDoubleArrowIcon(ctx, 24, 24, 0, 16);
      drawDoubleArrowIcon(ctx, 24, 24, Math.PI / 2, 16);
      ctx.fillStyle = PAL.sakuraDeep;
      ctx.beginPath();
      ctx.arc(24, 24, 2.5, 0, Math.PI * 2);
      ctx.fill();
      break;

    case "alternate": {
      ctx.save();
      ctx.translate(18, 6);
      const traceUp = () => {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(10.5, 13.5);
        ctx.lineTo(4.0, 13.5);
        ctx.lineTo(4.0, 28);
        ctx.lineTo(-4.0, 28);
        ctx.lineTo(-4.0, 13.5);
        ctx.lineTo(-10.5, 13.5);
        ctx.closePath();
      };
      ctx.strokeStyle = PAL.white;
      ctx.lineWidth = 5.4;
      ctx.lineJoin = "miter";
      ctx.miterLimit = 4;
      traceUp();
      ctx.stroke();
      ctx.fillStyle = PAL.sakura;
      traceUp();
      ctx.fill();
      setInk(ctx, 2.5);
      ctx.lineJoin = "miter";
      ctx.miterLimit = 4;
      traceUp();
      ctx.stroke();
      ctx.restore();
      break;
    }

    case "link":
      drawSakuraHand(ctx, 10, 6);
      break;

    case "pin": {
      drawSakuraHand(ctx, 10, 6);
      ctx.save();
      ctx.translate(32, 15);
      ctx.beginPath();
      ctx.arc(0, -2, 6.2, Math.PI * 0.85, Math.PI * 2.15);
      ctx.lineTo(0, 7.2);
      ctx.closePath();
      ctx.fillStyle = PAL.white;
      ctx.fill();
      setInk(ctx, 2.1);
      ctx.stroke();
      drawMiniHeart(ctx, 0, -2.0, 3.0, 0.95, PAL.sakuraDeep);
      ctx.restore();
      break;
    }

    case "person": {
      drawSakuraHand(ctx, 10, 6);
      ctx.save();
      ctx.translate(32, 16);
      ctx.fillStyle = PAL.sakura;
      setInk(ctx, 2.1);
      ctx.beginPath();
      ctx.arc(0, -4.5, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 5.2, 6.0, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      break;
    }
  }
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

  switch (stateId) {
    /* 01 普通选择 Normal: Waving viewer's left paw + cute wink/blink */
    case "normal": {
      const winkNow = f === 3 || f === 4;
      const blinkNow = f === 6;
      drawHelloKitty(ctx, {
        cx: 76,
        cy: 67 + Math.abs(wave) * -1.4,
        sx: 1.00,
        sy: 1.00,
        headRot: wave * 0.04,
        bowRot: 0.52 + wave * 0.05,
        eyeL: blinkNow ? "closed" : "open",
        eyeR: blinkNow ? "closed" : winkNow ? "happy" : "open",
        armL: "wave",
        armR: "down",
        accentR: winkNow ? 3.5 : 0,
      });
      break;
    }

    /* 02 帮助选择 Help: Riding cute sakura/blue scooter */
    case "help": {
      const bob = Math.sin(phase * 2) * 1.6;
      drawHelloKitty(ctx, {
        cx: 77,
        cy: 64 + bob,
        sx: 0.88,
        sy: 0.88,
        headRot: -0.04,
        bowRot: 0.52 + wave * 0.05,
        armL: "reachFront",
        armR: "down",
        legPose: "walk",
        beforeBody: (c) => {
          // Scooter deck & wheels
          c.save();
          setInk(c, 2.5);
          // Back wheel & front wheel
          for (const wx of [-12, 18]) {
            c.fillStyle = PAL.sakuraDeep;
            c.beginPath();
            c.arc(wx, 48, 6.2, 0, Math.PI * 2);
            c.fill();
            c.stroke();
            c.fillStyle = PAL.white;
            c.beginPath();
            c.arc(wx, 48, 2.2, 0, Math.PI * 2);
            c.fill();
          }
          // Deck
          c.fillStyle = PAL.sakura;
          c.beginPath();
          c.roundRect(-15, 41, 36, 6.5, 3.2);
          c.fill();
          c.stroke();
          // Handlebar stem
          c.beginPath();
          c.moveTo(16, 42);
          c.lineTo(13, 18);
          c.lineTo(7, 18);
          setInk(c, 3.0);
          c.stroke();
          c.restore();
        },
      });
      // Motion puffs behind scooter
      ctx.save();
      ctx.strokeStyle = PAL.sakuraDeep;
      ctx.lineWidth = 2.0;
      ctx.lineCap = "round";
      ctx.globalAlpha = 0.65;
      const sx = 38 - (f % 4) * 2;
      ctx.beginPath();
      ctx.moveTo(sx, 100);
      ctx.lineTo(sx + 8, 100);
      ctx.moveTo(sx - 3, 106);
      ctx.lineTo(sx + 6, 106);
      ctx.stroke();
      ctx.restore();
      break;
    }

    /* 03 后台工作 Working: Packing teddy bear into pink heart backpack */
    case "working": {
      const bearHop = Math.max(0, Math.sin(phase)) * 5.0;
      drawHelloKitty(ctx, {
        cx: 74,
        cy: 68,
        sx: 0.90,
        sy: 0.90,
        headRot: -0.05 + wave * 0.03,
        bowRot: 0.52 + wave * 0.04,
        eyeL: f === 4 ? "happy" : "open",
        eyeR: f === 4 ? "happy" : "open",
        armL: "reachFront",
        armR: "down",
        frontProp: (c) => {
          // Teddy bear on left hopping toward backpack on right
          drawTeddyBear(c, -22, 32 - bearHop, 0.72, -0.08 + wave * 0.06);
          // Pink heart backpack on right
          c.save();
          c.translate(21, 31);
          setInk(c, 2.5);
          c.fillStyle = PAL.sakura;
          c.beginPath();
          c.roundRect(-11, -13, 22, 24, 7);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.sakuraSoft;
          c.beginPath();
          c.roundRect(-8, -2, 16, 10, 4);
          c.fill();
          c.stroke();
          drawMiniHeart(c, 0, -7, 3.6, 0.95, PAL.bowRed);
          c.restore();
        },
      });
      break;
    }

    /* 04 忙碌 Busy: Cozy rest on puffy pink cushion hugging teddy bear */
    case "busy": {
      const sway = wave * 0.05;
      drawHelloKitty(ctx, {
        cx: 74,
        cy: 67 + cosWave * 1.1,
        sx: 0.92,
        sy: 0.92,
        headRot: sway,
        bowRot: 0.52 + sway,
        eyeL: f % 6 === 5 ? "closed" : "happy",
        eyeR: f % 6 === 5 ? "closed" : "happy",
        armL: "hug",
        armR: "hug",
        legPose: "sit",
        beforeBody: (c) => {
          c.save();
          c.fillStyle = PAL.sakura;
          setInk(c, 2.6);
          c.beginPath();
          c.ellipse(2, 41, 28, 10, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.sakuraSoft;
          c.beginPath();
          c.ellipse(0, 39, 21, 5.5, 0, 0, Math.PI * 2);
          c.fill();
          c.restore();
        },
        frontProp: (c) => {
          drawTeddyBear(c, 20, 29, 0.78, 0.12 - sway * 0.5);
        },
      });
      break;
    }

    /* 05 精确选择 Precision: Examining a swaying pink flower with magnifying glass */
    case "precision": {
      const inspectTilt = -0.06 + wave * 0.04;
      drawHelloKitty(ctx, {
        cx: 72,
        cy: 67,
        sx: 0.90,
        sy: 0.90,
        headRot: inspectTilt,
        bowRot: 0.52 + wave * 0.04,
        armL: "reachFront",
        armR: "down",
        frontProp: (c) => {
          // Flower on right/bottom
          c.save();
          c.translate(26, 33);
          const sway = Math.sin(phase) * 0.08;
          c.rotate(sway);
          setInk(c, 2.3);
          c.strokeStyle = PAL.mint;
          c.lineWidth = 3.2;
          c.beginPath();
          c.moveTo(0, 12);
          c.quadraticCurveTo(2, 4, 0, -2);
          c.stroke();
          // Petals
          c.fillStyle = PAL.sakura;
          setInk(c, 2.0);
          for (let i = 0; i < 5; i++) {
            const a = (i / 5) * Math.PI * 2;
            c.beginPath();
            c.arc(Math.cos(a) * 4.5, -4 + Math.sin(a) * 4.5, 3.6, 0, Math.PI * 2);
            c.fill();
            c.stroke();
          }
          c.fillStyle = PAL.noseYellow;
          c.beginPath();
          c.arc(0, -4, 2.6, 0, Math.PI * 2);
          c.fill();
          c.restore();

          // Magnifying glass in Kitty's paw
          c.save();
          c.translate(15, 25);
          c.rotate(-0.4 + wave * 0.06);
          setInk(c, 2.4);
          c.fillStyle = PAL.sakuraDeep;
          c.beginPath();
          c.roundRect(-2, 6, 4, 11, 2);
          c.fill();
          c.stroke();
          c.fillStyle = "rgba(230, 248, 255, 0.88)";
          c.beginPath();
          c.arc(0, 0, 7.8, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.white;
          c.beginPath();
          c.ellipse(-2.5, -2.5, 2.0, 1.0, -0.5, 0, Math.PI * 2);
          c.fill();
          c.restore();
        },
      });
      break;
    }

    /* 06 文本选择 Text: Typing at desk on milky-pink laptop */
    case "text": {
      const tapL = f % 2 === 0 ? 1 : -1;
      drawHelloKitty(ctx, {
        cx: 78,
        cy: 66,
        sx: 0.90,
        sy: 0.90,
        headRot: wave * 0.04,
        bowRot: 0.52 + wave * 0.04,
        eyeL: f === 5 ? "happy" : "open",
        eyeR: f === 5 ? "happy" : "open",
        armL: "typing",
        armR: "typing",
        legPose: "sit",
        frontProp: (c) => {
          // Cute wooden desk slab
          c.save();
          setInk(c, 2.4);
          c.fillStyle = PAL.wood;
          c.beginPath();
          c.roundRect(-26, 35, 52, 8, 3.5);
          c.fill();
          c.stroke();
          // Legs of desk
          c.fillStyle = PAL.woodDark;
          c.fillRect(-21, 43, 4.5, 7);
          c.strokeRect(-21, 43, 4.5, 7);
          c.fillRect(16.5, 43, 4.5, 7);
          c.strokeRect(16.5, 43, 4.5, 7);

          // Milky-pink laptop
          const screenTilt = Math.sin(phase) * 0.03;
          c.save();
          c.translate(0, 35);
          c.fillStyle = PAL.sakuraSoft;
          c.beginPath();
          c.roundRect(-14, -3.5, 28, 4.2, 2);
          c.fill();
          c.stroke();

          c.rotate(screenTilt);
          c.fillStyle = PAL.sakura;
          c.beginPath();
          c.roundRect(-13, -18, 26, 15, 3.5);
          c.fill();
          c.stroke();
          drawMiniHeart(c, 0, -10.5, 3.4, 0.95, PAL.white);

          // Typing bounce paw overlay
          c.fillStyle = PAL.white;
          c.beginPath();
          c.arc(-7, -3.5 + tapL * 1.8, 3.8, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.beginPath();
          c.arc(7, -3.5 - tapL * 1.8, 3.8, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
          c.restore();
        },
      });
      break;
    }

    /* 07 手写 HandWriting: Paintbrush + sketchbook drawing pink heart */
    case "handwriting": {
      const brushSweep = wave * 3.0;
      drawHelloKitty(ctx, {
        cx: 78,
        cy: 67,
        sx: 0.90,
        sy: 0.90,
        headRot: -0.04 + wave * 0.04,
        bowRot: 0.52 + wave * 0.04,
        armL: "reachFront",
        armR: "down",
        frontProp: (c) => {
          // Sketchbook on right
          c.save();
          c.translate(16, 29);
          c.rotate(0.14);
          setInk(c, 2.3);
          c.fillStyle = PAL.white;
          c.beginPath();
          c.roundRect(-12, -10, 24, 18, 3);
          c.fill();
          c.stroke();
          drawMiniHeart(c, 1, -1, 4.0, 0.95, PAL.sakuraDeep);
          c.restore();

          // Paintbrush on left
          c.save();
          c.translate(-15 + brushSweep, 23);
          c.rotate(-0.55 + wave * 0.12);
          setInk(c, 2.2);
          c.fillStyle = PAL.wood;
          c.beginPath();
          c.roundRect(-2.2, -2, 4.4, 22, 2);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.sakuraDeep;
          c.beginPath();
          c.ellipse(0, -6.5, 3.6, 5.4, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      break;
    }

    /* 08 不可用 Unavailable: Shaking head gently holding bear */
    case "unavailable": {
      const shake = Math.sin(phase * 2) * 2.2;
      drawHelloKitty(ctx, {
        cx: 76 + shake,
        cy: 68,
        sx: 0.92,
        sy: 0.92,
        headRot: Math.sin(phase * 2) * 0.08,
        bowRot: 0.52,
        eyeL: "closed",
        eyeR: "closed",
        armL: "hug",
        armR: "wave",
        frontProp: (c) => {
          drawTeddyBear(c, 0, 29, 0.72, -Math.sin(phase * 2) * 0.08);
        },
      });
      break;
    }

    /* 09 垂直调整 Vertical: On tiptoe tapping floating pink heart balloon */
    case "vertical": {
      const tipY = -Math.abs(wave) * 3.8;
      drawHelloKitty(ctx, {
        cx: 82,
        cy: 67 + tipY,
        sx: 0.90,
        sy: 0.90,
        headRot: -0.05,
        bowRot: 0.52 + wave * 0.06,
        eyeL: "open",
        eyeR: "open",
        armL: "up",
        armR: "down",
        legPose: "tiptoe",
        frontProp: (c) => {
          const bY = 12 + wave * 4.2;
          c.save();
          // Ribbon string
          setInk(c, 1.8);
          c.beginPath();
          c.moveTo(-25, bY + 9);
          c.quadraticCurveTo(-28, bY + 22, -24, bY + 34);
          c.stroke();
          // Plump heart balloon
          drawMiniHeart(c, -25, bY, 10.5, 0.96, PAL.sakura, true);
          drawMiniHeart(c, -27.5, bY - 2.5, 3.0, 0.85, PAL.white, false);
          c.restore();
        },
      });
      break;
    }

    /* 10 水平调整 Horizontal: Stretching wavy sakura ribbon horizontally */
    case "horizontal": {
      const pull = wave * 3.8;
      drawHelloKitty(ctx, {
        cx: 76,
        cy: 67,
        sx: 0.90,
        sy: 0.90,
        headRot: wave * 0.04,
        bowRot: 0.52 + wave * 0.05,
        armL: "reachOut",
        armR: "reachOut",
        frontProp: (c) => {
          c.save();
          setInk(c, 2.2);
          c.fillStyle = PAL.sakura;
          c.beginPath();
          c.moveTo(-34 - pull, 25);
          c.bezierCurveTo(-18, 21 + wave * 3, 18, 31 - wave * 3, 34 + pull, 25);
          c.lineTo(34 + pull, 32);
          c.bezierCurveTo(18, 38 - wave * 3, -18, 28 + wave * 3, -34 - pull, 32);
          c.closePath();
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      break;
    }

    /* 11 对角调整 1 Diagonal1: Pushing pink heart up a diagonal cream ramp */
    case "diagonal1": {
      const push = wave * 2.5;
      drawHelloKitty(ctx, {
        cx: 72 + push,
        cy: 68 - push * 0.5,
        sx: 0.88,
        sy: 0.88,
        rot: 0.08,
        headRot: -0.06,
        bowRot: 0.52,
        armL: "down",
        armR: "reachOut",
        legPose: "walk",
        beforeBody: (c) => {
          // Cream diagonal ramp at bottom-right
          c.save();
          setInk(c, 2.4);
          c.fillStyle = PAL.sakuraSoft;
          c.beginPath();
          c.moveTo(-10, 48);
          c.lineTo(36, 48);
          c.lineTo(36, 26);
          c.closePath();
          c.fill();
          c.stroke();
          c.restore();
        },
        frontProp: (c) => {
          drawMiniHeart(c, 24, 21, 10.5, 0.98, PAL.sakura, true);
        },
      });
      break;
    }

    /* 12 对角调整 2 Diagonal2: Joyful jump reaching up for twinkling pink star */
    case "diagonal2": {
      const jump = Math.max(0, Math.sin(phase)) * 6.5;
      drawHelloKitty(ctx, {
        cx: 72,
        cy: 68 - jump,
        sx: 0.88,
        sy: 0.88,
        rot: -0.06,
        headRot: 0.06,
        bowRot: 0.52 + wave * 0.05,
        eyeL: "happy",
        eyeR: "happy",
        armL: "down",
        armR: "up",
        legPose: "tiptoe",
        frontProp: (c) => {
          drawMiniStar(c, 33, -14 + jump * 0.4, 9.5, phase * 0.5, PAL.sakura);
          drawDiamond(c, 21, -24 + jump * 0.3, 3.0, 0.9, PAL.gold);
        },
      });
      break;
    }

    /* 13 移动 Move: Walking happily carrying woven strawberry basket */
    case "move": {
      const stepBob = Math.abs(wave) * 2.4;
      drawHelloKitty(ctx, {
        cx: 78,
        cy: 67 - stepBob,
        sx: 0.92,
        sy: 0.92,
        headRot: wave * 0.05,
        bowRot: 0.52 + wave * 0.05,
        armL: "reachFront",
        armR: "down",
        legPose: "walk",
        frontProp: (c) => {
          c.save();
          c.translate(-22, 30 + wave * 1.4);
          c.rotate(wave * 0.08);
          setInk(c, 2.3);
          // Handle
          c.beginPath();
          c.arc(0, -3, 8.5, Math.PI, 0);
          c.stroke();
          // Strawberries peeking out
          for (const bx of [-4.5, 0.5, 5.0]) {
            c.fillStyle = PAL.berry;
            c.beginPath();
            c.arc(bx, -2, 3.8, 0, Math.PI * 2);
            c.fill();
            c.stroke();
          }
          // Woven basket base
          c.fillStyle = PAL.wood;
          c.beginPath();
          c.moveTo(-10, -2);
          c.lineTo(10, -2);
          c.lineTo(7.5, 9);
          c.lineTo(-7.5, 9);
          c.closePath();
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      break;
    }

    /* 14 候选选择 Alternate: Peeking from a sakura-pink curtained window sill */
    case "alternate": {
      const peekY = Math.sin(phase) * 3.8;
      // Draw window arch frame behind Kitty
      ctx.save();
      ctx.translate(76, 82);
      setInk(ctx, 2.5);
      // Window interior background
      ctx.fillStyle = PAL.sakuraSoft;
      ctx.beginPath();
      ctx.roundRect(-34, -26, 68, 52, [28, 28, 6, 6]);
      ctx.fill();
      ctx.stroke();

      // Top & side sakura curtains
      ctx.fillStyle = PAL.sakura;
      ctx.beginPath();
      ctx.moveTo(-34, -12);
      ctx.quadraticCurveTo(-18, 2, -16, -24);
      ctx.lineTo(-34, -24);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(34, -12);
      ctx.quadraticCurveTo(18, 2, 16, -24);
      ctx.lineTo(34, -24);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Kitty peeking up behind window sill (head + paws resting on sill)
      drawHelloKitty(ctx, {
        cx: 76,
        cy: 80 - peekY,
        sx: 0.80,
        sy: 0.80,
        showBody: false,
        eyeL: peekY > 1 ? "happy" : "open",
        eyeR: peekY > 1 ? "happy" : "open",
        bowRot: 0.52,
      });

      // Window sill bar & corner roses over bottom of Kitty
      ctx.save();
      ctx.translate(76, 82);
      setInk(ctx, 2.5);
      ctx.fillStyle = PAL.white;
      ctx.beginPath();
      ctx.roundRect(-37, 20, 74, 9, 4);
      ctx.fill();
      ctx.stroke();

      // Cute resting paws on sill
      for (const px of [-10, 10]) {
        cFillWhiteStroke(ctx, px, 20, 4.4);
      }

      // Corner sakura flowers
      for (const fx of [-27, 27]) {
        ctx.fillStyle = PAL.sakura;
        ctx.beginPath();
        ctx.arc(fx, 19, 5.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = PAL.noseYellow;
        ctx.beginPath();
        ctx.arc(fx, 19, 1.9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      break;
    }

    /* 15 链接选择 Link: Hugging cute teddy bear with floating hearts */
    case "link": {
      const sway = wave * 0.05;
      drawHelloKitty(ctx, {
        cx: 74,
        cy: 67,
        sx: 0.92,
        sy: 0.92,
        headRot: sway,
        bowRot: 0.52 + sway,
        eyeL: f === 3 || f === 4 ? "happy" : "open",
        eyeR: f === 3 || f === 4 ? "happy" : "open",
        armL: "down",
        armR: "hug",
        frontProp: (c) => {
          drawTeddyBear(c, 16, 29, 0.80, -0.06 - sway * 0.6);
          drawMiniHeart(c, 26, 6 + wave * 2, 3.8, 0.95, PAL.sakuraDeep);
        },
      });
      break;
    }

    /* 16 位置选择 Pin: Holding open folded sakura map searching for a heart */
    case "pin": {
      drawHelloKitty(ctx, {
        cx: 76,
        cy: 67,
        sx: 0.92,
        sy: 0.92,
        headRot: wave * 0.04,
        bowRot: 0.52 + wave * 0.04,
        armL: "reachFront",
        armR: "reachFront",
        frontProp: (c) => {
          c.save();
          c.translate(0, 30 + wave * 1.0);
          setInk(c, 2.3);
          c.fillStyle = PAL.sakuraSoft;
          // Tri-fold map zig-zag
          c.beginPath();
          c.moveTo(-16, -6);
          c.lineTo(-5, -9);
          c.lineTo(5, -6);
          c.lineTo(16, -9);
          c.lineTo(16, 10);
          c.lineTo(5, 13);
          c.lineTo(-5, 10);
          c.lineTo(-16, 13);
          c.closePath();
          c.fill();
          c.stroke();

          // Fold creases
          setInk(c, 1.5);
          c.beginPath();
          c.moveTo(-5, -9);
          c.lineTo(-5, 10);
          c.moveTo(5, -6);
          c.lineTo(5, 13);
          c.stroke();

          drawMiniHeart(c, 0, 2, 3.6, 0.95, PAL.bowRed);
          c.restore();
        },
      });
      break;
    }

    /* 17 人员选择 Person: Holding camera & waving with cheerful sparkle */
    case "person": {
      const flash = f === 3 || f === 4;
      drawHelloKitty(ctx, {
        cx: 76,
        cy: 67,
        sx: 0.92,
        sy: 0.92,
        headRot: wave * 0.04,
        bowRot: 0.52 + wave * 0.05,
        eyeL: flash ? "happy" : "open",
        eyeR: flash ? "open" : "open",
        armL: "reachFront",
        armR: "reachFront",
        frontProp: (c) => {
          c.save();
          c.translate(0, 30);
          setInk(c, 2.35);
          c.fillStyle = PAL.sakuraSoft;
          c.beginPath();
          c.roundRect(-13, -8, 26, 17, 4.5);
          c.fill();
          c.stroke();

          // Lens
          c.fillStyle = PAL.white;
          c.beginPath();
          c.arc(0, 0.5, 6.2, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.overall;
          c.beginPath();
          c.arc(0, 0.5, 3.4, 0, Math.PI * 2);
          c.fill();

          // Flash unit
          c.fillStyle = flash ? PAL.gold : PAL.sakura;
          c.beginPath();
          c.roundRect(-10, -11, 6, 3.5, 1.5);
          c.fill();
          c.stroke();

          if (flash) {
            drawDiamond(c, -8, -17, 5.2, 0.95, PAL.gold);
          }
          c.restore();
        },
      });
      break;
    }

    default:
      drawHelloKitty(ctx, { cx: 76, cy: 67 });
      break;
  }
}

function cFillWhiteStroke(ctx, x, y, r) {
  ctx.fillStyle = PAL.white;
  setInk(ctx, 2.2);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

/* ========================= PUBLIC RENDERING API ========================= */

/**
 * Draws a single frame of a given Hello Kitty cursor state onto any 2D canvas context.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} stateId
 * @param {number} frameIndex  0..7
 * @param {number} sizePx      Output square size in pixels
 */
export function drawHelloKittyCursorFrame(ctx, stateId, frameIndex, sizePx = 128) {
  const f = ((frameIndex % 8) + 8) % 8;
  ctx.save();
  ctx.clearRect(0, 0, sizePx, sizePx);
  const scale = sizePx / 128;
  ctx.scale(scale, scale);

  drawStateHelloKitty(ctx, stateId, f);
  drawCursorIcon(ctx, stateId, f);

  // Subtle ambient twinkle near top-right/bottom-left
  const pulse = 0.72 + 0.28 * Math.sin((f / 8) * Math.PI * 2);
  drawMiniHeart(ctx, 114, 22, 3.4 * pulse, 0.78, PAL.sakuraDeep);
  drawDiamond(ctx, 39, 115, 2.6 * (1.4 - pulse), 0.75, PAL.gold);

  ctx.restore();
}
