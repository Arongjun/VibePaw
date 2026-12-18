// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import "./pet-edge-dock.test.mjs"; // main-window release and shared edge framing regression
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Euler, Group, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from "../src/vendor/three.module.js";
import { createEdgePeekController } from "../src/pet/theme-kit.js";
import {
  CAPY_DESK_LAYOUT,
  CAPY_EDGE_PEEK_CONFIG,
  CAPY_FOLLOW_PARAMS,
  computeCapybaraEdgePeekPawGoal,
  computeCapybaraEdgeShoulderPivot,
  computeCapybaraFollowTargets,
  computeCapybaraMouseGestureGoal,
  computeCapybaraMousingBodyTargets,
  evalCapybaraArmSDF,
  evalCapybaraBodyBlendK,
  evalCapybaraHeadPoint,
  evalCapybaraTorsoSDF,
  shouldApplyCapybaraAiWave,
} from "../src/pet/live3d-capybara.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CAPY_SRC_PATH = path.resolve(__dirname, "../src/pet/live3d-capybara.js");

const RAD2DEG = 180 / Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const sminPoly = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * h * k) / 6;
};

const L = CAPY_DESK_LAYOUT;
const BASE_HEAD_PITCH = -0.04;
const TORSO_POS = new Vector3(L.torsoPos.x, L.torsoPos.y, L.torsoPos.z);
const TORSO_INV_QUAT = new Quaternion().setFromEuler(new Euler(-L.torsoTiltX, 0, 0));
const WAIST_PIV = new Vector3(0, L.waistPivotY, L.waistPivotZ);
const HEAD_IN_WAIST = new Vector3(0, 1.620, 0.02).sub(TORSO_POS).applyQuaternion(TORSO_INV_QUAT).sub(WAIST_PIV);

const BIND_DIR_LEN = Math.hypot(0.920, -0.390, 0.030);
const BIND_DIR = {
  L: new Vector3(-0.920 / BIND_DIR_LEN, -0.390 / BIND_DIR_LEN, 0.030 / BIND_DIR_LEN),
  R: new Vector3(0.920 / BIND_DIR_LEN, -0.390 / BIND_DIR_LEN, 0.030 / BIND_DIR_LEN),
};
const SHOULDER_UPPER = {
  L: new Vector3(-0.50, 1.00, 0.02),
  R: new Vector3(0.50, 1.00, 0.02),
};
const BIND_SHOULDER = {
  L: new Vector3(L.bindShoulderL.x, L.bindShoulderL.y, L.bindShoulderL.z),
  R: new Vector3(-L.bindShoulderL.x, L.bindShoulderL.y, L.bindShoulderL.z),
};
const TYPE_SHOULDER = {
  L: new Vector3(-0.50, 0.20, 0.09),
  R: new Vector3(0.50, 0.20, 0.09),
};
const MOUSE_SHOULDER = {
  L: new Vector3(L.mouseShoulderL.x, L.mouseShoulderL.y, L.mouseShoulderL.z),
  R: BIND_SHOULDER.R.clone(),
};
const CHEER_SHOULDER = {
  L: new Vector3(-0.52, 0.36, 0.01),
  R: new Vector3(0.52, 0.36, 0.01),
};

// Precompute exact 3D head+cheek+snout surface cloud from production evalCapybaraHeadPoint
const HEAD_SURF_PTS = [];
for (let iy = 0; iy <= 36; iy++) {
  const phi = (iy / 36) * Math.PI;
  const sy = Math.cos(phi);
  const sr = Math.sin(phi);
  for (let ix = 0; ix < 52; ix++) {
    const th = (ix / 52) * Math.PI * 2;
    const [x, y, z] = evalCapybaraHeadPoint(sr * Math.cos(th), sy, sr * Math.sin(th));
    HEAD_SURF_PTS.push(new Vector3(x, y, z));
  }
}

function evalHeadSignedClearance(qHeadLocal) {
  const r = qHeadLocal.length();
  if (r < 1e-6) return -0.5;
  const [sx, sy, sz] = evalCapybaraHeadPoint(qHeadLocal.x / r, qHeadLocal.y / r, qHeadLocal.z / r);
  const inside = r < Math.hypot(sx, sy, sz);
  let minD2 = Infinity;
  for (let i = 0; i < HEAD_SURF_PTS.length; i++) {
    const d2 = qHeadLocal.distanceToSquared(HEAD_SURF_PTS[i]);
    if (d2 < minD2) minD2 = d2;
  }
  const dist = Math.sqrt(minD2);
  return inside ? -dist : dist;
}

