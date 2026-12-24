// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw
// Gameplay mechanics & sprite specifications adapted from buyicxp/window-gardener (MIT License).

/**
 * 窗台花园与草帽园丁猫纯状态机引擎（零 DOM 依赖，支持 Node 单测）：
 * - 跨平台（macOS / Windows）前景窗口顶沿吸附、Z 序遮挡矩形筛选、无窗口回退 Dock/任务栏
 * - 12 种三阶段花卉（嫩芽 → 半高 → 盛开）、水分衰减、浇水成长、右键种花/换花/拔花/重置
 * - VibePaw 专属「敲代码 / AI 完工自动浇花」联动机制
 * - 26 组动作草帽黑猫：散步巡逻、3 套浇水动作、松土照料、0.3s 悬停蹭头被摸、拎起甩飞、
 *   贴窗外侧壁 12 帧爬墙 + 6 帧翻沿回窗台、4 种花开引蝶与扑蝶、动态眼神跟鼠标
 */

export const FLOWER_SPECIES = Object.freeze([
  { id: 0, key: "mint", name: "薄荷", en: "Mint" },
  { id: 1, key: "daisy", name: "雏菊", en: "Daisy" },
  { id: 2, key: "succulent", name: "多肉", en: "Succulent" },
  { id: 3, key: "rose", name: "玫瑰", en: "Rose" },
  { id: 4, key: "babysbreath", name: "满天星", en: "Baby's Breath" },
  { id: 5, key: "sunflower", name: "向日葵", en: "Sunflower" },
  { id: 6, key: "tulip", name: "郁金香", en: "Tulip" },
  { id: 7, key: "hydrangea", name: "绣球", en: "Hydrangea" },
  { id: 8, key: "xmastree", name: "圣诞树", en: "Xmas Tree" },
  { id: 9, key: "poinsettia", name: "一品红", en: "Poinsettia" },
  { id: 10, key: "holly", name: "冬青果", en: "Holly" },
  { id: 11, key: "mistletoe", name: "槲寄生", en: "Mistletoe" },
]);

export const ACTION_META = Object.freeze({
  idle:    { frames: 4, ms: 200, anchor: "bottom", loop: true },
  crawl:   { frames: 4, ms: 150, anchor: "bottom", loop: true },
  climb:   { frames: 4, ms: 110, anchor: "bottom", loop: false },
  tend:    { frames: 4, ms: 190, anchor: "bottom", loop: false },
  water:   { frames: 6, ms: 250, anchor: "bottom", loop: false },
  drop:    { frames: 4, ms: 110, anchor: "bottom", loop: false },
  dangle:  { frames: 4, ms: 120, anchor: "top",    loop: true },
  hold:    { frames: 4, ms: 120, anchor: "top",    loop: true },
  fall:    { frames: 2, ms:  95, anchor: "bottom", loop: true },
  rest:    { frames: 2, ms: 340, anchor: "bottom", loop: true },
  land:    { frames: 3, ms:  95, anchor: "bottom", loop: false },
  wall:    { frames: 12, ms: 80, anchor: "bottom", loop: true },
  sleep:   { frames: 4, ms: 420, anchor: "bottom", loop: true },
  pet1:    { frames: 3, ms: 170, anchor: "bottom", loop: true },
  pet2:    { frames: 3, ms: 170, anchor: "bottom", loop: true },
  ledge:   { frames: 6, ms: 160, anchor: "bottom", loop: false },
  leap:    { frames: 3, ms: 200, anchor: "bottom", loop: false },
  swat:    { frames: 4, ms: 150, anchor: "bottom", loop: false },
  pounce:  { frames: 5, ms: 165, anchor: "bottom", loop: false },
  reach:   { frames: 5, ms: 180, anchor: "bottom", loop: false },
  jump:    { frames: 7, ms: 135, anchor: "bottom", loop: false },
  stalk:   { frames: 4, ms: 200, anchor: "bottom", loop: true },
  tailcan: { frames: 5, ms: 300, anchor: "bottom", loop: false },
  pee:     { frames: 4, ms: 375, anchor: "bottom", loop: false },
  swing:   { frames: 4, ms: 130, anchor: "top",    loop: true },
  flung:   { frames: 4, ms:  90, anchor: "bottom", loop: true },
});

export const DEFAULT_GARDEN_CONFIG = Object.freeze({
  enabled: true,
  catScale: 1.15,
  lawnDensity: 0.55,
  plantScale: 1.15,
  density: 1,
  santaOutfit: false,
  autoWaterWork: true,
  planMode: false,
  customPlan: [],
});

const WATER_LIFE_SEC = 150.0;
const GROW_TIME_SEC = 75.0;
const THIRST_LINE = 0.30;
const BASE_CAT_HEIGHT_PX = 52; // logical px at scale 1.0
const BASE_PLANT_HEIGHT_PX = 34; // logical px for 200px full bloom at plantScale 1.0
const MIN_WINDOW_LEDGE_HEADROOM = 44; // 窗口顶部至少留出 44px 屏幕空间，避免侵入最大化/贴顶软件的标题栏与关闭按钮
const WATER_ACTIONS = ["water", "tailcan", "pee"];
const BFLY_ACTIONS = ["swat", "pounce", "reach", "jump"];

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function hashU32(n) {
  let v = (n >>> 0) ^ 0x9e3779b9;
  v = Math.imul(v ^ (v >>> 15), 2246822519);
  v = Math.imul(v ^ (v >>> 13), 3266489917);
  return (v ^ (v >>> 16)) >>> 0;
}

export function normalizeGardenConfig(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const catScale = Number.isFinite(Number(src.catScale))
    ? clamp(Number(src.catScale), 0.85, 2.10)
    : DEFAULT_GARDEN_CONFIG.catScale;
  const lawnDensity = Number.isFinite(Number(src.lawnDensity))
    ? clamp(Number(src.lawnDensity), 0.0, 1.0)
    : DEFAULT_GARDEN_CONFIG.lawnDensity;
  const plantScale = Number.isFinite(Number(src.plantScale))
    ? clamp(Number(src.plantScale), 0.70, 2.60)
    : DEFAULT_GARDEN_CONFIG.plantScale;
  const density = Number.isFinite(Number(src.density))
    ? clamp(Math.round(Number(src.density)), 0, 2)
    : DEFAULT_GARDEN_CONFIG.density;
  const customPlan = Array.isArray(src.customPlan)
    ? src.customPlan
        .filter((it) => it && Number.isFinite(Number(it.u)))
        .slice(0, 16)
        .map((it) => ({
          u: clamp(Number(it.u), 0.02, 0.98),
          species: clamp(Math.round(Number(it.species) || 0), 0, FLOWER_SPECIES.length - 1),
          stage: clamp(Math.round(Number(it.stage) || 0), 0, 2),
        }))
    : [];
  return {
    enabled: src.enabled === undefined ? DEFAULT_GARDEN_CONFIG.enabled : Boolean(src.enabled),
    catScale,
    lawnDensity,
    plantScale,
    density,
    santaOutfit: Boolean(src.santaOutfit),
    autoWaterWork: src.autoWaterWork !== false,
    planMode: Boolean(src.planMode),
    customPlan,
  };
}

export function computePlantCount(widthPx, density = 1) {
  let base = 2;
  if (widthPx >= 1600) base = 8;
  else if (widthPx >= 1000) base = 6;
  else if (widthPx >= 420) base = 4;
  else if (widthPx >= 260) base = 2;
  const delta = density === 0 ? -2 : density === 2 ? 2 : 0;
  return clamp(base + delta, 1, 10);
}

export function waterSpoutFrac(action) {
  if (action === "tailcan") return { fx: 0.91, fu: 0.17 };
  if (action === "pee") return { fx: 0.87, fu: 0.16 };
  return { fx: 0.89, fu: 0.28 };
}

