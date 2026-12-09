// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Euler, Group, Matrix4, Quaternion, Vector3 } from "../src/vendor/three.module.js";
import { shouldActivateAiThinking } from "../src/pet/theme-kit.js";
import {
  CAPY_AI_THINKING_CONFIG,
  CAPY_DESK_LAYOUT,
  computeCapybaraAiThinkingPose,
  evalCapybaraArmSDF,
  evalCapybaraBodyBlendK,
  evalCapybaraHeadPoint,
  evalCapybaraTorsoSDF,
} from "../src/pet/live3d-capybara.js";
import { classifyBlueprintDirtyFlags, renderBlueprintSnapshot } from "../src/pet/live3d-custom.js";
import { normalizePetBlueprint } from "../src/pet/pet-blueprint.js";
import { PURR_MODULATION_HZ, createSfxEngine } from "../src/sfx.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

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
const TORSO_POS = new Vector3(L.torsoPos.x, L.torsoPos.y, L.torsoPos.z);
const TORSO_INV_QUAT = new Quaternion().setFromEuler(new Euler(-L.torsoTiltX, 0, 0));
const WAIST_PIV = new Vector3(0, L.waistPivotY, L.waistPivotZ);
const HEAD_IN_WAIST = new Vector3(0, 1.620, 0.02).sub(TORSO_POS).applyQuaternion(TORSO_INV_QUAT).sub(WAIST_PIV);
const BIND_DIR_LEN = Math.hypot(0.920, -0.390, 0.030);
const BIND_DIR_R = new Vector3(0.920 / BIND_DIR_LEN, -0.390 / BIND_DIR_LEN, 0.030 / BIND_DIR_LEN);
const BIND_SHOULDER_R = new Vector3(-L.bindShoulderL.x, L.bindShoulderL.y, L.bindShoulderL.z);
const DESK_IDLE_R = new Vector3(-L.deskIdleL.x, L.deskIdleL.y, L.deskIdleL.z);

// Exact 3D head+cheek+snout cloud from production evalCapybaraHeadPoint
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
  return (k0 * (k0 - 1)) / Math.hypot(ex / rx, ey / ry, ez / rz);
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
  return sminPoly(dMain, dThumb, mix(0.024, 0.004, smooth(0.060, 0.098, y)));
}

const HAND_SURF_R = [];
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
          HAND_SURF_R.push(new Vector3(x - (gx * f) / g2, y - (gy * f) / g2, -(z - (gz * f) / g2)));
        }
      }
    }
  }
}

