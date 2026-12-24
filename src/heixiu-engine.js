// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 全屏桌面小黑球（嘿咻）陪伴物理与 AI 引擎。
 * 零 DOM、零 Canvas、零 Tauri，可在 Node 中 100% 单元测试。
 *
 * 完整支持：
 * - 3～12 只陪伴数量可调（默认 6 只），常驻 / 闲时 / 手动三种陪伴模式
 * - 适配 VibePaw 全部 8 款内置角色配色与耳朵/头饰主题（也支持锁定经典小黑球外观）
 * - 沿 Dock / 任务栏上沿与桌面窗口顶边自由蹦跶、跟随慢速鼠标、40s 犯困睡觉、陪睡围圈
 * - 单点蹦跳叫「嘿~咻~」、连戳 5 次气鼓鼓、绕圈转晕、悬停搓揉开心蹦
 * - 左键拎起满屏甩飞弹墙撞翻同伴（保龄球）、轻放头顶叠罗汉（最高 12 层）、
 *   贴身按住 0.45s 薄荷绿环合体（最高 12 阶）+ 双击扇形炸散
 * - Shift+左键 / 右键四键圆弧「弹弓」蓄力发射、打喷嚏吹飞同伴、一键排保龄球/搭高塔/合体
 */

export const HEIXIU_MIN_COUNT = 3;
export const HEIXIU_MAX_COUNT = 12;
export const HEIXIU_DEFAULT_COUNT = 6;
export const HEIXIU_MODES = Object.freeze(["always", "idle", "manual"]);
export const HEIXIU_STYLES = Object.freeze(["heixiu", "auto"]);
export const MAX_MERGE_TIER = 12;
export const MAX_STACK_HEIGHT = 12;

export const GRAVITY = 1380;
export const WALL_RESTITUTION = 0.72;
export const FLOOR_RESTITUTION = 0.48;
export const SLING_CANCEL_PX = 14;
export const MERGE_HOLD_SEC = 0.45;
export const SLEEP_IDLE_SEC = 180;
export const DROWSY_IDLE_SEC = 150;
export const BASE_RADIUS = 23;

export const BUDDY_THEMES = Object.freeze({
  xiaohei2d: Object.freeze({
    id: "xiaohei2d",
    species: "heixiu",
    label: "小黑球",
    body: "#17140f",
    bodyLight: "#2e2820",
    outline: "#3a2414",
    eye: "#ffffdd",
    pupil: "#17140f",
    earStyle: "cat",
    earInner: null,
    accent: "#a2dc9b",
    mouth: "#3d9099",
  }),
  cat: Object.freeze({
    id: "cat",
    species: "heixiu",
    label: "小黑球",
    body: "#0c0b0e",
    bodyLight: "#26232c",
    outline: "#3d2518",
    eye: "#fbf5cc",
    pupil: "#08070a",
    earStyle: "cat",
    earInner: null,
    accent: "#6ec1ff",
    mouth: "#7ea8c4",
  }),
  capybara: Object.freeze({
    id: "capybara",
    species: "orange_monster",
    label: "橘子怪",
    body: "#ff8f1c",
    bodyLight: "#ffd059",
    bodyShade: "#e06506",
    outline: "#5c3110",
    eye: "#fffdf4",
    pupil: "#2a1608",
    blush: "rgba(255, 92, 54, 0.36)",
    earStyle: "none",
    earInner: null,
    leaf: "#4aa844",
    leafLight: "#7cd964",
    accent: "#ff9b26",
    mouth: "#d95032",
    topProp: "citrus_leaf",
  }),
  naiwa: Object.freeze({
    id: "naiwa",
    species: "naidou",
    label: "奶豆",
    body: "#f7e272",
    bodyLight: "#fff9be",
    bodyShade: "#e0b83e",
    outline: "#7a5a18",
    eye: "#221a0f",
    pupil: "#221a0f",
    blush: "rgba(246, 154, 110, 0.34)",
    earStyle: "none",
    earInner: null,
    accent: "#f7cf4c",
    mouth: "#7a5a18",
    topProp: "none",
  }),
  dimo: Object.freeze({
    id: "dimo",
    species: "star_sprite",
    label: "星光小灵",
    body: "#cfe7ff",
    bodyLight: "#f4faff",
    bodyShade: "#94c3fa",
    outline: "#255799",
    eye: "#ffffff",
    pupil: "#16386e",
    blush: "rgba(126, 184, 255, 0.38)",
    earStyle: "star",
    earInner: "#5c9ff5",
    accent: "#fecc33",
    mouth: "#4888d4",
    topProp: "star_halo",
  }),
  usagi: Object.freeze({
    id: "usagi",
    species: "bunny_mochi",
    label: "奶油兔团",
    body: "#fce8b6",
    bodyLight: "#fff8de",
    bodyShade: "#e8c47a",
    outline: "#5a3924",
    eye: "#ffffff",
    pupil: "#2b1c12",
    blush: "rgba(244, 140, 132, 0.38)",
    earStyle: "bunny",
    earInner: "#f59ca0",
    accent: "#f2988f",
    mouth: "#e8857d",
  }),
  hellokitty: Object.freeze({
    id: "hellokitty",
    species: "kitty_mochi",
    label: "蝴蝶结喵团",
    body: "#fffdfb",
    bodyLight: "#ffffff",
    bodyShade: "#f7e6ec",
    outline: "#3a252d",
    eye: "#1e161a",
    pupil: "#1e161a",
    blush: "rgba(255, 148, 178, 0.34)",
    earStyle: "cat",
    earInner: "#ffd6e4",
    accent: "#f23b5b",
    mouth: "#f4b942",
    topProp: "bow",
  }),
  rilakkuma: Object.freeze({
    id: "rilakkuma",
    species: "honey_bear",
    label: "蜂蜜熊团",
    body: "#cb8736",
    bodyLight: "#e5a958",
    bodyShade: "#a8661d",
    outline: "#56341c",
    eye: "#2a190e",
    pupil: "#2a190e",
    blush: "rgba(244, 134, 96, 0.32)",
    earStyle: "round",
    earInner: "#ffe176",
    accent: "#ffd829",
    mouth: "#fff8e8",
    topProp: "honey_drop",
  }),
});

export const DEFAULT_COMPANION_CONFIG = Object.freeze({
  enabled: true,
  count: HEIXIU_DEFAULT_COUNT,
  mode: "always", // always | idle | manual
  style: "auto", // heixiu | auto
  sleepCircle: true,
  windowPerch: true,
});

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function clampCompanionConfig(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const count = Number.isFinite(Number(src.count))
    ? clamp(Math.round(Number(src.count)), HEIXIU_MIN_COUNT, HEIXIU_MAX_COUNT)
    : DEFAULT_COMPANION_CONFIG.count;
  return {
    enabled: typeof src.enabled === "boolean" ? src.enabled : DEFAULT_COMPANION_CONFIG.enabled,
    count,
    mode: HEIXIU_MODES.includes(src.mode) ? src.mode : DEFAULT_COMPANION_CONFIG.mode,
    style: HEIXIU_STYLES.includes(src.style) ? src.style : DEFAULT_COMPANION_CONFIG.style,
    sleepCircle: typeof src.sleepCircle === "boolean" ? src.sleepCircle : DEFAULT_COMPANION_CONFIG.sleepCircle,
    windowPerch: typeof src.windowPerch === "boolean" ? src.windowPerch : DEFAULT_COMPANION_CONFIG.windowPerch,
  };
}

export function radiusForTier(tier = 1) {
  const t = clamp(Math.round(tier), 1, MAX_MERGE_TIER);
  return Math.round(BASE_RADIUS * (1 + (t - 1) * 0.165));
}

export function resolveBuddyTheme(skinId = "xiaohei2d", style = "heixiu") {
  if (style === "heixiu") return BUDDY_THEMES.xiaohei2d;
  const key = String(skinId || "xiaohei2d").trim().toLowerCase();
  return BUDDY_THEMES[key] || BUDDY_THEMES.xiaohei2d;
}

