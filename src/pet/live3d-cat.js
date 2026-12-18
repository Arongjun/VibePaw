// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 默认皮肤「小黑」：一只真正的 3D 小猫，用无光照材质平涂出来。
 * 身体是一整块放样曲面，头直接盖在脖子上；前腿是从肩膀里面长出来的软管，
 * 灰色描边只在前腿中段以下才慢慢出现，所以肩膀、髋部都看不到接缝。
 * 猫坐在键盘后面，打字时前爪落到键帽上，摸鼠标时身体往鼠标那边倾。
 */
import * as THREE from "../vendor/three.module.js";
import {
  createDesignerMouse3D,
  createEdgePeekController,
  createIpVfxController,
  createKeyboardReveal,
  createThemeController,
  shouldActivateAiThinking,
  smootherstep,
  syncWebGLViewSize,
} from "./theme-kit.js";

const FUR = 0x141414;
const LINE = 0x8b8f86;
const SOCK = 0xf8f6ef;
const EYE = 0xe2b93b;
const PUPIL = 0x0b0b0b;
const WHISKER = 0xf1eee2;
const KEY = 0xfbfbf3;
const KEY_MOD = 0xe4dfd0;
const KEY_ACCENT = 0xf2b25c;
const KEY_HIT = 0xb9d36b;
const BOARD = 0x22231f;

const UNIT = 0.214;
const Z0 = 0.48;
const DESK_DX = 0.3;
const KEY_TOP = 0.11;

const CAT_SCALE = 1.1;
const CAT_Z = -0.62;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const flat = (color) => new THREE.MeshBasicMaterial({ color });
const rimMat = (color) => new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
const decal = (color, k) =>
  new THREE.MeshBasicMaterial({ color, polygonOffset: true, polygonOffsetFactor: -3 * k, polygonOffsetUnits: -3 * k });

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
  g.fillStyle = "#2a2c28";
  g.textAlign = "center";
  g.textBaseline = "middle";
  const wide = text.length > 1;
  g.font = wide ? "600 36px sans-serif" : "700 64px sans-serif";
  g.fillText(text, 64, 72);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.center.set(0.5, 0.5);
  tex.rotation = Math.PI;
  return tex;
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

/* 软管：沿曲线走的管子，粗细可变，末端是半球。前腿和尾巴都用它，每帧重算顶点。 */
const TUBE_SEG = 40;
const TUBE_SIDES = 16;
const TUBE_CAP = 6;
const TUBE_RINGS = TUBE_SEG + 1 + TUBE_CAP;

