// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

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
    ctx.strokeStyle = PAL.white;
    ctx.lineWidth = 4.6;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.6;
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
  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 4.2;
  ctx.lineJoin = "round";
  trace();
  ctx.stroke();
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
  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 3.8 / Math.max(0.5, s);
  trace();
  ctx.stroke();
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
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < petals; i++) {
      const a = (i / petals) * Math.PI * 2;
      const px = Math.cos(a) * r * 0.68;
      const py = Math.sin(a) * r * 0.68;
      ctx.beginPath();
      ctx.ellipse(px, py, r * 0.36, r * 0.28, a, 0, Math.PI * 2);
      if (pass === 0) {
        ctx.strokeStyle = PAL.white;
        ctx.lineWidth = 4.6;
        ctx.stroke();
      } else if (pass === 1) {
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

/* ==================== 改造款：柑橘薄荷奶油光标本体 ==================== */

function fillMintCursorPath(ctx, traceFn, x0, y0, x1, y1, inkW = 3.2, haloW = 6.2) {
  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = haloW;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  traceFn();
  ctx.stroke();

  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  grad.addColorStop(0, PAL.cursorTop);
  grad.addColorStop(0.55, PAL.cursorMid);
  grad.addColorStop(1, PAL.cursorBot);
  ctx.fillStyle = grad;
  traceFn();
  ctx.fill();

  setInk(ctx, inkW);
  traceFn();
  ctx.stroke();
}

function drawChunkyMintArrow(ctx, tipX = 10, tipY = 8, scale = 1.0) {
  ctx.save();
  ctx.translate(tipX, tipY);
  ctx.scale(scale, scale);

  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(44, 34);
    ctx.quadraticCurveTo(47, 36.5, 43.5, 38.2);
    ctx.lineTo(27.5, 40.5);
    ctx.lineTo(35.5, 57.5);
    ctx.quadraticCurveTo(37, 61, 33.2, 62.6);
    ctx.lineTo(25.2, 66.0);
    ctx.quadraticCurveTo(21.6, 67.4, 20.0, 63.8);
    ctx.lineTo(12.2, 46.8);
    ctx.lineTo(3.4, 56.2);
    ctx.quadraticCurveTo(0.2, 59.0, 0, 54.4);
    ctx.closePath();
  };

  fillMintCursorPath(ctx, trace, 0, 0, 38, 62, 3.4, 6.6);

  ctx.beginPath();
  ctx.moveTo(5.2, 9.4);
  ctx.lineTo(27.5, 26.8);
  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();
}

function drawChunkyPointingHand(ctx, tipX = 30, tipY = 12) {
  ctx.save();
  ctx.translate(tipX, tipY);

  const traceHand = () => {
    ctx.beginPath();
    ctx.moveTo(-5.8, 4.8);
    ctx.quadraticCurveTo(-5.8, -0.4, 0, -0.4);
    ctx.quadraticCurveTo(5.8, -0.4, 5.8, 4.8);
    ctx.lineTo(5.8, 22);
    ctx.quadraticCurveTo(13.5, 19.2, 16.2, 24.8);
    ctx.quadraticCurveTo(23.5, 22.0, 26.0, 27.8);
    ctx.quadraticCurveTo(33.0, 26.2, 34.4, 32.5);
    ctx.lineTo(32.5, 49.5);
    ctx.quadraticCurveTo(30.0, 58.2, 19.5, 59.6);
    ctx.lineTo(19.5, 65.5);
    ctx.quadraticCurveTo(19.5, 69.2, 15.2, 69.2);
    ctx.lineTo(-4.0, 69.2);
    ctx.quadraticCurveTo(-8.2, 69.2, -8.2, 65.5);
    ctx.lineTo(-8.2, 58.5);
    ctx.quadraticCurveTo(-13.8, 53.5, -17.5, 44.5);
    ctx.lineTo(-22.5, 36.2);
    ctx.quadraticCurveTo(-25.8, 30.8, -20.5, 27.6);
    ctx.quadraticCurveTo(-16.0, 25.0, -11.8, 29.8);
    ctx.lineTo(-5.8, 36.8);
    ctx.closePath();
  };

  fillMintCursorPath(ctx, traceHand, -10, 0, 28, 68, 3.2, 6.2);

  setInk(ctx, 2.2);
  ctx.beginPath();
  ctx.moveTo(6.0, 24.5);
  ctx.lineTo(6.0, 34.0);
  ctx.moveTo(15.5, 27.5);
  ctx.lineTo(15.2, 35.5);
  ctx.moveTo(24.5, 30.8);
  ctx.lineTo(24.0, 37.5);
  ctx.moveTo(-7.0, 59.0);
  ctx.lineTo(18.5, 59.0);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(11.5, 64.0, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = PAL.tangerine;
  ctx.fill();
  ctx.restore();
}

function drawChunkyIBeam(ctx, cx = 28, cy = 58, halfH = 44) {
  ctx.save();
  ctx.translate(cx, cy);
  const w = 13;
  const sw = 4.2;
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(-w, -halfH);
    ctx.lineTo(-w, -halfH + 7.5);
    ctx.quadraticCurveTo(-w, -halfH + 10, -sw, -halfH + 10);
    ctx.lineTo(-sw, halfH - 10);
    ctx.quadraticCurveTo(-w, halfH - 10, -w, halfH - 7.5);
    ctx.lineTo(-w, halfH);
    ctx.lineTo(-3, halfH);
    ctx.lineTo(0, halfH - 4.5);
    ctx.lineTo(3, halfH);
    ctx.lineTo(w, halfH);
    ctx.lineTo(w, halfH - 7.5);
    ctx.quadraticCurveTo(w, halfH - 10, sw, halfH - 10);
    ctx.lineTo(sw, -halfH + 10);
    ctx.quadraticCurveTo(w, -halfH + 10, w, -halfH + 7.5);
    ctx.lineTo(w, -halfH);
    ctx.lineTo(3, -halfH);
    ctx.lineTo(0, -halfH + 4.5);
    ctx.lineTo(-3, -halfH);
    ctx.closePath();
  };

  fillMintCursorPath(ctx, trace, 0, -halfH, 0, halfH, 3.0, 5.8);

  ctx.save();
  ctx.translate(w - 1, -halfH + 1);
  ctx.rotate(0.45);
  ctx.beginPath();
  ctx.ellipse(3.5, -3.5, 5.2, 3.0, -0.5, 0, Math.PI * 2);
  ctx.fillStyle = PAL.leaf;
  ctx.fill();
  setInk(ctx, 2.0);
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

function drawChunkyCrosshair(ctx, cx = 34, cy = 34, arm = 22) {
  ctx.save();
  ctx.translate(cx, cy);
  const w = 4.4;
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(-w, -arm);
    ctx.lineTo(w, -arm);
    ctx.lineTo(w, -w);
    ctx.lineTo(arm, -w);
    ctx.lineTo(arm, w);
    ctx.lineTo(w, w);
    ctx.lineTo(w, arm);
    ctx.lineTo(-w, arm);
    ctx.lineTo(-w, w);
    ctx.lineTo(-arm, w);
    ctx.lineTo(-arm, -w);
    ctx.lineTo(-w, -w);
    ctx.closePath();
  };
  fillMintCursorPath(ctx, trace, -arm, -arm, arm, arm, 3.0, 5.8);
  ctx.beginPath();
  ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
  ctx.fillStyle = PAL.tangerine;
  ctx.fill();
  setInk(ctx, 1.8);
  ctx.stroke();
  ctx.restore();
}

function drawChunkyProhibition(ctx, cx = 36, cy = 36, r = 21) {
  ctx.save();
  ctx.translate(cx, cy);

  const drawRing = () => {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.moveTo(r - 6.2, 0);
    ctx.arc(0, 0, r - 6.2, 0, Math.PI * 2, true);
  };

  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 5.8;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-r + 6, -r + 6);
  ctx.lineTo(r - 6, r - 6);
  ctx.stroke();

  ctx.fillStyle = PAL.cursorMid;
  drawRing();
  ctx.fill("evenodd");
  setInk(ctx, 3.0);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, r - 6.2, 0, Math.PI * 2);
  ctx.stroke();

  ctx.save();
  ctx.rotate(Math.PI / 4);
  ctx.beginPath();
  ctx.roundRect(-r + 4.5, -3.2, (r - 4.5) * 2, 6.4, 3);
  ctx.fillStyle = PAL.coral;
  ctx.fill();
  setInk(ctx, 2.8);
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

