// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import { Euler, Group, PerspectiveCamera, Quaternion, Vector3 } from "../src/vendor/three.module.js";
import {
  CAPY_DESK_LAYOUT,
  CAPY_FOLLOW_PARAMS,
  computeCapybaraFollowTargets,
  computeCapybaraMouseArmCubic,
  computeCapybaraMousePadTargets,
  computeCapybaraMousingBodyTargets,
  evalCapybaraFollowX,
  evalCapybaraMousing,
  evalCubicArcLength,
  evalMouseShellUpperY,
  resolveCapybaraPointerCoords,
} from "../src/pet/live3d-capybara.js";

const RAD2DEG = 180 / Math.PI;

test("Test A1: 1440x900 fullscreen sweep is strictly monotonic with zero reversal across bottom-right, center, and bottom-left docks", () => {
  const screenW = 1440;
  const screenH = 900;
  const viewW = 280; // 0.5x scale (560 * 0.5)
  const viewH = 260; // 0.5x scale (520 * 0.5)
  const cursorY = 745;
  const winY = 640;

  const docks = [
    { name: "bottom-right", winX: 1140, centerX: 1280 },
    { name: "center", winX: 580, centerX: 720 },
    { name: "bottom-left", winX: 20, centerX: 160 },
  ];

  for (const dock of docks) {
    let prevHeadYaw = -Infinity;
    let prevTurn = -Infinity;
    let prevGazeX = -Infinity;
    let centerSample = null;
    const rightZoneSamples = [];

    for (let x = 0; x <= screenW; x += 20) {
      const pointer = { x: x - dock.winX, y: cursorY - winY };
      const screenPtr = { x: (x / screenW) * 2 - 1, y: (cursorY / screenH) * 2 - 1 };
      const res = computeCapybaraFollowTargets({
        pointer,
        screenPtr,
        viewW,
        viewH,
        headWorldX: 0,
        headWorldY: 0.25,
        epAmt: 0,
        torsoFree: 1,
        followBodyAmt: 1,
      });

      assert.equal(res.follow, true, `${dock.name} x=${x}: should follow`);
      assert.equal(res.source, "local", `${dock.name} x=${x}: desktop mode must use local pointer exclusively`);

      // Strict monotonicity across entire 0 -> 1440 sweep (zero backward reversal / fighting)
      assert.ok(
        res.totalHeadYaw >= prevHeadYaw,
        `${dock.name} x=${x}: totalHeadYaw reversed (${(prevHeadYaw * RAD2DEG).toFixed(3)}° -> ${(res.totalHeadYaw * RAD2DEG).toFixed(3)}°)`,
      );
      assert.ok(
        res.followTurn >= prevTurn,
        `${dock.name} x=${x}: followTurn reversed (${(prevTurn * RAD2DEG).toFixed(3)}° -> ${(res.followTurn * RAD2DEG).toFixed(3)}°)`,
      );
      assert.ok(
        res.gazeX >= prevGazeX,
        `${dock.name} x=${x}: gazeX reversed (${prevGazeX.toFixed(4)} -> ${res.gazeX.toFixed(4)})`,
      );
      prevHeadYaw = res.totalHeadYaw;
      prevTurn = res.followTurn;
      prevGazeX = res.gazeX;

      if (x === dock.centerX) centerSample = res;
      if (dock.name === "bottom-right" && x >= 1380 && x <= 1440) {
        rightZoneSamples.push({ x, res });
      }
    }

    // Exact zero-crossing at pet center
    assert.ok(centerSample, `${dock.name}: missing center sample`);
    assert.ok(
      Math.abs(centerSample.totalHeadYaw * RAD2DEG) < 2.0,
      `${dock.name}: headYaw at pet center must be < 2°, got ${(centerSample.totalHeadYaw * RAD2DEG).toFixed(3)}°`,
    );
    assert.ok(
      Math.abs(centerSample.totalHeadYaw) < 1e-9 && Math.abs(centerSample.gazeX) < 1e-9,
      `${dock.name}: headYaw and gazeX should pass cleanly through 0 at center`,
    );

    // Bottom-right dock: cursor on the narrow right side (x=1380..1440) clearly looks right (>= +12°)
    if (dock.name === "bottom-right") {
      assert.ok(rightZoneSamples.length >= 4);
      for (const { x, res } of rightZoneSamples) {
        const yawDeg = res.totalHeadYaw * RAD2DEG;
        const turnDeg = res.followTurn * RAD2DEG;
        assert.ok(
          yawDeg >= 12.0,
          `bottom-right x=${x}: expected headYaw >= +12°, got ${yawDeg.toFixed(2)}°`,
        );
        assert.ok(
          turnDeg >= 12.0,
          `bottom-right x=${x}: expected local head turn >= +12°, got ${turnDeg.toFixed(2)}°`,
        );
      }
    }
  }
});

