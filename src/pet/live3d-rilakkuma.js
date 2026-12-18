// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 皮肤「轻松熊」(Rilakkuma)：经典 San-X 手办质感 + 焦糖蜂蜜棕 × 明黄内耳 × 奶油吻部肚皮 × 后背拉链 3D 桌面键盘宠。
 *
 * 精修亮点：
 * - 宽圆焦糖棕熊头（~1.35:1）+ 圆润双耳（正面嵌入明黄内耳与深咖内廓线，背面纯焦糖棕，与头部 stencilRef = 1 无缝融合）；
 * - 经典轻松熊淡定五官：宽间距圆润深咖眼眸 + 紧贴眼下居中的平齐奶油白椭圆吻部（无黑边）+
 *   深咖椭圆小鼻 + 标志性「人」字形弧线熊嘴；
 * - 浑圆焦糖小熊身材：正面平齐奶油白椭圆肚皮（无黑边）+ 背面招牌深咖垂直拉链与圆环拉链头 + 小圆尾巴；
 * - 奶昔蜂蜜机械键盘 + 奶油无线鼠标（带迷你轻松熊头徽章）+ 灵动伸展小熊手敲键。
 */
import * as THREE from "../vendor/three.module.js";
import {
  createDesignerMouse3D,
  createEdgePeekController,
  createIpVfxController,
  createKeyboardReveal,
  createPlushArmOutline,
  createPlushArmPose,
  createThemeController,
  shouldActivateAiThinking,
  smootherstep,
  syncWebGLViewSize,
} from "./theme-kit.js";

/* ==================== 轻松熊经典焦糖 × 蜂蜜明黄 × 奶油白配色 ==================== */
const RILAKKUMA_PAL = {
  FUR: 0xc6831a,
  FUR_SHADE: 0xad6b11,
  FUR_BOUNCE: 0xdf9f35,
  EAR_INNER: 0xffd829,
  EAR_INNER_SHADE: 0xeebc16,
  CREAM: 0xfffdf7,
  CREAM_SHADE: 0xf2e9db,
  INK: 0x56341c,
  FACE_INK: 0x3f2312,
  BLUSH: 0xf4a07e,
  SPARKLE: 0xffd829,
  HEART: 0xf28b66,
};

const KB_PAL = {
  board: "#56341c",
  deck: "#fbe192",
  key: "#fffdf6",
  mod: "#e8b878",
  accent: "#f5a623",
  hit: "#ff9b6a",
};

const MOUSE_RIM = 0x56341c;

const UNIT = 0.188;
const Z0 = 0.28;
const DESK_DX = 0.26;
const KEY_TOP = 0.11;

const PET_SCALE = 0.98;
const PET_Z = -0.22;

const HEAD_RX = 0.88;
const HEAD_RY = 0.65;
const HEAD_RZ = 0.68;

const BASE_HEAD_PITCH = -0.18;
const ARM_LEN = 0.37;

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

const RISE = 32;
const FALL = 46;
const STRIKE = RISE + FALL;

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
function damp(v, vel, target, freq, dt) {
  const f = 1 + 2 * dt * freq;
  const oo = freq * freq;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const inv = 1 / (f + hhoo);
  return [(f * v + dt * vel + hhoo * target) * inv, (vel + hoo * (target - v)) * inv];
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

function buildLegendAtlas(items, size = 1024) {
  const cols = 8;
  const rows = 8;
  const cell = size / cols;
  const scale = cell / 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  g.clearRect(0, 0, size, size);
  g.fillStyle = "#4e2e18";
  g.textAlign = "center";
  g.textBaseline = "middle";
  items.forEach((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = col * cell;
    const oy = row * cell;
    const wide = item.text.length > 1;
    g.font = wide
      ? `700 ${Math.round(36 * scale)}px sans-serif`
      : `800 ${Math.round(64 * scale)}px sans-serif`;
    g.fillText(item.text, ox + cell * 0.5, oy + cell * (72 / 128));
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return { tex, cols, rows, size };
}

/* ==================== 立体手办着色 & 模板无接缝描边 ==================== */

function applyStencilFill(mat, ref = 1) {
  mat.stencilWrite = true;
  mat.stencilRef = ref;
  mat.stencilFunc = THREE.AlwaysStencilFunc;
  mat.stencilZPass = THREE.ReplaceStencilOp;
  return mat;
}

function createStencilOutlineMaterial(thickness = 0.024, colorHex = RILAKKUMA_PAL.INK, ref = 1) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: ref,
    stencilFunc: THREE.NotEqualStencilFunc,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uThickness: { value: thickness },
    },
    vertexShader: `
      uniform float uThickness;
      void main() {
        vec3 p = position + normalize(normal) * uThickness;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      void main() {
        gl_FragColor = vec4(uColor, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createCelMaterial(baseHex, shadeHex, bounceHex, ref = 1) {
  return applyStencilFill(new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: new THREE.Color(baseHex) },
      uShade: { value: new THREE.Color(shadeHex) },
      uBounce: { value: new THREE.Color(bounceHex) },
      uLightDir: { value: new THREE.Vector3(0.24, 0.72, 0.65).normalize() },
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
      uniform vec3 uBase;
      uniform vec3 uShade;
      uniform vec3 uBounce;
      uniform vec3 uLightDir;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float litBand = smoothstep(-0.35, 0.25, ndl);
        float bounceBand = smoothstep(-0.78, -0.32, ndl);
        vec3 col = mix(uShade, uBase, litBand * 0.84 + 0.16);
        col = mix(uBounce, col, smoothstep(-0.92, -0.45, ndl) * 0.30 + 0.70);
        float rim = pow(1.0 - max(dot(n, v), 0.0), 2.8) * smoothstep(-0.1, 0.6, n.y);
        col = mix(col, vec3(1.0, 0.96, 0.88), rim * 0.12 * bounceBand);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }), ref);
}

function createRilakkumaArmMaterial() {
  return applyStencilFill(new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: new THREE.Color(RILAKKUMA_PAL.FUR) },
      uShade: { value: new THREE.Color(RILAKKUMA_PAL.FUR_SHADE) },
      uBounce: { value: new THREE.Color(RILAKKUMA_PAL.FUR_BOUNCE) },
      uInk: { value: new THREE.Color(RILAKKUMA_PAL.INK) },
      uLightDir: { value: new THREE.Vector3(0.24, 0.72, 0.65).normalize() },
      uCover: { value: 0 },
    },
    vertexShader: `
      attribute float armT;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vArmT;
      void main() {
        vArmT = armT;
        vNormalView = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uBase;
      uniform vec3 uShade;
      uniform vec3 uBounce;
      uniform vec3 uInk;
      uniform vec3 uLightDir;
      uniform float uCover;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vArmT;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float litBand = smoothstep(-0.35, 0.25, ndl);
        float bounceBand = smoothstep(-0.78, -0.32, ndl);
        vec3 col = mix(uShade, uBase, litBand * 0.84 + 0.16);
        col = mix(uBounce, col, smoothstep(-0.92, -0.45, ndl) * 0.30 + 0.70);
        float tipShade = smoothstep(0.35, 0.85, vArmT);
        col = mix(col, uShade, tipShade * 0.18 * (1.0 - smoothstep(-0.1, 0.45, n.y)));
        float ndv = max(dot(n, v), 0.0);
        float rim = pow(1.0 - ndv, 2.8) * smoothstep(-0.1, 0.6, n.y);
        col = mix(col, vec3(1.0, 0.96, 0.88), rim * 0.10 * bounceBand);
        // 远端爪尖柔焦轮廓描边，在白色肚皮前与敲键时轮廓清晰
        float pawEdge = smoothstep(0.42, 0.75, vArmT) * smoothstep(0.50, 0.16, ndv) * (1.0 - uCover);
        col = mix(col, uInk, pawEdge * 0.86);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }), 1);
}