export class HeixiuEngine {
  constructor(opts = {}) {
    this.width = opts.width || 1440;
    this.height = opts.height || 900;
    this.dock = opts.dock || null; // { x, y, w, h, side }
    this.windows = Array.isArray(opts.windows) ? opts.windows : [];
    this.config = clampCompanionConfig(opts.config);
    this.skinId = opts.skinId || "xiaohei2d";
    this.petAnchor = opts.petAnchor || null; // { x, y, sleeping }
    this.rand = typeof opts.rand === "function" ? opts.rand : () => Math.random();
    this.onEvent = typeof opts.onEvent === "function" ? opts.onEvent : () => {};

    this.time = 0;
    this.nextId = 1;
    this.buddies = [];
    this.particles = [];
    this.pointer = { x: -9999, y: -9999, active: false, lastX: -9999, lastY: -9999, movedAt: -10, speed: 0 };
    this.drag = null; // { id, offsetX, offsetY, lastX, lastY, vx, vy, mergeTargetId, mergeHoldSec }
    this.sling = null; // { id, anchorX, anchorY, curX, curY }
    this.radialMenu = null; // { id, x, y, sub: null | "tricks" | "squad" }
    this.lastClick = { id: null, at: -10 };
    this.recalledUntil = -10;
    this.lastTypingAt = -10;
    this.lastUserActivityAt = 0;
    this.fullscreenPaused = false;
    this.trickCursor = 0;
  }

  get floorY() {
    if (this.dock && this.dock.side === "bottom" && Number.isFinite(this.dock.y) && this.dock.y > 120) {
      return this.dock.y;
    }
    return this.height - 6;
  }

  totalUnits() {
    return this.buddies.reduce((sum, b) => sum + (b.tier || 1), 0);
  }

  setViewport(width, height, dock = null, windows = []) {
    if (Number.isFinite(width) && width > 100) this.width = width;
    if (Number.isFinite(height) && height > 100) this.height = height;
    this.dock = dock && typeof dock === "object" ? dock : null;
    this.windows = Array.isArray(windows)
      ? windows.filter((w) => w && Number.isFinite(w.x) && Number.isFinite(w.y) && w.w >= 140 && w.y >= 48 && w.y < this.floorY - 40)
      : [];
    // Keep existing buddies inside bounds after resize
    for (const b of this.buddies) {
      const r = radiusForTier(b.tier);
      b.x = clamp(b.x, r + 6, Math.max(r + 6, this.width - r - 6));
      if (b.y > this.floorY - r) b.y = this.floorY - r;
    }
  }

  setConfig(patch = {}) {
    this.config = clampCompanionConfig({ ...this.config, ...patch });
    this.syncSquadTarget();
    return this.config;
  }

  setSkin(skinId) {
    if (typeof skinId === "string" && skinId.trim()) {
      this.skinId = skinId.trim();
    }
  }

  setPetAnchor(anchor) {
    if (!anchor || typeof anchor !== "object") {
      this.petAnchor = null;
      return;
    }
    const hasBox = Number.isFinite(anchor.w) && anchor.w > 10;
    const centerX = hasBox
      ? anchor.x + anchor.w * 0.5
      : (Number.isFinite(anchor.x) ? anchor.x : this.width * 0.8);
    const footY = Number.isFinite(anchor.h) && anchor.h > 10
      ? anchor.y + anchor.h
      : (Number.isFinite(anchor.y) ? anchor.y : this.floorY);
    const bodyHalfW = hasBox ? clamp(anchor.w * 0.36, 68, 165) : 68;
    const sleeping = typeof anchor.sleeping === "boolean"
      ? anchor.sleeping
      : !!this.petAnchor?.sleeping;
    this.petAnchor = {
      x: centerX,
      y: footY,
      w: hasBox ? anchor.w : bodyHalfW * 2,
      bodyHalfW,
      sleeping,
    };
  }

  setPetSleeping(sleeping) {
    const next = !!sleeping;
    if (!this.petAnchor) {
      this.petAnchor = { x: this.width * 0.82, y: this.floorY, w: 180, bodyHalfW: 68, sleeping: next };
    } else {
      this.petAnchor.sleeping = next;
    }
    if (!next) {
      for (const b of this.buddies) {
        if (b.state === "sleep") {
          b.state = "idle";
          b.idleSince = this.time;
        }
      }
    }
  }

  /**
   * 为一组球按当前水平顺序计算互不重叠的侧边排阵目标 X（严格避开主宠躯干与屏边挤压）。
   * 返回 Map<buddyId, targetX>，确保任意两只球不交叉换位、不争抢同一坐标。
   */
  computeNonOverlappingFlankSlots(buddies) {
    const out = new Map();
    if (!buddies || !buddies.length) return out;
    const sorted = buddies.slice().sort((a, b) => a.x - b.x || a.id - b.id);
    const n = sorted.length;
    const radii = sorted.map((b) => radiusForTier(b.tier));
    const maxR = Math.max(...radii, BASE_RADIUS);
    const minEdge = maxR + 14;
    const maxEdge = Math.max(minEdge + 40, this.width - maxR - 14);

    // 若无主宠锚点，直接居中整齐铺开
    if (!this.petAnchor) {
      const gap = 18;
      const totalSpan = radii.reduce((s, r) => s + r * 2, 0) + gap * Math.max(0, n - 1);
      const startX = clamp((this.width - totalSpan) * 0.5, minEdge, Math.max(minEdge, maxEdge - totalSpan));
      let cur = startX;
      for (let i = 0; i < n; i++) {
        out.set(sorted[i].id, clamp(cur + radii[i], minEdge, maxEdge));
        cur += radii[i] * 2 + gap;
      }
      return out;
    }

    const a = this.petAnchor;
    const catClear = (a.bodyHalfW || 64) + maxR + 18;
    const leftZoneMax = a.x - catClear;
    const rightZoneMin = a.x + catClear;
    const leftAvail = Math.max(0, leftZoneMax - minEdge);
    const rightAvail = Math.max(0, maxEdge - rightZoneMin);
    const gap = 16;

    const packIntoSpan = (items, spanLo, spanHi, alignRight) => {
      if (!items.length) return [];
      const rs = items.map((b) => radiusForTier(b.tier));
      const baseNeed = rs.reduce((s, r) => s + r * 2, 0);
      const avail = Math.max(0, spanHi - spanLo);
      const effGap = items.length > 1
        ? clamp((avail - baseNeed) / (items.length - 1), 6, gap)
        : 0;
      const spanNeed = baseNeed + effGap * Math.max(0, items.length - 1);
      let cursor = alignRight
        ? Math.max(spanLo, spanHi - spanNeed)
        : Math.min(spanLo, Math.max(spanLo, spanHi - spanNeed));
      const xs = [];
      for (let i = 0; i < items.length; i++) {
        const cx = clamp(cursor + rs[i], spanLo, spanHi);
        xs.push(cx);
        cursor += rs[i] * 2 + effGap;
      }
      // 二次保证严格单调递增不重叠
      for (let i = 1; i < xs.length; i++) {
        const minStep = rs[i - 1] + rs[i] + 4;
        if (xs[i] < xs[i - 1] + minStep) xs[i] = Math.min(spanHi, xs[i - 1] + minStep);
      }
      for (let i = xs.length - 2; i >= 0; i--) {
        const minStep = rs[i] + rs[i + 1] + 4;
        if (xs[i] > xs[i + 1] - minStep) xs[i] = Math.max(spanLo, xs[i + 1] - minStep);
      }
      return xs;
    };

    const singleNeed = maxR * 2 + 12;
    let leftCount = 0;
    if (rightAvail < singleNeed) {
      leftCount = n;
    } else if (leftAvail < singleNeed) {
      leftCount = 0;
    } else {
      const capL = Math.max(1, Math.floor((leftAvail + gap) / (maxR * 2 + gap)));
      const capR = Math.max(1, Math.floor((rightAvail + gap) / (maxR * 2 + gap)));
      // 尽量按当前左右归属就近分配，减少跨越主宠的距离
      const naturallyLeft = sorted.filter((b) => b.x <= a.x).length;
      leftCount = clamp(naturallyLeft, Math.max(0, n - capR), Math.min(n, capL));
    }

    const leftItems = sorted.slice(0, leftCount);
    const rightItems = sorted.slice(leftCount);
    const leftXs = packIntoSpan(leftItems, minEdge, Math.max(minEdge, leftZoneMax), true);
    const rightXs = packIntoSpan(rightItems, Math.min(maxEdge, rightZoneMin), maxEdge, false);

    leftItems.forEach((b, i) => out.set(b.id, leftXs[i]));
    rightItems.forEach((b, i) => out.set(b.id, rightXs[i]));
    return out;
  }

