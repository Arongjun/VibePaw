// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 圣诞奶娃（Santa Naiwa）雕塑级几何零穿模专项单测（与 src/pet/live3d-naiwa.js 共用同一套纯函数姿态求解）：
 * - 头部 / 白胡子 / 大圆眼 / 圣诞帽与袖管、三趾小手在常态、打字、动鼠标、AI 托腮思考、密码捂眼、贴边躲猫猫全部姿态下 headPen === 0、beardClearance > 0；
 * - 敞怀圆肚 / 外套与袖管在全部姿态下 torsoPen === 0，红绒礼物袋与袖管 / 小手 sackClearance > 0；
 * - 全部雕塑网格零 NaN、零退化三角、FLIP === 0；袖管扫掠零翻面、肩窝与手腕零折返弯钩；
 * - 旧皮肤 ID（doll / hoodie / santa_naiwa）平滑迁移零崩溃；原生圣诞帽替换规则 resolveHeadwearState 断言通过；
 * - 解剖比例严格对照奶娃裸身标准基准图（保龄球梨形一体身躯、窄顶小头、无吻部无鼻子无耳朵）。
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Euler, Group, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from "../src/vendor/three.module.js";
import {
  NAIWA_ARM,
  NAIWA_BEARD_LOBES,
  NAIWA_BODY,
  NAIWA_CAMERA,
  NAIWA_COAT,
  NAIWA_EDGE_PEEK,
  NAIWA_EYE,
  NAIWA_HAT,
  NAIWA_LAYOUT,
  NAIWA_PALETTE,
  NAIWA_POSES,
  NAIWA_SACK,
  NAIWA_SPINE,
  NAIWA_TRIM_LIMITS,
  NAIWA_VFX,
  buildNaiwaSculptGeometries,
  clampNaiwaTypeTarget,
  computeNaiwaArmPose,
  computeNaiwaMouseGoal,
  computeNaiwaShieldTarget,
  computeNaiwaThinkPose,
  evalNaiwaBeardSDF,
  evalNaiwaBezier,
  evalNaiwaBezierTangent,
  evalNaiwaAnkleGrad,
  evalNaiwaBodySDF,
  evalNaiwaEyePose,
  evalNaiwaHandSDF,
  evalNaiwaHatConeRadius,
  evalNaiwaHatCurve,
  evalNaiwaProfile,
  naiwaBodyToHat,
  naiwaHatToBody,
  evalNaiwaSackSDF,
  evalNaiwaSleeveRadius,
} from "../src/pet/live3d-naiwa.js";
import { NATIVE_HEADWEAR_RULES, createEdgePeekController, normalizeTheme, resolveHeadwearState } from "../src/pet/theme-kit.js";
import { LEGACY_LIVE3D_ALIASES } from "../src/pet/live3d.js";
import { LEGACY_SKIN_ALIASES, SKINS, resolveSkinId } from "../src/pet/skins.js";
import { getPetUiTheme } from "../src/pet-theme.js";
import { resolveBootPetSelection, resolveBootSkinId } from "../src/default-pet.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const PIVOT = new Vector3(0, NAIWA_SPINE.pivotY, NAIWA_SPINE.pivotZ);
const L = NAIWA_LAYOUT;

/* ---------- 姿态逆变换：变形空间 → 绑定空间 ---------- */
function spineInverse(p, q) {
  // 迭代求解按高度加权的脊柱弯曲逆映射（与 GPU nwSpine 同一公式）
  const out = p.clone();
  for (let k = 0; k < 4; k++) {
    const w = smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, out.y);
    const qw = new Quaternion().slerp(q, w).invert();
    out.copy(p).sub(PIVOT).applyQuaternion(qw).add(PIVOT);
  }
  return out;
}
const headInverse = (p, q) => p.clone().sub(PIVOT).applyQuaternion(q.clone().invert()).add(PIVOT);

const EYES = [-1, 1].map((s) => {
  const e = evalNaiwaEyePose(s);
  return new Vector3(e.x, e.y, e.z);
});
// 圣诞帽（帽子局部坐标）：帽冠扫掠管中心线 + 大绒球 + 厚绒帽檐圈（含柔毛起伏余量）
const HAT_SAMPLES = (() => {
  const out = [];
  for (let i = 0; i <= 32; i++) {
    const t = i / 32;
    out.push({ c: evalNaiwaHatCurve(t), r: evalNaiwaHatConeRadius(t) * 1.10 });
  }
  out.push({ c: evalNaiwaHatCurve(1), r: NAIWA_HAT.pomR * 1.12 });
  return out;
})();
function brimClearance(qHat) {
  // 椭圆环管：先求到环中心线最近点，再减去含柔毛余量的管半径
  let best = Infinity;
  for (let i = 0; i < 96; i++) {
    const th = (i / 96) * Math.PI * 2;
    const c = new Vector3(Math.cos(th) * NAIWA_HAT.brimR, 0, Math.sin(th) * NAIWA_HAT.brimRz);
    best = Math.min(best, qHat.distanceTo(c));
  }
  return best - NAIWA_HAT.brimTube * 1.22;
}
function hatClearance(pHeadBind) {
  const q = naiwaBodyToHat(pHeadBind);
  let d = brimClearance(q);
  for (const s of HAT_SAMPLES) d = Math.min(d, q.distanceTo(s.c) - s.r);
  return d;
}

/* ---------- 三趾小手表面采样（左手；右手 X 镜像） ---------- */
const HAND_PTS = (() => {
  const pts = [];
  for (let iz = 0; iz <= 10; iz++) {
    for (let iy = 0; iy <= 14; iy++) {
      for (let ix = 0; ix <= 12; ix++) {
        const x = -0.13 + (ix / 12) * 0.26;
        const y = -0.10 + (iy / 14) * 0.28;
        const z = -0.08 + (iz / 10) * 0.16;
        const d = evalNaiwaHandSDF(x, y, z);
        if (d <= 0 && d > -0.010) pts.push(new Vector3(x, y, z));
      }
    }
  }
  return pts;
})();

