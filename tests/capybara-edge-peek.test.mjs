// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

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
  computeCapybaraEdgeWaveWristRoll,
  computeCapybaraFollowTargets,
  computeCapybaraMouseGestureGoal,
  computeCapybaraMousingBodyTargets,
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

// Precompute exact 3D head+cheek+snout surface cloud from production evalCapybaraHeadPoint
const HEAD_SURF_PTS = [];
for (let iy = 0; iy <= 32; iy++) {
  const phi = (iy / 32) * Math.PI;
  const sy = Math.cos(phi);
  const sr = Math.sin(phi);
  for (let ix = 0; ix < 48; ix++) {
    const th = (ix / 48) * Math.PI * 2;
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
  head.rotation.set(BASE_HEAD_PITCH + ep.headNod - L.torsoTiltX, ep.headTurn, ep.headTilt);
  waistPivot.add(head);

  pet.updateMatrixWorld(true);
  return { pet, upper, torso, waistPivot, head };
}

function evaluateEdgeArm({ side, ep, upper, waistPivot, head, camera }) {
  const peekGoal = new Vector3();
  ep.getPawTarget(side, upper, SHOULDER_UPPER[side], peekGoal);

  const tipWorld = peekGoal.clone();
  upper.localToWorld(tipWorld);
  const tipTorso = tipWorld.clone();
  waistPivot.worldToLocal(tipTorso).add(WAIST_PIV);

  // Shoulder pivot stays strictly locked to BIND_SHOULDER (no low-shoulder offset)
  const shoulderPivot = BIND_SHOULDER[side].clone();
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

  let minSDF = Infinity;
  let torsoPen = 0;
  for (let frac = 0.15; frac <= 1.0001; frac += 0.05) {
    const pt = shoulderPivot.clone().addScaledVector(armUp, armLength * frac);
    const sdf = evalCapybaraTorsoSDF(pt.x, pt.y, pt.z);
    if (sdf < minSDF) minSDF = sdf;
    if (sdf < 0) torsoPen++;
  }

  // Exact hand rig transform matching poseArm + Candidate W1 axial wrist roll
  const fwdAmt = smooth(0.35, 0.68, armUp.z) * smooth(0.48, -0.05, armUp.y);
  const armRef = new Vector3(0, zSign * fwdAmt, zSign * (1 - fwdAmt)).normalize();
  const armSide = new Vector3().crossVectors(armUp, armRef);
  if (armSide.lengthSq() < 1e-5) armSide.set(sSign, 0, 0);
  else armSide.normalize();
  const armFwd = new Vector3().crossVectors(armSide, armUp).normalize();
  const pivotQ = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(armSide, armUp, armFwd));
  const wristRoll = computeCapybaraEdgeWaveWristRoll({
    side,
    show: false,
    epAmt: ep.amt,
    waveAmt: ep.waveAmt,
    sideSign: ep.sideSign,
  });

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
  relaxedGrp.rotation.y = wristRoll;
  wristJoint.add(relaxedGrp);
  waistPivot.add(pivotNode);
  waistPivot.updateMatrixWorld(true);

  // Exact 3D head+cheek+snout clearance check across sculpted paw surface & forearm cylinder surface
  let headPen = 0;
  let minHeadClearance = Infinity;
  if (head) {
    const surfPts = side === "L" ? HAND_SURF_L : HAND_SURF_R;
    const tmpW = new Vector3();
    for (let i = 0; i < surfPts.length; i++) {
      tmpW.copy(surfPts[i]);
      relaxedGrp.localToWorld(tmpW);
      head.worldToLocal(tmpW);
      const cl = evalHeadSignedClearance(tmpW);
      if (cl < 0) headPen++;
      if (cl < minHeadClearance) minHeadClearance = cl;
      // Also verify paw surface does not penetrate torso
      const tmpT = surfPts[i].clone();
      relaxedGrp.localToWorld(tmpT);
      waistPivot.worldToLocal(tmpT).add(WAIST_PIV);
      if (evalCapybaraTorsoSDF(tmpT.x, tmpT.y, tmpT.z) < -0.004) torsoPen++;
    }
    // Check outer forearm surface ring samples (frac 0.55..1.00, r = 0.114 * sx)
    const rArm = 0.114 * sx;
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
  }
  waistPivot.remove(pivotNode);

  const shWorld = shoulderPivot.clone().sub(WAIST_PIV);
  waistPivot.localToWorld(shWorld);
  const palmWorld = shoulderPivot.clone().addScaledVector(armUp, armLength).sub(WAIST_PIV);
  waistPivot.localToWorld(palmWorld);
  const worldDir = palmWorld.clone().sub(shWorld).normalize();
  const worldElevDeg = Math.atan2(worldDir.y, Math.abs(worldDir.x)) * RAD2DEG;

  const localThumbDir = new Vector3(-0.110, 0, side === "L" ? 0.068 : -0.068).normalize();
  localThumbDir.applyAxisAngle(new Vector3(0, 1, 0), wristRoll);
  const waistWorldQ = waistPivot.getWorldQuaternion(new Quaternion());
  const thumbWorldDir = localThumbDir.clone().applyQuaternion(pivotQ).applyQuaternion(waistWorldQ).normalize();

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
    headPen,
    minHeadClearance,
    worldElevDeg,
    wristRoll,
    thumbWorldDir,
    screenArmLenPx,
  };
}

