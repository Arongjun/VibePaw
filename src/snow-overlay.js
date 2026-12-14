// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 冬日飘雪覆盖层渲染器（基于 SnowTale）。
 * - 画布 backing store 只在 (w, h, dpr) 真实变化时重分配，跳过帧绝不清屏；
 * - 启动时一次性预烘焙离屏 SpriteAtlas，热循环只用 drawImage + 缓存 Path2D；
 * - 窗口积雪 / 彩灯 / 雪球 / 树 / 礼盒 / 铲雪车全部按 zOrder 做前窗裁剪。
 */

import {
  COL_W,
  GARLAND_PALETTES,
  GIFT_COLORS,
  GIFT_SIZES,
  GIFT_SLOTS,
  PLOW_STYLES,
  SnowEngine,
  auroraState,
  beaconPulse,
  clamp,
  engineShake,
  flightFacing,
  glintState,
  legSwing,
  mulberry32,
  pendulumAngle,
  plowWaveHeight,
  popScale,
  snowmanCenters,
  twinkleState,
  PLOW_TIP_DURATION,
} from "./snow-engine.js";
import { createSnowAudio } from "./snow-audio.js";
import { CursorTrailLayer } from "./cursor-trail.js";

export const SPRITE_SIZES = Object.freeze({
  softFlake: 64,
  crystalFlake: 96,
  clump: 32,
  snowballBody: 128,
  snowballSpecks: 128,
  bulbGlow: 48,
  glintGlow: 48,
  santaGlow: 240,
  gift: 40,
  heart: 24,
});