test("Test A2: desktop local pointer strictly ignores contradicting screenPtr, stays smooth across window boundaries, and OBS falls back symmetrically", () => {
  const viewW = 280;
  const viewH = 260;

  // Conflicting screenPtr must have ZERO effect when local pointer is present
  for (const px of [-240, -10, 0, 140, 270, 280, 300]) {
    const a = computeCapybaraFollowTargets({
      pointer: { x: px, y: 120 },
      screenPtr: { x: -1, y: -1 },
      viewW,
      viewH,
    });
    const b = computeCapybaraFollowTargets({
      pointer: { x: px, y: 120 },
      screenPtr: { x: 1, y: 1 },
      viewW,
      viewH,
    });
    assert.equal(a.pdx, b.pdx);
    assert.equal(a.totalHeadYaw, b.totalHeadYaw);
    assert.equal(a.gazeX, b.gazeX);
  }

  // Smooth continuity across left (x=0) and right (x=viewW) window boundaries (no jumps)
  for (const edge of [0, viewW]) {
    const before = computeCapybaraFollowTargets({ pointer: { x: edge - 1, y: 120 }, viewW, viewH });
    const at = computeCapybaraFollowTargets({ pointer: { x: edge, y: 120 }, viewW, viewH });
    const after = computeCapybaraFollowTargets({ pointer: { x: edge + 1, y: 120 }, viewW, viewH });
    assert.ok(before.totalHeadYaw < at.totalHeadYaw && at.totalHeadYaw < after.totalHeadYaw);
    assert.ok(Math.abs((at.totalHeadYaw - before.totalHeadYaw) * RAD2DEG) < 0.8);
    assert.ok(Math.abs((after.totalHeadYaw - at.totalHeadYaw) * RAD2DEG) < 0.8);
  }

  // OBS pure browser-source fallback when pointer is null
  const obsLeft = computeCapybaraFollowTargets({ pointer: null, screenPtr: { x: -0.7, y: 0 }, viewW, viewH });
  const obsCenter = computeCapybaraFollowTargets({ pointer: null, screenPtr: { x: 0, y: 0 }, viewW, viewH });
  const obsRight = computeCapybaraFollowTargets({ pointer: null, screenPtr: { x: 0.7, y: 0 }, viewW, viewH });
  assert.equal(obsLeft.source, "screen_fallback");
  assert.equal(obsCenter.totalHeadYaw, 0);
  assert.ok(Math.abs(obsLeft.totalHeadYaw + obsRight.totalHeadYaw) < 1e-9);
  assert.ok(obsLeft.totalHeadYaw < 0 && obsRight.totalHeadYaw > 0);
  assert.equal(resolveCapybaraPointerCoords({ pointer: null, screenPtr: null, viewW, viewH }).follow, false);
});

