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

const L = CAPY_DESK_LAYOUT;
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
const WAIST_PIV = new Vector3(0, L.waistPivotY, L.waistPivotZ);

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
  torso.position.set(L.torsoPos.x, L.torsoPos.y, L.torsoPos.z);
  torso.rotation.set(L.torsoTiltX, 0, 0);
  upper.add(torso);

  const waistPivot = new Group();
  waistPivot.position.copy(WAIST_PIV);
  torso.add(waistPivot);

  pet.updateMatrixWorld(true);
  return { pet, upper, torso, waistPivot };
}

function evaluateEdgeArm({ side, ep, upper, waistPivot, camera }) {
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
  const armLength = L.bindArmSeg * sy + L.palmCenterOffset;
  const armRatio = armLength / L.restArmLength;

  let minSDF = Infinity;
  for (let frac = 0.15; frac <= 1.0001; frac += 0.05) {
    const pt = shoulderPivot.clone().addScaledVector(armUp, armLength * frac);
    const sdf = evalCapybaraTorsoSDF(pt.x, pt.y, pt.z);
    if (sdf < minSDF) minSDF = sdf;
  }

  const shWorld = shoulderPivot.clone().sub(WAIST_PIV);
  waistPivot.localToWorld(shWorld);
  const palmWorld = shoulderPivot.clone().addScaledVector(armUp, armLength).sub(WAIST_PIV);
  waistPivot.localToWorld(palmWorld);
  const worldDir = palmWorld.clone().sub(shWorld).normalize();
  const worldElevDeg = Math.atan2(worldDir.y, Math.abs(worldDir.x)) * RAD2DEG;

  // Evaluate world orientation of sculpted thumb/hook vector after Candidate D axial wrist roll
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
  // Sculpted thumb lives at (-0.110, +0.070, +0.068) for L and (-0.110, +0.070, -0.068) for R (Z-mirrored)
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
    worldElevDeg,
    wristRoll,
    thumbWorldDir,
    screenArmLenPx,
  };
}

const EDGE_PEEK_STATES = [
  { name: "steady", state: {}, tList: [1000, 1450, 2200] },
  { name: "hover", state: { peekHover: true }, tList: [1000, 1134, 1267, 1400, 1534] },
  { name: "spy_lean", state: { peekActDebug: { kind: "spy_lean", u: 0.5 } }, tList: [1000, 1500] },
  { name: "shy_duck", state: { peekActDebug: { kind: "shy_duck", u: 0.5 } }, tList: [1000, 1500] },
  { name: "edge_wave", state: { peekActDebug: { kind: "edge_wave", u: 0.5 } }, tList: [1000, 1134, 1267, 1400, 1534] },
  { name: "edge_tap", state: { peekActDebug: { kind: "edge_tap", u: 0.25 } }, tList: [1000, 1300] },
];

function settleEdgePeek(cam, peekSide, extraState, tBase) {
  const ctrl = createEdgePeekController({ camera: cam, ...CAPY_EDGE_PEEK_CONFIG });
  let ep;
  for (let i = 0; i < 120; i++) {
    ep = ctrl.update({ peekSide, ...extraState }, 0.016, tBase + i * 16);
  }
  return ep;
}

