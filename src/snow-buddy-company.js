// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

// A single simulation-time pose is used in both passes of the curved Dock
// clip. The theatre never owns a canvas, timer, collision body or hit target.
import {
  ink, crust, snow, ruby, spruce, gold, ice, lerp, arc, ease, height,
  paint, oval, line, box, powder, glint,
} from "./snow-buddy-paint.js";

const navy = "#173e58", orange = "#f78831", russet = "#a73f22";
function eye(g, x, y, wink, r = 2.75) {
  if (wink) line(g, navy, 2, x - r, y, x, y - 3.5, x + r, y);
  else {
    oval(g, x, y, r, r + .77, navy);
    oval(g, x + .6, y - 1.15, 1, 1.1, snow);
  }
}

function cone(g, x, y, spin) {
  g.save();
  g.translate(x, y);
  g.rotate(spin);
  g.beginPath();
  g.moveTo(0, -14);
  g.bezierCurveTo(22, -14, 9, 12, 0, 15);
  g.bezierCurveTo(-11, 11, -21, -14, 0, -14);
  paint(g, "#8c482c", "#552e28");
  for (let i = 0; i < 4; i++) {
    const n = [3, 3, 2, 1][i];
    for (let j = 0; j < n; j++) {
      const a = (j - (n - 1) * .5) * (i === 1 ? 6.8 : 6.15);
      const b = i * 5.7 - 9;
      line(g, "#542b23", 3.4, a - 2.3, b, a, b + 5.7, a + 2.4, b);
      line(g, "#ffba61", 2, a - 2.3, b - .65, a, b + 4, a + 2.4, b - .65);
    }
  }
  for (const side of [-1, 1]) {
    line(g, navy, 5.3, 0, -12, side * 8, -17);
    line(g, "#53ae68", 3.3, 0, -12, side * 8, -17);
  }
  g.restore();
}

// The flippers trail as the bird pitches from an upright waddle to a belly
// slide. Feet kick independently behind the moving silhouette.
function penguin(g, s, t, x, skid, run, wink, scale) {
  const kick = Math.sin(18 * t) * run;
  g.save();
  g.translate(x, height(s, x));
  g.scale(-1, 1);
  g.globalAlpha *= scale;
  oval(g, 0, -1, 21 + 17 * skid, 2.3, "#1f425b66");
  if (skid > .2 && run) {
    line(g, "#d3f4fe", 1.7, -28, -1, -55, -2);
    for (let i = 0; i < 5; i++) {
      const u = (t * 3.8 + i * .2) % 1;
      oval(g, -24 - u * 31, -3 - 10 * Math.sin(Math.PI * u), 4 - u, 3 - u, snow);
    }
  }
  g.scale(1, scale);
  g.translate(0, -35 + 12 * skid - 2.1 * Math.abs(kick));
  g.rotate(1.45 * skid + kick * .085);
  for (const d of [-1, 1]) {
    oval(g, 3 + d * 9, 30 - 3 * d * kick, 9, 4.5, orange, navy, 1.5);
  }
  oval(g, 0, 6, 21, 24.6, "#245472", navy, 2);
  oval(g, 4, 8, 15.2, 20.1, ice);
  oval(g, 5.4, 5.8, 14, 18.7, snow);
  line(g, "#0b5763", 7.3, -16, -7, 0, 1, 16, -5);
  line(g, "#40c6ba", 4.5, -16, -7, 0, 1, 16, -5);
  for (const side of [-1, 1]) {
    g.save();
    g.translate(side * (17 - 5 * skid), 1);
    g.rotate(side * (.52 + .42 * kick) + skid * .22);
    oval(g, 0, 7, 5.7, 12.1, "#255077", navy);
    line(g, "#5082a0", 1.6, -2.5, 4, -2.8, 10);
    g.restore();
  }
  g.save();
  g.translate(2, -15.6);
  g.rotate(-1.13 * skid);
  oval(g, 0, 0, 21.6, 18.7, "#224a67", navy, 1.8);
  oval(g, -4.3, 2.1, 11.7, 12, snow);
  oval(g, 9, 1.2, 10.1, 12.5, snow);
  oval(g, 3, 5, 15.2, 9.1, snow);
  eye(g, -3.1, .8, wink);
  eye(g, 11, .1, wink);
  oval(g, -9.3, 5.6, 3, 1.8, "#fe9d85");
  g.beginPath();
  g.moveTo(.5, 5.4); g.quadraticCurveTo(4, 2.7, 12.7, 5.2);
  g.quadraticCurveTo(6, 11.7, .5, 5.4);
  paint(g, "#ffb42c", "#cc6732", 1.3);
  line(g, navy, 6.2, -19, -4, -6, -33, 18, -7);
  line(g, gold, 3.3, -19, -4, -6, -33, 18, -7);
  for (const k of [-20, 19]) {
    oval(g, k, -1.7, 5, 7, "#fb8b2b", navy);
    oval(g, k - .4, -2.1, 3.2, 4.6, gold);
  }
  g.restore();
  g.restore();
}

