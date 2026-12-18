// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 皮肤「圣诞奶蛙」(Santa Naiwa)：按奶蛙裸身标准解剖图（图 1）+ 圣诞奶蛙目标图（图 2）1:1 雕塑的 3D 桌面键盘宠。
 *
 * 奶蛙本体（对照图 1）：
 * - 无缝一体的明黄保龄球 / 水滴梨形身躯：饱满圆润的拇指状穹顶小头（顶圆腮厚、面部微向前探、上唇微凸圆钝）
 *   顺滑过渡到圆滚溜肩与向前浑圆挺出的大圆肚，无脖颈折痕、无尖吻、无鼻子、无耳朵；
 * - 圆头偏上两侧微凸的暖橄榄绿瞳环大圆眼 + 黑亮大圆瞳仁 + 克制白高光；两眼下方一条短而柔和的微笑嘴线；
 * - 双渐变四肢：明黄手臂在手腕处渐变为深橄榄棕四指圆胖小肉爪，粗壮渐细的明黄长腿在脚踝处渐变为深橄榄棕外八三趾宽脚掌。
 * 圣诞装扮（对照图 2）：
 * - 厚软毛毡圣诞帽：光滑厚绒帽檐顺着圆额头向后下方紧裹，饱满帽冠留 1 道宽柔弯折褶，帽尾朝右下方自然垂落，末端挂圆绒球；
 * - 嘴线下方的多瓣羊羔绒云朵胡上宽下收；奶白绒领在胸前斜向交叠；
 * - 敞怀深绯红毛毡大衣：两道前襟白绒边绕过圆挺奶白大肚皮左右两侧、压过黑皮带，向下汇入整圈白绒下摆（金扣与下摆之间另接一段短绒）；
 * - 宽厚黑亮光面皮带 + 粗壮圆角立体金方扣与扣针；左肩扛沉甸甸红绒大礼物袋（左手攥住袋口束口，奶白红结大礼盒 + 苔绿金结小礼盒）。
 * 待机为图 2 同款 3/4 朝左侧身站姿（右手扶肚皮、左手攥袋口），打字 / 动鼠标时平滑回正朝向键鼠。
 *
 * 几何管线：一体身躯 / 外套 / 胡子 / 小手 / 脚掌 / 礼物袋 / 帽身均为 SDF Surface Nets 有机曲面（拉普拉斯柔化 + SDF 牛顿回投 + 凹槽 AO）；
 * 双臂为逐帧求解的三次贝塞尔柔软袖管（平行传输标架，零扭转零翻面），腿为逐帧求解的柔软腿管。
 * 所有姿态目标与臂曲线求解均为纯函数导出，与 tests/naiwa-sculpt.test.mjs 共用同一套数学。
 */
import * as THREE from "../vendor/three.module.js";
import {
  createDesignerMouse3D,
  createEdgePeekController,
  createIpVfxController,
  createThemeController,
  shouldActivateAiThinking,
  syncWebGLViewSize,
} from "./theme-kit.js";

/* ==================== 配色（对照图 2 的暖圣诞毛毡 / 羊羔绒 / 光面皮带 / 金扣） ==================== */
export const NAIWA_PALETTE = Object.freeze({
  skin: "#FFCF3D",
  belly: "#F2DFC4",
  iris: "#87944C",
  irisLight: "#C7CC81",
  pawDeep: "#5C4A2E",
  paw: "#665436",
  hat: "#B51F22",
  coat: "#B51F22",
  fur: "#F5EBDE",
  beard: "#F5EBDE",
  belt: "#231D1A",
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
// 键盘局部坐标（键位排布与其他皮肤同一套键距），整块键盘以 KB_SCALE 缩放后置于奶蛙身前的「隐形站立桌」上
const UNIT = 0.172;
const Z0 = 0.30;
const DESK_DX = 0.38;
// 奶蛙是高挑的保龄球体型 + 短臂：键盘抬到皮带下沿高度（站立桌），短臂自然够到键位；
// 键盘整体落在皮带金扣之下、脚踝之上，粗壮小腿下段与外八三趾脚掌在键盘下方完整露出（不被键盘挡住）
// 紧凑 65% 比例：整块键盘较上一版（0.74）缩短约 20%，并略右移，让左侧小鼠标与键盘之间留出清晰透明留白（屏幕投影零重叠）
const KB_SCALE = 0.60;
const KB_Y = 0.745;
const BOARD_Z = 0.372;
// 小鼠标使用独立缩放（不跟随键盘缩短，只比上一版略收约 5%），挂在键盘左缘外 mouseGap 留白处
const MOUSE_SCALE = 0.70;
const KEY_TOP = KB_Y + 0.11 * KB_SCALE;
const PET_SCALE = 1.00;
const PET_Z = -0.26;

export const NAIWA_LAYOUT = Object.freeze({
  unit: UNIT,
  z0: Z0,
  deskDx: DESK_DX,
  kbY: KB_Y,
  kbScale: KB_SCALE,
  boardZ: BOARD_Z,
  keyTop: KEY_TOP,
  petScale: PET_SCALE,
  petZ: PET_Z,
  boardW: 15.2 * UNIT + 0.24,
  boardD: 5 * UNIT + 0.24,
  mouseGap: 0.66,
  mouseScale: MOUSE_SCALE,
});

/** 小鼠标挂点（世界坐标，引擎与单测共用）：键盘左缘外 mouseGap（键盘局部单位）处、第 2 排纵深。 */
export const NAIWA_MOUSE = Object.freeze((() => {
  const w = naiwaKeyWorld(DESK_DX - NAIWA_LAYOUT.boardW / 2 - NAIWA_LAYOUT.mouseGap, Z0 + 1.6 * UNIT);
  return { x: w.x, y: KB_Y, z: w.z, scale: MOUSE_SCALE };
})());

/** 键盘局部坐标 → 世界坐标（键位中心 / 键盘外框，引擎与单测共用）。 */
export function naiwaKeyWorld(xl, zl, out = { x: 0, z: 0 }) {
  out.x = xl * KB_SCALE;
  out.z = BOARD_Z + zl * KB_SCALE;
  return out;
}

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
// 确定性 3D 值噪声（与 GLSL nwNoise 同构）：羊羔绒云朵团簇 / 毛毡布褶的有机起伏（零随机数，单测可复现）
const fract = (v) => v - Math.floor(v);
function hash3(x, y, z) {
  let px = fract(x * 0.3183099 + 0.1) * 17.0, py = fract(y * 0.3183099 + 0.1) * 17.0, pz = fract(z * 0.3183099 + 0.1) * 17.0;
  return fract(px * py * pz * (px + py + pz));
}
export function naiwaValueNoise(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const h = (a, b, c) => hash3(ix + a, iy + b, iz + c);
  return mix(
    mix(mix(h(0, 0, 0), h(1, 0, 0), fx), mix(h(0, 1, 0), h(1, 1, 0), fx), fy),
    mix(mix(h(0, 0, 1), h(1, 0, 1), fx), mix(h(0, 1, 1), h(1, 1, 1), fx), fy),
    fz,
  );
}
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

/* ==================== 奶蛙一体身躯解剖（严格按裸身标准基准图标定） ==================== */
// 竖向轮廓半径剖面（y, r）：保龄球 / 水滴梨形——饱满圆润的拇指状穹顶小头（顶圆腮厚）→ 圆滚溜肩 → 大圆肚 → 圆润下摆收底
const PROFILE = [
  [0.440, 0.000], [0.452, 0.150], [0.480, 0.262], [0.520, 0.338], [0.580, 0.405], [0.680, 0.462],
  [0.820, 0.508], [0.980, 0.538], [1.130, 0.546], [1.300, 0.530], [1.480, 0.486], [1.640, 0.414],
  [1.760, 0.336], [1.860, 0.300], [2.013, 0.284], [2.108, 0.272], [2.163, 0.255], [2.207, 0.226],
  [2.242, 0.186], [2.269, 0.134], [2.285, 0.075], [2.295, 0.000],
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

/** 截面前后厚度系数（身体略扁、圆头饱满腮厚）。 */
export function evalNaiwaDepth(y) {
  return mix(0.86, 1.0, smooth(1.62, 2.02, y));
}

/** 拇指状圆头微向前探：头部截面中心随高度向前平移（脖颈 → 圆头平滑过渡，零折痕）。 */
export const NAIWA_HEAD_LEAN = 0.048;
export function evalNaiwaHeadShift(y) {
  return NAIWA_HEAD_LEAN * smooth(1.70, 2.10, y);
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

// 向前浑圆挺出的 3D 球面大肚皮（与身躯平滑融合，无硬边）
export const NAIWA_BELLY = Object.freeze({ cx: 0, cy: 1.100, cz: 0.285, rx: 0.465, ry: 0.405, rz: 0.448, k: 0.095 });
// 奶白椭圆肚皮色块（正面投影，柔和羽化边缘；顶部收在敞怀开口上缘之下，V 领内露出明黄颈部）
export const NAIWA_BELLY_PATCH = Object.freeze({ cy: 1.158, rx: 0.510, ry: 0.393, feather: 0.035 });
// 圆润吻弧：嘴线处一道很浅、很宽的柔和鼓包（与圆头平滑融合）——3/4 侧面保留微微圆钝的可爱吻弧，
// 正面则是饱满光滑的鹅蛋圆脸（无扁鸭嘴台阶、无阴影横沟）
export const NAIWA_LIP = Object.freeze({ y: 1.976, rx: 0.177, ry: 0.092, rz: 0.103, k: 0.095, out: 0.041 });

function evalBodyBaseSDF(x, y, z) {
  const k = evalNaiwaDepth(y);
  const rho = Math.hypot(x, (z - evalNaiwaHeadShift(y)) / k);
  return profileDistance2D(rho, y) * mix(1, k, 0.5);
}

const LIP_Z = (() => {
  // 嘴线高度处正面表面 z（不含鼓包）
  let lo = 0, hi = 1.2;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) * 0.5;
    if (evalBodyBaseSDF(0, NAIWA_LIP.y, m) < 0) lo = m;
    else hi = m;
  }
  return (lo + hi) * 0.5;
})();

/** 奶蛙一体身躯 SDF（身体局部坐标，地面 y=0，面朝 +z）。 */
export function evalNaiwaBodySDF(x, y, z) {
  const base = evalBodyBaseSDF(x, y, z);
  const b = NAIWA_BELLY;
  const belly = sdEllipsoid(x, y, z, b.cx, b.cy, b.cz, b.rx, b.ry, b.rz);
  let d = sminPoly(base, belly, b.k);
  if (y > 1.64 && y < 2.17 && z > 0.02) {
    const L = NAIWA_LIP;
    const lip = sdEllipsoid(x, y, z, 0, L.y, LIP_Z - L.rz + L.out, L.rx, L.ry, L.rz);
    // 短吻在嘴线上方形成圆润的唇珠，向两颊与下颌渐隐，避免尖楔形侧影。
    const bow = Math.exp(-(((y - L.y - 0.018) / 0.030) ** 2) - (x / 0.132) ** 4);
    d = sminPoly(d, lip - 0.026 * bow, L.k);
  }
  return d;
}

/* ==================== 圣诞外套（身躯外偏移厚绒壳：交叠披肩围领 + 肚皮敞怀开口，皮带以下前襟合拢） ==================== */
export const NAIWA_COAT = Object.freeze({
  thick: 0.046,
  flare: 0.058,
  collarY: 1.700,
  hemY: 0.590,
  openCy: 1.125,
  openRx: 0.470,
  openRy: 0.318,
  beltY: 0.972,
  beltH: 0.128,
  trimR: 0.052,
  collarR: 0.076,
  hemR: 0.080,
});

/**
 * 对称的肩颈开口（正面投影坐标；其上的绒领在 buildCollar 中斜向交叠）：
 * - 领圈从左右前襟顶点 (±front) 沿颈侧向上圆润绕到后颈（backY），紧贴肩颈、绝不斜切喉咙；
 * - 两道前襟白绒边从领圈前端顺滑长出，沿敞怀大圆弧绕过圆挺大肚皮两侧；
 * - 领口与肚皮之间是一整片干净圆润的大敞怀弧口（明黄颈部 → 奶白圆肚皮），无任何横亘红棱 / 悬空红檐。
 */
export const NAIWA_COLLAR = Object.freeze({
  front: Object.freeze([0.147, 1.500]),
  // 领口 V 尖 → 颈侧：先微微向上收、再圆润地向外绕上肩颈（U 形圆弧转角，紧贴颈根）
  rise: Object.freeze([Object.freeze([0.155, 1.580]), Object.freeze([0.159, 1.636]), Object.freeze([0.224, 1.683])]),
  side: Object.freeze([0.282, 1.690]),
  backY: 1.692,
});

/** 二维多边形有符号距离（内部为负）。 */
function polygonSDF(x, y, poly) {
  let d = Infinity;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const [bx, by] = poly[i];
    const ex = bx - ax, ey = by - ay;
    const h = clamp(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey), 0, 1);
    d = Math.min(d, Math.hypot(x - ax - ex * h, y - ay - ey * h));
    if ((ay > y) !== (by > y) && x < ax + ((y - ay) * ex) / ey) inside = !inside;
  }
  return inside ? -d : d;
}

/**
 * 敞怀开口多边形：左右前襟白绒边中心线（对称）+ 领圈前沿围成的整片圆润弧口。
 * 外套切口恰好沿绒边中心线，切口棱被厚绒边整圈盖住（正面零红棱、零黑影缝）。
 */
let OPEN_POLY = null;
function openPoly() {
  if (OPEN_POLY) return OPEN_POLY;
  const c = NAIWA_COAT;
  const right = NAIWA_FRONT_EDGE_NEAR.filter((p) => p[1] > c.beltY - 0.12);
  const left = right.map(([x, y]) => [-x, y]).reverse();
  // 领口和腹口独立裁开，中间保留整片红呢，在主斜绒后自然延伸到另一侧。
  OPEN_POLY = [
    ...left.slice(0, -2),
    [-0.215, 1.426], [-0.122, 1.447], [-0.014, 1.458],
    [0.096, 1.445], [0.197, 1.417], [0.283, 1.383],
    ...right.slice(3),
  ];
  return OPEN_POLY;
}

const NECK_OPENING = [
  [-0.293, 1.636], [-0.231, 1.594], [-0.194, 1.541], [-0.142, 1.522],
  [-0.017, 1.551], [0.119, 1.613], [0.224, 1.683],
  NAIWA_COLLAR.side, [NAIWA_COLLAR.side[0], 1.80], [-NAIWA_COLLAR.side[0], 1.80],
  [-0.324, 1.697],
];
function bellyOpenSDF(x, y) {
  const c = NAIWA_COAT;
  // 敞怀开口只在皮带以上（皮带以下前襟合拢为整片深红毛毡下摆）
  const belly = smaxPoly(polygonSDF(x, y, openPoly()), c.beltY - 0.020 - y, 0.02);
  return y < 1.38 ? belly : Math.min(belly, polygonSDF(x, y, NECK_OPENING));
}

function coatRegionSDF(x, y, z) {
  const c = NAIWA_COAT;
  // 内领随左肩压低时，底下红呢的裁口也要缩进，避免转头露出红角。
  const tuck = smooth(0.244, 0.328, -x) * smooth(-0.120, 0.034, z);
  const top = y - c.collarY + 0.073 * tuck;
  const bottom = c.hemY - y;
  const opening = smaxPoly(bellyOpenSDF(x, y), 0.06 - z, 0.03);
  return smaxPoly(smaxPoly(top, bottom, 0.02), -opening, 0.030);
}

// 圆润羊羔绒溜肩：在袖根枢轴处融入一颗与袖管等径的柔软肩球（与外套平滑融合），
// 任意抬臂方向的袖管都从肩球上切向长出，消除袖身与衣身交界的生硬隆起棱线
export const NAIWA_SHOULDER_CAP = Object.freeze({ r: 0.136, k: 0.085 });

export function evalNaiwaCoatSDF(x, y, z) {
  const skin = evalNaiwaBodySDF(x, y, z);
  // 斜襟露出的下缘顺着圆肚向内翻折；不让竖切面与肚皮几乎相切，留下零碎的翻面尖角。
  const lapel = smooth(-0.26, -0.148, x) * (1 - smooth(0.370, 0.454, x))
    * smooth(1.235, 1.327, y) * (1 - smooth(1.566, 1.665, y)) * smooth(0.13, 0.324, z);
  const cut = coatRegionSDF(x, y, z) + lapel * (skin * 0.94 - 0.007);
  let d = smaxPoly(skin - evalNaiwaCoatThick(y), cut, 0.022 + 0.028 * lapel);
  for (const s of [-1, 1]) {
    const cap = Math.hypot(x - s * NAIWA_ARM.shoulderX, y - NAIWA_ARM.shoulderY, z - NAIWA_ARM.shoulderZ) - NAIWA_SHOULDER_CAP.r;
    d = sminPoly(d, cap, NAIWA_SHOULDER_CAP.k);
  }
  return d;
}

/** 敞怀开口（交叠领口 V 口 ∪ 肚皮开口）是否包含给定正面投影点（测试 / 着色复用）。 */
export function isInNaiwaCoatOpening(x, y) {
  const c = NAIWA_COAT;
  if (y > c.collarY) return false;
  return bellyOpenSDF(x, y) < 0;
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

/* ==================== 五官（圆头偏上两侧内嵌的暖橄榄绿圆眼 + 淡淡微笑嘴线，上唇微凸圆钝，无鼻子） ==================== */
// gazeMaxX：瞳仁沿眼球球面转动的水平上限（uLook.x = 瞳仁中心方向的局部 x 分量）；
// gazeAniso：大角度转向时瞳仁水平方向的透视补偿（让侧目瞳仁在主相机投影里依然饱满圆润、不压扁）
export const NAIWA_EYE = Object.freeze({ x: 0.165, y: 2.111, r: 0.070, sink: 0.0218, faceFwd: 0.50, pupil: 0.510, gazeMaxX: 0.72, gazeMaxUp: 0.265, gazeAniso: 0.12 });
export const NAIWA_MOUTH = Object.freeze({ y: 1.984, halfW: 0.116 });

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

/* ==================== 胡子：五簇相连的竖向短绒，中央稍长，两颊上翘，颈前留一线黄 ==================== */
export const NAIWA_BEARD_LOBES = Object.freeze([
  { x: -0.161, y: 1.884, rx: 0.049, ry: 0.073, rz: 0.054 },
  { x: -0.083, y: 1.836, rx: 0.057, ry: 0.096, rz: 0.066 },
  { x:  0.000, y: 1.805, rx: 0.064, ry: 0.120, rz: 0.078 },
  { x:  0.083, y: 1.829, rx: 0.056, ry: 0.103, rz: 0.066 },
  { x:  0.161, y: 1.884, rx: 0.049, ry: 0.073, rz: 0.054 },
].map(Object.freeze));

const BEARD_CENTERS = NAIWA_BEARD_LOBES.map((l) => ({ ...l, z: evalNaiwaBodyFrontZ(l.x, l.y) + 0.024 }));
export function evalNaiwaBeardSDF(x, y, z) {
  let d = sdEllipsoid(x, y, z, 0, 1.872 + 0.61 * x * x, 0.329 - 1.53 * x * x, 0.174, 0.058, 0.058);
  const join = 0.016 + 0.040 * smooth(1.780, 1.885, y);
  for (const l of BEARD_CENTERS) {
    // 外瓣顺颊向里垂，顶端随短吻前伸。上部融为一体，下沿保留柔和的分簇切口。
    const t = (y - l.y) / l.ry;
    const e = sdEllipsoid(x, y, z, l.x * (1 + 0.088 * t), l.y, l.z + 0.018 * t * t, l.rx, l.ry, l.rz);
    d = sminPoly(d, e, join);
  }
  return d;
}

/* ==================== 圣诞红绒帽（厚软毛毡：紧密包覆整颗圆头顶、略向右后斜扣，高挺帽冠 + 向后右外飘的帽尾） ==================== */
// 帽子局部坐标以帽檐圈中心为原点（+y 为帽轴）：光滑厚奶白帽檐整圈包住圆头——圈心后移、顺着矮圆额头向后下方紧裹（前额只露约半个眼径的明黄额头，
// 脑后压到后颈上沿；头顶 / 后脑完整包覆、不露光脑门），帽冠为高挺圆润的毛毡圆锥，帽身沿 tail 贝塞尔向后右垂落，末端挂圆绒球
export const NAIWA_HAT = Object.freeze({
  brimY: 2.179,
  brimZ: evalNaiwaHeadShift(2.179) - 0.056,
  brimR: 0.242,
  brimRz: 0.240,
  brimTube: 0.072,
  tiltZ: -0.046,
  tiltX: -0.510,
  // 帽冠：贴头的圆润毛毡锥台（底圈藏入帽檐，向上微收并略偏右后）
  crown: Object.freeze({ r0: 0.248, r1: 0.179, top: Object.freeze([0.023, 0.149, -0.022]), k: 0.067 }),
  tailR0: 0.162,
  tailR1: 0.056,
  pomR: 0.107,
  // 帽身：从高挺帽冠向右后方（+x / -z）顺畅弯折、舒展外飘（与后颈留出灵动弧度，绝不死贴耳旁），帽尖绒球悬在头侧后方并与礼袋 / 双礼盒保持正间隙
  tail: Object.freeze([
    Object.freeze([0.023, 0.149, -0.022]),
    Object.freeze([0.005, 0.351, -0.084]),
    Object.freeze([0.246, 0.265, -0.253]),
    Object.freeze([0.310, 0.046, -0.369]),
  ]),
  // 晃动枢轴：帽身贝塞尔 u = bendU 处（以上为贴头帽冠，以下随绒球弹簧柔和摆动）
  bendU: 0.30,
});

const HAT_EULER = new THREE.Euler(NAIWA_HAT.tiltX, 0, NAIWA_HAT.tiltZ);
const HAT_ORIGIN = V(0, NAIWA_HAT.brimY, NAIWA_HAT.brimZ);
// 身体局部 → 帽子局部旋转（GLSL mat3 列主序常量，供圆头帽檐接触影使用）
const HAT_INV_MAT3 = (() => {
  const m = new THREE.Matrix4().makeRotationFromEuler(HAT_EULER).invert().elements;
  const f = (i) => m[i].toFixed(5);
  return `mat3(${f(0)}, ${f(1)}, ${f(2)}, ${f(4)}, ${f(5)}, ${f(6)}, ${f(8)}, ${f(9)}, ${f(10)})`;
})();

/** 帽子局部 → 身体局部（引擎挂点与单测共用同一变换）。 */
export function naiwaHatToBody(p, out = V()) {
  return out.copy(p).applyEuler(HAT_EULER).add(HAT_ORIGIN);
}

/** 身体局部 → 帽子局部。 */
export function naiwaBodyToHat(p, out = V()) {
  const q = new THREE.Quaternion().setFromEuler(HAT_EULER).invert();
  return out.copy(p).sub(HAT_ORIGIN).applyQuaternion(q);
}

/** 帽身垂落管在参数 u 处的截面半径（帽冠处饱满粗壮 → 绒球处收细）。 */
export function evalNaiwaHatConeRadius(u) {
  return mix(NAIWA_HAT.tailR0, NAIWA_HAT.tailR1, Math.pow(clamp(u, 0, 1), 1.12));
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

/** 帽尖绒球中心（帽子局部）：帽身末端沿切线再垂下一点，与帽尖紧实衔接。 */
export function evalNaiwaPompomCenter(out = V()) {
  const a = evalNaiwaHatCurve(0.97, V());
  const b = evalNaiwaHatCurve(1, out);
  return b.addScaledVector(b.clone().sub(a).normalize(), NAIWA_HAT.pomR * 0.42);
}

const HAT_TAIL_PTS = (() => {
  const pts = [];
  for (let i = 0; i <= 28; i++) {
    const u = i / 28;
    pts.push({ c: evalNaiwaHatCurve(u), r: evalNaiwaHatConeRadius(u), u });
  }
  // 每截面切线 T 与弯折内侧方向 K（曲率法向：指向弯折圆心 = 拐弯内侧被挤压的一侧）
  for (let i = 0; i <= 28; i++) {
    const a = pts[Math.max(0, i - 1)].c, b = pts[Math.min(28, i + 1)].c;
    const T = b.clone().sub(a).normalize();
    const lo = Math.max(1, Math.min(27, i));
    const K = pts[lo + 1].c.clone().add(pts[lo - 1].c).addScaledVector(pts[lo].c, -2);
    K.addScaledVector(T, -K.dot(T));
    if (K.lengthSq() < 1e-12) K.set(0, -1, 0).addScaledVector(T, -T.y);
    pts[i].T = T;
    pts[i].K = K.normalize();
    if (i < 28) {
      const next = pts[i + 1], len = next.c.distanceTo(pts[i].c);
      const taper = (pts[i].r - next.r) / len;
      pts[i].invL = 1 / len;
      pts[i].slope = taper / Math.sqrt(1 - taper * taper);
    }
  }
  return pts;
})();

/**
 * 帽身软毛毡弯折布褶参数（帽子局部坐标）：
 * - pinch：拐弯内侧仅 1 道自然宽柔的软毛毡挤压折痕（单峰高斯包络，零并排刻槽），
 * - drape：顺着帽尾垂落的极浅纵向软褶（u 0.45→0.95 渐隐，只作毛毡起伏，不成刻槽）。
 */
export const NAIWA_HAT_FOLDS = Object.freeze({
  pinchU: 0.42, pinchW: 0.120, pinchAmp: 0.018,
  drapeU0: 0.42, drapeU1: 0.97, drapeAmp: 0.0035, drapeCount: 3, drapePhase: 0.7,
});

/** 帽身到垂落管的连续参数 u、距离与截面帧（布褶 / 晃动权重共用）。 */
const HAT_SEG_D = new Float64Array(28), HAT_SEG_H = new Float64Array(28);
function hatTailFrame(x, y, z) {
  const NS = HAT_TAIL_PTS.length - 1;
  let best = 1e9;
  for (let i = 0; i < NS; i++) {
    const A = HAT_TAIL_PTS[i], B = HAT_TAIL_PTS[i + 1];
    // 最近点沿锥面法线投影，不沿轴线硬裁；相邻截面在收尖处不形成一圈圈等距棱纹。
    const ax = B.c.x - A.c.x, ay = B.c.y - A.c.y, az = B.c.z - A.c.z;
    const dx = x - A.c.x, dy = y - A.c.y, dz = z - A.c.z;
    const along = (dx * ax + dy * ay + dz * az) * A.invL;
    const perp = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - along * along));
    const h = clamp((along - A.slope * perp) * A.invL, 0, 1);
    const d = Math.hypot(dx - h * ax, dy - h * ay, dz - h * az) - mix(A.r, B.r, h);
    HAT_SEG_D[i] = d;
    HAT_SEG_H[i] = h;
    if (d < best) best = d;
  }
  // 软最近截面：按距离指数加权混合 u / 中心 / 截面帧（拐弯内侧到两段帽身近乎等距时参数连续，布褶零跳变）
  let ws = 0, u = 0, cx = 0, cy = 0, cz = 0, kx = 0, ky = 0, kz = 0, tx = 0, ty = 0, tz = 0;
  for (let i = 0; i < NS; i++) {
    const w = Math.exp(-(HAT_SEG_D[i] - best) / 0.012);
    if (w < 1e-4) continue;
    const A = HAT_TAIL_PTS[i], B = HAT_TAIL_PTS[i + 1], h = HAT_SEG_H[i];
    ws += w;
    u += w * mix(A.u, B.u, h);
    cx += w * mix(A.c.x, B.c.x, h); cy += w * mix(A.c.y, B.c.y, h); cz += w * mix(A.c.z, B.c.z, h);
    kx += w * mix(A.K.x, B.K.x, h); ky += w * mix(A.K.y, B.K.y, h); kz += w * mix(A.K.z, B.K.z, h);
    tx += w * mix(A.T.x, B.T.x, h); ty += w * mix(A.T.y, B.T.y, h); tz += w * mix(A.T.z, B.T.z, h);
  }
  u /= ws; cx /= ws; cy /= ws; cz /= ws;
  const kl = Math.hypot(kx, ky, kz) || 1, tl = Math.hypot(tx, ty, tz) || 1;
  kx /= kl; ky /= kl; kz /= kl; tx /= tl; ty /= tl; tz /= tl;
  let dx = x - cx, dy = y - cy, dz = z - cz;
  const dl = Math.hypot(dx, dy, dz) || 1;
  dx /= dl; dy /= dl; dz /= dl;
  const inner = dx * kx + dy * ky + dz * kz;
  // 副法向 Bn = T × K（截面环向角 phi 的第二轴）
  const bx = ty * kz - tz * ky, by = tz * kx - tx * kz, bz = tx * ky - ty * kx;
  const side = dx * bx + dy * by + dz * bz;
  return { d: best, u, inner, phi: Math.atan2(side, inner) };
}

