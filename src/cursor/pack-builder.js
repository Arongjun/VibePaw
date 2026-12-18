// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Shared animated cursor pack sprite-strip & Windows .ani payload builder.
 * Lazily loads only the selected pack's 2D renderer module.
 */

import { CURSOR_STATES, resolveCursorSize, getPackById } from "./cursor-packs.js";
import { renderStickerFrame } from "./cursor-kit.js";

// Each painter exposes a local event-driven artist. Only the selected family
// is loaded. Do not capture a Studio instance in the exporter: selection and
// click state cannot be baked into a system animation.
const winter = () => import("./winter-ribbon.js").then((m) => m.createDuo);
const orchard = () => import("./citrus-custard.js").then((m) => m.createPair);
const honey = () => import("./light-honey.js").then((m) => m.createDimoRila);
const RENDERER_LOADERS = {
  capybara: orchard,
  rilakkuma: honey,
  hellokitty: winter,
  usagi: orchard,
  naiwa: winter,
  dimo: honey,
  xiaohei: () => import("./moon-cat.js").then((m) => m.createXiaohei),
};

export async function createCursorArtist(packId) {
  if (!Object.hasOwn(RENDERER_LOADERS, packId)) throw new Error("未知的鼠标指针主题");
  const create = await RENDERER_LOADERS[packId]();
  return create(packId);
}

// Reserve the same transparent guard band for all frames. Art wider than the
// review square is fitted uniformly about the functional point (never cropped).
const fit = {
  naiwa: { horizontal: .92, person: .95, pin: .96 },
  hellokitty: { horizontal: .96 },
  dimo: { normal: .93, help: .96, working: .96, precision: .87, handwriting: .94,
    unavailable: .87, diagonal1: .96, diagonal2: .92, move: .87, link: .86, pin: .93, person: .93 },
  rilakkuma: { move: .97 },
};

// One full rotation around the loop boundary for spinners and clocks. Periods
// below are in painter-time milliseconds, not changes to native frame timing.
const turn = Math.PI * 2000;
const periods = {
  naiwa: [1480, 1550, 1080], hellokitty: [1480, 1550, 1080],
  capybara: [turn/2.29, turn/4, turn/3.7], usagi: [turn/3.15, turn/4, turn/3.7],
  dimo: [turn/4.2, turn/5.5, turn/3.8], rilakkuma: [turn/4.2, turn/5.5, turn/3.8],
  xiaohei: [1900, 1370, 1510],
};

const loadedRenderers = new Map();
const kittyWandStates = new Set(["normal", "help", "working", "pin", "person"]);

// Cursor bytes carry integer registration coordinates. Use the same rounding
// when drawing Kitty's point so small and fractional-DPI images do not leave
// the effective hotspot on an anti-aliased fringe.
const rasterHotspot = (coordinate, size) =>
  Math.max(0, Math.min(size - 1, Math.round(coordinate * size / 128)));

export async function loadCursorRenderer(packId = "hellokitty") {
  if (loadedRenderers.has(packId)) return loadedRenderers.get(packId);
  const artist = await createCursorArtist(packId);
  const pack = getPackById(packId);
  const [busy, working, idle] = periods[packId];
  const draw = (ctx, state, index, size = 128, logicalSize = size) => {
    const hotspot = pack.hotspots[state];
    if (!Object.hasOwn(pack.hotspots, state)) throw new Error("未知的鼠标指针状态");
    const alignTip = packId === "hellokitty" && kittyWandStates.has(state);
    const x = alignTip ? rasterHotspot(hotspot.hotX, logicalSize) * 128 / logicalSize : hotspot.hotX;
    const y = alignTip ? rasterHotspot(hotspot.hotY, logicalSize) * 128 / logicalSize : hotspot.hotY;
    const phase = ((index % 8) + 8) % 8 / 8;
    const period = state === "busy" ? busy : state === "working" ? working : idle;
    artist.reset();
    artist.input({ type: "statechange", state, timeMs: 0, x: 0, y: 0 });
    renderStickerFrame(ctx, size, (scene) => {
      artist.draw(scene, x, y, period * phase, {
        scale: 2 * (fit[packId]?.[state] ?? 1),
        dark: false,
        trail: false,
        nativePhase: phase,
      });
    });
  };
  loadedRenderers.set(packId, draw);
  return draw;
}

export function createScratchCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

export function releaseScratchCanvas(c) {
  if (!c) return;
  c.width = 0;
  c.height = 0;
}

// Export only: a blank bitmap must not reach the operating system as a pointer.
export function assertVisibleCursorFrame(context, sizePx, stateId, frameIndex) {
  const { data } = context.getImageData(0, 0, sizePx, sizePx);
  for (let alpha = 3; alpha < data.length; alpha += 4) {
    if (data[alpha] !== 0) return;
  }
  throw new Error(`鼠标指针 ${stateId} 的第 ${frameIndex + 1} 帧为空，已保留当前指针设置。`);
}

