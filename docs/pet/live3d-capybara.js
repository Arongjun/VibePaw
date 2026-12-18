// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 皮肤「水豚噜噜」(Capybara Lulu)：严格 1:1 对照原版三视图雕塑的 3D 桌面键盘宠。
 *
 * 核心特征还原：
 * - 纯正全凸梨形豚头（上颅平滑收窄至全宽 62%，下颊丰盈展开，零内凹腮袋）+ 几乎包裹整个下半张脸（92% 宽度）的
 *   柔雾空气感橘红大鼻头 + 纤细优雅弧线微笑；
 * - 高位贴颅斜切杏圆大眼（蓝虹膜与大黑瞳靠鼻梁内侧紧贴，仅外上眼角留亮白眼白新月，双瞳统一右上角单高光）；
 * - 颅顶两侧钝圆小翘耳 + 正中扁圆饱满小橘子与直立小绿蒂；
 * - 饱满长黄胸腹（占总高 22%）+ 立体阶梯裤脚陶土橘短裤 + 窄柱状平底小黄短腿；
 * - 自然内收贴身长弧手臂（欢呼态高举过头呈 V 字，张嘴露出圆润宽扁单颗小白上牙与粉舌）。
 */
import * as THREE from "../vendor/three.module.js";
import {
  createEdgePeekController,
  createKeyboardReveal,
  createThemeController,
  shouldActivateAiThinking,
  syncWebGLViewSize,
} from "./theme-kit.js";

/* ==================== 水豚噜噜明黄 × 橘红吻部 × 陶土橘短裤配色 ==================== */
const CAPY_PAL = {
  TANGERINE: 0xff9c16,
  STEM: 0x6f9e38,
  INK: 0x7a461c,
  SPARKLE: 0xffc636,
  LEAF_ACCENT: 0x69b342,
};

const KB_PAL = {
  board: "#6e3c15",
  deck: "#f2be52",
  key: "#fffef7",
  mod: "#ffb347",
  accent: "#ff8619",
  hit: "#ff6d24",
};

const MOUSE_RIM = 0x7a461c;

/**
 * 桌面鼠标跟随单一单调曲线参数（纯基于光标相对桌宠中心坐标，严禁混入全屏中线坐标）：
 * - 光标在桌宠正中（pdx === 0）严格归零 0°；
 * - 光标在桌宠左侧（pdx < 0）：温和斜率 kLeft，覆盖广阔左半屏平滑渐进不拧死；
 * - 光标在桌宠右侧（pdx > 0）：更敏捷斜率 kRight，即使停靠右下角也清晰自然偏右 +16°~+24°；
 * - 全域 C∞ 连续且导数严格 > 0，保证 0 → 1440 全屏扫描零折返、零跳变、零打架。
 */
export const CAPY_FOLLOW_PARAMS = Object.freeze({
  kLeft: 0.50,
  kRight: 1.42,
  blendWidth: 0.28,
  obsK: 0.68,
  tanhWeight: 0.84,
  atanWeight: 0.16,
  atanScale: 0.60,
  headTurnMax: 0.37,
  upperYawMax: 0.055,
  pelvisYawMax: 0.025,
  waistYawMax: 0.045,
  headTiltMax: 0.085,
  gazeXMax: 0.22,
});

export function evalCapybaraFollowX(pdx, { asymmetric = true } = {}) {
  if (!Number.isFinite(pdx) || pdx === 0) return 0;
  const { kLeft, kRight, blendWidth, obsK, tanhWeight, atanWeight, atanScale } = CAPY_FOLLOW_PARAMS;
  const k = asymmetric
    ? kLeft + (kRight - kLeft) / (1 + Math.exp(-pdx / blendWidth))
    : obsK;
  const u = pdx * k;
  return tanhWeight * Math.tanh(u) + atanWeight * (2 / Math.PI) * Math.atan(u * atanScale);
}

export function resolveCapybaraPointerCoords({
  pointer = null,
  screenPtr = null,
  screenPtrX = null,
  screenPtrY = null,
  viewW = 0,
  viewH = 0,
  headWorldX = 0,
  headWorldY = 0,
  epAmt = 0,
} = {}) {
  const hasLocalPtr = !!pointer && Number.isFinite(pointer.x) && Number.isFinite(pointer.y) && viewW > 2 && viewH > 2;
  if (hasLocalPtr) {
    // 桌面模式唯一空间基准：严格仅用光标相对桌宠窗口中心坐标，严禁混入 screenPtr
    const refX = headWorldX * epAmt;
    const pdx = (pointer.x / viewW) * 2 - 1 - refX;
    const pdy = headWorldY - (1 - (pointer.y / viewH) * 2);
    return { follow: true, pdx, pdy, source: "local" };
  }
  const rawSpX = screenPtr ? screenPtr.x : screenPtrX;
  const rawSpY = screenPtr ? screenPtr.y : screenPtrY;
  const hasScreenPtr = Number.isFinite(rawSpX) && Number.isFinite(rawSpY);
  if (hasScreenPtr) {
    // 仅在无本地 pointer 的 OBS 纯浏览器源模式下作为兜底回退
    return {
      follow: true,
      pdx: clamp(rawSpX, -1, 1) * 2.0,
      pdy: clamp(rawSpY, -1, 1) * 1.3,
      source: "screen_fallback",
    };
  }
  return { follow: false, pdx: 0, pdy: 0, source: "none" };
}

export function computeCapybaraFollowTargets({
  pointer = null,
  screenPtr = null,
  screenPtrX = null,
  screenPtrY = null,
  viewW = 0,
  viewH = 0,
  headWorldX = 0,
  headWorldY = 0,
  epAmt = 0,
  torsoFree = 1,
  followBodyAmt = 1,
} = {}) {
  const ptr = resolveCapybaraPointerCoords({
    pointer,
    screenPtr,
    screenPtrX,
    screenPtrY,
    viewW,
    viewH,
    headWorldX,
    headWorldY,
    epAmt,
  });
  if (!ptr.follow) {
    return {
      ...ptr,
      followX: 0,
      followTurn: 0,
      upperYaw: 0,
      pelvisYaw: 0,
      waistYaw: 0,
      totalHeadYaw: 0,
      followTilt: 0,
      gazeX: 0,
      gazeY: 0,
    };
  }
  const followX = evalCapybaraFollowX(ptr.pdx, { asymmetric: ptr.source === "local" });
  const followTurn = followX * CAPY_FOLLOW_PARAMS.headTurnMax;
  const upperYaw = followX * CAPY_FOLLOW_PARAMS.upperYawMax * torsoFree;
  const pelvisYaw = followX * CAPY_FOLLOW_PARAMS.pelvisYawMax * followBodyAmt;
  const waistYaw = followX * CAPY_FOLLOW_PARAMS.waistYawMax * followBodyAmt;
  const totalHeadYaw = upperYaw + pelvisYaw + waistYaw + followTurn;
  const followTilt = -followX * CAPY_FOLLOW_PARAMS.headTiltMax;
  const gazeX = clamp(followX * CAPY_FOLLOW_PARAMS.gazeXMax, -CAPY_FOLLOW_PARAMS.gazeXMax, CAPY_FOLLOW_PARAMS.gazeXMax);
  const gazeY = ptr.pdy >= 0
    ? -Math.tanh(ptr.pdy * 0.72) * 0.11
    : Math.tanh(-ptr.pdy * 0.65) * 0.12;
  return {
    ...ptr,
    followX,
    followTurn,
    upperYaw,
    pelvisYaw,
    waistYaw,
    totalHeadYaw,
    followTilt,
    gazeX,
    gazeY,
  };
}

const UNIT = 0.172;
const Z0 = 0.28;
const DESK_DX = 0.26;
const KEY_TOP = 0.11;

const PET_SCALE = 0.96;
const PET_Z = -0.22;

const HEAD_RX = 0.726;
const HEAD_RY = 0.562;
const HEAD_RZ = 0.680;

const BASE_HEAD_PITCH = -0.04;
const EYE_TILT = 0.18;
const ARM_LEN = 0.54;
const TORSO_TILT_X = -0.04;
const WAIST_PIVOT_Y = -0.06;
const WAIST_PIVOT_Z = 0.14;
const BIND_SHOULDER_X = 0.498;
const BIND_SHOULDER_Y = 0.250;
const BIND_SHOULDER_Z = 0.03;
const BIND_DIR_X = 0.920;
const BIND_DIR_Y = -0.390;
const BIND_DIR_Z = 0.030;
const BIND_DIR_LEN = Math.hypot(BIND_DIR_X, BIND_DIR_Y, BIND_DIR_Z);
const BIND_DX = BIND_DIR_X / BIND_DIR_LEN;
const BIND_DY = BIND_DIR_Y / BIND_DIR_LEN;
const BIND_DZ = BIND_DIR_Z / BIND_DIR_LEN;
const BIND_ARM_SEG = 0.340;
const BODY_BLEND_K = 0.145;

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

const OWNER_LEFT = new Set([
  "`", "1", "2", "3", "4", "5", "tab", "q", "w", "e", "r", "t",
  "caps", "a", "s", "d", "f", "g", "shift", "z", "x", "c", "v", "b",
  "ctrl", "alt", "cmd", "esc",
]);

const RISE = 46;
const FALL = 66;
const STRIKE = RISE + FALL;

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const smootherstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
};
function damp(v, vel, target, freq, dt) {
  const steps = Math.max(1, Math.ceil(dt * 60));
  const h = dt / steps;
  let cur = v;
  let curVel = vel;
  for (let i = 0; i < steps; i++) {
    const f = 1 + 2 * h * freq;
    const oo = freq * freq;
    const hoo = h * oo;
    const hhoo = h * hoo;
    const inv = 1 / (f + hhoo);
    const next = (f * cur + h * curVel + hhoo * target) * inv;
    curVel = (curVel + hoo * (target - cur)) * inv;
    cur = next;
  }
  return [cur, curVel];
}
const flat = (color) => new THREE.MeshBasicMaterial({ color });

/* ==================== 键盘几何与图集 ==================== */

