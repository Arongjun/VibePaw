// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 皮肤「乌萨奇」(Usagi)：与乌萨奇 17 状态动态鼠标指针同 IP 配套的 3D 桌面键盘宠。
 *
 * 视觉与结构精修：
 * - 全身模板缓冲（stencilRef = 1）一体赛璐珞描边：头、颈、躯干、手、脚、耳根内部零黑线接缝，
 *   只保留干净利落的深咖外轮廓线；
 * - 立体毛绒手办三阶配色（奶黄主色 × 暖金柔影 × 轻盈轮廓高光），面部两侧原位 3D 渐变蜜桃腮红；
 * - 原版吉伊卡哇大丸耳与头身比：头圆颊润、圆润胶囊顶双兔耳（弹簧物理弯折与抖耳）、
 *   立体 3D 拱形短眉 + 圆亮高光眼（支持右眼 '<' YAHA 眨眼 / 开心 '^ ^' / 睡眠 'u u'）+ ω 嘴与珊瑚粉张口，
 *   绝无犬系大黑鼻点与苦瓜长眉；
 * - 短胖软萌弧形手臂 + 全身顺势左右平移前倾敲键与摸鼠标，彻底告别细长面条手。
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

/* ==================== 同 IP 奶黄 × 蜜桃粉 × 天蓝配色 ==================== */
const USAGI_PAL = {
  FUR: 0xfff4c9,
  FUR_SHADE: 0xfae7b0,
  FUR_BOUNCE: 0xfff7dc,
  EAR_INNER: 0xfbc2c8,
  INK: 0x382419,
  EYE_INK: 0x221611,
  BLUSH: 0xf9a9b7,
  MOUTH_DARK: 0x4a2520,
  MOUTH_PINK: 0xf5929a,
  TAIL: 0xfffcf0,
  SPARKLE: 0xf29990,
};

const KB_PAL = {
  board: "#5e3a26",
  deck: "#8ec6ea",
  key: "#fffbf0",
  mod: "#fbcac4",
  accent: "#fed564",
  hit: "#ff9b8a",
};

const MOUSE_RIM = 0x382419;

const UNIT = 0.188;
const Z0 = 0.28;
const DESK_DX = 0.26;
const KEY_TOP = 0.11;

const PET_SCALE = 1.02;
const PET_Z = -0.20;

const HEAD_RX = 0.86;
const HEAD_RY = 0.63;
const HEAD_RZ = 0.68;

const BASE_HEAD_PITCH = -0.22;
const ARM_LEN = 0.38;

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
  g.fillStyle = "#4a2b18";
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

/* ==================== 立体手办毛绒着色 & 模板无接缝描边 ==================== */

function applyStencilFill(mat, ref = 1) {
  mat.stencilWrite = true;
  mat.stencilRef = ref;
  mat.stencilFunc = THREE.AlwaysStencilFunc;
  mat.stencilZPass = THREE.ReplaceStencilOp;
  return mat;
}

function createStencilOutlineMaterial(thickness = 0.027, colorHex = USAGI_PAL.INK) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: 1,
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

function createUsagiFurMaterial(baseHex = USAGI_PAL.FUR, shadeHex = USAGI_PAL.FUR_SHADE, bounceHex = USAGI_PAL.FUR_BOUNCE) {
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
        vec3 col = mix(uShade, uBase, litBand * 0.85 + 0.15);
        col = mix(uBounce, col, smoothstep(-0.92, -0.45, ndl) * 0.35 + 0.65);
        float rim = pow(1.0 - max(dot(n, v), 0.0), 2.8) * smoothstep(-0.1, 0.6, n.y);
        col = mix(col, vec3(1.0, 0.992, 0.95), rim * 0.12 * bounceBand);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }));
}

function createUsagiArmMaterial() {
  return applyStencilFill(new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: new THREE.Color(USAGI_PAL.FUR) },
      uShade: { value: new THREE.Color(USAGI_PAL.FUR_SHADE) },
      uBounce: { value: new THREE.Color(USAGI_PAL.FUR_BOUNCE) },
      uInk: { value: new THREE.Color(USAGI_PAL.INK) },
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
        vec3 col = mix(uShade, uBase, litBand * 0.85 + 0.15);
        col = mix(uBounce, col, smoothstep(-0.92, -0.45, ndl) * 0.35 + 0.65);
        float tipShade = smoothstep(0.35, 0.85, vArmT);
        col = mix(col, uShade, tipShade * 0.22 * (1.0 - smoothstep(-0.1, 0.45, n.y)));
        float ndv = max(dot(n, v), 0.0);
        float rim = pow(1.0 - ndv, 2.8) * smoothstep(-0.1, 0.6, n.y);
        col = mix(col, vec3(1.0, 0.992, 0.95), rim * 0.12 * bounceBand);
        float pawEdge = smoothstep(0.42, 0.75, vArmT) * smoothstep(0.50, 0.16, ndv) * (1.0 - uCover);
        col = mix(col, uInk, pawEdge * 0.88);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }));
}

function createUsagiHeadFurMaterial() {
  return applyStencilFill(new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: new THREE.Color(USAGI_PAL.FUR) },
      uShade: { value: new THREE.Color(USAGI_PAL.FUR_SHADE) },
      uBounce: { value: new THREE.Color(USAGI_PAL.FUR_BOUNCE) },
      uBlush: { value: new THREE.Color(USAGI_PAL.BLUSH) },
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
        vec3 col = mix(uShade, uBase, litBand * 0.85 + 0.15);
        col = mix(uBounce, col, smoothstep(-0.92, -0.45, ndl) * 0.35 + 0.65);
        float rim = pow(1.0 - max(dot(n, v), 0.0), 2.8) * smoothstep(-0.1, 0.6, n.y);
        col = mix(col, vec3(1.0, 0.992, 0.95), rim * 0.12);

        // 原位 3D 清晰柔粉椭圆形腮红，跟随转头真实贴合曲面
        if (vLocalPos.z > 0.28) {
          vec2 bpL = (vLocalPos.xy - vec2(-0.46, -0.025)) / vec2(0.145, 0.085);
          vec2 bpR = (vLocalPos.xy - vec2(0.46, -0.025)) / vec2(0.145, 0.085);
          float d = min(length(bpL), length(bpR));
          float blush = smoothstep(1.12, 0.72, d) * smoothstep(0.28, 0.44, vLocalPos.z);
          col = mix(col, uBlush, blush * 0.88);
        }

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }));
}

/* ==================== 麻薯头与立体 3D 五官建模 ==================== */

function evalMochiHeadPoint(ux, uy, uz) {
  const p = 2.12;
  const q = mix(2.04, 2.34, smooth(0.15, -0.45, uy));
  const hz = (Math.abs(ux) ** p + Math.abs(uz) ** p) ** (1 / p);
  const s = (hz ** q + Math.abs(uy) ** q) ** (-1 / q);
  let x = ux * s * HEAD_RX;
  let y = uy * s * HEAD_RY;
  let z = uz * s * HEAD_RZ;

  // 下半双颊微微饱满外鼓，符合吉伊卡哇麻薯脸蛋特征
  const cheek = Math.exp(-(((Math.abs(ux) - 0.62) / 0.34) ** 2 + ((uy + 0.22) / 0.36) ** 2)) * smooth(-0.15, 0.35, uz);
  x += Math.sign(ux) * 0.045 * cheek;
  z += 0.025 * cheek;

  if (uy > 0.58) {
    y -= 0.016 * smooth(0.58, 1.0, uy);
  }
  return [x, y, z];
}

