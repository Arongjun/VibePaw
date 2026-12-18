// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 3D 角色创意工坊通用渲染引擎 (`live3d-custom.js`)：
 * 根据 `pet-blueprint.js` 参数蓝图 + 丰富预设组件（6 体型 / 14 耳角 / 11 眼神 / 10 嘴型 /
 * 8 花纹 / 17 头饰 / 8 面饰 / 9 穿搭 / 12 尾翼 / 4 材质质感）+ 自由 3D 积木实时程序化装配角色，
 * 复用完整的机械键鼠桌搭、打字手臂运动学、光标追随、眨眼、遮眼盾与 AI 情绪状态机。
 */

import * as THREE from "../vendor/three.module.js";
import {
  createDesignerMouse3D,
  createEdgePeekController,
  createIpVfxController,
  createKeyboardReveal,
  createThemeController,
  deriveCoverInkColor,
  deriveVfxPalette,
  shouldActivateAiThinking,
  smootherstep,
  syncDrawingBuffer,
  syncWebGLViewSize,
} from "./theme-kit.js";
import {
  BODY_ARCHETYPES,
  BODY_ARCHETYPE_RADII,
  BODY_TAIL_STYLES,
  MAMMAL_EAR_STYLES,
  MUZZLE_BODY_ARCHETYPES,
  normalizePetBlueprint,
  petToThemeExtract,
} from "./pet-blueprint.js";

const DEFAULT_KB = {
  board: "#233963",
  deck: "#335087",
  key: "#f7f8fc",
  mod: "#c8defa",
  accent: "#ffdd57",
  hit: "#7ce3ff",
};

const UNIT = 0.214;
const Z0 = 0.48;
const DESK_DX = 0.3;
const KEY_TOP = 0.11;
const PET_SCALE = 1.06;
const PET_Z = -0.62;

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

const ARCH_PRESETS = {
  chubby: { headR: [0.76, 0.64, 0.64], bodyR: [0.84, 0.96, 0.72], boxy: false, pear: false },
  cat: { headR: [0.70, 0.57, 0.60], bodyR: [0.74, 0.94, 0.66], boxy: false, pear: false },
  tall: { headR: [0.68, 0.62, 0.58], bodyR: [0.64, 1.04, 0.58], boxy: false, pear: false },
  cube: { headR: [0.68, 0.62, 0.62], bodyR: [0.70, 0.90, 0.60], boxy: true, pear: false },
  pear: { headR: [0.74, 0.62, 0.66], bodyR: [0.86, 0.96, 0.74], boxy: false, pear: true },
  plush: { headR: [0.84, 0.68, 0.66], bodyR: [0.72, 0.84, 0.64], boxy: false, pear: false },
};

const RISE = 34;
const FALL = 48;
const STRIKE = RISE + FALL;

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const flat = (color) => new THREE.MeshBasicMaterial({ color });
const rimMat = (color) => new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });

const VINYL_LIGHT_DIR = new THREE.Vector3(0.24, 0.74, 0.63).normalize();

function computeSurfaceParams(hex, finish = "vinyl") {
  const base = new THREE.Color(hex || "#ffffff");
  const hsl = { h: 0, s: 0, l: 0 };
  base.getHSL(hsl);
  const shadeL = hsl.l < 0.14 ? Math.max(0.02, hsl.l * 0.68) : Math.max(0.04, hsl.l - (finish === "matte" ? 0.11 : 0.14));
  const shadeS = Math.min(1, hsl.s * 1.12 + 0.03);
  const shade = new THREE.Color().setHSL(hsl.h, shadeS, shadeL);
  const hiMix = finish === "glossy" ? 0.56 : finish === "matte" ? 0.12 : 0.28;
  const hi = base.clone().lerp(new THREE.Color(0xfffaf2), hiMix);
  const specAmt = finish === "glossy" ? 0.42 : finish === "matte" ? 0.04 : 0.15;
  const rimAmt = finish === "glossy" ? 0.24 : finish === "matte" ? 0.14 : 0.16;
  const litFloor = finish === "matte" ? 0.26 : 0.18;
  return { base, shade, hi, specAmt, rimAmt, litFloor };
}

function updateSurfaceMat(mat, hex, finish = "vinyl") {
  if (!mat) return;
  const p = computeSurfaceParams(hex, finish);
  if (mat.color) mat.color.copy(p.base);
  if (mat.isShaderMaterial && mat.uniforms?.uBase) {
    mat.uniforms.uBase.value.copy(p.base);
    mat.uniforms.uShade.value.copy(p.shade);
    mat.uniforms.uHi.value.copy(p.hi);
    mat.uniforms.uSpecAmt.value = p.specAmt;
    mat.uniforms.uRimAmt.value = p.rimAmt;
    mat.uniforms.uLitFloor.value = p.litFloor;
  }
}

/**
 * 对比前后蓝图并分类局部脏标记，实现 `< 2ms` 零闪烁热更新：
 * - 仅改配色/材质质感（非 flat 切换）：只原地改写共享材质与 uniform，零几何重建；
 * - 仅改耳角/五官/面饰/花纹/穿搭/尾巴/头饰/积木/键鼠：只销毁并重建对应子组；
 * - 仅在骨架体型（archetype/bodyArchetype/headScale/bodyScale/chubbiness）或切换 flat 材质管线时全量重建。
 */
export function classifyBlueprintDirtyFlags(prev, next) {
  if (!prev || !next) {
    return {
      full: true,
      materials: true,
      pattern: true,
      ears: true,
      face: true,
      tail: true,
      outfit: true,
      accessory: true,
      blocks: true,
      keyboard: true,
      theme: true,
    };
  }
  const pb = prev.body || {};
  const nb = next.body || {};
  const pp = prev.parts || {};
  const np = next.parts || {};
  const pc = prev.colors || {};
  const nc = next.colors || {};

  const full = pb.archetype !== nb.archetype
    || (pb.bodyArchetype || "cat") !== (nb.bodyArchetype || "cat")
    || pb.headScale !== nb.headScale
    || pb.bodyScale !== nb.bodyScale
    || pb.chubbiness !== nb.chubbiness
    || ((pp.finish === "flat") !== (np.finish === "flat"));

  if (full) {
    return {
      full: true,
      materials: true,
      pattern: true,
      ears: true,
      face: true,
      tail: true,
      outfit: true,
      accessory: true,
      blocks: true,
      keyboard: true,
      theme: true,
    };
  }

  const colorsChanged = pc.primary !== nc.primary
    || pc.secondary !== nc.secondary
    || pc.accent !== nc.accent
    || pc.outline !== nc.outline
    || pc.eye !== nc.eye
    || pc.cheek !== nc.cheek;

  const materials = colorsChanged
    || pp.finish !== np.finish
    || pp.accessoryColor !== np.accessoryColor
    || pp.facewearColor !== np.facewearColor
    || pp.outfitColor !== np.outfitColor;

  const pattern = pp.pattern !== np.pattern;
  const ears = pp.ears !== np.ears || pp.earSize !== np.earSize || pp.earSpread !== np.earSpread;
  const face = pp.eyes !== np.eyes || pp.mouth !== np.mouth || pp.blush !== np.blush || pp.facewear !== np.facewear;
  const tail = pp.tail !== np.tail;
  const outfit = pp.outfit !== np.outfit;
  const accessory = pp.accessory !== np.accessory;
  const blocks = JSON.stringify(prev.blocks || []) !== JSON.stringify(next.blocks || []) || pp.finish !== np.finish;
  const keyboard = JSON.stringify(prev.keyboard || null) !== JSON.stringify(next.keyboard || null)
    || pc.outline !== nc.outline
    || pc.primary !== nc.primary
    || pc.accent !== nc.accent;
  const theme = keyboard || accessory || pp.accessoryColor !== np.accessoryColor;

  return { full: false, materials, pattern, ears, face, tail, outfit, accessory, blocks, keyboard, theme };
}

/**
 * 根据材质质感（vinyl 手办柔光 / matte 绒毛哑光 / glossy 瓷釉光泽 / flat 平面卡通）
 * 自动推导暗部柔影、反光高光与轮廓补光，让任意普通用户的配色都具备盲盒手办级立体质感。
 */
function createSurfaceMat(hex, finish = "vinyl", { stencilRef = 0 } = {}) {
  const { base, shade, hi, specAmt, rimAmt, litFloor } = computeSurfaceParams(hex, finish);
  if (finish === "flat") {
    const m = new THREE.MeshBasicMaterial({ color: base });
    if (stencilRef > 0) {
      m.stencilWrite = true;
      m.stencilRef = stencilRef;
      m.stencilFunc = THREE.AlwaysStencilFunc;
      m.stencilZPass = THREE.ReplaceStencilOp;
    }
    return m;
  }

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: base.clone() },
      uShade: { value: shade },
      uHi: { value: hi },
      uLightDir: { value: VINYL_LIGHT_DIR },
      uSpecAmt: { value: specAmt },
      uRimAmt: { value: rimAmt },
      uLitFloor: { value: litFloor },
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
      uniform vec3 uHi;
      uniform vec3 uLightDir;
      uniform float uSpecAmt;
      uniform float uRimAmt;
      uniform float uLitFloor;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        vec3 l = normalize(uLightDir);
        float ndl = dot(n, l);
        float litBand = smoothstep(-0.38, 0.28, ndl);
        vec3 col = mix(uShade, uBase, litBand * (1.0 - uLitFloor) + uLitFloor);
        vec3 h = normalize(l + v);
        float spec = smoothstep(0.76, 0.96, max(dot(n, h), 0.0));
        col = mix(col, uHi, spec * uSpecAmt);
        float rim = pow(1.0 - max(dot(n, v), 0.0), 2.8) * smoothstep(-0.15, 0.65, n.y);
        col = mix(col, uHi, rim * uRimAmt);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  mat.color = base;
  if (stencilRef > 0) {
    mat.stencilWrite = true;
    mat.stencilRef = stencilRef;
    mat.stencilFunc = THREE.AlwaysStencilFunc;
    mat.stencilZPass = THREE.ReplaceStencilOp;
  }
  return mat;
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

function createHeartGeometry(scale = 1) {
  const s = new THREE.Shape();
  s.moveTo(0, -0.44 * scale);
  s.bezierCurveTo(0.42 * scale, -0.16 * scale, 0.58 * scale, 0.24 * scale, 0.28 * scale, 0.42 * scale);
  s.bezierCurveTo(0.12 * scale, 0.52 * scale, 0.02 * scale, 0.36 * scale, 0, 0.24 * scale);
  s.bezierCurveTo(-0.02 * scale, 0.36 * scale, -0.12 * scale, 0.52 * scale, -0.28 * scale, 0.42 * scale);
  s.bezierCurveTo(-0.58 * scale, 0.24 * scale, -0.42 * scale, -0.16 * scale, 0, -0.44 * scale);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.24 * scale,
    bevelEnabled: true,
    bevelThickness: 0.08 * scale,
    bevelSize: 0.06 * scale,
    bevelSegments: 4,
    curveSegments: 14,
  });
  geo.center();
  return geo;
}

function createPearSphereGeo(wSeg = 36, hSeg = 26) {
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = clamp((y + 1) * 0.5, 0, 1);
    const wMul = 1.07 - 0.25 * smooth(0.38, 1.0, t);
    const zMul = 1.05 - 0.14 * smooth(0.45, 1.0, t);
    pos.setXYZ(i, x * wMul, y, z * zMul);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function legendTexture(text) {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const g = c.getContext("2d");
  g.clearRect(0, 0, 128, 128);
  g.fillStyle = "#243046";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = text.length > 1 ? "600 36px sans-serif" : "700 64px sans-serif";
  g.fillText(text, 64, 72);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.center.set(0.5, 0.5);
  tex.rotation = Math.PI;
  return tex;
}

function disposeGroupChildren(group, protectedMats = null) {
  while (group.children.length) {
    const ch = group.children.pop();
    ch.traverse?.((o) => {
      o.geometry?.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        if (protectedMats?.has(m)) continue;
        m.map?.dispose?.();
        m.dispose?.();
      }
    });
  }
}

function createBlockGeometry(shape) {
  if (shape === "box") return new THREE.BoxGeometry(1, 1, 1);
  if (shape === "capsule") return new THREE.CapsuleGeometry(0.45, 0.8, 8, 16);
  if (shape === "cone") return new THREE.ConeGeometry(0.58, 1.2, 16);
  if (shape === "torus") return new THREE.TorusGeometry(0.5, 0.18, 12, 24);
  if (shape === "star") return new THREE.OctahedronGeometry(0.65, 0);
  if (shape === "heart") return createHeartGeometry(1.15);
  if (shape === "cylinder") return new THREE.CylinderGeometry(0.48, 0.48, 1.0, 20);
  return new THREE.SphereGeometry(0.6, 20, 16);
}

/* ====================================================================================
 * 物种 / 体型骨架（body.bodyArchetype）程序化雕塑
 * - computeBodyArchetypeRig(bp)：纯数学骨架度量（头身半径/位置、五官落点、隐式碰撞体、托腮安全锚点、四肢规格），
 *   `cat` 分支与旧版 rebuildCharacter 计算逐项一致，保证旧蓝图 100% 还原；
 * - buildBodyArchetypeSculpt(rig, mats, groups)：非 `cat` 骨架的头型 / 吻部 / 鸭喙 / CRT 屏 / 躯干 / 背棘 / 肉翼 / 脚掌等雕塑；
 * - 全部几何体为平滑变形球体 / 超椭球 / 车削 / 倒角挤出 / 渐细管，统一套用 createSurfaceMat 盲盒手办柔光 + 背面描边。
 * ==================================================================================== */

const SPECIES_SET = new Set(BODY_ARCHETYPES);
const MAMMAL_EAR_SET = new Set(MAMMAL_EAR_STYLES);
const BODY_TAIL_SET = new Set(BODY_TAIL_STYLES);
const WIDE_HAT_SET = new Set(["beret", "cap", "witch-hat", "tophat", "chef-hat", "santa-hat", "cat-phones", "headphones"]);
const ROBOT_FACEWEAR_BLOCKED = new Set(["round-glasses", "square-glasses", "sunglasses", "star-glasses", "monocle", "mask", "bandaid"]);
const MUZZLE_SPECIES = new Set(MUZZLE_BODY_ARCHETYPES);

/** 托腮思考头部姿态采样（与 frame() 中 thinkTurn / thinkNod / thinkTilt 的取值范围一致）。 */
const THINK_HEAD_POSES = [];
for (const turn of [-0.11, -0.07, -0.03]) {
  for (const tilt of [-0.12, -0.10, -0.08]) {
    for (const nod of [-0.09, -0.07, -0.05]) THINK_HEAD_POSES.push([nod, turn, tilt]);
  }
}

function mixHex(a, b, t) {
  const ca = new THREE.Color(a || "#ffffff");
  const cb = new THREE.Color(b || "#000000");
  return `#${ca.lerp(cb, clamp(t, 0, 1)).getHexString()}`;
}

function hexLightness(hex) {
  const hsl = { h: 0, s: 0, l: 0 };
  new THREE.Color(hex || "#000000").getHSL(hsl);
  return hsl.l;
}

export function robotGlowHex(eyeHex) {
  return hexLightness(eyeHex) >= 0.42 ? eyeHex : "#ffc35a";
}

function speciesExtraColors(colors) {
  const glow = robotGlowHex(colors.eye);
  return {
    nose: mixHex(colors.primary, colors.outline, 0.62),
    pleat: mixHex(colors.secondary, colors.primary, 0.55),
    screen: mixHex(glow, "#050a0a", 0.86),
    scan: mixHex(glow, "#050a0a", 0.72),
    glow,
  };
}

/** 物种扩展材质（capybara 鼻垫 / whale 褶纹 / robot CRT 屏与发光像素），加入共享材质库并支持配色热同步。 */
export function createSpeciesExtraMats(colors, finish = "vinyl") {
  const c = speciesExtraColors(colors);
  return {
    nose: createSurfaceMat(c.nose, finish),
    pleat: new THREE.MeshBasicMaterial({ color: c.pleat }),
    screen: new THREE.MeshBasicMaterial({ color: c.screen }),
    scan: new THREE.MeshBasicMaterial({ color: c.scan }),
    glow: new THREE.MeshBasicMaterial({ color: c.glow }),
  };
}

export function syncSpeciesExtraMats(bank, colors, finish = "vinyl") {
  const c = speciesExtraColors(colors);
  updateSurfaceMat(bank.nose, c.nose, finish);
  bank.pleat.color.set(c.pleat);
  bank.screen.color.set(c.screen);
  bank.scan.color.set(c.scan);
  bank.glow.color.set(c.glow);
}

/** 隐式体积内点判定：超椭球（p=2 为椭球）+ 可选前端收窄（犬吻）+ 外扩膨胀（碰撞安全余量）。 */
export function archetypeVolumeContains(v, x, y, z, inflate = 0) {
  const dx = x - v.c[0];
  const dy = y - v.c[1];
  const dz = z - v.c[2];
  let rx = v.r[0];
  let ry = v.r[1];
  const rz = v.r[2] + inflate;
  if (v.taper) {
    const k = 1 - v.taper * smooth(0, 1, dz / v.r[2]);
    rx *= k;
    ry *= k;
  }
  rx += inflate;
  ry += inflate;
  const p = v.p || 2;
  return Math.abs(dx / rx) ** p + Math.abs(dy / ry) ** p + Math.abs(dz / rz) ** p <= 1;
}

function frontSurfaceZ(vols, x, y, fallback = 0) {
  for (let z = 1.8; z > -1.2; z -= 0.004) {
    for (const v of vols) {
      if (archetypeVolumeContains(v, x, y, z)) return z;
    }
  }
  return fallback;
}

function seHalfWidthAt(v, y) {
  const dy = Math.abs(y - v.c[1]) / v.r[1];
  if (dy >= 1) return 0;
  const p = v.p || 2;
  return v.r[0] * (1 - dy ** p) ** (1 / p);
}

/** 单位球顶点逐点变形（保持平滑法线与 UV），所有有机造型的基础。 */
function createDeformedSphereGeo(wSeg, hSeg, fn) {
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  const pos = geo.attributes.position;
  const out = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    fn(pos.getX(i), pos.getY(i), pos.getZ(i), out);
    pos.setXYZ(i, out[0], out[1], out[2]);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/** 圆角超椭球（p=2 椭球、p≈3 圆角吐司、p≈5 复古电视圆角方块），单位半径。 */
function createSuperEllipsoidGeo(p = 4, wSeg = 36, hSeg = 26, pear = 0) {
  return createDeformedSphereGeo(wSeg, hSeg, (x, y, z, o) => {
    const k = 1 / Math.max(1e-6, (Math.abs(x) ** p + Math.abs(y) ** p + Math.abs(z) ** p) ** (1 / p));
    let px = x * k;
    let pz = z * k;
    const py = y * k;
    if (pear) {
      const t = clamp((py + 1) * 0.5, 0, 1);
      const w = 1 + pear * 0.5 - pear * smooth(0.25, 1.0, t);
      px *= w;
      pz *= 1 + pear * 0.2 - pear * 0.4 * smooth(0.35, 1.0, t);
    }
    o[0] = px;
    o[1] = py;
    o[2] = pz;
  });
}

/** 前端收窄的立体犬吻 / 龙吻（沿 +z 方向渐细），单位半径。 */
function createTaperedMuzzleGeo(taper = 0.32) {
  return createDeformedSphereGeo(28, 20, (x, y, z, o) => {
    const k = 1 - taper * smooth(0, 1, z);
    o[0] = x * k;
    o[1] = y * k;
    o[2] = z;
  });
}

/** 渐细管（恐龙尾 / 鲸尾柄 / 呆毛）：沿曲线可变半径 + 圆头封口。 */
function createTaperedTubeGeo(curve, radiusAt, tubular = 40, radial = 18) {
  const frames = curve.computeFrenetFrames(tubular, false);
  const positions = [];
  const indices = [];
  const P = V(0, 0, 0);
  for (let i = 0; i <= tubular; i++) {
    const u = i / tubular;
    curve.getPointAt(u, P);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const r = Math.max(0.004, radiusAt(u));
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      positions.push(P.x + r * (c * N.x + s * B.x), P.y + r * (c * N.y + s * B.y), P.z + r * (c * N.z + s * B.z));
    }
  }
  for (let i = 0; i < tubular; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = (i + 1) * (radial + 1) + j;
      indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** 圆润立体背棘（车削圆锥 + 圆顶），轴向 +y，底面在 y=0。 */
function createRoundedSpikeGeo() {
  const pts = [];
  const n = 14;
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const r = 0.5 * (1 - u) ** 0.9 * (0.55 + 0.45 * Math.cos(u * Math.PI * 0.5));
    pts.push(new THREE.Vector2(Math.max(0.002, r), u));
  }
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.computeVertexNormals();
  return geo;
}

/** 倒角挤出平面造型：分叉月牙鲸尾鳍 / 幼龙小肉翼（XY 平面 + 沿 z 薄挤出，圆润倒角无棱角）。 */
function createFlukeGeo(span = 1) {
  const s = new THREE.Shape();
  s.moveTo(0, -0.10 * span);
  s.bezierCurveTo(0.22 * span, -0.06 * span, 0.46 * span, 0.06 * span, 0.62 * span, 0.34 * span);
  s.bezierCurveTo(0.50 * span, 0.30 * span, 0.30 * span, 0.22 * span, 0.10 * span, 0.18 * span);
  s.quadraticCurveTo(0, 0.17 * span, -0.10 * span, 0.18 * span);
  s.bezierCurveTo(-0.30 * span, 0.22 * span, -0.50 * span, 0.30 * span, -0.62 * span, 0.34 * span);
  s.bezierCurveTo(-0.46 * span, 0.06 * span, -0.22 * span, -0.06 * span, 0, -0.10 * span);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.05 * span,
    bevelEnabled: true,
    bevelThickness: 0.045 * span,
    bevelSize: 0.04 * span,
    bevelSegments: 4,
    curveSegments: 18,
  });
  geo.center();
  geo.computeVertexNormals();
  return geo;
}

function createWingGeo(span = 1) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.bezierCurveTo(0.10 * span, 0.34 * span, 0.40 * span, 0.56 * span, 0.70 * span, 0.58 * span);
  s.quadraticCurveTo(0.62 * span, 0.42 * span, 0.66 * span, 0.30 * span);
  s.quadraticCurveTo(0.52 * span, 0.26 * span, 0.50 * span, 0.12 * span);
  s.quadraticCurveTo(0.36 * span, 0.12 * span, 0.30 * span, -0.02 * span);
  s.quadraticCurveTo(0.14 * span, -0.06 * span, 0, 0);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.03 * span,
    bevelEnabled: true,
    bevelThickness: 0.03 * span,
    bevelSize: 0.03 * span,
    bevelSegments: 3,
    curveSegments: 14,
  });
  geo.translate(0, 0, -0.015 * span);
  geo.computeVertexNormals();
  return geo;
}

/** 鸭翅 / 鲸鳍：沿 +y（0→1）由根部到末端的扁平渐变桨叶，宽在 x、薄在 z。 */
function createFinBladeGeo() {
  return createDeformedSphereGeo(24, 18, (x, y, z, o) => {
    const u = (y + 1) * 0.5;
    const w = 0.62 + 0.38 * Math.sin(Math.PI * clamp(u * 0.9 + 0.08, 0, 1));
    o[0] = x * 0.5 * w;
    o[1] = y * 0.5;
    o[2] = z * 0.17 * w;
  });
}

function addOutlined(parent, geo, fillMat, outMat, scaleArr = [1, 1, 1], outScale = 1.06) {
  const grp = new THREE.Group();
  const m = new THREE.Mesh(geo, fillMat);
  m.scale.set(scaleArr[0], scaleArr[1], scaleArr[2]);
  const o = new THREE.Mesh(geo, outMat);
  o.scale.set(scaleArr[0] * outScale, scaleArr[1] * outScale, scaleArr[2] * outScale);
  grp.add(m, o);
  parent.add(grp);
  return grp;
}

function orientToNormal(obj, n) {
  obj.quaternion.setFromUnitVectors(V(0, 1, 0), n.clone().normalize());
}

function ellipsoidNormal(r, x, y, z) {
  return V(x / (r[0] * r[0]), y / (r[1] * r[1]), z / (r[2] * r[2])).normalize();
}

/** 物种雕塑几何工厂（供单测校验法线朝向 / 退化三角形 / NaN）。 */
export const ARCHETYPE_GEOMETRY = {
  createDeformedSphereGeo,
  createSuperEllipsoidGeo,
  createTaperedMuzzleGeo,
  createTaperedTubeGeo,
  createRoundedSpikeGeo,
  createFlukeGeo,
  createWingGeo,
  createFinBladeGeo,
};

/** 与 createCustomLive 内 SHOULDER / REST_BASE 一致（upper 空间，未乘 bodyScale）。 */
export const ARCHETYPE_LIMB_ANCHORS = {
  shoulder: [0.44, 1.44, 0.22],
  rest: [0.26, 0.14, 0.80],
};

const CAT_LIMB = { mode: "arm", armRadius: 0.145, hand: [0.21, 0.13, 0.25], handMat: "secondary", segMat: "primary" };

const SPECIES_LIMBS = {
  capybara: { mode: "arm", armRadius: 0.165, hand: [0.22, 0.15, 0.24], handMat: "secondary", segMat: "primary" },
  shiba: { mode: "arm", armRadius: 0.145, hand: [0.21, 0.14, 0.25], handMat: "secondary", segMat: "primary" },
  bunny: { mode: "arm", armRadius: 0.13, hand: [0.18, 0.12, 0.21], handMat: "secondary", segMat: "primary" },
  bear: { mode: "arm", armRadius: 0.175, hand: [0.25, 0.16, 0.28], handMat: "secondary", segMat: "primary", pads: true },
  dragon: { mode: "arm", armRadius: 0.15, hand: [0.21, 0.14, 0.24], handMat: "secondary", segMat: "primary", claws: true },
  duck: { mode: "fin", finWidth: 0.34, hand: [0.24, 0.085, 0.27], handMat: "primary", feather: true },
  whale: { mode: "fin", finWidth: 0.30, hand: [0.23, 0.075, 0.21], handMat: "secondary" },
  robot: { mode: "arm", armRadius: 0.105, hand: [0.15, 0.15, 0.15], handMat: "secondary", segMat: "secondary", joint: true, claw: true, reach: 0.06 },
};

/** 手部外表面采样方向（斐波那契球面），用于托腮锚点的精确贴合求解。 */
const HAND_SAMPLE_DIRS = Array.from({ length: 72 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 72;
  const r = Math.sqrt(1 - y * y);
  const a = i * Math.PI * (3 - Math.sqrt(5));
  return [Math.cos(a) * r, y, Math.sin(a) * r];
});

