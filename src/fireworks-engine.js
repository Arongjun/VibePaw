// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 软件图标烟花秀物理与编排引擎（纯 JS、零 DOM，可在 Node 独立单测）：
 * - 软件图标从屏幕底部以扇形波浪 / 齐射 / 独奏等节奏优雅升空，拖出图标主色彗星尾焰
 * - 到达最高点时瞬闪绽放为 6 种烟花礼花弹（菊花 / 牡丹 / 柳树 / 双星环 / 爱心 / 子母弹），
 *   烟花主色严格取自该应用图标提取的饱和主色板，并伴随微型图标星尘散落
 * - 支持「单次礼炮（salvo）」「完整烟花秀（show）」「持续连放（continuous）」三种编排，
 *   支持自定义夜空祝福语、背景暗度渐变与粒子硬上限保护（确保高帧率不掉帧）
 */

export const SHELL_PATTERNS = Object.freeze([
  "chrysanthemum",
  "peony",
  "willow",
  "ring",
  "heart",
  "crossette",
]);

export const DEFAULT_FIREWORKS_CONFIG = Object.freeze({
  layer: "topmost",
  volume: 0.68,
  dimmer: 0.28,
  durationSec: 22,
  autoCelebrateAi: false,
  blessingText: "",
});

const FALLBACK_PALETTES = Object.freeze([
  ["#38BDF8", "#818CF8", "#FFF4D2"],
  ["#34D399", "#2DD4BF", "#FEF08A"],
  ["#FB7185", "#F472B6", "#FDE68A"],
  ["#FBBF24", "#FB923C", "#FFFBEB"],
  ["#A78BFA", "#E879F9", "#BAE6FD"],
  ["#F87171", "#FDBA74", "#FEF9C3"],
]);

const MAX_PARTICLES = 1850;
const MAX_ROCKETS = 28;
const MAX_SHARDS = 72;

export function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

export function normalizeFireworksConfig(raw = {}) {
  const c = raw && typeof raw === "object" ? raw : {};
  const durRaw = Number(c.durationSec);
  let durationSec = DEFAULT_FIREWORKS_CONFIG.durationSec;
  if (Number.isFinite(durRaw)) {
    const r = Math.round(durRaw);
    durationSec = r === 0 ? 0 : clamp(r, 8, 60);
  }
  const blessing = String(c.blessingText ?? "")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .trim()
    .slice(0, 40);
  return {
    layer: c.layer === "desktop" ? "desktop" : "topmost",
    volume: Math.round(clamp(Number(c.volume ?? DEFAULT_FIREWORKS_CONFIG.volume), 0, 1) * 100) / 100,
    dimmer: Math.round(clamp(Number(c.dimmer ?? DEFAULT_FIREWORKS_CONFIG.dimmer), 0, 0.75) * 100) / 100,
    durationSec,
    autoCelebrateAi: Boolean(c.autoCelebrateAi),
    blessingText: blessing,
  };
}

export function pickShellPattern(index, rng = Math.random) {
  if (index % 7 === 4) return "heart";
  if (index % 5 === 2) return "ring";
  if (index % 6 === 5) return "crossette";
  const r = rng();
  if (r < 0.34) return "chrysanthemum";
  if (r < 0.64) return "peony";
  return "willow";
}

export class IconFireworksEngine {
  constructor(config = {}, { width = 1440, height = 900, rng = Math.random, onEvent = null } = {}) {
    this.config = normalizeFireworksConfig(config);
    this.width = Math.max(320, Number(width) || 1440);
    this.height = Math.max(240, Number(height) || 900);
    this.rng = typeof rng === "function" ? rng : Math.random;
    this.onEvent = typeof onEvent === "function" ? onEvent : null;

    this.icons = [];
    this.iconCursor = 0;
    this.patternCursor = 0;

    this.rockets = [];
    this.particles = [];
    this.flashes = [];
    this.shards = [];
    this.stars = [];
    this.queue = [];

    this.t = 0;
    this.mode = "idle"; // "idle" | "salvo" | "show" | "continuous"
    this.showEndAt = 0;
    this.nextContinuousWaveAt = 0;
    this.stopping = false;
    this.finished = false;
    this.dimmerAlpha = 0;
    this.blessingBanner = null; // { text, startAt, duration, color }

    this._seedStars();
  }