const sackMatrix = new Matrix4().compose(
  new Vector3(NAIWA_SACK.x, NAIWA_SACK.y, NAIWA_SACK.z),
  new Quaternion().setFromEuler(new Euler(NAIWA_SACK.rotX, NAIWA_SACK.rotY, NAIWA_SACK.rotZ)),
  new Vector3(NAIWA_SACK.scale, NAIWA_SACK.scale, NAIWA_SACK.scale),
);
const sackInv = sackMatrix.clone().invert();
function sackSDFAt(pBind, q) {
  // 礼物袋以袋身中心高度的脊柱权重刚性跟随
  const w = smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, NAIWA_SACK.y);
  const qs = new Quaternion().slerp(q, w).invert();
  const local = pBind.clone().sub(PIVOT).applyQuaternion(qs).add(PIVOT).applyMatrix4(sackInv);
  return evalNaiwaSackSDF(local.x, local.y, local.z) * NAIWA_SACK.scale;
}

/* ---------- 单一姿态审计 ---------- */
function auditPose({ q, arms }) {
  const r = { headPen: 0, torsoPen: 0, handTorsoPen: 0, minHead: Infinity, minBeard: Infinity, minEye: Infinity, minSack: Infinity, minHat: Infinity, minTorsoCenter: Infinity };
  const check = (p, isHand, radius = 0) => {
    const ph = headInverse(p, q);
    // 头部（y > 1.70 一体小头）+ 胡子 + 大圆眼
    const pb = spineInverse(p, q);
    const body = evalNaiwaBodySDF(pb.x, pb.y, pb.z) - radius;
    if (pb.y > 1.66) {
      r.minHead = Math.min(r.minHead, body);
      if (body < 0) r.headPen++;
    }
    const beard = evalNaiwaBeardSDF(ph.x, ph.y, ph.z) - radius;
    r.minBeard = Math.min(r.minBeard, beard);
    if (beard < 0) r.headPen++;
    for (const e of EYES) {
      const d = ph.distanceTo(e) - NAIWA_EYE.r - radius;
      r.minEye = Math.min(r.minEye, d);
      if (d < 0) r.headPen++;
    }
    r.minHat = Math.min(r.minHat, hatClearance(ph) - radius);
    r.minSack = Math.min(r.minSack, sackSDFAt(p, q) - radius);
    if (isHand && pb.y <= 1.66 && evalNaiwaBodySDF(pb.x, pb.y, pb.z) - NAIWA_COAT.thick < -0.004) r.handTorsoPen++;
  };
  for (const a of arms) {
    const c = a.pose.curve;
    // 袖管中心线（越过肩根后）不得进入外套 / 大圆肚
    for (let t = 0.45; t <= 1.0001; t += 0.05) {
      const p = evalNaiwaBezier(c, t);
      const pb = spineInverse(p, q);
      const d = evalNaiwaBodySDF(pb.x, pb.y, pb.z) - NAIWA_COAT.thick;
      r.minTorsoCenter = Math.min(r.minTorsoCenter, d);
      if (d < 0) r.torsoPen++;
    }
    // 袖管表面
    for (let t = 0.40; t <= 1.0001; t += 0.1) check(evalNaiwaBezier(c, t), false, evalNaiwaSleeveRadius(t));
    // 小手表面
    const mirror = a.side > 0 ? -1 : 1;
    for (const hp of HAND_PTS) {
      const p = new Vector3(hp.x * mirror, hp.y, hp.z).applyMatrix4(a.pose.hand);
      check(p, true, 0);
    }
  }
  return r;
}

function spineQ(pitch, yaw, roll) {
  return new Quaternion().setFromEuler(new Euler(pitch, yaw, roll, "YXZ"));
}
const pose = (side, goal, wd, back, q) => ({ side, pose: computeNaiwaArmPose(side, goal, wd.clone().normalize(), back.clone().normalize(), q) });
const P = NAIWA_POSES;
const v = (o, s = 1) => new Vector3(s * o.x, o.y, o.z);

