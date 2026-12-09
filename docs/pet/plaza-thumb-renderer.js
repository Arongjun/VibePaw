// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 工坊广场缩略图引擎（方案 B+）：
 * - 整个生命周期只创建 1 个共享离屏 WebGL2 canvas + 1 个 `live3d-custom` 场景控制器，
 *   每张卡片热切 `setBlueprint` 后用 `renderSnapshotFrame` 出一帧，永远不会撞上浏览器 16 个 WebGL 上下文上限；
 * - 三级缓存：L1 内存 LRU → L2 IndexedDB 持久化 → L3 串行优先级渲染队列（含同 key 并发去重与 AbortSignal 取消）；
 * - 无 WebGL / context lost / IndexedDB 不可用时全部静默降级，输出暖纸感 SVG 占位图，不白屏、不抛未捕获异常。
 *
 * 测试钩子（均可选，默认零配置走浏览器真实能力）：
 * - `_renderWebGL(blueprint, opts)`：整体替换 WebGL 渲染，返回 dataUrl 字符串或 `{ dataUrl }`；
 * - `_createCanvas()` / `_createLive(canvas, bp, { context, antialias })`：替换共享 canvas 与场景控制器工厂；
 * - `_indexedDB`：替换 `globalThis.indexedDB`（传 `null` 表示禁用）；
 * - `_IntersectionObserver`：替换 `globalThis.IntersectionObserver`（传 `null` 表示禁用）。
 */

import { normalizePetBlueprint } from "./pet-blueprint.js";

export const PLAZA_THUMB_RENDERER_VERSION = "v2-p2-1";

const IDB_STORE = "thumbs";
const IDB_OPEN_TIMEOUT_MS = 3000;
const HERO_ANGLE_DEG = -16;
const HERO_FILL = 0.95;
const OBSERVE_PRIORITY = 10;
const MAX_KEY_PART = 160;

function makeAbortError(message = "Thumbnail request aborted") {
  if (typeof DOMException === "function") {
    try {
      return new DOMException(message, "AbortError");
    } catch {}
  }
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

function keyPart(value, fallback) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string") {
    const t = value.trim();
    if (t) return t.slice(0, MAX_KEY_PART);
  }
  return fallback;
}

function blueprintFingerprint(blueprint) {
  try {
    const s = typeof blueprint === "string" ? blueprint : JSON.stringify(blueprint ?? null);
    return `h${fnv1a(String(s))}`;
  } catch {
    return "h0";
  }
}

/** 归一化缓存键：`${rendererVersion}:${id}:${contentHash}`，缺 id / contentHash 时安全兜底。 */
export function buildPlazaThumbCacheKey(rendererVersion, id, contentHash, blueprint) {
  const v = keyPart(rendererVersion, PLAZA_THUMB_RENDERER_VERSION);
  const i = keyPart(id, "anon");
  const h = keyPart(contentHash, blueprintFingerprint(blueprint));
  return `${v}:${i}:${h}`;
}

function safeNormalize(blueprint) {
  try {
    return normalizePetBlueprint(blueprint, { strictAgent: false });
  } catch {
    try {
      return normalizePetBlueprint(null);
    } catch {
      return null;
    }
  }
}

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
function safeHex(v, fallback) {
  return typeof v === "string" && HEX_RE.test(v.trim()) ? v.trim() : fallback;
}