test("Test B1: left paw genuinely moves from idle onto mouse dome with short chubby arm ratio (<= 1.38x), tracks mouse slides synchronously, and presses down on click", () => {
  const L = CAPY_DESK_LAYOUT;
  const shoulderL = new Vector3(L.mouseShoulderL.x, L.mouseShoulderL.y, L.mouseShoulderL.z);
  const waistPiv = new Vector3(0, L.waistPivotY, L.waistPivotZ);

  function evaluateMousingKinematics({ dirX, dirY, mouseClickAmt = 0 }) {
    const body = computeCapybaraMousingBodyTargets({ dirX, dirY, mouseAmt: 1, followAmt: 1, sleepE: 0 });
    const pad = computeCapybaraMousePadTargets({ mousing: true, dirX, dirY, mouseClickAmt });

    // Build exact Three.js world hierarchy for pet + mouse
    const pet = new Group();
    pet.position.set(body.shiftX, body.rootDrop, L.petZ + body.shiftZ);
    pet.scale.setScalar(L.petScale);
    const upper = new Group();
    upper.rotation.y = dirX * CAPY_FOLLOW_PARAMS.upperYawMax;
    pet.add(upper);
    const torso = new Group();
    torso.position.set(L.torsoPos.x, L.torsoPos.y, L.torsoPos.z);
    torso.rotation.set(L.torsoTiltX + L.mousePelvisPitch, dirX * CAPY_FOLLOW_PARAMS.pelvisYawMax, -dirX * 0.014);
    upper.add(torso);
    const waistPivot = new Group();
    waistPivot.position.copy(waistPiv);
    waistPivot.quaternion.setFromEuler(
      new Euler(L.mouseWaistBend, dirX * CAPY_FOLLOW_PARAMS.waistYawMax, -dirX * 0.010, "YXZ"),
    );
    torso.add(waistPivot);
    pet.updateMatrixWorld(true);

    const mouse = new Group();
    mouse.position.set(L.mouseAtX + pad.x, pad.y, L.mouseAtZ + pad.z);
    mouse.scale.set(1, L.mouseScaleY, 1);
    mouse.rotation.y = pad.yaw;
    mouse.updateMatrixWorld(true);

    const mouseTopWorld = new Vector3(L.mousePawLocalX, L.mousePawSurfY, L.mousePawLocalZ);
    mouse.localToWorld(mouseTopWorld);

    const targetPalmWorld = new Vector3(
      L.mousePawLocalX,
      L.mousePawSurfY + L.mousePalmLift - L.mousePalmClickDip * mouseClickAmt,
      L.mousePawLocalZ,
    );
    mouse.localToWorld(targetPalmWorld);

    const palmTorso = targetPalmWorld.clone();
    waistPivot.worldToLocal(palmTorso).add(waistPiv);

    const c0 = new Vector3();
    const c1 = new Vector3();
    const c2 = new Vector3();
    const c3 = new Vector3();
    const tang = new Vector3();
    computeCapybaraMouseArmCubic(shoulderL, palmTorso, c0, c1, c2, c3, tang);

    // Reconstruct actual palm world position from wrist c3 + palm offset along end tangent
    const actualPalmTorso = c3.clone().addScaledVector(tang, L.palmCenterOffset);
    const actualPalmWorld = actualPalmTorso.clone().sub(waistPiv);
    waistPivot.localToWorld(actualPalmWorld);

    const armLength = evalCubicArcLength(c0, c1, c2, c3) + L.palmCenterOffset;
    const armRatio = armLength / L.restArmLength;

    return {
      body,
      pad,
      mousePos: mouse.position.clone(),
      mouseTopWorld,
      actualPalmWorld,
      palmToMouseDist: actualPalmWorld.distanceTo(mouseTopWorld),
      shoulderPinned: c0.distanceTo(shoulderL),
      armLength,
      armRatio,
    };
  }

  // Idle reference left paw world position (hanging near left side at x ≈ -0.64)
  const idlePawWorld = new Vector3(-0.684, 0.470, 0.17).multiplyScalar(L.petScale).add(new Vector3(0, 0, L.petZ));
  const idleMouseTop = new Vector3(
    L.mouseAtX + L.mousePawLocalX,
    L.mousePawSurfY * L.mouseScaleY,
    L.mouseAtZ + L.mousePawLocalZ,
  );
  const idleDistToMouse = idlePawWorld.distanceTo(idleMouseTop);
  assert.ok(idleDistToMouse > 0.55, `Idle paw should be far from mouse, got ${idleDistToMouse.toFixed(3)}`);

  const leftState = evaluateMousingKinematics({ dirX: -0.95, dirY: 0, mouseClickAmt: 0 });
  const centerState = evaluateMousingKinematics({ dirX: 0, dirY: 0, mouseClickAmt: 0 });
  const rightState = evaluateMousingKinematics({ dirX: 0.85, dirY: 0, mouseClickAmt: 0 });
  const clickState = evaluateMousingKinematics({ dirX: 0, dirY: 0, mouseClickAmt: 1 });

  for (const [label, st] of [
    ["left", leftState],
    ["center", centerState],
    ["right", rightState],
    ["click", clickState],
  ]) {
    // Shoulder root stays strictly locked (zero see-through shoulder tearing)
    assert.ok(st.shoulderPinned < 1e-9, `${label}: shoulder root must stay locked`);
    // Left palm clearly moved from idle toward mouse
    const moveFromIdle = st.actualPalmWorld.distanceTo(idlePawWorld);
    assert.ok(moveFromIdle > 0.55, `${label}: left paw must move markedly toward mouse, got ${moveFromIdle.toFixed(3)}`);
    // Left palm genuinely touches mouse dome (tiny 3D distance, zero hovering!)
    assert.ok(
      st.palmToMouseDist <= 0.06,
      `${label}: left palm must rest tightly on mouse surface (<= 0.06), got ${st.palmToMouseDist.toFixed(4)}`,
    );
    // Anti-rubber-arm hard assertion: armLength / restArmLength <= 1.38x (keeps short chubby plush proportion!)
    assert.ok(
      st.armRatio <= 1.38,
      `${label}: left arm stretched too far (armRatio=${st.armRatio.toFixed(3)}x > 1.38x)`,
    );
  }

  // Also check all 9 extreme pad corners stay strictly within <= 1.38x anti-rubber-arm bound
  for (const dx of [-1, 0, 1]) {
    for (const dy of [-1, 0, 1]) {
      const corner = evaluateMousingKinematics({ dirX: dx, dirY: dy, mouseClickAmt: 0 });
      assert.ok(
        corner.armRatio <= 1.38,
        `corner (${dx},${dy}): armRatio=${corner.armRatio.toFixed(3)}x exceeds 1.38x`,
      );
      assert.ok(
        corner.palmToMouseDist <= 0.06,
        `corner (${dx},${dy}): palmToMouseDist=${corner.palmToMouseDist.toFixed(4)} exceeds 0.06`,
      );
    }
  }

  // Mouse slides visibly left -> right and left paw slides 1:1 synchronously
  const mouseSlideX = rightState.mousePos.x - leftState.mousePos.x;
  const pawSlideX = rightState.actualPalmWorld.x - leftState.actualPalmWorld.x;
  assert.ok(mouseSlideX >= 0.06, `Mouse prop must visibly slide across pad, got ${mouseSlideX.toFixed(4)}`);
  assert.ok(pawSlideX >= 0.06, `Left paw must slide synchronously with mouse, got ${pawSlideX.toFixed(4)}`);
  assert.ok(
    Math.abs(pawSlideX - mouseSlideX) < 0.015,
    `Left paw must track mouse slide closely (mouse=${mouseSlideX.toFixed(4)}, paw=${pawSlideX.toFixed(4)})`,
  );

  // Click clearly presses both mouse and paw downward
  const pawClickDrop = centerState.actualPalmWorld.y - clickState.actualPalmWorld.y;
  const mouseClickDrop = centerState.mousePos.y - clickState.mousePos.y;
  assert.ok(mouseClickDrop >= 0.012, `Mouse must depress on click, got ${mouseClickDrop.toFixed(4)}`);
  assert.ok(pawClickDrop >= 0.035, `Left paw must press down clearly on click, got ${pawClickDrop.toFixed(4)}`);
});