  _seedStars() {
    this.stars = [];
    const count = 42;
    for (let i = 0; i < count; i++) {
      this.stars.push({
        x: this.rng(),
        y: this.rng() * 0.68,
        r: 0.7 + this.rng() * 1.4,
        phase: this.rng() * Math.PI * 2,
        speed: 1.2 + this.rng() * 2.4,
      });
    }
  }

  resize(width, height) {
    if (Number.isFinite(width) && width >= 320) this.width = width;
    if (Number.isFinite(height) && height >= 240) this.height = height;
  }

  setConfig(patch) {
    this.config = normalizeFireworksConfig({ ...this.config, ...(patch || {}) });
  }

  setIcons(list) {
    if (!Array.isArray(list)) return;
    this.icons = list.map((item, idx) => {
      const colors =
        Array.isArray(item?.colors) && item.colors.length > 0
          ? item.colors.slice(0, 3)
          : FALLBACK_PALETTES[idx % FALLBACK_PALETTES.length];
      return {
        index: idx,
        name: String(item?.name || `App ${idx + 1}`),
        colors,
      };
    });
  }

  _nextIconMeta() {
    if (this.icons.length > 0) {
      const item = this.icons[this.iconCursor % this.icons.length];
      this.iconCursor += 1;
      return item;
    }
    const idx = this.iconCursor++;
    return {
      index: -1,
      name: `App ${idx + 1}`,
      colors: FALLBACK_PALETTES[idx % FALLBACK_PALETTES.length],
    };
  }

  launch(mode = "show", { blessing = "" } = {}) {
    const cleanMode =
      mode === "salvo" || mode === "continuous"
        ? mode
        : this.config.durationSec === 0
          ? "continuous"
          : "show";
    this.mode = cleanMode;
    this.stopping = false;
    this.finished = false;
    this.queue = [];
    const activeBlessing = String(blessing || this.config.blessingText || "").trim().slice(0, 40);

    if (cleanMode === "salvo") {
      // 优雅 6 发扇形小礼炮：适合 AI 完工庆祝或快速体验
      const count = 6;
      for (let i = 0; i < count; i++) {
        const u = 0.18 + (0.64 * i) / (count - 1);
        this.queue.push({
          at: this.t + 0.08 + i * 0.18,
          startX: this.width * (0.2 + 0.6 * (i / (count - 1))),
          targetX: this.width * clamp(u + (this.rng() - 0.5) * 0.06, 0.12, 0.88),
          targetY: this.height * (0.19 + (i % 2) * 0.07 + this.rng() * 0.06),
          pattern: i === Math.floor(count / 2) ? "heart" : pickShellPattern(this.patternCursor++, this.rng),
          size: 46,
        });
      }
      if (activeBlessing) {
        this.blessingBanner = {
          text: activeBlessing,
          startAt: this.t + 1.4,
          duration: 4.5,
          color: "#FFF4D2",
        };
      }
      this.showEndAt = this.t + 2.4;
      return;
    }

    if (cleanMode === "continuous") {
      this._scheduleWave(this.t + 0.1, 7, "sweep");
      this.nextContinuousWaveAt = this.t + 3.4;
      if (activeBlessing) {
        this.blessingBanner = {
          text: activeBlessing,
          startAt: this.t + 2.6,
          duration: 7.5,
          color: "#FFE8A3",
        };
      }
      this.showEndAt = Infinity;
      return;
    }

    // 完整多幕烟花秀（show）
    const dur = Math.max(8, this.config.durationSec || 22);
    const launchSpan = Math.max(4.5, dur - 4.2);
    // 第一幕：标志性从右到左 / 从左到右扇形升空齐射（呼应图标逐一腾空的效果）
    this._scheduleWave(this.t + 0.12, 7, "sweep");
    // 第二幕：中段双星、心形、子母弹错落连放
    let cursor = this.t + 2.9;
    let waveIdx = 0;
    while (cursor < this.t + launchSpan - 2.6) {
      const style = waveIdx % 3 === 0 ? "duet" : waveIdx % 3 === 1 ? "fan" : "solo_chain";
      const n = style === "duet" ? 2 : style === "fan" ? 5 : 4;
      this._scheduleWave(cursor, n, style);
      cursor += style === "duet" ? 1.55 : 2.35;
      waveIdx += 1;
    }
    // 第三幕：终场满天齐放 + 祝福语点亮夜空
    const finaleAt = this.t + Math.max(3.6, launchSpan - 1.9);
    this._scheduleWave(finaleAt, 9, "finale");
    if (activeBlessing) {
      this.blessingBanner = {
        text: activeBlessing,
        startAt: this.t + Math.min(launchSpan * 0.45, Math.max(2.6, finaleAt - 2.2)),
        duration: Math.min(7.5, Math.max(4.2, dur * 0.35)),
        color: "#FFE8A3",
      };
    }
    this.showEndAt = finaleAt + 1.8;
  }

