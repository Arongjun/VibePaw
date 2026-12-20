// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * SnowTale 精华跨平台物理与节日状态机。
 * 零 DOM、零 Canvas、零 Tauri，可直接在 Node 中单测。
 * 坐标：目标显示器局部逻辑像素，左上原点，Y 向下。
 */

import { SnowMerge } from "./snow-merge.js";
import { SnowBowling } from "./snow-bowling.js";
import { FestivalClock, canLand, parcelSite, planParcel } from "./snow-festival.js";

export const COL_W = 3;
export const GRAVITY = 900;
export const GIFT_GRAVITY = 900 * 0.34;
export const MAX_CLUMPS = 900;
export const MAX_BALLS = 20;
export const MAX_GIFTS = 72;
export const MAX_GLINTS = 24;
export const MAX_GARLAND_WINDOWS = 8;
export const MAX_WINDOW_SURFACES = 24;
// Lazily retain at most one same-size bank per covered Windows ledge.
// ~8K CSS wide, <= 512 KiB across all 24 possible window banks.
const MAX_COVERED_LEDGE_COLUMNS = 2730;
export const MAX_OCCLUDERS = 48;
export const BALL_START_RADIUS = 3;
export const BALL_MAX_RADIUS = 28;
export const FLAKE_MIN = 40;
export const FLAKE_MAX = 950;
export const BATTERY_FLAKE_CAP = 140;
export const WATERFALL_BURST = 12;
export const WORKSHOP_RADII = Object.freeze([24, 18, 15]);
const WORKSHOP_DISTANCE = Object.freeze([228, 184, 140]);

// In a crowded scene, group each unsupported span into a handful of tufts.
// A centered resize can drop two edges before the remaining ledge disappears.
function fallBudget(total) {
  const partial = Math.floor(total * 2 / 3);
  return Object.freeze({ total, partial, edge: Math.ceil(partial / 6), fall: Math.ceil(total / 6) });
}
const LEDGE_BUDGET = fallBudget(96);
const BATTERY_LEDGE_BUDGET = fallBudget(40);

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
  "blizzard",
  "shake",
  "spawn_snowman",
  "spawn_plow",
  "spawn_santa",
  "reset_snow",
  "plow_now",
  "reindeer_now",
  "snow_buddy_now",
  "shake_trees",
  "build_snowman",
  "snow_workshop",
  "close_workshop",
  "snow_bowling",
  "snow_merge",
  "close_snow_minigame",
  "night_route",
  "stop_night_route",
  "snow_burst",
  "shake_off",
  "clear_snow",
  "add_tree",
  "remove_tree",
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
  desktopIconSpace: 0,
  flakeSizeScale: 1.0,
  windBias: 0.0,
  driftDepth: 24.0,
  snowOnWindows: true,
  snowOnDock: true,
  externalDisplaySnow: false,
  includeVirtualDisplays: false,
  garlandsEnabled: true,
  windowGarlands: false,
  garlandPreset: 0,
  garlandTwinkle: 0.45,
  christmasTreesEnabled: true,
  christmasTreePlacement: 0,
  autoClear: true,
  plowStyle: 0,
  plowSpeedScale: 1.0,
  reindeerIntervalSec: 300,
  santaWithReindeer: true,
  snowballsEnabled: true,
  interactiveMode: false,
  audioEnabled: false,
  audioVolume: 0.45,
  avoidFullscreen: true,
  saveBattery: false,
  autoBatterySaver: true,
  hideFromScreenCapture: false,
});