  /** 为第 idx 只球计算避开主宠躯干的侧边停靠位置（靠屏边时自动全部排到宽敞一侧，绝不钻进猫肚子底下）。 */
  computeFlankSlotX(slotIdx, r) {
    const a = this.petAnchor;
    if (!a) return clamp(this.width * (0.25 + (slotIdx % 6) * 0.1), r + 16, this.width - r - 16);
    const minClear = (a.bodyHalfW || 64) + r + 18;
    const step = r * 2 + 16;
    const leftAvail = Math.max(0, a.x - minClear - (r + 14));
    const rightAvail = Math.max(0, (this.width - r - 14) - (a.x + minClear));
    const preferLeft = leftAvail >= rightAvail;
    const wantSide = rightAvail < step && leftAvail >= step
      ? -1
      : leftAvail < step && rightAvail >= step
        ? 1
        : (slotIdx % 2 === 0 ? (preferLeft ? -1 : 1) : (preferLeft ? 1 : -1));
    const rank = (rightAvail < step || leftAvail < step) ? slotIdx : Math.floor(slotIdx / 2);
    const rawX = a.x + wantSide * (minClear + rank * step);
    if (wantSide > 0 && rawX > this.width - r - 14 && leftAvail >= step) {
      return clamp(a.x - (minClear + slotIdx * step), r + 14, this.width - r - 14);
    }
    if (wantSide < 0 && rawX < r + 14 && rightAvail >= step) {
      return clamp(a.x + (minClear + slotIdx * step), r + 14, this.width - r - 14);
    }
    return clamp(rawX, r + 14, this.width - r - 14);
  }

  noteTyping() {
    this.lastTypingAt = this.time;
    this.lastUserActivityAt = this.time;
    const petAsleep = !!this.petAnchor?.sleeping;
    for (const b of this.buddies) {
      b.idleSince = this.time;
      if (!petAsleep && (b.state === "sleep" || b.state === "drowsy")) {
        b.state = "idle";
      }
      if (b.grounded && b.state !== "sleep" && b.state !== "dizzy" && !b.stackedOnId) {
        if (this.rand() < 0.35) {
          b.vy = -(160 + this.rand() * 90);
          b.grounded = false;
          b.cheerUntil = this.time + 0.7;
        }
      }
    }
  }

  spawnBuddy(opts = {}) {
    if (this.totalUnits() >= HEIXIU_MAX_COUNT && !opts.bypassCap) return null;
    const tier = clamp(Math.round(opts.tier || 1), 1, MAX_MERGE_TIER);
    const r = radiusForTier(tier);
    const homeX = Number.isFinite(opts.x)
      ? clamp(opts.x, r + 12, this.width - r - 12)
      : clamp(this.width * (0.22 + this.rand() * 0.62), r + 24, this.width - r - 24);
    const y = Number.isFinite(opts.y) ? opts.y : this.floorY - r - (opts.drop ? 70 + this.rand() * 40 : 0);
    const b = {
      id: this.nextId++,
      tier,
      x: homeX,
      y,
      homeX,
      vx: Number.isFinite(opts.vx) ? opts.vx : (this.rand() - 0.5) * 120,
      vy: Number.isFinite(opts.vy) ? opts.vy : (opts.drop ? -140 : 0),
      rot: 0,
      vr: 0,
      facing: this.rand() < 0.5 ? -1 : 1,
      grounded: !opts.drop,
      perchWinId: null,
      stackedOnId: null,
      stackOffsetX: 0,
      state: "idle", // idle | hop | sleep | drowsy | dizzy | grumpy | call | rub | dragged | sling
      stateUntil: 0,
      nextWanderAt: this.time + 1.8 + this.rand() * 4.5,
      idleSince: this.time - this.rand() * 8,
      lastPokeAt: -10,
      pokeCount: 0,
      nearCoolUntil: -10,
      rubDist: 0,
      rubUntil: -10,
      cheerUntil: -10,
      glareUntil: -10,
      callUntil: -10,
      blinkTimer: 1.5 + this.rand() * 3.5,
      blinkPhase: 0,
      squishX: 1,
      squishY: 1,
      gazeX: 0,
      gazeY: 0,
      circleAngleAcc: 0,
      circleLastAngle: null,
      sweat: false,
      thrownUntil: -10,
      sneezeAt: this.time + 26 + this.rand() * 34,
    };
    this.buddies.push(b);
    this.emit("spawn", { id: b.id, tier: b.tier });
    return b;
  }

  syncSquadTarget() {
    if (!this.config.enabled) return;
    if (this.config.mode === "manual") return;
    if (this.time < this.recalledUntil) return;
    const want = this.config.mode === "always" ? this.config.count : (this.time - this.pointer.movedAt > 15 ? this.config.count : 0);
    // Top up in small batches up to configured count
    const current = this.totalUnits();
    if (current < want) {
      const toAdd = want - current;
      const spreadMin = Math.max(80, this.width * 0.14);
      const spreadMax = Math.max(spreadMin + 120, this.width * 0.86);
      for (let i = 0; i < toAdd; i++) {
        const frac = (i + 0.5) / Math.max(1, toAdd);
        const x = this.petAnchor
          ? clamp(this.computeFlankSlotX(current + i, BASE_RADIUS) + (this.rand() - 0.5) * 18, 42, this.width - 42)
          : spreadMin + frac * (spreadMax - spreadMin) + (this.rand() - 0.5) * 44;
        this.spawnBuddy({ x, drop: true });
      }
    } else if (current > want && this.config.mode === "always") {
      // Trim excess unperched tier-1 buddies
      let excess = current - want;
      for (let i = this.buddies.length - 1; i >= 0 && excess > 0; i--) {
        const b = this.buddies[i];
        if (b.tier <= excess && !b.perchWinId) {
          this.removeBuddy(b.id);
          excess -= b.tier;
        }
      }
    }
  }

  dispatchOne(originX = null, originY = null) {
    if (this.totalUnits() >= HEIXIU_MAX_COUNT) {
      // 12 只全满时先召回再派出
      this.recallAll(false);
    }
    const nextUnits = this.totalUnits() + 1;
    if (this.config.mode === "always" && nextUnits > this.config.count) {
      this.config.count = clamp(nextUnits, HEIXIU_MIN_COUNT, HEIXIU_MAX_COUNT);
    }
    this.recalledUntil = -10;
    const sx = Number.isFinite(originX) ? originX : (this.petAnchor?.x ?? this.width * 0.72);
    const sy = Number.isFinite(originY) ? originY : (this.floorY - 54);
    const dir = sx > this.width * 0.65 ? -1 : 1;
    const created = this.spawnBuddy({
      x: sx + dir * 24,
      y: sy,
      vx: dir * (220 + this.rand() * 140),
      vy: -(340 + this.rand() * 120),
      drop: true,
    });
    if (created) {
      created.callUntil = this.time + 0.55;
      this.spawnSparkles(created.x, created.y - 10, 7, "#a2dc9b");
    }
    return created;
  }

  recallOne(id) {
    const idx = this.buddies.findIndex((b) => b.id === id);
    if (idx < 0) return false;
    const target = this.buddies[idx];
    this.clearStackChildren(id);
    this.buddies.splice(idx, 1);
    if (this.drag?.id === id) this.drag = null;
    if (this.sling?.id === id) this.sling = null;
    if (this.radialMenu?.id === id) this.radialMenu = null;
    const remaining = this.totalUnits();
    if (this.config.mode === "always") {
      if (remaining >= HEIXIU_MIN_COUNT) {
        this.config.count = clamp(remaining, HEIXIU_MIN_COUNT, HEIXIU_MAX_COUNT);
      } else {
        this.recalledUntil = this.time + 22;
      }
    }
    if (target) this.spawnSparkles(target.x, target.y, 6, "#b7e6b5");
    this.emit("recall", { id });
    return true;
  }