export function renderStateVerticalStripPngBase64(drawFrame, stateId, sizePx, frameCount = 8, scratch = null) {
  const ownStrip = !scratch?.strip;
  const ownFrame = !scratch?.frame;
  const canvas = scratch?.strip || createScratchCanvas(sizePx, sizePx * frameCount);
  const frameCanvas = scratch?.frame || createScratchCanvas(sizePx, sizePx);
  if (canvas.width !== sizePx) canvas.width = sizePx;
  if (canvas.height !== sizePx * frameCount) canvas.height = sizePx * frameCount;
  if (frameCanvas.width !== sizePx) frameCanvas.width = sizePx;
  if (frameCanvas.height !== sizePx) frameCanvas.height = sizePx;
  const ctx = canvas.getContext("2d", { alpha: true });
  const fctx = frameCanvas.getContext("2d", { alpha: true, willReadFrequently: true });

  try {
    ctx.clearRect(0, 0, sizePx, sizePx * frameCount);
    for (let f = 0; f < frameCount; f++) {
      fctx.clearRect(0, 0, sizePx, sizePx);
      drawFrame(fctx, stateId, f, sizePx);
      assertVisibleCursorFrame(fctx, sizePx, stateId, f);
      ctx.drawImage(frameCanvas, 0, f * sizePx);
    }
    return canvas.toDataURL("image/png").split(",")[1];
  } finally {
    if (ownStrip) releaseScratchCanvas(canvas);
    if (ownFrame) releaseScratchCanvas(frameCanvas);
  }
}

export function renderStateFramesPngBase64(drawFrame, stateId, sizePx, frameCount = 8, scratchFrame = null) {
  const own = !scratchFrame;
  const frameCanvas = scratchFrame || createScratchCanvas(sizePx, sizePx);
  if (frameCanvas.width !== sizePx) frameCanvas.width = sizePx;
  if (frameCanvas.height !== sizePx) frameCanvas.height = sizePx;
  const fctx = frameCanvas.getContext("2d", { alpha: true, willReadFrequently: true });

  try {
    const frames = [];
    for (let f = 0; f < frameCount; f++) {
      fctx.clearRect(0, 0, sizePx, sizePx);
      drawFrame(fctx, stateId, f, sizePx);
      assertVisibleCursorFrame(fctx, sizePx, stateId, f);
      frames.push(frameCanvas.toDataURL("image/png").split(",")[1]);
    }
    return frames;
  } finally {
    if (own) releaseScratchCanvas(frameCanvas);
  }
}

export async function buildCursorPackPayloadAsync(packId = "hellokitty", sizeOrPx = "md", onProgress = null) {
  const pack = getPackById(packId);
  if (!pack) throw new Error("未知的鼠标指针主题");
  const drawFrame = await loadCursorRenderer(pack.id);
  const size = resolveCursorSize(sizeOrPx);
  const frameCount = pack.frameCount || 8;
  const frameDurationMs = pack.frameDurationMs || 135;
  const px = size.px;
  const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
  const winDpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const winBitmapPx = Math.min(256, Math.max(px, Math.round(px * winDpr)));

  const scratch1x = isMac
    ? { strip: createScratchCanvas(px, px * frameCount), frame: createScratchCanvas(px, px) }
    : null;
  const scratch2x = isMac
    ? { strip: createScratchCanvas(px * 2, px * 2 * frameCount), frame: createScratchCanvas(px * 2, px * 2) }
    : null;
  const winFrame = isMac ? null : createScratchCanvas(winBitmapPx, winBitmapPx);
  // CoreGraphics gets one logical hotspot for both cursor strips, not a
  // second independently rounded 2× coordinate.
  const drawMac2x = (ctx, state, index, sizePx) => drawFrame(ctx, state, index, sizePx, px);

  const states = [];
  try {
    for (let i = 0; i < CURSOR_STATES.length; i++) {
      const st = CURSOR_STATES[i];
      const customHot = pack.hotspots?.[st.id];
      const rawHotX = customHot ? customHot.hotX : st.hotX;
      const rawHotY = customHot ? customHot.hotY : st.hotY;
      const hotBase = isMac ? px : winBitmapPx;
      const hotX = rasterHotspot(rawHotX, hotBase);
      const hotY = rasterHotspot(rawHotY, hotBase);

      if (isMac) {
        const strip1xPng = renderStateVerticalStripPngBase64(drawFrame, st.id, px, frameCount, scratch1x);
        const strip2xPng = renderStateVerticalStripPngBase64(drawMac2x, st.id, px * 2, frameCount, scratch2x);
        states.push({
          id: st.id,
          winKey: st.winKey,
          hotX,
          hotY,
          strip1xPng,
          strip2xPng,
          framesPng: [],
        });
      } else {
        const framesPng = renderStateFramesPngBase64(drawFrame, st.id, winBitmapPx, frameCount, winFrame);
        states.push({
          id: st.id,
          winKey: st.winKey,
          hotX,
          hotY,
          strip1xPng: null,
          strip2xPng: null,
          framesPng,
        });
      }

      if (typeof onProgress === "function") {
        onProgress(i + 1, CURSOR_STATES.length, st);
      }
      if (i + 1 < CURSOR_STATES.length) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  } finally {
    releaseScratchCanvas(scratch1x?.strip);
    releaseScratchCanvas(scratch1x?.frame);
    releaseScratchCanvas(scratch2x?.strip);
    releaseScratchCanvas(scratch2x?.frame);
    releaseScratchCanvas(winFrame);
  }

  return {
    packId: pack.id,
    packName: pack.name,
    sizeId: size.id,
    sizePx: px,
    bitmapPx: isMac ? px : winBitmapPx,
    bitmapDpr: isMac ? null : winDpr,
    frameCount,
    frameDurationMs,
    states,
  };
}
