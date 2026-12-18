// SPDX-License-Identifier: GPL-3.0-only
// Shared desktop + playground click. Local (0, 0) is the actual tip; never
// anchor a burst at the companion, crook, or the bow on the wand handle.
const sat = n => Math.min(1, Math.max(0, n));
const ease = n => 1 - (1 - sat(n)) ** 3;
const paper = "#fff9e6", coral = "#f02b46", rose = "#f82a69", wine = "#881639";

function finish(g, fill, ink, width = 1) {
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (ink) { g.strokeStyle = ink; g.lineWidth = width; g.stroke(); }
}

function shine(g, x, y, r, ink) {
  if (r < .35) return;
  g.save(); g.translate(x, y); g.scale(r, r);
  g.beginPath();
  g.moveTo(0, -1.13); g.quadraticCurveTo(.14, -.14, 1, 0);
  g.quadraticCurveTo(.14, .14, 0, 1.13); g.quadraticCurveTo(-.14, .14, -1, 0);
  g.quadraticCurveTo(-.14, -.14, 0, -1.13);
  finish(g, "#ffec68", ink, .28);
  g.beginPath(); g.arc(0, 0, .34, 0, 6.284); finish(g, paper);
  g.restore();
}

// The wrapping flares out beyond a narrow twist. A single broad diagonal
// peppermint stripe remains distinct even in a 48 CSS px pointer.
function sweet(g, x, y, size, angle, mint) {
  if (size < .07) return;
  const color = mint ? "#04bb93" : coral, ink = mint ? "#086353" : "#9b1935";
  g.save(); g.translate(x, y); g.rotate(angle); g.scale(size, size);
  for (const side of [-1, 1]) {
    g.save(); g.scale(side, 1);
    g.beginPath(); g.moveTo(4.1, -.43); g.lineTo(9.65, -4.34);
    g.lineTo(9.35, -1); g.lineTo(10.61, .4); g.lineTo(9.95, 3.91);
    g.lineTo(4.1, .64); g.closePath();
    finish(g, color, ink, 1.14);
    g.beginPath(); g.moveTo(5.5, 0); g.lineTo(8.8, -1.77); g.lineTo(8.4, -.22);
    g.closePath(); finish(g, paper);
    g.restore();
  }
  g.beginPath(); g.ellipse(0, 0, 5.9, 5.41, 0, 0, 6.284);
  finish(g, paper, ink, 1.4);
  g.save(); g.clip();
  g.beginPath(); g.moveTo(-1.45, -6); g.bezierCurveTo(-1.2, -2.6, -3, 1, -6.6, 2);
  g.lineTo(-3.41, 5.64); g.quadraticCurveTo(2.6, 1.35, 2.82, -5.66); g.closePath();
  g.moveTo(6.1, -2.4); g.quadraticCurveTo(4.4, 2.92, -.9, 6);
  g.lineTo(7.2, 6); g.closePath(); finish(g, color);
  g.beginPath(); g.moveTo(-6.6, 1); g.lineTo(-3.9, -5.7); g.lineTo(-7, -4); g.closePath(); finish(g, color);
  g.beginPath(); g.moveTo(-3.96, -2.07); g.quadraticCurveTo(-2.25, -4.65, 1, -3.86);
  finish(g, null, "#ffffff", 1.07);
  g.restore(); g.restore();
}

function sugar(g, ms, vivid) {
  const u = ease((ms - 9) / 138), v = ease((ms - 22) / 137);
  const a = sat((ms - 71) / 320), b = sat((ms - 96) / 301);
  const sx = -16.64 * u - 3 * a, sy = -9.05 * u + 39 * a * a;
  const mx = 10.3 * v + 7 * b, my = -14.4 * v + 29 * b * b;
  if (ms < 143 && ms > 6) {
    const tail = sat((ms - 23) / 116);
    g.save(); g.globalAlpha *= 1 - sat((ms - 65) / 75);
    g.beginPath(); g.moveTo(sx * tail, sy * tail); g.quadraticCurveTo(sx * .76, sy * .31, sx, sy);
    if (v > 0) { g.moveTo(mx * tail, my * tail); g.quadraticCurveTo(mx * .48, my * .85, mx, my); }
    finish(g, null, "#e74d35", 2.42); finish(g, null, "#fff2c8", 1.08);
    g.restore();
  }
  sweet(g, sx, sy, u * (1.14 - .24 * a), .4 - 1.12 * u - 3.92 * a, false);
  sweet(g, mx, my, v * (.9 - .22 * b), -.6 + 1.06 * v + 4.25 * b, true);
  if (vivid) shine(g, -4.6 * v, -20 * v + 16 * b * b, 3.4 * v * (1 - b), "#bc7020");
  shine(g, -9 * u, 8.9 * u + 13 * a * a, 3.9 * u * (1 - a), "#b85612");
}