const NUMERIC_LIMITS = {
  targetFlakes: [40, 950, true],
  desktopIconSpace: [0, 3, true],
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

// Shared by the menu and panel. Only their own IPC adapters know which routes
// they may use. Keep the latest optimistic value per field across Channel echoes.
export function createSnowConfigQueue(initial, read, write, paint) {
  const snapshot = { ...initial };
  const pending = new Map();
  const failed = new Set();
  const jobs = [];
  let sequence = 0;
  let revision = 0;
  let busy = false;

  function render() {
    const view = { ...snapshot };
    for (const [key, entry] of pending) view[key] = entry.value;
    paint(view, failed.size > 0);
  }

  function receive(config) {
    if (!config) return;
    revision++;
    Object.assign(snapshot, config);
    render();
  }

  async function refresh() {
    const version = ++revision;
    try {
      const config = await read();
      if (version === revision) receive(config);
    } catch { /* keep the last confirmed snapshot */ }
  }

  async function drain() {
    if (busy) return;
    busy = true;
    while (jobs.length) {
      const { patch, id, preview } = jobs.shift();
      const version = ++revision;
      const keys = Object.keys(patch);
      try {
        const result = await write(patch, preview);
        if (revision === version) Object.assign(snapshot, result);
        if (!preview) for (const key of keys) failed.delete(key);
      } catch {
        if (!preview) for (const key of keys) failed.add(key);
        await refresh();
      }
      revision++;
      for (const key of keys) if (pending.get(key)?.id === id) pending.delete(key);
      render();
    }
    busy = false;
  }

  function submit(patch, preview = false) {
    const id = ++sequence;
    for (const [key, value] of Object.entries(patch)) pending.set(key, { id, value });
    const last = jobs.at(-1);
    if (preview && last?.preview) {
      Object.assign(last.patch, patch);
      for (const key of Object.keys(last.patch)) pending.get(key).id = id;
      last.id = id;
    } else {
      jobs.push({ patch: { ...patch }, id, preview });
    }
    render();
    void drain();
  }
  return { receive, refresh, submit };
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

// Three quick reversals with a real excursion: a deliberate left/right
// shake, not one drag, a slow correction, or OS pixel rounding.
function detectLedgeShake(surf, dx, dy, dt, nowMs) {
  if (!dx && !dy) return false;
  if (Math.abs(dx) < Math.abs(dy) * 1.4 || Math.abs(dx) / Math.max(dt, 0.012) < LEDGE_SHAKE_SPEED) {
    // Permit a small slow sample around the turning point, not a slow drag.
    if (Math.abs(dx) + Math.abs(dy) > 6) surf.ledgeShake = null;
    return false;
  }
  const sign = Math.sign(dx);
  const distance = Math.abs(dx);
  let shake = surf.ledgeShake;
  if (!shake || nowMs - shake.last > LEDGE_SHAKE_GAP_MS || nowMs - shake.start > LEDGE_SHAKE_CYCLE_MS) {
    surf.ledgeShake = { sign, distance, reversals: 0, last: nowMs, start: nowMs };
    return false;
  }
  shake.last = nowMs;
  if (sign === shake.sign) shake.distance += distance;
  else {
    shake.reversals = shake.distance >= LEDGE_SHAKE_LEG ? shake.reversals + 1 : 0;
    shake.sign = sign;
    shake.distance = distance;
  }
  if (shake.reversals < 3 || shake.distance < LEDGE_SHAKE_LEG) return false;
  surf.ledgeShake = null;
  return true;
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

export function resetFlake(flake, rng, screenW, screenH, opt = {}) {
  const rolled = layerForUnit(rng());
  // Recycling keeps the flake's depth layer and front/back identity so the population stays at ~12.6% front flakes.
  const keep = !!opt.keepKind && Number.isInteger(flake.layer);
  const layer = keep ? LAYERS[flake.layer] : rolled;
  const lerp = (pair) => pair[0] + (pair[1] - pair[0]) * rng();
  const shimmer = rng();
  const frontRoll = layer.id === 0 && rng() < layer.frontChance;
  const inFront = keep ? !!flake.inFront : frontRoll;
  flake.layer = layer.id;
  flake.x = opt.x ?? (opt.originX ?? 0) + rng() * screenW;
  flake.y = opt.y ?? (opt.fromTop ? -8 - rng() * 48 : rng() * screenH);
  flake.prevY = flake.y;
  flake.size = lerp(layer.size);
  flake.speed = lerp(layer.speed);
  flake.alpha = lerp(layer.alpha);
  flake.swayAmp = lerp(layer.sway);
  flake.swayFreq = 0.6 + rng() * 1.0;
  flake.windFactor = layer.wind;
  flake.phase = rng() * Math.PI * 2;
  // Only a few close flakes resolve into six arms. Keep the original roll
  // for glints so drawing choices never advance the physics RNG.
  flake.sparkle = shimmer < layer.sparkle;
  flake.crystal = layer.id === 2 && shimmer < 0.18;
  flake.inFront = inFront;
  flake.z = layer.z;
  flake.rot = rng() * Math.PI * 2;
  flake.pvx = 0;
  flake.fade = 1;
  flake.drawAlpha = flake.alpha;
  flake.visual = flake.size * 2.2;
  return flake;
}

export function spawnFlake(rng, screenW, screenH, opt = {}) {
  return resetFlake({}, rng, screenW, screenH, opt);
}

/** In-place flake integration: zero allocation in the hot loop. */
export function stepFlakeInPlace(flake, dt, env) {
  const gust = env.gust ?? gustAt(env.t, env.gustScale);
  const wind = windAt(env.windBias, gust);
  const sway = env.reducedMotion ? 0 : Math.sin(env.t * flake.swayFreq + flake.phase) * flake.swayAmp;
  const push = flake.pvx || 0;
  let breeze = 0;
  if (env.front && !flake.inFront) {
    const r = (flake.x - env.frontX + (flake.y - env.screenH * 0.5) * 0.11) * env.invWidth;
    if (r > -1 && r < 1) breeze = (1 - r * r) ** 2;
  }
  let x = flake.x + ((wind + (breeze ? env.frontWind * breeze : 0)) * flake.windFactor + sway + push) * dt;
  if (push) flake.pvx = Math.abs(push) < 0.5 ? 0 : push * Math.max(0, 1 - 2.6 * dt);
  flake.prevY = flake.y;
  const y = flake.y + flake.speed * env.fallSpeed * (1 - breeze * 0.38) * dt;
  const left = (env.originX ?? 0) - 40;
  const right = (env.originX ?? 0) + env.screenW + 40;
  if (x < left) x = right - (left - x);
  else if (x > right) x = left + (x - right);
  const fade = verticalFade(y, env.screenH);
  const twinkle = flake.sparkle && !env.reducedMotion ? (0.84 + 0.16 * Math.sin(env.t * 1.8 + flake.phase * 3)) : 1;
  flake.x = x;
  flake.y = y;
  flake.fade = fade;
  flake.drawAlpha = flake.alpha * fade * twinkle * (flake.inFront ? 0.42 : 1);
  flake.visual = flake.size * (flake.crystal ? 2.75 : 2.1) * env.flakeSizeScale * (0.3 + 0.7 * fade);
  if (flake.crystal && !env.reducedMotion) flake.rot += 0.28 * dt;
  return flake;
}

export function stepFlake(flake, dt, env) {
  return stepFlakeInPlace({ ...flake }, dt, env);
}

/** Strict swept crossing: the flake was above (or on) the surface last frame and is below it now. */
export function crossesSurface(prevY, y, surfaceY) {
  return prevY <= surfaceY && y > surfaceY;
}

/** Share of flakes that drift in front of windows (far layer share × front chance ≈ 12.6%). */
export const FRONT_FLAKE_SHARE = 0.28 * 0.45;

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

export function planClumps({ heights, baseY, pitch = COL_W, k, flingX, flingY, rng, ignoreId, t, originX = 0, topY = 0 }) {
  const clumps = [];
  for (let c = 0; c < heights.length; c++) {
    if (heights[c] <= 0.6) continue;
    const amount = (heights[c] / 3.5) * k;
    const whole = Math.floor(amount);
    const count = whole + (rng() < amount - whole ? 1 : 0);
    for (let n = 0; n < count; n++) {
      const size = 2.5 + rng() * 2.5;
      clumps.push({
        x: originX + (c + 0.5) * pitch,
        y: topY + (baseY?.[c] ?? 0) - heights[c] * rng(),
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

export function stepClumpInPlace(clump, dt, windBias) {
  const vy = (clump.vy || 0) + GRAVITY * dt;
  const vx = (clump.vx || 0) * Math.max(0, 1 - 1.2 * dt);
  clump.prevY = clump.y;
  clump.vx = vx;
  clump.vy = vy;
  clump.x += (vx + windBias * 55) * dt;
  clump.y += vy * dt;
  return clump;
}

export function stepClump(clump, dt, windBias) {
  return stepClumpInPlace({ ...clump }, dt, windBias);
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
  // Never turn an incidental alignment (e.g. two overlapping window edges)
  // into a snowman. Only a successful drop creates the two support links.
  const resting = balls.filter((b) => b.resting && !b.dead && !b.held && !b.snowmanId);
  for (const head of resting) {
    const mid = head.on;
    const base = mid?.on;
    if (!base || base.on || !resting.includes(mid) || !resting.includes(base)) continue;
    if (head.surfaceId !== base.surfaceId || mid.surfaceId !== base.surfaceId) continue;
    if (!isStackTarget(head, mid) || !isStackTarget(mid, base) || resting.some((b) => b.on === head)) continue;
    const man = makeSnowman([base, mid, head]);
    for (const part of man.parts) part.snowmanId = man.id;
    return man;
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
  if (twinkle === 0) return { freq: 0, amp: 0, phase: 0, s: 0.5, alpha: 0.85, scale: 1 };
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

export const AURORA_LIFE = 0.85;
export const MAX_SPARKS = 320;
export const MAX_SPRAY = 240;
export const MAX_TRAIL = 140;
export const MAX_TREES = 8;
export const FLING_KNOCK_SPEED = 260;
const LEDGE_TRAVEL = 6;
const LEDGE_COOLDOWN_MS = 420;
const LEDGE_SPEED_LOW = 90;
const LEDGE_SPEED_HIGH = 720;
const LEDGE_SHAKE_SPEED = 260;
const LEDGE_SHAKE_LEG = 18;
const LEDGE_SHAKE_GAP_MS = 380;
const LEDGE_SHAKE_CYCLE_MS = 1400;
const LEDGE_RELEASE_BANDS = 9;
const LEDGE_RELEASE_STAGGER = 0.064;
const LEDGE_RELEASE_SOFTEN = 0.115;
const LEDGE_RELEASE_DURATION = (LEDGE_RELEASE_BANDS - 1) * LEDGE_RELEASE_STAGGER + LEDGE_RELEASE_SOFTEN;
const KERNEL_WEIGHT = SPREAD_KERNEL.reduce((sum, [, w]) => sum + w, 0);
export const POINTER_WIND_RADIUS = 65;
export const PLOW_TIP_DURATION = 0.72;
export const LEG_PERIOD = 0.34;
export const BEACON_PERIOD = 0.26;
export const ENGINE_SHAKE_PERIOD = 0.09;
export const TRAIL_INTERVAL = 0.09;

/** Centres of the three stacked snowman balls (Y-down): each ball sinks 18% of its own radius into the one below. */
export function snowmanCenters(baseY, radii) {
  const [rb, rm, rh] = radii;
  const yb = baseY - rb;
  const ym = yb - rb - rm * 0.82;
  const yh = ym - rm - rh * 0.82;
  return [yb, ym, yh];
}

/** Staggered spring-pop scale used when a snowman pops out: 0.2 -> 1.08 -> 1.0. */
export function popScale(age) {
  if (!(age >= 0)) return 0;
  if (age < 0.16) return 0.2 + (1.08 - 0.2) * (age / 0.16);
  if (age < 0.3) return 1.08 - 0.08 * ((age - 0.16) / 0.14);
  return 1;
}

/** Expanding aurora halo: radius 16 -> 88, alpha 0.88 -> 0 over AURORA_LIFE. */
export function auroraState(age, life = AURORA_LIFE) {
  if (!(age >= 0) || age > life) return null;
  const u = age / life;
  const ease = 1 - Math.pow(1 - u, 3);
  return { radius: 16 + (88 - 16) * ease, alpha: 0.88 * (1 - u), u };
}

/** Running leg swing in radians for reindeer `index` at time `t` (alternating gallop). */
export function legSwing(t, index, pair = 0) {
  return 0.72 * Math.sin((t * Math.PI * 2) / LEG_PERIOD + index * 0.9 + pair * Math.PI);
}

/** Horizontal mirror for the sleigh team: the team always faces its direction of travel. */
export function flightFacing(dir) {
  return dir < 0 ? -1 : 1;
}

export function beaconPulse(t) {
  return 0.5 + 0.5 * Math.sin((t * Math.PI * 2) / BEACON_PERIOD);
}

export function engineShake(t) {
  return 0.8 * Math.sin((t * Math.PI * 2) / ENGINE_SHAKE_PERIOD);
}

/** Height of the curled snow wave in front of the blade (unscaled px). */
export function plowWaveHeight(waveMass) {
  return 2.5 + Math.min(24, Math.max(0, waveMass) * 0.85);
}

/**
 * Unify windows and occluders into one front-to-back list. Smaller zOrder = closer to the viewer.
 * Legacy payloads (windows without zOrder) keep their enumeration order and treat occluders as front-most.
 */
export function normalizeRects(windows = [], occluders = []) {
  const out = [];
  const hasZ = windows.some((win) => Number.isFinite(win?.zOrder));
  windows.forEach((win, index) => {
    if (!win) return;
    out.push({ id: win.id, kind: "window", cornerRadius: windowRadius(win), x: win.x, y: win.y, w: win.w, h: win.h, zOrder: Number.isFinite(win.zOrder) ? win.zOrder : index });
  });
  for (const occ of occluders) {
    if (!occ) continue;
    const z = hasZ && Number.isFinite(occ.zOrder) ? occ.zOrder : -1;
    const dup = out.some((r) => r.kind === "window" && r.zOrder === z && Math.abs(r.x - occ.x) < 0.5 && Math.abs(r.y - occ.y) < 0.5
      && Math.abs(r.w - occ.w) < 0.5 && Math.abs(r.h - occ.h) < 0.5);
    if (dup) continue;
    out.push({ id: null, kind: "occluder", x: occ.x, y: occ.y, w: occ.w, h: occ.h, zOrder: z });
  }
  out.sort((a, b) => a.zOrder - b.zOrder);
  return out;
}

export function rectContains(r, x, y) {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

/** True when a rect strictly in front of depth `z` covers (x, y). */
export function occludedAt(rects, x, y, z) {
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (r.zOrder >= z) break;
    if (rectContains(r, x, y)) return true;
  }
  return false;
}

/** Choose the emptiest spot on a surface for a new ball/tree (largest gap to anything already there). */
export function pickOpenColumn(surface, radius, takenXs, rng = Math.random) {
  const lo = surface.x + radius + 8;
  const hi = surface.x + surface.w - radius - 8;
  if (hi <= lo) return surface.x + surface.w * 0.5;
  let bestX = lo + (hi - lo) * 0.5;
  let bestScore = -1;
  const steps = Math.max(6, Math.min(48, Math.floor((hi - lo) / 12)));
  for (let s = 0; s <= steps; s++) {
    const x = lo + ((hi - lo) * s) / steps;
    let score = Infinity;
    for (const tx of takenXs) score = Math.min(score, Math.abs(tx - x));
    if (score === Infinity) score = 1e6 - Math.abs(x - (lo + hi) / 2);
    score += rng() * 0.5;
    if (score > bestScore) {
      bestScore = score;
      bestX = x;
    }
  }
  return bestX;
}

export class Pile {
  constructor(width, maxH, opts = {}) {
    this.width = Math.max(COL_W, width);
    this.maxH = maxH;
    this.allowMoundGrowth = !!opts.allowMoundGrowth;
    this.ledgeGrain = opts.ledgeGrain ?? null;
    this.n = Math.max(1, Math.ceil(this.width / COL_W));
    this.h = new Float64Array(this.n);
    this.caps = new Float64Array(this.n);
    this.baseY = null;
    this.pitch = COL_W;
    this.occ = new Uint8Array(this.n);
    this._occEdges = new Int32Array(this.n + 1);
    this.coveredHeights = null;
    this.gap = new Float64Array(this.n);
    this.gap.fill(-1);
    this.supportLo = 0;
    this.supportHi = this.n;
    this.cornerRadius = 0;
    this.flatLo = 0;
    this.flatHi = this.n;
    this.maxDrop = 0;
    this.estimated = false;
    this.powderLo = 0;
    this.version = 0;
    if (opts.cornerRadius) this.setRoundedSupport(opts.cornerRadius, opts.inset ?? 0, opts.estimated);
    else this.recomputeCaps();
  }

  // Only re-evaluate on a shape change. The normal of a circular shoulder
  // has horizontal component sin(theta) = (radius - edge distance) / radius.
  // At sin(theta) > 3/4 loose snow slides off (earlier on estimated shelves).
  // Share any fractional remainder over the existing cells. The final sample
  // is then as far from the real right edge as the first is from the left.
  setRoundedSupport(radius, inset = 0, estimated = false) {
    if (!(Number.isFinite(radius) && Number.isFinite(inset) && inset >= 0 &&
          radius >= 1 && radius <= this.width / 2 + inset)) {
      this.recomputeCaps();
      return;
    }
    this.cornerRadius = radius;
    this.estimated = estimated;
    this.bend = radius - inset;
    const pitch = this.pitch = this.width / this.n;
    // With no measured contour, airborne powder follows the shallowest
    // tested arc (h/3), but a bank can only stand where even a semicircle
    // (h/2) is within 0.5pt of its top. No persistent hairline in between.
    this.powderLo = clamp(Math.ceil((radius / 4 - inset) / pitch), 0, Math.floor(this.n / 2));
    const outer = radius * 1.5;
    this.supportLo = estimated
      ? clamp(Math.ceil((outer - Math.sqrt(outer - 0.25)) / pitch), this.powderLo, Math.floor(this.n / 2))
      : this.powderLo;
    this.supportHi = this.n - this.supportLo;
    this.flatLo = clamp(Math.ceil(this.bend / pitch - 0.5), this.supportLo, Math.floor(this.n / 2));
    this.flatHi = this.n - this.flatLo;
    this.gap.fill(0, 0, this.supportLo);
    this.gap.fill(0, this.supportHi);
    this.occ.fill(1, 0, this.supportLo);
    this.occ.fill(1, this.supportHi);
    this.maxDrop = this.contactY(this.supportLo * pitch);
    if (this.maxDrop > 0 || this.powderLo < this.supportLo) {
      this.baseY = new Float32Array(this.n);
      for (let i = this.powderLo; i < this.flatLo; i++) {
        this.baseY[i] = this.baseY[this.n - 1 - i] = this.contactY((i + 0.5) * pitch);
      }
    }
    this.recomputeCaps();
  }

  contactY(x) {
    const dx = this.bend - Math.min(x, this.width - x);
    const r = this.cornerRadius;
    return dx > 0 ? r - Math.sqrt(Math.max(0, r * r - dx * dx)) : 0;
  }

  /** Mark the heightfield as changed so cached render paths are rebuilt. */
  touch() {
    this.version += 1;
  }

  setMaxHeight(height) {
    this.maxH = height;
    this.recomputeCaps();
    for (let i = 0; i < this.n; i++) {
      const cap = this.capAt(i);
      this.h[i] = Math.min(this.h[i], cap);
      if (this.coveredHeights) this.coveredHeights[i] = Math.min(this.coveredHeights[i], cap);
    }
  }

  recomputeCaps() {
    const { n, maxH } = this;
    for (let i = 0; i < n; i++) {
      const edgeDist = Math.min(i + 0.5 - this.supportLo, this.supportHi - i - 0.5) * this.pitch;
      const t = Math.min(1, edgeDist / (maxH * 2.2));
      const dome = maxH * Math.sqrt(Math.max(0, t));
      // cos²(theta) progressively thins the cap down the shoulder.
      const normal = this.baseY ? 1 - this.baseY[i] / this.cornerRadius : 1;
      let cap = this.cornerRadius ? Math.min(dome, Math.max(0, 0.82 * edgeDist)) * normal * normal : dome;
      // Fixed window-local relief, not a paint layer. The measured shoulder
      // still decides where snow can stand; only its stable bed depth varies.
      if (this.ledgeGrain !== null) {
        const x = (i + 0.5) * this.pitch;
        const phase = this.ledgeGrain;
        const relief = clamp(0.76 + 0.15 * Math.sin(x * 0.029 + phase) +
          0.10 * Math.sin(x * 0.054 - phase * 1.7) + 0.04 * Math.sin(x * 0.10 + phase), 0.49, 1);
        const inner = clamp((edgeDist - 8) / 32, 0, 1);
        cap *= 1 - (1 - relief) * inner;
      }
      this.caps[i] = cap;
    }
    this.version += 1;
  }

  inGap(i) {
    return this.gap[i] >= 0;
  }

  capAt(i) {
    if (this.gap[i] >= 0) {
      const cap = this.caps[i], limit = Math.min(cap, this.gap[i]);
      const blend = this.cornerBlend?.[i];
      return blend > 0 ? limit + (cap - limit) * blend : limit;
    }
    return this.caps[i];
  }

  setGap(i, limit) {
    if (i < 0 || i >= this.n) return;
    this.gap[i] = limit;
  }

  setGapRange(x0, x1, originX, limit) {
    for (let i = 0; i < this.n; i++) {
      const x = originX + (i + 0.5) * this.pitch;
      if (x >= x0 && x <= x1) {
        this.gap[i] = limit;
        if (this.h[i] > limit) this.h[i] = limit;
      }
    }
    this.version += 1;
  }

  add(col, amount) {
    if (!(amount > 0)) return;
    for (let k = 0; k < SPREAD_KERNEL.length; k++) {
      const off = SPREAD_KERNEL[k][0];
      const w = SPREAD_KERNEL[k][1];
      const i = col + off;
      if (i < 0 || i >= this.n || this.occ[i]) continue;
      const addAmt = amount * w;
      const nextH = this.h[i] + addAmt;
      const taper = this.cornerBlend?.[i] > 0;
      if (this.allowMoundGrowth && (!this.inGap(i) || taper) &&
          nextH >= (taper ? this.capAt(i) : this.caps[i]) * 0.94) {
        const edgeDist = Math.min(i + 0.5, this.n - i - 0.5) * this.pitch;
        const wave = 0.72 + 0.28 * Math.sin(i * 0.045);
        const moundCeiling = this.maxH * (1.75 + 0.55 * wave);
        const edgeT = Math.min(1, edgeDist / (moundCeiling * 1.8));
        this.caps[i] = Math.min(moundCeiling * Math.sqrt(Math.max(0, edgeT)), this.caps[i] + addAmt * 0.35);
      }
      this.h[i] = Math.min(this.capAt(i), Math.max(0, nextH));
    }
    this.version += 1;
  }

  // Gravity transports only loose snow down a slope. Keep the bonded layer;
  // never create material from a height difference on a bare shoulder.
  _slide(first, stop, step) {
    let moved = false;
    for (let i = first; i !== stop; i += step) {
      const inner = i - step;
      if (this.occ[i] || this.occ[inner] || !(this.h[inner] > 0.45)) continue;
      const head = this.h[inner] - this.h[i] + this.baseY[i] - this.baseY[inner];
      const m = Math.min((head - 1) * 0.3, this.h[inner] - 0.45, this.capAt(i) - this.h[i]);
      if (m <= 0.001) continue;
      this.h[inner] -= m;
      this.h[i] += m;
      moved = true;
    }
    return moved;
  }

  relax() {
    let dirty = false;
    if (this.baseY) {
      const left = this._slide(this.flatLo - 1, this.supportLo - 1, -1);
      dirty = this._slide(this.flatHi, this.supportHi, 1) || left;
    }
    let changed = dirty;
    for (let i = this.flatLo; i < this.flatHi - 1; i++) {
      if (this.occ[i] || this.occ[i + 1] || this.gap[i] === 0 || this.gap[i + 1] === 0) continue;
      const d = this.h[i] - this.h[i + 1];
      const ad = Math.abs(d);
      if (ad <= 1) continue;
      let m = (ad - 1) * 0.3 * Math.sign(d);
      if (this.ledgeGrain !== null) {
        const to = m > 0 ? i + 1 : i;
        const room = Math.max(0, this.capAt(to) - this.h[to]);
        m = Math.sign(m) * Math.min(Math.abs(m), room);
        if (Math.abs(m) < 0.001) continue;
      }
      this.h[i] = clamp(this.h[i] - m, 0, this.capAt(i));
      this.h[i + 1] = clamp(this.h[i + 1] + m, 0, this.capAt(i + 1));
      changed = true;
      if (Math.abs(m) > 0.02) dirty = true;
    }
    if (changed) this.version += 1;
    return dirty;
  }

  fullness() {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.occ[i] || this.caps[i] <= 0 || this.gap[i] === 0) continue;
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

  /**
   * Hide columns covered by rects in front of depth `z` (default: every rect occludes).
   * Rects without a numeric zOrder count as front-most.
   */
  applyOcclusion(originX, topY, occluders, z = Infinity, retain = false) {
    retain = retain && this.n <= MAX_COVERED_LEDGE_COLUMNS;
    const oldCovered = this.coveredHeights;
    let held = retain ? oldCovered : null;
    let parked = false;
    const edges = this._occEdges;
    edges.fill(0);
    // Keep unsupported cells excluded from collisions as well as drawing,
    // including after a foreground window is removed.
    if (this.supportLo) { edges[0]++; edges[this.supportLo]--; }
    if (this.supportHi < this.n) edges[this.supportHi]++;
    const y = topY - 1;
    // Resolve each front window into one inclusive column interval, then walk their union once.
    // Keep the old inclusive center-point rule even at fractional Windows DPI boundaries.
    for (const occ of occluders) {
      const oz = Number.isFinite(occ.zOrder) ? occ.zOrder : -Infinity;
      const right = occ.x + occ.w;
      if (oz >= z || !(y >= occ.y && y <= occ.y + occ.h && right >= occ.x)) continue;
      let lo = clamp(Math.ceil((occ.x - originX) / this.pitch - 0.5), 0, this.n);
      let hi = clamp(Math.floor((right - originX) / this.pitch - 0.5) + 1, 0, this.n);
      // Correct rounding at exactly a column center before accumulating the range.
      if (lo > 0 && originX + (lo - 0.5) * this.pitch >= occ.x) lo--;
      if (lo < this.n && originX + (lo + 0.5) * this.pitch < occ.x) lo++;
      if (hi > 0 && originX + (hi - 0.5) * this.pitch > right) hi--;
      if (hi < this.n && originX + (hi + 0.5) * this.pitch <= right) hi++;
      if (!(lo < hi)) continue;
      edges[lo]++;
      edges[hi]--;
    }
    let changed = !retain && !!oldCovered;
    let cover = 0;
    for (let i = 0; i < this.n; i++) {
      cover += edges[i];
      const next = cover > 0 ? 1 : 0;
      if (this.occ[i] !== next) changed = true;
      this.occ[i] = next;
      if (next && this.h[i] !== 0) {
        if (retain && i >= this.supportLo && i < this.supportHi && this.capAt(i) > 0) {
          held ??= new Float64Array(this.n);
          // One transfer only. Stored snow does not participate in any
          // collision, fall, scatter, lateral relaxation or new deposition.
          if (held[i] === 0) held[i] = Math.min(this.h[i], this.capAt(i));
        }
        this.h[i] = 0;
        changed = true;
      }
      if (held?.[i] > 0) {
        if (next && i >= this.supportLo && i < this.supportHi && this.capAt(i) > 0) {
          parked = true;
        } else {
          if (!next) this.h[i] = Math.min(held[i], this.capAt(i));
          held[i] = 0;
          changed = true;
        }
      }
    }
    this.coveredHeights = parked ? held : null;
    if (changed) this.version += 1;
  }

  discardCovered() {
    if (!this.coveredHeights) return;
    this.coveredHeights = null;
    this.touch();
  }

  /** Resample another pile's snow into this one (used when the Dock changes size a little). */
  copyFrom(other) {
    if (!other || !other.n) return;
    for (let i = 0; i < this.n; i++) {
      const src = Math.min(other.n - 1, Math.floor(((i + 0.5) * other.n) / this.n));
      this.h[i] = Math.min(this.capAt(i), other.h[src]);
    }
    this.version += 1;
  }

  clear() {
    this.h.fill(0);
    this.coveredHeights = null;
    this.version += 1;
  }
}

function windowRadius(win) {
  const r = win.cornerRadius;
  return Number.isFinite(r) && r >= 1 && r <= Math.min(32, win.w / 4) ? r : 0;
}

function pileWidthFor(w, inset) {
  return Math.max(24, w - inset * 2);
}

function compactDead(list) {
  let j = 0;
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item.dead) list[j++] = item;
  }
  list.length = j;
}

const SPARK_GRAVITY = Object.freeze({ star: 60, heart: -18, dust: 30, poof: 220, prize: -40, trail: 10, ice: 40 });

function isWorkshopPress(press) {
  const kind = press?.hit.kind;
  return kind === "track" || kind === "pickup" || kind === "hat";
}

export class SnowEngine {
  constructor(config) {
    this.config = clampSnowConfig({ ...DEFAULT_SNOW_CONFIG, ...(config || {}) });
    this.t = 0;
    this.screenW = 1280;
    this.screenH = 800;
    this.workAreaTop = 0;
    this.platform = "macos";
    this.snowBounds = { left: 0, right: this.screenW };
    this._spawnTop = { fromTop: true, originX: 0 };
    this._spawnFill = { originX: 0 };
    this._recycle = { fromTop: true, keepKind: true, originX: 0 };
    this.flakes = [];
    this.clumps = [];
    this.balls = [];
    this.gifts = [];
    this.glints = [];
    this.sparks = [];
    this.sprays = [];
    this.trail = [];
    this.meteor = null;
    this.windows = [];
    this.occluders = [];
    this.rects = [];
    this.dock = null;
    this.ground = null;
    this.bowling = new SnowBowling();
    this.snowMerge = new SnowMerge();
    this.trees = [];
    this.plows = [];
    this.flight = null;
    this.garlands = [];
    this.bulbs = [];
    this.auroras = [];
    this.aurora = null;
    this.fullscreenActive = false;
    this._fullscreenSurfaceHold = null;
    this.batterySaverActive = false;
    this.reducedMotion = false;
    this.spaceGraceUntilMs = 0;
    this.lastSweepT = 0;
    this.festival = new FestivalClock(this.config.reindeerIntervalSec, mulberry32(0x9b347dc1));
    this._flightRng = mulberry32(0xc14e92ab);
    this.santaFlightCount = 0;
    this.paused = false;
    this.pointer = null;
    this.shakeLog = [];
    this.drag = null;
    this.press = null;
    this.events = [];
    this.stats = { settled: 0, hiddenBehind: 0, frontPassed: 0 };
    this._lastTsMs = 0;
    this._nextShedMs = 0;
    this.shelfMask = null;
    this.geometryDirty = false;
    this._ledgeRelease = null;
    // Local chips never perturb future snowfall, tree, or gift RNG.
    this._chipRng = mulberry32(0xac1ce49);
    this._calmRng = mulberry32(0x489ed4e9);
    this._calmAt = 0;
    this._calmCursor = 0;
    this._dockSlipAt = 0;
    this._dockSlipDir = -1;
    this._geometry = null;
    this.surfaceViewport = null;
    this._rng = mulberry32(0x51a07a11);
    this.workshop = null;
    this.night = null;
    this._treeSeq = 1;
    this._displacedSlots = new Set();
    this._prefilled = false;
    this._nextMeteor = 20 + this._rng() * 16;
    this._surfs = [];
    this._hit = { surface: null, col: 0, y: 0 };
    this._env = { t: 0, gust: 0, screenW: 0, screenH: 0, windBias: 0, fallSpeed: 1, gustScale: 1, flakeSizeScale: 1 };
    this._rebuildGround();
    this._refreshSurfaceList();
  }

  _refreshSnowBounds() {
    const mode = this.platform === "windows" ? this.config.desktopIconSpace : 0;
    // Fixed percentage with a logical-pixel cap; never inspect the desktop icons.
    const gutter = mode ? Math.min(288, Math.floor(this.screenW * 0.22)) : 0;
    const left = (mode & 1) ? gutter : 0;
    const right = this.screenW - ((mode & 2) ? gutter : 0);
    const prev = this.snowBounds;
    if (prev.left === left && prev.right === right) return;
    prev.left = left;
    prev.right = right;
    this._spawnTop.originX = this._spawnFill.originX = this._recycle.originX = left;
    if (mode) for (const f of this.flakes) {
      if (f.x < left || f.x >= right) f.x = left + this._rng() * (right - left);
    }
    if (this.pointer && this.blocksInteractionAt(this.pointer.x, this.pointer.y)) this.cancelInteraction();
  }

  get inset() {
    return this.platform === "windows" ? 2 : 8;
  }

  get effectiveSaveBattery() {
    return !!this.config.saveBattery || (!!this.config.autoBatterySaver && !!this.batterySaverActive);
  }

  get lightRendering() {
    return this.effectiveSaveBattery || this.reducedMotion;
  }

  get renderingPaused() {
    return !!this.config.avoidFullscreen && !!this.fullscreenActive;
  }

  resize(w, h) {
    const nextW = Math.max(80, w);
    const nextH = Math.max(80, h);
    if (nextW === this.screenW && nextH === this.screenH && this.ground) return;
    this.festival.postpone(this);
    this.festival.incomplete = true;
    this.festival.epoch++;
    this._geometry = null;
    this.shelfMask = null;
    for (const s of this.windows) s.pile.discardCovered();
    this.windows = [];
    this.dock = null;
    this.rects = [];
    this.occluders = [];
    this.screenW = nextW;
    this.screenH = nextH;
    this._refreshSnowBounds();
    this._rebuildGround();
    this._refreshSurfaceList();
    this._layoutTrees();
    this._layoutGarlands();
    if (this.workshop) this._placeWorkshop();
    if (this.night) this._anchorNight();
  }

  setPlatform(platform) {
    const next = platform === "windows" ? "windows" : "macos";
    if (this.platform === next) return;
    this.platform = next;
    if (next !== "windows") for (const s of this.windows) s.pile.discardCovered();
    this._refreshSnowBounds();
    if (this.workshop) this._placeWorkshop();
    if (this.night) this._anchorNight();
    this._layoutGarlands();
  }

  setEnvironment(env = {}) {
    if (typeof env.fullscreenActive === "boolean") this.fullscreenActive = env.fullscreenActive;
    if (env.fullscreenActive) for (const s of this.windows) s.pile.discardCovered();
    if (typeof env.batterySaverActive === "boolean") this.batterySaverActive = env.batterySaverActive;
    if (typeof env.platform === "string") this.setPlatform(env.platform);
    if (typeof env.reducedMotion === "boolean") this.festival.nativeQuiet = env.reducedMotion;
    if (this.fullscreenActive || this.lightRendering || this.festival.nativeQuiet) this.festival.postpone(this);
    if (env.fullscreenActive || env.interactiveMode === false) {
      this.config = { ...this.config, interactiveMode: false };
      this.cancelInteraction();
    }
  }

  setConfig(patch) {
    const prev = this.config;
    const next = clampSnowConfig({ ...this.config, ...(patch || {}) });
    if (next.enabled && !prev.enabled) next.interactiveMode = false;
    if (!next.enabled || this.fullscreenActive) next.interactiveMode = false;
    if (!next.interactiveMode && (prev.interactiveMode || this.drag || this.press || !next.enabled)) this.cancelInteraction();
    this.config = next;
    if (!next.interactiveMode) {
      if (this.bowling.game?.doneAt === null) this.bowling.stop();
      this.snowMerge.stop();
    }
    if (!next.snowballsEnabled) this.closeMinigames(next.interactiveMode);
    if (!next.enabled || !next.snowOnWindows) for (const s of this.windows) s.pile.discardCovered();
    if (next.reindeerIntervalSec !== prev.reindeerIntervalSec || next.enabled !== prev.enabled) this.festival.resetInterval(this);
    if (!next.enabled || next.interactiveMode || this.lightRendering) this.festival.postpone(this);
    if (!next.enabled) this._stopNight();
    if (!next.enabled || !next.snowballsEnabled) {
      if (this.press || this.drag) this.cancelInteraction();
      this.workshop = null;
    }
    this._refreshSnowBounds();
    if (this.workshop) this._placeWorkshop();
    if (next.christmasTreePlacement !== prev.christmasTreePlacement) this._displacedSlots.clear();
    if (next.plowStyle !== prev.plowStyle) {
      for (const plow of this.plows) plow.style = next.plowStyle;
    }
    if (next.driftDepth !== prev.driftDepth) this._rebuildGround();
    if (this._geometry && (next.driftDepth !== prev.driftDepth ||
        next.snowOnDock !== prev.snowOnDock || next.snowOnWindows !== prev.snowOnWindows)) {
      // Replay geometry only. Never replay timestamps, fullscreen or motion events.
      this._applyGeometry(this._geometry);
    } else {
      this._refreshSurfaceList();
      this._layoutTrees();
      this._layoutGarlands();
      if (this.night) this._anchorNight();
    }
    const cap = effectiveTargetFlakes(next.targetFlakes, this.lightRendering);
    if (this.flakes.length > cap) this.flakes.length = cap;
  }

  // Coalesce measured translations, not physics or pointer positions. Only
  // one update reaches the simulation at the start of an actual draw frame.
  queueSurfaceShift(payload) {
    if (this.renderingPaused || !this.config.snowOnWindows || this.reducedMotion ||
        !Number.isFinite(payload?.tsMs) || payload.tsMs < (this.pendingSurfaceShift?.tsMs ?? this._lastTsMs)) return;
    this.pendingSurfaceShift = payload;
  }

  flushSurfaceShift() {
    const shift = this.pendingSurfaceShift;
    this.pendingSurfaceShift = null;
    const g = this._geometry;
    const next = shift?.window;
    // A pinned window can precede the foreground HWND. Keep the existing
    // z-order and never apply this translation to the pinned window itself.
    const win = g?.windows.find(w => w.id === next?.id);
    if (!win || !next || this.renderingPaused || this.reducedMotion || !this.config.snowOnWindows ||
        shift.tsMs < this._lastTsMs || next.id !== win.id || next.zOrder !== win.zOrder ||
        next.w !== win.w || next.h !== win.h || !Number.isFinite(next.x) || !Number.isFinite(next.y)) return;
    const occ = g.occluders.find((r) => r.zOrder === win.zOrder);
    if (!occ || occ.x !== win.x || occ.y !== win.y || occ.w !== win.w || occ.h !== win.h) return;
    if (win.x === next.x && win.y === next.y) return;
    win.x = occ.x = next.x;
    win.y = occ.y = next.y;
    const dt = Math.max(0.001, (shift.tsMs - this._lastTsMs) / 1000);
    this._lastTsMs = shift.tsMs;
    this._applyGeometry(g, dt, shift.tsMs);
    this.geometryDirty = true;
  }

  syncSurfaces(payload = {}) {
    // Do not rewind a live ridge if a delayed full snapshot races the stream.
    if (Number.isFinite(payload.tsMs) && payload.tsMs < (this.pendingSurfaceShift?.tsMs ?? this._lastTsMs)) return;
    this.pendingSurfaceShift = null;
    if (typeof payload.fullscreenActive === "boolean") this.setEnvironment({ fullscreenActive: payload.fullscreenActive });
    const nowMs = Number.isFinite(payload.tsMs) ? payload.tsMs : this._lastTsMs;
    const held = this._fullscreenSurfaceHold;
    const oldDpr = held ? held.dpr : this.surfaceViewport?.dpr;
    const dt = this._lastTsMs ? Math.max(0.001, (nowMs - this._lastTsMs) / 1000) : 0.05;
    if (payload.spaceSwitched) this.spaceGraceUntilMs = nowMs + 1000;
    this._lastTsMs = nowMs;
    // The native packet is one consistent snapshot; DOM resize and DPI events may arrive on different frames.
    if (Number.isFinite(payload.screenW) && payload.screenW > 0 &&
        Number.isFinite(payload.screenH) && payload.screenH > 0 &&
        Number.isFinite(payload.scaleFactor) && payload.scaleFactor > 0) {
      const v = this.surfaceViewport ??= { w: 0, h: 0, dpr: 1 };
      v.w = Math.max(80, payload.screenW);
      v.h = Math.max(80, payload.screenH);
      v.dpr = payload.scaleFactor;
    }
    // A fullscreen snapshot naturally omits the desktop behind it. Retain
    // its actual pile objects; only the backing canvas/viewport may change.
    if (this.renderingPaused && this._geometry) {
      this._fullscreenSurfaceHold ??= { dpr: oldDpr };
      this._ledgeRelease = null;
      return;
    }
    this._fullscreenSurfaceHold = null;
    const prevW = this.screenW;
    const prevH = this.screenH;
    if (Number.isFinite(payload.screenW)) this.screenW = Math.max(80, payload.screenW);
    if (Number.isFinite(payload.screenH)) this.screenH = Math.max(80, payload.screenH);
    this._refreshSnowBounds();
    if (Number.isFinite(payload.workAreaTop)) this.workAreaTop = payload.workAreaTop;
    const sizeChanged = prevW !== this.screenW || prevH !== this.screenH;
    const remap = !!this._geometry && (sizeChanged || (oldDpr != null && oldDpr !== this.surfaceViewport.dpr));
    this.festival.incomplete = !(payload.screenW > 0 && payload.screenH > 0) ||
      (payload.windows?.length ?? 0) >= MAX_WINDOW_SURFACES || (payload.occluders?.length ?? 0) >= MAX_OCCLUDERS;
    if (remap || payload.spaceSwitched) this.festival.epoch++;
    if (remap || held || payload.spaceSwitched || this.festival.incomplete) this.festival.postpone(this);
    if (remap || payload.spaceSwitched || this.renderingPaused) this._ledgeRelease = null;
    if ((remap || payload.spaceSwitched || this.renderingPaused) && this.clumps.length) {
      for (const c of this.clumps) if (c.ledge) c.dead = true;
      compactDead(this.clumps);
    }
    this._geometry = {
      windows: (payload.windows || []).slice(0, MAX_WINDOW_SURFACES).map(win => ({ ...win })),
      occluders: (payload.occluders || []).slice(0, MAX_OCCLUDERS).map(rect => ({ ...rect })),
      dock: payload.dock ? { ...payload.dock } : null,
      interactionExclusions: (payload.interactionExclusions || []).map(rect => ({ ...rect })),
    };
    this._syncShelfMask(this._geometry.dock);
    if (sizeChanged || !this.ground) this._rebuildGround();
    if (this.pointer && this.blocksInteractionAt(this.pointer.x, this.pointer.y)) this.cancelInteraction();
    this._applyGeometry(this._geometry, dt, nowMs, remap, !!held);
    // Even at 30 Hz, don't leave the old title-bar position on screen for an extra frame.
    if (payload.moving && !this.reducedMotion) this.geometryDirty = true;
  }

  _applyGeometry({ windows, occluders, dock }, dt = 0, nowMs = 0, remap = false, resumedFullscreen = false) {
    this.occluders = occluders;
    this.rects = normalizeRects(windows, this.occluders);
    const zById = new Map();
    for (const r of this.rects) if (r.kind === "window") zById.set(r.id, r.zOrder);
    const grace = !dt || nowMs < this.spaceGraceUntilMs;
    const quiet = grace || remap || resumedFullscreen || !this.config.enabled || this.renderingPaused || this.reducedMotion;
    let shed = null;
    let shake = null;
    const maxima = pileMaxima(this.config.driftDepth);
    const next = [];
    for (const win of windows) {
      const z = zById.has(win.id) ? zById.get(win.id) : 0;
      const prev = this.windows.find((item) => item.id === win.id);
      const corner = windowRadius(win);
      if (!prev) {
        const made = this._makeWindow(win, maxima.window, corner);
        made.z = z;
        next.push(made);
        continue;
      }
      if (prev.pile.maxH !== maxima.window) prev.pile.setMaxHeight(maxima.window);
      if (!dt) {
        next.push(prev);
        continue;
      }
      const dx = win.x - prev.x;
      const dy = win.y - prev.y;
      if (dx || dy || z !== prev.z || win.h !== prev.h) prev.ledgeTouched = this.t;
      // A resize is not a drag, including resizing a window from its top/left grip.
      // A series of 1-device-pixel changes at high DPI must not leave a
      // stale right shoulder. Compare with the sampled span, not the last
      // packet, whose width can differ by less than 0.5pt every time.
      const resized = corner ? Math.abs(pileWidthFor(win.w, prev.inset) - prev.pile.width) > 1e-6
        : Math.abs(win.w - prev.w) > 0.5;
      if (resized || prev.cornerRadius !== corner) {
        const made = this._makeWindow(win, maxima.window, corner);
        if (remap || grace || resumedFullscreen) made.pile.copyFrom(prev.pile);
        else this._resizeLedge(prev, made, !quiet);
        // A new profile cannot adopt retained snow from the old hidden columns.
        prev.pile.discardCovered();
        // Keep detached chips and an in-progress shake alive across repeated resize packets.
        Object.assign(prev, made, { z, ledgeShake: null });
        next.push(prev);
        this._carry(prev.id, dx, dy);
        continue;
      }
      this._carry(prev.id, dx, dy);
      const layout = Math.abs(win.h - prev.h) > 0.5 || z !== prev.z ||
        Math.abs(dx) > this.screenW * 0.5 || Math.abs(dy) > this.screenH * 0.5;
      const travelX = win.x - prev.anchorX;
      const travelY = win.y - prev.anchorY;
      // Keep the existing behavior for balls, trees and gifts independent of the chip budget.
      if (!quiet && !layout && (Math.abs(dx) > 0.3 || Math.abs(dy) > 0.3)) {
        const motion = classifyMotion(prev, win, dt, nowMs, this.spaceGraceUntilMs);
        if (Math.hypot(motion.vx, motion.vy) > FLING_KNOCK_SPEED) this._knockOff(prev.id, motion.flingX, motion.flingY);
      }
      // A deliberate shake can finish during normal shedding cooldown.
      if (quiet || layout || !this.config.snowOnWindows) prev.ledgeShake = null;
      else if (detectLedgeShake(prev, dx, dy, dt, nowMs) && !shake) shake = { surf: prev, dir: Math.sign(dx) };
      // Accumulate slow drags but ignore one-pixel rounding jitter. Keep the anchor
      // current during cooldown so the final stationary packet cannot trigger a burst.
      if (quiet || layout || nowMs < this._nextShedMs) {
        prev.anchorX = win.x;
        prev.anchorY = win.y;
      } else if ((dx || dy) && travelX * travelX + travelY * travelY >= LEDGE_TRAVEL ** 2 &&
          (dt <= 0.25 || travelX * travelX + travelY * travelY >= 42 ** 2)) {
        prev.anchorX = win.x;
        prev.anchorY = win.y;
        // After silence, wait for another changed sample unless the trip is
        // clearly large. Bound sub-frame bursts and use CSS px/s on either OS.
        const speed = Math.hypot(dx, dy) / clamp(dt, 0.012, 0.25);
        if (!shed || speed > shed.speed) shed = { surf: prev, speed, travelX };
      }
      prev.x = win.x;
      prev.y = win.y;
      prev.w = win.w;
      prev.h = win.h;
      prev.topY = win.y;
      prev.z = z;
      next.push(prev);
    }
    for (const prev of this.windows) {
      if (!windows.some((win) => win.id === prev.id)) {
        prev.pile.discardCovered();
        if (!grace) {
          if (!quiet && this.config.snowOnWindows) this._dropUnsupported(prev, 0, prev.pile.n);
          this._knockOff(prev.id, 0, 0);
        }
      }
    }
    this.windows = this.config.snowOnWindows ? next : [];
    if (this._ledgeRelease && !this.windows.includes(this._ledgeRelease.surf)) this._ledgeRelease = null;
    const retainCovered = this.platform === "windows" && !quiet && !this.fullscreenActive &&
      !this.festival.nativeQuiet && !this.festival.incomplete;
    for (const surf of this.windows) {
      surf.pile.applyOcclusion(surf.x + surf.inset, surf.topY, this.rects, surf.z, retainCovered);
    }
    // Only after current masks are known: a hidden ledge must never shed snow.
    if (this.config.snowOnWindows &&
        ((shake && this._startLedgeRelease(shake)) || (shed && this._shedLedge(shed)))) {
      this._nextShedMs = nowMs + (this._ledgeRelease ? LEDGE_RELEASE_DURATION * 1000 + 50 : LEDGE_COOLDOWN_MS);
    }
    this._syncDock(dock, maxima.dock);
    if (this.workshop) this._placeWorkshop();
    this._applyGroundGap();
    if (this.ground) this.ground.pile.applyOcclusion(0, this.screenH, this.rects, Infinity);
    this._refreshSurfaceList();
    this._layoutTrees();
    this._layoutGarlands();
    if (this.night) this._anchorNight();
  }

  /** Depth of a surface: windows use their zOrder, the Dock sits above every app window, the ground below. */
  surfaceZ(surf) {
    if (!surf) return Infinity;
    if (surf.kind === "dock") return -Infinity;
    if (surf.kind === "ground") return Infinity;
    return Number.isFinite(surf.z) ? surf.z : 0;
  }

  /** Snow and everything resting on the Windows taskbar sit behind app windows. */
  pileZ(surf) {
    return this.platform === "windows" && surf.kind === "dock" ? Infinity : this.surfaceZ(surf);
  }

  surfaceById(id) {
    if (id == null) return null;
    for (const surf of this._surfs) if (surf.id === id) return surf;
    return null;
  }

  isOccluded(x, y, z) {
    if (z === -Infinity) return false;
    return occludedAt(this.rects, x, y, z);
  }

  /** Rects that sit strictly in front of depth `z` (for render clipping). */
  frontRects(z, out = []) {
    out.length = 0;
    if (z === -Infinity) return out;
    for (const r of this.rects) {
      if (r.zOrder >= z) break;
      out.push(r);
    }
    return out;
  }

  insideAnyRect(x, y) {
    for (let i = 0; i < this.rects.length; i++) {
      const r = this.rects[i];
      if (x < r.x || x > r.x + r.w || y < r.y + 2 || y > r.y + r.h) continue;
      // A falling flake can be below the rectangular top but still above
      // the sloping contact point. Don't respawn it before it can settle.
      const radius = r.cornerRadius;
      if (radius && y < r.y + radius) {
        const d = radius - Math.min(x - r.x, r.x + r.w - x);
        if (d > 0 && d * d + (radius + r.y - y) ** 2 > radius * radius) continue;
      }
      return true;
    }
    return false;
  }

  trigger(action) {
    if (!this.config.enabled) return false;
    if (!SNOW_ACTIONS.includes(action)) return false;
    if (action === "snow_buddy_now") return this.festival.play(this);
    if ((action === "reindeer_now" || action === "spawn_santa") &&
        (this.flight || this.fullscreenActive || this.festival.hidden || this.festival.incomplete ||
          this.festival.skyCovered(this))) return false;
    this.festival.postpone(this);
    switch (action) {
      case "reset_snow":
      case "clear_snow":
        this._clearAll();
        return true;
      case "spawn_plow":
      case "plow_now":
        this._launchPlow(this.config.plowStyle);
        return true;
      case "spawn_santa":
      case "reindeer_now":
        this._launchFlight();
        return true;
      case "shake_trees":
        this._shakeTrees(false);
        return true;
      case "shake":
      case "shake_off":
        this._shakeOff();
        return true;
      case "night_route":
        return this._startNight();
      case "stop_night_route":
        this._stopNight();
        return true;
      case "snow_workshop":
        this.closeMinigames();
        return this._openWorkshop();
      case "snow_bowling":
      case "snow_merge": {
        if (!this.config.interactiveMode || !this.config.snowballsEnabled || this.fullscreenActive) return false;
        this.closeMinigames();
        this.cancelInteraction();
        const game = action === "snow_merge" ? this.snowMerge : this.bowling;
        if (game.start(this)) return true;
        game.exitRequested = true;
        return false;
      }
      case "close_snow_minigame":
        this.closeMinigames();
        return true;
      case "close_workshop":
        this.closeMinigames(true);
        if (this.workshop) this.cancelInteraction();
        this.workshop = null;
        return true;
      case "spawn_snowman":
      case "build_snowman":
        this._buildSnowman();
        return true;
      case "blizzard":
      case "snow_burst":
        this._desktopBurst();
        return true;
      case "add_tree":
        return this._addTree();
      case "remove_tree":
        return this._removeTree();
      default:
        return false;
    }
  }

  step(dt) {
    const step = clamp(dt, 0, 0.05);
    if (this.renderingPaused) {
      this.paused = true;
      this._ledgeRelease = null;
      return;
    }
    this.paused = false;
    this.t += step;
    if (this.bowling.game) this.bowling.step(this, step);
    else if (this.snowMerge.game) this.snowMerge.step(this, step);
    const env = this._flakeEnv();
    this._ensureFlakes();
    this._stepFlakes(step, env);
    for (const surf of this._surfs) if (surf !== this._ledgeRelease?.surf) surf.pile.relax();
    this._stepClumps(step);
    if (this._ledgeRelease) this._stepLedgeRelease(step);
    if (this.platform === "windows" && this.t >= this._calmAt) this._settleWindowLedges();
    if (this.platform === "macos" && this.t >= this._dockSlipAt) this._settleDockRims();
    this._stepBalls(step);
    if (this.night) this._stepNight(step);
    this._stepGifts(step);
    this._stepPlows(step);
    this.festival.step(this, step);
    this._stepFlight(step);
    this._stepMeteor(step);
    this._stepParticles(this.sparks, step, 0.9);
    this._stepParticles(this.sprays, step, 0.4);
    this._stepParticles(this.trail, step, 0.6);
    this._stepGlints(step);
    this._stepTrees(step);
    const quiet = this.lightRendering || !this.config.garlandTwinkle;
    for (const bulb of this.bulbs) {
      bulb.boost = decayTouchBoost(bulb.boost || 0, step);
      const distance = env.front ? (bulb.x - env.frontX + (bulb.y - this.screenH * 0.5) * 0.11) * env.invWidth : 2;
      const breeze = !quiet && Math.abs(distance) < 1 ? (1 - distance * distance) ** 2 : 0;
      bulb.gust = breeze ? breeze * env.frontWind * 0.004 : 0;
      const echo = bulb.ringAt == null ? -1 : this.t - bulb.ringAt;
      bulb.echo = !quiet && echo >= 0 ? Math.max(0, 1 - echo / 0.95) : 0;
      bulb.glow = Math.max(bulb.echo, breeze * 0.68);
    }
    if (shouldDispatchPlow({
      autoClear: this.config.autoClear,
      fullness: this.ground?.pile.fullness() || 0,
      t: this.t,
      lastSweepT: this.lastSweepT,
    }) && this.plows.length === 0 && !this.festival.scene && !this.flight && !this.night && !this.workshop && !this.config.interactiveMode) {
      this._launchPlow(this.config.plowStyle);
    }
  }

  /** Measured share of flakes that drift in front of windows. */
  frontShare() {
    if (!this.flakes.length) return 0;
    let n = 0;
    for (const f of this.flakes) if (f.inFront) n += 1;
    return n / this.flakes.length;
  }

  drainEvents() {
    if (!this.events.length) return null;
    const out = this.events.slice();
    this.events.length = 0;
    return out;
  }

  closeMinigames(exit = false) {
    this.bowling.stop(exit);
    this.snowMerge.stop(exit);
  }

  // ---------- pointer interaction ----------

  blocksInteractionAt(x, y) {
    if (this.platform === "windows" && this.config.desktopIconSpace &&
        (x < this.snowBounds.left || x >= this.snowBounds.right)) return true;
    const shelf = this.shelfMask;
    if (shelf && x >= shelf.x && x < shelf.x + shelf.w && y >= shelf.y && y < shelf.y + shelf.h) return true;
    return this._geometry?.interactionExclusions.some(
      rect => x >= rect.x && y >= rect.y && x < rect.x + rect.w && y < rect.y + rect.h
    ) ?? false;
  }

  get workshopVisible() {
    return !!this.workshop?.visible && !this.festival.scene?.manual && !this.bowling.game && !this.snowMerge.game;
  }

  hitTest(x, y) {
    if (this.blocksInteractionAt(x, y)) return null;
    if (this.snowMerge.game) return this.snowMerge.hit(this, x, y) ? { kind: "snow-merge" } : null;
    if (this.bowling.game?.doneAt === null) {
      return this.config.interactiveMode && this.bowling.check(this) && this.bowling.launcher(x, y) ? { kind: "bowling" } : null;
    }
    // The workshop survives a timeout. Only its own foreground footprint
    // takes precedence; it must not make the rest of the desktop inert.
    const w = this.workshop;
    if (this.workshopVisible && Math.abs(x - w.x) <= 140 && y >= w.floor - 126 && y < w.floor) {
      return this._workshopHit(x, y);
    }
    for (let i = this.gifts.length - 1; i >= 0; i--) {
      const gift = this.gifts[i];
      if (!gift.landed || gift.opened != null || (gift.fade || 0) > 0.6) continue;
      if (gift.delivery && (!gift.delivery.live || y >= gift.y)) continue;
      if (Math.abs(x - gift.x) <= 13 && y >= gift.y - 22 && y <= gift.y + 3 && this._itemVisible(gift, x, y)) return { kind: "gift", target: gift };
    }
    if (this.config.snowballsEnabled) {
      for (let i = this.balls.length - 1; i >= 0; i--) {
        const ball = this.balls[i];
        if (ball.dead) continue;
        if (Math.hypot(x - ball.x, y - ball.y) <= ball.r + 4 && this._itemVisible(ball, x, y)) {
          return { kind: ball.snowmanId ? "snowman" : "ball", target: ball };
        }
      }
    }
    for (let i = this.trees.length - 1; i >= 0; i--) {
      const tree = this.trees[i];
      if (tree.state === "removing") continue;
      const s = tree.scale;
      if (Math.abs(x - tree.x) <= 34 * s && y <= tree.y + 2 && y >= tree.y - 100 * s && this._itemVisible(tree, x, y)) {
        return { kind: "tree", target: tree };
      }
    }
    // Only visible snow, never a bare taskbar, blank desktop or window content.
    if (this.config.interactiveMode && this.config.snowballsEnabled) {
      const hit = this._hitSurface(x, y);
      if (hit) {
        const { surface, col } = hit;
        const depth = surface.pile.h[col];
        const floor = surface.topY + (surface.pile.baseY?.[col] ?? 0);
        if (depth > 1.5 && y < floor && y >= floor - depth - 1) {
          return { kind: "roll", target: surface };
        }
      }
    }
    return null;
  }

  itemZ(item) {
    if (item.site) return Infinity;
    if (item.delivery?.z != null) return item.delivery.z;
    const surf = this.surfaceById(item.surfaceId);
    if (surf) return this.pileZ(surf);
    // Tipping plows and fading props can outlive the surface they rode.
    // Do not promote them through application windows for their last frames.
    if (item.kind === "ground" || (this.platform === "windows" && item.surfaceId != null)) return Infinity;
    return -Infinity;
  }

  _itemVisible(item, x, y) {
    return !this.isOccluded(x, y, this.itemZ(item));
  }

  cancelInteraction() {
    this.bowling.cancel();
    if (this.drag) {
      const { kind, target } = this.drag;
      if (kind === "tree") target.state = "fall";
      else target.held = false;
      target.vx = target.vy = 0;
    }
    this.drag = this.press = this.pointer = null;
    if (this.workshop) {
      this.workshop.hover = -1;
      this.workshop.carry = null;
    }
  }

  pointerDown(x, y) {
    if (!this.config.enabled || !this.config.interactiveMode || this.fullscreenActive || this.drag ||
      this.blocksInteractionAt(x, y)) return null;
    const hit = this.hitTest(x, y);
    if (!hit || this.press) return null;
    this.press = { x, y, t: this.t, hit };
    this.pointer = { x, y, t: this.t };
    if (hit.kind === "bowling") this.bowling.down(x, y);
    if (hit.kind === "pickup") this.workshop.carry = { x, y };
    if (hit.kind === "gift") {
      this._openGift(hit.target);
      this.press = null;
      return hit;
    }
    if (hit.kind === "ball" || hit.kind === "snowman") {
      const root = this._snowmanRoot(hit.target);
      if (!hit.target.snowmanId) hit.target.on = null;
      this.drag = { kind: "ball", target: root, offX: root.x - x, offY: root.y - y, vx: 0, vy: 0, lastX: x, lastY: y, lastT: this.t };
      root.held = true;
      root.resting = false;
      root.surfaceId = null;
      root.on = null;
      return hit;
    }
    return hit;
  }

  pointerUp(x, y) {
    if (this.blocksInteractionAt(x, y)) {
      this.cancelInteraction();
      return null;
    }
    const drag = this.drag;
    const press = this.press;
    this.drag = null;
    this.press = null;
    if (press?.hit.kind === "bowling") return this.bowling.up(this, x, y) ? "bowling" : null;
    if (this.workshop && isWorkshopPress(press)) return this._dropWorkshop(press.hit, x, y);
    if (press?.hit.kind === "roll") return "roll";
    if (drag?.kind === "ball") {
      this._releaseBall(drag, x, y);
      return "ball";
    }
    if (drag?.kind === "tree") {
      const tree = drag.target;
      tree.state = "fall";
      tree.vx = clamp(drag.vx * 0.3, -260, 260);
      tree.vy = clamp(drag.vy * 0.3, -260, 200);
      return "tree";
    }
    if (press?.hit?.kind === "tree" && Math.hypot(x - press.x, y - press.y) < 6) {
      this._shakeTree(press.hit.target, Math.sign(x - press.hit.target.x) || 1);
      return "tree-click";
    }
    return null;
  }

  pointerLeave() {
    this.cancelInteraction();
  }

  get dragging() {
    return !!this.drag || !!this.press;
  }

  pointerMove(x, y) {
    this.festival.near(x, y);
    if (this.blocksInteractionAt(x, y)) {
      this.cancelInteraction();
      return null;
    }
    const prev = this.pointer;
    this.pointer = { x, y, t: this.t };
    if (this.renderingPaused) return null;
    if (this.snowMerge.game) return null;
    if (this.bowling.game?.doneAt === null) { this.bowling.move(x, y); return null; }
    if (this.workshop && (!this.dragging || isWorkshopPress(this.press))) {
      if (this.config.interactiveMode) this._workshopMove(prev, x, y);
      return null;
    }
    if (this.drag) {
      this._dragTo(x, y);
      return null;
    }
    if (this.press?.hit?.kind === "tree" && Math.hypot(x - this.press.x, y - this.press.y) >= 6) {
      const tree = this.press.hit.target;
      this.drag = { kind: "tree", target: tree, offX: tree.x - x, offY: tree.y - y, vx: 0, vy: 0, lastX: x, lastY: y, lastT: this.t };
      tree.state = "held";
      tree.surfaceId = null;
      tree.slot && this._displacedSlots.add(tree.slot);
      tree.slot = null;
      this._dragTo(x, y);
      return null;
    }
    if (!prev) return null;
    const dx = x - prev.x;
    const dy = y - prev.y;
    const moved = Math.hypot(dx, dy);
    if (!this.reducedMotion) {
      this._touchBulbs(x, y, moved, dx);
      if (moved > 2) this._pointerWind(x, y, dx);
    }
    const press = this.press;
    if (!this.config.interactiveMode || !this.config.snowballsEnabled ||
        press?.hit.kind !== "roll" || Math.abs(dx) <= 0.2) return null;
    const id = press.hit.target.id;
    if (this._hitSurface(x, y)?.surface.id !== id || this._hitSurface(prev.x, prev.y)?.surface.id !== id) return null;
    const ball = this._roll(prev.x, x, y, press.ball);
    if (ball) press.ball = ball;
    return ball;
  }

  _dragTo(x, y) {
    const drag = this.drag;
    const target = drag.target;
    const dtm = Math.max(1 / 240, this.t - drag.lastT);
    const ivx = (x - drag.lastX) / dtm;
    const ivy = (y - drag.lastY) / dtm;
    if (this.t > drag.lastT) {
      drag.vx = drag.vx * 0.6 + ivx * 0.4;
      drag.vy = drag.vy * 0.6 + ivy * 0.4;
    }
    drag.lastX = x;
    drag.lastY = y;
    drag.lastT = this.t;
    const prevX = target.x;
    target.x = x + drag.offX;
    target.y = y + drag.offY;
    if (drag.kind === "ball") {
      target.rot += (target.x - prevX) / Math.max(1, target.r);
      this._syncSnowmanParts(target);
    }
  }

  _snowmanRoot(ball) {
    if (!ball.snowmanId) return ball;
    let root = ball;
    let guard = 0;
    while (root.on && guard++ < 4) root = root.on;
    return root;
  }

  _syncSnowmanParts(root) {
    if (!root.snowmanId) return;
    let lower = root;
    for (let k = 0; k < 3; k++) {
      const upper = this.balls.find((b) => b.on === lower && !b.dead);
      if (!upper) break;
      upper.x = lower.x;
      upper.y = stackedY(lower, upper);
      lower = upper;
    }
  }

  stackTarget(ball) {
    if (ball.snowmanId) return null;
    for (const other of this.balls) {
      if (other === ball || other.dead || other.held || !other.resting || other.snowmanId ||
          other.on === ball || other.on?.on === ball || !isStackTarget(ball, other)) continue;
      if (this.balls.some((b) => b.on === other && !b.dead)) continue;
      if (this._itemVisible(other, other.x, other.y)) return other;
    }
    return null;
  }

  _releaseBall(drag, x, y) {
    const ball = drag.target;
    ball.held = false;
    ball.x = x + drag.offX;
    ball.y = y + drag.offY;
    this._syncSnowmanParts(ball);
    if (!ball.snowmanId) {
      const target = this.stackTarget(ball);
      if (target) {
        ball.on = target;
        ball.resting = true;
        ball.surfaceId = target.surfaceId;
        ball.surfaceKind = target.surfaceKind;
        ball.x = target.x;
        ball.y = stackedY(target, ball);
        ball.vx = 0;
        ball.vy = 0;
        const man = formSnowmanIfStacked(this.balls);
        this.events.push(man ? "chime" : "pop");
        return;
      }
    }
    // A soft near-miss may already intersect the pile. Do not start a fall
    // underneath it: swept collision would never cross the surface again.
    const soft = this.t - drag.lastT >= 0.09 || Math.hypot(drag.vx, drag.vy) < 400;
    if (soft) {
      for (const surf of this._surfs) {
        if (ball.x < surf.x || ball.x > surf.x + surf.w || this.isOccluded(ball.x, surf.topY - 1, this.pileZ(surf))) continue;
        const gap = this._snowmanFloor(surf, ball.x, ball.r) - (ball.y + ball.r);
        if (gap > surf.pile.maxH + 1 || gap < -ball.r) continue;
        ball.resting = true;
        ball.surfaceId = surf.id;
        ball.surfaceKind = surf.kind;
        ball.vx = ball.vy = 0;
        ball.y = this._snowmanFloor(surf, ball.x, ball.r) - ball.r;
        this._syncSnowmanParts(ball);
        return;
      }
    }
    ball.resting = false;
    ball.vx = soft ? 0 : clamp(drag.vx * 0.6, -700, 700);
    ball.vy = soft ? 0 : clamp(drag.vy * 0.6, -600, 500);
    ball.fallFrom = ball.y;
    ball.fromDrag = true;
  }

  _pointerWind(x, y, dx) {
    const r2 = POINTER_WIND_RADIUS * POINTER_WIND_RADIUS;
    const push = clamp(dx * 9, -180, 180);
    for (const f of this.flakes) {
      const ddx = f.x - x;
      const ddy = f.y - y;
      const d2 = ddx * ddx + ddy * ddy;
      if (d2 > r2) continue;
      const k = 1 - Math.sqrt(d2) / POINTER_WIND_RADIUS;
      f.pvx = clamp((f.pvx || 0) + push * k * 0.5, -160, 160);
    }
  }

  // ---------- internals ----------

  _flakeEnv() {
    const env = this._env;
    env.t = this.t;
    // A travelling squall moves through *existing* snow, then through each
    // strand of lamps. No per-flake objects, no second timer or extra sprites.
    const period = 21;
    const phase = (this.t + 2) % period;
    const span = this.snowBounds.right - this.snowBounds.left;
    const direction = this.config.windBias < -0.1 || (Math.abs(this.config.windBias) <= 0.1 &&
      Math.floor((this.t + 2) / period) % 2) ? -1 : 1;
    const width = clamp(span * 0.18, 118, 346);
    env.front = !this.lightRendering && phase > 1 && phase < 8;
    if (env.front) {
      const u = (phase - 1) / 7;
      env.frontX = this.snowBounds.left - width + (span + 2 * width) * (direction > 0 ? u : 1 - u);
      env.invWidth = 1 / width;
      env.frontWind = direction * 68;
    }
    env.reducedMotion = this.reducedMotion;
    env.gustScale = gustScaleFor(this.config.targetFlakes);
    env.gust = this.reducedMotion ? 0 : gustAt(this.t, env.gustScale);
    env.originX = this.snowBounds.left;
    env.screenW = this.snowBounds.right - this.snowBounds.left;
    env.screenH = this.screenH;
    env.windBias = this.config.windBias * (this.reducedMotion ? 0.25 : 1);
    env.fallSpeed = this.reducedMotion ? 0.55 : fallSpeedFor(this.config.targetFlakes);
    env.flakeSizeScale = this.config.flakeSizeScale;
    return env;
  }

  _ensureFlakes() {
    const width = this.snowBounds.right - this.snowBounds.left;
    const cap = effectiveTargetFlakes(this.config.targetFlakes, this.lightRendering);
    const target = Math.max(1, Math.round(cap * width / this.screenW));
    if (!this._prefilled) {
      while (this.flakes.length < target) this.flakes.push(spawnFlake(this._rng, width, this.screenH, this._spawnFill));
      this._prefilled = true;
    }
    let spawned = 0;
    while (this.flakes.length < target && spawned < 14) {
      this.flakes.push(spawnFlake(this._rng, width, this.screenH, this._spawnTop));
      spawned += 1;
    }
    if (this.flakes.length > target) this.flakes.length = target;
  }

  _respawnFlake(f) {
    resetFlake(f, this._rng, this.snowBounds.right - this.snowBounds.left, this.screenH, this._recycle);
  }

  _stepFlakes(dt, env) {
    const flakes = this.flakes;
    const bottom = this.screenH + 30;
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      stepFlakeInPlace(f, dt, env);
      if (f.y >= bottom) {
        this._respawnFlake(f);
        continue;
      }
      const hit = this._sweep(f.x, f.prevY, f.y, !f.inFront, null, null, !env.reducedMotion);
      if (hit) {
        const surf = hit.surface;
        const p = surf.pile, i = hit.col;
        // An unmeasured shoulder holds no permanent line. Its powder
        // travels on the very same weather particle until it falls free.
        // A known profile keeps the bonded snow and sheds only excess.
        const loose = p.estimated && p.occ[i];
        if (loose || (!env.reducedMotion && p.baseY?.[i] > 0 &&
            (i === p.supportLo || i === p.supportHi - 1) && p.h[i] >= p.capAt(i) - 0.001)) {
          const dir = i < p.n / 2 ? -1 : 1;
          const wind = windAt(env.windBias, env.gust ?? 0) * f.windFactor;
          const fall = f.speed * env.fallSpeed;
          f.y = hit.y;
          if (loose) {
            const edge = (Math.min(i, p.n - 1 - i) + 0.5) * p.pitch;
            const slope = Math.max(0, 1 - edge / p.cornerRadius);
            f.pvx = dir * clamp(fall * (0.5 + 2 * slope), 52, 400) - wind;
          } else f.pvx = dir * clamp(48 + fall * 1.4, 108, 320) - wind;
          continue;
        }
        const amount = surf.kind === "ground" ? f.size * 0.12 : f.size * 0.16 * (surf.kind === "dock" ? 3 : 1);
        surf.pile.add(hit.col, amount);
        if (f.crystal && !this.lightRendering) this._spawnGlint(f.x, hit.y);
        this.stats.settled += 1;
        this._respawnFlake(f);
        continue;
      }
      if (!f.inFront && this.insideAnyRect(f.x, f.y)) {
        this.stats.hiddenBehind += 1;
        this._respawnFlake(f);
      }
    }
  }

  /** Highest surface crossed between y0 and y1 at x (strict swept crossing), or null. */
  _sweep(x, y0, y1, allowWindows, ignoreId, sourceTopY, powder = false) {
    let best = null;
    let bestY = Infinity;
    let bestCol = -1;
    const surfs = this._surfs;
    for (let s = 0; s < surfs.length; s++) {
      const surf = surfs[s];
      if (!allowWindows && surf.kind === "window") continue;
      if (ignoreId != null && surf.id === ignoreId) continue;
      if (this._ledgeRelease?.surf === surf) continue;
      if (sourceTopY != null && !(surf.topY > sourceTopY + 0.5)) continue;
      const pile = surf.pile;
      const local = x - surf.x - surf.inset;
      let col = Math.floor(local / pile.pitch);
      if (surf.kind === "ground") col = clamp(col, 0, pile.n - 1);
      else if (col < 0 || col >= pile.n) continue;
      if (pile.occ[col]) {
        // Only an airborne flake may reach the two inferred end slopes.
        const edge = Math.min(col, pile.n - 1 - col);
        if (!powder || !pile.estimated || edge < pile.powderLo || edge >= pile.supportLo) continue;
      }
      const sy = surf.topY + (pile.baseY ? pile.baseY[col] : 0) - pile.h[col];
      if (sy < bestY && crossesSurface(y0, y1, sy)) {
        best = surf;
        bestY = sy;
        bestCol = col;
      }
    }
    if (!best) return null;
    const hit = this._hit;
    hit.surface = best;
    hit.col = bestCol;
    hit.y = bestY;
    return hit;
  }

  _surfaces() {
    return this._surfs;
  }

  _refreshSurfaceList() {
    const list = this._surfs;
    list.length = 0;
    if (this.dock && this.config.snowOnDock) list.push(this.dock);
    if (this.config.snowOnWindows) {
      const sorted = [...this.windows].sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
      for (const win of sorted) list.push(win);
    }
    if (this.ground) list.push(this.ground);
  }

  _rebuildGround() {
    const maxima = pileMaxima(this.config.driftDepth);
    const keep = this.ground && Math.abs(this.ground.w - this.screenW) < 0.5 ? this.ground.pile : null;
    const pile = keep || new Pile(this.screenW, maxima.ground, { allowMoundGrowth: true });
    if (keep && pile.maxH !== maxima.ground) {
      pile.setMaxHeight(maxima.ground);
    }
    if (!keep && this.ground) pile.copyFrom(this.ground.pile);
    const ground = this.ground || {};
    ground.id = "ground";
    ground.kind = "ground";
    ground.x = 0;
    ground.y = this.screenH;
    ground.w = this.screenW;
    ground.h = 0;
    ground.topY = this.screenH;
    ground.inset = 0;
    ground.z = Infinity;
    ground.pile = pile;
    this.ground = ground;
    this._applyGroundGap();
  }

  _applyGroundGap() {
    const pile = this.ground?.pile;
    if (!pile) return;
    // The flat centre still blocks ground snow, even where a floating
    // Dock leaves a few pixels between its glass and the display's bottom.
    const shelf = this.shelfMask, dock = this.dock;
    const blocked = shelf && shelf.y + shelf.h >= this.screenH - 0.01;
    const left = blocked ? shelf.x : 0;
    const right = blocked ? shelf.x + shelf.w : 0;
    const floor = dock ? dock.topY + dock.h : 0;
    const gap = this.screenH - floor;
    // CoreDock's 16 is a placeholder. For the air under a corner, use
    // a smaller radius than the upper shoulder, shrinking the safe opening.
    const r = this.platform === "macos" && blocked && dock?.contactRadius > 0 && gap >= 0 && gap <= 12
      ? dock.contactRadius * (dock.pile.estimated ? 0.75 : 1) : 0;
    const openLeft = r > 0 && left > .5 && left === dock.x;
    const openRight = r > 0 && right < this.screenW - .5 && Math.abs(right - dock.x - dock.w) < 1e-6;
    const stamp = pile.cornerStamp;
    if (pile.blockLeft === left && pile.blockRight === right && stamp &&
        stamp.r === r && stamp.floor === floor && stamp.gap === gap &&
        stamp.openLeft === openLeft && stamp.openRight === openRight) return;
    pile.blockLeft = left;
    pile.blockRight = right;
    const width = r * .67;
    const depth = Math.min(10, r * .65 + gap * .16);
    pile.cornerStamp = { left, right, floor, gap, r, width, openLeft, openRight };
    this.dockGroundCorners = openLeft || openRight ? pile.cornerStamp : null;
    pile.gap.fill(-1);
    if (!this.dockGroundCorners && pile.cornerBlend) pile.cornerBlend = null;
    if (!blocked) { pile.touch(); return; }
    // Aligned with the existing 3px ground samples; there is no second
    // pile to draw or new source of snow. A little soft ramp connects the
    // left/right cuts to the shared bank instead of drawing white buttons.
    const pitch = pile.pitch;
    const ramp = Math.min(28, depth * 2.75);
    const blend = this.dockGroundCorners
      ? pile.cornerBlend ?? (pile.cornerBlend = new Float32Array(pile.n)) : null;
    blend?.fill(0);
    const start = Math.max(0, Math.floor((left - (openLeft ? ramp : 0)) / pitch));
    const end = Math.min(pile.n, Math.ceil((right + (openRight ? ramp : 0)) / pitch));
    for (let i = start; i < end; i++) {
      const x = (i + 0.5) * pitch;
      const edge = openLeft && x < left + width ? x - left :
        openRight && x > right - width ? right - x : Infinity;
      const inside = left <= x && x <= right;
      if (!inside && (edge === Infinity || edge <= -ramp)) continue;
      const t = clamp(edge / (width || 1), 0, 1);
      const out = clamp(-edge / (ramp || 1), 0, 1);
      if (edge < 0) {
        pile.gap[i] = depth;
        blend[i] = out * out * (3 - 2 * out);
      } else pile.gap[i] = depth * (1 - t) * (1 - t * t);
      pile.h[i] = Math.min(pile.h[i], pile.capAt(i));
    }
    pile.touch();
  }

  _syncShelfMask(dock) {
    this.shelfMask = null;
    if (!dock || ![dock.x, dock.y, dock.w, dock.h].every(Number.isFinite)) return;
    // Cover the strip between a floating system shelf and its screen edge,
    // not the entire display width. Preserve real fractional monitor coordinates.
    const x = dock.side === "left" ? 0 : Math.max(0, dock.x);
    const y = dock.side === "top" ? 0 : Math.max(0, dock.y);
    const right = dock.side === "right" ? this.screenW : Math.min(this.screenW, dock.x + dock.w);
    const bottom = dock.side === "bottom" ? this.screenH : Math.min(this.screenH, dock.y + dock.h);
    if (right > x && bottom > y) this.shelfMask = { x, y, w: right - x, h: bottom - y };
  }

  _resizeLedge(prev, next, release) {
    // Anchor the unchanged edge. An extra column opens bare, and only
    // columns that actually lost their support fall. Never stretch the bank.
    const a = prev.pile, b = next.pile;
    const widthLoss = prev.w - next.w;
    const leftShare = widthLoss ? clamp((next.x - prev.x) / widthLoss, 0, 1) : 0;
    const shift = Math.round((a.n - b.n) * leftShare);
    const start = Math.max(0, b.supportLo + shift);
    const end = Math.min(a.n, b.supportHi + shift);
    for (let i = start; i < end; i++) {
      const dest = i - shift;
      b.h[dest] = Math.min(a.h[i], b.capAt(dest));
    }
    b.touch();
    if (release && (widthLoss > 0 || prev.cornerRadius !== next.cornerRadius)) {
      // The newly exposed shoulder can retain a thin layer, not the full
      // ridge. Emit only the excess, within the same two edge budgets.
      const arc = next.cornerRadius ? Math.min((end - start) >> 1, Math.ceil(next.cornerRadius / b.pitch)) : 0;
      this._dropUnsupported(prev, 0, start + arc, b, shift);
      this._dropUnsupported(prev, end - arc, a.n, b, shift);
    }
  }

  _dropUnsupported(surf, start, end, kept = null, shift = 0) {
    const { pile, topY } = surf;
    if (start >= end || topY <= this.workAreaTop || topY > this.screenH) return;
    // Width-independent, shared budget: a maximized window or many small
    // resize events must not flood the scene. A few nearby cells form a tuft.
    const budget = this.effectiveSaveBattery ? BATTERY_LEDGE_BUDGET : LEDGE_BUDGET;
    // While part of the ledge survives, reserve a third for a quick
    // minimize. Never evict airborne snow just to show the second fall.
    const whole = start === 0 && end === pile.n;
    const limit = whole ? budget.total : budget.partial;
    let room = limit - this.clumps.length;
    // A blizzard alone has more particles than the entire ledge budget.
    // Keep a few coarse tufts visible under pressure, without replacing any
    // airborne snow or exceeding either the detached or global ceiling.
    const reserve = whole ? budget.fall : budget.edge;
    if (room < reserve) {
      let detached = 0;
      for (const c of this.clumps) if (c.detached) detached++;
      const free = MAX_CLUMPS - this.clumps.length - (whole ? 0 : budget.fall);
      room = Math.min(reserve, limit - detached, free);
    }
    if (room <= 0) return;
    const step = Math.max(this.effectiveSaveBattery ? 6 : 3, Math.ceil((end - start) / room));
    const ox = surf.x + surf.inset;
    const { left, right } = this.snowBounds;
    const rng = this._chipRng;
    for (let i = start; i < end; i += step) {
      let mass = 0, center = 0, depth = 0, drop = 0;
      for (let j = i; j < Math.min(end, i + step); j++) {
        const retained = kept?.h[j - shift] ?? 0;
        const loss = pile.h[j] - retained;
        if (pile.occ[j] || loss <= 0) continue;
        const x = ox + (j + 0.5) * pile.pitch;
        const base = (pile.baseY?.[j] ?? 0) - retained;
        const y = topY + base - loss * 0.5;
        if (x < left || x >= right || y < this.workAreaTop || this.isOccluded(x, y, surf.z)) continue;
        mass += loss;
        center += x * loss;
        drop += base * loss;
        depth = Math.max(depth, loss);
      }
      if (mass < 0.35) continue;
      const y = topY + drop / mass - depth * (0.35 + 0.4 * rng());
      this.clumps.push({
        x: center / mass, y, prevY: y, size: clamp(Math.sqrt(mass) * 1.15, 1.6, 7.5),
        vx: (rng() - 0.5) * 54, vy: rng() * 42 - 24,
        ignoreId: surf.id, ignoreUntil: Infinity, canSettle: true, sourceTopY: topY,
        ledge: surf, detached: true, deposit: mass / KERNEL_WEIGHT,
      });
    }
  }

  _makeWindow(win, maxH, cornerRadius) {
    const inset = this.inset;
    const width = pileWidthFor(win.w, inset);
    return {
      id: win.id,
      kind: "window",
      anchorX: win.x,
      anchorY: win.y,
      x: win.x,
      y: win.y,
      w: win.w,
      h: win.h,
      topY: win.y,
      inset,
      cornerRadius,
      z: 0,
      ledgeTouched: this.t,
      pile: new Pile(width, maxH, {
        cornerRadius, inset,
        ledgeGrain: this.platform === "windows" ? ((Number(win.id) || 0) % 139) / 22 : null,
      }),
    };
  }

  _syncDock(dock, maxH) {
    const cornerRadius = Number.isFinite(dock?.cornerRadius) ? dock.cornerRadius : (this.platform === "windows" ? 0 : 16);
    // CoreDock reports a box; 16pt is the native placeholder, not a
    // measurement. Prefer the shallowest tested shoulder (h/3), never
    // the largest possible cutout (h/2), for airborne powder and clipping.
    const estimate = this.platform === "macos" && cornerRadius === 16;
    const radius = dock?.side === "bottom" && this.platform === "macos" && cornerRadius > 0
      ? (estimate ? dock.h / 3 : Math.min(dock.h / 2, cornerRadius)) : 0;
    if (!dock || dock.side !== "bottom" || !this.config.snowOnDock ||
        !(dock.h > 0 && dock.w > (estimate ? dock.h : radius * 2))) {
      if (this.dock) this._knockOff("dock", 0, 0);
      this.dock = null;
      return;
    }
    const width = Math.max(24, dock.w);
    const prev = this.dock;
    let pile;
    if (prev && prev.contactRadius === radius && prev.cornerRadius === cornerRadius && prev.pile.maxH === maxH &&
        (radius ? prev.w === dock.w : Math.abs(prev.w - dock.w) <= 0.5)) pile = prev.pile;
    else {
      // The same per-column arc drives the sweep, support, downhill motion
      // and filled path. Geometry is rebuilt on resize, never per flake.
      pile = new Pile(width, maxH, { cornerRadius: radius, estimated: estimate });
      if (prev) pile.copyFrom(prev.pile);
    }
    let bottomGap = Number.isFinite(dock.bottomGap) ? dock.bottomGap : this.screenH - (dock.y + dock.h);
    if (!Number.isFinite(bottomGap) || bottomGap < 0) bottomGap = 0;
    const dx = prev ? dock.x - prev.x : 0;
    const dy = prev ? dock.y - prev.y : 0;
    this.dock = {
      id: "dock",
      kind: "dock",
      x: dock.x,
      y: dock.y,
      w: dock.w,
      h: dock.h,
      topY: dock.y,
      inset: 0,
      z: -Infinity,
      cornerRadius,
      contactRadius: radius,
      bottomGap,
      pile,
    };
    if (prev && (dx || dy)) this._carry("dock", dx, dy);
  }

  _dockRimsEligible() {
    return this.platform === "macos" && this.config.enabled && this.config.snowOnDock &&
      !this.config.interactiveMode && !this.reducedMotion && !this.renderingPaused &&
      !this.drag && !this.press && !this.festival.hidden && !this.festival.incomplete && !this.festival.nativeQuiet &&
      this.dock?.pile.estimated && this._geometry?.dock?.side === "bottom";
  }

  _dockPowderClear(x, y, pad) {
    return x - pad >= this.snowBounds.left && x + pad <= this.snowBounds.right &&
      y - pad >= this.workAreaTop && !this.rects.some(r =>
        x + pad > r.x && x - pad < r.x + r.w && y + pad > r.y && y - pad < r.y + r.h
      );
  }

  _settleDockRims() {
    this._dockSlipAt = this.t + 0.8;
    if (!this._dockRimsEligible() || this.clumps.length > MAX_CLUMPS - 16) return;
    const { pile, x: ox, topY } = this.dock;
    if (pile.powderLo >= pile.supportLo) return;
    for (const dir of [this._dockSlipDir, -this._dockSlipDir]) {
      const a = dir < 0 ? pile.supportLo : pile.supportHi - 1;
      // The little lip just uphill must already be loaded, not merely wet
      // with a few new flakes hitting the bare estimated shoulder.
      const i = a - dir * 2;
      if (pile.occ[a] || pile.occ[i] || pile.inGap(i) ||
          pile.h[i] < Math.max(2.25, pile.capAt(i) * 0.82) ||
          pile.h[a] < Math.max(0.45, pile.capAt(a) * 0.62)) continue;
      let made = 0;
      const count = this.effectiveSaveBattery ? 1 : 3;
      for (let j = 0; j < count; j++) {
        const col = a - dir * (j + 1);
        const h = pile.h[col];
        if (pile.occ[col] || pile.inGap(col) || h < 1.6) continue;
        const loss = Math.min(j === 0 ? 1.12 : 0.79, (h - 0.7) * (j === 0 ? 0.41 : 0.19));
        if (loss <= 0.21) continue;
        const size = j === 0 ? clamp(2.07 * Math.sqrt(loss), 1.58, 2.15)
          : clamp(1.35 * Math.sqrt(loss), 0.82, 1.28);
        const pad = Math.max(2.4, size * 1.5) + 0.25; // Whole tile plus anti-aliasing.
        const edge = (dir < 0 ? col + 0.5 : pile.n - col - 0.5) * pile.pitch;
        const x = ox + (dir < 0 ? edge : pile.width - edge);
        const exitX = dir < 0 ? ox - pad : ox + pile.width + pad;
        const depth = h - loss * 0.5;
        const y = topY + Math.min(pile.contactY(edge) - depth, pile.contactY(edge + pad) - pad - 0.08);
        if (!this._dockPowderClear(x, y, pad) ||
            !this._dockPowderClear(exitX, topY + pile.cornerRadius / 2 - pad, pad)) continue;
        pile.h[col] -= loss;
        this.clumps.push({
          x, y, prevY: y, size, vx: dir * 30, vy: 0, windowPowder: true,
          ignoreId: "dock", ignoreUntil: Infinity, canSettle: true, sourceTopY: topY,
          deposit: loss / KERNEL_WEIGHT,
          dockSlip: { pile, col, dir, ox, topY, edge, pad, depth, epoch: this.festival.epoch, t: 0, span: 0.40 + j * 0.073 },
        });
        made++;
      }
      if (!made) continue;
      pile.touch();
      this._dockSlipDir = -dir;
      this._dockSlipAt = this.t + (this.effectiveSaveBattery ? 4.4 : 2.65);
      return;
    }
  }

  _stepDockSlip(c, dt) {
    const run = c.dockSlip;
    const dock = this.dock;
    const same = dock?.pile === run.pile && dock.x === run.ox && dock.topY === run.topY && this.festival.epoch === run.epoch;
    const oldX = c.x, oldY = c.y;
    const { pile, col, ox, topY, dir, pad } = run;
    const u = Math.min(1, (run.t += dt) / run.span);
    const k = u * (0.48 + 0.52 * u);
    const edge = run.edge - (run.edge + pad) * k;
    const x = ox + (dir < 0 ? edge : pile.width - edge);
    // Use the inward extent of the sprite, not its center: even
    // a whole flake at the steepest point stays outside the shallower glass.
    const rim = (r) => Math.min(pile.contactY(clamp(r, 0, pile.width / 2)), pile.cornerRadius / 2);
    const y = topY + Math.min(rim(edge) - run.depth * (1 - u), rim(edge + pad) - pad - 0.08);
    if (!same || !this._dockRimsEligible() || !this._dockPowderClear(x, y, pad)) {
      // Return unspent snow to the original column when it is still valid.
      if (dock?.pile === pile && !pile.occ[col] && !pile.inGap(col)) {
        const restore = Math.min(c.deposit * KERNEL_WEIGHT, Math.max(0, pile.capAt(col) - pile.h[col]));
        if (restore > 0) { pile.h[col] += restore; pile.touch(); }
      }
      c.dead = true;
      return;
    }
    c.x = x;
    c.prevY = oldY;
    c.y = y;
    c.vx = dt > 0 ? (x - oldX) / dt : c.vx;
    c.vy = dt > 0 ? (y - oldY) / dt : c.vy;
    if (u === 1) {
      // Once outside the whole corner, drop under the existing gravity pass.
      c.dockSlip = null;
      c.vx = dir * clamp(Math.abs(c.vx), 24, 57);
      c.vy = clamp(c.vy, 12, 56);
      c.dockFall = pad;
    }
  }

  /** Move everything resting on surface `id` along with it. */
  _carry(id, dx, dy) {
    if (!dx && !dy) return;
    for (const ball of this.balls) if (ball.resting && ball.surfaceId === id && !ball.on) { ball.x += dx; ball.y += dy; }
    for (const ball of this.balls) if (ball.on && ball.surfaceId === id) { ball.x += dx; ball.y += dy; }
    for (const plow of this.plows) if (plow.surfaceId === id) plow.x += dx;
  }

  /** Shake loose everything resting on surface `id` (fast drag / window closed). */
  _knockOff(id, vx, vy) {
    for (const ball of this.balls) {
      if (ball.surfaceId !== id || ball.held) continue;
      if (ball.on) continue;
      ball.resting = false;
      ball.surfaceId = null;
      ball.vx = clamp(vx * 0.6, -600, 600) + (this._rng() * 40 - 20);
      ball.vy = Math.min(-60, vy * 0.4);
      ball.fallFrom = ball.y;
    }
    for (const gift of this.gifts) {
      if (!gift.landed || gift.surfaceId !== id) continue;
      gift.landed = false;
      gift.surfaceId = null;
      gift.vx = clamp(vx * 0.5, -500, 500);
      gift.vy = -80;
      gift.rotVel = this._rng() * 8 - 4;
    }
    for (const tree of this.trees) {
      if (tree.surfaceId !== id || tree.state !== "rest") continue;
      tree.state = "fall";
      tree.surfaceId = null;
      tree.slot && this._displacedSlots.add(tree.slot);
      tree.slot = null;
      tree.vx = clamp(vx * 0.3, -300, 300);
      tree.vy = -60;
    }
    for (const plow of this.plows) if (plow.surfaceId === id && plow.tip == null) this._tipPlow(plow);
  }

  _settleWindowLedges() {
    // Probe a few shoulder cells, not every column or frame. No backlog, and
    // manual rolling/shaking keeps its own physics and reserves its budget.
    this._calmAt = this.t + 0.85;
    if (!this.config.enabled || !this.config.snowOnWindows || this.config.interactiveMode ||
        this.effectiveSaveBattery || this.reducedMotion || this.fullscreenActive ||
        this.pendingSurfaceShift || this.drag || this.press || this._ledgeRelease ||
        this.festival.hidden || this.festival.incomplete || this.festival.scene ||
        this.clumps.length > MAX_CLUMPS - 16) return;
    const n = this.windows.length * 2;
    for (let j = 0; j < n; j++) {
      const k = (this._calmCursor + j) % n;
      const surf = this.windows[k >> 1];
      if (this.t - surf.ledgeTouched < 0.95 || surf.w < 144 || surf.topY < this.workAreaTop + 6) continue;
      if (this._settleShoulder(surf, k & 1 ? 1 : -1)) {
        this._calmCursor = (k + 1) % n;
        this._calmAt = this.t + 2.7 + 1.5 * this._calmRng();
        break;
      }
    }
  }

  _settleShoulder(surf, dir) {
    const { pile, topY } = surf;
    const ox = surf.x + surf.inset;
    const { left, right } = this.snowBounds;
    const edge = dir < 0 ? surf.x : surf.x + surf.w;
    if (edge < left - 1 || edge > right + 1 || topY >= this.screenH) return false;
    const near = dir < 0 ? pile.supportLo : pile.supportHi - 1;
    const first = near - dir * Math.max(1, Math.floor(7 / pile.pitch));
    const rng = this._calmRng;
    let settled = false;
    for (let j = 0; j < 4; j++) {
      const i = first - dir * j;
      const cap = pile.capAt(i);
      const h = pile.h[i];
      if (pile.occ[i] || pile.inGap(i) || h < 3.4 || h < cap * 0.93) continue;
      const x = ox + (i + 0.5) * pile.pitch;
      const loss = Math.min(2.3, (h - 1.5) * (j === 1 ? 0.30 : 0.22));
      const y = topY + (pile.baseY?.[i] ?? 0) - h + loss * 0.5;
      if (x < left + 2 || x > right - 2 || y < this.workAreaTop + 1 ||
          this.isOccluded(x, y, surf.z) || this.isOccluded(x, topY, surf.z)) continue;
      if (loss < 0.45) continue;
      const room = dir < 0 ? x - left : right - x;
      pile.h[i] -= loss;
      this.clumps.push({
        x, y, prevY: y, size: clamp(Math.sqrt(loss) * 1.8, 1.3, 3.0),
        vx: dir * Math.min(54 + 38 * rng(), room * 1.75), vy: -8 - rng() * 14,
        ignoreId: surf.id, ignoreUntil: Infinity, canSettle: true, sourceTopY: topY,
        ledge: surf, settledLedge: true, deposit: loss / KERNEL_WEIGHT,
      });
      settled = true;
    }
    if (settled) pile.touch();
    return settled;
  }

  /** Break one tapered tuft from the trailing edge, never the entire snowbank.
   * Reuse the existing gravity/landing pass. At most 15 chips per gesture pulse,
   * no extra RAF, hit region, sensor or idle update pass. */
  _shedLedge({ surf, speed, travelX }) {
    const { pile, topY } = surf;
    if (topY <= this.workAreaTop || topY > this.screenH || this.clumps.length >= MAX_CLUMPS) return false;
    const ox = surf.x + surf.inset;
    const { left, right } = this.snowBounds;
    const first = Math.max(0, Math.ceil((left - ox) / pile.pitch - 0.5));
    const last = Math.min(pile.n, Math.ceil((right - ox) / pile.pitch - 0.5)) - 1;
    if (last < first) return false;
    // Use a smooth speed ramp with a distinct range: 3 to 15 chips,
    // plus greater snow mass per chip. Stay local even at top speed.
    const t = clamp((speed - LEDGE_SPEED_LOW) / (LEDGE_SPEED_HIGH - LEDGE_SPEED_LOW), 0, 1);
    const power = t * t * (3 - 2 * t);
    const radius = 1 + Math.round(power * (this.effectiveSaveBattery ? 2 : 6));
    const dir = travelX > 0 ? -1 : travelX < 0 ? 1 : (surf.x + surf.w / 2 < this.screenW / 2 ? 1 : -1);
    // Seek the first loaded patch, skipping hidden or bare parts of the lip.
    let center = -1;
    for (let i = dir < 0 ? first : last; i >= first && i <= last; i -= dir) {
      if (pile.occ[i] || pile.h[i] < 0.9) continue;
      center = i;
      if (pile.h[i] >= 4 || Math.min(i - first, last - i) >= radius) break;
    }
    if (center < 0) return false;
    // Keep the full arc inside visible columns even if the tapered lip is deep.
    if (last - first >= radius * 2) center = clamp(center, first + radius, last - radius);
    const rng = this._chipRng;
    const start = this.clumps.length;
    for (let i = Math.max(first, center - radius); i <= Math.min(last, center + radius); i++) {
      if (this.clumps.length >= MAX_CLUMPS) break;
      const depth = pile.h[i];
      if (pile.occ[i] || depth < 0.6) continue;
      const u = (i - center) / (radius + 1);
      const loss = depth * (1 - u * u) * (0.22 + 0.50 * power);
      const x = ox + (i + 0.5) * pile.pitch;
      const y = topY + (pile.baseY?.[i] ?? 0) - depth + loss * 0.5;
      if (y < this.workAreaTop || this.isOccluded(x, y, surf.z)) continue;
      pile.h[i] -= loss;
      this.clumps.push({
        x, y, prevY: y, size: clamp(1.85 * Math.sqrt(loss), 1.3, 5.6),
        vx: dir * (50 + power * 88 + rng() * 52) + u * 26,
        vy: -18 - rng() * (44 + 42 * power),
        ignoreId: surf.id, ignoreUntil: Infinity, canSettle: true, sourceTopY: topY,
        ledge: surf, deposit: loss / KERNEL_WEIGHT,
      });
    }
    if (this.clumps.length === start) return false;
    pile.touch();
    if (this.night && !this.night.still) {
      for (const s of this.night.stops) {
        if (s.live && s.surfaceId === surf.id && s.openAt != null) this._ringStation(s);
      }
    }
    return true;
  }

  _startLedgeRelease({ surf, dir }) {
    if (this._ledgeRelease || surf.topY <= this.workAreaTop ||
        surf.topY > this.screenH || surf.pile.total() <= 0) return false;
    this._ledgeRelease = { surf, dir, elapsed: 0 };
    return true;
  }

  _stepLedgeRelease(dt) {
    const wave = this._ledgeRelease;
    const { surf, dir, elapsed } = wave;
    if (!this.config.enabled || !this.config.snowOnWindows || this.reducedMotion ||
        surf.topY <= this.workAreaTop || surf.topY > this.screenH) {
      this._ledgeRelease = null;
      return;
    }
    const after = Math.min(elapsed + dt, LEDGE_RELEASE_DURATION);
    const { pile, topY } = surf;
    let changed = false;
    for (let i = 0; i < LEDGE_RELEASE_BANDS; i++) {
      const start = i * LEDGE_RELEASE_STAGGER;
      if (after <= start || elapsed >= start + LEDGE_RELEASE_SOFTEN) continue;
      const beforeT = clamp((elapsed - start) / LEDGE_RELEASE_SOFTEN, 0, 1);
      const afterT = clamp((after - start) / LEDGE_RELEASE_SOFTEN, 0, 1);
      const dropBefore = beforeT * beforeT * (3 - 2 * beforeT);
      const dropAfter = afterT * afterT * (3 - 2 * afterT);
      const scale = afterT >= 1 ? 0 : (1 - dropAfter) / (1 - dropBefore);
      const band = dir > 0 ? i : LEDGE_RELEASE_BANDS - 1 - i;
      const a = Math.floor(pile.n * band / LEDGE_RELEASE_BANDS);
      const b = Math.floor(pile.n * (band + 1) / LEDGE_RELEASE_BANDS);
      // A few real tufts peel off as each section loosens, before its
      // remaining snow finishes shrinking. Never spawn a screen-wide burst.
      if (beforeT < 0.24 && afterT >= 0.24) {
        if (!this.effectiveSaveBattery || i % 3 !== 2) {
          if (!this.effectiveSaveBattery && i % 3 !== 2) {
            const mid = (a + b) >> 1;
            this._releaseLedgeTuft(surf, a, mid, dir);
            this._releaseLedgeTuft(surf, mid, b, dir);
          } else this._releaseLedgeTuft(surf, a, b, dir);
        }
      }
      for (let j = a; j < b; j++) {
        if (pile.h[j] > 0) {
          pile.h[j] *= scale;
          changed = true;
        }
      }
    }
    if (changed) pile.touch();
    wave.elapsed = after;
    if (after >= LEDGE_RELEASE_DURATION) this._ledgeRelease = null;
  }

  _releaseLedgeTuft(surf, a, b, dir) {
    if (this.clumps.length >= MAX_CLUMPS) return;
    const { pile, topY } = surf;
    const ox = surf.x + surf.inset;
    const { left, right } = this.snowBounds;
    let mass = 0, best = -1;
    for (let i = a; i < b; i++) {
      if (pile.occ[i] || pile.h[i] <= 0) continue;
      const x = ox + (i + 0.5) * pile.pitch;
      const y = topY + (pile.baseY?.[i] ?? 0) - pile.h[i] * 0.65;
      if (x < left || x >= right || y < this.workAreaTop || this.isOccluded(x, y, surf.z)) continue;
      mass += pile.h[i];
      if (best < 0 || pile.h[i] > pile.h[best]) best = i;
    }
    if (best < 0) return;
    const rng = this._chipRng;
    const y = topY + (pile.baseY?.[best] ?? 0) - pile.h[best] * 0.65;
    this.clumps.push({
      x: ox + (best + 0.5) * pile.pitch, y, prevY: y, size: clamp(1.6 * Math.sqrt(mass), 1.5, 6.2),
      vx: -dir * (25 + rng() * 66) + (rng() - 0.5) * 32,
      vy: -25 - rng() * 56, ignoreId: surf.id, ignoreUntil: Infinity,
      canSettle: true, sourceTopY: topY, ledge: surf,
      deposit: Math.min(mass, 12) / KERNEL_WEIGHT,
    });
  }

  _burstPile(surf, flingX, flingY) {
    if (!surf?.pile) return;
    const heights = surf.pile.h;
    const { k } = clumpBudget(this.clumps.length, surf.pile.total());
    const spawned = planClumps({
      heights,
      baseY: surf.pile.baseY,
      pitch: surf.pile.pitch,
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
    for (let i = 0; i < spawned.length && i < room; i++) {
      spawned[i].prevY = spawned[i].y;
      // Visual only. Unlike a moving ledge, a manual shake retains its normal settle rules.
      if (surf.kind === "window") spawned[i].windowPowder = true;
      this.clumps.push(spawned[i]);
    }
    surf.pile.clear();
  }

  _hitSurface(x, y) {
    for (const surf of this._surfs) {
      if (x < surf.x || x > surf.x + surf.w) continue;
      const local = x - surf.x - surf.inset;
      const col = Math.floor(local / surf.pile.pitch);
      if (col < 0 || col >= surf.pile.n || surf.pile.occ[col]) continue;
      const floor = surf.topY + (surf.pile.baseY?.[col] ?? 0);
      // Clip the hovered pixel, not the contact floor: the visible top of
      // a ridge can still peek above a window's lower edge.
      const z = this.surfaceZ(surf), pileZ = this.pileZ(surf);
      if (this.isOccluded(x, pileZ === z ? floor - 1 : y, pileZ)) continue;
      const hh = surf.pile.h[col];
      if (y >= floor - hh - 14 && y <= floor + 6) return { surface: surf, col };
    }
    return null;
  }

  _dropOldestBall() {
    const idx = this.balls.findIndex((ball) => ball.resting && !ball.snowmanId && !ball.held);
    if (idx >= 0) this.balls.splice(idx, 1);
    else if (this.balls.length) this.balls.shift();
  }

  _roll(x0, x1, y, current = null, dockHit = null) {
    const hit = dockHit ?? this._hitSurface(x1, y);
    if (!hit) return null;
    const surf = hit.surface;
    // Keep a single ball for the entire stroke, including sparse native samples.
    // A ball that existed before this press is picked up by hitTest, not here.
    let ball = current;
    if (ball && (ball.dead || !ball.resting || ball.surfaceId !== surf.id)) return null;
    if (!ball) {
      if (surf.pile.h[hit.col] <= 1.5 && !this.press?.hit) return null;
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
        on: null,
        pop: 1,
      };
      this.balls.push(ball);
    }
    const moved = x1 - x0;
    const dir = Math.sign(moved) || 1;
    const frac = scrapeFraction(moved, ball.r);
    // The passive path may scrape only the approved segment, never a
    // neighbouring desktop exclusion or a window alongside the snow.
    const padding = dockHit ? 0 : 0.8 * ball.r;
    const left = Math.min(x0, x1) - padding;
    const right = Math.max(x0, x1) + padding;
    let collected = 0;
    const origin = surf.x + surf.inset;
    const hiddenTaskbarSnow = this.pileZ(surf) !== this.surfaceZ(surf);
    for (let i = 0; i < surf.pile.n; i++) {
      const cx = origin + (i + 0.5) * surf.pile.pitch;
      if (cx < left || cx > right || surf.pile.occ[i] ||
          (hiddenTaskbarSnow && this.isOccluded(cx, y, Infinity))) continue;
      const take = surf.pile.h[i] * frac;
      surf.pile.h[i] = Math.max(0, surf.pile.h[i] - take);
      collected += take;
    }
    surf.pile.touch();
    ball.r = growRadius(ball.r, collected);
    ball.rot += moved / Math.max(1, ball.r);
    ball.x = x1;
    ball.y = surf.topY - ball.r;
    const pushed = pushChain(this.balls, ball, dir);
    const minX = surf.x;
    const maxX = surf.x + surf.w;
    for (const item of [ball, ...pushed]) {
      if (surf.kind === "ground") {
        item.x = clamp(item.x, item.r, this.screenW - item.r);
        continue;
      }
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

  _spawnGlint(x, y) {
    if (this.glints.length >= MAX_GLINTS) this.glints.shift();
    this.glints.push({ x, y, age: 0, color: "#FFCC6B" });
  }

  _stepGlints(dt) {
    let j = 0;
    for (let i = 0; i < this.glints.length; i++) {
      const glint = this.glints[i];
      glint.age += dt;
      if (glint.age <= 0.5) this.glints[j++] = glint;
    }
    this.glints.length = j;
  }

  _spark(kind, x, y, vx, vy, life, color, size = 3, random = this._rng) {
    const list = kind === "spray" ? this.sprays : kind === "trail" ? this.trail : this.sparks;
    const cap = kind === "spray" ? MAX_SPRAY : kind === "trail" ? MAX_TRAIL : MAX_SPARKS;
    if (list.length >= cap) return null;
    const p = { kind, x, y, vx, vy, age: 0, life, color, size, rot: random() * Math.PI * 2, dead: false };
    list.push(p);
    return p;
  }

  _stepParticles(list, dt, drag) {
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      p.age += dt;
      if (p.age >= p.life) {
        p.dead = true;
        continue;
      }
      const g = p.kind === "spray" ? 620 : (SPARK_GRAVITY[p.kind] ?? 60);
      p.vy += g * dt;
      const k = Math.max(0, 1 - drag * dt);
      p.vx *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += dt * 2;
    }
    compactDead(list);
  }

  _poof(x, y, r) {
    const n = Math.min(18, poofCount(r));
    for (let i = 0; i < n; i++) {
      const a = this._rng() * Math.PI * 2;
      const sp = 40 + this._rng() * 110;
      this._spark("poof", x, y, Math.cos(a) * sp, Math.sin(a) * sp - 60, 0.45 + this._rng() * 0.35, "#FFFFFF", 1.6 + this._rng() * 2.2);
    }
  }

  _stepClumps(dt) {
    const wind = this.config.windBias;
    const limit = this.screenH + 40;
    const clumps = this.clumps;
    for (let i = 0; i < clumps.length; i++) {
      const c = clumps[i];
      if (c.dockSlip) {
        this._stepDockSlip(c, dt);
        continue;
      }
      stepClumpInPlace(c, dt, wind);
      if (c.dockFall && (!this.config.snowOnDock || this.reducedMotion || !this._dockPowderClear(c.x, c.y, c.dockFall))) {
        c.dead = true;
        continue;
      }
      if (c.y >= limit || (c.ledge && (this.reducedMotion || !this.config.enabled || !this.config.snowOnWindows ||
          c.x < this.snowBounds.left || c.x >= this.snowBounds.right ||
          this.isOccluded(c.x, c.y, c.ledge.z)))) {
        c.dead = true;
        continue;
      }
      if (!c.canSettle) continue;
      const ignore = c.ignoreId != null && this.t < (c.ignoreUntil || 0) ? c.ignoreId : null;
      const hit = this._sweep(c.x, c.prevY, c.y, true, ignore, Number.isFinite(c.sourceTopY) ? c.sourceTopY : null);
      if (!hit) continue;
      hit.surface.pile.add(hit.col, c.deposit ?? (0.92 * ((c.size || 3.75) / 3.75)));
      // Only real landed clumps contribute. The bonus cannot auto-build a
      // tier, and never diverts or duplicates the original physical snow.
      const w = this.workshop;
      if (w && c.ledge && !c.settledLedge && !this.fullscreenActive && w.progress < 1 && w.stage < 3) {
        // Store powder as a bonus, never grow a ball until a real left stroke.
        w.powder = Math.min(0.55, w.powder + c.size * 1.6 / WORKSHOP_DISTANCE[w.stage]);
        w.assist = this.t;
      }
      c.dead = true;
    }
    compactDead(clumps);
    if (clumps.length > MAX_CLUMPS) clumps.length = MAX_CLUMPS;
  }

  _stepBalls(dt) {
    let landed = false;
    for (const ball of this.balls) {
      if (ball.dead || ball.held) continue;
      if (ball.pop != null && ball.pop < 1) ball.pop += dt;
      if (ball.on) {
        if (ball.on.dead) {
          ball.on = null;
          ball.resting = false;
          ball.fallFrom = ball.y;
          ball.vy = 0;
        } else {
          ball.x = ball.on.x;
          ball.y = stackedY(ball.on, ball);
          ball.surfaceId = ball.on.surfaceId;
          continue;
        }
      }
      if (ball.resting) {
        const surf = this.surfaceById(ball.surfaceId);
        if (!surf) {
          ball.resting = false;
          ball.fallFrom = ball.y;
          continue;
        }
        if (ball.vx) {
          ball.x += ball.vx * dt;
          ball.rot += (ball.vx * dt) / Math.max(1, ball.r);
          ball.vx = decaySlide(ball.vx, dt);
          if (Math.abs(ball.vx) < 2) ball.vx = 0;
        }
        const floor = ball.snowmanId ? this._snowmanFloor(surf, ball.x, ball.r) : surf.topY;
        ball.y = floor - ball.r;
        if (surf.kind === "ground") ball.x = clamp(ball.x, ball.r, this.screenW - ball.r);
        else if (ball.x < surf.x || ball.x > surf.x + surf.w) {
          ball.resting = false;
          ball.surfaceId = null;
          ball.vy = -25;
          ball.fallFrom = ball.y;
        }
        continue;
      }
      const prevBottom = ball.y + ball.r;
      ball.vy += GRAVITY * dt;
      ball.vx *= Math.max(0, 1 - 1.2 * dt);
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      ball.rot += (ball.vx * dt) / Math.max(1, ball.r);
      if (ball.y > this.screenH + 80) {
        ball.dead = true;
        continue;
      }
      const ignore = ball.ignoreUntil && this.t < ball.ignoreUntil ? ball.ignoreId : null;
      const hit = this._sweep(ball.x, prevBottom, ball.y + ball.r, true, ignore, null);
      if (!hit) continue;
      const surf = hit.surface;
      const fallDist = ball.fallFrom != null ? hit.y - (ball.fallFrom + ball.r) : Math.abs(ball.vy) * 0.2;
      let shatter = shouldShatter({ surface: surf.kind, fallDist, vy: ball.vy, burstOnLand: !!ball.burstOnLand });
      if (ball.fromDrag && fallDist < 70 && Math.abs(ball.vy) < 420) shatter = false;
      if (shatter && surf.kind === "ground" && fallDist < 18 && Math.abs(ball.vy) < 200) shatter = false;
      if (shatter) {
        const snow = splatDeposit(ball.r);
        const span = Math.max(2, Math.floor((1.4 * ball.r) / surf.pile.pitch));
        for (let k = -span; k <= span; k++) {
          const col = hit.col + k;
          const weight = 1 - Math.abs(k) / (span + 1);
          if (weight > 0) surf.pile.add(col, (snow * weight) / (span + 1) * 0.4);
        }
        this._poof(ball.x, hit.y - ball.r * 0.4, ball.r);
        this.events.push("crunch");
        ball.dead = true;
      } else {
        ball.resting = true;
        ball.surfaceId = surf.id;
        ball.surfaceKind = surf.kind;
        ball.y = surf.topY - ball.r;
        ball.vx = slideVx(ball.vx);
        ball.vy = 0;
        ball.fallFrom = null;
        ball.fromDrag = false;
        landed = true;
      }
    }
    compactDead(this.balls);
    if (landed) formSnowmanIfStacked(this.balls);
  }

  // ---------- trees ----------

  _treeSlots() {
    if (!this.config.christmasTreesEnabled) return [];
    let mode = this.config.christmasTreePlacement;
    if (mode === 0 && !this.dock) mode = 1;
    const slots = [];
    const { left, right } = this.snowBounds;
    const iconSpace = left > 0 || right < this.screenW;
    if ((mode === 0 || mode === 2) && this.dock) {
      // Large decorations need a flat shelf, even where a little snow can stick.
      const flatLeft = this.dock.pile.estimated ? this.dock.h / 2 : this.dock.contactRadius;
      const flatRight = this.dock.w - flatLeft;
      const dockL = iconSpace ? Math.max(flatLeft, left + 45 - this.dock.x) : flatLeft;
      const dockR = iconSpace ? Math.min(flatRight, right - 45 - this.dock.x) : flatRight;
      if (dockR - dockL >= 60 || (!iconSpace && !flatLeft)) {
        slots.push({ slot: "dock-l", surfaceId: "dock", lx: dockL + (dockR - dockL) * 0.03, baseScale: 0.84 });
        slots.push({ slot: "dock-r", surfaceId: "dock", lx: dockL + (dockR - dockL) * 0.97, baseScale: 0.84 });
      } else if (mode === 0) {
        mode = 1;
      }
    }
    if (mode === 1 || mode === 2) {
      const margin = Math.min(92, (right - left) * 0.12);
      slots.push({ slot: "ground-l", surfaceId: "ground", lx: left + margin, baseScale: 1.12 });
      slots.push({ slot: "ground-r", surfaceId: "ground", lx: right - margin, baseScale: 1.12 });
    }
    return slots;
  }

  _makeTree(spec) {
    return {
      id: this._treeSeq++,
      slot: spec.slot || null,
      surfaceId: spec.surfaceId,
      lx: spec.lx,
      x: 0,
      y: 0,
      baseScale: spec.baseScale,
      scale: spec.baseScale,
      gifts: [],
      shakes: [],
      sway: 0,
      swayVel: 0,
      state: "rest",
      vx: 0,
      vy: 0,
      age: spec.pop ? 0 : 1,
      removeAge: 0,
    };
  }

  _anchorTree(tree) {
    const surf = this.surfaceById(tree.surfaceId);
    if (!surf) return false;
    tree.x = surf.x + tree.lx;
    tree.y = surf.kind === "ground" ? this.screenH - 8 : surf.topY;
    return true;
  }

  _layoutTrees() {
    if (!this.config.christmasTreesEnabled) {
      this.trees = [];
      return;
    }
    const slots = this._treeSlots();
    const wanted = new Set(slots.map((s) => s.slot));
    this.trees = this.trees.filter((tree) => !tree.slot || wanted.has(tree.slot));
    for (const spec of slots) {
      if (this._displacedSlots.has(spec.slot)) continue;
      const existing = this.trees.find((tree) => tree.slot === spec.slot);
      if (existing) {
        existing.lx = spec.lx;
        existing.surfaceId = spec.surfaceId;
        existing.baseScale = spec.baseScale;
      } else {
        this.trees.push(this._makeTree(spec));
      }
    }
    for (const tree of this.trees) {
      if (tree.state !== "rest" && tree.state !== "removing") continue;
      if (!this._anchorTree(tree) && tree.state === "rest") {
        tree.state = "fall";
        tree.vx = 0;
        tree.vy = 0;
      }
    }
  }

  _addTree() {
    if (!this.config.christmasTreesEnabled || this.trees.length >= MAX_TREES) return false;
    const taken = (surfId) => this.trees.filter((t) => t.surfaceId === surfId).map((t) => t.x);
    const windows = this._surfs.filter((s) => s.kind === "window" && s.w >= 160 && !this.isOccluded(s.x + s.w / 2, s.topY + 1, s.z));
    let surf = null;
    for (const win of windows) {
      if (taken(win.id).length === 0) {
        surf = win;
        break;
      }
    }
    if (!surf) surf = this.ground;
    if (!surf) return false;
    const x = pickOpenColumn(surf, 30, [...taken(surf.id), ...this.balls.filter((b) => b.surfaceId === surf.id).map((b) => b.x)], this._rng);
    const tree = this._makeTree({ surfaceId: surf.id, lx: x - surf.x, baseScale: surf.kind === "ground" ? 1.0 : 0.7, pop: true });
    this._anchorTree(tree);
    this.trees.push(tree);
    this.events.push("chime");
    return true;
  }

  _removeTree() {
    for (let i = this.trees.length - 1; i >= 0; i--) {
      const tree = this.trees[i];
      if (tree.state === "removing") continue;
      tree.state = "removing";
      tree.removeAge = 0;
      if (tree.slot) this._displacedSlots.add(tree.slot);
      return true;
    }
    return false;
  }

  _shakeTree(tree, dir = 1) {
    tree.swayVel += 3.2 * dir;
    tree.shakes.push(this.t);
    tree.shakes = tree.shakes.filter((stamp) => this.t - stamp <= 2.4);
    const s = tree.scale;
    for (let i = 0; i < 8 && this.clumps.length < MAX_CLUMPS; i++) {
      this.clumps.push({
        x: tree.x + (this._rng() * 2 - 1) * 26 * s,
        y: tree.y - (20 + this._rng() * 60) * s,
        prevY: tree.y - 80 * s,
        size: 2.2 + this._rng() * 1.8,
        vx: (this._rng() * 2 - 1) * 60,
        vy: -(20 + this._rng() * 60),
        ignoreId: null,
        ignoreUntil: 0,
        canSettle: true,
        sourceTopY: null,
      });
    }
    for (let i = 0; i < 3; i++) this._spark("heart", tree.x + (this._rng() * 2 - 1) * 14, tree.y - 70 * s, (this._rng() * 2 - 1) * 30, -50 - this._rng() * 30, 1.1, "#FF5E7A", 4);
    if (auroraFromShakes(tree.shakes, this.t)) {
      this._startAurora(tree);
      tree.shakes = [];
    }
    this.events.push("chime");
  }

  _startAurora(tree) {
    const a = { age: 0, x: tree?.x ?? this.screenW * 0.5, y: (tree?.y ?? this.screenH) - 60 * (tree?.scale || 1) };
    this.auroras.push(a);
    this.aurora = a;
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2;
      this._spark("star", a.x + Math.cos(ang) * 18, a.y + Math.sin(ang) * 18, Math.cos(ang) * 120, Math.sin(ang) * 120 - 20, 1.0 + this._rng() * 0.4, i % 2 ? "#FFD56A" : "#9EF5DA", 3.2);
    }
  }

  _shakeTrees(forceDrop) {
    this.shakeLog.push(this.t);
    this.shakeLog = this.shakeLog.filter((stamp) => this.t - stamp <= 2.4);
    if (auroraFromShakes(this.shakeLog, this.t)) {
      this._startAurora(this.trees[0]);
      this.shakeLog = [];
    }
    for (const tree of this.trees) {
      tree.shakes.push(this.t);
      tree.swayVel += 2.4;
      if (forceDrop || tree.gifts.length >= 9) {
        this._dropTreeGifts(tree);
      } else if (tree.gifts.length < 9) {
        tree.gifts.push({ slot: tree.gifts.length, variant: tree.gifts.length % 4 });
      }
    }
  }

  _shakeOff() {
    for (const surf of this._surfs) {
      if (surf.kind === "ground") continue;
      this._burstPile(surf, this._rng() * 60 - 30, -30);
    }
    this._shakeTrees(true);
  }

  _dropTreeGifts(tree) {
    for (const gift of tree.gifts) {
      if (this.gifts.length >= MAX_GIFTS) break;
      this.gifts.push(this._newGift(tree.x, tree.y - 40 * tree.scale, (this._rng() * 190 - 95), -(90 + this._rng() * 85), gift.variant));
    }
    tree.gifts = [];
  }

  _stepTrees(dt) {
    for (const tree of this.trees) {
      tree.age += dt;
      const target = treeTargetScale(tree.baseScale, tree.gifts.length);
      tree.scale = blendScale(tree.scale, target, dt);
      tree.swayVel += (-60 * tree.sway - 5.5 * tree.swayVel) * dt;
      tree.sway = clamp(tree.sway + tree.swayVel * dt, -0.35, 0.35);
      if (tree.state === "removing") {
        tree.removeAge += dt;
        if (tree.removeAge > 0.6) tree.dead = true;
        continue;
      }
      if (tree.state === "rest") {
        if (!this._anchorTree(tree)) {
          tree.state = "fall";
          tree.vx = 0;
          tree.vy = 0;
        }
        continue;
      }
      if (tree.state === "fall") {
        const prevY = tree.y;
        tree.vy += GRAVITY * 0.8 * dt;
        tree.vx *= Math.max(0, 1 - 1.5 * dt);
        tree.x += tree.vx * dt;
        tree.y += tree.vy * dt;
        tree.sway = clamp(tree.vx * 0.0015, -0.3, 0.3);
        const hit = this._sweep(tree.x, prevY, tree.y, true, null, null);
        const groundY = this.screenH - 8;
        if (hit || tree.y >= groundY) {
          const surf = hit ? hit.surface : this.ground;
          tree.state = "rest";
          tree.surfaceId = surf.id;
          tree.lx = clamp(tree.x - surf.x, 10, surf.w - 10);
          tree.vx = 0;
          tree.vy = 0;
          tree.swayVel += 1.5;
          this._anchorTree(tree);
          this._poof(tree.x, tree.y - 2, 10);
        }
      }
    }
    compactDead(this.trees);
    for (const a of this.auroras) {
      a.age += dt;
      if (a.age > AURORA_LIFE) a.dead = true;
    }
    compactDead(this.auroras);
    this.aurora = this.auroras.length ? this.auroras[this.auroras.length - 1] : null;
  }

  // ---------- garlands ----------

  _layoutGarlands() {
    if (!this.config.garlandsEnabled) {
      this.garlands = [];
      this.bulbs = [];
      return;
    }
    // Keep snow rims bare by default, including old installations that only
    // saved garlandsEnabled. Window bulbs now require a separate opt-in.
    const { left, right } = this.snowBounds;
    const desired = [{ key: "top", winId: null, x: left - 10, y0: this.workAreaTop + 1, width: right - left + 20, sag: 16, swagTargetW: 174, z: Infinity }];
    const wins = !this.config.windowGarlands ? [] : this.windows
      .filter((win) => win.w >= 140 && win.topY >= this.workAreaTop + 50 && this._topVisibleShare(win) >= 0.3)
      .sort((a, b) => (a.z ?? 0) - (b.z ?? 0))
      .slice(0, MAX_GARLAND_WINDOWS);
    for (const win of wins) desired.push({ key: `w:${win.id}`, winId: win.id, x: win.x, y0: win.topY - 18, width: win.w, sag: 5, swagTargetW: 136, z: win.z });
    const next = [];
    for (const want of desired) {
      const prev = this.garlands.find((g) => g.key === want.key);
      if (prev && Math.abs(prev.width - want.width) < 4 && prev.sag === want.sag) {
        const dx = want.x - prev.x;
        const dy = want.y0 - prev.y0;
        if (dx || dy) {
          prev.x = want.x;
          prev.y0 = want.y0;
          prev.spec.offsetX += dx;
          prev.spec.y0 += dy;
          for (const bulb of prev.bulbs) {
            bulb.x += dx;
            bulb.y += dy;
          }
        }
        prev.z = want.z;
        next.push(prev);
        continue;
      }
      const spec = planGarland({ width: want.width, sag: want.sag, swagTargetW: want.swagTargetW, y0: want.y0, inset: 14 });
      spec.offsetX = want.x;
      const bulbs = spec.bulbs.map((bulb, index) => ({
        ...bulb,
        x: bulb.x + want.x,
        index,
        garland: want.key,
        boost: 0,
        swingStart: null,
        swingDir: 1,
        lastTouch: -10,
      }));
      spec.bulbs = bulbs;
      next.push({ key: want.key, winId: want.winId, x: want.x, y0: want.y0, width: want.width, sag: want.sag, z: want.z, spec, bulbs });
    }
    this.garlands = next;
    const flat = [];
    for (const g of next) for (const bulb of g.bulbs) flat.push(bulb);
    this.bulbs = flat;
  }

  /** Share of a window's top edge not covered by windows in front of it (0..1). */
  _topVisibleShare(win) {
    let open = 0;
    const n = 12;
    for (let k = 0; k < n; k++) {
      const x = win.x + ((k + 0.5) / n) * win.w;
      if (!this.isOccluded(x, win.topY + 1, win.z)) open += 1;
    }
    return open / n;
  }

  _touchBulbs(x, y, moved, dx = 0) {
    if (moved <= 1.5) return;
    for (const g of this.garlands) {
      for (const bulb of g.bulbs) {
        const dist = Math.hypot(bulb.x - x, bulb.y + 5 - y);
        const since = this.t - (bulb.lastTouch ?? -10);
        if (!bulbPendulumTriggered(dist, moved, since)) continue;
        if (this.isOccluded(bulb.x, bulb.y + 4, g.z)) continue;
        bulb.lastTouch = this.t;
        bulb.swingUntil = this.t + 0.5;
        bulb.swingStart = this.t;
        bulb.swingDir = Math.sign(dx) || 1;
        bulb.boost = 1;
        for (let k = 0; k < 2; k++) {
          this._spark("star", bulb.x, bulb.y + 6, (this._rng() * 2 - 1) * 26 + bulb.swingDir * 18, -(18 + this._rng() * 34), 0.55, "#FFE6A0", 2.6);
        }
      }
    }
  }

  // ---------- plows ----------

  _launchPlow(style) {
    const st = clamp(style | 0, 0, 3);
    if (this.plows.length) {
      for (const plow of this.plows) plow.style = st;
      return;
    }
    this.lastSweepT = this.t;
    const targets = [];
    if (this.ground) targets.push([this.ground, 1]);
    if (this.dock) targets.push([this.dock, 0.78]);
    for (const surf of this._surfs) {
      if (surf.kind !== "window" || targets.length >= 8) continue;
      if (surf.pile.total() > 6 && surf.w >= 120) targets.push([surf, 0.65]);
    }
    for (const [surf, scale] of targets) {
      const ground = surf.kind === "ground";
      const startX = ground ? this.screenW + 80 : surf.x + surf.w - 30 * scale;
      const endX = ground ? -120 : surf.x - 20;
      const duration = plowBaseDuration(surf.w, this.screenW);
      this.plows.push({
        style: st,
        kind: surf.kind,
        x: startX,
        y: surf.topY,
        startX,
        endX,
        scale,
        speed: plowVelocity(startX, endX, duration, this.config.plowSpeedScale),
        waveMass: 0,
        wheelRot: 0,
        surfaceId: surf.id,
        alive: true,
        tip: null,
        tipVy: 0,
        age: 0,
        sprayAcc: 0,
      });
    }
  }

  _tipPlow(plow) {
    plow.tip = 0;
    plow.tipVy = -40;
  }

  _stepPlows(dt) {
    for (const plow of this.plows) {
      plow.age += dt;
      if (plow.tip != null) {
        plow.tip += dt;
        plow.x += plow.speed * 0.55 * dt;
        plow.tipVy += GRAVITY * 0.7 * dt;
        plow.y += plow.tipVy * dt;
        if (plow.tip >= PLOW_TIP_DURATION) plow.alive = false;
        continue;
      }
      const surf = this.surfaceById(plow.surfaceId);
      if (!surf) {
        this._tipPlow(plow);
        continue;
      }
      plow.y = surf.topY;
      plow.x += plow.speed * dt;
      plow.wheelRot += (plow.speed * dt) / (7 * plow.scale);
      const tip = plow.x - 42 * plow.scale;
      let gathered = 0;
      const pile = surf.pile;
      const origin = surf.x + surf.inset;
      const lo = Math.max(0, Math.floor((tip - 8 * plow.scale - origin) / pile.pitch));
      const hi = Math.min(pile.n - 1, Math.ceil((tip + 12 * plow.scale - origin) / pile.pitch));
      for (let i = lo; i <= hi; i++) {
        if (pile.h[i] > 0) {
          gathered += pile.h[i];
          pile.h[i] = 0;
        }
      }
      if (gathered) pile.touch();
      plow.waveMass = stepWaveMass(plow.waveMass, gathered, dt);
      if (plow.waveMass > 0.6) {
        plow.sprayAcc += dt * (8 + plow.waveMass * 2.4);
        while (plow.sprayAcc >= 1) {
          plow.sprayAcc -= 1;
          const s = plow.scale;
          this._spark("spray", tip - 2 * s, plow.y - (2 + this._rng() * plowWaveHeight(plow.waveMass)) * s,
            plow.speed * 0.35 - (40 + this._rng() * 120) * s, -(90 + this._rng() * 170) * s, 0.5 + this._rng() * 0.5, "#FFFFFF", (1.4 + this._rng() * 2) * s);
        }
      }
      for (const ball of this.balls) {
        if (ball.dead || ball.held || ball.surfaceId !== surf.id || ball.on) continue;
        if (Math.abs(ball.x - tip) > ball.r + 4 * plow.scale) continue;
        this._shatterStack(ball);
        plow.waveMass = Math.min(32, plow.waveMass + ball.r * 0.35);
      }
      if (surf.kind === "ground") {
        if (plow.x < -40) plow.alive = false;
        continue;
      }
      if (tip <= surf.x + 2) {
        const n = WATERFALL_BURST + Math.min(24, Math.floor(plow.waveMass));
        for (let i = 0; i < n && this.clumps.length < MAX_CLUMPS; i++) {
          this.clumps.push({
            x: surf.x - 2 - this._rng() * 6,
            y: surf.topY - this._rng() * Math.max(3, plowWaveHeight(plow.waveMass) * plow.scale),
            prevY: surf.topY - 30,
            size: 2.4 + this._rng() * 2.4,
            vx: -(30 + this._rng() * 90),
            vy: -(10 + this._rng() * 50),
            ignoreId: surf.id,
            ignoreUntil: this.t + 0.5,
            canSettle: true,
            sourceTopY: surf.topY,
          });
        }
        plow.waveMass = 0;
        this._tipPlow(plow);
      }
    }
    let j = 0;
    for (const plow of this.plows) if (plow.alive) this.plows[j++] = plow;
    this.plows.length = j;
  }

  _shatterStack(ball) {
    const root = this._snowmanRoot(ball);
    const parts = root.snowmanId ? this.balls.filter((b) => b.snowmanId === root.snowmanId) : [ball];
    for (const part of parts) {
      part.dead = true;
      this._poof(part.x, part.y, part.r);
    }
    this.events.push("crunch");
  }

  // ---------- Christmas night: one limited delivery, no new pointer mode ----------

  _nightSite(surf, fraction) {
    const x = surf.x + surf.w * fraction, y = surf.topY;
    if (surf.w < 90 || y < this.workAreaTop + 112 || y > this.screenH ||
        x < Math.max(this.snowBounds.left, surf.x) + 36 ||
        x > Math.min(this.snowBounds.right, surf.x + surf.w) - 36) return null;
    const w = this.workshop;
    if (w?.visible && Math.abs(w.floor - y) < 135 && Math.abs(w.x - x) < 174) return null;
    if (this.trees.some(tree => Math.abs(tree.x - x) < 66 && Math.abs(tree.y - y) < 104) ||
        this.balls.some(b => Math.abs(b.x - x) < 44 + b.r && Math.abs(b.y - y) < 86)) return null;
    const z = this.pileZ(surf);
    for (const px of [x - 31, x, x + 31]) {
      if (this.blocksInteractionAt(px, y - 1) || this.blocksInteractionAt(px, y - 59) ||
          this.isOccluded(px, y - 1, z) || this.isOccluded(px, y - 46, z)) return null;
    }
    const col = clamp(Math.floor((x - surf.x - surf.inset) / surf.pile.pitch), 0, surf.pile.n - 1);
    return { surfaceId: surf.id, fraction, x, y, z, col };
  }

  _startNight() {
    if (this.fullscreenActive) return false;
    this._stopNight();
    const stops = [];
    const trySite = (surf, fraction) => {
      if (stops.length === 3) return false;
      const site = this._nightSite(surf, fraction);
      if (!site || stops.some(s => Math.abs(s.x - site.x) < 96 && Math.abs(s.y - site.y) < 89)) return false;
      stops.push({ ...site, openAt: null, ringAt: null, live: true, sent: false });
      return true;
    };
    // Prefer one parcel per frontmost usable window. Wider ledges can carry
    // a whole village; no window titles, icons or screenshot data are read.
    for (const surf of this._surfs) {
      if (stops.length === 3) break;
      if (surf.kind === "window") trySite(surf, 0.5) || trySite(surf, 0.26) || trySite(surf, 0.74);
    }
    for (const surf of this._surfs) {
      if (stops.length === 3) break;
      if (surf.kind !== "window") continue;
      trySite(surf, 0.15);
      trySite(surf, 0.85);
    }
    for (const surf of [this.dock, this.ground]) {
      if (!surf || stops.length === 3) continue;
      for (const u of [0.5, 0.22, 0.78, 0.35, 0.65, 0.08, 0.92]) trySite(surf, u);
    }
    if (!stops.length) return false;
    stops.sort((a, b) => a.x - b.x);
    for (let i = 0; i < stops.length; i++) stops[i].kind = i;
    this.night = { age: 0, stops, still: this.lightRendering };
    this.festival.resetInterval(this);
    if (this.lightRendering) {
      for (const s of stops) s.openAt = 0;
    } else {
      this._launchFlight("night");
      const f = this.flight;
      f.night = true;
      f.dir = 1;
      f.x = this.snowBounds.left - 180;
      f.duration = 8;
      f.y = this.workAreaTop + Math.min(68, (Math.min(...stops.map(s => s.y)) - this.workAreaTop) * 0.36);
    }
    return true;
  }

  _stopNight() {
    if (!this.night) return;
    for (const b of this.bulbs) b.ringAt = null;
    for (const tree of this.trees) tree.ringAt = null;
    if (this.flight?.night) {
      this.flight = null;
      this.trail.length = 0;
    }
    for (const g of this.gifts) if (g.delivery) g.dead = true;
    compactDead(this.gifts);
    this.night = null;
  }

  _anchorNight() {
    for (const s of this.night.stops) {
      const surf = this.surfaceById(s.surfaceId);
      const site = surf && this._nightSite(surf, s.fraction);
      s.live = !!site;
      if (site) Object.assign(s, site);
    }
  }

  _ringStation(s) {
    const age = this.night.age;
    if (this.lightRendering || (s.ringAt != null && age - s.ringAt < 1.4)) return;
    s.ringAt = age;
    if (this.config.garlandTwinkle > 0) {
      for (const g of this.garlands) {
        if (g.winId != null && g.winId !== s.surfaceId) continue;
        for (const b of g.bulbs) b.ringAt = this.t + Math.abs(b.x - s.x) / 460;
      }
      for (const tree of this.trees) tree.ringAt = this.t + Math.abs(tree.x - s.x) / 460;
    }
    this.events.push("chime");
  }

  _revealStation(s) {
    if (s.openAt != null) return;
    s.openAt = this.night.age;
    this._ringStation(s);
  }

  _stepNight(dt) {
    const n = this.night;
    n.age += dt;
    if (n.age >= 24) return this._stopNight();
    if (this.lightRendering && !n.still) {
      n.still = true;
      if (this.flight?.night) {
        this.flight = null;
        this.trail.length = 0;
      }
      for (const gift of this.gifts) if (gift.delivery) gift.dead = true;
      for (const s of n.stops) {
        s.openAt ??= n.age;
        s.swept = false;
      }
    }
    const f = this.flight;
    for (const s of n.stops) {
      if (!s.live) continue;
      const surf = this.surfaceById(s.surfaceId);
      if (!surf) continue;
      s.y = surf.topY - Math.min(30, surf.pile.h[s.col] * 0.92);
      if (n.still) continue;
      if (!s.sent) {
        const x = f?.night ? f.x - 104 * f.scale : s.x;
        if (f?.night && x < s.x && n.age < 7.4) continue;
        s.sent = true;
        if (!f?.night || this.gifts.length >= MAX_GIFTS) {
          this._revealStation(s);
          continue;
        }
        const gift = this._newGift(x, f.y + f.bob, 0, 0, s.kind);
        gift.delivery = s;
        gift.launchX = x;
        gift.launchY = gift.y;
        gift.descent = clamp((s.y - gift.y) / 228, 0.75, 2.7);
        this.gifts.push(gift);
      }
      if (s.openAt == null) continue;
      const swept = this.plows.some(p => p.surfaceId === s.surfaceId && Math.abs(p.x - s.x) < 46 * p.scale);
      if (this._ledgeRelease?.surf === surf || (swept && !s.swept)) this._ringStation(s);
      s.swept = swept;
    }
  }

  _stepDelivery(gift) {
    const s = gift.delivery;
    if (!s.live || !this.night || this.night.still || this.lightRendering) {
      gift.dead = true;
      s.sent = false;
      return;
    }
    const u = Math.min(1, gift.age / gift.descent);
    const sway = Math.sin(u * Math.PI) * Math.sin(u * 7);
    gift.x = clamp(gift.launchX + (s.x - gift.launchX) * u + sway * 24, this.snowBounds.left + 28, this.snowBounds.right - 28);
    gift.y = gift.launchY + (s.y - gift.launchY) * (u * (2 - u));
    gift.rot = sway * 0.23;
    if (u < 1) return;
    gift.landed = true;
    gift.surfaceId = s.surfaceId;
    if (gift.age >= gift.descent + 1.15) this._openGift(gift);
  }

  // ---------- sleigh, gifts, meteor ----------

  _launchFlight(kind = "manual") {
    // One draw per run, never per frame or per accepted parcel. Glitter and
    // placement cannot change the next flight or consume the snow RNG.
    this.festival.resetInterval(this);
    const seed = (this._flightRng() * 4294967296) >>> 0;
    const random = mulberry32(seed);
    this.santaFlightCount += 1;
    const dir = random() < 0.5 ? 1 : -1;
    const withSanta = !!this.config.santaWithReindeer;
    this.flight = {
      dir,
      age: 0,
      duration: 9,
      x: dir > 0 ? -210 : this.screenW + 210,
      y: Math.max(this.workAreaTop + 52, this.screenH * (0.10 + random() * 0.12)),
      bob: 0,
      pitch: 0,
      withSanta,
      reindeer: withSanta ? 4 : 2,
      scale: withSanta ? 0.76 : 0.62,
      automatic: kind === "auto",
      dropAt: this.snowBounds.left + (this.snowBounds.right - this.snowBounds.left) * (.4 + random() * .2),
      batchSize: !withSanta || kind === "night" ? 0 :
        random() < santaDropChance(this.santaFlightCount) ? 2 + Math.floor(random() * 2) : 1,
      variant: Math.floor(random() * 4),
      random,
      glitter: mulberry32(seed ^ 0x9163ca28),
      sent: 0,
      trailAcc: 0,
    };
    const f = this.flight;
    if (f.batchSize && !this.festival.busy(this)) {
      f.release = planParcel(this, f, GIFT_SIZES[f.variant][1] * .4);
      if (f.release) f.y = f.release.altitude;
    }
    this.events.push("santa");
  }

  _newGift(x, y, vx, vy, variant, random = this._rng) {
    return {
      x,
      y,
      vx,
      vy,
      rot: 0,
      rotVel: random() * 6.8 - 3.4,
      variant,
      age: 0,
      landed: false,
      bounces: 0,
      surfaceId: null,
      lx: 0,
      fade: 0,
      opened: null,
    };
  }

  _stepFlight(dt) {
    if (!this.flight) return;
    const f = this.flight;
    f.age += dt;
    const u = clamp(f.age / f.duration, 0, 1);
    const eased = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
    const span = this.screenW + 420;
    f.x = f.night
      ? this.snowBounds.left - 180 + u * (this.snowBounds.right - this.snowBounds.left + 390)
      : f.dir > 0 ? -210 + eased * span : this.screenW + 210 - eased * span;
    f.bob = Math.sin((f.age * Math.PI * 2) / 1.5) * 5;
    f.pitch = 0.04 * Math.cos((f.age * Math.PI * 2) / 1.5);
    const sleighX = f.x - f.dir * 104 * f.scale;
    const sleighY = f.y + f.bob;
    f.trailAcc += dt;
    while (f.trailAcc >= TRAIL_INTERVAL) {
      f.trailAcc -= TRAIL_INTERVAL;
      for (let k = 0; k < 2; k++) {
        const rand = f.glitter;
        this._spark("trail", sleighX - f.dir * (14 + rand() * 10) * f.scale, sleighY + (rand() * 14 - 4) * f.scale,
          -f.dir * (10 + rand() * 26), 6 + rand() * 20, 0.9 + rand() * 0.5, k ? "#BEE8FF" : "#FFD873", 2 + rand() * 2, rand);
      }
    }
    if (f.batchSize && f.release && f.age >= f.release.at) {
      const count = f.batchSize;
      f.batchSize = 0;
      // Recheck at the actual release, never teleport to a new ledge or
      // retry after a layout change. A slim opening may fit just one box.
      const first = f.release.site;
      if (this.config.santaWithReindeer && !this.festival.busy(this) && canLand(this, first, false)) {
        for (const offset of [0, 48 * f.dir, -48 * f.dir]) {
          if (this.gifts.length >= MAX_GIFTS || f.sent === count) break;
          const site = parcelSite(this, first.x, first.fromY, offset);
          if (!site) continue;
          const time = (30 + Math.sqrt(900 + 2 * GIFT_GRAVITY * (site.base - site.fromY))) / GIFT_GRAVITY;
          const gift = this._newGift(site.fromX, site.fromY, offset / time, -30, f.variant++ % 4, f.random);
          gift.site = site;
          this.gifts.push(gift);
          f.sent++;
        }
      }
    }
    if (f.age >= f.duration) this.flight = null;
  }

  _openGift(gift) {
    if (gift.opened != null) return;
    gift.opened = 0;
    if (gift.delivery) {
      this._revealStation(gift.delivery);
      return;
    }
    for (let i = 0; i < 6; i++) this._spark("heart", gift.x + (this._rng() * 2 - 1) * 8, gift.y - 12, (this._rng() * 2 - 1) * 50, -(60 + this._rng() * 60), 1.1, i % 2 ? "#FF5E7A" : "#FF9AB0", 4);
    for (let i = 0; i < 10; i++) {
      const a = this._rng() * Math.PI * 2;
      this._spark("star", gift.x, gift.y - 12, Math.cos(a) * 110, Math.sin(a) * 110 - 40, 0.8, i % 2 ? "#FFD56A" : "#FFFFFF", 2.8);
    }
    const prize = this._spark("prize", gift.x, gift.y - 16, 0, -70, 1.3, "#FFD56A", 6);
    if (prize) prize.variant = (gift.variant + 1) % 4;
    this.events.push("chime");
  }

  _stepGifts(dt) {
    for (const gift of this.gifts) {
      gift.age = (gift.age || 0) + dt;
      if (gift.opened != null) {
        gift.opened += dt;
        if (gift.opened > 0.9) gift.dead = true;
        continue;
      }
      if (gift.delivery) {
        this._stepDelivery(gift);
        continue;
      }
      if (gift.site && !canLand(this, gift.site, gift.landed)) {
        gift.dead = true;
        continue;
      }
      if (gift.landed) {
        if (gift.surfaceId) {
          const surf = this.surfaceById(gift.surfaceId);
          if (!surf) {
            gift.landed = false;
            gift.surfaceId = null;
            gift.vx = 0;
            gift.vy = 0;
            continue;
          }
          gift.x = surf.x + gift.lx;
          const col = clamp(Math.floor((gift.x - surf.x - surf.inset) / surf.pile.pitch), 0, surf.pile.n - 1);
          gift.y = surf.topY - surf.pile.h[col] * 0.6;
        }
        if (gift.age > 36) gift.fade = (gift.age - 36) / 0.8;
        if ((gift.fade || 0) >= 1) gift.dead = true;
        continue;
      }
      const prevY = gift.y;
      gift.vy += GIFT_GRAVITY * dt;
      if (!gift.site) gift.vx += this.config.windBias * 28 * dt;
      gift.x += gift.vx * dt;
      if (gift.site) {
        const { fromX, x } = gift.site;
        gift.x = clamp(gift.x, Math.min(x, fromX), Math.max(x, fromX));
      }
      gift.y += gift.vy * dt;
      gift.rot += gift.rotVel * dt;
      if (gift.y > this.screenH + 60) {
        gift.dead = true;
        continue;
      }
      // A fanned-out parcel can move over a taller adjacent snow column
      // between frames. Sweep the already-cleared descent, not just the
      // final few pixels, so a rising ridge cannot swallow the present.
      const above = gift.site && gift.vy > 0 ? gift.site.fromY : prevY;
      const hit = this._sweep(gift.x, above, gift.y, true, null, null);
      if (!hit) continue;
      if (gift.site) {
        if (hit.surface.id !== gift.site.id) {
          gift.dead = true;
          continue;
        }
        gift.vx = 0;
      }
      const speed = Math.hypot(gift.vx, gift.vy);
      const bounce = giftImpactBounce(speed);
      if (bounce.bounce && gift.bounces < 1) {
        gift.vy = -Math.abs(gift.vy) * bounce.vyScale;
        gift.vx *= bounce.vxScale;
        gift.rotVel *= -0.6;
        gift.bounces += 1;
        gift.y = hit.y - 0.5;
      } else {
        const surf = hit.surface;
        gift.landed = true;
        gift.vy = 0;
        gift.vx = 0;
        gift.rotVel = 0;
        gift.rot = 0;
        gift.y = hit.y;
        gift.surfaceId = surf.id;
        gift.lx = gift.x - surf.x;
        gift.age = 0;
      }
    }
    compactDead(this.gifts);
    if (this.gifts.length > MAX_GIFTS) this.gifts.length = MAX_GIFTS;
  }

  _stepMeteor(dt) {
    if (!this.meteor) {
      if (this.lightRendering || this.festival.scene || this.flight || this.t < this._nextMeteor) return;
      const dir = this._rng() < 0.5 ? 1 : -1;
      this.meteor = {
        x: this.screenW * (0.15 + this._rng() * 0.7),
        y: this.screenH * (0.04 + this._rng() * 0.14),
        vx: dir * (520 + this._rng() * 200),
        vy: 150 + this._rng() * 70,
        age: 0,
        life: 1.3,
        dustAcc: 0,
      };
      this._nextMeteor = this.t + 20 + this._rng() * 16;
      return;
    }
    const m = this.meteor;
    m.age += dt;
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    m.dustAcc += dt;
    while (m.dustAcc >= 0.03) {
      m.dustAcc -= 0.03;
      this._spark("dust", m.x, m.y, -m.vx * 0.05 + (this._rng() * 2 - 1) * 12, (this._rng() * 2 - 1) * 12, 0.7, this._rng() < 0.5 ? "#FFE3A0" : "#BFEFFF", 1.8);
    }
    if (m.age >= m.life) this.meteor = null;
  }

  // Even if piling snow on the Dock is disabled, a ground snowman must not
  // cover the app icons. Read the latest raw shelf, including fractional DPI.
  _snowmanFloor(surf, x, radius) {
    const dock = this._geometry?.dock;
    if (surf.kind === "ground" && dock?.side === "bottom" &&
        x + radius > dock.x && x - radius < dock.x + dock.w) {
      return Math.min(surf.topY, dock.y);
    }
    return surf.topY;
  }

  // The panel explicitly opens a normal 15-second interaction session.
  // Progress survives a timeout, but only a fresh press can continue a stroke.
  _openWorkshop() {
    if (!this.config.interactiveMode || !this.config.snowballsEnabled || this.fullscreenActive) return false;
    if (this.workshop) return this.workshop.visible;
    this.cancelInteraction();
    this.workshop = {
      stage: 0, progress: 0, powder: 0, roll: 0, u: 45, carry: null, hover: -1,
      x: 0, floor: 0, centers: null, visible: false, last: this.t, assist: -Infinity,
    };
    this._placeWorkshop();
    if (!this.workshop.visible) this.workshop = null;
    return !!this.workshop;
  }

  _placeWorkshop() {
    const w = this.workshop;
    const shelf = this.shelfMask;
    const side = this._geometry?.dock?.side;
    let { left, right } = this.snowBounds;
    if (shelf && side === "left") left = Math.max(left, shelf.x + shelf.w);
    if (shelf && side === "right") right = Math.min(right, shelf.x);
    const x = clamp(this.dock ? this.dock.x + this.dock.w / 2 : (left + right) / 2, left + 140, right - 140);
    let floor = this.screenH;
    if (shelf && side === "bottom" && x + 140 > shelf.x && x - 140 < shelf.x + shelf.w) floor = shelf.y;
    // Native exclusions may survive an auto-hidden shelf or a DPI change.
    for (const rect of this._geometry?.interactionExclusions || []) {
      if (x + 140 > rect.x && x - 140 < rect.x + rect.w && rect.y < floor && rect.y + rect.h > floor - 126) floor = rect.y;
    }
    w.visible = right - left >= 280 && floor - this.workAreaTop >= 130;
    if (!w.visible) {
      w.hover = -1;
      this.cancelInteraction();
      return;
    }
    if (x === w.x && floor === w.floor) return;
    w.x = x;
    w.floor = floor;
    w.centers = snowmanCenters(floor, WORKSHOP_RADII);
    w.parts = WORKSHOP_RADII.map((r, i) => ({ x: x - 91, y: w.centers[i], r }));
    w.hover = -1;
    this.cancelInteraction();
  }

  _workshopHit(x, y) {
    const w = this.workshop;
    if (!w.visible || !this.config.interactiveMode || this.fullscreenActive) return null;
    const dx = x - w.x, dy = w.floor - y;
    if (w.stage === 3) {
      const choice = Math.round((dx - 45) / 56) + 1;
      return choice >= 0 && choice <= 2 && Math.abs(dx - (choice - 1) * 56 - 45) <= 23 &&
        dy >= 16 && dy <= 60 ? { kind: "hat", target: choice } : null;
    }
    if (w.progress === 1) {
      const r = WORKSHOP_RADII[w.stage];
      return Math.hypot(dx - w.u, dy - 18 - r) <= r + 4 ? { kind: "pickup" } : null;
    }
    return dx >= -44 && dx <= 134 && dy >= 10 && dy <= 65 ? { kind: "track" } : null;
  }

  _workshopMove(prev, x, y) {
    const w = this.workshop;
    if (!w.visible || this.fullscreenActive) return;
    if (w.stage === 3) {
      w.hover = this._workshopHit(x, y)?.target ?? -1;
      if (w.hover >= 0) w.last = this.t;
      return;
    }
    const kind = this.press?.hit.kind;
    if (kind === "pickup" && w.carry) {
      w.carry.x = x;
      w.carry.y = y;
      w.last = this.t;
      return;
    }
    if (kind !== "track" || w.progress === 1 || !prev) return;
    const dx = x - w.x, dy = w.floor - y;
    if (dx >= -47 && dx <= 136 && dy > 0 && dy < 66) {
      const u = clamp(dx, -21, 111);
      if (prev.x >= w.x - 47 && prev.x <= w.x + 136 && prev.y > w.floor - 66 && prev.y < w.floor) {
        const u0 = clamp(prev.x - w.x, -21, 111);
        const distance = Math.abs(u - u0);
        if (distance > 0.2) {
          w.roll += (u - u0) / 14;
          // Roll over real snow in this strip. A little starter powder keeps
          // the first craft playable even on a bare desktop or a disabled Dock.
          const surf = this.dock || this.ground;
          let snow = 0;
          if (Math.abs(surf.topY - w.floor) < 1) {
            const pile = surf.pile;
            const first = Math.max(0, Math.floor((w.x + Math.min(u0, u) - surf.x) / pile.pitch));
            const last = Math.min(pile.n - 1, Math.floor((w.x + Math.max(u0, u) - surf.x) / pile.pitch));
            for (let i = first; i <= last; i++) {
              if (pile.occ[i]) continue;
              const start = surf.x + i * pile.pitch;
              const span = Math.min(start + pile.pitch, w.x + Math.max(u, u0)) - Math.max(start, w.x + Math.min(u, u0));
              const take = Math.min(pile.h[i], 1.6 * Math.max(0, span) / pile.pitch);
              pile.h[i] -= take;
              snow += take;
            }
            if (snow > 0) pile.touch();
          }
          w.progress = Math.min(1, w.progress + w.powder + (distance + snow) / WORKSHOP_DISTANCE[w.stage]);
          w.powder = 0;
          w.last = this.t;
          if (w.progress === 1) this.events.push("crunch");
        }
      }
      w.u = u;
    }
  }

  _dropWorkshop(hit, x, y) {
    const w = this.workshop;
    w.carry = null;
    if (hit.kind === "hat" && this._workshopHit(x, y)?.target === hit.target) {
      this._finishWorkshop(hit.target);
      return "hat";
    }
    if (hit.kind !== "pickup" || w.progress !== 1 || !this.onWorkshopTarget(x, y)) return null;
    w.stage++;
    w.last = this.t;
    w.progress = w.powder = 0;
    w.u = 45;
    this.events.push(w.stage === 3 ? "chime" : "crunch");
    return "stack";
  }

  onWorkshopTarget(x, y) {
    const w = this.workshop;
    return Math.hypot(x - (w.x - 91), y - w.centers[w.stage]) <= WORKSHOP_RADII[w.stage] + 12;
  }

  _finishWorkshop(style) {
    const w = this.workshop;
    if (!w.visible) return;
    const x = w.x - 91;
    const surf = this.dock && x >= this.dock.x && x <= this.dock.x + this.dock.w ? this.dock : this.ground;
    // Replaying dresses a new friend, not an unbounded stack of overlapping models.
    this.balls = this.balls.filter(b => b.outfit == null);
    this._stackSnowman(surf, x, WORKSHOP_RADII, style);
    this.workshop = null;
    if (!this.lightRendering) {
      for (let i = 0; i < 12; i++) {
        const side = i % 2 ? 1 : -1;
        const k = Math.floor(i / 2);
        if (style === 0) {
          const a = i * Math.PI / 6;
          this._spark("star", x + Math.cos(a) * 28, w.centers[1] + Math.sin(a) * 30,
            Math.cos(a) * 68, Math.sin(a) * 52 - 40, 0.85, "#FFD374", 3 + (i % 3));
        } else if (style === 1) {
          this._spark(k % 3 ? "dust" : "heart", x + side * (18 + 3 * k), w.centers[2] + 5 * k,
            side * (52 + k * 5), -102 + k * 14, 0.96, "#FFE6A0", 5);
        } else {
          this._spark(k % 3 === 0 ? "ice" : "leaf", x + side * (16 + k * 2), w.centers[1] + 3 * k,
            side * (32 + k * 11), -58 - k * 14, 1.08, "#BEE8FF", 4.5);
        }
      }
    }
  }

  _buildSnowman() {
    const recipe = snowmanRecipe(this._rng);
    // Use the physical bottom shelf for either size so snowmen follow
    // Dock magnification and taskbar moves like any other resting stack.
    let surf = this.dock || this.ground;
    if (!surf) return;
    const rb = recipe.radii[0];
    const { left, right } = this.snowBounds;
    const iconSpace = left > 0 || right < this.screenW;
    if (iconSpace && Math.min(right, surf.x + surf.w) - Math.max(left, surf.x) < rb * 2 + 20) {
      surf = this.ground;
      if (!surf) return;
    }
    const taken = [
      ...this.balls.filter((b) => b.surfaceId === surf.id && !b.on).map((b) => b.x),
      ...this.trees.filter((t) => t.surfaceId === surf.id).map((t) => t.x),
    ];
    const selectedX = pickOpenColumn(surf, rb + 10, taken, this._rng);
    const x = iconSpace
      ? clamp(selectedX, Math.max(left, surf.x) + rb + 8, Math.min(right, surf.x + surf.w) - rb - 8)
      : selectedX;
    this._stackSnowman(surf, x, recipe.radii);
  }

  _stackSnowman(surf, x, radii, outfit = null) {
    const floor = this._snowmanFloor(surf, x, radii[0]);
    const parts = [];
    for (const r of radii) {
      const below = parts[parts.length - 1];
      const ball = {
        x,
        y: below ? stackedY(below, { r }) : floor - r,
        r,
        rot: this._rng() * Math.PI * 2,
        vx: 0,
        vy: 0,
        resting: true,
        surfaceId: surf.id,
        surfaceKind: surf.kind,
        on: below || null,
        pop: outfit == null ? -0.12 * parts.length : 1,
        outfit,
      };
      parts.push(ball);
      this.balls.push(ball);
    }
    const man = makeSnowman(parts);
    for (const part of parts) part.snowmanId = man.id;
    this.events.push("chime");
  }

  _clearAll() {
    this._stopNight();
    this.cancelInteraction();
    this.workshop = null;
    for (const surf of this._surfs) surf.pile.clear();
    this.clumps = [];
    this.balls = [];
    this.gifts = [];
    this.glints = [];
    this.sprays = [];
    this.sparks = [];
  }

  _desktopBurst() {
    // Cap only new weather at admission, never truncate an existing fall.
    // Leave 38 (battery: 17) of 900 slots for two edges and a minimize.
    const budget = this.effectiveSaveBattery ? BATTERY_LEDGE_BUDGET : LEDGE_BUDGET;
    const reserve = this.windows.length && !this.reducedMotion ? 2 * budget.edge + budget.fall : 0;
    const count = this.lightRendering ? 110 : 220;
    for (let i = 0; i < count && this.clumps.length < MAX_CLUMPS - reserve; i++) {
      this.clumps.push({
        x: this.snowBounds.left + this._rng() * (this.snowBounds.right - this.snowBounds.left),
        y: -10 - this._rng() * 120,
        prevY: -10,
        size: 2.5 + this._rng() * 2.5,
        vx: this._rng() * 80 - 40,
        vy: 40 + this._rng() * 80,
        ignoreId: null,
        ignoreUntil: 0,
        canSettle: true,
        sourceTopY: -10,
      });
    }
  }
}
