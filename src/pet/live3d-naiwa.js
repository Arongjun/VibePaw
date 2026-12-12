// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 皮肤「圣诞奶娃」(Santa Naiwa)：按奶娃裸身标准解剖基准图全新雕塑的 3D 桌面键盘宠（替换旧版帽兜娃娃 doll）。
 *
 * 奶娃本体（严格对照基准图 1）：
 * - 无缝一体的明黄保龄球 / 水滴梨形身躯：圆润窄顶小头顺滑过渡到圆滚溜肩与大圆肚，无脖颈折痕、无吻部、无鼻子、无耳朵、无尾巴；
 * - 正面柔和羽化边缘的大奶白椭圆肚皮；头顶两侧微凸的春绿瞳环大圆球眼 + 亮黑大瞳仁 + 白高光；两眼下方一条淡定水平细嘴线；
 * - 双渐变四肢：明黄手臂在手腕处渐变为深橄榄棕三趾小短爪（含小拇指），明黄长腿在脚踝处渐变为深橄榄棕外八扁平三趾蹼脚。
 * 圣诞装扮（对照目标图 2，叠穿在标准奶娃本体之上）：
 * - 向画面右侧自然垂落的圣诞红绒帽 + 厚奶白羊羔绒帽檐 + 大号白绒球；细嘴线下方蓬松波浪云朵奶白小胡子；
 * - 敞怀厚白毛边红绒外套（厚白翻领 / 前襟弧形绒边 / 下摆与袖口绒边）完整露出大奶白圆肚皮；
 * - 深棕黑光面皮带 + 立体圆角金色方扣；左后肩斜背红绒大礼物袋（奶白红结 + 苔绿金结两个小礼盒）。
 *
 * 几何管线：一体身躯 / 外套 / 胡子 / 小手 / 脚掌 / 礼物袋均为 SDF Surface Nets 有机曲面（拉普拉斯柔化 + SDF 牛顿回投 + 凹槽 AO）；
 * 双臂为逐帧求解的三次贝塞尔柔软袖管（平行传输标架，零扭转零翻面），腿为逐帧求解的柔软腿管。
 * 所有姿态目标与臂曲线求解均为纯函数导出，与 tests/naiwa-sculpt.test.mjs 共用同一套数学。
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

/* ==================== 配色 ==================== */
export const NAIWA_PALETTE = Object.freeze({
  skin: "#FFD43B",
  belly: "#F4E6CE",
  iris: "#6EC144",
  irisLight: "#83C45B",
  pawDeep: "#5E4D31",
  paw: "#7A6847",
  hat: "#C82828",
  coat: "#C82828",
  fur: "#FAF3E8",
  beard: "#F6EFE4",
  belt: "#2A2320",
  buckle: "#D9A438",
  giftCream: "#F7EBD5",
  giftMoss: "#6B8E3D",
  christmasRed: "#C83E32",
  snowPaper: "#FDF6F0",
});

// 暖圣诞机械键盘：暖雪奶油纸键帽 + 暖圣诞红功能键 + 暖松绿点缀键 + 暖金敲击高亮
const KB_PAL = Object.freeze({
  board: "#7a2a20",
  deck: "#f3e4d2",
  key: "#fdf6f0",
  mod: "#c83e32",
  accent: "#3f7a4e",
  hit: "#d9a438",
});

/* ==================== 舞台布局 ==================== */
const UNIT = 0.172;
const Z0 = 0.30;
const DESK_DX = 0.24;
// 奶娃是高挑的保龄球体型：键盘置于“隐形桌面”高度，让短臂自然够到键位（双脚仍稳稳落在地面）
const KB_Y = 0.45;
const KEY_TOP = KB_Y + 0.11;
const PET_SCALE = 1.00;
const PET_Z = -0.26;

export const NAIWA_LAYOUT = Object.freeze({
  unit: UNIT,
  z0: Z0,
  deskDx: DESK_DX,
  kbY: KB_Y,
  keyTop: KEY_TOP,
  petScale: PET_SCALE,
  petZ: PET_Z,
  boardW: 15.2 * UNIT + 0.24,
  boardD: 5 * UNIT + 0.24,
  mouseGap: 0.22,
});

const ROWS = [
  [["`", 1], ["1", 1], ["2", 1], ["3", 1], ["4", 1], ["5", 1], ["6", 1], ["7", 1], ["8", 1], ["9", 1], ["0", 1], ["-", 1], ["=", 1], ["del", 2]],
  [["tab", 1.5], ["q", 1], ["w", 1], ["e", 1], ["r", 1], ["t", 1], ["y", 1], ["u", 1], ["i", 1], ["o", 1], ["p", 1], ["[", 1], ["]", 1], ["\\", 1.5]],
  [["caps", 1.75], ["a", 1], ["s", 1], ["d", 1], ["f", 1], ["g", 1], ["h", 1], ["j", 1], ["k", 1], ["l", 1], [";", 1], ["'", 1], ["ret", 2.25]],
  [["shift", 2.25], ["z", 1], ["x", 1], ["c", 1], ["v", 1], ["b", 1], ["n", 1], ["m", 1], [",", 1], [".", 1], ["/", 1], ["shift", 2.75]],
  [["ctrl", 1.25], ["alt", 1.25], ["cmd", 1.25], ["space", 6.75], ["cmd", 1.25], ["alt", 1.25], ["ctrl", 1.25]],
];
const SHOW = { "`": "`", del: "⌫", tab: "tab", caps: "caps", ret: "⏎", shift: "⇧", ctrl: "ctrl", alt: "alt", cmd: "⌘", space: "" };
// 手臂分工按屏幕方位："L" = 屏幕左侧手臂（-x，同时负责左侧小鼠标），"R" = 屏幕右侧手臂（+x，背礼物袋一侧）

/* ==================== 数学工具 ==================== */
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
function sminPoly(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * h * k * (1 / 6);
}
function smaxPoly(a, b, k) {
  return -sminPoly(-a, -b, k);
}
function sdEllipsoid(x, y, z, cx, cy, cz, rx, ry, rz) {
  const ex = (x - cx) / rx;
  const ey = (y - cy) / ry;
  const ez = (z - cz) / rz;
  const k0 = Math.hypot(ex, ey, ez);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(ex / rx, ey / ry, ez / rz);
  return (k0 * (k0 - 1.0)) / k1;
}
function sdCapsule(x, y, z, ax, ay, az, bx, by, bz, ra, rb) {
  const pax = x - ax, pay = y - ay, paz = z - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const h = clamp((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz + 1e-9), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - mix(ra, rb, h);
}

/* ==================== 奶娃一体身躯解剖（严格按裸身标准基准图标定） ==================== */
// 竖向轮廓半径剖面（y, r）：保龄球 / 水滴梨形——窄圆小头 → 圆滚溜肩 → 大圆肚 → 圆润下摆收底（全身高 2.20）
const PROFILE = [
  [0.440, 0.000], [0.452, 0.150], [0.480, 0.262], [0.520, 0.338], [0.580, 0.405], [0.680, 0.462],
  [0.820, 0.508], [0.980, 0.538], [1.130, 0.546], [1.300, 0.528], [1.480, 0.478], [1.640, 0.400],
  [1.790, 0.318], [1.920, 0.258], [2.030, 0.222], [2.100, 0.182], [2.150, 0.132], [2.183, 0.074], [2.200, 0.000],
];
const PROFILE_M = (() => {
  // Fritsch–Carlson 单调三次插值切线，保证轮廓零过冲零凹陷
  const n = PROFILE.length;
  const d = [];
  const m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((PROFILE[i + 1][1] - PROFILE[i][1]) / (PROFILE[i + 1][0] - PROFILE[i][0]));
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else m[i] = (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]) * 0.5 + (d[i - 1] + d[i]) * 0.25;
  }
  return m;
})();
export const NAIWA_BODY = Object.freeze({ bottomY: PROFILE[0][0], topY: PROFILE[PROFILE.length - 1][0] });

/** 身躯在高度 y 处的横向半径（x 方向）。 */
export function evalNaiwaProfile(y) {
  if (y <= PROFILE[0][0] || y >= PROFILE[PROFILE.length - 1][0]) return 0;
  let i = 0;
  while (i < PROFILE.length - 2 && y > PROFILE[i + 1][0]) i++;
  const [y0, r0] = PROFILE[i];
  const [y1, r1] = PROFILE[i + 1];
  const h = y1 - y0;
  const t = (y - y0) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return Math.max(0, (2 * t3 - 3 * t2 + 1) * r0 + (t3 - 2 * t2 + t) * h * PROFILE_M[i] + (-2 * t3 + 3 * t2) * r1 + (t3 - t2) * h * PROFILE_M[i + 1]);
}

/** 截面前后厚度系数（身体略扁、小头更圆）。 */
export function evalNaiwaDepth(y) {
  return mix(0.86, 0.96, smooth(1.62, 2.02, y));
}

// 精确二维剖面距离：沿 (rho, y) 平面采样折线求距离，确保 SDF 平滑可靠
const PROFILE_PTS = (() => {
  const pts = [];
  const N = 220;
  for (let i = 0; i <= N; i++) {
    const y = mix(NAIWA_BODY.bottomY, NAIWA_BODY.topY, i / N);
    pts.push([evalNaiwaProfile(y), y]);
  }
  // 两端沿 rho=0 轴闭合
  return pts;
})();

function profileDistanceExact(rho, y) {
  let best = 1e9;
  for (let i = 0; i < PROFILE_PTS.length - 1; i++) {
    const [ax, ay] = PROFILE_PTS[i];
    const [bx, by] = PROFILE_PTS[i + 1];
    const ex = bx - ax, ey = by - ay;
    const h = clamp(((rho - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey + 1e-12), 0, 1);
    const dx = rho - ax - ex * h;
    const dy = y - ay - ey * h;
    const d2 = dx * dx + dy * dy;
    if (d2 < best) best = d2;
  }
  const inside = y > NAIWA_BODY.bottomY && y < NAIWA_BODY.topY && rho < evalNaiwaProfile(y);
  return inside ? -Math.sqrt(best) : Math.sqrt(best);
}

// 剖面距离场预计算网格（双线性插值，构建期 O(1) 查询；网格外退回精确计算）
const PD = (() => {
  const nr = 150, ny = 300;
  const r0 = 0, r1 = 0.90, y0 = 0.30, y1 = 2.34;
  const g = new Float32Array((nr + 1) * (ny + 1));
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nr; i++) g[j * (nr + 1) + i] = profileDistanceExact(r0 + ((r1 - r0) * i) / nr, y0 + ((y1 - y0) * j) / ny);
  }
  return { nr, ny, r0, r1, y0, y1, g };
})();

function profileDistance2D(rho, y) {
  const { nr, ny, r0, r1, y0, y1, g } = PD;
  if (rho < r0 || rho >= r1 || y < y0 || y >= y1) return profileDistanceExact(rho, y);
  const fx = ((rho - r0) / (r1 - r0)) * nr;
  const fy = ((y - y0) / (y1 - y0)) * ny;
  const i = Math.floor(fx), j = Math.floor(fy);
  const u = fx - i, v = fy - j;
  const k = j * (nr + 1) + i;
  return mix(mix(g[k], g[k + 1], u), mix(g[k + nr + 1], g[k + nr + 2], u), v);
}

// 正面柔和鼓出的大圆肚（与身躯平滑融合，无硬边）
export const NAIWA_BELLY = Object.freeze({ cx: 0, cy: 1.110, cz: 0.150, rx: 0.420, ry: 0.430, rz: 0.380, k: 0.080 });
// 奶白椭圆肚皮色块（正面投影，柔和羽化边缘）
export const NAIWA_BELLY_PATCH = Object.freeze({ cy: 1.170, rx: 0.400, ry: 0.540, feather: 0.05 });

function evalBodyBaseSDF(x, y, z) {
  const k = evalNaiwaDepth(y);
  const rho = Math.hypot(x, z / k);
  return profileDistance2D(rho, y) * mix(1, k, 0.5);
}

/** 奶娃一体身躯 SDF（身体局部坐标，地面 y=0，面朝 +z）。 */
export function evalNaiwaBodySDF(x, y, z) {
  const base = evalBodyBaseSDF(x, y, z);
  const b = NAIWA_BELLY;
  const belly = sdEllipsoid(x, y, z, b.cx, b.cy, b.cz, b.rx, b.ry, b.rz);
  return sminPoly(base, belly, b.k);
}

/* ==================== 圣诞外套（身躯外偏移厚绒壳，敞怀拱形开口） ==================== */
export const NAIWA_COAT = Object.freeze({
  thick: 0.046,
  collarY: 1.640,
  hemY: 0.560,
  openCy: 1.260,
  openRx: 0.330,
  openRy: 0.500,
  beltY: 0.930,
  beltH: 0.088,
  trimR: 0.040,
  collarR: 0.072,
  hemR: 0.058,
});

function coatRegionSDF(x, y, z) {
  const c = NAIWA_COAT;
  const top = y - c.collarY;
  const bottom = c.hemY - y;
  const ex = x / c.openRx;
  const ey = (y - c.openCy) / c.openRy;
  const openEll = (Math.hypot(ex, ey) - 1) * Math.min(c.openRx, c.openRy);
  // 敞怀开口只在皮带以上（皮带以下前襟合拢，正中一道竖向绒边直达下摆）
  const opening = smaxPoly(smaxPoly(openEll, 0.06 - z, 0.03), c.beltY - 0.020 - y, 0.02);
  return smaxPoly(smaxPoly(top, bottom, 0.02), -opening, 0.035);
}

// 圆润羊羔绒溜肩：在袖根枢轴处融入一颗与袖管等径的柔软肩球（与外套平滑融合），
// 任意抬臂方向的袖管都从肩球上切向长出，消除袖身与衣身交界的生硬隆起棱线
export const NAIWA_SHOULDER_CAP = Object.freeze({ r: 0.124, k: 0.085 });

export function evalNaiwaCoatSDF(x, y, z) {
  let d = smaxPoly(evalNaiwaBodySDF(x, y, z) - NAIWA_COAT.thick, coatRegionSDF(x, y, z), 0.022);
  for (const s of [-1, 1]) {
    const cap = Math.hypot(x - s * NAIWA_ARM.shoulderX, y - NAIWA_ARM.shoulderY, z - NAIWA_ARM.shoulderZ) - NAIWA_SHOULDER_CAP.r;
    d = sminPoly(d, cap, NAIWA_SHOULDER_CAP.k);
  }
  return d;
}

/** 敞怀开口是否包含给定正面投影点（测试 / 着色复用）。 */
export function isInNaiwaCoatOpening(x, y) {
  const c = NAIWA_COAT;
  const ex = x / c.openRx;
  const ey = (y - c.openCy) / c.openRy;
  return ex * ex + ey * ey < 1 && y > c.beltY - 0.02;
}

/**
 * 袖管贴身融合权重与外套外表面法线（绑定空间，解析近似：旋转体剖面 + 肩球）。
 * 袖管表面越贴近外套表面（距离 < 0.07），法线越平滑地融合为外套法线（最高 85%）。
 */
export function evalNaiwaContactBlend(p, outN) {
  const k = evalNaiwaDepth(p.y);
  const rho = Math.hypot(p.x, p.z / k) || 1e-6;
  const r = evalNaiwaProfile(p.y) + NAIWA_COAT.thick;
  let d = (rho - r) * 0.92;
  const dr = (evalNaiwaProfile(p.y + 0.01) - evalNaiwaProfile(p.y - 0.01)) / 0.02;
  outN.set(p.x / rho, -dr, p.z / k / rho / k).normalize();
  // 肩球区域：以肩球表面为准（圆润溜肩）
  const s = p.x >= 0 ? 1 : -1;
  const cx = p.x - s * NAIWA_ARM.shoulderX, cy = p.y - NAIWA_ARM.shoulderY, cz = p.z - NAIWA_ARM.shoulderZ;
  const dc = Math.hypot(cx, cy, cz);
  const dCap = dc - NAIWA_SHOULDER_CAP.r;
  if (dCap < d) {
    const wc = smooth(0.05, -0.02, dCap - d);
    d = dCap;
    if (dc > 1e-6) outN.lerp(V(cx / dc, cy / dc, cz / dc), wc).normalize();
  }
  return (1 - smooth(-0.005, 0.07, d)) * 0.85;
}

/** 沿正前方射线求外表面 z（任意 SDF）。 */
function frontZ(sdf, x, y, zMax = 1.2) {
  let lo = 0;
  let hi = zMax;
  if (sdf(x, y, lo) > 0) return 0;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) * 0.5;
    if (sdf(x, y, m) < 0) lo = m;
    else hi = m;
  }
  return (lo + hi) * 0.5;
}

export function evalNaiwaBodyFrontZ(x, y) {
  return frontZ(evalNaiwaBodySDF, x, y);
}

function sdfGrad(sdf, x, y, z, out) {
  const e = 0.002;
  out.set(
    sdf(x + e, y, z) - sdf(x - e, y, z),
    sdf(x, y + e, z) - sdf(x, y - e, z),
    sdf(x, y, z + e) - sdf(x, y, z - e),
  );
  return out.normalize();
}

/* ==================== 五官（头部窄顶两侧微凸大圆眼 + 淡定细嘴线，无鼻子、无吻部） ==================== */
export const NAIWA_EYE = Object.freeze({ x: 0.162, y: 2.000, r: 0.074, sink: 0.030, faceFwd: 0.55 });
export const NAIWA_MOUTH = Object.freeze({ y: 1.912, halfW: 0.072 });

/** 眼球中心与朝向（身体局部坐标）。 */
export function evalNaiwaEyePose(side) {
  const x = side * NAIWA_EYE.x;
  const y = NAIWA_EYE.y;
  const z = evalNaiwaBodyFrontZ(x, y);
  const n = sdfGrad(evalNaiwaBodySDF, x, y, z, V());
  const look = n.clone().lerp(V(side * 0.22, 0.04, 1).normalize(), NAIWA_EYE.faceFwd).normalize();
  return {
    x: x - n.x * NAIWA_EYE.sink,
    y: y - n.y * NAIWA_EYE.sink,
    z: z - n.z * NAIWA_EYE.sink,
    nx: look.x,
    ny: look.y,
    nz: look.z,
    quat: new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), look),
  };
}

