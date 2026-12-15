// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

// A single simulation-time pose is used in both passes of the curved Dock
// clip. The theatre never owns a canvas, timer, collision body or hit target.
import {
  ink, crust, crumb, snow, ruby, spruce, gold, ice, lerp, arc, ease,
  height, paint, oval, line, box, star, powder, puff, glint,
} from "./snow-buddy-paint.js";
import { pineRun, snowPost } from "./snow-buddy-company.js";

function face(g, cookie, blink, surprise, look, happy) {
  const outline = cookie ? "#5f2e2b" : "#173953";
  for (const side of [-1, 1]) {
    const x = side * 8 + 3, y = -1.2 + look;
    oval(g, 2 + side * 13, 4, 4, 2.1, cookie ? "#f57559" : "#ffa7a1");
    if (blink) line(g, outline, 2.2, x - 2.6, y + .7, x, y - 3.7, x + 2.5, y + .5);
    else {
      const r = surprise ? 3.5 : 2.8;
      oval(g, x, y, r, r + .6, outline);
      oval(g, x + .6, y - 1.1, 1.04, 1.04, snow);
    }
    if (surprise) line(g, outline, 1.4, x - 2, y - 6.5, x + 1, y - 7 - side);
  }
  if (!cookie) {
    g.beginPath();
    g.moveTo(2, .5);
    g.lineTo(12, 2.1);
    g.lineTo(2, 4.1);
    paint(g, "#ff932a", "#c86928", 1);
  }
  const y = cookie ? 4.3 : 6.2;
  if (surprise) oval(g, 3, y + 1.8, 2.2, 2.6, outline);
  else if (happy) {
    oval(g, 3, y + 1, 4.2, 3.8, outline);
    oval(g, 3.1, y + 2.7, 2.6, 1.48, "#ff8592");
  } else line(g, outline, 1.65, -.8, y, 3, y + 4.4, 7, y);
}
function ginger(g) {
  // Dark baked edge, offset crumb, scalloped icing and a piped holly sprig.
  oval(g, 0, 0, 21.1, 19.2, "#bb5b2a", crust, 2.1);
  oval(g, -.4, -1.2, 19.9, 17.1, "#f1a253");
  g.beginPath();
  g.moveTo(-18, -6.3);
  g.bezierCurveTo(-10, -6, -13, -16, -5, -11);
  g.bezierCurveTo(2, -5, 2, -17, 8, -12);
  g.quadraticCurveTo(14.5, -6, 16, -9);
  g.lineWidth = 2.8;
  g.strokeStyle = "#fff8d9";
  g.stroke();
  g.save();
  g.translate(-12.7, -14);
  g.rotate(.66);
  oval(g, -5, 0, 6.8, 3.2, "#5ead51", "#295b43", 1.15);
  g.rotate(.98);
  oval(g, -4, -1, 6.1, 3.1, "#8abd51", "#295b43", 1.15);
  g.restore();
  oval(g, -12, -14, 3.2, 3.2, ruby, crust, 1.1);
  oval(g, -12.7, -15, .95, .95, snow);
  oval(g, -16, 1, 1, 1.2, "#cd7138");
  oval(g, -8, 10, .85, 1, "#cd7138");
}
function bonnet(g, wag) {
  // A soft, bent wool cap, independent of the direction of the head.
  g.save();
  g.translate(0, -10);
  g.rotate(-.12 + wag * .08);
  g.beginPath();
  g.moveTo(-17, 0);
  g.bezierCurveTo(-21, -6, -19, -13, -30, -7 + wag * 4);
  g.bezierCurveTo(-25, -28, 11, -23, 17.5, 1);
  g.lineTo(-17, 0);
  paint(g, "#bb2343", ink, 1.7);
  g.beginPath();
  g.moveTo(-14, -2);
  g.quadraticCurveTo(-10, -13, -20, -16);
  g.quadraticCurveTo(6, -22, 15, -2);
  paint(g, "#ef4852");
  line(g, "#ffbc5a", 2.1, -10, -9, 0, -8, 7, -11);
  line(g, ink, 9.2, -17, .1, -1, 4, 17, .2);
  line(g, ice, 6.4, -17, .1, -1, 4, 17, .2);
  line(g, snow, 5.1, -17, -.6, -1, 3, 17, -.7);
  puff(g, -29.9, -7 + 4 * wag, 6, 0);
  g.restore();
}
function limb(g, x, y, dx, dy, cookie, foot) {
  const outer = cookie ? crust : ink;
  const shade = cookie ? crumb : foot ? "#2f7187" : spruce;
  line(g, outer, 13, x, y, dx, dy);
  line(g, shade, 9.6, x, y, dx, dy);
  const angle = Math.atan2(dy - y, dx - x);
  g.save();
  g.translate(dx, dy);
  g.rotate(angle);
  if (cookie) {
    line(g, snow, 2, -6, -4, -3, -2, -6, 0);
    line(g, snow, 2, -6, 0, -3, 2, -6, 4);
  } else {
    oval(g, -1, -3.5, 2, 1, "#79d1cf");
    line(g, "#ffd17b", 2.1, -4, -4, -4, 4);
  }
  g.restore();
}