// Precompute exact sculpted paw surface points matching evalRelaxedHandUnit in live3d-capybara.js
function sdCapsule(px, py, pz, ax, ay, az, bx, by, bz, ra, rb) {
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const h = clamp((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - mix(ra, rb, h);
}
function sdEllipsoid(x, y, z, cx, cy, cz, rx, ry, rz) {
  const ex = (x - cx) / rx, ey = (y - cy) / ry, ez = (z - cz) / rz;
  const k0 = Math.hypot(ex, ey, ez);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(ex / rx, ey / ry, ez / rz);
  return (k0 * (k0 - 1)) / k1;
}
function evalRelaxedHandSDF(x, y, z) {
  const dWrist = sdCapsule(x, y, z, 0, -0.030, 0, 0, 0.020, 0, 0.118, 0.116);
  const dPalm = sdCapsule(x, y, z, 0, 0, 0.004, -0.014, 0.066, 0.012, 0.114, 0.094);
  const dFingers = sdEllipsoid(x, y, z, -0.024, 0.104, 0.018, 0.086, 0.068, 0.084);
  const dOuterBulb = sdEllipsoid(x, y, z, 0.026, 0.064, 0.008, 0.080, 0.066, 0.080);
  const dHook = sdEllipsoid(x, y, z, -0.082, 0.124, 0.044, 0.038, 0.034, 0.040);
  const dFingerMass = sminPoly(dFingers, dHook, 0.022);
  const dMain = sminPoly(sminPoly(sminPoly(dWrist, dPalm, 0.030), dOuterBulb, 0.040), dFingerMass, 0.030);
  const dThBase = sdCapsule(x, y, z, -0.084, -0.030, 0.050, -0.108, 0.056, 0.066, 0.032, 0.034);
  const dThTip = sdEllipsoid(x, y, z, -0.110, 0.070, 0.068, 0.033, 0.042, 0.036);
  const dThumb = sminPoly(dThBase, dThTip, 0.012);
  const thumbK = mix(0.024, 0.004, smooth(0.060, 0.098, y));
  return sminPoly(dMain, dThumb, thumbK);
}

const HAND_SURF_L = [];
for (let iz = 0; iz <= 10; iz++) {
  for (let iy = 0; iy <= 12; iy++) {
    for (let ix = 0; ix <= 10; ix++) {
      const x = -0.18 + (ix / 10) * 0.36;
      const y = -0.05 + (iy / 12) * 0.27;
      const z = -0.13 + (iz / 10) * 0.26;
      const f = evalRelaxedHandSDF(x, y, z);
      if (Math.abs(f) < 0.024) {
        const e = 0.002;
        const gx = (evalRelaxedHandSDF(x + e, y, z) - evalRelaxedHandSDF(x - e, y, z)) / (2 * e);
        const gy = (evalRelaxedHandSDF(x, y + e, z) - evalRelaxedHandSDF(x, y - e, z)) / (2 * e);
        const gz = (evalRelaxedHandSDF(x, y, z + e) - evalRelaxedHandSDF(x, y, z - e)) / (2 * e);
        const g2 = gx * gx + gy * gy + gz * gz;
        if (g2 > 1e-6) {
          HAND_SURF_L.push(new Vector3(x - (gx * f) / g2, y - (gy * f) / g2, z - (gz * f) / g2));
        }
      }
    }
  }
}
const HAND_SURF_R = HAND_SURF_L.map((v) => new Vector3(v.x, v.y, -v.z));

// Build exact Surface Nets upper-body mesh (matching createCapyUpperBodyGeometry with production SDFs)
function buildUpperBodyMeshForAudit() {
  const evalBodySDF = (x, y, z) =>
    sminPoly(
      evalCapybaraTorsoSDF(x, y, z),
      Math.min(evalCapybaraArmSDF(x, y, z, -1), evalCapybaraArmSDF(x, y, z, 1)),
      evalCapybaraBodyBlendK(y),
    );
  const nx = 62, ny = 36, nz = 34;
  const minX = -1.16, maxX = 1.16, minY = -0.52, maxY = 0.62, minZ = -0.54, maxZ = 0.54;
  const stepX = (maxX - minX) / nx, stepY = (maxY - minY) / ny, stepZ = (maxZ - minZ) / nz;
  const strideY = nx + 1, strideZ = (nx + 1) * (ny + 1);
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
  const edges = [[0,1],[2,3],[4,5],[6,7],[0,2],[1,3],[4,6],[5,7],[0,4],[1,5],[2,6],[3,7]];
  const off = [[0,0,0],[1,0,0],[0,1,0],[1,1,0],[0,0,1],[1,0,1],[0,1,1],[1,1,1]];
  const d8 = new Float32Array(8);
  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const val = field[(iz + off[c][2]) * strideZ + (iy + off[c][1]) * strideY + (ix + off[c][0])];
          d8[c] = val;
          if (val < 0) mask |= (1 << c);
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, cnt = 0;
        for (let e = 0; e < 12; e++) {
          const a = edges[e][0], b = edges[e][1];
          if ((d8[a] < 0) !== (d8[b] < 0)) {
            const u = d8[a] / (d8[a] - d8[b]);
            sx += mix(off[a][0], off[b][0], u);
            sy += mix(off[a][1], off[b][1], u);
            sz += mix(off[a][2], off[b][2], u);
            cnt++;
          }
        }
        cellVert[(iz * ny + iy) * nx + ix] = verts.length / 3;
        verts.push(minX + (ix + sx / cnt) * stepX, minY + (iy + sy / cnt) * stepY, minZ + (iz + sz / cnt) * stepZ);
      }
    }
  }
  const cidx = (ix, iy, iz) => cellVert[(iz * ny + iy) * nx + ix];
  const index = [];
  const emitQuad = (a, b, c, dIdx, flip) => {
    if (a < 0 || b < 0 || c < 0 || dIdx < 0) return;
    if (flip) index.push(a, c, b, a, dIdx, c);
    else index.push(a, b, c, a, c, dIdx);
  };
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
  const meshEdges = [];
  const edgeSeen = new Set();
  const linkEdge = (u, v) => {
    if (!nbrs[u].includes(v)) nbrs[u].push(v);
    if (!nbrs[v].includes(u)) nbrs[v].push(u);
    const key = u < v ? (u << 16) | v : (v << 16) | u;
    if (!edgeSeen.has(key)) {
      edgeSeen.add(key);
      meshEdges.push([u, v]);
    }
  };
  for (let t = 0; t < index.length; t += 3) {
    linkEdge(index[t], index[t + 1]);
    linkEdge(index[t + 1], index[t + 2]);
    linkEdge(index[t + 2], index[t]);
  }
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
  const wL = new Float32Array(vCount);
  const wR = new Float32Array(vCount);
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
    const dt = evalCapybaraTorsoSDF(x, y, z);
    const kb = evalCapybaraBodyBlendK(y);
    const kw = Math.max(kb, 0.135);
    const hL = clamp(0.5 + (0.5 * (dt - evalCapybaraArmSDF(x, y, z, -1))) / kw, 0, 1);
    const hR = clamp(0.5 + (0.5 * (dt - evalCapybaraArmSDF(x, y, z, 1))) / kw, 0, 1);
    const keep = 1 - 0.85 * smooth(L.bindShoulderL.y - 0.04, L.bindShoulderL.y + 0.14, y) * smooth(0.66, 0.40, Math.abs(x));
    wL[i] = hL * hL * (3 - 2 * hL) * smooth(0.12, 0.34, -x) * keep;
    wR[i] = hR * hR * (3 - 2 * hR) * smooth(0.12, 0.34, x) * keep;
  }
  const tmpWL = new Float32Array(vCount);
  const tmpWR = new Float32Array(vCount);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < vCount; i++) {
      const nb = nbrs[i];
      const ax = Math.abs(pos[i * 3]);
      const m = smooth(0.34, 0.42, ax) * (1 - smooth(0.68, 0.78, ax));
      if (!nb.length || m <= 1e-5) {
        tmpWL[i] = wL[i];
        tmpWR[i] = wR[i];
        continue;
      }
      let sL = 0, sR = 0;
      for (let k = 0; k < nb.length; k++) {
        sL += wL[nb[k]];
        sR += wR[nb[k]];
      }
      const inv = 1 / nb.length;
      tmpWL[i] = mix(wL[i], sL * inv, 0.5 * m);
      tmpWR[i] = mix(wR[i], sR * inv, 0.5 * m);
    }
    wL.set(tmpWL);
    wR.set(tmpWR);
  }
  const bindEdgeLen = new Float32Array(meshEdges.length);
  for (let e = 0; e < meshEdges.length; e++) {
    const [a, b] = meshEdges[e];
    bindEdgeLen[e] = Math.hypot(pos[b * 3] - pos[a * 3], pos[b * 3 + 1] - pos[a * 3 + 1], pos[b * 3 + 2] - pos[a * 3 + 2]);
  }
  return { vCount, pos, nor, index, wSide: { L: wL, R: wR }, meshEdges, bindEdgeLen };
}

const BODY_MESH = buildUpperBodyMeshForAudit();
const Q_ID = new Quaternion();

