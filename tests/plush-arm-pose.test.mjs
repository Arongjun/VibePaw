// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw)

import assert from "node:assert/strict";
import test from "node:test";
import { BufferGeometry, Color, Group, Mesh, PerspectiveCamera, Ray, ShaderMaterial, Vector3 } from "../src/vendor/three.module.js";
import { createPlushArmOutline, createPlushArmPose, deriveCoverInkColor } from "../src/pet/theme-kit.js";

// Model-local right eye socket, shoulder and elbow positions from the three short-arm rigs.
const rigs = [
  ["usagi", 0.38, 1.14, [0.2493, 0.0482, 0.6689], [0.55, 0.64, 0.16], [0.51, 0.66, 0.82]],
  ["rilakkuma", 0.37, 1.28, [0.3645, -0.0495, 0.6446], [0.44, 0.72, 0.14], [0.51, 0.70, 0.76]],
  ["hellokitty", 0.36, 1.20, [0.4112, -0.0522, 0.6321], [0.44, 0.60, 0.14], [0.52, 0.67, 0.80]],
];

function checkArm([name, armLength, headY, socket, base, bend], side) {
  test(`${name} covers its ${side < 0 ? "left" : "right"} eye and recovers its normal reach`, () => {
    const upper = new Group(), head = new Group(), eye = new Group();
    const forearm = new Group(), upperArm = new Group();
    const camera = new PerspectiveCamera();
    camera.position.set(0, 3.85, 7.8);
    upper.add(head, forearm, upperArm);
    head.add(eye);
    head.position.set(0, headY, 0.03);
    head.rotation.set(-0.14, -0.06, 0.06);
    eye.position.fromArray(socket);
    eye.position.x *= side;
    const shoulder = new Vector3(...base), elbow = new Vector3(...bend);
    shoulder.x *= side;
    elbow.x *= side;
    const pose = createPlushArmPose({ camera, upper, eye, shoulder, elbow, forearm, upperArm, armLength });
    const farKey = new Vector3(side * 1.5, 0.1, 2);

    for (const pitch of [-0.14, -0.45]) {
      head.rotation.set(pitch, -0.06, 0.06);
      for (const yaw of [0, Math.PI / 2, Math.PI]) {
        upper.rotation.y = yaw;
        pose(farKey, 1.4, 1);
        assert.ok(upperArm.visible && forearm.position.distanceTo(elbow) < 1e-8);
        const palm = forearm.localToWorld(new Vector3(0, armLength / 1.2, 0));
        const socketWorld = eye.getWorldPosition(new Vector3());
        assert.ok(palm.distanceTo(socketWorld) < 0.25);
        if (yaw === 0) {
          const sight = new Ray(camera.position, socketWorld.clone().sub(camera.position).normalize());
          assert.ok(sight.distanceToPoint(palm) < 1e-7);
        }
        assert.ok(head.worldToLocal(palm).z > eye.position.z + 0.10);
      }
    }
    pose(farKey, 1.4, 0);
    assert.equal(upperArm.visible, false);
    assert.ok(forearm.position.distanceTo(shoulder) < 1e-8);
    assert.ok(Math.abs(forearm.scale.y - 1.4) < 1e-8);
    assert.ok(forearm.scale.x > 1.0 && Math.abs(forearm.scale.x - forearm.scale.z) < 1e-8);
  });
}

for (const rig of rigs) {
  checkArm(rig, -1);
  checkArm(rig, 1);
}

test("raised arm segments share a contour stencil independent of the body", () => {
  const bodyOutline = new ShaderMaterial({ stencilRef: 1 });
  const armFill = new ShaderMaterial({ stencilRef: 1 });
  const arm = createPlushArmOutline(bodyOutline, armFill, (_parent, _geometry, fill, outline) => ({ fill, outline }));
  const upper = arm.addPart(), forearm = arm.addPart();
  assert.equal(upper.fill, forearm.fill);
  assert.equal(upper.outline, forearm.outline);
  assert.notEqual(upper.outline, bodyOutline);

  arm.update(1);
  assert.notEqual(armFill.stencilRef, bodyOutline.stencilRef);
  assert.equal(upper.outline.stencilRef, armFill.stencilRef);
  assert.equal(upper.outline.uniforms.uCover.value, 1);
  assert.equal(bodyOutline.stencilRef, 1);
  assert.equal(bodyOutline.uniforms.uCover, undefined);

  arm.update(0);
  assert.equal(armFill.stencilRef, bodyOutline.stencilRef);
  assert.equal(upper.outline.stencilRef, bodyOutline.stencilRef);
  assert.equal(upper.outline.uniforms.uCover.value, 0);
});

test("raised arm parts lift renderOrder above facial overlays and sync armFill uCover", () => {
  const bodyOutline = new ShaderMaterial({ stencilRef: 1 });
  const armFill = new ShaderMaterial({ stencilRef: 1, uniforms: { uCover: { value: 0 } } });
  const arm = createPlushArmOutline(bodyOutline, armFill, (parent, geometry, fillMat, outMat) => {
    const grp = new Group();
    const fill = new Mesh(geometry, fillMat);
    fill.renderOrder = 1;
    const out = new Mesh(geometry, outMat);
    out.renderOrder = 2;
    grp.add(fill, out);
    parent.add(grp);
    return grp;
  });
  const root = new Group();
  const part = arm.addPart(root, new BufferGeometry());
  const [fillMesh, outMesh] = part.children;

  arm.update(1);
  assert.equal(fillMesh.renderOrder, 10);
  assert.equal(outMesh.renderOrder, 11);
  assert.equal(armFill.uniforms.uCover.value, 1);

  arm.update(0);
  assert.equal(fillMesh.renderOrder, 1);
  assert.equal(outMesh.renderOrder, 2);
  assert.equal(armFill.uniforms.uCover.value, 0);
});

test("cover ink preserves high-contrast outlines and softly adapts low-contrast pastel or dark palettes", () => {
  const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

  const highFace = new Color("#fff5f0");
  const highInk = new Color("#2b1f27");
  assert.equal(deriveCoverInkColor(highFace, highInk).getHex(), highInk.getHex());

  const pastelFace = new Color("#fff6f2");
  const pastelOut = new Color("#fde8e1");
  const adaptedPastel = deriveCoverInkColor(pastelFace, pastelOut);
  assert.ok(contrast(pastelFace, adaptedPastel) >= 3.4);
  assert.ok(lum(adaptedPastel) > 0.12); //柔和加深而非突兀纯黑

  const darkFace = new Color("#15161c");
  const darkOut = new Color("#1e2028");
  const adaptedDark = deriveCoverInkColor(darkFace, darkOut);
  assert.ok(contrast(darkFace, adaptedDark) >= 3.4);
});
