// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Faithful 2D sticker-style vector animation renderer for the Rilakkuma (轻松熊) 17-state
 * animated cursor pack (焦糖蜂蜜棕 × 明黄内耳 × 奶油吻部肚皮 × 蜂蜜咖啡馆故事场景).
 *
 * Designed to match the 17-state cursor studio standard at 48 / 64 / 84px:
 * - Warm dark-cocoa outline (#56341C) with clean outer white sticker halo on pointer badges.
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

const INK_W = 3.0;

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

function drawDiamond(ctx, x, y, r, alpha = 0.9, fill = PAL.earYellow) {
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

/* ========================= 17 TOP-LEFT HONEY-GOLD POINTER ICONS ========================= */

function drawHoneyArrow(ctx, x = 7, y = 6) {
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

  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 6.0;
  ctx.lineJoin = "miter";
  ctx.miterLimit = 4;
  traceArrow();
  ctx.stroke();

  const grad = ctx.createLinearGradient(0, 0, 22, 36);
  grad.addColorStop(0, PAL.honeyTop);
  grad.addColorStop(1, PAL.honeyBot);
  ctx.fillStyle = grad;
  traceArrow();
  ctx.fill();

  setInk(ctx, 3.0);
  ctx.lineJoin = "miter";
  ctx.miterLimit = 4;
  traceArrow();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(4.0, 5.6);
  ctx.lineTo(18.2, 16.0);
  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();
}

function drawHoneySpinner(ctx, cx, cy, r, f) {
  ctx.save();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const dist = (i - f + 8) % 8;
    const alpha = Math.max(0.20, 1 - dist * 0.12);
    const dotR = dist === 0 ? 3.2 : dist < 3 ? 2.5 : 1.9;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = PAL.white;
    ctx.beginPath();
    ctx.arc(px, py, dotR + 1.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = dist <= 1 ? PAL.honeyDeep : PAL.honeyBot;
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
  grad.addColorStop(0, PAL.honeyTop);
  grad.addColorStop(1, PAL.honeyBot);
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

function drawHoneyHand(ctx, x = 8, y = 6) {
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

  ctx.fillStyle = PAL.honeySoft;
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
      drawHoneyArrow(ctx, 7, 6);
      break;

    case "help": {
      drawHoneyArrow(ctx, 7, 6);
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
      ctx.fillStyle = PAL.honeyBot;
      ctx.fillText("?", 39, 19 + bob);
      ctx.restore();
      break;
    }

    case "working":
      drawHoneyArrow(ctx, 7, 6);
      drawHoneySpinner(ctx, 41, 21, 8.2, f);
      break;

    case "busy":
      drawHoneySpinner(ctx, 24, 24, 12.5, f);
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

      ctx.fillStyle = PAL.honeyTop;
      traceCross();
      ctx.fill();

      setInk(ctx, 2.5);
      ctx.lineJoin = "miter";
      ctx.miterLimit = 4;
      traceCross();
      ctx.stroke();

      ctx.fillStyle = PAL.honeyDeep;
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

      ctx.fillStyle = PAL.honeySoft;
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

      ctx.fillStyle = PAL.honeyTop;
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
      ctx.fillStyle = PAL.honeyDeep;
      ctx.beginPath();
      ctx.arc(12.2, 12.2, 2.3, 0, Math.PI * 2);
      ctx.fill();

      drawMiniHeart(ctx, 27, 13, 3.4, 0.9, PAL.berry);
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
      ctx.strokeStyle = PAL.honeyBot;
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
      ctx.strokeStyle = PAL.honeyBot;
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
      ctx.fillStyle = PAL.honeyDeep;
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
      ctx.fillStyle = PAL.honeyTop;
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
      drawHoneyHand(ctx, 10, 6);
      break;

    case "pin": {
      drawHoneyHand(ctx, 10, 6);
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
      drawMiniHeart(ctx, 0, -2.0, 3.0, 0.95, PAL.honeyDeep);
      ctx.restore();
      break;
    }

    case "person": {
      drawHoneyHand(ctx, 10, 6);
      ctx.save();
      ctx.translate(32, 16);
      ctx.fillStyle = PAL.honeyTop;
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

  switch (stateId) {
    /* 01 普通选择 Normal: Calm wave with gentle blink/wink */
    case "normal": {
      const winkNow = f === 3 || f === 4;
      const blinkNow = f === 6;
      drawRilakkuma(ctx, {
        cx: 76,
        cy: 67 + Math.abs(wave) * -1.2,
        sx: 1.00,
        sy: 1.00,
        headRot: wave * 0.035,
        eyeL: blinkNow ? "closed" : "open",
        eyeR: blinkNow ? "closed" : winkNow ? "happy" : "open",
        armL: "wave",
        armR: "down",
        accentR: winkNow ? 3.4 : 0,
      });
      break;
    }

    /* 02 帮助选择 Help: Curious tilt with little Kiiroitori chick helper */
    case "help": {
      const bob = Math.sin(phase * 2) * 1.4;
      drawRilakkuma(ctx, {
        cx: 74,
        cy: 67,
        sx: 0.92,
        sy: 0.92,
        headRot: -0.05 + wave * 0.03,
        armL: "reachFront",
        armR: "down",
        frontProp: (c) => {
          drawKiiroitori(c, 24, 30 - bob * 1.1, 0.78, wave * 0.08);
        },
      });
      break;
    }

    /* 03 后台工作 Working: Stirring golden honey pot with wooden dipper */
    case "working": {
      const stir = wave * 3.0;
      drawRilakkuma(ctx, {
        cx: 75,
        cy: 68,
        sx: 0.90,
        sy: 0.90,
        headRot: -0.04 + wave * 0.03,
        eyeL: f === 4 ? "happy" : "open",
        eyeR: f === 4 ? "happy" : "open",
        armL: "reachFront",
        armR: "down",
        frontProp: (c) => {
          drawHoneyPot(c, -18, 34, 0.88, 0);
          // Wooden honey dipper stirring inside pot
          c.save();
          c.translate(-16 + stir * 0.4, 21);
          c.rotate(-0.35 + wave * 0.10);
          setInk(c, 2.2);
          c.fillStyle = PAL.wood;
          c.beginPath();
          c.roundRect(-1.8, -10, 3.6, 18, 1.8);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.earYellow;
          c.beginPath();
          c.ellipse(0, 7, 4.2, 3.2, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      break;
    }

    /* 04 忙碌 Busy: Lounging cozily on sunny yellow cushion with Kiiroitori */
    case "busy": {
      const sway = wave * 0.04;
      drawRilakkuma(ctx, {
        cx: 74,
        cy: 67 + cosWave * 1.0,
        sx: 0.92,
        sy: 0.92,
        headRot: sway,
        eyeL: f % 6 === 5 ? "closed" : "happy",
        eyeR: f % 6 === 5 ? "closed" : "happy",
        armL: "hug",
        armR: "hug",
        legPose: "sit",
        beforeBody: (c) => {
          c.save();
          c.fillStyle = PAL.cushion;
          setInk(c, 2.6);
          c.beginPath();
          c.ellipse(2, 41, 28, 10, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.cushionShade;
          c.beginPath();
          c.ellipse(0, 42, 20, 4.5, 0, 0, Math.PI * 2);
          c.fill();
          c.restore();
        },
        frontProp: (c) => {
          drawKiiroitori(c, 22, 31, 0.74, 0.08 - sway * 0.5);
          // Cozy floating 'z'
          c.save();
          c.fillStyle = PAL.honeyDeep;
          c.font = "800 10px -apple-system, BlinkMacSystemFont, sans-serif";
          c.textAlign = "center";
          c.globalAlpha = 0.72 + 0.25 * wave;
          c.fillText("z", 27, -14 - Math.abs(wave) * 2.5);
          c.font = "800 7.5px -apple-system, BlinkMacSystemFont, sans-serif";
          c.fillText("z", 33, -20 - Math.abs(wave) * 2.5);
          c.restore();
        },
      });
      break;
    }

    /* 05 精确选择 Precision: Inspecting a ripe strawberry with magnifying glass */
    case "precision": {
      const inspectTilt = -0.06 + wave * 0.04;
      drawRilakkuma(ctx, {
        cx: 72,
        cy: 67,
        sx: 0.90,
        sy: 0.90,
        headRot: inspectTilt,
        armL: "reachFront",
        armR: "down",
        frontProp: (c) => {
          // Strawberry on right
          c.save();
          c.translate(25, 34 + wave * 1.0);
          setInk(c, 2.2);
          c.fillStyle = PAL.berry;
          c.beginPath();
          c.moveTo(0, 8);
          c.bezierCurveTo(-8, 4, -8, -6, 0, -6);
          c.bezierCurveTo(8, -6, 8, 4, 0, 8);
          c.closePath();
          c.fill();
          c.stroke();
          c.fillStyle = PAL.mint;
          c.beginPath();
          c.ellipse(0, -6.5, 5.2, 2.4, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          // Tiny yellow strawberry seeds
          c.fillStyle = PAL.earYellow;
          for (const [sx, sy] of [[-2.4, -1.5], [2.2, -1.2], [-1.0, 2.2], [1.6, 2.4]]) {
            c.beginPath();
            c.arc(sx, sy, 0.85, 0, Math.PI * 2);
            c.fill();
          }
          c.restore();

          // Magnifying glass
          c.save();
          c.translate(14, 24);
          c.rotate(-0.4 + wave * 0.06);
          setInk(c, 2.4);
          c.fillStyle = PAL.honeyDeep;
          c.beginPath();
          c.roundRect(-2, 6, 4, 11, 2);
          c.fill();
          c.stroke();
          c.fillStyle = "rgba(255, 250, 230, 0.88)";
          c.beginPath();
          c.arc(0, 0, 7.6, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.white;
          c.beginPath();
          c.ellipse(-2.4, -2.4, 2.0, 1.0, -0.5, 0, Math.PI * 2);
          c.fill();
          c.restore();
        },
      });
      break;
    }

    /* 06 文本选择 Text: Sitting at café desk typing on honey-cream laptop */
    case "text": {
      const tapL = f % 2 === 0 ? 1 : -1;
      drawRilakkuma(ctx, {
        cx: 78,
        cy: 66,
        sx: 0.90,
        sy: 0.90,
        headRot: wave * 0.04,
        eyeL: f === 5 ? "happy" : "open",
        eyeR: f === 5 ? "happy" : "open",
        armL: "typing",
        armR: "typing",
        legPose: "sit",
        frontProp: (c) => {
          c.save();
          setInk(c, 2.4);
          c.fillStyle = PAL.wood;
          c.beginPath();
          c.roundRect(-26, 35, 52, 8, 3.5);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.woodDark;
          c.fillRect(-21, 43, 4.5, 7);
          c.strokeRect(-21, 43, 4.5, 7);
          c.fillRect(16.5, 43, 4.5, 7);
          c.strokeRect(16.5, 43, 4.5, 7);

          const screenTilt = Math.sin(phase) * 0.03;
          c.save();
          c.translate(0, 35);
          c.fillStyle = PAL.honeySoft;
          c.beginPath();
          c.roundRect(-14, -3.5, 28, 4.2, 2);
          c.fill();
          c.stroke();

          c.rotate(screenTilt);
          c.fillStyle = PAL.honeyBot;
          c.beginPath();
          c.roundRect(-13, -18, 26, 15, 3.5);
          c.fill();
          c.stroke();
          // Cute mini bear emblem on laptop lid
          c.fillStyle = PAL.cream;
          c.beginPath();
          c.arc(-3.5, -13.8, 2.1, 0, Math.PI * 2);
          c.arc(3.5, -13.8, 2.1, 0, Math.PI * 2);
          c.ellipse(0, -10.2, 4.6, 3.4, 0, 0, Math.PI * 2);
          c.fill();

          c.fillStyle = PAL.fur;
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

    /* 07 手写 HandWriting: Honey-gold brush drawing on cream memo pad */
    case "handwriting": {
      const brushSweep = wave * 3.0;
      drawRilakkuma(ctx, {
        cx: 78,
        cy: 67,
        sx: 0.90,
        sy: 0.90,
        headRot: -0.04 + wave * 0.04,
        armL: "reachFront",
        armR: "down",
        frontProp: (c) => {
          c.save();
          c.translate(16, 29);
          c.rotate(0.14);
          setInk(c, 2.3);
          c.fillStyle = PAL.cream;
          c.beginPath();
          c.roundRect(-12, -10, 24, 18, 3);
          c.fill();
          c.stroke();
          drawMiniHeart(c, 1, -1, 3.8, 0.95, PAL.honeyDeep);
          c.restore();

          c.save();
          c.translate(-15 + brushSweep, 23);
          c.rotate(-0.55 + wave * 0.12);
          setInk(c, 2.2);
          c.fillStyle = PAL.wood;
          c.beginPath();
          c.roundRect(-2.2, -2, 4.4, 22, 2);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.honeyBot;
          c.beginPath();
          c.ellipse(0, -6.5, 3.6, 5.4, 0, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.restore();
        },
      });
      break;
    }

    /* 08 不可用 Unavailable: Shaking head gently hugging yellow pillow */
    case "unavailable": {
      const shake = Math.sin(phase * 2) * 2.2;
      drawRilakkuma(ctx, {
        cx: 76 + shake,
        cy: 68,
        sx: 0.92,
        sy: 0.92,
        headRot: Math.sin(phase * 2) * 0.08,
        eyeL: "closed",
        eyeR: "closed",
        armL: "hug",
        armR: "wave",
        frontProp: (c) => {
          c.save();
          c.translate(0, 30);
          c.rotate(-Math.sin(phase * 2) * 0.08);
          setInk(c, 2.4);
          c.fillStyle = PAL.cushion;
          c.beginPath();
          c.roundRect(-12, -9, 24, 18, 7);
          c.fill();
          c.stroke();
          drawMiniHeart(c, 0, 0, 3.4, 0.9, PAL.honeyDeep);
          c.restore();
        },
      });
      break;
    }

    /* 09 垂直调整 Vertical: On tiptoe tapping floating sunny-yellow bear balloon */
    case "vertical": {
      const tipY = -Math.abs(wave) * 3.8;
      drawRilakkuma(ctx, {
        cx: 82,
        cy: 67 + tipY,
        sx: 0.90,
        sy: 0.90,
        headRot: -0.05,
        armL: "up",
        armR: "down",
        legPose: "tiptoe",
        frontProp: (c) => {
          const bY = 12 + wave * 4.2;
          c.save();
          setInk(c, 1.8);
          c.beginPath();
          c.moveTo(-25, bY + 10);
          c.quadraticCurveTo(-28, bY + 22, -24, bY + 34);
          c.stroke();
          // Bear-eared yellow balloon
          setInk(c, 2.2);
          c.fillStyle = PAL.earYellow;
          for (const dir of [-1, 1]) {
            c.beginPath();
            c.arc(-25 + dir * 7, bY - 7, 3.5, 0, Math.PI * 2);
            c.fill();
            c.stroke();
          }
          c.beginPath();
          c.arc(-25, bY, 9.5, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.white;
          c.beginPath();
          c.ellipse(-28, bY - 3, 2.2, 1.2, -0.5, 0, Math.PI * 2);
          c.fill();
          c.restore();
        },
      });
      break;
    }

    /* 10 水平调整 Horizontal: Stretching wavy golden honey ribbon horizontally */
    case "horizontal": {
      const pull = wave * 3.8;
      drawRilakkuma(ctx, {
        cx: 76,
        cy: 67,
        sx: 0.90,
        sy: 0.90,
        headRot: wave * 0.04,
        armL: "reachOut",
        armR: "reachOut",
        frontProp: (c) => {
          c.save();
          setInk(c, 2.2);
          c.fillStyle = PAL.earYellow;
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

    /* 11 对角调整 1 Diagonal1: Pushing plump honey pot up cream diagonal ramp */
    case "diagonal1": {
      const push = wave * 2.5;
      drawRilakkuma(ctx, {
        cx: 72 + push,
        cy: 68 - push * 0.5,
        sx: 0.88,
        sy: 0.88,
        rot: 0.08,
        headRot: -0.06,
        armL: "down",
        armR: "reachOut",
        legPose: "walk",
        beforeBody: (c) => {
          c.save();
          setInk(c, 2.4);
          c.fillStyle = PAL.honeySoft;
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
          drawHoneyPot(c, 24, 22, 0.86, -0.2);
        },
      });
      break;
    }

    /* 12 对角调整 2 Diagonal2: Joyful jump reaching for twinkling golden star */
    case "diagonal2": {
      const jump = Math.max(0, Math.sin(phase)) * 6.5;
      drawRilakkuma(ctx, {
        cx: 72,
        cy: 68 - jump,
        sx: 0.88,
        sy: 0.88,
        rot: -0.06,
        headRot: 0.06,
        eyeL: "happy",
        eyeR: "happy",
        armL: "down",
        armR: "up",
        legPose: "tiptoe",
        frontProp: (c) => {
          drawMiniStar(c, 33, -14 + jump * 0.4, 9.5, phase * 0.5, PAL.earYellow);
          drawDiamond(c, 21, -24 + jump * 0.3, 3.0, 0.9, PAL.honeyBot);
        },
      });
      break;
    }

    /* 13 移动 Move: Waddling happily carrying plate of buttered pancakes */
    case "move": {
      const stepBob = Math.abs(wave) * 2.4;
      drawRilakkuma(ctx, {
        cx: 78,
        cy: 67 - stepBob,
        sx: 0.92,
        sy: 0.92,
        headRot: wave * 0.05,
        armL: "reachFront",
        armR: "down",
        legPose: "walk",
        frontProp: (c) => {
          drawPancakeStack(c, -21, 31 + wave * 1.4, 0.85, wave * 0.06);
        },
      });
      break;
    }

    /* 14 候选选择 Alternate: Peeking from cozy café window sill */
    case "alternate": {
      const peekY = Math.sin(phase) * 3.8;
      ctx.save();
      ctx.translate(76, 82);
      setInk(ctx, 2.5);
      ctx.fillStyle = PAL.honeySoft;
      ctx.beginPath();
      ctx.roundRect(-34, -26, 68, 52, [28, 28, 6, 6]);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = PAL.earYellow;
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

      drawRilakkuma(ctx, {
        cx: 76,
        cy: 80 - peekY,
        sx: 0.80,
        sy: 0.80,
        showBody: false,
        eyeL: peekY > 1 ? "happy" : "open",
        eyeR: peekY > 1 ? "happy" : "open",
      });

      ctx.save();
      ctx.translate(76, 82);
      setInk(ctx, 2.5);
      ctx.fillStyle = PAL.cream;
      ctx.beginPath();
      ctx.roundRect(-37, 20, 74, 9, 4);
      ctx.fill();
      ctx.stroke();

      for (const px of [-10, 10]) {
        ctx.fillStyle = PAL.fur;
        setInk(ctx, 2.2);
        ctx.beginPath();
        ctx.arc(px, 20, 4.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      for (const fx of [-27, 27]) {
        ctx.fillStyle = PAL.earYellow;
        ctx.beginPath();
        ctx.arc(fx, 19, 5.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = PAL.honeyDeep;
        ctx.beginPath();
        ctx.arc(fx, 19, 1.9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      break;
    }

    /* 15 链接选择 Link: Warmly hugging Kiiroitori chick with floating heart */
    case "link": {
      const sway = wave * 0.05;
      drawRilakkuma(ctx, {
        cx: 74,
        cy: 67,
        sx: 0.92,
        sy: 0.92,
        headRot: sway,
        eyeL: f === 3 || f === 4 ? "happy" : "open",
        eyeR: f === 3 || f === 4 ? "happy" : "open",
        armL: "down",
        armR: "hug",
        frontProp: (c) => {
          drawKiiroitori(c, 16, 30, 0.80, -0.06 - sway * 0.6);
          drawMiniHeart(c, 26, 7 + wave * 2, 3.8, 0.95, PAL.berry);
        },
      });
      break;
    }

    /* 16 位置选择 Pin: Holding open folded café map with golden heart pin */
    case "pin": {
      drawRilakkuma(ctx, {
        cx: 76,
        cy: 67,
        sx: 0.92,
        sy: 0.92,
        headRot: wave * 0.04,
        armL: "reachFront",
        armR: "reachFront",
        frontProp: (c) => {
          c.save();
          c.translate(0, 30 + wave * 1.0);
          setInk(c, 2.3);
          c.fillStyle = PAL.honeySoft;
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

          setInk(c, 1.5);
          c.beginPath();
          c.moveTo(-5, -9);
          c.lineTo(-5, 10);
          c.moveTo(5, -6);
          c.lineTo(5, 13);
          c.stroke();

          drawMiniHeart(c, 0, 2, 3.6, 0.95, PAL.honeyDeep);
          c.restore();
        },
      });
      break;
    }

    /* 17 人员选择 Person: Holding retro caramel-cream camera taking snapshot */
    case "person": {
      const flash = f === 3 || f === 4;
      drawRilakkuma(ctx, {
        cx: 76,
        cy: 67,
        sx: 0.92,
        sy: 0.92,
        headRot: wave * 0.04,
        eyeL: flash ? "happy" : "open",
        eyeR: "open",
        armL: "reachFront",
        armR: "reachFront",
        frontProp: (c) => {
          c.save();
          c.translate(0, 30);
          setInk(c, 2.35);
          c.fillStyle = PAL.honeySoft;
          c.beginPath();
          c.roundRect(-13, -8, 26, 17, 4.5);
          c.fill();
          c.stroke();

          c.fillStyle = PAL.white;
          c.beginPath();
          c.arc(0, 0.5, 6.2, 0, Math.PI * 2);
          c.fill();
          c.stroke();
          c.fillStyle = PAL.fur;
          c.beginPath();
          c.arc(0, 0.5, 3.4, 0, Math.PI * 2);
          c.fill();

          c.fillStyle = flash ? PAL.earYellow : PAL.honeyBot;
          c.beginPath();
          c.roundRect(-10, -11, 6, 3.5, 1.5);
          c.fill();
          c.stroke();

          if (flash) {
            drawDiamond(c, -8, -17, 5.2, 0.95, PAL.earYellow);
          }
          c.restore();
        },
      });
      break;
    }

    default:
      drawRilakkuma(ctx, { cx: 76, cy: 67 });
      break;
  }
}

/* ========================= PUBLIC RENDERING API ========================= */

/**
 * Draws a single frame of a given Rilakkuma cursor state onto any 2D canvas context.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} stateId
 * @param {number} frameIndex  0..7
 * @param {number} sizePx      Output square size in pixels
 */
export function drawRilakkumaCursorFrame(ctx, stateId, frameIndex, sizePx = 128) {
  const f = ((frameIndex % 8) + 8) % 8;
  ctx.save();
  ctx.clearRect(0, 0, sizePx, sizePx);
  const scale = sizePx / 128;
  ctx.scale(scale, scale);

  drawStateRilakkuma(ctx, stateId, f);
  drawCursorIcon(ctx, stateId, f);

  const pulse = 0.72 + 0.28 * Math.sin((f / 8) * Math.PI * 2);
  drawMiniHeart(ctx, 114, 22, 3.3 * pulse, 0.78, PAL.honeyDeep);

  ctx.restore();
}