function scenarios() {
  const out = [];
  const add = (name, q, arms) => out.push({ name, q, arms });
  const DOWN = new Vector3(0, -1, 0);
  for (const yaw of [-0.2, 0, 0.2]) {
    const q = spineQ(0, yaw, 0);
    add(`rest yaw=${yaw}`, q, [-1, 1].map((s) => pose(s, v(P.rest, s), new Vector3(s * 0.12, -1, 0.1), new Vector3(s * 0.55, 0, 0.85), q)));
    add(`deskIdle yaw=${yaw}`, q, [-1, 1].map((s) => pose(s, v(P.deskIdle, s), new Vector3(s * 0.12, -1, 0.1), new Vector3(s * 0.55, 0, 0.85), q)));
  }
  // 打字：整块键盘键位扫描（世界 → 身体局部，含打字下蹲与俯身）
  const drop = 0.13;
  for (const yaw of [-0.12, 0, 0.12]) {
    const q = spineQ(0.32, yaw, 0);
    for (let wx = -1.0; wx <= 1.5001; wx += 0.25) {
      for (const row of [0.5, 1.5, 2.5, 3.5, 4.5]) {
        const wz = L.z0 + row * L.unit;
        const side = wx < L.deskDx ? -1 : 1;
        for (const shiftX of [-0.3, 0, 0.3]) {
          const local = new Vector3((wx - shiftX) / L.petScale, (L.keyTop + 0.05) / L.petScale + drop, (wz - L.petZ) / L.petScale);
          const tgt = clampNaiwaTypeTarget(side, local);
          for (const lift of [0, 0.10]) {
            const g = tgt.clone();
            g.y += lift;
            const other = pose(-side, v(P.deskIdle, -side), new Vector3(-side * 0.12, -1, 0.1), new Vector3(-side * 0.55, 0, 0.85), q);
            add(`type wx=${wx.toFixed(2)} row=${row} shift=${shiftX} yaw=${yaw} lift=${lift}`, q, [pose(side, g, new Vector3(0, -0.75, 0.66), new Vector3(side * 0.25, 1, 0.1), q), other]);
          }
        }
      }
    }
  }
  // 打字悬停（双手同时悬于键盘上方）
  {
    const q = spineQ(0.32, 0, 0);
    add("type hover", q, [-1, 1].map((s) => pose(s, clampNaiwaTypeTarget(s, v(P.hover, s)), new Vector3(0, -0.6, 0.8), new Vector3(s * 0.25, 1, 0.1), q)));
  }
  // 动鼠标：居中直立不歪不蹲，左手朝小鼠标自然微抬（含光标方向 / 点击）
  {
    const mouseWorld = new Vector3(L.deskDx - L.boardW / 2 - L.mouseGap, L.kbY + 0.05, L.z0 + 1.6 * L.unit);
    for (const dirX of [-1, 0, 1]) {
      for (const dirY of [-1, 0, 1]) {
        for (const click of [0, 1]) {
          const q = spineQ(0.05, dirX * 0.2, 0);
          const ml = new Vector3(mouseWorld.x / L.petScale, mouseWorld.y / L.petScale, (mouseWorld.z - L.petZ) / L.petScale);
          const sh = new Vector3(-NAIWA_ARM.shoulderX, NAIWA_ARM.shoulderY, NAIWA_ARM.shoulderZ);
          const mg = computeNaiwaMouseGoal(ml, { dirX, dirY, click });
          const d = mg.clone().sub(sh);
          const mMax = NAIWA_ARM.length * P.mouseReach;
          if (d.length() > mMax) mg.copy(sh).addScaledVector(d, mMax / d.length());
          add(`mouse dx=${dirX} dy=${dirY} c=${click}`, q, [
            pose(-1, mg, new Vector3(-0.35, -0.70, 0.62), new Vector3(-0.1, 1, 0.15), q),
            pose(1, v(P.deskIdle, 1), new Vector3(0.12, -1, 0.1), new Vector3(0.55, 0, 0.85), q),
          ]);
        }
      }
    }
  }
  // AI 托腮思考：稳态呼吸摆动 + 抬手 / 放下过渡
  for (let i = 0; i <= 10; i++) {
    for (const t of [0, 1100, 2200, 3300, 4400]) {
      for (const breath of [-1, 1]) {
        const w = i / 10;
        const tp = computeNaiwaThinkPose({ t, breath, amt: w });
        const q = spineQ(0.04 * w, tp.spineYaw * w, tp.spineTilt * w);
        const g = v(P.deskIdle, 1).lerp(tp.pawR, w);
        g.x += tp.arcX;
        g.z += tp.arcZ;
        const wd = new Vector3(0.12, -1, 0.1).normalize().lerp(tp.wristDir, w);
        const bk = new Vector3(0.55, 0, 0.85).normalize().lerp(tp.back, w);
        add(`think w=${w} t=${t} b=${breath}`, q, [
          pose(-1, v(P.deskIdle, -1), new Vector3(-0.12, -1, 0.1), new Vector3(-0.55, 0, 0.85), q),
          pose(1, g, wd, bk, q),
        ]);
      }
    }
  }
  // 密码捂眼盾
  for (let i = 0; i <= 10; i++) {
    const w = i / 10;
    const q = spineQ(0.08 * w, 0, 0);
    add(`shield w=${w}`, q, [-1, 1].map((s) => {
      const sh = computeNaiwaShieldTarget(s, w);
      const tgt = new Vector3().copy(sh.target).sub(PIVOT).applyQuaternion(q).add(PIVOT);
      const g = v(P.deskIdle, s).lerp(tgt, w);
      g.x += sh.arcX;
      g.z += sh.arcZ;
      const wd = new Vector3(s * 0.12, -1, 0.1).normalize().lerp(sh.wristDir.clone().applyQuaternion(q), w);
      const bk = new Vector3(s * 0.55, 0, 0.85).normalize().lerp(sh.back.clone().applyQuaternion(q), w);
      return pose(s, g, wd, bk, q);
    }));
  }
  // 欢呼 / 招手 / 轻拍圆肚皮 / 伸懒腰 / 抓起
  {
    const q = spineQ(-0.06, 0, 0.04);
    add("cheer", q, [-1, 1].map((s) => pose(s, v(P.cheer, s), new Vector3(s * 0.25, 1, 0.1), new Vector3(0, 0, -1), q)));
    add("wave", spineQ(0, 0, 0.06), [pose(-1, v(P.deskIdle, -1), DOWN, new Vector3(-0.55, 0, 0.85), q), pose(1, v(P.wave, 1), new Vector3(0.2, 1, 0.1), new Vector3(0, 0, -1), q)]);
    for (const pat of [0, 0.035]) {
      const qq = spineQ(0, 0, 0.03);
      add(`belly_pat ${pat}`, qq, [-1, 1].map((s) => pose(s, new Vector3(s * P.bellyPat.x, P.bellyPat.y, P.bellyPat.z + pat), v(P.bellyPatDir, s), v(P.bellyPatBack, s), qq)));
    }
    add("grab", q, [-1, 1].map((s) => pose(s, v(P.grab, s), new Vector3(s * 0.6, -0.7, 0.1), new Vector3(s * 0.55, 0, 0.85), q)));
  }
  // 贴边躲猫猫：左右贴边、扶边、挥手、点墙、缩头
  {
    const cam = new PerspectiveCamera(NAIWA_CAMERA.fov, 560 / 520, 0.1, 60);
    cam.position.set(...NAIWA_CAMERA.pos);
    cam.lookAt(new Vector3(...NAIWA_CAMERA.look));
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
    for (const peekSide of ["left", "right"]) {
      for (const act of [null, "spy_lean", "edge_wave", "shy_duck", "edge_tap"]) {
        for (const u of [0.25, 0.5, 0.75]) {
          for (const hover of [false, true]) {
            const ep = createEdgePeekController({ camera: cam, ...NAIWA_EDGE_PEEK });
            let res = null;
            for (let k = 0; k < 160; k++) res = ep.update({ peekSide, peekHover: hover, peekActDebug: act ? { kind: act, u } : null }, 0.016, 1000 + k * 16);
            const root = new Group();
            root.position.set(res.rootX, res.rootY, L.petZ);
            root.rotation.set(0, res.rootRotY, res.rootRotZ);
            root.scale.setScalar(L.petScale);
            const body = new Group();
            root.add(body);
            root.updateMatrixWorld(true);
            const q = spineQ(0, res.headTurn * 0.55, res.headTilt * 0.6);
            const arms = ["L", "R"].map((sk) => {
              const s = sk === "L" ? -1 : 1;
              const sh = new Vector3(s * NAIWA_ARM.shoulderX, NAIWA_ARM.shoulderY, NAIWA_ARM.shoulderZ).sub(PIVOT).applyQuaternion(q).add(PIVOT);
              const g = res.getPawTarget(sk, body, sh, new Vector3(), NAIWA_ARM.length * 1.05);
              const isWall = (res.sideSign < 0 ? "L" : "R") === sk;
              const wd = isWall ? new Vector3(res.sideSign * 0.55, -0.45, 0.45) : new Vector3(s * 0.12, -1, 0.1).normalize().lerp(new Vector3(0.1, 0.9, 0.2).normalize(), res.waveAmt);
              return pose(s, g, wd, new Vector3(s * 0.55, 0, 0.85), q);
            });
            add(`peek ${peekSide} ${act} u=${u} hover=${hover}`, q, arms);
          }
        }
      }
    }
  }
  return out;
}

