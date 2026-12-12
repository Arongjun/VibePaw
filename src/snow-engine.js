// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * SnowTale 精华跨平台物理与节日状态机。
 * 零 DOM、零 Canvas、零 Tauri，可直接在 Node 中单测。
 * 坐标：目标显示器局部逻辑像素，左上原点，Y 向下。
 */

export const COL_W = 3;
export const GRAVITY = 900;
export const GIFT_GRAVITY = 900 * 0.34;
export const MAX_CLUMPS = 900;
export const MAX_BALLS = 20;
export const MAX_GIFTS = 72;
export const MAX_GLINTS = 24;
export const MAX_GARLAND_WINDOWS = 8;
export const MAX_WINDOW_SURFACES = 24;
export const MAX_OCCLUDERS = 48;
export const BALL_START_RADIUS = 3;
export const BALL_MAX_RADIUS = 28;
export const FLAKE_MIN = 40;
export const FLAKE_MAX = 950;
export const BATTERY_FLAKE_CAP = 140;
export const WATERFALL_BURST = 12;

export const SPREAD_KERNEL = Object.freeze([
  [0, 1.0],
  [-1, 0.75],
  [1, 0.75],
  [-2, 0.45],
  [2, 0.45],
  [-3, 0.20],
  [3, 0.20],
]);

export const SNOW_ACTIONS = Object.freeze([
  "plow_now",
  "reindeer_now",
  "shake_trees",
  "build_snowman",
  "snow_burst",
  "shake_off",
  "clear_snow",
]);

export const GARLAND_PALETTES = Object.freeze([
  Object.freeze({ id: 0, name: "经典暖夜", colors: Object.freeze(["#FF3D38", "#FFC747", "#3DD666", "#FFE6AD"]) }),
  Object.freeze({ id: 1, name: "暖光烛火", colors: Object.freeze(["#FFDB8F", "#FFB84D", "#FFEDC7"]) }),
  Object.freeze({ id: 2, name: "冰晶极光", colors: Object.freeze(["#9EE0FF", "#57B3FF", "#F0FAFF"]) }),
  Object.freeze({ id: 3, name: "糖果派对", colors: Object.freeze(["#FF4D85", "#52EBB8", "#FFB3D9", "#FAF5FF"]) }),
]);

export const PLOW_STYLES = Object.freeze([
  Object.freeze({
    id: 0, name: "经典工程黄",
    bodyMain: "#FAC224", bodyTrim: "#D99914", bedAccent: "#292E38",
    beacon: "#FF7314", glass: "#A8D6FA", blade: "#C2CCDB", bladeEdge: "#858F9E",
  }),
  Object.freeze({
    id: 1, name: "圣诞红快车",
    bodyMain: "#DB2933", bodyTrim: "#F5C73D", bedAccent: "#248A4D",
    beacon: "#FFDB47", glass: "#B8E6FF", blade: "#F0CC5C", bladeEdge: "#B88524",
  }),
  Object.freeze({
    id: 2, name: "姜饼糖果车",
    bodyMain: "#BD7038", bodyTrim: "#FCF7F0", bedAccent: "#E63847",
    beacon: "#FF759E", glass: "#C2EBFA", blade: "#FAF2EB", bladeEdge: "#E03847",
  }),
  Object.freeze({
    id: 3, name: "冰晶雪橇铲",
    bodyMain: "#52B8F5", bodyTrim: "#DBF5FF", bedAccent: "#337ACC",
    beacon: "#ADF0FF", glass: "#E6FAFF", blade: "#D1F0FF", bladeEdge: "#6BB8EB",
  }),
]);

export const GIFT_SLOTS = Object.freeze([
  Object.freeze([-14, 20]), Object.freeze([13, 23]), Object.freeze([0, 28]),
  Object.freeze([-11, 36]), Object.freeze([11, 40]), Object.freeze([-6, 48]),
  Object.freeze([7, 52]), Object.freeze([-3, 58]), Object.freeze([4, 63]),
]);

export const GIFT_SIZES = Object.freeze([
  Object.freeze([18, 16]), Object.freeze([21, 15]), Object.freeze([16, 19]), Object.freeze([20, 18]),
]);

export const GIFT_COLORS = Object.freeze([
  Object.freeze({ wrap: "#DB242E", ribbon: "#FACC3D" }),
  Object.freeze({ wrap: "#1C8047", ribbon: "#E62E38" }),
  Object.freeze({ wrap: "#F5C247", ribbon: "#D61F2E" }),
  Object.freeze({ wrap: "#F5F2EB", ribbon: "#248F52" }),
]);

export const PENDULUM_SAMPLES = Object.freeze([0.44, -0.28, 0.14, -0.05, 0]);

export const LAYERS = Object.freeze([
  Object.freeze({ id: 0, share: 0.28, size: Object.freeze([2.0, 3.3]), speed: Object.freeze([24, 40]), alpha: Object.freeze([0.36, 0.56]), sway: Object.freeze([5, 10]), wind: 0.50, z: 1, sparkle: 0, frontChance: 0.45 }),
  Object.freeze({ id: 1, share: 0.34, size: Object.freeze([3.4, 5.2]), speed: Object.freeze([44, 70]), alpha: Object.freeze([0.65, 0.85]), sway: Object.freeze([9, 16]), wind: 0.85, z: 2, sparkle: 0.35, frontChance: 0 }),
  Object.freeze({ id: 2, share: 0.38, size: Object.freeze([5.2, 8.2]), speed: Object.freeze([75, 115]), alpha: Object.freeze([0.88, 1.0]), sway: Object.freeze([14, 24]), wind: 1.15, z: 7, sparkle: 0.75, frontChance: 0 }),
]);

export const DEFAULT_SNOW_CONFIG = Object.freeze({
  enabled: false,
  targetFlakes: 340,
  flakeSizeScale: 1.0,
  windBias: 0.0,
  driftDepth: 24.0,
  snowOnWindows: true,
  snowOnDock: true,
  garlandsEnabled: true,
  garlandPreset: 0,
  garlandTwinkle: 0.45,
  christmasTreesEnabled: true,
  christmasTreePlacement: 0,
  autoClear: true,
  plowStyle: 0,
  plowSpeedScale: 1.0,
  reindeerIntervalSec: 600,
  santaWithReindeer: true,
  snowballsEnabled: true,
  interactiveMode: false,
  audioEnabled: false,
  audioVolume: 0.45,
  avoidFullscreen: true,
  saveBattery: false,
  autoBatterySaver: true,
});

