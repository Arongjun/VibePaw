// SPDX-License-Identifier: GPL-3.0-only
// VibePaw · input-driven cursor preview. Does not listen outside the provided canvas.
import { paintWinterStrike } from "./winter-strike.js";
import { nativeLoop } from "./cursor-kit.js";
import { drawNaiwa } from "./naiwa-renderer.js";
import { drawHelloKitty } from "./hellokitty-renderer.js";

export const states = Object.freeze([
  "normal",
  "link",
  "text",
  "working",
  "busy",
  "precision",
  "handwriting",
  "unavailable",
  "help",
  "vertical",
  "horizontal",
  "diagonal1",
  "diagonal2",
  "move",
  "alternate",
  "pin",
  "person",
]);
export const themes = Object.freeze(["naiwa", "hellokitty"]);
const saturate = (x) => Math.min(1, Math.max(0, x));
const smooth = (lo, hi, x) => {
  const u = saturate((x - lo) / (hi - lo));
  return u * u * (3 - 2 * u);
};
const elapsed = (now, start) => (Number.isFinite(start) ? Math.max(0, now - start) : Infinity);
const defaults = () => ({
  state: "normal",
  last: -Infinity,
  entered: 0,
  down: -Infinity,
  dragAt: -Infinity,
  lastDown: -Infinity,
  impact: -Infinity,
  point: -Infinity,
  settled: -Infinity,
  leftDrag: false,
  x: 0,
  y: 0,
  startX: 0,
  startY: 0,
  vx: 0,
  vy: 0,
  dragging: false,
  pressed: false,
  id: 0,
  impactCount: 0,
  heldFor: 0,
  fromDrag: false,
  anchorX: 0,
  anchorY: 0,
});
const trailWindowMs = 405;
/**
 * input: {type, state, x, y, timeMs, buttons?, pointerId?} in local CSS pixels.
 * draw: ctx already DPR-corrected. The requested point never receives inertia.
 * The state machine owns no timer: untouched themes, canceled drags and hidden
 * canvases need no work. Idle snapshots are deterministic and repeatable.
 */
export function createDuo(theme) {
  const i = themes.indexOf(theme) + 1;
  if (!i) throw new RangeError("Unknown VibePaw theme: " + theme);
  let p = defaults();
  const paint = makePaint(i),
    trail = [];
  function reset() {
    p = defaults();
    trail.length = 0;
  }
  function input(event) {
    const type = event.type;
    const t = Number.isFinite(event.timeMs) ? event.timeMs : (event.timeStamp ?? performance.now());
    const x = Number.isFinite(event.x) ? event.x : p.x,
      y = Number.isFinite(event.y) ? event.y : p.y;
    const state = event.state ?? p.state;
    if (!states.includes(state)) return;
    if (type === "statechange" || state !== p.state || t < p.last) {
      reset();
      Object.assign(p, { state, entered: t, x, y, last: t });
      if (type === "statechange") return;
    }
    if (p.pressed && event.pointerId !== undefined && event.pointerId !== p.id) return;
    if (["pointerleave", "pointercancel", "lostpointercapture", "blur"].includes(type)) {
      reset();
      p.state = state;
      p.entered = t;
      return;
    }
    if (type === "pointerdown" && (event.button > 0 || p.pressed)) return;
    if (type === "pointermove") {
      const dt = t - p.last,
        dx = x - p.x,
        dy = y - p.y,
        distance = Math.hypot(dx, dy);
      if (dt > 0 && dt < 135 && distance < 330) {
        const alpha = 1 - Math.exp(-dt / 24);
        const q = Math.min(3600 / Math.max(1, distance), 1000 / Math.max(dt, 1));
        p.vx += (dx * q - p.vx) * alpha;
        p.vy += (dy * q - p.vy) * alpha;
        if (distance > 0.16 && (state === "normal" || (state === "handwriting" && p.pressed))) {
          const speed = Math.hypot(p.vx, p.vy);
          if (!trail.length) trail.push({ x: p.x, y: p.y, t: p.last, speed });
          const point = { x, y, t, speed };
          if (trail.length > 1 && t - trail[trail.length - 2].t < 8) trail[trail.length - 1] = point;
          else trail.push(point);
          while (trail.length > 70 || (trail.length && t - trail[0].t > trailWindowMs)) trail.shift();
        }
      } else if (dt > 134 || distance >= 330) {
        p.vx = p.vy = 0;
        trail.length = 0;
      }
      if (p.pressed && !p.dragging && Math.hypot(x - p.startX, y - p.startY) >= 3) {
        p.dragging = true;
        p.dragAt = t;
      }
    } else if (type === "pointerdown") {
      p.pressed = true;
      p.fromDrag = false;
      p.id = event.pointerId ?? 0;
      p.leftDrag = false;
      p.dragging = false;
      p.down = t;
      p.startX = x;
      p.startY = y;
      p.dragAt = -Infinity;
      p.point = t;
      p.settled = -Infinity;
      if (t - p.lastDown >= 285 && state !== "busy" && state !== "text") {
        p.impact = t;
        p.impactCount++;
        p.anchorX = x;
        p.anchorY = y;
      }
      if (state === "handwriting") trail.length = 0;
      p.lastDown = t;
    }
    if (p.dragging && Math.abs(x - p.startX) > 2) p.leftDrag = x < p.startX;
    if ((type === "pointerup" || (type === "pointermove" && event.buttons === 0)) && p.pressed) {
      p.fromDrag = p.dragging;
      p.heldFor = elapsed(t, p.dragAt);
      p.dragging = false;
      p.pressed = false;
      p.settled = t;
    }
    if (!Number.isFinite(p.last)) p.entered = t;
    if (type !== "pointermove") {
      const d = Math.exp(-elapsed(t, p.last) / 50);
      p.vx *= d;
      p.vy *= d;
    }
    p.x = x;
    p.y = y;
    p.last = t;
  }
  function snapshot(t = performance.now()) {
    const settle = elapsed(t, p.settled),
      lag = Math.exp(-elapsed(t, p.last) / 56);
    const vx = p.vx * lag,
      vy = p.vy * lag;
    const pull = p.dragging
      ? smooth(0, 75, elapsed(t, p.dragAt))
      : p.fromDrag
        ? smooth(0, 75, p.heldFor) * (1 - smooth(0, 170, settle))
        : 0;
    return {
      state: p.state,
      timeMs: t,
      x: p.x,
      y: p.y,
      pressed: p.pressed,
      dragging: p.dragging,
      speed: Math.hypot(vx, vy),
      vx,
      vy,
      clickAgeMs: elapsed(t, p.impact),
      pressAgeMs: elapsed(t, p.down),
      releaseAgeMs: settle,
      dragAgeMs: elapsed(t, p.dragAt),
      stateAgeMs: elapsed(t, p.entered),
      pointAgeMs: elapsed(t, p.point),
      impactCount: p.impactCount,
      anchorX: p.anchorX,
      anchorY: p.anchorY,
      dragX: p.x - p.startX,
      dragY: p.y - p.startY,
      leftDrag: p.leftDrag,
      fromDrag: p.fromDrag,
      pull,
    };
  }
  function draw(ctx, x, y, timeMs = performance.now(), options = {}) {
    const a = snapshot(timeMs);
    paint(ctx, x, y, a, options, trail);
    return a;
  }
  return Object.freeze({ input, draw, snapshot, reset });
}

// Local preview only. Absolute times start at a recognised short release. No
// click state or decorative layer is baked into an installed cursor resource.
export function winterPose(theme, ageMs) {
  const santa = theme === "naiwa";
  const t = Number.isFinite(ageMs) && ageMs >= 0 ? ageMs : Infinity;
  const beat = (start, crest, until, end) => smooth(start, crest, t) * (1 - smooth(until, end, t));
  const load = beat(0, 87, 108, 198);
  const lift = santa ? beat(112, 215, 224, 335) : beat(104, 203, 225, 350);
  const land = santa ? beat(271, 341, 345, 459) : beat(278, 358, 364, 468);
  const press = beat(0, 59, 112, 192);
  const sweep = beat(116, 215, 246, 374);
  const turn = beat(42, 138, 159, 302);
  return {
    load, lift, land, press, sweep, turn,
    strike: 1 - smooth(42, 113, t), travel: smooth(0, 110, t),
    warmth: 1 - smooth(112, 213, t),
    dx: santa ? -8.2 * load + 9.6 * lift - 2.7 * land : -6.2 * load + 9.4 * lift - 2.2 * land,
    dy: santa ? 6.5 * load - 14.6 * lift + 3.3 * land : 3.2 * load - 11.2 * lift + 2.7 * land,
    roll: santa ? -.315 * load + .245 * lift - .083 * land : -.24 * load + .287 * lift - .092 * land,
  };
}