const T_PEAK = Math.round(2 * Math.PI * 10 * 85);
const T_MID = Math.round((2 * Math.PI * 10 + Math.PI / 2) * 85);
const T_TROUGH = Math.round((2 * Math.PI * 10 + Math.PI) * 85);

const EDGE_PEEK_STATES = [
  { name: "steady", state: {}, tList: [T_PEAK, T_TROUGH] },
  { name: "hover", state: { peekHover: true }, tList: [T_PEAK, T_MID, T_TROUGH] },
  { name: "spy_lean", state: { peekActDebug: { kind: "spy_lean", u: 0.5 } }, tList: [T_PEAK] },
  { name: "shy_duck", state: { peekActDebug: { kind: "shy_duck", u: 0.5 } }, tList: [T_PEAK] },
  { name: "edge_wave", state: { peekActDebug: { kind: "edge_wave", u: 0.5 } }, tList: [T_PEAK, T_MID, T_TROUGH] },
  { name: "edge_tap", state: { peekActDebug: { kind: "edge_tap", u: 0.25 } }, tList: [T_PEAK] },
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

test("Edge-Peek 1: Candidate W1 enforces 0 head/cheek/snout collision (clearance >= +0.045), 0 torso collision, palm-forward non-folded wave, and clean 12-step steady->hover transition", () => {
  assert.equal(CAPY_EDGE_PEEK_CONFIG.shortArmGrip, true, "shortArmGrip must be enabled for Capybara Lulu");
  assert.equal(CAPY_EDGE_PEEK_CONFIG.followLean, true, "followLean must be enabled for Capybara Lulu");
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
          const res = evaluateEdgeArm({ side, ep, upper, waistPivot, head, camera: cam });
          // Hard 3D head+cheek+snout & torso clearance gates across ALL states & arms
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
            `${peekSide}/${name} t=${tEnd} arm=${side}: ${res.torsoPen} arm/paw samples penetrated torso (minSDF=${res.minSDF.toFixed(4)})`,
          );
          assert.ok(
            res.minSDF >= 0.04,
            `${peekSide}/${name} t=${tEnd} arm=${side}: minTorsoSDF=${res.minSDF.toFixed(4)} < 0.04`,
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
              Math.abs(res.peekGoal.x) >= 0.35,
              `${peekSide}/${name} t=${tEnd}: wall paw (${side}) |x|=${Math.abs(res.peekGoal.x).toFixed(4)} < 0.35`,
            );
            assert.ok(
              res.rotFromBind <= 30.0,
              `${peekSide}/${name} t=${tEnd}: wall arm rotFromBind=${res.rotFromBind.toFixed(2)}° > 30°`,
            );
            assert.ok(
              res.fwdDeg <= 28.0,
              `${peekSide}/${name} t=${tEnd}: wall arm fwdDeg=${res.fwdDeg.toFixed(2)}° > 28°`,
            );
            assert.ok(
              res.outComp >= 0.70,
              `${peekSide}/${name} t=${tEnd}: wall arm outComp=${res.outComp.toFixed(3)} < 0.70`,
            );
            assert.equal(res.wristRoll, 0, `${peekSide}/${name}: wall arm must never receive wave wrist roll`);
          } else {
            assert.ok(
              res.fwdDeg <= 24.0,
              `${peekSide}/${name} t=${tEnd}: outer arm fwdDeg=${res.fwdDeg.toFixed(2)}° > 24°`,
            );
            assert.ok(
              res.screenArmLenPx >= 36.0,
              `${peekSide}/${name} t=${tEnd}: outer arm projected screenArmLenPx=${res.screenArmLenPx.toFixed(1)}px < 36px`,
            );
            if (isWave) {
              assert.ok(
                res.rotFromBind <= 60.0,
                `${peekSide}/${name} t=${tEnd}: wave arm rotFromBind=${res.rotFromBind.toFixed(2)}° > 60°`,
              );
              assert.ok(
                res.outComp >= 0.78,
                `${peekSide}/${name} t=${tEnd}: wave arm outComp=${res.outComp.toFixed(3)} < 0.78`,
              );
              assert.ok(
                res.armUp.z >= -0.05 && res.fwdDeg <= 18.0,
                `${peekSide}/${name} t=${tEnd}: wave arm z=${res.armUp.z.toFixed(3)} / fwdDeg=${res.fwdDeg.toFixed(2)}° out of bounds`,
              );
              // Candidate W1 palm-forward / thumb-upward check: zero downward-folded wrist!
              assert.ok(
                res.thumbWorldDir.y >= 0.50,
                `${peekSide}/${name} t=${tEnd}: rolled thumb must point upward (thumbY >= 0.50), got y=${res.thumbWorldDir.y.toFixed(3)}`,
              );
              assert.ok(
                res.thumbWorldDir.z >= 0.15,
                `${peekSide}/${name} t=${tEnd}: rolled palm/thumb must stay front-facing toward viewer, got z=${res.thumbWorldDir.z.toFixed(3)}`,
              );
            } else {
              assert.ok(
                res.rotFromBind <= 30.0,
                `${peekSide}/${name} t=${tEnd}: resting outer arm rotFromBind=${res.rotFromBind.toFixed(2)}° > 30°`,
              );
              assert.ok(
                res.outComp >= 0.70,
                `${peekSide}/${name} t=${tEnd}: resting outer arm outComp=${res.outComp.toFixed(3)} < 0.70`,
              );
            }
          }
        }
      }
    }

    // 12-step steady -> hover transition continuity (0 head clip, 0 torso clip, smooth wristRoll)
    const outSide = peekSide === "left" ? "R" : "L";
    const ctrl = createEdgePeekController({ camera: cam, ...CAPY_EDGE_PEEK_CONFIG });
    let ep;
    for (let i = 0; i < 120; i++) {
      ep = ctrl.update({ peekSide, peekHover: false }, 0.016, 1000 + i * 16);
    }
    let prevAbsRoll = 0;
    for (let step = 1; step <= 12; step++) {
      ep = ctrl.update({ peekSide, peekHover: true }, 0.032, 3000 + step * 32);
      const { upper, waistPivot, head } = buildEdgePeekHierarchy(ep);
      const res = evaluateEdgeArm({ side: outSide, ep, upper, waistPivot, head, camera: cam });
      assert.equal(res.headPen, 0, `${peekSide} steady->hover step ${step}: head penetration detected`);
      assert.ok(
        res.minHeadClearance >= 0.045,
        `${peekSide} steady->hover step ${step}: minHeadClearance=${res.minHeadClearance.toFixed(4)} < 0.045`,
      );
      assert.equal(res.torsoPen, 0, `${peekSide} steady->hover step ${step}: torso penetration detected`);
      assert.ok(
        res.minSDF >= 0.04,
        `${peekSide} steady->hover step ${step}: minTorsoSDF=${res.minSDF.toFixed(4)} < 0.04`,
      );
      const absRoll = Math.abs(res.wristRoll);
      assert.ok(
        absRoll >= prevAbsRoll - 1e-6,
        `${peekSide} steady->hover step ${step}: wristRoll reversed (${prevAbsRoll.toFixed(3)} -> ${absRoll.toFixed(3)})`,
      );
      assert.ok(
        absRoll - prevAbsRoll < 0.75,
        `${peekSide} steady->hover step ${step}: wristRoll snapped too abruptly (+${(absRoll - prevAbsRoll).toFixed(3)} rad)`,
      );
      prevAbsRoll = absRoll;
      assert.ok(
        res.fwdDeg <= 24.0,
        `${peekSide} steady->hover step ${step}: outer arm fwdDeg=${res.fwdDeg.toFixed(2)}° > 24°`,
      );
      assert.ok(
        res.screenArmLenPx >= 36.0,
        `${peekSide} steady->hover step ${step}: outer arm screenArmLenPx=${res.screenArmLenPx.toFixed(1)}px < 36px`,
      );
    }
    assert.ok(prevAbsRoll > 2.1, `${peekSide} steady->hover should converge near full Candidate W1 roll, got ${prevAbsRoll.toFixed(3)}`);
  }
});