  _scheduleWave(startAt, count, style) {
    const dir = this.rng() < 0.5 ? 1 : -1;
    for (let i = 0; i < count; i++) {
      const frac = count === 1 ? 0.5 : i / (count - 1);
      const u = dir > 0 ? 0.14 + 0.72 * frac : 0.86 - 0.72 * frac;
      let delay = i * 0.16;
      let startX = this.width * clamp(u + (this.rng() - 0.5) * 0.08, 0.1, 0.9);
      let targetX = this.width * clamp(u + (this.rng() - 0.5) * 0.1, 0.12, 0.88);
      let targetY = this.height * (0.16 + this.rng() * 0.24);
      let pattern = pickShellPattern(this.patternCursor++, this.rng);

      if (style === "sweep") {
        delay = i * 0.15;
        startX = this.width * (dir > 0 ? 0.86 - 0.55 * frac : 0.14 + 0.55 * frac);
        targetX = this.width * clamp(dir > 0 ? 0.15 + 0.7 * frac : 0.85 - 0.7 * frac, 0.12, 0.88);
        targetY = this.height * (0.2 + Math.sin(frac * Math.PI) * -0.05 + this.rng() * 0.07);
      } else if (style === "duet") {
        delay = i * 0.12;
        startX = this.width * (i === 0 ? 0.28 : 0.72);
        targetX = this.width * (i === 0 ? 0.26 + this.rng() * 0.08 : 0.66 + this.rng() * 0.08);
        targetY = this.height * (0.2 + this.rng() * 0.12);
        pattern = i === 0 ? "ring" : "chrysanthemum";
      } else if (style === "finale") {
        delay = i * 0.11;
        startX = this.width * (0.12 + 0.76 * frac);
        targetX = this.width * clamp(0.12 + 0.76 * frac + (this.rng() - 0.5) * 0.06, 0.1, 0.9);
        targetY = this.height * (0.15 + (i % 3) * 0.07 + this.rng() * 0.04);
        pattern = i === Math.floor(count / 2) ? "heart" : i % 2 === 0 ? "willow" : "chrysanthemum";
      }

      this.queue.push({
        at: startAt + delay,
        startX,
        targetX,
        targetY,
        pattern,
        size: 44 + Math.round(this.rng() * 8),
      });
    }
  }

  requestStop(immediate = false) {
    this.stopping = true;
    this.queue = [];
    this.showEndAt = this.t;
    if (immediate) {
      this.rockets = [];
      this.particles = [];
      this.flashes = [];
      this.shards = [];
      this.blessingBanner = null;
      this.dimmerAlpha = 0;
      this.finished = true;
    }
  }

  _spawnRocket(spec) {
    if (this.rockets.length >= MAX_ROCKETS) return;
    const meta = this._nextIconMeta();
    const startY = this.height + 28;
    const flightTime = 0.88 + this.rng() * 0.34;
    const gravity = 320;
    const vx = (spec.targetX - spec.startX) / flightTime;
    const vy = (spec.targetY - startY - 0.5 * gravity * flightTime * flightTime) / flightTime;

    this.rockets.push({
      x: spec.startX,
      y: startY,
      vx,
      vy,
      gravity,
      age: 0,
      flightTime,
      iconIndex: meta.index,
      name: meta.name,
      colors: meta.colors,
      pattern: spec.pattern,
      size: spec.size || 46,
      rot: 0,
      trail: [],
      sparkAcc: 0,
    });

    if (this.onEvent) {
      this.onEvent({
        type: "launch",
        pan: clamp((spec.startX / Math.max(1, this.width)) * 2 - 1, -0.85, 0.85),
        intensity: 0.7,
      });
    }
  }