function createMochiHeadGeometry(wSeg = 52, hSeg = 38) {
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    const len = Math.hypot(ux, uy, uz) || 1;
    const [x, y, z] = evalMochiHeadPoint(ux / len, uy / len, uz / len);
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
  const [hx, hy, hz] = evalMochiHeadPoint(ux, uy, uz);
  return {
    pos: V(hx + ux * lift, hy + uy * lift, hz + uz * lift),
    normal: V(ux, uy, uz).normalize(),
  };
}

function makeHeadSurfaceTube(coords, radius = 0.013, mat, tubularSegments = 14, radialSegments = 8, withCaps = true) {
  const pts = coords.map(([yaw, pitch, lift = 0.014]) => headSurfaceInfo(yaw, pitch, lift).pos);
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false);
  const grp = new THREE.Group();
  const body = new THREE.Mesh(geo, mat);
  body.renderOrder = 3;
  grp.add(body);
  if (withCaps) {
    const capGeo = new THREE.SphereGeometry(radius, radialSegments, radialSegments);
    const c0 = new THREE.Mesh(capGeo, mat);
    c0.position.copy(pts[0]);
    c0.renderOrder = 3;
    const c1 = new THREE.Mesh(capGeo, mat);
    c1.position.copy(pts[pts.length - 1]);
    c1.renderOrder = 3;
    grp.add(c0, c1);
  }
  return grp;
}

/* ==================== 柔顺微锥吉伊卡哇圆顶长兔耳 ==================== */