function roundedSlab(w, d, r, height, curveSegments = 5) {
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
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function buildLegendAtlas(items, size = 1024, maxAnisotropy = 8) {
  const cols = 8;
  const rows = 8;
  const cell = size / cols;
  const scale = cell / 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  g.clearRect(0, 0, size, size);
  g.fillStyle = "#3a1c08";
  g.strokeStyle = "#3a1c08";
  g.lineWidth = Math.max(1, 2.2 * scale);
  g.lineJoin = "round";
  g.textAlign = "center";
  g.textBaseline = "middle";
  items.forEach((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = col * cell;
    const oy = row * cell;
    const wide = item.text.length > 1;
    g.font = wide
      ? `800 ${Math.round(40 * scale)}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif`
      : `900 ${Math.round(72 * scale)}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif`;
    const cx = ox + cell * 0.5;
    const cy = oy + cell * (70 / 128);
    g.strokeText(item.text, cx, cy);
    g.fillText(item.text, cx, cy);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = Math.max(1, Math.min(8, maxAnisotropy || 1));
  return { tex, cols, rows, size };
}

function weldSphereSeamNormals(geo, wSeg, hSeg) {
  const nor = geo.attributes.normal;
  for (let j = 0; j <= hSeg; j++) {
    const i0 = j * (wSeg + 1);
    const i1 = i0 + wSeg;
    const nx = nor.getX(i0) + nor.getX(i1);
    const ny = nor.getY(i0) + nor.getY(i1);
    const nz = nor.getZ(i0) + nor.getZ(i1);
    const len = Math.hypot(nx, ny, nz) || 1;
    nor.setXYZ(i0, nx / len, ny / len, nz / len);
    nor.setXYZ(i1, nx / len, ny / len, nz / len);
  }
  nor.needsUpdate = true;
}

/* ==================== 柔雾潮玩 sRGB 着色器（精确对照原版配色） ==================== */

const CAPY_GLSL_COMMON = `
float aa(float d) { float w = fwidth(d) * 0.62 + 1e-4; return smoothstep(-w, w, d); }
float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
vec3 shadeVinyl(vec3 baseCol, vec3 shadeCol, vec3 hiCol, vec3 rimCol, float ndl, float ndv, float rimAmt) {
  float lit = smoothstep(-0.46, 0.36, ndl);
  float spec = smoothstep(0.55, 0.94, ndl);
  vec3 c = mix(shadeCol, baseCol, lit * 0.85 + 0.15);
  c = mix(c, hiCol, spec * 0.22);
  float rim = pow(1.0 - max(ndv, 0.0), 3.0);
  c = mix(c, rimCol, rim * rimAmt);
  return c;
}
vec3 coverOutline(vec3 col, float ndv, float amount) {
  float edge = 1.0 - smoothstep(0.16, 0.38, ndv);
  return mix(col, vec3(0.74, 0.46, 0.12), amount * edge * 0.58);
}
`;

const CAPY_LIGHT_DIR = () => new THREE.Vector3(0.08, 0.56, 0.82).normalize();

// 精确对齐参考图清透奶油明黄（更干净柔亮，告别偏暗脏边）
const FUR_BASE = "vec3(1.000, 0.905, 0.405)";
const FUR_SHADE = "vec3(0.935, 0.735, 0.265)";
const FUR_HI = "vec3(1.000, 0.968, 0.470)";
const FUR_RIM = "vec3(0.915, 0.700, 0.250)";

// 原版柔和陶土珊瑚橘短裤
const SHORTS_BASE = "vec3(0.930, 0.500, 0.222)";
const SHORTS_SHADE = "vec3(0.835, 0.398, 0.148)";
const SHORTS_HI = "vec3(0.985, 0.598, 0.318)";
const SHORTS_RIM = "vec3(0.768, 0.352, 0.125)";
const SHORTS_SEAM = "vec3(0.755, 0.365, 0.138)";

function createCapyVelvetMaterial(baseExpr, shadeExpr, hiExpr, rimExpr, rimAmt = 0.20) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLightDir: { value: CAPY_LIGHT_DIR() },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vNormalView = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uLightDir;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      ${CAPY_GLSL_COMMON}
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float ndv = max(dot(n, v), 0.0);
        vec3 col = shadeVinyl(${baseExpr}, ${shadeExpr}, ${hiExpr}, ${rimExpr}, ndl, ndv, ${rimAmt.toFixed(2)});
        gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createCapyHeadMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLightDir: { value: CAPY_LIGHT_DIR() },
      uLaugh: { value: 0 },
      uCheeky: { value: 0 },
      uShock: { value: 0 },
      uShield: { value: 0 },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vNormalView = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uLightDir;
      uniform float uLaugh;
      uniform float uCheeky;
      uniform float uShock;
      uniform float uShield;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      ${CAPY_GLSL_COMMON}

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float ndv = max(dot(n, v), 0.0);

        vec3 furCol = shadeVinyl(${FUR_BASE}, ${FUR_SHADE}, ${FUR_HI}, ${FUR_RIM}, ndl, ndv, 0.20);
        // 参考图头部两侧/下缘明显转为暖金黄暗面，头顶受光偏亮柠檬黄
        furCol = mix(furCol, vec3(0.945, 0.775, 0.300), (1.0 - smoothstep(0.12, 0.70, ndv)) * 0.50 * (1.0 - smoothstep(0.15, 0.65, n.y)));
        furCol = mix(furCol, vec3(1.000, 0.968, 0.470), smoothstep(0.30, 0.80, n.y) * smoothstep(0.2, 0.6, ndl) * 0.35);

        // 1. 1:1 复刻参考图宽大饱满柔雾橘红大鼻头（饱满延伸至宽颊边缘，柔雾过渡到清透奶油明黄）
        vec3 snoutBase = vec3(0.996, 0.628, 0.048);
        vec3 snoutMid = vec3(1.000, 0.672, 0.105);
        vec3 snoutShade = vec3(0.945, 0.455, 0.018);
        vec3 snoutHi = vec3(1.000, 0.768, 0.225);
        vec3 snoutRim = vec3(0.918, 0.475, 0.040);
        vec3 snoutLit = shadeVinyl(snoutBase, snoutShade, snoutHi, snoutRim, ndl, ndv, 0.14);
        vec3 snoutMidLit = shadeVinyl(snoutMid, mix(${FUR_SHADE}, snoutShade, 0.56), snoutHi, snoutRim, ndl, ndv, 0.14);

        // 像素反推标定：中心 y=-0.15，上半径 0.392（顶缘紧贴眼下、上部收窄），下半径 0.50（包裹下巴底面），
        // 横向 0.70 → 0.66，两颊外缘留出约 0.075 宽的奶油黄颊边（与参考图一致）
        float frontFade = smoothstep(-0.26, 0.16, vLocalPos.z);
        float snoutRx = mix(0.665, 0.630, smoothstep(-0.15, -0.35, vLocalPos.y)) + 0.14 * smoothstep(-0.38, -0.54, vLocalPos.y) - 0.07 * smoothstep(0.02, 0.20, vLocalPos.y);
        float snoutRy = vLocalPos.y < -0.15 ? 0.520 : 0.425;
        vec2 sp = (vLocalPos.xy - vec2(0.0, -0.15)) / vec2(snoutRx, snoutRy);
        float dSnout = length(sp);
        float haloMask = (1.0 - smoothstep(0.84, 1.01, dSnout)) * frontFade;
        float coreMask = (1.0 - smoothstep(0.66, 0.93, dSnout)) * frontFade;
        // 参考图鼻头上半更金亮、下巴收口处更深
        float topGlow = smoothstep(-0.12, 0.16, vLocalPos.y);
        snoutLit = mix(snoutLit, snoutMidLit, topGlow * 0.36);
        // 下巴底面：参考图里橘色在下巴底部柔和收淡、与胸口自然衔接，无深色硬边
        vec3 col = mix(furCol, snoutMidLit, haloMask * 0.94);
        col = mix(col, snoutLit, coreMask * 0.99);
        float chinUnder = smoothstep(-0.36, -0.52, vLocalPos.y) * (1.0 - smoothstep(0.20, 0.75, ndv));
        col = mix(col, mix(snoutMidLit, furCol, 0.30), chinUnder * 0.55);

        // 2. 头顶小橘子柔和接触阴影 + 密码捂眼时小胖手投在眼周的轻柔层次影（避免黄手与黄额头视觉糊成一片）
        float tanDist = length(vLocalPos.xz) / 0.22;
        float tanAO = smoothstep(0.38, 0.52, vLocalPos.y) * (1.0 - smoothstep(0.55, 1.25, tanDist));
        col = mix(col, vec3(0.92, 0.72, 0.18), tanAO * 0.26);

        if (uShield > 0.01 && vLocalPos.z > 0.18) {
          float ax = abs(vLocalPos.x);
          vec2 pawShP = (vec2(ax, vLocalPos.y) - vec2(0.30, 0.22)) / vec2(0.20, 0.36);
          float pawAO = (1.0 - smoothstep(0.45, 1.15, length(pawShP)))
            * smoothstep(0.18, 0.40, vLocalPos.z)
            * uShield;
          col = mix(col, vec3(0.84, 0.56, 0.14), pawAO * 0.30);
        }

        // 3. 四款原版实测嘴型：1.6.4 微笑 / U型兜底大笑 / 斜嘴角露白牙 / 波浪豆子惊讶嘴
        float mouthFront = smoothstep(0.30, 0.46, vLocalPos.z);
        if (mouthFront > 0.001 && vLocalPos.y < 0.14) {
          vec3 mouthInk = vec3(0.22, 0.09, 0.02);
          float openAmt = max(uLaugh, max(uCheeky, uShock));
          float smileFade = 1.0 - smoothstep(0.02, 0.24, openAmt);
          if (smileFade > 0.001) {
            // 1:1 对齐参考图纤细深弧甜美微笑曲线（加实笔触宽度，0.5x 桌面缩放下依旧干脆清晰不断线）
            float mx = vLocalPos.x / 0.184;
            float curveY = -0.186 - 0.060 * (1.0 - clamp(mx * mx, 0.0, 1.0)) + 0.010 * smoothstep(0.75, 1.0, abs(mx));
            float thick = mix(0.0048, 0.0024, smoothstep(0.35, 1.0, abs(mx)));
            float dSmile = min(thick - abs(vLocalPos.y - curveY), (1.0 - abs(mx)) * 0.06);
            col = mix(col, vec3(0.26, 0.10, 0.06), aa(dSmile) * mouthFront * smileFade);
          }
          if (uShock > 0.22 && uLaugh < 0.35 && uCheeky < 0.35) {
            // Ref 4 实测波浪皱眉豆子惊讶嘴 + 右上微露齿
            float ms = mix(0.38, 1.0, smoothstep(0.22, 0.75, uShock));
            float shockAlpha = smoothstep(0.22, 0.48, uShock) * (1.0 - smoothstep(0.20, 0.35, max(uLaugh, uCheeky)));
            vec2 spM = (vLocalPos.xy - vec2(0.0, -0.185)) / vec2(0.215 * ms, 0.105 * ms);
            float waveTop = 0.55 + 0.28 * spM.x - 0.85 * spM.x * spM.x;
            float waveBot = -0.42 + 0.20 * cos(spM.x * 3.14159) + 0.22 * pow(spM.x, 4.0);
            float dShock = smin(
              smin((waveTop - spM.y) * 0.22, (spM.y - waveBot) * 0.22, 0.03),
              (1.0 - spM.x * spM.x) * 0.25,
              0.035
            );
            float shockMask = aa(dShock) * mouthFront * step(abs(spM.x), 1.2) * step(abs(spM.y), 1.4);
            vec3 sCol = mouthInk;
            float xtS = clamp((spM.x - 0.165) / 0.415, -1.0, 1.0);
            float sToothBot = waveTop - 0.30 * sqrt(max(0.0, 1.0 - xtS * xtS));
            float dSTooth = (spM.y - sToothBot) * 0.24;
            sCol = mix(sCol, vec3(0.95, 0.96, 0.98), aa(dSTooth) * step(-0.25, spM.x) * step(spM.x, 0.58));
            col = mix(col, sCol, shockMask * shockAlpha);
          } else if (uCheeky > 0.02 && uLaugh < 0.35) {
            // Ref 3 实测斜翘俏皮笑嘴：右嘴角上扬 + 弧形小白上牙 + 暖棕粉舌
            float ms = mix(0.45, 1.0, smoothstep(0.02, 0.32, uCheeky));
            float cAlpha = smoothstep(0.02, 0.26, uCheeky) * (1.0 - smoothstep(0.20, 0.35, uLaugh));
            vec2 dxy = vLocalPos.xy - vec2(0.015, -0.155);
            float ca = 0.9872;
            float sa = -0.1593;
            vec2 cp = vec2(dxy.x * ca - dxy.y * sa, dxy.x * sa + dxy.y * ca) / vec2(0.235 * ms, 0.115 * ms);
            float topLip = -0.02 + 0.32 * cp.x * cp.x;
            float botLip = -0.92 + 1.22 * cp.x * cp.x;
            float dCheeky = smin(
              smin((topLip - cp.y) * 0.22, (cp.y - botLip) * 0.22, 0.025),
              (1.0 - cp.x * cp.x) * 0.22,
              0.025
            );
            float cMask = aa(dCheeky) * mouthFront * step(abs(cp.x), 1.2) * step(abs(cp.y), 1.4);
            vec3 cCol = mouthInk;
            float dCTongue = (1.0 - length((cp - vec2(0.0, -0.82)) / vec2(0.58, 0.38))) * 0.22;
            cCol = mix(cCol, vec3(0.48, 0.20, 0.16), aa(dCTongue));
            float xtC = clamp(cp.x / 0.56, -1.0, 1.0);
            float cToothBot = topLip - 0.28 * sqrt(max(0.0, 1.0 - xtC * xtC));
            float dCTooth = min((cp.y - cToothBot) * 0.26, (topLip + 0.04 - cp.y) * 0.26);
            cCol = mix(cCol, vec3(0.97, 0.97, 0.98), aa(dCTooth) * step(abs(cp.x), 0.56));
            col = mix(col, cCol, cMask * cAlpha);
          } else if (uLaugh > 0.02) {
            // Ref 2 实测圆厚 U 型大笑：上唇略高 + 圆底U碗 + 居中雪白弧形上牙 + 珊瑚粉舌
            float ms = mix(0.42, 1.0, smoothstep(0.02, 0.32, uLaugh));
            float lAlpha = smoothstep(0.02, 0.26, uLaugh);
            vec2 mp = (vLocalPos.xy - vec2(0.0, -0.035)) / vec2(0.255 * ms, 0.235 * ms);
            float dBowl = (1.0 - length(vec2(mp.x, mp.y / 0.96))) * 0.24;
            float topLip = 0.05 - 0.14 * mp.x * mp.x;
            float dTop = (topLip - mp.y) * 0.24;
            float dMouth = smin(dBowl, dTop, 0.025);
            float mouthMask = aa(dMouth) * mouthFront * step(abs(mp.x), 1.2) * step(abs(mp.y), 1.25);

            vec3 innerCol = mouthInk;
            float dTongue = (1.0 - length((mp - vec2(0.0, -0.78)) / vec2(0.62, 0.36))) * 0.22;
            innerCol = mix(innerCol, vec3(0.68, 0.34, 0.28), aa(dTongue));

            float xTooth = clamp(mp.x / 0.42, -1.0, 1.0);
            float toothBot = topLip - 0.23 * sqrt(max(0.0, 1.0 - xTooth * xTooth));
            float dTooth = min((mp.y - toothBot) * 0.26, (topLip + 0.04 - mp.y) * 0.26);
            innerCol = mix(innerCol, vec3(0.98, 0.98, 0.99), aa(dTooth) * step(abs(mp.x), 0.43));

            col = mix(col, innerCol, mouthMask * lAlpha);
          }
        }

        gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createCapyEyeMaterial(side) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSide: { value: side },
      uLightDir: { value: CAPY_LIGHT_DIR() },
      uLook: { value: new THREE.Vector2(0, 0) },
      uLid: { value: 0 },
      uHappy: { value: 0 },
      uZen: { value: 0 },
      uShock: { value: 0 },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      void main() {
        vLocal = position;
        vNormalView = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uSide;
      uniform vec3 uLightDir;
      uniform vec2 uLook;
      uniform float uLid;
      uniform float uHappy;
      uniform float uZen;
      uniform float uShock;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      ${CAPY_GLSL_COMMON}

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float ndv = max(dot(n, v), 0.0);

        vec3 furCol = shadeVinyl(${FUR_BASE}, ${FUR_SHADE}, ${FUR_HI}, ${FUR_RIM}, ndl, ndv, 0.20);
        vec2 ep = vLocal.xy;

        // 1:1 对齐参考图：清澈雾天蓝虹膜环 + 饱满深黑瞳孔 + 单颗干净白高光 + 轻柔上眼眶细边
        float sk = clamp(uShock, 0.0, 1.0);
        float inwardDamp = (uLook.x * uSide < 0.0) ? 0.48 : 1.0;
        vec2 lookShift = vec2(clamp(uLook.x * inwardDamp, -0.23, 0.23), clamp(uLook.y * 0.6, -0.10, 0.05));
        // 眼球网格整体斜置（上端朝鼻梁），es 为屏幕正向坐标，用于高光/眼皮/笑眼弧线保持水平
        float tilt = -uSide * ${EYE_TILT.toFixed(3)};
        float ct = cos(tilt), st = sin(tilt);
        vec2 es = vec2(ct * ep.x - st * ep.y, st * ep.x + ct * ep.y);
        // Candidate E1: 柔和暖棕上眼线 + 清透暖白眼白 + 明亮天蓝虹膜（彻底消除下眼眶黑眼圈）
        vec2 ic = mix(vec2(-uSide * 0.26, -0.075), vec2(-uSide * 0.10, 0.02), sk) + lookShift;
        vec2 ip = ep - ic;
        float rIris = length(ip);
        vec2 pc = ic + vec2(-uSide * 0.065, 0.00);
        vec2 pp = ep - pc;
        float rPupil = length(pp * vec2(1.0, 0.86));

        vec3 eyeCol = mix(vec3(0.996, 0.992, 0.984), vec3(0.935, 0.912, 0.872), smoothstep(0.38, 0.95, es.y) * 0.40);
        float irisR = mix(0.77, 0.63, sk);
        float pupilR = mix(0.59, 0.45, sk);

        float irisMask = aa(irisR - rIris);
        // 清澈矢车菊蓝虹膜：外侧亮蓝月牙 + 柔和收边（避免与下眼缘叠加成灰暗阴影）
        float outerSide = clamp(dot(normalize(ip + vec2(1e-4)), vec2(uSide, 0.15)) * 0.5 + 0.5, 0.0, 1.0);
        vec3 irisCol = mix(vec3(0.32, 0.50, 0.77), vec3(0.54, 0.74, 0.94), smoothstep(0.42, 0.94, outerSide));
        irisCol = mix(irisCol, vec3(0.24, 0.39, 0.64), smoothstep(irisR - 0.10, irisR, rIris) * 0.26);
        eyeCol = mix(eyeCol, irisCol, irisMask);

        float pupilMask = aa(pupilR - rPupil);
        eyeCol = mix(eyeCol, vec3(0.01, 0.015, 0.03), pupilMask);

        // 单颗圆润纯白高光（屏幕右上方，更清透通亮）
        vec2 hiOff = vec2(ct * 0.24 + st * 0.27, -st * 0.24 + ct * 0.27);
        float g1 = aa(0.184 - length(pp - hiOff * (pupilR / 0.60)));
        eyeCol = mix(eyeCol, vec3(1.0), g1);

        // 柔和暖棕上眼线（仅限上半眼弧 es.y > 0.06，下半眼缘绝对为 0.0 零黑眼圈，仅做极轻暖奶油过渡）
        float rimDist = length(ep);
        float upperArc = smoothstep(0.06, 0.44, es.y);
        eyeCol = mix(eyeCol, vec3(0.46, 0.30, 0.16), smoothstep(0.905, 0.975, rimDist) * 0.62 * upperArc);
        float lowerSoft = smoothstep(0.94, 0.995, rimDist) * (1.0 - upperArc);
        eyeCol = mix(eyeCol, vec3(0.992, 0.955, 0.805), lowerSoft * 0.28);

        // 3D 上眼皮顺滑遮盖（眨眼 / 睡眠 / 禅意半眯）与闭合笑眼/睡眠弧线平滑叠化（零跳变）
        float lidProg = clamp(uLid / 0.82, 0.0, 1.0);
        float lidLevel = mix(1.08, -1.08, lidProg) - 0.12 * es.x * es.x * uLid;
        float zenLevel = mix(1.12, 0.08, clamp(uZen, 0.0, 1.0));
        float activeLid = min(lidLevel, zenLevel);
        float lidMask = 1.0 - aa(activeLid - es.y);
        // 眼皮按头部平均受光着色（不跟随眼球凸面法线），闭眼时不再浮出一圈“镜片”轮廓
        vec3 lidFur = shadeVinyl(${FUR_BASE}, ${FUR_SHADE}, ${FUR_HI}, ${FUR_RIM}, mix(ndl, 0.60, 0.85), mix(ndv, 0.90, 0.85), 0.20);
        vec3 col = mix(eyeCol, lidFur, lidMask);

        float creaseFade = smoothstep(0.06, 0.18, max(uZen, uLid)) * (1.0 - smoothstep(0.74, 0.86, uLid));
        if (creaseFade > 0.001) {
          float creaseLine = exp(-pow((es.y - activeLid) / 0.045, 2.0)) * smoothstep(0.88, 0.60, abs(es.x));
          col = mix(col, vec3(0.24, 0.13, 0.06), creaseLine * creaseFade * 0.88);
        }

        float sleepArcAmt = smoothstep(0.76, 0.92, uLid);
        float happyArcAmt = smoothstep(0.35, 0.68, uHappy);
        float closedOverlay = max(sleepArcAmt, happyArcAmt);
        if (closedOverlay > 0.001) {
          float sleepArcY = 0.06 + 0.30 * es.x * es.x;
          float happyArcY = 0.30 - 0.44 * es.x * es.x;
          float arcY = mix(sleepArcY, happyArcY, happyArcAmt / max(closedOverlay, 1e-4));
          float dArc = min(0.082 - abs(es.y - arcY), 0.62 - abs(es.x));
          vec3 closedCol = mix(lidFur, vec3(0.24, 0.13, 0.06), aa(dArc) * step(0.0, vLocal.z));
          col = mix(col, closedCol, closedOverlay);
        }

        gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createCapyEarMaterial(side) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSide: { value: side },
      uLightDir: { value: CAPY_LIGHT_DIR() },
    },
    vertexShader: `
      varying vec3 vLocal;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vLocal = position;
        vNormalView = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uSide;
      uniform vec3 uLightDir;
      varying vec3 vLocal;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      ${CAPY_GLSL_COMMON}
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float ndv = max(dot(n, v), 0.0);
        vec3 col = shadeVinyl(${FUR_BASE}, ${FUR_SHADE}, ${FUR_HI}, ${FUR_RIM}, ndl, ndv, 0.20);
        if (vLocal.z > -0.01) {
          vec2 p = (vLocal.xy - vec2(-uSide * 0.006, -0.030)) / vec2(0.066, 0.096);
          float inner = (1.0 - smoothstep(0.10, 1.00, length(p))) * smoothstep(-0.02, 0.016, vLocal.z);
          col = mix(col, vec3(0.90, 0.62, 0.18), inner * 0.78);
          // 耳窝靠耳根处最深，耳廓外缘留一圈亮边
          float rimLight = smoothstep(0.75, 1.05, length(p)) * (1.0 - smoothstep(1.05, 1.35, length(p)));
          col = mix(col, vec3(1.0, 0.95, 0.52), rimLight * 0.28);
        }
        gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createCapyBodyMaterial(coverInk) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLightDir: { value: CAPY_LIGHT_DIR() },
      uRestCrease: { value: new THREE.Vector2(1.0, 1.0) },
      uTypeAmt: { value: 0.0 },
      uCoverInk: coverInk,
      uWaistPivot: { value: new THREE.Vector3(0, WAIST_PIVOT_Y, WAIST_PIVOT_Z) },
      uWaistQuat: { value: new THREE.Vector4(0, 0, 0, 1) },
      uPivotBindL: { value: new THREE.Vector3(-BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z) },
      uPivotBindR: { value: new THREE.Vector3(BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z) },
      uPivotCurrL: { value: new THREE.Vector3(-BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z) },
      uPivotCurrR: { value: new THREE.Vector3(BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z) },
      uDirBindL: { value: new THREE.Vector3(-BIND_DX, BIND_DY, BIND_DZ) },
      uDirBindR: { value: new THREE.Vector3(BIND_DX, BIND_DY, BIND_DZ) },
      uQuatL: { value: new THREE.Vector4(0, 0, 0, 1) },
      uQuatR: { value: new THREE.Vector4(0, 0, 0, 1) },
      uScaleL: { value: new THREE.Vector2(1, 1) },
      uScaleR: { value: new THREE.Vector2(1, 1) },
      uBendL: { value: new THREE.Vector3(0, 0, 0) },
      uBendR: { value: new THREE.Vector3(0, 0, 0) },
      uCubicW: { value: new THREE.Vector2(0, 0) },
      uC0L: { value: new THREE.Vector3(-BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z) },
      uC1L: { value: new THREE.Vector3(-BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z) },
      uC2L: { value: new THREE.Vector3(-BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z) },
      uC3L: { value: new THREE.Vector3(-BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z) },
      uC0R: { value: new THREE.Vector3(BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z) },
      uC1R: { value: new THREE.Vector3(BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z) },
      uC2R: { value: new THREE.Vector3(BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z) },
      uC3R: { value: new THREE.Vector3(BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z) },
    },
    vertexShader: `
      attribute float aWeightL;
      attribute float aWeightR;
      uniform vec3 uWaistPivot;
      uniform vec4 uWaistQuat;
      uniform vec3 uPivotBindL;
      uniform vec3 uPivotBindR;
      uniform vec3 uPivotCurrL;
      uniform vec3 uPivotCurrR;
      uniform vec3 uDirBindL;
      uniform vec3 uDirBindR;
      uniform vec4 uQuatL;
      uniform vec4 uQuatR;
      uniform vec2 uScaleL;
      uniform vec2 uScaleR;
      uniform vec3 uBendL;
      uniform vec3 uBendR;
      uniform vec2 uCubicW;
      uniform vec3 uC0L;
      uniform vec3 uC1L;
      uniform vec3 uC2L;
      uniform vec3 uC3L;
      uniform vec3 uC0R;
      uniform vec3 uC1R;
      uniform vec3 uC2R;
      uniform vec3 uC3R;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vBindPos;
      varying float vArmW;
      varying float vArmSide;
      varying vec3 vDeformedPos;
      varying vec3 vDeformedNor;
      varying float vArmProx;
      varying float vArmLift;

      vec3 qRotate(vec4 q, vec3 v) {
        return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
      }

      vec4 qMul(vec4 a, vec4 b) {
        return vec4(
          a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz),
          a.w * b.w - dot(a.xyz, b.xyz)
        );
      }

      vec4 qFromTo(vec3 a, vec3 b) {
        float d = clamp(dot(a, b), -0.9999, 1.0);
        vec3 c = cross(a, b);
        float s = sqrt(max(2.0 * (1.0 + d), 1e-6));
        vec4 q = normalize(vec4(c / s, s * 0.5));
        return q.w < 0.0 ? -q : q;
      }

      vec4 qSlerpId(vec4 q, float t) {
        float w = clamp(q.w, 0.0, 1.0);
        float halfAngle = acos(w);
        if (halfAngle < 1e-4) {
          return normalize(mix(vec4(0.0, 0.0, 0.0, 1.0), q, t));
        }
        float s0 = sin((1.0 - t) * halfAngle);
        float s1 = sin(t * halfAngle);
        float invSin = 1.0 / sin(halfAngle);
        return normalize(vec4(q.xyz * (s1 * invSin), (s0 + w * s1) * invSin));
      }

      vec3 evalCubic(vec3 c0, vec3 c1, vec3 c2, vec3 c3, float t) {
        float mt = 1.0 - t;
        return (mt * mt * mt) * c0
          + (3.0 * mt * mt * t) * c1
          + (3.0 * mt * t * t) * c2
          + (t * t * t) * c3;
      }

      vec3 evalCubicTang(vec3 c0, vec3 c1, vec3 c2, vec3 c3, float t) {
        float mt = 1.0 - t;
        vec3 d = (3.0 * mt * mt) * (c1 - c0)
          + (6.0 * mt * t) * (c2 - c1)
          + (3.0 * t * t) * (c3 - c2);
        return normalize(d + vec3(0.0, 1e-6, 0.0));
      }

      void deformArm(
        inout vec3 p,
        inout vec3 n,
        float w,
        vec3 pivBind,
        vec3 pivCurr,
        vec3 dirBind,
        vec4 qArm,
        vec2 sc,
        vec3 bendVec,
        vec3 c0,
        vec3 c1,
        vec3 c2,
        vec3 c3,
        float cubicW
      ) {
        if (w <= 1e-4) return;
        vec3 armDir = normalize(qRotate(qArm, dirBind));
        float liftW = smoothstep(0.0, 0.45, armDir.y);
        float sockZone = sin(clamp((w - 0.10) / 0.80, 0.0, 1.0) * 3.14159265);
        float pinchComp = 1.0 + 0.12 * liftW * sockZone;
        float sy = mix(1.0, sc.y, smoothstep(0.30, 0.92, w));
        float sx = mix(1.0, sc.x, smoothstep(0.30, 0.92, w)) * pinchComp;
        vec3 rel = p - pivBind;
        float proj = dot(rel, dirBind);
        vec3 axial = dirBind * proj;
        vec3 radial = rel - axial;

        if (cubicW > 0.001) {
          // 一体成型原生三次贝塞尔柔和弯臂（肩根零扯断、零外贴零件，圆润长出手臂自然抱脸捂眼或搭上小鼠标）
          vec3 t0 = evalCubicTang(c0, c1, c2, c3, 0.0);
          vec4 q0 = qFromTo(dirBind, t0);
          vec4 qw0 = qSlerpId(q0, w);
          vec3 pCub;
          vec3 nCub;
          if (proj > 0.0) {
            float projBase = min(proj, ${BIND_ARM_SEG.toFixed(3)});
            float projCap = max(proj - ${BIND_ARM_SEG.toFixed(3)}, 0.0);
            float tArm = clamp(projBase / ${BIND_ARM_SEG.toFixed(3)}, 0.0, 1.0);
            vec3 center = evalCubic(c0, c1, c2, c3, tArm);
            vec3 tMid = evalCubicTang(c0, c1, c2, c3, tArm * 0.5);
            vec3 tEnd = evalCubicTang(c0, c1, c2, c3, tArm);
            vec4 qT = qMul(qFromTo(tMid, tEnd), qFromTo(t0, tMid));
            if (qT.w < 0.0) qT = -qT;
            float cw = smoothstep(0.16, 0.84, w);
            vec3 cStart = mix(pivBind, c0, w) + qRotate(qw0, dirBind * projBase);
            vec3 cPos = mix(cStart, center, cw);
            vec4 qRad = qMul(qSlerpId(qT, cw), qw0);
            pCub = cPos + qRotate(qRad, radial * sx + dirBind * projCap);
            nCub = normalize(qRotate(qRad, n));
          } else {
            pCub = mix(pivBind, c0, w) + qRotate(qw0, axial + radial * sx);
            nCub = normalize(qRotate(qw0, n));
          }
          if (cubicW >= 0.999) {
            p = pCub;
            n = nCub;
            return;
          }
          // 平滑过渡期间与常规姿态插值，杜绝进出捂眼/握鼠瞬间跳变
          vec4 qv = qSlerpId(qArm, w);
          float axialScale = proj > 0.0 ? sy : 1.0;
          vec3 pStd = mix(pivBind, pivCurr, w) + qRotate(qv, axial * axialScale + radial * sx);
          vec3 nStd = normalize(qRotate(qv, n));
          p = mix(pStd, pCub, cubicW);
          n = normalize(mix(nStd, nCub, cubicW));
          return;
        }

        vec4 qv = qSlerpId(qArm, w);
        float axialScale = proj > 0.0 ? sy : 1.0;

        float nProj = dot(n, dirBind);
        vec3 nAxial = dirBind * (nProj / max(axialScale, 0.2));
        vec3 nRadial = (n - dirBind * nProj) / max(sx, 0.2);
        vec3 nRot = qRotate(qv, normalize(nAxial + nRadial));

        float bw = smoothstep(0.22, 0.68, w);
        if (bw > 1e-4 && dot(bendVec, bendVec) > 1e-7 && proj > 0.0) {
          vec3 axisDir = normalize(qRotate(qv, dirBind));
          float projBase = min(proj, ${BIND_ARM_SEG.toFixed(3)});
          float projCap = max(proj - ${BIND_ARM_SEG.toFixed(3)}, 0.0);
          float tArm = clamp(projBase / ${BIND_ARM_SEG.toFixed(3)}, 0.0, 1.0);
          vec3 bend = bendVec * bw;
          vec3 bendOff = (4.0 * tArm * (1.0 - tArm)) * bend;
          vec3 tang = normalize(axisDir * (${BIND_ARM_SEG.toFixed(3)} * sy) + (4.0 * (1.0 - 2.0 * tArm)) * bend);
          vec4 qBend = qFromTo(axisDir, tang);
          vec3 centerStraight = mix(pivBind, pivCurr, w) + axisDir * (projBase * axialScale);
          vec3 radPlusCap = qRotate(qv, radial * sx + dirBind * (projCap * axialScale));
          p = centerStraight + bendOff + qRotate(qBend, radPlusCap);
          n = normalize(qRotate(qBend, nRot));
        } else {
          vec3 scaledRel = axial * axialScale + radial * sx;
          p = mix(pivBind, pivCurr, w) + qRotate(qv, scaledRel);
          p.y += 0.012 * liftW * sockZone * smoothstep(-0.02, 0.08, radial.y);
          n = nRot;
        }
      }

      float armContact(vec3 p, vec3 piv, vec4 q, vec3 dirBind, vec2 sc) {
        // 当前姿态下手臂轴线（含胖手延伸）对躯干/短裤的接触遮蔽，用于臂侧软阴影与手腰夹线
        vec3 dir = normalize(qRotate(q, dirBind));
        vec3 a = piv + dir * 0.10;
        vec3 b = piv + dir * (${BIND_ARM_SEG.toFixed(3)} * sc.y + 0.13);
        vec3 ab = b - a;
        float h = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-5), 0.0, 1.0);
        float d = length(p - (a + ab * h));
        float r = mix(0.110, 0.122, h);
        return 1.0 - smoothstep(r - 0.004, r + 0.085, d);
      }

      void main() {
        vBindPos = position;
        vArmW = clamp(aWeightL + aWeightR, 0.0, 1.0);
        vArmSide = aWeightR - aWeightL;
        vec3 p = position;
        vec3 n = normalize(normal);
        deformArm(p, n, aWeightL, uPivotBindL, uPivotCurrL, uDirBindL, uQuatL, uScaleL, uBendL, uC0L, uC1L, uC2L, uC3L, uCubicW.x);
        deformArm(p, n, aWeightR, uPivotBindR, uPivotCurrR, uDirBindR, uQuatR, uScaleR, uBendR, uC0R, uC1R, uC2R, uC3R, uCubicW.y);
        vDeformedPos = p;
        vDeformedNor = n;
        float liftL = smoothstep(-0.15, 0.25, normalize(qRotate(uQuatL, uDirBindL)).y);
        float liftR = smoothstep(-0.15, 0.25, normalize(qRotate(uQuatR, uDirBindR)).y);
        float proxL = armContact(p, uPivotCurrL, uQuatL, uDirBindL, uScaleL) * (1.0 - smoothstep(0.05, 0.35, aWeightL)) * (1.0 - uCubicW.x) * (1.0 - liftL);
        float proxR = armContact(p, uPivotCurrR, uQuatR, uDirBindR, uScaleR) * (1.0 - smoothstep(0.05, 0.35, aWeightR)) * (1.0 - uCubicW.y) * (1.0 - liftR);
        vArmProx = max(proxL, proxR);
        vArmLift = mix(liftL, liftR, smoothstep(-0.08, 0.08, position.x));
        float waistW = mix(smoothstep(-0.22, 0.20, vBindPos.y), 1.0, vArmW);
        if (waistW > 1e-4) {
          vec4 qw = qSlerpId(uWaistQuat, waistW);
          p = uWaistPivot + qRotate(qw, p - uWaistPivot);
          n = normalize(qRotate(qw, n));
        }
        vNormalView = normalize(normalMatrix * n);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uLightDir;
      uniform vec2 uRestCrease;
      uniform float uTypeAmt;
      uniform float uCoverInk;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vBindPos;
      varying float vArmW;
      varying float vArmSide;
      varying vec3 vDeformedPos;
      varying vec3 vDeformedNor;
      varying float vArmProx;
      varying float vArmLift;
      ${CAPY_GLSL_COMMON}
      void main() {
        vec3 n = normalize(vNormalView);
        // 大幅抬臂时肩窝蒙皮可能翻出背面：背面按内凹褶皱着色，杜绝露出背景的“破洞”
        float backFace = gl_FrontFacing ? 0.0 : 1.0;
        if (backFace > 0.5) n = -n;
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float ndv = max(dot(n, v), 0.0);

        vec3 furCol = shadeVinyl(${FUR_BASE}, ${FUR_SHADE}, ${FUR_HI}, ${FUR_RIM}, ndl, ndv, 0.20);
        // 短裤为柔光哑光面料：受光对法线不敏感（裤臀与裤腿交界零明暗断层，正面一整块均匀陶土橘）
        vec3 shortsCol = shadeVinyl(${SHORTS_BASE}, ${SHORTS_SHADE}, ${SHORTS_HI}, ${SHORTS_RIM}, mix(ndl, 0.50, 0.62), ndv, 0.16);

        // 1:1 对齐参考图低腰舒展大黄肚比例：腰线位于 y≈75%~76%，两端微扬中部极轻柔平弧（零前口袋斜线）
        float waistY = -0.106 + 0.008 * cos(vBindPos.x * 2.1) * smoothstep(-0.10, 0.34, vBindPos.z);
        float fw = fwidth(vBindPos.y) + 0.006;
        float isShorts = (1.0 - smoothstep(waistY - fw, waistY + fw, vBindPos.y))
          * (1.0 - smoothstep(0.20, 0.45, vArmW));
        vec3 col = mix(furCol, shortsCol, isShorts);

        // 裤腰微压紧贴边（干净清晰不模糊）
        float waistSeam = exp(-pow((vBindPos.y - (waistY - 0.003)) / 0.005, 2.0)) * (1.0 - smoothstep(0.20, 0.45, vArmW));
        col = mix(col, ${SHORTS_SEAM}, waistSeam * 0.36);
        // 参考图：裤腰下沿一道柔亮翻边 + 其下浅浅收影；正面中缝一道极淡的竖向布褶
        float bandHi = exp(-pow((vBindPos.y - (waistY - 0.030)) / 0.014, 2.0)) * isShorts;
        float bandLo = exp(-pow((vBindPos.y - (waistY - 0.058)) / 0.014, 2.0)) * isShorts;
        col = mix(col, ${SHORTS_HI}, bandHi * 0.30 * smoothstep(0.0, 0.25, vBindPos.z));
        col = mix(col, ${SHORTS_SHADE}, bandLo * 0.16 * smoothstep(0.0, 0.25, vBindPos.z));
        float centerFold = exp(-pow(vBindPos.x / 0.035, 2.0)) * smoothstep(-0.20, -0.36, vBindPos.y) * isShorts * smoothstep(0.05, 0.25, vBindPos.z);
        col = mix(col, ${SHORTS_SHADE}, centerFold * 0.22);

        // 背面短裤居中缝线
        if (vBindPos.z < -0.14 && vBindPos.y < waistY - 0.02 && vBindPos.y > -0.48 && vArmW < 0.35) {
          float backSeam = exp(-pow(vBindPos.x / 0.007, 2.0)) * smoothstep(-0.14, -0.28, vBindPos.z);
          col = mix(col, ${SHORTS_SEAM}, backSeam * 0.30);
        }

        // 柔润暖蜂蜜下颌投影（还原参考图下巴在胸口投下的柔软暖橘影）
        float chinAO = smoothstep(0.04, 0.42, vBindPos.y + 0.20 * vBindPos.x)
          * smoothstep(-0.15, 0.38, vBindPos.z)
          * (1.0 - smoothstep(0.35, 0.70, vArmW));
        col = mix(col, vec3(0.950, 0.705, 0.245), chinAO * 0.40);

        // 参考图胸口：大头在左上方投下一道柔和斜影（左高右低的分界），右下方肚皮受光更亮
        float frontBody = (1.0 - isShorts) * (1.0 - smoothstep(0.35, 0.80, vArmW)) * smoothstep(-0.10, 0.22, vBindPos.z);
        float headShade = smoothstep(-0.05, 0.05, vBindPos.y - (0.165 + 0.31 * vBindPos.x)) * frontBody;
        col = mix(col, vec3(0.915, 0.760, 0.300), headShade * 0.62);
        col = mix(col, vec3(1.000, 0.955, 0.470), (1.0 - headShade) * frontBody * smoothstep(-0.12, 0.08, vBindPos.y) * 0.60);

        float sideRest = vBindPos.x < 0.0 ? uRestCrease.x : uRestCrease.y;
        // 1:1 复刻参考图：手臂是独立圆柱体量贴在身侧——臂内侧柔和转暗、紧贴处一条细暖棕接触线、
        // 身体/短裤被手臂遮挡处落下柔软暖橘接触阴影（随手臂实时姿态计算，打字/握鼠/欢呼全姿态通用）
        float sideFall = 1.0 - smoothstep(0.10, 0.72, ndv);
        vec3 sideTint = mix(vec3(0.935, 0.770, 0.300), vec3(0.800, 0.360, 0.120), isShorts);
        col = mix(col, sideTint, sideFall * mix(0.58, 0.42, isShorts));

        // 参考图手臂整体处于侧光暗面，比肚皮略深一档暖黄
        col = mix(col, vec3(0.945, 0.790, 0.320), smoothstep(0.55, 0.95, vArmW) * (1.0 - isShorts) * 0.30 * (1.0 - uCoverInk));
        float prox = clamp(vArmProx, 0.0, 1.0);
        vec3 contactFur = vec3(0.900, 0.640, 0.210);
        vec3 contactShorts = vec3(0.660, 0.275, 0.085);
        col = mix(col, mix(contactFur, contactShorts, isShorts), pow(prox, 1.35) * 0.62);
        // 紧贴最深处的细暖棕夹线（手与腰夹线）
        float tightLine = smoothstep(0.86, 0.985, prox) * smoothstep(0.14, 0.02, vDeformedPos.y);
        col = mix(col, mix(vec3(0.640, 0.390, 0.095), vec3(0.500, 0.190, 0.055), isShorts), tightLine * 0.55);

        // 腋窝根部柔和收暗（抬臂时随 vArmLift 柔隐，杜绝静态深棕折痕翻转到抬起的肩窝前侧造成断臂感）
        float armpitFold = 4.0 * vArmW * (1.0 - vArmW)
          * smoothstep(0.20, 0.06, vBindPos.y)
          * smoothstep(-0.14, 0.00, vBindPos.y)
          * (1.0 - clamp(vArmLift, 0.0, 1.0));
        col = mix(col, vec3(0.760, 0.500, 0.140), armpitFold * (1.0 - isShorts) * 0.50);

        // 手臂自身内侧圆柱转暗由 sideFall 统一提供（与手部材质一致，腕部零色差接缝）

        // 打字/握鼠时手臂边缘轻柔暖蜜分离影，避免臂身与肚皮糊成一片
        float bellyDepthAO = (1.0 - smoothstep(0.18, 0.55, vArmW))
          * (1.0 - isShorts)
          * smoothstep(-0.08, 0.24, vBindPos.y)
          * smoothstep(0.05, 0.40, vBindPos.z)
          * uTypeAmt;
        col = mix(col, vec3(0.920, 0.680, 0.235), bellyDepthAO * 0.22);

        float armRimSep = smoothstep(0.35, 0.85, vArmW) * pow(1.0 - ndv, 2.2) * max(uTypeAmt, sideRest * 0.20);
        col = mix(col, vec3(0.855, 0.565, 0.155), armRimSep * 0.25);
        col = coverOutline(col, ndv, uCoverInk * 0.68 * smoothstep(0.60, 0.94, vArmW));

        col = mix(col, col * vec3(0.86, 0.74, 0.55), backFace * 0.85);
        gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), 1.0);
        #include <colorspace_fragment>
      }
    `,
    side: THREE.DoubleSide,
  });
}

function createCapyLegMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLightDir: { value: CAPY_LIGHT_DIR() },
      uKneeBend: { value: 0.0 },
      uKneeCounterZ: { value: 0.0 },
      uLegMatrix: { value: new THREE.Matrix4() },
    },
    vertexShader: `
      attribute float legT;
      uniform float uKneeBend;
      uniform float uKneeCounterZ;
      uniform mat4 uLegMatrix;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vLegT;
      varying float vTorsoY;
      void main() {
        vLegT = legT;
        vec3 p = position;
        vec3 n = normalize(normal);
        float kw = smoothstep(0.30, 0.72, legT);
        if (kw > 1e-4 && (abs(uKneeBend) > 1e-4 || abs(uKneeCounterZ) > 1e-4)) {
          vec3 piv = vec3(0.0, -0.26, -0.07);
          vec3 rel = p - piv;
          float ax = uKneeBend * kw;
          float cx = cos(ax), sx = sin(ax);
          rel = vec3(rel.x, rel.y * cx - rel.z * sx, rel.y * sx + rel.z * cx);
          n = vec3(n.x, n.y * cx - n.z * sx, n.y * sx + n.z * cx);

          float az = uKneeCounterZ * kw;
          float cz = cos(az), sz = sin(az);
          rel = vec3(rel.x * cz - rel.y * sz, rel.x * sz + rel.y * cz, rel.z);
          n = vec3(n.x * cz - n.y * sz, n.x * sz + n.y * cz, n.z);

          p = piv + rel;
          n = normalize(n);
        }
        vTorsoY = (uLegMatrix * vec4(p, 1.0)).y;
        vNormalView = normalize(normalMatrix * n);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uLightDir;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vLegT;
      varying float vTorsoY;
      ${CAPY_GLSL_COMMON}
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float ndv = max(dot(n, v), 0.0);

        vec3 furCol = shadeVinyl(${FUR_BASE}, ${FUR_SHADE}, ${FUR_HI}, ${FUR_RIM}, ndl, ndv, 0.20);
        // 短裤为柔光哑光面料：受光对法线不敏感（裤臀与裤腿交界零明暗断层，正面一整块均匀陶土橘）
        vec3 shortsCol = shadeVinyl(${SHORTS_BASE}, ${SHORTS_SHADE}, ${SHORTS_HI}, ${SHORTS_RIM}, mix(ndl, 0.50, 0.62), ndv, 0.16);

        // 对齐参考图短裤脚收口高度（93.6% 裤脚位置，露出短胖敦实小黄脚与柔和裤口阴影）
        float w = fwidth(vLegT) + 0.010;
        float inShorts = 1.0 - smoothstep(0.685 - w, 0.685 + w, vLegT);
        // 踢腿/蹲坐时胯顶若探出躯干腰线以上，按躯干腰线着色为毛色，避免橘色锯齿穿插到黄肚皮上
        inShorts *= 1.0 - smoothstep(-0.112, -0.096, vTorsoY);
        float underShadow = smoothstep(0.675, 0.720, vLegT) * (1.0 - smoothstep(0.82, 0.90, vLegT));
        furCol = mix(furCol, vec3(0.905, 0.675, 0.220), underShadow * 0.52);
        // 小黄脚侧面暖金暗面（与手臂/身体一致的侧光衰减）
        furCol = mix(furCol, vec3(0.935, 0.760, 0.290), (1.0 - smoothstep(0.10, 0.72, ndv)) * 0.55 + 0.12);

        vec3 col = mix(furCol, shortsCol, inShorts);
        float cuffLine = exp(-pow((vLegT - 0.685) / 0.011, 2.0));
        col = mix(col, ${SHORTS_SEAM}, cuffLine * 0.28);

        gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createCapyHandMaterial(coverInk) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLightDir: { value: CAPY_LIGHT_DIR() },
      uCoverInk: coverInk,
    },
    vertexShader: `
      attribute float aCrease;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vCrease;
      void main() {
        vCrease = aCrease;
        vNormalView = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uLightDir;
      uniform float uCoverInk;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vCrease;
      ${CAPY_GLSL_COMMON}
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float ndv = max(dot(n, v), 0.0);
        vec3 col = shadeVinyl(${FUR_BASE}, ${FUR_SHADE}, ${FUR_HI}, ${FUR_RIM}, ndl, ndv, 0.20);
        col = mix(col, vec3(0.500, 0.235, 0.035), clamp(vCrease, 0.0, 1.0) * (1.0 - uCoverInk * 0.60) * 0.86);
        float sideFall = 1.0 - smoothstep(0.10, 0.72, ndv);
        col = mix(col, vec3(0.935, 0.770, 0.300), sideFall * 0.58 * (1.0 - uCoverInk));
        col = mix(col, vec3(0.945, 0.790, 0.320), 0.30 * (1.0 - uCoverInk));
        // 掌底/指尖朝下的面柔和转为暖橘黄（参考图胖手底部的立体暗面）
        col = mix(col, vec3(0.925, 0.665, 0.215), smoothstep(-0.10, -0.75, n.y) * 0.50 * (1.0 - uCoverInk));
        float handContour = pow(1.0 - ndv, 2.2) * 0.12;
        col = mix(col, vec3(0.865, 0.585, 0.165), handContour);
        col = coverOutline(col, ndv, uCoverInk);
        gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

/* ==================== 保留原版纯正全凸梨形正面轮廓 + 精修 3/4 侧视饱满颅顶与宽钝圆吻 ==================== */

function evalCapyHeadPoint(ux, uy, uz) {
  // 100% 锁定 1.6.4 正面梨形轮廓，仅对 3/4 侧视轻微圆润颅顶并把嘴尖改圆钝
  const fSnout = smooth(0.15, 0.75, uz) * smooth(0.30, -0.10, uy);
  const p = mix(2.15, 2.42, fSnout);
  const q = mix(2.42, 2.58, smooth(0.20, -0.78, uy));
  const hz = (Math.abs(ux) ** p + Math.abs(uz) ** p) ** (1 / p);
  const s = (hz ** q + Math.abs(uy) ** q) ** (-1 / q);

  let wMul;
  if (uy >= -0.34) {
    const t = clamp((uy + 0.34) / 1.34, 0, 1);
    wMul = 0.606 + 0.394 * Math.pow(Math.cos(t * Math.PI * 0.5), 1.06);
  } else {
    const t = clamp((-0.34 - uy) / 0.66, 0, 1);
    wMul = 0.83 + 0.17 * Math.pow(Math.cos(t * Math.PI * 0.5), 0.80);
  }
  wMul *= 1 - 0.030 * Math.exp(-(((uy - 0.40) / 0.22) ** 2));
  const dMul = mix(0.96, 1.00, smooth(0.85, -0.15, uy));
  const topFlat = uy > 0.80 ? smooth(0.80, 1.0, uy) * 0.008 : 0;

  const x = ux * s * HEAD_RX * wMul;
  const y = uy * s * HEAD_RY - topFlat;
  const z = uz * s * HEAD_RZ * dMul
    + 0.082 * smooth(0.34, -0.04, uy) * smooth(-0.96, -0.50, uy) * Math.pow(Math.max(0, uz), 0.72);
  return [x, y, z];
}

export function evalCapybaraHeadPoint(ux, uy, uz) {
  return evalCapyHeadPoint(ux, uy, uz);
}

function createCapyHeadGeometry(wSeg = 72, hSeg = 56) {
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ux0 = pos.getX(i);
    const uy0 = pos.getY(i);
    const uz0 = pos.getZ(i);
    const len = Math.hypot(ux0, uy0, uz0) || 1;
    const [x, y, z] = evalCapyHeadPoint(ux0 / len, uy0 / len, uz0 / len);
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  weldSphereSeamNormals(geo, wSeg, hSeg);
  return geo;
}

function createCapyEarGeometry(wSeg = 20, hSeg = 16) {
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ux0 = pos.getX(i);
    const uy0 = pos.getY(i);
    const uz0 = pos.getZ(i);
    const len = Math.hypot(ux0, uy0, uz0) || 1;
    const ux = ux0 / len;
    const uy = uy0 / len;
    const uz = uz0 / len;
    // 1:1 复刻参考图饱满钝圆小豆瓣耳（q=2.65 圆润 U 型耳顶，绝无尖刺三角感）
    const rXZ = Math.hypot(ux, uz);
    const q = 2.60;
    const s = Math.pow(Math.pow(rXZ, q) + Math.pow(Math.abs(uy), q), -1 / q);
    // 参考图：宽厚耳根 → 圆钝收窄耳尖的小三角豆瓣耳
    const rx = mix(0.118, 0.092, smooth(-0.60, 0.95, uy));
    const rz = mix(0.054, 0.040, smooth(-0.55, 0.92, uy));
    const cup = uz > 0 ? Math.max(0, 1 - (ux * ux * 1.6 + Math.max(0, -uy) * 1.4 + uy * uy * 0.9)) : 0;
    pos.setXYZ(i, ux * s * rx, uy * s * 0.132, uz * s * rz - 0.042 * cup);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function createTangerineGeometry(wSeg = 26, hSeg = 20) {
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    const len = Math.hypot(ux, uy, uz) || 1;
    const nx = ux / len;
    const ny = uy / len;
    const nz = uz / len;
    const r = Math.hypot(nx, nz);
    const dimple = ny > 0.65 ? Math.exp(-((r / 0.28) ** 2)) * 0.016 : 0;
    // 1:1 对齐参考图宽润平底金橘（rx=0.196, 总高 0.228，自然稳坐高圆颅顶）
    const botFull = ny < 0 ? Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, r), 2.5)), 1 / 2.5) : ny;
    const effY = ny >= 0 ? ny * 0.146 - dimple : -botFull * 0.086;
    pos.setXYZ(i, nx * 0.196, effY, nz * 0.188);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function sminPoly(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * h * k * (1 / 6);
}

function smaxPoly(a, b, k) {
  return -sminPoly(-a, -b, k);
}

function evalTorsoSDF(x, y, z) {
  // 1:1 复刻参考图自然梨形胖身躯：上胸顺溜收窄零方肩，腹臀饱满宽润 0.598，depthT=0.382 与双裤管正面彻底无缝相切
  const lowT = smooth(0.14, -0.18, y);
  const vertScale = mix(0.560, 0.430, lowT);
  // 颈下两侧略微饱满（填平头肩交界的深 V 缺口），向下顺滑垂落成溜肩
  const widthT = (mix(0.488, 0.590, smooth(0.36, -0.12, y)) + 0.060 * smooth(0.28, 0.48, y)) * mix(1.0, 0.97, smooth(-0.14, -0.43, y));
  const depthT = mix(0.352, 0.382, smooth(0.42, -0.14, y));
  const ax = Math.abs(x) / widthT;
  const ay = Math.abs(y) / vertScale;
  const az = Math.abs(z) / depthT;
  const p = 2.35;
  // 下腹/裤臀用更方正的超椭圆：短裤正面一整块平顺到裆底，消除裤腿与裤臀交界的 U 形暗弧
  const q = mix(2.15, 5.40, lowT);
  const hz = (ax ** p + az ** p) ** (1 / p);
  const f = (hz ** q + ay ** q) ** (1 / q);
  const refScale = Math.min(widthT, depthT, vertScale);
  return (f - 1.0) * refScale;
}

export function evalCapybaraTorsoSDF(x, y, z) {
  return evalTorsoSDF(x, y, z);
}

function evalArmSDF(x, y, z, side) {
  const sx = side * BIND_SHOULDER_X;
  const sy = BIND_SHOULDER_Y;
  const sz = BIND_SHOULDER_Z;
  const dx = side * BIND_DX;
  const dy = BIND_DY;
  const dz = BIND_DZ;
  const px = x - sx;
  const py = y - sy;
  const pz = z - sz;
  const sAxial = px * dx + py * dy + pz * dz;
  const t = clamp(sAxial / BIND_ARM_SEG, 0, 1);
  const bowY = 0.010 * Math.sin(t * Math.PI);
  const cx = sx + dx * (t * BIND_ARM_SEG);
  const cy = sy + dy * (t * BIND_ARM_SEG) + bowY;
  const cz = sz + dz * (t * BIND_ARM_SEG);
  const zSquash = 1.0;
  const dist = Math.hypot(x - cx, y - cy, (z - cz) * zSquash);
  // 顺滑饱满肩根与前臂（根部 0.115 消除肩根倒锥与细颈，腕部保持 0.116 无缝衔接原生胖手）
  const r = mix(0.115, 0.116, smooth(0.10, 0.92, t));
  const dCap = dist - r;
  return smaxPoly(dCap, sAxial - (BIND_ARM_SEG + 0.018), 0.014);
}

export function evalCapybaraArmSDF(x, y, z, side) {
  return evalArmSDF(x, y, z, side);
}

function evalBodyBlendK(y) {
  // 肩顶大圆弧自然斜溜承接颊下 (0.200)，腋下跨约 2 个体素 (0.062) 彻底消除亚体素折脊与虚线腋缝
  return mix(0.062, 0.200, smooth(0.08, 0.32, y));
}

export function evalCapybaraBodyBlendK(y) {
  return evalBodyBlendK(y);
}

function evalBodySDF(x, y, z) {
  return sminPoly(
    evalTorsoSDF(x, y, z),
    Math.min(evalArmSDF(x, y, z, -1), evalArmSDF(x, y, z, 1)),
    evalBodyBlendK(y),
  );
}

function createCapyUpperBodyGeometry(isLow = false) {
  const nx = isLow ? 42 : 62;
  const ny = isLow ? 26 : 36;
  const nz = isLow ? 24 : 34;
  const minX = -1.16, maxX = 1.16;
  const minY = -0.52, maxY = 0.62;
  const minZ = -0.54, maxZ = 0.54;
  const stepX = (maxX - minX) / nx;
  const stepY = (maxY - minY) / ny;
  const stepZ = (maxZ - minZ) / nz;
  const strideY = nx + 1;
  const strideZ = (nx + 1) * (ny + 1);
  const field = new Float32Array((nx + 1) * (ny + 1) * (nz + 1));
  for (let iz = 0; iz <= nz; iz++) {
    const z = minZ + iz * stepZ;
    for (let iy = 0; iy <= ny; iy++) {
      const y = minY + iy * stepY;
      const base = iz * strideZ + iy * strideY;
      for (let ix = 0; ix <= nx; ix++) {
        field[base + ix] = evalBodySDF(minX + ix * stepX, y, z);
      }
    }
  }

  const cellVert = new Int32Array(nx * ny * nz).fill(-1);
  const verts = [];
  const edges = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const off = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];
  const d = new Float32Array(8);
  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const val = field[(iz + off[c][2]) * strideZ + (iy + off[c][1]) * strideY + (ix + off[c][0])];
          d[c] = val;
          if (val < 0) mask |= (1 << c);
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, cnt = 0;
        for (let e = 0; e < 12; e++) {
          const a = edges[e][0], b = edges[e][1];
          if ((d[a] < 0) !== (d[b] < 0)) {
            const u = d[a] / (d[a] - d[b]);
            sx += mix(off[a][0], off[b][0], u);
            sy += mix(off[a][1], off[b][1], u);
            sz += mix(off[a][2], off[b][2], u);
            cnt++;
          }
        }
        cellVert[(iz * ny + iy) * nx + ix] = verts.length / 3;
        verts.push(
          minX + (ix + sx / cnt) * stepX,
          minY + (iy + sy / cnt) * stepY,
          minZ + (iz + sz / cnt) * stepZ,
        );
      }
    }
  }

  const cidx = (ix, iy, iz) => cellVert[(iz * ny + iy) * nx + ix];
  const index = [];
  function emitQuad(a, b, c, dIdx, flip) {
    if (a < 0 || b < 0 || c < 0 || dIdx < 0) return;
    if (flip) index.push(a, c, b, a, dIdx, c);
    else index.push(a, b, c, a, c, dIdx);
  }
  for (let iz = 1; iz < nz; iz++) {
    for (let iy = 1; iy < ny; iy++) {
      for (let ix = 1; ix < nx; ix++) {
        const f0 = field[iz * strideZ + iy * strideY + ix] < 0;
        if (f0 !== (field[iz * strideZ + iy * strideY + (ix + 1)] < 0)) {
          emitQuad(cidx(ix, iy - 1, iz - 1), cidx(ix, iy, iz - 1), cidx(ix, iy, iz), cidx(ix, iy - 1, iz), !f0);
        }
        if (f0 !== (field[iz * strideZ + (iy + 1) * strideY + ix] < 0)) {
          emitQuad(cidx(ix - 1, iy, iz - 1), cidx(ix - 1, iy, iz), cidx(ix, iy, iz), cidx(ix, iy, iz - 1), !f0);
        }
        if (f0 !== (field[(iz + 1) * strideZ + iy * strideY + ix] < 0)) {
          emitQuad(cidx(ix - 1, iy - 1, iz), cidx(ix, iy - 1, iz), cidx(ix, iy, iz), cidx(ix - 1, iy, iz), !f0);
        }
      }
    }
  }

  const vCount = verts.length / 3;
  const pos = new Float32Array(verts);
  const nbrs = Array.from({ length: vCount }, () => []);
  const linkEdge = (u, v) => {
    if (!nbrs[u].includes(v)) nbrs[u].push(v);
    if (!nbrs[v].includes(u)) nbrs[v].push(u);
  };
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    linkEdge(a, b);
    linkEdge(b, c);
    linkEdge(c, a);
  }

  // 两轮拉普拉斯柔化体素纹 + 两轮精确 SDF 牛顿回投，保证丝滑陶土流形曲面
  const nextPos = new Float32Array(pos.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < vCount; i++) {
      const nb = nbrs[i];
      if (!nb.length) {
        nextPos[i * 3] = pos[i * 3];
        nextPos[i * 3 + 1] = pos[i * 3 + 1];
        nextPos[i * 3 + 2] = pos[i * 3 + 2];
        continue;
      }
      let ax = 0, ay = 0, az = 0;
      for (let k = 0; k < nb.length; k++) {
        const vi = nb[k] * 3;
        ax += pos[vi];
        ay += pos[vi + 1];
        az += pos[vi + 2];
      }
      const inv = 1 / nb.length;
      nextPos[i * 3] = mix(pos[i * 3], ax * inv, 0.35);
      nextPos[i * 3 + 1] = mix(pos[i * 3 + 1], ay * inv, 0.35);
      nextPos[i * 3 + 2] = mix(pos[i * 3 + 2], az * inv, 0.35);
    }
    pos.set(nextPos);
  }

  const eps = 0.002;
  for (let step = 0; step < 2; step++) {
    for (let i = 0; i < vCount; i++) {
      const o = i * 3;
      const x = pos[o], y = pos[o + 1], z = pos[o + 2];
      const f = evalBodySDF(x, y, z);
      const gx = (evalBodySDF(x + eps, y, z) - evalBodySDF(x - eps, y, z)) / (2 * eps);
      const gy = (evalBodySDF(x, y + eps, z) - evalBodySDF(x, y - eps, z)) / (2 * eps);
      const gz = (evalBodySDF(x, y, z + eps) - evalBodySDF(x, y, z - eps)) / (2 * eps);
      const g2 = gx * gx + gy * gy + gz * gz;
      if (g2 > 1e-8) {
        const delta = clamp(f / g2, -0.03, 0.03);
        pos[o] = x - gx * delta;
        pos[o + 1] = y - gy * delta;
        pos[o + 2] = z - gz * delta;
      }
    }
  }

  const nor = new Float32Array(vCount * 3);
  const aWeightL = new Float32Array(vCount);
  const aWeightR = new Float32Array(vCount);
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const x = pos[o], y = pos[o + 1], z = pos[o + 2];
    const gx = evalBodySDF(x + eps, y, z) - evalBodySDF(x - eps, y, z);
    const gy = evalBodySDF(x, y + eps, z) - evalBodySDF(x, y - eps, z);
    const gz = evalBodySDF(x, y, z + eps) - evalBodySDF(x, y, z - eps);
    const gl = Math.hypot(gx, gy, gz) || 1;
    nor[o] = gx / gl;
    nor[o + 1] = gy / gl;
    nor[o + 2] = gz / gl;

    const dt = evalTorsoSDF(x, y, z);
    const dl = evalArmSDF(x, y, z, -1);
    const dr = evalArmSDF(x, y, z, 1);
    const kb = evalBodyBlendK(y);
    const kw = Math.max(kb, 0.135);
    const hL = clamp(0.5 + 0.5 * (dt - dl) / kw, 0, 1);
    const hR = clamp(0.5 + 0.5 * (dt - dr) / kw, 0, 1);
    // 肩顶上方的溜肩皮肤主要归属躯干：抬臂时肩窝不被整块带走，头肩之间不再露出背景缺口
    const shoulderKeep = 1 - 0.85 * smooth(BIND_SHOULDER_Y - 0.04, BIND_SHOULDER_Y + 0.14, y) * smooth(0.66, 0.40, Math.abs(x));
    aWeightL[i] = hL * hL * (3 - 2 * hL) * smooth(0.12, 0.34, -x) * shoulderKeep;
    aWeightR[i] = hR * hR * (3 - 2 * hR) * smooth(0.12, 0.34, x) * shoulderKeep;
  }

  // 局部肩带 3 轮拉普拉斯权重柔化（严格限于 |x|∈[0.34,0.78]，躯干中线保持 0.000、前臂腕部保持 1.000）
  const tmpWL = new Float32Array(vCount);
  const tmpWR = new Float32Array(vCount);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < vCount; i++) {
      const nb = nbrs[i];
      const ax = Math.abs(pos[i * 3]);
      const m = smooth(0.34, 0.42, ax) * (1 - smooth(0.68, 0.78, ax));
      if (!nb.length || m <= 1e-5) {
        tmpWL[i] = aWeightL[i];
        tmpWR[i] = aWeightR[i];
        continue;
      }
      let sL = 0;
      let sR = 0;
      for (let k = 0; k < nb.length; k++) {
        sL += aWeightL[nb[k]];
        sR += aWeightR[nb[k]];
      }
      const inv = 1 / nb.length;
      tmpWL[i] = mix(aWeightL[i], sL * inv, 0.5 * m);
      tmpWR[i] = mix(aWeightR[i], sR * inv, 0.5 * m);
    }
    aWeightL.set(tmpWL);
    aWeightR.set(tmpWR);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  geo.setAttribute("aWeightL", new THREE.BufferAttribute(aWeightL, 1));
  geo.setAttribute("aWeightR", new THREE.BufferAttribute(aWeightR, 1));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}

function createCapyLegGeometry(nu = 20, nv = 22) {
  const pos = new Float32Array((nu + 1) * (nv + 1) * 3);
  const legT = new Float32Array((nu + 1) * (nv + 1));
  const index = [];
  let ptr = 0;

  for (let j = 0; j <= nv; j++) {
    const v = j / nv; // 0 = 胯部实心顶球 (+0.08), 1 = 平稳小脚底 (-0.49)
    legT.fill(v, j * (nu + 1), (j + 1) * (nu + 1));
    let y;
    let rx;
    let rz;
    let sq = 2.18;
    if (v < 0.14) {
      // 向上无缝埋入宽髋兜，在 y_local=-0.02 (y_torso=-0.26) 处前后与外侧皆与躯干精确相切，正面短裤丝滑零折影
      const a = (v / 0.14) * (Math.PI / 2);
      y = 0.08 - 0.10 * (1 - Math.cos(a));
      const s = Math.max(0.01, Math.sin(a));
      rx = 0.248 * s;
      rz = 0.300 * s;
      sq = 2.24;
    } else if (v <= 0.64) {
      // 一体顺滑微收宽短裤管（外侧由 0.566 柔收至 0.518，内侧留出参考图宽爽平顶倒 U 裤裆）
      const s = (v - 0.14) / 0.50;
      y = -0.02 - s * 0.295;
      // 裤管更宽、更直（参考图裤裆为窄而平顶的矩形缺口，裤管内侧近乎竖直）
      rx = mix(0.250, 0.224, smooth(0, 1, s));
      rz = mix(0.300, 0.230, s);
      sq = 2.40;
    } else if (v <= 0.72) {
      // 93.6% 高度处圆弧裤脚收拢
      const s = (v - 0.64) / 0.08;
      y = -0.315 - s * 0.030;
      const sm = smooth(0, 1, s);
      rx = mix(0.224, 0.156, sm);
      rz = mix(0.230, 0.160, sm);
      sq = mix(2.40, 2.08, sm);
    } else if (v <= 0.94) {
      // 短胖敦实平底小黄脚（总落地高度严格保持 y_torso=-0.730 不变）
      // 参考图小黄脚：裤口下先略收、再向脚底外扩成稳稳的圆胖脚
      const s = (v - 0.72) / 0.22;
      y = -0.345 - s * 0.130;
      rx = mix(0.150, 0.164, smooth(0.15, 1.0, s));
      rz = mix(0.154, 0.172, smooth(0.15, 1.0, s));
      sq = 2.08;
    } else {
      // 利落平稳平底脚掌（还原参考图稳稳立地的可爱平底潮玩脚垫）
      const alpha = ((v - 0.94) / 0.06) * (Math.PI / 2);
      y = -0.475 - 0.015 * Math.sin(alpha);
      const c = Math.max(0.001, Math.cos(alpha));
      rx = 0.164 * c;
      rz = 0.172 * c;
      sq = 2.08;
    }
    for (let i = 0; i <= nu; i++) {
      const a = (i / nu) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const scaleSq = 1 / Math.pow(Math.abs(ca) ** sq + Math.abs(sa) ** sq, 1 / sq);
      pos[ptr++] = ca * scaleSq * rx;
      pos[ptr++] = y;
      pos[ptr++] = sa * scaleSq * rz;
    }
  }

  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      const b = a + 1;
      const c = a + nu + 1;
      const d = c + 1;
      index.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("legT", new THREE.BufferAttribute(legT, 1));
  geo.setIndex(index);
  geo.computeVertexNormals();

  const nor = geo.attributes.normal;
  for (let j = 0; j <= nv; j++) {
    const i0 = j * (nu + 1);
    const i1 = i0 + nu;
    const nx = nor.getX(i0) + nor.getX(i1);
    const ny = nor.getY(i0) + nor.getY(i1);
    const nz = nor.getZ(i0) + nor.getZ(i1);
    const len = Math.hypot(nx, ny, nz) || 1;
    nor.setXYZ(i0, nx / len, ny / len, nz / len);
    nor.setXYZ(i1, nx / len, ny / len, nz / len);
  }
  for (let i = 0; i <= nu; i++) {
    nor.setXYZ(i, 0, 1, 0);
    nor.setXYZ(nv * (nu + 1) + i, 0, -1, 0);
  }
  nor.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

function sdCapsule(x, y, z, ax, ay, az, bx, by, bz, ra, rb) {
  const pax = x - ax, pay = y - ay, paz = z - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const h = clamp((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz + 1e-8), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - mix(ra, rb, h);
}

function sdEllipsoid(x, y, z, cx, cy, cz, rx, ry, rz) {
  const ex = (x - cx) / rx, ey = (y - cy) / ry, ez = (z - cz) / rz;
  const k0 = Math.hypot(ex, ey, ez);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(ex / rx, ey / ry, ez / rz);
  return (k0 * (k0 - 1.0)) / k1;
}

function evalRelaxedHand(x, y, z) {
  // 参考图连指胖手：比前臂略宽、掌底向外下方圆鼓的大圆团
  const S = 1.0;
  const r = evalRelaxedHandUnit(x / S, y / S, z / S);
  return { d: r.d * S, crease: r.crease };
}

function evalRelaxedHandUnit(x, y, z) {
  // 1:1 复刻参考图垂放胖手：本地 +y 指尖方向、-x 朝身体内侧、+z 朝前（右手为 Z 镜像几何）
  // 圆润掌团 + 指尖团向内微勾贴住短裤腰角 + 内前侧独立小拇指球（与指尖团之间形成清晰虚口折线）
  const dWrist = sdCapsule(x, y, z, 0, -0.030, 0, 0, 0.020, 0, 0.118, 0.116);
  const dPalm = sdCapsule(x, y, z, 0.000, 0.000, 0.004, -0.014, 0.066, 0.012, 0.114, 0.094);
  // 指尖团：掌底圆润收口，内下角向身体微勾（参考图内侧轮廓“拇指球 + 指尖勾”双鼓包）
  // 掌底整体为圆润 U 形大圆团（不再方平），外上侧略鼓
  const dFingers = sdEllipsoid(x, y, z, -0.024, 0.104, 0.018, 0.086, 0.068, 0.084);
  const dOuterBulb = sdEllipsoid(x, y, z, 0.026, 0.064, 0.008, 0.080, 0.066, 0.080);
  const dHook = sdEllipsoid(x, y, z, -0.082, 0.124, 0.044, 0.038, 0.034, 0.040);
  const dFingerMass = sminPoly(dFingers, dHook, 0.022);
  const dMain = sminPoly(sminPoly(sminPoly(dWrist, dPalm, 0.030), dOuterBulb, 0.040), dFingerMass, 0.030);
  // 拇指球：竖向小鼓包立于内前侧（在短裤腰角前方可见），上半与掌面圆滑融合，仅下缘与指尖勾之间压出利落折痕
  const dThBase = sdCapsule(x, y, z, -0.084, -0.030, 0.050, -0.108, 0.056, 0.066, 0.032, 0.034);
  const dThTip = sdEllipsoid(x, y, z, -0.110, 0.070, 0.068, 0.033, 0.042, 0.036);
  const dThumb = sminPoly(dThBase, dThTip, 0.012);
  const thumbK = mix(0.024, 0.004, smooth(0.060, 0.098, y));
  const d = sminPoly(dMain, dThumb, thumbK);
  return { d, crease: 0 };
}

function buildSculptedHandGeometry(evalHand, isLow = false) {
  const nx = isLow ? 30 : 54;
  const ny = isLow ? 30 : 54;
  const nz = isLow ? 22 : 40;
  const minX = -0.18, maxX = 0.18;
  const minY = -0.12, maxY = 0.23;
  const minZ = -0.14, maxZ = 0.14;
  const stepX = (maxX - minX) / nx;
  const stepY = (maxY - minY) / ny;
  const stepZ = (maxZ - minZ) / nz;
  const strideY = nx + 1;
  const strideZ = (nx + 1) * (ny + 1);
  const field = new Float32Array((nx + 1) * (ny + 1) * (nz + 1));
  for (let iz = 0; iz <= nz; iz++) {
    const z = minZ + iz * stepZ;
    for (let iy = 0; iy <= ny; iy++) {
      const y = minY + iy * stepY;
      const base = iz * strideZ + iy * strideY;
      for (let ix = 0; ix <= nx; ix++) {
        field[base + ix] = evalHand(minX + ix * stepX, y, z).d;
      }
    }
  }

  const cellVert = new Int32Array(nx * ny * nz).fill(-1);
  const verts = [];
  const edges = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const off = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];
  const dCorner = new Float32Array(8);
  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const val = field[(iz + off[c][2]) * strideZ + (iy + off[c][1]) * strideY + (ix + off[c][0])];
          dCorner[c] = val;
          if (val < 0) mask |= (1 << c);
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, cnt = 0;
        for (let e = 0; e < 12; e++) {
          const a = edges[e][0], b = edges[e][1];
          if ((dCorner[a] < 0) !== (dCorner[b] < 0)) {
            const u = dCorner[a] / (dCorner[a] - dCorner[b]);
            sx += mix(off[a][0], off[b][0], u);
            sy += mix(off[a][1], off[b][1], u);
            sz += mix(off[a][2], off[b][2], u);
            cnt++;
          }
        }
        cellVert[(iz * ny + iy) * nx + ix] = verts.length / 3;
        verts.push(
          minX + (ix + sx / cnt) * stepX,
          minY + (iy + sy / cnt) * stepY,
          minZ + (iz + sz / cnt) * stepZ,
        );
      }
    }
  }

  const cidx = (ix, iy, iz) => cellVert[(iz * ny + iy) * nx + ix];
  const index = [];
  function emitQuad(a, b, c, dIdx, flip) {
    if (a < 0 || b < 0 || c < 0 || dIdx < 0) return;
    if (flip) index.push(a, c, b, a, dIdx, c);
    else index.push(a, b, c, a, c, dIdx);
  }
  for (let iz = 1; iz < nz; iz++) {
    for (let iy = 1; iy < ny; iy++) {
      for (let ix = 1; ix < nx; ix++) {
        const f0 = field[iz * strideZ + iy * strideY + ix] < 0;
        if (f0 !== (field[iz * strideZ + iy * strideY + (ix + 1)] < 0)) {
          emitQuad(cidx(ix, iy - 1, iz - 1), cidx(ix, iy, iz - 1), cidx(ix, iy, iz), cidx(ix, iy - 1, iz), !f0);
        }
        if (f0 !== (field[iz * strideZ + (iy + 1) * strideY + ix] < 0)) {
          emitQuad(cidx(ix - 1, iy, iz - 1), cidx(ix - 1, iy, iz), cidx(ix, iy, iz), cidx(ix, iy, iz - 1), !f0);
        }
        if (f0 !== (field[(iz + 1) * strideZ + iy * strideY + ix] < 0)) {
          emitQuad(cidx(ix - 1, iy - 1, iz), cidx(ix, iy - 1, iz), cidx(ix, iy, iz), cidx(ix - 1, iy, iz), !f0);
        }
      }
    }
  }

  const vCount = verts.length / 3;
  const pos = new Float32Array(verts);
  const nbrs = Array.from({ length: vCount }, () => []);
  const linkEdge = (u, v) => {
    if (!nbrs[u].includes(v)) nbrs[u].push(v);
    if (!nbrs[v].includes(u)) nbrs[v].push(u);
  };
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    linkEdge(a, b);
    linkEdge(b, c);
    linkEdge(c, a);
  }

  const nextPos = new Float32Array(pos.length);
  for (let i = 0; i < vCount; i++) {
    const nb = nbrs[i];
    if (!nb.length) {
      nextPos[i * 3] = pos[i * 3];
      nextPos[i * 3 + 1] = pos[i * 3 + 1];
      nextPos[i * 3 + 2] = pos[i * 3 + 2];
      continue;
    }
    let ax = 0, ay = 0, az = 0;
    for (let k = 0; k < nb.length; k++) {
      const vi = nb[k] * 3;
      ax += pos[vi];
      ay += pos[vi + 1];
      az += pos[vi + 2];
    }
    const inv = 1 / nb.length;
    nextPos[i * 3] = mix(pos[i * 3], ax * inv, 0.20);
    nextPos[i * 3 + 1] = mix(pos[i * 3 + 1], ay * inv, 0.20);
    nextPos[i * 3 + 2] = mix(pos[i * 3 + 2], az * inv, 0.20);
  }
  pos.set(nextPos);

  const eps = 0.001;
  for (let step = 0; step < 2; step++) {
    for (let i = 0; i < vCount; i++) {
      const o = i * 3;
      const x = pos[o], y = pos[o + 1], z = pos[o + 2];
      const f = evalHand(x, y, z).d;
      const gx = (evalHand(x + eps, y, z).d - evalHand(x - eps, y, z).d) / (2 * eps);
      const gy = (evalHand(x, y + eps, z).d - evalHand(x, y - eps, z).d) / (2 * eps);
      const gz = (evalHand(x, y, z + eps).d - evalHand(x, y, z - eps).d) / (2 * eps);
      const g2 = gx * gx + gy * gy + gz * gz;
      if (g2 > 1e-8) {
        const delta = clamp(f / g2, -0.015, 0.015);
        pos[o] = x - gx * delta;
        pos[o + 1] = y - gy * delta;
        pos[o + 2] = z - gz * delta;
      }
    }
  }

  const nor = new Float32Array(vCount * 3);
  const aCrease = new Float32Array(vCount);
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const x = pos[o], y = pos[o + 1], z = pos[o + 2];
    const res = evalHand(x, y, z);
    const gx = evalHand(x + eps, y, z).d - evalHand(x - eps, y, z).d;
    const gy = evalHand(x, y + eps, z).d - evalHand(x, y - eps, z).d;
    const gz = evalHand(x, y, z + eps).d - evalHand(x, y, z - eps).d;
    const gl = Math.hypot(gx, gy, gz) || 1;
    const nxv = gx / gl;
    const nyv = gy / gl;
    const nzv = gz / gl;
    nor[o] = nxv;
    nor[o + 1] = nyv;
    nor[o + 2] = nzv;
    // 真实 3D SDF 凹槽环境光遮蔽：仅在凹陷虎口/指缝自然柔暗，凸面手背/掌面 100% 干净零暗斑
    const h1 = 0.016;
    const h2 = 0.034;
    const d1 = evalHand(x + nxv * h1, y + nyv * h1, z + nzv * h1).d;
    const d2 = evalHand(x + nxv * h2, y + nyv * h2, z + nzv * h2).d;
    const ao = clamp(((h1 - d1) / h1) * 0.62 + ((h2 - d2) / h2) * 0.38, 0, 1) * smooth(0.0, 0.050, y);
    // 只保留真正深凹的折痕（虎口/指缝），浅弧面的宽幅环境遮蔽一律清零，杜绝手腕处出现色带台阶
    aCrease[i] = Math.max(res.crease * 0.65, smooth(0.12, 0.70, ao) * 0.9);
  }
  // 折痕遮蔽沿网格邻接做两轮柔化，消除体素锯齿感，得到参考图那种干净柔和的单道虎口折线
  const creaseTmp = new Float32Array(vCount);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < vCount; i++) {
      const nb = nbrs[i];
      let acc = aCrease[i];
      for (let k = 0; k < nb.length; k++) acc += aCrease[nb[k]];
      creaseTmp[i] = acc / (nb.length + 1);
    }
    aCrease.set(creaseTmp);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  geo.setAttribute("aCrease", new THREE.BufferAttribute(aCrease, 1));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}

function mirrorHandGeometryZ(src) {
  const geo = src.clone();
  const posArr = new Float32Array(src.attributes.position.array);
  const norArr = new Float32Array(src.attributes.normal.array);
  for (let i = 2; i < posArr.length; i += 3) {
    posArr[i] = -posArr[i];
    norArr[i] = -norArr[i];
  }
  geo.setAttribute("position", new THREE.BufferAttribute(posArr, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(norArr, 3));
  if (src.attributes.aCrease) {
    geo.setAttribute("aCrease", new THREE.BufferAttribute(new Float32Array(src.attributes.aCrease.array), 1));
  }
  if (src.index) {
    const idxArr = new src.index.array.constructor(src.index.array);
    for (let i = 0; i < idxArr.length; i += 3) {
      const tmp = idxArr[i + 1];
      idxArr[i + 1] = idxArr[i + 2];
      idxArr[i + 2] = tmp;
    }
    geo.setIndex(new THREE.BufferAttribute(idxArr, 1));
  }
  geo.computeBoundingSphere();
  return geo;
}

function createSparkleDiamondMesh(size = 0.092, colorHex = CAPY_PAL.SPARKLE) {
  const shape = new THREE.Shape();
  const r = size;
  shape.moveTo(0, r * 1.55);
  shape.quadraticCurveTo(r * 0.15, r * 0.15, r, 0);
  shape.quadraticCurveTo(r * 0.15, -r * 0.15, 0, -r * 1.55);
  shape.quadraticCurveTo(-r * 0.15, -r * 0.15, -r, 0);
  shape.quadraticCurveTo(-r * 0.15, r * 0.15, 0, r * 1.55);
  const geo = new THREE.ShapeGeometry(shape, 6);
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.90,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 4;
  return mesh;
}

function createCitrusLeafMesh(size = 0.11) {
  const shape = new THREE.Shape();
  const s = size;
  shape.moveTo(0, -s * 0.6);
  shape.bezierCurveTo(s * 0.95, -s * 0.15, s * 0.85, s * 0.85, 0, s * 1.15);
  shape.bezierCurveTo(-s * 0.85, s * 0.85, -s * 0.95, -s * 0.15, 0, -s * 0.6);
  const geo = new THREE.ShapeGeometry(shape, 8);
  const mat = new THREE.MeshBasicMaterial({
    color: CAPY_PAL.LEAF_ACCENT,
    transparent: true,
    opacity: 0.90,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 4;
  return mesh;
}

const MOUSE_RZ = 0.340;
const MOUSE_RX_BASE = 0.214;
const MOUSE_SKIRT_Y = 0.038;

function mouseWidthFactor(uz) {
  return (
    1.0 +
    0.075 * smooth(0.15, -0.75, uz) -
    0.045 * Math.exp(-(((uz - 0.10) / 0.34) ** 2)) -
    0.11 * smooth(0.25, 0.96, uz)
  );
}

function mouseArchH(uz) {
  return 0.228 * (1 - 0.34 * smooth(-0.22, 0.95, uz));
}

export function evalMouseShellUpperY(x, z) {
  const uz = clamp(z / MOUSE_RZ, -0.995, 0.995);
  const rx = MOUSE_RX_BASE * mouseWidthFactor(uz);
  const ux = clamp(x / rx, -0.995, 0.995);
  const uy = Math.sqrt(Math.max(0.0001, 1 - ux * ux - uz * uz));
  return MOUSE_SKIRT_Y + Math.pow(uy, 0.86) * (mouseArchH(uz) - MOUSE_SKIRT_Y);
}

const CAPY_BOARD_W = 15.2 * UNIT + 0.24;
const CAPY_MOUSE_GAP_WORLD = 0.38;
const CAPY_MOUSE_Z = Z0 + 1.60 * UNIT;
const CAPY_MOUSE_SCALE_Y = 1.0;
const CAPY_MOUSE_PAW_LOCAL_X = 0.012;
const CAPY_MOUSE_PAW_LOCAL_Z = 0.015;
const CAPY_MOUSE_PAW_SURF_Y = evalMouseShellUpperY(CAPY_MOUSE_PAW_LOCAL_X, CAPY_MOUSE_PAW_LOCAL_Z);
const CAPY_PALM_CENTER_OFFSET = 0.082;
const CAPY_REST_ARM_LENGTH = BIND_ARM_SEG * 1.06 + CAPY_PALM_CENTER_OFFSET;
const CAPY_MOUSE_HOLD_MS = 820;
const CAPY_MOUSE_SHOULDER_L = Object.freeze({
  x: -BIND_SHOULDER_X,
  y: BIND_SHOULDER_Y,
  z: BIND_SHOULDER_Z,
});
const CAPY_DESK_IDLE_L = Object.freeze({ x: -0.684, y: 0.470, z: 0.170 });

export const CAPY_DESK_LAYOUT = Object.freeze({
  unit: UNIT,
  z0: Z0,
  deskDx: DESK_DX,
  boardW: CAPY_BOARD_W,
  boardDeckHalfW: (CAPY_BOARD_W + 0.08) * 0.5,
  mouseAtX: DESK_DX - CAPY_BOARD_W / 2 - CAPY_MOUSE_GAP_WORLD,
  mouseAtZ: CAPY_MOUSE_Z,
  mouseScaleY: CAPY_MOUSE_SCALE_Y,
  mouseRxBase: MOUSE_RX_BASE,
  mouseRz: MOUSE_RZ,
  mouseRim: 0.016,
  mousePadMinX: -0.072,
  mousePadMaxX: 0.028,
  mousePadMaxZ: 0.085,
  mousePawLocalX: CAPY_MOUSE_PAW_LOCAL_X,
  mousePawLocalZ: CAPY_MOUSE_PAW_LOCAL_Z,
  mousePawSurfY: CAPY_MOUSE_PAW_SURF_Y,
  palmCenterOffset: CAPY_PALM_CENTER_OFFSET,
  restArmLength: CAPY_REST_ARM_LENGTH,
  mouseArmMaxStretch: 1.12,
  mouseHoldMs: CAPY_MOUSE_HOLD_MS,
  petScale: PET_SCALE,
  petZ: PET_Z,
  deskIdleL: CAPY_DESK_IDLE_L,
  bindShoulderL: Object.freeze({ x: -BIND_SHOULDER_X, y: BIND_SHOULDER_Y, z: BIND_SHOULDER_Z }),
  mouseShoulderL: CAPY_MOUSE_SHOULDER_L,
  bindArmSeg: BIND_ARM_SEG,
  handTipOffset: 0.132,
  torsoPos: Object.freeze({ x: 0, y: 0.76, z: 0.01 }),
  torsoTiltX: TORSO_TILT_X,
  waistPivotY: WAIST_PIVOT_Y,
  waistPivotZ: WAIST_PIVOT_Z,
  mousePelvisPitch: 0,
  mouseWaistBend: 0,
  mouseRootDrop: 0,
});

/**
 * 贴边探头（edge-peek）姿态与 upper 局部手臂配置（Cand J2 + 连续肩窝蒙皮）：
 * - 正面舒展微倾身姿（turnY=0.04, leanZ=0.04, waveHeadTiltBoost=+0.04），外肩稳居上胸正侧而非藏于肚后；
 * - 零轴向手腕旋转（wristRoll === 0），直接复用桌面端 aiWaiting 招手（Ref 0B）的自然圆润胖手姿态；
 * - 贴墙臂与待机外侧臂自然贴身垂放于橘短裤旁（(±0.74, 0.48, 0.16)），招手外侧臂搭配平滑上肩枢轴抬升 (+0.06, +0.04, +0.03)
 *   与斜上对角圆弧（(±1.34, 1.61, 0.16)），保证 3D 颊部零穿模、零细颈凹阶与清晰透光缝。
 */
export const CAPY_EDGE_PEEK_CONFIG = Object.freeze({
  petZ: PET_Z,
  petScale: PET_SCALE,
  basePoke: 0.30,
  liftY: 0.16,
  leanZ: 0.04,
  turnY: 0.04,
  headTurn: 0.16,
  waveHeadTiltBoost: 0.04,
  upperGripY: 1.06,
  lowerGripY: 0.48,
  shortArmGrip: true,
  followLean: true,
  gripInsetUpper: -0.86,
  gripInsetLower: 1.22,
  gripFwdZ: 0.04,
  lowerFwdZ: 0.44,
  waveOutX: 1.66,
  waveY: 1.26,
  waveZ: 0.44,
  waveAmpX: 0.04,
  waveAmpY: 0.04,
  restLocalX: 0.74,
  restLocalY: 0.48,
  restLocalZ: 0.16,
  waveLocalX: 1.34,
  waveLocalY: 1.61,
  waveLocalZ: 0.16,
  waveShoulderLiftX: 0.06,
  waveShoulderLiftY: 0.04,
  waveShoulderLiftZ: 0.03,
  maxReach: 0.56,
});

export function shouldApplyCapybaraAiWave({ side, show = true, epAmt = 0, waveAmt = 0 } = {}) {
  return side === "R" && waveAmt > 0.002 && (show || epAmt <= 0.02);
}

/**
 * 计算水豚贴边招手时的外侧上肩枢轴平滑偏移（严格限定在贴边外侧挥手期间生效）：
 * - 桌面模式（epAmt === 0）、贴墙侧手臂、及非招手待机态（waveAmt === 0）严格返回 BIND_SHOULDER（零偏移）；
 * - 仅外侧招手臂按 epAmt * waveAmt 平滑微抬至真上肩正位 (+0.06, +0.04, +0.03)，左右严格镜像。
 */
export function computeCapybaraEdgeShoulderPivot({
  side,
  sideSign = -1,
  epAmt = 0,
  waveAmt = 0,
  cheer = 0,
  cover = 0,
} = {}, outVec = new THREE.Vector3()) {
  const sSign = side === "L" ? -1 : 1;
  outVec.set(sSign * BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z);
  const wallSide = sideSign < 0 ? "L" : "R";
  if (side === wallSide) return outVec;
  const w = clamp(epAmt, 0, 1) * clamp(waveAmt, 0, 1) * (1 - clamp(cheer, 0, 1)) * (1 - clamp(cover, 0, 1));
  if (w <= 0.0001) return outVec;
  outVec.x += sSign * CAPY_EDGE_PEEK_CONFIG.waveShoulderLiftX * w;
  outVec.y += CAPY_EDGE_PEEK_CONFIG.waveShoulderLiftY * w;
  outVec.z += CAPY_EDGE_PEEK_CONFIG.waveShoulderLiftZ * w;
  return outVec;
}

const _capyEdgeWaveGoalTmp = new THREE.Vector3();

/**
 * 计算水豚贴边探头时的 upper 局部手臂目标（严格镜像、零腕部扭转）：
 * - 贴墙臂（全状态）与外侧臂（steady / spy_lean / shy_duck / edge_tap）：自然贴身垂放于橘短裤旁；
 * - 外侧招手臂（hover / edge_wave）：按 waveAmt 平滑过渡至 Ref 0B 风格斜上对角圆弧挥手。
 */
export function computeCapybaraEdgePeekPawGoal({
  side,
  sideSign = -1,
  waveAmt = 0,
  tapBeat = 0,
  duckAmt = 0,
  t = 0,
} = {}, outVec = new THREE.Vector3()) {
  const sSign = side === "L" ? -1 : 1;
  const wallSide = sideSign < 0 ? "L" : "R";
  const isWall = side === wallSide;
  const tap = clamp(tapBeat, 0, 1);
  const duck = clamp(duckAmt, 0, 1);
  const restX = sSign * CAPY_EDGE_PEEK_CONFIG.restLocalX;
  const restY = CAPY_EDGE_PEEK_CONFIG.restLocalY
    + Math.sin(t / 1100) * 0.010
    - duck * 0.020
    + (!isWall ? tap * 0.070 : 0);
  const restZ = CAPY_EDGE_PEEK_CONFIG.restLocalZ + (!isWall ? tap * 0.050 : 0);
  outVec.set(restX, restY, restZ);

  const w = clamp(waveAmt, 0, 1);
  if (!isWall && w > 0.002) {
    const sw = Math.sin(t / 85);
    _capyEdgeWaveGoalTmp.set(
      sSign * (CAPY_EDGE_PEEK_CONFIG.waveLocalX + sw * CAPY_EDGE_PEEK_CONFIG.waveAmpX),
      CAPY_EDGE_PEEK_CONFIG.waveLocalY + sw * CAPY_EDGE_PEEK_CONFIG.waveAmpY,
      CAPY_EDGE_PEEK_CONFIG.waveLocalZ,
    );
    outVec.lerp(_capyEdgeWaveGoalTmp, w);
    // Swing along a natural circular arc around the shoulder during steady <-> hover lift (zero mid-lift arm shrinkage)
    outVec.x += sSign * Math.sin(w * Math.PI) * 0.16;
  }
  return outVec;
}

/**
 * 水豚噜噜「AI 托腮思考」确定性几何参数（经 SDF/Surface Nets 零穿模门禁标定）：
 * - 右手轻抬于右下颊前侧柔和托腮位 (0.93, 1.34, 0.54)，保证 headPen === 0、torsoPen === 0、FLIP === 0；
 * - 严格保持 wristRoll === 0、wristPitch === 0，零折腕、零肩窝折痕、保持短胖毛绒手臂原比例。
 */
export const CAPY_AI_THINKING_CONFIG = Object.freeze({
  pawR: Object.freeze({ x: 0.93, y: 1.34, z: 0.54 }),
  shoulderShiftR: Object.freeze({ x: 0.05, y: 0.035, z: 0.025 }),
  arcOutX: 0.08,
  breathAmpY: 0.012,
  headTurnBase: -0.06,
  headTurnAmp: 0.03,
  headNodOffset: -0.04,
  headNodAmp: 0.015,
  headTiltBase: -0.09,
  headTiltAmp: 0.02,
  gazeXBase: 0.03,
  gazeXAmp: 0.07,
  gazeYBase: 0.075,
  gazeYAmp: 0.018,
  maxStretch: 1.32,
});

export function computeCapybaraAiThinkingPose(
  {
    t = 0,
    breath = 0,
    aiThinkAmt = 1,
    cheer = 0,
    cover = 0,
  } = {},
  outPaw = new THREE.Vector3(),
  outShoulder = new THREE.Vector3(),
) {
  const cfg = CAPY_AI_THINKING_CONFIG;
  const w = clamp(aiThinkAmt, 0, 1);
  const shW = w * (1 - clamp(cheer, 0, 1)) * (1 - clamp(cover, 0, 1));
  const sway = Math.sin(t / 2200);
  const gazeOsc = Math.sin(t / 2600);

  outPaw.set(
    cfg.pawR.x,
    cfg.pawR.y + clamp(breath, -1, 1) * cfg.breathAmpY,
    cfg.pawR.z,
  );
  outShoulder.set(
    BIND_SHOULDER_X + cfg.shoulderShiftR.x * shW,
    BIND_SHOULDER_Y + cfg.shoulderShiftR.y * shW,
    BIND_SHOULDER_Z + cfg.shoulderShiftR.z * shW,
  );

  return {
    pawR: outPaw,
    shoulderR: outShoulder,
    arcOutX: Math.sin(w * Math.PI) * cfg.arcOutX,
    headTurn: cfg.headTurnBase + sway * cfg.headTurnAmp,
    headNod: -0.04 + cfg.headNodOffset + sway * cfg.headNodAmp,
    headTilt: cfg.headTiltBase + sway * cfg.headTiltAmp,
    gazeX: cfg.gazeXBase + gazeOsc * cfg.gazeXAmp,
    gazeY: cfg.gazeYBase + Math.sin(t / 1900) * cfg.gazeYAmp,
    maxStretch: cfg.maxStretch,
    wristPitch: 0,
    wristRoll: 0,
  };
}

export function computeCapybaraMousePadTargets({ mousing = false, dirX = 0, dirY = 0, mouseClickAmt = 0 } = {}) {
  return {
    x: mousing ? clamp(dirX * 0.068, CAPY_DESK_LAYOUT.mousePadMinX, CAPY_DESK_LAYOUT.mousePadMaxX) : 0,
    y: -0.016 * clamp(mouseClickAmt, 0, 1),
    z: mousing ? clamp(dirY * 0.085, -CAPY_DESK_LAYOUT.mousePadMaxZ, CAPY_DESK_LAYOUT.mousePadMaxZ) : 0,
    yaw: mousing ? -dirX * 0.12 : 0,
  };
}

export function computeCapybaraMousingBodyTargets({ dirX = 0, dirY = 0, mouseAmt = 1, followAmt = 1, sleepE = 0 } = {}) {
  // 居中端正直立站姿（零下蹲、零弯腰、零左移偏置）：仅随光标方向轻柔对称微摆，保持潮玩水豚圆润正面轮廓
  const m = clamp(mouseAmt, 0, 1);
  const f = clamp(followAmt, 0, 1);
  const awake = 1 - clamp(sleepE, 0, 1);
  const swayW = Math.max(m, f * 0.72);
  const shiftX = clamp(dirX * 0.09, -0.10, 0.10) * swayW * awake;
  const shiftZ = clamp(dirY * 0.020, -0.020, 0.025) * swayW * awake;
  return {
    shiftX,
    shiftZ,
    squatAmt: 0,
    pelvisPitch: 0,
    waistBend: 0,
    rootDrop: 0,
  };
}

export function computeCapybaraMouseGestureGoal({ dirX = 0, dirY = 0, mouseClickAmt = 0, breath = 0 } = {}, out = null) {
  // 轻抬短胖左手朝向左侧小鼠标（不强求硬摸到鼠背、绝不拉长变形）：随光标轻摆，点击时利落下压反馈
  const click = clamp(mouseClickAmt, 0, 1);
  const dx = clamp(dirX, -1, 1);
  const dy = clamp(dirY, -1, 1);
  const x = -0.88 + dx * 0.055 - click * 0.015;
  const y = 0.72 - dy * 0.035 - click * 0.155 + breath * 0.012;
  const z = 0.36 + dy * 0.050 + click * 0.045;
  if (out) return out.set(x, y, z);
  return { x, y, z };
}

export function evalCapybaraMousing(state = {}) {
  if (state.grabbed || state.petting || state.showKeyboard === false) return false;
  if ((state.sleep || 0) >= 0.35) return false;
  const now = state.now ?? performance.now();
  // 拖拽窗口、摸头和菜单交互已在 app.js 侧拦截，不再屏蔽窗口附近的正常鼠标移动
  if (state.mouseDown) return true;
  const lm = state.lastMouse ?? -1e12;
  return now - lm < CAPY_MOUSE_HOLD_MS;
}

/* ==================== 动画导演级节奏状态机（Pacing Director） ==================== */

export const CAPY_IDLE_ACTS = Object.freeze(["balance", "stretch", "peek_mouse", "swing", "wave_hi"]);
export const CAPY_IDLE_LOUNGES = Object.freeze(["keyboard_knight", "zen_sit", "keyboard_pillow", "nap_floor"]);
export const CAPY_SLEEP_LOUNGES = Object.freeze(["nap_floor", "keyboard_pillow", "zen_sit"]);
const CAPY_IDLE_LOUNGE_SET = new Set(CAPY_IDLE_LOUNGES);
const CAPY_SLEEP_LOUNGE_SET = new Set(CAPY_SLEEP_LOUNGES);

/**
 * 水豚噜噜「适当适时 + 长短错落随机 + 克制不乱切」节奏参数：
 * - 专注交互期：零自发待机动作/微动作抢戏，仅响应真实键鼠、密码捂眼、摸头与 AI 交互；
 * - 交互后安静缓冲期（12–18.5s）：只保留柔和呼吸与自然眨眼，绝不刚停手就抢戏换姿态；
 * - 轻度空闲（~15s–42s）：仅偶尔轻抖耳朵或柔和张望，不惊扰眼角余光；
 * - 中度空闲（~42s–2min）：偶尔穿插平衡小橘子、伸懒腰、瞧鼠标等完整舒展小动作，每次结束强制进入 13.5–58s 重尾随机静默呼吸冷却；
 * - 深度空闲（~2min–4.5min）：从容进入扶键盘发呆 / 禅坐 / 趴键盘 / 侧躺等 21–49s 长驻留惬意姿态，直至 4.5min 自然安稳入睡。
 */
export const CAPY_PACING_CONFIG = Object.freeze({
  typingHoldMs: 1800,
  quietBufferMinMs: 12000,
  quietBufferMaxMs: 18500,
  lightIdleStartMs: 12000,
  mediumIdleStartMs: 40000,
  deepIdleStartMs: 120000,
  sleepAfterSec: 270,
  firstActExtraMinMs: 2500,
  firstActExtraMaxMs: 14500,
  explicitCooldownFloorMs: 13500,
  explicitCooldownBands: Object.freeze([
    Object.freeze({ weight: 0.36, minMs: 13500, maxMs: 20500 }),
    Object.freeze({ weight: 0.40, minMs: 23000, maxMs: 36000 }),
    Object.freeze({ weight: 0.24, minMs: 40000, maxMs: 58000 }),
  ]),
  actDurationsMs: Object.freeze({
    balance: Object.freeze([3400, 4600]),
    stretch: Object.freeze([3600, 4900]),
    peek_mouse: Object.freeze([3000, 4100]),
    swing: Object.freeze([3200, 4300]),
    wave_hi: Object.freeze([2800, 3800]),
  }),
  loungeDwellBands: Object.freeze([
    Object.freeze({ weight: 0.32, minMs: 21000, maxMs: 28000 }),
    Object.freeze({ weight: 0.44, minMs: 29000, maxMs: 39000 }),
    Object.freeze({ weight: 0.24, minMs: 40000, maxMs: 49000 }),
  ]),
  deepIdleLoungeProb: 0.70,
  earFlickBands: Object.freeze([
    Object.freeze({ weight: 0.32, minMs: 9500, maxMs: 15500 }),
    Object.freeze({ weight: 0.46, minMs: 17000, maxMs: 27000 }),
    Object.freeze({ weight: 0.22, minMs: 29000, maxMs: 44000 }),
  ]),
  glanceWaitBands: Object.freeze([
    Object.freeze({ weight: 0.34, minMs: 8000, maxMs: 13500 }),
    Object.freeze({ weight: 0.44, minMs: 15000, maxMs: 24500 }),
    Object.freeze({ weight: 0.22, minMs: 26500, maxMs: 40000 }),
  ]),
  glanceHoldMinMs: 2400,
  glanceHoldMaxMs: 5200,
  blinkBands: Object.freeze([
    Object.freeze({ weight: 0.22, minMs: 2400, maxMs: 3400 }),
    Object.freeze({ weight: 0.56, minMs: 3500, maxMs: 5600 }),
    Object.freeze({ weight: 0.22, minMs: 5800, maxMs: 8200 }),
  ]),
  doubleBlinkProb: 0.12,
  doubleBlinkGapMinMs: 195,
  doubleBlinkGapMaxMs: 255,
  blinkCloseMinMs: 105,
  blinkCloseMaxMs: 135,
  zenNodMinMs: 5200,
  zenNodMaxMs: 9600,
});

function sampleRange(min, max, rng) {
  return min + rng() * (max - min);
}

function sampleTriangular(min, max, rng) {
  return min + (rng() + rng()) * 0.5 * (max - min);
}

function sampleBandAntiClump(bands, lastBandIdx, rng) {
  let sum = 0;
  const weights = new Array(bands.length);
  for (let i = 0; i < bands.length; i++) {
    const w = i === lastBandIdx ? bands[i].weight * 0.42 : bands[i].weight;
    weights[i] = w;
    sum += w;
  }
  let r = rng() * sum;
  for (let i = 0; i < bands.length; i++) {
    if (r <= weights[i] || i === bands.length - 1) {
      const b = bands[i];
      return { value: sampleRange(b.minMs, b.maxMs, rng), bandIdx: i };
    }
    r -= weights[i];
  }
  const last = bands[bands.length - 1];
  return { value: sampleRange(last.minMs, last.maxMs, rng), bandIdx: bands.length - 1 };
}

function pickWeightedNonRepeating(pool, { lastKind = null, prevKind = null, lastExplicit = null, boost = null } = {}, rng) {
  const weights = new Array(pool.length);
  let total = 0;
  for (let i = 0; i < pool.length; i++) {
    const item = pool[i];
    if (item === lastKind || item === lastExplicit) {
      weights[i] = 0;
      continue;
    }
    let w = 1.0;
    if (item === prevKind) w *= 0.35;
    if (boost && boost[item]) w *= boost[item];
    weights[i] = w;
    total += w;
  }
  if (total <= 0) {
    const fallback = pool.find((k) => k !== lastKind && k !== lastExplicit) || pool[0];
    return fallback;
  }
  let r = rng() * total;
  for (let i = 0; i < pool.length; i++) {
    if (weights[i] <= 0) continue;
    if (r <= weights[i] || i === pool.length - 1) return pool[i];
    r -= weights[i];
  }
  return pool[0];
}

export function createCapybaraPacingDirector({ now = 0, rng = Math.random, config = {} } = {}) {
  const cfg = { ...CAPY_PACING_CONFIG, ...config };
  const rand = typeof rng === "function" ? rng : Math.random;

  let lastActiveAt = now;
  let wasActiveBusy = false;
  let wasAsleep = false;

  let quietBufferMs = sampleTriangular(cfg.quietBufferMinMs, cfg.quietBufferMaxMs, rand);
  let quietUntil = now + quietBufferMs;
  let nextExplicitAt = now + cfg.mediumIdleStartMs + sampleRange(cfg.firstActExtraMinMs, cfg.firstActExtraMaxMs, rand);

  let lastCooldownBand = -1;
  let lastLoungeBand = -1;
  let lastEarBand = -1;
  let lastGlanceBand = -1;
  let lastBlinkBand = -1;

  let nextEarFlickAt = quietUntil + sampleBandAntiClump(cfg.earFlickBands, -1, rand).value * 0.55;
  let nextGlanceAt = quietUntil + sampleBandAntiClump(cfg.glanceWaitBands, -1, rand).value * 0.55;
  let glanceHoldUntil = -1e12;
  let lastGlanceSign = 0;
  let glance = { active: false, gazeX: 0, gazeY: 0, turn: 0, tilt: 0 };

  let activeAct = null;     // { kind, start, dur }
  let activeLounge = null;  // { kind, start, dur }
  let activeSleepPose = null;
  let deepLoungeCount = 0;

  let lastExplicitKind = null;
  let lastCompletedType = null;
  let lastActKind = null;
  let prevActKind = null;
  let lastLoungeKind = null;
  let prevLoungeKind = null;
  let lastSleepPose = null;

  let blinkAt = now + sampleBandAntiClump(cfg.blinkBands, -1, rand).value * 0.72;
  let blinkUntil = -1e12;
  let doubleBlinkAt = 0;

  let wasZenSit = false;
  let zenNodStart = now;
  let zenNodDur = sampleRange(cfg.zenNodMinMs, cfg.zenNodMaxMs, rand);
  let lastTier = "buffer";

  function clearGlance() {
    glance = { active: false, gazeX: 0, gazeY: 0, turn: 0, tilt: 0 };
    glanceHoldUntil = -1e12;
  }

  function armQuietBuffer(t) {
    lastActiveAt = Math.max(lastActiveAt, t);
    quietBufferMs = Math.max(cfg.quietBufferMinMs, sampleTriangular(cfg.quietBufferMinMs, cfg.quietBufferMaxMs, rand));
    quietUntil = t + quietBufferMs;
    nextExplicitAt = Math.max(
      quietUntil + 1000,
      t + cfg.mediumIdleStartMs + sampleRange(cfg.firstActExtraMinMs, cfg.firstActExtraMaxMs, rand),
    );
    const earSample = sampleBandAntiClump(cfg.earFlickBands, lastEarBand, rand);
    lastEarBand = earSample.bandIdx;
    nextEarFlickAt = quietUntil + earSample.value * 0.55;

    const glanceSample = sampleBandAntiClump(cfg.glanceWaitBands, lastGlanceBand, rand);
    lastGlanceBand = glanceSample.bandIdx;
    nextGlanceAt = quietUntil + glanceSample.value * 0.55;
    deepLoungeCount = 0;
  }

  function sampleExplicitCooldown() {
    const res = sampleBandAntiClump(cfg.explicitCooldownBands, lastCooldownBand, rand);
    lastCooldownBand = res.bandIdx;
    return Math.max(cfg.explicitCooldownFloorMs, res.value);
  }

  function notifyInteraction(t) {
    activeAct = null;
    activeLounge = null;
    activeSleepPose = null;
    wasAsleep = false;
    wasActiveBusy = false;
    clearGlance();
    armQuietBuffer(t);
  }

  function stepBlink(t) {
    if (t >= blinkAt) {
      const closeDur = sampleRange(cfg.blinkCloseMinMs, cfg.blinkCloseMaxMs, rand);
      blinkUntil = t + closeDur;
      const nextInt = sampleBandAntiClump(cfg.blinkBands, lastBlinkBand, rand);
      lastBlinkBand = nextInt.bandIdx;
      blinkAt = t + nextInt.value;
      if (rand() < cfg.doubleBlinkProb && nextInt.value >= 3400) {
        doubleBlinkAt = t + sampleRange(cfg.doubleBlinkGapMinMs, cfg.doubleBlinkGapMaxMs, rand);
      }
    }
    if (doubleBlinkAt > 0 && t >= doubleBlinkAt) {
      doubleBlinkAt = 0;
      blinkUntil = t + sampleRange(98, 122, rand);
    }
    return {
      blinkClosed: t < blinkUntil,
      doubleBlinkPending: doubleBlinkAt > 0,
    };
  }

  function stepZenNod(t, zenActive) {
    if (!zenActive) {
      wasZenSit = false;
      return 0;
    }
    if (!wasZenSit) {
      wasZenSit = true;
      zenNodStart = t;
      zenNodDur = sampleRange(cfg.zenNodMinMs, cfg.zenNodMaxMs, rand);
    }
    let u = (t - zenNodStart) / Math.max(1000, zenNodDur);
    if (u >= 1) {
      const mid = (cfg.zenNodMinMs + cfg.zenNodMaxMs) * 0.5;
      const preferLong = zenNodDur < mid;
      zenNodStart = t;
      zenNodDur = preferLong
        ? sampleRange(mid, cfg.zenNodMaxMs, rand)
        : sampleRange(cfg.zenNodMinMs, mid, rand);
      u = 0;
    }
    return clamp(u, 0, 1);
  }

  function step(t, ctx = {}) {
    const show = ctx.show !== false;
    const hasTangerine = ctx.hasTangerine !== false;
    const sleep = clamp(ctx.sleep || 0, 0, 1);
    const sleepEntering = sleep > 0.15 && !ctx.grabbed && !ctx.peeking && show;
    const activeBusy = Boolean(
      ctx.typing
      || ctx.mousing
      || ctx.hover
      || ctx.petting
      || ctx.grabbed
      || ctx.shielding
      || ctx.cheering
      || ctx.aiWaiting
      || ctx.aiCelebrating
      || ctx.aiThinking
      || ctx.peeking
      || ctx.rhythmActive,
    );

    const recentInputAt = Math.max(
      Number.isFinite(ctx.lastKeyAt) ? ctx.lastKeyAt : -1e12,
      Number.isFinite(ctx.lastMouseAt) ? ctx.lastMouseAt : -1e12,
    );
    if (recentInputAt > lastActiveAt && recentInputAt <= t && !activeBusy) {
      // 捕捉帧间发生过的瞬时点击/轻敲，确保即使未持续跨帧也严格重布安静缓冲期
      activeAct = null;
      activeLounge = null;
      clearGlance();
      armQuietBuffer(recentInputAt);
    }

    let event = null;
    let earFlickSide = 0;
    let tier = "buffer";
    let actKind = null;
    let actU = 0;
    let actEnv = 0;
    let loungeKind = null;
    let loungeU = 0.5;
    let loungeElapsedMs = 0;
    let loungeRemainingMs = 0;

    if (activeBusy) {
      wasActiveBusy = true;
      wasAsleep = false;
      activeSleepPose = null;
      lastActiveAt = Math.max(lastActiveAt, t);
      if (activeAct || activeLounge) {
        activeAct = null;
        activeLounge = null;
      }
      if (glance.active) clearGlance();
      tier = "active";
    } else if (sleepEntering) {
      wasActiveBusy = false;
      if (!wasAsleep) {
        wasAsleep = true;
        if (activeLounge && CAPY_SLEEP_LOUNGE_SET.has(activeLounge.kind)) {
          // 已经处在可入睡休息姿态中时，就地安稳睡着，绝不生硬跳切另一姿势
          activeSleepPose = activeLounge.kind;
        } else {
          activeSleepPose = pickWeightedNonRepeating(
            CAPY_SLEEP_LOUNGES,
            { lastKind: lastSleepPose },
            rand,
          );
        }
        lastSleepPose = activeSleepPose;
        activeAct = null;
        activeLounge = null;
        clearGlance();
        event = { type: "sleep", kind: activeSleepPose, at: t, durationMs: null, tier: "sleep" };
      }
      tier = "sleep";
      loungeKind = activeSleepPose;
      loungeU = 0.5;
    } else {
      if (wasAsleep) {
        wasAsleep = false;
        activeSleepPose = null;
        armQuietBuffer(t);
      } else if (wasActiveBusy) {
        wasActiveBusy = false;
        armQuietBuffer(t);
      }

      const idleMs = Math.max(0, t - lastActiveAt);
      if (!show) {
        activeAct = null;
        activeLounge = null;
        clearGlance();
        tier = "buffer";
      } else if (t < quietUntil) {
        tier = "buffer";
      } else if (idleMs < cfg.mediumIdleStartMs) {
        tier = "light";
      } else if (idleMs < cfg.deepIdleStartMs) {
        tier = "medium";
      } else {
        tier = "deep";
      }

      if (show) {
        // 1. 正在进行的显性动作完整播完（最小驻留与防抢断，绝不被另一待机动作打断）
        if (activeLounge) {
          const u = (t - activeLounge.start) / activeLounge.dur;
          if (u >= 1) {
            lastCompletedType = "lounge";
            activeLounge = null;
            const cooldown = sampleExplicitCooldown();
            nextExplicitAt = t + cooldown;
            nextEarFlickAt = Math.max(nextEarFlickAt, t + 4500);
            nextGlanceAt = Math.max(nextGlanceAt, t + 4500);
          } else {
            loungeKind = activeLounge.kind;
            loungeU = u;
            loungeElapsedMs = Math.max(0, t - activeLounge.start);
            loungeRemainingMs = Math.max(0, activeLounge.dur - loungeElapsedMs);
          }
        } else if (activeAct) {
          const u = (t - activeAct.start) / activeAct.dur;
          if (u >= 1 || (!hasTangerine && activeAct.kind === "balance")) {
            lastCompletedType = "act";
            activeAct = null;
            const cooldown = sampleExplicitCooldown();
            nextExplicitAt = t + cooldown;
            nextEarFlickAt = Math.max(nextEarFlickAt, t + 4000);
            nextGlanceAt = Math.max(nextGlanceAt, t + 4000);
          } else {
            actKind = activeAct.kind;
            actU = u;
            actEnv = smootherstep(0, 0.20, u) * (1 - smootherstep(0.76, 1.0, u));
          }
        } else if ((tier === "medium" || tier === "deep") && t >= nextExplicitAt) {
          // 2. 适时触发下一显性动作：中度空闲仅温和中动作，深度空闲从容切入长驻留休息态
          let wantLounge = false;
          if (tier === "deep") {
            if (deepLoungeCount === 0) {
              wantLounge = idleMs >= cfg.deepIdleStartMs + 22000 || rand() < 0.85;
            } else {
              wantLounge = rand() < cfg.deepIdleLoungeProb;
            }
          }

          if (wantLounge) {
            const firstLoungeBoost = deepLoungeCount === 0
              ? { keyboard_knight: 1.35, zen_sit: 1.30 }
              : null;
            const kind = pickWeightedNonRepeating(
              CAPY_IDLE_LOUNGES,
              { lastKind: lastLoungeKind, prevKind: prevLoungeKind, lastExplicit: lastExplicitKind, boost: firstLoungeBoost },
              rand,
            );
            const dwell = sampleBandAntiClump(cfg.loungeDwellBands, lastLoungeBand, rand);
            lastLoungeBand = dwell.bandIdx;
            prevLoungeKind = lastLoungeKind;
            lastLoungeKind = kind;
            lastExplicitKind = kind;
            deepLoungeCount += 1;
            activeLounge = { kind, start: t, dur: dwell.value };
            clearGlance();
            loungeKind = kind;
            loungeU = 0;
            loungeElapsedMs = 0;
            loungeRemainingMs = dwell.value;
            event = { type: "lounge", kind, at: t, durationMs: dwell.value, tier };
          } else {
            // 佩戴皇冠/耳机/星光环收起小橘子时，自动跳过 balance（顶橘子）动作，绝不对空气顶橘子
            const actPool = hasTangerine
              ? CAPY_IDLE_ACTS
              : CAPY_IDLE_ACTS.filter((k) => k !== "balance");
            const postLoungeBoost = lastCompletedType === "lounge"
              ? (hasTangerine ? { stretch: 1.65, balance: 1.25 } : { stretch: 1.65 })
              : null;
            const kind = pickWeightedNonRepeating(
              actPool,
              { lastKind: lastActKind, prevKind: prevActKind, lastExplicit: lastExplicitKind, boost: postLoungeBoost },
              rand,
            );
            const [dMin, dMax] = cfg.actDurationsMs[kind] || [3200, 4400];
            const dur = sampleRange(dMin, dMax, rand);
            prevActKind = lastActKind;
            lastActKind = kind;
            lastExplicitKind = kind;
            activeAct = { kind, start: t, dur };
            clearGlance();
            actKind = kind;
            actU = 0;
            actEnv = 0;
            event = { type: "act", kind, at: t, durationMs: dur, tier };
          }
        }

        // 3. 轻度及间隙微动作（轻抖耳、柔和张望）：仅在安静直立呼吸期偶发，零打扰专注与缓冲期
        const microAllowed = (tier === "light" || tier === "medium" || tier === "deep") && !activeAct && !activeLounge;
        if (microAllowed && t >= nextEarFlickAt) {
          earFlickSide = rand() < 0.5 ? -1 : 1;
          const earNext = sampleBandAntiClump(cfg.earFlickBands, lastEarBand, rand);
          lastEarBand = earNext.bandIdx;
          nextEarFlickAt = t + earNext.value;
          if (!event) {
            event = { type: "ear_flick", kind: earFlickSide < 0 ? "ear_l" : "ear_r", at: t, durationMs: 380, tier };
          }
        }

        if (!microAllowed || ctx.follow) {
          if (glance.active) clearGlance();
        } else if (glance.active && t >= glanceHoldUntil) {
          clearGlance();
          const gWait = sampleBandAntiClump(cfg.glanceWaitBands, lastGlanceBand, rand);
          lastGlanceBand = gWait.bandIdx;
          nextGlanceAt = t + gWait.value;
        } else if (!glance.active && t >= nextGlanceAt) {
          const dir = lastGlanceSign !== 0 && rand() < 0.65
            ? -lastGlanceSign
            : (rand() < 0.5 ? -1 : 1);
          lastGlanceSign = dir;
          const mag = 0.55 + rand() * 0.45;
          glance = {
            active: true,
            gazeX: dir * (0.09 + mag * 0.08),
            gazeY: (rand() - 0.56) * 0.14,
            turn: dir * (0.06 + mag * 0.065),
            tilt: -dir * (0.024 + mag * 0.026),
          };
          const holdMs = sampleRange(cfg.glanceHoldMinMs, cfg.glanceHoldMaxMs, rand);
          glanceHoldUntil = t + holdMs;
          if (!event) {
            event = { type: "glance", kind: dir < 0 ? "glance_l" : "glance_r", at: t, durationMs: holdMs, tier };
          }
        }
      }
    }

    lastTier = tier;
    const blink = stepBlink(t);
    const zenActive = Boolean(ctx.zenSitActive || loungeKind === "zen_sit");
    const zenNodCycle = stepZenNod(t, zenActive);

    return {
      tier,
      idleMs: Math.max(0, t - lastActiveAt),
      quietBufferMs,
      quietBufferRemainingMs: Math.max(0, quietUntil - t),
      actKind,
      actU,
      actEnv,
      loungeKind,
      loungeU,
      loungeElapsedMs,
      loungeRemainingMs,
      sleepPose: activeSleepPose,
      blinkClosed: blink.blinkClosed,
      doubleBlinkPending: blink.doubleBlinkPending,
      earFlickSide,
      glance,
      zenNodCycle,
      event,
    };
  }

  return {
    notifyInteraction,
    step,
    stepZenNod,
    getState: () => ({
      tier: lastTier,
      lastActiveAt,
      quietBufferMs,
      quietUntil,
      nextExplicitAt,
      activeAct: activeAct ? { ...activeAct } : null,
      activeLounge: activeLounge ? { ...activeLounge } : null,
      activeSleepPose,
      lastExplicitKind,
      lastActKind,
      lastLoungeKind,
      lastSleepPose,
      deepLoungeCount,
      glance: { ...glance },
    }),
  };
}

export function evalCubicArcLength(c0, c1, c2, c3, steps = 32) {
  let len = 0;
  let px = c0.x;
  let py = c0.y;
  let pz = c0.z;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const b0 = mt * mt * mt;
    const b1 = 3 * mt * mt * t;
    const b2 = 3 * mt * t * t;
    const b3 = t * t * t;
    const nx = b0 * c0.x + b1 * c1.x + b2 * c2.x + b3 * c3.x;
    const ny = b0 * c0.y + b1 * c1.y + b2 * c2.y + b3 * c3.y;
    const nz = b0 * c0.z + b1 * c1.z + b2 * c2.z + b3 * c3.z;
    len += Math.hypot(nx - px, ny - py, nz - pz);
    px = nx;
    py = ny;
    pz = nz;
  }
  return len;
}

function createCapyMouseShellGeometry(isLow) {
  const wSeg = isLow ? 22 : 36;
  const hSeg = isLow ? 16 : 24;
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const len = Math.hypot(vx, vy, vz) || 1;
    const ux = vx / len;
    const uy = vy / len;
    const uz = vz / len;
    const z = uz * MOUSE_RZ;
    const rx = MOUSE_RX_BASE * mouseWidthFactor(uz);
    const x = ux * rx;
    const archH = mouseArchH(uz);
    const y =
      uy >= 0
        ? MOUSE_SKIRT_Y + Math.pow(uy, 0.86) * (archH - MOUSE_SKIRT_Y)
        : MOUSE_SKIRT_Y * (1 - Math.pow(-uy, 0.68));
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  weldSphereSeamNormals(geo, wSeg, hSeg);
  return geo;
}

function createCapyMouseRimGeometry(shellGeo, thickness = 0.016) {
  const rimGeo = shellGeo.clone();
  const pos = rimGeo.attributes.position;
  const nor = rimGeo.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + nor.getX(i) * thickness;
    const y = Math.max(-0.008, pos.getY(i) + nor.getY(i) * thickness);
    const z = pos.getZ(i) + nor.getZ(i) * thickness;
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  return rimGeo;
}

function createCapyMouseMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLightDir: { value: CAPY_LIGHT_DIR() },
      uClick: { value: 0.0 },
      uHitColor: { value: new THREE.Color(KB_PAL.hit) },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vNormalView = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uLightDir;
      uniform float uClick;
      uniform vec3 uHitColor;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      ${CAPY_GLSL_COMMON}

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float ndv = max(dot(n, v), 0.0);

        float creaseZ = 0.042 - 0.22 * vLocalPos.x * vLocalPos.x;

        vec3 skirtCol = shadeVinyl(
          vec3(0.996, 0.875, 0.495),
          vec3(0.915, 0.725, 0.295),
          vec3(1.000, 0.945, 0.690),
          vec3(0.840, 0.610, 0.215),
          ndl,
          ndv,
          0.20
        );
        vec3 palmCol = shadeVinyl(
          vec3(1.000, 0.942, 0.785),
          vec3(0.945, 0.815, 0.575),
          vec3(1.000, 0.985, 0.900),
          vec3(0.885, 0.695, 0.405),
          ndl,
          ndv,
          0.18
        );
        vec3 btnCol = shadeVinyl(
          vec3(1.000, 0.988, 0.945),
          vec3(0.942, 0.865, 0.735),
          vec3(1.000, 1.000, 0.995),
          vec3(0.900, 0.780, 0.590),
          ndl,
          ndv,
          0.15
        );

        vec3 hitSrgb = pow(clamp(uHitColor, 0.0, 1.0), vec3(1.0 / 2.2));
        vec3 clickLit = shadeVinyl(
          mix(vec3(1.000, 0.988, 0.945), hitSrgb, 0.42),
          mix(vec3(0.942, 0.865, 0.735), hitSrgb * 0.84, 0.42),
          vec3(1.000, 0.975, 0.935),
          mix(vec3(0.900, 0.780, 0.590), hitSrgb * 0.78, 0.42),
          ndl,
          ndv,
          0.16
        );
        btnCol = mix(btnCol, clickLit, clamp(uClick, 0.0, 1.0));

        float upperMask = aa(vLocalPos.y - 0.058);
        float frontMask = aa(vLocalPos.z - creaseZ);
        vec3 col = mix(skirtCol, mix(palmCol, btnCol, frontMask), upperMask);

        float citrusAO = smoothstep(0.04, 0.12, vLocalPos.y)
          * (1.0 - smoothstep(0.45, 1.15, length((vLocalPos.xz - vec2(0.0, -0.110)) / vec2(0.088, 0.088))));
        col = mix(col, vec3(0.86, 0.64, 0.32), citrusAO * 0.26 * upperMask * (1.0 - frontMask));

        float dSkirt = 0.0038 - abs(vLocalPos.y - 0.058);
        float dCrease = min(0.0046 - abs(vLocalPos.z - creaseZ), vLocalPos.y - 0.056);
        float dSplit = min(0.0046 - abs(vLocalPos.x), min(vLocalPos.z - creaseZ, vLocalPos.y - 0.054));
        float seamD = max(dSkirt, max(dCrease, dSplit));

        col = mix(col, col * vec3(0.91, 0.86, 0.81), aa(seamD + 0.0055) * 0.55);
        col = mix(col, vec3(0.55, 0.31, 0.13), aa(seamD));

        float spec = smoothstep(0.68, 0.96, ndl) * smoothstep(0.08, 0.18, vLocalPos.y);
        col = mix(col, vec3(1.0, 0.995, 0.97), spec * 0.16);

        gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function buildMiniTangerineEmblem3D(orangeMat, stemMat, inkMat) {
  const grp = new THREE.Group();
  const bodyGeo = createTangerineGeometry(16, 12);
  const rim = new THREE.Mesh(bodyGeo, inkMat);
  rim.scale.set(0.405, 0.34, 0.405);
  const orange = new THREE.Mesh(bodyGeo, orangeMat);
  orange.scale.set(0.36, 0.30, 0.36);

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0075, 0.022, 8), stemMat);
  stem.position.set(0.002, 0.041, 0);
  stem.rotation.z = -0.18;

  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, 0);
  leafShape.bezierCurveTo(0.018, 0.006, 0.032, 0.024, 0.026, 0.036);
  leafShape.bezierCurveTo(0.012, 0.032, -0.002, 0.016, 0, 0);
  const leafGeo = new THREE.ExtrudeGeometry(leafShape, { depth: 0.007, bevelEnabled: false, curveSegments: 6 });
  const leafMat = createCapyVelvetMaterial(
    "vec3(0.485, 0.745, 0.245)",
    "vec3(0.325, 0.560, 0.145)",
    "vec3(0.625, 0.860, 0.360)",
    "vec3(0.265, 0.440, 0.110)",
    0.18,
  );
  const leaf = new THREE.Mesh(leafGeo, leafMat);
  leaf.position.set(0.004, 0.036, -0.002);
  leaf.rotation.set(0.18, 0.15, -0.35);
  const leafRim = new THREE.Mesh(leafGeo, inkMat);
  leafRim.position.copy(leaf.position);
  leafRim.rotation.copy(leaf.rotation);
  leafRim.scale.set(1.22, 1.18, 1.35);

  grp.add(rim, orange, stem, leafRim, leaf);
  return grp;
}

/* ==================== 待机打盹 Zzz / 梦想泡泡 / 呼噜鼻泡 ==================== */

function createZzzTexture() {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  g.clearRect(0, 0, size, size);
  g.save();
  g.translate(size * 0.5, size * 0.52);
  g.rotate(-0.10);

  // 胖润手绘卡通 Z
  g.beginPath();
  g.moveTo(-54, -58);
  g.lineTo(54, -58);
  g.lineTo(-52, 56);
  g.lineTo(56, 56);
  g.lineJoin = "round";
  g.lineCap = "round";
  g.lineWidth = 52;
  g.strokeStyle = "#8a4614";
  g.stroke();

  const grad = g.createLinearGradient(0, -76, 0, 76);
  grad.addColorStop(0, "#fffef6");
  grad.addColorStop(0.55, "#ffe9a8");
  grad.addColorStop(1, "#ffca5c");
  g.lineWidth = 30;
  g.strokeStyle = grad;
  g.stroke();

  // 顶部可爱小高光
  g.beginPath();
  g.moveTo(-42, -62);
  g.lineTo(22, -62);
  g.lineWidth = 8;
  g.strokeStyle = "rgba(255, 255, 255, 0.85)";
  g.stroke();
  g.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

function createDreamBubbleTexture() {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  const cx = size * 0.5;
  const cy = size * 0.5;
  const r = size * 0.42;

  const fill = g.createRadialGradient(cx - r * 0.25, cy - r * 0.28, r * 0.08, cx, cy, r);
  fill.addColorStop(0, "rgba(255, 255, 255, 0.14)");
  fill.addColorStop(0.56, "rgba(232, 248, 255, 0.28)");
  fill.addColorStop(0.80, "rgba(255, 236, 190, 0.68)");
  fill.addColorStop(0.92, "rgba(168, 118, 52, 0.85)");
  fill.addColorStop(0.985, "rgba(168, 118, 52, 0.0)");
  g.fillStyle = fill;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();

  g.beginPath();
  g.arc(cx, cy, r - 2.5, -Math.PI * 0.82, -Math.PI * 0.36);
  g.lineCap = "round";
  g.lineWidth = 6.5;
  g.strokeStyle = "rgba(255, 255, 255, 0.92)";
  g.stroke();

  g.beginPath();
  g.arc(cx + r * 0.36, cy + r * 0.36, r * 0.11, 0, Math.PI * 2);
  g.fillStyle = "rgba(255, 255, 255, 0.72)";
  g.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

function createSnoreBubbleMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uOpacity: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vNormalView = normalize(normalMatrix * normalize(normal));
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndv = max(dot(n, v), 0.0);
        float fresnel = pow(1.0 - ndv, 2.0);
        float spec1 = pow(max(dot(n, normalize(vec3(-0.42, 0.64, 0.64))), 0.0), 30.0);
        float spec2 = pow(max(dot(n, normalize(vec3(0.45, -0.35, 0.82))), 0.0), 18.0) * 0.35;
        vec3 col = mix(vec3(0.90, 0.96, 1.0), vec3(1.0, 0.95, 0.82), smoothstep(-0.3, 0.7, n.y));
        col = mix(col, vec3(1.0), clamp(spec1 + spec2, 0.0, 1.0));
        float alpha = clamp((0.18 + fresnel * 0.70 + spec1 * 0.80) * uOpacity, 0.0, 0.94);
        gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), alpha);
        #include <colorspace_fragment>
      }
    `,
  });
}