function buildUpperBodyMeshR() {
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
    for (let iy = 0; iy <= ny; iy++) {
      for (let ix = 0; ix <= nx; ix++) {
        field[iz * strideZ + iy * strideY + ix] = evalBodySDF(minX + ix * stepX, minY + iy * stepY, minZ + iz * stepZ);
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
  const emitQuad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, a, d, c);
    else index.push(a, b, c, a, c, d);
  };
  for (let iz = 1; iz < nz; iz++) {
    for (let iy = 1; iy < ny; iy++) {
      for (let ix = 1; ix < nx; ix++) {
        const f0 = field[iz * strideZ + iy * strideY + ix] < 0;
        if (f0 !== (field[iz * strideZ + iy * strideY + (ix + 1)] < 0)) emitQuad(cidx(ix, iy - 1, iz - 1), cidx(ix, iy, iz - 1), cidx(ix, iy, iz), cidx(ix, iy - 1, iz), !f0);
        if (f0 !== (field[iz * strideZ + (iy + 1) * strideY + ix] < 0)) emitQuad(cidx(ix - 1, iy, iz - 1), cidx(ix - 1, iy, iz), cidx(ix, iy, iz), cidx(ix, iy, iz - 1), !f0);
        if (f0 !== (field[(iz + 1) * strideZ + iy * strideY + ix] < 0)) emitQuad(cidx(ix - 1, iy - 1, iz), cidx(ix, iy - 1, iz), cidx(ix, iy, iz), cidx(ix - 1, iy, iz), !f0);
      }
    }
  }
  const vCount = verts.length / 3;
  const pos = new Float32Array(verts);
  const nbrs = Array.from({ length: vCount }, () => []);
  const link = (u, v) => {
    if (!nbrs[u].includes(v)) nbrs[u].push(v);
    if (!nbrs[v].includes(u)) nbrs[v].push(u);
  };
  for (let t = 0; t < index.length; t += 3) {
    link(index[t], index[t + 1]);
    link(index[t + 1], index[t + 2]);
    link(index[t + 2], index[t]);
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
      for (const k of nb) {
        ax += pos[k * 3];
        ay += pos[k * 3 + 1];
        az += pos[k * 3 + 2];
      }
      nextPos[i * 3] = mix(pos[i * 3], ax / nb.length, 0.35);
      nextPos[i * 3 + 1] = mix(pos[i * 3 + 1], ay / nb.length, 0.35);
      nextPos[i * 3 + 2] = mix(pos[i * 3 + 2], az / nb.length, 0.35);
    }
    pos.set(nextPos);
  }
  const eps = 0.002;
  for (let s = 0; s < 2; s++) {
    for (let i = 0; i < vCount; i++) {
      const o = i * 3;
      const x = pos[o], y = pos[o + 1], z = pos[o + 2];
      const f = evalBodySDF(x, y, z);
      const gx = (evalBodySDF(x + eps, y, z) - evalBodySDF(x - eps, y, z)) / (2 * eps);
      const gy = (evalBodySDF(x, y + eps, z) - evalBodySDF(x, y - eps, z)) / (2 * eps);
      const gz = (evalBodySDF(x, y, z + eps) - evalBodySDF(x, y, z - eps)) / (2 * eps);
      const g2 = gx * gx + gy * gy + gz * gz;
      if (g2 > 1e-8) {
        const d = clamp(f / g2, -0.03, 0.03);
        pos[o] -= gx * d;
        pos[o + 1] -= gy * d;
        pos[o + 2] -= gz * d;
      }
    }
  }
  const nor = new Float32Array(vCount * 3);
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
    const kw = Math.max(evalCapybaraBodyBlendK(y), 0.135);
    const hR = clamp(0.5 + (0.5 * (dt - evalCapybaraArmSDF(x, y, z, 1))) / kw, 0, 1);
    const keep = 1 - 0.85 * smooth(L.bindShoulderL.y - 0.04, L.bindShoulderL.y + 0.14, y) * smooth(0.66, 0.40, Math.abs(x));
    wR[i] = hR * hR * (3 - 2 * hR) * smooth(0.12, 0.34, x) * keep;
  }
  const tmpWR = new Float32Array(vCount);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < vCount; i++) {
      const nb = nbrs[i];
      const m = smooth(0.34, 0.42, Math.abs(pos[i * 3])) * (1 - smooth(0.68, 0.78, Math.abs(pos[i * 3])));
      if (!nb.length || m <= 1e-5) {
        tmpWR[i] = wR[i];
        continue;
      }
      let sR = 0;
      for (const k of nb) sR += wR[k];
      tmpWR[i] = mix(wR[i], sR / nb.length, 0.5 * m);
    }
    wR.set(tmpWR);
  }
  return { vCount, pos, nor, index, wR };
}

const BODY_MESH_R = buildUpperBodyMeshR();
const Q_ID = new Quaternion();

