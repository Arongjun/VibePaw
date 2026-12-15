// SPDX-License-Identifier: GPL-3.0-only
// A short, event-driven accent under the OS pointer. Never draws a second pointer,
// hides the system cursor, or looks at screen contents. All offsets are CSS px.
import { paintWinterStrike } from "./winter-strike.js";

const TAU = 2 * Math.PI;
const clamp = x => Math.max(0, Math.min(1, x));
const ease = x => 1 - (1 - clamp(x)) ** 3;
const pulse = (x, peak) => x <= peak ? ease(x / peak) : 1 - ease((x - peak) / (1 - peak));
export const REACTION_MS = 470;
export const FULL_BEAT_GAP = 240;

// Contact coordinates in approved 64px pack space, then hand, outline and glint.
const HANDS = {
  capybara:   [25.15, 20.8,  "#ffdb62", "#844b20", "#fff19b"],
  naiwa:      [25.26, 13.78, "#b0da7d", "#4d4833", "#fff5c2"],
  hellokitty: [20.17, 17.29, "#fffdf9", "#42263a", "#ffe2f5"],
  usagi:      [20.10, 15.91, "#ffe6b6", "#603337", "#fff1af"],
  rilakkuma:  [20.20, 28.90, "#cb8747", "#59331f", "#fff2bc"],
  dimo:       [18.79, 26.88, "#87d7ff", "#203963", "#d8fbff"],
  xiaohei:    [20.00, 26.00, "#fcf7ec", "#15141b", "#fde08e"],
};