function makeTube(mat) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(TUBE_RINGS * TUBE_SIDES * 3), 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(TUBE_RINGS * TUBE_SIDES * 3), 3));
  const index = [];
  for (let r = 0; r < TUBE_RINGS - 1; r++) {
    for (let k = 0; k < TUBE_SIDES; k++) {
      const a = r * TUBE_SIDES + k;
      const b = r * TUBE_SIDES + ((k + 1) % TUBE_SIDES);
      index.push(a, b, a + TUBE_SIDES, b, b + TUBE_SIDES, a + TUBE_SIDES);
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

function shapeTube(mesh, path, radius) {
  const pos = mesh.geometry.attributes.position;
  const nor = mesh.geometry.attributes.normal;
  let n = 0;
  let endR = 0;
  let capA = 0;
  path.getTangent(0, tubeT);
  tubeN.copy(Math.abs(tubeT.x) < 0.9 ? AXIS_X : AXIS_Z);
  for (let r = 0; r < TUBE_RINGS; r++) {
    let rad;
    if (r <= TUBE_SEG) {
      const t = r / TUBE_SEG;
      path.getPoint(t, tubeP);
      path.getTangent(t, tubeT);
      rad = radius(t);
      endR = rad;
    } else {
      const a = ((r - TUBE_SEG) / TUBE_CAP) * (Math.PI / 2);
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
    for (let k = 0; k < TUBE_SIDES; k++) {
      const a = (k / TUBE_SIDES) * Math.PI * 2;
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
// 小黑的形体参数。
const CAT_GEO = {
  BODY_H: 2.45,
  TOP0: 2.12,
  halfW: profile([[0, 0.74], [0.08, 0.78], [0.3, 0.86], [0.6, 0.88], [0.95, 0.82], [1.3, 0.74], [1.6, 0.66], [1.85, 0.6], [2.05, 0.57], [2.45, 0.5]]),
  frontZ: profile([[0, 0.46], [0.08, 0.5], [0.3, 0.57], [0.6, 0.61], [0.95, 0.59], [1.3, 0.55], [1.6, 0.53], [1.9, 0.49], [2.45, 0.43]]),
  backZ: profile([[0, -1.04], [0.08, -1.1], [0.3, -1.22], [0.6, -1.28], [0.95, -1.15], [1.3, -0.93], [1.6, -0.7], [1.9, -0.5], [2.45, -0.37]]),
  HEAD_Y: 2.27,
  HEAD_Z: 0.17,
  HEAD_R: [0.7, 0.57, 0.6],
  LEG_R: 0.155,
  FOOT: 0.89,
  SHOULDER: { L: V(-0.25, 1.47, 0.19), R: V(0.25, 1.47, 0.19) },
  REST: { L: V(-0.23, 0.11, 0.76), R: V(0.23, 0.11, 0.76) },
  HOVER: { L: V(-0.46, 1.06, 0.9), R: V(0.46, 1.06, 0.9) },
};
const RISE = 34;
const FALL = 48;
const STRIKE = RISE + FALL;

// 小黑专用的 3D 实现（迪莫在 live3d-dimo.js，两边互不影响）。
export function createCatLive(canvas) {
  const { BODY_H, TOP0, halfW, frontZ, backZ, HEAD_Y, HEAD_Z, HEAD_R, LEG_R, FOOT, SHOULDER, REST, HOVER } = CAT_GEO;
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
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(31, 1, 0.1, 60);
  camera.position.set(0, 4.55, 8.1);
  camera.lookAt(0, 1.32, 0);

  /* ---------- 键盘 ---------- */
  const keyList = [];
  const board = new THREE.Group();
  scene.add(board);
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
      const base = accentLabels.has(label) ? KEY_ACCENT : modLabels.has(label) ? KEY_MOD : KEY;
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
  const boardBase = new THREE.Mesh(roundedSlab(boardW, boardD, 0.12, 0.07), flat(BOARD));
  boardBase.position.set(DESK_DX, 0, Z0 + 2.5 * UNIT);
  board.add(boardBase);

  /* ---------- 鼠标：在键盘左边，靠猫这一侧 ---------- */
  const MOUSE_AT = V(DESK_DX - boardW / 2 - 0.35, 0, Z0 + 1.50 * UNIT);
  const mouseRig = createDesignerMouse3D({
    at: MOUSE_AT,
    scale: 1.07,
    rim: 0x7a7e75,
    skirt: "#343630",
    palm: "#ece7d9",
    button: "#fbfbf3",
    seam: "#3c3e38",
    ao: "#b8b1a0",
    bezel: "#22231f",
    channel: "#111210",
    wheel: KEY_ACCENT,
    wheelRing: "#c07f2b",
    hit: KEY_HIT,
    emblem: "cat",
  });
  const mouse = mouseRig.group;
  const wheel = mouseRig.wheel;
  scene.add(mouse);

  /* ---------- 猫 ---------- */
  const cat = new THREE.Group();
  cat.position.set(0, 0, CAT_Z);
  cat.scale.setScalar(CAT_SCALE);
  scene.add(cat);

  const furMat = flat(FUR);
  const armFur = flat(FUR);
  const liftedArmColor = new THREE.Color(0x30302e);
  const furTwoSide = new THREE.MeshBasicMaterial({ color: FUR, side: THREE.DoubleSide });
  const lineMat = rimMat(LINE);
  const sockMat = flat(SOCK);
  const bodyMat = furTwoSide;
  const headMat = furMat;

  // 上半身靠剪切变形倾斜，屁股始终坐在桌上。
  const upper = new THREE.Group();
  upper.matrixAutoUpdate = false;
  cat.add(upper);
  const torso = new THREE.Group();
  upper.add(torso);
  const bodyGeo = surface(56, 44, (u, v, out) => {
    const y = v * BODY_H;
    const a = u * Math.PI * 2;
    const base = Math.sqrt(1 - (1 - Math.min(1, y / 0.12)) ** 2);
    const top = 1 - 0.8 * smooth(TOP0, BODY_H, y);
    const hw = halfW(y) * base * top;
    const hd = ((frontZ(y) - backZ(y)) / 2) * base * top;
    const mid = (frontZ(y) + backZ(y)) / 2;
    out.set(Math.cos(a) * hw, y, mid + Math.sin(a) * hd);
  });
  torso.add(new THREE.Mesh(bodyGeo, bodyMat));

  const ball = (r, mat, sx, sy, sz) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 36, 24), mat);
    m.scale.set(sx, sy, sz);
    return m;
  };
  const sock = (parent) => {
    const rim = ball(1, lineMat, 0.216 * FOOT, 0.118 * FOOT, 0.325 * FOOT);
    rim.position.set(0, -0.012 * FOOT, 0.022 * FOOT);
    const foot = ball(1, sockMat, 0.2 * FOOT, 0.11 * FOOT, 0.31 * FOOT);
    parent.add(rim, foot);
    return rim;
  };
  const hindFeet = [-1, 1].map((s) => {
    const g = new THREE.Group();
    g.position.set(s * 0.53, 0.1, 0.33);
    sock(g);
    cat.add(g);
    return g;
  });

  // 头：抵消上半身的剪切，保持圆润。
  const headFix = new THREE.Group();
  headFix.matrixAutoUpdate = false;
  upper.add(headFix);
  const head = new THREE.Group();
  head.position.set(0, HEAD_Y, HEAD_Z);
  headFix.add(head);
  const headBall = ball(1, headMat, HEAD_R[0], HEAD_R[1], HEAD_R[2]);
  head.add(headBall);

  const EAR_TILT = 0.24;
  let ears;
  const EAR_H = 0.53;
  const earR = profile([[0, 0.27], [0.11, 0.256], [0.29, 0.2], [0.43, 0.118], [0.5, 0.056], [0.53, 0]]);
  const earGeo = new THREE.LatheGeometry(
    Array.from({ length: 29 }, (_, i) => new THREE.Vector2(Math.max(0, earR((i / 28) * EAR_H)), (i / 28) * EAR_H)),
    32,
  );
  ears = [-1, 1].map((s) => {
    const g = new THREE.Group();
    g.position.set(s * 0.37, 0.24, -0.03);
    g.rotation.z = -s * 0.24;
    const ear = new THREE.Mesh(earGeo, furTwoSide);
    ear.scale.z = 0.5;
    g.add(ear);
    head.add(g);
    return g;
  });
  // 贴在头部表面上的小椭圆，眼睛和眼皮都用它。puv 是贴片自己的 -1..1 坐标。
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
    pos.setXYZ(n, x + (nx / len) * lift, y + (ny / len) * lift, z + (nz / len) * lift);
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
  const irisMat = decal(EYE, 1);
  const shutMat = decal(LINE, 1);
  const eyes = [-1, 1].map((s) => {
    const open = irisMat;
    return {
      s,
      open,
      iris: makePatch(open, 3),
      pupil: makePatch(decal(PUPIL, 2), 4),
      glint: makePatch(decal(0xfff8e8, 3), 5),
      lid: makePatch(decal(FUR, 3), 6),
    };
  });

  // 胡子：一半落在脸上用浅色，伸出脸外的一半和毛色一样，靠外描边显出来。
  const whiskerIn = flat(WHISKER);
  const whiskerOut = flat(FUR);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const pivot = new THREE.Group();
      const x = s * 0.33;
      const y = -0.01 - i * 0.072;
      const z = HEAD_R[2] * Math.sqrt(Math.max(0.03, 1 - (x / HEAD_R[0]) ** 2 - (y / HEAD_R[1]) ** 2));
      pivot.position.set(x, y, z + 0.006);
      pivot.rotation.set(0, -s * 0.5, s * (0.2 - i * 0.2));
      const pts = new THREE.QuadraticBezierCurve3(V(0, 0, 0), V(s * 0.19, 0.006, 0), V(s * 0.36, -0.06, 0)).getPoints(14);
      pivot.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.slice(0, 7)), 8, 0.007, 5), whiskerIn));
      pivot.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.slice(6)), 10, 0.007, 5), whiskerOut));
      head.add(pivot);
    }
  }

  // 尾巴：根部埋在屁股里，粗粗地往右后方甩出去再翘起来。
  const TAIL_UP = [V(0.28, 0.38, -0.7), V(0.8, 0.22, -0.6), V(1.12, 0.32, -0.48), V(1.27, 0.6, -0.4), V(1.42, 0.82, -0.35), V(1.62, 0.89, -0.33)];
  const TAIL_DOWN = [V(0.28, 0.38, -0.7), V(0.82, 0.16, -0.6), V(1.2, 0.12, -0.4), V(1.4, 0.12, -0.08), V(1.42, 0.12, 0.28), V(1.26, 0.12, 0.52)];
  const tailCurve = new THREE.CatmullRomCurve3(TAIL_UP.map((q) => q.clone()), false, "catmullrom", 0.5);
  const tail = makeTube(furTwoSide);
  const tailGroup = new THREE.Group();
  tailGroup.add(tail);
  cat.add(tailGroup);
  const tailRadius = (t) => 0.118 * (1 + 0.7 * (1 - smooth(0, 0.16, t)) ** 2);
  let tailKey = -1;
  function poseTail(down, wag) {
    const key = Math.round(down * 400) + Math.round(wag * 400) * 1000;
    if (key === tailKey) return;
    tailKey = key;
    const e = down * down * (3 - 2 * down);
    const n = tailCurve.points.length;
    tailCurve.points.forEach((q, i) => {
      q.lerpVectors(TAIL_UP[i], TAIL_DOWN[i], e);
      const tip = Math.max(0, (i - (n - 3)) / 2);
      q.x += wag * 0.2 * tip * tip;
      q.y += Math.abs(wag) * 0.05 * tip;
    });
    shapeTube(tail, tailCurve, tailRadius);
  }
  poseTail(0, 0);

  /* ---------- 前腿：从肩膀里长出来，到爪子为止 ---------- */
  const legRadius = (t) => LEG_R * mix(1.6, 0.8, smooth(0, 0.8, t));
  let rimW = 0.03;
  const rimRadius = (t) => {
    const k = mix(smooth(0.3, 0.6, t), smooth(0.04, 0.30, t), S.shield);
    return legRadius(t) * (1 - 0.04 * (1 - k)) + rimW * k;
  };
  const paws = {};
  for (const side of ["L", "R"]) {
    const rim = makeTube(lineMat);
    const core = makeTube(armFur);
    const root = ball(1, furMat, 1, 1, 1);
    const foot = new THREE.Group();
    const footRim = sock(foot);
    cat.add(rim, core, root, foot);
    paws[side] = {
      side,
      rim,
      core,
      root,
      foot,
      footRim,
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
  const limbCurve = new THREE.QuadraticBezierCurve3(V(0, 0, 0), V(0, 0, 0), V(0, 0, 0));
  const tip = V(0, 0, 0);
  const clampedPaw = V(0, 0, 0);
  function drawLimb(paw, shoulder, peekAmt = 0) {
    const s = paw.side === "L" ? -1 : 1;
    clampedPaw.copy(paw.pos);
    // 握鼠标或同时敲击键盘远端键时柔和限长，杜绝小黑前腿被拉成过长高跷
    const maxDeskLen = mix(1.66, 2.35, Math.max(S.shield, peekAmt));
    const pdxL = clampedPaw.x - shoulder.x;
    const pdyL = clampedPaw.y - shoulder.y;
    const pdzL = clampedPaw.z - shoulder.z;
    const plen = Math.hypot(pdxL, pdyL, pdzL);
    if (plen > maxDeskLen && plen > 1e-5) {
      const k = maxDeskLen / plen;
      clampedPaw.set(shoulder.x + pdxL * k, shoulder.y + pdyL * k, shoulder.z + pdzL * k);
    }
    paw.foot.position.copy(clampedPaw);
    tip.copy(clampedPaw);
    tip.y += 0.05 * FOOT;
    tip.z -= 0.1 * FOOT;
    const dx = tip.x - shoulder.x;
    const dz = tip.z - shoulder.z;
    const drop = shoulder.y - tip.y;
    const slack = clamp(1 - drop / 1.25, 0, 1);
    const far = Math.hypot(dx, dz);
    const out = smooth(0.6, 1.0, far);
    const lifted = smooth(0.25, 0.7, paw.pos.y);
    limbCurve.v0.copy(shoulder);
    limbCurve.v2.copy(tip);
    // 爪子在正下方时轻柔垂落；握鼠或前伸敲键时猫肘自然外拱微曲，告别僵直斜棍
    const deskReach = smooth(0.32, 0.92, far) * (1 - Math.max(S.shield, peekAmt));
    const ctrlZ = shoulder.z + dz * 0.5 + 0.08 + 0.45 * slack + 0.14 * far + 0.12 * deskReach;
    limbCurve.v1.set(
      shoulder.x + dx * 0.5 + s * (0.12 * slack + 0.05 * far + 0.22 * deskReach),
      tip.y + drop * (0.5 - 0.35 * slack) + 0.16 * far + 0.10 * deskReach,
      mix(Math.max(ctrlZ, tip.z + 0.32), ctrlZ, Math.max(out, lifted)),
    );
    rimW = mix(mix(0.03, 0.013, Math.max(out, lifted)), 0.038, S.shield);
    paw.footRim.position.set(0, (-0.012 - 0.024 * lifted) * FOOT, 0.022 * (1 - lifted) * FOOT);
    shapeTube(paw.core, limbCurve, legRadius);
    shapeTube(paw.rim, limbCurve, rimRadius);
    paw.root.position.copy(shoulder);
    paw.root.scale.setScalar(legRadius(0) * 1.02);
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
  const CAT_ACTS = ["groom_paw", "cat_loaf", "curious_tail"];
  const S = {
    sx: 0, shiftX: 0, fwd: 0, fwdGoal: 0.14, lean: 0, turn: 0, nod: 0, tilt: 0, lid: 0,
    gazeX: 0, gazeY: 0, phase: 0, blinkAt: performance.now() + 4800, blinkUntil: 0, tail: 0, pet: 0, grab: 0, shield: 0,
    jumpAt: -1e9, aiSecondHopAt: 0, waveAt: -1e9, waveAmt: 0, aiThinkAmt: 0, lastAiCelebrateAt: 0, aiCelebrateUntil: -1e9, aiNextWaveAt: 0,
    idleActKind: null, idleActStart: -1e9, idleActDur: 6400, idleActNextAt: performance.now() + 5600, lastIdleIdx: -1,
    groomAmt: 0, loafAmt: 0, tailWatchAmt: 0, actAnimating: false,
  };
  // 小黑高冷猫系专属特效：月光金弯月星辉 + 银金 Zzz + 轻柔微小珍珠呼噜泡
  const ipVfx = createIpVfxController(scene, {
    motif: "moon",
    scale: 1.06,
    bounds: { minX: -1.95, maxX: 1.95, minY: 0.70, maxY: 3.12, minZ: -0.95, maxZ: 1.25 },
    snoreEnabled: true,
    snoreParent: head,
    snoreOffset: [0.08, -0.06, HEAD_R[2] + 0.15],
    snoreScale: 0.115,
    palette: {
      zzzStroke: "#4c3b73",
      zzzTop: "#fffef5",
      zzzMid: "#f5e396",
      zzzBot: "#c2cff0",
      bubbleTint: "#dde3ff",
      motifStroke: "#584486",
      motifFillA: "#fffce0",
      motifFillB: "#ffd54f",
      snoreTint: [0.88, 0.94, 1.0],
    },
  });
  const vfxAnchor = V(0, 0, 0);
  const actGoal = V(0, 0, 0);
  const kbReveal = createKeyboardReveal(board, mouse);
  const edgePeek = createEdgePeekController({
    camera, modelRoot: cat, faceRoot: head, canvas,
    petZ: CAT_Z,
    petScale: CAT_SCALE,
    basePoke: 0.04,
    liftY: 0.16,
    leanZ: 0.28,
    turnY: 0.28,
    headTurn: 0.32,
    upperGripY: 1.40,
    lowerGripY: 0.86,
    gripInsetUpper: 0.12,
    gripInsetLower: 0.20,
    gripFwdZ: 0.82,
    lowerFwdZ: 0.88,
    waveOutX: 1.38,
    waveY: 1.72,
    waveZ: 0.82,
    maxReach: 1.10,
  });
  const peekPawGoal = V(0, 0, 0);
  const themeCtrl = createThemeController({
    skinId: "cat",
    head,
    boardBase,
    boardDeck: null,
    wheel,
    keyList,
    capMesh: null,
    hitColor: hit,
    modLabels,
    accentLabels,
    anchor: { rx: HEAD_R[0], topY: HEAD_R[1], eyeY: 0.04, frontZ: HEAD_R[2], scale: 0.86 },
  });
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
    paw.worldZ = z;
    paw.to.set(toLocalX(x), KEY_TOP / CAT_SCALE + 0.09, toLocalZ(z));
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
  const hitHead = [headBall, ...ears];
  const hitBody = [...torso.children, tail, paws.L.core, paws.R.core, paws.L.foot, paws.R.foot, ...hindFeet];
  const hitDesk = [board, mouse];

  // 画布坐标（CSS 像素）是否落在猫或桌上：head / body / desk / null
  function hitTest(x, y) {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    if (!cat.visible) return null;
    ndc.set((x / w) * 2 - 1, -(y / h) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    if (ray.intersectObjects(hitHead, true).length) {
      head.getWorldPosition(headWorld).project(camera);
      return { part: "head", side: ndc.x < headWorld.x ? -1 : 1 };
    }
    for (const o of hitBody) if (o.isMesh && o.frustumCulled === false) o.geometry.computeBoundingSphere();
    if (ray.intersectObjects(hitBody, true).length) return { part: "body", side: 0 };
    if (board.visible && ray.intersectObjects(hitDesk, true).length) return { part: "desk", side: 0 };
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
    const paw = paws[pick.side];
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
    if (S.waveAmt < 0.002 && !waveGoal) S.waveAmt = 0;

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

    // 小黑真实猫系待机剧场：舔爪洗脸 / 揣手手打盹 / 警觉歪头盯尾巴尖
    const actDbg = state.actDebug && typeof state.actDebug.kind === "string" ? state.actDebug : null;
    const canIdleAct = !actDbg && show && !asleep && !typing && !mousing && !grabbed && !shielding && !petting && !aiWaiting && !aiCelebrating && !aiThinking && ep.amt < 0.05 && state.turnDebug == null;
    if (actDbg) {
      S.idleActKind = actDbg.kind;
    } else if (!canIdleAct) {
      if (S.idleActKind) {
        S.idleActKind = null;
        S.idleActNextAt = t + 5800 + Math.random() * 4400;
      }
    } else {
      if (!S.idleActKind && t >= S.idleActNextAt) {
        let idx = Math.floor(Math.random() * CAT_ACTS.length);
        if (idx === S.lastIdleIdx) idx = (idx + 1) % CAT_ACTS.length;
        S.lastIdleIdx = idx;
        S.idleActKind = CAT_ACTS[idx];
        S.idleActStart = t;
        S.idleActDur = S.idleActKind === "cat_loaf" ? 10200 : S.idleActKind === "groom_paw" ? 6400 : 5600;
      }
      if (S.idleActKind && t - S.idleActStart >= S.idleActDur) {
        S.idleActKind = null;
        S.idleActNextAt = t + 6200 + Math.random() * 4600;
      }
    }
    const actU = actDbg ? clamp(actDbg.u ?? 0.5, 0, 1) : (S.idleActKind ? clamp((t - S.idleActStart) / S.idleActDur, 0, 1) : 0);
    const actEnv = S.idleActKind ? smootherstep(0.0, 0.16, actU) * (1 - smootherstep(0.84, 1.0, actU)) : 0;
    const groomGoal = S.idleActKind === "groom_paw" ? actEnv : 0;
    const loafGoal = asleep ? (show && !grabbed && !shielding && ep.amt < 0.05 ? 1 : 0) : (S.idleActKind === "cat_loaf" ? actEnv : 0);
    const tailWatchGoal = S.idleActKind === "curious_tail" ? actEnv : 0;
    S.groomAmt += (groomGoal - S.groomAmt) * ease(groomGoal ? 5.6 : 12);
    S.loafAmt += (loafGoal - S.loafAmt) * ease(loafGoal ? 4.2 : 12);
    S.tailWatchAmt += (tailWatchGoal - S.tailWatchAmt) * ease(tailWatchGoal ? 6.2 : 12);
    const groomW = smootherstep(0, 1, S.groomAmt);
    const loafW = smootherstep(0, 1, S.loafAmt);
    const loafRestW = smootherstep(0.28, 0.85, loafW);
    const tailWatchW = smootherstep(0, 1, S.tailWatchAmt);
    const catActSum = clamp(groomW + loafW + tailWatchW, 0, 1);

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

    // 键盘被敲时轻轻一震
    board.position.y = -0.025 * Math.exp(-(t - jolt) / 55);
    for (const key of keyList) {
      key.capMat.color.copy(key.lit ? hit : key.base);
      key.group.position.y = key.lit ? -0.015 : 0.02;
    }
    const wigX = mousing ? Math.sin(t / 170) * 0.05 + Math.sin(t / 410) * 0.03 : 0;
    const wigZ = mousing ? Math.cos(t / 230) * 0.04 : 0;
    mouse.position.set(MOUSE_AT.x + Math.min(wigX, 0.04), 0, MOUSE_AT.z + wigZ);
    mouseRig.update(dt, { mousing, pressed: !!state.mouseDown, hitColor: hit });

    // 身体：呼吸、往爪子去的方向倾斜
    S.phase += dt * (asleep ? 0.9 : 1.7);
    const breath = Math.sin(S.phase);
    S.lean += ((mousing ? 1 : 0) - S.lean) * ease(6);
    let farZ = 0;
    if (show) {
      for (const side of ["L", "R"]) {
        const q = paws[side];
        if (q.keys.size || t - q.tapAt < 260) farZ = Math.max(farZ, q.to.z);
      }
    }
    if (farZ) S.fwdGoal = clamp(0.14 + (farZ - 0.95) * 0.3, 0.14, 0.42);
    S.fwd += ((asleep ? 0 : mousing ? 0.25 : show && (hover || held.size) ? S.fwdGoal : 0) - S.fwd) * ease(7);
    const reach = show
      ? (paws.L.pos.z > 0.9 ? paws.L.pos.x - REST.L.x : 0) + (paws.R.pos.z > 0.9 ? paws.R.pos.x - REST.R.x : 0)
      : 0;
    S.sx += (clamp(reach * 0.12, -0.2, 0.2) - S.lean * 0.24 - S.sx) * ease(9);
    const sway = (state.sway || 0) * 0.04;
    const sx = S.sx + sway;
    const fwd = S.fwd;
    const squash = 1 - fwd * fwd * 0.35;
    upper.matrix.set(1, sx, 0, 0, 0, squash, 0, 0, 0, fwd, 1, 0, 0, 0, 0, 1);
    upper.matrixWorldNeedsUpdate = true;
    const ju = (t - S.jumpAt) / 580;
    const jumpY = ju >= 0 && ju < 1 ? Math.sin(Math.PI * ju) * 0.40 : 0;
    const jumpSquash = ju >= 0 && ju < 1 ? (ju < 0.2 || ju > 0.8 ? 0.04 : -0.03) : 0;
    torso.scale.set(
      1 + breath * 0.012 + jumpSquash,
      1 + breath * 0.012 - sleep * 0.04 - jumpSquash * 1.4,
      1 + breath * 0.02 + jumpSquash * 0.5,
    );
    let shiftGoal = 0;
    if (show && !shielding && S.shield < 0.12 && !asleep && !grabbed && !aiCelebrating) {
      let keySumX = 0;
      let keyCount = 0;
      for (const side of ["L", "R"]) {
        const q = paws[side];
        if (q.worldX != null && (q.keys.size || t - q.tapAt < 340)) {
          keySumX += q.worldX;
          keyCount++;
        }
      }
      if (keyCount > 0) {
        shiftGoal = clamp((keySumX / keyCount - DESK_DX) * 0.48, -0.58, 0.58);
        if (mousing) shiftGoal = clamp(mix(shiftGoal, -0.44, 0.45), -0.58, 0.18);
      } else if (mousing) {
        shiftGoal = -0.66;
      } else if (hover && paws[lastSide].worldX != null) {
        shiftGoal = clamp((paws[lastSide].worldX - DESK_DX) * 0.32, -0.36, 0.36);
      }
    }
    S.shiftX += (shiftGoal - S.shiftX) * ease(mousing ? 9 : 7);
    if (Math.abs(S.shiftX) < 0.001 && !shiftGoal) S.shiftX = 0;
    cat.position.x = S.shiftX * (1 - ep.amt) + ep.rootX * ep.amt;
    cat.position.y = ((state.hop || 0) * 0.28 - 0.07 * S.lean) * (1 - ep.amt) + jumpY * (1 - ep.amt * 0.5) + ep.rootY * ep.amt;
    cat.rotation.set(0, ep.rootRotY * ep.amt, ep.rootRotZ * ep.amt);

    S.tail += ((asleep || loafRestW > 0.4 ? 1 : 0) - S.tail) * ease(2.6);
    const aiWag = aiCelebrating ? Math.sin(t / 75) * 0.65 : 0;
    const rhythmWag = rhythmActive && !asleep ? Math.sin(t / 135) * (0.16 + rhythmBeat * 0.22) : 0;
    const peekWag = ep.active && !asleep ? Math.sin(t / 320) * (0.10 + ep.hoverAmt * 0.22) : 0;
    const tailPlayWag = tailWatchW * Math.sin(t / 150) * 0.85 + groomW * Math.sin(t / 620) * 0.22;
    const wag = S.grab * Math.sin(t / 95) * 0.7 + S.pet * Math.sin(t / 260) * 0.35 + aiWag + rhythmWag + peekWag + tailPlayWag;
    poseTail(S.tail < 0.003 ? 0 : S.tail > 0.997 ? 1 : S.tail, wag);
    tailGroup.rotation.z = Math.sin(t / 900) * 0.05 * (1 - S.tail) + (typing || rhythmActive ? Math.sin(t / 160) * 0.028 : 0);
    cat.position.y += S.grab * (0.06 + Math.sin(t / 120) * 0.025);

    // 头
    const petSide = state.petSide || -1;
    let turnT;
    let nodT;
    let tiltT;
    if (asleep) {
      turnT = 0;
      nodT = 0.5;
      tiltT = 0.16;
    } else if (shielding || S.shield > 0.08) {
      turnT = -0.18;
      nodT = 0.06;
      tiltT = 0.09;
    } else if (aiCelebrating) {
      turnT = 0;
      nodT = -0.14;
      tiltT = Math.sin(t / 150) * 0.08;
    } else if (petting) {
      turnT = -petSide * 0.08;
      nodT = -0.12;
      tiltT = petSide * 0.12 + Math.sin(t / 330) * 0.06;
    } else if (looking) {
      turnT = lastSide === "L" ? -0.26 : 0.26;
      nodT = 0.28;
      tiltT = 0;
    } else if (aiWaiting) {
      turnT = 0.10;
      nodT = -0.14;
      tiltT = 0.12 + Math.sin(t / 380) * 0.05;
    } else if (ep.amt > 0.02 && !show) {
      turnT = ep.headTurn + (follow ? clamp(pdx * 0.22, -0.18, 0.18) : 0);
      nodT = ep.headNod + (follow ? clamp(pdy * 0.20, -0.14, 0.18) : 0);
      tiltT = ep.headTilt;
    } else if (rhythmActive) {
      turnT = peeking ? peekDir * (0.28 + rhythmBeat * 0.08) : rhythmSide * 0.12 + Math.sin(t / 360) * 0.07;
      nodT = -0.05 + rhythmBeat * 0.16;
      tiltT = peeking
        ? -peekDir * 0.09 + rhythmSide * (0.05 + rhythmBeat * 0.07)
        : rhythmSide * (0.08 + rhythmBeat * 0.08);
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
      turnT = Math.sin(t / 2600) * 0.05;
      nodT = 0;
      tiltT = grabbed ? Math.sin(t / 140) * 0.08 : 0;
    }
    if (catActSum > 0.01 && !grabbed && !shielding && !petting && !aiCelebrating && ep.amt < 0.08 && state.turnDebug == null) {
      const cNorm = 1 / Math.max(groomW + loafW + tailWatchW, 1e-4);
      const actTurn = (0.24 * groomW + 0.04 * loafW + 0.44 * tailWatchW) * cNorm;
      const actNod = ((0.22 + Math.sin(t / 210) * 0.05) * groomW + 0.36 * loafW + 0.14 * tailWatchW) * cNorm;
      const actTilt = (-0.14 * groomW + 0.12 * loafW + (-0.16 + Math.sin(t / 420) * 0.04) * tailWatchW) * cNorm;
      turnT = mix(turnT, actTurn, catActSum);
      nodT = mix(nodT, actNod, catActSum);
      tiltT = mix(tiltT, actTilt, catActSum);
    }
    if (S.aiThinkAmt > 0.01 && !asleep && !grabbed && !shielding && !petting && !aiCelebrating && !aiWaiting && ep.amt < 0.05 && state.turnDebug == null) {
      turnT = mix(turnT, -0.07 + Math.sin(t / 2400) * 0.04, S.aiThinkAmt);
      nodT = mix(nodT, -0.07 + Math.sin(t / 1900) * 0.02, S.aiThinkAmt);
      tiltT = mix(tiltT, -0.10 + Math.sin(t / 2100) * 0.02, S.aiThinkAmt);
    }
    if (state.turnDebug != null) turnT = state.turnDebug; // 预览页专用：固定转头角度
    const shieldHead = shielding || S.shield > 0.08;
    S.turn += (turnT - S.turn) * ease(shieldHead ? 15 : 7);
    S.nod += (nodT - S.nod) * ease(shieldHead ? 15 : 6);
    S.tilt += (tiltT - S.tilt) * ease(shieldHead ? 12 : 5);
    head.rotation.set(S.nod, S.turn, S.tilt);
    head.position.z = HEAD_Z - fwd * 0.5;
    head.position.y = HEAD_Y + breath * 0.018 - Math.max(sleep, loafRestW * 0.78) * 0.14;
    const py = head.position.y;
    headFix.matrix.set(1, -sx, 0, sx * py, 0, 1, 0, 0, 0, -fwd, 1, fwd * py, 0, 0, 0, 1);
    headFix.matrixWorldNeedsUpdate = true;
    const rhythmEarPerk = (rhythmActive && !asleep ? 0.06 + rhythmBeat * 0.13 : peeking && !asleep ? 0.05 : 0) + ep.amt * (ep.waveAmt * 0.06 + ep.tapBeat * 0.05) + tailWatchW * 0.12;
    const rhythmEarTilt = rhythmActive && !asleep ? rhythmSide * rhythmBeat * 0.07 : 0;
    const relax = Math.max(sleep, loafRestW * 0.85) * 0.15 + S.pet * 0.2 - S.grab * 0.12 + 0.16 * S.shield - (aiWaiting || aiCelebrating ? 0.12 : 0) - rhythmEarPerk;
    ears[0].rotation.z = EAR_TILT + relax + rhythmEarTilt;
    ears[1].rotation.z = -EAR_TILT - relax + rhythmEarTilt;

    // 眼睛：眨眼、困了眯眼，闭上时只剩一道弯弯的线
    if (state.noBlink) S.blinkAt = t + 1e4; // 预览截图用：不眨眼，画面稳定
    if (t > S.blinkAt) {
      S.blinkUntil = t + 130;
      S.blinkAt = t + 2600 + Math.random() * 3000;
    }
    const happy = (S.pet > 0.5 || aiCelebrating || groomW > 0.45) && !shielding && S.shield < 0.25;
    const blinking = t < S.blinkUntil && !grabbed && loafRestW < 0.35;
    const lidT = Math.max(sleep, loafRestW, groomW * 0.78, state.close || 0, (state.squint || 0) * 0.6, S.shield, blinking ? 1 : 0, petting ? 1 : 0, aiCelebrating ? 0.92 : 0);
    S.lid += (lidT - S.lid) * (1 - Math.exp(-dt * (lidT > S.lid ? 34 : 16)));
    const gx = tailWatchW > 0.25 ? 0.88 : looking ? (lastSide === "L" ? -0.5 : 0.5) : aiWaiting ? 0.06 : ep.amt > 0.02 && !show ? clamp(ep.gazeX * 2.2 + (follow ? clamp(pdx * 0.45, -0.2, 0.2) : 0), -0.65, 0.65) : peeking && rhythmActive ? peekDir * 0.6 : follow ? clamp(pdx * 2.4, -1, 1) : peeking ? peekDir * 0.45 : mousing ? -0.8 : S.aiThinkAmt > 0.02 ? Math.sin(t / 2400) * 0.35 * S.aiThinkAmt : 0;
    const gy = tailWatchW > 0.25 ? 0.48 : looking ? 1 : aiWaiting ? -0.35 : ep.amt > 0.02 && !show ? clamp(ep.gazeY * 2.2 + (follow ? clamp(pdy * 0.45, -0.2, 0.2) : 0), -0.45, 0.45) : peeking && rhythmActive ? -0.06 + rhythmBeat * 0.12 : follow ? clamp(pdy * 2.4, -1, 1) : peeking ? -0.04 : mousing ? 1 : S.aiThinkAmt > 0.02 ? -0.32 * S.aiThinkAmt : 0;
    S.gazeX += (gx - S.gazeX) * ease(9);
    S.gazeY += (gy - S.gazeY) * ease(9);
    const ex = 0.27;
    const ey = 0.18;
    const er = 0.2;
    const iry = 0.158;
    const TURN = -0.08;
    const c = S.lid;
    const widen = (looking ? 1.2 : 1) * (1 + S.grab * 0.35);
    for (const e of eyes) {
      const shut = c > 0.7;
      // 闭眼：眨眼/犯困是向下弯的线，被摸头时是向上拱的笑眼
      const h = iry * mix(1, happy ? 0.6 : 0.3, smooth(0, 0.8, c));
      const eyc = happy ? ey - iry * 0.35 * smooth(0.35, 0.7, c) : ey + (h * 0.7 - iry) * smooth(0.35, 0.7, c);
      e.iris.material = shut ? shutMat : e.open;
      fillPatch(e.iris, e.s * ex, eyc, er * (shut ? (happy ? 0.82 : 0.92) : 1), h, e.s * TURN, 0.008);
      const prx = er * (0.3) * widen;
      const dx = clamp(S.gazeX * er * 0.42, -(er * 0.9 - prx), er * 0.9 - prx);
      const room = h * Math.sqrt(Math.max(0, 1 - ((Math.abs(dx) + prx * 0.7) / er) ** 2));
      const pry = Math.min(er * (0.6), room * (0.7));
      const dy = clamp(-S.gazeY * iry * 0.34, -(room - pry), room - pry);
      fillPatch(e.pupil, e.s * ex + dx, eyc + dy, prx, pry, e.s * TURN * 0.5, 0.013);
      fillPatch(e.glint, e.s * ex + dx - prx * 0.35, eyc + dy + pry * 0.45, prx * 0.32, prx * 0.32, 0, 0.017);
      e.pupil.visible = c < 0.45;
      e.glint.visible = c < 0.3;
      e.lid.visible = shut;
      if (shut) fillPatch(e.lid, e.s * ex, eyc + (happy ? -0.42 : 0.6) * h, er * (happy ? 1.0 : 1.08), h, e.s * TURN, 0.02);
    }

    // 爪子
    if (S.shield > 0.01 || ep.amt > 0.01) cat.updateMatrixWorld(true);
    const shieldHold = shielding || S.shield > 0.12;
    armFur.color.lerpColors(furMat.color, liftedArmColor, S.shield);
    for (const side of ["L", "R"]) {
      const p = paws[side];
      const since = t - p.tapAt;
      if (show && !shieldHold && p.worldX != null && (p.keys.size || since < STRIKE + 110)) {
        const rawX = toLocalX(p.worldX);
        const s = side === "L" ? -1 : 1;
        const maxReach = SHOULDER[side].x + s * 1.05;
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
        if (show && !shieldHold && p.keys.size) {
          p.pos.x += (p.to.x - p.pos.x) * ease(30);
          p.pos.z += (p.to.z - p.pos.z) * ease(30);
          p.pos.y += (p.to.y - 0.04 - p.pos.y) * ease(30);
        } else if (!show || shieldHold || since > STRIKE + 110) {
          if (show && !shieldHold && side === "L" && mousing && !shielding) {
            goal.set(
              toLocalX(mouse.position.x + 0.04),
              (0.28 - (state.mouseDown ? 0.04 : 0)) / CAT_SCALE,
              toLocalZ(mouse.position.z - 0.03),
            );
            p.pos.lerp(goal, ease(16));
          } else if (S.grab > 0.05) {
            // 被拎起来：两只前爪缩到胸前晃悠
            goal.copy(HOVER[side]);
            goal.x *= 0.8;
            goal.y += 0.1 + Math.sin(t / 130 + (side === "L" ? 0 : 1.6)) * 0.05;
            p.pos.lerp(goal, ease(14));
          } else if (S.shield > 0.03) {
            // 按头部实时姿态将双爪精准悬停于双眼正前方并预留爪体厚度余量，避免穿入脸部
            const s = side === "L" ? -1 : 1;
            goal.set(s * 0.27, 0.09 + Math.sin(t / 320 + s) * 0.015, HEAD_R[2] + 0.26);
            head.localToWorld(goal);
            cat.worldToLocal(goal);
            goal.z += Math.sin(S.shield * Math.PI) * 0.20;
            p.pos.lerp(goal, ease(24));
          } else if (ep.amt > 0.02 && !show) {
            shoulderNow.copy(SHOULDER[side]);
            shoulderNow.x += sx * shoulderNow.y;
            shoulderNow.z += fwd * shoulderNow.y;
            shoulderNow.y = shoulderNow.y * squash + breath * 0.02;
            ep.getPawTarget(side, cat, shoulderNow, peekPawGoal);
            p.pos.lerp(peekPawGoal, ease(ep.waveAmt > 0.05 ? 20 : 14));
          } else if (aiCelebrating && (!show || !p.keys.size)) {
            const s = side === "L" ? -1 : 1;
            goal.set(s * 0.66, 1.46 + Math.sin(t / 80 + s) * 0.09, 0.72);
            p.pos.lerp(goal, ease(16));
          } else if (side === "R" && S.waveAmt > 0.05 && (!show || !p.keys.size)) {
            goal.set(0.68 + Math.sin(t / 72) * 0.16, 1.48 + Math.cos(t / 72) * 0.06, 0.76);
            p.pos.lerp(goal, ease(18));
          } else if (side === "R" && S.aiThinkAmt > 0.02 && !hover && (!show || !p.keys.size)) {
            // 托颌思考安全位：右白袜爪轻抬至右下颌外侧前方，自然托颌不遮下颌五官、零穿脸
            goal.copy(REST[side]).lerp(actGoal.set(0.58, 1.70 + Math.sin(t / 1500) * 0.016, 0.88), S.aiThinkAmt);
            p.pos.lerp(goal, ease(12));
          } else if (show && hover) {
            goal.copy(HOVER[side]);
            goal.z += fwd * 0.6;
            p.pos.lerp(goal, ease(20));
            p.pos.y += Math.sin(t / 240 + (side === "L" ? 0 : 1.8)) * 0.004;
          } else if (ep.amt > 0.02) {
            shoulderNow.copy(SHOULDER[side]);
            shoulderNow.x += sx * shoulderNow.y;
            shoulderNow.z += fwd * shoulderNow.y;
            shoulderNow.y = shoulderNow.y * squash + breath * 0.02;
            ep.getPawTarget(side, cat, shoulderNow, peekPawGoal);
            goal.copy(REST[side]).lerp(peekPawGoal, ep.amt);
            p.pos.lerp(goal, ease(14));
          } else {
            goal.copy(REST[side]);
            if (catActSum > 0.01) {
              const s = side === "L" ? -1 : 1;
              // 1. 舔爪洗脸：右白袜爪抬至右脸颊外侧柔和画圈洗脸，清晰呈现猫臂弧线不与下巴混淆
              const grX = side === "R" ? 0.58 + Math.sin(t / 210) * 0.06 : REST.L.x;
              const grY = side === "R" ? 2.04 + Math.cos(t / 210) * 0.08 : REST.L.y;
              const grZ = side === "R" ? 0.78 + Math.sin(t / 210) * 0.04 : REST.L.z;
              // 2. 揣手手（Cat Loaf）：双白袜爪向胸口下方内收揣起
              const lfX = s * 0.13;
              const lfY = 0.14;
              const lfZ = 0.46;
              const cNorm = 1 / Math.max(groomW + loafW + tailWatchW, 1e-4);
              actGoal.set(
                (grX * groomW + lfX * loafW + REST[side].x * tailWatchW) * cNorm,
                (grY * groomW + lfY * loafW + REST[side].y * tailWatchW) * cNorm,
                (grZ * groomW + lfZ * loafW + REST[side].z * tailWatchW) * cNorm,
              );
              goal.lerp(actGoal, catActSum);
            }
            p.pos.lerp(goal, ease(9));
          }
        }
      }
      shoulderNow.copy(SHOULDER[side]);
      shoulderNow.x += sx * shoulderNow.y;
      shoulderNow.z += fwd * shoulderNow.y;
      shoulderNow.y = shoulderNow.y * squash + breath * 0.02;
      drawLimb(p, shoulderNow, ep.amt);
    }

    // 小黑月光弯月 / 银金 Zzz / 微小珍珠呼噜泡特效更新（严控顶边高度零裁切）
    const fxBlocked = grabbed || shielding || typing || mousing || ep.amt > 0.12 || state.turnDebug != null;
    const catSleepFx = fxBlocked ? 0 : (asleep ? 1 : loafRestW);
    const catMoodFx = fxBlocked || asleep || loafRestW > 0.25 ? 0 : clamp(groomW * 0.85 + tailWatchW * 0.75 + (petting ? 0.85 : 0) + (aiCelebrating ? 0.95 : 0), 0, 1);
    const catThinkFx = fxBlocked || asleep || loafRestW > 0.25 ? 0 : S.aiThinkAmt;
    head.getWorldPosition(vfxAnchor);
    const vfxRes = ipVfx.update({
      anchor: vfxAnchor,
      sleepAmt: catSleepFx,
      snoreAmt: catSleepFx,
      moodAmt: catMoodFx,
      thinkAmt: catThinkFx,
      offsetX: 0.68,
      offsetY: 0.12,
      haloX: 0.96,
      haloY: 0.18,
      driftX: 0.42,
      driftY: 0.46,
      t,
      phase: S.phase,
      dt,
    });
    const actDelta = Math.abs(groomGoal - S.groomAmt) > 0.01 || Math.abs(loafGoal - S.loafAmt) > 0.01 || Math.abs(tailWatchGoal - S.tailWatchAmt) > 0.01 || Math.abs((aiThinking ? 1 : 0) - S.aiThinkAmt) > 0.01;
    S.actAnimating = actDelta || S.aiThinkAmt > 0.02 || S.idleActKind === "groom_paw" || S.idleActKind === "curious_tail" || (S.idleActKind === "cat_loaf" && (actU < 0.20 || actU > 0.80)) || (ju >= 0 && ju < 1) || vfxRes.animating;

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
        m.dispose();
      }
    });
    renderer.dispose();
    renderer.forceContextLoss?.();
  }
  resize();
  const api = {
    id: "cat",
    visiblePetBounds: edgePeek.visiblePetBounds, visibleHeadBounds: edgePeek.visibleHeadBounds,
    peekFaceBounds: edgePeek.peekFaceBounds,
    tier: initialTier,
    setQuality: (q) => {
      curTier = q === "low" ? "low" : "high";
      maxDpr = curTier === "low" ? 1.25 : 2;
      resize();
    },
    dispose,
    resize,
    frame,
    press,
    release,
    isMousing,
    hitTest,
    headPoint,
    pawPoint,
    isAnimating: () => S.actAnimating,
    setTheme: (raw) => themeCtrl.apply(raw),
    getTheme: () => themeCtrl.get(),
  };
  return api;
}