/* ==================== 胡子：细嘴线下方蓬松波浪云朵（5 瓣 + 下垂小尖瓣） ==================== */
export const NAIWA_BEARD_LOBES = Object.freeze([
  Object.freeze({ x: 0.000, y: 1.858, rx: 0.098, ry: 0.060, rz: 0.070 }),
  Object.freeze({ x: -0.112, y: 1.835, rx: 0.084, ry: 0.070, rz: 0.070 }),
  Object.freeze({ x: 0.112, y: 1.835, rx: 0.084, ry: 0.070, rz: 0.070 }),
  Object.freeze({ x: -0.062, y: 1.752, rx: 0.080, ry: 0.072, rz: 0.068 }),
  Object.freeze({ x: 0.062, y: 1.752, rx: 0.080, ry: 0.072, rz: 0.068 }),
  Object.freeze({ x: 0.000, y: 1.690, rx: 0.064, ry: 0.060, rz: 0.058 }),
]);
// 每瓣中心 z = 该处身躯正面表面 z + 少量外凸（背面深埋下颌，绝不浮空）
const BEARD_CENTERS = NAIWA_BEARD_LOBES.map((l) => ({ ...l, z: evalNaiwaBodyFrontZ(l.x, l.y) + l.rz * 0.18 }));

export function evalNaiwaBeardSDF(x, y, z) {
  let d = 1e9;
  for (const l of BEARD_CENTERS) {
    const e = sdEllipsoid(x, y, z, l.x, l.y, l.z, l.rx, l.ry, l.rz);
    d = d > 1e8 ? e : sminPoly(d, e, 0.036);
  }
  return d;
}

/* ==================== 圣诞红绒帽 ==================== */
// 帽子局部坐标以帽檐圈中心为原点：厚实奶白帽檐整圈全宽包住圆头顶（紧贴绿环大眼上方，不露光脑门），
// 帽冠兜住整个头顶后再自然向画面右侧垂落；整体仅以帽檐中心为枢轴做微幅右倾 + 前沿微抬
export const NAIWA_HAT = Object.freeze({
  brimY: 2.166,
  brimR: 0.244,
  brimRz: 0.234,
  brimTube: 0.078,
  tiltZ: -0.045,
  tiltX: -0.100,
  pomR: 0.100,
  tail: Object.freeze([
    Object.freeze([0.000, 0.000, 0.000]),
    Object.freeze([0.012, 0.300, -0.020]),
    Object.freeze([0.310, 0.500, -0.050]),
    Object.freeze([0.490, 0.085, -0.090]),
  ]),
});

const HAT_EULER = new THREE.Euler(NAIWA_HAT.tiltX, 0, NAIWA_HAT.tiltZ);

/** 帽子局部 → 身体局部（引擎挂点与单测共用同一变换）。 */
export function naiwaHatToBody(p, out = V()) {
  return out.copy(p).applyEuler(HAT_EULER).add(V(0, NAIWA_HAT.brimY, 0));
}

/** 身体局部 → 帽子局部。 */
export function naiwaBodyToHat(p, out = V()) {
  const q = new THREE.Quaternion().setFromEuler(HAT_EULER).invert();
  return out.copy(p).sub(V(0, NAIWA_HAT.brimY, 0)).applyQuaternion(q);
}

/** 帽冠扫掠管在参数 u 处的截面半径（底座半径略小于帽檐圈中心半径，完全藏入厚绒帽檐内）。 */
export function evalNaiwaHatConeRadius(u) {
  return mix(NAIWA_HAT.brimRz - 0.008, 0.036, Math.pow(u, 0.82));
}

export function evalNaiwaHatCurve(t, out = V()) {
  const P = NAIWA_HAT.tail;
  const mt = 1 - t;
  const a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
  return out.set(
    a * P[0][0] + b * P[1][0] + c * P[2][0] + d * P[3][0],
    a * P[0][1] + b * P[1][1] + c * P[2][1] + d * P[3][1],
    a * P[0][2] + b * P[1][2] + c * P[2][2] + d * P[3][2],
  );
}

/* ==================== 三趾小短爪（含小拇指）/ 外八扁平三趾蹼脚 ==================== */
// 手部局部坐标：+y 指尖方向，+z 手背朝外（掌心朝 -z），x 为三趾横向排布
const HAND_TOES = Object.freeze([
  Object.freeze({ x: -0.048, y: 0.132, z: 0.004, r: 0.029 }),
  Object.freeze({ x: 0.000, y: 0.150, z: 0.006, r: 0.031 }),
  Object.freeze({ x: 0.048, y: 0.132, z: 0.004, r: 0.029 }),
]);

export function evalNaiwaHandSDF(x, y, z) {
  const palm = sdEllipsoid(x, y, z, 0, 0.050, 0, 0.076, 0.066, 0.048);
  const wrist = sdCapsule(x, y, z, 0, -0.020, 0, 0, 0.040, 0, 0.066, 0.068);
  let d = sminPoly(palm, wrist, 0.030);
  for (const t of HAND_TOES) {
    const toe = sdCapsule(x, y, z, t.x * 0.55, 0.075, t.z, t.x, t.y, t.z, t.r * 1.10, t.r);
    d = sminPoly(d, toe, 0.011);
  }
  // 可爱小拇指（内侧小鼓包）
  const thumb = sdCapsule(x, y, z, -0.060, 0.030, -0.020, -0.090, 0.068, -0.030, 0.026, 0.022);
  d = sminPoly(d, thumb, 0.014);
  return d;
}

// 脚掌局部坐标：原点为踝部，+z 指向脚尖（整体再绕 y 轴外八旋转）
export function evalNaiwaFootSDF(x, y, z) {
  let d = sdEllipsoid(x, y, z, 0, -0.085, 0.085, 0.128, 0.050, 0.180);
  for (const k of [-1, 0, 1]) {
    const toe = sdEllipsoid(x, y, z, k * 0.072, -0.090, 0.238 - Math.abs(k) * 0.030, 0.050, 0.042, 0.062);
    d = sminPoly(d, toe, 0.026);
  }
  const ankle = sdCapsule(x, y, z, 0, 0.040, 0, 0, -0.060, 0.020, 0.112, 0.118);
  d = sminPoly(d, ankle, 0.045);
  d = smaxPoly(d, -(y + 0.132), 0.014);
  return d;
}

/* ==================== 红绒大礼物袋 ==================== */
export const NAIWA_SACK = Object.freeze({
  x: 0.400,
  y: 1.200,
  z: -0.720,
  rotX: 0.22,
  rotY: -0.30,
  rotZ: 0.18,
  scale: 1.22,
  bounds: Object.freeze([-0.40, 0.40, -0.40, 0.46, -0.36, 0.36]),
});

// 袋口束带搭肩路径（构建时自动吸附到外套表面外 0.026）
export const NAIWA_SACK_STRAP = Object.freeze([
  Object.freeze([0.330, 1.500, -0.440]),
  Object.freeze([0.360, 1.580, -0.300]),
  Object.freeze([0.380, 1.610, -0.170]),
]);

function sdTorusY(x, y, z, R, r) {
  return Math.hypot(Math.hypot(x, z) - R, y) - r;
}

export function evalNaiwaSackSDF(x, y, z) {
  const body = sdEllipsoid(x, y, z, 0, 0.0, 0, 0.300, 0.300, 0.270);
  const sag = sdEllipsoid(x, y, z, 0.010, -0.105, 0.0, 0.318, 0.225, 0.285);
  let d = sminPoly(body, sag, 0.11);
  const neck = sdCapsule(x, y, z, 0, 0.16, 0, 0, 0.29, 0, 0.180, 0.150);
  d = sminPoly(d, neck, 0.09);
  d = sminPoly(d, sdTorusY(x, y - 0.300, z, 0.148, 0.052), 0.045);
  const cav = sdEllipsoid(x, y, z, 0, 0.352, 0, 0.135, 0.108, 0.124);
  d = smaxPoly(d, -cav, 0.040);
  const ang = Math.atan2(z, x);
  d += 0.0058 * Math.sin(ang * 5.0 + y * 4.0) * smooth(-0.28, 0.18, y) * (1 - smooth(0.24, 0.33, y));
  return d;
}

/* ==================== 肩臂 / 腿姿态求解（纯函数，引擎与单测共用） ==================== */
export const NAIWA_SPINE = Object.freeze({ pivotY: 0.900, pivotZ: 0.020, y0: 0.760, y1: 1.700 });
export const NAIWA_ARM = Object.freeze({
  shoulderX: 0.400,
  shoulderY: 1.525,
  shoulderZ: 0.010,
  length: 0.700,
  rootR: 0.120,
  wristR: 0.084,
  handTip: 0.150,
  handScale: 1.30,
  reach: 1.10,
});
export const NAIWA_LEG = Object.freeze({ hipX: 0.205, hipY: 0.690, hipZ: 0.000, ankleX: 0.240, ankleY: 0.140, ankleZ: 0.020, r0: 0.150, r1: 0.112, footYaw: 0.52 });

/**
 * 腿 / 脚共用的明黄 → 深橄榄棕渐变权重（按距踝心的高度 h 计）：腿管与踝顶在同一高度取同一值，
 * 两层重叠的踝部表面颜色严格一致，交界处奶油般顺滑零色阶锯齿。
 */
export const NAIWA_ANKLE_GRAD = Object.freeze({ top: 0.26, bottom: -0.06 });
export function evalNaiwaAnkleGrad(h) {
  return smooth(NAIWA_ANKLE_GRAD.top, NAIWA_ANKLE_GRAD.bottom, h);
}

const _q = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _footQi = new THREE.Quaternion();

/** 脊柱柔性弯曲：按高度权重对绕枢轴的旋转做 slerp（GPU 顶点着色器与 JS 挂点严格同一公式）。 */
export function applyNaiwaSpine(p, spineQuat, out = V()) {
  const w = smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, p.y);
  _q.copy(_qi.identity()).slerp(spineQuat, w);
  out.set(p.x, p.y - NAIWA_SPINE.pivotY, p.z - NAIWA_SPINE.pivotZ).applyQuaternion(_q);
  out.y += NAIWA_SPINE.pivotY;
  out.z += NAIWA_SPINE.pivotZ;
  return out;
}

export function naiwaShoulderBind(side) {
  return V(side * NAIWA_ARM.shoulderX, NAIWA_ARM.shoulderY, NAIWA_ARM.shoulderZ);
}

/**
 * 柔软袖管三次贝塞尔求解：肩根 → 腕端。
 * - 超出臂展时沿方向收拢（零拉长变细），过近时向外侧柔和拱起（保持袖长、零折返）；
 * - 起始切线朝外下方离开肩窝，末端切线 = 手腕方向（零折腕）。
 */
export function solveNaiwaArmCurve(side, shoulder, target, { wristDir = null, reach = 1.12, out = 0.55 } = {}) {
  const L = NAIWA_ARM.length;
  const d = target.clone().sub(shoulder);
  let dist = d.length();
  const maxD = L * reach;
  const wrist = target.clone();
  if (dist > maxD) {
    d.multiplyScalar(maxD / dist);
    wrist.copy(shoulder).add(d);
    dist = maxD;
  }
  const dn = dist > 1e-6 ? d.clone().divideScalar(dist) : V(0, -1, 0);
  const slack = Math.max(0, L - dist);
  const outward = V(side, -0.36, 0.06).normalize();
  // 抬臂越高，肩根起始切线越顺着手臂方向（避免肩窝急弯折叠）；腕端切线与弦向偏差过大时柔和回正
  const t0 = outward.clone().lerp(dn, mix(0.22, 0.88, smooth(-0.25, 0.55, dn.y))).normalize();
  const wd0 = (wristDir ? wristDir.clone() : dn.clone().lerp(V(0, -1, 0), 0.25)).normalize();
  const wd = wd0.clone().lerp(dn, clamp((0.35 - wd0.dot(dn)) * 0.55, 0, 0.6)).normalize();
  // 前伸 / 内收时袖管自然向外侧拱起绕开大圆肚与胸侧（柔和肘弧，零贴身穿插）
  const fwd = Math.max(0, dn.z);
  const inward = Math.max(0, -side * dn.x);
  const p1 = shoulder.clone().addScaledVector(t0, L * 0.34 + slack * 0.25);
  p1.x += side * (slack * out * 0.40 + 0.10 * fwd + 0.12 * inward);
  // 抬手越高、越向内（捂眼 / 托腮），肘部越向前送出，袖根绕开颈侧与翻领
  p1.z += 0.12 * smooth(0.40, 0.66, dn.y) * (0.4 + inward);
  const p2 = wrist.clone().addScaledVector(wd, -(L * 0.28 + slack * 0.20));
  p2.x += side * (slack * out * 0.30 + 0.07 * fwd + 0.10 * inward);
  return { p0: shoulder.clone(), p1, p2, p3: wrist, wristDir: wd, reachClamped: dist >= maxD - 1e-6 };
}

export function evalNaiwaBezier(c, t, out = V()) {
  const mt = 1 - t;
  const a = mt * mt * mt, b = 3 * mt * mt * t, cc = 3 * mt * t * t, d = t * t * t;
  return out.set(
    a * c.p0.x + b * c.p1.x + cc * c.p2.x + d * c.p3.x,
    a * c.p0.y + b * c.p1.y + cc * c.p2.y + d * c.p3.y,
    a * c.p0.z + b * c.p1.z + cc * c.p2.z + d * c.p3.z,
  );
}

export function evalNaiwaBezierTangent(c, t, out = V()) {
  const mt = 1 - t;
  out.set(0, 0, 0)
    .addScaledVector(V().subVectors(c.p1, c.p0), 3 * mt * mt)
    .addScaledVector(V().subVectors(c.p2, c.p1), 6 * mt * t)
    .addScaledVector(V().subVectors(c.p3, c.p2), 3 * t * t);
  return out.normalize();
}

/** 袖管截面半径（肩根饱满 → 腕部收口，肘部微鼓的柔软毛绒袖）。 */
export function evalNaiwaSleeveRadius(t) {
  return mix(NAIWA_ARM.rootR, NAIWA_ARM.wristR, smooth(0, 1, t)) * (1 + 0.05 * Math.sin(t * Math.PI));
}

/** 手掌坐标系：up = 腕端切线，back = 手背朝向（与 up 正交化）。 */
export function naiwaHandBasis(wristDir, backHint, outMat = new THREE.Matrix4()) {
  const up = wristDir.clone().normalize();
  const back = backHint.clone().addScaledVector(up, -backHint.dot(up));
  if (back.lengthSq() < 1e-6) back.set(0, 0, 1).addScaledVector(up, -up.z);
  back.normalize();
  const xAxis = V().crossVectors(up, back).normalize();
  return outMat.makeBasis(xAxis, up, back);
}

/**
 * 单臂完整姿态（引擎逐帧与单测共用）：肩根随脊柱弯曲 → 袖管贝塞尔 → 三趾小手 / 袖口矩阵（身体局部坐标）。
 */
export function computeNaiwaArmPose(side, goal, wristDir, back, spineQuat) {
  const shoulder = applyNaiwaSpine(naiwaShoulderBind(side), spineQuat, V());
  const curve = solveNaiwaArmCurve(side, shoulder, goal, { wristDir, reach: NAIWA_ARM.reach });
  const endT = evalNaiwaBezierTangent(curve, 1, V());
  const hand = naiwaHandBasis(endT, back, new THREE.Matrix4());
  hand.scale(V(NAIWA_ARM.handScale, NAIWA_ARM.handScale, NAIWA_ARM.handScale));
  hand.setPosition(curve.p3.x + endT.x * 0.010, curve.p3.y + endT.y * 0.010, curve.p3.z + endT.z * 0.010);
  const cuff = naiwaHandBasis(endT, back, new THREE.Matrix4());
  cuff.setPosition(curve.p3.x - endT.x * 0.012, curve.p3.y - endT.y * 0.012, curve.p3.z - endT.z * 0.012);
  return { shoulder, curve, endT, hand, cuff };
}

export const NAIWA_CAMERA = Object.freeze({ fov: 31, pos: Object.freeze([0, 2.66, 8.05]), look: Object.freeze([0, 1.16, 0.06]) });

/** 贴边躲猫猫参数（传给 theme-kit createEdgePeekController，单测复用同一份）。 */
export const NAIWA_EDGE_PEEK = Object.freeze({
  petZ: PET_Z,
  petScale: PET_SCALE,
  basePoke: 0.16,
  liftY: 0.06,
  leanZ: 0.10,
  turnY: 0.14,
  headTurn: 0.18,
  upperGripY: 1.36,
  lowerGripY: 0.98,
  gripInsetUpper: -0.62,
  gripInsetLower: 0.86,
  gripFwdZ: 0.40,
  lowerFwdZ: 0.36,
  waveOutX: 1.30,
  waveY: 1.88,
  waveZ: 0.40,
  maxReach: 0.74,
  shortArmGrip: true,
  followLean: true,
});

/** 思考泡 / Zzz / 光环锚点偏移（相对头部挂点；思考泡落在帽顶绒球右上方的纯背景净空区）。 */
export const NAIWA_VFX = Object.freeze({ scale: 0.92, offsetX: 0.72, offsetY: 0.58, haloX: 0.58, haloY: 0.30, driftX: 0.36, driftY: 0.50 });

/* ---------- 各姿态手部目标（身体局部坐标，不含身体下沉偏移） ---------- */
export const NAIWA_POSES = Object.freeze({
  rest: Object.freeze({ x: 0.705, y: 0.980, z: 0.070 }),
  deskIdle: Object.freeze({ x: 0.660, y: 1.000, z: 0.260 }),
  hover: Object.freeze({ x: 0.560, y: 0.980, z: 0.700 }),
  cheer: Object.freeze({ x: 0.720, y: 2.020, z: 0.200 }),
  grab: Object.freeze({ x: 0.860, y: 1.360, z: 0.180 }),
  bellyPat: Object.freeze({ x: 0.520, y: 1.020, z: 0.560 }),
  bellyPatDir: Object.freeze({ x: -0.55, y: -0.35, z: 0.10 }),
  bellyPatBack: Object.freeze({ x: 0.20, y: 0.0, z: 1.0 }),
  stretch: Object.freeze({ x: 0.600, y: 2.120, z: 0.120 }),
  wave: Object.freeze({ x: 0.880, y: 1.900, z: 0.260 }),
  // AI 托腮思考：右侧小手轻抬至胡子外侧的下颌，柔和托腮（爪尖低于绿瞳环、零穿胡子、零穿脸颊、零穿红领口）
  think: Object.freeze({ x: 0.365, y: 1.620, z: 0.540 }),
  // 动鼠标：左手自然微抬控鼠（目标为鼠标背中心上方）
  mouseReach: 0.95,
  mouseSwayX: 0.026,
  typeMinY: 0.640,
  typeMaxZ: 0.980,
  typeMinAbsX: 0.370,
  typeMaxAbsX: 0.920,
});