  recallAll(withCooldown = true) {
    this.buddies.length = 0;
    this.drag = null;
    this.sling = null;
    this.radialMenu = null;
    if (withCooldown) this.recalledUntil = this.time + 30;
    this.emit("recall-all", {});
  }

  removeBuddy(id) {
    this.clearStackChildren(id);
    const idx = this.buddies.findIndex((b) => b.id === id);
    if (idx >= 0) this.buddies.splice(idx, 1);
  }

  clearStackChildren(parentId) {
    for (const child of this.buddies) {
      if (child.stackedOnId === parentId) {
        child.stackedOnId = null;
        child.grounded = false;
        child.vy = Math.min(child.vy, -30);
      }
    }
  }

  stackDepthOf(buddy) {
    let depth = 1;
    let cur = buddy;
    const seen = new Set([cur.id]);
    while (cur && cur.stackedOnId) {
      const parent = this.buddies.find((x) => x.id === cur.stackedOnId);
      if (!parent || seen.has(parent.id)) break;
      seen.add(parent.id);
      depth += 1;
      cur = parent;
    }
    return depth;
  }

  findBuddyAt(x, y, extraPad = 6) {
    for (let i = this.buddies.length - 1; i >= 0; i--) {
      const b = this.buddies[i];
      const r = radiusForTier(b.tier) + extraPad;
      if (Math.hypot(x - b.x, y - b.y) <= r) return b;
    }
    return null;
  }

  hitAny(x, y) {
    if (this.drag || this.sling) return true;
    if (this.radialMenu) {
      if (this.hitRadialButton(x, y)) return true;
      if (Math.hypot(x - this.radialMenu.x, y - this.radialMenu.y) <= 185) return true;
    }
    return !!this.findBuddyAt(x, y, 8);
  }

  // —— 指针与玩法交互 ——

  pointerMove(x, y) {
    const prevX = this.pointer.active ? this.pointer.x : x;
    const prevY = this.pointer.active ? this.pointer.y : y;
    const prevAt = this.pointer.movedAt;
    const dx = x - prevX;
    const dy = y - prevY;
    const dist = Math.hypot(dx, dy);
    const dtPtr = Math.max(0.016, Math.min(0.5, this.time - prevAt));
    const instSpeed = dist > 0.2 ? dist / dtPtr : 0;
    const speed = dist > 0.2 ? this.pointer.speed * 0.45 + instSpeed * 0.55 : 0;
    this.pointer = {
      x,
      y,
      active: true,
      lastX: prevX,
      lastY: prevY,
      movedAt: dist > 1.2 ? this.time : prevAt,
      speed,
    };
    if (dist > 4) {
      this.lastUserActivityAt = this.time;
      if (!this.petAnchor?.sleeping) {
        for (const b of this.buddies) {
          if (b.state !== "sleep" || dist > 14) {
            b.idleSince = this.time;
            if (b.state === "sleep" || b.state === "drowsy") b.state = "idle";
          }
        }
      }
    }

    if (this.sling) {
      this.sling.curX = x;
      this.sling.curY = y;
      return;
    }

    if (this.drag) {
      const b = this.buddies.find((item) => item.id === this.drag.id);
      if (!b) {
        this.drag = null;
        return;
      }
      const r = radiusForTier(b.tier);
      const nx = clamp(x + this.drag.offsetX, r, this.width - r);
      const ny = clamp(y + this.drag.offsetY, r, this.floorY - r);
      this.drag.vx = (nx - b.x) * 42;
      this.drag.vy = (ny - b.y) * 42;
      b.x = nx;
      b.y = ny;
      b.vx = 0;
      b.vy = 0;
      b.rot = clamp(this.drag.vx * 0.0007, -0.45, 0.45);
      b.idleSince = this.time;

      // 检测贴身合体（按住贴住另一只球 0.45s）
      let closest = null;
      let closestDist = Infinity;
      for (const other of this.buddies) {
        if (other.id === b.id) continue;
        if (b.tier + other.tier > MAX_MERGE_TIER) continue;
        const d = Math.hypot(other.x - b.x, other.y - b.y);
        const touch = radiusForTier(b.tier) + radiusForTier(other.tier) + 6;
        if (d < touch && d < closestDist) {
          // 放在正上方头顶视为叠罗汉而非合体
          const isOnTop = b.y < other.y - radiusForTier(other.tier) * 0.55 && Math.abs(b.x - other.x) < radiusForTier(other.tier) * 0.72;
          if (!isOnTop) {
            closest = other;
            closestDist = d;
          }
        }
      }
      if (closest) {
        if (this.drag.mergeTargetId !== closest.id) {
          this.drag.mergeTargetId = closest.id;
          this.drag.mergeHoldSec = 0;
        } else if (dist > 2 && dist < 35) {
          // 轻揉加快合体速度！
          this.drag.mergeHoldSec += 0.03;
        }
      } else {
        this.drag.mergeTargetId = null;
        this.drag.mergeHoldSec = 0;
      }
      return;
    }

    // 非按键悬停互动：靠近小蹦 / 搓揉闭眼晃 / 绕两圈转晕
    for (const b of this.buddies) {
      if (b.state === "dizzy") continue;
      const r = radiusForTier(b.tier);
      const d = Math.hypot(x - b.x, y - b.y);
      if (b.state === "sleep") {
        // 睡着时鼠标蹭只轻微歪一下，不叫醒
        if (d < r + 6 && dist > 2) b.rot = clamp((x - b.x) * 0.008, -0.2, 0.2);
        continue;
      }
      if (d <= r + 4 && dist > 1.8 && dist < 80) {
        b.rubDist += dist;
        b.rubUntil = this.time + 0.26;
        b.idleSince = this.time;
        if (b.rubDist > 240) {
          b.rubDist = 0;
          b.vy = -270;
          b.grounded = false;
          b.callUntil = this.time + 0.55;
          this.emit("call", { id: b.id, kind: "happy" });
          this.spawnSparkles(b.x, b.y - r, 4, "#a2dc9b");
        }
      } else if (d > r + 8 && d < r + 76) {
        // 绕圈转晕检测
        const ang = Math.atan2(y - b.y, x - b.x);
        if (b.circleLastAngle !== null) {
          let delta = ang - b.circleLastAngle;
          while (delta > Math.PI) delta -= Math.PI * 2;
          while (delta < -Math.PI) delta += Math.PI * 2;
          if (Math.abs(delta) < 1.1) b.circleAngleAcc += delta;
          if (Math.abs(b.circleAngleAcc) >= Math.PI * 3.8) {
            b.circleAngleAcc = 0;
            b.state = "dizzy";
            b.stateUntil = this.time + 4.2;
            b.idleSince = this.time;
            this.emit("dizzy", { id: b.id });
          }
        }
        b.circleLastAngle = ang;
        // 靠近时原地小蹦（5 秒冷却）
        if (b.grounded && this.time > b.nearCoolUntil && dist > 4) {
          b.nearCoolUntil = this.time + 5;
          b.vy = -190;
          b.grounded = false;
          b.idleSince = this.time;
        }
      } else {
        b.circleAngleAcc *= 0.85;
        b.circleLastAngle = null;
      }
    }
  }

  pointerDown(x, y, { button = 0, shiftKey = false } = {}) {
    this.pointer.x = x;
    this.pointer.y = y;
    this.pointer.active = true;

    // 如果处于弹弓模式且右键按下 -> 取消弹弓
    if (this.sling && button === 2) {
      this.sling = null;
      return { action: "sling-cancel" };
    }

    // 点中已展开的四键圆弧菜单项
    if (this.radialMenu && button === 0) {
      const picked = this.hitRadialButton(x, y);
      if (picked) {
        return this.executeRadialAction(picked);
      }
      this.radialMenu = null;
    }

    const hit = this.findBuddyAt(x, y, 8);
    if (!hit) {
      this.radialMenu = null;
      return null;
    }

    hit.idleSince = this.time;
    if (hit.state === "sleep" || hit.state === "drowsy") {
      hit.state = "idle";
    }

    if (button === 2) {
      this.radialMenu = { id: hit.id, x: hit.x, y: hit.y, openedAt: this.time, sub: null };
      return { action: "radial-open", id: hit.id };
    }

    // Shift + 左键：直接起弹弓！
    if (shiftKey) {
      this.startSlingshot(hit.id, x, y);
      return { action: "sling-start", id: hit.id };
    }

    // 从叠罗汉中抽离（上方整截自动下落）
    hit.stackedOnId = null;
    this.clearStackChildren(hit.id);
    hit.perchWinId = null;
    hit.grounded = false;
    hit.state = "dragged";

    this.drag = {
      id: hit.id,
      startX: x,
      startY: y,
      offsetX: hit.x - x,
      offsetY: hit.y - y,
      vx: 0,
      vy: 0,
      startedAt: this.time,
      mergeTargetId: null,
      mergeHoldSec: 0,
    };
    return { action: "grab", id: hit.id };
  }