const NUMERIC_LIMITS = {
  targetFlakes: [40, 950, true],
  flakeSizeScale: [0.55, 1.65, false],
  windBias: [-1, 1, false],
  driftDepth: [10, 48, false],
  garlandPreset: [0, 3, true],
  garlandTwinkle: [0, 1, false],
  christmasTreePlacement: [0, 2, true],
  plowStyle: [0, 3, true],
  plowSpeedScale: [0.5, 2.2, false],
  reindeerIntervalSec: [60, 3600, true],
  audioVolume: [0, 1, false],
};

export function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clampSnowConfig(input, { persist = false } = {}) {
  const src = input && typeof input === "object" ? input : {};
  const out = { ...DEFAULT_SNOW_CONFIG };
  for (const key of Object.keys(DEFAULT_SNOW_CONFIG)) {
    if (!Object.prototype.hasOwnProperty.call(src, key)) continue;
    const current = out[key];
    const value = src[key];
    if (typeof current === "boolean") {
      if (typeof value === "boolean") out[key] = value;
      continue;
    }
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n)) continue;
    const lim = NUMERIC_LIMITS[key];
    if (!lim) continue;
    let next = clamp(n, lim[0], lim[1]);
    if (lim[2]) next = Math.round(next);
    out[key] = next;
  }
  if (persist) out.interactiveMode = false;
  return out;
}

export function pileMaxima(driftDepth) {
  const d = Number.isFinite(driftDepth) ? driftDepth : DEFAULT_SNOW_CONFIG.driftDepth;
  return {
    window: Math.max(8, d * 0.68),
    dock: Math.max(10, d * 0.85),
    ground: d,
  };
}

export function intensityFraction(targetFlakes) {
  const n = clamp(targetFlakes, FLAKE_MIN, FLAKE_MAX);
  return clamp((n - FLAKE_MIN) / 910, 0, 1);
}

export function fallSpeedFor(targetFlakes) {
  return 1.15 + intensityFraction(targetFlakes) * 1.95;
}

export function gustScaleFor(targetFlakes) {
  return 0.75 + intensityFraction(targetFlakes) * 1.10;
}

export function effectiveTargetFlakes(targetFlakes, saveBattery) {
  const n = clamp(Math.round(targetFlakes), FLAKE_MIN, FLAKE_MAX);
  return saveBattery ? Math.min(n, BATTERY_FLAKE_CAP) : n;
}

export function gustAt(t, scale) {
  return (14 * Math.sin(t * 0.11) + 9 * Math.sin(t * 0.37 + 1.3) + 6 * Math.sin(t * 0.9 + 0.4)) * scale;
}

export function windAt(windBias, gust) {
  return windBias * 150 + gust;
}

export function verticalFade(y, screenH) {
  const hNorm = clamp(1 - y / Math.max(1, screenH), 0, 1);
  const fadeT = Math.min(1, hNorm / 0.75);
  return 0.45 + 0.55 * fadeT;
}

export function frameIntervalMs(saveBattery) {
  return saveBattery ? 1000 / 30 : 1000 / 60;
}

export function shouldSkipFrame(elapsedMs, saveBattery) {
  return elapsedMs < frameIntervalMs(saveBattery);
}

export function layerForUnit(roll) {
  if (roll < 0.28) return LAYERS[0];
  if (roll < 0.62) return LAYERS[1];
  return LAYERS[2];
}

export function spawnFlake(rng, screenW, screenH, opt = {}) {
  const layer = layerForUnit(rng());
  const lerp = (pair) => pair[0] + (pair[1] - pair[0]) * rng();
  const sparkle = rng() < layer.sparkle;
  const inFront = layer.id === 0 && rng() < layer.frontChance;
  return {
    layer: layer.id,
    x: opt.x ?? rng() * screenW,
    y: opt.y ?? (opt.fromTop ? -8 - rng() * 48 : rng() * screenH),
    size: lerp(layer.size),
    speed: lerp(layer.speed),
    alpha: lerp(layer.alpha),
    swayAmp: lerp(layer.sway),
    swayFreq: 0.6 + rng() * 1.0,
    windFactor: layer.wind,
    phase: rng() * Math.PI * 2,
    sparkle,
    inFront,
    z: layer.z,
    rot: rng() * Math.PI * 2,
  };
}

export function stepFlake(flake, dt, env) {
  const gust = gustAt(env.t, env.gustScale);
  const wind = windAt(env.windBias, gust);
  const sway = Math.sin(env.t * flake.swayFreq + flake.phase) * flake.swayAmp;
  let x = flake.x + (wind * flake.windFactor + sway) * dt;
  const y = flake.y + flake.speed * env.fallSpeed * dt;
  const left = -40;
  const right = env.screenW + 40;
  if (x < left) x = right - (left - x);
  else if (x > right) x = left + (x - right);
  const fade = verticalFade(y, env.screenH);
  const twinkle = flake.sparkle ? (0.62 + 0.38 * Math.sin(env.t * 4.2 + flake.phase * 3)) : 1;
  const visual = flake.size * 2.2 * (flake.sparkle ? 1.95 : 1.25) * env.flakeSizeScale * fade;
  return {
    ...flake,
    x,
    y,
    fade,
    drawAlpha: flake.alpha * fade * twinkle,
    visual,
    rot: flake.rot + (flake.sparkle ? 0.5 * dt : 0),
  };
}

export function classifyMotion(prev, next, dt, nowMs, spaceGraceUntilMs) {
  if (nowMs < spaceGraceUntilMs) return { kind: "silent" };
  if (Math.abs(next.w - prev.w) > 0.5) return { kind: "rebuild" };
  if (Math.abs(next.x - prev.x) > 0.3 || Math.abs(next.y - prev.y) > 0.3) {
    const safeDt = Math.max(0.001, dt);
    const vx = (next.x - prev.x) / safeDt;
    const vy = (next.y - prev.y) / safeDt;
    return {
      kind: "fling",
      vx,
      vy,
      flingX: clamp(vx * 0.5, -900, 900),
      flingY: clamp(vy * 0.4, -500, 300),
    };
  }
  return { kind: "still" };
}

export function clumpBudget(activeClumps, pileTotal) {
  const budget = Math.max(0, MAX_CLUMPS - activeClumps);
  const k = Math.min(1, budget / Math.max(1, pileTotal / 3.5));
  return { budget, k };
}

export function planClumps({ heights, k, flingX, flingY, rng, ignoreId, t, originX = 0, topY = 0 }) {
  const clumps = [];
  for (let c = 0; c < heights.length; c++) {
    if (heights[c] <= 0.6) continue;
    const amount = (heights[c] / 3.5) * k;
    const whole = Math.floor(amount);
    const count = whole + (rng() < amount - whole ? 1 : 0);
    for (let n = 0; n < count; n++) {
      const size = 2.5 + rng() * 2.5;
      clumps.push({
        x: originX + (c + 0.5) * COL_W,
        y: topY - heights[c] * rng(),
        size,
        vx: flingX + (rng() * 80 - 40),
        vy: flingY - (10 + rng() * 70),
        ignoreId,
        ignoreUntil: t + 0.35,
        canSettle: true,
        sourceTopY: topY,
      });
    }
  }
  return clumps;
}