function drawChunkyDoubleArrow(ctx, cx, cy, angle, halfLen = 46) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  const w = 4.6;
  const head = 12.5;
  const wing = 11.5;
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(0, -halfLen);
    ctx.lineTo(-wing, -halfLen + head);
    ctx.lineTo(-w, -halfLen + head);
    ctx.lineTo(-w, halfLen - head);
    ctx.lineTo(-wing, halfLen - head);
    ctx.lineTo(0, halfLen);
    ctx.lineTo(wing, halfLen - head);
    ctx.lineTo(w, halfLen - head);
    ctx.lineTo(w, -halfLen + head);
    ctx.lineTo(wing, -halfLen + head);
    ctx.closePath();
  };
  fillMintCursorPath(ctx, trace, -wing, -halfLen, wing, halfLen, 3.0, 5.8);
  ctx.restore();
}

function drawChunkyMoveArrows(ctx, cx = 34, cy = 34, span = 22) {
  ctx.save();
  ctx.translate(cx, cy);
  const w = 3.8;
  const tip = 8.4;
  const neck = span - 7.8;
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(0, -span);
    ctx.lineTo(-tip, -neck);
    ctx.lineTo(-w, -neck);
    ctx.lineTo(-w, -w);
    ctx.lineTo(-neck, -w);
    ctx.lineTo(-neck, -tip);
    ctx.lineTo(-span, 0);
    ctx.lineTo(-neck, tip);
    ctx.lineTo(-neck, w);
    ctx.lineTo(-w, w);
    ctx.lineTo(-w, neck);
    ctx.lineTo(-tip, neck);
    ctx.lineTo(0, span);
    ctx.lineTo(tip, neck);
    ctx.lineTo(w, neck);
    ctx.lineTo(w, w);
    ctx.lineTo(neck, w);
    ctx.lineTo(neck, tip);
    ctx.lineTo(span, 0);
    ctx.lineTo(neck, -tip);
    ctx.lineTo(neck, -w);
    ctx.lineTo(w, -w);
    ctx.lineTo(w, -neck);
    ctx.lineTo(tip, -neck);
    ctx.closePath();
  };
  fillMintCursorPath(ctx, trace, -span, -span, span, span, 2.8, 5.6);
  ctx.restore();
}

