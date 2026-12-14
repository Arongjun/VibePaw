// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 圣诞奶蛙（Santa Naiwa）1:1 雕塑级几何零穿模专项单测（与 src/pet/live3d-naiwa.js 共用同一套纯函数姿态求解）：
 * - 解剖 / 配色 1:1 对照图 1（裸身）+ 图 2（圣诞版）：饱满圆润拇指状穹顶头、暖橄榄绿大眼 + 黑亮大瞳、轻弧嘴线 + 上宽下收的云朵胡、贴头圣诞帽、
 * - 侧身待机主相机投影头帽像素地标 1:1 对齐圣诞奶蛙原图（额高 / 帽檐倾角 / 帽尾外飘角 / 绒球 / 嘴线后端）；光滑厚毛毡帽檐与绒球、帽身仅 1 道弯折褶、
 *   交叠披肩围领、敞怀圆挺大肚皮、扣下短绒接下摆、黑亮皮带 + 金扣镂空零白绒、四指肉爪 / 外八三趾脚；
 * - 图 2 同款 3/4 朝左侧身待机（yaw -28°~-36°，右手扶肚、左手攥袋口）与打字 / 动鼠标平滑回正、袋口束口褶自然垂搭左肩；
 * - 侧身待机 / 打字 / 动鼠标 / AI 托腮 / 密码捂眼 / 贴边躲猫猫 / 待机小动作全部姿态 headPen === 0、torsoPen === 0、handTorsoPen === 0；
 * - 全部雕塑网格零 NaN、零退化三角、FLIP === 0；袖管扫掠零翻面、肩窝与手腕零折返弯钩；
 * - 键盘抬到站立桌高度：外套 / 皮带 / 金扣与键盘零相交，外八三趾脚掌在键盘下方完整露出（零遮挡）；
 * - 旧皮肤 ID（doll / hoodie / santa_naiwa）平滑迁移零崩溃；原生圣诞帽替换规则 resolveHeadwearState 断言通过。
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { bindPetSnow } from "../src/pet-snow.js";
import { Euler, Group, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from "../src/vendor/three.module.js";
import {
  sampleNaiwaHatSnow,
  NAIWA_ANKLE_GRAD,
  NAIWA_ARM,
  NAIWA_BEARD_LOBES,
  NAIWA_BELLY,
  NAIWA_BODY,
  NAIWA_BUCKLE,
  NAIWA_CAMERA,
  NAIWA_COAT,
  NAIWA_COLLAR,
  NAIWA_DESK,
  NAIWA_LIP,
  NAIWA_EDGE_PEEK,
  NAIWA_EYE,
  NAIWA_FRONT_EDGE_MAIN,
  NAIWA_FRONT_EDGE_NEAR,
  NAIWA_GIFTS,
  NAIWA_HAT,
  NAIWA_LAYOUT,
  NAIWA_LEG,
  NAIWA_MOUSE,
  NAIWA_MOUTH,
  NAIWA_NECK,
  NAIWA_PALETTE,
  NAIWA_POSES,
  NAIWA_SACK,
  NAIWA_SACK_NECK,
  NAIWA_SPINE,
  NAIWA_STANCE,
  NAIWA_STANCE_RATE,
  NAIWA_TRIM_LIMITS,
  NAIWA_TYPING,
  NAIWA_VFX,
  applyNaiwaSpine,
  buildNaiwaSculptGeometries,
  clampNaiwaTypeTarget,
  NAIWA_BELLY_PAT,
  computeNaiwaArmPose,
  computeNaiwaBellyPatPoses,
  computeNaiwaMouseGoal,
  computeNaiwaShieldTarget,
  computeNaiwaStancePose,
  computeNaiwaThinkPose,
  evalNaiwaAnkleGrad,
  evalNaiwaBeardSDF,
  evalNaiwaBezier,
  evalNaiwaBezierTangent,
  evalNaiwaBodyFrontZ,
  evalNaiwaBodySDF,
  evalNaiwaCoatSDF,
  evalNaiwaDepth,
  evalNaiwaEyePose,
  evalNaiwaHeadShift,
  evalNaiwaHatConeRadius,
  evalNaiwaHatCurve,
  evalNaiwaHatSDF,
  evalNaiwaBrimCenter,
  evalNaiwaLegRadius,
  evalNaiwaPompomCenter,
  evalNaiwaProfile,
  evalNaiwaSackBunchSDF,
  evalNaiwaSackNeckCurve,
  evalNaiwaSackNeckRadius,
  evalNaiwaSackSDF,
  evalNaiwaSackShellSDF,
  evalNaiwaSackCavitySDF,
  evalNaiwaSackFold,
  evalNaiwaSackBunchCrease,
  evalNaiwaHatFold,
  buildNaiwaGiftGeometry,
  NAIWA_GIFT_CRAFT,
  NAIWA_HAT_FOLDS,
  NAIWA_SACK_DETAIL,
  evalNaiwaSleeveRadius,
  evalNaiwaTrimBeltLift,
  isInNaiwaCoatOpening,
  naiwaBodyToHat,
  naiwaDeformInverse,
  naiwaHandCurlPoint,
  naiwaHandSurfacePoints,
  naiwaHatToBody,
  naiwaKeyWorld,
  naiwaSackBunchMatrix,
  naiwaShoulderPleat,
  naiwaShoulderRadius,
  naiwaPawWink,
  naiwaSackToBody,
  naiwaShouldStandSideways,
  naiwaDeskDemand,
  selectNaiwaAnonymousTap,
  naiwaDeskRevealSettled,
  stepNaiwaDeskReveal,
  NAIWA_MOUSE_INTENT,
  NAIWA_CURSOR_LOOK,
  createNaiwaMouseIntent,
  stepNaiwaMouseIntent,
  naiwaCursorLook,
  naiwaStanceRate,
  naiwaIdleGaze,
  naiwaFollowPose,
  naiwaVisiblePupil,
} from "../src/pet/live3d-naiwa.js";
import { NATIVE_HEADWEAR_RULES, createDesignerMouse3D, createEdgePeekController, normalizeTheme, resolveHeadwearState } from "../src/pet/theme-kit.js";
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
const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const PIVOT = V(0, NAIWA_SPINE.pivotY, NAIWA_SPINE.pivotZ);
const L = NAIWA_LAYOUT;
const P = NAIWA_POSES;
const IDQ = new Quaternion();
const NECK_STANCE = new Quaternion().setFromAxisAngle(V(0, 1, 0), NAIWA_STANCE.neckYaw);
const neckAt = (w) => new Quaternion().slerp(NECK_STANCE, w);
const spineQ = (pitch, yaw, roll) => new Quaternion().setFromEuler(new Euler(pitch, yaw, roll, "YXZ"));
const fmt = (v, d = 3) => v.toArray().map((x) => x.toFixed(d)).join(",");

const STANCE = computeNaiwaStancePose();
const GEOS = buildNaiwaSculptGeometries(false);

/* ---------- 头部刚体（眼 / 帽）与胡子：绑定空间坐标 ---------- */
const EYES = [-1, 1].map((s) => {
  const e = evalNaiwaEyePose(s);
  return V(e.x, e.y, e.z);
});
const POM_HAT = evalNaiwaPompomCenter(V());
function brimClearance(qHat) {
  let best = Infinity;
  for (let i = 0; i < 96; i++) {
    const th = (i / 96) * Math.PI * 2;
    best = Math.min(best, qHat.distanceTo(evalNaiwaBrimCenter(th)));
  }
  return best - NAIWA_HAT.brimTube * 1.22;
}
function hatClearance(pHeadBind) {
  const q = naiwaBodyToHat(pHeadBind);
  if (q.length() > 1.1) return q.length() - 0.9;
  let d = brimClearance(q);
  d = Math.min(d, evalNaiwaHatSDF(q.x, q.y, q.z) - 0.006);
  return Math.min(d, q.distanceTo(POM_HAT) - NAIWA_HAT.pomR * 1.10);
}

/* ---------- 白绒边 / 披肩领圈：胶囊链（中心线 + 逐截面最大半径） ---------- */
const TUBES = ["trim", "collar"].flatMap((k) => GEOS[k].userData.tubes.map((t) => {
  const c = t.centers.map((a) => V(...a));
  const lo = V(Infinity, Infinity, Infinity), hi = V(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < c.length; i++) {
    lo.min(c[i].clone().subScalar(t.rMax[i]));
    hi.max(c[i].clone().addScalar(t.rMax[i]));
  }
  return { name: k, c, r: t.rMax, lo, hi };
}));
function capsuleChainSDF(p, c, r) {
  let best = Infinity;
  for (let i = 0; i < c.length - 1; i++) {
    const a = c[i], b = c[i + 1];
    const ab = b.clone().sub(a);
    const h = clamp(p.clone().sub(a).dot(ab) / (ab.lengthSq() + 1e-12), 0, 1);
    best = Math.min(best, p.distanceTo(a.clone().addScaledVector(ab, h)) - (r[i] + (r[i + 1] - r[i]) * h));
  }
  return best;
}
let TRIM_HIT = "";
function trimSDF(pb) {
  let d = Infinity;
  for (const t of TUBES) {
    if (pb.x < t.lo.x - 0.05 || pb.y < t.lo.y - 0.05 || pb.z < t.lo.z - 0.05 || pb.x > t.hi.x + 0.05 || pb.y > t.hi.y + 0.05 || pb.z > t.hi.z + 0.05) continue;
    const dt = capsuleChainSDF(pb, t.c, t.r);
    if (dt < d) {
      d = dt;
      if (dt < 0) TRIM_HIT = `${t.name}@${fmt(pb, 2)}`;
    }
  }
  return d;
}

/* ---------- 礼物袋 / 袋口束口褶 / 束结 ---------- */
const sackMatrix = new Matrix4().compose(
  V(NAIWA_SACK.x, NAIWA_SACK.y, NAIWA_SACK.z),
  new Quaternion().setFromEuler(new Euler(NAIWA_SACK.rotX, NAIWA_SACK.rotY, NAIWA_SACK.rotZ)),
  V(NAIWA_SACK.scale, NAIWA_SACK.scale, NAIWA_SACK.scale),
);
const sackInv = sackMatrix.clone().invert();
function sackSDFAt(p, q) {
  // 礼物袋以袋身中心高度的脊柱权重刚性跟随
  const qs = new Quaternion().slerp(q, smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, NAIWA_SACK.y)).invert();
  const local = p.clone().sub(PIVOT).applyQuaternion(qs).add(PIVOT).applyMatrix4(sackInv);
  return evalNaiwaSackSDF(local.x, local.y, local.z) * NAIWA_SACK.scale;
}
const NECK_CACHE = new Map();
function neckShape(hold) {
  const key = hold.toFixed(3);
  if (!NECK_CACHE.has(key)) {
    const curve = evalNaiwaSackNeckCurve(hold);
    const c = [], r = [];
    for (let i = 0; i <= 40; i++) {
      c.push(curve.getPoint(i / 40));
      r.push(evalNaiwaSackNeckRadius(i / 40) * 1.07);
    }
    const bunchM = naiwaSackBunchMatrix(hold);
    NECK_CACHE.set(key, { c, r, bunchM, bunchInv: bunchM.clone().invert(), bunchC: V().setFromMatrixPosition(bunchM) });
  }
  return NECK_CACHE.get(key);
}
/** 袋口束口褶（布管 + 束结布褶尾）SDF：p 为绑定空间（引擎中二者随脊柱弯曲，此处在绑定空间求值）。 */
function neckSDF(pb, hold, { bunch = true } = {}) {
  const N = neckShape(hold);
  // 布管起段（u < 0.15）藏在礼物袋袋口内；攥握时布管末段（u > 0.75）钻进拳心攥住的束结，随束结一起豁免
  const end = bunch ? N.c.length : 31;
  let d = capsuleChainSDF(pb, N.c.slice(6, end), N.r.slice(6, end));
  if (bunch && pb.distanceTo(N.bunchC) < 0.5) {
    const l = pb.clone().applyMatrix4(N.bunchInv);
    d = Math.min(d, evalNaiwaSackBunchSDF(l.x, l.y, l.z));
  }
  return d;
}

/* ---------- 小肉爪表面采样（含四指弯曲；左手局部，右手 X 镜像） ---------- */
const HAND_PTS = naiwaHandSurfacePoints();
const curledHand = (curl) => HAND_PTS.map((h) => naiwaHandCurlPoint(h, curl, V()));
const HAND_CACHE = new Map();
const handAt = (curl) => {
  const k = curl.toFixed(3);
  if (!HAND_CACHE.has(k)) HAND_CACHE.set(k, curledHand(curl));
  return HAND_CACHE.get(k);
};

/* ---------- 单一姿态审计 ---------- */
function auditPose(sc) {
  const { q, arms } = sc;
  const neck = sc.neck || IDQ;
  const hold = sc.hold ?? 0;
  const r = { headPen: 0, torsoPen: 0, handTorsoPen: 0, neckPen: 0, minHead: Infinity, minBeard: Infinity, minEye: Infinity, minSack: Infinity, minHat: Infinity, minTorsoCenter: Infinity, minHandBody: Infinity, minHandCoat: Infinity, minHandTrim: Infinity, minNeck: Infinity };
  const check = (p, { isHand = false, radius = 0, skipBunch = false } = {}) => {
    const ph = naiwaDeformInverse(p, q, neck, V());
    const pb = naiwaDeformInverse(p, q, null, V());
    const body = evalNaiwaBodySDF(ph.x, ph.y, ph.z) - radius;
    if (ph.y > 1.62) {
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
    const nk = neckSDF(pb, hold, { bunch: !skipBunch }) - radius;
    r.minNeck = Math.min(r.minNeck, nk);
    if (nk < 0) r.neckPen++;
    if (isHand) {
      const coat = evalNaiwaCoatSDF(pb.x, pb.y, pb.z);
      const tr = trimSDF(pb);
      // 皮带外表面（与 buildBelt 同一鼓起剖面）
      const hn = (pb.y - NAIWA_COAT.beltY) / (NAIWA_COAT.beltH * 0.5);
      const inBelt = Math.abs(hn) < 1 && evalNaiwaBodySDF(pb.x, pb.y, pb.z) - NAIWA_COAT.thick < 0.006 + 0.022 * Math.pow(Math.max(0, 1 - hn * hn), 0.35);
      r.minHandBody = Math.min(r.minHandBody, body);
      r.minHandCoat = Math.min(r.minHandCoat, coat);
      if (tr < r.minHandTrim && tr < 0) r.trimHit = TRIM_HIT;
      r.minHandTrim = Math.min(r.minHandTrim, tr);
      if (body < 0 || coat < 0 || tr < 0 || inBelt) r.handTorsoPen++;
    }
  };
  for (const a of arms) {
    const c = a.pose.curve;
    // 袖管中心线（越过肩根后）不得进入外套 / 大圆肚
    for (let t = 0.45; t <= 1.0001; t += 0.05) {
      const p = evalNaiwaBezier(c, t);
      const pb = naiwaDeformInverse(p, q, null, V());
      const d = evalNaiwaBodySDF(pb.x, pb.y, pb.z) - NAIWA_COAT.thick;
      r.minTorsoCenter = Math.min(r.minTorsoCenter, d);
      if (d < 0) r.torsoPen++;
    }
    // 袖管表面（攥袋口时袖口紧挨束结：袖口段不计束结）
    for (let t = 0.40; t <= 1.0001; t += 0.1) check(evalNaiwaBezier(c, t), { radius: evalNaiwaSleeveRadius(t, a.pose.bellyW), skipBunch: a.grip && t > 0.75 });
    // 小肉爪表面（攥袋口的左手按设计握住束结：只豁免束结，袋口布管仍需零穿插）
    const mirror = a.side > 0 ? -1 : 1;
    for (const hp of handAt(a.curl ?? 0.22)) check(V(hp.x * mirror, hp.y, hp.z).applyMatrix4(a.pose.hand), { isHand: true, skipBunch: !!a.grip });
  }
  return r;
}

const armPose = (side, goal, wd, back, q, opts = null) => ({ side, pose: computeNaiwaArmPose(side, goal, wd.clone().normalize(), back.clone().normalize(), q, opts) });
const v = (o, s = 1) => V(s * o.x, o.y, o.z);
const sq = (q, p) => new Quaternion().slerp(q, smooth(NAIWA_SPINE.y0, NAIWA_SPINE.y1, p.y));

/** 侧身待机双臂（与引擎同一混合：w = 侧身权重，0 = 正面桌前 / 自然垂放）。 */
function stanceArms(q, w, base) {
  const out = [];
  for (const s of [-1, 1]) {
    const isBelly = s < 0;
    const gp = isBelly ? STANCE.bellyGoal : STANCE.gripGoal;
    const goal = v(base, s).lerp(applyNaiwaSpine(gp, q, V()), w);
    goal.addScaledVector(isBelly ? STANCE.bellyArc : STANCE.gripArc, Math.sin(Math.PI * w));
    const wd = V(s * 0.12, -1, 0.1).normalize().lerp((isBelly ? STANCE.bellyUp : STANCE.gripUp).clone().applyQuaternion(sq(q, gp)), w);
    const bk = V(s * 0.55, 0, 0.85).normalize().lerp((isBelly ? STANCE.bellyBack : STANCE.gripBack).clone().applyQuaternion(sq(q, gp)), w);
    const opts = isBelly ? { bellyW: w } : { elbow: applyNaiwaSpine(STANCE.gripElbow, q, V()), elbowW: STANCE.gripElbowW * w * w };
    const a = armPose(s, goal, wd, bk, q, opts);
    a.curl = 0.22 + ((isBelly ? NAIWA_STANCE.bellyCurl : NAIWA_STANCE.gripCurl) - 0.22) * w;
    a.grip = !isBelly && w > 0.6;
    out.push(a);
  }
  return out;
}

function scenarios() {
  const out = [];
  const add = (name, q, arms, extra = {}) => out.push({ name, q, arms, ...extra });
  const DOWN = V(0, -1, 0);
  // 图 2 同款侧身待机（稳态呼吸 / 光标跟随轻转 / 轻拍肚皮）+ 侧身 ↔ 回正全过渡
  for (const yaw of [-0.06, 0, 0.06]) {
    for (const roll of [-0.012, 0.012]) {
      const q = spineQ(0.008, yaw, roll);
      add(`stance yaw=${yaw} roll=${roll}`, q, stanceArms(q, 1, P.deskIdle), { neck: NECK_STANCE, hold: 1 });
    }
  }
  for (let i = 0; i <= 10; i++) {
    const w = i / 10;
    const ws = w * w * (3 - 2 * w);
    for (const base of [P.deskIdle, P.rest]) {
      const q = spineQ(0.0, 0, 0);
      add(`stance blend w=${w} base=${base === P.rest ? "rest" : "desk"}`, q, stanceArms(q, ws, base), { neck: neckAt(ws), hold: ws });
    }
  }
  for (const pat of [0, 0.03]) {
    const q = spineQ(0, 0, 0.02);
    const arms = stanceArms(q, 1, P.deskIdle);
    const g = applyNaiwaSpine(STANCE.bellyGoal, q, V()).addScaledVector(STANCE.bellyNormal, pat);
    arms[0] = { ...armPose(-1, g, STANCE.bellyUp, STANCE.bellyBack, q, { bellyW: 1 }), curl: NAIWA_STANCE.bellyCurl };
    add(`stance belly_pat ${pat}`, q, arms, { neck: NECK_STANCE, hold: 1 });
  }
  for (const yaw of [-0.2, 0, 0.2]) {
    const q = spineQ(0, yaw, 0);
    add(`rest yaw=${yaw}`, q, [-1, 1].map((s) => armPose(s, v(P.rest, s), V(s * 0.12, -1, 0.1), V(s * 0.55, 0, 0.85), q)));
    add(`deskIdle yaw=${yaw}`, q, [-1, 1].map((s) => armPose(s, v(P.deskIdle, s), V(s * 0.12, -1, 0.1), V(s * 0.55, 0, 0.85), q)));
  }
  // 新增抬头 / 右转：胡子与垂臂（有桌和无桌）仍须分离。
  for (const [dx, dy] of [[0, -5], [5, 0], [4, -5], [-4, -5]]) {
    const { pose } = settledLook(dx, dy);
    for (const base of [P.deskIdle, P.rest]) {
      add(`look dx=${dx} dy=${dy}`, pose.spine, stanceArms(pose.spine, 0, base), { neck: pose.neck });
    }
  }
  // 打字：整块（缩放后的站立桌）键盘键位扫描（世界 → 身体局部，含打字下沉与俯身、打字臂展）
  const rows = [0.5, 1.5, 2.5, 3.5, 4.5];
  for (const yaw of [-0.12, 0, 0.12]) {
    const q = spineQ(NAIWA_TYPING.pitch, yaw, 0);
    for (let xl = -1.2; xl <= 1.7001; xl += 0.29) {
      for (const row of rows) {
        const kw = naiwaKeyWorld(xl, L.z0 + row * L.unit);
        const side = kw.x < L.deskDx * L.kbScale ? -1 : 1;
        for (const shiftX of [-0.3, 0, 0.3]) {
          const local = V((kw.x - shiftX) / L.petScale, (L.keyTop + 0.05) / L.petScale + NAIWA_TYPING.drop, (kw.z - L.petZ) / L.petScale);
          const tgt = clampNaiwaTypeTarget(side, local);
          for (const lift of [0, 0.10]) {
            const g = tgt.clone();
            g.y += lift;
            const other = armPose(-side, v(P.deskIdle, -side), V(-side * 0.12, -1, 0.1), V(-side * 0.55, 0, 0.85), q, { reach: NAIWA_TYPING.reach });
            add(`type xl=${xl.toFixed(2)} row=${row} shift=${shiftX} yaw=${yaw} lift=${lift}`, q, [armPose(side, g, V(0, -0.75, 0.66), V(side * 0.25, 1, 0.1), q, { reach: NAIWA_TYPING.reach }), other]);
          }
        }
      }
    }
  }
  {
    const q = spineQ(NAIWA_TYPING.pitch, 0, 0);
    add("type hover", q, [-1, 1].map((s) => armPose(s, clampNaiwaTypeTarget(s, v(P.hover, s)), V(0, -0.6, 0.8), V(s * 0.25, 1, 0.1), q, { reach: NAIWA_TYPING.reach })));
  }
  // 动鼠标：居中直立，左手朝小鼠标自然微抬（含光标方向 / 点击）
  {
    const mw = NAIWA_MOUSE;
    for (const dirX of [-1, 0, 1]) {
      for (const dirY of [-1, 0, 1]) {
        for (const click of [0, 1]) {
          const q = spineQ(0.05, dirX * 0.2, 0);
          const ml = V(mw.x / L.petScale, (L.kbY + 0.05) / L.petScale, (mw.z - L.petZ) / L.petScale);
          const sh = V(-NAIWA_ARM.shoulderX, NAIWA_ARM.shoulderY, NAIWA_ARM.shoulderZ);
          const mg = computeNaiwaMouseGoal(ml, { dirX, dirY, click });
          const d = mg.clone().sub(sh);
          const mMax = NAIWA_ARM.length * P.mouseReach;
          if (d.length() > mMax) mg.copy(sh).addScaledVector(d, mMax / d.length());
          add(`mouse dx=${dirX} dy=${dirY} c=${click}`, q, [
            armPose(-1, mg, V(-0.35, -0.70, 0.62), V(-0.1, 1, 0.15), q),
            armPose(1, v(P.deskIdle, 1), V(0.12, -1, 0.1), V(0.55, 0, 0.85), q),
          ]);
          const { pose } = settledLook(dirX * 5, dirY * 5, 1);
          add(`follow mouse dx=${dirX} dy=${dirY} c=${click}`, pose.spine, [
            armPose(-1, mg, V(-0.35, -0.70, 0.62), V(-0.1, 1, 0.15), pose.spine),
            armPose(1, v(P.deskIdle, 1), V(0.12, -1, 0.1), V(0.55, 0, 0.85), pose.spine),
          ], { neck: pose.neck });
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
        const wd = V(0.12, -1, 0.1).normalize().lerp(tp.wristDir, w);
        const bk = V(0.55, 0, 0.85).normalize().lerp(tp.back, w);
        add(`think w=${w} t=${t} b=${breath}`, q, [
          armPose(-1, v(P.deskIdle, -1), V(-0.12, -1, 0.1), V(-0.55, 0, 0.85), q),
          armPose(1, g, wd, bk, q),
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
      const tgt = sh.target.clone().sub(PIVOT).applyQuaternion(q).add(PIVOT);
      const g = v(P.deskIdle, s).lerp(tgt, w);
      g.x += sh.arcX;
      g.z += sh.arcZ;
      const wd = V(s * 0.12, -1, 0.1).normalize().lerp(sh.wristDir.clone().applyQuaternion(q), w);
      const bk = V(s * 0.55, 0, 0.85).normalize().lerp(sh.back.clone().applyQuaternion(q), w);
      return { ...armPose(s, g, wd, bk, q), curl: 0.22 + (0.05 - 0.22) * w };
    }));
  }
  // 欢呼 / 招手 / 摸头轻捂肚皮 / 抓起
  {
    const q = spineQ(-0.06, 0, 0.04);
    add("cheer", q, [-1, 1].map((s) => ({ ...armPose(s, v(P.cheer, s), V(s * 0.25, 1, 0.1), V(0, 0, -1), q), curl: 0.05 })));
    add("wave", spineQ(0, 0, 0.06), [armPose(-1, v(P.deskIdle, -1), DOWN, V(-0.55, 0, 0.85), q), { ...armPose(1, v(P.wave, 1), V(0.2, 1, 0.1), V(0, 0, -1), q), curl: 0.05 }]);
    // 正面轻拍圆肚皮 / 摸头享受：双手轻扶肚皮两侧（含沿法线轻拍抬起）
    const BP = computeNaiwaBellyPatPoses();
    for (const pat of [0, NAIWA_BELLY_PAT.pat]) {
      for (const roll of [-0.1, 0, 0.1]) {
        const qq = spineQ(0, 0, roll * (pat ? 0.3 : 1));
        add(`belly_pat pat=${pat} roll=${roll}`, qq, [-1, 1].map((s) => {
          const h = BP[s < 0 ? "L" : "R"];
          const hq = sq(qq, h.goal);
          return { ...armPose(s, applyNaiwaSpine(h.goal, qq, V()).addScaledVector(h.normal.clone().applyQuaternion(hq), pat), h.up.clone().applyQuaternion(hq), h.back.clone().applyQuaternion(hq), qq), curl: NAIWA_BELLY_PAT.curl };
        }));
      }
    }
    add("grab", q, [-1, 1].map((s) => armPose(s, v(P.grab, s), V(s * 0.6, -0.7, 0.1), V(s * 0.55, 0, 0.85), q)));
  }
  // 贴边躲猫猫：左右贴边、扶边、挥手、点墙、缩头
  {
    const cam = new PerspectiveCamera(NAIWA_CAMERA.fov, 560 / 520, 0.1, 60);
    cam.position.set(...NAIWA_CAMERA.pos);
    cam.lookAt(V(...NAIWA_CAMERA.look));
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
              const sh = V(s * NAIWA_ARM.shoulderX, NAIWA_ARM.shoulderY, NAIWA_ARM.shoulderZ).sub(PIVOT).applyQuaternion(q).add(PIVOT);
              const g = res.getPawTarget(sk, body, sh, V(), NAIWA_ARM.length * 1.05);
              const isWall = (res.sideSign < 0 ? "L" : "R") === sk;
              const wd = isWall ? V(res.sideSign * 0.55, -0.45, 0.45) : V(s * 0.12, -1, 0.1).normalize().lerp(V(0.1, 0.9, 0.2).normalize(), res.waveAmt);
              return armPose(s, g, wd, V(s * 0.55, 0, 0.85), q);
            });
            add(`peek ${peekSide} ${act} u=${u} hover=${hover}`, q, arms);
          }
        }
      }
    }
  }
  return out;
}