function finish(g, fill, ink, w = 0.85) {
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (ink) { g.lineWidth = w; g.strokeStyle = ink; g.stroke(); }
}
function dot(g, x, y, r, fill, ink, w) {
  g.beginPath(); g.arc(x, y, r, 0, TAU); finish(g, fill, ink, w);
}
function glint(g, x, y, size, fill, ink, tips = 4) {
  g.beginPath();
  for (let i = 0; i < tips * 2; i++) {
    const a = Math.PI * i / tips - Math.PI / 2, r = i % 2 ? size * .4 : size;
    if (!i) g.moveTo(x, y - r);
    else g.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
  }
  g.closePath(); finish(g, fill, ink, .72);
}
function drop(g, x, y, a, r, fill, ink) {
  g.save(); g.translate(x, y); g.rotate(a); g.scale(r, r);
  g.beginPath(); g.moveTo(-1.9, 0);
  g.bezierCurveTo(.17, -1.22, 1.04, -1.13, 1.04, 0);
  g.bezierCurveTo(1.04, 1.13, .17, 1.22, -1.9, 0);
  finish(g, fill, ink, .27);
  dot(g, .32, -.34, .24, "#fff9d8"); g.restore();
}
function wedge(g, x, y, angle, r) {
  g.save(); g.translate(x, y); g.rotate(angle); g.scale(r, r);
  g.beginPath(); g.arc(0, 0, 1, 0, Math.PI); g.closePath();
  finish(g, "#f77e15", "#a04c1c", .16);
  g.beginPath(); g.arc(0, 0, .78, .06, Math.PI - .06); g.closePath();
  finish(g, "#ffbf3b", "#fff8b7", .17);
  g.beginPath(); g.moveTo(-.44, .65); g.lineTo(0, .13); g.lineTo(.44, .65);
  finish(g, null, "#fff9c2", .11); g.restore();
}
function citrus(g, t, q) {
  // Two short jets, then distinct heavy wedges, pulp and a drifting green leaf.
  // The fan opens away from the NW tip. Gravity outlives the initial jet.
  const spread = 1 - (1 - t) ** 2;
  const gravity = 25 * t * t, r = 1 - .36 * t;
  for (let i = 0; i < 8; i++) {
    const a = -3.46 + i * .52, d = 3 + spread * (i % 2 ? 48 : 32);
    const x = Math.cos(a) * d, y = Math.sin(a) * d + gravity;
    if (t < .42 && i % 3 !== 1) {
      const tail = 1 - t / .42;
      g.beginPath(); g.moveTo(x * (1 - tail), y * (1 - tail));
      g.quadraticCurveTo(x * .81 - 1.2, y * .81 - 2, x, y);
      finish(g, null, "#ff9415", 3.7 * tail + .45);
      finish(g, null, "#ffe55f", 1.65 * tail + .18);
    }
    drop(g, x, y, a + .57 * t, (i % 2 ? 2.6 : 3.3) * r, i % 3 ? "#ff941b" : "#ffce48", "#ac5218");
    if (i % 2 || q) dot(g, x * .72 - 3, y * .72 + 4, 1.36 * r, "#ffe571", "#bb6327", .48);
  }
  wedge(g, -34 * spread, -29 * spread + gravity, 1.75 + t * 4.1, 6.6 * r);
  wedge(g, 24 * spread, -38 * spread + gravity, -1.37 + t * 4, 5.4 * r);
  g.save(); g.translate(-5 * spread, -50 * spread + gravity * .55); g.rotate(5.1 * t);
  g.beginPath(); g.moveTo(-5, 1); g.quadraticCurveTo(-3, -5, 5, -1);
  g.quadraticCurveTo(2, 4.6, -5, 1); finish(g, "#90c94f", "#47642a");
  g.beginPath(); g.moveTo(-4, 1); g.lineTo(3, -1); finish(g, null, "#e5fba8", .74); g.restore();
}
// Behind a system cursor the visible gap is just a few pixels. Follow the
// approved winter-ribbon hand positions, never redraw its head or the arrow.
function winterContact(g, theme, t, scale) {
  const frog = theme === "naiwa";
  const [x, y] = HANDS[theme];
  const press = ease(t / .115) * (1 - ease((t - .16) / .27));
  const lift = Math.sin(Math.PI * clamp((t - .16) / .42));
  const hand = frog ? "#ac9256" : "#fffaf4", ink = frog ? "#482a25" : "#482437";
  g.save(); g.scale(scale, scale);
  if (t < .57) {
    g.save(); g.translate(x, y);
    g.globalAlpha *= Math.min(1, (1 - t / .57) * 2.6);
    const k = frog ? 3.55 : 4.31, tx = k - press * (k + .65) + lift * .46;
    const ty = 1.67 * (1 - press) - (frog ? 4 : 3.5) * lift;
    g.beginPath(); g.moveTo(k + 1.1, 2.21); g.quadraticCurveTo(k - 1, ty + 2, tx, ty);
    finish(g, null, ink, 4.3); finish(g, null, frog ? "#d63b45" : hand, 3.1);
    if (frog) dot(g, tx + 1.2, ty + .31, 1.9, "#fff5df", ink, .53);
    dot(g, tx, ty, frog ? 1.62 : 2.12, hand, ink, .63);
    g.restore();
  }
  g.restore();
}