/* ==================== 3D 水豚噜噜键盘宠主入口 ==================== */

export function createCapybaraLive(canvas) {
  const urlPerf = typeof location !== "undefined" ? new URLSearchParams(location.search).get("perf") : null;
  let initialTier = urlPerf === "low" || urlPerf === "high"
    ? urlPerf
    : ((navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4 ? "low" : "high");

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      stencil: true,
      preserveDrawingBuffer: false,
      powerPreference: initialTier === "low" ? "low-power" : "default",
    });
  } catch (err) {
    console.warn("live3d-capybara unavailable", err);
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
  let maxDpr = curTier === "low" ? 1.5 : 2;
  const isLow = curTier === "low";
  const curveSegs = isLow ? 3 : 5;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(31, 1, 0.1, 60);
  camera.position.set(0, 2.68, 8.05);
  camera.lookAt(0, 1.22, 0.08);

  /* ---------- 水豚噜噜柑橘禅意键鼠桌搭 ---------- */
  const keyList = [];
  const board = new THREE.Group();
  scene.add(board);

  const unitGeo = roundedSlab(UNIT - 0.024, UNIT - 0.024, 0.04, 0.086, curveSegs);
  const accentLabels = new Set(["ret", "`"]);
  const modLabels = new Set(["tab", "caps", "shift", "ctrl", "alt", "cmd", "del"]);
  const keySpecs = [];

  ROWS.forEach((row, r) => {
    const units = row.reduce((sum, [, w]) => sum + w, 0);
    let cursor = -units / 2;
    for (const [label, w] of row) {
      const sx = DESK_DX - (cursor + w / 2) * UNIT;
      const sz = Z0 + (ROWS.length - 1 - r + 0.5) * UNIT;
      const base = accentLabels.has(label)
        ? KB_PAL.accent
        : modLabels.has(label)
          ? KB_PAL.mod
          : KB_PAL.key;
      keySpecs.push({
        label,
        x: sx,
        z: sz,
        w,
        baseColor: new THREE.Color(base),
        text: SHOW[label] ?? label,
        faceW: Math.min(w * UNIT - 0.042, 0.42),
        faceD: UNIT - 0.042,
      });
      cursor += w;
    }
  });

  const capMat = new THREE.ShaderMaterial({
    vertexShader: `
      varying vec3 vColor;
      varying float vTop;
      void main() {
        #ifdef USE_INSTANCING_COLOR
          vColor = instanceColor;
        #else
          vColor = vec3(1.0);
        #endif
        vTop = step(0.5, normal.y);
        vec4 localPos = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          localPos = instanceMatrix * localPos;
        #endif
        gl_Position = projectionMatrix * modelViewMatrix * localPos;
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vTop;
      void main() {
        // 顶面保持亮洁白/橘，四侧微收暖棕壁影，低仰角下颗颗键帽棱角分明不融糊
        vec3 sideCol = vColor * vec3(0.82, 0.75, 0.66);
        vec3 col = mix(sideCol, vColor, vTop);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const capMesh = new THREE.InstancedMesh(unitGeo, capMat, keySpecs.length);
  capMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const keyDummy = new THREE.Object3D();
  const maxAniso = renderer.capabilities?.getMaxAnisotropy?.() || 1;
  const atlas = buildLegendAtlas(keySpecs, 1024, maxAniso);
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
    const fy = 0.02 + 0.090;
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
  legendGeo.setAttribute("position", new THREE.BufferAttribute(legendPos, 3));
  legendGeo.setAttribute("uv", new THREE.BufferAttribute(legendUv, 2));
  legendGeo.setIndex(legendIdx);
  board.add(capMesh, new THREE.Mesh(legendGeo, new THREE.MeshBasicMaterial({ map: atlas.tex, transparent: true })));

  const boardW = 15.2 * UNIT + 0.24;
  const boardD = 5 * UNIT + 0.24;
  const KB_CX = DESK_DX;
  const KB_CZ = Z0 + 2.5 * UNIT;
  const KB_CORNERS = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-0.02, 0.11]) {
      for (const sz of [-1, 1]) {
        KB_CORNERS.push(V(KB_CX + sx * (boardW * 0.5), sy, KB_CZ + sz * (boardD * 0.5)));
      }
    }
  }
  const kbEuler = new THREE.Euler(0, 0, 0, "YXZ");
  const kbQuat = new THREE.Quaternion();
  const kbTmpCorner = V(0, 0, 0);
  const kbCenterRot = V(0, 0, 0);
  const boardDeck = new THREE.Mesh(roundedSlab(boardW + 0.08, boardD + 0.08, 0.15, 0.05, curveSegs), flat(KB_PAL.board));
  boardDeck.position.set(DESK_DX, -0.022, Z0 + 2.5 * UNIT);
  const boardBase = new THREE.Mesh(roundedSlab(boardW, boardD, 0.13, 0.072, curveSegs), flat(KB_PAL.deck));
  boardBase.position.set(DESK_DX, 0, Z0 + 2.5 * UNIT);
  board.add(boardDeck, boardBase);

  const tangerineMat = createCapyVelvetMaterial(
    "vec3(1.000, 0.748, 0.150)",
    "vec3(0.960, 0.530, 0.050)",
    "vec3(1.000, 0.890, 0.400)",
    "vec3(0.880, 0.430, 0.030)",
    0.20,
  );
  const stemMat = createCapyVelvetMaterial(
    "vec3(0.435, 0.620, 0.220)",
    "vec3(0.290, 0.445, 0.130)",
    "vec3(0.560, 0.750, 0.320)",
    "vec3(0.240, 0.370, 0.100)",
    0.18,
  );

  const MOUSE_AT = V(CAPY_DESK_LAYOUT.mouseAtX, 0, CAPY_DESK_LAYOUT.mouseAtZ);
  const mouse = new THREE.Group();
  mouse.position.copy(MOUSE_AT);
  mouse.scale.set(1, CAPY_DESK_LAYOUT.mouseScaleY, 1);
  const mouseMat = createCapyMouseMaterial();
  const mouseGeo = createCapyMouseShellGeometry(isLow);
  const mouseBody = new THREE.Mesh(mouseGeo, mouseMat);
  const mouseRim = new THREE.Mesh(
    createCapyMouseRimGeometry(mouseGeo, 0.016),
    new THREE.MeshBasicMaterial({ color: MOUSE_RIM, side: THREE.BackSide }),
  );

  const wz = 0.160;
  const wy = evalMouseShellUpperY(0, wz);
  const wSlope = Math.atan2(
    evalMouseShellUpperY(0, wz - 0.025) - evalMouseShellUpperY(0, wz + 0.025),
    0.05,
  );
  const wheelMount = new THREE.Group();
  wheelMount.position.set(0, wy, wz);
  wheelMount.rotation.x = wSlope;
  const wheelBezel = new THREE.Mesh(roundedSlab(0.058, 0.112, 0.028, 0.014, 6), flat(0x7a461c));
  wheelBezel.position.y = -0.008;
  const wheelChannel = new THREE.Mesh(roundedSlab(0.044, 0.096, 0.021, 0.015, 6), flat(0x522a0f));
  wheelChannel.position.y = -0.007;
  const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.034, isLow ? 12 : 18), flat(KB_PAL.accent));
  wheel.rotation.z = Math.PI / 2;
  wheel.position.set(0, 0.002, 0);
  const wheelRingGeo = new THREE.TorusGeometry(0.0244, 0.0020, 6, isLow ? 12 : 16);
  const wheelRingMat = flat(0xc85810);
  for (const ry of [-0.009, 0, 0.009]) {
    const ring = new THREE.Mesh(wheelRingGeo, wheelRingMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = ry;
    wheel.add(ring);
  }
  wheelMount.add(wheelBezel, wheelChannel, wheel);

  const cz = -0.110;
  const cy = evalMouseShellUpperY(0, cz);
  const mouseCitrus = buildMiniTangerineEmblem3D(
    tangerineMat,
    stemMat,
    new THREE.MeshBasicMaterial({ color: MOUSE_RIM, side: THREE.BackSide }),
  );
  mouseCitrus.position.set(0, cy + 0.014, cz);
  mouseCitrus.rotation.set(0.28, 0.08, 0);
  mouse.add(mouseBody, mouseRim, wheelMount, mouseCitrus);
  scene.add(mouse);

  /* ==================== 水豚噜噜柔雾 3D 一体式骨架 ==================== */
  const pet = new THREE.Group();
  pet.position.set(0, 0, PET_Z);
  pet.scale.setScalar(PET_SCALE);
  scene.add(pet);

  const upper = new THREE.Group();
  pet.add(upper);

  const coverInk = { value: 0 };
  const handMat = createCapyHandMaterial(coverInk);
  const headFurMat = createCapyHeadMaterial();
  const bodyMat = createCapyBodyMaterial(coverInk);

  const hitHeadMeshes = [];
  const hitBodyMeshes = [];

  function addPart(parent, geo, mat, targetList = null, order = 1) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = order;
    parent.add(mesh);
    if (targetList) targetList.push(mesh);
    return mesh;
  }

  // 1. 实测饱满厚胸与双臂一体成型流形（SDF Surface Nets + 轻柔陶土肩线）+ 短裤 + 矮黄短腿
  const TORSO_POS = V(0, 0.76, 0.01);
  const TORSO_INV_QUAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-TORSO_TILT_X, 0, 0));
  const WAIST_PIV = V(0, WAIST_PIVOT_Y, WAIST_PIVOT_Z);
  function upperToTorso(vIn, vOut) {
    return vOut.copy(vIn).sub(TORSO_POS).applyQuaternion(TORSO_INV_QUAT);
  }

  const torso = new THREE.Group();
  torso.position.copy(TORSO_POS);
  torso.rotation.x = TORSO_TILT_X;
  upper.add(torso);

  const waistPivot = new THREE.Group();
  waistPivot.position.copy(WAIST_PIV);
  torso.add(waistPivot);

  const torsoGeo = createCapyUpperBodyGeometry(isLow);
  const bodyMesh = addPart(torso, torsoGeo, bodyMat, hitBodyMeshes, 1);
  bodyMesh.frustumCulled = false;

  const legGeo = createCapyLegGeometry(isLow ? 14 : 20, isLow ? 14 : 22);
  const legNodes = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group();
    const lMat = createCapyLegMaterial();
    leg.position.set(s * 0.318, -0.24, 0.02);
    leg.rotation.set(0.02, s * 0.04, 0);
    const legMesh = addPart(leg, legGeo, lMat, hitBodyMeshes, 1);
    legMesh.frustumCulled = false;
    torso.add(leg);
    legNodes.push({
      side: s,
      grp: leg,
      mat: lMat,
      baseX: s * 0.318,
      baseY: -0.24,
      baseRx: 0.02,
      baseRy: s * 0.04,
      baseRz: 0,
      posX: s * 0.318,
      posY: -0.24,
      posZ: 0.02,
      scaleXZ: 1,
      scaleY: 1,
      kneeBend: 0,
      kneeCounterZ: 0,
    });
  }

  // 2. 纯正全凸梨形豚头 + 独立 3D 球面眼球 + 圆润钝头小拇指耳 + 紧贴饱满金橘
  const HEAD_IN_WAIST = upperToTorso(V(0, 1.620, 0.02), V(0, 0, 0)).sub(WAIST_PIV);
  const head = new THREE.Group();
  head.position.copy(HEAD_IN_WAIST);
  head.rotation.set(BASE_HEAD_PITCH - TORSO_TILT_X, 0, 0);
  waistPivot.add(head);

  const headGeo = createCapyHeadGeometry(isLow ? 52 : 72, isLow ? 40 : 56);
  addPart(head, headGeo, headFurMat, hitHeadMeshes, 1);

  // 2.0 左右独立 3D 球面眼球（1:1 像素重合参考图眼位、眼距与正圆清澈眼神）
  const eyeGeo = new THREE.SphereGeometry(1, isLow ? 16 : 24, isLow ? 12 : 18);
  const eyeMats = [];
  const eyeCenters = {};
  for (const side of [-1, 1]) {
    const eMat = createCapyEyeMaterial(side);
    const eyeMesh = addPart(head, eyeGeo, eMat, hitHeadMeshes, 2);
    eyeMesh.position.set(side * 0.272, 0.314, 0.518);
    eyeCenters[side < 0 ? "L" : "R"] = eyeMesh.position;
    // 贴合头部曲面切向（朝上前方）；横向椭圆眼整体斜置 EYE_TILT，鼻梁一端略高（参考图萌眼）
    eyeMesh.rotation.set(-0.52, side * 0.36, -side * EYE_TILT, "YXZ");
    eyeMesh.scale.set(0.104, 0.097, 0.036);
    eyeMats.push(eMat);
  }

  // 2.1 上颅两侧圆润钝顶小豆瓣耳（1:1 重合参考图耳廓，绝无尖刺三角感）
  const earGeo = createCapyEarGeometry(isLow ? 14 : 20, isLow ? 12 : 16);
  const earNodes = [];
  for (const side of [-1, 1]) {
    const earPivot = new THREE.Group();
    earPivot.position.set(side * 0.478, 0.350, -0.02);
    earPivot.rotation.set(0.06, side * 0.40, -side * 0.60);
    const eMat = createCapyEarMaterial(side);
    addPart(earPivot, earGeo, eMat, hitHeadMeshes, 1);
    head.add(earPivot);
    earNodes.push({
      side,
      pivot: earPivot,
      baseRz: -side * 0.60,
      rz: -side * 0.60,
      rzVel: 0,
    });
  }

  // 2.2 头顶正中饱满宽润金橘 + 胖润嫩绿芽蒂（1:1 贴合参考图高圆颅顶与橘蒂比例）
  const headCrownY = evalCapyHeadPoint(0, 1, 0)[1];
  const tanBaseY = headCrownY + 0.050;
  const tangerinePivot = new THREE.Group();
  tangerinePivot.position.set(0, tanBaseY, 0.0);
  head.add(tangerinePivot);

  const tangerineGeo = createTangerineGeometry(isLow ? 18 : 26, isLow ? 14 : 20);
  addPart(tangerinePivot, tangerineGeo, tangerineMat, hitHeadMeshes, 2);

  const stemGeo = new THREE.SphereGeometry(1, 12, 10);
  const stemPos = stemGeo.attributes.position;
  for (let i = 0; i < stemPos.count; i++) {
    const sx = stemPos.getX(i), sy = stemPos.getY(i), sz = stemPos.getZ(i);
    const sr = mix(0.016, 0.023, smooth(-0.85, 0.55, sy));
    stemPos.setXYZ(i, sx * sr, sy * 0.040, sz * sr * 0.90);
  }
  stemPos.needsUpdate = true;
  stemGeo.computeVertexNormals();
  const stemMesh = addPart(tangerinePivot, stemGeo, stemMat, hitHeadMeshes, 2);
  stemMesh.position.set(0.004, 0.148, 0);
  stemMesh.rotation.z = -0.09;

  const tanState = { rx: 0, rxVel: 0, rz: 0, rzVel: 0, y: tanBaseY, yVel: 0 };

  // 3. 头侧悬浮小柑橘星光与嫩叶 + 打盹鼻泡与世界空间 Zzz / 梦想泡泡
  const sparklesGroup = new THREE.Group();
  head.add(sparklesGroup);
  const sp1 = createSparkleDiamondMesh(0.092, CAPY_PAL.SPARKLE);
  sp1.position.set(0.96, 0.44, 0.14);
  const sp2 = createCitrusLeafMesh(0.088);
  sp2.position.set(-0.94, -0.12, 0.16);
  sp2.rotation.z = 0.42;
  sparklesGroup.add(sp1, sp2);

  const snoreBubbleMat = createSnoreBubbleMaterial();
  const snoreBubbleMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.145, isLow ? 14 : 22, isLow ? 12 : 18),
    snoreBubbleMat,
  );
  snoreBubbleMesh.position.set(0.24, -0.08, 0.94);
  snoreBubbleMesh.renderOrder = 6;
  snoreBubbleMesh.visible = false;
  head.add(snoreBubbleMesh);

  const zzzTex = createZzzTexture();
  const dreamBubbleTex = createDreamBubbleTexture();
  const sleepFxGroup = new THREE.Group();
  sleepFxGroup.visible = false;
  scene.add(sleepFxGroup);

  const zzzSprites = [];
  for (let i = 0; i < 3; i++) {
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: zzzTex,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        opacity: 0,
      }),
    );
    sp.renderOrder = 8;
    sleepFxGroup.add(sp);
    zzzSprites.push(sp);
  }
  const dreamBubbles = [];
  for (let i = 0; i < 2; i++) {
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: dreamBubbleTex,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        opacity: 0,
      }),
    );
    sp.renderOrder = 7;
    sleepFxGroup.add(sp);
    dreamBubbles.push(sp);
  }
  const zzzAnchor = V(0, 0, 0);

  // 4. GPU 四元数 SLERP 驱动的一体生长肩臂蒙皮 + 拳头/四指爪挂载代理 + 隐藏射线检测体
  const SHOULDER = { L: V(-0.50, 1.00, 0.02), R: V(0.50, 1.00, 0.02) };
  const BIND_SHOULDER = {
    L: V(-BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z),
    R: V(BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z),
  };
  const TYPE_SHOULDER = { L: V(-0.50, 0.20, 0.09), R: V(0.50, 0.20, 0.09) };
  const MOUSE_SHOULDER = {
    L: V(CAPY_MOUSE_SHOULDER_L.x, CAPY_MOUSE_SHOULDER_L.y, CAPY_MOUSE_SHOULDER_L.z),
    R: V(BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z),
  };
  const CHEER_SHOULDER = { L: V(-0.52, 0.36, 0.01), R: V(0.52, 0.36, 0.01) };
  // 捂眼时原生肩根锁死于 BIND_SHOULDER，用一体三次贝塞尔曲线自然绕圆颊温柔捂眼（零外贴肘部零件）
  const COVER_PIVOT = { L: V(-BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z), R: V(BIND_SHOULDER_X, BIND_SHOULDER_Y, BIND_SHOULDER_Z) };
  const BIND_DIR = {
    L: V(-BIND_DX, BIND_DY, BIND_DZ),
    R: V(BIND_DX, BIND_DY, BIND_DZ),
  };
  const REST = { L: V(-0.678, 0.462, 0.16), R: V(0.678, 0.462, 0.16) };
  const DESK_IDLE = { L: V(-0.684, 0.470, 0.17), R: V(0.684, 0.470, 0.17) };
  const HOVER = { L: V(-0.68, 0.84, 0.52), R: V(0.68, 0.84, 0.52) };

  const armHitGeo = new THREE.CylinderGeometry(0.11, 0.10, ARM_LEN, 8);
  armHitGeo.translate(0, ARM_LEN * 0.5, 0);
  const armHitMat = new THREE.MeshBasicMaterial({ visible: false });
  const relaxedHandGeoL = buildSculptedHandGeometry(evalRelaxedHand, isLow);
  const relaxedHandGeoR = mirrorHandGeometryZ(relaxedHandGeoL);
  const relaxedHandGeo = { L: relaxedHandGeoL, R: relaxedHandGeoR };

  const pawRig = {};
  for (const side of ["L", "R"]) {
    const pivot = new THREE.Group();
    pivot.position.copy(BIND_SHOULDER[side]).sub(WAIST_PIV);
    addPart(pivot, armHitGeo, armHitMat, hitBodyMeshes, 1);

    const wristMount = new THREE.Group();
    wristMount.position.set(0, BIND_ARM_SEG, 0);
    pivot.add(wristMount);

    const wristJoint = new THREE.Group();
    wristMount.add(wristJoint);

    const relaxedGrp = addPart(wristJoint, relaxedHandGeo[side], handMat, null, 2);



    waistPivot.add(pivot);
    pawRig[side] = {
      side,
      pivot,
      wristMount,
      wristJoint,
      relaxedGrp,
      scaleXZ: 1,
      scaleY: 1,
      pos: REST[side].clone(),
      from: REST[side].clone(),
      to: REST[side].clone(),
      tapAt: -1e9,
      keys: new Set(),
      landed: true,
      worldX: 0,
      worldZ: 0,
      wristRx: 0,
      bend: V(0, 0, 0),
    };
  }

  const armRef = V(0, 0, 1);
  const armUp = V(0, 0, 0);
  const armSide = V(0, 0, 0);
  const armFwd = V(0, 0, 0);
  const armTipWorld = V(0, 0, 0);
  const armTipLocal = V(0, 0, 0);
  const armPivCurr = V(0, 0, 0);
  const armQuat = new THREE.Quaternion();
  const armMat4 = new THREE.Matrix4();
  const armEndTang = V(0, 0, 0);
  const armEndQuat = new THREE.Quaternion();
  const armPivotInvQ = new THREE.Quaternion();
  const armBendZero = V(0, 0, 0);
  const armBendGoal = V(0, 0, 0);
  const edgeShoulderTmp = V(0, 0, 0);
  const coverView = V(0, 0, 0);
  const coverTip = V(0, 0, 0);
  const shieldTipTorso = V(0, 0, 0);
  const cubC0 = V(0, 0, 0);
  const cubC1 = V(0, 0, 0);
  const cubC2 = V(0, 0, 0);
  const cubC3 = V(0, 0, 0);
  const dbgPalmWorldL = V(0, 0, 0);
  const dbgPalmWorldR = V(0, 0, 0);
  const dbgMouseTopWorld = V(0, 0, 0);
  const cubTang = V(0, 0, 0);
  const cubSide = V(0, 0, 0);
  const cubFwd = V(0, 0, 0);
  const cubRef = V(0, 0, 0);
  const cubMat4 = new THREE.Matrix4();
  function poseArm(
    arm,
    tipPtUpper,
    thickBoost = 1.0,
    maxStretch = 1.14,
    cheerAmt = 0,
    typeAmt = 0,
    cover = 0,
    mouseAmt = 0,
    bendVec = armBendZero,
    edgeShoulderPiv = null,
  ) {
    armTipWorld.copy(tipPtUpper);
    upper.localToWorld(armTipWorld);
    waistPivot.worldToLocal(armTipLocal.copy(armTipWorld));
    armTipLocal.add(WAIST_PIV);
    armPivCurr.lerpVectors(BIND_SHOULDER[arm.side], TYPE_SHOULDER[arm.side], typeAmt * (1 - cheerAmt));
    if (mouseAmt > 0.001) {
      armPivCurr.lerp(MOUSE_SHOULDER[arm.side], mouseAmt * (1 - typeAmt) * (1 - cheerAmt));
    }
    armPivCurr.lerp(CHEER_SHOULDER[arm.side], cheerAmt);
    if (edgeShoulderPiv) {
      armPivCurr.add(edgeShoulderPiv).sub(BIND_SHOULDER[arm.side]);
    }
    armPivCurr.lerp(COVER_PIVOT[arm.side], cover);
    armUp.subVectors(armTipLocal, armPivCurr);
    const dist = armUp.length();
    if (dist > 1e-5) {
      armUp.divideScalar(dist);
      armQuat.setFromUnitVectors(BIND_DIR[arm.side], armUp);
      if (armQuat.w < 0) {
        armQuat.set(-armQuat.x, -armQuat.y, -armQuat.z, -armQuat.w);
      }
      const sSign = arm.side === "L" ? -1 : 1;
      const zSign = -sSign;
      const fwdAmt = smooth(0.35, 0.68, armUp.z) * smooth(0.48, -0.05, armUp.y);
      armRef.set(0, zSign * fwdAmt, zSign * (1 - fwdAmt)).normalize();
      armSide.crossVectors(armUp, armRef);
      if (armSide.lengthSq() < 1e-5) armSide.set(sSign, 0, 0);
      else armSide.normalize();
      armFwd.crossVectors(armSide, armUp).normalize();
      armMat4.makeBasis(armSide, armUp, armFwd);
      arm.pivot.quaternion.setFromRotationMatrix(armMat4);
    } else {
      armQuat.set(0, 0, 0, 1);
    }
    const HAND_TIP = 0.132;
    const targetStretch = Math.max(0.84, (dist - HAND_TIP) / BIND_ARM_SEG);
    const sy = mix(Math.min(targetStretch, maxStretch), targetStretch, smooth(0, 0.25, cover));
    const sx = thickBoost * mix(1.0, 1.10, smooth(1.02, 1.32, sy));
    const isL = arm.side === "L";
    bodyMat.uniforms[isL ? "uPivotCurrL" : "uPivotCurrR"].value.copy(armPivCurr);
    bodyMat.uniforms[isL ? "uQuatL" : "uQuatR"].value.set(armQuat.x, armQuat.y, armQuat.z, armQuat.w);
    bodyMat.uniforms[isL ? "uScaleL" : "uScaleR"].value.set(sx, sy);
    bodyMat.uniforms[isL ? "uBendL" : "uBendR"].value.copy(bendVec);

    arm.pivot.position.copy(armPivCurr).sub(WAIST_PIV);
    arm.pivot.scale.set(sx, sy, sx);
    // 先在 wristMount 抵消非均匀伸缩使手腕恢复各向同性比例，再于 wristJoint 对齐贝塞尔曲线末端切线，杜绝切变与接缝
    arm.wristMount.scale.set(1, sx / sy, 1);
    if (dist > 1e-5 && bendVec.lengthSq() > 1e-7) {
      armEndTang.copy(armUp).multiplyScalar(BIND_ARM_SEG * sy).addScaledVector(bendVec, -4.0).normalize();
      armEndQuat.setFromUnitVectors(armUp, armEndTang);
      armPivotInvQ.copy(arm.pivot.quaternion).invert();
      arm.wristJoint.quaternion.copy(armPivotInvQ).multiply(armEndQuat).multiply(arm.pivot.quaternion);
    } else {
      arm.wristJoint.quaternion.identity();
    }
    arm.scaleXZ = sx;
    arm.scaleY = sy;
  }

  pet.updateMatrixWorld(true);
  for (const side of ["L", "R"]) {
    poseArm(pawRig[side], REST[side], 1.0, 1.14, 0);
  }

  const hit = new THREE.Color(KB_PAL.hit);
  const kbReveal = createKeyboardReveal(board, mouse);
  const edgePeek = createEdgePeekController({
    camera, modelRoot: pet, faceRoot: head, canvas,
    ...CAPY_EDGE_PEEK_CONFIG,
  });
  const restGoal = V(0, 0, 0);
  const themeCtrl = createThemeController({
    skinId: "capybara",
    head,
    boardBase,
    boardDeck,
    wheel,
    keyList,
    capMesh,
    hitColor: hit,
    modLabels,
    accentLabels,
    anchor: {
      rx: HEAD_RX,
      topY: headCrownY,
      eyeY: 0.314,
      frontZ: HEAD_RZ + 0.14,
      scale: 1.0,
      byType: {
        // 头顶类外置头饰自动收起小橘子并重锚至光洁颅顶正位（零悬空、零叠戴）
        crown: { topY: headCrownY + 0.008, offsetX: 0.0, offsetZ: 0.02, rotZ: -0.05, rotX: 0.06 },
        halo: { topY: headCrownY + 0.02, haloOffsetY: 0.18 },
        headphones: {
          topY: headCrownY + 0.01,
          bandRx: 0.595,
          bandY: 0.005,
          cupRx: 0.625,
          cupY: 0.17,
          z: 0.03,
        },
        // 护目镜自然贴合高位眼部，与头顶原版小橘子零冲突
        visor: { rx: 0.58, frontZ: 0.62, eyeY: 0.305 },
      },
    },
    onAccessoryChange: (hw) => {
      tangerinePivot.visible = !hw.hideNative;
    },
  });

  /* ==================== 情绪与动作状态机 ==================== */
  const held = new Set();
  const heldAt = new Map();
  let lastSpace = "L";
  let mouseNow = false;
  let lastKeyAt = -1e9;
  let lastSide = "L";
  let lastTick = performance.now();
  let jolt = -1e9;

  const initNow = performance.now();
  const pacing = createCapybaraPacingDirector({ now: initNow });

  const S = {
    shiftX: 0,
    shiftZ: 0,
    turn: 0,
    nod: BASE_HEAD_PITCH,
    tilt: 0,
    lid: 0,
    happy: 0,
    zen: 0,
    laugh: 0,
    cheeky: 0,
    shock: 0,
    cheer: 0,
    gazeX: 0,
    gazeY: 0,
    phase: 0,
    ambGazeX: 0,
    ambGazeY: 0,
    ambTurn: 0,
    ambTilt: 0,
    prevMouseDown: false,
    clickBounceAt: -1e9,
    actKindActive: null,
    actU: 0,
    actAmt: 0,
    loungeAnimating: false,
    animating: false,
    napAmt: 0,
    napRollAmt: 0,
    knightAmt: 0,
    knightLeanAmt: 0,
    pillowAmt: 0,
    pillowRestAmt: 0,
    zenSitAmt: 0,
    lastZenJoltAt: -1e9,
    zzzAmt: 0,
    snoreAmt: 0,
    drowsyLid: 0,
    coolZen: 0,
    cheerUntil: 0,
    cheekyUntil: 0,
    pet: 0,
    grab: 0,
    shield: 0,
    jumpAt: -1e9,
    aiSecondHopAt: 0,
    waveAt: -1e9,
    waveAmt: 0,
    lastAiCelebrateAt: 0,
    aiCelebrateUntil: -1e9,
    aiNextWaveAt: 0,
    typeAmt: 0,
    mouseAmt: 0,
    followAmt: 0,
    hoverAmt: 0,
    lookAmt: 0,
    aiWaitAmt: 0,
    aiCelAmt: 0,
    aiThinkAmt: 0,
    rhythmAmt: 0,
    pacingTier: "buffer",
    pacingIdleMs: 0,
    pacingActiveAct: null,
    pacingActiveLounge: null,
    dirX: 0,
    dirY: 0,
    prevDirX: 0,
    prevDirY: 0,
    mousePadX: 0,
    mousePadY: 0,
    mousePadZ: 0,
    mousePadYaw: 0,
    mouseClickAmt: 0,
    armLengthL: CAPY_REST_ARM_LENGTH,
    squatAmt: 0,
    pelvisPitch: 0,
    pelvisYaw: 0,
    pelvisRoll: 0,
    waistBend: 0,
    waistYaw: 0,
    waistRoll: 0,
    stepPhase: 0,
    stepEnergy: 0,
    prevShiftX: 0,
    lastTapSide: 0,
    tapImpulse: 0,
  };

  const waistEuler = new THREE.Euler(0, 0, 0, "YXZ");
  const waistQuat = new THREE.Quaternion();

  function triggerCheer(now, dur = 1100) {
    S.cheerUntil = Math.max(S.cheerUntil, now + dur);
    tanState.yVel += 0.24;
    tanState.rzVel += (Math.random() > 0.5 ? 1 : -1) * 1.4;
  }

  const goal = V(0, 0, 0);
  const actGoal = V(0, 0, 0);
  const loungeGoal = V(0, 0, 0);
  const mousePawGoal = V(0, 0, 0);
  const hoverGoal = V(0, 0, 0);
  const wavePawGoal = V(0, 0, 0);
  const thinkPawGoal = V(0, 0, 0);
  const thinkShoulderTmp = V(0, 0, 0);
  const peekGoal = V(0, 0, 0);
  const cheerGoal = V(0, 0, 0);
  const grabGoal = V(0, 0, 0);
  const localTarget = V(0, 0, 0);

  function keysNamed(label) {
    return keyList.filter((key) => key.label === label);
  }

  function choose(label, mousing) {
    const list = keysNamed(label);
    if (!list.length) return null;
    let side;
    if (label === "space") side = mousing ? "R" : (lastSpace = lastSpace === "L" ? "R" : "L");
    else side = OWNER_LEFT.has(label) ? "R" : "L";
    // 动鼠标时左手稳稳搭在左侧小鼠标上，键盘击键平滑交由右手负责，边打字边摸鼠标互不冲突
    if (mousing && side === "L") side = "R";
    let key = list[0];
    if (list.length > 1) {
      const sorted = list.slice().sort((a, b) => a.x - b.x);
      key = side === "R" ? sorted[sorted.length - 1] : sorted[0];
    }
    return { key, side, x: label === "space" ? key.x + (side === "L" ? -0.24 : 0.24) : key.x };
  }

  function worldToUpperClamped(side, wx, wy, wz, out) {
    localTarget.set(wx, wy, wz);
    upper.worldToLocal(localTarget);
    const sSign = side === "L" ? -1 : 1;
    const clampedX = sSign < 0
      ? clamp(localTarget.x, -0.76, -0.28)
      : clamp(localTarget.x, 0.28, 0.76);
    out.set(
      clampedX,
      clamp(localTarget.y, 0.46, 0.96),
      clamp(localTarget.z, 0.38, 0.58),
    );
  }

  function strike(paw, x, z) {
    const now = performance.now();
    paw.from.copy(paw.pos);
    paw.worldX = x;
    paw.worldZ = z;
    worldToUpperClamped(paw.side, x, KEY_TOP + 0.04, z, paw.to);
    paw.tapAt = now;
    paw.landed = false;
    lastKeyAt = now;
    lastSide = paw.side;
    S.lastTapSide = paw.side === "L" ? -1 : 1;
    S.tapImpulse = 1.0;
    tanState.yVel += 0.09;
    tanState.rzVel += (paw.side === "L" ? 1 : -1) * 0.45;
  }

  function isMousing(state) {
    return evalCapybaraMousing(state);
  }

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const headWorld = V(0, 0, 0);
  const pawWorld = V(0, 0, 0);
  const keyWorld = V(0, 0, 0);

  function hitTest(x, y) {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    ndc.set((x / w) * 2 - 1, -(y / h) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const visibleHeadMeshes = hitHeadMeshes.filter((m) => {
      for (let o = m; o; o = o.parent) if (!o.visible) return false;
      return true;
    });
    if (ray.intersectObjects(visibleHeadMeshes, true).length) {
      head.getWorldPosition(headWorld).project(camera);
      return { part: "head", side: ndc.x < headWorld.x ? -1 : 1 };
    }
    if (ray.intersectObjects(hitBodyMeshes, true).length) return { part: "body", side: 0 };
    if (board.visible && ray.intersectObjects([board, mouse], true).length) return { part: "desk", side: 0 };
    return null;
  }

  function headPoint() {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    head.localToWorld(headWorld.set(0, HEAD_RY + 0.28, 0)).project(camera);
    return { x: (headWorld.x + 1) * 0.5 * w, y: (1 - headWorld.y) * 0.5 * h };
  }

  function pawPoint(side) {
    const p = pawRig[side];
    if (!p) return null;
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    p.wristJoint.localToWorld(pawWorld.set(0, CAPY_DESK_LAYOUT.palmCenterOffset, 0)).project(camera);
    return { x: (pawWorld.x + 1) * 0.5 * w, y: (1 - pawWorld.y) * 0.5 * h };
  }

  function keyPoint(key) {
    if (!key) return null;
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    board.localToWorld(keyWorld.set(key.x, 0.11, key.z)).project(camera);
    return { x: (keyWorld.x + 1) * 0.5 * w, y: (1 - keyWorld.y) * 0.5 * h };
  }

  function resize() {
    syncWebGLViewSize(renderer, canvas, camera, maxDpr);
  }

  function press(label) {
    if (!label) return null;
    const now = performance.now();
    pacing.notifyInteraction(now);
    if (label === "keyboard-activity") {
      // The privacy gate supplied activity only. Alternate decorative targets
      // without lighting a key, holding a key, or displaying a key badge.
      const side = mouseNow || lastSide === "L" ? "R" : "L";
      const target = keyList.find(k => k.label === (side === "R" ? "f" : "j"));
      if (!target) return null;
      strike(pawRig[side], target.x, target.z);
      return { strike: true };
    }
    held.add(label);
    heldAt.set(label, now);
    const pick = choose(label, mouseNow);
    if (!pick) return null;
    const paw = pawRig[pick.side];
    pick.key.lit = true;
    paw.keys.add(label);
    strike(paw, pick.x, pick.key.z);
    if (label === "ret") {
      S.cheekyUntil = Math.max(S.cheekyUntil, now + 950);
      tanState.yVel += 0.35;
    }
    return { side: pick.side, label, delay: STRIKE + 68, point: keyPoint(pick.key) };
  }

  function release(label) {
    held.delete(label);
    heldAt.delete(label);
    for (const key of keysNamed(label)) key.lit = false;
    for (const side of ["L", "R"]) {
      const paw = pawRig[side];
      if (!paw.keys.delete(label)) continue;
      if (paw.keys.size) {
        const next = [...paw.keys].pop();
        const pick = choose(next, mouseNow);
        if (pick) strike(paw, pick.x, pick.key.z);
      }
    }
  }

  function poke(part) {
    const now = performance.now();
    if (part === "body" || part === "ear" || part === "tail" || part === "head") {
      pacing.notifyInteraction(now);
      S.jumpAt = now;
      for (const e of earNodes) e.rzVel += e.side * 1.6;
      triggerCheer(now, 1250);
    }
  }

  const DEFAULT_HIT = {
    ellipses: [[278, 200, 140, 212]],
    rects: [[38, 362, 536, 502]],
  };
  const hitProjPt = V(0, 0, 0);
  let lastHitKey = "";
  let lastHitAt = -1e9;
  let hitCustomActive = false;
  let api = null;

  let disposed = false;
  function frame(state = {}) {
    if (disposed) return;
    let drewKeyTap = false;
    const t = state.now ?? performance.now();
    for (const [label, at] of heldAt) {
      if (t - at > 3500) release(label);
    }
    const dt = Math.min(0.11, Math.max(0.001, (t - lastTick) / 1000));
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

    const sleep = clamp(state.sleep || 0, 0, 1);
    const sleepE = smooth(0.15, 0.85, sleep);
    const asleep = sleep > 0.5;
    const sleepEntering = sleep > 0.15;
    const petting = !!state.petting && !asleep;
    const grabbed = !!state.grabbed;
    const shielding = !!state.shield && !asleep && !grabbed;
    const ai = state.ai || null;
    const aiWaiting = !!ai?.waiting && !asleep && !grabbed && !petting;
    const aiCelebrateAt = ai?.celebrateAt || 0;

    if (aiCelebrateAt > 0 && aiCelebrateAt !== S.lastAiCelebrateAt && !grabbed) {
      S.lastAiCelebrateAt = aiCelebrateAt;
      const wakeDelay = sleep > 0.45 ? 110 : 0;
      S.aiCelebrateUntil = t + 1600 + wakeDelay;
      S.jumpAt = t + wakeDelay;
      S.aiSecondHopAt = t + 620 + wakeDelay;
      triggerCheer(t, 1600 + wakeDelay);
    }
    if (S.aiSecondHopAt > 0 && t >= S.aiSecondHopAt) {
      S.aiSecondHopAt = 0;
      if (!grabbed && !asleep) S.jumpAt = t;
    }
    const aiCelebrating = t < S.aiCelebrateUntil && !grabbed && !asleep;
    const cheering = (aiCelebrating || t < S.cheerUntil) && !grabbed && !asleep;
    const typing = show && (held.size > 0 || t - lastKeyAt < CAPY_PACING_CONFIG.typingHoldMs);
    const hover = show && t - lastKeyAt < 750 && !asleep && !aiWaiting && !aiCelebrating && !shielding;
    const aiThinking = shouldActivateAiThinking({
      ai,
      asleep: asleep || sleepEntering,
      typing,
      mousing,
      petting,
      grabbed,
      shielding,
      peeking,
      aiWaiting,
      aiCelebrating,
      extraBlock: cheering || rhythmActive,
    });
    const ep = edgePeek.update(state, dt, t, { asleep });

    // 预先计算指针跟随状态，确保节奏导演准确感知注视上下文
    const pointerFollowHint = sleepE < 0.85 && !(show && t - lastKeyAt < 850) && (
      (!!state.pointer && Number.isFinite(state.pointer.x) && Number.isFinite(state.pointer.y) && viewW > 2 && viewH > 2)
      || (!!state.screenPtr && Number.isFinite(state.screenPtr.x) && Number.isFinite(state.screenPtr.y))
      || (Number.isFinite(state.screenPtrX) && Number.isFinite(state.screenPtrY))
    );

    const pacingFrame = pacing.step(t, {
      show,
      typing,
      mousing,
      hover,
      follow: pointerFollowHint,
      petting,
      grabbed,
      shielding,
      cheering,
      aiWaiting,
      aiCelebrating,
      aiThinking,
      peeking,
      rhythmActive,
      sleep,
      lastKeyAt,
      lastMouseAt: show && Number.isFinite(state.lastMouse) ? state.lastMouse : -1e12,
      zenSitActive: S.zenSitAmt > 0.2,
      hasTangerine: tangerinePivot.visible,
    });
    S.pacingTier = pacingFrame.tier;
    S.pacingIdleMs = pacingFrame.idleMs;

    let actKind = pacingFrame.actKind;
    let actU = pacingFrame.actU;
    let actEnv = pacingFrame.actEnv;
    let activeLounge = pacingFrame.loungeKind;
    let loungeU = pacingFrame.loungeU;
    let loungeDebugU = null;

    if (sleepEntering && !grabbed && !peeking && show) {
      const dbgSleep = state.sleepPoseDebug;
      activeLounge = CAPY_SLEEP_LOUNGE_SET.has(dbgSleep) ? dbgSleep : pacingFrame.sleepPose;
      loungeU = 0.5;
    } else if (state.idleActDebug?.kind) {
      const dbgKind = state.idleActDebug.kind;
      const dbgU = clamp(state.idleActDebug.u ?? 0.5, 0, 1);
      if (CAPY_IDLE_LOUNGE_SET.has(dbgKind)) {
        activeLounge = dbgKind;
        loungeU = dbgU;
        loungeDebugU = dbgU;
        actKind = null;
        actU = 0;
        actEnv = 0;
      } else {
        actKind = dbgKind;
        actU = dbgU;
        actEnv = 1;
        activeLounge = null;
      }
    }
    S.pacingActiveAct = actKind;
    S.pacingActiveLounge = activeLounge;

    const snapLounge = !!state.idleActDebug?.instant;
    const jEase = (k) => (snapLounge ? 1 : ease(k));

    // idleAct 引入连续权重 S.actAmt：被打断时 140ms 柔和淡出而非单帧闪切
    if (actKind) {
      S.actKindActive = actKind;
      S.actU = actU;
    }
    const actTarget = actKind ? actEnv : 0;
    S.actAmt = snapLounge ? actTarget : S.actAmt + (actTarget - S.actAmt) * ease(actTarget >= S.actAmt ? 14 : 16);
    if (S.actAmt < 0.002 && !actKind) {
      S.actAmt = 0;
      S.actKindActive = null;
    }
    const effActKind = S.actAmt > 0.002 ? S.actKindActive : null;
    const effActEnv = S.actAmt;
    const effActU = S.actU;

    // 睡眠休息姿态由连续 sleepE 驱动（彻底消除 sleep = 0.5 阈值单帧跳变）；
    // 长驻留休息态入/出动画采用真实时间（~2.2–4.0s），确保 21–49s 惬意驻留依然从容优雅不拖慢成慢动作
    const loungeStage = (uA, uB, msA, msB) => {
      if (loungeDebugU !== null) {
        return smootherstep(uA, uB, loungeU) * (1 - smootherstep(1 - uB, 1 - uA, loungeU));
      }
      return smootherstep(msA, msB, pacingFrame.loungeElapsedMs)
        * smootherstep(msA, msB, pacingFrame.loungeRemainingMs);
    };
    let knT1 = 0, knT2 = 0, pilT1 = 0, pilT2 = 0, napT1 = 0, napT2 = 0, zenT1 = 0;
    if (activeLounge === "keyboard_knight") {
      knT1 = sleepEntering ? smooth(0.0, 0.65, sleepE) : loungeStage(0.00, 0.17, 0, 2400);
      knT2 = sleepEntering ? smooth(0.25, 1.0, sleepE) : loungeStage(0.13, 0.28, 1800, 3900);
    } else if (activeLounge === "keyboard_pillow") {
      pilT1 = sleepEntering ? smooth(0.0, 0.65, sleepE) : loungeStage(0.00, 0.15, 0, 2200);
      pilT2 = sleepEntering ? smooth(0.25, 1.0, sleepE) : loungeStage(0.11, 0.26, 1600, 3800);
    } else if (activeLounge === "nap_floor") {
      napT1 = sleepEntering ? smooth(0.0, 0.65, sleepE) : loungeStage(0.00, 0.15, 0, 2200);
      napT2 = sleepEntering ? smooth(0.25, 1.0, sleepE) : loungeStage(0.10, 0.27, 1500, 3900);
    } else if (activeLounge === "zen_sit") {
      zenT1 = sleepEntering ? smooth(0.0, 0.90, sleepE) : loungeStage(0.00, 0.20, 0, 2800);
    }

    const quickWake = typing || mousing || grabbed || petting || cheering || shielding;
    const trackLounge = (cur, target) => (
      snapLounge ? target : cur + (target - cur) * ease(target >= cur ? 15 : (quickWake ? 22 : 15))
    );
    S.napAmt = trackLounge(S.napAmt, napT1);
    S.napRollAmt = trackLounge(S.napRollAmt, napT2);
    S.knightAmt = trackLounge(S.knightAmt, knT1);
    S.knightLeanAmt = trackLounge(S.knightLeanAmt, knT2);
    S.pillowAmt = trackLounge(S.pillowAmt, pilT1);
    S.pillowRestAmt = trackLounge(S.pillowRestAmt, pilT2);
    S.zenSitAmt = trackLounge(S.zenSitAmt, zenT1);

    const loungeAnyRamp = !!activeLounge && !sleepEntering && (
      loungeDebugU !== null
        ? (loungeU < 0.32 || loungeU > 0.68)
        : (pacingFrame.loungeElapsedMs < 4400 || pacingFrame.loungeRemainingMs < 4400)
    );
    const loungeAnyDelta = (
      Math.abs(napT1 - S.napAmt) > 0.004
      || Math.abs(napT2 - S.napRollAmt) > 0.004
      || Math.abs(knT1 - S.knightAmt) > 0.004
      || Math.abs(knT2 - S.knightLeanAmt) > 0.004
      || Math.abs(pilT1 - S.pillowAmt) > 0.004
      || Math.abs(pilT2 - S.pillowRestAmt) > 0.004
      || Math.abs(zenT1 - S.zenSitAmt) > 0.004
    );

    const loungeWeightsRaw = S.napAmt + S.knightAmt + S.pillowAmt + S.zenSitAmt;
    const loungeMask = (1 - ep.amt) * (1 - S.grab) * (1 - S.cheer) * (1 - S.shield);
    const loungeTotal = clamp(loungeWeightsRaw, 0, 1) * loungeMask;
    const lNorm = loungeWeightsRaw > 1.0 ? 1.0 / loungeWeightsRaw : 1.0;
    const napW = S.napAmt * lNorm * loungeMask;
    const napRollW = clamp(S.napRollAmt, 0, S.napAmt) * lNorm * loungeMask;
    const napCrouch = napW * (1 - napRollW);
    const knightW = S.knightAmt * lNorm * loungeMask;
    const knightLeanW = clamp(S.knightLeanAmt, 0, S.knightAmt) * lNorm * loungeMask;
    const pillowW = S.pillowAmt * lNorm * loungeMask;
    const pillowRestW = clamp(S.pillowRestAmt, 0, S.pillowAmt) * lNorm * loungeMask;
    const zenSitW = S.zenSitAmt * lNorm * loungeMask;

    const idleCheeky = (effActKind === "balance" || effActKind === "wave_hi") ? effActEnv : 0;
    const stretchEnv = effActKind === "stretch" ? effActEnv : 0;
    const cheekyActive = !asleep && !shielding && !grabbed && !cheering && (!!state.cheeky || t < S.cheekyUntil || idleCheeky > 0.35 || ep.happyBoost > 0.35);

    if (aiWaiting) {
      if (t >= S.aiNextWaveAt) {
        S.waveAt = t;
        S.aiNextWaveAt = t + 1320;
      }
    } else {
      S.aiNextWaveAt = 0;
    }
    const wu = (t - S.waveAt) / 940;
    const waveTarget = aiWaiting && wu >= 0 && wu < 1 ? 1 : 0;
    S.waveAmt += (waveTarget - S.waveAmt) * ease(waveTarget ? 16 : 11);

    const looking = show && t - lastKeyAt < 850 && !asleep && !aiWaiting && !aiCelebrating && !shielding && !cheekyActive;
    S.pet += ((petting ? 1 : 0) - S.pet) * ease(petting ? 12 : 9);
    S.grab += ((grabbed ? 1 : 0) - S.grab) * ease(grabbed ? 14 : 9);
    S.shield += ((shielding ? 1 : 0) - S.shield) * ease(shielding ? 16 : 11);
    S.cheer += ((cheering ? 1 : 0) - S.cheer) * ease(cheering ? 16 : 11);
    S.cheeky += ((cheekyActive ? 1 : 0) - S.cheeky) * ease(cheekyActive ? 16 : 11);
    S.hoverAmt += ((hover ? 1 : 0) - S.hoverAmt) * ease(hover ? 16 : 11);
    S.lookAmt += ((looking ? 1 : 0) - S.lookAmt) * ease(looking ? 16 : 11);
    S.aiWaitAmt += ((aiWaiting ? 1 : 0) - S.aiWaitAmt) * ease(aiWaiting ? 14 : 11);
    S.aiCelAmt += ((aiCelebrating ? 1 : 0) - S.aiCelAmt) * ease(aiCelebrating ? 16 : 11);
    S.aiThinkAmt += ((aiThinking ? 1 : 0) - S.aiThinkAmt) * ease(aiThinking ? 7.5 : 14);
    if (S.aiThinkAmt < 0.002 && !aiThinking) S.aiThinkAmt = 0;
    S.rhythmAmt += ((rhythmActive ? 1 : 0) - S.rhythmAmt) * ease(rhythmActive ? 16 : 10);

    // V8 禁用随机半眯眼 zenActive，避免日常待机触发呆滞/睡眼惺忪观感
    const zenActive = false;

    // 桌面模式严格唯一空间基准（光标相对桌宠自身中心），严禁混入全屏中线 screenPtr；仅 OBS 无 pointer 时兜底回退
    let follow = false;
    let pdx = 0;
    let pdy = 0;
    let followX = 0;
    let ptrSource = "none";
    if (sleepE < 0.85 && !looking) {
      head.getWorldPosition(headWorld).project(camera);
      const ptrRes = resolveCapybaraPointerCoords({
        pointer: state.pointer,
        screenPtr: state.screenPtr,
        screenPtrX: state.screenPtrX,
        screenPtrY: state.screenPtrY,
        viewW,
        viewH,
        headWorldX: headWorld.x,
        headWorldY: headWorld.y,
        epAmt: ep.amt,
      });
      follow = ptrRes.follow;
      pdx = ptrRes.pdx;
      pdy = ptrRes.pdy;
      ptrSource = ptrRes.source;
      if (follow) {
        followX = evalCapybaraFollowX(pdx, { asymmetric: ptrSource === "local" });
      }
    }

    const followTarget = follow ? 1 : 0;
    S.followAmt += (followTarget - S.followAmt) * ease(follow ? 14 : 10);
    const dirXTarget = follow ? followX : 0;
    const dirYTarget = follow ? Math.tanh(pdy * 0.55) : 0;
    S.prevDirX = S.dirX;
    S.prevDirY = S.dirY;
    S.dirX += (dirXTarget - S.dirX) * ease(follow ? 14 : 9.5);
    S.dirY += (dirYTarget - S.dirY) * ease(follow ? 14 : 9.5);

    const kbJoltY = -0.024 * Math.exp(-Math.max(0, t - jolt) / 55);
    const kStandAmt = knightW * (show ? 1 : 0);
    if (kStandAmt > 0.001) {
      const ke = smootherstep(0, 1, kStandAmt);
      kbEuler.set(0, 0.72 * ke, 1.32 * ke, "YXZ");
      kbQuat.setFromEuler(kbEuler);
      const kbScale = mix(1.0, 0.90, ke);
      let kbMinY = 1e9;
      for (let i = 0; i < KB_CORNERS.length; i++) {
        kbTmpCorner.copy(KB_CORNERS[i]).multiplyScalar(kbScale).applyQuaternion(kbQuat);
        if (kbTmpCorner.y < kbMinY) kbMinY = kbTmpCorner.y;
      }
      kbCenterRot.set(KB_CX, 0.03, KB_CZ).multiplyScalar(kbScale).applyQuaternion(kbQuat);
      const tx = mix(KB_CX, 1.06, ke);
      const tz = mix(KB_CZ, 0.08, ke);
      const liftArc = Math.sin(ke * Math.PI) * 0.14;
      board.position.set(tx - kbCenterRot.x, mix(kbJoltY, 0.02 - kbMinY, ke) + liftArc, tz - kbCenterRot.z);
      board.quaternion.copy(kbQuat);
      board.scale.setScalar(kbScale);
    } else {
      board.position.set(0, kbJoltY, 0);
      board.rotation.set(0, 0, 0);
      board.scale.setScalar(1);
    }
    for (let i = 0; i < keyList.length; i++) {
      const key = keyList[i];
      const on = !!key.lit;
      if (on !== key.prevLit) {
        key.prevLit = on;
        keyDummy.position.set(key.x, on ? -0.015 : 0.02, key.z);
        keyDummy.scale.set(key.w, 1, 1);
        keyDummy.updateMatrix();
        capMesh.setMatrixAt(i, keyDummy.matrix);
        capMesh.setColorAt(i, on ? hit : key.base);
        capMesh.instanceMatrix.needsUpdate = true;
        if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;
      }
    }

    // 鼠标道具随真实光标方向在安全桌垫范围清晰微移与轻按（与键盘始终保持 >= +9px 清爽空隙零穿模）
    S.mouseClickAmt += ((state.mouseDown && mousing ? 1 : 0) - S.mouseClickAmt) * ease(22);
    const padT = computeCapybaraMousePadTargets({
      mousing,
      dirX: S.dirX,
      dirY: S.dirY,
      mouseClickAmt: S.mouseClickAmt,
    });
    const mousePadTargetX = padT.x;
    const mousePadTargetZ = padT.z;
    const mousePadTargetY = padT.y;
    const mousePadTargetYaw = padT.yaw;
    S.mousePadX += (mousePadTargetX - S.mousePadX) * ease(16);
    S.mousePadY += (mousePadTargetY - S.mousePadY) * ease(22);
    S.mousePadZ += (mousePadTargetZ - S.mousePadZ) * ease(16);
    S.mousePadYaw += (mousePadTargetYaw - S.mousePadYaw) * ease(16);
    mouse.position.set(MOUSE_AT.x + S.mousePadX, S.mousePadY, MOUSE_AT.z + S.mousePadZ);
    mouse.rotation.y = S.mousePadYaw;
    mouse.updateMatrixWorld(true);
    mouseMat.uniforms.uClick.value = S.mouseClickAmt;
    mouseMat.uniforms.uHitColor.value.copy(hit);
    const dirSpeed = Math.hypot(S.dirX - S.prevDirX, S.dirY - S.prevDirY);
    if (S.mouseAmt > 0.01 && (dirSpeed > 0.0005 || S.mouseClickAmt > 0.05)) {
      wheel.rotation.x += (dirSpeed * 3.2 + S.mouseClickAmt * dt * 4.5) * S.mouseAmt;
    }

    let keySumX = 0;
    let keySumZ = 0;
    let keyCount = 0;
    for (const side of ["L", "R"]) {
      const p = pawRig[side];
      if (p.keys.size > 0 || (t - p.tapAt >= 0 && t - p.tapAt < 340)) {
        keySumX += p.worldX;
        keySumZ += p.worldZ;
        keyCount++;
      }
    }
    const typingPose = show && !asleep && !shielding && !grabbed && !cheering && (keyCount > 0 || hover);
    // 左手摸鼠标不再被 typingPose 强行打断：边打字边动鼠标时左手稳搭鼠标、右手照常敲键
    const mousingActive = show && mousing && !asleep && !shielding && !grabbed && !cheering && !petting;
    const mousingPose = mousingActive && !typingPose;
    S.typeAmt += ((typingPose ? 1 : 0) - S.typeAmt) * ease(typingPose ? 16 : 10.5);
    S.mouseAmt += ((mousingActive ? 1 : 0) - S.mouseAmt) * ease(mousingActive ? 16 : 11);
    const groundMask = (1 - ep.amt) * (1 - S.grab) * (1 - S.cheer);
    const mouseBody = computeCapybaraMousingBodyTargets({
      dirX: S.dirX,
      dirY: S.dirY,
      mouseAmt: S.mouseAmt * (1 - S.typeAmt),
      followAmt: S.followAmt,
      sleepE,
    });
    // 纯动鼠标严格保持居中端正直立（squatAmt === 0）；边打字边动鼠标保持柔和微蹲，纯打字保留完整动感
    const effTypeSquat = S.typeAmt * mix(1.0, 0.48, S.mouseAmt);
    S.squatAmt = clamp(effTypeSquat + mouseBody.squatAmt, 0, 1) * groundMask;
    const followBodyAmt = clamp(Math.max(S.mouseAmt, S.followAmt * 0.72), 0, 1) * (1 - S.typeAmt) * (1 - loungeTotal) * (1 - S.shield) * (1 - sleepE) * groundMask;

    let shiftTargetX = 0;
    let shiftTargetZ = 0;
    if (keyCount > 0 && show) {
      const rawKeyShift = clamp((keySumX / keyCount - DESK_DX) * 0.68, -0.84, 0.84);
      shiftTargetX = mousingActive ? clamp(rawKeyShift * 0.55, -0.34, 0.34) : rawKeyShift;
      shiftTargetZ = 0.08;
    } else if (hover && show) {
      const rawHoverShift = clamp((pawRig[lastSide].worldX - DESK_DX) * 0.44, -0.52, 0.52);
      shiftTargetX = mousingActive ? clamp(rawHoverShift * 0.55, -0.26, 0.26) : rawHoverShift;
      shiftTargetZ = 0.04;
    } else if ((mousingActive || follow) && show && !shielding && !petting && !asleep) {
      shiftTargetX = mouseBody.shiftX;
      shiftTargetZ = mouseBody.shiftZ;
    }
    S.shiftX += (shiftTargetX - S.shiftX) * ease(keyCount ? 16 : (mousing || follow) ? 12 : 9.5);
    S.shiftZ += (shiftTargetZ - S.shiftZ) * ease(keyCount ? 14 : (mousing || follow) ? 12 : 9.5);
    const dxShift = S.shiftX - S.prevShiftX;
    S.prevShiftX = S.shiftX;
    S.stepPhase += Math.abs(dxShift) * 14.5 * S.typeAmt + (keyCount > 0 && show ? dt * 9.5 : typingPose ? dt * 4.2 : 0);
    // mousingPose 下清零 stepTarget，彻底避免双腿踏步相位冻结与微抖
    const stepTarget = Math.min(
      1,
      (Math.abs(dxShift) / Math.max(dt, 0.008)) * 0.65 * S.typeAmt
      + (keyCount > 0 && show ? 0.85 : typingPose ? 0.35 : 0),
    );
    S.stepEnergy += (stepTarget - S.stepEnergy) * ease(13);
    S.tapImpulse *= Math.exp(-dt * 11);

    const drowsyRate = clamp(Math.max(sleepE, napRollW, pillowRestW, zenSitW * 0.85), 0, 1);
    S.phase += dt * mix(1.75, 0.92, drowsyRate);
    const breath = Math.sin(S.phase);
    const ju = (t - S.jumpAt) / 560;
    const jumpY = ju >= 0 && ju < 1 ? Math.sin(Math.PI * ju) * 0.34 : 0;
    const jumpSquash = ju >= 0 && ju < 1
      ? Math.sin(Math.PI * ju) * (Math.cos(Math.PI * 2 * ju) * 0.045 + 0.005)
      : 0;
    const typeCrouch = (-0.120 * S.typeAmt + mouseBody.rootDrop) * groundMask;
    const crouchPump = (-S.tapImpulse * 0.024 + Math.sin(S.stepPhase * 2.0) * 0.016 * S.stepEnergy) * S.typeAmt * groundMask;
    const tapSquash = S.tapImpulse * 0.028 * groundMask;
    const crouchSquashY = 0.028 * S.typeAmt * groundMask;

    upper.scale.set(
      1 + breath * 0.012 + jumpSquash + tapSquash + crouchSquashY * 0.6 - stretchEnv * 0.022,
      1 + breath * 0.014 - Math.max(sleepE, napRollW * 0.4, pillowRestW * 0.35, zenSitW * 0.3) * 0.045 - jumpSquash * 1.35 - tapSquash * 1.35 - crouchSquashY + stretchEnv * 0.045,
      1 + breath * 0.014 + jumpSquash * 0.5 + tapSquash * 0.6 + crouchSquashY * 0.5,
    );
    if (state.mouseDown && !S.prevMouseDown && show && !asleep && !grabbed && !petting) {
      S.clickBounceAt = t;
      tanState.rzVel += (S.dirX >= 0 ? -1 : 1) * 0.70;
      tanState.yVel += 0.06;
      earNodes[0].rzVel -= 0.75;
      earNodes[1].rzVel += 0.75;
    }
    S.prevMouseDown = !!state.mouseDown;
    const clickBounce = Math.exp(-Math.max(0, t - S.clickBounceAt) / 90) * 0.022;

    const allowAmbGlance = !follow && !asleep && !looking && !petting && !grabbed && !cheering && !cheekyActive && pacingFrame.glance.active;
    const ambRate = allowAmbGlance ? ease(4.2) : ease(9);
    S.ambGazeX += ((allowAmbGlance ? pacingFrame.glance.gazeX : 0) - S.ambGazeX) * ambRate;
    S.ambGazeY += ((allowAmbGlance ? pacingFrame.glance.gazeY : 0) - S.ambGazeY) * ambRate;
    S.ambTurn += ((allowAmbGlance ? pacingFrame.glance.turn : 0) - S.ambTurn) * ambRate;
    S.ambTilt += ((allowAmbGlance ? pacingFrame.glance.tilt : 0) - S.ambTilt) * ambRate;

    if (pacingFrame.earFlickSide !== 0 && !asleep && !grabbed) {
      const e = earNodes[pacingFrame.earFlickSide < 0 ? 0 : 1];
      e.rzVel += e.side * 1.55;
    }

    const hopLift = (state.hop || 0) * mix(0.18, 0.025, S.squatAmt) * (1 - loungeTotal);
    const keyTapBounce = -Math.exp(-Math.max(0, t - lastKeyAt) / 65) * 0.016 * S.typeAmt;
    const patBounce = keyTapBounce + S.rhythmAmt * rhythmBeat * 0.038 + clickBounce;
    const baseRootY = hopLift + jumpY + patBounce + typeCrouch + crouchPump + S.grab * (0.08 + Math.sin(t / 120) * 0.025);
    const zenNodCycle = zenSitW > 0.2
      ? (loungeDebugU !== null && activeLounge === "zen_sit"
        ? clamp((loungeDebugU - 0.18) / 0.60, 0, 1)
        : pacingFrame.zenNodCycle)
      : 0;
    const knightStepBounce = Math.abs(Math.sin(knightW * Math.PI)) * 0.025 * (1 - knightLeanW);
    const loungePosX = (-0.30 * napW - 0.46 * napRollW) + (-0.34) * knightW + 0.12 * pillowW;
    const loungePosY = (-0.16 * napCrouch + 0.44 * napRollW) + knightStepBounce + (-0.16 * pillowW - 0.08 * pillowRestW) + (-0.19) * zenSitW;
    const loungePosZ = (-0.14) * napW + 0.04 * knightW + 0.02 * pillowW + (-0.14) * zenSitW;
    const loungeRotY = 0.08 * napRollW + 0.18 * knightLeanW;
    const loungeRotZ = (-1.52) * napRollW + (-0.14) * knightLeanW + Math.sin(S.phase * 0.6) * 0.022 * zenSitW;

    const activeRootX = S.shiftX * (1 - loungeTotal) + loungePosX;
    const activeRootY = baseRootY + loungePosY;
    const activeRootZ = S.shiftZ * (1 - loungeTotal) + loungePosZ;
    pet.position.set(
      mix(activeRootX, ep.rootX, ep.amt),
      mix(activeRootY, ep.rootY + jumpY * 0.45, ep.amt),
      PET_Z + activeRootZ * (1 - ep.amt),
    );
    pet.rotation.set(
      0,
      mix((state.previewYaw || 0) + loungeRotY, ep.rootRotY, ep.amt),
      mix(loungeRotZ, ep.rootRotZ, ep.amt),
    );

    const torsoFree = (1 - S.typeAmt * 0.72) * (1 - loungeTotal) * (1 - S.shield);
    const lookDownLean = pdy > 0.25 ? Math.tanh((pdy - 0.25) * 0.65) * 0.10 * S.followAmt * torsoFree : 0;
    const lookUpLift = pdy < -0.45 ? -Math.tanh((-pdy - 0.45) * 0.45) * 0.08 * S.followAmt * torsoFree : 0;
    const leanTargetX = S.rhythmAmt * (0.03 + rhythmBeat * 0.04) + lookDownLean + lookUpLift + sleepE * (1 - clamp(loungeTotal * 2, 0, 1)) * 0.08 + (effActKind === "peek_mouse" ? 0.07 * effActEnv : 0);
    // 躯干与脊柱统一由单调 followX / S.dirX 温和驱动，零固定左拧左歪偏置，保持端正可爱
    const followLeanY = followX * CAPY_FOLLOW_PARAMS.upperYawMax * S.followAmt * torsoFree;
    const ambLeanY = S.ambTurn * 0.35 * (1 - S.followAmt) * torsoFree;
    const leanTargetY = ((peeking ? peekDir * (0.14 + rhythmBeat * 0.05) : followLeanY + ambLeanY) + (effActKind === "peek_mouse" ? -0.08 * effActEnv : 0)) * (1 - ep.amt);
    const cheerTiltZ = S.cheer * -0.08 + S.cheeky * 0.04;
    const leanTargetZ = (cheerTiltZ + Math.sin(S.phase * 0.5) * 0.010 * torsoFree + (effActKind === "swing" ? Math.sin(effActU * Math.PI * 4) * 0.055 * effActEnv : 0) + (effActKind === "balance" ? Math.sin(effActU * Math.PI * 3) * 0.045 * effActEnv : 0) + (state.sway || 0) * 0.08 * torsoFree) * (1 - ep.amt * 0.72);
    upper.rotation.x += (leanTargetX - upper.rotation.x) * jEase(13);
    upper.rotation.y += (leanTargetY - upper.rotation.y) * jEase(13);
    upper.rotation.z += (leanTargetZ - upper.rotation.z) * jEase(13);

    // 两段式脊柱 articulation：骨盆/短裤（torso）+ 裤腰以上（waistPivot & GPU uWaistQuat）
    // 纯动鼠标严格保持零前倾零弯腰的居中端正站姿，仅随真实光标 S.dirX 轻柔呼应
    const pelvisPitchT = (0.07 * S.typeAmt + mouseBody.pelvisPitch + S.tapImpulse * 0.030 * S.typeAmt + 0.18 * napCrouch + 0.12 * pillowW + 0.30 * pillowRestW + 0.06 * zenSitW) * groundMask;
    const pelvisYawT = ((keyCount > 0 && show ? clamp((keySumX / keyCount - S.shiftX) * 0.14, -0.14, 0.14) : S.dirX * CAPY_FOLLOW_PARAMS.pelvisYawMax * followBodyAmt) + Math.sin(S.stepPhase) * 0.06 * S.stepEnergy * S.typeAmt + (-0.08) * knightLeanW) * groundMask;
    const pelvisRollT = ((S.lastTapSide * S.tapImpulse * 0.075 + Math.sin(S.stepPhase) * 0.090 * S.stepEnergy + clamp(-S.shiftX * 0.08, -0.08, 0.08) + (state.sway || 0) * 0.09) * S.typeAmt + (-S.dirX * 0.014) * followBodyAmt + (-0.05) * knightLeanW) * groundMask;
    S.pelvisPitch += (pelvisPitchT - S.pelvisPitch) * jEase(14);
    S.pelvisYaw += (pelvisYawT - S.pelvisYaw) * jEase(14);
    S.pelvisRoll += (pelvisRollT - S.pelvisRoll) * jEase(14);
    torso.rotation.set(TORSO_TILT_X + S.pelvisPitch, S.pelvisYaw, S.pelvisRoll);

    const waistBendT = (0.30 * S.typeAmt + mouseBody.waistBend + 0.08 * S.shield + S.tapImpulse * 0.040 * S.typeAmt + (state.hop || 0) * 0.055 * S.typeAmt + 0.24 * napCrouch + 0.08 * napRollW + 0.05 * knightLeanW + 0.18 * pillowW + 0.46 * pillowRestW + 0.14 * zenSitW) * groundMask;
    const waistYawT = ((keyCount > 0 && show ? clamp((keySumX / keyCount - S.shiftX) * 0.20, -0.20, 0.20) : S.dirX * CAPY_FOLLOW_PARAMS.waistYawMax * followBodyAmt) - Math.sin(S.stepPhase) * 0.05 * S.stepEnergy * S.typeAmt + (-0.10) * knightLeanW) * groundMask;
    const waistRollT = (-S.pelvisRoll * 0.45 + (-S.dirX * 0.010) * followBodyAmt + (keyCount > 0 && show && t - lastKeyAt < 180 ? (lastSide === "L" ? -1 : 1) * 0.065 : S.rhythmAmt * rhythmSide * rhythmBeat * 0.042) + 0.10 * napRollW) * groundMask;
    S.waistBend += (waistBendT - S.waistBend) * jEase(14);
    S.waistYaw += (waistYawT - S.waistYaw) * jEase(14);
    S.waistRoll += (waistRollT - S.waistRoll) * jEase(14);

    waistQuat.setFromEuler(waistEuler.set(S.waistBend, S.waistYaw, S.waistRoll));
    if (waistQuat.w < 0) waistQuat.set(-waistQuat.x, -waistQuat.y, -waistQuat.z, -waistQuat.w);
    waistPivot.quaternion.copy(waistQuat);
    bodyMat.uniforms.uWaistQuat.value.set(waistQuat.x, waistQuat.y, waistQuat.z, waistQuat.w);
    bodyMat.uniforms.uTypeAmt.value = S.typeAmt;

    // 打字青蛙蹲/踢腿 + 4套待机休息剧场腿部演绎（双脚落地零悬空）/ 欢呼 / 抓起 / 贴边轻晃
    const cheerKick = S.cheer;
    const standGround = groundMask;
    const sq = S.squatAmt;
    const napFootSoft = Math.sin(S.phase * 0.7) * 0.04;
    const zenToeWiggle = Math.sin(S.phase * 0.65);
    for (let i = 0; i < legNodes.length; i++) {
      const f = legNodes[i];
      const isLeft = f.side < 0;
      const kick = S.grab * Math.sin(t / 110 + i * Math.PI) * 0.025 + jumpY * 0.02;
      const grabSpread = f.side * S.grab * 0.05;
      const playLift = isLeft ? cheerKick * 0.12 : 0;
      const isOuterPeekLeg = f.side === ep.outDir;
      const peekLegZ = ep.amt * (isOuterPeekLeg ? ep.outDir * ep.legSwing : -ep.outDir * 0.06);
      const peekLegX = ep.amt * (isOuterPeekLeg ? Math.sin(t / 520) * 0.14 : 0.06);
      const stepWave = Math.sin(S.stepPhase + (isLeft ? 0 : Math.PI));
      const kickAmt = clamp(Math.max(0, stepWave) * S.stepEnergy + (f.side === -S.lastTapSide ? S.tapImpulse * 0.60 : 0), 0, 1.15) * sq;
      const plantAmt = Math.max(0, -stepWave) * S.stepEnergy * sq;
      // 去掉 mousingPose 下造成明显左歪的双腿不对称 mouseWeight，双腿端正对称站稳
      const squatRx = -0.32 * sq - 0.14 * kickAmt + 0.04 * plantAmt;
      const squatRz = f.side * (0.44 * sq + 0.34 * kickAmt - 0.06 * plantAmt);
      const squatRy = f.side * (0.04 + 0.24 * sq + 0.09 * kickAmt) + stepWave * 0.06 * S.stepEnergy * sq;
      const pelvisCounterRoll = -S.pelvisRoll * 0.65 * (1 - 0.6 * kickAmt) * sq * standGround;

      // 休息剧场四形态腿部增量：侧躺双脚合拢落地，倚键盘左脚点地交叉，趴键盘后跪屈膝，禅坐盘脚
      const napPosX = isLeft ? 0.22 * napRollW : 0;
      const napPosY = 0.06 * napCrouch + (isLeft ? -0.04 * napRollW : 0);
      const napPosZ = isLeft ? 0.14 * napRollW : 0;
      const napLegX = -0.34 * napCrouch + (isLeft ? (-0.36 + napFootSoft) * napRollW : (-0.10) * napRollW);
      const napLegZ = f.side * 0.36 * napCrouch + (isLeft ? 0.66 * napRollW : 0.04 * napRollW);
      const napKnee = 0.26 * napCrouch + (isLeft ? 0.26 * napRollW : 0.06 * napRollW);

      const knPosX = isLeft ? 0.16 * knightLeanW : 0;
      const knPosY = isLeft ? -0.02 * knightLeanW : 0;
      const knPosZ = isLeft ? 0.12 * knightLeanW : 0;
      const knRotZ = isLeft ? 0.44 * knightLeanW : 0.12 * knightLeanW;
      const knRotX = isLeft ? -0.18 * knightLeanW : 0;
      const knRotY = isLeft ? -0.14 * knightLeanW : 0;
      const knKnee = isLeft ? 0.14 * knightLeanW : 0;

      const pilPosX = f.side * 0.04 * pillowW;
      const pilPosY = 0.08 * pillowW;
      const pilPosZ = -0.04 * pillowW;
      const pilRotX = 0.50 * pillowW;
      const pilRotY = f.side * 0.18 * pillowW;
      const pilRotZ = f.side * 0.44 * pillowW;
      const pilKnee = 0.36 * pillowW;

      const zenPosX = f.side * 0.015 * zenSitW;
      const zenPosY = 0.080 * zenSitW;
      const zenPosZ = 0.01 * zenSitW;
      const zenRotX = (-1.12 + zenToeWiggle * f.side * 0.05) * zenSitW;
      const zenRotZ = f.side * 0.68 * zenSitW;
      const zenRotY = f.side * 0.14 * zenSitW;
      const zenKnee = 0.06 * zenSitW;

      const playRotZ = (isLeft ? -cheerKick * 0.40 : cheerKick * 0.08) + peekLegZ;
      const playRotX = (isLeft ? -cheerKick * 0.22 : 0) + peekLegX;
      const swingTap = effActKind === "swing" ? (isLeft ? Math.max(0, Math.sin(effActU * Math.PI * 4)) : Math.max(0, -Math.sin(effActU * Math.PI * 4))) * 0.045 * effActEnv : 0;

      const legTargetX = f.baseX + f.side * (0.022 * sq + 0.030 * kickAmt) + napPosX + knPosX + pilPosX + zenPosX;
      const legTargetY = f.baseY + kick + playLift + swingTap + 0.070 * sq + 0.062 * kickAmt - 0.010 * plantAmt + napPosY + knPosY + pilPosY + zenPosY;
      const legTargetZ = 0.02 - 0.010 * sq + 0.018 * kickAmt + napPosZ + knPosZ + pilPosZ + zenPosZ;
      const legSyTarget = mix(1.0, 0.93, sq) + 0.05 * kickAmt - 0.03 * plantAmt;
      const legSxzTarget = mix(1.0, 1.04, sq) - 0.02 * kickAmt + 0.02 * plantAmt;
      const legEase = jEase(16);
      f.posX += (legTargetX - f.posX) * legEase;
      f.posY += (legTargetY - f.posY) * legEase;
      f.posZ += (legTargetZ - f.posZ) * legEase;
      f.scaleXZ += (legSxzTarget - f.scaleXZ) * legEase;
      f.scaleY += (legSyTarget - f.scaleY) * legEase;
      f.grp.position.set(f.posX, f.posY, f.posZ);
      f.grp.scale.set(f.scaleXZ, f.scaleY, f.scaleXZ);
      f.grp.rotation.z += (playRotZ + grabSpread + squatRz + pelvisCounterRoll + napLegZ + knRotZ + pilRotZ + zenRotZ - f.grp.rotation.z) * jEase(15);
      f.grp.rotation.x += (f.baseRx + playRotX + squatRx - swingTap * 2.2 + napLegX + knRotX + pilRotX + zenRotX - f.grp.rotation.x) * jEase(15);
      f.grp.rotation.y += (squatRy + knRotY + pilRotY + zenRotY - f.grp.rotation.y) * jEase(14);

      const kneeBendTarget = (0.34 * sq - 0.08 * kickAmt + 0.06 * plantAmt) * standGround + napKnee + knKnee + pilKnee + zenKnee;
      const kneeCounterZTarget = -f.side * (0.32 * sq - 0.22 * kickAmt + 0.04 * plantAmt) * standGround;
      f.kneeBend += (kneeBendTarget - f.kneeBend) * jEase(16);
      f.kneeCounterZ += (kneeCounterZTarget - f.kneeCounterZ) * jEase(16);
      f.mat.uniforms.uKneeBend.value = f.kneeBend;
      f.grp.updateMatrix();
      f.mat.uniforms.uLegMatrix.value.copy(f.grp.matrix);
      f.mat.uniforms.uKneeCounterZ.value = f.kneeCounterZ;
    }

    const spinePitch = S.pelvisPitch + S.waistBend;
    const petSide = state.petSide || -1;

    // 头部姿态统一由单一连续严格单调曲线 followX 驱动（零折返、零跳变、右下角停靠偏右清晰自然）；
    // 待机仅保留柔和呼吸微伏与节奏导演触发的偶发轻柔张望，彻底告别机械周期晃头
    const idleTurn = S.ambTurn;
    const idleNod = BASE_HEAD_PITCH + breath * 0.012 - S.ambGazeY * 0.22 - spinePitch * 0.78;
    const idleTilt = S.ambTilt + Math.sin(S.phase * 0.5) * 0.010;
    const followTurn = followX * CAPY_FOLLOW_PARAMS.headTurnMax;
    const followNod = (pdy >= 0
      ? clamp(BASE_HEAD_PITCH + Math.tanh(pdy * 0.56) * 0.26, BASE_HEAD_PITCH, BASE_HEAD_PITCH + 0.24)
      : clamp(BASE_HEAD_PITCH + Math.tanh(pdy * 0.50) * 0.16, BASE_HEAD_PITCH - 0.15, BASE_HEAD_PITCH)) - spinePitch * 0.78;
    const followTilt = clamp(-followX * CAPY_FOLLOW_PARAMS.headTiltMax, -CAPY_FOLLOW_PARAMS.headTiltMax, CAPY_FOLLOW_PARAMS.headTiltMax);

    const thinkPose = S.aiThinkAmt > 0.002
      ? computeCapybaraAiThinkingPose({ t, breath, aiThinkAmt: S.aiThinkAmt, cheer: S.cheer, cover: smooth(0.01, 0.98, S.shield) }, thinkPawGoal, thinkShoulderTmp)
      : null;

    let turnT = mix(idleTurn, followTurn, S.followAmt);
    let nodT = mix(idleNod, followNod, S.followAmt);
    let tiltT = mix(idleTilt, followTilt, S.followAmt);

    if (thinkPose) {
      const thinkHeadW = S.aiThinkAmt * (1 - S.followAmt * 0.35);
      turnT = mix(turnT, thinkPose.headTurn, thinkHeadW);
      nodT = mix(nodT, thinkPose.headNod, thinkHeadW);
      tiltT = mix(tiltT, thinkPose.headTilt, S.aiThinkAmt);
    }

    if (peeking && S.followAmt < 0.99) {
      const pkW = (1 - S.followAmt) * 0.85;
      turnT = mix(turnT, peekDir * 0.22 + Math.sin(t / 2400) * 0.04, pkW);
      nodT = mix(nodT, BASE_HEAD_PITCH - 0.02, pkW);
      tiltT = mix(tiltT, -peekDir * 0.09 + Math.sin(t / 3000) * 0.03, pkW);
    }
    if (S.aiWaitAmt > 0.002) {
      turnT = mix(turnT, 0.10, S.aiWaitAmt);
      nodT = mix(nodT, BASE_HEAD_PITCH - 0.03, S.aiWaitAmt);
      tiltT = mix(tiltT, 0.11 + Math.sin(t / 360) * 0.05, S.aiWaitAmt);
    }
    if (S.lookAmt > 0.002) {
      turnT = mix(turnT, (lastSide === "L" ? -0.15 : 0.15) * (1 - 0.3 * S.typeAmt), S.lookAmt);
      nodT = mix(nodT, BASE_HEAD_PITCH + 0.14 - spinePitch * 0.92, S.lookAmt);
      tiltT = mix(tiltT, 0, S.lookAmt);
    }
    if (S.rhythmAmt > 0.002) {
      turnT = mix(turnT, peeking ? peekDir * (0.24 + rhythmBeat * 0.08) : rhythmSide * 0.14, S.rhythmAmt);
      nodT = mix(nodT, BASE_HEAD_PITCH - 0.03 + rhythmBeat * 0.09, S.rhythmAmt);
      tiltT = mix(tiltT, -peekDir * 0.10 + rhythmSide * (0.06 + rhythmBeat * 0.08), S.rhythmAmt);
    }
    if (S.pet > 0.002) {
      turnT = mix(turnT, -petSide * 0.08, S.pet);
      nodT = mix(nodT, BASE_HEAD_PITCH - 0.04, S.pet);
      tiltT = mix(tiltT, petSide * 0.13 + Math.sin(t / 300) * 0.05, S.pet);
    }
    if (S.cheeky > 0.002) {
      turnT = mix(turnT, 0.06, S.cheeky);
      nodT = mix(nodT, BASE_HEAD_PITCH + 0.02, S.cheeky);
      tiltT = mix(tiltT, 0.16, S.cheeky);
    }
    if (S.aiCelAmt > 0.002) {
      turnT = mix(turnT, 0, S.aiCelAmt);
      nodT = mix(nodT, BASE_HEAD_PITCH - 0.03, S.aiCelAmt);
      tiltT = mix(tiltT, Math.sin(t / 140) * 0.08, S.aiCelAmt);
    }

    const zenHeadW = smootherstep(0.25, 0.85, zenSitW);
    let zenNodDelta = 0;
    let zenJoltLid = 0.96;
    if (zenHeadW > 0.01) {
      if (zenNodCycle < 0.70) {
        zenNodDelta = smooth(0.05, 0.70, zenNodCycle) * 0.24;
        zenJoltLid = 0.96;
      } else {
        const joltU = clamp((zenNodCycle - 0.70) / 0.16, 0, 1);
        zenNodDelta = 0.24 * (1 - smooth(0.0, 0.45, joltU)) - Math.sin(joltU * Math.PI) * 0.10;
        zenJoltLid = mix(0.28, 0.92, smooth(0.45, 1.0, joltU));
        if (zenHeadW > 0.8 && zenNodCycle >= 0.71 && zenNodCycle < 0.76 && t - S.lastZenJoltAt > 1200 && loungeDebugU === null) {
          S.lastZenJoltAt = t;
          tanState.yVel += 0.14;
          tanState.rzVel += 0.9;
          for (const e of earNodes) e.rzVel += e.side * 1.1;
        }
      }
    }
    const headRawSum = napRollW + knightLeanW + pillowRestW + zenHeadW;
    const headDeny = (1 - S.grab) * (1 - S.cheer) * (1 - S.shield) * (1 - S.pet) * (1 - smooth(0.0, 0.18, ep.amt));
    const loungeHeadW = smootherstep(0, 1, clamp(headRawSum, 0, 1)) * headDeny;
    if (loungeHeadW > 0.001) {
      const hNorm = headRawSum > 1e-4 ? 1 / headRawSum : 1;
      const lwTurn = ((-0.14) * knightLeanW + 0.06 * pillowRestW) * hNorm;
      const lwNod = (
        (BASE_HEAD_PITCH + 0.08 - spinePitch * 0.35) * napRollW
        + (BASE_HEAD_PITCH + 0.05 - spinePitch * 0.35) * knightLeanW
        + (TORSO_TILT_X - 0.74) * pillowRestW
        + (BASE_HEAD_PITCH + 0.04 + zenNodDelta * zenHeadW - spinePitch * 0.35) * zenHeadW
      ) * hNorm;
      const lwTilt = (0.32 * napRollW + (-0.10) * knightLeanW + 0.28 * pillowRestW) * hNorm;
      turnT = mix(turnT, lwTurn, loungeHeadW);
      nodT = mix(nodT, lwNod, loungeHeadW);
      tiltT = mix(tiltT, lwTilt, loungeHeadW);
    }
    const drowsyLidTarget = headDeny > 0.01
      ? clamp(napRollW * 0.96 + pillowRestW * 0.96 + zenHeadW * zenJoltLid, 0, 1) * headDeny
      : 0;
    const coolZenTarget = headDeny > 0.01
      ? clamp(knightLeanW * 0.78, 0, 1) * headDeny
      : 0;

    const actHeadMask = effActEnv * (1 - sleepE) * (1 - S.grab) * (1 - S.cheer) * (1 - S.shield) * (1 - S.lookAmt) * (1 - S.pet);
    if (effActKind && actHeadMask > 0.002) {
      if (effActKind === "balance") {
        tiltT += Math.sin(effActU * Math.PI * 3) * 0.16 * actHeadMask;
        nodT += -0.04 * actHeadMask;
      } else if (effActKind === "stretch") {
        nodT = mix(nodT, BASE_HEAD_PITCH - 0.12, actHeadMask);
        tiltT += Math.sin(effActU * Math.PI * 2) * 0.05 * actHeadMask;
      } else if (effActKind === "wave_hi") {
        tiltT = mix(tiltT, 0.13, actHeadMask);
        turnT = mix(turnT, 0.08, actHeadMask);
      } else if (effActKind === "swing") {
        tiltT += Math.sin(effActU * Math.PI * 4) * 0.09 * actHeadMask;
        nodT += Math.abs(Math.sin(effActU * Math.PI * 4)) * 0.04 * actHeadMask;
      } else if (effActKind === "peek_mouse") {
        turnT = mix(turnT, -0.18, actHeadMask);
        nodT = mix(nodT, BASE_HEAD_PITCH + 0.24, actHeadMask);
        tiltT = mix(tiltT, 0.10, actHeadMask);
      }
    }
    // 渐睡头姿按连续 sleepE 混合（无 0.5 跳变）
    const sleepHeadW = sleepE * (1 - S.shield) * (1 - S.grab) * (1 - S.pet) * (1 - loungeHeadW);
    if (sleepHeadW > 0.002) {
      turnT = mix(turnT, 0, sleepHeadW);
      nodT = mix(nodT, BASE_HEAD_PITCH + 0.28, sleepHeadW);
      tiltT = mix(tiltT, 0.09, sleepHeadW);
    }
    const peekHeadW = ep.amt * (1 - sleepE) * (1 - S.shield) * (1 - S.grab) * (1 - S.cheer);
    if (peekHeadW > 0.002) {
      const peekTurn = follow ? ep.headTurn + clamp(Math.tanh(pdx * 0.28) * 0.18, -0.18, 0.18) : ep.headTurn;
      const peekNod = BASE_HEAD_PITCH + ep.headNod + (follow ? clamp(Math.tanh(pdy * 0.35) * 0.14, -0.10, 0.14) : 0);
      turnT = mix(turnT, peekTurn, peekHeadW);
      nodT = mix(nodT, peekNod, peekHeadW);
      tiltT = mix(tiltT, ep.headTilt + ep.outDir * CAPY_EDGE_PEEK_CONFIG.waveHeadTiltBoost * ep.waveAmt, peekHeadW);
    }
    if (S.shield > 0.002) {
      // 轻柔害羞微低头（完整保留圆润橘吻与清晰甜美微笑，同时让短胖小手紧凑自然捂眼）
      turnT = mix(turnT, 0.0, S.shield);
      nodT = mix(nodT, BASE_HEAD_PITCH + 0.18, S.shield);
      tiltT = mix(tiltT, 0.04, S.shield);
    }

    const shieldHead = shielding || S.shield > 0.08;
    const tiltTargetFinal = tiltT + (state.earKick || 0) * 0.05;
    S.turn += (turnT - S.turn) * jEase(shieldHead ? 18 : 13.5);
    S.nod += (nodT - S.nod) * jEase(shieldHead ? 18 : 13.5);
    S.tilt += (tiltTargetFinal - S.tilt) * jEase(shieldHead ? 16 : 11.5);
    head.position.y = HEAD_IN_WAIST.y - (0.085 * S.typeAmt + 0.15 * pillowRestW + 0.082 * S.shield) * groundMask;
    head.position.z = HEAD_IN_WAIST.z + (0.06 * pillowRestW + 0.05 * S.shield) * groundMask;
    head.rotation.set(S.nod - TORSO_TILT_X, S.turn, S.tilt);

    let earsMoving = false;
    for (const e of earNodes) {
      const targetRz = e.baseRz + (typing ? Math.sin(t / 110 + e.side) * 0.05 : 0) + (jumpY > 0.02 ? e.side * 0.08 : 0) - S.tilt * 0.30 - (S.nod - BASE_HEAD_PITCH) * e.side * 0.20;
      [e.rz, e.rzVel] = damp(e.rz, e.rzVel, targetRz, 12, dt);
      e.pivot.rotation.z = e.rz;
      if (Math.abs(e.rzVel) > 0.025 || Math.abs(e.rz - targetRz) > 0.005) earsMoving = true;
    }

    // 头顶小橘子弹性跟晃（佩戴头顶外置头饰自动收起小橘子时静默跳过，避免悬空/报错）
    let tanMoving = false;
    if (tangerinePivot.visible) {
      const tanTargetRz = -S.tilt * (effActKind === "balance" ? mix(0.45, 0.85, effActEnv) : 0.45) + (typing ? Math.sin(t / 120) * 0.04 : 0);
      const tanTargetRx = -(S.nod - BASE_HEAD_PITCH) * 0.32;
      const tanTargetY = tanBaseY + jumpY * 0.03 + patBounce * 0.14;
      [tanState.rz, tanState.rzVel] = damp(tanState.rz, tanState.rzVel, tanTargetRz, 10, dt);
      [tanState.rx, tanState.rxVel] = damp(tanState.rx, tanState.rxVel, tanTargetRx, 10, dt);
      [tanState.y, tanState.yVel] = damp(tanState.y, tanState.yVel, tanTargetY, 14, dt);
      tangerinePivot.rotation.set(tanState.rx, 0, tanState.rz);
      tangerinePivot.position.y = clamp(tanState.y, tanBaseY - 0.008, tanBaseY + 0.024);
      tanMoving = (
        Math.abs(tanState.rzVel) > 0.025
        || Math.abs(tanState.rxVel) > 0.025
        || Math.abs(tanState.yVel) > 0.01
        || Math.abs(tanState.rz - tanTargetRz) > 0.005
        || Math.abs(tanState.rx - tanTargetRx) > 0.005
      );
    }

    const spBoost = S.pet;
    const spPulse1 = 0.72 + 0.28 * Math.sin(t / 290);
    const spPulse2 = 0.72 + 0.28 * Math.cos(t / 330);
    sp1.visible = sp2.visible = spBoost > 0.01 && sleep < 0.95;
    sp1.scale.setScalar(spPulse1 * 0.85);
    sp2.scale.setScalar(spPulse2 * 0.78);
    sp1.material.opacity = spBoost * (0.55 + 0.42 * spPulse1) * (1 - sleep);
    sp2.material.opacity = spBoost * (0.45 + 0.42 * spPulse2) * (1 - sleep);

    S.drowsyLid += (drowsyLidTarget - S.drowsyLid) * jEase(drowsyLidTarget ? 10 : 16);
    S.coolZen += (coolZenTarget - S.coolZen) * jEase(coolZenTarget ? 10 : 14);
    // 单一权威生物眨眼时钟（不再叠加 app.js 的 2D state.close 导致双时钟抢拍乱眨）
    const blinking = pacingFrame.blinkClosed && !grabbed && !cheering && !cheekyActive && S.coolZen < 0.3 && S.drowsyLid < 0.3;
    const lidT = Math.max(sleep, S.shield, S.drowsyLid, blinking ? 1 : 0);
    S.lid += (lidT - S.lid) * jEase(22);
    S.happy += ((petting ? 1 : 0) - S.happy) * ease(18);
    const zenTarget = zenActive ? 1 : clamp(S.coolZen * (1 - S.lid), 0, 1);
    S.zen += (zenTarget - S.zen) * jEase(14);

    // 灵动眼球注视（与头部共享同一严格单调曲线 followX，零折返、无斗鸡眼）
    let gx = mix(
      clamp(S.ambGazeX, -0.15, 0.15),
      clamp(followX * CAPY_FOLLOW_PARAMS.gazeXMax, -CAPY_FOLLOW_PARAMS.gazeXMax, CAPY_FOLLOW_PARAMS.gazeXMax),
      S.followAmt,
    );
    let gy = mix(
      clamp(S.ambGazeY, -0.08, 0.12),
      pdy >= 0 ? -Math.tanh(pdy * 0.72) * 0.11 : Math.tanh(-pdy * 0.65) * 0.12,
      S.followAmt,
    );
    if (S.coolZen > 0.01) {
      gx = mix(gx, -0.12, S.coolZen * (1 - S.followAmt));
      gy = mix(gy, -0.04, S.coolZen * (1 - S.followAmt));
    }
    if (S.lookAmt > 0.002) {
      gx = mix(gx, lastSide === "L" ? -0.14 : 0.14, S.lookAmt);
      gy = mix(gy, -0.08, S.lookAmt);
    }
    if (effActKind === "peek_mouse" && effActEnv > 0.005) {
      const pmW = effActEnv * (1 - S.followAmt) * (1 - S.lookAmt) * (1 - sleepE);
      gx = mix(gx, -0.15, pmW);
      gy = mix(gy, -0.09, pmW);
    }
    if (thinkPose && S.aiThinkAmt > 0.002) {
      const thGazeW = S.aiThinkAmt * (1 - S.followAmt) * (1 - S.lookAmt) * (1 - sleepE);
      gx = mix(gx, thinkPose.gazeX, thGazeW);
      gy = mix(gy, thinkPose.gazeY, thGazeW);
    }
    if (ep.amt > 0.005 && sleepE < 0.9) {
      const pGx = follow ? clamp(ep.gazeX + Math.tanh(pdx * 0.35) * 0.12, -0.22, 0.22) : ep.gazeX;
      const pGy = follow ? clamp(ep.gazeY - Math.tanh(pdy * 0.50) * 0.12, -0.24, 0.13) : ep.gazeY;
      gx = mix(gx, pGx, ep.amt * (1 - sleepE));
      gy = mix(gy, pGy, ep.amt * (1 - sleepE));
    }
    S.gazeX += (gx - S.gazeX) * ease(18);
    S.gazeY += (gy - S.gazeY) * ease(18);

    const showShock = !asleep && !shielding && grabbed && !cheering;
    const showLaugh = !asleep && !shielding && (cheering || petting || jumpY > 0.04) && !grabbed && !cheekyActive;
    S.laugh += ((showLaugh ? 1 : 0) - S.laugh) * ease(20);
    S.shock = (S.shock || 0) + (((showShock ? 1 : 0) - (S.shock || 0)) * ease(20));

    headFurMat.uniforms.uLaugh.value = S.laugh;
    headFurMat.uniforms.uCheeky.value = S.cheeky * (1 - S.laugh) * (1 - S.shock);
    headFurMat.uniforms.uShock.value = S.shock;
    headFurMat.uniforms.uShield.value = S.shield;
    const restBase = clamp(1 - Math.max(S.cheer, S.grab, S.shield, loungeTotal), 0, 1);
    const restCreaseL = restBase * (1 - S.mouseAmt);
    const restCreaseR = restBase * (1 - S.waveAmt) * (1 - S.aiThinkAmt);
    bodyMat.uniforms.uRestCrease.value.set(restCreaseL, restCreaseR);
    for (const em of eyeMats) {
      em.uniforms.uLook.value.set(S.gazeX, S.gazeY);
      em.uniforms.uLid.value = S.lid;
      em.uniforms.uHappy.value = S.happy;
      em.uniforms.uZen.value = S.zen;
      em.uniforms.uShock.value = S.shock;
    }

    pet.updateMatrixWorld(true);

    const cover = smooth(0.01, 0.98, S.shield);
    coverInk.value = cover;
    // 三次贝塞尔曲线仅用于密码盾捂眼；动鼠标时保持原生短胖手臂自然轻抬趋势，零拉伸零变形
    bodyMat.uniforms.uCubicW.value.set(cover, cover);
    if (cover > 0) head.worldToLocal(coverView.copy(camera.position));

    let pawsMoving = false;
    for (const side of ["L", "R"]) {
      const p = pawRig[side];
      const since = Math.max(0, t - p.tapAt);
      const sSign = side === "L" ? -1 : 1;
      const otherSide = side === "L" ? "R" : "L";
      const otherSince = t - pawRig[otherSide].tapAt;
      const otherActive = otherSince >= 0 && otherSince < STRIKE + 40;
      let wristPitchTarget = 0;

      if (show && p.tapAt > -1e8 && since < RISE) {
        if (since > 0 && p.tapAt >= state.checkTapSince) drewKeyTap = true;
        worldToUpperClamped(side, p.worldX, KEY_TOP + 0.04, p.worldZ, p.to);
        const u = since / RISE;
        p.pos.lerpVectors(p.from, p.to, smooth(0, 1, u));
        p.pos.y += Math.sin(u * Math.PI) * 0.26;
        p.pos.x += sSign * Math.sin(u * Math.PI) * 0.08;
        wristPitchTarget = 0.26;
        pawsMoving = true;
      } else if (show && p.tapAt > -1e8 && since < STRIKE) {
        if (since > 0 && p.tapAt >= state.checkTapSince) drewKeyTap = true;
        worldToUpperClamped(side, p.worldX, KEY_TOP + 0.04, p.worldZ, p.to);
        if (!p.landed) {
          p.landed = true;
          jolt = t;
        }
        const u = (since - RISE) / FALL;
        p.pos.lerpVectors(p.to, HOVER[side], smooth(0, 1, u) * 0.48);
        wristPitchTarget = -0.24;
        pawsMoving = true;
      } else {
        if (!p.landed) {
          p.landed = true;
          if (show) jolt = t;
        }
        if (show && p.keys.size) {
          worldToUpperClamped(side, p.worldX, KEY_TOP + 0.03, p.worldZ, p.to);
          p.pos.lerp(p.to, ease(24));
          wristPitchTarget = -0.24;
          pawsMoving = true;
        } else {
          // 彻底消除 STRIKE(112ms) -> STRIKE+100(212ms) 的 100ms 悬空死区，且全状态目标按连续权重丝滑融合
          if (show) {
            const idleSwayScale = (1 - (side === "L" ? S.mouseAmt : S.mouseAmt * 0.45)) * (1 - S.hoverAmt) * (1 - loungeTotal);
            goal.copy(DESK_IDLE[side]);
            goal.y += breath * 0.014;
            goal.x += sSign * (0.008 + breath * 0.004) * idleSwayScale;
            goal.z += breath * 0.008 * idleSwayScale;

            // 鼠标互动姿态：左手自然向左侧小鼠标轻轻抬起并随光标微摆、点击利落下压；右手自然放松垂放（边打字边动鼠标互不冲突）
            if (S.mouseAmt > 0.002) {
              if (side === "L") {
                computeCapybaraMouseGestureGoal(
                  { dirX: S.dirX, dirY: S.dirY, mouseClickAmt: S.mouseClickAmt, breath },
                  mousePawGoal,
                );
                goal.lerp(mousePawGoal, S.mouseAmt);
                wristPitchTarget = mix(wristPitchTarget, 0.12 - 0.34 * S.mouseClickAmt, S.mouseAmt);
              } else {
                mousePawGoal.set(
                  DESK_IDLE.R.x,
                  DESK_IDLE.R.y + breath * 0.014,
                  DESK_IDLE.R.z + 0.025,
                );
                goal.lerp(mousePawGoal, S.mouseAmt * (1 - S.hoverAmt));
              }
            }

            const hoverW = side === "L" ? S.hoverAmt * (1 - S.mouseAmt) : S.hoverAmt;
            if (hoverW > 0.002) {
              hoverGoal.copy(HOVER[side]);
              if (otherActive) {
                hoverGoal.y += 0.14;
                hoverGoal.x += sSign * 0.08;
              }
              goal.lerp(hoverGoal, hoverW);
              wristPitchTarget = mix(wristPitchTarget, 0.20, hoverW);
            }

            if (effActKind && effActEnv > 0.002) {
              if (effActKind === "swing") {
                const sw = Math.sin(effActU * Math.PI * 4 + (side === "L" ? 0 : Math.PI));
                actGoal.set(sSign * (0.70 + Math.abs(sw) * 0.05), 0.66 + Math.max(0, sw) * 0.14, 0.28 + sw * 0.16);
              } else if (effActKind === "balance") {
                actGoal.set(sSign * 0.82, 0.78 + Math.sin(effActU * Math.PI * 3 + sSign) * 0.07, 0.20);
              } else if (effActKind === "wave_hi") {
                if (side === "R") {
                  actGoal.set(0.76 + Math.sin(effActU * Math.PI * 6) * 0.10, 1.36 + Math.cos(effActU * Math.PI * 6) * 0.04, 0.22);
                } else {
                  actGoal.set(-0.68, 0.64, 0.28);
                }
              } else if (effActKind === "stretch") {
                actGoal.set(sSign * 0.84, 1.48, 0.22);
              } else if (effActKind === "peek_mouse") {
                if (side === "L") {
                  actGoal.set(-0.72, 0.66 + Math.sin(effActU * Math.PI * 5) * 0.04, 0.40);
                } else {
                  actGoal.copy(DESK_IDLE.R);
                }
              } else {
                actGoal.copy(goal);
              }
              goal.lerp(actGoal, effActEnv * (1 - S.mouseAmt) * (1 - S.hoverAmt));
            }

            if (loungeTotal > 0.002) {
              const napArmCrouchX = sSign * 0.52;
              const napArmCrouchY = 0.56;
              const napArmCrouchZ = 0.42;
              const napArmX = side === "R" ? mix(napArmCrouchX, 0.62, napRollW) : mix(napArmCrouchX, -0.14, napRollW);
              const napArmY = side === "R" ? mix(napArmCrouchY, 1.24, napRollW) : mix(napArmCrouchY, 0.66 + breath * 0.025, napRollW);
              const napArmZ = side === "R" ? mix(napArmCrouchZ, 0.18, napRollW) : mix(napArmCrouchZ, 0.48, napRollW);

              const knArmX = side === "R" ? mix(0.84, 0.82, knightLeanW) : -0.46;
              const knArmY = side === "R" ? mix(1.18, 1.46, knightLeanW) : 0.64;
              const knArmZ = side === "R" ? mix(0.30, 0.14, knightLeanW) : 0.34;

              const pilArmX = side === "L" ? -0.18 : 0.22;
              const pilArmY = (side === "L" ? 0.48 : 0.46) + breath * 0.012;
              const pilArmZ = side === "L" ? 0.72 : 0.68;

              const zenArmX = sSign * 0.28;
              const zenArmY = 0.58 + breath * 0.018;
              const zenArmZ = 0.54;

              const denom = Math.max(napW + knightW + pillowW + zenSitW, 1e-4);
              loungeGoal.set(
                (napArmX * napW + knArmX * knightW + pilArmX * pillowW + zenArmX * zenSitW) / denom,
                (napArmY * napW + knArmY * knightW + pilArmY * pillowW + zenArmY * zenSitW) / denom,
                (napArmZ * napW + knArmZ * knightW + pilArmZ * pillowW + zenArmZ * zenSitW) / denom,
              );
              goal.lerp(loungeGoal, loungeTotal);
            }
          } else {
            goal.copy(REST[side]);
            goal.y += breath * 0.014 + S.rhythmAmt * rhythmBeat * 0.065;
            goal.x += sSign * breath * 0.008;
            goal.z += breath * 0.008 + S.rhythmAmt * 0.05;
            if (ep.amt > 0.002) {
              computeCapybaraEdgePeekPawGoal({
                side,
                sideSign: ep.sideSign,
                waveAmt: ep.waveAmt,
                tapBeat: ep.tapBeat,
                duckAmt: ep.duckAmt,
                t,
              }, peekGoal);
              goal.lerp(peekGoal, ep.amt);
            }
          }

          if (thinkPose && side === "R" && S.aiThinkAmt > 0.002 && ep.amt < 0.05 && loungeTotal < 0.05) {
            const thArmW = S.aiThinkAmt * (1 - S.waveAmt) * (1 - S.cheer) * (1 - S.grab);
            if (thArmW > 0.002) {
              goal.lerp(thinkPose.pawR, thArmW);
              goal.x += thinkPose.arcOutX * (1 - S.waveAmt) * (1 - S.cheer) * (1 - S.grab);
              wristPitchTarget = mix(wristPitchTarget, thinkPose.wristPitch, thArmW);
            }
          }
          if (shouldApplyCapybaraAiWave({ side, show, epAmt: ep.amt, waveAmt: S.waveAmt })) {
            wavePawGoal.set(0.86 + Math.sin(t / 72) * 0.12, 1.56 + Math.cos(t / 72) * 0.06, 0.16);
            goal.lerp(wavePawGoal, S.waveAmt);
          }
          if (S.cheer > 0.002) {
            cheerGoal.set(
              side === "L" ? -0.82 : 0.84,
              (side === "L" ? 1.93 : 1.88) + Math.sin(t / 78 + (side === "L" ? -1 : 1)) * 0.04,
              0.12,
            );
            goal.lerp(cheerGoal, S.cheer);
          }
          if (S.grab > 0.002) {
            grabGoal.set(sSign * 0.84, 0.72 + Math.sin(t / 120 + (side === "L" ? 0 : 1.6)) * 0.03, 0.10);
            goal.lerp(grabGoal, S.grab);
          }

          const armRate = (S.hoverAmt > 0.1 || S.cheer > 0.02 || S.grab > 0.02 || S.waveAmt > 0.02 || (side === "L" && S.mouseAmt > 0.05)) ? 18 : 14;
          p.pos.lerp(goal, jEase(armRate));
          if (p.pos.distanceTo(goal) > 0.008) pawsMoving = true;
        }
      }

      const armMaxStretch = Math.max(
        mix(1.06, 1.10, S.typeAmt),
        mix(1.06, side === "L" ? CAPY_DESK_LAYOUT.mouseArmMaxStretch : 1.06, S.mouseAmt),
        mix(1.06, Math.max(1.48, mix(1.06, 1.62, pillowW)), loungeTotal),
        mix(1.06, 1.38, S.cheer),
        mix(1.06, side === "R" ? CAPY_AI_THINKING_CONFIG.maxStretch : 1.06, S.aiThinkAmt),
        mix(1.06, 1.22, stretchEnv),
        mix(1.06, CAPY_DESK_LAYOUT.mouseArmMaxStretch, ep.amt),
      );
      let tip = p.pos;
      let cubicActive = false;
      if (cover > 0.001) {
        // 一体成型原生三次贝塞尔捂眼：真肩根零移位长出圆润弧臂，绕过圆颊轻覆双眼，原版胖手无缝衔接腕端
        const eye = eyeCenters[side];
        const planeZ = HEAD_RZ + 0.16;
        coverTip.subVectors(coverView, eye).normalize();
        const parallax = (planeZ - eye.z) * smooth(0.10, 0.55, coverTip.z) / Math.max(0.40, coverTip.z);
        coverTip.set(
          eye.x + clamp(coverTip.x * parallax, -0.15, 0.15) - sSign * 0.006,
          eye.y + clamp(coverTip.y * parallax, -0.15, 0.15) + 0.090,
          planeZ,
        );
        head.localToWorld(coverTip);
        waistPivot.worldToLocal(shieldTipTorso.copy(coverTip)).add(WAIST_PIV);

        // 末端腕点 P3 退回一个胖手长度，使原生胖手圆掌中心稳覆双眼
        cubC0.copy(BIND_SHOULDER[side]);
        cubC1.set(sSign * 0.60, 0.26, 0.44);
        cubC2.set(sSign * 0.49, 0.58, 0.86);
        cubTang.subVectors(shieldTipTorso, cubC2).normalize();
        cubC3.copy(shieldTipTorso).addScaledVector(cubTang, -0.138);
        const suf = side === "L" ? "L" : "R";
        bodyMat.uniforms[`uC0${suf}`].value.copy(cubC0);
        bodyMat.uniforms[`uC1${suf}`].value.copy(cubC1);
        bodyMat.uniforms[`uC2${suf}`].value.copy(cubC2);
        bodyMat.uniforms[`uC3${suf}`].value.copy(cubC3);
        cubicActive = true;
      }
      // 克制柔顺的微弧软臂（连续权重混合，无阈值跳变，始终保持潮玩短胖小手原比例）
      const bendMask = (1 - cover) * (1 - loungeTotal) * (1 - ep.amt) * (1 - S.grab);
      const mouseBendL = side === "L" ? S.mouseAmt * (1 - S.cheer) : 0;
      const bx = mix(mix(sSign * 0.008, sSign * 0.016, S.typeAmt), sSign * 0.032, S.cheer) - 0.010 * mouseBendL;
      const by = mix(mix(0.002, 0.006, S.typeAmt), -0.020, S.cheer) + 0.016 * mouseBendL;
      const bz = mix(mix(0.002, -0.004, S.typeAmt), 0.012, S.cheer) + 0.010 * mouseBendL;
      armBendGoal.set(bx, by, bz).multiplyScalar(bendMask);
      p.bend.lerp(armBendGoal, jEase(14));

      const edgeShoulderPiv = ep.amt > 0.002
        ? computeCapybaraEdgeShoulderPivot({
          side,
          sideSign: ep.sideSign,
          epAmt: ep.amt,
          waveAmt: ep.waveAmt,
          cheer: S.cheer,
          cover,
        }, edgeShoulderTmp)
        : (thinkPose && side === "R" && S.aiThinkAmt > 0.002 && S.cheer < 0.05 && cover < 0.05 ? thinkPose.shoulderR : null);
      poseArm(
        p,
        tip,
        1.0 + 0.12 * S.grab * (1 - S.cheer) + 0.08 * cover,
        armMaxStretch,
        S.cheer,
        S.typeAmt,
        cover,
        S.mouseAmt * (1 - S.typeAmt),
        p.bend,
        edgeShoulderPiv,
      );
      p.wristRx += (wristPitchTarget * (1 - cover) - (p.wristRx || 0)) * ease(20);
      p.relaxedGrp.rotation.x = (side === "L" ? 1 : -1) * p.wristRx;
      p.relaxedGrp.rotation.y = 0;
      p.relaxedGrp.rotation.z = 0;

      if (cubicActive) {
        // 将原生胖手（pivot + wristMount）无缝精准锁定在三次贝塞尔腕端 B(1)=P3 与末端切线 T(1)
        const stdWrist = shieldTipTorso.copy(armPivCurr).addScaledVector(armUp, BIND_ARM_SEG * p.scaleY);
        const wristPos = cubC0.lerpVectors(stdWrist, cubC3, cover).sub(WAIST_PIV);
        cubTang.subVectors(cubC3, cubC2).normalize();
        cubRef.set(0, 0, sSign);
        cubSide.crossVectors(cubTang, cubRef);
        if (cubSide.lengthSq() < 1e-5) cubSide.set(sSign, 0, 0);
        else cubSide.normalize();
        cubFwd.crossVectors(cubSide, cubTang).normalize();
        cubMat4.makeBasis(cubSide, cubTang, cubFwd);
        armEndQuat.setFromRotationMatrix(cubMat4);

        p.pivot.position.copy(wristPos);
        p.pivot.quaternion.slerp(armEndQuat, cover);
        p.pivot.scale.setScalar(p.scaleXZ);
        p.wristMount.position.set(0, 0, 0);
        p.wristMount.scale.set(1, 1, 1);
        p.wristJoint.quaternion.identity();
        if (side === "L") {
          const stdLenL = BIND_ARM_SEG * p.scaleY + CAPY_PALM_CENTER_OFFSET;
          const cubLenL = evalCubicArcLength(BIND_SHOULDER.L, cubC1, cubC2, cubC3) + CAPY_PALM_CENTER_OFFSET;
          S.armLengthL = mix(stdLenL, cubLenL, cover);
        }
      } else {
        p.wristMount.position.set(0, BIND_ARM_SEG, 0);
        if (side === "L") {
          S.armLengthL = BIND_ARM_SEG * p.scaleY + CAPY_PALM_CENTER_OFFSET;
        }
      }

      // 噜噜 IP 全程保持同一只圆润连指胖手（欢呼/被抓也不切换拳头或张指手，杜绝两套手模交叉缩放的重影）
      p.relaxedGrp.visible = true;
    }
    pet.updateMatrixWorld(true);

    // 呼吸呼噜鼻泡 + 头右上方飘浮 Zzz / 梦想泡泡（keyboard_knight 为半眯眼倚键盘发呆耍酷，不触发睡眠 Zzz）
    const fxBlocked = grabbed || cheering || shielding || petting || typing || mousing || ep.amt > 0.12;
    const zenAwakeDip = zenSitW * (zenNodCycle >= 0.70 && zenNodCycle < 0.80 ? 0.25 : 1.0);
    const zzzGoal = fxBlocked ? 0 : Math.max(smooth(0.45, 0.92, sleep), clamp(napRollW + pillowRestW + zenAwakeDip, 0, 1));
    const snoreGoal = zzzGoal;
    S.zzzAmt += (zzzGoal - S.zzzAmt) * jEase(zzzGoal ? 4.5 : 16);
    S.snoreAmt += (snoreGoal - S.snoreAmt) * jEase(snoreGoal ? 4.5 : 16);

    const zzzMoving = Math.abs(zzzGoal - S.zzzAmt) > 0.015 || Math.abs(snoreGoal - S.snoreAmt) > 0.015;
    const zenJolting = zenSitW > 0.5 && zenNodCycle >= 0.68 && zenNodCycle <= 0.88;
    S.loungeAnimating = loungeAnyRamp || loungeAnyDelta || !!effActKind || zzzMoving || zenJolting;

    // 全覆盖 isAnimating()：任一状态权重过渡、位姿/头眼/爪子残差、眨眼、耳橘弹簧或小动作未收敛时保持 60fps 丝滑渲染
    const weightsSettling = (
      Math.abs((typingPose ? 1 : 0) - S.typeAmt) > 0.004
      || Math.abs((mousingActive ? 1 : 0) - S.mouseAmt) > 0.004
      || Math.abs((cheering ? 1 : 0) - S.cheer) > 0.004
      || Math.abs((cheekyActive ? 1 : 0) - S.cheeky) > 0.004
      || Math.abs((petting ? 1 : 0) - S.pet) > 0.004
      || Math.abs((grabbed ? 1 : 0) - S.grab) > 0.004
      || Math.abs((shielding ? 1 : 0) - S.shield) > 0.004
      || Math.abs(waveTarget - S.waveAmt) > 0.004
      || Math.abs((aiThinking ? 1 : 0) - S.aiThinkAmt) > 0.004
      || S.aiThinkAmt > 0.02
      || Math.abs(actTarget - S.actAmt) > 0.004
      || Math.abs((hover ? 1 : 0) - S.hoverAmt) > 0.004
      || Math.abs((looking ? 1 : 0) - S.lookAmt) > 0.004
      || Math.abs(followTarget - S.followAmt) > 0.004
      || Math.abs(lidT - S.lid) > 0.008
      || Math.abs(drowsyLidTarget - S.drowsyLid) > 0.008
      || Math.abs(coolZenTarget - S.coolZen) > 0.008
      || Math.abs((showLaugh ? 1 : 0) - S.laugh) > 0.008
      || Math.abs((showShock ? 1 : 0) - S.shock) > 0.008
      || (sleep > 0.005 && sleep < 0.995)
    );
    const poseSettling = (
      Math.abs(shiftTargetX - S.shiftX) > 0.004
      || Math.abs(shiftTargetZ - S.shiftZ) > 0.004
      || Math.abs(turnT - S.turn) > 0.008
      || Math.abs(nodT - S.nod) > 0.008
      || Math.abs(tiltTargetFinal - S.tilt) > 0.008
      || Math.abs(gx - S.gazeX) > 0.005
      || Math.abs(gy - S.gazeY) > 0.005
      || Math.abs(leanTargetX - upper.rotation.x) > 0.006
      || Math.abs(leanTargetY - upper.rotation.y) > 0.006
      || Math.abs(leanTargetZ - upper.rotation.z) > 0.006
      || Math.abs(pelvisPitchT - S.pelvisPitch) > 0.004
      || Math.abs(pelvisYawT - S.pelvisYaw) > 0.004
      || Math.abs(pelvisRollT - S.pelvisRoll) > 0.004
      || Math.abs(waistBendT - S.waistBend) > 0.004
      || Math.abs(waistYawT - S.waistYaw) > 0.004
      || Math.abs(waistRollT - S.waistRoll) > 0.004
      || Math.abs(mousePadTargetX - S.mousePadX) > 0.003
      || Math.abs(mousePadTargetZ - S.mousePadZ) > 0.003
      || S.mouseClickAmt > 0.01
    );
    const transientFx = (
      blinking
      || pacingFrame.doubleBlinkPending
      || (ju >= 0 && ju < 1)
      || S.tapImpulse > 0.01
      || clickBounce > 0.001
      || S.stepEnergy > 0.02
      || (ep.amt > 0.005 && ep.amt < 0.995)
    );
    S.animating = S.loungeAnimating || weightsSettling || poseSettling || pawsMoving || earsMoving || tanMoving || transientFx;

    snoreBubbleMesh.visible = S.snoreAmt > 0.02;
    if (snoreBubbleMesh.visible) {
      const snorePulse = 0.54 + 0.46 * Math.sin(S.phase - 0.55);
      const sB = (0.40 + 0.66 * snorePulse) * S.snoreAmt;
      snoreBubbleMesh.scale.set(sB * 1.08, sB * 0.96, sB * 1.08);
      snoreBubbleMat.uniforms.uOpacity.value = clamp(S.snoreAmt * (0.72 + 0.24 * snorePulse), 0, 0.94);
    }

    const thinkBubbleAmt = fxBlocked || S.zzzAmt > 0.02 ? 0 : S.aiThinkAmt;
    sleepFxGroup.visible = S.zzzAmt > 0.02 || thinkBubbleAmt > 0.02;
    if (sleepFxGroup.visible) {
      head.getWorldPosition(zzzAnchor);
      const ax = clamp(zzzAnchor.x + mix(0.46, -0.12, knightLeanW), -1.50, 1.48);
      const ay = clamp(zzzAnchor.y + mix(0.42, 0.64, knightLeanW), 0.75, 2.34);
      const az = clamp(zzzAnchor.z + 0.30, -0.20, 0.90);
      const driftX = mix(0.62, -0.16, knightLeanW);
      for (let i = 0; i < zzzSprites.length; i++) {
        const sp = zzzSprites[i];
        if (S.zzzAmt <= 0.02) {
          sp.visible = false;
          continue;
        }
        const zp = ((t * 0.00038 + i / zzzSprites.length) % 1 + 1) % 1;
        const zAlpha = smooth(0.0, 0.18, zp) * (1 - smooth(0.68, 1.0, zp)) * S.zzzAmt;
        const zScale = mix(0.19, 0.42, smooth(0.0, 0.58, zp)) * (1 - 0.16 * smooth(0.76, 1.0, zp));
        sp.position.set(
          ax + mix(0.10, -0.06, knightLeanW) + zp * driftX + Math.sin(zp * Math.PI * 2 + i * 1.7) * 0.08,
          ay + zp * 0.78,
          az + zp * 0.14,
        );
        sp.scale.setScalar(zScale);
        sp.material.rotation = Math.sin(zp * Math.PI * 2 + i * 1.4) * 0.16 - 0.06;
        sp.material.opacity = zAlpha;
        sp.visible = zAlpha > 0.01;
      }
      const bDream = S.zzzAmt > 0.02;
      const bAmt = bDream ? S.zzzAmt : thinkBubbleAmt * 0.90;
      const bSpd = bDream ? 0.00046 : 0.00036;
      const bFloor = bDream ? 0 : thinkBubbleAmt * 0.30;
      for (let i = 0; i < dreamBubbles.length; i++) {
        const sp = dreamBubbles[i];
        const bp = ((t * bSpd + i * 0.5 + 0.22) % 1 + 1) % 1;
        const bAlpha = Math.max(smooth(0.0, 0.16, bp) * (1 - smooth(0.66, 1.0, bp)) * bAmt * 0.92, bFloor);
        const bScale = mix(0.11, 0.22, bp);
        sp.position.set(
          ax + (i === 0 ? 0.02 : 0.24 * (1 - knightLeanW)) + bp * (driftX * 0.72) + Math.cos(bp * Math.PI * 2 + i) * 0.06,
          ay - 0.08 + bp * 0.72,
          az + 0.12 + bp * 0.12,
        );
        sp.scale.setScalar(bScale);
        sp.material.opacity = bAlpha;
        sp.visible = bAlpha > 0.01;
      }
    }

    // 躺卧/靠边/立键盘等休眠形态动态更新交互命中区，避免透明穿透框错位
    if (loungeTotal > 0.05 && show && ep.amt < 0.1) {
      if (t - lastHitAt > 220) {
        const qH = `${Math.round(pet.position.x * 40)},${Math.round(pet.position.y * 40)},${Math.round(pet.rotation.z * 40)},${Math.round(kStandAmt * 40)}`;
        if (qH !== lastHitKey) {
          lastHitKey = qH;
          lastHitAt = t;
          hitCustomActive = true;
          const pts = [
            head.localToWorld(hitProjPt.set(0, 0, 0)).clone(),
            head.localToWorld(hitProjPt.set(-0.68, 0.25, 0)).clone(),
            head.localToWorld(hitProjPt.set(0.68, 0.48, 0)).clone(),
            torso.localToWorld(hitProjPt.set(0, 0, 0)).clone(),
            torso.localToWorld(hitProjPt.set(-0.52, -0.58, 0)).clone(),
            torso.localToWorld(hitProjPt.set(0.52, -0.58, 0)).clone(),
          ];
          let minPx = 560;
          let maxPx = 0;
          let minPy = 520;
          let maxPy = 0;
          for (const wp of pts) {
            wp.project(camera);
            const sx = (wp.x + 1) * 280;
            const sy = (1 - wp.y) * 260;
            if (sx < minPx) minPx = sx;
            if (sx > maxPx) maxPx = sx;
            if (sy < minPy) minPy = sy;
            if (sy > maxPy) maxPy = sy;
          }
          const hCx = Math.round(clamp((minPx + maxPx) * 0.5, 40, 520));
          const hCy = Math.round(clamp((minPy + maxPy) * 0.5, 40, 480));
          const hRx = Math.round(clamp((maxPx - minPx) * 0.5 + 48, 95, 250));
          const hRy = Math.round(clamp((maxPy - minPy) * 0.5 + 44, 95, 230));
          const rects = [[38, 362, 536, 502]];
          if (kStandAmt > 0.25) {
            let kMinX = 560;
            let kMaxX = 0;
            let kMinY = 520;
            let kMaxY = 0;
            board.updateMatrixWorld(true);
            for (const kc of KB_CORNERS) {
              hitProjPt.copy(kc).applyMatrix4(board.matrixWorld).project(camera);
              const kx = (hitProjPt.x + 1) * 280;
              const ky = (1 - hitProjPt.y) * 260;
              if (kx < kMinX) kMinX = kx;
              if (kx > kMaxX) kMaxX = kx;
              if (ky < kMinY) kMinY = ky;
              if (ky > kMaxY) kMaxY = ky;
            }
            rects.push([
              Math.round(clamp(kMinX - 10, 0, 560)),
              Math.round(clamp(kMinY - 10, 0, 520)),
              Math.round(clamp(kMaxX + 10, 0, 560)),
              Math.round(clamp(kMaxY + 10, 0, 520)),
            ]);
          }
          if (api) {
            api.hit = { ellipses: [[hCx, hCy, hRx, hRy]], rects };
            api.hitVersion++;
          }
        }
      }
    } else if (hitCustomActive) {
      hitCustomActive = false;
      lastHitKey = "";
      if (api) {
        api.hit = DEFAULT_HIT;
        api.hitVersion++;
      }
    }

    themeCtrl.update(t * 0.001);
    kbReveal.apply(show, dt);
    const orbitDeg = Number.isFinite(state.cameraOrbitDeg) ? state.cameraOrbitDeg : 0;
    if (orbitDeg !== 0) {
      const rad = (orbitDeg * Math.PI) / 180;
      const pivotZ = PET_Z;
      const dz = 8.05 - pivotZ;
      camera.position.set(Math.sin(rad) * dz, 2.68, pivotZ + Math.cos(rad) * dz);
      camera.lookAt(0, 1.22, pivotZ + 0.35);
      camera.updateMatrixWorld(true);
    }
    edgePeek.measurePeekFace(state);
    renderer.render(scene, camera);
    if (orbitDeg !== 0) {
      camera.position.set(0, 2.68, 8.05);
      camera.lookAt(0, 1.22, 0.08);
      camera.updateMatrixWorld(true);
    }
    kbReveal.restore();
    return drewKeyTap;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    themeCtrl.dispose();
    scene.traverse((o) => {
      o.geometry?.dispose?.();
      const list = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of list) {
        m.map?.dispose?.();
        m.dispose?.();
      }
    });
    renderer.dispose();
    renderer.forceContextLoss?.();
  }

  resize();
  api = {
    id: "capybara",
    visiblePetBounds: edgePeek.visiblePetBounds, visibleHeadBounds: edgePeek.visibleHeadBounds,
    peekFaceBounds: edgePeek.peekFaceBounds,
    tier: initialTier,
    sleepIdleSec: CAPY_PACING_CONFIG.sleepAfterSec,
    hit: DEFAULT_HIT,
    hitVersion: 0,
    dispose,
    resize,
    frame,
    press,
    release,
    isMousing,
    hitTest,
    poke,
    headPoint,
    pawPoint,
    isAnimating: () => S.animating,
    debugState: () => {
      pawRig.L.wristJoint.localToWorld(dbgPalmWorldL.set(0, CAPY_DESK_LAYOUT.palmCenterOffset, 0));
      pawRig.R.wristJoint.localToWorld(dbgPalmWorldR.set(0, CAPY_DESK_LAYOUT.palmCenterOffset, 0));
      dbgMouseTopWorld.set(CAPY_DESK_LAYOUT.mousePawLocalX, CAPY_DESK_LAYOUT.mousePawSurfY, CAPY_DESK_LAYOUT.mousePawLocalZ);
      mouse.localToWorld(dbgMouseTopWorld);
      return {
        shiftX: S.shiftX,
        shiftZ: S.shiftZ,
        turn: S.turn,
        nod: S.nod,
        tilt: S.tilt,
        gazeX: S.gazeX,
        gazeY: S.gazeY,
        upperYaw: upper.rotation.y,
        pelvisPitch: S.pelvisPitch,
        pelvisYaw: S.pelvisYaw,
        waistBend: S.waistBend,
        waistYaw: S.waistYaw,
        pelvisRoll: S.pelvisRoll,
        waistRoll: S.waistRoll,
        rootY: pet.position.y,
        totalHeadYaw: upper.rotation.y + S.pelvisYaw + S.waistYaw + S.turn,
        squatAmt: S.squatAmt,
        mousing: mouseNow,
        mouseAmt: S.mouseAmt,
        mouseClickAmt: S.mouseClickAmt,
        typeAmt: S.typeAmt,
        actAmt: S.actAmt,
        dirX: S.dirX,
        dirY: S.dirY,
        mousePos: { x: mouse.position.x, y: mouse.position.y, z: mouse.position.z },
        mouseTopWorld: { x: dbgMouseTopWorld.x, y: dbgMouseTopWorld.y, z: dbgMouseTopWorld.z },
        pawLPos: { x: pawRig.L.pos.x, y: pawRig.L.pos.y, z: pawRig.L.pos.z },
        pawRPos: { x: pawRig.R.pos.x, y: pawRig.R.pos.y, z: pawRig.R.pos.z },
        pawLWorld: { x: dbgPalmWorldL.x, y: dbgPalmWorldL.y, z: dbgPalmWorldL.z },
        pawRWorld: { x: dbgPalmWorldR.x, y: dbgPalmWorldR.y, z: dbgPalmWorldR.z },
        pawToMouseDist: dbgPalmWorldL.distanceTo(dbgMouseTopWorld),
        armLengthL: S.armLengthL,
        restArmLength: CAPY_REST_ARM_LENGTH,
        armRatioL: S.armLengthL / CAPY_REST_ARM_LENGTH,
        pacingTier: S.pacingTier,
        pacingIdleMs: S.pacingIdleMs,
        activeAct: S.pacingActiveAct,
        activeLounge: S.pacingActiveLounge,
        animating: S.animating,
      };
    },
    moodState: () => ({ annoy: 0, grumpy: 0, strike: 0, dir: 1 }),
    setQuality: (q) => {
      curTier = q === "low" ? "low" : "high";
      maxDpr = curTier === "low" ? 1.5 : 2;
      resize();
    },
    setTheme: (raw) => themeCtrl.apply(raw),
    getTheme: () => themeCtrl.get(),
    stats: () => ({
      id: "capybara",
      tier: curTier,
      dpr: renderer.getPixelRatio(),
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      textures: renderer.info.memory.textures,
    }),
  };
  return api;
}
