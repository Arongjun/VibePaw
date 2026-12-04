// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Shared animated cursor pack sprite-strip & Windows .ani payload builder.
 * Lazily loads only the selected pack's 2D renderer module.
 */

import { CURSOR_STATES, resolveCursorSize, getPackById } from "./cursor-packs.js";

const RENDERER_LOADERS = {
  capybara: () => import("./capybara-renderer.js").then((m) => m.drawCapybaraCursorFrame),
  rilakkuma: () => import("./rilakkuma-renderer.js").then((m) => m.drawRilakkumaCursorFrame),
  hellokitty: () => import("./hellokitty-renderer.js").then((m) => m.drawHelloKittyCursorFrame),
  usagi: () => import("./usagi-renderer.js").then((m) => m.drawUsagiCursorFrame),
};

const loadedRenderers = new Map();

export async function loadCursorRenderer(packId = "hellokitty") {
  const id = RENDERER_LOADERS[packId] ? packId : "usagi";
  if (loadedRenderers.has(id)) return loadedRenderers.get(id);
  const fn = await RENDERER_LOADERS[id]();
  loadedRenderers.set(id, fn);
  return fn;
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
  const fctx = frameCanvas.getContext("2d", { alpha: true });

  try {
    ctx.clearRect(0, 0, sizePx, sizePx * frameCount);
    for (let f = 0; f < frameCount; f++) {
      drawFrame(fctx, stateId, f, sizePx);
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
  const fctx = frameCanvas.getContext("2d", { alpha: true });

  try {
    const frames = [];
    for (let f = 0; f < frameCount; f++) {
      drawFrame(fctx, stateId, f, sizePx);
      frames.push(frameCanvas.toDataURL("image/png").split(",")[1]);
    }
    return frames;
  } finally {
    if (own) releaseScratchCanvas(frameCanvas);
  }
}

export async function buildCursorPackPayloadAsync(packId = "hellokitty", sizeOrPx = "md", onProgress = null) {
  const pack = getPackById(packId);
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

  const states = [];
  try {
    for (let i = 0; i < CURSOR_STATES.length; i++) {
      const st = CURSOR_STATES[i];
      const customHot = pack.hotspots?.[st.id];
      const rawHotX = customHot ? customHot.hotX : st.hotX;
      const rawHotY = customHot ? customHot.hotY : st.hotY;
      const hotBase = isMac ? px : winBitmapPx;
      const hotX = Math.max(0, Math.min(hotBase - 1, Math.round((rawHotX / 128) * hotBase)));
      const hotY = Math.max(0, Math.min(hotBase - 1, Math.round((rawHotY / 128) * hotBase)));

      if (isMac) {
        const strip1xPng = renderStateVerticalStripPngBase64(drawFrame, st.id, px, frameCount, scratch1x);
        const strip2xPng = renderStateVerticalStripPngBase64(drawFrame, st.id, px * 2, frameCount, scratch2x);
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
    frameCount,
    frameDurationMs,
    states,
  };
}

export async function buildWindowsAniPackPayloadAsync(packId = "hellokitty", sizeOrPx = "md", onProgress = null) {
  const pack = getPackById(packId);
  const drawFrame = await loadCursorRenderer(pack.id);
  const size = resolveCursorSize(sizeOrPx);
  const frameCount = pack.frameCount || 8;
  const frameDurationMs = pack.frameDurationMs || 135;
  const px = size.px;
  const bitmapPx = Math.min(256, Math.max(px, Math.round(px * 1.5)));
  const frameCanvas = createScratchCanvas(bitmapPx, bitmapPx);

  const states = [];
  try {
    for (let i = 0; i < CURSOR_STATES.length; i++) {
      const st = CURSOR_STATES[i];
      const customHot = pack.hotspots?.[st.id];
      const rawHotX = customHot ? customHot.hotX : st.hotX;
      const rawHotY = customHot ? customHot.hotY : st.hotY;
      states.push({
        id: st.id,
        winKey: st.winKey,
        hotX: Math.max(0, Math.min(bitmapPx - 1, Math.round((rawHotX / 128) * bitmapPx))),
        hotY: Math.max(0, Math.min(bitmapPx - 1, Math.round((rawHotY / 128) * bitmapPx))),
        strip1xPng: null,
        strip2xPng: null,
        framesPng: renderStateFramesPngBase64(drawFrame, st.id, bitmapPx, frameCount, frameCanvas),
      });
      if (typeof onProgress === "function") {
        onProgress(i + 1, CURSOR_STATES.length, st);
      }
      if (i + 1 < CURSOR_STATES.length) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  } finally {
    releaseScratchCanvas(frameCanvas);
  }

  return {
    packId: pack.id,
    packName: pack.name,
    sizeId: size.id,
    sizePx: px,
    bitmapPx,
    frameCount,
    frameDurationMs,
    states,
  };
}