test("Edge-Peek 1: Candidate D wall-side & outer cheek-wave arms stay inside zero-trench, palm-forward, non-folded envelope across all states and steady->hover transition", () => {
  assert.equal(CAPY_EDGE_PEEK_CONFIG.shortArmGrip, true, "shortArmGrip must be enabled for Capybara Lulu");
  assert.equal(CAPY_EDGE_PEEK_CONFIG.followLean, true, "followLean must be enabled for Capybara Lulu");
  const cam = createStageCamera();

  for (const peekSide of ["left", "right"]) {
    const wallSide = peekSide === "left" ? "L" : "R";
    const wallSign = wallSide === "L" ? -1 : 1;

    for (const { name, state, tList } of EDGE_PEEK_STATES) {
      const isWave = name === "hover" || name === "edge_wave";
      for (const tBase of tList) {
        const ep = settleEdgePeek(cam, peekSide, state, tBase);
        assert.ok(ep.amt > 0.99, `${peekSide}/${name}: ep.amt should settle to ~1, got ${ep.amt}`);
        const { upper, waistPivot } = buildEdgePeekHierarchy(ep);

        for (const side of ["L", "R"]) {
          const res = evaluateEdgeArm({ side, ep, upper, waistPivot, camera: cam });
          if (side === wallSide) {
            assert.equal(
              Math.sign(res.peekGoal.x),
              wallSign,
              `${peekSide}/${name} t=${tBase}: wall paw (${side}) crossed midline (x=${res.peekGoal.x.toFixed(4)})`,
            );
            assert.ok(
              Math.abs(res.peekGoal.x) >= 0.35,
              `${peekSide}/${name} t=${tBase}: wall paw (${side}) |x|=${Math.abs(res.peekGoal.x).toFixed(4)} < 0.35`,
            );
            assert.ok(
              res.rotFromBind <= 30.0,
              `${peekSide}/${name} t=${tBase}: wall arm rotFromBind=${res.rotFromBind.toFixed(2)}° > 30°`,
            );
            assert.ok(
              res.fwdDeg <= 28.0,
              `${peekSide}/${name} t=${tBase}: wall arm fwdDeg=${res.fwdDeg.toFixed(2)}° > 28°`,
            );
            assert.ok(
              res.outComp >= 0.70,
              `${peekSide}/${name} t=${tBase}: wall arm outComp=${res.outComp.toFixed(3)} < 0.70`,
            );
            assert.ok(
              res.minSDF >= 0.04,
              `${peekSide}/${name} t=${tBase}: wall arm minSDF=${res.minSDF.toFixed(4)} < 0.04`,
            );
            assert.equal(res.wristRoll, 0, `${peekSide}/${name}: wall arm must never receive wave wrist roll`);
          } else {
            assert.ok(
              res.fwdDeg <= 24.0,
              `${peekSide}/${name} t=${tBase}: outer arm fwdDeg=${res.fwdDeg.toFixed(2)}° > 24°`,
            );
            assert.ok(
              res.minSDF >= 0.03,
              `${peekSide}/${name} t=${tBase}: outer arm minSDF=${res.minSDF.toFixed(4)} < 0.03`,
            );
            assert.ok(
              res.screenArmLenPx >= 36.0,
              `${peekSide}/${name} t=${tBase}: outer arm projected screenArmLenPx=${res.screenArmLenPx.toFixed(1)}px < 36px`,
            );
            if (isWave) {
              assert.ok(
                res.worldElevDeg >= 35.0,
                `${peekSide}/${name} t=${tBase}: wave arm must lift diagonally beside cheek (>= 35°), got ${res.worldElevDeg.toFixed(1)}°`,
              );
              assert.ok(
                res.armUp.z >= -0.02 && res.fwdDeg <= 20.0,
                `${peekSide}/${name} t=${tBase}: wave arm z=${res.armUp.z.toFixed(3)} / fwdDeg=${res.fwdDeg.toFixed(2)}° out of bounds`,
              );
              assert.ok(
                res.minSDF >= 0.05,
                `${peekSide}/${name} t=${tBase}: wave arm minSDF=${res.minSDF.toFixed(4)} < 0.05`,
              );
              // Candidate D palm-forward / thumb-inward check: thumb points UPWARD-INWARD toward cheek & front (NEVER downward!)
              assert.ok(
                res.thumbWorldDir.y > 0.25,
                `${peekSide}/${name} t=${tBase}: rolled thumb must point upward (y > 0.25, not downward-folded), got y=${res.thumbWorldDir.y.toFixed(3)}`,
              );
              assert.ok(
                res.thumbWorldDir.x * wallSign > 0.25,
                `${peekSide}/${name} t=${tBase}: rolled thumb must face inward toward cheek, got x=${res.thumbWorldDir.x.toFixed(3)}`,
              );
              assert.ok(
                res.thumbWorldDir.z > 0.15,
                `${peekSide}/${name} t=${tBase}: rolled palm/thumb must stay front-facing toward viewer, got z=${res.thumbWorldDir.z.toFixed(3)}`,
              );
            } else {
              assert.ok(
                res.rotFromBind <= 40.0,
                `${peekSide}/${name} t=${tBase}: resting outer arm rotFromBind=${res.rotFromBind.toFixed(2)}° > 40°`,
              );
              assert.ok(
                res.outComp >= 0.55,
                `${peekSide}/${name} t=${tBase}: resting outer arm outComp=${res.outComp.toFixed(3)} < 0.55`,
              );
            }
          }
        }
      }
    }

    // 12-step steady -> hover transition continuity for outer arm (smooth elevation & smooth wristRoll, zero snap)
    const outSide = peekSide === "left" ? "R" : "L";
    const ctrl = createEdgePeekController({ camera: cam, ...CAPY_EDGE_PEEK_CONFIG });
    let ep;
    for (let i = 0; i < 120; i++) {
      ep = ctrl.update({ peekSide, peekHover: false }, 0.016, 1000 + i * 16);
    }
    let prevAbsRoll = 0;
    for (let step = 1; step <= 12; step++) {
      ep = ctrl.update({ peekSide, peekHover: true }, 0.032, 3000 + step * 32);
      const { upper, waistPivot } = buildEdgePeekHierarchy(ep);
      const res = evaluateEdgeArm({ side: outSide, ep, upper, waistPivot, camera: cam });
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
        res.fwdDeg <= 28.0,
        `${peekSide} steady->hover step ${step}: outer arm fwdDeg=${res.fwdDeg.toFixed(2)}° > 28°`,
      );
      assert.ok(
        res.screenArmLenPx >= 26.0,
        `${peekSide} steady->hover step ${step}: outer arm screenArmLenPx=${res.screenArmLenPx.toFixed(1)}px < 26px`,
      );
      assert.ok(
        res.minSDF >= 0.03,
        `${peekSide} steady->hover step ${step}: outer arm minSDF=${res.minSDF.toFixed(4)} < 0.03`,
      );
    }
    assert.ok(prevAbsRoll > 2.1, `${peekSide} steady->hover should converge near full Candidate D roll, got ${prevAbsRoll.toFixed(3)}`);
  }
});