function auditDeformedShoulderMesh(side, pivCurr, armUp, sy) {
  const { vCount, pos, nor, index, wSide, meshEdges, bindEdgeLen } = BODY_MESH;
  const sSign = side === "L" ? -1 : 1;
  const wArr = wSide[side];
  const bDir = BIND_DIR[side];
  const bPiv = BIND_SHOULDER[side];
  const qArm = new Quaternion().setFromUnitVectors(bDir, armUp);
  if (qArm.w < 0) qArm.set(-qArm.x, -qArm.y, -qArm.z, -qArm.w);
  const sx = mix(1.0, 1.10, smooth(1.02, 1.32, sy));
  const liftW = smooth(0.0, 0.45, armUp.y);
  const defP = new Float32Array(vCount * 3);
  const defN = new Float32Array(vCount * 3);
  const vTmp = new Vector3();
  const nTmp = new Vector3();
  const qv = new Quaternion();

  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const w = wArr[i];
    if (w <= 1e-4) {
      defP[o] = pos[o]; defP[o + 1] = pos[o + 1]; defP[o + 2] = pos[o + 2];
      defN[o] = nor[o]; defN[o + 1] = nor[o + 1]; defN[o + 2] = nor[o + 2];
      continue;
    }
    const syW = mix(1.0, sy, smooth(0.30, 0.92, w));
    const sockZone = Math.sin(clamp((w - 0.10) / 0.80, 0, 1) * Math.PI);
    const pinchComp = 1.0 + 0.12 * liftW * sockZone;
    const sxW = mix(1.0, sx, smooth(0.30, 0.92, w)) * pinchComp;
    const rx = pos[o] - bPiv.x, ry = pos[o + 1] - bPiv.y, rz = pos[o + 2] - bPiv.z;
    const proj = rx * bDir.x + ry * bDir.y + rz * bDir.z;
    const ax = bDir.x * proj, ay = bDir.y * proj, az = bDir.z * proj;
    const radx = rx - ax, rady = ry - ay, radz = rz - az;
    const aScale = proj > 0 ? syW : 1.0;
    qv.copy(Q_ID).slerp(qArm, w);
    vTmp.set(ax * aScale + radx * sxW, ay * aScale + rady * sxW, az * aScale + radz * sxW).applyQuaternion(qv);
    defP[o] = mix(bPiv.x, pivCurr.x, w) + vTmp.x;
    defP[o + 1] = mix(bPiv.y, pivCurr.y, w) + vTmp.y + 0.012 * liftW * sockZone * smooth(-0.02, 0.08, rady);
    defP[o + 2] = mix(bPiv.z, pivCurr.z, w) + vTmp.z;
    nTmp.set(nor[o], nor[o + 1], nor[o + 2]).applyQuaternion(qv).normalize();
    defN[o] = nTmp.x; defN[o + 1] = nTmp.y; defN[o + 2] = nTmp.z;
  }

  let flips = 0;
  const e1 = new Vector3(), e2 = new Vector3(), cr = new Vector3(), avgN = new Vector3();
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    if (wArr[a] < 0.01 && wArr[b] < 0.01 && wArr[c] < 0.01) continue;
    e1.set(defP[b * 3] - defP[a * 3], defP[b * 3 + 1] - defP[a * 3 + 1], defP[b * 3 + 2] - defP[a * 3 + 2]);
    e2.set(defP[c * 3] - defP[a * 3], defP[c * 3 + 1] - defP[a * 3 + 1], defP[c * 3 + 2] - defP[a * 3 + 2]);
    cr.crossVectors(e1, e2);
    avgN.set(
      defN[a * 3] + defN[b * 3] + defN[c * 3],
      defN[a * 3 + 1] + defN[b * 3 + 1] + defN[c * 3 + 1],
      defN[a * 3 + 2] + defN[b * 3 + 2] + defN[c * 3 + 2],
    );
    if (cr.dot(avgN) < 0) flips++;
  }

  let maxEdgeStretch = 1;
  for (let e = 0; e < meshEdges.length; e++) {
    const [a, b] = meshEdges[e];
    if (wArr[a] < 0.02 && wArr[b] < 0.02) continue;
    if (bindEdgeLen[e] < 1e-4) continue;
    const dl = Math.hypot(defP[b * 3] - defP[a * 3], defP[b * 3 + 1] - defP[a * 3 + 1], defP[b * 3 + 2] - defP[a * 3 + 2]);
    const st = dl / bindEdgeLen[e];
    if (st > maxEdgeStretch) maxEdgeStretch = st;
  }

  const uPerp = new Vector3(-armUp.y * sSign, armUp.x * sSign, 0);
  if (uPerp.lengthSq() < 1e-5) uPerp.set(0, 1, 0);
  uPerp.normalize();
  const vPerp = new Vector3().crossVectors(armUp, uPerp).normalize();
  const measureSlice = (s) => {
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    const cx = pivCurr.x + armUp.x * s, cy = pivCurr.y + armUp.y * s, cz = pivCurr.z + armUp.z * s;
    for (let i = 0; i < vCount; i++) {
      if (wArr[i] < 0.25) continue;
      const dx = defP[i * 3] - cx, dy = defP[i * 3 + 1] - cy, dz = defP[i * 3 + 2] - cz;
      const along = dx * armUp.x + dy * armUp.y + dz * armUp.z;
      if (Math.abs(along) > 0.026) continue;
      const u = dx * uPerp.x + dy * uPerp.y + dz * uPerp.z;
      const v = dx * vPerp.x + dy * vPerp.y + dz * vPerp.z;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    return { H: maxU - minU, Dz: maxV - minV };
  };
  const sl10 = measureSlice(0.10);
  const sl30 = measureSlice(0.30);

  // Upper shoulder-to-arm contour valley check (zero concave V-notch)
  const topY = [];
  for (let x = 0.52; x <= 0.84; x += 0.04) {
    let maxY = -Infinity;
    for (let i = 0; i < vCount; i++) {
      if (Math.abs(sSign * defP[i * 3] - x) <= 0.025 && defP[i * 3 + 1] > maxY) {
        maxY = defP[i * 3 + 1];
      }
    }
    topY.push(maxY);
  }
  let topDip = 0;
  for (let k = 1; k < topY.length - 1; k++) {
    const rim = Math.min(Math.max(...topY.slice(0, k)), Math.max(...topY.slice(k + 1)));
    if (topY[k] < rim) topDip = Math.min(topDip, topY[k] - rim);
  }

  return { flips, maxEdgeStretch, H10: sl10.H, H30: sl30.H, Dz10: sl10.Dz, Dz30: sl30.Dz, topDip, liftW, defP };
}

function createStageCamera() {
  const cam = new PerspectiveCamera(31, 560 / 520, 0.1, 60);
  cam.position.set(0, 2.68, 8.05);
  cam.lookAt(0, 1.22, 0.08);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}

function buildEdgePeekHierarchy(ep) {
  const pet = new Group();
  pet.position.set(ep.rootX, ep.rootY, CAPY_EDGE_PEEK_CONFIG.petZ);
  pet.scale.setScalar(CAPY_EDGE_PEEK_CONFIG.petScale);
  pet.rotation.set(0, ep.rootRotY, ep.rootRotZ);

  const upper = new Group();
  pet.add(upper);

  const torso = new Group();
  torso.position.copy(TORSO_POS);
  torso.rotation.set(L.torsoTiltX, 0, 0);
  upper.add(torso);

  const waistPivot = new Group();
  waistPivot.position.copy(WAIST_PIV);
  torso.add(waistPivot);

  const head = new Group();
  head.position.copy(HEAD_IN_WAIST);
  head.rotation.set(
    BASE_HEAD_PITCH + ep.headNod - L.torsoTiltX,
    ep.headTurn,
    ep.headTilt + ep.outDir * CAPY_EDGE_PEEK_CONFIG.waveHeadTiltBoost * ep.waveAmt,
  );
  waistPivot.add(head);

  pet.updateMatrixWorld(true);
  return { pet, upper, torso, waistPivot, head };
}