export function stepClump(clump, dt, windBias) {
  const vy = clump.vy + GRAVITY * dt;
  const vx = clump.vx * Math.max(0, 1 - 1.2 * dt);
  return {
    ...clump,
    vx,
    vy,
    x: clump.x + (vx + windBias * 55) * dt,
    y: clump.y + vy * dt,
  };
}

export function growRadius(r, collected) {
  const area = Math.PI * r * r + collected * COL_W * 0.8;
  return Math.min(BALL_MAX_RADIUS, Math.sqrt(Math.max(0, area) / Math.PI));
}

export function scrapeFraction(moved, r) {
  return Math.min(0.6, (0.6 * Math.abs(moved)) / (1.6 * Math.max(0.001, r)));
}

export function isStackTarget(upper, lower) {
  const dx = Math.abs(upper.x - lower.x);
  const dy = lower.y - upper.y;
  return dx < lower.r * 0.9 + upper.r * 0.3 && dy > 0 && dy < lower.r + upper.r + 30;
}

export function stackedY(lower, upper) {
  return lower.y - lower.r - upper.r * 0.82;
}

export function shouldShatter({ burstOnLand = false, surface = "window", fallDist = 0, vy = 0 } = {}) {
  if (burstOnLand) return true;
  if (surface === "ground") return true;
  if (surface === "dock") return fallDist > 95 || Math.abs(vy) > 250;
  return false;
}

export function splatDeposit(r) {
  return (Math.PI * r * r * 0.7) / COL_W;
}

export function splatCount(r) {
  return Math.min(14, Math.floor(0.6 * r) + 2);
}

export function poofCount(r) {
  return Math.min(40, Math.floor(1.6 * r));
}

export function slideVx(vx) {
  return clamp(vx * 0.42, -170, 170);
}

export function decaySlide(vx, dt) {
  return vx * Math.max(0, 1 - 6.5 * dt);
}

export function edgeFallVelocity(dx, dir, chained) {
  if (chained) return { vx: dir * 140, vy: -25 };
  return { vx: clamp(dx * 20, -220, 220) + dir * 45, vy: -25 };
}

export function pushChain(balls, pusher, dir) {
  const same = balls.filter((b) => b !== pusher && b.surfaceId === pusher.surfaceId && b.resting && !b.snowmanId);
  same.sort((a, b) => dir * (a.x - b.x));
  let prev = pusher;
  const moved = [];
  for (const other of same) {
    if (dir > 0 && other.x < prev.x - 0.01) continue;
    if (dir < 0 && other.x > prev.x + 0.01) continue;
    const need = prev.x + dir * (prev.r + other.r);
    const overlap = dir > 0 ? other.x < need - 0.01 : other.x > need + 0.01;
    if (!overlap) break;
    other.x = need;
    moved.push(other);
    prev = other;
  }
  return moved;
}

let snowmanSeq = 1;

export function makeSnowman(parts) {
  return {
    id: snowmanSeq++,
    kind: "snowman",
    parts,
    eyes: "#141414",
    nose: "#F58521",
    scarf: "#D1292E",
    hat: "#242424",
    hatBand: "#D1292E",
    buttons: 3,
    arms: "#6B4729",
    smile: 5,
  };
}

export function formSnowmanIfStacked(balls) {
  const resting = balls.filter((b) => b.resting && !b.snowmanId);
  for (const base of resting) {
    for (const mid of resting) {
      if (mid === base || !isStackTarget(mid, base)) continue;
      for (const head of resting) {
        if (head === base || head === mid || !isStackTarget(head, mid)) continue;
        const above = resting.some((other) => other !== head && other !== mid && other !== base && isStackTarget(other, head));
        if (above) continue;
        const parts = [base, mid, head];
        const man = makeSnowman(parts);
        for (const part of parts) part.snowmanId = man.id;
        return man;
      }
    }
  }
  return null;
}

export function snowmanRecipe(rng) {
  const onDock = rng() < 0.75;
  return onDock
    ? { onDock: true, radii: [17, 12.5, 9] }
    : { onDock: false, radii: [22, 16, 11.5] };
}

export function planGarland({ width, sag = 18, swagTargetW = 148, y0 = 0, inset = 14 }) {
  const span = Math.max(40, width - 28);
  const swags = Math.max(2, Math.round(span / swagTargetW));
  const stepW = span / swags;
  const bulbs = [];
  for (let s = 0; s < swags; s++) {
    for (let k = 0; k < 4; k++) {
      const u = (k + 0.5) / 4;
      bulbs.push({
        x: inset + s * stepW + u * stepW,
        y: y0 + 1 + 4 * u * (1 - u) * sag,
        u,
        swag: s,
        index: bulbs.length,
      });
    }
  }
  return { span, swags, stepW, sag, y0, inset, bulbs, cable: "#173D24", cableWidth: 1.45 };
}

export function twinkleState(t, index, twinkle, touchBoost = 0) {
  const freq = 1.2 + twinkle * 7.8;
  const amp = 0.22 + twinkle * 0.65;
  const phase = index * 0.85;
  const s = 0.5 + 0.5 * Math.sin(t * freq + phase);
  const alpha = clamp((1 - amp) + amp * s + touchBoost * 0.65, 0.18, 1);
  const scale = 0.85 + 0.28 * s + touchBoost * 0.55;
  return { freq, amp, phase, s, alpha, scale };
}

export function bulbPendulumTriggered(distPx, movedPx, sinceSec) {
  return movedPx > 1.5 && distPx < 20 && sinceSec > 0.35;
}

export function pendulumAngle(age) {
  if (!(age >= 0) || age >= 0.5) return 0;
  const segs = PENDULUM_SAMPLES.length - 1;
  const pos = (age / 0.5) * segs;
  const i = Math.min(segs - 1, Math.floor(pos));
  const f = pos - i;
  return PENDULUM_SAMPLES[i] * (1 - f) + PENDULUM_SAMPLES[i + 1] * f;
}

export function decayTouchBoost(boost, dt) {
  return Math.max(0, boost - 1.65 * dt);
}

export function treeTargetScale(baseScale, hungCount) {
  const n = Math.max(0, hungCount);
  return Math.min(baseScale * 2.26, baseScale * (1 + n * 0.14));
}

export function blendScale(current, target, dt) {
  const blend = 1 - Math.pow(0.003, Math.max(0, dt));
  return current + (target - current) * blend;
}