function shooting(g, t) {
  // Twin candy tails follow the star as it bounces through a parabola.
  for (let k = 0; k < 3; k++) {
    const u = clamp(t * 1.16 - k * .065), x = (k === 1 ? 32 : -41 + k * 10) * u;
    const y = -Math.sin(u * 2.88) * (37 - k * 8) + 8 * u;
    for (let i = -1; i <= 1; i += 2) {
      g.beginPath(); g.moveTo(x * .48, y * .39 + i * 1.7);
      g.quadraticCurveTo(x * .68, y * 1.1 + i * 3.4, x, y);
      finish(g, null, i === 1 ? "#f58999" : "#f6c834", 2.17 - k * .4);
    }
    glint(g, x, y, 7.1 - k * 1.45, "#ffef72", "#a86a27", 5);
    dot(g, x - 1, y - 1, .9, "#fff");
  }
}
function syrup(g, t) {
  // Honey stretches before breakaway; no radial explosion.
  for (let i = 0; i < 4; i++) {
    const u = clamp(t * 1.35 - .13 * i);
    const x = -(8 + 8 * i) * ease(u), y = (46 - i * 4) * u * u - 7 * ease(u);
    if (u < .6) {
      g.beginPath(); g.moveTo(1, 0); g.quadraticCurveTo(x, -11, x, y);
      finish(g, null, "#cc681d", 3.5 * (1 - u)); finish(g, null, "#ffcc3e", 2.22 * (1 - u));
    }
    drop(g, x, y, Math.PI / 2, 4.15 - i * .47, "#fcb022", "#974718");
  }
  for (let i = 0; i < 3; i++) glint(g, (i - 1) * 13 * ease(t), -(13 + 8 * (i % 2)) * ease(t), 3, "#fff6b4", "#cc8c32");
}
function prism(g, t) {
  const h = ease(t), r = 1 - t;
  for (let i = 0; i < 6; i++) {
    const a = i * .8 - 3.75 + t * .25, d = (i % 2 ? 38 : 26) * h;
    g.save(); g.rotate(a); g.translate(d, 0);
    g.beginPath(); g.moveTo(-20 * r, 0); g.lineTo(-1.3, -2.4 * r); g.lineTo(9 * r, 0); g.lineTo(-1.3, 2.4 * r);
    g.closePath(); finish(g, "#8bf5ff", "#3364ba");
    g.beginPath(); g.moveTo(0, -.3); g.lineTo(6 * r, 0); finish(g, null, "#ffffff", 1);
    if (i % 2) glint(g, 2, 0, 4.5, "#ffffff", "#629bff");
    g.restore();
  }
}
function lunar(g, t) {
  for (let i = 0; i < 3; i++) {
    const a = 2.5 + t * 3.17 + i * .7, r = 9 + (10 + i * 9) * ease(t);
    g.beginPath(); g.arc(-4, -3, r, a - .98, a);
    finish(g, null, "#a47631", 1.9); finish(g, null, "#ffdf83", .98);
    const x = -4 + r * Math.cos(a), y = -3 + r * Math.sin(a);
    if (i) glint(g, x, y, 3.9 - i * .64, "#ffefbd", "#92774e");
    else {
      g.beginPath(); g.arc(x, y, 6.55, .63, 4.95);
      g.quadraticCurveTo(x - 3.5, y + 2.55, x + 5.29, y + 3.86);
      finish(g, "#ffdd74", "#8d5f24");
    }
  }
}
const DRAW = { capybara: citrus, naiwa: paintWinterStrike, hellokitty: paintWinterStrike, usagi: shooting, rilakkuma: syrup, dimo: prism, xiaohei: lunar };

// Eight tiny poses, once per selected theme, never one painter per mouse move.
// The same normal-state rig as the workshop, with the pointer geometry omitted.
export async function bakeReaction(theme, makeCanvas) {
  const { createCursorArtist } = await import("./pack-builder.js");
  const artist = await createCursorArtist(theme);
  const atlas = makeCanvas(128 * 8, 128);
  const g = atlas.getContext("2d");
  artist.input({ type: "statechange", state: "normal", x: 0, y: 0, timeMs: 0 });
  artist.input({ type: "pointerdown", x: 0, y: 0, button: 0, buttons: 1, timeMs: 0 });
  for (let i = 0; i < 8; i++) {
    if (i === 3) artist.input({ type: "pointerup", x: 0, y: 0, button: 0, buttons: 0, timeMs: 98 });
    g.save();
    g.beginPath(); g.rect(i * 128, 0, 128, 128); g.clip();
    artist.draw(g, i * 128 + 8, 20, [0, 46, 86, 121, 151, 185, 234, 310][i],
      { scale: 2, dark: false, trail: false, accent: false, companionOnly: true });
    g.restore();
  }
  artist.reset();
  return atlas;
}