function evaluateEdgeArm({ side, ep, t, upper, waistPivot, head, camera }) {
  const peekGoal = computeCapybaraEdgePeekPawGoal(
    {
      side,
      sideSign: ep.sideSign,
      waveAmt: ep.waveAmt,
      tapBeat: ep.tapBeat,
      duckAmt: ep.duckAmt,
      t,
    },
    new Vector3(),
  );

  const tipWorld = peekGoal.clone();
  upper.localToWorld(tipWorld);
  const tipTorso = tipWorld.clone();
  waistPivot.worldToLocal(tipTorso).add(WAIST_PIV);

  // Cand J2 smooth outer-wave-only upper-shoulder pivot (strictly BIND_SHOULDER on wall/steady/desktop)
  const shoulderPivot = computeCapybaraEdgeShoulderPivot(
    { side, sideSign: ep.sideSign, epAmt: ep.amt, waveAmt: ep.waveAmt },
    new Vector3(),
  );
  const armUp = tipTorso.clone().sub(shoulderPivot);
  const dist = armUp.length();
  armUp.divideScalar(dist || 1);

  const sSign = side === "L" ? -1 : 1;
  const zSign = -sSign;
  const rotFromBind = Math.acos(clamp(BIND_DIR[side].dot(armUp), -1, 1)) * RAD2DEG;
  const fwdDeg = Math.asin(clamp(Math.abs(armUp.z), 0, 1)) * RAD2DEG;
  const outComp = sSign * armUp.x;
  const maxStretch = mix(1.06, L.mouseArmMaxStretch, ep.amt);
  const targetStretch = Math.max(0.84, (dist - L.handTipOffset) / L.bindArmSeg);
  const sy = Math.min(targetStretch, maxStretch);
  const sx = mix(1.0, 1.10, smooth(1.02, 1.32, sy));
  const armLength = L.bindArmSeg * sy + L.palmCenterOffset;
  const armRatio = armLength / L.restArmLength;

  // Arm centerline torso SDF penetration check
  let minSDF = Infinity;
  let torsoPen = 0;
  for (let frac = 0.15; frac <= 1.0001; frac += 0.05) {
    const pt = shoulderPivot.clone().addScaledVector(armUp, armLength * frac);
    const sdf = evalCapybaraTorsoSDF(pt.x, pt.y, pt.z);
    if (sdf < minSDF) minSDF = sdf;
    if (sdf < 0) torsoPen++;
  }

  // Exact hand rig transform matching poseArm with strictly ZERO axial wrist roll
  const fwdAmt = smooth(0.35, 0.68, armUp.z) * smooth(0.48, -0.05, armUp.y);
  const armRef = new Vector3(0, zSign * fwdAmt, zSign * (1 - fwdAmt)).normalize();
  const armSide = new Vector3().crossVectors(armUp, armRef);
  if (armSide.lengthSq() < 1e-5) armSide.set(sSign, 0, 0);
  else armSide.normalize();
  const armFwd = new Vector3().crossVectors(armSide, armUp).normalize();
  const pivotQ = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(armSide, armUp, armFwd));

  const pivotNode = new Group();
  pivotNode.position.copy(shoulderPivot).sub(WAIST_PIV);
  pivotNode.quaternion.copy(pivotQ);
  pivotNode.scale.set(sx, sy, sx);
  const wristMount = new Group();
  wristMount.position.set(0, L.bindArmSeg, 0);
  wristMount.scale.set(1, sx / sy, 1);
  pivotNode.add(wristMount);
  const wristJoint = new Group();
  wristMount.add(wristJoint);
  const relaxedGrp = new Group();
  relaxedGrp.rotation.set(0, 0, 0);
  wristJoint.add(relaxedGrp);
  waistPivot.add(pivotNode);
  waistPivot.updateMatrixWorld(true);

  let headPen = 0;
  let minHeadClearance = Infinity;
  let wavePawTorsoPen = 0;
  let gap2D = Infinity;
  if (head) {
    const surfPts = side === "L" ? HAND_SURF_L : HAND_SURF_R;
    const tmpW = new Vector3();
    const pawProj2D = [];
    for (let i = 0; i < surfPts.length; i++) {
      tmpW.copy(surfPts[i]);
      relaxedGrp.localToWorld(tmpW);
      if (camera) {
        const p2 = tmpW.clone().project(camera);
        pawProj2D.push([(p2.x + 1) * 280, (1 - p2.y) * 260]);
      }
      head.worldToLocal(tmpW);
      const cl = evalHeadSignedClearance(tmpW);
      if (cl < 0) headPen++;
      if (cl < minHeadClearance) minHeadClearance = cl;

      const tmpT = surfPts[i].clone();
      relaxedGrp.localToWorld(tmpT);
      waistPivot.worldToLocal(tmpT).add(WAIST_PIV);
      if (evalCapybaraTorsoSDF(tmpT.x, tmpT.y, tmpT.z) < -0.004) wavePawTorsoPen++;
    }
    const rArm = 0.115 * sx;
    for (const frac of [0.55, 0.78, 1.0]) {
      const center = shoulderPivot.clone().addScaledVector(armUp, L.bindArmSeg * sy * frac);
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        tmpW.copy(center)
          .addScaledVector(armSide, Math.cos(a) * rArm)
          .addScaledVector(armFwd, Math.sin(a) * rArm)
          .sub(WAIST_PIV);
        waistPivot.localToWorld(tmpW);
        head.worldToLocal(tmpW);
        const cl = evalHeadSignedClearance(tmpW);
        if (cl < 0) headPen++;
        if (cl < minHeadClearance) minHeadClearance = cl;
      }
    }
    if (camera) {
      const hc = new Vector3(0, 0, 0);
      head.localToWorld(hc).project(camera);
      const hcx = (hc.x + 1) * 280;
      const hcy = (1 - hc.y) * 260;
      const BINS = 72;
      const headMaxR = new Float32Array(BINS).fill(0);
      for (let i = 0; i < HEAD_SURF_PTS.length; i += 2) {
        const hp = HEAD_SURF_PTS[i].clone();
        head.localToWorld(hp).project(camera);
        const hx = (hp.x + 1) * 280, hy = (1 - hp.y) * 260;
        const bin = ((Math.round(((Math.atan2(hy - hcy, hx - hcx) + Math.PI) / (2 * Math.PI)) * BINS) % BINS) + BINS) % BINS;
        const r = Math.hypot(hx - hcx, hy - hcy);
        if (r > headMaxR[bin]) headMaxR[bin] = r;
      }
      for (const [px, py] of pawProj2D) {
        const bin = ((Math.round(((Math.atan2(py - hcy, px - hcx) + Math.PI) / (2 * Math.PI)) * BINS) % BINS) + BINS) % BINS;
        gap2D = Math.min(gap2D, Math.hypot(px - hcx, py - hcy) - headMaxR[bin]);
      }
    }
  }
  waistPivot.remove(pivotNode);

  const shWorld = shoulderPivot.clone().sub(WAIST_PIV);
  waistPivot.localToWorld(shWorld);
  const palmWorld = shoulderPivot.clone().addScaledVector(armUp, armLength).sub(WAIST_PIV);
  waistPivot.localToWorld(palmWorld);
  const worldDir = palmWorld.clone().sub(shWorld).normalize();
  const worldElevDeg = Math.atan2(worldDir.y, Math.abs(worldDir.x)) * RAD2DEG;
  const localElevDeg = Math.atan2(armUp.y, Math.abs(armUp.x)) * RAD2DEG;

  let screenArmLenPx = 0;
  if (camera) {
    const shProj = shWorld.clone().project(camera);
    const palmProj = palmWorld.clone().project(camera);
    screenArmLenPx = Math.hypot((palmProj.x - shProj.x) * 280, (palmProj.y - shProj.y) * 260);
  }

  return {
    side,
    peekGoal,
    shoulderPivot,
    armUp,
    rotFromBind,
    fwdDeg,
    outComp,
    sy,
    armLength,
    armRatio,
    minSDF,
    torsoPen,
    wavePawTorsoPen,
    headPen,
    minHeadClearance,
    gap2D,
    worldElevDeg,
    localElevDeg,
    screenArmLenPx,
  };
}

// Both positive & negative worst-case ambient head-sway peaks (sin(t/3000) ≈ +1 and -1) x 4 wave phases
const WAVE_TIMES = [4712, 14137].flatMap((base) =>
  [0, Math.PI / 2, Math.PI, 1.5 * Math.PI].map((p) => Math.round(base + p * 85)),
);
const IDLE_TIMES = [4712, 14137];

const EDGE_PEEK_STATES = [
  { name: "steady", state: {}, tList: IDLE_TIMES },
  { name: "hover", state: { peekHover: true }, tList: WAVE_TIMES },
  { name: "spy_lean", state: { peekActDebug: { kind: "spy_lean", u: 0.5 } }, tList: IDLE_TIMES },
  { name: "shy_duck", state: { peekActDebug: { kind: "shy_duck", u: 0.5 } }, tList: IDLE_TIMES },
  { name: "edge_wave", state: { peekActDebug: { kind: "edge_wave", u: 0.5 } }, tList: WAVE_TIMES },
  { name: "edge_tap", state: { peekActDebug: { kind: "edge_tap", u: 0.25 } }, tList: IDLE_TIMES },
];

function settleEdgePeek(cam, peekSide, extraState, tEnd) {
  const ctrl = createEdgePeekController({ camera: cam, ...CAPY_EDGE_PEEK_CONFIG });
  let ep;
  const start = tEnd - 120 * 16;
  for (let i = 0; i < 120; i++) {
    ep = ctrl.update({ peekSide, ...extraState }, 0.016, start + (i + 1) * 16);
  }
  return ep;
}