/** 帽身到最近垂落管截面的参数 u（用于晃动权重）与距离。 */
function hatTailNearest(x, y, z) {
  const f = hatTailFrame(x, y, z);
  return { d: f.d, u: f.u };
}

/** 帽身布褶凹槽深度（≥ 0：只向内雕刻，绝不外鼓；0..1 归一化值同时烘焙为暖酒红折痕 AO）。 */
export function evalNaiwaHatFold(x, y, z) {
  return hatFoldFrom(hatTailFrame(x, y, z), hatCrownSDF(x, y, z), x, y, z);
}
function hatFoldFrom(f, dome) {
  const F = NAIWA_HAT_FOLDS;
  // 拐弯内侧挤压褶：内侧权重 × 弯折包络 × 横向褶纹（窄凹槽 + 宽圆鼓）
  const inW = smooth(0.05, 0.85, f.inner);
  const env = Math.exp(-Math.pow((f.u - F.pinchU) / F.pinchW, 2));
  // 仅 1 道自然宽柔的软毛毡挤压折痕（单峰高斯包络，零并排刻槽）
  const pinch = inW * env;
  // 顺帽尾垂落的纵向软褶（外侧 / 两侧更明显，帽尖处渐隐收口）
  const env2 = smooth(F.drapeU0, F.drapeU0 + 0.14, f.u) * (1 - smooth(F.drapeU1 - 0.12, F.drapeU1, f.u));
  const lng = Math.pow(0.5 + 0.5 * Math.cos(F.drapeCount * f.phi + F.drapePhase + f.u * 2.2), 4);
  const drape = env2 * lng * (1 - 0.6 * inW);
  // 仅作用于帽身表面附近（远离帽冠贴头穹顶）
  const onTail = smooth(0.10, -0.02, f.d - dome) * smooth(0.18, 0.30, f.u);
  return { depth: (F.pinchAmp * pinch + F.drapeAmp * drape) * onTail, crease: clamp((pinch * 1.1 + drape * 0.8) * onTail, 0, 1) };
}

function hatCrownSDF(x, y, z) {
  const C = NAIWA_HAT.crown;
  const [tx, ty, tz] = C.top;
  // 锥台帽冠 + 贴头圆润毛毡底穹（整圈兜住后脑，帽檐与帽冠之间零缝隙）
  const cone = sdCapsule(x, y, z, 0, -0.020, 0, tx, ty, tz, C.r0, C.r1);
  const base = sdEllipsoid(x, y, z, 0.010, 0.000, -0.020, C.r0 + 0.004, 0.150, C.r0 + 0.008);
  // 毛毡前片跨过锥台与帽尾的接头，以一段连续的圆弧代替额前的台阶；不改变帽尾和绒球。
  const crown = sminPoly(cone, base, 0.05);
  const front = sdEllipsoid(x, y, z, 0.002, 0.010, -0.019, 0.188, 0.310, 0.209);
  const cap = mix(crown, sminPoly(crown, front, 0.031), smooth(0.025, 0.101, z));
  // 红帽的裁边随前段拱弧向上收口，始终藏在奶油绒檐里。
  return smaxPoly(cap, 0.033 * smooth(0.012, 0.185, z) - (y + 0.030), 0.02);
}

/** 帽冠 + 帽身毛毡 SDF（帽子局部坐标；帽檐以下截断，藏入厚绒帽檐内）。 */
export function evalNaiwaHatSDF(x, y, z) {
  const C = NAIWA_HAT.crown;
  const dome = hatCrownSDF(x, y, z);
  const f = hatTailFrame(x, y, z);
  // 毛毡软褶：帽身表面柔和起伏 + 拐弯内侧挤压折痕 + 顺帽尾垂落的纵向布褶（只向内雕刻）
  const fold = hatFoldFrom(f, dome, x, y, z);
  const rumple = mix(0.0035, 0.00045, smooth(0.022, 0.117, z));
  return sminPoly(dome, f.d, C.k) + fold.depth + rumple * Math.sin(x * 37.0 + z * 29.0) * Math.sin(y * 41.0 + x * 13.0);
}

/** 帽身顶点晃动权重（0 = 贴头帽冠，1 = 帽尖绒球端）。 */
export function evalNaiwaHatBend(x, y, z) {
  const near = hatTailNearest(x, y, z);
  const dome = hatCrownSDF(x, y, z);
  const onTail = smooth(0.03, -0.03, near.d - dome);
  return smooth(NAIWA_HAT.bendU, 1.0, near.u) * onTail;
}

/* ==================== 四指圆胖小肉爪 / 外八三趾宽脚掌 ==================== */
// 手部局部坐标：+y 指尖方向，+z 手背朝外（掌心朝 -z），x 为四指横向排布（-x 侧为拇指侧）
// depth：掌心 / 微曲指尖朝 -z 的最大外伸（贴肚皮定位用），palmY：掌心中心沿 +y 的高度
export const NAIWA_HAND_DIM = Object.freeze({ depth: 0.047, palmY: 0.048 });
const HAND_FINGERS = Object.freeze([
  Object.freeze({ x: -0.054, y: 0.124, r: 0.0205 }),
  Object.freeze({ x: -0.018, y: 0.138, r: 0.0215 }),
  Object.freeze({ x: 0.018, y: 0.136, r: 0.0215 }),
  Object.freeze({ x: 0.054, y: 0.120, r: 0.0200 }),
]);

export function evalNaiwaHandSDF(x, y, z) {
  const palm = sdEllipsoid(x, y, z, 0, 0.048, 0.002, 0.080, 0.064, 0.046);
  const wrist = sdCapsule(x, y, z, 0, -0.020, 0, 0, 0.040, 0, 0.064, 0.066);
  let d = sminPoly(palm, wrist, 0.030);
  let fingers = 1e9;
  for (const f of HAND_FINGERS) {
    // 圆胖短指：从指根自然微曲向掌心（-z），贴肚皮时平伏微曲、攥袋口时自然扣握（指间保留清晰小凹缝）
    const base = sdCapsule(x, y, z, f.x * 0.9, 0.074, 0.006, f.x, f.y - 0.018, -0.004, f.r * 1.12, f.r * 1.02);
    const tip = sdCapsule(x, y, z, f.x, f.y - 0.018, -0.004, f.x * 1.02, f.y + 0.006, -0.026, f.r * 1.02, f.r * 0.92);
    fingers = Math.min(fingers, sminPoly(base, tip, 0.010));
  }
  d = sminPoly(d, fingers, 0.012);
  // 圆胖拇指（-x 内侧，朝前下方微扣）
  const thumb = sdCapsule(x, y, z, -0.056, 0.026, -0.022, -0.082, 0.058, -0.046, 0.024, 0.020);
  return sminPoly(d, thumb, 0.014);
}

/**
 * 四指弯曲（顶点着色器 nwCurl 的同一公式，单测复用）：指根线以上的顶点绕指根横轴向掌心（-z）渐进弯曲，
 * curl = 0 平伸、≈0.3 贴肚皮自然平伏微曲、≈0.9 攥袋口自然扣握。
 */
export const NAIWA_HAND_CURL = Object.freeze({ y0: 0.070, y1: 0.150, pivotY: 0.072, pivotZ: -0.004, gain: 1.55 });

let HAND_SURFACE_PTS = null;
/** 小肉爪（左手局部坐标）表面采样点（引擎侧身扶肚定位与单测共用）。 */
export function naiwaHandSurfacePoints() {
  if (HAND_SURFACE_PTS) return HAND_SURFACE_PTS;
  const pts = [];
  for (let iz = 0; iz <= 12; iz++) {
    for (let iy = 0; iy <= 16; iy++) {
      for (let ix = 0; ix <= 14; ix++) {
        const x = -0.13 + (ix / 14) * 0.26, y = -0.10 + (iy / 16) * 0.28, z = -0.08 + (iz / 12) * 0.16;
        const d = evalNaiwaHandSDF(x, y, z);
        if (d <= 0 && d > -0.010) pts.push(V(x, y, z));
      }
    }
  }
  HAND_SURFACE_PTS = pts;
  return pts;
}
export function naiwaHandCurlPoint(p, curl, out = V()) {
  const C = NAIWA_HAND_CURL;
  const ang = -curl * C.gain * smooth(C.y0, C.y1, p.y);
  const c = Math.cos(ang), s = Math.sin(ang);
  const yy = p.y - C.pivotY, zz = p.z - C.pivotZ;
  return out.set(p.x, c * yy - s * zz + C.pivotY, s * yy + c * zz + C.pivotZ);
}

// 脚掌局部坐标：原点为踝心，+z 指向脚尖（整体再绕 y 轴外八旋转）：宽平厚脚掌 + 3 根圆胖脚趾 + 圆润脚跟
export function evalNaiwaFootSDF(x, y, z) {
  let d = sdEllipsoid(x, y, z, 0, -0.088, 0.100, 0.113, 0.050, 0.193);
  d = sminPoly(d, sdEllipsoid(x, y, z, 0, -0.086, -0.036, 0.094, 0.052, 0.084), 0.040);
  for (const k of [-1, 0, 1]) {
    const toe = sdEllipsoid(x, y, z, k * 0.066, -0.097, 0.263 - Math.abs(k) * 0.016, 0.046, 0.044, 0.061);
    d = sminPoly(d, toe, 0.018);
  }
  const ankle = sdCapsule(x, y, z, 0, 0.042, 0, 0, -0.060, 0.020, 0.048, 0.083);
  d = sminPoly(d, ankle, 0.050);
  return smaxPoly(d, -(y + 0.138), 0.014);
}

/* ==================== 沉甸甸的红绒大礼物袋（扛在左肩：袋身垂坠在左后背与臀侧，袋口束口褶搭过左肩、在肩前被左手攥住） ==================== */
export const NAIWA_SACK = Object.freeze({
  // 水滴形大礼袋挎在左后背：袋口贴在左肩后上方、略向外倾，沉甸甸的圆鼓袋底垂到下摆上方（图 2：袋身从左后背鼓出）
  x: 0.477,
  y: 1.138,
  z: -0.618,
  rotX: 0.26,
  rotY: -0.30,
  rotZ: -0.26,
  scale: 1.18,
  bounds: Object.freeze([-0.50, 0.50, -0.66, 0.60, -0.48, 0.48]),
});

// 袋口斜插两只饱满醒目的立体礼盒（礼物袋局部坐标：尺寸 w,h,d / 位置 / 旋转）
export const NAIWA_GIFTS = Object.freeze({
  cream: Object.freeze({ size: Object.freeze([0.278, 0.235, 0.222]), pos: Object.freeze([-0.037, 0.433, -0.090]), rot: Object.freeze([-0.20, 0.47, 0.10]) }),
  moss: Object.freeze({ size: Object.freeze([0.161, 0.157, 0.127]), pos: Object.freeze([0.114, 0.467, 0.112]), rot: Object.freeze([-0.17, 0.18, 0.05]) }),
});

/**
 * 礼物袋重力布褶 / 翻卷袋口 / 深酒红暗腔参数（袋身局部坐标）。
 * folds：自攥口向袋底放射展开的 5 道主重力褶（疏密不均）+ 3 道上半部短褶；neckPleats：束口下方 9 道细碎收口褶。
 */
export const NAIWA_SACK_DETAIL = Object.freeze({
  rimY: 0.405, rimR: 0.233, rimTube: 0.058, rimWave: 0.009,
  cav: Object.freeze([0, 0.440, 0, 0.196, 0.225, 0.186]),
  foldAmp: 0.023, foldCount: 5, shortAmp: 0.012, shortCount: 3, pleatAmp: 0.008, pleatCount: 9,
});

function sackShellSDF(x, y, z) {
  const S = NAIWA_SACK_DETAIL;
  // 水滴形：袋口下方收窄，沉甸甸的圆鼓袋身在下半部最饱满
  const body = sdEllipsoid(x, y, z, 0, 0.030, 0, 0.312, 0.365, 0.292);
  const sag = sdEllipsoid(x, y, z, 0.038, -0.204, 0.0, 0.407, 0.347, 0.375);
  let d = sminPoly(body, sag, 0.13);
  // 袋底沉甸甸的重心鼓坠（略偏外下方）
  d = sminPoly(d, sdEllipsoid(x, y, z, 0.030, -0.294, 0.010, 0.315, 0.233, 0.296), 0.10);
  // 袋颈在唇缘高度截平（不残留薄壳半球帽），由翻卷唇缘整圈收口
  const neck = smaxPoly(sdCapsule(x, y, z, 0, 0.22, 0, 0, 0.40, 0, 0.248, 0.226), y - S.rimY, 0.03);
  d = sminPoly(d, neck, 0.10);
  // 翻卷的红绒袋口：布料翻卷时形成不均匀的厚度和波浪。
  const ang = Math.atan2(z, x);
  // 肩头一侧的袋唇被拉低压薄，另一侧自然翻卷；不能像硬质圆环一样等厚。
  const pull = smooth(0.14, 0.96, Math.cos(ang - 1.32));
  const R = S.rimR + S.rimWave * Math.sin(ang * 4.0 + 0.4) - pull * 0.005;
  const rise = 0.014 * Math.sin(ang * 2.0 + 0.4) - 0.012 * pull + 0.006 * Math.sin(ang * 5.0);
  const rim = Math.hypot(Math.hypot(x, z) - R, (y - S.rimY - rise) * 0.94) - S.rimTube * (1 - 0.13 * pull);
  return { d, rim };
}

/** 礼物袋外壳 SDF（不含袋口暗腔切割；单测核验礼盒零穿出袋壁）。 */
export function evalNaiwaSackShellSDF(x, y, z) {
  const s = sackShellSDF(x, y, z);
  return sminPoly(s.d, s.rim, 0.05);
}

/** 袋口深酒红暗腔 SDF（< 0 为腔内）。 */
export function evalNaiwaSackCavitySDF(x, y, z) {
  const [cx, cy, cz, rx, ry, rz] = NAIWA_SACK_DETAIL.cav;
  return sdEllipsoid(x, y, z, cx, cy, cz, rx, ry, rz);
}

/** 袋身布褶凹槽（≥ 0：只向内雕刻）与 0..1 褶槽暗影权重。 */
export function evalNaiwaSackFold(x, y, z) {
  const S = NAIWA_SACK_DETAIL;
  const ang = Math.atan2(z, x);
  // 疏密不均：角度扭曲 + 随高度轻微旋扭（布料受重力自然偏斜）
  const aw = ang + 0.25 * Math.sin(ang * 2.0 + 0.1) - 1.75 * y - 0.68 * y * y;
  // 主重力褶：从攥口（y≈0.33）放射延伸到袋底（y≈-0.48），中上段最深
  const envMain = smooth(-0.52, -0.18, y) * (1 - smooth(0.26, 0.36, y)) * (0.55 + 0.45 * smooth(-0.2, 0.2, y));
  const main = Math.pow(0.5 + 0.5 * Math.cos(S.foldCount * aw - 2.82), 4);
  // 上半部交错短褶
  const envShort = smooth(-0.08, 0.10, y) * (1 - smooth(0.26, 0.34, y));
  const short = Math.pow(0.5 + 0.5 * Math.cos(S.shortCount * aw + 2.4 + 1.7 * Math.sin(aw)), 4);
  // 束口下方细碎收口褶（布料被攥紧的放射皱）
  const envPleat = smooth(0.18, 0.30, y) * (1 - smooth(0.34, 0.38, y));
  const pleat = Math.pow(0.5 + 0.5 * Math.cos(S.pleatCount * aw), 2);
  // 袋轴附近（暗腔底部中心）角度奇异：褶纹淡出
  const ax = smooth(0.06, 0.16, Math.hypot(x, z)) * (1 - 0.80 * smooth(0.12, 0.28, y));
  const depth = (S.foldAmp * main * envMain + S.shortAmp * short * envShort + S.pleatAmp * pleat * envPleat) * ax;
  return { depth, crease: clamp(main * envMain * 1.05 + short * envShort * 0.8 + pleat * envPleat * 0.6, 0, 1) * ax };
}

/** 礼物袋袋身 SDF（袋身局部坐标：+y 指向袋口）。 */
export function evalNaiwaSackSDF(x, y, z) {
  // 先在袋身挖出深暗腔，再整圈叠加完整圆润的翻卷唇缘（唇缘不被暗腔切削，翻卷布圈截面始终饱满）
  const s = sackShellSDF(x, y, z);
  const body = smaxPoly(s.d, -evalNaiwaSackCavitySDF(x, y, z), 0.050);
  return sminPoly(body, s.rim, 0.045) + evalNaiwaSackFold(x, y, z).depth;
}

const SACK_MATRIX = new THREE.Matrix4().compose(
  V(NAIWA_SACK.x, NAIWA_SACK.y, NAIWA_SACK.z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(NAIWA_SACK.rotX, NAIWA_SACK.rotY, NAIWA_SACK.rotZ)),
  V(NAIWA_SACK.scale, NAIWA_SACK.scale, NAIWA_SACK.scale),
);

/** 礼物袋局部 → 身体局部。 */
export function naiwaSackToBody(p, out = V()) {
  return out.copy(p).applyMatrix4(SACK_MATRIX);
}

// 袋口束口褶：从袋口前沿搭过左肩——待机侧身时被左手攥在肩前（grip）：布管从袋口沿左肩外侧肩头压扁平伏翻过（图 2：
// 束口褶贴着肩头，不高高拱起），在肩前被左手攥住；打字 / 动鼠标 / 托腮 / 捂眼 / 举手等左手离开时，
// 束口褶沿肩顶上方小圆弧翻回，稳稳垂搭在左肩后侧（drape，给任何抬手动作让路）；束结下方垂一小截红绒布褶尾
export const NAIWA_SACK_NECK = Object.freeze({
  grip: Object.freeze([0.412, 1.600, 0.423]),
  drape: Object.freeze([0.530, 1.640, -0.250]),
  // 攥握态中段控制点：袋口前沿 → 左肩外侧肩头（压扁平伏）→ 肩前
  held: Object.freeze([
    Object.freeze([0.651, 1.550, -0.133]),
    Object.freeze([0.598, 1.661, 0.050]),
    Object.freeze([0.531, 1.677, 0.241]),
  ]),
  // 垂搭态中段控制点：袋口前沿 → 左肩后上方 → 垂在肩后
  draped: Object.freeze([
    Object.freeze([0.512, 1.738, -0.255]),
    Object.freeze([0.505, 1.770, -0.190]),
    Object.freeze([0.520, 1.760, -0.190]),
  ]),
  r0: 0.076,
  r1: 0.068,
  // 布楞从袋唇汇拢，在肩顶铺开，再收进手掌
  spread: 0.18,
  bunch: Object.freeze([0.100, 0.092, 0.094]),
  // 布褶尾（相对束结中心）：攥握时垂在拳下，垂搭在肩后时顺着后背垂下
  tail: Object.freeze([0.112, -0.216, 0.248]),
  tailR0: 0.036,
  tailR1: 0.084,
  // 垂搭在肩后时布褶尾朝外后下方垂落（离开外套后背）
  drapeDir: Object.freeze([0.62, -0.70, -0.35]),
  // 攥握 ↔ 垂搭过渡时束结沿肩顶上方小圆弧翻过左肩（零穿肩）
  bow: Object.freeze([0.020, 0.270, 0.060]),
});

function sackNeckEnd(w, out = V()) {
  const N = NAIWA_SACK_NECK;
  const k = Math.sin(Math.PI * w);
  return out.set(...N.drape).lerp(V(...N.grip), w).add(V(N.bow[0] * k, N.bow[1] * k, N.bow[2] * k));
}

const SACK_LIP = naiwaSackToBody(V(0.195, 0.398, 0.087));

/** 袋口束口褶中心线（身体绑定空间）：holdW = 1 攥在肩前，0 垂搭在左肩后侧。 */
export function evalNaiwaSackNeckCurve(holdW = 1) {
  const N = NAIWA_SACK_NECK;
  const w = clamp(holdW, 0, 1);
  const k = Math.sin(Math.PI * w);
  const mid = (i) => V(...N.draped[i]).lerp(V(...N.held[i]), w);
  const pts = [
    SACK_LIP.clone(),
    mid(0),
    mid(1).addScaledVector(V(...N.bow), 0.35 * k),
    mid(2).addScaledVector(V(...N.bow), 0.75 * k),
    sackNeckEnd(w),
  ];
  return new THREE.CatmullRomCurve3(pts, false, "centripetal");
}