const GEOS = buildNaiwaSculptGeometries(false);

/* ==================== 测试 ==================== */

test("Santa Naiwa anatomy matches the naked reference (bowling-pin pear, narrow round head, no snout/nose/ears)", () => {
  assert.equal(NAIWA_PALETTE.skin, "#FFD43B");
  assert.equal(NAIWA_PALETTE.belly, "#F4E6CE");
  assert.equal(NAIWA_PALETTE.iris, "#6EC144");
  assert.equal(NAIWA_PALETTE.irisLight, "#83C45B");
  assert.equal(NAIWA_PALETTE.pawDeep, "#5E4D31");
  assert.equal(NAIWA_PALETTE.paw, "#7A6847");
  assert.equal(NAIWA_PALETTE.hat, "#C82828");
  assert.equal(NAIWA_PALETTE.belt, "#2A2320");
  assert.equal(NAIWA_PALETTE.buckle, "#D9A438");
  assert.equal(NAIWA_PALETTE.giftCream, "#F7EBD5");
  assert.equal(NAIWA_PALETTE.giftMoss, "#6B8E3D");
  const H = NAIWA_BODY.topY;
  // 基准图测得：最宽处约在 0.51H、头部（眼平面）半宽约为最宽处的 41%、肩线处约 85%、身躯底部约 0.20H（双腿占 ~20%）
  let widest = 0, widestY = 0;
  for (let y = 0.5; y < 2.1; y += 0.005) {
    const r = evalNaiwaProfile(y);
    if (r > widest) { widest = r; widestY = y; }
  }
  assert.ok(widestY / H > 0.46 && widestY / H < 0.56, `widest at ${(widestY / H).toFixed(2)}H`);
  const headR = evalNaiwaProfile(NAIWA_EYE.y);
  assert.ok(headR / widest > 0.36 && headR / widest < 0.46, `head/belly width ratio ${(headR / widest).toFixed(2)}`);
  assert.ok(NAIWA_BODY.bottomY / H > 0.17 && NAIWA_BODY.bottomY / H < 0.23, "legs occupy ~20% of the height");
  // 轮廓单调：头顶 → 最宽处单调变宽、最宽处 → 底部单调收窄（无脖颈折痕凹陷）
  let prev = 0;
  for (let y = H - 0.002; y > widestY; y -= 0.01) {
    const r = evalNaiwaProfile(y);
    assert.ok(r >= prev - 1e-6, `no neck crease at y=${y.toFixed(2)}`);
    prev = r;
  }
  // 头部正面无吻部 / 鼻子凸起：正面 z 剖面在眼睛到胡子之间平滑单调
  let lastZ = -Infinity;
  for (let y = 2.10; y >= 1.86; y -= 0.01) {
    const z = evalNaiwaBodySDF(0, y, 0) < 0 ? (() => { let lo = 0, hi = 1; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (evalNaiwaBodySDF(0, y, m) < 0) lo = m; else hi = m; } return lo; })() : 0;
    assert.ok(z >= lastZ - 1e-4, `smooth snout-free face at y=${y.toFixed(2)}`);
    lastZ = z;
  }
  const src = read("src/pet/live3d-naiwa.js");
  // 角色是「奶娃」：引擎源码中不得出现其他角色名（拼接书写，避免本测试文件自身命中全仓扫描）
  for (const banned of ["nai" + "long", "Nai" + "long", "奶" + "龙", "恐" + "龙"]) assert.ok(!src.includes(banned), `must not mention ${banned}`);
  // 大圆眼位于窄顶小头两侧、帽檐之下；胡子位于嘴线下方
  for (const s of [-1, 1]) {
    const e = evalNaiwaEyePose(s);
    assert.ok(Math.sign(e.x) === s && e.nz > 0.8);
  }
  for (const l of NAIWA_BEARD_LOBES) assert.ok(l.y + l.ry < 1.93, "beard sits under the mouth line");
  const tip = evalNaiwaHatCurve(1);
  assert.ok(tip.x > 0.3 && tip.y < evalNaiwaHatCurve(0.6).y, "hat droops toward screen-right");
  assert.ok(NAIWA_SACK.x > 0.3 && NAIWA_SACK.z < -0.5, "gift sack hangs behind the left shoulder");
});