test("Edge-Peek 1: Cand J2 upper-local arms enforce 0 head clip (clearance >= +0.045, gap2D >= +5px), 0 torso clip, snug hanging rest arms, diagonal upward wave, and clean 12-step transition across worst-case ambient sway", () => {
  assert.equal(CAPY_EDGE_PEEK_CONFIG.shortArmGrip, true, "shortArmGrip must be enabled for Capybara Lulu");
  assert.equal(CAPY_EDGE_PEEK_CONFIG.followLean, true, "followLean must be enabled for Capybara Lulu");
  assert.equal("waveWristRollRad" in CAPY_EDGE_PEEK_CONFIG, false, "axial wrist-roll hack must stay removed");
  assert.ok(CAPY_EDGE_PEEK_CONFIG.leanZ <= 0.06, `leanZ=${CAPY_EDGE_PEEK_CONFIG.leanZ} should stay minimal (<= 0.06)`);
  assert.ok(CAPY_EDGE_PEEK_CONFIG.turnY <= 0.06, `turnY=${CAPY_EDGE_PEEK_CONFIG.turnY} should keep torso front-facing (<= 0.06)`);
  const cam = createStageCamera();

  for (const peekSide of ["left", "right"]) {
    const wallSide = peekSide === "left" ? "L" : "R";
    const wallSign = wallSide === "L" ? -1 : 1;

    for (const { name, state, tList } of EDGE_PEEK_STATES) {
      const isWave = name === "hover" || name === "edge_wave";
      for (const tEnd of tList) {
        const ep = settleEdgePeek(cam, peekSide, state, tEnd);
        assert.ok(ep.amt > 0.99, `${peekSide}/${name}: ep.amt should settle to ~1, got ${ep.amt}`);
        const { upper, waistPivot, head } = buildEdgePeekHierarchy(ep);

        for (const side of ["L", "R"]) {
          const res = evaluateEdgeArm({ side, ep, t: tEnd, upper, waistPivot, head, camera: cam });
          assert.equal(
            res.headPen,
            0,
            `${peekSide}/${name} t=${tEnd} arm=${side}: ${res.headPen} vertices penetrated 3D head/cheek (minClear=${res.minHeadClearance.toFixed(4)})`,
          );
          assert.ok(
            res.minHeadClearance >= 0.045,
            `${peekSide}/${name} t=${tEnd} arm=${side}: minHeadClearance=${res.minHeadClearance.toFixed(4)} < 0.045`,
          );
          assert.equal(
            res.torsoPen,
            0,
            `${peekSide}/${name} t=${tEnd} arm=${side}: ${res.torsoPen} arm centerline samples penetrated torso (minSDF=${res.minSDF.toFixed(4)})`,
          );
          assert.ok(
            res.minSDF > 0.014,
            `${peekSide}/${name} t=${tEnd} arm=${side}: minTorsoSDF=${res.minSDF.toFixed(4)} <= 0.014`,
          );
          assert.ok(
            res.armRatio >= 0.95 && res.armRatio <= 1.06,
            `${peekSide}/${name} t=${tEnd} arm=${side}: armRatio=${res.armRatio.toFixed(4)} outside [0.95, 1.06]`,
          );

          if (side === wallSide) {
            assert.equal(
              Math.sign(res.peekGoal.x),
              wallSign,
              `${peekSide}/${name} t=${tEnd}: wall paw (${side}) crossed midline (x=${res.peekGoal.x.toFixed(4)})`,
            );
            assert.ok(
              res.localElevDeg <= -50.0,
              `${peekSide}/${name} t=${tEnd}: wall arm must hang naturally downward (localElev <= -50°), got ${res.localElevDeg.toFixed(1)}°`,
            );
            assert.equal(res.shoulderPivot.distanceTo(BIND_SHOULDER[side]), 0, `${peekSide}/${name}: wall arm must keep BIND_SHOULDER`);
          } else if (isWave) {
            assert.equal(res.wavePawTorsoPen, 0, `${peekSide}/${name} t=${tEnd}: wave paw penetrated torso`);
            assert.ok(res.minSDF >= 0.06, `${peekSide}/${name} t=${tEnd}: wave minTorsoSDF=${res.minSDF.toFixed(4)} < 0.06`);
            assert.ok(
              res.gap2D >= 5.0,
              `${peekSide}/${name} t=${tEnd}: wave gap2D=${res.gap2D.toFixed(1)}px < 5.0px`,
            );
            assert.ok(
              res.worldElevDeg >= 29.0 && res.worldElevDeg <= 45.0,
              `${peekSide}/${name} t=${tEnd}: wave worldElevDeg=${res.worldElevDeg.toFixed(1)}° outside natural diagonal [29°, 45°]`,
            );
            assert.ok(
              res.fwdDeg <= 18.0,
              `${peekSide}/${name} t=${tEnd}: wave arm fwdDeg=${res.fwdDeg.toFixed(2)}° > 18°`,
            );
            assert.ok(
              res.screenArmLenPx >= 36.0,
              `${peekSide}/${name} t=${tEnd}: wave arm screenArmLenPx=${res.screenArmLenPx.toFixed(1)}px < 36px`,
            );
          } else {
            assert.ok(
              res.localElevDeg <= -48.0,
              `${peekSide}/${name} t=${tEnd}: resting outer arm must hang snugly (localElev <= -48°), got ${res.localElevDeg.toFixed(1)}°`,
            );
            assert.equal(res.shoulderPivot.distanceTo(BIND_SHOULDER[side]), 0, `${peekSide}/${name}: resting outer arm must keep BIND_SHOULDER`);
          }
        }
      }
    }

    // 12-step steady -> hover transition continuity (0 head clip, 0 torso clip, smooth circular-arc lift)
    const outSide = peekSide === "left" ? "R" : "L";
    const ctrl = createEdgePeekController({ camera: cam, ...CAPY_EDGE_PEEK_CONFIG });
    let ep;
    for (let i = 0; i < 120; i++) {
      ep = ctrl.update({ peekSide, peekHover: false }, 0.016, 1000 + i * 16);
    }
    let prevElev = -90;
    for (let step = 1; step <= 12; step++) {
      const tCur = 3000 + step * 32;
      ep = ctrl.update({ peekSide, peekHover: true }, 0.032, tCur);
      const { upper, waistPivot, head } = buildEdgePeekHierarchy(ep);
      const res = evaluateEdgeArm({ side: outSide, ep, t: tCur, upper, waistPivot, head, camera: cam });
      assert.equal(res.headPen, 0, `${peekSide} steady->hover step ${step}: head penetration detected`);
      assert.ok(
        res.minHeadClearance >= 0.045,
        `${peekSide} steady->hover step ${step}: minHeadClearance=${res.minHeadClearance.toFixed(4)} < 0.045`,
      );
      assert.equal(res.torsoPen, 0, `${peekSide} steady->hover step ${step}: torso penetration detected`);
      assert.ok(res.minSDF > 0.014, `${peekSide} steady->hover step ${step}: minTorsoSDF=${res.minSDF.toFixed(4)} <= 0.014`);
      assert.ok(
        res.armRatio >= 0.95 && res.armRatio <= 1.06,
        `${peekSide} steady->hover step ${step}: armRatio=${res.armRatio.toFixed(4)} outside [0.95, 1.06]`,
      );
      if (step <= 6) {
        assert.ok(
          res.localElevDeg >= prevElev - 1.5,
          `${peekSide} steady->hover step ${step}: elevation reversed abruptly (${prevElev.toFixed(1)}° -> ${res.localElevDeg.toFixed(1)}°)`,
        );
      }
      prevElev = res.localElevDeg;
    }
    assert.ok(prevElev >= 30.0, `${peekSide} steady->hover must lift smoothly into diagonal wave, ended at ${prevElev.toFixed(1)}°`);
  }
});

