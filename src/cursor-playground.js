// SPDX-License-Identifier: GPL-3.0-only
// A passive preview, scoped to one element. Do not subscribe to system input,
// read typed text or change how the browser handles selection or focus.
import { createStudioReaction } from "./cursor/click-reaction.js";

export function createPlayground(states, getSize) {
  const response = createStudioReaction();
  let theme;
  const pad = document.querySelector("#cursor-playground");
  const enabled = document.querySelector("#test-effects");
  const layer = document.querySelector("#cursor-playground-layer");
  const ctx = layer.getContext("2d", { alpha: true });
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  for (const state of states) {
    if (pad.querySelector('[data-preview="' + state.id + '"]')) continue;
    const chip = document.createElement("span");
    chip.className = "cs-test-chip";
    chip.textContent = state.zh;
    chip.dataset.preview = state.id;
    chip.style.cursor = state.cssCursor;
    pad.insertBefore(chip, layer);
  }

  let artist = null, active = false, hold = "", state = "", animation = 0;
  let x = 0, y = 0, lastInput = 0, lastPaint = -Infinity;
  function stop() {
    active = false;
    cancelAnimationFrame(animation);
    animation = 0;
    state = hold = "";
    lastPaint = -Infinity;
    pad.classList.remove("is-playing");
    artist?.reset();
    response.reset();
    // Release backing stores when hidden, including on display changes.
    layer.width = layer.height = 0;
  }

  function paint(t) {
    animation = 0;
    if (!active) return;
    try {
      ctx.clearRect(0, 0, layer.width, layer.height);
      ctx.save();
      try {
        // This pad alone owns the entire normal cursor. Never layer a second
        // actor on top of a platform cursor or trigger a burst on a drag.
        const duet = state === "normal" && (theme === "naiwa" || theme === "hellokitty");
        if (!duet && !reduced.matches) response.draw(ctx, theme, t);
        artist.draw(ctx, x, y, t, {
          duetLayer: duet ? "both" : undefined, tapAgeMs: duet ? response.tapAge(t) : Infinity,
          dark: false, scale: getSize() / 64, trail: !reduced.matches, reduceMotion: reduced.matches,
        });
      } finally {
        ctx.restore();
      }
      lastPaint = t;
      pad.classList.add("is-playing");
      // Enough time to let the last trail disperse, with no permanent idle loop.
      if (!reduced.matches && (t - lastInput < 500 || state === "busy" || state === "working")) {
        animation = requestAnimationFrame(tick);
      }
    } catch (error) {
      stop();
      console.warn("Cursor preview stopped", error);
    }
  }

  function tick(t) {
    if (!active) return;
    if (t - lastPaint < (t - lastInput < 150 ? 12 : 30)) {
      animation = requestAnimationFrame(tick);
      return;
    }
    paint(t);
  }

  function handle(event) {
    if (!enabled.checked || !artist || !ctx || !event.isPrimary || event.pointerType === "touch") return;
    if (event.type === "pointerdown" && event.button !== 0) return;
    const box = pad.getBoundingClientRect();
    x = event.clientX - box.left;
    y = event.clientY - box.top;
    if (x < 0 || y < 0 || x >= box.width || y >= box.height) return stop();
    if (!active) {
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      layer.width = Math.ceil(box.width * dpr);
      layer.height = Math.ceil(box.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      active = true;
    }
    const over = event.target.closest("[data-preview]")?.dataset.preview || "normal";
    const { type, button, buttons, pointerId } = event;
    lastInput = performance.now();
    const send = (type) => artist.input({ type, x, y, timeMs: lastInput, button, buttons, pointerId, state });
    if (type === "pointermove" && hold && !(buttons & 1)) {
      send("pointerup");
      hold = "";
    }
    if (type === "pointerdown") hold = over;
    response.input({ type, x, y, button, buttons, state: hold || over, timeMs: lastInput });
    if (state !== (hold || over)) {
      state = hold || over;
      send("statechange");
    }
    send(type);
    if (type === "pointerup") hold = "";
    if (!animation || type !== "pointermove" || reduced.matches) {
      cancelAnimationFrame(animation);
      paint(lastInput);
    }
  }

  for (const type of ["pointermove", "pointerdown", "pointerup"]) {
    pad.addEventListener(type, (event) => {
      try { handle(event); } catch (error) { stop(); console.warn("Cursor preview input failed", error); }
    }, { passive: true });
  }
  for (const type of ["pointerleave", "pointercancel", "lostpointercapture"]) pad.addEventListener(type, stop);
  enabled.addEventListener("change", stop);
  reduced.addEventListener("change", stop);
  window.addEventListener("blur", stop);
  window.addEventListener("resize", stop);
  window.addEventListener("scroll", stop, { passive: true });
  document.addEventListener("visibilitychange", stop);
  new ResizeObserver(stop).observe(pad);
  return { setArtist(next, id) { stop(); artist = next; theme = id; } };
}
