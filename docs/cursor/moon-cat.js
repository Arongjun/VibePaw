// SPDX-License-Identifier: GPL-3.0-only
// 小黑 · 月光巡游 / VibePaw. Pet skin 'cat', cursor pack ID 'xiaohei'.
// Coordinates are CSS pixels at 1x. The cursor origin is always the actual hotspot.
// All motion is analytical or event-driven; this module owns no listeners or timers.
import { nativeLoop } from "./cursor-kit.js";
const states = [
  "normal",
  "help",
  "working",
  "busy",
  "precision",
  "text",
  "handwriting",
  "unavailable",
  "vertical",
  "horizontal",
  "diagonal1",
  "diagonal2",
  "move",
  "alternate",
  "link",
  "pin",
  "person",
];
const TAU = 2 * Math.PI,
  clip = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (x) => ((x = clip(x)), x * x * (3 - 2 * x));
const turn = (t, ms) => Math.sin((t * TAU) / ms);
const FUR = "#141414",
  SOCK = "#f8f6ef",
  EYE = "#e2b93b",
  WHISKER = "#f1eee2",
  INK = "#14131e";
const PEARL = "#fff3c4",
  GOLD = "#ffc951",
  ORANGE = "#db8722",
  BLUE = "#86cafd",
  GRAY = "#4e5367";
const paths = new Map();
function path(d) {
  let p = paths.get(d);
  if (!p) {
    p = new Path2D(d);
    paths.set(d, p);
  }
  return p;
}
function brush(g) {
  const ink = (d, fill, stroke, line = 1) => {
    const p = path(d);
    if (fill) {
      g.fillStyle = fill;
      g.fill(p);
    }
    if (stroke) {
      g.strokeStyle = stroke;
      g.lineWidth = line;
      g.stroke(p);
    }
  };
  const oval = (x, y, w, h, c, r = 0) => {
    g.fillStyle = c;
    g.beginPath();
    g.ellipse(x, y, w, h, r, 0, TAU);
    g.fill();
  };
  const arc = (x, y, r, start, end, c, w) => {
    g.strokeStyle = c;
    g.lineWidth = w;
    g.beginPath();
    g.arc(x, y, r, start, end);
    g.stroke();
  };
  const curve = (x, y, a, b, u, v, c, w) => {
    g.strokeStyle = c;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(a, b, u, v);
    g.stroke();
  };
  const line = (x, y, u, v, c, w) => curve(x, y, (x + u) * 0.5, (y + v) * 0.5, u, v, c, w);
  const star = (x, y, r, c = GOLD) => {
    g.save();
    g.translate(x, y);
    g.scale(r, r);
    ink("M0 -1 Q.13 -.14 .83 0 Q.13 .14 0 1 Q-.13 .14 -.83 0 Q-.13 -.14 0 -1Z", c);
    g.restore();
  };
  const moon = (x, y, r, c = GOLD, rot = 0) => {
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    g.scale(r, r);
    ink("M.29 -.965 A1 1 0 1 0 .97 .235 C.15 .76 -.73 -.4 .29 -.965Z", c);
    g.restore();
  };
  return { g, ink, oval, arc, curve, line, star, moon };
}