test("Edge-Peek 2: shoulder-body mesh cure (kb>=0.062, kw>=0.135, rRoot>=0.115, 3-pass masked weight smooth), FLIP===0 across all edge-peek & desktop modes, non-pinched proximal socket, topDip>=-0.005, and lift-only shader guards", () => {
  // 1. Sub-voxel blend width kb >= 0.062 everywhere & root radius >= 0.115 with zSquash = 1.0
  for (let y = -0.50; y <= 0.60; y += 0.05) {
    assert.ok(evalCapybaraBodyBlendK(y) >= 0.062 - 1e-9, `evalCapybaraBodyBlendK(${y.toFixed(2)}) < 0.062`);
  }
  const rootY = evalCapybaraArmSDF(BIND_SHOULDER.R.x, BIND_SHOULDER.R.y + 0.115, BIND_SHOULDER.R.z, 1);
  const rootZ = evalCapybaraArmSDF(BIND_SHOULDER.R.x, BIND_SHOULDER.R.y, BIND_SHOULDER.R.z + 0.115, 1);
  assert.ok(rootY <= 0.001 && rootZ <= 0.001, `root arm radius must be >= 0.115 with zSquash=1 (dY=${rootY.toFixed(4)}, dZ=${rootZ.toFixed(4)})`);

  // 2. Skinning weight boundary invariants (center === 0, wrist === 1)
  let maxCenterW = 0;
  let minWristW = 1;
  for (let i = 0; i < BODY_MESH.vCount; i++) {
    const x = BODY_MESH.pos[i * 3];
    if (Math.abs(x) <= 0.12) maxCenterW = Math.max(maxCenterW, BODY_MESH.wSide.L[i], BODY_MESH.wSide.R[i]);
    if (x >= 0.78) minWristW = Math.min(minWristW, BODY_MESH.wSide.R[i]);
  }
  assert.equal(maxCenterW, 0, "torso center skinning weight must stay strictly 0.000");
  assert.equal(minWristW, 1, "wrist/forearm skinning weight must stay strictly 1.000");

  // 3. computeCapybaraEdgeShoulderPivot invariants
  for (const side of ["L", "R"]) {
    const pDesk = computeCapybaraEdgeShoulderPivot({ side, sideSign: -1, epAmt: 0, waveAmt: 1 });
    assert.equal(pDesk.distanceTo(BIND_SHOULDER[side]), 0, `${side}: desktop epAmt=0 must keep BIND_SHOULDER`);
    const pSteady = computeCapybaraEdgeShoulderPivot({ side, sideSign: -1, epAmt: 1, waveAmt: 0 });
    assert.equal(pSteady.distanceTo(BIND_SHOULDER[side]), 0, `${side}: steady waveAmt=0 must keep BIND_SHOULDER`);
    const pCheer = computeCapybaraEdgeShoulderPivot({ side, sideSign: -1, epAmt: 1, waveAmt: 1, cheer: 1 });
    assert.equal(pCheer.distanceTo(BIND_SHOULDER[side]), 0, `${side}: cheer=1 must suppress edge pivot lift`);
    const pCover = computeCapybaraEdgeShoulderPivot({ side, sideSign: -1, epAmt: 1, waveAmt: 1, cover: 1 });
    assert.equal(pCover.distanceTo(BIND_SHOULDER[side]), 0, `${side}: cover=1 must suppress edge pivot lift`);
  }
  const pWallL = computeCapybaraEdgeShoulderPivot({ side: "L", sideSign: -1, epAmt: 1, waveAmt: 1 });
  const pWallR = computeCapybaraEdgeShoulderPivot({ side: "R", sideSign: 1, epAmt: 1, waveAmt: 1 });
  assert.equal(pWallL.distanceTo(BIND_SHOULDER.L), 0, "left wall arm must keep BIND_SHOULDER");
  assert.equal(pWallR.distanceTo(BIND_SHOULDER.R), 0, "right wall arm must keep BIND_SHOULDER");
  const pWaveR = computeCapybaraEdgeShoulderPivot({ side: "R", sideSign: -1, epAmt: 1, waveAmt: 1 });
  const pWaveL = computeCapybaraEdgeShoulderPivot({ side: "L", sideSign: 1, epAmt: 1, waveAmt: 1 });
  assert.ok(pWaveR.y > BIND_SHOULDER.R.y && pWaveR.x > BIND_SHOULDER.R.x && pWaveR.z >= BIND_SHOULDER.R.z, "outer wave pivot lift must be positive up/out/forward");
  assert.equal(pWaveR.x + pWaveL.x, 0, "wave shoulder pivot X must be exact L/R mirror");
  assert.equal(pWaveR.y - pWaveL.y, 0, "wave shoulder pivot Y must be exact L/R mirror");
  assert.equal(pWaveR.z - pWaveL.z, 0, "wave shoulder pivot Z must be exact L/R mirror");

  // 4. Full 4816-vertex Surface Nets mesh FLIP === 0, single-edge stretch, proximal non-pinch & topDip across ALL 6 edge-peek states
  const cam = createStageCamera();
  for (const peekSide of ["left", "right"]) {
    const wallSide = peekSide === "left" ? "L" : "R";
    for (const { name, state, tList } of EDGE_PEEK_STATES) {
      const isWave = name === "hover" || name === "edge_wave";
      const ep = settleEdgePeek(cam, peekSide, state, tList[0]);
      const { upper, waistPivot, head } = buildEdgePeekHierarchy(ep);
      for (const side of ["L", "R"]) {
        const res = evaluateEdgeArm({ side, ep, t: tList[0], upper, waistPivot, head, camera: cam });
        const m = auditDeformedShoulderMesh(side, res.shoulderPivot, res.armUp, res.sy);
        assert.equal(m.flips, 0, `${peekSide}/${name} arm=${side}: expected FLIP=0, got ${m.flips}`);
        assert.ok(m.topDip >= -0.005, `${peekSide}/${name} arm=${side}: topDip=${m.topDip.toFixed(4)} < -0.005`);
        if (side !== wallSide && isWave) {
          assert.ok(m.maxEdgeStretch <= 2.80, `${peekSide}/${name}: single-edge stretch=${m.maxEdgeStretch.toFixed(2)}x > 2.80x`);
          assert.ok(m.H10 >= m.H30, `${peekSide}/${name}: proximal height pinched H(0.10)=${m.H10.toFixed(3)} < H(0.30)=${m.H30.toFixed(3)}`);
          assert.ok(m.Dz10 >= m.Dz30, `${peekSide}/${name}: proximal depth pinched Dz(0.10)=${m.Dz10.toFixed(3)} < Dz(0.30)=${m.Dz30.toFixed(3)}`);
        }
      }
    }
  }

  // 5. Desktop 5 modes FLIP === 0 & REF 0B stretch <= 2.60x & liftW === 0 on daily poses
  const desktopModes = [
    ["desk_idle", "R", BIND_SHOULDER.R, new Vector3(0.684, 0.470, 0.17), 1.06, false],
    ["desk_mouse", "L", MOUSE_SHOULDER.L, new Vector3(-0.78, 0.56, 0.42), 1.12, false],
    ["desk_type", "R", TYPE_SHOULDER.R, new Vector3(0.68, 0.84, 0.52), 1.10, false],
    ["desk_cheer", "R", CHEER_SHOULDER.R, new Vector3(0.84, 1.88, 0.12), 1.38, true],
    ["REF 0B aiWave", "R", BIND_SHOULDER.R, new Vector3(0.944, 1.576, 0.16), 1.06, true],
  ];
  for (const [mName, side, piv, goal, maxSt, isRaised] of desktopModes) {
    const tipT = goal.clone().sub(TORSO_POS).applyQuaternion(TORSO_INV_QUAT);
    const armUp = tipT.clone().sub(piv);
    const dist = armUp.length();
    armUp.divideScalar(dist || 1);
    const sy = Math.min(Math.max(0.84, (dist - L.handTipOffset) / L.bindArmSeg), maxSt);
    const m = auditDeformedShoulderMesh(side, piv, armUp, sy);
    assert.equal(m.flips, 0, `desktop ${mName}: expected FLIP=0, got ${m.flips}`);
    assert.ok(m.topDip >= -0.005, `desktop ${mName}: topDip=${m.topDip.toFixed(4)} < -0.005`);
    if (!isRaised) {
      assert.equal(m.liftW, 0, `desktop daily ${mName}: pinchComp liftW must be strictly 0.000`);
    }
    if (mName === "REF 0B aiWave") {
      assert.ok(m.maxEdgeStretch <= 2.60, `REF 0B single-edge stretch=${m.maxEdgeStretch.toFixed(2)}x > 2.60x`);
      assert.ok(m.H10 >= m.H30 && m.Dz10 >= m.Dz30, `REF 0B proximal socket pinched`);
    }
  }

  // 6. Verify production source gates
  const src = fs.readFileSync(CAPY_SRC_PATH, "utf8");
  assert.equal(/armPivCurr\.y\s*-=\s*0\.14\s*\*\s*peek/.test(src), false, "legacy low-shoulder y hack must stay removed");
  assert.equal(/armPivCurr\.z\s*\+=\s*0\.12\s*\*\s*peek/.test(src), false, "legacy low-shoulder z hack must stay removed");
  assert.equal(/mix\(\s*1\.06\s*,\s*1\.36\s*,\s*ep\.amt\s*\)/.test(src), false, "legacy 1.36x stretch must stay removed");
  assert.equal(/computeCapybaraEdgeWaveWristRoll|waveWristRollRad/.test(src), false, "axial wrist-roll hack must stay completely removed");
  assert.ok(/p\.relaxedGrp\.rotation\.y\s*=\s*0\s*;/.test(src), "p.relaxedGrp.rotation.y must be hard-zeroed (wristRoll === 0)");
  assert.ok(/const\s+kw\s*=\s*Math\.max\(\s*kb\s*,\s*0\.135\s*\)\s*;/.test(src), "skinning weight width must be decoupled via Math.max(kb, 0.135)");
  assert.ok(/float\s+liftW\s*=\s*smoothstep\(\s*0\.0\s*,\s*0\.45\s*,\s*armDir\.y\s*\)\s*;/.test(src), "pinchComp must be strictly gated by liftW (0 when armDir.y <= 0)");
  assert.ok(/float\s+pinchComp\s*=\s*1\.0\s*\+/.test(src), "deformArm must apply gentle raised-arm pinchComp");
  assert.ok(/proxL\s*=[\s\S]{0,160}\(1\.0\s*-\s*liftL\)/.test(src), "lifted-arm vArmProx seam fade must stay active");
  assert.ok(/varying\s+float\s+vArmLift\s*;/.test(src), "shader must declare varying float vArmLift");
  assert.ok(/float\s+armpitFold\s*=[\s\S]{0,220}vArmLift/.test(src), "fragment shader armpitFold must fade with vArmLift");
});