// Only extend the visible hand into the gap under a stationary themed pointer.
// The native sprite already contains the face; drawing another one looks doubled.
function contact(g, theme, t, scale, stationary) {
  if (theme === "naiwa" || theme === "hellokitty") {
    if (stationary) winterContact(g, theme, t, scale);
    return;
  }
  const [x, y, fill, ink, light] = HANDS[theme];
  const push = pulse(t, .22), recoil = pulse(clamp((t - .22) / .78), .32);
  g.save(); g.scale(scale, scale); g.translate(x, y);
  if (stationary && t < .57) {
    g.save(); g.globalAlpha *= Math.min(1, push * 3.5);
    const tx = 5.1 - 6.8 * push, ty = 2.6 - 2.5 * push;
    g.beginPath(); g.moveTo(7.25, 3.26); g.quadraticCurveTo(3.46, 4.7, tx, ty);
    finish(g, null, ink, 4.9); finish(g, null, fill, 3.45);
    dot(g, tx, ty, 2.05, fill, ink, .78); g.restore();
  }
  if (t > .14 && t < .64) {
    g.globalAlpha *= Math.min(1, recoil * 2);
    glint(g, -.2, -.74, 2.3 + 2.8 * recoil, light, ink);
    if (stationary) {
      g.save(); g.translate(14, -16);
      g.beginPath(); g.moveTo(-4, -1); g.lineTo(-6, -4 - 3 * recoil);
      g.moveTo(1, -2); g.lineTo(2.6, -5 - 3 * recoil);
      finish(g, null, ink, 2.28); finish(g, null, light, 1.18); g.restore();
    }
  }
  g.restore();
}

// x/y always refer to the original down point, never to the latest pointer move.
export function paintReaction(g, theme, x, y, age, vivid, scale, stationary, strip) {
  if (!Object.hasOwn(DRAW, theme) || age < 0 || age >= 1) return;
  g.save();
  g.translate(x, y);
  g.lineCap = g.lineJoin = "round";
  g.globalAlpha = Math.min(1, age * 14, (1 - age) * 3);
  if (!stationary && strip) {
    const frame = Math.min(7, Math.floor(age * 10.5));
    g.drawImage(strip, frame * 128, 0, 128, 128, -4 * scale, -10 * scale, 64 * scale, 64 * scale);
  }
  if (stationary || strip) contact(g, theme, age, scale, stationary);
  const winter = theme === "naiwa" || theme === "hellokitty";
  if (winter) {
    g.globalAlpha = 1;
    paintWinterStrike(g, theme === "naiwa", age * REACTION_MS, scale, vivid);
  } else {
    const t = clamp((age - .115) / .885);
    if (t > 0) {
      const size = vivid ? 1.06 : .86;
      g.scale(size, size);
      g.globalAlpha *= Math.min(1, t * 13, (1 - t) * 2.1);
      DRAW[theme](g, t, vivid);
    }
  }
  g.restore();
}

// Workshop has explicit state information. A caret, selection, resize or held
// button is not a normal tap. Keep the burst anchored if the pointer moves on.
export function createStudioReaction() {
  let press, hit;
  function input({ type, state, x, y, button, buttons, timeMs }) {
    if (state !== "normal" || type === "pointerleave" || type === "pointercancel" || type === "lostpointercapture") {
      press = hit = null;
      return;
    }
    if (type === "pointerdown" && button === 0) press = { x, y, timeMs };
    if (!press) return;
    if (Math.hypot(x - press.x, y - press.y) >= 3 || timeMs - press.timeMs >= 220 || (type === "pointermove" && buttons === 0)) {
      press = null;
    } else if (type === "pointerup" && button === 0) {
      if (!hit || timeMs - hit.timeMs >= FULL_BEAT_GAP) hit = { x: press.x, y: press.y, timeMs };
      press = null;
    }
  }
  function draw(g, theme, timeMs) {
    if (!hit) return;
    const age = (timeMs - hit.timeMs) / REACTION_MS;
    if (age >= 1) { hit = null; return; }
    paintReaction(g, theme, hit.x, hit.y, age, true, 1, false, null);
  }
  // The two winter artists use the very same recognised tap, not pointerdown.
  function tapAge(timeMs) {
    const age = hit ? timeMs - hit.timeMs : Infinity;
    return age >= 0 && age < REACTION_MS ? age : Infinity;
  }
  return { input, draw, tapAge, reset: () => { press = hit = null; } };
}
