// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 冬日飘雪覆盖层渲染器（基于 SnowTale）。
 * - 画布 backing store 只在 (w, h, dpr) 真实变化时重分配，跳过帧绝不清屏；
 * - 启动时一次性预烘焙离屏 SpriteAtlas，热循环只用 drawImage + 缓存 Path2D；
 * - 窗口积雪 / 彩灯 / 雪球 / 树 / 礼盒 / 铲雪车全部按 zOrder 做前窗裁剪。
 */

import { drawSnowMerge } from "./snow-merge.js";
import { paintSnowBowling } from "./snow-bowling.js";
import {
  COL_W,
  BALL_MAX_RADIUS,
  WORKSHOP_RADII,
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
  stackedY,
  twinkleState,
  PLOW_TIP_DURATION,
} from "./snow-engine.js";
import { drawSnowBuddies } from "./snow-buddies.js";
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

const TUFT_PX = 22, TUFT_FRAMES = 12, TUFT_ROWS = 8;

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
    this.ledgePowder = this._bakeLedgePowder();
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

  _bakeLedgePowder() {
    // Fixed physical pixels, including on Retina. Every tuft keeps its own
    // silhouette as it loosens: fine grains lag behind the heavier crumbs.
    const sheet = this.makeCanvas(TUFT_PX * TUFT_FRAMES, TUFT_PX * TUFT_ROWS);
    const g = sheet.getContext("2d");
    const rand = mulberry32(0x51ed);
    for (let row = 0; row < TUFT_ROWS; row++) {
      const spin = (rand() - 0.5) * 1.4;
      const dense = row % 4 === 0;
      for (let j = 0; j < 23; j++) {
        const crumb = j < (dense ? 7 : 4);
        const dx = (rand() - 0.5) * (crumb ? 5 : 10.5);
        const dy = (rand() - 0.5) * (crumb ? 2.4 : 6.5);
        const drift = (rand() - 0.5) * (crumb ? 5 : 9);
        const rise = crumb ? 1 + rand() : -rand() * 5;
        const radius = crumb ? 1.55 + rand() * 0.86 : 0.72 + rand() * 0.82;
        const tilt = rand() * Math.PI;
        g.fillStyle = j % 4 === 0 ? "#B9D6F3" : "#F7FCFF";
        for (let k = 0; k < TUFT_FRAMES; k++) {
          const t = k / (TUFT_FRAMES - 1);
          const x = clamp(dx + drift * t, -8, 8);
          const y = clamp(dy + rise * t + x * spin * t, -8, 8);
          const r = radius * (1 - 0.2 * t);
          g.globalAlpha = (crumb ? 0.98 : 0.85) * (1 - t * (crumb ? 0.12 : 0.42));
          g.beginPath();
          g.ellipse((k + 0.5) * TUFT_PX + x, (row + 0.5) * TUFT_PX + y,
            r, r * 0.74, tilt + spin * t, 0, Math.PI * 2);
          g.fill();
        }
      }
    }
    return sheet;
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

// Close the underside along the supporting arc, not the chord between its
// ends. Only traverse the shoulders; the entire flat span is a single line.
function closeShoulders(path, pile, x0, x, y) {
  const left = pile.bend, right = pile.width - left;
  while (x > x0) {
    const next = Math.max(x0, x > right ? Math.max(right, x - COL_W) : x > left ? left : x - COL_W);
    const ny = pile.contactY(next);
    if (y || ny) {
      const mid = (x + next) / 2;
      path.quadraticCurveTo(mid, 2 * pile.contactY(mid) - (y + ny) / 2, next, ny);
    } else path.lineTo(next, 0);
    x = next;
    y = ny;
  }
}

// A little of the supported ridge can overhang its rounded shoulder.
// This changes only the silhouette: an unmeasured arc still supplies no
// resting column, collision or hover target outside the original bed.
function taperedDockLip(body, pile, right) {
  const { supportLo, pitch, cornerRadius: r } = pile;
  const i = right ? pile.supportHi - 1 : supportLo;
  const next = i + (right ? -1 : 1);
  if (pile.occ[i] || pile.occ[next] || pile.h[i] < .44 || pile.h[next] < 1.7) return;
  const root = (supportLo + 1.5) * pitch;
  const shoulder = supportLo * pitch;
  const span = Math.min(r * .39, 10, pile.h[next] * 2.9);
  const tip = Math.max(pile.powderLo * pitch, shoulder - span);
  const near = tip + (root - tip) * .54;
  const depth = Math.min(2.7, pile.h[next] * .72);
  const x = u => right ? pile.width - u : u;
  const y = u => Math.min(pile.contactY(u), r * .5);
  if (right) {
    body.moveTo(x(root), y(root) - depth);
    body.quadraticCurveTo(x(near), y(near) - depth * .84, x(tip), y(tip) - .08);
    body.quadraticCurveTo(x(near), y(near) - .22, x(root), y(root));
  } else {
    body.moveTo(x(tip), y(tip) - .08);
    body.quadraticCurveTo(x(near), y(near) - depth * .84, x(root), y(root) - depth);
    body.lineTo(x(root), y(root));
    body.quadraticCurveTo(x(near), y(near) - .22, x(tip), y(tip) - .08);
  }
  body.closePath();
}

/** Build a smooth quadratic-midpoint snow mound outline (body) and the ridge line (rim), local coords. */
export function buildPilePaths(pile, target = null) {
  const body = target?.body || makePath();
  const rim = target?.rim || makePath();
  const segs = [];
  let total = 0;
  const n = pile.n;
  const held = pile.coveredHeights;
  // A hidden support can still have an exposed snow tip. The existing
  // per-foreground-rectangle clip in drawPile cuts it at the actual edge;
  // storing this paint height does not reopen the covered collision column.
  const heightAt = (i) => pile.occ[i] ? held?.[i] ?? 0 : pile.h[i];
  let coverage = 0;
  let peak = 0;
  let ridge = 0;
  let i = 0;
  while (i < n) {
    if (heightAt(i) < 0.05) {
      i += 1;
      continue;
    }
    const a = i;
    while (i < n && heightAt(i) >= 0.05) {
      total += heightAt(i);
      if (heightAt(i) > 0.6) ridge++;
      if (heightAt(i) > peak) peak = heightAt(i);
      i += 1;
    }
    coverage += i - a;
    segs.push([a, i - 1]);
  }
  const pitch = pile.pitch || COL_W;
  for (const [a, b] of segs) {
    const x0 = a * pitch;
    const x1 = (b + 1) * pitch;
    const base = pile.baseY && (x0 < pile.bend || x1 > pile.width - pile.bend) ? pile.baseY : null;
    const y0 = base ? pile.contactY(x0) : 0;
    const y1 = base ? pile.contactY(x1) : 0;
    body.moveTo(x0, y0);
    let px = x0;
    let py = y0;
    for (let c = a; c <= b; c++) {
      const cx = (c + 0.5) * pitch;
      const cy = (base ? base[c] : 0) - heightAt(c);
      const nx = c < b ? (c + 1.5) * pitch : x1;
      const ny = c < b ? (base ? base[c + 1] : 0) - heightAt(c + 1) : y1;
      if (base && c === b) body.quadraticCurveTo(cx, cy, x1, y1);
      else body.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
      px = nx;
      py = ny;
    }
    body.lineTo(px, py);
    if (base) closeShoulders(body, pile, x0, x1, y1);
    else body.lineTo(x1, 0);
    body.closePath();
    let open = false, prevY;
    for (let c = a; c <= b; c++) {
      if (heightAt(c) <= 0.6) {
        open = false;
        continue;
      }
      const cx = (c + 0.5) * pitch;
      let cy = (base ? base[c] : 0) - heightAt(c) - 0.6;
      // Blend the bright stroke into the dusting instead of leaving
      // a white end cap protruding from a subpixel-thick shoulder.
      if (pile.estimated && (c < pile.flatLo + 2 || c >= pile.flatHi - 2)) {
        cy += Math.max(0, 1.65 - heightAt(c) * 0.48);
      }
      if (open) {
        const prevX = (c - 0.5) * pitch;
        rim.quadraticCurveTo(prevX, prevY, (prevX + cx) / 2, (prevY + cy) / 2);
        rim.lineTo(cx, cy);
      } else {
        rim.moveTo(cx, cy);
        open = true;
      }
      prevY = cy;
    }
  }
  if (pile.estimated && pile.powderLo < pile.supportLo && total > .5) {
    taperedDockLip(body, pile, false);
    taperedDockLip(body, pile, true);
  }
  return { body, rim, total, segs: segs.length, coverage, ridge, peak, first: segs[0]?.[0], last: segs[segs.length - 1]?.[1] };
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
    const glow = bulb.glow || 0;
    const size = (1 + (tw.scale - 1) * 0.6 + glow * 0.52) * bulbScale;
    const color = bulb.echo > 0.25 ? "#FFE6AD" : glow > 0.32 ? colors[(ci + 1) % colors.length] : colors[ci];
    drawBulb(ctx, atlas, bulb.x, bulb.y, color, tw.alpha + glow * 0.6, size, swing + idle + (bulb.gust || 0));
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

// The three knitted silhouettes double as the try-on samples. Draw at the
// original 15 px head radius; no textures, offscreen surface or frame cache.
const OUTFIT_COLORS = ["#CB2B3F", "#92522E", "#25846E"];
const OUTFIT_NAMES = ["圣诞", "麋鹿", "奶蛙"];
function bead(ctx, x, y, r, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function cap(ctx, x, y, style, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (style === 0) {
    // A soft bent tip, ribbed cuff and a separate bobble.
    ctx.beginPath();
    ctx.moveTo(-15, 0);
    ctx.bezierCurveTo(-12, -20, 1, -26, 13, -17);
    ctx.quadraticCurveTo(19, -14, 22, -6);
    ctx.lineTo(11, -10);
    ctx.quadraticCurveTo(13, -6, 14, 0);
    ctx.closePath();
    ctx.fillStyle = "#DB293E";
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = "#8B1F36";
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-10, -5);
    ctx.quadraticCurveTo(-7, -16, 2, -16);
    ctx.strokeStyle = "#FF6C64";
    ctx.lineWidth = 2.6;
    ctx.stroke();
    bead(ctx, 21, -6, 5, "#C3D0E4");
    bead(ctx, 21, -7, 4.4, "#FFF8EB");
  } else {
    if (style === 1) {
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.scale(side, 1);
        ctx.beginPath();
        ctx.moveTo(8, -5);
        ctx.quadraticCurveTo(19, -12, 17, -22);
        ctx.moveTo(16, -13);
        ctx.quadraticCurveTo(23, -15, 23, -20);
        ctx.moveTo(13, -11);
        ctx.lineTo(11, -17);
        ctx.strokeStyle = "#673A27";
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.strokeStyle = "#D79554";
        ctx.lineWidth = 2.1;
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.fillStyle = style === 1 ? "#C78343" : "#4DBE94";
    roundRect(ctx, -15, -14, 30, 17, 8);
    ctx.fill();
    if (style === 2) {
      for (const side of [-1, 1]) {
        const eye = side * 9;
        bead(ctx, eye, -13, 6.7, "#2C876C");
        bead(ctx, eye, -14, 6.1, "#78D7A4");
        bead(ctx, eye, -14, 3.8, "#FFFDE7");
        bead(ctx, eye, -14, 2.4, "#183D36");
        bead(ctx, eye - 0.7, -14.8, 0.75, "#FFFFFF");
        bead(ctx, side * 10, -6.4, 1.8, "#FFAA8E");
      }
      ctx.beginPath();
      ctx.moveTo(-4, -8);
      ctx.quadraticCurveTo(0, -4, 4, -8);
      ctx.strokeStyle = "#235A4E";
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else {
      for (const i of [-1, 0, 1]) bead(ctx, i * 6, -8.5, 1.5, "#FFE5B2");
    }
  }
  roundRect(ctx, -16, -4, 32, 7, 3.5);
  ctx.fillStyle = "#ADBBD5";
  ctx.fill();
  roundRect(ctx, -16, -5, 32, 6, 3);
  ctx.fillStyle = "#FFF7E6";
  ctx.fill();
  for (let i = -12; i <= 12; i += 4) {
    ctx.fillStyle = "#E8DACA";
    ctx.fillRect(i, -4, 0.9, 4);
  }
  ctx.restore();
}

function drawWorkshop(ctx, atlas, scene) {
  const w = scene.workshop;
  if (!w.visible || scene.fullscreenActive) return;
  const x = w.x - 91, y = w.floor;
  const choose = w.stage === 3;
  const { centers } = w;
  const ready = w.progress === 1;
  const playing = scene.config.interactiveMode;
  const aligned = w.carry && scene.onWorkshopTarget(w.carry.x, w.carry.y);
  const still = scene.lightRendering;
  const idle = scene.t - w.last > 8 && w.hover < 0;
  ctx.save();
  if (idle) ctx.globalAlpha = 0.7;
  if (choose) {
    drawSnowman(ctx, atlas, w.parts, w.hover);
  } else {
    for (let i = 0; i < 3; i++) {
      const r = WORKSHOP_RADII[i], cy = centers[i];
      if (i < w.stage) {
        drawBall(ctx, atlas, x, cy, r, 0, 1);
        continue;
      }
      bead(ctx, x, cy, r, "rgba(26, 58, 75, 0.46)");
      ctx.strokeStyle = i === w.stage ? (aligned ? "#8AFFCB" : "#FFDA87") : "#CBE5EE";
      ctx.lineWidth = i === w.stage ? 1.6 : 1;
      ctx.setLineDash([3, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (i === w.stage) {
        ctx.drawImage(atlas.glintGlow, x - 18, cy - 18, 36, 36);
        ctx.save();
        ctx.translate(x, cy);
        starPath(ctx, 7, 3.3);
        ctx.fillStyle = "#FFF5B6";
        ctx.fill();
        ctx.restore();
      }
    }
  }
  // Enamel sign doubles as a snow track. All input stays click-through.
  const cx = w.x + 45;
  ctx.translate(cx, y - 6);
  roundRect(ctx, -91, -84, 182, 82, 14);
  ctx.fillStyle = "#132933";
  ctx.fill();
  roundRect(ctx, -91, -86, 182, 80, 14);
  ctx.fillStyle = "#17473E";
  ctx.fill();
  ctx.strokeStyle = "#FFDC9E";
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = "#FFF4D9";
  ctx.font = '600 12px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (choose) {
    ctx.fillText(playing ? "悬停试戴 · 点击选定" : "回面板点「继续」", 0, -71);
    for (let i = 0; i < 3; i++) {
      const dx = (i - 1) * 56;
      const active = w.hover === i;
      roundRect(ctx, dx - 23, -54, 46, 44, 10);
      ctx.fillStyle = active ? "#FEECBF" : "#DCEBE5";
      ctx.fill();
      cap(ctx, dx, -32, i, 0.8);
      ctx.fillStyle = "#20483F";
      ctx.fillText(OUTFIT_NAMES[i], dx, -19);
      if (active) {
        ctx.fillStyle = "#D5453E";
        roundRect(ctx, dx - 18, -13, 36, 2, 1);
        ctx.fill();
      }
    }
  } else {
    const bonus = scene.t - w.assist < 1.1;
    const instruction = !playing ? "回面板点「继续」"
      : aligned ? "松开叠好" : w.carry ? "拖到金星处松开"
        : ready ? (scene.press ? "松开再抓雪球" : "抓起雪球拖到星星")
          : bonus ? "落雪助力 · 按住滚" : "左键按住左右滚";
    ctx.fillText(instruction, -22, -71);
    for (let i = 0; i < 3; i++) {
      const dx = 40 + i * 15;
      ctx.save();
      ctx.translate(dx, -71);
      starPath(ctx, 6, 3.3);
      ctx.fillStyle = i < w.stage ? "#FFD26B" : "#265C4C";
      ctx.fill();
      ctx.strokeStyle = "#FFF0B7";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
    const nudge = still || idle || !playing ? 0 : 2 * Math.sin(scene.t * 4);
    if (!ready) for (const d of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(d * (66 + nudge), -40);
      ctx.lineTo(d * (72 + nudge), -34);
      ctx.lineTo(d * (66 + nudge), -28);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#FFDF9F";
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(-86, -10);
    ctx.bezierCurveTo(-60, -21, -42, -9, -14, -14);
    ctx.bezierCurveTo(24, -19, 51, -9, 86, -13);
    ctx.quadraticCurveTo(82, -3, 66, -4);
    ctx.lineTo(-69, -4);
    ctx.quadraticCurveTo(-81, -3, -86, -10);
    ctx.fillStyle = "#E0F0FF";
    ctx.fill();
    if (w.progress > 0) {
      roundRect(ctx, -72, -11, w.progress * 144, 4, 2);
      ctx.fillStyle = "#DF8B23";
      ctx.fill();
    }
    const r = 7 + (WORKSHOP_RADII[w.stage] - 7) * Math.sqrt(w.progress);
    const bx = w.carry ? w.carry.x - cx : w.u - 45;
    const by = w.carry ? w.carry.y - y + 6 : -12 - r;
    drawBall(ctx, atlas, bx, by, r, w.roll, 1);
    if (ready) {
      ctx.beginPath();
      ctx.arc(bx, by, r + 1, 0, Math.PI * 2);
      ctx.strokeStyle = aligned ? "#75E8AB" : "#FFCE68";
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Classic three-ball snowman, parts as {x, y, r, rot, pop}. Proportions: centre gap = rb + 0.82·rm. */
export function drawSnowman(ctx, atlas, parts, outfit = parts[0].outfit) {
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
    ctx.fillStyle = OUTFIT_COLORS[outfit] || "#D1292E";
    ctx.fill();
    ctx.fillStyle = outfit == null ? "#A81E23" : "#FFDD83";
    ctx.fillRect(-rh * 0.92 + rh * 0.3, -rh * 0.18, rh * 0.12, rh * 0.36);
    ctx.fillRect(-rh * 0.92 + rh * 0.9, -rh * 0.18, rh * 0.12, rh * 0.36);
    ctx.fillStyle = OUTFIT_COLORS[outfit] || "#D1292E";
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
    if (outfit != null) {
      bead(ctx, x - rh * 0.58, yh + rh * 0.1, 2.3, "#FFA598");
      bead(ctx, x + rh * 0.58, yh + rh * 0.1, 2.3, "#FFA598");
      bead(ctx, x + 4, neckY + 3, 3.2, "#CB772B");
      bead(ctx, x + 4, neckY + 2, 2.7, "#FFDA73");
      bead(ctx, x + 3, neckY + 1, 1, "#FFF3C9");
    }
    if (outfit !== 1) {
      ctx.fillStyle = "#F58521";
      ctx.beginPath();
      ctx.moveTo(x + rh * 0.08, yh - rh * 0.02);
      ctx.lineTo(x + rh * 0.95, yh + rh * 0.1);
      ctx.lineTo(x + rh * 0.06, yh + rh * 0.2);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = "#141414";
    for (let i = 0; i < 5; i++) {
      const a = Math.PI * (0.22 + i * 0.14);
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * rh * 0.42, yh + rh * 0.12 + Math.sin(a) * rh * 0.3, Math.max(0.7, rh * 0.06), 0, Math.PI * 2);
      ctx.fill();
    }
    if (outfit != null) {
      if (outfit === 1) {
        bead(ctx, x, yh + 1, 3.6, "#CB2B3F");
        bead(ctx, x - 1, yh, 1.2, "#FFC1A8");
      }
      if (outfit >= 0) cap(ctx, x, yh - rh * 0.65, outfit, rh / 15);
      ctx.restore();
      return;
    }
    ctx.fillStyle = "#242424";
    roundRect(ctx, x - rh * 0.68, yh - rh * 1.62, rh * 1.36, rh * 0.84, 2);
    ctx.fill();
    roundRect(ctx, x - rh * 1.05, yh - rh * 0.86, rh * 2.1, rh * 0.2, rh * 0.1);
    ctx.fill();
    ctx.fillStyle = OUTFIT_COLORS[outfit] || "#D1292E";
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
  const age = t - (tree.ringAt ?? -10);
  const echo = age > 0 && age < 1.4 ? Math.sin(age * Math.PI / 1.4) : 0;
  if (echo) ctx.drawImage(atlas.glintGlow, -32, -126, 64, 64);
  const breathe = 1.04 + 0.05 * Math.sin(t * 1.6) + echo * 0.46;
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
    // The visible present lifts out of the sack and becomes the first
    // falling parcel. No second decorative duplicate after release.
    if (!flight.sent) {
      const lift = flight.release && flight.batchSize ? clamp(1 - (flight.release.at - flight.age) / .36, 0, 1) : 0;
      const side = 14 + 28 * lift;
      const gift = flight.release ? flight.variant % 4 : 3;
      ctx.drawImage(atlas.gifts[gift], -126 - side / 2, -28 - 6 * lift - side / 2, side, side);
    }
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

// The three little façades are baked only when the first parcel opens.
// At 2x DPR the whole strip is ~0.31 MiB; discard it on the last frame.
function nightBuildings(atlas) {
  const [sheet, p] = atlas._canvas(228, 88);
  const ink = "#203849", cream = "#FFFAEB", gold = "#FFC468", red = "#B93947";
  const box = (x, y, w, h, color, r = 1.5) => {
    roundRect(p, x, y, w, h, r);
    p.fillStyle = color;
    p.fill();
  };
  const line = (x1, y1, x2, y2, color, width) => {
    p.strokeStyle = color;
    p.lineWidth = width;
    p.beginPath();
    p.moveTo(x1, y1);
    p.lineTo(x2, y2);
    p.stroke();
  };
  const pane = (x, y) => {
    box(x - 5.2, y - 6, 10.4, 12, ink);
    box(x - 3.8, y - 5, 7.6, 9.6, gold);
    line(x, y - 5, x, y + 4, "#82422C", 1.1);
    line(x - 4, y - 1, x + 4, y - 1, "#82422C", 1.1);
    box(x - 6, y + 4, 12, 2.3, cream);
  };
  p.lineCap = "round";
  p.lineJoin = "round";
  for (let i = 0; i < 3; i++) {
    p.save();
    p.translate(38 + i * 76, 83);
    const tower = i === 1, mail = i === 2;
    const arch = tower ? 17 : 25, wall = tower ? 43 : 26;
    const peak = tower ? 64 : mail ? 41 : 47;
    const coat = [red, "#255568", "#367665"][i];
    box(-32, -4, 64, 6, "#ABC9DE", 3);
    box(-30, -6, 60, 6, cream, 3);
    if (!tower) {
      box(11, -47, 8, 20, ink);
      box(12, -46, 5.7, 16, "#B95737");
      box(9, -49, 12, 4, cream);
    }
    box(-arch, -wall, 2 * arch, wall - 2, ink);
    box(-arch + 1.5, -wall + 1, 2 * arch - 3, wall - 4, coat);
    for (let y = -wall + 3; y < -4; y += 4) line(-arch + 2, y, arch - 2, y, "#10263633", 1);
    p.beginPath();
    p.moveTo(-arch - 3, -wall + 1);
    p.lineTo(0, -peak);
    p.lineTo(arch + 3, -wall + 1);
    p.closePath();
    p.fillStyle = tower ? "#253B50" : coat;
    p.fill();
    for (const side of [-1, 1]) {
      const eave = (arch + 4) * side;
      line(eave, -wall + 2, 0, -peak + 1, ink, 9);
      line(eave, -wall, 0, -peak, "#B8DBE9", 6);
      line(eave, -wall - 2, 0, -peak - 2, cream, 5);
    }
    if (tower) {
      box(-22, -20, 44, 5, ink);
      box(-22, -21, 44, 3, cream);
      bead(p, 0, -33, 11.3, ink);
      bead(p, 0, -33, 9.7, "#FFE1A1");
      bead(p, 0, -33, 8, cream);
      for (let k = 0; k < 12; k++) bead(p, Math.sin(k * Math.PI / 6) * 7, -33 + Math.cos(k * Math.PI / 6) * 7, 0.63, ink);
      line(0, -33, 0, -38, ink, 1.7);
      line(0, -33, 4, -30, ink, 1.6);
      line(0, -66, 0, -74, "#CAA668", 1.8);
      p.translate(0, -73);
      starPath(p, 6, 3);
      p.fillStyle = gold;
      p.fill();
      p.strokeStyle = "#A36B36";
      p.lineWidth = 0.8;
      p.stroke();
      p.translate(0, 73);
      pane(-7, -11);
      pane(7, -11);
    } else {
      pane(-15, -13);
      pane(15, -13);
      box(-7, -20, 14, 18, cream, 4);
      box(-5, -18, 10, 16, mail ? red : "#194557", 3);
      bead(p, 3, -9, 1, gold);
      if (mail) {
        box(-8, -32, 16, 10, "#FFEBBE");
        line(-7, -31, 0, -26, red, 1.4);
        line(0, -26, 7, -31, red, 1.4);
        box(23, -12, 2.5, 10, ink);
        box(19, -17, 12, 9, red, 3);
        box(18, -18, 14, 3, cream);
        line(22, -13, 28, -13, ink, 1.5);
      } else {
        bead(p, 0, -30, 6.3, "#F6E7C9");
        bead(p, 0, -30, 5, "#267061");
        bead(p, 0, -30, 2.5, coat);
        bead(p, 0, -26, 1.8, gold);
        for (const d of [-1, 1]) {
          line(d * 22, -23, d * 22, -4, cream, 2.2);
          for (let q = 0; q < 4; q++) line(d * 21, -7 - q * 4, d * 23, -9 - q * 4, red, 1.3);
        }
      }
    }
    for (let j = -2; j <= 2; j++) bead(p, j * 12, -2.5, 2.8, cream);
    p.restore();
  }
  return sheet;
}

function drawStation(ctx, atlas, sheet, s, n) {
  const elapsed = n.age - s.openAt;
  const ring = s.ringAt == null ? 10 : n.age - s.ringAt;
  const spread = n.still ? 1 : Math.min(1, elapsed / 0.55);
  const pop = 1 - (1 - spread) ** 3 + 0.08 * Math.sin(spread * Math.PI);
  const alpha = Math.min(1, 24 - n.age);
  ctx.save();
  // Keep even the animated glow above the title bar on a bare ledge.
  ctx.translate(s.x, s.y - 3);
  ctx.scale(pop, pop);
  ctx.globalAlpha = alpha;
  ctx.drawImage(sheet, s.kind * sheet.width / 3, 0, sheet.width / 3, sheet.height, -38, -83, 76, 88);
  const tower = s.kind === 1;
  const heat = n.still ? 0.75 : 0.7 + 0.14 * Math.sin(3 * n.age + s.x);
  for (const sign of [-1, 1]) {
    const p = sign * (tower ? 7 : 15);
    ctx.globalAlpha = alpha * heat * (n.still ? 1 : clamp((elapsed - (sign + 1) * 0.13) * 4, 0, 1));
    ctx.drawImage(atlas.glintGlow, p - 16, -31, 32, 32);
  }
  if (tower) {
    ctx.globalAlpha = alpha;
    ctx.drawImage(atlas.glintGlow, -15, -88, 30, 30);
  } else if (!n.still) {
    // A looping three-puff chimney, no extra simulator particles.
    for (let i = 0; i < 3; i++) {
      const u = (n.age * 0.53 + i / 3) % 1;
      ctx.globalAlpha = alpha * 0.7 * (1 - u);
      const r = 3.5 + 5 * u;
      ctx.drawImage(atlas.softFlake, 15 + u * 11 - r, -50 - 24 * u - r, r * 2, r * 2);
    }
  }
  if (!n.still && ring >= 0 && ring < 1.2) {
    ctx.globalAlpha = (1 - ring / 1.2) * alpha;
    for (let i = 0; i < 7; i++) {
      const angle = Math.PI * (i / 8 + 0.125);
      const r = 28 + 36 * ring;
      const x = Math.cos(angle) * r, y = -17 - Math.sin(angle) * r;
      ctx.drawImage(atlas.star, x - 5, y - 5, 10, 10);
    }
  }
  ctx.restore();
}

function drawParachute(ctx, gift) {
  const u = gift.age / gift.descent;
  if (u > 0.98) return;
  ctx.save();
  ctx.translate(gift.x, gift.y - 10);
  ctx.rotate(gift.rot);
  ctx.scale(1, Math.min(1, u * 8, (1 - u) * 6));
  ctx.strokeStyle = "#F2D19E";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-21, -22);
  ctx.lineTo(0, 0);
  ctx.lineTo(21, -22);
  ctx.stroke();
  for (let i = 0; i < 5; i++) {
    const a = -21 + i * 8.4, b = a + 8.4;
    ctx.beginPath();
    ctx.moveTo(a, -22);
    ctx.quadraticCurveTo(a * 0.88, -38, 0, -38);
    ctx.quadraticCurveTo(b * 0.88, -38, b, -22);
    ctx.quadraticCurveTo((a + b) / 2, -17, a, -22);
    ctx.fillStyle = i % 2 ? "#FFF4D2" : "#BC3448";
    ctx.fill();
    ctx.strokeStyle = "#6B383B";
    ctx.lineWidth = 0.65;
    ctx.stroke();
  }
  ctx.restore();
}

export function drawGift(ctx, atlas, gift, scale = 0.8) {
  if (gift.delivery && gift.opened == null) {
    if (!gift.landed) drawParachute(ctx, gift);
    else ctx.drawImage(atlas.glintGlow, gift.x - 17, gift.y - 34, 34, 34);
  }
  const fade = gift.opened != null ? clamp(gift.opened / 0.9, 0, 1) : clamp(gift.fade || 0, 0, 1);
  if (fade >= 1) return;
  const variant = (gift.variant || 0) % 4;
  const hh = (GIFT_SIZES[variant][1] / 2) * scale;
  const k = scale * (gift.opened != null ? 1 + fade * 0.5 : 1);
  ctx.save();
  ctx.translate(gift.x, gift.y - hh - (gift.delivery ? 2 : 0));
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
      case "leaf":
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = "#74E1AD";
        ctx.beginPath();
        ctx.moveTo(-s * 1.45, 0);
        ctx.quadraticCurveTo(0, -s * 1.55, s * 1.45, 0);
        ctx.quadraticCurveTo(0, s * 1.55, -s * 1.45, 0);
        ctx.fill();
        ctx.fillStyle = "#237B62";
        ctx.fillRect(-s, -0.4, s * 1.4, 0.8);
        ctx.restore();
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
    this._tuftRows = new WeakMap();
    this._front = [];
    this._clip = [];
    this.lastDrawMs = 0;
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

  releaseLedgeStrip() {
    if (this._ledgeStrip) {
      this._ledgeStrip.sheet.width = 0;
      this._ledgeStrip = null;
    }
  }

  // WebView2 can retain large GPU path masks for rapidly changing, dense
  // ridges. Rasterize qualifying ledges into one software strip at native
  // pixel scale; never resize to a window's moving bounds. 4 MiB maximum.
  _ledgeBand(surf, entry, ox, oy) {
    if (this.engine.platform !== "windows" ||
        surf.kind === "ground" || entry.peak > surf.pile.maxH ||
        // A nearly flat subpixel rim is sensitive to software/GPU AA rules.
        entry.total < 0.75 * entry.coverage ||
        ((entry.coverage < 160 || entry.ridge < 88) &&
         (!this._clip.length || surf.pile.n < 384 || entry.coverage < 32 || entry.ridge < 16)) ||
        !this.ctx.canvas || typeof OffscreenCanvas !== "function") return null;
    const d = this.d;
    // Keep fractional clipping on the original path. Integer-aligned foreground
    // edges clip the completed band exactly once with no extra edge coverage.
    for (const r of this._clip) {
      if (!Number.isInteger((r.x - this.originX) * d) || !Number.isInteger((r.x + r.w - this.originX) * d) ||
          !Number.isInteger(r.y * d) || !Number.isInteger((r.y + r.h) * d)) return null;
    }
    const width = this.ctx.canvas.width;
    const height = Math.ceil((surf.pile.maxH + 7) * d) + 8;
    if (!width || width > 8192 || width * height > 1048576) return null;
    // Integer translation retains fractional DPR and the original AA phase.
    const y = Math.max(0, 4 * Math.floor(((oy - surf.pile.maxH - 3) * d - 2) / 4));
    const x = Math.max(0, Math.floor((ox + entry.first * surf.pile.pitch - this.originX) * d) - 4);
    const right = Math.min(width, Math.ceil((ox + (entry.last + 1) * surf.pile.pitch - this.originX) * d) + 4);
    if (x >= right || y >= this.ctx.canvas.height) return null;
    let strip = this._ledgeStrip;
    if (!strip || strip.sheet.width !== width || strip.sheet.height < height) {
      this.releaseLedgeStrip();
      try {
        const sheet = new OffscreenCanvas(width, height);
        const g = sheet.getContext("2d", { willReadFrequently: true });
        if (!g) return null;
        strip = this._ledgeStrip = { sheet, g };
      } catch {
        return null;
      }
    }
    const { sheet, g } = strip;
    if (g.isContextLost?.()) return null;
    const w = right - x;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(x, 0, w, height);
    g.setTransform(d, 0, 0, d, -this.originX * d, -y);
    return { sheet, g, x, y, w, height };
  }

  drawPile(surf) {
    const pile = surf.pile;
    const entry = this._pilePaths(pile);
    if (entry.total < 0.5 || !entry.body) return;
    const ctx = this.ctx;
    const { shade, body } = this._gradients();
    const ox = surf.x + (surf.inset || 0);
    const oy = surf.topY;
    const trace = (ctx) => {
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
    const paint = () => {
      const band = this._ledgeBand(surf, entry, ox, oy);
      if (!band) {
        trace(ctx);
        return;
      }
      trace(band.g);
      const { sheet, x, y, w, height } = band;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sheet, x, 0, w, height, x, y, w, height);
      ctx.restore();
    };
    const z = this.engine.pileZ(surf);
    this.withFront(z, ox, oy - pile.maxH * 2.6, ox + pile.n * pile.pitch, oy + 3 + (pile.maxDrop || 0), paint);
  }

  drawFlakes(layer, band = 0) {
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
      // A full side covers even a rotated crystal's half-diagonal.
      if (band && f.y + s + 2 < band) continue;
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

  drawClumps(band = 0) {
    const ctx = this.ctx;
    const sprite = this.atlas.clump;
    for (const c of this.engine.clumps) {
      const s = Math.max(2.4, (c.size || 3) * 1.5);
      if (band && c.y + s + 2 < band) continue;
      if (c.ledge || c.windowPowder) {
        // One blit, same bounds and physics. Keep the row across array
        // compaction and both Mac clip bands, without retaining dead tufts.
        let row = this._tuftRows.get(c);
        if (row === undefined) {
          row = Math.abs(Math.floor(c.x * 47 + c.y * 37 + c.vx * 17)) % TUFT_ROWS;
          this._tuftRows.set(c, row);
        }
        const frame = clamp(Math.floor((c.vy + 55) / 48), 0, TUFT_FRAMES - 1);
        ctx.drawImage(this.atlas.ledgePowder, frame * TUFT_PX, row * TUFT_PX, TUFT_PX, TUFT_PX,
          c.x - s, c.y - s, s * 2, s * 2);
        continue;
      }
      ctx.drawImage(sprite, c.x - s, c.y - s, s * 2, s * 2);
    }
  }

  drawGarlands(band = 0) {
    const engine = this.engine;
    if (!engine.garlands.length) return;
    const palette = GARLAND_PALETTES[engine.config.garlandPreset] || GARLAND_PALETTES[0];
    for (const g of engine.garlands) {
      const spec = g.spec;
      // Conservative overhang for the swinging, enlarged glow sprite.
      if (band && spec.y0 + spec.sag + 128 < band) continue;
      const x0 = spec.offsetX;
      const x1 = x0 + g.width;
      this.withFront(g.z, x0 - 10, spec.y0 - 10, x1 + 10, spec.y0 + spec.sag + 28, () => {
        const twinkle = engine.reducedMotion ? 0 : engine.config.garlandTwinkle;
        drawGarland(this.ctx, this.atlas, g, palette, engine.t, twinkle, g.winId == null ? 1.12 : 0.68);
      });
    }
  }

  drawTrees() {
    const { config, reducedMotion, t } = this.engine;
    const palette = GARLAND_PALETTES[config.garlandPreset] || GARLAND_PALETTES[0];
    const clock = reducedMotion || !config.garlandTwinkle ? 0 : t;
    for (const tree of this.engine.trees) {
      const z = tree.state === "rest" || tree.state === "removing" ? this.engine.itemZ(tree) : -Infinity;
      const s = tree.scale;
      // Include the lit star, sway, pop and removal spin, not only the trunk.
      const extent = 160 * s;
      this.withFront(z, tree.x - extent, tree.y - extent, tree.x + extent, tree.y + extent,
        () => drawTree(this.ctx, this.atlas, tree, clock, palette));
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
      const z = ball.resting ? engine.itemZ(ball) : -Infinity;
      this.withFront(z, ball.x - ball.r, ball.y - ball.r, ball.x + ball.r, ball.y + ball.r, () => {
        drawBall(this.ctx, this.atlas, ball.x, ball.y, ball.r, ball.rot, popScale(ball.pop ?? 1));
      });
    }
    if (engine.drag?.kind === "ball") {
      const b = engine.drag.target;
      const lower = engine.stackTarget(b);
      if (lower) {
        this.ctx.save();
        this.ctx.beginPath();
        this.ctx.arc(lower.x, stackedY(lower, b), b.r + 2, 0, Math.PI * 2);
        this.ctx.strokeStyle = "#FECE68";
        this.ctx.lineWidth = 1.8;
        this.ctx.setLineDash([3, 3]);
        this.ctx.stroke();
        this.ctx.restore();
      }
    }
    for (const parts of groups.values()) {
      parts.sort((a, b) => b.y - a.y);
      const base = parts[0];
      const z = base.resting || base.on ? engine.itemZ(base) : -Infinity;
      const top = parts[parts.length - 1];
      if (engine.workshopVisible && base.outfit != null && Math.abs(base.x - (engine.workshop.x - 91)) < 56 &&
          Math.abs(base.y + base.r - engine.workshop.floor) < 90) continue;
      this.withFront(z, base.x - base.r - 30, top.y - top.r * (base.outfit == null ? 2 : 2.6), base.x + base.r + 30, base.y + base.r, () => {
        if (parts.length >= 3) drawSnowman(this.ctx, this.atlas, parts);
        else for (const p of parts) drawBall(this.ctx, this.atlas, p.x, p.y, p.r, p.rot, popScale(p.pop ?? 1));
      });
    }
  }

  drawSnowTown() {
    const n = this.engine.night;
    if (!n) {
      this._town = null;
      return;
    }
    for (const s of n.stops) {
      if (!s.live || s.openAt == null || s.swept) continue;
      this._town ??= nightBuildings(this.atlas);
      this.withFront(s.z, s.x - 84, s.y - 98, s.x + 84, s.y + 5,
        () => drawStation(this.ctx, this.atlas, this._town, s, n));
    }
  }

  drawGifts() {
    for (const gift of this.engine.gifts) {
      if (gift.delivery && (!gift.delivery.live || gift.opened != null)) continue;
      const z = gift.site || gift.delivery || gift.landed ? this.engine.itemZ(gift) : -Infinity;
      const radius = gift.delivery ? 34 : 16;
      this.withFront(z, gift.x - radius, gift.y - (gift.delivery ? 64 : 26), gift.x + radius, gift.y + 2,
        () => drawGift(this.ctx, this.atlas, gift, gift.delivery ? 1.15 : 0.8));
    }
  }

  drawPlows() {
    const engine = this.engine;
    const ctx = this.ctx;
    for (const plow of engine.plows) {
      const s = plow.scale;
      const bx0 = plow.x - 80 * s;
      const bx1 = plow.x + 50 * s;
      const by0 = plow.y - (plow.tip == null ? 61 : 110) * s;
      const by1 = plow.y + 6;
      const paint = () => drawPlow(ctx, this.atlas, plow, engine.t);
      const z = engine.itemZ(plow);
      this.withFront(z, bx0, by0, bx1, by1, paint);
    }
    if (!engine.sprays.length) return;
    const spray = () => drawParticles(ctx, this.atlas, engine.sprays);
    if (engine.platform === "windows") this.withFront(Infinity, 0, 0, engine.screenW, engine.screenH, spray);
    else spray();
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

  drawDockGroundCorners() {
    const e = this.engine, m = e.dockGroundCorners, g = e.ground;
    if (!m || !g) return;
    const { left, right, floor, r, width, openLeft, openRight } = m;
    const hasPowder = edge => {
      const p = g.pile, i = Math.floor(edge / p.pitch);
      for (let j = Math.max(0, i - 1); j <= Math.min(p.n - 1, i + 1); j++) {
        if (!p.occ[j] && p.h[j] > .25) return true;
      }
      return false;
    };
    const l = openLeft && hasPowder(left);
    const rr = openRight && hasPowder(right);
    if (!l && !rr) return;
    const c = this.ctx, base = floor - r;
    const end = Math.acos(1 - width / r);
    // This clip is an extra pass ONLY for the existing ground silhouette.
    // Do not open these notches in the global mask for sprites or input.
    c.save();
    c.beginPath();
    if (l) {
      c.moveTo(left, base);
      c.arc(left + r, base, r, Math.PI, Math.PI - end, true);
      c.lineTo(left + width, e.screenH);
      c.lineTo(left, e.screenH);
      c.closePath();
    }
    if (rr) {
      c.moveTo(right, base);
      c.arc(right - r, base, r, 0, end);
      c.lineTo(right - width, e.screenH);
      c.lineTo(right, e.screenH);
      c.closePath();
    }
    c.clip();
    this.drawPile(g);
    c.restore();
  }

  draw() {
    const t0 = typeof performance !== "undefined" ? performance.now() : 0;
    const engine = this.engine;
    this.clear();
    // Icon columns are physically outside the backing canvas, so no horizontal clip is needed.
    const shelf = engine.shelfMask;
    // WebKit makes every sprite pay for a full-screen curved clip. Keep
    // the original per-stroke arc only in a shallow device-aligned band.
    const cut = engine.platform === "macos" && shelf && engine.dock?.contactRadius > 0
      ? Math.floor((shelf.y - 16) * this.d) / this.d : 0;
    const band = cut > engine.workAreaTop ? cut : 0;
    const clipped = engine.workAreaTop > 0 || shelf;
    if (clipped) {
      const ctx = this.ctx;
      ctx.save();
      ctx.beginPath();
      // A full-width bottom taskbar ending on a device pixel leaves a single
      // rectangle. Keep the true cutout for floating Docks and fractional edges.
      if (shelf && !engine.dock?.contactRadius && shelf.x === 0 && shelf.w >= engine.screenW &&
          shelf.y + shelf.h >= engine.screenH && Number.isInteger(shelf.y * this.d)) {
        ctx.rect(0, engine.workAreaTop, engine.screenW, Math.max(0, shelf.y - engine.workAreaTop));
        ctx.clip();
      } else {
        const top = band || engine.workAreaTop;
        ctx.rect(0, top, engine.screenW, engine.screenH - top);
        if (shelf) {
          const y = Math.max(shelf.y, engine.workAreaTop);
          const h = shelf.y + shelf.h - y;
          if (h > 0) ctx.rect(shelf.x, y, shelf.w, h);
          // Open only the air above a visible arc. The same radius clips
          // *all* layers (including the translated contact shadow). A side
          // cut by another display must not acquire a new corner here.
          // Input and this shared paint mask keep the full lower rectangle.
          const dock = engine.dock, r = dock?.contactRadius;
          if (r > 0 && h >= r && y === dock.topY) {
            const x = shelf.x, right = x + shelf.w;
            const angle = Math.PI / 3, stop = y + r / 2;
            if (x === dock.x && x + r <= right) {
              ctx.moveTo(x, y);
              ctx.arc(x + r, y + r, r, -Math.PI / 2, -Math.PI / 2 - angle, true);
              ctx.lineTo(x, stop);
              ctx.closePath();
            }
            if (Math.abs(right - (dock.x + dock.w)) < 1e-6 && right - r >= x) {
              ctx.moveTo(right, y);
              ctx.arc(right - r, y + r, r, -Math.PI / 2, -Math.PI / 2 + angle);
              ctx.lineTo(right, stop);
              ctx.closePath();
            }
          }
        }
        ctx.clip("evenodd");
      }
    }
    this._drawLayers(band);
    if (band) {
      // Finish the unmasked area with a rectangular clip only. Adjacent
      // device-pixel tiles have no overlap, so an edge is never blended twice.
      const ctx = this.ctx;
      ctx.restore();
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, engine.workAreaTop, engine.screenW, band - engine.workAreaTop);
      ctx.clip();
      this._drawLayers(0);
    }
    if (clipped) this.ctx.restore();
    this.drawDockGroundCorners();
    this.lastDrawMs = typeof performance !== "undefined" ? performance.now() - t0 : 0;
  }

  _drawLayers(band) {
    const engine = this.engine;
    this.drawFlakes(0, band);
    // A ledge is always the foreground silhouette. Even optional bulbs,
    // sprigs and village doorsteps cannot cover the snow being shaken off.
    this.drawGarlands(band);
    this.drawSnowTown();
    if (engine.ground) this.drawPile(engine.ground);
    for (let i = engine.windows.length - 1; i >= 0; i--) {
      const win = engine.windows[i];
      if (band && win.topY + (win.pile.maxDrop || 0) + 6 < band) continue;
      this.drawPile(win);
    }
    if (engine.dock) this.drawPile(engine.dock);
    if (engine.festival?.scene) drawSnowBuddies(this.ctx, engine.festival.scene);
    this.drawTrees();
    this.drawBalls();
    this.drawGifts();
    this.drawPlows();
    this.drawFlakes(1, band);
    if (engine.meteor) drawMeteor(this.ctx, this.atlas, engine.meteor);
    if (engine.flight?.night) drawSleighTeam(this.ctx, this.atlas, engine.flight, engine.t, engine.trail);
    else if (engine.flight || engine.trail.length) {
      // Ordinary sleigh and its lingering glitter stay behind app windows.
      const y = engine.flight?.y ?? engine.trail[0].y;
      this.withFront(Infinity, 0, y - 84, engine.screenW, y + 84, () => {
        if (engine.flight) drawSleighTeam(this.ctx, this.atlas, engine.flight, engine.t, engine.trail);
        else drawParticles(this.ctx, this.atlas, engine.trail);
      });
    }
    this.drawFlakes(2, band);
    this.drawClumps(band);
    drawParticles(this.ctx, this.atlas, engine.sparks);
    this.drawGlints();
    if (engine.workshopVisible) drawWorkshop(this.ctx, this.atlas, engine);
    if (engine.bowling?.game) paintSnowBowling(this.ctx, engine.bowling.game);
    else if (engine.snowMerge?.game) drawSnowMerge(this.ctx, engine.snowMerge.game);
  }
}

// ---------------------------------------------------------------------------
// Canvas sizing + frame loop (flicker-free contract)
// ---------------------------------------------------------------------------

/** Reallocate the backing store only when (w, h, dpr) really changes. */
export function createCanvasSizer(canvas, ctx, onResize = () => {}) {
  const state = { w: 0, h: 0, dpr: 0, left: 0, activeW: 0, pixelW: 0, pixelH: 0, canvasWidthWrites: 0, canvasHeightWrites: 0 };
  const writeWidth = (pixelW) => {
    if (canvas.width !== pixelW) {
      canvas.width = pixelW;
      state.canvasWidthWrites += 1;
    }
  };
  return {
    state,
    release() {
      if (!state.pixelW) return;
      // A zero-width canvas drops its bitmap. Preserve logical dimensions so
      // restoring the same display never resizes or resets the simulation.
      writeWidth(0);
      state.pixelW = 0;
    },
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
      writeWidth(pixelW);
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
    release: backendGeometry ? sizer.release : null,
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
  let pausedAt = null;
  let running = true;
  let frameId = null;
  const frame = (ts) => {
    if (!running) return;
    frameId = raf(frame);
    metrics.frames += 1;
    // Avoid holding a transparent full-display bitmap throughout a game.
    // Short pauses retain the original canvas; a resume syncs before drawing.
    if (pausedAt !== null && ts - pausedAt >= 3000 && engine.renderingPaused &&
        engine.platform === "windows" && sizer.release) {
      sizer.release();
      renderer.releaseLedgeStrip?.();
      metrics.pausedFrames += 1;
      last = ts;
      return;
    }
    const size = readSize();
    if (sizer.sync(size.w, size.h, size.dpr)) renderer.setView(sizer.state.w, sizer.state.h, sizer.state.dpr, sizer.state.left);
    if (engine.renderingPaused) {
      metrics.pausedFrames += 1;
      if (pausedAt === null) {
        renderer.clear();
        metrics.clears += 1;
        pausedAt = ts;
      }
      last = ts;
      return;
    }
    pausedAt = null;
    if (engine.pendingSurfaceShift) engine.flushSurfaceShift();
    if (!engine.geometryDirty && !gate.shouldDraw(ts, engine.lightRendering)) {
      metrics.skipped += 1;
      return;
    }
    const dt = last ? Math.min(0.05, Math.max(0, (ts - last) / 1000)) : 1 / 60;
    last = ts;
    gate.mark(ts);
    engine.geometryDirty = false;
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
  onGeometry = () => {}, onCaptureLost = () => {}, onDockStroke = () => {}, onDockDrop = () => {},
  onTrailConfig = () => {}, onPointerClick = () => {}, onClearTrail = () => {},
  onAction = action => getEngine()?.trigger(action),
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
      case "surfaceShift":
        if (!initializing) getEngine()?.queueSurfaceShift(payload);
        break;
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
      case "dockStroke":
        onDockStroke(payload);
        break;
      case "dockDrop":
        onDockDrop(payload);
        break;
      case "pointerClick":
        onPointerClick(payload);
        break;
      case "clearTrail":
        onClearTrail();
        break;
      case "action":
        onAction(payload?.action);
        break;
    }
  };
  invoke("subscribe_snow_stream", { channel }).catch(() => {});
  return invoke("snow_get_state").catch(() => null).then((state) => {
    if (!gotConfig && state?.config) applyConfig(state.config);
    const scene = getEngine();
    if (!gotEnv && state?.env) {
      scene?.setEnvironment({ platform: state.env.platform, batterySaverActive: state.env.lowPower, reducedMotion: state.env.reducedMotion });
    }
    // Cached Channel surfaces can arrive before the snapshot provides the platform.
    const cached = state?.surfaces;
    const surfaces = pendingSurfaces && (!cached || pendingSurfaces.tsMs >= cached.tsMs) ? pendingSurfaces : cached;
    initializing = false;
    pendingSurfaces = null;
    if (surfaces) applySurfaces(gotEnv && scene ? { ...surfaces, fullscreenActive: scene.fullscreenActive } : surfaces);
  }).catch(() => {});
}

export function createSnowPointerController(engine, canvas, hover, workshopFeedback = () => {}, leaveMinigames = () => {}) {
  const pointer = { x: 0, y: 0, inside: false };
  let capturedId = null, capturedMerge = false;
  const releaseCapture = () => {
    if (capturedId === null) return;
    const id = capturedId;
    capturedId = null;
    capturedMerge = false;
    try { canvas.releasePointerCapture?.(id); } catch { /* already released */ }
  };
  const syncMinigames = () => {
    const mergeWasClosed = engine.snowMerge?.takeExitRequested();
    const bowlingWasClosed = engine.bowling?.exitRequested;
    if (!mergeWasClosed && !bowlingWasClosed) return;
    if (engine.bowling) engine.bowling.exitRequested = false;
    engine.setConfig({ interactiveMode: false });
    cancel();
    leaveMinigames();
  };
  const stopMinigames = () => { engine.closeMinigames?.(true); syncMinigames(); };
  const cancel = () => {
    engine.snowMerge?.cancel();
    engine.cancelInteraction();
    pointer.inside = false;
    releaseCapture();
    hover.update(false);
  };
  const reportHover = () => {
    hover.update(engine.config.interactiveMode && (capturedMerge || engine.dragging ||
      (pointer.inside && !!engine.hitTest(pointer.x, pointer.y))));
  };
  const move = (x, y, inside = true, buttons, id) => {
    if (inside) engine.festival?.near(x, y);
    // Global pointer packets have no button mask. Never use a delayed hover
    // packet to advance an active DOM drag, or revive it after mouse-up.
    if (capturedId !== null && inside && !engine.blocksInteractionAt(x, y)) {
      if (buttons === undefined || id !== capturedId) return;
      if (!(buttons & 1)) { stopMinigames(); return cancel(); }
    }
    if (!inside || engine.blocksInteractionAt(x, y)) {
      if (capturedId !== null) stopMinigames();
      cancel();
      return;
    }
    Object.assign(pointer, { x, y, inside: true });
    if (capturedMerge) {
      if (!engine.snowMerge.move(engine, x, y, id)) cancel();
    } else {
      engine.pointerMove(x, y);
    }
    syncMinigames();
    // Request native hit testing before the next display frame. Keep the
    // post-draw check too: snow can accumulate under a stationary pointer.
    if (engine.config.interactiveMode && capturedId === null) reportHover();
  };
  return {
    cancel,
    move,
    stopMinigames,
    syncMinigames,
    down(x, y, id, button = 0) {
      if (capturedId !== null || button !== 0) return;
      if (engine.blocksInteractionAt(x, y)) return cancel();
      Object.assign(pointer, { x, y, inside: true });
      const merge = engine.snowMerge?.game;
      const captured = merge ? engine.snowMerge.down(engine, x, y, id, button) : engine.pointerDown(x, y);
      syncMinigames();
      if (captured && engine.config.interactiveMode) {
        capturedMerge = !!merge;
        capturedId = id;
        try {
          canvas.setPointerCapture?.(id);
        } catch { /* capture is best-effort */ }
      }
    },
    up(x, y, id, button = 0) {
      if (capturedId === null || id !== capturedId || button !== 0) return;
      Object.assign(pointer, { x, y, inside: true });
      if (engine.blocksInteractionAt(x, y)) { stopMinigames(); return cancel(); }
      const result = capturedMerge
        ? engine.snowMerge.up(engine, x, y, id, button)
        : engine.pointerUp(x, y);
      releaseCapture();
      syncMinigames();
      if (result === "hat") engine.setConfig({ interactiveMode: false });
      reportHover();
      if (result === "stack" || result === "hat") {
        workshopFeedback(result === "stack" ? "placed" : "completed");
      }
    },
    geometryChanged() {
      if (engine.bowling?.game) engine.bowling.check(engine);
      if (engine.snowMerge?.game) engine.snowMerge.check(engine);
      syncMinigames();
      if (pointer.inside && engine.blocksInteractionAt(pointer.x, pointer.y)) cancel();
    },
    captureLost() {
      if (capturedId !== null || engine.dragging) { stopMinigames(); cancel(); }
    },
    reportHover,
  };
}

/**
 * Passive local gesture. The hit test uses the filled paths that really went to
 * Canvas, not a rectangle, the shadow/rim or a guessed pile height. No pixel
 * reads, native capture, timer or hover IPC. Keep only bounded path references
 * so a press that began on bare glass cannot start collecting later snow.
 */
export function createDockStrokePlayer(e, renderer, clock = Date.now) {
  const history = [];
  let live = null, latest = null, lastId = 0;
  const eligible = () => e.config.enabled && !e.config.interactiveMode && e.config.snowballsEnabled &&
    e.config.snowOnDock && !e.dragging && !e.renderingPaused && !e.fullscreenActive &&
    !e.festival.hidden && !e.festival.incomplete && !e.festival.nativeQuiet &&
    !e.pendingSurfaceShift && e._geometry?.dock?.side === "bottom" && e.dock;
  const reject = () => {
    if (live?.pickup) {
      const { ball, pickup } = live;
      Object.assign(ball, { x: pickup.x, y: pickup.y, rot: pickup.rot, held: false });
    }
    live = null;
    return false;
  };
  const reset = () => { reject(); history.length = 0; latest = null; };
  const loose = (b, d) => b.resting && !b.dead && !b.held && !b.snowmanId &&
    !b.on && b.surfaceId === d.id && !e.balls.some(top => top.on === b && !top.dead);
  const same = (d) => latest && latest.pile === d.pile && latest.x === d.x && latest.y === d.topY;
  const paint = () => {
    const d = eligible();
    if (!d) return reset();
    const now = clock();
    if (!same(d) || now < latest.at || now - latest.at > 160) reset();
    const entry = renderer.cache.get(d.pile);
    const path = entry?.total >= 0.5 && entry.version === d.pile.version ? entry.body : null;
    if (!latest) latest = { x: d.x, y: d.topY, pile: d.pile };
    latest.path = path;
    latest.at = now;
    if (!history.length || now - history[history.length - 1].at >= 80) {
      if (history.length === 21) history.shift();
      // Only balls that were actually there at press time can be lifted.
      const balls = e.balls.filter(b => loose(b, d)).map(b => ({ b, x: b.x, y: b.y, r: b.r }));
      history.push({ at: now, path, balls });
    }
  };
  const inside = (path, x, y) => {
    if (!path) return false;
    const ctx = renderer.ctx;
    ctx.save();
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      return ctx.isPointInPath(path, x - latest.x, y - latest.y);
    } catch { return false; }
    finally { ctx.restore(); }
  };
  const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
  const move = msg => {
    const d = eligible();
    const now = clock();
    if (!msg || !d || !same(d) || now < latest.at || now - latest.at > 160 ||
        !Number.isSafeInteger(msg.id) || !Number.isFinite(msg.tsMs) || !Number.isFinite(msg.downMs) ||
        msg.tsMs < msg.downMs || now < msg.tsMs || now - msg.tsMs > 150 ||
        !point(msg.point) || !Array.isArray(msg.shelf) || msg.shelf.length !== 4 ||
        msg.shelf[0] !== d.x || msg.shelf[1] !== d.topY || msg.shelf[2] !== d.w || msg.shelf[3] !== d.h) return reject();
    const [x, y] = msg.point;
    const { pile } = d;
    if (msg.start) {
      if (msg.id <= lastId || !point(msg.start)) return reject();
      lastId = msg.id;
      const [sx, sy] = msg.start;
      let before = null;
      for (let n = history.length - 1; n >= 0; n--) {
        if (history[n].at <= msg.downMs) { before = history[n]; break; }
      }
      reject();
      if (!before || msg.downMs - before.at > 160 || now - msg.downMs > 1650) return false;
      const hit = e.hitTest(sx, sy);
      if (hit?.kind === "ball") {
        const b = hit.target;
        const visible = p => Math.hypot(sx - p.x, sy - p.y) <= p.r;
        if (!loose(b, d) || !visible(b) || !before.balls.some(p => p.b === b && visible(p)) ||
            Math.hypot(x - sx, y - sy) < 3) return false;
        live = { ball: b, pickup: { x: b.x, y: b.y, rot: b.rot, dx: b.x - sx, dy: b.y - sy } };
      } else {
        const c = Math.floor((sx - d.x) / pile.pitch);
        if (hit || !inside(before.path, sx, sy) || !inside(latest.path, sx, sy) ||
            pile.occ[c] || !(pile.h[c] > 1.5)) return false;
        live = { ball: null, origin: sx };
      }
      Object.assign(live, { id: msg.id, down: msg.downMs, sent: msg.downMs, x: sx, y: sy });
    }
    if (!live || msg.id !== live.id || msg.downMs !== live.down || msg.tsMs < live.sent ||
        msg.tsMs - live.down > 8000 || Math.abs(live.x - x) > 96 ||
        Math.abs(live.y - y) > (live.pickup ? 36 : 12)) return reject();
    const l = Math.min(live.x, x), r = Math.max(live.x, x);
    const top = Math.min(live.y, y), bottom = Math.max(live.y, y);
    const crosses = rect => l < rect.x + rect.w && r >= rect.x && top < rect.y + rect.h && bottom >= rect.y;
    const w = e.workshopVisible && e.workshop;
    const inset = d.cornerRadius ? d.h / 2 : 1;
    if (l < d.x + inset || r >= d.x + d.w - inset || bottom >= d.topY ||
        top < d.topY - (live.pickup ? 6 * BALL_MAX_RADIUS : pile.maxH) || e.blocksInteractionAt(live.x, live.y) || e.blocksInteractionAt(x, y) ||
        e.rects.some(crosses) || e._geometry.interactionExclusions.some(crosses) ||
        (w && crosses({ x: w.x - 140, y: w.floor - 126, w: 280, h: 126 })) ||
        e.plows.some(p => p.surfaceId === d.id) || (!live.ball && !inside(latest.path, x, y))) return reject();
    const c = Math.floor((x - d.x) / pile.pitch);
    if (pile.occ[c] || !(pile.h[c] >= 0) || (!live.ball && !(pile.h[c] > 1.5)) ||
        (live.ball && !e.balls.includes(live.ball))) return reject();
    if (live.pickup) {
      const { ball, pickup } = live;
      if (ball.dead || !ball.resting || ball.surfaceId !== d.id || ball.on || ball.snowmanId) return reject();
      // Keep the shelf's z-order. The ordinary free-play drag would put this
      // ball in front of windows and let delayed hover packets steer it.
      ball.held = true;
      ball.x = x + pickup.dx;
      ball.y = Math.min(y + pickup.dy, d.topY - ball.r);
      ball.rot = pickup.rot + (ball.x - pickup.x) / ball.r;
      if (e.blocksInteractionAt(ball.x, ball.y) || e.isOccluded(ball.x, ball.y, Infinity)) return reject();
      // Snap onto the top ball on approach; commit only on a normal release.
      const lower = e.stackTarget(ball);
      if (lower?.surfaceId === d.id) {
        ball.x = lower.x;
        ball.y = stackedY(lower, ball);
      }
    } else {
      // The native first point may be a vertical lift. On painted snow,
      // keep checking each segment until horizontal travel from down is real.
      if (!live.ball && Math.abs(x - live.origin) < 3) {
        Object.assign(live, { x, y, sent: msg.tsMs });
        return false;
      }
      if (live.ball && Math.abs(x - live.x) < 0.2) return false;
      const ball = e._roll(live.ball ? live.x : live.origin, x, y, live.ball, { surface: d, col: c });
      if (!ball) return reject();
      live.ball = ball;
    }
    live.x = x;
    live.y = y;
    live.sent = msg.tsMs;
    return true;
  };
  const drop = id => {
    if (!live?.pickup || id !== live.id) return false;
    const d = eligible();
    const { ball } = live;
    if (!d || !same(d) || clock() - latest.at > 160 || !e.balls.includes(ball) || ball.dead ||
        !ball.held || !ball.resting || ball.surfaceId !== d.id ||
        e.blocksInteractionAt(ball.x, ball.y) || e.isOccluded(ball.x, ball.y, Infinity)) return reject();
    const target = e.stackTarget(ball);
    live = null;
    if (target?.surfaceId === d.id) {
      e._releaseBall({ target: ball, offX: 0, offY: 0, vx: 0, vy: 0, lastT: e.t }, ball.x, ball.y);
    } else {
      ball.held = false;
      ball.y = d.topY - ball.r;
    }
    return true;
  };
  return { paint, move, drop, reset };
}


function bootSnowScene(canvas, core) {
  canvas.hidden = false;
  const ctx = canvas.getContext("2d", { alpha: true });
  const engine = new SnowEngine({ enabled: true, autoClear: false });
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const updateMotion = () => {
    engine.reducedMotion = motion.matches;
    if (motion.matches) engine.festival.postpone(engine);
  };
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

  const pointer = createSnowPointerController(engine, canvas, hover, (kind) => {
    if (kind === "completed" && call) {
      // This is the same overlay-only disable path used by Escape. Never re-arm here.
      call("set_snow_interactive", { enabled: false }).catch(() => {});
    }
    // Overlay-local only: no new permission, polling, pointer data or generic event relay.
    canvas.dispatchEvent(new CustomEvent("snow-workshop-feedback", { detail: kind }));
  }, () => {
    if (call) call("set_snow_interactive", { enabled: false }).catch(() => {});
  });
  const bank = createDockStrokePlayer(engine, renderer);
  const cancelInteraction = () => { bank.reset(); pointer.cancel(); };
  const applyConfig = (cfg) => {
    if (!cfg || typeof cfg !== "object") return;
    engine.setConfig(cfg);
    if (!engine.config.interactiveMode) cancelInteraction();
    pointer.syncMinigames();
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
  const visibility = () => {
    engine.festival.hidden = document.hidden;
    if (document.hidden) { pointer.stopMinigames(); cancelInteraction(); engine.festival.postpone(engine); }
  };
  visibility();
  document.addEventListener("visibilitychange", visibility, options);
  window.addEventListener("pointermove", (event) => {
    pointer.move(event.clientX, event.clientY, true, event.buttons, event.pointerId);
  }, options);
  window.addEventListener("pointerdown", (event) => {
    if (event.button === 0) pointer.down(event.clientX, event.clientY, event.pointerId);
  }, options);
  window.addEventListener("pointerup", (event) => pointer.up(event.clientX, event.clientY, event.pointerId, event.button), options);
  window.addEventListener("pointercancel", () => { pointer.stopMinigames(); cancelInteraction(); }, options);
  canvas.addEventListener("lostpointercapture", pointer.captureLost, options);
  window.addEventListener("blur", () => { pointer.stopMinigames(); cancelInteraction(); }, options);
  window.addEventListener("pagehide", () => { pointer.stopMinigames(); cancelInteraction(); }, options);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      engine.closeMinigames();
      engine.setConfig({ interactiveMode: false });
      cancelInteraction();
      if (call) call("set_snow_interactive", { enabled: false }).catch(() => {});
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
      pointer.syncMinigames();
      playEvents();
      bank.paint();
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
    engine, applyConfig, pointer, bank,
    dispose() {
      loop.stop();
      listeners.abort();
      motion.removeEventListener("change", updateMotion);
      cancelInteraction();
      audio.dispose();
      renderer.releaseLedgeStrip();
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
    onDockStroke(payload) { snow?.bank?.move(payload); },
    onDockDrop(id) { snow?.bank?.drop(id); },
    onAction(action) {
    if (!snow) return false;
    if (["snow_bowling", "snow_merge", "close_snow_minigame", "snow_workshop", "close_workshop"].includes(action)) {
      snow.pointer.cancel(); // clear old DOM capture before the next mode receives input
    }
    const accepted = snow.engine.trigger(action);
    if (action === "close_snow_minigame") snow.engine.setConfig({ interactiveMode: false });
    snow.pointer.syncMinigames();
    return accepted;
  },
  onPaused() { snow?.bank?.reset(); snow?.pointer.stopMinigames?.(); snow?.pointer.cancel(); },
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