test("all Santa Naiwa sculpt meshes are NaN-free, non-degenerate and FLIP === 0", () => {
  const report = [];
  for (const [name, geo] of Object.entries(GEOS)) {
    const pos = geo.attributes.position.array;
    const nor = geo.attributes.normal.array;
    for (let i = 0; i < pos.length; i++) assert.ok(Number.isFinite(pos[i]), `${name}: NaN position`);
    for (let i = 0; i < nor.length; i++) assert.ok(Number.isFinite(nor[i]), `${name}: NaN normal`);
    const idx = geo.index ? geo.index.array : Array.from({ length: pos.length / 3 }, (_, i) => i);
    let degenerate = 0, flips = 0;
    const a = new Vector3(), b = new Vector3(), c = new Vector3(), cr = new Vector3(), n = new Vector3();
    for (let t = 0; t < idx.length; t += 3) {
      a.fromArray(pos, idx[t] * 3); b.fromArray(pos, idx[t + 1] * 3); c.fromArray(pos, idx[t + 2] * 3);
      cr.crossVectors(b.clone().sub(a), c.clone().sub(a));
      if (!(cr.length() > 2e-10)) { degenerate++; continue; }
      n.fromArray(nor, idx[t] * 3).add(new Vector3().fromArray(nor, idx[t + 1] * 3)).add(new Vector3().fromArray(nor, idx[t + 2] * 3));
      if (cr.dot(n) < 0) flips++;
    }
    const allow = name === "hatCone" || name === "buckle" ? Math.ceil((idx.length / 3) * 0.02) : 0;
    assert.ok(degenerate <= allow, `${name}: ${degenerate} degenerate triangles`);
    assert.equal(flips, 0, `${name}: FLIP=${flips}`);
    report.push(`${name}:${idx.length / 3}`);
  }
  console.log(`[naiwa mesh gate] FLIP=0 NaN=0 tris ${report.join(" ")}`);
});

test("Santa Naiwa: headPen === 0, beardClearance > 0, torsoPen === 0, sackClearance > 0 across typing / mouse / AI thinking / shield / edge-peek / idle acts", () => {
  const all = scenarios();
  const tot = { headPen: 0, torsoPen: 0, handTorsoPen: 0, minHead: Infinity, minBeard: Infinity, minEye: Infinity, minSack: Infinity, minHat: Infinity, minTorsoCenter: Infinity };
  const bad = [];
  for (const sc of all) {
    const r = auditPose(sc);
    for (const k of ["headPen", "torsoPen", "handTorsoPen"]) tot[k] += r[k];
    for (const k of ["minHead", "minBeard", "minEye", "minSack", "minHat", "minTorsoCenter"]) tot[k] = Math.min(tot[k], r[k]);
    if (r.headPen || r.torsoPen || r.handTorsoPen || r.minSack <= 0 || r.minBeard <= 0 || r.minHat <= 0) {
      bad.push(`${sc.name}: head=${r.headPen} torso=${r.torsoPen} hand=${r.handTorsoPen} beard=${r.minBeard.toFixed(3)} eye=${r.minEye.toFixed(3)} sack=${r.minSack.toFixed(3)} hat=${r.minHat.toFixed(3)}`);
    }
  }
  console.log(
    `[naiwa pose gate] scenarios=${all.length} headPen=${tot.headPen} torsoPen=${tot.torsoPen} handTorsoPen=${tot.handTorsoPen} headClearance=${tot.minHead.toFixed(4)} beardClearance=${tot.minBeard.toFixed(4)} eyeClearance=${tot.minEye.toFixed(4)} sackClearance=${tot.minSack.toFixed(4)} hatClearance=${tot.minHat.toFixed(4)} sleeveCenterClearance=${tot.minTorsoCenter.toFixed(4)}`,
  );
  if (bad.length) {
    const byKind = {};
    for (const b of bad) byKind[b.split(" ")[0]] = (byKind[b.split(" ")[0]] || 0) + 1;
    console.log("[naiwa pose gate] violations by pose:", JSON.stringify(byKind));
    for (const k of Object.keys(byKind)) console.log("  e.g.", bad.find((b) => b.startsWith(k)));
  }
  assert.deepEqual(bad.slice(0, 10), [], `${bad.length} pose violations`);
  assert.equal(tot.headPen, 0);
  assert.equal(tot.torsoPen, 0);
  assert.equal(tot.handTorsoPen, 0);
  assert.ok(tot.minBeard > 0 && tot.minSack > 0 && tot.minHat > 0);
});