/** 托腮锚点求解：从猫骨架基准位出发，按代价从小到大外推（侧向 / 前向），直到爪外表面与头部全部隐式体积保持安全余量。 */
function solveThinkAnchors(rig) {
  const { headR, bs, headVols, limb, headRotScale } = rig;
  const margin = 0.03;
  const hr = limb.hand.map((r) => r * bs + (limb.reach || 0) + margin);
  const x0 = headR[0] * 0.66 + 0.08 * bs;
  const y0 = -headR[1] * 0.26;
  const z0 = headR[2] * 0.86 + 0.14 * bs;
  const yAmp = 0.016;
  const e = new THREE.Euler();
  const q = new THREE.Quaternion();
  const pt = V(0, 0, 0);
  const qs = THINK_HEAD_POSES.map(([nod, turn, tilt]) => {
    e.set(nod * headRotScale, turn * headRotScale, tilt * headRotScale);
    return new THREE.Quaternion().setFromEuler(e).invert();
  });
  const featureVols = headVols.filter((v) => v.name !== "head" && !v.soft);
  const limbR = (limb.mode === "fin" ? limb.finWidth * 0.32 : limb.armRadius) * bs + 0.01;
  const [sx0, sy0, sz0] = ARCHETYPE_LIMB_ANCHORS.shoulder;
  const sh = V(sx0 * bs, sy0 * bs - rig.headY, sz0 * bs - rig.headZ);
  const el = V(0, 0, 0);
  const seg = V(0, 0, 0);
  const pw = V(0, 0, 0);
  const limbClear = (x, y, z, qi) => {
    pw.set(x, y, z);
    el.copy(sh).add(pw).multiplyScalar(0.5);
    if (limb.mode !== "fin") el.add(V(0.08 * bs, 0.02 * bs, 0.16 * bs));
    for (let u = 0.3; u <= 1.0001; u += 0.05) {
      if (limb.mode === "fin") seg.copy(sh).lerp(pw, u);
      else if (u < 0.5) seg.copy(sh).lerp(el, u * 2);
      else seg.copy(el).lerp(pw, (u - 0.5) * 2);
      seg.applyQuaternion(qi);
      for (const v of featureVols) {
        if (archetypeVolumeContains(v, seg.x, seg.y, seg.z, limbR)) return false;
      }
    }
    return true;
  };
  const clear = (x, y, z) => {
    for (const qi of qs) {
      if (!limbClear(x, y, z, qi)) return false;
      for (const dy of [-yAmp, 0, yAmp]) {
        for (const d of HAND_SAMPLE_DIRS) {
          pt.set(x + d[0] * hr[0], y + dy + d[1] * hr[1], z + d[2] * hr[2]).applyQuaternion(qi);
          for (const v of headVols) {
            if (archetypeVolumeContains(v, pt.x, pt.y, pt.z)) return false;
          }
        }
      }
    }
    return true;
  };
  const wx = rig.thinkCost?.[0] ?? 1;
  const wz = rig.thinkCost?.[1] ?? 1;
  const wy = rig.thinkCost?.[2] ?? 1.5;
  const cands = [];
  for (let ix = 0; ix <= 30; ix++) {
    for (let iz = 0; iz <= 30; iz++) {
      for (let iy = 0; iy <= 8; iy++) cands.push([ix * 0.03, iz * 0.03, iy * 0.03, ix * 0.03 * wx + iz * 0.03 * wz + iy * 0.03 * wy]);
    }
  }
  cands.sort((a, b) => a[3] - b[3]);
  let x = x0 + 0.9;
  let y = y0;
  let z = z0 + 0.9;
  for (const [dx, dz, dy] of cands) {
    if (clear(x0 + dx, y0 - dy, z0 + dz)) {
      x = x0 + dx;
      y = y0 - dy;
      z = z0 + dz;
      break;
    }
  }
  q.identity();
  // 反解为 frame() 托腮公式的锚点参数：thinkX = rx*0.66 + 0.08*bs；thinkY = headY - topY*0.26；thinkZ = headZ + frontZ*0.86 + 0.14*bs
  return {
    rx: round3((x - 0.08 * bs) / 0.66),
    topY: round3(-y / 0.26),
    frontZ: round3((z - 0.14 * bs) / 0.86),
  };
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

/**
 * 物种骨架度量（纯函数，可在 Node 单测中直接调用）：返回头身半径与位置、五官落点、头部隐式碰撞体、
 * 托腮安全锚点（thinkAnchors）、四肢规格与各物种雕塑参数。`cat` 分支与旧版逐项一致。
 */
export function computeBodyArchetypeRig(rawBp) {
  const bp = rawBp && rawBp.body && rawBp.parts ? rawBp : normalizePetBlueprint(rawBp);
  const species = SPECIES_SET.has(bp.body?.bodyArchetype) ? bp.body.bodyArchetype : "cat";
  const arch = ARCH_PRESETS[bp.body.archetype] || ARCH_PRESETS.chubby;
  const hs = bp.body.headScale;
  const bs = bp.body.bodyScale;
  const ch = bp.body.chubbiness;

  if (species === "cat") {
    const headR = [arch.headR[0] * hs * (0.9 + ch * 0.1), arch.headR[1] * hs, arch.headR[2] * hs * (0.9 + ch * 0.1)];
    const bodyR = [arch.bodyR[0] * bs * ch, arch.bodyR[1] * bs, arch.bodyR[2] * bs * ch];
    const headY = 0.6 + bodyR[1] * 1.48;
    const torsoY = bodyR[1] * 0.88;
    const faceZ = headR[2] * (arch.boxy ? 0.78 : arch.pear ? 0.99 : 0.96);
    const eyeY = headR[1] * 0.08;
    const eyeX = headR[0] * 0.36;
    const mouthY = -headR[1] * 0.22;
    const muzzleFrontZ = headR[2] * ((arch.pear ? 0.80 : 0.76) + (arch.boxy ? 0.18 : 0.32));
    const mouthZ = Math.max(faceZ + 0.03, muzzleFrontZ + 0.012);
    const neckY = headY - headR[1] * 0.86;
    const neckR = Math.min(bodyR[0], headR[0]) * 0.72;
    const headVols = [
      { name: "head", c: [0, 0, 0], r: arch.boxy ? [headR[0] * 0.78, headR[1] * 0.76, headR[2] * 0.75] : headR, p: arch.boxy ? 8 : 2 },
      { name: "muzzle", c: [0, -headR[1] * 0.24, headR[2] * (arch.pear ? 0.80 : 0.76)], r: [headR[0] * 0.62, headR[1] * 0.42, headR[2] * 0.32], p: arch.boxy ? 8 : 2 },
    ];
    const catRig = {
      species, arch, hs, bs, ch, headR, bodyR, headY, torsoY, faceZ, eyeY, eyeX, mouthY, mouthZ, neckY, neckR,
      headZ: 0.14,
      torsoZ: -0.04,
      headVols,
      limb: CAT_LIMB,
      headRotScale: 1,
      speciesNose: false,
    };
    // 托腮锚点：旧版姿态已安全时原样返回（零变化）；否则最小外推避开猫吻边缘
    catRig.thinkAnchors = solveThinkAnchors(catRig);
    return catRig;
  }

  const base = BODY_ARCHETYPE_RADII[species];
  const headR = [base.headR[0] * hs * (0.9 + ch * 0.1), base.headR[1] * hs, base.headR[2] * hs * (0.9 + ch * 0.1)];
  const bodyR = [base.bodyR[0] * bs * ch, base.bodyR[1] * bs, base.bodyR[2] * bs * ch];
  const [hx, hy, hz] = headR;
  const [bx, by, bz] = bodyR;
  const rig = {
    species, arch, hs, bs, ch, headR, bodyR,
    headZ: 0.14,
    torsoZ: -0.04,
    headP: 2,
    bodyP: 2,
    bodyPear: 0,
    headRotScale: 1,
    speciesNose: true,
    limb: SPECIES_LIMBS[species],
    thinkCost: [1, 1],
    feature: {},
  };
  let torsoY = by * 0.88;
  let headY = 0.6 + by * 1.48;
  let eyeXn = 0.38;
  let eyeYn = 0.10;
  let muzzle = null;
  let mouthDy = -0.45;
  const extraVols = [];

  if (species === "capybara") {
    rig.headP = 3.0;
    rig.bodyP = 2.4;
    rig.bodyPear = 0.16;
    headY = 0.6 + by * 1.42;
    rig.headZ = 0.12;
    eyeXn = 0.42;
    eyeYn = 0.34;
    muzzle = { name: "muzzle", c: [0, -hy * 0.24, hz * 0.92], r: [hx * 0.62, hy * 0.50, hz * 0.56], p: 3.0, mat: "primary" };
    mouthDy = -0.42;
    rig.feature.nosePad = { c: [0, muzzle.c[1] + muzzle.r[1] * 0.50, 0], r: [muzzle.r[0] * 0.66, hy * 0.13, hz * 0.15] };
  } else if (species === "shiba") {
    eyeXn = 0.37;
    eyeYn = 0.14;
    muzzle = { name: "muzzle", c: [0, -hy * 0.24, hz * 0.84], r: [hx * 0.34, hy * 0.32, hz * 0.44], taper: 0.34, mat: "secondary" };
    mouthDy = -0.52;
    rig.feature.cheeks = { c: [hx * 0.58, -hy * 0.20, hz * 0.42], r: [hx * 0.38, hy * 0.32, hz * 0.42] };
    rig.feature.mask = { c: [0, -hy * 0.18, hz * 0.46], r: [hx * 0.50, hy * 0.44, hz * 0.52] };
    // 蓬松颊毛为软质体积：爪面绝不穿入，前臂允许从颊毛下缘轻贴经过（托腮的自然姿态）
    extraVols.push({ name: "cheekL", soft: true, c: [-rig.feature.cheeks.c[0], rig.feature.cheeks.c[1], rig.feature.cheeks.c[2]], r: rig.feature.cheeks.r });
    extraVols.push({ name: "cheekR", soft: true, c: rig.feature.cheeks.c, r: rig.feature.cheeks.r });
    extraVols.push({ name: "mask", c: rig.feature.mask.c, r: rig.feature.mask.r });
  } else if (species === "bunny") {
    rig.bodyPear = 0.55;
    headY = 0.6 + by * 1.38;
    eyeXn = 0.38;
    eyeYn = 0.08;
    rig.speciesNose = true;
    muzzle = { name: "muzzle", c: [0, -hy * 0.27, hz * 0.80], r: [hx * 0.30, hy * 0.20, hz * 0.26], mat: "secondary", puffs: true };
    mouthDy = -0.70;
    rig.feature.puffs = [-1, 1].map((sx) => ({
      name: sx < 0 ? "puffL" : "puffR",
      c: [sx * muzzle.r[0] * 0.44, muzzle.c[1], muzzle.c[2] + muzzle.r[2] * 0.24],
      r: [muzzle.r[0] * 0.56, muzzle.r[1] * 0.86, muzzle.r[2] * 0.70],
    }));
  } else if (species === "bear") {
    headY = 0.6 + by * 1.46;
    rig.bodyP = 2.2;
    eyeXn = 0.33;
    eyeYn = 0.16;
    muzzle = { name: "muzzle", c: [0, -hy * 0.28, hz * 0.82], r: [hx * 0.40, hy * 0.36, hz * 0.42], mat: "secondary" };
    mouthDy = -0.50;
  } else if (species === "dragon") {
    eyeXn = 0.38;
    eyeYn = 0.20;
    muzzle = { name: "snout", c: [0, -hy * 0.22, hz * 0.80], r: [hx * 0.50, hy * 0.36, hz * 0.46], mat: "primary" };
    rig.feature.jaw = { c: [0, -hy * 0.40, hz * 0.74], r: [hx * 0.42, hy * 0.18, hz * 0.40] };
    extraVols.push({ name: "jaw", c: rig.feature.jaw.c, r: rig.feature.jaw.r });
    mouthDy = -0.55;
  } else if (species === "duck") {
    torsoY = by * 0.86;
    headY = torsoY + by * 1.02;
    rig.headZ = 0.12;
    rig.headRotScale = 0.7;
    eyeXn = 0.40;
    eyeYn = 0.22;
    rig.speciesNose = true;
    rig.feature.bill = {
      upper: { c: [0, -hy * 0.15, hz * 0.88], r: [hx * 0.50, hy * 0.14, hz * 0.42] },
      lower: { c: [0, -hy * 0.29, hz * 0.82], r: [hx * 0.42, hy * 0.10, hz * 0.36] },
    };
    extraVols.push({ name: "billUpper", ...rig.feature.bill.upper });
    extraVols.push({ name: "billLower", c: [0, rig.feature.bill.lower.c[1] - 0.03, rig.feature.bill.lower.c[2]], r: [rig.feature.bill.lower.r[0], rig.feature.bill.lower.r[1] + 0.05, rig.feature.bill.lower.r[2]] });
  } else if (species === "whale") {
    torsoY = by * 0.94;
    headY = torsoY + by * 0.80;
    rig.headZ = 0.08;
    rig.headRotScale = 0.45;
    eyeXn = 0.46;
    eyeYn = -0.02;
    rig.speciesNose = true;
    rig.thinkCost = [1.2, 0.8];
  } else if (species === "robot") {
    rig.headP = 5;
    rig.bodyP = 4;
    torsoY = by * 0.88;
    headY = torsoY + by + hy * 0.90;
    eyeXn = 0.30;
    eyeYn = 0.12;
    rig.speciesNose = true;
    rig.thinkCost = [1, 3];
    rig.feature.bezel = { c: [0, 0, hz - 0.02], r: [hx * 0.84, hy * 0.80, 0.07 * hs], p: 6 };
    rig.feature.screen = { c: [0, 0, hz + 0.01], r: [hx * 0.72, hy * 0.66, 0.05 * hs], p: 5 };
    extraVols.push({ name: "bezel", ...rig.feature.bezel });
    extraVols.push({ name: "screen", ...rig.feature.screen });
    extraVols.push({ name: "knobs", c: [hx + 0.03 * hs, -hy * 0.02, hz * 0.18], r: [0.07 * hs, hy * 0.42, 0.10 * hs], p: 4 });
  }

  const headVol = { name: "head", c: [0, 0, 0], r: headR, p: rig.headP };
  const headVols = [headVol, ...(muzzle ? [muzzle] : []), ...extraVols];
  rig.headVols = headVols;
  rig.muzzle = muzzle;

  const eyeX = hx * eyeXn;
  const eyeY = hy * eyeYn;
  let faceZ;
  if (species === "robot") {
    faceZ = rig.feature.screen.c[2] + rig.feature.screen.r[2] + 0.004;
  } else {
    faceZ = frontSurfaceZ([headVol, ...extraVols.filter((v) => v.name === "mask")], eyeX, eyeY, hz * 0.9) + 0.02;
  }
  let mouthY;
  let mouthZ;
  if (muzzle) {
    mouthY = muzzle.c[1] + muzzle.r[1] * mouthDy;
    mouthZ = frontSurfaceZ([muzzle], 0, mouthY, muzzle.c[2] + muzzle.r[2] * 0.8) + 0.012;
    rig.noseAt = {
      y: muzzle.c[1] + muzzle.r[1] * (species === "capybara" ? 0.50 : species === "bunny" ? 0.62 : 0.42),
    };
    rig.noseAt.z = frontSurfaceZ([muzzle], 0, rig.noseAt.y, muzzle.c[2] + muzzle.r[2]);
    if (rig.feature.puffs) {
      // 兔吻由两团奶油鼓包组成：嘴与鼻贴合真实鼓包 / 头部表面，而非外包体积
      const surf = [headVol, ...rig.feature.puffs];
      mouthZ = frontSurfaceZ(surf, 0, mouthY, mouthZ) + 0.012;
      rig.noseAt.z = frontSurfaceZ(surf, 0, rig.noseAt.y, rig.noseAt.z);
    }
  } else if (species === "duck") {
    mouthY = rig.feature.bill.lower.c[1];
    mouthZ = rig.feature.bill.lower.c[2] + rig.feature.bill.lower.r[2];
  } else if (species === "robot") {
    mouthY = -hy * 0.26;
    mouthZ = faceZ;
  } else {
    mouthY = -hy * 0.30;
    mouthZ = frontSurfaceZ([headVol], 0, mouthY, hz) + 0.012;
  }
  const blushX = hx * (species === "shiba" ? 0.62 : species === "bear" ? 0.58 : 0.56);
  const blushY = -hy * (species === "robot" ? 0.12 : species === "whale" ? 0.18 : 0.12);
  const blushZ = species === "robot"
    ? faceZ
    : frontSurfaceZ(headVols.filter((v) => v.name === "head" || v.name.startsWith("cheek")), blushX, blushY, hz * 0.8) + 0.004;
  rig.blush = { x: species === "robot" ? hx * 0.50 : blushX, y: blushY, z: blushZ };

  // 眼镜平面：取镜片覆盖区域的最前表面 + 安全余量，绝不被吻部 / 鸭喙顶穿
  let fwZ = faceZ + 0.075;
  for (const sx of [-1, 1]) {
    for (const ox of [-0.16, 0, 0.16]) {
      for (const oy of [-0.12, 0, 0.12]) {
        fwZ = Math.max(fwZ, frontSurfaceZ(headVols, sx * eyeX + ox * hs, eyeY + oy * hs, -1) + 0.03);
      }
    }
  }
  rig.facewearZ = Math.min(fwZ, faceZ + 0.26);

  const torsoZ = rig.torsoZ;
  const bodyVolUpper = { c: [0, torsoY, torsoZ], r: bodyR, p: rig.bodyP };
  const headVolUpper = { c: [0, headY, rig.headZ], r: headR, p: rig.headP };
  const neckY = species === "whale" ? headY - hy * 0.70 : species === "duck" ? headY - hy * 0.78 : headY - hy * 0.86;
  const neckHalf = Math.max(seHalfWidthAt(bodyVolUpper, neckY), seHalfWidthAt(headVolUpper, neckY));
  const neckR = species === "robot"
    ? Math.min(bx, hx) * 0.72
    : clamp(neckHalf * 0.90, Math.min(bx, hx) * 0.6, Math.max(bx, hx) * 0.98);

  Object.assign(rig, { headY, torsoY, faceZ, eyeY, eyeX, mouthY, mouthZ, neckY, neckR });
  if (rig.limb.mode === "fin") {
    // 鸭翅 / 鲸鳍静息时收拢贴在身体两侧（侧前方），而非像爪子一样落在身前
    rig.limb = { ...rig.limb, rest: [bx * 0.98 + 0.06 * bs, torsoY - by * 0.12, rig.torsoZ + bz * 0.34] };
  }
  rig.suppressMammalEars = species === "duck" || species === "whale";
  rig.builtInTail = species === "dragon" || species === "whale" || species === "duck";
  rig.thinkAnchors = solveThinkAnchors(rig);
  return rig;
}

/**
 * 非 `cat` 物种骨架雕塑：写入 torso / headParts / back 三个分组，返回需要逐帧轻摆的节点（肉翼等）。
 * `mats` 需提供 primary / secondary / accent / accentFlat / outline / dark / darkFlat / white / cheek 及物种扩展材质
 * （nose / pleat / screen / scan / glow，见 createSpeciesExtraMats，配色热更新时由 syncSpeciesExtraMats 原地同步）。
 */
export function buildBodyArchetypeSculpt(rig, mats, groups) {
  const { species, hs, bs, headR, bodyR } = rig;
  const [hx, hy, hz] = headR;
  const [bx, by, bz] = bodyR;
  const { torso, headParts, back } = groups;
  const { primary: mP, secondary: mS, accent: mA, outline: mO, dark: mD, darkFlat: mDF, white: mW } = mats;
  const anim = [];

  // —— 躯干 ——
  const bodyGeo = rig.bodyP !== 2 || rig.bodyPear
    ? createSuperEllipsoidGeo(rig.bodyP, 40, 28, rig.bodyPear)
    : new THREE.SphereGeometry(1, 36, 26);
  addOutlined(torso, bodyGeo, mP, mO, bodyR, 1.05);
  torso.position.set(0, rig.torsoY, rig.torsoZ);

  // —— 头部外形 ——
  const headGeo = rig.headP !== 2 ? createSuperEllipsoidGeo(rig.headP, 40, 28) : new THREE.SphereGeometry(1, 40, 28);
  addOutlined(headParts, headGeo, mP, mO, headR, species === "robot" ? 1.04 : 1.05);

  const muzzle = rig.muzzle;
  const footGeo = new THREE.SphereGeometry(1, 20, 14);

  if (species === "capybara") {
    const mz = addOutlined(headParts, createSuperEllipsoidGeo(muzzle.p, 32, 24), mP, mO, muzzle.r, 1.055);
    mz.position.set(...muzzle.c);
    const np = rig.feature.nosePad;
    const noseMat = mats.nose;
    const pad = new THREE.Mesh(createSuperEllipsoidGeo(2.6, 24, 16), noseMat);
    pad.scale.set(np.r[0], np.r[1], np.r[2]);
    pad.position.set(0, np.c[1], frontSurfaceZ([muzzle], 0, np.c[1], muzzle.c[2] + muzzle.r[2]) - np.r[2] * 0.55);
    headParts.add(pad);
    for (const s of [-1, 1]) {
      const nostril = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), mDF);
      nostril.scale.set(0.045 * hs, 0.022 * hs, 0.02 * hs);
      nostril.rotation.z = s * 0.35;
      nostril.position.set(s * np.r[0] * 0.46, np.c[1] + 0.005, pad.position.z + np.r[2] * 0.92);
      headParts.add(nostril);
    }
    // 吐司身上的浅色肚皮 + 短胖小脚
    const belly = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 18), mS);
    belly.scale.set(bx * 0.60, by * 0.58, bz * 0.34);
    belly.position.set(0, -by * 0.14, bz * 0.76);
    torso.add(belly);
    for (const s of [-1, 1]) {
      const f = addOutlined(torso, footGeo, mP, mO, [0.24 * bs, 0.13 * bs, 0.28 * bs], 1.08);
      f.position.set(s * bx * 0.52, -by * 0.86, bz * 0.50);
    }
  } else if (species === "shiba") {
    const mask = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), mS);
    mask.scale.set(...rig.feature.mask.r);
    mask.position.set(...rig.feature.mask.c);
    headParts.add(mask);
    for (const s of [-1, 1]) {
      const ck = rig.feature.cheeks;
      const cheek = addOutlined(headParts, new THREE.SphereGeometry(1, 24, 18), mS, mO, ck.r, 1.05);
      cheek.position.set(s * ck.c[0], ck.c[1], ck.c[2]);
    }
    const mz = addOutlined(headParts, createTaperedMuzzleGeo(muzzle.taper), mS, mO, muzzle.r, 1.06);
    mz.position.set(...muzzle.c);
    const nose = addOutlined(headParts, new THREE.SphereGeometry(1, 16, 12), mD, mO, [0.085 * hs, 0.062 * hs, 0.06 * hs], 1.1);
    nose.position.set(0, rig.noseAt.y, rig.noseAt.z + 0.015);
    // 心形眉点
    for (const s of [-1, 1]) {
      const brow = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), mS);
      brow.scale.set(0.075 * hs, 0.05 * hs, 0.04 * hs);
      brow.position.set(s * hx * 0.26, hy * 0.40, frontSurfaceZ([{ c: [0, 0, 0], r: headR }], s * hx * 0.26, hy * 0.40, hz * 0.8));
      headParts.add(brow);
    }
    const chest = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 18), mS);
    chest.scale.set(bx * 0.54, by * 0.52, bz * 0.40);
    chest.position.set(0, by * 0.18, bz * 0.66);
    torso.add(chest);
    for (const s of [-1, 1]) {
      const f = addOutlined(torso, footGeo, mS, mO, [0.22 * bs, 0.14 * bs, 0.30 * bs], 1.08);
      f.position.set(s * bx * 0.54, -by * 0.80, bz * 0.52);
    }
  } else if (species === "bunny") {
    const pinkNose = mats.cheek;
    for (const pf of rig.feature.puffs) {
      const puff = addOutlined(headParts, new THREE.SphereGeometry(1, 18, 14), mS, mO, pf.r, 1.07);
      puff.position.set(...pf.c);
    }
    const nose = addOutlined(headParts, new THREE.SphereGeometry(1, 14, 10), pinkNose, mO, [0.05 * hs, 0.036 * hs, 0.035 * hs], 1.12);
    nose.position.set(0, rig.noseAt.y + 0.01, rig.noseAt.z + 0.012);
    const belly = new THREE.Mesh(createSuperEllipsoidGeo(2, 24, 18, 0.4), mS);
    belly.scale.set(bx * 0.58, by * 0.60, bz * 0.36);
    belly.position.set(0, -by * 0.18, bz * 0.74);
    torso.add(belly);
    for (const s of [-1, 1]) {
      const f = addOutlined(torso, footGeo, mS, mO, [0.20 * bs, 0.12 * bs, 0.38 * bs], 1.08);
      f.position.set(s * bx * 0.46, -by * 0.88, bz * 0.56);
    }
  } else if (species === "bear") {
    const mz = addOutlined(headParts, new THREE.SphereGeometry(1, 30, 22), mS, mO, muzzle.r, 1.05);
    mz.position.set(...muzzle.c);
    const nose = addOutlined(headParts, createSuperEllipsoidGeo(2.4, 20, 14), mD, mO, [0.12 * hs, 0.08 * hs, 0.075 * hs], 1.08);
    nose.position.set(0, rig.noseAt.y, rig.noseAt.z - 0.01);
    const hi = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), mW);
    hi.scale.set(0.035 * hs, 0.018 * hs, 0.01);
    hi.position.set(-0.035 * hs, rig.noseAt.y + 0.04 * hs, rig.noseAt.z + 0.06 * hs);
    headParts.add(hi);
    const belly = new THREE.Mesh(new THREE.SphereGeometry(1, 26, 20), mS);
    belly.scale.set(bx * 0.66, by * 0.64, bz * 0.36);
    belly.position.set(0, -by * 0.10, bz * 0.74);
    torso.add(belly);
    for (const s of [-1, 1]) {
      const f = addOutlined(torso, footGeo, mP, mO, [0.27 * bs, 0.15 * bs, 0.32 * bs], 1.07);
      f.position.set(s * bx * 0.50, -by * 0.84, bz * 0.50);
      const pad = new THREE.Mesh(footGeo, mS);
      pad.scale.set(0.16 * bs, 0.10 * bs, 0.05 * bs);
      pad.position.set(s * bx * 0.50, -by * 0.86, bz * 0.50 + 0.30 * bs);
      torso.add(pad);
    }
  } else if (species === "dragon") {
    const sn = addOutlined(headParts, new THREE.SphereGeometry(1, 30, 22), mP, mO, muzzle.r, 1.05);
    sn.position.set(...muzzle.c);
    const jaw = addOutlined(headParts, new THREE.SphereGeometry(1, 24, 16), mS, mO, rig.feature.jaw.r, 1.05);
    jaw.position.set(...rig.feature.jaw.c);
    for (const s of [-1, 1]) {
      const ny = muzzle.c[1] + muzzle.r[1] * 0.50;
      const nx = s * muzzle.r[0] * 0.34;
      const nostril = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), mDF);
      nostril.scale.set(0.035 * hs, 0.026 * hs, 0.02 * hs);
      nostril.position.set(nx, ny, frontSurfaceZ([muzzle], nx, ny, muzzle.c[2]) - 0.004);
      headParts.add(nostril);
      // 俏皮龙颊小鳍
      const frill = addOutlined(headParts, createRoundedSpikeGeo(), mA, mO, [0.16 * hs, 0.22 * hs, 0.08 * hs], 1.1);
      frill.position.set(s * hx * 0.92, -hy * 0.12, hz * 0.06);
      frill.rotation.set(0, 0, -s * 1.85);
    }
    // 背棘：后脑 2 枚（头组） + 脊背 3 枚（躯干组），由大到小渐变
    const spikeGeo = createRoundedSpikeGeo();
    const headSpikes = [[0.60, -0.70, 0.17], [0.08, -1.0, 0.20]];
    for (const [ny, nz, sz] of headSpikes) {
      const y = hy * ny;
      const z = hz * nz * Math.sqrt(Math.max(0.05, 1 - ny * ny));
      const sp = addOutlined(headParts, spikeGeo, mA, mO, [sz * 0.55 * hs, sz * hs, sz * 1.0 * hs], 1.1);
      sp.position.set(0, y, z * 0.96);
      orientToNormal(sp, ellipsoidNormal(headR, 0, y, z));
    }
    const bodySpikes = [[0.62, 0.24], [0.26, 0.22], [-0.12, 0.19], [-0.46, 0.15]];
    for (const [ny, sz] of bodySpikes) {
      const y = by * ny;
      const z = -bz * Math.sqrt(Math.max(0.05, 1 - ny * ny));
      const sp = addOutlined(torso, spikeGeo, mA, mO, [sz * 0.55 * bs, sz * bs, sz * bs], 1.1);
      sp.position.set(0, y, z * 0.96);
      orientToNormal(sp, ellipsoidNormal(bodyR, 0, y, z));
    }
    // 横纹圆肚皮
    const plateGeo = new THREE.SphereGeometry(1, 24, 16);
    const plates = [[0.32, 0.70], [0.02, 0.76], [-0.30, 0.70], [-0.58, 0.56]];
    for (const [ny, w] of plates) {
      const y = by * ny;
      const zs = bz * Math.sqrt(Math.max(0.05, 1 - ny * ny));
      const pl = addOutlined(torso, plateGeo, mS, mO, [bx * w * 0.80, by * 0.17, bz * 0.30], 1.04);
      pl.position.set(0, y, zs - bz * 0.22);
    }
    // 小肉翼（背部两侧，随呼吸 / 打字轻扇）
    const wingGeo = createWingGeo(1);
    for (const s of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(s * bx * 0.40, by * 0.42, -bz * 0.80);
      const w = addOutlined(pivot, wingGeo, mA, mO, [s * 0.92 * bs, 0.92 * bs, 1], 1.0);
      const wo = w.children[1];
      wo.scale.set(s * 0.92 * bs * 1.06, 0.92 * bs * 1.06, 1.6);
      wo.position.set(-s * 0.02, -0.02, 0);
      pivot.rotation.set(0.25, s * 0.55, s * 0.22);
      pivot.userData = { kind: "wing", side: s, baseRy: s * 0.55, baseRz: s * 0.22 };
      back.add(pivot);
      anim.push(pivot);
    }
    for (const s of [-1, 1]) {
      const f = addOutlined(torso, footGeo, mP, mO, [0.24 * bs, 0.14 * bs, 0.30 * bs], 1.08);
      f.position.set(s * bx * 0.54, -by * 0.82, bz * 0.50);
      for (const c of [-1, 0, 1]) {
        const claw = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), mW);
        claw.scale.set(0.045 * bs, 0.04 * bs, 0.05 * bs);
        claw.position.set(s * bx * 0.54 + c * 0.09 * bs, -by * 0.84, bz * 0.50 + 0.28 * bs);
        torso.add(claw);
      }
    }
  } else if (species === "duck") {
    // 头身一体：颈部填充圆润过渡，绝不细掐
    const neckFill = addOutlined(torso, new THREE.SphereGeometry(1, 30, 22), mP, mO, [bx * 0.70, by * 0.42, bz * 0.74], 1.04);
    neckFill.position.set(0, by * 0.74, (rig.headZ - rig.torsoZ) * 0.5);
    const belly = new THREE.Mesh(createSuperEllipsoidGeo(2, 26, 20, 0.25), mS);
    belly.scale.set(bx * 0.64, by * 0.58, bz * 0.38);
    belly.position.set(0, -by * 0.18, bz * 0.72);
    torso.add(belly);
    // 贴身收拢的侧翼
    for (const s of [-1, 1]) {
      const fold = addOutlined(torso, createDeformedSphereGeo(22, 16, (x, y, z, o) => {
        o[0] = x;
        o[1] = y;
        o[2] = z * (1 - 0.35 * smooth(-0.2, 1, -z));
      }), mP, mO, [0.16 * bs, by * 0.42, bz * 0.62], 1.06);
      fold.position.set(s * bx * 0.90, by * 0.02, -bz * 0.10);
      fold.rotation.set(0.28, 0, s * 0.16);
    }
    // 橙黄扁平鸭掌（三趾蹼）
    const billMat = mats.accent;
    for (const s of [-1, 1]) {
      const g = new THREE.Group();
      g.position.set(s * bx * 0.44, -by * 0.94, bz * 0.46);
      g.rotation.y = -s * 0.18;
      addOutlined(g, footGeo, billMat, mO, [0.20 * bs, 0.06 * bs, 0.24 * bs], 1.1);
      for (const c of [-1, 0, 1]) {
        const toe = addOutlined(g, footGeo, billMat, mO, [0.075 * bs, 0.05 * bs, 0.10 * bs], 1.1);
        toe.position.set(c * 0.12 * bs, 0, 0.21 * bs - Math.abs(c) * 0.03 * bs);
      }
      torso.add(g);
    }
    // 小翘尾羽
    const featherGeo = createRoundedSpikeGeo();
    for (const [dx, sz, rz] of [[0, 0.30, 0], [-0.1, 0.22, 0.45], [0.1, 0.22, -0.45]]) {
      const f = addOutlined(torso, featherGeo, mP, mO, [sz * 0.7 * bs, sz * bs, sz * 0.35 * bs], 1.08);
      f.position.set(dx * bs, -by * 0.20, -bz * 0.90);
      f.rotation.set(-1.05, 0, rz);
    }
  } else if (species === "whale") {
    // 头身相融的水滴鲸体：躯干与头部之间的腰线填充
    const waist = addOutlined(torso, new THREE.SphereGeometry(1, 32, 24), mP, mO, [bx * 0.98, by * 0.60, bz * 1.0], 1.04);
    waist.position.set(0, by * 0.56, (rig.headZ - rig.torsoZ) * 0.5);
    // 浅色褶纹腹面（从下颌一直延伸到腹部）
    const bellyR = [bx * 0.64, by * 0.70, bz * 0.46];
    const bellyC = [0, -by * 0.20, bz * 0.58];
    const belly = new THREE.Mesh(new THREE.SphereGeometry(1, 30, 22), mS);
    belly.scale.set(...bellyR);
    belly.position.set(...bellyC);
    torso.add(belly);
    const pleatMat = mats.pleat;
    for (const ny of [0.52, 0.24, -0.04, -0.32]) {
      const k = Math.sqrt(Math.max(0.05, 1 - ny * ny));
      const arc = new THREE.Mesh(new THREE.TorusGeometry(1, 0.012, 6, 28, Math.PI * 0.62), pleatMat);
      arc.rotation.set(Math.PI / 2, 0, Math.PI * 0.19);
      arc.scale.set(bellyR[0] * k * 0.98, bellyR[2] * k * 1.02, 1 / bs);
      arc.position.set(0, bellyC[1] + bellyR[1] * ny, bellyC[2]);
      torso.add(arc);
    }
    // 头顶小喷水孔（低矮贴合，不影响头饰）
    const hole = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), mDF);
    hole.scale.set(0.06 * hs, 0.018 * hs, 0.035 * hs);
    hole.position.set(0, hy * 0.995, -hz * 0.18);
    headParts.add(hole);
  } else if (species === "robot") {
    const bz0 = rig.feature.bezel;
    const scr = rig.feature.screen;
    const bezelMat = mS;
    const bez = addOutlined(headParts, createSuperEllipsoidGeo(bz0.p, 36, 24), bezelMat, mO, bz0.r, 1.03);
    bez.position.set(...bz0.c);
    const screenMat = mats.screen;
    const sc = new THREE.Mesh(createSuperEllipsoidGeo(scr.p, 36, 24), screenMat);
    sc.scale.set(...scr.r);
    sc.position.set(...scr.c);
    headParts.add(sc);
    const scanMat = mats.scan;
    for (const ny of [-0.5, -0.18, 0.14, 0.46]) {
      const line = new THREE.Mesh(new THREE.BoxGeometry(scr.r[0] * 1.55, 0.008 * hs, 0.004), scanMat);
      line.position.set(0, scr.r[1] * ny, scr.c[2] + scr.r[2] + 0.001);
      headParts.add(line);
    }
    const glint = new THREE.Mesh(new THREE.BoxGeometry(0.16 * hs, 0.022 * hs, 0.004), new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.32 }));
    glint.rotation.z = 0.55;
    glint.position.set(-scr.r[0] * 0.66, scr.r[1] * 0.62, scr.c[2] + scr.r[2] + 0.003);
    headParts.add(glint);
    // 侧面旋钮 + 喇叭格栅
    for (const [ky, kr, m] of [[0.22, 0.085, mA], [-0.26, 0.07, mS]]) {
      const knob = addOutlined(headParts, new THREE.CylinderGeometry(1, 1, 1, 22), m, mO, [kr * hs, 0.06 * hs, kr * hs], 1.1);
      knob.rotation.z = Math.PI / 2;
      knob.position.set(hx + 0.025 * hs, hy * ky, hz * 0.18);
      const tick = new THREE.Mesh(new THREE.BoxGeometry(0.012, kr * hs * 1.2, 0.02 * hs), mDF);
      tick.position.set(hx + 0.058 * hs, hy * ky + kr * hs * 0.3, hz * 0.18);
      headParts.add(tick);
    }
    for (const ny of [0.2, 0, -0.2]) {
      const slot = new THREE.Mesh(new THREE.CapsuleGeometry(0.014 * hs, 0.16 * hs, 4, 8), mDF);
      slot.rotation.x = Math.PI / 2;
      slot.position.set(-hx - 0.004, hy * ny, hz * 0.1);
      headParts.add(slot);
    }
    // 机身：圆角方块 + 胸口仪表块与柔光指示灯
    const panelR = [bx * 0.60, by * 0.40, 0.07 * bs];
    const panel = addOutlined(torso, createSuperEllipsoidGeo(5, 28, 20), mS, mO, panelR, 1.04);
    panel.position.set(0, by * 0.16, bz - 0.03 * bs);
    const lightZ = bz + panelR[2] - 0.02 * bs;
    const lights = [[-0.30, null], [0, "#4ade80"], [0.30, "#fb7185"]];
    for (const [lx, fixed] of lights) {
      const lm = fixed ? new THREE.MeshBasicMaterial({ color: fixed }) : mats.accentFlat;
      const col = fixed || mats.accentFlat.color;
      const bulb = addOutlined(torso, new THREE.SphereGeometry(1, 14, 12), lm, mO, [0.055 * bs, 0.055 * bs, 0.04 * bs], 1.18);
      bulb.position.set(bx * lx, by * 0.30, lightZ);
      const halo = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.25 }));
      halo.scale.set(0.09 * bs, 0.09 * bs, 0.02 * bs);
      halo.position.set(bx * lx, by * 0.30, lightZ - 0.01);
      torso.add(halo);
    }
    const gauge = new THREE.Mesh(createSuperEllipsoidGeo(4, 20, 14), screenMat);
    gauge.scale.set(bx * 0.36, by * 0.10, 0.03 * bs);
    gauge.position.set(0, by * 0.04, lightZ - 0.01);
    torso.add(gauge);
    const needle = new THREE.Mesh(new THREE.BoxGeometry(0.012, by * 0.13, 0.01), mats.glow);
    needle.rotation.z = -0.5;
    needle.position.set(0.02, by * 0.04, lightZ + 0.02);
    torso.add(needle);
    for (const s of [-1, 1]) {
      const bolt = addOutlined(torso, new THREE.SphereGeometry(1, 12, 10), mD, mO, [0.05 * bs, 0.05 * bs, 0.05 * bs], 1.12);
      bolt.position.set(s * bx * 0.80, by * 0.62, bz * 0.62);
      const f = addOutlined(torso, createSuperEllipsoidGeo(4, 20, 14), mD, mO, [0.22 * bs, 0.12 * bs, 0.28 * bs], 1.07);
      f.position.set(s * bx * 0.50, -by * 0.96, bz * 0.36);
    }
    // 颈部关节环
    const neck = addOutlined(torso, new THREE.CylinderGeometry(1, 1, 1, 24), mD, mO, [hx * 0.40, 0.14 * bs, hz * 0.40], 1.06);
    neck.position.set(0, by * 0.98, (rig.headZ - rig.torsoZ) * 0.6);
  }

  return { anim };
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object|null} initialBlueprint
 * @param {{ context?: WebGL2RenderingContext, antialias?: boolean }} [options]
 *   `context`：调用方预先在同一 canvas 上创建好的 WebGL2 上下文（如广场共享离屏缩略图引擎），
 *   传入后 Three.js 直接复用它而不是自己再 getContext，便于调用方精确统计与托管唯一上下文。
 */
