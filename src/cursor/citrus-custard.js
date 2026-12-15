// SPDX-License-Identifier: GPL-3.0-only
// VibePaw · Lulu × Usagi. Input-driven preview compositor, no installation or listeners.
// Coordinates are CSS px at scale 1; (x,y) is always the functional point, never a sprite centre.
import { nativeLoop } from "./cursor-kit.js";
import { drawLulu } from "./capybara-renderer.js";
import { drawUsagi } from "./usagi-renderer.js";

const TAU = 2 * Math.PI;
const clamp = (v) => Math.min(1, Math.max(0, v));
const ramp = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const states = new Set([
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
]);
const axes = { vertical: Math.PI / 2, horizontal: 0, diagonal1: Math.PI / 4, diagonal2: -Math.PI / 4 };
const trailStates = new Set([
  "normal",
  "help",
  "working",
  "handwriting",
  "move",
  "alternate",
  "link",
  "pin",
  "person",
]);
const petalInk = "#603337";
const rindInk = "#6c391f";
const flashGap = 240; // One full flourish per 240 ms. Minor contact feedback remains immediate.
const trajectoryLife = 350;

export function createPair(theme) {
  if (!["capybara", "usagi"].includes(theme)) throw new RangeError("Not a Lulu / Usagi theme");
  const bunny = theme === "usagi";
  let state = "normal",
    down,
    heldAt,
    dragging,
    ended,
    release,
    impact,
    t0,
    vx,
    vy,
    history,
    previous,
    touchCount,
    press,
    ox,
    oy,
    stroke,
    travel,
    lastTurn,
    direction,
    stretch;
  function reset() {
    down = dragging = ended = false;
    heldAt = release = impact = press = -Infinity;
    t0 = 0;
    ox = oy = vx = vy = travel = stretch = touchCount = 0;
    lastTurn = 0;
    direction = 1;
    history = [];
    previous = null;
    stroke = null;
  }
  reset();
  function input(e) {
    const t = e.timeMs ?? e.timeStamp ?? 0;
    const x = e.x ?? e.clientX ?? 0,
      y = e.y ?? e.clientY ?? 0;
    if (e.type === "pointerleave" || e.type === "pointercancel" || e.type === "lostpointercapture") {
      reset();
      return;
    }
    if (states.has(e.state) && e.state !== state) {
      reset();
      state = e.state;
      t0 = t;
    }
    if (e.type === "statechange") return;
    if (e.type === "pointerdown") {
      if (down || e.button > 0) return;
      down = true;
      dragging = false;
      ended = false;
      heldAt = t;
      ox = x;
      oy = y;
      travel = 0;
      release = -Infinity;
      previous = { x, y, t };
      if (t - impact >= flashGap) {
        impact = t;
        touchCount++;
      }
      press = t;
    }
    if (e.type === "pointermove") {
      const prev = previous;
      previous = { x, y, t };
      if (!prev) return;
      const dx = x - prev.x,
        dy = y - prev.y,
        dt = Math.max(2, t - prev.t),
        dist = Math.hypot(dx, dy);
      if (down && e.buttons === 0) {
        down = false;
        release = t;
        ended = dragging;
        dragging = false;
      }
      if (down && Math.hypot(x - ox, y - oy) >= 2.4) dragging = true;
      if (down) travel += dist;
      if (dx && Math.sign(dx) !== direction) {
        lastTurn = t;
        direction = Math.sign(dx);
      }
      if (dist > 0.01) {
        const mix = 1 - Math.exp(-dt / 40);
        vx = vx * Math.exp(-dt / 55) + (dx / dt) * mix;
        vy = vy * Math.exp(-dt / 55) + (dy / dt) * mix;
        if (state in axes)
          stretch = clamp(Math.abs((x - ox) * Math.cos(axes[state]) + (y - oy) * Math.sin(axes[state])) / 28);
        if (trailStates.has(state)) {
          if (dt > 115 || dist > 240) {
            history = [];
            stroke = null;
          }
          if (!stroke && dt <= 115 && dist <= 240) {
            history.push({ ...prev });
            stroke = prev;
          }
          if (!stroke) {
            history.push(previous);
            stroke = previous;
          }
          if (Math.hypot(x - stroke.x, y - stroke.y) > 2.4 && t - stroke.t >= 7) {
            history.push({ x, y, t });
            stroke = previous;
            if (history.length > 48) history.shift();
          }
        }
      }
    }
    if (e.type === "pointerup" && down) {
      down = false;
      release = t;
      ended = dragging;
      dragging = false;
    }
  }
  function sample(time, reduce = false) {
    const age = time - impact,
      up = time - release;
    const sec = reduce ? 0 : (time - t0) * 0.001;
    const afterMove = previous && time >= previous.t ? time - previous.t : Infinity;
    const atten = reduce ? 0 : Math.exp(-afterMove / 76);
    const speed = clamp((Math.hypot(vx, vy) * atten) / 1.23);
    const tap = reduce ? (down ? 1 : 0) : ramp(0, 80, time - press) * (1 - ramp(92, 224, time - press));
    const back = reduce ? 0 : ramp(82, 176, age) * (1 - ramp(176, 324, age));
    const hold = reduce ? (down ? 1 : 0) : ramp(0, 100, time - heldAt) * (down ? 1 : 1 - ramp(0, 176, up));
    const pull = dragging || ended ? (reduce ? (dragging ? 1 : 0) : hold) : 0;
    const settle = reduce || !ended ? 0 : ramp(0, 86, up) * (1 - ramp(86, 238, up));
    return {
      sec,
      tap,
      back,
      hold,
      pull,
      settle,
      age: reduce ? Infinity : age,
      speed,
      turn: reduce ? 0 : (1 - ramp(0, 180, time - lastTurn)) * speed,
      direction,
      travel,
      down,
      dragging,
      stretch: stretch * pull,
      lean: Math.tanh(vx * atten),
      rise: Math.tanh(vy * atten),
      touchCount,
      up,
    };
  }
  function draw(g, x, y, time, options = {}) {
    const { scale = 1, dark = true, reduceMotion = false, trail = true } = options;
    if (!(scale > 0)) return;
    const pose = sample(time, reduceMotion);
    g.save();
    try {
      g.lineCap = "round";
      g.lineJoin = "round";
      g.setLineDash([]);
      if (trail && !reduceMotion && trailStates.has(state)) wake(g, time, scale, history, bunny, dark, state);
      g.translate(x, y);
      g.scale(scale, scale);
      const extra = state === "normal" ? 1.48 : state === "busy" ? 0.55 : 1.5;
      const loop = options.nativePhase === undefined ? null : nativeLoop(options.nativePhase, scale, extra);
      stage(g, bunny, state, pose, dark, loop, options.companionOnly);
    } finally {
      g.restore();
    }
  }
  return { draw, input, reset };
}