  pointerUp(x, y) {
    if (this.sling) {
      return this.releaseSlingshot(x, y);
    }
    if (!this.drag) return null;
    const drag = this.drag;
    this.drag = null;
    const b = this.buddies.find((item) => item.id === drag.id);
    if (!b) return null;

    const moved = Math.hypot(x - drag.startX, y - drag.startY);
    const heldSec = this.time - drag.startedAt;

    // 1. 贴身合体（按满 0.45s 松手）
    if (drag.mergeTargetId && drag.mergeHoldSec >= MERGE_HOLD_SEC) {
      const target = this.buddies.find((item) => item.id === drag.mergeTargetId);
      if (target && b.tier + target.tier <= MAX_MERGE_TIER) {
        return this.mergeBuddies(target, b);
      }
    }

    // 2. 单击 / 双击判断
    if (moved < 8 && heldSec < 0.32) {
      b.state = "idle";
      b.grounded = b.y >= this.floorY - radiusForTier(b.tier) - 4;
      const isDouble = this.lastClick.id === b.id && this.time - this.lastClick.at < 0.38;
      this.lastClick = { id: b.id, at: this.time };

      if (isDouble && b.tier >= 2) {
        return this.explodeMerged(b);
      }

      // 连续戳 5 下 → 气鼓鼓趴下偷看鼠标
      if (this.time - b.lastPokeAt < 1.2) b.pokeCount += 1;
      else b.pokeCount = 1;
      b.lastPokeAt = this.time;

      if (b.pokeCount >= 5) {
        b.pokeCount = 0;
        b.state = "grumpy";
        b.stateUntil = this.time + 3.4;
        b.squishX = 1.24;
        b.squishY = 0.76;
        this.emit("grumpy", { id: b.id });
        return { action: "grumpy", id: b.id };
      }

      b.vy = -310;
      b.grounded = false;
      b.squishX = 1.22;
      b.squishY = 0.8;
      b.callUntil = this.time + 0.54;
      this.emit("call", { id: b.id, kind: "click" });
      return { action: "click", id: b.id };
    }

    // 3. 轻轻放在同伴头顶 → 叠罗汉（最多 12 层）
    const speed = Math.hypot(drag.vx, drag.vy);
    if (speed < 340) {
      for (const other of this.buddies) {
        if (other.id === b.id || other.state === "dragged") continue;
        const rA = radiusForTier(b.tier);
        const rB = radiusForTier(other.tier);
        const dx = b.x - other.x;
        const dy = other.y - b.y;
        if (Math.abs(dx) <= rB * 0.88 && dy >= rB * 0.35 && dy <= rA + rB + 28) {
          if (this.stackDepthOf(other) < MAX_STACK_HEIGHT) {
            b.stackedOnId = other.id;
            b.stackOffsetX = clamp(dx, -rB * 0.45, rB * 0.45);
            b.x = other.x + b.stackOffsetX;
            b.y = other.y - (rB + rA) * 0.68;
            b.vx = 0;
            b.vy = 0;
            b.grounded = true;
            b.state = "idle";
            b.sweat = Math.abs(b.stackOffsetX) > rB * 0.28;
            this.emit("stack", { id: b.id, on: other.id, depth: this.stackDepthOf(b) });
            return { action: "stack", id: b.id, on: other.id };
          }
        }
      }
    }

    // 4. 甩飞释放（带保龄球初速度）
    b.state = "idle";
    b.vx = clamp(drag.vx * 1.15, -1400, 1400);
    b.vy = clamp(drag.vy * 1.15, -1250, 900);
    b.vr = clamp(b.vx * 0.006, -12, 12);
    b.grounded = false;
    b.thrownUntil = Math.hypot(b.vx, b.vy) > 240 ? this.time + 2.4 : -10;
    b.homeX = clamp(b.x, radiusForTier(b.tier) + 12, this.width - radiusForTier(b.tier) - 12);
    return { action: "fling", id: b.id, vx: b.vx, vy: b.vy };
  }

  startSlingshot(id, curX = null, curY = null) {
    const b = this.buddies.find((item) => item.id === id);
    if (!b) return false;
    b.stackedOnId = null;
    this.clearStackChildren(id);
    b.state = "sling";
    b.vx = 0;
    b.vy = 0;
    this.radialMenu = null;
    this.sling = {
      id,
      anchorX: b.x,
      anchorY: b.y,
      curX: Number.isFinite(curX) ? curX : b.x,
      curY: Number.isFinite(curY) ? curY : b.y,
    };
    return true;
  }

  releaseSlingshot(x, y) {
    if (!this.sling) return null;
    const sling = this.sling;
    this.sling = null;
    const b = this.buddies.find((item) => item.id === sling.id);
    if (!b) return null;
    const dx = sling.anchorX - (Number.isFinite(x) ? x : sling.curX);
    const dy = sling.anchorY - (Number.isFinite(y) ? y : sling.curY);
    const pull = Math.hypot(dx, dy);
    b.state = "idle";
    if (pull < SLING_CANCEL_PX) {
      return { action: "sling-cancel", id: b.id };
    }
    const power = clamp(pull, 20, 260) * 6.4;
    b.vx = (dx / pull) * power;
    b.vy = (dy / pull) * power - 140;
    b.vr = clamp(b.vx * 0.008, -14, 14);
    b.grounded = false;
    b.thrownUntil = this.time + 2.8;
    this.emit("sling-fire", { id: b.id, speed: power });
    return { action: "sling-fire", id: b.id, vx: b.vx, vy: b.vy };
  }

  cancelInteractive() {
    this.sling = null;
    this.radialMenu = null;
    if (this.drag) {
      const b = this.buddies.find((item) => item.id === this.drag.id);
      if (b) b.state = "idle";
      this.drag = null;
    }
  }

  mergeBuddies(target, absorbed) {
    const nextTier = clamp(target.tier + absorbed.tier, 2, MAX_MERGE_TIER);
    target.tier = nextTier;
    target.squishX = 1.32;
    target.squishY = 0.72;
    target.vy = -190;
    target.grounded = false;
    target.state = "idle";
    target.idleSince = this.time;
    this.removeBuddy(absorbed.id);
    this.spawnSparkles(target.x, target.y, 10, "#a2dc9b");
    this.emit("merge", { id: target.id, tier: nextTier });
    return { action: "merge", id: target.id, tier: nextTier };
  }

  explodeMerged(big) {
    const count = big.tier;
    if (count < 2) return null;
    const bx = big.x;
    const by = big.y;
    this.removeBuddy(big.id);
    const created = [];
    for (let i = 0; i < count; i++) {
      const angle = -Math.PI * (0.15 + (0.7 * i) / Math.max(1, count - 1));
      const speed = 260 + this.rand() * 210;
      const b = this.spawnBuddy({
        tier: 1,
        x: bx + Math.cos(angle) * 14,
        y: by - 10,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 120,
        drop: true,
        bypassCap: true,
      });
      if (b) created.push(b);
    }
    this.spawnSparkles(bx, by, 14, "#fbf5cc");
    this.emit("explode", { count: created.length });
    return { action: "explode", count: created.length };
  }

  // —— 变花样（喷嚏 / 保龄球排阵 / 搭高塔 / 全员合体 / 守窗口） ——