const ALL = scenarios();
const AUDIT = ALL.map((sc) => ({ sc, r: auditPose(sc) }));

/* ==================== 测试 ==================== */

test("Santa Naiwa 1:1 anatomy: full round thumb-dome head (no pointy cone), olive-green eyes, soft mouth line right above a tapered cloud beard", () => {
  assert.equal(NAIWA_PALETTE.skin, "#FFCF3D");
  assert.equal(NAIWA_PALETTE.belly, "#F2DFC4");
  assert.equal(NAIWA_PALETTE.iris, "#87944C");
  assert.equal(NAIWA_PALETTE.paw, "#665436");
  assert.equal(NAIWA_PALETTE.hat, "#B51F22");
  assert.equal(NAIWA_PALETTE.coat, "#B51F22");
  assert.equal(NAIWA_PALETTE.fur, "#F5EBDE");
  assert.equal(NAIWA_PALETTE.beard, "#F5EBDE");
  assert.equal(NAIWA_PALETTE.belt, "#231D1A");
  assert.equal(NAIWA_PALETTE.buckle, "#D9A438");
  assert.equal(NAIWA_PALETTE.giftCream, "#F7EBD5");
  assert.equal(NAIWA_PALETTE.giftMoss, "#6B8E3D");
  const H = NAIWA_BODY.topY;
  let widest = 0, widestY = 0;
  for (let y = 0.5; y < 2.1; y += 0.005) {
    const r = evalNaiwaProfile(y);
    if (r > widest) { widest = r; widestY = y; }
  }
  // 保龄球 / 水滴梨形一体身躯：最宽处约在 0.5H，双腿约占 20%
  assert.ok(widestY / H > 0.46 && widestY / H < 0.56, `widest at ${(widestY / H).toFixed(2)}H`);
  assert.ok(NAIWA_BODY.bottomY / H > 0.17 && NAIWA_BODY.bottomY / H < 0.23, "legs occupy ~20% of the height");
  // 饱满圆润的拇指状穹顶：眼平面头宽为肚宽的 46%~58%，帽檐高度处仍保有眼平面 75% 以上的宽度（顶圆腮厚，绝非尖细三角锥）
  const headR = evalNaiwaProfile(NAIWA_EYE.y);
  const domeR = evalNaiwaProfile(NAIWA_HAT.brimY);
  const crownR = evalNaiwaProfile(H - 0.06);
  console.log(`[naiwa head gate] head/belly=${(headR / widest).toFixed(3)} brimLevel/eyeLevel=${(domeR / headR).toFixed(3)} top-0.06/eyeLevel=${(crownR / headR).toFixed(3)}`);
  assert.ok(headR / widest > 0.46 && headR / widest < 0.58, `head/belly width ratio ${(headR / widest).toFixed(2)}`);
  assert.ok(domeR / headR > 0.75, `round full dome at the brim level (${(domeR / headR).toFixed(2)})`);
  assert.ok(crownR / headR > 0.45, `rounded crown top, not a pointy cone (${(crownR / headR).toFixed(2)})`);
  // 轮廓单调：头顶 → 最宽处单调变宽（无脖颈折痕凹陷）
  let prev = 0;
  for (let y = H - 0.002; y > widestY; y -= 0.01) {
    const r = evalNaiwaProfile(y);
    assert.ok(r >= prev - 1e-6, `no neck crease at y=${y.toFixed(2)}`);
    prev = r;
  }
  // 面部：微向前探 + 上唇微凸圆钝（相对额头前缘只鼓出一点点，无尖吻 / 无鼻子），正面轮廓平滑无折角
  const zEye = evalNaiwaBodyFrontZ(0, NAIWA_EYE.y);
  const zLip = evalNaiwaBodyFrontZ(0, NAIWA_MOUTH.y);
  assert.ok(zLip - zEye > 0.02 && zLip - zEye < 0.09, `soft rounded upper lip (lip-eye=${(zLip - zEye).toFixed(3)})`);
  for (let y = 2.10; y >= 1.70; y -= 0.01) {
    const dz = Math.abs(evalNaiwaBodyFrontZ(0, y - 0.01) - evalNaiwaBodyFrontZ(0, y));
    assert.ok(dz < 0.03, `smooth face profile at y=${y.toFixed(2)} (dz=${dz.toFixed(3)})`);
  }
  // 暖橄榄绿瞳环 + 黑瞳仁仍留有足够面积，眼球略收进脸，不像两粒悬在面上的纽扣。
  assert.ok(NAIWA_EYE.r >= 0.067 && NAIWA_EYE.r <= 0.073, `inset round eyes (r=${NAIWA_EYE.r})`);
  assert.ok(NAIWA_EYE.sink >= 0.019 && NAIWA_EYE.sink < 0.022, "eye rims are seated in the face without hiding the iris");
  assert.ok(NAIWA_EYE.pupil >= 0.46 && NAIWA_EYE.pupil <= 0.58 && NAIWA_EYE.pupil * NAIWA_EYE.r > 0.53 * 0.066, "big deep-black pupils (absolute radius grows with the eye)");
  // 侧身待机：黑瞳仁沿眼球球面转向镜头（图 2 同款「头身朝左、眼珠往右瞟着屏幕外用户」），交互时由引擎平滑过渡为跟随光标 / 看键盘
  assert.ok(NAIWA_STANCE.gazeX >= 0.60 && NAIWA_STANCE.gazeX <= NAIWA_EYE.gazeMaxX, `side-stance side-eye toward the viewer (gazeX=${NAIWA_STANCE.gazeX})`);
  // 哑光潮玩公仔眼：只有一处细小低对比度柔反光（无动漫大白高光点）
  const eyeSrc = read("src/pet/live3d-naiwa.js").split("function eyeMaterial()")[1].split("gl_FragColor")[0];
  const glints = [...eyeSrc.matchAll(/g\d\s*\*\s*([0-9.]+)\)/g)].map((m) => +m[1]);
  assert.ok(glints.length === 1 && glints[0] > 0 && glints[0] <= 0.035, `soft matte eye reflection only (${glints})`);
  assert.ok(!/mix\(col, vec3\(1\.0\)/.test(eyeSrc), "no pure-white anime glint dot");
  for (const s of [-1, 1]) {
    const e = evalNaiwaEyePose(s);
    assert.ok(Math.sign(e.x) === s && e.nz > 0.8 && e.y > NAIWA_MOUTH.y + 0.08);
  }
  // 以新版眼径 D 度量正面比例；侧身实投影和瞳孔遮挡由后面的逐像素测试覆盖。
  const eyeD = 2 * NAIWA_EYE.r;
  const eyeToTop = (NAIWA_BODY.topY - NAIWA_EYE.y) / eyeD, eyeToMouth = (NAIWA_EYE.y - NAIWA_MOUTH.y) / eyeD;
  const mouthShare = NAIWA_MOUTH.halfW / evalNaiwaProfile(NAIWA_MOUTH.y);
  console.log(`[naiwa face gate] eyeCentre→headTop=${eyeToTop.toFixed(2)}D eyeCentre→mouth=${eyeToMouth.toFixed(2)}D mouthWidth/faceWidth=${mouthShare.toFixed(3)}`);
  assert.ok(eyeToTop > 1.25 && eyeToTop < 1.49, `eyes sit high on the round dome (${eyeToTop.toFixed(2)}D below the top)`);
  assert.ok(eyeToMouth > 0.78 && eyeToMouth < 0.98, `mouth line sits right under the eyes (${eyeToMouth.toFixed(2)}D)`);
  assert.ok(mouthShare > 0.38 && mouthShare < 0.42, `short calm mouth line (${(mouthShare * 100).toFixed(1)}% of the face width)`);
  // 微弯的短嘴线清晰位于胡子上方；蓬松多瓣羊羔绒云朵胡紧贴嘴线正下方起始、上宽下收，宽厚稳托下巴
  assert.equal(NAIWA_BEARD_LOBES.length, 5);
  assert.ok(NAIWA_MOUTH.halfW >= 0.11, "readable mouth line");
  const top = NAIWA_BEARD_LOBES.filter((l) => Math.abs(l.x) > 0.14);
  const mid = NAIWA_BEARD_LOBES.filter((l) => Math.abs(l.x) > 0 && Math.abs(l.x) <= 0.14);
  const bottom = NAIWA_BEARD_LOBES.filter((l) => l.x === 0);
  assert.equal(top.length, 2);
  assert.equal(mid.length, 2);
  assert.equal(bottom.length, 1);
  const chinY = bottom[0].y - bottom[0].ry;
  assert.ok(chinY > 1.665 && chinY < 1.70, "short beard ends above the crossing");
  for (const l of mid) {
    assert.ok(l.y - l.ry > chinY + 0.028 && l.y - l.ry < 1.76, "middle tufts give a staggered lower contour");
    assert.ok(top.every((outer) => outer.y - outer.ry > l.y - l.ry + 0.04));
  }
  // 实际表面上缘要连成一片，下部在中央和两侧短绒簇之间保留浅凹槽。
  for (let x = -0.17; x <= 0.17; x += 0.005) {
    const y = 1.89;
    assert.ok(evalNaiwaBeardSDF(x, y, evalNaiwaBodyFrontZ(x, y) + 0.025) < 0, "upper tufts meet under the lip");
  }
  for (const s of [-1, 1]) {
    const y = 1.78;
    const z = s < 0 ? 0.371 : 0.373;
    assert.ok(evalNaiwaBeardSDF(0, y, z) < 0 && evalNaiwaBeardSDF(0.08 * s, y, z) < 0);
    assert.ok(evalNaiwaBeardSDF(0.06 * s, y, z) > 0, "shallow valley separates the rounded tips");
  }
  for (const l of NAIWA_BEARD_LOBES) {
    assert.ok(l.y + l.ry < NAIWA_MOUTH.y - 0.004, "beard sits under the mouth line");
    assert.ok(Math.abs(l.x) + l.rx < evalNaiwaProfile(l.y) * 0.85, "beard stays inside the jaw / neck width");
  }
  assert.ok(Math.max(...top.map((l) => l.y + l.ry)) > NAIWA_MOUTH.y - 0.035, "beard starts right under the mouth line (no empty yellow band)");
  // 从实际 SDF 取两条横截面：上缘有蓬松宽度，下缘向下收成一瓣，不能横成一条白领。
  function beardWidthAt(y) {
    let x0 = Infinity, x1 = -Infinity;
    for (let x = -0.3; x <= 0.3; x += 0.004) for (let z = 0; z <= 0.5; z += 0.01) {
      if (evalNaiwaBeardSDF(x, y, z) < 0) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
    }
    return x1 - x0;
  }
  const width = beardWidthAt(1.875), tip = beardWidthAt(chinY + 0.045);
  const beardShare = width / (2 * evalNaiwaProfile(NAIWA_MOUTH.y));
  console.log(`[naiwa face gate] cloudBeardWidth=${width.toFixed(3)} tip=${tip.toFixed(3)} (${(beardShare * 100).toFixed(1)}% of the face width)`);
  assert.ok(beardShare > 0.70 && beardShare < 0.78, "full beard just under the cheeks");
  assert.ok(tip > 0.25 * width && tip < 0.48 * width, "the lower tuft narrows without forming a spike");
  const topW = Math.max(...top.map((l) => Math.abs(l.x) + l.rx));
  assert.ok(bottom[0].rx < topW, "wide at the top, slightly narrower at the bottom");
  const src = read("src/pet/live3d-naiwa.js");
  for (const banned of ["nai" + "long", "Nai" + "long", "奶" + "龙", "恐" + "龙", "LINUX" + " DO"]) assert.ok(!src.includes(banned), `must not mention ${banned}`);
});

