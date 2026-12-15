// SPDX-License-Identifier: GPL-3.0-only
// Read-only secondary screen. No IPC, cursor hooks, pointer listeners or audio.
import { SnowEngine } from "./snow-engine.js";
import { SnowRenderer, SpriteAtlas } from "./snow-overlay.js";

export const MIRROR_PIXEL_BUDGET = 4_000_000;
export const MIRROR_FRAME_MS = 1000 / 30;

export function mirrorRaster(w, h, dpr) {
  if (![w, h, dpr].every(Number.isFinite) || w < 1 || h < 1 || dpr <= 0) return null;
  const scale = Math.min(3, dpr, Math.sqrt(MIRROR_PIXEL_BUDGET / (w * h)), 8192 / Math.max(w, h));
  return { scale, w: Math.max(1, Math.floor(w * scale)), h: Math.max(1, Math.floor(h * scale)) };
}

export function createSnowMirror(canvas, {
  platformDefault = "windows",
  raf = (fn) => requestAnimationFrame(fn),
  cancel = (id) => cancelAnimationFrame(id),
  viewport = null,
  makeRenderer = (g, e, scale) => new SnowRenderer(g, e, {
    atlas: new SpriteAtlas({ scale: Math.min(2, Math.max(1, scale)) }).bake(), dpr: scale,
  }),
} = {}) {
  const engine = new SnowEngine({ enabled: false, interactiveMode: false, audioEnabled: false });
  const ctx = canvas.getContext("2d", { alpha: true });
  let renderer = null, id = null, last = null, rasterKey = "";
  let generation = null, seq = -1, layout = null, gone = false, paused = true;
  engine.setPlatform(platformDefault);
  engine.festival.nativeQuiet = true;
  engine._nextMeteor = Infinity;

  function sleep() {
    if (id !== null) cancel(id);
    id = last = null;
    renderer?.releaseLedgeStrip();
    renderer = null;
    rasterKey = "";
    canvas.hidden = true;
    if (canvas.width || canvas.height) canvas.width = canvas.height = 0;
  }

  function goodViewport() {
    if (!layout || !viewport) return true;
    const actual = viewport();
    return Math.abs(actual.w - layout.w) <= 2 && Math.abs(actual.h - layout.h) <= 2 &&
      Math.abs(actual.dpr - layout.dpr) <= 0.02;
  }

  function paint(t) {
    id = null;
    if (gone || paused || !layout || !ctx) return;
    if (!goodViewport()) return sleep();
    id = raf(paint);
    if (last !== null && t - last + 0.5 < MIRROR_FRAME_MS) return;
    const dt = last === null ? 1 / 30 : Math.min(0.05, Math.max(0, (t - last) / 1000));
    last = t;
    const { w, h, dpr } = layout;
    const left = engine.snowBounds.left;
    const drawW = engine.snowBounds.right - left;
    const raster = mirrorRaster(drawW, h, dpr);
    if (!raster) { paused = true; return sleep(); }
    renderer ??= makeRenderer(ctx, engine, raster.scale);
    const key = [w, h, dpr, left, drawW].join(":");
    if (rasterKey !== key) {
      canvas.style.left = left ? left + "px" : "";
      canvas.style.width = drawW + "px";
      canvas.style.height = h + "px";
      if (canvas.width !== raster.w) canvas.width = raster.w;
      if (canvas.height !== raster.h) canvas.height = raster.h;
      renderer.setView(w, h, raster.scale, left);
      rasterKey = key;
    }
    engine.step(dt);
    engine.drainEvents();
    renderer.draw();
    canvas.hidden = false;
  }

  function receive(packet) {
    if (gone || !packet || !Number.isSafeInteger(packet.generation) || packet.generation < 1 ||
        !Number.isSafeInteger(packet.seq) || packet.seq < 1) return false;
    if (generation !== null && (generation !== packet.generation || packet.seq <= seq)) return false;
    const g = packet.surfaces;
    if (!g || ![g.screenW, g.screenH, g.scaleFactor, g.tsMs].every(Number.isFinite) ||
        g.screenW < 80 || g.screenH < 80 || g.screenW > 16384 || g.screenH > 16384 ||
        g.scaleFactor <= 0 || g.scaleFactor > 8) return false;
    if (layout && (g.screenW !== layout.w || g.screenH !== layout.h || g.scaleFactor !== layout.dpr)) {
      // A document is tied to one unchanged native host. Do not reuse a
      // backing store on another monitor while DPI notifications are racing.
      paused = gone = true;
      sleep();
      return false;
    }
    if (generation === null && typeof packet.cfg?.enabled !== "boolean") return false;
    generation = packet.generation;
    seq = packet.seq;
    layout = { w: g.screenW, h: g.screenH, dpr: g.scaleFactor };
    if (packet.cfg) engine.setConfig({ ...packet.cfg, interactiveMode: false, audioEnabled: false, autoClear: false });
    const fs = packet.env?.fullscreenActive === true || g.fullscreenActive === true;
    engine.setEnvironment({
      platform: packet.env?.platform ?? platformDefault,
      batterySaverActive: packet.env?.batterySaverActive === true,
      reducedMotion: packet.env?.reducedMotion === true,
      fullscreenActive: fs,
      interactiveMode: false,
    });
    engine.festival.nativeQuiet = true;
    engine.reducedMotion = packet.env?.reducedMotion === true;
    const blocked = !engine.config.enabled || fs || packet.env?.captureBlocked === true;
    if (blocked || !ctx) { paused = true; sleep(); return true; }
    engine.syncSurfaces(paused ? { ...g, spaceSwitched: true } : g);
    paused = false;
    if (id === null) id = raf(paint);
    return true;
  }

  return { receive, engine, checkViewport() {
    if (!goodViewport()) sleep();
    else if (!paused && !gone && id === null) id = raf(paint);
  }, dispose() { gone = paused = true; sleep(); } };
}

const canvas = typeof document !== "undefined" && document.getElementById("snow-mirror");
if (canvas) {
  const mirror = createSnowMirror(canvas, {
    viewport: () => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio }),
  });
  Object.defineProperty(window, "__VP_SNOW_MIRROR__", { value: mirror.receive });
  // Deferred first-show resize is normal; only draw after viewport agreement.
  window.addEventListener("resize", mirror.checkViewport);
  window.addEventListener("pagehide", () => mirror.dispose(), { once: true });
}