// One articulated cat. Topology: a pair of front paws, two hind socks, a single
// tail, no "third hand" floating on a separate icon. A paw goal is in world space.
function kitten(b, m, cx, cy, z, pose = {}) {
  const { g, ink, oval, curve, line } = b,
    { time: t, dx, dy, v, press, hit, dark, still } = m;
  const {
    tilt = 0,
    lean = 0,
    stretch = 0,
    lookX = -0.65,
    lookY = -0.2,
    paw,
    other,
    low = 0,
    nap = false,
    flip = false,
    blink = false,
    ears = 0,
    run = 0,
  } = pose;
  const side = flip ? -1 : 1;
  const native = m.nativePhase !== undefined;
  const far = Math.hypot(cx, cy) > 16;
  const puff = native ? 0 : still ? 0 : turn(t, 2180) * 0.25,
    tailWave = native ? m.cN : still ? 0 : turn(t + 130, 1430);
  const rim = dark ? "#988d7c" : "#14131c",
    leg = dark ? "#928673" : "#585565";
  const sx = cx + z * (-dx * 1.03 + lean),
    sy = cy + z * (-dy * 0.84 + 0.72 * press - 1.58 * hit + puff);
  g.save();
  g.translate(sx, sy);
  g.scale(z * side, z);
  const tailUp = low ? 1.9 : 0,
    tx = 16 + (native && far ? 3.8 : 1.1) * tailWave - 3.1 * dx * side,
    ty = 7 + tailUp + 2.2 * tailWave + dy * 2 - 5 * press - 3.3 * hit;
  // Cat curls its tail as it follows the glint. The root remains attached.
  for (const [color, w] of [
    [rim, 4.4],
    [FUR, 3.1],
  ]) {
    g.lineWidth = w;
    g.strokeStyle = color;
    g.beginPath();
    g.moveTo(4.5, 12.3 - low);
    g.bezierCurveTo(11, 15 - low, tx - 3.2, ty + 5, tx - 3.5, ty + 2.6);
    g.bezierCurveTo(tx - 3.9, ty - 0.55, tx - 1, ty - 1, tx, ty);
    g.stroke();
  }
  curve(tx - 3.1, ty + 1.4, tx - 2.7, ty - 0.5, tx - 0.45, ty - 0.45, "#545268", 0.65);
  // Rear haunch and socks. A leap pulls the rear paws back, never the hotspot.
  const y0 = 8.9 - low * 0.75;
  g.save();
  g.translate(run * 0.8, y0);
  g.scale(1 + low * 0.065, 1 + stretch * 0.12 - low * 0.08);
  ink("M-6 -6 Q-8 -2 -7.9 2.7 C-7.6 9.1 7.8 9.2 7.7 2.4 Q7.6 -2.8 5.7 -6Z", FUR, rim, 0.85);
  ink("M2.7 -3 Q8.5 1.5 5.55 4.8 Q3.8 6.2 1.75 5.5 Q5.1 4.5 2.7 -3Z", "#292933");
  oval(5.35, 5.1, 2.65, 1.6, INK);
  oval(5.35, 4.96, 2.19, 1.24, SOCK);
  g.restore();
  const arm = (goal, which) => {
    const rx = which * 3.25,
      ry = 6 - low * 0.4;
    const tx = goal ? (side * (goal[0] - sx)) / z : which * 2.8 + run;
    const ty = goal ? (goal[1] - sy) / z : 15.4 - low + stretch * 0.75 + which * run * 0.68;
    const xx = (rx + tx) * 0.5 + which * 0.74,
      yy = (ry + ty) * 0.5 + (0.45 + Math.abs(tx - rx) * 0.1);
    curve(rx, ry, xx, yy, tx, ty, leg, 4.08);
    curve(rx, ry, xx, yy, tx, ty, FUR, 3.15);
    const angle = clip((tx - rx) * 0.06, -0.6, 0.6);
    oval(tx, ty, 2.38, 1.85, INK, angle);
    oval(tx, ty - 0.2, 1.97, 1.4, SOCK, angle);
    curve(tx + 0.65, ty + 1, tx + 0.65, ty + 0.65, tx + 0.5, ty + 0.35, "#aca8a1", 0.42);
  };
  arm(other, 1);
  arm(paw, -1);
  g.save();
  g.translate(-0.64 * side * dx, -0.12 + 0.45 * press);
  g.rotate(tilt + side * dx * 0.11 + (native || still ? 0 : 0.026 * turn(t + 100, 2510)) + 0.052 * press - 0.08 * hit);
  g.scale(1 + 0.035 * press, 1 - 0.05 * press + 0.025 * hit);
  // Triangular ears with a delayed flick; flat black face like docs/assets/pets/cat.png.
  for (const s of [-1, 1]) {
    g.save();
    g.scale(s, 1);
    g.translate(6.1, -4);
    g.rotate(0.06 * ears + (native && far ? 0.22 * m.cN * s : 0) + (s === -1 ? 0.1 : 0.045) * press + (s === 1 ? 0.21 : -0.18) * hit + 0.13 * dx * side * s);
    ink("M-4.3 -.6 C-2 -3.3 .5 -6 1.39 -5.58 C2.46 -5.33 3.55 -1 2.84 3.09Z", FUR, rim, 0.97);
    ink("M-1.15 -1.5 L1.07 -4.1 Q2.12 -2.24 2.04 -.12Z", "#53444b");
    g.restore();
  }
  ink("M-8.55 -3.8 C-5.5 -7.79 5.8 -7.91 8.65 -3.5 C12.4 3.17 8.2 7.68 .02 7.5 C-8.9 7.6 -12 2.6 -8.55 -3.8Z", FUR);
  // Partial edging rather than a white cut-out halo.
  ink(
    "M-9 -2.8 Q-11.85 2.92 -7.06 5.87 M-3 -6.42 Q0 -7.13 3.1 -6.46 M8.92 -2.81 Q11.7 2.8 7.1 5.83",
    null,
    rim,
    0.81,
  );
  ink("M-6.3 -4.5 C-2.8 -6.9 4.5 -6.5 6.8 -3.9 Q.4 -5.18 -6.3 -4.5Z", "#32313a");
  const blinkT = ((t + 635) % 3260) / 3260;
  const lid = native
    ? (far && m.blinkN) || blink
      ? 1
      : 0
    : nap || blink
      ? 1
      : Math.max(still ? 0 : clip(1 - Math.abs(blinkT - 0.913) * 52), hit * 0.86);
  for (const s of [-1, 1]) {
    const ex = s * 4.06,
      ey = 0.28;
    if (lid < 0.82) {
      const h = 2.7 * (1 - lid * 0.88);
      oval(ex, ey, 3.03, h, EYE, -s * 0.09);
      oval(ex, ey - 0.42, 2.57, h * 0.675, "#f7ca45", -s * 0.09);
      const ux = ex + clip(lookX + dx * 0.68 * side, -1.03, 1.03),
        uy = ey + clip(lookY + dy * 0.41, -0.8, 0.8) * 0.53;
      oval(ux, uy, 1.01 + 0.46 * v + 0.32 * press, h * 0.77, "#0b0b0b");
      oval(ux - 0.28, uy - h * 0.42, 0.43, 0.49, SOCK);
    } else curve(ex - 2.05, 0.32, ex, nap ? 1.96 : -1.5, ex + 2.05, 0.32, "#f1ca6b", 0.96);
    for (let j = 0; j < 3; j++) {
      const a = s * (5.06 - 0.15 * j),
        c = 3.1 + j * 0.98;
      line(a, c, a + s * 3.75, c + 0.4 * j - 0.17, WHISKER, 0.45);
      line(a + s * 3.51, c + 0.4 * j - 0.17, a + s * 5.84, c + 0.7 * j - 0.22, dark ? "#c8bca6" : FUR, 0.41);
    }
  }
  g.restore();
  g.restore();
}