function squirrel(g, t, x, y, dir, run, sit, wink, scale) {
  const step = run * Math.sin(t * 18);
  g.save();
  g.translate(x, y - Math.abs(step) * 2);
  g.scale(dir, scale * (1 - .19 * sit));
  g.globalAlpha *= scale;
  g.save();
  g.translate(-10, -14);
  g.rotate((.10 + run * .11) * Math.sin(t * 8));
  g.beginPath();
  g.moveTo(4, 9);
  g.bezierCurveTo(-32, 19, -54, -10, -40, -36);
  g.bezierCurveTo(-27, -63, -1, -42, -16, -25);
  g.bezierCurveTo(-27, -19, -15, 0, 4, -6);
  paint(g, "#cb5930", crust, 1.9);
  line(g, "#ffac54", 6.1, -13, 3, -48, -10, -32, -35);
  line(g, "#ffdb91", 2, -32, -34, -25, -44, -19, -37);
  line(g, russet, 2.6, -27, -24, -24, -39, -16, -28);
  g.restore();
  for (const d of [-1, 1]) oval(g, 1 + d * (8 + step * 5), -5 - d * step * 2.8, 7, 4.3, russet, crust, 1.35);
  oval(g, 0, -20, 14.8, 17.5, "#df6a36", crust);
  oval(g, 4.1, -18, 9.7, 11.5, "#ffe2a8");
  line(g, navy, 7.5, -12, -31, 1, -25, 12, -31);
  line(g, "#60b68c", 4.9, -12, -31, 1, -25, 12, -31);
  g.save();
  g.translate(3.4 + run * 2.8, -45);
  g.rotate(-.06 + step * .08);
  for (const d of [-1, 1]) {
    g.beginPath();g.moveTo(d * 17, -4);
    g.quadraticCurveTo(d * 20, -15, d * 15, -24);
    g.lineTo(d * 5, -11);
    paint(g, "#e77932", crust);
    line(g, "#ffab8c", 3.6, d * 13, -11, d * 15, -17);
  }
  oval(g, 0, 0, 20.9, 16.4, "#ef863c", crust, 1.8);
  oval(g, -4.8, 6.3, 12.5, 8.9, "#ffe4af");
  oval(g, 11, 5.6, 8.7, 8.5, "#ffe4af");
  eye(g, -4, -1.3, wink);
  eye(g, 10, -1.7, wink);
  oval(g, 4.5, 3, 3.2, 2.1, crust);
  box(g, 2.5, 7, 4.7, 4.1, 1.1, snow, crust);
  line(g, crust, 1.3, -.9, 6, 4, 9, 9.5, 6);
  oval(g, -11, 3.4, 3.5, 1.55, "#ff9272");
  g.restore();
  line(g, crust, 9, 9, -24, 19, -18 + step * 5);
  line(g, orange, 6.2, 9, -24, 19, -18 + step * 5);
  g.restore();
}