function createUsagiEarGeometry(nu = 24, nv = 28) {
  const pos = new Float32Array((nu + 1) * (nv + 1) * 3);
  const index = [];
  let ptr = 0;

  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    let y;
    let rx;
    let rz;
    if (v < 0.08) {
      const a = (v / 0.08) * (Math.PI / 2);
      y = 0.05 * (1 - Math.cos(a));
      const rs = Math.max(0.01, Math.sin(a));
      rx = 0.120 * rs;
      rz = 0.075 * rs;
    } else if (v <= 0.80) {
      const s = (v - 0.08) / 0.72;
      y = 0.05 + s * 0.63;
      rx = mix(0.128, 0.092, Math.pow(s, 1.15)) + 0.010 * Math.sin(s * Math.PI);
      rz = rx * 0.62;
    } else {
      const alpha = ((v - 0.80) / 0.20) * (Math.PI / 2);
      const rc = Math.max(0.001, Math.cos(alpha));
      y = 0.68 + 0.10 * Math.sin(alpha);
      rx = 0.092 * rc;
      rz = 0.057 * rc;
    }
    for (let i = 0; i <= nu; i++) {
      const a = (i / nu) * Math.PI * 2;
      pos[ptr++] = Math.cos(a) * rx;
      pos[ptr++] = y;
      pos[ptr++] = -Math.sin(a) * rz;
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

const EAR_BEND_GLSL = `
  uniform float uBend;
  uniform float uSide;
  vec3 bendEarPos(vec3 p) {
    float kappa = uBend * uSide * 1.15;
    if (abs(kappa) < 0.002) return p;
    float s = p.y;
    float th = kappa * s;
    float R = 1.0 / kappa;
    float cx = R * (1.0 - cos(th));
    float cy = R * sin(th);
    float nx = cos(th);
    float ny = -sin(th);
    return vec3(cx + p.x * nx, cy + p.x * ny, p.z);
  }
`;

function createUsagiEarMaterial(side) {
  return applyStencilFill(new THREE.ShaderMaterial({
    uniforms: {
      uFur: { value: new THREE.Color(USAGI_PAL.FUR) },
      uFurShade: { value: new THREE.Color(USAGI_PAL.FUR_SHADE) },
      uInner: { value: new THREE.Color(USAGI_PAL.EAR_INNER) },
      uLightDir: { value: new THREE.Vector3(0.24, 0.72, 0.65).normalize() },
      uBend: { value: 0 },
      uSide: { value: side },
    },
    vertexShader: `
      varying vec3 vLocal;
      varying vec3 vNormalView;
      ${EAR_BEND_GLSL}
      void main() {
        vLocal = position;
        vec3 bp = bendEarPos(position);
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(bp, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uFur;
      uniform vec3 uFurShade;
      uniform vec3 uInner;
      uniform vec3 uLightDir;
      varying vec3 vLocal;
      varying vec3 vNormalView;
      void main() {
        float ndl = dot(normalize(vNormalView), normalize(uLightDir));
        vec3 furCol = mix(uFurShade, uFur, smoothstep(-0.35, 0.25, ndl) * 0.85 + 0.15);
        float t = clamp(vLocal.y / 0.78, 0.0, 1.0);
        // 顺着耳廓微收窄的粉嫩内耳，底部与顶部呈柔圆弧
        float innerMask = (t >= 0.14 && t <= 0.86) ? 1.0 : 0.0;
        float nt = (t - 0.50) / 0.35;
        float rx = mix(0.068, 0.042, clamp(t, 0.0, 1.0));
        float dInner = 1.0 - length(vec2(vLocal.x / max(rx, 0.01), nt));
        float front = smoothstep(0.012, 0.042, vLocal.z);
        float w = fwidth(dInner) + 0.025;
        float m = smoothstep(-w, w, dInner) * front * innerMask;
        vec3 col = mix(furCol, uInner, m);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }));
}

function createUsagiEarOutlineMaterial(side, thickness = 0.025) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
    uniforms: {
      uColor: { value: new THREE.Color(USAGI_PAL.INK) },
      uThickness: { value: thickness },
      uBend: { value: 0 },
      uSide: { value: side },
    },
    vertexShader: `
      uniform float uThickness;
      ${EAR_BEND_GLSL}
      void main() {
        vec3 p = position + normalize(normal) * uThickness;
        float t = clamp(position.y / 0.78, 0.0, 1.0);
        p = mix(position, p, smoothstep(0.02, 0.12, t));
        vec3 bp = bendEarPos(p);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(bp, 1.0);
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

/* ==================== 一体式软萌玩偶短手几何（无肩部黑线刮痕） ==================== */

function createUsagiArmGeometry(nu = 16, nv = 18) {
  const pos = new Float32Array((nu + 1) * (nv + 1) * 3);
  const armT = new Float32Array((nu + 1) * (nv + 1));
  const index = [];
  let ptr = 0;

  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    armT.fill(v, j * (nu + 1), (j + 1) * (nu + 1));
    let y;
    let r;
    if (v < 0.15) {
      const a = (v / 0.15) * (Math.PI / 2);
      y = 0.06 * (1 - Math.cos(a));
      r = 0.125 * Math.max(0.01, Math.sin(a));
    } else if (v <= 0.74) {
      const s = (v - 0.15) / 0.59;
      y = 0.06 + s * 0.22;
      r = mix(0.125, 0.100, s);
    } else {
      const alpha = ((v - 0.74) / 0.26) * (Math.PI / 2);
      y = 0.28 + 0.10 * Math.sin(alpha);
      r = 0.100 * Math.max(0.001, Math.cos(alpha));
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

function createSparkleDiamondMesh(size = 0.13) {
  const shape = new THREE.Shape();
  const r = size;
  shape.moveTo(0, r * 1.55);
  shape.quadraticCurveTo(r * 0.14, r * 0.14, r, 0);
  shape.quadraticCurveTo(r * 0.14, -r * 0.14, 0, -r * 1.55);
  shape.quadraticCurveTo(-r * 0.14, -r * 0.14, -r, 0);
  shape.quadraticCurveTo(-r * 0.14, r * 0.14, 0, r * 1.55);
  const geo = new THREE.ShapeGeometry(shape, 6);
  const mat = new THREE.MeshBasicMaterial({
    color: USAGI_PAL.SPARKLE,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 3;
  return mesh;
}

/* ==================== 3D 乌萨奇键盘宠主入口 ==================== */

export function createUsagiLive(canvas) {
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
    console.warn("live3d-usagi unavailable", err);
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

  /* ---------- 乌萨奇同 IP 键鼠桌搭（renderOrder = 0） ---------- */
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
    skirt: "#8ec6ea",
    palm: "#fff0ba",
    button: "#fffbf0",
    seam: "#7a5036",
    ao: "#d9b060",
    bezel: "#5e3a26",
    channel: "#3b2316",
    wheel: KB_PAL.accent,
    wheelRing: "#d89d22",
    hit: KB_PAL.hit,
    emblem: "usagi",
  });
  const mouse = mouseRig.group;
  const wheel = mouseRig.wheel;
  scene.add(mouse);

  /* ==================== 乌萨奇 3D 一体式卡通骨架（stencilRef = 1 无内部黑线） ==================== */
  const pet = new THREE.Group();
  pet.position.set(0, 0, PET_Z);
  pet.scale.setScalar(PET_SCALE);
  scene.add(pet);

  const upper = new THREE.Group();
  pet.add(upper);

  const furMat = createUsagiFurMaterial(USAGI_PAL.FUR, USAGI_PAL.FUR_SHADE, USAGI_PAL.FUR_BOUNCE);
  const armFurMat = createUsagiArmMaterial();
  const headFurMat = createUsagiHeadFurMaterial();
  const tailFurMat = createUsagiFurMaterial(USAGI_PAL.TAIL, USAGI_PAL.FUR, USAGI_PAL.TAIL);
  const outMat = createStencilOutlineMaterial(0.026, USAGI_PAL.INK);
  const outLimbMat = createStencilOutlineMaterial(0.023, USAGI_PAL.INK);
  const armOutline = createPlushArmOutline(outLimbMat, armFurMat, addStencilPart);

  const hitHeadMeshes = [];
  const hitBodyMeshes = [];

  function addStencilPart(parent, geo, mat, outlineMat, targetList = null) {
    const grp = new THREE.Group();
    const fill = new THREE.Mesh(geo, mat);
    fill.renderOrder = 1;
    const out = new THREE.Mesh(geo, outlineMat);
    out.renderOrder = 2;
    grp.add(fill, out);
    parent.add(grp);
    if (targetList) targetList.push(fill);
    return grp;
  }

  // 1. 紧凑圆润 1:1 吉伊卡哇大团子身材 + 小巧精悍脚丫
  const torso = new THREE.Group();
  torso.position.set(0, 0.56, 0.0);
  upper.add(torso);

  const bodyGeo = new THREE.SphereGeometry(1, isLow ? 26 : 36, isLow ? 20 : 28);
  {
    const bp = bodyGeo.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const ux = bp.getX(i);
      const uy = bp.getY(i);
      const uz = bp.getZ(i);
      const waist = mix(1.06, 0.94, smooth(-0.35, 0.85, uy));
      bp.setXYZ(i, ux * 0.72 * waist, uy * 0.54, uz * 0.56 * waist);
    }
    bp.needsUpdate = true;
    bodyGeo.computeVertexNormals();
  }
  addStencilPart(torso, bodyGeo, furMat, outMat, hitBodyMeshes);

  // 宽厚脖颈一体桥接球（同享 stencilRef = 1，彻底融化头与肚子的边界黑线）
  const neckBridgeGeo = new THREE.SphereGeometry(0.64, isLow ? 16 : 22, isLow ? 12 : 16);
  neckBridgeGeo.scale(1.06, 0.52, 0.82);
  const neckBridge = new THREE.Mesh(neckBridgeGeo, furMat);
  neckBridge.position.set(0, 0.88, 0.01);
  neckBridge.renderOrder = 1;
  upper.add(neckBridge);

  // 两只小巧俏皮圆脚丫
  const footGeo = new THREE.SphereGeometry(1, isLow ? 12 : 18, isLow ? 10 : 14);
  footGeo.scale(0.115, 0.09, 0.14);
  const footNodes = [];
  for (const s of [-1, 1]) {
    const foot = addStencilPart(torso, footGeo, furMat, outLimbMat, hitBodyMeshes);
    foot.position.set(s * 0.20, -0.49, 0.14);
    foot.rotation.y = s * 0.18;
    footNodes.push({ side: s, grp: foot, baseY: -0.49 });
  }

  // 蓬松圆兔尾
  const tailGroup = new THREE.Group();
  tailGroup.position.set(0, 0.30, -0.50);
  upper.add(tailGroup);
  const tailGeo = new THREE.SphereGeometry(0.19, isLow ? 14 : 20, isLow ? 10 : 16);
  addStencilPart(tailGroup, tailGeo, tailFurMat, outLimbMat, hitBodyMeshes);

  // 2. 麻薯宽圆头 + 高位五官（彻底消除大光头额头感）
  const head = new THREE.Group();
  head.position.set(0, 1.14, 0.02);
  head.rotation.set(BASE_HEAD_PITCH, 0, 0);
  upper.add(head);

  const headGeo = createMochiHeadGeometry(isLow ? 34 : 52, isLow ? 26 : 38);
  addStencilPart(head, headGeo, headFurMat, outMat, hitHeadMeshes);

  const inkFaceMat = new THREE.MeshBasicMaterial({ color: USAGI_PAL.INK });
  const eyeInkMat = new THREE.MeshBasicMaterial({ color: USAGI_PAL.EYE_INK });
  const whiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const mouthDarkMat = new THREE.MeshBasicMaterial({ color: USAGI_PAL.MOUTH_DARK });
  const mouthPinkMat = new THREE.MeshBasicMaterial({ color: USAGI_PAL.MOUTH_PINK });

  // 2.1 高位宽优雅长拱眉（贴合头顶圆弧，留出可爱紧凑额头比例）
  const browRig = [];
  for (const side of [-1, 1]) {
    const browPts = [
      [side * 0.16, 0.36, 0.014],
      [side * 0.31, 0.40, 0.014],
      [side * 0.46, 0.30, 0.014],
      [side * 0.54, 0.15, 0.014],
    ];
    const browGrp = makeHeadSurfaceTube(browPts, 0.012, inkFaceMat, 12, 6);
    head.add(browGrp);
    browRig.push({ side, grp: browGrp, baseRotZ: 0 });
  }

  // 2.2 漆黑晶亮大眼（中位居中 + 底部小月牙反光）
  const eyeRig = [];
  const lookVec = V(0, 0, 0);
  for (const side of [-1, 1]) {
    const fs = side;
    const anchor = headSurfaceInfo(fs * 0.28, 0.075, 0.008);
    const socket = new THREE.Group();
    socket.position.copy(anchor.pos);
    lookVec.copy(anchor.pos).add(anchor.normal);
    socket.lookAt(lookVec);
    head.add(socket);

    const openGrp = new THREE.Group();
    const eyeDome = new THREE.Mesh(new THREE.SphereGeometry(1, isLow ? 14 : 20, isLow ? 12 : 16), eyeInkMat);
    eyeDome.scale.set(0.084, 0.092, 0.042);
    eyeDome.renderOrder = 3;
    const hi1 = new THREE.Mesh(new THREE.SphereGeometry(0.029, 10, 8), whiteMat);
    hi1.scale.set(1.08, 0.92, 0.55);
    hi1.position.set(-0.012, 0.029, 0.037);
    hi1.renderOrder = 3;
    const hi2 = new THREE.Mesh(new THREE.SphereGeometry(0.015, 10, 6), whiteMat);
    hi2.scale.set(1.65, 0.55, 0.50);
    hi2.position.set(0.0, -0.042, 0.036);
    hi2.renderOrder = 3;
    openGrp.add(eyeDome, hi1, hi2);
    socket.add(openGrp);

    // 开心 '^' 弯弯眼
    const happyGrp = makeHeadSurfaceTube(
      [[fs * 0.28 - 0.092, 0.045, 0.014], [fs * 0.28, 0.118, 0.015], [fs * 0.28 + 0.092, 0.045, 0.014]],
      0.0145,
      inkFaceMat,
      10,
      6,
    );
    happyGrp.visible = false;
    head.add(happyGrp);

    // 睡眠 / 眨眼 'u' 弧线
    const shutGrp = makeHeadSurfaceTube(
      [[fs * 0.28 - 0.088, 0.085, 0.014], [fs * 0.28, 0.040, 0.015], [fs * 0.28 + 0.088, 0.085, 0.014]],
      0.0135,
      inkFaceMat,
      10,
      6,
    );
    shutGrp.visible = false;
    head.add(shutGrp);

    // 右眼招牌 '<' YAHA 眨眼
    let winkGrp = null;
    if (side > 0) {
      winkGrp = new THREE.Group();
      const topStroke = makeHeadSurfaceTube(
        [[fs * 0.28 + 0.09, 0.122, 0.015], [fs * 0.28 - 0.07, 0.075, 0.016]],
        0.0145,
        inkFaceMat,
        6,
        6,
      );
      const botStroke = makeHeadSurfaceTube(
        [[fs * 0.28 - 0.07, 0.075, 0.016], [fs * 0.28 + 0.09, 0.028, 0.015]],
        0.0145,
        inkFaceMat,
        6,
        6,
      );
      winkGrp.add(topStroke, botStroke);
      winkGrp.visible = false;
      head.add(winkGrp);
    }

    eyeRig.push({ side, socket, openGrp, hi1, hi2, happyGrp, shutGrp, winkGrp });
  }

  // 2.3 清晰醒目的腮红四斜杠 ////
  for (const side of [-1, 1]) {
    const cy = side * 0.56;
    for (const k of [-1.5, -0.5, 0.5, 1.5]) {
      const oy = cy + k * 0.042;
      const stroke = makeHeadSurfaceTube(
        [[oy - 0.016, -0.075, 0.013], [oy + 0.020, -0.012, 0.013]],
        0.0105,
        inkFaceMat,
        4,
        5,
        false,
      );
      head.add(stroke);
    }
  }

  // 2.4 经典紧凑 ω 猫嘴 + 层次感珊瑚粉小嘴
  const omegaLeft = makeHeadSurfaceTube(
    [[-0.115, -0.015, 0.015], [-0.055, -0.068, 0.016], [0.0, -0.008, 0.016]],
    0.0135,
    inkFaceMat,
    10,
    6,
  );
  const omegaRight = makeHeadSurfaceTube(
    [[0.0, -0.008, 0.016], [0.055, -0.068, 0.016], [0.115, -0.015, 0.015]],
    0.0135,
    inkFaceMat,
    10,
    6,
  );
  head.add(omegaLeft, omegaRight);

  const mouthPivotInfo = headSurfaceInfo(0, -0.042, 0.012);
  const mouthOpenGrp = new THREE.Group();
  mouthOpenGrp.position.copy(mouthPivotInfo.pos);
  mouthOpenGrp.lookAt(lookVec.copy(mouthPivotInfo.pos).add(mouthPivotInfo.normal));
  head.add(mouthOpenGrp);

  {
    const mShape = new THREE.Shape();
    mShape.moveTo(-0.064, 0.0);
    mShape.bezierCurveTo(-0.066, -0.118, -0.032, -0.145, 0.0, -0.145);
    mShape.bezierCurveTo(0.032, -0.145, 0.066, -0.118, 0.064, 0.0);
    mShape.closePath();

    const mBack = new THREE.Mesh(new THREE.ShapeGeometry(mShape, 14), mouthDarkMat);
    mBack.renderOrder = 3;

    const tongueGeo = new THREE.ShapeGeometry(mShape, 14);
    const mFill = new THREE.Mesh(tongueGeo, mouthPinkMat);
    mFill.scale.set(0.84, 0.72, 1);
    mFill.position.set(0, -0.036, 0.001);
    mFill.renderOrder = 3;

    const rimPts = mShape.getPoints(14).slice(0, 15).map((pt) => V(pt.x, pt.y, 0.002));
    const mRimGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rimPts), 14, 0.011, 6, false);
    const mRim = new THREE.Mesh(mRimGeo, inkFaceMat);
    mRim.renderOrder = 3;
    mouthOpenGrp.add(mBack, mFill, mRim);
  }

  // 下巴极细小微笑弧线
  const chinGrp = makeHeadSurfaceTube(
    [[-0.038, -0.225, 0.013], [0.0, -0.240, 0.013], [0.038, -0.225, 0.013]],
    0.008,
    inkFaceMat,
    6,
    5,
    false,
  );
  head.add(chinGrp);

  // 3. 轻巧柔和微V张开的圆顶长兔耳（不再垂直像热狗）
  const earGeo = createUsagiEarGeometry(isLow ? 18 : 24, isLow ? 22 : 28);
  const earOutMatBase = createUsagiEarOutlineMaterial(1, 0.025);
  const earNodes = [];
  for (const side of [-1, 1]) {
    const earPivot = new THREE.Group();
    earPivot.position.set(side * 0.155, 0.50, -0.02);
    earPivot.rotation.set(0.04, 0, -side * 0.125);

    const eMat = createUsagiEarMaterial(side);
    const eOut = earOutMatBase.clone();
    eOut.uniforms = {
      uColor: { value: new THREE.Color(USAGI_PAL.INK) },
      uThickness: { value: 0.025 },
      uBend: { value: 0 },
      uSide: { value: side },
    };
    const eMesh = new THREE.Mesh(earGeo, eMat);
    eMesh.renderOrder = 1;
    const eOutline = new THREE.Mesh(earGeo, eOut);
    eOutline.renderOrder = 2;
    earPivot.add(eMesh, eOutline);

    head.add(earPivot);
    hitHeadMeshes.push(eMesh);
    earNodes.push({
      side,
      pivot: earPivot,
      baseRz: -side * 0.125,
      baseRx: 0.04,
      mat: eMat,
      out: eOut,
      rz: -side * 0.125,
      rzVel: 0,
      bend: 0,
      bendVel: 0,
    });
  }

  // 4. 头侧闪烁四芒星
  const sparklesGroup = new THREE.Group();
  head.add(sparklesGroup);
  const sp1 = createSparkleDiamondMesh(0.115);
  sp1.position.set(1.02, 0.48, 0.14);
  const sp2 = createSparkleDiamondMesh(0.085);
  sp2.position.set(-0.98, -0.22, 0.18);
  sparklesGroup.add(sp1, sp2);

  // 5. 一体融汇外展玩偶短手（共享 stencilRef = 1 + 远端爪尖视图柔焦描边，挥敲键清晰灵动又零肩头黑线）
  const SHOULDER = { L: V(-0.55, 0.64, 0.16), R: V(0.55, 0.64, 0.16) };
  const REST = { L: V(-0.86, 0.50, 0.26), R: V(0.86, 0.50, 0.26) };
  const HOVER = { L: V(-0.80, 0.60, 0.44), R: V(0.80, 0.60, 0.44) };

  const armGeo = createUsagiArmGeometry(isLow ? 12 : 16, isLow ? 14 : 18);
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
      elbow: V(left ? -0.51 : 0.51, 0.66, 0.82), upperArm, forearm: pivot, armLength: ARM_LEN,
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
    pawRig[side].pose(REST[side], 1.14);
  }

  const hit = new THREE.Color(KB_PAL.hit);
  const kbReveal = createKeyboardReveal(board, mouse);
  const edgePeek = createEdgePeekController({
    camera, modelRoot: pet, faceRoot: head, canvas,
    petZ: PET_Z,
    petScale: PET_SCALE,
    basePoke: 0.16,
    liftY: 0.16,
    leanZ: 0.28,
    turnY: 0.26,
    headTurn: 0.30,
    upperGripY: 0.70,
    lowerGripY: 0.46,
    shortArmGrip: true,
    gripInsetUpper: 0.14,
    gripInsetLower: 0.78,
    gripFwdZ: 0.70,
    lowerFwdZ: 0.76,
    waveOutX: 1.48,
    waveY: 1.08,
    waveZ: 0.72,
    maxReach: 0.64,
  });
  const restGoal = V(0, 0, 0);
  const themeCtrl = createThemeController({
    skinId: "usagi",
    head,
    boardBase,
    boardDeck,
    wheel,
    keyList,
    capMesh,
    hitColor: hit,
    modLabels,
    accentLabels,
    anchor: { rx: HEAD_RX, topY: HEAD_RY + 0.04, eyeY: 0.05, frontZ: HEAD_RZ, scale: 1.0 },
  });

  // 乌萨奇专属 YAHA 活力五角星/音符 + 奶黄蜜桃 Zzz + 憨态呼噜大鼻泡
  const ipVfx = createIpVfxController(scene, {
    motif: "yaha",
    scale: 1.02,
    snoreEnabled: true,
    snoreParent: head,
    snoreOffset: [0.12, -0.05, HEAD_RZ + 0.15],
    snoreScale: 0.16,
    palette: {
      zzzStroke: "#9c5624",
      zzzTop: "#fffef4",
      zzzMid: "#ffe18d",
      zzzBot: "#ffa66b",
      bubbleTint: "#ffdbb5",
      motifStroke: "#9c5624",
      motifFillA: "#fff8c4",
      motifFillB: "#ffad73",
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

  const USAGI_ACTS = ["yaha_groove", "sneaky_peek", "goofy_nap"];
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
    yahaAt: performance.now() + 1800,
    yahaUntil: 0,
    earFlop: 0,
    mouthOpen: 0.60,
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
    idleActNextAt: performance.now() + 4800,
    lastIdleIdx: -1,
    grooveAmt: 0,
    sneakAmt: 0,
    napAmt: 0,
    actAnimating: false,
  };

  function triggerYaha(now, dur = 1250) {
    S.yahaAt = now + 5200 + Math.random() * 4800;
    S.yahaUntil = Math.max(S.yahaUntil, now + dur);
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
      ? clamp(localTarget.x, sx - 0.28, -0.42)
      : clamp(localTarget.x, 0.42, sx + 0.28);
    out.set(
      clampedX,
      clamp(localTarget.y, 0.24, sy + 0.20),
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
    head.localToWorld(headWorld.set(0, HEAD_RY + 0.22, 0)).project(camera);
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
    S.idleActNextAt = Math.max(S.idleActNextAt, now + 5600);
    held.add(label);
    heldAt.set(label, now);
    const pick = choose(label, mouseNow);
    if (!pick) return null;
    const paw = pawRig[pick.side];
    pick.key.lit = true;
    paw.keys.add(label);
    strike(paw, pick.x, pick.key.z);
    if (label === "ret") {
      triggerYaha(now, 1050);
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
      S.idleActNextAt = Math.max(S.idleActNextAt, now + 5600);
      S.jumpAt = now;
      triggerYaha(now, 1350);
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
      triggerYaha(t, 1500);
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

    // 乌萨奇专属调皮剧场：YAHA 魔性扭扭舞 / 鬼祟探头雷达耳 / 呆萌垂耳大鼻泡打盹
    const actDbg = state.actDebug && typeof state.actDebug.kind === "string" ? state.actDebug : null;
    const canIdleAct = !actDbg && show && !asleep && !typing && !mousing && !grabbed && !shielding && !petting && !aiWaiting && !aiCelebrating && !aiThinking && ep.amt < 0.05 && !state.forceYaha;
    if (actDbg) {
      S.idleActKind = actDbg.kind;
    } else if (!canIdleAct) {
      if (S.idleActKind) {
        S.idleActKind = null;
        S.idleActNextAt = t + 5000 + Math.random() * 3800;
      }
    } else {
      if (!S.idleActKind && t >= S.idleActNextAt) {
        let idx = Math.floor(Math.random() * USAGI_ACTS.length);
        if (idx === S.lastIdleIdx) idx = (idx + 1) % USAGI_ACTS.length;
        S.lastIdleIdx = idx;
        S.idleActKind = USAGI_ACTS[idx];
        S.idleActStart = t;
        S.idleActDur = S.idleActKind === "yaha_groove" ? 5600 : S.idleActKind === "sneaky_peek" ? 6200 : 9600;
      }
      if (S.idleActKind && t - S.idleActStart >= S.idleActDur) {
        S.idleActKind = null;
        S.idleActNextAt = t + 5400 + Math.random() * 4000;
      }
    }
    const actU = actDbg ? clamp(actDbg.u ?? 0.5, 0, 1) : (S.idleActKind ? clamp((t - S.idleActStart) / S.idleActDur, 0, 1) : 0);
    const actEnv = S.idleActKind ? smootherstep(0.0, 0.14, actU) * (1 - smootherstep(0.86, 1.0, actU)) : 0;

    const grooveGoal = S.idleActKind === "yaha_groove" ? actEnv : 0;
    const sneakGoal = S.idleActKind === "sneaky_peek" ? actEnv : 0;
    const napGoal = asleep ? (show && !grabbed && !shielding && ep.amt < 0.05 ? 1 : 0) : (S.idleActKind === "goofy_nap" ? actEnv : 0);
    S.grooveAmt += (grooveGoal - S.grooveAmt) * ease(grooveGoal ? 7.0 : 13);
    S.sneakAmt += (sneakGoal - S.sneakAmt) * ease(sneakGoal ? 6.2 : 13);
    S.napAmt += (napGoal - S.napAmt) * ease(napGoal ? 4.2 : 13);
    const grooveW = smootherstep(0, 1, S.grooveAmt);
    const sneakW = smootherstep(0, 1, S.sneakAmt);
    const napW = smootherstep(0, 1, S.napAmt);
    const napRestW = smootherstep(0.26, 0.84, napW);
    const usagiActSum = clamp(grooveW + sneakW + napW, 0, 1);

    if (!asleep && !shielding && !grabbed && t >= S.yahaAt && napRestW < 0.3 && sneakW < 0.3) {
      triggerYaha(t, 1300);
    }
    const yahaActive = (t < S.yahaUntil || !!state.forceYaha || grooveW > 0.35) && !asleep && !shielding && !grabbed && napRestW < 0.35 && sneakW < 0.35;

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

    // 全身随按键 / 鼠标位置顺势平滑挪动与前倾，让短胖小手始终自然灵动够到目标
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
      if (mousing) shiftTargetX = clamp(mix(shiftTargetX, -0.74, 0.50), -0.94, 0.24);
      shiftTargetZ = clamp((keySumZ / keyCount - (Z0 + 0.5 * UNIT)) * 0.16 + 0.10, 0.06, 0.18);
    } else if (mousing && show) {
      shiftTargetX = -0.82;
      shiftTargetZ = 0.14;
    } else if (hover && show) {
      shiftTargetX = clamp((pawRig[lastSide].worldX - DESK_DX) * 0.45, -0.55, 0.55);
      shiftTargetZ = 0.06;
    }
    S.shiftX += (shiftTargetX - S.shiftX) * ease(keyCount ? 14 : mousing ? 10 : 4);
    S.shiftZ += (shiftTargetZ - S.shiftZ) * ease(keyCount ? 12 : mousing ? 10 : 4);

    S.phase += dt * (asleep ? 0.95 : 1.95);
    const breath = Math.sin(S.phase);
    const ju = (t - S.jumpAt) / 560;
    const jumpY = ju >= 0 && ju < 1 ? Math.sin(Math.PI * ju) * 0.40 : 0;
    const jumpSquash = ju >= 0 && ju < 1 ? (ju < 0.2 || ju > 0.8 ? 0.05 : -0.035) : 0;

    upper.scale.set(
      1 + breath * 0.014 + jumpSquash,
      1 + breath * 0.016 - sleep * 0.05 - jumpSquash * 1.35,
      1 + breath * 0.018 + jumpSquash * 0.5,
    );
    const patBounce = keyCount > 0 && show ? Math.exp(-(t - lastKeyAt) / 70) * 0.045 : rhythmBeat * 0.042;
    const grooveBounce = grooveW * Math.abs(Math.sin(t / 155)) * 0.12;
    const baseRootY = (state.hop || 0) * 0.26 + jumpY + patBounce + grooveBounce - sneakW * 0.18 - napW * 0.06 + S.grab * (0.08 + Math.sin(t / 120) * 0.025);
    pet.position.set(
      mix(S.shiftX + grooveW * Math.sin(t / 155) * 0.08, ep.rootX, ep.amt),
      mix(baseRootY, ep.rootY + jumpY * 0.45, ep.amt),
      PET_Z + (S.shiftZ + sneakW * 0.05 + napW * 0.04) * (1 - ep.amt),
    );
    pet.rotation.set(
      0,
      mix(state.previewYaw || 0, ep.rootRotY, ep.amt),
      mix(0, ep.rootRotZ, ep.amt),
    );

    const lookUpLift = follow && pdy < -0.50 ? -0.10 * smooth(-0.50, -3.0, pdy) * (1 - S.shield) : 0;
    const leanTargetX = (keyCount > 0 && show ? 0.10 : mousing && !lookUpLift ? 0.11 : rhythmActive ? 0.04 + rhythmBeat * 0.05 : 0) + lookUpLift + (asleep ? 0.08 : 0) + sneakW * 0.12 + napW * 0.16;
    const leanTargetY = (keyCount > 0 && show
      ? clamp((keySumX / keyCount - S.shiftX) * 0.22, -0.22, 0.22)
      : peeking ? peekDir * (0.14 + rhythmBeat * 0.05)
      : follow ? Math.tanh(pdx * 0.25) * 0.08 : mousing ? -0.06 : 0) * (1 - ep.amt) * (1 - usagiActSum * 0.8);
    const strikeRock = keyCount > 0 && show && t - lastKeyAt < 180 ? (lastSide === "L" ? -1 : 1) * 0.055 : rhythmActive ? rhythmSide * rhythmBeat * 0.045 : 0;
    const leanTargetZ = (clamp(-S.shiftX * 0.05, -0.05, 0.05) + (mousing && !keyCount ? 0.09 : 0) + strikeRock + (state.sway || 0) * 0.08 + grooveW * Math.sin(t / 155) * 0.14 + napW * 0.05) * (1 - ep.amt * 0.72);
    upper.rotation.x += (leanTargetX - upper.rotation.x) * ease(11);
    upper.rotation.y += (leanTargetY - upper.rotation.y) * ease(10);
    upper.rotation.z += (leanTargetZ - upper.rotation.z) * ease(10);

    for (let i = 0; i < footNodes.length; i++) {
      const f = footNodes[i];
      const grooveTap = grooveW * Math.max(0, Math.sin(t / 155 + i * Math.PI)) * 0.055;
      const kick = S.grab * Math.sin(t / 110 + i * Math.PI) * 0.04 + jumpY * 0.12 + grooveTap;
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
      nodT = 0.20;
      tiltT = 0.12;
    } else if (shielding || S.shield > 0.08) {
      turnT = -0.06;
      nodT = BASE_HEAD_PITCH + 0.12;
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
      nodT = BASE_HEAD_PITCH - 0.04 + rhythmBeat * 0.12;
      tiltT = -peekDir * 0.10 + rhythmSide * (0.06 + rhythmBeat * 0.08);
    } else if (looking) {
      turnT = lastSide === "L" ? -0.18 : 0.18;
      nodT = 0.02;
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
      nodT = BASE_HEAD_PITCH + Math.tanh(pdy * 0.36) * 0.44;
      tiltT = clamp(-Math.tanh(pdx * 0.25) * 0.06, -0.06, 0.06) + (yahaActive ? -0.05 : 0);
    } else if (yahaActive) {
      turnT = 0.07;
      nodT = BASE_HEAD_PITCH - 0.05;
      tiltT = -0.08;
    } else if (mousing) {
      turnT = -0.14;
      nodT = -0.04;
    } else {
      turnT = Math.sin(t / 2500) * 0.05;
      tiltT = Math.sin(t / 3200) * 0.025;
    }
    if (usagiActSum > 0.01 && !grabbed && !shielding && !petting && !aiCelebrating && ep.amt < 0.08) {
      const uNorm = 1 / Math.max(grooveW + sneakW + napW, 1e-4);
      const actTurn = (Math.sin(t / 155) * 0.16 * grooveW + Math.sin(actU * Math.PI * 2.2) * 0.34 * sneakW + 0.06 * napW) * uNorm;
      const actNod = ((BASE_HEAD_PITCH - 0.05 + Math.abs(Math.sin(t / 155)) * 0.08) * grooveW + (BASE_HEAD_PITCH + 0.04) * sneakW + (BASE_HEAD_PITCH + 0.30) * napW) * uNorm;
      const actTilt = (Math.sin(t / 155) * 0.14 * grooveW + (-Math.sin(actU * Math.PI * 2.2) * 0.09) * sneakW + 0.15 * napW) * uNorm;
      turnT = mix(turnT, actTurn, usagiActSum);
      nodT = mix(nodT, actNod, usagiActSum);
      tiltT = mix(tiltT, actTilt, usagiActSum);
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
      nodT = mix(nodT, BASE_HEAD_PITCH - 0.06 + Math.sin(t / 1900) * 0.018, S.aiThinkAmt);
      tiltT = mix(tiltT, -0.10 + Math.sin(t / 2100) * 0.02, S.aiThinkAmt);
    }

    const shieldHead = shielding || S.shield > 0.08;
    S.turn += (turnT - S.turn) * ease(shieldHead ? 15 : 7.5);
    S.nod += (nodT - S.nod) * ease(shieldHead ? 16 : 8.5);
    S.tilt += (tiltT - S.tilt) * ease(shieldHead ? 13 : 5.5);
    head.rotation.set(S.nod, S.turn, S.tilt);

    const flopTarget = yahaActive || aiCelebrating ? 0.92 : petting ? 0.46 : 0;
    S.earFlop += (flopTarget - S.earFlop) * ease(state.forceYaha ? 100 : 12);
    const earKick = (state.earKick || 0) * 0.12;

    for (const en of earNodes) {
      const isRight = en.side > 0;
      const napEar = Math.max(sleep, napRestW);
      const relax = (napEar * 0.22 + S.pet * 0.12 + S.shield * 0.12) * (-en.side);
      const celebrateWiggle = aiCelebrating ? Math.sin(t / 85 + en.side) * 0.11 : 0;
      const typingBounce = typing ? Math.sin(t / 110 + en.side * 1.4) * 0.045 : rhythmBeat * 0.09 * en.side;
      const grooveWave = grooveW * Math.max(0, Math.sin(t / 155 + (isRight ? 0 : Math.PI)));
      const sneakTwitch = sneakW * Math.sin(t / 220 + en.side * 1.5) * 0.06;
      const yahaTilt = isRight ? -S.earFlop * 0.30 : -S.earFlop * 0.14;
      const rzTarget = en.baseRz + relax + celebrateWiggle + typingBounce + yahaTilt + earKick * en.side + sneakTwitch - en.side * grooveWave * 0.18;
      // 扭扭舞双耳交替大幅甩动；探头时双耳直立如雷达；打盹时双耳软软垂落
      const bendTarget = sneakW > 0.2
        ? mix(isRight ? S.earFlop * 0.96 : S.earFlop * 0.16, 0.0, sneakW)
        : Math.max(isRight ? S.earFlop * 0.96 : S.earFlop * 0.16, grooveWave * 1.02, napEar * 0.68);

      if (state.forceYaha) {
        en.rz = rzTarget;
        en.rzVel = 0;
        en.bend = bendTarget;
        en.bendVel = 0;
      } else {
        [en.rz, en.rzVel] = damp(en.rz, en.rzVel, rzTarget, 11, dt);
        [en.bend, en.bendVel] = damp(en.bend, en.bendVel, bendTarget, 10, dt);
      }

      en.pivot.rotation.z = en.rz - S.tilt * 0.12;
      en.pivot.rotation.x = en.baseRx + napEar * 0.24 + (typing ? 0.04 : 0) - sneakW * 0.06;
      en.mat.uniforms.uBend.value = en.bend;
      en.out.uniforms.uBend.value = en.bend;
    }

    const spBoost = yahaActive || aiCelebrating || petting || grooveW > 0.2 ? 1.0 : 0.38;
    const spPulse1 = 0.72 + 0.28 * Math.sin(t / 280);
    const spPulse2 = 0.72 + 0.28 * Math.cos(t / 320);
    sp1.scale.setScalar(spPulse1 * (yahaActive || aiCelebrating || grooveW > 0.2 ? 1.25 : 0.85));
    sp2.scale.setScalar(spPulse2 * (yahaActive || aiCelebrating || grooveW > 0.2 ? 1.15 : 0.75));
    const spQuiet = clamp(1 - Math.max(sleep, napRestW * 0.9), 0, 1);
    sp1.material.opacity = spBoost * (0.55 + 0.42 * spPulse1) * spQuiet;
    sp2.material.opacity = spBoost * (0.45 + 0.42 * spPulse2) * spQuiet;

    if (t > S.blinkAt) {
      S.blinkUntil = t + 135;
      S.blinkAt = t + 2700 + Math.random() * 2900;
    }
    const blinking = t < S.blinkUntil && !grabbed && !yahaActive && napRestW < 0.35;
    const lidT = Math.max(sleep, napRestW, state.close || 0, S.shield, blinking ? 1 : 0);
    S.lid += (lidT - S.lid) * ease(22);

    const happyEye = petting || aiCelebrating;
    const winkR = (yahaActive || aiWaiting) && !happyEye;
    const sneakGaze = sneakW * Math.sin(actU * Math.PI * 2.2) * 0.022;
    const gx = sneakW > 0.25 ? sneakGaze : (follow ? clamp(Math.tanh(pdx * 0.35) * 0.024, -0.024, 0.024) : looking ? (lastSide === "L" ? -0.015 : 0.015) : 0);
    const gy = sneakW > 0.25 ? 0.008 : (follow ? clamp(-Math.tanh(pdy * 0.45) * 0.026, -0.026, 0.026) : looking ? -0.012 : 0);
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
        e.hi1.position.set(-0.012 + S.gazeX * 0.55, 0.029 + S.gazeY * 0.55, 0.037);
        e.hi2.position.set(0.0 + S.gazeX * 0.35, -0.042 + S.gazeY * 0.35, 0.036);
      }
    }

    const browLift = yahaActive || aiCelebrating || grooveW > 0.2 ? 0.014 : sneakW > 0.2 ? 0.008 : !shielding && S.shield < 0.08 && follow && pdy < -0.5 ? 0.010 : petting ? -0.005 : 0;
    for (const b of browRig) {
      b.grp.position.y = browLift;
    }

    const mouthTarget = (asleep || napRestW > 0.4) ? 0.0 : sneakW > 0.35 ? 0.14 : (yahaActive || aiCelebrating || petting) ? 0.96 : typing ? 0.72 : 0.56;
    S.mouthOpen += (mouthTarget - S.mouthOpen) * ease(state.forceYaha ? 100 : 12);
    mouthOpenGrp.visible = S.mouthOpen > 0.08;
    mouthOpenGrp.scale.set(mix(0.72, 1.0, S.mouthOpen), Math.max(0.01, S.mouthOpen), 1);
    chinGrp.visible = S.mouthOpen > 0.25;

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
        p.pos.y += Math.sin(u * Math.PI) * 0.26;
        p.pos.x += sSign * Math.sin(u * Math.PI) * 0.10;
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
            goal.set(s * 0.86, 0.86 + Math.sin(t / 78 + s) * 0.09, 0.24);
            p.pos.lerp(goal, ease(16));
          } else if (!show && ep.amt > 0.02) {
            ep.getPawTarget(side, upper, SHOULDER[side], goal);
            if (ep.amt < 0.995) {
              restGoal.copy(REST[side]);
              goal.lerpVectors(restGoal, goal, ep.amt);
            }
            p.pos.lerp(goal, ease(14));
          } else if (side === "R" && S.waveAmt > 0.05) {
            goal.set(0.86 + Math.sin(t / 72) * 0.12, 0.86 + Math.cos(t / 72) * 0.06, 0.24);
            p.pos.lerp(goal, ease(18));
          } else if (side === "R" && S.aiThinkAmt > 0.02 && !hover) {
            // 托腮思考安全位：右短爪轻抬至右下颊外侧前方，清晰呈现思考姿态零穿脸
            goal.copy(REST[side]).lerp(actGoal.set(0.68, 0.92 + Math.sin(t / 1400) * 0.014, 0.58), S.aiThinkAmt);
            p.pos.lerp(goal, ease(12));
          } else if (hover) {
            goal.copy(HOVER[side]);
            if (otherActive) {
              goal.y += 0.09;
              goal.x += sSign * 0.05;
            }
            p.pos.lerp(goal, ease(18));
          } else if (follow && pdy < -0.5 && usagiActSum < 0.05) {
            const s = side === "L" ? -1 : 1;
            goal.set(s * 0.86, 0.60, 0.24);
            p.pos.lerp(goal, ease(10));
          } else {
            goal.copy(REST[side]);
            if (rhythmActive) {
              goal.y += rhythmBeat * 0.07;
              goal.z += 0.05;
            } else if (yahaActive && !show) {
              const s = side === "L" ? -1 : 1;
              goal.set(s * 0.98, 0.78, 0.40);
            }
            if (usagiActSum > 0.01) {
              const s = side === "L" ? -1 : 1;
              // 1. YAHA 魔性扭扭舞：双短爪交替欢快挥举摇摆
              const pump = Math.sin(t / 155 + (side === "L" ? 0 : Math.PI));
              const grX = s * (0.86 + pump * 0.08);
              const grY = 0.78 + pump * 0.16;
              const grZ = 0.30 + Math.abs(pump) * 0.08;
              // 2. 鬼祟探头：双爪抓着键盘后沿暗中观察
              const snX = s * 0.54;
              const snY = 0.62;
              const snZ = 0.56;
              // 3. 呆萌垂耳打瞌睡：双爪轻垂搭键盘边
              const npX = s * 0.44;
              const npY = 0.46 + breath * 0.012;
              const npZ = 0.52;
              const uNorm = 1 / Math.max(grooveW + sneakW + napW, 1e-4);
              actGoal.set(
                (grX * grooveW + snX * sneakW + npX * napW) * uNorm,
                (grY * grooveW + snY * sneakW + npY * napW) * uNorm,
                (grZ * grooveW + snZ * sneakW + npZ * napW) * uNorm,
              );
              goal.lerp(actGoal, usagiActSum);
            }
            p.pos.lerp(goal, ease(9));
          }
        }
      }

      const armStretch = Math.max(mix(1.14, 1.68, ep.amt), mix(1.14, 1.56, grooveW), mix(1.14, 1.65, side === "R" ? S.aiThinkAmt : 0));
      p.pose(p.pos, armStretch, S.shield);
    }

    // 乌萨奇 YAHA 星符 / 奶黄蜜桃 Zzz / 呼噜大鼻泡特效更新
    const fxBlocked = grabbed || shielding || typing || mousing || ep.amt > 0.12;
    const usagiSleepFx = fxBlocked ? 0 : (asleep ? 1 : napRestW);
    const usagiMoodFx = fxBlocked || asleep || napRestW > 0.25 ? 0 : clamp(grooveW + (petting ? 0.85 : 0) + (aiCelebrating ? 0.95 : 0), 0, 1);
    const usagiThinkFx = fxBlocked || asleep || napRestW > 0.25 ? 0 : S.aiThinkAmt;
    head.getWorldPosition(vfxAnchor);
    const vfxRes = ipVfx.update({
      anchor: vfxAnchor,
      sleepAmt: usagiSleepFx,
      snoreAmt: usagiSleepFx,
      moodAmt: usagiMoodFx,
      thinkAmt: usagiThinkFx,
      offsetX: 0.78,
      offsetY: 0.56,
      haloX: 1.08,
      haloY: 0.36,
      driftX: 0.44,
      driftY: 0.54,
      t,
      phase: S.phase,
      dt,
    });
    const actDelta = Math.abs(grooveGoal - S.grooveAmt) > 0.01 || Math.abs(sneakGoal - S.sneakAmt) > 0.01 || Math.abs(napGoal - S.napAmt) > 0.01 || Math.abs((aiThinking ? 1 : 0) - S.aiThinkAmt) > 0.01;
    S.actAnimating = actDelta || S.aiThinkAmt > 0.02 || S.idleActKind === "yaha_groove" || S.idleActKind === "sneaky_peek" || (S.idleActKind === "goofy_nap" && (actU < 0.20 || actU > 0.80)) || vfxRes.animating;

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
    id: "usagi",
    visiblePetBounds: edgePeek.visiblePetBounds, visibleHeadBounds: edgePeek.visibleHeadBounds,
    peekFaceBounds: edgePeek.peekFaceBounds,
    tier: initialTier,
    hit: {
      ellipses: [[278, 206, 126, 204]],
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
      id: "usagi",
      tier: curTier,
      dpr: renderer.getPixelRatio(),
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      textures: renderer.info.memory.textures,
    }),
  };
}
