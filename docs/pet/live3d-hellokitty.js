// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 皮肤「Hello Kitty」：经典三丽鸥手办质感 + 蓝色背带裤 × 明黄内搭 × 樱桃红立体蝴蝶结 3D 桌面键盘宠。
 *
 * 精修亮点：
 * - 宽横椭圆奶霜雪白猫头（1.40:1）+ 矮圆饱满纯白猫耳（无内耳粉三角，与头部 stencilRef = 1 无缝一体描边）；
 * - 低五官幼态黄金比例：圆润大颗黑椭圆眼（单颗晶亮高光点）+ 紧贴眼底的奶油嫩黄横椭圆小鼻（严格无嘴）+
 *   柔雾渐晕粉腮红 + 清晰外展的双颊 6 根立体胡须；
 * - 饱满 5 件套樱桃红立体大蝴蝶结（1.12× 饱满比例）：紧贴左耳前下根部，
 *   双外翼 + 双微深红内褶圆枕 + 中心圆鼓结 + 糖果光泽高光（stencilRef = 2/3 无接缝描边 + 独立弹簧微晃）；
 * - 经典皇室蓝背带裤装 + 明黄圆领内搭 & 蓬蓬黄短袖 + 纯白双前扣 + 前伸小白脚丫 + 灵动敲键小白爪；
 * - 配套樱花粉奶昔机械键盘 + 顶置精致 3D 红蝴蝶结纯白无线鼠标。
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

/* ==================== 经典三丽鸥蓝黄背带 × 樱桃红蝴蝶结配色 ==================== */
const KITTY_PAL = {
  FUR: 0xfffdfe,
  FUR_SHADE: 0xf5ebf0,
  FUR_BOUNCE: 0xfffcfd,
  INK: 0x3b222a,
  EYE_INK: 0x201016,
  BLUSH: 0xff9ec0,
  NOSE: 0xffd828,
  BOW: 0xf22846,
  BOW_HI: 0xff758f,
  BOW_SHADE: 0xc91633,
  BOW_PLEAT: 0xdc1b3a,
  OVERALL: 0x4b8bf2,
  OVERALL_HI: 0x7cb0ff,
  OVERALL_SHADE: 0x2f6cd4,
  SHIRT: 0xffe26a,
  SHIRT_HI: 0xfff3a6,
  SHIRT_SHADE: 0xf0c644,
  BUTTON: 0xfffdfb,
  SPARKLE: 0xff6b8b,
  SPARKLE_GOLD: 0xffd646,
};

const KB_PAL = {
  board: "#4e2c39",
  deck: "#ffd6e5",
  key: "#fffdfe",
  mod: "#ffa6c1",
  accent: "#f2385a",
  hit: "#ff7296",
};

const MOUSE_RIM = 0x3b222a;

const UNIT = 0.188;
const Z0 = 0.28;
const DESK_DX = 0.26;
const KEY_TOP = 0.11;

const PET_SCALE = 0.98;
const PET_Z = -0.22;

const HEAD_RX = 0.92;
const HEAD_RY = 0.66;
const HEAD_RZ = 0.68;

const BASE_HEAD_PITCH = -0.18;
const ARM_LEN = 0.36;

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
  g.fillStyle = "#462833";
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

function createStencilOutlineMaterial(thickness = 0.023, colorHex = KITTY_PAL.INK, ref = 1) {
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
        col = mix(uBounce, col, smoothstep(-0.92, -0.45, ndl) * 0.35 + 0.65);
        float rim = pow(1.0 - max(dot(n, v), 0.0), 2.8) * smoothstep(-0.1, 0.6, n.y);
        col = mix(col, vec3(1.0, 0.99, 0.995), rim * 0.14 * bounceBand);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }), ref);
}

function createKittyArmMaterial() {
  return applyStencilFill(new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: new THREE.Color(KITTY_PAL.FUR) },
      uShade: { value: new THREE.Color(KITTY_PAL.FUR_SHADE) },
      uBounce: { value: new THREE.Color(KITTY_PAL.FUR_BOUNCE) },
      uShirt: { value: new THREE.Color(KITTY_PAL.SHIRT) },
      uShirtShade: { value: new THREE.Color(KITTY_PAL.SHIRT_SHADE) },
      uInk: { value: new THREE.Color(KITTY_PAL.INK) },
      uLightDir: { value: new THREE.Vector3(0.24, 0.72, 0.65).normalize() },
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
      uniform vec3 uShirt;
      uniform vec3 uShirtShade;
      uniform vec3 uInk;
      uniform vec3 uLightDir;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vArmT;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float litBand = smoothstep(-0.35, 0.25, ndl);
        vec3 whiteCol = mix(uShade, uBase, litBand * 0.85 + 0.15);
        whiteCol = mix(uBounce, whiteCol, smoothstep(-0.92, -0.45, ndl) * 0.32 + 0.68);
        vec3 shirtCol = mix(uShirtShade, uShirt, litBand * 0.85 + 0.15);

        float sleeveMask = 1.0 - smoothstep(0.34, 0.40, vArmT);
        vec3 col = mix(whiteCol, shirtCol, sleeveMask);
        float sleeveRim = smoothstep(0.35, 0.38, vArmT) * (1.0 - smoothstep(0.39, 0.42, vArmT));
        col *= 1.0 - sleeveRim * 0.08;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }), 1);
}