function makePaint(i) {
  let g, motion;

  const box = (x, y, w, h, r, c, b) => {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fillStyle = c;
    g.fill();
    if (b) {
      g.strokeStyle = b;
      g.lineWidth = 1;
      g.stroke();
    }
  };
  const grad = (x0, y0, x1, y1, stops) => {
    const d = g.createLinearGradient(x0, y0, x1, y1);
    stops.forEach(([x, c]) => d.addColorStop(x, c));
    return d;
  };
  function fill(path, col, ink = "#462928", width = 1.6, halo = false) {
    const p = new Path2D(path); // Keep the original tint outline, no external pale rim.
    if (col) {
      g.fillStyle = col;
      g.fill(p);
    }
    if (ink) {
      g.strokeStyle = ink;
      g.lineWidth = width;
      g.stroke(p);
    }
  }
  function line(p, col, n) {
    fill(p, null, col, n);
  }
  function dot(x, y, r, col, ink) {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = col;
    g.fill();
    if (ink) {
      g.lineWidth = 0.6;
      g.strokeStyle = ink;
      g.stroke();
    }
  }
  let glow = 0,
    flick = 0;
  function lit(alpha, fn) {
    if (alpha > 0.005) {
      g.save();
      g.globalAlpha = alpha;
      fn();
      g.restore();
    }
  }
  // A short metal ferrule is at the cursor's fixed origin. The crook sits behind it.
    const caneOutline =
      "M0 0 Q-6 0 -6 5 L-6 48 C-6 62 2 72 13 72 C24 72 31 64 31 53 C31 46 27 43 23 43 C20 43 18 45 18 48 L18 54 Q18 60 13 60 C8 60 6 55 6 48 L6 5 Q6 0 0 0 Z";
  function cane() {
    const outer = caneOutline;
    fill(
      outer,
      grad(-8, 4, 27, 68, [
        [0, "#ffddc1"],
        [0.24, "#dc5261"],
        [0.61, "#ad304e"],
        [0.86, "#cd5169"],
        [1, "#9b3657"],
      ]),
      "#69353d",
      1.6,
      true,
    );
    g.save();
    g.clip(new Path2D(outer));
    const stripes = [
      "M-10 9 L10 17 L10 21 L-10 13 Z",
      "M-10 21 L10 29 L10 33 L-10 25 Z",
      "M-10 33 L10 41 L10 45 L-10 37 Z",
    ];
    for (const p of stripes)
      fill(
        p,
        grad(-6, 16, 29, 68, [
          [0, "#fff7e5"],
          [0.65, "#f7e1d6"],
          [1, "#e6baae"],
        ]),
        null,
      );
    for (const deg of [171, 132, 92, 52, 12]) {
      const a = ((deg - 8) * Math.PI) / 180,
        b = ((deg + 8) * Math.PI) / 180,
        ax = 13 + Math.cos(a) * 26,
        ay = 53 + Math.sin(a) * 26,
        bx = 13 + Math.cos(b) * 26,
        by = 53 + Math.sin(b) * 26;
      fill(
        "M13 53 L" + ax + " " + ay + " L" + bx + " " + by + " Z",
        grad(-6, 16, 29, 68, [
          [0, "#fff7e5"],
          [0.65, "#f7e1d6"],
          [1, "#e6baae"],
        ]),
        null,
      );
    }
    if (glow > 0 && glow < 1) {
      const a = -0.18 + 3.98 * glow;
      g.save();
      g.globalAlpha = 0.94 * Math.sin(Math.PI * glow) ** 0.74;
      g.beginPath();
      g.arc(12.65, 53.54, 13.1, a - 0.68, a + 0.02);
      g.lineCap = "round";
      g.strokeStyle = "#fff4cf";
      g.lineWidth = 2.35;
      g.stroke();
      g.restore();
    }
    line("M-3.85 10 L-3.85 47 C-3.85 60 .8 66 9 68 M24 46 Q29 47 29 54 Q29 60 26 63", "#ffbdab", 0.81);
    g.restore();
    fill(
      "M0 0 Q-6 0 -6 5 V7 Q0 9 6 7 V5 Q6 0 0 0 Z",
      grad(-5, 2, 5, 7, [
        [0, "#a46d4a"],
        [0.4, "#fff0ae"],
        [0.73, "#f1c784"],
        [1, "#a56647"],
      ]),
      "#794b43",
      0.72,
    );
    line("M-3 3 Q0 1.4 3 3 M-4.6 6 Q0 7.3 4.6 6", "#fff0ba", 0.64);
  }
  const wandOutline =
    "M0 -4.3 Q3.27 -4.3 3.94 .1 L6.1 12.5 L15.75 14.4 Q17.25 14.75 15.7 16.2 L7.95 23 L10.1 31.7 L3.8 29.4 L4.1 65 Q3.8 70 0 71 Q-3.8 70 -4.1 65 L-3.8 29.4 L-10.1 31.7 L-7.95 23 L-15.7 16.2 Q-17.25 14.75 -15.75 14.4 L-6.1 12.5 L-3.94 .1 Q-3.27 -4.3 0 -4.3 Z";
  function wand() {
    const outline = wandOutline;
    fill(
      outline,
      grad(-12, 6, 14, 54, [
        [0, "#f5b8cf"],
        [0.4, "#f8d4df"],
        [0.76, "#d78fb5"],
        [1, "#b26596"],
      ]),
      "#642d53",
      1.6,
      true,
    );
    // The star has one visually dominant leading cusp, not a bright second
    // point in the middle. Its cream inlay spans the true (0,0) hit location
    // and its saturated plum rim stays readable on both light and dark UI.
    fill("M0 10.5 L3.4 16.7 L10.8 17.4 L4.6 22 L6.35 27.15 L0 24.3 L-6.35 27.15 L-4.6 22 L-10.8 17.4 L-3.4 16.7 Z",
      "#ecadbd", "#9c5c77", 0.74);
    line("M-7 18.4 L-3.6 18.6 M1.9 21 L5.5 18.8", "#fbe3e3", 0.76);
    fill("M0 -3.65 Q2.75 -3.65 3.38 -.12 L5.28 10.8 L0 8.85 L-5.28 10.8 L-3.38 -.12 Q-2.75 -3.65 0 -3.65 Z",
      "#54213c", "#54213c", 1.12);
    fill("M0 -1.92 Q1.8 -1.9 2.33 .22 L3.4 6.47 L0 5.55 L-3.4 6.47 L-2.33 .22 Q-1.8 -1.9 0 -1.92 Z",
      "#fff2cf", null);
    g.save();
    g.translate(0, 45);
    g.rotate(0.24 * flick);
    g.translate(0, -45);
    fill(
      "M0 43 Q-17 31 -15 41 Q-14 53 0 47 Q15 53 16 41 Q17 31 0 43 Z",
      grad(-14, 39, 10, 50, [
        [0, "#ffe0ed"],
        [0.52, "#db6797"],
        [1, "#a64376"],
      ]),
      "#702f59",
      0.95,
    );
    dot(0, 45, 3.5, "#ffdbb8", "#a56578");
    g.restore();
    if (glow > 0 && glow < 1)
      lit(0.64 * Math.sin(glow * Math.PI), () => line("M-.95 48.7 V59", "#ffe1e7", 1.75));
    line("M-1.4 51 L-1.4 65", "#ffeff4", 0.8);
  }
  const variants = [null, { draw: cane }, { draw: wand }];
  function mark(v, x, y, k, labeled) {
    g.save();
    g.translate(x, y);
    g.rotate(-Math.PI * 0.185);
    g.scale(k, k);
    g.lineJoin = "round";
    g.lineCap = "round";
    if (labeled) {
      g.setLineDash([2, 2]);
      line("M0 -7 L0 83", "#8bb2a3", 0.55);
      g.setLineDash([]);
    }
    v.draw();
    if (labeled) dot(0, 0, 1.65, "#b2e4ce", "#285a50");
    g.restore();
  }

  const clamp = (x) => Math.min(1, Math.max(0, x));
  const ramp = (a, b, t) => {
    const q = clamp((t - a) / (b - a));
    return q * q * (3 - 2 * q);
  };
  function particle(x, y, r, rot, mode, i) {
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    if (mode === 0) {
      fill(
        "M0 " +
          -r * 1.55 +
          " Q" +
          r * 1.45 +
          " " +
          -r * 0.19 +
          " " +
          r +
          " " +
          r * 0.51 +
          " Q0 " +
          r * 1.57 +
          " " +
          -r +
          " " +
          r * 0.51 +
          " Q" +
          -r * 1.35 +
          " " +
          -r * 0.19 +
          " 0 " +
          -r * 1.55 +
          " Z",
        ["#ffa33e", "#ffbb51", "#ffde76"][i % 3],
        "#95502d",
        0.7,
      );
      line(
        "M" + -r * 0.45 + " " + r * 0.14 + " Q" + -r * 0.24 + " " + -r * 0.59 + " 0 " + -r * 0.72,
        "#fff5aa",
        0.62,
      );
    } else if (mode === 1 && i % 3 !== 1) {
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        g.moveTo(0, 0);
        g.lineTo(0, -r);
        g.moveTo(-r * 0.26, -r * 0.65);
        g.lineTo(0, -r * 0.44);
        g.lineTo(r * 0.26, -r * 0.65);
        g.rotate(Math.PI / 3);
      }
      g.strokeStyle = "#3d6e9c";
      g.lineWidth = 1.62;
      g.stroke();
      g.strokeStyle = "#e6f8ff";
      g.lineWidth = 0.79;
      g.stroke();
    } else {
      fill(
        "M0 " +
          -r * 1.15 +
          " L" +
          r * 0.23 +
          " " +
          -r * 0.27 +
          " L" +
          r +
          " 0 L" +
          r * 0.26 +
          " " +
          r * 0.23 +
          " L0 " +
          r * 1.15 +
          " L" +
          -r * 0.23 +
          " " +
          r * 0.24 +
          " L" +
          -r +
          " 0 L" +
          -r * 0.24 +
          " " +
          -r * 0.27 +
          " Z",
        mode === 1 ? "#e8fbff" : i % 2 ? "#f6cfff" : "#fff0a7",
        mode === 1 ? "#5081ae" : "#9360af",
        0.58,
      );
    }
    g.restore();
  }
  const TAU = Math.PI * 2;
  const color = [
    {
      base: "248,122,39",
      core: "255,222,143",
      halo: "255,142,45",
      title: "#ffcd98",
      bg: "#241b25",
      label: "琥珀橘光",
      icon: "01",
    },
    {
      base: "237,61,86",
      core: "255,222,141",
      halo: "255,74,78",
      title: "#ffd4aa",
      bg: "#211a2a",
      label: "红金雪绫",
      icon: "02",
    },
    {
      base: "205,105,251",
      core: "255,223,252",
      halo: "197,115,255",
      title: "#f2c9fc",
      bg: "#211b32",
      label: "珍珠星弧",
      icon: "03",
    },
  ];
  const rgba = (c, a) => "rgba(" + c + "," + clamp(a) + ")";
  const cols = [
    ["#e57937", "#ffdc8e", "#fff2c9"],
    ["#c34c61", "#ffc888", "#fff0bf"],
    ["#ad72ce", "#f6c9ed", "#fff2fc"],
  ];
  function star(x, y, r, c) {
    g.save();
    g.translate(x, y);
    fill("M0 " + -r + " Q1 -1 " + r + " 0 Q1 1 0 " + r + " Q-1 1 " + -r + " 0 Q-1 -1 0 " + -r + " Z", c, null);
    g.restore();
  }
  function ellipse(x, y, rx, ry, c, edge, w = 0.8) {
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, TAU);
    g.fillStyle = c;
    g.fill();
    if (edge) {
      g.strokeStyle = edge;
      g.lineWidth = w;
      g.stroke();
    }
  }
  function doll(i, x, y, angle, j, u) {
    const v = u * TAU,
      hop = motion.native ? motion.c : Math.sin(v * 2),
      squeeze = -0.035 * Math.cos(v),
      blink = motion.blink;
    angle -= motion.fx * 0.085;
    const L =
      j === 1 || j === 8
        ? "wave"
        : j === 3
          ? "type"
          : j === 5
            ? "lean"
            : j === 6
              ? "spread"
              : j === 7
                ? "spread"
                : j >= 9 && j <= 13
                  ? "lean"
                  : "rest";
    const R =
      j === 16 ? "wave" : j === 4 ? "cheer" : j === 6 ? "spread" : j === 7 ? "spread" : j === 3 ? "type" : "rest";
    const gazeX = j === 13 ? 0.63 : -0.77,
      gazeY = j === 8 || j === 14 ? -0.7 : j === 2 || j === 6 || j === 15 ? 0.65 : -0.1;
    if (i === 1)
      drawNaiwa(g, {
        cx: x,
        cy: y + 1,
        s: 0.7,
        rot: angle,
        armL: L === "wave" ? 2.66 + hop * 0.33 : L === "spread" ? 1.9 : L === "lean" ? 1.66 : 1.1,
        armR: R === "wave" ? 2.67 + hop * 0.37 : R === "spread" ? 1.77 : 0.64,
        armLLen: j === 1 || j === 8 ? 16 : 14,
        legPose: j === 4 || j === 13 ? (u % 0.24 < 0.12 ? "stepA" : "stepB") : "stand",
        eyeL: blink ? "closed" : j === 5 ? "closed" : "open",
        eyeR: blink ? "closed" : j === 7 ? "wide" : "open",
        lookX: gazeX,
        lookY: gazeY,
        hatSway: hop * 0.5 - angle * 0.72 + motion.fx * 0.29,
        beardPuff: hop * 0.25,
        squash: squeeze * 10,
        mouth: [0, 7, 8].includes(j) && u > 0.4 && u < 0.65 ? "o" : "flat",
        sack: { x: 24, y: -6, s: 0.88, rot: 0.35 + angle * 0.5 + hop * 0.08 },
      });
    if (i === 2)
      drawHelloKitty(g, {
        cx: x,
        cy: y - 6,
        sx: 0.62 * (1 - squeeze),
        sy: 0.62 * (1 + squeeze),
        rot: angle,
        armL:
          L === "wave"
            ? "reachOut"
            : L === "type"
              ? "typing"
              : L === "spread"
                ? "up"
                : L === "lean"
                  ? "reachFront"
                  : "down",
        armR: R === "wave" ? "wave" : R === "type" ? "typing" : R === "spread" ? "up" : "down",
        headRot: (j === 8 ? -0.12 : 0) + hop * 0.035,
        bowRot: 0.52 - hop * 0.095 + motion.fx * 0.15,
        eyeL: blink ? "closed" : j === 5 ? "happy" : "open",
        eyeR: blink ? "closed" : j === 16 ? "happy" : "open",
        faceX: gazeX,
        faceY: gazeY,
        legPose: j === 4 || j === 13 ? "walk" : j === 11 || j === 2 ? "sit" : "tiptoe",
      });
  }
  function softPulse(x, y, age, i, size = 1) {
    let a = clamp(age / 0.55);
    if (age < 0 || a >= 1) return;
    for (let k = 0; k < 9; k++) {
      const ang = (k * TAU) / 9 + 0.1 * i,
        R = size * (3 + a * (19 + (k % 3) * 7));
      lit((1 - a) ** 1.5, () =>
        particle(x + Math.cos(ang) * R, y + Math.sin(ang) * R, 1.1 + size * (1 - a) * 1.18, ang, i, k),
      );
    }
  }
  function pad(x, y, rx, i, w) {
    const c = color[i];
    g.save();
    g.translate(x, y);
    g.scale(1.0, 0.32);
    g.strokeStyle = rgba(c.base, 0.55 * w);
    g.lineWidth = 0.9;
    g.beginPath();
    g.arc(0, 0, rx, 0, TAU);
    g.stroke();
    g.restore();
  }
  const families = [
    {
      person: "水豚噜噜",
      tag: "蜜橘工坊",
      type: "点压果瓣 / 折叠量尺",
      base: "#805442",
      hero: "#382c2a",
      paper: "#ffead1",
      part: "#ed954d",
      ink: "#51352f",
      hot: "#fff2b0",
    },
    {
      person: "圣诞奶蛙",
      tag: "冬邮车间",
      type: "雪橇笔 / 冰槽测距",
      base: "#864457",
      hero: "#361f2b",
      paper: "#ffe3d0",
      part: "#c24a6f",
      ink: "#572c43",
      hot: "#ffcf89",
    },
    {
      person: "Hello Kitty",
      tag: "珍珠裁缝铺",
      type: "珠光星章 / 缎带双尺",
      base: "#775282",
      hero: "#30273b",
      paper: "#f4ddef",
      part: "#c482c6",
      ink: "#503451",
      hot: "#ffedfa",
    },
  ];
  function oval2(x, y, rx, ry, c, ink, w = 0.8) {
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, TAU);
    g.fillStyle = c;
    g.fill();
    if (ink) {
      g.strokeStyle = ink;
      g.lineWidth = w;
      g.stroke();
    }
  }
  function path2(p, c, ink, w = 1.1) {
    fill(p, c, ink, w);
  }
  function frame(p, c, i, w = 1.5) {
    const m = families[i];
    path2(p, c, m.ink, w);
  }
  function gloss(i, a = 1) {
    const m = families[i];
    return grad(-18, -10, 21, 41, [
      [0, "#fff8e8"],
      [0.31, m.paper],
      [0.6, m.part],
      [1, m.base],
    ]);
  }
  function bead(x, y, s, i, hi = true) {
    const m = families[i];
    oval2(
      x,
      y,
      s,
      s,
      grad(x - s, y - s, x + s, y + s, [
        [0, "#fff9ee"],
        [0.37, m.paper],
        [1, m.part],
      ]),
      m.ink,
      0.65,
    );
    if (hi) dot(x - s * 0.34, y - s * 0.42, 0.3 * s, "#fffbed");
  }
  function faceted(x, y, r, i, spin = 0) {
    const m = families[i];
    g.save();
    g.translate(x, y);
    g.rotate(spin);
    path2(
      "M0 " +
        -r +
        " L" +
        r * 0.78 +
        " " +
        -r * 0.52 +
        " L" +
        r * 0.78 +
        " " +
        r * 0.52 +
        " L0 " +
        r +
        " L" +
        -r * 0.78 +
        " " +
        r * 0.52 +
        " L" +
        -r * 0.78 +
        " " +
        -r * 0.52 +
        " Z",
      gloss(i),
      m.ink,
      0.85,
    );
    line(
      "M0 " +
        -r +
        " V" +
        r +
        " M" +
        -r * 0.78 +
        " " +
        -r * 0.52 +
        " L0 0 L" +
        r * 0.78 +
        " " +
        -r * 0.52 +
        " M" +
        -r * 0.78 +
        " " +
        r * 0.52 +
        " L0 0 L" +
        r * 0.78 +
        " " +
        r * 0.52,
      m.hot,
      0.48,
    );
    g.restore();
  }
  function motifStar(x, y, r, rot = 0) {
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    let d = "";
    for (let n = 0; n < 10; n++) {
      const a = -Math.PI / 2 + (n * TAU) / 10,
        v = n % 2 ? r * 0.48 : r;
      d += (n === 0 ? "M" : "L") + Math.cos(a) * v + " " + Math.sin(a) * v + " ";
    }
    frame(
      d + "Z",
      grad(-r, -r, r, r, [
        [0, "#fffdf4"],
        [0.5, "#f8d9ec"],
        [1, "#b876b4"],
      ]),
      2,
      1.05,
    );
    line("M0 " + -r * 0.73 + " L0 0 L" + r * 0.64 + " " + -r * 0.21, "#fff8f4", 0.8);
    g.restore();
  }
  function wheelSector(a, b, r, r2) {
    return (
      "M" +
      Math.cos(a) * r +
      " " +
      Math.sin(a) * r +
      " A" +
      r +
      " " +
      r +
      " 0 0 1 " +
      Math.cos(b) * r +
      " " +
      Math.sin(b) * r +
      " L" +
      Math.cos(b) * r2 +
      " " +
      Math.sin(b) * r2 +
      " A" +
      r2 +
      " " +
      r2 +
      " 0 0 0 " +
      Math.cos(a) * r2 +
      " " +
      Math.sin(a) * r2 +
      " Z"
    );
  }
  function busyNew(i, u) {
    const a = -Math.PI * 0.5 + u * TAU,
      m = families[i];
    if (i === 0) {
      for (let j = 0; j < 8; j++) {
        const p = (j * TAU) / 8 + 0.035,
          b = p + TAU / 8 - 0.075,
          d = (Math.floor(u * 8) - j + 8) % 8;
        frame(wheelSector(p, b, 27, 18), d === 0 ? "#ffdd91" : d < 3 ? "#eb9e5d" : "#ae674c", 0, 0.8);
        if (d < 4) {
          const mid = (p + b) / 2;
          line(
            "M" +
              Math.cos(mid) * 21 +
              " " +
              Math.sin(mid) * 21 +
              " L" +
              Math.cos(mid) * 25 +
              " " +
              Math.sin(mid) * 25,
            "#fff3bd",
            0.84,
          );
        }
      }
      oval2(0, 0, 15.8, 15.8, "#201b26", "#7a594f", 0.72);
    } else if (i === 1) {
      const points = [];
      for (let j = 0; j < 12; j++) {
        const c = -Math.PI * 0.5 + (j * TAU) / 12,
          r = j % 2 ? 17 : 29;
        points.push([Math.cos(c) * r, Math.sin(c) * r]);
      }
      const d = points.map((p, n) => (n ? "L" : "M") + p[0] + " " + p[1]).join(" ") + " Z";
      line(d, m.ink, 6);
      line(d, "#d88a83", 3);
      line(d, "#ffdfac", 0.73);
      const f = u * 12,
        j = Math.floor(f),
        k = f - j,
        p = points[j % 12],
        q = points[(j + 1) % 12];
      faceted(p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, 5.4, 1, a * 0.68);
      for (let j = 0; j < 12; j += 2) dot(points[j][0], points[j][1], 1.45, "#fff4cb");
    } else {
      const d =
        "M0 -24 C15 -37 29 -23 28 -9 C37 3 29 24 15 24 C7 33 -7 33 -15 24 C-29 24 -37 3 -28 -9 C-29 -23 -15 -37 0 -24 Z";
      line(d, "#683e62", 6);
      line(d, "#c183b2", 3.2);
      line(d, "#ffe1f0", 0.95);
      for (let k = 0; k < 9; k++) {
        const w = (k * TAU) / 9,
          y = Math.sin(w),
          x = Math.cos(w),
          r = 25.9 + Math.cos(w * 4) * 1.3;
        bead(x * r, y * r, 2.35, 2);
      }
      motifStar(Math.cos(a) * 26.2, Math.sin(a) * 26.2, 5.7, a * 0.42);
    }
  }
  const ips = [
    { ink: "#59382f", hi: "#fff3b9", mid: "#f5a65f", lo: "#c56446", edge: "#8e523c", aux: "#7c9c69", r: "#e89259" },
    { ink: "#60384c", hi: "#fff0cd", mid: "#db5b74", lo: "#a54063", edge: "#853952", aux: "#aab795", r: "#dc7086" },
    { ink: "#5c3c61", hi: "#fff4ed", mid: "#e7a4cf", lo: "#ad6caa", edge: "#84517f", aux: "#f4b49e", r: "#db6c9d" },
  ];
  function shell(d, i, w = 1.52) {
    const m = ips[i];
    fill(
      d,
      grad(-24, -24, 19, 28, [
        [0, m.hi],
        [0.49, m.mid],
        [1, m.lo],
      ]),
      m.ink,
      w,
    );
  }
  function bowIP(x, y, k = 1) {
    g.save();
    g.translate(x, y);
    g.scale(k, k);
    fill(
      "M0 0 Q-9 -8 -11 -3 Q-13 4 -8 4 L0 2 L8 4 Q13 3 11 -3 Q9 -8 0 0 Z",
      grad(-10, -4, 10, 5, [
        [0, "#ffc5d7"],
        [0.53, "#e6669c"],
        [1, "#a74379"],
      ]),
      "#743c67",
      0.8,
    );
    dot(0, 1, 2.2, "#ffc6af", "#a35b82");
    line("M-8 -2 q3 0 4 1 M4 -1 q3 -2 4 -1", "#ffdeec", 0.65);
    g.restore();
  }
  function citrusIP(x, y, k = 1, angle = 0) {
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    g.scale(k, k);
    fill("M0 -7 L-8 4 Q0 11 8 4 Z", "#ffcd81", "#995a45", 0.75);
    fill("M0 -4 L-6 3 Q0 8 6 3 Z", "#f7a450", "#ffe0a0", 0.6);
    line("M0 -3 L-2 5 M0 -3 L2 5", "#ffe2a1", 0.6);
    g.restore();
  }
  function snowIP(x, y, r, c) {
    g.save();
    g.translate(x, y);
    for (let a = 0; a < 6; a++) {
      g.rotate(TAU / 6);
      line(
        "M0 0 V" + -r + " M" + -r * 0.28 + " " + -r * 0.63 + " L0 " + -r * 0.46 + " L" + r * 0.28 + " " + -r * 0.63,
        c,
        Math.max(0.66, r * 0.14),
      );
    }
    g.restore();
  }
  function candyClip(p, d) {
    g.save();
    g.clip(new Path2D(p));
    for (let k = -6; k <= 7; k++) line("M-43 " + (k * 12 - 15 + d) + " L43 " + (k * 12 + 16 + d), "#f9dfd2", 3);
    g.restore();
  }
  function pearlIP(x, y, r) {
    oval2(
      x,
      y,
      r,
      r,
      grad(x - r, y - r, x + r, y + r, [
        [0, "#fffdf7"],
        [0.44, "#f7dce7"],
        [1, "#c993bb"],
      ]),
      "#80597f",
      0.58,
    );
    dot(x - r * 0.31, y - r * 0.36, r * 0.26, "#fffdfa");
  }
  function textFit(i, x = 0, y = 0, dark = false) {
    const m = ips[i];
    g.save();
    g.translate(x, y);
    g.scale(1, i === 0 ? 1.12 : 1.05);
    g.lineCap = "round";
    g.lineJoin = "round";
    const stem = "M0 -8.1 V8.1";
    line(stem, dark ? "#1a111b" : "#fff8f0", 3);
    line(stem, dark ? "#fff4e8" : "#453641", 1.21);
    const cap = [
      "M-4 -9.45 Q0 -6.55 4 -9.45 L3.58 -8.1 Q0 -5.68 -3.58 -8.1 Z",
      "M-3.9 -7.55 v-1.15 q0 -1 1.12 -1 H2.8 Q4 -9.7 4 -8.4 v1.0 H2.7 V-8.5 H-2.7 V-7.55 Z",
      "M0 -8.1 Q-2.2 -10.4 -4.1 -9.65 L-3.4 -8.25 L-4.1 -7.15 Q-2 -6.7 0 -7.72 Q2 -6.7 4.1 -7.15 L3.45 -8.25 L4.1 -9.65 Q2.2 -10.4 0 -8.1 Z",
    ][i];
    for (const a of [0, Math.PI]) {
      g.save();
      g.rotate(a);
      fill(cap, m.mid, dark ? m.hi : m.ink, 0.55);
      if (i === 1) {
        line("M-1.12 -9.17 L-.4 -8.7 M1.1 -9.23 L1.85 -8.7", "#ffecd5", 0.53);
      }
      if (i === 2) dot(0, -8.13, 0.6, "#ffe4cf");
      g.restore();
    }
    g.restore();
  }
  function ipPaw(i, u) {
    const m = ips[i],
      christmas = i === 1,
      ink = christmas ? "#513427" : "#652d54";
    const outline =
      "M0 0 C3.8 0 5.1 2.9 5.1 6.2 L5.1 17.6 C7.9 14.8 13.4 15.4 14.2 20.7 C17.6 17.4 22.6 19.5 23 24.1 C26.7 22.2 30.8 25 30.6 30.4 L30.2 37.2 C29.7 42.9 26.9 45.7 23.9 49.2 L1.4 49.2 C-2.9 46.3 -6.6 43 -9.2 39.1 L-17.7 26.6 C-20.4 21.1 -16.4 16.9 -11.9 18.8 C-9.3 19.9 -7.5 22.8 -5.1 25.7 L-5.1 6.2 C-5.1 2.6 -3.1 0 0 0 Z";
    const base = christmas ? ["#ded29f", "#b5a16d", "#857253"] : ["#fffdf8", "#fff0ea", "#f7c8dd"];
    fill(
      outline,
      grad(-6, 1, 20, 49, [
        [0, base[0]],
        [0.53, base[1]],
        [1, base[2]],
      ]),
      ink,
      1.78,
    );
    line("M5.1 17.25 v7.6 M14.1 20.2 v6.65 M23 23.6 v6.13 M-5.15 25.4 q1.58 1.7 2.76 4.36", ink, 1.57);
    line("M-2.43 5.7 V18 M8.1 18.9 h1.47 M16.74 21.76 h1.28 M25.21 26.12 h.95", christmas ? "#ffedba" : "#fff", 1.08);
    if (christmas) {
      fill("M-2.1 44.8 Q11 47.6 26.46 44.66 L25.28 53.13 Q12.75 56.4 -.7 53.09 Z", "#ba3855", ink, 1.3);
      line("M-.96 46.77 Q11.8 49.52 25.54 46.57", "#fff0d9", 2.02);
      snowIP(11.8, 50.8, 3.99, "#ffe3bb");
      oval2(10.35, 37.25, 5.3, 3.68, "#d9bf87", "#977345", 0.61);
    } else {
      oval2(10.26, 37.1, 6.42, 3.57, "#f4a8bf", "#da87a7", 0.58);
      for (const x of [4.3, 10.3, 16.3]) dot(x, 31.7 + (x === 10.3 ? -1.15 : 0), 1.68, "#f4a8bf");
      bowIP(11.9, 48.67, 0.83);
    }
    if (u > 0.05) {
      g.save();
      g.globalAlpha *= u;
      line("M-9.2 -2 l-4.5 -4.8 M9.22 -2 l4.6 -4.8 M0 -5 v-5.3", m.r, 1.43);
      g.restore();
    }
  }
  function ipPrecision(i, u) {
    const m = ips[i],
      gap = 9.2 + 1.55 * Math.cos(u * TAU);
    for (let n = 0; n < 4; n++) {
      g.save();
      g.rotate((n * TAU) / 4);
      if (i === 0) {
        const d = "M" + gap + " 0 L" + (gap + 6) + " -3.1 Q22 -5 25 0 Q22 5 " + (gap + 6) + " 3.1 Z";
        shell(d, i, 1);
        line("M" + (gap + 6) + " -.5 H23", m.hi, 0.74);
      } else if (i === 1) {
        line("M" + gap + " 0 H24 M18 0 l4 -4 M18 0 l4 4", m.ink, 3.5);
        line("M" + gap + " 0 H24 M18 0 l4 -4 M18 0 l4 4", "#fff1d0", 1.35);
        dot(ctxSafeX(), 0, 0.65, m.r);
      } else {
        fill(
          "M" + gap + " -.65 Q" + (gap + 7) + " -4.9 24 -2.7 Q20 0 24 2.7 Q" + (gap + 7) + " 4.9 " + gap + " .65 Z",
          grad(7, -4, 25, 4, [
            [0, m.hi],
            [1, m.lo],
          ]),
          m.ink,
          0.95,
        );
        pearlIP(22, 0, 1.5);
      }
      g.restore();
    }
    dot(0, 0, 1.02, m.hi, m.ink);
  }
  function ctxSafeX() {
    return 23.5;
  }
  function ipAxis(i, a, wide, stretch) {
    const m = ips[i],
      r = (wide ? 31 : 26) + 5.2 * stretch;
    g.save();
    g.rotate(a);
    for (const d of [-1, 1]) {
      g.save();
      g.scale(d, 1);
      if (i === 0) {
        line("M0 0 Q" + r * 0.37 + " -2 " + (r - 12) + " -1", m.ink, 6.25);
        line("M0 -.15 Q" + r * 0.37 + " -1.7 " + (r - 12) + " -1", m.mid, 4.4);
        shell(
          "M" + r + " 0 L" + (r - 12) + " -8 Q" + (r - 17) + " -2 " + (r - 14) + " 4 L" + (r - 12) + " 8 Z",
          i,
          1.1,
        );
        line(
          "M" + (r - 11) + " -4.5 Q" + (r - 14) + " 0 " + (r - 11) + " 4.4 M" + (r - 10) + " 0 L" + (r - 3) + " 0",
          m.hi,
          0.79,
        );
        for (let k = 1; k <= 3; k++) line("M" + (k * (r - 10)) / 4 + " -1.8 v2.0", m.hi, 0.63);
      } else if (i === 1) {
        const d1 =
          "M0 -2.4 H" +
          (r - 15) +
          " Q" +
          (r - 17) +
          " -6 " +
          (r - 13) +
          " -8.2 L" +
          r +
          " 0 L" +
          (r - 13) +
          " 8.2 Q" +
          (r - 17) +
          " 6 " +
          (r - 15) +
          " 2.4 H0 Z";
        shell(d1, i, 1.1);
        candyClip(d1, 0);
        line("M" + (r - 14) + " -4.1 Q" + (r - 11) + " -3.4 " + (r - 3) + " 0", m.hi, 0.79);
      } else {
        const d2 =
          "M0 -2.8 Q" +
          (r - 22) +
          " -5 " +
          (r - 11) +
          " -2.5 L" +
          (r - 12) +
          " -7.7 Q" +
          (r - 8) +
          " -6 " +
          r +
          " 0 Q" +
          (r - 8) +
          " 6 " +
          (r - 12) +
          " 7.7 L" +
          (r - 11) +
          " 2.5 Q" +
          (r - 22) +
          " 5 0 2.8 Z";
        shell(d2, i, 1.05);
        line("M4 -.65 Q" + (r - 22) + " -2 " + (r - 8) + " 0", m.hi, 0.8);
      }
      g.restore();
    }
    if (i === 0) citrusIP(0, 0, 0.61, -a);
    if (i === 1) snowIP(0, 0, 3.75, m.hi);
    if (i === 2) bowIP(0, 0, 0.46);
    g.restore();
  }
  function ipMove(i, u) {
    const m = ips[i];
    for (let n = 0; n < 4; n++) {
      g.save();
      g.rotate((n * TAU) / 4);
      if (i === 0) {
        line("M3 0 H15", m.ink, 5);
        line("M3 0 H15", m.mid, 3.45);
        shell("M26 0 L16 -5.2 Q11 0 16 5.2 Z", i, 0.9);
        line("M17 -2 L23 0 L17 2", m.hi, 0.78);
      }
      if (i === 1) {
        const d = "M3 -2.2 H16 V-5.8 L25 0 L16 5.8 V2.2 H3 Z";
        shell(d, i, 0.95);
        candyClip(d, 0);
      }
      if (i === 2) {
        shell("M3 -2.1 Q11 -4.2 17 -2.4 L17 -5.7 L25 0 L17 5.7 L17 2.4 Q11 4.2 3 2.1 Z", i, 0.97);
        line("M6 0 Q13 -1.5 18 0", m.hi, 0.7);
      }
      g.restore();
    }
    if (i === 0) citrusIP(0, 0, 0.59);
    if (i === 1) {
      dot(0, 0, 4.2, "#af4768", m.ink);
      snowIP(0, 0, 3.0, m.hi);
    }
    if (i === 2) pearlIP(0, 0, 3.8);
  }
  function ipUp(i) {
    const m = ips[i];
    if (i === 0) {
      shell("M0 -25 L-14 -9 Q-17 -4 -8 -4 L-6 12 Q0 19 6 12 L8 -4 Q17 -4 14 -9 Z", i, 1.3);
      line("M0 -21 L-10 -8 M0 -20 L9 -8 M-5 1 V10", m.hi, 0.85);
      citrusIP(0, 9, 0.58);
    } else if (i === 1) {
      const d = "M0 -25 L-16 -6 H-7 V12 Q-4 17 4 17 Q8 16 8 11 L8 -6 H16 Z";
      shell(d, i, 1.4);
      candyClip(d, 0);
      line("M-2 -19 L-11 -8 M-5 -1 V10", m.hi, 0.96);
      bandNew(0, 11, 1);
    } else {
      shell("M0 -25 L6 -16 L16 -7 L9 -6 L7 10 Q0 16 -7 10 L-9 -6 L-16 -7 L-6 -16 Z", i, 1.3);
      line("M0 -21 L-10 -9 M0 -19 L8 -9 M-4 -2 V9", m.hi, 0.85);
      bowIP(0, 9, 0.67);
    }
  }
  function bandNew(x, y, k = 1) {
    g.save();
    g.translate(x, y);
    g.scale(k, k);
    fill(
      "M-6 -2 H6 V2 H-6 Z",
      grad(-6, -2, 6, 2, [
        [0, "#b97951"],
        [0.5, "#ffde9b"],
        [1, "#c1855e"],
      ]),
      "#8f594d",
      0.63,
    );
    g.restore();
  }
  function ipNib(i, u) {
    const m = ips[i];
    g.save();
    g.rotate(0.48);
    if (i === 0) {
      shell("M0 24 L-7 12 L-9 2 L-8 -19 Q-5 -26 0 -27 Q6 -26 8 -19 L9 2 L7 12 Z", i, 1.2);
      fill("M0 24 L-7 12 Q0 15 7 12 Z", "#fff0bf", m.ink, 0.73);
      line("M0 6 V22 M-4 -17 L-4 7", m.hi, 0.79);
      citrusIP(0, -10, 0.55);
    }
    if (i === 1) {
      const d = "M0 25 L-6 13 L-7 8 L-8 -18 Q-6 -26 3 -25 Q9 -22 8 -15 L7 8 L6 13 Z";
      shell(d, i, 1.23);
      candyClip(d, 0);
      fill("M0 25 L-6 13 L6 13 Z", "#e9ba8c", m.ink, 0.7);
      bandNew(0, 7, 1);
      line("M0 15 v9", m.hi, 0.7);
      snowIP(0, -12, 3.9, m.hi);
    }
    if (i === 2) {
      shell("M0 24 L-6 14 L-6 0 Q-12 -7 -9 -19 Q0 -29 9 -19 Q12 -7 6 0 L6 14 Z", i, 1.15);
      fill("M0 24 L-6 14 Q0 16 6 14 Z", "#f3d4c5", m.ink, 0.76);
      line("M0 16 v6 M-6 -15 Q-8 -10 -5 -4", m.hi, 0.94);
      bowIP(0, -14, 0.71);
      pearlIP(0, 4, 2.6);
    }
    g.restore();
  }
  function ipStop(i) {
    const m = ips[i],
      outline =
        i === 0
          ? "M0 -23 C14 -23 23 -13 23 0 C23 14 15 23 0 23 C-14 23 -23 15 -23 0 C-23 -14 -15 -23 0 -23 Z"
          : i === 1
            ? "M0 -23 L11.8 -20.5 L20 -12 L23 0 L20 12 L12 20 L0 23 L-12 20 L-20 12 L-23 0 L-20 -12 L-12 -20 Z"
            : "M0 -23 Q7 -25 11 -20 Q18 -20 21 -13 Q25 -7 23 0 Q25 7 21 13 Q18 20 11 20 Q6 25 0 23 Q-6 25 -11 20 Q-18 20 -21 13 Q-25 7 -23 0 Q-25 -7 -21 -13 Q-18 -20 -11 -20 Q-6 -25 0 -23 Z";
    line(outline, m.ink, 6.2);
    line(outline, "#e16672", 4.15);
    if (i === 0) line("M-18 -8 Q-10 -22 2 -21", "#ffba9e", 0.93);
    if (i === 1) {
      for (const [x, y] of [
        [0, -23],
        [23, 0],
        [0, 23],
        [-23, 0],
      ])
        dot(x, y, 1.25, "#ffdbc7");
    }
    if (i === 2) {
      for (const [x, y] of [
        [0, -23],
        [23, 0],
        [0, 23],
        [-23, 0],
      ])
        pearlIP(x, y, 1.35);
    }
    line("M-15 15 L15 -15", m.ink, 6.1);
    line("M-15 15 L15 -15", "#e26875", 3.65);
  }
  function ipBadge(i, j, x, y, k) {
    const m = ips[i];
    g.save();
    g.translate(x, y);
    g.scale(k, k);
    if (j === 15) {
      const d =
        i === 0
          ? "M0 15 Q-17 -1 -10 -10 Q0 -18 10 -10 Q17 -1 0 15 Z"
          : i === 1
            ? "M0 15 L-13 1 Q-16 -8 -8 -12 Q0 -15 8 -12 Q16 -8 13 1 Z"
            : "M0 15 Q-15 2 -13 -6 Q-12 -15 -4 -12 Q0 -15 4 -12 Q12 -15 13 -6 Q15 2 0 15 Z";
      shell(d, i);
      if (i === 1) {
        g.save();
        g.clip(new Path2D(d));
        line("M-16 4 L14 -5 M-12 8 L12 1", "#ffdfd2", 1.65);
        g.restore();
      }
      if (i === 0) fill("M0 -13 Q5 -17 8 -15 Q7 -11 0 -11 Z", m.aux, m.ink, 0.64);
      if (i === 2) bowIP(0, -9, 0.55);
      dot(0, -3, 3.6, m.hi, m.ink, 0.84);
    } else if (j === 16) {
      const d = "M-12 9 Q-13 4 -7 1 Q-9 -1 -8 -7 Q-6 -12 0 -12 Q6 -12 8 -7 Q9 -1 7 1 Q13 4 12 9 Q0 15 -12 9 Z";
      shell(d, i, 1.22);
      if (i === 0) {
        fill("M-6 -8 Q-9 -13 -5 -13 Q-2 -11 -3 -8 M5 -8 Q8 -13 5 -13 Q2 -11 3 -8", m.mid, m.ink, 0.69);
        oval2(0, -4.6, 5.7, 4.15, "#ffe2a3", m.ink, 0.57);
        oval2(0, -2.8, 3.45, 1.55, "#eeaa61");
      }
      if (i === 1) {
        oval2(0, -4.8, 5.6, 4.1, "#f7d585", m.ink, 0.67);
        line("M-8 -8 Q0 -15 8 -8", "#f8d5bf", 2.7);
        line("M-4 -1 Q0 3 4 -1", "#fff5de", 1.52);
      }
      if (i === 2) {
        fill("M-6 -6 L-7 -11 L-2 -9 H2 L7 -11 L6 -6 Q8 1 0 1 Q-8 1 -6 -6 Z", "#fff2e6", m.ink, 0.59);
        bowIP(4, -9, 0.38);
      }
      dot(-2.1, -5.4, 0.66, m.ink);
      dot(2.1, -5.4, 0.66, m.ink);
      line("M-6 8 Q0 4 6 8", m.hi, 1.1);
    } else {
      const d =
        i === 0
          ? "M-13 -2 Q-13 -11 -4 -12 Q6 -15 11 -6 Q15 3 8 8 L2 9 L-5 13 L-4 8 Q-13 7 -13 -2 Z"
          : i === 1
            ? "M-12 -6 L-8 -10 H8 L12 -6 V6 L8 10 H3 L-2 13 V10 H-8 L-12 6 Z"
            : "M0 -12 Q8 -14 12 -5 Q16 3 9 8 Q6 10 2 10 L-4 13 L-5 9 Q-12 7 -13 2 Q-14 -7 -7 -10 Z";
      shell(d, i, 1.22);
      if (i === 0) citrusIP(8, -8, 0.44, 0.17);
      if (i === 1) {
        line("M-11 -4 H-8 M8 -4 H11", "#ffe1ba", 0.9);
        snowIP(7, -8, 2.4, m.hi);
      }
      if (i === 2) bowIP(8, -7, 0.47);
      if (j === 3) {
        oval2(0, 0, 5.9, 5.9, "#fff1dc", m.ink, 0.65);
        g.save();
        g.rotate(motion.reduced ? 0 : (motion.stateAgeMs * TAU) / 1550);
        line("M0 -3.63 V.3", m.ink, 1.22);
        g.restore();
        line("M0 0 l2.77 1.54", m.ink, 1.07);
      } else {
        line("M-3 -3 Q-2 -7 3 -5 Q6 -2 2 0 Q0 1 0 3", m.ink, 1.65);
        dot(0, 5.65, 0.95, m.ink);
      }
    }
    g.restore();
  }
  const rawTouch = [null, { x: 47.666666667, y: 26 }, { x: 30.333333333, y: 26 }];
  function wavelet(i, x, y, t) {
    const m = ips[i],
      q = clamp(t / 0.123);
    if (t < 0 || q >= 1) return;
    g.save();
    g.globalAlpha = Math.pow(1 - q, 1.27);
    if (i === 0) {
      for (let j = 0; j < 3; j++) {
        const a = [-1.29, -1.72, -2.22][j],
          d = (9.4 + 19 * q) * (1 + j * 0.04);
        particle(x + Math.cos(a) * d, y + Math.sin(a) * d, 1 + 0.63 * (1 - q), a + 1.57, 0, j);
      }
    }
    if (i === 1) {
      snowIP(x + 1 - q * 2, y - 5 - q * 16, 2.85 + 3.8 * q, "#f7e1d1");
      dot(x - 5 - q * 8, y - 4 - q * 10, 1.12, m.hi);
    }
    if (i === 2) {
      star(x + 2 - q * 2, y - q * 15 - 4, 2.4 + q * 3.8, m.hi);
      star(x - q * 6 - 4, y - q * 11 - 1, 1.52 + q * 1.5, m.r);
    }
    g.restore();
  }
  function reach(i, px, py, sx, sy, reach = 0) {
    const [ink, shirt, finger, shade] = [
      ["#975521", "#ffca59", "#ffda79", "#ec9e3b"],
      ["#482a25", "#c03945", "#95834f", "#695734"],
      ["#35212a", "#ffcc40", "#fffbf4", "#e3c3ce"],
    ][i];
    g.save();
    g.lineJoin = "round";
    g.lineCap = "round";
    const cx = (sx + px) * 0.5 - 2.12,
      cy = (sy + py) * 0.5 + 3.2 - 1.8 * reach;
    const sleeve = "M" + sx + " " + sy + " Q" + cx + " " + cy + " " + px + " " + py;
    line(sleeve, ink, 6.17);
    line(
      sleeve,
      i === 2
        ? grad(px, py, sx, sy, [
            [0, finger],
            [0.46, finger],
            [0.49, ink],
            [0.55, ink],
            [0.56, shirt],
            [1, shirt],
          ])
        : shirt,
      4.48,
    );
    g.translate(px, py);
    g.rotate(Math.atan2(cy - py, cx - px));
    if (i === 1) oval2(2.6, 0, 1.55, 3.03, "#f7e7d5", ink, 0.81);
    if (i === 2) oval2(1.57, 0, 2.18, 2.4, "#fffaf5", ink, 0.6);
    oval2(
      0,
      0,
      2.69,
      2.34,
      grad(-2.1, -1.9, 2.2, 2.5, [
        [0, finger],
        [0.56, finger],
        [1, shade],
      ]),
      ink,
      0.84,
    );
    if (i === 1) {
      line("M-2.17 -.53 h1.24 M-2.14 .63 h1.24", ink, 0.4);
    } else line("M-1.1 -1.31 q1 .14 1.18 .71", shade, 0.52);
    g.restore();
  }
  // Separate poses and fixed geometry allow an A/B with the tiny prop reaction
  // switched off. Neither the feet nor the pointing hand are a second stamp.
  function playPair(i) {
    const { layer, detail, pose } = motion.duet;
    const { load, lift, land, press, sweep, turn, dx, dy, roll } = pose;
    const santa = i === 1, a = rawTouch[i], s = santa ? .63 : .61;
    if (layer === "actor" || layer === "both") {
      const cx = a.x + 26.32 + dx - 1.45 * motion.fx;
      const cy = a.y - 2.72 + dy - 1.25 * motion.fy - (santa ? 0 : 6.2);
      const rot = roll - .09 * motion.fx;
      // The arm follows the animated shoulder, but its end touches the actual
      // inside edge of the handle. After impact the elbow folds into the jump.
      const ax = santa ? -14.5 : -12.6, ay = santa ? 14 : 20.8;
      const sx = cx + s * (ax * Math.cos(rot) - ay * Math.sin(rot));
      const sy = cy + s * (ax * Math.sin(rot) + ay * Math.cos(rot));
      const px = a.x + 6.35 - (santa ? 5.9 : 5.1) * press + (santa ? 6.6 : 3.7) * lift + 1.25 * sweep;
      const py = a.y + 3.28 + (santa ? 4.05 : 1.28) * press - (santa ? 15 : 14.2) * lift - 3.1 * sweep;
      reach(i, px, py, sx, sy, press);
      if (santa) {
        const eyes = load > .82 ? "closed" : lift > .28 ? "wide" : land > .48 ? "happy" : "open";
        drawNaiwa(g, {
          cx, cy, s, rot, armL: null, armR: .59 + .52 * load + 1.54 * sweep, armRLen: 12,
          legPose: lift > .25 ? "hop" : load > .15 ? "stepA" : land > .06 ? "stepB" : "stand",
          lookX: -.95, lookY: .27 + .4 * press - 1.15 * lift,
          hatSway: .68 * load - .8 * sweep + .42 * land,
          hatSquash: .64 * load + .32 * land, beardPuff: .92 * lift,
          mouth: lift > .18 ? "o" : "flat", eyeL: eyes, eyeR: eyes,
          squash: 1.8 * load - lift + land,
          sack: { x: 25 + 2 * turn, y: -5 + 5 * lift, s: .88, rot: .34 + .47 * turn - .24 * land },
        });
      } else {
        drawHelloKitty(g, {
          cx, cy, sx: s * (1 - .09 * turn + .06 * land), sy: s * (1 - .06 * load + .05 * lift),
          rot, headRot: -.20 * turn + .075 * sweep, headY: 1.4 * load - 1.8 * sweep,
          armL: "hidden", armR: sweep > .56 ? "up" : load > .28 ? "reachOut" : "down",
          legPose: lift > .6 ? "sit" : load + lift + land > .08 ? "walk" : "tiptoe",
          faceX: -.74 - 2.6 * turn, faceY: .3 + 1.6 * press - 2.7 * sweep,
          bowRot: .52 + .38 * load - .38 * sweep + .11 * land,
          eyeL: lift > .35 ? "happy" : "open",
          eyeR: load > .62 ? "wink" : lift > .35 ? "happy" : "open",
        });
      }
    }
    if (layer === "anchor" || layer === "both") mark(variants[i], 0, 0, .82, false);
    if (detail && (layer === "detail" || layer === "both")) {
      shaftLight(santa, pose);
      paintWinterStrike(g, santa, motion.duet.age, 1 / (santa ? .53 : .665), true, motion.duet.scale);
    }
  }

  // Spark starts inside the fixed ferrule / star, then follows the centreline
  // of the real shaft. Clips keep the light inside the silhouette, and the
  // Kitty inlay itself never changes colour under the click effect.
  function shaftLight(santa, { strike, travel, warmth }) {
    if (warmth <= 0) return;
    g.save();
    g.beginPath(); g.rect(0, 0, 56, 56); g.clip();
    g.rotate(-Math.PI * .185); g.scale(.82, .82);
    g.clip(new Path2D(santa ? caneOutline : wandOutline));
    if (!santa) {
      g.beginPath(); g.rect(-20, 11.5, 40, 61); g.clip();
    }
    if (strike > 0) {
      g.save(); g.globalAlpha *= strike;
      if (santa) {
        fill("M0 0 L5 4 L5 8 Q0 10 -5 8 L-5 4Z", "#ffac29", null);
        fill("M0 0 L3.3 5 Q0 9 -3.3 5Z", "#fffcec", null);
      } else {
        fill("M0 0 L4.8 14.2 L16 15.4 L6 22.5 L9.7 32 L0 26.6 L-9.7 32 L-6 22.5 L-16 15.4 L-4.8 14.2Z",
          "#ffb33d", null);
        fill("M0 0 L2.7 16.5 L10 17 L4 21 L6 27 L0 23 L-6 27 L-4 21 L-10 17 L-2.7 16.5Z",
          "#fffce1", null);
      }
      g.restore();
    }
    const length = santa ? 86 : 45;
    const shaft = santa ? "M0 0 V48 C0 60 5 66 13 66 C22 66 25 59 25 49" : "M0 0 V45";
    g.globalAlpha *= warmth;
    g.lineCap = "round";
    g.setLineDash([7 + (length - 7) * travel, 200]);
    line(shaft, santa ? "#ffb135" : "#ff9957", santa ? 7.8 : 5.8);
    line(shaft, "#fffbd8", santa ? 3.55 : 2.81);
    g.restore();
  }

  function normalPair(i, u, vel = 0) {
    const h = handPhysics(i),
      s = [0.63, 0.63, 0.61][i];
    const angle = -h.touch * (i === 1 ? 0.24 : 0.18) - motion.fx * 0.16 + 0.053 * h.breath + 0.1 * h.release;
    const x = h.a.x + 22.4 + 3.92 * (1 - h.touch) + vel * 0.9 - motion.fx * 2.35 * (1 - h.touch) + 1.84 * h.release + (motion.sway || 0);
    const y =
      h.a.y -
      2.72 -
      3.63 * h.touch -
      1.65 * vel -
      motion.fy * 1.93 * (1 - h.touch) +
      0.64 * h.breath -
      1.43 * h.release +
      (motion.lift || 0);
    const yHead = i === 2 ? y - 6.2 : y,
      bx = x - 8.7 + angle * 2,
      by = y + 8.3;
    reach(i, h.x, h.y, bx, by, h.touch);
    if (motion.native) {
      const twinkle = 0.4 + 0.6 * (0.5 + 0.5 * motion.c);
      lit(i === 1 ? twinkle : .44 * twinkle, () => {
        if (i === 1) {
          star(x - 12, y - 16, 1.05 + 0.85 * (0.5 + 0.5 * motion.s), "#ffe7a2");
          star(x + 9, y - 19, 0.75 + 0.7 * (0.5 - 0.5 * motion.c), "#fff6d2");
        } else {
          star(x + 7, y - 9, 1.0 + .65 * (0.5 + 0.5 * motion.s), "#f6cddf");
          star(x + 15, y + 5, .65 + .58 * (0.5 - 0.5 * motion.c), "#f0bdce");
        }
      });
    }
    const b = motion.bob * vel * 0.62 + motion.fx * 0.68,
      blink = motion.blink,
      react = h.age >= 0 && h.age < 0.103;
    if (i === 1)
      drawNaiwa(g, {
        cx: x,
        cy: y,
        s,
        rot: angle,
        armL: null,
        armR: 0.59 + 0.5 * h.touch + (motion.native ? 0.55 * motion.c : 0),
        armRLen: 12,
        lookX: -0.95,
        lookY: 0.27,
        hatSway: b * 0.42 - angle - 0.54 * h.release + (motion.native ? 0.7 * motion.c : 0),
        beardPuff: h.touch * 0.42 + (motion.native ? 0.18 * motion.s : 0),
        mouth: react ? "o" : "flat",
        eyeL: blink ? "closed" : react ? "wide" : "open",
        eyeR: blink ? "closed" : react ? "wide" : "open",
        sack: { x: 25, y: -5, s: 0.88, rot: 0.34 + b * 0.068 + (motion.native ? 0.2 * motion.c : 0) },
      });
    if (i === 2)
      drawHelloKitty(g, {
        cx: x,
        cy: yHead,
        sx: s,
        sy: s,
        rot: angle,
        armL: "hidden",
        armR: motion.native && motion.c > 0.15 ? "wave" : "down",
        legPose: "tiptoe",
        faceX: -0.74,
        faceY: 0.3,
        bowRot: 0.52 + b * 0.13 + 0.22 * h.release + (motion.native ? 0.46 * motion.c : 0),
        eyeL: blink ? "closed" : "open",
        eyeR: blink ? "closed" : react ? "happy" : "open",
      });
    if (motion.companionOnly) return;
    // Render the approved object above the fingers. Only the existing leaf, candy highlight and bow respond.
    const pulse = clamp(h.age / 0.122);
    flick = Math.sin(pulse * Math.PI * 2.08) * (1 - pulse);
    glow = pulse;
    mark(variants[i], 0, 0, 0.82, false);
    glow = 0;
    flick = 0;
    wavelet(i, h.a.x, h.a.y, h.age);
  }
  function readerRole(i, x, y, u, dark) {
    const f = motion.pull,
      bob = motion.bob * f,
      rel = motion.settle;
    const dx = [13.35, 14.96, 14.1][i] + 0.75 * (1 - f) + rel * 0.48 + (motion.sway || 0),
      cy = [0.78, 0.86, -1.81][i] + 0.37 * bob * f - 0.36 * rel + (motion.lift || 0);
    const k = [0.259, 0.222, 0.249][i],
      a = -f * [0.14, 0.097, 0.118][i] + rel * 0.13 + 0.035 * motion.idle,
      blink = motion.native ? motion.blink : rel > 0.45;
    const px = 5.16 + (1 - f) * 2.01,
      py = 7.37 - f * (i === 1 ? 2 : 0.6) + 0.32 * bob;
    g.save();
    g.translate(x, y);
    g.lineJoin = "round";
    g.lineCap = "round";
    // Short secondary action starts on the LOWER cap, never crosses the stem.
    if (i === 0) {
      line("M3.57 9.46 Q4.7 9.05 " + px + " " + py, "#975728", 1.25);
      line("M3.57 9.46 Q4.7 9.05 " + px + " " + py, "#fabb58", 0.67);
    }
    if (i === 2 && f > 0.02) {
      g.save();
      g.globalAlpha *= f;
      fill(
        "M2.7 9.01 Q4.1 " +
          (8.5 - f * 1.35) +
          " " +
          (px + 0.95) +
          " " +
          (py - 0.45) +
          " l.39 .94 Q4.62 " +
          (8.14 + 0.33 * bob) +
          " 3.31 9.7 Z",
        "#db7199",
        "#784269",
        0.33,
      );
      g.restore();
    }
    g.save();
    g.translate(px, py);
    g.scale(0.45, 0.45);
    reach(i, 0, 0, (dx - 3 - px) / 0.45, (cy + (i === 2 ? 5.7 : 3.21) - py) / 0.45, f);
    g.restore();
    if (i === 1) {
      drawNaiwa(g, {
        cx: dx,
        cy: cy,
        s: k,
        rot: a,
        armL: null,
        armR: 0.44,
        lookX: -0.91,
        lookY: 0.56,
        eyeL: blink ? "closed" : "open",
        eyeR: blink ? "closed" : "open",
        hatSway: 0.35 * bob,
        sack: { x: 23, y: -4, s: 0.87, rot: 0.35 },
      });
      // The fold of the letter meets the inside edge of the candy cane endcap.
      g.save();
      g.translate(5.9 + (1 - f) * 1.92, 5.45 + 2.29 * (1 - f) + 0.35 * bob);
      g.rotate(-0.17 * f + 0.12 * bob);
      g.scale(0.33 + 0.52 * f, 0.46 + 0.39 * f);
      fill(
        "M-2.55 -3.9 H1.1 L2.76 -2.2 V3.55 H-2.55 Z",
        grad(-2, -3, 2, 3, [
          [0, "#fffcdb"],
          [1, "#f5d6a9"],
        ]),
        "#6f4352",
        0.48,
      );
      fill("M1.1 -3.9 V-2.2 H2.76 Z", "#d79775", "#6f4352", 0.27);
      line("M-1.5 -.82 H1.42 M-1.5 .21 H.42", "#a06c61", 0.38);
      dot(0.93, 1.77, 0.76, "#ca3b4b");
      g.restore();
    } else {
      drawHelloKitty(g, {
        cx: dx,
        cy: cy,
        sx: k,
        sy: k,
        rot: a,
        armL: "hidden",
        armR: "down",
        faceX: -0.77,
        faceY: 0.55,
        eyeR: blink ? "happy" : "open",
        bowRot: 0.52 + bob * 0.098,
      });
    }
    g.restore();
  }
  function reader(i, x, y, u, dark) {
    g.save();
    g.translate(x, y);
    textFit(i, 0, 0, dark);
    // Tiny identity cues are confined to the existing endcap footprint.
    if (i === 0) {
      fill("M.26 -8.74 Q1.45 -10.92 3.16 -10.26 Q2.81 -8.38 .26 -8.74", "#a2ce75", "#546643", 0.38);
      line("M-2.49 9.27 Q-1.87 8.57 -1.09 8.67", "#fff3b6", 0.5);
    } else if (i === 1) {
      dot(-2.97, -8.88, 0.82, "#ecc478", "#7e433b");
      line(
        "M.85 -9.74 L2.11 -8.52 M-.83 -9.76 L.34 -8.49 M-2.27 9.66 l1.09 -1.1 M.65 9.78 l1.04 -1.14",
        "#fff1df",
        0.51,
      );
    } else {
      pearlIP(0, -8.67, 0.99);
      pearlIP(0, 8.67, 0.87);
    }
    readerRole(i, 0, 0, u, dark);
    g.restore();
  }

  function handPhysics(i) {
    const { ageMs, speedWeight, fx, fy, press, release } = motion;
    const age = (ageMs - 74) / 1190,
      a = rawTouch[i];
    // Side contact briefly intersects the silhouette, which is always painted last.
    const gap = (6.35 + 1.75 * speedWeight + 1.63 * release - fx * 1.4) * (1 - press) + 1.32 * press;
    return {
      a,
      age,
      x: a.x + gap,
      y: a.y + (1 - press) * (3.28 - 1.55 * speedWeight - fy) + (i === 1 ? 0.28 : 0),
      touch: press,
      release,
      breath: motion.bob * speedWeight + motion.idle,
    };
  }
  function dynamics(a, reduced) {
    const ageMs = reduced ? Infinity : a.clickAgeMs;
    const weight = reduced ? 0 : smooth(18, 1120, a.speed);
    const fx = (weight * a.vx) / Math.max(1, a.speed),
      fy = (weight * a.vy) / Math.max(1, a.speed);
    const t = reduced ? 0 : a.timeMs;
    const press = smooth(0, 74, ageMs) * (1 - smooth(104, 193, ageMs));
    const release = smooth(108, 177, ageMs) * (1 - smooth(177, 264, ageMs));
    const settle = a.fromDrag && !reduced ? smooth(0, 74, a.releaseAgeMs) * (1 - smooth(74, 184, a.releaseAgeMs)) : 0;
    return {
      ...a,
      fx,
      fy,
      ageMs,
      press,
      release,
      settle,
      reduced,
      t,
      speedWeight: weight,
      blink: false,
      bob: Math.sin(t * 0.0175),
      pull: reduced ? (a.dragging ? 1 : 0) : a.pull,
      wake: reduced ? 0 : 1 - smooth(75, 312, a.stateAgeMs),
      flash: reduced ? 0 : 1 - smooth(0, 86, a.pointAgeMs),
      impact: reduced ? 0 : 1 - smooth(0, 250, ageMs),
    };
  }
  function streak(history, x, y, now, pen, scale) {
    const colors = color[i],
      life = pen ? 286 : trailWindowMs;
    if (history.length < 2 || now - history[history.length - 1].t >= life) return;
    g.save();
    g.translate(-x, -y);
    let active = [];
    // Render one continuous curved strip for each layer. Stamping round caps at
    // event frequency caused brighter dots at the joins on slower displays.
    function ribbon() {
      const n = active.length;
      if (n < 2) {
        active = [];
        return;
      }
      const path = (v, first) => {
        const p = v[0];
        if (first) g.moveTo(p.x, p.y);
        else g.lineTo(p.x, p.y);
        for (let k = 1; k < n - 1; k++) {
          const q = v[k],
            r = v[k + 1];
          g.quadraticCurveTo(q.x, q.y, (q.x + r.x) * 0.5, (q.y + r.y) * 0.5);
        }
        g.lineTo(v[n - 1].x, v[n - 1].y);
      };
      for (let k = 0; k < n; k++) {
        const p = active[k],
          a = active[Math.max(0, k - 1)],
          b = active[Math.min(n - 1, k + 1)];
        const dx = b.x - a.x,
          dy = b.y - a.y,
          l = Math.hypot(dx, dy) || 1;
        p.nx = -dy / l;
        p.ny = dx / l;
      }
      for (let l = pen ? 2 : 0; l < 3; l++) {
        const left = [],
          right = [],
          head = active[n - 1],
          tail = active[0],
          range = Math.hypot(head.x - tail.x, head.y - tail.y);
        const hue = pen || l < 2 ? colors.base : colors.core;
        const alpha = pen ? 0.94 : [0.13, 0.41, 0.91][l],
          retained = (1 - head.age) ** 1.64;
        if (retained < 0.003) continue;
        for (let k = 0; k < n; k++) {
          const p = active[k],
            fade = (1 - p.age) ** 1.38,
            power = pen ? 1 : p.power;
          const sway = Math.sin(p.t * 0.019) * p.age * scale * (pen ? 0 : l === 2 ? 1.1 : 3.6);
          const half =
            (pen ? 0.76 : [3.36 + 9 * p.age, 1.67 + 0.85 * p.age, 0.69][l]) * scale * fade * (0.12 + 0.88 * power);
          left.push({ x: p.x + (sway + half) * p.nx, y: p.y + (sway + half) * p.ny });
          right.push({ x: p.x + (sway - half) * p.nx, y: p.y + (sway - half) * p.ny });
        }
        g.beginPath();
        path(left, true);
        path(right.reverse(), false);
        g.closePath();
        if (range > 9) {
          const d = g.createLinearGradient(tail.x, tail.y, head.x, head.y);
          d.addColorStop(0, rgba(hue, retained * alpha * (1 - tail.age) ** 3 * 0.26));
          d.addColorStop(0.62, rgba(hue, retained * alpha * 0.69));
          d.addColorStop(1, rgba(hue, retained * alpha));
          g.fillStyle = d;
        } else g.fillStyle = rgba(hue, retained * alpha * 0.71);
        g.fill();
      }
      if (!pen)
        for (let k = 1; k < n; k++) {
          const p = active[k],
            w = p.power;
          if (w < 0.28 || Math.floor(p.t / 26) === Math.floor(active[k - 1].t / 26)) continue;
          const d = scale * (1.6 + 27 * p.age) * Math.sin(p.t * 0.166);
          lit((1 - p.age) ** 1.35 * w * 0.94, () =>
            particle(
              p.x + p.nx * d,
              p.y + p.ny * d,
              (1.14 + w * 0.81) * scale,
              p.t * 0.009 + p.age * 2,
              i,
              Math.floor(p.t / 26),
            ),
          );
        }
      active = [];
    }
    for (let n = 0; n < history.length; n++) {
      const p = history[n],
        age = clamp((now - p.t) / life);
      if (age >= 1) continue;
      const power = pen ? 1 : smooth(79, 830, p.speed);
      if (power < 0.035) {
        ribbon();
        continue;
      }
      if (n > 0 && p.t - history[n - 1].t > 110) ribbon();
      active.push({ x: p.x, y: p.y + age * age * (pen ? 0 : i === 1 ? 9 : -8) * scale, t: p.t, age, power });
    }
    ribbon();
    g.restore();
  }
  function tapAccent(x, y, scale) {
    const m = motion;
    if (m.reduced) return;
    if (m.flash > 0.02) {
      const z = 1 - m.flash;
      g.save();
      g.globalAlpha *= m.flash * 0.8;
      g.strokeStyle = i === 1 ? "#d78069" : "#dc95ce";
      g.lineWidth = 1.15 * scale;
      g.beginPath();
      g.arc(m.x - x, m.y - y, (2.1 + 4.7 * z) * scale, 0, TAU);
      g.stroke();
      g.restore();
    }
    if (m.ageMs < 246) {
      const z = clamp(m.ageMs / 246);
      g.save();
      g.translate(m.anchorX - x, m.anchorY - y);
      g.scale(scale, scale);
      for (let n = 0; n < 8; n++) {
        const a = (TAU * n) / 8 + i * 0.24,
          d = 3 + (10 + (n % 3) * 3) * (1 - (1 - z) ** 2);
        lit((1 - z) ** 1.6, () => particle(Math.cos(a) * d, Math.sin(a) * d, 1.2 + (n % 3) * 0.42, a + z, i, n));
      }
      g.restore();
    }
  }
  function paintState(j) {
    const m = motion,
      { press, release, speedWeight, dragging, pull, fx, fy, ageMs, reduced, flash } = m;
    const ink = ips[i],
      drive = clamp(press + release * 0.58 + pull * 0.86),
      start = m.wake,
      cycle = (ms) => (reduced ? 0.24 : (m.stateAgeMs % ms) / ms),
      accent = m.impact,
      ambient = m.speedWeight * m.bob * 0.1;
    const char = (x, y, r, u = 0, scale = 1) => {
      g.save();
      g.translate(x - fx * 1.1 + (m.sway || 0), y - fy * 1.6 + 0.84 * m.idle + (m.lift || 0));
      g.scale(scale, scale);
      doll(i, 0, 0, r + 0.027 * m.idle, j, clamp(u + 0.047 * m.idle));
      g.restore();
    };
    const mainMark = (k) => {
      glow = ageMs < 242 ? clamp((ageMs - 45) / 197) : 0;
      flick = release * 0.22;
      mark(variants[i], 0, 0, k, false);
      glow = flick = 0;
    };
    const extra = (x, y) => {
      if (ageMs >= 60 && ageMs < 268) softPulse(x, y, (ageMs - 60) / 378, i, 0.48);
    };
    g.lineCap = "round";
    g.lineJoin = "round";
    switch (j) {
      case 0:
        if (motion.duet) playPair(i);
        else normalPair(i, 0, speedWeight);
        break;
      case 1: {
        // The raised index starts at (0,0); the thumb and all three other fingers are distinct.
        const e = clamp(0.28 * start + 0.94 * press + 0.36 * pull + 0.11 * speedWeight);
        char(46.8 - 1.8 * drive, 37.2 - 3 * e, -0.14 * e, 0.32 + 0.31 * drive, 0.9);
        ipPaw(i, e);
        break;
      }
      case 2: {
        // No ambient pull. Only a real drag unfolds the letter or tightens the ribbon.
        g.save();
        if ((dragging || m.fromDrag) && m.leftDrag) g.scale(-1, 1);
        reader(i, 0, 0, 0, m.dark);
        g.restore();
        break;
      }
      case 3: {
        const z = cycle(1550),
          s = Math.sin(TAU * z);
        char(56 - 1.7 * drive, 30 + s * 1.24, -0.08 + 0.044 * s, z, 0.87);
        mainMark(0.635);
        ipBadge(i, 3, 36, 2 + s * 0.85, 0.86);
        for (let n = 0; n < 3; n++)
          dot(27 + 5 * n, 16, 1.18, rgba(color[i].core, 0.49 + 0.47 * Math.cos(TAU * z - 1.8 * n)));
        break;
      }
      case 4: {
        const z = cycle(1480),
          s = Math.sin(z * TAU);
        // Keep the tracking star and wheel visible. A running pose follows the outside.
        char(47 + 1.45 * s, 14 - 2.8 * Math.abs(Math.sin(z * TAU * 2)), 0.1 * Math.cos(z * TAU), z, 0.86);
        busyNew(i, z);
        break;
      }
      case 5: {
        char(41 - drive * 1.8, 12 - 2 * drive, -0.16 - 0.06 * press, 0.39 + 0.11 * drive, 0.8);
        ipPrecision(i, 0.25 + 0.25 * drive);
        if (flash > 0.02) {
          g.save();
          g.globalAlpha = flash * 0.87;
          g.strokeStyle = ink.r;
          g.lineWidth = 1;
          g.strokeRect(-4, -4, 8, 8);
          g.restore();
        }
        break;
      }
      case 6: {
        const d = i === 1 ? 25 : 24,
          dx = d * Math.sin(0.48),
          dy = -d * Math.cos(0.48);
        char(37 - 3 * pull, -6 + 2.45 * drive, -0.14 * drive, 0.27 + 0.24 * pull + ambient, 0.86);
        g.save();
        g.translate(dx, dy);
        ipNib(i, 0);
        g.restore();
        if (dragging && !reduced) oval2(3.8, 2.8, 1.28, 1.74, ink.mid, ink.ink, 0.57);
        break;
      }
      case 7: {
        // No success reaction on a prohibited action; only the character recoils.
        char(37 + 5.7 * press + 1.8 * release, 10 + 1.5 * press, 0.26 * press, 0.44 * press, 0.93);
        ipStop(i);
        break;
      }
      case 8: {
        const v = clamp(0.41 + 0.32 * start + 0.59 * press + 0.12 * speedWeight);
        char(54 - 2 * drive, 27 - 3.25 * v, -0.16 * v, 0.36 + v * 0.26, 0.87);
        mainMark(0.61);
        ipBadge(i, 8, 33, 11 - 10 * v, 0.93);
        break;
      }
      case 9:
      case 10:
      case 11:
      case 12: {
        const rot = [Math.PI / 2, 0, Math.PI / 4, -Math.PI / 4][j - 9];
        const force = clamp((fx * Math.cos(rot) + fy * Math.sin(rot)) * 0.5 + 0.5) * 2 - 1;
        const extend = clamp(0.1 + Math.abs(force) * 0.34 + pull * 0.65 + press * 0.25),
          k = 0.81;
        if (j === 9) char(19 + 1.5 * force, 26 + extend * 3.8, -0.14 * extend, 0.3 + 0.21 * extend, k);
        if (j === 10) char(48 + extend * 4, 16 + force * 1.7, -0.1 - 0.11 * extend, 0.34 + 0.22 * extend, k);
        if (j === 11) char(37 + 2 * extend, 8 + 4 * extend, 0.12 + 0.21 * extend, 0.41 + 0.18 * extend, k);
        if (j === 12) char(34 + 2 * extend, -9 - 4 * extend, -0.12 - 0.19 * extend, 0.39 + 0.16 * extend, k);
        ipAxis(i, rot, j < 11, extend);
        break;
      }
      case 13: {
        // Translate only the helper. The old d=11*ease on the axis displaced the hotspot.
        char(
          -34 - fx * 3 + 2 * pull + 1.3 * press,
          20 - fy * 2,
          -0.14 - 0.16 * pull,
          0.2 + pull * 0.26 + ambient,
          0.85,
        );
        ipMove(i, 0);
        break;
      }
      case 14: {
        char(31, 39 - 9 * drive, -0.17 * drive, 0.18 + 0.36 * drive, 0.85);
        g.save();
        g.translate(0, 25);
        ipUp(i);
        g.restore();
        if (press > 0.01) {
          g.save();
          g.globalAlpha *= press;
          line("M-6 48 l-1 4 M0 48 v6 M6 48 l1 4", ink.r, 1.12);
          g.restore();
        }
        break;
      }
      case 15: {
        const bump = clamp(press + 0.48 * start);
        const px = i === 1 ? 51 : 44;
        char(px + 32 - 2 * bump, 33 + 2 * bump, 0.12 * bump, 0.25 + 0.28 * bump, 0.81);
        ipBadge(i, 15, px, 15 + 5 * bump, 1.15);
        mainMark(0.6);
        if (ageMs > 62 && ageMs < 262) pad(px, 38, 4 + 16 * clamp((ageMs - 62) / 200), i, accent);
        break;
      }
      case 16: {
        const px = i === 1 ? 51 : 44;
        char(px + 32 - 2 * drive, 30 - 2 * drive, 0.047 + 0.08 * drive, 0.36 + 0.26 * drive + ambient, 0.85);
        ipBadge(i, 16, px, 13 - 1.7 * drive, 1.17);
        mainMark(0.6);
        if (press > 0.025) {
          g.save();
          g.globalAlpha *= press;
          star(px + 14.7, -0.6, 2.25 * press, ink.hi);
          g.restore();
        }
        break;
      }
    }
  }
  return function paint(ctx, x, y, a, options, history) {
    const j = states.indexOf(a.state),
      scale = Number.isFinite(options.scale) ? Math.min(10, Math.max(0.2, options.scale)) : 1;
    const z =
      (j === 2
        ? 1
        : j === 0 && i === 2
          ? 0.665
          : j === 0
            ? 0.53
            : j === 4
              ? 0.55
              : j === 15 || j === 16
                ? 0.535
                : 0.6) * scale;
    g = ctx;
    motion = dynamics(a, !!options.reduceMotion);
    motion.dark = options.dark !== false;
    motion.companionOnly = options.companionOnly;
    if (j === 0 && options.duetLayer && options.nativePhase === undefined) {
      const age = motion.reduced ? Infinity : options.tapAgeMs;
      motion.duet = {
        age, scale,
        layer: options.duetLayer, detail: options.propDetail !== false,
        pose: winterPose(themes[i - 1], age),
      };
    }
    // Native themes have a finite eight-frame loop: idle motion belongs to
    // the character, never to the tip, press, drag, or contact animation.
    const loop =
      options.nativePhase === undefined
        ? null
        : nativeLoop(options.nativePhase, z, j === 0 ? 2.15 : j === 3 || j === 4 ? 0.95 : 1.7);
    motion.native = !!loop;
    motion.blink = loop ? loop.blink : false;
    motion.lift = loop ? loop.y : 0;
    motion.sway = loop ? loop.x : 0;
    motion.s = loop ? loop.s : 0;
    motion.c = loop ? loop.c : 0;
    motion.idle = 0;
    if (loop) motion.wake = 0;
    g.save();
    try {
      g.translate(x, y);
      if (!motion.reduced && options.trail !== false && (j === 0 || j === 6))
        streak(history, x, y, a.timeMs, j === 6, scale);
      if (!motion.duet && options.accent !== false && (j === 0 || j === 1)) tapAccent(x, y, scale);
      g.scale(z, z);
      paintState(j);
    } finally {
      glow = 0;
      flick = 0;
      g.restore();
      g = null;
      motion = null;
    }
  };
}