function drawChunkyUpArrow(ctx, tipX = 64, tipY = 14) {
  ctx.save();
  ctx.translate(tipX, tipY);
  ctx.scale(0.88, 0.88);
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(19, 21);
    ctx.quadraticCurveTo(21, 24, 17.5, 24.5);
    ctx.lineTo(8.0, 24.5);
    ctx.lineTo(8.0, 39);
    ctx.quadraticCurveTo(8.0, 42.5, 4.2, 42.5);
    ctx.lineTo(-4.2, 42.5);
    ctx.quadraticCurveTo(-8.0, 42.5, -8.0, 39);
    ctx.lineTo(-8.0, 24.5);
    ctx.lineTo(-17.5, 24.5);
    ctx.quadraticCurveTo(-21, 24, -19, 21);
    ctx.closePath();
  };
  fillMintCursorPath(ctx, trace, -19, 0, 19, 42.5, 3.2, 6.0);
  ctx.restore();
}

function drawCitrusCrayonPen(ctx, nibX = 10, nibY = 10) {
  ctx.save();
  ctx.translate(nibX, nibY);
  ctx.rotate(Math.PI / 4);
  const traceBody = () => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(14, -7.2);
    ctx.lineTo(62, -7.2);
    ctx.quadraticCurveTo(67, -7.2, 67, 0);
    ctx.quadraticCurveTo(67, 7.2, 62, 7.2);
    ctx.lineTo(14, 7.2);
    ctx.closePath();
  };

  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 5.8;
  ctx.lineJoin = "round";
  traceBody();
  ctx.stroke();

  ctx.fillStyle = PAL.cursorMid;
  traceBody();
  ctx.fill();

  ctx.save();
  traceBody();
  ctx.clip();
  ctx.fillStyle = PAL.tangerine;
  ctx.fillRect(22, -9, 12, 18);
  ctx.fillStyle = PAL.tangerine;
  ctx.fillRect(46, -9, 10, 18);
  ctx.fillStyle = PAL.fur;
  ctx.fillRect(0, -9, 14, 18);
  ctx.fillStyle = PAL.ink;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(7, -4.2);
  ctx.lineTo(7, 4.2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  setInk(ctx, 2.8);
  traceBody();
  ctx.stroke();
  ctx.restore();
}