function createKittyBodyMaterial() {
  return applyStencilFill(new THREE.ShaderMaterial({
    uniforms: {
      uOverall: { value: new THREE.Color(KITTY_PAL.OVERALL) },
      uOverallShade: { value: new THREE.Color(KITTY_PAL.OVERALL_SHADE) },
      uOverallBounce: { value: new THREE.Color(KITTY_PAL.OVERALL_HI) },
      uShirt: { value: new THREE.Color(KITTY_PAL.SHIRT) },
      uShirtShade: { value: new THREE.Color(KITTY_PAL.SHIRT_SHADE) },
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
      uniform vec3 uOverall;
      uniform vec3 uOverallShade;
      uniform vec3 uOverallBounce;
      uniform vec3 uShirt;
      uniform vec3 uShirtShade;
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
        vec3 overallCol = mix(uOverallShade, uOverall, litBand * 0.84 + 0.16);
        overallCol = mix(uOverallBounce, overallCol, smoothstep(-0.92, -0.45, ndl) * 0.28 + 0.72);
        float rim = pow(1.0 - max(dot(n, v), 0.0), 2.8) * smoothstep(-0.1, 0.6, n.y);
        overallCol = mix(overallCol, vec3(1.0), rim * 0.12 * bounceBand);
        vec3 shirtCol = mix(uShirtShade, uShirt, litBand * 0.85 + 0.15);

        float ax = abs(vLocalPos.x);
        float uCurve = 0.03 + 2.2 * vLocalPos.x * vLocalPos.x;
        float dNeck = vLocalPos.y - uCurve;
        float neckMask = smoothstep(-0.012, 0.012, dNeck) * (1.0 - smoothstep(0.155, 0.175, ax));
        float shoulderMask = smoothstep(0.245, 0.265, ax) * smoothstep(0.02, 0.06, vLocalPos.y);
        float isShirt = clamp(max(neckMask, shoulderMask), 0.0, 1.0);

        vec3 col = mix(overallCol, shirtCol, isShirt);
        // 下巴阴影过渡，增强头身一体立体感
        float chinAO = smoothstep(0.16, 0.40, vLocalPos.y);
        col *= 1.0 - chinAO * 0.12;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }), 1);
}

function createKittyHeadMaterial() {
  return applyStencilFill(new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: new THREE.Color(KITTY_PAL.FUR) },
      uShade: { value: new THREE.Color(KITTY_PAL.FUR_SHADE) },
      uBounce: { value: new THREE.Color(KITTY_PAL.FUR_BOUNCE) },
      uBlush: { value: new THREE.Color(KITTY_PAL.BLUSH) },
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
      uniform vec3 uBase;
      uniform vec3 uShade;
      uniform vec3 uBounce;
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
        vec3 col = mix(uShade, uBase, litBand * 0.88 + 0.12);
        col = mix(uBounce, col, smoothstep(-0.92, -0.45, ndl) * 0.28 + 0.72);
        float rim = pow(1.0 - max(dot(n, v), 0.0), 2.8) * smoothstep(-0.1, 0.6, n.y);
        col = mix(col, vec3(1.0), rim * 0.14);

        // 柔雾粉嫩腮红晕染（眼下外侧轻柔泛红）
        if (vLocalPos.z > 0.24) {
          vec2 bpL = (vLocalPos.xy - vec2(-0.52, -0.14)) / vec2(0.175, 0.105);
          vec2 bpR = (vLocalPos.xy - vec2(0.52, -0.14)) / vec2(0.175, 0.105);
          float d2 = min(dot(bpL, bpL), dot(bpR, bpR));
          float blush = exp(-d2 * 2.15) * smoothstep(0.24, 0.42, vLocalPos.z);
          col = mix(col, uBlush, blush * 0.60);
        }

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }), 1);
}

/* ==================== Hello Kitty 宽圆猫头 & 柔尖经典三丽鸥猫耳 ==================== */

const EAR_DIR_L = V(-0.55, 0.83, -0.04).normalize();
const EAR_DIR_R = V(0.55, 0.83, -0.04).normalize();

function evalKittyHeadPoint(ux, uy, uz) {
  const p = 2.06;
  const q = mix(2.02, 2.20, smooth(0.10, -0.50, uy));
  const hz = (Math.abs(ux) ** p + Math.abs(uz) ** p) ** (1 / p);
  const s = (hz ** q + Math.abs(uy) ** q) ** (-1 / q);
  let x = ux * s * HEAD_RX;
  let y = uy * s * HEAD_RY;
  let z = uz * s * HEAD_RZ;

  // 下半双颊自然柔润，纯正三丽鸥椭圆形轮廓
  const cheek = Math.exp(-(((Math.abs(ux) - 0.62) / 0.36) ** 2 + ((uy + 0.22) / 0.38) ** 2)) * smooth(-0.18, 0.35, uz);
  x += Math.sign(ux) * 0.024 * cheek;
  z += 0.015 * cheek;

  if (uy < -0.62) {
    y += 0.020 * smooth(-0.62, -1.0, uy);
  }

  // 直接从头骨顶点连续隆起经典猫耳，彻底消除耳根接缝与太阳穴凹痕
  for (const dir of [EAR_DIR_L, EAR_DIR_R]) {
    const dot = ux * dir.x + uy * dir.y + uz * dir.z;
    const theta = Math.acos(clamp(dot, -1, 1));
    if (theta < 0.48) {
      const t = smooth(0.48, 0.0, theta);
      const lift = 0.35 * Math.pow(t, 1.32);
      x += dir.x * lift;
      y += dir.y * lift;
      z += dir.z * lift;
    }
  }

  return [x, y, z];
}