export function auroraFromShakes(timestamps, now) {
  let count = 0;
  for (const stamp of timestamps) {
    if (now - stamp <= 2.4) count += 1;
  }
  return count >= 3;
}

export function shouldDispatchPlow({ autoClear, fullness, t, lastSweepT }) {
  if (!autoClear) return false;
  return fullness >= 0.8 || t - lastSweepT >= 180;
}

export function plowBaseDuration(pileWidth, screenW) {
  return clamp(7 * (pileWidth / Math.max(1, screenW)), 1.8, 7);
}

export function plowVelocity(startX, endX, duration, speedScale) {
  return ((endX - startX) / Math.max(0.001, duration)) * Math.max(0.45, speedScale);
}

export function shedWave(waveMass, dt) {
  return Math.min(waveMass, Math.max(4, waveMass * 9) * dt);
}

export function plowNearLeftEdge(maxLocalX, w) {
  return maxLocalX < 37 + w;
}

export function stepWaveMass(waveMass, gathered, dt) {
  return clamp(waveMass * (1 - 1.4 * dt) + gathered * 0.28, 0, 32);
}

export function santaDropChance(flightCount) {
  const count = Math.max(1, flightCount);
  return 0.5 + 0.48 * Math.pow(0.74, count - 1);
}

export function giftImpactBounce(speed) {
  if (speed > 95) return { bounce: true, vyScale: 0.28, vxScale: 0.45 };
  return { bounce: false, vyScale: 0, vxScale: 1 };
}

export function glintState(age) {
  if (!(age >= 0) || age > 0.5) return null;
  if (age <= 0.18) {
    const u = age / 0.18;
    return { scale: 1 + 0.15 * u, alpha: 0.75 * Math.max(0.35, u) };
  }
  const u = (age - 0.18) / 0.32;
  return { scale: 1.15 + (0.6 - 1.15) * u, alpha: 0.75 * (1 - u) };
}

export class Pile {
  constructor(width, maxH, opts = {}) {
    this.width = Math.max(COL_W, width);
    this.maxH = maxH;
    this.allowMoundGrowth = !!opts.allowMoundGrowth;
    this.n = Math.max(1, Math.ceil(this.width / COL_W));
    this.h = new Float64Array(this.n);
    this.caps = new Float64Array(this.n);
    this.baseCaps = new Float64Array(this.n);
    this.occ = new Uint8Array(this.n);
    this.gap = new Float64Array(this.n);
    this.gap.fill(-1);
    this.recomputeCaps();
  }

  recomputeCaps() {
    const { n, maxH } = this;
    for (let i = 0; i < n; i++) {
      const edgeDist = Math.min(i + 0.5, n - i - 0.5) * COL_W;
      const t = Math.min(1, edgeDist / (maxH * 2.2));
      const cap = maxH * Math.sqrt(Math.max(0, t));
      this.baseCaps[i] = cap;
      this.caps[i] = cap;
    }
  }

  inGap(i) {
    return this.gap[i] >= 0;
  }

  capAt(i) {
    if (this.gap[i] >= 0) return Math.min(this.caps[i], this.gap[i]);
    return this.caps[i];
  }

  setGap(i, limit) {
    if (i < 0 || i >= this.n) return;
    this.gap[i] = limit;
  }

  setGapRange(x0, x1, originX, limit) {
    for (let i = 0; i < this.n; i++) {
      const x = originX + (i + 0.5) * COL_W;
      if (x >= x0 && x <= x1) this.gap[i] = limit;
    }
  }

  add(col, amount) {
    if (!(amount > 0)) return;
    for (const [off, w] of SPREAD_KERNEL) {
      const i = col + off;
      if (i < 0 || i >= this.n || this.occ[i]) continue;
      const addAmt = amount * w;
      const nextH = this.h[i] + addAmt;
      if (this.allowMoundGrowth && !this.inGap(i) && nextH >= this.caps[i] * 0.94) {
        const edgeDist = Math.min(i + 0.5, this.n - i - 0.5) * COL_W;
        const wave = 0.72 + 0.28 * Math.sin(i * 0.045);
        const moundCeiling = this.maxH * (1.75 + 0.55 * wave);
        const edgeT = Math.min(1, edgeDist / (moundCeiling * 1.8));
        this.caps[i] = Math.min(moundCeiling * Math.sqrt(Math.max(0, edgeT)), this.caps[i] + addAmt * 0.35);
      }
      this.h[i] = Math.min(this.capAt(i), Math.max(0, nextH));
    }
  }

  relax() {
    let dirty = false;
    for (let i = 0; i < this.n - 1; i++) {
      if (this.occ[i] || this.occ[i + 1]) continue;
      const d = this.h[i] - this.h[i + 1];
      const ad = Math.abs(d);
      if (ad <= 1) continue;
      const m = (ad - 1) * 0.3 * Math.sign(d);
      this.h[i] = clamp(this.h[i] - m, 0, this.capAt(i));
      this.h[i + 1] = clamp(this.h[i + 1] + m, 0, this.capAt(i + 1));
      if (Math.abs(m) > 0.02) dirty = true;
    }
    return dirty;
  }

  fullness() {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.occ[i] || this.caps[i] <= 0) continue;
      sum += this.h[i] / this.caps[i];
      n += 1;
    }
    return n ? sum / n : 0;
  }

  total() {
    let sum = 0;
    for (let i = 0; i < this.n; i++) sum += this.h[i];
    return sum;
  }

  applyOcclusion(originX, topY, occluders) {
    for (let i = 0; i < this.n; i++) {
      const x = originX + (i + 0.5) * COL_W;
      const y = topY - 1;
      let hit = false;
      for (const occ of occluders) {
        if (x >= occ.x && x <= occ.x + occ.w && y >= occ.y && y <= occ.y + occ.h) {
          hit = true;
          break;
        }
      }
      this.occ[i] = hit ? 1 : 0;
      if (hit) this.h[i] = 0;
    }
  }

  clear() {
    this.h.fill(0);
  }
}

function pileWidthFor(w, inset) {
  return Math.max(24, w - inset * 2);
}

export class SnowEngine {
  constructor(config) {
    this.config = clampSnowConfig({ ...DEFAULT_SNOW_CONFIG, ...(config || {}) });
    this.t = 0;
    this.screenW = 1280;
    this.screenH = 800;
    this.workAreaTop = 0;
    this.platform = "macos";
    this.flakes = [];
    this.clumps = [];
    this.balls = [];
    this.gifts = [];
    this.glints = [];
    this.windows = [];
    this.occluders = [];
    this.dock = null;
    this.ground = null;
    this.trees = [];
    this.plows = [];
    this.flight = null;
    this.fullscreenActive = false;
    this.batterySaverActive = false;
    this.spaceGraceUntilMs = 0;
    this.lastSweepT = 0;
    this._lastAutoFlight = 0;
    this.santaFlightCount = 0;
    this.paused = false;
    this.pointer = null;
    this.bulbs = [];
    this.shakeLog = [];
    this.aurora = null;
    this._lastTsMs = 0;
    this._rng = mulberry32(0x51a07a11);
    this._snowmanSeq = 1;
    this._rebuildGround();
  }