// Shrinking, divergent filaments age independently. No ring is stamped at pointermove.
function wake(g, time, z, points, b, dark, state) {
  const duration = state === "handwriting" ? 220 : trajectoryLife;
  const ink = b ? "#f6a8ba" : "#ffb24c",
    parallel = b ? "#ffde82" : "#a5d986";
  if (points.length < 2) return;
  g.save();
  for (let k = 1; k < points.length; k++) {
    const p = points[k - 1],
      n = points[k],
      a = (time - n.t) / duration;
    if (a < 0 || a > 1 || n.t - p.t > 112) continue;
    const dx = n.x - p.x,
      dy = n.y - p.y,
      len = Math.hypot(dx, dy);
    if (len < 0.35) continue;
    const v = clamp(len / Math.max(1, n.t - p.t) / 1.3);
    if (v < 0.06) continue;
    const power = (1 - a) * (1 - a) * (0.21 + 0.79 * v),
      w = (1 - a) * (0.45 + v * 1.55);
    const ox = -dy / len,
      oy = dx / len;
    for (let j = 0; j < (state === "handwriting" ? 1 : 2); j++) {
      const shift = j ? (1.35 + a * 9) * Math.sin(n.t * 0.018) * v : 0;
      g.globalAlpha = power * (dark ? 0.84 : 0.94) * (j ? 0.78 : 1);
      g.beginPath();
      g.moveTo(p.x + z * ox * shift, p.y + z * oy * shift);
      g.lineTo(n.x + z * ox * shift, n.y + z * oy * shift);
      g.lineWidth = Math.max(0.12, w * z * (j ? 0.59 : 1));
      g.strokeStyle = j ? parallel : ink;
      g.stroke();
    }
    if (v > 0.28 && Math.floor(n.t / 49) !== Math.floor(p.t / 49) && state !== "handwriting") {
      const d = Math.cos(n.t * 0.021) * z * (4 + a * 17),
        r = z * (1 - a) * (0.6 + 1.4 * v);
      g.globalAlpha = (1 - a) * 0.9;
      g.fillStyle = parallel;
      g.save();
      g.translate(n.x + ox * d, n.y + oy * d + 5 * z * a * a);
      g.rotate(a * 3 + n.t * 0.01);
      if (b) {
        g.scale(r, r);
        g.fill(new Path2D("M0 -1.5 Q.3 -.2 1.2 0 Q.3 .3 0 1.5 Q-.3 .2 -1.2 0 Q-.3 -.2 0 -1.5Z"));
      } else {
        g.beginPath();
        g.ellipse(0, 0, r * 0.55, r * 1.23, 0.7, 0, TAU);
        g.fill();
      }
      g.restore();
    }
  }
  g.restore();
}