function drawSpinningCapsuleRing(ctx, cx = 64, cy = 64, r = 46, f = 0) {
  ctx.save();
  ctx.translate(cx, cy);
  const count = 8;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 - Math.PI / 2;
    const dist = (i - f + count) % count;
    const isActive = dist === 0;
    const isNear = dist === 1 || dist === 7;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(a + Math.PI / 2);
    const w = isActive ? 14.5 : 12.2;
    const h = isActive ? 7.8 : 6.4;

    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, h / 2);
    ctx.strokeStyle = PAL.white;
    ctx.lineWidth = 4.6;
    ctx.stroke();

    ctx.fillStyle = isActive ? PAL.tangerine : isNear ? PAL.tangerineHi : PAL.cursorMid;
    ctx.fill();

    setInk(ctx, 2.4);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function drawTangerineBadge(ctx, cx, cy, kind, bob = 0) {
  ctx.save();
  ctx.translate(cx, cy + bob);

  if (kind === "help") {
    ctx.font = "900 32px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.strokeStyle = PAL.white;
    ctx.lineWidth = 6.2;
    ctx.lineJoin = "round";
    ctx.strokeText("?", 0, 2);
    setInk(ctx, 3.6);
    ctx.strokeText("?", 0, 2);
    ctx.fillStyle = PAL.tangerine;
    ctx.fillText("?", 0, 2);
    ctx.save();
    ctx.translate(5, -13);
    ctx.rotate(0.35);
    ctx.beginPath();
    ctx.ellipse(3, -2, 5.0, 2.8, -0.4, 0, Math.PI * 2);
    ctx.fillStyle = PAL.leaf;
    ctx.fill();
    setInk(ctx, 1.9);
    ctx.stroke();
    ctx.restore();
  } else if (kind === "pin") {
    const tracePin = () => {
      ctx.beginPath();
      ctx.moveTo(0, 14);
      ctx.bezierCurveTo(-13, 3, -13, -12, 0, -12);
      ctx.bezierCurveTo(13, -12, 13, 3, 0, 14);
      ctx.closePath();
    };
    ctx.strokeStyle = PAL.white;
    ctx.lineWidth = 5.4;
    tracePin();
    ctx.stroke();
    ctx.fillStyle = PAL.tangerine;
    tracePin();
    ctx.fill();
    setInk(ctx, 2.6);
    tracePin();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -3, 3.8, 0, Math.PI * 2);
    ctx.fillStyle = PAL.white;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, -12);
    ctx.lineTo(1.5, -16.5);
    ctx.strokeStyle = PAL.leafDark;
    ctx.lineWidth = 2.6;
    ctx.stroke();
  } else if (kind === "person") {
    const trace = () => {
      ctx.beginPath();
      ctx.arc(0, -7, 6.2, 0, Math.PI * 2);
      ctx.moveTo(-10.5, 11);
      ctx.quadraticCurveTo(-10.5, 1.5, 0, 1.5);
      ctx.quadraticCurveTo(10.5, 1.5, 10.5, 11);
      ctx.closePath();
    };
    ctx.strokeStyle = PAL.white;
    ctx.lineWidth = 5.2;
    trace();
    ctx.stroke();
    ctx.fillStyle = PAL.tangerine;
    trace();
    ctx.fill();
    setInk(ctx, 2.4);
    trace();
    ctx.stroke();
  }

  ctx.restore();
}

