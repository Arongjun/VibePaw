// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw)

import { bakeReaction, paintReaction, REACTION_MS, FULL_BEAT_GAP } from "./cursor/click-reaction.js";

export const DEFAULT_TRAIL_CONFIG = Object.freeze({
  enabled: false, clickRipple: false, intensity: "soft", theme: "auto",
});

// Ink, highlight, ring, and a silhouette that still reads on a busy desktop.
export const TRAIL_THEMES = Object.freeze(Object.fromEntries(Object.entries({
  capybara: ["#f4863d", "#fff2bb", "#ffc16c", "citrus"],
  naiwa: ["#d93150", "#ffed9a", "#eaa84d", "snow"],
  hellokitty: ["#ea529d", "#fff1fa", "#ffa4d4", "bow"],
  usagi: ["#edaf29", "#fff9d1", "#ffe771", "star"],
  rilakkuma: ["#b36829", "#fff0c0", "#e6a648", "drop"],
  dimo: ["#398de0", "#e5f7ff", "#91daff", "spark"],
  xiaohei: ["#92704a", "#fff2c4", "#e8c474", "moon"],
}).map(([id, palette]) => [id, Object.freeze(palette)])));

function themeId(id) {
  if (id === "cat" || id === "xiaohei2d") return "xiaohei"; // Pet aliases (3D/2D Xiaohei share the xiaohei cursor pack & trail).
  return Object.hasOwn(TRAIL_THEMES, id) ? id : null;
}

export function resolveTrailTheme(theme, activeCursor, activeSkin) {
  return themeId(theme) ?? themeId(activeCursor) ?? themeId(activeSkin) ?? "dimo";
}

function normalizeConfig(config) {
  return {
    enabled: config?.enabled === true,
    clickRipple: config?.clickRipple === true,
    intensity: config?.intensity === "vivid" ? "vivid" : "soft",
    theme: themeId(config?.theme) ?? "auto",
  };
}

export const MAX_TRAIL_PARTICLES = 64;
export const MAX_TRAIL_RIPPLES = 6;
const IDLE_MS = 500;
const TILE = 64;
// Size backing stores in physical pixels. Moving within this reserve changes
// neither the allocation nor the canvas position. Never downsample the ink.
const MIN_BUFFER_W = 768;
const MIN_BUFFER_H = 512;
const TRIM_DELAY = 4000;

function capacity(required, current, minimum, limit) {
  if (current >= required && current <= limit) return current;
  let next = minimum;
  const padded = required + Math.max(64, Math.ceil(required / 4));
  while (next < padded && next < limit) next *= 2;
  return Math.min(next, limit);
}

function place(start, end, origin, length, limit) {
  if (start >= origin && end <= origin + length && origin + length <= limit) return origin;
  return Math.max(0, Math.min(limit - length, Math.floor((start + end - length) / 2)));
}