// Stride is a real opposing arm/leg cycle. Turns flip the character, not its
// world-space path. Compression stays rooted, while the hat and scarf lag it.
function actor(g, s, t, x, dir, cookie, pose) {
  const { run = 0, reach = 0, lift = 0, tilt = 0, jump = 0, duck = 0, scale = 1, wave = 0 } = pose;
  const color = cookie ? spruce : ruby, edge = cookie ? crust : ink;
  const phase = 17 * t + (cookie ? 0 : 1.8);
  const stride = Math.sin(phase) * run;
  const wag = Math.sin(t * 9) * (.28 + run * .68 + wave * .5);
  if (scale <= 0) return;
  g.save();
  g.translate(x, height(s, x));
  g.scale(dir, 1);
  g.globalAlpha *= scale;
  oval(g, 0, -1.2, 21 - jump * .21, 2.5, "#395d7966");
  if (run > .18) {
    line(g, "#d7f3ff", 1.65, -12, -2, -28 - run * 15, -1);
    for (let i = 0; i < 4; i++) {
      const u = (t * 3.2 + i * .25) % 1;
      oval(g, -10 - 34 * u, -3 - 8 * Math.sin(u * Math.PI), 4 - 3 * u, 2.5 - 2 * u, snow);
    }
  }
  g.translate(0, -jump - run * 2.4 * Math.abs(Math.cos(phase)));
  g.scale(1 + duck * .17, scale * (1 - duck * .52));
  g.rotate(tilt);
  for (const side of [-1, 1]) {
    const dx = side * (9.4 + stride * 9);
    const dy = -6 - Math.max(0, side * Math.cos(phase)) * run * 8 - jump * .12;
    limb(g, side * 6, -18, dx, dy, cookie, true);
  }
  const backY = -25 - stride * 8 - wave * 14, frontY = -24 + stride * 9 - lift * 20 - wave * 14;
  limb(g, -9, -29, -23 + stride * 4, backY, cookie, false);
  line(g, edge, 10, -10, -37, -20, -30 - run * 9, -27 - 11 * run, -24 - run * 13 + wag * 5);
  line(g, color, 7.1, -10, -37, -20, -30 - run * 9, -27 - 11 * run, -24 - run * 13 + wag * 5);
  if (cookie) {
    box(g, -14, -37, 28, 25.5, 10.5, crumb, crust);
    line(g, snow, 1.9, -10, -16, -1, -13, 10, -16);
    for (const y of [-27, -20]) oval(g, 1.7, y, 2.7, 2.75, y === -27 ? ruby : gold, crust, 1);
  } else {
    oval(g, 0, -22, 18.5, 16.2, ice, ink);
    oval(g, -.7, -24.1, 16, 13.5, snow);
    for (const y of [-24, -17]) oval(g, 3, y, 1.8, 1.95, ink);
  }
  line(g, edge, 10, -12, -36, 0, -32, 12, -36);
  line(g, color, 7, -12, -36, 0, -32, 12, -36);
  line(g, gold, 2.8, -6, -37, -7, -32);
  g.save();
  g.translate(1.6 + reach * 1.6, -50 + Math.sin(t * 5.6) * .7);
  g.rotate(-tilt * .48 + (pose.turn || 0));
  if (cookie) ginger(g);
  else {
    oval(g, 0, 0, 21.2, 17.4, ice, ink, 1.9);
    oval(g, 1, -1.3, 19.6, 15.1, snow);
    bonnet(g, wag);
  }
  face(g, cookie, pose.blink, pose.surprise, pose.look || 0, pose.happy);
  g.restore();
  limb(g, 10, -28, 22.5 + reach * 8 - stride * 5, frontY, cookie, false);
  g.restore();
}