function createRilakkumaBodyMaterial() {
  return applyStencilFill(new THREE.ShaderMaterial({
    uniforms: {
      uFur: { value: new THREE.Color(RILAKKUMA_PAL.FUR) },
      uFurShade: { value: new THREE.Color(RILAKKUMA_PAL.FUR_SHADE) },
      uFurBounce: { value: new THREE.Color(RILAKKUMA_PAL.FUR_BOUNCE) },
      uCream: { value: new THREE.Color(RILAKKUMA_PAL.CREAM) },
      uCreamShade: { value: new THREE.Color(RILAKKUMA_PAL.CREAM_SHADE) },
      uInk: { value: new THREE.Color(RILAKKUMA_PAL.INK) },
      uLightDir: { value: new THREE.Vector3(0.24, 0.72, 0.65).normalize() },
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
      uniform vec3 uFur;
      uniform vec3 uFurShade;
      uniform vec3 uFurBounce;
      uniform vec3 uCream;
      uniform vec3 uCreamShade;
      uniform vec3 uInk;
      uniform vec3 uLightDir;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float litBand = smoothstep(-0.35, 0.25, ndl);
        float bounceBand = smoothstep(-0.78, -0.32, ndl);

        vec3 furCol = mix(uFurShade, uFur, litBand * 0.84 + 0.16);
        furCol = mix(uFurBounce, furCol, smoothstep(-0.92, -0.45, ndl) * 0.28 + 0.72);
        float rim = pow(1.0 - max(dot(n, v), 0.0), 2.8) * smoothstep(-0.1, 0.6, n.y);
        furCol = mix(furCol, vec3(1.0, 0.96, 0.88), rim * 0.11 * bounceBand);

        vec3 creamCol = mix(uCreamShade, uCream, litBand * 0.85 + 0.15);

        vec3 col = furCol;

        // 正面平齐奶油白竖椭圆肚皮（无黑边描边）
        if (vLocalPos.z > 0.06) {
          vec2 bp = (vLocalPos.xy - vec2(0.0, -0.02)) / vec2(0.265, 0.285);
          float dBelly = length(bp);
          float w = fwidth(dBelly) + 0.015;
          float bellyMask = (1.0 - smoothstep(1.0 - w, 1.0 + w, dBelly)) * smoothstep(0.06, 0.15, vLocalPos.z);
          col = mix(col, creamCol, bellyMask);
        }

        // 背面标志性深咖垂直拉链线 + 圆形拉链头（清晰可见且不与尾巴遮挡）
        if (vLocalPos.z < -0.08) {
          float backFade = smoothstep(-0.08, -0.18, vLocalPos.z);
          float lw = fwidth(vLocalPos.x) + 0.005;
          float lineMask = (1.0 - smoothstep(0.014 - lw, 0.014 + lw, abs(vLocalPos.x)))
            * smoothstep(0.32, 0.28, vLocalPos.y)
            * smoothstep(-0.085, -0.060, vLocalPos.y);
          float ringDist = length(vLocalPos.xy - vec2(0.0, -0.14));
          float rw = fwidth(ringDist) + 0.005;
          float ringMask = (1.0 - smoothstep(0.068 - rw, 0.068 + rw, ringDist))
            * smoothstep(0.042 - rw, 0.042 + rw, ringDist);
          float zipMask = clamp(max(lineMask, ringMask), 0.0, 1.0) * backFade;
          col = mix(col, uInk, zipMask);
        }

        // 下巴阴影过渡，增强头身一体立体感
        float chinAO = smoothstep(0.16, 0.40, vLocalPos.y);
        col *= 1.0 - chinAO * 0.11;

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }), 1);
}

function createRilakkumaHeadMaterial() {
  return applyStencilFill(new THREE.ShaderMaterial({
    uniforms: {
      uFur: { value: new THREE.Color(RILAKKUMA_PAL.FUR) },
      uFurShade: { value: new THREE.Color(RILAKKUMA_PAL.FUR_SHADE) },
      uFurBounce: { value: new THREE.Color(RILAKKUMA_PAL.FUR_BOUNCE) },
      uCream: { value: new THREE.Color(RILAKKUMA_PAL.CREAM) },
      uCreamShade: { value: new THREE.Color(RILAKKUMA_PAL.CREAM_SHADE) },
      uBlush: { value: new THREE.Color(RILAKKUMA_PAL.BLUSH) },
      uLightDir: { value: new THREE.Vector3(0.24, 0.72, 0.65).normalize() },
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
      uniform vec3 uFur;
      uniform vec3 uFurShade;
      uniform vec3 uFurBounce;
      uniform vec3 uCream;
      uniform vec3 uCreamShade;
      uniform vec3 uBlush;
      uniform vec3 uLightDir;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float litBand = smoothstep(-0.35, 0.25, ndl);
        vec3 furCol = mix(uFurShade, uFur, litBand * 0.86 + 0.14);
        furCol = mix(uFurBounce, furCol, smoothstep(-0.92, -0.45, ndl) * 0.28 + 0.72);
        float rim = pow(1.0 - max(dot(n, v), 0.0), 2.8) * smoothstep(-0.1, 0.6, n.y);
        furCol = mix(furCol, vec3(1.0, 0.96, 0.88), rim * 0.11);

        vec3 creamCol = mix(uCreamShade, uCream, litBand * 0.86 + 0.14);
        vec3 col = furCol;

        if (vLocalPos.z > 0.22) {
          // 轻柔暖蜜桃腮红微晕（克制通透，保持轻松熊经典淡定感）
          vec2 bpL = (vLocalPos.xy - vec2(-0.52, -0.15)) / vec2(0.16, 0.095);
          vec2 bpR = (vLocalPos.xy - vec2(0.52, -0.15)) / vec2(0.16, 0.095);
          float bd2 = min(dot(bpL, bpL), dot(bpR, bpR));
          float blush = exp(-bd2 * 2.2) * smoothstep(0.24, 0.44, vLocalPos.z);
          col = mix(col, uBlush, blush * 0.20);

          // 标志性平齐奶油白横椭圆吻部（严格无黑边）
          vec2 mp = (vLocalPos.xy - vec2(0.0, -0.195)) / vec2(0.245, 0.155);
          float dMuzzle = length(mp);
          float mw = fwidth(dMuzzle) + 0.015;
          float muzzleMask = (1.0 - smoothstep(1.0 - mw, 1.0 + mw, dMuzzle)) * smoothstep(0.22, 0.36, vLocalPos.z);
          col = mix(col, creamCol, muzzleMask);
        }

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }), 1);
}

function createRilakkumaEarMaterial(side) {
  return applyStencilFill(new THREE.ShaderMaterial({
    uniforms: {
      uFur: { value: new THREE.Color(RILAKKUMA_PAL.FUR) },
      uFurShade: { value: new THREE.Color(RILAKKUMA_PAL.FUR_SHADE) },
      uFurBounce: { value: new THREE.Color(RILAKKUMA_PAL.FUR_BOUNCE) },
      uInner: { value: new THREE.Color(RILAKKUMA_PAL.EAR_INNER) },
      uInnerShade: { value: new THREE.Color(RILAKKUMA_PAL.EAR_INNER_SHADE) },
      uInk: { value: new THREE.Color(RILAKKUMA_PAL.INK) },
      uSide: { value: side },
      uLightDir: { value: new THREE.Vector3(0.24, 0.72, 0.65).normalize() },
    },
    vertexShader: `
      varying vec3 vLocal;
      varying vec3 vNormalView;
      void main() {
        vLocal = position;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uFur;
      uniform vec3 uFurShade;
      uniform vec3 uFurBounce;
      uniform vec3 uInner;
      uniform vec3 uInnerShade;
      uniform vec3 uInk;
      uniform float uSide;
      uniform vec3 uLightDir;
      varying vec3 vLocal;
      varying vec3 vNormalView;
      void main() {
        float ndl = dot(normalize(vNormalView), normalize(uLightDir));
        float litBand = smoothstep(-0.35, 0.25, ndl);
        vec3 furCol = mix(uFurShade, uFur, litBand * 0.84 + 0.16);
        furCol = mix(uFurBounce, furCol, smoothstep(-0.92, -0.45, ndl) * 0.28 + 0.72);
        vec3 innerCol = mix(uInnerShade, uInner, litBand * 0.85 + 0.15);

        vec3 col = furCol;
        // 仅在正面呈现明亮明黄内耳及清晰深咖内廓线，背面纯焦糖棕（100% 还原三视图）
        if (vLocal.z > 0.01) {
          vec2 p = (vLocal.xy - vec2(-uSide * 0.020, -0.025)) / vec2(0.155, 0.148);
          float d = length(p);
          float w = fwidth(d) + 0.02;
          float frontFade = smoothstep(0.01, 0.04, vLocal.z);
          float fillMask = (1.0 - smoothstep(0.84 - w, 0.84 + w, d)) * frontFade;
          float rimMask = (1.0 - smoothstep(0.98 - w, 0.98 + w, d))
            * smoothstep(0.80 - w, 0.80 + w, d)
            * frontFade;
          col = mix(col, innerCol, fillMask);
          col = mix(col, uInk, rimMask);
        }

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }), 1);
}

/* ==================== 轻松熊宽圆头、圆耳、身体与小熊臂建模 ==================== */

function evalRilakkumaHeadPoint(ux, uy, uz) {
  const p = 2.08;
  const q = mix(2.04, 2.24, smooth(0.10, -0.48, uy));
  const hz = (Math.abs(ux) ** p + Math.abs(uz) ** p) ** (1 / p);
  const s = (hz ** q + Math.abs(uy) ** q) ** (-1 / q);
  let x = ux * s * HEAD_RX;
  let y = uy * s * HEAD_RY;
  let z = uz * s * HEAD_RZ;

  // 下半双颊自然鼓润，贴合 San-X 轻松熊圆润脸颊轮廓
  const cheek = Math.exp(-(((Math.abs(ux) - 0.62) / 0.35) ** 2 + ((uy + 0.22) / 0.38) ** 2)) * smooth(-0.18, 0.36, uz);
  x += Math.sign(ux) * 0.032 * cheek;
  z += 0.018 * cheek;

  if (uy < -0.62) {
    y += 0.018 * smooth(-0.62, -1.0, uy);
  }
  return [x, y, z];
}

function createRilakkumaHeadGeometry(wSeg = 64, hSeg = 46) {
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    const len = Math.hypot(ux, uy, uz) || 1;
    const [x, y, z] = evalRilakkumaHeadPoint(ux / len, uy / len, uz / len);
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function headSurfaceInfo(yaw, pitch, lift = 0.012) {
  const cp = Math.cos(pitch);
  const ux = Math.sin(yaw) * cp;
  const uy = Math.sin(pitch);
  const uz = Math.cos(yaw) * cp;
  const [hx, hy, hz] = evalRilakkumaHeadPoint(ux, uy, uz);
  return {
    pos: V(hx + ux * lift, hy + uy * lift, hz + uz * lift),
    normal: V(ux, uy, uz).normalize(),
  };
}

function makeHeadSurfaceTube(coords, radius = 0.013, mat, tubularSegments = 14, radialSegments = 8, withCaps = true, renderOrder = 3) {
  const pts = coords.map(([yaw, pitch, lift = 0.014]) => headSurfaceInfo(yaw, pitch, lift).pos);
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false);
  const grp = new THREE.Group();
  const body = new THREE.Mesh(geo, mat);
  body.renderOrder = renderOrder;
  grp.add(body);
  if (withCaps) {
    const capGeo = new THREE.SphereGeometry(radius, radialSegments, radialSegments);
    const c0 = new THREE.Mesh(capGeo, mat);
    c0.position.copy(pts[0]);
    c0.renderOrder = renderOrder;
    const c1 = new THREE.Mesh(capGeo, mat);
    c1.position.copy(pts[pts.length - 1]);
    c1.renderOrder = renderOrder;
    grp.add(c0, c1);
  }
  return grp;
}

function createRilakkumaEarGeometry(wSeg = 26, hSeg = 20) {
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  geo.scale(0.255, 0.245, 0.145);
  return geo;
}

function createRilakkumaTorsoGeometry(wSeg = 36, hSeg = 26) {
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  const pos = geo.attributes.position;
  const p = 2.2;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    const len = Math.hypot(ux, uy, uz) || 1;
    const nx = ux / len;
    const ny = uy / len;
    const nz = uz / len;
    const q = ny < 0 ? 2.35 : 2.1;
    const hz = (Math.abs(nx) ** p + Math.abs(nz) ** p) ** (1 / p);
    const s = (hz ** q + Math.abs(ny) ** q) ** (-1 / q);
    const widthT = mix(0.49, 0.43, smooth(-0.55, 0.82, ny));
    const depthT = mix(0.40, 0.35, smooth(-0.55, 0.82, ny));
    pos.setXYZ(i, nx * s * widthT, ny * s * 0.40, nz * s * depthT);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function createRilakkumaArmGeometry(nu = 16, nv = 18) {
  const pos = new Float32Array((nu + 1) * (nv + 1) * 3);
  const armT = new Float32Array((nu + 1) * (nv + 1));
  const index = [];
  let ptr = 0;

  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    armT.fill(v, j * (nu + 1), (j + 1) * (nu + 1));
    let y;
    let r;
    if (v < 0.14) {
      const a = (v / 0.14) * (Math.PI / 2);
      y = 0.045 * (1 - Math.cos(a));
      r = 0.132 * Math.max(0.01, Math.sin(a));
    } else if (v <= 0.68) {
      const s = (v - 0.14) / 0.54;
      y = 0.045 + s * 0.205;
      r = mix(0.132, 0.122, s);
    } else {
      const alpha = ((v - 0.68) / 0.32) * (Math.PI / 2);
      y = 0.25 + 0.120 * Math.sin(alpha);
      r = 0.122 * Math.max(0.001, Math.cos(alpha));
    }
    for (let i = 0; i <= nu; i++) {
      const a = (i / nu) * Math.PI * 2;
      pos[ptr++] = Math.cos(a) * r;
      pos[ptr++] = y;
      pos[ptr++] = -Math.sin(a) * r * 0.92;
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
  geo.setAttribute("armT", new THREE.BufferAttribute(armT, 1));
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
    nor.setXYZ(nv * (nu + 1) + i, 0, 1, 0);
    nor.setXYZ(i, 0, -1, 0);
  }
  nor.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

function createHeartMesh(size = 0.10, colorHex = RILAKKUMA_PAL.HEART) {
  const shape = new THREE.Shape();
  const s = size / 5.2;
  shape.moveTo(0, -4.4 * s);
  shape.bezierCurveTo(-7.2 * s, -0.5 * s, -7.2 * s, 5.0 * s, -2.9 * s, 5.4 * s);
  shape.bezierCurveTo(-0.9 * s, 5.6 * s, 0, 3.4 * s, 0, 2.4 * s);
  shape.bezierCurveTo(0, 3.4 * s, 0.9 * s, 5.6 * s, 2.9 * s, 5.4 * s);
  shape.bezierCurveTo(7.2 * s, 5.0 * s, 7.2 * s, -0.5 * s, 0, -4.4 * s);
  const geo = new THREE.ShapeGeometry(shape, 8);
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

function createSparkleDiamondMesh(size = 0.095) {
  const shape = new THREE.Shape();
  const r = size;
  shape.moveTo(0, r * 1.55);
  shape.quadraticCurveTo(r * 0.15, r * 0.15, r, 0);
  shape.quadraticCurveTo(r * 0.15, -r * 0.15, 0, -r * 1.55);
  shape.quadraticCurveTo(-r * 0.15, -r * 0.15, -r, 0);
  shape.quadraticCurveTo(-r * 0.15, r * 0.15, 0, r * 1.55);
  const geo = new THREE.ShapeGeometry(shape, 6);
  const mat = new THREE.MeshBasicMaterial({
    color: RILAKKUMA_PAL.SPARKLE,
    transparent: true,
    opacity: 0.90,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 4;
  return mesh;
}

/* ==================== 3D 轻松熊键盘宠主入口 ==================== */

export function createRilakkumaLive(canvas) {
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
    console.warn("live3d-rilakkuma unavailable", err);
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
  const isLow = curTier === "low";
  const curveSegs = isLow ? 3 : 5;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(31, 1, 0.1, 60);
  camera.position.set(0, 3.85, 7.80);
  camera.lookAt(0, 1.15, 0.08);

  /* ---------- 轻松熊蜂蜜咖啡馆键鼠桌搭 ---------- */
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

  const capMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const capMesh = new THREE.InstancedMesh(unitGeo, capMat, keySpecs.length);
  capMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const keyDummy = new THREE.Object3D();
  const atlas = buildLegendAtlas(keySpecs, 1024);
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
  const boardDeck = new THREE.Mesh(roundedSlab(boardW + 0.08, boardD + 0.08, 0.15, 0.05, curveSegs), flat(KB_PAL.board));
  boardDeck.position.set(DESK_DX, -0.022, Z0 + 2.5 * UNIT);
  const boardBase = new THREE.Mesh(roundedSlab(boardW, boardD, 0.13, 0.072, curveSegs), flat(KB_PAL.deck));
  boardBase.position.set(DESK_DX, 0, Z0 + 2.5 * UNIT);
  board.add(boardDeck, boardBase);

  const MOUSE_AT = V(DESK_DX - boardW / 2 - 0.36, 0, Z0 + 1.45 * UNIT);
  const mouseRig = createDesignerMouse3D({
    at: MOUSE_AT,
    isLow,
    rim: MOUSE_RIM,
    skirt: "#f5c768",
    palm: "#f7d8a8",
    button: "#fffdf6",
    seam: "#784926",
    ao: "#c98b44",
    bezel: "#56341c",
    channel: "#3b2210",
    wheel: KB_PAL.accent,
    wheelRing: "#bf760d",
    hit: KB_PAL.hit,
    emblem: "bear",
  });
  const mouse = mouseRig.group;
  const wheel = mouseRig.wheel;
  scene.add(mouse);

  /* ==================== 轻松熊 3D 一体式骨架 ==================== */
  const pet = new THREE.Group();
  pet.position.set(0, 0, PET_Z);
  pet.scale.setScalar(PET_SCALE);
  scene.add(pet);

  const upper = new THREE.Group();
  pet.add(upper);

  const furMat = createCelMaterial(RILAKKUMA_PAL.FUR, RILAKKUMA_PAL.FUR_SHADE, RILAKKUMA_PAL.FUR_BOUNCE, 1);
  const armFurMat = createRilakkumaArmMaterial();
  const headFurMat = createRilakkumaHeadMaterial();
  const bodyMat = createRilakkumaBodyMaterial();

  const outMat = createStencilOutlineMaterial(0.024, RILAKKUMA_PAL.INK, 1);
  const outLimbMat = createStencilOutlineMaterial(0.021, RILAKKUMA_PAL.INK, 1);
  const armOutline = createPlushArmOutline(outLimbMat, armFurMat, addStencilPart);

  const hitHeadMeshes = [];
  const hitBodyMeshes = [];

  function addStencilPart(parent, geo, mat, outlineMat, targetList = null, fillOrder = 1, outOrder = 2) {
    const grp = new THREE.Group();
    const fill = new THREE.Mesh(geo, mat);
    fill.renderOrder = fillOrder;
    const out = new THREE.Mesh(geo, outlineMat);
    out.renderOrder = outOrder;
    grp.add(fill, out);
    parent.add(grp);
    if (targetList) targetList.push(fill);
    return grp;
  }

  // 1. 浑圆焦糖小熊躯干（全员统一 stencilRef = 1，手脚头部无缝融合）
  const torso = new THREE.Group();
  torso.position.set(0, 0.62, 0.02);
  upper.add(torso);

  const torsoGeo = createRilakkumaTorsoGeometry(isLow ? 26 : 36, isLow ? 20 : 26);
  addStencilPart(torso, torsoGeo, bodyMat, outMat, hitBodyMeshes, 1, 2);

  // 清晰分立的圆润站立小熊双腿（底缘落地，裆部留出可爱拱形缝隙）
  const footGeo = new THREE.CapsuleGeometry(0.145, 0.18, isLow ? 8 : 12, isLow ? 14 : 20);
  footGeo.scale(1.02, 1.0, 1.08);
  const footNodes = [];
  for (const s of [-1, 1]) {
    const foot = addStencilPart(torso, footGeo, furMat, outLimbMat, hitBodyMeshes, 1, 2);
    foot.position.set(s * 0.235, -0.38, 0.04);
    foot.rotation.set(0.04, s * 0.10, 0);
    footNodes.push({ side: s, grp: foot, baseY: -0.38 });
  }

  // 小巧圆熊尾（位于拉链圆环下方，后视图与侧视图皆清晰可见）
  const tailGroup = new THREE.Group();
  tailGroup.position.set(0, -0.23, -0.39);
  torso.add(tailGroup);
  const tailGeo = new THREE.SphereGeometry(0.105, isLow ? 12 : 18, isLow ? 10 : 14);
  addStencilPart(tailGroup, tailGeo, furMat, outLimbMat, hitBodyMeshes, 1, 2);

  // 2. 轻松熊宽圆头 + 圆润明黄内耳 + 标志性五官
  const head = new THREE.Group();
  head.position.set(0, 1.28, 0.03);
  head.rotation.set(BASE_HEAD_PITCH, 0, 0);
  upper.add(head);

  const headGeo = createRilakkumaHeadGeometry(isLow ? 44 : 64, isLow ? 32 : 46);
  addStencilPart(head, headGeo, headFurMat, outMat, hitHeadMeshes, 1, 2);

  // 2.1 左右圆熊耳（共享 stencilRef = 1 无接缝嵌入头顶两侧，正面带明黄内耳与深咖内廓线）
  const earGeo = createRilakkumaEarGeometry(isLow ? 18 : 26, isLow ? 14 : 20);
  const earNodes = [];
  for (const side of [-1, 1]) {
    const earPivot = new THREE.Group();
    earPivot.position.set(side * 0.62, 0.50, -0.02);
    earPivot.rotation.set(0.05, -side * 0.12, -side * 0.22);
    const eMat = createRilakkumaEarMaterial(side);
    addStencilPart(earPivot, earGeo, eMat, outMat, hitHeadMeshes, 1, 2);
    head.add(earPivot);
    earNodes.push({
      side,
      pivot: earPivot,
      baseRz: -side * 0.22,
      rz: -side * 0.22,
      rzVel: 0,
    });
  }

  const faceInkMat = new THREE.MeshBasicMaterial({ color: RILAKKUMA_PAL.FACE_INK });
  const whiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  // 2.2 宽间距淡定圆润深咖眼眸（紧贴奶油白吻部上缘）
  const eyeRig = [];
  const lookVec = V(0, 0, 0);
  for (const side of [-1, 1]) {
    const fs = side;
    const anchor = headSurfaceInfo(fs * 0.40, -0.075, 0.005);
    const socket = new THREE.Group();
    socket.position.copy(anchor.pos);
    lookVec.copy(anchor.pos).add(anchor.normal);
    socket.lookAt(lookVec);
    head.add(socket);

    const openGrp = new THREE.Group();
    const eyeDome = new THREE.Mesh(new THREE.SphereGeometry(1, isLow ? 14 : 20, isLow ? 12 : 16), faceInkMat);
    eyeDome.scale.set(0.064, 0.068, 0.032);
    eyeDome.renderOrder = 3;
    const hi1 = new THREE.Mesh(new THREE.SphereGeometry(0.013, 10, 8), whiteMat);
    hi1.position.set(0.012, 0.020, 0.030);
    hi1.renderOrder = 3;
    openGrp.add(eyeDome, hi1);
    socket.add(openGrp);

    // 开心 '^' 弯弯笑眼
    const happyGrp = makeHeadSurfaceTube(
      [[fs * 0.40 - 0.074, -0.100, 0.014], [fs * 0.40, -0.035, 0.016], [fs * 0.40 + 0.074, -0.100, 0.014]],
      0.0135,
      faceInkMat,
      10,
      6,
      true,
      3,
    );
    happyGrp.visible = false;
    head.add(happyGrp);

    // 睡眠 / 眨眼 'u' 弧线
    const shutGrp = makeHeadSurfaceTube(
      [[fs * 0.40 - 0.070, -0.060, 0.014], [fs * 0.40, -0.100, 0.016], [fs * 0.40 + 0.070, -0.060, 0.014]],
      0.0125,
      faceInkMat,
      10,
      6,
      true,
      3,
    );
    shutGrp.visible = false;
    head.add(shutGrp);

    // 右眼俏皮 '<' wink
    let winkGrp = null;
    if (side > 0) {
      winkGrp = new THREE.Group();
      const topStroke = makeHeadSurfaceTube(
        [[fs * 0.40 + 0.072, -0.032, 0.015], [fs * 0.40 - 0.054, -0.076, 0.016]],
        0.013,
        faceInkMat,
        6,
        6,
        true,
        3,
      );
      const botStroke = makeHeadSurfaceTube(
        [[fs * 0.40 - 0.054, -0.076, 0.016], [fs * 0.40 + 0.072, -0.120, 0.015]],
        0.013,
        faceInkMat,
        6,
        6,
        true,
        3,
      );
      winkGrp.add(topStroke, botStroke);
      winkGrp.visible = false;
      head.add(winkGrp);
    }

    eyeRig.push({ side, socket, openGrp, hi1, happyGrp, shutGrp, winkGrp });
  }

  // 2.3 深咖圆润倒三角小鼻 + 标志性「人」字形弯弯熊嘴（稳居奶油白吻部中心）
  {
    const noseAnchor = headSurfaceInfo(0, -0.210, 0.007);
    const noseSocket = new THREE.Group();
    noseSocket.position.copy(noseAnchor.pos);
    noseSocket.lookAt(lookVec.copy(noseAnchor.pos).add(noseAnchor.normal));
    head.add(noseSocket);

    const noseGeo = new THREE.SphereGeometry(1, 16, 12);
    const noseMesh = new THREE.Mesh(noseGeo, faceInkMat);
    noseMesh.scale.set(0.068, 0.048, 0.028);
    noseMesh.renderOrder = 3;
    noseSocket.add(noseMesh);

    const mouthStem = makeHeadSurfaceTube(
      [[0, -0.228, 0.013], [0, -0.292, 0.014]],
      0.0135,
      faceInkMat,
      6,
      6,
      true,
      3,
    );
    const mouthLeft = makeHeadSurfaceTube(
      [[0, -0.292, 0.014], [-0.052, -0.324, 0.014], [-0.112, -0.358, 0.013]],
      0.0135,
      faceInkMat,
      8,
      6,
      true,
      3,
    );
    const mouthRight = makeHeadSurfaceTube(
      [[0, -0.292, 0.014], [0.052, -0.324, 0.014], [0.112, -0.358, 0.013]],
      0.0135,
      faceInkMat,
      8,
      6,
      true,
      3,
    );
    head.add(mouthStem, mouthLeft, mouthRight);
  }

  // 3. 头侧悬浮暖心与蜂蜜星光
  const sparklesGroup = new THREE.Group();
  head.add(sparklesGroup);
  const sp1 = createHeartMesh(0.105, RILAKKUMA_PAL.HEART);
  sp1.position.set(1.08, 0.42, 0.16);
  const sp2 = createSparkleDiamondMesh(0.088);
  sp2.position.set(-1.04, -0.20, 0.20);
  sparklesGroup.add(sp1, sp2);

  // 4. 一体式圆润小熊短臂（同 stencilRef = 1 无接缝融合躯干）
  const SHOULDER = { L: V(-0.44, 0.72, 0.14), R: V(0.44, 0.72, 0.14) };
  const REST = { L: V(-0.66, 0.48, 0.22), R: V(0.66, 0.48, 0.22) };
  const HOVER = { L: V(-0.66, 0.58, 0.44), R: V(0.66, 0.58, 0.44) };

  const armGeo = createRilakkumaArmGeometry(isLow ? 12 : 16, isLow ? 14 : 18);
  const upperArmGeo = new THREE.SphereGeometry(1, isLow ? 14 : 20, isLow ? 12 : 16);
  upperArmGeo.setAttribute("armT", new THREE.BufferAttribute(new Float32Array(upperArmGeo.attributes.position.count), 1));
  const pawRig = {};
  for (const side of ["L", "R"]) {
    const pivot = new THREE.Group();
    pivot.position.copy(SHOULDER[side]);
    armOutline.addPart(pivot, armGeo, hitBodyMeshes);
    upper.add(pivot);
    const upperArm = armOutline.addPart(upper, upperArmGeo);
    const left = side === "L";
    const pose = createPlushArmPose({
      camera, upper, eye: eyeRig[left ? 0 : 1].socket, shoulder: SHOULDER[side],
      elbow: V(left ? -0.51 : 0.51, 0.7, 0.76), upperArm, forearm: pivot, armLength: ARM_LEN,
    });
    pawRig[side] = {
      pose,
      side,
      pivot,
      pos: REST[side].clone(),
      from: REST[side].clone(),
      to: REST[side].clone(),
      tapAt: -1e9,
      keys: new Set(),
      landed: true,
      worldX: 0,
      worldZ: 0,
    };
  }

  for (const side of ["L", "R"]) {
    pawRig[side].pose(REST[side], 1.16);
  }

  const hit = new THREE.Color(KB_PAL.hit);
  const kbReveal = createKeyboardReveal(board, mouse);
  const edgePeek = createEdgePeekController({
    camera, modelRoot: pet, faceRoot: head, canvas,
    petZ: PET_Z,
    petScale: PET_SCALE,
    basePoke: 0.22,
    liftY: 0.16,
    leanZ: 0.28,
    turnY: 0.26,
    headTurn: 0.30,
    upperGripY: 0.76,
    lowerGripY: 0.50,
    shortArmGrip: true,
    gripInsetUpper: 0.14,
    gripInsetLower: 0.74,
    gripFwdZ: 0.70,
    lowerFwdZ: 0.76,
    waveOutX: 1.46,
    waveY: 1.16,
    waveZ: 0.72,
    maxReach: 0.64,
  });
  const restGoal = V(0, 0, 0);
  const themeCtrl = createThemeController({
    skinId: "rilakkuma",
    head,
    boardBase,
    boardDeck,
    wheel,
    keyList,
    capMesh,
    hitColor: hit,
    modLabels,
    accentLabels,
    anchor: { rx: HEAD_RX, topY: HEAD_RY + 0.04, eyeY: -0.02, frontZ: HEAD_RZ, scale: 1.0 },
  });

  // 轻松熊专属暖蜂蜜星光 / 焦糖金 Zzz / 慵懒呼噜鼻泡
  const ipVfx = createIpVfxController(scene, {
    motif: "honey",
    scale: 1.0,
    snoreEnabled: true,
    snoreParent: head,
    snoreOffset: [0.12, -0.18, HEAD_RZ + 0.14],
    snoreScale: 0.15,
    palette: {
      zzzStroke: "#7a4212",
      zzzTop: "#fffef4",
      zzzMid: "#ffe694",
      zzzBot: "#f4b63d",
      bubbleTint: "#ffdf99",
      motifStroke: "#7a4212",
      motifFillA: "#fff8cc",
      motifFillB: "#f5aa28",
      snoreTint: [0.84, 0.94, 1.0],
    },
  });
  const vfxAnchor = V(0, 0, 0);
  const actGoal = V(0, 0, 0);

  /* ==================== 情绪与动作状态机 ==================== */
  const held = new Set();
  const heldAt = new Map();
  let lastSpace = "L";
  let mouseNow = false;
  let lastKeyAt = -1e9;
  let lastSide = "L";
  let lastTick = performance.now();
  let jolt = -1e9;

  const RILA_ACTS = ["belly_pat", "keyboard_nap", "side_lounge"];
  const S = {
    shiftX: 0,
    shiftZ: 0,
    turn: 0,
    nod: BASE_HEAD_PITCH,
    tilt: 0,
    lid: 0,
    gazeX: 0,
    gazeY: 0,
    phase: 0,
    blinkAt: performance.now() + 3400,
    blinkUntil: 0,
    winkAt: performance.now() + 2600,
    winkUntil: 0,
    pet: 0,
    grab: 0,
    shield: 0,
    jumpAt: -1e9,
    aiSecondHopAt: 0,
    waveAt: -1e9,
    waveAmt: 0,
    aiThinkAmt: 0,
    lastAiCelebrateAt: 0,
    aiCelebrateUntil: -1e9,
    aiNextWaveAt: 0,
    idleActKind: null,
    idleActStart: -1e9,
    idleActDur: 9000,
    idleActNextAt: performance.now() + 5200,
    lastIdleIdx: -1,
    bellyAmt: 0,
    napAmt: 0,
    loungeAmt: 0,
    actAnimating: false,
  };

  function triggerWink(now, dur = 1150) {
    S.winkAt = now + 5600 + Math.random() * 4800;
    S.winkUntil = Math.max(S.winkUntil, now + dur);
  }

  const goal = V(0, 0, 0);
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
    const sx = SHOULDER[side].x;
    const sy = SHOULDER[side].y;
    const clampedX = sSign < 0
      ? clamp(localTarget.x, sx - 0.30, -0.28)
      : clamp(localTarget.x, 0.28, sx + 0.30);
    out.set(
      clampedX,
      clamp(localTarget.y, 0.22, sy + 0.20),
      clamp(localTarget.z, 0.44, 0.64),
    );
  }

  function strike(paw, x, z) {
    const now = performance.now();
    paw.from.copy(paw.pos);
    paw.worldX = x;
    paw.worldZ = z;
    worldToUpperClamped(paw.side, x, KEY_TOP + 0.05, z, paw.to);
    paw.tapAt = now;
    paw.landed = false;
    lastKeyAt = now;
    lastSide = paw.side;
  }

  function isMousing(state) {
    if (state.grabbed || state.petting) return false;
    return state.showKeyboard !== false && (state.mouseDown || (state.now ?? 0) - (state.lastMouse ?? -1e9) < 1600) && (state.sleep || 0) < 0.35;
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
    if (ray.intersectObjects(hitHeadMeshes, true).length) {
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
    head.localToWorld(headWorld.set(0, HEAD_RY + 0.16, 0)).project(camera);
    return { x: (headWorld.x + 1) * 0.5 * w, y: (1 - headWorld.y) * 0.5 * h };
  }

  function pawPoint(side) {
    const p = pawRig[side];
    if (!p) return null;
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    p.pivot.localToWorld(pawWorld.set(0, ARM_LEN, 0)).project(camera);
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
    S.idleActKind = null;
    S.idleActNextAt = Math.max(S.idleActNextAt, now + 6200);
    held.add(label);
    heldAt.set(label, now);
    const pick = choose(label, mouseNow);
    if (!pick) return null;
    const paw = pawRig[pick.side];
    pick.key.lit = true;
    paw.keys.add(label);
    strike(paw, pick.x, pick.key.z);
    if (label === "ret") {
      triggerWink(now, 1050);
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
      S.idleActKind = null;
      S.idleActNextAt = Math.max(S.idleActNextAt, now + 6200);
      S.jumpAt = now;
      for (const e of earNodes) e.rzVel += e.side * 1.4;
      triggerWink(now, 1250);
    }
  }

  let disposed = false;
  function frame(state = {}) {
    if (disposed) return;
    let drewKeyTap = false;
    const t = state.now ?? performance.now();
    for (const [label, at] of heldAt) {
      if (t - at > 3500) release(label);
    }
    const dt = Math.min(0.05, Math.max(0.001, (t - lastTick) / 1000));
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
    const asleep = sleep > 0.5;
    const petting = !!state.petting && !asleep;
    const grabbed = !!state.grabbed;
    const shielding = !!state.shield && !asleep && !grabbed;
    const ai = state.ai || null;
    const aiWaiting = !!ai?.waiting && !asleep && !grabbed && !petting;
    const aiCelebrateAt = ai?.celebrateAt || 0;

    if (aiCelebrateAt > 0 && aiCelebrateAt !== S.lastAiCelebrateAt && !grabbed) {
      S.lastAiCelebrateAt = aiCelebrateAt;
      S.aiCelebrateUntil = t + 1600;
      S.jumpAt = t;
      S.aiSecondHopAt = t + 620;
      triggerWink(t, 1450);
    }
    if (S.aiSecondHopAt > 0 && t >= S.aiSecondHopAt) {
      S.aiSecondHopAt = 0;
      if (!grabbed && !asleep) S.jumpAt = t;
    }
    const aiCelebrating = t < S.aiCelebrateUntil && !grabbed && !asleep;

    if (aiWaiting) {
      if (t >= S.aiNextWaveAt) {
        S.waveAt = t;
        S.aiNextWaveAt = t + 1320;
      }
    } else {
      S.aiNextWaveAt = 0;
    }
    const wu = (t - S.waveAt) / 940;
    const waveGoal = aiWaiting && wu >= 0 && wu < 1 ? 1 : 0;
    S.waveAmt += (waveGoal - S.waveAmt) * ease(waveGoal ? 16 : 9);

    const typing = show && t - lastKeyAt < 3000;
    const hover = show && t - lastKeyAt < 900 && !asleep && !aiWaiting && !aiCelebrating && !shielding;
    const looking = show && t - lastKeyAt < 1000 && !asleep && !aiWaiting && !aiCelebrating && !shielding;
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
      extraBlock: rhythmActive,
    });
    S.aiThinkAmt += ((aiThinking ? 1 : 0) - S.aiThinkAmt) * ease(aiThinking ? 6.5 : 14);
    if (S.aiThinkAmt < 0.002 && !aiThinking) S.aiThinkAmt = 0;
    const ep = edgePeek.update(state, dt, t, { asleep });
    S.pet += ((petting ? 1 : 0) - S.pet) * ease(petting ? 10 : 6);
    S.grab += ((grabbed ? 1 : 0) - S.grab) * ease(grabbed ? 14 : 5);
    S.shield += ((shielding ? 1 : 0) - S.shield) * ease(shielding ? 14 : 9);
    armOutline.update(S.shield);

    // 轻松熊专属慵懒待机剧场：惬意拍圆肚皮 / 趴键盘枕手打盹 / 招牌歪头侧躺摸鱼
    const actDbg = state.actDebug && typeof state.actDebug.kind === "string" ? state.actDebug : null;
    const canIdleAct = !actDbg && show && !asleep && !typing && !mousing && !grabbed && !shielding && !petting && !aiWaiting && !aiCelebrating && !aiThinking && ep.amt < 0.05;
    if (actDbg) {
      S.idleActKind = actDbg.kind;
    } else if (!canIdleAct) {
      if (S.idleActKind) {
        S.idleActKind = null;
        S.idleActNextAt = t + 5600 + Math.random() * 4200;
      }
    } else {
      if (!S.idleActKind && t >= S.idleActNextAt) {
        let idx = Math.floor(Math.random() * RILA_ACTS.length);
        if (idx === S.lastIdleIdx) idx = (idx + 1) % RILA_ACTS.length;
        S.lastIdleIdx = idx;
        S.idleActKind = RILA_ACTS[idx];
        S.idleActStart = t;
        S.idleActDur = S.idleActKind === "belly_pat" ? 6800 : S.idleActKind === "keyboard_nap" ? 10200 : 11200;
      }
      if (S.idleActKind && t - S.idleActStart >= S.idleActDur) {
        S.idleActKind = null;
        S.idleActNextAt = t + 6000 + Math.random() * 4500;
      }
    }
    const actU = actDbg ? clamp(actDbg.u ?? 0.5, 0, 1) : (S.idleActKind ? clamp((t - S.idleActStart) / S.idleActDur, 0, 1) : 0);
    const actEnv = S.idleActKind ? smootherstep(0.0, 0.16, actU) * (1 - smootherstep(0.84, 1.0, actU)) : 0;

    const bellyGoal = S.idleActKind === "belly_pat" ? actEnv : 0;
    const napGoal = asleep ? (show && !grabbed && !shielding && ep.amt < 0.05 ? 1 : 0) : (S.idleActKind === "keyboard_nap" ? actEnv : 0);
    const loungeGoal = S.idleActKind === "side_lounge" ? actEnv : 0;
    S.bellyAmt += (bellyGoal - S.bellyAmt) * ease(bellyGoal ? 5.2 : 12);
    S.napAmt += (napGoal - S.napAmt) * ease(napGoal ? 4.0 : 13);
    S.loungeAmt += (loungeGoal - S.loungeAmt) * ease(loungeGoal ? 3.8 : 13);
    const bellyW = smootherstep(0, 1, S.bellyAmt);
    const napW = smootherstep(0, 1, S.napAmt);
    const napRestW = smootherstep(0.28, 0.85, napW);
    const loungeW = smootherstep(0, 1, S.loungeAmt);
    const loungeRestW = smootherstep(0.32, 0.88, loungeW);
    const rilaActSum = clamp(bellyW + napW + loungeW, 0, 1);

    if (!asleep && !shielding && !grabbed && t >= S.winkAt) {
      triggerWink(t, 1150);
    }
    const winkActive = t < S.winkUntil && !asleep && !shielding && !grabbed && napRestW < 0.35 && loungeRestW < 0.35;

    let follow = false;
    let pdx = 0;
    let pdy = 0;
    if (state.pointer && !asleep && !looking && viewW > 2 && viewH > 2) {
      head.getWorldPosition(headWorld).project(camera);
      pdx = (state.pointer.x / viewW) * 2 - 1 - headWorld.x;
      pdy = headWorld.y - (1 - (state.pointer.y / viewH) * 2);
      follow = true;
    }

    board.position.y = -0.024 * Math.exp(-(t - jolt) / 55);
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

    const wigX = mousing ? Math.sin(t / 170) * 0.05 + Math.sin(t / 410) * 0.03 : 0;
    const wigZ = mousing ? Math.cos(t / 230) * 0.04 : 0;
    mouse.position.set(MOUSE_AT.x + Math.min(wigX, 0.04), 0, MOUSE_AT.z + wigZ);
    mouseRig.update(dt, { mousing, pressed: !!state.mouseDown, hitColor: hit });

    let keySumX = 0;
    let keySumZ = 0;
    let keyCount = 0;
    for (const side of ["L", "R"]) {
      const p = pawRig[side];
      if (p.keys.size > 0 || t - p.tapAt < 340) {
        keySumX += p.worldX;
        keySumZ += p.worldZ;
        keyCount++;
      }
    }
    let shiftTargetX = 0;
    let shiftTargetZ = 0;
    if (keyCount > 0 && show) {
      shiftTargetX = clamp((keySumX / keyCount - DESK_DX) * 0.76, -0.88, 0.88);
      if (mousing) shiftTargetX = clamp(mix(shiftTargetX, -0.78, 0.50), -0.96, 0.24);
      shiftTargetZ = clamp((keySumZ / keyCount - (Z0 + 0.5 * UNIT)) * 0.16 + 0.10, 0.06, 0.18);
    } else if (mousing && show) {
      shiftTargetX = -0.86;
      shiftTargetZ = 0.14;
    } else if (hover && show) {
      shiftTargetX = clamp((pawRig[lastSide].worldX - DESK_DX) * 0.44, -0.52, 0.52);
      shiftTargetZ = 0.06;
    }
    S.shiftX += (shiftTargetX - S.shiftX) * ease(keyCount ? 14 : mousing ? 10 : 4);
    S.shiftZ += (shiftTargetZ - S.shiftZ) * ease(keyCount ? 12 : mousing ? 10 : 4);

    S.phase += dt * (asleep ? 0.90 : 1.75);
    const breath = Math.sin(S.phase);
    const ju = (t - S.jumpAt) / 560;
    const jumpY = ju >= 0 && ju < 1 ? Math.sin(Math.PI * ju) * 0.38 : 0;
    const jumpSquash = ju >= 0 && ju < 1 ? (ju < 0.2 || ju > 0.8 ? 0.05 : -0.035) : 0;

    upper.scale.set(
      1 + breath * 0.012 + jumpSquash,
      1 + breath * 0.014 - sleep * 0.05 - jumpSquash * 1.35,
      1 + breath * 0.014 + jumpSquash * 0.5,
    );
    const patBounce = keyCount > 0 && show ? Math.exp(-(t - lastKeyAt) / 70) * 0.042 : rhythmBeat * 0.038;
    const baseRootY = (state.hop || 0) * 0.24 + jumpY + patBounce + S.grab * (0.08 + Math.sin(t / 120) * 0.025) - bellyW * 0.025 - napW * 0.065 - loungeW * 0.045;
    pet.position.set(
      mix(S.shiftX - loungeW * 0.18, ep.rootX, ep.amt),
      mix(baseRootY, ep.rootY + jumpY * 0.45, ep.amt),
      PET_Z + (S.shiftZ + napW * 0.06 - loungeW * 0.02) * (1 - ep.amt),
    );
    pet.rotation.set(
      0,
      mix(state.previewYaw || 0, ep.rootRotY, ep.amt),
      mix(-loungeRestW * 0.46, ep.rootRotZ, ep.amt),
    );

    const lookUpLift = follow && pdy < -0.50 ? -0.10 * smooth(-0.50, -3.0, pdy) * (1 - S.shield) : 0;
    const leanTargetX = (keyCount > 0 && show ? 0.08 : mousing && !lookUpLift ? 0.11 : rhythmActive ? 0.03 + rhythmBeat * 0.04 : 0) + lookUpLift + (asleep ? 0.02 : 0) - bellyW * 0.10 + napW * 0.20 + loungeW * 0.04;
    const leanTargetY = (keyCount > 0 && show
      ? clamp((keySumX / keyCount - S.shiftX) * 0.20, -0.20, 0.20)
      : peeking ? peekDir * (0.14 + rhythmBeat * 0.05)
      : follow ? Math.tanh(pdx * 0.25) * 0.08 : mousing ? -0.06 : 0) * (1 - ep.amt) * (1 - rilaActSum * 0.8);
    const strikeRock = keyCount > 0 && show && t - lastKeyAt < 180 ? (lastSide === "L" ? -1 : 1) * 0.05 : rhythmActive ? rhythmSide * rhythmBeat * 0.042 : 0;
    const leanTargetZ = (clamp(-S.shiftX * 0.05, -0.05, 0.05) + (mousing && !keyCount ? 0.09 : 0) + strikeRock + (state.sway || 0) * 0.08 + Math.sin(t / 760) * 0.03 * bellyW + napW * 0.04) * (1 - ep.amt * 0.72);
    upper.rotation.x += (leanTargetX - upper.rotation.x) * ease(11);
    upper.rotation.y += (leanTargetY - upper.rotation.y) * ease(10);
    upper.rotation.z += (leanTargetZ - upper.rotation.z) * ease(10);

    for (let i = 0; i < footNodes.length; i++) {
      const f = footNodes[i];
      const kick = S.grab * Math.sin(t / 110 + i * Math.PI) * 0.04 + jumpY * 0.04;
      const isLeft = f.side < 0;
      // 侧躺时双脚贴地收拢微摆，绝不悬空翘脚
      const loungeFootX = isLeft ? 0.09 * loungeRestW : -0.04 * loungeRestW;
      const loungeFootY = isLeft ? 0.02 * loungeRestW : 0.05 * loungeRestW;
      const loungeFootZ = isLeft ? 0.08 * loungeRestW : 0.02 * loungeRestW;
      f.grp.position.set(f.side * 0.235 + loungeFootX, f.baseY + kick + loungeFootY, 0.04 + loungeFootZ);
      const isOuter = f.side === ep.outDir;
      const targetRz = ep.amt * (isOuter ? ep.outDir * ep.legSwing : -ep.outDir * 0.05) + loungeRestW * (isLeft ? 0.34 : 0.26);
      const targetRx = 0.04 - bellyW * 0.14 + loungeRestW * (isLeft ? -0.18 : -0.06);
      f.grp.rotation.z += (targetRz - f.grp.rotation.z) * ease(12);
      f.grp.rotation.x += (targetRx - f.grp.rotation.x) * ease(12);
    }

    const tailWag =
      S.grab * Math.sin(t / 85) * 0.35 +
      S.pet * Math.sin(t / 190) * 0.28 +
      (aiCelebrating ? Math.sin(t / 70) * 0.42 : 0) +
      (typing ? Math.sin(t / 130) * 0.14 : Math.sin(t / 720) * 0.06);
    tailGroup.rotation.y = tailWag;

    const petSide = state.petSide || -1;
    let turnT = 0;
    let nodT = BASE_HEAD_PITCH;
    let tiltT = 0;
    if (asleep) {
      nodT = -0.06;
      tiltT = 0.10;
    } else if (shielding || S.shield > 0.08) {
      turnT = -0.06;
      nodT = BASE_HEAD_PITCH + 0.10;
      tiltT = 0.06;
    } else if (aiCelebrating) {
      nodT = BASE_HEAD_PITCH - 0.06;
      tiltT = Math.sin(t / 140) * 0.11;
    } else if (petting) {
      turnT = -petSide * 0.08;
      nodT = BASE_HEAD_PITCH - 0.06;
      tiltT = petSide * 0.14 + Math.sin(t / 300) * 0.06;
    } else if (rhythmActive) {
      turnT = peeking ? peekDir * (0.24 + rhythmBeat * 0.08) : rhythmSide * 0.14;
      nodT = BASE_HEAD_PITCH - 0.04 + rhythmBeat * 0.10;
      tiltT = -peekDir * 0.10 + rhythmSide * (0.06 + rhythmBeat * 0.08);
    } else if (looking) {
      turnT = lastSide === "L" ? -0.16 : 0.16;
      nodT = -0.12;
    } else if (aiWaiting) {
      turnT = 0.10;
      nodT = BASE_HEAD_PITCH - 0.06;
      tiltT = 0.12 + Math.sin(t / 360) * 0.05;
    } else if (peeking && !follow) {
      turnT = peekDir * 0.22 + Math.sin(t / 2400) * 0.04;
      nodT = BASE_HEAD_PITCH - 0.02;
      tiltT = -peekDir * 0.09 + Math.sin(t / 3000) * 0.03;
    } else if (follow) {
      turnT = Math.tanh(pdx * 0.26) * 0.34;
      nodT = clamp(BASE_HEAD_PITCH + Math.tanh(pdy * 0.24) * 0.16, -0.34, -0.06);
      tiltT = clamp(-Math.tanh(pdx * 0.25) * 0.06, -0.06, 0.06);
    } else if (winkActive) {
      turnT = 0.05;
      nodT = BASE_HEAD_PITCH - 0.04;
      tiltT = -0.07;
    } else if (mousing) {
      turnT = -0.14;
      nodT = -0.14;
    } else {
      turnT = Math.sin(t / 2700) * 0.04;
      tiltT = Math.sin(t / 3400) * 0.025;
    }
    if (rilaActSum > 0.01 && !grabbed && !shielding && !petting && !aiCelebrating && ep.amt < 0.08) {
      const rNorm = 1 / Math.max(bellyW + napW + loungeW, 1e-4);
      const actTurn = (Math.sin(t / 1200) * 0.08 * bellyW + 0.06 * napW - 0.06 * loungeW) * rNorm;
      const actNod = ((BASE_HEAD_PITCH - 0.05) * bellyW + (BASE_HEAD_PITCH + 0.18) * napW + (BASE_HEAD_PITCH + 0.06) * loungeW) * rNorm;
      const actTilt = ((Math.sin(t / 920) * 0.08) * bellyW + 0.22 * napW + 0.14 * loungeW) * rNorm;
      turnT = mix(turnT, actTurn, rilaActSum);
      nodT = mix(nodT, actNod, rilaActSum);
      tiltT = mix(tiltT, actTilt, rilaActSum);
    }
    if (ep.amt > 0.01 && !asleep && !shielding && !grabbed && !aiCelebrating) {
      const peekTurn = follow ? ep.headTurn + clamp(Math.tanh(pdx * 0.22) * 0.14, -0.14, 0.14) : ep.headTurn;
      const peekNod = BASE_HEAD_PITCH + ep.headNod + (follow ? clamp(-Math.tanh(pdy * 0.22) * 0.10, -0.10, 0.10) : 0);
      turnT = mix(turnT, peekTurn, ep.amt);
      nodT = mix(nodT, peekNod, ep.amt);
      tiltT = mix(tiltT, ep.headTilt, ep.amt);
    }

    if (S.aiThinkAmt > 0.01 && !asleep && !grabbed && !shielding && !petting && !aiCelebrating && !aiWaiting && ep.amt < 0.05) {
      turnT = mix(turnT, -0.07 + Math.sin(t / 2400) * 0.04, S.aiThinkAmt);
      nodT = mix(nodT, BASE_HEAD_PITCH - 0.05 + Math.sin(t / 1900) * 0.018, S.aiThinkAmt);
      tiltT = mix(tiltT, -0.10 + Math.sin(t / 2100) * 0.02, S.aiThinkAmt);
    }

    const shieldHead = shielding || S.shield > 0.08;
    S.turn += (turnT - S.turn) * ease(shieldHead ? 15 : 7.5);
    S.nod += (nodT - S.nod) * ease(shieldHead ? 16 : 8.5);
    S.tilt += (tiltT + (state.earKick || 0) * 0.05 - S.tilt) * ease(shieldHead ? 13 : 5.5);
    head.position.set(0, 1.28 - napRestW * 0.08, 0.03 + napRestW * 0.06);
    head.rotation.set(S.nod, S.turn, S.tilt);

    for (const e of earNodes) {
      const bellyEar = bellyW * Math.sin(t / 460 + e.side) * 0.05;
      const targetRz = e.baseRz + (typing ? Math.sin(t / 110 + e.side) * 0.035 : 0) + bellyEar + (jumpY > 0.02 ? e.side * 0.06 : 0) - S.tilt * 0.25;
      [e.rz, e.rzVel] = damp(e.rz, e.rzVel, targetRz, 12, dt);
      e.pivot.rotation.z = e.rz;
    }

    const spBoost = winkActive || aiCelebrating || petting || bellyW > 0.2 ? 1.0 : 0.42;
    const spPulse1 = 0.72 + 0.28 * Math.sin(t / 290);
    const spPulse2 = 0.72 + 0.28 * Math.cos(t / 330);
    sp1.scale.setScalar(spPulse1 * (winkActive || aiCelebrating || bellyW > 0.2 ? 1.22 : 0.86));
    sp2.scale.setScalar(spPulse2 * (winkActive || aiCelebrating || bellyW > 0.2 ? 1.12 : 0.78));
    const spQuiet = clamp(1 - Math.max(sleep, napRestW * 0.88, loungeRestW * 0.88), 0, 1);
    sp1.material.opacity = spBoost * (0.55 + 0.42 * spPulse1) * spQuiet;
    sp2.material.opacity = spBoost * (0.45 + 0.42 * spPulse2) * spQuiet;

    if (t > S.blinkAt) {
      S.blinkUntil = t + 135;
      S.blinkAt = t + 2900 + Math.random() * 2900;
    }
    const drowsyClose = Math.max(napRestW, loungeRestW);
    const blinking = t < S.blinkUntil && !grabbed && !winkActive && drowsyClose < 0.35;
    const lidT = Math.max(sleep, drowsyClose, state.close || 0, S.shield, blinking ? 1 : 0);
    S.lid += (lidT - S.lid) * ease(22);

    const happyEye = petting || aiCelebrating || bellyW > 0.45;
    const winkR = (winkActive || aiWaiting) && !happyEye;
    const gx = follow ? clamp(Math.tanh(pdx * 0.35) * 0.018, -0.018, 0.018) : looking ? (lastSide === "L" ? -0.010 : 0.010) : 0;
    const gy = follow ? clamp(-Math.tanh(pdy * 0.45) * 0.018, -0.018, 0.018) : looking ? -0.008 : 0;
    S.gazeX += (gx - S.gazeX) * ease(12);
    S.gazeY += (gy - S.gazeY) * ease(12);

    const shutNow = S.lid >= 0.5;
    for (const e of eyeRig) {
      const isWink = e.side > 0 && winkR && !shutNow && !happyEye;
      const isHappy = happyEye && !shutNow;
      e.openGrp.visible = !shutNow && !isHappy && !isWink;
      e.happyGrp.visible = isHappy;
      e.shutGrp.visible = shutNow;
      if (e.winkGrp) e.winkGrp.visible = isWink;
      if (e.openGrp.visible) {
        e.hi1.position.set(0.012 + S.gazeX * 0.45, 0.020 + S.gazeY * 0.45, 0.030);
      }
    }

    pet.updateMatrixWorld(true);

    for (const side of ["L", "R"]) {
      const p = pawRig[side];
      const since = t - p.tapAt;
      const sSign = side === "L" ? -1 : 1;
      const otherSide = side === "L" ? "R" : "L";
      const otherActive = t - pawRig[otherSide].tapAt < STRIKE + 40;

      if (show && since < RISE) {
        if (since > 0 && p.tapAt >= state.checkTapSince) drewKeyTap = true;
        worldToUpperClamped(side, p.worldX, KEY_TOP + 0.05, p.worldZ, p.to);
        const u = since / RISE;
        p.pos.lerpVectors(p.from, p.to, smooth(0, 1, u));
        p.pos.y += Math.sin(u * Math.PI) * 0.25;
        p.pos.x += sSign * Math.sin(u * Math.PI) * 0.09;
      } else if (show && since < STRIKE) {
        if (since > 0 && p.tapAt >= state.checkTapSince) drewKeyTap = true;
        worldToUpperClamped(side, p.worldX, KEY_TOP + 0.05, p.worldZ, p.to);
        if (!p.landed) {
          p.landed = true;
          jolt = t;
        }
        const u = (since - RISE) / FALL;
        p.pos.lerpVectors(p.to, HOVER[side], smooth(0, 1, u) * 0.55);
      } else {
        if (!p.landed) {
          p.landed = true;
          if (show) jolt = t;
        }
        if (show && p.keys.size) {
          worldToUpperClamped(side, p.worldX, KEY_TOP + 0.03, p.worldZ, p.to);
          p.pos.lerp(p.to, ease(24));
        } else if (!show || since > STRIKE + 100) {
          if (side === "L" && mousing && !shielding) {
            worldToUpperClamped(side, mouse.position.x + 0.02, 0.23 - (state.mouseDown ? 0.035 : 0), mouse.position.z - 0.02, goal);
            p.pos.lerp(goal, ease(16));
          } else if (S.grab > 0.05) {
            goal.copy(HOVER[side]);
            goal.y += 0.14 + Math.sin(t / 120 + (side === "L" ? 0 : 1.6)) * 0.05;
            p.pos.lerp(goal, ease(14));
          } else if (aiCelebrating) {
            const s = side === "L" ? -1 : 1;
            goal.set(s * 0.84, 0.92 + Math.sin(t / 78 + s) * 0.09, 0.24);
            p.pos.lerp(goal, ease(16));
          } else if (!show && ep.amt > 0.02) {
            ep.getPawTarget(side, upper, SHOULDER[side], goal);
            if (ep.amt < 0.995) {
              restGoal.copy(REST[side]);
              goal.lerpVectors(restGoal, goal, ep.amt);
            }
            p.pos.lerp(goal, ease(14));
          } else if (side === "R" && S.waveAmt > 0.05) {
            goal.set(0.84 + Math.sin(t / 72) * 0.12, 0.92 + Math.cos(t / 72) * 0.06, 0.24);
            p.pos.lerp(goal, ease(18));
          } else if (side === "R" && S.aiThinkAmt > 0.02 && !hover) {
            // 托腮思考安全位：右熊爪轻抬于右下颊外侧前方，保持清晰间距零穿脸
            goal.copy(REST[side]).lerp(actGoal.set(0.72, 0.96 + Math.sin(t / 1400) * 0.014, 0.62), S.aiThinkAmt);
            p.pos.lerp(goal, ease(12));
          } else if (hover) {
            goal.copy(HOVER[side]);
            if (otherActive) {
              goal.y += 0.09;
              goal.x += sSign * 0.05;
            }
            p.pos.lerp(goal, ease(18));
          } else if (follow && pdy < -0.5 && rilaActSum < 0.05) {
            const s = side === "L" ? -1 : 1;
            goal.set(s * 0.84, 0.64, 0.24);
            p.pos.lerp(goal, ease(10));
          } else {
            goal.copy(REST[side]);
            if (rhythmActive) {
              goal.y += rhythmBeat * 0.065;
              goal.z += 0.05;
            }
            if (rilaActSum > 0.01) {
              const s = side === "L" ? -1 : 1;
              // 1. 拍圆肚皮：左右熊爪交替轻拍奶油白椭圆肚皮
              const patWave = Math.max(0, Math.sin(t / 220 + (side === "L" ? 0 : Math.PI)));
              const blX = s * (0.24 + (1 - patWave) * 0.05);
              const blY = 0.56 + patWave * 0.06;
              const blZ = 0.44 + patWave * 0.05;
              // 2. 趴键盘枕手打盹：双熊爪交叠垫于键盘前沿
              const npX = s * 0.22;
              const npY = 0.46 + breath * 0.012;
              const npZ = 0.62;
              // 3. 招牌侧躺摸鱼：右爪前探优雅托住面颊、左爪慵懒搭奶油肚皮
              const lgX = side === "R" ? 0.72 : -0.18;
              const lgY = side === "R" ? 0.96 : 0.56 + breath * 0.015;
              const lgZ = side === "R" ? 0.60 : 0.50;
              const rNorm = 1 / Math.max(bellyW + napW + loungeW, 1e-4);
              actGoal.set(
                (blX * bellyW + npX * napW + lgX * loungeW) * rNorm,
                (blY * bellyW + npY * napW + lgY * loungeW) * rNorm,
                (blZ * bellyW + npZ * napW + lgZ * loungeW) * rNorm,
              );
              goal.lerp(actGoal, rilaActSum);
            }
            p.pos.lerp(goal, ease(9));
          }
        }
      }

      const armStretch = Math.max(mix(1.16, 1.72, ep.amt), mix(1.16, 1.88, loungeW), mix(1.16, 1.78, side === "R" ? S.aiThinkAmt : 0));
      p.pose(p.pos, armStretch, S.shield);
    }

    // 蜂蜜星光 / 焦糖金 Zzz / 呼噜鼻泡特效更新（外圈环绕远离双耳）
    const fxBlocked = grabbed || shielding || typing || mousing || ep.amt > 0.12;
    const rilaSleepFx = fxBlocked ? 0 : (asleep ? 1 : clamp(napRestW + loungeRestW, 0, 1));
    const rilaMoodFx = fxBlocked || asleep || rilaSleepFx > 0.25 ? 0 : clamp(bellyW + (petting ? 0.85 : 0) + (aiCelebrating ? 0.95 : 0), 0, 1);
    const rilaThinkFx = fxBlocked || asleep || rilaSleepFx > 0.25 ? 0 : S.aiThinkAmt;
    head.getWorldPosition(vfxAnchor);
    const vfxRes = ipVfx.update({
      anchor: vfxAnchor,
      sleepAmt: rilaSleepFx,
      snoreAmt: rilaSleepFx,
      moodAmt: rilaMoodFx,
      thinkAmt: rilaThinkFx,
      offsetX: 0.78,
      offsetY: 0.54,
      haloX: 1.08,
      haloY: 0.34,
      driftX: 0.44,
      driftY: 0.56,
      t,
      phase: S.phase,
      dt,
    });
    const actDelta = Math.abs(bellyGoal - S.bellyAmt) > 0.01 || Math.abs(napGoal - S.napAmt) > 0.01 || Math.abs(loungeGoal - S.loungeAmt) > 0.01 || Math.abs((aiThinking ? 1 : 0) - S.aiThinkAmt) > 0.01;
    S.actAnimating = actDelta || S.aiThinkAmt > 0.02 || S.idleActKind === "belly_pat" || ((S.idleActKind === "keyboard_nap" || S.idleActKind === "side_lounge") && (actU < 0.22 || actU > 0.78)) || vfxRes.animating;

    themeCtrl.update(t * 0.001);
    kbReveal.apply(show, dt);
    edgePeek.measurePeekFace(state);
    renderer.render(scene, camera);
    kbReveal.restore();
    return drewKeyTap;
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
        m.dispose?.();
      }
    });
    renderer.dispose();
    renderer.forceContextLoss?.();
  }

  resize();
  return {
    id: "rilakkuma",
    visiblePetBounds: edgePeek.visiblePetBounds, visibleHeadBounds: edgePeek.visibleHeadBounds,
    peekFaceBounds: edgePeek.peekFaceBounds,
    tier: initialTier,
    hit: {
      ellipses: [[278, 210, 136, 198]],
      rects: [[38, 362, 536, 502]],
    },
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
    isAnimating: () => S.actAnimating,
    moodState: () => ({ annoy: 0, grumpy: 0, strike: 0, dir: 1 }),
    setQuality: (q) => {
      curTier = q === "low" ? "low" : "high";
      maxDpr = curTier === "low" ? 1.25 : 2;
      resize();
    },
    setTheme: (raw) => themeCtrl.apply(raw),
    getTheme: () => themeCtrl.get(),
    stats: () => ({
      id: "rilakkuma",
      tier: curTier,
      dpr: renderer.getPixelRatio(),
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      textures: renderer.info.memory.textures,
    }),
  };
}