function auditShoulderFlipsR(pivCurr, armUp, sy) {
  const { vCount, pos, nor, index, wR } = BODY_MESH_R;
  const qArm = new Quaternion().setFromUnitVectors(BIND_DIR_R, armUp);
  if (qArm.w < 0) qArm.set(-qArm.x, -qArm.y, -qArm.z, -qArm.w);
  const sx = mix(1, 1.1, smooth(1.02, 1.32, sy));
  const liftW = smooth(0, 0.45, armUp.y);
  const defP = new Float32Array(vCount * 3);
  const defN = new Float32Array(vCount * 3);
  const vT = new Vector3(), nT = new Vector3(), qv = new Quaternion();
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const w = wR[i];
    if (w <= 1e-4) {
      defP[o] = pos[o]; defP[o + 1] = pos[o + 1]; defP[o + 2] = pos[o + 2];
      defN[o] = nor[o]; defN[o + 1] = nor[o + 1]; defN[o + 2] = nor[o + 2];
      continue;
    }
    const syW = mix(1, sy, smooth(0.3, 0.92, w));
    const sock = Math.sin(clamp((w - 0.1) / 0.8, 0, 1) * Math.PI);
    const sxW = mix(1, sx, smooth(0.3, 0.92, w)) * (1 + 0.12 * liftW * sock);
    const rx = pos[o] - BIND_SHOULDER_R.x;
    const ry = pos[o + 1] - BIND_SHOULDER_R.y;
    const rz = pos[o + 2] - BIND_SHOULDER_R.z;
    const proj = rx * BIND_DIR_R.x + ry * BIND_DIR_R.y + rz * BIND_DIR_R.z;
    const ax = BIND_DIR_R.x * proj, ay = BIND_DIR_R.y * proj, az = BIND_DIR_R.z * proj;
    const aScale = proj > 0 ? syW : 1;
    qv.copy(Q_ID).slerp(qArm, w);
    vT.set(ax * aScale + (rx - ax) * sxW, ay * aScale + (ry - ay) * sxW, az * aScale + (rz - az) * sxW).applyQuaternion(qv);
    defP[o] = mix(BIND_SHOULDER_R.x, pivCurr.x, w) + vT.x;
    defP[o + 1] = mix(BIND_SHOULDER_R.y, pivCurr.y, w) + vT.y + 0.012 * liftW * sock * smooth(-0.02, 0.08, ry - ay);
    defP[o + 2] = mix(BIND_SHOULDER_R.z, pivCurr.z, w) + vT.z;
    nT.set(nor[o], nor[o + 1], nor[o + 2]).applyQuaternion(qv).normalize();
    defN[o] = nT.x; defN[o + 1] = nT.y; defN[o + 2] = nT.z;
  }
  let flips = 0;
  const e1 = new Vector3(), e2 = new Vector3(), cr = new Vector3(), avgN = new Vector3();
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    if (wR[a] < 0.01 && wR[b] < 0.01 && wR[c] < 0.01) continue;
    e1.set(defP[b * 3] - defP[a * 3], defP[b * 3 + 1] - defP[a * 3 + 1], defP[b * 3 + 2] - defP[a * 3 + 2]);
    e2.set(defP[c * 3] - defP[a * 3], defP[c * 3 + 1] - defP[a * 3 + 1], defP[c * 3 + 2] - defP[a * 3 + 2]);
    cr.crossVectors(e1, e2);
    avgN.set(defN[a * 3] + defN[b * 3] + defN[c * 3], defN[a * 3 + 1] + defN[b * 3 + 1] + defN[c * 3 + 1], defN[a * 3 + 2] + defN[b * 3 + 2] + defN[c * 3 + 2]);
    if (cr.dot(avgN) < 0) flips++;
  }
  const topY = [];
  for (let x = 0.52; x <= 0.84; x += 0.04) {
    let mY = -Infinity;
    for (let i = 0; i < vCount; i++) if (Math.abs(defP[i * 3] - x) <= 0.025 && defP[i * 3 + 1] > mY) mY = defP[i * 3 + 1];
    topY.push(mY);
  }
  let topDip = 0;
  for (let k = 1; k < topY.length - 1; k++) {
    const rim = Math.min(Math.max(...topY.slice(0, k)), Math.max(...topY.slice(k + 1)));
    if (topY[k] < rim) topDip = Math.min(topDip, topY[k] - rim);
  }
  return { flips, topDip };
}

