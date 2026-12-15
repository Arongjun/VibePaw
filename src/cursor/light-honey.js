// SPDX-License-Identifier: GPL-3.0-only
// VibePaw · 光系 / 蜂蜜小铺 · shared companion painter.
// Character references: supplied VibePaw docs/assets/pets/dimo.png,
// src/pet/live3d-dimo.js & src/cursor/rilakkuma-renderer.js. No global input.
import { nativeLoop } from "./cursor-kit.js";
import { drawRilakkuma, drawPancakeStack } from "./rilakkuma-renderer.js";

const PI = Math.PI,
  TAU = PI * 2;
const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n));
const mix = (a, b, f) => a + (b - a) * f;
const smooth = (t) => {
  t = clamp(t);
  return t * t * (3 - 2 * t);
};
const pulse = (age, at, end) =>
  age < 0 || age > end ? 0 : age < at ? smooth(age / at) : 1 - smooth((age - at) / (end - at));
const point = (x, y, ang) => [x * Math.cos(ang) - y * Math.sin(ang), x * Math.sin(ang) + y * Math.cos(ang)];
const pathCache = new Map();
const getPath = (str) => {
  let p = pathCache.get(str);
  if (!p) {
    p = new Path2D(str);
    if (pathCache.size < 112) pathCache.set(str, p);
  }
  return p;
};
const inkBlue = "#203963",
  inkBrown = "#59331f";
const beam = {
  ink: inkBlue,
  top: "#d9fbff",
  mid: "#6ccbff",
  deep: "#4078e7",
  more: "#254bad",
  gem: "#ffeb47",
  spec: "#e9fffe",
  fx: "#72dcff",
  back: "#6b94ed",
};
const syrup = {
  ink: inkBrown,
  top: "#fff2a1",
  mid: "#ffbb37",
  deep: "#e47620",
  more: "#a3501f",
  gem: "#ffe139",
  spec: "#fff8ce",
  fx: "#feb63e",
  back: "#e9872e",
};

function brush(g) {
  function path(d, fill, stroke, w = 1.2) {
    const p = getPath(d);
    if (fill) {
      g.fillStyle = fill;
      g.fill(p);
    }
    if (stroke) {
      g.strokeStyle = stroke;
      g.lineWidth = w;
      g.stroke(p);
    }
  }
  function line(d, c, w) {
    path(d, null, c, w);
  }
  function dot(x, y, rx, col, stroke, w = 1, ry = rx, rot = 0) {
    g.beginPath();
    g.ellipse(x, y, rx, ry, rot, 0, TAU);
    if (col) {
      g.fillStyle = col;
      g.fill();
    }
    if (stroke) {
      g.strokeStyle = stroke;
      g.lineWidth = w;
      g.stroke();
    }
  }
  function grad(x0, y0, x1, y1, ...stops) {
    const d = g.createLinearGradient(x0, y0, x1, y1);
    stops.forEach((c, i) => d.addColorStop(i / (stops.length - 1), c));
    return d;
  }
  function stroke(x1, y1, x2, y2, c, w) {
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.strokeStyle = c;
    g.lineWidth = w;
    g.stroke();
  }
  function shape(x, y, a, s, fn, sy = s) {
    g.save();
    g.translate(x, y);
    if (a) g.rotate(a);
    g.scale(s, sy);
    fn();
    g.restore();
  }
  function star(x, y, r, col, stroke, w = 0.65, rot = 0) {
    shape(x, y, rot, r, () => path("M0 -1 L.29 -.29 1 0 .29 .29 0 1 -.29 .29 -1 0 -.29 -.29 Z", col, stroke, w / r));
  }
  function fade(a, fn) {
    if (a <= 0.005) return;
    g.save();
    g.globalAlpha *= clamp(a);
    fn();
    g.restore();
  }
  return { g, path, line, dot, grad, stroke, shape, star, fade };
}