// The body is solid ink + champagne gold; pearl highlights are on the INSIDE only.
function ornament(b, m, d, fill = GOLD) {
  const { ink } = b;
  if (m.dark) ink(d, null, "#c6ab74", 2.32);
  ink(d, fill, INK, 1.45);
}
function pointer(b, m) {
  const { ink, moon, star, oval } = b;
  ornament(b, m, "M0 0 L22.1 10.4 L13.62 12.56 L22.92 24.96 L18.28 28.44 L8.98 16.04 L4.55 23.19Z");
  ink("M1.72 2.2 L19.44 10.04 L11.81 11.98 L20.93 24.08 L18.73 25.73 L9.02 13.09 L5.25 19.21Z", INK);
  ink("M.96 1.32 L17.15 9.26 L8.01 7.56Z", PEARL);
  const pulse = m.nativePhase !== undefined ? 1 + 0.08 * m.sN : 1;
  moon(7.54, 10.66, 3.02 * pulse, m.press ? SOCK : GOLD, -0.32);
  star(10.45, 9.12, 1.5 * (m.nativePhase !== undefined ? 1 + 0.28 * m.cN : 1), PEARL);
  oval(20.47, 26.01, 2.68, 2.68, INK);
  oval(20.47, 26.01, 2.06, 2.06, GOLD);
  star(20.47, 26.01, 1.93, SOCK);
}
function axis(b, m, angle, short = false) {
  const { g, line, ink, star } = b;
  g.save();
  g.rotate(angle);
  const d = short ? 13 : 15;
  line(3.1 - d, 0, d - 3.1, 0, INK, 5.3);
  line(3.1 - d, 0, d - 3.1, 0, GOLD, 3.42);
  line(3.4 - d, -0.9, d - 3.4, -0.9, PEARL, 0.72);
  for (const s of [1, -1]) {
    g.save();
    g.translate(d * s, 0);
    g.scale(s, 1);
    ornament(b, m, "M1.8 0 L-5.86 -5.3 L-4.23 0 L-5.86 5.3Z");
    ink("M.36 0 L-4.48 -3.18 L-3.39 0Z", PEARL);
    ink("M.15 .43 L-4.58 3.23 L-3.47 .43Z", ORANGE);
    g.restore();
  }
  g.restore();
}
function hub(b, m, x = 0, y = 0, r = 4.05) {
  const { oval, star } = b;
  oval(x, y, r, r, INK);
  oval(x, y, r * 0.8, r * 0.8, EYE);
  oval(x, y, r * 0.66, r * 0.66, INK);
  star(x, y, r * 0.64, m.press ? SOCK : GOLD);
}
function flicker(b, m, x, y, r = 2.8) {
  const { star, oval, g } = b;
  const k = m.nativePhase !== undefined ? 1 + m.cN * 0.45 : m.still ? 1 : 1 + turn(m.time, 1350) * 0.22 + m.press * 0.22;
  star(x, y, r * k, m.dark ? "#ffe485" : "#d48719");
  oval(x - r * 0.8, y + r * 0.76, 0.52, 0.52, m.dark ? PEARL : ORANGE);
}
function paint(b, m, state) {
  const { g, ink, line, star, oval, moon, curve, arc } = b;
  const { time: t, dx, dy, v, press: p, hit: h, still, dark, read } = m;
  const wave = m.nativePhase !== undefined ? m.sN : still ? 0 : turn(t, 1510),
    beat = m.nativePhase !== undefined ? m.cN : still ? 0 : turn(t + 310, 1980);
  const cat = (x, y, s, pose = {}) => {
    if (m.nativePhase === undefined) return kitten(b, m, x, y, s, pose);
    const far = state === "busy" || Math.hypot(x, y) > 12;
    if (!far) return kitten(b, m, x, y, s, pose);
    const next = {
      ...pose,
      nap: false,
      tilt: (pose.tilt || 0) + m.cN * 0.12,
      ears: (pose.ears || 0) + m.cN * 0.75,
    };
    if (m.blinkN) next.blink = true;
    if (pose.paw) next.paw = [pose.paw[0] + m.dxN, pose.paw[1] + m.dyN + 1.6 * m.cN];
    if (pose.other) next.other = [pose.other[0] + m.dxN, pose.other[1] + m.dyN];
    return kitten(b, m, x + m.dxN, y + m.dyN, s, next);
  };
  const glint = dark ? "#ffde88" : "#b1700a";
  switch (state) {
    case "normal": {
      // A brass star on the shaft is the toy. The cat bats it; the point stays still.
      if (!m.companionOnly) pointer(b, m);
      cat(30.9 + v * 0.7, 15.6 - 1.92 * v, 0.99, {
        tilt: -0.15 - 0.12 * p + 0.08 * beat,
        run: v * 1.7,
        lookY: 0.44 + 0.43 * p,
        paw: [22.75 - 0.93 * p + 0.74 * h, 24.43 + 1.78 * p - 1.2 * h + 0.53 * wave],
      });
      if (p + h > 0.02) {
        star(19.93, 25.4, 1.82 + 2 * h, PEARL);
      }
      flicker(b, m, 39.84, 2.57, 2.36);
      break;
    }
    case "help": {
      pointer(b, m);
      // The hook is an extension of the toy's chain; a tiny bell punctuates the '?'.
      curve(21.1, 26.8, 30, 38, 34, 22, INK, 1.78);
      curve(21.1, 26.8, 30, 38, 34, 22, GOLD, 0.87);
      cat(32.5, 15.87, 0.92, {
        tilt: 0.26 + 0.11 * beat - 0.25 * p,
        lookX: 0.7,
        lookY: -0.92,
        paw: [24.2, 29.72 - 1.3 * p],
        ears: 0.95,
      });
      g.save();
      g.translate(43, 3.12 - 1.8 * h);
      g.rotate(0.14 * wave - 0.14 * p);
      const q = "M-4 -1 C-4.4 -6.6 5 -6.9 4 -1.56 C3.7 .6 .04 .92 .04 3.32";
      ink(q, null, INK, 4.05);
      ink(q, null, GOLD, 2.23);
      oval(0, 7.3, 2.07, 2.07, INK);
      oval(0, 7.3, 1.2, 1.2, GOLD);
      g.restore();
      break;
    }
    case "working": {
      pointer(b, m);
      const a = still ? -0.62 : (t * TAU) / 1370;
      cat(30.7, 10.88, 0.83, {
        lookX: Math.cos(a),
        lookY: 0.77,
        tilt: -0.08 + 0.1 * wave,
        paw: [25.63 + 1.3 * Math.cos(a), 21.88 + 1.36 * Math.sin(a)],
        other: [39.32, 20.88 + 0.8 * wave],
      });
      arc(33, 26.5, 6.11, 0, TAU, INK, 4.2);
      arc(33, 26.5, 6.11, 0, TAU, GRAY, 2.48);
      arc(33, 26.5, 6.11, a - 4, a, GOLD, 2.6);
      star(33 + Math.cos(a) * 6.11, 26.5 + Math.sin(a) * 6.11, 3.74, PEARL);
      oval(33, 26.5, 4.26, 4.26, INK);
      moon(33, 26.5, 3.4, GOLD);
      break;
    }
    case "busy": {
      const a = still ? -0.6 : (t * TAU) / 1900;
      arc(0, 0, 15.1, 0, TAU, INK, 5.35);
      arc(0, 0, 15.1, 0, TAU, GRAY, 2.57);
      arc(0, 0, 15.1, a - 4.6, a, GOLD, 3.02);
      oval(15.1 * Math.cos(a), 15.1 * Math.sin(a), 2.52, 2.52, INK);
      star(15.1 * Math.cos(a), 15.1 * Math.sin(a), 3.68, PEARL);
      cat(-1.6, -1.77, 0.83, {
        low: 2.1,
        nap: p + h < 0.3,
        tilt: -0.24 + wave * 0.12,
        lookX: 0.2,
        paw: [-5.56, 6.76],
        other: [0.36, 7.12],
      });
      moon(9.7 + (m.nativePhase !== undefined ? 2.6 * m.cN : beat), -7.21 + (m.nativePhase !== undefined ? 1.1 * m.sN : 0), 3.52 + (m.nativePhase !== undefined ? 0.45 * m.sN : 0), GOLD, -0.4);
      break;
    }
    case "precision": {
      // Clear sight around the actual point; character crouches outside the reticle.
      for (let i = 0; i < 4; i++) {
        g.save();
        g.rotate(i * Math.PI * 0.5);
        ornament(b, m, "M3 0 L9.6 -1.61 L13.78 0 L9.6 1.61Z");
        arc(0, 0, 8 + p, 0.36, 1.21, INK, 2.46);
        arc(0, 0, 8 + p, 0.36, 1.21, GOLD, 0.99);
        g.restore();
      }
      oval(0, 0, 1.3, 1.3, INK);
      oval(0, 0, 0.74, 0.74, GOLD);
      cat(21.76, 6.56, 0.77, {
        tilt: -0.24,
        low: 1.6,
        lookX: -1,
        lookY: -0.85,
        paw: [7.02, 7.39 - 0.72 * p + 0.28 * wave],
      });
      break;
    }
    case "text": {
      // No hover bob, spark shower or idle paw taps. Only a real drag wakes the reader.
      const side = m.side;
      g.save();
      g.scale(side, 1);
      line(3.22, 9.12, 12.08, 9.12, INK, 2.53);
      line(3.22, 9.12, 12.08, 9.12, GOLD, 1.1);
      const s = 0.52 + 0.068 * read;
      kitten(
        b,
        { ...m, dx: 0, dy: 0, v: 0, press: 0, hit: 0, still: m.nativePhase === undefined },
        10.86 + read * 0.74 + (m.dxN || 0),
        0.95 - read * 0.65 + (m.dyN || 0),
        s,
        {
          tilt: -0.13 - 0.18 * read + 0.04 * (m.cN || m.idle),
          lookX: -0.92,
          lookY: 0.47 - 0.97 * read,
          blink: !!m.blinkN,
          paw: read > 0.005 ? [8.62 - 4.42 * read, 8.76 - 2.81 * read] : undefined,
        },
      );
      g.restore();
      // Mirrored, shallow crescent terminals on a straight selection stem.
      line(0, -7.26, 0, 7.26, INK, 3.1);
      line(0, -7.26, 0, 7.26, GOLD, 1.42);
      for (const s of [1, -1]) {
        g.save();
        g.scale(1, s);
        ornament(b, m, "M-4.08 -9.92 Q-.1 -8.26 4.05 -9.92 L3.58 -7.53 Q0 -6.01 -3.63 -7.53Z");
        g.restore();
      }
      if (read > 0) {
        g.save();
        g.globalAlpha *= read;
        star(side * 3.23, -6 * read + 4 * wave, 1.86, glint);
        g.restore();
      }
      break;
    }
    case "handwriting": {
      // Lacquered nib with a crescent vent and a feather-shaped cap.
      ornament(b, m, "M0 0 L3.08 11.89 L9.66 13.81 L14.44 8.64 L11.44 2.56Z");
      ink("M0 0 L6.9 6.17", null, INK, 1.18);
      oval(6.55, 6.13, 1.38, 1.38, INK);
      ornament(b, m, "M8.02 14.37 L14.78 7.61 Q25.67 15.31 25.74 26.13 Q15.11 25.23 8.02 14.37Z", INK);
      ink("M9.34 15.02 L15.67 8.62 M11.53 17.16 L17.88 10.85", null, GOLD, 1.5);
      moon(19, 18.68, 3.22, GOLD, -0.88);
      cat(32.05, 15.94, 0.92, {
        tilt: -0.23 + 0.13 * p,
        lookY: 0.75,
        paw: [23.9, 22.96 + 1 * p - 1.24 * h],
        other: [27, 29.72 - 0.62 * wave],
      });
      if (p + h > 0.1) {
        oval(5.32 + p, 16.56, 1.55, 1.08, glint);
      }
      break;
    }
    case "unavailable": {
      const red = "#f58a63";
      arc(0, 0, 13.14, 0, TAU, INK, 5.2);
      arc(0, 0, 13.14, 0, TAU, red, 3.12);
      cat(1.76, -4.12 + 1.06 * p, 0.75, {
        tilt: 0.12 + 0.19 * p,
        lookX: -0.6,
        lookY: 0.18,
        ears: -2,
        blink: p > 0.56,
        paw: [-5.91, 3.81 + 1.25 * p],
      });
      line(-9.34, -9.34, 9.34, 9.34, INK, 5.08);
      line(-9.34, -9.34, 9.34, 9.34, red, 3.09);
      break;
    }
    case "vertical": {
      axis(b, m, Math.PI / 2);
      hub(b, m);
      cat(10.78, -4.57 - 2.23 * dy, 0.79, {
        tilt: -0.19,
        stretch: dy,
        lookY: dy - 0.5,
        paw: [2, -5.12 + 2.74 * dy - p],
        other: [6.76, 7.36 + dy],
      });
      break;
    }
    case "horizontal": {
      cat(1.38 + 2 * dx, -9.44, 0.83, { tilt: -0.1 + 0.12 * dx, lookX: dx, lookY: 0.74, low: 2.97 });
      axis(b, m, 0);
      hub(b, m);
      break;
    }
    case "diagonal1":
    case "diagonal2": {
      const sign = state === "diagonal1" ? 1 : -1;
      axis(b, m, (sign * Math.PI) / 4);
      hub(b, m);
      // Stay on the open side of the slash; mirror the pose, not the pupil response.
      cat(sign * 13.8, -6.32, 0.78, {
        flip: sign < 0,
        tilt: -0.43 + 0.08 * wave,
        lookY: 0.78,
        paw: [sign * (5.63 + 0.65 * beat), 4.68 + 0.7 * p],
        other: [sign * 12.25, 6.39 - 0.7 * h],
      });
      break;
    }
    case "move": {
      axis(b, m, 0, true);
      axis(b, m, Math.PI / 2, true);
      hub(b, m, 0, 0, 4.6);
      cat(16.3, -11.74, 0.73, {
        tilt: -0.21 + 0.18 * dx,
        run: v * 1.5,
        lookY: 0.75,
        lookX: -0.83,
        paw: [4.12, -6.36 + 1.05 * p],
        other: [12.05, -3.18 - 0.73 * p],
      });
      break;
    }
    case "alternate": {
      ornament(b, m, "M0 0 L10.36 12.24 L3.42 10.3 L3.42 27.9 L-3.42 27.9 L-3.42 10.3 L-10.36 12.24Z");
      ink("M0 2.5 L6.67 10.18 L1.57 8.14 L1.57 26.2 L-1.57 26.2 L-1.57 8.14 L-6.67 10.18Z", INK);
      star(0, 7.22, 2.45, PEARL);
      hub(b, m, 0, 26.4, 3.86);
      cat(14.52, 17.38, 0.85, {
        tilt: -0.29,
        lookY: -0.94,
        ears: 1,
        stretch: p,
        paw: [4.24, 19.32 - 1.5 * p - 1.5 * beat],
        other: [9.04, 30.12],
      });
      break;
    }
    case "link": {
      // One high toe reads as a hand; three folded toes, one dark pad.
      ornament(
        b,
        m,
        "M-2.74 15.38 L-2.74 3 Q-2.75 0 0 0 Q2.82 0 2.82 3 L2.82 11.69 C3.13 8.36 8.08 9 8.08 12.47 C8.39 9.92 13.11 10.63 13.11 13.88 C14.12 11.48 18.1 12.47 18.14 15.66 Q18.52 23.12 14.12 27.34 L2.12 27.38 L-8.24 17.68 C-10.9 14.76 -8.42 11.63 -5.94 13.06Z",
      );
      ink("M2.82 11.01 L2.82 14 M8.08 11.94 L8.08 14.33 M13.11 13.11 L13.11 15.42", null, INK, 1.02);
      moon(6.27, 20.04, 4.24, INK, -0.31);
      star(8.89, 18.14, 2.26, INK);
      ink("M2.17 27.54 L14.17 27.5 L13.61 30.6 L3.18 30.6Z", INK, INK, 1);
      line(4.22, 29, 12.23, 29, EYE, 1.18);
      cat(26.6, 13.49, 0.92, {
        tilt: -0.11 + 0.11 * wave - 0.1 * p,
        lookY: -0.45,
        paw: [17.83 - 0.33 * p, 20.75 + 1.47 * p - 1.3 * h],
      });
      break;
    }
    case "pin": {
      // The point of the map pin, not the centre of the ornament, is the anchor.
      ornament(
        b,
        m,
        "M0 0 C-1.86 -4.6 -11.48 -12.27 -11.48 -19.12 A11.48 11.48 0 0 1 11.48 -19.12 C11.48 -12.27 1.86 -4.6 0 0Z",
      );
      oval(0, -19.14, 8.64, 8.64, INK);
      moon(-0.24, -19.14, 6.64, GOLD, -0.46);
      star(3.27, -21.18, 3.36, PEARL);
      cat(18.14, -14.86, 0.82, {
        tilt: -0.22,
        lookY: 0.44,
        low: 0.85,
        paw: [7.42, -10.94 + 0.86 * p],
        other: [13.44, -2.51],
      });
      if (h + p > 0.02) arc(0, 0, 3.26 + 3 * h, 0.36, 2.79, glint, 1.23);
      break;
    }
    case "person": {
      pointer(b, m);
      const x = 30.45,
        y = 25.75;
      cat(30.5, 10.44, 0.82, { lookX: 0, lookY: 0.7, tilt: 0.11 * beat });
      oval(x, y, 9.31, 9.31, INK);
      oval(x, y, 8.08, 8.08, GOLD);
      oval(x, y, 6.84, 6.84, INK);
      oval(x, y - 2.53, 2.63, 2.63, PEARL);
      ink("M25.65 29.02 C26.58 24.99 34.32 24.99 35.27 29.02 Q30.42 33.65 25.65 29.02Z", PEARL);
      flicker(b, m, 40.74, 20.11 - 2.48 * h, 2.73);
      break;
    }
  }
}
// Short three-strand trace, detached into star dust on deceleration.
// Samples are in stage coordinates, not relative pixels, so 3x previews do not
// multiply travel distance. No permanent move queue, no resampling in quiet frames.
function trail(b, s, x, y, t, scale, dark) {
  if (s.length < 2) return;
  const { g, line, star } = b;
  g.save();
  const a = g.globalAlpha;
  const cols = dark ? ["#ffd36f", "#a1ccfe", "#ffe3a9"] : ["#b7750b", "#55729e", "#d39c41"];
  for (let i = 1; i < s.length; i++) {
    const l = s[i - 1],
      r = s[i];
    const age = (t - r.t) / 260,
      dt = r.t - l.t;
    if (dt > 74 || age < 0 || age >= 1 || r.energy < 0.02) continue;
    const k = Math.pow(1 - age, 1.6) * r.energy;
    const tx = r.x - l.x,
      ty = r.y - l.y,
      dd = Math.hypot(tx, ty);
    if (dd < 0.15 || dd > 135) continue;
    const nx = -ty / dd,
      ny = tx / dd;
    for (let q = 0; q < 3; q++) {
      const spread = q === 0 ? 0 : q === 1 ? -1 : 1;
      const d = spread * scale * (1 + age * (10 + 3 * Math.sin(r.t * 0.035)));
      const e = spread * scale * (1 + (age + dt / 260) * (10 + 3 * Math.sin(l.t * 0.035)));
      g.globalAlpha = a * k * (q ? 0.45 : 0.82);
      line(
        l.x + e * nx,
        l.y + e * ny,
        r.x + d * nx,
        r.y + d * ny,
        cols[q],
        Math.max(0.24, scale * (q ? 0.96 : 2.04) * (1 - age)),
      );
    }
    if (Math.floor(r.t / 19) % 3 === 0) {
      g.globalAlpha = a * k * 0.92;
      star(r.x + nx * scale * age * 15, r.y + ny * scale * age * 15, scale * (1.96 + age * 1.4), cols[2]);
    }
  }
  g.restore();
}
function burst(b, m, t, at, anchor) {
  const u = (t - at) / 254;
  if (u < 0 || u >= 1) return;
  const { g, star, arc } = b;
  g.save();
  g.translate(anchor[0], anchor[1]);
  g.globalAlpha *= 0.9 * (1 - smooth(u));
  const r = 2.56 + 10 * (1 - (1 - u) * (1 - u));
  for (let i = 0; i < 5; i++) {
    const a = (TAU * i) / 5 - 0.63 + 0.27 * u;
    star(
      Math.cos(a) * r,
      Math.sin(a) * r,
      (1 - u) * 1.51 + 1,
      i % 2 ? (m.dark ? BLUE : "#765b9d") : m.dark ? PEARL : ORANGE,
    );
  }
  arc(0, 0, r * 0.83, Math.PI, Math.PI * 1.68, m.dark ? PEARL : ORANGE, 0.9);
  g.restore();
}