test("Capybara Lulu aiThinking pose enforces headPen === 0, torsoPen === 0, FLIP === 0, zero wrist twist, and positive cheek clearance across full animation & transitions", () => {
  let totalHeadPen = 0;
  let totalTorsoPen = 0;
  let totalHandTorsoPen = 0;
  let totalFlips = 0;
  let worstHeadClearance = Infinity;
  let worstTopDip = 0;

  const evalStep = (w, t, breath) => {
    const pose = computeCapybaraAiThinkingPose({ t, breath, aiThinkAmt: w });
    assert.equal(pose.wristRoll, 0);
    assert.equal(pose.wristPitch, 0);

    const pet = new Group();
    pet.position.set(0, 0, -0.78);
    pet.scale.setScalar(1.10);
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
    head.rotation.set(mix(-0.04, pose.headNod, w) - L.torsoTiltX, mix(0, pose.headTurn, w), mix(0, pose.headTilt, w));
    waistPivot.add(head);
    pet.updateMatrixWorld(true);

    const goal = DESK_IDLE_R.clone().lerp(pose.pawR, w);
    goal.x += pose.arcOutX;
    const tipTorso = goal.clone();
    upper.localToWorld(tipTorso);
    waistPivot.worldToLocal(tipTorso).add(WAIST_PIV);

    const shPiv = pose.shoulderR;
    const armUp = tipTorso.clone().sub(shPiv);
    const dist = armUp.length();
    armUp.divideScalar(dist || 1);
    const sy = Math.min(Math.max(0.84, (dist - 0.132) / L.bindArmSeg), CAPY_AI_THINKING_CONFIG.maxStretch);
    const sx = mix(1, 1.1, smooth(1.02, 1.32, sy));
    const armLen = L.bindArmSeg * sy + L.palmCenterOffset;

    for (let f = 0.15; f <= 1.001; f += 0.05) {
      const pt = shPiv.clone().addScaledVector(armUp, armLen * f);
      if (evalCapybaraTorsoSDF(pt.x, pt.y, pt.z) < 0) totalTorsoPen++;
    }

    const fwdAmt = smooth(0.35, 0.68, armUp.z) * smooth(0.48, -0.05, armUp.y);
    const armRef = new Vector3(0, -1 * fwdAmt, -1 * (1 - fwdAmt)).normalize();
    const armSide = new Vector3().crossVectors(armUp, armRef);
    if (armSide.lengthSq() < 1e-5) armSide.set(1, 0, 0);
    else armSide.normalize();
    const armFwd = new Vector3().crossVectors(armSide, armUp).normalize();

    const pNode = new Group();
    pNode.position.copy(shPiv).sub(WAIST_PIV);
    pNode.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(armSide, armUp, armFwd));
    pNode.scale.set(sx, sy, sx);
    const wm = new Group();
    wm.position.set(0, L.bindArmSeg, 0);
    wm.scale.set(1, sx / sy, 1);
    pNode.add(wm);
    const wj = new Group();
    wm.add(wj);
    const rg = new Group();
    wj.add(rg);
    waistPivot.add(pNode);
    waistPivot.updateMatrixWorld(true);

    const tmpW = new Vector3();
    for (const pt of HAND_SURF_R) {
      tmpW.copy(pt);
      rg.localToWorld(tmpW);
      if (w >= 0.3) {
        const tmpT = tmpW.clone();
        waistPivot.worldToLocal(tmpT).add(WAIST_PIV);
        if (evalCapybaraTorsoSDF(tmpT.x, tmpT.y, tmpT.z) < -0.004) totalHandTorsoPen++;
      }
      head.worldToLocal(tmpW);
      const cl = evalHeadSignedClearance(tmpW);
      if (cl < 0) totalHeadPen++;
      if (cl < worstHeadClearance) worstHeadClearance = cl;
    }
    const rArm = 0.115 * sx;
    for (const frac of [0.55, 0.78, 1.0]) {
      const center = shPiv.clone().addScaledVector(armUp, L.bindArmSeg * sy * frac);
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        tmpW.copy(center)
          .addScaledVector(armSide, Math.cos(a) * rArm)
          .addScaledVector(armFwd, Math.sin(a) * rArm)
          .sub(WAIST_PIV);
        waistPivot.localToWorld(tmpW);
        head.worldToLocal(tmpW);
        const cl = evalHeadSignedClearance(tmpW);
        if (cl < 0) totalHeadPen++;
        if (cl < worstHeadClearance) worstHeadClearance = cl;
      }
    }
    const { flips, topDip } = auditShoulderFlipsR(shPiv, armUp, sy);
    totalFlips += flips;
    if (topDip < worstTopDip) worstTopDip = topDip;
  };

  // Sweep steady-state breathing & head sway
  for (const t of [0, 1728, 3456, 5184, 6912, 8640]) {
    for (const breath of [-1, 0, 1]) {
      evalStep(1, t, breath);
    }
  }
  // Sweep 10-step lift/return transition
  for (let i = 0; i <= 10; i++) {
    evalStep(i / 10, 1500, 0);
  }

  assert.equal(totalHeadPen, 0, `expected headPen === 0, got ${totalHeadPen}`);
  assert.equal(totalTorsoPen, 0, `expected torsoPen === 0, got ${totalTorsoPen}`);
  assert.equal(totalHandTorsoPen, 0, `expected handTorsoPen === 0, got ${totalHandTorsoPen}`);
  assert.equal(totalFlips, 0, `expected FLIP === 0, got ${totalFlips}`);
  assert.ok(worstHeadClearance >= 0.020, `expected cheek clearance >= 0.020, got ${worstHeadClearance}`);
  assert.ok(worstTopDip >= -0.005, `expected topDip >= -0.005, got ${worstTopDip}`);
  console.log(
    `[aiThinking gate] headPen=${totalHeadPen} torsoPen=${totalTorsoPen} handTorsoPen=${totalHandTorsoPen} FLIP=${totalFlips} minHeadClearance=${worstHeadClearance.toFixed(4)} worstTopDip=${worstTopDip.toFixed(4)}`,
  );
});