// The two ends of one silk ribbon sweep through the knot before the loops
// spring open. The knot travels away from the tip, not out of a rear emitter.
function ribbon(g, ms, vivid) {
  const u = ease((ms - 3) / 112), tie = sat((ms - 31) / 81);
  const loop = ease((ms - 44) / 103), fall = sat((ms - 122) / 267);
  const x = -15.31 * u - fall * 4.2, y = -11.6 * u + fall * fall * 16;
  const size = u * (1.09 + .10 * Math.sin(tie * Math.PI) - .29 * fall);
  if (ms > 0 && ms < 128) {
    const wind = sat((ms - 24) / 108);
    g.save(); g.globalAlpha *= 1 - sat((ms - 75) / 52);
    g.beginPath(); g.moveTo(x * wind, y * wind);
    g.bezierCurveTo(x * (.24 + .62 * wind), y * (.88 + .32 * wind), x * 1.2, y * .18, x, y);
    finish(g, null, wine, 3.5); finish(g, null, "#ff5387", 2.21);
    finish(g, null, "#ffd0cc", .71);
    g.restore();
  }
  if (size < .04) return;
  g.save(); g.translate(x, y);
  g.rotate(.35 - .64 * u - .36 * fall + .17 * Math.sin(ms * .034));
  g.scale(size, size);
  for (const s of [-1, 1]) {
    g.save(); g.scale(s, 1);
    const wind = (1 - loop) * (s === 1 ? 1.22 : -1.56);
    g.rotate(wind + .19 * Math.sin(ms * .038 + s) - fall * .26);
    g.beginPath(); g.moveTo(.72, -.66); g.quadraticCurveTo(5.7, 2.6, 8.21, 9.45);
    g.lineTo(4.58, 8.34); g.lineTo(2.72, 10.73);
    g.quadraticCurveTo(2.84, 5.85, -.07, 1.05); g.closePath();
    finish(g, s < 0 ? "#f62355" : "#ff5387", wine, 1.17);
    g.restore();
  }
  for (const s of [-1, 1]) {
    g.save(); g.scale(s * (.12 + .88 * loop), .48 + .52 * loop);
    g.beginPath(); g.moveTo(.38, -.9); g.bezierCurveTo(8.4, -10.2, 12.2, -7.8, 10.72, .73);
    g.bezierCurveTo(10.62, 7.12, 6.91, 6.5, .71, 1.09); g.closePath();
    finish(g, s < 0 ? rose : "#ff507e", wine, 1.38);
    g.beginPath(); g.moveTo(1.4, .07); g.bezierCurveTo(7.3, -4.46, 9, 2.9, 1.4, .07);
    finish(g, "#ae143f");
    g.beginPath(); g.moveTo(4.1, -2.94); g.quadraticCurveTo(8.32, -7.51, 9.12, -3.36);
    finish(g, null, "#ffdcd6", 1.41); g.restore();
  }
  g.beginPath(); g.ellipse(0, 0, 3.06, 3.47, -.1, 0, 6.284);
  finish(g, "#ffb342", wine, 1.21);
  g.beginPath(); g.arc(-.69, -.9, 1.25, 0, 6.284); finish(g, paper);
  g.restore();
  if (vivid) shine(g, 5.4 * loop, -12.7 * loop + 6 * fall, 4.97 * loop * (1 - fall), "#8e4452");
}

export function paintWinterStrike(g, santa, ms, scale, vivid = true, cursorScale = scale) {
  if (!Number.isFinite(ms) || ms < 0 || ms >= 391) return;
  g.save();
  // Compensate slightly at 48 px without moving either the origin or the
  // actual system cursor. The same is true in the actor's transformed space.
  const s = scale * (1 + .13 * sat((1 - cursorScale) * 4));
  g.scale(s, s); g.lineJoin = g.lineCap = "round";
  g.globalAlpha *= 1 - sat((ms - 181) / 210);
  if (!santa) {
    // The outward ribbon still starts at the point, but its visible portion
    // clears the fixed pointer so it cannot look like another target.
    g.beginPath(); g.rect(-128, -128, 256, 256); g.moveTo(7.5, 0);
    g.arc(0, 0, 7.5, 0, 2 * Math.PI); g.clip("evenodd");
  }
  if (santa && ms < 58) {
    const p = sat(ms / 58);
    g.save(); g.globalAlpha *= 1 - p * p;
    g.beginPath(); g.arc(0, 0, 1.82 + 1.1 * Math.sin(p * Math.PI), 0, 6.284);
    finish(g, coral, "#a01e32", .84);
    g.beginPath(); g.arc(0, 0, 1.03, 0, 6.284); finish(g, paper); g.restore();
  }
  if (santa) sugar(g, ms, vivid);
  else ribbon(g, ms, vivid);
  g.restore();
}
