// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import {
  COL_W,
  GARLAND_PALETTES,
  GIFT_COLORS,
  GIFT_SIZES,
  GIFT_SLOTS,
  PLOW_STYLES,
  Pile,
  SnowEngine,
  glintState,
  mulberry32,
  pendulumAngle,
  planGarland,
  spawnFlake,
  stepFlake,
  twinkleState,
} from "./snow-engine.js";
import { createSnowAudio } from "./snow-audio.js";

function rgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function mixWhite(hex, t) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c) => Math.round(c + (255 - c) * t);
  return `rgb(${mix((n >> 16) & 255)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawNight(ctx, w, h) {
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#07122e");
  sky.addColorStop(0.38, "#13244c");
  sky.addColorStop(0.72, "#1b2c52");
  sky.addColorStop(1, "#2c2436");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  const moon = ctx.createRadialGradient(w * 0.8, h * 0.14, 4, w * 0.8, h * 0.14, 120);
  moon.addColorStop(0, "rgba(255, 244, 214, 0.95)");
  moon.addColorStop(0.22, "rgba(255, 220, 160, 0.38)");
  moon.addColorStop(1, "rgba(255, 220, 160, 0)");
  ctx.fillStyle = moon;
  ctx.beginPath();
  ctx.arc(w * 0.8, h * 0.14, 120, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff6dc";
  ctx.beginPath();
  ctx.arc(w * 0.8, h * 0.14, 16, 0, Math.PI * 2);
  ctx.fill();
  const rng = mulberry32(11);
  for (let i = 0; i < 48; i++) {
    ctx.globalAlpha = 0.25 + rng() * 0.65;
    ctx.fillStyle = "#fff8e8";
    ctx.beginPath();
    ctx.arc(rng() * w, rng() * h * 0.42, rng() < 0.15 ? 1.4 : 0.7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  drawNightBand(ctx, w, h);
}

function drawNightBand(ctx, w, h) {
  const bandH = Math.max(120, h * 0.2);
  const band = ctx.createLinearGradient(0, 0, 0, bandH);
  band.addColorStop(0, "rgba(13, 26, 71, 0.30)");
  band.addColorStop(0.45, "rgba(10, 23, 61, 0.10)");
  band.addColorStop(1, "rgba(8, 18, 51, 0)");
  ctx.fillStyle = band;
  ctx.fillRect(0, 0, w, bandH);
}

function drawSoftFlake(ctx, x, y, size, alpha) {
  const radius = Math.max(1.6, size * 0.5);
  const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
  glow.addColorStop(0, `rgba(255, 252, 242, ${alpha})`);
  glow.addColorStop(0.32, `rgba(255, 245, 219, ${alpha * 0.72})`);
  glow.addColorStop(0.62, `rgba(255, 214, 133, ${alpha * 0.22})`);
  glow.addColorStop(1, "rgba(255, 204, 115, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function drawCrystal(ctx, x, y, size, rot, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.globalAlpha = alpha;
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 0.34);
  glow.addColorStop(0, "rgba(255, 224, 143, 0.65)");
  glow.addColorStop(1, "rgba(255, 224, 143, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#FFFCF0";
  ctx.lineCap = "round";
  ctx.lineWidth = 1.6;
  for (let arm = 0; arm < 6; arm++) {
    ctx.rotate(Math.PI / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(size * 0.45, 0);
    ctx.stroke();
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.moveTo(size * 0.2, 0);
    ctx.lineTo(size * 0.2 + Math.cos(Math.PI / 3.4) * size * 0.11, Math.sin(Math.PI / 3.4) * size * 0.11);
    ctx.moveTo(size * 0.2, 0);
    ctx.lineTo(size * 0.2 + Math.cos(-Math.PI / 3.4) * size * 0.11, Math.sin(-Math.PI / 3.4) * size * 0.11);
    ctx.moveTo(size * 0.33, 0);
    ctx.lineTo(size * 0.33 + Math.cos(Math.PI / 3.4) * size * 0.095, Math.sin(Math.PI / 3.4) * size * 0.095);
    ctx.stroke();
    ctx.lineWidth = 1.6;
  }
  ctx.fillStyle = "#FFFCF0";
  ctx.beginPath();
  ctx.arc(0, 0, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawFlake(ctx, flake, env) {
  const view = stepFlake(flake, 0, env);
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, view.drawAlpha));
  if (flake.sparkle) drawCrystal(ctx, view.x, view.y, view.visual, view.rot, 1);
  else drawSoftFlake(ctx, view.x, view.y, view.visual, 1);
  ctx.restore();
}

function tracePile(ctx, originX, topY, pile) {
  ctx.beginPath();
  ctx.moveTo(originX, topY);
  for (let i = 0; i < pile.n; i++) {
    ctx.lineTo(originX + i * COL_W, topY - pile.h[i]);
    ctx.lineTo(originX + (i + 1) * COL_W, topY - pile.h[i]);
  }
  ctx.lineTo(originX + pile.n * COL_W, topY);
  ctx.closePath();
}

function strokeRim(ctx, originX, topY, pile) {
  ctx.beginPath();
  let started = false;
  for (let i = 0; i < pile.n; i++) {
    if (pile.h[i] <= 0.6) {
      started = false;
      continue;
    }
    const x = originX + (i + 0.5) * COL_W;
    const y = topY - pile.h[i] - 0.6;
    if (!started) {
      ctx.moveTo(x, y);
      started = true;
    } else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawPile(ctx, originX, topY, pile, opts = {}) {
  const shade = opts.shadeOffset ?? 1.5;
  const rim = opts.rimWidth ?? 2.2;
  ctx.save();
  ctx.translate(0, shade);
  tracePile(ctx, originX, topY, pile);
  ctx.fillStyle = "rgba(133, 158, 219, 0.90)";
  ctx.fill();
  ctx.restore();
  tracePile(ctx, originX, topY, pile);
  ctx.fillStyle = "rgba(255, 251, 244, 0.97)";
  ctx.fill();
  ctx.save();
  ctx.strokeStyle = "rgba(255, 219, 133, 0.72)";
  ctx.lineWidth = rim;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.globalCompositeOperation = "lighter";
  strokeRim(ctx, originX, topY, pile);
  ctx.restore();
  if (opts.solidRim) {
    ctx.save();
    ctx.strokeStyle = "rgba(255, 219, 133, 0.96)";
    ctx.lineWidth = Math.max(rim, 3.6);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    strokeRim(ctx, originX, topY, pile);
    ctx.restore();
  }
}

function drawBladeFall(ctx, x, y) {
  const bits = [[-2, -18, 3.2], [3, -8, 2.6], [-4, 0, 2.2], [1, 8, 1.8], [-3, -28, 2.4], [5, -14, 1.6], [-6, 6, 1.5]];
  ctx.save();
  ctx.translate(x, y);
  bits.forEach(([dx, dy, radius], index) => {
    ctx.fillStyle = index % 2 === 0 ? "rgba(255, 251, 244, 0.96)" : "rgba(133, 158, 219, 0.8)";
    ctx.beginPath();
    ctx.arc(-54 + dx, dy, radius, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

function drawWindow(ctx, x, y, w, h) {
  ctx.save();
  ctx.shadowColor = "rgba(4, 8, 20, 0.35)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;
  roundRect(ctx, x, y, w, h, 14);
  ctx.fillStyle = "#12182c";
  ctx.fill();
  ctx.shadowColor = "transparent";
  roundRect(ctx, x + 8, y + 8, w - 16, h - 16, 10);
  const glass = ctx.createLinearGradient(x, y, x, y + h);
  glass.addColorStop(0, "#3a2a38");
  glass.addColorStop(0.45, "#1a2748");
  glass.addColorStop(1, "#141c33");
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.fillStyle = "rgba(255, 196, 120, 0.16)";
  roundRect(ctx, x + 18, y + h * 0.42, w * 0.42, h * 0.38, 8);
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 224, 180, 0.18)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + w * 0.5, y + 10);
  ctx.lineTo(x + w * 0.5, y + h - 10);
  ctx.moveTo(x + 10, y + h * 0.46);
  ctx.lineTo(x + w - 10, y + h * 0.46);
  ctx.stroke();
  ctx.restore();
}

function drawDock(ctx, x, y, w, h) {
  ctx.save();
  roundRect(ctx, x, y, w, h, 16);
  const glass = ctx.createLinearGradient(x, y, x, y + h);
  glass.addColorStop(0, "rgba(232, 236, 244, 0.34)");
  glass.addColorStop(1, "rgba(28, 36, 58, 0.72)");
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 248, 236, 0.28)";
  ctx.stroke();
  ctx.restore();
}

function garlandRuns(bulbs) {
  const runs = [];
  let run = [];
  let prevSwag = -1;
  for (const bulb of bulbs) {
    const swag = Number.isFinite(bulb.swag) ? bulb.swag : 0;
    if (run.length && swag < prevSwag) {
      runs.push(run);
      run = [];
    }
    run.push(bulb);
    prevSwag = swag;
  }
  if (run.length) runs.push(run);
  return runs;
}

function specForBulbRun(run) {
  const swagOf = (bulb) => (Number.isFinite(bulb.swag) ? bulb.swag : 0);
  const swags = run.reduce((max, bulb) => Math.max(max, swagOf(bulb)), 0) + 1;
  const first = run[0];
  const u0 = Number.isFinite(first.u) ? first.u : 0.125;
  const second = run.find((bulb, index) => index > 0 && swagOf(bulb) === swagOf(first)) || first;
  const u1 = second === first ? u0 + 0.25 : (Number.isFinite(second.u) ? second.u : u0 + 0.25);
  const du = u1 - u0 || 0.25;
  const stepW = (second.x - first.x) / du;
  const sagCoef = (u) => 4 * u * (1 - u);
  const c0 = sagCoef(u0);
  const c1 = sagCoef(u1);
  const sag = Math.abs(c0 - c1) > 1e-9 ? (first.y - second.y) / (c0 - c1) : 0;
  const y0 = first.y - 1 - c0 * sag;
  const offsetX = first.x - (swagOf(first) * stepW + u0 * stepW);
  return { swags, stepW, sag, y0, inset: 0, offsetX, bulbs: run };
}

function drawBulbGarlands(ctx, bulbs, palette, t, bulbScale) {
  for (const run of garlandRuns(bulbs)) {
    drawGarland(ctx, specForBulbRun(run), palette, t, bulbScale);
  }
}

function drawGarland(ctx, spec, palette, t, bulbScale = 1) {
  const colors = palette.colors;
  const ox = spec.offsetX || 0;
  ctx.save();
  ctx.strokeStyle = "rgba(23, 61, 36, 0.92)";
  ctx.lineWidth = 1.45;
  ctx.lineCap = "round";
  for (let s = 0; s < spec.swags; s++) {
    const x0 = ox + spec.inset + s * spec.stepW;
    const x1 = x0 + spec.stepW;
    const y0 = spec.y0;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo((x0 + x1) / 2, y0 + spec.sag * 2, x1, y0);
    ctx.stroke();
  }
  spec.bulbs.forEach((bulb, index) => {
    const tw = twinkleState(t, index, 0.45, bulb.boost || 0);
    const age = bulb.swingStart != null ? t - bulb.swingStart : 1;
    const angle = age >= 0 && age < 0.5 ? pendulumAngle(age) : 0;
    drawBulb(ctx, bulb.x, bulb.y, colors[index % colors.length], tw.alpha, tw.scale * bulbScale, angle);
  });
  ctx.restore();
}

function drawBulb(ctx, x, y, color, alpha, scale, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.globalCompositeOperation = "lighter";
  const glow = ctx.createRadialGradient(0, 2, 0, 0, 2, 14);
  glow.addColorStop(0, rgba(color, 0.95 * alpha));
  glow.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 3, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = "#C7A857";
  ctx.fillRect(-1.4, -7.2, 2.8, 2.4);
  ctx.fillStyle = mixWhite(color, 0.28);
  ctx.beginPath();
  ctx.ellipse(0, -1.2, 2.4, 3.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.beginPath();
  ctx.arc(-0.7, -2.1, 0.95, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawGiftBox(ctx, x, y, variant, scale = 1) {
  const size = GIFT_SIZES[variant % GIFT_SIZES.length];
  const color = GIFT_COLORS[variant % GIFT_COLORS.length];
  const w = size[0] * scale;
  const h = size[1] * scale;
  ctx.save();
  ctx.translate(x, y);
  roundRect(ctx, -w / 2, -h, w, h, 2);
  ctx.fillStyle = color.wrap;
  ctx.fill();
  ctx.fillStyle = color.ribbon;
  ctx.fillRect(-1.3 * scale, -h, 2.6 * scale, h);
  ctx.fillRect(-w / 2, -h * 0.62, w, 2.4 * scale);
  ctx.beginPath();
  ctx.ellipse(0, -h - 1, 4 * scale, 2.2 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawTree(ctx, x, y, scale, hung, showAurora) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  if (showAurora) {
    ctx.save();
    ctx.strokeStyle = "rgba(92, 245, 199, 0.78)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, -52, 62, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "rgba(92, 245, 199, 0.28)";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, -52, 74, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#FFD56A";
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * 68, -52 + Math.sin(a) * 68, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  drawGiftBox(ctx, -16, 0, 0, 0.7);
  drawGiftBox(ctx, 16, 0, 1, 0.68);
  ctx.fillStyle = "#704021";
  roundRect(ctx, -5.5, -16, 11, 16, 2);
  ctx.fill();
  drawBough(ctx, -14, 32, 42, "#145C33");
  drawBough(ctx, -38, 24, 36, "#1A7040");
  drawBough(ctx, -58, 16, 34, "#21854A");
  const lights = ["#FF3D38", "#FFC747", "#3DD666", "#FFE6AD", "#FF4D85", "#57B3FF"];
  const lightReach = [18, 14, 7];
  lights.forEach((color, i) => {
    const row = i % 3;
    const py = -28 - row * 16;
    const px = Math.max(-lightReach[row], Math.min(lightReach[row], (i - 2.5) * 7));
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = rgba(color, 0.45);
    ctx.beginPath();
    ctx.arc(px, py, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, 2.3, 0, Math.PI * 2);
    ctx.fill();
  });
  for (let i = 0; i < Math.min(9, hung); i++) {
    const slot = GIFT_SLOTS[i];
    drawGiftBox(ctx, slot[0], -slot[1], i, 0.42);
  }
  drawStar(ctx, 0, -94, 7.2);
  ctx.restore();
}

function drawBough(ctx, baseY, halfW, height, color) {
  const tipY = baseY - height;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, tipY);
  ctx.quadraticCurveTo(-halfW * 0.84, tipY + height * 0.58, -halfW, baseY);
  ctx.lineTo(halfW, baseY);
  ctx.quadraticCurveTo(halfW * 0.84, tipY + height * 0.58, 0, tipY);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(245, 245, 245, 0.78)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-halfW * 0.62, baseY - height * 0.28);
  ctx.quadraticCurveTo(-halfW * 0.22, tipY + height * 0.22, halfW * 0.04, tipY + 3);
  ctx.stroke();
}

function drawStar(ctx, x, y, outer) {
  const inner = outer * (3.2 / 7.2);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1.08, 1.08);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + i * Math.PI / 5;
    const px = Math.cos(a) * radius;
    const py = Math.sin(a) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = "#FFD638";
  ctx.shadowColor = "rgba(255, 214, 56, 0.8)";
  ctx.shadowBlur = 8;
  ctx.fill();
  ctx.restore();
}

function drawSnowman(ctx, x, baseY, radii) {
  const [rb, rm, rh] = radii;
  const yb = baseY - rb;
  const ym = yb - rb * 0.18 - rm;
  const yh = ym - rm * 0.18 - rh;
  ctx.save();
  ctx.fillStyle = "rgba(8, 16, 36, 0.25)";
  ctx.beginPath();
  ctx.ellipse(x, baseY + 2, rb * 0.85, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#6B4729";
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x - rm * 0.8, ym);
  ctx.lineTo(x - rm - 16, ym - 10);
  ctx.moveTo(x + rm * 0.8, ym);
  ctx.lineTo(x + rm + 16, ym - 6);
  ctx.stroke();
  drawBall(ctx, x, yb, rb);
  drawBall(ctx, x, ym, rm);
  drawBall(ctx, x, yh, rh);
  ctx.fillStyle = "#141414";
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(x, ym + (i - 1) * rm * 0.28, Math.max(1.3, rm * 0.08), 0, Math.PI * 2);
    ctx.fill();
  }
  const neckY = yh + rh * 0.88;
  ctx.save();
  ctx.translate(x, neckY);
  roundRect(ctx, -rh * 0.92, -rh * 0.18, rh * 1.84, rh * 0.36, rh * 0.18);
  ctx.fillStyle = "#D1292E";
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(rh * 0.9, 0);
  ctx.quadraticCurveTo(rh * 1.5, rh * 0.9, rh * 0.7, rh * 1.35);
  ctx.quadraticCurveTo(rh * 1.15, rh * 0.4, rh * 0.55, 0);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = "#141414";
  ctx.beginPath();
  ctx.arc(x - rh * 0.3, yh - rh * 0.12, Math.max(1.2, rh * 0.09), 0, Math.PI * 2);
  ctx.arc(x + rh * 0.3, yh - rh * 0.12, Math.max(1.2, rh * 0.09), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#F58521";
  ctx.beginPath();
  ctx.moveTo(x + rh * 0.15, yh);
  ctx.lineTo(x + rh * 0.95, yh + rh * 0.08);
  ctx.lineTo(x + rh * 0.12, yh + rh * 0.22);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#141414";
  for (let i = 0; i < 5; i++) {
    const a = 0.35 + i * 0.22;
    ctx.beginPath();
    ctx.arc(x + Math.cos(a) * rh * 0.28 - rh * 0.02, yh + rh * 0.28 + Math.sin(a) * rh * 0.12, 0.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#242424";
  roundRect(ctx, x - rh * 0.72, yh - rh * 1.55, rh * 1.44, rh * 0.78, 2);
  ctx.fill();
  ctx.fillRect(x - rh * 1.05, yh - rh * 0.82, rh * 2.1, rh * 0.2);
  ctx.fillStyle = "#D1292E";
  ctx.fillRect(x - rh * 0.72, yh - rh * 1.05, rh * 1.44, rh * 0.16);
  ctx.restore();
}

function drawLooseBalls(ctx, balls) {
  const groups = new Map();
  for (const ball of balls || []) {
    if (!ball.snowmanId) {
      drawBall(ctx, ball.x, ball.y, ball.r);
      continue;
    }
    if (!groups.has(ball.snowmanId)) groups.set(ball.snowmanId, []);
    groups.get(ball.snowmanId).push(ball);
  }
  for (const parts of groups.values()) {
    const ordered = [...parts].sort((a, b) => b.y - a.y);
    if (ordered.length < 3) {
      ordered.forEach((part) => drawBall(ctx, part.x, part.y, part.r));
      continue;
    }
    const base = ordered[0];
    drawSnowman(ctx, base.x, base.y + base.r, ordered.slice(0, 3).map((part) => part.r));
  }
}

function drawBall(ctx, x, y, r) {
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  g.addColorStop(0, "#FFFFFF");
  g.addColorStop(0.7, "#FFFBF4");
  g.addColorStop(1, "#E7EEF8");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function drawWheel(ctx, x, y, radius) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#2A241C";
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#C9B59A";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-radius + 1, 0);
  ctx.lineTo(radius - 1, 0);
  ctx.moveTo(0, -radius + 1);
  ctx.lineTo(0, radius - 1);
  ctx.stroke();
  ctx.fillStyle = "#8d8376";
  ctx.beginPath();
  ctx.arc(0, 0, 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPlow(ctx, styleIndex, x, y, scale) {
  const style = PLOW_STYLES[styleIndex] || PLOW_STYLES[0];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = "rgba(8, 14, 28, 0.28)";
  ctx.beginPath();
  ctx.ellipse(0, 4, 48, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = style.blade;
  ctx.beginPath();
  ctx.moveTo(-54, -2);
  ctx.lineTo(-30, -28);
  ctx.lineTo(-16, -6);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = style.bladeEdge;
  ctx.lineWidth = 2;
  ctx.stroke();
  roundRect(ctx, -24, -32, 62, 26, 5);
  ctx.fillStyle = style.bodyMain;
  ctx.fill();
  ctx.fillStyle = style.bodyTrim;
  ctx.fillRect(-22, -18, 58, 4.5);
  roundRect(ctx, 10, -40, 26, 16, 3);
  ctx.fillStyle = style.bedAccent;
  ctx.fill();
  roundRect(ctx, -6, -44, 20, 14, 3);
  ctx.fillStyle = style.glass;
  ctx.fill();
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = rgba(style.beacon, 0.85);
  ctx.beginPath();
  ctx.arc(4, -48, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = style.beacon;
  ctx.beginPath();
  ctx.arc(4, -48, 3.1, 0, Math.PI * 2);
  ctx.fill();
  if (styleIndex === 3) {
    ctx.fillStyle = style.bodyTrim;
    roundRect(ctx, -22, -4, 22, 4, 2);
    ctx.fill();
    roundRect(ctx, 12, -4, 24, 4, 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(-8 + i * 8, -30);
      ctx.lineTo(2 + i * 8, -10);
      ctx.stroke();
    }
    ctx.fillStyle = "#FFFFFF";
    [[-2, -24], [16, -16], [28, -28]].forEach(([sx, sy]) => {
      ctx.beginPath();
      ctx.arc(sx, sy, 1.5, 0, Math.PI * 2);
      ctx.fill();
    });
  } else {
    drawWheel(ctx, -8, -2, 7);
    drawWheel(ctx, 24, -2, 7);
  }
  if (styleIndex === 0) {
    ctx.save();
    ctx.beginPath();
    roundRect(ctx, -22, -30, 30, 18, 4);
    ctx.clip();
    ctx.fillStyle = "#2C313C";
    for (let i = -2; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(-20 + i * 8, -30);
      ctx.lineTo(-8 + i * 8, -30);
      ctx.lineTo(-16 + i * 8, -12);
      ctx.lineTo(-28 + i * 8, -12);
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = "#FFFBF4";
    ctx.beginPath();
    ctx.ellipse(24, -42, 10, 5, 0, Math.PI, 0);
    ctx.fill();
  } else if (styleIndex === 1) {
    drawGiftBox(ctx, 18, -40, 0, 0.45);
    drawGiftBox(ctx, 30, -40, 2, 0.4);
    ctx.strokeStyle = style.bodyTrim;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(-12, -24, 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#1E6B3A";
    ctx.beginPath();
    ctx.arc(-12, -24, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#D1292E";
    ctx.beginPath();
    ctx.arc(-12, -24, 1.1, 0, Math.PI * 2);
    ctx.fill();
  } else if (styleIndex === 2) {
    ctx.strokeStyle = "#FCF7F0";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-22, -28);
    for (let x0 = -22; x0 <= 8; x0 += 6) {
      ctx.quadraticCurveTo(x0 + 1.5, -32, x0 + 3, -28);
      ctx.quadraticCurveTo(x0 + 4.5, -24, x0 + 6, -28);
    }
    ctx.stroke();
    ctx.strokeStyle = "#E03847";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(6, -30);
    ctx.lineTo(16, -12);
    ctx.stroke();
    ["#E63847", "#3FA36A", "#F2D15A"].forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(-14 + i * 8, -14, 2.3, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.fillStyle = "#FFFBF4";
    ctx.beginPath();
    ctx.ellipse(24, -42, 9, 4.5, 0, Math.PI, 0);
    ctx.fill();
  }
  ctx.fillStyle = "rgba(255,251,244,0.9)";
  ctx.beginPath();
  ctx.moveTo(-46, -8);
  ctx.quadraticCurveTo(-36, -18, -22, -6);
  ctx.quadraticCurveTo(-34, -4, -46, -8);
  ctx.fill();
  ctx.restore();
}

function drawReindeer(ctx, x, y, coat, rudolph, phase) {
  ctx.save();
  ctx.translate(x, y);
  const leg = (lx, angle) => {
    ctx.save();
    ctx.translate(lx, 4);
    ctx.rotate(angle);
    ctx.fillStyle = "#4A3424";
    ctx.fillRect(-1.4, 0, 2.8, 13);
    ctx.restore();
  };
  leg(-7, 0.72 * Math.sin(phase));
  leg(-2, -0.72 * Math.sin(phase));
  leg(6, -0.72 * Math.sin(phase + 0.4));
  leg(11, 0.72 * Math.sin(phase + 0.4));
  ctx.fillStyle = coat;
  ctx.beginPath();
  ctx.ellipse(2, 0, 16, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(16, -8, 6, 5, 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#E8D2AE";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(18, -12);
  ctx.lineTo(14, -20);
  ctx.lineTo(20, -18);
  ctx.moveTo(16, -19);
  ctx.lineTo(22, -22);
  ctx.moveTo(20, -12);
  ctx.lineTo(24, -20);
  ctx.stroke();
  ctx.fillStyle = rudolph ? "#E01F24" : "#3A2A22";
  if (rudolph) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = "rgba(255, 64, 64, 0.85)";
    ctx.beginPath();
    ctx.arc(22, -8, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = "#E01F24";
  }
  ctx.beginPath();
  ctx.arc(22, -8, rudolph ? 2.3 : 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSleighTeam(ctx, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.strokeStyle = "#F5BD38";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(-70, -6);
  ctx.quadraticCurveTo(-20, -18, 28, -10);
  ctx.stroke();
  const coats = ["#8B5A34", "#6E4428", "#A56B45", "#7A5134"];
  coats.forEach((coat, i) => drawReindeer(ctx, -78 + i * 31, 0, coat, i === 3, i * 0.9 + 1.2));
  ctx.fillStyle = "#A8141A";
  roundRect(ctx, -132, -8, 58, 18, 4);
  ctx.fill();
  ctx.fillStyle = "#E01F24";
  roundRect(ctx, -128, -20, 50, 16, 5);
  ctx.fill();
  ctx.strokeStyle = "#F5BD38";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-128, 10);
  ctx.quadraticCurveTo(-100, 16, -74, 8);
  ctx.moveTo(-120, 10);
  ctx.quadraticCurveTo(-96, 18, -78, 9);
  ctx.stroke();
  drawGiftBox(ctx, -112, -20, 0, 0.55);
  drawGiftBox(ctx, -96, -20, 3, 0.5);
  ctx.fillStyle = "#C9854A";
  ctx.beginPath();
  ctx.ellipse(-104, -28, 10, 7, 0, Math.PI, 0);
  ctx.fill();
  drawSanta(ctx, -108, -24);
  ctx.restore();
}

function drawSanta(ctx, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#E01F24";
  roundRect(ctx, -8, -16, 16, 18, 4);
  ctx.fill();
  ctx.fillStyle = "#F4F0EA";
  ctx.fillRect(-8, -2, 16, 4);
  ctx.fillStyle = "#1A1A1A";
  ctx.fillRect(-8, 0, 16, 3);
  ctx.fillStyle = "#F5BD38";
  ctx.fillRect(-2, -1, 4, 4);
  ctx.fillStyle = "#F6E7D4";
  ctx.beginPath();
  ctx.arc(0, -18, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#F4F7FB";
  ctx.beginPath();
  ctx.ellipse(0, -14, 5, 3.5, 0, 0, Math.PI);
  ctx.fill();
  ctx.fillStyle = "#E01F24";
  ctx.beginPath();
  ctx.moveTo(-6, -20);
  ctx.lineTo(7, -20);
  ctx.lineTo(2, -30);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#F4F7FB";
  ctx.beginPath();
  ctx.arc(2, -29, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#E01F24";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(6, -8);
  ctx.lineTo(12, -16);
  ctx.stroke();
  ctx.restore();
}

function drawTag(ctx, x, y, text) {
  ctx.save();
  ctx.font = "600 12px -apple-system, BlinkMacSystemFont, PingFang SC, sans-serif";
  const width = ctx.measureText(text).width + 14;
  roundRect(ctx, x - width / 2, y, width, 18, 9);
  ctx.fillStyle = "rgba(252, 249, 243, 0.94)";
  ctx.fill();
  ctx.fillStyle = "#5C3B24";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y + 10);
  ctx.restore();
}

function makeRidge(width, maxH, seed) {
  const real = new Pile(width, maxH);
  const rng = mulberry32(seed);
  for (let i = 0; i < real.n; i++) {
    const edge = Math.min(i, real.n - 1 - i) / Math.max(1, real.n * 0.5);
    const wave = 0.8 + 0.2 * Math.sin(i * 0.22 + seed);
    real.h[i] = Math.min(real.caps[i], maxH * Math.min(1, edge * 1.45) * wave * (0.94 + rng() * 0.08));
  }
  for (let n = 0; n < 3; n++) real.relax();
  return real;
}

export function renderShowcase(ctx, viewW, viewH) {
  const w = 1360;
  const h = 900;
  ctx.save();
  ctx.scale(viewW / w, viewH / h);
  drawNight(ctx, w, h);
  const t = 2.35;
  const env = {
    t,
    screenW: w,
    screenH: h,
    windBias: 0.15,
    fallSpeed: 1.8,
    gustScale: 1.1,
    flakeSizeScale: 1,
  };
  const rng = mulberry32(20261212);
  const flakes = [];
  for (let i = 0; i < 170; i++) flakes.push(spawnFlake(rng, w, h));
  const drawLayer = (layer) => {
    for (const flake of flakes) {
      if (flake.layer === layer) drawFlake(ctx, flake, env);
    }
  };
  drawLayer(0);

  drawWindow(ctx, 188, 236, 500, 250);
  drawWindow(ctx, 790, 176, 340, 190);
  const winPile = makeRidge(484, 34, 3);
  const winPileB = makeRidge(324, 28, 8);
  const dockPile = makeRidge(544, 30, 5);
  const groundPile = makeRidge(w, 26, 2);

  drawLayer(1);
  const pileOpts = { shadeOffset: 8, rimWidth: 4.6, solidRim: true };
  drawPile(ctx, 196, 236, winPile, pileOpts);
  drawPile(ctx, 798, 176, winPileB, pileOpts);
  drawPile(ctx, 0, h - 22, groundPile, pileOpts);
  drawDock(ctx, 230, 748, 560, 62);
  drawPile(ctx, 238, 748, dockPile, pileOpts);

  const top = planGarland({ width: w + 20, sag: 20, swagTargetW: 150, y0: 16, inset: 8 });
  top.bulbs.forEach((bulb, index) => {
    if (index % 9 === 4) {
      bulb.boost = 0.8;
      bulb.swingStart = t - 0.12;
    }
  });
  const winGarland = planGarland({ width: 500, sag: 12, swagTargetW: 112, y0: 236, inset: 16 });
  winGarland.offsetX = 188;
  winGarland.bulbs.forEach((bulb) => {
    bulb.x += 188;
  });
  drawGarland(ctx, winGarland, GARLAND_PALETTES[2], t, 1.15);

  drawTree(ctx, 292, 744, 1.22, 9, true);
  drawSnowman(ctx, 548, 744, [28, 20, 14]);

  drawSleighTeam(ctx, 470, 132, 0.92);
  [[620, 168, 0], [690, 210, 1], [560, 196, 2], [740, 164, 3]].forEach(([x, y, variant], index) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.4 + index * 0.35);
    drawGiftBox(ctx, 0, 0, variant, 0.85);
    ctx.restore();
  });

  drawGarland(ctx, top, GARLAND_PALETTES[0], t, 1.45);
  drawLayer(2);
  drawPile(ctx, 196, 236, winPile, pileOpts);
  [0, 1, 2, 3].forEach((style, index) => {
    const px = 900 + index * 110;
    const py = h - 46;
    drawPlow(ctx, style, px, py, 1);
    drawBladeFall(ctx, px, py);
  });
  ["工程黄", "圣诞红", "姜饼", "冰晶"].forEach((label, index) => {
    drawTag(ctx, 900 + index * 110, 784, label);
  });
  [[250, 200], [420, 198], [610, 202], [360, 712], [640, 710]].forEach(([x, y]) => {
    const state = glintState(0.16);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = `rgba(255, 204, 107, ${state.alpha})`;
    ctx.beginPath();
    ctx.arc(x, y, 7 * state.scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
  ctx.restore();
}

function paintPage(canvas) {
  const root = document.documentElement;
  root.style.margin = "0";
  root.style.height = "100%";
  root.style.background = "transparent";
  document.body.style.margin = "0";
  document.body.style.height = "100%";
  document.body.style.overflow = "hidden";
  document.body.style.background = "transparent";
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
}

function fit(canvas) {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h, dpr };
}

function readSnowStream(message) {
  if (typeof message === "string") {
    try {
      message = JSON.parse(message);
    } catch {
      return null;
    }
  }
  if (!message || typeof message !== "object") return null;
  return message;
}

function bootLive(canvas) {
  const engine = new SnowEngine({ enabled: true, autoClear: false });
  const audio = createSnowAudio();
  let last = performance.now();
  let acc = 0;

  const applyConfig = (cfg) => {
    if (!cfg) return;
    engine.setConfig(cfg);
    audio.setEnabled(!!cfg.audioEnabled);
    audio.setVolume(cfg.audioVolume ?? 0.45);
  };

  const onSnowStream = (message) => {
    const event = readSnowStream(message);
    if (!event) return;
    const payload = event.payload;
    if (event.type === "configChanged") {
      applyConfig(payload);
      return;
    }
    if (event.type === "envChanged") {
      engine.setEnvironment(payload || {});
      return;
    }
    if (event.type === "surfaces") {
      engine.syncSurfaces(payload || {});
      return;
    }
    if (event.type === "pointer") {
      if (!payload || payload.inside === false) return;
      engine.pointerMove(payload.x, payload.y);
      return;
    }
    if (event.type === "action") {
      const action = payload?.action;
      const ok = engine.trigger(action);
      if (!ok || !audio.audioEnabled) return;
      if (action === "reindeer_now") audio.playSantaArrival();
      else if (action === "build_snowman" || action === "shake_trees") audio.playChime();
      else audio.playSnowCrunch();
    }
  };

  const core = window.__TAURI__?.core;
  if (core && typeof core.invoke === "function" && typeof core.Channel === "function") {
    const { Channel, invoke } = core;
    const channel = new Channel();
    let gotConfig = false;
    let gotEnv = false;
    channel.onmessage = (message) => {
      const event = readSnowStream(message);
      if (event?.type === "configChanged") gotConfig = true;
      if (event?.type === "envChanged") gotEnv = true;
      onSnowStream(message);
    };
    invoke("subscribe_snow_stream", { channel }).catch(() => {});
    invoke("get_snow_config").then((cfg) => {
      if (gotConfig) return;
      applyConfig(cfg);
    }).catch(() => {});
    invoke("get_snow_environment").then((env) => {
      if (!env) return;
      engine.resize(env.screenW || window.innerWidth, env.screenH || window.innerHeight);
      if (!gotEnv) engine.setEnvironment(env);
    }).catch(() => {});
  } else {
    engine.resize(window.innerWidth, window.innerHeight);
    engine.syncSurfaces({
      tsMs: 1,
      screenW: window.innerWidth,
      screenH: window.innerHeight,
      workAreaTop: 28,
      dock: { x: 280, y: window.innerHeight - 78, w: 640, h: 64, edge: "bottom" },
      windows: [{ id: 1, x: 160, y: 120, w: 520, h: 300 }],
    });
    for (let i = 0; i < engine.ground.pile.n; i += 2) engine.ground.pile.add(i, 4);
  }

  const frame = (now) => {
    const { ctx, w, h } = fit(canvas);
    const elapsed = now - last;
    last = now;
    if (engine.renderingPaused) {
      ctx.clearRect(0, 0, w, h);
      requestAnimationFrame(frame);
      return;
    }
    const budget = engine.effectiveSaveBattery ? 1000 / 30 : 1000 / 60;
    acc += elapsed;
    if (acc >= budget) {
      engine.resize(w, h);
      engine.step(Math.min(0.05, acc / 1000));
      acc = 0;
      ctx.clearRect(0, 0, w, h);
      drawNightBand(ctx, w, h);
      const env = {
        t: engine.t,
        screenW: w,
        screenH: h,
        windBias: engine.config.windBias,
        fallSpeed: 1,
        gustScale: 1,
        flakeSizeScale: engine.config.flakeSizeScale,
      };
      const drawFlakes = (layer) => {
        for (const flake of engine.flakes) {
          if (flake.layer === layer) drawFlake(ctx, flake, env);
        }
      };
      drawFlakes(0);
      for (const surf of [engine.ground, engine.dock, ...engine.windows]) {
        if (!surf?.pile) continue;
        drawPile(ctx, surf.x + (surf.inset || 0), surf.topY, surf.pile);
      }
      drawFlakes(1);
      if (engine.bulbs.length) {
        const palette = GARLAND_PALETTES[engine.config.garlandPreset] || GARLAND_PALETTES[0];
        drawBulbGarlands(ctx, engine.bulbs, palette, engine.t, 1);
      }
      for (const tree of engine.trees) drawTree(ctx, tree.x, tree.y, tree.scale, tree.gifts.length, !!engine.aurora);
      for (const plow of engine.plows) drawPlow(ctx, plow.style, plow.x, plow.y, plow.scale || 1);
      if (engine.flight) drawSleighTeam(ctx, engine.flight.x, engine.flight.y + (engine.flight.bob || 0), engine.flight.withSanta ? 0.76 : 0.62);
      for (const gift of engine.gifts) drawGiftBox(ctx, gift.x, gift.y, gift.variant || 0, 0.8);
      drawFlakes(2);
      for (const clump of engine.clumps) drawSoftFlake(ctx, clump.x, clump.y, Math.max(1.4, clump.size || 2), 0.9);
      drawLooseBalls(ctx, engine.balls);
      for (const glint of engine.glints) {
        const state = glintState(glint.age);
        if (!state) continue;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = `rgba(255, 204, 107, ${state.alpha})`;
        ctx.beginPath();
        ctx.arc(glint.x, glint.y, 6 * state.scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

const canvas = typeof document !== "undefined" ? document.getElementById("snow-canvas") : null;
if (canvas) {
  paintPage(canvas);
  const showcase = new URLSearchParams(location.search).get("showcase") === "1";
  if (showcase) {
    const draw = () => {
      const { ctx, w, h } = fit(canvas);
      renderShowcase(ctx, w, h);
      window.__SNOWTALE_READY = true;
    };
    draw();
    window.addEventListener("resize", draw);
  } else {
    bootLive(canvas);
  }
}