/** 暖纸感矢量 SVG 占位缩略图（含角色主/辅配色与柔和轮廓）。 */
export function buildPlazaFallbackSvg(blueprint, px = 512) {
  const bp = blueprint && typeof blueprint === "object" ? blueprint : {};
  const c = bp.colors || {};
  const primary = safeHex(c.primary, "#f7c873");
  const secondary = safeHex(c.secondary, "#fff9ec");
  const accent = safeHex(c.accent, "#e8883c");
  const outline = safeHex(c.outline, "#2b211a");
  const eye = safeHex(c.eye, "#221812");
  const cheek = safeHex(c.cheek, "#ff8c82");
  const ears = bp.parts?.ears || "cat";
  let earSvg = "";
  if (ears === "bunny" || ears === "lop") {
    earSvg = ears === "lop"
      ? `<ellipse cx="170" cy="230" rx="34" ry="70" transform="rotate(28 170 230)"/><ellipse cx="342" cy="230" rx="34" ry="70" transform="rotate(-28 342 230)"/>`
      : `<ellipse cx="206" cy="112" rx="28" ry="74" transform="rotate(-10 206 112)"/><ellipse cx="306" cy="112" rx="28" ry="74" transform="rotate(10 306 112)"/>`;
  } else if (ears === "bear" || ears === "panda" || ears === "mouse" || ears === "capy" || ears === "puppy") {
    earSvg = `<circle cx="172" cy="150" r="40"/><circle cx="340" cy="150" r="40"/>`;
  } else if (ears !== "none" && ears !== "antenna" && ears !== "sprout") {
    earSvg = `<path d="M160 200 L180 104 L246 164 Z"/><path d="M352 200 L332 104 L266 164 Z"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 512 512">`
    + `<defs><radialGradient id="p" cx="50%" cy="38%" r="70%"><stop offset="0" stop-color="#fffaf0"/><stop offset="1" stop-color="#f3e4c8"/></radialGradient>`
    + `<radialGradient id="g" cx="40%" cy="32%" r="75%"><stop offset="0" stop-color="#ffffff" stop-opacity="0.55"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>`
    + `<rect width="512" height="512" rx="48" fill="url(#p)"/>`
    + `<ellipse cx="256" cy="448" rx="138" ry="22" fill="#d9c29a" opacity="0.55"/>`
    + `<g fill="${primary}" stroke="${outline}" stroke-width="10" stroke-linejoin="round">${earSvg}</g>`
    + `<ellipse cx="256" cy="360" rx="112" ry="92" fill="${primary}" stroke="${outline}" stroke-width="10"/>`
    + `<ellipse cx="256" cy="376" rx="62" ry="56" fill="${secondary}"/>`
    + `<ellipse cx="256" cy="230" rx="128" ry="106" fill="${primary}" stroke="${outline}" stroke-width="10"/>`
    + `<ellipse cx="256" cy="262" rx="74" ry="52" fill="${secondary}"/>`
    + `<ellipse cx="256" cy="230" rx="128" ry="106" fill="url(#g)"/>`
    + `<circle cx="212" cy="228" r="14" fill="${eye}"/><circle cx="300" cy="228" r="14" fill="${eye}"/>`
    + `<circle cx="216" cy="223" r="4.5" fill="#fff"/><circle cx="304" cy="223" r="4.5" fill="#fff"/>`
    + `<ellipse cx="176" cy="262" rx="18" ry="10" fill="${cheek}" opacity="0.6"/><ellipse cx="336" cy="262" rx="18" ry="10" fill="${cheek}" opacity="0.6"/>`
    + `<path d="M240 262 Q256 276 272 262" fill="none" stroke="${outline}" stroke-width="7" stroke-linecap="round"/>`
    + `<path d="M232 318 L256 330 L280 318 L280 342 L256 332 L232 342 Z" fill="${accent}" stroke="${outline}" stroke-width="5" stroke-linejoin="round"/>`
    + `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/* ---------------- IndexedDB 持久化层（任何异常都静默降级为 null） ---------------- */

function createIdbLayer(factory, dbName) {
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const done = (db) => {
        if (settled) {
          try { db?.close?.(); } catch {}
          return;
        }
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(db || null);
      };
      try {
        if (!factory || typeof factory.open !== "function") return done(null);
        const req = factory.open(dbName, 1);
        req.onupgradeneeded = () => {
          try {
            const db = req.result;
            if (!db.objectStoreNames?.contains?.(IDB_STORE)) db.createObjectStore(IDB_STORE);
          } catch {}
        };
        req.onsuccess = () => {
          const db = req.result;
          try {
            db.onversionchange = () => {
              try { db.close(); } catch {}
              dbPromise = null;
            };
          } catch {}
          done(db);
        };
        req.onerror = () => done(null);
        req.onblocked = () => done(null);
        timer = setTimeout(() => done(null), IDB_OPEN_TIMEOUT_MS);
        timer?.unref?.();
      } catch {
        done(null);
      }
    });
    return dbPromise;
  }

  function run(mode, fn) {
    return open().then((db) => new Promise((resolve) => {
      if (!db) return resolve(null);
      try {
        const tx = db.transaction(IDB_STORE, mode);
        const store = tx.objectStore(IDB_STORE);
        const req = fn(store);
        let value = null;
        if (req) {
          req.onsuccess = () => { value = req.result ?? null; };
          req.onerror = () => { value = null; };
        }
        tx.oncomplete = () => resolve(value);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch {
        resolve(null);
      }
    })).catch(() => null);
  }

  return {
    get: (key) => run("readonly", (s) => s.get(key)),
    put: (key, record) => run("readwrite", (s) => s.put(record, key)),
    clear: () => run("readwrite", (s) => s.clear()),
    close() {
      const p = dbPromise;
      dbPromise = null;
      p?.then((db) => { try { db?.close?.(); } catch {} }).catch(() => {});
    },
  };
}

/* ---------------- 共享离屏 WebGL2 后端（唯一上下文） ---------------- */

function createSharedWebGLBackend({ px, stats, createCanvas, createLive }) {
  let canvas = null;
  let gl = null;
  let live = null;
  let initPromise = null;
  let unavailable = false;
  let disposed = false;

  const onLost = (event) => {
    try { event?.preventDefault?.(); } catch {}
    stats.activeWebGLContext = false;
  };
  const onRestored = () => {
    if (disposed) return;
    // Three.js 在同一上下文上自行重建 GL 状态，几何与材质在下一帧惰性重新上传
    stats.activeWebGLContext = true;
  };

  async function ensure() {
    if (disposed || unavailable) return null;
    if (live) return live;
    if (!initPromise) {
      initPromise = (async () => {
        let c = null;
        try {
          c = createCanvas();
        } catch {
          c = null;
        }
        if (!c || typeof c.getContext !== "function") {
          unavailable = true;
          return null;
        }
        try {
          c.width = px;
          c.height = px;
        } catch {}
        let ctx = null;
        try {
          ctx = c.getContext("webgl2", {
            alpha: true,
            antialias: true,
            depth: true,
            stencil: true,
            premultipliedAlpha: true,
            preserveDrawingBuffer: true,
            powerPreference: "default",
          });
        } catch {
          ctx = null;
        }
        if (!ctx) {
          unavailable = true;
          return null;
        }
        stats.contextsCreated += 1;
        stats.activeWebGLContext = true;
        try {
          c.addEventListener?.("webglcontextlost", onLost, false);
          c.addEventListener?.("webglcontextrestored", onRestored, false);
        } catch {}
        let ctrl = null;
        try {
          const factory = await createLive();
          ctrl = typeof factory === "function" ? factory(c, null, { context: ctx, antialias: true }) : null;
        } catch {
          ctrl = null;
        }
        if (!ctrl || disposed) {
          try { ctrl?.dispose?.(); } catch {}
          unavailable = true;
          stats.activeWebGLContext = false;
          return null;
        }
        canvas = c;
        gl = ctx;
        live = ctrl;
        return live;
      })();
    }
    return initPromise;
  }

  async function render(bp) {
    const ctrl = await ensure();
    if (!ctrl || !stats.activeWebGLContext) return null;
    if (gl?.isContextLost?.()) {
      stats.activeWebGLContext = false;
      return null;
    }
    ctrl.setBlueprint(bp);
    ctrl.renderSnapshotFrame({
      width: px,
      height: px,
      dpr: 1,
      angleDeg: HERO_ANGLE_DEG,
      showKeyboard: false,
      background: "transparent",
      framing: "hero",
      fill: HERO_FILL,
    });
    if (gl?.isContextLost?.() || !stats.activeWebGLContext) {
      stats.activeWebGLContext = false;
      return null;
    }
    let dataUrl = "";
    try {
      dataUrl = canvas.toDataURL("image/webp", 0.92);
    } catch {
      dataUrl = "";
    }
    if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/webp")) {
      dataUrl = canvas.toDataURL("image/png");
    }
    return { dataUrl, width: canvas.width || px, height: canvas.height || px };
  }

  function dispose() {
    disposed = true;
    if (canvas) {
      try {
        canvas.removeEventListener?.("webglcontextlost", onLost, false);
        canvas.removeEventListener?.("webglcontextrestored", onRestored, false);
      } catch {}
    }
    try { live?.dispose?.(); } catch {}
    live = null;
    gl = null;
    canvas = null;
    initPromise = null;
    stats.activeWebGLContext = false;
  }

  return {
    render,
    dispose,
    get canvas() {
      return canvas;
    },
  };
}

function defaultCreateCanvas() {
  if (typeof document === "undefined" || typeof document.createElement !== "function") return null;
  return document.createElement("canvas");
}

function defaultCreateLive() {
  return import("./live3d-custom.js").then((m) => m.createCustomLive);
}

/* ---------------- 公共控制器 ---------------- */

export function createPlazaThumbRenderer({
  size = 256,
  dpr = 2,
  cacheDbName = "vibepaw-plaza-thumbs",
  rendererVersion = PLAZA_THUMB_RENDERER_VERSION,
  maxMemoryEntries = 128,
  _renderWebGL = null,
  _createCanvas = null,
  _createLive = null,
  _indexedDB,
  _IntersectionObserver,
} = {}) {
  const safeSize = Math.max(16, Number(size) || 256);
  const safeDpr = Math.max(0.5, Math.min(4, Number(dpr) || 2));
  const px = Math.max(16, Math.min(2048, Math.round(safeSize * safeDpr)));
  const memLimit = Math.max(1, Math.floor(Number(maxMemoryEntries) || 128));
  const version = keyPart(rendererVersion, PLAZA_THUMB_RENDERER_VERSION);

  const stats = {
    contextsCreated: 0,
    activeWebGLContext: false,
    rendered: 0,
    cacheHitsMemory: 0,
    cacheHitsIdb: 0,
    fallbackCount: 0,
  };

  const idbFactory = _indexedDB !== undefined ? _indexedDB : globalThis.indexedDB;
  const IO = _IntersectionObserver !== undefined ? _IntersectionObserver : globalThis.IntersectionObserver;
  const idb = createIdbLayer(idbFactory, cacheDbName);
  const backend = typeof _renderWebGL === "function"
    ? null
    : createSharedWebGLBackend({
        px,
        stats,
        createCanvas: typeof _createCanvas === "function" ? _createCanvas : defaultCreateCanvas,
        createLive: typeof _createLive === "function" ? async () => _createLive : defaultCreateLive,
      });
  if (!backend) stats.activeWebGLContext = true;

  /** L1：Map 按插入顺序即 LRU 顺序 */
  const memory = new Map();
  const inflight = new Map();
  let queue = [];
  let seq = 0;
  let running = false;
  let pumpTimer = null;
  let disposed = false;

  let observer = null;
  const observed = new Map();

  function memGet(key) {
    if (!memory.has(key)) return null;
    const v = memory.get(key);
    memory.delete(key);
    memory.set(key, v);
    return v;
  }

  function memSet(key, value) {
    if (memory.has(key)) memory.delete(key);
    memory.set(key, value);
    while (memory.size > memLimit) {
      memory.delete(memory.keys().next().value);
    }
  }

  function settle(job, result, error) {
    if (inflight.get(job.key) === job) inflight.delete(job.key);
    job.state = "done";
    const waiters = [...job.waiters];
    job.waiters.clear();
    for (const w of waiters) {
      w.cleanup();
      if (error) w.reject(error);
      else w.resolve({ ...result });
    }
  }

  function removeFromQueue(job) {
    const idx = queue.indexOf(job);
    if (idx >= 0) queue.splice(idx, 1);
  }

  function schedulePump() {
    if (pumpTimer || disposed) return;
    pumpTimer = setTimeout(() => {
      pumpTimer = null;
      pump();
    }, 0);
  }

  function takeNext() {
    if (!queue.length) return null;
    let best = 0;
    for (let i = 1; i < queue.length; i++) {
      const a = queue[i];
      const b = queue[best];
      if (a.priority > b.priority || (a.priority === b.priority && a.seq < b.seq)) best = i;
    }
    return queue.splice(best, 1)[0];
  }

  function fallbackResult(bp) {
    stats.fallbackCount += 1;
    return { dataUrl: buildPlazaFallbackSvg(bp, px), source: "fallback", width: px, height: px };
  }

  async function renderJob(job) {
    const bp = safeNormalize(job.blueprint);
    let out = null;
    try {
      if (backend) {
        out = await backend.render(bp);
      } else if (stats.activeWebGLContext) {
        const r = await _renderWebGL(bp, {
          width: px,
          height: px,
          size: safeSize,
          dpr: safeDpr,
          key: job.key,
          id: job.id,
          contentHash: job.contentHash,
        });
        const dataUrl = typeof r === "string" ? r : r?.dataUrl;
        out = typeof dataUrl === "string" && dataUrl.startsWith("data:")
          ? { dataUrl, width: Number(r?.width) || px, height: Number(r?.height) || px }
          : null;
      }
    } catch {
      out = null;
    }
    if (!out || !out.dataUrl) return fallbackResult(bp);
    stats.rendered += 1;
    const record = { dataUrl: out.dataUrl, width: out.width, height: out.height };
    memSet(job.key, record);
    idb.put(job.key, { ...record, v: version, createdAt: Date.now() }).catch(() => {});
    return { ...record, source: "webgl" };
  }

  async function pump() {
    if (running || disposed) return;
    const job = takeNext();
    if (!job) return;
    running = true;
    job.state = "running";
    let result;
    try {
      result = await renderJob(job);
    } catch {
      result = fallbackResult(safeNormalize(job.blueprint));
    }
    running = false;
    if (!disposed) settle(job, result);
    schedulePump();
  }

  async function lookupAndEnqueue(job) {
    let rec = null;
    try {
      rec = await idb.get(job.key);
    } catch {
      rec = null;
    }
    if (job.cancelled || disposed) return;
    if (rec && typeof rec.dataUrl === "string" && rec.dataUrl.startsWith("data:") && (!rec.width || rec.width === px)) {
      const record = { dataUrl: rec.dataUrl, width: rec.width || px, height: rec.height || px };
      memSet(job.key, record);
      stats.cacheHitsIdb += 1;
      settle(job, { ...record, source: "idb" });
      return;
    }
    job.state = "queued";
    queue.push(job);
    schedulePump();
  }

  function renderCardThumbnail({ id, contentHash, blueprint, priority = 0, signal } = {}) {
    if (disposed) return Promise.reject(makeAbortError("Plaza thumbnail renderer disposed"));
    if (signal?.aborted) return Promise.reject(makeAbortError());
    const key = buildPlazaThumbCacheKey(version, id, contentHash, blueprint);
    const hit = memGet(key);
    if (hit) {
      stats.cacheHitsMemory += 1;
      return Promise.resolve({ dataUrl: hit.dataUrl, source: "memory", width: hit.width, height: hit.height });
    }
    const prio = Number.isFinite(Number(priority)) ? Number(priority) : 0;
    let job = inflight.get(key);
    const isNew = !job;
    if (isNew) {
      job = {
        key,
        id,
        contentHash,
        blueprint,
        priority: prio,
        seq: seq++,
        waiters: new Set(),
        state: "lookup",
        cancelled: false,
      };
      inflight.set(key, job);
    } else if (prio > job.priority) {
      job.priority = prio;
    }
    const target = job;
    const promise = new Promise((resolve, reject) => {
      const waiter = { resolve, reject, cleanup: () => {} };
      if (signal && typeof signal.addEventListener === "function") {
        const onAbort = () => {
          if (!target.waiters.has(waiter)) return;
          target.waiters.delete(waiter);
          waiter.cleanup();
          reject(makeAbortError());
          if (target.waiters.size === 0 && target.state !== "running" && target.state !== "done") {
            target.cancelled = true;
            removeFromQueue(target);
            if (inflight.get(target.key) === target) inflight.delete(target.key);
          }
        };
        signal.addEventListener("abort", onAbort, { once: true });
        waiter.cleanup = () => {
          try { signal.removeEventListener("abort", onAbort); } catch {}
        };
      }
      target.waiters.add(waiter);
    });
    if (isNew) lookupAndEnqueue(job);
    return promise;
  }

  function ensureObserver() {
    if (observer || typeof IO !== "function") return observer;
    try {
      observer = new IO((entries) => {
        for (const entry of entries || []) {
          const rec = observed.get(entry.target);
          if (!rec) continue;
          if (entry.isIntersecting || entry.intersectionRatio > 0) rec.start();
          else rec.stop();
        }
      }, { rootMargin: "200px" });
    } catch {
      observer = null;
    }
    return observer;
  }

  function observeCard(element, { id, contentHash, blueprint, onReady, onError } = {}) {
    let ctrl = null;
    let finished = false;
    let cleaned = false;

    const start = () => {
      if (finished || cleaned || ctrl || disposed) return;
      const c = typeof AbortController === "function" ? new AbortController() : null;
      ctrl = c || {};
      const mine = ctrl;
      renderCardThumbnail({ id, contentHash, blueprint, priority: OBSERVE_PRIORITY, signal: c?.signal }).then(
        (result) => {
          if (ctrl !== mine || cleaned) return;
          ctrl = null;
          finished = true;
          try { observer?.unobserve?.(element); } catch {}
          observed.delete(element);
          try { onReady?.(result); } catch {}
        },
        (err) => {
          if (ctrl === mine) ctrl = null;
          if (cleaned || err?.name === "AbortError") return;
          try { onError?.(err); } catch {}
        },
      );
    };
    const stop = () => {
      if (!ctrl) return;
      const c = ctrl;
      ctrl = null;
      try { c.abort?.(); } catch {}
    };

    const obs = element ? ensureObserver() : null;
    if (obs) {
      observed.set(element, { start, stop });
      try {
        obs.observe(element);
      } catch {
        observed.delete(element);
        start();
      }
    } else {
      start();
    }

    return function unobserve() {
      if (cleaned) return;
      stop();
      cleaned = true;
      if (obs && observed.get(element)?.start === start) {
        observed.delete(element);
        try { obs.unobserve(element); } catch {}
      }
    };
  }

  function getStats() {
    return {
      contextsCreated: stats.contextsCreated,
      activeWebGLContext: !!stats.activeWebGLContext && !disposed,
      queued: queue.length,
      rendered: stats.rendered,
      cacheHitsMemory: stats.cacheHitsMemory,
      cacheHitsIdb: stats.cacheHitsIdb,
      fallbackCount: stats.fallbackCount,
    };
  }

  async function clearCache() {
    memory.clear();
    try {
      await idb.clear();
    } catch {}
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (pumpTimer) clearTimeout(pumpTimer);
    pumpTimer = null;
    const abortErr = makeAbortError("Plaza thumbnail renderer disposed");
    const jobs = new Set([...queue, ...inflight.values()]);
    queue = [];
    for (const job of jobs) {
      job.cancelled = true;
      settle(job, null, abortErr);
    }
    inflight.clear();
    try { observer?.disconnect?.(); } catch {}
    observer = null;
    observed.clear();
    try { backend?.dispose(); } catch {}
    stats.activeWebGLContext = false;
    memory.clear();
    idb.close();
  }

  return {
    renderCardThumbnail,
    observeCard,
    getStats,
    clearCache,
    dispose,
    get width() {
      return px;
    },
    get height() {
      return px;
    },
  };
}