  get inset() {
    return this.platform === "windows" ? 2 : 8;
  }

  get effectiveSaveBattery() {
    return !!this.config.saveBattery || (!!this.config.autoBatterySaver && !!this.batterySaverActive);
  }

  get renderingPaused() {
    return !!this.config.avoidFullscreen && !!this.fullscreenActive;
  }

  resize(w, h) {
    this.screenW = Math.max(80, w);
    this.screenH = Math.max(80, h);
    this._rebuildGround();
    this._layoutTrees();
  }

  setPlatform(platform) {
    this.platform = platform === "windows" ? "windows" : "macos";
  }

  setEnvironment(env = {}) {
    if (typeof env.fullscreenActive === "boolean") this.fullscreenActive = env.fullscreenActive;
    if (typeof env.batterySaverActive === "boolean") this.batterySaverActive = env.batterySaverActive;
    if (env.fullscreenActive) this.config = { ...this.config, interactiveMode: false };
  }

  setConfig(patch) {
    const prevEnabled = this.config.enabled;
    const next = clampSnowConfig({ ...this.config, ...(patch || {}) });
    if (next.enabled && !prevEnabled) next.interactiveMode = false;
    if (!next.enabled) next.interactiveMode = false;
    this.config = next;
    this._layoutTrees();
    if (this.effectiveSaveBattery && this.flakes.length > effectiveTargetFlakes(next.targetFlakes, true)) {
      this.flakes.length = effectiveTargetFlakes(next.targetFlakes, true);
    }
  }

  syncSurfaces(payload = {}) {
    const nowMs = Number.isFinite(payload.tsMs) ? payload.tsMs : this._lastTsMs;
    const dt = this._lastTsMs ? Math.max(0.001, (nowMs - this._lastTsMs) / 1000) : 0.05;
    if (payload.spaceSwitched) this.spaceGraceUntilMs = nowMs + 1000;
    this._lastTsMs = nowMs;
    if (Number.isFinite(payload.screenW)) this.screenW = payload.screenW;
    if (Number.isFinite(payload.screenH)) this.screenH = payload.screenH;
    if (Number.isFinite(payload.workAreaTop)) this.workAreaTop = payload.workAreaTop;
    const windows = (payload.windows || []).slice(0, MAX_WINDOW_SURFACES);
    this.occluders = (payload.occluders || []).slice(0, MAX_OCCLUDERS);
    const grace = nowMs < this.spaceGraceUntilMs;
    const maxima = pileMaxima(this.config.driftDepth);
    const next = [];
    for (const win of windows) {
      const prev = this.windows.find((item) => item.id === win.id);
      if (!prev) {
        next.push(this._makeWindow(win, maxima.window));
        continue;
      }
      const motion = classifyMotion(prev, win, dt, grace ? 0 : nowMs, grace ? 1 : 0);
      if (motion.kind === "rebuild") {
        if (!grace) this._burstPile(prev, 0, 0);
        next.push(this._makeWindow(win, maxima.window));
      } else if (motion.kind === "fling") {
        if (!grace) this._burstPile(prev, motion.flingX, motion.flingY);
        prev.x = win.x;
        prev.y = win.y;
        prev.w = win.w;
        prev.h = win.h;
        prev.topY = win.y;
        next.push(prev);
      } else {
        prev.x = win.x;
        prev.y = win.y;
        prev.w = win.w;
        prev.h = win.h;
        prev.topY = win.y;
        next.push(prev);
      }
    }
    if (!grace) {
      for (const prev of this.windows) {
        if (!windows.some((win) => win.id === prev.id)) this._burstPile(prev, 0, 0);
      }
    }
    for (const surf of next) {
      surf.pile.applyOcclusion(surf.x + surf.inset, surf.topY, this.occluders);
    }
    this.windows = this.config.snowOnWindows ? next : [];
    this._syncDock(payload.dock, maxima.dock);
    this._rebuildGround();
    this._layoutTrees();
    this._layoutGarlands();
  }

  pointerMove(x, y) {
    const prev = this.pointer;
    this.pointer = { x, y, t: this.t };
    if (!prev || !this.config.snowballsEnabled || this.renderingPaused) return null;
    const dx = x - prev.x;
    const dy = y - prev.y;
    const moved = Math.hypot(dx, dy);
    this._touchBulbs(x, y, moved);
    if (Math.abs(dx) <= 0.2) return null;
    return this._roll(prev.x, x, y, dx);
  }

  trigger(action) {
    if (!this.config.enabled) return false;
    if (!SNOW_ACTIONS.includes(action)) return false;
    if (action === "clear_snow") {
      this._clearAll();
      return true;
    }
    if (action === "plow_now") {
      this._launchPlow(this.config.plowStyle);
      return true;
    }
    if (action === "reindeer_now") {
      this._launchFlight();
      return true;
    }
    if (action === "shake_trees" || action === "shake_off") {
      this._shakeTrees(action === "shake_off");
      return true;
    }
    if (action === "build_snowman") {
      this._buildSnowman();
      return true;
    }
    if (action === "snow_burst") {
      this._desktopBurst();
      return true;
    }
    return false;
  }

  step(dt) {
    const step = clamp(dt, 0, 0.05);
    if (this.renderingPaused) {
      this.paused = true;
      return;
    }
    this.paused = false;
    this.t += step;
    const env = this._flakeEnv();
    this._ensureFlakes();
    this.flakes = this.flakes.map((flake) => stepFlake(flake, step, env)).filter((flake) => flake.y < this.screenH + 30);
    this._settleFlakes();
    for (const surf of this._surfaces()) {
      if (surf?.pile) surf.pile.relax();
    }
    this.clumps = this.clumps
      .map((clump) => stepClump(clump, step, this.config.windBias))
      .filter((clump) => clump.y < this.screenH + 40)
      .slice(0, MAX_CLUMPS);
    this._stepBalls(step);
    this._stepGifts(step);
    this._stepPlows(step);
    this._stepFlight(step);
    this._stepGlints(step);
    this._stepTrees(step);
    for (const bulb of this.bulbs) bulb.boost = decayTouchBoost(bulb.boost || 0, step);
    if (shouldDispatchPlow({
      autoClear: this.config.autoClear,
      fullness: this.ground?.pile.fullness() || 0,
      t: this.t,
      lastSweepT: this.lastSweepT,
    }) && this.plows.length === 0) {
      this._launchPlow(this.config.plowStyle);
    }
  }