test("Edge-Peek 3: exact left/right mirror symmetry (diff === 0 at t=0), popPeekTemporarily continuity, theme-kit backward-compat, and aiWaiting guard", () => {
  const cam = createStageCamera();

  for (const { name, state } of EDGE_PEEK_STATES) {
    const epL = settleEdgePeek(cam, "left", state, 0);
    const epR = settleEdgePeek(cam, "right", state, 0);
    const hL = buildEdgePeekHierarchy(epL);
    const hR = buildEdgePeekHierarchy(epR);

    const leftWall = evaluateEdgeArm({ side: "L", ep: epL, t: 0, ...hL, camera: cam });
    const rightWall = evaluateEdgeArm({ side: "R", ep: epR, t: 0, ...hR, camera: cam });
    const leftOuter = evaluateEdgeArm({ side: "R", ep: epL, t: 0, ...hL, camera: cam });
    const rightOuter = evaluateEdgeArm({ side: "L", ep: epR, t: 0, ...hR, camera: cam });

    for (const [label, a, b] of [
      ["wall", leftWall, rightWall],
      ["outer", leftOuter, rightOuter],
    ]) {
      assert.ok(Math.abs(a.rotFromBind - b.rotFromBind) < 1e-6, `${name}/${label}: rotFromBind mirror mismatch`);
      assert.ok(Math.abs(a.fwdDeg - b.fwdDeg) < 1e-6, `${name}/${label}: fwdDeg mirror mismatch`);
      assert.ok(Math.abs(a.outComp - b.outComp) < 1e-6, `${name}/${label}: outComp mirror mismatch`);
      assert.ok(Math.abs(a.sy - b.sy) < 1e-6, `${name}/${label}: sy mirror mismatch`);
      assert.ok(Math.abs(a.armRatio - b.armRatio) < 1e-6, `${name}/${label}: armRatio mirror mismatch`);
      assert.ok(Math.abs(a.minSDF - b.minSDF) < 1e-6, `${name}/${label}: minSDF mirror mismatch`);
      assert.ok(Math.abs(a.worldElevDeg - b.worldElevDeg) < 1e-6, `${name}/${label}: worldElevDeg mirror mismatch`);
      assert.ok(
        Math.abs(a.minHeadClearance - b.minHeadClearance) < 1e-6,
        `${name}/${label}: minHeadClearance mirror mismatch (${a.minHeadClearance.toFixed(6)} vs ${b.minHeadClearance.toFixed(6)})`,
      );
      assert.ok(Math.abs(a.peekGoal.x + b.peekGoal.x) < 1e-6, `${name}/${label}: peekGoal.x not mirrored`);
      assert.ok(Math.abs(a.peekGoal.y - b.peekGoal.y) < 1e-6, `${name}/${label}: peekGoal.y not mirrored`);
      assert.ok(Math.abs(a.peekGoal.z - b.peekGoal.z) < 1e-6, `${name}/${label}: peekGoal.z not mirrored`);
      assert.ok(Math.abs(a.shoulderPivot.x + b.shoulderPivot.x) < 1e-6, `${name}/${label}: shoulderPivot.x not mirrored`);
      assert.ok(Math.abs(a.shoulderPivot.y - b.shoulderPivot.y) < 1e-6, `${name}/${label}: shoulderPivot.y not mirrored`);
      assert.ok(Math.abs(a.shoulderPivot.z - b.shoulderPivot.z) < 1e-6, `${name}/${label}: shoulderPivot.z not mirrored`);
    }
  }

  // Backward compatibility: omitting followLean/waveAmpX/waveAmpY matches explicit legacy defaults bit-for-bit for other skins
  const legacyDefault = createEdgePeekController({ camera: cam, petZ: -0.22, petScale: 0.96, shortArmGrip: true });
  const legacyExplicit = createEdgePeekController({
    camera: cam,
    petZ: -0.22,
    petScale: 0.96,
    shortArmGrip: true,
    followLean: false,
    waveAmpX: 0.10,
    waveAmpY: 0.06,
  });
  let epDef;
  let epExp;
  for (let i = 0; i < 120; i++) {
    epDef = legacyDefault.update({ peekSide: "left", peekHover: true }, 0.016, 1500 + i * 16);
    epExp = legacyExplicit.update({ peekSide: "left", peekHover: true }, 0.016, 1500 + i * 16);
  }
  const hDef = buildEdgePeekHierarchy(epDef);
  const hExp = buildEdgePeekHierarchy(epExp);
  const gDef = epDef.getPawTarget("R", hDef.upper, SHOULDER_UPPER.R, new Vector3());
  const gExp = epExp.getPawTarget("R", hExp.upper, SHOULDER_UPPER.R, new Vector3());
  assert.equal(gDef.distanceTo(gExp), 0, "default createEdgePeekController options must remain bit-identical for other skins");

  // popPeekTemporarily (show: false -> true) continuity
  const ctrl = createEdgePeekController({ camera: cam, ...CAPY_EDGE_PEEK_CONFIG });
  let ep;
  for (let i = 0; i < 120; i++) {
    ep = ctrl.update({ peekSide: "right", showKeyboard: false }, 0.016, 2000 + i * 16);
  }
  const beforeStretchCap = mix(1.06, L.mouseArmMaxStretch, ep.amt);
  const popEp = ctrl.update({ peekSide: null, showKeyboard: true }, 0.016, 2000 + 120 * 16);
  const afterStretchCap = mix(1.06, L.mouseArmMaxStretch, popEp.amt);
  assert.ok(Math.abs(afterStretchCap - beforeStretchCap) < 0.01, "popPeekTemporarily must not jump stretch cap");

  // Guard aiWaiting (S.waveAmt) from hijacking right wall-side arm during edge-peek (!show && ep.amt > 0.02)
  assert.equal(shouldApplyCapybaraAiWave({ side: "R", show: false, epAmt: 1.0, waveAmt: 0.95 }), false);
  assert.equal(shouldApplyCapybaraAiWave({ side: "R", show: false, epAmt: 0.05, waveAmt: 0.8 }), false);
  assert.equal(shouldApplyCapybaraAiWave({ side: "L", show: true, epAmt: 0, waveAmt: 1.0 }), false);
  assert.equal(shouldApplyCapybaraAiWave({ side: "R", show: true, epAmt: 0, waveAmt: 0.8 }), true);
  assert.equal(shouldApplyCapybaraAiWave({ side: "R", show: true, epAmt: 0.95, waveAmt: 0.8 }), true);
  assert.equal(shouldApplyCapybaraAiWave({ side: "R", show: false, epAmt: 0.01, waveAmt: 0.8 }), true);
});