test("Test B2: mousing keeps upright posture (squatAmt <= 0.15, zero left spine twist bias), >= +8px mouse-keyboard gap, and unclipped canvas margins", () => {
  const L = CAPY_DESK_LAYOUT;

  for (const dirX of [-1, -0.5, 0, 0.5, 1]) {
    for (const dirY of [-1, 0, 1]) {
      const body = computeCapybaraMousingBodyTargets({ dirX, dirY, mouseAmt: 1, followAmt: 1, sleepE: 0 });
      assert.ok(
        body.squatAmt <= 0.15,
        `dirX=${dirX}: squatAmt must stay <= 0.15 (no 82% frog squat), got ${body.squatAmt.toFixed(4)}`,
      );
    }
  }

  // Zero fixed left spine twist bias at centered cursor (pdx = 0)
  const centeredFollow = computeCapybaraFollowTargets({
    pointer: { x: 140, y: 120 },
    viewW: 280,
    viewH: 260,
    torsoFree: 1,
    followBodyAmt: 1,
  });
  assert.equal(centeredFollow.pelvisYaw, 0);
  assert.equal(centeredFollow.waistYaw, 0);
  assert.equal(centeredFollow.upperYaw, 0);
  assert.equal(centeredFollow.totalHeadYaw, 0);

  // Verify projected mouse-to-keyboard pixel gap >= +8px at 560x520 AND ample left/right unclipped margins
  const cam = new PerspectiveCamera(31, 560 / 520, 0.1, 60);
  cam.position.set(0, 2.68, 8.05);
  cam.lookAt(0, 1.22, 0.08);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  const projectX = (v) => (v.clone().project(cam).x + 1) * 280;

  const boardLeftEdgeX = L.deskDx - L.boardDeckHalfW;
  const boardRightEdgeX = L.deskDx + L.boardDeckHalfW;
  const maxRightPad = computeCapybaraMousePadTargets({ mousing: true, dirX: 1, dirY: 0, mouseClickAmt: 0 });
  const maxLeftPad = computeCapybaraMousePadTargets({ mousing: true, dirX: -1, dirY: 0, mouseClickAmt: 0 });
  const restMouseRightX = L.mouseAtX + L.mouseRxBase * 1.04 + L.mouseRim;
  const slideMouseRightX = restMouseRightX + maxRightPad.x;
  const slideMouseLeftX = L.mouseAtX + maxLeftPad.x - (L.mouseRxBase * 1.08 + L.mouseRim);

  const restGapPx = projectX(new Vector3(boardLeftEdgeX, 0.02, L.mouseAtZ))
    - projectX(new Vector3(restMouseRightX, 0.05, L.mouseAtZ));
  const slideGapPx = projectX(new Vector3(boardLeftEdgeX, 0.02, L.mouseAtZ))
    - projectX(new Vector3(slideMouseRightX, 0.05, L.mouseAtZ));
  const leftMarginPx = projectX(new Vector3(slideMouseLeftX, 0.05, L.mouseAtZ));
  const rightEdgePx = projectX(new Vector3(boardRightEdgeX, 0.02, L.mouseAtZ));

  assert.ok(restGapPx >= 9.4, `Rest mouse-keyboard gap should be >= 9.4px, got ${restGapPx.toFixed(2)}px`);
  assert.ok(slideGapPx >= 8.0, `Max-slide mouse-keyboard gap must remain >= 8.0px, got ${slideGapPx.toFixed(2)}px`);
  assert.ok(leftMarginPx >= 40, `Mouse left edge must stay unclipped inside 560px canvas, got ${leftMarginPx.toFixed(1)}px`);
  assert.ok(rightEdgePx <= 525, `Keyboard right edge must stay unclipped inside 560px canvas, got ${rightEdgePx.toFixed(1)}px`);

  // Sanity check mouse dome height evaluation and follow curve symmetry/asymmetry
  assert.ok(evalMouseShellUpperY(0, 0) > 0.20);
  assert.ok(evalCapybaraFollowX(0.75) > Math.abs(evalCapybaraFollowX(-0.75)));
  assert.equal(evalCapybaraFollowX(0), 0);
});