  _flakeEnv() {
    return {
      t: this.t,
      screenW: this.screenW,
      screenH: this.screenH,
      windBias: this.config.windBias,
      fallSpeed: fallSpeedFor(this.config.targetFlakes),
      gustScale: gustScaleFor(this.config.targetFlakes),
      flakeSizeScale: this.config.flakeSizeScale,
    };
  }

  _ensureFlakes() {
    const target = effectiveTargetFlakes(this.config.targetFlakes, this.effectiveSaveBattery);
    let spawned = 0;
    while (this.flakes.length < target && spawned < 14) {
      this.flakes.push(spawnFlake(this._rng, this.screenW, this.screenH, { fromTop: true }));
      spawned += 1;
    }
    if (this.flakes.length > target) this.flakes.length = target;
  }

  _surfaces() {
    return [...this.windows, this.dock, this.ground].filter(Boolean);
  }

  _rebuildGround() {
    const maxima = pileMaxima(this.config.driftDepth);
    const keep = this.ground && Math.abs(this.ground.w - this.screenW) < 0.5 ? this.ground.pile : null;
    const pile = keep || new Pile(this.screenW, maxima.ground, { allowMoundGrowth: true });
    if (keep && pile.maxH !== maxima.ground) {
      pile.maxH = maxima.ground;
      pile.recomputeCaps();
    }
    if (keep) pile.gap.fill(-1);
    this.ground = {
      id: "ground",
      kind: "ground",
      x: 0,
      y: this.screenH,
      w: this.screenW,
      h: 0,
      topY: this.screenH,
      inset: 0,
      pile,
    };
    if (this.dock) {
      const limit = Math.max(5.5, (this.dock.bottomGap || 0) + 0.5);
      pile.setGapRange(this.dock.x, this.dock.x + this.dock.w, 0, limit);
    }
  }

  _makeWindow(win, maxH) {
    const inset = this.inset;
    const width = pileWidthFor(win.w, inset);
    return {
      id: win.id,
      kind: "window",
      x: win.x,
      y: win.y,
      w: win.w,
      h: win.h,
      topY: win.y,
      inset,
      pile: new Pile(width, maxH),
    };
  }

  _syncDock(dock, maxH) {
    if (!dock || dock.edge !== "bottom" || !this.config.snowOnDock) {
      this.dock = null;
      return;
    }
    const inset = this.inset;
    const width = pileWidthFor(dock.w, inset);
    const prev = this.dock;
    const pile = prev && Math.abs(prev.w - dock.w) <= 0.5 ? prev.pile : new Pile(width, maxH);
    this.dock = {
      id: "dock",
      kind: "dock",
      x: dock.x,
      y: dock.y,
      w: dock.w,
      h: dock.h,
      topY: dock.y,
      inset,
      bottomGap: dock.bottomGap || 0,
      pile,
    };
  }

  _burstPile(surf, flingX, flingY) {
    if (!surf?.pile) return;
    const heights = Array.from(surf.pile.h);
    const { k } = clumpBudget(this.clumps.length, surf.pile.total());
    const spawned = planClumps({
      heights,
      k,
      flingX,
      flingY,
      rng: this._rng,
      ignoreId: surf.id,
      t: this.t,
      originX: surf.x + (surf.inset || 0),
      topY: surf.topY,
    });
    const room = Math.max(0, MAX_CLUMPS - this.clumps.length);
    this.clumps.push(...spawned.slice(0, room));
    surf.pile.clear();
  }

  _hitSurface(x, y) {
    const order = [];
    if (this.dock && this.config.snowOnDock) order.push(this.dock);
    if (this.config.snowOnWindows) order.push(...this.windows);
    if (this.ground) order.push(this.ground);
    for (const surf of order) {
      if (x < surf.x || x > surf.x + surf.w) continue;
      const local = x - surf.x - surf.inset;
      const col = Math.floor(local / COL_W);
      if (col < 0 || col >= surf.pile.n || surf.pile.occ[col]) continue;
      const hh = surf.pile.h[col];
      if (y >= surf.topY - hh - 14 && y <= surf.topY + 6) return { surface: surf, col };
    }
    return null;
  }

  _dropOldestBall() {
    const idx = this.balls.findIndex((ball) => ball.resting && !ball.snowmanId);
    if (idx >= 0) this.balls.splice(idx, 1);
    else if (this.balls.length) this.balls.shift();
  }

  _roll(x0, x1, y) {
    const hit = this._hitSurface(x1, y);
    if (!hit) return null;
    const surf = hit.surface;
    let ball = this.balls.find((item) => item.surfaceId === surf.id && item.resting && !item.snowmanId && Math.abs(item.x - x1) <= item.r + 6);
    if (!ball) {
      if (surf.pile.h[hit.col] <= 1.5) return null;
      if (this.balls.filter((item) => !item.snowmanId).length >= MAX_BALLS) this._dropOldestBall();
      ball = {
        x: x1,
        y: surf.topY - BALL_START_RADIUS,
        r: BALL_START_RADIUS,
        rot: 0,
        vx: 0,
        vy: 0,
        resting: true,
        surfaceId: surf.id,
        surfaceKind: surf.kind,
      };
      this.balls.push(ball);
    }
    const moved = x1 - x0;
    const dir = Math.sign(moved) || 1;
    const frac = scrapeFraction(moved, ball.r);
    const left = Math.min(x0, x1) - 0.8 * ball.r;
    const right = Math.max(x0, x1) + 0.8 * ball.r;
    let collected = 0;
    const origin = surf.x + surf.inset;
    for (let i = 0; i < surf.pile.n; i++) {
      const cx = origin + (i + 0.5) * COL_W;
      if (cx < left || cx > right || surf.pile.occ[i]) continue;
      const take = surf.pile.h[i] * frac;
      surf.pile.h[i] = Math.max(0, surf.pile.h[i] - take);
      collected += take;
    }
    ball.r = growRadius(ball.r, collected);
    ball.rot += moved / Math.max(1, ball.r);
    ball.x = x1;
    ball.y = surf.topY - ball.r;
    const pushed = pushChain(this.balls, ball, dir);
    const minX = surf.x;
    const maxX = surf.x + surf.w;
    for (const item of [ball, ...pushed]) {
      if (surf.kind === "ground") continue;
      if (item.x < minX || item.x > maxX) {
        const chained = item !== ball;
        const vel = edgeFallVelocity(moved, dir, chained);
        item.resting = false;
        item.surfaceId = null;
        item.vx = vel.vx;
        item.vy = vel.vy;
        item.fallFrom = item.y;
      }
    }
    return ball;
  }