export function createXiaohei(theme = "xiaohei") {
  let state, prev, history, down, start, release, lastHit, reading, readAt, readEnd, side, vx, vy;
  function reset(next = "normal") {
    state = states.includes(next) ? next : "normal";
    prev = null;
    history = [];
    down = null;
    start = release = lastHit = readAt = readEnd = -1e8;
    reading = false;
    side = 1;
    vx = vy = 0;
  }
  reset();
  function input(e) {
    if (!e || e.type === "pointerleave" || e.type === "pointercancel") {
      reset();
      return;
    }
    if (e.type === "statechange" || (e.state && e.state !== state)) reset(e.state);
    const x = e.x,
      y = e.y,
      t = Number(e.timeMs);
    if (![x, y, t].every(Number.isFinite)) return;
    if (prev && t < prev.t) reset(state);
    if (e.type === "pointerdown" && (e.button == null || e.button === 0)) {
      down = { x, y, t };
      start = t;
      reading = false;
      readEnd = -1e8;
      side = 1;
      if (t - lastHit > 210 && state !== "text") lastHit = t;
    }
    if (e.type === "pointerup" || (down && e.type === "pointermove" && e.buttons === 0)) {
      if (down) {
        release = t;
        if (reading) readEnd = t;
      }
      down = null;
      reading = false;
    }
    if (e.type === "pointermove" && prev) {
      const dt = t - prev.t,
        xx = x - prev.x,
        yy = y - prev.y;
      if (state === "text" && down && !reading && Math.hypot(x - down.x, y - down.y) >= 3.25) {
        reading = true;
        readAt = t;
        side = x < down.x ? -1 : 1;
      }
      if (dt > 0 && dt < 120 && Math.hypot(xx, yy) < 180) {
        const mix = 1 - Math.exp(-dt / 30);
        vx += mix * (xx / dt - vx);
        vy += mix * (yy / dt - vy);
      } else if (dt >= 120 || Math.hypot(xx, yy) >= 180) {
        vx = vy = 0;
        history = [];
      }
    }
    if (state !== "text" && state !== "precision" && e.type === "pointermove") {
      const last = history[history.length - 1];
      if (!last || (t - last.t >= 7 && Math.hypot(x - last.x, y - last.y) > 0.85)) {
        history.push({ x, y, t, energy: smooth((Math.hypot(vx, vy) - 0.12) / 0.83) });
        if (history.length > 34) history.shift();
      }
    }
    prev = { x, y, t };
  }
  let cached;
  function draw(ctx, x, y, timeMs, options = {}) {
    const scale = clip(Number(options.scale) || 1, 0.1, 12),
      dark = options.dark !== false;
    const reduce = !!options.reduceMotion,
      txt = state === "text",
      t = Number(timeMs) || 0;
    const age = prev ? Math.max(0, t - prev.t) : 1000;
    const fade = reduce || txt ? 0 : Math.exp(-age / 74);
    const mag = Math.hypot(vx, vy),
      v = smooth((mag - 0.048) / 1.46) * fade;
    const dir = fade / Math.max(0.84, mag);
    const press = txt
      ? 0
      : down
        ? reduce
          ? 1
          : smooth((t - start) / 67)
        : reduce
          ? 0
          : smooth((release - start) / 67) * (1 - smooth((t - release) / 74));
    const hit =
      reduce || txt || release < start || start !== lastHit || state === "unavailable" || state === "busy"
        ? 0
        : Math.sin(Math.PI * clip((t - release) / 203));
    const read = txt
      ? reading
        ? reduce
          ? 1
          : smooth((t - readAt) / 102)
        : reduce
          ? 0
          : smooth((readEnd - readAt) / 102) * (1 - smooth((t - readEnd) / 201))
      : 0;
    if (!reading && read <= 0) side = 1;
    const loop = options.nativePhase === undefined || reduce ? null : nativeLoop(options.nativePhase, scale, state === "normal" ? 2.25 : state === "text" ? 1.1 : state === "working" ? 2.75 : state === "busy" ? 2.15 : 1.7);
    const m = {
      companionOnly: options.companionOnly,
      idle: Math.sin((options.nativePhase ?? 0) * TAU),
      nativePhase: loop ? ((options.nativePhase % 1) + 1) % 1 : undefined,
      blinkN: !!loop?.blink,
      dxN: loop ? loop.x : 0,
      dyN: loop ? loop.y : 0,
      sN: loop ? loop.s : 0,
      cN: loop ? loop.c : 0,
      time: reduce ? 0 : t,
      dx: vx * dir,
      dy: vy * dir,
      v,
      press,
      hit,
      dark,
      still: reduce,
      read,
      side,
    };
    if (!cached || cached.g !== ctx) cached = brush(ctx);
    ctx.save();
    try {
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      if (options.trail !== false && !reduce && !txt && history.length > 1 && t - history[history.length - 1].t < 260)
        trail(cached, history, x, y, t, scale, dark);
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      paint(cached, m, state);
      if (
        !reduce &&
        !txt &&
        state !== "precision" &&
        state !== "unavailable" &&
        state !== "busy" &&
        !options.companionOnly && t - lastHit < 254
      ) {
        const anchor = {
          normal: [20, 26],
          help: [42, 6],
          working: [33, 26],
          link: [0, 2],
          handwriting: [1, 1],
          alternate: [0, 8],
          person: [30, 25],
        }[state] || [0, 0];
        burst(cached, m, t, lastHit, anchor);
      }
    } finally {
      ctx.restore();
    }
  }
  return { input, draw, reset: () => reset() };
}