function createKittyHeadGeometry(wSeg = 72, hSeg = 52) {
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    const len = Math.hypot(ux, uy, uz) || 1;
    const [x, y, z] = evalKittyHeadPoint(ux / len, uy / len, uz / len);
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
  const [hx, hy, hz] = evalKittyHeadPoint(ux, uy, uz);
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

function createKittyTorsoGeometry(wSeg = 36, hSeg = 26) {
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  const pos = geo.attributes.position;
  const p = 2.3;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    const len = Math.hypot(ux, uy, uz) || 1;
    const nx = ux / len;
    const ny = uy / len;
    const nz = uz / len;
    const q = ny < 0 ? 4.4 : 2.1;
    const hz = (Math.abs(nx) ** p + Math.abs(nz) ** p) ** (1 / p);
    const s = (hz ** q + Math.abs(ny) ** q) ** (-1 / q);
    const widthT = mix(0.54, 0.44, smooth(-0.55, 0.82, ny));
    const depthT = mix(0.43, 0.35, smooth(-0.55, 0.82, ny));
    pos.setXYZ(i, nx * s * widthT, ny * s * 0.44, nz * s * depthT);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function createKittyArmGeometry(nu = 16, nv = 18) {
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
      y = 0.04 * (1 - Math.cos(a));
      r = 0.130 * Math.max(0.01, Math.sin(a));
    } else if (v <= 0.68) {
      const s = (v - 0.14) / 0.54;
      y = 0.04 + s * 0.20;
      r = mix(0.130, 0.128, s);
    } else {
      const alpha = ((v - 0.68) / 0.32) * (Math.PI / 2);
      y = 0.24 + 0.120 * Math.sin(alpha);
      r = 0.128 * Math.max(0.001, Math.cos(alpha));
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

function createHeartMesh(size = 0.105, colorHex = KITTY_PAL.SPARKLE) {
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
    opacity: 0.92,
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
    color: KITTY_PAL.SPARKLE_GOLD,
    transparent: true,
    opacity: 0.90,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 4;
  return mesh;
}

/* ==================== 3D Hello Kitty 键盘宠主入口 ==================== */

export function createHelloKittyLive(canvas) {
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
    console.warn("live3d-hellokitty unavailable", err);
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

  /* ---------- Hello Kitty 草莓奶昔粉键鼠桌搭 ---------- */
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
    skirt: "#ff9ec0",
    palm: "#ffe4ee",
    button: "#fffdfe",
    seam: "#8f3b58",
    ao: "#df799e",
    bezel: "#4e2c39",
    channel: "#321923",
    wheel: KB_PAL.accent,
    wheelRing: "#b81834",
    hit: KB_PAL.hit,
    emblem: "bow",
  });
  const mouse = mouseRig.group;
  const wheel = mouseRig.wheel;
  scene.add(mouse);

  /* ==================== Hello Kitty 3D 一体式骨架 ==================== */
  const pet = new THREE.Group();
  pet.position.set(0, 0, PET_Z);
  pet.scale.setScalar(PET_SCALE);
  scene.add(pet);

  const upper = new THREE.Group();
  pet.add(upper);

  const furMat = createCelMaterial(KITTY_PAL.FUR, KITTY_PAL.FUR_SHADE, KITTY_PAL.FUR_BOUNCE, 1);
  const armFurMat = createKittyArmMaterial();
  const headFurMat = createKittyHeadMaterial();
  const bodyMat = createKittyBodyMaterial();
  const bowMat = createCelMaterial(KITTY_PAL.BOW, KITTY_PAL.BOW_SHADE, KITTY_PAL.BOW_HI, 2);

  const outMat = createStencilOutlineMaterial(0.023, KITTY_PAL.INK, 1);
  const outLimbMat = createStencilOutlineMaterial(0.020, KITTY_PAL.INK, 1);
  const armOutline = createPlushArmOutline(outLimbMat, armFurMat, addStencilPart);
  const bowOutMat = createStencilOutlineMaterial(0.023, KITTY_PAL.INK, 2);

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

  // 1. 经典皇室蓝背带裤装（全员统一 stencilRef = 1，手脚身体头部无缝融合）
  const torso = new THREE.Group();
  torso.position.set(0, 0.48, 0.02);
  upper.add(torso);

  const torsoGeo = createKittyTorsoGeometry(isLow ? 26 : 36, isLow ? 20 : 26);
  addStencilPart(torso, torsoGeo, bodyMat, outMat, hitBodyMeshes, 1, 2);

  // 双背带纯白小圆扣（贴合胸前双侧背带）
  const buttonMat = flat(KITTY_PAL.BUTTON);
  const inkMat = flat(KITTY_PAL.INK);
  const buttonGeo = new THREE.SphereGeometry(0.048, 14, 10);
  buttonGeo.scale(1, 1, 0.56);
  for (const s of [-1, 1]) {
    const btnRim = new THREE.Mesh(buttonGeo, inkMat);
    btnRim.position.set(s * 0.185, -0.02, 0.378);
    btnRim.scale.setScalar(1.20);
    btnRim.renderOrder = 3;
    const btn = new THREE.Mesh(buttonGeo, buttonMat);
    btn.position.set(s * 0.185, -0.02, 0.390);
    btn.renderOrder = 3;
    torso.add(btnRim, btn);
  }

  // 宽圆平底可爱白脚丫
  const footGeo = new THREE.SphereGeometry(1, isLow ? 12 : 18, isLow ? 10 : 14);
  footGeo.scale(0.155, 0.115, 0.185);
  const footNodes = [];
  for (const s of [-1, 1]) {
    const foot = addStencilPart(torso, footGeo, furMat, outLimbMat, hitBodyMeshes, 1, 2);
    foot.position.set(s * 0.21, -0.37, 0.18);
    foot.rotation.y = s * 0.14;
    footNodes.push({ side: s, grp: foot, baseY: -0.37 });
  }

  // 小巧白圆猫尾（挂在 torso 上，跳跃不脱节）
  const tailGroup = new THREE.Group();
  tailGroup.position.set(0, -0.14, -0.40);
  torso.add(tailGroup);
  const tailGeo = new THREE.SphereGeometry(0.125, isLow ? 12 : 18, isLow ? 10 : 14);
  addStencilPart(tailGroup, tailGeo, furMat, outLimbMat, hitBodyMeshes, 1, 2);

  // 2. Hello Kitty 一体雕塑猫头与猫耳（深度嵌入躯干，同模板统一轮廓）
  const head = new THREE.Group();
  head.position.set(0, 1.20, 0.03);
  head.rotation.set(BASE_HEAD_PITCH, 0, 0);
  upper.add(head);

  const headGeo = createKittyHeadGeometry(isLow ? 48 : 72, isLow ? 36 : 52);
  addStencilPart(head, headGeo, headFurMat, outMat, hitHeadMeshes, 1, 2);

  const inkFaceMat = new THREE.MeshBasicMaterial({ color: KITTY_PAL.INK });
  const eyeInkMat = new THREE.MeshBasicMaterial({ color: KITTY_PAL.EYE_INK });
  const whiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const noseMat = new THREE.MeshBasicMaterial({ color: KITTY_PAL.NOSE });

  // 2.1 经典三丽鸥宽间距黑椭圆眼
  const eyeRig = [];
  const lookVec = V(0, 0, 0);
  for (const side of [-1, 1]) {
    const fs = side;
    const anchor = headSurfaceInfo(fs * 0.44, -0.078, 0.005);
    const socket = new THREE.Group();
    socket.position.copy(anchor.pos);
    lookVec.copy(anchor.pos).add(anchor.normal);
    socket.lookAt(lookVec);
    head.add(socket);

    const openGrp = new THREE.Group();
    const eyeDome = new THREE.Mesh(new THREE.SphereGeometry(1, isLow ? 14 : 20, isLow ? 12 : 16), eyeInkMat);
    eyeDome.scale.set(0.066, 0.090, 0.034);
    eyeDome.renderOrder = 3;
    const hi1 = new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 8), whiteMat);
    hi1.position.set(0.014, 0.028, 0.032);
    hi1.renderOrder = 3;
    openGrp.add(eyeDome, hi1);
    socket.add(openGrp);

    // 开心 '^' 弯弯笑眼
    const happyGrp = makeHeadSurfaceTube(
      [[fs * 0.44 - 0.078, -0.105, 0.014], [fs * 0.44, -0.035, 0.016], [fs * 0.44 + 0.078, -0.105, 0.014]],
      0.0135,
      inkFaceMat,
      10,
      6,
      true,
      3,
    );
    happyGrp.visible = false;
    head.add(happyGrp);

    // 睡眠 / 眨眼 'u' 弧线
    const shutGrp = makeHeadSurfaceTube(
      [[fs * 0.44 - 0.074, -0.060, 0.014], [fs * 0.44, -0.102, 0.016], [fs * 0.44 + 0.074, -0.060, 0.014]],
      0.0125,
      inkFaceMat,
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
        [[fs * 0.44 + 0.076, -0.030, 0.015], [fs * 0.44 - 0.058, -0.078, 0.016]],
        0.013,
        inkFaceMat,
        6,
        6,
        true,
        3,
      );
      const botStroke = makeHeadSurfaceTube(
        [[fs * 0.44 - 0.058, -0.078, 0.016], [fs * 0.44 + 0.076, -0.124, 0.015]],
        0.013,
        inkFaceMat,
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

  // 2.2 干净纯正的鹅黄横椭圆小鼻（strictly NO mouth）
  {
    const noseAnchor = headSurfaceInfo(0, -0.130, 0.007);
    const noseSocket = new THREE.Group();
    noseSocket.position.copy(noseAnchor.pos);
    noseSocket.lookAt(lookVec.copy(noseAnchor.pos).add(noseAnchor.normal));
    head.add(noseSocket);

    const noseGeo = new THREE.SphereGeometry(1, 16, 12);
    const noseRim = new THREE.Mesh(noseGeo, inkFaceMat);
    noseRim.scale.set(0.078, 0.052, 0.030);
    noseRim.renderOrder = 3;
    const noseFill = new THREE.Mesh(noseGeo, noseMat);
    noseFill.scale.set(0.067, 0.043, 0.036);
    noseFill.position.z = 0.003;
    noseFill.renderOrder = 3;
    noseSocket.add(noseRim, noseFill);
  }

  // 2.3 左右各 3 根经典舒展三丽鸥胡须
  const whiskerGeo = new THREE.CapsuleGeometry(0.0125, 0.25, 4, 8);
  whiskerGeo.rotateZ(Math.PI / 2);
  for (const s of [-1, 1]) {
    const whiskerConfigs = [
      { y: 0.025, z: 0.27, x: 0.87, rotZ: s * 0.16, rotY: -s * 0.26 },
      { y: -0.085, z: 0.29, x: 0.91, rotZ: 0.0, rotY: -s * 0.24 },
      { y: -0.195, z: 0.27, x: 0.87, rotZ: -s * 0.20, rotY: -s * 0.26 },
    ];
    for (const w of whiskerConfigs) {
      const mesh = new THREE.Mesh(whiskerGeo, inkFaceMat);
      mesh.position.set(s * w.x, w.y, w.z);
      mesh.rotation.set(0, w.rotY, w.rotZ);
      mesh.renderOrder = 3;
      head.add(mesh);
    }
  }

  // 3. 紧凑利落樱桃红经典蝴蝶结（紧贴左耳前侧，柔和立体高光）
  const bowPivot = new THREE.Group();
  bowPivot.position.set(0.50, 0.50, 0.31);
  bowPivot.rotation.set(-0.08, 0.16, -0.40);
  bowPivot.scale.setScalar(1.04);
  head.add(bowPivot);

  {
    const bowPleatMat4 = createCelMaterial(KITTY_PAL.BOW_PLEAT, KITTY_PAL.BOW_SHADE, KITTY_PAL.BOW, 4);
    const bowPleatOutMat = createStencilOutlineMaterial(0.020, KITTY_PAL.INK, 4);
    const bowKnotMat = createCelMaterial(KITTY_PAL.BOW, KITTY_PAL.BOW_SHADE, KITTY_PAL.BOW_HI, 3);
    const bowKnotOutMat = createStencilOutlineMaterial(0.020, KITTY_PAL.INK, 3);

    const loopGeo = new THREE.SphereGeometry(1, isLow ? 20 : 26, isLow ? 14 : 20);
    {
      const lp = loopGeo.attributes.position;
      for (let i = 0; i < lp.count; i++) {
        const ux = lp.getX(i);
        const uy = lp.getY(i);
        const uz = lp.getZ(i);
        const flare = mix(0.70, 1.24, smooth(-0.6, 0.85, ux));
        const plump = 1.0 + 0.14 * Math.cos(ux * Math.PI * 0.5);
        lp.setXYZ(i, ux * 0.22, uy * 0.165 * flare, uz * 0.13 * plump);
      }
      lp.needsUpdate = true;
      loopGeo.computeVertexNormals();
    }
    for (const s of [-1, 1]) {
      const wing = addStencilPart(bowPivot, loopGeo, bowMat, bowOutMat, hitHeadMeshes, 3, 4);
      wing.position.set(s * 0.20, 0, 0);
      wing.rotation.y = -s * 0.12;
      if (s < 0) wing.scale.x = -1;
    }

    const pleatGeo = new THREE.SphereGeometry(0.078, 14, 12);
    pleatGeo.scale(0.84, 1.12, 0.98);
    for (const s of [-1, 1]) {
      const pleat = addStencilPart(bowPivot, pleatGeo, bowPleatMat4, bowPleatOutMat, hitHeadMeshes, 5, 6);
      pleat.position.set(s * 0.125, 0, 0.052);
    }

    const knotGeo = new THREE.SphereGeometry(0.118, isLow ? 16 : 22, isLow ? 12 : 18);
    knotGeo.scale(1.04, 0.98, 1.02);
    const knot = addStencilPart(bowPivot, knotGeo, bowKnotMat, bowKnotOutMat, hitHeadMeshes, 7, 8);
    knot.position.set(0, 0, 0.074);

    const bowSpecMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.72 });
    const bowSpec1 = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 8), bowSpecMat);
    bowSpec1.scale.set(1.2, 0.72, 0.6);
    bowSpec1.position.set(-0.025, 0.042, 0.190);
    bowSpec1.renderOrder = 9;
    bowPivot.add(bowSpec1);
  }

  // 4. 头侧悬浮粉色小爱心与金色星光
  const sparklesGroup = new THREE.Group();
  head.add(sparklesGroup);
  const sp1 = createHeartMesh(0.11, KITTY_PAL.SPARKLE);
  sp1.position.set(1.12, 0.42, 0.16);
  const sp2 = createSparkleDiamondMesh(0.088);
  sp2.position.set(-1.08, -0.22, 0.20);
  sparklesGroup.add(sp1, sp2);

  // 5. 一体式圆润短臂（同 stencilRef = 1 无接缝融合躯干）
  const SHOULDER = { L: V(-0.44, 0.60, 0.14), R: V(0.44, 0.60, 0.14) };
  const REST = { L: V(-0.70, 0.44, 0.24), R: V(0.70, 0.44, 0.24) };
  const HOVER = { L: V(-0.68, 0.52, 0.44), R: V(0.68, 0.52, 0.44) };

  const armGeo = createKittyArmGeometry(isLow ? 12 : 16, isLow ? 14 : 18);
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
      elbow: V(left ? -0.52 : 0.52, 0.67, 0.8), upperArm, forearm: pivot, armLength: ARM_LEN,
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
    pawRig[side].pose(REST[side], 1.18);
  }

  const hit = new THREE.Color(KB_PAL.hit);
  const kbReveal = createKeyboardReveal(board, mouse);
  const edgePeek = createEdgePeekController({
    camera, modelRoot: pet, faceRoot: head, canvas,
    petZ: PET_Z,
    petScale: PET_SCALE,
    basePoke: 0.20,
    liftY: 0.16,
    leanZ: 0.28,
    turnY: 0.26,
    headTurn: 0.30,
    upperGripY: 0.66,
    lowerGripY: 0.44,
    shortArmGrip: true,
    gripInsetUpper: 0.14,
    gripInsetLower: 0.72,
    gripFwdZ: 0.70,
    lowerFwdZ: 0.76,
    waveOutX: 1.44,
    waveY: 1.06,
    waveZ: 0.72,
    maxReach: 0.62,
  });
  const restGoal = V(0, 0, 0);
  const themeCtrl = createThemeController({
    skinId: "hellokitty",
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
      topY: HEAD_RY + 0.04,
      eyeY: -0.02,
      frontZ: HEAD_RZ,
      scale: 1.0,
      byType: {
        // 佩戴耳机或皇冠时自动收起左耳红蝴蝶结并精准贴合，零穿模零撞车
        crown: { topY: HEAD_RY + 0.015, offsetX: 0.0, offsetZ: 0.03, rotZ: -0.05 },
        headphones: {
          topY: HEAD_RY + 0.02,
          bandRx: 0.90,
          bandY: -0.04,
          cupRx: 0.91,
          cupY: -0.02,
          z: 0.04,
        },
      },
    },
    onAccessoryChange: (hw) => {
      bowPivot.visible = !hw.hideNative;
    },
  });

  // Hello Kitty 专属三丽鸥樱花与粉心特效（严格不加呼噜鼻泡，保持优雅甜美气质）
  const ipVfx = createIpVfxController(scene, {
    motif: "sakura",
    scale: 0.98,
    snoreEnabled: false,
    palette: {
      zzzStroke: "#c93b6b",
      zzzTop: "#fff8fb",
      zzzMid: "#ffd1e3",
      zzzBot: "#ff8eb8",
      bubbleTint: "#ffc4dc",
      motifStroke: "#c93b6b",
      motifFillA: "#fff2f7",
      motifFillB: "#ff8db8",
    },
  });
  const vfxAnchor = V(0, 0, 0);
  const actGoal = V(0, 0, 0);
  const bowTargetTmp = V(0, 0, 0);

  /* ==================== 情绪与动作状态机 ==================== */
  const held = new Set();
  const heldAt = new Map();
  let lastSpace = "L";
  let mouseNow = false;
  let lastKeyAt = -1e9;
  let lastSide = "L";
  let lastTick = performance.now();
  let jolt = -1e9;

  const KITTY_ACTS = ["chin_rest", "bow_pat", "graceful_nap"];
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
    blinkAt: performance.now() + 3200,
    blinkUntil: 0,
    winkAt: performance.now() + 2100,
    winkUntil: 0,
    bowRz: -0.40,
    bowRzVel: 0,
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
    idleActDur: 6000,
    idleActNextAt: performance.now() + 5500,
    lastIdleIdx: -1,
    chinAmt: 0,
    bowPatAmt: 0,
    napAmt: 0,
    actAnimating: false,
  };

  function triggerWink(now, dur = 1150) {
    S.winkAt = now + 5400 + Math.random() * 4800;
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
      ? clamp(localTarget.x, sx - 0.30, -0.30)
      : clamp(localTarget.x, 0.30, sx + 0.30);
    out.set(
      clampedX,
      clamp(localTarget.y, 0.20, sy + 0.20),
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
    S.idleActNextAt = Math.max(S.idleActNextAt, now + 6500);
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
      S.idleActNextAt = Math.max(S.idleActNextAt, now + 6500);
      S.jumpAt = now;
      triggerWink(now, 1300);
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
      triggerWink(t, 1500);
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

    // Hello Kitty 优雅专属待机剧场：托腮甜笑 / 轻理红蝴蝶结 / 优雅趴键盘小憩
    const actDbg = state.actDebug && typeof state.actDebug.kind === "string" ? state.actDebug : null;
    const canIdleAct = !actDbg && show && !asleep && !typing && !mousing && !grabbed && !shielding && !petting && !aiWaiting && !aiCelebrating && !aiThinking && ep.amt < 0.05;
    if (actDbg) {
      S.idleActKind = actDbg.kind;
    } else if (!canIdleAct) {
      if (S.idleActKind) {
        S.idleActKind = null;
        S.idleActNextAt = t + 6000 + Math.random() * 4000;
      }
    } else {
      if (!S.idleActKind && t >= S.idleActNextAt) {
        let idx = Math.floor(Math.random() * KITTY_ACTS.length);
        if (idx === S.lastIdleIdx) idx = (idx + 1) % KITTY_ACTS.length;
        S.lastIdleIdx = idx;
        S.idleActKind = KITTY_ACTS[idx];
        S.idleActStart = t;
        S.idleActDur = S.idleActKind === "graceful_nap" ? 9600 : S.idleActKind === "chin_rest" ? 6400 : 5400;
      }
      if (S.idleActKind && t - S.idleActStart >= S.idleActDur) {
        S.idleActKind = null;
        S.idleActNextAt = t + 6500 + Math.random() * 4500;
      }
    }
    const actU = actDbg ? clamp(actDbg.u ?? 0.5, 0, 1) : (S.idleActKind ? clamp((t - S.idleActStart) / S.idleActDur, 0, 1) : 0);
    const actEnv = S.idleActKind ? smootherstep(0.0, 0.16, actU) * (1 - smootherstep(0.84, 1.0, actU)) : 0;

    const chinGoal = S.idleActKind === "chin_rest" ? actEnv : 0;
    const bowPatGoal = bowPivot.visible && S.idleActKind === "bow_pat" ? actEnv : 0;
    const napGoal = asleep ? (show && !grabbed && !shielding && ep.amt < 0.05 ? 1 : 0) : (S.idleActKind === "graceful_nap" ? actEnv : 0);
    S.chinAmt += (chinGoal - S.chinAmt) * ease(chinGoal ? 5.2 : 12);
    S.bowPatAmt += (bowPatGoal - S.bowPatAmt) * ease(bowPatGoal ? 5.8 : 12);
    S.napAmt += (napGoal - S.napAmt) * ease(napGoal ? 4.2 : 13);
    const chinW = smootherstep(0, 1, S.chinAmt);
    const bowPatW = smootherstep(0, 1, S.bowPatAmt);
    const napW = smootherstep(0, 1, S.napAmt);
    const napRestW = smootherstep(0.28, 0.85, napW);
    const kittyActSum = clamp(chinW + bowPatW + napW, 0, 1);

    if (!asleep && !shielding && !grabbed && t >= S.winkAt) {
      triggerWink(t, 1200);
    }
    const winkActive = (t < S.winkUntil || chinW > 0.45) && !asleep && !shielding && !grabbed && napRestW < 0.35;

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
      shiftTargetX = -0.88;
      shiftTargetZ = 0.14;
    } else if (hover && show) {
      shiftTargetX = clamp((pawRig[lastSide].worldX - DESK_DX) * 0.44, -0.52, 0.52);
      shiftTargetZ = 0.06;
    }
    S.shiftX += (shiftTargetX - S.shiftX) * ease(keyCount ? 14 : mousing ? 10 : 4);
    S.shiftZ += (shiftTargetZ - S.shiftZ) * ease(keyCount ? 12 : mousing ? 10 : 4);

    S.phase += dt * (asleep ? 0.95 : 1.90);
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
    const baseRootY = (state.hop || 0) * 0.24 + jumpY + patBounce + S.grab * (0.08 + Math.sin(t / 120) * 0.025) - napW * 0.055;
    pet.position.set(
      mix(S.shiftX, ep.rootX, ep.amt),
      mix(baseRootY, ep.rootY + jumpY * 0.45, ep.amt),
      PET_Z + (S.shiftZ + napW * 0.06) * (1 - ep.amt),
    );
    pet.rotation.set(
      0,
      mix(state.previewYaw || 0, ep.rootRotY, ep.amt),
      mix(0, ep.rootRotZ, ep.amt),
    );

    const lookUpLift = follow && pdy < -0.50 ? -0.10 * smooth(-0.50, -3.0, pdy) * (1 - S.shield) : 0;
    const leanTargetX = (keyCount > 0 && show ? 0.08 : mousing && !lookUpLift ? 0.11 : rhythmActive ? 0.03 + rhythmBeat * 0.04 : 0) + lookUpLift + (asleep ? 0.02 : 0) + chinW * 0.05 + napW * 0.14;
    const leanTargetY = (keyCount > 0 && show
      ? clamp((keySumX / keyCount - S.shiftX) * 0.20, -0.20, 0.20)
      : peeking ? peekDir * (0.14 + rhythmBeat * 0.05)
      : follow ? Math.tanh(pdx * 0.25) * 0.08 : mousing ? -0.06 : 0) * (1 - ep.amt) * (1 - kittyActSum * 0.75);
    const strikeRock = keyCount > 0 && show && t - lastKeyAt < 180 ? (lastSide === "L" ? -1 : 1) * 0.05 : rhythmActive ? rhythmSide * rhythmBeat * 0.042 : 0;
    const leanTargetZ = (clamp(-S.shiftX * 0.05, -0.05, 0.05) + (mousing && !keyCount ? 0.09 : 0) + strikeRock + (state.sway || 0) * 0.08 - chinW * 0.03 + bowPatW * 0.03 + napW * 0.04) * (1 - ep.amt * 0.72);
    upper.rotation.x += (leanTargetX - upper.rotation.x) * ease(11);
    upper.rotation.y += (leanTargetY - upper.rotation.y) * ease(10);
    upper.rotation.z += (leanTargetZ - upper.rotation.z) * ease(10);

    for (let i = 0; i < footNodes.length; i++) {
      const f = footNodes[i];
      const kick = S.grab * Math.sin(t / 110 + i * Math.PI) * 0.04 + jumpY * 0.04;
      f.grp.position.x = f.side * (0.21 - (chinW + bowPatW + napW) * 0.018);
      f.grp.position.y = f.baseY + kick;
      const isOuter = f.side === ep.outDir;
      const targetRz = ep.amt * (isOuter ? ep.outDir * ep.legSwing : -ep.outDir * 0.05);
      f.grp.rotation.z += (targetRz - f.grp.rotation.z) * ease(12);
    }

    const tailWag =
      S.grab * Math.sin(t / 85) * 0.45 +
      S.pet * Math.sin(t / 190) * 0.35 +
      (aiCelebrating ? Math.sin(t / 70) * 0.55 : 0) +
      (typing ? Math.sin(t / 130) * 0.16 : Math.sin(t / 680) * 0.08);
    tailGroup.rotation.y = tailWag;

    const petSide = state.petSide || -1;
    let turnT = 0;
    let nodT = BASE_HEAD_PITCH;
    let tiltT = 0;
    if (asleep) {
      nodT = -0.06;
      tiltT = 0.09;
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
      turnT = 0.06;
      nodT = BASE_HEAD_PITCH - 0.04;
      tiltT = -0.08;
    } else if (mousing) {
      turnT = -0.14;
      nodT = -0.14;
    } else {
      turnT = Math.sin(t / 2500) * 0.05;
      tiltT = Math.sin(t / 3200) * 0.025;
    }
    if (kittyActSum > 0.01 && !grabbed && !shielding && !petting && !aiCelebrating && ep.amt < 0.08) {
      const kNorm = 1 / Math.max(chinW + bowPatW + napW, 1e-4);
      const actTurn = (0.08 * chinW - 0.08 * bowPatW + 0.05 * napW) * kNorm;
      const actNod = ((BASE_HEAD_PITCH - 0.03) * chinW + (BASE_HEAD_PITCH - 0.04) * bowPatW + (BASE_HEAD_PITCH + 0.14) * napW) * kNorm;
      const actTilt = ((-0.15 + Math.sin(t / 820) * 0.03) * chinW + (0.12 + Math.sin(t / 460) * 0.03) * bowPatW + 0.18 * napW) * kNorm;
      turnT = mix(turnT, actTurn, kittyActSum);
      nodT = mix(nodT, actNod, kittyActSum);
      tiltT = mix(tiltT, actTilt, kittyActSum);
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
      tiltT = mix(tiltT, -0.11 + Math.sin(t / 2100) * 0.02, S.aiThinkAmt);
    }

    const shieldHead = shielding || S.shield > 0.08;
    S.turn += (turnT - S.turn) * ease(shieldHead ? 15 : 7.5);
    S.nod += (nodT - S.nod) * ease(shieldHead ? 16 : 8.5);
    S.tilt += (tiltT + (state.earKick || 0) * 0.05 - S.tilt) * ease(shieldHead ? 13 : 5.5);
    head.position.set(0, 1.20 - napRestW * 0.06, 0.03 + napRestW * 0.05);
    head.rotation.set(S.nod, S.turn, S.tilt);

    const bowPatPulse = bowPatW * Math.sin(actU * Math.PI * 6) * 0.14;
    const bowBounce =
      (typing ? Math.sin(t / 100) * 0.06 : rhythmBeat > 0.02 ? rhythmBeat * 0.12 * rhythmSide : Math.sin(t / 920) * 0.02) +
      (aiCelebrating || petting ? Math.sin(t / 95) * 0.11 : 0) +
      bowPatPulse +
      (jumpY > 0.02 ? 0.10 : 0) -
      S.tilt * 0.25;
    [S.bowRz, S.bowRzVel] = damp(S.bowRz, S.bowRzVel, -0.40 + bowBounce, 11, dt);
    bowPivot.rotation.z = S.bowRz;

    const spBoost = winkActive || aiCelebrating || petting || chinW > 0.2 || bowPatW > 0.2 ? 1.0 : 0.44;
    const spPulse1 = 0.72 + 0.28 * Math.sin(t / 280);
    const spPulse2 = 0.72 + 0.28 * Math.cos(t / 320);
    sp1.scale.setScalar(spPulse1 * (winkActive || aiCelebrating || chinW > 0.2 ? 1.25 : 0.88));
    sp2.scale.setScalar(spPulse2 * (winkActive || aiCelebrating || bowPatW > 0.2 ? 1.15 : 0.78));
    const spQuiet = clamp(1 - Math.max(sleep, napRestW * 0.85), 0, 1);
    sp1.material.opacity = spBoost * (0.55 + 0.42 * spPulse1) * spQuiet;
    sp2.material.opacity = spBoost * (0.45 + 0.42 * spPulse2) * spQuiet;

    if (t > S.blinkAt) {
      S.blinkUntil = t + 135;
      S.blinkAt = t + 2700 + Math.random() * 2900;
    }
    const blinking = t < S.blinkUntil && !grabbed && !winkActive && napRestW < 0.35;
    const lidT = Math.max(sleep, napRestW, state.close || 0, S.shield, blinking ? 1 : 0);
    S.lid += (lidT - S.lid) * ease(22);

    const happyEye = petting || aiCelebrating || bowPatW > 0.45;
    const winkR = (winkActive || aiWaiting) && !happyEye;
    const gx = follow ? clamp(Math.tanh(pdx * 0.35) * 0.020, -0.020, 0.020) : looking ? (lastSide === "L" ? -0.012 : 0.012) : 0;
    const gy = follow ? clamp(-Math.tanh(pdy * 0.45) * 0.022, -0.022, 0.022) : looking ? -0.010 : 0;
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
        e.hi1.position.set(0.014 + S.gazeX * 0.45, 0.028 + S.gazeY * 0.45, 0.032);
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
            goal.set(s * 0.84, 0.84 + Math.sin(t / 78 + s) * 0.09, 0.24);
            p.pos.lerp(goal, ease(16));
          } else if (!show && ep.amt > 0.02) {
            ep.getPawTarget(side, upper, SHOULDER[side], goal);
            if (ep.amt < 0.995) {
              restGoal.copy(REST[side]);
              goal.lerpVectors(restGoal, goal, ep.amt);
            }
            p.pos.lerp(goal, ease(14));
          } else if (side === "R" && S.waveAmt > 0.05) {
            goal.set(0.84 + Math.sin(t / 72) * 0.12, 0.84 + Math.cos(t / 72) * 0.06, 0.24);
            p.pos.lerp(goal, ease(18));
          } else if (side === "R" && S.aiThinkAmt > 0.02 && !hover) {
            // 托腮思考安全位：右小白爪轻托右下颊外侧前方（清晰可见且零穿脸）
            goal.copy(REST[side]).lerp(actGoal.set(0.58, 0.98 + Math.sin(t / 1400) * 0.014, 0.62), S.aiThinkAmt);
            p.pos.lerp(goal, ease(12));
          } else if (hover) {
            goal.copy(HOVER[side]);
            if (otherActive) {
              goal.y += 0.09;
              goal.x += sSign * 0.05;
            }
            p.pos.lerp(goal, ease(18));
          } else if (follow && pdy < -0.5 && kittyActSum < 0.05) {
            const s = side === "L" ? -1 : 1;
            goal.set(s * 0.84, 0.56, 0.24);
            p.pos.lerp(goal, ease(10));
          } else {
            goal.copy(REST[side]);
            if (rhythmActive) {
              goal.y += rhythmBeat * 0.065;
              goal.z += 0.05;
            }
            if (kittyActSum > 0.01) {
              const s = side === "L" ? -1 : 1;
              // 1. 托腮甜笑：双小白爪轻托双颊下方外侧（清晰可见又不穿脸）
              const chX = s * 0.50;
              const chY = 1.02 + Math.sin(t / 680 + s) * 0.016;
              const chZ = 0.60;
              // 2. 轻理红蝴蝶结：右爪沿右颊外侧前上方优雅抬起轻拍红蝴蝶结，左爪端庄轻放胸前
              let bpX = -0.34;
              let bpY = 0.46 + breath * 0.01;
              let bpZ = 0.46;
              if (side === "R") {
                bpX = 0.94 + Math.cos(actU * Math.PI * 6) * 0.03;
                bpY = 1.18 + Math.sin(actU * Math.PI * 6) * 0.06;
                bpZ = 0.68;
              }
              // 3. 优雅趴键盘小憩：双爪整齐交叠垫于键盘边缘
              const npX = s * 0.22;
              const npY = 0.42 + breath * 0.012;
              const npZ = 0.60;
              const kNorm = 1 / Math.max(chinW + bowPatW + napW, 1e-4);
              actGoal.set(
                (chX * chinW + bpX * bowPatW + npX * napW) * kNorm,
                (chY * chinW + bpY * bowPatW + npY * napW) * kNorm,
                (chZ * chinW + bpZ * bowPatW + npZ * napW) * kNorm,
              );
              goal.lerp(actGoal, kittyActSum);
            }
            p.pos.lerp(goal, ease(9));
          }
        }
      }

      const armStretch = Math.max(mix(1.18, 1.72, ep.amt), mix(1.18, 2.15, bowPatW), mix(1.18, 1.92, chinW), mix(1.18, 1.75, side === "R" ? S.aiThinkAmt : 0));
      p.pose(p.pos, armStretch, S.shield);
    }

    // 樱花与粉心 / 柔粉 Zzz 特效更新（严格零呼噜鼻泡，外圈环绕绝不遮挡蝴蝶结与猫耳）
    const fxBlocked = grabbed || shielding || typing || mousing || ep.amt > 0.12;
    const kittySleepFx = fxBlocked ? 0 : (asleep ? 1 : napRestW);
    const kittyMoodFx = fxBlocked || asleep || napRestW > 0.25 ? 0 : clamp(chinW + bowPatW + (petting ? 0.85 : 0) + (aiCelebrating ? 0.95 : 0), 0, 1);
    const kittyThinkFx = fxBlocked || asleep || napRestW > 0.25 ? 0 : S.aiThinkAmt;
    head.getWorldPosition(vfxAnchor);
    const vfxRes = ipVfx.update({
      anchor: vfxAnchor,
      sleepAmt: kittySleepFx,
      snoreAmt: 0,
      moodAmt: kittyMoodFx,
      thinkAmt: kittyThinkFx,
      offsetX: 0.84,
      offsetY: 0.52,
      haloX: 1.14,
      haloY: 0.34,
      driftX: 0.42,
      driftY: 0.56,
      t,
      phase: S.phase,
      dt,
    });
    const actDelta = Math.abs(chinGoal - S.chinAmt) > 0.01 || Math.abs(bowPatGoal - S.bowPatAmt) > 0.01 || Math.abs(napGoal - S.napAmt) > 0.01 || Math.abs((aiThinking ? 1 : 0) - S.aiThinkAmt) > 0.01;
    S.actAnimating = actDelta || S.aiThinkAmt > 0.02 || S.idleActKind === "chin_rest" || S.idleActKind === "bow_pat" || (S.idleActKind === "graceful_nap" && (actU < 0.20 || actU > 0.80)) || vfxRes.animating;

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
    id: "hellokitty",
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
      id: "hellokitty",
      tier: curTier,
      dpr: renderer.getPixelRatio(),
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      textures: renderer.info.memory.textures,
    }),
  };
}