function star(ctx, points, outer, inner) {
  for (let i = 0; i < points * 2; i++) {
    const angle = Math.PI * (i / points - 0.5);
    const r = i % 2 ? inner : outer;
    const x = Math.cos(angle) * r, y = Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function bakeAtlas(makeCanvas, theme) {
  const atlas = makeCanvas(TILE * 4, TILE);
  const ctx = atlas.getContext("2d");
  const [ink, light, ring, shape] = TRAIL_THEMES[theme];
  for (let tile = 0; tile < 4; tile++) {
    ctx.save();
    ctx.translate((tile + 0.5) * TILE, TILE / 2);
    ctx.beginPath();
    if (tile < 2) {
      ctx.shadowColor = ink;
      ctx.shadowBlur = 7;
      ctx.fillStyle = tile === 0 ? ink : light;
      if (tile === 1) star(ctx, 4, 16, 5);
      else if (shape === "moon") {
        ctx.arc(0, 0, 18, 0.3, 5.1);
        ctx.quadraticCurveTo(-8, 6, 17.2, 5.3);
      } else if (shape === "citrus") {
        ctx.arc(0, -5, 20, 0.15, Math.PI - 0.15);
        ctx.closePath();
      } else if (shape === "bow") {
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(-26, -23, -26, 23, 0, 0);
        ctx.bezierCurveTo(26, -23, 26, 23, 0, 0);
      } else if (shape === "drop") {
        ctx.moveTo(0, -20);
        ctx.bezierCurveTo(38, 29, -38, 29, 0, -20);
      } else if (shape === "snow") star(ctx, 6, 21, 8);
      else if (shape === "star") star(ctx, 5, 21, 11);
      else star(ctx, 4, 22, 6);
      ctx.fill();
      ctx.strokeStyle = light;
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (tile === 2) {
      star(ctx, 4, 25, 8);
      ctx.fillStyle = light; ctx.fill();
      ctx.strokeStyle = ink; ctx.lineWidth = 3.6; ctx.stroke();
    } else {
      ctx.arc(0, 0, 24, 0, 2 * Math.PI);
      ctx.strokeStyle = ink;
      ctx.globalAlpha = 0.8;
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = ring;
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2.5;
      if (tile === 3) ctx.setLineDash([6, 7]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = light;
      ctx.beginPath();
      ctx.translate(19, -19);
      star(ctx, 4, 5, 1.8);
      ctx.fill();
    }
    ctx.restore();
  }
  return atlas;
}

function pool(cap) {
  return Array.from({ length: cap }, () => ({ end: 0, born: 0, tile: 0, x: 0, y: 0, size: 0, dx: 0, dy: 0 }));
}

export class CursorTrailLayer {
  constructor(canvas, {
    raf = (fn) => requestAnimationFrame(fn),
    cancel = (id) => cancelAnimationFrame(id),
    now = () => performance.now(),
    random = Math.random,
    readSize = () => ({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio }),
    defer = (fn, ms) => setTimeout(fn, ms),
    cancelDeferred = (id) => clearTimeout(id),
    makeCanvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h }),
    loadReaction = typeof document === "undefined" ? null : bakeReaction,
    motion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)"),
  } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: true });
    this.raf = raf;
    this.cancel = cancel;
    this.now = now;
    this.random = random;
    this.readSize = readSize;
    this.defer = defer;
    this.cancelDeferred = cancelDeferred;
    this.trimId = null;
    this.px = this.py = this.bw = this.bh = 0;
    this.makeCanvas = makeCanvas;
    this.loadReaction = loadReaction;
    this.reaction = this.nativePack = null;
    this.reactionGeneration = 0;
    this.cursorScale = 1;
    this.lastBeat = -Infinity;
    this.motion = motion;
    this.config = DEFAULT_TRAIL_CONFIG;
    this.atlases = new Map();
    this.particles = pool(MAX_TRAIL_PARTICLES);
    this.ripples = pool(MAX_TRAIL_RIPPLES);
    this.frameId = null;
    this.previous = null;
    this.dirty = null;
    this.particleIndex = this.rippleIndex = 0;
    this.w = this.h = this.dpr = 0;
    this.onMotionChange = () => { if (this.motion?.matches) this.clear(); };
    motion?.addEventListener("change", this.onMotionChange);
    this.tick = (time) => this.draw(time);
  }

  configure(config) {
    const next = normalizeConfig(config);
    const native = themeId(config?.cursorTheme);
    const scale = native && Number.isFinite(config?.cursorPx)
      ? Math.max(.5, Math.min(2.25, config.cursorPx / 64)) : 1;
    if (Object.keys(next).every((key) => next[key] === this.config[key])
        && native === this.nativePack && scale === this.cursorScale) return;
    this.clear();
    this.config = next;
    this.nativePack = native;
    this.cursorScale = scale;
    const gen = ++this.reactionGeneration;
    this.reaction = null;
    if (next.enabled && next.clickRipple && this.loadReaction) {
      this.loadReaction(resolveTrailTheme(next.theme), this.makeCanvas).then((strip) => {
        if (this.reactionGeneration === gen) this.reaction = strip;
      }).catch(() => {}); // Keep the effect and real pointer if an optional painter fails.
    }
  }

  syncSize() {
    const { w, h, dpr } = this.readSize();
    const scale = Math.min(3, Math.max(1, dpr || 1));
    if (w === this.w && h === this.h && scale === this.dpr) return;
    this.clear();
    this.w = w;
    this.h = h;
    this.dpr = scale;
    this.releaseBuffer();
  }

  cancelTrim() {
    if (this.trimId !== null) this.cancelDeferred(this.trimId);
    this.trimId = null;
  }

  releaseBuffer() {
    this.cancelTrim();
    if (this.bw || this.bh) this.canvas.width = this.canvas.height = 0;
    this.px = this.py = this.bw = this.bh = 0;
  }

  trimWhenIdle() {
    if (this.trimId !== null || (this.bw <= MIN_BUFFER_W && this.bh <= MIN_BUFFER_H)) return;
    this.trimId = this.defer(() => {
      this.trimId = null;
      if (this.frameId === null) this.releaseBuffer();
    }, TRIM_DELAY);
  }

  // Keep the simulation and dirty rect in screen coordinates. Reserve each
  // live sprite's whole trajectory (including expanding clicks, blur and AA)
  // so the window into the scene can move without clipping or lagging a frame.
  fitBuffer(time) {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const p of this.particles) {
      if (p.end <= time) continue;
      const pad = p.size / 2 + 2;
      l = Math.min(l, p.x + Math.min(0, p.dx) - pad);
      r = Math.max(r, p.x + Math.max(0, p.dx) + pad);
      t = Math.min(t, p.y - p.dy - pad);
      b = Math.max(b, p.y + pad);
    }
    for (const p of this.ripples) {
      if (p.end <= time) continue;
      const pad = p.pad + 1; // Include anti-aliasing and all companion frames.
      l = Math.min(l, p.x - pad); r = Math.max(r, p.x + pad);
      t = Math.min(t, p.y - pad); b = Math.max(b, p.y + pad);
    }
    if (!Number.isFinite(l)) return;
    const d = this.dpr;
    const w = Math.ceil(this.w * d), h = Math.ceil(this.h * d);
    l = Math.max(0, Math.floor(l * d)); r = Math.min(w, Math.ceil(r * d));
    t = Math.max(0, Math.floor(t * d)); b = Math.min(h, Math.ceil(b * d));
    const bw = capacity(r - l, this.bw, MIN_BUFFER_W, w);
    const bh = capacity(b - t, this.bh, MIN_BUFFER_H, h);
    const x = place(l, r, this.px, bw, w);
    const y = place(t, b, this.py, bh, h);
    if (x === this.px && y === this.py && bw === this.bw && bh === this.bh) return;
    // Integer device-pixel origins avoid a second resampling of small stars.
    const { canvas } = this;
    if (bw !== this.bw) canvas.width = bw;
    if (bh !== this.bh) canvas.height = bh;
    if (canvas.style) {
      canvas.style.width = (bw / d) + "px";
      canvas.style.height = (bh / d) + "px";
      canvas.style.left = (x / d) + "px";
      canvas.style.top = (y / d) + "px";
    }
    this.px = x; this.py = y; this.bw = bw; this.bh = bh;
    this.ctx.setTransform(d, 0, 0, d, -x, -y);
  }

  ready(x, y) {
    if (!this.config.enabled || this.motion?.matches || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (this.frameId === null) this.syncSize();
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }

  move({ x, y, inside } = {}) {
    if (!inside) { this.clear(); return; }
    if (!this.ready(x, y)) return;
    const time = this.now();
    const prev = this.previous;
    this.pointerX = x; this.pointerY = y;
    if (prev && prev.x === x && prev.y === y) return;
    const vivid = this.config.intensity === "vivid";
    const distance = prev ? Math.hypot(x - prev.x, y - prev.y) : 0;
    const continuous = prev && time - prev.time < 100 && distance < 150;
    const count = continuous ? Math.min(vivid ? 6 : 4, Math.max(1, Math.ceil(distance / 9))) : 1;
    for (let i = 0; i < count; i++) {
      const p = this.particles[this.particleIndex];
      this.particleIndex = (this.particleIndex + 1) % MAX_TRAIL_PARTICLES;
      const t = (i + 1) / count;
      p.x = continuous ? prev.x + (x - prev.x) * t : x;
      p.y = continuous ? prev.y + (y - prev.y) * t : y;
      p.born = time;
      p.end = time + (vivid ? 370 : 275) + this.random() * 65;
      p.tile = this.random() < 0.4 ? 1 : 0;
      p.size = (vivid ? 15 : 11) + this.random() * 8;
      p.dx = (this.random() - 0.5) * 16;
      p.dy = 5 + this.random() * 12;
    }
    this.previous = { x, y, time };
    this.wake(time);
  }

  click({ x, y, button } = {}) {
    if (!this.config.clickRipple || (button !== "primary" && button !== "secondary") || !this.ready(x, y)) return;
    const time = this.now();
    const ripple = this.ripples[this.rippleIndex];
    this.rippleIndex = (this.rippleIndex + 1) % MAX_TRAIL_RIPPLES;
    ripple.born = time;
    const primary = button === "primary";
    this.pointerX = x; this.pointerY = y;
    ripple.full = primary && time - this.lastBeat >= FULL_BEAT_GAP;
    if (ripple.full) this.lastBeat = time;
    ripple.pad = ripple.full ? Math.max(62, Math.ceil(64 * this.cursorScale)) : 43;
    ripple.end = time + (primary && !ripple.full ? 150 : REACTION_MS);
    ripple.x = x;
    ripple.y = y;
    ripple.tile = button === "primary" ? 2 : 3;
    this.wake(time);
  }

  wake(time) {
    this.lastInput = time;
    if (this.frameId !== null) return;
    this.cancelTrim();
    const id = resolveTrailTheme(this.config.theme);
    if (!this.atlases.has(id)) this.atlases.set(id, bakeAtlas(this.makeCanvas, id));
    this.atlas = this.atlases.get(id);
    this.frameId = this.raf(this.tick);
  }

  erase() {
    if (!this.dirty) return;
    const { l, t, r, b } = this.dirty;
    this.ctx.clearRect(l, t, r - l, b - t);
    this.dirty = null;
  }

  clear() {
    if (this.frameId !== null) this.cancel(this.frameId);
    this.frameId = null;
    this.previous = null;
    this.lastBeat = -Infinity;
    this.pointerX = this.pointerY = null;
    for (const p of this.particles) p.end = 0;
    for (const p of this.ripples) p.end = 0;
    this.erase();
    this.trimWhenIdle();
  }

  draw(time) {
    this.frameId = null;
    this.erase();
    if (time - this.lastInput >= IDLE_MS || this.motion?.matches) {
      this.clear();
      return;
    }
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    this.fitBuffer(time);
    const stamp = (x, y, size, tile, opacity) => {
      const half = size / 2;
      this.ctx.globalAlpha = opacity;
      this.ctx.drawImage(this.atlas, tile * TILE, 0, TILE, TILE, x - half, y - half, size, size);
      l = Math.min(l, Math.floor(x - half) - 1);
      t = Math.min(t, Math.floor(y - half) - 1);
      r = Math.max(r, Math.ceil(x + half) + 1);
      b = Math.max(b, Math.ceil(y + half) + 1);
    };
    const vivid = this.config.intensity === "vivid";
    for (const p of this.particles) {
      if (p.end <= time) { p.end = 0; continue; }
      const age = Math.max(0, (time - p.born) / (p.end - p.born));
      stamp(p.x + p.dx * age, p.y - p.dy * age, p.size * (1 - age * 0.42),
        p.tile, (vivid ? 0.95 : 0.74) * (1 - age) ** 1.5);
    }
    for (const p of this.ripples) {
      if (p.end <= time) { p.end = 0; continue; }
      const age = Math.max(0, (time - p.born) / (p.end - p.born));
      if (p.tile === 3) {
        stamp(p.x, p.y, 12 + (vivid ? 69 : 48) * (1 - (1 - age) ** 2), p.tile, 0.9 * (1 - age));
        continue;
      }
      const id = resolveTrailTheme(this.config.theme);
      if (id === "naiwa" || id === "hellokitty") {
        // The main object pass supplies its own flash. Even a rapid follow-up
        // stays behind the point instead of stamping a ring over the target.
        if (!p.full) {
          const d = Math.min(9, 8 * this.cursorScale);
          stamp(p.x + d, p.y + d, d * (1 - age), p.tile, .9 * (1 - age));
          continue;
        }
      } else {
        stamp(p.x, p.y, (p.full ? 13 : 9) * (1 - age), p.tile, .9 * (1 - age));
        if (!p.full) continue;
      }
      const distance = Math.hypot(this.pointerX - p.x, this.pointerY - p.y);
      const near = this.nativePack && distance < 63 * this.cursorScale;
      // Don't paint another body on top of the one in a native cursor. The
      // detached follow-through stays at the click spot after the pointer leaves.
      paintReaction(this.ctx, id, p.x, p.y, age, vivid, this.cursorScale,
        distance < 3 && id === this.nativePack, near ? null : this.reaction);
      l = Math.min(l, Math.floor(p.x - p.pad)); t = Math.min(t, Math.floor(p.y - p.pad));
      r = Math.max(r, Math.ceil(p.x + p.pad)); b = Math.max(b, Math.ceil(p.y + p.pad));
    }
    this.ctx.globalAlpha = 1;
    if (Number.isFinite(l)) {
      if (this.nativePack === "hellokitty" && Number.isFinite(this.pointerX) && Number.isFinite(this.pointerY)) {
        // This canvas owns only effects, never the system cursor. Keep the
        // current Kitty tip clear even as it crosses an older ripple or trail.
        this.ctx.save();
        this.ctx.globalCompositeOperation = "destination-out";
        this.ctx.fillStyle = "#000";
        this.ctx.beginPath();
        this.ctx.arc(this.pointerX, this.pointerY, Math.max(3, 5 * this.cursorScale), 0, 2 * Math.PI);
        this.ctx.fill();
        this.ctx.restore();
      }
      this.dirty = { l, t, r, b };
      this.frameId = this.raf(this.tick);
    } else {
      this.previous = null;
      this.trimWhenIdle();
    }
  }

  dispose() {
    this.clear();
    this.motion?.removeEventListener("change", this.onMotionChange);
    this.reactionGeneration++;
    this.reaction = null;
    this.atlases.clear();
    this.atlas = null;
    this.releaseBuffer();
  }
}