/** 打字键位目标夹紧：保持在大肚皮前方净空区与臂展内。 */
export function clampNaiwaTypeTarget(side, p) {
  const P = NAIWA_POSES;
  const ax = clamp(Math.abs(p.x), P.typeMinAbsX, P.typeMaxAbsX);
  const x = side * ax;
  const y = Math.max(P.typeMinY, p.y);
  // 肚皮前方净空：z 至少为身躯正面 + 0.13
  const bellyZ = evalNaiwaBodyFrontZ(clamp(x, -0.5, 0.5), clamp(y, NAIWA_BODY.bottomY + 0.05, NAIWA_BODY.topY - 0.05));
  const z = clamp(p.z, bellyZ + 0.145, P.typeMaxZ);
  return V(x, y, z);
}

/** AI 托腮思考姿态（与引擎同一参数）。 */
export function computeNaiwaThinkPose({ t = 0, breath = 0, amt = 1 } = {}) {
  const w = clamp(amt, 0, 1);
  const T = NAIWA_POSES.think;
  return {
    pawR: V(T.x, T.y + breath * 0.008, T.z),
    wristDir: V(-0.35, 0.78, 0.30).normalize(),
    // 抬手 / 放下过渡沿外前方圆弧绕开胸侧（零穿胸零穿外套）
    arcX: Math.sin(w * Math.PI) * 0.20,
    arcZ: Math.sin(w * Math.PI) * 0.16,
    back: V(0.55, 0.10, 0.82).normalize(),
    spineTilt: -0.10 * w + Math.sin(t / 2200) * 0.02 * w,
    spineYaw: -0.08 * w,
    gazeX: 0.10 + Math.sin(t / 2600) * 0.06,
    gazeY: 0.12,
  };
}

/** 密码捂眼：小手覆盖在同侧大眼正前方（手背朝外，三趾朝上）。 */
export function computeNaiwaShieldTarget(side, amt = 1) {
  const e = evalNaiwaEyePose(side);
  const arc = Math.sin(clamp(amt, 0, 1) * Math.PI);
  return {
    arcX: side * arc * 0.16,
    arcZ: arc * 0.26,
    target: V(e.x + side * 0.080, e.y - 0.060, e.z + 0.268),
    wristDir: V(-side * 0.45, 0.88, 0.10).normalize(),
    back: V(side * 0.10, 0.05, 1).normalize(),
  };
}

/** 动鼠标手势目标：随光标方向轻摆，点击时利落下压。 */
export function computeNaiwaMouseGoal(mouseLocal, { dirX = 0, dirY = 0, click = 0 } = {}) {
  return V(
    mouseLocal.x + dirX * NAIWA_POSES.mouseSwayX,
    mouseLocal.y + 0.150 - click * 0.050,
    mouseLocal.z - 0.030 + dirY * 0.040,
  );
}

/* ==================== Surface Nets SDF 雕塑网格 ==================== */
function buildSdfGeometry(evalD, bounds, res, { smoothPasses = 2, aoH = [0.016, 0.036], project = 2 } = {}) {
  const [minX, maxX, minY, maxY, minZ, maxZ] = bounds;
  const [nx, ny, nz] = res;
  const sx = (maxX - minX) / nx;
  const sy = (maxY - minY) / ny;
  const sz = (maxZ - minZ) / nz;
  const strideY = nx + 1;
  const strideZ = (nx + 1) * (ny + 1);
  const field = new Float32Array((nx + 1) * (ny + 1) * (nz + 1));
  for (let iz = 0; iz <= nz; iz++) {
    for (let iy = 0; iy <= ny; iy++) {
      for (let ix = 0; ix <= nx; ix++) {
        field[iz * strideZ + iy * strideY + ix] = evalD(minX + ix * sx, minY + iy * sy, minZ + iz * sz);
      }
    }
  }
  const cellVert = new Int32Array(nx * ny * nz).fill(-1);
  const verts = [];
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const O = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const dc = new Float32Array(8);
  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = field[(iz + O[c][2]) * strideZ + (iy + O[c][1]) * strideY + ix + O[c][0]];
          dc[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let ax = 0, ay = 0, az = 0, cnt = 0;
        for (const [a, b] of E) {
          if ((dc[a] < 0) !== (dc[b] < 0)) {
            const u = dc[a] / (dc[a] - dc[b]);
            ax += mix(O[a][0], O[b][0], u);
            ay += mix(O[a][1], O[b][1], u);
            az += mix(O[a][2], O[b][2], u);
            cnt++;
          }
        }
        cellVert[(iz * ny + iy) * nx + ix] = verts.length / 3;
        verts.push(minX + (ix + ax / cnt) * sx, minY + (iy + ay / cnt) * sy, minZ + (iz + az / cnt) * sz);
      }
    }
  }
  const cid = (ix, iy, iz) => cellVert[(iz * ny + iy) * nx + ix];
  const index = [];
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, a, d, c);
    else index.push(a, b, c, a, c, d);
  };
  for (let iz = 1; iz < nz; iz++) {
    for (let iy = 1; iy < ny; iy++) {
      for (let ix = 1; ix < nx; ix++) {
        const f0 = field[iz * strideZ + iy * strideY + ix] < 0;
        if (f0 !== (field[iz * strideZ + iy * strideY + ix + 1] < 0)) quad(cid(ix, iy - 1, iz - 1), cid(ix, iy, iz - 1), cid(ix, iy, iz), cid(ix, iy - 1, iz), !f0);
        if (f0 !== (field[iz * strideZ + (iy + 1) * strideY + ix] < 0)) quad(cid(ix - 1, iy, iz - 1), cid(ix - 1, iy, iz), cid(ix, iy, iz), cid(ix, iy, iz - 1), !f0);
        if (f0 !== (field[(iz + 1) * strideZ + iy * strideY + ix] < 0)) quad(cid(ix - 1, iy - 1, iz), cid(ix, iy - 1, iz), cid(ix, iy, iz), cid(ix - 1, iy, iz), !f0);
      }
    }
  }
  const n = verts.length / 3;
  const pos = new Float32Array(verts);
  const nb = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    nb[a].add(b); nb[a].add(c); nb[b].add(a); nb[b].add(c); nb[c].add(a); nb[c].add(b);
  }
  const nbr = nb.map((s) => Array.from(s));
  const tmp = new Float32Array(pos.length);
  for (let pass = 0; pass < smoothPasses; pass++) {
    for (let i = 0; i < n; i++) {
      const list = nbr[i];
      if (!list.length) { tmp[i * 3] = pos[i * 3]; tmp[i * 3 + 1] = pos[i * 3 + 1]; tmp[i * 3 + 2] = pos[i * 3 + 2]; continue; }
      let ax = 0, ay = 0, az = 0;
      for (const k of list) { ax += pos[k * 3]; ay += pos[k * 3 + 1]; az += pos[k * 3 + 2]; }
      const inv = 1 / list.length;
      tmp[i * 3] = mix(pos[i * 3], ax * inv, 0.35);
      tmp[i * 3 + 1] = mix(pos[i * 3 + 1], ay * inv, 0.35);
      tmp[i * 3 + 2] = mix(pos[i * 3 + 2], az * inv, 0.35);
    }
    pos.set(tmp);
  }
  const e = 0.0015;
  const grad = (x, y, z) => [
    evalD(x + e, y, z) - evalD(x - e, y, z),
    evalD(x, y + e, z) - evalD(x, y - e, z),
    evalD(x, y, z + e) - evalD(x, y, z - e),
  ];
  for (let step = 0; step < project; step++) {
    for (let i = 0; i < n; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      const f = evalD(x, y, z);
      const [gx, gy, gz] = grad(x, y, z);
      const g2 = (gx * gx + gy * gy + gz * gz) / (4 * e * e);
      if (g2 > 1e-8) {
        const k = clamp(f / g2, -0.03, 0.03) / (2 * e);
        pos[i * 3] = x - gx * k;
        pos[i * 3 + 1] = y - gy * k;
        pos[i * 3 + 2] = z - gz * k;
      }
    }
  }
  const nor = new Float32Array(n * 3);
  const ao = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const [gx, gy, gz] = grad(x, y, z);
    const l = Math.hypot(gx, gy, gz) || 1;
    const nx0 = gx / l, ny0 = gy / l, nz0 = gz / l;
    nor[i * 3] = nx0; nor[i * 3 + 1] = ny0; nor[i * 3 + 2] = nz0;
    const [h1, h2] = aoH;
    const d1 = evalD(x + nx0 * h1, y + ny0 * h1, z + nz0 * h1);
    const d2 = evalD(x + nx0 * h2, y + ny0 * h2, z + nz0 * h2);
    ao[i] = smooth(0.12, 0.70, clamp(((h1 - d1) / h1) * 0.62 + ((h2 - d2) / h2) * 0.38, 0, 1)) * 0.9;
  }
  const aoTmp = new Float32Array(n);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      let acc = ao[i];
      for (const k of nbr[i]) acc += ao[k];
      aoTmp[i] = acc / (nbr[i].length + 1);
    }
    ao.set(aoTmp);
  }
  // 剔除切割棱角处 Surface Nets 偶发的亚体素折叠碎片三角（面法线与 SDF 梯度法线相反，均位于绒边 / 翻领覆盖下）
  const clean = [];
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
    const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
    const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
    const fx = e1y * e2z - e1z * e2y, fy = e1z * e2x - e1x * e2z, fz = e1x * e2y - e1y * e2x;
    const area2 = fx * fx + fy * fy + fz * fz;
    const sn = fx * (nor[a] + nor[b] + nor[c]) + fy * (nor[a + 1] + nor[b + 1] + nor[c + 1]) + fz * (nor[a + 2] + nor[b + 2] + nor[c + 2]);
    if (area2 > 1e-20 && sn > 0) clean.push(index[t], index[t + 1], index[t + 2]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  geo.setAttribute("aAO", new THREE.BufferAttribute(ao, 1));
  geo.setIndex(clean);
  geo.computeBoundingSphere();
  return geo;
}