function drawMiniLaptop(ctx, cx, cy, f = 0) {
  ctx.save();
  ctx.translate(cx, cy);
  const pulse = Math.sin((f / 8) * Math.PI * 2);

  ctx.beginPath();
  ctx.roundRect(-14, 3, 29, 6, 2.2);
  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 4.2;
  ctx.stroke();
  ctx.fillStyle = PAL.laptopShade;
  ctx.fill();
  setInk(ctx, 2.2);
  ctx.stroke();

  ctx.save();
  ctx.translate(-2, 3);
  ctx.rotate(-0.14);
  ctx.beginPath();
  ctx.roundRect(-11, -17, 23, 17, 3);
  ctx.strokeStyle = PAL.white;
  ctx.lineWidth = 4.4;
  ctx.stroke();
  ctx.fillStyle = PAL.laptopShell;
  ctx.fill();
  setInk(ctx, 2.4);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0.5, -8.5, 3.5 + pulse * 0.2, 0, Math.PI * 2);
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

function traceEarPath(ctx, side) {
  // Ref 1~4 统一斜展圆润钝头小拇指耳（绝不尖缩）
  ctx.save();
  ctx.translate(side * 13.8, -22.0);
  ctx.rotate(side * 0.65);
  ctx.beginPath();
  ctx.moveTo(0, -5.6);
  ctx.bezierCurveTo(2.75, -5.6, 3.6, -1.6, 3.5, 3.0);
  ctx.quadraticCurveTo(3.5, 5.4, 0, 5.4);
  ctx.quadraticCurveTo(-3.5, 5.4, -3.5, 3.0);
  ctx.bezierCurveTo(-3.6, -1.6, -2.75, -5.6, 0, -5.6);
  ctx.closePath();
  ctx.restore();
}

function drawEarInnerCup(ctx, side) {
  ctx.save();
  ctx.translate(side * 13.9, -22.0);
  ctx.rotate(side * 0.65);
  ctx.beginPath();
  ctx.ellipse(0, 0.2, 1.0, 3.2, 0, 0, Math.PI * 2);
  ctx.fillStyle = PAL.earInner;
  ctx.fill();
  ctx.restore();
}