// Stage A: bring a loose drift, pitch over the elf, sprint for the rebound,
// catch together. The travelling ball and the final star share one position.
function chase(g, s, t) {
  const m = (a, b) => ease(t, a, b);
  const p = (a, b) => arc(t, a, b);
  const enter = m(.05, .87), wind = p(.84, 1.39), throw1 = p(1.21, 1.82);
  const brake = p(3.11, 3.55), recover = p(3.60, 4.24);
  const jump = p(4.12, 4.89), scoop = p(5.31, 6.18);
  const join = p(6.85, 7.4), finale = p(7.21, 7.86);
  const fade = 1 - m(8.24, 8.76);
  const a = -169 + 62 * enter - wind * 8 + 31 * m(1.19, 1.52) +
    121 * m(1.87, 3.23) - 9 * m(3.23, 3.57) - 144 * m(4.02, 5.55) +
    68 * m(6.12, 7.12) + 5 * m(7.6, 8.12);
  const b = 74 + 55 * m(2.16, 2.97) - 8 * m(3.50, 4.05) -
    61 * m(4.25, 5.36) - 20 * m(6.09, 7.07) - 5 * m(7.6, 8.12);
  const runA = p(.05, .91) + p(1.81, 3.28) + p(4.08, 5.58) + p(6.11, 7.13);
  const runB = p(2.13, 3.00) + p(4.22, 5.38) + p(6.07, 7.08);
  const duck = p(1.76, 2.47);
  const common = {
    happy: t > 7.25,
    wave: finale + p(7.95, 8.39) * .76,
    look: -1.56 * (p(1.4, 2.47) + p(3.98, 5.28) + p(7.22, 8.44)),
  };
  actor(g, s, t, b, t > 2.27 && t < 3.51 ? 1 : -1, false, {
    ...common, scale: m(.19, .52) * fade, run: runB,
    duck: duck * .95 + brake * .48 + recover * .36 + join * .35,
    reach: p(2.6, 3.87) + join, lift: p(3.32, 4.25) + join * .3,
    tilt: .12 * runB - .10 * brake + .18 * recover, jump: finale * 13 + p(3.75, 4.23) * 9,
    blink: duck > .55 || finale > .76, surprise: t > 1.25 && t < 2.57,
  });
  actor(g, s, t, a, t >= 4.20 && t < 5.88 ? -1 : 1, true, {
    ...common, scale: m(.02, .27) * fade, run: runA,
    duck: wind * .51 + brake * .5 + scoop * .58 + join * .36,
    reach: p(.44, 1.7) + scoop + join,
    lift: throw1 + jump + p(5.63, 6.38) * .77 + join * .33,
    tilt: .12 * runA - .16 * wind + .24 * throw1 - .23 * brake + .10 * scoop,
    jump: jump * 23 + finale * 15, blink: jump > .71 || finale > .72, surprise: t > 3.62 && t < 5.43,
  });

  let x, altitude;
  if (t < 1.53) {
    x = a + 43;
    altitude = 14 + 29 * m(1.16, 1.53);
  } else if (t < 2.66) {
    const u = (t - 1.53) / 1.13;
    x = lerp(-33, 167, u);
    altitude = 43 - 29 * u + 48 * 4 * u * (1 - u);
  } else if (t < 4.0) {
    x = 167 - 76 * m(3.19, 3.83);
    altitude = 14 + 9 * p(2.66, 3.08) + 39 * m(3.05, 3.38) + 27 * p(3.19, 3.84) - 11 * m(3.84, 4.0);
  } else if (t < 5.32) {
    const u = (t - 4) / 1.32;
    x = 91 - u * 242;
    altitude = 42 - 28 * u + 71 * 4 * u * (1 - u);
  } else if (t < 6.29) {
    x = -151 + 111 * m(5.59, 6.29);
    altitude = 14 + 7 * p(5.32, 5.60) + 30 * m(5.54, 5.87) + 36 * p(5.59, 6.29);
  } else {
    x = -40 + 40 * m(6.29, 6.97);
    altitude = 44 - 13 * m(6.29, 6.97) + 15 * p(6.29, 6.97);
  }
  const y = height(s, x) - altitude;
  g.save();
  g.globalAlpha *= m(.05, .26) * fade;
  if (t < 7.26) {
    const r = 8.4 + 5.6 * m(.10, .97) - 5 * m(7.06, 7.26);
    oval(g, x, height(s, x), r * .86, 2.2, "rgba(47,90,122,.28)");
    puff(g, x, y, r, x * .069);
  } else {
    const u = ease(t, 7.26, 7.81);
    const lift = y - 49 * u - p(7.35, 8.42) * 11;
    star(g, 0, lift, 9 + 6 * u, 1.26 * (1 - u) + Math.sin(t * 10) * .09);
    for (const d of [-1, 1]) glint(g, d * 23, lift + d * 4, 4 * u);
  }
  g.restore();
  powder(g, 166, height(s, 166), (t - 2.64) / .55, 26);
  powder(g, -151, height(s, -151), (t - 5.32) / .55, 28);
  powder(g, 0, y, (t - 7.24) / .65, 65, true);
}