  _settleFlakes() {
    for (let i = this.flakes.length - 1; i >= 0; i--) {
      const flake = this.flakes[i];
      const hit = this._hitSurface(flake.x, flake.y);
      if (!hit) continue;
      const gain = hit.surface.kind === "dock" ? 3 : 1;
      const amount = hit.surface.kind === "ground" ? flake.size * 0.12 : flake.size * 0.16 * (hit.surface.kind === "dock" ? gain : 1);
      hit.surface.pile.add(hit.col, amount);
      if (hit.surface.kind === "dock" && this.ground) this.ground.pile.add(Math.floor(flake.x / COL_W), flake.size * 0.15);
      if (flake.sparkle) this._spawnGlint(flake.x, hit.surface.topY - hit.surface.pile.h[hit.col]);
      this.flakes.splice(i, 1);
    }
  }

  _spawnGlint(x, y) {
    if (this.glints.length >= MAX_GLINTS) this.glints.shift();
    this.glints.push({ x, y, age: 0, color: "#FFCC6B" });
  }

  _stepGlints(dt) {
    for (const glint of this.glints) glint.age += dt;
    this.glints = this.glints.filter((glint) => glint.age <= 0.5);
  }

  _stepBalls(dt) {
    for (const ball of this.balls) {
      if (ball.resting) continue;
      ball.vy += GRAVITY * dt;
      ball.vx *= Math.max(0, 1 - 1.2 * dt);
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      const hit = this._hitSurface(ball.x, ball.y + ball.r);
      if (!hit) continue;
      if (ball.ignoreUntil && this.t < ball.ignoreUntil && hit.surface.id === ball.ignoreId) continue;
      const fallDist = ball.fallFrom != null ? hit.surface.topY - ball.fallFrom : Math.abs(ball.vy) * 0.2;
      const shatter = shouldShatter({
        surface: hit.surface.kind,
        fallDist,
        vy: ball.vy,
        burstOnLand: !!ball.burstOnLand,
      });
      if (shatter) {
        const snow = splatDeposit(ball.r);
        const span = Math.max(2, Math.floor((1.4 * ball.r) / COL_W));
        for (let k = -span; k <= span; k++) {
          const col = hit.col + k;
          const weight = 1 - Math.abs(k) / (span + 1);
          if (weight > 0) hit.surface.pile.add(col, (snow * weight) / (span + 1));
        }
        ball.dead = true;
      } else {
        ball.resting = true;
        ball.surfaceId = hit.surface.id;
        ball.surfaceKind = hit.surface.kind;
        ball.y = hit.surface.topY - ball.r;
        ball.vx = slideVx(ball.vx);
        ball.vy = 0;
      }
    }
    this.balls = this.balls.filter((ball) => !ball.dead);
    formSnowmanIfStacked(this.balls);
  }

  _layoutTrees() {
    if (!this.config.christmasTreesEnabled) {
      this.trees = [];
      return;
    }
    let mode = this.config.christmasTreePlacement;
    if (mode === 0 && !this.dock) mode = 1;
    const spots = [];
    const pushDock = () => {
      if (!this.dock) return;
      spots.push({ x: this.dock.x + this.dock.w * 0.03, y: this.dock.y, baseScale: 0.84 });
      spots.push({ x: this.dock.x + this.dock.w * 0.97, y: this.dock.y, baseScale: 0.84 });
    };
    const pushGround = () => {
      const margin = Math.min(92, this.screenW * 0.12);
      spots.push({ x: margin, y: this.screenH - 8, baseScale: 1.12 });
      spots.push({ x: this.screenW - margin, y: this.screenH - 8, baseScale: 1.12 });
    };
    if (mode === 0) pushDock();
    else if (mode === 1) pushGround();
    else {
      pushDock();
      pushGround();
    }
    this.trees = spots.map((spot, index) => {
      const prev = this.trees[index];
      return {
        ...spot,
        scale: prev?.scale || spot.baseScale,
        gifts: prev?.gifts || [],
        shakes: prev?.shakes || [],
      };
    });
  }

  _layoutGarlands() {
    if (!this.config.garlandsEnabled) {
      this.bulbs = [];
      return;
    }
    const top = planGarland({
      width: this.screenW + 20,
      sag: 18,
      swagTargetW: 148,
      y0: this.workAreaTop,
    });
    const bulbs = top.bulbs.map((bulb, index) => ({ ...bulb, index, boost: 0, swingUntil: -1 }));
    const windows = [...this.windows]
      .filter((win) => win.w >= 140 && win.topY >= 16)
      .slice(0, MAX_GARLAND_WINDOWS);
    for (const win of windows) {
      const g = planGarland({ width: win.w, sag: 11, swagTargetW: 112, y0: win.topY, inset: 14 });
      for (const bulb of g.bulbs) {
        bulbs.push({ ...bulb, x: bulb.x + win.x, index: bulbs.length, boost: 0, swingUntil: -1 });
      }
    }
    this.bulbs = bulbs;
  }

  _touchBulbs(x, y, moved) {
    if (moved <= 1.5) return;
    for (const bulb of this.bulbs) {
      const dist = Math.hypot(bulb.x - x, bulb.y - y);
      const since = this.t - (bulb.lastTouch || -10);
      if (!bulbPendulumTriggered(dist, moved, since)) continue;
      bulb.lastTouch = this.t;
      bulb.swingUntil = this.t + 0.5;
      bulb.swingStart = this.t;
      bulb.boost = 1;
    }
  }

  _shakeTrees(forceDrop) {
    this.shakeLog.push(this.t);
    this.shakeLog = this.shakeLog.filter((stamp) => this.t - stamp <= 2.4);
    if (auroraFromShakes(this.shakeLog, this.t)) {
      this.aurora = { age: 0, x: this.trees[0]?.x || this.screenW * 0.5, y: (this.trees[0]?.y || this.screenH) - 70 };
    }
    for (const tree of this.trees) {
      tree.shakes.push(this.t);
      if (forceDrop || tree.gifts.length >= 9) {
        this._dropTreeGifts(tree);
      } else if (tree.gifts.length < 9) {
        tree.gifts.push({ slot: tree.gifts.length, variant: tree.gifts.length % 4 });
      }
    }
  }

  _dropTreeGifts(tree) {
    for (const gift of tree.gifts) {
      if (this.gifts.length >= MAX_GIFTS) break;
      this.gifts.push({
        x: tree.x,
        y: tree.y - 40,
        vx: (this._rng() * 190 - 95),
        vy: -(90 + this._rng() * 85),
        rot: 0,
        rotVel: this._rng() * 9 - 4.5,
        variant: gift.variant,
        age: 0,
        landed: false,
        bounces: 0,
      });
    }
    tree.gifts = [];
  }

