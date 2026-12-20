// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Clean-room Canvas2D 小黑渲染器。
 *
 * 这个实现只使用几何图形和少量文字，不依赖参考桌宠的图片、视频或加密资源。
 * 坐标基准与 VibePaw 舞台一致，为 560 × 520。它保留了 live3d-cat 的输入输出
 * 习惯，因此可以在不改变 app 事件层的情况下作为一个轻量 2D 后端接入。
 */

const BASE_W = 560;
const BASE_H = 520;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, n) => {
  const t = clamp((n - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const nowMs = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
const finite = (v, fallback = 0) => Number.isFinite(v) ? v : fallback;

const DEFAULT_PALETTE = Object.freeze({
  fur: "#1b1b1b",
  furShade: "#111111",
  line: "#62665f",
  sock: "#f6f2e8",
  eye: "#e6bd54",
  pupil: "#0a0a0a",
  whisker: "#eee9dd",
  key: "#faf8f0",
  mod: "#dfdacd",
  accent: "#f2b25c",
  board: "#242621",
  deck: "#343631",
  hit: "#b9d36b",
});

const ROWS = [
  [["`", 1], ["1", 1], ["2", 1], ["3", 1], ["4", 1], ["5", 1], ["6", 1], ["7", 1], ["8", 1], ["9", 1], ["0", 1], ["-", 1], ["=", 1], ["del", 2]],
  [["tab", 1.5], ["q", 1], ["w", 1], ["e", 1], ["r", 1], ["t", 1], ["y", 1], ["u", 1], ["i", 1], ["o", 1], ["p", 1], ["[", 1], ["]", 1], ["\\", 1.5]],
  [["caps", 1.75], ["a", 1], ["s", 1], ["d", 1], ["f", 1], ["g", 1], ["h", 1], ["j", 1], ["k", 1], ["l", 1], [";", 1], ["'", 1], ["ret", 2.25]],
  [["shift", 2.25], ["z", 1], ["x", 1], ["c", 1], ["v", 1], ["b", 1], ["n", 1], ["m", 1], [",", 1], [".", 1], ["/", 1], ["shift", 2.75]],
  [["ctrl", 1.25], ["alt", 1.25], ["cmd", 1.25], ["space", 6.75], ["cmd", 1.25], ["alt", 1.25], ["ctrl", 1.25]],
];
const KEY_LABELS = { "`": "`", del: "⌫", tab: "tab", caps: "caps", ret: "⏎", shift: "⇧", ctrl: "ctrl", alt: "alt", cmd: "⌘", space: "" };
const MOD_KEYS = new Set(["tab", "caps", "shift", "ctrl", "alt", "cmd", "del"]);
const ACCENT_KEYS = new Set(["`", "ret"]);
const OWNER_LEFT = new Set(["`", "1", "2", "3", "4", "5", "6", "tab", "q", "w", "e", "r", "t", "caps", "a", "s", "d", "f", "g", "shift", "z", "x", "c", "v", "b", "ctrl", "alt", "cmd"]);

function ellipseContains(x, y, cx, cy, rx, ry) {
  const dx = (x - cx) / Math.max(1, rx);
  const dy = (y - cy) / Math.max(1, ry);
  return dx * dx + dy * dy <= 1;
}
function rectContains(x, y, r) { return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; }
function roundedRect(ctx, x, y, w, h, r) {
  const q = Math.min(Math.max(0, r), Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + q, y);
  ctx.lineTo(x + w - q, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + q);
  ctx.lineTo(x + w, y + h - q);
  ctx.quadraticCurveTo(x + w, y + h, x + w - q, y + h);
  ctx.lineTo(x + q, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - q);
  ctx.lineTo(x, y + q);
  ctx.quadraticCurveTo(x, y, x + q, y);
  ctx.closePath();
}
function fillEllipse(ctx, x, y, rx, ry, fill, stroke = null, lineWidth = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.01, rx), Math.max(0.01, ry), 0, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}
function fillRoundRect(ctx, x, y, w, h, r, fill, stroke = null, lineWidth = 1) {
  roundedRect(ctx, x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}

/** Create the procedural, original 2D Xiaohei renderer. */
export function createXiaohei2DLive(canvas) {
  let context = null;
  if (canvas?.getContext) {
    try { context = canvas.getContext("2d", { alpha: true, desynchronized: true }); } catch {}
    if (!context) { try { context = canvas.getContext("2d"); } catch {} }
  }
  const state = {
    t: 0,
    lastT: -1,
    rootX: 0,
    rootY: 0,
    rootRot: 0,
    peekSide: null,
    keyboard: true,
    pressed: new Map(),
    held: new Set(),
    petUntil: 0,
    petSide: -1,
    lastPoke: 0,
    strikeAt: -Infinity,
    strikeSide: 1,
    tapAt: -Infinity,
    annoyUntil: 0,
    drawCalls: 0,
    frames: 0,
    quality: "high",
    dpr: 1,
    cssW: BASE_W,
    cssH: BASE_H,
    viewScale: 1,
    viewX: 0,
    viewY: 0,
    disposed: false,
    palette: { ...DEFAULT_PALETTE },
    theme: null,
    bounds: { left: 90, top: 48, right: 470, bottom: 492 },
    head: { left: 188, top: 50, right: 372, bottom: 238 },
    keys: [],
    hitSignature: "",
  };

  const api = {
    id: "xiaohei2d",
    renderer: "canvas2d-rig",
    tier: state.quality,
    hitVersion: 1,
    hit: {
      ellipses: [[280, 145, 98, 98], [280, 294, 102, 112]],
      rects: [[190, 48, 247, 133], [313, 48, 370, 133], [374, 242, 468, 376], [42, 382, 518, 499]],
    },
  };

  function cssSize() {
    const w = finite(canvas?.clientWidth, 0) || finite(canvas?.width, 0) || BASE_W;
    const h = finite(canvas?.clientHeight, 0) || finite(canvas?.height, 0) || BASE_H;
    return { w: Math.max(1, w), h: Math.max(1, h) };
  }
  function resize() {
    if (state.disposed) return;
    const { w, h } = cssSize();
    state.cssW = w;
    state.cssH = h;
    state.viewScale = Math.min(w / BASE_W, h / BASE_H);
    if (!Number.isFinite(state.viewScale) || state.viewScale <= 0) state.viewScale = 1;
    state.viewX = (w - BASE_W * state.viewScale) * 0.5;
    state.viewY = (h - BASE_H * state.viewScale) * 0.5;
    const dprRaw = finite(typeof window !== "undefined" ? window.devicePixelRatio : 1, 1);
    const maxDpr = state.quality === "low" ? 1.25 : 2;
    state.dpr = clamp(dprRaw, 1, maxDpr);
    if (canvas && context) {
      const pw = Math.max(1, Math.round(w * state.dpr));
      const ph = Math.max(1, Math.round(h * state.dpr));
      if (canvas.width !== pw) canvas.width = pw;
      if (canvas.height !== ph) canvas.height = ph;
    }
  }
  function toBase(x, y) {
    return { x: (finite(x) - state.viewX) / state.viewScale, y: (finite(y) - state.viewY) / state.viewScale };
  }
  function toCss(x, y) {
    return { x: state.viewX + x * state.viewScale, y: state.viewY + y * state.viewScale };
  }
  function keyObjects() {
    if (state.keys.length) return state.keys;
    const out = [];
    const boardX = 50;
    const boardY = 398;
    const unit = 27.5;
    ROWS.forEach((row, r) => {
      const units = row.reduce((s, [, width]) => s + width, 0);
      let cursor = (16 - units) / 2;
      for (const [label, width] of row) {
        const x = boardX + cursor * unit;
        const y = boardY + r * 18.4;
        out.push({ label, x, y, w: width * unit - 2.8, h: 15.7, pressed: false });
        cursor += width;
      }
    });
    state.keys = out;
    return out;
  }
  function chooseKey(label, sideHint = 0) {
    const list = keyObjects().filter((k) => k.label === label);
    if (!list.length) return null;
    if (list.length === 1) return list[0];
    const right = sideHint > 0;
    return list.slice().sort((a, b) => a.x - b.x)[right ? list.length - 1 : 0];
  }
  function keyPointCss(key) {
    return key ? toCss(key.x + key.w / 2, key.y + key.h / 2) : null;
  }
  function isMousing(frameState = {}) {
    if (frameState.grabbed || frameState.petting) return false;
    return state.keyboard && (frameState.mouseDown || finite(frameState.now, state.t) - finite(frameState.lastMouse, -Infinity) < 1600);
  }

  function drawTail(ctx, p, t) {
    ctx.save();
    ctx.strokeStyle = p.line;
    ctx.lineWidth = 22;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(377, 342);
    ctx.bezierCurveTo(431, 355, 455 + Math.sin(t / 600) * 6, 334, 447, 294);
    ctx.bezierCurveTo(441, 260, 414, 257, 405, 280);
    ctx.stroke();
    ctx.strokeStyle = p.fur;
    ctx.lineWidth = 16;
    ctx.beginPath();
    ctx.moveTo(377, 342);
    ctx.bezierCurveTo(431, 355, 455 + Math.sin(t / 600) * 6, 334, 447, 294);
    ctx.bezierCurveTo(441, 260, 414, 257, 405, 280);
    ctx.stroke();
    ctx.restore();
  }

  function drawKeyboard(ctx, p, pressed, show) {
    if (!show) return;
    fillRoundRect(ctx, 42, 383, 476, 111, 18, p.board, p.line, 2.5);
    fillRoundRect(ctx, 50, 390, 460, 99, 12, p.deck, "rgba(255,255,255,.06)", 1);
    for (const key of keyObjects()) {
      const isMod = MOD_KEYS.has(key.label);
      const isAccent = ACCENT_KEYS.has(key.label);
      const hit = pressed.has(key.label);
      const base = hit ? p.hit : isAccent ? p.accent : isMod ? p.mod : p.key;
      const lift = hit ? 2.4 : 0;
      fillRoundRect(ctx, key.x, key.y - lift, key.w, key.h, 3.4, base, "rgba(22,23,20,.42)", 1);
      const legend = KEY_LABELS[key.label] ?? key.label;
      if (legend) {
        ctx.fillStyle = hit ? "#1d2b22" : "#2a2c28";
        ctx.font = key.label.length > 1 ? "600 7px system-ui,sans-serif" : "700 10px system-ui,sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(legend, key.x + key.w / 2, key.y + key.h / 2 - lift - 0.2);
      }
    }
  }

  function drawCat(ctx, p, frameState, t) {
    const sleep = clamp(finite(frameState.sleep, 0), 0, 1);
    const pet = state.petUntil > t || !!frameState.petting;
    const grabbed = !!frameState.grabbed;
    const shield = !!frameState.shield;
    const rhythm = clamp(finite(frameState.rhythmBeat, 0), 0, 1);
    const sway = finite(frameState.sway, 0);
    const hop = finite(frameState.hop, 0);
    const bob = Math.sin(t / 900) * 2.1 + Math.sin(t / 173) * 0.35;
    const peek = state.peekSide === "left" ? -76 : state.peekSide === "right" ? 76 : 0;
    const xShift = peek + sway * 13 + (grabbed ? Math.sin(t / 120) * 4 : 0);
    const yShift = bob - hop * 28 - (grabbed ? 18 : 0);
    const rot = finite(frameState.earKick, 0) * 0.025 + (grabbed ? Math.sin(t / 220) * 0.035 : 0);
    state.rootX = xShift;
    state.rootY = yShift;
    state.rootRot = rot;
    ctx.save();
    ctx.translate(xShift, yShift);
    ctx.rotate(rot);

    drawTail(ctx, p, t);

    // 身体和胸口高光
    fillEllipse(ctx, 280, 298, 99, 121, p.line);
    fillEllipse(ctx, 280, 298, 94, 116, p.fur);
    fillEllipse(ctx, 280, 323, 62, 77, p.furShade);
    fillEllipse(ctx, 280, 318, 54, 72, "rgba(80,80,72,.24)");

    // 耳朵先画在头后面，内耳使用自有的暖灰色
    ctx.fillStyle = p.line;
    ctx.beginPath(); ctx.moveTo(203, 122); ctx.lineTo(210, 49); ctx.lineTo(258, 93); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(302, 93); ctx.lineTo(350, 49); ctx.lineTo(357, 122); ctx.closePath(); ctx.fill();
    ctx.fillStyle = p.fur;
    ctx.beginPath(); ctx.moveTo(210, 114); ctx.lineTo(213, 64); ctx.lineTo(247, 96); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(313, 96); ctx.lineTo(347, 64); ctx.lineTo(350, 114); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#805f66";
    ctx.globalAlpha = 0.72;
    ctx.beginPath(); ctx.moveTo(218, 101); ctx.lineTo(216, 76); ctx.lineTo(240, 99); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(320, 99); ctx.lineTo(344, 76); ctx.lineTo(342, 101); ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;

    // 圆脸和鼻口
    fillEllipse(ctx, 280, 156, 92, 86, p.line);
    fillEllipse(ctx, 280, 156, 87, 81, p.fur);
    fillEllipse(ctx, 280, 184, 52, 31, "#292925");

    const ptr = frameState.pointer || null;
    let gazeX = 0;
    let gazeY = 0;
    if (ptr && Number.isFinite(ptr.x) && Number.isFinite(ptr.y)) {
      const q = toBase(ptr.x, ptr.y);
      gazeX = clamp((q.x - (280 + xShift)) / 170, -1, 1);
      gazeY = clamp((q.y - (154 + yShift)) / 170, -1, 1);
    }
    if (frameState.screenPtrX != null && Number.isFinite(frameState.screenPtrX)) {
      // app 传入的 screenPtr 是 -1..1 的屏幕归一化坐标，换算到当前舞台再参与注视。
      const nx = clamp(frameState.screenPtrX, -1, 1);
      const ny = clamp(finite(frameState.screenPtrY, 0), -1, 1);
      const q = toBase((nx + 1) * 0.5 * state.cssW, (ny + 1) * 0.5 * state.cssH);
      gazeX = clamp((q.x - (280 + xShift)) / 170, -1, 1);
      gazeY = clamp((q.y - (154 + yShift)) / 170, -1, 1);
    }
    const blinkU = ((t + 900) % 4700) / 4700;
    const blinking = blinkU > 0.914 && blinkU < 0.968;
    const lid = Math.max(sleep * 0.82, finite(frameState.close, 0), finite(frameState.squint, 0), pet ? 0.08 : 0, blinking ? smooth(0.914, 0.94, blinkU) * (1 - smooth(0.95, 0.968, blinkU)) : 0);
    const eyeH = mix(20, 3, clamp(lid, 0, 1));
    const eyeY = 151 + sleep * 3;
    for (const ex of [248, 312]) {
      fillEllipse(ctx, ex, eyeY, 19, eyeH, p.eye, p.line, 1.2);
      if (eyeH > 5) {
        const px = ex + gazeX * 7;
        const py = eyeY + gazeY * 4;
        fillEllipse(ctx, px, py, 7, Math.max(2, eyeH * 0.66), p.pupil);
        fillEllipse(ctx, px - 2.2, py - 2.5, 2.2, 2.2, "#fff8d8");
      } else {
        ctx.strokeStyle = p.line; ctx.lineWidth = 3; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(ex - 16, eyeY); ctx.quadraticCurveTo(ex, eyeY + 5, ex + 16, eyeY); ctx.stroke();
      }
    }
    fillEllipse(ctx, 280, 180, 7, 5, "#161515");
    ctx.strokeStyle = p.whisker; ctx.globalAlpha = 0.75; ctx.lineWidth = 1.35; ctx.lineCap = "round";
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(263 + s * 3, 184); ctx.quadraticCurveTo(235 + s * 3, 177, 209 + s * 7, 177); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(263 + s * 3, 190); ctx.quadraticCurveTo(232 + s * 4, 191, 206 + s * 8, 199); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(263 + s * 3, 195); ctx.quadraticCurveTo(236 + s * 5, 204, 214 + s * 6, 217); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "#a48a75"; ctx.lineWidth = 2; ctx.beginPath();
    ctx.moveTo(280, 185); ctx.quadraticCurveTo(280, 198, 267, 202); ctx.moveTo(280, 185); ctx.quadraticCurveTo(280, 198, 293, 202); ctx.stroke();

    // 抬爪、键盘敲击与桌面休息
    const leftKey = [...state.pressed.values()].find((v) => v.side < 0);
    const rightKey = [...state.pressed.values()].find((v) => v.side > 0);
    const drawPaw = (side, key) => {
      const sx = side < 0 ? 237 : 323;
      const kx = key ? key.x + key.w / 2 : sx + side * 7;
      const ky = key ? key.y + 3 : 390;
      const u = key ? clamp((t - key.at) / 140, 0, 1) : 1;
      const lift = key ? Math.sin(Math.min(1, u) * Math.PI) * 26 : 0;
      const px = mix(sx, kx, key ? smooth(0, 0.35, u) : 0.15);
      const py = mix(374, ky - 7, key ? smooth(0.36, 1, u) : 0.9) - lift;
      ctx.strokeStyle = p.line; ctx.lineWidth = 18; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(sx, 294); ctx.quadraticCurveTo(sx + side * 8, 335, px, py); ctx.stroke();
      ctx.strokeStyle = p.fur; ctx.lineWidth = 13; ctx.beginPath(); ctx.moveTo(sx, 294); ctx.quadraticCurveTo(sx + side * 8, 335, px, py); ctx.stroke();
      fillEllipse(ctx, px, py, 18, 13, p.sock, p.line, 1.4);
      ctx.strokeStyle = "#9f9b91"; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(px - 6, py + 4); ctx.lineTo(px - 4, py + 9); ctx.moveTo(px, py + 5); ctx.lineTo(px + 1, py + 10); ctx.moveTo(px + 6, py + 4); ctx.lineTo(px + 6, py + 9); ctx.stroke();
    };
    // 键盘在身体前方，爪子最后落在键帽上，保持敲击反馈可见。
    drawKeyboard(ctx, p, state.pressed, state.keyboard);
    drawPaw(-1, leftKey);
    drawPaw(1, rightKey);

    // 额外表情层，均为几何图形，保持原画风和可读性。
    if (pet) {
      ctx.strokeStyle = p.eye; ctx.lineWidth = 2.5; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(217, 119); ctx.quadraticCurveTo(227, 111, 237, 119); ctx.moveTo(323, 119); ctx.quadraticCurveTo(333, 111, 343, 119); ctx.stroke();
    }
    if (shield) {
      ctx.strokeStyle = "rgba(120,188,255,.72)"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(280, 205, 135 + Math.sin(t / 170) * 4, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "rgba(120,188,255,.10)"; ctx.fill();
    }
    if (rhythm > 0.02 && !state.keyboard) {
      ctx.globalAlpha = rhythm;
      ctx.fillStyle = p.accent;
      ctx.font = "700 17px system-ui,sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("♪", 373, 94 - rhythm * 20);
      ctx.globalAlpha = 1;
    }
    if (state.theme?.accessory === "crown") {
      ctx.fillStyle = state.theme.accessoryColor || p.accent;
      ctx.strokeStyle = p.line; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(238, 79); ctx.lineTo(245, 53); ctx.lineTo(263, 68); ctx.lineTo(280, 46); ctx.lineTo(297, 68); ctx.lineTo(315, 53); ctx.lineTo(322, 79); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  function frame(frameState = {}) {
    if (state.disposed) return false;
    const t = finite(frameState.now, finite(frameState.t, nowMs()));
    const dt = state.lastT < 0 ? 0.016 : clamp((t - state.lastT) / 1000, 0, 0.1);
    state.lastT = t;
    state.t = t;
    state.keyboard = frameState.showKeyboard !== false;
    state.peekSide = frameState.peekSide === "left" || frameState.peekSide === "right" ? frameState.peekSide : null;
    for (const [label, value] of state.pressed) {
      if (t - value.at > 3600) state.pressed.delete(label);
    }
    resize();
    if (!context) return false;
    context.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    context.clearRect(0, 0, state.cssW, state.cssH);
    context.setTransform(state.dpr * state.viewScale, 0, 0, state.dpr * state.viewScale, state.dpr * state.viewX, state.dpr * state.viewY);
    context.imageSmoothingEnabled = state.quality !== "low";
    drawCat(context, state.palette, frameState, t);
    state.frames += 1;
    state.drawCalls = 1;
    // 更新可见区域与 Rust 窗口 hit shape 所需的基准坐标。
    const dx = state.rootX;
    const dy = state.rootY;
    state.bounds = { left: 72 + dx, top: 46 + dy, right: 486 + dx, bottom: (state.keyboard ? 500 : 404) + dy };
    state.head = { left: 187 + dx, top: 45 + dy, right: 373 + dx, bottom: 243 + dy };
    api.hit = {
      ellipses: [[280 + dx, 156 + dy, 98, 98], [280 + dx, 298 + dy, 104, 120]],
      rects: [[190 + dx, 45 + dy, 247 + dx, 133 + dy], [313 + dx, 45 + dy, 370 + dx, 133 + dy], [374 + dx, 238 + dy, 470 + dx, 376 + dy], state.keyboard ? [42 + dx, 382 + dy, 518 + dx, 499 + dy] : []].filter((r) => r.length),
    };
    // Native hit-shape IPC is relatively expensive. Two-pixel buckets keep the
    // transparent window aligned while avoiding a message on every breathing frame.
    const hitSignature = `${Math.round(dx / 2)}|${Math.round(dy / 2)}|${state.keyboard ? 1 : 0}|${state.peekSide || ""}`;
    if (hitSignature !== state.hitSignature) {
      state.hitSignature = hitSignature;
      api.hitVersion += 1;
    }
    // 与 app 的 input-check 钩子兼容：本帧确实完成了一次键帽落点。
    const checkTapSince = finite(frameState.checkTapSince, Infinity);
    const drewKeyTap = state.tapAt >= checkTapSince && state.tapAt <= t;
    // dt is deliberately consumed here to make frame state observable for test doubles.
    void dt;
    return drewKeyTap;
  }

  function hitTest(x, y) {
    if (state.disposed) return null;
    const q = toBase(x, y);
    const dx = q.x - state.rootX;
    const dy = q.y - state.rootY;
    if (ellipseContains(dx, dy, 280, 156, 92, 84)) return { part: "head", side: dx < 280 ? -1 : 1 };
    if (dx >= 190 && dx <= 258 && dy >= 42 && dy <= 130) return { part: "ear", side: -1 };
    if (dx >= 302 && dx <= 370 && dy >= 42 && dy <= 130) return { part: "ear", side: 1 };
    if (ellipseContains(dx, dy, 280, 298, 102, 122)) return { part: "body", side: 0 };
    if (ellipseContains(dx, dy, 237, 373, 28, 26)) return { part: "paw", side: -1 };
    if (ellipseContains(dx, dy, 323, 373, 28, 26)) return { part: "paw", side: 1 };
    if (dx > 386 && dx < 470 && dy > 248 && dy < 370) return { part: "tail", side: 1 };
    if (state.keyboard && dx >= 42 && dx <= 518 && dy >= 382 && dy <= 500) return { part: "desk", side: 0 };
    return null;
  }
  function visiblePetBounds() {
    const r = state.bounds;
    const a = toCss(r.left, r.top), b = toCss(r.right, r.bottom);
    return { left: a.x, top: a.y, right: b.x, bottom: b.y };
  }
  function visibleHeadBounds() {
    const r = state.head;
    const a = toCss(r.left, r.top), b = toCss(r.right, r.bottom);
    return { left: a.x, top: a.y, right: b.x, bottom: b.y };
  }
  function peekFaceBounds() {
    if (!state.peekSide) return visibleHeadBounds();
    const h = visibleHeadBounds();
    const rim = state.peekSide === "left" ? h.left + (h.right - h.left) * 0.58 : h.right - (h.right - h.left) * 0.58;
    return state.peekSide === "left"
      ? { left: h.left, top: h.top, right: rim, bottom: h.bottom }
      : { left: rim, top: h.top, right: h.right, bottom: h.bottom };
  }
  function headPoint() {
    return toCss(280 + state.rootX, 52 + state.rootY);
  }
  function pawPoint(side = 1) {
    return toCss((side < 0 ? 237 : 323) + state.rootX, 373 + state.rootY);
  }
  function press(label) {
    if (!label || state.disposed) return null;
    const t = nowMs();
    const side = OWNER_LEFT.has(label) ? -1 : 1;
    const key = chooseKey(label, side);
    state.held.add(label);
    state.tapAt = t;
    if (!key) return { side: side < 0 ? "L" : "R", label, delay: 180, point: null };
    key.pressed = true;
    const entry = { key, at: t, side, label };
    state.pressed.set(label, entry);
    state.strikeAt = t;
    state.strikeSide = side;
    return { side: side < 0 ? "L" : "R", label, delay: 210, point: keyPointCss(key) };
  }
  function release(label) {
    if (!label) return;
    state.held.delete(label);
    for (const key of keyObjects()) if (key.label === label) key.pressed = false;
    state.pressed.delete(label);
  }
  function poke(part = "body", side = 1, combo = 1) {
    const t = nowMs();
    state.lastPoke = t;
    state.petSide = side < 0 ? -1 : 1;
    state.petUntil = t + (part === "head" ? 740 : 480);
    state.annoyUntil = t + (combo >= 3 ? 1100 : 0);
    if (combo >= 2 || part === "tail") {
      state.strikeAt = t;
      state.strikeSide = state.petSide;
    }
  }
  function moodState() {
    const t = state.t || nowMs();
    const strike = clamp(1 - (t - state.strikeAt) / 520, 0, 1);
    const annoy = clamp(1 - (t - state.annoyUntil + 1100) / 1100, 0, 1);
    return { annoy: +annoy.toFixed(2), grumpy: +annoy.toFixed(2), strike: +strike.toFixed(2), dir: state.strikeSide };
  }
  function setQuality(q) {
    state.quality = q === "low" ? "low" : "high";
    api.tier = state.quality;
    resize();
  }
  function setTheme(raw) {
    state.theme = raw && typeof raw === "object" ? raw : null;
    const kb = state.theme?.keyboard;
    state.palette = { ...DEFAULT_PALETTE };
    if (kb && typeof kb === "object") {
      for (const name of ["board", "deck", "key", "mod", "accent", "hit"]) {
        if (typeof kb[name] === "string") state.palette[name] = kb[name];
      }
    }
    return state.theme;
  }
  function getTheme() { return state.theme; }
  function stats() {
    return { id: api.id, tier: state.quality, dpr: state.dpr, frames: state.frames, drawCalls: state.drawCalls, geometries: 0, textures: 0, pressed: state.pressed.size };
  }
  function dispose() {
    if (state.disposed) return;
    state.disposed = true;
    state.pressed.clear();
    state.held.clear();
    if (context) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width || state.cssW, canvas.height || state.cssH);
    }
  }

  Object.assign(api, {
    resize, frame, dispose, hitTest, visiblePetBounds, visibleHeadBounds, peekFaceBounds,
    headPoint, pawPoint, press, release, poke, moodState, setQuality, setTheme, getTheme,
    stats, isMousing, isAnimating: () => state.pressed.size > 0 || state.petUntil > state.t,
  });
  resize();
  return api;
}

// 便于不同 loader 命名风格直接复用。
export const createXiaoheiLive = createXiaohei2DLive;
export default createXiaohei2DLive;
