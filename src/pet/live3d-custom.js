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
  syncWebGLViewSize,
} from "./theme-kit.js";
import { normalizePetBlueprint, petToThemeExtract } from "./pet-blueprint.js";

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
 * - 仅在骨架体型（archetype/headScale/bodyScale/chubbiness）或切换 flat 材质管线时全量重建。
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
  renderer.setPixelRatio(Math.min(maxDpr, window.devicePixelRatio || 1));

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

  const REST = { L: V(-0.26, 0.14, 0.80), R: V(0.26, 0.14, 0.80) };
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
    if (eyeStyle === "visor") {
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
        const chMesh = new THREE.Mesh(new THREE.SphereGeometry(0.11 * hs, 14, 10), mCheek);
        chMesh.scale.set(1.18, 0.64, 0.35);
        chMesh.position.set(s * headR[0] * 0.54, -headR[1] * 0.14, faceZ * 0.94);
        faceGroup.add(chMesh);
      }
    }

    const mStyle = bp.parts.mouth;
    if (mStyle === "beak") {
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
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.052 * hs, 12, 10), mDarkFlat);
      nose.scale.set(1.2, 0.78, 0.55);
      nose.position.set(0, mouthY + 0.055 * hs, mouthZ + 0.015);
      faceGroup.add(nose);
      for (const s of [-1, 1]) {
        const st = new THREE.Mesh(new THREE.CapsuleGeometry(0.036 * hs, 0.14 * hs, 8, 10), mDark);
        st.rotation.z = Math.PI / 2 + s * 0.22;
        st.position.set(s * 0.095 * hs, mouthY - 0.015 * hs, mouthZ + 0.025);
        faceGroup.add(st);
      }
    } else {
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.052 * hs, 12, 10), mDarkFlat);
      nose.scale.set(1.2, 0.78, 0.55);
      nose.position.set(0, mouthY + 0.045 * hs, mouthZ + 0.01);
      faceGroup.add(nose);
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

    const fw = bp.parts.facewear || "none";
    const fwZ = faceZ + 0.075;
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
      const bGeo = new THREE.SphereGeometry(0.24 * bs, 16, 14);
      const puff = addOutlinedMesh(tailGroup, bGeo, mSecondary, mOutline, [1, 1, 1], 1.09);
      puff.position.set(0, 0.38 * bs, -bodyR[2] * 0.92);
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

    const arch = ARCH_PRESETS[bp.body.archetype] || ARCH_PRESETS.chubby;
    const hs = bp.body.headScale;
    const bs = bp.body.bodyScale;
    const ch = bp.body.chubbiness;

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

    rigMetrics = { arch, hs, bs, ch, headR, bodyR, headY, torsoY, faceZ, eyeY, eyeX, mouthY, mouthZ, neckY, neckR };
    head.position.set(0, headY, 0.14);
    headAnchors = { rx: headR[0], topY: headR[1], eyeY: 0.04, frontZ: headR[2], scale: hs * 0.9 };

    const { primary: mPrimary, secondary: mSecondary, outline: mOutline, armFill, handFill, armOutMat, handOutMat } = matBank;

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
    torso.add(patternTorsoGroup);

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

    // 3–7. 各独立部位子组
    rebuildPattern();
    rebuildEars();
    rebuildFace();
    rebuildTail();
    rebuildOutfit();
    rebuildAccessory();
    rebuildBlocks();

    // 8. 两段式软弧上臂 + 圆肘球 + 前臂 + 小爪爪（共享模板值 stencilRef = 5）
    const armRadius = 0.145;
    const upperSegGeo = new THREE.CylinderGeometry(armRadius, armRadius, 1, 14);
    const forearmSegGeo = new THREE.CylinderGeometry(armRadius * 0.94, armRadius, 1, 14);
    const jointSphereGeo = new THREE.SphereGeometry(armRadius, 14, 12);
    const handGeo = new THREE.SphereGeometry(1, 18, 14);
    for (const side of ["L", "R"]) {
      const p = pawRig[side];
      p.coverShoulder.set(
        (side === "L" ? -1 : 1) * bodyR[0] * 0.46,
        torso.position.y + bodyR[1] * 0.4,
        torso.position.z + bodyR[2] * 0.72,
      );
      p.armMesh = addStenciledLimbPart(p.group, upperSegGeo, armFill, armOutMat, [1, 1, 1]);
      p.forearmMesh = addStenciledLimbPart(p.group, forearmSegGeo, armFill, armOutMat, [1, 1, 1]);
      p.elbowMesh = addStenciledLimbPart(p.group, jointSphereGeo, armFill, armOutMat, [1, 1, 1]);
      p.shoulderCapMesh = addStenciledLimbPart(p.group, jointSphereGeo, armFill, armOutMat, [1, 1, 1]);
      p.armRim = null;
      p.handMesh = addStenciledLimbPart(p.group, handGeo, handFill, handOutMat, [0.21 * bs, 0.13 * bs, 0.25 * bs]);
      p.handRim = null;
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
    camera,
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
    if (viewW > 2 && viewH > 2) {
      const pr = Math.min(maxDpr, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(viewW * pr) || canvas.height !== Math.round(viewH * pr)) resize();
    }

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
    head.rotation.set(S.nod, S.turn, S.tilt);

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
            const thinkX = headAnchors.rx * 0.66 + 0.08 * bodyScale;
            const thinkY = head.position.y - headAnchors.topY * 0.26 + Math.sin(S.phase * 0.7) * 0.016;
            const thinkZ = head.position.z + headAnchors.frontZ * 0.86 + 0.14 * bodyScale;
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
      const restLen = Math.max(0.85, SHOULDER[side].distanceTo(REST[side])) * bodyScale;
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
    renderer.render(scene, camera);
    kbReveal.restore();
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

    renderer.setPixelRatio(safeDpr);
    renderer.setSize(safeW, safeH, false);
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
    head.rotation.set(-0.02, 0.0, 0.04);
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
      const restLen = Math.max(0.85, SHOULDER[side].distanceTo(REST[side])) * bodyScale;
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
    }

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