test("Edge-Peek 2: short-arm proportions stay <= 1.06x, shoulder stays locked to BIND_SHOULDER, and shader armpitFold fades via vArmLift", () => {
  const cam = createStageCamera();

  for (const peekSide of ["left", "right"]) {
    for (const { name, state, tList } of EDGE_PEEK_STATES) {
      const ep = settleEdgePeek(cam, peekSide, state, tList[0]);
      const { upper, waistPivot, head } = buildEdgePeekHierarchy(ep);
      for (const side of ["L", "R"]) {
        const res = evaluateEdgeArm({ side, ep, upper, waistPivot, head, camera: cam });
        assert.ok(
          res.armRatio >= 0.95 && res.armRatio <= 1.06,
          `${peekSide}/${name} arm=${side}: armRatio=${res.armRatio.toFixed(4)} outside [0.95, 1.06]`,
        );
        assert.ok(
          res.sy <= L.mouseArmMaxStretch + 1e-9,
          `${peekSide}/${name} arm=${side}: sy=${res.sy.toFixed(4)} exceeded mouseArmMaxStretch (${L.mouseArmMaxStretch})`,
        );
        assert.equal(res.shoulderPivot.distanceTo(BIND_SHOULDER[side]), 0, "shoulder pivot must stay locked to BIND_SHOULDER");
      }
    }
  }

  // Verify production source gates
  const src = fs.readFileSync(CAPY_SRC_PATH, "utf8");
  assert.equal(/armPivCurr\.y\s*-=\s*0\.14\s*\*\s*peek/.test(src), false, "legacy low-shoulder y hack must stay removed");
  assert.equal(/armPivCurr\.z\s*\+=\s*0\.12\s*\*\s*peek/.test(src), false, "legacy low-shoulder z hack must stay removed");
  assert.equal(/mix\(\s*1\.06\s*,\s*1\.36\s*,\s*ep\.amt\s*\)/.test(src), false, "legacy 1.36x stretch must stay removed");
  assert.equal(CAPY_EDGE_PEEK_CONFIG.followLean, true, "CAPY_EDGE_PEEK_CONFIG.followLean must be true");
  assert.ok(/varying\s+float\s+vArmLift\s*;/.test(src), "shader must declare varying float vArmLift");
  assert.ok(/float\s+armpitFold\s*=[\s\S]{0,220}vArmLift/.test(src), "fragment shader armpitFold must fade with vArmLift");
});