// A front-facing 2D adaptation of the project's own "迪莫 · 光系" pet.
// Keep the three crest tufts, M-mask, V flash, gold ear/tail facets & bib.
// Local coordinates agree with the 2D bear rig; ears and tail react independently.
function drawDimo(b, o) {
  const { g, path, line, dot, grad, stroke, shape, star } = b;
  const blue = "#4f91f6",
    navy = inkBlue,
    yellow = "#fff042",
    white = "#f7f5eb";
  const {
    cx,
    cy,
    sx,
    sy,
    rot,
    headRot,
    headY,
    eyeL,
    eyeR,
    armL,
    armR,
    legPose,
    faceX,
    faceY,
    tail,
    small,
    showBody,
  } = o;
  shape(
    cx,
    cy,
    rot,
    sx,
    () => {
      if (showBody) {
        if (!small) {
          shape(11, 33, -0.12 + tail, 1, () => {
            line("M0 0 C21 1 8 -22 24 -23", navy, 6);
            line("M0 0 C21 1 8 -22 24 -23", blue, 2.8);
            shape(26, -23, -0.42 - tail * 0.4, 1, () => {
              path("M-11 0 L-4 -4 0 -13 4 -4 14 0 4 4 0 12 -4 4 Z", blue, navy, 2.2);
              path("M6 -3 L12 0 6 2 Z", yellow);
            });
          });
        }
        path(
          "M-15 13 Q-23 30 -15 41 Q-11 47 -5 44 L9 44 Q20 46 19 32 L16 12 Z",
          grad(0, 12, 0, 44, blue, "#3476df"),
          navy,
          3,
        );
        for (const side of [-1, 1]) {
          const y = legPose === "sit" ? 40 : legPose === "walk" && side > 0 ? 39 : 44;
          dot(side * 8, y, 6.9, blue, navy, 2.6, 5.6);
          if (!small) stroke(side * 9, y + 1, side * 9, y + 4, navy, 1.6);
        }
        path("M-22 14 Q-15 26 -6 27 L0 37 6 27 Q18 23 22 12 Z", white, navy, 1.8);
        for (const [side, limb] of [
          [-1, armL],
          [1, armR],
        ]) {
          if (limb === "hidden") continue;
          let hand =
            typeof limb === "object"
              ? [limb.x, limb.y]
              : limb === "up"
                ? [24 * side, 11]
                : limb === "wave"
                  ? [24 * side, 20]
                  : limb === "hug" || limb === "typing"
                    ? [9 * side, 31]
                    : [17 * side, 35];
          const [x, y] = hand;
          stroke(13 * side, 21, x, y, navy, 12);
          stroke(13 * side, 21, x, y, blue, 7.4);
          if (!small) stroke(x + side * 1.4, y + 1, x + side * 1.6, y + 3.1, navy, 1.3);
        }
      }
      shape(0, headY, headRot, 1, () => {
        path(
          "M-24 -7 Q-32 -18 -31 -29 Q-29 -32 -13 -26 Q-10 -28 -6 -26 Q0 -36 6 -26 Q10 -28 13 -26 Q29 -32 31 -29 Q32 -18 24 -7 C31 11 17 21 0 21 C-17 21 -31 11 -24 -7 Z",
          grad(-8, -28, 7, 14, "#70b8ff", blue, "#326cdb"),
          navy,
          3,
        );
        for (const side of [-1, 1])
          shape(
            0,
            0,
            0,
            side,
            () => {
              path("M24 -27 L29 -28 Q30 -25 28 -20 L24 -18 Z", yellow);
            },
            1,
          );
        path(
          "M-18 -15 L-15 -12 -8 -18 0 -11 8 -18 15 -12 18 -15 Q33 1 17 14 Q11 19 0 19 Q-11 19 -17 14 Q-33 1 -18 -15 Z",
          grad(0, -16, 0, 19, "#fffef6", white, "#dfe5ee"),
        );
        path("M-8 -10 L0 -5 8 -10 0 1 Z", yellow, "#c49931", 0.9);
        g.save();
        g.translate(faceX, faceY);
        for (const [side, eye] of [
          [-1, eyeL],
          [1, eyeR],
        ]) {
          shape(
            0,
            0,
            0,
            side,
            () => {
              path("M18 6 L20.5 2 23 6 20.5 10 Z", "#fb8f5f");
              if (eye === "open") {
                path(
                  "M9 2 L17 -2 Q20 9 13 10 Q8 10 9 2 Z",
                  grad(12, 0, 14, 10, "#120d12", "#37211e", "#a27762"),
                  "#21151a",
                  1.45,
                );
                dot(14, 3, 1.52, "#fffdf2");
                if (!small) dot(12, 7, 0.75, "#fff6eb");
              } else if (eye === "happy") line("M9 6 Q13 -1 17 6", "#231725", 2.25);
              else line("M9 3 Q13 7 17 3", "#231725", 2.35);
            },
            1,
          );
        }
        dot(0, 9.4, 1.05, "#292331");
        line("M-3 12 Q-1.5 14.5 0 12 Q1.5 14.5 3 12", "#2f2436", 1.53);
        g.restore();
      });
    },
    sy,
  );
}

