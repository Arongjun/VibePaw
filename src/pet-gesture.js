// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw
// A short, visual-only settle. These values never drive native window movement.
export const PET_SETTLE_FRAMES = Object.freeze([
  { transform: "translateY(0) scale(1)", transformOrigin: "50% 100%", offset: 0, easing: "ease-out" },
  { transform: "translateY(0) scale(1.012, 0.978)", transformOrigin: "50% 100%", offset: 0.29, easing: "ease-out" },
  { transform: "translateY(-2px) scale(0.999, 1.004)", transformOrigin: "50% 100%", offset: 0.56, easing: "ease-in-out" },
  { transform: "translateY(0) scale(1)", transformOrigin: "50% 100%", offset: 1 },
]);
export const PET_SETTLE_DURATION_MS = 240;

export function classifyPetRelease({ pressed, dragging, cancelled, elapsed, holdMs, gentle }) {
  if (!pressed && !dragging) return "none";
  if (cancelled) return "cancel";
  if (dragging) return gentle ? "settle" : "drag";
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed < holdMs ? "tap" : "cancel";
}

export function createPetDragMotion() {
  let last = null;
  let speed = 0;
  let lastMoveAt = -Infinity;
  function observe(p, time) {
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y) || !Number.isFinite(time)) return;
    if (last && time <= last.time) return;
    if (last) {
      const d = Math.hypot(p.x - last.x, p.y - last.y);
      if (d >= 0.25) {
        speed = d * 1000 / Math.max(12, time - last.time);
        lastMoveAt = time;
      }
    }
    last = { x: p.x, y: p.y, time };
  }
  return {
    reset(p, time) {
      last = null;
      speed = 0;
      lastMoveAt = -Infinity;
      observe(p, time);
    },
    observe,
    gentleAt(now) {
      if (!last || !Number.isFinite(now) || now < last.time) return false;
      return speed <= 210 || now - lastMoveAt >= 145;
    },
  };
}