test("P1 visual fixes: dimo/cat chin-rest paws stay out of the eye band, custom paw tucks into cheek-front safe zone, think bubble anchors & opacity floor locked", () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

  // ── 迪莫：托腮右爪完全退出眼区（右眼下缘 ≈ 1.40），收在下颌/颊侧下方安全位
  const dimo = read("src/pet/live3d-dimo.js");
  const dGoal = dimo.match(
    /S\.aiThinkAmt > 0\.003[\s\S]{0,260}?goal\.set\(\s*([\d.]+)\s*,\s*([\d.]+)\s*\+\s*Math\.sin\(t \/ 1500\) \* ([\d.]+)\s*,\s*([\d.]+)\s*\)/,
  );
  assert.ok(dGoal, "dimo aiThinking right-paw goal not found");
  const [dgx, dgy, dgAmp, dgz] = dGoal.slice(1).map(Number);
  const DIMO_HEAD_Y = 1.61;
  const dimoEyeBottomY = DIMO_HEAD_Y - 0.015 - 0.194; // eye patch cy=-0.015, half-height 0.194 (head-local)
  assert.ok(
    dgy + dgAmp < dimoEyeBottomY - 0.08,
    `dimo think paw top ${(dgy + dgAmp).toFixed(3)} must stay below eye band ${dimoEyeBottomY.toFixed(3)}`,
  );
  assert.ok(dgy - dgAmp >= 0.80, `dimo think paw y ${dgy} must hover at chin height, not drop to keyboard`);
  assert.ok(dgx >= 0.50 && dgx <= 0.78, `dimo think paw x ${dgx} out of cheek-side safe range [0.50, 0.78]`);
  assert.ok(dgz >= 0.80, `dimo think paw z ${dgz} must stay in front of the muzzle`);

  // 迪莫思考泡锚点：避开高翘蓝色星尾（尾尖 x≈1.26-1.48, y≈1.44），升到头上方纯背景净空区
  const dFx = dimo.match(/thinkAmt: dimoThinkFx,\s*offsetX: ([\d.]+),\s*offsetY: ([\d.]+),/);
  assert.ok(dFx, "dimoThinkFx anchor not found");
  assert.ok(Number(dFx[1]) <= 0.72, `dimo think bubble offsetX ${dFx[1]} must stay left of the star tail`);
  assert.ok(Number(dFx[2]) >= 0.68, `dimo think bubble offsetY ${dFx[2]} must lift bubble into clear background`);

  // ── 工坊自创宠：右爪内收抬升至下颊侧前方（内收、高于围巾、零穿脸）
  const custom = read("src/pet/live3d-custom.js");
  const cThink = custom.match(
    /const thinkX = headAnchors\.rx \* ([\d.]+) \+ ([\d.]+) \* bodyScale;\s*const thinkY = head\.position\.y - headAnchors\.topY \* ([\d.]+) \+ Math\.sin\(S\.phase \* 0\.7\) \* ([\d.]+);\s*const thinkZ = head\.position\.z \+ headAnchors\.frontZ \* ([\d.]+) \+ ([\d.]+) \* bodyScale;/,
  );
  assert.ok(cThink, "custom aiThinking paw formula not found");
  const [xMul, xAdd, yMul, yAmp, zMul, zAdd] = cThink.slice(1).map(Number);
  assert.ok(xMul >= 0.50 && xMul <= 0.75, `custom thinkX tuck ${xMul} out of [0.50, 0.75]`);
  assert.ok(yMul >= 0.15 && yMul <= 0.42, `custom thinkY under-cheek offset ${yMul} out of [0.15, 0.42]`);
  assert.ok(zMul >= 0.78 && zMul <= 0.95, `custom thinkZ front offset ${zMul} out of [0.78, 0.95]`);

  // 代表性预设数值核验：shiba(chubby hs=1.04 bs=1.0 ch=1.08) 与 sakura-bunny(tall hs=1.0 bs=0.96 ch=1.04)
  const PRESETS_3D = [
    { name: "shiba", headR: [0.76, 0.64, 0.64], bodyR1: 0.96, hs: 1.04, bs: 1.0, ch: 1.08 },
    { name: "sakura-bunny", headR: [0.68, 0.62, 0.58], bodyR1: 1.04, hs: 1.0, bs: 0.96, ch: 1.04 },
  ];
  for (const p of PRESETS_3D) {
    const rx = p.headR[0] * p.hs * (0.9 + p.ch * 0.1);
    const topY = p.headR[1] * p.hs;
    const frontZ = p.headR[2] * p.hs * (0.9 + p.ch * 0.1);
    const headY = 0.6 + p.bodyR1 * p.bs * 1.48;
    const px = rx * xMul + xAdd * p.bs;
    const py = headY - topY * yMul;
    const pz = 0.14 + frontZ * zMul + zAdd * p.bs;
    assert.ok(px < rx * 0.88 && px > rx * 0.45, `${p.name} thinkX ${px.toFixed(3)} must sit inside cheek silhouette`);
    assert.ok(py > headY - topY * 0.45 && py < headY - topY * 0.15,
      `${p.name} thinkY ${py.toFixed(3)} must rest at lower-cheek front (headY=${headY.toFixed(3)})`);
    assert.ok(pz > 0.14 + frontZ * 0.96, `${p.name} thinkZ ${pz.toFixed(3)} must stay ahead of the muzzle`);
    const scarfBand = headY - topY * 0.86; // 围巾位于颈环 ≈ 头底上方一点
    assert.ok(py - yAmp > scarfBand, `${p.name} thinkY ${(py - yAmp).toFixed(3)} must stay above scarf band ${scarfBand.toFixed(3)}`);
  }

  // ── 小黑猫：白袜右爪托颌（y ≈ 1.70），不遮下颌五官
  const cat = read("src/pet/live3d-cat.js");
  const cGoal = cat.match(
    /S\.aiThinkAmt > 0\.02[\s\S]{0,260}?actGoal\.set\(\s*([\d.]+)\s*,\s*([\d.]+)\s*\+\s*Math\.sin\(t \/ 1500\) \* ([\d.]+)\s*,\s*([\d.]+)\s*\)/,
  );
  assert.ok(cGoal, "cat aiThinking right-paw goal not found");
  const [cgx, cgy, cgAmp, cgz] = cGoal.slice(1).map(Number);
  const CAT_CHIN_Y = 2.27 - 0.57; // HEAD_Y - HEAD_R[1]
  assert.ok(cgy >= CAT_CHIN_Y - 0.15 && cgy <= CAT_CHIN_Y + 0.15,
    `cat think paw y ${cgy} must cradle the jaw near chin ${CAT_CHIN_Y.toFixed(2)}`);
  assert.ok(cgx >= 0.45 && cgx <= 0.72, `cat think paw x ${cgx} out of cheek-side safe range`);
  assert.ok(cgz >= 0.80, `cat think paw z ${cgz} must stay in front of the muzzle`);
  assert.ok(cgAmp <= 0.03, `cat think paw breathing amp ${cgAmp} too large`);

  // ── 思考泡浅底可见度：暖色深描边 + 思考态基础透明度下限
  const kit = read("src/pet/theme-kit.js");
  const tWeight = kit.match(/bubbleWeight = dreaming \? zzzVal : thinkVal \* ([\d.]+)/);
  const tFloor = kit.match(/bubbleFloor = dreaming \? 0 : thinkVal \* ([\d.]+)/);
  assert.ok(tWeight && Number(tWeight[1]) >= 0.85, `think bubble weight ${tWeight?.[1]} must be >= 0.85`);
  assert.ok(tFloor && Number(tFloor[1]) >= 0.25 && Number(tFloor[1]) <= 0.5,
    `think bubble opacity floor ${tFloor?.[1]} out of [0.25, 0.5]`);
  assert.ok(/multiplyScalar\(0\.[4-7]\d?\)/.test(kit), "bubble texture must deepen tint for the warm rim on light wallpapers");

  // ── 水豚：注释坐标与实值完全一致
  const capy = read("src/pet/live3d-capybara.js");
  const capyNote = capy.match(/托腮位 \(([\d.]+), ([\d.]+), ([\d.]+)\)/);
  assert.ok(capyNote, "capybara aiThinking comment must record the paw coordinate");
  assert.equal(CAPY_AI_THINKING_CONFIG.pawR.x, Number(capyNote[1]), "comment pawR.x drifted from real value");
  assert.equal(CAPY_AI_THINKING_CONFIG.pawR.y, Number(capyNote[2]), "comment pawR.y drifted from real value");
  assert.equal(CAPY_AI_THINKING_CONFIG.pawR.z, Number(capyNote[3]), "comment pawR.z drifted from real value");
});