export function createCustomLive(canvas, initialBlueprint = null, options = {}) {
  let bp = normalizePetBlueprint(initialBlueprint);
  let externalTheme = null;
  const urlPerf = typeof location !== "undefined" ? new URLSearchParams(location.search).get("perf") : null;
  let initialTier = urlPerf === "low" || urlPerf === "high"
    ? urlPerf
    : ((navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4 ? "low" : "high");
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      ...(options?.context ? { context: options.context } : {}),
      alpha: true,
      antialias: typeof options?.antialias === "boolean" ? options.antialias : initialTier !== "low",
      stencil: true,
      preserveDrawingBuffer: true,
      powerPreference: initialTier === "low" ? "low-power" : "default",
    });
  } catch (err) {
    console.warn("live3d-custom unavailable", err);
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
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(31, 1, 0.1, 60);
  camera.position.set(0, 4.68, 8.6);
  camera.lookAt(0, 1.40, 0);

  const stageRoot = new THREE.Group();
  scene.add(stageRoot);

  /* ---------- 键盘 & 自适应配色 3D 鼠标 ---------- */
  const keyList = [];
  const board = new THREE.Group();
  stageRoot.add(board);
  const unitGeo = roundedSlab(UNIT - 0.028, UNIT - 0.028, 0.04, 0.09);
  const accentLabels = new Set(["ret", "`"]);
  const modLabels = new Set(["tab", "caps", "shift", "ctrl", "alt", "cmd", "del"]);

  ROWS.forEach((row, r) => {
    const units = row.reduce((sum, [, w]) => sum + w, 0);
    let cursor = -units / 2;
    for (const [label, w] of row) {
      const sx = DESK_DX - (cursor + w / 2) * UNIT;
      const sz = Z0 + (ROWS.length - 1 - r + 0.5) * UNIT;
      const group = new THREE.Group();
      group.position.set(sx, 0.02, sz);
      const base = accentLabels.has(label) ? DEFAULT_KB.accent : modLabels.has(label) ? DEFAULT_KB.mod : DEFAULT_KB.key;
      const capMat = flat(base);
      const cap = new THREE.Mesh(unitGeo, capMat);
      cap.scale.x = w;
      const face = new THREE.Mesh(
        new THREE.PlaneGeometry(Math.min(w * UNIT - 0.05, 0.46), UNIT - 0.05),
        new THREE.MeshBasicMaterial({ map: legendTexture(SHOW[label] ?? label), transparent: true }),
      );
      face.rotation.x = -Math.PI / 2;
      face.position.y = 0.094;
      group.add(cap, face);
      board.add(group);
      keyList.push({ label, x: sx, z: sz, group, capMat, base: new THREE.Color(base), lit: false });
      cursor += w;
    }
  });

  const boardW = 15.2 * UNIT + 0.24;
  const boardD = 5 * UNIT + 0.24;
  const boardDeck = new THREE.Mesh(roundedSlab(boardW + 0.06, boardD + 0.06, 0.14, 0.045), flat(DEFAULT_KB.board));
  boardDeck.position.set(DESK_DX, -0.02, Z0 + 2.5 * UNIT);
  const boardBase = new THREE.Mesh(roundedSlab(boardW, boardD, 0.12, 0.07), flat(DEFAULT_KB.deck));
  boardBase.position.set(DESK_DX, 0, Z0 + 2.5 * UNIT);
  board.add(boardDeck, boardBase);

  const MOUSE_AT = V(DESK_DX - boardW / 2 - 0.35, 0, Z0 + 1.50 * UNIT);
  const mouseContainer = new THREE.Group();
  mouseContainer.position.copy(MOUSE_AT);
  stageRoot.add(mouseContainer);
  let mouseRig = null;
  let wheel = null;

  function rebuildMouseRig() {
    disposeGroupChildren(mouseContainer);
    const kb = bp.keyboard || DEFAULT_KB;
    const outlineHex = bp.colors.outline || "#1f2b44";
    const skirtHex = kb.board || DEFAULT_KB.board;
    const palmHex = kb.mod || bp.colors.primary || DEFAULT_KB.mod;
    const btnHex = kb.key || DEFAULT_KB.key;
    const deckHex = kb.deck || DEFAULT_KB.deck;
    const accHex = kb.accent || bp.colors.accent || DEFAULT_KB.accent;
    const hitHex = kb.hit || DEFAULT_KB.hit;

    mouseRig = createDesignerMouse3D({
      at: V(0, 0, 0),
      scale: 1.07,
      rim: outlineHex,
      skirt: skirtHex,
      palm: palmHex,
      button: btnHex,
      seam: outlineHex,
      ao: deckHex,
      bezel: outlineHex,
      channel: outlineHex,
      wheel: accHex,
      wheelRing: deckHex,
      hit: hitHex,
      emblem: "star",
    });
    wheel = mouseRig.wheel;
    mouseContainer.add(mouseRig.group);
  }

  /* ---------- 宠物根节点与骨架 ---------- */
  const pet = new THREE.Group();
  pet.position.set(0, 0, PET_Z);
  pet.scale.setScalar(PET_SCALE);
  stageRoot.add(pet);

  const upper = new THREE.Group();
  pet.add(upper);

  const torso = new THREE.Group();
  const patternTorsoGroup = new THREE.Group();
  const outfitGroup = new THREE.Group();
  const tailGroup = new THREE.Group();
  const bodyBlocksGroup = new THREE.Group();
  upper.add(torso, outfitGroup, tailGroup, bodyBlocksGroup);

  const head = new THREE.Group();
  const headPartsGroup = new THREE.Group();
  const patternHeadGroup = new THREE.Group();
  const earsGroup = new THREE.Group();
  const faceGroup = new THREE.Group();
  const headAccExtraGroup = new THREE.Group();
  const headBlocksGroup = new THREE.Group();
  head.add(headPartsGroup, patternHeadGroup, earsGroup, faceGroup, headAccExtraGroup, headBlocksGroup);
  upper.add(head);

  const REST_BASE = { L: V(-0.26, 0.14, 0.80), R: V(0.26, 0.14, 0.80) };
  // 当前骨架的静息爪位（cat 等同 REST_BASE；鸭翅 / 鲸鳍收拢贴在身体两侧），臂长上限始终按 REST_BASE 计算
  const REST = { L: REST_BASE.L.clone(), R: REST_BASE.R.clone() };
  const HOVER = { L: V(-0.46, 1.06, 0.90), R: V(0.46, 1.06, 0.90) };
  const SHOULDER = { L: V(-0.44, 1.44, 0.22), R: V(0.44, 1.44, 0.22) };
  const DESK_SHOULDER = { L: V(-0.48, 1.18, 0.26), R: V(0.48, 1.18, 0.26) };

  const limbsGroup = new THREE.Group();
  upper.add(limbsGroup);

  const pawRig = {};
  for (const side of ["L", "R"]) {
    const g = new THREE.Group();
    limbsGroup.add(g);
    pawRig[side] = {
      side,
      group: g,
      armMesh: null,
      forearmMesh: null,
      elbowMesh: null,
      shoulderCapMesh: null,
      armRim: null,
      handMesh: null,
      handRim: null,
      coverShoulder: V(0, 0, 0),
      pos: REST[side].clone(),
      from: REST[side].clone(),
      to: REST[side].clone(),
      tapAt: -1e9,
      keys: new Set(),
      landed: true,
      worldX: null,
      worldZ: null,
    };
  }

  let headAnchors = { rx: 0.72, topY: 0.64, eyeY: 0.04, frontZ: 0.64, scale: 0.88 };
  // 托腮思考安全锚点：cat 骨架与 headAnchors 完全一致，其余物种骨架由 computeBodyArchetypeRig 按头 / 吻 / 喙 / 屏外框求解
  let thinkAnchors = { rx: 0.72, topY: 0.64, frontZ: 0.64 };
  let speciesAnim = [];
  let tailAnim = [];
  const rightEye = V(0, 0, 0);
  let eyeNodes = [];
  let earNodes = [];
  let tailBaseRot = new THREE.Euler(0, 0, 0);
  let customHitMeshesHead = [];
  let customHitMeshesBody = [];
  let themeCtrl = null;
  let ipVfx = null;
  let orbitAngle = 0;

  const hit = new THREE.Color(DEFAULT_KB.hit);
  const coverInkAmount = { value: 0 };
  let armOutlineState = null;
  let matBank = null;
  const sharedMats = new Set();
  let rigMetrics = null;
  const rebuildStats = { full: 0, partial: 0, materialOnly: 0, lastDirty: null };

  function disposeMatBank() {
    for (const m of sharedMats) {
      m.map?.dispose?.();
      m.dispose?.();
    }
    sharedMats.clear();
    matBank = null;
  }

  function initMatBank() {
    disposeMatBank();
    const finish = bp.parts.finish || "vinyl";
    const mOutline = rimMat(bp.colors.outline);
    const primaryCol = new THREE.Color(bp.colors.primary);
    const coverInk = deriveCoverInkColor(primaryCol, mOutline.color);
    const coverColorUniform = { value: mOutline.color.clone() };
    armOutlineState = {
      baseColor: mOutline.color.clone(),
      coverColor: coverInk,
      colorUniform: coverColorUniform,
    };
    const makeLimbOutlineMat = (restScale) => new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      stencilWrite: true,
      stencilRef: 5,
      stencilFunc: THREE.NotEqualStencilFunc,
      uniforms: {
        uColor: coverColorUniform,
        uCover: coverInkAmount,
        uRestScale: { value: restScale },
      },
      vertexShader: `
        uniform float uCover;
        uniform float uRestScale;
        void main() {
          vec4 mvRest = modelViewMatrix * vec4(position * uRestScale, 1.0);
          vec4 mvBase = modelViewMatrix * vec4(position, 1.0);
          vec3 nView = normalMatrix * normal;
          float nLen = length(nView);
          vec3 coverDir = nLen > 1e-5 ? nView / nLen : vec3(0.0, 0.0, 1.0);
          vec4 mvCover = vec4(mvBase.xyz + coverDir * 0.028 + vec3(0.0, 0.0, 0.045), 1.0);
          gl_Position = projectionMatrix * mix(mvRest, mvCover, uCover);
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

    matBank = {
      primary: createSurfaceMat(bp.colors.primary, finish),
      secondary: createSurfaceMat(bp.colors.secondary, finish),
      accent: createSurfaceMat(bp.colors.accent, finish),
      accentFlat: flat(bp.colors.accent),
      outline: mOutline,
      eye: flat(bp.colors.eye),
      cheek: flat(bp.colors.cheek),
      dark: createSurfaceMat(bp.colors.outline, finish),
      darkFlat: flat(bp.colors.outline),
      accCol: createSurfaceMat(bp.parts.accessoryColor || "#38bdf8", finish),
      accFlat: flat(bp.parts.accessoryColor || "#38bdf8"),
      outfit: createSurfaceMat(bp.parts.outfitColor || "#f43f5e", finish),
      facewear: createSurfaceMat(bp.parts.facewearColor || "#1e293b", finish),
      sunglassLens: new THREE.MeshBasicMaterial({
        color: bp.parts.facewearColor || "#1e293b",
        transparent: true,
        opacity: 0.86,
        side: THREE.DoubleSide,
      }),
      starLens: new THREE.MeshBasicMaterial({
        color: bp.parts.facewearColor || "#1e293b",
        transparent: true,
        opacity: 0.32,
      }),
      white: createSurfaceMat("#ffffff", finish),
      gold: createSurfaceMat("#fbbf24", finish),
      leaf: createSurfaceMat("#4ade80", finish),
      armFill: createSurfaceMat(bp.colors.primary, finish, { stencilRef: 5 }),
      handFill: createSurfaceMat(bp.colors.secondary, finish, { stencilRef: 5 }),
      armOutMat: makeLimbOutlineMat(1.12),
      handOutMat: makeLimbOutlineMat(1.10),
      jointFill: createSurfaceMat(bp.colors.outline, finish, { stencilRef: 5 }),
      ...createSpeciesExtraMats(bp.colors, finish),
    };
    for (const m of Object.values(matBank)) sharedMats.add(m);
  }

  function syncMatBank() {
    if (!matBank) return;
    const finish = bp.parts.finish || "vinyl";
    updateSurfaceMat(matBank.primary, bp.colors.primary, finish);
    updateSurfaceMat(matBank.secondary, bp.colors.secondary, finish);
    updateSurfaceMat(matBank.accent, bp.colors.accent, finish);
    matBank.accentFlat.color.set(bp.colors.accent);
    matBank.outline.color.set(bp.colors.outline);
    matBank.eye.color.set(bp.colors.eye);
    matBank.cheek.color.set(bp.colors.cheek);
    updateSurfaceMat(matBank.dark, bp.colors.outline, finish);
    matBank.darkFlat.color.set(bp.colors.outline);
    updateSurfaceMat(matBank.accCol, bp.parts.accessoryColor || "#38bdf8", finish);
    matBank.accFlat.color.set(bp.parts.accessoryColor || "#38bdf8");
    updateSurfaceMat(matBank.outfit, bp.parts.outfitColor || "#f43f5e", finish);
    updateSurfaceMat(matBank.facewear, bp.parts.facewearColor || "#1e293b", finish);
    matBank.sunglassLens.color.set(bp.parts.facewearColor || "#1e293b");
    matBank.starLens.color.set(bp.parts.facewearColor || "#1e293b");
    updateSurfaceMat(matBank.white, "#ffffff", finish);
    updateSurfaceMat(matBank.gold, "#fbbf24", finish);
    updateSurfaceMat(matBank.leaf, "#4ade80", finish);
    updateSurfaceMat(matBank.armFill, bp.colors.primary, finish);
    updateSurfaceMat(matBank.handFill, bp.colors.secondary, finish);
    updateSurfaceMat(matBank.jointFill, bp.colors.outline, finish);
    syncSpeciesExtraMats(matBank, bp.colors, finish);
    if (armOutlineState) {
      armOutlineState.baseColor.set(bp.colors.outline);
      armOutlineState.coverColor.copy(deriveCoverInkColor(new THREE.Color(bp.colors.primary), matBank.outline.color));
      armOutlineState.colorUniform.value.copy(armOutlineState.baseColor);
    }
    if (ipVfx) {
      ipVfx.setPalette(deriveVfxPalette(bp.colors.accent, bp.colors.primary));
    }
  }

  function syncHitMeshes() {
    customHitMeshesHead = [headPartsGroup, earsGroup, headBlocksGroup];
    customHitMeshesBody = [torso, tailGroup, bodyBlocksGroup];
    for (const side of ["L", "R"]) {
      if (pawRig[side].handMesh) customHitMeshesBody.push(pawRig[side].handMesh);
    }
  }

  function addOutlinedMesh(parent, geo, fillMat, outMat, scaleArr = [1, 1, 1], outScale = 1.06) {
    const grp = new THREE.Group();
    const m = new THREE.Mesh(geo, fillMat);
    m.scale.set(scaleArr[0], scaleArr[1], scaleArr[2]);
    const o = new THREE.Mesh(geo, outMat);
    o.scale.set(scaleArr[0] * outScale, scaleArr[1] * outScale, scaleArr[2] * outScale);
    grp.add(m, o);
    parent.add(grp);
    return grp;
  }

  function addStenciledLimbPart(parent, geo, fillMat, outMat, scaleArr = [1, 1, 1]) {
    const grp = new THREE.Group();
    const m = new THREE.Mesh(geo, fillMat);
    m.scale.set(scaleArr[0], scaleArr[1], scaleArr[2]);
    m.renderOrder = 1;
    const o = new THREE.Mesh(geo, outMat);
    o.scale.set(scaleArr[0], scaleArr[1], scaleArr[2]);
    o.renderOrder = 2;
    grp.add(m, o);
    parent.add(grp);
    return grp;
  }

  /** 渐细管 + 等距外扩背面描边壳（避免整体缩放描边在远离原点处错位）。 */
  function addTubeOutlined(parent, curve, radiusAt, fillMat, outPad = 0.022) {
    const fill = new THREE.Mesh(createTaperedTubeGeo(curve, radiusAt, 48, 18), fillMat);
    const shell = new THREE.Mesh(createTaperedTubeGeo(curve, (u) => radiusAt(u) + outPad, 48, 18), matBank.outline);
    const tipR = radiusAt(1);
    const end = curve.getPointAt(1);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(tipR, 14, 10), fillMat);
    cap.position.copy(end);
    const capShell = new THREE.Mesh(new THREE.SphereGeometry(tipR + outPad, 14, 10), matBank.outline);
    capShell.position.copy(end);
    parent.add(fill, shell, cap, capShell);
    return fill;
  }

  /** 贴合头部曲面的线条（鲸鱼长微笑等）：沿表面采样点生成细管，绝不悬空。 */
  function addSurfaceStroke(parent, pts, radius, mat) {
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = createTaperedTubeGeo(curve, (u) => radius * (0.55 + 0.45 * Math.sin(Math.PI * u)), 32, 8);
    const m = new THREE.Mesh(geo, mat);
    parent.add(m);
    return m;
  }

  function rebuildPattern() {
    disposeGroupChildren(patternHeadGroup, sharedMats);
    disposeGroupChildren(patternTorsoGroup, sharedMats);
    if (!rigMetrics || !matBank) return;
    const { hs, bs, headR, bodyR, faceZ, eyeY, eyeX } = rigMetrics;
    const { dark: mDark, accent: mAccent, darkFlat: mDarkFlat, white: mWhite, secondary: mSecondary } = matBank;
    const pattern = bp.parts.pattern || "none";

    if (pattern === "panda") {
      for (const s of [-1, 1]) {
        const patch = new THREE.Mesh(new THREE.SphereGeometry(0.21 * hs, 18, 14), mDark);
        patch.scale.set(1.12, 0.88, 0.36);
        patch.rotation.z = s * -0.26;
        patch.position.set(s * eyeX * 0.96, eyeY - 0.01 * hs, faceZ * 0.92);
        patternHeadGroup.add(patch);
      }
      const band = new THREE.Mesh(new THREE.TorusGeometry(bodyR[0] * 0.82, bodyR[1] * 0.16, 12, 28), mDark);
      band.rotation.x = Math.PI / 2;
      band.scale.set(1.0, bodyR[2] / Math.max(0.2, bodyR[0]), 1.0);
      band.position.set(0, bodyR[1] * 0.48, 0);
      patternTorsoGroup.add(band);
    } else if (pattern === "calico") {
      const p1 = new THREE.Mesh(new THREE.SphereGeometry(0.32 * hs, 18, 14), mAccent);
      p1.scale.set(1.05, 0.85, 0.52);
      p1.position.set(-headR[0] * 0.46, headR[1] * 0.48, headR[2] * 0.56);
      const p2 = new THREE.Mesh(new THREE.SphereGeometry(0.26 * hs, 18, 14), mDark);
      p2.scale.set(1.0, 0.82, 0.48);
      p2.position.set(headR[0] * 0.50, headR[1] * 0.40, headR[2] * 0.48);
      patternHeadGroup.add(p1, p2);
      const bSpot = new THREE.Mesh(new THREE.SphereGeometry(0.28 * bs, 16, 14), mAccent);
      bSpot.scale.set(0.85, 1.05, 0.45);
      bSpot.position.set(bodyR[0] * 0.54, bodyR[1] * 0.12, bodyR[2] * 0.62);
      patternTorsoGroup.add(bSpot);
    } else if (pattern === "tabby") {
      for (const i of [-1, 0, 1]) {
        const stripe = new THREE.Mesh(new THREE.CapsuleGeometry(0.028 * hs, 0.16 * hs, 6, 10), mAccent);
        stripe.position.set(i * 0.11 * hs, headR[1] * 0.56, faceZ * 0.82);
        stripe.rotation.x = -0.35;
        stripe.rotation.z = -i * 0.14;
        patternHeadGroup.add(stripe);
      }
      for (const s of [-1, 1]) {
        for (const r of [-1, 1]) {
          const wh = new THREE.Mesh(new THREE.CapsuleGeometry(0.018 * hs, 0.13 * hs, 6, 8), mDarkFlat);
          wh.rotation.z = Math.PI / 2 + s * r * 0.16;
          wh.position.set(s * headR[0] * 0.72, -headR[1] * (0.12 + r * 0.08), faceZ * 0.78);
          patternHeadGroup.add(wh);
        }
      }
    } else if (pattern === "tuxedo") {
      const bib = new THREE.Mesh(new THREE.ConeGeometry(bodyR[0] * 0.44, bodyR[1] * 0.76, 16), mWhite);
      bib.rotation.z = Math.PI;
      bib.scale.set(1, 1, 0.24);
      bib.position.set(0, bodyR[1] * 0.22, bodyR[2] * 0.80);
      patternTorsoGroup.add(bib);
      for (const s of [-1, 1]) {
        const mask = new THREE.Mesh(new THREE.SphereGeometry(0.26 * hs, 16, 12), mSecondary);
        mask.scale.set(0.95, 0.55, 0.32);
        mask.position.set(s * headR[0] * 0.36, -headR[1] * 0.28, faceZ * 0.88);
        patternHeadGroup.add(mask);
      }
    } else if (pattern === "spots") {
      const spotSpecs = [
        [patternHeadGroup, -headR[0] * 0.48, headR[1] * 0.34, faceZ * 0.78, 0.20 * hs, 0.17 * hs, 0.09 * hs],
        [patternHeadGroup, headR[0] * 0.54, -headR[1] * 0.12, faceZ * 0.70, 0.15 * hs, 0.13 * hs, 0.08 * hs],
        [patternTorsoGroup, -bodyR[0] * 0.54, bodyR[1] * 0.22, bodyR[2] * 0.64, 0.22 * bs, 0.18 * bs, 0.10 * bs],
        [patternTorsoGroup, bodyR[0] * 0.48, -bodyR[1] * 0.26, bodyR[2] * 0.68, 0.19 * bs, 0.16 * bs, 0.09 * bs],
      ];
      for (const [par, x, y, z, sx, sy, sz] of spotSpecs) {
        const sp = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 12), mAccent);
        sp.scale.set(sx, sy, sz);
        sp.position.set(x, y, z);
        par.add(sp);
      }
    } else if (pattern === "heart-belly") {
      const hMesh = new THREE.Mesh(createHeartGeometry(0.36 * bs), mAccent);
      hMesh.scale.set(1, 1, 0.45);
      hMesh.position.set(0, -bodyR[1] * 0.06, bodyR[2] * 1.02);
      patternTorsoGroup.add(hMesh);
    } else if (pattern === "star-belly") {
      const st = new THREE.Mesh(new THREE.OctahedronGeometry(0.20 * bs, 0), mAccent);
      st.scale.set(1.0, 1.0, 0.42);
      st.position.set(0, -bodyR[1] * 0.06, bodyR[2] * 1.03);
      patternTorsoGroup.add(st);
    }
  }

  function rebuildEars() {
    disposeGroupChildren(earsGroup, sharedMats);
    earNodes = [];
    if (!rigMetrics || !matBank) return;
    const { headR } = rigMetrics;
    const { primary: mPrimary, secondary: mSecondary, accent: mAccent, outline: mOutline, dark: mDark, darkFlat: mDarkFlat } = matBank;
    const earType = bp.parts.ears;
    const eSize = bp.parts.earSize;
    const eSpread = bp.parts.earSpread;
    // duck / whale 无兽耳（头顶净空兼容帽饰）；robot 自带球顶天线，跳过重复 antenna
    if (rigMetrics.suppressMammalEars && MAMMAL_EAR_SET.has(earType)) return;
    if (rigMetrics.species === "robot" && earType === "antenna") return;
    if (earType === "sprout") {
      const g = new THREE.Group();
      g.position.set(0, headR[1] * 0.94, 0.02);
      const stem = addOutlinedMesh(g, new THREE.CylinderGeometry(0.032 * eSize, 0.04 * eSize, 0.32 * eSize, 10), mAccent, mOutline, [1, 1, 1], 1.12);
      stem.position.y = 0.14 * eSize;
      for (const s of [-1, 1]) {
        const leaf = addOutlinedMesh(g, new THREE.SphereGeometry(0.14 * eSize, 14, 10), mAccent, mOutline, [1.45, 0.55, 0.62], 1.09);
        leaf.position.set(s * 0.15 * eSize, 0.30 * eSize, 0);
        leaf.rotation.z = s * 0.42;
      }
      g.userData.baseRz = 0;
      earNodes.push(g);
      earsGroup.add(g);
    } else if (earType !== "none") {
      for (const s of [-1, 1]) {
        const g = new THREE.Group();
        if (earType === "cat" || earType === "fox") {
          const h = (earType === "fox" ? 0.62 : 0.48) * eSize;
          const r = (earType === "fox" ? 0.23 : 0.21) * eSize;
          g.position.set(s * headR[0] * 0.56 * eSpread, headR[1] * 0.76, -0.02);
          g.rotation.set(0.08, 0, -s * (0.28 + (eSpread - 1) * 0.18));
          const coneGeo = new THREE.ConeGeometry(r, h, 20);
          const outer = addOutlinedMesh(g, coneGeo, mPrimary, mOutline, [1, 1, 0.58], 1.08);
          outer.position.y = h * 0.42;
          const inner = new THREE.Mesh(coneGeo, mAccent);
          inner.scale.set(0.56, 0.64, 0.42);
          inner.position.set(0, h * 0.38, r * 0.26);
          g.add(inner);
        } else if (earType === "bunny") {
          const earGeo = new THREE.CapsuleGeometry(0.14 * eSize, 0.52 * eSize, 8, 16);
          g.position.set(s * headR[0] * 0.42 * eSpread, headR[1] * 0.84, -0.04);
          g.rotation.set(0.08, 0, -s * (0.14 * eSpread));
          const ear = addOutlinedMesh(g, earGeo, mPrimary, mOutline, [1, 1, 0.65], 1.08);
          ear.position.y = 0.32 * eSize;
          const inner = new THREE.Mesh(earGeo, mAccent);
          inner.scale.set(0.56, 0.72, 0.45);
          inner.position.set(0, 0.31 * eSize, 0.055 * eSize);
          g.add(inner);
        } else if (earType === "lop") {
          const earGeo = new THREE.CapsuleGeometry(0.15 * eSize, 0.56 * eSize, 8, 16);
          g.position.set(s * headR[0] * 0.88 * eSpread, headR[1] * 0.36, 0.04);
          g.rotation.set(0.08, 0, -s * 2.68);
          const ear = addOutlinedMesh(g, earGeo, mPrimary, mOutline, [1.02, 1, 0.62], 1.08);
          ear.position.y = 0.34 * eSize;
          const inner = new THREE.Mesh(earGeo, mAccent);
          inner.scale.set(0.54, 0.66, 0.42);
          inner.position.set(0, 0.36 * eSize, 0.06 * eSize);
          g.add(inner);
        } else if (earType === "puppy") {
          const earGeo = new THREE.SphereGeometry(0.22 * eSize, 18, 14);
          g.position.set(s * headR[0] * 0.82 * eSpread, headR[1] * 0.46, 0.04);
          g.rotation.set(0.12, 0, s * 0.42);
          const ear = addOutlinedMesh(g, earGeo, mAccent, mOutline, [0.76, 1.55, 0.52], 1.08);
          ear.position.y = -0.18 * eSize;
        } else if (earType === "bear" || earType === "panda") {
          const earGeo = new THREE.SphereGeometry(0.24 * eSize, 20, 16);
          g.position.set(s * headR[0] * 0.66 * eSpread, headR[1] * 0.78, -0.04);
          const earFill = earType === "panda" ? mDark : mPrimary;
          addOutlinedMesh(g, earGeo, earFill, mOutline, [1, 1, 0.62], 1.08);
          if (earType === "bear") {
            const inner = new THREE.Mesh(earGeo, mSecondary);
            inner.scale.set(0.56, 0.56, 0.45);
            inner.position.set(0, 0, 0.08 * eSize);
            g.add(inner);
          }
        } else if (earType === "mouse") {
          const earGeo = new THREE.SphereGeometry(0.32 * eSize, 22, 16);
          g.position.set(s * headR[0] * 0.72 * eSpread, headR[1] * 0.82, -0.04);
          addOutlinedMesh(g, earGeo, mPrimary, mOutline, [1, 1, 0.34], 1.07);
          const inner = new THREE.Mesh(earGeo, mAccent);
          inner.scale.set(0.62, 0.62, 0.30);
          inner.position.set(0, 0, 0.06 * eSize);
          g.add(inner);
        } else if (earType === "capy") {
          const earGeo = new THREE.SphereGeometry(0.175 * eSize, 16, 12);
          g.position.set(s * headR[0] * 0.62 * eSpread, headR[1] * 0.76, -0.06);
          g.rotation.z = -s * 0.44;
          addOutlinedMesh(g, earGeo, mPrimary, mOutline, [1.06, 0.90, 0.58], 1.09);
          const inner = new THREE.Mesh(earGeo, mDark);
          inner.scale.set(0.52, 0.48, 0.36);
          inner.position.set(0, -0.01 * eSize, 0.055 * eSize);
          g.add(inner);
        } else if (earType === "horns") {
          const hornGeo = new THREE.ConeGeometry(0.14 * eSize, 0.44 * eSize, 16);
          g.position.set(s * headR[0] * 0.52 * eSpread, headR[1] * 0.80, 0.05);
          g.rotation.set(-0.24, 0, -s * 0.38);
          const horn = addOutlinedMesh(g, hornGeo, mAccent, mOutline, [1, 1, 1], 1.09);
          horn.position.y = 0.20 * eSize;
        } else if (earType === "dragon") {
          const baseHorn = new THREE.ConeGeometry(0.12 * eSize, 0.46 * eSize, 14);
          g.position.set(s * headR[0] * 0.48 * eSpread, headR[1] * 0.82, -0.02);
          g.rotation.set(-0.32, 0, -s * 0.34);
          const h1 = addOutlinedMesh(g, baseHorn, mAccent, mOutline, [1, 1, 1], 1.09);
          h1.position.y = 0.22 * eSize;
          const fin = addOutlinedMesh(g, new THREE.ConeGeometry(0.10 * eSize, 0.24 * eSize, 10), mPrimary, mOutline, [0.45, 1, 0.8], 1.09);
          fin.position.set(s * 0.22 * eSize, -0.26 * eSize, -0.04);
          fin.rotation.z = -s * 1.15;
        } else if (earType === "antenna") {
          const stemGeo = new THREE.CylinderGeometry(0.032 * eSize, 0.032 * eSize, 0.40 * eSize, 10);
          const tipGeo = new THREE.SphereGeometry(0.11 * eSize, 16, 12);
          g.position.set(s * headR[0] * 0.34 * eSpread, headR[1] * 0.88, 0.02);
          g.rotation.z = -s * 0.22;
          const stem = new THREE.Mesh(stemGeo, mDarkFlat);
          stem.position.y = 0.18 * eSize;
          const bulb = addOutlinedMesh(g, tipGeo, mAccent, mOutline, [1, 1, 1], 1.09);
          bulb.position.y = 0.40 * eSize;
          g.add(stem);
        }
        g.userData.baseRz = g.rotation.z;
        earNodes.push(g);
        earsGroup.add(g);
      }
    }
  }

  function rebuildFace() {
    disposeGroupChildren(faceGroup, sharedMats);
    eyeNodes = [];
    if (!rigMetrics || !matBank) return;
    const { hs, headR, faceZ, eyeY, eyeX, mouthY, mouthZ } = rigMetrics;
    const {
      eye: mEye,
      cheek: mCheek,
      dark: mDark,
      darkFlat: mDarkFlat,
      accent: mAccent,
      accentFlat: mAccentFlat,
      facewear: mFacewear,
      sunglassLens,
      starLens,
      outline: mOutline,
      white: mWhite,
    } = matBank;

    rightEye.set(eyeX, eyeY, faceZ);
    const eyeStyle = bp.parts.eyes;
    const species = rigMetrics.species;
    if (species === "robot") {
      // CRT 发光像素豆眼：pupil 即发光字形，放大 2x 视线位移，支持眨眼与光标追随
      const amp = 2;
      const glow = matBank.glow;
      for (const s of [-1, 1]) {
        const eg = new THREE.Group();
        eg.position.set(s * eyeX + 0.035 * hs * amp, eyeY - 0.035 * hs * amp, faceZ);
        const openGroup = new THREE.Group();
        openGroup.scale.set(amp, amp, 1);
        let glyph;
        if (eyeStyle === "heart") {
          glyph = new THREE.Mesh(createHeartGeometry(0.17 * hs / amp), flat(bp.colors.cheek));
          glyph.scale.z = 0.05;
        } else if (eyeStyle === "star") {
          glyph = new THREE.Mesh(new THREE.OctahedronGeometry(0.075 * hs / amp, 0), glow);
          glyph.scale.z = 0.1;
        } else if (eyeStyle === "happy") {
          glyph = new THREE.Mesh(new THREE.TorusGeometry(0.055 * hs / amp, 0.016 * hs / amp, 6, 14, Math.PI), glow);
        } else {
          const wide = eyeStyle === "visor" ? 1.9 : 1;
          glyph = new THREE.Mesh(createSuperEllipsoidGeo(3, 18, 12), glow);
          glyph.scale.set(0.062 * hs * wide / amp, (eyeStyle === "dot" ? 0.062 : 0.088) * hs / amp, 0.01);
          // 像素高光：作为字形的子节点，抵消父级缩放保持方形
          const px = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), flat("#ffffff"));
          const pxSize = 0.022 * hs / amp;
          px.scale.set(pxSize / glyph.scale.x, pxSize / glyph.scale.y, 0.3);
          px.position.set(-0.36, 0.40, 1.2);
          glyph.add(px);
        }
        glyph.position.set(-0.035 * hs, 0.035 * hs, 0);
        openGroup.add(glyph);
        if (eyeStyle === "angry") {
          const brow = new THREE.Mesh(new THREE.BoxGeometry(0.15 * hs / amp, 0.022 * hs / amp, 0.004), glow);
          brow.position.set(-0.035 * hs, 0.035 * hs + 0.06 * hs / amp, 0.004);
          brow.rotation.z = s * 0.35;
          openGroup.add(brow);
        }
        const shutLine = new THREE.Mesh(new THREE.BoxGeometry(0.15 * hs, 0.026 * hs, 0.006), glow);
        shutLine.position.set(-0.035 * hs * amp, 0.035 * hs * amp, 0.004);
        const alwaysShut = eyeStyle === "sleepy" || (eyeStyle === "wink" && s === 1);
        shutLine.visible = alwaysShut;
        if (alwaysShut) openGroup.visible = false;
        eg.add(openGroup, shutLine);
        faceGroup.add(eg);
        eyeNodes.push({ open: openGroup, shut: shutLine, pupil: glyph, baseX: s * eyeX, baseY: eyeY, s, alwaysShut });
      }
    } else if (eyeStyle === "visor") {
      const visor = new THREE.Mesh(
        new THREE.BoxGeometry(headR[0] * 1.18, headR[1] * 0.34, 0.14),
        mEye,
      );
      visor.position.set(0, eyeY, faceZ);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(headR[0] * 0.76, 0.045, 0.04), flat("#ffffff"));
      bar.position.set(-0.08, eyeY + 0.03, faceZ + 0.06);
      faceGroup.add(visor, bar);
      eyeNodes.push({ open: visor, shut: visor, pupil: bar, isVisor: true });
    } else {
      for (const s of [-1, 1]) {
        const eg = new THREE.Group();
        eg.position.set(s * eyeX, eyeY, faceZ);
        const openGroup = new THREE.Group();

        const isDot = eyeStyle === "dot";
        const isSparkle = eyeStyle === "sparkle";
        const eyeRad = (isDot ? 0.072 : isSparkle ? 0.132 : 0.115) * hs;
        const ballEye = new THREE.Mesh(new THREE.SphereGeometry(eyeRad, 18, 14), mEye);
        ballEye.scale.set(isDot ? 1.0 : 0.96, isDot ? 1.0 : 1.12, 0.45);
        openGroup.add(ballEye);

        let pupil = null;
        if (!isDot) {
          pupil = new THREE.Mesh(new THREE.SphereGeometry((isSparkle ? 0.052 : 0.046) * hs, 12, 10), flat("#ffffff"));
          pupil.scale.set(1, 1, 0.5);
          pupil.position.set(-0.036 * hs, 0.038 * hs, 0.052 * hs);
          openGroup.add(pupil);
        } else {
          pupil = new THREE.Mesh(new THREE.SphereGeometry(0.022 * hs, 10, 8), flat("#ffffff"));
          pupil.scale.set(1, 1, 0.5);
          pupil.position.set(0.022 * hs, 0.024 * hs, 0.034 * hs);
          openGroup.add(pupil);
        }

        if (isSparkle) {
          const iris = new THREE.Mesh(new THREE.SphereGeometry(0.082 * hs, 14, 10), mAccentFlat);
          iris.scale.set(0.95, 0.72, 0.42);
          iris.position.set(0, -0.042 * hs, 0.032 * hs);
          const subDot = new THREE.Mesh(new THREE.SphereGeometry(0.024 * hs, 10, 8), flat("#ffffff"));
          subDot.position.set(0.044 * hs, -0.042 * hs, 0.058 * hs);
          openGroup.add(iris, subDot);
        } else if (eyeStyle === "star") {
          const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.056 * hs, 0), flat("#fde047"));
          star.position.set(0.02 * hs, -0.02 * hs, 0.055 * hs);
          openGroup.add(star);
        } else if (eyeStyle === "heart") {
          const ht = new THREE.Mesh(createHeartGeometry(0.11 * hs), flat("#fb7185"));
          ht.position.set(0.015 * hs, -0.02 * hs, 0.056 * hs);
          openGroup.add(ht);
        } else if (eyeStyle === "cat") {
          const iris = new THREE.Mesh(new THREE.SphereGeometry(0.105 * hs, 14, 12), mAccentFlat);
          iris.scale.set(0.96, 1.08, 0.42);
          iris.position.z = 0.014 * hs;
          const slit = new THREE.Mesh(new THREE.CapsuleGeometry(0.024 * hs, 0.11 * hs, 6, 8), flat("#111111"));
          slit.position.z = 0.048 * hs;
          openGroup.add(iris, slit);
        }

        if (eyeStyle === "angry") {
          const brow = new THREE.Mesh(new THREE.BoxGeometry(0.22 * hs, 0.044 * hs, 0.06), mDarkFlat);
          brow.position.set(0, 0.14 * hs, 0.03 * hs);
          brow.rotation.z = s * 0.28;
          eg.add(brow);
        }

        const shutLine = new THREE.Mesh(new THREE.BoxGeometry(0.21 * hs, 0.042 * hs, 0.06), mDarkFlat);
        shutLine.rotation.z = s * (eyeStyle === "happy" || (eyeStyle === "wink" && s === 1) ? -0.18 : 0.10);
        const alwaysShut = eyeStyle === "sleepy" || (eyeStyle === "wink" && s === 1);
        shutLine.visible = alwaysShut;
        if (eyeStyle === "happy") {
          openGroup.scale.set(1.05, 0.45, 1);
        } else if (alwaysShut) {
          openGroup.visible = false;
        }
        eg.add(openGroup, shutLine);
        faceGroup.add(eg);
        eyeNodes.push({ open: openGroup, shut: shutLine, pupil, baseX: s * eyeX, baseY: eyeY, s, alwaysShut });
      }
    }

    if (bp.parts.blush) {
      for (const s of [-1, 1]) {
        if (species === "robot") {
          // CRT 屏上的粉色像素腮红
          for (const k of [-1, 1]) {
            const px = new THREE.Mesh(new THREE.BoxGeometry(0.034 * hs, 0.022 * hs, 0.004), mCheek);
            px.position.set(s * rigMetrics.blush.x + k * 0.022 * hs, rigMetrics.blush.y, faceZ + 0.002);
            faceGroup.add(px);
          }
          continue;
        }
        const chMesh = new THREE.Mesh(new THREE.SphereGeometry(0.11 * hs, 14, 10), mCheek);
        chMesh.scale.set(1.18, 0.64, 0.35);
        if (species === "cat") {
          chMesh.position.set(s * headR[0] * 0.54, -headR[1] * 0.14, faceZ * 0.94);
        } else {
          chMesh.position.set(s * rigMetrics.blush.x, rigMetrics.blush.y, rigMetrics.blush.z);
          chMesh.rotation.y = s * 0.5;
        }
        faceGroup.add(chMesh);
      }
    }

    const mStyle = bp.parts.mouth;
    const skipNose = !!rigMetrics.speciesNose;
    if (species === "duck") {
      // 上下两片圆润立体扁鸭喙（open 时下喙张开）
      const bill = rigMetrics.feature.bill;
      const billGeo = new THREE.SphereGeometry(1, 30, 18);
      const isOpen = mStyle === "open" || mStyle === "tongue";
      const up = addOutlinedMesh(faceGroup, billGeo, mAccent, mOutline, bill.upper.r, 1.05);
      up.position.set(...bill.upper.c);
      up.rotation.x = 0.08;
      const lo = addOutlinedMesh(faceGroup, billGeo, mAccent, mOutline, bill.lower.r, 1.05);
      lo.position.set(bill.lower.c[0], bill.lower.c[1] - (isOpen ? 0.03 * hs : 0), bill.lower.c[2] - (isOpen ? 0.02 : 0));
      lo.rotation.x = isOpen ? 0.30 : 0.04;
      if (isOpen) {
        const inner = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), flat("#b5384f"));
        inner.scale.set(bill.lower.r[0] * 0.7, 0.05 * hs, bill.lower.r[2] * 0.6);
        inner.position.set(0, (bill.upper.c[1] + bill.lower.c[1]) * 0.5 - 0.02 * hs, bill.lower.c[2] + bill.lower.r[2] * 0.2);
        faceGroup.add(inner);
      }
      for (const s of [-1, 1]) {
        const nostril = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), mDarkFlat);
        nostril.scale.set(0.03 * hs, 0.014 * hs, 0.02 * hs);
        nostril.position.set(s * 0.07 * hs, bill.upper.c[1] + bill.upper.r[1] * 0.80, bill.upper.c[2] + bill.upper.r[2] * 0.46);
        faceGroup.add(nostril);
      }
    } else if (species === "robot") {
      // CRT 屏上的发光像素嘴
      const glow = matBank.glow;
      const pz = faceZ + 0.003;
      const pxGeo = new THREE.BoxGeometry(0.036 * hs, 0.03 * hs, 0.004);
      if (mStyle === "flat") {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.20 * hs, 0.028 * hs, 0.004), glow);
        bar.position.set(0, mouthY, pz);
        faceGroup.add(bar);
      } else if (mStyle === "open" || mStyle === "kiss") {
        const o = new THREE.Mesh(createSuperEllipsoidGeo(3, 18, 12), glow);
        o.scale.set(mStyle === "kiss" ? 0.04 * hs : 0.07 * hs, 0.05 * hs, 0.004);
        o.position.set(0, mouthY - 0.01 * hs, pz);
        faceGroup.add(o);
      } else {
        const n = 5;
        for (let i = 0; i < n; i++) {
          const u = i - (n - 1) / 2;
          const px = new THREE.Mesh(pxGeo, glow);
          px.position.set(u * 0.04 * hs, mouthY + (mStyle === "wavy" ? (i % 2 ? 0.014 : -0.008) : 0.012 * u * u) * hs, pz);
          faceGroup.add(px);
        }
        if (mStyle === "tongue" || mStyle === "fang") {
          const tng = new THREE.Mesh(pxGeo, mStyle === "tongue" ? flat("#fb7185") : flat("#ffffff"));
          tng.position.set(0.02 * hs, mouthY - 0.032 * hs, pz);
          faceGroup.add(tng);
        }
      }
    } else if (species === "bunny" && (mStyle === "cat" || mStyle === "smile")) {
      // 柔萌三瓣嘴（Y 形）
      const stem = new THREE.Mesh(new THREE.BoxGeometry(0.022 * hs, 0.06 * hs, 0.03), mDarkFlat);
      stem.position.set(0, mouthY + 0.035 * hs, mouthZ);
      faceGroup.add(stem);
      for (const s of [-1, 1]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.075 * hs, 0.022 * hs, 0.03), mDarkFlat);
        arm.rotation.z = s * 0.5;
        arm.position.set(s * 0.032 * hs, mouthY - 0.002 * hs, mouthZ - 0.004);
        faceGroup.add(arm);
      }
    } else if (species === "whale" && (mStyle === "cat" || mStyle === "smile")) {
      // 贴合脸部曲面的长微笑弧线
      const pts = [];
      const headVol = rigMetrics.headVols[0];
      for (let i = 0; i <= 8; i++) {
        const x = (i / 8 - 0.5) * headR[0] * 0.74;
        const y = mouthY + (x / (headR[0] * 0.37)) ** 2 * 0.05 * hs;
        pts.push(V(x, y, frontSurfaceZ([headVol], x, y, headR[2]) + 0.006));
      }
      addSurfaceStroke(faceGroup, pts, 0.02 * hs, mDarkFlat);
    } else if (mStyle === "beak") {
      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.14 * hs, 0.24 * hs, 14), mAccent);
      beak.rotation.x = Math.PI / 2;
      beak.scale.set(1.2, 1, 0.72);
      beak.position.set(0, mouthY, mouthZ + 0.08);
      faceGroup.add(beak);
    } else if (mStyle === "open") {
      const op = new THREE.Mesh(new THREE.SphereGeometry(0.095 * hs, 14, 12), flat("#d94862"));
      op.scale.set(1.1, 1.0, 0.36);
      op.position.set(0, mouthY - 0.02, mouthZ);
      const tongue = new THREE.Mesh(new THREE.SphereGeometry(0.062 * hs, 12, 10), flat("#fda4af"));
      tongue.scale.set(1.0, 0.72, 0.32);
      tongue.position.set(0, mouthY - 0.055 * hs, mouthZ + 0.015);
      faceGroup.add(op, tongue);
    } else if (mStyle === "flat") {
      const fl = new THREE.Mesh(new THREE.BoxGeometry(0.18 * hs, 0.036 * hs, 0.05), mDarkFlat);
      fl.position.set(0, mouthY, mouthZ);
      faceGroup.add(fl);
    } else if (mStyle === "kiss") {
      const o = new THREE.Mesh(new THREE.TorusGeometry(0.048 * hs, 0.018 * hs, 8, 16), flat("#e11d48"));
      o.position.set(0, mouthY - 0.01 * hs, mouthZ + 0.01);
      faceGroup.add(o);
    } else if (mStyle === "wavy") {
      for (let i = -1; i <= 1; i++) {
        const seg = new THREE.Mesh(new THREE.BoxGeometry(0.075 * hs, 0.03 * hs, 0.05), mDarkFlat);
        seg.position.set(i * 0.065 * hs, mouthY + (i === 0 ? 0.015 : -0.01) * hs, mouthZ);
        seg.rotation.z = i === 0 ? 0 : i * -0.35;
        faceGroup.add(seg);
      }
    } else if (mStyle === "mustache") {
      if (!skipNose) {
        const nose = new THREE.Mesh(new THREE.SphereGeometry(0.052 * hs, 12, 10), mDarkFlat);
        nose.scale.set(1.2, 0.78, 0.55);
        nose.position.set(0, mouthY + 0.055 * hs, mouthZ + 0.015);
        faceGroup.add(nose);
      }
      for (const s of [-1, 1]) {
        const st = new THREE.Mesh(new THREE.CapsuleGeometry(0.036 * hs, 0.14 * hs, 8, 10), mDark);
        st.rotation.z = Math.PI / 2 + s * 0.22;
        st.position.set(s * 0.095 * hs, mouthY - 0.015 * hs, mouthZ + 0.025);
        faceGroup.add(st);
      }
    } else {
      if (!skipNose) {
        const nose = new THREE.Mesh(new THREE.SphereGeometry(0.052 * hs, 12, 10), mDarkFlat);
        nose.scale.set(1.2, 0.78, 0.55);
        nose.position.set(0, mouthY + 0.045 * hs, mouthZ + 0.01);
        faceGroup.add(nose);
      }
      for (const s of [-1, 1]) {
        const sm = new THREE.Mesh(new THREE.BoxGeometry(0.11 * hs, 0.032 * hs, 0.05), mDarkFlat);
        sm.rotation.z = s * (mStyle === "cat" || mStyle === "fang" ? -0.45 : -0.25);
        sm.position.set(s * 0.055 * hs, mouthY - 0.02 * hs, mouthZ);
        faceGroup.add(sm);
      }
      if (mStyle === "fang") {
        const fang = new THREE.Mesh(new THREE.ConeGeometry(0.032 * hs, 0.075 * hs, 8), flat("#ffffff"));
        fang.rotation.z = Math.PI;
        fang.position.set(0.068 * hs, mouthY - 0.058 * hs, mouthZ + 0.012);
        faceGroup.add(fang);
      } else if (mStyle === "tongue") {
        const tng = new THREE.Mesh(new THREE.SphereGeometry(0.056 * hs, 12, 10), flat("#fb7185"));
        tng.scale.set(0.95, 1.15, 0.42);
        tng.position.set(0.015 * hs, mouthY - 0.068 * hs, mouthZ + 0.015);
        faceGroup.add(tng);
      }
    }

    let fw = bp.parts.facewear || "none";
    // robot 保留 CRT 屏幕脸；带前突吻部 / 鸭喙的骨架不渲染会被顶穿的口罩
    if (species === "robot" && ROBOT_FACEWEAR_BLOCKED.has(fw)) fw = "none";
    if (fw === "mask" && MUZZLE_SPECIES.has(species)) fw = "none";
    const fwZ = species === "cat" ? faceZ + 0.075 : rigMetrics.facewearZ;
    if (fw === "round-glasses" || fw === "square-glasses" || fw === "sunglasses" || fw === "star-glasses") {
      const gGrp = new THREE.Group();
      const mLens = fw === "sunglasses"
        ? sunglassLens
        : new THREE.MeshBasicMaterial({ color: "#e0f2fe", transparent: true, opacity: 0.22, side: THREE.DoubleSide });
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(eyeX * 0.72, 0.032 * hs, 0.032 * hs), mFacewear);
      bridge.position.set(0, eyeY + 0.01 * hs, fwZ);
      gGrp.add(bridge);

      for (const s of [-1, 1]) {
        if (fw === "round-glasses") {
          const rim = new THREE.Mesh(new THREE.TorusGeometry(0.18 * hs, 0.024 * hs, 10, 24), mFacewear);
          rim.position.set(s * eyeX, eyeY, fwZ);
          const lens = new THREE.Mesh(new THREE.CircleGeometry(0.165 * hs, 20), mLens);
          lens.position.set(s * eyeX, eyeY, fwZ - 0.006);
          gGrp.add(rim, lens);
        } else if (fw === "square-glasses" || fw === "sunglasses") {
          const w = 0.34 * hs;
          const h = 0.24 * hs;
          const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.034 * hs, 0.035 * hs), mFacewear);
          top.position.set(s * eyeX, eyeY + h * 0.5, fwZ);
          const bot = top.clone();
          bot.position.y = eyeY - h * 0.5;
          const lBar = new THREE.Mesh(new THREE.BoxGeometry(0.034 * hs, h, 0.035 * hs), mFacewear);
          lBar.position.set(s * eyeX - w * 0.5 + 0.015 * hs, eyeY, fwZ);
          const rBar = lBar.clone();
          rBar.position.x = s * eyeX + w * 0.5 - 0.015 * hs;
          const lens = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.04 * hs, h - 0.04 * hs), mLens);
          lens.position.set(s * eyeX, eyeY, fwZ - 0.005);
          gGrp.add(top, bot, lBar, rBar, lens);
          if (fw === "sunglasses") {
            const glint = new THREE.Mesh(new THREE.BoxGeometry(0.14 * hs, 0.028 * hs, 0.01), flat("#ffffff"));
            glint.rotation.z = 0.65;
            glint.position.set(s * eyeX - 0.04 * hs, eyeY + 0.02 * hs, fwZ + 0.012);
            gGrp.add(glint);
          }
        } else if (fw === "star-glasses") {
          const rim = new THREE.Mesh(new THREE.TorusGeometry(0.18 * hs, 0.028 * hs, 6, 5), mFacewear);
          rim.rotation.z = Math.PI * 0.1;
          rim.position.set(s * eyeX, eyeY, fwZ);
          const lens = new THREE.Mesh(new THREE.CircleGeometry(0.16 * hs, 5), starLens);
          lens.rotation.z = Math.PI * 0.1;
          lens.position.set(s * eyeX, eyeY, fwZ - 0.006);
          gGrp.add(rim, lens);
        }
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.026 * hs, 0.026 * hs, headR[2] * 0.82), mFacewear);
        arm.position.set(s * (eyeX + 0.17 * hs), eyeY + 0.02 * hs, fwZ - headR[2] * 0.42);
        gGrp.add(arm);
      }
      faceGroup.add(gGrp);
    } else if (fw === "monocle") {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17 * hs, 0.022 * hs, 10, 24), mFacewear);
      rim.position.set(eyeX, eyeY, fwZ);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.155 * hs, 20), new THREE.MeshBasicMaterial({ color: "#bae6fd", transparent: true, opacity: 0.25 }));
      lens.position.set(eyeX, eyeY, fwZ - 0.005);
      const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.01 * hs, 0.01 * hs, 0.34 * hs, 6), mFacewear);
      chain.position.set(eyeX + 0.17 * hs, eyeY - 0.18 * hs, fwZ - 0.01);
      chain.rotation.z = -0.18;
      faceGroup.add(rim, lens, chain);
    } else if (fw === "bandaid") {
      const pl = addOutlinedMesh(faceGroup, new THREE.BoxGeometry(0.24 * hs, 0.095 * hs, 0.032 * hs), mFacewear, mOutline, [1, 1, 1], 1.12);
      pl.position.set(headR[0] * 0.46, -headR[1] * 0.12, faceZ + 0.015);
      pl.rotation.set(0, 0.34, -0.22);
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.09 * hs, 0.072 * hs, 0.036 * hs), mWhite);
      pad.position.set(headR[0] * 0.46, -headR[1] * 0.12, faceZ + 0.02);
      pad.rotation.set(0, 0.34, -0.22);
      faceGroup.add(pad);
    } else if (fw === "mask") {
      const maskGeo = new THREE.SphereGeometry(1, 20, 14);
      const mk = addOutlinedMesh(faceGroup, maskGeo, mFacewear, mOutline, [headR[0] * 0.56, headR[1] * 0.32, headR[2] * 0.24], 1.08);
      mk.position.set(0, -headR[1] * 0.24, faceZ - 0.04);
      const pleat = new THREE.Mesh(new THREE.BoxGeometry(headR[0] * 0.72, 0.02 * hs, 0.03), mWhite);
      pleat.position.set(0, -headR[1] * 0.24, faceZ + headR[2] * 0.20);
      faceGroup.add(pleat);
    }
  }

  function rebuildTail() {
    disposeGroupChildren(tailGroup, sharedMats);
    if (!rigMetrics || !matBank) return;
    const { bs, bodyR, torsoY } = rigMetrics;
    const { primary: mPrimary, secondary: mSecondary, accent: mAccent, dark: mDark, outfit: mOutfit, gold: mGold, outline: mOutline } = matBank;
    const tailType = bp.parts.tail;
    tailBaseRot.set(0, 0, 0);
    tailAnim = [];
    const species = rigMetrics.species;
    if (rigMetrics.builtInTail) {
      const { torsoZ } = rigMetrics;
      const [bx, by, bz] = bodyR;
      if (species === "dragon") {
        // 粗壮后伸、自然微翘的锥形恐龙尾 + 尾背小棘
        const curve = new THREE.CatmullRomCurve3([
          V(0, torsoY - by * 0.40, torsoZ - bz * 0.66),
          V(0.24 * bs, torsoY - by * 0.70, torsoZ - bz - 0.22 * bs),
          V(0.62 * bs, torsoY - by * 0.66, torsoZ - bz - 0.40 * bs),
          V(0.98 * bs, torsoY - by * 0.38, torsoZ - bz - 0.36 * bs),
          V(1.18 * bs, torsoY - by * 0.02, torsoZ - bz - 0.20 * bs),
        ]);
        const rAt = (u) => mix(0.30, 0.055, u ** 0.85) * bs;
        addTubeOutlined(tailGroup, curve, rAt, mPrimary);
        const spikeGeo = createRoundedSpikeGeo();
        for (const u of [0.30, 0.52, 0.72, 0.88]) {
          const pt = curve.getPointAt(u);
          const tan = curve.getTangentAt(u);
          const up = V(0, 1, 0).addScaledVector(tan, -tan.y).normalize();
          const sz = rAt(u) * 0.9 + 0.04 * bs;
          const sp = addOutlinedMesh(tailGroup, spikeGeo, mAccent, mOutline, [sz * 0.5, sz, sz * 0.9], 1.1);
          sp.position.copy(pt).addScaledVector(up, rAt(u) * 0.82);
          sp.quaternion.setFromUnitVectors(V(0, 1, 0), up);
        }
      } else if (species === "whale") {
        // 后方优雅翘起的尾柄 + 立体分叉月牙鲸尾鳍
        const curve = new THREE.CatmullRomCurve3([
          V(0, torsoY - by * 0.30, torsoZ - bz * 0.62),
          V(0.16 * bs, torsoY - by * 0.56, torsoZ - bz - 0.16 * bs),
          V(0.52 * bs, torsoY - by * 0.42, torsoZ - bz - 0.34 * bs),
          V(0.84 * bs, torsoY - by * 0.02, torsoZ - bz - 0.30 * bs),
          V(0.98 * bs, torsoY + by * 0.36, torsoZ - bz - 0.14 * bs),
        ]);
        const rAt = (u) => mix(0.34, 0.085, u ** 0.8) * bs;
        addTubeOutlined(tailGroup, curve, rAt, mPrimary);
        const end = curve.getPointAt(1);
        const tan = curve.getTangentAt(1);
        const pivot = new THREE.Group();
        pivot.position.copy(end);
        const xAxis = V(1, 0, 0).addScaledVector(tan, -tan.x).normalize();
        const zAxis = V(0, 0, 0).crossVectors(xAxis, tan).normalize();
        pivot.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, tan.clone().normalize(), zAxis));
        const swing = new THREE.Group();
        swing.userData = { baseRx: 0 };
        const fluke = addOutlinedMesh(swing, createFlukeGeo(1), mPrimary, mOutline, [0.86 * bs, 0.86 * bs, 0.86 * bs], 1.0);
        fluke.position.y = 0.12 * bs;
        const fo = fluke.children[1];
        fo.scale.set(0.86 * bs * 1.05, 0.86 * bs * 1.07, 0.86 * bs * 1.45);
        fo.position.y = -0.006;
        pivot.add(swing);
        tailGroup.add(pivot);
        tailAnim.push(swing);
      }
      // 自带尾部雕塑的骨架忽略“身体类”尾巴；dragon 自带肉翼，忽略翅膀类背饰
      if (BODY_TAIL_SET.has(tailType) || (species === "dragon" && (tailType === "wings" || tailType === "bat-wings"))) return;
    }
    if (tailType === "cat" || tailType === "devil" || tailType === "dragon") {
      const curve = new THREE.CatmullRomCurve3([
        V(0, 0.25, -bodyR[2] * 0.75),
        V(0.45, 0.22, -bodyR[2] - 0.25),
        V(0.86, 0.55, -bodyR[2] - 0.15),
        V(0.98, 0.96, -bodyR[2]),
      ]);
      const radius = tailType === "devil" ? 0.065 : tailType === "dragon" ? 0.125 : 0.11;
      const tGeo = new THREE.TubeGeometry(curve, 18, radius, 10, false);
      const tMat = tailType === "devil" ? mDark : mPrimary;
      addOutlinedMesh(tailGroup, tGeo, tMat, mOutline, [1, 1, 1], 1.12);
      if (tailType === "devil") {
        const spear = addOutlinedMesh(tailGroup, new THREE.ConeGeometry(0.16, 0.24, 4), mAccent, mOutline, [1, 1, 1], 1.12);
        spear.position.set(0.98, 1.06, -bodyR[2]);
      } else if (tailType === "dragon") {
        for (const u of [0.32, 0.58, 0.84]) {
          const pt = curve.getPoint(u);
          const sp = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.18, 6), mAccent);
          sp.position.set(pt.x, pt.y + 0.14, pt.z);
          sp.rotation.z = -0.35;
          tailGroup.add(sp);
        }
      }
    } else if (tailType === "fox") {
      const fGeo = new THREE.SphereGeometry(0.36 * bs, 20, 16);
      const puff = addOutlinedMesh(tailGroup, fGeo, mPrimary, mOutline, [1.0, 1.4, 0.85], 1.07);
      puff.rotation.set(-0.55, 0, -0.48);
      puff.position.set(0.68 * bs, 0.62 * bs, -bodyR[2] - 0.15);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.24 * bs, 16, 12), mSecondary);
      tip.position.set(0.92 * bs, 0.92 * bs, -bodyR[2] - 0.24);
      tailGroup.add(tip);
    } else if (tailType === "shiba") {
      const curl = addOutlinedMesh(tailGroup, new THREE.TorusGeometry(0.22 * bs, 0.11 * bs, 12, 22, Math.PI * 1.55), mPrimary, mOutline, [1, 1, 1], 1.10);
      curl.position.set(0, 0.62 * bs, -bodyR[2] * 0.98);
      curl.rotation.y = Math.PI / 2;
      curl.rotation.z = 0.6;
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.115 * bs, 12, 10), mSecondary);
      tip.position.set(0, 0.80 * bs, -bodyR[2] * 0.98 - 0.08 * bs);
      tailGroup.add(tip);
    } else if (tailType === "bunny") {
      // bunny 骨架：饱满大圆毛球兔尾；bear 骨架：小圆球熊尾
      const puffK = species === "bunny" ? 1.3 : species === "bear" ? 0.72 : 1;
      const bGeo = new THREE.SphereGeometry(0.24 * bs * puffK, 18, 14);
      const puff = addOutlinedMesh(tailGroup, bGeo, species === "bear" ? mPrimary : mSecondary, mOutline, [1, 1, 1], 1.09);
      puff.position.set(0, species === "cat" ? 0.38 * bs : 0.30 * bs, species === "cat" ? -bodyR[2] * 0.92 : -0.04 - bodyR[2] * 0.96);
    } else if (tailType === "mermaid") {
      const stem = addOutlinedMesh(tailGroup, new THREE.ConeGeometry(0.20 * bs, 0.68 * bs, 14), mAccent, mOutline, [1, 1, 0.65], 1.09);
      stem.position.set(0, 0.38 * bs, -bodyR[2] - 0.18 * bs);
      stem.rotation.x = -1.1;
      for (const s of [-1, 1]) {
        const fin = addOutlinedMesh(tailGroup, new THREE.SphereGeometry(0.22 * bs, 14, 10), mAccent, mOutline, [1.25, 0.58, 0.25], 1.09);
        fin.position.set(s * 0.18 * bs, 0.24 * bs, -bodyR[2] - 0.56 * bs);
        fin.rotation.set(0.3, s * 0.25, s * -0.45);
      }
    } else if (tailType === "wings" || tailType === "bat-wings") {
      const wGeo = tailType === "bat-wings"
        ? new THREE.ConeGeometry(0.34 * bs, 0.62 * bs, 4)
        : new THREE.SphereGeometry(0.36 * bs, 16, 12);
      const wMat = tailType === "bat-wings" ? mDark : mSecondary;
      for (const s of [-1, 1]) {
        const wing = addOutlinedMesh(
          tailGroup,
          wGeo,
          wMat,
          mOutline,
          tailType === "bat-wings" ? [1.25, 0.85, 0.22] : [1.35, 0.68, 0.25],
          1.08,
        );
        wing.position.set(s * (bodyR[0] + 0.32 * bs), bodyR[1] * 0.92, -bodyR[2] * 0.55);
        wing.rotation.set(0.2, s * 0.4, s * (tailType === "bat-wings" ? -0.95 : 0.28));
      }
    } else if (tailType === "backpack") {
      const bag = addOutlinedMesh(tailGroup, new THREE.BoxGeometry(0.68 * bs, 0.72 * bs, 0.36 * bs), mAccent, mOutline, [1, 1, 1], 1.08);
      bag.position.set(0, torsoY + 0.05 * bs, -bodyR[2] - 0.16 * bs);
      const flap = addOutlinedMesh(tailGroup, new THREE.BoxGeometry(0.70 * bs, 0.22 * bs, 0.38 * bs), mOutfit, mOutline, [1, 1, 1], 1.08);
      flap.position.set(0, torsoY + 0.28 * bs, -bodyR[2] - 0.16 * bs);
      const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.12 * bs, 0.10 * bs, 0.06 * bs), mGold);
      buckle.position.set(0, torsoY + 0.16 * bs, -bodyR[2] - 0.36 * bs);
      tailGroup.add(buckle);
    } else if (tailType === "ribbon-back") {
      const y = torsoY + 0.14 * bs;
      const z = -bodyR[2] - 0.12 * bs;
      for (const s of [-1, 1]) {
        const wing = addOutlinedMesh(tailGroup, new THREE.SphereGeometry(0.24 * bs, 14, 12), mAccent, mOutline, [1.35, 0.82, 0.45], 1.09);
        wing.position.set(s * 0.24 * bs, y, z);
        wing.rotation.z = s * 0.18;
        const tailR = addOutlinedMesh(tailGroup, new THREE.BoxGeometry(0.12 * bs, 0.42 * bs, 0.06 * bs), mAccent, mOutline, [1, 1, 1], 1.12);
        tailR.position.set(s * 0.14 * bs, y - 0.28 * bs, z);
        tailR.rotation.z = s * -0.22;
      }
      const knot = addOutlinedMesh(tailGroup, new THREE.SphereGeometry(0.11 * bs, 12, 10), mAccent, mOutline, [1, 1, 0.7], 1.12);
      knot.position.set(0, y, z - 0.03);
    }
  }

  function rebuildOutfit() {
    disposeGroupChildren(outfitGroup, sharedMats);
    if (!rigMetrics || !matBank) return;
    const { bs, bodyR, torsoY, neckY, neckR } = rigMetrics;
    const { outfit: mOutfit, secondary: mSecondary, white: mWhite, gold: mGold, darkFlat: mDarkFlat, outline: mOutline } = matBank;
    const outfit = bp.parts.outfit || "none";
    if (outfit === "scarf") {
      const wrap = addOutlinedMesh(outfitGroup, new THREE.TorusGeometry(neckR, 0.13 * bs, 12, 26), mOutfit, mOutline, [1, 1, 0.88], 1.09);
      wrap.rotation.x = Math.PI / 2;
      wrap.position.set(0, neckY, 0.06);
      const drape = addOutlinedMesh(outfitGroup, new THREE.BoxGeometry(0.22 * bs, 0.50 * bs, 0.09 * bs), mOutfit, mOutline, [1, 1, 1], 1.10);
      drape.position.set(neckR * 0.42, neckY - 0.28 * bs, bodyR[2] * 0.82);
      drape.rotation.set(-0.14, 0, -0.15);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.23 * bs, 0.06 * bs, 0.10 * bs), mSecondary);
      stripe.position.set(neckR * 0.44, neckY - 0.42 * bs, bodyR[2] * 0.84);
      stripe.rotation.set(-0.14, 0, -0.15);
      outfitGroup.add(stripe);
    } else if (outfit === "bowtie") {
      const bz = bodyR[2] * 0.86;
      for (const s of [-1, 1]) {
        const loop = addOutlinedMesh(outfitGroup, new THREE.ConeGeometry(0.14 * bs, 0.24 * bs, 12), mOutfit, mOutline, [1, 1, 0.62], 1.10);
        loop.rotation.z = s * Math.PI * 0.5;
        loop.position.set(s * 0.15 * bs, neckY - 0.04 * bs, bz);
      }
      const knot = addOutlinedMesh(outfitGroup, new THREE.SphereGeometry(0.075 * bs, 12, 10), mOutfit, mOutline, [1, 1, 0.8], 1.12);
      knot.position.set(0, neckY - 0.04 * bs, bz + 0.02);
    } else if (outfit === "bell-collar") {
      const band = addOutlinedMesh(outfitGroup, new THREE.TorusGeometry(neckR * 0.96, 0.062 * bs, 10, 24), mOutfit, mOutline, [1, 1, 0.9], 1.12);
      band.rotation.x = Math.PI / 2;
      band.position.set(0, neckY, 0.05);
      const bell = addOutlinedMesh(outfitGroup, new THREE.SphereGeometry(0.115 * bs, 14, 12), mGold, mOutline, [1, 1, 1], 1.12);
      bell.position.set(0, neckY - 0.11 * bs, bodyR[2] * 0.84);
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.10 * bs, 0.025 * bs, 0.04), mDarkFlat);
      slot.position.set(0, neckY - 0.14 * bs, bodyR[2] * 0.84 + 0.10 * bs);
      outfitGroup.add(slot);
    } else if (outfit === "tie") {
      const collar = addOutlinedMesh(outfitGroup, new THREE.TorusGeometry(neckR * 0.92, 0.048 * bs, 8, 22), mWhite, mOutline, [1, 1, 0.9], 1.12);
      collar.rotation.x = Math.PI / 2;
      collar.position.set(0, neckY + 0.02 * bs, 0.06);
      const knot = addOutlinedMesh(outfitGroup, new THREE.BoxGeometry(0.14 * bs, 0.11 * bs, 0.08 * bs), mOutfit, mOutline, [1, 1, 1], 1.12);
      knot.position.set(0, neckY - 0.05 * bs, bodyR[2] * 0.96);
      const blade = addOutlinedMesh(outfitGroup, new THREE.ConeGeometry(0.125 * bs, 0.48 * bs, 4), mOutfit, mOutline, [1, 1, 0.42], 1.10);
      blade.rotation.z = Math.PI;
      blade.position.set(0, neckY - 0.33 * bs, bodyR[2] * 1.02);
    } else if (outfit === "bib") {
      const bib = addOutlinedMesh(outfitGroup, new THREE.SphereGeometry(0.42 * bs, 18, 14), mOutfit, mOutline, [1.05, 0.88, 0.34], 1.09);
      bib.position.set(0, neckY - 0.24 * bs, bodyR[2] * 0.82);
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.08 * bs, 12, 10), mWhite);
      dot.scale.set(1, 1, 0.4);
      dot.position.set(0, neckY - 0.26 * bs, bodyR[2] * 0.96);
      outfitGroup.add(dot);
    } else if (outfit === "cape") {
      const cape = addOutlinedMesh(
        outfitGroup,
        new THREE.CylinderGeometry(neckR * 0.96, bodyR[0] * 1.16, bodyR[1] * 1.25, 22, 1, true, Math.PI * 0.42, Math.PI * 1.16),
        mOutfit,
        mOutline,
        [1, 1, 1],
        1.05,
      );
      cape.position.set(0, neckY - bodyR[1] * 0.62, -0.06);
      const clasp = addOutlinedMesh(outfitGroup, new THREE.SphereGeometry(0.095 * bs, 12, 10), mGold, mOutline, [1, 1, 0.6], 1.14);
      clasp.position.set(0, neckY - 0.04 * bs, bodyR[2] * 0.84);
    } else if (outfit === "overalls") {
      const front = addOutlinedMesh(outfitGroup, new THREE.BoxGeometry(bodyR[0] * 0.96, bodyR[1] * 0.72, 0.14 * bs), mOutfit, mOutline, [1, 1, 1], 1.08);
      front.position.set(0, torsoY - bodyR[1] * 0.14, bodyR[2] * 0.88);
      for (const s of [-1, 1]) {
        const strap = addOutlinedMesh(outfitGroup, new THREE.BoxGeometry(0.14 * bs, bodyR[1] * 0.56, 0.12 * bs), mOutfit, mOutline, [1, 1, 1], 1.10);
        strap.position.set(s * bodyR[0] * 0.36, torsoY + bodyR[1] * 0.34, bodyR[2] * 0.72);
        strap.rotation.x = 0.28;
        const btn = new THREE.Mesh(new THREE.SphereGeometry(0.055 * bs, 10, 8), mGold);
        btn.position.set(s * bodyR[0] * 0.34, torsoY + bodyR[1] * 0.14, bodyR[2] * 0.96);
        outfitGroup.add(btn);
      }
    } else if (outfit === "hoodie") {
      const collar = addOutlinedMesh(outfitGroup, new THREE.TorusGeometry(neckR * 1.02, 0.11 * bs, 10, 24), mOutfit, mOutline, [1, 1, 0.92], 1.09);
      collar.rotation.x = Math.PI / 2;
      collar.position.set(0, neckY - 0.02 * bs, 0.04);
      const pocket = addOutlinedMesh(outfitGroup, new THREE.BoxGeometry(bodyR[0] * 0.84, bodyR[1] * 0.36, 0.12 * bs), mOutfit, mOutline, [1, 1, 1], 1.09);
      pocket.position.set(0, torsoY - bodyR[1] * 0.26, bodyR[2] * 0.92);
      for (const s of [-1, 1]) {
        const string = new THREE.Mesh(new THREE.CylinderGeometry(0.018 * bs, 0.018 * bs, 0.34 * bs, 8), mWhite);
        string.position.set(s * 0.12 * bs, neckY - 0.22 * bs, bodyR[2] * 0.88);
        outfitGroup.add(string);
      }
    }
  }

  function rebuildAccessory() {
    disposeGroupChildren(headAccExtraGroup, sharedMats);
    if (!rigMetrics || !matBank) return;
    const { hs, headR, eyeY } = rigMetrics;
    const { accCol: mAccCol, accFlat: mAccFlat, dark: mDark, white: mWhite, gold: mGold, leaf: mLeaf, outline: mOutline } = matBank;
    const accType = bp.parts.accessory;
    if (accType === "bow") {
      for (const s of [-1, 1]) {
        const loop = addOutlinedMesh(headAccExtraGroup, new THREE.ConeGeometry(0.16 * hs, 0.26 * hs, 14), mAccCol, mOutline, [1, 1, 0.72], 1.10);
        loop.rotation.z = s * Math.PI * 0.5;
        loop.position.set(s * 0.18 * hs, headR[1] * 0.98, 0.08);
      }
      const knot = addOutlinedMesh(headAccExtraGroup, new THREE.SphereGeometry(0.085 * hs, 12, 10), mAccCol, mOutline, [1, 1, 0.8], 1.12);
      knot.position.set(0, headR[1] * 0.98, 0.10);
    } else if (accType === "ribbon-side") {
      const grp = new THREE.Group();
      grp.position.set(headR[0] * 0.54, headR[1] * 0.72, headR[2] * 0.36);
      grp.rotation.set(-0.12, 0.28, -0.42);
      for (const s of [-1, 1]) {
        const loop = addOutlinedMesh(grp, new THREE.SphereGeometry(0.15 * hs, 14, 12), mAccCol, mOutline, [1.22, 0.88, 0.62], 1.10);
        loop.position.set(s * 0.14 * hs, 0, 0);
      }
      addOutlinedMesh(grp, new THREE.SphereGeometry(0.085 * hs, 12, 10), mAccCol, mOutline, [1, 1, 0.8], 1.12);
      headAccExtraGroup.add(grp);
    } else if (accType === "beret") {
      const brim = addOutlinedMesh(headAccExtraGroup, new THREE.CylinderGeometry(0.50 * hs, 0.38 * hs, 0.15 * hs, 24), mAccCol, mOutline, [1, 1, 1], 1.07);
      brim.position.set(-0.08 * hs, headR[1] * 0.96, 0.02);
      brim.rotation.z = 0.18;
      const stem = addOutlinedMesh(headAccExtraGroup, new THREE.CylinderGeometry(0.03 * hs, 0.03 * hs, 0.11 * hs, 8), mDark, mOutline, [1, 1, 1], 1.14);
      stem.position.set(-0.10 * hs, headR[1] * 1.08, 0.02);
    } else if (accType === "orange") {
      const yuzu = addOutlinedMesh(headAccExtraGroup, new THREE.SphereGeometry(0.22 * hs, 20, 16), mAccCol, mOutline, [1.14, 0.86, 1.14], 1.08);
      yuzu.position.set(0, headR[1] * 1.08, 0.04);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.022 * hs, 0.028 * hs, 0.10 * hs, 8), mLeaf);
      stem.position.set(0, headR[1] * 1.08 + 0.20 * hs, 0.04);
      const leaf = addOutlinedMesh(headAccExtraGroup, new THREE.SphereGeometry(0.085 * hs, 12, 10), mLeaf, mOutline, [1.55, 0.42, 0.72], 1.12);
      leaf.position.set(0.10 * hs, headR[1] * 1.08 + 0.21 * hs, 0.04);
      leaf.rotation.z = 0.36;
      headAccExtraGroup.add(stem);
    } else if (accType === "sprout-leaf") {
      const stem = addOutlinedMesh(headAccExtraGroup, new THREE.CylinderGeometry(0.028 * hs, 0.035 * hs, 0.28 * hs, 10), mAccCol, mOutline, [1, 1, 1], 1.12);
      stem.position.set(0, headR[1] * 1.06, 0.02);
      for (const s of [-1, 1]) {
        const lf = addOutlinedMesh(headAccExtraGroup, new THREE.SphereGeometry(0.13 * hs, 14, 10), mAccCol, mOutline, [1.5, 0.48, 0.68], 1.10);
        lf.position.set(s * 0.14 * hs, headR[1] * 1.18, 0.02);
        lf.rotation.z = s * 0.44;
      }
    } else if (accType === "flower") {
      const fGrp = new THREE.Group();
      fGrp.position.set(-headR[0] * 0.46, headR[1] * 0.82, headR[2] * 0.34);
      fGrp.rotation.set(-0.22, -0.25, 0.32);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const petl = addOutlinedMesh(fGrp, new THREE.SphereGeometry(0.095 * hs, 12, 10), mAccCol, mOutline, [1, 1, 0.55], 1.12);
        petl.position.set(Math.cos(a) * 0.11 * hs, Math.sin(a) * 0.11 * hs, 0);
      }
      const core = addOutlinedMesh(fGrp, new THREE.SphereGeometry(0.08 * hs, 12, 10), mGold, mOutline, [1, 1, 0.65], 1.12);
      core.position.z = 0.03 * hs;
      headAccExtraGroup.add(fGrp);
    } else if (accType === "cap") {
      const dome = addOutlinedMesh(headAccExtraGroup, new THREE.SphereGeometry(headR[0] * 0.78, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.52), mAccCol, mOutline, [1, 0.68, 0.96], 1.06);
      dome.position.set(0, headR[1] * 0.62, 0.02);
      const brim = addOutlinedMesh(headAccExtraGroup, new THREE.CylinderGeometry(headR[0] * 0.56, headR[0] * 0.60, 0.048 * hs, 20), mAccCol, mOutline, [1, 1, 0.82], 1.08);
      brim.position.set(0, headR[1] * 0.66, headR[2] * 0.56);
      brim.rotation.x = 0.14;
      const btn = new THREE.Mesh(new THREE.SphereGeometry(0.06 * hs, 10, 8), mWhite);
      btn.position.set(0, headR[1] * 1.14, 0.02);
      headAccExtraGroup.add(btn);
    } else if (accType === "witch-hat") {
      const brim = addOutlinedMesh(headAccExtraGroup, new THREE.CylinderGeometry(0.68 * hs, 0.72 * hs, 0.055 * hs, 26), mAccCol, mOutline, [1, 1, 1], 1.06);
      brim.position.set(0, headR[1] * 0.94, 0);
      brim.rotation.z = -0.06;
      const cone = addOutlinedMesh(headAccExtraGroup, new THREE.ConeGeometry(0.42 * hs, 0.86 * hs, 22), mAccCol, mOutline, [1, 1, 1], 1.06);
      cone.position.set(0.04 * hs, headR[1] * 0.94 + 0.42 * hs, -0.02);
      cone.rotation.z = -0.14;
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.39 * hs, 0.045 * hs, 10, 24), mGold);
      band.rotation.x = Math.PI / 2;
      band.position.set(0.01 * hs, headR[1] * 1.01, 0);
      headAccExtraGroup.add(band);
    } else if (accType === "tophat") {
      const brim = addOutlinedMesh(headAccExtraGroup, new THREE.CylinderGeometry(0.54 * hs, 0.54 * hs, 0.05 * hs, 24), mAccCol, mOutline, [1, 1, 1], 1.07);
      brim.position.set(0, headR[1] * 0.94, 0.02);
      const cyl = addOutlinedMesh(headAccExtraGroup, new THREE.CylinderGeometry(0.38 * hs, 0.34 * hs, 0.52 * hs, 22), mAccCol, mOutline, [1, 1, 1], 1.07);
      cyl.position.set(0, headR[1] * 0.94 + 0.26 * hs, 0.02);
      const ribbon = new THREE.Mesh(new THREE.CylinderGeometry(0.355 * hs, 0.348 * hs, 0.11 * hs, 22), mGold);
      ribbon.position.set(0, headR[1] * 0.94 + 0.09 * hs, 0.02);
      headAccExtraGroup.add(ribbon);
    } else if (accType === "chef-hat") {
      const band = addOutlinedMesh(headAccExtraGroup, new THREE.CylinderGeometry(0.38 * hs, 0.36 * hs, 0.20 * hs, 20), mWhite, mOutline, [1, 1, 1], 1.08);
      band.position.set(0, headR[1] * 1.0, 0.02);
      const puffs = [[0, 0.24, 0, 0.30], [-0.22, 0.16, 0.04, 0.22], [0.22, 0.16, 0.04, 0.22], [0, 0.18, -0.16, 0.22]];
      for (const [px, py, pz, pr] of puffs) {
        const pf = addOutlinedMesh(headAccExtraGroup, new THREE.SphereGeometry(pr * hs, 16, 12), mWhite, mOutline, [1, 1, 1], 1.08);
        pf.position.set(px * hs, headR[1] * 1.0 + py * hs, 0.02 + pz * hs);
      }
    } else if (accType === "santa-hat") {
      const trim = addOutlinedMesh(headAccExtraGroup, new THREE.TorusGeometry(headR[0] * 0.58, 0.095 * hs, 10, 24), mWhite, mOutline, [1, 1, 0.92], 1.09);
      trim.rotation.x = Math.PI / 2;
      trim.position.set(0, headR[1] * 0.92, 0.02);
      const cone = addOutlinedMesh(headAccExtraGroup, new THREE.ConeGeometry(0.42 * hs, 0.72 * hs, 20), mAccCol, mOutline, [1, 1, 1], 1.07);
      cone.position.set(0.10 * hs, headR[1] * 1.24, 0);
      cone.rotation.z = -0.34;
      const pom = addOutlinedMesh(headAccExtraGroup, new THREE.SphereGeometry(0.12 * hs, 14, 12), mWhite, mOutline, [1, 1, 1], 1.12);
      pom.position.set(0.28 * hs, headR[1] * 1.54, 0);
    } else if (accType === "cat-phones") {
      const archR = headR[0] + 0.08 * hs;
      const band = addOutlinedMesh(headAccExtraGroup, new THREE.TorusGeometry(archR, 0.056 * hs, 10, 28, Math.PI * 0.96), mDark, mOutline, [1, 1, 1], 1.12);
      band.rotation.z = Math.PI * 0.02;
      band.position.set(0, Math.max(0.06 * hs, headR[1] - archR + 0.11 * hs), 0.02);
      for (const s of [-1, 1]) {
        const cup = addOutlinedMesh(headAccExtraGroup, new THREE.CylinderGeometry(0.19 * hs, 0.19 * hs, 0.10 * hs, 20), mAccCol, mOutline, [1, 1, 1], 1.10);
        cup.rotation.z = Math.PI / 2;
        cup.position.set(s * (headR[0] + 0.06 * hs), eyeY + 0.02 * hs, 0.02);
        const catEar = addOutlinedMesh(headAccExtraGroup, new THREE.ConeGeometry(0.14 * hs, 0.28 * hs, 14), mDark, mOutline, [1, 1, 0.56], 1.10);
        catEar.position.set(s * headR[0] * 0.56, headR[1] * 1.06, 0.02);
        catEar.rotation.z = -s * 0.26;
        const glow = new THREE.Mesh(new THREE.ConeGeometry(0.08 * hs, 0.17 * hs, 12), mAccFlat);
        glow.scale.set(1, 1, 0.5);
        glow.position.set(s * headR[0] * 0.56, headR[1] * 1.05, 0.08);
        glow.rotation.z = -s * 0.26;
        headAccExtraGroup.add(glow);
      }
    }
    rebuildSpeciesCrown(accType);
  }

  /** 物种头顶结构：duck 两撮俏皮呆毛 / robot 球顶金属天线（遇宽帽 / 耳机自动收起，兼容光环等）。 */
  function rebuildSpeciesCrown(accType) {
    const species = rigMetrics.species;
    if (species !== "duck" && species !== "robot") return;
    const blocked = WIDE_HAT_SET.has(accType) || accType === "crown" || accType === "bow" || accType === "orange" || accType === "sprout-leaf";
    if (blocked) return;
    const { hs, headR } = rigMetrics;
    if (species === "duck") {
      for (const [s, len] of [[-1, 0.9], [1, 1.1]]) {
        const curve = new THREE.CatmullRomCurve3([
          V(s * 0.03 * hs, headR[1] * 0.90, 0.0),
          V(s * 0.07 * hs, headR[1] * 1.06 + 0.06 * hs * len, 0.03 * hs),
          V(s * 0.15 * hs, headR[1] * 1.12 + 0.10 * hs * len, 0.12 * hs),
          V(s * 0.22 * hs, headR[1] * 1.06 + 0.08 * hs * len, 0.20 * hs),
        ]);
        addTubeOutlined(headAccExtraGroup, curve, (u) => mix(0.055, 0.02, u) * hs, matBank.primary, 0.018);
      }
    } else {
      const stem = addOutlinedMesh(headAccExtraGroup, new THREE.CylinderGeometry(0.022 * hs, 0.03 * hs, 0.34 * hs, 10), matBank.dark, matBank.outline, [1, 1, 1], 1.15);
      stem.position.set(0.0, headR[1] + 0.15 * hs, -0.02);
      const base = addOutlinedMesh(headAccExtraGroup, new THREE.SphereGeometry(0.07 * hs, 14, 10), matBank.secondary, matBank.outline, [1, 0.55, 1], 1.1);
      base.position.set(0, headR[1] + 0.005, -0.02);
      const ball = addOutlinedMesh(headAccExtraGroup, new THREE.SphereGeometry(0.085 * hs, 18, 14), matBank.accentFlat, matBank.outline, [1, 1, 1], 1.12);
      ball.position.set(0, headR[1] + 0.34 * hs, -0.02);
      const halo = new THREE.Mesh(new THREE.SphereGeometry(0.13 * hs, 16, 12), new THREE.MeshBasicMaterial({ color: bp.colors.accent, transparent: true, opacity: 0.22, depthWrite: false }));
      halo.position.copy(ball.position);
      headAccExtraGroup.add(halo);
    }
  }

  function rebuildBlocks() {
    disposeGroupChildren(headBlocksGroup, sharedMats);
    disposeGroupChildren(bodyBlocksGroup, sharedMats);
    if (!rigMetrics || !matBank) return;
    const { bodyR } = rigMetrics;
    const finish = bp.parts.finish || "vinyl";
    const mOutline = matBank.outline;
    for (const blk of bp.blocks || []) {
      const parent = blk.attach === "body" ? bodyBlocksGroup : headBlocksGroup;
      const geo = createBlockGeometry(blk.shape);
      const blkGrp = addOutlinedMesh(
        parent,
        geo,
        createSurfaceMat(blk.color || "#38bdf8", finish),
        mOutline,
        [blk.sx, blk.sy, blk.sz],
        1.08,
      );
      const posY = blk.attach === "body" ? blk.y + bodyR[1] * 0.72 : blk.y;
      blkGrp.position.set(blk.x, posY, blk.z);
      blkGrp.rotation.set(blk.rx, blk.ry, blk.rz);
    }
  }

  function rebuildThemeCtrl() {
    if (themeCtrl) themeCtrl.dispose();
    themeCtrl = createThemeController({
      skinId: "custom",
      head,
      boardBase,
      boardDeck,
      wheel,
      keyList,
      capMesh: null,
      hitColor: hit,
      modLabels,
      accentLabels,
      anchor: headAnchors,
    });
    const ownTheme = petToThemeExtract(bp);
    themeCtrl.apply(externalTheme || ownTheme);
  }

  function rebuildCharacter() {
    disposeGroupChildren(patternHeadGroup, sharedMats);
    disposeGroupChildren(patternTorsoGroup, sharedMats);
    if (patternTorsoGroup.parent) patternTorsoGroup.parent.remove(patternTorsoGroup);
    disposeGroupChildren(torso, sharedMats);
    disposeGroupChildren(outfitGroup, sharedMats);
    disposeGroupChildren(tailGroup, sharedMats);
    disposeGroupChildren(bodyBlocksGroup, sharedMats);
    disposeGroupChildren(headPartsGroup, sharedMats);
    disposeGroupChildren(earsGroup, sharedMats);
    disposeGroupChildren(faceGroup, sharedMats);
    disposeGroupChildren(headAccExtraGroup, sharedMats);
    disposeGroupChildren(headBlocksGroup, sharedMats);
    for (const side of ["L", "R"]) disposeGroupChildren(pawRig[side].group, sharedMats);
    eyeNodes = [];
    earNodes = [];

    rebuildMouseRig();
    initMatBank();

    const rig = computeBodyArchetypeRig(bp);
    const { arch, hs, bs, headR, bodyR, headY, torsoY } = rig;
    const species = rig.species;

    rigMetrics = rig;
    head.position.set(0, headY, rig.headZ);
    headAnchors = { rx: headR[0], topY: headR[1], eyeY: 0.04, frontZ: headR[2], scale: hs * 0.9 };
    thinkAnchors = { ...rig.thinkAnchors };
    speciesAnim = [];

    const { primary: mPrimary, secondary: mSecondary, outline: mOutline, armFill, handFill, jointFill, armOutMat, handOutMat } = matBank;

    if (species === "cat") {
      // 1. 躯干与肚皮 + 小脚脚
      const bodyGeo = arch.boxy ? new THREE.BoxGeometry(1.56, 1.56, 1.48) : new THREE.SphereGeometry(1, 32, 24);
      addOutlinedMesh(torso, bodyGeo, mPrimary, mOutline, bodyR, 1.055);
      torso.position.set(0, torsoY, -0.04);

      const bellyGeo = arch.boxy ? new THREE.BoxGeometry(1.12, 1.15, 0.45) : new THREE.SphereGeometry(1, 24, 18);
      const belly = new THREE.Mesh(bellyGeo, mSecondary);
      belly.scale.set(bodyR[0] * 0.62, bodyR[1] * 0.66, bodyR[2] * 0.35);
      belly.position.set(0, -bodyR[1] * 0.08, bodyR[2] * 0.72);
      torso.add(belly);

      const footGeo = new THREE.SphereGeometry(1, 18, 14);
      for (const s of [-1, 1]) {
        const foot = addOutlinedMesh(torso, footGeo, mSecondary, mOutline, [0.22 * bs, 0.14 * bs, 0.30 * bs], 1.08);
        foot.position.set(s * bodyR[0] * 0.56, -bodyR[1] * 0.76, bodyR[2] * 0.52);
      }

      // 2. 头部轮廓 + 面罩区
      const headGeo = arch.boxy
        ? new THREE.BoxGeometry(1.56, 1.52, 1.50)
        : arch.pear
          ? createPearSphereGeo(36, 26)
          : new THREE.SphereGeometry(1, 36, 26);
      addOutlinedMesh(headPartsGroup, headGeo, mPrimary, mOutline, headR, 1.055);

      const muzzleGeo = arch.boxy ? new THREE.BoxGeometry(1.05, 0.66, 0.36) : new THREE.SphereGeometry(1, 24, 18);
      const muzzle = new THREE.Mesh(muzzleGeo, mSecondary);
      muzzle.scale.set(headR[0] * 0.62, headR[1] * 0.42, headR[2] * 0.32);
      muzzle.position.set(0, -headR[1] * 0.24, headR[2] * (arch.pear ? 0.80 : 0.76));
      headPartsGroup.add(muzzle);
    } else {
      // 1–2. 物种骨架专属雕塑：头型 / 吻部 / 鸭喙 / CRT 屏 / 躯干 / 背棘 / 肉翼 / 脚掌
      const res = buildBodyArchetypeSculpt(rig, matBank, { torso, headParts: headPartsGroup, back: torso });
      speciesAnim = res.anim;
    }
    torso.add(patternTorsoGroup);

    // 3–7. 各独立部位子组
    rebuildPattern();
    rebuildEars();
    rebuildFace();
    rebuildTail();
    rebuildOutfit();
    rebuildAccessory();
    rebuildBlocks();

    // 8. 四肢：两段式软弧上臂 + 圆肘球 + 前臂 + 小爪（cat / 哺乳类 / 机甲），或鸭翅 / 鲸鳍桨叶（fin）
    //    全部共享模板值 stencilRef = 5，与遮眼描边着色器兼容
    const limb = rig.limb;
    for (const side of ["L", "R"]) {
      const sg = side === "L" ? -1 : 1;
      if (limb.rest) REST[side].set(sg * limb.rest[0], limb.rest[1], limb.rest[2]);
      else REST[side].copy(REST_BASE[side]);
    }
    const segFill = limb.segMat === "secondary" ? handFill : armFill;
    const jointMat = limb.joint ? jointFill : segFill;
    const tipFill = limb.handMat === "primary" ? armFill : handFill;
    const armRadius = limb.armRadius || 0.145;
    const upperSegGeo = new THREE.CylinderGeometry(armRadius, armRadius, 1, 14);
    const forearmSegGeo = new THREE.CylinderGeometry(armRadius * 0.94, armRadius, 1, 14);
    const jointSphereGeo = new THREE.SphereGeometry(armRadius * (limb.joint ? 1.25 : 1), 14, 12);
    const handGeo = new THREE.SphereGeometry(1, 18, 14);
    const finGeo = limb.mode === "fin" ? createFinBladeGeo() : null;
    for (const side of ["L", "R"]) {
      const p = pawRig[side];
      const sSign = side === "L" ? -1 : 1;
      p.coverShoulder.set(
        sSign * bodyR[0] * 0.46,
        torso.position.y + bodyR[1] * 0.4,
        torso.position.z + bodyR[2] * 0.72,
      );
      p.armRim = null;
      p.handRim = null;
      p.finMesh = null;
      if (limb.mode === "fin") {
        p.armMesh = null;
        p.forearmMesh = null;
        p.elbowMesh = null;
        p.shoulderCapMesh = null;
        p.finMesh = addStenciledLimbPart(p.group, finGeo, armFill, armOutMat, [1, 1, 1]);
        p.finMesh.userData.width = limb.finWidth;
      } else {
        p.armMesh = addStenciledLimbPart(p.group, upperSegGeo, segFill, armOutMat, [1, 1, 1]);
        p.forearmMesh = addStenciledLimbPart(p.group, forearmSegGeo, segFill, armOutMat, [1, 1, 1]);
        p.elbowMesh = addStenciledLimbPart(p.group, jointSphereGeo, jointMat, armOutMat, [1, 1, 1]);
        p.shoulderCapMesh = addStenciledLimbPart(p.group, jointSphereGeo, jointMat, armOutMat, [1, 1, 1]);
      }
      const handScale = limb.hand.map((v) => v * bs);
      if (limb.claw) {
        // 机械爪：球形腕关节 + 一对圆角钳指
        p.handMesh = addStenciledLimbPart(p.group, handGeo, jointFill, handOutMat, handScale);
        const pincerGeo = createRoundedSpikeGeo();
        for (const f of [-1, 1]) {
          const pin = addStenciledLimbPart(p.handMesh, pincerGeo, handFill, handOutMat, [0.10 * bs, 0.22 * bs, 0.07 * bs]);
          pin.position.set(f * 0.075 * bs, -0.02 * bs, 0.06 * bs);
          pin.rotation.set(1.25, 0, -f * 0.32);
        }
      } else {
        p.handMesh = addStenciledLimbPart(p.group, handGeo, tipFill, handOutMat, handScale);
        if (limb.feather) {
          for (const f of [-1, 0, 1]) {
            const fe = addStenciledLimbPart(p.handMesh, handGeo, tipFill, handOutMat, [0.09 * bs, 0.06 * bs, 0.13 * bs]);
            fe.position.set((sSign * 0.10 + f * 0.09) * bs, -0.005, (0.18 - Math.abs(f) * 0.04) * bs);
          }
        }
        if (limb.claws) {
          for (const f of [-1, 0, 1]) {
            const cl = addStenciledLimbPart(p.handMesh, handGeo, matBank.white, handOutMat, [0.04 * bs, 0.035 * bs, 0.05 * bs]);
            cl.position.set(f * 0.085 * bs, -0.02 * bs, 0.22 * bs);
          }
        }
        if (limb.pads) {
          const pad = new THREE.Mesh(handGeo, matBank.dark);
          pad.scale.set(0.10 * bs, 0.05 * bs, 0.05 * bs);
          pad.position.set(0, -0.06 * bs, 0.20 * bs);
          p.handMesh.add(pad);
        }
      }
    }

    rebuildThemeCtrl();
    const vfxPal = deriveVfxPalette(bp.colors.accent, bp.colors.primary);
    if (ipVfx) {
      ipVfx.setPalette(vfxPal);
    } else {
      ipVfx = createIpVfxController(scene, {
        motif: "sparkle",
        scale: 1.08,
        bounds: { minX: -1.85, maxX: 1.85, minY: 0.70, maxY: 3.55, minZ: -0.95, maxZ: 1.25 },
        snoreEnabled: false,
        palette: vfxPal,
      });
    }
    syncHitMeshes();
    rebuildStats.full++;
  }

  rebuildCharacter();
  const kbReveal = createKeyboardReveal(board, mouseContainer);
  const edgePeek = createEdgePeekController({
    camera, modelRoot: pet, faceRoot: head, canvas,
    petZ: PET_Z,
    petScale: PET_SCALE,
    basePoke: 0.06,
    liftY: 0.16,
    leanZ: 0.28,
    turnY: 0.28,
    headTurn: 0.32,
    upperGripY: 1.40,
    lowerGripY: 0.88,
    gripInsetUpper: 0.12,
    gripInsetLower: 0.24,
    gripFwdZ: 0.82,
    lowerFwdZ: 0.88,
    waveOutX: 1.40,
    waveY: 1.72,
    waveZ: 0.82,
    maxReach: 1.05,
  });
  const peekPawGoal = V(0, 0, 0);

  /* ---------- 状态机 ---------- */
  const held = new Set();
  const heldAt = new Map();
  let lastSpace = "L";
  let mouseNow = false;
  let lastKeyAt = -1e9;
  let lastSide = "L";
  let lastTick = performance.now();
  let jolt = -1e9;

  const CUSTOM_ACTS = ["happy_sway", "pillow_doze"];
  const S = {
    sx: 0, fwd: 0, lean: 0, shiftX: 0, shiftZ: 0, leanX: 0, leanZ: 0, deskAmt: 0, turn: 0, nod: 0, tilt: 0, lid: 0,
    gazeX: 0, gazeY: 0, phase: 0, blinkAt: performance.now() + 4200, blinkUntil: 0,
    pet: 0, grab: 0, shield: 0, tail: 0, aiThinkAmt: 0,
    jumpAt: -1e9, aiSecondHopAt: 0, waveAt: -1e9, waveAmt: 0,
    lastAiCelebrateAt: 0, aiCelebrateUntil: -1e9, aiNextWaveAt: 0,
    idleActKind: null, idleActStart: -1e9, idleActDur: 6000, idleActNextAt: performance.now() + 5800, lastIdleIdx: -1,
    swayAmt: 0, dozeAmt: 0, actAnimating: false,
  };
  const vfxAnchor = V(0, 0, 0);
  const actGoal = V(0, 0, 0);
  const goal = V(0, 0, 0);
  const shWorld = V(0, 0, 0);
  const deskShTmp = V(0, 0, 0);
  const pawEnd = V(0, 0, 0);
  const elbowVec = V(0, 0, 0);
  const segDir = V(0, 0, 0);
  const midVec = V(0, 0, 0);
  const upVec = V(0, 1, 0);
  const dirVec = V(0, 0, 0);

  const finX = V(0, 0, 0);
  const finY = V(0, 0, 0);
  const finZ = V(0, 0, 0);
  const finM = new THREE.Matrix4();
  /** 鸭翅 / 鲸鳍桨叶：从肩根到爪端定向，宽面朝前、薄边朝侧，任意姿态零翻转。 */
  function poseFin(p, from, to, sSign, thick) {
    if (!p.finMesh) return;
    finY.subVectors(to, from);
    const len = Math.max(0.05, finY.length());
    finY.divideScalar(len);
    finX.set(sSign, 0, 0).addScaledVector(finY, -sSign * finY.x);
    if (finX.lengthSq() < 1e-4) finX.set(0, 0, 1);
    finX.normalize();
    finZ.crossVectors(finX, finY);
    finM.makeBasis(finX, finY, finZ);
    p.finMesh.quaternion.setFromRotationMatrix(finM);
    p.finMesh.position.copy(from).add(to).multiplyScalar(0.5);
    const w = (p.finMesh.userData.width || 0.3) * thick;
    p.finMesh.scale.set(w, len, w);
  }

  const toLocalX = (x) => (x - pet.position.x) / PET_SCALE;
  const toLocalZ = (z) => (z - pet.position.z) / PET_SCALE;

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
    return { key, side, x: label === "space" ? key.x + (side === "L" ? -0.28 : 0.28) : key.x };
  }

  function strike(paw, x, z) {
    const now = performance.now();
    paw.from.copy(paw.pos);
    paw.worldX = x;
    paw.worldZ = z;
    paw.to.set(toLocalX(x), KEY_TOP / PET_SCALE + 0.09, toLocalZ(z));
    paw.tapAt = now;
    paw.landed = false;
    lastKeyAt = now;
    lastSide = paw.side;
  }

  function isMousing(state) {
    if (state.grabbed || state.petting) return false;
    return state.showKeyboard && (state.mouseDown || state.now - state.lastMouse < 1600) && state.sleep < 0.35;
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
    if (ray.intersectObjects(customHitMeshesHead, true).length) {
      head.getWorldPosition(headWorld).project(camera);
      return { part: "head", side: ndc.x < headWorld.x ? -1 : 1 };
    }
    if (ray.intersectObjects(customHitMeshesBody, true).length) return { part: "body", side: 0 };
    if (board.visible && ray.intersectObjects([board, mouseContainer], true).length) return { part: "desk", side: 0 };
    return null;
  }

  function headPoint() {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    head.localToWorld(headWorld.set(0, headAnchors.topY * 0.95, 0)).project(camera);
    return { x: (headWorld.x + 1) * 0.5 * w, y: (1 - headWorld.y) * 0.5 * h };
  }

  function pawPoint(side) {
    const p = pawRig[side];
    if (!p?.handMesh) return null;
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    p.handMesh.getWorldPosition(pawWorld).project(camera);
    return { x: (pawWorld.x + 1) * 0.5 * w, y: (1 - pawWorld.y) * 0.5 * h };
  }

  function keyPoint(key) {
    if (!key) return null;
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    key.group.localToWorld(keyWorld.set(0, 0.1, 0)).project(camera);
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
    return { side: pick.side, label, delay: STRIKE + 70, point: keyPoint(pick.key) };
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
      if (part !== "head") S.jumpAt = now;
    }
  }

  let disposed = false;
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

    stageRoot.rotation.y += (orbitAngle - stageRoot.rotation.y) * ease(12);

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
      S.aiCelebrateUntil = t + 1450;
      S.jumpAt = t;
      S.aiSecondHopAt = t + 640;
    }
    if (S.aiSecondHopAt > 0 && t >= S.aiSecondHopAt) {
      S.aiSecondHopAt = 0;
      if (!grabbed && !asleep) S.jumpAt = t;
    }
    const aiCelebrating = t < S.aiCelebrateUntil && !grabbed && !asleep;
    if (aiWaiting) {
      if (t >= S.aiNextWaveAt) {
        S.waveAt = t;
        S.aiNextWaveAt = t + 1350;
      }
    } else {
      S.aiNextWaveAt = 0;
    }
    const wu = (t - S.waveAt) / 960;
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
    S.pet += ((petting ? 1 : 0) - S.pet) * ease(petting ? 10 : 6);
    S.grab += ((grabbed ? 1 : 0) - S.grab) * ease(grabbed ? 14 : 5);
    S.shield += ((shielding ? 1 : 0) - S.shield) * ease(shielding ? 14 : 9);

    let follow = false;
    let pdx = 0;
    let pdy = 0;
    if (state.pointer && !asleep && !looking && viewW > 2 && viewH > 2) {
      head.getWorldPosition(headWorld).project(camera);
      pdx = (state.pointer.x / viewW) * 2 - 1 - headWorld.x;
      pdy = headWorld.y - (1 - (state.pointer.y / viewH) * 2);
      follow = true;
    }

    board.position.y = -0.025 * Math.exp(-(t - jolt) / 55);
    for (const key of keyList) {
      key.capMat.color.copy(key.lit ? hit : key.base);
      key.group.position.y = key.lit ? -0.015 : 0.02;
    }
    const wigX = mousing ? Math.sin(t / 170) * 0.05 + Math.sin(t / 410) * 0.03 : 0;
    const wigZ = mousing ? Math.cos(t / 230) * 0.04 : 0;
    mouseContainer.position.set(MOUSE_AT.x + Math.min(wigX, 0.04), 0, MOUSE_AT.z + wigZ);
    mouseRig?.update(dt, { mousing, pressed: !!state.mouseDown, hitColor: hit });

    S.phase += dt * (asleep ? 0.9 : 1.7);
    const breath = Math.sin(S.phase);
    const ju = (t - S.jumpAt) / 580;
    const jumpY = ju >= 0 && ju < 1 ? Math.sin(Math.PI * ju) * 0.40 : 0;
    const jumpSquash = ju >= 0 && ju < 1 ? (ju < 0.2 || ju > 0.8 ? 0.04 : -0.03) : 0;

    const ep = edgePeek.update(state, dt, t, { asleep });

    const actDbg = state.actDebug && typeof state.actDebug.kind === "string" ? state.actDebug : null;
    const canIdleAct = !actDbg && show && !asleep && !typing && !mousing && !grabbed && !shielding && !petting && !aiWaiting && !aiCelebrating && !aiThinking && ep.amt < 0.05 && Math.abs(orbitAngle) < 0.05;
    if (actDbg) {
      S.idleActKind = actDbg.kind;
    } else if (!canIdleAct) {
      if (S.idleActKind) {
        S.idleActKind = null;
        S.idleActNextAt = t + 5800 + Math.random() * 4400;
      }
    } else {
      if (!S.idleActKind && t >= S.idleActNextAt) {
        let idx = Math.floor(Math.random() * CUSTOM_ACTS.length);
        if (idx === S.lastIdleIdx) idx = (idx + 1) % CUSTOM_ACTS.length;
        S.lastIdleIdx = idx;
        S.idleActKind = CUSTOM_ACTS[idx];
        S.idleActStart = t;
        S.idleActDur = S.idleActKind === "pillow_doze" ? 9400 : 5800;
      }
      if (S.idleActKind && t - S.idleActStart >= S.idleActDur) {
        S.idleActKind = null;
        S.idleActNextAt = t + 6200 + Math.random() * 4500;
      }
    }
    const actU = actDbg ? clamp(actDbg.u ?? 0.5, 0, 1) : (S.idleActKind ? clamp((t - S.idleActStart) / S.idleActDur, 0, 1) : 0);
    const actEnv = S.idleActKind ? smootherstep(0.0, 0.16, actU) * (1 - smootherstep(0.84, 1.0, actU)) : 0;
    const swayGoal = S.idleActKind === "happy_sway" ? actEnv : 0;
    const dozeGoal = S.idleActKind === "pillow_doze" ? actEnv : 0;
    S.swayAmt += (swayGoal - S.swayAmt) * ease(swayGoal ? 5.8 : 12);
    S.dozeAmt += (dozeGoal - S.dozeAmt) * ease(dozeGoal ? 4.2 : 12);
    const swayW = smootherstep(0, 1, S.swayAmt);
    const dozeW = smootherstep(0, 1, S.dozeAmt);
    const dozeRestW = smootherstep(0.28, 0.85, dozeW);
    const customActSum = clamp(swayW + dozeW, 0, 1);

    let keySumX = 0;
    let keyCount = 0;
    if (show) {
      for (const side of ["L", "R"]) {
        const p = pawRig[side];
        if (p.worldX != null && (p.keys.size > 0 || t - p.tapAt < 340)) {
          keySumX += p.worldX;
          keyCount++;
        }
      }
    }
    let shiftTargetX = 0;
    let shiftTargetZ = 0;
    if (show && !shielding && S.shield < 0.12 && !asleep && !grabbed && !aiCelebrating) {
      if (keyCount > 0) {
        shiftTargetX = clamp((keySumX / keyCount - DESK_DX) * 0.64, -0.78, 0.78);
        if (mousing) shiftTargetX = clamp(mix(shiftTargetX, -0.72, 0.50), -0.90, 0.20);
        shiftTargetZ = 0.12;
      } else if (mousing) {
        shiftTargetX = -0.78;
        shiftTargetZ = 0.14;
      } else if (hover && pawRig[lastSide].worldX != null) {
        shiftTargetX = clamp((pawRig[lastSide].worldX - DESK_DX) * 0.40, -0.48, 0.48);
        shiftTargetZ = 0.06;
      }
    }
    S.shiftX += (shiftTargetX - S.shiftX) * ease(keyCount ? 14 : mousing ? 10 : 4);
    S.shiftZ += (shiftTargetZ - S.shiftZ) * ease(keyCount ? 12 : mousing ? 10 : 4);
    const deskEngage = show && !shielding && S.shield < 0.12 && !asleep && !grabbed && !aiCelebrating && (keyCount > 0 || mousing);
    S.deskAmt += ((deskEngage ? 1 : 0) - S.deskAmt) * ease(deskEngage ? 11 : 6);
    const leanTargetX = deskEngage ? (keyCount > 0 ? 0.10 : 0.11) : 0;
    const leanTargetZ = show && !shielding && S.shield < 0.12 && !asleep && !grabbed && !aiCelebrating && mousing && !keyCount ? 0.06 : 0;
    S.leanX += (leanTargetX - S.leanX) * ease(10);
    S.leanZ += (leanTargetZ - S.leanZ) * ease(10);

    upper.scale.set(
      1 + breath * 0.014 + jumpSquash,
      1 + breath * 0.014 - Math.max(sleep, dozeRestW * 0.8) * 0.05 - jumpSquash * 1.3,
      1 + breath * 0.02 + jumpSquash * 0.5,
    );
    upper.rotation.x = S.leanX * (1 - ep.amt) * (1 - S.shield);
    upper.rotation.z = S.leanZ * (1 - ep.amt) * (1 - S.shield);
    pet.position.x = mix(S.shiftX, ep.rootX, ep.amt);
    pet.position.y = ((state.hop || 0) * 0.28 - 0.06 * S.deskAmt) * (1 - ep.amt) + jumpY * (1 - ep.amt * 0.5)
      + ep.rootY * ep.amt + S.grab * (0.08 + Math.sin(t / 120) * 0.025);
    pet.position.z = PET_Z + S.shiftZ * (1 - ep.amt);
    pet.rotation.set(0, ep.rootRotY * ep.amt, ep.rootRotZ * ep.amt);

    const aiWag = aiCelebrating ? Math.sin(t / 75) * 0.4 : 0;
    const rhythmWag = rhythmActive && !asleep ? Math.sin(t / 135) * (0.14 + rhythmBeat * 0.18) : 0;
    const wag = S.grab * Math.sin(t / 95) * 0.35 + S.pet * Math.sin(t / 240) * 0.22 + aiWag + rhythmWag + (typing ? Math.sin(t / 140) * 0.1 : 0);
    tailGroup.rotation.y = wag + Math.sin(t / 720) * 0.08;
    if (speciesAnim.length || tailAnim.length) {
      // 幼龙小肉翼随呼吸 / 打字 / 庆祝轻扇；鲸尾鳍随呼吸柔和上下摆
      const flap = Math.sin(S.phase * 1.4) * 0.08
        + (typing ? Math.sin(t / 95) * 0.14 : 0)
        + (aiCelebrating ? Math.sin(t / 70) * 0.30 : 0)
        + S.aiThinkAmt * Math.sin(t / 420) * 0.05;
      for (const n of speciesAnim) n.rotation.y = n.userData.baseRy + (n.userData.side || 1) * flap;
      for (const n of tailAnim) n.rotation.x = n.userData.baseRx + Math.sin(S.phase * 1.1) * 0.10 + (typing ? Math.sin(t / 160) * 0.06 : 0);
    }

    const petSide = state.petSide || -1;
    let turnT = 0;
    let nodT = 0;
    let tiltT = 0;
    if (asleep) {
      nodT = 0.44;
      tiltT = 0.14;
    } else if (shielding || S.shield > 0.08) {
      turnT = -0.18;
      nodT = 0.06;
      tiltT = 0.09;
    } else if (aiCelebrating) {
      nodT = -0.14;
      tiltT = Math.sin(t / 150) * 0.09;
    } else if (petting) {
      turnT = -petSide * 0.08;
      nodT = -0.12;
      tiltT = petSide * 0.12 + Math.sin(t / 330) * 0.06;
    } else if (looking) {
      turnT = lastSide === "L" ? -0.25 : 0.25;
      nodT = 0.26;
    } else if (aiWaiting) {
      turnT = 0.10;
      nodT = -0.12;
      tiltT = 0.10 + Math.sin(t / 380) * 0.05;
    } else if (rhythmActive) {
      turnT = peeking ? peekDir * (0.28 + rhythmBeat * 0.08) : rhythmSide * 0.12 + Math.sin(t / 360) * 0.07;
      nodT = -0.05 + rhythmBeat * 0.15;
      tiltT = peeking
        ? -peekDir * 0.09 + rhythmSide * (0.05 + rhythmBeat * 0.07)
        : rhythmSide * (0.08 + rhythmBeat * 0.08);
    } else if (follow) {
      turnT = clamp(pdx * 0.52, -0.42, 0.42);
      nodT = clamp(pdy * 0.42, -0.24, 0.38);
    } else if (mousing) {
      turnT = -0.32;
      nodT = 0.20;
    } else if (peeking) {
      turnT = peekDir * 0.24 + Math.sin(t / 2400) * 0.05;
      nodT = -0.04;
      tiltT = -peekDir * 0.08 + Math.sin(t / 2200) * 0.03;
    } else {
      turnT = Math.sin(t / 2600) * 0.05;
    }
    if (customActSum > 0.01 && !grabbed && !shielding && !petting && !aiCelebrating && ep.amt < 0.08) {
      const mNorm = 1 / Math.max(swayW + dozeW, 1e-4);
      const actTurn = (Math.sin(t / 320) * 0.14 * swayW + 0.04 * dozeW) * mNorm;
      const actNod = (-0.06 * swayW + 0.34 * dozeW) * mNorm;
      const actTilt = (Math.sin(t / 320) * 0.14 * swayW + 0.14 * dozeW) * mNorm;
      turnT = mix(turnT, actTurn, customActSum);
      nodT = mix(nodT, actNod, customActSum);
      tiltT = mix(tiltT, actTilt, customActSum);
    }
    if (ep.amt > 0.02 && !show && !asleep && !shielding && S.shield <= 0.08 && !petting && !aiCelebrating && !aiWaiting) {
      const lookWeight = state.pointer ? 0.22 : 0;
      turnT = mix(turnT, mix(ep.headTurn, turnT, lookWeight), ep.amt);
      nodT = mix(nodT, mix(ep.headNod, nodT, lookWeight), ep.amt);
      tiltT = mix(tiltT, ep.headTilt, ep.amt);
    }
    if (S.aiThinkAmt > 0.01 && !asleep && !grabbed && !shielding && !petting && !aiCelebrating && !aiWaiting && ep.amt < 0.05) {
      const thinkTurn = -0.07 + Math.sin(t / 2400) * 0.04;
      const thinkNod = -0.07 + Math.sin(t / 1900) * 0.02;
      const thinkTilt = -0.10 + Math.sin(t / 2100) * 0.02;
      turnT = mix(turnT, thinkTurn, S.aiThinkAmt);
      nodT = mix(nodT, thinkNod, S.aiThinkAmt);
      tiltT = mix(tiltT, thinkTilt, S.aiThinkAmt);
    }
    const shieldHead = shielding || S.shield > 0.08;
    S.turn += (turnT - S.turn) * ease(shieldHead ? 15 : 7);
    S.nod += (nodT - S.nod) * ease(shieldHead ? 15 : 6);
    S.tilt += (tiltT - S.tilt) * ease(shieldHead ? 12 : 5);
    const headRotK = rigMetrics?.headRotScale ?? 1;
    head.rotation.set(S.nod * headRotK, S.turn * headRotK, S.tilt * headRotK);

    const rhythmEarPerk = rhythmActive && !asleep ? 0.05 + rhythmBeat * 0.12 : peeking && !asleep ? 0.04 : 0;
    for (const en of earNodes) {
      const sgn = en.position.x < 0 ? -1 : 1;
      const relax = (Math.max(sleep, dozeRestW * 0.85) * 0.14 + S.pet * 0.18 + 0.14 * S.shield - rhythmEarPerk) * sgn;
      en.rotation.z = (en.userData.baseRz || 0) + relax + ((aiCelebrating || swayW > 0.2) ? Math.sin(t / 110) * 0.08 * Math.max(aiCelebrating ? 1 : 0, swayW) : 0) + (rhythmActive && !asleep ? rhythmSide * rhythmBeat * 0.06 : 0);
    }

    if (t > S.blinkAt) {
      S.blinkUntil = t + 130;
      S.blinkAt = t + 2600 + Math.random() * 2800;
    }
    const blinking = t < S.blinkUntil && !grabbed && dozeRestW < 0.35;
    const lidT = Math.max(sleep, dozeRestW, state.close || 0, S.shield, blinking ? 1 : 0, petting ? 1 : 0);
    S.lid += (lidT - S.lid) * ease(22);
    const globalShut = S.lid > 0.65 || bp.parts.eyes === "sleepy";
    const thinkDx = S.aiThinkAmt > 0.02 && !follow ? Math.sin(t / 2400) * 0.014 * S.aiThinkAmt : 0;
    const thinkDy = S.aiThinkAmt > 0.02 && !follow ? -0.014 * S.aiThinkAmt : 0;
    const pupilDx = ep.amt > 0.02 && !show ? clamp(ep.gazeX * 0.11 + (follow ? clamp(pdx * 0.03, -0.015, 0.015) : 0), -0.032, 0.032) : peeking && rhythmActive ? peekDir * 0.028 : follow ? clamp(pdx * 0.06, -0.03, 0.03) : peeking ? peekDir * 0.022 : thinkDx;
    const pupilDy = ep.amt > 0.02 && !show ? clamp(ep.gazeY * 0.10, -0.025, 0.025) : peeking && rhythmActive ? -0.004 : follow ? clamp(pdy * 0.06, -0.03, 0.03) : thinkDy;
    for (const e of eyeNodes) {
      if (e.isVisor) continue;
      const shut = globalShut || !!e.alwaysShut;
      e.open.visible = !shut;
      e.shut.visible = shut;
      if (!shut && e.pupil) {
        e.pupil.position.x = (-0.035 + pupilDx) * bp.body.headScale;
        e.pupil.position.y = (0.035 - pupilDy) * bp.body.headScale;
      }
    }

    if (S.shield > 0.01 || ep.amt > 0.01) stageRoot.updateMatrixWorld(true);
    const shieldHold = shielding || S.shield > 0.12;
    const bodyScale = bp.body.bodyScale;
    const coverPose = S.shield * (1 - S.grab);
    const coverWeight = smootherstep(0.03, 0.35, coverPose);
    coverInkAmount.value = coverWeight;
    if (armOutlineState) {
      armOutlineState.colorUniform.value.lerpColors(
        armOutlineState.baseColor,
        armOutlineState.coverColor,
        coverWeight,
      );
    }
    for (const side of ["L", "R"]) {
      const p = pawRig[side];
      const since = t - p.tapAt;
      if (show && !shieldHold && p.worldX != null && (p.keys.size || since < STRIKE + 110)) {
        p.to.set(toLocalX(p.worldX), KEY_TOP / PET_SCALE + 0.09, toLocalZ(p.worldZ));
      }
      if (show && !shieldHold && since < STRIKE) {
        if (since > 0 && p.tapAt >= state.checkTapSince) drewKeyTap = true;
        const k = 1 - Math.pow(1 - Math.min(1, since / 64), 3);
        p.pos.lerpVectors(p.from, p.to, k);
        const peak = Math.max(p.from.y, p.to.y + 0.56);
        p.pos.y = since < RISE ? mix(p.from.y, peak, since / RISE) : mix(peak, p.to.y - 0.03, ((since - RISE) / FALL) ** 2);
      } else {
        if (!p.landed) {
          p.landed = true;
          jolt = t;
        }
        if (show && !shieldHold && p.keys.size) {
          p.pos.x += (p.to.x - p.pos.x) * ease(30);
          p.pos.z += (p.to.z - p.pos.z) * ease(30);
          p.pos.y += (p.to.y - 0.04 - p.pos.y) * ease(30);
        } else if (!show || shieldHold || since > STRIKE + 110) {
          if (show && !shieldHold && side === "L" && mousing && !shielding) {
            goal.set(
              toLocalX(mouseContainer.position.x + 0.05),
              (0.29 - (state.mouseDown ? 0.04 : 0)) / PET_SCALE,
              toLocalZ(mouseContainer.position.z - 0.03),
            );
            p.pos.lerp(goal, ease(16));
          } else if (S.grab > 0.05) {
            goal.copy(HOVER[side]);
            goal.y += 0.12 + Math.sin(t / 130 + (side === "L" ? 0 : 1.6)) * 0.05;
            p.pos.lerp(goal, ease(14));
          } else if (S.shield > 0.03) {
            goal.set(
              side === "L" ? -rightEye.x : rightEye.x,
              rightEye.y + 0.06 * bodyScale,
              rightEye.z + 0.25 * bodyScale + 0.055,
            );
            head.localToWorld(goal);
            upper.worldToLocal(goal);
            goal.lerpVectors(REST[side], goal, S.shield);
            goal.z += Math.sin(S.shield * Math.PI) * 0.32 * bp.body.headScale;
            p.pos.lerp(goal, ease(28));
          } else if (aiCelebrating) {
            const s = side === "L" ? -1 : 1;
            goal.set(s * 0.68, 1.48 + Math.sin(t / 80 + s) * 0.09, 0.72);
            p.pos.lerp(goal, ease(16));
          } else if (ep.amt > 0.02 && !show) {
            shWorld.copy(SHOULDER[side]).multiplyScalar(bp.body.bodyScale);
            ep.getPawTarget(side, upper, shWorld, peekPawGoal, 1.05 * bp.body.bodyScale);
            p.pos.lerp(peekPawGoal, ease(ep.waveAmt > 0.05 ? 20 : 14));
          } else if (side === "R" && S.waveAmt > 0.05) {
            goal.set(0.70 + Math.sin(t / 72) * 0.16, 1.48 + Math.cos(t / 72) * 0.06, 0.76);
            p.pos.lerp(goal, ease(18));
          } else if (side === "R" && S.aiThinkAmt > 0.02 && !hover) {
            // 托腮思考安全位：右爪内收抬升至下颊侧前方，自然呼应脸颊、高于围巾、零穿脸零穿围巾
            // 物种骨架：thinkAnchors 由 computeBodyArchetypeRig 针对吻部 / 鸭喙 / CRT 外框求解，零穿脸零穿吻 / 喙 / 屏
            const thinkX = thinkAnchors.rx * 0.66 + 0.08 * bodyScale;
            const thinkY = head.position.y - thinkAnchors.topY * 0.26 + Math.sin(S.phase * 0.7) * 0.016;
            const thinkZ = head.position.z + thinkAnchors.frontZ * 0.86 + 0.14 * bodyScale;
            goal.copy(REST[side]).lerp(actGoal.set(thinkX, thinkY, thinkZ), S.aiThinkAmt);
            p.pos.lerp(goal, ease(12));
          } else if (show && hover) {
            goal.copy(HOVER[side]);
            p.pos.lerp(goal, ease(20));
          } else if (ep.amt > 0.02) {
            shWorld.copy(SHOULDER[side]).multiplyScalar(bp.body.bodyScale);
            ep.getPawTarget(side, upper, shWorld, peekPawGoal, 1.05 * bp.body.bodyScale);
            goal.copy(REST[side]).lerp(peekPawGoal, ep.amt);
            p.pos.lerp(goal, ease(14));
          } else {
            goal.copy(REST[side]);
            if (customActSum > 0.01) {
              const s = side === "L" ? -1 : 1;
              const swX = side === "R" ? 0.88 + Math.sin(t / 110) * 0.10 : -0.36 + Math.sin(t / 220) * 0.05;
              const swY = side === "R" ? 1.52 + Math.cos(t / 110) * 0.06 : 0.28 + Math.abs(Math.sin(t / 220)) * 0.06;
              const swZ = side === "R" ? 0.66 : 0.80;
              const dzX = s * 0.22;
              const dzY = 0.22;
              const dzZ = 0.74;
              const mNorm = 1 / Math.max(swayW + dozeW, 1e-4);
              actGoal.set(
                (swX * swayW + dzX * dozeW) * mNorm,
                (swY * swayW + dzY * dozeW) * mNorm,
                (swZ * swayW + dzZ * dozeW) * mNorm,
              );
              goal.lerp(actGoal, customActSum);
            }
            p.pos.lerp(goal, ease(9));
          }
        }
      }

      shWorld.copy(SHOULDER[side]).multiplyScalar(bodyScale);
      if (S.deskAmt > 0.001) {
        deskShTmp.copy(DESK_SHOULDER[side]).multiplyScalar(bodyScale);
        shWorld.lerp(deskShTmp, S.deskAmt * (1 - coverPose) * (1 - ep.amt));
      }
      shWorld.lerp(p.coverShoulder, coverPose);
      const restLen = Math.max(0.85, SHOULDER[side].distanceTo(REST_BASE[side])) * bodyScale;
      const allowLong = Math.max(coverPose, ep.amt, aiCelebrating ? 0.35 : 0, S.waveAmt * 0.3, side === "R" ? S.aiThinkAmt * 0.45 : 0);
      const maxArmLen = mix(restLen * 1.12, 2.35 * bodyScale, allowLong);
      dirVec.subVectors(p.pos, shWorld);
      const rawLen = dirVec.length();
      const clampedLen = clamp(rawLen, 0.15, maxArmLen);
      if (rawLen > 1e-5) dirVec.divideScalar(rawLen);
      else dirVec.set(0, -1, 0);
      pawEnd.copy(shWorld).addScaledVector(dirVec, clampedLen);
      if (p.handMesh) {
        p.handMesh.position.copy(pawEnd);
      }
      const armThick = bodyScale * (coverPose > 0.02 ? 1 : 1 + Math.max(0, clampedLen / restLen - 1) * 0.16);
      const sSign = side === "L" ? -1 : 1;
      const isMouseArm = show && !shieldHold && side === "L" && mousing && !shielding;
      const isDeskArm = isMouseArm || (show && !shieldHold && (p.keys.size > 0 || since < STRIKE + 110));
      const bendW = (1 - coverPose) * (1 - ep.amt) * smooth(0.26, 0.72, clampedLen);
      const bendOut = (isMouseArm ? 0.24 : isDeskArm ? 0.14 : 0.08) * bodyScale * bendW;
      const bendY = (isMouseArm ? 0.08 : 0.02) * bodyScale * bendW;
      const bendZ = (isMouseArm ? 0.08 : 0.16) * bodyScale * bendW;
      elbowVec.copy(shWorld).add(pawEnd).multiplyScalar(0.5);
      elbowVec.x += sSign * bendOut;
      elbowVec.y += bendY;
      elbowVec.z += bendZ;

      if (p.shoulderCapMesh) {
        p.shoulderCapMesh.position.copy(shWorld);
        p.shoulderCapMesh.scale.setScalar(armThick);
      }
      if (p.elbowMesh) {
        p.elbowMesh.position.copy(elbowVec);
        p.elbowMesh.scale.setScalar(armThick);
      }
      if (p.armMesh) {
        segDir.subVectors(elbowVec, shWorld);
        const segLen = Math.max(0.05, segDir.length());
        segDir.divideScalar(segLen);
        midVec.copy(shWorld).add(elbowVec).multiplyScalar(0.5);
        p.armMesh.position.copy(midVec);
        p.armMesh.quaternion.setFromUnitVectors(upVec, segDir);
        p.armMesh.scale.set(armThick, segLen, armThick);
      }
      if (p.forearmMesh) {
        segDir.subVectors(pawEnd, elbowVec);
        const segLen = Math.max(0.05, segDir.length());
        segDir.divideScalar(segLen);
        midVec.copy(elbowVec).add(pawEnd).multiplyScalar(0.5);
        p.forearmMesh.position.copy(midVec);
        p.forearmMesh.quaternion.setFromUnitVectors(upVec, segDir);
        p.forearmMesh.scale.set(armThick, segLen, armThick);
      }
      poseFin(p, shWorld, pawEnd, sSign, armThick);
    }

    const fxBlocked = grabbed || shielding || typing || mousing || ep.amt > 0.12;
    const customSleepFx = fxBlocked ? 0 : (asleep ? 1 : dozeRestW);
    const customMoodFx = fxBlocked || asleep || dozeRestW > 0.25 ? 0 : clamp(swayW + (petting ? 0.85 : 0) + (aiCelebrating ? 0.95 : 0), 0, 1);
    const customThinkFx = fxBlocked || asleep || dozeRestW > 0.25 ? 0 : S.aiThinkAmt;
    head.getWorldPosition(vfxAnchor);
    const vfxRes = ipVfx
      ? ipVfx.update({
          anchor: vfxAnchor,
          sleepAmt: customSleepFx,
          snoreAmt: 0,
          moodAmt: customMoodFx,
          thinkAmt: customThinkFx,
          offsetX: 0.74,
          offsetY: 0.34,
          haloX: 1.02,
          haloY: 0.32,
          driftX: 0.42,
          driftY: 0.52,
          t,
          phase: S.phase,
          dt,
        })
      : { animating: false };
    const actDelta = Math.abs(swayGoal - S.swayAmt) > 0.01 || Math.abs(dozeGoal - S.dozeAmt) > 0.01 || Math.abs((aiThinking ? 1 : 0) - S.aiThinkAmt) > 0.01;
    S.actAnimating = actDelta || S.aiThinkAmt > 0.02 || S.idleActKind === "happy_sway" || (S.idleActKind === "pillow_doze" && (actU < 0.20 || actU > 0.80)) || (ju >= 0 && ju < 1) || vfxRes.animating;

    themeCtrl?.update(t * 0.001);
    kbReveal.apply(show, dt);
    edgePeek.measurePeekFace(state);
    renderer.render(scene, camera);
    kbReveal.restore();
    return drewKeyTap;
  }

  function renderSnapshotFrame({
    width = 512,
    height = 512,
    dpr = 1,
    angleDeg = -16,
    showKeyboard = true,
    background = "transparent",
    framing = "stage",
    fill = 0.84,
  } = {}) {
    if (disposed) return;
    const safeW = Math.max(64, Math.min(2048, Math.round(Number(width) || 512)));
    const safeH = Math.max(64, Math.min(2048, Math.round(Number(height) || 512)));
    const safeDpr = Math.max(1, Math.min(3, Number(dpr) || 1));

    syncDrawingBuffer(renderer, canvas, safeW, safeH, safeDpr);
    camera.aspect = safeW / safeH;
    camera.updateProjectionMatrix();

    // 锁定确定性 Hero 展台帧：固定 3/4 视角、固定呼吸与睁眼微笑相位、零随机眨眼与指针抖动
    const prevClearCol = new THREE.Color();
    renderer.getClearColor(prevClearCol);
    const prevClearAlpha = renderer.getClearAlpha();
    if (!background || background === "transparent") {
      renderer.setClearColor(0x000000, 0);
    } else {
      renderer.setClearColor(new THREE.Color(background), 1);
    }

    const rad = ((Number(angleDeg) || 0) * Math.PI) / 180;
    orbitAngle = rad;
    stageRoot.rotation.set(0, rad, 0);
    const heroBreath = Math.sin(0.45);
    upper.scale.set(1 + heroBreath * 0.012, 1 + heroBreath * 0.012, 1 + heroBreath * 0.016);
    upper.rotation.set(0, 0, 0);
    pet.position.set(0, 0, PET_Z);
    pet.rotation.set(0, 0, 0);
    tailGroup.rotation.y = 0.04;
    const heroRotK = rigMetrics?.headRotScale ?? 1;
    head.rotation.set(-0.02 * heroRotK, 0.0, 0.04 * heroRotK);
    for (const en of earNodes) en.rotation.z = en.userData.baseRz || 0;
    const isSleepyEyes = bp.parts.eyes === "sleepy";
    for (const e of eyeNodes) {
      if (e.isVisor) continue;
      const shut = isSleepyEyes || !!e.alwaysShut;
      e.open.visible = !shut;
      e.shut.visible = shut;
      if (!shut && e.pupil) {
        e.pupil.position.x = -0.035 * bp.body.headScale;
        e.pupil.position.y = 0.035 * bp.body.headScale;
      }
    }
    coverInkAmount.value = 0;
    if (armOutlineState) armOutlineState.colorUniform.value.copy(armOutlineState.baseColor);
    const bodyScale = bp.body.bodyScale;
    for (const side of ["L", "R"]) {
      const p = pawRig[side];
      p.pos.copy(REST[side]);
      shWorld.copy(SHOULDER[side]).multiplyScalar(bodyScale);
      const restLen = Math.max(0.85, SHOULDER[side].distanceTo(REST_BASE[side])) * bodyScale;
      dirVec.subVectors(p.pos, shWorld);
      const rawLen = dirVec.length();
      const clampedLen = clamp(rawLen, 0.15, restLen * 1.12);
      if (rawLen > 1e-5) dirVec.divideScalar(rawLen);
      else dirVec.set(0, -1, 0);
      pawEnd.copy(shWorld).addScaledVector(dirVec, clampedLen);
      if (p.handMesh) p.handMesh.position.copy(pawEnd);
      const sSign = side === "L" ? -1 : 1;
      const bendW = smooth(0.26, 0.72, clampedLen);
      elbowVec.copy(shWorld).add(pawEnd).multiplyScalar(0.5);
      elbowVec.x += sSign * 0.08 * bodyScale * bendW;
      elbowVec.y += 0.02 * bodyScale * bendW;
      elbowVec.z += 0.16 * bodyScale * bendW;
      if (p.shoulderCapMesh) {
        p.shoulderCapMesh.position.copy(shWorld);
        p.shoulderCapMesh.scale.setScalar(bodyScale);
      }
      if (p.elbowMesh) {
        p.elbowMesh.position.copy(elbowVec);
        p.elbowMesh.scale.setScalar(bodyScale);
      }
      if (p.armMesh) {
        segDir.subVectors(elbowVec, shWorld);
        const segLen = Math.max(0.05, segDir.length());
        segDir.divideScalar(segLen);
        midVec.copy(shWorld).add(elbowVec).multiplyScalar(0.5);
        p.armMesh.position.copy(midVec);
        p.armMesh.quaternion.setFromUnitVectors(upVec, segDir);
        p.armMesh.scale.set(bodyScale, segLen, bodyScale);
      }
      if (p.forearmMesh) {
        segDir.subVectors(pawEnd, elbowVec);
        const segLen = Math.max(0.05, segDir.length());
        segDir.divideScalar(segLen);
        midVec.copy(elbowVec).add(pawEnd).multiplyScalar(0.5);
        p.forearmMesh.position.copy(midVec);
        p.forearmMesh.quaternion.setFromUnitVectors(upVec, segDir);
        p.forearmMesh.scale.set(bodyScale, segLen, bodyScale);
      }
      poseFin(p, shWorld, pawEnd, sSign, bodyScale);
    }
    for (const n of speciesAnim) n.rotation.y = n.userData.baseRy;
    for (const n of tailAnim) n.rotation.x = n.userData.baseRx;

    const prevBoardVis = board.visible;
    const prevMouseVis = mouseContainer.visible;
    const prevVfxVis = ipVfx?.group ? ipVfx.group.visible : false;
    board.visible = !!showKeyboard;
    mouseContainer.visible = !!showKeyboard;
    if (ipVfx?.group) ipVfx.group.visible = false;
    themeCtrl?.update(0);
    stageRoot.updateMatrixWorld(true);

    // framing === "hero"：按可见网格包围盒自动取景，让角色在画面中居中饱满（广场缩略图用），结束后还原相机
    const prevCamPos = camera.position.clone();
    const prevCamQuat = camera.quaternion.clone();
    const prevFov = camera.fov;
    if (framing === "hero") {
      const targets = showKeyboard ? [pet, board, mouseContainer] : [pet];
      fitCameraToVisible(targets, clamp(Number(fill) || 0.84, 0.4, 0.98));
    }
    renderer.render(scene, camera);
    if (framing === "hero") {
      camera.position.copy(prevCamPos);
      camera.quaternion.copy(prevCamQuat);
      camera.fov = prevFov;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
    }

    board.visible = prevBoardVis;
    mouseContainer.visible = prevMouseVis;
    if (ipVfx?.group) ipVfx.group.visible = prevVfxVis;
    renderer.setClearColor(prevClearCol, prevClearAlpha);
  }

  function fitCameraToVisible(roots, fill) {
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    for (const root of roots) {
      if (!root?.visible) continue;
      root.traverseVisible((o) => {
        if (!o.isMesh || !o.geometry) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        tmp.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
        box.union(tmp);
      });
    }
    if (box.isEmpty()) return;
    const corners = [];
    for (let i = 0; i < 8; i++) {
      corners.push(V(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
    }
    const center = box.getCenter(V(0, 0, 0));
    const dir = camera.position.clone().sub(V(0, 1.40, 0)).normalize();
    const radius = Math.max(0.1, box.getSize(V(0, 0, 0)).length() / 2);
    let dist = radius / Math.sin(((camera.fov * Math.PI) / 180) / 2);
    const right = V(0, 0, 0);
    const up = V(0, 0, 0);
    const p = V(0, 0, 0);
    for (let iter = 0; iter < 4; iter++) {
      camera.position.copy(center).addScaledVector(dir, dist);
      camera.lookAt(center);
      camera.updateMatrixWorld(true);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const c of corners) {
        p.copy(c).project(camera);
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
      }
      // 把投影中心平移回画面中心
      const halfH = Math.tan(((camera.fov * Math.PI) / 180) / 2) * dist;
      const halfW = halfH * camera.aspect;
      right.setFromMatrixColumn(camera.matrixWorld, 0);
      up.setFromMatrixColumn(camera.matrixWorld, 1);
      center.addScaledVector(right, ((minX + maxX) / 2) * halfW).addScaledVector(up, ((minY + maxY) / 2) * halfH);
      const extent = Math.max((maxX - minX) / 2, (maxY - minY) / 2);
      if (extent > 1e-4) dist *= extent / fill;
    }
    camera.position.copy(center).addScaledVector(dir, dist);
    camera.lookAt(center);
    camera.updateMatrixWorld(true);
  }

  function applyBlueprintPatch(raw) {
    const next = normalizePetBlueprint(raw);
    const dirty = classifyBlueprintDirtyFlags(bp, next);
    rebuildStats.lastDirty = dirty;
    bp = next;
    externalTheme = null;
    if (dirty.full) {
      rebuildCharacter();
      return dirty;
    }
    let touchedGeometry = false;
    if (dirty.materials) syncMatBank();
    if (dirty.pattern) {
      rebuildPattern();
      touchedGeometry = true;
    }
    if (dirty.ears) {
      rebuildEars();
      touchedGeometry = true;
    }
    if (dirty.face) {
      rebuildFace();
      touchedGeometry = true;
    }
    if (dirty.tail) {
      rebuildTail();
      touchedGeometry = true;
    }
    if (dirty.outfit) {
      rebuildOutfit();
      touchedGeometry = true;
    }
    if (dirty.accessory) {
      rebuildAccessory();
      touchedGeometry = true;
    }
    if (dirty.blocks) {
      rebuildBlocks();
      touchedGeometry = true;
    }
    if (dirty.keyboard) {
      rebuildMouseRig();
      rebuildThemeCtrl();
      touchedGeometry = true;
    } else if (dirty.theme) {
      themeCtrl?.apply(petToThemeExtract(bp));
    }
    if (touchedGeometry) {
      syncHitMeshes();
      rebuildStats.partial++;
    } else if (dirty.materials || dirty.theme) {
      rebuildStats.materialOnly++;
    }
    return dirty;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    ipVfx?.dispose();
    themeCtrl?.dispose();
    scene.traverse((o) => {
      o.geometry?.dispose?.();
      const list = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of list) {
        if (sharedMats.has(m)) continue;
        m.map?.dispose?.();
        m.dispose?.();
      }
    });
    disposeMatBank();
    renderer.dispose();
    renderer.forceContextLoss?.();
  }

  resize();
  return {
    id: "custom",
    visiblePetBounds: edgePeek.visiblePetBounds, visibleHeadBounds: edgePeek.visibleHeadBounds,
    peekFaceBounds: edgePeek.peekFaceBounds,
    tier: initialTier,
    setQuality: (q) => {
      curTier = q === "low" ? "low" : "high";
      maxDpr = curTier === "low" ? 1.25 : 2;
      resize();
    },
    hit: {
      ellipses: [[276, 214, 118, 198]],
      rects: [[40, 368, 536, 500]],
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
    setTheme: (raw) => {
      externalTheme = raw || null;
      themeCtrl?.apply(externalTheme || petToThemeExtract(bp));
    },
    getTheme: () => themeCtrl?.get() || null,
    setBlueprint: applyBlueprintPatch,
    getBlueprint: () => bp,
    getRebuildStats: () => ({ ...rebuildStats }),
    renderSnapshotFrame,
    setOrbitAngle: (rad) => {
      orbitAngle = Number(rad) || 0;
    },
  };
}

let sharedSnapshotCanvas = null;
let sharedSnapshotLive = null;

/**
 * 确定性单帧 2x 快照导出器：
 * 复用内部共享离屏 canvas 与 WebGLRenderer，锁定 -16° 3/4 潮玩展示角、固定呼吸与睁眼微笑相位，
 * 返回 `{ dataUrl, width, height, blueprint, toBlob }`，供 AI 创作预览、P2 广场与自动化验收直接复用。
 */
export function renderBlueprintSnapshot(
  bp,
  {
    width = 512,
    height = 512,
    dpr = 1,
    angleDeg = -16,
    showKeyboard = true,
    background = "transparent",
    format = "image/webp",
    quality = 0.88,
    framing = "stage",
    fill = 0.84,
  } = {},
) {
  if (typeof document === "undefined") {
    throw new Error("renderBlueprintSnapshot requires a browser DOM with WebGL support");
  }
  const normBp = normalizePetBlueprint(bp);
  if (!sharedSnapshotCanvas || !sharedSnapshotLive) {
    sharedSnapshotCanvas = document.createElement("canvas");
    sharedSnapshotLive = createCustomLive(sharedSnapshotCanvas, normBp);
    if (!sharedSnapshotLive) {
      sharedSnapshotCanvas = null;
      throw new Error("WebGL unavailable for renderBlueprintSnapshot");
    }
  } else {
    sharedSnapshotLive.setBlueprint(normBp);
  }

  sharedSnapshotLive.renderSnapshotFrame({
    width,
    height,
    dpr,
    angleDeg,
    showKeyboard,
    background,
    framing,
    fill,
  });

  const mime = typeof format === "string" && format.startsWith("image/") ? format : "image/webp";
  const q = clamp(Number(quality) || 0.88, 0.1, 1);
  let dataUrl = "";
  try {
    dataUrl = sharedSnapshotCanvas.toDataURL(mime, q);
  } catch {
    dataUrl = sharedSnapshotCanvas.toDataURL("image/png");
  }
  return {
    dataUrl,
    width: sharedSnapshotCanvas.width,
    height: sharedSnapshotCanvas.height,
    blueprint: normBp,
    toBlob: (fmt = mime, qual = q) => new Promise((resolve) => {
      if (typeof sharedSnapshotCanvas?.toBlob === "function") {
        sharedSnapshotCanvas.toBlob((blob) => resolve(blob), fmt, qual);
      } else {
        resolve(null);
      }
    }),
  };
}

export function disposeBlueprintSnapshotter() {
  sharedSnapshotLive?.dispose();
  sharedSnapshotLive = null;
  sharedSnapshotCanvas = null;
}