test("Test B3: mousing responds promptly near/inside pet window and releases cleanly after ~820ms idle or pet interaction", () => {
  const hold = CAPY_DESK_LAYOUT.mouseHoldMs;
  assert.ok(hold >= 750 && hold <= 900);

  // Moving mouse near or directly over pet window still triggers mousing promptly
  assert.equal(evalCapybaraMousing({ now: 2000, lastMouse: 1980, pointer: { x: 140, y: 120 }, showKeyboard: true }), true);
  assert.equal(evalCapybaraMousing({ now: 2000, lastMouse: 2000 - hold + 10, pointer: { x: 10, y: 10 }, showKeyboard: true }), true);

  // Releases smoothly after hold window expires
  assert.equal(evalCapybaraMousing({ now: 2000, lastMouse: 2000 - hold - 10, pointer: { x: 140, y: 120 }, showKeyboard: true }), false);

  // Clicking outside pet keeps mousing active even if mouse stopped moving
  assert.equal(evalCapybaraMousing({ now: 5000, lastMouse: 1000, mouseDown: true, showKeyboard: true }), true);

  // Grabbing, petting, sleeping, or hiding keyboard immediately disables mousing
  assert.equal(evalCapybaraMousing({ now: 2000, lastMouse: 1990, grabbed: true, showKeyboard: true }), false);
  assert.equal(evalCapybaraMousing({ now: 2000, lastMouse: 1990, petting: true, showKeyboard: true }), false);
  assert.equal(evalCapybaraMousing({ now: 2000, lastMouse: 1990, sleep: 0.4, showKeyboard: true }), false);
  assert.equal(evalCapybaraMousing({ now: 2000, lastMouse: 1990, showKeyboard: false }), false);
});