  _pushParticle(p) {
    if (this.particles.length >= MAX_PARTICLES) {
      // 粒子达上限时优先复用最老颗粒，确保帧率恒定顺滑
      this.particles.shift();
    }
    this.particles.push(p);
  }

  _explodeRocket(r) {
    const [c0, c1, c2] = [
      r.colors[0] || "#FFD166",
      r.colors[1] || r.colors[0] || "#38BDF8",
      r.colors[2] || "#FFF4D2",
    ];
    const palette = [c0, c1, c2];

    // 中心高光闪耀 + 冲击波光环
    this.flashes.push({
      x: r.x,
      y: r.y,
      color: c0,
      coreColor: "#FFFFFF",
      age: 0,
      maxAge: 0.42,
      maxRadius: 96 + this.rng() * 44,
    });

    // 微型图标星尘回响（炸开瞬间保留一眼辨识度：看得出是哪个软件在夜空绽放）
    const shardCount = 5;
    for (let i = 0; i < shardCount; i++) {
      if (this.shards.length >= MAX_SHARDS) this.shards.shift();
      const ang = (Math.PI * 2 * i) / shardCount + this.rng() * 0.6;
      const spd = 72 + this.rng() * 95;
      this.shards.push({
        x: r.x,
        y: r.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 20,
        iconIndex: r.iconIndex,
        color: c0,
        size: i === 0 ? r.size * 0.72 : 16 + this.rng() * 6,
        rot: (this.rng() - 0.5) * 0.6,
        vrot: (this.rng() - 0.5) * 4.5,
        age: 0,
        maxAge: i === 0 ? 0.36 : 0.78 + this.rng() * 0.32,
        isEchoCore: i === 0,
      });
    }

    const pattern = r.pattern;
    if (pattern === "ring") {
      // 双重同心星环（外环主色 + 内环副色，略带 3D 倾角）
      const tilt = 0.62 + this.rng() * 0.32;
      const rot = (this.rng() - 0.5) * 0.5;
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);
      const emitRing = (n, spd, col, life) => {
        for (let i = 0; i < n; i++) {
          const a = (Math.PI * 2 * i) / n;
          const lx = Math.cos(a) * spd;
          const ly = Math.sin(a) * spd * tilt;
          this._pushParticle({
            x: r.x,
            y: r.y,
            vx: lx * cosR - ly * sinR,
            vy: lx * sinR + ly * cosR,
            gravity: 115,
            drag: 0.962,
            color: col,
            size: 2.6,
            age: 0,
            maxAge: life + this.rng() * 0.25,
            twinkle: true,
            trail: [],
            splitAt: 0,
          });
        }
      };
      emitRing(52, 235, c0, 1.35);
      emitRing(34, 145, c1, 1.25);
      emitRing(16, 68, c2, 0.95);
    } else if (pattern === "heart") {
      // 经典参数爱心礼花
      const n = 76;
      const scale = 11.5 + this.rng() * 2.5;
      for (let i = 0; i < n; i++) {
        const t = (Math.PI * 2 * i) / n;
        const hx = 16 * Math.pow(Math.sin(t), 3);
        const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
        this._pushParticle({
          x: r.x,
          y: r.y,
          vx: hx * scale + (this.rng() - 0.5) * 14,
          vy: hy * scale + (this.rng() - 0.5) * 14,
          gravity: 98,
          drag: 0.958,
          color: i % 4 === 0 ? c2 : i % 2 === 0 ? c0 : c1,
          size: 2.7,
          age: 0,
          maxAge: 1.45 + this.rng() * 0.35,
          twinkle: true,
          trail: [],
          splitAt: 0,
        });
      }
    } else if (pattern === "crossette") {
      // 子母弹：先炸出 16 颗高亮主彗星，飞行 0.36s 后在空中二次爆裂成满天碎星
      const n = 16;
      for (let i = 0; i < n; i++) {
        const a = (Math.PI * 2 * i) / n + (this.rng() - 0.5) * 0.15;
        const spd = 195 + this.rng() * 70;
        this._pushParticle({
          x: r.x,
          y: r.y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          gravity: 135,
          drag: 0.968,
          color: palette[i % palette.length],
          size: 3.4,
          age: 0,
          maxAge: 0.42,
          twinkle: false,
          trail: [],
          splitAt: 0.34,
          splitColors: palette,
        });
      }
    } else if (pattern === "willow") {
      // 垂柳金丝：优雅长拖尾缓缓垂落
      const n = 82;
      for (let i = 0; i < n; i++) {
        const a = this.rng() * Math.PI * 2;
        const spd = 75 + Math.pow(this.rng(), 0.55) * 215;
        this._pushParticle({
          x: r.x,
          y: r.y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          gravity: 195,
          drag: 0.946,
          color: i % 3 === 0 ? "#FFE49E" : i % 3 === 1 ? c0 : c1,
          size: 2.3,
          age: 0,
          maxAge: 1.85 + this.rng() * 0.65,
          twinkle: true,
          trail: [],
          splitAt: 0,
        });
      }
    } else if (pattern === "peony") {
      // 牡丹繁星：高密度多层闪烁光点
      const n = 112;
      for (let i = 0; i < n; i++) {
        const a = this.rng() * Math.PI * 2;
        const layer = i < 72 ? 1.0 : 0.56;
        const spd = (95 + this.rng() * 195) * layer;
        this._pushParticle({
          x: r.x,
          y: r.y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          gravity: 130,
          drag: 0.955,
          color: i < 55 ? c0 : i < 92 ? c1 : c2,
          size: 2.1 + this.rng() * 1.4,
          age: 0,
          maxAge: 1.2 + this.rng() * 0.5,
          twinkle: true,
          trail: [],
          splitAt: 0,
        });
      }
    } else {
      // 菊花礼花（经典球形放射长拖尾 + 亮心）
      const n = 98;
      for (let i = 0; i < n; i++) {
        const a = (Math.PI * 2 * i) / n + (this.rng() - 0.5) * 0.08;
        const shell = i % 3 === 0 ? 0.62 : 1.0;
        const spd = (175 + this.rng() * 105) * shell;
        this._pushParticle({
          x: r.x,
          y: r.y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          gravity: 145,
          drag: 0.958,
          color: i % 3 === 0 ? c1 : i % 7 === 0 ? c2 : c0,
          size: 2.5,
          age: 0,
          maxAge: 1.45 + this.rng() * 0.45,
          twinkle: i % 4 === 0,
          trail: [],
          splitAt: 0,
        });
      }
    }