  triggerSneeze(sourceId = null) {
    const src = sourceId
      ? this.buddies.find((b) => b.id === sourceId)
      : this.buddies[Math.floor(this.rand() * this.buddies.length)];
    if (!src) return false;
    src.squishX = 1.28;
    src.squishY = 0.72;
    src.vy = -170;
    src.grounded = false;
    src.callUntil = this.time + 0.45;
    const dir = src.facing || 1;
    let blown = 0;
    for (const other of this.buddies) {
      if (other.id === src.id) continue;
      const dx = (other.x - src.x) * dir;
      if (dx > 0 && dx < 280 && Math.abs(other.y - src.y) < 110) {
        other.stackedOnId = null;
        other.vx = dir * (380 + (280 - dx) * 1.4);
        other.vy = -(220 + this.rand() * 110);
        other.vr = dir * 10;
        other.grounded = false;
        other.thrownUntil = this.time + 1.6;
        other.glareUntil = this.time + 3.2;
        blown += 1;
      }
    }
    this.spawnSparkles(src.x + dir * 24, src.y - 6, 8, "#eef6ff");
    this.emit("sneeze", { id: src.id, blown });
    return true;
  }

  arrangeBowling() {
    if (this.buddies.length < 3) {
      while (this.totalUnits() < 6) this.spawnBuddy({ drop: false });
    }
    const baseRight = clamp(this.width * 0.72, 260, this.width - 140);
    const ordered = this.buddies.slice();
    ordered.forEach((b, i) => {
      b.stackedOnId = null;
      b.perchWinId = null;
      b.state = "idle";
      b.rot = 0;
      const r = radiusForTier(b.tier);
      if (i === 0) {
        // 排头作为待发射保龄球！
        b.x = Math.max(90, baseRight - 360);
        b.y = this.floorY - r;
        b.facing = 1;
      } else {
        b.x = clamp(baseRight + (i - 1) * (r * 2 + 12), r + 10, this.width - r - 10);
        b.y = this.floorY - r;
        b.facing = -1;
      }
      b.vx = 0;
      b.vy = 0;
      b.grounded = true;
    });
    this.emit("trick", { kind: "bowling" });
    return true;
  }

  arrangeTower() {
    if (this.buddies.length < 2) {
      while (this.totalUnits() < 4) this.spawnBuddy({ drop: false });
    }
    const cx = clamp(this.petAnchor?.x ?? this.width * 0.5, 120, this.width - 120);
    const list = this.buddies.slice(0, MAX_STACK_HEIGHT);
    let prev = null;
    for (const b of list) {
      const r = radiusForTier(b.tier);
      b.perchWinId = null;
      b.vx = 0;
      b.vy = 0;
      b.rot = 0;
      b.state = "idle";
      b.grounded = true;
      if (!prev) {
        b.stackedOnId = null;
        b.x = cx;
        b.y = this.floorY - r;
      } else {
        const pr = radiusForTier(prev.tier);
        b.stackedOnId = prev.id;
        b.stackOffsetX = 0;
        b.x = prev.x;
        b.y = prev.y - (pr + r) * 0.68;
      }
      prev = b;
    }
    this.emit("trick", { kind: "tower" });
    return true;
  }

  mergeAll() {
    if (this.buddies.length < 2) return false;
    const anchor = this.buddies[0];
    while (this.buddies.length > 1) {
      const next = this.buddies[1];
      if (anchor.tier + next.tier > MAX_MERGE_TIER) break;
      this.mergeBuddies(anchor, next);
    }
    return true;
  }

  perchOnWindow(id = null) {
    if (!this.windows.length) return false;
    const b = id ? this.buddies.find((x) => x.id === id) : this.buddies[0];
    if (!b) return false;
    const win = this.windows[Math.floor(this.rand() * this.windows.length)];
    const r = radiusForTier(b.tier);
    b.stackedOnId = null;
    b.perchWinId = win.id;
    b.x = clamp(win.x + win.w * (0.25 + this.rand() * 0.5), win.x + r, win.x + win.w - r);
    b.y = win.y - r;
    b.vx = 0;
    b.vy = -120;
    b.grounded = true;
    this.emit("perch", { id: b.id, windowId: win.id });
    return true;
  }

  triggerNextTrick(targetId = null) {
    const tricks = ["sneeze", "bowling", "tower", "merge"];
    const name = tricks[this.trickCursor++ % tricks.length];
    if (name === "sneeze") return this.triggerSneeze(targetId);
    if (name === "bowling") return this.arrangeBowling();
    if (name === "tower") return this.arrangeTower();
    return this.mergeAll();
  }

  // —— 四键圆弧瓷白勋章右键菜单布局与执行 ——

  getRadialButtons() {
    if (!this.radialMenu) return [];
    const b = this.buddies.find((x) => x.id === this.radialMenu.id);
    if (!b) return [];
    const isMerged = b.tier >= 2;
    const total = this.totalUnits();
    const items = [
      {
        id: "add",
        label: total >= HEIXIU_MAX_COUNT ? "重置派出" : "再放 1 只",
        hint: `${total}/${HEIXIU_MAX_COUNT}`,
        icon: "squad",
        medallion: "#9fd0ff",
        tint: "#eef7ff",
        borderTint: "#74b5f5",
        angle: (-162 * Math.PI) / 180,
        tilt: -0.1,
        w: 148,
        h: 38,
      },
      {
        id: "sling",
        label: "弹弓",
        hint: "Shift+拖",
        icon: "sling",
        medallion: "#ffb0a6",
        tint: "#fff1ef",
        borderTint: "#f28c7f",
        angle: (-115 * Math.PI) / 180,
        tilt: -0.035,
        w: 132,
        h: 38,
      },
      {
        id: "trick",
        label: "变花样",
        chevron: true,
        icon: "tower",
        medallion: "#f9da6e",
        tint: "#fff9e5",
        borderTint: "#e9be45",
        angle: (-65 * Math.PI) / 180,
        tilt: 0.035,
        w: 116,
        h: 38,
      },
      {
        id: isMerged ? "explode" : "recall",
        label: isMerged ? "炸散" : "叫回这只",
        hint: isMerged ? "双击" : null,
        icon: isMerged ? "explode" : "recall",
        medallion: "#9ce0a9",
        tint: "#eefaf0",
        borderTint: "#5ec278",
        angle: (-18 * Math.PI) / 180,
        tilt: 0.1,
        w: 122,
        h: 38,
      },
    ];
    const rx = 158;
    const ry = 112;
    const cx = clamp(this.radialMenu.x, 174, Math.max(174, this.width - 174));
    const cy = clamp(this.radialMenu.y, 140, this.floorY - 12);
    return items.map((item) => ({
      ...item,
      x: clamp(cx + Math.cos(item.angle) * rx, item.w * 0.5 + 12, this.width - item.w * 0.5 - 12),
      y: clamp(cy + Math.sin(item.angle) * ry, item.h * 0.5 + 16, this.floorY - item.h * 0.5 - 16),
      r: 30,
    }));
  }

  hitRadialButton(x, y) {
    for (const btn of this.getRadialButtons()) {
      const hw = (btn.w || btn.r * 2) * 0.5 + 6;
      const hh = (btn.h || btn.r * 2) * 0.5 + 8;
      if (Math.abs(x - btn.x) <= hw && Math.abs(y - btn.y) <= hh) return btn;
    }
    return null;
  }

  executeRadialAction(btn) {
    const id = this.radialMenu?.id;
    const menuX = this.radialMenu?.x;
    const menuY = this.radialMenu?.y;
    this.radialMenu = null;
    if (!btn || !id) return null;
    if (btn.id === "sling") {
      this.startSlingshot(id);
      return { action: "sling-start", id };
    }
    if (btn.id === "trick") {
      this.triggerNextTrick(id);
      return { action: "trick", id };
    }
    if (btn.id === "add") {
      const added = this.dispatchOne(menuX, Number.isFinite(menuY) ? menuY - 18 : null);
      return { action: "add", id: added?.id || null };
    }
    if (btn.id === "explode") {
      const b = this.buddies.find((x) => x.id === id);
      return b ? this.explodeMerged(b) : null;
    }
    if (btn.id === "recall") {
      this.recallOne(id);
      return { action: "recall", id };
    }
    return null;
  }