function stage(g, b, state, p, dark, loop, companionOnly) {
  const native = !!loop;
  // Capybara's right paw meets x=63 when the loop carries it outward.
  // Hold that body about 1.5px left and drop the positive sway. Usagi is unchanged.
  if (loop && !b && state !== "horizontal") loop.x = Math.min(loop.x, 0) - 1.5;
  const { sec, tap, back, hold, pull, age, speed, lean, rise, settle, travel, turn } = p;
  const ink = b ? petalInk : rindInk,
    main = b ? "#ffc85a" : "#ff9d31",
    soft = b ? "#fff2cb" : "#ffe883";
  const accent = b ? "#f28ca0" : "#78ae62",
    motion = loop ? loop.s : Math.sin(sec * 3.7),
    stride = Math.sin(sec * 15);
  const blink = loop ? loop.blink : (sec + 0.1) % 4.15 > 4.025;
  const flick = age < 335 ? Math.sin((age - 65) * 0.028) * (1 - ramp(65, 335, age)) * ramp(45, 110, age) : 0;
  const transform = (x, y, k, ang, f) => {
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    g.scale(k, k);
    f();
    g.restore();
  };
  const gradient = (x, y, X, Y, stops) => {
    const v = g.createLinearGradient(x, y, X, Y);
    stops.forEach(([t, c]) => v.addColorStop(t, c));
    return v;
  };
  function path(d, c, edge = null, w = 1) {
    const s = new Path2D(d);
    if (c) {
      g.fillStyle = c;
      g.fill(s);
    }
    if (edge) {
      g.lineWidth = w;
      g.strokeStyle = edge;
      g.stroke(s);
    }
  }
  const line = (d, c, w) => path(d, null, c, w);
  function oval(x, y, rx, ry, c, edge = null, w = 0.8, a = 0) {
    g.beginPath();
    g.ellipse(x, y, rx, ry, a, 0, TAU);
    if (c) {
      g.fillStyle = c;
      g.fill();
    }
    if (edge) {
      g.strokeStyle = edge;
      g.lineWidth = w;
      g.stroke();
    }
  }
  const dot = (x, y, r, c, edge, w) => oval(x, y, r, r, c, edge, w);
  function arc(x, y, r, a, z, c, w) {
    g.beginPath();
    g.arc(x, y, r, a, z);
    g.strokeStyle = c;
    g.lineWidth = w;
    g.stroke();
  }
  function spark(x, y, r, c = main, angle = 0) {
    if (r < 0.01) return;
    transform(x, y, r, angle, () =>
      path("M0 -1 Q.18 -.14 .86 0 Q.15 .18 0 1 Q-.18 .14 -.86 0 Q-.15 -.18 0 -1Z", c, ink, 0.095),
    );
  }
  function leaf(x, y, r, a = 0) {
    transform(x, y, r, a, () => {
      path("M-.96 .1 Q-.3 -1 .93 -.08 Q.23 .78 -.96 .1Z", "#8bc373", "#416642", 0.16);
      line("M-.72 .08 L.4 -.06", "#d7ed9b", 0.12);
    });
  }
  function fruit(x, y, r, a = 0) {
    transform(x, y, r, a, () => {
      oval(
        0,
        0,
        1,
        0.88,
        gradient(-0.7, -0.8, 0.75, 0.75, [
          [0, "#ffdf7c"],
          [0.59, "#ffa432"],
          [1, "#f58029"],
        ]),
        ink,
        0.16,
      );
      leaf(0.3, -0.84, 0.63, -0.39);
      oval(-0.46, -0.32, 0.19, 0.095, "#fff2a9", null, 0, -0.48);
    });
  }
  function ears(x, y, r, a) {
    transform(x, y, r, a, () => {
      for (const sign of [-1, 1]) {
        oval(sign * 0.38, -0.59, 0.31, 0.78, "#fff1cc", ink, 0.13, sign * 0.27);
        oval(sign * 0.4, -0.61, 0.12, 0.51, "#f3a4a4", null, 0, sign * 0.27);
      }
    });
  }
  function spray(x, y, k = 1, offset = -1.7) {
    if (age < 88 || age > 428) return;
    const phase = clamp((age - 88) / 340),
      d = 1 - Math.pow(1 - phase, 3);
    g.save();
    g.globalAlpha *= ramp(0.004, 0.106, phase) * (1 - ramp(0.36, 1, phase));
    for (let i = -2; i <= 2; i++) {
      const a = offset + i * 0.68,
        r = k * (2 + (i % 2 ? 9 : 13) * d);
      const X = x + r * Math.cos(a),
        Y = y + r * Math.sin(a) + 5 * k * phase * phase;
      if (b) spark(X, Y, (i % 2 ? 1.5 : 2.4) * k * (1 - phase * 0.7), i % 2 ? accent : main, phase * 2.2);
      else if (i === -1) leaf(X, Y, k * 2.5, a + d * 1.65);
      else oval(X, Y, k * (0.52 + 0.44 * (1 - phase)), k * 1.71, "#ffc752", "#aa692c", 0.41, a - 1.57);
    }
    g.restore();
  }
  function reach(ax, ay, tx, ty, k = 1) {
    const mx = (ax + tx) * 0.5 - 0.71 * k,
      my = (ay + ty) * 0.5 + (1.7 - tap * 0.95) * k;
    const d = "M" + ax + " " + ay + " Q" + mx + " " + my + " " + tx + " " + ty;
    line(d, ink, 4.65 * k);
    line(d, b ? "#fcf0cc" : "#ffe36a", 3.18 * k);
    oval(tx, ty, 2.03 * k, 1.77 * k, b ? "#fcf0cc" : "#ffe46f", ink, 0.74 * k, Math.atan2(my - ty, mx - tx));
    if (!b)
      line(
        "M" + (tx - 0.52 * k) + " " + (ty - 0.72 * k) + " q" + 0.52 * k + " 0 " + 0.72 * k + " " + 0.43 * k,
        "#e4a942",
        0.39 * k,
      );
  }
  function actor(x, y, k, a = 0, props = {}, propsU = {}) {
    const clear = state !== "horizontal";
    if (loop && clear) {
      x += loop.x;
      y += loop.y;
      if (b && loop.c > 0.25 && !["text", "handwriting", "precision"].includes(state)) {
        propsU = { ...propsU, armR: "wave" };
      }
    }
    const wink = tap > 0.54,
      walk = speed > 0.32;
    if (b) {
      drawUsagi(g, {
        cx: x,
        cy: y,
        sx: k * (1 + tap * 0.055),
        sy: k * (1 - tap * 0.069 + back * 0.033),
        rot: a,
        earLTilt: -0.18 - 0.1 * motion - 0.31 * lean - 0.24 * tap - (loop && clear ? 0.26 * loop.c : 0),
        earRTilt: 0.17 - 0.27 * lean + 0.17 * back + (loop && clear ? 0.2 * loop.c : 0),
        earLBend: -3 - 6 * lean + 6 * turn - (loop && clear ? 4 * loop.c : 0),
        earRBend: 6 + 4 * motion - 9 * lean + 14 * tap - 7 * back + (loop && clear ? 7 * loop.c : 0),
        legPose: walk ? (stride > 0 ? "runA" : "runB") : "stand",
        eyeL: blink ? "closed" : "open",
        eyeR: blink ? "closed" : wink ? "winkR" : "open",
        mouth: wink || speed > 0.35 ? "open" : "w",
        faceX: -1.45 + lean * 1.2,
        faceY: 0.36 + 0.74 * rise,
        ...propsU,
      });
    } else {
      drawLulu(g, {
        cx: x,
        cy: y,
        scale: k,
        bodyRot: a,
        headRot: -0.045 * motion - 0.09 * tap,
        squashX: 1 + 0.038 * tap,
        squashY: 1 - 0.051 * tap + 0.025 * back,
        earKick: 0.083 * motion + 0.14 * back + (loop ? 0.3 * loop.c : 0),
        tanRot: 0.12 * motion - 0.38 * lean + 0.51 * back + (loop ? 0.55 * loop.c : 0),
        tanBob: -speed * (1.5 + Math.abs(stride) * 2.1) - 5.9 * back + (loop ? 2.5 * loop.s : 0),
        eyeL: blink ? "happy" : "normal",
        eyeR: blink || wink ? "happy" : "normal",
        mouth: wink ? "laugh" : "smile",
        gazeX: -0.92 + lean * 0.7,
        gazeY: 0.47 + 0.62 * rise,
        armRotR: 0.13 * motion + 0.28 * back + (loop ? 0.32 * loop.c : 0),
        ...props,
      });
    }
  }

  // Preserve the approved mandarin silhouette, original NW axis and flesh segments.
  function citrus() {
    const outline = "M0 0 L-24 46 Q-24 53 -15 58 Q0 66 15 58 Q24 53 24 46 Z";
    path(
      outline,
      gradient(-19, 29, 20, 61, [
        [0, "#ffde91"],
        [0.55, "#f8ad44"],
        [1, "#e78038"],
      ]),
      "#713d2d",
      1.8,
    );
    path("M0 4 L-20 46 Q0 62 20 46 Z", "#fff1ac", "#e5ab61", 0.7);
    path(
      "M0 9 L-17 45 Q-7 52 -1.3 50 Z",
      gradient(0, 9, 5, 54, [
        [0, "#ffe5a0"],
        [0.5, "#ffb34f"],
        [1, "#ff8f31"],
      ]),
    );
    path("M0 9 L17 45 Q7 52 1.3 50 Z", "#f4a14a");
    line("M0 8 L-7 49 M0 8 L8 48", "#ffeeb4", 0.85);
    line("M-18 49 Q0 62 18 49", "#fbd876", 1.3);
    g.save();
    g.translate(4, 56);
    g.rotate(-0.43 * flick);
    g.translate(-4, -56);
    path("M1 54 Q13 44 16 49 Q15 56 4 57 Z", "#72a875", "#597d57", 0.7);
    g.restore();
    for (const [x, y] of [
      [-8, 39],
      [-11, 43],
      [-5, 45],
      [8, 36],
      [11, 43],
      [6, 46],
    ])
      dot(x, y, 0.55, "#fff1aa");
  }

  // A pointed shooting star, twin soft candy tails split like ears. The star is rigid.
  function meteor() {
    transform(0, 28, 1, 0.1 * flick - 0.045 * lean, () => {
      path(
        "M-8 -4 C-12 5 -15 21 -11 29 Q-6 36 -2.1 25 L2 0Z",
        gradient(-9, 2, -4, 31, [
          [0, "#f69583"],
          [1, "#ffefbb"],
        ]),
        ink,
        1.9,
      );
      path(
        "M-1 0 Q1 23 6 31 C10 37 17 32 15 24 C14 16 10 4 7 -3Z",
        gradient(0, 0, 8, 27, [
          [0, "#f29aa7"],
          [1, "#fff2c5"],
        ]),
        ink,
        1.9,
      );
      line("M-4.4 4 Q-9 20 -8 25 M4.6 6 Q10 18 10.7 26", "#fff4dd", 2);
    });
    path(
      "M0 0 L7.2 16.8 L22.1 21.2 L11.9 29 L14.3 43.1 L0 36.2 L-14.2 43.1 L-11.6 29 L-22.1 21.2 L-7.3 16.8Z",
      gradient(-11, 4, 9, 42, [
        [0, "#fff5c8"],
        [0.47, "#ffe57c"],
        [1, "#f9ab44"],
      ]),
      ink,
      2.13,
    );
    path("M0 5 L0 23.6 L-6.1 18Z M-17.5 21.5 L0 23.6 L-10.1 28Z M-11.8 39.6 L0 23.6 L0 34.3Z", "#fff4bf");
    path("M0 23.6 L17.94 21.51 L10 28Z M0 23.6 L11.6 39.6 L0 34.3Z", "#ffbb58");
    path("M0 18 L6.2 24.1 L0 30.6 L-6.2 24.1Z", "#ef8da0", "#9b4d53", 1.15);
    path("M0 19.4 L0 24 L-4.4 24Z", "#fff2d5");
    spark(0.4, 23.6, 2, "#fff8dc");
  }
  function mainShape(k = 1) {
    transform(0, 0, k * 0.565, -Math.PI * 0.185, b ? meteor : citrus);
  }

  // Reach the rear edge, not the hotspot. Both paws are accounted for, the prop is painted last.
  function normal() {
    const cx = b ? 20.1 : 25.15,
      cy = b ? 15.91 : 20.8;
    const contact = tap,
      rest = (1 - contact) * ((b ? 5.3 : 4.2) + 0.7 * motion + speed) + (b ? 1.5 : 1.7) + back;
    const handX = cx + rest,
      handY = cy + (1 - contact) * (2.1 + 0.5 * motion - 2 * speed);
    const x = cx + (b ? 19.2 : 17.9) - 3.05 * contact + 1.36 * back + 1.2 * speed;
    const y = cy - (b ? 0.64 : 1.85) - 1.76 * contact - 1.84 * speed + 0.49 * motion - back;
    const ox = loop ? loop.x : 0,
      oy = loop ? loop.y : 0;
    reach(x + ox - 6.5, y + oy + (b ? 7.4 : 4.8), handX, handY, 0.94);
    if (loop) {
      const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * loop.c);
      g.save();
      g.globalAlpha *= twinkle;
      spark(x + ox - 7, y + oy - 12, 1.35 + 0.85 * (0.5 + 0.5 * loop.s), b ? "#fff4b8" : "#ffe56a", loop.c);
      g.restore();
    }
    actor(
      x,
      y,
      b ? 0.365 : 0.478,
      -0.14 * contact + 0.052 * motion - 0.105 * lean + 0.13 * back,
      { armL: "none", armR: speed > 0.57 ? "spread" : "rest", gazeY: 0.87 },
      {
        armL: "hidden",
        armR: back > 0.3 ? "out" : speed > 0.56 ? "front" : "down",
        mouth: contact > 0.38 ? "open" : "w",
        faceY: 0.8,
      },
    );
    if (companionOnly) return;
    mainShape();
    spray(cx, cy, 0.72, -2.15);
  }
  function label() {
    const isHelp = state === "help",
      isWork = state === "working",
      isPin = state === "pin";
    const bx = 24.23,
      by = 3.34 - 1.53 * tap + 0.52 * motion;
    mainShape(0.82);
    const ry = 22 + 0.57 * motion - 1.13 * tap;
    actor(
      39.4,
      ry,
      b ? 0.303 : 0.419,
      -0.109 - 0.064 * motion + 0.038 * back,
      {
        gazeY: -0.63,
        armL: isWork ? "none" : isPin ? "type" : "rest",
        cool: isWork,
        glintT: (sec * 0.92) % 1,
        mouth: isHelp ? "shock" : isPin ? "smile" : "laugh",
        armR: isWork ? "none" : state === "person" ? "wave" : "rest",
      },
      {
        brows: isHelp ? "curious" : "normal",
        mouth: isHelp ? "o" : isWork ? "w" : "open",
        armL: isWork ? "hidden" : isHelp ? "chin" : isPin ? "front" : "down",
        armR: isWork ? "hidden" : state === "person" ? "wave" : "down",
        faceY: -0.8,
      },
    );
    transform(bx, by, 1 + 0.08 * back, -0.07 * motion, () => {
      if (isPin) {
        path("M0 10 C-1 7 -7 2 -7 -2 A7 7 0 1 1 7 -2 C7 2 1 7 0 10Z", "#f07869", ink, 1.15);
        dot(0, -2, 3.4, soft, ink, 0.75);
        if (b) spark(0, -2, 2.45, "#ffa0ac");
        else leaf(1, -8.7, 3.2, -0.4);
        return;
      }
      if (b) ears(0, -5.6, 4, 0.09);
      else leaf(3, -6.8, 4.1, -0.4);
      dot(0, 0, 7.12, soft, ink, 1.12);
      if (isHelp) {
        line("M-2.4 -2.15 C-2.4 -5.45 3.33 -5.21 2.81 -1.65 Q2.75 -.43 .4 .68 L.4 1.55", ink, 1.82);
        dot(0.4, 4, 1.03, ink);
      } else if (isWork) {
        arc(0, 0, 5.1, 0, TAU, accent, 1.46);
        transform(0, 0, 1, sec * 4, () => line("M0 -3.69 V0 L2.52 .25", ink, 1.19));
        dot(0, 0, 1, ink);
      } else {
        dot(0, -2.1, 2.38, ink);
        path("M-4.4 3.81 C-4.1 -.68 4.1 -.68 4.4 3.81 Q0 6.9 -4.4 3.81Z", ink);
      }
    });
    if (isWork) {
      transform(39, 31, 1, 0, () => {
        path("M-9 -3 H9 L10 2 Q10 3 8 3 H-8 Q-10 3 -10 2Z", b ? "#acd4df" : "#cae8ac", ink, 0.9);
        for (let i = -3; i <= 3; i++)
          path(
            "M" + (i * 2.4 - 0.86) + " -1.6 h1.72 v2.3 h-1.72Z",
            i === (Math.floor(sec * 8) % 7) - 3 ? accent : "#fff8d6",
          );
        for (const sign of [-1, 1])
          oval(
            5.25 * sign,
            -2.98 + 0.84 * sign * Math.sin(sec * 13),
            1.98,
            1.63,
            b ? "#fcf0cc" : "#ffe36a",
            ink,
            0.7,
            -sign * 0.36,
          );
      });
    }
    spray(bx, by, 0.72);
  }
  function text() {
    // Stems have one opaque contrast colour and no external matte. Width is invariant during selection.
    const edge = dark ? (b ? "#b46a76" : "#ad6c3f") : ink,
      tug = pull * (0.75 + 0.25 * Math.sin(travel * 0.34 + sec * 9));
    // System cursors cross unknown backgrounds. The caret needs both tones,
    // without adding a white sticker silhouette around the companion.
    if (native) line("M0 -7.9 V7.9", "#ffe5ba", 3);
    line("M0 -7.9 V7.9", dark ? "#fff6dc" : "#493537", 1.4);
    for (const sign of [-1, 1]) {
      transform(0, 0, 1, sign < 0 ? 0 : Math.PI, () => {
        if (!b) {
          path("M-4.14 -9.82 Q-.2 -7.46 4.14 -9.82 L3.74 -8.12 Q0 -5.76 -3.74 -8.12Z", "#ffb33f", edge, 0.62);
          if (sign < 0) leaf(1.62, -9.52, 1.91, -0.47 - 0.21 * tug);
          else line("M-2.96 -8.75 L-1.55 -8.27", "#fff0a3", 0.6);
        } else {
          path(
            "M0 -8.1 C-1.57 -10.3 -4.74 -11.42 -4.31 -9.35 Q-3.72 -7.39 -.65 -7.62 L.65 -7.62 Q3.72 -7.39 4.31 -9.35 C4.74 -11.42 1.57 -10.3 0 -8.1Z",
            "#f293a0",
            edge,
            0.54,
          );
          spark(0, -8.34, 1.86, "#ffe475", 0.08 * tug);
        }
      });
    }
    const x = (b ? 13.84 : 13.23) - 1.72 * tug + 0.65 * settle;
    const y = (b ? 0.57 : 0.12) + 0.26 * tug - 0.29 * settle;
    const tx = 6.82 - 1.79 * tug - 0.7 * tap,
      ty = 6.62 - 0.58 * tug + 0.44 * motion;
    if (hold > 0.08) {
      line("M3.73 9.05 Q4.26 8.12 " + tx + " " + ty, ink, 1.04);
      line("M3.73 9.05 Q4.26 8.12 " + tx + " " + ty, accent, 0.63);
    }
    reach(x - 3.12 + (loop ? loop.x : 0), y + (b ? 4.66 : 2.68) + (loop ? loop.y : 0), tx, ty, 0.494);
    actor(
      x,
      y,
      b ? 0.204 : 0.246,
      -tug * 0.163 + 0.095 * settle,
      { armL: "none", armR: "type", mouth: pull > 0.35 ? "laugh" : "smile", tanBob: -1.8 * tug, gazeY: 0.74 },
      {
        armL: "hidden",
        armR: pull > 0.36 ? "out" : "down",
        mouth: pull > 0.52 ? "open" : "w",
        earLen: 27,
        earRBend: 2 + 6 * tug,
        faceY: 1,
      },
    );
    if (settle > 0.12) {
      if (b) spark(6.5, 5.1, 1.62 * settle);
      else leaf(6.2, 5.4, 1.53 * settle, -settle);
    }
  }
  function busy() {
    // An orange wheel / two-tailed orbit. Opposing gaps and spokes, not a generic spinner.
    const a = sec * (b ? 3.15 : 2.29) + 0.8 * tap;
    if (!b) {
      for (let i = 0; i < 8; i++) {
        const q = (i * TAU) / 8 + a,
          open = i === 0 ? 0.43 : 0.65;
        arc(0, 0, 21.7, q, q + open, ink, 6.1);
        arc(0, 0, 21.7, q, q + open, i === 0 ? "#88bb72" : i === 1 ? "#ff9231" : "#ffc354", 4.36);
        arc(0, 0, 20.35, q + 0.04, q + open - 0.04, "#fff2a6", 0.87);
      }
      transform(0, 0, 1, a, () => leaf(22.6, 2.86, 5.16, 0.91));
    } else {
      for (const side of [0, Math.PI]) {
        arc(0, 0, 21, a + side, a + side + 2.62, ink, 4.85);
        arc(0, 0, 21, a + side, a + side + 2.62, side ? accent : main, 3.07);
        transform(0, 0, 1, a + side + 2.64, () => {
          spark(21, 0, 5.5, side ? main : accent, -0.18);
          dot(21, 0, 1.2, "#fff6d6");
        });
      }
    }
    actor(
      0,
      0.48 + 1.06 * motion,
      b ? 0.344 : 0.404,
      0.061 * motion,
      {
        eyeL: loop ? (loop.blink ? "happy" : "normal") : tap > 0.4 ? "happy" : "zen",
        eyeR: loop ? (loop.blink ? "happy" : "normal") : tap > 0.4 ? "happy" : "zen",
        mouth: tap > 0.4 ? "laugh" : "smile",
        armL: "type",
        armR: "type",
      },
      {
        legPose: "hidden",
        armL: "front",
        armR: "front",
        mouth: "o",
        eyeL: loop ? (loop.blink ? "closed" : "open") : "closed",
        eyeR: loop ? (loop.blink ? "closed" : "open") : "closed",
        earLen: 23,
        earLTilt: -0.24,
        earRTilt: 0.24,
        earRBend: 2.6 * motion,
      },
    );
  }
  function precision() {
    // Never cover the centre or rotate the axes. The mascot reads the reticle from the side.
    const d = 1.3 * (1 - hold),
      r = 10.8 + d;
    for (let i = 0; i < 4; i++) {
      transform(0, 0, 1, (i * Math.PI) / 2, () => {
        line("M3.2 0 H15.15", dark ? "#fff4d4" : ink, 1.3);
        if (!b) {
          arc(0, 0, r, 0.18, 1.39, ink, 3.6);
          arc(0, 0, r, 0.18, 1.39, main, 2.17);
          arc(0, 0, r - 0.67, 0.28, 1.28, "#fff2ac", 0.51);
        } else {
          transform(r * 0.8, r * 0.8, 1, 0, () =>
            path("M-6 0 H0 V-6 L-2.1 -4.41 V-2 H-4.6Z", i % 2 ? accent : main, ink, 0.77),
          );
        }
      });
    }
    dot(0, 0, 0.81, dark ? "#fff2ca" : ink);
    if (!b) leaf(-7.6, -11.84, 3.52, 0.24);
    else spark(-10, -10, 2.8);
    actor(
      29.78,
      5.12,
      b ? 0.33 : 0.43,
      -0.21 - 0.06 * hold,
      { gazeX: -1.33, gazeY: 0.5, armL: "type", eyeR: hold > 0.2 ? "happy" : "normal" },
      { eyeR: "winkR", armL: "chin", brows: "curious", mouth: "w", faceX: -2.1 },
    );
    if (age > 42 && age < 268) {
      const q = clamp((age - 42) / 226);
      g.save();
      g.globalAlpha *= 1 - q;
      arc(0, 0, 3.2 + q * 11, 0, TAU, accent, 1);
      g.restore();
    }
  }
  function writing() {
    transform(0, 0, 1, -Math.PI * 0.19, () => {
      if (b) {
        path("M0 0 L-5.3 9.91 L-3.62 14 H3.62 L5.3 9.91Z", soft, ink, 1.06);
        line("M0 1 V7.95", ink, 0.9);
        dot(0, 8, 1.26, ink);
        path("M-3.8 13 H3.8 L3.8 30 Q0 33 -3.8 30Z", "#ffa9af", ink, 1.05);
        line("M-2 15 V28", "#fff6d8", 1.1);
        ears(0, 29, 5.5, Math.PI + 0.18 * flick);
        spark(0, 20, 3.46);
      } else {
        path("M0 0 L-4.2 10 V31 Q0 33 4.2 31 V10Z", "#ffb541", ink, 1.22);
        path("M0 0 L-1.7 4.56 L1.8 4.56Z", ink);
        path("M-3.65 10 L-1.61 5.32 H1.61 L3.65 10Z", "#ffe5b3");
        line("M-2.1 11 V28", "#ffe69d", 1.06);
        fruit(0, 31, 4.51, Math.PI + 0.23 * flick);
      }
    });
    reach(26 + (loop ? loop.x : 0), 21.1 + (loop ? loop.y : 0), 23.18 - 2.14 * hold, 22.28 - 0.72 * hold + 0.37 * motion, 0.86);
    actor(
      32,
      16 - motion * 0.57,
      b ? 0.338 : 0.439,
      -0.17 - 0.12 * hold,
      { armL: "none", armR: "type", gazeY: 1.04, headRot: 0.07 * motion - 0.16 * hold },
      { armL: "hidden", armR: "chin", eyeL: "down", eyeR: "down", mouth: "w" },
    );
    spray(16, 23, 0.55);
  }
  function stop() {
    actor(
      28.7,
      5,
      b ? 0.338 : 0.429,
      0.07 * Math.sin(sec * 6) * tap,
      { armL: "spread", armR: "spread", mouth: "shock", eyeL: "shock", eyeR: "shock" },
      { armL: "hidden", armR: "hidden", armsCrossed: true, mouth: "o", sweat: 1 },
    );
    if (b) ears(0, -11.3, 5.35, -0.16);
    else leaf(5.1, -11.7, 5, -0.5);
    for (const [edge, w] of [
      [ink, 6.19],
      ["#f05c58", 4.37],
    ]) {
      arc(0, 0, 11.65, 0, TAU, edge, w);
      line("M-8 -8 L8 8", edge, w);
    }
    arc(0, 0, 11.03, 3.86, 4.73, "#ffb99b", 0.74);
    if (b) spark(8.2, 8.2, 2.72, soft);
    else path("M-3 -3 L-3 -.8 L.8 3 L3 3 L3 .8 L-.8 -3Z", "#ffb665");
  }

  function arrowHead(x, y, angle, k = 1) {
    transform(x, y, k, angle, () => {
      if (b) {
        path(
          "M0 0 L-9 -7.34 L-7.52 -2.64 L-12.43 0 L-7.52 2.64 L-9 7.34Z",
          gradient(-9, -5, -3, 5, [
            [0, "#fff1b6"],
            [0.51, "#ffcb51"],
            [1, "#f7a67d"],
          ]),
          ink,
          1.17,
        );
        path("M-2.15 0 L-7.31 -4.41 L-5.52 0 L-7.31 4.41Z", "#fffae0");
      } else {
        path("M0 0 L-10 -6.42 Q-14.28 0 -10 6.42Z", "#ff9e33", ink, 1.15);
        line("M-2 0 L-10.8 0 M-9.8 -4.26 Q-12.49 0 -9.8 4.26", "#ffed9e", 1.06);
      }
    });
  }
  function rail(length) {
    const d = "M0 0 H" + (length - 6.15);
    line(d, ink, 4.14);
    line(d, b ? "#f69aab" : "#f9d15d", 2.35);
    arrowHead(length, 0, 0, 0.89);
  }
  function resize() {
    const angle = axes[state],
      h = state === "horizontal",
      v = state === "vertical",
      d1 = state === "diagonal1";
    const d = (v || h ? 20.4 : 19.7) + p.stretch * 3.54 - 0.88 * settle;
    const x = h ? -lean * 2 : v ? 18.12 : 20.8,
      y = h ? -16.65 : v ? 2 : d1 ? -5.91 : 9.4;
    const rot = h ? -0.19 * lean : v ? -0.14 + 0.1 * rise : d1 ? 0.29 - 0.19 * pull : -0.31 - 0.06 * pull;
    actor(
      x,
      y + 0.5 * motion,
      b ? 0.304 : 0.383,
      rot,
      {
        armL: v ? "wave" : d1 ? "type" : h ? "spread" : "wave",
        armR: v ? "wave" : d1 ? "rest" : h ? "spread" : "rest",
        gazeY: h ? 0.85 : d1 ? 0.8 : -0.85,
        gazeX: h ? 0 : -1.13,
        legMode: v && pull > 0.15 ? "cheer" : "stand",
        legKick: pull,
      },
      {
        armL: v ? "up" : d1 ? "front" : "out",
        armR: v ? "out" : d1 ? "down" : "out",
        legPose: v ? "trotA" : "stand",
        mouth: pull > 0.2 ? "open" : "w",
        faceY: h ? 1.47 : d1 ? 0.94 : -1,
      },
    );
    transform(0, 0, 1, angle, () => {
      rail(d);
      transform(0, 0, 1, Math.PI, () => rail(d));
      if (b) spark(0, 0, 4.84, "#ffdc6a", 0.13 * pull);
      else fruit(0, 0, 3.36, -0.32 * lean - 0.22 * rise);
    });
  }
  function move() {
    const len = 16.24 + pull * 1.06;
    for (let j = 0; j < 4; j++) transform(0, 0, 1, (j * TAU) / 4, () => rail(len));
    if (b) spark(0, 0, 4.11, "#ffde72");
    else fruit(0, 0, 3.36);
    const x = 29.32 - 1.75 * lean,
      y = 4.92 - 1.27 * rise - 2.12 * pull + settle;
    const k = b ? 0.343 : 0.43;
    actor(
      x,
      y,
      k,
      -0.11 * lean + 0.08 * settle,
      { armL: "none", armR: "none", gazeX: -0.3, gazeY: 0.96, mouth: pull > 0.2 ? "laugh" : "smile" },
      {
        armL: "hidden",
        armR: "hidden",
        eyeL: "down",
        eyeR: "down",
        faceX: -0.1,
        faceY: -1.48,
        mouth: settle > 0.59 ? "o" : "w",
      },
    );
    const px = x - 1.27 * lean,
      py = y + (b ? 12.48 : 10.35) - 0.39 * pull + 0.86 * settle;
    transform(px, py, 1, -0.17 * lean + 0.08 * motion * pull, () => {
      if (b) {
        g.save();
        g.transform(1, 0, -0.21 * lean - 0.04 * motion * pull, 1 - 0.11 * settle, 0, 0);
        path("M-5.25 0 L-4.12 -5.24 Q0 -7.32 4.12 -5.24 L5.25 0Z", "#ffda64", ink, 0.84);
        oval(0, -5.24, 4.18, 1.55, "#a65334", ink, 0.73);
        line("M-3.1 -4.32 L-3.45 -1.45", "#fff4c7", 0.84);
        g.restore();
        oval(0, 0.44, 8.58, 1.95, "#ffeedf", ink, 0.81);
      } else {
        fruit(-2.85, -3.72, 3.33, -0.64);
        fruit(2.4, -4.65, 3.82, 0.05);
        path("M-8.1 -3.34 H8.1 L6.36 2.94 Q0 4.6 -6.36 2.94Z", "#afce79", ink, 0.87);
        line("M-6.58 -1.44 H6.58 M-3.15 -2 L-2.61 2.49 M2.67 -2 L2.31 2.49", "#ffedb3", 0.66);
      }
      for (const sign of [-1, 1])
        oval(sign * 7.35, -1.19, 1.97, 1.66, b ? "#fcf0cc" : "#ffe36a", ink, 0.79, 0.3 * sign);
    });
    if (settle > 0.19) {
      g.save();
      g.globalAlpha *= settle;
      arc(px, py, 10.1 + 3.3 * settle, 0.77, 2.38, main, 1.04);
      g.restore();
    }
  }
  function alternate() {
    const jump = Math.max(0, Math.sin(sec * 4.4)) * 0.45 + back * 1.15;
    line("M0 6 V30", ink, 6.91);
    line("M0 6 V30", b ? "#f596a7" : "#f6b649", 4.77);
    arrowHead(0, 0, -Math.PI / 2, 1.43);
    if (b) ears(0, 26.53, 5.24, Math.PI + 0.1 * flick);
    else fruit(0, 29, 4.91, 0.24 * flick);
    actor(
      23,
      18 - jump * 4.9 + tap * 0.9,
      b ? 0.34 : 0.43,
      -0.09 - 0.1 * jump,
      { armL: "cheer", armR: "cheer", legMode: "cheer", legKick: jump * 1.13, mouth: "laugh" },
      { armL: "wave", armR: "wave", legPose: "runA", mouth: "open", eyeR: "happy" },
    );
    spray(1, 23, 0.62);
  }
  function link() {
    // A pointing finger and a themed wrist, not an ordinary system hand recolour.
    actor(
      27.94,
      17.5 - 0.84 * back,
      b ? 0.337 : 0.43,
      -0.11 - 0.08 * tap,
      { armL: "rest", armR: "wave", mouth: "laugh" },
      { armL: "chin", armR: "wave", mouth: "open" },
    );
    g.save();
    g.scale(1, 1 - 0.08 * tap);
    if (b) {
      path(
        "M-2.8 14 V3 Q-2.8 0 0 0 Q3 0 3 3 V9 Q8.3 6.7 9 11 Q15.89 10.4 13.4 20 Q12.2 26 8.6 27.3 H-2 Q-5 25 -8.8 18.1 Q-10.7 13.1 -6.1 14.1L-2.8 16Z",
        "#fff1cf",
        ink,
        1.27,
      );
      line("M3 9 V12 M9 11 V13", "#934345", 0.72);
      path("M-2.78 24.57 Q3 26.58 10.75 24.27 L10.37 28 Q3.1 30.3 -2.74 28Z", "#f39aa3", ink, 1.03);
      ears(5.1, 26.12, 4.47, -0.23 * flick);
      spark(5.2, 26.41, 3.35);
    } else {
      path(
        "M-3.1 15 V3.45 C-3.1 -1.13 3.12 -1.13 3.12 3.42 V8.9 Q7.7 7.11 8.02 10.59 Q12.49 9.6 12.74 13 Q17.32 13.42 13.1 21.6 Q11 26 9.66 27 H-1.76 C-3.42 25.47 -9.26 18.73 -8.34 15.38 Q-6.96 12.4 -3.1 15Z",
        "#ffdc78",
        ink,
        1.28,
      );
      line("M3 8.7 V12.4 M8.02 10.4 V13.64 M12.74 13 V15.41", "#9c602f", 0.76);
      path("M-3 24 H11.3 V28.81 Q3.52 30.76 -3 28.81Z", "#98c77d", ink, 1);
      fruit(4.1, 25.3, 4.21, 0.25 * flick);
    }
    g.restore();
    spray(0, 0.12, 0.88);
  }
  switch (state) {
    case "normal":
      normal();
      break;
    case "help":
    case "working":
    case "pin":
    case "person":
      label();
      break;
    case "busy":
      busy();
      break;
    case "precision":
      precision();
      break;
    case "text":
      text();
      break;
    case "handwriting":
      writing();
      break;
    case "unavailable":
      stop();
      break;
    case "move":
      move();
      break;
    case "alternate":
      alternate();
      break;
    case "link":
      link();
      break;
    default:
      resize();
  }
}