test("shouldActivateAiThinking enforces priority interrupts and all 8 pet engines integrate aiThinking", () => {
  assert.equal(shouldActivateAiThinking({ ai: { workingCount: 1 } }), true);
  assert.equal(shouldActivateAiThinking({ ai: { workingCount: 0 } }), false);
  assert.equal(shouldActivateAiThinking({ ai: null }), false);

  const blockers = [
    "asleep",
    "typing",
    "mousing",
    "petting",
    "grabbed",
    "shielding",
    "peeking",
    "aiWaiting",
    "aiCelebrating",
    "extraBlock",
  ];
  for (const b of blockers) {
    assert.equal(
      shouldActivateAiThinking({ ai: { workingCount: 2 }, [b]: true }),
      false,
      `aiThinking must immediately yield when ${b} is true`,
    );
  }

  const petFiles = [
    "src/pet/live3d-capybara.js",
    "src/pet/live3d-dimo.js",
    "src/pet/live3d-cat.js",
    "src/pet/live3d-doll.js",
    "src/pet/live3d-usagi.js",
    "src/pet/live3d-hellokitty.js",
    "src/pet/live3d-rilakkuma.js",
    "src/pet/live3d-custom.js",
  ];
  for (const rel of petFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(src.includes("shouldActivateAiThinking"), `${rel} must import/call shouldActivateAiThinking`);
    assert.ok(src.includes("aiThinkAmt"), `${rel} must track smooth aiThinkAmt`);
  }
});