/* ---------- 侧身待机眼神：主相机逐像素光线求交（眼球椭球 + 头部 SDF 遮挡），瞳仁与 eyeMaterial 同一球冠公式 ---------- */
function naiwaPupilHit(g, look) {
  const pcx = clamp(look[0], -NAIWA_EYE.gazeMaxX, NAIWA_EYE.gazeMaxX), pcy = clamp(look[1], -0.20, NAIWA_EYE.gazeMaxUp);
  const d = V(pcx, pcy, Math.sqrt(Math.max(1 - pcx * pcx - pcy * pcy, 0)));
  const u = g.clone().normalize();
  const c = u.dot(d);
  if (c <= 0) return false;
  const t = u.clone().addScaledVector(d, -c);
  const ex = V(d.z, 0, -d.x).normalize();
  const kx = 1 - NAIWA_EYE.gazeAniso * clamp((Math.abs(pcx) - 0.26) / 0.5, 0, 1);
  return Math.hypot(t.dot(ex) * kx, t.dot(d.clone().cross(ex))) < NAIWA_EYE.pupil;
}
function measureNaiwaStanceEyes(look, { occlude = true, S = 8, R = 16, pose = null } = {}) {
  const W = 560, H = 520;
  const cam = new PerspectiveCamera(NAIWA_CAMERA.fov, W / H, 0.1, 60);
  cam.position.set(...NAIWA_CAMERA.pos);
  cam.lookAt(V(...NAIWA_CAMERA.look));
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  // 侧身待机头部刚体：petRoot(yaw) · 颈部扭转（绕 x = 0, z = NAIWA_NECK.pivotZ 竖轴，与引擎 neckJoint 一致）
  const pz = NAIWA_NECK.pivotZ;
  const headM = new Matrix4().makeTranslation(0, 0, L.petZ)
    .multiply(new Matrix4().makeRotationY(pose?.rootYaw ?? NAIWA_STANCE.yaw))
    .multiply(new Matrix4().makeTranslation(0, NAIWA_SPINE.pivotY, NAIWA_SPINE.pivotZ))
    .multiply(new Matrix4().makeRotationFromQuaternion(pose?.spine ?? IDQ))
    .multiply(new Matrix4().makeTranslation(0, -NAIWA_SPINE.pivotY, -NAIWA_SPINE.pivotZ))
    .multiply(new Matrix4().makeTranslation(0, NAIWA_NECK.pivotY, pz))
    .multiply(new Matrix4().makeRotationFromQuaternion(pose?.neck ?? NECK_STANCE))
    .multiply(new Matrix4().makeTranslation(0, -NAIWA_NECK.pivotY, -pz));
  const headInv = headM.clone().invert();
  const out = {};
  for (const side of [1, -1]) {
    const e = evalNaiwaEyePose(side);
    const eyeM = headM.clone().multiply(new Matrix4().compose(V(e.x, e.y, e.z), e.quat, V(NAIWA_EYE.r, NAIWA_EYE.r, NAIWA_EYE.r * 0.8)));
    const eyeInv = eyeM.clone().invert();
    const eyeLook = pose ? naiwaVisiblePupil(look[0] - side * pose.convergence, look[1],
      cam.position.clone().applyMatrix4(eyeInv).normalize(), V()).toArray() : look;
    const c0 = V().applyMatrix4(eyeM).project(cam);
    const cx = ((c0.x + 1) / 2) * W, cy = ((1 - c0.y) / 2) * H;
    const grid = [];
    let pupilFacing = Infinity;
    for (let j = -R * S; j <= R * S; j++) {
      const row = [];
      for (let i = -R * S; i <= R * S; i++) {
        const o = cam.position.clone();
        const dir = V(((cx + i / S) / W) * 2 - 1, 1 - ((cy + j / S) / H) * 2, 0.5).unproject(cam).sub(o).normalize();
        const lo = o.clone().applyMatrix4(eyeInv), ld = o.clone().add(dir).applyMatrix4(eyeInv).sub(lo);
        const a = ld.dot(ld), b = 2 * lo.dot(ld), cc = lo.dot(lo) - 1, disc = b * b - 4 * a * cc;
        if (disc < 0) { row.push(0); continue; }
        const t = (-b - Math.sqrt(disc)) / (2 * a);
        const g = lo.clone().addScaledVector(ld, t);
        let occ = false;
        if (occlude) {
          for (let s = 0, k = 0; k < 160 && s < t - 1e-4; k++) {
            const pb = o.clone().addScaledVector(dir, s).applyMatrix4(headInv);
            const dd = evalNaiwaBodySDF(pb.x, pb.y, pb.z);
            if (dd < 1e-4) { occ = true; break; }
            s += Math.max(dd * 0.9, 2e-4);
          }
        }
        const hit = naiwaPupilHit(g, eyeLook);
        if (hit) {
          // 瞳仁所在的椭球表面必须正对相机（零越过眼球轮廓线、零卷到背面）
          const nW = V(g.x / NAIWA_EYE.r, g.y / NAIWA_EYE.r, g.z / (NAIWA_EYE.r * 0.8)).transformDirection(eyeM);
          pupilFacing = Math.min(pupilFacing, -nW.dot(dir));
        }
        row.push(occ ? 0 : hit ? 2 : 1);
      }
      grid.push(row);
    }
    let n = 0, sy = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, edgePupil = 0;
    grid.forEach((r, j) => r.forEach((v, i) => {
      if (v !== 2) return;
      n++; sy += j;
      x0 = Math.min(x0, i); x1 = Math.max(x1, i); y0 = Math.min(y0, j); y1 = Math.max(y1, j);
      // 瞳仁像素四邻域不得直接接触眼球外背景（= 瞳仁越出绿眼眶）
      if (!grid[j - 1]?.[i] || !grid[j + 1]?.[i] || !r[i - 1] || !r[i + 1]) edgePupil++;
    }));
    const row = grid[Math.round(sy / n)];
    const p0 = row.indexOf(2), p1 = row.lastIndexOf(2);
    let l0 = p0; while (l0 > 0 && row[l0 - 1] === 1) l0--;
    let r1 = p1; while (r1 < row.length - 1 && row[r1 + 1] === 1) r1++;
    out[side > 0 ? "near" : "far"] = {
      left: (p0 - l0) / S, right: (r1 - p1) / S, pupilW: (x1 - x0 + 1) / S, pupilH: (y1 - y0 + 1) / S, pupilPx: n / (S * S), edgePupil, pupilFacing,
    };
  }
  return out;
}

function settledLook(dx, dy, mouse = 0) {
  const f = naiwaFollowPose(dx, dy, 1, mouse);
  const x = Math.tanh(dx * 0.9), y = Math.tanh(dy * 0.6);
  const [gx, gy] = naiwaIdleGaze({ dirX: x, dirY: y, followAmt: 1 });
  const pitch = 0.05 * mouse + clamp(y * 0.06, -0.05, 0.08) + f.spine;
  const spine = spineQ(pitch, 0.20 * x, 0);
  const neck = spineQ(f.pitch, f.yaw, 0);
  const pose = { spine, neck, rootYaw: x * 0.1, convergence: f.convergence };
  const look = [(gx + f.eyeX) * (1 - f.mouseBias) - 0.20 * f.mouseBias,
    Math.min(NAIWA_EYE.gazeMaxUp, gy + f.eyeY) * (1 - f.mouseBias) - 0.12 * f.mouseBias];
  return { pose, look, yaw: x * 0.30 + f.yaw, pitch: pitch + f.pitch };
}

test("Naiwa tracks the upper cone and screen right while preserving its left idle stance", () => {
  const look = (relX, relY, more = {}) => naiwaCursorLook({ relX, relY, ...more });
  assert.equal(look(-0.6, -0.02).followCursor, false);
  assert.equal(look(-0.6, -1.2).followCursor, true);
  assert.equal(look(-0.6, -1.2, { fresh: false }).followCursor, false);
  assert.equal(look(-0.07, 0, { tracking: true }).followCursor, true);
  assert.equal(look(-0.25, -0.25).lookRight, true);
  assert.equal(look(NaN, -1).followCursor, false);
  assert.equal(look(1, NaN).followCursor, false);
  for (const mouse of [0, 1]) {
    for (const [dx, dy] of [[0, -5], [2, 0], [1, -1.3], [5, -5], [-1.5, -2], [-4, -5]]) {
      const { pose, look: gaze, yaw, pitch } = settledLook(dx, dy, mouse);
      if (dy < -1) assert.ok(pitch < -0.11 && gaze[1] > 0.15, "looks up even in continuous mouse mode");
      if (dx > 1) assert.ok(yaw > 0.40 && gaze[0] > 0.20, "distinct rightward neck and eye travel");
      if (dy === 0) assert.ok(Math.abs(gaze[1]) < 0.01, "no downward stare at the hand");
      assert.ok(gaze[1] <= NAIWA_EYE.gazeMaxUp && Math.abs(gaze[0]) <= NAIWA_EYE.gazeMaxX);
      for (const eye of EYES) {
        const world = applyNaiwaSpine(eye, pose.spine, V(), pose.neck);
        assert.ok(naiwaDeformInverse(world, pose.spine, pose.neck).distanceTo(eye) < 1e-6);
      }
      const m = measureNaiwaStanceEyes(gaze, { pose, occlude: false, S: 5, R: 12 });
      for (const k of ["near", "far"]) {
        const tag = [dx, dy, mouse, k, m[k].pupilFacing, m[k].edgePupil, m[k].pupilPx].join("/");
        assert.ok(m[k].pupilPx > 8 && m[k].edgePupil === 0 && m[k].pupilFacing > 0.02, tag);
      }
    }
  }
});

test("side-standing idle side-eye: both black pupils glance right toward the viewer (near eye wide nose-side / narrow temple-side green), round and inside the iris", () => {
  const look = [NAIWA_STANCE.gazeX, NAIWA_STANCE.gazeY];
  const m = measureNaiwaStanceEyes(look);
  const { near, far } = m;
  const ratio = near.left / near.right, share = near.right / (near.left + near.right);
  // 去掉头部遮挡后的完整眼球投影：用于判定瞳仁零越出绿眼眶
  const occl = measureNaiwaStanceEyes(look, { occlude: false });
  console.log(`[naiwa gaze gate] near: leftGreen=${near.left.toFixed(2)}px pupil=${near.pupilW.toFixed(2)}x${near.pupilH.toFixed(2)}px rightGreen=${near.right.toFixed(2)}px left/right=${ratio.toFixed(2)} rightShare=${(share * 100).toFixed(1)}% · far: leftGreen=${far.left.toFixed(2)}px pupil=${far.pupilPx.toFixed(1)}px² · facing near=${near.pupilFacing.toFixed(3)} far=${far.pupilFacing.toFixed(3)} · unoccluded pupil-edge px near=${occl.near.edgePupil} far=${occl.far.edgePupil}`);
  assert.ok(ratio > 2.0, `near eye: nose-side green crescent clearly wider than the temple-side rim (${ratio.toFixed(2)})`);
  assert.ok(share >= 0.12 && share <= 0.26, `near eye: thin but clear temple-side green rim (${(share * 100).toFixed(1)}%)`);
  assert.ok(near.right >= 1.0, `temple-side rim stays visible (${near.right.toFixed(2)} px)`);
  assert.ok(near.pupilW / near.pupilH > 0.92 && near.pupilW / near.pupilH < 1.08, `near pupil stays full and round on screen (${(near.pupilW / near.pupilH).toFixed(2)})`);
  assert.ok(far.left > 0 && far.pupilPx > 8, "far eye: the pupil also sits toward the screen-right (green on its screen-left side) and stays clearly visible");
  for (const k of ["near", "far"]) {
    assert.ok(occl[k].edgePupil === 0, `${k} pupil never crosses the green eyeball outline (${occl[k].edgePupil})`);
    assert.ok(m[k].pupilFacing > 0.05, `${k} pupil stays on the camera-facing eyeball surface (${m[k].pupilFacing.toFixed(3)})`);
  }
  // 侧身待机叠加光标跟随（向右到底被 gazeMaxX 钳住）时依然零越界
  const maxed = measureNaiwaStanceEyes([NAIWA_STANCE.gazeX + 0.24, NAIWA_STANCE.gazeY + 0.14], { occlude: false, S: 4 });
  for (const k of ["near", "far"]) assert.ok(maxed[k].edgePupil === 0 && maxed[k].pupilFacing > 0.02, `${k} pupil stays inside the iris at the gaze clamp`);
  // 仅侧身待机锁定「瞟向用户」：引擎按侧身权重叠加，交互回正（sideW → 0）时眼神丝滑回到光标 / 键盘追踪
  const src = read("src/pet/live3d-naiwa.js");
  assert.ok(src.includes("NAIWA_STANCE.gazeX * sideW") && src.includes("S.gazeX += (gx - S.gazeX) * ease(dt, 18)"), "side-eye is weighted by the side stance and eased");
  assert.ok(src.includes("clamp(uLook.x, -${NAIWA_EYE.gazeMaxX.toFixed(3)}"), "shader pupil uses the shared gaze clamp");
});

/* ---------- 侧身待机主相机投影：圣诞奶蛙原图头帽像素地标 1:1 校准（与 50% 叠图校准同一套量纲：近眼屏幕直径 D） ---------- */
function measureNaiwaStanceHeadLandmarks() {
  const W = 560, H = 520;
  const cam = new PerspectiveCamera(NAIWA_CAMERA.fov, W / H, 0.1, 60);
  cam.position.set(...NAIWA_CAMERA.pos);
  cam.lookAt(V(...NAIWA_CAMERA.look));
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  const pz = NAIWA_NECK.pivotZ;
  const headM = new Matrix4().makeTranslation(0, 0, L.petZ)
    .multiply(new Matrix4().makeRotationY(NAIWA_STANCE.yaw))
    .multiply(new Matrix4().makeTranslation(0, 0, pz))
    .multiply(new Matrix4().makeRotationY(NAIWA_STANCE.neckYaw))
    .multiply(new Matrix4().makeTranslation(0, 0, -pz));
  const px = (p) => {
    const q = p.clone().applyMatrix4(headM).project(cam);
    return { x: ((q.x + 1) / 2) * W, y: ((1 - q.y) / 2) * H };
  };
  const e = evalNaiwaEyePose(1);
  const ec = V(e.x, e.y, e.z);
  const eye = px(ec);
  const D = px(ec.clone().add(V(0, -NAIWA_EYE.r, 0))).y - px(ec.clone().add(V(0, NAIWA_EYE.r, 0))).y;
  const rel = (p) => ({ x: (p.x - eye.x) / D, y: (p.y - eye.y) / D });
  // 帽檐底缘：近眼正上方 ±0.2D 屏幕列内（近侧半圈）最低的白绒帽檐顶点
  const brim = GEOS.hatBrim.attributes.position.array;
  let brimLow = -Infinity;
  const edge = new Map();
  for (let i = 0; i < brim.length; i += 3) {
    const b = naiwaHatToBody(V(brim[i], brim[i + 1], brim[i + 2]));
    const s = px(b);
    if (b.x > 0 && Math.abs(s.x - eye.x) < 0.2 * D && s.y < eye.y) brimLow = Math.max(brimLow, s.y);
    // 只看朝向相机的近侧半圈（远侧半圈藏在圆头后面）
    if (b.x < 0) continue;
    const col = Math.round((s.x - eye.x) / (0.1 * D));
    edge.set(col, Math.max(edge.get(col) ?? -Infinity, s.y));
  }
  const forehead = (eye.y - D / 2 - brimLow) / D;
  // 帽檐后段贴合斜角：近眼右侧 1.0D~2.6D 屏幕列内帽檐下缘包络的直线拟合
  const pts = [...edge.entries()].filter(([c]) => c >= 10 && c <= 26).map(([c, y]) => [c * 0.1, (y - eye.y) / D]);
  const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length, my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const slope = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
  const brimBack = (Math.atan(slope) * 180) / Math.PI;
  // 红绒帽冠屏幕最高点 → 大绒球中心：帽尾外飘斜角
  const crown = GEOS.hatCrown.attributes.position.array;
  let top = { x: 0, y: Infinity };
  for (let i = 0; i < crown.length; i += 3) {
    const s = px(naiwaHatToBody(V(crown[i], crown[i + 1], crown[i + 2])));
    if (s.y < top.y) top = s;
  }
  const pomC = naiwaHatToBody(evalNaiwaPompomCenter(V()));
  const pom = px(pomC);
  const pomD = (px(pomC.clone().add(V(0, -NAIWA_HAT.pomR, 0))).y - px(pomC.clone().add(V(0, NAIWA_HAT.pomR, 0))).y) / D;
  const tailDeg = (Math.atan2(pom.y - top.y, pom.x - top.x) * 180) / Math.PI;
  const mR = px(V(NAIWA_MOUTH.halfW, NAIWA_MOUTH.y, evalNaiwaBodyFrontZ(NAIWA_MOUTH.halfW, NAIWA_MOUTH.y)));
  const lip = px(V(0, NAIWA_MOUTH.y, evalNaiwaBodyFrontZ(0, NAIWA_MOUTH.y)));
  return { D, forehead, brimBack, tailDeg, pomD, pom: rel(pom), top: rel(top), mouthR: rel(mR), eyeY: eye.y, lipY: lip.y };
}

test("1:1 pixel landmarks vs the Santa Naiwa reference (side-standing idle): low round forehead, eyes under the brim, mouth end below the near eye, sloped brim, drooping tail and smaller pompom", () => {
  const m = measureNaiwaStanceHeadLandmarks();
  const f = (v) => v.toFixed(2);
  console.log(`[naiwa 1:1 gate] nearEyeD=${f(m.D)}px forehead/D=${f(m.forehead)} brimBack=${m.brimBack.toFixed(1)}° crownTop→pompom=${m.tailDeg.toFixed(1)}° pompomD/eyeD=${f(m.pomD)} pompom=(${f(m.pom.x)},${f(m.pom.y)})D crownTop=(${f(m.top.x)},${f(m.top.y)})D mouthEnd=(${f(m.mouthR.x)},${f(m.mouthR.y)})D`);
  // 560×520 主相机，按实际投影约束眼、嘴纵向位置，不只校准两者之间的距离。
  assert.ok(m.eyeY > 146 && m.eyeY < 151, `eye height in idle view (${f(m.eyeY)} px)`);
  assert.ok(m.lipY > 161 && m.lipY < 166, `mouth height in idle view (${f(m.lipY)} px)`);
  const lipZ = evalNaiwaBodyFrontZ(0, NAIWA_MOUTH.y + 0.008);
  for (const dy of [-0.036, 0.045]) {
    const relief = lipZ - evalNaiwaBodyFrontZ(0, NAIWA_MOUTH.y + dy);
    assert.ok(relief > 0.020 && relief < 0.050, `rounded short upper lip (${relief.toFixed(4)})`);
  }
  // 新版按近眼直径归一：降低机位后，屏幕中帽檐后段倾角、帽尾下垂角与帽子局部倾斜角不同。
  assert.ok(m.forehead > 0.40 && m.forehead < 0.75, `short round yellow forehead above the near eye (${f(m.forehead)}D)`);
  assert.ok(m.brimBack > 42 && m.brimBack < 54, `brim wraps back-down along the round head (${m.brimBack.toFixed(1)}°)`);
  assert.ok(m.tailDeg > 56 && m.tailDeg < 69, `hat tip curves down toward the pompom (${m.tailDeg.toFixed(1)}°)`);
  assert.ok(m.top.y < -2.4, `tall felt crown (${f(m.top.y)}D above the near eye)`);
  assert.ok(m.pom.x > 3.7 && m.pom.x < 4.4, "hat tail hangs close to the head without extending sideways");
  assert.ok(m.pom.y > 0.73 && m.pom.y < 1.02, "pompom hangs lower than the eye");
  assert.ok(m.pomD > 1.40 && m.pomD < 1.62, "round pompom is larger than the eye, not oversized");
  assert.ok(m.mouthR.x > -0.95 && m.mouthR.x < -0.2 && m.mouthR.y > 0.6 && m.mouthR.y < 1.25, `mouth line reaches under the front half of the near eye (${f(m.mouthR.x)},${f(m.mouthR.y)})`);
});

// 领口不随转头扭转，胡子随头转。直接检查两档实际网格在桌宠相机上的留白。
function assertBeardGap(geos, tier) {
  const cam = new PerspectiveCamera(NAIWA_CAMERA.fov, 560 / 520, 0.1, 60);
  cam.position.set(...NAIWA_CAMERA.pos);
  cam.lookAt(V(...NAIWA_CAMERA.look));
  cam.updateMatrixWorld(true);
  for (const w of [0, 0.5, 1]) {
    const root = new Matrix4().makeTranslation(0, 0, L.petZ)
      .multiply(new Matrix4().makeRotationY(NAIWA_STANCE.yaw * w));
    const neck = neckAt(w);
    const project = (key) => {
      const a = geos[key].attributes.position, points = [];
      for (let i = 0; i < a.count; i++) {
        const p = V().fromBufferAttribute(a, i);
        if (p.z < 0.10 || evalNaiwaBodySDF(p.x, p.y, p.z) < -0.004) continue;
        const pt = key === "beard" ? applyNaiwaSpine(p, IDQ, V(), neck) : p;
        pt.applyMatrix4(root).project(cam);
        points.push({ x: pt.x * 280, y: pt.y * 260 });
      }
      return points;
    };
    const collar = project("collar");
    let gap = Infinity;
    for (const a of project("beard")) for (const b of collar) {
      if (Math.abs(a.x - b.x) <= 2) gap = Math.min(gap, a.y - b.y);
    }
    console.log(`[naiwa beard gate] ${tier} stance=${w} gap=${gap.toFixed(2)}px`);
    assert.ok(Number.isFinite(gap) && gap > 2, "beard and collar read separately at 560 × 520");
  }
}

function assertWatertight(geos, tier) {
  // 精雕网格水密：帽冠 / 礼袋 / 布兜零破洞（每条边恰被两个三角共享，暗腔与背景不会从细褶处漏出黑点）
  const openEdges = {};
  for (const k of ["hatCrown", "sack", "sackBunch", "beard", "coat"]) {
    const idx = geos[k].index.array;
    const m = new Map();
    for (let t = 0; t < idx.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = idx[t + e], b = idx[t + ((e + 1) % 3)];
      // 外套其余裁口埋在绒边下；单独查斜襟露出的弧边，不能因剔除反向面而在红布上漏点。
      if (k === "coat") {
        const p = geos.coat.attributes.position;
        const x = (p.getX(a) + p.getX(b)) * 0.5;
        const y = (p.getY(a) + p.getY(b)) * 0.5;
        const z = (p.getZ(a) + p.getZ(b)) * 0.5;
        if (x < -0.12 || x > 0.36 || y < 1.34 || y > 1.59 || z < 0.30) continue;
      }
      const key = a < b ? a * 4194304 + b : b * 4194304 + a;
      m.set(key, (m.get(key) || 0) + 1);
    }
    if (k === "coat") assert.ok(m.size > 100, "exposed chest flap has a curved hem at both detail levels");
    openEdges[k === "coat" ? "lapel" : k] = [...m.values()].filter((c) => c !== 2).length;
  }
  console.log(`[naiwa craft gate] watertight ${tier} openEdges=${JSON.stringify(openEdges)}`);
  assert.deepEqual(openEdges, { hatCrown: 0, sack: 0, sackBunch: 0, beard: 0, lapel: 0 }, "sculpted felt and the exposed chest seam have no open edges");
}