/** 袋口束口褶截面半径（袋口处饱满 → 束结处收细）。 */
export function evalNaiwaSackNeckRadius(u) {
  // 给肩头展开的几条褶子留出宽度，袋口与束结两端各自收细。
  // 褶根藏进被拉低的袋唇，外缘逐渐展平，不能像粗绳末端搭出一截钩。
  const tuck = mix(0.40, 1, smooth(0, 0.39, u));
  return tuck * mix(NAIWA_SACK_NECK.r0, NAIWA_SACK_NECK.r1, smooth(0, 1, u)) * (1 + NAIWA_SACK_NECK.spread * Math.sin(Math.PI * clamp(u, 0, 1)));
}

/** 肩头的五道绒褶：从袋口平滑收起，外轮廓始终在碰撞审计的 1.07 倍包络内。 */
export function naiwaShoulderPleat(u, phi = 0) {
  const fold = Math.cos(phi * 5 + 0.36 * Math.sin(u * Math.PI) - 0.35);
  return fold * smooth(0, 0.12, u) * (1 - smooth(0.90, 1, u));
}

// 冠部只向外涨 7%，深槽向内压，保持整截布料在审计过的包络内。
export function naiwaShoulderRadius(u, phi) {
  const f = naiwaShoulderPleat(u, phi);
  return evalNaiwaSackNeckRadius(u) * (1 + 0.07 * f - 0.12 * Math.max(0, -f));
}

/** 束结 + 布褶尾的局部 → 身体绑定空间矩阵（未含脊柱弯曲）。 */
const BUNCH_DRAPE_Q = new THREE.Quaternion().setFromUnitVectors(V(...NAIWA_SACK_NECK.tail).normalize(), V(...NAIWA_SACK_NECK.drapeDir).normalize());
export function naiwaSackBunchMatrix(holdW = 1, out = new THREE.Matrix4()) {
  const w = clamp(holdW, 0, 1);
  const q = new THREE.Quaternion().slerp(BUNCH_DRAPE_Q, 1 - w);
  return out.compose(sackNeckEnd(w), q, V(1, 1, 1));
}

/** 束结 + 下垂布褶尾 SDF（束结局部坐标：原点为束结中心）。 */
const BUNCH_AXIS = (() => {
  const a = V(...NAIWA_SACK_NECK.tail).normalize();
  const e1 = V(1, 0, 0).addScaledVector(a, -a.x).normalize();
  const e2 = V().crossVectors(a, e1).normalize();
  return { e1, e2 };
})();
// 垂坠布兜：束结下方张开的一截空心红绒布筒（布壁厚 BUNCH_WALL），截面为 5 道深浅交错的竖向布褶星形，
// 末端敞口露出深酒红内腔；靠近束结一段为实心（被攥紧的布团）
const BUNCH_WALL = 0.026;
function sackBunchEval(x, y, z) {
  const N = NAIWA_SACK_NECK;
  let d = sdEllipsoid(x, y, z, 0, 0, 0, N.bunch[0], N.bunch[1], N.bunch[2]);
  const { e1, e2 } = BUNCH_AXIS;
  const [ax, ay, az] = N.tail;
  const L2 = ax * ax + ay * ay + az * az;
  const L = Math.sqrt(L2);
  const hu = (x * ax + y * ay + z * az) / L2;
  const h = clamp(hu, 0, 1);
  const px = x - ax * h, py = y - ay * h, pz = z - az * h;
  const radial = Math.hypot(px, py, pz);
  const ang = Math.atan2(px * e2.x + py * e2.y + pz * e2.z, px * e1.x + py * e1.y + pz * e1.z);
  // 褶脊圆鼓、褶槽窄深（|cos| 的根号形）；每道褶深浅不一
  const c = Math.abs(Math.cos(2.5 * ang + 0.3));
  // 圆润褶槽（槽底微圆，避免 V 形奇点）
  const pl = Math.pow(c * c + 0.07, 0.275);
  const vary = 0.75 + 0.25 * Math.cos(5.0 * ang + 1.9);
  const fl = smooth(0.10, 0.85, h);
  const rr = mix(N.tailR0, N.tailR1, Math.pow(h, 0.95)) * (1 + 0.30 * (pl - 0.72) * vary * fl);
  const outer = radial - rr;
  // 空心内腔（h > 0.42 起），末端平面敞口
  const hollow = smaxPoly(radial - (rr - BUNCH_WALL), (0.42 - hu) * L, 0.02);
  let flounce = smaxPoly(outer, -hollow, 0.010);
  // 敞口下摆：褶脊比褶槽略长，形成自然起伏的荷叶边
  flounce = smaxPoly(flounce, (hu - 1 - 0.045 * (pl - 0.6) * vary) * L, 0.010);
  d = sminPoly(d, flounce, 0.03);
  // 束结表面细碎放射皱（只向内雕刻）
  const ba = Math.atan2(z, x);
  const knot = smooth(0.11, 0.04, Math.hypot(x, y, z)) * Math.pow(0.5 + 0.5 * Math.cos(7.0 * ba + 0.8), 3);
  const crease = clamp(Math.pow(1 - c, 6) * fl * 1.2 + knot * 0.5, 0, 1);
  const cav = (1 - smooth(-0.004, 0.012, hollow)) * mix(1.0, 0.65, smooth(0.85, 1.0, hu));
  return { d: d + 0.004 * knot + 0.0015 * Math.sin(x * 47.0 + y * 31.0) * Math.sin(z * 43.0 - y * 17.0), crease, cav };
}
export function evalNaiwaSackBunchSDF(x, y, z) {
  return sackBunchEval(x, y, z).d;
}
/** 布兜褶槽暗影权重（0..1）。 */
export function evalNaiwaSackBunchCrease(x, y, z) {
  return sackBunchEval(x, y, z).crease;
}
/** 布兜敞口内腔暗影权重（0..1）。 */
export function evalNaiwaSackBunchCavity(x, y, z) {
  return sackBunchEval(x, y, z).cav;
}

/* ==================== 肩臂 / 腿姿态求解（纯函数，引擎与单测共用） ==================== */
export const NAIWA_SPINE = Object.freeze({ pivotY: 0.900, pivotZ: 0.020, y0: 0.760, y1: 1.700 });
export const NAIWA_ARM = Object.freeze({
  shoulderX: 0.400,
  shoulderY: 1.525,
  shoulderZ: 0.010,
  length: 0.700,
  rootR: 0.132,
  wristR: 0.098,
  handTip: 0.150,
  handScale: 1.30,
  reach: 1.10,
});
export const NAIWA_LEG = Object.freeze({ hipX: 0.235, hipY: 0.690, hipZ: 0.100, ankleX: 0.245, ankleY: 0.141, ankleZ: 0.011, r0: 0.193, r1: 0.068, footYaw: 0.22, footScale: 1.12 });

/**
 * 腿 / 脚共用的明黄 → 深橄榄棕渐变权重（按距踝心的高度 h 计）：腿管与踝顶在同一高度取同一值，
 * 两层重叠的踝部表面颜色严格一致，交界处奶油般顺滑零色阶锯齿。
 */
export const NAIWA_ANKLE_GRAD = Object.freeze({ top: 0.225, bottom: -0.043 });

/** 腿管截面半径：粗壮饱满的大腿在膝下才向脚踝平滑渐细（图 2 同款粗壮渐细小腿）。 */
export function evalNaiwaLegRadius(u) {
  // 从衣摆下到踝部为一条连贯的圆锥曲线：两端圆滑，中段均匀收窄，不在小腿处突然凹进去。
  const t = clamp((u - 0.245) / 0.755, 0, 1);
  const soft = 0.15;
  const cap = Math.min(t, 1 - t);
  const end = cap < soft ? 0.5 * cap * cap / soft : cap - 0.5 * soft;
  const taper = end / (1 - soft);
  return mix(NAIWA_LEG.r0, NAIWA_LEG.r1, t < 0.5 ? taper : 1 - taper);
}
export function evalNaiwaAnkleGrad(h) {
  return smooth(NAIWA_ANKLE_GRAD.top, NAIWA_ANKLE_GRAD.bottom, h);
}

const _q = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _footQi = new THREE.Quaternion();

/** 颈部转动（偏航 + 抬头）：绕同一颈根枢轴、按高度权重 slerp（扭转区在胡子下沿之下，圆头 + 胡子刚性随头转动）。 */
export const NAIWA_NECK = Object.freeze({ y0: 1.440, y1: 1.600, pivotY: 1.650, pivotZ: 0.020 });
const _qn = new THREE.Quaternion();
export function applyNaiwaNeck(p, neckQuat, out = V()) {
  const w = smooth(NAIWA_NECK.y0, NAIWA_NECK.y1, p.y);
  _qn.copy(_qi.identity()).slerp(neckQuat, w);
  out.set(p.x, p.y - NAIWA_NECK.pivotY, p.z - NAIWA_NECK.pivotZ).applyQuaternion(_qn);
  out.y += NAIWA_NECK.pivotY;
  out.z += NAIWA_NECK.pivotZ;
  return out;
}

/** 脊柱柔性弯曲：按高度权重对绕枢轴的旋转做 slerp（GPU 顶点着色器与 JS 挂点严格同一公式；可选先做颈部扭转）。 */
export function applyNaiwaSpine(p, spineQuat, out = V(), neckQuat = null) {
  const src = neckQuat ? applyNaiwaNeck(p, neckQuat, V()) : p;
  const w = smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, p.y);
  _q.copy(_qi.identity()).slerp(spineQuat, w);
  out.set(src.x, src.y - NAIWA_SPINE.pivotY, src.z - NAIWA_SPINE.pivotZ).applyQuaternion(_q);
  out.y += NAIWA_SPINE.pivotY;
  out.z += NAIWA_SPINE.pivotZ;
  return out;
}

/** 变形空间 → 绑定空间（脊柱弯曲 + 颈部扭转的逆映射，迭代求解；引擎与单测共用）。 */
export function naiwaDeformInverse(p, spineQuat, neckQuat = null, out = V()) {
  const q = new THREE.Quaternion();
  const pivot = V(0, NAIWA_SPINE.pivotY, NAIWA_SPINE.pivotZ);
  const neckPivot = V(0, NAIWA_NECK.pivotY, NAIWA_NECK.pivotZ);
  out.copy(p);
  // Both weights use bind-space height. Re-evaluate both in the same pass
  // because a lifted chin, unlike a pure yaw, also changes the vertical axis.
  for (let k = 0; k < 6; k++) {
    const y = out.y;
    q.identity().slerp(spineQuat, smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, y)).invert();
    out.copy(p).sub(pivot).applyQuaternion(q).add(pivot);
    if (neckQuat) {
      q.identity().slerp(neckQuat, smooth(NAIWA_NECK.y0, NAIWA_NECK.y1, y)).invert();
      out.sub(neckPivot).applyQuaternion(q).add(neckPivot);
    }
  }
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
export function solveNaiwaArmCurve(side, shoulder, target, { wristDir = null, reach = 1.12, out = 0.55, elbow = null, elbowW = 0 } = {}) {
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
  // 肘部引导（待机侧身扶肚 / 攥袋口）：上臂朝肘点送出、前臂沿手腕方向回收，袖管在肘部柔和弯折（腕端切线严格 = 手腕方向）
  if (elbow && elbowW > 0) {
    p1.lerp(shoulder.clone().lerp(elbow, 0.95), elbowW);
    p2.lerp(wrist.clone().addScaledVector(wd, -wrist.distanceTo(elbow) * 0.66), elbowW);
  }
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
export function evalNaiwaSleeveRadius(t, bellyW = 0) {
  return mix(NAIWA_ARM.rootR, NAIWA_ARM.wristR, smooth(0, 1, t)) * (1 + 0.05 * Math.sin(t * Math.PI)) * (1 - 0.19 * bellyW * smooth(0.0, 0.36, t));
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
 * 单臂完整姿态（引擎逐帧与单测共用）：肩根随脊柱弯曲 → 袖管贝塞尔 → 四指小肉爪 / 袖口矩阵（身体局部坐标）。
 * opts.elbow / opts.elbowW：肘部引导点（身体局部、已含脊柱弯曲）与权重（待机侧身扶肚 / 攥袋口）。
 */
export function computeNaiwaArmPose(side, goal, wristDir, back, spineQuat, opts = null) {
  const shoulder = applyNaiwaSpine(naiwaShoulderBind(side), spineQuat, V());
  const curve = solveNaiwaArmCurve(side, shoulder, goal, { wristDir, reach: opts?.reach || NAIWA_ARM.reach, elbow: opts?.elbow || null, elbowW: opts?.elbowW || 0 });
  // 只在侧身扶肚时收窄屏幕左臂；回正、打字和握袋手继续使用原始手型和关节。
  const bellyW = side < 0 ? clamp(opts?.bellyW || 0, 0, 1) : 0;
  curve.p1.x += 0.062 * bellyW;
  curve.p1.y -= 0.035 * bellyW;
  const endT = evalNaiwaBezierTangent(curve, 1, V());
  const hand = naiwaHandBasis(endT, back, new THREE.Matrix4());
  const hs = NAIWA_ARM.handScale;
  hand.scale(V(hs * (1 - 0.135 * bellyW), hs * (1 - 0.104 * bellyW), hs * (1 - 0.12 * bellyW)));
  hand.setPosition(curve.p3.x + endT.x * 0.010, curve.p3.y + endT.y * 0.010, curve.p3.z + endT.z * 0.010);
  const cuff = naiwaHandBasis(endT, back, new THREE.Matrix4());
  cuff.scale(V(1 - 0.130 * bellyW, 1 - 0.105 * bellyW, 1 - 0.130 * bellyW));
  cuff.setPosition(curve.p3.x - endT.x * 0.012, curve.p3.y - endT.y * 0.012, curve.p3.z - endT.z * 0.012);
  return { shoulder, curve, endT, hand, cuff, bellyW };
}

export const NAIWA_CAMERA = Object.freeze({ fov: 31, pos: Object.freeze([0, 1.82, 8.05]), look: Object.freeze([0, 1.16, 0.06]) });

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
  lowerGripY: 1.00,
  gripInsetUpper: -0.62,
  gripInsetLower: 0.86,
  gripFwdZ: 0.40,
  lowerFwdZ: 0.66,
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
  rest: Object.freeze({ x: 0.770, y: 1.000, z: 0.080 }),
  deskIdle: Object.freeze({ x: 0.720, y: 1.040, z: 0.320 }),
  hover: Object.freeze({ x: 0.560, y: 0.980, z: 0.700 }),
  cheer: Object.freeze({ x: 0.720, y: 2.020, z: 0.200 }),
  grab: Object.freeze({ x: 0.860, y: 1.360, z: 0.180 }),
  stretch: Object.freeze({ x: 0.600, y: 2.120, z: 0.120 }),
  wave: Object.freeze({ x: 0.880, y: 1.900, z: 0.260 }),
  // AI 托腮思考：右侧小手轻抬至胡子外侧的下颌，柔和托腮（爪尖低于绿瞳环、零穿胡子、零穿脸颊、零穿红领口）
  think: Object.freeze({ x: 0.365, y: 1.620, z: 0.570 }),
  // 动鼠标：左手自然微抬控鼠（目标为鼠标背中心上方）
  mouseReach: 0.95,
  mouseSwayX: 0.026,
  typeMinY: 0.640,
  typeMaxZ: 0.980,
  typeMinAbsX: 0.370,
  typeMaxAbsX: 0.920,
});

/** 打字姿态（站立桌）：轻微下沉 + 俯身前倾 + 打字臂展（引擎与单测共用）。 */
export const NAIWA_TYPING = Object.freeze({ drop: 0.000, pitch: 0.220, reach: 1.30 });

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
    arcX: side * arc * 0.24,
    arcZ: arc * 0.32,
    target: V(e.x + side * 0.105, e.y - 0.060, e.z + 0.300),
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

/* ---------- 待机：图 2 同款 3/4 朝左侧身站姿（右手扶肚皮、左手攥袋口） ---------- */
export const NAIWA_STANCE = Object.freeze({
  // 整只奶蛙（连同双腿 / 脚掌）绕竖轴转向画面左前方约 -30°，圆头再多转约 -25°（图 2：嘴线落在脸部前缘轮廓上）
  yaw: -0.496,
  neckYaw: -0.464,
  // 右手（屏幕左侧 L 臂）：自然弯曲轻扶在挺出的圆滚滚奶白大肚皮右前侧，贴合肚皮外表面保留极微小净空
  belly: Object.freeze({ theta: -0.350, y: 1.173, gap: 0.012, down: 0.44, tilt: -0.18 }),
  // 左手（R 臂）：抬起自然弯曲，真实攥握住扛在左肩前侧的红绒礼袋束口布褶（肘部向外下方自然弯折）
  grip: Object.freeze({ back: Object.freeze([0.57, 0.18, 0.80]), elbow: Object.freeze([0.670, 1.220, -0.015]), wrap: 0.121, slide: -0.018 }),
  gripElbowW: 0.85,
  gripArc: Object.freeze([0.15, -0.08, 0.18]),
  bellyArc: Object.freeze([-0.188, 0.04, 0.18]),
  bellyCurl: 0.30,
  gripCurl: 0.83,
  // 侧身待机：头和身子朝左，两颗黑瞳仁沿眼球球面转向镜头（图 2 同款悄悄往右斜眼瞟着屏幕外用户）
  gazeX: 0.651,
  gazeY: -0.068,
});

/**
 * 是否进入图 2 同款侧身待机站姿：只有在完全空闲（无打字 / 连续摸鼠标 / AI 托腮 / AI 等待招手 / 捂眼 / 贴边 / 抓起 / 庆祝 / 摸头 / 招手）时才侧身；
 * 任何一项交互都让身体与双臂平滑回正朝向键鼠（引擎逐帧与单测共用）。lookRight = 空闲时光标在奶蛙右侧 / 正上方（见 naiwaCursorLook）。
 */
export function naiwaShouldStandSideways(f = {}) {
  return !f.typing && !f.mousing && !f.aiThinking && !f.aiWaiting && !f.shielding && !f.peeking && !f.grabbed && !f.cheering && !f.petting
    && (f.waveAmt ?? 0) < 0.05 && (f.peekAmt ?? 0) < 0.02 && !f.lookRight;
}

/**
 * 侧身权重平滑速率：进入侧身（停打 / 停止操鼠后回到原版侧身瞟人站姿）约 0.4s 丝滑转回；
 * 打字 / 连续摸鼠标立刻快速回正（exit）；空闲时光标移到右侧只柔和回落（look），让头和眼慢慢转去看光标。
 */
export const NAIWA_STANCE_RATE = Object.freeze({ enter: 5.5, exit: 9.0, look: 4.0 });

// Screen y increases downwards. Give the upper cone a little hysteresis so
// hovering near its edge does not keep interrupting the left-facing stance.
export const NAIWA_CURSOR_LOOK = Object.freeze({ leftX: -0.05, staleMs: 3500 });

export function naiwaCursorLook({ relX = null, relY = 0, fresh = true, idle = true, tracking = false } = {}) {
  const has = Number.isFinite(relX) && Number.isFinite(relY) && !!fresh;
  const right = has && relX >= NAIWA_CURSOR_LOOK.leftX - (tracking ? 0.04 : 0);
  const above = has && relY < -Math.max(0.15, -relX * 0.52) + (tracking ? 0.06 : 0);
  return {
    side: !has ? "none" : right ? "right" : above ? "above" : "left",
    lookRight: !!idle && (right || above),
    followCursor: !idle || right || above,
  };
}

// Only the neck and eyes gain extra reach; the existing mouse-hand direction
// stays unchanged. A positive lift is an upward look, i.e. negative head pitch.
// The caller reuses one record, and the same outputs drive mesh and shader.
export function naiwaFollowPose(dx, dy, weight, mouseAmt, out = {}) {
  const right = Math.tanh(Math.max(0, dx) * 1.65);
  const lift = Math.tanh(Math.max(0, -dy) * 1.50);
  const reach = right * weight * (1 - 0.18 * lift * lift);
  const up = lift * weight * (1 - 0.12 * right * right);
  out.yaw = 0.235 * reach;
  out.pitch = -0.110 * up;
  // Do not let the mouse pose's downward inclination cancel looking up.
  out.spine = -0.052 * up - 0.05 * up * mouseAmt;
  out.eyeX = 0.110 * reach;
  out.eyeY = 0.135 * up;
  out.mouseBias = 0.6 * mouseAmt * (1 - Math.max(reach, up));
  // Inset eyes are angled out on the cheeks; converge gently on the target.
  out.convergence = 0.14 * Math.max(reach, up);
  return out;
}

// Intersect the desired gaze direction with a safe cone about the viewer.
// Eye-local coordinates include the 0.8 depth scale of the rendered lens.
// Only the oblique eye usually reaches the limit; do not flatten the near one.
export function naiwaVisiblePupil(gx, gy, viewer, out) {
  const gz = Math.sqrt(Math.max(0, 1 - gx * gx - gy * gy));
  const dot = gx * viewer.x + gy * viewer.y + gz * viewer.z;
  const limit = 0.77;
  if (dot >= limit) return out.set(gx, gy);
  const k = Math.sqrt((1 - limit * limit) / Math.max(1e-8, 1 - dot * dot));
  return out.set(k * gx + (limit - k * dot) * viewer.x, k * gy + (limit - k * dot) * viewer.y);
}

/** 侧身权重本帧的平滑速率（sideOn 时 enter；仅因光标在右侧而回落时 look；其余交互回正 exit）。 */
export function naiwaStanceRate(sideOn, lookOnly = false) {
  return sideOn ? NAIWA_STANCE_RATE.enter : lookOnly ? NAIWA_STANCE_RATE.look : NAIWA_STANCE_RATE.exit;
}

/** 空闲眼神基准：光标追踪分量 + 侧身瞟人分量（侧身权重 1、追踪权重 0 时严格等于原版 gazeX / gazeY）。 */
export function naiwaIdleGaze({ dirX = 0, dirY = 0, followAmt = 0, sideW = 0 } = {}) {
  return [dirX * 0.24 * followAmt + NAIWA_STANCE.gazeX * sideW, -dirY * 0.14 * followAmt + NAIWA_STANCE.gazeY * sideW];
}

/**
 * 键鼠按需显隐（圣诞奶蛙专属，不改 theme-kit 对其余角色的默认行为）：
 * - 待机 / AI 托腮 / 摸头 / 贴边躲猫猫 / 抓起时键盘与鼠标完全隐藏（显隐值 0、visible = false），呈现纯享潮玩站姿；
 * - 打字（held / 距最近一次按键 < keyHoldMs）时紧凑圣诞键盘以弹性缩放渐显（约 200ms）浮现在身前；停打约 1.1s 开始收起，约 1.4s 完全收回；
 * - 只有「连续摸鼠标」（见 NAIWA_MOUSE_INTENT）时小鼠标才独立弹出；停止操鼠 mouseHoldMs 后约 0.25s 平滑淡出（零星划过鼠标绝不弹出）。
 */
export const NAIWA_DESK = Object.freeze({
  keyHoldMs: 1100,
  mouseHoldMs: 1000,
  rise: Object.freeze({ k: 210, d: 18.2 }),
  fall: Object.freeze({ k: 676, d: 52 }),
  boardDrop: 0.30,
  boardTilt: 0.30,
  mouseDrop: 0.24,
  mouseTilt: 0.26,
});

/** 键盘 / 鼠标各自的显隐目标（纯函数，引擎逐帧与单测共用）。 */
// Windows intentionally sends this fixed activity marker instead of a physical key.
const ANONYMOUS_KEY_ACTIVITY = "keyboard-activity";

export function selectNaiwaAnonymousTap(keys, lastSide) {
  const side = lastSide === "L" ? "R" : "L";
  // Decorative, alternating home-row targets; never derived from the user's input.
  const key = keys.find(k => k.label === (side === "L" ? "f" : "j"));
  return key ? { key, side } : null;
}

export function naiwaDeskDemand(f = {}) {
  const show = f.show !== false;
  const blocked = !!f.petting || !!f.peeking || !!f.grabbed || !!f.asleep;
  return {
    kb: show && !blocked && !!f.typing,
    mouse: show && !blocked && !!f.mousing,
  };
}

/** 显隐弹簧单步：唤出轻弹性跃出（约 3% 柔和回弹）、收起临界阻尼无回弹隐入；返回同一 st（{ val, vel }）。 */
export function stepNaiwaDeskReveal(st, on, dt) {
  const target = on ? 1 : 0;
  const stepDt = Math.min(Number.isFinite(dt) && dt > 0 ? dt : 0, 0.032);
  if (stepDt > 0) {
    const { k, d } = on ? NAIWA_DESK.rise : NAIWA_DESK.fall;
    // 子步长 ≤ 1/120s：收起弹簧较硬，30fps 低功耗帧率下也保持临界阻尼、零正负抖动
    const n = Math.ceil(stepDt * 120 - 1e-9);
    const h = stepDt / n;
    for (let i = 0; i < n; i++) {
      st.vel += ((target - st.val) * k - st.vel * d) * h;
      st.val += st.vel * h;
    }
    if (target === 0 && st.val <= 0.004 && Math.abs(st.vel) < 0.04) { st.val = 0; st.vel = 0; }
    else if (target === 1 && Math.abs(1 - st.val) <= 0.003 && Math.abs(st.vel) < 0.04) { st.val = 1; st.vel = 0; }
  }
  return st;
}