export class WindowGardenerEngine {
  constructor(config = {}, { rng = Math.random } = {}) {
    this.rng = rng;
    this.config = normalizeGardenConfig(config);
    this.t = 0;
    this.swayT = 0;

    // 屏幕与窗口表面
    this.screenW = 1440;
    this.screenH = 900;
    this.workAreaTop = 28;
    this.bottomReserved = 56;
    this.leftReserved = 0;
    this.rightReserved = 0;
    this.dock = null;
    this.windows = [];
    this.occluders = [];
    this.foregroundWindow = 0;
    this.fullscreenActive = false;

    // 当前主目标窗台（null 表示落任务栏/Dock 托盘模式）
    this.targetWin = null;
    this.targetId = null;
    this.stayWinId = null;
    this.stayUntil = 0;
    this.gardens = new Map(); // windowId -> Garden

    // 猫状态
    this.cat = {
      x: 320,
      y: 200,
      vx: 0,
      vy: 0,
      facing: 1, // 1 = 右, -1 = 左
      state: "idle",
      frame: 0,
      frameAcc: 0,
      stateTimer: 0,
      // 悬停被摸
      hoverSec: 0,
      petting: false,
      petAlt: 0,
      petSwitchAt: 0,
      // 拖拽与甩飞
      dragging: false,
      dragOffX: 0,
      dragOffY: 0,
      swingAngle: 0,
      swingOmega: 0,
      falling: false,
      flung: false,
      // 爬墙三段链：walkHome -> leap -> wall -> ledge
      climbPhase: null, // null | "walk" | "leap" | "wall" | "ledge"
      climbWinId: null,
      climbSide: -1, // -1 左侧壁, +1 右侧壁
      climbWallX: 0,
      climbBottomY: 0,
      climbTopY: 0,
      goHomeAt: 0,
      // 园艺任务
      job: null, // null | { type: "water"|"tend"|"patrol"|"butterfly", plantIdx, targetX, waterAction, bflyIdx }
      lastWaterKind: -1,
      workFatigue: 0,
      sleepUntil: 0,
      pourFront: false,
      jumpArcY: 0,
      // 眼神跟鼠标（-1..1）
      gazeX: 0,
      gazeY: 0,
    };

    // 指针追踪
    this.pointer = { x: -9999, y: -9999, prevX: -9999, prevY: -9999, vx: 0, vy: 0, speed: 0 };

    // 蝴蝶（最多 2 只）
    this.butterflies = [];
    this.nextBflyAt = 5.0;

    // 粒子（水珠 / 水花 / 敲码光点 / 爱心）
    this.particles = [];
    this.waterDropAcc = 0;

    // 轻提示气泡（如「敲码浇水 +1」）
    this.badges = [];
    this.planDirty = false;
    this._windowDragUntil = 0;
  }

  setConfig(nextConfig) {
    const prevPlanMode = this.config.planMode;
    const prevDensity = this.config.density;
    this.config = normalizeGardenConfig({ ...this.config, ...(nextConfig || {}) });
    if (this.config.density !== prevDensity || this.config.planMode !== prevPlanMode) {
      for (const g of this.gardens.values()) {
        if (!this.config.planMode) {
          this._layoutGarden(g, g.width);
        } else if (this.config.customPlan.length > 0) {
          this._applyCustomPlanToGarden(g);
        }
      }
    }
  }

  getCatVisualHeight() {
    return BASE_CAT_HEIGHT_PX * this.config.catScale;
  }

  getCatVisualWidth() {
    return this.getCatVisualHeight() * 0.96;
  }

  getPlantScalePx() {
    return (BASE_PLANT_HEIGHT_PX / 200) * this.config.plantScale;
  }

  getLawnHeightPx() {
    return 6 + 14 * this.config.lawnDensity;
  }

  getFloorY() {
    if (this.dock && this.dock.side === "bottom") {
      return this.dock.y;
    }
    return this.screenH - Math.max(8, this.bottomReserved);
  }

  syncSurfaces(payload) {
    if (!payload || typeof payload !== "object") return;
    if (Number.isFinite(payload.screenW) && payload.screenW > 100) this.screenW = payload.screenW;
    if (Number.isFinite(payload.screenH) && payload.screenH > 100) this.screenH = payload.screenH;
    if (Number.isFinite(payload.workAreaTop)) this.workAreaTop = payload.workAreaTop;
    if (Number.isFinite(payload.bottomReserved)) this.bottomReserved = payload.bottomReserved;
    if (Number.isFinite(payload.leftReserved)) this.leftReserved = payload.leftReserved;
    if (Number.isFinite(payload.rightReserved)) this.rightReserved = payload.rightReserved;
    this.dock = payload.dock || null;
    this.windows = Array.isArray(payload.windows) ? payload.windows : [];
    this.occluders = Array.isArray(payload.occluders) ? payload.occluders : [];
    this.foregroundWindow = Number(payload.foregroundWindow) || 0;
    this.fullscreenActive = Boolean(payload.fullscreenActive);

    const prevId = this.targetId;
    const picked = this._pickTargetWindow();
    if (picked) {
      const oldWin = this.targetWin;
      this.targetWin = picked;
      this.targetId = picked.id;
      const g = this._ensureGarden(picked);
      if (Math.abs(g.width - picked.w) > 4) {
        g.width = picked.w;
        this._layoutGarden(g, picked.w);
      }
      // 首次放置或切到新窗口且未在拖拽/下落/爬墙时，跟随窗台平滑迁移
      if (prevId === null) {
        const band = this.getLedgeBand(picked);
        this.cat.x = band.x0 + band.width * 0.5;
        this.cat.y = band.y;
        this.cat.job = null;
        this.cat.goHomeAt = 0;
        this._enterState("idle");
      } else if (
        prevId === picked.id &&
        oldWin &&
        !this.cat.dragging &&
        !this.cat.falling &&
        !this.cat.climbPhase
      ) {
        // 窗口被用户拖动或缩放时，猫与当前任务的 targetX 同步平移并严格锁在最新窗台内
        const dx = picked.x - oldWin.x;
        const dy = picked.y - oldWin.y;
        const resized = Math.abs(picked.w - oldWin.w) > 2;
        const band = this.getLedgeBand(picked);
        this.cat.x = clamp(this.cat.x + dx, band.catMinX, band.catMaxX);
        this.cat.y = band.y;
        if (this.cat.job) {
          if (
            (this.cat.job.type === "water" || this.cat.job.type === "tend") &&
            (resized || this.cat.job.plantIdx >= g.plants.length)
          ) {
            if (this.cat.job.plantIdx >= g.plants.length) {
              this.cat.job = null;
              this.cat.pourFront = false;
              this._enterState("idle");
            } else {
              const px = this.plantWorldX(g, this.cat.job.plantIdx);
              this.cat.job.targetX = clamp(px, band.catMinX, band.catMaxX);
            }
          } else if (Number.isFinite(this.cat.job.targetX)) {
            this.cat.job.targetX = clamp(this.cat.job.targetX + dx, band.catMinX, band.catMaxX);
          }
        }
        if (dx !== 0 || dy !== 0) {
          for (const b of this.butterflies) {
            b.hx += dx;
            b.hy += dy;
            b.px += dx;
            b.py += dy;
          }
        }
      } else if (
        prevId !== picked.id &&
        !this.cat.dragging &&
        !this.cat.falling &&
        !this.cat.climbPhase
      ) {
        const band = this.getLedgeBand(picked);
        this.cat.x = clamp(this.cat.x, band.catMinX, band.catMaxX);
        this.cat.y = band.y;
        this.cat.job = null;
        this.cat.goHomeAt = 0;
        this._enterState("climb");
      }
    } else {
      // 无可用窗台：落到屏幕右下角 Dock/任务栏上方（不挡时钟）
      this.targetWin = null;
      this.targetId = null;
      if (!this.cat.dragging && !this.cat.falling && !this.cat.climbPhase) {
        const band = this.getLedgeBand(null);
        this.cat.y = band.y;
        const trayX = clamp(this.screenW - 220, band.catMinX, band.catMaxX);
        if (prevId !== null) {
          this.cat.x = clamp(this.cat.x, 60, this.screenW - 60);
          this.cat.goHomeAt = 0;
          this.cat.job = { type: "patrol", targetX: trayX };
          this._enterState("crawl");
        }
      }
    }

    // 清理长期不存在的窗口花园（保留最近 24 个）
    const activeIds = new Set(this.windows.map((w) => w.id));
    for (const [id, g] of this.gardens.entries()) {
      if (activeIds.has(id)) {
        g.lastSeen = this.t;
      } else if (this.t - g.lastSeen > 180) {
        this.gardens.delete(id);
      }
    }
  }