test("all Santa Naiwa sculpt meshes are NaN-free, non-degenerate and FLIP === 0 (high + low tier)", () => {
  const report = [];
  for (const [tier, geos] of [["high", GEOS], ["low", buildNaiwaSculptGeometries(true)]]) {
    assertWatertight(geos, tier);
    assertBeardGap(geos, tier);
    for (const [name, geo] of Object.entries(geos)) {
      const pos = geo.attributes.position.array;
      const nor = geo.attributes.normal.array;
      for (let i = 0; i < pos.length; i++) assert.ok(Number.isFinite(pos[i]), `${tier}/${name}: NaN position`);
      for (let i = 0; i < nor.length; i++) assert.ok(Number.isFinite(nor[i]), `${tier}/${name}: NaN normal`);
      const idx = geo.index ? geo.index.array : Array.from({ length: pos.length / 3 }, (_, i) => i);
      let degenerate = 0, flips = 0;
      const a = V(), b = V(), c = V(), cr = V(), n = V();
      for (let t = 0; t < idx.length; t += 3) {
        a.fromArray(pos, idx[t] * 3); b.fromArray(pos, idx[t + 1] * 3); c.fromArray(pos, idx[t + 2] * 3);
        cr.crossVectors(b.clone().sub(a), c.clone().sub(a));
        if (!(cr.length() > 2e-10)) { degenerate++; continue; }
        n.fromArray(nor, idx[t] * 3).add(V().fromArray(nor, idx[t + 1] * 3)).add(V().fromArray(nor, idx[t + 2] * 3));
        if (cr.dot(n) < 0) flips++;
      }
      const allow = name === "buckle" ? Math.ceil((idx.length / 3) * 0.02) : 0;
      assert.ok(degenerate <= allow, `${tier}/${name}: ${degenerate} degenerate triangles`);
      assert.equal(flips, 0, `${tier}/${name}: FLIP=${flips}`);
      if (tier === "high") report.push(`${name}:${idx.length / 3}`);
    }
  }
  console.log(`[naiwa mesh gate] FLIP=0 NaN=0 tris ${report.join(" ")}`);
});

test("Santa Naiwa: headPen === 0, torsoPen === 0, handTorsoPen === 0 across side-standing idle / typing / mouse / AI thinking / shield / edge-peek / idle acts", () => {
  const tot = { headPen: 0, torsoPen: 0, handTorsoPen: 0, neckPen: 0, minHead: Infinity, minBeard: Infinity, minEye: Infinity, minSack: Infinity, minHat: Infinity, minTorsoCenter: Infinity, minHandBody: Infinity, minHandCoat: Infinity, minHandTrim: Infinity, minNeck: Infinity };
  const bad = [];
  for (const { sc, r } of AUDIT) {
    for (const k of ["headPen", "torsoPen", "handTorsoPen", "neckPen"]) tot[k] += r[k];
    for (const k of Object.keys(tot).filter((x) => x.startsWith("min"))) tot[k] = Math.min(tot[k], r[k]);
    if (r.headPen || r.torsoPen || r.handTorsoPen || r.neckPen || r.minSack <= 0 || r.minBeard <= 0 || r.minHat <= 0) {
      bad.push(`${sc.name} [${r.trimHit || ""}]: head=${r.headPen} torso=${r.torsoPen} hand=${r.handTorsoPen} neck=${r.neckPen} beard=${r.minBeard.toFixed(3)} sack=${r.minSack.toFixed(3)} hat=${r.minHat.toFixed(3)} handBody=${r.minHandBody.toFixed(3)} handCoat=${r.minHandCoat.toFixed(3)} handTrim=${r.minHandTrim.toFixed(3)} neckGap=${r.minNeck.toFixed(3)}`);
    }
  }
  console.log(
    `[naiwa pose gate] scenarios=${ALL.length} headPen=${tot.headPen} torsoPen=${tot.torsoPen} handTorsoPen=${tot.handTorsoPen} sackNeckPen=${tot.neckPen} headClearance=${tot.minHead.toFixed(4)} beardClearance=${tot.minBeard.toFixed(4)} eyeClearance=${tot.minEye.toFixed(4)} sackClearance=${tot.minSack.toFixed(4)} hatClearance=${tot.minHat.toFixed(4)} sleeveCenterClearance=${tot.minTorsoCenter.toFixed(4)} handBodyClearance=${tot.minHandBody.toFixed(4)} handCoatClearance=${tot.minHandCoat.toFixed(4)} handTrimClearance=${tot.minHandTrim.toFixed(4)} sackNeckClearance=${tot.minNeck.toFixed(4)}`,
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
  assert.equal(tot.neckPen, 0);
  assert.ok(tot.minBeard > 0 && tot.minSack > 0 && tot.minHat > 0);
});

test("sleeve tubes never fold or flip (FLIP === 0), shoulder sockets stay round and wrists have zero fold-back hooks", () => {
  let flips = 0, worstWrist = 0, worstRatio = Infinity, worstAdvance = Infinity;
  for (const sc of ALL) {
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
          const ratio = ds / ang / evalNaiwaSleeveRadius(t, a.pose.bellyW);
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
      const handUp = V(0, 1, 0).transformDirection(a.pose.hand);
      worstWrist = Math.max(worstWrist, Math.acos(clamp(handUp.dot(a.pose.endT), -1, 1)));
      const chord = c.p3.clone().sub(c.p0).normalize();
      assert.ok(a.pose.endT.dot(chord) > -0.35, `${sc.name}: wrist hook-back side=${a.side} endT=${fmt(a.pose.endT, 2)} chord=${fmt(chord, 2)}`);
    }
  }
  console.log(`[naiwa sleeve gate] FLIP=${flips} minCurvatureRadius/tubeRadius=${worstRatio.toFixed(2)} minAdvance=${worstAdvance.toFixed(3)} wristAxisError=${((worstWrist * 180) / Math.PI).toFixed(2)}deg`);
  assert.equal(flips, 0);
  assert.ok(worstWrist < 1e-3);
});

test("side-standing idle matches Image 2: ~32° turn to screen-left, right hand rests on the round belly, left hand grips the sack neck", () => {
  const deg = (NAIWA_STANCE.yaw * 180) / Math.PI;
  assert.ok(deg <= -28 && deg >= -36, `body yaw ${deg.toFixed(1)}° must be within -28°~-36°`);
  assert.ok(NAIWA_STANCE.neckYaw < 0 && NAIWA_STANCE.neckYaw > -0.6, "the round head turns a little further toward screen-left");
  const q = IDQ;
  const [belly, grip] = stanceArms(q, 1, P.deskIdle);
  // 仅收窄扶肚一侧。回正和握袋使用原始手/袖比例，避免误改共享网格。
  const [front] = stanceArms(q, 0, P.deskIdle);
  const width = (m) => V().setFromMatrixColumn(m, 0).length();
  assert.ok(Math.abs(width(grip.pose.hand) - NAIWA_ARM.handScale) < 1e-6);
  assert.ok(Math.abs(width(front.pose.hand) - NAIWA_ARM.handScale) < 1e-6);
  assert.ok(width(belly.pose.hand) / width(front.pose.hand) < 0.90);
  assert.ok(width(belly.pose.cuff) / width(grip.pose.cuff) < 0.90);
  assert.ok(evalNaiwaSleeveRadius(0.5, belly.pose.bellyW) < evalNaiwaSleeveRadius(0.5, grip.pose.bellyW) * 0.88);
  assert.equal(evalNaiwaSleeveRadius(0, belly.pose.bellyW), evalNaiwaSleeveRadius(0));
  // 右手（屏幕左侧 L 臂）：四指微曲平伏贴在肚皮外表面，保持极微小净空，掌心位于奶白肚皮区域
  let minBelly = Infinity, minCoat = Infinity, minTrim = Infinity;
  for (const hp of handAt(NAIWA_STANCE.bellyCurl)) {
    const p = V(hp.x, hp.y, hp.z).applyMatrix4(belly.pose.hand);
    minBelly = Math.min(minBelly, evalNaiwaBodySDF(p.x, p.y, p.z));
    minCoat = Math.min(minCoat, evalNaiwaCoatSDF(p.x, p.y, p.z));
    minTrim = Math.min(minTrim, trimSDF(p));
  }
  const palm = V(0, 0.048, -0.046).applyMatrix4(belly.pose.hand);
  assert.ok(STANCE.bellySurface.x < 0 && isInNaiwaCoatOpening(STANCE.bellySurface.x, STANCE.bellySurface.y), "the right hand rests on the exposed cream belly (screen-left side)");
  assert.ok(minBelly > 0.004 && minBelly < 0.03, `belly paw keeps a tiny clear gap (${minBelly.toFixed(4)})`);
  assert.ok(minCoat > 0 && minTrim > 0, `belly paw clears the coat (${minCoat.toFixed(4)}) and the fur trims (${minTrim.toFixed(4)})`);
  // 左手（R 臂）：攥握肩前袋口束结——束结中心落在弯曲四指与掌心之间，手本身零压入外套 / 身体
  const N = neckShape(1);
  const gripPalm = V(0, 0.050, -0.03).applyMatrix4(grip.pose.hand);
  let inBunch = 0, minGripCoat = Infinity;
  for (const hp of handAt(NAIWA_STANCE.gripCurl)) {
    const p = V(-hp.x, hp.y, hp.z).applyMatrix4(grip.pose.hand);
    const l = p.clone().applyMatrix4(N.bunchInv);
    if (evalNaiwaSackBunchSDF(l.x, l.y, l.z) < 0) inBunch++;
    minGripCoat = Math.min(minGripCoat, evalNaiwaCoatSDF(p.x, p.y, p.z), evalNaiwaBodySDF(p.x, p.y, p.z));
  }
  const gripGap = gripPalm.distanceTo(N.bunchC);
  console.log(`[naiwa stance gate] yaw=${deg.toFixed(1)}° neck=${((NAIWA_STANCE.neckYaw * 180) / Math.PI).toFixed(1)}° bellyPawGap=${minBelly.toFixed(4)} bellyPawCoat=${minCoat.toFixed(4)} bellyPawTrim=${minTrim.toFixed(4)} gripPalm→bunch=${gripGap.toFixed(3)} gripFingersInBunch=${inBunch} gripPawCoat=${minGripCoat.toFixed(4)} palm=${fmt(palm)}`);
  assert.ok(gripGap < 0.12, `left paw grips the sack neck bunch (${gripGap.toFixed(3)})`);
  assert.ok(inBunch > 10, "curled fingers wrap into the gathered sack neck");
  assert.ok(minGripCoat > 0, "gripping paw never sinks into the coat / body");
  assert.ok(NAIWA_STANCE.gripCurl > 0.8 && NAIWA_STANCE.bellyCurl < 0.45, "grip paw clenched, belly paw relaxed");
});

test("typing / mouse / AI / shield / peek / pet / cheer turn the body square to the desk; idle smoothly returns to the side stance", () => {
  assert.equal(naiwaShouldStandSideways({}), true);
  for (const k of ["typing", "mousing", "aiThinking", "aiWaiting", "shielding", "peeking", "grabbed", "cheering", "petting"]) {
    assert.equal(naiwaShouldStandSideways({ [k]: true }), false, `${k} must square up to the desk`);
  }
  assert.equal(naiwaShouldStandSideways({ waveAmt: 0.4 }), false);
  assert.equal(naiwaShouldStandSideways({ peekAmt: 0.3 }), false);
  // 回正快于入侧（一开始打字 / 动鼠标立刻回正），两向都是指数平滑（零跳变）
  assert.ok(NAIWA_STANCE_RATE.exit > NAIWA_STANCE_RATE.enter && NAIWA_STANCE_RATE.enter > 1);
  let w = 1, maxStep = 0;
  for (let i = 0; i < 120; i++) {
    const next = w + (0 - w) * (1 - Math.exp(-0.0167 * NAIWA_STANCE_RATE.exit));
    maxStep = Math.max(maxStep, Math.abs(next - w));
    w = next;
  }
  assert.ok(w < 0.01 && maxStep < 0.15, `smooth square-up (max per-frame step ${maxStep.toFixed(3)})`);
  const src = read("src/pet/live3d-naiwa.js");
  assert.match(src, /naiwaShouldStandSideways\(\{ typing, mousing, aiThinking, aiWaiting, shielding, peeking, grabbed, cheering, petting/);
  assert.match(src, /NAIWA_STANCE\.yaw \* sideW/);
  assert.match(src, /evalNaiwaSackNeckCurve\(sideW\)/);
  // 侧身 ↔ 回正全过渡：袋口束结沿前外侧圆弧移动，任意过渡帧零压入外套；垂搭态稳稳贴在左肩前（≤ 3cm）
  const bunchGeo = buildNaiwaSculptGeometries(true).sackBunch.attributes.position.array;
  let worst = Infinity, drapeRest = Infinity;
  for (let i = 0; i <= 20; i++) {
    const hold = i / 20;
    const M = naiwaSackBunchMatrix(hold);
    for (let k = 0; k < bunchGeo.length; k += 3) {
      const p = V(bunchGeo[k], bunchGeo[k + 1], bunchGeo[k + 2]).applyMatrix4(M);
      const d = evalNaiwaCoatSDF(p.x, p.y, p.z);
      worst = Math.min(worst, d);
      if (i === 0) drapeRest = Math.min(drapeRest, d);
    }
    const curve = evalNaiwaSackNeckCurve(hold);
    for (let u = 0; u <= 1.0001; u += 0.025) {
      const p = curve.getPoint(Math.min(1, u));
      worst = Math.min(worst, evalNaiwaCoatSDF(p.x, p.y, p.z) - evalNaiwaSackNeckRadius(Math.min(1, u)) * 1.07);
    }
  }
  console.log(`[naiwa drape gate] sackNeck/bunch→coat min=${worst.toFixed(4)} drapedRestGap=${drapeRest.toFixed(4)}`);
  assert.ok(worst > 0, `sack neck & bunch never sink into the coat (${worst.toFixed(4)})`);
  assert.ok(drapeRest < 0.03, "draped bunch rests on the left shoulder front");
  // 图 2：攥握态袋口布管平伏翻过左肩头（不高高拱起成拐杖弯）
  const held = evalNaiwaSackNeckCurve(1);
  let neckTop = -Infinity;
  for (let u = 0; u <= 1.0001; u += 0.02) neckTop = Math.max(neckTop, held.getPoint(Math.min(1, u)).y + evalNaiwaSackNeckRadius(Math.min(1, u)));
  console.log(`[naiwa drape gate] heldNeckTopAboveShoulder=${(neckTop - NAIWA_ARM.shoulderY).toFixed(3)}`);
  assert.ok(neckTop < NAIWA_ARM.shoulderY + 0.30, `held sack neck lies flat over the shoulder (top ${neckTop.toFixed(3)})`);
});

test("Naiwa shoulder folds: five seamless pleats stay within the audited tube envelope at both detail levels", () => {
  const rootR = evalNaiwaSackNeckRadius(0);
  assert.ok(rootR > 0.03 && rootR < 0.5 * evalNaiwaSackNeckRadius(0.35), "the shoulder folds taper into the sack lip");
  for (const radial of [20, 30]) {
    for (let i = 0; i <= 48; i++) {
      const u = i / 48;
      const base = evalNaiwaSackNeckRadius(u);
      const folds = Array.from({ length: radial }, (_, j) => naiwaShoulderPleat(u, (2 * Math.PI * j) / radial));
      assert.ok(Math.abs(folds[0] - naiwaShoulderPleat(u, 2 * Math.PI)) < 1e-12, "full circle joins without a seam");
      const radii = folds.map((_, j) => naiwaShoulderRadius(u, (2 * Math.PI * j) / radial));
      for (const radius of radii) {
        // 只让凹槽向内收深；外缘仍在原有碰撞包络内。
        assert.ok(radius >= base * 0.81 - 1e-10 && radius <= base * 1.07 + 1e-10);
      }
      if (u >= 0.12 && u <= 0.90) assert.ok(Math.max(...radii) - Math.min(...radii) > base * 0.17, "cloth ridges reach the bag opening");
      if (u === 0 || u === 1) assert.ok(folds.every((f) => f === 0), "both ends meet the gathered fabric");
      if (u >= 0.35 && u <= 0.92) {
        const crests = folds.filter((f, j) => f > 0 && folds[(j + 1) % radial] <= 0);
        assert.equal(crests.length, 5);
      }
    }
  }
});

test("Naiwa manual paw wave: a single soft wink with no trailing lid, disabled during other expressions", () => {
  assert.equal(naiwaPawWink(-1), 0);
  assert.equal(naiwaPawWink(400), 1);
  assert.equal(naiwaPawWink(661), 0);
  let prev = 0;
  for (let t = 0; t <= 940; t += 10) {
    const w = naiwaPawWink(t);
    assert.ok(w >= 0 && w <= 1 && Math.abs(w - prev) < 0.10);
    assert.ok(t <= 400 ? w >= prev : w <= prev, "one wink only");
    assert.equal(naiwaPawWink(t, true), 0, "blocked interaction must not override the current expression");
    prev = w;
  }
});

test("Naiwa seam occlusion follows the waist and keeps the skin above the shawl clear", () => {
  for (const layer of ["body", "coat"]) {
    const { position, aAO } = GEOS[layer].attributes;
    let waistband = 0, cheek = 0;
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i), ao = aAO.getX(i);
      assert.ok(ao >= 0 && ao <= 1, "baked occlusion is finite and bounded");
      if (Math.abs(y - NAIWA_COAT.beltY) < NAIWA_COAT.beltH * 0.5) {
        assert.ok(ao >= 0.81);
        waistband++;
      }
      if (y > 1.79 && y < 1.85 && position.getX(i) > 0.15 && position.getZ(i) > 0.12) {
        const d = evalNaiwaBeardSDF(position.getX(i), y, position.getZ(i));
        if (layer === "body" && d < 0.075) {
          const contact = 0.86 * (1 - smooth(0, 0.075, d));
          assert.ok(ao >= contact - 1e-5 && ao <= Math.max(contact + 1e-5, 0.25), "cheek receives only the local beard shadow");
        } else assert.ok(ao < 0.25, "the hidden top edge of the coat cutout must not project onto the cheek");
        cheek++;
      }
    }
    assert.ok(waistband > 40);
    if (layer === "body") assert.ok(cheek > 0);
  }
});