test("sleeve tubes never fold or flip (FLIP === 0), shoulder sockets stay round and wrists have zero fold-back hooks", () => {
  const all = scenarios();
  let flips = 0, worstWrist = 0, worstRatio = Infinity, worstAdvance = Infinity;
  for (const sc of all) {
    for (const a of sc.arms) {
      const c = a.pose.curve;
      const N = 40;
      let prevC = evalNaiwaBezier(c, 0), prevT = evalNaiwaBezierTangent(c, 0);
      for (let i = 1; i <= N; i++) {
        const t = i / N;
        const C = evalNaiwaBezier(c, t), T = evalNaiwaBezierTangent(c, t);
        const ds = C.distanceTo(prevC);
        const adv = C.clone().sub(prevC).dot(prevT);
        worstAdvance = Math.min(worstAdvance, adv / Math.max(ds, 1e-9));
        if (adv <= 0) flips++;
        const ang = Math.acos(clamp(T.dot(prevT), -1, 1));
        // 曲率半径 ds/dθ 必须大于袖管半径，否则内侧会自交翻面
        if (ang > 1e-5) {
          const ratio = ds / ang / evalNaiwaSleeveRadius(t);
          worstRatio = Math.min(worstRatio, ratio);
          if (ratio <= 1) {
            flips++;
            if (flips < 4) console.log(`[naiwa sleeve fold] ${sc.name} side=${a.side} t=${t.toFixed(2)} ratio=${ratio.toFixed(2)}`);
          }
        }
        prevC = C;
        prevT = T;
      }
      // 手腕：小手轴与袖管末端切线严格一致；末端切线与肩→腕弦方向不得反折
      const handUp = new Vector3(0, 1, 0).transformDirection(a.pose.hand);
      worstWrist = Math.max(worstWrist, Math.acos(clamp(handUp.dot(a.pose.endT), -1, 1)));
      const chord = c.p3.clone().sub(c.p0).normalize();
      assert.ok(a.pose.endT.dot(chord) > -0.35, `${sc.name}: wrist hook-back side=${a.side} endT=${a.pose.endT.toArray().map((x) => x.toFixed(2))} chord=${chord.toArray().map((x) => x.toFixed(2))} p0=${c.p0.toArray().map((x) => x.toFixed(2))} p3=${c.p3.toArray().map((x) => x.toFixed(2))}`);
    }
  }
  console.log(`[naiwa sleeve gate] FLIP=${flips} minCurvatureRadius/tubeRadius=${worstRatio.toFixed(2)} minAdvance=${worstAdvance.toFixed(3)} wristAxisError=${((worstWrist * 180) / Math.PI).toFixed(2)}deg`);
  assert.equal(flips, 0);
  assert.ok(worstWrist < 1e-3);
});

test("Santa hat: centred full-width brim wraps the whole crown just above the eyes (no bald forehead, zero eye occlusion)", () => {
  const brim = GEOS.hatBrim.attributes.position.array;
  // 1. 帽檐居中扶正：帽檐圈在身体空间的左右端点关于中线对称（仅微幅右倾），整体中心 |x| < 0.01
  let minX = Infinity, maxX = -Infinity, sumX = 0;
  for (let i = 0; i < brim.length; i += 3) {
    const p = naiwaHatToBody(new Vector3(brim[i], brim[i + 1], brim[i + 2]));
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    sumX += p.x;
  }
  const centre = sumX / (brim.length / 3);
  assert.ok(Math.abs(centre) < 0.01, `brim must be centred (centre x=${centre.toFixed(3)})`);
  assert.ok(Math.abs(maxX + minX) < 0.03, `brim must be symmetric (minX=${minX.toFixed(3)} maxX=${maxX.toFixed(3)})`);
  assert.ok(Math.abs(NAIWA_HAT.tiltZ) <= 0.08 && Math.abs(NAIWA_HAT.tiltX) <= 0.12, "only a slight natural tilt");
  // 2. 帽檐全宽：外缘宽于眼平面处的头宽（自然外挑），内缘压住头顶
  const headAtEyes = evalNaiwaProfile(NAIWA_EYE.y);
  assert.ok(maxX - minX > headAtEyes * 2.2, `brim must wrap the full head width (${(maxX - minX).toFixed(3)} vs head ${(headAtEyes * 2).toFixed(3)})`);
  // 3. 不露光脑门：帽檐以上的全部头顶表面都被帽冠 / 帽檐包住
  let exposed = 0, total = 0;
  for (let y = 2.0; y <= NAIWA_BODY.topY; y += 0.004) {
    const r = evalNaiwaProfile(y);
    for (let a = 0; a < Math.PI * 2; a += 0.08) {
      const hp = naiwaBodyToHat(new Vector3(Math.cos(a) * r, y, Math.sin(a) * r * 0.96));
      if (hp.y < -NAIWA_HAT.brimTube * 0.9) continue;
      total++;
      let covered = brimClearance(hp) < 0;
      for (let t = 0; t <= 1 && !covered; t += 0.02) covered = hp.distanceTo(evalNaiwaHatCurve(t)) < evalNaiwaHatConeRadius(t);
      if (!covered) exposed++;
    }
  }
  assert.ok(total > 200);
  assert.equal(exposed, 0, `${exposed}/${total} bald head-top samples exposed`);
  // 4. 零遮眼：帽檐与大圆眼 3D 零接触，且帽檐下沿位于眼顶之上（紧贴上方一点点）
  for (const s of [-1, 1]) {
    const e = evalNaiwaEyePose(s);
    const ec = new Vector3(e.x, e.y, e.z);
    let minD = Infinity, lowest = Infinity;
    for (let i = 0; i < brim.length; i += 3) {
      const p = naiwaHatToBody(new Vector3(brim[i], brim[i + 1], brim[i + 2]));
      minD = Math.min(minD, p.distanceTo(ec) - NAIWA_EYE.r);
      if (Math.abs(p.x - ec.x) < NAIWA_EYE.r && p.z > 0) lowest = Math.min(lowest, p.y);
    }
    const gap = lowest - (e.y + NAIWA_EYE.r);
    assert.ok(minD > 0.005, `eye ${s}: brim must not touch the eye (${minD.toFixed(4)})`);
    assert.ok(gap > 0.004 && gap < 0.05, `eye ${s}: brim sits just above the eye (gap=${gap.toFixed(4)})`);
    console.log(`[naiwa hat gate] eye=${s} eyeClearance=${minD.toFixed(4)} brimGapAboveEye=${gap.toFixed(4)}`);
  }
  console.log(`[naiwa hat gate] brimWidth=${(maxX - minX).toFixed(3)} headWidthAtEyes=${(headAtEyes * 2).toFixed(3)} centreX=${centre.toFixed(4)} baldExposed=${exposed}/${total}`);
});