// Small bulbs sit on the three arcs of gold thread on the fir.
const TREE_LIGHTS = [
  [-7, -69], [1, -65], [9, -67], [-13, -49], [-4, -45], [8, -45], [16, -49],
  [-22, -27], [-10, -23], [2, -22], [13, -24], [23, -28],
];
const COATS = Object.freeze(["#8B5A34", "#6E4428", "#A56B45", "#7A5134"]);

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(hex, alpha) {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function mixWhite(hex, t) {
  const [r, g, b] = hexRgb(hex);
  const mix = (c) => Math.round(c + (255 - c) * t);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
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

function starPath(ctx, outer, inner) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const px = Math.cos(a) * radius;
    const py = Math.sin(a) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function heartPath(ctx, s) {
  ctx.beginPath();
  ctx.moveTo(0, s * 0.35);
  ctx.bezierCurveTo(-s * 0.9, -s * 0.25, -s * 0.45, -s * 0.95, 0, -s * 0.45);
  ctx.bezierCurveTo(s * 0.45, -s * 0.95, s * 0.9, -s * 0.25, 0, s * 0.35);
  ctx.closePath();
}

export function domCanvasFactory(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Off-screen sprite atlas, baked once at start-up (and again only if the backing scale grows).
 * Every radial gradient in the renderer lives here; the frame loop never creates one.
 */
export class SpriteAtlas {
  constructor({ makeCanvas = domCanvasFactory, scale = 2 } = {}) {
    this.makeCanvas = makeCanvas;
    this.scale = Math.max(1, scale);
    this.glows = new Map();
    this.bulbBodies = new Map();
    this.baked = false;
  }

  _canvas(logical, logicalH = logical) {
    const c = this.makeCanvas(Math.ceil(logical * this.scale), Math.ceil(logicalH * this.scale));
    const g = c.getContext("2d");
    g.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    return [c, g];
  }

  bake() {
    this.softFlake = this._bakeRadial(SPRITE_SIZES.softFlake, [
      [0, "rgba(255, 255, 255, 0.88)"], [0.3, "rgba(232, 246, 255, 0.58)"],
      [0.62, "rgba(205, 232, 255, 0.21)"], [1, "rgba(168, 195, 225, 0)"],
    ]);
    this.powderFlake = this._bakeRadial(SPRITE_SIZES.softFlake, [
      [0, "#FFFFFF"], [0.26, "rgba(247, 253, 255, 0.98)"],
      [0.42, "rgba(233, 246, 255, 0.7)"], [0.56, "rgba(140, 171, 205, 0.14)"],
      [1, "rgba(123, 152, 185, 0)"],
    ]);
    this.crystalFlake = this._bakeCrystal();
    this.clump = this._bakeClump();
    this.snowballBody = this._bakeBallBody();
    this.snowballSpecks = this._bakeSpecks();
    this.glintGlow = this._bakeRadial(SPRITE_SIZES.glintGlow, [[0, "rgba(255, 236, 170, 1)"], [0.22, "rgba(255, 204, 107, 0.78)"], [0.55, "rgba(255, 204, 107, 0.2)"], [1, "rgba(255, 204, 107, 0)"]]);
    this.iceGlow = this._bakeRadial(SPRITE_SIZES.glintGlow, [[0, "rgba(240, 250, 255, 1)"], [0.25, "rgba(170, 225, 255, 0.7)"], [0.6, "rgba(120, 200, 255, 0.18)"], [1, "rgba(120, 200, 255, 0)"]]);
    this.santaGlow = this._bakeSantaGlow();
    this.heart = this._bakeHeart();
    this.star = this._bakeStar();
    this.gifts = [0, 1, 2, 3].map((v) => this._bakeGift(v));
    this.sprig = this._bakeSprig();
    this.pendant = this._bakePendant();
    this.fir = this._bakeFir();
    const colors = new Set();
    for (const p of GARLAND_PALETTES) for (const c of p.colors) {
      colors.add(c);
      this.bulb(c);
    }
    for (const s of PLOW_STYLES) colors.add(s.beacon);
    colors.add("#FF4040");
    for (const c of colors) this.glow(c);
    this.baked = true;
    return this;
  }

  _bakeRadial(size, stops) {
    const [c, g] = this._canvas(size);
    const r = size / 2;
    const grad = g.createRadialGradient(r, r, 0, r, r, r);
    for (const [at, color] of stops) grad.addColorStop(at, color);
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  bulb(color) {
    let sprite = this.bulbBodies.get(color);
    if (!sprite) {
      const [c, g] = this._canvas(12);
      g.translate(6, 0.5);
      // Brass cap and a faceted, warm glass body; paint once instead of rebuilding paths each frame.
      const brass = g.createLinearGradient(-1.6, 0, 1.6, 0);
      brass.addColorStop(0, "#81502F");
      brass.addColorStop(0.46, "#E8BA67");
      brass.addColorStop(1, "#8C5736");
      g.fillStyle = brass;
      g.fillRect(-1.55, 0.5, 3.1, 2.5);
      const glass = g.createLinearGradient(-2.1, 4, 2.6, 8.2);
      glass.addColorStop(0, mixWhite(color, 0.78));
      glass.addColorStop(0.42, mixWhite(color, 0.24));
      glass.addColorStop(1, mixWhite(color, 0.06));
      g.beginPath();
      g.ellipse(0, 5.5, 2.4, 3.4, 0, 0, Math.PI * 2);
      g.fillStyle = glass;
      g.fill();
      g.strokeStyle = "rgba(76, 36, 10, 0.28)";
      g.lineWidth = 0.35;
      g.stroke();
      g.fillStyle = "rgba(255, 250, 230, 0.90)";
      g.beginPath();
      g.ellipse(-0.75, 4.85, 0.67, 1.45, -0.14, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "rgba(255, 214, 139, 0.82)";
      g.beginPath();
      g.ellipse(0.65, 7.45, 0.72, 0.60, 0.3, 0, Math.PI * 2);
      g.fill();
      sprite = c;
      this.bulbBodies.set(color, sprite);
    }
    return sprite;
  }

  _bakeCrystal() {
    const s = SPRITE_SIZES.crystalFlake;
    const [c, g] = this._canvas(s);
    const r = s / 2;
    g.translate(r, r);
    const core = g.createRadialGradient(0, 0, 0, 0, 0, s * 0.34);
    core.addColorStop(0, "rgba(232, 248, 255, 0.66)");
    core.addColorStop(0.48, "rgba(179, 219, 255, 0.20)");
    core.addColorStop(1, "rgba(225, 244, 255, 0)");
    g.fillStyle = core;
    g.beginPath();
    g.arc(0, 0, s * 0.34, 0, Math.PI * 2);
    g.fill();
    g.lineCap = "round";
    const arms = (color, widen) => {
      g.strokeStyle = color;
      for (let arm = 0; arm < 6; arm++) {
        g.save();
        g.rotate((arm * Math.PI) / 3);
        g.lineWidth = 5.2 + widen;
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(s * 0.45, 0);
        g.stroke();
        // The dominant fork stays bold at desktop size; a shorter outer fork gives the crystal a cut-glass edge.
        g.lineWidth = 4.0 + widen;
        g.beginPath();
        g.moveTo(s * 0.31, -s * 0.12);
        g.lineTo(s * 0.17, 0);
        g.lineTo(s * 0.31, s * 0.12);
        g.stroke();
        g.lineWidth = 2.9 + widen;
        g.beginPath();
        g.moveTo(s * 0.43, -s * 0.069);
        g.lineTo(s * 0.35, 0);
        g.lineTo(s * 0.43, s * 0.069);
        g.stroke();
        g.restore();
      }
    };
    arms("rgba(93, 151, 212, 0.48)", 1.8);
    arms("#F7FCFF", 0);
    g.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      const x = 6.5 * Math.cos(a), y = 6.5 * Math.sin(a);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.fillStyle = "#CDEAFF";
    g.fill();
    g.fillStyle = "#FFFFFF";
    g.beginPath();
    g.arc(-1.0, -1.3, 2.8, 0, Math.PI * 2);
    g.fill();
    return c;
  }

  _bakeClump() {
    const s = SPRITE_SIZES.clump;
    const [c, g] = this._canvas(s);
    const r = s / 2;
    const shade = g.createRadialGradient(r + 1.5, r + 2, 0, r + 1.5, r + 2, r * 0.9);
    shade.addColorStop(0, "rgba(120, 146, 210, 0.55)");
    shade.addColorStop(1, "rgba(120, 146, 210, 0)");
    g.fillStyle = shade;
    g.fillRect(0, 0, s, s);
    const body = g.createRadialGradient(r - 2, r - 2, 0, r, r, r * 0.62);
    body.addColorStop(0, "rgba(255, 255, 255, 1)");
    body.addColorStop(0.7, "rgba(250, 252, 255, 0.96)");
    body.addColorStop(1, "rgba(236, 242, 252, 0)");
    g.fillStyle = body;
    g.fillRect(0, 0, s, s);
    return c;
  }

  _bakeBallBody() {
    const s = SPRITE_SIZES.snowballBody;
    const [c, g] = this._canvas(s);
    const r = s / 2 - 1;
    g.beginPath();
    g.arc(s / 2, s / 2, r, 0, Math.PI * 2);
    g.clip();
    const grad = g.createRadialGradient(s * 0.38, s * 0.36, s * 0.04, s * 0.5, s * 0.5, r);
    grad.addColorStop(0, "#FFFFFF");
    grad.addColorStop(0.55, "#F0F5FF");
    grad.addColorStop(1, "#ADBFE0");
    g.fillStyle = grad;
    g.fillRect(0, 0, s, s);
    g.strokeStyle = "rgba(120, 140, 190, 0.45)";
    g.lineWidth = 2;
    g.beginPath();
    g.arc(s / 2, s / 2, r - 1, 0, Math.PI * 2);
    g.stroke();
    return c;
  }

  _bakeSpecks() {
    const s = SPRITE_SIZES.snowballSpecks;
    const [c, g] = this._canvas(s);
    g.beginPath();
    g.arc(s / 2, s / 2, s / 2 - 6, 0, Math.PI * 2);
    g.clip();
    const rng = mulberry32(0x5eed);
    for (let i = 0; i < 30; i++) {
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng()) * (s / 2 - 10);
      g.fillStyle = `rgba(168, 186, 222, ${(0.25 + rng() * 0.3).toFixed(3)})`;
      g.beginPath();
      g.arc(s / 2 + Math.cos(a) * d, s / 2 + Math.sin(a) * d, (3 + rng() * 5) / 2, 0, Math.PI * 2);
      g.fill();
    }
    return c;
  }

  _bakeSantaGlow() {
    const w = 240;
    const h = 92;
    const [c, g] = this._canvas(w, h);
    g.translate(w / 2, h / 2);
    g.scale(1, h / w);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, w / 2);
    grad.addColorStop(0, "rgba(255, 214, 130, 0.55)");
    grad.addColorStop(0.45, "rgba(255, 190, 100, 0.2)");
    grad.addColorStop(1, "rgba(255, 190, 100, 0)");
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, w / 2, 0, Math.PI * 2);
    g.fill();
    return c;
  }

  _bakeHeart() {
    const s = SPRITE_SIZES.heart;
    const [c, g] = this._canvas(s);
    g.translate(s / 2, s / 2 + 2);
    g.fillStyle = "#FF5E7A";
    heartPath(g, 10);
    g.fill();
    g.fillStyle = "rgba(255, 255, 255, 0.7)";
    g.beginPath();
    g.arc(-3.2, -4.2, 1.6, 0, Math.PI * 2);
    g.fill();
    return c;
  }

  _bakeStar() {
    const s = 24;
    const [c, g] = this._canvas(s);
    g.translate(s / 2, s / 2);
    const glow = g.createRadialGradient(0, 0, 0, 0, 0, s / 2);
    glow.addColorStop(0, "rgba(255, 246, 200, 0.9)");
    glow.addColorStop(1, "rgba(255, 214, 90, 0)");
    g.fillStyle = glow;
    g.fillRect(-s / 2, -s / 2, s, s);
    g.fillStyle = "#FFE48A";
    starPath(g, 6.4, 2.6);
    g.fill();
    return c;
  }

  _bakeSprig() {
    const [c, g] = this._canvas(50, 22);
    g.translate(25, 6);
    for (const side of [-1, 1]) {
      g.save();
      g.scale(side, 1);
      for (let i = 0; i < 4; i++) {
        g.fillStyle = ["#194537", "#24604B", "#347660", "#528A70"][i];
        const x = 23 - 4 * i;
        const y = 9 - 1.8 * i;
        g.beginPath();
        g.moveTo(0, 0);
        g.quadraticCurveTo(x * 0.65, y + 4, x, y);
        g.quadraticCurveTo(x * 0.55, y - 5, 0, 0);
        g.fill();
        g.beginPath();
        g.moveTo(x * 0.56, y * 0.57);
        g.lineTo(x + 1, y - 6);
        g.lineTo(x * 0.8, y * 0.96);
        g.fill();
      }
      g.restore();
    }
    for (const [x, y] of [[-3.2, 1], [3.2, 1], [0, 5.2]]) {
      g.fillStyle = "#AA253A";
      g.beginPath();
      g.arc(x, y, 3, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#FF8073";
      g.beginPath();
      g.arc(x - 0.7, y - 0.7, 1.3, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = "#FFFAED";
    g.beginPath();
    g.ellipse(-1, -1.6, 5.8, 1.6, -0.14, 0, Math.PI * 2);
    g.fill();
    return c;
  }

  _bakePendant() {
    const [c, g] = this._canvas(32);
    g.drawImage(this.glintGlow, 0, 0, 32, 32);
    g.translate(16, 16);
    starPath(g, 7, 3.6);
    g.lineJoin = "round";
    g.lineWidth = 1.4;
    g.strokeStyle = "#D09243";
    g.stroke();
    g.fillStyle = "#FFDF83";
    g.fill();
    starPath(g, 4.8, 2.5);
    g.fillStyle = "#FFF7CF";
    g.fill();
    return c;
  }

  _bakeFir() {
    const [c, ctx] = this._canvas(76, 104);
    ctx.translate(38, 100);
    ctx.fillStyle = "#734332";
    roundRect(ctx, -5.5, -16, 11, 16, 2);
    ctx.fill();
    drawBough(ctx, -14, 32, 42, "#11493D");
    drawBough(ctx, -38, 24, 36, "#166052");
    drawBough(ctx, -58, 16, 34, "#207669");
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#F4C070";
    for (const [w, y] of [[10, -71], [17, -51], [24, -29]]) {
      ctx.beginPath();
      ctx.moveTo(-w, y);
      ctx.quadraticCurveTo(0, y + 13, w, y);
      ctx.stroke();
    }
    for (const [x, y] of [[2, -74], [-8, -55], [10, -53], [-16, -32], [1, -30], [16, -34]]) {
      ctx.fillStyle = "#F8C873";
      ctx.fillRect(x - 1.2, y - 4.5, 2.4, 2.4);
      ctx.fillStyle = "#D6353F";
      ctx.beginPath();
      ctx.arc(x, y, 3.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#FFD3B5";
      ctx.beginPath();
      ctx.arc(x - 1, y - 1, 1, 0, Math.PI * 2);
      ctx.fill();
    }
    return c;
  }

  _bakeGift(variant) {
    const s = SPRITE_SIZES.gift;
    const [c, g] = this._canvas(s);
    g.translate(s / 2, s / 2);
    const [w, h] = GIFT_SIZES[variant % GIFT_SIZES.length];
    const color = GIFT_COLORS[variant % GIFT_COLORS.length];
    const top = -h / 2;
    g.fillStyle = "rgba(20, 24, 40, 0.18)";
    g.beginPath();
    g.ellipse(0, h / 2 + 0.5, w * 0.48, 1.6, 0, 0, Math.PI * 2);
    g.fill();
    roundRect(g, -w / 2, top + 3, w, h - 3, 2);
    g.fillStyle = color.wrap;
    g.fill();
    g.fillStyle = "rgba(255, 255, 255, 0.22)";
    for (let i = 0; i < 5; i++) {
      g.beginPath();
      g.arc(-w / 2 + 3 + ((i * 7) % (w - 4)), top + 7 + ((i * 5) % (h - 8)), 1.1, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = "rgba(0, 0, 0, 0.12)";
    g.fillRect(w * 0.18, top + 3, w * 0.32, h - 3);
    roundRect(g, -w / 2 - 1.2, top, w + 2.4, 4.2, 1.5);
    g.fillStyle = mixWhite(color.wrap, 0.12);
    g.fill();
    g.fillStyle = color.ribbon;
    g.fillRect(-1.4, top, 2.8, h);
    g.fillRect(-w / 2, top + 3 + (h - 3) * 0.42, w, 2.4);
    g.strokeStyle = color.ribbon;
    g.lineWidth = 1.8;
    g.beginPath();
    g.ellipse(-3.2, top - 1.6, 3.2, 2.1, -0.35, 0, Math.PI * 2);
    g.ellipse(3.2, top - 1.6, 3.2, 2.1, 0.35, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = color.ribbon;
    g.beginPath();
    g.arc(0, top - 0.6, 1.6, 0, Math.PI * 2);
    g.fill();
    return c;
  }

  /** Pre-tinted additive glow for a bulb/beacon colour (baked once per colour). */
  glow(color) {
    let c = this.glows.get(color);
    if (!c) {
      const [r, g2, b] = hexRgb(color);
      c = this._bakeRadial(SPRITE_SIZES.bulbGlow, [
        [0, `rgba(${r}, ${g2}, ${b}, 1)`],
        [0.24, `rgba(${r}, ${g2}, ${b}, 0.72)`],
        [0.56, `rgba(${r}, ${g2}, ${b}, 0.18)`],
        [1, `rgba(${r}, ${g2}, ${b}, 0)`],
      ]);
      this.glows.set(color, c);
    }
    return c;
  }
}

// ---------------------------------------------------------------------------
// Heightfield → smooth Path2D (cached by pile.version)
// ---------------------------------------------------------------------------

class PathRecorder {
  constructor() {
    this.ops = [];
  }
  moveTo(x, y) {
    this.ops.push(["M", x, y]);
  }
  lineTo(x, y) {
    this.ops.push(["L", x, y]);
  }
  quadraticCurveTo(cx, cy, x, y) {
    this.ops.push(["Q", cx, cy, x, y]);
  }
  closePath() {
    this.ops.push(["Z"]);
  }
}

function makePath() {
  return typeof Path2D === "function" ? new Path2D() : new PathRecorder();
}

/** Build a smooth quadratic-midpoint snow mound outline (body) and the ridge line (rim), local coords. */
export function buildPilePaths(pile, target = null) {
  const body = target?.body || makePath();
  const rim = target?.rim || makePath();
  const segs = [];
  let total = 0;
  const n = pile.n;
  let i = 0;
  while (i < n) {
    if (pile.occ[i] || pile.h[i] < 0.05) {
      i += 1;
      continue;
    }
    const a = i;
    while (i < n && !pile.occ[i] && pile.h[i] >= 0.05) {
      total += pile.h[i];
      i += 1;
    }
    segs.push([a, i - 1]);
  }
  for (const [a, b] of segs) {
    const x0 = a * COL_W;
    const x1 = (b + 1) * COL_W;
    body.moveTo(x0, 0);
    let px = x0;
    let py = 0;
    for (let c = a; c <= b; c++) {
      const cx = (c + 0.5) * COL_W;
      const cy = -pile.h[c];
      const nx = c < b ? (c + 1.5) * COL_W : x1;
      const ny = c < b ? -pile.h[c + 1] : 0;
      body.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
      px = nx;
      py = ny;
    }
    body.lineTo(px, py);
    body.lineTo(x1, 0);
    body.closePath();
    let open = false;
    for (let c = a; c <= b; c++) {
      if (pile.h[c] <= 0.6) {
        open = false;
        continue;
      }
      const cx = (c + 0.5) * COL_W;
      const cy = -pile.h[c] - 0.6;
      if (!open) {
        rim.moveTo(cx, cy);
        open = true;
        continue;
      }
      const prevX = (c - 0.5) * COL_W;
      const prevY = -pile.h[c - 1] - 0.6;
      rim.quadraticCurveTo(prevX, prevY, (prevX + cx) / 2, (prevY + cy) / 2);
      rim.lineTo(cx, cy);
    }
  }
  return { body, rim, total, segs: segs.length };
}

// ---------------------------------------------------------------------------
// Element painters (composable: they only use save/translate/restore)
// ---------------------------------------------------------------------------

export function drawBulb(ctx, atlas, x, y, color, alpha, scale, angle) {
  ctx.save();
  // One affine transform replaces separate translate / rotate / scale calls.
  const cos = angle ? Math.cos(angle) * scale : scale;
  const sin = angle ? Math.sin(angle) * scale : 0;
  ctx.transform(cos, sin, -sin, cos, x, y);
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(atlas.glow(color), -14, 5.2 - 14, 28, 28);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 0.82 + 0.18 * Math.min(1, alpha);
  ctx.drawImage(atlas.bulb(color), -6, -0.5, 12, 12);
  ctx.restore();
}

export function drawGarland(ctx, atlas, garland, palette, t, twinkle, bulbScale = 1) {
  const spec = garland.spec;
  const ox = spec.offsetX || 0;
  const top = garland.winId == null;
  ctx.save();
  ctx.strokeStyle = "rgba(27, 63, 49, 0.88)";
  ctx.lineWidth = top ? 2 : 1.25;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let s = 0; s < spec.swags; s++) {
    const x0 = ox + spec.inset + s * spec.stepW;
    const x1 = x0 + spec.stepW;
    ctx.moveTo(x0, spec.y0);
    ctx.quadraticCurveTo((x0 + x1) / 2, spec.y0 + spec.sag * 2, x1, spec.y0);
  }
  ctx.stroke();
  ctx.strokeStyle = "rgba(252, 212, 135, 0.85)";
  ctx.lineWidth = 0.75;
  ctx.stroke();
  if (top) {
    // Larger ornaments stay on the desktop strand only.
    for (let i = 0; i < spec.swags; i++) {
      const x = ox + spec.inset + spec.stepW * (i + 0.5);
      const y = spec.y0 + spec.sag;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + 6);
      ctx.stroke();
      ctx.drawImage(atlas.pendant, x - 16, y - 6, 32, 32);
      if (i > 0) ctx.drawImage(atlas.sprig, x - spec.stepW / 2 - 25, spec.y0 - 1, 50, 22);
    }
  } else {
    ctx.fillStyle = "rgba(184, 148, 92, 0.8)";
    for (let i = 0; i <= spec.swags; i++) {
      const x = ox + spec.inset + i * spec.stepW;
      ctx.fillRect(x - 0.7, spec.y0 + 2, 1.4, 10);
      ctx.drawImage(atlas.sprig, x - 11, spec.y0 - 1, 22, 10);
    }
  }
  ctx.restore();
  const colors = palette.colors;
  const bulbs = garland.bulbs;
  for (let i = 0; i < bulbs.length; i++) {
    const bulb = bulbs[i];
    const ci = i % colors.length;
    const tw = twinkleState(t, i, twinkle, bulb.boost || 0);
    const age = bulb.swingStart != null ? t - bulb.swingStart : 1;
    const swing = age >= 0 && age < 0.5 ? pendulumAngle(age) * (bulb.swingDir || 1) : 0;
    const idle = twinkle ? 0.035 * Math.sin(t * 1.3 + i * 0.7) : 0;
    const size = (1 + (tw.scale - 1) * 0.6) * bulbScale;
    drawBulb(ctx, atlas, bulb.x, bulb.y, colors[ci], tw.alpha, size, swing + idle);
  }
}

export function drawBall(ctx, atlas, x, y, r, rot = 0, scale = 1) {
  const rr = r * scale;
  if (rr <= 0.2) return;
  ctx.drawImage(atlas.snowballBody, x - rr, y - rr, rr * 2, rr * 2);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.drawImage(atlas.snowballSpecks, -rr, -rr, rr * 2, rr * 2);
  ctx.restore();
}

function drawStick(ctx, x0, y0, x1, y1, side) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  const fx = x0 + (x1 - x0) * 0.62;
  const fy = y0 + (y1 - y0) * 0.62;
  ctx.moveTo(fx, fy);
  ctx.lineTo(fx + side * 4, fy - 6);
  const gx = x0 + (x1 - x0) * 0.86;
  const gy = y0 + (y1 - y0) * 0.86;
  ctx.moveTo(gx, gy);
  ctx.lineTo(gx + side * 5, gy + 2.5);
  ctx.stroke();
}

/** Classic three-ball snowman, parts as {x, y, r, rot, pop}. Proportions: centre gap = rb + 0.82·rm. */
export function drawSnowman(ctx, atlas, parts) {
  const [base, mid, head] = parts;
  const x = base.x;
  const rb = base.r;
  const rm = mid.r;
  const rh = head.r;
  const yb = base.y;
  const ym = mid.y;
  const yh = head.y;
  const sb = popScale(base.pop ?? 1);
  const sm = popScale(mid.pop ?? 1);
  const sh = popScale(head.pop ?? 1);
  ctx.save();
  ctx.fillStyle = "rgba(40, 56, 96, 0.18)";
  ctx.beginPath();
  ctx.ellipse(x, yb + rb * sb - 0.5, rb * 0.85 * sb, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();
  if (sm > 0.9) {
    ctx.strokeStyle = "#6B4729";
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    drawStick(ctx, x - rm * 0.82, ym - rm * 0.1, x - rm - 15, ym - 11, -1);
    drawStick(ctx, x + rm * 0.82, ym - rm * 0.1, x + rm + 15, ym - 8, 1);
  }
  drawBall(ctx, atlas, x, yb, rb, base.rot || 0, sb);
  drawBall(ctx, atlas, mid.x, ym, rm, mid.rot || 0, sm);
  drawBall(ctx, atlas, head.x, yh, rh, head.rot || 0, sh);
  if (sm > 0.9) {
    ctx.fillStyle = "#141414";
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(x, ym + (i - 1) * rm * 0.3 + rm * 0.12, Math.max(1.2, rm * 0.08), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (sh > 0.9) {
    const neckY = yh + rh * 0.88;
    ctx.save();
    ctx.translate(x, neckY);
    roundRect(ctx, -rh * 0.92, -rh * 0.18, rh * 1.84, rh * 0.36, rh * 0.18);
    ctx.fillStyle = "#D1292E";
    ctx.fill();
    ctx.fillStyle = "#A81E23";
    ctx.fillRect(-rh * 0.92 + rh * 0.3, -rh * 0.18, rh * 0.12, rh * 0.36);
    ctx.fillRect(-rh * 0.92 + rh * 0.9, -rh * 0.18, rh * 0.12, rh * 0.36);
    ctx.fillStyle = "#D1292E";
    ctx.beginPath();
    ctx.moveTo(rh * 0.42, rh * 0.1);
    ctx.quadraticCurveTo(rh * 0.78, rh * 0.7, rh * 0.62, rh * 1.25);
    ctx.lineTo(rh * 0.3, rh * 1.18);
    ctx.quadraticCurveTo(rh * 0.42, rh * 0.62, rh * 0.18, rh * 0.12);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = "#141414";
    ctx.beginPath();
    ctx.arc(x - rh * 0.3, yh - rh * 0.14, Math.max(1.1, rh * 0.09), 0, Math.PI * 2);
    ctx.arc(x + rh * 0.3, yh - rh * 0.14, Math.max(1.1, rh * 0.09), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#F58521";
    ctx.beginPath();
    ctx.moveTo(x + rh * 0.08, yh - rh * 0.02);
    ctx.lineTo(x + rh * 0.95, yh + rh * 0.1);
    ctx.lineTo(x + rh * 0.06, yh + rh * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#141414";
    for (let i = 0; i < 5; i++) {
      const a = Math.PI * (0.22 + i * 0.14);
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * rh * 0.42, yh + rh * 0.12 + Math.sin(a) * rh * 0.3, Math.max(0.7, rh * 0.06), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#242424";
    roundRect(ctx, x - rh * 0.68, yh - rh * 1.62, rh * 1.36, rh * 0.84, 2);
    ctx.fill();
    roundRect(ctx, x - rh * 1.05, yh - rh * 0.86, rh * 2.1, rh * 0.2, rh * 0.1);
    ctx.fill();
    ctx.fillStyle = "#D1292E";
    ctx.fillRect(x - rh * 0.68, yh - rh * 1.04, rh * 1.36, rh * 0.18);
    ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    ctx.fillRect(x - rh * 0.6, yh - rh * 1.58, rh * 0.18, rh * 0.5);
  }
  ctx.restore();
}

function drawBough(ctx, baseY, halfW, height, color) {
  const tipY = baseY - height;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, tipY);
  ctx.quadraticCurveTo(-halfW * 0.8, tipY + height * 0.6, -halfW, baseY);
  const seg = (halfW * 2) / 4;
  for (let k = 0; k < 4; k++) {
    const x0 = -halfW + k * seg;
    ctx.quadraticCurveTo(x0 + seg / 2, baseY + 5.5, x0 + seg, baseY);
  }
  ctx.quadraticCurveTo(halfW * 0.8, tipY + height * 0.6, 0, tipY);
  ctx.closePath();
  ctx.fill();
  // Dark side and an uneven layer of cream snow just above the hem.
  ctx.fillStyle = "rgba(5, 35, 36, 0.28)";
  ctx.beginPath();
  ctx.moveTo(0, tipY);
  ctx.quadraticCurveTo(halfW * 0.8, tipY + height * 0.6, halfW, baseY);
  ctx.lineTo(halfW * 0.48, baseY);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(219, 247, 247, 0.8)";
  ctx.lineWidth = 1.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-halfW, baseY);
  ctx.quadraticCurveTo(-halfW * 0.8, tipY + height * 0.6, 0, tipY);
  ctx.stroke();
  for (const [offset, width, ink] of [[2, 4.3, "#B5D8E3"], [3.2, 3.6, "#FFF9ED"]]) {
    const y = baseY - offset;
    ctx.beginPath();
    ctx.moveTo(-halfW, y);
    for (let k = 0; k < 4; k++) {
      const x0 = -halfW + k * seg;
      ctx.quadraticCurveTo(x0 + seg / 2, y + 4.8, x0 + seg, y);
    }
    ctx.lineWidth = width;
    ctx.strokeStyle = ink;
    ctx.stroke();
  }
}

/** Christmas tree with scalloped boughs, async twinkling lights and a glowing, breathing star. */
export function drawTree(ctx, atlas, tree, t, palette = GARLAND_PALETTES[0]) {
  let scale = tree.scale;
  let alpha = 1;
  let spin = 0;
  if (tree.state === "removing") {
    const u = clamp(tree.removeAge / 0.6, 0, 1);
    scale *= 1 - u * 0.9;
    alpha = 1 - u;
    spin = u * 3.2;
  } else if (tree.age < 0.3) {
    scale *= popScale(tree.age);
  }
  if (scale <= 0.01 || alpha <= 0.01) return;
  ctx.save();
  ctx.translate(tree.x, tree.y);
  ctx.rotate((tree.sway || 0) + spin);
  ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;
  ctx.drawImage(atlas.fir, -38, -100, 76, 104);
  ctx.drawImage(atlas.gifts[0], -33, -25, 34, 34);
  ctx.drawImage(atlas.gifts[2], 3, -21, 28, 28);
  const colors = palette.colors;
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < TREE_LIGHTS.length; i++) {
    const [px, py] = TREE_LIGHTS[i];
    const pulse = 0.8 + 0.2 * Math.sin(t * (1.7 + i * 0.08) + i * 1.7);
    ctx.globalAlpha = alpha * pulse;
    ctx.drawImage(atlas.glow(colors[i % colors.length]), px - 6, py - 6, 12, 12);
  }
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = alpha;
  const hung = Math.min(9, tree.gifts?.length || 0);
  for (let i = 0; i < hung; i++) {
    const slot = GIFT_SLOTS[i];
    ctx.drawImage(atlas.gifts[i % 4], slot[0] - 8, -slot[1] - 8, 16, 16);
  }
  const breathe = 1.04 + 0.05 * Math.sin(t * 1.6);
  ctx.save();
  ctx.translate(0, -94);
  ctx.scale(breathe, breathe);
  ctx.drawImage(atlas.pendant, -20, -20, 40, 40);
  ctx.restore();
  ctx.restore();
}

export function drawAurora(ctx, atlas, aurora) {
  const st = auroraState(aurora.age);
  if (!st) return;
  ctx.save();
  ctx.translate(aurora.x, aurora.y);
  ctx.globalCompositeOperation = "lighter";
  ctx.lineWidth = 12;
  ctx.strokeStyle = `rgba(110, 170, 255, ${(st.alpha * 0.28).toFixed(3)})`;
  ctx.beginPath();
  ctx.arc(0, 0, st.radius * 1.12, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 3.2;
  ctx.strokeStyle = `rgba(92, 245, 199, ${(st.alpha * 0.85).toFixed(3)})`;
  ctx.beginPath();
  ctx.arc(0, 0, st.radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = `rgba(255, 150, 220, ${(st.alpha * 0.5).toFixed(3)})`;
  ctx.beginPath();
  ctx.arc(0, 0, st.radius * 0.86, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = st.alpha;
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2 + st.u * 0.8;
    const rr = st.radius * (0.95 + 0.1 * Math.sin(i * 2.3));
    ctx.drawImage(atlas.star, Math.cos(a) * rr - 5, Math.sin(a) * rr - 5, 10, 10);
  }
  ctx.restore();
}

function drawWheel(ctx, x, y, radius, rot) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#2A241C";
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#5A5148";
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.58, 0, Math.PI * 2);
  ctx.fill();
  ctx.rotate(rot);
  ctx.strokeStyle = "#D9C7A8";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  for (let k = 0; k < 3; k++) {
    const a = (k * Math.PI) / 3;
    ctx.moveTo(Math.cos(a) * radius * 0.55, Math.sin(a) * radius * 0.55);
    ctx.lineTo(-Math.cos(a) * radius * 0.55, -Math.sin(a) * radius * 0.55);
  }
  ctx.stroke();
  ctx.fillStyle = "#E8DCC4";
  ctx.beginPath();
  ctx.arc(0, 0, 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Push-wave of snow curling in front of the blade; grows with waveMass. */
function drawPlowWave(ctx, waveMass) {
  const hgt = plowWaveHeight(waveMass);
  const f = -42;
  const outline = (dy) => {
    ctx.beginPath();
    ctx.moveTo(f + 3, dy);
    ctx.lineTo(f + 1, -hgt * 0.72 + dy);
    ctx.quadraticCurveTo(f - hgt * 0.1, -hgt * 1.18 + dy, f - hgt * 0.62, -hgt * 1.02 + dy);
    ctx.quadraticCurveTo(f - hgt * 1.02, -hgt * 0.86 + dy, f - hgt * 0.86, -hgt * 0.5 + dy);
    ctx.quadraticCurveTo(f - hgt * 1.35, -hgt * 0.42 + dy, f - hgt * 1.8, dy);
    ctx.closePath();
  };
  outline(1.4);
  ctx.fillStyle = "rgba(118, 146, 212, 0.75)";
  ctx.fill();
  outline(0);
  ctx.fillStyle = "#FFFCF7";
  ctx.fill();
  ctx.fillStyle = "rgba(196, 210, 238, 0.7)";
  ctx.beginPath();
  ctx.moveTo(f - hgt * 0.86, -hgt * 0.5);
  ctx.quadraticCurveTo(f - hgt * 0.4, -hgt * 0.56, f + 1, -hgt * 0.3);
  ctx.lineTo(f + 2, 0);
  ctx.quadraticCurveTo(f - hgt * 0.5, -hgt * 0.16, f - hgt * 0.86, -hgt * 0.5);
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 222, 138, 0.75)";
  ctx.lineWidth = 1.1;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(f + 1, -hgt * 0.72);
  ctx.quadraticCurveTo(f - hgt * 0.1, -hgt * 1.18, f - hgt * 0.62, -hgt * 1.02);
  ctx.stroke();
}

/** Snowplow facing left; ground contact at y = 0. */
export function drawPlow(ctx, atlas, plow, t) {
  const styleIndex = clamp(plow.style | 0, 0, 3);
  const style = PLOW_STYLES[styleIndex];
  const s = plow.scale || 1;
  let alpha = Math.min(1, (plow.age ?? 1) / 0.25);
  let tipU = 0;
  if (plow.tip != null) {
    tipU = clamp(plow.tip / PLOW_TIP_DURATION, 0, 1);
    alpha *= 1 - tipU * 0.85;
  }
  ctx.save();
  ctx.translate(plow.x, plow.y);
  ctx.scale(s * (1 - tipU * 0.45), s * (1 - tipU * 0.45));
  if (tipU) {
    ctx.translate(-44, 0);
    ctx.rotate(-tipU * 1.05);
    ctx.translate(44, 0);
  }
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "rgba(30, 40, 70, 0.2)";
  ctx.beginPath();
  ctx.ellipse(4, 0.5, 46, 3.6, 0, 0, Math.PI * 2);
  ctx.fill();
  const shake = engineShake(t);
  ctx.save();
  ctx.translate(0, shake * 0.6);
  ctx.strokeStyle = "#59606E";
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(-36, -12);
  ctx.lineTo(-20, -18);
  ctx.moveTo(-38, -20);
  ctx.lineTo(-22, -24);
  ctx.stroke();
  ctx.fillStyle = style.blade;
  ctx.beginPath();
  ctx.moveTo(-32, -30);
  ctx.quadraticCurveTo(-52, -16, -45, 0);
  ctx.lineTo(-38, 0);
  ctx.quadraticCurveTo(-44, -14, -27, -26);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = style.bladeEdge;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-33, -27);
  ctx.quadraticCurveTo(-47, -15, -42, -2);
  ctx.stroke();
  if (!tipU) drawPlowWave(ctx, plow.waveMass || 0);
  roundRect(ctx, -24, -30, 62, 22, 5);
  ctx.fillStyle = style.bodyMain;
  ctx.fill();
  ctx.strokeStyle = "rgba(40, 30, 20, 0.35)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = style.bodyTrim;
  ctx.fillRect(-22, -15, 58, 4);
  roundRect(ctx, 14, -42, 25, 13, 3);
  ctx.fillStyle = style.bedAccent;
  ctx.fill();
  roundRect(ctx, -9, -47, 22, 18, 4);
  ctx.fillStyle = style.bodyMain;
  ctx.fill();
  roundRect(ctx, -6, -44, 16, 10, 2.5);
  ctx.fillStyle = style.glass;
  ctx.fill();
  ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
  ctx.beginPath();
  ctx.moveTo(-4, -43);
  ctx.lineTo(0, -43);
  ctx.lineTo(-4, -37);
  ctx.closePath();
  ctx.fill();
  const pulse = beaconPulse(t);
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = alpha * (0.25 + 0.75 * pulse);
  ctx.drawImage(atlas.glow(style.beacon), 2 - 9, -50 - 9, 18, 18);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "#3A3F4A";
  ctx.fillRect(-1, -48.5, 6, 2);
  ctx.fillStyle = style.beacon;
  ctx.beginPath();
  ctx.arc(2, -50.5, 2.6, 0, Math.PI * 2);
  ctx.fill();
  if (styleIndex === 0) {
    ctx.save();
    roundRect(ctx, -22, -29, 30, 13, 3);
    ctx.clip();
    ctx.fillStyle = "#2C313C";
    for (let i = -2; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(-20 + i * 8, -29);
      ctx.lineTo(-14 + i * 8, -29);
      ctx.lineTo(-22 + i * 8, -16);
      ctx.lineTo(-28 + i * 8, -16);
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = "#FFFBF4";
    ctx.beginPath();
    ctx.ellipse(26.5, -42, 11, 5, 0, Math.PI, 0);
    ctx.fill();
  } else if (styleIndex === 1) {
    ctx.drawImage(atlas.gifts[0], 20 - 9, -50 - 9, 18, 18);
    ctx.drawImage(atlas.gifts[2], 32 - 8, -49 - 8, 16, 16);
    ctx.strokeStyle = style.bodyTrim;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(-13, -22, 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#1E6B3A";
    ctx.beginPath();
    ctx.arc(-13, -22, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#D1292E";
    ctx.beginPath();
    ctx.arc(-13, -22, 1.1, 0, Math.PI * 2);
    ctx.fill();
  } else if (styleIndex === 2) {
    ctx.strokeStyle = "#FCF7F0";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-22, -27);
    for (let x0 = -22; x0 <= 32; x0 += 6) {
      ctx.quadraticCurveTo(x0 + 1.5, -31, x0 + 3, -27);
      ctx.quadraticCurveTo(x0 + 4.5, -23, x0 + 6, -27);
    }
    ctx.stroke();
    ["#E63847", "#3FA36A", "#F2D15A", "#57B3FF"].forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(-14 + i * 12, -19, 2.1, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.fillStyle = "#FFFBF4";
    ctx.beginPath();
    ctx.ellipse(26.5, -42, 10, 4.5, 0, Math.PI, 0);
    ctx.fill();
  } else {
    ctx.fillStyle = "#FFFFFF";
    [[-2, -24], [16, -20], [30, -26], [6, -18]].forEach(([sx, sy]) => {
      ctx.beginPath();
      ctx.arc(sx, sy, 1.4, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  ctx.restore();
  if (styleIndex === 3) {
    ctx.strokeStyle = style.bodyTrim;
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-26, -2);
    ctx.lineTo(36, -2);
    ctx.quadraticCurveTo(44, -2, 44, -9);
    ctx.stroke();
    ctx.strokeStyle = style.bladeEdge;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-14, -2);
    ctx.lineTo(-14, -8);
    ctx.moveTo(22, -2);
    ctx.lineTo(22, -8);
    ctx.stroke();
  } else {
    drawWheel(ctx, -10, -7, 7, plow.wheelRot || 0);
    drawWheel(ctx, 26, -7, 7, plow.wheelRot || 0);
  }
  ctx.restore();
}

function drawReindeer(ctx, atlas, x, y, coat, rudolph, t, index) {
  ctx.save();
  ctx.translate(x, y);
  const leg = (lx, angle, back) => {
    ctx.save();
    ctx.translate(lx, 3.5);
    ctx.rotate(angle);
    ctx.fillStyle = back ? "#3E2B1E" : "#4A3424";
    ctx.fillRect(-1.3, 0, 2.6, 7);
    ctx.translate(0, 7);
    ctx.rotate(Math.max(0, -angle) * 0.9);
    ctx.fillRect(-1.1, 0, 2.2, 6);
    ctx.fillStyle = "#231811";
    ctx.fillRect(-1.4, 5.5, 2.8, 1.8);
    ctx.restore();
  };
  leg(-8, legSwing(t, index, 1), true);
  leg(9, legSwing(t, index, 0), true);
  ctx.fillStyle = "#F4EEE6";
  ctx.beginPath();
  ctx.ellipse(-15, -3.5, 3, 2.2, -0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = coat;
  ctx.beginPath();
  ctx.ellipse(0, 0, 15, 6.6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = mixWhite(coat, 0.45);
  ctx.beginPath();
  ctx.ellipse(1, 3.2, 10, 2.6, 0, 0, Math.PI * 2);
  ctx.fill();
  leg(-5, legSwing(t, index, 0), false);
  leg(12, legSwing(t, index, 1), false);
  ctx.fillStyle = coat;
  ctx.beginPath();
  ctx.moveTo(10, -3);
  ctx.quadraticCurveTo(15, -10, 17, -12);
  ctx.lineTo(21, -9);
  ctx.quadraticCurveTo(17, -4, 14, 1);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(19.5, -12, 5.2, 4, 0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = mixWhite(coat, 0.55);
  ctx.beginPath();
  ctx.ellipse(23.4, -10.4, 2.6, 2, 0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = coat;
  ctx.beginPath();
  ctx.ellipse(16.2, -16, 2.4, 1.1, -0.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#E8D2AE";
  ctx.lineWidth = 1.3;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(18, -15.5);
  ctx.lineTo(15, -24);
  ctx.moveTo(16.4, -20);
  ctx.lineTo(12.5, -22.5);
  ctx.moveTo(15.6, -22.5);
  ctx.lineTo(17.5, -27);
  ctx.moveTo(20, -15.5);
  ctx.lineTo(22, -23.5);
  ctx.moveTo(21.2, -20);
  ctx.lineTo(25, -21.5);
  ctx.stroke();
  ctx.fillStyle = "#1A1A1A";
  ctx.beginPath();
  ctx.arc(19.8, -13.2, 0.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#C0262C";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(13.2, -7.5);
  ctx.quadraticCurveTo(16, -4.5, 18.5, -8.5);
  ctx.stroke();
  ctx.fillStyle = "#F5BD38";
  ctx.beginPath();
  ctx.arc(16, -4.6, 1.5, 0, Math.PI * 2);
  ctx.fill();
  if (rudolph) {
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.75 + 0.25 * Math.sin(t * 6);
    ctx.drawImage(atlas.glow("#FF4040"), 25.4 - 7, -10 - 7, 14, 14);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = rudolph ? "#E01F24" : "#3A2A22";
  ctx.beginPath();
  ctx.arc(25.6, -10, rudolph ? 2 : 1.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSanta(ctx, t) {
  ctx.save();
  ctx.fillStyle = "#C8161D";
  roundRect(ctx, -8, -16, 16, 18, 5);
  ctx.fill();
  ctx.fillStyle = "#F4F0EA";
  ctx.fillRect(-1.6, -16, 3.2, 15);
  ctx.fillStyle = "#1A1A1A";
  ctx.fillRect(-8, -4, 16, 3);
  ctx.fillStyle = "#F5BD38";
  ctx.fillRect(-2, -4.5, 4, 4);
  const wave = Math.sin((t * Math.PI * 2) / 0.9) * 0.6;
  ctx.save();
  ctx.translate(-6, -13);
  ctx.rotate(-1.2 + wave);
  ctx.fillStyle = "#C8161D";
  roundRect(ctx, -2, -10, 4.4, 11, 2);
  ctx.fill();
  ctx.fillStyle = "#F4F0EA";
  ctx.fillRect(-2.2, -11, 4.8, 2);
  ctx.fillStyle = "#1A1A1A";
  ctx.beginPath();
  ctx.arc(0.2, -12.6, 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = "#C8161D";
  ctx.lineWidth = 3.2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(6, -11);
  ctx.lineTo(12, -6);
  ctx.stroke();
  ctx.fillStyle = "#1A1A1A";
  ctx.beginPath();
  ctx.arc(12.6, -5.6, 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#F6DCC6";
  ctx.beginPath();
  ctx.arc(0, -21, 5.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(240, 120, 120, 0.55)";
  ctx.beginPath();
  ctx.arc(2.6, -19.6, 1.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#F7F9FC";
  ctx.beginPath();
  ctx.moveTo(-5, -20);
  ctx.quadraticCurveTo(-4.5, -11, 1.5, -10.5);
  ctx.quadraticCurveTo(6.5, -12, 5.6, -19.5);
  ctx.quadraticCurveTo(2, -17.4, -5, -20);
  ctx.fill();
  ctx.fillStyle = "#E6EAF0";
  ctx.beginPath();
  ctx.ellipse(1.2, -18.6, 3.4, 1.3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#1A1A1A";
  ctx.beginPath();
  ctx.arc(2.2, -22, 0.75, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#F7F9FC";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0.8, -23.8);
  ctx.lineTo(3.6, -24.2);
  ctx.stroke();
  ctx.fillStyle = "#C8161D";
  ctx.beginPath();
  ctx.moveTo(-5.6, -24.5);
  ctx.quadraticCurveTo(-1, -33, 6.5, -31);
  ctx.quadraticCurveTo(9, -29, 9.5, -25.5);
  ctx.quadraticCurveTo(4, -27.5, 5.6, -24.5);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#F4F0EA";
  roundRect(ctx, -6.2, -26.2, 12.4, 3.2, 1.6);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(9.6, -25, 2.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Reindeer team + sleigh. The team always faces `flight.dir` (mirrored for right→left). */
export function drawSleighTeam(ctx, atlas, flight, t, trail = null) {
  const dir = flightFacing(flight.dir);
  const scale = flight.scale || (flight.withSanta ? 0.76 : 0.62);
  if (trail) drawParticles(ctx, atlas, trail);
  ctx.save();
  ctx.translate(flight.x, flight.y + (flight.bob || 0));
  ctx.rotate((flight.pitch || 0) * dir);
  ctx.scale(dir * scale, scale);
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = flight.withSanta ? 0.8 : 0.55;
  ctx.drawImage(atlas.santaGlow, -104 - 120, -14 - 46, 240, 92);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  const count = flight.reindeer || (flight.withSanta ? 4 : 2);
  const first = 4 - count;
  ctx.strokeStyle = "#F5BD38";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(-78, -6);
  ctx.quadraticCurveTo(-30, -16, -78 + 3 * 31 + 14, -7);
  ctx.moveTo(-80, -2);
  ctx.quadraticCurveTo(-30, -9, -78 + 3 * 31 + 12, -2);
  ctx.stroke();
  for (let i = first; i < 4; i++) {
    drawReindeer(ctx, atlas, -78 + i * 31, (i % 2) * 1.5, COATS[i], i === 3, t, i);
  }
  ctx.fillStyle = "#8E0F15";
  ctx.beginPath();
  ctx.moveTo(-136, -22);
  ctx.quadraticCurveTo(-140, 4, -118, 8);
  ctx.lineTo(-80, 8);
  ctx.quadraticCurveTo(-72, 6, -72, -4);
  ctx.lineTo(-84, -6);
  ctx.quadraticCurveTo(-92, -2, -104, -4);
  ctx.lineTo(-122, -4);
  ctx.quadraticCurveTo(-128, -10, -124, -22);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#D8222A";
  ctx.beginPath();
  ctx.moveTo(-132, -20);
  ctx.quadraticCurveTo(-134, 2, -116, 5);
  ctx.lineTo(-82, 5);
  ctx.quadraticCurveTo(-76, 3, -76, -3);
  ctx.lineTo(-86, -4);
  ctx.quadraticCurveTo(-94, 0, -106, -2);
  ctx.lineTo(-121, -2);
  ctx.quadraticCurveTo(-127, -9, -124, -20);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#F5BD38";
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-128, -20, 3, Math.PI * 0.2, Math.PI * 1.7);
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-132, 12);
  ctx.quadraticCurveTo(-100, 17, -70, 11);
  ctx.quadraticCurveTo(-64, 8, -66, 3);
  ctx.moveTo(-122, 6);
  ctx.lineTo(-122, 12);
  ctx.moveTo(-86, 6);
  ctx.lineTo(-86, 12);
  ctx.stroke();
  if (flight.withSanta) {
    ctx.fillStyle = "#B5793F";
    ctx.beginPath();
    ctx.ellipse(-120, -10, 10, 11, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#8A5A2B";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-124, -20);
    ctx.quadraticCurveTo(-120, -17, -115, -20);
    ctx.stroke();
    ctx.drawImage(atlas.gifts[3], -126 - 7, -28 - 7, 14, 14);
    ctx.save();
    ctx.translate(-100, -4);
    drawSanta(ctx, t);
    ctx.restore();
  } else {
    ctx.drawImage(atlas.gifts[0], -122 - 11, -10 - 11, 22, 22);
    ctx.drawImage(atlas.gifts[2], -102 - 10, -9 - 10, 20, 20);
    ctx.drawImage(atlas.gifts[1], -112 - 9, -22 - 9, 18, 18);
  }
  ctx.restore();
}

export function drawGift(ctx, atlas, gift, scale = 0.8) {
  const fade = gift.opened != null ? clamp(gift.opened / 0.9, 0, 1) : clamp(gift.fade || 0, 0, 1);
  if (fade >= 1) return;
  const variant = (gift.variant || 0) % 4;
  const hh = (GIFT_SIZES[variant][1] / 2) * scale;
  const k = scale * (gift.opened != null ? 1 + fade * 0.5 : 1);
  ctx.save();
  ctx.translate(gift.x, gift.y - hh);
  ctx.rotate(gift.rot || 0);
  ctx.globalAlpha = 1 - fade;
  ctx.drawImage(atlas.gifts[variant], -20 * k, -20 * k, 40 * k, 40 * k);
  ctx.restore();
}

export function drawParticles(ctx, atlas, list) {
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const life = 1 - p.age / p.life;
    if (life <= 0) continue;
    ctx.globalAlpha = Math.min(1, life * 1.4);
    const s = p.size;
    switch (p.kind) {
      case "heart":
        ctx.drawImage(atlas.heart, p.x - s * 1.4, p.y - s * 1.4, s * 2.8, s * 2.8);
        break;
      case "star":
        ctx.globalCompositeOperation = "lighter";
        ctx.drawImage(atlas.star, p.x - s * 1.6, p.y - s * 1.6, s * 3.2, s * 3.2);
        ctx.globalCompositeOperation = "source-over";
        break;
      case "prize":
        ctx.drawImage(atlas.gifts[(p.variant || 0) % 4], p.x - 10, p.y - 10, 20, 20);
        break;
      case "poof":
      case "spray":
        ctx.drawImage(atlas.clump, p.x - s * 1.6, p.y - s * 1.6, s * 3.2, s * 3.2);
        break;
      default: {
        ctx.globalCompositeOperation = "lighter";
        const sprite = p.color === "#BEE8FF" || p.color === "#BFEFFF" ? atlas.iceGlow : atlas.glintGlow;
        ctx.drawImage(sprite, p.x - s * 2, p.y - s * 2, s * 4, s * 4);
        ctx.globalCompositeOperation = "source-over";
      }
    }
  }
  ctx.globalAlpha = 1;
}

export function drawMeteor(ctx, atlas, meteor) {
  const u = meteor.age / meteor.life;
  const alpha = u < 0.15 ? u / 0.15 : 1 - Math.max(0, (u - 0.6) / 0.4);
  const speed = Math.hypot(meteor.vx, meteor.vy) || 1;
  const ux = meteor.vx / speed;
  const uy = meteor.vy / speed;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (let k = 14; k >= 0; k--) {
    const d = k * 9;
    const s = 9 - k * 0.45;
    ctx.globalAlpha = alpha * (1 - k / 15) * 0.8;
    ctx.drawImage(k < 3 ? atlas.glintGlow : atlas.iceGlow, meteor.x - ux * d - s, meteor.y - uy * d - s, s * 2, s * 2);
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Frame renderer
// ---------------------------------------------------------------------------

export class SnowRenderer {
  constructor(ctx, engine, { atlas, dpr = 1 } = {}) {
    this.ctx = ctx;
    this.engine = engine;
    this.atlas = atlas;
    this.d = dpr;
    this.w = engine.screenW;
    this.h = engine.screenH;
    this.cache = new WeakMap();
    this._front = [];
    this._clip = [];
    this.lastDrawMs = 0;
    this.filterSupported = typeof ctx.filter === "string";
    this._grads = null;
    this.originX = 0;
  }

  setView(w, h, dpr, originX = 0) {
    this.w = w;
    this.h = h;
    this.d = dpr;
    this.originX = originX;
  }

  _gradients() {
    if (this._grads) return this._grads;
    const ctx = this.ctx;
    const shade = ctx.createLinearGradient(0, -60, 0, 2);
    shade.addColorStop(0, "rgba(118, 146, 212, 0.88)");
    shade.addColorStop(1, "rgba(148, 174, 228, 0.65)");
    const body = ctx.createLinearGradient(0, -60, 0, 0);
    body.addColorStop(0, "rgba(255, 253, 249, 0.98)");
    body.addColorStop(0.56, "rgba(244, 250, 255, 0.98)");
    body.addColorStop(1, "rgba(224, 235, 249, 0.97)");
    this._grads = { shade, body };
    return this._grads;
  }

  base() {
    this.ctx.setTransform(this.d, 0, 0, this.d, -this.originX * this.d, 0);
  }

  clear() {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas?.width ?? this.w * this.d, ctx.canvas?.height ?? this.h * this.d);
    this.base();
  }

  /** Run `fn` with every rect in front of depth `z` that overlaps the bbox clipped out (exact complement of their union). */
  withFront(z, x0, y0, x1, y1, fn) {
    const front = this.engine.frontRects(z, this._front);
    const clip = this._clip;
    clip.length = 0;
    for (const r of front) {
      if (r.x > x1 || r.x + r.w < x0 || r.y > y1 || r.y + r.h < y0) continue;
      clip.push(r);
    }
    if (!clip.length) {
      fn();
      return 0;
    }
    const ctx = this.ctx;
    ctx.save();
    for (const r of clip) {
      ctx.beginPath();
      ctx.rect(-50, -50, this.w + 100, this.h + 100);
      ctx.rect(r.x, r.y, r.w, r.h);
      ctx.clip("evenodd");
    }
    fn();
    ctx.restore();
    return clip.length;
  }

  _pilePaths(pile) {
    let entry = this.cache.get(pile);
    if (!entry || entry.version !== pile.version) {
      const paths = buildPilePaths(pile);
      entry = { version: pile.version, ...paths };
      this.cache.set(pile, entry);
    }
    return entry;
  }

  drawPile(surf) {
    const pile = surf.pile;
    const entry = this._pilePaths(pile);
    if (entry.total < 0.5 || !entry.body) return;
    const ctx = this.ctx;
    const { shade, body } = this._gradients();
    const ox = surf.x + (surf.inset || 0);
    const oy = surf.topY;
    const paint = () => {
      ctx.save();
      ctx.translate(ox, oy + 1.6);
      ctx.fillStyle = shade;
      ctx.fill(entry.body);
      ctx.translate(0, -1.6);
      ctx.fillStyle = body;
      ctx.fill(entry.body);
      ctx.strokeStyle = "rgba(112, 138, 196, 0.32)";
      ctx.lineWidth = 0.9;
      ctx.stroke(entry.rim);
      ctx.strokeStyle = "rgba(255, 253, 244, 0.88)";
      ctx.lineWidth = 1.5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke(entry.rim);
      ctx.restore();
    };
    const z = this.engine.surfaceZ(surf);
    this.withFront(z, ox, oy - pile.maxH * 2.6, ox + pile.n * COL_W, oy + 3, paint);
  }

  drawFlakes(layer) {
    const ctx = this.ctx;
    const d = this.d;
    const offset = -this.originX * d;
    const { softFlake, powderFlake } = this.atlas;
    const crystal = this.atlas.crystalFlake;
    const flakes = this.engine.flakes;
    ctx.setTransform(d, 0, 0, d, offset, 0);
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      if (f.layer !== layer) continue;
      const a = f.drawAlpha;
      if (!(a > 0.02)) continue;
      const s = f.visual;
      ctx.globalAlpha = a > 1 ? 1 : a;
      if (f.crystal) {
        const c = Math.cos(f.rot) * d;
        const sn = Math.sin(f.rot) * d;
        ctx.setTransform(c, sn, -sn, c, f.x * d + offset, f.y * d);
        ctx.drawImage(crystal, -s / 2, -s / 2, s, s);
        ctx.setTransform(d, 0, 0, d, offset, 0);
      } else {
        const sprite = layer === 0 || (layer === 2 && !f.sparkle) ? softFlake : powderFlake;
        ctx.drawImage(sprite, f.x - s / 2, f.y - s / 2, s, s);
      }
    }
    ctx.globalAlpha = 1;
  }

  drawClumps() {
    const ctx = this.ctx;
    const sprite = this.atlas.clump;
    for (const c of this.engine.clumps) {
      const s = Math.max(2.4, (c.size || 3) * 1.5);
      ctx.drawImage(sprite, c.x - s, c.y - s, s * 2, s * 2);
    }
  }

  drawGarlands() {
    const engine = this.engine;
    if (!engine.garlands.length) return;
    const palette = GARLAND_PALETTES[engine.config.garlandPreset] || GARLAND_PALETTES[0];
    for (const g of engine.garlands) {
      const spec = g.spec;
      const x0 = spec.offsetX;
      const x1 = x0 + g.width;
      this.withFront(g.z, x0 - 10, spec.y0 - 10, x1 + 10, spec.y0 + spec.sag + 28, () => {
        const twinkle = engine.reducedMotion ? 0 : engine.config.garlandTwinkle;
        drawGarland(this.ctx, this.atlas, g, palette, engine.t, twinkle, g.winId == null ? 1.12 : 0.68);
      });
    }
  }

  _surfZFor(item) {
    const surf = item.surfaceId != null ? this.engine.surfaceById(item.surfaceId) : null;
    return surf ? this.engine.surfaceZ(surf) : -Infinity;
  }

  drawTrees() {
    const { config, reducedMotion, t } = this.engine;
    const palette = GARLAND_PALETTES[config.garlandPreset] || GARLAND_PALETTES[0];
    const clock = reducedMotion || !config.garlandTwinkle ? 0 : t;
    for (const tree of this.engine.trees) {
      const z = tree.state === "rest" || tree.state === "removing" ? this._surfZFor(tree) : -Infinity;
      const s = tree.scale;
      this.withFront(z, tree.x - 40 * s, tree.y - 116 * s, tree.x + 40 * s, tree.y + 4, () => drawTree(this.ctx, this.atlas, tree, clock, palette));
    }
    for (const a of this.engine.auroras) drawAurora(this.ctx, this.atlas, a);
  }

  drawBalls() {
    const engine = this.engine;
    const groups = this._groups || (this._groups = new Map());
    groups.clear();
    for (const ball of engine.balls) {
      if (ball.snowmanId) {
        let g = groups.get(ball.snowmanId);
        if (!g) groups.set(ball.snowmanId, (g = []));
        g.push(ball);
        continue;
      }
      const z = ball.resting ? this._surfZFor(ball) : -Infinity;
      this.withFront(z, ball.x - ball.r, ball.y - ball.r, ball.x + ball.r, ball.y + ball.r, () => {
        drawBall(this.ctx, this.atlas, ball.x, ball.y, ball.r, ball.rot, popScale(ball.pop ?? 1));
      });
    }
    for (const parts of groups.values()) {
      parts.sort((a, b) => b.y - a.y);
      const base = parts[0];
      const z = base.resting || base.on ? this._surfZFor(base) : -Infinity;
      const top = parts[parts.length - 1];
      this.withFront(z, base.x - base.r - 30, top.y - top.r * 2, base.x + base.r + 30, base.y + base.r, () => {
        if (parts.length >= 3) drawSnowman(this.ctx, this.atlas, parts);
        else for (const p of parts) drawBall(this.ctx, this.atlas, p.x, p.y, p.r, p.rot, popScale(p.pop ?? 1));
      });
    }
  }

  drawGifts() {
    for (const gift of this.engine.gifts) {
      const z = gift.landed ? this._surfZFor(gift) : -Infinity;
      this.withFront(z, gift.x - 16, gift.y - 26, gift.x + 16, gift.y + 2, () => drawGift(this.ctx, this.atlas, gift));
    }
  }

  drawPlows() {
    const engine = this.engine;
    const ctx = this.ctx;
    const dock = engine.dock;
    for (const plow of engine.plows) {
      const s = plow.scale;
      const bx0 = plow.x - 80 * s;
      const bx1 = plow.x + 50 * s;
      const by0 = plow.y - 60 * s;
      const by1 = plow.y + 4;
      const paint = () => drawPlow(ctx, this.atlas, plow, engine.t);
      if (plow.kind === "ground" && dock && bx1 > dock.x && bx0 < dock.x + dock.w && by0 < dock.y + dock.h) {
        this.drawPlowBehindDock(plow, dock, paint);
        continue;
      }
      const z = plow.kind === "window" ? this._surfZFor(plow) : (plow.kind === "ground" ? Infinity : -Infinity);
      this.withFront(z, bx0, by0, bx1, by1, paint);
    }
  }

  /** Ground plow passing behind the Dock: crisp outside the glass, frosted (blurred, faded) inside it. */
  drawPlowBehindDock(plow, dock, paint) {
    const ctx = this.ctx;
    const r = dock.cornerRadius;
    ctx.save();
    ctx.beginPath();
    ctx.rect(-50, -50, this.w + 100, this.h + 100);
    roundRectPath(ctx, dock.x, dock.y, dock.w, dock.h, r);
    ctx.clip("evenodd");
    paint();
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    roundRectPath(ctx, dock.x, dock.y, dock.w, dock.h, r);
    ctx.clip();
    ctx.globalAlpha = 0.36;
    if (this.filterSupported) ctx.filter = "blur(5.5px)";
    paint();
    if (this.filterSupported) {
      ctx.filter = "blur(7.5px)";
      ctx.globalAlpha = 0.22;
      paint();
      ctx.filter = "none";
    }
    ctx.restore();
  }

  drawGlints() {
    const ctx = this.ctx;
    ctx.globalCompositeOperation = "lighter";
    for (const glint of this.engine.glints) {
      const st = glintState(glint.age);
      if (!st) continue;
      const s = 12 * st.scale;
      ctx.globalAlpha = st.alpha;
      ctx.drawImage(this.atlas.glintGlow, glint.x - s, glint.y - s, s * 2, s * 2);
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }

  draw() {
    const t0 = typeof performance !== "undefined" ? performance.now() : 0;
    const engine = this.engine;
    this.clear();
    // Icon columns are physically outside the backing canvas, so no horizontal clip is needed.
    const clipped = engine.workAreaTop > 0;
    if (clipped) {
      this.ctx.save();
      this.ctx.beginPath();
      this.ctx.rect(0, engine.workAreaTop, this.w, this.h - engine.workAreaTop);
      this.ctx.clip();
    }
    this.drawFlakes(0);
    if (engine.ground) this.drawPile(engine.ground);
    for (let i = engine.windows.length - 1; i >= 0; i--) this.drawPile(engine.windows[i]);
    if (engine.dock) this.drawPile(engine.dock);
    this.drawGarlands();
    this.drawTrees();
    this.drawBalls();
    this.drawGifts();
    this.drawPlows();
    drawParticles(this.ctx, this.atlas, engine.sprays);
    this.drawFlakes(1);
    if (engine.meteor) drawMeteor(this.ctx, this.atlas, engine.meteor);
    if (engine.flight) drawSleighTeam(this.ctx, this.atlas, engine.flight, engine.t, engine.trail);
    else if (engine.trail.length) drawParticles(this.ctx, this.atlas, engine.trail);
    this.drawFlakes(2);
    this.drawClumps();
    drawParticles(this.ctx, this.atlas, engine.sparks);
    this.drawGlints();
    if (clipped) this.ctx.restore();
    this.lastDrawMs = typeof performance !== "undefined" ? performance.now() - t0 : 0;
  }
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// Canvas sizing + frame loop (flicker-free contract)
// ---------------------------------------------------------------------------

/** Reallocate the backing store only when (w, h, dpr) really changes. */
export function createCanvasSizer(canvas, ctx, onResize = () => {}) {
  const state = { w: 0, h: 0, dpr: 0, left: 0, activeW: 0, pixelW: 0, pixelH: 0, canvasWidthWrites: 0, canvasHeightWrites: 0 };
  return {
    state,
    sync(rawW, rawH, rawDpr, cropLeft = 0, cropRight = 0) {
      const dpr = Math.min(3, Math.max(1, rawDpr || 1));
      const w = Math.max(1, Math.round(rawW));
      const h = Math.max(1, Math.round(rawH));
      const left = Math.min(w - 1, Math.max(0, Math.round(cropLeft)));
      const right = Math.max(0, Math.round(cropRight));
      const activeW = Math.max(1, w - left - right);
      // Round once at backing-pixel precision; rounded CSS values can introduce a one-pixel DPI seam.
      const pixelW = Math.max(1, Math.round(Math.max(1, rawW - left - right) * dpr));
      const pixelH = Math.max(1, Math.round(rawH * dpr));
      if (w === state.w && h === state.h && dpr === state.dpr &&
          left === state.left && activeW === state.activeW &&
          pixelW === state.pixelW && pixelH === state.pixelH) return false;
      if (canvas.style && (w !== state.w || left !== state.left || activeW !== state.activeW)) {
        canvas.style.left = left ? `${left}px` : "";
        canvas.style.width = activeW !== w ? `${activeW}px` : "";
      }
      state.w = w;
      state.h = h;
      state.dpr = dpr;
      state.left = left;
      state.activeW = activeW;
      state.pixelW = pixelW;
      state.pixelH = pixelH;
      if (canvas.width !== pixelW) {
        canvas.width = pixelW;
        state.canvasWidthWrites += 1;
      }
      if (canvas.height !== pixelH) {
        canvas.height = pixelH;
        state.canvasHeightWrites += 1;
      }
      ctx.setTransform(dpr, 0, 0, dpr, -left * dpr, 0);
      onResize(w, h, dpr);
      return true;
    },
  };
}

export function createSnowCanvasSizer(canvas, ctx, engine, backendGeometry, onResize = () => {}) {
  const sizer = createCanvasSizer(canvas, ctx, (w, h, dpr) => {
    // Live geometry (including fractions at 175% DPI) belongs to the Channel.
    if (!backendGeometry) engine.resize(w, h);
    onResize(w, h, dpr);
  });
  return {
    state: sizer.state,
    sync(w, h, dpr) {
      const b = engine.snowBounds;
      const v = backendGeometry ? engine.surfaceViewport : null;
      return sizer.sync(v?.w ?? w, v?.h ?? h, v?.dpr ?? dpr, b?.left ?? 0, b ? engine.screenW - b.right : 0);
    },
  };
}

/** Battery saver = 30 fps: skipped frames return early and keep the previous picture on screen. */
export function createFrameGate() {
  let lastDraw = 0;
  return {
    shouldDraw(now, saveBattery) {
      if (!saveBattery || !lastDraw) return true;
      return now - lastDraw >= 1000 / 30 - 1.5;
    },
    mark(now) {
      lastDraw = now;
    },
  };
}

export function createSnowLoop({ engine, renderer, sizer, readSize, raf, cancel = () => {}, now = () => performance.now(), onAfterDraw = null }) {
  const gate = createFrameGate();
  const metrics = { frames: 0, drawn: 0, skipped: 0, pausedFrames: 0, clears: 0, renderMs: 0, stepMs: 0, maxRenderMs: 0 };
  let last = 0;
  let pausedCleared = false;
  let running = true;
  let frameId = null;
  const frame = (ts) => {
    if (!running) return;
    frameId = raf(frame);
    metrics.frames += 1;
    const size = readSize();
    if (sizer.sync(size.w, size.h, size.dpr)) renderer.setView(sizer.state.w, sizer.state.h, sizer.state.dpr, sizer.state.left);
    if (engine.renderingPaused) {
      metrics.pausedFrames += 1;
      if (!pausedCleared) {
        renderer.clear();
        metrics.clears += 1;
        pausedCleared = true;
      }
      last = ts;
      return;
    }
    pausedCleared = false;
    if (!gate.shouldDraw(ts, engine.lightRendering)) {
      metrics.skipped += 1;
      return;
    }
    const dt = last ? Math.min(0.05, Math.max(0, (ts - last) / 1000)) : 1 / 60;
    last = ts;
    gate.mark(ts);
    const t0 = now();
    engine.step(dt);
    const t1 = now();
    renderer.draw();
    metrics.clears += 1;
    const t2 = now();
    metrics.drawn += 1;
    metrics.stepMs += t1 - t0;
    metrics.renderMs += t2 - t1;
    metrics.maxRenderMs = Math.max(metrics.maxRenderMs, t2 - t0);
    if (onAfterDraw) onAfterDraw(ts);
  };
  return {
    metrics,
    start() {
      frameId = raf(frame);
    },
    stop() {
      running = false;
      if (frameId !== null) cancel(frameId);
      frameId = null;
    },
    frame,
  };
}

// ---------------------------------------------------------------------------
// IPC helpers (Tauri channel protocol)
// ---------------------------------------------------------------------------

export function readSnowStream(message) {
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

/** Edge-triggered hover reporter: IPC only when the hit state flips. */
export function createHoverReporter(send) {
  let last = false;
  let calls = 0;
  return {
    update(hit) {
      const next = !!hit;
      if (next === last) return false;
      last = next;
      calls += 1;
      send(next);
      return true;
    },
    get calls() {
      return calls;
    },
    get value() {
      return last;
    },
  };
}

export function bindSnowOverlayStream(core, {
  engine, getEngine = () => engine, applyConfig, onPointer, onPaused,
  onGeometry = () => {}, onCaptureLost = () => {},
  onTrailConfig = () => {}, onPointerClick = () => {}, onClearTrail = () => {},
}) {
  const { Channel, invoke } = core;
  const channel = new Channel();
  let gotConfig = false;
  let gotEnv = false;
  let initializing = true;
  let pendingSurfaces = null;
  const applySurfaces = (surfaces) => {
    const scene = getEngine();
    if (!scene) return;
    scene.syncSurfaces(surfaces);
    onGeometry();
    if (scene.renderingPaused || scene.fullscreenActive) onPaused();
  };
  channel.onmessage = (message) => {
    const event = readSnowStream(message);
    if (!event) return;
    const { type, payload } = event;
    switch (type) {
      case "configChanged":
        gotConfig = true;
        applyConfig(payload);
        break;
      case "envChanged": {
        gotEnv = true;
        const scene = getEngine();
        if (!scene) break;
        scene.setEnvironment(payload);
        if (scene.renderingPaused || scene.fullscreenActive || payload.interactiveMode === false) onPaused();
        else if (payload.captureActive === false) onCaptureLost();
        break;
      }
      case "surfaces":
        if (initializing) pendingSurfaces = payload;
        else applySurfaces(payload);
        break;
      case "pointer":
        onPointer(payload);
        break;
      case "trailConfig":
        onTrailConfig(payload);
        break;
      case "pointerClick":
        onPointerClick(payload);
        break;
      case "clearTrail":
        onClearTrail();
        break;
      case "action":
        getEngine()?.trigger(payload?.action);
        break;
    }
  };
  invoke("subscribe_snow_stream", { channel }).catch(() => {});
  return invoke("snow_get_state").catch(() => null).then((state) => {
    if (!gotConfig && state?.config) applyConfig(state.config);
    const scene = getEngine();
    if (!gotEnv && state?.env) {
      scene?.setEnvironment({ platform: state.env.platform, batterySaverActive: state.env.lowPower });
    }
    // Cached Channel surfaces can arrive before the snapshot provides the platform.
    const cached = state?.surfaces;
    const surfaces = pendingSurfaces && (!cached || pendingSurfaces.tsMs >= cached.tsMs) ? pendingSurfaces : cached;
    initializing = false;
    pendingSurfaces = null;
    if (surfaces) applySurfaces(gotEnv && scene ? { ...surfaces, fullscreenActive: scene.fullscreenActive } : surfaces);
  }).catch(() => {});
}

export function createSnowPointerController(engine, canvas, hover) {
  const pointer = { x: 0, y: 0, inside: false };
  let capturedId = null;
  const releaseCapture = () => {
    if (capturedId === null) return;
    const id = capturedId;
    capturedId = null;
    try { canvas.releasePointerCapture?.(id); } catch { /* already released */ }
  };
  const cancel = () => {
    engine.cancelInteraction();
    pointer.inside = false;
    releaseCapture();
    hover.update(false);
  };
  const move = (x, y, inside = true) => {
    if (!inside || engine.blocksInteractionAt(x, y)) {
      cancel();
      return;
    }
    Object.assign(pointer, { x, y, inside: true });
    engine.pointerMove(x, y);
  };
  return {
    cancel,
    move,
    down(x, y, id) {
      if (engine.blocksInteractionAt(x, y)) return cancel();
      if (engine.pointerDown(x, y)) {
        try {
          canvas.setPointerCapture?.(id);
          capturedId = id;
        } catch { /* capture is best-effort */ }
      }
    },
    up(x, y, id) {
      if (capturedId !== null && id !== capturedId) return;
      if (engine.blocksInteractionAt(x, y)) return cancel();
      engine.pointerUp(x, y);
      releaseCapture();
    },
    geometryChanged() {
      if (pointer.inside && engine.blocksInteractionAt(pointer.x, pointer.y)) cancel();
    },
    captureLost() {
      if (capturedId !== null || engine.dragging) cancel();
    },
    reportHover() {
      hover.update(engine.config.interactiveMode && (engine.dragging ||
        (pointer.inside && !!engine.hitTest(pointer.x, pointer.y))));
    },
  };
}

function bootSnowScene(canvas, core) {
  canvas.hidden = false;
  const ctx = canvas.getContext("2d", { alpha: true });
  const engine = new SnowEngine({ enabled: true, autoClear: false });
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const updateMotion = () => { engine.reducedMotion = motion.matches; };
  updateMotion();
  motion.addEventListener("change", updateMotion);
  const audio = createSnowAudio();
  const dpr0 = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  let atlas = new SpriteAtlas({ scale: Math.max(2, dpr0) }).bake();
  const renderer = new SnowRenderer(ctx, engine, { atlas, dpr: dpr0 });
  const backendGeometry = typeof core?.invoke === "function" && typeof core.Channel === "function";
  const sizer = createSnowCanvasSizer(canvas, ctx, engine, backendGeometry, (_w, _h, dpr) => {
    if (dpr > atlas.scale) {
      atlas = new SpriteAtlas({ scale: dpr }).bake();
      renderer.atlas = atlas;
    }
  });
  const readSize = () => ({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 });
  sizer.sync(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
  renderer.setView(sizer.state.w, sizer.state.h, sizer.state.dpr, sizer.state.left);

  const internals = window.__TAURI_INTERNALS__;
  const call = core?.invoke
    ? (cmd, args) => core.invoke(cmd, args)
    : internals?.invoke
      ? (cmd, args) => internals.invoke(cmd, args)
      : null;
  const hover = createHoverReporter((hit) => {
    if (call) call("snow_set_hover_hit", { hit }).catch(() => {});
  });

  const pointer = createSnowPointerController(engine, canvas, hover);
  const cancelInteraction = pointer.cancel;
  const applyConfig = (cfg) => {
    if (!cfg || typeof cfg !== "object") return;
    engine.setConfig(cfg);
    if (!engine.config.interactiveMode) cancelInteraction();
    audio.setEnabled(!!cfg.audioEnabled);
    audio.setVolume(cfg.audioVolume ?? 0.45);
  };
  const playEvents = () => {
    const events = engine.drainEvents();
    if (!events || !audio.audioEnabled) return;
    for (const ev of events) {
      if (ev === "santa") audio.playSantaArrival();
      else if (ev === "chime") audio.playChime();
      else if (ev === "crunch") audio.playSnowCrunch();
    }
  };

  if (!backendGeometry) {
    engine.syncSurfaces({
      tsMs: 1,
      screenW: window.innerWidth,
      screenH: window.innerHeight,
      workAreaTop: 28,
      dock: { x: 280, y: window.innerHeight - 78, w: 640, h: 72, side: "bottom", bottomGap: 6, cornerRadius: 16 },
      windows: [{ id: 1, x: 160, y: 120, w: 520, h: 300, zOrder: 0 }],
    });
  }

  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  window.addEventListener("pointermove", (event) => {
    pointer.move(event.clientX, event.clientY);
  }, options);
  window.addEventListener("pointerdown", (event) => {
    if (event.button === 0) pointer.down(event.clientX, event.clientY, event.pointerId);
  }, options);
  window.addEventListener("pointerup", (event) => pointer.up(event.clientX, event.clientY, event.pointerId), options);
  window.addEventListener("pointercancel", cancelInteraction, options);
  canvas.addEventListener("lostpointercapture", pointer.captureLost, options);
  window.addEventListener("blur", cancelInteraction, options);
  window.addEventListener("pagehide", cancelInteraction, options);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      engine.setConfig({ interactiveMode: false });
      cancelInteraction();
    }
  }, options);

  const loop = createSnowLoop({
    engine,
    renderer,
    sizer,
    readSize,
    raf: (fn) => requestAnimationFrame(fn),
    cancel: (id) => cancelAnimationFrame(id),
    onAfterDraw: () => {
      playEvents();
      pointer.reportHover();
    },
  });
  window.__snowMetrics = {
    get canvasWidthWrites() {
      return sizer.state.canvasWidthWrites;
    },
    get loop() {
      return loop.metrics;
    },
    get lastDrawMs() {
      return renderer.lastDrawMs;
    },
    get hoverCalls() {
      return hover.calls;
    },
  };
  loop.start();
  return {
    engine, applyConfig, pointer,
    dispose() {
      loop.stop();
      listeners.abort();
      motion.removeEventListener("change", updateMotion);
      cancelInteraction();
      audio.dispose();
      renderer.clear();
      canvas.hidden = true;
      canvas.width = canvas.height = 0;
      delete window.__snowMetrics;
    },
  };
}

export function createOverlayEffects(makeSnow, makeTrail) {
  let snow = null;
  let trail = null;
  return {
    getEngine: () => snow?.engine,
    applyConfig(config) {
      if (config?.enabled === true) {
        snow ??= makeSnow();
        snow.applyConfig(config);
      } else if (snow) {
        snow.dispose();
        snow = null;
      }
    },
    onPointer(payload) {
      if (!payload) return;
      snow?.pointer.move(payload.x, payload.y, payload.inside);
      trail?.move(payload);
    },
    onPaused: () => snow?.pointer.cancel(),
    onGeometry: () => snow?.pointer.geometryChanged(),
    onCaptureLost: () => snow?.pointer.captureLost(),
    onTrailConfig(config) {
      if (config?.enabled === true) {
        trail ??= makeTrail();
        trail.configure(config);
      } else if (trail) {
        trail.dispose();
        trail = null;
      }
    },
    onPointerClick: (payload) => { if (payload) trail?.click(payload); },
    onClearTrail: () => trail?.clear(),
  };
}

function bootLive(canvas) {
  const core = window.__TAURI__?.core;
  if (typeof core?.invoke !== "function" || typeof core.Channel !== "function") {
    bootSnowScene(canvas, core); // Local snow renderer preview.
    return;
  }
  const effects = createOverlayEffects(
    () => bootSnowScene(canvas, core),
    () => new CursorTrailLayer(document.getElementById("cursor-trail-canvas")),
  );
  window.addEventListener("resize", effects.onClearTrail);
  window.addEventListener("pagehide", effects.onClearTrail);
  bindSnowOverlayStream(core, effects);
}

const canvasEl = typeof document !== "undefined" ? document.getElementById("snow-canvas") : null;
if (canvasEl && !canvasEl.dataset.manual) bootLive(canvasEl);