test("gripped 5-pleat sack flounce hangs fully in front of the left front lapel trim: zero white fur inside the open wine cavity", () => {
  // 攥握态（侧身待机）布兜：束结 + 5 褶空心布筒（内腔按实心填满计算，任何白绒顶点落进敞口暗腔都算穿模）
  const S = NAIWA_SACK_NECK;
  const T = V(...S.tail);
  const L = T.length();
  const M = naiwaSackBunchMatrix(1);
  const inv = M.clone().invert();
  // 保守外包络：束结椭球 ∪ 褶脊最大外鼓（×1.12）的张口布筒，敞口下摆荷叶边 +8%
  const envelope = (l) => {
    const hu = l.dot(T) / (L * L);
    const h = clamp(hu, 0, 1);
    const radial = l.clone().addScaledVector(T, -h).length();
    let tube = radial - (S.tailR0 + (S.tailR1 - S.tailR0) * Math.pow(h, 0.95)) * 1.12;
    if (hu > 1.08) tube = Math.max(tube, (hu - 1.08) * L);
    if (hu < 0) tube = Math.max(tube, -hu * L);
    const e = Math.hypot(l.x / S.bunch[0], l.y / S.bunch[1], l.z / S.bunch[2]);
    return { tube, knot: (e - 1) * Math.min(...S.bunch) };
  };
  // 1) 前襟白绒边全部真实网格顶点 → 布兜实心外包络：零进入，保持正净空
  const trimPos = GEOS.trim.attributes.position.array, trimNor = GEOS.trim.attributes.normal.array;
  let minEnv = Infinity, minTube = Infinity, inside = 0;
  for (let k = 0; k < trimPos.length; k += 3) {
    const l = V(trimPos[k], trimPos[k + 1], trimPos[k + 2]).applyMatrix4(inv);
    const { tube, knot } = envelope(l);
    minTube = Math.min(minTube, tube);
    minEnv = Math.min(minEnv, tube, knot);
    if (Math.min(tube, knot) < 0) inside++;
  }
  // 2) 布兜（束结 + 5 褶布筒 + 内腔）全部顶点 → 白绒边真实网格（最近顶点法向符号距离）：全部在绒边外侧
  const bunchPos = GEOS.sackBunch.attributes.position.array;
  let minBunch = Infinity, bunchIn = 0;
  for (let k = 0; k < bunchPos.length; k += 3) {
    const p = V(bunchPos[k], bunchPos[k + 1], bunchPos[k + 2]).applyMatrix4(M);
    let bd = Infinity, bi = -1;
    for (let j = 0; j < trimPos.length; j += 3) {
      const dx = p.x - trimPos[j], dy = p.y - trimPos[j + 1], dz = p.z - trimPos[j + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bd) { bd = d2; bi = j; }
    }
    const side = (p.x - trimPos[bi]) * trimNor[bi] + (p.y - trimPos[bi + 1]) * trimNor[bi + 1] + (p.z - trimPos[bi + 2]) * trimNor[bi + 2];
    const d = Math.sign(side) * Math.sqrt(bd);
    minBunch = Math.min(minBunch, d);
    if (d < 0) bunchIn++;
  }
  console.log(`[naiwa flounce gate] trimVerts→bunchEnvelope min=${minEnv.toFixed(4)} trimVerts→pleatedTube min=${minTube.toFixed(4)} trimVertsInside=${inside} sackBunchVerts→trim min=${minBunch.toFixed(4)} sackBunchVertsInside=${bunchIn}`);
  assert.equal(inside, 0, "no white lapel trim vertex inside the gripped sack bunch / open flounce cavity");
  assert.ok(minEnv > 0.001, `lapel trim keeps a positive clearance from the gripped sack bunch (${minEnv.toFixed(4)})`);
  assert.ok(minTube > 0.008, `pleated flounce tube hangs clearly in front of the lapel trim (${minTube.toFixed(4)})`);
  assert.equal(bunchIn, 0, "no sack bunch vertex sinks into the white lapel trim");
  assert.ok(minBunch > 0.002, `sack bunch vertices stay outside the lapel trim (${minBunch.toFixed(4)})`);
});

test("Santa hat hugs the round head: smooth full-width brim wrapped back-down along the low round forehead, no bald crown, zero eye occlusion, soft drooping body (no tall hollow hook)", () => {
  const brim = GEOS.hatBrim.attributes.position.array;
  let minX = Infinity, maxX = -Infinity, sumX = 0;
  for (let i = 0; i < brim.length; i += 3) {
    const p = naiwaHatToBody(V(brim[i], brim[i + 1], brim[i + 2]));
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    sumX += p.x;
  }
  const centre = sumX / (brim.length / 3);
  assert.ok(Math.abs(centre) < 0.01, `brim must be centred (centre x=${centre.toFixed(3)})`);
  // 略向右后斜扣（不歪成高帽）；帽檐圈中心后移、顺着圆额头向后下方紧裹（圣诞奶蛙原图：额前贴着眼上缘、脑后压到后颈上沿）
  assert.ok(NAIWA_HAT.tiltZ < 0 && NAIWA_HAT.tiltZ > -0.16 && NAIWA_HAT.tiltX < -0.45 && NAIWA_HAT.tiltX > -0.60, "brim wrapped back-down along the round forehead, toward the back-right");
  assert.ok(NAIWA_HAT.brimZ < evalNaiwaHeadShift(NAIWA_HAT.brimY) - 0.04, "brim ring centre sits back on the skull (front edge hugs the forehead instead of floating like a headband)");
  const brow = evalNaiwaBrimCenter(1.1).y;
  for (const side of [0, Math.PI]) {
    assert.ok(brow - evalNaiwaBrimCenter(side).y > 0.018, "arched brim rises above the brow and follows both temples");
  }
  // 帽檐圈中心线贴头：前额段（帽子局部 +z 半圈）中心线离头皮 ≤ 0.06（旧版 0.081 悬浮发箍感）
  let ringFloat = 0;
  for (let i = 0; i <= 16; i++) {
    const th = (i / 16) * Math.PI;
    const c = naiwaHatToBody(evalNaiwaBrimCenter(th));
    ringFloat = Math.max(ringFloat, evalNaiwaBodySDF(c.x, c.y, c.z));
  }
  assert.ok(ringFloat < 0.06, `front brim hugs the forehead (centre-line float ${ringFloat.toFixed(3)})`);
  const headAtEyes = evalNaiwaProfile(NAIWA_EYE.y);
  assert.ok(maxX - minX > headAtEyes * 2.1, `brim wraps the full head width (${(maxX - minX).toFixed(3)} vs head ${(headAtEyes * 2).toFixed(3)})`);
  // 不露光脑门：帽檐以上的全部头顶表面都被帽冠 / 帽檐包住
  let exposed = 0, total = 0;
  for (let y = 2.0; y <= NAIWA_BODY.topY; y += 0.004) {
    const r = evalNaiwaProfile(y);
    for (let a = 0; a < Math.PI * 2; a += 0.08) {
      const hp = naiwaBodyToHat(V(Math.cos(a) * r, y, Math.sin(a) * r * evalNaiwaDepth(y) + evalNaiwaHeadShift(y)));
      const theta = Math.atan2(hp.z / NAIWA_HAT.brimRz, hp.x / NAIWA_HAT.brimR);
      if (hp.y < evalNaiwaBrimCenter(theta).y - NAIWA_HAT.brimTube * 0.9) continue;
      total++;
      if (!(brimClearance(hp) < 0 || evalNaiwaHatSDF(hp.x, hp.y, hp.z) < 0)) exposed++;
    }
  }
  assert.ok(total > 200);
  assert.equal(exposed, 0, `${exposed}/${total} bald head-top samples exposed`);
  // 零遮眼：帽檐与大圆眼 3D 零接触，帽檐下沿紧贴眼顶之上
  for (const s of [-1, 1]) {
    const e = evalNaiwaEyePose(s);
    const ec = V(e.x, e.y, e.z);
    let minD = Infinity, lowest = Infinity;
    for (let i = 0; i < brim.length; i += 3) {
      const p = naiwaHatToBody(V(brim[i], brim[i + 1], brim[i + 2]));
      minD = Math.min(minD, p.distanceTo(ec) - NAIWA_EYE.r);
      // 只看眼球前方 / 同一深度的帽檐（藏在圆头侧后方的帽檐被头本身挡住，不会遮眼）
      if (Math.abs(p.x - ec.x) < NAIWA_EYE.r && p.z > ec.z - NAIWA_EYE.r) lowest = Math.min(lowest, p.y);
    }
    const gap = lowest - (e.y + NAIWA_EYE.r);
    assert.ok(minD > 0.005, `eye ${s}: brim must not touch the eye (${minD.toFixed(4)})`);
    // 圣诞奶蛙原图：眼上缘到白绒帽檐底缘只露一小段矮圆明黄额头（3D 竖直间隙 0.30~0.55 个眼球直径；
    // 侧身屏幕投影实测 ≈ 0.55~0.70×，见 1:1 像素地标单测），帽檐仍压住头顶（零秃顶）
    assert.ok(gap > 0.04 && gap < 0.09, `eye ${s}: short round yellow forehead between the eye and the brim (gap=${gap.toFixed(4)})`);
    console.log(`[naiwa hat gate] eye=${s} eyeClearance=${minD.toFixed(4)} foreheadAboveEye=${gap.toFixed(4)} (${(gap / (2 * NAIWA_EYE.r)).toFixed(2)}x eye diameter)`);
  }
  // 帽身贴头：帽冠最高点距头顶 < 0.30（不高高拱起），帽身沿后脑右侧软糯垂落：帽身中段与头 / 帽檐之间无大空隙、零穿头
  let crownTop = -Infinity;
  const crown = GEOS.hatCrown.attributes.position.array;
  for (let i = 0; i < crown.length; i += 3) crownTop = Math.max(crownTop, naiwaHatToBody(V(crown[i], crown[i + 1], crown[i + 2])).y);
  assert.ok(crownTop - NAIWA_BODY.topY < 0.30, `hat crown hugs the head (rise ${(crownTop - NAIWA_BODY.topY).toFixed(3)})`);
  let maxGap = 0, minGap = Infinity;
  for (let u = 0.30; u <= 0.75; u += 0.05) {
    const c = naiwaHatToBody(evalNaiwaHatCurve(u));
    const rr = evalNaiwaHatConeRadius(u);
    const toHead = evalNaiwaBodySDF(c.x, c.y, c.z) - rr;
    const toBrim = brimClearance(naiwaBodyToHat(c)) - rr;
    maxGap = Math.max(maxGap, Math.min(toHead, toBrim));
    minGap = Math.min(minGap, toHead);
  }
  console.log(`[naiwa hat gate] brimWidth=${(maxX - minX).toFixed(3)} headWidthAtEyes=${(headAtEyes * 2).toFixed(3)} baldExposed=${exposed}/${total} crownRise=${(crownTop - NAIWA_BODY.topY).toFixed(3)} tailGapMax=${maxGap.toFixed(3)} tailHeadClearance=${minGap.toFixed(3)}`);
  assert.ok(minGap > 0, "hat body never sinks into the head");
  assert.ok(maxGap < 0.12, `drooping hat body stays close to the head (no hollow hook, gap ${maxGap.toFixed(3)})`);
  // 大号绒球从高挺帽冠舒展外飘到头侧后方（低于帽冠、高于肩头），与红绒帽尖紧实衔接，且离开头侧 / 耳旁留出灵动空隙（不死贴后颈）
  const pom = naiwaHatToBody(evalNaiwaPompomCenter(V()));
  assert.ok(pom.y < NAIWA_HAT.brimY && pom.y > NAIWA_ARM.shoulderY + 0.3, `pompom hangs beside / behind the head (y=${pom.y.toFixed(3)})`);
  assert.ok(evalNaiwaPompomCenter(V()).distanceTo(evalNaiwaHatCurve(1)) < NAIWA_HAT.pomR, "pompom joins the hat tip");
  assert.ok(NAIWA_HAT.pomR >= 0.102 && NAIWA_HAT.pomR <= 0.112, "scaled-down round pompom");
  const pomHead = evalNaiwaBodySDF(pom.x, pom.y, pom.z) - NAIWA_HAT.pomR;
  console.log(`[naiwa hat gate] ringFloat=${ringFloat.toFixed(3)} pompom=${fmt(pom)} pompom→head gap=${pomHead.toFixed(3)}`);
  assert.ok(pomHead > 0.10, `pompom flares out clear of the head side / ear (${pomHead.toFixed(3)})`);
});

/** 礼盒（含顶部蝴蝶结余量）的有向包围盒 SDF（身体绑定空间）。 */
function giftSDF(g, p) {
  const gm = new Matrix4().compose(V(...g.pos), new Quaternion().setFromEuler(new Euler(...g.rot)), V(1, 1, 1));
  const inv = sackMatrix.clone().multiply(gm).invert();
  const l = p.clone().applyMatrix4(inv);
  const hx = g.size[0] / 2, hy = g.size[1] / 2 + 0.07, hz = g.size[2] / 2;
  const qx = Math.abs(l.x) - hx, qy = Math.abs(l.y - 0.035) - hy, qz = Math.abs(l.z) - hz;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
  return (outside + Math.min(Math.max(qx, qy, qz), 0)) * NAIWA_SACK.scale;
}

test("pompom keeps clear spacing from the sack neck, sack and gift boxes in the side stance and when squared up", () => {
  // 握袋 → 垂搭全程，连同绒球弹簧左右 / 前后最大摆角与摸头附加量一并覆盖。
  const pivot = evalNaiwaHatCurve(NAIWA_HAT.bendU);
  const pr = NAIWA_HAT.pomR * 1.08;
  let minGap = Infinity;
  for (let i = 0; i <= 20; i++) {
    const w = i / 20, neck = neckAt(w);
    for (const rx of [-0.18, 0, 0.18]) for (const rz of [-0.24, 0, 0.24]) {
      const rot = new Euler(rx * 0.55, 0, rz * 0.55 + Math.sign(rz) * 0.012);
      const tip = evalNaiwaPompomCenter().sub(pivot).applyEuler(rot).add(pivot);
      const pom = applyNaiwaSpine(naiwaHatToBody(tip), IDQ, V(), neck);
      minGap = Math.min(minGap, neckSDF(pom, w) - pr, sackSDFAt(pom, IDQ) - pr);
      for (const g of Object.values(NAIWA_GIFTS)) minGap = Math.min(minGap, giftSDF(g, pom) - pr);
    }
  }
  console.log(`[naiwa pompom gate] pompom→sack/neck/gifts min gap=${minGap.toFixed(4)}`);
  assert.ok(minGap > 0, `pompom must not touch the sack, neck or gifts (${minGap.toFixed(4)})`);
  // 双礼盒：后上方大号奶白礼盒 + 前侧小号苔绿礼盒
  const cream = NAIWA_GIFTS.cream, moss = NAIWA_GIFTS.moss;
  assert.ok(cream.size[0] * cream.size[1] * cream.size[2] > moss.size[0] * moss.size[1] * moss.size[2] * 1.8, "big cream box + small moss box");
  // 世界空间（身体绑定）：奶白大礼盒在后上方，苔绿小礼盒在前下方（各自袋口局部高度按零穿出袋壁调优）
  const creamW = naiwaSackToBody(V(...cream.pos)), mossW = naiwaSackToBody(V(...moss.pos));
  assert.ok(creamW.y > mossW.y && creamW.z < mossW.z && cream.pos[2] < moss.pos[2], "cream box sits behind / above, moss box in front");
  // 沉甸甸大礼袋：下缘垂到臀侧（低于皮带），袋身比上一版更饱满
  const low = naiwaSackToBody(V(0, -0.42, 0));
  assert.ok(low.y < NAIWA_COAT.beltY + 0.1, "heavy sack sags down to the hip");
  assert.ok(NAIWA_SACK.scale >= 1.1);
});