const ANG = -0.569;
const AXIS = { vertical: PI / 2, horizontal: 0, diagonal1: PI / 4, diagonal2: -PI / 4 };
const STATES = [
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
export const DIMO_RILA_STATES = Object.freeze(STATES.slice());

// All geometry is expressed relative to the unchanging pointer hotspot, not
// to the character. Object motion never translates the function's contact point.
function drawObject(b, d, p, state, a) {
  const { g, path, line, dot, grad, stroke, shape, star, fade } = b;
  const { t, kick, press, loop, dragging, release, dragX, dragY, speed, reduced } = a;
  const ink = p.ink,
    fx = p.fx;
  const face = grad(-5, -5, 6, 7, p.top, p.mid, p.deep);
  function drop(x, y, r = 3, rot = 0) {
    if (d) star(x, y, r * 1.22, p.gem, ink, 0.73, rot);
    else
      shape(x, y, rot, r / 3, () => {
        path("M0 -4 Q4 1 2 2.5 Q0 4 -2 2.5 Q-4 1 0 -4 Z", p.mid, ink, 0.75);
        dot(-0.8, 0.5, 0.65, p.spec);
      });
  }
  function spin(x, y, r, angle) {
    shape(x, y, angle, r / 10, () => {
      for (let n = 0; n < 3; n++)
        shape(0, 0, (n * TAU) / 3, 1, () => {
          line("M-9 -2 Q-8 -10 2 -9", ink, 4.5);
          line("M-9 -2 Q-8 -10 2 -9", n === 1 ? p.gem : p.mid, 2.35);
        });
      drop(1, -9, 2.5, 0.11);
    });
  }
  function normal() {
    shape(0, 0, ANG, 1, () => {
      if (d) {
        // A 4-faceted light dart that echoes the yellow V and star tail.
        path(
          "M0 0 L5.5 11 11 14 5.7 17 7.6 23 2.2 21 2 35 0 39 -2 35 -2.2 21 -7.6 23 -5.7 17 -11 14 -5.5 11 Z",
          grad(-8, 14, 9, 18, p.top, p.mid, p.deep),
          ink,
          1.42,
        );
        path("M0 2 L0 16 -8 14 -4 12 Z", p.spec);
        path("M0 3 L4 12 8 14 0 16 Z", p.mid);
        path("M-6 15 L0 18 6 15 0 24 Z", p.gem, ink, 0.67);
        line("M-.5 25 L-.5 34", p.spec, 0.92);
        star(0, 33, 3.3 + kick, p.gem, ink, 0.77, -0.2 * kick);
        if (!reduced) star(1, 10 + 4 * loop, 0.9 + 1.15 * loop + 1.3 * kick, p.spec);
      } else {
        // Straight honey dipper. Its handle, not the tip, meets the bear's paw.
        path(
          "M-2.5 16 L2.5 16 2.1 37 Q0 41 -2.1 37 Z",
          grad(-2, 28, 2, 28, "#ffdd91", "#c78449", "#a85d31"),
          ink,
          1.42,
        );
        line("M-.82 22 L-.82 36", p.top, 0.82);
        path(
          "M0 0 C-1 4 -8 5 -8 12 C-8 18 -5 22 0 22 C5 22 8 18 8 12 C8 5 1 4 0 0 Z",
          grad(-6, 7, 6, 18, p.top, p.mid, p.deep),
          ink,
          1.45,
        );
        for (let i = 0; i < 3; i++)
          shape(0, 8 + i * 4.55, 0, 1 - (i === 1 ? 0 : 0.12), () => {
            path(
              "M-7 -1 C-4 -2 4 -2 7 -1 Q10 1 7 2 Q0 3 -7 2 Q-10 1 -7 -1 Z",
              grad(-6, -2, 7, 2, p.top, p.mid, p.deep),
              ink,
              0.93,
            );
          });
        path("M-4 6 Q-7 7 -6 13 Q-5 18 -3 13 L-3 9 Q-1 11 1 7 Q0 4 -4 6 Z", "#ffd549");
        line("M-4.6 8 L-4.6 11", p.spec, 1.16);
        dot(0, 33, 3.1, p.mid, ink, 1);
        dot(-0.55, 32, 0.95, p.spec);
        if (!reduced) shape(-5, 15 + loop + kick * 3, 0, 0.63 + 0.13 * loop, () => drop(0, 0, 2.4));
      }
    });
  }
  function palm() {
    const wrist = d ? "M-5 22 L8 22 10 27 4 26 1 29 -6 27 Z" : "M-5 22 Q2 20 9 22 L9 27 Q0 29 -6 27 Z";
    path(
      "M-2.7 12 L-2.7 3 Q-2.7 -1.1 0 0 Q2.7 0 2.7 3 L2.7 9 C4.2 6.6 7.2 7 7.2 10 C9 8.1 12 9 12 12 Q16 11 15.5 16 Q15.4 22 8 25 L-2 25 Q-6 23 -10 17 C-12 13 -8 11 -6 13 L-3 16 Z",
      grad(-3, 3, 10, 24, p.top, p.mid, p.deep),
      ink,
      1.42,
    );
    line("M2.7 9 V12 M7.2 10 V13 M12 12 V14", ink, 0.96);
    line("M-1 3 L-1 10", p.spec, 1.05);
    path(wrist, d ? "#538dfa" : "#c68540", ink, 1.1);
    if (d) path("M-3 22 L1 24 7 22 1 28 Z", p.gem, ink, 0.72);
    else {
      dot(-1, 23, 1.7, p.mid, ink, 0.84);
      dot(6, 23, 1.7, p.mid, ink, 0.84);
      dot(2.4, 24, 3, p.top, ink, 0.84);
    }
    drop(2, 17, 3 + press * 0.8, -0.14 * press);
    if (press > 0.05)
      fade(press, () => {
        stroke(-4, 2, -7, 0, fx, 1.4);
        stroke(4, 2, 7, 0, fx, 1.4);
      });
  }
  function text() {
    stroke(0, -8.5, 0, 8.5, ink, 3.15);
    stroke(0, -8, 0, 8, p.mid, 1.15);
    for (const i of [1, -1])
      shape(
        0,
        0,
        0,
        1,
        () => {
          if (d) {
            path("M-5 -10 L0 -8.75 5 -10 3 -6.8 0 -7.4 -3 -6.8 Z", p.mid, ink, 1);
            path("M-1.9 -9.6 L0 -10.25 1.9 -9.6 0 -7.1 Z", p.gem, ink, 0.55);
          } else {
            path(
              "M-4.7 -8.7 Q-4.7 -10.1 -2.8 -10.1 H3 Q4.7 -10.1 4.7 -8.7 Q4.7 -7.4 2.7 -7.4 H-3 Q-4.7 -7.4 -4.7 -8.7 Z",
              p.mid,
              ink,
              1,
            );
            dot(-2.6, -8.8, 0.66, p.spec);
            shape(2.6, -7.5, 0, 0.6, () =>
              path("M-1.4 -1 L1.4 -1 Q1.6 3.5 .1 3.5 Q-1.2 3.5 -1.4 -1 Z", p.deep, ink, 0.82),
            );
          }
        },
        i,
      );
    // Small, localized selection strand. No pseudo-highlight behind the line.
    const pull = dragging ? 1 : Math.abs(dragX) >= 3.5 ? release : 0;
    if (pull > 0)
      fade(pull, () => {
        const len = clamp(Math.abs(dragX) * 0.35, 1.5, 8.8) * pull;
        const side = dragX > 0 ? -1 : 1;
        stroke(side * 4, 8.65, side * (4 + len), 8.65, p.deep, 1.3);
        drop(side * (4 + len), 8.65, 1.35);
      });
    fade(press, () => stroke(0, -6, 0, 6, p.spec, 1));
  }
  function write() {
    shape(0, 0, ANG, 1, () => {
      if (d) {
        path(
          "M0 0 L5 10 3 13 7 15 Q12 23 4 30 L4 26 0 39 -4 26 -6 30 Q-10 22 -7 17 L-3 13 -5 10 Z",
          grad(-6, 10, 8, 25, p.top, p.mid, p.deep),
          ink,
          1.45,
        );
        path("M0 1 L4 10 0 14 -4 10 Z", p.gem, ink, 0.74);
        line("M0 12 V34 M-5 18 L0 24 6 18 M-5 23 L0 28 6 23", p.spec, 0.94);
        star(0, 15, 3.15, p.gem, ink, 0.74);
      } else {
        path(
          "M0 0 L5 8 3.4 12 Q7 16 6 21 L4.2 34 Q4.2 39 0 39 Q-4.2 39 -4.2 34 L-6 21 Q-7 16 -3.4 12 L-5 8 Z",
          grad(-6, 7, 6, 15, p.top, p.mid, p.deep),
          ink,
          1.4,
        );
        line("M0 1 V7", ink, 0.92);
        dot(0, 7, 1.35, ink);
        path("M-3.6 12 H3.6 L5 16 H-5 Z", p.more, ink, 0.85);
        line("M-2.6 19 L-2.2 31", p.spec, 1.12);
        path("M-4 33 Q-6 29 -3 28 Q-1 28 0 30 Q1 28 3 28 Q6 29 4 33 L4 35 Q0 40 -4 35 Z", "#b97430", ink, 0.9);
        dot(0, 34, 1.5, p.top);
      }
    });
    if (dragging) drop(-2.8, 2.5, 1.2);
  }
  function arrow(side, r, w) {
    shape(0, 0, side < 0 ? PI : 0, 1, () => {
      shape(r, 0, 0, w, () => {
        if (d) {
          path("M0 0 L-10 -6 -8 -2.5 -11 0 -8 2.5 -10 6 Z", grad(-10, -4, -3, 4, p.top, p.mid, p.deep), ink, 1.25);
          path("M-2 0 L-7 -2 -5.9 0 -7 2 Z", p.gem);
        } else {
          path(
            "M0 0 Q-4 -4 -8 -5.6 Q-11 -6.6 -10 -3 Q-8 0 -10 3 Q-11 6.6 -8 5.6 Q-4 4 0 0 Z",
            grad(-8, -5, -3, 4, p.top, p.mid, p.deep),
            ink,
            1.25,
          );
          line("M-7 -2 L-4 -.4 -7 1.6", p.spec, 1);
          dot(-7.5, 0, 0.88, p.more);
        }
      });
    });
  }
  function rod(len = 16, w = 0.94, mode = 0) {
    const pull = dragging ? clamp(mode * 0.05, -2.6, 2.6) : 0;
    const lo = 5.2 - len + Math.min(pull, 0),
      hi = len - 5.2 + Math.max(pull, 0);
    stroke(lo, 0, hi, 0, ink, 4.1);
    stroke(lo, 0, hi, 0, p.mid, 2.22);
    for (const i of [-1, 1]) arrow(i, len + Math.max(i * pull, 0), w);
  }
  function center() {
    if (d) star(0, 0, 4.3 + press * 0.42, p.gem, ink, 0.81, 0);
    else {
      path("M0 -4 L3.4 -2 3.4 2 0 4 -3.4 2 -3.4 -2 Z", p.mid, ink, 1.08);
      dot(-0.7, -0.9, 1, p.spec);
    }
  }
  function tag() {
    const pin = state === "pin";
    shape(0, 0, ANG, 1, () => {
      path(
        "M0 0 L7.1 15 1.8 14 2 29 0 31 -2 29 -1.8 14 -7.1 15 Z",
        grad(-3, 3, 5, 15, p.top, p.mid, p.deep),
        ink,
        1.35,
      );
      if (d) path("M-3 10 L0 12 3 10 0 15 Z", p.gem);
      else dot(0, 11.5, 1.8, p.gem, ink, 0.68);
      shape(0, 24 + press * 0.4, -ANG, 1, () => {
        if (pin) {
          path(
            "M0 11 C-4 5 -9 2 -9 -3 C-9 -14 9 -14 9 -3 C9 2 4 5 0 11 Z",
            grad(-6, -10, 6, 8, p.top, p.mid, p.deep),
            ink,
            1.29,
          );
          dot(0, -3, 4.6, p.spec, ink, 0.98);
          drop(0, -3, 2.3 + kick * 0.62);
          line("M-5.3 10 Q0 12 5.3 10", ink, 0.95);
        } else {
          dot(0, -4.6, 5.1, face, ink, 1.22);
          path("M-9 8 Q-9 1 0 1 Q9 1 9 8 Q0 11 -9 8 Z", face, ink, 1.26);
          if (d) path("M-4 2 L0 5 4 2 0 8 Z", p.gem, ink, 0.68);
          else {
            for (const side of [-1, 1]) dot(4.25 * side, -8, 1.95, p.mid, ink, 0.9);
            drop(0, 5, 2.22);
          }
        }
      });
    });
  }
  if (state in AXIS) {
    const ang = AXIS[state];
    shape(0, 0, ang, 1, () => rod(16, 0.95, dragX * Math.cos(ang) + dragY * Math.sin(ang)));
    center();
    return;
  }
  switch (state) {
    case "normal":
      normal();
      break;
    case "help":
    case "working": {
      shape(0, 0, 0, 0.89, normal);
      if (state === "help")
        shape(9, 30, 0, 0.97, () => {
          dot(0, 0, 8.5, grad(0, -8, 0, 7, p.top, p.mid), ink, 1.27);
          line("M-3 -2 Q-3 -5 .45 -5 Q4 -5 3 -2 Q2 -.2 0 .5 V1.5", ink, 2.16);
          dot(0, 4.65, 1.25, ink);
        });
      else spin(8, 31, 8, t * 0.0055);
      break;
    }
    case "link":
      palm();
      break;
    case "text":
      text();
      break;
    case "busy": {
      // Ring outside the companion; no second pointer and no orbital head.
      spin(0, 0, 16.4, t * 0.0042);
      break;
    }
    case "handwriting":
      write();
      break;
    case "precision": {
      dot(0, 0, 10, null, ink, 3);
      dot(0, 0, 10, null, p.mid, 1.36);
      for (let i = 0; i < 4; i++)
        shape(0, 0, (i * PI) / 2, 1, () => {
          stroke(5, 0, 15, 0, ink, 3.32);
          stroke(5, 0, 15, 0, p.top, 1.42);
          if (d) path("M8 0 L11 -2 11 2 Z", p.gem, ink, 0.68);
          else dot(10, 0, 1.74, p.mid, ink, 0.79);
        });
      dot(0, 0, 1.22, p.gem, ink, 0.88);
      break;
    }
    case "unavailable": {
      dot(0, 0, 12.5, null, ink, 6.45);
      dot(0, 0, 12.5, null, "#f45e50", 3.85);
      line("M-8.4 -8.4 L8.4 8.4", ink, 6.4);
      line("M-8.4 -8.4 L8.4 8.4", "#f45e50", 3.7);
      if (d) path("M-5 -12 L0 -10 5 -12 0 -6 Z", p.gem, ink, 1);
      else {
        for (const side of [-1, 1]) dot(side * 7, -10.7, 2.85, p.mid, ink, 0.9);
        shape(0, 13, 0, 0.82, () => drop(0, 0, 2.9));
      }
      break;
    }
    case "move": {
      rod(16, 0.78, dragX);
      shape(0, 0, PI / 2, 1, () => rod(16, 0.78, dragY));
      center();
      break;
    }
    case "alternate": {
      shape(0, 0, -PI / 2, 1, () => {
        stroke(-27, 0, -6, 0, ink, 6.4);
        stroke(-27, 0, -6, 0, p.mid, 3.7);
        arrow(1, 0, 1.48);
        if (d) path("M-23 -5 L-18 0 -23 5 -21 0 Z", p.gem, ink, 0.84);
        else {
          for (let i = 0; i < 3; i++) {
            const x = -23 + 3 * i;
            stroke(x, -3, x, 3, ink, 3.6);
            stroke(x, -3, x, 3, p.mid, 1.75);
          }
        }
      });
      break;
    }
    case "pin":
    case "person":
      tag();
      break;
  }
}

// Per-state choreography: head pivot in CSS pixels, character scale, intended
// contact, stance and a unique action. No glyph is used as the character's face.
const poses = {
  normal: [35.4, 18, 0.443, 20.2, 28.9, "sit", "taste"],
  help: [34, 17, 0.438, 16, 29, "sit", "tilt"],
  working: [34, 17, 0.43, 16, 31, "stand", "tend"],
  busy: [0, -2, 0.286, 0, 0, "sit", "wait"],
  precision: [27.8, 4, 0.376, 14, 0, "sit", "sight"],
  text: [15.25, -3.2, 0.268, 4.55, 8.6, "sit", "tug"],
  handwriting: [35.65, 15, 0.435, 21.2, 27, "stand", "trace"],
  unavailable: [28, -1, 0.399, 13, 2, "stand", "halt"],
  vertical: [21, -3, 0.39, 7, 7, "stand", "pump"],
  horizontal: [6, -20.65, 0.36, 14, -2, "sit", "roll"],
  diagonal1: [23, -10, 0.393, 11, 10, "walk", "lift"],
  diagonal2: [25.85, -1.9, 0.39, 10, -10, "walk", "ride"],
  move: [28.6, 2, 0.393, 15, 0, "stand", "float"],
  alternate: [20, 13, 0.434, 3, 22, "tiptoe", "rise"],
  link: [30.75, 10, 0.432, 15, 18.9, "stand", "tap"],
  pin: [36, 15, 0.427, 22, 20, "sit", "land"],
  person: [36, 15, 0.425, 21, 21, "stand", "greet"],
};

function character(b, d, p, a) {
  const { g, shape, path, line, star, fade, dot, stroke } = b;
  const { state, loop, t, kick, press, dragging, dragX, dragY, mx, my, speed, release, reduced } = a;
  const [ox, oy, s, tx, ty, legs, what] = poses[state];
  const small = state === "text" || state === "busy";
  const native = Number.isFinite(a.nativePhase);
  const swing = native || reduced ? 0 : Math.sin(t * 0.0046);
  const rest = native || reduced ? 0 : Math.sin(t * 0.0038);
  const blink = native ? !!a.nativeBlink : !reduced && (t + 901) % 3980 < 99;
  const boost = dragging ? 1 : press;
  const roll = reduced ? 0 : Math.sin(PI * release);
  let x = ox,
    y = oy + (small ? 0.28 : 0.52) * rest;
  let rot = 0,
    head = -0.08,
    leg = legs,
    arm = "down",
    arm2 = "down",
    eye = blink ? "closed" : "open",
    eye2 = eye;
  let hand = 0,
    wobble = 0,
    lean = 0;
  let dx = tx,
    dy = ty;
  switch (what) {
    case "taste":
      // Gaze -> lean -> single tap on shaft -> short, weighty rebound.
      head = -0.16 + 0.065 * swing;
      rot = -0.047;
      lean = boost;
      x -= 1.22 * boost;
      y += 1.95 * boost - 1.45 * kick;
      if (d) {
        // A light pet glides with its tail up. The bear bounces one beat later.
        y -= 2.6 * speed;
        rot += 0.075 * speed;
        leg = speed > 0.55 ? "walk" : "sit";
      } else {
        y += 1.4 * speed;
        head -= 0.12 * speed;
        rot -= 0.056 * speed;
      }
      hand = boost + (1 - boost) * (0.17 + 0.125 * rest);
      arm2 = d ? "down" : "hug";
      if (kick > 0.46) eye = eye2 = "happy";
      break;
    case "tilt":
      head = -0.27 + 0.09 * swing + 0.33 * boost;
      arm = "hug";
      arm2 = "up";
      y -= 1.3 * kick;
      if (kick > 0.45) eye2 = "wink";
      break;
    case "tend":
      head = -0.17 + 0.045 * swing;
      arm2 = "typing";
      hand = 0.46 + 0.27 * swing + 0.27 * boost;
      y += 0.6 * rest;
      leg = "sit";
      if (!d) arm2 = "hug";
      break;
    case "wait":
      head = 0.095 * swing;
      arm = "hug";
      arm2 = "hug";
      if (!d && !native && loop < 0.14) eye = eye2 = "closed";
      break;
    case "sight":
      head = 0.12;
      rot = -0.13;
      x -= 1.9 * boost;
      arm = "up";
      arm2 = "hug";
      if (press > 0.25 || !d) eye2 = "wink";
      break;
    case "tug":
      arm2 = "typing";
      hand = boost;
      head = -0.18 + boost * 0.16;
      x -= 0.65 * boost + 0.35 * release;
      y += 0.62 * boost - 0.55 * roll;
      rot = clamp(dragX * 0.003, -0.17, 0.17) * boost;
      if (roll > 0.68) eye = eye2 = "happy";
      break;
    case "trace":
      head = -0.22;
      arm2 = "reachFront";
      hand = boost;
      leg = dragging ? "walk" : "stand";
      x -= 1.1 * boost;
      y += 1.9 * boost + speed * 0.82 * rest;
      break;
    case "halt":
      rot = 0.045 + 0.22 * press;
      arm = arm2 = "up";
      head = -0.13 * swing;
      x += 2.55 * press;
      if (press > 0.39) eye = eye2 = "closed";
      break;
    case "pump":
      y += clamp(my * 4, -3.5, 3.5);
      hand = boost;
      dy += clamp(dragY * 0.22, -9, 9) * boost;
      arm2 = my < 0 ? "up" : "down";
      head = 0.14 * my;
      leg = my < -0.3 ? "tiptoe" : "stand";
      break;
    case "roll":
      x += clamp(mx * 3, -3, 3);
      arm = arm2 = "typing";
      rot = 0.12 * mx;
      head = 0.13 * mx;
      y += 1.12 * boost;
      break;
    case "lift":
      hand = boost;
      dy -= 0.75 * boost;
      x -= 1.5 * boost;
      y += 2 * boost;
      rot = -0.12 - 0.1 * boost;
      arm2 = "wave";
      head = -0.14;
      break;
    case "ride":
      rot = -0.15 - 0.11 * boost;
      arm = "up";
      arm2 = "wave";
      y -= 2.7 * boost;
      head = 0.11;
      break;
    case "float":
      rot = 0.14 * mx + 0.08 * rest;
      y += 1.03 * swing - 2.55 * boost;
      arm = arm2 = "wave";
      leg = "walk";
      head = 0.08 * my;
      break;
    case "rise":
      arm = "up";
      arm2 = "up";
      head = 0.1;
      rot = 0.054;
      y -= 3.2 * boost + roll * 1.8;
      if (kick > 0.42) eye = eye2 = "happy";
      break;
    case "tap":
      arm = "reachOut";
      arm2 = "hug";
      hand = boost;
      head = -0.11;
      x -= 0.52 * boost;
      y += 1.6 * boost - 1.1 * kick;
      if (kick > 0.28) eye2 = "wink";
      break;
    case "land":
      arm = "typing";
      arm2 = "typing";
      y += 2.4 * boost - 2.75 * roll;
      head = -0.12;
      rot = -0.033;
      break;
    case "greet":
      arm = "hug";
      arm2 = "wave";
      wobble = kick * 0.22 + 0.09 * rest;
      head = -0.13 + 0.11 * boost;
      rot = -0.055;
      y -= 2.35 * kick;
      if (kick > 0.36) eye = eye2 = "happy";
      break;
  }
  if (!small) {
    x -= mx * 1.05 * (1 - hand);
    y -= my * 0.93;
    rot += 0.071 * mx - 0.06 * lean;
    head += 0.047 * my;
  }
  if (native) {
    // Dimo's star tail meets x=63 on the outward beat. Ease positive sway and sit ~1.2px left.
    // Text and the horizontal bar stay put so the I-beam and hotspot do not pick up the body.
    const tuck = d && state !== "text" && state !== "horizontal";
    const nx = tuck && a.nativeX > 0 ? a.nativeX * 0.45 : a.nativeX;
    x += nx - (tuck ? 1.2 : 0);
    y += a.nativeY;
    head += 0.2 * Math.cos(TAU * a.nativePhase);
    const waveArm = 0.18 + 0.62 * (0.5 + 0.5 * Math.cos(TAU * a.nativePhase));
    if (what === "taste" || what === "greet" || what === "tap" || what === "tend") hand = Math.max(hand, waveArm);
  }
  const sx = s * (1 + press * (small ? 0.025 : 0.057)),
    sy = s * (1 - press * (small ? 0.042 : 0.087));
  const local = (px, py) => {
    const [u, v] = point(px - x, py - y, -rot);
    return [u / sx, v / sy];
  };
  if (hand > 0) {
    // Counter-transform the forearm into the moving body, so the paw reaches
    // the prop rather than floating over it; no detached hand or duplicated paw.
    const [u, v] = local(dx, dy);
    const f = clamp(hand);
    arm = { x: mix(-18, u + 4.2, f), y: mix(34, v, f) };
  }
  if (what === "greet") arm2 = { x: 25, y: 19 + wobble * 34 };
  if (what === "roll") {
    arm = { x: -10 - 3 * mx, y: 28 + boost * 5 };
    arm2 = { x: 10 - 3 * mx, y: 28 + boost * 5 };
  }
  const rig = {
    cx: x,
    cy: y,
    sx,
    sy,
    rot,
    headRot: head,
    headY: -(small ? 0.12 : 0.71) * rest,
    eyeL: eye,
    eyeR: eye2,
    armL: arm,
    armR: arm2,
    legPose: leg,
    faceX: (state === "busy" ? 0 : -1.78) + 1.16 * mx,
    faceY: 0.74 + my * 1.14,
    tail: native
      ? clamp((d ? 0.3 : 0.62) * Math.cos(TAU * a.nativePhase), d ? -0.55 : -0.7, d ? 0.3 : 0.7)
      : clamp(0.16 * rest - 0.24 * mx + kick * 0.31, -0.48, 0.45),
    small,
    showBody: state !== "busy",
  };
  if (d) drawDimo(b, rig);
  else drawRilakkuma(g, rig);
  if (state === "busy") {
    if (d) star(0, 6.15, 3.3, p.gem, p.ink, 0.88, -0.11 * rest);
    else drawPancakeStack(g, 0, 6.15, 0.395, 0.07 * rest);
  }
  if (what === "tilt" || what === "sight" || what === "halt" || what === "greet") {
    const glow = what === "tilt" ? 0.46 + 0.21 * rest + press : Math.max(press, kick);
    fade(glow, () =>
      shape(x + 0.7, y - s * 30 - 3.1, 0.1 * rest, small ? 0.67 : 1, () => {
        if (what === "halt") {
          line("M-3 -2 L-1 0 M1 0 L3 -2", p.deep, 1.46);
        } else if (d) star(0, 0, 2.6 + kick, p.gem, p.ink, 0.74);
        else path("M0 2.5 C-7 -1 -2.4 -5 0 -2 C2.4 -5 7 -1 0 2.5 Z", "#f47961", p.ink, 0.82);
      }),
    );
  }
  if (state === "normal" && !reduced) {
    // A single point of light / syrup bead passes from cap to paw. It
    // stays below the chin, so the post-click smile remains unobstructed.
    const phase = a.nativePhase;
    const glow = Math.max(kick, 0.34 + 0.27 * (Number.isFinite(phase) ? Math.sin(TAU * phase) : rest) + 0.31 * speed);
    const travel = Number.isFinite(phase) ? 0.5 + 0.5 * Math.cos(TAU * phase) : 0.5 + 0.5 * Math.sin(t * 0.0049);
    fade(glow, () => {
      const px = 20.8 + 3.65 * travel * (1 - press),
        py = 29.3 - 3.2 * travel - 3.35 * kick;
      if (d) star(px, py, 1.2 + kick * 0.9, p.gem, p.ink, 0.45, 0.1 * rest);
      else dot(px, py, 0.93 + 0.23 * kick, p.mid, p.ink, 0.5, 1.3);
    });
  }
}

// Evaporating twin ribbons. Adjacent segments share their displaced endpoint;
// a time-based falloff and side sparks keep low-rate input continuous.
const wakeMs = 300;
function trail(b, d, p, segments, x, y, t, alpha) {
  const { g, star, dot, stroke } = b;
  const drift = d ? -1 : 1;
  let ax, ay, bx, by;
  g.save();
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i],
      q = segments[Math.max(i - 1, 0)],
      r = segments[Math.min(i + 1, segments.length - 1)];
    const age = clamp((t - s.t) / wakeMs),
      strength = Math.sqrt(s.strength) * (1 - age) ** 1.55;
    const dx = r.x - q.x,
      dy = r.y - q.y,
      dist = Math.max(1, Math.hypot(dx, dy));
    const wx = dy / dist,
      wy = -dx / dist;
    const offA = (0.37 + age * 3.4) * -drift,
      offB = (2 + age * 11.5) * drift;
    const tx = s.x - x + wx * offA,
      ty = s.y - y + wy * offA,
      ux = s.x - x + wx * offB,
      uy = s.y - y + wy * offB;
    if (i > 0 && strength > 0.013) {
      g.globalAlpha = alpha * strength * 0.21;
      stroke(ax, ay, tx, ty, p.fx, 2 + 4 * strength);
      g.globalAlpha = alpha * strength * 0.94;
      stroke(ax, ay, tx, ty, p.fx, 0.62 + 2.28 * strength);
      g.globalAlpha = alpha * strength * 0.8;
      stroke(bx, by, ux, uy, p.gem, 0.45 + 1.06 * strength);
      if (s.ordinal % 2 === 0) {
        g.globalAlpha = alpha * Math.min(1, strength * 1.46);
        const px = s.x - x + wx * s.bias * (4.3 + age * 16),
          py = s.y - y + wy * s.bias * (4.3 + age * 16) + age * age * 8;
        if (d) star(px, py, (1 - age) * 3.45, p.gem, null, 0, s.bias * age);
        else dot(px, py, (1 - age) * 1.75, p.mid, null, 0, (1 - age) * 2.2, s.bias);
      }
    }
    ax = tx;
    ay = ty;
    bx = ux;
    by = uy;
  }
  g.restore();
}