test("live3d-custom dirty-flag classifier separates color-only, part-only, and skeleton rebuilds, and exposes renderBlueprintSnapshot", () => {
  const base = normalizePetBlueprint({ basePreset: "shiba" });

  // Color-only change: zero geometry rebuild!
  const recolor = normalizePetBlueprint({
    ...base,
    colors: { ...base.colors, secondary: "#fef3c7", cheek: "#fb7185" },
  });
  const dColor = classifyBlueprintDirtyFlags(base, recolor);
  assert.equal(dColor.full, false);
  assert.equal(dColor.materials, true);
  assert.equal(dColor.ears, false);
  assert.equal(dColor.face, false);
  assert.equal(dColor.tail, false);
  assert.equal(dColor.outfit, false);
  assert.equal(dColor.accessory, false);
  assert.equal(dColor.blocks, false);

  // Accessory-only change: rebuilds only accessory/theme, not full skeleton
  const swapAcc = normalizePetBlueprint({
    ...base,
    parts: { ...base.parts, accessory: "beret" },
  });
  const dAcc = classifyBlueprintDirtyFlags(base, swapAcc);
  assert.equal(dAcc.full, false);
  assert.equal(dAcc.accessory, true);
  assert.equal(dAcc.theme, true);
  assert.equal(dAcc.ears, false);
  assert.equal(dAcc.face, false);
  assert.equal(dAcc.tail, false);

  // Body scale change: triggers full skeleton rebuild
  const rescale = normalizePetBlueprint({
    ...base,
    body: { ...base.body, headScale: 1.15 },
  });
  const dSkel = classifyBlueprintDirtyFlags(base, rescale);
  assert.equal(dSkel.full, true);

  // renderBlueprintSnapshot is exported and fails cleanly without browser DOM
  assert.equal(typeof renderBlueprintSnapshot, "function");
  assert.throws(() => renderBlueprintSnapshot(base), /browser DOM/i);
});