  // 高频单窗位移动步（60~120Hz）：零全量重排、即时贴合拖动窗口与园丁猫位置
  applyWindowShift(shift) {
    if (!shift || typeof shift !== "object" || this.fullscreenActive) return false;
    const id = shift.id;
    const nx = Number(shift.x);
    const ny = Number(shift.y);
    const nw = Number(shift.w);
    const nh = Number(shift.h);
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nw) || !Number.isFinite(nh)) {
      return false;
    }
    const win = this.windows.find((w) => w.id === id);
    if (!win) return false;
    const oldX = win.x;
    const oldY = win.y;
    const oldW = win.w;
    win.x = nx;
    win.y = ny;
    win.w = nw;
    win.h = nh;

    // 同步平移对应 occluder 矩形，避免拖动中旧遮挡残影裁掉小花
    const targetZ = win.zOrder ?? 0;
    for (const o of this.occluders) {
      if ((o.zOrder ?? -1) === targetZ && Math.abs(o.x - oldX) <= 2 && Math.abs(o.y - oldY) <= 2) {
        o.x = nx;
        o.y = ny;
        o.w = nw;
        o.h = nh;
        break;
      }
    }

    const dx = nx - oldX;
    const dy = ny - oldY;
    this._windowDragUntil = this.t + 0.35;

    if (this.targetWin && this.targetWin.id === id) {
      if (!this._isEligibleWindow(win)) {
        // 被拖到屏顶最大化/贴顶区时立即回落到底栏，绝不侵入关闭按钮
        this.targetWin = null;
        this.targetId = null;
        if (!this.cat.dragging && !this.cat.falling && !this.cat.climbPhase) {
          this.cat.y = this.getFloorY();
          this.cat.x = clamp(this.cat.x, 60, this.screenW - 60);
        }
        return true;
      }
      this.targetWin = win;
      const g = this._ensureGarden(win);
      if (Math.abs(nw - oldW) > 4) {
        g.width = nw;
        this._layoutGarden(g, nw);
      }
      if (!this.cat.dragging && !this.cat.falling && !this.cat.climbPhase) {
        const band = this.getLedgeBand(win);
        this.cat.x = clamp(this.cat.x + dx, band.catMinX, band.catMaxX);
        this.cat.y = band.y;
        if (this.cat.job && Number.isFinite(this.cat.job.targetX)) {
          this.cat.job.targetX = clamp(this.cat.job.targetX + dx, band.catMinX, band.catMaxX);
        }
      }
      for (const b of this.butterflies) {
        b.hx += dx;
        b.hy += dy;
        b.px += dx;
        b.py += dy;
      }
      return true;
    }

    // 若原本因贴顶落到底栏的窗口被拖离顶边，立即吸附回该窗口顶沿
    if (!this.targetWin && this._isEligibleWindow(win)) {
      this.targetWin = win;
      this.targetId = win.id;
      const g = this._ensureGarden(win);
      if (Math.abs(g.width - nw) > 4) {
        g.width = nw;
        this._layoutGarden(g, nw);
      }
      if (!this.cat.dragging && !this.cat.falling && !this.cat.climbPhase) {
        const band = this.getLedgeBand(win);
        this.cat.x = clamp(this.cat.x, band.catMinX, band.catMaxX);
        this.cat.y = band.y;
        this.cat.job = null;
        this.cat.goHomeAt = 0;
      }
      return true;
    }
    return false;
  }

  _isTopFlushOrMaximized(w) {
    if (!w) return false;
    if (w.y < this.workAreaTop + MIN_WINDOW_LEDGE_HEADROOM) return true;
    const workW = Math.max(200, this.screenW - Math.max(0, this.leftReserved) - Math.max(0, this.rightReserved));
    const workH = Math.max(120, this.screenH - this.workAreaTop - Math.max(0, this.bottomReserved));
    if (w.w >= workW * 0.92 && w.h >= workH * 0.88) return true;
    return false;
  }

  _isFloorStripOccluded() {
    const floorY = this.getFloorY();
    const x0 = Math.max(40, this.screenW - 340);
    const x1 = Math.max(x0 + 160, this.screenW - 96);
    const probeY = floorY - 14;
    for (const w of this.windows) {
      if (!w || !(w.w > 0) || !(w.h > 0)) continue;
      if (probeY >= w.y && probeY <= w.y + w.h && w.x < x1 && w.x + w.w > x0) {
        return true;
      }
    }
    return false;
  }

  isFloorSuppressed() {
    return (
      !this.targetWin &&
      !this.cat.dragging &&
      !this.cat.falling &&
      !this.cat.climbPhase &&
      this._isFloorStripOccluded()
    );
  }

  isRenderSuppressed() {
    return this.fullscreenActive || this.isFloorSuppressed();
  }

  _isLedgeOccluded(w) {
    if (!w) return false;
    const targetZ = w.zOrder ?? 0;
    const x0 = w.x + 24;
    const x1 = w.x + w.w - 24;
    if (x1 <= x0 + 60) return true;
    const probeY = w.y - 14;
    const intervals = [];
    for (const o of this.occluders) {
      if ((o.zOrder ?? 9999) >= targetZ) continue;
      if (probeY < o.y || probeY > o.y + o.h) continue;
      const lo = Math.max(x0, o.x);
      const hi = Math.min(x1, o.x + o.w);
      if (hi > lo) intervals.push([lo, hi]);
    }
    if (!intervals.length) return false;
    intervals.sort((a, b) => a[0] - b[0]);
    let covered = 0;
    let curLo = intervals[0][0];
    let curHi = intervals[0][1];
    for (let i = 1; i < intervals.length; i++) {
      if (intervals[i][0] <= curHi) {
        curHi = Math.max(curHi, intervals[i][1]);
      } else {
        covered += curHi - curLo;
        curLo = intervals[i][0];
        curHi = intervals[i][1];
      }
    }
    covered += curHi - curLo;
    return covered / (x1 - x0) >= 0.72;
  }

  _isEligibleWindow(w) {
    if (!w || !(w.w >= 220) || !(w.h >= 120)) return false;
    // 最大化/贴顶窗口没有上方留白，绝不下沉覆盖标题栏与关闭按钮；改为优雅落到桌面底栏/任务栏
    if (this._isTopFlushOrMaximized(w)) return false;
    if (w.y > this.screenH - 60) return false;
    if (w.x + w.w < 80 || w.x > this.screenW - 80) return false;
    if (this._isLedgeOccluded(w)) return false;
    return true;
  }

  _pickTargetWindow() {
    const valid = this.windows.filter((w) => this._isEligibleWindow(w));
    if (!valid.length) return null;
    // 正在爬墙回某个窗台时先锁定那个窗台
    if (this.cat.climbPhase && this.cat.climbWinId != null) {
      const climbMatch = valid.find((w) => w.id === this.cat.climbWinId);
      if (climbMatch) return climbMatch;
    }
    // 如果猫刚刚被扔到桌面底部，留守桌面直到切到别的窗口或超时
    if (this.stayWinId != null && this.t < this.stayUntil) {
      const fg = valid.find((w) => w.id === this.foregroundWindow) || valid[0];
      if (fg && fg.id === this.stayWinId) {
        return null;
      }
      this.stayWinId = null;
    }
    // 优先前台窗口
    if (this.foregroundWindow) {
      const fg = valid.find((w) => w.id === this.foregroundWindow);
      if (fg) return fg;
    }
    // 其次最顶层可见窗口（zOrder 最小）
    let best = valid[0];
    for (const w of valid) {
      if ((w.zOrder ?? 999) < (best.zOrder ?? 999)) best = w;
    }
    return best;
  }

  getLedgeBand(win = this.targetWin) {
    if (!win) {
      const floorY = this.getFloorY();
      const x0 = Math.max(40, this.screenW - 340);
      const x1 = Math.max(x0 + 160, this.screenW - 96);
      return {
        isWindow: false,
        x0,
        x1,
        y: floorY,
        width: x1 - x0,
        plantX0: x0 + 18,
        plantBandW: Math.max(80, x1 - x0 - 36),
        catMinX: x0 + 24,
        catMaxX: x1 - 24,
        zOrder: 9999,
      };
    }
    // 避开窗口圆角与角落边缘，严格生长在窗口可见顶沿之内（窄窗/贴边窗绝不越出窗口外）
    const visLeft = Math.max(0, win.x);
    const visRight = Math.min(this.screenW, win.x + win.w);
    const visW = Math.max(0, visRight - visLeft);
    const rawPad = Math.max(18, (win.cornerRadius || 10) + 12);
    const pad = Math.min(rawPad, Math.max(6, visW * 0.14));
    const x0 = visLeft + pad;
    const x1 = Math.max(x0, visRight - pad);
    const width = x1 - x0;
    const topY = win.y;
    const plantPad = Math.min(18, width * 0.16);
    const plantLeft = x0 + plantPad;
    const plantRight = Math.max(plantLeft, x1 - plantPad);
    // 确保小猫整只身躯（含宽帽檐）稳稳留在小窗口顶沿之内
    const halfCatMargin = Math.max(20, this.getCatVisualWidth() * 0.42);
    const catPad = Math.min(halfCatMargin, width * 0.48);
    const catMinX = x0 + catPad;
    const catMaxX = Math.max(catMinX, x1 - catPad);
    return {
      isWindow: true,
      win,
      x0,
      x1,
      y: topY,
      width,
      plantX0: plantLeft,
      plantBandW: Math.max(1, plantRight - plantLeft),
      catMinX,
      catMaxX,
      zOrder: win.zOrder ?? 0,
    };
  }

  getActiveGarden() {
    if (this.targetId != null) {
      return this.gardens.get(this.targetId) || null;
    }
    return this.gardens.get("__dock__") || null;
  }

  getOccludingRects() {
    if (!this.targetWin) return [];
    const targetZ = this.targetWin.zOrder ?? 0;
    const out = [];
    for (const o of this.occluders) {
      if ((o.zOrder ?? 9999) < targetZ) {
        out.push(o);
      }
    }
    return out;
  }

  _ensureGarden(win) {
    const id = win ? win.id : "__dock__";
    let g = this.gardens.get(id);
    if (!g) {
      const h = hashU32(typeof id === "number" ? id : 42);
      g = {
        id,
        width: win ? win.w : 280,
        baseSpecies: h % 8, // 0..7 常驻花种
        plants: [],
        lastSeen: this.t,
        graceUntil: this.t + 12,
      };
      this.gardens.set(id, g);
      if (this.config.planMode && this.config.customPlan.length > 0) {
        this._applyCustomPlanToGarden(g);
      } else {
        this._layoutGarden(g, g.width);
      }
    }
    return g;
  }

  _applyCustomPlanToGarden(g) {
    g.plants = this.config.customPlan.map((slot, idx) => ({
      species: clamp(slot.species, 0, FLOWER_SPECIES.length - 1),
      stage: clamp(slot.stage, 0, 2),
      u: clamp(slot.u, 0.02, 0.98),
      yJit: ((hashU32(idx * 31 + 7) % 5) - 2) * 0.7,
      water: slot.stage >= 2 ? 0.65 : 0.45,
      grow: 0,
      pop: 0.6,
      wet: 0,
      phase: (hashU32(idx * 97 + 13) % 628) / 100,
    }));
  }

  _layoutGarden(g, widthPx) {
    if (this.config.planMode) {
      this._applyCustomPlanToGarden(g);
      return;
    }
    const count = computePlantCount(widthPx, this.config.density);
    const prev = g.plants;
    const next = [];
    for (let i = 0; i < count; i++) {
      const u = count === 1 ? 0.5 : (i + 0.5) / count + (((hashU32(i * 19 + g.baseSpecies) % 100) / 100 - 0.5) * (0.32 / count));
      const uc = clamp(u, 0.04, 0.96);
      // 同窗台保持主品种为主，点缀 1/3 其它品种
      const mixRoll = hashU32(i * 73 + g.baseSpecies * 17) % 3;
      const sp = mixRoll === 0 ? (g.baseSpecies + 1 + (i % 7)) % 8 : g.baseSpecies;
      const reuse = prev[i];
      next.push({
        species: reuse ? reuse.species : sp,
        stage: reuse ? reuse.stage : (i % 3 === 0 ? 2 : i % 2),
        u: uc,
        yJit: ((hashU32(i * 29 + 5) % 5) - 2) * 0.7,
        water: reuse ? reuse.water : 0.42 + (i % 3) * 0.14,
        grow: reuse ? reuse.grow : 0,
        pop: reuse ? reuse.pop : 0.5,
        wet: reuse ? reuse.wet : 0,
        phase: (hashU32(i * 97 + g.baseSpecies) % 628) / 100,
      });
    }
    g.plants = next;
  }

  plantWorldX(g, idx) {
    const band = this.getLedgeBand();
    if (!g || idx < 0 || idx >= g.plants.length) return this.cat.x;
    return band.plantX0 + g.plants[idx].u * band.plantBandW;
  }

  // —— 用户互动（右键种花 / 换花 / 拔花 / 重置） ——
  plantOrReplaceFlower(u, species, existingIdx = -1) {
    const g = this._ensureGarden(this.targetWin);
    const sp = clamp(Math.round(species), 0, FLOWER_SPECIES.length - 1);
    if (existingIdx >= 0 && existingIdx < g.plants.length) {
      const p = g.plants[existingIdx];
      p.species = sp;
      p.pop = 1.0;
      p.wet = 0.8;
    } else if (g.plants.length < 16) {
      g.plants.push({
        species: sp,
        stage: 0,
        u: clamp(u, 0.03, 0.97),
        yJit: 0,
        water: 0.65,
        grow: 0,
        pop: 1.0,
        wet: 0.6,
        phase: this.rng() * Math.PI * 2,
      });
      g.plants.sort((a, b) => a.u - b.u);
      g.graceUntil = this.t + 16;
    }
    this._commitCustomPlan(g);
    return true;
  }

  removeFlower(idx) {
    const g = this.getActiveGarden();
    if (!g || idx < 0 || idx >= g.plants.length) return false;
    g.plants.splice(idx, 1);
    this._commitCustomPlan(g);
    return true;
  }

  resetGarden() {
    const g = this._ensureGarden(this.targetWin);
    this.config.planMode = false;
    this.config.customPlan = [];
    g.plants = [];
    this._layoutGarden(g, g.width);
    for (const p of g.plants) {
      p.stage = 0;
      p.grow = 0;
      p.water = 0.25;
      p.pop = 1.0;
      p.wet = 0;
    }
    g.graceUntil = this.t + 18;
    this.butterflies = [];
    this.cat.job = null;
    this.planDirty = true;
    this._startWaterJob(0);
  }

  _commitCustomPlan(g) {
    this.config.planMode = true;
    this.config.customPlan = g.plants.slice(0, 16).map((p) => ({
      u: Number(p.u.toFixed(4)),
      species: p.species,
      stage: p.stage,
    }));
    this.planDirty = true;
  }

  consumeDirtyPlan() {
    if (!this.planDirty) return null;
    this.planDirty = false;
    return {
      planMode: this.config.planMode,
      customPlan: this.config.customPlan.map((s) => ({ ...s })),
    };
  }

  // —— VibePaw 专属联动：敲代码 / AI 完工自动浇花 ——
  triggerWorkWater(kind = "typing") {
    if (!this.config.autoWaterWork) return false;
    const g = this.getActiveGarden();
    if (!g || !g.plants.length) return false;

    const isAi = kind === "ai_done";
    const band = this.getLedgeBand();
    const count = isAi ? Math.min(2, g.plants.length) : 1;
    let watered = 0;

    // 挑选最需要成长或最渴的花株
    const order = g.plants
      .map((p, i) => ({ i, score: (p.stage < 2 ? 0 : 10) + p.water }))
      .sort((a, b) => a.score - b.score);

    for (let k = 0; k < count; k++) {
      const idx = order[k].i;
      const p = g.plants[idx];
      p.water = clamp(p.water + (isAi ? 0.55 : 0.28), 0, 1);
      p.wet = 1.0;
      if (p.stage < 2) {
        p.grow += isAi ? 0.48 : 0.24;
        if (p.grow >= 1.0) {
          p.grow = 0;
          p.stage += 1;
          p.pop = 1.0;
        }
      } else {
        p.pop = Math.max(p.pop, 0.45);
      }
      const px = this.plantWorldX(g, idx);
      this._spawnSparkleBurst(px, band.y - 26 * this.config.plantScale, isAi ? 10 : 5, isAi);
      watered += 1;
    }

    if (watered > 0) {
      const leadX = this.plantWorldX(g, order[0].i);
      this.badges.push({
        x: leadX,
        y: band.y - 44 * this.config.plantScale,
        text: isAi ? "✨ AI 完工催花" : "💧 敲码浇水",
        color: isAi ? "#FFD166" : "#7BDFF2",
        life: 1.5,
        maxLife: 1.5,
      });
      if (this.badges.length > 4) this.badges.shift();
      // 若猫闲着，顺便催它跑去浇水或欢呼
      if (!this.cat.dragging && !this.cat.falling && !this.cat.climbPhase && !this.cat.job) {
        this._startWaterJob(order[0].i);
      }
    }
    return watered > 0;
  }

  triggerAction(action, opts = {}) {
    if (action === "work_water") {
      return this.triggerWorkWater(opts.kind || "typing");
    }
    if (action === "water_now") {
      const g = this._ensureGarden(this.targetWin);
      if (!g.plants.length) return false;
      const idx = this._thirstiestPlant(g);
      return this._startWaterJob(idx >= 0 ? idx : 0);
    }
    if (action === "summon_butterfly") {
      const g = this._ensureGarden(this.targetWin);
      return this._spawnButterfly(g, true);
    }
    if (action === "reset_garden") {
      this.resetGarden();
      return true;
    }
    if (action === "pet_cat") {
      if (!this.cat.dragging && !this.cat.falling && !this.cat.climbPhase) {
        this.cat.job = null;
        this.cat.petting = true;
        this.cat.petSwitchAt = this.t + 2.2;
        this._enterState(this.cat.petAlt % 2 === 0 ? "pet1" : "pet2");
        this.cat.petAlt += 1;
        this._spawnHeart(this.cat.x, this.cat.y - this.getCatVisualHeight() * 0.85);
      }
      return true;
    }
    if (action === "escape") {
      if (this.cat.dragging) {
        this.endDrag();
      }
      return true;
    }
    return false;
  }

  // —— 指针与拖拽物理 ——
  updatePointer(x, y, dt = 0.016) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (this.pointer.prevX < -1e5) {
      this.pointer.prevX = x;
      this.pointer.prevY = y;
    }
    const sdt = Math.max(0.008, dt);
    const vxr = (x - this.pointer.prevX) / sdt;
    const vyr = (y - this.pointer.prevY) / sdt;
    const k = 1 - Math.exp(-sdt / 0.055);
    this.pointer.vx += (vxr - this.pointer.vx) * k;
    this.pointer.vy += (vyr - this.pointer.vy) * k;
    const speed = Math.hypot(this.pointer.vx, this.pointer.vy);
    if (speed > 1500) {
      this.pointer.vx *= 1500 / speed;
      this.pointer.vy *= 1500 / speed;
    }
    this.pointer.speed = Math.min(2400, this.pointer.speed * 0.7 + Math.hypot(vxr, vyr) * 0.3);
    this.pointer.prevX = x;
    this.pointer.prevY = y;
    this.pointer.x = x;
    this.pointer.y = y;

    if (this.cat.dragging) {
      const targetX = clamp(x + this.cat.dragOffX, 20, this.screenW - 20);
      const targetY = clamp(y + this.cat.dragOffY, this.workAreaTop + 10, this.screenH - 16);
      this.cat.x += (targetX - this.cat.x) * 0.45;
      this.cat.y += (targetY - this.cat.y) * 0.45;
    }
  }

  beginDrag(x, y) {
    this.cat.dragging = true;
    this.cat.falling = false;
    this.cat.flung = false;
    this.cat.climbPhase = null;
    this.cat.job = null;
    this.cat.petting = false;
    this.cat.hoverSec = 0;
    this.cat.pourFront = false;
    this.cat.swingAngle = 0;
    this.cat.swingOmega = 0;
    this.cat.dragOffX = 0;
    this.cat.dragOffY = 0;
    this.cat.x = x;
    this.cat.y = y;
    this._enterState("dangle");
  }

  endDrag() {
    if (!this.cat.dragging) return;
    this.cat.dragging = false;
    const speed = Math.hypot(this.pointer.vx, this.pointer.vy);
    this.cat.falling = true;
    this.cat.flung = speed > 420;
    this.cat.vx = clamp(this.pointer.vx * 0.52, -780, 780);
    this.cat.vy = clamp(this.pointer.vy * 0.42, -520, 480);
    if (Math.abs(this.cat.vx) > 25) {
      this.cat.facing = this.cat.vx >= 0 ? 1 : -1;
    }
    this._enterState(this.cat.flung ? "flung" : "fall");
  }

  // —— 命中测试（用于动态穿透与右键菜单） ——
  getCatBox() {
    const h = this.getCatVisualHeight();
    const w = this.getCatVisualWidth();
    const meta = ACTION_META[this.cat.state] || ACTION_META.idle;
    const top = meta.anchor === "top" ? this.cat.y : this.cat.y - h;
    return {
      x: this.cat.x - w * 0.5,
      y: top - this.cat.jumpArcY,
      w,
      h,
    };
  }

  hitTestCat(px, py, pad = 6) {
    if (this.isRenderSuppressed()) return false;
    const b = this.getCatBox();
    let maxBottom = b.y + b.h + pad;
    if (!this.cat.dragging && !this.cat.falling && !this.cat.climbPhase) {
      const band = this.getLedgeBand();
      maxBottom = Math.min(maxBottom, band.y - (band.isWindow ? 2 : 1));
    }
    return px >= b.x - pad && px <= b.x + b.w + pad && py >= b.y - pad && py <= maxBottom;
  }

  hitTestGarden(px, py) {
    if (this.isRenderSuppressed()) return null;
    const band = this.getLedgeBand();
    const g = this.getActiveGarden();
    if (!g) return null;
    // 检查是否被上层窗口遮挡
    for (const o of this.getOccludingRects()) {
      if (px >= o.x && px <= o.x + o.w && py >= o.y && py <= o.y + o.h) {
        return null;
      }
    }
    const maxPlantH = Math.max(42, 48 * this.config.plantScale);
    // 严格停留在窗口顶沿/任务栏顶沿之上，绝不向下侵入窗口标题栏或关闭按钮区域
    const maxY = band.isWindow ? band.y - 3 : band.y - 2;
    if (px < band.x0 || px > band.x1 || py < band.y - maxPlantH || py > maxY) {
      return null;
    }
    // 优先命中某朵具体花
    let bestIdx = -1;
    let bestDist = 26 * Math.max(0.9, this.config.plantScale);
    for (let i = 0; i < g.plants.length; i++) {
      const fx = this.plantWorldX(g, i);
      const d = Math.abs(px - fx);
      if (d < bestDist && py >= band.y - maxPlantH && py <= maxY) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const u = clamp((px - band.plantX0) / Math.max(1, band.plantBandW), 0.03, 0.97);
    if (bestIdx >= 0) {
      return { kind: "plant", index: bestIdx, plant: g.plants[bestIdx], u };
    }
    // 否则命中可见苔藓草坪带（贴合草坪高度，不向下溢出）
    const lawnBandH = Math.max(14, this.getLawnHeightPx() + 4);
    if (py >= band.y - lawnBandH && py <= maxY) {
      return { kind: "lawn", index: -1, u };
    }
    return null;
  }

  // —— 主模拟步进 ——
  step(dtRaw) {
    const dt = clamp(Number(dtRaw) || 0, 0, 0.06);
    if (dt <= 0 || this.isRenderSuppressed()) return;
    this.t += dt;
    this.swayT += dt;

    const g = this._ensureGarden(this.targetWin);
    this._advanceGarden(g, dt);
    this._updateButterflies(g, dt);
    this._updateCat(g, dt);
    this._updateParticles(g, dt);
    this._updateBadges(dt);
    this._updateGaze();
  }

  _advanceGarden(g, dt) {
    const soak = this.t < g.graceUntil;
    for (const p of g.plants) {
      if (!soak && p.water > 0) {
        p.water = Math.max(0, p.water - dt / WATER_LIFE_SEC);
      }
      if (p.water > THIRST_LINE && p.stage < 2) {
        p.grow += dt / GROW_TIME_SEC;
        if (p.grow >= 1.0) {
          p.grow = 0;
          p.stage += 1;
          p.pop = 1.0;
          if (this.config.planMode) {
            this._commitCustomPlan(g);
          }
        }
      }
      if (p.pop > 0) p.pop = Math.max(0, p.pop - dt / 0.42);
      if (p.wet > 0) p.wet = Math.max(0, p.wet - dt / 2.4);
    }
  }

  _thirstiestPlant(g) {
    let bestGrow = -1;
    let lowGrow = 0.55;
    for (let i = 0; i < g.plants.length; i++) {
      if (g.plants[i].stage < 2 && g.plants[i].water < lowGrow) {
        lowGrow = g.plants[i].water;
        bestGrow = i;
      }
    }
    if (bestGrow >= 0) return bestGrow;
    let best = -1;
    let low = THIRST_LINE;
    for (let i = 0; i < g.plants.length; i++) {
      if (g.plants[i].water < low) {
        low = g.plants[i].water;
        best = i;
      }
    }
    return best;
  }

  _startWaterJob(plantIdx) {
    const g = this.getActiveGarden();
    if (!g || plantIdx < 0 || plantIdx >= g.plants.length) return false;
    const px = this.plantWorldX(g, plantIdx);
    let kind = Math.floor(this.rng() * WATER_ACTIONS.length);
    if (kind === this.cat.lastWaterKind) kind = (kind + 1) % WATER_ACTIONS.length;
    this.cat.lastWaterKind = kind;
    const action = WATER_ACTIONS[kind];
    const frac = waterSpoutFrac(action);
    const spoutDx = (frac.fx - 0.5) * this.getCatVisualWidth();
    const band = this.getLedgeBand();
    // 猫站花左侧面向右倒水（如靠左太近则站右侧面向左镜像倒水）
    let standX = px - spoutDx;
    let facing = 1;
    if (standX < band.catMinX) {
      standX = px + spoutDx;
      facing = -1;
    }
    standX = clamp(standX, band.catMinX, band.catMaxX);
    this.cat.job = {
      type: "water",
      plantIdx,
      targetX: standX,
      waterAction: action,
      facing,
      started: false,
      doneWatered: false,
    };
    return true;
  }

  _startTendJob(g) {
    if (!g || !g.plants.length) return false;
    const idx = Math.floor(this.rng() * g.plants.length);
    const px = this.plantWorldX(g, idx);
    const side = this.cat.x <= px ? 1 : -1;
    const band = this.getLedgeBand();
    const targetX = clamp(px - side * this.getCatVisualWidth() * 0.42, band.catMinX, band.catMaxX);
    this.cat.job = { type: "tend", plantIdx: idx, targetX, facing: side, started: false };
    return true;
  }

  _spawnButterfly(g, force = false) {
    if (this.butterflies.length >= 2) return false;
    const candidates = [];
    for (let i = 0; i < g.plants.length; i++) {
      if (force || g.plants[i].stage >= 2) candidates.push(i);
    }
    if (!candidates.length) return false;
    const pi = candidates[Math.floor(this.rng() * candidates.length)];
    const band = this.getLedgeBand();
    const hx = this.plantWorldX(g, pi);
    const hy = band.y - (34 + 22 * this.config.plantScale + this.rng() * 14);
    this.butterflies.push({
      id: Math.floor(this.t * 1000) + this.butterflies.length,
      kind: Math.floor(this.rng() * 4),
      plantIdx: pi,
      hx,
      hy,
      px: hx,
      py: hy,
      t: 0,
      life: 13 + this.rng() * 8,
      seed: this.rng() * 6.28,
      dodge: 0,
      flee: 0,
      grab: 0,
      caught: false,
      lastDodge: -10,
      wingPhase: this.rng() * 6.28,
      alpha: 0,
      scale: 0.86,
    });
    return true;
  }

  _updateButterflies(g, dt) {
    const hasBloom = g.plants.some((p) => p.stage >= 2);
    if (hasBloom && this.butterflies.length === 0 && this.t >= this.nextBflyAt) {
      this._spawnButterfly(g, false);
      this.nextBflyAt = this.t + 16 + this.rng() * 18;
    }

    const band = this.getLedgeBand();
    for (let i = this.butterflies.length - 1; i >= 0; i--) {
      const b = this.butterflies[i];
      b.t += dt;
      b.wingPhase += dt * (b.flee > 0 ? 22 : 13);
      if (b.plantIdx < g.plants.length) {
        b.hx = this.plantWorldX(g, b.plantIdx);
        b.hy = band.y - (34 + 22 * this.config.plantScale);
      }

      let up = 0;
      let side = 0;
      let alpha = 1;
      let scale = 1;
      if (b.caught) {
        b.grab = Math.max(0, b.grab - dt / 0.28);
        scale = 0.45 + 0.55 * b.grab;
        alpha = b.grab;
        if (b.grab <= 0.01) {
          this.butterflies.splice(i, 1);
          this.nextBflyAt = this.t + 14 + this.rng() * 16;
          continue;
        }
      } else if (b.flee > 0) {
        b.flee = Math.min(1, b.flee + dt / 1.15);
        const e = b.flee * b.flee;
        up = 150 * e;
        side = (b.seed > 3 ? 1 : -1) * 72 * e;
        alpha = 1 - e * 0.96;
        if (b.flee >= 1) {
          this.butterflies.splice(i, 1);
          this.nextBflyAt = this.t + 14 + this.rng() * 18;
          continue;
        }
      } else if (b.t >= b.life) {
        b.flee = 0.001;
      } else {
        // 猫凑近时轻巧往上窜躲开
        if (
          this.t - b.lastDodge > 2.4 &&
          Math.abs(b.px - this.cat.x) < 56 &&
          b.py > this.cat.y - this.getCatVisualHeight() - 32
        ) {
          b.lastDodge = this.t;
          b.dodge = Math.max(b.dodge, 24);
        }
      }

      if (!b.caught && b.flee <= 0 && b.t < 0.55) {
        const k = b.t / 0.55;
        const s = k * k * (3 - 2 * k);
        alpha = Math.min(alpha, s);
        scale *= 0.86 + 0.14 * s;
      }

      const ox = 28 * Math.sin(b.t * 0.85 + b.seed) + 10 * Math.sin(b.t * 2.3 + b.seed * 2.7);
      const oy = 8 * Math.sin(b.t * 1.55 + b.seed) + 3.5 * Math.sin(b.t * 3.4 + b.seed * 1.3);
      b.dodge *= Math.max(0, 1 - dt * 1.6);
      b.px = b.hx + ox + side;
      b.py = b.hy + oy - b.dodge - up;
      b.alpha = alpha;
      b.scale = scale;
    }
  }

  _enterState(nextState) {
    if (this.cat.state === nextState) return;
    this.cat.state = nextState;
    this.cat.frame = 0;
    this.cat.frameAcc = 0;
    this.cat.stateTimer = 0;
    this.cat.jumpArcY = 0;
    if (nextState !== "water" && nextState !== "tailcan" && nextState !== "pee") {
      this.cat.pourFront = false;
    }
  }

  _advanceAnim(dt) {
    const meta = ACTION_META[this.cat.state] || ACTION_META.idle;
    this.cat.stateTimer += dt;
    this.cat.frameAcc += dt * 1000;
    let finished = false;
    while (this.cat.frameAcc >= meta.ms) {
      this.cat.frameAcc -= meta.ms;
      if (this.cat.frame + 1 < meta.frames) {
        this.cat.frame += 1;
      } else if (meta.loop) {
        this.cat.frame = 0;
      } else {
        finished = true;
        break;
      }
    }
    return finished;
  }

  _updateCat(g, dt) {
    const c = this.cat;
    const band = this.getLedgeBand();

    // 1. 拖拽拎起中（带角速度摆动与 swing 帧选择）
    if (c.dragging) {
      const targetAngle = clamp(-this.pointer.vx * 0.00075, -0.58, 0.58);
      c.swingOmega += (targetAngle - c.swingAngle) * 32 * dt;
      c.swingOmega *= Math.exp(-7 * dt);
      c.swingAngle = clamp(c.swingAngle + c.swingOmega * dt, -0.68, 0.68);
      const absA = Math.abs(c.swingAngle);
      if (absA > 0.14) {
        if (c.state !== "swing") this._enterState("swing");
        c.facing = c.swingAngle >= 0 ? 1 : -1;
        c.frame = absA > 0.45 ? 3 : absA > 0.30 ? 2 : absA > 0.20 ? 1 : 0;
      } else {
        if (c.state !== "dangle") this._enterState("dangle");
        this._advanceAnim(dt);
      }
      return;
    }

    // 2. 下落 / 甩飞物理
    if (c.falling) {
      this._advanceAnim(dt);
      c.vy += 1550 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.vx *= Math.exp(-0.8 * dt);

      // 碰左右屏边反弹
      if (c.x < 28) { c.x = 28; c.vx = Math.abs(c.vx) * 0.45; }
      if (c.x > this.screenW - 28) { c.x = this.screenW - 28; c.vx = -Math.abs(c.vx) * 0.45; }

      // 下坠过程中如果经过某个可见窗口顶沿，稳稳接住落到那个窗台上！
      if (c.vy > 0) {
        for (const w of this.windows) {
          if (!this._isEligibleWindow(w)) continue;
          const wb = this.getLedgeBand(w);
          if (c.x >= wb.x0 && c.x <= wb.x1 && c.y >= wb.y - 6 && c.y <= wb.y + 34) {
            this.targetWin = w;
            this.targetId = w.id;
            this._ensureGarden(w);
            c.y = wb.y;
            c.vx = 0;
            c.vy = 0;
            c.falling = false;
            c.flung = false;
            this._enterState("land");
            return;
          }
        }
      }

      // 落到桌面底 / 任务栏顶
      const floorY = this.getFloorY();
      if (c.y >= floorY) {
        c.y = floorY;
        c.vx = 0;
        c.vy = 0;
        c.falling = false;
        c.flung = false;
        this._enterState("land");
        // 若当前存在窗台且落点在窗台下方，规划 2.4 秒后自己走过去贴窗壁爬回家！
        if (this.targetWin && floorY > band.y + 24) {
          c.goHomeAt = this.t + 2.4;
        }
      }
      return;
    }

    // 3. 落地缓冲动画
    if (c.state === "land") {
      if (this._advanceAnim(dt)) {
        this._enterState("rest");
      }
      return;
    }

    // 4. 贴着窗口外侧壁一路爬回窗台（walk -> leap -> wall -> ledge）
    if (c.climbPhase) {
      this._stepClimbChain(dt);
      return;
    }

    // 检查是否从桌面底部出发爬回窗台
    if (c.goHomeAt > 0 && this.t >= c.goHomeAt && this.targetWin) {
      c.goHomeAt = 0;
      const win = this.targetWin;
      const distLeft = Math.abs(c.x - win.x);
      const distRight = Math.abs(c.x - (win.x + win.w));
      const primarySide = distLeft <= distRight ? -1 : 1;
      const sides = [primarySide, -primarySide];
      let chosen = null;
      for (const side of sides) {
        const wallX = side < 0 ? win.x - 6 : win.x + win.w + 6;
        if (wallX >= 18 && wallX <= this.screenW - 18) {
          chosen = { side, wallX };
          break;
        }
      }
      if (chosen) {
        c.climbPhase = "walk";
        c.climbWinId = win.id;
        c.climbSide = chosen.side;
        c.climbWallX = chosen.wallX;
        c.climbBottomY = this.getFloorY();
        c.climbTopY = this.getLedgeBand(win).y;
        this._enterState("crawl");
        return;
      }
      // 若窗口两侧都紧贴屏边无法走外侧爬墙，直接稳稳回到窗台
      c.x = clamp(c.x, band.catMinX, band.catMaxX);
      c.y = band.y;
      c.job = null;
      this._enterState("climb");
      return;
    }

    // 硬性窗台边界不变量：只要猫在窗台上（非拖拽/下落/爬墙/桌面暂留等待爬回），绝不越出窗口左右沿一步
    const onWindowLedge = Boolean(this.targetWin) && c.goHomeAt === 0 && Math.abs(c.y - band.y) <= 12;
    if (onWindowLedge) {
      c.x = clamp(c.x, band.catMinX, band.catMaxX);
      c.y = band.y;
    }

    // 5. 鼠标悬停被摸（停在猫身上 0.3s → 立即停下蹭头眯眼，不打断浇水/爬墙）
    const busyAnim = ["water", "tailcan", "pee", "tend", "climb", "swat", "pounce", "reach", "jump"].includes(c.state);
    const pointerOnCat = this.hitTestCat(this.pointer.x, this.pointer.y, 4);
    if (pointerOnCat && !busyAnim) {
      c.hoverSec += dt;
      c.job = null;
      if (c.hoverSec >= 0.28) {
        if (!c.petting) {
          c.petting = true;
          c.petSwitchAt = this.t + 1.6 + this.rng() * 0.9;
          this._enterState(c.petAlt % 2 === 0 ? "pet1" : "pet2");
          c.petAlt += 1;
          this._spawnHeart(c.x, c.y - this.getCatVisualHeight() * 0.85);
        } else if (this.t >= c.petSwitchAt) {
          c.petSwitchAt = this.t + 1.6 + this.rng() * 0.9;
          this._enterState(c.petAlt % 2 === 0 ? "pet1" : "pet2");
          c.petAlt += 1;
          this._spawnHeart(c.x, c.y - this.getCatVisualHeight() * 0.85);
        }
        this._advanceAnim(dt);
        return;
      }
      if (c.state !== "idle") this._enterState("idle");
      this._advanceAnim(dt);
      return;
    } else if (c.petting && !pointerOnCat) {
      c.hoverSec = 0;
      c.petting = false;
      this._enterState("idle");
    } else if (!pointerOnCat) {
      c.hoverSec = 0;
    }

    // 6. 趴睡中（干活累了睡 9~16s）
    if (c.state === "sleep") {
      this._advanceAnim(dt);
      if (this.t >= c.sleepUntil) {
        c.workFatigue = 0;
        this._enterState("idle");
      }
      return;
    }

    // 7. 单次动作播放完回归 idle（climb / jump / swat / pounce / reach / tend / water）
    if (c.state === "climb") {
      if (this._advanceAnim(dt)) this._enterState("idle");
      return;
    }

    // 8. 正在执行园艺/追蝶任务
    if (c.job) {
      this._stepJob(g, band, dt);
      if (onWindowLedge) {
        c.x = clamp(c.x, band.catMinX, band.catMaxX);
      }
      return;
    }

    // 9. 空闲待机：挑选下一个自然行为（优先追蝴蝶 → 浇渴花 → 睡一觉 → 松土照料 → 悠闲散步）
    this._advanceAnim(dt);
    if (c.state === "idle" && c.stateTimer >= 1.6 + this.rng() * 2.2) {
      // 9a. 看见活蝴蝶？去追去扑！
      const bflyIdx = this.butterflies.findIndex((b) => !b.caught && b.flee <= 0 && b.t > 0.6);
      if (bflyIdx >= 0 && this.rng() < 0.62) {
        const b = this.butterflies[bflyIdx];
        c.job = {
          type: "butterfly",
          bflyId: b.id,
          targetX: clamp(b.px, band.catMinX, band.catMaxX),
          phase: "approach",
        };
        return;
      }
      // 9b. 有花缺水？立刻去浇水！
      const thirsty = this._thirstiestPlant(g);
      if (thirsty >= 0) {
        this._startWaterJob(thirsty);
        return;
      }
      // 9c. 干活多了趴下睡一觉
      if (c.workFatigue >= 3 && this.rng() < 0.55) {
        c.sleepUntil = this.t + 9 + this.rng() * 7;
        this._enterState("sleep");
        return;
      }
      // 9d. 偶尔照料松土或散步
      const roll = this.rng();
      if (roll < 0.34 && g.plants.length > 0) {
        this._startTendJob(g);
      } else if (roll < 0.78) {
        const tx = band.catMinX + this.rng() * Math.max(10, band.catMaxX - band.catMinX);
        c.job = { type: "patrol", targetX: tx };
      } else {
        this._enterState("rest");
      }
    } else if (c.state === "rest" && c.stateTimer >= 2.8) {
      this._enterState("idle");
    }
  }

  _stepClimbChain(dt) {
    const c = this.cat;
    const win = this.windows.find((w) => w.id === c.climbWinId) || this.targetWin;
    if (!win) {
      c.climbPhase = null;
      this._enterState("idle");
      return;
    }
    const band = this.getLedgeBand(win);
    // 窗口移动时实时重贴合侧壁坐标！
    c.climbWallX = c.climbSide < 0 ? win.x - 6 : win.x + win.w + 6;
    c.climbTopY = band.y;

    if (c.climbPhase === "walk") {
      this._advanceAnim(dt);
      const dx = c.climbWallX - c.x;
      c.facing = dx >= 0 ? 1 : -1;
      const step = 88 * dt;
      if (Math.abs(dx) <= step + 2) {
        c.x = c.climbWallX;
        c.climbPhase = "leap";
        c.facing = -c.climbSide; // 面向窗口侧壁
        this._enterState("leap");
      } else {
        c.x += Math.sign(dx) * step;
      }
    } else if (c.climbPhase === "leap") {
      c.x = c.climbWallX;
      c.y = Math.max(c.climbTopY + 12, c.y - 42 * dt);
      if (this._advanceAnim(dt)) {
        c.climbPhase = "wall";
        this._enterState("wall");
      }
    } else if (c.climbPhase === "wall") {
      this._advanceAnim(dt);
      c.x = c.climbWallX;
      c.y -= 105 * dt;
      if (c.y <= c.climbTopY + 16) {
        c.y = c.climbTopY + 14;
        c.climbPhase = "ledge";
        this._enterState("ledge");
      }
    } else if (c.climbPhase === "ledge") {
      const targetX = c.climbSide < 0 ? band.catMinX + 8 : band.catMaxX - 8;
      c.x += (targetX - c.x) * Math.min(1, dt * 6);
      c.y += (c.climbTopY - c.y) * Math.min(1, dt * 8);
      if (this._advanceAnim(dt)) {
        c.x = clamp(targetX, band.catMinX, band.catMaxX);
        c.y = c.climbTopY;
        c.climbPhase = null;
        c.climbWinId = null;
        this._enterState("idle");
      }
    }
  }

  _stepJob(g, band, dt) {
    const c = this.cat;
    const job = c.job;
    // 窗口缩放或切窗后，任何移动目标实时钳制在当前窗台安全范围内
    const clampToBand = (x) => clamp(x, band.catMinX, band.catMaxX);
    if (Number.isFinite(job.targetX) && (band.isWindow || Math.abs(c.y - band.y) <= 12)) {
      job.targetX = clampToBand(job.targetX);
    }

    if (job.type === "patrol") {
      if (c.state !== "crawl") this._enterState("crawl");
      this._advanceAnim(dt);
      const dx = job.targetX - c.x;
      c.facing = dx >= 0 ? 1 : -1;
      const speed = 64 * dt;
      if (Math.abs(dx) <= speed + 1.5) {
        c.x = clampToBand(job.targetX);
        c.job = null;
        this._enterState("idle");
      } else {
        const nextX = c.x + Math.sign(dx) * speed;
        c.x = band.isWindow ? clampToBand(nextX) : nextX;
      }
      return;
    }

    if (job.type === "water") {
      if (!job.started) {
        if (c.state !== "crawl") this._enterState("crawl");
        this._advanceAnim(dt);
        const dx = job.targetX - c.x;
        c.facing = dx >= 0 ? 1 : -1;
        const speed = 68 * dt;
        if (Math.abs(dx) <= speed + 2) {
          c.x = clampToBand(job.targetX);
          c.facing = job.facing;
          job.started = true;
          c.pourFront = true;
          this._enterState(job.waterAction);
        } else {
          const nextX = c.x + Math.sign(dx) * speed;
          c.x = band.isWindow ? clampToBand(nextX) : nextX;
        }
        return;
      }
      const done = this._advanceAnim(dt);
      // 在倒水关键帧持续从壶嘴/爪尖向下滴水
      const pouring =
        (c.state === "water" && c.frame >= 2 && c.frame <= 4) ||
        (c.state === "tailcan" && c.frame >= 2 && c.frame <= 3) ||
        (c.state === "pee" && c.frame >= 1 && c.frame <= 2);
      if (pouring && job.plantIdx >= 0 && job.plantIdx < g.plants.length) {
        this.waterDropAcc += dt;
        const px = this.plantWorldX(g, job.plantIdx);
        const frac = waterSpoutFrac(c.state);
        const spoutX = c.x + c.facing * (frac.fx - 0.5) * this.getCatVisualWidth();
        const spoutY = c.y - frac.fu * this.getCatVisualHeight();
        while (this.waterDropAcc >= 0.022) {
          this.waterDropAcc -= 0.022;
          this.particles.push({
            kind: 0,
            x: spoutX + (this.rng() - 0.5) * 3,
            y: spoutY,
            vx: (px - spoutX) * 2.4 + (this.rng() - 0.5) * 14,
            vy: 85,
            targetY: band.y,
            life: 2.0,
            maxLife: 2.0,
            color: c.state === "pee" ? "#FFE066" : "#7FD8FF",
          });
        }
      }
      if (done) {
        if (!job.doneWatered && job.plantIdx >= 0 && job.plantIdx < g.plants.length) {
          job.doneWatered = true;
          const p = g.plants[job.plantIdx];
          p.water = 1.0;
          p.wet = 1.0;
          if (p.stage < 2) {
            p.grow += 0.55;
            if (p.grow >= 1.0) {
              p.grow = 0;
              p.stage += 1;
              p.pop = 1.0;
            }
          } else {
            p.pop = 0.65;
          }
          const px = this.plantWorldX(g, job.plantIdx);
          this._spawnSplash(px, band.y - 12 * this.config.plantScale, 8);
          c.workFatigue += 1;
        }
        c.pourFront = false;
        c.job = null;
        this._enterState("idle");
      }
      return;
    }

    if (job.type === "tend") {
      if (!job.started) {
        if (c.state !== "crawl") this._enterState("crawl");
        this._advanceAnim(dt);
        const dx = job.targetX - c.x;
        c.facing = dx >= 0 ? 1 : -1;
        const speed = 64 * dt;
        if (Math.abs(dx) <= speed + 2) {
          c.x = clampToBand(job.targetX);
          c.facing = job.facing;
          job.started = true;
          this._enterState("tend");
        } else {
          const nextX = c.x + Math.sign(dx) * speed;
          c.x = band.isWindow ? clampToBand(nextX) : nextX;
        }
        return;
      }
      if (this._advanceAnim(dt)) {
        if (job.plantIdx >= 0 && job.plantIdx < g.plants.length) {
          g.plants[job.plantIdx].pop = 0.7;
        }
        c.workFatigue += 0.6;
        c.job = null;
        this._enterState("idle");
      }
      return;
    }

    if (job.type === "butterfly") {
      const b = this.butterflies.find((it) => it.id === job.bflyId && !it.caught && it.flee <= 0);
      if (!b) {
        c.job = null;
        c.jumpArcY = 0;
        this._enterState("idle");
        return;
      }
      if (job.phase === "approach") {
        if (c.state !== "crawl") this._enterState("crawl");
        this._advanceAnim(dt);
        const tx = clamp(b.px - (c.x < b.px ? 26 : -26), band.catMinX, band.catMaxX);
        const dx = tx - c.x;
        c.facing = dx >= 0 ? 1 : -1;
        const speed = 82 * dt;
        if (Math.abs(dx) <= speed + 4) {
          job.phase = "stalk";
          job.stalkUntil = this.t + 0.85 + this.rng() * 0.55;
          c.facing = b.px >= c.x ? 1 : -1;
          this._enterState("stalk");
        } else {
          const nextX = c.x + Math.sign(dx) * speed;
          c.x = band.isWindow ? clampToBand(nextX) : nextX;
        }
      } else if (job.phase === "stalk") {
        this._advanceAnim(dt);
        c.facing = b.px >= c.x ? 1 : -1;
        if (this.t >= job.stalkUntil) {
          job.phase = "strike";
          const act = BFLY_ACTIONS[Math.floor(this.rng() * BFLY_ACTIONS.length)];
          this._enterState(act);
        }
      } else if (job.phase === "strike") {
        const done = this._advanceAnim(dt);
        if (c.state === "jump") {
          const prog = clamp(c.stateTimer / (7 * 0.135), 0, 1);
          c.jumpArcY = Math.sin(prog * Math.PI) * 34 * this.config.catScale;
        }
        if (c.frame === 2 && !job.triedCatch) {
          job.triedCatch = true;
          if (Math.abs(b.px - c.x) < 62 && this.rng() < 0.55) {
            b.caught = true;
            b.grab = 1.0;
            this._spawnSparkleBurst(b.px, b.py, 7, true);
          } else {
            b.dodge = 28;
          }
        }
        if (done) {
          c.jumpArcY = 0;
          c.job = null;
          this._enterState("idle");
        }
      }
    }
  }

  _spawnSplash(x, y, n) {
    for (let i = 0; i < n; i++) {
      this.particles.push({
        kind: 1,
        x: x + (this.rng() - 0.5) * 6,
        y: y - this.rng() * 3,
        vx: (this.rng() - 0.5) * 72,
        vy: -(36 + this.rng() * 56),
        life: 0.36 + this.rng() * 0.14,
        maxLife: 0.5,
        color: "#A9E8FF",
      });
    }
  }

  _spawnSparkleBurst(x, y, n, golden = false) {
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / Math.max(1, n) + this.rng() * 0.4;
      const sp = 28 + this.rng() * 44;
      this.particles.push({
        kind: 2,
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 24,
        life: 0.55 + this.rng() * 0.25,
        maxLife: 0.8,
        color: golden ? "#FFE066" : "#7BDFF2",
      });
    }
  }

  _spawnHeart(x, y) {
    this.particles.push({
      kind: 3,
      x: x + (this.rng() - 0.5) * 14,
      y,
      vx: (this.rng() - 0.5) * 16,
      vy: -32,
      life: 0.95,
      maxLife: 0.95,
      color: "#FF85A1",
    });
  }

  _updateParticles(g, dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      if (p.kind === 0) {
        p.vy += 900 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        if (p.y >= p.targetY || p.life <= 0) {
          this._spawnSplash(p.x, p.targetY - 2, 3);
          this.particles.splice(i, 1);
        }
      } else if (p.kind === 3) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        if (p.life <= 0) this.particles.splice(i, 1);
      } else {
        p.vy += (p.kind === 1 ? 420 : 120) * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        if (p.life <= 0) this.particles.splice(i, 1);
      }
    }
    if (this.particles.length > 200) {
      this.particles.splice(0, this.particles.length - 200);
    }
  }

  _updateBadges(dt) {
    for (let i = this.badges.length - 1; i >= 0; i--) {
      const b = this.badges[i];
      b.y -= 18 * dt;
      b.life -= dt;
      if (b.life <= 0) this.badges.splice(i, 1);
    }
  }

  _updateGaze() {
    if (this.pointer.x < -1e5) {
      this.cat.gazeX *= 0.9;
      this.cat.gazeY *= 0.9;
      return;
    }
    const eyeY = this.cat.y - this.getCatVisualHeight() * 0.56;
    const dx = this.pointer.x - this.cat.x;
    const dy = this.pointer.y - eyeY;
    const d = Math.hypot(dx, dy) + 1;
    const reach = clamp(d / 180, 0, 1);
    const tx = (dx / d) * reach;
    const ty = (dy / d) * reach;
    this.cat.gazeX += (tx - this.cat.gazeX) * 0.25;
    this.cat.gazeY += (ty - this.cat.gazeY) * 0.25;
  }

  getTargetFps() {
    if (this.isRenderSuppressed()) return 0;
    if (this.t < this._windowDragUntil) return 60;
    const c = this.cat;
    if (
      c.dragging ||
      c.falling ||
      c.climbPhase ||
      this.particles.length > 0 ||
      this.butterflies.length > 0 ||
      c.state === "crawl" ||
      c.state === "water" ||
      c.state === "tailcan" ||
      c.state === "pee" ||
      c.state === "jump"
    ) {
      return 60;
    }
    return 24;
  }
}
