// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 皮肤「迪莫」：Q 版 3D 迪莫，坐在键盘后面打字、摸鼠标。
 * 身体是一整块放样曲面，头是蓝色兜帽里嵌一张隆起的白面罩；颜色分区在着色器里按坐标算，不贴图。
 * 打字时前爪落到键帽上，摸鼠标时身体往鼠标那边倾。和小黑（live3d-cat.js）互不共用代码。
 */
import * as THREE from "../vendor/three.module.js";
import {
  createDesignerMouse3D,
  createEdgePeekController,
  createIpVfxController,
  createKeyboardReveal,
  createThemeController,
  shouldActivateAiThinking,
  syncWebGLViewSize,
} from "./theme-kit.js";

const KEY = 0xf7f8fc;
const KEY_MOD = 0xc8defa;
const KEY_ACCENT = 0xffdd57;
const KEY_BLUSH = 0xff9b6b;
const KEY_SPACE = 0xf0f6ff;
const KEY_HIT = 0x7ce3ff;
const BOARD = 0x233963;
const BOARD_DECK = 0x335087;
const MOUSE_RIM = 0x233963;

const UNIT = 0.188;
const Z0 = 0.39;
const DESK_DX = 0.24;
const KEY_TOP = 0.11;

const CAT_SCALE = 0.88;
const CAT_Z = -0.44;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// 临界阻尼弹簧（SmoothDamp）：起止速度均为 0、绝不过冲，让动作转换有自然的缓入缓出
function damp(v, vel, target, freq, dt) {
  const f = 1 + 2 * dt * freq;
  const oo = freq * freq;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const inv = 1 / (f + hhoo);
  return [(f * v + dt * vel + hhoo * target) * inv, (vel + hoo * (target - v)) * inv];
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const flat = (color) => new THREE.MeshBasicMaterial({ color });
const rimMat = (color) => new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
const decal = (color, k) =>
  new THREE.MeshBasicMaterial({ color, polygonOffset: true, polygonOffsetFactor: -3 * k, polygonOffsetUnits: -3 * k });

/* ---------- 迪莫：程序化分区上色 ----------
 * 不贴图：白脸罩、额前黄 V、腮红、胸前白围兜、耳尖和星尾黄角，都在物体空间里按坐标算出来，
 * 所以颜色边界天然长在形体上。边缘用 fwidth 抗锯齿，轮廓靠菲涅尔压深蓝。 */
const DIMO = {
  BLUE: 0x4f91f6,
  LEG: 0x4a8af0,
  WHITE: 0xf1f0e9,
  YELLOW: 0xfff042,
  ORANGE: 0xfb8f5f,
  NAVY: 0x223b69,
  IRIS: 0x3a2722,
  PUPIL: 0x0c0a0b,
  MOUTH: 0x8c1d3a,
  TONGUE: 0xe4626f,
  NOSE: 0x2b2a30,
};
const smax = (a, b, k) => {
  const h = clamp(0.5 + (0.5 * (a - b)) / k, 0, 1);
  return b + (a - b) * h + k * h * (1 - h);
};
const tent = (x, w) => Math.max(0, 1 - Math.abs(x) / w);
// 刘海（白脸上缘）高度，精确对照官方正面/侧面/俯视：
// 正中尖锐蓝 V 尖（y≈0.73）-> 两侧饱满高挑尖峰（ax≈0.28, y≈0.905）-> 利落折下外侧蓝角（ax≈0.55, y≈0.695）
// -> 尖挺外侧白肩（ax≈0.67, y≈0.76）后顺入太阳穴，形成标志性的 M 形折线刘海。
function dimoFringe(ax) {
  const inner = ax < 0.28 ? mix(0.73, 0.905, ax / 0.28) : mix(0.905, 0.695, clamp((ax - 0.28) / 0.27, 0, 1));
  const outerShoulder = 0.065 * tent(ax - 0.67, 0.13);
  const drop = 0.24 * smooth(0.67, 0.95, ax);
  return inner + outerShoulder - drop;
}
function dimoMask(x, y, z) {
  // 参考游戏模型：白脸是头"朝前"的那一块，侧边从额角微收、顺脸颊弧线自然包至耳前（对照官方侧面图）；
  // 额顶主白峰处 zc 略向后让位，保证高挑刘海不被侧边切平；转头时远侧白脸直接接到轮廓，背面无白边。
  const ax = Math.abs(x);
  const zc = 0.21 - 0.09 * smooth(0.35, -0.4, y) - 0.08 * smooth(0.72, 0.94, y);
  const side = (z - zc) * 1.4;
  const fringe = dimoFringe(ax);
  // 下巴和喉咙也是白的，接到毛领上，头一动不会从下面露出蓝边；只到头底的前半圈，
  // 后半圈是兜帽的蓝，顺进脖子和后背（官方模型背面看，头底下没有白边）。
  return smax(Math.min(side, (fringe - y) * 1.2), Math.min((-0.6 - y) * 1.5, (z + 0.02) * 1.5), 0.18);
}
// 面罩整体比兜帽隆起一点（边缘形成一道小台阶），下半张脸再鼓出一个小嘴筒，两颊略鼓。
function dimoDisp(x, y, z) {
  const m = dimoMask(x, y, z);
  // 兜帽比脸略厚，脸是"嵌"在兜帽里的；过渡坡很缓，靠光照自然出层次，不是一道贴纸台阶。
  const hood = 0.028 * (1 - smooth(-0.08, 0.06, m));
  const muzzle = Math.exp(-((x / 0.25) ** 2 + ((y + 0.36) / 0.2) ** 2)) * Math.max(0, z);
  // 下半脸颊圆润微鼓（对照官方正面：腮帮圆润饱满、额角略收，不再是直筒长圆蛋）
  const cheek = Math.exp(-(((Math.abs(x) - 0.58) / 0.3) ** 2 + ((y + 0.26) / 0.28) ** 2));
  // 兜帽后下半收进脖子，后上半保持利落贴合头型（不再鼓成秃圆后脑吞掉头顶三簇绒毛和后掠耳朵）
  const slant = 0.24 * Math.min(0, y) * smooth(0.05, -0.6, z) - 0.04 * Math.max(0, y) * smooth(0.0, -0.7, z);
  return hood + 0.13 * muzzle + 0.065 * cheek + slant + jawFill(x, y, z);
}
// 头不是一个球：官方模型的头圆润微宽、下腮饱满、额顶略柔和收圆，后脑顺进脖子。
// 在单位球方向上取超二次曲面（水平方向指数 HEAD_P，上下方向上半 HEAD_QU、下半 HEAD_QL），换成沿椭球法线的位移。
const HEAD_P = 2.25;
const HEAD_QU = 2.1;
const HEAD_QL = 2.55;
function jawFill(x, y, z) {
  const q = mix(HEAD_QU, HEAD_QL, smooth(0.05, -0.35, y));
  const hz = (Math.abs(x) ** HEAD_P + Math.abs(z) ** HEAD_P) ** (1 / HEAD_P);
  const f = (hz ** q + Math.abs(y) ** q) ** (-1 / q);
  const [a, b, c] = DIMO_GEO.HEAD_R;
  return (f - 1) / Math.hypot(x / a, y / b, z / (z < 0 ? DIMO_GEO.HEAD_RB : c));
}
const DIMO_MASK_GLSL = `
float tent(float x, float w) { return max(0.0, 1.0 - abs(x) / w); }
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
float smax(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (a - b) / k, 0.0, 1.0); return mix(b, a, h) + k * h * (1.0 - h); }
float dimoFringe(float ax) {
  float inner = ax < 0.28 ? mix(0.73, 0.905, ax / 0.28) : mix(0.905, 0.695, clamp((ax - 0.28) / 0.27, 0.0, 1.0));
  float outerShoulder = 0.065 * tent(ax - 0.67, 0.13);
  float drop = 0.24 * smoothstep(0.67, 0.95, ax);
  return inner + outerShoulder - drop;
}
float dimoMask(vec3 n) {
  float ax = abs(n.x);
  float zc = 0.21 - 0.09 * smoothstep(0.35, -0.4, n.y) - 0.08 * smoothstep(0.72, 0.94, n.y);
  float side = (n.z - zc) * 1.4;
  float fr = dimoFringe(ax);
  return smax(min(side, (fr - n.y) * 1.2), min((-0.6 - n.y) * 1.5, (n.z + 0.02) * 1.5), 0.18);
}`;
// 贴片（眼睛、嘴）的通用顶点着色器：只把贴片自己的 -1..1 坐标传下去。
const PATCH_VERT = `attribute vec2 puv; varying vec2 vUv;
void main() { vUv = puv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const AA = `float aa(float d) { float w = fwidth(d) + 1e-4; return smoothstep(-w, w, d); }`;
// 眼睛：几乎全黑，只在下缘透出暖棕；上眼皮是平的、内眼角压低一点（迪莫的凶萌眼神）。
// 睁眼贴片比眼睛本身大这么多倍，外眼角挑出去的眉锋画在多出来的那圈里。
const EYE_K = 1.4;
const IRIS_FRAG = `uniform float uSide; uniform float uLid; uniform float uAngry; varying vec2 vUv; ${AA}
// 三角形的有向距离（里面为负），用来画眉锋
float sdTri(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
  vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
  vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;
  vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
  vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
  vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(min(vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
                   vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
                   vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
  return -sqrt(d.x) * sign(d.y);
}
void main() {
  // 贴片比眼睛大 EYE_K 倍，给外眼角上的眉锋留地方；p 里眼睛本身仍是半径 1 的圆。
  vec2 p = vUv * ${EYE_K.toFixed(3)};
  // 参考官方 3D 正面图：深黑上半眼仁柔和过渡到下半暖棕虹膜；上眼睑利落斜压向内眼角（不耐烦/生气时更锐利下压）。
  float d = 1.0 - length(p * vec2(1.0, 0.96));
  float cutBase = 0.80 - 0.15 * uAngry;
  float cutSlope = 0.26 + 0.30 * uAngry;
  float cut = cutBase + cutSlope * uSide * p.x - p.y;
  // 眨眼：眼皮线从上往下扫（uLid 0..1），线以上直接透出脸，线本身靠下面的深色描边画出来。
  float lidY = mix(1.1, -1.0, uLid) - 0.22 * p.x * p.x * uLid;
  float shape = min(min(d, cut * 0.9), (lidY - p.y) * 0.9);
  float a = aa(shape);
  vec3 dark = vec3(0.09, 0.065, 0.06);
  vec3 brown = vec3(0.50, 0.38, 0.33);
  float low = 1.0 - length((p - vec2(0.0, -0.82)) / vec2(0.95, 0.84));
  vec3 col = mix(dark, brown, smoothstep(-0.18, 0.28, low) * 0.90);
  col = mix(col, vec3(0.64, 0.52, 0.47), smoothstep(-0.1, 0.3, 1.0 - length((p - vec2(0.0, -0.76)) / vec2(0.42, 0.22))) * 0.48);
  vec3 rim = vec3(0.03, 0.025, 0.03);
  col = mix(rim, col, smoothstep(0.08, 0.15, shape));
  // 眉锋（外上角利落挑出；常态已带凶萌锐气，生气时再加粗斜压）
  vec2 q = vec2(uSide * p.x, p.y);
  float top = cutBase + cutSlope * q.x;
  float band = min((0.056 + 0.032 * uAngry) * smoothstep(-0.75, 0.12, q.x) - (q.y - top), q.y - top + 0.085);
  band = min(band, d + 0.06);
  float spike = -sdTri(q, vec2(0.20, 0.88 - 0.11 * uAngry), vec2(0.84, 1.04 + 0.04 * uAngry), vec2(0.60, 0.74 - 0.08 * uAngry));
  float wing = aa(max(band, spike)) * (1.0 - smoothstep(0.02, 0.25, uLid));
  col = mix(col, rim, wing);
  a = max(a, wing);
  // 上面的颜色按 sRGB 写的，输出前转回线性，否则会被 colorspace_fragment 提亮发灰
  col = pow(col, vec3(2.2));
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;
// 闭着的眼睛：一道两头变细的弧线。uHappy=1 是向上拱的笑眼，0 是向下弯的睡眼。
// uSqueeze=1 时画成挤眼的 "> <"（打哈欠、使劲时，参考游戏截图），尖角朝鼻子。
const ARC_FRAG = `uniform float uHappy; uniform float uSqueeze; uniform float uSide; varying vec2 vUv; ${AA}
float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
void main() {
  float x = vUv.x;
  // 睡眼弯得浅一点、外眼角略往下收：低头时头是个球，左右两头本来就会被透视往上翘，弯太深就成了耷拉的八字。
  float sleepy = 0.12 - 0.42 * (1.0 - x * x) - 0.1 * uSide * x;
  float curve = mix(sleepy, -0.35 + 0.75 * (1.0 - x * x), uHappy);
  float w = 0.18 * (1.0 - 0.72 * x * x);
  float d = min(w - abs(vUv.y - curve), 0.92 - abs(x));
  if (uSqueeze > 0.5) {
    // 外侧 t=+1，内侧（鼻子那边）t=-1；两笔从外上、外下收向内侧中点，笔画在尖角处粗、末端细。
    vec2 q = vec2(uSide * x, vUv.y);
    vec2 tip = vec2(-0.6, -0.05);
    float dd = min(seg(q, tip, vec2(0.72, 0.62)), seg(q, tip, vec2(0.72, -0.5)));
    float taper = 0.15 - 0.06 * smoothstep(-0.6, 0.72, q.x);
    d = taper - dd;
  }
  vec3 col = pow(vec3(0.16, 0.24, 0.4), vec3(2.2));
  gl_FragColor = vec4(col, aa(d));
  #include <colorspace_fragment>
}`;
// 实心圆点（瞳孔、高光、鼻头）。
const DOT_FRAG = `uniform vec3 uColor; uniform float uSide; varying vec2 vUv; ${AA}
void main() {
  gl_FragColor = vec4(uColor, aa(1.0 - length(vUv)));
  #include <colorspace_fragment>
}`;
// 张开的嘴：上沿是 ω 形上唇，下面圆圆的暗红口腔，粉舌在下半，两颗小虎牙挂在上唇下。
const MOUTH_FRAG = `uniform float uOpen; uniform float uWide; uniform float uTongue; uniform float uTongueX; uniform float uFrown; varying vec2 vUv; ${AA}
void main() {
  // 嘴是一整条连着的线：闭着时是 ω（生气时撇嘴变成 ⌒）；张开时上唇直接裂开。
  vec2 p = vec2(vUv.x / max(uWide, 0.3), vUv.y * 1.6);
  float ax = abs(p.x);
  float o = clamp(uOpen, 0.0, 1.0);
  float span = 0.62;
  float curl = 0.2 * (1.0 - 0.35 * o) * mix(1.0, 1.35, clamp(uWide - 1.0, 0.0, 1.0));
  float catLine = 0.42 - curl * sin(3.14159 * clamp(ax / span, 0.0, 1.0));
  float frownLine = 0.22 + 0.14 * cos(3.14159 * clamp(ax / (span * 0.9), 0.0, 1.0));
  float line = mix(catLine, frownLine, clamp(uFrown, 0.0, 1.0));
  float halfW = mix(0.34, 0.54, o);
  float depth = 1.02 * o;
  float bottom = line - depth * sqrt(max(0.0, 1.0 - (ax / halfW) * (ax / halfW)));
  float D = min(line - p.y, p.y - bottom);
  float fw = fwidth(p.y) + 1e-4;
  float within = 1.0 - smoothstep(halfW - 0.03, halfW, ax);
  float w = 0.072;
  float onLine = 1.0 - smoothstep(span - 0.02, span + 0.02, ax);
  float ink = (1.0 - smoothstep(w - fw, w + fw, abs(D))) * onLine;
  float inside = smoothstep(-fw, fw, D) * step(0.015, o) * within;
  vec3 inkCol = vec3(0.17, 0.2, 0.3);
  vec3 mouthCol = vec3(0.62, 0.17, 0.27);
  float tongueY = bottom + depth * 0.32;
  float tg0 = 1.0 - length(vec2(p.x / (halfW * 0.62), (p.y - tongueY) / max(depth * 0.36, 0.01)));
  mouthCol = mix(mouthCol, vec3(0.95, 0.5, 0.57), aa(tg0));
  vec3 col = mix(mouthCol, inkCol, ink);
  float a = max(inside, ink);
  // 舔嘴 / 舔爪：圆润小巧的粉红舌尖轻轻探出嘴角下方，不再拉成细长条或左右急甩
  float tg = clamp(uTongue, 0.0, 1.0) * (1.0 - step(0.015, o));
  vec2 tc = vec2(uTongueX * 0.22, 0.34 - 0.12 * tg);
  float dT = min(1.0 - length((p - tc) / vec2(0.19, 0.04 + 0.13 * tg)), line - 0.01 - p.y);
  float tAlpha = aa(dT) * step(0.03, tg);
  vec3 pink = mix(vec3(0.95, 0.52, 0.6), vec3(1.0, 0.72, 0.77), smoothstep(0.32, 0.82, dT));
  vec3 tCol = mix(inkCol, pink, smoothstep(0.0, 0.14, dT));
  col = mix(col, tCol, tAlpha * (1.0 - ink));
  a = max(a, tAlpha);
  // 上面的颜色按 sRGB 写的，输出前转回线性，否则会被 colorspace_fragment 提亮发灰
  col = pow(col, vec3(2.2));
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;
/* 迪莫的小表情：嘴巴不会一直张着，也不会一直不动。
 * 闲着时每隔几秒随机来一下（抿嘴笑、轻轻舔嘴角、咂咂嘴、嘟嘴，闲久了打个哈欠）；
 * 打字时偶尔跟着哼一下，敲回车咧嘴一乐，连打很快时抿着嘴专心；睡着了偶尔砸吧砸吧嘴；被吵醒先打个哈欠。 */
const MOUTH_ACTS = {
  smile: { dur: 900, f: (u, b) => ({ open: 0.22 * b, wide: 1 + 0.3 * b }) },
  grin: { dur: 650, f: (u, b) => ({ open: 0.55 * b, wide: 1 + 0.25 * b }) },
  hum: { dur: 260, f: (u, b) => ({ open: 0.3 * b }) },
  // 闲置舔嘴角：可爱小粉舌单次轻轻掠过嘴角，不再左右快甩像蛇吐信
  lick: { dur: 900, f: (u, b) => ({ tongue: 0.78 * b, tongueX: mix(-0.42, 0.42, smooth(0.22, 0.78, u)), wide: 1 + 0.12 * b }) },
  // 舔爪专用：小舌尖朝抬起的左爪轻柔一舔
  pawlick: { dur: 920, f: (u, b) => ({ tongue: 0.82 * b, tongueX: -0.26 + 0.12 * Math.sin(u * Math.PI), wide: 1 + 0.08 * b }) },
  chatter: { dur: 900, f: (u, b) => ({ open: 0.32 * Math.abs(Math.sin(u * Math.PI * 3)) * b }) },
  pout: { dur: 1300, f: (u, b) => ({ wide: 1 - 0.32 * b }) },
  yawn: { dur: 2300, f: (u, b) => ({ open: b * b, wide: 1 - 0.28 * b, squint: b, squeeze: b > 0.35 ? 1 : 0 }) },
  mumble: { dur: 1100, f: (u, b) => ({ open: 0.1 * Math.abs(Math.sin(u * Math.PI * 4)) * b }) },
};
function createMouthMood() {
  let act = null;
  let start = 0;
  let next = performance.now() + 3000 + Math.random() * 3000;
  let keyTimes = [];
  let wasAsleep = false;
  const play = (kind, t) => {
    act = kind;
    start = t;
  };
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  return {
    // 小剧场里点播：伸懒腰打哈欠、舔爪伸舌头
    act(kind, t) {
      if (MOUTH_ACTS[kind]) play(kind, t);
    },
    onKey(label, t) {
      keyTimes.push(t);
      while (keyTimes.length && t - keyTimes[0] > 1000) keyTimes.shift();
      if (act && act !== "pout") return;
      if (label === "ret") play("grin", t);
      else if (keyTimes.length >= 8) play("pout", t);
      else if (Math.random() < 0.08) play("hum", t);
    },
    // ctx: { asleep, drowsy, idleMs, busy }；debug: { kind, u } 预览用，直接定格在某个动作的某个时刻
    update(t, ctx, debug) {
      if (debug && MOUTH_ACTS[debug.kind]) {
        const u = clamp(debug.u ?? 0.5, 0, 1);
        return { open: 0, wide: 1, tongue: 0, tongueX: 0, squint: 0, ...MOUTH_ACTS[debug.kind].f(u, Math.sin(u * Math.PI)) };
      }
      if (wasAsleep && !ctx.asleep) play("yawn", t);
      wasAsleep = ctx.asleep;
      if (!act && t > next && !ctx.busy) {
        if (ctx.asleep) play("mumble", t);
        else if (ctx.drowsy || ctx.idleMs > 25000) play(Math.random() < 0.6 ? "yawn" : "pout", t);
        else play(pick(["smile", "smile", "smile", "pout", "chatter", "lick"]), t);
      }
      const out = { open: 0, wide: 1, tongue: 0, tongueX: 0, squint: 0 };
      if (act) {
        const def = MOUTH_ACTS[act];
        const u = (t - start) / def.dur;
        if (u >= 1) {
          act = null;
          next = t + (ctx.asleep ? 6000 + Math.random() * 7000 : 4000 + Math.random() * 7000);
        } else {
          // 包络：进出都缓，中间停一会儿
          const b = smooth(0, 0.25, u) * (1 - smooth(0.7, 1, u));
          Object.assign(out, def.f(u, b));
        }
      }
      return out;
    },
  };
}
const ZONE_VERT = `
varying vec3 vPos;
varying vec3 vN;
varying vec3 vView;
#ifdef USE_REST
attribute vec3 rest;
#endif
#ifdef ROOT_SINK
attribute float tubeT;
uniform float uSink;
uniform float uSinkEnd;
#endif
#ifdef COLLAR_LIFT
uniform float uCollarLift;
#endif
#ifdef COVER_RIM
uniform vec2 uCoverRimNdc;
#endif
void main() {
  vPos = position;
#if defined(USE_REST)
  vPos = rest;
  vN = normalize(normalMatrix * normal);
#elif defined(HR)
  vPos = position / HR;
  // 头部（以及贴在头上的眼皮）直接用椭球梯度当法线，贴片和头的明暗完全一致。
  vN = normalize(normalMatrix * (position / (HR * HR)));
#else
  vPos = position;
  vN = normalize(normalMatrix * normal);
#endif
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
#ifdef ROOT_SINK
  // 腿根一段只把深度往后压（位置不动）：胸前白毛贴着身体也能盖住腿根，腿的其余部分照常在白毛前面。
  // 压多少、压到哪由 JS 按姿势给：坐着不动时压得多，白毛盖住整个腿根；抬手、伸远时只压最根上一点。
  float sink = uSink * (1.0 - smoothstep(uSinkEnd * 0.45, uSinkEnd, tubeT));
  vec4 back = projectionMatrix * vec4(mv.xyz + normalize(mv.xyz) * sink, 1.0);
  gl_Position.z = back.z / back.w * gl_Position.w;
#endif
#ifdef COLLAR_LIFT
  // 胸前白毛领略向镜头方向微提深度，保证静坐/低头打字/侧身趴睡与伸手时毛领边界饱满完整、不被手臂圆柱硬切，
  // 同时远小于身体厚度且受头部模板（stencil != 1）裁切，绝不反向透穿后脑或下巴。
  vec4 front = projectionMatrix * vec4(mv.xyz - normalize(mv.xyz) * uCollarLift, 1.0);
  gl_Position.z = front.z / front.w * gl_Position.w;
#endif
#ifdef COVER_RIM
  vec2 offset = uCoverRimNdc * vN.xy / max(length(vN.xy), 0.001);
  #ifdef ROOT_SINK
    offset *= smoothstep(0.10, 0.50, tubeT);
  #endif
  gl_Position.xy += offset * gl_Position.w;
#endif
}`;
const ZONE_FRAG = /* glsl */ `
uniform vec3 cBase;
uniform vec3 cWhite;
uniform vec3 cYellow;
uniform vec3 cOrange;
uniform vec3 cNavy;
varying vec3 vPos;
varying vec3 vN;
varying vec3 vView;
float edge(float d) {
  float w = fwidth(d) + 1e-4;
  return smoothstep(-w, w, d);
}
float stroke(float d, float half_) {
  return 1.0 - smoothstep(half_, half_ + fwidth(d) * 1.3 + 1e-4, abs(d));
}
float tri(float x) {
  return abs(fract(x) - 0.5) * 2.0;
}
${DIMO_MASK_GLSL}
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(vView);
  if (dot(n, v) < 0.0) n = -n;
  float l = clamp(dot(n, normalize(vec3(-0.35, 0.65, 0.7))) * 0.5 + 0.5, 0.0, 1.0);
  float lit = smoothstep(0.24, 0.62, l);
  vec3 shade = mix(vec3(0.76, 0.83, 0.94), vec3(1.0), lit);
  vec3 col = cBase;
  float line = 0.0;
#ifdef MODE_HEAD
  {
    // 归一化到单位球：脸罩按"朝前程度"划分，下半张脸往两颊包得更开，上缘是锯齿刘海。
    vec3 p = vPos / HR;
    float sx = abs(p.x);
    float wrap = mix(-0.05, 0.22, smoothstep(-0.45, 0.7, p.y));
    float fringe = 0.86 - 0.17 * tri(p.x * 1.9 + 0.5) - 0.14 * smoothstep(0.4, 0.8, sx);
    float dm = min(p.z - wrap, fringe - p.y);
    float m = edge(dm);
    col = mix(col, cWhite, m);
    line += stroke(dm, 0.012) * 0.8;
    // 额前向下的黄 V
    float dv = min(0.065 - abs(p.y - (0.4 + 1.0 * sx)), 0.23 - sx);
    col = mix(col, cYellow, edge(dv) * m);
    // 眼睛外下方的橙色斜方块腮红
    vec2 q = vec2(sx - 0.8, p.y + 0.18);
    vec2 r = vec2(q.x * 0.87 + q.y * 0.5, -q.x * 0.5 + q.y * 0.87);
    float dc = min(0.11 - abs(r.x), 0.09 - abs(r.y));
    col = mix(col, cOrange, edge(dc) * m);
  }
#endif
#ifdef MODE_DHEAD
  {
    vec3 p = normalize(vPos);
    float sx = abs(p.x);
    float dm = dimoMask(p);
    // 面罩边不描线，只做色块交界；交界宽度略放开一点，避免锯齿感又不发糊。
    float w = fwidth(dm) * 1.6 + 1e-4;
    float m = smoothstep(-w, w, dm);
    col = mix(col, cWhite, m);
    // 额前向下的黄 V（精确对照官方图一红框：饱满厚实、两翼清晰直到尖端，配利落暖琥珀金细描边）
    float dv = min(p.y - (0.235 + 1.46 * sx), (0.445 + 0.65 * sx) - p.y);
    float vOut = edge(dv + 0.014) * m;
    float vIn = edge(dv - 0.004) * m;
    vec3 vBorder = vec3(0.52, 0.31, 0.02);
    col = mix(col, vBorder, vOut);
    col = mix(col, cYellow, vIn);
    // 眼睛外下方的橙色斜方块腮红，贴近外眼角下方、略立的斜棱角
    vec2 q = vec2(sx - 0.74, p.y + 0.185);
    vec2 r = vec2(q.x * 0.92 + q.y * 0.39, -q.x * 0.39 + q.y * 0.92);
    float dc = min(0.068 - abs(r.x), 0.088 - abs(r.y));
    col = mix(col, cOrange, edge(dc) * m);
  }
#endif
#ifdef MODE_BODY
  {
    vec3 p = vPos;
    float hw = BIB_W * smoothstep(BIB_A, BIB_B, p.y);
    float db = min(hw - abs(p.x), p.z - 0.1);
    float m = edge(db);
    col = mix(col, cWhite, m);
    line += stroke(db, 0.012) * smoothstep(0.02, 0.08, hw);
  }
#endif
#ifdef MODE_EAR
  {
    // 对照官方正/侧/背/3/4 四视图：耳尖外上角一块干净圆角方形黄帽（内边近竖直、下边近水平，高宽比 ~1.44）
    float dx = vPos.x - 0.395;
    float dy = vPos.y - 0.16;
    float de = smin(dx, dy, 0.035);
    col = mix(col, cYellow, edge(de));
    line += stroke(de, 0.006) * 0.22;
  }
#endif
#ifdef MODE_STAR
  {
    // 对照官方四视图与星尾特写：外侧整只星尖对称平切（不再歪斜），黄区饱满接近凹角
    float ds = vPos.y - 0.235;
    col = mix(col, cYellow, edge(ds));
    line += stroke(ds, 0.007) * 0.3;
  }
#endif
#ifdef MODE_COLLAR
  // 官方白毛领：紧贴下巴的喉窝处带柔和暖米阴影，并叠入轻柔毛簇层次与暖白受光
  float neckSh = smoothstep(0.24, 0.72, vPos.y);
  col = mix(cWhite * vec3(0.84, 0.80, 0.73), cWhite, neckSh);
  col *= mix(vec3(0.95, 0.93, 0.89), vec3(1.0), 1.0 - clamp(vPos.z, 0.0, 1.0));
  shade = mix(vec3(0.88, 0.85, 0.80), vec3(1.0), smoothstep(0.14, 0.72, l));
#endif
  col *= shade;
  float f = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  col = mix(col, cNavy, clamp(line, 0.0, 1.0) * 0.5);
  float fres = 0.5;
#if defined(MODE_DHEAD) || defined(MODE_EAR) || defined(MODE_STAR) || defined(MODE_COLLAR) || defined(NO_FRES)
  // 头、耳、头顶毛、尾与星、白毛领的外轮廓由统一描边壳负责；关闭菲涅尔压暗，避免交界处出现暗边接缝。
  fres = 0.0;
#endif
  col = mix(col, cNavy, smoothstep(0.86, 0.99, f) * fres);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;
function zoneMat(mode, base, side = THREE.FrontSide, defs = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: ZONE_VERT,
    fragmentShader: ZONE_FRAG,
    defines: { ["MODE_" + mode]: "", ...defs },
    side,
    extensions: { derivatives: true },
    uniforms: {
      cBase: { value: new THREE.Color(base) },
      cWhite: { value: new THREE.Color(DIMO.WHITE) },
      cYellow: { value: new THREE.Color(DIMO.YELLOW) },
      cOrange: { value: new THREE.Color(DIMO.ORANGE) },
      cNavy: { value: new THREE.Color(DIMO.NAVY) },
    },
  });
}
function roundedSlab(w, d, r, height) {
  const shape = new THREE.Shape();
  const x = w / 2;
  const y = d / 2;
  const rad = Math.min(r, x, y);
  shape.moveTo(-x + rad, -y);
  shape.lineTo(x - rad, -y);
  shape.quadraticCurveTo(x, -y, x, -y + rad);
  shape.lineTo(x, y - rad);
  shape.quadraticCurveTo(x, y, x - rad, y);
  shape.lineTo(-x + rad, y);
  shape.quadraticCurveTo(-x, y, -x, y - rad);
  shape.lineTo(-x, -y + rad);
  shape.quadraticCurveTo(-x, -y, -x + rad, -y);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 5 });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function buildLegendAtlas(items) {
  const cols = 8;
  const rows = 8;
  const cell = 128;
  const size = cols * cell; // 1024x1024，60 个键全放进一张贴图
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  g.clearRect(0, 0, size, size);

  items.forEach((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = col * cell;
    const oy = row * cell;
    if (item.star) {
      // 迪莫星光空格微标：正四角星（1:1 方形贴片，不变形）
      g.save();
      g.translate(ox + 64, oy + 64);
      g.beginPath();
      const outer = 40;
      const inner = 15;
      for (let i = 0; i < 8; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 4;
        const r = i % 2 === 0 ? outer : inner;
        if (i === 0) g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.closePath();
      g.fillStyle = "#f5b82e";
      g.fill();
      g.lineWidth = 4;
      g.lineJoin = "round";
      g.strokeStyle = "#2c4370";
      g.stroke();
      g.restore();
    } else {
      g.fillStyle = item.color;
      g.textAlign = "center";
      g.textBaseline = "middle";
      const wide = item.text.length > 1;
      g.font = wide ? "600 36px sans-serif" : "700 64px sans-serif";
      g.fillText(item.text, ox + 64, oy + 72);
    }
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return { tex, cols, rows, size };
}

// 一条按高度取值的平滑曲线（Catmull-Rom），用来描身体的轮廓。
function profile(pts) {
  const n = pts.length;
  return (y) => {
    if (y <= pts[0][0]) return pts[0][1];
    if (y >= pts[n - 1][0]) return pts[n - 1][1];
    let i = 0;
    while (y > pts[i + 1][0]) i++;
    const p0 = pts[Math.max(0, i - 1)][1];
    const p1 = pts[i][1];
    const p2 = pts[i + 1][1];
    const p3 = pts[Math.min(n - 1, i + 2)][1];
    const t = (y - pts[i][0]) / (pts[i + 1][0] - pts[i][0]);
    const t2 = t * t;
    return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t2 * t);
  };
}

// u、v 都在 0..1 的参数曲面。
function surface(nu, nv, fn) {
  const pos = new Float32Array((nu + 1) * (nv + 1) * 3);
  const index = [];
  const p = new THREE.Vector3();
  let n = 0;
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      fn(i / nu, j / nv, p);
      pos[n++] = p.x;
      pos[n++] = p.y;
      pos[n++] = p.z;
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      const c = a + nu + 1;
      index.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}

/* 软管：沿曲线走的管子，粗细可变，末端是半球。按档位自适应细分，脏缓存只在形变时重算顶点。 */
function makeTube(mat, seg = 28, sides = 14, cap = 5) {
  const rings = seg + 1 + cap;
  const geo = new THREE.BufferGeometry();
  geo.userData.tube = { seg, sides, cap, rings };
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(rings * sides * 3), 3));
  // 每个顶点在管子上的位置 0..1（末端的圆帽算 1），腿根压深度时用
  const tubeT = new Float32Array(rings * sides);
  for (let r = 0; r < rings; r++) tubeT.fill(Math.min(1, r / seg), r * sides, (r + 1) * sides);
  geo.setAttribute("tubeT", new THREE.BufferAttribute(tubeT, 1));
  geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(rings * sides * 3), 3));
  const index = [];
  for (let r = 0; r < rings - 1; r++) {
    for (let k = 0; k < sides; k++) {
      const a = r * sides + k;
      const b = r * sides + ((k + 1) % sides);
      index.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  geo.setIndex(index);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

const tubeP = V(0, 0, 0);
const tubeT = V(0, 0, 0);
const tubeN = V(0, 0, 0);
const tubeB = V(0, 0, 0);
const AXIS_X = V(1, 0, 0);
const AXIS_Z = V(0, 0, 1);
const AXIS_Y = V(0, 1, 0);

function shapeTube(mesh, path, radius) {
  const { seg, sides, cap, rings } = mesh.geometry.userData.tube;
  const pos = mesh.geometry.attributes.position;
  const nor = mesh.geometry.attributes.normal;
  let n = 0;
  let endR = 0;
  let capA = 0;
  path.getTangent(0, tubeT);
  tubeN.copy(Math.abs(tubeT.x) < 0.9 ? AXIS_X : AXIS_Z);
  for (let r = 0; r < rings; r++) {
    let rad;
    if (r <= seg) {
      const t = r / seg;
      path.getPoint(t, tubeP);
      path.getTangent(t, tubeT);
      rad = radius(t);
      endR = rad;
    } else {
      const a = ((r - seg) / cap) * (Math.PI / 2);
      capA = a;
      path.getPoint(1, tubeP);
      path.getTangent(1, tubeT);
      tubeP.addScaledVector(tubeT, endR * Math.sin(a));
      rad = endR * Math.cos(a);
    }
    // 平行移动的法线，管子拐弯时不会拧麻花。
    tubeN.addScaledVector(tubeT, -tubeN.dot(tubeT));
    if (tubeN.lengthSq() < 1e-8) tubeN.copy(Math.abs(tubeT.x) < 0.9 ? AXIS_X : AXIS_Z).addScaledVector(tubeT, -tubeT.x);
    tubeN.normalize();
    tubeB.crossVectors(tubeT, tubeN);
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const c = ca * rad;
      const d = sa * rad;
      const cc = Math.cos(capA);
      const cs = Math.sin(capA);
      nor.setXYZ(
        n,
        (tubeN.x * ca + tubeB.x * sa) * cc + tubeT.x * cs,
        (tubeN.y * ca + tubeB.y * sa) * cc + tubeT.y * cs,
        (tubeN.z * ca + tubeB.z * sa) * cc + tubeT.z * cs,
      );
      pos.setXYZ(
        n++,
        tubeP.x + tubeN.x * c + tubeB.x * d,
        tubeP.y + tubeN.y * c + tubeB.y * d,
        tubeP.z + tubeN.z * c + tubeB.z * d,
      );
    }
  }
  pos.needsUpdate = true;
  nor.needsUpdate = true;
}

const ROWS = [
  [["`", 1], ["1", 1], ["2", 1], ["3", 1], ["4", 1], ["5", 1], ["6", 1], ["7", 1], ["8", 1], ["9", 1], ["0", 1], ["-", 1], ["=", 1], ["del", 2]],
  [["tab", 1.5], ["q", 1], ["w", 1], ["e", 1], ["r", 1], ["t", 1], ["y", 1], ["u", 1], ["i", 1], ["o", 1], ["p", 1], ["[", 1], ["]", 1], ["\\", 1.5]],
  [["caps", 1.75], ["a", 1], ["s", 1], ["d", 1], ["f", 1], ["g", 1], ["h", 1], ["j", 1], ["k", 1], ["l", 1], [";", 1], ["'", 1], ["ret", 2.25]],
  [["shift", 2.25], ["z", 1], ["x", 1], ["c", 1], ["v", 1], ["b", 1], ["n", 1], ["m", 1], [",", 1], [".", 1], ["/", 1], ["shift", 2.75]],
  [["ctrl", 1.25], ["alt", 1.25], ["cmd", 1.25], ["space", 6.75], ["cmd", 1.25], ["alt", 1.25], ["ctrl", 1.25]],
];

const SHOW = {
  "`": "`", del: "⌫", tab: "tab", caps: "caps", ret: "⏎",
  shift: "⇧", ctrl: "ctrl", alt: "alt", cmd: "⌘", space: "",
};

// 键盘整体面向猫：行序反转、左右镜像，所以主人左手区的键落在画面右边。
const OWNER_LEFT = new Set([
  "`", "1", "2", "3", "4", "5", "tab", "q", "w", "e", "r", "t",
  "caps", "a", "s", "d", "f", "g", "shift", "z", "x", "c", "v", "b",
  "ctrl", "alt", "cmd", "esc",
]);

/* ---------- 猫的形体（猫自己的坐标：脚底 y=0，胸口朝 +z） ---------- */
const DIMO_GEO = {
  // Q 版幼兽：头和身子差不多大，身子圆墩墩、偏矮，前腿短粗。
  BODY_H: 1.46,
  // 肩膀往上不再收成一个小圆顶，而是宽宽地顶进头里（脖子和头差不多宽），头像是从身子上长出来的
  TOP0: 1.25,
  halfW: profile([[0, 0.74], [0.08, 0.8], [0.3, 0.86], [0.55, 0.84], [0.8, 0.76], [1.05, 0.7], [1.25, 0.66], [1.46, 0.58]]),
  frontZ: profile([[0, 0.44], [0.08, 0.5], [0.3, 0.58], [0.6, 0.58], [0.9, 0.52], [1.2, 0.44], [1.46, 0.34]]),
  backZ: profile([[0, -0.84], [0.08, -0.9], [0.3, -0.98], [0.6, -0.94], [0.9, -0.78], [1.2, -0.56], [1.46, -0.32]]),
  HEAD_Y: 1.61,
  HEAD_Z: 0.18,
  // 头的三个半轴（左右、上下、前后）：官方正面脸宽/头高约 0.90，后脑紧凑圆润
  HEAD_R: [0.8, 0.72, 0.75],
  HEAD_RB: 0.74,
  LEG_R: 0.2,
  FOOT: 1.05,
  SHOULDER: { L: V(-0.28, 0.92, 0.08), R: V(0.28, 0.92, 0.08) },
  REST: { L: V(-0.25, 0.11, 0.76), R: V(0.25, 0.11, 0.76) },
  HOVER: { L: V(-0.44, 0.76, 0.88), R: V(0.44, 0.76, 0.88) },
};
// 站姿（照官方 3D 模型的正、侧、背面图）：四脚站立，身子横过来；头和坐着时差不多高，只往前一点；兜帽后沿顺进后背。
// 脊柱按第 v 圈给：v=0 是屁股尖，1 是脖子末端（埋在头里）；肩膀那一圈 v≈0.68 和坐姿对齐。
// 站姿量自官方模型侧面、正面截图（assets/ref/dimo/official-3d/turntable，以头高 H≈1.7 为单位）：
// 后背离地 0.78H、肚皮离地 0.24H（身子厚、腿短）；下巴离地 0.67H；屁股在头后沿后面 0.44H；
// 正面看身子比两条前腿宽，从腿两边露出来；前腿两条靠得近。
const DIMO_STAND = {
  y: profile([[0, 1.02], [0.15, 1.0], [0.4, 0.98], [0.66, 0.97], [0.76, 1.06], [0.86, 1.27], [1, 1.64]]),
  z: profile([[0, -1.45], [0.15, -1.15], [0.4, -0.58], [0.66, 0.02], [0.76, 0.22], [0.86, 0.38], [1, 0.48]]),
  w: profile([[0, 0.6], [0.15, 0.64], [0.4, 0.56], [0.68, 0.6], [0.86, 0.52], [1, 0.42]]),
  h: profile([[0, 0.47], [0.15, 0.48], [0.4, 0.42], [0.68, 0.53], [0.86, 0.47], [1, 0.4]]),
  CAP0: 0.26, // 屁股那头收圆（按 v 算）
  CAP1: 0.12, // 脖子那头
  COLLAR: 0.39, // 胸前白毛盖住的那段脊柱，相对坐姿的比例
  COLLAR_SPAN: 1.42, // 白毛左右包到多少弧度（坐着 1.05）：官方的白毛从左腮一直围到右腮
  HEAD: V(0, 1.94, 0.55),
  SHOULDER: { L: V(-0.27, 0.985, 0.2), R: V(0.27, 0.985, 0.2) },
  PAW: { L: V(-0.25, 0.11, 0.3), R: V(0.25, 0.11, 0.3) },
  // 后腿：坐着时脚在身子前两侧（原来的位置），站着时在屁股正下方
  HIND_SIT: { L: V(-0.53, 0.1, 0.33), R: V(0.53, 0.1, 0.33) },
  HIND: { L: V(-0.38, 0.1, -1.12), R: V(0.38, 0.1, -1.12) },
  // 站起来时身子侧过来这么多（弧度，脸朝画面左前方），从桌面镜头能看到身子和尾巴
  YAW: -0.6,
};
// 趴着（官方「站立休息」：肚皮贴地、前爪往前伸、下巴搁在爪子上，微微 3/4 侧身露出身体、毛领和星尾）。
const DIMO_LIE = {
  y: profile([[0, 0.44], [0.15, 0.44], [0.4, 0.42], [0.66, 0.42], [0.76, 0.46], [0.86, 0.55], [1, 0.78]]),
  z: profile([[0, -1.52], [0.15, -1.24], [0.4, -0.7], [0.66, -0.14], [0.76, 0.06], [0.86, 0.24], [1, 0.4]]),
  w: profile([[0, 0.62], [0.15, 0.7], [0.4, 0.6], [0.68, 0.62], [0.86, 0.52], [1, 0.42]]),
  h: profile([[0, 0.44], [0.15, 0.46], [0.4, 0.42], [0.68, 0.45], [0.86, 0.42], [1, 0.38]]),
  HEAD: V(0, 0.9, 0.52),
  SHOULDER: { L: V(-0.28, 0.46, 0.02), R: V(0.28, 0.46, 0.02) },
  PAW: { L: V(-0.25, 0.1, 0.74), R: V(0.25, 0.1, 0.74) },
  // 后腿收在身子两侧，脚掌往前
  HIND: { L: V(-0.56, 0.1, -0.88), R: V(0.56, 0.1, -0.88) },
  // 尾巴从屁股上沿自然向后右舒展落地，星尾完整露在身旁后侧，不碰大腿也不压键盘
  TAIL: [V(0, 0.66, -1.42), V(0.1, 0.48, -1.66), V(0.24, 0.3, -1.84), V(0.4, 0.2, -1.94), V(0.56, 0.18, -1.98), V(0.72, 0.18, -1.98)],
};
// 伸懒腰（官方「放松」）：前身压低、两只前爪往前伸直，屁股撅高，尾巴竖起来，仰着头打哈欠。
const DIMO_STRETCH = {
  y: profile([[0, 1.18], [0.15, 1.16], [0.4, 0.98], [0.66, 0.7], [0.76, 0.68], [0.86, 0.78], [1, 1.06]]),
  z: profile([[0, -1.48], [0.15, -1.2], [0.4, -0.65], [0.66, -0.05], [0.76, 0.17], [0.86, 0.38], [1, 0.56]]),
  HEAD: V(0, 1.32, 0.76),
  SHOULDER: { L: V(-0.28, 0.6, 0.16), R: V(0.28, 0.6, 0.16) },
  PAW: { L: V(-0.26, 0.1, 0.9), R: V(0.26, 0.1, 0.9) },
  HIND: { L: V(-0.38, 0.1, -1.28), R: V(0.38, 0.1, -1.28) },
  TAIL: [V(0, 1.42, -1.35), V(0.02, 1.6, -1.55), V(0.04, 1.74, -1.7), V(0.06, 1.84, -1.8), V(0.08, 1.9, -1.86), V(0.1, 1.92, -1.88)],
};
// 走路时尾巴竖起来、尖往前勾（猫走路都翘着尾巴）
const TAIL_WALK = [V(0, 1.32, -1.22), V(0.02, 1.54, -1.36), V(0.04, 1.75, -1.42), V(0.06, 1.92, -1.4), V(0.08, 2.04, -1.3), V(0.1, 2.12, -1.16)];
// 追尾巴：尾巴往身子一侧斜上方甩出去（x 为正这一侧，扑的方向反过来时左右翻），头扭过去盯着它
const TAIL_CHASE = [V(0, 1.3, -1.25), V(0.22, 1.46, -1.44), V(0.46, 1.6, -1.54), V(0.7, 1.7, -1.5), V(0.88, 1.76, -1.36), V(1.02, 1.78, -1.18)];
/* 待机小剧场：闲下来以后隔一阵演一段，一有按键/动鼠标就中断、跑回键盘前坐好。
 * 每段是几步：stand 站着张望、walk 走到一边（far）或走回家（home）、lie 趴着、stretch 伸懒腰、chase 扭身扑两下尾巴、lick 坐着舔爪。
 * 数字是这一步持续的毫秒范围。 */
const EPISODES = [
  { id: "lookout", w: 2, tags: ["lookout"], steps: [["stand", 4200, 6200]] },
  { id: "walk_look", w: 3, tags: ["walk", "lookout"], steps: [["walk", "far"], ["stand", 2600, 4000], ["walk", "home"]] },
  { id: "walk_nap", w: 2, tags: ["walk", "rest"], steps: [["walk", "far"], ["lie", 9500, 14500], ["walk", "home"]] },
  { id: "nap_lie", w: 2, tags: ["rest"], steps: [["lie", 11000, 17000]] },
  { id: "stretch", w: 3, tags: ["stretch"], steps: [["stand", 800, 1100], ["stretch", 3400, 3400], ["stand", 1300, 1900]] },
  { id: "chase", w: 2, tags: ["play"], steps: [["stand", 800, 1100], ["chase", 3100, 3100], ["stand", 1200, 1800]] },
  { id: "lick", w: 3, tags: ["groom"], steps: [["lick", 3600, 3600]] },
];
// 走路：世界坐标里只在键盘后面左右走（缩小整体尺寸后走动范围更舒展，同时保证最右端趴下时星尾仍留足右边距）
const WALK = { MIN_X: -0.72, MAX_X: 0.68, SPEED: 0.66, RUSH: 1.55, CYCLE: 1.15, TURN: 3.2, DUTY: 0.62 };
// 支撑期脚相对身子往后挪的距离（猫自己的坐标）：按速度和周期算出不打滑的步幅，再放大一点（官方走路步子迈得很开）
const STRIDE = ((WALK.SPEED * WALK.CYCLE * WALK.DUTY) / CAT_SCALE) * 1.28;
// 点一下身子：蹦一下（官方「开心」），毫秒
const JUMP_MS = 720;
// 待机多久（毫秒，没有按键、没动鼠标）开始演小剧场
const STAND_AFTER = 12000;
const RISE = 34;
const FALL = 48;
const STRIKE = RISE + FALL;

// 迪莫专用的 3D 实现（小黑在 live3d-cat.js，两边互不影响）。
export function createDimoLive(canvas) {
  const { BODY_H, TOP0, halfW, frontZ, backZ, HEAD_Y, HEAD_Z, HEAD_R, LEG_R, FOOT, SHOULDER, REST, HOVER } = DIMO_GEO;
  const urlPerf = typeof location !== "undefined" ? new URLSearchParams(location.search).get("perf") : null;
  let initialTier = urlPerf === "low" || urlPerf === "high"
    ? urlPerf
    : ((navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4 ? "low" : "high");
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: initialTier !== "low",
      stencil: true,
      preserveDrawingBuffer: true,
      powerPreference: initialTier === "low" ? "low-power" : "default",
    });
  } catch (err) {
    console.warn("live3d unavailable", err);
    return null;
  }
  if (!urlPerf && initialTier === "high") {
    try {
      const gl = renderer.getContext();
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      if (dbg) {
        const gpu = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "");
        if (/swiftshader|llvmpipe|software|basic render|intel.*(hd|uhd) graphics|mali-4/i.test(gpu)) {
          initialTier = "low";
        }
      }
    } catch {}
  }
  let curTier = initialTier;
  let maxDpr = curTier === "low" ? 1.25 : 2;
  const TUBE_OPT = initialTier === "low" ? { seg: 20, sides: 10, cap: 4 } : { seg: 28, sides: 14, cap: 5 };
  const HEAD_SEG = initialTier === "low" ? [44, 32] : [64, 48];
  const makeDimoTube = (mat) => makeTube(mat, TUBE_OPT.seg, TUBE_OPT.sides, TUBE_OPT.cap);

  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(31, 1, 0.1, 60);
  camera.position.set(0, 4.55, 8.1);
  camera.lookAt(0, 1.32, 0);

  /* ---------- 键盘（迪莫专属：InstancedMesh + 单张字符图集，128 次绘制压缩为 2 次） ---------- */
  const keyList = [];
  const board = new THREE.Group();
  scene.add(board);
  const unitGeo = roundedSlab(UNIT - 0.028, UNIT - 0.028, 0.04, 0.09);
  const modLabels = new Set(["tab", "caps", "shift", "ctrl", "alt", "cmd", "del"]);

  const keySpecs = [];
  ROWS.forEach((row, r) => {
    const units = row.reduce((sum, [, w]) => sum + w, 0);
    let cursor = -units / 2;
    for (const [label, w] of row) {
      const sx = DESK_DX - (cursor + w / 2) * UNIT;
      const sz = Z0 + (ROWS.length - 1 - r + 0.5) * UNIT;
      const isRet = label === "ret";
      const isBlush = label === "`";
      const isSpace = label === "space";
      const base = isRet ? KEY_ACCENT : isBlush ? KEY_BLUSH : isSpace ? KEY_SPACE : modLabels.has(label) ? KEY_MOD : KEY;
      const ink = isRet ? "#6e4406" : isBlush ? "#fffaf2" : "#2c4370";
      const faceW = isSpace ? UNIT - 0.04 : Math.min(w * UNIT - 0.05, 0.46);
      const faceD = isSpace ? UNIT - 0.04 : UNIT - 0.05;
      keySpecs.push({
        label,
        x: sx,
        z: sz,
        w,
        faceW,
        faceD,
        baseColor: new THREE.Color(base),
        text: SHOW[label] ?? label,
        color: ink,
        star: isSpace,
      });
      cursor += w;
    }
  });

  const capMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const capMesh = new THREE.InstancedMesh(unitGeo, capMat, keySpecs.length);
  capMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const keyDummy = new THREE.Object3D();

  const atlas = buildLegendAtlas(keySpecs);
  const legendPos = new Float32Array(keySpecs.length * 4 * 3);
  const legendUv = new Float32Array(keySpecs.length * 4 * 2);
  const legendIdx = [];
  const eps = 1.5 / atlas.size;

  keySpecs.forEach((s, idx) => {
    keyDummy.position.set(s.x, 0.02, s.z);
    keyDummy.scale.set(s.w, 1, 1);
    keyDummy.updateMatrix();
    capMesh.setMatrixAt(idx, keyDummy.matrix);
    capMesh.setColorAt(idx, s.baseColor);

    const col = idx % atlas.cols;
    const row = Math.floor(idx / atlas.cols);
    const u0 = col / atlas.cols + eps;
    const u1 = (col + 1) / atlas.cols - eps;
    const v1 = 1 - row / atlas.rows - eps;
    const v0 = 1 - (row + 1) / atlas.rows + eps;

    const hw = s.faceW * 0.5;
    const hd = s.faceD * 0.5;
    const fy = 0.02 + 0.094;
    const pOff = idx * 12;
    legendPos[pOff + 0] = s.x - hw; legendPos[pOff + 1] = fy; legendPos[pOff + 2] = s.z - hd;
    legendPos[pOff + 3] = s.x + hw; legendPos[pOff + 4] = fy; legendPos[pOff + 5] = s.z - hd;
    legendPos[pOff + 6] = s.x - hw; legendPos[pOff + 7] = fy; legendPos[pOff + 8] = s.z + hd;
    legendPos[pOff + 9] = s.x + hw; legendPos[pOff + 10] = fy; legendPos[pOff + 11] = s.z + hd;

    const uOff = idx * 8;
    legendUv[uOff + 0] = u1; legendUv[uOff + 1] = v0;
    legendUv[uOff + 2] = u0; legendUv[uOff + 3] = v0;
    legendUv[uOff + 4] = u1; legendUv[uOff + 5] = v1;
    legendUv[uOff + 6] = u0; legendUv[uOff + 7] = v1;

    const vb = idx * 4;
    legendIdx.push(vb, vb + 2, vb + 1, vb + 1, vb + 2, vb + 3);
    keyList.push({ label: s.label, x: s.x, z: s.z, w: s.w, base: s.baseColor, lit: false, prevLit: false });
  });
  capMesh.instanceMatrix.needsUpdate = true;
  if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;

  const legendGeo = new THREE.BufferGeometry();
  const legendPosAttr = new THREE.BufferAttribute(legendPos, 3);
  legendPosAttr.setUsage(THREE.DynamicDrawUsage);
  legendGeo.setAttribute("position", legendPosAttr);
  legendGeo.setAttribute("uv", new THREE.BufferAttribute(legendUv, 2));
  legendGeo.setIndex(legendIdx);
  const legendMat = new THREE.MeshBasicMaterial({ map: atlas.tex, transparent: true });
  const legendMesh = new THREE.Mesh(legendGeo, legendMat);
  board.add(capMesh, legendMesh);

  const boardW = 15.2 * UNIT + 0.24;
  const boardD = 5 * UNIT + 0.24;
  const boardBase = new THREE.Mesh(roundedSlab(boardW, boardD, 0.14, 0.07), flat(BOARD));
  boardBase.position.set(DESK_DX, 0, Z0 + 2.5 * UNIT);
  const boardDeck = new THREE.Mesh(roundedSlab(boardW - 0.14, boardD - 0.14, 0.09, 0.015), flat(BOARD_DECK));
  boardDeck.position.set(DESK_DX, 0.062, Z0 + 2.5 * UNIT);
  board.add(boardBase, boardDeck);

  /* ---------- 鼠标：在键盘左边，靠猫这一侧（同步星光海蓝配色） ---------- */
  const MOUSE_AT = V(DESK_DX - boardW / 2 - 0.35, 0, Z0 + 1.50 * UNIT);
  const mouseRig = createDesignerMouse3D({
    at: MOUSE_AT,
    rim: MOUSE_RIM,
    skirt: "#3b5d9c",
    palm: "#d4e6fc",
    button: "#f7f9ff",
    seam: "#486599",
    ao: "#89ace0",
    bezel: "#233963",
    channel: "#162645",
    wheel: KEY_ACCENT,
    wheelRing: "#d4a21c",
    hit: KEY_HIT,
    emblem: "dimo",
  });
  const mouse = mouseRig.group;
  const wheel = mouseRig.wheel;
  scene.add(mouse);

  /* ---------- 猫 ---------- */
  const cat = new THREE.Group();
  cat.position.set(0, 0, CAT_Z);
  cat.scale.setScalar(CAT_SCALE);
  scene.add(cat);

  const furMat = zoneMat("PLAIN", DIMO.BLUE, THREE.FrontSide, { NO_FRES: "" });
  // 前腿的管子：腿根那一段深度轻柔微压，与身躯同色且关闭内边缘暗圈，消除臂肩交界接缝线。
  // 描边管用同一组压深度的参数一起压，避免深蓝描边线从白毛前面透出。
  const coverRimNdc = { value: new THREE.Vector2() };
  const frontRimMaterial = (sink) => new THREE.ShaderMaterial({
    vertexShader: ZONE_VERT,
    fragmentShader: `uniform vec3 cBase; void main() { gl_FragColor = vec4(cBase, 1.0);
  #include <colorspace_fragment>
}`,
    defines: sink ? { ROOT_SINK: "", COVER_RIM: "" } : { COVER_RIM: "" },
    side: THREE.BackSide,
    uniforms: { cBase: { value: new THREE.Color(DIMO.NAVY) }, uCoverRimNdc: coverRimNdc, ...sink },
  });
  const pawRimMat = frontRimMaterial();
  const legMats = () => {
    const sink = { uSink: { value: 0.18 }, uSinkEnd: { value: 0.56 } };
    const core = zoneMat("PLAIN", DIMO.BLUE, THREE.FrontSide, { ROOT_SINK: "", NO_FRES: "" });
    Object.assign(core.uniforms, sink);
    return { core, rim: frontRimMaterial(sink) };
  };
  const furTwoSide = zoneMat("PLAIN", DIMO.BLUE, THREE.DoubleSide);
  const lineMat = rimMat(DIMO.NAVY);
  const sockMat = zoneMat("PLAIN", DIMO.BLUE, THREE.FrontSide, { NO_FRES: "" });
  // 直接用纯蓝着身体，避免旧 MODE_BODY BIB_W=0 在前胸中线 x=0 留下一道白色虚缝
  const bodyMat = zoneMat("PLAIN", DIMO.BLUE, THREE.DoubleSide);

  // 上半身靠剪切变形倾斜，屁股始终坐在桌上。
  const upper = new THREE.Group();
  upper.matrixAutoUpdate = false;
  cat.add(upper);
  const torso = new THREE.Group();
  upper.add(torso);
  /* 身体：沿一条脊柱放样。每一圈截面是椭圆：中心 (y, z)、侧向半宽 w（沿 x）、腹背半厚 h、截面朝向 phi
   * （phi=0 截面水平、肚皮朝前 +z；phi=π/2 截面竖直、肚皮朝下）。
   * 坐着：截面一层层水平叠上去，就是原来的梨形身子；站着：截面竖起来，身子横过来，屁股在后、胸口在前。
   * 中间状态：从肩膀那一圈往两头，逐段插值每段脊柱的长度和方向（像把脊柱掰过去），半路不会缩水，也不会穿到桌面下面。 */
  const NU = 56;
  const NV = 44;
  const JA = 30; // 肩膀那一圈，坐下、站起都绕着它转
  const loftTable = (fn, perpendicular) => {
    const T = { y: [], z: [], w: [], h: [], phi: [], len: [0], ang: [0] };
    for (let j = 0; j <= NV; j++) {
      const [y, z, w, h, phi] = fn(j / NV);
      T.y.push(y);
      T.z.push(z);
      T.w.push(w);
      T.h.push(h);
      T.phi.push(phi);
    }
    for (let j = 1; j <= NV; j++) {
      T.len.push(Math.hypot(T.y[j] - T.y[j - 1], T.z[j] - T.z[j - 1]));
      T.ang.push(Math.atan2(T.y[j] - T.y[j - 1], T.z[j] - T.z[j - 1]));
    }
    // 站姿的截面垂直于脊柱
    if (perpendicular) {
      for (let j = 0; j <= NV; j++) {
        const a = Math.max(0, j - 3);
        const b = Math.min(NV, j + 3);
        T.phi[j] = Math.PI / 2 - Math.atan2(T.y[b] - T.y[a], T.z[b] - T.z[a]);
      }
    }
    return T;
  };
  const roundEnd = (d, r) => Math.sqrt(1 - (1 - Math.min(1, Math.max(0, d) / r)) ** 2);
  const SIT = loftTable((v) => {
    const y = v * BODY_H;
    const base = roundEnd(y, 0.12);
    const top = 1 - 0.8 * smooth(TOP0, BODY_H, y);
    return [y, (frontZ(y) + backZ(y)) / 2, halfW(y) * base * top, ((frontZ(y) - backZ(y)) / 2) * base * top, 0];
  });
  const famTable = (P) =>
    loftTable((v) => {
      const cap = roundEnd(v, DIMO_STAND.CAP0) * roundEnd(1 - v, DIMO_STAND.CAP1);
      return [P.y(v), P.z(v), (P.w ?? DIMO_STAND.w)(v) * cap, (P.h ?? DIMO_STAND.h)(v) * cap, 0];
    }, true);
  const STAND = famTable(DIMO_STAND);
  const LIE = famTable(DIMO_LIE);
  const STRETCH = famTable(DIMO_STRETCH);
  // 站姿一族（站、趴、伸懒腰）按权重混成一张表 FAM，再和坐姿 SIT 之间按 k 插值
  const FAM = { y: new Float32Array(NV + 1), z: new Float32Array(NV + 1), w: new Float32Array(NV + 1), h: new Float32Array(NV + 1), phi: new Float32Array(NV + 1), len: new Float32Array(NV + 1), ang: new Float32Array(NV + 1) };
  function blendFamily(wl, ws) {
    const w0 = 1 - wl - ws;
    for (const key of ["y", "z", "w", "h", "phi", "len", "ang"]) {
      const a = STAND[key];
      const b = LIE[key];
      const c = STRETCH[key];
      const o = FAM[key];
      for (let j = 0; j <= NV; j++) o[j] = a[j] * w0 + b[j] * wl + c[j] * ws;
    }
  }
  blendFamily(0, 0);
  // 当前姿势下的每一圈截面（每帧由 blendLoft 算）
  const cur = { y: new Float32Array(NV + 1), z: new Float32Array(NV + 1), w: new Float32Array(NV + 1), h: new Float32Array(NV + 1), phi: new Float32Array(NV + 1), hb: new Float32Array(NV + 1), lift: 0 };
  // 站着时屁股两侧的大腿（官方模型后腿根是鼓起来的一大块，和屁股连成一体）：截面在斜下方两侧往外鼓，按第几圈给鼓多少
  const HAUNCH = Float32Array.from({ length: NV + 1 }, (_, j) => 0.2 * Math.exp(-(((j / NV - 0.2) / 0.13) ** 2)));
  const HAUNCH_U = Float32Array.from({ length: NU + 1 }, (_, i) => {
    const u = (i / NU) * Math.PI * 2;
    const c = 0.6;
    const d = Math.min(Math.abs(u - c), Math.abs(u - (Math.PI - c)));
    return Math.exp(-((d / 0.6) ** 2));
  });
  // bob：走路时身子一起一伏（只抬身子，脚还在地上）；wl 趴着的程度，趴下时两侧大腿鼓得更开
  function blendLoft(k, bob = 0, wl = 0) {
    cur.y[JA] = mix(SIT.y[JA], FAM.y[JA], k);
    cur.z[JA] = mix(SIT.z[JA], FAM.z[JA], k);
    for (let j = JA + 1; j <= NV; j++) {
      const len = mix(SIT.len[j], FAM.len[j], k);
      const ang = mix(SIT.ang[j], FAM.ang[j], k);
      cur.y[j] = cur.y[j - 1] + len * Math.sin(ang);
      cur.z[j] = cur.z[j - 1] + len * Math.cos(ang);
    }
    for (let j = JA - 1; j >= 0; j--) {
      const len = mix(SIT.len[j + 1], FAM.len[j + 1], k);
      const ang = mix(SIT.ang[j + 1], FAM.ang[j + 1], k);
      cur.y[j] = cur.y[j + 1] - len * Math.sin(ang);
      cur.z[j] = cur.z[j + 1] - len * Math.cos(ang);
    }
    let low = 0;
    for (let j = 0; j <= NV; j++) {
      cur.w[j] = mix(SIT.w[j], FAM.w[j], k);
      cur.h[j] = mix(SIT.h[j], FAM.h[j], k);
      cur.phi[j] = mix(SIT.phi[j], FAM.phi[j], k);
      cur.hb[j] = HAUNCH[j] * k * (1 + 0.6 * wl);
      low = Math.min(low, cur.y[j] - cur.h[j] * Math.abs(Math.sin(cur.phi[j])));
    }
    // 半路上屁股会往下扫：整个身子抬起来，最低点贴着桌面
    cur.lift = Math.max(0, -low);
    const dy = cur.lift + bob;
    if (dy) for (let j = 0; j <= NV; j++) cur.y[j] += dy;
  }
  // 在第 jf 圈（可以是小数）、绕身体 a 角的位置取表面点和外法线；push 沿法线往外推。
  const sec = { y: 0, z: 0, w: 0, h: 0, sp: 0, cp: 1 };
  function secAt(jf) {
    const f = clamp(jf, 0, NV);
    const j0 = Math.min(NV - 1, Math.floor(f));
    const t = f - j0;
    sec.y = mix(cur.y[j0], cur.y[j0 + 1], t);
    sec.z = mix(cur.z[j0], cur.z[j0 + 1], t);
    sec.w = mix(cur.w[j0], cur.w[j0 + 1], t);
    sec.h = mix(cur.h[j0], cur.h[j0 + 1], t);
    const phi = mix(cur.phi[j0], cur.phi[j0 + 1], t);
    sec.sp = Math.sin(phi);
    sec.cp = Math.cos(phi);
    return sec;
  }
  function onBody(jf, a, push, out) {
    const s = secAt(jf);
    const c = Math.cos(a);
    const sn = Math.sin(a);
    const w = Math.max(s.w, 1e-4);
    const h = Math.max(s.h, 1e-4);
    const nx = c / w;
    const nd = sn / h;
    const nl = Math.hypot(nx, nd) || 1;
    const d = sn * h + (nd / nl) * push;
    return out.set(c * w + (nx / nl) * push, s.y - d * s.sp, s.z + d * s.cp);
  }
  const COS_U = Float32Array.from({ length: NU + 1 }, (_, i) => Math.cos((i / NU) * Math.PI * 2));
  const SIN_U = Float32Array.from({ length: NU + 1 }, (_, i) => Math.sin((i / NU) * Math.PI * 2));
  const bodyGeo = surface(NU, NV, (u, v, out) => out.set(0, 0, 0));
  bodyGeo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array((NU + 1) * (NV + 1) * 3), 3));
  // 外轮廓线（参考 KeyCat）：沿法线外扩一圈的深蓝壳，背面朝外、不写深度、最先画，只在外侧剪影露出来，头身交界处不会多出线。
  const BODY_SIL = 0.022;
  const bodySilGeo = new THREE.BufferGeometry();
  bodySilGeo.setIndex(bodyGeo.index);
  bodySilGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((NU + 1) * (NV + 1) * 3), 3));
  function shapeBody() {
    const pos = bodyGeo.attributes.position.array;
    let n = 0;
    for (let j = 0; j <= NV; j++) {
      const sp = Math.sin(cur.phi[j]);
      const cp = Math.cos(cur.phi[j]);
      const w = cur.w[j];
      const h = cur.h[j];
      const hb = cur.hb[j];
      for (let i = 0; i <= NU; i++) {
        const r = 1 + hb * HAUNCH_U[i];
        pos[n++] = COS_U[i] * w * r;
        pos[n++] = cur.y[j] - SIN_U[i] * h * sp * r;
        pos[n++] = cur.z[j] + SIN_U[i] * h * cp * r;
      }
    }
    bodyGeo.attributes.position.needsUpdate = true;
    bodyGeo.computeVertexNormals();
    const nrm = bodyGeo.attributes.normal;
    // 接缝：u=0 和 u=1 两列重合，法线取平均，不留一道暗线
    for (let j = 0; j <= NV; j++) {
      const a = j * (NU + 1);
      const b = a + NU;
      const x = nrm.getX(a) + nrm.getX(b);
      const y = nrm.getY(a) + nrm.getY(b);
      const z = nrm.getZ(a) + nrm.getZ(b);
      const len = Math.hypot(x, y, z) || 1;
      nrm.setXYZ(a, x / len, y / len, z / len);
      nrm.setXYZ(b, x / len, y / len, z / len);
    }
    // 收成一个点的两头（屁股、脖子）：法线直接取脊柱往外的方向
    for (const [j, jn] of [[0, 1], [NV, NV - 1]]) {
      if (cur.w[j] > 1e-4) continue;
      const dy = cur.y[j] - cur.y[jn];
      const dz = cur.z[j] - cur.z[jn];
      const len = Math.hypot(dy, dz) || 1;
      for (let i = 0; i <= NU; i++) nrm.setXYZ(j * (NU + 1) + i, 0, dy / len, dz / len);
    }
    nrm.needsUpdate = true;
    const sil = bodySilGeo.attributes.position.array;
    const na = nrm.array;
    for (let i = 0; i < sil.length; i++) sil[i] = pos[i] + na[i] * BODY_SIL;
    bodySilGeo.attributes.position.needsUpdate = true;
  }
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.frustumCulled = false;
  torso.add(bodyMesh);
  const silMat = new THREE.MeshBasicMaterial({ color: DIMO.NAVY, side: THREE.BackSide, depthWrite: false });
  {
    const sil = new THREE.Mesh(bodySilGeo, silMat);
    sil.frustumCulled = false;
    sil.renderOrder = -2;
    torso.add(sil);
  }
  // 胸前统一立体绒毛领（精确对照官方近景正/3/4/侧三视图）：
  // 一体成形无接缝：紧贴下巴带柔和暖影 -> 上翘圆钝饱满双翼领 -> 贴肩优雅 S 形内收曲线 -> 纤秀饱满的胸口大 V。
  // 边缘自带卷边厚度收进蓝躯干内部，仅在外探双翼边缘带一圈柔和深蓝轮廓线，胸前大 V 下缘保持干净纯色过渡。
  const Y_TOP = BODY_H + 0.04;
  const CU = 72;
  const CV = 24;
  const V_FACE = 0.8;
  const collarGeo = surface(CU, CV, (u, v, out) => out.set(0, 0, 0));
  collarGeo.setAttribute("rest", new THREE.BufferAttribute(new Float32Array((CU + 1) * (CV + 1) * 3), 3));
  const collarSilGeo = surface(CU, CV, (u, v, out) => out.set(0, 0, 0));
  const collarTmp = V(0, 0, 0);
  const collarMat = zoneMat("COLLAR", DIMO.WHITE, THREE.DoubleSide, { USE_REST: "", COLLAR_LIFT: "" });
  collarMat.uniforms.uCollarLift = { value: 0.2 };
  // 外翼领描边仅在既不在头上（1）也不在白毛领本体（2）上的像素（模板 == 0）绘制
  const wingSilMat = new THREE.ShaderMaterial({
    vertexShader: ZONE_VERT,
    fragmentShader: `uniform vec3 cBase; void main() { gl_FragColor = vec4(cBase, 1.0);
  #include <colorspace_fragment>
}`,
    defines: { COLLAR_LIFT: "" },
    side: THREE.BackSide,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: 0,
    stencilFuncMask: 3,
    stencilFunc: THREE.EqualStencilFunc,
    stencilFail: THREE.KeepStencilOp,
    stencilZFail: THREE.KeepStencilOp,
    stencilZPass: THREE.KeepStencilOp,
    uniforms: { cBase: { value: new THREE.Color(0x3a4f73) }, uCollarLift: { value: 0.18 } },
  });
  const collar = new THREE.Mesh(collarGeo, collarMat);
  collar.frustumCulled = false;
  collar.renderOrder = 2;
  // 头盖住的地方（模板=1）不画毛领；毛领画到的像素写 2，给下巴柔影和翼尖外轮廓裁剪用。
  collarMat.stencilWrite = true;
  collarMat.stencilRef = 2;
  collarMat.stencilFuncMask = 1;
  collarMat.stencilFunc = THREE.EqualStencilFunc;
  collarMat.stencilFail = THREE.KeepStencilOp;
  collarMat.stencilZPass = THREE.ReplaceStencilOp;
  const collarSil = new THREE.Mesh(collarSilGeo, wingSilMat);
  collarSil.frustumCulled = false;
  collarSil.renderOrder = 4;
  torso.add(collar, collarSil);

  const collarTopSit = profile([[0, Y_TOP], [0.24, 1.24], [0.46, 1.07], [0.68, 1.08], [0.86, 1.07], [1, 1.01]]);
  const collarTopStand = profile([[0, Y_TOP], [0.24, 1.32], [0.46, 1.16], [0.68, 1.18], [0.86, 1.17], [1, 1.12]]);
  const collarBotSit = profile([[0, 0.25], [0.13, 0.44], [0.3, 0.67], [0.5, 0.78], [0.7, 0.85], [0.86, 0.93], [1, 1.01]]);
  const collarBotStand = profile([[0, 0.22], [0.12, 0.44], [0.28, 0.69], [0.48, 0.82], [0.68, 0.9], [0.86, 0.99], [1, 1.12]]);

  function shapeCollar(k) {
    const span = mix(1, DIMO_STAND.COLLAR * 1.15, k);
    const pos = collarGeo.attributes.position;
    const restAttr = collarGeo.attributes.rest;
    let n = 0;
    for (let jv = 0; jv <= CV; jv++) {
      const v = jv / CV;
      const onBevel = v > V_FACE;
      const vfRaw = onBevel ? 1 : v / V_FACE;
      const vb = onBevel ? (v - V_FACE) / (1 - V_FACE) : 0;
      const vf = vfRaw - 0.03 * vb;
      for (let iu = 0; iu <= CU; iu++) {
        const u = iu / CU;
        const s = u * 2 - 1;
        const a = Math.abs(s);
        const spanA = mix(0.92, 1.12, k);
        const th = Math.PI / 2 + s * spanA;

        const yTopRaw = mix(collarTopSit(a), collarTopStand(a), k);
        const yBotRaw = mix(collarBotSit(a), collarBotStand(a), k);
        let yTop = yTopRaw;
        let yBot = Math.min(yTopRaw, yBotRaw);
        // 翼尖（a > 0.76）从容顺滑收成饱满圆润三角叶尖，并保留微小厚度防止法线退化出现暗点
        if (a > 0.76) {
          const tCap = (a - 0.76) / 0.24;
          const cap = Math.sqrt(Math.max(0.025, 1 - tCap * tCap));
          const ym = 0.5 * (yTop + yBot);
          const hh = 0.5 * (yTop - yBot) * cap;
          yTop = ym + hh;
          yBot = ym - hh;
        }
        const y = mix(yTop, yBot, clamp(vf, 0, 1));
        const jf = NV * (1 - (1 - clamp(y, 0, BODY_H) / BODY_H) * span);

        // 下 V 边缘平滑贴合蓝毛无暗缝，外探翼领保持饱满立体卷边厚度并在最末端微收贴肩
        const overhang = smooth(0.44, 0.76, a);
        const chestSwell = 0.024 + 0.028 * Math.sin(Math.PI * clamp(vf, 0, 1)) * (1 - 0.18 * a);
        const tuftSide = 0.016 * Math.exp(-(((a - 0.3) / 0.14) ** 2 + ((vf - 0.48) / 0.18) ** 2));
        const tuftMid = 0.012 * Math.exp(-((a / 0.12) ** 2 + ((vf - 0.82) / 0.14) ** 2));
        const tipTaper = 1 - 0.55 * smooth(0.86, 1.0, a);
        const frontPuff = (chestSwell + tuftSide + tuftMid + 0.014 * overhang * Math.sin(Math.PI * clamp(vf, 0, 1))) * tipTaper;
        const flushPuff = mix(frontPuff, -0.008, smooth(0.68, 1.0, v));
        const wingPuff = onBevel ? mix(frontPuff, -0.032, Math.sin(vb * (Math.PI / 2)) ** 0.85) : frontPuff;
        const puff = mix(flushPuff, wingPuff, overhang);

        onBody(jf, th, puff, collarTmp);

        // 外翼领在脸颊下方外探成短肥饱满的左右白毛角并轻柔贴肩后掠，正面可见又不外翻成尖角
        // 注：onBody 中 th = π/2 + s*spanA 时 cos(th) = -sin(s*spanA)，故向外侧扩展方向为 (s >= 0 ? -1 : 1)
        const outDir = s >= 0 ? -1 : 1;
        const wingEnv = smooth(0.38, 0.94, a);
        const tipLift = smooth(0.46, 0.95, a);
        const wingOut = wingEnv * mix(0.25, 0.23, k);
        const wingUp = tipLift * mix(0.065, 0.06, k) * (1 - 0.16 * vb);
        const wingBack = smooth(0.44, 0.95, a) * mix(0.09, 0.17, k) + smooth(0.88, 1.0, a) * 0.02;

        collarTmp.x += outDir * wingOut * (1 - 0.16 * vb);
        collarTmp.y += wingUp;
        collarTmp.z -= wingBack;

        pos.setXYZ(n, collarTmp.x, collarTmp.y, collarTmp.z);
        const sideFade = smooth(0.28, 0.64, a);
        const neckShade = mix(0.24 + 0.74 * clamp(vf, 0, 1), 0.99, sideFade);
        const tuftShade =
          0.45 * Math.exp(-(((a - 0.28) / 0.12) ** 2 + ((vf - 0.46) / 0.14) ** 2)) +
          0.35 * Math.exp(-((a / 0.09) ** 2 + ((vf - 0.82) / 0.1) ** 2));
        restAttr.setXYZ(n, a, neckShade, tuftShade);
        n++;
      }
    }
    pos.needsUpdate = true;
    restAttr.needsUpdate = true;
    collarGeo.computeVertexNormals();

    // surface(CU, CV) 在当前 (u→-X, v→-Y) 参数化下顶点的计算法线朝内（-Z），因此外扩轮廓壳需乘以负系数；
    // 仅在探出蓝肩之外的双翼外沿（a > 0.54）做微外扩，下 V 区域（off=0）与本体重合被 stencil=2 完全遮蔽不留黑线。
    const nrm = collarGeo.attributes.normal;
    const silPos = collarSilGeo.attributes.position;
    let m = 0;
    for (let jv = 0; jv <= CV; jv++) {
      const v = jv / CV;
      const vFade = 1 - smooth(0.8, 0.94, v);
      for (let iu = 0; iu <= CU; iu++) {
        const u = iu / CU;
        const a = Math.abs(u * 2 - 1);
        const w = smooth(0.54, 0.76, a) * vFade;
        const off = w > 0.005 ? -0.015 * w : 0;
        silPos.setXYZ(
          m,
          pos.getX(m) + nrm.getX(m) * off,
          pos.getY(m) + nrm.getY(m) * off,
          pos.getZ(m) + nrm.getZ(m) * off,
        );
        m++;
      }
    }
    silPos.needsUpdate = true;
  }
  let loftK = -1;
  let lk = NaN, lwl = NaN, lws = NaN, lbob = NaN;
  function poseBody(k, wl = 0, ws = 0, bob = 0) {
    const qk = Math.round(k * 1e4);
    const qwl = Math.round(wl * 1e4);
    const qws = Math.round(ws * 1e4);
    const qbob = Math.round(bob * 1e4);
    if (qk === lk && qwl === lwl && qws === lws && qbob === lbob) return;
    lk = qk; lwl = qwl; lws = qws; lbob = qbob;
    loftK = k;
    blendFamily(wl, ws);
    blendLoft(k, bob, wl);
    shapeBody();
    shapeCollar(k);
  }
  poseBody(0);

  const ball = (r, mat, sx, sy, sz) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 36, 24), mat);
    m.scale.set(sx, sy, sz);
    return m;
  };
  const sock = (parent, outline = lineMat) => {
    const rim = ball(1, outline, 0.216 * FOOT, 0.118 * FOOT, 0.325 * FOOT);
    rim.position.set(0, -0.012 * FOOT, 0.022 * FOOT);
    const foot = ball(1, sockMat, 0.2 * FOOT, 0.11 * FOOT, 0.31 * FOOT);
    parent.add(rim, foot);
    for (const k of [-1, 1]) {
      const toe = ball(1, flat(DIMO.NAVY), 0.011 * FOOT, 0.009 * FOOT, 0.055 * FOOT);
      toe.position.set(k * 0.07 * FOOT, 0.079 * FOOT, 0.2 * FOOT);
      toe.rotation.x = 0.55;
      parent.add(toe);
    }
    return rim;
  };
  // 后腿：从屁股里长出来的粗短管子，末端是和前爪一样的白袜子脚。坐着时整条腿埋在身子里，只露出脚；站起来时伸直撑地。
  const hindLegs = [-1, 1].map((s) => {
    const foot = new THREE.Group();
    const footRim = sock(foot);
    const rim = makeDimoTube(silMat);
    rim.renderOrder = -2;
    const core = makeDimoTube(furMat);
    cat.add(rim, core, foot);
    return { s, foot, footRim, rim, core };
  });

  // 头：抵消上半身的剪切，保持圆润。
  const headFix = new THREE.Group();
  headFix.matrixAutoUpdate = false;
  upper.add(headFix);
  const head = new THREE.Group();
  head.position.set(0, HEAD_Y, HEAD_Z);
  headFix.add(head);
  // 迪莫的头不是猫头：一顶蓝色兜帽里嵌着一张略微隆起的白面罩，下半张脸有个小嘴筒。
  // 面罩和嘴筒是真的几何起伏（不是平涂），颜色分区用同一个函数算，所以边缘和起伏严丝合缝。
  let headBall;
  {
    const [a, b, c0] = HEAD_R;
    const g = new THREE.SphereGeometry(1, HEAD_SEG[0], HEAD_SEG[1]);
    const pos = g.attributes.position;
    g.setAttribute("rest", pos.clone());
    for (let i = 0; i < pos.count; i++) {
      const ux = pos.getX(i);
      const uy = pos.getY(i);
      const uz = pos.getZ(i);
      const c = uz < 0 ? DIMO_GEO.HEAD_RB : c0;
      const nx = ux / a;
      const ny = uy / b;
      const nz = uz / c;
      const len = Math.hypot(nx, ny, nz) || 1;
      const d = dimoDisp(ux, uy, uz);
      pos.setXYZ(i, ux * a + (nx / len) * d, uy * b + (ny / len) * d, uz * c + (nz / len) * d);
    }
    g.computeVertexNormals();
    headBall = new THREE.Mesh(g, zoneMat("DHEAD", DIMO.BLUE, THREE.FrontSide, { USE_REST: "" }));
    head.add(headBall);
    // 模板缓冲：头写 1，毛领只画在模板不为 1 的地方（毛领自己写 2）。
    // 低头、伸爪时下巴会压进毛领里，没有这一步白毛领会从下巴和右脸颊前面冒出来、和白脸连成一片。
    const hm = headBall.material;
    hm.stencilWrite = true;
    hm.stencilRef = 1;
    hm.stencilFunc = THREE.AlwaysStencilFunc;
    hm.stencilZPass = THREE.ReplaceStencilOp;
    headBall.renderOrder = -4;
    const sil = new THREE.Mesh(g, silMat);
    sil.scale.set(1.019, 1.019, 1.016);
    sil.renderOrder = -2;
    // 下巴柔影：对照官方正/侧面，白脸顺进白毛领是柔和暖灰阴影，不再用生硬粗深蓝线割断下巴
    const chinLine = new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({
        color: 0xaab2c2, side: THREE.BackSide, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false,
        stencilWrite: true, stencilRef: 2, stencilFunc: THREE.EqualStencilFunc,
        stencilZPass: THREE.KeepStencilOp, stencilFail: THREE.KeepStencilOp,
      }),
    );
    chinLine.scale.set(1.016, 1.016, 1.014);
    chinLine.renderOrder = 5;
    head.add(chinLine);
    head.add(sil);
  }

  const EAR_TILT = 0;
  // 头顶毛与耳根的外描边：只画在头本体之外（模板 != 1），彻底消除俯视/趴睡时额头上浮出的波浪黑线与耳根接缝线。
  const headClipSilMat = new THREE.MeshBasicMaterial({
    color: DIMO.NAVY,
    side: THREE.BackSide,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.KeepStencilOp,
    stencilZFail: THREE.KeepStencilOp,
    stencilZPass: THREE.KeepStencilOp,
  });
  const tuftMat = zoneMat("PLAIN", DIMO.BLUE, THREE.DoubleSide, { NO_FRES: "" });
  let ears;
  {
    // 对照官方正/左/背/右四视图重做耳朵：
    // 不是竖在头顶的两根细触角，而是从头顶侧沿一直连到脸颊中部的宽大后掠兜帽翼耳！
    // 上沿近乎水平微微外扬（略低于头顶毛尖），下沿从脸颊眼高处顺滑斜收至外端圆钝黄耳尖；侧面宽厚后掠。
    // 对照官方正面/3/4/侧面/背面六视图：短而宽厚、耳尖饱满圆钝的兜帽大耳！
    // 严格控制三维欧氏长度（x_tip 1.07、z_tip -0.62），3/4 转头时绝不拉长成尖长蝙蝠耳或细刀片。
    const EAR_PIVOT = [0.44, 0.32, -0.2];
    const earGeo = (() => {
      const NR = 28;
      const NS = 32;
      const pos = [];
      const idx = [];
      const cxP = profile([[0, 0.24], [0.25, 0.52], [0.55, 0.78], [0.8, 0.96], [0.91, 1.04], [1, 1.07]]);
      const cyP = profile([[0, 0.24], [0.25, 0.32], [0.55, 0.44], [0.8, 0.54], [0.91, 0.59], [1, 0.61]]);
      const czP = profile([[0, -0.16], [0.25, -0.26], [0.55, -0.4], [0.8, -0.53], [0.91, -0.59], [1, -0.62]]);
      // 宽厚饱满、耳尖方圆钝厚（ry 在 80% 处仍保持 0.24，末端 18% 圆枕收口）
      const ryP = profile([[0, 0.44], [0.25, 0.4], [0.55, 0.34], [0.8, 0.24], [0.88, 0.19], [1, 0.0]]);
      const rzP = profile([[0, 0.38], [0.25, 0.35], [0.55, 0.29], [0.8, 0.2], [0.88, 0.16], [1, 0.0]]);
      for (let j = 0; j <= NR; j++) {
        const u = j / NR;
        // 末端最后 18% 做成饱满圆枕状黄耳帽，正/侧/3/4 都不尖削
        const t = u < 0.82 ? u : 0.82 + 0.18 * Math.sin(((u - 0.82) / 0.18) * (Math.PI / 2));
        const cap = u < 0.82 ? 1 : Math.cos(((u - 0.82) / 0.18) * (Math.PI / 2));
        const cx = cxP(t);
        const cy = cyP(t);
        const cz = czP(t);
        const ry = ryP(Math.min(t, 0.86)) * cap;
        const rz = rzP(Math.min(t, 0.86)) * cap;
        for (let k = 0; k < NS; k++) {
          const a = (k / NS) * Math.PI * 2;
          const sa = Math.sin(a);
          const ca = Math.cos(a);
          const sy = Math.sign(sa) * Math.abs(sa) ** 0.84;
          const sz = Math.sign(ca) * Math.abs(ca) ** 0.86;
          const zShift = -0.03 * sy * (1 - t);
          pos.push(cx - EAR_PIVOT[0], cy + sy * ry - EAR_PIVOT[1], cz + sz * rz + zShift - EAR_PIVOT[2]);
        }
      }
      const apexX = cxP(1) - EAR_PIVOT[0];
      const apexY = cyP(1) - EAR_PIVOT[1];
      const apexZ = czP(1) - EAR_PIVOT[2];
      pos.push(apexX, apexY, apexZ);
      for (let j = 0; j < NR; j++) {
        for (let k = 0; k < NS; k++) {
          const a = j * NS + k;
          const b = j * NS + ((k + 1) % NS);
          idx.push(a, a + NS, b, b, a + NS, b + NS);
        }
      }
      const apex = (NR + 1) * NS;
      for (let k = 0; k < NS; k++) idx.push(NR * NS + k, apex, NR * NS + ((k + 1) % NS));
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    })();
    // 耳朵的外描边壳：沿外法线均匀外扩（耳尖与耳下沿描边粗细一致）
    const earSilGeo = (() => {
      const g = earGeo.clone();
      const pos = g.attributes.position;
      const nrm = g.attributes.normal;
      for (let i = 0; i < pos.count; i++) {
        pos.setXYZ(i, pos.getX(i) + nrm.getX(i) * 0.019, pos.getY(i) + nrm.getY(i) * 0.019, pos.getZ(i) + nrm.getZ(i) * 0.019);
      }
      pos.needsUpdate = true;
      return g;
    })();
    ears = [-1, 1].map((s) => {
      const g = new THREE.Group();
      g.position.set(s * EAR_PIVOT[0], EAR_PIVOT[1], EAR_PIVOT[2]);
      // EAR_TIP 位于耳局部坐标的耳尖顶点 (1.07-0.44, 0.61-0.32, -0.62+0.20) = (0.63, 0.29, -0.42)
      const earMat = zoneMat("EAR", DIMO.BLUE, THREE.FrontSide, {
        EAR_TIP: "vec3(0.63, 0.29, -0.42)",
        EAR_R: "0.24",
      });
      const ear = new THREE.Mesh(earGeo, earMat);
      ear.scale.set(s, 1, 1);
      const sil = new THREE.Mesh(earSilGeo, headClipSilMat);
      sil.scale.set(s, 1, 1);
      sil.renderOrder = -2;
      g.add(sil, ear);
      head.add(g);
      return g;
    });
    // 兜帽顶上三簇向后顺梳的利落绒毛（对照官方左/右侧面图与正面图：正/侧/俯视均清晰立起的三峰发簇）
    const makeCrestGeo = (len, hPeak, zStart, zEnd, w0, t0) => {
      const NR = 22;
      const NS = 20;
      const pos = [];
      const idx = [];
      const p0 = V(0, 0.54, zStart);
      const p1 = V(0, hPeak + 0.07, (zStart + zEnd) * 0.5 + 0.08);
      const p2 = V(0, hPeak + 0.02, zEnd);
      const curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
      const pt = V(0, 0, 0);
      const tg = V(0, 0, 0);
      const nm = V(0, 0, 0);
      for (let j = 0; j <= NR; j++) {
        const u = j / NR;
        curve.getPoint(u, pt);
        curve.getTangent(u, tg).normalize();
        nm.set(0, -tg.z, tg.y).normalize();
        const taper = Math.pow(Math.max(0, 1 - u * u * 0.98), 0.84);
        const cap = u > 0.9 ? Math.cos(((u - 0.9) / 0.1) * (Math.PI / 2)) : 1;
        const rx = w0 * taper * cap;
        const rn = t0 * taper * cap;
        for (let k = 0; k < NS; k++) {
          const a = (k / NS) * Math.PI * 2;
          const ca = Math.cos(a);
          const sa = Math.sin(a);
          pos.push(ca * rx, pt.y + sa * rn * nm.y, pt.z + sa * rn * nm.z);
        }
      }
      pos.push(p2.x, p2.y, p2.z);
      for (let j = 0; j < NR; j++) {
        for (let k = 0; k < NS; k++) {
          const a = j * NS + k;
          const b = j * NS + ((k + 1) % NS);
          idx.push(a, a + NS, b, b, a + NS, b + NS);
        }
      }
      const apex = (NR + 1) * NS;
      for (let k = 0; k < NS; k++) idx.push(NR * NS + k, apex, NR * NS + ((k + 1) % NS));
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    };
    const crestSpecs = [
      // [x, yOff, zOff, rz, hPeak, zStart, zEnd, w0, t0]
      [0, 0, 0, 0, 0.83, 0.28, -0.28, 0.22, 0.115],
      [-0.21, -0.03, -0.02, 0.22, 0.77, 0.18, -0.25, 0.165, 0.1],
      [0.21, -0.03, -0.02, -0.22, 0.77, 0.18, -0.25, 0.165, 0.1],
    ];
    for (const [x, yo, zo, rz, hp, zs, ze, w0, t0] of crestSpecs) {
      const g = new THREE.Group();
      g.position.set(x, yo, zo);
      g.rotation.z = rz;
      const geo = makeCrestGeo(1, hp, zs, ze, w0, t0);
      const silGeo = geo.clone();
      const sp = silGeo.attributes.position;
      const sn = silGeo.attributes.normal;
      for (let i = 0; i < sp.count; i++) {
        sp.setXYZ(i, sp.getX(i) + sn.getX(i) * 0.019, sp.getY(i) + sn.getY(i) * 0.019, sp.getZ(i) + sn.getZ(i) * 0.019);
      }
      sp.needsUpdate = true;
      const tuft = new THREE.Mesh(geo, tuftMat);
      const sil = new THREE.Mesh(silGeo, headClipSilMat);
      sil.renderOrder = -2;
      g.add(sil, tuft);
      head.add(g);
    }
  }
  // 贴在头部表面上的小椭圆，眼睛和眼皮都用它。puv 是贴片自己的 -1..1 坐标，迪莫的眼睛和嘴靠它在着色器里画形状。
  const PATCH_RINGS = 6;
  const PATCH_SIDES = 32;
  function makePatch(mat, order) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((1 + PATCH_RINGS * PATCH_SIDES) * 3), 3));
    const uv = new Float32Array((1 + PATCH_RINGS * PATCH_SIDES) * 2);
    for (let r = 1; r <= PATCH_RINGS; r++) {
      for (let k = 0; k < PATCH_SIDES; k++) {
        const a = (k / PATCH_SIDES) * Math.PI * 2;
        const n = 1 + (r - 1) * PATCH_SIDES + k;
        uv[n * 2] = (Math.cos(a) * r) / PATCH_RINGS;
        uv[n * 2 + 1] = (Math.sin(a) * r) / PATCH_RINGS;
      }
    }
    geo.setAttribute("puv", new THREE.BufferAttribute(uv, 2));
    const index = [];
    for (let k = 0; k < PATCH_SIDES; k++) index.push(0, 1 + k, 1 + ((k + 1) % PATCH_SIDES));
    for (let r = 0; r < PATCH_RINGS - 1; r++) {
      for (let k = 0; k < PATCH_SIDES; k++) {
        const a = 1 + r * PATCH_SIDES + k;
        const b = 1 + r * PATCH_SIDES + ((k + 1) % PATCH_SIDES);
        index.push(a, a + PATCH_SIDES, b, b, a + PATCH_SIDES, b + PATCH_SIDES);
      }
    }
    geo.setIndex(index);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.material.side = THREE.DoubleSide;
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    head.add(mesh);
    return mesh;
  }
  function onHead(pos, n, x, y, lift) {
    const [a, b, c] = HEAD_R;
    const z = c * Math.sqrt(Math.max(0.0004, 1 - (x / a) ** 2 - (y / b) ** 2));
    const nx = x / (a * a);
    const ny = y / (b * b);
    const nz = z / (c * c);
    const len = Math.hypot(nx, ny, nz);
    // 迪莫的面罩和嘴筒是隆起的，贴片要跟着同一个起伏函数抬起来。
    const l = lift + dimoDisp(x / a, y / b, z / c);
    pos.setXYZ(n, x + (nx / len) * l, y + (ny / len) * l, z + (nz / len) * l);
  }
  function fillPatch(mesh, cx, cy, rx, ry, turn, lift) {
    const pos = mesh.geometry.attributes.position;
    const co = Math.cos(turn);
    const si = Math.sin(turn);
    onHead(pos, 0, cx, cy, lift);
    for (let r = 1; r <= PATCH_RINGS; r++) {
      for (let k = 0; k < PATCH_SIDES; k++) {
        const a = (k / PATCH_SIDES) * Math.PI * 2;
        const u = (Math.cos(a) * rx * r) / PATCH_RINGS;
        const v = (Math.sin(a) * ry * r) / PATCH_RINGS;
        onHead(pos, 1 + (r - 1) * PATCH_SIDES + k, cx + u * co - v * si, cy + u * si + v * co, lift);
      }
    }
    pos.needsUpdate = true;
  }
  // 迪莫闭眼用的眼皮：和面罩同一个分区着色器，颜色、明暗和脸一致，只是往前偏移盖住眼睛。
  const lidZone = () => {
    const m = zoneMat("DHEAD", DIMO.BLUE, THREE.DoubleSide, { HR: `vec3(${HEAD_R.join(",")})` });
    m.polygonOffset = true;
    m.polygonOffsetFactor = -9;
    m.polygonOffsetUnits = -9;
    return m;
  };
  const shapeMat = (frag, uniforms = {}) =>
    new THREE.ShaderMaterial({
      vertexShader: PATCH_VERT,
      fragmentShader: frag,
      uniforms,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      extensions: { derivatives: true },
    });
  const shutMat = decal(DIMO.NAVY, 1);
  const eyes = [-1, 1].map((s) => {
    const open = shapeMat(IRIS_FRAG, { uSide: { value: s }, uLid: { value: 0 }, uAngry: { value: 0 } });
    return {
      s,
      open,
      iris: makePatch(open, 3),
      pupil: makePatch(shapeMat(DOT_FRAG, { uColor: { value: new THREE.Color(0x070506) }, uSide: { value: s } }), 4),
      glint: makePatch(shapeMat(DOT_FRAG, { uColor: { value: new THREE.Color(0xffffff) }, uSide: { value: 0 } }), 5),
      glint2: makePatch(shapeMat(DOT_FRAG, { uColor: { value: new THREE.Color(0xffffff) }, uSide: { value: 0 } }), 5),
      lid: makePatch(lidZone(), 6),
      arc: shapeMat(ARC_FRAG, { uHappy: { value: 0 }, uSqueeze: { value: 0 }, uSide: { value: s } }),
    };
  });
  // 迪莫的鼻头和嘴：嘴是一整块贴片，在着色器里画出 ω/⌒ 形上唇、暗红口腔、粉舌。
  const mouthParts = {
    nose: makePatch(shapeMat(DOT_FRAG, { uColor: { value: new THREE.Color(DIMO.NOSE) }, uSide: { value: 0 } }), 3),
    mouth: makePatch(shapeMat(MOUTH_FRAG, { uOpen: { value: 0 }, uWide: { value: 1 }, uTongue: { value: 0 }, uTongueX: { value: 0 }, uFrown: { value: 0 } }), 3),
  };
  const fp = (m, nx, ny, nrx, nry, lift) => fillPatch(m, nx * HEAD_R[0], ny * HEAD_R[1], nrx * HEAD_R[0], nry * HEAD_R[1], 0, lift);
  fp(mouthParts.nose, 0, -0.22, 0.025, 0.02, 0.01);
  fp(mouthParts.mouth, 0, -0.4, 0.145, 0.22 * 1.6, 0.01);

  // 尾巴：根部埋在屁股里，顺着优雅 S 形曲线自然衔接进招牌大星尾（末端切线与星角共线，无折角凸起）。
  const TAIL_UP = [V(0.26, 0.38, -0.68), V(0.76, 0.28, -0.76), V(1.06, 0.54, -0.7), V(1.16, 0.96, -0.6), V(1.26, 1.32, -0.52), V(1.48, 1.44, -0.46)];
  // 站着：从屁股上沿略带弧度向后舒展，星星饱满有辨识度（对照官方侧面图，正视时不从头顶冒尖）
  const TAIL_STAND = [V(0, 1.24, -1.25), V(0.02, 1.35, -1.48), V(0.04, 1.4, -1.75), V(0.06, 1.42, -2.0), V(0.08, 1.44, -2.2), V(0.1, 1.46, -2.35)];
  const TAIL_DOWN = [V(0.28, 0.38, -0.7), V(0.82, 0.16, -0.6), V(1.2, 0.12, -0.4), V(1.4, 0.12, -0.08), V(1.42, 0.12, 0.28), V(1.26, 0.12, 0.52)];
  const tailCurve = new THREE.CatmullRomCurve3(TAIL_UP.map((q) => q.clone()), false, "catmullrom", 0.5);
  // 渲染用的 7 点样条：第 7 点沿星角轴线深入星体中心，让尾管平滑切入星根并把末端圆帽完全埋在星体内部
  const tailRenderCurve = new THREE.CatmullRomCurve3(
    [...TAIL_UP.map((q) => q.clone()), TAIL_UP[TAIL_UP.length - 1].clone()],
    false,
    "catmullrom",
    0.5,
  );
  const tailMat = zoneMat("PLAIN", DIMO.BLUE, THREE.DoubleSide, { NO_FRES: "" });
  const tail = makeDimoTube(tailMat);
  const tailSil = makeDimoTube(silMat);
  tailSil.renderOrder = -2;
  const tailGroup = new THREE.Group();
  tailGroup.add(tailSil, tail);
  cat.add(tailGroup);
  // 尾管粗细：靠屁股稍粗，中后段顺滑微收，进入星体内部后收细，绝不在接口处鼓出凸起
  const tailRadius = (t) => {
    const base = 0.082 * (1 + 0.78 * (1 - smooth(0, 0.18, t)) ** 2);
    return base * mix(1, 0.86, smooth(0.45, 0.82, t)) * mix(1, 0.52, smooth(0.82, 1.0, t));
  };
  const tailSilRadius = (t) => tailRadius(t) + 0.022 * (1 - smooth(0.74, 0.9, t));
  // 迪莫的星形尾尖（照 assets/ref/dimo/dimo-tail-zoom.png）：缩小整体尺寸后有余量给到官方饱满大星尾
  const STAR_R = 0.56; // 尖到中心
  const STAR_IN = 0.245; // 凹处到中心（缩到 50% 时仍清晰分明）
  const STAR_BEVEL = 0.03;
  // 星星的朝向：坐着翘尾时黄角朝右略偏上（与 TAIL_UP 末端切线顺滑共线，参考 dimo-tail-zoom.png）；
  // 站着/趴下时顺着尾巴切线自然延伸。
  const STAR_TURN_UP = -1.14;
  const STAR_TURN_DOWN = -0.18;
  // 翘着时星面朝着镜头（坐着、站着、转身都一样能看清是颗星）；趴下时平躺在桌上
  const starFace = V(-0.18, 0.22, 0.96);
  const camLocal = V(0, 0, 0);
  // 站着时黄角顺着尾巴末端平滑往外指（与尾管自然衔接，不拐硬折角）
  const STAR_TURN_STAND = 0.08;
  const STAR_FACE_BIAS = V(-0.026, -0.062, 0.012);
  const starRef = V(0, 0, 0);
  const starTmp = V(0, 0, 0);
  const starP = V(0, 0, 0);
  const starX = V(0, 0, 0);
  const starY = V(0, 0, 0);
  const starZ = V(0, 0, 0);
  const starOutline = () => {
    // 8 个顶点（尖、凹交替），0 号尖（黄的那只）朝 +Y，4 号尖（-Y）是接尾巴的颈部，做得略宽圆顺滑（对照 dimo-tail-zoom.png）
    const pts = [];
    for (let i = 0; i < 8; i++) {
      const a = Math.PI / 2 + (i * Math.PI) / 4;
      const r = i === 4 ? STAR_R * 0.78 : i % 2 === 0 ? STAR_R : STAR_IN;
      pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
    }
    const shape = new THREE.Shape();
    const near = (i, j, d) => pts[i].clone().lerp(pts[j], d / pts[i].distanceTo(pts[j]));
    let prev = null;
    for (let i = 0; i <= 8; i++) {
      const k = i % 8;
      const d = k === 4 ? 0.095 : k % 2 === 0 ? 0.03 : 0.065;
      const a = near(k, (k + 7) % 8, d);
      const b = near(k, (k + 1) % 8, d);
      if (i === 0) shape.moveTo(b.x, b.y);
      else {
        const mid = prev.clone().lerp(a, 0.5).multiplyScalar(0.94);
        shape.quadraticCurveTo(mid.x, mid.y, a.x, a.y);
        shape.quadraticCurveTo(pts[k].x, pts[k].y, b.x, b.y);
      }
      prev = b;
    }
    return shape;
  };
  const starShape = starOutline();
  const STAR_EXTRUDE = { depth: 0.14, bevelEnabled: true, bevelThickness: 0.06, bevelSize: STAR_BEVEL, bevelSegments: 4, curveSegments: 8 };
  const starGeo = new THREE.ExtrudeGeometry(starShape, STAR_EXTRUDE);
  starGeo.translate(0, 0, -0.07);
  const star = new THREE.Mesh(starGeo, zoneMat("STAR", DIMO.BLUE, THREE.DoubleSide));
  star.matrixAutoUpdate = false;
  star.frustumCulled = false;
  {
    // 描边壳：把星形外轮廓沿法线往外推一圈再挤出，粗细均匀（直接放大的话尖上粗、凹处细）
    const outline = starShape.getSpacedPoints(160);
    outline.pop();
    const n = outline.length;
    const grown = outline.map((q, i) => {
      const a = outline[(i + n - 1) % n];
      const b = outline[(i + 1) % n];
      const tx = b.x - a.x;
      const ty = b.y - a.y;
      const len = Math.hypot(tx, ty) || 1;
      return new THREE.Vector2(q.x + (ty / len) * 0.02, q.y - (tx / len) * 0.02);
    });
    const silGeo = new THREE.ExtrudeGeometry(new THREE.Shape(grown), { ...STAR_EXTRUDE, depth: 0.16, curveSegments: 1 });
    silGeo.translate(0, 0, -0.08);
    const starSil = new THREE.Mesh(silGeo, silMat);
    starSil.renderOrder = -2;
    star.add(starSil);
  }
  tailGroup.add(star);
  let tailKey = "";
  const tailFam = V(0, 0, 0);
  const chaseP = V(0, 0, 0);
  const tailAlign = V(0, 0, 0);
  // down：坐着睡时尾巴趴下；stand：站姿一族的程度；wl/ws：其中趴着、伸懒腰的权重；
  // wk：翘尾巴（走路）的程度；wc：追尾巴时尾巴绕到身侧的程度，side 绕到哪一侧（1 是 x 为正那侧）
  function poseTail(down, wag, stand = 0, wl = 0, ws = 0, wk = 0, wc = 0, side = 1) {
    // 星面朝向镜头：镜头换到迪莫自己的坐标里（转身时也对得上）
    cat.updateMatrixWorld();
    cat.worldToLocal(camLocal.copy(camera.position));
    // 偏置让坐着正对镜头时和原来调好的朝向 (-0.18,0.22,0.96) 一致（略朝左、少仰一点）
    starFace.copy(camLocal).sub(tailCurve.points[tailCurve.points.length - 1]).normalize().add(STAR_FACE_BIAS).normalize();
    const key = [down, wag, stand, wl, ws, wk, wc, side, starFace.x, starFace.y, starFace.z].map((v) => Math.round(v * 400)).join(",");
    if (key === tailKey) return;
    tailKey = key;
    // 坐着睡的"趴下"只在坐姿里起作用；站姿一族里趴着时尾巴也落到地上
    const e = down * down * (3 - 2 * down) * (1 - stand);
    const flat = Math.max(e, wl * stand);
    const n = tailCurve.points.length;
    tailCurve.points.forEach((q, i) => {
      tailFam.lerpVectors(TAIL_STAND[i], TAIL_WALK[i], wk);
      if (wc > 0) {
        chaseP.copy(TAIL_CHASE[i]);
        chaseP.x *= side;
        tailFam.lerp(chaseP, wc);
      }
      tailFam.multiplyScalar(1 - wl - ws).addScaledVector(DIMO_LIE.TAIL[i], wl).addScaledVector(DIMO_STRETCH.TAIL[i], ws);
      q.lerpVectors(TAIL_UP[i], TAIL_DOWN[i], e).lerp(tailFam, stand);
      const tip = Math.max(0, (i - (n - 3)) / 2);
      q.x += wag * 0.2 * tip * tip;
      q.y += Math.abs(wag) * 0.05 * tip;
    });
    tailCurve.getPoint(1, starP);
    tailCurve.getTangent(1, starTmp);
    // 翘着时星面朝向镜头（相机在前上方），趴下时平躺在桌上
    starZ.copy(starFace).lerp(AXIS_Y, flat).normalize();
    // 参考方向：翘着用画面的"上"，站/趴用尾巴切线方向；投到星面上，再绕法线转到黄角该指的方向
    starRef.copy(AXIS_Y).lerp(starTmp, Math.max(flat, stand));
    starRef.addScaledVector(starZ, -starRef.dot(starZ)).normalize();
    const turn = mix(mix(STAR_TURN_UP, STAR_TURN_STAND, stand), STAR_TURN_DOWN, flat);
    starX.crossVectors(starZ, starRef);
    starY.copy(starRef).multiplyScalar(Math.cos(turn)).addScaledVector(starX, Math.sin(turn)).normalize();
    starX.crossVectors(starY, starZ);
    star.matrix.makeBasis(starX, starY, starZ);
    // 接尾巴的宽圆星根（-Y）自然包裹尾管；同时把尾管末端顺着 +starY 切线导入星体内部，彻底消除接口凸起与折角
    const off = STAR_R * 0.78 + STAR_BEVEL - 0.12;
    star.matrix.setPosition(starP.x + starY.x * off, starP.y + starY.y * off, starP.z + starY.z * off);
    star.matrixWorldNeedsUpdate = true;
    const rpts = tailRenderCurve.points;
    for (let i = 0; i < n; i++) rpts[i].copy(tailCurve.points[i]);
    // 倒数第二点轻度顺向 +starY 的反方向拉齐，让进入星根前的最后一段弧线与星角自然切齐
    const segLen = rpts[n - 1].distanceTo(rpts[n - 2]);
    tailAlign.copy(starP).addScaledVector(starY, -segLen);
    rpts[n - 2].lerp(tailAlign, 0.38);
    // 尾管终点深入星体中心内部，圆帽完全隐藏在星体里
    rpts[n].copy(starP).addScaledVector(starY, 0.24);
    shapeTube(tail, tailRenderCurve, tailRadius);
    shapeTube(tailSil, tailRenderCurve, tailSilRadius);
  }
  poseTail(0, 0);

  // 站着时脚小一点、圆一点（坐着踩键盘的脚是扁长的袜子）
  const FOOT_STAND = [0.9, 1.15, 0.78];
  function footScale(foot, k) {
    foot.scale.set(mix(1, FOOT_STAND[0], k), mix(1, FOOT_STAND[1], k), mix(1, FOOT_STAND[2], k));
  }
  /* ---------- 前腿：从肩膀里长出来，到爪子为止 ---------- */
  // 站着撑地时腿粗一点（官方模型的四条腿是粗短的柱子）
  let legThick = 1;
  const legRadius = (t) => LEG_R * mix(1.25, 0.85, smooth(0, 0.8, t)) * legThick;
  let rimW = 0.03;
  const rimRadius = (t) => {
    const k = smooth(0.3, 0.6, t);
    return legRadius(t) * (1 - 0.04 * (1 - k)) + rimW * k;
  };
  const paws = {};
  for (const side of ["L", "R"]) {
    const lm = legMats();
    const rim = makeDimoTube(lm.rim);
    const core = makeDimoTube(lm.core);
    // 肩膀球复用腿根同套 ROOT_SINK 材质（tubeT 恒为 0），前倾伸手时与臂根同步压在胸前白毛后，绝不顶穿领口
    const rootGeo = new THREE.SphereGeometry(1, 20, 14);
    rootGeo.setAttribute("tubeT", new THREE.BufferAttribute(new Float32Array(rootGeo.attributes.position.count), 1));
    const root = new THREE.Mesh(rootGeo, lm.core);
    const foot = new THREE.Group();
    const footRim = sock(foot, pawRimMat);
    // 手腕：腿末端和爪子之间垫一个圆球，把两条描边接成一条顺滑的弧线，伸远时不会在交界处折一下。
    const wrist = ball(1, furMat, 1, 1, 1);
    const wristRim = ball(1, pawRimMat, 1, 1, 1);
    cat.add(rim, core, root, foot, wristRim, wrist);
    paws[side] = {
      side,
      rim,
      core,
      root,
      foot,
      footRim,
      wrist,
      wristRim,
      pos: REST[side].clone(),
      from: REST[side].clone(),
      to: REST[side].clone(),
      tapAt: -1e9,
      keys: new Set(),
      landed: true,
      lx: NaN, ly: NaN, lz: NaN, lsx: NaN, lsy: NaN, lsz: NaN, lst: NaN, llt: NaN,
    };
  }
  const limbCurve = new THREE.QuadraticBezierCurve3(V(0, 0, 0), V(0, 0, 0), V(0, 0, 0));
  const tip = V(0, 0, 0);
  const limbMid = V(0, 0, 0);
  function drawLimb(paw, shoulder, straight, coverEyes) {
    const s = paw.side === "L" ? -1 : 1;
    const qpx = Math.round(paw.pos.x * 1e3);
    const qpy = Math.round(paw.pos.y * 1e3);
    const qpz = Math.round(paw.pos.z * 1e3);
    const qsx = Math.round(shoulder.x * 1e3);
    const qsy = Math.round(shoulder.y * 1e3);
    const qsz = Math.round(shoulder.z * 1e3);
    const qst = Math.round(straight * 1e3);
    const qlt = Math.round(legThick * 1e3);
    const poseDirty =
      qpx !== paw.lx || qpy !== paw.ly || qpz !== paw.lz ||
      qsx !== paw.lsx || qsy !== paw.lsy || qsz !== paw.lsz ||
      qst !== paw.lst || qlt !== paw.llt || coverEyes !== paw.coverEyes;
    tip.copy(paw.pos);
    tip.y += 0.05 * FOOT;
    tip.z -= 0.1 * FOOT;
    const dx = tip.x - shoulder.x;
    const dz = tip.z - shoulder.z;
    const drop = shoulder.y - tip.y;
    const slack = clamp(1 - drop / 1.25, 0, 1);
    const far = Math.hypot(dx, dz);
    const out = smooth(0.6, 1.0, far);
    const lifted = smooth(0.25, 0.7, paw.pos.y);
    // 遮眼时头会偏转，两边的肘部都要绕过下巴，直到爪子放低。
    const nearChest = coverEyes ? 1 : 1 - smooth(0.42, 0.76, Math.abs(paw.pos.x));
    const highLift = smooth(0.52, 0.9, paw.pos.y) * nearChest;

    // 深度层级按手部动作精细区分；先算目标值，静止且已收敛时跳过后续所有管子重算
    const calm = 1 - Math.max(out, lifted);
    const u = paw.core.material.uniforms;
    const mid = Math.sin(Math.PI * straight);
    const sideOut = smooth(0.32, 1.05, s * dx) * (1 - highLift);
    const baseSink = mix(mix(0.1, 0.14, sideOut), 0.18, calm);
    const baseEnd = mix(mix(0.36, 0.44, sideOut), 0.56, calm);
    const sinkT = mix(baseSink * (1 - highLift), 0.14, straight) + 0.08 * mid;
    const endT = mix(baseEnd * (1 - highLift), 0.4, straight) + 0.1 * mid;
    const kSink = highLift > 0.2 ? 0.38 : 0.32;
    const sinkSettled = Math.abs(sinkT - u.uSink.value) < 1e-4 && Math.abs(endT - u.uSinkEnd.value) < 1e-4;
    if (!sinkSettled) {
      u.uSink.value += (sinkT - u.uSink.value) * kSink;
      u.uSinkEnd.value += (endT - u.uSinkEnd.value) * kSink;
    }
    if (!poseDirty) return;
    paw.lx = qpx; paw.ly = qpy; paw.lz = qpz;
    paw.lsx = qsx; paw.lsy = qsy; paw.lsz = qsz;
    paw.lst = qst; paw.llt = qlt; paw.coverEyes = coverEyes;

    paw.foot.position.copy(paw.pos);
    footScale(paw.foot, straight);
    limbCurve.v0.copy(shoulder);
    limbCurve.v2.copy(tip);
    const ctrlZ = shoulder.z + dz * 0.5 + 0.05 + 0.34 * slack * (1 - 0.65 * sideOut) + 0.03 * far * (1 - 0.6 * sideOut);
    const baseY = tip.y + drop * (0.5 - 0.35 * slack) + mix(0.14, 0.02, sideOut) * far;
    const elbowY = Math.min(shoulder.y, tip.y) - 0.2;
    const calmZ = shoulder.z + dz * 0.42 + 0.04;
    const baseZ = mix(calmZ, ctrlZ, Math.max(out, lifted));
    const elbowZ = Math.max(baseZ, tip.z + 0.12, shoulder.z + 0.72);
    limbCurve.v1.set(
      shoulder.x + dx * 0.5 + s * (0.1 * slack + 0.04 * far + 0.14 * highLift),
      mix(baseY, elbowY, highLift),
      mix(baseZ, elbowZ, highLift),
    );
    // 站着撑地：腿是直的
    if (straight > 0) limbCurve.v1.lerp(limbMid.copy(tip).lerp(shoulder, 0.5), straight);
    const coverInk = coverEyes ? smooth(0.85, 1.45, paw.pos.y) : 0;
    rimW = mix(0.03, 0.013, Math.max(out, lifted));
    // 桌面上的袜爪描边偏下；抬到脸前时收回偏移，让上沿也露出深蓝线。
    paw.footRim.position.set(0, (-0.012 - 0.024 * lifted) * FOOT * (1 - coverInk), 0.022 * (1 - lifted) * FOOT);
    shapeTube(paw.core, limbCurve, legRadius);
    shapeTube(paw.rim, limbCurve, rimRadius);
    paw.wrist.position.set(paw.pos.x, paw.pos.y + 0.06 * FOOT, paw.pos.z - 0.05 * FOOT);
    paw.wrist.scale.set(0.2 * FOOT, 0.13 * FOOT, 0.24 * FOOT);
    paw.wristRim.position.set(paw.wrist.position.x, paw.wrist.position.y - 0.012 * FOOT * (1 - coverInk), paw.wrist.position.z + 0.01 * FOOT);
    paw.wristRim.scale.set(0.216 * FOOT, 0.138 * FOOT, 0.255 * FOOT);
    paw.root.position.copy(shoulder);
    paw.root.scale.setScalar(legRadius(0) * 1.02);
  }

  // 后腿：胯在屁股那段身体两侧（跟着脊柱走），脚在地上；坐着时脚在身前两侧，站起来时退到屁股下面。
  const hindCurve = new THREE.QuadraticBezierCurve3(V(0, 0, 0), V(0, 0, 0), V(0, 0, 0));
  const hindRadius = (t) => mix(0.32, 0.19, smooth(0, 0.8, t));
  const hindRimRadius = (t) => {
    const k = smooth(0.45, 0.72, t);
    return hindRadius(t) * (1 - 0.04 * (1 - k)) + 0.026 * k;
  };
  const JH = 8; // 胯那一圈
  const hip = V(0, 0, 0);
  const hindTip = V(0, 0, 0);
  function drawHind(leg, k, wl = 0, ws = 0, step = null, tuck = 0, swing = 0) {
    const side = leg.s < 0 ? "L" : "R";
    const sc = secAt(JH);
    // 胯藏在屁股两侧大腿鼓起来的那块里面，腿管的开口不会露出来
    const dd = 0.2 * sc.h;
    hip.set(leg.s * sc.w * 0.42, sc.y - dd * sc.sp, sc.z + dd * sc.cp);
    famPos(hindFam, "HIND", side, wl, ws);
    if (step) hindFam.add(step);
    hindFam.y += tuck * 0.35;
    leg.foot.position.lerpVectors(DIMO_STAND.HIND_SIT[side], hindFam, k);
    leg.foot.position.y += 0.22 * Math.sin(Math.PI * k);
    footScale(leg.foot, k);
    hindTip.copy(leg.foot.position);
    hindTip.y += 0.05 * FOOT;
    hindTip.z -= 0.1 * FOOT;
    hindCurve.v0.copy(hip);
    hindCurve.v2.copy(hindTip);
    hindCurve.v1.lerpVectors(hip, hindTip, 0.5);
    hindCurve.v1.y += mix(0.15, 0, k);
    // 站着时膝盖略往后；迈步时弯得更多，脚往前收
    hindCurve.v1.z += mix(0.1, -0.1 - 0.22 * swing, k);
    shapeTube(leg.core, hindCurve, hindRadius);
    shapeTube(leg.rim, hindCurve, hindRimRadius);
  }
  const standPaw = V(0, 0, 0);
  const hindFam = V(0, 0, 0);
  const famV = V(0, 0, 0);
  const gaitV = V(0, 0, 0);
  let hindK = "";
  // 站姿一族（站、趴、伸懒腰）里某个部位的位置，按权重混
  function famPos(out, key, side, wl, ws) {
    const a = side ? DIMO_STAND[key][side] : DIMO_STAND[key];
    const b = side ? DIMO_LIE[key][side] : DIMO_LIE[key];
    const c = side ? DIMO_STRETCH[key][side] : DIMO_STRETCH[key];
    return out.copy(a).multiplyScalar(1 - wl - ws).addScaledVector(b, wl).addScaledVector(c, ws);
  }
  // 待机小剧场
  function pickFar() {
    const right = S.x < -0.2 ? true : S.x > 0.2 ? false : Math.random() < 0.55;
    return right ? mix(0.42, WALK.MAX_X, Math.random()) : mix(WALK.MIN_X, -0.4, Math.random());
  }
  function pickEpisode() {
    const recentIds = new Set(S.epHistory.slice(-2));
    const prevTags = new Set(S.lastTags);
    let pool = EPISODES.map((e, i) => ({ e, i })).filter(
      ({ e, i }) => !recentIds.has(i) && !e.tags.some((tag) => prevTags.has(tag)),
    );
    if (!pool.length) {
      pool = EPISODES.map((e, i) => ({ e, i })).filter(({ i }) => i !== S.lastEp);
    }
    let total = 0;
    for (const { e } of pool) total += e.w;
    let r = Math.random() * total;
    let picked = pool[0]?.i ?? 0;
    for (const { e, i } of pool) {
      r -= e.w;
      if (r <= 0) {
        picked = i;
        break;
      }
    }
    S.lastEp = picked;
    S.epHistory.push(picked);
    if (S.epHistory.length > 4) S.epHistory.shift();
    S.lastTags = EPISODES[picked].tags;
    return EPISODES[picked].steps;
  }
  function startEpisode(steps, t) {
    S.ep = { steps, i: -1, kind: "", start: t, stepStart: t, until: 0, dur: 0, tx: 0, yaw0: 0, ready: false, cued: false, cueAt: 0 };
    nextStep(t);
  }
  function nextStep(t) {
    const ep = S.ep;
    ep.i++;
    if (ep.i >= ep.steps.length) {
      S.ep = null;
      S.nextEpAt = t + 10000 + Math.random() * 14000;
      return;
    }
    const [kind, a, b] = ep.steps[ep.i];
    ep.kind = kind;
    ep.start = t;
    ep.stepStart = t;
    ep.yaw0 = S.yaw;
    ep.cued = false;
    if (kind === "walk") {
      ep.tx = a === "home" ? 0 : typeof a === "number" ? a : pickFar(); // 给数字就走到这个 x（测试页用）
      ep.dur = 15000;
      ep.until = t + ep.dur; // 保险：走不到也别卡住
      ep.ready = true;
    } else {
      ep.dur = a + Math.random() * ((b ?? a) - a);
      ep.until = t + ep.dur;
      ep.ready = false;
    }
  }
  function runEpisode(g, t) {
    const ep = S.ep;
    const home = Math.abs(S.x) < 0.3;
    // 站着时脸朝画面里、略侧过身（在家朝左前，走到右边朝左前、走到左边朝右前）
    const faceIn = home ? DIMO_STAND.YAW : S.x > 0 ? -0.6 : 0.6;
    const armReady = (cond) => {
      if (ep.ready) return true;
      if (cond || t - ep.stepStart > 3500) {
        ep.ready = true;
        ep.start = t;
        ep.until = t + ep.dur;
        ep.yaw0 = S.yaw;
        return true;
      }
      return false;
    };
    g.act = ep.kind;
    if (ep.kind === "stand") {
      g.k = 1;
      g.yaw = faceIn;
      armReady(S.k > 0.9 && S.lie < 0.08 && Math.abs(wrapAngle(g.yaw - S.yaw)) < 0.16);
    } else if (ep.kind === "walk") {
      g.k = 1;
      g.x = ep.tx;
      g.yaw = faceIn;
      if (Math.abs(S.x - ep.tx) < 0.016 && S.v < 0.035) {
        if (ep.tx === 0 && ep.i === ep.steps.length - 1) {
          ep.kind = "face_front";
          ep.stepStart = t;
          ep.until = t + 3500;
        } else {
          ep.until = 0;
        }
      }
    } else if (ep.kind === "face_front") {
      g.k = 1;
      g.yaw = 0;
      if (Math.abs(wrapAngle(S.yaw)) < 0.1) ep.until = 0;
    } else if (ep.kind === "lie") {
      g.k = 1;
      g.lie = 1;
      // 趴着时保持舒适的 3/4 侧身视角（对照官方「站立休息」），露出圆润身子、毛领和星尾，不再大头正怼镜头
      g.yaw = home ? -0.52 : S.x > 0 ? -0.55 : 0.55;
      armReady(S.k > 0.92 && Math.abs(wrapAngle(g.yaw - S.yaw)) < 0.14);
    } else if (ep.kind === "stretch") {
      g.k = 1;
      g.yaw = home ? -0.45 : S.x > 0 ? -0.5 : 0.5;
      armReady(S.k > 0.92 && S.lie < 0.06 && Math.abs(wrapAngle(g.yaw - S.yaw)) < 0.14);
      const u = ep.ready ? clamp((t - ep.start) / Math.max(1, ep.until - ep.start), 0, 1) : 0;
      g.stretch = ep.ready ? smooth(0, 0.14, u) * (1 - smooth(0.68, 0.9, u)) : 0;
      if (ep.ready && !ep.cued && u > 0.22) {
        ep.cued = true;
        mood.act("yawn", t);
      }
    } else if (ep.kind === "chase") {
      // 追尾巴：站稳后再朝尾巴甩过去的那一侧平滑扭身扑两下又转回来，首尾有缓入缓出
      g.k = 1;
      if (!ep.ready) g.yaw = faceIn;
      armReady(S.k > 0.92 && S.lie < 0.06 && Math.abs(wrapAngle(faceIn - S.yaw)) < 0.14);
      const u = ep.ready ? clamp((t - ep.start) / Math.max(1, ep.until - ep.start), 0, 1) : 0;
      S.chaseDir = ep.yaw0 > 0 ? -1 : 1;
      const env = ep.ready ? smooth(0, 0.15, u) * (1 - smooth(0.84, 1, u)) : 0;
      g.swing = (0.5 - 0.5 * Math.cos(Math.PI * 4 * u)) * env;
      g.yaw = ep.yaw0 + S.chaseDir * 1.75 * g.swing;
    } else if (ep.kind === "lick") {
      g.k = 0;
      g.yaw = 0;
      armReady(S.k < 0.12 && S.lie < 0.05 && Math.abs(wrapAngle(S.yaw)) < 0.12);
      // 等爪子真正抬到嘴边再伸小舌头舔，结束前提前收舌，衔接柔和自然
      if (ep.ready && S.lickAmt > 0.65 && ep.until - t > 650 && (!ep.cued || t - ep.cueAt > 1050)) {
        ep.cued = true;
        ep.cueAt = t;
        mood.act("pawlick", t);
      }
    }
    if (t > ep.until) {
      if (ep.kind === "chase") S.yaw = wrapAngle(S.yaw);
      nextStep(t);
    }
  }

  /* ---------- 状态 ---------- */
  const held = new Set();
  const heldAt = new Map();
  let lastSpace = "L";
  let mouseNow = false;
  let lastKeyAt = -1e9;
  let lastSide = "L";
  let lastTick = performance.now();
  let jolt = -1e9;
  const hit = new THREE.Color(KEY_HIT);
  const S = {
    k: 0, kV: 0, lie: 0, lieV: 0, stretch: 0, stretchV: 0, lickAmt: 0, lickV: 0,
    x: 0, shiftX: 0, yaw: 0, yawV: 0, v: 0, vV: 0, gait: 0, gaitAmp: 0, tailWalk: 0, chase: 0, chaseDir: 1,
    pokedAt: -1e9, jumpAt: -1e9, spinAt: -1e9, spinDir: 1,
    earAtL: -1e9, earAtR: -1e9, earTiltAt: -1e9, earTiltSide: 1,
    tailFlickAt: -1e9, waveAt: -1e9, waveSide: "L", waveAmt: 0, mousePokeUntil: -1e9,
    annoy: 0, grumpy: 0, strikeAmt: 0, strikeUntil: -1e9, strikeStart: -1e9, strikeCooldown: -1e9, strikeDir: 1, huffAt: -1e9, keyBurst: [],
    lastAiCelebrateAt: 0, aiCelebrateUntil: -1e9, aiSecondHopAt: 0, aiNextWaveAt: 0, aiThinkAmt: 0,
    ep: null, nextEpAt: performance.now() + STAND_AFTER, lastEp: -1, epHistory: [], lastTags: [],
    sx: 0, fwd: 0, fwdGoal: 0.14, lean: 0, turn: 0, turnV: 0, nod: 0, nodV: 0, tilt: 0, tiltV: 0, lid: 0,
    gazeX: 0, gazeY: 0, phase: 0, blinkAt: performance.now() + 4800, blinkUntil: 0, tail: 0, pet: 0, grab: 0, shield: 0, pawShield: 0,
  };
  const kbReveal = createKeyboardReveal(board, mouse);
  const edgePeek = createEdgePeekController({
    camera, modelRoot: cat, faceRoot: head, canvas,
    petZ: CAT_Z,
    petScale: CAT_SCALE,
    basePoke: 0.08,
    liftY: 0.22,
    leanZ: 0.28,
    turnY: 0.28,
    headTurn: 0.32,
    upperGripY: 1.04,
    lowerGripY: 0.58,
    gripInsetUpper: 0.12,
    gripInsetLower: 0.20,
    gripFwdZ: 0.78,
    lowerFwdZ: 0.86,
    waveOutX: 1.30,
    waveY: 1.44,
    waveZ: 0.76,
    maxReach: 1.05,
  });
  const peekPawGoal = V(0, 0, 0);
  const themeCtrl = createThemeController({
    skinId: "dimo",
    head,
    boardBase,
    boardDeck,
    wheel,
    keyList,
    capMesh,
    hitColor: hit,
    modLabels,
    accentLabels: new Set(["ret", "`"]),
    anchor: { rx: HEAD_R[0], topY: HEAD_R[1], eyeY: 0.05, frontZ: HEAD_R[2], scale: 1.0 },
  });

  // 迪莫光系精灵专属特效：暖金星光光尘 + 星蓝光金 Zzz + 深度熟睡呼噜泡泡
  const ipVfx = createIpVfxController(scene, {
    motif: "light",
    scale: 1.08,
    bounds: { minX: -1.95, maxX: 1.95, minY: 0.70, maxY: 3.35, minZ: -0.95, maxZ: 1.25 },
    snoreEnabled: true,
    snoreParent: head,
    snoreOffset: [0.10, -0.22, HEAD_R[2] + 0.26],
    snoreScale: 0.135,
    palette: {
      zzzStroke: "#31549c",
      zzzTop: "#ffffff",
      zzzMid: "#ffe98a",
      zzzBot: "#84c5ff",
      bubbleTint: "#bfe2ff",
      motifStroke: "#31549c",
      motifFillA: "#ffffe6",
      motifFillB: "#ffd94a",
      snoreTint: [0.84, 0.94, 1.0],
    },
  });
  const vfxAnchor = V(0, 0, 0);
  let dimoAnimating = false;

  const goal = V(0, 0, 0);
  const shoulderNow = V(0, 0, 0);

  const toLocalX = (x) => (x - cat.position.x) / CAT_SCALE;
  const toLocalZ = (z) => (z - CAT_Z) / CAT_SCALE;

  function keysNamed(label) {
    return keyList.filter((key) => key.label === label);
  }

  function choose(label, mousing) {
    const list = keysNamed(label);
    if (!list.length) return null;
    let side;
    if (label === "space") side = mousing ? "R" : (lastSpace = lastSpace === "L" ? "R" : "L");
    else side = OWNER_LEFT.has(label) ? "R" : "L";
    if (mousing && side === "L") side = "R";
    let key = list[0];
    if (list.length > 1) {
      const sorted = list.slice().sort((a, b) => a.x - b.x);
      key = side === "R" ? sorted[sorted.length - 1] : sorted[0];
    }
    if (label === "space") return { key, side, x: key.x + (side === "L" ? -0.28 : 0.28) };
    return { key, side, x: key.x };
  }

  function strike(paw, x, z) {
    const now = performance.now();
    paw.from.copy(paw.pos);
    paw.worldX = x;
    paw.to.set(toLocalX(x), KEY_TOP / CAT_SCALE + 0.09, toLocalZ(z));
    paw.tapAt = now;
    paw.landed = false;
    lastKeyAt = now;
    lastSide = paw.side;
  }

  // 坐在键盘前（没站着、没走开、没侧身）：这时爪子才去够键盘和鼠标
  const atHome = () => S.k < 0.35 && Math.abs(S.x) < 0.04 && Math.abs(S.yaw) < 0.2;
  function isMousing(state) {
    if (state.grabbed || state.petting) return false;
    const now = state.now ?? performance.now();
    return state.showKeyboard && (state.mouseDown || now - state.lastMouse < 1600 || now < S.mousePokeUntil) && state.sleep < 0.35;
  }

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const headWorld = V(0, 0, 0);
  const pawWorld = V(0, 0, 0);
  const keyWorld = V(0, 0, 0);
  const hitPawL = [paws.L.core, paws.L.foot];
  const hitPawR = [paws.R.core, paws.R.foot];
  const hitBodyOnly = [...torso.children, ...hindLegs.flatMap((g) => [g.core, g.foot])];
  const dynMeshes = [tail, paws.L.core, paws.R.core, ...torso.children, ...hindLegs.map((g) => g.core)];

  // 画布坐标（CSS 像素）精细命中部位：ear / head / tail / paw / body / mouse / desk / null
  function hitTest(x, y) {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    if (!cat.visible) return null;
    ndc.set((x / w) * 2 - 1, -(y / h) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    for (const o of dynMeshes) if (o.isMesh && o.frustumCulled === false) o.geometry.computeBoundingSphere();
    if (ray.intersectObject(ears[0], true).length) return { part: "ear", side: -1 };
    if (ray.intersectObject(ears[1], true).length) return { part: "ear", side: 1 };
    if (ray.intersectObject(headBall, true).length) {
      head.getWorldPosition(headWorld).project(camera);
      return { part: "head", side: ndc.x < headWorld.x ? -1 : 1 };
    }
    if (ray.intersectObjects(hitPawL, true).length) return { part: "paw", side: -1 };
    if (ray.intersectObjects(hitPawR, true).length) return { part: "paw", side: 1 };
    if (ray.intersectObject(tailGroup, true).length) return { part: "tail", side: 1 };
    if (ray.intersectObjects(hitBodyOnly, true).length) return { part: "body", side: 0 };
    if (board.visible && ray.intersectObject(mouse, true).length) return { part: "mouse", side: -1 };
    if (board.visible && ray.intersectObject(board, true).length) return { part: "desk", side: 0 };
    return null;
  }

  // 头顶在画布上的位置（CSS 像素），用来放爱心
  function headPoint() {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    head.localToWorld(headWorld.set(0, HEAD_R[1] * 0.9, 0)).project(camera);
    return { x: (headWorld.x + 1) * 0.5 * w, y: (1 - headWorld.y) * 0.5 * h };
  }

  function pawPoint(side) {
    const paw = paws[side];
    if (!paw) return null;
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    paw.foot.getWorldPosition(pawWorld).project(camera);
    return { x: (pawWorld.x + 1) * 0.5 * w, y: (1 - pawWorld.y) * 0.5 * h };
  }

  function keyPoint(key) {
    if (!key) return null;
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    board.localToWorld(keyWorld.set(key.x, (key.lit ? -0.015 : 0.02) + 0.1, key.z)).project(camera);
    return { x: (keyWorld.x + 1) * 0.5 * w, y: (1 - keyWorld.y) * 0.5 * h };
  }

  function resize() {
    syncWebGLViewSize(renderer, canvas, camera, maxDpr);
  }

  function setQuality(nextTier) {
    const target = nextTier === "low" ? "low" : "high";
    curTier = target;
    maxDpr = target === "low" ? 1.0 : 2.0;
    resize();
  }

  const mood = createMouthMood();
  let face = { open: 0, wide: 1, tongue: 0, tongueX: 0, squint: 0 };
  function press(label) {
    if (!label) return null;
    const now = performance.now();
    held.add(label);
    heldAt.set(label, now);
    const pick = choose(label, mouseNow);
    if (!pick) return null;
    const paw = paws[pick.side];
    pick.key.lit = true;

    // 频繁连敲会攒烦躁值；满槽后小生气叉手罢工（摸头或歇一会儿消气）
    S.keyBurst.push(now);
    while (S.keyBurst.length && now - S.keyBurst[0] > 1600) S.keyBurst.shift();
    if (now > S.strikeCooldown && now >= S.strikeUntil && dbgMood !== "strike" && S.keyBurst.length >= 6) {
      const burst = clamp((S.keyBurst.length - 5) / 8, 0.15, 1);
      S.annoy = clamp(S.annoy + 0.022 + burst * 0.026, 0, 1);
      if (S.annoy >= 0.92) {
        S.strikeStart = now;
        S.strikeUntil = now + 7500;
        S.strikeDir = -S.strikeDir;
        S.huffAt = now;
        S.ep = null;
        paws.L.keys.clear();
        paws.R.keys.clear();
      }
    }

    if (now < S.strikeUntil || dbgMood === "strike") {
      // 罢工中：键位仍响应主人的敲击，但迪莫拒绝伸爪并气鼓鼓哼一声
      lastKeyAt = now;
      if (now - S.huffAt > 420) S.huffAt = now;
      if (now < S.strikeUntil) {
        S.strikeUntil = Math.min(S.strikeStart + 10500, S.strikeUntil + 220);
      }
      mood?.onKey(label, now);
      return { side: pick.side, label, delay: 0, point: keyPoint(pick.key), strike: true };
    }

    if (atHome()) {
      paw.keys.add(label);
      strike(paw, pick.x, pick.key.z);
    } else {
      // 还在往回走：键照样亮，爪子先不伸（键位是按坐在家里算的）
      lastKeyAt = now;
      lastSide = pick.side;
    }
    mood?.onKey(label, now);
    return { side: pick.side, label, delay: STRIKE + 70, point: keyPoint(pick.key) };
  }

  function release(label) {
    held.delete(label);
    heldAt.delete(label);
    for (const key of keysNamed(label)) key.lit = false;
    for (const side of ["L", "R"]) {
      const paw = paws[side];
      if (!paw.keys.delete(label)) continue;
      if (paw.keys.size) {
        const next = [...paw.keys].pop();
        const pick = choose(next, mouseNow);
        if (pick) strike(paw, pick.x, pick.key.z);
      }
    }
  }

  let disposed = false;
  let dbgMood = null;
  function frame(state) {
    if (disposed) return;
    let drewKeyTap = false;
    const t = state.now ?? performance.now();
    for (const [label, at] of heldAt) {
      if (t - at > 3500) release(label);
    }
    const dt = Math.min(0.05, Math.max(0, (t - lastTick) / 1000));
    lastTick = t;
    const ease = (k) => 1 - Math.exp(-dt * k);
    const show = state.showKeyboard !== false;
    const peekSide = state.peekSide === "left" || state.peekSide === "right" ? state.peekSide : null;
    const peeking = !!peekSide;
    const peekDir = peekSide === "left" ? 1 : peekSide === "right" ? -1 : 0;
    const rhythmBeat = !show ? clamp(state.rhythmBeat || 0, 0, 1) : 0;
    const rhythmSide = state.rhythmSide < 0 ? -1 : 1;
    const rhythmActive = !show && (!!state.rhythmActive || rhythmBeat > 0.02);
    const mousing = show && isMousing(state);
    mouseNow = mousing;
    const viewW = canvas.clientWidth || 0;
    const viewH = canvas.clientHeight || 0;
    if (viewW > 2 && viewH > 2) syncWebGLViewSize(renderer, canvas, camera, maxDpr, viewW, viewH);

    cat.visible = true;

    const sleep = clamp(state.sleep || 0, 0, 1);
    const asleep = sleep > 0.5;
    const petting = !!state.petting && !asleep;
    const grabbed = !!state.grabbed;
    const shielding = !!state.shield && !asleep && !grabbed;
    S.pet += ((petting ? 1 : 0) - S.pet) * ease(petting ? 10 : 6);
    S.grab += ((grabbed ? 1 : 0) - S.grab) * ease(grabbed ? 14 : 5);
    S.shield += ((shielding ? 1 : 0) - S.shield) * ease(shielding ? 14 : 9);
    const shieldHold = shielding || S.shield > 0.12;

    // 烦躁 / 小生气 / 罢工状态演化与消气
    while (S.keyBurst.length && t - S.keyBurst[0] > 1600) S.keyBurst.shift();
    if (petting || S.pet > 0.25) {
      S.annoy = Math.max(0, S.annoy - dt * 1.8);
      if (S.strikeUntil > 0 && t < S.strikeUntil) {
        S.strikeUntil = 0;
        S.strikeCooldown = Math.max(S.strikeCooldown, t + 18000);
      }
    } else if (S.strikeUntil > 0 && t >= S.strikeUntil) {
      S.strikeUntil = 0;
      S.strikeCooldown = t + 20000;
      S.annoy = 0.25;
    } else if (t - lastKeyAt > 2000 || S.keyBurst.length < 5) {
      S.annoy = Math.max(0, S.annoy - dt * 0.18);
    }
    const md = state.moodDebug || null;
    dbgMood = md;
    const onStrike = md === "strike" || (S.strikeUntil > 0 && t < S.strikeUntil && !asleep && !grabbed);
    const grumpyGoal = md === "strike" ? 1 : md === "grumpy" ? 0.68 : onStrike ? 1 : smooth(0.45, 0.9, S.annoy) * (1 - S.pet);
    S.grumpy += (grumpyGoal - S.grumpy) * ease(grumpyGoal > S.grumpy ? 8 : 5);
    if (S.grumpy < 0.002 && !grumpyGoal) S.grumpy = 0;
    const strikeGoal = onStrike ? 1 : 0;
    S.strikeAmt += (strikeGoal - S.strikeAmt) * ease(onStrike ? 9 : 6);
    if (S.strikeAmt < 0.002 && !strikeGoal) S.strikeAmt = 0;
    const hu = (t - S.huffAt) / 380;
    const huffEnv = hu >= 0 && hu < 1 ? Math.sin(Math.PI * hu) : 0;

    const ai = state.ai || null;
    const aiWaiting = !!ai?.waiting && !asleep && !grabbed && !petting && S.strikeAmt < 0.25;
    const aiCelebrateAt = ai?.celebrateAt || 0;
    if (aiCelebrateAt > 0 && aiCelebrateAt !== S.lastAiCelebrateAt && !grabbed) {
      S.lastAiCelebrateAt = aiCelebrateAt;
      S.aiCelebrateUntil = t + 1450;
      S.ep = null;
      S.nextEpAt = Math.max(S.nextEpAt, t + 6000);
      S.jumpAt = t + (S.lie > 0.3 ? 320 : 0);
      S.aiSecondHopAt = S.jumpAt + 660;
      S.tailFlickAt = t;
      S.earAtL = t;
      S.earAtR = t + 120;
      mood?.act("grin", t);
    }
    if (S.aiSecondHopAt > 0 && t >= S.aiSecondHopAt) {
      S.aiSecondHopAt = 0;
      if (!grabbed && !asleep) S.jumpAt = t;
    }
    const aiCelebrating = t < S.aiCelebrateUntil && !grabbed && !asleep && S.strikeAmt < 0.25;

    const typing = show && t - lastKeyAt < 3000;
    const hover = show && t - lastKeyAt < 900 && !asleep && S.strikeAmt < 0.35 && !aiWaiting && !aiCelebrating && !shielding;
    const looking = show && t - lastKeyAt < 1000 && !asleep && S.strikeAmt < 0.35 && !aiWaiting && !aiCelebrating && !shielding;
    const aiThinking = shouldActivateAiThinking({
      ai,
      asleep,
      typing,
      mousing,
      petting,
      grabbed,
      shielding,
      peeking,
      aiWaiting,
      aiCelebrating,
      extraBlock: S.strikeAmt >= 0.25 || rhythmActive,
    });
    S.aiThinkAmt += ((aiThinking ? 1 : 0) - S.aiThinkAmt) * ease(aiThinking ? 6.5 : 14);
    if (S.aiThinkAmt < 0.002 && !aiThinking) S.aiThinkAmt = 0;
    const ep = edgePeek.update(state, dt, t, { asleep });

    // 光标在哪儿：换算成相对头部的方向（屏幕归一化坐标）
    let follow = false;
    let pdx = 0;
    let pdy = 0;
    if (state.pointer && !asleep && !looking && viewW > 2 && viewH > 2) {
      head.getWorldPosition(headWorld).project(camera);
      pdx = (state.pointer.x / viewW) * 2 - 1 - headWorld.x;
      pdy = headWorld.y - (1 - (state.pointer.y / viewH) * 2);
      follow = true;
    }

    // 键盘被敲时轻轻一震；仅在按键 lit 状态变化时更新 InstancedMesh 与图集顶点
    board.position.y = -0.025 * Math.exp(-(t - jolt) / 55);
    let dirtyCaps = false;
    for (let i = 0; i < keyList.length; i++) {
      const key = keyList[i];
      const lit = !!key.lit;
      if (lit === key.prevLit) continue;
      key.prevLit = lit;
      dirtyCaps = true;
      const capY = lit ? -0.015 : 0.02;
      keyDummy.position.set(key.x, capY, key.z);
      keyDummy.scale.set(key.w, 1, 1);
      keyDummy.updateMatrix();
      capMesh.setMatrixAt(i, keyDummy.matrix);
      capMesh.setColorAt(i, lit ? hit : key.base);
      const faceY = capY + 0.094;
      const vb = i * 4;
      legendPosAttr.setY(vb, faceY);
      legendPosAttr.setY(vb + 1, faceY);
      legendPosAttr.setY(vb + 2, faceY);
      legendPosAttr.setY(vb + 3, faceY);
    }
    if (dirtyCaps) {
      capMesh.instanceMatrix.needsUpdate = true;
      if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;
      legendPosAttr.needsUpdate = true;
    }
    const wigX = mousing ? Math.sin(t / 170) * 0.05 + Math.sin(t / 410) * 0.03 : 0;
    const wigZ = mousing ? Math.cos(t / 230) * 0.04 : 0;
    mouse.position.set(MOUSE_AT.x + Math.min(wigX, 0.04), 0, MOUSE_AT.z + wigZ);
    mouseRig.update(dt, { mousing, pressed: !!(state.mouseDown || t < S.mousePokeUntil), hitColor: hit });

    // 身体：呼吸、往爪子去的方向倾斜
    S.phase += dt * (asleep ? 0.9 : 1.7);
    const breath = Math.sin(S.phase);
    const reachForMouse = mousing && !shieldHold;
    S.lean += ((reachForMouse ? 1 : 0) - S.lean) * ease(6);
    let farZ = 0;
    if (show) {
      for (const side of ["L", "R"]) {
        const q = paws[side];
        if (q.keys.size || t - q.tapAt < 260) farZ = Math.max(farZ, q.to.z);
      }
    }
    if (farZ) S.fwdGoal = clamp(0.14 + (farZ - 0.95) * 0.3, 0.14, 0.42);
    S.fwd += ((asleep ? 0 : S.strikeAmt > 0.2 ? -0.08 * S.strikeAmt : reachForMouse ? 0.2 : show && (hover || held.size) ? S.fwdGoal : 0) - S.fwd) * ease(7);
    const reach = show
      ? (paws.L.pos.z > 0.9 ? paws.L.pos.x - REST.L.x : 0) + (paws.R.pos.z > 0.9 ? paws.R.pos.x - REST.R.x : 0)
      : 0;
    S.sx += (clamp(reach * 0.12, -0.2, 0.2) - S.lean * 0.24 - S.sx) * ease(9);
    const sway = (state.sway || 0) * 0.04;
    // ---------- 待机小剧场、走动、趴下、蹦跳 ----------
    // 打字、动鼠标：中断小剧场，跑回键盘前坐好；被摸、被拎：原地坐下；睡着：原地趴下；
    // 闲够 STAND_AFTER 以后隔一阵挑一段 EPISODES 演；不在家又没事做时自己走回去。
    // 鼠标在窗口里晃（来摸它、点它）不算主人在用电脑，不打断它
    const ptrInside = !!state.pointer && state.pointer.x >= 0 && state.pointer.y >= 0 && state.pointer.x <= viewW && state.pointer.y <= viewH;
    if ((state.lastMouse ?? -1e12) > mouseSeen) {
      mouseSeen = state.lastMouse;
      if (!ptrInside) workMouseAt = t;
    }
    if (state.mouseDown && !ptrInside) workMouseAt = t;
    const workMouse = show && t - workMouseAt < 1600 && !grabbed && !petting;
    const idleMs = t - Math.max(lastKeyAt, workMouseAt);
    const inputNow = workMouse || (show && (held.size > 0 || t - lastKeyAt < 2500)) || rhythmActive || aiWaiting || aiCelebrating || aiThinking || shielding;
    // 刚被点过：先醒着（app 那边的困意要一两秒才退）
    const sleepy = sleep > 0.05 && t - S.pokedAt > 2500;
    const calmNow = !sleepy && !petting && !grabbed && !inputNow && !peeking && !ep.active && idleMs > STAND_AFTER;
    if (!calmNow) {
      S.ep = null;
      S.nextEpAt = Math.max(S.nextEpAt, t + 4000);
    } else if (!S.ep && t > S.nextEpAt) {
      if (Math.abs(S.x) > 0.02) {
        startEpisode([["walk", "home"]], t);
      } else if (idleMs <= 58000) {
        startEpisode(pickEpisode(), t);
      }
    }
    const g = { x: S.x, yaw: 0, k: 0, lie: 0, stretch: 0, speed: WALK.SPEED, act: "sit", swing: 0 };
    if (inputNow || peeking || ep.active) {
      g.x = 0;
      g.speed = WALK.RUSH;
    } else if (sleepy) {
      // 犯困就原地 3/4 侧身趴下睡（对照官方「站立休息」），已在趴姿时保持当前朝向不突然翻面
      g.k = 1;
      g.lie = 1;
      g.act = "sleep";
      if (S.lie > 0.35 && Math.abs(S.yaw) > 0.15) {
        g.yaw = S.yaw >= 0 ? 0.55 : -0.55;
      } else {
        g.yaw = Math.abs(S.x) < 0.3 ? -0.52 : S.x > 0 ? -0.55 : 0.55;
      }
    } else if (S.ep) {
      runEpisode(g, t);
    } else if (t - S.jumpAt < JUMP_MS + 300 && S.k > 0.5) {
      g.k = 1;
    }
    const dX = g.x - S.x;
    const moving = Math.abs(dX) > 0.015;
    const yawGoal = moving ? Math.sign(dX) * (Math.PI / 2) : g.yaw;
    const yawErr = g.act === "chase" ? yawGoal - S.yaw : wrapAngle(yawGoal - S.yaw);
    // 严格按时序闸门过渡：先起身(upright)再转身/迈步；先转正(turnReady)再坐下或趴下(standReady)，避免半蹲旋转或肚皮滑步
    const turnReady = 1 - smooth(0.06, 0.3, Math.abs(yawErr));
    const upright = 1 - smooth(0.02, 0.24, Math.max(S.lie, S.stretch));
    const standReady = smooth(0.75, 0.97, S.k);
    const kGoal = moving ? 1 : mix(Math.max(g.k, S.k > 0.45 ? 1 : 0), g.k, turnReady);
    const lieGoal = moving ? 0 : g.lie * turnReady * standReady;
    const stretchGoal = moving ? 0 : g.stretch * turnReady * standReady;
    const rush = inputNow ? 2.1 : 1;
    // 临界阻尼弹簧（SmoothDamp）驱动姿态与转身，所有动作切换均有丝滑缓入缓出
    [S.k, S.kV] = damp(S.k, S.kV, kGoal, (kGoal > S.k ? 4.2 : calmNow || sleepy ? 4.0 : 8.5) * rush, dt);
    S.k = clamp(S.k, 0, 1);
    if (Math.abs(S.k - kGoal) < 0.0015 && Math.abs(S.kV) < 0.01) { S.k = kGoal; S.kV = 0; }
    const lieFreq = lieGoal > S.lie ? 3.2 : t < S.jumpAt ? 8.5 : 4.2 * rush;
    [S.lie, S.lieV] = damp(S.lie, S.lieV, lieGoal, lieFreq, dt);
    S.lie = clamp(S.lie, 0, 1);
    if (S.lie < 0.0015 && !lieGoal && Math.abs(S.lieV) < 0.01) { S.lie = 0; S.lieV = 0; }
    [S.stretch, S.stretchV] = damp(S.stretch, S.stretchV, stretchGoal, (stretchGoal > S.stretch ? 3.8 : 4.4) * rush, dt);
    S.stretch = clamp(S.stretch, 0, 1);
    if (S.stretch < 0.0015 && !stretchGoal && Math.abs(S.stretchV) < 0.01) { S.stretch = 0; S.stretchV = 0; }
    // 站 / 坐（0 坐，1 站）：截面、腿、头、尾巴都按它插值；站着时没有打字时的前倾和左右晃。
    const kStand = state.standDebug != null ? clamp(state.standDebug, 0, 1) : S.k;
    const kE = kStand * kStand * (3 - 2 * kStand);
    // 舔爪抬手权重：同样平滑缓入缓出
    const lickGoal = g.act === "lick" && kE < 0.25 && !inputNow ? 1 : 0;
    [S.lickAmt, S.lickV] = damp(S.lickAmt, S.lickV, lickGoal, lickGoal ? 4.8 : 6.2, dt);
    S.lickAmt = clamp(S.lickAmt, 0, 1);
    // 转身：等起身离地且（准备走时）尾巴翘好后再平滑转身，追尾巴也经弹簧顺滑驱动，彻底无跳变
    const tailReady = moving ? smooth(0.32, 0.78, S.tailWalk) : 1;
    const canTurn = g.act === "chase" ? 1 : (Math.abs(yawGoal) < 1e-3 ? 1 : smooth(0.42, 0.72, kE)) * upright * tailReady;
    const yawFreq = g.act === "chase" ? 8.5 : (4.8 * (inputNow ? 1.7 : 1)) * canTurn;
    if (yawFreq > 0.05) {
      const [dyaw, nyV] = damp(0, S.yawV, yawErr, yawFreq, dt);
      const maxRate = WALK.TURN * (g.act === "chase" ? 2.4 : inputNow ? 1.9 : 1.15);
      S.yawV = clamp(nyV, -maxRate, maxRate);
      S.yaw += clamp(dyaw, -maxRate * dt, maxRate * dt);
    } else {
      S.yawV *= Math.exp(-dt * 8);
    }
    // 往前走：等转正再起步，丝滑减速停稳
    const walkGate = smooth(0.84, 0.98, kE) * (1 - smooth(0.1, 0.38, Math.abs(yawErr))) * upright;
    const vGoal = moving ? Math.min(g.speed, Math.abs(dX) * 2.5) * walkGate : 0;
    [S.v, S.vV] = damp(S.v, S.vV, vGoal, moving ? 5.6 : 7.5, dt);
    S.v = Math.max(0, S.v);
    if (S.v > 1e-3 && moving) S.x += Math.sign(dX) * Math.min(Math.abs(dX), S.v * dt);
    else if (!moving && S.v < 0.005) { S.v = 0; S.vV = 0; }
    // 步态：走路按速度换算周期（不打滑），原地转身时轻柔小碎步
    const turning = kE > 0.55 && Math.abs(yawErr) > 0.06 && g.act !== "chase" && upright > 0.5;
    const stepping = S.v > 0.018 || turning || (g.act === "chase" && g.swing > 0.06);
    S.gaitAmp += ((stepping ? 1 : 0) - S.gaitAmp) * ease(stepping ? 6.5 : 4.2);
    if (S.gaitAmp < 0.003) S.gaitAmp = 0;
    S.gait += dt * (S.v > 0.02 ? S.v / (WALK.SPEED * WALK.CYCLE) : stepping ? 1.15 : 0.6);
    const pd = state.poseDebug;
    const wl = pd?.lie ?? S.lie;
    const ws = pd?.stretch ?? S.stretch;
    const gaitPh = pd?.gait ?? S.gait;
    const gaitAmp = (pd?.gait != null ? 1 : S.gaitAmp) * kE;
    // 每条腿在步态周期里的相位（左后、左前、右后、右前依次落地），支撑期脚往后挪、摆动期抬起往前
    const strideK = pd?.gait != null ? 1 : clamp(S.v / 0.25, 0, 1);
    function gaitOffset(phase, out) {
      const u = (((gaitPh + phase) % 1) + 1) % 1;
      const duty = WALK.DUTY;
      const L = STRIDE * strideK;
      if (u < duty) out.set(0, 0, L * (0.5 - u / duty));
      else {
        const sw = (u - duty) / (1 - duty);
        out.set(0, 0.18 * Math.sin(Math.PI * sw), L * (smooth(0, 1, sw) - 0.5));
      }
      return out.multiplyScalar(gaitAmp);
    }
    // 摆动期（脚离地往前送）的程度 0..1：这时腿弯起来
    function swingOf(phase) {
      const u = (((gaitPh + phase) % 1) + 1) % 1;
      return u < WALK.DUTY ? 0 : Math.sin((Math.PI * (u - WALK.DUTY)) / (1 - WALK.DUTY)) * gaitAmp;
    }
    const bob = 0.03 * gaitAmp * Math.cos(gaitPh * Math.PI * 4) - 0.07 * gaitAmp * strideK;
    // 蹦一下：先蹲、再跳起、落地再蹲一下
    const ju = pd?.jump ?? (t - S.jumpAt) / JUMP_MS;
    let jumpY = 0;
    let tuck = 0;
    let squashJ = 0;
    if (ju >= 0 && ju < 1) {
      if (ju < 0.18) squashJ = Math.sin((Math.PI * ju) / 0.18);
      else if (ju < 0.82) {
        const a = (ju - 0.18) / 0.64;
        // 缩小比例后头顶空间充裕，站着也能轻快地蹦起来
        jumpY = mix(0.42, 0.24, kE) * 4 * a * (1 - a);
        tuck = Math.sin(Math.PI * a);
      } else squashJ = 0.6 * Math.sin((Math.PI * (ju - 0.82)) / 0.18);
    }
    const jumping = ju >= 0 && ju < 1;
    poseBody(kE, wl * kE, ws * kE, bob);
    if (pd?.x != null) S.x = pd.x;
    // 坐着摸鼠标或敲远端键时，身子顺势柔和侧移分担手长；两边同时够时居中折中，告别橡皮人长手臂
    let shiftGoal = 0;
    if (show && atHome() && kE < 0.15) {
      const farRight = paws.R.worldX != null && (paws.R.keys.size || t - paws.R.tapAt < 400) && paws.R.worldX > 0.45;
      const farLeft = paws.L.worldX != null && (paws.L.keys.size || t - paws.L.tapAt < 400) && paws.L.worldX < -0.35;
      if (mousing && farRight) shiftGoal = clamp(-0.18 + (paws.R.worldX - 0.5) * 0.16, -0.24, 0.12);
      else if (mousing) shiftGoal = -0.46;
      else if (farRight && !farLeft) shiftGoal = clamp((paws.R.worldX - 0.35) * 0.40, 0, 0.46);
      else if (farLeft && !farRight) shiftGoal = clamp((paws.L.worldX + 0.25) * 0.40, -0.46, 0);
    }
    S.shiftX += (shiftGoal - S.shiftX) * ease(7);
    if (Math.abs(S.shiftX) < 0.001 && !shiftGoal) S.shiftX = 0;
    cat.position.x = (S.x + S.shiftX) * (1 - ep.amt) + ep.rootX * ep.amt;
    const su = (t - S.spinAt) / JUMP_MS;
    const spinYaw = su >= 0 && su < 1 ? Math.PI * 2 * S.spinDir * smooth(0.08, 0.9, su) : 0;
    // 预览页给了 yaw 就用它（在摆尾巴之前定好朝向，星星才能正对镜头）
    cat.rotation.set(0, ((state.viewDebug ? state.viewDebug.yaw || 0 : S.yaw) + spinYaw) * (1 - ep.amt) + ep.rootRotY * ep.amt, ep.rootRotZ * ep.amt);
    const sx = (S.sx + sway) * (1 - kE);
    const fwd = S.fwd * (1 - kE);
    const squash = 1 - fwd * fwd * 0.35;
    upper.matrix.set(1, sx, 0, 0, 0, squash, 0, 0, 0, fwd, 1, 0, 0, 0, 0, 1);
    upper.matrixWorldNeedsUpdate = true;
    const sleepE = smooth(0.12, 0.85, sleep);
    torso.scale.set(
      1 + breath * 0.012 + squashJ * 0.03 + 0.035 * S.strikeAmt + 0.03 * huffEnv,
      1 + breath * 0.012 - 0.04 * sleepE - squashJ * 0.06 + tuck * 0.03 - 0.02 * huffEnv,
      1 + breath * 0.02 + 0.025 * S.strikeAmt,
    );
    cat.position.y = ((state.hop || 0) * 0.28 * (1 - kE) + jumpY + huffEnv * 0.08) * (1 - ep.amt * 0.5) + ep.rootY * ep.amt;
    S.tail += (sleepE - S.tail) * ease(2.6);
    const tfu = (t - S.tailFlickAt) / 780;
    const tailFlickEnv = tfu >= 0 && tfu < 1 ? Math.sin(Math.PI * tfu) * (1 - 0.3 * tfu) : 0;
    const angryWag = S.grumpy * Math.sin(t / (S.strikeAmt > 0.3 ? 98 : 145)) * mix(0.32, 0.68, S.strikeAmt);
    const aiWag = aiCelebrating ? Math.sin(t / 70) * 0.55 : 0;
    const rhythmWag = rhythmActive && !asleep && S.strikeAmt < 0.25 ? Math.sin(t / 135) * (0.18 + rhythmBeat * 0.26) : 0;
    const peekWag = ep.active && !asleep && S.strikeAmt < 0.25 ? Math.sin(t / 300) * (0.12 + ep.hoverAmt * 0.24) : 0;
    const wag = S.grab * Math.sin(t / 95) * 0.7 + S.pet * Math.sin(t / 260) * 0.35 + gaitAmp * Math.sin(gaitPh * Math.PI * 2) * 0.22 + (g.act === "chase" ? Math.sin(t / 70) * 0.5 : 0) + tailFlickEnv * Math.sin(t / 58) * 0.95 + angryWag + aiWag + rhythmWag + peekWag;
    // 翘尾巴：一要走就先翘起来（翘好了才转身，见上面转身那里）、走着、侧着身站着都翘着；
    // 平伸的尾巴侧过身时会伸出窗口（走到最右边再转身回家，星星会顶到窗口右边）
    const sideways = kE > 0.5 && Math.abs(Math.sin(S.yaw)) > 0.8 && g.act !== "chase";
    const tailUp = S.v > 0.05 || (moving && kE > 0.3) || sideways || pd?.gait != null;
    S.tailWalk += ((tailUp ? 1 : 0) - S.tailWalk) * ease(tailUp ? (inputNow ? 10 : 5) : 2.6);
    S.chase += ((g.act === "chase" ? g.swing : 0) - S.chase) * ease(10);
    if (S.chase < 0.002) S.chase = 0;
    poseTail(S.tail < 0.003 ? 0 : S.tail > 0.997 ? 1 : S.tail, wag, kE, wl, ws, pd?.gait != null ? 1 : S.tailWalk, S.chase, S.chaseDir);
    tailGroup.rotation.z = Math.sin(t / 900) * 0.05 * (1 - S.tail) + (typing || rhythmActive ? Math.sin(t / 160) * 0.028 : 0);
    cat.position.y += S.grab * (0.06 + Math.sin(t / 120) * 0.025);
    // 头
    const petSide = state.petSide || -1;
    let turnT;
    let nodT;
    let tiltT;
    const wlE = wl * kE;
    if (jumping) {
      turnT = 0;
      nodT = -0.15;
      tiltT = 0;
    } else if (shielding || S.shield > 0.08) {
      turnT = -0.18;
      nodT = 0.06;
      tiltT = 0.09;
    } else if (petting) {
      turnT = -petSide * 0.08;
      nodT = -0.12;
      tiltT = petSide * 0.12 + Math.sin(t / 330) * 0.06;
    } else if (looking) {
      turnT = lastSide === "L" ? -0.26 : 0.26;
      nodT = 0.28;
      tiltT = 0;
    } else if (aiWaiting) {
      turnT = 0.08;
      nodT = -0.14;
      tiltT = 0.11 + Math.sin(t / 420) * 0.05;
    } else if (ep.amt > 0.02 && !show) {
      turnT = ep.headTurn + (follow ? clamp(pdx * 0.22, -0.18, 0.18) : 0);
      nodT = ep.headNod + (follow ? clamp(pdy * 0.20, -0.14, 0.18) : 0);
      tiltT = ep.headTilt;
    } else if (rhythmActive && !asleep && S.strikeAmt < 0.35) {
      // 贴边躲猫猫或隐藏键盘打字：好奇转向屏幕中心 + 节奏点头歪头倾听
      turnT = peeking ? peekDir * (0.28 + rhythmBeat * 0.08) : rhythmSide * 0.12 + Math.sin(t / 360) * 0.07;
      nodT = -0.05 + rhythmBeat * 0.16;
      tiltT = peeking
        ? -peekDir * 0.09 + rhythmSide * (0.05 + rhythmBeat * 0.07)
        : rhythmSide * (0.08 + rhythmBeat * 0.08);
    } else if (g.act === "stretch") {
      turnT = 0;
      nodT = -0.3 * ws;
      tiltT = 0;
    } else if (g.act === "chase") {
      // 扭头盯着绕到身侧的尾巴；别低头歪头（耳朵在头顶偏后，低头歪头耳朵就翘高，背对镜头时顶出窗口）
      turnT = 0.6 * S.chaseDir;
      nodT = 0;
      tiltT = 0;
    } else if (g.act === "lick") {
      // 跟着抬爪权重柔和低头侧脸看左爪，不再突兀一顿
      turnT = -0.14 * S.lickAmt;
      nodT = 0.24 * S.lickAmt;
      tiltT = 0.08 * S.lickAmt;
    } else if (g.act === "lie" || wlE > 0.12) {
      // 趴着：身子微微侧着，头轻转回观众方向；光标在附近懒懒地跟着看
      const baseTurn = S.yaw <= 0 ? 0.22 : -0.22;
      turnT = baseTurn + (follow ? clamp(pdx * 0.35, -0.28, 0.28) : Math.sin(t / 3100) * 0.12);
      nodT = follow ? clamp(pdy * 0.28, -0.08, 0.22) : 0.08;
      tiltT = Math.sin(t / 2700) * 0.06;
    } else if (follow) {
      turnT = clamp(pdx * 0.55, -0.42, 0.42);
      nodT = clamp(pdy * 0.45, -0.24, 0.4);
      tiltT = grabbed ? Math.sin(t / 140) * 0.08 : 0;
    } else if (mousing) {
      turnT = -0.34;
      nodT = 0.22;
      tiltT = 0;
    } else if (peeking) {
      turnT = peekDir * 0.24 + Math.sin(t / 2400) * 0.05;
      nodT = -0.04;
      tiltT = -peekDir * 0.08 + Math.sin(t / 2200) * 0.03;
    } else {
      // 站着时慢慢东张西望
      turnT = Math.sin(t / 2600) * 0.05 + Math.sin(t / 1900) * 0.32 * kE;
      nodT = -0.06 * kE;
      tiltT = grabbed ? Math.sin(t / 140) * 0.08 : Math.sin(t / 2300) * 0.07 * kE;
    }
    // 走路朝前看：按速度连续混入头部朝向，消除起步/停步切换瞬间的一顿
    const walkLook = smooth(0.03, 0.22, S.v) * gaitAmp;
    if (walkLook > 0.001 && !jumping && !petting && !looking && g.act !== "chase") {
      const walkTurn = -0.32 * Math.sign(S.yaw || 1);
      const walkNod = 0.04 + 0.03 * Math.sin(gaitPh * Math.PI * 4);
      turnT = mix(turnT, walkTurn, walkLook);
      nodT = mix(nodT, walkNod, walkLook);
      tiltT = mix(tiltT, 0, walkLook);
    }
    // 犯困渐睡：按 sleepE 连续过渡到趴睡头姿，彻底消除 0.5 阈值跳变
    if (sleepE > 0.001 && !jumping && !petting) {
      const sTurn = wlE * (S.yaw <= 0 ? 0.24 : -0.24);
      const sNod = mix(0.28, 0.12, wlE);
      const sTilt = mix(0.14, 0.08, wlE);
      turnT = mix(turnT, sTurn, sleepE);
      nodT = mix(nodT, sNod, sleepE);
      tiltT = mix(tiltT, sTilt, sleepE);
    }
    if (aiWaiting && kE < 0.35 && Math.abs(S.x) < 0.08) {
      if (t >= S.aiNextWaveAt) {
        S.waveAt = t;
        S.waveSide = "R";
        S.earAtR = t;
        S.aiNextWaveAt = t + 1180;
        mood?.act("smile", t);
      }
    } else if (!aiWaiting) {
      S.aiNextWaveAt = 0;
    }
    const wu = (t - S.waveAt) / 920;
    const waveGoal = wu >= 0 && wu < 1 && kE < 0.35 && !grabbed && !asleep ? 1 : 0;
    S.waveAmt += (waveGoal - S.waveAmt) * ease(waveGoal ? 16 : 9);
    if (S.waveAmt < 0.002 && !waveGoal) S.waveAmt = 0;

    if (tailFlickEnv > 0.01 && !jumping && !petting && g.act !== "chase") {
      turnT = mix(turnT, 0.46, tailFlickEnv);
      tiltT = mix(tiltT, -0.1, tailFlickEnv);
    }
    const etu = (t - S.earTiltAt) / 620;
    if (etu >= 0 && etu < 1 && !jumping && !grabbed) {
      tiltT += S.earTiltSide * Math.sin(Math.PI * etu) * 0.22;
    }
    if (S.waveAmt > 0.05 && !jumping && !petting) {
      const wsgn = S.waveSide === "L" ? -1 : 1;
      turnT = mix(turnT, wsgn * 0.14, S.waveAmt * 0.65);
      nodT = mix(nodT, -0.1, S.waveAmt * 0.7);
      tiltT = mix(tiltT, wsgn * 0.14, S.waveAmt * 0.7);
    }
    if (S.aiThinkAmt > 0.01 && !jumping && !petting && !shielding && kE < 0.35 && !aiWaiting && !aiCelebrating && ep.amt < 0.05) {
      turnT = mix(turnT, -0.07 + Math.sin(t / 2400) * 0.04, S.aiThinkAmt);
      nodT = mix(nodT, -0.08 + Math.sin(t / 1900) * 0.02, S.aiThinkAmt);
      tiltT = mix(tiltT, -0.10 + Math.sin(t / 2100) * 0.02, S.aiThinkAmt);
    }
    if (S.grumpy > 0.15 && !jumping && !petting && kE < 0.35) {
      tiltT += 0.06 * S.grumpy * Math.sin(t / 380);
    }
    if (S.strikeAmt > 0.03 && !jumping && !petting && kE < 0.35) {
      turnT = mix(turnT, 0.44 * S.strikeDir, S.strikeAmt);
      nodT = mix(nodT, -0.08, S.strikeAmt);
      tiltT = mix(tiltT, -0.14 * S.strikeDir + Math.sin(t / 130) * 0.04 * huffEnv, S.strikeAmt);
    }
    const shieldHead = shielding || S.shield > 0.08;
    if (state.turnDebug != null) { S.turn = state.turnDebug; S.turnV = 0; }
    else [S.turn, S.turnV] = damp(S.turn, S.turnV, turnT, shieldHead ? 14 : 6.8, dt);
    if (state.nodDebug != null) { S.nod = state.nodDebug; S.nodV = 0; }
    else [S.nod, S.nodV] = damp(S.nod, S.nodV, nodT, shieldHead ? 14 : 6.0, dt);
    if (state.tiltDebug != null) { S.tilt = state.tiltDebug; S.tiltV = 0; }
    else [S.tilt, S.tiltV] = damp(S.tilt, S.tiltV, tiltT, shieldHead ? 11 : 5.2, dt);
    head.rotation.set(S.nod, S.turn, S.tilt);
    famPos(famV, "HEAD", null, wl, ws);
    head.position.z = mix(HEAD_Z, famV.z, kE) - fwd * 0.5 + 0.08 * gaitAmp * strideK;
    // 迈步（走路、原地转身）时头略低一点：转到侧面那一下近处的耳尖最高，离窗口顶只剩一两个像素
    head.position.y = mix(HEAD_Y, famV.y, kE) + cur.lift + bob * 0.8 + breath * 0.018 - sleep * 0.14 * (1 - kE) - 0.06 * gaitAmp;
    const py = head.position.y;
    headFix.matrix.set(1, -sx, 0, sx * py, 0, 1, 0, 0, 0, -fwd, 1, fwd * py, 0, 0, 0, 1);
    headFix.matrixWorldNeedsUpdate = true;
    const rhythmEarPerk = (rhythmActive && !asleep ? 0.06 + rhythmBeat * 0.14 : peeking && !asleep ? 0.05 : 0) + ep.amt * (ep.waveAmt * 0.06 + ep.tapBeat * 0.05);
    const rhythmEarTilt = rhythmActive && !asleep ? rhythmSide * rhythmBeat * 0.08 : 0;
    const relax = sleep * 0.15 + S.pet * 0.2 - S.grab * 0.12 + 0.28 * S.grumpy + 0.16 * S.strikeAmt + 0.16 * S.shield - (aiWaiting || aiCelebrating ? 0.1 : 0) - rhythmEarPerk;
    const earBounce = (at) => {
      const u = (t - at) / 520;
      return u >= 0 && u < 1 ? Math.sin(u * Math.PI * 2.5) * (1 - u) * 0.36 : 0;
    };
    const huffTwitch = huffEnv * Math.sin(t / 45) * 0.08;
    ears[0].rotation.z = EAR_TILT + relax + earBounce(S.earAtL) + huffTwitch + rhythmEarTilt;
    ears[1].rotation.z = -EAR_TILT - relax - earBounce(S.earAtR) - huffTwitch + rhythmEarTilt;

    // 眼睛：眨眼、困了眯眼，闭上时只剩一道弯弯的线
    if (state.noBlink) S.blinkAt = t + 1e4; // 预览截图用：不眨眼，画面稳定
    if (t > S.blinkAt) {
      S.blinkUntil = t + 130;
      S.blinkAt = t + 2600 + Math.random() * 3000;
    }
    const waveHappy = S.waveAmt > 0.35 && !aiWaiting;
    const happy = (S.pet > 0.5 || jumping || aiCelebrating || waveHappy || tailFlickEnv > 0.45) && !(S.grumpy > 0.45 && !petting) && !shielding && S.shield < 0.25;
    const blinking = t < S.blinkUntil && !grabbed;
    if (mood) {
      face = mood.update(
        t,
        {
          asleep,
          drowsy: sleep > 0.15,
          idleMs: t - Math.max(lastKeyAt, state.lastMouse || -1e12),
          busy: petting || grabbed || S.v > 0.05 || S.waveAmt > 0.1 || S.aiThinkAmt > 0.1 || S.strikeAmt > 0.1 || aiCelebrating || g.act === "walk" || g.act === "chase" || g.act === "lick" || g.act === "stretch",
        },
        state.mouthDebug,
      );
    }
    const relaxLid = Math.max(0.42 * wl * kE, 0.45 * S.lickAmt);
    const lidT = Math.max(sleep, state.close || 0, (state.squint || 0) * 0.6, S.shield, blinking ? 1 : 0, petting || jumping ? 1 : 0, aiCelebrating ? 0.92 : 0, waveHappy ? S.waveAmt * 0.85 : 0, tailFlickEnv * 0.7, face.squint, relaxLid);
    S.lid += (lidT - S.lid) * (1 - Math.exp(-dt * (lidT > S.lid ? 34 : 16)));
    const gx = S.strikeAmt > 0.4 && !petting ? -0.75 * S.strikeDir : looking ? (lastSide === "L" ? -0.5 : 0.5) : ep.amt > 0.02 && !show ? clamp(ep.gazeX * 2.2 + (follow ? clamp(pdx * 0.45, -0.2, 0.2) : 0), -0.65, 0.65) : peeking && rhythmActive ? peekDir * 0.62 : follow ? clamp(pdx * 2.4, -1, 1) : peeking ? peekDir * 0.45 : mousing ? -0.8 : 0;
    const gy = looking ? 1 : ep.amt > 0.02 && !show ? clamp(ep.gazeY * 2.2 + (follow ? clamp(pdy * 0.45, -0.2, 0.2) : 0), -0.45, 0.45) : peeking && rhythmActive ? -0.06 + rhythmBeat * 0.12 : follow ? clamp(pdy * 2.4, -1, 1) : peeking ? -0.04 : mousing ? 1 : 0;
    S.gazeX += (gx - S.gazeX) * ease(9);
    S.gazeY += (gy - S.gazeY) * ease(9);
    // 眼睛比例对照官方 3D 正面（眼宽/脸宽 ≈ 0.22，两眼中心距/脸宽 ≈ 0.58，眼位偏下显萌）
    const ex = 0.415;
    const ey = -0.015;
    const er = 0.156;
    const iry = 0.194;
    const TURN = 0.0;
    const c = S.lid;
    const widen = (looking ? 1.2 : 1) * (1 + S.grab * 0.35);
    for (const e of eyes) {
      // 迪莫：睁眼时眼睛形状不变，眨眼由着色器里的眼皮线往下扫；完全闭上换成一道弧线（笑眼向上拱，睡眼向下弯）。
      const squeeze = (face.squeeze || 0) > 0.5 || S.shield > 0.45;
      const closed = c > 0.72 || (happy && c > 0.5) || (squeeze && c > 0.35);
      e.lid.visible = false;
      e.pupil.visible = false;
      if (closed) {
        e.iris.material = e.arc;
        e.arc.uniforms.uHappy.value = happy ? 1 : 0;
        e.arc.uniforms.uSqueeze.value = squeeze && !happy ? 1 : 0;
        const irisMode = squeeze && !happy ? "sq" : happy ? "hp" : "sl";
        if (e.irisKey !== irisMode) {
          e.irisKey = irisMode;
          if (irisMode === "sq") fillPatch(e.iris, e.s * ex, ey - iry * 0.1, er * 0.95, iry * 0.62, 0, 0.012);
          else if (irisMode === "hp") fillPatch(e.iris, e.s * ex, ey, er * 1.05, iry * 0.55, 0, 0.012);
          else fillPatch(e.iris, e.s * ex, ey - iry * 0.02, er * 0.95, iry * 0.5, 0, 0.012);
        }
        e.glint.visible = false;
        e.glint2.visible = false;
      } else {
        const k = 0.6 * smooth(0, 0.72, c);
        e.iris.material = e.open;
        e.open.uniforms.uLid.value = k;
        e.open.uniforms.uAngry.value = clamp(S.grumpy * (1 - S.pet), 0, 1);
        if (e.irisKey !== "op") {
          e.irisKey = "op";
          fillPatch(e.iris, e.s * ex, ey, er * EYE_K, iry * EYE_K, 0, 0.008);
        }
        const gKey = `${Math.round(S.gazeX * 160)},${Math.round(S.gazeY * 160)}`;
        if (gKey !== e.gazeKey) {
          e.gazeKey = gKey;
          const gx = e.s * ex + clamp(S.gazeX * er * 0.26, -er * 0.3, er * 0.3);
          const gy = ey + clamp(-S.gazeY * iry * 0.2, -iry * 0.25, iry * 0.2);
          // 统一左上方主光源高光（对照官方正面图：两只眼高光均偏左上，不再左右镜像显呆板）
          fillPatch(e.glint, gx - er * 0.26, gy + iry * 0.16, er * 0.24, er * 0.24, 0, 0.017);
          fillPatch(e.glint2, gx + er * 0.24, gy - iry * 0.46, er * 0.085, er * 0.085, 0, 0.017);
        }
        e.glint.visible = k < 0.3;
        e.glint2.visible = k < 0.75;
      }
    }

    // 嘴默认闭着；随机小表情叠加在上面，被摸头时开心地张开，被拎起来时惊讶地张一点，小生气时撇嘴。
    const rhythmMouth = rhythmActive && S.grumpy < 0.35 ? 0.10 + rhythmBeat * 0.14 : 0;
    const openT = S.shield > 0.35 ? 0 : Math.max(face.open, asleep ? 0 : Math.max(S.pet, S.grab * 0.7, jumping ? 0.55 : 0, aiCelebrating ? 0.65 : aiWaiting ? 0.22 : 0, S.waveAmt * 0.45, huffEnv * 0.32, rhythmMouth));
    const k = ease(state.mouthDebug ? 1000 : openT > (S.mouth || 0) ? 14 : 9);
    S.mouth = (S.mouth || 0) + (openT - (S.mouth || 0)) * k;
    S.mWide = (S.mWide ?? 1) + (mix(face.wide, 1.08, S.pet) - (S.mWide ?? 1)) * k;
    S.mTongue = (S.mTongue || 0) + (face.tongue - (S.mTongue || 0)) * k;
    const u = mouthParts.mouth.material.uniforms;
    u.uOpen.value = S.mouth;
    u.uWide.value = S.mWide;
    u.uTongue.value = S.mTongue;
    u.uTongueX.value = face.tongueX;
    u.uFrown.value = clamp(smooth(0.3, 0.92, S.grumpy) * (1 - S.pet), 0, 1);
  
    // 爪子
    const home = atHome();
    // 走动时护盾立即生效，等迪莫坐下才从头播放抬爪弧线。
    const raisePaws = shielding && kE < 0.35;
    S.pawShield += ((raisePaws ? 1 : 0) - S.pawShield) * ease(raisePaws ? 18 : 10);
    const coverEyes = S.pawShield > 0.03 && !grabbed;
    // 原有描边按模型尺寸缩放，额外这一像素让小窗也能看清两只爪子。
    const rimPixels = coverEyes ? smooth(0.12, 0.85, S.pawShield) : 0;
    coverRimNdc.value.set(2 * rimPixels / Math.max(1, viewW), 2 * rimPixels / Math.max(1, viewH));
    if (coverEyes || ep.amt > 0.01) cat.updateMatrixWorld(true);
    for (const side of ["L", "R"]) {
      const p = paws[side];
      const since = t - p.tapAt;
      // 身体因打字轻轻侧移时，锁定爪子落点对准键帽；极端双侧劈叉（同时摸鼠标+敲最右角键）时柔和限制臂展，避免橡皮长臂
      if (show && !shieldHold && p.worldX != null && (p.keys.size || since < STRIKE + 110)) {
        const rawX = toLocalX(p.worldX);
        const s = side === "L" ? -1 : 1;
        const maxReach = SHOULDER[side].x + s * 0.88;
        p.to.x = side === "R" ? Math.min(rawX, maxReach) : Math.max(rawX, maxReach);
      }
      if (show && !shieldHold && since < STRIKE) {
        if (since > 0 && p.tapAt >= state.checkTapSince) drewKeyTap = true;
        const k = 1 - Math.pow(1 - Math.min(1, since / 64), 3);
        p.pos.lerpVectors(p.from, p.to, k);
        const peak = Math.max(p.from.y, p.to.y + 0.6);
        p.pos.y = since < RISE ? mix(p.from.y, peak, since / RISE) : mix(peak, p.to.y - 0.03, ((since - RISE) / FALL) ** 2);
      } else {
        if (!p.landed) {
          p.landed = true;
          jolt = t;
        }
        if (show && !shieldHold && p.keys.size && S.strikeAmt < 0.35 && dbgMood !== "strike") {
          p.pos.x += (p.to.x - p.pos.x) * ease(30);
          p.pos.z += (p.to.z - p.pos.z) * ease(30);
          p.pos.y += (p.to.y - 0.04 - p.pos.y) * ease(30);
        } else if (!show || shieldHold || since > STRIKE + 110 || S.strikeAmt >= 0.35 || dbgMood === "strike") {
          if (side === "L" && reachForMouse && home) {
            goal.set(toLocalX(mouse.position.x), (0.3 - (state.mouseDown || t < S.mousePokeUntil ? 0.05 : 0)) / CAT_SCALE, toLocalZ(mouse.position.z) + 0.02);
            p.pos.lerp(goal, ease(16));
          } else if (S.grab > 0.05) {
            // 被拎起来：两只前爪缩到胸前晃悠
            goal.copy(HOVER[side]);
            goal.x *= 0.8;
            goal.y += 0.1 + Math.sin(t / 130 + (side === "L" ? 0 : 1.6)) * 0.05;
            p.pos.lerp(goal, ease(14));
          } else if (show && !shieldHold && hover && home) {
            goal.copy(HOVER[side]);
            goal.z += fwd * 0.6;
            p.pos.lerp(goal, ease(20));
            p.pos.y += Math.sin(t / 240 + (side === "L" ? 0 : 1.8)) * 0.004;
          } else {
            famPos(famV, "PAW", side, wl, ws).add(gaitOffset(side === "L" ? 0.25 : 0.75, gaitV));
            famV.y += tuck * 0.3;
            standPaw.lerpVectors(REST[side], famV, kE);
            if (coverEyes) {
              const s = side === "L" ? -1 : 1;
              goal.set(s * 0.37, 0.18 + Math.sin(t / 320 + s) * 0.014, HEAD_R[2] + 0.39);
              head.localToWorld(goal);
              cat.worldToLocal(goal);
              standPaw.lerp(goal, S.pawShield);
              standPaw.z += Math.sin(S.pawShield * Math.PI) * 0.28;
            } else if (side === "L" && S.lickAmt > 0.002) {
              // 舔爪：左前爪平滑抬到嘴边前方，柔和轻点节奏，起落丝滑无跳变
              goal.set(-0.22, 0.96 + Math.sin(t / 220) * 0.035, 1.04);
              standPaw.lerp(goal, S.lickAmt);
            }
            if (S.shield <= 0.03 && aiCelebrating && kE < 0.35 && !grabbed) {
              const s = side === "L" ? -1 : 1;
              goal.set(s * 0.54, 1.14 + Math.sin(t / 80 + s) * 0.08, 0.88);
              standPaw.lerp(goal, 0.95);
            } else if (S.shield <= 0.03 && side === S.waveSide && S.waveAmt > 0.003) {
              const s = side === "L" ? -1 : 1;
              goal.set(s * 0.54 + Math.sin(t / 62) * 0.13, 1.16 + Math.cos(t / 62) * 0.05, 0.95);
              standPaw.lerp(goal, S.waveAmt);
            } else if (S.shield <= 0.03 && side === "R" && S.aiThinkAmt > 0.003 && kE < 0.35 && !grabbed && S.strikeAmt < 0.05) {
              // 托腮思考安全位：右前爪轻收于下颌右下颊侧下方，完全露出右眼与瞳孔，与下颊保持自然呼吸间距
              goal.set(0.62, 1.00 + Math.sin(t / 1500) * 0.016, 0.92);
              standPaw.lerp(goal, S.aiThinkAmt);
            }
            if (S.shield <= 0.03 && S.strikeAmt > 0.003 && kE < 0.35 && !grabbed) {
              // 罢工抱胸抗议：双爪交叉收在胸前
              const s = side === "L" ? -1 : 1;
              goal.set(-s * 0.23, 0.77 + Math.sin(t / 160) * 0.02 * S.strikeAmt + huffEnv * 0.04, 0.90 + (side === "L" ? 0.05 : -0.02));
              standPaw.lerp(goal, S.strikeAmt);
            }
            if (S.shield <= 0.03 && !grabbed && !aiCelebrating && S.strikeAmt <= 0.03 && ep.amt > 0.02) {
              shoulderNow.copy(SHOULDER[side]);
              shoulderNow.x += sx * shoulderNow.y;
              shoulderNow.z += fwd * shoulderNow.y;
              shoulderNow.y = shoulderNow.y * squash + breath * 0.02;
              shoulderNow.lerp(famPos(famV, "SHOULDER", side, wl, ws), kE);
              shoulderNow.y += cur.lift + bob;
              ep.getPawTarget(side, cat, shoulderNow, peekPawGoal);
              standPaw.lerp(peekPawGoal, !show ? 1 : ep.amt);
            }
            const quick = state.standDebug != null || pd ? 1000 : S.shield > 0.05 ? 28 : ep.amt > 0.02 ? (ep.waveAmt > 0.05 ? 20 : 14) : S.strikeAmt > 0.1 ? 14 : aiCelebrating ? 26 : S.waveAmt > 0.05 ? 24 : jumping ? 35 : mix(8.5, 30, smooth(0.01, 0.22, gaitAmp));
            p.pos.lerp(standPaw, ease(quick));
          }
        }
      }
      shoulderNow.copy(SHOULDER[side]);
      shoulderNow.x += sx * shoulderNow.y;
      shoulderNow.z += fwd * shoulderNow.y;
      shoulderNow.y = shoulderNow.y * squash + breath * 0.02;
      shoulderNow.lerp(famPos(famV, "SHOULDER", side, wl, ws), kE);
      shoulderNow.y += cur.lift + bob;
      if (show && kE < 0.15 && !coverEyes && ep.amt < 0.05 && !aiCelebrating && S.waveAmt < 0.05 && S.aiThinkAmt < 0.05) {
        const pdxD = p.pos.x - shoulderNow.x;
        const pdyD = p.pos.y - shoulderNow.y;
        const pdzD = p.pos.z - shoulderNow.z;
        const plenD = Math.hypot(pdxD, pdyD, pdzD);
        const maxSitLen = 1.54;
        if (plenD > maxSitLen && plenD > 1e-5) {
          const k = maxSitLen / plenD;
          p.pos.set(shoulderNow.x + pdxD * k, shoulderNow.y + pdyD * k, shoulderNow.z + pdzD * k);
        }
      }
      legThick = 1 + 0.08 * kE;
      drawLimb(p, shoulderNow, kE * (1 - 0.75 * swingOf(side === "L" ? 0.25 : 0.75)), coverEyes);
    }
    // 高抬手（舔爪/抓举/罢工抱胸/输密码捂眼）时平滑降低胸口白毛领深度提拉，确保爪子清晰留在白毛前方
    {
      const sitW = 1 - kE;
      let maxLift = Math.max(S.strikeAmt, S.shield) * sitW;
      for (const side of ["L", "R"]) {
        const p = paws[side];
        const nearChest = 1 - smooth(0.42, 0.76, Math.abs(p.pos.x));
        const liftGoal = smooth(0.52, 0.9, p.pos.y) * nearChest * sitW;
        maxLift = Math.max(maxLift, liftGoal);
      }
      const baseLift = mix(0.18, 0.06, kE);
      const lift = mix(baseLift, 0.05, maxLift);
      collarMat.uniforms.uCollarLift.value = lift;
      wingSilMat.uniforms.uCollarLift.value = Math.max(0.02, lift - 0.02);
    }
    // 后腿只跟着站/坐变，不动时不用重算
    {
      const qk = Math.round(kE * 1e4);
      const qwl = Math.round(wl * 1e3);
      const qws = Math.round(ws * 1e3);
      const qgp = gaitAmp ? Math.round(gaitPh * 1e4) : 0;
      const qbob = Math.round(bob * 1e4);
      const qtuck = Math.round(tuck * 1e3);
      if (qk !== hk0 || qwl !== hk1 || qws !== hk2 || qgp !== hk3 || qbob !== hk4 || qtuck !== hk5) {
        hk0 = qk; hk1 = qwl; hk2 = qws; hk3 = qgp; hk4 = qbob; hk5 = qtuck;
        for (const leg of hindLegs) drawHind(leg, kE, wl, ws, gaitOffset(leg.s < 0 ? 0 : 0.5, gaitV), tuck, swingOf(leg.s < 0 ? 0 : 0.5));
      }
    }
    viewDebug(state.viewDebug);
    // 站起来、坐下、走动、趴下时轮廓变了：命中区域跟着重算（变化中最多每 0.25 秒一次，停稳后再算一次）
    {
      const q0 = Math.round(kE * 100);
      const q1 = Math.round(wl * kE * 100);
      const q2 = Math.round(ws * kE * 100);
      const q3 = Math.round(cat.position.x * 100);
      const q4 = Math.round(S.yaw * 100);
      const q5 = Math.round(jumpY * 100);
      if ((q0 !== ht0 || q1 !== ht1 || q2 !== ht2 || q3 !== ht3 || q4 !== ht4 || q5 !== ht5) && t - hitAt > 250) {
        ht0 = q0; ht1 = q1; ht2 = q2; ht3 = q3; ht4 = q4; ht5 = q5;
        hitAt = t;
        api.hit = computeHit();
        api.hitVersion++;
      }
    }

    // 迪莫光系精灵氛围特效：趴睡/熟睡飘浮星蓝金 Zzz（熟睡吹温和泡泡），伸懒腰/追尾/舔爪/摸头/庆祝飘浮光系星芒光尘
    const fxBlocked = grabbed || shielding || S.strikeAmt > 0.25 || ep.amt > 0.12 || !!state.viewDebug;
    const dimoSleepFx = fxBlocked ? 0 : asleep ? 1 : ((g.act === "lie" || (pd?.lie ?? 0) > 0.55) && wl * kE > 0.55 && !follow ? 0.85 : 0);
    const dimoSnoreFx = fxBlocked ? 0 : (asleep && sleep > 0.55 ? 1 : 0);
    const dimoMoodFx = fxBlocked || asleep || dimoSleepFx > 0.25
      ? 0
      : clamp(
          (ws * kE > 0.25 ? ws * kE : 0) +
            (g.act === "chase" ? Math.max(0.65, S.chase) : 0) +
            (S.lickAmt > 0.35 ? S.lickAmt * 0.8 : 0) +
            (petting ? 0.85 : 0) +
            (aiCelebrating ? 0.95 : 0) +
            (jumping ? 0.8 : 0),
          0,
          1,
        );
    const dimoThinkFx = fxBlocked || asleep || dimoSleepFx > 0.25 ? 0 : S.aiThinkAmt;
    head.getWorldPosition(vfxAnchor);
    const vfxRes = ipVfx.update({
      anchor: vfxAnchor,
      sleepAmt: dimoSleepFx,
      snoreAmt: dimoSnoreFx,
      moodAmt: dimoMoodFx,
      thinkAmt: dimoThinkFx,
      offsetX: 0.64,
      offsetY: 0.78,
      haloX: 1.12,
      haloY: 0.42,
      driftX: 0.42,
      driftY: 0.54,
      t,
      phase: S.phase,
      dt,
    });
    dimoAnimating =
      Math.abs(S.kV) > 0.01 ||
      Math.abs(S.lieV) > 0.01 ||
      Math.abs(S.stretchV) > 0.01 ||
      Math.abs(S.yawV) > 0.02 ||
      S.v > 0.015 ||
      S.gaitAmp > 0.02 ||
      g.act === "chase" ||
      g.act === "stretch" ||
      S.lickAmt > 0.02 ||
      jumping ||
      (su >= 0 && su < 1) ||
      vfxRes.animating;

    themeCtrl.update(t * 0.001);
    const dbgHideBoard = state.viewDebug?.board === false;
    kbReveal.apply(show && !dbgHideBoard, dt, dbgHideBoard);
    edgePeek.measurePeekFace(state);
    renderer.render(scene, camera);
    kbReveal.restore();
    return drewKeyTap;
  }

  // 预览页专用：转动整只迪莫、换个机位看（对照官方模型的正、侧、背面图），可以藏起键盘鼠标。
  const camHome = { pos: camera.position.clone(), look: V(0, 1.32, 0) };
  function viewDebug(v) {
    if (!v) return;
    cat.rotation.y = v.yaw || 0;
    if (v.board === false) {
      board.visible = false;
      mouse.visible = false;
    }
    if (v.elev != null) {
      const target = V(0, v.ty ?? 1.1, CAT_Z + (v.tz ?? -0.2));
      const d = v.dist ?? 8.7;
      camera.position.set(target.x, target.y + d * Math.sin(v.elev), target.z + d * Math.cos(v.elev));
      camera.lookAt(target);
    } else {
      camera.position.copy(camHome.pos);
      camera.lookAt(camHome.look);
    }
  }

  let ht0 = NaN, ht1 = NaN, ht2 = NaN, ht3 = NaN, ht4 = NaN, ht5 = NaN;
  let hk0 = NaN, hk1 = NaN, hk2 = NaN, hk3 = NaN, hk4 = NaN, hk5 = NaN;
  let hitAt = 0;
  let mouseSeen = -1e12;
  let workMouseAt = -1e12;
  let deskRect = null;
  const hitCam = new THREE.PerspectiveCamera(31, 560 / 520, 0.1, 60);
  const hitBox = new THREE.Box3();
  const hitSubBox = new THREE.Box3();
  const hitQ = V(0, 0, 0);
  // 迪莫的命中区域：按基准窗口 560×520 把头、身体、耳朵、尾巴和桌面投影出来。小黑沿用 Rust 里的默认值。
  function computeHit() {
    scene.updateMatrixWorld(true);
    hitCam.position.copy(camera.position);
    hitCam.quaternion.copy(camera.quaternion);
    hitCam.updateMatrixWorld(true);
    const rectOf = (...objs) => {
      hitBox.makeEmpty();
      for (const o of objs) hitBox.union(hitSubBox.setFromObject(o, true));
      let x0 = 1e9;
      let y0 = 1e9;
      let x1 = -1e9;
      let y1 = -1e9;
      for (let i = 0; i < 8; i++) {
        hitQ.set(i & 1 ? hitBox.max.x : hitBox.min.x, i & 2 ? hitBox.max.y : hitBox.min.y, i & 4 ? hitBox.max.z : hitBox.min.z).project(hitCam);
        const px = (hitQ.x + 1) * 280;
        const py = (1 - hitQ.y) * 260;
        x0 = Math.min(x0, px);
        x1 = Math.max(x1, px);
        y0 = Math.min(y0, py);
        y1 = Math.max(y1, py);
      }
      return [Math.max(0, x0 - 3), Math.max(0, y0 - 3), Math.min(560, x1 + 3), Math.min(520, y1 + 3)];
    };
    const ell = ([x0, y0, x1, y1], k = 1) => [(x0 + x1) / 2, (y0 + y1) / 2, ((x1 - x0) / 2) * k, ((y1 - y0) / 2) * k];
    return {
      ellipses: [ell(rectOf(headBall)), ell(rectOf(torso, ...hindLegs.map((g) => g.foot)), 0.96)],
      // 键盘鼠标不动，只算一次
      rects: [rectOf(ears[0]), rectOf(ears[1]), rectOf(tailGroup), (deskRect ??= rectOf(board, mouse))].map((r) => r.map((v) => Math.round(v))),
    };
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    ipVfx.dispose();
    themeCtrl.dispose();
    scene.traverse((o) => {
      o.geometry?.dispose?.();
      const list = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of list) {
        m.map?.dispose?.();
        m.dispose();
      }
    });
    renderer.dispose();
    renderer.forceContextLoss?.();
  }
  resize();
  // 按点击部位触发专属互动动作：耳朵轻抖歪头 / 尾巴甩动回眸 / 爪子击掌挥手 / 身子蹦跳或连击 360° 转圈 / 敲键鼠
  function poke(part = "body", side = 0, combo = 1) {
    const t = performance.now();
    S.ep = null;
    S.nextEpAt = Math.max(S.nextEpAt, t + 8000);
    S.pokedAt = t;
    if (part === "ear") {
      if (side < 0) S.earAtL = t;
      else S.earAtR = t;
      S.earTiltAt = t;
      S.earTiltSide = side < 0 ? -1 : 1;
      mood.act(combo >= 2 ? "pout" : "smile", t);
      return;
    }
    if (part === "tail") {
      S.tailFlickAt = t;
      mood.act(combo >= 2 ? "grin" : "chatter", t);
      return;
    }
    if (part === "paw") {
      S.waveAt = t;
      S.waveSide = side < 0 ? "L" : "R";
      mood.act("grin", t);
      return;
    }
    if (part === "desk") {
      const pool = ["a", "s", "d", "f", "j", "k", "l", "space", "ret"];
      const key = pool[Math.floor(Math.random() * pool.length)];
      press(key);
      setTimeout(() => release(key), 120);
      mood.act("hum", t);
      return;
    }
    if (part === "mouse") {
      S.mousePokeUntil = t + 420;
      mood.act("smile", t);
      return;
    }
    if (part === "head") {
      S.strikeUntil = 0;
      S.annoy = Math.max(0, S.annoy - 0.55);
      S.strikeCooldown = Math.max(S.strikeCooldown, t + 14000);
      if (combo >= 2) S.tailFlickAt = t;
      mood.act(combo >= 2 ? "grin" : "smile", t);
      return;
    }
    if (t - S.jumpAt < JUMP_MS) return;
    S.jumpAt = t + (S.lie > 0.3 ? 420 : 0);
    if (combo >= 2) {
      S.spinAt = S.jumpAt;
      S.spinDir = combo % 2 ? 1 : -1;
    }
    mood.act("grin", t);
  }
  const api = {
    id: "dimo",
    visiblePetBounds: edgePeek.visiblePetBounds, visibleHeadBounds: edgePeek.visibleHeadBounds,
    peekFaceBounds: edgePeek.peekFaceBounds,
    tier: initialTier,
    setQuality,
    stats: () => ({
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      dpr: renderer.getPixelRatio(),
      tier: curTier,
    }),
    dispose,
    resize,
    frame,
    press,
    release,
    isMousing,
    hitTest,
    headPoint,
    pawPoint,
    poke,
    isAnimating: () => dimoAnimating,
    setTheme: (raw) => themeCtrl.apply(raw),
    getTheme: () => themeCtrl.get(),
    moodState: () => ({ annoy: +S.annoy.toFixed(2), grumpy: +S.grumpy.toFixed(2), strike: +S.strikeAmt.toFixed(2), dir: S.strikeDir }),
    hitVersion: 0,
  };
  // 预览、时间线测试用：看内部状态、直接演某一段小剧场
  api.debug = {
    state: () => ({ k: S.k, lie: S.lie, stretch: S.stretch, lickAmt: S.lickAmt, x: S.x, yaw: S.yaw, v: S.v, annoy: +S.annoy.toFixed(2), grumpy: +S.grumpy.toFixed(2), strike: +S.strikeAmt.toFixed(2), act: S.ep ? `${S.ep.kind}:${S.ep.i}/${S.ep.steps.length}` : null }),
    episode: (steps) => startEpisode(steps, performance.now()),
    pickEpisode,
  };
  api.hit = computeHit();
  return api;
}