test("Edge-Peek 2: short-arm proportions stay within [0.95, 1.12], shoulder stays locked to BIND_SHOULDER, and shader armpitFold fades via vArmLift", () => {
  const cam = createStageCamera();

  for (const peekSide of ["left", "right"]) {
    for (const { name, state, tList } of EDGE_PEEK_STATES) {
      const ep = settleEdgePeek(cam, peekSide, state, tList[0]);
      const { upper, waistPivot } = buildEdgePeekHierarchy(ep);
      for (const side of ["L", "R"]) {
        const res = evaluateEdgeArm({ side, ep, upper, waistPivot, camera: cam });
        assert.ok(
          res.armRatio >= 0.95 && res.armRatio <= 1.12,
          `${peekSide}/${name} arm=${side}: armRatio=${res.armRatio.toFixed(4)} outside [0.95, 1.12]`,
        );
        assert.ok(
          res.sy <= L.mouseArmMaxStretch + 1e-9,
          `${peekSide}/${name} arm=${side}: sy=${res.sy.toFixed(4)} exceeded mouseArmMaxStretch (${L.mouseArmMaxStretch})`,
        );
        assert.equal(res.shoulderPivot.distanceTo(BIND_SHOULDER[side]), 0, "shoulder pivot must stay locked to BIND_SHOULDER");
      }
    }
  }

  // Verify production source gates:
  const src = fs.readFileSync(CAPY_SRC_PATH, "utf8");
  assert.equal(
    /armPivCurr\.y\s*-=\s*0\.14\s*\*\s*peek/.test(src),
    false,
    "legacy armPivCurr.y low-shoulder peek hack must be removed from live3d-capybara.js",
  );
  assert.equal(
    /armPivCurr\.z\s*\+=\s*0\.12\s*\*\s*peek/.test(src),
    false,
    "legacy armPivCurr.z forward-shoulder peek hack must be removed from live3d-capybara.js",
  );
  assert.equal(
    /mix\(\s*1\.06\s*,\s*1\.36\s*,\s*ep\.amt\s*\)/.test(src),
    false,
    "legacy 1.36x edge-peek stretch must be replaced by CAPY_DESK_LAYOUT.mouseArmMaxStretch",
  );
  assert.equal(CAPY_EDGE_PEEK_CONFIG.followLean, true, "CAPY_EDGE_PEEK_CONFIG.followLean must be true");
  assert.ok(
    /varying\s+float\s+vArmLift\s*;/.test(src),
    "live3d-capybara.js shader must declare varying float vArmLift",
  );
  assert.ok(
    /float\s+armpitFold\s*=[\s\S]{0,220}vArmLift/.test(src),
    "live3d-capybara.js fragment shader armpitFold must fade with vArmLift",
  );
});

