// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw)

export const DEFAULT_TRAIL_CONFIG = Object.freeze({
  enabled: false, clickRipple: true, intensity: "soft", theme: "auto",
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
  if (id === "cat") return "xiaohei"; // Pet alias; the cursor pack ID is xiaohei.
  return Object.hasOwn(TRAIL_THEMES, id) ? id : null;
}

export function resolveTrailTheme(theme, activeCursor, activeSkin) {
  return themeId(theme) ?? themeId(activeCursor) ?? themeId(activeSkin) ?? "dimo";
}

function normalizeConfig(config) {
  return {
    enabled: config?.enabled === true,
    clickRipple: config?.clickRipple !== false,
    intensity: config?.intensity === "vivid" ? "vivid" : "soft",
    theme: themeId(config?.theme) ?? "auto",
  };
}

export const MAX_TRAIL_PARTICLES = 64;
export const MAX_TRAIL_RIPPLES = 6;
const IDLE_MS = 500;
const TILE = 64;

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
    readSize = () => ({ w: canvas.clientWidth, h: canvas.clientHeight, dpr: window.devicePixelRatio }),
    makeCanvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h }),
    motion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)"),
  } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: true });
    this.raf = raf;
    this.cancel = cancel;
    this.now = now;
    this.random = random;
    this.readSize = readSize;
    this.makeCanvas = makeCanvas;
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
    if (Object.keys(next).every((key) => next[key] === this.config[key])) return;
    this.clear();
    this.config = next;
  }

  syncSize() {
    const { w, h, dpr } = this.readSize();
    const scale = Math.min(3, Math.max(1, dpr || 1));
    if (w === this.w && h === this.h && scale === this.dpr) return;
    this.clear();
    this.w = w;
    this.h = h;
    this.dpr = scale;
    this.canvas.width = Math.ceil(w * scale);
    this.canvas.height = Math.ceil(h * scale);
    this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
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
    ripple.end = time + 470;
    ripple.x = x;
    ripple.y = y;
    ripple.tile = button === "primary" ? 2 : 3;
    this.wake(time);
  }

  wake(time) {
    this.lastInput = time;
    if (this.frameId !== null) return;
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
    for (const p of this.particles) p.end = 0;
    for (const p of this.ripples) p.end = 0;
    this.erase();
  }

  draw(time) {
    this.frameId = null;
    this.erase();
    if (time - this.lastInput >= IDLE_MS || this.motion?.matches) {
      this.clear();
      return;
    }
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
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
      stamp(p.x, p.y, 12 + (vivid ? 69 : 48) * (1 - (1 - age) ** 2), p.tile, 0.9 * (1 - age));
    }
    this.ctx.globalAlpha = 1;
    if (Number.isFinite(l)) {
      this.dirty = { l, t, r, b };
      this.frameId = this.raf(this.tick);
    } else {
      this.previous = null;
    }
  }

  dispose() {
    this.clear();
    this.motion?.removeEventListener("change", this.onMotionChange);
    this.atlases.clear();
    this.canvas.width = this.canvas.height = 0;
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