  _stepTrees(dt) {
    for (const tree of this.trees) {
      const target = treeTargetScale(tree.baseScale, tree.gifts.length);
      tree.scale = blendScale(tree.scale, target, dt);
    }
    if (this.aurora) {
      this.aurora.age += dt;
      if (this.aurora.age > 0.85) this.aurora = null;
    }
  }

  _launchPlow(style) {
    const surf = this.ground;
    if (!surf) return;
    const scale = 1;
    const duration = plowBaseDuration(surf.w, this.screenW);
    const startX = this.screenW + 80;
    const endX = -120;
    this.plows.push({
      style: clamp(style | 0, 0, 3),
      x: startX,
      y: surf.topY,
      startX,
      endX,
      scale,
      speed: plowVelocity(startX, endX, duration, this.config.plowSpeedScale),
      waveMass: 0,
      surfaceId: surf.id,
      alive: true,
    });
    this.lastSweepT = this.t;
  }

  _stepPlows(dt) {
    for (const plow of this.plows) {
      plow.x += plow.speed * dt;
      const tip = plow.x - 42 * plow.scale;
      let gathered = 0;
      if (this.ground) {
        const origin = this.ground.x;
        for (let i = 0; i < this.ground.pile.n; i++) {
          const cx = origin + (i + 0.5) * COL_W;
          if (cx < tip - 8 || cx > tip + 6) continue;
          gathered += this.ground.pile.h[i];
          this.ground.pile.h[i] = 0;
        }
      }
      plow.waveMass = stepWaveMass(plow.waveMass, gathered, dt);
      if (plow.x < -40) plow.alive = false;
    }
    this.plows = this.plows.filter((plow) => plow.alive);
  }

  _launchFlight() {
    this.santaFlightCount += 1;
    const dir = this._rng() < 0.5 ? 1 : -1;
    this.flight = {
      dir,
      age: 0,
      duration: 9,
      y: this.screenH * (0.10 + this._rng() * 0.12),
      withSanta: !!this.config.santaWithReindeer,
      dropChance: santaDropChance(this.santaFlightCount),
      nextDrop: 0.4,
    };
  }

  _stepFlight(dt) {
    if (!this.flight) {
      if (this.config.enabled && this.t - (this._lastAutoFlight || 0) >= this.config.reindeerIntervalSec) {
        this._lastAutoFlight = this.t;
        this._launchFlight();
      }
      return;
    }
    this.flight.age += dt;
    const u = clamp(this.flight.age / this.flight.duration, 0, 1);
    const eased = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
    const span = this.screenW + 420;
    this.flight.x = this.flight.dir > 0 ? -210 + eased * span : this.screenW + 210 - eased * span;
    this.flight.bob = Math.sin(this.flight.age * Math.PI * 2 / 1.5) * 6;
    if (this.flight.x > 10 && this.flight.x < this.screenW - 10 && this.flight.age >= this.flight.nextDrop && this._rng() < this.flight.dropChance) {
      const n = 2 + Math.floor(this._rng() * 2);
      for (let i = 0; i < n && this.gifts.length < MAX_GIFTS; i++) {
        this.gifts.push({
          x: this.flight.x,
          y: this.flight.y + this.flight.bob,
          vx: this.flight.dir * (this._rng() * 130 - 55) + (this._rng() * 90 - 45),
          vy: -(20 + this._rng() * 75),
          rot: 0,
          rotVel: this._rng() * 6.8 - 3.4,
          variant: Math.floor(this._rng() * 4),
          age: 0,
          landed: false,
          bounces: 0,
        });
      }
      this.flight.nextDrop = this.flight.age + 0.28;
    }
    if (this.flight.age >= this.flight.duration) this.flight = null;
  }

  _stepGifts(dt) {
    for (const gift of this.gifts) {
      gift.age += dt;
      if (gift.landed) {
        if (gift.age > 36) gift.fade = (gift.age - 36) / 0.8;
        continue;
      }
      gift.vy += GIFT_GRAVITY * dt;
      gift.vx += this.config.windBias * 28 * dt;
      gift.x += gift.vx * dt;
      gift.y += gift.vy * dt;
      gift.rot += gift.rotVel * dt;
      if (gift.y >= this.screenH - 8) {
        const speed = Math.hypot(gift.vx, gift.vy);
        const bounce = giftImpactBounce(speed);
        if (bounce.bounce && gift.bounces < 1) {
          gift.vy = -Math.abs(gift.vy) * bounce.vyScale;
          gift.vx *= bounce.vxScale;
          gift.bounces += 1;
          gift.y = this.screenH - 8;
        } else {
          gift.landed = true;
          gift.vy = 0;
          gift.vx = 0;
          gift.rotVel = 0;
          gift.y = this.screenH - 8;
          gift.age = 0;
        }
      }
    }
    this.gifts = this.gifts.filter((gift) => (gift.fade || 0) < 1).slice(0, MAX_GIFTS);
  }

  _buildSnowman() {
    const recipe = snowmanRecipe(this._rng);
    const surf = recipe.onDock && this.dock ? this.dock : this.ground;
    if (!surf) return;
    const x = surf.x + surf.w * 0.5;
    let y = surf.topY;
    const parts = [];
    for (const r of recipe.radii) {
      y = parts.length === 0 ? surf.topY - r : stackedY(parts[parts.length - 1], { r });
      const ball = {
        x,
        y,
        r,
        rot: 0,
        vx: 0,
        vy: 0,
        resting: true,
        surfaceId: surf.id,
        surfaceKind: surf.kind,
      };
      parts.push(ball);
      this.balls.push(ball);
    }
    const man = makeSnowman(parts);
    for (const part of parts) part.snowmanId = man.id;
  }

  _clearAll() {
    for (const surf of this._surfaces()) surf.pile.clear();
    this.clumps = [];
    this.balls = [];
    this.gifts = [];
    this.glints = [];
  }

  _desktopBurst() {
    const count = this.effectiveSaveBattery ? 110 : 220;
    for (let i = 0; i < count; i++) {
      this.clumps.push({
        x: this._rng() * this.screenW,
        y: -10,
        size: 2.5 + this._rng() * 2.5,
        vx: this._rng() * 80 - 40,
        vy: 40 + this._rng() * 80,
        ignoreId: null,
        ignoreUntil: 0,
        canSettle: true,
        sourceTopY: -10,
      });
    }
    this.clumps = this.clumps.slice(0, MAX_CLUMPS);
  }
}