test("Edge-Peek 3: left/right mirror symmetry (incl. wristRoll), popPeekTemporarily continuity, followLean backward-compat, and aiWaiting / desktop roll guards", () => {
  const cam = createStageCamera();

  // Exact mirror symmetry across all 6 edge-peek states
  for (const { name, state, tList } of EDGE_PEEK_STATES) {
    const tBase = tList[0];
    const epL = settleEdgePeek(cam, "left", state, tBase);
    const epR = settleEdgePeek(cam, "right", state, tBase);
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
      assert.ok(
        Math.abs(a.rotFromBind - b.rotFromBind) < 1e-4,
        `${name}/${label}: rotFromBind mismatch (${a.rotFromBind} vs ${b.rotFromBind})`,
      );
      assert.ok(
        Math.abs(a.fwdDeg - b.fwdDeg) < 1e-4,
        `${name}/${label}: fwdDeg mismatch (${a.fwdDeg} vs ${b.fwdDeg})`,
      );
      assert.ok(
        Math.abs(a.outComp - b.outComp) < 1e-4,
        `${name}/${label}: outComp mismatch (${a.outComp} vs ${b.outComp})`,
      );
      assert.ok(
        Math.abs(a.sy - b.sy) < 1e-5,
        `${name}/${label}: sy mismatch (${a.sy} vs ${b.sy})`,
      );
      assert.ok(
        Math.abs(a.armRatio - b.armRatio) < 1e-5,
        `${name}/${label}: armRatio mismatch (${a.armRatio} vs ${b.armRatio})`,
      );
      assert.ok(
        Math.abs(a.minSDF - b.minSDF) < 1e-4,
        `${name}/${label}: minSDF mismatch (${a.minSDF} vs ${b.minSDF})`,
      );
      assert.ok(
        Math.abs(a.peekGoal.x + b.peekGoal.x) < 1e-4,
        `${name}/${label}: peekGoal.x not mirrored (${a.peekGoal.x} vs ${b.peekGoal.x})`,
      );
      assert.ok(
        Math.abs(a.wristRoll + b.wristRoll) < 1e-6,
        `${name}/${label}: wristRoll not exact opposite-sign mirror (${a.wristRoll} vs ${b.wristRoll})`,
      );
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
  assert.ok(
    Math.abs(afterStretchCap - beforeStretchCap) < 0.01,
    `popPeekTemporarily caused stretch cap jump: ${beforeStretchCap.toFixed(4)} -> ${afterStretchCap.toFixed(4)}`,
  );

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
    torso.position.set(L.torsoPos.x, L.torsoPos.y, L.torsoPos.z);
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

      assert.ok(
        armRatio >= 0.95 && armRatio <= 1.12,
        `pointer (${pointer.x},${pointer.y}) click=${click}: armRatio=${armRatio.toFixed(4)} outside [0.95, 1.12]`,
      );
      assert.ok(
        rotFromBind <= 55.0,
        `pointer (${pointer.x},${pointer.y}) click=${click}: rotFromBind=${rotFromBind.toFixed(2)}° > 55°`,
      );
      assert.ok(
        armUp.y <= -0.15,
        `pointer (${pointer.x},${pointer.y}) click=${click}: desktop armUp.y=${armUp.y.toFixed(3)} > -0.15 (would trigger vArmLift)`,
      );
      assert.equal(computeCapybaraEdgeWaveWristRoll({ side: "L", show: true, epAmt: 0, waveAmt: 0 }), 0);
    }
  }

  // 1440x900 full-screen monotonic gaze (0 reversals)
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