test("legacy Hoodie Doll IDs (doll / hoodie / santa_naiwa) migrate to Santa Naiwa with zero crashes", () => {
  const ids = SKINS.map((s) => s.id);
  assert.ok(ids.includes("naiwa"));
  assert.ok(!ids.includes("doll"));
  assert.equal(ids.length, 7);
  const naiwa = SKINS.find((s) => s.id === "naiwa");
  assert.equal(naiwa.name, "圣诞奶娃");
  assert.equal(naiwa.live3d, "naiwa");
  for (const legacy of ["doll", "hoodie", "santa_naiwa"]) {
    assert.equal(LEGACY_SKIN_ALIASES[legacy], "naiwa");
    assert.equal(resolveSkinId(legacy), "naiwa");
    assert.equal(LEGACY_LIVE3D_ALIASES[legacy], "naiwa");
    assert.deepEqual(resolveBootSkinId({ savedSkin: legacy, hadPriorInstall: true, skinIds: ids }), { skinId: "naiwa", persist: true });
    assert.equal(getPetUiTheme(legacy).id, "naiwa");
    assert.equal(normalizeTheme({ skin: legacy, accessory: "crown" }).skin, "naiwa");
    assert.equal(resolveHeadwearState(legacy, "crown").hideNative, true);
  }
  const store = new Map([["vibepaw.skin", "doll"]]);
  const st = { get length() { return store.size; }, key: (i) => [...store.keys()][i] ?? null, getItem: (k) => store.get(k) ?? null };
  assert.deepEqual(resolveBootPetSelection(st, ids), { skin: "naiwa", activeCustomPetId: "" });
  assert.deepEqual(resolveBootSkinId({ savedSkin: "naiwa", skinIds: ids }), { skinId: "naiwa", persist: false });
  assert.deepEqual(resolveBootSkinId({ savedSkin: "bogus", skinIds: ids }), { skinId: "capybara", persist: true });
  assert.ok(!fs.existsSync(path.join(ROOT, "src/pet/live3d-doll.js")));
  assert.match(read("src/pet/live3d.js"), /naiwa: \(\) => import\("\.\/live3d-naiwa\.js"\)/);
  for (const rel of ["scripts/sync-demo.mjs", "scripts/check.mjs"]) {
    assert.match(read(rel), /"pet\/live3d-naiwa\.js"/);
    assert.doesNotMatch(read(rel), /live3d-doll/);
  }
  assert.match(read("src/app.js"), /const id = resolveSkinId\(rawId\);/);
  assert.equal(getPetUiTheme("naiwa").vars["--vp-accent"], "#C83E32");
});

test("native Santa hat is stowed under crown / headphones / halo and restored when removed", () => {
  assert.equal(NATIVE_HEADWEAR_RULES.naiwa.nativeId, "santa_hat");
  for (const acc of ["crown", "headphones", "halo"]) {
    const st = resolveHeadwearState("naiwa", acc);
    assert.equal(st.hasNative, true);
    assert.equal(st.hideNative, true, `${acc} must stow the Santa hat`);
  }
  for (const acc of ["none", "visor", "bogus"]) assert.equal(resolveHeadwearState("naiwa", acc).hideNative, false);
  const src = read("src/pet/live3d-naiwa.js");
  assert.match(src, /skinId: "naiwa"/);
  assert.match(src, /hat\.visible = !hw\.hideNative;/);
  // 帽子被收起时跳过“晃绒球”待机动作
  assert.match(src, /ACTS\.filter\(\(k\) => k !== "pom_shake" \|\| hat\.visible\)/);
});

test("Santa Naiwa wires the full VibePaw action set", () => {
  const src = read("src/pet/live3d-naiwa.js");
  for (const token of ["shouldActivateAiThinking", "createEdgePeekController", "createThemeController", "createKeyboardReveal", "createIpVfxController", "createDesignerMouse3D", "belly_pat", "pom_shake", "doze", "shield", "petting", "celebrateAt"]) {
    assert.ok(src.includes(token), `missing ${token}`);
  }
});

test("coat trim: buckle window shows only black belt + gold pin, front-edge fur tucks in at the belt top", () => {
  const c = NAIWA_COAT;
  const T = NAIWA_TRIM_LIMITS;
  const beltTop = c.beltY + c.beltH * 0.5, beltBot = c.beltY - c.beltH * 0.5;
  // 金扣镂空框（内孔半高 0.031、外框半宽 0.075 + 倒角）
  const holeBot = c.beltY - 0.031, buckleHalfW = 0.082;
  assert.ok(T.seamStartY < beltBot && T.seamStartY < holeBot, "centre seam starts below the belt / buckle window");
  assert.ok(T.arcStartY > c.beltY && T.arcStartY < beltTop, "front-edge arcs end inside the belt's upper half");
  const pos = GEOS.trim.attributes.position.array;
  let seamTop = -Infinity, arcLow = Infinity, inWindow = 0;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1];
    if (Math.abs(x) < buckleHalfW) {
      seamTop = Math.max(seamTop, y);
      if (y > holeBot && y < c.beltY + 0.031) inWindow++;
    } else if (y < c.collarY - 0.1) arcLow = Math.min(arcLow, y);
  }
  console.log(`[naiwa trim gate] seamTop=${seamTop.toFixed(4)} beltBottom=${beltBot.toFixed(4)} buckleWindow=${inWindow} arcLowest=${arcLow.toFixed(4)} beltY=${c.beltY}`);
  assert.equal(inWindow, 0, "zero white fur inside the buckle window");
  assert.ok(seamTop <= T.seamStartY + 0.002, `seam top ${seamTop.toFixed(4)} must stay below the belt`);
  assert.ok(arcLow > c.beltY, `front-edge arcs must not reach the buckle line (${arcLow.toFixed(4)})`);
});