export function pineRun(g, s, t) {
  const m = (a, b) => ease(t, a, b);
  const p = (a, b) => arc(t, a, b);
  const scale = m(0, .34) * (1 - m(8.49, 8.96));
  const skid = m(1.77, 2.38) * (1 - m(6.49, 7.09));
  if (scale <= 0) return;
  const x = 136 - 64 * m(1.78, 3.09) - 142 * m(4.21, 6.55) - 6 * m(7.22, 7.76);
  const y = height(s, x);
  const speed = p(1.75, 3.18) + p(4.14, 6.73);
  penguin(g, s, t, x, skid, speed, p(2.03, 2.57) > .73 || p(7.58, 8.25) > .63, scale);
  const ride = m(3.28, 4.09) * (1 - m(6.03, 6.83));
  const dash = p(.09, 1.50) + p(2.65, 3.43);
  const land = -149 + 71 * m(.06, 1.48) + 73 * m(2.66, 3.51) - 132 * m(6.12, 6.74);
  const sx = lerp(land, x + 5, ride);
  const sy = lerp(height(s, sx), y - 39, ride) - 29 * p(3.25, 4.13) - 31 * p(6, 6.83);
  const sit = p(1.33, 2.11) + p(3, 3.51) + ride * .94 + p(6.69, 7.35);
  if (ride < 1 && scale > .5) oval(g, sx, height(s, sx), 17 * (1 - ride), 2.1, "#19395044");
  squirrel(g, t, sx, sy, t >= 4.13 && t < 6.48 ? -1 : 1, dash, sit,
    p(1.5, 2.09) > .72 || p(5.32, 6.04) > .6 || p(7.42, 8.35) > .84, scale);
  // The cone rolls loose, lands on the skater, then is carried by its rider.
  const carry = 23 - 45 * m(3.86, 4.33) + 45 * m(6.18, 6.65);
  let cx = sx + carry, cy = sy - 21;
  if (t > 1.33 && t < 4.22) {
    const loose = m(1.33, 2.79), catchUp = m(2.73, 3.42);
    cx = lerp(lerp(-57, 36, loose), 57, catchUp);
    cy = height(s, cx) - 20 + 5 * loose - 38 * catchUp - 26 * p(2.71, 3.42);
    const pick = m(3.57, 4.22);
    cx = lerp(cx, sx + carry, pick);
    cy = lerp(cy, sy - 21, pick);
  }
  g.save();
  g.globalAlpha *= scale;
  cone(g, cx, cy, t < 1.33 ? -.17 : -.17 + Math.PI * 2 * m(1.33, 2.86) + .21 * Math.sin(t * 7));
  g.restore();
  powder(g, 47, height(s, 47), (t - 2.75) / .57, 32);
  powder(g, -61, height(s, -61), (t - 6.26) / .67, 46);
  if (t > 7.33 && t < 8.47) glint(g, cx, cy - 27, 5.4 * p(7.33, 8.47));
}

function heart(g, x, y, r) {
  g.save();
  g.translate(x, y);
  g.scale(r, r);
  g.beginPath();
  g.moveTo(0, 1);
  g.bezierCurveTo(-.2, .76, -1.55, -.06, -.86, -.79);
  g.quadraticCurveTo(-.48, -1.14, 0, -.62);
  g.quadraticCurveTo(.51, -1.15, .87, -.77);
  g.bezierCurveTo(1.45, -.09, .35, .71, 0, 1);
  paint(g, "#fc5267", "#9e2442", .14);
  line(g, "#ffedc9", .13, -.7, -.35, -.64, -.62, -.47, -.61);
  g.restore();
}
function antler(g, x, y, side) {
  g.save();
  g.translate(x, y);
  g.scale(side, 1);
  for (const [color, width] of [[crust, 6.3], ["#ffbc73", 3.4]]) {
    line(g, color, width, 0, 0, 4, -13, 2, -22);
    line(g, color, width, 2, -8, 11, -9, 12.5, -16);
    line(g, color, width, 2, -13, -4, -18);
  }
  g.restore();
}
function deer(g, s, t, x, trot, nod, blush, scale) {
  const leg = Math.sin(t * 16) * trot;
  g.save();
  g.translate(x, height(s, x));
  g.globalAlpha *= scale;
  g.scale(1, scale);
  oval(g, 0, -1.3, 31, 2.3, "#1b374963");
  for (const side of [-1, 1]) for (const back of [-1, 1]) {
    const hip = side * 14 + back * 4;
    const dx = hip + side * back * leg * 7.4;
    const dy = -5 - Math.max(0, Math.cos(16 * t) * trot * side * back) * 8;
    line(g, "#663020", 7.8, hip, -21, dx, dy);
    line(g, back === -1 ? "#a65333" : "#e59752", 5, hip, -21, dx, dy);
    oval(g, dx + .75, dy, 4.6, 3.3, "#572d2b");
  }
  g.translate(0, -3 * Math.abs(leg));
  line(g, crust, 9.7, -22, -29, -30, -34 - 2.7 * Math.sin(9 * t));
  line(g, snow, 7.5, -22, -29, -30, -34 - 2.7 * Math.sin(9 * t));
  oval(g, -1, -26, 25, 15.4, "#c16c38", crust);
  oval(g, 6, -21.5, 15.5, 10.3, "#ffdcac");
  line(g, crust, 19, 15, -26, 21, -48);
  line(g, "#d98541", 16.3, 15, -26, 21, -48);
  line(g, "#ffedc6", 6, 20, -24, 26, -42);
  line(g, crust, 8.7, 10, -38, 25, -34);
  line(g, ruby, 6.1, 10, -38, 25, -34);
  oval(g, 22 + leg * 1.5, -31, 4.3, 4.9, gold, crust, 1.3);
  line(g, crust, 1.3, 20.2 + leg, -29, 24.2 + leg, -29);
  // Indigo post bag stays attached to the shoulder until the seal pops.
  line(g, navy, 3, -7, -25, 10, -39);
  box(g, -22, -34, 26, 20, 5, "#336092", navy);
  line(g, "#ffca65", 2.7, -19, -25, -10, -19, 0, -26);
  g.save();
  g.translate(22, -55.4 + nod * 4);
  g.rotate(nod * .24 - leg * .05);
  for (const dir of [-1, 1]) {
    antler(g, dir * 11, -12, dir);
    g.beginPath();
    g.moveTo(dir * 13, -11);
    g.quadraticCurveTo(dir * 24, -17.7, dir * 29, -14.4);
    g.quadraticCurveTo(dir * 25, -2.6, dir * 16, -2);
    paint(g, "#ed9144", crust);
    line(g, "#ffb08c", 3, dir * 18, -8, dir * 24.1, -12);
  }
  oval(g, 0, 0, 21, 18.4, "#de8849", crust, 1.8);
  for (let i = -1; i <= 1; i++) oval(g, i * 5.3, -11.2 - (i ? 0 : 2.9), 1.8, 1.8, "#ffe9c4");
  eye(g, -5, -2.3, blush > .45);
  eye(g, 10, -2.3, blush > .45);
  oval(g, -11.2, 4, 4, 2, "#ff9d79");
  oval(g, 8, 7.4, 12, 7.7, "#ffe0b6");
  line(g, crust, 1.35, 6.4, 9.8, 10.1, 12.4, 13.6, 9.6);
  if (blush > .04) oval(g, 14.6, 3.5, 16 * blush, 14 * blush, "rgba(255,139,61,.42)");
  oval(g, 14.6, 3.5, 6.7 + 1.9 * blush, 5.2 + 1.8 * blush, ruby, "#8c2934", 1.4);
  oval(g, 12.4, 1.7, 2.2, 1.2, snow);
  g.restore();
  g.restore();
}