test("sfx.js synthesizes 24.5Hz AM low-passed purr with fade-in/fade-out, cleans up on mute, and degrades safely without AudioContext", () => {
  assert.equal(PURR_MODULATION_HZ, 24.5);

  // 1. Safe degradation when AudioContext is absent (Node / headless)
  const prevAudioCtx = globalThis.AudioContext;
  const prevWebkitCtx = globalThis.webkitAudioContext;
  delete globalThis.AudioContext;
  delete globalThis.webkitAudioContext;
  try {
    const headlessSfx = createSfxEngine();
    headlessSfx.setEnabled(true);
    assert.equal(headlessSfx.startPurr(), false);
    assert.equal(headlessSfx.isPurrActive(), false);
    headlessSfx.playPet();
    headlessSfx.stopPurr({ immediate: true });
    headlessSfx.setEnabled(false);
  } finally {
    if (prevAudioCtx !== undefined) globalThis.AudioContext = prevAudioCtx;
    if (prevWebkitCtx !== undefined) globalThis.webkitAudioContext = prevWebkitCtx;
  }

  // 2. Full mock Web Audio graph verification
  const createdOscs = [];
  const createdFilters = [];
  const createdGains = [];
  class MockParam {
    constructor(val = 0) {
      this.value = val;
      this.events = [];
    }
    setValueAtTime(v, t) { this.value = v; this.events.push(["set", v, t]); }
    linearRampToValueAtTime(v, t) { this.value = v; this.events.push(["lin", v, t]); }
    exponentialRampToValueAtTime(v, t) { this.value = v; this.events.push(["exp", v, t]); }
    cancelScheduledValues(t) { this.events.push(["cancel", t]); }
  }
  class MockAudioContext {
    constructor() {
      this.currentTime = 1.0;
      this.sampleRate = 48000;
      this.state = "running";
      this.destination = { kind: "dest" };
    }
    createGain() {
      const node = {
        gain: new MockParam(1),
        connectedTo: [],
        disconnected: false,
        connect(t) { this.connectedTo.push(t); },
        disconnect() { this.disconnected = true; },
      };
      createdGains.push(node);
      return node;
    }
    createOscillator() {
      const node = {
        type: "sine",
        frequency: new MockParam(440),
        startedAt: null,
        stoppedAt: null,
        disconnected: false,
        connect() {},
        disconnect() { this.disconnected = true; },
        start(t) { this.startedAt = t; },
        stop(t) { this.stoppedAt = t; },
      };
      createdOscs.push(node);
      return node;
    }
    createBiquadFilter() {
      const node = {
        type: "lowpass",
        frequency: new MockParam(350),
        Q: new MockParam(1),
        disconnected: false,
        connect() {},
        disconnect() { this.disconnected = true; },
      };
      createdFilters.push(node);
      return node;
    }
    createBuffer(ch, len) {
      const arr = new Float32Array(len);
      return { getChannelData: () => arr };
    }
    resume() { return Promise.resolve(); }
  }

  globalThis.AudioContext = MockAudioContext;
  try {
    const sfx = createSfxEngine();
    // Disabled by default: startPurr must not start audio
    assert.equal(sfx.startPurr(), false);
    assert.equal(createdOscs.length, 0);

    sfx.setEnabled(true);
    assert.equal(sfx.setPurrActive(true), true);
    assert.equal(sfx.isPurrActive(), true);

    // Verify 24.5Hz LFO oscillator & warm low-pass filter
    const lfo = createdOscs.find((o) => Math.abs(o.frequency.value - 24.5) < 1e-6);
    assert.ok(lfo, "must create 24.5Hz AM modulation oscillator");
    assert.ok(createdFilters.some((f) => f.type === "lowpass" && f.frequency.value <= 160), "must use warm lowpass filter");

    // Verify fade-in envelope on output gain
    const envGain = createdGains.find((g) => g.gain.events.some((e) => e[0] === "lin" && e[1] > 0.1));
    assert.ok(envGain, "must ramp gain smoothly on startPurr");

    // Verify setEnabled(false) stops purr smoothly
    sfx.setEnabled(false);
    assert.equal(sfx.isPurrActive(), false);
    assert.ok(lfo.stoppedAt !== null && lfo.stoppedAt > 1.0, "must schedule smooth fade-out stop on mute");

    // Verify playPet includes 24.5Hz purr tail when enabled
    createdOscs.length = 0;
    sfx.setEnabled(true);
    sfx.playPet();
    const petPurrLfo = createdOscs.find((o) => Math.abs(o.frequency.value - 24.5) < 1e-6);
    assert.ok(petPurrLfo, "playPet should include warm 24.5Hz purr tail");
    assert.ok(petPurrLfo.stoppedAt > 1.3, "playPet purr tail should auto-stop cleanly");
    sfx.stopPurr({ immediate: true });
  } finally {
    if (prevAudioCtx !== undefined) globalThis.AudioContext = prevAudioCtx;
    else delete globalThis.AudioContext;
    if (prevWebkitCtx !== undefined) globalThis.webkitAudioContext = prevWebkitCtx;
  }
});