test("collectible craft: Santa hat bend creases + drape folds, cloudy fleece brim / pompom, draped sack folds, rolled rim + deep pocket, pleated flounce, beveled lidded gift boxes with 3D bows", () => {
  // ---- 帽子：拐弯内侧挤压褶 + 顺帽尾垂落布褶（只向内雕刻），折痕烘焙为暖酒红 AO ----
  let maxPinch = 0, minDepth = Infinity;
  for (let i = 0; i <= 60; i++) {
    const u = 0.2 + (i / 60) * 0.75;
    const c = evalNaiwaHatCurve(u);
    const r = evalNaiwaHatConeRadius(u);
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 12) {
      const p = c.clone().add(V(Math.cos(a) * r, Math.sin(a) * r * 0.7, Math.sin(a) * r * 0.7));
      const f = evalNaiwaHatFold(p.x, p.y, p.z);
      minDepth = Math.min(minDepth, f.depth);
      if (Math.abs(u - NAIWA_HAT_FOLDS.pinchU) < NAIWA_HAT_FOLDS.pinchW) maxPinch = Math.max(maxPinch, f.depth);
    }
  }
  const crownAO = GEOS.hatCrown.attributes.aAO.array;
  const creaseVerts = Array.from(crownAO).filter((v) => v > 0.45).length;
  // ---- 羊羔绒帽檐 / 大绒球：云朵团簇 AO（凹隙暗、绒团亮），绒球真实网格不超出解析间隙半径 ----
  const stats = (arr) => { let mx = 0, sum = 0; for (const v of arr) { mx = Math.max(mx, v); sum += v; } return { mx, mean: sum / arr.length }; };
  const brimAO = stats(GEOS.hatBrim.attributes.aAO.array), pomAO = stats(GEOS.pompom.attributes.aAO.array);
  const pomPos = GEOS.pompom.attributes.position.array;
  let pomMaxR = 0, pomMinR = Infinity;
  for (let i = 0; i < pomPos.length; i += 3) { const l = Math.hypot(pomPos[i], pomPos[i + 1], pomPos[i + 2]); pomMaxR = Math.max(pomMaxR, l); pomMinR = Math.min(pomMinR, l); }
  console.log(`[naiwa craft gate] hat pinchDepth=${maxPinch.toFixed(4)} minFoldDepth=${minDepth.toFixed(4)} creaseVerts=${creaseVerts} · brimAO max/mean=${brimAO.mx.toFixed(2)}/${brimAO.mean.toFixed(3)} pomAO max/mean=${pomAO.mx.toFixed(2)}/${pomAO.mean.toFixed(3)} pomR=${(pomMinR / NAIWA_HAT.pomR).toFixed(3)}..${(pomMaxR / NAIWA_HAT.pomR).toFixed(3)}xR`);
  assert.ok(minDepth >= 0, "hat folds only carve inward (never bulge toward the head / arms)");
  assert.ok(maxPinch > 0.012, `visible pinched crease on the inner bend (${maxPinch.toFixed(4)})`);
  assert.ok(creaseVerts > 200, `crease AO baked into the felt crown (${creaseVerts})`);
  assert.ok(brimAO.mx > 0.3 && brimAO.mean < 0.2 && pomAO.mx > 0.3 && pomAO.mean < 0.2, "needle-felt fleece: soft warm micro-crevice AO between bright tufts");
  // 光滑圆润的厚毛毡：绒球真实网格半径起伏 < 3%（旧版 ±5% 菜花 / 爆米花坑洼边），帽檐截面半径起伏 < 6%（95% 以上光滑轮廓线）
  assert.ok(pomMaxR <= NAIWA_HAT.pomR * 1.03 && pomMaxR - pomMinR < NAIWA_HAT.pomR * 0.03, "smooth round felt pompom silhouette (no cauliflower lumps)");
  {
    const bp = GEOS.hatBrim.attributes.position.array;
    let lo = Infinity, hi = 0, sideLo = Infinity, frontLip = 0;
    for (let i = 0; i < bp.length; i += 3) {
      const th = Math.atan2(bp[i + 2] / NAIWA_HAT.brimRz, bp[i] / NAIWA_HAT.brimR);
      const { x: cx, y: cy, z: cz } = evalNaiwaBrimCenter(th);
      const d = Math.hypot(bp[i] - cx, bp[i + 1] - cy, bp[i + 2] - cz) / NAIWA_HAT.brimTube;
      lo = Math.min(lo, d); hi = Math.max(hi, d);
      if (Math.sin(th) < 0.30) sideLo = Math.min(sideLo, d);
      if (Math.sin(th) > 0.95) {
        const r = (Math.hypot(bp[i], bp[i + 2]) - Math.hypot(cx, cz)) / NAIWA_HAT.brimTube;
        frontLip = Math.max(frontLip, r);
      }
    }
    console.log(`[naiwa craft gate] smooth felt: brimTube r/R=${lo.toFixed(3)}..${hi.toFixed(3)} pompom r/R=${(pomMinR / NAIWA_HAT.pomR).toFixed(3)}..${(pomMaxR / NAIWA_HAT.pomR).toFixed(3)}`);
    assert.ok(sideLo > 0.80 && hi < 1.20, "side and rear keep the thick felt cushion");
    assert.ok(lo > 0.53 && frontLip > 0.55 && frontLip < 0.70, `only the front brim flattens against the brow (${frontLip.toFixed(3)}R)`);
  }
  // 帽身只有 1 道自然宽柔的弯折内侧挤压折痕（单峰，零并排刻槽）
  {
    const prof = [];
    for (let i = 0; i <= 150; i++) {
      const u = 0.20 + (i / 150) * 0.75;
      const a = evalNaiwaHatCurve(u - 0.01), b = evalNaiwaHatCurve(u + 0.01), c = evalNaiwaHatCurve(u);
      const T = b.clone().sub(a).normalize();
      const K = a.clone().add(b).addScaledVector(c, -2);
      K.addScaledVector(T, -K.dot(T)).normalize();
      const p = c.clone().addScaledVector(K, evalNaiwaHatConeRadius(u));
      prof.push(evalNaiwaHatFold(p.x, p.y, p.z).depth);
    }
    let crests = 0;
    for (let i = 1; i < prof.length - 1; i++) if (prof[i] > prof[i - 1] && prof[i] >= prof[i + 1] && prof[i] > 0.006) crests++;
    console.log(`[naiwa craft gate] inner-bend crease crests=${crests}`);
    assert.equal(crests, 1, "exactly one soft wide felt crease on the inner bend (no parallel gill / tyre grooves)");
  }

  // ---- 礼袋：放射重力布褶（4–6 道主褶）+ 翻卷加厚袋口 + 深酒红暗腔 ----
  const D = NAIWA_SACK_DETAIL;
  let peaks = 0, minSackFold = Infinity;
  const ring = [];
  for (let i = 0; i < 360; i++) {
    const a = (i / 360) * Math.PI * 2;
    const r = 0.30;
    ring.push(evalNaiwaSackFold(Math.cos(a) * r, -0.05, Math.sin(a) * r).depth);
  }
  for (let i = 0; i < 360; i++) {
    minSackFold = Math.min(minSackFold, ring[i]);
    const a = ring[(i + 359) % 360], b = ring[i], c = ring[(i + 1) % 360];
    if (b > a && b >= c && b > D.foldAmp * 0.25) peaks++;
  }
  const rimTop = D.rimY + D.rimTube;
  const cavFloor = D.cav[1] - D.cav[4];
  const cavVerts = Array.from(GEOS.sack.attributes.aCav.array).filter((v) => v > 0.8).length;
  assert.ok(peaks >= 4 && peaks <= 6, `4–6 radial gravity folds around the sack body (${peaks})`);
  assert.ok(minSackFold >= 0, "sack folds only carve inward");
  assert.ok(evalNaiwaSackShellSDF(D.rimR, D.rimY, 0) < -D.rimTube * 0.8, "thick rolled cloth rim");
  assert.ok(evalNaiwaSackSDF(0, D.rimY - 0.08, 0) > 0 && evalNaiwaSackCavitySDF(0, D.rimY - 0.08, 0) < 0, "open pocket below the rim (boxes sit inside, not on a solid ball)");
  assert.ok(rimTop - cavFloor > 0.24, `deep pocket (${(rimTop - cavFloor).toFixed(3)})`);
  assert.ok(cavVerts > 150, `deep burgundy pocket interior baked (${cavVerts} verts)`);

  // ---- 攥口布兜：4–5 道竖向布褶 + 敞口内腔 ----
  const N = NAIWA_SACK_NECK;
  const tail = V(...N.tail);
  const axis = tail.clone().normalize();
  const e1 = V(1, 0, 0).addScaledVector(axis, -axis.x).normalize();
  const e2 = V().crossVectors(axis, e1);
  let pleats = 0;
  const cr = [];
  for (let i = 0; i < 360; i++) {
    const a = (i / 360) * Math.PI * 2;
    const p = tail.clone().multiplyScalar(0.8).addScaledVector(e1, Math.cos(a) * 0.08).addScaledVector(e2, Math.sin(a) * 0.08);
    cr.push(evalNaiwaSackBunchCrease(p.x, p.y, p.z));
  }
  for (let i = 0; i < 360; i++) if (cr[i] > cr[(i + 359) % 360] && cr[i] >= cr[(i + 1) % 360] && cr[i] > 0.3) pleats++;
  const mouth = tail.clone().multiplyScalar(0.97);
  assert.ok(pleats >= 4 && pleats <= 5, `pleated gathered flounce (${pleats} pleats)`);
  assert.ok(evalNaiwaSackBunchSDF(mouth.x, mouth.y, mouth.z) > 0, "flounce is an open cloth tube (hollow mouth), not a solid fin");
  assert.ok(Array.from(GEOS.sackBunch.attributes.aCav.array).some((v) => v > 0.6), "flounce mouth has a dark interior");

  // ---- 双礼盒：微倒角盒身 + 微凸盒盖分缝 + 十字缎带 + 立体蝴蝶结；零穿出袋壁、零悬空、彼此零穿插 ----
  const G = NAIWA_GIFT_CRAFT;
  assert.ok(G.overhang > 0.004 && G.lidH > 0.2, "lid overhangs the box body");
  const giftLocal = {};
  for (const [k, g] of Object.entries(NAIWA_GIFTS)) {
    const geo = buildNaiwaGiftGeometry(...g.size, false);
    const gm = new Matrix4().compose(V(...g.pos), new Quaternion().setFromEuler(new Euler(...g.rot)), V(1, 1, 1));
    let boxTop = -Infinity, bowTop = -Infinity, seamAO = 0, poke = 0, minY = Infinity, outside = 0, pomGap = Infinity;
    // 盒盖外凸 + 缎带厚度 + 垂在盒盖前面的飘带尾允许略超出旧版包围盒（≤ 3cm）；绒球间隙另以真实网格逐顶点核验
    const slack = 0.030;
    let excess = -Infinity;
    const pts = [];
    for (const [part, arr] of [["box", geo.box], ["ribbon", geo.ribbon]]) {
      const p = arr.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const l = V(p.getX(i), p.getY(i), p.getZ(i));
        if (part === "box") { boxTop = Math.max(boxTop, l.y); seamAO = Math.max(seamAO, arr.attributes.aAO.getX(i)); } else bowTop = Math.max(bowTop, l.y);
        const sl = l.clone().applyMatrix4(gm);
        pts.push(sl);
        minY = Math.min(minY, sl.y);
        // 袋口开口（唇缘内圈以内、唇缘高度以上）之外，礼盒任何顶点都必须留在袋壁外壳之内
        const inMouth = sl.y > D.rimY - 0.01 && Math.hypot(sl.x, sl.z) < D.rimR - D.rimTube;
        if (sl.y < D.rimY + 0.02 && !inMouth && evalNaiwaSackShellSDF(sl.x, sl.y, sl.z) > 0) poke++;
        const body = naiwaSackToBody(sl);
        excess = Math.max(excess, giftSDF(g, body));
        if (giftSDF(g, body) > slack) outside++;
      }
    }
    giftLocal[k] = { pts, inv: gm.clone().invert(), size: g.size };
    for (const [w] of [[1], [0], [0.5]]) {
      const pom = applyNaiwaSpine(naiwaHatToBody(evalNaiwaPompomCenter(V())), IDQ, V(), neckAt(w));
      for (let i = 0; i < pts.length; i += 3) pomGap = Math.min(pomGap, naiwaSackToBody(pts[i]).distanceTo(pom) - NAIWA_HAT.pomR * 1.08);
    }
    console.log(`[naiwa craft gate] gift=${k} pokeThroughSackWall=${poke} outsideGiftBounds=${outside} boundsExcess=${excess.toFixed(4)} bottomY=${minY.toFixed(3)} rimTop=${rimTop.toFixed(3)} bowRise=${(bowTop - boxTop).toFixed(3)} lidSeamAO=${seamAO.toFixed(2)} pompomGap=${pomGap.toFixed(4)}`);
    assert.equal(poke, 0, `${k}: gift box never pokes through the sack wall`);
    assert.equal(outside, 0, `${k}: gift + bow stay inside the audited clearance bounds`);
    assert.ok(minY < D.rimY, `${k}: gift sits inside the pocket (no floating)`);
    assert.ok(bowTop - boxTop > 0.03, `${k}: 3D bow loops stand up above the lid`);
    assert.ok(seamAO > 0.6, `${k}: lid seam contact shadow baked`);
    assert.ok(pomGap > 0, `${k}: pompom never touches the real gift mesh`);
  }
  // 两只礼盒彼此零穿插（盒身严格包围盒，不含蝴蝶结余量）
  let cross = 0;
  for (const [a, b] of [["cream", "moss"], ["moss", "cream"]]) {
    const B = giftLocal[b];
    for (const p of giftLocal[a].pts) {
      const l = p.clone().applyMatrix4(B.inv);
      if (Math.abs(l.x) < B.size[0] / 2 - 0.004 && Math.abs(l.y) < B.size[1] / 2 - 0.004 && Math.abs(l.z) < B.size[2] / 2 - 0.004) cross++;
    }
  }
  console.log(`[naiwa craft gate] sackFolds=${peaks} pocketDepth=${(rimTop - cavFloor).toFixed(3)} pocketVerts=${cavVerts} flouncePleats=${pleats} giftCross=${cross}`);
  assert.equal(cross, 0, "twin gift boxes never interpenetrate");
});

test("coat: short cream bridge from the buckle to the hem, fur edges wrap the belly and flow into the hem, belt passes under them, buckle window has zero white fur", () => {
  const c = NAIWA_COAT;
  const T = NAIWA_TRIM_LIMITS;
  const B = NAIWA_BUCKLE;
  const holeHalfW = B.holeW / 2, holeHalfH = B.holeH / 2;
  const pos = GEOS.trim.attributes.position.array;
  let inWindow = 0, centreStrip = 0, overBelt = 0;
  const hemTop = c.hemY + 0.024 + c.hemR * 1.15;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1];
    if (Math.abs(x) < holeHalfW + 0.01 && Math.abs(y - c.beltY) < holeHalfH + 0.01) inWindow++;
    // 金扣下方要有一小段奶白绒边，且不进入金扣开窗。
    if (Math.abs(x) < B.w / 2 + 0.04 && y < T.beltBot && y > hemTop) centreStrip++;
    if (y > T.beltBot && y < T.beltTop) overBelt++;
  }
  // 前襟两道白绒边：沿敞怀大圆弧绕过圆肚两侧（最宽处 |x| > 0.44），越过黑皮带后圆润内收汇入底圈下摆（末端靠近中线、贴近下摆高度）
  for (const path of [NAIWA_FRONT_EDGE_MAIN, NAIWA_FRONT_EDGE_NEAR]) {
    const xs = path.map((p) => Math.abs(p[0]));
    assert.ok(Math.max(...xs) > 0.44, "fur edge wraps around the round belly");
    const end = path[path.length - 1];
    assert.ok(Math.abs(end[0]) < 0.25 && Math.abs(end[1] - (c.hemY + 0.024)) < 0.05, "fur edge curves into the bottom hem");
    assert.ok(path.some((p) => p[1] > T.beltTop) && path.some((p) => p[1] < T.beltBot), "fur edge is continuous across the belt");
  }
  // 胸前斜襟压住另一片，围肚的两道前襟仍严格镜像，起点紧挨领圈前端。
  assert.equal(NAIWA_FRONT_EDGE_MAIN.length, NAIWA_FRONT_EDGE_NEAR.length);
  NAIWA_FRONT_EDGE_MAIN.forEach((p, i) => assert.ok(Math.abs(p[0] + NAIWA_FRONT_EDGE_NEAR[i][0]) < 1e-9 && p[1] === NAIWA_FRONT_EDGE_NEAR[i][1], "front edges are mirror-symmetric"));
  const [cfx, cfy] = NAIWA_COLLAR.front;
  assert.ok(Math.hypot(NAIWA_FRONT_EDGE_NEAR[0][0] - cfx, NAIWA_FRONT_EDGE_NEAR[0][1] - cfy) < 0.06, "front edges grow out of the collar front ends");
  assert.ok(NAIWA_FRONT_EDGE_NEAR[0][1] < NAIWA_COLLAR.side[1] && NAIWA_COLLAR.side[0] > 0.25, "collar rises symmetrically around the neck sides");
  // 绒边平贴在皮带外侧（皮带从绒边下方穿过）：带宽内外抬量与皮带鼓起量一致，零悬空零切穿
  assert.equal(evalNaiwaTrimBeltLift(c.beltY), 1);
  assert.equal(evalNaiwaTrimBeltLift(T.beltTop + 0.08), 0);
  assert.ok(T.lift > 0.02 && T.lift < 0.032);
  // 金扣镂空框中心只有黑皮带（框内无任何白绒）；奶油短绒后方是闭合的外套而非敞口
  for (let y = T.beltBot - 0.02; y > hemTop; y -= 0.02) assert.ok(!isInNaiwaCoatOpening(0, y), `closed red coat under the buckle at y=${y.toFixed(2)}`);
  console.log(`[naiwa trim gate] buckleWindow=${inWindow} centreStripUnderBuckle=${centreStrip} trimVertsOverBelt=${overBelt} beltLift=${T.lift}`);
  assert.equal(inWindow, 0, "zero white fur inside the buckle window");
  assert.ok(centreStrip > 100, "cream bridge remains visible below the buckle");
  const bridge = GEOS.trim.userData.tubes.find((t) => t.centers.every(([x]) => Math.abs(x) < 0.01));
  assert.ok(bridge && bridge.centers[0][1] < hemTop, "short bridge joins the hem");
  const tip = bridge.centers.at(-1)[1];
  assert.ok(tip >= c.beltY - B.h / 2 && tip < T.beltBot, "short bridge meets the buckle, never crosses the belt");
  assert.ok(overBelt > 50, "fur edges run continuously over the belt");
  // 宽厚黑亮皮带 + 粗壮圆角金方扣
  assert.ok(c.beltH >= 0.12 && B.w >= 0.18 && B.h >= 0.16 && B.r >= 0.035);
  // 圆挺大肚皮：向前浑圆挺出
  assert.ok(NAIWA_BELLY.cz + NAIWA_BELLY.rz > 0.70, "belly bulges forward");
});

test("standing-desk keyboard: the coat, belt and buckle never touch the keyboard, and both three-toe feet stay fully visible below it", () => {
  const kb = {
    x0: (L.deskDx - (L.boardW + 0.08) / 2) * L.kbScale, x1: (L.deskDx + (L.boardW + 0.08) / 2) * L.kbScale,
    y0: L.kbY - 0.022 * L.kbScale, y1: L.kbY + 0.106 * L.kbScale,
    z0: L.boardZ + (L.z0 + 2.5 * L.unit - (L.boardD + 0.08) / 2) * L.kbScale, z1: L.boardZ + (L.z0 + 2.5 * L.unit + (L.boardD + 0.08) / 2) * L.kbScale,
  };
  // 键帽 / 键盘底座更高处只在其真实纵深范围内
  const deckTopY = L.kbY + 0.028 * L.kbScale, baseTopY = L.kbY + 0.072 * L.kbScale;
  const baseZ0 = L.boardZ + (L.z0 + 2.5 * L.unit - L.boardD / 2) * L.kbScale;
  const capZ0 = L.boardZ + (L.z0 - 0.086) * L.kbScale;
  const inKeyboard = (p) => {
    if (p.x < kb.x0 || p.x > kb.x1 || p.z > kb.z1 || p.y < kb.y0 || p.y > kb.y1) return false;
    if (p.y <= deckTopY) return p.z >= kb.z0;
    if (p.y <= baseTopY) return p.z >= baseZ0;
    return p.z >= capZ0;
  };
  const toWorld = (p, q, yaw, drop) => {
    const d = applyNaiwaSpine(p, q, V());
    d.y -= drop;
    return d.applyAxisAngle(V(0, 1, 0), yaw).add(V(0, 0, L.petZ));
  };
  const meshes = ["body", "coat", "belt", "buckle", "trim", "hem"];
  let hits = 0, minGap = Infinity;
  const poses = [
    ["side-stance", IDQ, NAIWA_STANCE.yaw, 0],
    ["front idle", IDQ, 0, 0],
    ["typing", spineQ(NAIWA_TYPING.pitch, 0, 0), 0, NAIWA_TYPING.drop],
    ["typing yaw", spineQ(NAIWA_TYPING.pitch, 0.12, 0), 0, NAIWA_TYPING.drop],
  ];
  for (const [, q, yaw, drop] of poses) {
    for (const k of meshes) {
      const pos = GEOS[k].attributes.position.array;
      for (let i = 0; i < pos.length; i += 3) {
        if (pos[i + 1] > 1.3) continue;
        let p = V(pos[i], pos[i + 1], pos[i + 2]);
        if (k === "buckle") p.add(V(0, NAIWA_COAT.beltY, evalNaiwaBodyFrontZ(0, NAIWA_COAT.beltY) + NAIWA_COAT.thick + NAIWA_BUCKLE.lift));
        p = toWorld(p, q, yaw, drop);
        if (inKeyboard(p)) hits++;
        if (p.x > kb.x0 && p.x < kb.x1 && p.y > kb.y0 - 0.02 && p.y < kb.y1) minGap = Math.min(minGap, kb.z0 - p.z);
      }
    }
  }
  // 脚掌完整露出：投影到 560×520 视口后，脚掌 / 脚踝顶点全部位于键盘投影多边形之外（键盘在脚前方，凡落入即被遮挡）
  const cam = new PerspectiveCamera(NAIWA_CAMERA.fov, 560 / 520, 0.1, 60);
  cam.position.set(...NAIWA_CAMERA.pos);
  cam.lookAt(V(...NAIWA_CAMERA.look));
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  const corners = [];
  for (const x of [kb.x0, kb.x1]) for (const y of [kb.y0, kb.y1]) for (const z of [kb.z0, kb.z1]) corners.push(V(x, y, z).project(cam));
  const hull = convexHull(corners.map((c) => [c.x, c.y]));
  const foot = GEOS.foot.attributes.position.array;
  let occluded = 0, lowestKb = Math.min(...corners.map((c) => c.y)), highestFoot = -Infinity;
  for (const [yaw] of [[NAIWA_STANCE.yaw], [0]]) {
    for (const s of [-1, 1]) {
      const fm = new Matrix4().compose(V(s * NAIWA_LEG.ankleX, NAIWA_LEG.ankleY, NAIWA_LEG.ankleZ), new Quaternion().setFromEuler(new Euler(0, s * NAIWA_LEG.footYaw, 0)), V(NAIWA_LEG.footScale, NAIWA_LEG.footScale, NAIWA_LEG.footScale));
      for (let i = 0; i < foot.length; i += 3) {
        // 踝心以上、腿管半径以内的脚踝顶点藏在腿管内（本就不可见），不计入
        if (foot[i + 1] > -0.005 && Math.hypot(foot[i], foot[i + 2]) < (NAIWA_LEG.r1 / NAIWA_LEG.footScale) * 1.05) continue;
        const lp = V(s < 0 ? foot[i] : -foot[i], foot[i + 1], foot[i + 2]).applyMatrix4(fm);
        const w = lp.applyAxisAngle(V(0, 1, 0), yaw).add(V(0, 0, L.petZ)).project(cam);
        highestFoot = Math.max(highestFoot, w.y);
        if (pointInHull(hull, w.x, w.y)) occluded++;
      }
    }
  }
  console.log(`[naiwa keyboard gate] coat/belt/buckle∩keyboard=${hits} minBackEdgeGap=${minGap.toFixed(4)} occludedFootVerts=${occluded} footTopNdcY=${highestFoot.toFixed(3)} keyboardBottomNdcY=${lowestKb.toFixed(3)}`);
  assert.equal(hits, 0, "pet never intersects the standing-desk keyboard");
  assert.equal(occluded, 0, "three-toe feet are never hidden behind the keyboard");
  assert.ok(highestFoot < lowestKb, "feet sit fully below the keyboard on screen");
});