/**
 * 「连续摸鼠标」判定（圣诞奶蛙专属）：只有用户真的在持续操鼠时才弹出圣诞小鼠标，日常偶尔划过光标桌面不挂鼠标。
 * 满足任一即进入持续操鼠态：
 * 1. lastMouse 连续刷新（相邻刷新间隔 ≤ gapMs），累计连续活跃 ≥ sustainMs；
 * 2. clickWindowMs 内 mouseDown 上升沿 ≥ clicks 次；或持续按住（拖动）≥ dragMs。
 * 进入后任何移动 / 按住都续命；lastMouse 不再刷新且松开鼠标满 releaseMs 后退出。
 */
export const NAIWA_MOUSE_INTENT = Object.freeze({
  gapMs: 350,
  sustainMs: 600,
  clickWindowMs: 1000,
  clicks: 2,
  dragMs: 600,
  releaseMs: NAIWA_DESK.mouseHoldMs,
});

export function createNaiwaMouseIntent() {
  return { seen: -1e12, runStart: -1e12, prevDown: false, downAt: -1e12, clicks: [], active: false, lastActivity: -1e12 };
}

/** 单帧推进连续操鼠状态机（引擎逐帧与单测共用）；返回是否处于持续操鼠态。 */
export function stepNaiwaMouseIntent(st, { now, lastMouse, mouseDown } = {}) {
  const C = NAIWA_MOUSE_INTENT;
  const lm = Number.isFinite(lastMouse) ? lastMouse : -1e12;
  const down = !!mouseDown;
  if (lm > st.seen) {
    if (lm - st.seen > C.gapMs) st.runStart = lm;
    st.seen = lm;
  } else if (lm < st.seen) {
    // 键鼠被隐藏（app 传 -1e9）或时钟回绕：清空移动轨迹
    st.seen = lm;
    st.runStart = lm;
  }
  if (down && !st.prevDown) {
    st.clicks.push(now);
    st.downAt = now;
  }
  st.prevDown = down;
  while (st.clicks.length && now - st.clicks[0] > C.clickWindowMs) st.clicks.shift();
  const liveRun = now - st.seen <= C.gapMs;
  const sustained = liveRun && st.seen - st.runStart >= C.sustainMs;
  const clickBurst = st.clicks.length >= C.clicks;
  const drag = down && now - st.downAt >= C.dragMs;
  if (sustained || clickBurst || drag) st.active = true;
  st.lastActivity = Math.max(st.lastActivity, st.seen, down ? now : -1e12);
  if (st.active && !down && now - st.lastActivity >= C.releaseMs) {
    st.active = false;
    st.clicks.length = 0;
    st.runStart = st.seen;
  }
  return st.active;
}

/** 显隐过渡是否仍在进行（过渡期间 isAnimating() 必须为 true，低功耗节流循环才不会卡在半透明中间帧）。 */
export function naiwaDeskRevealSettled(st, on) {
  return st.vel === 0 && st.val === (on ? 1 : 0);
}

/** 侧身待机双手目标（身体局部坐标，未含脊柱弯曲；引擎与单测共用）。 */
/**
 * 小肉爪轻扶圆肚皮（侧身扶肚 / 正面轻拍肚皮 / 摸头享受共用）：沿肚皮外表面放置掌心，按「实际弯曲后的四指小肉爪表面」
 * 迭代校正，使整只手（含微曲指尖）与肚皮外表面恰好保持 gap 的极微小净空、零压入；手腕略抬离肚皮让袖口留出净空。
 */
export function computeNaiwaBellyHandPose(side, { theta, y, gap = 0.012, down = 0.40, tilt = -0.18, curl = 0.30, bellyW = 0 }) {
  const hs = NAIWA_ARM.handScale;
  const dir = V(Math.sin(theta), 0, Math.cos(theta));
  let lo = 0, hi = 1.2;
  for (let i = 0; i < 44; i++) {
    const m = (lo + hi) * 0.5;
    if (evalNaiwaBodySDF(dir.x * m, y, dir.z * m) < 0) lo = m;
    else hi = m;
  }
  const surf = V(dir.x * lo, y, dir.z * lo);
  const n = sdfGrad(evalNaiwaBodySDF, surf.x, surf.y, surf.z, V());
  // 四指朝肚皮中线方向平伏、略向下
  const up = V(-side * Math.cos(theta), 0, side * Math.sin(theta)).addScaledVector(V(0, -1, 0), down);
  up.addScaledVector(n, -up.dot(n)).normalize().addScaledVector(n, tilt).normalize();
  const palm = surf.clone().addScaledVector(n, NAIWA_HAND_DIM.depth * hs + gap);
  const goal = palm.clone().addScaledVector(up, -NAIWA_HAND_DIM.palmY * hs);
  const pts = naiwaHandSurfacePoints();
  const qi = new THREE.Quaternion();
  const hp = V();
  const mirror = side > 0 ? -1 : 1;
  for (let it = 0; it < 6; it++) {
    const pose = computeNaiwaArmPose(side, goal, up, n, qi, { bellyW });
    let minD = Infinity;
    for (const h of pts) {
      naiwaHandCurlPoint(h, curl, hp);
      hp.x *= mirror;
      hp.applyMatrix4(pose.hand);
      minD = Math.min(minD, evalNaiwaBodySDF(hp.x, hp.y, hp.z));
    }
    goal.addScaledVector(n, gap - minD);
    if (Math.abs(gap - minD) < 1e-4) break;
  }
  return { surface: surf, normal: n, goal, up, back: n.clone(), curl };
}

/** 正面轻拍肚皮 / 摸头享受时双手轻扶的圆肚皮位置（左右对称，单测共用）。 */
export const NAIWA_BELLY_PAT = Object.freeze({ theta: 0.44, y: 1.080, gap: 0.022, curl: 0.30, pat: 0.032 });
let BELLY_PAT_POSES = null;
export function computeNaiwaBellyPatPoses() {
  if (!BELLY_PAT_POSES) {
    const B = NAIWA_BELLY_PAT;
    BELLY_PAT_POSES = {
      L: computeNaiwaBellyHandPose(-1, { theta: -B.theta, y: B.y, gap: B.gap, curl: B.curl }),
      R: computeNaiwaBellyHandPose(1, { theta: B.theta, y: B.y, gap: B.gap, curl: B.curl }),
    };
  }
  return BELLY_PAT_POSES;
}

/** 点小爪时在招手的最高点短暂眨一只眼；仅跟随手动招手，不覆盖 AI、隐私与休息表情。 */
export function naiwaPawWink(elapsedMs, blocked = false) {
  if (blocked || elapsedMs <= 160 || elapsedMs >= 660) return 0;
  return smooth(160, 330, elapsedMs) * (1 - smooth(470, 660, elapsedMs));
}

export function computeNaiwaStancePose() {
  const S = NAIWA_STANCE;
  const hs = NAIWA_ARM.handScale;
  const b = S.belly;
  const bh = computeNaiwaBellyHandPose(-1, { theta: b.theta, y: b.y, gap: b.gap, down: b.down, tilt: b.tilt, curl: S.bellyCurl, bellyW: 1 });
  const g = V(...NAIWA_SACK_NECK.grip);
  const gb = V(...S.grip.back).normalize();
  const elbow = V(...S.grip.elbow);
  const fore = g.clone().sub(elbow).normalize();
  const gup = fore.addScaledVector(gb, -fore.dot(gb)).normalize();
  const gpalm = g.clone().addScaledVector(gb, S.grip.wrap).addScaledVector(gup, S.grip.slide);
  const gripGoal = gpalm.clone().addScaledVector(gup, -NAIWA_HAND_DIM.palmY * hs);
  return {
    yaw: S.yaw,
    bellySurface: bh.surface,
    bellyNormal: bh.normal,
    bellyGoal: bh.goal,
    bellyUp: bh.up,
    bellyBack: bh.back,
    gripGoal,
    gripUp: gup,
    gripBack: gb,
    gripElbow: elbow,
    gripElbowW: S.gripElbowW,
    // 侧身 ↔ 回正过渡时攥袋口的左手沿外前方圆弧抬起（手臂保持舒展，零折袖）
    gripArc: V(...S.gripArc),
    bellyArc: V(...S.bellyArc),
  };
}