// Cursor Studio desktop settings. Only confirmed values survive a failed save.
export async function mountCursorTrailControls(root, invoke) {
  if (!root) return;
  const enabled = root.querySelector("#cursor-trail-enabled");
  const ripple = root.querySelector("#cursor-trail-ripple");
  const options = root.querySelector("#cursor-trail-options");
  const intensities = [...root.querySelectorAll('input[name="cursor-trail-intensity"]')];
  const theme = root.querySelector("#cursor-trail-theme");
  const status = root.querySelector("#cursor-trail-feedback");
  let saved = DEFAULT_TRAIL_CONFIG;
  let busy = true;
  const render = (config) => {
    enabled.checked = config.enabled;
    enabled.disabled = busy;
    ripple.checked = config.clickRipple;
    options.disabled = busy || !config.enabled;
    for (const radio of intensities) radio.checked = radio.value === config.intensity;
    theme.value = config.theme;
  };
  const say = (text) => {
    status.hidden = !text;
    status.textContent = text;
  };
  render(saved);
  if (!invoke) {
    say("请在 VibePaw 桌面应用中开启。");
    return;
  }
  try {
    saved = normalizeConfig(await invoke("get_cursor_trail_config"));
  } catch {
    say("暂时读不到拖尾设置，请重新打开光标工坊后再试。");
    return;
  }
  busy = false;
  render(saved);
  root.addEventListener("change", async (event) => {
    if (busy || ![enabled, ripple, theme, ...intensities].includes(event.target)) return;
    const next = {
      enabled: enabled.checked,
      clickRipple: ripple.checked,
      intensity: intensities.find((radio) => radio.checked)?.value ?? saved.intensity,
      theme: theme.value,
    };
    busy = true;
    render(next);
    say("");
    try {
      saved = normalizeConfig(await invoke("set_cursor_trail_config", { config: next }));
    } catch {
      say("这次没有保存，已恢复原设置。可以再试一次。");
    } finally {
      busy = false;
      render(saved);
    }
  });
}