test("compact keyboard: on screen the mouse sits fully left of the keyboard with a clear transparent gap (zero overlap, zero touching)", () => {
  // 紧凑 65%：键盘较 90a7a13（kbScale 0.74）缩短 18%~22%，键鼠整体与奶蛙身体居中
  assert.ok(L.kbScale / 0.74 >= 0.78 && L.kbScale / 0.74 <= 0.82, `keyboard shortened 18-22% (scale ${L.kbScale})`);
  const VW = 560, VH = 520;
  const cam = new PerspectiveCamera(NAIWA_CAMERA.fov, VW / VH, 0.1, 60);
  cam.position.set(...NAIWA_CAMERA.pos);
  cam.lookAt(V(...NAIWA_CAMERA.look));
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  const px = (ndcX) => ((ndcX + 1) / 2) * VW;
  // 键盘：底座红框 / 奶白面板 / 键帽全部落在外框包围盒内（圆角外框的包围盒角点比真实网格更靠外，判定偏保守）
  const cx = L.deskDx, cz = L.z0 + 2.5 * L.unit;
  let kbMin = Infinity, kbMax = -Infinity;
  for (const x of [cx - (L.boardW + 0.08) / 2, cx + (L.boardW + 0.08) / 2]) {
    for (const y of [-0.022 - 0.05, 0.11]) {
      for (const z of [cz - (L.boardD + 0.08) / 2, cz + (L.boardD + 0.08) / 2]) {
        const w = naiwaKeyWorld(x, z);
        const p = V(w.x, L.kbY + y * L.kbScale, w.z).project(cam);
        kbMin = Math.min(kbMin, px(p.x));
        kbMax = Math.max(kbMax, px(p.x));
      }
    }
  }
  // 鼠标：真实 3D 网格全部顶点（含动鼠标时 ±0.05 的跟随位移与点击下压）
  let minGap = Infinity, mouseMin = Infinity, mouseMax = -Infinity;
  for (const dx of [-0.05, 0, 0.05]) {
    for (const dz of [-0.05, 0, 0.05]) {
      const rig = createDesignerMouse3D({ at: V(NAIWA_MOUSE.x + dx, NAIWA_MOUSE.y, NAIWA_MOUSE.z + dz), scale: NAIWA_MOUSE.scale, emblem: "naiwa" });
      rig.group.updateMatrixWorld(true);
      let mMax = -Infinity;
      rig.group.traverse((o) => {
        if (!o.geometry) return;
        const a = o.geometry.attributes.position;
        for (let i = 0; i < a.count; i++) {
          const p = V(a.getX(i), a.getY(i), a.getZ(i)).applyMatrix4(o.matrixWorld).project(cam);
          mMax = Math.max(mMax, px(p.x));
          mouseMin = Math.min(mouseMin, px(p.x));
        }
      });
      mouseMax = Math.max(mouseMax, mMax);
      minGap = Math.min(minGap, kbMin - mMax);
    }
  }
  const restGap = (() => {
    const rig = createDesignerMouse3D({ at: V(NAIWA_MOUSE.x, NAIWA_MOUSE.y, NAIWA_MOUSE.z), scale: NAIWA_MOUSE.scale, emblem: "naiwa" });
    rig.group.updateMatrixWorld(true);
    let m = -Infinity;
    rig.group.traverse((o) => {
      if (!o.geometry) return;
      const a = o.geometry.attributes.position;
      for (let i = 0; i < a.count; i++) m = Math.max(m, px(V(a.getX(i), a.getY(i), a.getZ(i)).applyMatrix4(o.matrixWorld).project(cam).x));
    });
    return kbMin - m;
  })();
  const centre = (mouseMin + kbMax) / 2;
  console.log(`[naiwa mouse gate] kbScale=${L.kbScale} (${((1 - L.kbScale / 0.74) * 100).toFixed(1)}% shorter) keyboardPx=${kbMin.toFixed(1)}..${kbMax.toFixed(1)} (w=${(kbMax - kbMin).toFixed(1)}) mouseRightPx(rest)=${(kbMin - restGap).toFixed(1)} gapRest=${restGap.toFixed(1)}px gapMinWhileMousing=${minGap.toFixed(1)}px deskCentrePx=${centre.toFixed(1)}`);
  assert.ok(restGap >= 16, `clear transparent gap between the mouse and the keyboard at rest (${restGap.toFixed(1)}px)`);
  assert.ok(minGap >= 8, `mouse never touches the keyboard on screen, even while following the cursor (${minGap.toFixed(1)}px)`);
  assert.ok(Math.abs(centre - VW / 2) < 12, `mouse + keyboard are centred under the pet (${centre.toFixed(1)}px)`);
  // 鼠标向左留白后，控鼠左爪的够取距离不比 90a7a13（鼠标世界坐标 x=-1.041, z=0.776）更远：控鼠依然精准顺滑
  const sh = V(-NAIWA_ARM.shoulderX, NAIWA_ARM.shoulderY, NAIWA_ARM.shoulderZ);
  const toLocal = (x, z) => V(x / L.petScale, (L.kbY + 0.05) / L.petScale, (z - L.petZ) / L.petScale);
  const reachNow = computeNaiwaMouseGoal(toLocal(NAIWA_MOUSE.x, NAIWA_MOUSE.z)).distanceTo(sh);
  const reachPrev = computeNaiwaMouseGoal(toLocal(-1.041, 0.776)).distanceTo(sh);
  assert.ok(reachNow <= reachPrev + 1e-6, `mouse is no farther from the left paw than before (${reachNow.toFixed(3)} vs ${reachPrev.toFixed(3)})`);
});

function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of p.slice().reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
function pointInHull(h, x, y) {
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false;
  }
  return true;
}

test("legacy Hoodie Doll IDs (doll / hoodie / santa_naiwa) migrate to Santa Naiwa with zero crashes", () => {
  const ids = SKINS.map((s) => s.id);
  assert.ok(ids.includes("naiwa"));
  assert.ok(!ids.includes("doll"));
  assert.equal(ids.length, 7);
  const naiwa = SKINS.find((s) => s.id === "naiwa");
  assert.equal(naiwa.name, "圣诞奶蛙");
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
  assert.equal(getPetUiTheme("naiwa").vars["--vp-accent"], "#B23A36");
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
  for (const token of ["shouldActivateAiThinking", "createEdgePeekController", "createThemeController", "naiwaDeskDemand", "stepNaiwaDeskReveal", "createIpVfxController", "createDesignerMouse3D", "belly_pat", "pom_shake", "doze", "shield", "petting", "celebrateAt"]) {
    assert.ok(src.includes(token), `missing ${token}`);
  }
});