/** 通用扫掠管（平行传输标架），支持闭合环 / 开放管与逐截面椭圆半径。 */
function buildSweep(centers, normals, { closed = false, radial = 16, radiusAt, capEnd = false, capStart = false }) {
  const n = centers.length;
  const ring = radial + 1;
  const pos = [];
  const T = V(), N = V(), B = V();
  for (let i = 0; i < n; i++) {
    const a = centers[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const b = centers[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    T.subVectors(b, a).normalize();
    N.copy(normals[i]).addScaledVector(T, -normals[i].dot(T)).normalize();
    B.crossVectors(T, N).normalize();
    for (let j = 0; j < ring; j++) {
      const phi = (j / radial) * Math.PI * 2;
      const [rn, rb] = radiusAt(i / (closed ? n : n - 1), phi);
      const c = centers[i];
      pos.push(
        c.x + N.x * Math.cos(phi) * rn + B.x * Math.sin(phi) * rb,
        c.y + N.y * Math.cos(phi) * rn + B.y * Math.sin(phi) * rb,
        c.z + N.z * Math.cos(phi) * rn + B.z * Math.sin(phi) * rb,
      );
    }
  }
  const index = [];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const i1 = (i + 1) % n;
    for (let j = 0; j < radial; j++) {
      const a = i * ring + j, b = a + 1, c = i1 * ring + j, d = c + 1;
      index.push(a, b, c, b, d, c);
    }
  }
  if (capEnd && !closed) {
    const tip = centers[n - 1];
    const ti = pos.length / 3;
    pos.push(tip.x, tip.y, tip.z);
    for (let j = 0; j < radial; j++) index.push((n - 1) * ring + j, (n - 1) * ring + j + 1, ti);
  }
  if (capStart && !closed) {
    // 起点圆润封口（绕向与末端相反，保持外法线朝外）
    const tip = centers[0];
    const ti = pos.length / 3;
    pos.push(tip.x, tip.y, tip.z);
    for (let j = 0; j < radial; j++) index.push(j + 1, j, ti);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const nor = geo.attributes.normal;
  for (let i = 0; i < n; i++) {
    const i0 = i * ring, i1 = i0 + radial;
    const x = nor.getX(i0) + nor.getX(i1), y = nor.getY(i0) + nor.getY(i1), z = nor.getZ(i0) + nor.getZ(i1);
    const l = Math.hypot(x, y, z) || 1;
    nor.setXYZ(i0, x / l, y / l, z / l);
    nor.setXYZ(i1, x / l, y / l, z / l);
  }
  nor.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

function fluffLump(u, phi, seed = 0) {
  // 羊羔绒团簇：沿环向与截面方向相互独立的圆润鼓包（无螺旋绳纹）
  const a = Math.sin(u * 57.0 + seed) * (0.6 + 0.4 * Math.cos(phi * 2.0 + seed * 0.7));
  const b = Math.sin(u * 131.0 + seed * 2.1) * Math.sin(phi * 3.0 + 1.1 + seed);
  return 0.060 * a + 0.030 * b;
}

function sectionRadius(sdf, theta, y) {
  const c = Math.cos(theta), s = Math.sin(theta);
  let lo = 0, hi = 1.4;
  for (let i = 0; i < 38; i++) {
    const m = (lo + hi) * 0.5;
    if (sdf(c * m, y, s * m) < 0) lo = m;
    else hi = m;
  }
  return (lo + hi) * 0.5;
}

/** 贴合外表面的羊羔绒环（翻领 / 下摆 / 帽檐）。 */
function buildFurRing(sdf, y, tube, { isLow = false, offset = 0.42, flatten = 0.9, seed = 0, tiltFront = 0, lump = 1 } = {}) {
  const N = isLow ? 64 : 120;
  const centers = [], normals = [];
  const g = V();
  for (let i = 0; i < N; i++) {
    const th = (i / N) * Math.PI * 2;
    const yy = y + tiltFront * Math.sin(th);
    const r = sectionRadius(sdf, th, yy);
    const x = Math.cos(th) * r, z = Math.sin(th) * r;
    sdfGrad(sdf, x, yy, z, g);
    centers.push(V(x + g.x * tube * offset, yy + g.y * tube * offset, z + g.z * tube * offset));
    normals.push(g.clone());
  }
  return buildSweep(centers, normals, {
    closed: true,
    radial: isLow ? 10 : 16,
    radiusAt: (u, phi) => {
      const r = tube * (1 + lump * fluffLump(u, phi, seed));
      return [r * flatten, r * 1.06];
    },
  });
}

/** 前襟绒边与皮带 / 金扣的收口高度（单测共用）：弧形绒边收在皮带上缘之内，竖向合襟绒边从金扣框下沿之下起扫。 */
export const NAIWA_TRIM_LIMITS = Object.freeze({
  arcStartY: NAIWA_COAT.beltY + NAIWA_COAT.beltH * 0.42,
  seamStartY: NAIWA_COAT.beltY - NAIWA_COAT.beltH * 0.52,
  taper: 0.12,
});

function buildCoatTrim(isLow) {
  // 前襟弧形厚绒边：沿敞怀拱形开口（皮带以上）一整圈弧线 + 皮带以下正中竖向合襟绒边直达下摆
  const c = NAIWA_COAT;
  const TL = NAIWA_TRIM_LIMITS;
  // 弧形绒边起点收在皮带上缘之内，末段收薄埋入皮带后方（不在黑皮带上留斜切白柱头）
  const aCut = Math.acos(clamp((TL.arcStartY - c.openCy) / c.openRy, -1, 1));
  const N = isLow ? 64 : 112;
  const centers = [], normals = [];
  const g = V();
  const pushPt = (x, y) => {
    const z = frontZ(evalNaiwaCoatOuterSDF, x, y);
    sdfGrad(evalNaiwaCoatOuterSDF, x, y, z, g);
    centers.push(V(x + g.x * c.trimR * 0.20, y + g.y * c.trimR * 0.20, z + g.z * c.trimR * 0.20));
    normals.push(g.clone());
  };
  // 左右两道前襟绒边：从皮带向上沿拱形开口延伸，收入厚翻领之下
  const aTop = Math.acos(clamp((c.collarY - 0.015 - c.openCy) / c.openRy, -1, 1));
  const arcs = [];
  for (const sgn of [-1, 1]) {
    centers.length = 0;
    normals.length = 0;
    for (let i = 0; i <= N / 2; i++) {
      const a = sgn * mix(aCut, aTop, i / (N / 2));
      pushPt(c.openRx * Math.sin(a), c.openCy + c.openRy * Math.cos(a));
    }
    arcs.push(buildSweep(centers, normals, {
      radial: isLow ? 10 : 16,
      capStart: true,
      capEnd: true,
      radiusAt: (u, phi) => {
        const k = smooth(0, TL.taper, u);
        const r = c.trimR * (1 + fluffLump(u + sgn, phi, 1.7));
        return [r * 0.80 * mix(0.25, 1, k), r * 1.10 * mix(0.60, 1, k)];
      },
    }));
  }
  centers.length = 0;
  normals.length = 0;
  const M = isLow ? 16 : 28;
  // 竖向合襟绒边：从皮带 / 金扣下沿之下起扫（金扣镂空框内只露黑皮带与金针），起点圆润收口
  for (let i = 0; i <= M; i++) pushPt(0, mix(TL.seamStartY, c.hemY + 0.01, i / M));
  const seam = buildSweep(centers, normals, {
    radial: isLow ? 10 : 16,
    capStart: true,
    radiusAt: (u, phi) => {
      const k = smooth(0, TL.taper * 0.7, u);
      const r = c.trimR * 0.95 * (1 + 0.35 * fluffLump(u * 0.4 + 0.3, phi, 2.9));
      return [r * 0.72 * mix(0.45, 1, k), r * 1.22 * mix(0.70, 1, k)];
    },
  });
  return mergeGeos([...arcs, seam]);
}

function mergeGeos(list) {
  const pos = [], nor = [], idx = [];
  let off = 0;
  for (const g of list) {
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    for (const i of g.index.array) idx.push(i + off);
    off += g.attributes.position.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(nor), 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

// 外套外表面（不含开口切割，供绒边 / 皮带贴合）
function evalNaiwaCoatOuterSDF(x, y, z) {
  return evalNaiwaBodySDF(x, y, z) - NAIWA_COAT.thick;
}

function buildBelt(isLow) {
  const c = NAIWA_COAT;
  const N = isLow ? 80 : 144;
  const H = isLow ? 6 : 10;
  const pos = [];
  const g = V();
  for (let i = 0; i <= N; i++) {
    const th = (i / N) * Math.PI * 2;
    for (let j = 0; j <= H; j++) {
      const h = (j / H) * 2 - 1;
      const yy = c.beltY + h * c.beltH * 0.5;
      const r = sectionRadius(evalNaiwaCoatOuterSDF, th, yy);
      const x = Math.cos(th) * r, z = Math.sin(th) * r;
      sdfGrad(evalNaiwaCoatOuterSDF, x, yy, z, g);
      const bulge = 0.004 + 0.015 * Math.pow(Math.max(0, 1 - h * h), 0.35);
      pos.push(x + g.x * bulge, yy + g.y * bulge, z + g.z * bulge);
    }
  }
  const index = [];
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < H; j++) {
      const a = i * (H + 1) + j, b = a + 1, cc = a + H + 1, d = cc + 1;
      index.push(a, b, cc, b, d, cc);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const nor = geo.attributes.normal;
  for (let j = 0; j <= H; j++) {
    const i0 = j, i1 = N * (H + 1) + j;
    const x = nor.getX(i0) + nor.getX(i1), y = nor.getY(i0) + nor.getY(i1), z = nor.getZ(i0) + nor.getZ(i1);
    const l = Math.hypot(x, y, z) || 1;
    nor.setXYZ(i0, x / l, y / l, z / l);
    nor.setXYZ(i1, x / l, y / l, z / l);
  }
  nor.needsUpdate = true;
  return geo;
}

function roundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const x = w / 2, y = h / 2;
  s.moveTo(-x + r, -y);
  s.lineTo(x - r, -y);
  s.quadraticCurveTo(x, -y, x, -y + r);
  s.lineTo(x, y - r);
  s.quadraticCurveTo(x, y, x - r, y);
  s.lineTo(-x + r, y);
  s.quadraticCurveTo(-x, y, -x, y - r);
  s.lineTo(-x, -y + r);
  s.quadraticCurveTo(-x, -y, -x + r, -y);
  return s;
}

function buildBuckle(isLow) {
  const outer = roundedRectShape(0.150, 0.118, 0.030);
  outer.holes.push(roundedRectShape(0.094, 0.062, 0.014));
  const geo = new THREE.ExtrudeGeometry(outer, {
    depth: 0.008,
    bevelEnabled: true,
    bevelThickness: 0.009,
    bevelSize: 0.007,
    bevelSegments: isLow ? 2 : 4,
    curveSegments: isLow ? 6 : 10,
  });
  geo.translate(0, 0, -0.004);
  geo.computeVertexNormals();
  return geo;
}

function roundedSlab(w, d, r, height, curveSegments = 5) {
  const geo = new THREE.ExtrudeGeometry(roundedRectShape(w, d, Math.min(r, w / 2, d / 2)), { depth: height, bevelEnabled: false, curveSegments });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function buildRoundedBox(w, h, d, r, seg = 6) {
  const geo = new THREE.BoxGeometry(w, h, d, seg, seg, seg);
  const pos = geo.attributes.position;
  const hx = w / 2 - r, hy = h / 2 - r, hz = d / 2 - r;
  const v = V();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const cx = clamp(x, -hx, hx), cy = clamp(y, -hy, hy), cz = clamp(z, -hz, hz);
    v.set(x - cx, y - cy, z - cz);
    const l = v.length();
    if (l > 1e-6) v.multiplyScalar(r / l);
    pos.setXYZ(i, cx + v.x, cy + v.y, cz + v.z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function buildPompom(radius, isLow) {
  const ws = isLow ? 20 : 36, hs = isLow ? 14 : 26;
  const geo = new THREE.SphereGeometry(1, ws, hs);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const l = Math.hypot(x, y, z) || 1;
    const ux = x / l, uy = y / l, uz = z / l;
    const lump = 0.050 * Math.sin(ux * 9.0 + uy * 4.0) * Math.sin(uz * 8.0 - uy * 6.0) + 0.030 * Math.sin(ux * 21.0 - uz * 17.0 + uy * 13.0);
    const r = radius * (1 + lump);
    pos.setXYZ(i, ux * r, uy * r, uz * r);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function buildHatBrim(isLow) {
  // 帽檐圈：帽子局部 y=0 平面内的椭圆环（全宽包住头顶，比眼平面处的头宽更宽，自然外挑）
  const N = isLow ? 64 : 112;
  const centers = [], normals = [];
  for (let i = 0; i < N; i++) {
    const th = (i / N) * Math.PI * 2;
    const nx = Math.cos(th) / NAIWA_HAT.brimR, nz = Math.sin(th) / NAIWA_HAT.brimRz;
    const nl = Math.hypot(nx, nz) || 1;
    centers.push(V(Math.cos(th) * NAIWA_HAT.brimR, 0, Math.sin(th) * NAIWA_HAT.brimRz));
    normals.push(V(nx / nl, 0, nz / nl));
  }
  return buildSweep(centers, normals, {
    closed: true,
    radial: isLow ? 12 : 18,
    radiusAt: (u, phi) => {
      const r = NAIWA_HAT.brimTube * (1 + 1.15 * fluffLump(u, phi, 3.1));
      return [r * 0.92, r * 1.10];
    },
  });
}

function buildHatCone(baseR, isLow) {
  const N = isLow ? 26 : 44;
  const centers = [], normals = [];
  for (let i = 0; i < N; i++) centers.push(evalNaiwaHatCurve(i / (N - 1)));
  const prev = V(1, 0, 0);
  const tg = V();
  for (let i = 0; i < N; i++) {
    tg.subVectors(centers[Math.min(N - 1, i + 1)], centers[Math.max(0, i - 1)]).normalize();
    const nn = prev.clone().addScaledVector(tg, -prev.dot(tg)).normalize();
    normals.push(nn);
    prev.copy(nn);
  }
  return buildSweep(centers, normals, {
    radial: isLow ? 18 : 28,
    capEnd: true,
    radiusAt: (u, phi) => {
      const r = baseR > 0 ? mix(baseR, 0.036, Math.pow(u, 0.82)) : evalNaiwaHatConeRadius(u);
      const fold = 1 + 0.06 * Math.sin(u * Math.PI) * Math.cos(phi) + 0.025 * Math.sin(phi * 4 + u * 9) * smooth(0.25, 0.75, u);
      return [r * fold, r * fold * 0.97];
    },
  });
}

function buildMiniGift(boxMat, ribbonMat, w, h, d, isLow) {
  const grp = new THREE.Group();
  const seg = isLow ? 4 : 6;
  grp.add(new THREE.Mesh(buildRoundedBox(w, h, d, Math.min(w, h, d) * 0.12, seg), boxMat));
  const rw = Math.min(w, d) * 0.22;
  grp.add(new THREE.Mesh(buildRoundedBox(rw, h + 0.008, d + 0.008, rw * 0.35, seg), ribbonMat));
  grp.add(new THREE.Mesh(buildRoundedBox(w + 0.008, h + 0.008, rw, rw * 0.35, seg), ribbonMat));
  const loopGeo = new THREE.TorusGeometry(0.030, 0.0105, isLow ? 6 : 10, isLow ? 14 : 22);
  loopGeo.scale(1.0, 0.62, 0.9);
  for (const s of [-1, 1]) {
    const loop = new THREE.Mesh(loopGeo, ribbonMat);
    loop.position.set(s * 0.028, h / 2 + 0.017, 0);
    loop.rotation.z = s * 0.55;
    grp.add(loop);
  }
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.015, 12, 10), ribbonMat);
  knot.position.set(0, h / 2 + 0.009, 0);
  knot.scale.set(1.15, 0.85, 1.0);
  grp.add(knot);
  return grp;
}

/** 全部雕塑网格（纯 three.js，供单测做零 NaN / 零退化 / FLIP 审计）。 */
export function buildNaiwaSculptGeometries(isLow = false) {
  const r = isLow ? 0.62 : 1;
  const R = (n) => Math.max(8, Math.round(n * r));
  const hatBase = 0;
  return {
    body: buildSdfGeometry(evalNaiwaBodySDF, [-0.66, 0.66, 0.40, 2.24, -0.60, 0.66], [R(66), R(92), R(62)], { aoH: [0.02, 0.05] }),
    coat: buildSdfGeometry(evalNaiwaCoatSDF, [-0.68, 0.68, 0.50, 1.72, -0.60, 0.68], [R(68), R(62), R(64)], { aoH: [0.02, 0.05] }),
    beard: buildSdfGeometry(evalNaiwaBeardSDF, [-0.24, 0.24, 1.60, 1.94, 0.12, 0.42], [R(40), R(30), R(26)], { aoH: [0.014, 0.032] }),
    hand: buildSdfGeometry(evalNaiwaHandSDF, [-0.13, 0.13, -0.10, 0.18, -0.08, 0.08], [R(44), R(46), R(28)], { aoH: [0.010, 0.024] }),
    foot: buildSdfGeometry(evalNaiwaFootSDF, [-0.20, 0.20, -0.15, 0.10, -0.15, 0.34], [R(36), R(24), R(44)], { aoH: [0.010, 0.024] }),
    sack: buildSdfGeometry(evalNaiwaSackSDF, NAIWA_SACK.bounds, [R(46), R(50), R(42)], { aoH: [0.02, 0.045] }),
    trim: buildCoatTrim(isLow),
    collar: buildFurRing(evalNaiwaCoatOuterSDF, NAIWA_COAT.collarY - 0.012, NAIWA_COAT.collarR, { isLow, offset: 0.30, flatten: 0.95, seed: 4.2, tiltFront: -0.03 }),
    hem: buildFurRing(evalNaiwaCoatOuterSDF, NAIWA_COAT.hemY + 0.022, NAIWA_COAT.hemR, { isLow, offset: 0.36, flatten: 0.9, seed: 2.6 }),
    belt: buildBelt(isLow),
    buckle: buildBuckle(isLow),
    hatBrim: buildHatBrim(isLow),
    hatCone: buildHatCone(hatBase, isLow),
    pompom: buildPompom(NAIWA_HAT.pomR, isLow),
  };
}

/* ==================== 材质：明黄光滑公仔 / 哑光红绒 / 羊羔绒 / 光面皮带 / 金属扣 ==================== */
const LIGHT_DIR = () => new THREE.Vector3(0.10, 0.58, 0.81).normalize();
const hex3 = (hex) => {
  const c = new THREE.Color(hex);
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
};
// 注：THREE.Color 读入十六进制时已转换为线性空间；着色器内统一在线性空间混合后由 colorspace_fragment 输出 sRGB

const GLSL_COMMON = `
float nwAA(float d) { float w = fwidth(d) * 0.70 + 1e-4; return smoothstep(-w, w, d); }
float nwHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float nwNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(nwHash(i), nwHash(i + vec3(1,0,0)), f.x), mix(nwHash(i + vec3(0,1,0)), nwHash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(nwHash(i + vec3(0,0,1)), nwHash(i + vec3(1,0,1)), f.x), mix(nwHash(i + vec3(0,1,1)), nwHash(i + vec3(1,1,1)), f.x), f.y),
    f.z);
}
// 软光公仔：宽柔明暗 + 半兰伯特填充 + 顶部柔光 + 轻边缘柔光（无硬阴影、无发黑法线）
vec3 nwSoft(vec3 base, vec3 n, vec3 v, vec3 l, float wrap, float rimAmt, vec3 rimCol) {
  float ndl = dot(n, l);
  float diff = clamp((ndl + wrap) / (1.0 + wrap), 0.0, 1.0);
  float sky = 0.5 + 0.5 * n.y;
  vec3 c = base * (0.36 + 0.58 * diff + 0.12 * sky);
  float ndv = max(dot(n, v), 0.0);
  c = mix(c, rimCol, pow(1.0 - ndv, 2.6) * rimAmt);
  return c;
}
float nwSpec(vec3 n, vec3 v, vec3 l, float p) { return pow(max(dot(n, normalize(l + v)), 0.0), p); }
vec3 nwRot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec4 nwSlerpId(vec4 q, float t) {
  float w = clamp(q.w, -1.0, 1.0);
  float ha = acos(w);
  if (ha < 1e-4) return normalize(mix(vec4(0.0, 0.0, 0.0, 1.0), q, t));
  float s0 = sin((1.0 - t) * ha), s1 = sin(t * ha), inv = 1.0 / sin(ha);
  return normalize(vec4(q.xyz * (s1 * inv), (s0 + w * s1) * inv));
}
`;

const SPINE_VERT = `
uniform vec4 uSpineQuat;
vec3 nwSpine(vec3 p, out vec4 q) {
  float w = smoothstep(${NAIWA_SPINE.y0.toFixed(3)}, ${NAIWA_SPINE.y1.toFixed(3)}, p.y);
  q = nwSlerpId(uSpineQuat, w);
  vec3 piv = vec3(0.0, ${NAIWA_SPINE.pivotY.toFixed(3)}, ${NAIWA_SPINE.pivotZ.toFixed(3)});
  return piv + nwRot(q, p - piv);
}
`;

const GLSL_VERT_COMMON = `
vec3 nwRot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec4 nwSlerpId(vec4 q, float t) {
  float w = clamp(q.w, -1.0, 1.0);
  float ha = acos(w);
  if (ha < 1e-4) return normalize(mix(vec4(0.0, 0.0, 0.0, 1.0), q, t));
  float s0 = sin((1.0 - t) * ha), s1 = sin(t * ha), inv = 1.0 / sin(ha);
  return normalize(vec4(q.xyz * (s1 * inv), (s0 + w * s1) * inv));
}
`;

function makeVert({ spine = false, ao = false, extra = "" } = {}) {
  return `
    ${GLSL_VERT_COMMON}
    ${spine ? SPINE_VERT : ""}
    ${ao ? "attribute float aAO;" : ""}
    varying vec3 vN;
    varying vec3 vV;
    varying vec3 vLocal;
    varying vec3 vLocalN;
    varying float vAO;
    ${extra}
    void main() {
      vLocal = position;
      vLocalN = normal;
      vec3 p = position;
      vec3 n = normal;
      ${spine ? "vec4 q; p = nwSpine(position, q); n = nwRot(q, normal);" : ""}
      vAO = ${ao ? "aAO" : "0.0"};
      vN = normalize(normalMatrix * n);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      vV = normalize(-mv.xyz);
      gl_Position = projectionMatrix * mv;
    }
  `;
}

const FRAG_HEAD = `
  uniform vec3 uLightDir;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vLocal;
  varying vec3 vLocalN;
  varying float vAO;
  ${GLSL_COMMON}
`;

function plushMaterial({
  base,
  rim = null,
  rimAmt = 0.32,
  grain = 0.10,
  grainScale = 90.0,
  gloss = 0.0,
  glossPow = 36.0,
  wrap = 0.55,
  spine = null,
  ao = false,
  aoAmt = 0.55,
  aoTint = "vec3(0.55, 0.45, 0.40)",
  side = THREE.FrontSide,
} = {}) {
  const uniforms = { uLightDir: { value: LIGHT_DIR() } };
  if (spine) uniforms.uSpineQuat = spine;
  return new THREE.ShaderMaterial({
    uniforms,
    side,
    vertexShader: makeVert({ spine: !!spine, ao }),
    fragmentShader: `
      ${FRAG_HEAD}
      void main() {
        vec3 n = normalize(vN);
        if (!gl_FrontFacing) n = -n;
        vec3 v = normalize(vV);
        vec3 l = normalize(uLightDir);
        vec3 baseCol = ${hex3(base)};
        vec3 col = nwSoft(baseCol, n, v, l, ${wrap.toFixed(2)}, ${rimAmt.toFixed(2)}, ${rim ? hex3(rim) : "baseCol * 1.18 + 0.04"});
        float g = nwNoise(vLocal * ${grainScale.toFixed(1)}) * 0.65 + nwNoise(vLocal * ${(grainScale * 2.6).toFixed(1)}) * 0.35;
        col *= 1.0 + (g - 0.5) * ${grain.toFixed(3)};
        col += vec3(1.0, 0.97, 0.92) * nwSpec(n, v, l, ${glossPow.toFixed(1)}) * ${gloss.toFixed(2)};
        col = mix(col, col * ${aoTint}, clamp(vAO, 0.0, 1.0) * ${aoAmt.toFixed(2)});
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

/** 奶娃一体身躯：明黄光滑公仔皮肤 + 柔和羽化奶白椭圆肚皮 + 淡定细嘴线（无鼻子） + 脊柱柔性弯曲。 */
function bodyMaterial(spine) {
  const P = NAIWA_BELLY_PATCH;
  return new THREE.ShaderMaterial({
    uniforms: {
      uLightDir: { value: LIGHT_DIR() },
      uSpineQuat: spine,
      uSmile: { value: 0 },
      uOpen: { value: 0 },
      uShock: { value: 0 },
      uHatAO: { value: 1 },
    },
    vertexShader: makeVert({ spine: true, ao: true }),
    fragmentShader: `
      uniform float uSmile;
      uniform float uOpen;
      uniform float uShock;
      uniform float uHatAO;
      ${FRAG_HEAD}
      void main() {
        vec3 n = normalize(vN);
        vec3 v = normalize(vV);
        vec3 l = normalize(uLightDir);
        vec3 p = vLocal;
        vec3 skin = ${hex3(NAIWA_PALETTE.skin)};
        vec3 col = nwSoft(skin, n, v, l, 0.50, 0.16, ${hex3("#FFE27A")});
        // 侧面与下缘暖金过渡（温润柔光，不发脏）
        col = mix(col, col * vec3(0.95, 0.80, 0.55), (1.0 - smoothstep(0.05, 0.60, max(dot(n, v), 0.0))) * 0.30);
        col += vec3(1.0, 0.96, 0.80) * nwSpec(n, v, l, 40.0) * 0.07;

        // 正面奶白椭圆肚皮（大尺寸、柔和羽化边缘）
        vec2 bp = vec2(p.x / ${P.rx.toFixed(3)}, (p.y - ${P.cy.toFixed(3)}) / ${P.ry.toFixed(3)});
        float bellyM = (1.0 - smoothstep(1.0 - ${P.feather.toFixed(3)} * 3.0, 1.0 + ${P.feather.toFixed(3)}, length(bp))) * smoothstep(0.02, 0.20, p.z);
        vec3 belly = nwSoft(${hex3(NAIWA_PALETTE.belly)}, n, v, l, 0.55, 0.10, ${hex3("#FFF6E8")});
        belly += vec3(1.0, 0.98, 0.94) * nwSpec(n, v, l, 34.0) * 0.06;
        col = mix(col, belly, bellyM);

        // 帽檐下与胡子贴合处的柔软接触影
        col = mix(col, col * vec3(0.90, 0.78, 0.55), smoothstep(${(NAIWA_HAT.brimY - 0.10).toFixed(3)}, ${(NAIWA_HAT.brimY - 0.01).toFixed(3)}, p.y) * 0.35 * uHatAO);
        col = mix(col, col * vec3(0.88, 0.76, 0.55), smoothstep(1.89, 1.86, p.y) * smoothstep(1.70, 1.80, p.y) * smoothstep(0.10, 0.22, p.z) * 0.30);
        col = mix(col, col * vec3(0.70, 0.62, 0.55), clamp(vAO, 0.0, 1.0) * 0.45);

        // 两眼下方淡定水平细嘴线（开心时温柔微扬，庆祝时小小张口）
        float front = smoothstep(0.16, 0.22, p.z);
        float hw = ${NAIWA_MOUTH.halfW.toFixed(3)};
        float mx = p.x / hw;
        float my = ${NAIWA_MOUTH.y.toFixed(3)} + (0.004 + 0.016 * uSmile) * mx * mx - 0.010 * uSmile;
        float th = mix(0.0042, 0.0022, smoothstep(0.35, 1.0, abs(mx)));
        float dl = min(th - abs(p.y - my), (1.0 - abs(mx)) * 0.04);
        col = mix(col, ${hex3("#3B2412")}, nwAA(dl) * front * (1.0 - uOpen * 0.8));
        if (uOpen > 0.01) {
          float ow = 0.050 * mix(0.6, 1.0, uOpen);
          float ox = p.x / ow;
          float bot = my - 0.034 * uOpen * (1.0 - clamp(ox * ox, 0.0, 1.0));
          float dO = min(min(my + 0.002 - p.y, p.y - bot), (1.0 - abs(ox)) * 0.03);
          vec3 inner = mix(${hex3("#5A1E16")}, ${hex3("#E9766C")}, smoothstep(bot + 0.016 * uOpen, bot + 0.002, p.y) * exp(-ox * ox * 2.0));
          col = mix(col, inner, nwAA(dO) * front * step(abs(ox), 1.0));
        }
        if (uShock > 0.05) {
          vec2 so = (p.xy - vec2(0.0, ${NAIWA_MOUTH.y.toFixed(3)} - 0.010)) / vec2(0.020, 0.018);
          col = mix(col, ${hex3("#5A1E16")}, nwAA((1.0 - length(so)) * 0.02) * front * smoothstep(0.05, 0.4, uShock));
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

/** 大圆球眼：鲜嫩春绿瞳环 + 亮黑大圆瞳仁 + 白色高光点（零黑眼圈）。 */
function eyeMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLightDir: { value: LIGHT_DIR() },
      uLook: { value: new THREE.Vector2() },
      uLid: { value: 0 },
      uHappy: { value: 0 },
      uShock: { value: 0 },
    },
    vertexShader: makeVert(),
    fragmentShader: `
      uniform vec2 uLook;
      uniform float uLid;
      uniform float uHappy;
      uniform float uShock;
      ${FRAG_HEAD}
      void main() {
        vec3 n = normalize(vN);
        vec3 v = normalize(vV);
        vec3 l = normalize(uLightDir);
        vec2 ep = vLocal.xy;
        float r = length(ep);
        vec2 pc = vec2(clamp(uLook.x, -0.26, 0.26), clamp(uLook.y, -0.20, 0.18));
        float rp = length(ep - pc);
        float pupilR = mix(0.50, 0.38, clamp(uShock, 0.0, 1.0));
        vec3 iris = mix(${hex3(NAIWA_PALETTE.iris)}, ${hex3(NAIWA_PALETTE.irisLight)}, smoothstep(0.4, -0.8, ep.y));
        iris = mix(iris, iris * 0.78, smoothstep(0.86, 0.99, r));
        vec3 col = iris;
        col = mix(col, ${hex3("#050607")}, nwAA(pupilR - rp));
        col *= mix(0.92, 1.05, smoothstep(-0.5, 0.6, dot(n, l)));
        float g1 = nwAA(0.150 - length(ep - pc - vec2(0.16, 0.19)));
        float g2 = nwAA(0.062 - length(ep - pc - vec2(-0.17, -0.15)));
        col = mix(col, vec3(1.0), max(g1, g2 * 0.85));
        col += vec3(1.0) * nwSpec(n, v, l, 70.0) * 0.30;
        // 明黄眼皮：眨眼 / 睡眠 / 开心眯眼
        float lidLevel = mix(1.10, -1.10, clamp(uLid, 0.0, 1.0)) - 0.10 * ep.x * ep.x * uLid;
        float lidM = 1.0 - nwAA(lidLevel - ep.y);
        vec3 lid = ${hex3(NAIWA_PALETTE.skin)} * (0.62 + 0.38 * clamp((dot(n, l) + 0.5) / 1.5, 0.0, 1.0));
        col = mix(col, lid, lidM);
        float crease = exp(-pow((ep.y - lidLevel) / 0.06, 2.0)) * smoothstep(0.92, 0.55, abs(ep.x)) * smoothstep(0.05, 0.25, uLid) * (1.0 - smoothstep(0.80, 0.95, uLid));
        col = mix(col, ${hex3("#5C3A12")}, crease * 0.7);
        float closed = max(smoothstep(0.80, 0.95, uLid), smoothstep(0.35, 0.70, uHappy));
        if (closed > 0.001) {
          float hp = smoothstep(0.35, 0.70, uHappy) / max(closed, 1e-4);
          float arcY = mix(0.02 + 0.30 * ep.x * ep.x, 0.24 - 0.46 * ep.x * ep.x, hp);
          float dA = min(0.085 - abs(ep.y - arcY), 0.70 - abs(ep.x));
          col = mix(col, mix(lid, ${hex3("#4A2E10")}, nwAA(dA)), closed);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

/** 渐变肢端：明黄 → 深橄榄棕（手腕 / 脚踝自然渐变），aGrad 0=明黄 1=深棕。 */
function gradientLimbMaterial({ ao = false, ankleHeight = false } = {}) {
  // ankleHeight：脚掌按「腿管同一坐标系」下距踝心的高度逐顶点求渐变（随抬脚 / 踢腿旋转实时校正，与腿管严格同色）
  const vert = ankleHeight
    ? makeVert({ ao, extra: "uniform vec3 uUp; uniform float uAnkleTop; uniform float uAnkleBot; varying float vGrad;" })
      .replace("vLocal = position;", "vLocal = position; vGrad = 1.0 - smoothstep(uAnkleBot, uAnkleTop, dot(uUp, position));")
    : makeVert({ ao, extra: "attribute float aGrad; varying float vGrad;" }).replace("vLocal = position;", "vLocal = position; vGrad = aGrad;");
  return new THREE.ShaderMaterial({
    uniforms: {
      uLightDir: { value: LIGHT_DIR() },
      uGradStart: { value: 0.0 },
      uGradEnd: { value: 1.0 },
      uUp: { value: V(0, 1, 0) },
      uAnkleTop: { value: NAIWA_ANKLE_GRAD.top },
      uAnkleBot: { value: NAIWA_ANKLE_GRAD.bottom },
    },
    vertexShader: vert,
    fragmentShader: `
      uniform float uGradStart;
      uniform float uGradEnd;
      varying float vGrad;
      ${FRAG_HEAD}
      void main() {
        vec3 n = normalize(vN);
        vec3 v = normalize(vV);
        vec3 l = normalize(uLightDir);
        float g = smoothstep(uGradStart, uGradEnd, vGrad);
        vec3 brown = mix(${hex3(NAIWA_PALETTE.paw)}, ${hex3(NAIWA_PALETTE.pawDeep)}, smoothstep(0.55, 1.0, g));
        vec3 base = mix(${hex3(NAIWA_PALETTE.skin)}, brown, g);
        vec3 col = nwSoft(base, n, v, l, 0.50, mix(0.14, 0.10, g), base * 1.2 + 0.03);
        col += vec3(1.0, 0.96, 0.85) * nwSpec(n, v, l, 40.0) * mix(0.06, 0.04, g);
        col = mix(col, col * vec3(0.55, 0.48, 0.42), clamp(vAO, 0.0, 1.0) * 0.60);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function addGradAttr(geo, fn) {
  const pos = geo.attributes.position;
  const a = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) a[i] = fn(pos.getX(i), pos.getY(i), pos.getZ(i));
  geo.setAttribute("aGrad", new THREE.BufferAttribute(a, 1));
  return geo;
}

/* ==================== 动态柔软管（袖管 / 腿管）逐帧更新 ==================== */
function createDynamicTube(segs, radial) {
  const ring = radial + 1;
  const count = (segs + 1) * ring + 1;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const grad = new Float32Array(count);
  const index = [];
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * ring + j, b = a + 1, c = (i + 1) * ring + j, d = c + 1;
      index.push(a, b, c, b, d, c);
    }
  }
  // 末端圆润封口（藏入袖口 / 脚掌内）
  const tip = (segs + 1) * ring;
  for (let j = 0; j < radial; j++) index.push(segs * ring + j, segs * ring + j + 1, tip);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute("aGrad", new THREE.BufferAttribute(grad, 1));
  geo.setIndex(index);
  const T = V(), N = V(), B = V(), C = V(), prevN = V(1, 0, 0), hookN = V();
  function update(centerAt, tangentAt, radiusAt, gradAt = null, refNormal = null, normalHook = null) {
    if (refNormal) prevN.copy(refNormal);
    else prevN.set(1, 0, 0);
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      centerAt(t, C);
      tangentAt(t, T);
      N.copy(prevN).addScaledVector(T, -prevN.dot(T));
      if (N.lengthSq() < 1e-8) N.set(0, 0, 1).addScaledVector(T, -T.z);
      N.normalize();
      prevN.copy(N);
      B.crossVectors(T, N).normalize();
      const r = radiusAt(t);
      for (let j = 0; j <= radial; j++) {
        const phi = (j / radial) * Math.PI * 2;
        const cx = Math.cos(phi), sx = Math.sin(phi);
        const nx = N.x * cx + B.x * sx, ny = N.y * cx + B.y * sx, nz = N.z * cx + B.z * sx;
        const k = (i * ring + j) * 3;
        pos[k] = C.x + nx * r;
        pos[k + 1] = C.y + ny * r;
        pos[k + 2] = C.z + nz * r;
        hookN.set(nx, ny, nz);
        if (normalHook) normalHook(pos[k], pos[k + 1], pos[k + 2], hookN);
        nor[k] = hookN.x;
        nor[k + 1] = hookN.y;
        nor[k + 2] = hookN.z;
        // gradAt(t, y)：第二参数为该顶点真实高度（腿管倾斜时按顶点高度取渐变，与脚掌逐顶点严格对齐）
        grad[i * ring + j] = gradAt ? gradAt(t, pos[k + 1]) : 0;
      }
    }
    const k = tip * 3;
    centerAt(1, C);
    tangentAt(1, T);
    pos[k] = C.x + T.x * radiusAt(1) * 0.6;
    pos[k + 1] = C.y + T.y * radiusAt(1) * 0.6;
    pos[k + 2] = C.z + T.z * radiusAt(1) * 0.6;
    nor[k] = T.x;
    nor[k + 1] = T.y;
    nor[k + 2] = T.z;
    grad[tip] = gradAt ? gradAt(1, pos[k + 1]) : 0;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.normal.needsUpdate = true;
    geo.attributes.aGrad.needsUpdate = true;
    geo.computeBoundingSphere();
  }
  return { geo, update };
}

function mirrorGeometryX(src) {
  const geo = src.clone();
  const p = geo.attributes.position.array;
  const n = geo.attributes.normal.array;
  for (let i = 0; i < p.length; i += 3) {
    p[i] = -p[i];
    n[i] = -n[i];
  }
  const idx = geo.index.array;
  for (let i = 0; i < idx.length; i += 3) {
    const t = idx[i + 1];
    idx[i + 1] = idx[i + 2];
    idx[i + 2] = t;
  }
  geo.attributes.position.needsUpdate = true;
  geo.attributes.normal.needsUpdate = true;
  geo.index.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

function buildLegendAtlas(items, maxAniso = 8) {
  const size = 1024, cols = 8, rows = 8, cell = size / cols, scale = cell / 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  g.lineWidth = Math.max(1, 2.2 * scale);
  items.forEach((item, idx) => {
    const ox = (idx % cols) * cell, oy = Math.floor(idx / cols) * cell;
    const wide = item.text.length > 1;
    g.font = wide
      ? `800 ${Math.round(40 * scale)}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif`
      : `900 ${Math.round(72 * scale)}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif`;
    g.fillStyle = item.ink;
    g.strokeStyle = item.ink;
    g.strokeText(item.text, ox + cell * 0.5, oy + cell * (70 / 128));
    g.fillText(item.text, ox + cell * 0.5, oy + cell * (70 / 128));
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = Math.max(1, Math.min(8, maxAniso));
  return { tex, cols, rows, size };
}

/* ==================== 3D 圣诞奶娃键盘宠主入口 ==================== */
export function createNaiwaLive(canvas) {
  const urlPerf = typeof location !== "undefined" ? new URLSearchParams(location.search).get("perf") : null;
  let tier = urlPerf === "low" || urlPerf === "high"
    ? urlPerf
    : ((navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4 ? "low" : "high");
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: false, powerPreference: tier === "low" ? "low-power" : "default" });
  } catch (err) {
    console.warn("live3d-naiwa unavailable", err);
    return null;
  }
  if (!urlPerf && tier === "high") {
    try {
      const gl = renderer.getContext();
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      const gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "") : "";
      if (/swiftshader|llvmpipe|software|basic render|mali-4/i.test(gpu)) tier = "low";
    } catch {}
  }
  const isLow = tier === "low";
  let maxDpr = isLow ? 1.5 : 2;
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(maxDpr, window.devicePixelRatio || 1));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(NAIWA_CAMERA.fov, 1, 0.1, 60);
  const CAM_POS = V(...NAIWA_CAMERA.pos);
  const CAM_LOOK = V(...NAIWA_CAMERA.look);
  camera.position.copy(CAM_POS);
  camera.lookAt(CAM_LOOK);

  /* ---------- 暖圣诞机械键盘 ---------- */
  const board = new THREE.Group();
  board.position.y = KB_Y;
  scene.add(board);
  const keyList = [];
  const accentLabels = new Set(["ret", "`"]);
  const modLabels = new Set(["tab", "caps", "shift", "ctrl", "alt", "cmd", "del"]);
  const specs = [];
  ROWS.forEach((row, r) => {
    const units = row.reduce((s, [, w]) => s + w, 0);
    let cursor = -units / 2;
    for (const [label, w] of row) {
      const x = DESK_DX - (cursor + w / 2) * UNIT;
      const z = Z0 + (ROWS.length - 1 - r + 0.5) * UNIT;
      const special = accentLabels.has(label) || modLabels.has(label);
      specs.push({
        label, x, z, w,
        base: new THREE.Color(accentLabels.has(label) ? KB_PAL.accent : modLabels.has(label) ? KB_PAL.mod : KB_PAL.key),
        text: SHOW[label] ?? label,
        ink: special ? "#fdf6f0" : "#4a1f14",
        faceW: Math.min(w * UNIT - 0.042, 0.42),
        faceD: UNIT - 0.042,
      });
      cursor += w;
    }
  });
  const capMat = new THREE.ShaderMaterial({
    vertexShader: `
      varying vec3 vColor; varying float vTop;
      void main() {
        #ifdef USE_INSTANCING_COLOR
          vColor = instanceColor;
        #else
          vColor = vec3(1.0);
        #endif
        vTop = step(0.5, normal.y);
        vec4 lp = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          lp = instanceMatrix * lp;
        #endif
        gl_Position = projectionMatrix * modelViewMatrix * lp;
      }
    `,
    fragmentShader: `
      varying vec3 vColor; varying float vTop;
      void main() {
        gl_FragColor = vec4(mix(vColor * vec3(0.80, 0.72, 0.66), vColor, vTop), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const capGeo = roundedSlab(UNIT - 0.024, UNIT - 0.024, 0.04, 0.086, isLow ? 3 : 5);
  const capMesh = new THREE.InstancedMesh(capGeo, capMat, specs.length);
  const dummy = new THREE.Object3D();
  const atlas = buildLegendAtlas(specs, renderer.capabilities?.getMaxAnisotropy?.() || 1);
  const lPos = new Float32Array(specs.length * 12);
  const lUv = new Float32Array(specs.length * 8);
  const lIdx = [];
  const eps = 1.5 / atlas.size;
  specs.forEach((s, i) => {
    dummy.position.set(s.x, 0.02, s.z);
    dummy.scale.set(s.w, 1, 1);
    dummy.updateMatrix();
    capMesh.setMatrixAt(i, dummy.matrix);
    capMesh.setColorAt(i, s.base);
    const col = i % atlas.cols, row = Math.floor(i / atlas.cols);
    const u0 = col / atlas.cols + eps, u1 = (col + 1) / atlas.cols - eps;
    const v1 = 1 - row / atlas.rows - eps, v0 = 1 - (row + 1) / atlas.rows + eps;
    const hw = s.faceW / 2, hd = s.faceD / 2, fy = 0.112;
    lPos.set([s.x - hw, fy, s.z - hd, s.x + hw, fy, s.z - hd, s.x - hw, fy, s.z + hd, s.x + hw, fy, s.z + hd], i * 12);
    lUv.set([u1, v0, u0, v0, u1, v1, u0, v1], i * 8);
    const b = i * 4;
    lIdx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    keyList.push({ label: s.label, x: s.x, z: s.z, w: s.w, base: s.base, lit: false, prevLit: false });
  });
  capMesh.instanceMatrix.needsUpdate = true;
  if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;
  const legendGeo = new THREE.BufferGeometry();
  legendGeo.setAttribute("position", new THREE.BufferAttribute(lPos, 3));
  legendGeo.setAttribute("uv", new THREE.BufferAttribute(lUv, 2));
  legendGeo.setIndex(lIdx);
  board.add(capMesh, new THREE.Mesh(legendGeo, new THREE.MeshBasicMaterial({ map: atlas.tex, transparent: true })));
  const boardW = NAIWA_LAYOUT.boardW, boardD = NAIWA_LAYOUT.boardD;
  const boardDeck = new THREE.Mesh(roundedSlab(boardW + 0.08, boardD + 0.08, 0.15, 0.05, 5), new THREE.MeshBasicMaterial({ color: KB_PAL.board }));
  boardDeck.position.set(DESK_DX, -0.022, Z0 + 2.5 * UNIT);
  const boardBase = new THREE.Mesh(roundedSlab(boardW, boardD, 0.13, 0.072, 5), new THREE.MeshBasicMaterial({ color: KB_PAL.deck }));
  boardBase.position.set(DESK_DX, 0, Z0 + 2.5 * UNIT);
  board.add(boardDeck, boardBase);

  const MOUSE_AT = V(DESK_DX - boardW / 2 - NAIWA_LAYOUT.mouseGap, KB_Y, Z0 + 1.6 * UNIT);
  const mouseRig = createDesignerMouse3D({
    at: MOUSE_AT,
    isLow,
    rim: 0x7a2a20,
    skirt: "#c83e32",
    palm: "#fdf6f0",
    button: "#fffaf5",
    seam: "#7a2a20",
    ao: "#e8c9b8",
    bezel: "#7a2a20",
    channel: "#4a1812",
    wheel: "#3f7a4e",
    wheelRing: "#2f5e3c",
    hit: KB_PAL.hit,
    emblem: "naiwa",
  });
  const mouse = mouseRig.group;
  scene.add(mouse);

  /* ---------- 奶娃本体 + 圣诞装扮 ---------- */
  const petRoot = new THREE.Group();
  petRoot.position.set(0, 0, PET_Z);
  petRoot.scale.setScalar(PET_SCALE);
  scene.add(petRoot);
  const bodyGroup = new THREE.Group();
  petRoot.add(bodyGroup);

  const spineQuat = { value: new THREE.Vector4(0, 0, 0, 1) };
  const geos = buildNaiwaSculptGeometries(isLow);
  const hitHead = [];
  const hitBody = [];
  const add = (parent, geo, mat, list = null, order = 1) => {
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = order;
    m.frustumCulled = false;
    parent.add(m);
    if (list) list.push(m);
    return m;
  };

  const bodyMat = bodyMaterial(spineQuat);
  add(bodyGroup, geos.body, bodyMat, hitBody, 1);
  const coatMat = plushMaterial({ base: NAIWA_PALETTE.coat, rim: "#D9574C", rimAmt: 0.22, grain: 0.12, grainScale: 95, spine: spineQuat, ao: true, aoAmt: 0.50, side: THREE.DoubleSide });
  add(bodyGroup, geos.coat, coatMat, hitBody, 1);
  const furSpineMat = plushMaterial({ base: NAIWA_PALETTE.fur, rim: "#FFFFFF", rimAmt: 0.18, grain: 0.16, grainScale: 140, spine: spineQuat });
  add(bodyGroup, geos.trim, furSpineMat, hitBody, 2);
  add(bodyGroup, geos.collar, furSpineMat, hitBody, 2);
  add(bodyGroup, geos.hem, furSpineMat, hitBody, 2);
  const beltMat = plushMaterial({ base: NAIWA_PALETTE.belt, rim: "#6A5A52", rimAmt: 0.30, grain: 0.0, gloss: 0.50, glossPow: 34, spine: spineQuat });
  add(bodyGroup, geos.belt, beltMat, hitBody, 2);
  const goldMat = plushMaterial({ base: NAIWA_PALETTE.buckle, rim: "#FFE7A8", rimAmt: 0.40, grain: 0.0, gloss: 0.95, glossPow: 22, wrap: 0.35, spine: spineQuat });
  {
    const bz = frontZ(evalNaiwaCoatOuterSDF, 0, NAIWA_COAT.beltY);
    const bn = sdfGrad(evalNaiwaCoatOuterSDF, 0, NAIWA_COAT.beltY, bz, V());
    const bq = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), bn);
    const bp = V(0, NAIWA_COAT.beltY, bz).addScaledVector(bn, 0.030);
    const bGeo = geos.buckle.clone().applyQuaternion(bq).translate(bp.x, bp.y, bp.z);
    const pinGeo = new THREE.CylinderGeometry(0.0075, 0.0075, 0.058, 12);
    pinGeo.rotateZ(Math.PI / 2);
    pinGeo.translate(-0.018, 0, 0.010);
    pinGeo.applyQuaternion(bq).translate(bp.x, bp.y, bp.z);
    add(bodyGroup, bGeo, goldMat, hitBody, 3);
    add(bodyGroup, pinGeo, goldMat, hitBody, 3);
  }

  // 头部挂点：与脊柱满权重旋转严格一致（y >= y1 区域）
  const PIVOT = V(0, NAIWA_SPINE.pivotY, NAIWA_SPINE.pivotZ);
  const spineTop = new THREE.Group();
  spineTop.position.copy(PIVOT);
  bodyGroup.add(spineTop);
  const headInner = new THREE.Group();
  headInner.position.copy(PIVOT).negate();
  spineTop.add(headInner);

  const eyeGeo = new THREE.SphereGeometry(1, isLow ? 18 : 30, isLow ? 14 : 22);
  const eyeMats = [];
  const eyes = [];
  for (const side of [-1, 1]) {
    const em = eyeMaterial();
    const e = evalNaiwaEyePose(side);
    const m = add(headInner, eyeGeo, em, hitHead, 2);
    m.position.set(e.x, e.y, e.z);
    m.quaternion.copy(e.quat);
    m.scale.set(NAIWA_EYE.r, NAIWA_EYE.r, NAIWA_EYE.r * 0.80);
    eyeMats.push(em);
    eyes.push(m);
  }
  const beardMat = plushMaterial({ base: NAIWA_PALETTE.beard, rim: "#FFFFFF", rimAmt: 0.18, grain: 0.18, grainScale: 160, ao: true, aoAmt: 0.62, aoTint: "vec3(0.66, 0.58, 0.50)" });
  add(headInner, geos.beard, beardMat, hitHead, 2);

  const furMat = plushMaterial({ base: NAIWA_PALETTE.fur, rim: "#FFFFFF", rimAmt: 0.18, grain: 0.16, grainScale: 140 });
  const redMat = plushMaterial({ base: NAIWA_PALETTE.hat, rim: "#D9574C", rimAmt: 0.22, grain: 0.12, grainScale: 110 });
  const hat = new THREE.Group();
  hat.name = "naiwa-santa-hat";
  headInner.add(hat);
  // 以帽檐圈中心为枢轴的微幅右倾 + 前沿微抬（旧版绕身体原点旋转会把帽子整体甩向右侧）
  hat.position.set(0, NAIWA_HAT.brimY, 0);
  hat.rotation.set(NAIWA_HAT.tiltX, 0, NAIWA_HAT.tiltZ);
  add(hat, geos.hatBrim, furMat, hitHead, 2);
  const hatTail = new THREE.Group();
  hat.add(hatTail);
  add(hatTail, geos.hatCone, redMat, hitHead, 2);
  const pompom = add(hatTail, geos.pompom, furMat, hitHead, 3);
  pompom.position.copy(evalNaiwaHatCurve(1));

  const headFrame = new THREE.Group();
  headFrame.position.set(0, 1.98, 0);
  headInner.add(headFrame);

  // 礼物袋：按袋身中心高度的脊柱权重刚性跟随
  const sackPivot = new THREE.Group();
  sackPivot.position.copy(PIVOT);
  bodyGroup.add(sackPivot);
  const sackInner = new THREE.Group();
  sackInner.position.copy(PIVOT).negate();
  sackPivot.add(sackInner);
  const sackGroup = new THREE.Group();
  sackGroup.position.set(NAIWA_SACK.x, NAIWA_SACK.y, NAIWA_SACK.z);
  sackGroup.rotation.set(NAIWA_SACK.rotX, NAIWA_SACK.rotY, NAIWA_SACK.rotZ);
  sackGroup.scale.setScalar(NAIWA_SACK.scale);
  sackInner.add(sackGroup);
  const sackMat = plushMaterial({ base: NAIWA_PALETTE.coat, rim: "#D9574C", rimAmt: 0.22, grain: 0.12, grainScale: 80, ao: true, aoAmt: 0.70 });
  add(sackGroup, geos.sack, sackMat, hitBody, 1);
  const vinyl = (hex, gloss = 0.35) => plushMaterial({ base: hex, rimAmt: 0.18, grain: 0.0, gloss, glossPow: 30 });
  const gift1 = buildMiniGift(vinyl(NAIWA_PALETTE.giftCream, 0.25), vinyl("#C8282E", 0.45), 0.160, 0.142, 0.142, isLow);
  gift1.position.set(-0.045, 0.375, 0.035);
  gift1.rotation.set(0.10, 0.35, 0.16);
  const gift2 = buildMiniGift(vinyl(NAIWA_PALETTE.giftMoss, 0.25), vinyl(NAIWA_PALETTE.buckle, 0.75), 0.146, 0.132, 0.136, isLow);
  gift2.position.set(0.075, 0.350, -0.055);
  gift2.rotation.set(-0.12, -0.42, -0.24);
  sackGroup.add(gift1, gift2);
  {
    // 袋口红绒束带：绕上左后肩，搭在肩头后侧（位于手臂肩根后方）
    sackGroup.updateMatrix();
    const lip = V(-0.135, 0.300, 0.050).applyMatrix4(sackGroup.matrix);
    const pts = [lip];
    for (const p of NAIWA_SACK_STRAP) {
      const q = V(p[0], p[1], p[2]);
      const g = V();
      for (let k = 0; k < 6; k++) {
        const d = evalNaiwaCoatOuterSDF(q.x, q.y, q.z) - 0.026;
        sdfGrad(evalNaiwaCoatOuterSDF, q.x, q.y, q.z, g);
        q.addScaledVector(g, -d);
      }
      pts.push(q);
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal");
    add(sackInner, new THREE.TubeGeometry(curve, isLow ? 20 : 40, 0.026, isLow ? 8 : 12, false), redMat, hitBody, 2);
    const knot = add(sackInner, new THREE.SphereGeometry(0.040, 14, 12), redMat, hitBody, 2);
    knot.position.copy(pts[pts.length - 1]);
    knot.scale.set(1.0, 0.8, 1.1);
  }

  // 双臂：红绒柔软袖管 + 奶白厚袖口 + 深橄榄棕三趾小短爪
  const sleeveMat = plushMaterial({ base: NAIWA_PALETTE.coat, rim: "#D9574C", rimAmt: 0.22, grain: 0.12, grainScale: 95 });
  const handMat = gradientLimbMaterial({ ao: true });
  handMat.uniforms.uGradStart.value = 0.0;
  handMat.uniforms.uGradEnd.value = 1.0;
  const handGeoL = addGradAttr(geos.hand, (x, y) => mix(0.55, 1.0, smooth(-0.04, 0.10, y)));
  const handGeoR = mirrorGeometryX(handGeoL);
  const cuffGeo = (() => {
    const N = isLow ? 36 : 60;
    const centers = [], normals = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      centers.push(V(Math.cos(a) * 0.086, 0, Math.sin(a) * 0.086));
      normals.push(V(Math.cos(a), 0, Math.sin(a)));
    }
    return buildSweep(centers, normals, {
      closed: true,
      radial: isLow ? 10 : 14,
      radiusAt: (u, phi) => {
        const r = 0.040 * (1 + 1.1 * fluffLump(u * 0.5, phi, 5.3));
        return [r * 0.95, r * 1.12];
      },
    });
  })();
  const SEGS = isLow ? 14 : 22;
  const RAD = isLow ? 10 : 16;
  const arms = {};
  for (const sideKey of ["L", "R"]) {
    const side = sideKey === "L" ? -1 : 1;
    const tube = createDynamicTube(SEGS, RAD);
    const sleeve = add(bodyGroup, tube.geo, sleeveMat, hitBody, 1);
    const cuff = add(bodyGroup, cuffGeo, furMat, hitBody, 2);
    const hand = add(bodyGroup, side < 0 ? handGeoL : handGeoR, handMat, hitBody, 2);
    cuff.matrixAutoUpdate = false;
    hand.matrixAutoUpdate = false;
    arms[sideKey] = {
      side,
      key: sideKey,
      tube,
      sleeve,
      cuff,
      hand,
      pos: V(side * NAIWA_POSES.rest.x, NAIWA_POSES.rest.y, NAIWA_POSES.rest.z),
      wristDir: V(0, -1, 0),
      back: V(side, 0, 0),
      from: V(),
      to: V(),
      tapAt: -1e9,
      keys: new Set(),
      worldX: 0,
      worldZ: 0,
      curve: null,
    };
  }

  // 双腿：明黄长腿在脚踝处渐变深橄榄棕 + 外八扁平三趾蹼脚
  const legMat = gradientLimbMaterial({ ao: false });
  legMat.uniforms.uGradStart.value = 0.0;
  legMat.uniforms.uGradEnd.value = 1.0;
  // 左右脚各一份材质：uUp 为腿管坐标系竖直方向在该脚局部空间中的朝向（逐帧随脚掌旋转更新）
  // 脚掌局部原点即踝心：与腿管同一条高度渐变曲线
  const footGeoL = geos.foot;
  const footGeoR = mirrorGeometryX(footGeoL);
  const legs = {};
  for (const sideKey of ["L", "R"]) {
    const side = sideKey === "L" ? -1 : 1;
    const tube = createDynamicTube(isLow ? 10 : 16, isLow ? 10 : 16);
    const mesh = add(petRoot, tube.geo, legMat, hitBody, 1);
    const footMat = gradientLimbMaterial({ ao: false, ankleHeight: true });
    const foot = add(petRoot, side < 0 ? footGeoL : footGeoR, footMat, hitBody, 1);
    legs[sideKey] = { side, tube, mesh, foot, footMat, lift: 0 };
  }

  /* ---------- 共享控制器 ---------- */
  const hitColor = new THREE.Color(KB_PAL.hit);
  const kbReveal = createKeyboardReveal(board, mouse);
  const edgePeek = createEdgePeekController({ camera, ...NAIWA_EDGE_PEEK });

  const themeCtrl = createThemeController({
    skinId: "naiwa",
    head: headFrame,
    boardBase,
    boardDeck,
    wheel: mouseRig.wheel,
    keyList,
    capMesh,
    hitColor,
    modLabels,
    accentLabels,
    anchor: {
      rx: 0.235,
      topY: NAIWA_BODY.topY - 1.98,
      eyeY: NAIWA_EYE.y - 1.98,
      frontZ: 0.25,
      scale: 0.62,
      byType: {
        crown: { topY: NAIWA_BODY.topY - 1.98 - 0.02, offsetX: 0, offsetZ: 0.0, rotZ: -0.05, rotX: 0.05, scale: 0.72 },
        halo: { topY: NAIWA_BODY.topY - 1.98, haloOffsetY: 0.20, scale: 0.62 },
        headphones: { topY: NAIWA_BODY.topY - 1.98, bandRx: 0.205, bandY: 0.04, cupRx: 0.235, cupY: 0.0, z: 0.0, scale: 0.55 },
        visor: { rx: 0.25, frontZ: 0.30, eyeY: NAIWA_EYE.y - 1.98, scale: 0.55 },
      },
    },
    onAccessoryChange: (hw) => {
      hat.visible = !hw.hideNative;
      bodyMat.uniforms.uHatAO.value = hw.hideNative ? 0 : 1;
    },
  });
  // 圣诞奶娃专属暖雪花 / 暖金 Zzz / 思考泡（摸头呼噜时飘出暖心雪花星光）
  const ipVfx = createIpVfxController(scene, {
    motif: "frost",
    scale: NAIWA_VFX.scale,
    bounds: { minX: -1.85, maxX: 1.85, minY: 0.80, maxY: 3.20, minZ: -0.90, maxZ: 1.20 },
    snoreEnabled: false,
    palette: {
      zzzStroke: "#7a2a20",
      zzzTop: "#fffaf2",
      zzzMid: "#ffe7a3",
      zzzBot: "#f5b941",
      bubbleTint: "#ffe9c8",
      motifStroke: "#a8322a",
      motifFillA: "#ffffff",
      motifFillB: "#ffd9cf",
    },
  });

  /* ---------- 状态 ---------- */
  const held = new Set();
  const heldAt = new Map();
  let mouseNow = false;
  let lastKeyAt = -1e9;
  let lastTick = performance.now();
  let lastSide = "L";
  let disposed = false;
  const RISE = 52;
  const FALL = 74;
  const STRIKE = RISE + FALL;
  const S = {
    phase: 0,
    typeAmt: 0, mouseAmt: 0, petAmt: 0, shieldAmt: 0, aiThinkAmt: 0, waveAmt: 0, cheerAmt: 0, grabAmt: 0, peekAmt: 0, hoverAmt: 0,
    shiftX: 0, drop: 0, pitch: 0, yaw: 0, roll: 0,
    gazeX: 0, gazeY: 0, lid: 0, happy: 0, smile: 0, open: 0, shock: 0,
    blinkAt: performance.now() + 2600, blinkUntil: 0,
    jumpAt: -1e9, cheerUntil: -1e9, waveAt: -1e9, aiNextWaveAt: 0, lastAiCelebrateAt: 0,
    act: null, actStart: 0, actDur: 0, actNextAt: performance.now() + 16000, actAmt: 0,
    lastInteractAt: performance.now(),
    hatRz: 0, hatRzV: 0, hatRx: 0, hatRxV: 0,
    mouseClick: 0, dirX: 0, dirY: 0, followAmt: 0,
    animating: true,
  };
  const ACTS = ["belly_pat", "pom_shake", "doze"];

  function notifyInteraction(t) {
    S.lastInteractAt = t;
    if (S.act) S.act = null;
    S.actNextAt = Math.max(S.actNextAt, t + 15000 + Math.random() * 12000);
  }

  const keysNamed = (label) => keyList.filter((k) => k.label === label);
  function choose(label) {
    const list = keysNamed(label);
    if (!list.length) return null;
    let key = list[0];
    if (list.length > 1) {
      const sorted = list.slice().sort((a, b) => a.x - b.x);
      key = label === "space" ? sorted[0] : sorted[lastSide === "L" ? 0 : sorted.length - 1];
    }
    let side = key.x < DESK_DX ? "L" : "R";
    if (label === "space") side = mouseNow ? "R" : lastSide === "L" ? "R" : "L";
    if (mouseNow && side === "L") side = "R";
    return { key, side };
  }

  function worldToBody(wx, wy, wz, out) {
    bodyGroup.updateMatrixWorld(true);
    return bodyGroup.worldToLocal(out.set(wx, wy, wz));
  }

  function strike(arm, key) {
    const now = performance.now();
    arm.from.copy(arm.pos);
    arm.worldX = key.x;
    arm.worldZ = key.z;
    arm.tapAt = now;
    lastKeyAt = now;
    lastSide = arm.key;
    S.hatRzV += arm.side * 0.5;
  }

  function press(label) {
    if (!label) return null;
    const now = performance.now();
    notifyInteraction(now);
    held.add(label);
    heldAt.set(label, now);
    const pick = choose(label);
    if (!pick) return null;
    pick.key.lit = true;
    const arm = arms[pick.side];
    arm.keys.add(label);
    strike(arm, pick.key);
    if (label === "ret") S.cheerUntil = Math.max(S.cheerUntil, now + 380);
    return { side: pick.side, label, delay: STRIKE + 60, point: keyPoint(pick.key) };
  }

  function release(label) {
    held.delete(label);
    heldAt.delete(label);
    for (const k of keysNamed(label)) k.lit = false;
    for (const sk of ["L", "R"]) {
      const arm = arms[sk];
      if (!arm.keys.delete(label)) continue;
      if (arm.keys.size) {
        const next = [...arm.keys].pop();
        const pick = choose(next);
        if (pick) strike(arm, pick.key);
      }
    }
  }

  function isMousing(state) {
    if (state.grabbed || state.petting || state.showKeyboard === false) return false;
    if ((state.sleep || 0) >= 0.35) return false;
    const now = state.now ?? performance.now();
    if (state.mouseDown) return true;
    return now - (state.lastMouse ?? -1e12) < 820;
  }

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const headWorld = V();
  function hitTest(x, y) {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    ndc.set((x / w) * 2 - 1, -(y / h) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const vis = (m) => { for (let o = m; o; o = o.parent) if (!o.visible) return false; return true; };
    if (ray.intersectObjects(hitHead.filter(vis), false).length) {
      headFrame.getWorldPosition(headWorld).project(camera);
      return { part: "head", side: ndc.x < headWorld.x ? -1 : 1 };
    }
    for (const sk of ["L", "R"]) {
      if (ray.intersectObject(arms[sk].hand, false).length) return { part: "paw", side: sk === "L" ? -1 : 1 };
    }
    if (ray.intersectObjects(hitBody.filter(vis), false).length) return { part: "body", side: 0 };
    if (board.visible && ray.intersectObjects([board, mouse], true).length) return { part: "desk", side: 0 };
    return null;
  }
  function project(obj, local, out) {
    obj.localToWorld(out.copy(local)).project(camera);
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    return { x: (out.x + 1) * 0.5 * w, y: (1 - out.y) * 0.5 * h };
  }
  const projTmp = V();
  function headPoint() {
    return project(headFrame, V(0, 0.36, 0), projTmp);
  }
  function pawPoint(side) {
    const arm = arms[side];
    if (!arm) return null;
    return project(arm.hand, V(0, 0.06, 0), projTmp);
  }
  function keyPoint(key) {
    if (!key) return null;
    return project(board, V(key.x, 0.11, key.z), projTmp);
  }
  function resize() {
    syncWebGLViewSize(renderer, canvas, camera, maxDpr);
  }

  function poke(part = "body", side = 0) {
    const now = performance.now();
    notifyInteraction(now);
    if (part === "paw") {
      S.waveAt = now;
      return;
    }
    if (part === "desk") {
      const key = ["a", "s", "d", "f", "j", "k", "l", "space"][Math.floor(Math.random() * 8)];
      press(key);
      setTimeout(() => release(key), 120);
      return;
    }
    if (part === "head") {
      S.hatRzV += (side || 1) * 2.2;
      S.cheerUntil = Math.max(S.cheerUntil, now + 600);
      return;
    }
    S.jumpAt = now;
    S.cheerUntil = Math.max(S.cheerUntil, now + 1200);
    S.hatRzV += 2.4;
  }

  // 袖管贴身处法线柔和融合为外套表面法线：袖身与衣身在肩头 / 体侧同一明暗连续过渡，消除生硬隆起棱线
  const cnP = V(), cnN = V(), cnQ = new THREE.Quaternion(), cnQi = new THREE.Quaternion();
  function sleeveContactNormal(px, py, pz, n) {
    cnQ.identity().slerp(qSpine, smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, py));
    cnQi.copy(cnQ).invert();
    cnP.set(px, py - PIVOT.y, pz - PIVOT.z).applyQuaternion(cnQi);
    cnP.y += PIVOT.y;
    cnP.z += PIVOT.z;
    const w = evalNaiwaContactBlend(cnP, cnN);
    if (w <= 0.001) return;
    cnN.applyQuaternion(cnQ);
    n.lerp(cnN, w).normalize();
  }

  /* ---------- 逐帧 ---------- */
  const qSpine = new THREE.Quaternion();
  const eSpine = new THREE.Euler(0, 0, 0, "YXZ");
  const goal = V(), goalB = V(), shoulder = V(), wristDir = V(), back = V(), tmp = V(), tmp2 = V(), legGradP = V();
  const DEFAULT_HIT = { ellipses: [[280, 214, 132, 196]], rects: [[30, 372, 540, 500]] };

  function ease(dt, k) {
    return 1 - Math.exp(-dt * k);
  }

  function frame(state = {}) {
    if (disposed) return;
    const t = state.now ?? performance.now();
    for (const [label, at] of heldAt) if (t - at > 3500) release(label);
    const dt = Math.min(0.11, Math.max(0.001, (t - lastTick) / 1000));
    lastTick = t;
    const viewW = canvas.clientWidth || 0, viewH = canvas.clientHeight || 0;
    if (viewW > 2 && viewH > 2) {
      const pr = Math.min(viewW <= 380 ? Math.max(maxDpr, 2) : maxDpr, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(viewW * pr) || canvas.height !== Math.round(viewH * pr)) resize();
    }

    const show = state.showKeyboard !== false;
    const peekSide = state.peekSide === "left" || state.peekSide === "right" ? state.peekSide : null;
    const peeking = !!peekSide;
    const sleep = clamp(state.sleep || 0, 0, 1);
    const sleepE = smooth(0.15, 0.85, sleep);
    const asleep = sleep > 0.5;
    const grabbed = !!state.grabbed;
    const petting = !!state.petting && !asleep;
    const shielding = !!state.shield && !asleep && !grabbed;
    const ai = state.ai || null;
    const aiWaiting = !!ai?.waiting && !asleep && !grabbed && !petting;
    const celebrateAt = ai?.celebrateAt || 0;
    if (celebrateAt > 0 && celebrateAt !== S.lastAiCelebrateAt && !grabbed) {
      S.lastAiCelebrateAt = celebrateAt;
      S.cheerUntil = t + 1600;
      S.jumpAt = t;
      setTimeout(() => { S.jumpAt = performance.now(); }, 620);
    }
    const cheering = t < S.cheerUntil && !grabbed && !asleep;
    const mousing = show && isMousing(state);
    mouseNow = mousing;
    const typing = show && (held.size > 0 || t - lastKeyAt < 1600);
    const hover = show && t - lastKeyAt < 700 && !asleep && !shielding;
    const rhythmBeat = !show ? clamp(state.rhythmBeat || 0, 0, 1) : 0;
    const aiThinking = shouldActivateAiThinking({
      ai,
      asleep: asleep || sleep > 0.15,
      typing,
      mousing,
      petting,
      grabbed,
      shielding,
      peeking,
      aiWaiting,
      aiCelebrating: cheering,
      extraBlock: rhythmBeat > 0.02,
    });
    const ep = edgePeek.update(state, dt, t, { asleep });
    if (typing || mousing || petting || grabbed || shielding || peeking || cheering || aiWaiting) notifyInteraction(t);

    // 待机治愈小动作导演：轻拍圆肚皮 / 晃晃圣诞帽绒球 / 微打盹（交互即时打断）
    if (!S.act && t >= S.actNextAt && !asleep && !aiThinking && t - S.lastInteractAt > 12000) {
      let kinds = ACTS.filter((k) => k !== "pom_shake" || hat.visible);
      const dbg = state.idleActDebug?.kind;
      S.act = kinds[Math.floor(Math.random() * kinds.length)];
      S.actStart = t;
      S.actDur = S.act === "doze" ? 6200 : 3600;
      void dbg;
    }
    let actKind = S.act;
    let actU = S.act ? (t - S.actStart) / S.actDur : 0;
    if (S.act && actU >= 1) {
      S.act = null;
      actKind = null;
      S.actNextAt = t + 18000 + Math.random() * 22000;
    }
    if (state.idleActDebug?.kind) {
      actKind = state.idleActDebug.kind;
      actU = clamp(state.idleActDebug.u ?? 0.5, 0, 1);
    }
    const actEnvT = actKind ? Math.sin(clamp(actU, 0, 1) * Math.PI) : 0;
    S.actAmt += ((actKind ? 1 : 0) - S.actAmt) * ease(dt, 10);
    const actEnv = Math.min(actEnvT * 1.6, 1) * (state.idleActDebug?.instant ? 1 : S.actAmt);

    // 连续权重
    const to = (cur, on, up = 14, down = 10) => cur + ((on ? 1 : 0) - cur) * ease(dt, on ? up : down);
    S.typeAmt = to(S.typeAmt, typing && !shielding && !grabbed && !cheering && !peeking);
    S.mouseAmt = to(S.mouseAmt, mousing && !shielding && !grabbed && !cheering && !petting && !peeking);
    S.petAmt = to(S.petAmt, petting, 12, 8);
    S.shieldAmt = to(S.shieldAmt, shielding, 16, 11);
    S.aiThinkAmt = to(S.aiThinkAmt, aiThinking, 7.5, 13);
    S.cheerAmt = to(S.cheerAmt, cheering, 16, 10);
    S.grabAmt = to(S.grabAmt, grabbed, 14, 9);
    S.hoverAmt = to(S.hoverAmt, hover, 16, 10);
    S.peekAmt = ep.amt;
    if (aiWaiting && t >= S.aiNextWaveAt) {
      S.waveAt = t;
      S.aiNextWaveAt = t + 1300;
    }
    const wu = (t - S.waveAt) / 940;
    S.waveAmt = to(S.waveAmt, wu >= 0 && wu < 1 && !shielding && !grabbed, 16, 10);

    // 光标跟随（仅眼神 + 轻柔身体转向，保持一体端正）
    let follow = false;
    let pdx = 0, pdy = 0;
    if (sleepE < 0.85 && !(show && t - lastKeyAt < 800)) {
      if (state.pointer && Number.isFinite(state.pointer.x) && viewW > 2) {
        headFrame.getWorldPosition(headWorld).project(camera);
        pdx = (state.pointer.x / viewW) * 2 - 1 - headWorld.x * ep.amt;
        pdy = headWorld.y - (1 - (state.pointer.y / viewH) * 2);
        follow = true;
      } else if (Number.isFinite(state.screenPtrX) && Number.isFinite(state.screenPtrY)) {
        pdx = clamp(state.screenPtrX, -1, 1) * 2;
        pdy = clamp(state.screenPtrY, -1, 1) * 1.3;
        follow = true;
      } else if (state.screenPtr && Number.isFinite(state.screenPtr.x)) {
        pdx = clamp(state.screenPtr.x, -1, 1) * 2;
        pdy = clamp(state.screenPtr.y, -1, 1) * 1.3;
        follow = true;
      }
    }
    S.followAmt = to(S.followAmt, follow, 12, 8);
    const fx = follow ? Math.tanh(pdx * 0.9) : 0;
    const fy = follow ? Math.tanh(pdy * 0.6) : 0;
    S.dirX += (fx - S.dirX) * ease(dt, 12);
    S.dirY += (fy - S.dirY) * ease(dt, 12);
    S.mouseClick += ((state.mouseDown && mousing ? 1 : 0) - S.mouseClick) * ease(dt, 22);

    S.phase += dt * mix(1.8, 0.9, sleepE);
    const breath = Math.sin(S.phase);
    const ju = (t - S.jumpAt) / 560;
    const jumpY = ju >= 0 && ju < 1 ? Math.sin(Math.PI * ju) * 0.30 : 0;

    // 键位中心（打字时身体轻移靠近）
    let keySumX = 0, keyCount = 0;
    for (const sk of ["L", "R"]) {
      const a = arms[sk];
      if (a.keys.size || t - a.tapAt < 340) { keySumX += a.worldX; keyCount++; }
    }
    const shiftT = keyCount && show ? clamp(((keySumX / keyCount) - DESK_DX) * 0.30, -0.30, 0.30) * (1 - S.mouseAmt * 0.5) : 0;
    S.shiftX += (shiftT - S.shiftX) * ease(dt, keyCount ? 12 : 8);

    // 根节点（贴边躲猫猫 / 跳跃 / 抓起 / 节奏）
    const hop = (state.hop || 0) * 0.14;
    const rootX = mix(S.shiftX, ep.rootX, ep.amt);
    const rootY = mix(jumpY + hop + rhythmBeat * 0.04 + S.grabAmt * (0.10 + Math.sin(t / 120) * 0.02), ep.rootY + jumpY * 0.4, ep.amt);
    petRoot.position.set(rootX, rootY, PET_Z);
    petRoot.rotation.set(0, mix((state.previewYaw || 0) + S.dirX * 0.10 * S.followAmt * (1 - S.typeAmt), ep.rootRotY, ep.amt), mix((state.sway || 0) * 0.06, ep.rootRotZ, ep.amt));

    // 身体下沉（打字轻蹲 / 睡眠微瘫），脊柱柔性弯曲（俯身 / 歪头 / 转向）
    const dropT = 0.13 * S.typeAmt + 0.04 * sleepE + 0.03 * (actKind === "doze" ? actEnv : 0) - 0.02 * S.cheerAmt;
    S.drop += (dropT - S.drop) * ease(dt, 12);
    bodyGroup.position.set(0, -S.drop + breath * 0.004, 0);
    const pitchT = 0.32 * S.typeAmt + 0.05 * S.mouseAmt + 0.12 * sleepE + 0.08 * S.shieldAmt + 0.04 * S.aiThinkAmt
      + (follow ? clamp(fy * 0.06, -0.05, 0.08) : 0) + (actKind === "doze" ? 0.12 * actEnv : 0) - 0.06 * S.cheerAmt + breath * 0.008;
    const yawT = clamp(S.dirX * 0.20, -0.22, 0.22) * S.followAmt * (1 - S.typeAmt * 0.6)
      + (keyCount ? clamp((keySumX / keyCount - DESK_DX - S.shiftX) * 0.10, -0.12, 0.12) : 0)
      + computeNaiwaThinkPose({ t, amt: S.aiThinkAmt }).spineYaw * S.aiThinkAmt
      + ep.headTurn * 0.55 * ep.amt;
    const petSide = state.petSide || -1;
    const rollT = petSide * 0.10 * S.petAmt + Math.sin(t / 300) * 0.02 * S.petAmt
      + computeNaiwaThinkPose({ t, amt: S.aiThinkAmt }).spineTilt * S.aiThinkAmt
      + (S.waveAmt > 0.01 ? 0.06 * S.waveAmt : 0)
      + Math.sin(t / 140) * 0.05 * S.cheerAmt
      + (actKind === "pom_shake" ? Math.sin(actU * Math.PI * 6) * 0.09 * actEnv : 0)
      + (actKind === "belly_pat" ? Math.sin(actU * Math.PI * 4) * 0.03 * actEnv : 0)
      + ep.headTilt * 0.6 * ep.amt
      + rhythmBeat * 0.04 * (state.rhythmSide < 0 ? -1 : 1)
      + Math.sin(S.phase * 0.5) * 0.008;
    S.pitch += (pitchT - S.pitch) * ease(dt, 12);
    S.yaw += (yawT - S.yaw) * ease(dt, 10);
    S.roll += (rollT - S.roll) * ease(dt, 10);
    qSpine.setFromEuler(eSpine.set(S.pitch, S.yaw, S.roll));
    spineQuat.value.set(qSpine.x, qSpine.y, qSpine.z, qSpine.w);
    spineTop.quaternion.copy(qSpine);
    const wSack = smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, NAIWA_SACK.y);
    sackPivot.quaternion.identity().slerp(qSpine, wSack);

    // 腿：髋随身体下沉，踝稳稳落地（打字轻踏步、欢呼小踢腿、抓起悬空晃腿）
    for (const sk of ["L", "R"]) {
      const lg = legs[sk];
      const s = lg.side;
      const L = NAIWA_LEG;
      const step = Math.max(0, Math.sin(t / 150 + (s < 0 ? 0 : Math.PI))) * 0.03 * S.typeAmt * (held.size ? 1 : 0.4);
      const kick = (s < 0 ? 1 : 0) * S.cheerAmt * 0.06 + S.grabAmt * (0.05 + Math.sin(t / 110 + s) * 0.03) + ep.amt * (s === ep.outDir ? Math.max(0, ep.legSwing) * 0.10 : 0);
      const hip = V(s * L.hipX, L.hipY - S.drop, L.hipZ);
      const ankle = V(s * L.ankleX, L.ankleY + step + kick, L.ankleZ + kick * 0.6);
      const bend = clamp((hip.y - ankle.y) < 0.55 ? (0.55 - (hip.y - ankle.y)) * 2.2 : 0, 0, 1);
      const knee = hip.clone().lerp(ankle, 0.5).add(V(s * 0.03 * bend, 0, 0.10 * bend));
      const c = { p0: hip, p1: hip.clone().lerp(knee, 0.7), p2: ankle.clone().lerp(knee, 0.7), p3: ankle };
      lg.tube.update(
        (u, out) => evalNaiwaBezier(c, u, out),
        (u, out) => evalNaiwaBezierTangent(c, u, out),
        (u) => mix(L.r0, L.r1, smooth(0, 1, u)),
        (u, py = evalNaiwaBezier(c, u, legGradP).y) => evalNaiwaAnkleGrad(py - ankle.y),
        V(s, 0, 0),
      );
      lg.foot.position.copy(ankle);
      lg.foot.rotation.set(-kick * 0.8, s * L.footYaw, 0);
      lg.footMat.uniforms.uUp.value.set(0, 1, 0).applyQuaternion(_footQi.copy(lg.foot.quaternion).invert());
    }

    // 手臂目标
    bodyGroup.updateMatrixWorld(true);
    for (const sk of ["L", "R"]) {
      const arm = arms[sk];
      const s = arm.side;
      applyNaiwaSpine(naiwaShoulderBind(s), qSpine, shoulder);
      const since = t - arm.tapAt;
      let wDir = null;
      back.set(s * 0.55, 0, 0.85).normalize();
      // 基础：桌前待机 / 无键盘自然垂放
      const base = show ? NAIWA_POSES.deskIdle : NAIWA_POSES.rest;
      goal.set(s * base.x, base.y + breath * 0.010, base.z);
      // 打字：键位击打（抬起 → 落键）
      if (show && arm.tapAt > -1e8 && (since < STRIKE || arm.keys.size)) {
        worldToBody(arm.worldX, KEY_TOP + 0.05, arm.worldZ, tmp);
        const tgt = clampNaiwaTypeTarget(s, tmp);
        if (since < RISE) {
          const u = since / RISE;
          goal.lerpVectors(arm.from, tgt, smooth(0, 1, u));
          goal.y += Math.sin(u * Math.PI) * 0.10;
        } else {
          goal.copy(tgt);
          if (!arm.keys.size) goal.y += smooth(RISE, STRIKE, since) * 0.05;
        }
        wDir = V(0, -0.75, 0.66).normalize();
        back.set(s * 0.25, 1, 0.1).normalize();
        arm.from.copy(goal);
      } else if (S.hoverAmt > 0.01 && show) {
        goalB.set(s * NAIWA_POSES.hover.x, NAIWA_POSES.hover.y, NAIWA_POSES.hover.z);
        goal.lerp(clampNaiwaTypeTarget(s, goalB), S.hoverAmt * (sk === "L" ? 1 - S.mouseAmt : 1));
        wDir = V(0, -0.6, 0.8).normalize();
        back.set(s * 0.25, 1, 0.1).normalize();
      }
      // 动鼠标：左手自然微抬朝向小鼠标（臂展内）
      if (sk === "L" && S.mouseAmt > 0.002) {
        mouse.updateMatrixWorld(true);
        mouse.getWorldPosition(tmp2);
        worldToBody(tmp2.x, tmp2.y + 0.05, tmp2.z, tmp2);
        const mg = computeNaiwaMouseGoal(tmp2, { dirX: S.dirX, dirY: S.dirY, click: S.mouseClick });
        // 自然微抬：只朝小鼠标方向抬到约 95% 臂展，肘部保持柔和弧度（不僵直外伸）
        tmp.subVectors(mg, shoulder);
        const md = tmp.length();
        const mMax = NAIWA_ARM.length * NAIWA_POSES.mouseReach;
        if (md > mMax) mg.copy(shoulder).addScaledVector(tmp, mMax / md);
        goal.lerp(mg, S.mouseAmt);
        wDir = (wDir || V(0, -1, 0)).lerp(V(-0.35, -0.70, 0.62).normalize(), S.mouseAmt).normalize();
        back.lerp(V(-0.1, 1, 0.15), S.mouseAmt).normalize();
      }
      // 待机小动作
      if (actKind && actEnv > 0.002 && S.typeAmt < 0.5 && S.mouseAmt < 0.5) {
        if (actKind === "belly_pat") {
          const pat = Math.max(0, Math.sin(actU * Math.PI * 8 + (s < 0 ? 0 : Math.PI)));
          const BP = NAIWA_POSES;
          goalB.set(s * BP.bellyPat.x, BP.bellyPat.y, BP.bellyPat.z + pat * 0.035);
          goal.lerp(goalB, actEnv);
          wDir = (wDir || V(0, -1, 0)).lerp(V(s * BP.bellyPatDir.x, BP.bellyPatDir.y, BP.bellyPatDir.z).normalize(), actEnv).normalize();
          back.lerp(V(s * BP.bellyPatBack.x, BP.bellyPatBack.y, BP.bellyPatBack.z), actEnv).normalize();
        } else if (actKind === "doze") {
          goalB.set(s * NAIWA_POSES.rest.x * 0.98, NAIWA_POSES.rest.y - 0.02, NAIWA_POSES.rest.z);
          goal.lerp(goalB, actEnv);
        }
      }
      // AI 托腮思考（右侧小手）
      if (sk === "R" && S.aiThinkAmt > 0.002) {
        const tp = computeNaiwaThinkPose({ t, breath, amt: S.aiThinkAmt });
        goal.lerp(tp.pawR, S.aiThinkAmt);
        goal.x += tp.arcX;
        goal.z += tp.arcZ;
        wDir = (wDir || V(0, -1, 0)).lerp(tp.wristDir, S.aiThinkAmt).normalize();
        back.lerp(tp.back, S.aiThinkAmt).normalize();
      }
      // AI 等待招手（右手）/ 摸爪招手
      if (sk === "R" && S.waveAmt > 0.002) {
        goalB.set(NAIWA_POSES.wave.x + Math.sin(t / 72) * 0.08, NAIWA_POSES.wave.y + Math.cos(t / 72) * 0.04, NAIWA_POSES.wave.z);
        goal.lerp(goalB, S.waveAmt);
        wDir = (wDir || V(0, -1, 0)).lerp(V(0.2, 1, 0.1).normalize(), S.waveAmt).normalize();
        back.lerp(V(0, 0, -1), S.waveAmt).normalize();
      }
      // 贴边躲猫猫：扶边 / 外侧挥手
      if (ep.amt > 0.002) {
        const sh = V(shoulder.x, shoulder.y, shoulder.z);
        ep.getPawTarget(sk, bodyGroup, sh, goalB, NAIWA_ARM.length * 1.05);
        goal.lerp(goalB, ep.amt);
        const isWall = (ep.sideSign < 0 ? "L" : "R") === sk;
        const outerDir = V(s * 0.12, -1, 0.1).normalize().lerp(V(0.1, 0.9, 0.2).normalize(), ep.waveAmt).normalize();
        wDir = (wDir || V(0, -1, 0)).lerp(isWall ? V(ep.sideSign * 0.55, -0.45, 0.45).normalize() : outerDir, ep.amt).normalize();
      }
      // 欢呼高举 / 抓起
      if (S.cheerAmt > 0.002) {
        goalB.set(s * NAIWA_POSES.cheer.x, NAIWA_POSES.cheer.y + Math.sin(t / 78 + s) * 0.04, NAIWA_POSES.cheer.z);
        goal.lerp(goalB, S.cheerAmt);
        wDir = (wDir || V(0, -1, 0)).lerp(V(s * 0.25, 1, 0.1).normalize(), S.cheerAmt).normalize();
        back.lerp(V(0, 0, -1), S.cheerAmt).normalize();
      }
      if (S.grabAmt > 0.002) {
        goalB.set(s * NAIWA_POSES.grab.x, NAIWA_POSES.grab.y + Math.sin(t / 120 + s) * 0.03, NAIWA_POSES.grab.z);
        goal.lerp(goalB, S.grabAmt);
        wDir = (wDir || V(0, -1, 0)).lerp(V(s * 0.6, -0.7, 0.1).normalize(), S.grabAmt).normalize();
      }
      // 摸头享受：小手轻捂肚皮
      if (S.petAmt > 0.002) {
        const BP = NAIWA_POSES;
        goalB.set(s * BP.bellyPat.x, BP.bellyPat.y - 0.02, BP.bellyPat.z);
        goal.lerp(goalB, S.petAmt * 0.85 * (1 - S.typeAmt));
        wDir = (wDir || V(0, -1, 0)).lerp(V(s * BP.bellyPatDir.x, BP.bellyPatDir.y, BP.bellyPatDir.z).normalize(), S.petAmt * 0.85).normalize();
        back.lerp(V(s * BP.bellyPatBack.x, BP.bellyPatBack.y, BP.bellyPatBack.z), S.petAmt * 0.85).normalize();
      }
      // 密码捂眼盾（最高优先级）
      if (S.shieldAmt > 0.002) {
        const sh = computeNaiwaShieldTarget(s, S.shieldAmt);
        applyNaiwaSpine(sh.target, qSpine, goalB);
        goal.lerp(goalB, S.shieldAmt);
        goal.x += sh.arcX;
        goal.z += sh.arcZ;
        wDir = (wDir || V(0, -1, 0)).lerp(sh.wristDir.clone().applyQuaternion(qSpine), S.shieldAmt).normalize();
        back.lerp(sh.back.clone().applyQuaternion(qSpine), S.shieldAmt).normalize();
      }
      arm.pos.lerp(goal, ease(dt, since < STRIKE ? 40 : 16));
      if (wDir) arm.wristDir.lerp(wDir, ease(dt, 16)).normalize();
      else arm.wristDir.lerp(V(s * 0.12, -1, 0.10).normalize(), ease(dt, 10)).normalize();
      arm.back.lerp(back, ease(dt, 14)).normalize();

      const pose = computeNaiwaArmPose(s, arm.pos, arm.wristDir, arm.back, qSpine);
      const curve = pose.curve;
      arm.curve = curve;
      arm.tube.update(
        (u, out) => evalNaiwaBezier(curve, u, out),
        (u, out) => evalNaiwaBezierTangent(curve, u, out),
        (u) => evalNaiwaSleeveRadius(u),
        null,
        V(0, 0, 1),
        sleeveContactNormal,
      );
      arm.hand.matrix.copy(pose.hand);
      arm.cuff.matrix.copy(pose.cuff);
      arm.hand.matrixWorldNeedsUpdate = true;
      arm.cuff.matrixWorldNeedsUpdate = true;
    }

    // 圣诞帽绒球弹簧（跳跃 / 歪头 / 敲键 / 晃绒球小动作 / 摸头呼噜微颤）
    const hatTarget = -S.roll * 0.9 + (actKind === "pom_shake" ? Math.sin(actU * Math.PI * 6) * 0.20 * actEnv : 0) + Math.sin(t * 0.154) * 0.01 * S.petAmt;
    S.hatRzV += ((hatTarget - S.hatRz) * 90 - S.hatRzV * 9) * dt + (jumpY > 0.02 ? -0.6 * dt * 60 * 0.02 : 0);
    S.hatRz += S.hatRzV * dt;
    S.hatRz = clamp(S.hatRz, -0.24, 0.24);
    const hatRxT = -S.pitch * 0.5;
    S.hatRxV += ((hatRxT - S.hatRx) * 80 - S.hatRxV * 9) * dt;
    S.hatRx = clamp(S.hatRx + S.hatRxV * dt, -0.18, 0.18);
    hatTail.rotation.set(S.hatRx, 0, S.hatRz + (S.petAmt > 0.01 ? Math.sin(t * 0.154) * 0.012 * S.petAmt : 0));

    // 眼神 / 眨眼 / 表情
    if (t > S.blinkAt) {
      S.blinkUntil = t + 120;
      S.blinkAt = t + 2600 + Math.random() * 3400;
    }
    const blinking = t < S.blinkUntil;
    const lidT = Math.max(sleep, S.shieldAmt * 0.9, blinking ? 1 : 0, actKind === "doze" ? 0.72 * actEnv : 0);
    S.lid += (lidT - S.lid) * ease(dt, 24);
    S.happy += ((petting || S.cheerAmt > 0.5 ? 1 : 0) - S.happy) * ease(dt, 16);
    S.smile += ((petting || cheering || ep.happyBoost > 0.3 || S.waveAmt > 0.3 ? 1 : 0) - S.smile) * ease(dt, 14);
    S.open += ((cheering || jumpY > 0.05 ? 1 : 0) - S.open) * ease(dt, 18);
    S.shock += ((grabbed ? 1 : 0) - S.shock) * ease(dt, 18);
    const think = computeNaiwaThinkPose({ t, amt: S.aiThinkAmt });
    let gx = S.dirX * 0.24 * S.followAmt;
    let gy = -S.dirY * 0.14 * S.followAmt;
    if (S.typeAmt > 0.01) { gx = mix(gx, lastSide === "L" ? -0.12 : 0.12, S.typeAmt); gy = mix(gy, -0.16, S.typeAmt); }
    if (S.mouseAmt > 0.01) { gx = mix(gx, -0.20, S.mouseAmt * 0.6); gy = mix(gy, -0.12, S.mouseAmt * 0.6); }
    if (S.aiThinkAmt > 0.01) { gx = mix(gx, think.gazeX, S.aiThinkAmt); gy = mix(gy, think.gazeY, S.aiThinkAmt); }
    if (ep.amt > 0.01) { gx = mix(gx, ep.gazeX, ep.amt); gy = mix(gy, ep.gazeY, ep.amt); }
    S.gazeX += (gx - S.gazeX) * ease(dt, 18);
    S.gazeY += (gy - S.gazeY) * ease(dt, 18);
    for (const em of eyeMats) {
      em.uniforms.uLook.value.set(S.gazeX, S.gazeY);
      em.uniforms.uLid.value = S.lid;
      em.uniforms.uHappy.value = S.happy;
      em.uniforms.uShock.value = S.shock;
    }
    bodyMat.uniforms.uSmile.value = S.smile;
    bodyMat.uniforms.uOpen.value = S.open * (1 - S.shock);
    bodyMat.uniforms.uShock.value = S.shock;

    // 键帽按下
    for (let i = 0; i < keyList.length; i++) {
      const k = keyList[i];
      if (k.lit !== k.prevLit) {
        k.prevLit = k.lit;
        dummy.position.set(k.x, k.lit ? -0.015 : 0.02, k.z);
        dummy.scale.set(k.w, 1, 1);
        dummy.updateMatrix();
        capMesh.setMatrixAt(i, dummy.matrix);
        capMesh.setColorAt(i, k.lit ? hitColor : k.base);
        capMesh.instanceMatrix.needsUpdate = true;
        if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;
      }
    }
    mouse.position.set(MOUSE_AT.x + S.dirX * 0.05 * S.mouseAmt, KB_Y - S.mouseClick * 0.012, MOUSE_AT.z + S.dirY * 0.05 * S.mouseAmt);
    mouseRig.update(dt, { mousing, pressed: !!state.mouseDown, hitColor });

    // 特效：摸头暖心雪花 / 打盹 Zzz / 思考泡
    const fxBlocked = grabbed || shielding || ep.amt > 0.12;
    headFrame.getWorldPosition(headWorld);
    const vfx = ipVfx.update({
      anchor: headWorld,
      sleepAmt: fxBlocked ? 0 : Math.max(smooth(0.45, 0.92, sleep), actKind === "doze" ? actEnv : 0),
      snoreAmt: 0,
      moodAmt: fxBlocked || asleep ? 0 : clamp(S.petAmt + S.cheerAmt * 0.9, 0, 1),
      thinkAmt: fxBlocked || asleep ? 0 : S.aiThinkAmt,
      ...NAIWA_VFX,
      t,
      phase: S.phase,
      dt,
    });

    S.animating = typing || mousing || petting || shielding || cheering || grabbed || peeking || aiThinking || aiWaiting || !!actKind
      || S.typeAmt > 0.01 && S.typeAmt < 0.99 || S.aiThinkAmt > 0.01 || S.peekAmt > 0.005 || Math.abs(S.hatRzV) > 0.02 || blinking
      || (ju >= 0 && ju < 1) || vfx.animating || sleep > 0.005 && sleep < 0.995 || S.followAmt > 0.01 && S.followAmt < 0.99
      || Math.abs(S.pitch - pitchT) > 0.004 || Math.abs(S.yaw - yawT) > 0.004 || Math.abs(S.roll - rollT) > 0.004;

    themeCtrl.update(t * 0.001);
    kbReveal.apply(show, dt);
    const orbit = Number.isFinite(state.cameraOrbitDeg) ? state.cameraOrbitDeg : 0;
    if (orbit !== 0) {
      const rad = (orbit * Math.PI) / 180;
      const dz = CAM_POS.z - PET_Z;
      camera.position.set(Math.sin(rad) * dz, CAM_POS.y, PET_Z + Math.cos(rad) * dz);
      camera.lookAt(0, CAM_LOOK.y, PET_Z + 0.30);
    }
    renderer.render(scene, camera);
    if (orbit !== 0) {
      camera.position.copy(CAM_POS);
      camera.lookAt(CAM_LOOK);
    }
    kbReveal.restore();
  }

  function computeHit() {
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const rect = (objs) => {
      box.makeEmpty();
      for (const o of objs) box.union(new THREE.Box3().setFromObject(o, true));
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      const q = V();
      for (let i = 0; i < 8; i++) {
        q.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
        const px = (q.x + 1) * 280, py = (1 - q.y) * 260;
        x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      }
      return [Math.max(0, x0 - 4), Math.max(0, y0 - 4), Math.min(560, x1 + 4), Math.min(520, y1 + 4)].map((v) => Math.round(v));
    };
    const ell = ([x0, y0, x1, y1], k = 1) => [Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2), Math.round(((x1 - x0) / 2) * k), Math.round(((y1 - y0) / 2) * k)];
    try {
      const aspect = camera.aspect;
      camera.aspect = 560 / 520;
      camera.updateProjectionMatrix();
      const r = { ellipses: [ell(rect([petRoot]), 0.92)], rects: [rect([board, mouse])] };
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      return r;
    } catch {
      return DEFAULT_HIT;
    }
  }

  function setQuality(next) {
    if (next !== "low" && next !== "high") return;
    tier = next;
    maxDpr = next === "low" ? 1.5 : 2;
    resize();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    ipVfx.dispose();
    themeCtrl.dispose();
    scene.traverse((o) => {
      o.geometry?.dispose?.();
      const list = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of list) { m.map?.dispose?.(); m.dispose(); }
    });
    renderer.dispose();
    renderer.forceContextLoss?.();
  }

  resize();
  frame({ now: performance.now(), showKeyboard: true });
  const api = {
    id: "naiwa",
    tier,
    setQuality,
    stats: () => ({
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      dpr: renderer.getPixelRatio(),
      tier,
    }),
    dispose, resize, frame, press, release, isMousing, hitTest, headPoint, pawPoint, poke,
    isAnimating: () => S.animating,
    setTheme: (raw) => themeCtrl.apply(raw),
    getTheme: () => themeCtrl.get(),
    moodState: () => ({ annoy: 0, grumpy: 0, strike: 0, dir: 1 }),
    hitVersion: 0,
  };
  api.debug = {
    state: () => ({ typeAmt: +S.typeAmt.toFixed(2), aiThinkAmt: +S.aiThinkAmt.toFixed(2), act: S.act }),
    arms: () => ({ L: arms.L.curve, R: arms.R.curve }),
  };
  api.hit = computeHit();
  return api;
}