test("Edge-Peek 4: desktop multi-monitor extreme cursor coordinates keep short-arm proportion, rotFromBind <= 55°, zero vArmLift & pinchComp===1 across all daily poses, upright posture, and 1440x900 0-reversal gaze", () => {
  const viewW = 280;
  const viewH = 260;

  const extremeCoords = [
    { x: -1920, y: -1080 },
    { x: -1920, y: 1080 },
    { x: -960, y: 0 },
    { x: 0, y: 0 },
    { x: 140, y: 130 },
    { x: 1440, y: 900 },
    { x: 2560, y: 1440 },
    { x: 3840, y: -1080 },
    { x: 3840, y: 2160 },
  ];

  for (const pointer of extremeCoords) {
    const follow = computeCapybaraFollowTargets({
      pointer,
      viewW,
      viewH,
      epAmt: 0,
      torsoFree: 1,
      followBodyAmt: 1,
    });
    const dirX = follow.followX;
    const dirY = Math.tanh(follow.pdy * 0.55);
    const body = computeCapybaraMousingBodyTargets({ dirX, dirY, mouseAmt: 1, followAmt: 1, sleepE: 0 });

    assert.equal(body.squatAmt, 0);
    assert.equal(body.waistBend, 0);
    assert.equal(body.pelvisPitch, 0);
    assert.equal(body.rootDrop, 0);

    const pet = new Group();
    pet.position.set(body.shiftX, body.rootDrop, L.petZ + body.shiftZ);
    pet.scale.setScalar(L.petScale);
    const upper = new Group();
    upper.rotation.y = dirX * CAPY_FOLLOW_PARAMS.upperYawMax;
    pet.add(upper);
    const torso = new Group();
    torso.position.copy(TORSO_POS);
    torso.rotation.set(L.torsoTiltX + body.pelvisPitch, dirX * CAPY_FOLLOW_PARAMS.pelvisYawMax, -dirX * 0.014);
    upper.add(torso);
    const waistPivot = new Group();
    waistPivot.position.copy(WAIST_PIV);
    waistPivot.quaternion.setFromEuler(
      new Euler(body.waistBend, dirX * CAPY_FOLLOW_PARAMS.waistYawMax, -dirX * 0.010, "YXZ"),
    );
    torso.add(waistPivot);
    pet.updateMatrixWorld(true);

    for (const click of [0, 1]) {
      const tipUpper = computeCapybaraMouseGestureGoal({ dirX, dirY, mouseClickAmt: click, breath: 0 }, new Vector3());
      const tipTorso = tipUpper.clone();
      upper.localToWorld(tipTorso);
      waistPivot.worldToLocal(tipTorso).add(WAIST_PIV);

      const armUp = tipTorso.clone().sub(BIND_SHOULDER.L);
      const dist = armUp.length();
      armUp.divideScalar(dist || 1);
      const rotFromBind = Math.acos(clamp(BIND_DIR.L.dot(armUp), -1, 1)) * RAD2DEG;
      const targetStretch = Math.max(0.84, (dist - L.handTipOffset) / L.bindArmSeg);
      const sy = Math.min(targetStretch, L.mouseArmMaxStretch);
      const armRatio = (L.bindArmSeg * sy + L.palmCenterOffset) / L.restArmLength;

      assert.ok(armRatio >= 0.95 && armRatio <= 1.06, `desktop mousing armRatio=${armRatio.toFixed(4)} outside [0.95, 1.06]`);
      assert.ok(rotFromBind <= 55.0, `desktop mousing rotFromBind=${rotFromBind.toFixed(2)}° > 55°`);
      assert.ok(armUp.y <= -0.15, `desktop mousing armUp.y=${armUp.y.toFixed(3)} > -0.15 (would trigger vArmLift/pinchComp)`);
    }
  }

  for (const [label, pt] of [
    ["REST.L", new Vector3(-0.678, 0.462, 0.16)],
    ["REST.R", new Vector3(0.678, 0.462, 0.16)],
    ["DESK_IDLE.L", new Vector3(-0.684, 0.470, 0.17)],
    ["DESK_IDLE.R", new Vector3(0.684, 0.470, 0.17)],
    ["HOVER.L", new Vector3(-0.68, 0.84, 0.52)],
    ["HOVER.R", new Vector3(0.68, 0.84, 0.52)],
  ]) {
    const side = label.endsWith(".L") ? "L" : "R";
    const tipTorso = pt.clone().sub(TORSO_POS).applyQuaternion(TORSO_INV_QUAT);
    const armUp = tipTorso.sub(BIND_SHOULDER[side]).normalize();
    const vArmLift = smooth(-0.15, 0.25, armUp.y);
    const pinchLiftW = smooth(0.0, 0.45, armUp.y);
    assert.equal(vArmLift, 0, `${label}: desktop daily pose must keep vArmLift === 0 (armUp.y=${armUp.y.toFixed(3)})`);
    assert.equal(pinchLiftW, 0, `${label}: desktop daily pose must keep pinchComp === 1.0 (armUp.y=${armUp.y.toFixed(3)})`);
  }

  let reversals = 0;
  for (const winX of [20, 580, 1140]) {
    let prevYaw = -Infinity;
    let prevGaze = -Infinity;
    for (let x = 0; x <= 1440; x += 15) {
      const res = computeCapybaraFollowTargets({
        pointer: { x: x - winX, y: 745 - 640 },
        screenPtr: { x: (x / 1440) * 2 - 1, y: (745 / 900) * 2 - 1 },
        viewW,
        viewH,
        epAmt: 0,
      });
      if (res.totalHeadYaw < prevYaw || res.gazeX < prevGaze) reversals++;
      prevYaw = res.totalHeadYaw;
      prevGaze = res.gazeX;
    }
  }
  assert.equal(reversals, 0, "1440x900 full-screen gaze sweep must have 0 reversals");
});