test("AI thinking: paw stays below both green iris rings with a clear cheek gap, bubbles float clear of the pompom", () => {
  const cam = new PerspectiveCamera(NAIWA_CAMERA.fov, 560 / 520, 0.1, 60);
  cam.position.set(...NAIWA_CAMERA.pos);
  cam.lookAt(new Vector3(...NAIWA_CAMERA.look));
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  const toScreen = (p) => {
    const s = p.clone().add(new Vector3(0, 0, L.petZ)).project(cam);
    return new Vector3(s.x * (560 / 520), s.y, 0);
  };
  let minGapY = Infinity, minScreenGap = Infinity, minBubbleGap = Infinity;
  for (const t of [0, 1100, 2200, 3300, 4400]) {
    for (const breath of [-1, 1]) {
      const tp = computeNaiwaThinkPose({ t, breath, amt: 1 });
      const q = spineQ(0.04, tp.spineYaw, tp.spineTilt);
      const pose = computeNaiwaArmPose(1, tp.pawR.clone(), tp.wristDir.clone(), tp.back.clone(), q);
      const qi = q.clone().invert();
      for (const side of [-1, 1]) {
        const e = evalNaiwaEyePose(side);
        const ec = new Vector3(e.x, e.y, e.z);
        const ecW = ec.clone().sub(PIVOT).applyQuaternion(q).add(PIVOT);
        const es = toScreen(ecW);
        const er = Math.abs(toScreen(ecW.clone().add(new Vector3(0, NAIWA_EYE.r, 0))).y - es.y);
        for (const hp of HAND_PTS) {
          const p = new Vector3(-hp.x, hp.y, hp.z).applyMatrix4(pose.hand);
          const ph = p.clone().sub(PIVOT).applyQuaternion(qi).add(PIVOT);
          if (Math.abs(ph.x - ec.x) < NAIWA_EYE.r + 0.03) minGapY = Math.min(minGapY, ec.y - NAIWA_EYE.r - ph.y);
          minScreenGap = Math.min(minScreenGap, toScreen(p).distanceTo(es) / er - 1);
        }
      }
      // 思考泡（与 theme-kit createIpVfxController 同一公式，含 ±0.05 摆动）vs 帽顶白绒球
      const head = new Vector3(0, 1.98, 0).sub(PIVOT).applyQuaternion(q).add(PIVOT);
      const pom = naiwaHatToBody(evalNaiwaHatCurve(1)).sub(PIVOT).applyQuaternion(q).add(PIVOT);
      const ps = toScreen(pom);
      const pr = Math.abs(toScreen(pom.clone().add(new Vector3(0, NAIWA_HAT.pomR * 1.12, 0))).y - ps.y);
      const k = NAIWA_VFX.scale;
      const ax = head.x + NAIWA_VFX.offsetX * k, ay = head.y + NAIWA_VFX.offsetY * k, az = head.z + 0.30 * k;
      for (let i = 0; i < 2; i++) {
        for (let bp = 0; bp <= 1.0001; bp += 0.05) {
          for (const wob of [-0.05, 0.05]) {
            const b = new Vector3(ax + ((i === 0 ? 0.04 : 0.22) + bp * NAIWA_VFX.driftX * 0.68 + wob) * k, ay + (-0.06 + bp * NAIWA_VFX.driftY * 0.92) * k, az + (0.10 + bp * 0.12) * k);
            const bs = toScreen(b);
            const br = Math.abs(toScreen(b.clone().add(new Vector3(0, (0.11 + 0.12 * bp) * k * 0.5, 0))).y - bs.y);
            minBubbleGap = Math.min(minBubbleGap, bs.distanceTo(ps) - pr - br);
          }
        }
      }
    }
  }
  console.log(`[naiwa think gate] pawBelowIris=${minGapY.toFixed(4)} pawToIrisScreenGap=${minScreenGap.toFixed(2)}xR bubbleToPompomGap=${minBubbleGap.toFixed(4)}`);
  assert.ok(minGapY > 0.02, `paw must stay clearly below the iris rings (${minGapY.toFixed(4)})`);
  assert.ok(minScreenGap > 0.8, `paw must leave a clear cheek gap on screen (${minScreenGap.toFixed(2)} eye radii)`);
  assert.ok(minBubbleGap > 0.01, `thought bubbles must not overlap the pompom (${minBubbleGap.toFixed(4)})`);
});

test("ankle blend: leg tube and foot share one height-based gradient (no colour step at the ankle)", () => {
  for (let h = -0.08; h <= 0.30; h += 0.01) {
    const a = evalNaiwaAnkleGrad(h), b = evalNaiwaAnkleGrad(h + 0.01);
    assert.ok(b <= a + 1e-9 && a - b < 0.08, `smooth monotone blend at h=${h.toFixed(2)}`);
  }
  assert.ok(evalNaiwaAnkleGrad(0.30) === 0 && evalNaiwaAnkleGrad(-0.07) === 1);
  const src = read("src/pet/live3d-naiwa.js");
  assert.match(src, /\(u, py = evalNaiwaBezier\(c, u, legGradP\)\.y\) => evalNaiwaAnkleGrad\(py - ankle\.y\)/);
  assert.match(src, /gradientLimbMaterial\(\{ ao: false, ankleHeight: true \}\)/);
  assert.match(src, /lg\.footMat\.uniforms\.uUp\.value/);
});

test("mouse paw: gentle horizontal tracking keeps the three-toe paw centred over the mouse", () => {
  assert.ok(P.mouseSwayX > 0 && P.mouseSwayX < 0.04);
  const base = computeNaiwaMouseGoal(new Vector3(-1.4, 0.5, 0.8));
  for (const dirX of [-1, 1]) {
    const g = computeNaiwaMouseGoal(new Vector3(-1.4, 0.5, 0.8), { dirX });
    assert.ok(Math.abs(g.x - base.x - dirX * P.mouseSwayX) < 1e-9);
  }
});