// This one doesn't walk. The fur and horns rise through a foreground drift,
// then it dives and the ridge is smooth again. Nothing alters the snow pile.
function burrow(g, s, t, x, rise, jump, wave, wink, visible) {
  const y = height(s, x);
  g.save();
  g.translate(x, y);
  g.globalAlpha *= visible;
  g.beginPath();
  g.rect(-49, -132, 98, 132);
  g.clip();
  const sway = Math.sin(t * 7.2);
  g.save();
  g.translate(0, 68 - 68 * rise - jump);
  g.rotate(.065 * sway);
  for (const side of [-1, 1]) {
    g.save();
    g.scale(side, 1);
    g.beginPath();
    g.moveTo(11, -47);
    g.quadraticCurveTo(24, -52, 20, -69);
    g.quadraticCurveTo(9, -65, 7, -48);
    paint(g, "#55d5be", ink);
    line(g, snow, 2.6, 12, -57, 18, -54);
    line(g, snow, 2.3, 15.5, -62, 19.3, -60);
    g.restore();
  }
  const fur = "#c7bff7", trim = "#56528c";
  g.beginPath();
  g.moveTo(-23, -4);
  g.quadraticCurveTo(-32, -16, -24, -34);
  g.lineTo(-30, -34);
  g.quadraticCurveTo(-30, -56, -7, -56);
  g.lineTo(-10, -62);
  g.lineTo(-.4, -58);
  g.lineTo(5.4, -63);
  g.lineTo(6, -57);
  g.quadraticCurveTo(28, -54, 29, -37);
  g.lineTo(25, -38);
  g.quadraticCurveTo(30, -16, 23, -4);
  g.quadraticCurveTo(0, 2, -23, -4);
  paint(g, fur, trim, 1.9);
  oval(g, -2, -21, 17.9, 18, "#f2e9ff");
  oval(g, -1.4, -35, 22.7, 15.5, "#84dbde", trim, 1.45);
  eye(g, -11, -36.2, wink, 3.1);
  eye(g, 6.5, -36.1, wink, 3.1);
  oval(g, -16.8, -30.8, 3.2, 1.8, "#f6999d");
  oval(g, 12.8, -30.8, 3.3, 1.9, "#f6999d");
  oval(g, -2.6, -28.8, 6.8, 3.6, navy);
  for (const side of [-1, 1]) {
    const u = -2.6 + side * 3.5;
    g.beginPath();g.moveTo(u - 1.8, -31.5);g.lineTo(u + 1.8, -31.5);g.lineTo(u, -27.8);paint(g, snow);
    const pawX = side * (21 + 8 * wave), pawY = -13 - 30 * wave;
    line(g, trim, 13.3, side * 21, -23, pawX, pawY);
    line(g, fur, 10, side * 21, -23, pawX, pawY);
    oval(g, pawX, pawY - 2, 5.7, 5.4, "#988cd1", trim, 1.1);
    oval(g, side * 13, -5, 8, 5.4, "#aca0e4", trim, 1.3);
  }
  g.restore();
  for (let i = -1; i <= 1; i++) {
    const r = (i ? 7 : 14) - 8 * rise + (i ? 4 : 0) + sway * i * 1.7;
    oval(g, i * 22, 2, 20, Math.max(3, r), ice, "#6e99b7", 1);
    oval(g, i * 22, .4, 17.8, Math.max(2, r - 2.4), snow);
  }
  g.restore();
}

