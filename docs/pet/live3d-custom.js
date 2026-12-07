// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 3D 角色创意工坊通用渲染引擎 (`live3d-custom.js`)：
 * 根据 `pet-blueprint.js` 参数蓝图 + 自由 3D 积木实时程序化装配角色，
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
  chubby: { headR: [0.76, 0.64, 0.64], bodyR: [0.84, 0.96, 0.72], headY: 2.18, boxy: false },
  cat: { headR: [0.70, 0.57, 0.60], bodyR: [0.74, 0.94, 0.66], headY: 2.20, boxy: false },
  tall: { headR: [0.68, 0.62, 0.58], bodyR: [0.64, 1.04, 0.58], headY: 2.34, boxy: false },
  cube: { headR: [0.68, 0.62, 0.62], bodyR: [0.70, 0.90, 0.60], headY: 2.16, boxy: true },
};

const RISE = 34;
const FALL = 48;
const STRIKE = RISE + FALL;

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const flat = (color) => new THREE.MeshBasicMaterial({ color });
const rimMat = (color) => new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });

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

function disposeGroupChildren(group) {
  while (group.children.length) {
    const ch = group.children.pop();
    ch.traverse?.((o) => {
      o.geometry?.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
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
  return new THREE.SphereGeometry(0.6, 20, 16);
}

export function createCustomLive(canvas, initialBlueprint = null) {
  let bp = normalizePetBlueprint(initialBlueprint);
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

  /* ---------- 键盘 & 鼠标 ---------- */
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

  const MOUSE_AT = V(DESK_DX - boardW / 2 - 0.36, 0, Z0 + 0.62 * UNIT);
  const mouseRig = createDesignerMouse3D({
    at: MOUSE_AT,
    scale: 1.07,
    rim: 0x1f2b44,
    skirt: "#3c588d",
    palm: "#d8e6fa",
    button: "#f8faff",
    seam: "#475f8c",
    ao: "#94b2de",
    bezel: "#1f2b44",
    channel: "#121b2e",
    wheel: DEFAULT_KB.accent,
    wheelRing: "#cca222",
    hit: DEFAULT_KB.hit,
    emblem: "star",
  });
  const mouse = mouseRig.group;
  const wheel = mouseRig.wheel;
  stageRoot.add(mouse);

  /* ---------- 宠物根节点与骨架 ---------- */
  const pet = new THREE.Group();
  pet.position.set(0, 0, PET_Z);
  pet.scale.setScalar(PET_SCALE);
  stageRoot.add(pet);

  const upper = new THREE.Group();
  pet.add(upper);

  const torso = new THREE.Group();
  const tailGroup = new THREE.Group();
  const bodyBlocksGroup = new THREE.Group();
  upper.add(torso, tailGroup, bodyBlocksGroup);

  const head = new THREE.Group();
  const headPartsGroup = new THREE.Group();
  const earsGroup = new THREE.Group();
  const faceGroup = new THREE.Group();
  const headAccExtraGroup = new THREE.Group();
  const headBlocksGroup = new THREE.Group();
  head.add(headPartsGroup, earsGroup, faceGroup, headAccExtraGroup, headBlocksGroup);
  upper.add(head);

  const REST = { L: V(-0.26, 0.14, 0.80), R: V(0.26, 0.14, 0.80) };
  const HOVER = { L: V(-0.46, 1.06, 0.90), R: V(0.46, 1.06, 0.90) };
  const SHOULDER = { L: V(-0.44, 1.44, 0.22), R: V(0.44, 1.44, 0.22) };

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

  function rebuildCharacter() {
    disposeGroupChildren(torso);
    disposeGroupChildren(tailGroup);
    disposeGroupChildren(bodyBlocksGroup);
    disposeGroupChildren(headPartsGroup);
    disposeGroupChildren(earsGroup);
    disposeGroupChildren(faceGroup);
    disposeGroupChildren(headAccExtraGroup);
    disposeGroupChildren(headBlocksGroup);
    for (const side of ["L", "R"]) disposeGroupChildren(pawRig[side].group);
    eyeNodes = [];
    earNodes = [];
    customHitMeshesHead = [];
    customHitMeshesBody = [];

    const arch = ARCH_PRESETS[bp.body.archetype] || ARCH_PRESETS.chubby;
    const hs = bp.body.headScale;
    const bs = bp.body.bodyScale;
    const ch = bp.body.chubbiness;

    const headR = [arch.headR[0] * hs * (0.9 + ch * 0.1), arch.headR[1] * hs, arch.headR[2] * hs * (0.9 + ch * 0.1)];
    const bodyR = [arch.bodyR[0] * bs * ch, arch.bodyR[1] * bs, arch.bodyR[2] * bs * ch];
    const headY = 0.6 + bodyR[1] * 1.48;
    head.position.set(0, headY, 0.14);
    headAnchors = { rx: headR[0], topY: headR[1], eyeY: 0.04, frontZ: headR[2], scale: hs * 0.9 };

    const mPrimary = flat(bp.colors.primary);
    const mSecondary = flat(bp.colors.secondary);
    const mAccent = flat(bp.colors.accent);
    const mOutline = rimMat(bp.colors.outline);
    const mEye = flat(bp.colors.eye);
    const mCheek = flat(bp.colors.cheek);
    const mDark = flat(bp.colors.outline);

    // 1. 躯干与肚皮 + 小脚脚
    const bodyGeo = arch.boxy ? new THREE.BoxGeometry(1.56, 1.56, 1.48) : new THREE.SphereGeometry(1, 32, 24);
    const bodyMesh = addOutlinedMesh(torso, bodyGeo, mPrimary, mOutline, bodyR, 1.055);
    torso.position.set(0, bodyR[1] * 0.88, -0.04);
    customHitMeshesBody.push(bodyMesh);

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

    // 2. 头部轮廓
    const headGeo = arch.boxy ? new THREE.BoxGeometry(1.56, 1.52, 1.50) : new THREE.SphereGeometry(1, 36, 26);
    const headMesh = addOutlinedMesh(headPartsGroup, headGeo, mPrimary, mOutline, headR, 1.055);
    customHitMeshesHead.push(headMesh);

    // 面颊浅色面罩区
    const muzzleGeo = arch.boxy ? new THREE.BoxGeometry(1.05, 0.66, 0.36) : new THREE.SphereGeometry(1, 24, 18);
    const muzzle = new THREE.Mesh(muzzleGeo, mSecondary);
    muzzle.scale.set(headR[0] * 0.62, headR[1] * 0.42, headR[2] * 0.32);
    muzzle.position.set(0, -headR[1] * 0.24, headR[2] * 0.76);
    headPartsGroup.add(muzzle);

    // 3. 耳朵 / 头角
    const earType = bp.parts.ears;
    const eSize = bp.parts.earSize;
    const eSpread = bp.parts.earSpread;
    if (earType !== "none") {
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
          customHitMeshesHead.push(outer);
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
          customHitMeshesHead.push(ear);
        } else if (earType === "lop") {
          const earGeo = new THREE.CapsuleGeometry(0.15 * eSize, 0.56 * eSize, 8, 16);
          g.position.set(s * headR[0] * 0.88 * eSpread, headR[1] * 0.28, 0.02);
          g.rotation.set(0.12, 0, s * 2.55);
          const ear = addOutlinedMesh(g, earGeo, mPrimary, mOutline, [1, 1, 0.62], 1.08);
          ear.position.y = 0.28 * eSize;
          customHitMeshesHead.push(ear);
        } else if (earType === "bear") {
          const earGeo = new THREE.SphereGeometry(0.24 * eSize, 20, 16);
          g.position.set(s * headR[0] * 0.66 * eSpread, headR[1] * 0.78, -0.04);
          const ear = addOutlinedMesh(g, earGeo, mPrimary, mOutline, [1, 1, 0.62], 1.08);
          const inner = new THREE.Mesh(earGeo, mSecondary);
          inner.scale.set(0.56, 0.56, 0.45);
          inner.position.set(0, 0, 0.08 * eSize);
          g.add(inner);
          customHitMeshesHead.push(ear);
        } else if (earType === "horns") {
          const hornGeo = new THREE.ConeGeometry(0.14 * eSize, 0.44 * eSize, 16);
          g.position.set(s * headR[0] * 0.52 * eSpread, headR[1] * 0.80, 0.05);
          g.rotation.set(-0.24, 0, -s * 0.38);
          const horn = addOutlinedMesh(g, hornGeo, mAccent, mOutline, [1, 1, 1], 1.09);
          horn.position.y = 0.20 * eSize;
          customHitMeshesHead.push(horn);
        } else if (earType === "antenna") {
          const stemGeo = new THREE.CylinderGeometry(0.032 * eSize, 0.032 * eSize, 0.40 * eSize, 10);
          const tipGeo = new THREE.SphereGeometry(0.11 * eSize, 16, 12);
          g.position.set(s * headR[0] * 0.34 * eSpread, headR[1] * 0.88, 0.02);
          g.rotation.z = -s * 0.22;
          const stem = new THREE.Mesh(stemGeo, mDark);
          stem.position.y = 0.18 * eSize;
          const bulb = addOutlinedMesh(g, tipGeo, mAccent, mOutline, [1, 1, 1], 1.09);
          bulb.position.y = 0.40 * eSize;
          g.add(stem);
          customHitMeshesHead.push(bulb);
        }
        g.userData.baseRz = g.rotation.z;
        earNodes.push(g);
        earsGroup.add(g);
      }
    }

    // 4. 五官（眼睛 / 腮红 / 嘴巴）
    const faceZ = headR[2] * (arch.boxy ? 0.78 : 0.96);
    const eyeY = headR[1] * 0.08;
    const eyeX = headR[0] * 0.36;
    rightEye.set(eyeX, eyeY, faceZ);

    if (bp.parts.eyes === "visor") {
      const visor = new THREE.Mesh(
        new THREE.BoxGeometry(headR[0] * 1.18, headR[1] * 0.34, 0.14),
        flat(bp.colors.eye),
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
        const ballEye = new THREE.Mesh(new THREE.SphereGeometry(0.115 * hs, 16, 14), mEye);
        ballEye.scale.set(0.95, 1.12, 0.45);
        openGroup.add(ballEye);

        const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.048 * hs, 12, 10), flat("#ffffff"));
        pupil.scale.set(1, 1, 0.5);
        pupil.position.set(-0.035 * hs, 0.035 * hs, 0.048 * hs);
        openGroup.add(pupil);

        if (bp.parts.eyes === "star") {
          const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.055 * hs, 0), flat("#fde047"));
          star.position.set(0.02 * hs, -0.02 * hs, 0.052 * hs);
          openGroup.add(star);
        }

        const shutLine = new THREE.Mesh(new THREE.BoxGeometry(0.21 * hs, 0.042 * hs, 0.06), mDark);
        shutLine.rotation.z = s * (bp.parts.eyes === "happy" ? -0.14 : 0.10);
        shutLine.visible = bp.parts.eyes === "sleepy";
        if (bp.parts.eyes === "happy") {
          openGroup.scale.set(1.05, 0.45, 1);
        } else if (bp.parts.eyes === "sleepy") {
          openGroup.visible = false;
        }
        eg.add(openGroup, shutLine);
        faceGroup.add(eg);
        eyeNodes.push({ open: openGroup, shut: shutLine, pupil, baseX: s * eyeX, baseY: eyeY, s });
      }
    }

    if (bp.parts.blush) {
      for (const s of [-1, 1]) {
        const ch = new THREE.Mesh(new THREE.SphereGeometry(0.11 * hs, 14, 10), mCheek);
        ch.scale.set(1.15, 0.65, 0.35);
        ch.position.set(s * headR[0] * 0.54, -headR[1] * 0.14, faceZ * 0.94);
        faceGroup.add(ch);
      }
    }

    const mouthY = -headR[1] * 0.22;
    const mouthZ = faceZ + 0.02;
    if (bp.parts.mouth === "beak") {
      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.14 * hs, 0.24 * hs, 14), mAccent);
      beak.rotation.x = Math.PI / 2;
      beak.scale.set(1.2, 1, 0.72);
      beak.position.set(0, mouthY, mouthZ + 0.08);
      faceGroup.add(beak);
    } else if (bp.parts.mouth === "open") {
      const op = new THREE.Mesh(new THREE.SphereGeometry(0.095 * hs, 14, 12), flat("#d94862"));
      op.scale.set(1.1, 1.0, 0.36);
      op.position.set(0, mouthY - 0.02, mouthZ);
      faceGroup.add(op);
    } else if (bp.parts.mouth === "flat") {
      const fl = new THREE.Mesh(new THREE.BoxGeometry(0.18 * hs, 0.036 * hs, 0.05), mDark);
      fl.position.set(0, mouthY, mouthZ);
      faceGroup.add(fl);
    } else {
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.052 * hs, 12, 10), mDark);
      nose.scale.set(1.2, 0.78, 0.55);
      nose.position.set(0, mouthY + 0.045 * hs, mouthZ + 0.01);
      faceGroup.add(nose);
      for (const s of [-1, 1]) {
        const sm = new THREE.Mesh(new THREE.BoxGeometry(0.11 * hs, 0.032 * hs, 0.05), mDark);
        sm.rotation.z = s * (bp.parts.mouth === "cat" ? -0.45 : -0.25);
        sm.position.set(s * 0.055 * hs, mouthY - 0.02 * hs, mouthZ);
        faceGroup.add(sm);
      }
    }

    // 5. 尾巴 / 背翼
    const tailType = bp.parts.tail;
    tailBaseRot.set(0, 0, 0);
    if (tailType === "cat" || tailType === "devil") {
      const curve = new THREE.CatmullRomCurve3([
        V(0, 0.25, -bodyR[2] * 0.75),
        V(0.45, 0.22, -bodyR[2] - 0.25),
        V(0.86, 0.55, -bodyR[2] - 0.15),
        V(0.98, 0.96, -bodyR[2]),
      ]);
      const tGeo = new THREE.TubeGeometry(curve, 18, tailType === "devil" ? 0.065 : 0.11, 10, false);
      const tm = addOutlinedMesh(tailGroup, tGeo, tailType === "devil" ? mDark : mPrimary, mOutline, [1, 1, 1], 1.12);
      customHitMeshesBody.push(tm);
      if (tailType === "devil") {
        const spear = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.24, 4), mAccent);
        spear.position.set(0.98, 1.06, -bodyR[2]);
        tailGroup.add(spear);
      }
    } else if (tailType === "fox") {
      const fGeo = new THREE.SphereGeometry(0.36 * bs, 20, 16);
      const puff = addOutlinedMesh(tailGroup, fGeo, mPrimary, mOutline, [1.0, 1.4, 0.85], 1.07);
      puff.rotation.set(-0.55, 0, -0.48);
      puff.position.set(0.68 * bs, 0.62 * bs, -bodyR[2] - 0.15);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.24 * bs, 16, 12), mSecondary);
      tip.position.set(0.92 * bs, 0.92 * bs, -bodyR[2] - 0.24);
      tailGroup.add(tip);
      customHitMeshesBody.push(puff);
    } else if (tailType === "bunny") {
      const bGeo = new THREE.SphereGeometry(0.24 * bs, 16, 14);
      const puff = addOutlinedMesh(tailGroup, bGeo, mSecondary, mOutline, [1, 1, 1], 1.09);
      puff.position.set(0, 0.38 * bs, -bodyR[2] * 0.92);
      customHitMeshesBody.push(puff);
    } else if (tailType === "wings") {
      const wGeo = new THREE.SphereGeometry(0.36 * bs, 16, 12);
      for (const s of [-1, 1]) {
        const wing = addOutlinedMesh(tailGroup, wGeo, mSecondary, mOutline, [1.35, 0.68, 0.25], 1.08);
        wing.position.set(s * (bodyR[0] + 0.34 * bs), bodyR[1] * 0.88, -bodyR[2] * 0.55);
        wing.rotation.set(0.2, s * 0.4, s * 0.28);
        customHitMeshesBody.push(wing);
      }
    }

    // 6. 工坊拓展头饰（bow / beret），其余 4 款交由 themeCtrl
    const accType = bp.parts.accessory;
    const accColor = bp.parts.accessoryColor || "#38bdf8";
    const mAccCol = flat(accColor);
    if (accType === "bow") {
      for (const s of [-1, 1]) {
        const loop = new THREE.Mesh(new THREE.ConeGeometry(0.16 * hs, 0.26 * hs, 14), mAccCol);
        loop.rotation.z = s * Math.PI * 0.5;
        loop.position.set(s * 0.18 * hs, headR[1] * 0.98, 0.08);
        headAccExtraGroup.add(loop);
      }
      const knot = new THREE.Mesh(new THREE.SphereGeometry(0.08 * hs, 12, 10), mAccCol);
      knot.position.set(0, headR[1] * 0.98, 0.10);
      headAccExtraGroup.add(knot);
    } else if (accType === "beret") {
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.48 * hs, 0.38 * hs, 0.14 * hs, 24), mAccCol);
      brim.position.set(-0.08 * hs, headR[1] * 0.96, 0.02);
      brim.rotation.z = 0.18;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * hs, 0.03 * hs, 0.10 * hs, 8), mDark);
      stem.position.set(-0.10 * hs, headR[1] * 1.07, 0.02);
      headAccExtraGroup.add(brim, stem);
    }

    // 7. 自由 3D 积木挂件（blocks）
    for (const blk of bp.blocks || []) {
      const parent = blk.attach === "body" ? bodyBlocksGroup : headBlocksGroup;
      const geo = createBlockGeometry(blk.shape);
      const blkGrp = addOutlinedMesh(
        parent,
        geo,
        flat(blk.color || "#38bdf8"),
        mOutline,
        [blk.sx, blk.sy, blk.sz],
        1.08,
      );
      const posY = blk.attach === "body" ? blk.y + bodyR[1] * 0.72 : blk.y;
      blkGrp.position.set(blk.x, posY, blk.z);
      blkGrp.rotation.set(blk.rx, blk.ry, blk.rz);
      if (blk.attach === "body") customHitMeshesBody.push(blkGrp);
      else customHitMeshesHead.push(blkGrp);
    }

    // 8. 前臂与小爪爪（共享模板值 stencilRef = 5，合并前臂与手掌的外轮廓并消除手腕交界黑圈）
    const armRadius = 0.145;
    const armGeo = new THREE.CapsuleGeometry(armRadius, 1 - 2 * armRadius, 8, 14);
    const handGeo = new THREE.SphereGeometry(1, 18, 14);
    const coverInk = deriveCoverInkColor(mPrimary.color, mOutline.color);
    const coverColorUniform = { value: mOutline.color.clone() };
    armOutlineState = {
      baseColor: mOutline.color.clone(),
      coverColor: coverInk,
      colorUniform: coverColorUniform,
    };
    const armFill = mPrimary.clone(), handFill = mSecondary.clone();
    for (const mat of [armFill, handFill]) {
      mat.stencilWrite = true;
      mat.stencilRef = 5;
      mat.stencilFunc = THREE.AlwaysStencilFunc;
      mat.stencilZPass = THREE.ReplaceStencilOp;
    }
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
    const armOutMat = makeLimbOutlineMat(1.12);
    const handOutMat = makeLimbOutlineMat(1.10);
    for (const side of ["L", "R"]) {
      const p = pawRig[side];
      // 在蓝图躯干的前胸取肩点，头和身体独立缩放时手臂仍然接在身上。
      p.coverShoulder.set(
        (side === "L" ? -1 : 1) * bodyR[0] * 0.46,
        torso.position.y + bodyR[1] * 0.4,
        torso.position.z + bodyR[2] * 0.72,
      );
      const armGrp = addStenciledLimbPart(p.group, armGeo, armFill, armOutMat, [1, 1, 1]);
      const handGrp = addStenciledLimbPart(p.group, handGeo, handFill, handOutMat, [0.21 * bs, 0.13 * bs, 0.25 * bs]);
      p.armMesh = armGrp;
      p.armRim = null;
      p.handMesh = handGrp;
      p.handRim = null;
      customHitMeshesBody.push(handGrp);
    }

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
    const extracted = petToThemeExtract(bp);
    themeCtrl.apply(extracted);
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
  }

  rebuildCharacter();
  const kbReveal = createKeyboardReveal(board, mouse);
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
    sx: 0, fwd: 0, lean: 0, turn: 0, nod: 0, tilt: 0, lid: 0,
    gazeX: 0, gazeY: 0, phase: 0, blinkAt: performance.now() + 4200, blinkUntil: 0,
    pet: 0, grab: 0, shield: 0, tail: 0,
    jumpAt: -1e9, aiSecondHopAt: 0, waveAt: -1e9, waveAmt: 0,
    lastAiCelebrateAt: 0, aiCelebrateUntil: -1e9, aiNextWaveAt: 0,
    idleActKind: null, idleActStart: -1e9, idleActDur: 6000, idleActNextAt: performance.now() + 5800, lastIdleIdx: -1,
    swayAmt: 0, dozeAmt: 0, actAnimating: false,
  };
  const vfxAnchor = V(0, 0, 0);
  const actGoal = V(0, 0, 0);
  const goal = V(0, 0, 0);
  const shWorld = V(0, 0, 0);
  const midVec = V(0, 0, 0);
  const upVec = V(0, 1, 0);
  const dirVec = V(0, 0, 0);

  const toLocalX = (x) => (x - pet.position.x) / PET_SCALE;
  const toLocalZ = (z) => (z - PET_Z) / PET_SCALE;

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
    if (board.visible && ray.intersectObjects([board, mouse], true).length) return { part: "desk", side: 0 };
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
    mouse.position.set(MOUSE_AT.x + Math.min(wigX, 0.04), 0, MOUSE_AT.z + wigZ);
    mouseRig.update(dt, { mousing, pressed: !!state.mouseDown, hitColor: hit });

    S.phase += dt * (asleep ? 0.9 : 1.7);
    const breath = Math.sin(S.phase);
    const ju = (t - S.jumpAt) / 580;
    const jumpY = ju >= 0 && ju < 1 ? Math.sin(Math.PI * ju) * 0.40 : 0;
    const jumpSquash = ju >= 0 && ju < 1 ? (ju < 0.2 || ju > 0.8 ? 0.04 : -0.03) : 0;

    const ep = edgePeek.update(state, dt, t, { asleep });

    // 创意工坊自定义宠全原型安全待机剧场：元气摇摆招手 / 乖巧靠键盘打盹（自动匹配蓝图主色/点缀色特效）
    const actDbg = state.actDebug && typeof state.actDebug.kind === "string" ? state.actDebug : null;
    const canIdleAct = !actDbg && show && !asleep && !typing && !mousing && !grabbed && !shielding && !petting && !aiWaiting && !aiCelebrating && ep.amt < 0.05 && Math.abs(orbitAngle) < 0.05;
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

    upper.scale.set(
      1 + breath * 0.014 + jumpSquash,
      1 + breath * 0.014 - Math.max(sleep, dozeRestW * 0.8) * 0.05 - jumpSquash * 1.3,
      1 + breath * 0.02 + jumpSquash * 0.5,
    );
    pet.position.x = ep.rootX * ep.amt;
    pet.position.y = (state.hop || 0) * 0.28 * (1 - ep.amt) + jumpY * (1 - ep.amt * 0.5)
      + ep.rootY * ep.amt + S.grab * (0.08 + Math.sin(t / 120) * 0.025);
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
    const shut = S.lid > 0.65 || bp.parts.eyes === "sleepy";
    const pupilDx = ep.amt > 0.02 && !show ? clamp(ep.gazeX * 0.11 + (follow ? clamp(pdx * 0.03, -0.015, 0.015) : 0), -0.032, 0.032) : peeking && rhythmActive ? peekDir * 0.028 : follow ? clamp(pdx * 0.06, -0.03, 0.03) : peeking ? peekDir * 0.022 : 0;
    const pupilDy = ep.amt > 0.02 && !show ? clamp(ep.gazeY * 0.10, -0.025, 0.025) : peeking && rhythmActive ? -0.004 : follow ? clamp(pdy * 0.06, -0.03, 0.03) : 0;
    for (const e of eyeNodes) {
      if (e.isVisor) continue;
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
            goal.set(toLocalX(mouse.position.x), (0.28 - (state.mouseDown ? 0.05 : 0)) / PET_SCALE, toLocalZ(mouse.position.z) + 0.02);
            p.pos.lerp(goal, ease(16));
          } else if (S.grab > 0.05) {
            goal.copy(HOVER[side]);
            goal.y += 0.12 + Math.sin(t / 130 + (side === "L" ? 0 : 1.6)) * 0.05;
            p.pos.lerp(goal, ease(14));
          } else if (S.shield > 0.03) {
            // 眼位随头型变化，眼前留出的距离随爪子的尺寸变化。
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
              // 1. 元气摇摆招手：右爪明显外扬欢快招手，左爪轻松摆动
              const swX = side === "R" ? 0.88 + Math.sin(t / 110) * 0.10 : -0.36 + Math.sin(t / 220) * 0.05;
              const swY = side === "R" ? 1.52 + Math.cos(t / 110) * 0.06 : 0.28 + Math.abs(Math.sin(t / 220)) * 0.06;
              const swZ = side === "R" ? 0.66 : 0.80;
              // 2. 乖巧靠键盘打盹：双爪稳稳收靠键盘边缘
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

      shWorld.copy(SHOULDER[side]).multiplyScalar(bodyScale).lerp(p.coverShoulder, coverPose);
      if (p.handMesh) {
        p.handMesh.position.copy(p.pos);
      }
      if (p.armMesh) {
        midVec.addVectors(shWorld, p.pos).multiplyScalar(0.5);
        dirVec.subVectors(p.pos, shWorld);
        const len = Math.max(0.15, dirVec.length());
        dirVec.normalize();
        p.armMesh.position.copy(midVec);
        p.armMesh.quaternion.setFromUnitVectors(upVec, dirVec);
        p.armMesh.scale.set(bodyScale, len, bodyScale);
      }
    }

    // 自定义工坊宠蓝图自适应星心 / Zzz 特效更新（外圈环绕避开兔耳与触角）
    const fxBlocked = grabbed || shielding || typing || mousing || ep.amt > 0.12;
    const customSleepFx = fxBlocked ? 0 : (asleep ? 1 : dozeRestW);
    const customMoodFx = fxBlocked || asleep || dozeRestW > 0.25 ? 0 : clamp(swayW + (petting ? 0.85 : 0) + (aiCelebrating ? 0.95 : 0), 0, 1);
    head.getWorldPosition(vfxAnchor);
    const vfxRes = ipVfx
      ? ipVfx.update({
          anchor: vfxAnchor,
          sleepAmt: customSleepFx,
          snoreAmt: 0,
          moodAmt: customMoodFx,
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
    const actDelta = Math.abs(swayGoal - S.swayAmt) > 0.01 || Math.abs(dozeGoal - S.dozeAmt) > 0.01;
    S.actAnimating = actDelta || S.idleActKind === "happy_sway" || (S.idleActKind === "pillow_doze" && (actU < 0.20 || actU > 0.80)) || (ju >= 0 && ju < 1) || vfxRes.animating;

    themeCtrl?.update(t * 0.001);
    kbReveal.apply(show, dt);
    renderer.render(scene, camera);
    kbReveal.restore();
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
        m.map?.dispose?.();
        m.dispose?.();
      }
    });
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
    setTheme: (raw) => themeCtrl?.apply(raw),
    getTheme: () => themeCtrl?.get() || null,
    setBlueprint: (raw) => {
      bp = normalizePetBlueprint(raw);
      rebuildCharacter();
    },
    getBlueprint: () => bp,
    setOrbitAngle: (rad) => {
      orbitAngle = Number(rad) || 0;
    },
  };
}