test("AI thinking: paw stays below both green iris rings with a clear cheek gap, bubbles float clear of the pompom", () => {
  const cam = new PerspectiveCamera(NAIWA_CAMERA.fov, 560 / 520, 0.1, 60);
  cam.position.set(...NAIWA_CAMERA.pos);
  cam.lookAt(V(...NAIWA_CAMERA.look));
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  const toScreen = (p) => {
    const s = p.clone().add(V(0, 0, L.petZ)).project(cam);
    return V(s.x * (560 / 520), s.y, 0);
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
        const ec = V(e.x, e.y, e.z);
        const ecW = ec.clone().sub(PIVOT).applyQuaternion(q).add(PIVOT);
        const es = toScreen(ecW);
        const er = Math.abs(toScreen(ecW.clone().add(V(0, NAIWA_EYE.r, 0))).y - es.y);
        for (const hp of handAt(0.22)) {
          const p = V(-hp.x, hp.y, hp.z).applyMatrix4(pose.hand);
          const ph = p.clone().sub(PIVOT).applyQuaternion(qi).add(PIVOT);
          if (Math.abs(ph.x - ec.x) < NAIWA_EYE.r + 0.03) minGapY = Math.min(minGapY, ec.y - NAIWA_EYE.r - ph.y);
          minScreenGap = Math.min(minScreenGap, toScreen(p).distanceTo(es) / er - 1);
        }
      }
      // 思考泡（与 theme-kit createIpVfxController 同一公式，含 ±0.05 摆动）vs 帽尖白绒球
      const head = V(0, 1.98, 0).sub(PIVOT).applyQuaternion(q).add(PIVOT);
      const pom = naiwaHatToBody(evalNaiwaPompomCenter(V())).sub(PIVOT).applyQuaternion(q).add(PIVOT);
      const ps = toScreen(pom);
      const pr = Math.abs(toScreen(pom.clone().add(V(0, NAIWA_HAT.pomR * 1.12, 0))).y - ps.y);
      const k = NAIWA_VFX.scale;
      const ax = head.x + NAIWA_VFX.offsetX * k, ay = head.y + NAIWA_VFX.offsetY * k, az = head.z + 0.30 * k;
      for (let i = 0; i < 2; i++) {
        for (let bp = 0; bp <= 1.0001; bp += 0.05) {
          for (const wob of [-0.05, 0.05]) {
            const b = V(ax + ((i === 0 ? 0.04 : 0.22) + bp * NAIWA_VFX.driftX * 0.68 + wob) * k, ay + (-0.06 + bp * NAIWA_VFX.driftY * 0.92) * k, az + (0.10 + bp * 0.12) * k);
            const bs = toScreen(b);
            const br = Math.abs(toScreen(b.clone().add(V(0, (0.11 + 0.12 * bp) * k * 0.5, 0))).y - bs.y);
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

test("ankle blend: thick tapering legs and the foot share one height-based gradient (no colour step at the ankle)", () => {
  for (let h = -0.08; h <= 0.30; h += 0.01) {
    const a = evalNaiwaAnkleGrad(h), b = evalNaiwaAnkleGrad(h + 0.01);
    assert.ok(b <= a + 1e-9 && a - b < 0.08, `smooth monotone blend at h=${h.toFixed(2)}`);
  }
  assert.ok(evalNaiwaAnkleGrad(0.30) === 0 && evalNaiwaAnkleGrad(-0.07) === 1);
  // 粗壮大腿 → 脚踝平滑渐细（膝上保持饱满）
  assert.ok(NAIWA_LEG.r0 > NAIWA_LEG.r1 * 2, "thick thigh tapering to a slim ankle");
  assert.ok(evalNaiwaLegRadius(0.25) > NAIWA_LEG.r0 * 0.99 && evalNaiwaLegRadius(1) === NAIWA_LEG.r1);
  for (let u = 0; u < 1; u += 0.02) assert.ok(evalNaiwaLegRadius(u + 0.02) <= evalNaiwaLegRadius(u) + 1e-9);
  for (let u = 0.45; u <= 0.80; u += 0.05) {
    const c = 0.5 * (evalNaiwaLegRadius(u - 0.05) + evalNaiwaLegRadius(u + 0.05));
    assert.ok(Math.abs(evalNaiwaLegRadius(u) - c) < 0.0004, "calf tapers without a pinched shin");
  }
  assert.ok(evalNaiwaAnkleGrad(0.1) > 0.30 && evalNaiwaAnkleGrad(0.1) < 0.55, "gradual warm shading above ankle, not an abrupt cuff");
  const src = read("src/pet/live3d-naiwa.js");
  assert.match(src, /\(u, py = evalNaiwaBezier\(c, u, legGradP\)\.y\) => evalNaiwaAnkleGrad\(py - ankle\.y\)/);
  assert.match(src, /gradientLimbMaterial\(\{ ao: false, ankleHeight: true \}\)/);
  assert.match(src, /lg\.footMat\.uniforms\.uUp\.value/);
  // 脚掌整体放大后渐变高度按同一世界高度换算（腿管 / 脚掌同色）
  assert.match(src, /uAnkleTop\.value = NAIWA_ANKLE_GRAD\.top \/ NAIWA_LEG\.footScale/);
  assert.ok(NAIWA_ANKLE_GRAD.top > 0 && NAIWA_LEG.footScale > 1);
});

test("mouse paw: gentle horizontal tracking keeps the paw centred over the mouse", () => {
  assert.ok(P.mouseSwayX > 0 && P.mouseSwayX < 0.04);
  const base = computeNaiwaMouseGoal(V(-1.4, 0.5, 0.8));
  for (const dirX of [-1, 1]) {
    const g = computeNaiwaMouseGoal(V(-1.4, 0.5, 0.8), { dirX });
    assert.ok(Math.abs(g.x - base.x - dirX * P.mouseSwayX) < 1e-9);
  }
});

/* ---------- 键鼠按需显隐：只在打字时出键盘、只在动鼠标时出鼠标 ---------- */
function simulateDesk(events, { until, dt = 1 / 60 } = {}) {
  // events(tMs) -> { typing, mousing, ...flags }（与引擎同一 naiwaDeskDemand + stepNaiwaDeskReveal 弹簧）
  const kb = { val: 0, vel: 0 }, ms = { val: 0, vel: 0 };
  const trace = [];
  for (let t = 0; t <= until; t += dt * 1000) {
    const f = events(t);
    const on = naiwaDeskDemand(f);
    stepNaiwaDeskReveal(kb, on.kb, dt);
    stepNaiwaDeskReveal(ms, on.mouse, dt);
    trace.push({ t, kb: kb.val, mouse: ms.val, kbOn: on.kb, mouseOn: on.mouse, kbSettled: naiwaDeskRevealSettled(kb, on.kb), mouseSettled: naiwaDeskRevealSettled(ms, on.mouse) });
  }
  return trace;
}
const at = (trace, t) => trace.reduce((best, s) => (Math.abs(s.t - t) < Math.abs(best.t - t) ? s : best), trace[0]);

test("on-demand desk: idle / AI thinking / petting / edge-peek / grabbed / asleep keep keyboard AND mouse fully hidden (reveal = 0)", () => {
  const idle = simulateDesk(() => ({}), { until: 3000 });
  for (const s of idle) assert.ok(s.kb === 0 && s.mouse === 0, `idle reveal must stay 0 (t=${s.t.toFixed(0)} kb=${s.kb} mouse=${s.mouse})`);
  for (const [name, f] of [["aiThinking", { aiThinking: true }], ["petting", { petting: true, typing: true, mousing: true }], ["peeking", { peeking: true, typing: true, mousing: true }], ["grabbed", { grabbed: true, typing: true, mousing: true }], ["asleep", { asleep: true, typing: true }], ["keyboard off", { show: false, typing: true, mousing: true }]]) {
    const tr = simulateDesk(() => f, { until: 2000 });
    assert.ok(tr.every((s) => s.kb === 0 && s.mouse === 0), `${name}: keyboard and mouse stay hidden`);
  }
  const src = read("src/pet/live3d-naiwa.js");
  // 引擎：显隐值 0 时 visible = false（零遮挡亮黄小腿与三趾脚），默认 createKeyboardReveal 不再驱动奶蛙（其余角色行为零改动）
  assert.match(src, /if \(st\.val <= 0\.004\) \{\s*obj\.visible = false;/);
  assert.ok(!src.includes("createKeyboardReveal"), "Santa Naiwa uses its own on-demand reveal");
  assert.match(src, /deskOn = naiwaDeskDemand\(\{ show, typing, mousing, petting, peeking: peeking \|\| ep\.amt > 0\.02, grabbed, asleep \}\)/);
  assert.match(src, /const typing = show && \(held\.size > 0 \|\| t - lastKeyAt < NAIWA_DESK\.keyHoldMs\)/);
  // 只有「连续摸鼠标」状态机激活后才算 mousing（零星划过鼠标不弹鼠标）
  assert.match(src, /stepNaiwaMouseIntent\(mouseIntent, \{ now: t, lastMouse: show \? state\.lastMouse : -1e12, mouseDown: show && !!state\.mouseDown \}\)/);
  assert.match(src, /return mouseIntent\.active;/);
  const kit = read("src/pet/theme-kit.js");
  assert.ok(kit.includes("export function createKeyboardReveal(board, mouse)"), "shared reveal for the other 7 pets untouched");
});

test("on-demand desk: typing pops the keyboard in with a ~200ms elastic reveal and has it fully tucked away ~1.4s after the last key; isAnimating covers the transition", () => {
  assert.equal(NAIWA_DESK.keyHoldMs, 1100);
  assert.equal(NAIWA_DESK.mouseHoldMs, 1000);
  assert.equal(NAIWA_MOUSE_INTENT.releaseMs, NAIWA_DESK.mouseHoldMs);
  let lastKey = -1e9;
  const tr = simulateDesk((t) => {
    if (t >= 500 && t <= 1500 && Math.floor(t / 110) !== Math.floor((t - 1000 / 60) / 110)) lastKey = t;
    return { typing: t - lastKey < NAIWA_DESK.keyHoldMs };
  }, { until: 5000 });
  const first = tr.find((s) => s.kbOn);
  const reach = tr.find((s) => s.t > first.t && s.kb >= 0.95);
  const riseMs = reach.t - first.t;
  console.log(`[naiwa desk gate] keyboard rise≥0.95 in ${riseMs.toFixed(0)}ms · peak=${Math.max(...tr.map((s) => s.kb)).toFixed(3)}`);
  assert.ok(riseMs >= 140 && riseMs <= 240, `elastic pop-in ≈160–220ms (${riseMs.toFixed(0)}ms)`);
  assert.ok(Math.max(...tr.map((s) => s.kb)) < 1.08, "only a soft overshoot");
  assert.equal(at(tr, 1700).kb, 1, "keyboard stays fully shown while typing");
  assert.ok(tr.every((s) => s.mouse === 0), "typing alone never shows the mouse");
  const off = tr.find((s) => s.t > 1500 && !s.kbOn);
  assert.ok(off.t - lastKey >= NAIWA_DESK.keyHoldMs - 20 && off.t - lastKey <= NAIWA_DESK.keyHoldMs + 20, "keyboard starts hiding ~1.1s after the last key");
  assert.equal(at(tr, lastKey + NAIWA_DESK.keyHoldMs + 1200).kb, 0, "keyboard fully tucked away (reveal 0) after stopping");
  // 过渡期间 isAnimating 必须为 true（低功耗节流不会卡在中间帧）
  for (const s of tr) if (s.kb > 0 && s.kb < 1) assert.equal(s.kbSettled, false, `mid-transition frame must keep animating (t=${s.t.toFixed(0)})`);
  const src = read("src/pet/live3d-naiwa.js");
  assert.match(src, /\|\| !naiwaDeskRevealSettled\(deskKb, deskOn\.kb\) \|\| !naiwaDeskRevealSettled\(deskMouse, deskOn\.mouse\)/);
  assert.match(src, /desk: \(\) => \(\{ kb: deskKb\.val, mouse: deskMouse\.val/);
});

test("Windows anonymous activity opens the keyboard, alternates paws without revealing letters, and takes priority over mouse motion", () => {
  const keys = [{ label: "f", x: -1 }, { label: "j", x: 1 }];
  assert.deepEqual(selectNaiwaAnonymousTap(keys, "L"), { key: keys[1], side: "R" });
  assert.deepEqual(selectNaiwaAnonymousTap(keys, "R"), { key: keys[0], side: "L" });
  assert.equal(selectNaiwaAnonymousTap([], "R"), null);
  const source = read("src/pet/live3d-naiwa.js");
  assert.match(source, /if \(label === ANONYMOUS_KEY_ACTIVITY\) \{[\s\S]*?lastAnonymousKeyAt = lastKeyAt = now;[\s\S]*?return \{ strike: true \};/);
  assert.match(source, /const mousing = show && !anonymousTyping && isMousing\(state\)/);
  assert.match(source, /pendingAnonymousTap = null;[\s\S]*?selectNaiwaAnonymousTap\(keyList, lastSide\);[\s\S]*?strike\(arms\[pick.side\], pick.key\)/);
  assert.equal(source, read("docs/pet/live3d-naiwa.js"), "desktop and website use the same renderer");
});

test("on-demand desk: sustained mousing alone pops only the mouse; typing + mousing shows both with the ≥ 13.7px clear gap", () => {
  const tr = simulateDesk((t) => ({ mousing: t >= 300 && t <= 1500 }), { until: 3500 });
  assert.equal(at(tr, 1400).mouse, 1, "mouse fully shown while mousing");
  assert.ok(tr.every((s) => s.kb === 0), "keyboard stays hidden while only the mouse is in use");
  assert.equal(at(tr, 3400).mouse, 0, "mouse tucked away after it rests");
  const both = simulateDesk(() => ({ typing: true, mousing: true }), { until: 800 });
  assert.ok(at(both, 800).kb === 1 && at(both, 800).mouse === 1, "typing + mousing shows both");
  // 同时显现时的屏幕投影间隙由 compact keyboard 用例按真实网格验证（gapMinWhileMousing ≥ 13.7px）
});

test("front view: zero red ridge over the belly top — one clean open arc from the collar down to the belt, layered diagonal collar", () => {
  assert.equal(GEOS.openLip, undefined, "the old red felt roll above the belly is gone");
  // 斜襟延伸到右胸，下面仍是连续敞开的圆肚。实测每一列只有一个由肚皮到红袍的交界。
  for (const x of [-0.05, 0, 0.05, 0.10, 0.15, 0.20, 0.25]) {
    const edge = 1.455 - 0.96 * x * x;
    let joins = 0, open = true;
    for (let y = NAIWA_TRIM_LIMITS.beltTop + 0.03; y <= 1.522; y += 0.005) {
      const now = isInNaiwaCoatOpening(x, y);
      if (now !== open) joins++;
      if (y < edge - 0.02) assert.ok(now, `open belly arc at x=${x} y=${y.toFixed(2)}`);
      if (y > edge + 0.02) assert.ok(!now, `continuous red chest at x=${x} y=${y.toFixed(2)}`);
      open = now;
    }
    assert.equal(joins, 1, "single clean diagonal edge");
    const z = evalNaiwaBodyFrontZ(x, 1.52);
    assert.ok(evalNaiwaCoatSDF(x, 1.52, z) < -0.004, "chest closes the yellow gap beneath the diagonal");
  }
  const pos = GEOS.coat.attributes.position.array;
  let ridge = 0;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (Math.abs(x) < 0.12 && y > 1.15 && y < 1.455 - 0.96 * x * x - 0.025 && z > 0.10
        && evalNaiwaBodySDF(x, y, z) >= 0) ridge++;
  }
  console.log(`[naiwa front gate] coatVertsOverBellyTop=${ridge} lipOut=${NAIWA_LIP.out}`);
  assert.equal(ridge, 0, "no visible red ridge over the belly top");
  // 内襟不能从红片下露出细白线。
  const fur = GEOS.collar.attributes.position.array;
  for (let i = 0; i < fur.length; i += 3) {
    const x = fur[i], y = fur[i + 1], z = fur[i + 2];
    if (x > 0.06 && x < 0.32 && y > 1.347 && y < 1.524 && z > 0.35) {
      assert.ok(Math.min(evalNaiwaBodySDF(x, y, z), evalNaiwaCoatSDF(x, y, z)) < -0.005, "inner lapel is tucked");
    }
  }
  // 胸前交点的内襟应在外襟之后并压薄，不能变成两条并列的围巾；两肩外缘仍保持平衡。
  const collar = GEOS.collar.userData.tubes[0];
  const crossing = collar.centers.flatMap(([x, y, z], i) =>
    Math.abs(x) < 0.025 && y > 1.50 && y < 1.61 && z > 0.35 ? [{ z, r: collar.rMax[i] }] : []);
  crossing.sort((a, b) => a.z - b.z);
  assert.ok(crossing.length >= 2, "both lapels reach the centre");
  const inner = crossing[0], outer = crossing.at(-1);
  assert.ok(outer.z - inner.z > 0.045 && inner.r < 0.55 * outer.r, "inner lapel compresses under one diagonal edge");
  for (const k of ["collar", "trim"]) {
    GEOS[k].computeBoundingBox();
    const b = GEOS[k].boundingBox;
    assert.ok(Math.abs(b.min.x + b.max.x) < 0.02, `${k} is left/right balanced (${b.min.x.toFixed(3)}..${b.max.x.toFixed(3)})`);
  }
  // 正面圆润鹅蛋脸：吻弧只是很浅的柔和鼓包（无扁鸭嘴台阶）
  assert.ok(NAIWA_LIP.out <= 0.06 && NAIWA_LIP.k >= 0.09, "soft shallow muzzle bump");
  let maxStep = 0;
  for (let y = 2.05; y >= 1.70; y -= 0.005) maxStep = Math.max(maxStep, Math.abs(evalNaiwaBodyFrontZ(0, y - 0.005) - evalNaiwaBodyFrontZ(0, y)));
  assert.ok(maxStep < 0.012, `smooth front face profile (max dz per 5mm=${maxStep.toFixed(4)})`);
});

test("user-facing sources and docs contain zero leftover old Chinese display name", () => {
  const banned = "奶" + "娃";
  let out = "";
  try {
    out = execFileSync("git", ["grep", "-n", "--", banned], { cwd: ROOT, encoding: "utf8" });
  } catch (err) {
    if (err.status !== 1) throw err;
    out = typeof err.stdout === "string" ? err.stdout : "";
  }
  const hits = out.split("\n").filter((line) => line.length > 0);
  assert.equal(hits.length, 0, hits.join("\n"));
});

/* ---------- 实机手感：只有连续摸鼠标才出鼠标；空闲光标在左侧保持原版侧身瞟人（与引擎同一套纯函数逐帧组合） ---------- */
// events(tMs) -> { move, down, key, relX }：move = 本帧 lastMouse 刷新；down = 鼠标按住；key = 本帧按键；relX = 光标相对奶蛙头部竖轴的 NDC 偏移（null = 无光标）
function simulateInteraction(events, { until, dt = 1 / 60 } = {}) {
  const intent = createNaiwaMouseIntent();
  const kb = { val: 0, vel: 0 }, ms = { val: 0, vel: 0 };
  const ease = (k) => 1 - Math.exp(-dt * k);
  let lastMouse = -1e9, lastKey = -1e9, ptrMovedAt = -1e12, ptrSeen = NaN;
  let sideAmt = 1, followAmt = 0, dirX = 0, gazeX = NAIWA_STANCE.gazeX, gazeY = NAIWA_STANCE.gazeY;
  const trace = [];
  for (let t = 0; t <= until + 1e-6; t += dt * 1000) {
    const e = events(t) || {};
    if (e.move || (e.down && !trace.at(-1)?.down)) lastMouse = t; // app 在 pointer / mousedown 时刷新 lastMouseMove
    if (e.key) lastKey = t;
    const mousing = stepNaiwaMouseIntent(intent, { now: t, lastMouse, mouseDown: !!e.down });
    const typing = t - lastKey < NAIWA_DESK.keyHoldMs;
    const on = naiwaDeskDemand({ typing, mousing });
    stepNaiwaDeskReveal(kb, on.kb, dt);
    stepNaiwaDeskReveal(ms, on.mouse, dt);
    const follow = Number.isFinite(e.relX) && !(t - lastKey < 800);
    if (follow && e.relX !== ptrSeen) { ptrSeen = e.relX; ptrMovedAt = t; }
    const sideIdle = naiwaShouldStandSideways({ typing, mousing });
    const look = naiwaCursorLook({ relX: follow ? e.relX : null, fresh: follow && t - ptrMovedAt <= NAIWA_CURSOR_LOOK.staleMs, idle: sideIdle });
    const sideOn = sideIdle && !look.lookRight;
    sideAmt += ((sideOn ? 1 : 0) - sideAmt) * ease(naiwaStanceRate(sideOn, sideIdle && look.lookRight));
    const sideW = sideAmt * sideAmt * (3 - 2 * sideAmt);
    const followOn = follow && look.followCursor;
    followAmt += ((followOn ? 1 : 0) - followAmt) * ease(followOn ? 12 : 8);
    dirX += ((followOn ? Math.tanh(e.relX * 0.9) : 0) - dirX) * ease(12);
    const [gx, gy] = naiwaIdleGaze({ dirX, dirY: 0, followAmt, sideW });
    gazeX += (gx - gazeX) * ease(18);
    gazeY += (gy - gazeY) * ease(18);
    trace.push({ t, down: !!e.down, mousing, typing, side: look.side, kb: kb.val, mouse: ms.val, sideW, dirX, followAmt, gazeX, gazeY, mouseSettled: naiwaDeskRevealSettled(ms, on.mouse) });
  }
  return trace;
}
const span = (tr, a, b) => tr.filter((s) => s.t >= a && s.t <= b);
const maxStep = (tr, k) => tr.reduce((m, s, i) => (i ? Math.max(m, Math.abs(s[k] - tr[i - 1][k])) : 0), 0);

test("real-desk feel 1: brief / sporadic mouse moves and single clicks never pop the mouse (mouseVis = 0, kbVis = 0)", () => {
  const cases = {
    "0.25s move then rest": (t) => ({ move: t >= 200 && t < 450 }),
    "two 0.25s flicks 0.5s apart": (t) => ({ move: (t >= 200 && t < 450) || (t >= 950 && t < 1200) }),
    "occasional single moves every 0.4s": (t) => ({ move: Math.floor(t / 400) !== Math.floor((t - 1000 / 60) / 400) }),
    "single click": (t) => ({ down: t >= 300 && t < 420 }),
    "two clicks 1.3s apart": (t) => ({ down: (t >= 300 && t < 400) || (t >= 1600 && t < 1700) }),
    "cursor resting on the left": () => ({ relX: -0.6 }),
    "cursor resting on the right": () => ({ relX: 0.5 }),
  };
  for (const [name, ev] of Object.entries(cases)) {
    const tr = simulateInteraction(ev, { until: 3200 });
    const peak = Math.max(...tr.map((s) => s.mouse));
    console.log(`[naiwa feel 1] ${name}: peak mouseVis=${peak.toFixed(3)} peak kbVis=${Math.max(...tr.map((s) => s.kb)).toFixed(3)}`);
    assert.ok(tr.every((s) => s.mouse === 0 && s.kb === 0 && !s.mousing), `${name}: mouse and keyboard stay hidden`);
  }
});

test("real-desk feel 2: idle cursor on the left keeps the original 1:1 side stance + right side-eye; on the right the head and eyes softly follow, back on the left it returns", () => {
  // 0–3s 光标在奶蛙左侧轻移（每段 0.25s，未达连续操鼠阈值）；3.0–3.3s 挪到右侧后停住；4.6s 起停在右侧静置；8.1–8.4s 挪回左侧
  const relAt = (t) => {
    if (t < 3000) return -0.55 - 0.1 * Math.sin(Math.floor(t / 250) * 1.7) * (Math.floor(t / 250) % 3 === 0 ? 1 : 0);
    if (t < 3300) return mix(-0.55, 0.5, (t - 3000) / 300);
    if (t < 8100) return 0.5;
    if (t < 8400) return mix(0.5, -0.6, (t - 8100) / 300);
    return -0.6;
  };
  function mix(a, b, u) { return a + (b - a) * u; }
  const moving = (t) => (t >= 500 && t < 750) || (t >= 1500 && t < 1750) || (t >= 3000 && t < 3300) || (t >= 8100 && t < 8400);
  const tr = simulateInteraction((t) => ({ relX: moving(t) || t >= 3000 ? relAt(t) : relAt(Math.floor(t / 1000) * 1000), move: moving(t) }), { until: 10000 });
  const left = at(tr, 2900), right = at(tr, 4500), back = at(tr, 10000);
  const leftSpan = span(tr, 0, 2950);
  assert.ok(leftSpan.every((s) => s.side === "left" && s.mouse === 0 && s.kb === 0 && s.sideW >= 0.95), "cursor on the left: full side stance, keyboard and mouse hidden");
  assert.ok(leftSpan.every((s) => Math.abs(s.gazeX - NAIWA_STANCE.gazeX) < 0.02 && s.followAmt < 0.01), "cursor on the left never pulls the eyes to stare left");
  const m = measureNaiwaStanceEyes([left.gazeX, left.gazeY]);
  const occl = measureNaiwaStanceEyes([left.gazeX, left.gazeY], { occlude: false });
  const ratio = m.near.left / m.near.right, share = m.near.right / (m.near.left + m.near.right);
  // 右侧：键鼠仍隐藏，侧身柔和回落，头与瞳仁转向右侧光标
  assert.ok(span(tr, 0, 10000).every((s) => s.mouse === 0 && s.kb === 0), "cursor moves alone never pop the mouse or keyboard");
  assert.ok(right.side === "right" && right.sideW < 0.1 && right.dirX > 0.3 && right.gazeX > 0.05, `cursor on the right: soft turn toward it (sideW=${right.sideW.toFixed(3)} dirX=${right.dirX.toFixed(3)} gaze=${right.gazeX.toFixed(3)})`);
  // 静止超时：光标停在右侧超过 staleMs 后回到侧身瞟人
  const stale = at(tr, 3300 + NAIWA_CURSOR_LOOK.staleMs + 900);
  assert.ok(stale.side === "none" && stale.sideW >= 0.95, `resting cursor times out back to the side-eye stance (sideW=${stale.sideW.toFixed(3)})`);
  assert.ok(back.side === "left" && back.sideW >= 0.95 && Math.abs(back.gazeX - NAIWA_STANCE.gazeX) < 0.02, `back on the left: full side stance again (sideW=${back.sideW.toFixed(3)})`);
  const stepSide = maxStep(tr, "sideW"), stepGaze = maxStep(tr, "gazeX");
  console.log(`[naiwa feel 2] left: sideW=${left.sideW.toFixed(3)} gazeX=${left.gazeX.toFixed(3)} near leftGreen=${m.near.left.toFixed(2)}px rightGreen=${m.near.right.toFixed(2)}px left/right=${ratio.toFixed(2)} rightShare=${(share * 100).toFixed(1)}% edgePupil=${occl.near.edgePupil}/${occl.far.edgePupil} · right: sideW=${right.sideW.toFixed(3)} dirX=${right.dirX.toFixed(3)} gazeX=${right.gazeX.toFixed(3)} · stale sideW=${stale.sideW.toFixed(3)} · back sideW=${back.sideW.toFixed(3)} gazeX=${back.gazeX.toFixed(3)} · max step sideW=${stepSide.toFixed(3)} gazeX=${stepGaze.toFixed(3)}`);
  assert.ok(ratio > 2.0, `near eye: nose-side green clearly wider than the temple side (${ratio.toFixed(2)})`);
  assert.ok(share >= 0.15 && share <= 0.22, `near eye: temple-side rim share 15%–22% (${(share * 100).toFixed(1)}%)`);
  assert.ok(occl.near.edgePupil === 0 && occl.far.edgePupil === 0, "pupils stay inside the iris");
  assert.ok(stepSide < 0.15 && stepGaze < 0.08, "every transition is smooth (no per-frame jumps)");
  // 引擎接线：relX 取根节点竖轴头高锚点投影（转身不改变锚点），侧身 / 眼神 / 追踪走同一套纯函数
  const src = read("src/pet/live3d-naiwa.js");
  assert.ok(src.includes("const anchorX = headAnchor.set(0, HEAD_ANCHOR_Y, PET_Z).project(camera).x;") && src.includes("relX = ptrX - anchorX;"), "relX is measured against the pet's own head axis");
  assert.ok(src.includes("const look = naiwaCursorLook({ relX, relY: pdy, tracking: S.followAmt > 0.5, fresh: follow && t - ptrMovedAt <= NAIWA_CURSOR_LOOK.staleMs, idle: sideIdle && !asleep });"), "engine uses naiwaCursorLook");
  assert.ok(src.includes("let [gx, gy] = naiwaIdleGaze({ dirX: S.dirX, dirY: S.dirY, followAmt: S.followAmt, sideW });"), "engine uses naiwaIdleGaze");
  assert.ok(src.includes("|| (S.sideAmt > 0.002 && S.sideAmt < 0.998) || Math.abs(S.gazeX - gx) > 0.003"), "side / gaze transitions keep isAnimating() true");
  assert.equal(naiwaCursorLook({ relX: -0.051 }).side, "left");
  assert.equal(naiwaCursorLook({ relX: -0.05 }).side, "right");
  assert.equal(naiwaCursorLook({ relX: 0.4, idle: false }).lookRight, false, "typing / mousing keep the old cursor tracking");
});

test("real-desk feel 3: sustained mousing (≥ 0.75s continuous moves, or ≥ 2 clicks within 1s, or a 0.6s drag) pops the mouse; 1.3s after stopping it is gone", () => {
  const paths = {
    "0.75s continuous move": { ev: (t) => ({ move: t >= 300 && t < 1050 }), stop: 1050 },
    "2 clicks within 1s": { ev: (t) => ({ down: (t >= 300 && t < 380) || (t >= 700 && t < 780) }), stop: 780 },
    "0.7s drag": { ev: (t) => ({ down: t >= 300 && t < 1000, move: t >= 300 && t < 1000 }), stop: 1000 },
  };
  for (const [name, { ev, stop }] of Object.entries(paths)) {
    const tr = simulateInteraction(ev, { until: stop + 2000 });
    const peak = Math.max(...span(tr, 0, stop + 900).map((s) => s.mouse));
    const firstOn = tr.find((s) => s.mousing);
    const after = at(tr, stop + 1300);
    console.log(`[naiwa feel 3] ${name}: mousing from ${firstOn.t.toFixed(0)}ms peak mouseVis=${peak.toFixed(3)} · +1.3s after stop mouseVis=${after.mouse.toFixed(4)} · kbVis max=${Math.max(...tr.map((s) => s.kb)).toFixed(3)} · sideW at peak=${Math.min(...span(tr, firstOn.t + 300, stop + 600).map((s) => s.sideW)).toFixed(3)}`);
    assert.ok(peak >= 0.95, `${name}: mouse pops in (${peak.toFixed(3)})`);
    assert.ok(after.mouse <= 0.01, `${name}: mouse gone 1.3s after stopping (${after.mouse.toFixed(4)})`);
    assert.ok(tr.every((s) => s.kb === 0), `${name}: keyboard stays hidden`);
    const off = tr.find((s) => s.t > stop && !s.mousing);
    assert.ok(off.t - stop >= 950 && off.t - stop <= 1200, `${name}: sustained mousing ends ~1.0–1.2s after the last activity (${(off.t - stop).toFixed(0)}ms)`);
    for (const s of tr) if (s.mouse > 0 && s.mouse < 1) assert.equal(s.mouseSettled, false, `${name}: mid-transition frame keeps animating`);
    assert.ok(maxStep(tr, "mouse") < 0.2, `${name}: smooth reveal / fade`);
  }
  // 连续移动不足 0.6s 不触发；刚过 0.6s 才触发
  const tr = simulateInteraction((t) => ({ move: t >= 0 && t < 2000 }), { until: 2000 });
  const firstOn = tr.find((s) => s.mousing);
  assert.ok(firstOn.t >= NAIWA_MOUSE_INTENT.sustainMs - 20 && firstOn.t <= NAIWA_MOUSE_INTENT.sustainMs + 40, `mousing triggers right at ~0.6s of continuous moves (${firstOn.t.toFixed(0)}ms)`);
  // showKeyboard === false：app 传 lastMouse = -1e9 / mouseDown = false，引擎也屏蔽 → 连续摸鼠标也永不弹出
  const st = createNaiwaMouseIntent();
  for (let t = 0; t < 2000; t += 16) stepNaiwaMouseIntent(st, { now: t, lastMouse: -1e12, mouseDown: false });
  assert.equal(st.active, false);
  assert.equal(naiwaDeskDemand({ show: false, mousing: true, typing: true }).mouse, false);
});

test("real-desk feel 4: typing pops the keyboard right away (kbVis ≥ 0.95), 1.5s after the last key it is gone and the side stance is back (sideW ≥ 0.95)", () => {
  const lastKeyT = 900;
  const tr = simulateInteraction((t) => ({ key: t >= 300 && t <= lastKeyT && Math.floor(t / 110) !== Math.floor((t - 1000 / 60) / 110) }), { until: 3000 });
  const keyAt = tr.filter((s) => s.typing).at(-1).t - NAIWA_DESK.keyHoldMs;
  const peak = Math.max(...span(tr, 300, keyAt + 600).map((s) => s.kb));
  const first = tr.find((s) => s.kb >= 0.95);
  const typingSide = Math.min(...span(tr, 600, keyAt + 600).map((s) => s.sideW));
  const after = at(tr, keyAt + 1500);
  console.log(`[naiwa feel 4] kbVis≥0.95 at ${(first.t - 300).toFixed(0)}ms after the first key · peak=${peak.toFixed(3)} · typing sideW min=${typingSide.toFixed(3)} · +1.5s after last key: kbVis=${after.kb.toFixed(4)} sideW=${after.sideW.toFixed(3)} · mouse max=${Math.max(...tr.map((s) => s.mouse))}`);
  assert.ok(first.t - 300 <= 260, "keyboard pops in quickly");
  assert.ok(peak >= 0.95, `keyboard fully shown while typing (${peak.toFixed(3)})`);
  assert.ok(typingSide < 0.05, "typing squares the body up to the keyboard");
  assert.ok(after.kb <= 0.01, `keyboard gone 1.5s after the last key (${after.kb.toFixed(4)})`);
  assert.ok(after.sideW >= 0.95, `back to the side stance (${after.sideW.toFixed(3)})`);
  assert.ok(tr.every((s) => s.mouse === 0), "typing alone never shows the mouse");
  console.log(`[naiwa feel 4] max per-frame step sideW=${maxStep(tr, "sideW").toFixed(3)} kbVis=${maxStep(tr, "kb").toFixed(3)}`);
  assert.ok(maxStep(tr, "sideW") < 0.15 && maxStep(tr, "kb") < 0.2, "smooth keyboard and stance transitions");
});

test("hat snow: gentle fall, held contact, upward glance, flick and ballistic return", () => {
  const pose = {};
  let height = Infinity;
  for (let i = 0; i <= 1000; i++) {
    const u = i / 1000;
    assert.equal(sampleNaiwaHatSnow(u, pose), pose);
    assert.ok(Math.abs(pose.roll) < 0.07 && Math.abs(pose.pitch) < 0.11 && Math.abs(pose.bend) < 0.13);
    assert.ok(pose.opacity >= 0 && pose.opacity <= 1 && pose.look >= 0 && pose.look <= 1);
    if (u < 0.32) assert.ok(pose.dy < height);
    if (u >= 0.32 && u < 0.61) {
      assert.equal(pose.dx, 0);
      assert.equal(pose.dy, 0);
      assert.equal(pose.opacity, 1);
      assert.equal(pose.free, false);
    }
    if (u > 0.61) assert.ok(pose.free && pose.dx > 0);
    height = pose.dy;
  }
  assert.equal(sampleNaiwaHatSnow(0).opacity, 0);
  assert.equal(sampleNaiwaHatSnow(0.33).look, 0);
  assert.equal(sampleNaiwaHatSnow(0.47).look, 1);
  assert.ok(sampleNaiwaHatSnow(0.55).roll < 0 && sampleNaiwaHatSnow(0.615).roll > 0);
  assert.ok(sampleNaiwaHatSnow(0.74).dy > 0 && sampleNaiwaHatSnow(0.95).dy < 0);
  assert.equal(pose.opacity, 0);
  assert.equal(pose.look, 0);
});

test("hat snow: startup registers first, events win over late replies, failure stays off", async () => {
  for (const initial of [true, false]) {
    const seen = [];
    let handler;
    await bindPetSnow(async (name, fn) => {
      assert.equal(name, "pet-snow-active");
      handler = fn;
    }, async (command) => {
      assert.equal(command, "get_pet_snow_active");
      handler({ payload: !initial });
      return initial;
    }, (value) => seen.push(value));
    assert.deepEqual(seen, [!initial]);
    handler({ payload: initial });
    handler({ payload: "true" });
    assert.deepEqual(seen, [!initial, initial, false]);
  }
  let enabled;
  const apply = (value) => { enabled = value; };
  await bindPetSnow(async () => {}, async () => true, apply);
  assert.equal(enabled, true);
  await bindPetSnow(async () => {}, async () => { throw Error("no native scene"); }, apply);
  assert.equal(enabled, false);
  await bindPetSnow(async () => { throw Error("no events"); }, async () => true, apply);
  assert.equal(enabled, false);
});