  spawnSparkles(x, y, count = 6, color = "#fbf5cc") {
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + this.rand() * 0.4;
      const spd = 70 + this.rand() * 90;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 40,
        life: 0.45 + this.rand() * 0.35,
        maxLife: 0.8,
        size: 3 + this.rand() * 3,
        color,
      });
    }
    if (this.particles.length > 64) this.particles.splice(0, this.particles.length - 64);
  }

  emit(type, payload) {
    try { this.onEvent(type, payload); } catch {}
  }

  // —— 主物理与 AI 步进 ——

  step(dtRaw) {
    const dt = clamp(Number.isFinite(dtRaw) ? dtRaw : 0.016, 0.001, 0.05);
    this.time += dt;
    if (this.fullscreenPaused) return;

    this.syncSquadTarget();

    // 拖拽贴身合体计时
    if (this.drag && this.drag.mergeTargetId) {
      this.drag.mergeHoldSec = Math.min(MERGE_HOLD_SEC + 0.1, this.drag.mergeHoldSec + dt);
    }

    // 粒子更新
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 240 * dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);

    // 窗口表面查找表 & 预计算无交叉、不重叠的陪睡/避宠槽位
    const winMap = new Map(this.windows.map((w) => [w.id, w]));
    if (this.time - this.pointer.movedAt > 0.35) {
      this.pointer.speed *= Math.pow(0.05, dt);
      if (this.pointer.speed < 1) this.pointer.speed = 0;
    }
    const groundCrew = this.buddies.filter(
      (x) => x.state !== "dragged" && x.state !== "sling" && !x.stackedOnId && x.perchWinId == null,
    );
    const flankSlots = (this.config.sleepCircle && this.petAnchor?.sleeping) || this.petAnchor
      ? this.computeNonOverlappingFlankSlots(groundCrew)
      : null;

    for (const b of this.buddies) {
      const r = radiusForTier(b.tier);

      // 弹性形变恢复
      b.squishX += (1 - b.squishX) * Math.min(1, dt * 12);
      b.squishY += (1 - b.squishY) * Math.min(1, dt * 12);

      // 眨眼
      b.blinkTimer -= dt;
      if (b.blinkTimer <= 0) {
        b.blinkPhase = 1;
        b.blinkTimer = 2.4 + this.rand() * 4.4;
      }
      if (b.blinkPhase > 0) b.blinkPhase = Math.max(0, b.blinkPhase - dt * 6.5);

      // 眼球朝向鼠标
      if (this.pointer.active) {
        b.gazeX += (clamp((this.pointer.x - b.x) / 160, -1, 1) - b.gazeX) * Math.min(1, dt * 10);
        b.gazeY += (clamp((this.pointer.y - b.y) / 160, -1, 1) - b.gazeY) * Math.min(1, dt * 10);
      }

      if (b.state === "dragged" || b.state === "sling") continue;

      // 状态超时恢复
      if ((b.state === "dizzy" || b.state === "grumpy") && this.time >= b.stateUntil) {
        b.state = "idle";
      }

      // 叠罗汉跟随底层球
      if (b.stackedOnId) {
        const parent = this.buddies.find((x) => x.id === b.stackedOnId);
        if (!parent || parent.state === "dragged" || parent.state === "dizzy") {
          b.stackedOnId = null;
          b.grounded = false;
        } else {
          const pr = radiusForTier(parent.tier);
          b.x = parent.x + b.stackOffsetX;
          b.y = parent.y - (pr + r) * 0.68;
          b.vx = 0;
          b.vy = 0;
          b.rot = Math.sin(this.time * 4 + b.id) * (b.sweat ? 0.14 : 0.03);
          b.grounded = true;
          continue;
        }
      }

      // 守窗球跟随窗口顶部移动，窗口消失则安全落地
      if (b.perchWinId != null) {
        const win = winMap.get(b.perchWinId);
        if (!win) {
          b.perchWinId = null;
          b.grounded = false;
        } else {
          b.x = clamp(b.x, win.x + r, win.x + win.w - r);
          const targetY = win.y - r;
          if (Math.abs(b.y - targetY) < 40) {
            b.y = targetY;
            b.vy = 0;
            b.grounded = true;
          }
        }
      }

      // 自由物理重力与积分
      if (!b.grounded) {
        b.vy += GRAVITY * dt;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.rot += b.vr * dt;

      if (b.grounded) {
        b.vx *= Math.pow(0.06, dt);
        if (Math.abs(b.vx) < 1.5) b.vx = 0;
        b.rot *= Math.pow(0.015, dt);
        b.vr *= Math.pow(0.015, dt);
        if (Math.abs(b.rot) < 0.02 && Math.abs(b.vr) < 0.15) {
          b.rot = 0;
          b.vr = 0;
        }
      } else if (b.state !== "dizzy" && this.time >= b.thrownUntil) {
        // 普通轻跳在空中保持端正，绝不无故乱打转
        b.rot *= Math.pow(0.04, dt);
        b.vr *= Math.pow(0.04, dt);
      }

      // 左右墙壁弹性碰撞
      if (b.x < r + 4) {
        b.x = r + 4;
        b.vx = Math.abs(b.vx) * WALL_RESTITUTION;
        b.facing = 1;
        b.squishX = 0.8;
        b.squishY = 1.2;
      } else if (b.x > this.width - r - 4) {
        b.x = this.width - r - 4;
        b.vx = -Math.abs(b.vx) * WALL_RESTITUTION;
        b.facing = -1;
        b.squishX = 0.8;
        b.squishY = 1.2;
      }

      // 顶部边界
      if (b.y < r + 4) {
        b.y = r + 4;
        b.vy = Math.abs(b.vy) * 0.5;
      }

      // 窗口顶边着陆检测（仅下落时且非猛烈下抛）
      if (this.config.windowPerch && b.vy > 0 && b.perchWinId == null) {
        for (const win of this.windows) {
          if (b.x >= win.x + r && b.x <= win.x + win.w - r) {
            const topY = win.y - r;
            if (b.y >= topY && b.y - b.vy * dt <= topY + 14 && b.vy < 460) {
              b.y = topY;
              b.vy = 0;
              b.grounded = true;
              b.perchWinId = win.id;
              b.squishX = 1.2;
              b.squishY = 0.82;
              break;
            }
          }
        }
      }

      // 地面（Dock / 任务栏上沿）碰撞与弹跳
      const floor = this.floorY - r;
      if (b.y >= floor) {
        b.y = floor;
        b.perchWinId = null;
        if (Math.abs(b.vy) > 170) {
          b.vy = -b.vy * FLOOR_RESTITUTION;
          b.vx *= 0.86;
          b.squishX = 1.24;
          b.squishY = 0.78;
          this.emit("bounce", { id: b.id, impact: Math.abs(b.vy) });
        } else {
          b.vy = 0;
          b.grounded = true;
        }
      }

      // 仅在主宠入睡（陪睡）或整机持续无键鼠操作超过 SLEEP_IDLE_SEC 时才闭眼休息
      const idleSec = Math.min(this.time - b.idleSince, this.time - this.lastUserActivityAt);
      if (b.grounded && b.state !== "dizzy" && b.state !== "grumpy") {
        const slotX = flankSlots?.get(b.id);
        if (this.config.sleepCircle && this.petAnchor?.sleeping) {
          const targetX = Number.isFinite(slotX) ? slotX : b.x;
          const distToCircle = targetX - b.x;
          // 已经安稳入睡且未钻到主宠脚下时，不因轻微贴边微调再次惊醒蹦跳
          const underPetNow = this.petAnchor && !b.perchWinId &&
            Math.abs(b.x - this.petAnchor.x) < (this.petAnchor.bodyHalfW || 64) + r * 0.45;
          if (b.state === "sleep" && !underPetNow && Math.abs(distToCircle) <= 44) {
            b.vx = 0;
            b.rot = 0;
            b.vr = 0;
          } else if (Math.abs(distToCircle) > 24 || underPetNow) {
            b.state = "idle";
            const dir = Math.sign(distToCircle) || -1;
            // 按距离比例柔和轻跳，一步落进槽位绝不过冲来回震荡
            const stepVx = clamp(Math.abs(distToCircle) * 1.45, 42, 118);
            b.vx = dir * stepVx;
            b.vy = -105;
            b.rot = 0;
            b.vr = 0;
            b.grounded = false;
            b.facing = dir;
          } else {
            b.vx = 0;
            b.rot = 0;
            b.vr = 0;
            b.state = "sleep";
          }
        } else if (idleSec >= SLEEP_IDLE_SEC) {
          // 自发犯困前如正好卡在主宠脚下，轻轻挪到不重叠侧边槽位再休息
          if (this.petAnchor && !b.perchWinId && Math.abs(b.x - this.petAnchor.x) < (this.petAnchor.bodyHalfW || 64) + r * 0.55) {
            const safeX = Number.isFinite(slotX) ? slotX : this.computeFlankSlotX(Math.max(0, this.buddies.indexOf(b)), r);
            const dir = Math.sign(safeX - b.x) || -1;
            b.vx = dir * clamp(Math.abs(safeX - b.x) * 1.4, 52, 118);
            b.vy = -110;
            b.rot = 0;
            b.vr = 0;
            b.grounded = false;
          } else {
            b.vx = 0;
            b.rot = 0;
            b.vr = 0;
            b.state = "sleep";
          }
        } else if (idleSec >= DROWSY_IDLE_SEC) {
          b.state = "drowsy";
        } else if (b.state === "drowsy" || b.state === "sleep") {
          b.state = "idle";
        }
      }

      // 自主蹦跳巡游 & 慢速移动鼠标跟随（避让同伴、鼠标静止不扎堆、不长期停在猫身下方）
      if (b.grounded && b.state === "idle" && this.time > b.rubUntil) {
        const underCat = this.petAnchor && !b.perchWinId &&
          Math.abs(b.x - this.petAnchor.x) < (this.petAnchor.bodyHalfW || 64) + r * 0.45;
        const ptrMoving = this.pointer.active &&
          this.time - this.pointer.movedAt < 0.75 &&
          this.pointer.speed > 10 &&
          this.pointer.speed < 520;
        const ptrNearX = ptrMoving &&
          Math.abs(this.pointer.y - b.y) < 120 &&
          Math.abs(this.pointer.x - b.homeX) < 165;
        const stopDist = 60 + (b.id % 3) * 26;

        if (underCat) {
          const safeX = Number.isFinite(flankSlots?.get(b.id))
            ? flankSlots.get(b.id)
            : this.computeFlankSlotX(Math.max(0, this.buddies.indexOf(b)), r);
          const dir = Math.sign(safeX - b.x) || -1;
          b.facing = dir;
          b.vx = dir * clamp(Math.abs(safeX - b.x) * 1.35, 65, 118);
          b.vy = -130;
          b.rot = 0;
          b.vr = 0;
          b.grounded = false;
          b.homeX = safeX;
          b.nextWanderAt = this.time + 1.8;
        } else if (ptrNearX && Math.abs(this.pointer.x - b.x) > stopDist && Math.abs(this.pointer.x - b.x) < 170) {
          const dir = Math.sign(this.pointer.x - b.x);
          b.facing = dir;
          b.vx = dir * 96;
          b.vy = -135;
          b.rot = 0;
          b.vr = 0;
          b.grounded = false;
          b.nextWanderAt = this.time + 0.9;
        } else if (this.time >= b.nextWanderAt) {
          b.nextWanderAt = this.time + 3.4 + this.rand() * 4.8;
          // 社交间距感知：检查左右是否已经有同伴挤着，优先往开阔方向慢跳
          let blockedLeft = b.x < r + 48;
          let blockedRight = b.x > this.width - r - 48;
          for (const other of this.buddies) {
            if (other.id === b.id || other.stackedOnId) continue;
            if (Math.abs(other.y - b.y) > r + 24) continue;
            const sep = other.x - b.x;
            const safeGap = r + radiusForTier(other.tier) + 34;
            if (sep < 0 && -sep < safeGap) blockedLeft = true;
            if (sep > 0 && sep < safeGap) blockedRight = true;
          }
          if (!(blockedLeft && blockedRight)) {
            const drift = b.homeX - b.x;
            let dir;
            if (blockedLeft) dir = 1;
            else if (blockedRight) dir = -1;
            else if (Math.abs(drift) > 150) dir = Math.sign(drift);
            else dir = this.rand() < 0.5 ? -1 : 1;
            b.facing = dir;
            b.vx = dir * (62 + this.rand() * 52);
            b.vy = -(135 + this.rand() * 55);
            b.rot = 0;
            b.vr = 0;
            b.grounded = false;
            b.squishX = 0.9;
            b.squishY = 1.1;
          }
        }
        // 仅在用户近期活跃（12 秒内有键鼠活动）时偶尔自发打喷嚏，静置看屏时绝不乱炸飞同伴
        const userRecentlyActive = this.time - this.lastUserActivityAt < 12;
        if (userRecentlyActive && this.buddies.length >= 2 && this.time >= b.sneezeAt) {
          b.sneezeAt = this.time + 38 + this.rand() * 42;
          if (this.rand() < 0.3) this.triggerSneeze(b.id);
        }
      }
    }

    // 球与球物理接触：仅高速甩飞/弹弓/喷嚏才触发保龄球撞翻打转；日常漫步与陪睡一律柔顺分开零打转
    for (let i = 0; i < this.buddies.length; i++) {
      for (let j = i + 1; j < this.buddies.length; j++) {
        const a = this.buddies[i];
        const b = this.buddies[j];
        if (a.state === "dragged" || b.state === "dragged" || a.stackedOnId === b.id || b.stackedOnId === a.id) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const minDist = radiusForTier(a.tier) + radiusForTier(b.tier) + 2;
        if (dist < minDist) {
          const nx = dist > 0.01 ? dx / dist : (a.id < b.id ? 1 : -1);
          const ny = dist > 0.01 ? dy / dist : 0;
          const overlap = minDist - dist;
          const pushA = a.state === "sleep" && b.state !== "sleep" ? 0.2 : 0.5;
          const pushB = 1 - pushA;
          a.x = clamp(a.x - nx * overlap * pushA, radiusForTier(a.tier) + 4, this.width - radiusForTier(a.tier) - 4);
          b.x = clamp(b.x + nx * overlap * pushB, radiusForTier(b.tier) + 4, this.width - radiusForTier(b.tier) - 4);

          const relVx = a.vx - b.vx;
          const relVy = a.vy - b.vy;
          const impact = relVx * nx + relVy * ny;
          const aThrown = this.time < a.thrownUntil;
          const bThrown = this.time < b.thrownUntil;

          if (aThrown && impact > 240) {
            // 保龄球撞翻！
            const transfer = impact * 0.82;
            a.vx -= nx * transfer * 0.45;
            b.vx += nx * transfer * 0.95;
            b.vy = Math.min(b.vy, -240 - transfer * 0.2);
            b.vr = nx * 10;
            b.grounded = false;
            b.thrownUntil = this.time + 1.4;
            b.stackedOnId = null;
            this.clearStackChildren(b.id);
            b.state = "dizzy";
            b.stateUntil = this.time + 3.4;
            this.spawnSparkles((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, 6, "#fbf5cc");
            this.emit("bowling-hit", { hitter: a.id, target: b.id, impact });
          } else if (bThrown && impact < -240) {
            const transfer = -impact * 0.82;
            b.vx += nx * transfer * 0.45;
            a.vx -= nx * transfer * 0.95;
            a.vy = Math.min(a.vy, -240 - transfer * 0.2);
            a.vr = -nx * 10;
            a.grounded = false;
            a.thrownUntil = this.time + 1.4;
            a.stackedOnId = null;
            this.clearStackChildren(a.id);
            a.state = "dizzy";
            a.stateUntil = this.time + 3.4;
            this.spawnSparkles((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, 6, "#fbf5cc");
            this.emit("bowling-hit", { hitter: b.id, target: a.id, impact: -impact });
          } else {
            // 日常温和碰面：消掉相向速度防止挤压弹跳，绝不触发打转
            if (impact > 0) {
              a.vx -= nx * impact * 0.5;
              b.vx += nx * impact * 0.5;
            }
            if (a.state === "dizzy" && b.state === "idle" && this.time > a.stateUntil - 2.6) {
              a.state = "idle";
              a.rot = 0;
              a.vr = 0;
            } else if (b.state === "dizzy" && a.state === "idle" && this.time > b.stateUntil - 2.6) {
              b.state = "idle";
              b.rot = 0;
              b.vr = 0;
            }
          }
        }
      }
    }
  }
}