function traceLuluBody(ctx, legMode = "stand") {
  // Ref 1 实测比例：厚实上胸 (0.48H) + 柔圆平角短裤 + 平滑倒 U 裤裆 + 微收锥形胖乎小黄脚
  ctx.beginPath();
  ctx.moveTo(-16.2, -0.5);
  ctx.bezierCurveTo(-17.4, 7.5, -18.2, 15.0, -18.4, 21.0);
  if (legMode === "cheer") {
    // 左腿俏皮向外上踢起（对齐图二欢呼）
    ctx.quadraticCurveTo(-19.6, 27.6, -18.2, 32.5);
    ctx.lineTo(-19.5, 35.6);
    ctx.quadraticCurveTo(-18.8, 38.2, -14.8, 37.8);
    ctx.quadraticCurveTo(-10.8, 37.4, -10.2, 34.4);
    ctx.lineTo(-9.0, 31.8);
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
    armL = "rest",     // "rest" | "lean" | "spread" | "cheer" | "none"
    armR = "rest",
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

  // Pass 0 (全局贴纸白边) + Pass 1 (全局外圈深棕描边)：先于一切填充，头颈胸绝不割裂
  const strokeFullSilhouette = (color, lw) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    traceLuluBody(ctx, legMode);
    ctx.stroke();
    if (armL !== "none") {
      traceArmLimb(ctx, "L", armL);
      ctx.stroke();
    }
    if (armR !== "none") {
      traceArmLimb(ctx, "R", armR);
      ctx.stroke();
    }
    ctx.save();
    ctx.rotate(headRot);
    traceEarPath(ctx, -1);
    ctx.stroke();
    traceEarPath(ctx, 1);
    ctx.stroke();
    tracePearHead(ctx);
    ctx.stroke();
    ctx.save();
    ctx.translate(0, -30.2 + tanBob);
    ctx.rotate(tanRot);
    traceTan();
    ctx.stroke();
    ctx.restore();
    ctx.restore();
  };

  strokeFullSilhouette(PAL.white, 5.8);
  strokeFullSilhouette(PAL.ink, 3.0);

  // Pass 2.1: 身体填充（奶黄胸腹 + 暖金下颌投影 + 柔顺珊瑚橘平角短裤 + 微收锥形胖乎小黄脚）
  ctx.save();
  traceLuluBody(ctx, legMode);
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

  // Pass 2.2: 双臂填充 + 暖金腋窝折痕（与胸腹柔顺一体）
  for (const [side, mode] of [["L", armL], ["R", armR]]) {
    if (mode === "none") continue;
    const s = side === "L" ? -1 : 1;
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
  }

  // Pass 2.3: 头部组填色与五官（不再画全周白边/粗黑外框，头胸衔接如奶油雕塑）
  ctx.save();
  ctx.rotate(headRot);

  // 双耳填色 + 狭长暖金内耳窝
  ctx.fillStyle = PAL.fur;
  traceEarPath(ctx, -1);
  ctx.fill();
  traceEarPath(ctx, 1);
  ctx.fill();
  drawEarInnerCup(ctx, -1);
  drawEarInnerCup(ctx, 1);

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
  const bob = Math.sin(phase) * 1.4;
  const tanBob = Math.sin(phase + 0.6) * 0.8;
  const tanRot = Math.sin(phase) * 0.08;
  const tickScale = 0.88 + 0.16 * Math.sin(phase * 2);

  switch (stateId) {
    case "normal": {
      drawChunkyMintArrow(ctx, 10, 8, 1.0);
      drawLulu(ctx, {
        cx: 71,
        cy: 80 + bob * 0.6,
        scale: 1.0,
        armL: "rest",
        armR: "rest",
        eyeL: f === 5 ? "zen" : "normal",
        eyeR: f === 5 ? "zen" : "normal",
        tanRot,
        tanBob,
        headRot: Math.sin(phase) * 0.035,
      });
      drawTicks(ctx, 94, 28 + bob * 0.4, 0.45, PAL.goldTick, tickScale);
      break;
    }

    case "help": {
      drawChunkyMintArrow(ctx, 10, 8, 0.98);
      drawLulu(ctx, {
        cx: 71,
        cy: 80 + bob * 0.6,
        scale: 0.98,
        armL: "rest",
        armR: "rest",
        headRot: -0.09 + Math.sin(phase) * 0.04,
        gazeX: 0.8,
        gazeY: -0.5,
        tanRot,
        tanBob,
      });
      drawTangerineBadge(ctx, 96, 32, "help", -bob * 1.0);
      break;
    }

    case "working": {
      drawChunkyMintArrow(ctx, 10, 8, 0.98);
      drawLulu(ctx, {
        cx: 71,
        cy: 80 + bob * 0.5,
        scale: 0.99,
        armL: "rest",
        armR: "rest",
        cool: true,
        glintT: (f % 4) / 3,
        tanRot,
        tanBob,
      });
      drawCitrusBlossom(ctx, 95, 29, 15.5, (f / 8) * Math.PI * 2);
      break;
    }

    case "busy": {
      drawSpinningCapsuleRing(ctx, 64, 64, 46, f);
      drawLulu(ctx, {
        cx: 64,
        cy: 64 + bob * 0.4,
        scale: 0.80,
        armL: "rest",
        armR: "rest",
        eyeL: f === 3 || f === 4 ? "zen" : "normal",
        eyeR: f === 3 || f === 4 ? "zen" : "normal",
        tanRot: Math.sin(phase) * 0.05,
        tanBob: tanBob * 0.6,
      });
      drawTicks(ctx, 104, 22, 0.6, PAL.goldTick, tickScale * 0.84);
      break;
    }

    case "precision": {
      drawChunkyCrosshair(ctx, 34, 34, 22);
      drawLulu(ctx, {
        cx: 76,
        cy: 80 + bob * 0.5,
        scale: 0.98,
        armL: "rest",
        armR: "rest",
        gazeX: -0.8,
        gazeY: -0.6,
        tanRot,
        tanBob,
      });
      drawFourPointStar(ctx, 98, 25, 7.0 + Math.sin(phase) * 1.3, phase * 0.25, PAL.fur);
      break;
    }

    case "text": {
      drawChunkyIBeam(ctx, 28, 58, 44);
      drawLulu(ctx, {
        cx: 74,
        cy: 80 + bob * 0.4,
        scale: 0.98,
        armL: "rest",
        armR: "rest",
        eyeL: f === 5 || f === 6 ? "zen" : "normal",
        eyeR: f === 5 || f === 6 ? "zen" : "normal",
        gazeX: -0.8,
        tanRot,
        tanBob,
      });
      drawFourPointStar(ctx, 98, 26, 6.8 + Math.cos(phase) * 1.2, 0, PAL.fur);
      break;
    }

    case "handwriting": {
      drawCitrusCrayonPen(ctx, 10, 10);
      drawLulu(ctx, {
        cx: 74,
        cy: 79 + bob * 0.5,
        scale: 0.98,
        armL: "lean",
        armR: "rest",
        eyeL: "sparkle",
        eyeR: "sparkle",
        gazeX: -0.9,
        gazeY: -0.6,
        headRot: -0.06,
        tanRot,
        tanBob,
      });
      drawFourPointStar(ctx, 28, 44 + bob, 4.4, phase * 0.4, PAL.tangerineHi);
      drawTicks(ctx, 100, 28, 0.5, PAL.goldTick, tickScale * 0.9);
      break;
    }

    case "unavailable": {
      // 禁用标 + 特写 C 招牌动作（向两侧斜摊开四指小肉手 + 波浪豆子惊讶嘴 + 圆睁惊讶眼）
      drawChunkyProhibition(ctx, 36, 36, 21);
      drawLulu(ctx, {
        cx: 78,
        cy: 81 + Math.sin(phase * 2) * 0.6,
        scale: 0.96,
        armL: "spread",
        armR: "spread",
        eyeL: "shock",
        eyeR: "shock",
        mouth: "shock",
        headRot: Math.sin(phase * 2) * 0.035,
        tanRot,
        tanBob,
      });
      drawTicks(ctx, 102, 27, 0.5, PAL.pinkTick, tickScale * 0.88);
      break;
    }

    case "vertical": {
      const stretch = 1 + Math.sin(phase) * 0.05;
      drawChunkyDoubleArrow(ctx, 26, 62, 0, 48);
      drawLulu(ctx, {
        cx: 75,
        cy: 80,
        scale: 0.98,
        armL: "rest",
        armR: "rest",
        squashX: 1 / Math.sqrt(stretch),
        squashY: stretch,
        tanRot,
        tanBob,
      });
      drawTicks(ctx, 98, 26, 0.48, PAL.goldTick, tickScale * 0.9);
      break;
    }

    case "horizontal": {
      const slideX = Math.sin(phase) * 4.2;
      drawChunkyDoubleArrow(ctx, 64 + slideX * 0.35, 28, Math.PI / 2, 46);
      drawLulu(ctx, {
        cx: 64 + slideX * 0.25,
        cy: 84,
        scale: 0.92,
        armL: "rest",
        armR: "rest",
        gazeX: Math.sin(phase) * 1.1,
        gazeY: -0.7,
        squashX: 1 + Math.abs(Math.sin(phase)) * 0.035,
        tanRot: Math.sin(phase) * 0.10,
        tanBob,
      });
      drawTicks(ctx, 103, 50, 0.65, PAL.goldTick, tickScale * 0.84);
      break;
    }

    case "diagonal1": {
      drawChunkyDoubleArrow(ctx, 36, 36, -Math.PI / 4, 29);
      drawLulu(ctx, {
        cx: 77,
        cy: 80 + bob * 0.6,
        scale: 0.96,
        armL: "rest",
        armR: "rest",
        bodyRot: -0.12 + Math.sin(phase) * 0.035,
        tanRot,
        tanBob,
      });
      drawFourPointStar(ctx, 98, 26, 6.2, phase * 0.2, PAL.fur);
      break;
    }

    case "diagonal2": {
      drawChunkyDoubleArrow(ctx, 36, 36, Math.PI / 4, 29);
      drawLulu(ctx, {
        cx: 77,
        cy: 80 + bob * 0.6,
        scale: 0.96,
        armL: "rest",
        armR: "rest",
        bodyRot: 0.11 - Math.sin(phase) * 0.035,
        tanRot,
        tanBob,
      });
      drawFourPointStar(ctx, 98, 26, 6.2, -phase * 0.2, PAL.tangerineHi);
      break;
    }

    case "move": {
      drawChunkyMoveArrows(ctx, 34, 34, 22);
      drawLulu(ctx, {
        cx: 85,
        cy: 79 + bob * 0.35,
        scale: 0.92,
        armL: "lean",
        armR: "rest",
        gazeX: -0.9,
        gazeY: 0.4,
        tanRot,
        tanBob,
      });
      drawMiniLaptop(ctx, 48, 99, f);
      drawTicks(ctx, 102, 24, 0.45, PAL.pinkTick, tickScale * 0.85);
      break;
    }

    case "alternate": {
      // 图二同款：粗壮双臂高举大 V 字欢呼 + 左脚踢起 + 宽扁小白牙带开怀大笑
      drawChunkyUpArrow(ctx, 64, 14);
      drawLulu(ctx, {
        cx: 64,
        cy: 90 + bob * 0.5,
        scale: 0.84,
        legMode: "cheer",
        armL: "cheer",
        armR: "cheer",
        eyeL: "sparkle",
        eyeR: "sparkle",
        mouth: "laugh",
        tanRot,
        tanBob,
      });
      drawFourPointStar(ctx, 22, 46, 6.0, phase * 0.3, PAL.fur);
      drawFourPointStar(ctx, 106, 46, 6.0, -phase * 0.3, PAL.tangerineHi);
      break;
    }

    case "link": {
      // 胖萌薄荷小手 + 噜噜亲密靠在手旁 + 特写 B 歪头俏皮露白牙笑
      drawChunkyPointingHand(ctx, 30, 12);
      drawLulu(ctx, {
        cx: 72,
        cy: 81 + bob * 0.6,
        scale: 0.96,
        armL: "rest",
        armR: "rest",
        eyeL: "sparkle",
        eyeR: "sparkle",
        mouth: "cheeky",
        gazeX: -0.6,
        gazeY: -0.4,
        headRot: -0.09,
        tanRot,
        tanBob,
      });
      drawTicks(ctx, 97, 29 + bob * 0.3, 0.42, PAL.pinkTick, tickScale);
      break;
    }

    case "pin": {
      drawChunkyMintArrow(ctx, 10, 8, 0.98);
      drawLulu(ctx, {
        cx: 71,
        cy: 80 + bob * 0.6,
        scale: 0.97,
        armL: "rest",
        armR: "rest",
        gazeX: 0.7,
        gazeY: -0.5,
        headRot: 0.05,
        tanRot,
        tanBob,
      });
      drawTangerineBadge(ctx, 96, 31, "pin", -Math.abs(Math.sin(phase)) * 3.6);
      break;
    }

    case "person":
    default: {
      drawChunkyMintArrow(ctx, 10, 8, 0.98);
      drawLulu(ctx, {
        cx: 71,
        cy: 80 + bob * 0.6,
        scale: 0.97,
        armL: "rest",
        armR: "rest",
        eyeL: "sparkle",
        eyeR: "sparkle",
        mouth: "laugh",
        tanRot,
        tanBob,
      });
      drawTangerineBadge(ctx, 96, 30, "person", bob * 0.7);
      drawMiniHeart(ctx, 107, 55 - Math.abs(bob) * 1.1, 6.0, 0.94, PAL.pinkTick);
      break;
    }
  }
}

/**
 * Draws a single frame of a given 水豚噜噜 cursor state onto any 2D canvas context.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} stateId
 * @param {number} frameIndex
 * @param {number} sizePx
 */
export function drawCapybaraCursorFrame(ctx, stateId, frameIndex, sizePx = 128) {
  const f = ((frameIndex % 8) + 8) % 8;
  ctx.save();
  ctx.clearRect(0, 0, sizePx, sizePx);
  ctx.scale(sizePx / 128, sizePx / 128);
  drawStateCapybara(ctx, stateId, f);
  ctx.restore();
}