    if (this.onEvent) {
      this.onEvent({
        type: "burst",
        pan: clamp((r.x / Math.max(1, this.width)) * 2 - 1, -0.85, 0.85),
        intensity: pattern === "willow" || pattern === "chrysanthemum" ? 0.95 : 0.8,
        pattern,
      });
    }
  }

  _spawnCrossetteSplit(p) {
    const cols = p.splitColors || [p.color, "#FFF4D2"];
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n + this.rng() * 0.3;
      const spd = 75 + this.rng() * 65;
      this._pushParticle({
        x: p.x,
        y: p.y,
        vx: p.vx * 0.25 + Math.cos(a) * spd,
        vy: p.vy * 0.25 + Math.sin(a) * spd,
        gravity: 135,
        drag: 0.945,
        color: cols[i % cols.length],
        size: 2.0,
        age: 0,
        maxAge: 0.72 + this.rng() * 0.28,
        twinkle: true,
        trail: [],
        splitAt: 0,
      });
    }
    if (this.onEvent && this.rng() < 0.32) {
      this.onEvent({
        type: "crackle",
        pan: clamp((p.x / Math.max(1, this.width)) * 2 - 1, -0.85, 0.85),
        intensity: 0.45,
      });
    }
  }

  step(dtRaw) {
    const dt = clamp(Number(dtRaw) || 0.016, 0.001, 0.05);
    if (this.finished) return;
    this.t += dt;

    // 持续模式不断续排下一波图标
    if (this.mode === "continuous" && !this.stopping && this.t >= this.nextContinuousWaveAt) {
      const style = this.rng() < 0.45 ? "sweep" : this.rng() < 0.75 ? "fan" : "duet";
      const count = style === "duet" ? 2 : 5 + Math.floor(this.rng() * 3);
      this._scheduleWave(this.t + 0.05, count, style);
      this.nextContinuousWaveAt = this.t + (style === "duet" ? 1.9 : 3.2);
    }

    // 触发到点的升空队列
    if (this.queue.length > 0) {
      const keep = [];
      for (const spec of this.queue) {
        if (this.t >= spec.at) {
          this._spawnRocket(spec);
        } else {
          keep.push(spec);
        }
      }
      this.queue = keep;
    }

    // 更新升空图标火箭
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      r.age += dt;
      r.trail.push({ x: r.x, y: r.y });
      if (r.trail.length > 14) r.trail.shift();

      r.vy += r.gravity * dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      r.rot = clamp(r.vx / 480, -0.42, 0.42);

      // 升空拖尾火花
      r.sparkAcc += dt;
      while (r.sparkAcc >= 0.022) {
        r.sparkAcc -= 0.022;
        this._pushParticle({
          x: r.x + (this.rng() - 0.5) * 6,
          y: r.y + r.size * 0.35,
          vx: -r.vx * 0.18 + (this.rng() - 0.5) * 44,
          vy: 55 + this.rng() * 75,
          gravity: 210,
          drag: 0.94,
          color: this.rng() < 0.35 ? "#FFF5D6" : r.colors[0] || "#FFD166",
          size: 1.7 + this.rng() * 1.1,
          age: 0,
          maxAge: 0.32 + this.rng() * 0.22,
          twinkle: false,
          trail: [],
          splitAt: 0,
        });
      }

      if (r.age >= r.flightTime || r.vy >= 18) {
        this._explodeRocket(r);
        this.rockets.splice(i, 1);
      }
    }

    // 更新烟花颗粒
    const dragPow = dt * 60;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.splitAt > 0 && p.age >= p.splitAt) {
        p.splitAt = 0;
        this._spawnCrossetteSplit(p);
        this.particles.splice(i, 1);
        continue;
      }
      if (p.age >= p.maxAge) {
        this.particles.splice(i, 1);
        continue;
      }
      p.trail.push({ x: p.x, y: p.y });
      if (p.trail.length > 6) p.trail.shift();
      const d = Math.pow(p.drag, dragPow);
      p.vx *= d;
      p.vy = p.vy * d + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    // 更新爆闪光晕
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.age += dt;
      if (f.age >= f.maxAge) this.flashes.splice(i, 1);
    }

    // 更新微型图标星尘回响
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const s = this.shards[i];
      s.age += dt;
      if (s.age >= s.maxAge) {
        this.shards.splice(i, 1);
        continue;
      }
      if (!s.isEchoCore) {
        s.vy += 120 * dt;
        s.vx *= Math.pow(0.96, dragPow);
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.rot += s.vrot * dt;
      }
    }

    // 更新夜空祝福语状态
    if (this.blessingBanner && this.t > this.blessingBanner.startAt + this.blessingBanner.duration) {
      this.blessingBanner = null;
    }

    // 背景暗度平滑包络
    const stillActive =
      this.queue.length > 0 ||
      this.rockets.length > 0 ||
      this.particles.length > 0 ||
      this.flashes.length > 0 ||
      this.shards.length > 0 ||
      Boolean(this.blessingBanner) ||
      (!this.stopping && this.t < this.showEndAt);

    const wantDim =
      !this.stopping && (this.queue.length > 0 || this.rockets.length > 0 || this.t < this.showEndAt || Boolean(this.blessingBanner))
        ? this.config.dimmer
        : 0;
    const rate = wantDim > this.dimmerAlpha ? 2.4 : 1.8;
    this.dimmerAlpha += (wantDim - this.dimmerAlpha) * Math.min(1, dt * rate);
    if (Math.abs(this.dimmerAlpha - wantDim) < 0.004) {
      this.dimmerAlpha = wantDim;
    }

    if (!stillActive && this.dimmerAlpha <= 0.005) {
      this.dimmerAlpha = 0;
      this.finished = true;
    }
  }
}