function letter(g, x, y, a, fold, size) {
  g.save();g.translate(x, y);g.rotate(a);g.scale(size, size);
  box(g, -16.8, -10, 33.6, 20, 2, snow, navy);
  line(g, "#de845d", 1.25, -15, 8.2, 0, -3, 15, 8.2);
  g.beginPath();g.moveTo(-16, -9);g.lineTo(0, 3 - fold * 25);g.lineTo(16, -9);
  g.closePath();
  paint(g, "#f8dca4", "#9c6541", 1.2);
  if (fold < .35) heart(g, 0, .2, 4.5);
  g.restore();
}

export function snowPost(g, s, t) {
  const m = (a, b) => ease(t, a, b);
  const p = (a, b) => arc(t, a, b);
  const emerge = m(0, .33), nod = p(1.88, 2.69) + p(4.15, 4.75) + p(7.37, 8.26);
  const trot = p(.04, 1.64) + p(3.51, 4.18) + p(8.25, 9.37);
  const blush = m(7.19, 7.46) * (1 - m(8.22, 8.75));
  const x = -153 + 68 * m(.04, 1.69) + 30 * m(3.48, 4.26) + 186 * m(8.11, 9.37);
  deer(g, s, t, x, trot, nod, blush, emerge * (1 - m(8.99, 9.39)));
  const mx = 140 - 149 * m(.11, 2.06) + 92 * m(2.93, 4.06) - 32 * m(5.87, 6.59) + 113 * m(8.1, 9.26);
  const rise = .64 * p(1.64, 3.19) + m(3.87, 4.45) * (1 - m(7.76, 8.36));
  const jump = 19 * p(4.81, 5.6) + 12.2 * p(7.29, 7.92);
  const wave = p(2, 2.66) + p(4.37, 5.56) + p(7.26, 8.03);
  burrow(g, s, t, mx, rise, jump, wave, p(2.2, 2.7) > .63 || p(7.26, 7.95) > .72,
    m(.41, .86) * (1 - m(8.75, 9.26)));
  const u = m(4.12, 5.36);
  const lx = lerp(x - 9, mx - 22 + 19 * m(5.32, 5.84), u);
  const ly = lerp(height(s, x) - 25 - 3 * Math.abs(Math.sin(t * 16) * trot),
    height(s, mx) - 16 - wave * 29 - jump, u) - 66 * p(4.09, 5.37);
  const fold = m(5.85, 6.33);
  g.save();
  g.globalAlpha *= emerge * (1 - m(7.45, 7.87));
  letter(g, lx, ly, -.13 + .44 * Math.sin(Math.PI * u * 2), fold, .65 + .35 * u);
  g.restore();
  if (t > 6.26 && t < 7.58) {
    const f = m(6.26, 7.46);
    const hx = lerp(lx, x + 36, f);
    const hy = lerp(ly - 15, height(s, x) - 51, f) - p(6.27, 7.46) * 48;
    const r = 4 + 8 * p(6.26, 7.54);
    heart(g, hx, hy, r);
  }
  powder(g, -9, height(s, -9), (t - 1.84) / .52, 35);
  powder(g, 82, height(s, 82), (t - 4.04) / .53, 43);
  powder(g, x + 36, height(s, x) - 50, (t - 7.37) / .57, 34, true);
  powder(g, 58, height(s, 58), (t - 8.03) / .58, 32);
}