// Stage B: a ground sled is pushed in from the edge. This is a stage prop,
// never an aircraft delivery, collectible gift, or synthetic user interaction.
function lid(g, x, y, angle) {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  for (const d of [-1, 1]) {
    g.save();
    g.scale(d, 1);
    g.rotate(-.43);
    oval(g, 9, -4, 8, 5.5, gold, crust, 1.4);
    oval(g, 9.5, -3.5, 4.4, 2.6, "#e98234");
    g.restore();
  }
  box(g, -22, -4, 44, 9, 3, "#f95553", crust);
  box(g, -4.3, -3.5, 8.6, 8.2, 1.3, gold);
  oval(g, 0, -5.2, 4.5, 4.2, "#ffe18b", crust, 1.1);
  g.restore();
}
function present(g, s, t) {
  const m = (a, b) => ease(t, a, b);
  const p = (a, b) => arc(t, a, b);
  const press = p(3.17, 4.09), fling = p(4.06, 4.76), land = p(4.8, 5.14);
  const exit = m(6.89, 9.11), bounce = p(5.41, 6.09);
  const slide = p(0, 1.72) + p(6.84, 9.12);
  const peek = p(2.05, 2.78), recoil = p(4.1, 4.77);
  const appear = m(.02, .39), fade = 1 - m(8.43, 9.18);
  const x = -129 + 166 * m(.04, 2.04) - 32 * m(2.07, 2.81) + exit * 131;
  const a = -175 + 135 * m(.06, 1.73) + 5 * p(1.49, 2.06) - 14 * m(2.19, 2.83) -
    20 * m(4.05, 4.61) + 27 * m(5.38, 6.02) + 132 * m(7, 9.15);
  const b = 78 + 29 * p(1.54, 2.69) - 24 * m(2.32, 3.12) +
    26 * m(4.04, 4.66) - 15 * m(5.29, 6.05) + 119 * m(6.69, 8.86);
  const tilt = Math.sin(t * 5) * .018 - land * .18 + slide * .07;
  const lidX = lerp(x, a, m(4.04, 4.79));
  const lidY = lerp(height(s, x) - 36, height(s, a) - 69 + land * 10, m(4.04, 4.79)) - 52 * fling;
  const lidTurn = Math.PI * 2 * m(4.05, 4.79) - .12 * m(4.70, 4.96);
  const common = {
    blink: recoil > .73 || bounce > .82,
    surprise: t > 3.82 && t < 5.15, happy: t > 5.13,
    look: -1.57 * (p(4.01, 5.31) + p(5.31, 6.73)),
  };
  actor(g, s, t, a, 1, true, {
    ...common, tilt, scale: appear * fade, duck: .26 * peek + .38 * press + .26 * land,
    reach: slide + press, lift: press * .29 + bounce, run: slide * .87,
    jump: recoil * 9, wave: p(5.91, 6.7),
  });
  actor(g, s, t, b, t < 6.81 ? -1 : 1, false, {
    ...common, scale: m(.26, .68) * (1 - m(8.22, 8.92)), run: p(2.28, 2.94) + p(6.76, 8.87),
    tilt: -.19 * p(1.69, 2.33) + .11 * press - recoil * .22, jump: recoil * 22 + bounce * 17,
    duck: peek * .43 + press * .44, lift: p(.66, 1.39) + bounce * .72,
    reach: p(1.65, 2.49) + press, wave: p(.72, 1.16) + p(5.48, 6.48),
  });
  g.save();
  g.globalAlpha *= appear * fade;
  const y = height(s, x);
  const rope = m(6.14, 6.8);
  if (rope) {
    const end = lerp(x + 25, b - 24, rope);
    line(g, crust, 1.75, x + 23, y - 8, end - 5, y - 5, end, y - 22 * rope);
  }
  oval(g, x, y - .5, 30, 2.5, "#24466255");
  line(g, crust, 5, x - 30, y - 3, x + 28, y - 3);
  line(g, gold, 2, x - 30, y - 4, x + 28, y - 4);
  line(g, crust, 4.8, x + 26, y - 3, x + 38, y - 4, x + 36, y - 12);
  line(g, gold, 2, x + 26, y - 3, x + 38, y - 4, x + 36, y - 12);
  box(g, x - 26, y - 11, 52, 7, 2, "#9c4b34", crust);
  const light = m(4.02, 4.64);
  if (light > 0) {
    const starY = y - 27 - 62 * light - 5 * Math.sin((t - 4.03) * 6);
    line(g, "#91623c", 3.8, x, y - 20, x, starY);
    line(g, gold, 1.7, x, y - 20, x, starY);
    oval(g, x, starY, 24 * light, 24 * light, "rgba(255,221,98,.17)");
    star(g, x, starY, 16 * light, Math.sin(t * 5) * .11);
    for (const d of [-1, 1]) glint(g, x + d * 24, starY + d * 6, 3.5 * light);
    for (let i = 0; i < 4; i++) {
      const dx = x + Math.sin(i * 2 + t * 4) * 5;
      oval(g, dx, starY + 19 + i * 8, 2.35, 2.35, i % 2 ? gold : snow, crust, .7);
    }
  }
  box(g, x - 19.5, y - 36, 39, 26, 3, ruby, crust);
  box(g, x - 17.1, y - 27, 12, 14, 2, "#f45758");
  box(g, x - 4, y - 36, 8, 25.5, .7, gold);
  const jitter = 2 * Math.sin(t * 26) * p(2.79, 4.06);
  lid(g, lidX + jitter, lidY - Math.abs(jitter), lidTurn + jitter * .043);
  g.restore();
  powder(g, 32, height(s, 32), (t - 1.97) / .61, 40);
  powder(g, 4, height(s, 4) - 36, (t - 4.1) / .57, 62, true);
  powder(g, a, height(s, a) - 67, (t - 4.77) / .42, 22);
}

export function drawSnowBuddies(g, scene) {
  g.save();
  g.translate(scene.x, scene.y);
  g.scale(scene.side * scene.scale, scene.scale);
  g.beginPath();
  // Keep an inward antialiasing guard across fractional Direct2D scales.
  g.rect(-216, -154 / scene.scale, 432, 152.5 / scene.scale);
  g.clip();
  g.lineCap = g.lineJoin = "round";
  const time = scene.age / scene.duration;
  if (scene.story === "pine") pineRun(g, scene, time * 9);
  else if (scene.story === "post") snowPost(g, scene, time * 9.4);
  else if (scene.story === "present") present(g, scene, time * 9.2);
  else chase(g, scene, time * 8.8);
  g.restore();
}