test("Edge-Peek 3: left/right mirror symmetry (incl. 3D head clearance & wristRoll), popPeekTemporarily continuity, followLean backward-compat, and aiWaiting / desktop roll guards", () => {
  const cam = createStageCamera();

  for (const { name, state, tList } of EDGE_PEEK_STATES) {
    const tEnd = tList[0];
    const epL = settleEdgePeek(cam, "left", state, tEnd);
    const epR = settleEdgePeek(cam, "right", state, tEnd);
    const hL = buildEdgePeekHierarchy(epL);
    const hR = buildEdgePeekHierarchy(epR);

    const leftWall = evaluateEdgeArm({ side: "L", ep: epL, ...hL, camera: cam });
    const rightWall = evaluateEdgeArm({ side: "R", ep: epR, ...hR, camera: cam });
    const leftOuter = evaluateEdgeArm({ side: "R", ep: epL, ...hL, camera: cam });
    const rightOuter = evaluateEdgeArm({ side: "L", ep: epR, ...hR, camera: cam });

    for (const [label, a, b] of [
      ["wall", leftWall, rightWall],
      ["outer", leftOuter, rightOuter],
    ]) {
      assert.ok(Math.abs(a.rotFromBind - b.rotFromBind) < 1e-4, `${name}/${label}: rotFromBind mismatch`);
      assert.ok(Math.abs(a.fwdDeg - b.fwdDeg) < 1e-4, `${name}/${label}: fwdDeg mismatch`);
      assert.ok(Math.abs(a.outComp - b.outComp) < 1e-4, `${name}/${label}: outComp mismatch`);
      assert.ok(Math.abs(a.sy - b.sy) < 1e-5, `${name}/${label}: sy mismatch`);
      assert.ok(Math.abs(a.armRatio - b.armRatio) < 1e-5, `${name}/${label}: armRatio mismatch`);
      assert.ok(Math.abs(a.minSDF - b.minSDF) < 1e-4, `${name}/${label}: minSDF mismatch`);
      assert.ok(
        Math.abs(a.minHeadClearance - b.minHeadClearance) < 0.03,
        `${name}/${label}: minHeadClearance mismatch (${a.minHeadClearance.toFixed(4)} vs ${b.minHeadClearance.toFixed(4)})`,
      );
      assert.ok(Math.abs(a.peekGoal.x + b.peekGoal.x) < 1e-4, `${name}/${label}: peekGoal.x not mirrored`);
      assert.ok(Math.abs(a.wristRoll + b.wristRoll) < 1e-6, `${name}/${label}: wristRoll not exact opposite-sign mirror`);
      assert.ok(
        Math.abs(a.thumbWorldDir.y - b.thumbWorldDir.y) < 1e-4 && Math.abs(a.thumbWorldDir.x + b.thumbWorldDir.x) < 1e-4,
        `${name}/${label}: thumbWorldDir not mirrored`,
      );
    }
  }

  // Backward compatibility: omitting followLean/waveAmpX/waveAmpY matches explicit legacy defaults bit-for-bit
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

  // Desktop mode MUST strictly have 0 edge-wave axial wrist roll across all desktop states
  for (const side of ["L", "R"]) {
    assert.equal(computeCapybaraEdgeWaveWristRoll({ side, show: true, epAmt: 0, waveAmt: 0 }), 0);
    assert.equal(computeCapybaraEdgeWaveWristRoll({ side, show: true, epAmt: 1, waveAmt: 1, sideSign: -1 }), 0);
    assert.equal(computeCapybaraEdgeWaveWristRoll({ side, show: false, epAmt: 0, waveAmt: 1, sideSign: -1 }), 0);
    assert.equal(computeCapybaraEdgeWaveWristRoll({ side, show: false, epAmt: 1, waveAmt: 1, sideSign: -1, cover: 1 }), 0);
    assert.equal(computeCapybaraEdgeWaveWristRoll({ side, show: false, epAmt: 1, waveAmt: 1, sideSign: -1, cheer: 1 }), 0);
    assert.equal(computeCapybaraEdgeWaveWristRoll({ side, show: false, epAmt: 1, waveAmt: 1, sideSign: -1, grab: 1 }), 0);
  }

  // Guard aiWaiting (S.waveAmt) from hijacking right wall-side arm during edge-peek (!show && ep.amt > 0.02)
  assert.equal(shouldApplyCapybaraAiWave({ side: "R", show: false, epAmt: 1.0, waveAmt: 0.95 }), false);
  assert.equal(shouldApplyCapybaraAiWave({ side: "R", show: false, epAmt: 0.05, waveAmt: 0.8 }), false);
  assert.equal(shouldApplyCapybaraAiWave({ side: "L", show: true, epAmt: 0, waveAmt: 1.0 }), false);
  assert.equal(shouldApplyCapybaraAiWave({ side: "R", show: true, epAmt: 0, waveAmt: 0.8 }), true);
  assert.equal(shouldApplyCapybaraAiWave({ side: "R", show: true, epAmt: 0.95, waveAmt: 0.8 }), true);
  assert.equal(shouldApplyCapybaraAiWave({ side: "R", show: false, epAmt: 0.01, waveAmt: 0.8 }), true);
});

test("Edge-Peek 4: desktop multi-monitor extreme cursor coordinates keep short-arm proportion, rotFromBind <= 55°, zero armpit lift-fade, zero edge roll, upright posture, and 1440x900 0-reversal gaze", () => {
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
      assert.ok(armUp.y <= -0.15, `desktop mousing armUp.y=${armUp.y.toFixed(3)} > -0.15 (would trigger vArmLift)`);
      assert.equal(computeCapybaraEdgeWaveWristRoll({ side: "L", show: true, epAmt: 0, waveAmt: 0 }), 0);
    }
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