export function createDimoRila(theme) {
  if (!["dimo", "rilakkuma"].includes(theme)) throw new RangeError("Unknown theme: " + theme);
  const d = theme === "dimo",
    p = d ? beam : syrup;
  let state,
    prev,
    origin,
    down,
    dragging,
    dragX,
    dragY,
    vx,
    vy,
    downAt,
    releaseAt,
    wasDrag,
    clickAt,
    clickCount,
    lastMove,
    ordinal;
  const particles = [],
    inkTrail = [];
  function reset() {
    state = "normal";
    prev = origin = null;
    down = dragging = wasDrag = false;
    dragX = dragY = vx = vy = ordinal = clickCount = 0;
    downAt = releaseAt = clickAt = lastMove = -Infinity;
    particles.length = inkTrail.length = 0;
  }
  reset();
  function input(e) {
    const { type, timeMs: t, x, y } = e;
    if (type === "pointerleave" || type === "pointercancel" || type === "lostpointercapture") {
      const prior = state;
      reset();
      state = prior;
      return;
    }
    if (!Number.isFinite(t)) return;
    if ((e.state && STATES.includes(e.state) && state !== e.state) || type === "statechange") {
      const prior = state;
      reset();
      state = STATES.includes(e.state) ? e.state : prior;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (prev && t < prev.t) return;
    if (type === "pointerdown" && !down) {
      if (e.button !== undefined && e.button !== 0) return;
      origin = { x, y };
      down = true;
      dragging = false;
      wasDrag = false;
      dragX = dragY = 0;
      downAt = t;
      releaseAt = -Infinity;
      particles.length = inkTrail.length = 0;
    }
    if (down && (type === "pointermove" || type === "pointerup")) {
      dragX = x - origin.x;
      dragY = y - origin.y;
      if (Math.hypot(dragX, dragY) >= 3.5) dragging = true;
      if (state === "handwriting" && dragging) {
        const last = inkTrail.at(-1);
        if (!last || Math.hypot(x - last.x, y - last.y) > 200) {
          inkTrail.length = 0;
          if (Math.hypot(dragX, dragY) < 90) inkTrail.push({ ...origin, t: downAt });
        }
        if (!last || Math.hypot(x - last.x, y - last.y) >= 1.35) inkTrail.push({ x, y, t });
        if (inkTrail.length > 24) inkTrail.shift();
      }
    }
    if (type === "pointermove" && prev) {
      const dx = x - prev.x,
        dy = y - prev.y,
        dist = Math.hypot(dx, dy),
        dt = t - prev.t;
      if (dt > 120 || dist > 220) {
        vx = vy = 0;
        particles.length = 0;
      } else if (dist > 0.02) {
        const factor = 1 - Math.exp(-Math.max(4, dt) / 24);
        const damp = clamp(2.2 / Math.max(0.001, dist / Math.max(4, dt)));
        vx = mix(vx, (dx / Math.max(4, dt)) * damp, factor);
        vy = mix(vy, (dy / Math.max(4, dt)) * damp, factor);
        const strength = smooth((Math.hypot(vx, vy) - 0.11) / 0.72);
        const last = particles.at(-1);
        if (
          !down &&
          state !== "text" &&
          state !== "precision" &&
          strength > 0.02 &&
          (!last || Math.hypot(x - last.x, y - last.y) >= 2 || t - last.t >= 12)
        ) {
          if (!last || t - last.t > 56) {
            particles.length = 0;
            particles.push({ ...prev, strength, ordinal: ordinal++, bias: 0 });
          }
          particles.push({ x, y, t, strength, ordinal, bias: Math.sin(ordinal++ * 1.397) });
          if (particles.length > 36) particles.shift();
        }
        lastMove = t;
      }
    }
    if (down && (type === "pointerup" || (type === "pointermove" && e.buttons === 0))) {
      down = false;
      releaseAt = t;
      wasDrag = dragging;
      dragging = false;
      if (
        !["busy", "text"].includes(state) &&
        !wasDrag &&
        type === "pointerup" &&
        t - downAt <= 240 &&
        t - clickAt >= 235
      ) {
        clickAt = t;
        clickCount++;
      }
      origin = null;
    }
    prev = { x, y, t };
  }
  function snapshot(t = prev?.t ?? 0) {
    const weight = Math.exp(-Math.max(0, t - lastMove) / 93);
    return {
      state,
      pressed: down,
      dragging,
      dragX,
      dragY,
      speed: Math.hypot(vx, vy) * weight * 1000,
      impactCount: clickCount,
      fromDrag: wasDrag && t - releaseAt < 249,
      pull: dragging ? 1 : wasDrag ? 1 - smooth((t - releaseAt) / 249) : 0,
      clickAgeMs: clickAt === -Infinity ? null : Math.max(0, t - clickAt),
      clickCount,
      trailSamples: particles.reduce((n, s) => n + Number(t - s.t < wakeMs), 0),
    };
  }
  function draw(g, x, y, timeMs, options = {}) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(timeMs)) return;
    const { scale = 1, dark = true, reduceMotion: reduced = false, trail: allow = true } = options;
    if (!(scale > 0) || !Number.isFinite(scale)) return;
    const t = reduced ? 0 : timeMs;
    const delta = timeMs - clickAt;
    const weight = reduced ? 0 : Math.exp(-Math.max(0, timeMs - lastMove) / 93);
    const mx = clamp(vx * weight, -1, 1),
      my = clamp(vy * weight, -1, 1);
    const kick = reduced ? 0 : pulse(delta, 75, 295);
    const settle = 1 - smooth((timeMs - releaseAt) / (wasDrag ? 249 : 174));
    const recent =
      Number.isFinite(releaseAt) && !(state === "normal" && !wasDrag && releaseAt - downAt > 285)
        ? smooth((releaseAt - downAt + 30) / 99)
        : 0;
    const press = reduced
      ? down
        ? 0.26
        : 0
      : down
        ? smooth((timeMs - downAt + 30) / 99)
        : Math.max(settle * recent, pulse(delta, 33, 198));
    const tap = down && !dragging && state === "normal" ? 1 - smooth((timeMs - downAt - 157) / 130) : 1;
    const a = {
      state,
      press: press * tap,
      kick,
      t,
      mx,
      my,
      speed: clamp(Math.hypot(mx, my)),
      dragX,
      dragY,
      dragging,
      loop: reduced ? 0.5 : 0.5 + 0.5 * Math.sin(t * 0.0046),
      release: reduced ? 0 : settle,
      reduced,
    };
    if (state === "text") {
      // No pointer movement, blinking or effects over type until a drag starts.
      const pull = dragging ? 1 : wasDrag && !reduced ? settle : 0;
      a.t = options.nativePhase === undefined ? 0 : t;
      a.mx = a.my = a.kick = 0;
      a.press = pull;
      a.release = dragging ? 0 : pull;
      if (!pull) a.dragX = a.dragY = 0;
    }
    if (state === "busy") {
      a.kick = a.press = a.mx = a.my = 0;
      a.dragging = false;
    }
    if (options.nativePhase !== undefined && !reduced) {
      const loop = nativeLoop(
        options.nativePhase,
        scale,
        state === "normal" ? 2.05 : state === "text" ? 1.15 : state === "busy" ? 2.55 : 1.55,
      );
      a.nativePhase = ((options.nativePhase % 1) + 1) % 1;
      a.nativeBlink = loop.blink;
      a.nativeX = loop.x;
      a.nativeY = loop.y;
      a.loop = 0.5 + 0.5 * loop.c;
    }
    const b = brush(g);
    g.save();
    try {
      g.translate(x, y);
      g.lineJoin = "round";
      g.lineCap = "round";
      if (allow && !reduced && particles.length > 1 && timeMs - particles.at(-1).t < wakeMs)
        trail(b, d, p, particles, x, y, timeMs, g.globalAlpha * (dark ? 1 : 0.88));
      if (allow && !reduced && state === "handwriting" && inkTrail.length > 1) {
        const tail = dragging ? 1 : 1 - smooth((timeMs - releaseAt) / 215);
        for (let i = 1; i < inkTrail.length; i++) {
          const l = inkTrail[i - 1],
            r = inkTrail[i],
            k = i / inkTrail.length;
          b.fade(tail * k * 0.87, () =>
            b.stroke(l.x - x, l.y - y, r.x - x, r.y - y, dark ? p.fx : p.deep, (1 + 1.4 * k) * scale),
          );
        }
      }
      g.scale(scale, scale);
      if (
        !reduced &&
        !options.companionOnly && delta >= 0 &&
        delta < 280 &&
        !["text", "precision", "busy", "unavailable", "handwriting"].includes(state)
      ) {
        const u = delta / 280,
          r = (1 - (1 - u) ** 2) * 13 + 2;
        b.fade((1 - u) ** 1.65, () => {
          b.dot(0, 0, r, null, dark ? p.fx : p.deep, 1.5 - u * 0.5);
          for (let i = 0; i < 5; i++) {
            const [xx, yy] = point(r + 3, 0, (i * TAU) / 5 + 0.24 + u * 0.24);
            if (d) b.star(xx, yy, 1.72 - u, p.gem);
            else b.dot(xx, yy, 1.13 - u * 0.62, p.mid);
          }
        });
      }
      if (!options.companionOnly) drawObject(b, d, p, state, a);
      character(b, d, p, a);
    } finally {
      g.restore();
    }
  }
  return { draw, input, snapshot, reset };
}