/* ==================== Surface Nets SDF 雕塑网格 ==================== */
function buildSdfGeometry(evalD, bounds, res, { smoothPasses = 2, aoH = [0.016, 0.036], project = 2, relaxFlips = false } = {}) {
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
  // A triangle supplies at most two neighbors per incident vertex. Reserve
  // one contiguous row per vertex, preserving Set insertion order exactly.
  const start = new Uint32Array(n + 1);
  for (const v of index) start[v + 1] += 2;
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const next = start.slice();
  const neighbors = new Uint32Array(start[n]);
  const add = (i, v) => {
    for (let p = start[i]; p < next[i]; p++) if (neighbors[p] === v) return;
    neighbors[next[i]++] = v;
  };
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    add(a, b); add(a, c); add(b, a); add(b, c); add(c, a); add(c, b);
  }
  const tmp = new Float32Array(pos.length);
  for (let pass = 0; pass < smoothPasses; pass++) {
    for (let i = 0; i < n; i++) {
      const count = next[i] - start[i];
      if (!count) { tmp[i * 3] = pos[i * 3]; tmp[i * 3 + 1] = pos[i * 3 + 1]; tmp[i * 3 + 2] = pos[i * 3 + 2]; continue; }
      let ax = 0, ay = 0, az = 0;
      for (let p = start[i]; p < next[i]; p++) {
        const k = neighbors[p] * 3;
        ax += pos[k]; ay += pos[k + 1]; az += pos[k + 2];
      }
      const inv = 1 / count;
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
  if (relaxFlips) {
    // 布褶 / 翻卷唇缘等细密起伏处的亚体素折叠：局部拉普拉斯松弛折叠三角的顶点（不删三角，网格保持水密零破洞）
    const gv = new Float32Array(n * 3);
    const setG = (i) => { const [gx, gy, gz] = grad(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); gv[i * 3] = gx; gv[i * 3 + 1] = gy; gv[i * 3 + 2] = gz; };
    for (let i = 0; i < n; i++) setG(i);
    for (let it = 0; it < 8; it++) {
      const bad = new Set();
      for (let t = 0; t < index.length; t += 3) {
        const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
        const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
        const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
        const fx = e1y * e2z - e1z * e2y, fy = e1z * e2x - e1x * e2z, fz = e1x * e2y - e1y * e2x;
        const sn = fx * (gv[a] + gv[b] + gv[c]) + fy * (gv[a + 1] + gv[b + 1] + gv[c + 1]) + fz * (gv[a + 2] + gv[b + 2] + gv[c + 2]);
        if (!(sn > 0)) { bad.add(index[t]); bad.add(index[t + 1]); bad.add(index[t + 2]); }
      }
      if (!bad.size) break;
      for (const i of bad) {
        const count = next[i] - start[i];
        if (!count) continue;
        let ax = 0, ay = 0, az = 0;
        for (let p = start[i]; p < next[i]; p++) {
          const k = neighbors[p] * 3;
          ax += pos[k]; ay += pos[k + 1]; az += pos[k + 2];
        }
        pos[i * 3] = ax / count; pos[i * 3 + 1] = ay / count; pos[i * 3 + 2] = az / count;
      }
      for (const i of bad) setG(i);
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
      for (let p = start[i]; p < next[i]; p++) acc += ao[neighbors[p]];
      aoTmp[i] = acc / (next[i] - start[i] + 1);
    }
    ao.set(aoTmp);
  }
  // 剔除切割棱角处 Surface Nets 偶发的亚体素折叠碎片三角（面法线与 SDF 梯度法线相反，均位于绒边 / 翻领覆盖下）
  let valid = 0;
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
    const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
    const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
    const fx = e1y * e2z - e1z * e2y, fy = e1z * e2x - e1x * e2z, fz = e1x * e2y - e1y * e2x;
    const area2 = fx * fx + fy * fy + fz * fz;
    const sn = fx * (nor[a] + nor[b] + nor[c]) + fy * (nor[a + 1] + nor[b + 1] + nor[c + 1]) + fz * (nor[a + 2] + nor[b + 2] + nor[c + 2]);
    if (area2 > 1e-20 && sn > 0) {
      index[valid++] = index[t];
      index[valid++] = index[t + 1];
      index[valid++] = index[t + 2];
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  geo.setAttribute("aAO", new THREE.BufferAttribute(ao, 1));
  index.length = valid;
  geo.setIndex(index);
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

/** 前襟白绒边与皮带交叠：绒边连续平贴在黑皮带外侧（皮带从绒边下方穿过），带宽内绒边整体外抬贴住皮带表面，零悬空零切穿。 */
export const NAIWA_TRIM_LIMITS = Object.freeze({
  beltTop: NAIWA_COAT.beltY + NAIWA_COAT.beltH * 0.5,
  beltBot: NAIWA_COAT.beltY - NAIWA_COAT.beltH * 0.5,
  lift: 0.026,
});

/** 绒边在皮带带宽内的外抬权重（0 = 皮带外，1 = 皮带带宽内，平滑过渡）。 */
export function evalNaiwaTrimBeltLift(y) {
  const T = NAIWA_TRIM_LIMITS;
  return smooth(T.beltBot - 0.070, T.beltBot + 0.020, y) * (1 - smooth(T.beltTop - 0.020, T.beltTop + 0.070, y));
}

// 左右两道前襟白绒边（正面投影路径，左右严格对称）：从披肩领圈前端顺滑长出，沿敞怀大圆弧绕过圆挺大肚皮两侧，
// 连续平贴着越过黑皮带，向下圆润内收汇入底圈白绒下摆
// 左前襟绒边（+x）
export const NAIWA_FRONT_EDGE_NEAR = Object.freeze([
  [0.147, 1.500], [0.204, 1.465], [0.284, 1.418], [0.351, 1.357], [0.410, 1.274], [0.457, 1.187],
  [0.484, 1.090], [0.476, 0.975], [0.464, 0.880], [0.446, 0.785], [0.404, 0.702], [0.318, 0.648], [0.190, 0.624],
].map((p) => Object.freeze(p)));
// 右前襟绒边（-x）：左前襟的镜像
export const NAIWA_FRONT_EDGE_MAIN = Object.freeze(NAIWA_FRONT_EDGE_NEAR.map(([x, y]) => Object.freeze([-x, y])));
// 兼容旧导出名（单测 / 文档引用）
export const NAIWA_FRONT_EDGE = NAIWA_FRONT_EDGE_NEAR;

function projectToLevel(sdf, p, level, g, iters = 8) {
  for (let k = 0; k < iters; k++) {
    const d = sdf(p.x, p.y, p.z) - level;
    sdfGrad(sdf, p.x, p.y, p.z, g);
    p.addScaledVector(g, -d);
  }
  sdfGrad(sdf, p.x, p.y, p.z, g);
  return p;
}

/** 贴合外套外表面的柔软绒边扫掠管：控制点 → 向心 Catmull-Rom → 逐点回投到「外表面 + 偏移」等值面。 */
function buildSurfaceTube(ctrl, { samples, offsetAt, radiusAt, radial, capStart = false, capEnd = false, smoothPasses = 10 }) {
  const curve = new THREE.CatmullRomCurve3(ctrl, false, "centripetal");
  const centers = [], normals = [];
  const g = V();
  for (let i = 0; i <= samples; i++) {
    const u = i / samples;
    const p = curve.getPoint(u);
    projectToLevel(evalNaiwaCoatOuterSDF, p, offsetAt(u, p), g);
    centers.push(p);
  }
  // 中心线拉普拉斯柔化 + 回投：拐角处（交汇点 J / 领背转角 / 越过皮带）圆润过渡，曲率半径始终大于管半径（零自交零翻面）
  const tmp = centers.map((c) => c.clone());
  for (let pass = 0; pass < smoothPasses; pass++) {
    for (let i = 1; i < samples; i++) tmp[i].copy(centers[i]).multiplyScalar(0.5).addScaledVector(centers[i - 1], 0.25).addScaledVector(centers[i + 1], 0.25);
    for (let i = 1; i < samples; i++) {
      centers[i].copy(tmp[i]);
      projectToLevel(evalNaiwaCoatOuterSDF, centers[i], offsetAt(i / samples, centers[i]), g, 3);
    }
  }
  for (const c of centers) {
    sdfGrad(evalNaiwaCoatOuterSDF, c.x, c.y, c.z, g);
    normals.push(g.clone());
  }
  // radiusAt(u, phi, center)：第三参数为该截面真实中心点
  const geo = buildSweep(centers, normals, { radial, radiusAt: (u, phi) => radiusAt(u, phi, centers[Math.round(u * samples)]), capStart, capEnd });
  // 绒边管中心线与逐截面最大半径（单测按胶囊链精确求「手 / 袖 / 束结 ↔ 绒边」净空）
  const rMax = centers.map((c, i) => {
    let r = 0;
    for (let k = 0; k < 24; k++) r = Math.max(r, ...radiusAt(i / samples, (k / 24) * Math.PI * 2, c));
    return r;
  });
  geo.userData.tubes = [{ centers: centers.map((c) => c.toArray()), rMax }];
  return geo;
}

function frontPoint(x, y) {
  return V(x, y, frontZ(evalNaiwaCoatOuterSDF, x, y));
}

/** 前襟两道白绒边（主绒边含交叠领左襟斜段）。 */
function buildCoatTrim(isLow) {
  const c = NAIWA_COAT;
  const T = NAIWA_TRIM_LIMITS;
  const out = [];
  const paths = [
    { pts: NAIWA_FRONT_EDGE_MAIN, seed: 1.7, r0: c.trimR, collarU: 0 },
    { pts: NAIWA_FRONT_EDGE_NEAR, seed: 3.3, r0: c.trimR, collarU: 0 },
  ];
  for (const P of paths) {
    // 被压住的一边到圆肚侧面才从红呢下逐渐露出。
    const tucked = (u) => P.pts === NAIWA_FRONT_EDGE_NEAR ? 1 - smooth(0.202, 0.328, u) : 0;
    const ctrl = P.pts.map(([x, y]) => frontPoint(x, y));
    out.push(buildSurfaceTube(ctrl, {
      samples: isLow ? 72 : 132,
      radial: isLow ? 12 : 18,
      capStart: true,
      capEnd: true,
      // 平贴外套表面；越过黑皮带处整体外抬贴住皮带外表面（皮带从绒边下方穿过）
      offsetAt: (u, p) => P.r0 * 0.24 - 0.090 * tucked(u) + T.lift * evalNaiwaTrimBeltLift(p.y),
      radiusAt: (u, phi, ctr) => {
        // 交叠领段（主绒边前 30%）为饱满厚围领，向下平滑收为前襟绒边；起点 / 末端圆润收口汇入
        const rr = P.collarU > 0 ? mix(c.collarR, c.trimR, smooth(P.collarU * 0.55, P.collarU * 1.15, u)) : c.trimR;
        const k = mix(0.55, 1, smooth(0, 0.05, u)) * mix(1, 0.72, smooth(0.93, 1, u));
        const r = rr * (1 - 0.66 * tucked(u)) * (1 + 0.75 * fluffLump(u * 1.3 + P.seed, phi, P.seed)) * k;
        return [r * 0.80, r * 1.16];
      },
    }));
  }
  // 金扣以下的小段奶油绒门襟：两端藏在腰带与下摆后面，不伸入金扣镂空。
  out.push(buildSurfaceTube([0.614, 0.736, 0.832, 0.890].map((y) => frontPoint(0, y)), {
    samples: isLow ? 14 : 24, radial: isLow ? 12 : 18, capStart: true, capEnd: true,
    offsetAt: (u) => 0.005 - 0.023 * smooth(0.72, 1, u),
    radiusAt: (u, phi) => {
      const r = (1 + 0.5 * fluffLump(u, phi, 0.4)) * (1 - 0.35 * smooth(0.8, 1, u));
      return [0.036 * r, 0.073 * r];
    },
  }));
  return mergeGeos(out);
}

/**
 * 连续交叉领：远侧从右片绕到左肩、兜住后颈，近侧从右肩斜压到左片。
 * 两条弧线穿过胸口时做高低差，接头收细埋入两侧襟边。
 */
function buildCollar(isLow) {
  const c = NAIWA_COAT;
  const C = NAIWA_COLLAR;
  const [sx, sy] = C.side;
  const lapel = NAIWA_FRONT_EDGE_NEAR.slice(0, 4).reverse();
  const ctrl = lapel.map(([x, y]) => frontPoint(x, y));
  const crossing = [[0, 1.548], [-0.118, 1.600], [-0.208, 1.649]];
  // 胡须下方的内领顺肩颈压低；外侧斜襟、领背仍使用原有路径。
  for (const [x, y] of crossing) ctrl.push(frontPoint(x, y - 0.055 * smooth(0, 0.19, -x)));
  const pf = frontPoint(-sx, sy - 0.054), pn = frontPoint(sx, sy);
  ctrl.push(pf);
  const a0 = Math.atan2(pf.z, pf.x) + 0.12;
  const a1 = Math.atan2(pn.z, pn.x) + Math.PI * 2 - 0.12;
  const NB = 16;
  for (let i = 1; i < NB; i++) {
    const th = mix(a0, a1, i / NB);
    const r = sectionRadius(evalNaiwaCoatOuterSDF, th, C.backY);
    ctrl.push(V(Math.cos(th) * r, C.backY, Math.sin(th) * r));
  }
  ctrl.push(pn);
  for (const [x, y] of crossing.slice().reverse()) ctrl.push(frontPoint(-x, y));
  for (const [x, y] of lapel.slice().reverse()) ctrl.push(frontPoint(-x, y));
  const crossU = lapel.length / (ctrl.length - 1);
  // 远侧绒边在交点下方被压扁，向两端逐渐复厚并接回围肚边。
  const underlap = (u) => 1 - smooth(crossU, crossU + 0.081, u);
  const inset = (u) => smooth(0.133, 0.182, u) * (1 - smooth(0.216, 0.304, u));
  return buildSurfaceTube(ctrl, {
    samples: isLow ? 120 : 220, radial: isLow ? 12 : 18,
    capStart: true, capEnd: true, smoothPasses: 50,
    offsetAt: (u) => 0.014 + 0.035 * Math.exp(-(((1 - u - crossU) / 0.055) ** 2))
      - 0.084 * underlap(u) - 0.024 * inset(u),
    radiusAt: (u, phi) => {
      const e = Math.min(u, 1 - u);
      const k = mix(0.60, 1, smooth(0, 0.055, e)) * (1 - 0.81 * underlap(u)) * (1 - 0.06 * inset(u));
      const r = mix(c.trimR, c.collarR, smooth(0.075, 0.23, e)) * (1 + 0.60 * fluffLump(u * 1.7, phi, 4.2)) * k;
      return [r * 0.80, r * 1.02];
    },
  });
}

function mergeGeos(list) {
  const pos = [], nor = [], idx = [];
  const tubes = [];
  let off = 0;
  for (const g of list) {
    if (g.userData?.tubes) tubes.push(...g.userData.tubes);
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
  if (tubes.length) geo.userData.tubes = tubes;
  return geo;
}

// 外套外表面（不含开口切割，供绒边 / 皮带贴合）：皮带以下厚绒下摆圆润外扩（大衣下摆饱满蓬起，不随身躯收窄）
export function evalNaiwaCoatThick(y) {
  return NAIWA_COAT.thick + NAIWA_COAT.flare * smooth(0.96, NAIWA_COAT.hemY, y);
}
function evalNaiwaCoatOuterSDF(x, y, z) {
  return evalNaiwaBodySDF(x, y, z) - evalNaiwaCoatThick(y);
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
      // 宽厚皮带：中段饱满外鼓（盖住从其后方穿过的前襟绒边）
      const bulge = 0.006 + 0.022 * Math.pow(Math.max(0, 1 - h * h), 0.35);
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

// 粗壮圆角立体金方扣（外框 / 镂空内孔，单测共用）
export const NAIWA_BUCKLE = Object.freeze({ w: 0.186, h: 0.172, r: 0.040, holeW: 0.124, holeH: 0.110, holeR: 0.024, lift: 0.032 });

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

function roundedSlab(w, d, r, height, curveSegments = 5) {
  const geo = new THREE.ExtrudeGeometry(roundedRectShape(w, d, Math.min(r, w / 2, d / 2)), { depth: height, bevelEnabled: false, curveSegments });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function buildRoundedBox(w, h, d, r, seg = 6) {
  const geo = new THREE.BoxGeometry(w, h, d, seg, seg, seg);
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const hx = w / 2 - r, hy = h / 2 - r, hz = d / 2 - r;
  const v = V();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const cx = clamp(x, -hx, hx), cy = clamp(y, -hy, hy), cz = clamp(z, -hz, hz);
    v.set(x - cx, y - cy, z - cz);
    const l = v.length();
    if (l > 1e-6) v.multiplyScalar(r / l);
    pos.setXYZ(i, cx + v.x, cy + v.y, cz + v.z);
    // 解析圆角法线：微倒角棱边连续柔和（不出现分面硬折光）
    if (l > 1e-6) nor.setXYZ(i, v.x / r, v.y / r, v.z / r);
  }
  pos.needsUpdate = true;
  nor.needsUpdate = true;
  return geo;
}

/** 合并网格（保留逐顶点 aAO；缺省 AO = 0）。 */
function mergeGeosAO(list) {
  const pos = [], nor = [], ao = [], idx = [];
  let off = 0;
  for (const g of list) {
    const n = g.attributes.position.count;
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    const a = g.attributes.aAO;
    for (let i = 0; i < n; i++) ao.push(a ? a.getX(i) : 0);
    for (const i of g.index.array) idx.push(i + off);
    off += n;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(nor), 3));
  geo.setAttribute("aAO", new THREE.BufferAttribute(new Float32Array(ao), 1));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * 收藏级礼盒（礼盒局部坐标，中心为原点）：微倒角盒身 + 微凸盒盖（交界细缝投影烘焙进 aAO）
 * + 紧裹四面与盒盖边缘的十字宽丝缎带 + 饱满立体的 3D 双耳蝴蝶结（内侧凹洞暗影）+ 中心结扣 + 两条微卷飘带尾。
 */
export const NAIWA_GIFT_CRAFT = Object.freeze({ lidH: 0.30, overhang: 0.008, ribbonT: 0.006, ribbonW: 0.21, bowR: 0.21, bowLift: 0.42 });

export function buildNaiwaGiftGeometry(w, h, d, isLow = false) {
  const G = NAIWA_GIFT_CRAFT;
  const seg = isLow ? 4 : 7;
  const o = G.overhang, t = G.ribbonT;
  const lidH = h * G.lidH;
  const bodyH = h - lidH * 0.55;
  const bodyY = -h / 2 + bodyH / 2;
  const lidY = h / 2 - lidH / 2;
  const lidBottom = h / 2 - lidH;
  const at = (geo, x, y, z) => { geo.translate(x, y, z); return geo; };
  // 盒身 + 盒盖
  const body = at(buildRoundedBox(w, bodyH, d, Math.min(w, bodyH, d) * 0.09, seg), 0, bodyY, 0);
  {
    const p = body.attributes.position;
    const ao = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) ao[i] = smooth(lidBottom - 0.034, lidBottom - 0.002, p.getY(i)) * 0.95;
    body.setAttribute("aAO", new THREE.BufferAttribute(ao, 1));
  }
  const lid = at(buildRoundedBox(w + 2 * o, lidH, d + 2 * o, Math.min(lidH * 0.32, 0.016), seg), 0, lidY, 0);
  // 十字宽丝缎带（盒身段 + 盒盖段，均略厚于盒面 t）
  const rw = Math.min(w, d) * G.ribbonW;
  const rr = 0.0032;
  const parts = [
    at(buildRoundedBox(rw, bodyH + 2 * t, d + 2 * t, rr, 3), 0, bodyY, 0),
    at(buildRoundedBox(w + 2 * t, bodyH + 2 * t, rw, rr, 3), 0, bodyY, 0),
    at(buildRoundedBox(rw, lidH + 2 * t, d + 2 * o + 2 * t, rr, 3), 0, lidY, 0),
    at(buildRoundedBox(w + 2 * o + 2 * t, lidH + 1.4 * t, rw, rr, 3), 0, lidY - 0.3 * t, 0),
  ];
  // 3D 双耳蝴蝶结：两只泪滴形缎带圈（扁平缎带截面，圈内凹洞烘焙暗影）
  const y0 = h / 2 + t;
  const bowR = Math.min(w, d) * G.bowR;
  const loopN = isLow ? 20 : 36;
  for (const s of [-1, 1]) {
    const el = G.bowLift, yaw = s * 0.30;
    const out = V(s * Math.cos(el), Math.sin(el), 0).applyAxisAngle(V(0, 1, 0), yaw);
    const up = V(-s * Math.sin(el), Math.cos(el), 0).applyAxisAngle(V(0, 1, 0), yaw);
    const nrm = V().crossVectors(out, up).normalize();
    const L = bowR * 1.95, Hh = bowR * 0.80;
    const centers = [], normals = [];
    for (let i = 0; i < loopN; i++) {
      const th = (i / loopN) * Math.PI * 2;
      const a = (L * (1 - Math.cos(th))) / 2;
      const b = Hh * Math.sin(th) * (0.50 + 0.50 * (1 - Math.cos(th)) / 2);
      centers.push(V(0, y0 + rw * 0.30, 0).addScaledVector(out, a + rw * 0.18).addScaledVector(up, b));
      normals.push(nrm.clone());
    }
    const loop = buildSweep(centers, normals, {
      closed: true,
      radial: isLow ? 8 : 12,
      radiusAt: (u) => {
        // 缎带在结扣处被收紧变窄，外端舒展饱满
        const k = 0.62 + 0.38 * Math.sin(Math.PI * Math.min(1, (1 - Math.cos(u * Math.PI * 2)) / 2));
        return [rw * 0.50 * k, 0.0048];
      },
    });
    const c = centers.reduce((acc, p) => acc.add(p), V()).multiplyScalar(1 / centers.length);
    const p = loop.attributes.position, n = loop.attributes.normal;
    const ao = new Float32Array(p.count);
    const q = V();
    for (let i = 0; i < p.count; i++) {
      q.set(c.x - p.getX(i), c.y - p.getY(i), c.z - p.getZ(i)).normalize();
      ao[i] = smooth(0.05, 0.75, q.x * n.getX(i) + q.y * n.getY(i) + q.z * n.getZ(i)) * 0.85;
    }
    loop.setAttribute("aAO", new THREE.BufferAttribute(ao, 1));
    parts.push(loop);
    // 微卷垂落飘带尾：从结扣沿盒盖顶面斜向前方，越过盒盖前棱后贴着盒盖前面垂下，末端轻轻外卷
    const fz = d / 2 + o + t;
    const path = new THREE.CatmullRomCurve3([
      V(s * rw * 0.15, y0 + 0.010, 0.004),
      V(s * bowR * 0.55, y0 + 0.006, fz * 0.50),
      V(s * bowR * 0.88, y0 + 0.002, fz - 0.006),
      V(s * bowR * 1.02, y0 - lidH * 0.45, fz + 0.0055),
      V(s * bowR * 1.10, y0 - lidH * 0.85, fz + 0.0062),
    ], false, "centripetal");
    const tc = [], tn = [];
    const TN = isLow ? 10 : 18;
    for (let i = 0; i <= TN; i++) {
      const u = i / TN;
      const pt = path.getPoint(u);
      const T = path.getTangent(u);
      const surf = V(0, 1, 0).lerp(V(0, 0, 1), smooth(0.45, 0.75, u)).normalize();
      tc.push(pt);
      tn.push(V().crossVectors(T, surf).normalize());
    }
    parts.push(buildSweep(tc, tn, { radial: isLow ? 8 : 10, capStart: true, capEnd: true, radiusAt: (u) => [rw * 0.40 * (1 - 0.15 * u), 0.0042] }));
  }
  // 立体中心结扣
  const knot = at(buildRoundedBox(rw * 1.05, rw * 0.78, rw * 0.92, rw * 0.32, isLow ? 3 : 5), 0, y0 + rw * 0.32, 0);
  parts.push(knot);
  return { box: mergeGeosAO([body, lid]), ribbon: mergeGeosAO(parts) };
}

function buildPompom(radius, isLow) {
  const ws = isLow ? 24 : 48, hs = isLow ? 18 : 36;
  const geo = new THREE.SphereGeometry(1, ws, hs);
  const pos = geo.attributes.position;
  const ao = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const l = Math.hypot(x, y, z) || 1;
    const ux = x / l, uy = y / l, uz = z / l;
    // 蓬松羊羔绒云朵团簇：billow 噪声 = 圆鼓绒团 + 绒团之间细窄的暖米灰微缝
    const b1 = Math.abs(2 * naiwaValueNoise(ux * 2.6 + 3.1, uy * 2.6 + 1.7, uz * 2.6 + 5.3) - 1);
    const b2 = Math.abs(2 * naiwaValueNoise(ux * 6.5 + 8.2, uy * 6.5 + 2.4, uz * 6.5 + 0.9) - 1);
    // 光滑圆润的毛毡大绒球：表面起伏收敛到 ±1% 以内（轮廓极光滑），绒感交给着色器针刺微颗粒
    const lump = 0.010 * (b1 - 0.45) + 0.004 * (b2 - 0.5) + 0.002 * Math.sin(ux * 9.0 + uy * 4.0) * Math.sin(uz * 8.0 - uy * 6.0);
    const r = radius * (1 + lump);
    pos.setXYZ(i, ux * r, uy * r, uz * r);
    ao[i] = clamp(Math.pow(1 - b1, 7) * 0.70 + Math.pow(1 - b2, 8) * 0.22, 0, 1);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.setAttribute("aAO", new THREE.BufferAttribute(ao, 1));
  return geo;
}

function buildBuckle(isLow) {
  const B = NAIWA_BUCKLE;
  const outer = roundedRectShape(B.w, B.h, B.r);
  outer.holes.push(roundedRectShape(B.holeW, B.holeH, B.holeR));
  const geo = new THREE.ExtrudeGeometry(outer, {
    depth: 0.010,
    bevelEnabled: true,
    bevelThickness: 0.011,
    bevelSize: 0.008,
    bevelSegments: isLow ? 2 : 4,
    curveSegments: isLow ? 6 : 12,
  });
  geo.translate(0, 0, -0.005);
  geo.computeVertexNormals();
  return geo;
}

// 帽檐从额前沿眉骨拱起，到两边自然落下，真实中心线也供碰撞检查使用。
export function evalNaiwaBrimCenter(th, out = V()) {
  const x = Math.cos(th), z = Math.sin(th);
  const rise = smooth(0.02, 0.85, z) * (0.034 - 0.041 * Math.min(x, 0) ** 2);
  return out.set(x * NAIWA_HAT.brimR, 0.006 * Math.cos(2 * th) + rise, z * NAIWA_HAT.brimRz);
}

function buildHatBrim(isLow) {
  // 帽檐圈：在椭圆环上顺脑后轻微起伏，前额段略薄。
  const N = isLow ? 64 : 112;
  const centers = [], normals = [];
  for (let i = 0; i < N; i++) {
    const th = (i / N) * Math.PI * 2;
    const nx = Math.cos(th) / NAIWA_HAT.brimR, nz = Math.sin(th) / NAIWA_HAT.brimRz;
    const nl = Math.hypot(nx, nz) || 1;
    centers.push(evalNaiwaBrimCenter(th));
    normals.push(V(nx / nl, 0, nz / nl));
  }
  const fleeceAO = [];
  const geo = buildSweep(centers, normals, {
    closed: true,
    radial: isLow ? 14 : 24,
    radiusAt: (u, phi) => {
      // 有机羊羔绒云朵微起伏：沿环向 / 截面方向周期连续的 billow 团簇（绒团之间细窄暖米灰凹隙）
      const th = u * Math.PI * 2;
      const bx = Math.cos(th) * 7.0 + Math.cos(phi) * 1.25, by = Math.sin(phi) * 1.25 + 2.3, bz = Math.sin(th) * 7.0 + Math.cos(phi) * 0.6;
      const b = Math.abs(2 * naiwaValueNoise(bx, by, bz) - 1);
      const b2 = Math.abs(2 * naiwaValueNoise(bx * 2.3 + 5.1, by * 2.3, bz * 2.3 + 1.7) - 1);
      fleeceAO.push(clamp(Math.pow(1 - b, 7) * 0.55 + Math.pow(1 - b2, 8) * 0.18, 0, 1));
      // 光滑饱满的厚毛毡软枕：几何起伏收敛到 ±2% 以内（轮廓线圆润光滑），绒感交给着色器针刺微颗粒
      const r = NAIWA_HAT.brimTube * (1 + 0.16 * fluffLump(u, phi, 3.1) + 0.010 * (b - 0.5) + 0.005 * (b2 - 0.5));
      // 前额只把外沿朝头顶压扁，保留贴头的内沿与后半圈绒量。
      const forehead = smooth(0.32, 0.94, Math.sin(th));
      const cushion = forehead * smooth(-0.30, 0.65, Math.cos(phi));
      return [r * (0.88 - 0.040 * Math.sin(th) - 0.27 * cushion), r * (1.04 - 0.060 * Math.sin(th) - 0.048 * forehead + 0.041 * forehead * smooth(0, 1, -Math.sin(phi)))];
    },
  });
  geo.setAttribute("aAO", new THREE.BufferAttribute(new Float32Array(fleeceAO), 1));
  return geo;
}

/** 帽冠 + 帽身毛毡网格（帽子局部坐标，含逐顶点晃动权重 aBend）。 */
function buildHatCrown(isLow) {
  const r = isLow ? 0.62 : 1;
  const R = (n) => Math.max(10, Math.round(n * r));
  const geo = buildSdfGeometry(evalNaiwaHatSDF, [-0.28, 0.58, -0.26, 0.48, -0.56, 0.28], [R(88), isLow ? 51 : 80, R(92)], { aoH: [0.018, 0.045], relaxFlips: true });
  const pos = geo.attributes.position;
  const bend = new Float32Array(pos.count);
  const ao = geo.attributes.aAO;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    bend[i] = evalNaiwaHatBend(x, y, z);
    // 布褶凹槽烘焙为暖酒红折痕 AO（拐弯内侧挤压褶最深）
    // 帽冠折向帽尾时，压在内侧的绒面逐渐变暗；大弧与细褶共用顶点遮蔽，不补灯。
    const edge = z - 0.68 * (y - 0.244) + 0.017;
    const tuck = smooth(0.09, 0.19, x) * (1 - smooth(0.24, 0.34, y)) * smooth(0.07, 0.14, y);
    const seam = tuck * (0.54 * Math.exp(-((edge / 0.055) ** 2)) + 0.40 * Math.exp(-((edge / 0.018) ** 2)));
    const contact = (1 - smooth(0.046, 0.115, y)) * smooth(0.14, 0.24, Math.hypot(x, z));
    ao.setX(i, Math.max(ao.getX(i), evalNaiwaHatFold(x, y, z).crease * 0.86, seam, contact * 0.48));
  }
  geo.setAttribute("aBend", new THREE.BufferAttribute(bend, 1));
  return geo;
}

function buildMiniGift(boxMat, ribbonMat, geos) {
  const grp = new THREE.Group();
  grp.add(new THREE.Mesh(geos.box, boxMat));
  grp.add(new THREE.Mesh(geos.ribbon, ribbonMat));
  return grp;
}

/** 红绒大礼袋网格：重力布褶槽烘焙为酒红褶影 AO，袋口内侧烘焙深酒红暗腔权重 aCav。 */
function buildSack(isLow) {
  const r = isLow ? 0.62 : 1;
  const R = (n) => Math.max(8, Math.round(n * r));
  const geo = buildSdfGeometry(evalNaiwaSackSDF, NAIWA_SACK.bounds, [R(64), R(76), R(62)], { aoH: [0.02, 0.045], relaxFlips: true });
  const pos = geo.attributes.position;
  const ao = geo.attributes.aAO;
  const cav = new Float32Array(pos.count);
  const top = NAIWA_SACK_DETAIL.rimY + NAIWA_SACK_DETAIL.rimTube;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    ao.setX(i, Math.max(ao.getX(i), evalNaiwaSackFold(x, y, z).crease * 0.72));
    // 暗腔：腔壁表面（腔 SDF ≈ 0）越深越暗，翻卷唇缘内侧柔和过渡
    const inCav = 1 - smooth(-0.004, 0.030, evalNaiwaSackCavitySDF(x, y, z));
    cav[i] = inCav * mix(0.55, 1.0, smooth(top, top - 0.16, y));
  }
  geo.setAttribute("aCav", new THREE.BufferAttribute(cav, 1));
  return geo;
}

// 把翻领、前襟、腰带和下摆的软接触影烘进已有的顶点 AO，随弯腰扭身一起动。
// 用裁片轮廓而非摄像机空间的描边；不依赖环境图、阴影贴图或后处理。
function bakeNaiwaSeamAO(geo, coat) {
  const { position, aAO } = geo.attributes;
  const c = NAIWA_COAT;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    // 胡须根部的接触阴影烘在同样跟随转头的皮肤上，不依赖额外灯光或渲染通道。
    if (!coat && z > 0.12 && Math.abs(x) < 0.30 && y > 1.58 && y < 1.98) {
      const root = 1 - smooth(0, 0.075, evalNaiwaBeardSDF(x, y, z));
      aAO.setX(i, Math.max(aAO.getX(i), 0.86 * root * (1 - smooth(1.90, 1.98, y))));
    }
    if (y > c.collarY + 0.1 || y < c.hemY) continue;
    const belt = 1 - smooth(0, 0.086, Math.abs(y - c.beltY) - c.beltH * 0.5);
    const hem = coat ? 1 - smooth(c.hemY + c.hemR, c.hemY + c.hemR + 0.086, y) : 0;
    const collar = smooth(c.collarY - 0.155, c.collarY - 0.065, y) * (1 - smooth(c.collarY, c.collarY + 0.1, y));
    let seam = 0;
    if (z > 0.06 && y >= c.beltY && y < c.collarY) {
      const d = Math.abs(polygonSDF(x, y, openPoly()));
      seam = (1 - smooth(0.028, 0.135, d)) * smooth(0.06, 0.23, z) * (1 - smooth(c.collarY - 0.06, c.collarY, y));
    }
    aAO.setX(i, Math.max(aAO.getX(i), 0.82 * belt, 0.60 * hem, 0.70 * collar, seam));
  }
  return geo;
}

/** 全部雕塑网格（纯 three.js，供单测做零 NaN / 零退化 / FLIP 审计）。 */
export function buildNaiwaSculptGeometries(isLow = false) {
  const r = isLow ? 0.62 : 1;
  const R = (n) => Math.max(8, Math.round(n * r));
  return {
    body: bakeNaiwaSeamAO(buildSdfGeometry(evalNaiwaBodySDF, [-0.66, 0.66, 0.40, 2.31, -0.60, 0.84], [R(66), R(96), R(72)], { aoH: [0.02, 0.05] }), false),
    coat: bakeNaiwaSeamAO(buildSdfGeometry(evalNaiwaCoatSDF, [-0.72, 0.72, 0.52, 1.76, -0.64, 0.88], [R(72), R(64), R(76)], { aoH: [0.02, 0.05] }), true),
    beard: buildSdfGeometry(evalNaiwaBeardSDF, [-0.25, 0.25, 1.54, 1.995, 0.04, 0.52], [R(50), isLow ? 28 : 42, R(40)], { aoH: [0.014, 0.032], relaxFlips: true }),
    hand: buildSdfGeometry(evalNaiwaHandSDF, [-0.13, 0.13, -0.10, 0.18, -0.08, 0.08], [R(44), R(46), R(28)], { aoH: [0.010, 0.024] }),
    foot: buildSdfGeometry(evalNaiwaFootSDF, [-0.19, 0.19, -0.15, 0.10, -0.16, 0.40], [R(36), R(24), R(52)], { aoH: [0.010, 0.024] }),
    sack: buildSack(isLow),
    sackBunch: (() => {
      const g = buildSdfGeometry(evalNaiwaSackBunchSDF, [-0.16, 0.22, -0.34, 0.13, -0.13, 0.36], [R(54), R(74), R(83)], { aoH: [0.008, 0.020], relaxFlips: true });
      const p = g.attributes.position, ao = g.attributes.aAO;
      const cav = new Float32Array(p.count);
      for (let i = 0; i < p.count; i++) {
        const e = sackBunchEval(p.getX(i), p.getY(i), p.getZ(i));
        ao.setX(i, Math.max(ao.getX(i), e.crease * 0.75));
        cav[i] = e.cav;
      }
      g.setAttribute("aCav", new THREE.BufferAttribute(cav, 1));
      return g;
    })(),
    trim: buildCoatTrim(isLow),
    collar: buildCollar(isLow),
    hem: buildFurRing(evalNaiwaCoatOuterSDF, NAIWA_COAT.hemY + 0.024, NAIWA_COAT.hemR, { isLow, offset: 0.36, flatten: 0.9, seed: 2.6 }),
    belt: buildBelt(isLow),
    buckle: buildBuckle(isLow),
    hatBrim: buildHatBrim(isLow),
    hatCrown: buildHatCrown(isLow),
    pompom: buildPompom(NAIWA_HAT.pomR, isLow),
    ...(() => {
      const c = buildNaiwaGiftGeometry(...NAIWA_GIFTS.cream.size, isLow);
      const m = buildNaiwaGiftGeometry(...NAIWA_GIFTS.moss.size, isLow);
      return { giftCreamBox: c.box, giftCreamRibbon: c.ribbon, giftMossBox: m.box, giftMossRibbon: m.ribbon };
    })(),
  };
}

/* ==================== 材质：明黄光滑公仔 / 哑光红绒 / 羊羔绒 / 光面皮带 / 金属扣 ==================== */
// 左上方暖柔箱光；填光偏杏色。不增加场景灯、阴影贴图与绘制批次。
const LIGHT_DIR = () => new THREE.Vector3(-0.49, 0.72, 0.56).normalize();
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
  vec3 bounce = mix(vec3(0.36, 0.24, 0.14), vec3(0.35, 0.30, 0.25), sky);
  vec3 c = base * (bounce + 0.84 * diff * (0.68 + 0.32 * diff));
  float ndv = clamp(dot(n, v), 0.0, 1.0);
  c = mix(c, rimCol, pow(1.0 - ndv, 2.6) * rimAmt * (0.35 + 0.65 * sky));
  return c;
}
float nwSpec(vec3 n, vec3 v, vec3 l, float p) { return pow(max(dot(n, normalize(l + v)), 0.0), p); }
// 屏幕空间导数凹凸（Mikkelsen 无切线扰动法线）：程序化毛毡纤维 / 羊羔绒云朵微起伏
vec3 nwBump(vec3 pos, vec3 n, float h) {
  vec3 dpx = dFdx(pos), dpy = dFdy(pos);
  float dhx = dFdx(h), dhy = dFdy(h);
  vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 g = sign(det) * (dhx * r1 + dhy * r2);
  vec3 r = abs(det) * n - g;
  float l2 = dot(r, r);
  // 退化导数（三角形边缘 / 掠射角）时回退原法线，杜绝 NaN 黑点
  return (l2 > 1e-24 && dot(r, n) > 0.0) ? r * inversesqrt(l2) : n;
}
// 频率淡出：像素覆盖的噪声周期过密时自动关闭高频细节（远景不闪烁、不出噪点）
float nwDetailFade(vec3 p, float freq) { return 1.0 - smoothstep(0.25, 0.85, length(fwidth(p)) * freq); }
// 暗色桌面暖柔轮廓光：左上后方的柔和掠射暖光，让剪影边缘在 #141416 纯暗底上通透立体、不发灰不融进黑底
float nwKick(vec3 n, vec3 v) { float f = pow(1.0 - max(dot(n, v), 0.0), 2.4); return f * smoothstep(-0.45, 0.85, 0.70 * n.y - 0.30 * n.x + 0.20); }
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
uniform vec4 uNeckQuat;
vec4 nwQuatMul(vec4 a, vec4 b) { return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz)); }
vec3 nwSpine(vec3 p, out vec4 q) {
  // 先颈部扭转（只作用于脖颈以上的圆头 / 胡子），再脊柱弯曲
  vec4 qn = nwSlerpId(uNeckQuat, smoothstep(${NAIWA_NECK.y0.toFixed(3)}, ${NAIWA_NECK.y1.toFixed(3)}, p.y));
  vec3 neckPivot = vec3(0.0, ${NAIWA_NECK.pivotY.toFixed(3)}, ${NAIWA_NECK.pivotZ.toFixed(3)});
  vec3 pn = neckPivot + nwRot(qn, p - neckPivot);
  float w = smoothstep(${NAIWA_SPINE.y0.toFixed(3)}, ${NAIWA_SPINE.y1.toFixed(3)}, p.y);
  vec4 qs = nwSlerpId(uSpineQuat, w);
  q = nwQuatMul(qs, qn);
  vec3 piv = vec3(0.0, ${NAIWA_SPINE.pivotY.toFixed(3)}, ${NAIWA_SPINE.pivotZ.toFixed(3)});
  return piv + nwRot(qs, pn - piv);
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

// 帽身柔性晃动：按逐顶点权重 aBend 绕帽身枢轴 slerp（贴头帽冠不动，帽尖绒球端随弹簧摆动）
const BEND_VERT = `
uniform vec4 uBendQuat;
uniform vec3 uBendPivot;
attribute float aBend;
`;

function makeVert({ spine = false, ao = false, bend = false, cav = false, extra = "" } = {}) {
  return `
    ${GLSL_VERT_COMMON}
    ${spine ? SPINE_VERT : ""}
    ${bend ? BEND_VERT : ""}
    ${ao ? "attribute float aAO;" : ""}
    ${cav ? "attribute float aCav; varying float vCav;" : ""}
    varying vec3 vViewPos;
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
      ${bend ? "vec4 qb = nwSlerpId(uBendQuat, aBend); p = uBendPivot + nwRot(qb, p - uBendPivot); n = nwRot(qb, n);" : ""}
      vAO = ${ao ? "aAO" : "0.0"};
      ${cav ? "vCav = aCav;" : ""}
      vN = normalize(normalMatrix * n);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      vViewPos = mv.xyz;
      vV = normalize(-mv.xyz);
      gl_Position = projectionMatrix * mv;
    }
  `;
}

const FRAG_HEAD = `
  uniform vec3 uLightDir;
  varying vec3 vViewPos;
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
  bend = null,
  ao = false,
  aoAmt = 0.55,
  aoTint = "vec3(0.55, 0.45, 0.40)",
  side = THREE.FrontSide,
  velvet = 0.0,
  velvetTint = "vec3(0.78, 0.66, 0.66)",
  fiber = 0.0,
  fleece = 0.0,
  fleeceTint = "vec3(0.86, 0.76, 0.62)",
  cav = null,
  satin = 0.0,
  brass = false,
} = {}) {
  const uniforms = { uLightDir: { value: LIGHT_DIR() } };
  if (spine) {
    uniforms.uSpineQuat = spine;
    uniforms.uNeckQuat = spine.neck || { value: new THREE.Vector4(0, 0, 0, 1) };
  }
  if (bend) Object.assign(uniforms, bend);
  return new THREE.ShaderMaterial({
    uniforms,
    side,
    vertexShader: makeVert({ spine: !!spine, bend: !!bend, ao, cav: !!cav }),
    fragmentShader: `
      ${FRAG_HEAD}
      ${cav ? "varying float vCav;" : ""}
      void main() {
        vec3 n = normalize(vN);
        if (!gl_FrontFacing) n = -n;
        vec3 v = normalize(vV);
        vec3 l = normalize(uLightDir);
        vec3 baseCol = ${hex3(base)};
        float fibN = 0.5, fleeceB = 1.0;
        ${fiber > 0 ? `
        // 羊毛毡高频纤维微颗粒：两层细密值噪声 + 沿随机方向拉长的纤维丝（扰动法线 + 微弱明暗）
        {
          // 中尺度绒面保证桌宠原寸有柔软起伏；细纤维只在放大时出现。
          vec3 q = vLocal * 32.0;
          float nap = (nwNoise(q + 8.3) - 0.5) * nwDetailFade(vLocal, 32.0);
          float thread = (nwNoise(q * vec3(2.0, 4.1, 2.0) + 3.3) - 0.5) * nwDetailFade(vLocal, 108.0);
          fibN = 0.5 + nap * 0.72 + thread * 0.28;
          n = nwBump(vViewPos, n, (nap * 0.0026 + thread * 0.0012) * ${fiber.toFixed(2)});
        }` : ""}
        ${fleece > 0 ? `
        // 羊羔绒云朵微起伏：低频 billow 绒团 + 高频绒毛颗粒（绒团凹隙暖米灰）
        {
          float fz1 = nwDetailFade(vLocal, 31.0), fz2 = nwDetailFade(vLocal, 72.0);
          vec3 wool = vec3(0.8 * vLocal.x - 0.6 * vLocal.y, 0.6 * vLocal.x + 0.8 * vLocal.y, vLocal.z);
          fleeceB = abs(2.0 * nwNoise(wool * 31.0 + 11.3) - 1.0);
          float fine = nwNoise(vLocal * 72.0);
          n = nwBump(vViewPos, n, ((fleeceB - 0.5) * ${(0.0035 * fleece).toFixed(5)} * fz1 + (fine - 0.5) * ${(0.002 * fleece).toFixed(5)} * fz2));
          fleeceB = mix(1.0, fleeceB, fz1);
        }` : ""}
        vec3 col = nwSoft(baseCol, n, v, l, ${wrap.toFixed(2)}, ${rimAmt.toFixed(2)}, ${rim ? hex3(rim) : "baseCol * 1.18 + 0.04"});
        ${grain > 0 ? `
        float g = nwNoise(vLocal * ${grainScale.toFixed(1)});
        col *= 1.0 + (g - 0.5) * ${grain.toFixed(3)} * nwDetailFade(vLocal, ${grainScale.toFixed(1)});` : ""}
        ${fiber > 0 ? `col *= 1.0 + (fibN - 0.5) * ${(0.17 * fiber).toFixed(3)};` : ""}
        ${fleece > 0 ? `col = mix(col, col * ${fleeceTint}, pow(1.0 - fleeceB, 6.0) * ${(0.35 * fleece).toFixed(3)});` : ""}
        ${velvet > 0 ? `
        // 毛毡 / 羊羔绒绒感：掠射角柔和绒光 + 背光侧暖暗部过渡（告别塑料亮面）
        float ndvV = clamp(dot(n, v), 0.0, 1.0);
        col = mix(col, col * ${velvetTint}, (1.0 - smoothstep(-0.35, 0.55, dot(n, l))) * ${(velvet * 0.55).toFixed(3)});
        // 绒尖只在朝光侧泛亮，背光的底缘留暖暗面，不出现一圈发白的塑料边。
        col += ${rim ? hex3(rim) : "baseCol"} * nwKick(n, v) * ${(velvet * 0.30).toFixed(3)};
        col *= 1.0 - ${(velvet * 0.06).toFixed(3)} * ndvV;` : ""}
        ${fiber > 0 ? `
        // 柔和绒毛菲涅尔边光（fuzzy velvet sheen）：掠射角纤维透光
        col += ${rim ? hex3(rim) : "baseCol"} * pow(1.0 - max(dot(n, v), 0.0), 1.7) * ${(0.075 * fiber).toFixed(3)} * (0.6 + 0.8 * fibN);` : ""}
        ${satin > 0 ? `
        // 丝缎光泽：宽柔高光 + 掠射角亮边（与哑光毛毡形成材质对比）
        col += vec3(1.0, 0.95, 0.90) * nwSpec(n, v, l, 10.0) * ${(0.16 * satin).toFixed(3)};
        col += baseCol * pow(1.0 - max(dot(n, v), 0.0), 2.0) * ${(0.30 * satin).toFixed(3)};` : ""}
        ${brass ? `
        // 倒角上反射柔箱与深色桌面，金扣正面保留暖金，不烫白。
        vec3 refl = reflect(-v, n);
        float sweep = dot(refl, normalize(vec3(0.46, 0.84, 0.28)));
        float gleam = 1.0 - smoothstep(0.025, 0.27, abs(sweep - 0.18));
        col = mix(col, baseCol * (0.40 + 0.95 * smoothstep(-0.52, 0.48, sweep)), 0.74);
        col += vec3(1.0, 0.73, 0.29) * (0.50 * gleam + 0.40 * smoothstep(0.56, 0.84, sweep));` : ""}
        col += vec3(1.0, 0.97, 0.92) * nwSpec(n, v, l, ${glossPow.toFixed(1)}) * ${gloss.toFixed(2)};
        col = mix(col, col * ${aoTint}, clamp(vAO, 0.0, 1.0) * ${aoAmt.toFixed(2)});
        ${cav ? `
        // 袋口深酒红暗腔：越深越暗，只保留一丝顶光（礼盒稳稳插在幽深袋口里）
        col = mix(col, ${hex3(cav)} * (0.55 + 0.45 * max(n.y, 0.0)), clamp(vCav, 0.0, 1.0) * 0.92);` : ""}
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

/** 奶蛙一体身躯：明黄光滑公仔皮肤 + 柔和羽化奶白椭圆肚皮 + 淡定细嘴线（无鼻子） + 脊柱柔性弯曲。 */
function bodyMaterial(spine) {
  const P = NAIWA_BELLY_PATCH;
  const eye = evalNaiwaEyePose(1);
  return new THREE.ShaderMaterial({
    uniforms: {
      uLightDir: { value: LIGHT_DIR() },
      uSpineQuat: spine,
      uNeckQuat: spine.neck,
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
        vec3 col = nwSoft(skin, n, v, l, 0.64, 0.14, ${hex3("#FFE27A")});
        // 温暖的透光黄，背光面也不偏橄榄色。
        col = mix(col, skin * vec3(1.05, 0.75, 0.42), (1.0 - smoothstep(-0.48, 0.54, dot(n, l))) * 0.42);
        // 侧面与下缘暖金过渡（温润柔光，不发脏）
        col = mix(col, col * vec3(0.95, 0.80, 0.55), (1.0 - smoothstep(0.05, 0.60, max(dot(n, v), 0.0))) * 0.30);
        col += vec3(1.0, 0.96, 0.80) * nwSpec(n, v, l, 40.0) * 0.07;
        col += ${hex3("#FFE7A0")} * nwKick(n, v) * 0.30;

        // 正面奶白椭圆肚皮（大尺寸、柔和羽化边缘）
        vec2 bp = vec2(p.x / ${P.rx.toFixed(3)}, (p.y - ${P.cy.toFixed(3)}) / ${P.ry.toFixed(3)});
        float bellyM = (1.0 - smoothstep(1.0 - ${P.feather.toFixed(3)} * 3.0, 1.0 + ${P.feather.toFixed(3)}, length(bp))) * smoothstep(0.02, 0.20, p.z);
        vec3 belly = nwSoft(${hex3(NAIWA_PALETTE.belly)}, n, v, l, 0.55, 0.05, ${hex3("#FBEEDC")});
        // 圆挺大肚皮：向边缘过渡到温暖的奶杏色暗部（球面体量感）
        belly = mix(belly, belly * vec3(0.93, 0.84, 0.74), (1.0 - smoothstep(0.10, 0.75, max(dot(n, v), 0.0))) * 0.55);
        belly += vec3(1.0, 0.97, 0.92) * nwSpec(n, v, l, 30.0) * 0.035;
        col = mix(col, belly, bellyM);

        // 帽檐下与胡子贴合处的柔软接触影（极淡，正面不起黑沟）
        col = mix(col, col * vec3(0.90, 0.78, 0.55), smoothstep(${(NAIWA_HAT.brimY - 0.10).toFixed(3)}, ${(NAIWA_HAT.brimY - 0.01).toFixed(3)}, p.y) * 0.35 * uHatAO);
        // 软毛毡帽檐贴合接触影：沿倾斜帽檐圈下缘（帽子局部 y）的一圈极柔和暖影，前额 / 两侧 / 后脑同步贴合
        {
          vec3 hp = ${HAT_INV_MAT3} * (p - ${`vec3(0.0, ${NAIWA_HAT.brimY.toFixed(4)}, ${NAIWA_HAT.brimZ.toFixed(4)})`});
          float under = smoothstep(-0.174, -0.068, hp.y) * (1.0 - smoothstep(-0.056, -0.030, hp.y));
          col = mix(col, col * vec3(0.84, 0.61, 0.32), under * 0.60 * uHatAO * smoothstep(1.78, 1.87, p.y));
        }
        col = mix(col, col * vec3(0.92, 0.82, 0.62), (1.0 - smoothstep(1.835, 1.865, p.y)) * smoothstep(1.60, 1.70, p.y) * smoothstep(0.10, 0.22, p.z) * 0.14);
        col = mix(col, col * vec3(0.65, 0.46, 0.26), clamp(vAO, 0.0, 1.0) * 0.76);
        // 瞳球贴面处的薄暖影；互动时奶杏腮红微微升温，平时保留淡定的黄脸。
        vec3 cheek = vec3(abs(p.x), p.yz);
        float eyeD = length(cheek - vec3(${eye.x.toFixed(4)}, ${eye.y.toFixed(4)}, ${eye.z.toFixed(4)}));
        col *= mix(vec3(0.92, 0.84, 0.71), vec3(1.0), smoothstep(0.064, 0.098, eyeD));
        vec2 blush = (cheek.xy - vec2(0.208, 1.978)) / vec2(0.096, 0.056);
        float warmth = exp(-dot(blush, blush) * 1.35) * smoothstep(0.14, 0.24, p.z);
        col = mix(col, ${hex3("#FF886C")}, warmth * (0.19 + 0.57 * uSmile) * (1.0 - uShock));

        // 两眼下方精致柔和的温润微笑嘴线（贴合面颊曲率的浅弧；开心时温柔微扬，庆祝时小小张口）
        float front = smoothstep(0.16, 0.22, p.z);
        float hw = ${NAIWA_MOUTH.halfW.toFixed(3)};
        float mx = p.x / hw;
        float my = ${NAIWA_MOUTH.y.toFixed(3)} + (0.0024 + 0.015 * uSmile) * mx * mx - 0.001 - 0.008 * uSmile;
        // 小尺寸下保留至少一条可读的细线，放大后仍为细弧。
        float th = max(mix(0.0039, 0.0026, smoothstep(0.40, 1.0, abs(mx))), clamp(0.38 * fwidth(p.y), 0.0, 0.009));
        float dl = min(th - abs(p.y - my), (1.0 - abs(mx)) * 0.04);
        col = mix(col, ${hex3("#4A2C16")}, nwAA(dl) * front * (1.0 - uOpen * 0.8));
        if (uOpen > 0.01) {
          float ow = 0.050 * mix(0.6, 1.0, uOpen);
          float ox = p.x / ow;
          float bot = my - 0.034 * uOpen * (1.0 - clamp(ox * ox, 0.0, 1.0));
          float dO = min(min(my + 0.002 - p.y, p.y - bot), (1.0 - abs(ox)) * 0.03);
          vec3 inner = mix(${hex3("#5A1E16")}, ${hex3("#E9766C")}, (1.0 - smoothstep(bot, bot + 0.016 * uOpen, p.y)) * exp(-ox * ox * 2.0));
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

/** 大圆球眼：柔和鼠尾草绿瞳环 + 深黑大圆瞳仁 + 哑光公仔弱柔反光（零黑眼圈）。 */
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
        vec2 pc = vec2(clamp(uLook.x, -${NAIWA_EYE.gazeMaxX.toFixed(3)}, ${NAIWA_EYE.gazeMaxX.toFixed(3)}), clamp(uLook.y, -0.20, ${NAIWA_EYE.gazeMaxUp.toFixed(3)}));
        // 瞳仁 = 眼球球面上朝 gd 方向的圆形球冠（小角度时与原平面圆盘一致；大角度侧目时随球面转动、零越界）
        vec3 gd = vec3(pc, sqrt(max(1.0 - dot(pc, pc), 0.0)));
        vec3 eu = normalize(vLocal);
        vec3 et = eu - gd * dot(eu, gd);
        vec3 ex = normalize(vec3(gd.z, 0.0, -gd.x));
        float kx = 1.0 - ${NAIWA_EYE.gazeAniso.toFixed(3)} * clamp((abs(pc.x) - 0.26) / 0.5, 0.0, 1.0);
        float rp = dot(eu, gd) > 0.0 ? length(vec2(dot(et, ex) * kx, dot(et, cross(gd, ex)))) : 2.0;
        float pupilR = mix(${NAIWA_EYE.pupil.toFixed(3)}, 0.40, clamp(uShock, 0.0, 1.0));
        // 暖橄榄色虹膜：上方接受柔光，边缘过渡到暗绿，近眼皮处有极浅的暖黄遮边。
        float glow = 1.0 - smoothstep(0.06, 1.16, length(ep - vec2(0.25, 0.32)));
        vec3 iris = mix(${hex3(NAIWA_PALETTE.iris)}, ${hex3(NAIWA_PALETTE.irisLight)}, glow);
        iris *= mix(1.0, 0.78, smoothstep(0.69, 1.0, r));
        iris = mix(iris, ${hex3(NAIWA_PALETTE.skin)}, 0.26 * smoothstep(0.48, 0.94, ep.y));
        float pupil = nwAA(pupilR - rp);
        vec3 ink = mix(${hex3("#080906")}, ${hex3("#191810")}, smoothstep(0.27, pupilR, rp) * 0.42);
        vec3 col = mix(iris, ink, pupil);
        // 反射随球面转动；低亮度的小柔光靠瞳仁上缘，不在中央形成白点。
        vec2 glint = vec2(dot(et, ex), dot(et, cross(gd, ex))) - vec2(-0.19, 0.28);
        float g1 = exp(-dot(glint, glint) / 0.020) * pupil;
        col = mix(col, ${hex3("#FFE9B7")}, g1 * 0.019);
        // 明黄眼皮：眨眼 / 睡眠 / 开心眯眼
        float lidLevel = mix(1.10, -1.10, clamp(uLid, 0.0, 1.0)) - 0.10 * ep.x * ep.x * uLid;
        float lidM = 1.0 - nwAA(lidLevel - ep.y);
        vec3 lid = ${hex3(NAIWA_PALETTE.skin)} * (0.62 + 0.38 * clamp((dot(n, l) + 0.5) / 1.5, 0.0, 1.0));
        col = mix(col, lid, lidM);
        float crease = exp(-pow(abs(ep.y - lidLevel) / 0.06, 2.0)) * (1.0 - smoothstep(0.55, 0.92, abs(ep.x))) * smoothstep(0.05, 0.25, uLid) * (1.0 - smoothstep(0.80, 0.95, uLid));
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
const CURL_VERT = `
uniform float uCurl;
vec3 nwCurl(vec3 p, inout vec3 n) {
  float ang = -uCurl * ${NAIWA_HAND_CURL.gain.toFixed(3)} * smoothstep(${NAIWA_HAND_CURL.y0.toFixed(3)}, ${NAIWA_HAND_CURL.y1.toFixed(3)}, p.y);
  float c = cos(ang), s = sin(ang);
  float yy = p.y - ${NAIWA_HAND_CURL.pivotY.toFixed(3)}, zz = p.z - (${NAIWA_HAND_CURL.pivotZ.toFixed(3)});
  n = vec3(n.x, c * n.y - s * n.z, s * n.y + c * n.z);
  return vec3(p.x, c * yy - s * zz + ${NAIWA_HAND_CURL.pivotY.toFixed(3)}, s * yy + c * zz + (${NAIWA_HAND_CURL.pivotZ.toFixed(3)}));
}
`;

function gradientLimbMaterial({ ao = false, ankleHeight = false, curl = false } = {}) {
  // ankleHeight：脚掌按「腿管同一坐标系」下距踝心的高度逐顶点求渐变（随抬脚 / 踢腿旋转实时校正，与腿管严格同色）
  // curl：小肉爪四指按 uCurl 渐进弯曲（贴肚皮平伏微曲 / 攥袋口扣握）
  let vert = ankleHeight
    ? makeVert({ ao, extra: "uniform vec3 uUp; uniform float uAnkleTop; uniform float uAnkleBot; varying float vGrad;" })
      .replace("vLocal = position;", "vLocal = position; vGrad = 1.0 - smoothstep(uAnkleBot, uAnkleTop, dot(uUp, position));")
    : makeVert({ ao, extra: `attribute float aGrad; varying float vGrad; ${curl ? CURL_VERT : ""}` }).replace("vLocal = position;", "vLocal = position; vGrad = aGrad;");
  if (curl) vert = vert.replace("vec3 n = normal;", "vec3 n = normal; p = nwCurl(p, n);");
  return new THREE.ShaderMaterial({
    uniforms: {
      uCurl: { value: 0.22 },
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
        vec3 brown = mix(${hex3(NAIWA_PALETTE.paw)}, ${hex3(NAIWA_PALETTE.pawDeep)}, smoothstep(0.70, 1.0, g) * 0.7);
        vec3 base = mix(${hex3(NAIWA_PALETTE.skin)}, brown, g);
        vec3 col = nwSoft(base, n, v, l, 0.50, mix(0.14, 0.10, g), base * 1.2 + 0.03);
        // 橄榄棕肉爪：暖色柔光提亮（图 2 同款温润橄榄棕，不发灰不发黑）
        col *= mix(vec3(1.0), vec3(1.34, 1.16, 0.92), g);
        col += mix(${hex3("#FFE7A0")}, ${hex3("#C9A878")}, g) * nwKick(n, v) * mix(0.26, 0.20, g);
        col += vec3(1.0, 0.96, 0.85) * nwSpec(n, v, l, 40.0) * mix(0.06, 0.05, g);
        col = mix(col, col * vec3(0.42, 0.30, 0.22), clamp(vAO, 0.0, 1.0) * 0.82);
        ${curl ? `
        // 指根之间的三道软沟在握拳时也保持可读，沿未弯曲的掌面排布。
        float gap = abs(fract(vLocal.x / 0.036 + vLocal.y * 0.4 + 0.5) - 0.5) * 0.036;
        float seam = (1.0 - smoothstep(0.001, 0.007, gap)) * (1.0 - smoothstep(0.042, 0.054, abs(vLocal.x)));
        col *= 1.0 - 0.56 * seam * smoothstep(0.064, 0.097, vLocal.y) * nwDetailFade(vLocal, 22.0);` : ""}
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
      const r0 = radiusAt(t);
      const perPhi = radiusAt.length > 1;
      for (let j = 0; j <= radial; j++) {
        const phi = (j / radial) * Math.PI * 2;
        const cx = Math.cos(phi), sx = Math.sin(phi);
        const nx = N.x * cx + B.x * sx, ny = N.y * cx + B.y * sx, nz = N.z * cx + B.z * sx;
        const k = (i * ring + j) * 3;
        const r = perPhi ? radiusAt(t, j === radial ? 0 : phi) : r0;
        pos[k] = C.x + nx * r;
        pos[k + 1] = C.y + ny * r;
        pos[k + 2] = C.z + nz * r;
        hookN.set(nx, ny, nz);
        if (perPhi) {
          // 只有礼袋用有褶截面；法线也顺着每条布楞转折，不能仍使用光滑圆管的径向法线。
          const slope = (radiusAt(t, phi + 0.05) - radiusAt(t, phi - 0.05)) / (0.10 * r);
          hookN.addScaledVector(N, slope * sx).addScaledVector(B, -slope * cx).normalize();
        }
        if (normalHook) normalHook(pos[k], pos[k + 1], pos[k + 2], hookN);
        nor[k] = hookN.x;
        nor[k + 1] = hookN.y;
        nor[k + 2] = hookN.z;
        // gradAt(t, y)：第二参数为该顶点真实高度（腿管倾斜时按顶点高度取渐变，与脚掌逐顶点严格对齐）
        grad[i * ring + j] = gradAt ? gradAt(t, pos[k + 1], phi) : 0;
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
    grad[tip] = gradAt ? gradAt(1, pos[k + 1], 0) : 0;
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

// A single 3.6s idle slot: settle on the actual pom, notice, anticipate,
// flick away. Reuse the same result object for the whole performance.
export function sampleNaiwaHatSnow(u, out = {}) {
  u = clamp(u, 0, 1);
  const fall = clamp(u / 0.32, 0, 1);
  const lift = smooth(0.34, 0.45, u) * (1 - smooth(0.70, 0.86, u));
  const load = smooth(0.48, 0.55, u) * (1 - smooth(0.55, 0.61, u));
  const toss = smooth(0.55, 0.615, u) * (1 - smooth(0.615, 0.735, u));
  const glide = clamp((u - 0.61) / 0.36, 0, 1);
  out.look = lift;
  out.pitch = -0.074 * lift + 0.044 * load - 0.025 * toss;
  out.roll = -0.035 * load + 0.065 * toss;
  out.bend = -0.063 * load + 0.121 * toss;
  out.dx = (1 - fall) * (0.34 + 0.18 * Math.sin(fall * 7.8))
    + 0.59 * glide + 0.10 * Math.sin(glide * Math.PI);
  out.dy = (1 - fall) * 0.99 + glide * (1.12 - 1.58 * glide);
  out.spin = 0.15 + 0.95 * (1 - fall) - glide * 2.25;
  out.opacity = smooth(0, 0.045, u) * (1 - smooth(0.84, 0.97, u));
  out.free = u >= 0.61;
  return out;
}

// One small, lazy, camera-facing crystal. Ice edging stays readable on both
// wallpaper tones; no new display layer, hit target, texture work or rAF at rest.
function createHatCrystal() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const g = canvas.getContext("2d");
  g.translate(64, 64);
  g.lineCap = g.lineJoin = "round";
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    g.moveTo(0, 0); g.lineTo(0, -54);
    g.moveTo(-14, -39); g.lineTo(0, -27); g.lineTo(14, -39);
    g.moveTo(0, -15); g.lineTo(13, -7.5);
    g.rotate(Math.PI / 3);
  }
  for (const [width, color] of [[16, "#387397"], [12, "#96e7ff"], [8, "#ffffff"]]) {
    g.lineWidth = width;
    g.strokeStyle = color;
    g.stroke();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false }));
  sprite.renderOrder = 8;
  sprite.scale.setScalar(0.19);
  return sprite;
}

/* ==================== 3D 圣诞奶蛙键盘宠主入口 ==================== */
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

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(NAIWA_CAMERA.fov, 1, 0.1, 60);
  const CAM_POS = V(...NAIWA_CAMERA.pos);
  const CAM_LOOK = V(...NAIWA_CAMERA.look);
  camera.position.copy(CAM_POS);
  camera.lookAt(CAM_LOOK);

  /* ---------- 暖圣诞机械键盘 ---------- */
  const board = new THREE.Group();
  // 站立桌：整块键盘缩放后抬到皮带下沿高度（落在金扣之下、脚踝之上，小腿下段与三趾脚掌在键盘下方完整露出）
  board.position.set(0, KB_Y, BOARD_Z);
  board.scale.setScalar(KB_SCALE);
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

  const MOUSE_AT = V(NAIWA_MOUSE.x, NAIWA_MOUSE.y, NAIWA_MOUSE.z);
  const mouseRig = createDesignerMouse3D({
    at: MOUSE_AT,
    scale: NAIWA_MOUSE.scale,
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

  /* ---------- 奶蛙本体 + 圣诞装扮 ---------- */
  const petRoot = new THREE.Group();
  petRoot.position.set(0, 0, PET_Z);
  petRoot.scale.setScalar(PET_SCALE);
  scene.add(petRoot);
  const bodyGroup = new THREE.Group();
  petRoot.add(bodyGroup);

  const spineQuat = { value: new THREE.Vector4(0, 0, 0, 1) };
  // 颈部扭转（侧身待机时圆头比身体多转向左前方）：身躯 / 胡子着色器逐顶点按高度权重扭转，头部挂点刚性跟随
  spineQuat.neck = { value: new THREE.Vector4(0, 0, 0, 1) };
  // 只随脊柱弯曲、不参与颈部扭转（搭在肩头的袋口束口褶）
  const spineNoNeck = { value: spineQuat.value };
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
  // 深沉厚实的暖圣诞暗绯红毛毡（柔和绒布微粗糙绒感 + 暖暗部过渡）
  const FELT_RIM = "#DF6143";
  const felt = (extra = {}) => plushMaterial({ base: NAIWA_PALETTE.coat, rim: FELT_RIM, rimAmt: 0.14, grain: 0.18, grainScale: 125, wrap: 0.40, velvet: 0.94, velvetTint: "vec3(0.70, 0.37, 0.62)", ...extra });
  // 红绒毛毡：程序化羊毛毡纤维微颗粒 + 绒毛菲涅尔边光（大衣细腻协同，帽子 / 礼袋满强度）
  const WINE_AO = "vec3(0.50, 0.25, 0.29)";
  const coatMat = felt({ spine: spineNoNeck, ao: true, aoAmt: 0.86, aoTint: WINE_AO, side: THREE.DoubleSide, fiber: 0.75 });
  add(bodyGroup, geos.coat, coatMat, hitBody, 1);
  // 温暖奶油白羊羔绒（细腻柔软绒毛微明暗）
  const lamb = (extra = {}) => plushMaterial({ base: NAIWA_PALETTE.fur, rim: "#FFFDF7", rimAmt: 0.15, grain: 0.17, grainScale: 150, wrap: 0.68, fleece: 0.76, velvet: 0.68, velvetTint: "vec3(0.98, 0.81, 0.67)", aoTint: "vec3(0.74, 0.62, 0.50)", ...extra });
  const furSpineMat = lamb({ spine: spineNoNeck });
  add(bodyGroup, geos.trim, furSpineMat, hitBody, 2);
  add(bodyGroup, geos.collar, furSpineMat, hitBody, 2);
  add(bodyGroup, geos.hem, furSpineMat, hitBody, 2);
  // 宽厚黑亮光面皮带
  const beltMat = plushMaterial({ base: NAIWA_PALETTE.belt, rim: "#5E524C", rimAmt: 0.26, grain: 0.0, gloss: 0.18, glossPow: 48, spine: spineNoNeck });
  add(bodyGroup, geos.belt, beltMat, hitBody, 3);
  const goldMat = plushMaterial({ base: NAIWA_PALETTE.buckle, rim: "#FFE7A8", rimAmt: 0.40, grain: 0.0, brass: true, gloss: 0.48, glossPow: 28, wrap: 0.35, spine: spineNoNeck });
  {
    // 粗壮圆角立体金方扣 + 金扣针（镂空框内 100% 只露黑皮带）
    const bz = frontZ(evalNaiwaCoatOuterSDF, 0, NAIWA_COAT.beltY);
    const bn = sdfGrad(evalNaiwaCoatOuterSDF, 0, NAIWA_COAT.beltY, bz, V());
    const bq = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), bn);
    const bp = V(0, NAIWA_COAT.beltY, bz).addScaledVector(bn, NAIWA_BUCKLE.lift);
    const bGeo = geos.buckle.clone().applyQuaternion(bq).translate(bp.x, bp.y, bp.z);
    const pinGeo = new THREE.CylinderGeometry(0.0095, 0.0095, NAIWA_BUCKLE.holeW * 0.62, 14);
    pinGeo.rotateZ(Math.PI / 2);
    pinGeo.translate(-NAIWA_BUCKLE.holeW * 0.19, 0, 0.004);
    pinGeo.applyQuaternion(bq).translate(bp.x, bp.y, bp.z);
    add(bodyGroup, bGeo, goldMat, hitBody, 4);
    add(bodyGroup, pinGeo, goldMat, hitBody, 4);
  }

  // 头部挂点：与脊柱满权重旋转严格一致（y >= y1 区域）
  const PIVOT = V(0, NAIWA_SPINE.pivotY, NAIWA_SPINE.pivotZ);
  const spineTop = new THREE.Group();
  spineTop.position.copy(PIVOT);
  bodyGroup.add(spineTop);
  const headInner0 = new THREE.Group();
  headInner0.position.copy(PIVOT).negate();
  spineTop.add(headInner0);
  // 眼、帽与面部着色器使用相同的颈根枢轴。
  const neckJoint = new THREE.Group();
  neckJoint.position.set(0, NAIWA_NECK.pivotY, NAIWA_NECK.pivotZ);
  headInner0.add(neckJoint);
  const headInner = new THREE.Group();
  headInner.position.copy(neckJoint.position).negate();
  neckJoint.add(headInner);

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
  // 胡子随身躯逐顶点做脊柱弯曲 + 颈部扭转（与下颌 / 脖颈严格同一变形，扭头时零脱离零穿插）
  const beardMat = lamb({ base: NAIWA_PALETTE.beard, grain: 0.22, grainScale: 170, ao: true, aoAmt: 0.62, aoTint: "vec3(0.70, 0.60, 0.50)", spine: spineQuat });
  add(bodyGroup, geos.beard, beardMat, hitHead, 2);

  const furMat = lamb({ ao: true, aoAmt: 0.35 });
  const hat = new THREE.Group();
  hat.name = "naiwa-santa-hat";
  headInner.add(hat);
  // 以帽檐圈中心为枢轴略向右后斜扣（顺着矮圆额头向后下方紧裹），帽檐与绿眼之间只露一小段矮圆额头
  hat.position.set(0, NAIWA_HAT.brimY, NAIWA_HAT.brimZ);
  hat.rotation.set(NAIWA_HAT.tiltX, 0, NAIWA_HAT.tiltZ);
  // 帽檐 / 大绒球：羊羔绒云朵微起伏 + 绒团凹隙暖米灰 AO + 绒毛颗粒
  const fleeceMat = lamb({ ao: true, aoAmt: 0.38, fleece: 1.14, grain: 0.20, grainScale: 84, wrap: 0.56, rimAmt: 0.09 });
  const drapedFelt = (options = {}) => felt({
    fiber: 1.32, velvet: 0.76, grain: 0.27, grainScale: 77, wrap: 0.52, rimAmt: 0.10,
    ao: true, aoTint: "vec3(0.29, 0.12, 0.16)", aoAmt: 0.94, ...options,
  });
  add(hat, geos.hatBrim, fleeceMat, hitHead, 2);
  // 帽冠 + 软糯垂落帽身：贴头帽冠不动，帽尖端随绒球弹簧柔和摆动（顶点着色器按 aBend 权重弯曲）
  const hatBend = { uBendQuat: { value: new THREE.Vector4(0, 0, 0, 1) }, uBendPivot: { value: evalNaiwaHatCurve(NAIWA_HAT.bendU) } };
  const hatMat = drapedFelt({ bend: hatBend });
  add(hat, geos.hatCrown, hatMat, hitHead, 2);
  const hatTail = new THREE.Group();
  hatTail.position.copy(hatBend.uBendPivot.value);
  hat.add(hatTail);
  const pompom = add(hatTail, geos.pompom, fleeceMat, hitHead, 3);
  pompom.position.copy(evalNaiwaPompomCenter()).sub(hatTail.position);

  const headFrame = new THREE.Group();
  headFrame.position.set(0, 1.98, evalNaiwaHeadShift(1.98));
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
  const sackMat = drapedFelt({ cav: "#3A0A12" });
  add(sackGroup, geos.sack, sackMat, hitBody, 1);
  // 温润哑光盒身（盒盖分缝投影烘焙于 aAO）/ 丝缎缎带（宽柔高光 + 掠射亮边，蝴蝶结圈内侧凹洞暗影）
  const giftBox = (hex) => plushMaterial({ base: hex, rimAmt: 0.16, grain: 0.05, grainScale: 160, gloss: 0.10, glossPow: 24, ao: true, aoAmt: 0.55, aoTint: "vec3(0.50, 0.42, 0.36)" });
  const satin = (hex, gloss) => plushMaterial({ base: hex, rimAmt: 0.14, grain: 0.0, gloss, glossPow: 46, ao: true, aoAmt: 0.62, aoTint: "vec3(0.42, 0.30, 0.28)", satin: 1.0, side: THREE.DoubleSide });
  // 后上方大号奶白礼盒 + 绯红丝缎十字缎带大蝴蝶结 / 前侧小号苔绿礼盒 + 暖金丝缎蝴蝶结
  const gift1 = buildMiniGift(giftBox(NAIWA_PALETTE.giftCream), satin("#C8282E", 0.50), { box: geos.giftCreamBox, ribbon: geos.giftCreamRibbon });
  gift1.position.set(...NAIWA_GIFTS.cream.pos);
  gift1.rotation.set(...NAIWA_GIFTS.cream.rot);
  const gift2 = buildMiniGift(giftBox(NAIWA_PALETTE.giftMoss), satin(NAIWA_PALETTE.buckle, 0.70), { box: geos.giftMossBox, ribbon: geos.giftMossRibbon });
  gift2.position.set(...NAIWA_GIFTS.moss.pos);
  gift2.rotation.set(...NAIWA_GIFTS.moss.rot);
  sackGroup.add(gift1, gift2);
  // 袋口束口褶：搭过左肩，待机侧身时被左手攥在肩前，左手离开时平滑垂搭回肩后（逐帧求解柔软布管 + 刚性束结布褶尾）
  const neckTube = createDynamicTube(isLow ? 16 : 24, isLow ? 20 : 30);
  // 布管复用动态管线的渐变缓冲来存储每个褶谷的遮光量，使用同一条褶纹求几何与颜色。
  neckTube.geo.setAttribute("aAO", neckTube.geo.attributes.aGrad);
  add(bodyGroup, neckTube.geo, drapedFelt(), hitBody, 2);
  const bunch = add(bodyGroup, geos.sackBunch, drapedFelt({ aoAmt: 0.75, cav: "#3A0A12" }), hitBody, 2);
  bunch.matrixAutoUpdate = false;

  // 双臂：深绯红毛毡柔软袖管 + 奶白厚袖口 + 深橄榄棕四指圆胖小肉爪
  const sleeveMat = felt({ grainScale: 125, fiber: 0.55 });
  const handMats = { L: gradientLimbMaterial({ ao: true, curl: true }), R: gradientLimbMaterial({ ao: true, curl: true }) };
  const handGeoL = addGradAttr(geos.hand, (x, y) => mix(0.55, 1.0, smooth(-0.04, 0.10, y)));
  const handGeoR = mirrorGeometryX(handGeoL);
  const cuffGeo = (() => {
    const N = isLow ? 36 : 60;
    const centers = [], normals = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      centers.push(V(Math.cos(a) * 0.101, 0, Math.sin(a) * 0.101));
      normals.push(V(Math.cos(a), 0, Math.sin(a)));
    }
    return buildSweep(centers, normals, {
      closed: true,
      radial: isLow ? 10 : 14,
      radiusAt: (u, phi) => {
        const r = 0.055 * (1 + 1.1 * fluffLump(u * 0.5, phi, 5.3));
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
    const hand = add(bodyGroup, side < 0 ? handGeoL : handGeoR, handMats[sideKey], hitBody, 2);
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
      curl: 0.22,
    };
  }

  // 双腿：粗壮渐细的明黄长腿在脚踝处渐变深橄榄棕 + 外八宽平三趾厚脚掌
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
    // 脚掌整体放大 footScale：渐变高度按脚掌局部单位换算，与腿管在同一世界高度严格同色
    footMat.uniforms.uAnkleTop.value = NAIWA_ANKLE_GRAD.top / NAIWA_LEG.footScale;
    footMat.uniforms.uAnkleBot.value = NAIWA_ANKLE_GRAD.bottom / NAIWA_LEG.footScale;
    const foot = add(petRoot, side < 0 ? footGeoL : footGeoR, footMat, hitBody, 1);
    legs[sideKey] = { side, tube, mesh, foot, footMat, lift: 0 };
  }

  /* ---------- 共享控制器 ---------- */
  const hitColor = new THREE.Color(KB_PAL.hit);
  // 键鼠按需显隐（显隐值 0 = 完全隐藏，1 = 完整显现）
  const deskKb = { val: 0, vel: 0 };
  const deskMouse = { val: 0, vel: 0 };
  let deskOn = { kb: false, mouse: false };
  const revealSaved = [];
  function applyDeskReveal(obj, st, drop, tilt) {
    if (st.val <= 0.004) {
      obj.visible = false;
      return;
    }
    obj.visible = true;
    if (Math.abs(1 - st.val) <= 0.003 && st.vel === 0) return;
    revealSaved.push([obj, obj.position.y, obj.rotation.x, obj.scale.x, obj.scale.y, obj.scale.z]);
    const u = Math.max(0.001, Math.min(1.08, st.val));
    const hidden = Math.max(0, 1 - u);
    const over = Math.max(0, u - 1);
    const sXZ = (0.02 + 0.98 * Math.pow(Math.min(1, u), 0.65)) * (1 + over * 0.65);
    const sY = 0.02 + 0.98 * u;
    obj.scale.set(obj.scale.x * sXZ, obj.scale.y * sY, obj.scale.z * sXZ);
    obj.position.y -= hidden * drop;
    obj.rotation.x += hidden * tilt;
  }
  function restoreDeskReveal() {
    for (const [obj, y, rx, sx, sy, sz] of revealSaved) {
      obj.position.y = y;
      obj.rotation.x = rx;
      obj.scale.set(sx, sy, sz);
    }
    revealSaved.length = 0;
  }
  const edgePeek = createEdgePeekController({ camera, modelRoot: petRoot, faceRoot: headInner, canvas, ...NAIWA_EDGE_PEEK });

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
      rx: 0.268,
      topY: NAIWA_BODY.topY - 1.98,
      eyeY: NAIWA_EYE.y - 1.98,
      frontZ: 0.28,
      scale: 0.66,
      byType: {
        crown: { topY: NAIWA_BODY.topY - 1.98 - 0.02, offsetX: 0, offsetZ: 0.0, rotZ: -0.05, rotX: 0.05, scale: 0.78 },
        halo: { topY: NAIWA_BODY.topY - 1.98, haloOffsetY: 0.20, scale: 0.66 },
        headphones: { topY: NAIWA_BODY.topY - 1.98, bandRx: 0.235, bandY: 0.04, cupRx: 0.270, cupY: 0.0, z: 0.0, scale: 0.60 },
        visor: { rx: 0.285, frontZ: 0.32, eyeY: NAIWA_EYE.y - 1.98, scale: 0.60 },
      },
    },
    onAccessoryChange: (hw) => {
      hat.visible = !hw.hideNative;
      bodyMat.uniforms.uHatAO.value = hw.hideNative ? 0 : 1;
    },
  });
  // 圣诞奶蛙专属暖雪花 / 暖金 Zzz / 思考泡（摸头呼噜时飘出暖心雪花星光）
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
  const mouseIntent = createNaiwaMouseIntent();
  // 光标静止检测（静止超过 NAIWA_CURSOR_LOOK.staleMs 视为「光标静置」，回到侧身瞟人站姿）
  let ptrSeenX = NaN, ptrSeenY = NaN, ptrMovedAt = -1e12;
  let lastKeyAt = -1e9;
  let lastTick = performance.now();
  let lastSide = "L";
  let lastAnonymousKeyAt = -1e9;
  let pendingAnonymousTap = null;
  let anonymousTaps = 0;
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
    jumpAt: -1e9, cheerUntil: -1e9, waveAt: -1e9, pawWinkAt: -1e9, aiNextWaveAt: 0, lastAiCelebrateAt: 0,
    act: null, actStart: 0, actDur: 0, actNextAt: performance.now() + 16000, actAmt: 0,
    lastInteractAt: performance.now(),
    hatRz: 0, hatRzV: 0, hatRx: 0, hatRxV: 0,
    mouseClick: 0, dirX: 0, dirY: 0, followAmt: 0, neckPitch: 0, neckYaw: 0, converge: 0,
    // 待机侧身权重（1 = 图 2 同款 3/4 朝左侧身扶肚攥袋站姿，0 = 正面朝向键鼠）
    sideAmt: 1,
    animating: true,
  };
  const STANCE = computeNaiwaStancePose();
  const BELLY_PAT = computeNaiwaBellyPatPoses();
  const ACTS = ["belly_pat", "pom_shake", "doze"];
  let nextHatSnowAt = 0;
  let crystal = null;
  let detached = false;
  const snowPose = {};
  const crystalAnchor = V();
  function clearCrystal() {
    if (crystal?.parent) scene.remove(crystal);
    detached = false;
  }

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
    const kw = naiwaKeyWorld(key.x, key.z);
    arm.worldX = kw.x;
    arm.worldZ = kw.z;
    arm.tapAt = now;
    lastKeyAt = now;
    lastSide = arm.key;
    S.hatRzV += arm.side * 0.5;
  }

  function press(label) {
    if (!label) return null;
    const now = performance.now();
    notifyInteraction(now);
    if (label === ANONYMOUS_KEY_ACTIVITY) {
      lastAnonymousKeyAt = lastKeyAt = now;
      // Give a tucked keyboard time to slide in before the first paw lands.
      pendingAnonymousTap ??= now + Math.max(0, 150 * (1 - deskKb.val));
      return { strike: true };
    }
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

  /** 仅「连续摸鼠标」激活后才返回 true（状态机每帧由 frame() 推进，这里只读，不会重复推进）。 */
  function isMousing(state = {}) {
    if (state.grabbed || state.petting || state.showKeyboard === false) return false;
    if ((state.sleep || 0) >= 0.35) return false;
    return mouseIntent.active;
  }

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const headWorld = V();
  const headAnchor = V();
  const HEAD_ANCHOR_Y = 1.98 * PET_SCALE;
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
      S.pawWinkAt = now;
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
  const qNeck = new THREE.Quaternion();
  const eNeck = new THREE.Euler(0, 0, 0, "YXZ");
  const focus = {};
  const eyeView = V(), headView = V(), headInverse = new THREE.Matrix4();
  const eyeInverse = eyes.map((m) => m.quaternion.clone().invert());
  const eSpine = new THREE.Euler(0, 0, 0, "YXZ");
  const goal = V(), goalB = V(), shoulder = V(), wristDir = V(), back = V(), tmp = V(), tmp2 = V(), legGradP = V();
  const stanceQ = new THREE.Quaternion(), stanceDir = V(), stanceElbow = V();
  const neckP = V(), neckPts = Array.from({ length: 25 }, () => V()), bunchM = new THREE.Matrix4(), bunchP = V();
  const neckQ = new THREE.Quaternion(), bunchQ = new THREE.Quaternion(), ONE3 = V(1, 1, 1);
  const DEFAULT_HIT = { ellipses: [[280, 214, 132, 196]], rects: [[30, 372, 540, 500]] };

  function ease(dt, k) {
    return 1 - Math.exp(-dt * k);
  }

  function frame(state = {}) {
    if (disposed) return;
    let drewKeyTap = false;
    const t = state.now ?? performance.now();
    for (const [label, at] of heldAt) if (t - at > 3500) release(label);
    const dt = Math.min(0.11, Math.max(0.001, (t - lastTick) / 1000));
    lastTick = t;
    const viewW = canvas.clientWidth || 0, viewH = canvas.clientHeight || 0;
    if (viewW > 2 && viewH > 2) syncWebGLViewSize(renderer, canvas, camera, maxDpr, viewW, viewH);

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
    stepNaiwaMouseIntent(mouseIntent, { now: t, lastMouse: show ? state.lastMouse : -1e12, mouseDown: show && !!state.mouseDown });
    const typing = show && (held.size > 0 || t - lastKeyAt < NAIWA_DESK.keyHoldMs);
    const anonymousTyping = t - lastAnonymousKeyAt < NAIWA_DESK.keyHoldMs;
    const mousing = show && !anonymousTyping && isMousing(state);
    mouseNow = mousing;
    if (!show || shielding || grabbed || petting || asleep || peeking) {
      pendingAnonymousTap = null;
      if (shielding && lastKeyAt === lastAnonymousKeyAt) lastKeyAt = -1e9;
      lastAnonymousKeyAt = -1e9;
    } else if (pendingAnonymousTap !== null && t >= pendingAnonymousTap) {
      pendingAnonymousTap = null;
      const pick = selectNaiwaAnonymousTap(keyList, lastSide);
      if (pick) {
        strike(arms[pick.side], pick.key);
        anonymousTaps++;
      }
    }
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
    // 键鼠按需显隐：只在打字时出键盘、只在动鼠标时出鼠标（待机 / 托腮 / 摸头 / 贴边全部隐藏）
    deskOn = naiwaDeskDemand({ show, typing, mousing, petting, peeking: peeking || ep.amt > 0.02, grabbed, asleep });
    const dd = state.deskDebug;
    if (dd && (Number.isFinite(dd.kb) || Number.isFinite(dd.mouse))) {
      if (Number.isFinite(dd.kb)) { deskKb.val = clamp(dd.kb, 0, 1); deskKb.vel = 0; deskOn.kb = deskKb.val > 0.5; }
      if (Number.isFinite(dd.mouse)) { deskMouse.val = clamp(dd.mouse, 0, 1); deskMouse.vel = 0; deskOn.mouse = deskMouse.val > 0.5; }
    } else {
      stepNaiwaDeskReveal(deskKb, deskOn.kb, dt);
      stepNaiwaDeskReveal(deskMouse, deskOn.mouse, dt);
    }
    const kbVis = clamp(deskKb.val, 0, 1);
    if (typing || mousing || petting || grabbed || shielding || peeking || cheering || aiWaiting) notifyInteraction(t);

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
    // relX：光标相对奶蛙头部竖轴的水平 NDC 偏移。锚点取根节点竖轴上的头高点（绕竖轴转身不改变其投影），零反馈、零跳变。
    let follow = false;
    let pdx = 0, pdy = 0, relX = null;
    let ptrRawX = NaN, ptrRawY = NaN, ptrEps = 0.5;
    if (sleepE < 0.85 && !(show && t - lastKeyAt < 800)) {
      if (state.pointer && Number.isFinite(state.pointer.x) && Number.isFinite(state.pointer.y) && viewW > 2 && viewH > 2) {
        headFrame.getWorldPosition(headWorld).project(camera);
        const anchorX = headAnchor.set(0, HEAD_ANCHOR_Y, PET_Z).project(camera).x;
        const ptrX = (state.pointer.x / viewW) * 2 - 1;
        pdx = ptrX - mix(anchorX, headWorld.x, ep.amt);
        pdy = mix(headAnchor.y, headWorld.y, ep.amt) - (1 - (state.pointer.y / viewH) * 2);
        relX = ptrX - anchorX;
        ptrRawX = state.pointer.x; ptrRawY = state.pointer.y;
        follow = true;
      } else if (Number.isFinite(state.screenPtrX) && Number.isFinite(state.screenPtrY)) {
        // 仅有屏幕归一化光标（窗口位置未知）时退化为屏幕相对坐标
        pdx = clamp(state.screenPtrX, -1, 1) * 2;
        pdy = clamp(state.screenPtrY, -1, 1) * 1.3;
        relX = pdx;
        ptrRawX = state.screenPtrX; ptrRawY = state.screenPtrY; ptrEps = 0.0005;
        follow = true;
      } else if (state.screenPtr && Number.isFinite(state.screenPtr.x) && Number.isFinite(state.screenPtr.y)) {
        pdx = clamp(state.screenPtr.x, -1, 1) * 2;
        pdy = clamp(state.screenPtr.y, -1, 1) * 1.3;
        relX = pdx;
        ptrRawX = state.screenPtr.x; ptrRawY = state.screenPtr.y; ptrEps = 0.0005;
        follow = true;
      }
    }
    if (follow && (!(Math.abs(ptrRawX - ptrSeenX) <= ptrEps) || !(Math.abs(ptrRawY - ptrSeenY) <= ptrEps))) {
      ptrSeenX = ptrRawX; ptrSeenY = ptrRawY; ptrMovedAt = t;
    }
    // 待机侧身：停止键鼠操作后平滑转到 3/4 朝左侧身站姿；一旦打字 / 连续摸鼠标 / 托腮 / 捂眼 / 贴边 / 庆祝 / 抓起 / 摸头即平滑回正。
    // 空闲时光标在左侧 / 无光标 / 光标静置：保持原版侧身瞟人；光标在右侧 / 正上方：侧身柔和回落，头和眼转去看光标。
    const sideIdle = naiwaShouldStandSideways({ typing, mousing, aiThinking, aiWaiting, shielding, peeking, grabbed, cheering, petting, waveAmt: S.waveAmt, peekAmt: ep.amt });
    const look = naiwaCursorLook({ relX, relY: pdy, tracking: S.followAmt > 0.5, fresh: follow && t - ptrMovedAt <= NAIWA_CURSOR_LOOK.staleMs, idle: sideIdle && !asleep });
    const sideOn = sideIdle && !look.lookRight;
    S.sideAmt = Number.isFinite(state.sideDebug) ? clamp(state.sideDebug, 0, 1) : to(S.sideAmt, sideOn, NAIWA_STANCE_RATE.enter, naiwaStanceRate(false, sideIdle && look.lookRight));
    const sideW = S.sideAmt * S.sideAmt * (3 - 2 * S.sideAmt);
    const followOn = follow && look.followCursor;
    S.followAmt = to(S.followAmt, followOn, 12, 8);
    const fx = followOn ? Math.tanh(pdx * 0.9) : 0;
    const fy = followOn ? Math.tanh(pdy * 0.6) : 0;
    S.dirX += (fx - S.dirX) * ease(dt, 12);
    S.dirY += (fy - S.dirY) * ease(dt, 12);
    S.mouseClick += ((state.mouseDown && mousing ? 1 : 0) - S.mouseClick) * ease(dt, 22);

    // Use an existing idle slot, not a second timer. Even one pointer movement,
    // hidden-keyboard rhythm input or a stowed cap takes priority over the flake.
    const canSnow = state.snowActive === true && hat.visible && sideIdle && !look.lookRight
      && !state.reducedMotion && !state.shield && sleep < 0.01 && !state.mouseDown
      && !state.rhythmActive && rhythmBeat < 0.01 && !state.hop && !state.cameraOrbitDeg
      && !state.previewYaw && t - ptrMovedAt > 3000 && t - (state.lastMouse ?? -1e12) > 3000;
    if (S.act === "hat_snow" && !canSnow) {
      S.act = null;
      S.actNextAt = t + 16000;
    }
    // 待机治愈小动作导演：轻拍圆肚皮 / 晃晃圣诞帽绒球 / 微打盹（交互即时打断）
    if (!S.act && t >= S.actNextAt && !asleep && !aiThinking && t - S.lastInteractAt > 12000) {
      if (canSnow && t >= nextHatSnowAt) {
        S.act = "hat_snow";
        nextHatSnowAt = t + 90000;
      } else {
        const kinds = ACTS.filter((k) => k !== "pom_shake" || hat.visible);
        S.act = kinds[Math.floor(Math.random() * kinds.length)];
      }
      S.actStart = t;
      S.actDur = S.act === "doze" ? 6200 : 3600;
    }
    let actKind = S.act;
    let actU = S.act ? (t - S.actStart) / S.actDur : 0;
    if (S.act && actU >= 1) {
      S.act = null;
      actKind = null;
      S.actNextAt = t + 18000 + Math.random() * 22000;
    }
    if (state.idleActDebug?.kind && (state.idleActDebug.kind !== "hat_snow" || canSnow)) {
      actKind = state.idleActDebug.kind;
      actU = clamp(state.idleActDebug.u ?? 0.5, 0, 1);
    }
    const actEnvT = actKind ? Math.sin(clamp(actU, 0, 1) * Math.PI) : 0;
    S.actAmt += ((actKind ? 1 : 0) - S.actAmt) * ease(dt, 10);
    const actEnv = Math.min(actEnvT * 1.6, 1) * (state.idleActDebug?.instant ? 1 : S.actAmt);

    const snow = actKind === "hat_snow" ? sampleNaiwaHatSnow(actU, snowPose) : null;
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
    const shiftT = keyCount && show ? clamp(((keySumX / keyCount) - DESK_DX * KB_SCALE) * 0.30, -0.30, 0.30) * (1 - S.mouseAmt * 0.5) : 0;
    S.shiftX += (shiftT - S.shiftX) * ease(dt, keyCount ? 12 : 8);

    // 根节点（贴边躲猫猫 / 跳跃 / 抓起 / 节奏）
    const hop = (state.hop || 0) * 0.14;
    const rootX = mix(S.shiftX, ep.rootX, ep.amt);
    const rootY = mix(jumpY + hop + rhythmBeat * 0.04 + S.grabAmt * (0.10 + Math.sin(t / 120) * 0.02), ep.rootY + jumpY * 0.4, ep.amt);
    petRoot.position.set(rootX, rootY, PET_Z);
    petRoot.rotation.set(0, mix((state.previewYaw || 0) + S.dirX * 0.10 * S.followAmt * (1 - S.typeAmt) + NAIWA_STANCE.yaw * sideW, ep.rootRotY, ep.amt), mix((state.sway || 0) * 0.06, ep.rootRotZ, ep.amt));

    // 身体下沉（打字轻蹲 / 睡眠微瘫），脊柱柔性弯曲（俯身 / 歪头 / 转向）
    const dropT = NAIWA_TYPING.drop * S.typeAmt + 0.04 * sleepE + 0.03 * (actKind === "doze" ? actEnv : 0) - 0.02 * S.cheerAmt;
    S.drop += (dropT - S.drop) * ease(dt, 12);
    bodyGroup.position.set(0, -S.drop + breath * 0.004, 0);
    const available = !typing && !shielding && !grabbed && !petting && !peeking && !aiThinking && !aiWaiting
      && !cheering && !asleep && !actKind && !state.reducedMotion && S.waveAmt < 0.05 && ep.amt < 0.02;
    const weight = available && followOn ? S.followAmt * (1 - sideW) * (1 - sleepE) : 0;
    naiwaFollowPose(pdx, pdy, weight, S.mouseAmt, focus);
    const pitchT = NAIWA_TYPING.pitch * S.typeAmt + 0.05 * S.mouseAmt + 0.12 * sleepE + 0.08 * S.shieldAmt + 0.04 * S.aiThinkAmt
      + focus.spine + (follow ? clamp(fy * 0.06, -0.05, 0.08) : 0) + (actKind === "doze" ? 0.12 * actEnv : 0) - 0.06 * S.cheerAmt + breath * 0.008 + (snow ? snow.pitch : 0);
    const yawT = clamp(S.dirX * 0.20, -0.22, 0.22) * S.followAmt * (1 - S.typeAmt * 0.6)
      + (keyCount ? clamp((keySumX / keyCount - DESK_DX * KB_SCALE - S.shiftX) * 0.10, -0.12, 0.12) : 0)
      + computeNaiwaThinkPose({ t, amt: S.aiThinkAmt }).spineYaw * S.aiThinkAmt
      + ep.headTurn * 0.55 * ep.amt;
    const petSide = state.petSide || -1;
    const rollT = petSide * 0.10 * S.petAmt + Math.sin(t / 300) * 0.02 * S.petAmt
      + computeNaiwaThinkPose({ t, amt: S.aiThinkAmt }).spineTilt * S.aiThinkAmt
      + (S.waveAmt > 0.01 ? 0.06 * S.waveAmt : 0)
      + Math.sin(t / 140) * 0.05 * S.cheerAmt
      + (snow ? snow.roll : 0)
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
    S.neckPitch += (focus.pitch - S.neckPitch) * ease(dt, 10);
    S.neckYaw += (focus.yaw - S.neckYaw) * ease(dt, 10);
    qNeck.setFromEuler(eNeck.set(S.neckPitch, NAIWA_STANCE.neckYaw * sideW + S.neckYaw, 0));
    spineQuat.neck.value.set(qNeck.x, qNeck.y, qNeck.z, qNeck.w);
    neckJoint.quaternion.copy(qNeck);
    spineTop.quaternion.copy(qSpine);
    const wSack = smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, NAIWA_SACK.y);
    sackPivot.quaternion.identity().slerp(qSpine, wSack);
    // 袋口束口褶：攥握权重随侧身待机（左手攥袋口）平滑过渡
    {
      const neckCurve = evalNaiwaSackNeckCurve(sideW);
      const NS = 24;
      for (let i = 0; i <= NS; i++) applyNaiwaSpine(neckCurve.getPoint(i / NS, neckP), qSpine, neckPts[i]);
      neckTube.update(
        (u, out) => out.copy(neckPts[Math.min(NS, Math.round(u * NS))]),
        (u, out) => {
          const i = Math.min(NS - 1, Math.floor(u * NS));
          return out.subVectors(neckPts[i + 1], neckPts[i]).normalize();
        },
        naiwaShoulderRadius,
        (u, y, phi) => Math.max(0, -naiwaShoulderPleat(u, phi)),
        V(1, 0, 0),
      );
      naiwaSackBunchMatrix(sideW, bunchM);
      bunchP.setFromMatrixPosition(bunchM);
      neckQ.identity().slerp(qSpine, smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, bunchP.y));
      applyNaiwaSpine(bunchP, qSpine, bunchP);
      bunchQ.setFromRotationMatrix(bunchM).premultiply(neckQ);
      bunch.matrix.compose(bunchP, bunchQ, ONE3);
      bunch.matrixWorldNeedsUpdate = true;
    }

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
        (u) => evalNaiwaLegRadius(u),
        (u, py = evalNaiwaBezier(c, u, legGradP).y) => evalNaiwaAnkleGrad(py - ankle.y),
        V(s, 0, 0),
      );
      lg.foot.position.copy(ankle);
      lg.foot.rotation.set(-kick * 0.8, s * L.footYaw, 0);
      lg.foot.scale.setScalar(L.footScale);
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
      // 基础：键盘显现时桌前待机，键盘隐藏时自然垂放（随键盘显隐值平滑过渡）
      const R0 = NAIWA_POSES.rest, D0 = NAIWA_POSES.deskIdle;
      goal.set(s * mix(R0.x, D0.x, kbVis), mix(R0.y, D0.y, kbVis) + breath * 0.010, mix(R0.z, D0.z, kbVis));
      // 待机侧身：右手（L 臂）轻扶肚皮 / 左手（R 臂）攥住肩前袋口束口褶（目标随脊柱弯曲）
      let elbowOpt = null;
      if (sideW > 0.002) {
        const isBelly = sk === "L";
        const gp = isBelly ? STANCE.bellyGoal : STANCE.gripGoal;
        applyNaiwaSpine(gp, qSpine, goalB);
        stanceQ.identity().slerp(qSpine, smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, gp.y));
        goal.lerp(goalB, sideW);
        goal.addScaledVector(isBelly ? STANCE.bellyArc : STANCE.gripArc, Math.sin(Math.PI * sideW));
        wDir = V(s * 0.12, -1, 0.10).normalize().lerp(stanceDir.copy(isBelly ? STANCE.bellyUp : STANCE.gripUp).applyQuaternion(stanceQ), sideW).normalize();
        back.lerp(stanceDir.copy(isBelly ? STANCE.bellyBack : STANCE.gripBack).applyQuaternion(stanceQ), sideW).normalize();
        if (!isBelly) elbowOpt = { elbow: applyNaiwaSpine(STANCE.gripElbow, qSpine, stanceElbow), elbowW: STANCE.gripElbowW * sideW * sideW };
      }
      // 打字：键位击打（抬起 → 落键）
      if (show && arm.tapAt > -1e8 && (since < STRIKE || arm.keys.size)) {
        if (since > 0 && arm.tapAt >= state.checkTapSince && kbVis > 0.35) drewKeyTap = true;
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
        if (actKind === "belly_pat" && sideW > 0.5) {
          // 侧身时：右手在圆肚皮上沿法线轻拍（只离开肚皮、绝不压入），左手继续攥着袋口
          const pat = Math.max(0, Math.sin(actU * Math.PI * 8));
          if (sk === "L") goal.addScaledVector(STANCE.bellyNormal, pat * 0.030 * actEnv * sideW);
        } else if (actKind === "belly_pat") {
          // 正面轻拍圆肚皮：双手轻扶肚皮两侧，沿肚皮法线轻轻抬离 / 落回（零压入）
          const pat = Math.max(0, Math.sin(actU * Math.PI * 8 + (s < 0 ? 0 : Math.PI)));
          const BP = BELLY_PAT[sk];
          stanceQ.identity().slerp(qSpine, smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, BP.goal.y));
          applyNaiwaSpine(BP.goal, qSpine, goalB).addScaledVector(stanceDir.copy(BP.normal).applyQuaternion(stanceQ), pat * NAIWA_BELLY_PAT.pat);
          goal.lerp(goalB, actEnv);
          wDir = (wDir || V(0, -1, 0)).lerp(stanceDir.copy(BP.up).applyQuaternion(stanceQ), actEnv).normalize();
          back.lerp(stanceDir.copy(BP.back).applyQuaternion(stanceQ), actEnv).normalize();
        } else if (actKind === "doze" && sideW < 0.5) {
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
      // 摸头享受：小手轻捂圆肚皮（与正面轻拍同一扶肚位置，零压入）
      if (S.petAmt > 0.002) {
        const BP = BELLY_PAT[sk];
        stanceQ.identity().slerp(qSpine, smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, BP.goal.y));
        applyNaiwaSpine(BP.goal, qSpine, goalB);
        goal.lerp(goalB, S.petAmt * 0.85 * (1 - S.typeAmt));
        wDir = (wDir || V(0, -1, 0)).lerp(stanceDir.copy(BP.up).applyQuaternion(stanceQ), S.petAmt * 0.85).normalize();
        back.lerp(stanceDir.copy(BP.back).applyQuaternion(stanceQ), S.petAmt * 0.85).normalize();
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

      // 打字时臂展平滑放宽到 NAIWA_TYPING.reach（站立桌前俯身够到键位）
      const reachNow = mix(NAIWA_ARM.reach, NAIWA_TYPING.reach, S.typeAmt);
      const pose = computeNaiwaArmPose(s, arm.pos, arm.wristDir, arm.back, qSpine, elbowOpt ? { ...elbowOpt, reach: reachNow } : { reach: reachNow, bellyW: sideW });
      const curve = pose.curve;
      arm.curve = curve;
      arm.tube.update(
        (u, out) => evalNaiwaBezier(curve, u, out),
        (u, out) => evalNaiwaBezierTangent(curve, u, out),
        (u) => evalNaiwaSleeveRadius(u, pose.bellyW),
        null,
        V(0, 0, 1),
        sleeveContactNormal,
      );
      // 四指弯曲：常态微曲 / 侧身右手贴肚皮平伏微曲、左手攥袋口扣握 / 捂眼与招手时平伸
      let curlT = mix(0.22, sk === "L" ? NAIWA_STANCE.bellyCurl : NAIWA_STANCE.gripCurl, sideW);
      curlT = mix(curlT, NAIWA_BELLY_PAT.curl, Math.max(S.petAmt * 0.85, actKind === "belly_pat" && sideW < 0.5 ? actEnv : 0));
      curlT = mix(curlT, 0.40, S.typeAmt * 0.6);
      curlT = mix(curlT, 0.05, Math.max(S.shieldAmt, S.waveAmt, S.cheerAmt));
      arm.curl += (curlT - arm.curl) * ease(dt, 12);
      handMats[sk].uniforms.uCurl.value = arm.curl;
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
    // 贴头帽身：只让帽尖绒球端柔和摆动（幅度收敛，绝不甩进圆头）
    hatTail.rotation.set(S.hatRx * 0.55, 0, S.hatRz * 0.55 + (snow ? snow.bend : 0) + (S.petAmt > 0.01 ? Math.sin(t * 0.154) * 0.012 * S.petAmt : 0));
    hatBend.uBendQuat.value.set(hatTail.quaternion.x, hatTail.quaternion.y, hatTail.quaternion.z, hatTail.quaternion.w);

    // 眼神 / 眨眼 / 表情
    if (snow && snow.opacity > 0) {
      if (!crystal) crystal = createHatCrystal();
      if (!crystal.parent) scene.add(crystal);
      // Track V7's moving pom in world space through the catch, then release
      // into a ballistic arc rather than parenting the flying flake to the hat.
      if (!detached || !snow.free) pompom.getWorldPosition(crystalAnchor);
      detached = snow.free;
      crystal.position.set(crystalAnchor.x + 0.082 + snow.dx, crystalAnchor.y + 0.123 + snow.dy, crystalAnchor.z + 0.096);
      crystal.material.rotation = snow.spin;
      crystal.material.opacity = snow.opacity;
    } else if (crystal?.parent) clearCrystal();

    if (t > S.blinkAt && !(snow && snow.look > 0.1)) {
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
    let [gx, gy] = naiwaIdleGaze({ dirX: S.dirX, dirY: S.dirY, followAmt: S.followAmt, sideW });
    gx += focus.eyeX;
    gy = Math.min(NAIWA_EYE.gazeMaxUp, gy + focus.eyeY);
    if (S.typeAmt > 0.01) { gx = mix(gx, lastSide === "L" ? -0.08 : 0.08, S.typeAmt); gy = mix(gy, -0.07, S.typeAmt); }
    if (S.mouseAmt > 0.01) { gx = mix(gx, -0.20, focus.mouseBias); gy = mix(gy, -0.12, focus.mouseBias); }
    if (S.aiThinkAmt > 0.01) { gx = mix(gx, think.gazeX, S.aiThinkAmt); gy = mix(gy, think.gazeY, S.aiThinkAmt); }
    if (ep.amt > 0.01) { gx = mix(gx, ep.gazeX, ep.amt); gy = mix(gy, ep.gazeY, ep.amt); }
    if (snow) { gx = mix(gx, 0.71, snow.look); gy = mix(gy, 0.18, snow.look); }
    S.gazeX += (gx - S.gazeX) * ease(dt, 18);
    S.gazeY += (gy - S.gazeY) * ease(dt, 18);
    S.converge += (focus.convergence - S.converge) * ease(dt, 18);
    const winkBlocked = sleep > 0.15 || grabbed || shielding || petting || peeking || aiWaiting || aiThinking || cheering || typing || mousing;
    const wink = naiwaPawWink(t - S.pawWinkAt, winkBlocked);
    headFrame.getWorldPosition(headWorld);
    const aiming = S.converge > 0.001;
    if (aiming) headView.copy(camera.position).applyMatrix4(headInverse.copy(headInner.matrixWorld).invert());
    for (let i = 0; i < eyeMats.length; i++) {
      const em = eyeMats[i];
      const pupil = em.uniforms.uLook.value;
      if (aiming) {
        const eye = eyes[i];
        eyeView.subVectors(headView, eye.position).applyQuaternion(eyeInverse[i]).divide(eye.scale).normalize();
        naiwaVisiblePupil(S.gazeX + (i === 0 ? S.converge : -S.converge), S.gazeY, eyeView, pupil);
      } else {
        pupil.set(S.gazeX, S.gazeY);
      }
      em.uniforms.uLid.value = S.lid;
      em.uniforms.uHappy.value = em === eyeMats[1] ? Math.max(S.happy, wink) : S.happy;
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

    S.animating = typing || mousing || petting || shielding || cheering || grabbed || peeking || aiThinking || aiWaiting || S.waveAmt > 0.002 || !!actKind
      || S.typeAmt > 0.01 && S.typeAmt < 0.99 || S.aiThinkAmt > 0.01 || S.peekAmt > 0.005 || Math.abs(S.hatRzV) > 0.02 || blinking
      || (ju >= 0 && ju < 1) || vfx.animating || sleep > 0.005 && sleep < 0.995 || S.followAmt > 0.01 && S.followAmt < 0.99
      || Math.abs(S.pitch - pitchT) > 0.004 || Math.abs(S.yaw - yawT) > 0.004 || Math.abs(S.roll - rollT) > 0.004
      || !naiwaDeskRevealSettled(deskKb, deskOn.kb) || !naiwaDeskRevealSettled(deskMouse, deskOn.mouse)
      || (S.sideAmt > 0.002 && S.sideAmt < 0.998) || Math.abs(S.gazeX - gx) > 0.003 || Math.abs(S.gazeY - gy) > 0.003
      || Math.abs(S.neckPitch - focus.pitch) > 0.002 || Math.abs(S.neckYaw - focus.yaw) > 0.002 || Math.abs(S.converge - focus.convergence) > 0.003
      || Math.abs(S.dirX - fx) > 0.003 || Math.abs(S.dirY - fy) > 0.003;

    themeCtrl.update(t * 0.001);
    applyDeskReveal(board, deskKb, NAIWA_DESK.boardDrop, NAIWA_DESK.boardTilt);
    applyDeskReveal(mouse, deskMouse, NAIWA_DESK.mouseDrop, NAIWA_DESK.mouseTilt);
    const orbit = Number.isFinite(state.cameraOrbitDeg) ? state.cameraOrbitDeg : 0;
    if (orbit !== 0) {
      const rad = (orbit * Math.PI) / 180;
      const dz = CAM_POS.z - PET_Z;
      camera.position.set(Math.sin(rad) * dz, CAM_POS.y, PET_Z + Math.cos(rad) * dz);
      camera.lookAt(0, CAM_LOOK.y, PET_Z + 0.30);
    }
    edgePeek.measurePeekFace(state);
    renderer.render(scene, camera);
    if (orbit !== 0) {
      camera.position.copy(CAM_POS);
      camera.lookAt(CAM_LOOK);
    }
    restoreDeskReveal();
    return drewKeyTap;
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
    clearCrystal();
    crystal?.material.map.dispose();
    crystal?.material.dispose();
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
    visiblePetBounds: edgePeek.visiblePetBounds, visibleHeadBounds: edgePeek.visibleHeadBounds,
    peekFaceBounds: edgePeek.peekFaceBounds,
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
    state: () => ({ typeAmt: +S.typeAmt.toFixed(2), aiThinkAmt: +S.aiThinkAmt.toFixed(2), act: S.act, hatSnow: !!crystal?.parent, anonymousTaps }),
    // 键鼠显隐值（0 = 完全隐藏 / 1 = 完整显现）与可见性：自动化测试 / 截图脚本分别捕获纯享待机 / 打字 / 动鼠标状态
    desk: () => ({ kb: deskKb.val, mouse: deskMouse.val, kbOn: deskOn.kb, mouseOn: deskOn.mouse, boardVisible: board.visible, mouseVisible: mouse.visible }),
    arms: () => ({ L: arms.L.curve, R: arms.R.curve }),
  };
  api.hit = computeHit();
  return api;
}
