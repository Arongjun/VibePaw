// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {
  normalizeAgentPetBlueprint,
  EAR_STYLES,
  WORKSHOP_ACCESSORIES,
  FACEWEAR_STYLES,
  OUTFIT_STYLES,
  TAIL_STYLES,
  BODY_ARCHETYPES,
  PET_PRESETS,
  encodePetShareCode,
  decodePetInput,
} from "../src/pet/pet-blueprint.js";
import {
  PLAZA_THUMB_RENDERER_VERSION,
  createPlazaThumbRenderer,
  buildPlazaThumbCacheKey,
} from "../src/pet/plaza-thumb-renderer.js";
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function settle(rounds = 6) {
  for (let i = 0; i < rounds; i++) await tick(1);
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** 极简内存版 IndexedDB：多个实例共享同一个 `dbs` Map 来模拟“重启页面后二次命中”。 */
function createFakeIndexedDB({ dbs = new Map(), failOpen = false, throwOnOpen = false, failTx = false } = {}) {
  const calls = { open: 0, get: 0, put: 0, clear: 0 };
  const later = (fn) => setTimeout(fn, 0);
  const factory = {
    calls,
    dbs,
    open(name) {
      calls.open++;
      if (throwOnOpen) throw new Error("SecurityError: private mode");
      const req = { result: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };
      later(() => {
        if (failOpen) {
          req.error = new Error("open failed");
          req.onerror?.();
          return;
        }
        const isNew = !dbs.has(name);
        if (isNew) dbs.set(name, new Map());
        const stores = dbs.get(name);
        const db = {
          objectStoreNames: { contains: (s) => stores.has(s) },
          createObjectStore: (s) => {
            stores.set(s, new Map());
          },
          close() {},
          transaction(storeName, _mode) {
            if (failTx) throw new Error("TransactionInactiveError");
            const tx = { oncomplete: null, onerror: null, onabort: null };
            const data = stores.get(storeName);
            const mkReq = (fn) => {
              const r = { result: undefined, onsuccess: null, onerror: null };
              later(() => {
                r.result = fn();
                r.onsuccess?.();
                later(() => tx.oncomplete?.());
              });
              return r;
            };
            tx.objectStore = () => ({
              get: (k) => {
                calls.get++;
                return mkReq(() => (data.has(k) ? structuredClone(data.get(k)) : undefined));
              },
              put: (v, k) => {
                calls.put++;
                return mkReq(() => {
                  data.set(k, structuredClone(v));
                  return k;
                });
              },
              clear: () => {
                calls.clear++;
                return mkReq(() => {
                  data.clear();
                  return undefined;
                });
              },
            });
            return tx;
          },
        };
        req.result = db;
        if (isNew) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
  return factory;
}

function countingRenderer({ gate = null } = {}) {
  const calls = [];
  const fn = async (bp, opts) => {
    calls.push({ bp, opts });
    if (gate) await gate.promise;
    return { dataUrl: `data:image/webp;base64,${Buffer.from(String(opts.key)).toString("base64")}`, width: opts.width, height: opts.height };
  };
  fn.calls = calls;
  return fn;
}

const BP = (primary = "#eaa44f") => ({ basePreset: "shiba", colors: { primary } });

test("exports version constant and normalized cache key", () => {
  assert.equal(PLAZA_THUMB_RENDERER_VERSION, "v2-p2-1");
  assert.equal(buildPlazaThumbCacheKey("v2-p2-1", "pet-1", "abc"), "v2-p2-1:pet-1:abc");
  const k1 = buildPlazaThumbCacheKey("v2-p2-1", undefined, undefined, { a: 1 });
  const k2 = buildPlazaThumbCacheKey("v2-p2-1", undefined, undefined, { a: 1 });
  const k3 = buildPlazaThumbCacheKey("v2-p2-1", null, "", { a: 2 });
  assert.match(k1, /^v2-p2-1:anon:h[0-9a-z]+$/);
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
  const cyclic = {};
  cyclic.self = cyclic;
  assert.doesNotThrow(() => buildPlazaThumbCacheKey("v", 1, null, cyclic));
});

test("L1 memory LRU hit and maxMemoryEntries eviction", async () => {
  const render = countingRenderer();
  const r = createPlazaThumbRenderer({ _renderWebGL: render, _indexedDB: null, _IntersectionObserver: null, maxMemoryEntries: 2 });
  const a1 = await r.renderCardThumbnail({ id: "a", contentHash: "1", blueprint: BP() });
  assert.equal(a1.source, "webgl");
  assert.equal(a1.width, 512);
  assert.equal(a1.height, 512);
  const a2 = await r.renderCardThumbnail({ id: "a", contentHash: "1", blueprint: BP() });
  assert.equal(a2.source, "memory");
  assert.equal(a2.dataUrl, a1.dataUrl);
  assert.equal(r.getStats().cacheHitsMemory, 1);

  await r.renderCardThumbnail({ id: "b", contentHash: "1", blueprint: BP() });
  // 访问 a 刷新顺序 → b 成为最久未使用
  assert.equal((await r.renderCardThumbnail({ id: "a", contentHash: "1", blueprint: BP() })).source, "memory");
  await r.renderCardThumbnail({ id: "c", contentHash: "1", blueprint: BP() });
  assert.equal((await r.renderCardThumbnail({ id: "a", contentHash: "1", blueprint: BP() })).source, "memory");
  assert.equal((await r.renderCardThumbnail({ id: "b", contentHash: "1", blueprint: BP() })).source, "webgl");
  assert.equal(render.calls.length, 4);
  // 内容哈希变化 → 新 key 重新渲染
  assert.equal((await r.renderCardThumbnail({ id: "a", contentHash: "2", blueprint: BP() })).source, "webgl");
  r.dispose();
});

test("L2 IndexedDB persists across instances, backfills L1, and degrades silently", async () => {
  const dbs = new Map();
  const idb1 = createFakeIndexedDB({ dbs });
  const r1 = createPlazaThumbRenderer({ _renderWebGL: countingRenderer(), _indexedDB: idb1, _IntersectionObserver: null });
  const first = await r1.renderCardThumbnail({ id: "p", contentHash: "h", blueprint: BP() });
  assert.equal(first.source, "webgl");
  await settle();
  assert.ok(idb1.calls.put >= 1);
  r1.dispose();

  const render2 = countingRenderer();
  const r2 = createPlazaThumbRenderer({ _renderWebGL: render2, _indexedDB: createFakeIndexedDB({ dbs }), _IntersectionObserver: null });
  const again = await r2.renderCardThumbnail({ id: "p", contentHash: "h", blueprint: BP() });
  assert.equal(again.source, "idb");
  assert.equal(again.dataUrl, first.dataUrl);
  assert.equal(render2.calls.length, 0);
  assert.equal(r2.getStats().cacheHitsIdb, 1);
  const third = await r2.renderCardThumbnail({ id: "p", contentHash: "h", blueprint: BP() });
  assert.equal(third.source, "memory");
  r2.dispose();

  // 不同 rendererVersion → 旧缓存不命中
  const r3 = createPlazaThumbRenderer({ rendererVersion: "v-next", _renderWebGL: countingRenderer(), _indexedDB: createFakeIndexedDB({ dbs }), _IntersectionObserver: null });
  assert.equal((await r3.renderCardThumbnail({ id: "p", contentHash: "h", blueprint: BP() })).source, "webgl");
  r3.dispose();

  for (const idb of [
    null,
    createFakeIndexedDB({ throwOnOpen: true }),
    createFakeIndexedDB({ failOpen: true }),
    createFakeIndexedDB({ failTx: true }),
    {
      open: () => {
        const req = {};
        setTimeout(() => req.onblocked?.(), 0);
        return req;
      },
    },
  ]) {
    const r = createPlazaThumbRenderer({ _renderWebGL: countingRenderer(), _indexedDB: idb, _IntersectionObserver: null });
    const res = await r.renderCardThumbnail({ id: "x", contentHash: "1", blueprint: BP() });
    assert.equal(res.source, "webgl");
    await assert.doesNotReject(r.clearCache());
    r.dispose();
  }
});

test("concurrent same key is deduplicated; one caller abort does not affect others", async () => {
  const gate = deferred();
  const render = countingRenderer({ gate });
  const r = createPlazaThumbRenderer({ _renderWebGL: render, _indexedDB: null, _IntersectionObserver: null });
  const ac = new AbortController();
  const p1 = r.renderCardThumbnail({ id: "d", contentHash: "1", blueprint: BP() });
  const p2 = r.renderCardThumbnail({ id: "d", contentHash: "1", blueprint: BP(), signal: ac.signal });
  const p3 = r.renderCardThumbnail({ id: "d", contentHash: "1", blueprint: BP() });
  ac.abort();
  await assert.rejects(p2, (e) => e.name === "AbortError");
  await settle();
  gate.resolve();
  const [a, c] = await Promise.all([p1, p3]);
  assert.equal(a.source, "webgl");
  assert.equal(c.source, "webgl");
  assert.equal(a.dataUrl, c.dataUrl);
  assert.equal(render.calls.length, 1);
  assert.equal(r.getStats().rendered, 1);

  // 所有等待者都取消 → 任务从队列移除，不再渲染
  const gate2 = deferred();
  const render2 = countingRenderer({ gate: gate2 });
  const r2 = createPlazaThumbRenderer({ _renderWebGL: render2, _indexedDB: null, _IntersectionObserver: null });
  const blocker = r2.renderCardThumbnail({ id: "block", contentHash: "1", blueprint: BP() });
  await settle();
  const x1 = new AbortController();
  const x2 = new AbortController();
  const q1 = r2.renderCardThumbnail({ id: "q", contentHash: "1", blueprint: BP(), signal: x1.signal });
  const q2 = r2.renderCardThumbnail({ id: "q", contentHash: "1", blueprint: BP(), signal: x2.signal });
  await settle();
  assert.equal(r2.getStats().queued, 1);
  x1.abort();
  assert.equal(r2.getStats().queued, 1);
  x2.abort();
  assert.equal(r2.getStats().queued, 0);
  await assert.rejects(q1, { name: "AbortError" });
  await assert.rejects(q2, { name: "AbortError" });
  gate2.resolve();
  await blocker;
  await settle();
  assert.equal(render2.calls.length, 1);
  // 已经 abort 的 signal 直接拒绝
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(r2.renderCardThumbnail({ id: "z", blueprint: BP(), signal: pre.signal }), { name: "AbortError" });
  r.dispose();
  r2.dispose();
});

test("priority queue: higher priority first, FIFO within the same priority, queued abort", async () => {
  const gate = deferred();
  const order = [];
  let first = true;
  const render = async (_bp, opts) => {
    order.push(opts.id);
    if (first) {
      first = false;
      await gate.promise;
    }
    return `data:image/png;base64,${opts.id}`;
  };
  const r = createPlazaThumbRenderer({ _renderWebGL: render, _indexedDB: null, _IntersectionObserver: null });
  const head = r.renderCardThumbnail({ id: "head", blueprint: BP() });
  await settle();
  const ac = new AbortController();
  const ps = [
    r.renderCardThumbnail({ id: "low-1", blueprint: BP(), priority: 0 }),
    r.renderCardThumbnail({ id: "low-2", blueprint: BP(), priority: 0 }),
    r.renderCardThumbnail({ id: "mid", blueprint: BP(), priority: 5 }),
    r.renderCardThumbnail({ id: "cancel", blueprint: BP(), priority: 20, signal: ac.signal }),
    r.renderCardThumbnail({ id: "vis-1", blueprint: BP(), priority: 10 }),
    r.renderCardThumbnail({ id: "vis-2", blueprint: BP(), priority: 10 }),
  ];
  await settle();
  assert.equal(r.getStats().queued, 6);
  ac.abort();
  await assert.rejects(ps[3], { name: "AbortError" });
  assert.equal(r.getStats().queued, 5);
  gate.resolve();
  await Promise.all([head, ps[0], ps[1], ps[2], ps[4], ps[5]]);
  assert.deepEqual(order, ["head", "vis-1", "vis-2", "mid", "low-1", "low-2"]);
  assert.equal(r.getStats().rendered, 6);
  r.dispose();
});

test("no WebGL environment falls back to warm-paper SVG without throwing", async () => {
  // Node 默认：没有 document → 无法创建共享 canvas
  const r = createPlazaThumbRenderer({ _indexedDB: null, _IntersectionObserver: null });
  const res = await r.renderCardThumbnail({ id: "n", contentHash: "1", blueprint: { basePreset: "panda-bao", palettePreset: "panda-ink" } });
  assert.equal(res.source, "fallback");
  assert.equal(res.width, 512);
  assert.equal(res.height, 512);
  assert.match(res.dataUrl, /^data:image\/svg\+xml/);
  const svg = decodeURIComponent(res.dataUrl.split(",")[1]);
  assert.match(svg, /<svg[^>]+width="512"/);
  assert.match(svg, /#fffaf0/i); // 暖纸底
  const stats = r.getStats();
  assert.equal(stats.fallbackCount, 1);
  assert.equal(stats.contextsCreated, 0);
  assert.equal(stats.activeWebGLContext, false);
  // fallback 不进缓存，下次仍会尝试
  assert.equal((await r.renderCardThumbnail({ id: "n", contentHash: "1", blueprint: {} })).source, "fallback");
  r.dispose();

  // getContext 返回 null（GPU 被禁用）
  const r2 = createPlazaThumbRenderer({
    _indexedDB: null,
    _IntersectionObserver: null,
    _createCanvas: () => ({ getContext: () => null }),
    _createLive: () => assert.fail("must not build a scene without context"),
  });
  assert.equal((await r2.renderCardThumbnail({ id: "g", blueprint: null })).source, "fallback");
  assert.equal(r2.getStats().contextsCreated, 0);
  r2.dispose();

  // _renderWebGL 抛错 → fallback
  const r3 = createPlazaThumbRenderer({ _indexedDB: null, _IntersectionObserver: null, _renderWebGL: async () => { throw new Error("boom"); } });
  assert.equal((await r3.renderCardThumbnail({ id: "e", blueprint: BP() })).source, "fallback");
  r3.dispose();
});

function createFakeCanvasLive() {
  const listeners = new Map();
  let lost = false;
  const ctxCalls = [];
  const gl = { isContextLost: () => lost };
  const canvas = {
    width: 0,
    height: 0,
    getContext(type, attrs) {
      ctxCalls.push({ type, attrs });
      return type === "webgl2" ? gl : null;
    },
    addEventListener(t, fn) {
      if (!listeners.has(t)) listeners.set(t, new Set());
      listeners.get(t).add(fn);
    },
    removeEventListener(t, fn) {
      listeners.get(t)?.delete(fn);
    },
    dispatch(t) {
      let prevented = false;
      const ev = { type: t, preventDefault: () => { prevented = true; } };
      if (t === "webglcontextlost") lost = true;
      if (t === "webglcontextrestored") lost = false;
      for (const fn of listeners.get(t) || []) fn(ev);
      return prevented;
    },
    toDataURL(mime) {
      return mime === "image/webp" ? "data:image/png;base64,UE5H" : "data:image/png;base64,UE5H";
    },
    listeners,
  };
  const live = {
    blueprints: [],
    frames: [],
    disposed: 0,
    setBlueprint(bp) { this.blueprints.push(bp); },
    renderSnapshotFrame(opts) {
      this.frames.push(opts);
      canvas.width = opts.width;
      canvas.height = opts.height;
    },
    dispose() { this.disposed++; },
  };
  const factoryCalls = [];
  const createLive = (c, bp, opts) => {
    factoryCalls.push({ c, bp, opts });
    return live;
  };
  return { canvas, gl, live, ctxCalls, factoryCalls, createLive };
}

test("shared single context: N renders reuse one canvas/scene; context lost/restored degrade gracefully", async () => {
  const fake = createFakeCanvasLive();
  let canvases = 0;
  const r = createPlazaThumbRenderer({
    _indexedDB: null,
    _IntersectionObserver: null,
    _createCanvas: () => {
      canvases++;
      return fake.canvas;
    },
    _createLive: fake.createLive,
  });
  const results = await Promise.all(
    Array.from({ length: 6 }, (_, i) => r.renderCardThumbnail({ id: `c${i}`, contentHash: "1", blueprint: BP() })),
  );
  assert.ok(results.every((x) => x.source === "webgl"));
  // webp 不支持时回退 png
  assert.ok(results.every((x) => x.dataUrl.startsWith("data:image/png")));
  assert.equal(canvases, 1);
  assert.equal(fake.factoryCalls.length, 1);
  assert.equal(fake.factoryCalls[0].opts.context, fake.gl);
  assert.equal(fake.factoryCalls[0].opts.antialias, true);
  assert.deepEqual(
    { ...fake.ctxCalls[0].attrs, type: fake.ctxCalls[0].type },
    { type: "webgl2", alpha: true, antialias: true, depth: true, stencil: true, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: "default" },
  );
  assert.equal(fake.live.blueprints.length, 6);
  const frame = fake.live.frames[0];
  assert.equal(frame.width, 512);
  assert.equal(frame.height, 512);
  assert.equal(frame.dpr, 1);
  assert.equal(frame.angleDeg, -16);
  assert.equal(frame.framing, "hero");
  let s = r.getStats();
  assert.equal(s.contextsCreated, 1);
  assert.equal(s.activeWebGLContext, true);
  assert.equal(s.rendered, 6);

  assert.equal(fake.canvas.dispatch("webglcontextlost"), true, "contextlost must call preventDefault");
  assert.equal(r.getStats().activeWebGLContext, false);
  const lostRes = await r.renderCardThumbnail({ id: "lost", contentHash: "1", blueprint: { basePreset: "sakura-bunny" } });
  assert.equal(lostRes.source, "fallback");
  assert.match(lostRes.dataUrl, /^data:image\/svg\+xml/);

  fake.canvas.dispatch("webglcontextrestored");
  assert.equal(r.getStats().activeWebGLContext, true);
  const back = await r.renderCardThumbnail({ id: "lost", contentHash: "1", blueprint: { basePreset: "sakura-bunny" } });
  assert.equal(back.source, "webgl");
  s = r.getStats();
  assert.equal(s.contextsCreated, 1);
  assert.equal(s.fallbackCount, 1);
  assert.equal(s.rendered, 7);

  r.dispose();
  assert.equal(fake.live.disposed, 1);
  assert.equal(r.getStats().activeWebGLContext, false);
  assert.equal(fake.canvas.listeners.get("webglcontextlost").size, 0);
});

class FakeIO {
  static instances = [];
  constructor(cb, opts) {
    this.cb = cb;
    this.opts = opts;
    this.targets = new Set();
    this.disconnected = false;
    FakeIO.instances.push(this);
  }
  observe(el) { this.targets.add(el); }
  unobserve(el) { this.targets.delete(el); }
  disconnect() { this.targets.clear(); this.disconnected = true; }
  fire(el, isIntersecting) { this.cb([{ target: el, isIntersecting, intersectionRatio: isIntersecting ? 1 : 0 }]); }
}

test("observeCard lazy-loads in viewport, cancels when scrolled out, unobserve cleans up", async () => {
  FakeIO.instances.length = 0;
  const gate = deferred();
  const render = countingRenderer({ gate });
  const r = createPlazaThumbRenderer({ _renderWebGL: render, _indexedDB: null, _IntersectionObserver: FakeIO });
  const elA = { name: "A" };
  const elB = { name: "B" };
  const readyA = [];
  const errors = [];
  const offA = r.observeCard(elA, { id: "A", contentHash: "1", blueprint: BP(), onReady: (x) => readyA.push(x), onError: (e) => errors.push(e) });
  const offB = r.observeCard(elB, { id: "B", contentHash: "1", blueprint: BP(), onReady: () => assert.fail("B should be cancelled"), onError: (e) => errors.push(e) });
  assert.equal(FakeIO.instances.length, 1, "one shared IntersectionObserver");
  const io = FakeIO.instances[0];
  assert.equal(io.opts.rootMargin, "200px");
  assert.equal(render.calls.length, 0, "nothing renders before entering viewport");

  io.fire(elA, true);
  await settle();
  assert.equal(render.calls.length, 1);
  io.fire(elB, true);
  await settle();
  assert.equal(r.getStats().queued, 1);
  io.fire(elB, false); // 滚出视口 → 排队任务取消
  assert.equal(r.getStats().queued, 0);
  gate.resolve();
  await settle();
  assert.equal(readyA.length, 1);
  assert.equal(readyA[0].source, "webgl");
  assert.equal(io.targets.has(elA), false, "finished card stops being observed");
  assert.equal(errors.length, 0);

  // 再次进入视口会重新排队；unobserve 取消并解绑
  const gate2 = deferred();
  const r2 = createPlazaThumbRenderer({ _renderWebGL: countingRenderer({ gate: gate2 }), _indexedDB: null, _IntersectionObserver: FakeIO });
  const blocker = r2.renderCardThumbnail({ id: "blocker", blueprint: BP() });
  await settle();
  const elC = {};
  const offC = r2.observeCard(elC, { id: "C", blueprint: BP(), onReady: () => assert.fail("C was unobserved") });
  const io2 = FakeIO.instances[1];
  io2.fire(elC, true);
  await settle();
  assert.equal(r2.getStats().queued, 1);
  offC();
  assert.equal(r2.getStats().queued, 0);
  assert.equal(io2.targets.has(elC), false);
  io2.fire(elC, true); // 解绑后的回调不再生效
  await settle();
  assert.equal(r2.getStats().queued, 0);
  gate2.resolve();
  await blocker;
  offA();
  offB();

  // 无 IntersectionObserver → 直接渲染一次
  const r3 = createPlazaThumbRenderer({ _renderWebGL: countingRenderer(), _indexedDB: null, _IntersectionObserver: null });
  const done = deferred();
  const off3 = r3.observeCard({}, { id: "D", blueprint: BP(), onReady: done.resolve });
  const res = await done.promise;
  assert.equal(res.source, "webgl");
  off3();
  r.dispose();
  r2.dispose();
  r3.dispose();
  assert.equal(io.disconnected, true);
});

test("clearCache empties L1 + IndexedDB; dispose cancels queue and releases everything", async () => {
  const dbs = new Map();
  const idb = createFakeIndexedDB({ dbs });
  const render = countingRenderer();
  const r = createPlazaThumbRenderer({ _renderWebGL: render, _indexedDB: idb, _IntersectionObserver: null });
  await r.renderCardThumbnail({ id: "k", contentHash: "1", blueprint: BP() });
  await settle();
  assert.equal(dbs.get("vibepaw-plaza-thumbs").get("thumbs").size, 1);
  await r.clearCache();
  assert.equal(dbs.get("vibepaw-plaza-thumbs").get("thumbs").size, 0);
  assert.equal((await r.renderCardThumbnail({ id: "k", contentHash: "1", blueprint: BP() })).source, "webgl");
  assert.equal(render.calls.length, 2);
  r.dispose();

  const gate = deferred();
  const r2 = createPlazaThumbRenderer({ _renderWebGL: countingRenderer({ gate }), _indexedDB: null, _IntersectionObserver: FakeIO });
  const running = r2.renderCardThumbnail({ id: "run", blueprint: BP() });
  await settle();
  const queued = [1, 2, 3].map((i) => r2.renderCardThumbnail({ id: `q${i}`, blueprint: BP() }));
  r2.observeCard({}, { id: "obs", blueprint: BP() });
  const io = FakeIO.instances.at(-1);
  await settle();
  assert.equal(r2.getStats().queued, 3);
  r2.dispose();
  for (const p of [running, ...queued]) await assert.rejects(p, { name: "AbortError" });
  const s = r2.getStats();
  assert.equal(s.queued, 0);
  assert.equal(s.activeWebGLContext, false);
  assert.equal(io.disconnected, true);
  await assert.rejects(r2.renderCardThumbnail({ id: "after", blueprint: BP() }), { name: "AbortError" });
  assert.doesNotThrow(() => r2.dispose());
  gate.resolve();
  await settle();
});

test("P1 declarative blueprint is normalized before rendering; getStats shape is complete", async () => {
  const seen = [];
  const r = createPlazaThumbRenderer({
    size: 128,
    dpr: 2,
    _indexedDB: null,
    _IntersectionObserver: null,
    _renderWebGL: async (bp, opts) => {
      seen.push({ bp, opts });
      return "data:image/webp;base64,AAAA";
    },
  });
  const res = await r.renderCardThumbnail({
    id: "p1",
    contentHash: "abc",
    blueprint: {
      name: "抹茶奶泡柴",
      basePreset: "shiba",
      palettePreset: "matcha-latte",
      parts: { accessory: "beret", facewear: "round-glasses" },
      stamps: ["chest-heart", { id: "cheek-stars", color: "#fde047" }],
      blocks: [{ anchor: "forehead", shape: "star", sx: 0.11, sy: 0.11, sz: 0.07, color: "#fbbf24" }],
      __proto__: { polluted: true },
    },
  });
  assert.equal(res.source, "webgl");
  assert.equal(res.width, 256);
  assert.equal(res.height, 256);
  const { bp, opts } = seen[0];
  assert.equal(opts.width, 256);
  assert.equal(bp.format, "vibepaw-pet");
  assert.equal(bp.parts.ears, "fox");
  assert.equal(bp.parts.accessory, "beret");
  assert.equal(bp.parts.facewear, "round-glasses");
  assert.equal(bp.basePreset, "shiba", "declarative base preset kept as metadata");
  assert.equal(bp.colors.primary, "#99c98f", "palettePreset matcha-latte resolved");
  assert.ok(bp.blocks.length >= 4, "stamps + anchored block expanded");
  assert.ok(bp.blocks.some((b) => b.shape === "heart"));
  assert.ok(bp.blocks.some((b) => b.shape === "star" && b.attach === "head"));
  assert.equal(Object.prototype.polluted, undefined);

  // 非法蓝图不会崩溃
  for (const bad of [null, undefined, "not json", 42, { blocks: "x" }]) {
    const out = await r.renderCardThumbnail({ id: `bad-${String(bad)}`, blueprint: bad });
    assert.equal(out.source, "webgl");
  }
  // 缺失参数也安全
  assert.equal((await r.renderCardThumbnail()).source, "webgl");

  const stats = r.getStats();
  assert.deepEqual(Object.keys(stats).sort(), [
    "activeWebGLContext",
    "cacheHitsIdb",
    "cacheHitsMemory",
    "contextsCreated",
    "fallbackCount",
    "queued",
    "rendered",
  ]);
  assert.equal(typeof stats.activeWebGLContext, "boolean");
  for (const k of ["contextsCreated", "queued", "rendered", "cacheHitsMemory", "cacheHitsIdb", "fallbackCount"]) {
    assert.equal(typeof stats[k], "number", k);
  }
  assert.ok(stats.contextsCreated <= 1);
  r.dispose();
});

/* ---------------- 广场 6 只种子作品（docs/plaza.js 纯数据区块） ---------------- */

function loadPlazaSeeds() {
  const src = fs.readFileSync(new URL("../docs/plaza.js", import.meta.url), "utf8");
  const m = src.match(/\/\* @plaza-seeds:begin[\s\S]*?\*\/([\s\S]*?)\/\* @plaza-seeds:end \*\//);
  assert.ok(m, "docs/plaza.js must keep the @plaza-seeds:begin/end data block");
  return vm.runInNewContext(`${m[1]}; PLAZA_SEED_PETS`, Object.create(null));
}

test("plaza seeds: 6 bilingual designer-toy blueprints pass strict agent schema with 0 errors / 0 warnings", () => {
  const seeds = loadPlazaSeeds();
  assert.equal(seeds.length, 6);
  for (const seed of seeds) {
    assert.match(seed.code, /^VP-[A-Z0-9]{6}$/, seed.key);
    assert.ok(seed.name && seed.nameEn && seed.author && seed.authorEn, seed.key);
    assert.doesNotMatch(seed.nameEn, /[\u3400-\u9fff]/, `${seed.key} nameEn must be pure English`);
    const raw = { format: "vibepaw-pet", version: 2, id: `seed-${seed.key}`, name: seed.name, author: seed.author, ...seed.blueprint };
    const { blueprint, errors, warnings } = normalizeAgentPetBlueprint(raw);
    assert.deepEqual(errors, [], `${seed.key} errors`);
    assert.deepEqual(warnings, [], `${seed.key} warnings (guardrails must not need to rewrite seeds)`);
    // 原始种子字段全部为合法枚举，归一化不改写任何部件
    for (const [k, v] of Object.entries(seed.blueprint.parts)) assert.equal(blueprint.parts[k], v, `${seed.key} parts.${k}`);
    assert.ok(EAR_STYLES.includes(seed.blueprint.parts.ears));
    assert.ok(WORKSHOP_ACCESSORIES.includes(seed.blueprint.parts.accessory));
    assert.ok(FACEWEAR_STYLES.includes(seed.blueprint.parts.facewear));
    assert.ok(OUTFIT_STYLES.includes(seed.blueprint.parts.outfit));
    assert.ok(TAIL_STYLES.includes(seed.blueprint.parts.tail));
    // 每只至少有 2 处「潮玩装扮」：头饰 / 面饰 / 穿搭 / 贴片，杜绝裸猫
    const p = seed.blueprint.parts;
    const dressCount = [p.accessory !== "none", p.facewear !== "none", p.outfit !== "none", (seed.blueprint.stamps || []).length > 0].filter(Boolean).length;
    assert.ok(dressCount >= 2, `${seed.key} needs >= 2 dress-up layers (got ${dressCount})`);
  }
});

test("plaza seeds: names match parts and no two seeds share the same silhouette", () => {
  const seeds = loadPlazaSeeds();
  const byKey = Object.fromEntries(seeds.map((s) => [s.key, s.blueprint.parts]));
  assert.equal(byKey["beret-shiba"].accessory, "beret");
  assert.equal(byKey["beret-shiba"].tail, "shiba");
  assert.equal(byKey["beret-shiba"].outfit, "scarf");
  assert.equal(byKey["frost-bunny"].ears, "lop");
  assert.equal(byKey["frost-bunny"].accessory, "bow");
  assert.equal(byKey["frost-bunny"].outfit, "bell-collar");
  assert.equal(byKey["debug-ducky"].ears, "none");
  assert.equal(byKey["debug-ducky"].mouth, "beak");
  assert.equal(byKey["debug-ducky"].outfit, "bowtie");
  assert.equal(byKey["jade-dragon"].ears, "dragon");
  assert.equal(byKey["jade-dragon"].tail, "dragon");
  assert.equal(byKey["cloud-whale"].ears, "none");
  assert.equal(byKey["cloud-whale"].accessory, "halo");
  assert.equal(byKey["retro-crt-bot"].ears, "none");
  assert.equal(byKey["retro-crt-bot"].facewear, "none");

  const ids = new Set(seeds.map((s) => s.code));
  assert.equal(ids.size, 6, "adoption codes must be unique");
  const silhouettes = new Set(seeds.map((s) => `${s.blueprint.parts.ears}|${s.blueprint.parts.tail}|${s.blueprint.parts.accessory}|${s.blueprint.parts.facewear}|${s.blueprint.parts.outfit}`));
  assert.equal(silhouettes.size, 6, "every seed must have a distinct ears/tail/accessory/facewear/outfit combo");
  const primaries = new Set(seeds.map((s) => s.blueprint.colors.primary));
  assert.equal(primaries.size, 6, "every seed must have its own primary color");
  const earKinds = new Set(seeds.map((s) => s.blueprint.parts.ears));
  assert.ok(earKinds.size >= 4, `ears should vary across seeds (got ${[...earKinds].join(",")})`);
});

test("plaza seeds: 6 featured pets cover 6 distinct non-cat bodyArchetype species and pass strictAgent with 0 errors / 0 warnings", () => {
  const seeds = loadPlazaSeeds();
  assert.equal(seeds.length, 6);
  const expected = {
    "beret-shiba": "shiba",
    "frost-bunny": "bunny",
    "debug-ducky": "duck",
    "jade-dragon": "dragon",
    "cloud-whale": "whale",
    "retro-crt-bot": "robot",
  };
  const archs = [];
  for (const seed of seeds) {
    const raw = { format: "vibepaw-pet", version: 2, id: `seed-${seed.key}`, name: seed.name, author: seed.author, ...seed.blueprint };
    const { blueprint, errors, warnings } = normalizeAgentPetBlueprint(raw, { strictAgent: true });
    assert.deepEqual(errors, [], `${seed.key} strictAgent errors`);
    assert.deepEqual(warnings, [], `${seed.key} strictAgent warnings`);
    assert.equal(seed.blueprint.body.bodyArchetype, expected[seed.key], `${seed.key} bodyArchetype`);
    assert.equal(blueprint.body.bodyArchetype, expected[seed.key], `${seed.key} normalized bodyArchetype`);
    assert.ok(BODY_ARCHETYPES.includes(blueprint.body.bodyArchetype));
    archs.push(blueprint.body.bodyArchetype);
  }
  const set = new Set(archs);
  assert.equal(set.size, 6, `bodyArchetypes must not repeat (got ${archs.join(",")})`);
  assert.ok(!set.has("cat"), "featured plaza seeds must contain zero cat skeletons");
  // 无兽耳物种（鸭 / 鲸 / 机甲）绝不串台猫耳
  for (const seed of seeds) {
    if (["duck", "whale", "robot"].includes(seed.blueprint.body.bodyArchetype)) {
      assert.equal(seed.blueprint.parts.ears, "none", `${seed.key} must not carry mammal ears`);
    }
  }
});

test("9 bodyArchetype skeletons pass through normalization to the shared renderer; one context, distinct cache keys, stats contract intact", async () => {
  const seen = [];
  const canvases = [];
  let liveCreated = 0;
  const fakeLive = (canvas, _bp, opts) => {
    liveCreated++;
    assert.ok(opts?.context, "shared context handed to createCustomLive");
    let cur = null;
    return {
      setBlueprint: (bp) => { cur = bp; },
      renderSnapshotFrame: (o) => { seen.push({ arch: cur.body.bodyArchetype, o }); },
      dispose() {},
    };
  };
  const r = createPlazaThumbRenderer({
    size: 256,
    dpr: 2,
    _indexedDB: null,
    _IntersectionObserver: null,
    _createLive: fakeLive,
    _createCanvas: () => {
      const c = {
        width: 0,
        height: 0,
        getContext: () => ({ isContextLost: () => false }),
        addEventListener() {},
        removeEventListener() {},
        toDataURL: (mime) => `data:${mime === "image/webp" ? "image/webp" : "image/png"};base64,QUFB`,
      };
      canvases.push(c);
      return c;
    },
  });
  const inputs = [
    ...BODY_ARCHETYPES.map((a, i) => ({ id: `body-${a}`, blueprint: i % 3 === 0 ? { body: { bodyArchetype: a } } : i % 3 === 1 ? { bodyArchetype: a } : { parts: { bodyArchetype: a } } })),
    // vp1 短码 / 旧蓝图
    { id: "vp1-whale", blueprint: decodePetInput(encodePetShareCode({ body: { bodyArchetype: "whale" } })) },
    { id: "legacy", blueprint: { body: { archetype: "cat" }, parts: { ears: "fox" } } },
  ];
  for (const inp of inputs) {
    const res = await r.renderCardThumbnail(inp);
    assert.equal(res.source, "webgl", inp.id);
  }
  const archs = seen.map((x) => x.arch);
  assert.deepEqual(archs.slice(0, 9), BODY_ARCHETYPES);
  assert.equal(archs[9], "whale");
  assert.equal(archs[10], "cat", "legacy blueprint falls back to cat");
  for (const { o } of seen) {
    assert.equal(o.framing, "hero", "auto-fit framing keeps tails / wings / antenna / ears uncropped");
    assert.equal(o.showKeyboard, false);
    assert.equal(o.width, 512);
  }
  const stats = r.getStats();
  assert.equal(stats.contextsCreated, 1);
  assert.equal(canvases.length, 1);
  assert.equal(liveCreated, 1);
  assert.equal(stats.rendered, inputs.length);
  assert.equal(stats.fallbackCount, 0);

  // 不同骨架的同一蓝图 → 不同缓存键（避免串图）
  const keys = new Set(BODY_ARCHETYPES.map((a) => buildPlazaThumbCacheKey("v2-p2-1", "same", undefined, { body: { bodyArchetype: a } })));
  assert.equal(keys.size, 9);
  // 官方预设覆盖 9 种骨架，均可直接送入缩略图
  assert.deepEqual([...new Set(PET_PRESETS.map((p) => p.body.bodyArchetype))].sort(), [...BODY_ARCHETYPES].sort());
  r.dispose();
});

function plazaPage(search = "", liked = "{") {
  const requests = [];
  const classes = () => {
    const values = new Set();
    return { add: name => values.add(name), remove: name => values.delete(name), contains: name => values.has(name) };
  };
  const nodes = new Map();
  const element = () => ({
    value: "", handlers: {}, classList: classes(), dataset: {}, children: [],
    addEventListener(type, fn) { this.handlers[type] = fn; },
    append(...items) { this.children.push(...items); },
    appendChild(child) { this.children.push(child); },
    replaceChildren(...items) { this.children = items; },
    querySelector(selector) {
      const code = selector.match(/data-code="([^"]+)"/)?.[1];
      for (const el of this.children) {
        if (code ? el.dataset.code === code : el.classList.contains(selector.slice(1)) || el.className === selector.slice(1)) return el;
        const match = el.querySelector(selector);
        if (match) return match;
      }
      return null;
    },
    scrollIntoView() {}, remove() {}, setAttribute() {}, focus() {},
  });
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  };
  const context = {
    window: {}, structuredClone, URLSearchParams, location: { search }, navigator: { language: "zh" }, AbortController,
    document: { getElementById: get, createElement: element, createDocumentFragment: element, documentElement: {}, querySelectorAll: () => [] },
    sessionStorage: {
      getItem: key => key.endsWith("liked") ? liked : null, setItem() { throw new Error("quota"); },
    },
    setTimeout: () => 1, clearTimeout() {},
    fetch(url, { signal }) {
      const request = Promise.withResolvers();
      requests.push({ url, signal, ...request });
      return request.promise;
    },
  };
  const source = fs.readFileSync(new URL("../docs/plaza.js", import.meta.url), "utf8");
  vm.runInNewContext(source + "\nfunction mountThumb() {} function initPlazaPresence() {}\n" +
    "this.state = () => ({ pets, targetCode, sort, statusKey, likedCodes, openReports });", context);
  return { get, requests, ...context };
}

const listResponse = pets => ({ ok: true, json: async () => ({ ok: true, pets, total: pets.length }) });

test("plaza aborts on input before debounce, discards stale responses, and separates empty from offline", async () => {
  const page = plazaPage();
  const { get, requests, state } = page;
  assert.equal(state().likedCodes.size, 0);
  get("plaza-q").value = "B";
  get("plaza-q").handlers.input();
  assert.equal(requests[0].signal.aborted, true);
  const latest = page.loadPlaza();
  requests[1].resolve(listResponse([{ name: "B", code: "VP-000001" }]));
  await latest;
  requests[0].resolve(listResponse([{ name: "A" }]));
  await tick();
  assert.equal(state().pets[0].name, "B");
  assert.equal(get("plaza-offline").hidden, true, "quota failure must not discard valid results");
  const empty = page.loadPlaza();
  requests[2].resolve(listResponse([]));
  await empty;
  assert.equal(state().statusKey, "statusEmpty");
  assert.equal(get("plaza-clear").hidden, false);
  assert.equal(get("plaza-offline").hidden, true);
  get("lang-btn").handlers.click();
  assert.equal(get("plaza-status").textContent, "No matching pets found");
  assert.equal(get("plaza-q").value, "B");
  const offline = page.loadPlaza();
  requests[3].reject(new Error("offline"));
  await offline;
  assert.equal(state().statusKey, "statusSamples");
  assert.equal(get("plaza-offline").hidden, false);
});

test("plaza language changes keep adoption and report state, sorting invalidates a late adoption lookup", async () => {
  const code = "VP-AB1234";
  const { get, requests, state } = plazaPage("?adopt=" + code, JSON.stringify([code, null, "bad"]));
  assert.deepEqual([...state().likedCodes], [code]);
  requests[0].resolve(listResponse([{ code, name: "A" }]));
  await tick();
  state().openReports.add(code);
  get("lang-btn").handlers.click();
  assert.equal(state().targetCode, code);
  assert.ok(get("plaza-gallery").querySelector(".adopt-target"));
  assert.ok(get("plaza-gallery").querySelector(".report-strip"));
  assert.match(get("plaza-status").textContent, /Adoption target VP-AB1234/);
  const late = plazaPage("?adopt=" + code);
  late.requests[0].resolve(listResponse([]));
  await tick();
  late.get("sort-latest").handlers.click();
  late.get("lang-btn").handlers.click();
  assert.equal(late.requests[1].signal.aborted, true);
  late.requests[2].resolve(listResponse([{ name: "Latest" }]));
  late.requests[1].resolve({ ok: true, json: async () => ({ pet: { code, name: "Late" } }) });
  await tick();
  assert.equal(late.state().sort, "latest");
  assert.equal(late.state().pets[0].name, "Latest");
  assert.equal(late.state().targetCode, "");
});

test("plaza reports require HTTP success and explicit JSON success, including duplicates", () => {
  const { reportResult } = plazaPage("", "{}");
  for (const status of [404, 429, 503, 500]) {
    assert.doesNotMatch(reportResult({ ok: false, status }, { ok: true }), /^report(Done|Dup)$/);
  }
  for (const data of [null, {}, { ok: false, deduplicated: true }, { ok: 1 }]) {
    assert.equal(reportResult({ ok: true }, data), "reportFailed");
  }
  assert.equal(reportResult({ ok: true }, { ok: true }), "reportDone");
  assert.equal(reportResult({ ok: true }, { ok: true, deduplicated: true }), "reportDup");
});

test("report strip wraps its copy onto its own row and keeps both buttons on one line", () => {
  const css = fs.readFileSync(new URL("../docs/plaza.css", import.meta.url), "utf8");
  const strip = css.match(/\.report-strip\s*\{([^}]*)\}/);
  assert.ok(strip);
  assert.match(strip[1], /flex-wrap:\s*wrap/);
  assert.match(strip[1], /row-gap:\s*6px/);
  const copy = css.match(/\.report-strip > span\s*\{([^}]*)\}/);
  assert.ok(copy);
  assert.match(copy[1], /flex:\s*1 1 100%/);
  assert.match(copy[1], /line-height:\s*1\.45/);
  assert.match(copy[1], /white-space:\s*normal/);
  assert.match(copy[1], /overflow-wrap:\s*anywhere/);
  assert.match(copy[1], /min-width:\s*0/);
  assert.doesNotMatch(copy[1], /text-overflow:\s*ellipsis/);
  assert.doesNotMatch(copy[1], /white-space:\s*nowrap/);
  const buttons = css.match(/\.report-strip \.rs-confirm,\s*\.report-strip \.rs-cancel\s*\{([^}]*)\}/);
  assert.ok(buttons);
  assert.match(buttons[1], /flex-shrink:\s*0/);
  assert.match(buttons[1], /white-space:\s*nowrap/);
});
