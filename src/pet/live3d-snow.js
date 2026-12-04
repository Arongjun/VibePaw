// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 皮肤「雪怪」（Snobrawl）：对照洛克王国世界官方 3D「雪怪」模型重制（3D 赛璐珞风格）。
 * 结构设计：
 * - 单一光滑圆润梨形雪身（无杂球菜花拼凑与接缝黑点）+ 丰富冷蓝紫立体阴影；
 * - 正面下腹超大深钴蓝咧嘴窗口（粗蓝灰唇缘 + 奶白牙带 + 极锐利大锯齿咬合线）与立体厚雪三瓣垂檐披肩；
 * - 顶部小雪人头：长翘橙胡萝卜尖鼻、放大有神的冰蓝小眼+蓝腮点+小圆嘴、宽展木枝小鹿角（带浅木断面）；
 * - 显露棕色粗木枝手臂 + 两颗冰透浅蓝带清晰雪花纹大冰球；底部四只冰蓝短脚与背面木枝小尾；
 * - 配套冰白 / 冰蓝 / 胡萝卜橙圣诞机械键盘与雪花空格键。
 * 与小黑（live3d-cat.js）、迪莫（live3d-dimo.js）完全独立。
 */
import * as THREE from "../vendor/three.module.js";
import { createEdgePeekController, createKeyboardReveal, createThemeController } from "./theme-kit.js";

/* ---------- 雪怪专属自适应键鼠配色（冰白 / 冰川蓝 / 胡萝卜橙） ---------- */
const KEY = 0xf4f8ff;
const KEY_MOD = 0xc9ddf6;
const KEY_RET = 0x5b8fd4;
const KEY_ACCENT = 0xeb8428;
const KEY_SPACE = 0xf7fbff;
const KEY_HIT = 0x9ce6ff;
const BOARD = 0x3a4b73;
const BOARD_DECK = 0x7da4d8;
const MOUSE_BODY = 0xf4f8ff;
const MOUSE_RIM = 0x4a5b82;

const UNIT = 0.188;
const Z0 = 0.39;
const DESK_DX = 0.15;
const KEY_TOP = 0.11;
const SNOW_SCALE = 0.90;
const SNOW_Z = -0.46;
const BASE_YAW = -0.20;
const BALL_R = 0.335;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
function damp(v, vel, target, freq, dt) {
  const f = 1 + 2 * dt * freq;
  const oo = freq * freq;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const inv = 1 / (f + hhoo);
  return [(f * v + dt * vel + hhoo * target) * inv, (vel + hoo * (target - v)) * inv];
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const flat = (color) => new THREE.MeshBasicMaterial({ color });
const rimMat = (color, side = THREE.BackSide) => new THREE.MeshBasicMaterial({ color, side, depthWrite: false });

const SNOW = {
  WHITE: 0xf6f7fd,
  WHITE_MID: 0xe0e2f1,
  WHITE_CORE: 0xc4cbe3,
  BLUE_LEG: 0x62a4ec,
  WOOD: 0x855f35,
  WOOD_SHADE: 0x583c1e,
  WOOD_CAP: 0xe8d38a,
  CARROT: 0xdc7628,
  CARROT_SHADE: 0xa84d1a,
  CARROT_HI: 0xf29642,
  CHEEK: 0x7c9cc9,
  OUTLINE: 0x62759c,
  WOOD_OUTLINE: 0x574336,
  BALL_OUTLINE: 0x657fa6,
  CARROT_OUTLINE: 0x7d4525,
  TUFT_OUTLINE: 0x6277a0,
};

// 不对称蓬松三瓣雪披肩垂檐高度曲线（左肩上扬露出亮蓝肚、中间柔和双浅瓣、右侧饱满大雪瓣深垂）
function shawlWaveJS(x) {
  const leftRise = 0.24 * smooth(-0.24, -0.62, x);
  const midLobeL = 0.08 * Math.exp(-Math.pow((x + 0.14) / 0.16, 2));
  const midDimple = 0.03 * Math.exp(-Math.pow((x - 0.01) / 0.075, 2));
  const midLobeR = 0.12 * Math.exp(-Math.pow((x - 0.15) / 0.15, 2));
  const bigRightLobe = 0.27 * Math.exp(-Math.pow((x - 0.43) / 0.19, 2));
  const farRightRise = 0.18 * smooth(0.55, 0.74, x);
  return 1.07 + leftRise - midLobeL + midDimple - midLobeR - bigRightLobe + farRightRise;
}

const AA = `float aa(float d) { float w = fwidth(d) + 1e-4; return smoothstep(-w, w, d); }`;

const SNOW_VERT = `
varying vec3 vPos;
varying vec3 vN;
varying vec3 vView;
varying vec2 vSurfUv;
#ifdef WOOD_TIP
attribute float tubeT;
varying float vTubeT;
#endif
void main() {
  vPos = position;
  vSurfUv = uv;
#ifdef WOOD_TIP
  vTubeT = tubeT;
#endif
  vN = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

const SNOW_FRAG = `
uniform vec3 cBase;
uniform vec3 cShade;
uniform vec3 cHi;
uniform vec3 cOutline;
uniform float uChomp;
uniform float uGrin;
uniform float uLid;
uniform float uAngry;
uniform float uHappy;
uniform float uUseArc;
uniform vec2 uLook;
varying vec3 vPos;
varying vec3 vN;
varying vec3 vView;
varying vec2 vSurfUv;
#ifdef WOOD_TIP
varying float vTubeT;
#endif
${AA}

float shawlWave(float x) {
  float leftRise = 0.24 * smoothstep(-0.24, -0.62, x);
  float midLobeL = 0.08 * exp(-pow((x + 0.14) / 0.16, 2.0));
  float midDimple = 0.03 * exp(-pow((x - 0.01) / 0.075, 2.0));
  float midLobeR = 0.12 * exp(-pow((x - 0.15) / 0.15, 2.0));
  float bigRightLobe = 0.27 * exp(-pow((x - 0.43) / 0.19, 2.0));
  float farRightRise = 0.18 * smoothstep(0.55, 0.74, x);
  return 1.07 + leftRise - midLobeL + midDimple - midLobeR - bigRightLobe + farRightRise;
}

float snowSparkle(vec3 p) {
  vec3 cell = floor(p * 7.8);
  vec3 f = fract(p * 7.8) - 0.5;
  float h = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  float show = step(0.82, h);
  float r = 0.095 - length(f);
  return aa(r) * show;
}

float sdSeg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}

// 冰球表面大尺寸 6 瓣圆润六边形雪花冰晶纹（匹配参考图红圈）
float flakeBranch(vec2 q) {
  float arm = 0.062 - sdSeg(q, vec2(0.20, 0.0), vec2(0.96, 0.0));
  float fork1 = 0.056 - sdSeg(q, vec2(0.56, 0.0), vec2(0.76, 0.26));
  float fork2 = 0.056 - sdSeg(q, vec2(0.56, 0.0), vec2(0.76, -0.26));
  return max(arm, max(fork1, fork2));
}
float flakePattern(vec2 p) {
  // 中心圆润六边形环
  vec2 rp = vec2(p.x * 0.96 - p.y * 0.28, p.x * 0.28 + p.y * 0.96);
  float r = length(rp);
  float hex = max(abs(rp.x) * 0.866025 + abs(rp.y) * 0.5, abs(rp.y));
  float ring = min(0.26 - hex, hex - 0.145);
  // 6 条 60° 均匀分布的粗壮 Y 叉冰晶枝
  float b0 = flakeBranch(vec2(abs(rp.x), rp.y));
  vec2 r1 = vec2(rp.x * 0.5 + rp.y * 0.866025, -rp.x * 0.866025 + rp.y * 0.5);
  float b1 = flakeBranch(vec2(abs(r1.x), r1.y));
  vec2 r2 = vec2(rp.x * 0.5 - rp.y * 0.866025, rp.x * 0.866025 + rp.y * 0.5);
  float b2 = flakeBranch(vec2(abs(r2.x), r2.y));
  float d = max(ring, max(b0, max(b1, b2)));
  return aa(d) * smoothstep(1.02, 0.92, r);
}

void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(vView);
  if (dot(n, v) < 0.0) n = -n;
  float l = clamp(dot(n, normalize(vec3(-0.56, 0.66, 0.50))) * 0.5 + 0.5, 0.0, 1.0);
  float lit = smoothstep(0.36, 0.60, l);
  float coreSh = 1.0 - smoothstep(0.16, 0.42, l);

  vec3 snowLit = vec3(0.965, 0.968, 0.992);
  vec3 snowMid = vec3(0.878, 0.888, 0.945);
  vec3 snowCore = vec3(0.768, 0.798, 0.890);
  vec3 snowCel = mix(snowMid, snowLit, lit);
  snowCel = mix(snowCel, snowCore, coreSh * 0.72);

  vec3 col = mix(cShade, cBase, lit);

#ifdef MODE_SNOW_HEAD
  {
    col = snowCel;
    float chinAO = smoothstep(-0.14, -0.35, vPos.y) * smoothstep(-0.15, 0.25, vPos.z);
    col = mix(col, vec3(0.81, 0.84, 0.93), chinAO * 0.56);

    float tuftDist = length(vPos.xz - vec2(0.0, -0.01));
    float tuftAO = smoothstep(0.22, 0.09, tuftDist) * smoothstep(0.21, 0.34, vPos.y);
    col = mix(col, vec3(0.72, 0.78, 0.91), tuftAO * 0.62);

    float antDist = length(vec2(abs(vPos.x) - 0.14, vPos.z + 0.03));
    float antAO = smoothstep(0.10, 0.02, antDist) * smoothstep(0.14, 0.26, vPos.y);
    col = mix(col, vec3(0.80, 0.84, 0.93), antAO * 0.40);

    float frontFace = smoothstep(0.20, 0.34, vPos.z);
    float noseDist = length((vPos.xy - vec2(0.015, 0.018)) * vec2(1.05, 1.35));
    float noseAO = smoothstep(0.11, 0.03, noseDist) * frontFace;
    col = mix(col, vec3(0.80, 0.83, 0.93), noseAO * 0.46);

    float sp = snowSparkle(vPos + vec3(0.2, 0.1, 0.0));
    col = mix(col, vec3(1.0), sp * (1.0 - lit * 0.7) * 0.45);

    // 贴合椭球头骨曲面的矢量眼睛、微垂雪眉影、右颊冷蓝斑与小嘴（彻底消除浮空贴纸感）
    vec3 hR = vec3(0.42 * 1.12, 0.42 * 0.85, 0.42 * 0.98);
    vec3 hn = normalize(vPos / hR);
    float az = atan(hn.x, hn.z);
    float el = asin(clamp(hn.y, -1.0, 1.0));
    float faceHem = smoothstep(0.05, 0.25, hn.z);

    float eyeSide = hn.x >= 0.0 ? 1.0 : -1.0;
    vec2 ep = vec2((az - eyeSide * 0.40) / 0.215, (el - 0.13) / 0.295);
    float sx = eyeSide * ep.x;
    float inEyeArea = faceHem * step(abs(ep.x), 1.65) * step(abs(ep.y), 1.55);

    // 温和内倾椭圆形眼眶（贴合参考图软萌圆蛋眼型）
    float eAng = -eyeSide * 0.13;
    float ce = cos(eAng), se = sin(eAng);
    vec2 epT = vec2(ep.x * ce - ep.y * se, ep.x * se + ep.y * ce);

    float calmTop = 0.90 - 0.06 * sx - 0.24 * ep.x * ep.x;
    float angryTop = 0.36 + 0.34 * sx - 0.14 * ep.x * ep.x;
    float topLine = mix(calmTop, angryTop, uAngry);
    float botLine = -0.82 + 0.22 * ep.x * ep.x;
    float lidCut = mix(1.20, -0.95, uLid) - ep.y;

    float oval = (1.0 - length(vec2(epT.x * 0.94, (epT.y + 0.04) * 0.88))) * 0.78;
    float topCut = topLine - ep.y;
    float botCut = ep.y - botLine;
    float eyeInterior = min(min(oval, min(topCut, botCut)), lidCut);

    // 眉弓上方轻柔雪眉微影（平时清亮柔和，生气时加重）
    float browArch = topLine + 0.22 - 0.04 * sin(sx * 4.0);
    float browBand = min(min(browArch - ep.y, ep.y - (topLine - 0.05)), (1.16 - abs(ep.x)) * 0.7);
    float browMask = smoothstep(-0.08, 0.14, browBand) * (1.0 - aa(eyeInterior - 0.02)) * (1.0 - smoothstep(0.40, 0.85, uLid)) * inEyeArea;
    col = mix(col, vec3(0.80, 0.84, 0.95), browMask * mix(0.38, 0.62, uAngry));

    // 右眼（eyeSide > 0）双瓣融冰滴落冷蓝灰颊斑 + 下外缘深灰蓝暗边（对照官方特写）
    float dLobe1 = (1.0 - length(vec2((ep.x - 0.72) / 0.54, (ep.y + 0.20) / 0.56))) * 0.50;
    float dLobe2 = (1.0 - length(vec2((ep.x - 0.42) / 0.72, (ep.y + 0.66) / 0.42))) * 0.50;
    float kPatch = 0.20;
    float hPatch = clamp(0.5 + 0.5 * (dLobe2 - dLobe1) / kPatch, 0.0, 1.0);
    float dCheek = mix(dLobe1, dLobe2, hPatch) + kPatch * hPatch * (1.0 - hPatch);

    vec2 epSh = ep + vec2(0.11, -0.10);
    float dIn1 = (1.0 - length(vec2((epSh.x - 0.72) / 0.54, (epSh.y + 0.20) / 0.56))) * 0.50;
    float dIn2 = (1.0 - length(vec2((epSh.x - 0.42) / 0.72, (epSh.y + 0.66) / 0.42))) * 0.50;
    float hIn = clamp(0.5 + 0.5 * (dIn2 - dIn1) / kPatch, 0.0, 1.0);
    float dCheekIn = mix(dIn1, dIn2, hIn) + kPatch * hIn * (1.0 - hIn);

    float isRight = step(0.0, eyeSide) * inEyeArea;
    float patchMask = aa(dCheek) * isRight * (1.0 - aa(eyeInterior - 0.02));
    float patchInner = aa(dCheekIn) * patchMask;
    vec3 cheekCol = mix(vec3(0.36, 0.47, 0.67), vec3(0.54, 0.66, 0.85), patchInner);
    col = mix(col, cheekCol, patchMask * 0.94);

    vec3 eyeAmb = mix(vec3(0.92, 0.94, 0.98), vec3(1.0), lit);
    if (uUseArc > 0.5) {
      float happyArc = 0.26 - 0.68 * ep.x * ep.x;
      float sleepArc = -0.18 + 0.44 * ep.x * ep.x;
      float arcLine = mix(sleepArc, happyArc, clamp(uHappy, 0.0, 1.0));
      float dArc = min(0.155 - abs(ep.y - arcLine), (0.86 - abs(ep.x)) * 1.4);
      col = mix(col, vec3(0.28, 0.37, 0.56) * eyeAmb, aa(dArc) * inEyeArea);
    } else {
      float rimThick = mix(0.045, 0.085, smoothstep(-0.35, 0.55, sx));
      float outerRimShape = min(min(oval + rimThick, min(topCut + 0.068, botCut + 0.072)), lidCut + 0.06);
      float eyeMask = aa(outerRimShape) * inEyeArea;
      float innerMask = aa(eyeInterior) * inEyeArea;

      float topSh = smoothstep(0.24, 0.02, min(topCut, lidCut));
      vec3 sclWhite = mix(vec3(0.98, 0.99, 1.00), vec3(0.76, 0.83, 0.94), topSh * 0.85);

      vec2 lookOff = clamp(uLook, vec2(-0.55, -0.32), vec2(0.55, 0.32)) * 0.18;
      vec2 irisCenter = vec2(-eyeSide * 0.04, 0.15) + lookOff;
      float dIris = (1.0 - length((epT - irisCenter) / vec2(0.82, 0.78))) * 0.60;
      float irisMask = aa(dIris) * innerMask;

      vec3 irisCol = mix(vec3(0.66, 0.97, 1.00), vec3(0.53, 0.94, 1.00), smoothstep(-0.35, 0.25, epT.y - irisCenter.y));
      irisCol = mix(irisCol, vec3(0.42, 0.72, 0.90), topSh * 0.85);

      vec2 pupilPos = irisCenter + vec2(0.0, -0.02) + lookOff * 0.25;
      float dPupil = 0.235 - sdSeg(epT - pupilPos, vec2(0.0, -0.20), vec2(0.0, 0.26));
      irisCol = mix(irisCol, vec3(0.18, 0.20, 0.31), aa(dPupil));

      // 可爱灵动双高光亮瞳点
      float dGlint1 = 0.115 - length(epT - pupilPos - vec2(-0.11, 0.16));
      float dGlint2 = 0.052 - length(epT - pupilPos - vec2(0.12, -0.14));
      irisCol = mix(irisCol, vec3(1.0), clamp(aa(dGlint1) + aa(dGlint2) * 0.90, 0.0, 1.0));

      vec3 rimCol = vec3(0.48, 0.59, 0.78);
      vec3 eyeCol = mix(rimCol, sclWhite, innerMask);
      eyeCol = mix(eyeCol, irisCol, irisMask);
      col = mix(col, eyeCol * eyeAmb, eyeMask);
    }

    // 紧贴曲面鼻下小巧甜美微笑嘴（正常态 ◡ 可爱微笑，生气时撇成 ⌒）
    vec2 mp = vec2(az / 0.10, (el + 0.13) / 0.055);
    float smileCurve = -0.18 + 0.62 * mp.x * mp.x;
    float frownCurve = 0.18 - 0.55 * mp.x * mp.x;
    float mCurve = mix(smileCurve, frownCurve, uAngry);
    float dMouth = min(0.45 - abs(mp.y - mCurve), (0.88 - abs(mp.x)) * 1.4);
    float mouthMask = aa(dMouth) * faceHem * step(abs(mp.x), 1.05) * step(abs(mp.y), 1.4);
    col = mix(col, vec3(0.22, 0.28, 0.44) * eyeAmb, mouthMask);
  }
#endif

#ifdef MODE_HEAD_TUFT
  {
    col = mix(vec3(0.77, 0.83, 0.93), vec3(0.95, 0.98, 1.00), lit);
    col = mix(col, vec3(0.65, 0.74, 0.89), coreSh * 0.76);
    float baseCrease = smoothstep(0.050, -0.020, vPos.y);
    col = mix(col, vec3(0.60, 0.69, 0.85), baseCrease * 0.62);
    float glint = snowSparkle(vPos * 1.4);
    col = mix(col, vec3(1.0), glint * 0.55);
  }
#endif

#ifdef MODE_SNOW_SHAWL
  {
    col = snowCel;
    // 仅在前侧蓝肚上方垂檐区域呈现柔和淡紫蓝底缘阴影，完全不延伸至两侧雪肩或背面
    float bellySpan = smoothstep(-0.46, -0.22, vPos.x) * smoothstep(0.64, 0.48, vPos.x);
    float frontHem = smoothstep(0.20, 0.48, vPos.z) * bellySpan;
    float lipZone = smoothstep(0.22, 0.04, vSurfUv.y) * frontHem;
    float tuckCrease = smoothstep(0.08, 0.0, vSurfUv.y) * frontHem;
    col = mix(col, vec3(0.79, 0.82, 0.91), lipZone * 0.72);
    col = mix(col, vec3(0.71, 0.76, 0.87), tuckCrease * 0.65);

    // 柔和瓣间浅影（左中浅凹与右大瓣衔接处）
    float vM = exp(-pow((vPos.x - 0.01) / 0.06, 2.0));
    float vR = exp(-pow((vPos.x - 0.25) / 0.06, 2.0));
    float valleyZone = frontHem * smoothstep(0.36, 0.05, vSurfUv.y);
    col = mix(col, vec3(0.78, 0.81, 0.91), (vM * 0.45 + vR * 0.65) * valleyZone * 0.65);

    // 颈部接触柔和紫蓝阴影圈
    float neckAO = smoothstep(0.72, 0.97, vSurfUv.y) * smoothstep(-0.05, 0.35, vPos.z);
    col = mix(col, vec3(0.83, 0.86, 0.94), neckAO * 0.52);

    float sp = snowSparkle(vPos * 0.95);
    col = mix(col, vec3(1.0), sp * (1.0 - lit * 0.65) * 0.45);
  }
#endif

#ifdef MODE_SNOW_BODY
  {
    float botAO = smoothstep(0.50, 0.20, vPos.y);
    vec3 bodySnow = mix(snowCel, vec3(0.76, 0.80, 0.91), botAO * 0.58);
    col = bodySnow;

    float browWave = shawlWave(vPos.x);
    float frontFace = smoothstep(0.05, 0.22, vPos.z);
    float dTop = browWave - vPos.y;
    vec2 botP = vec2(vPos.x / 0.60, (vPos.y - 0.70) / 0.42);
    float dOval = (1.0 - length(botP * vec2(1.0, 1.02))) * 0.50;
    float dBlueShape = min(dTop * 0.92, dOval);
    float blueWin = aa(dBlueShape) * frontFace;
    float blueBorder = aa(dBlueShape + 0.022) * (1.0 - aa(dBlueShape)) * frontFace;

    // 精确匹配参考图：左上明快冰蓝、中段晴空蓝、外缘钴蓝 + 披肩下方清晰中等钴蓝投射阴影
    vec3 blueHi = vec3(0.46, 0.77, 0.95);
    vec3 blueMid = vec3(0.34, 0.64, 0.90);
    vec3 blueBot = vec3(0.24, 0.45, 0.80);
    vec3 blueCol = mix(blueBot, blueMid, smoothstep(-0.34, 0.04, vPos.y - 0.70));
    blueCol = mix(blueCol, blueHi, lit * smoothstep(-0.18, 0.30, vPos.y - 0.70) * 0.94);
    float castShad = smoothstep(browWave - 0.095, browWave - 0.008, vPos.y);
    blueCol = mix(blueCol, vec3(0.24, 0.48, 0.77), castShad * 0.78);

    // 肚皮亮蓝区清晰小白雪点
    float blueSpark = snowSparkle(vPos * 1.15 + vec3(0.4, 0.2, 0.3));
    blueCol = mix(blueCol, vec3(0.92, 0.97, 1.0), blueSpark * 0.88);

    // 超大饱满暖奶油牙带 + 3 个极锐利大锯齿咬合线
    vec2 mp = vPos.xy - vec2(0.0, 0.66);
    float mW = 0.525 + 0.03 * uGrin;
    float mH = 0.270 + 0.05 * uGrin + 0.04 * uChomp;
    float topArch = 0.115 * (1.0 - (mp.x / mW) * (mp.x / mW)) - 0.02 * smoothstep(0.0, 0.45, mp.x) + 0.02 * uGrin;
    float botBowl = -mH * sqrt(max(0.0, 1.0 - (mp.x / mW) * (mp.x / mW))) + 0.020;
    float dMouthOut = min(min(topArch + 0.048 - mp.y, mp.y - (botBowl - 0.048)), (mW + 0.048 - abs(mp.x)) * 1.4);
    float dTeeth = min(min(topArch - mp.y, mp.y - botBowl), (mW - abs(mp.x)) * 1.4);

    vec3 lipCol = vec3(0.24, 0.44, 0.78);
    vec3 toothShadow = vec3(0.865, 0.845, 0.745);
    vec3 toothBright = vec3(0.955, 0.950, 0.845);
    float toothRimAO = smoothstep(0.0, 0.040, dTeeth);
    vec3 toothCol = mix(toothShadow, toothBright, smoothstep(botBowl, topArch, mp.y) * 0.65 + lit * 0.35);
    toothCol = mix(vec3(0.74, 0.75, 0.68), toothCol, toothRimAO);

    float mouthMask = aa(dMouthOut) * blueWin;
    float toothMask = aa(dTeeth) * blueWin;

    float zig = abs(fract(mp.x * 2.55 + 0.5) - 0.5) * 2.0 - 0.5;
    float zigCenter = mix(botBowl, topArch, 0.48);
    float zigAmp = (0.155 + 0.025 * uChomp) * smoothstep(mW, mW * 0.26, abs(mp.x));
    float dZig = 0.044 - abs(mp.y - (zigCenter + zig * zigAmp));
    float zigMask = aa(dZig) * toothMask;

    blueCol = mix(blueCol, lipCol, mouthMask);
    blueCol = mix(blueCol, toothCol, toothMask);
    blueCol = mix(blueCol, vec3(0.15, 0.14, 0.19), zigMask);

    col = mix(col, vec3(0.25, 0.44, 0.76), blueBorder * 0.85);
    col = mix(col, blueCol, blueWin);

    float sp = snowSparkle(vPos);
    col = mix(col, vec3(1.0), sp * (1.0 - blueWin) * (1.0 - lit * 0.6) * 0.45);
  }
#endif

#ifdef MODE_BLUE_LEG
  {
    vec3 legLit = vec3(0.45, 0.70, 0.93);
    vec3 legSh = vec3(0.28, 0.52, 0.84);
    col = mix(legSh, legLit, lit);
    float topAO = smoothstep(-0.02, 0.11, vPos.y);
    col = mix(col, vec3(0.20, 0.39, 0.72), topAO * 0.68);
    float dotS = snowSparkle(vPos * 1.8);
    col = mix(col, vec3(0.86, 0.95, 1.0), dotS * 0.65);
  }
#endif

#ifdef MODE_CARROT
  {
    vec3 carLit = cBase;
    vec3 carSh = cShade;
    col = mix(carSh, carLit, lit);
    col = mix(col, cHi, smoothstep(0.68, 0.95, l) * 0.55);
    float baseAO = smoothstep(0.075, 0.0, vPos.y);
    col = mix(col, vec3(0.56, 0.24, 0.06), baseAO * 0.55);
  }
#endif

#ifdef MODE_WOOD
  {
    vec3 woodLit = cBase;
    vec3 woodSh = cShade;
    col = mix(woodSh, woodLit, lit);
    col = mix(col, vec3(0.66, 0.48, 0.28), smoothstep(0.72, 0.96, l) * 0.35);
#ifdef WOOD_TIP
    float wave = 0.015 * sin(vPos.x * 28.0 + vPos.z * 28.0);
    float capMask = smoothstep(0.85 + wave, 0.91 + wave, vTubeT);
    vec3 capLit = cHi;
    vec3 capSh = vec3(0.75, 0.65, 0.35);
    vec3 capCol = mix(capSh, capLit, lit);
    col = mix(col, capCol, capMask);
#endif
  }
#endif

#ifdef MODE_SNOWBALL
  {
    vec3 ballLit = vec3(0.87, 0.92, 0.98);
    vec3 ballMid = vec3(0.71, 0.82, 0.93);
    vec3 ballCore = vec3(0.59, 0.72, 0.86);
    col = mix(ballMid, ballLit, smoothstep(0.32, 0.64, l));
    col = mix(col, ballCore, coreSh * 0.72);
    float rimGlow = pow(1.0 - max(dot(n, v), 0.0), 2.1);
    col = mix(col, vec3(0.88, 0.94, 0.99), rimGlow * 0.45);
    vec2 bp = vPos.xy / 0.335;
    float frontHem = smoothstep(-0.20, 0.28, vPos.z / 0.335);
    float fp = flakePattern(bp) * frontHem;
    vec3 flakeCol = mix(vec3(0.86, 0.93, 0.99), vec3(0.75, 0.86, 0.96), smoothstep(0.62, 0.95, l));
    col = mix(col, flakeCol, fp * 0.82);
    float dotSpark = snowSparkle(vPos * 0.95);
    col = mix(col, vec3(1.0), dotSpark * 0.75);
  }
#endif

  col = pow(max(col, vec3(0.0)), vec3(2.2));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

function snowMat(mode, base, shade, defs = {}, hi = 0xffffff) {
  const defines = { ...defs };
  if (mode !== "PLAIN") defines[`MODE_${mode}`] = "";
  const srgbColor = (val) => {
    if (Array.isArray(val)) return new THREE.Color(val[0], val[1], val[2]);
    const c = new THREE.Color();
    c.setHex(val, THREE.NoColorSpace);
    return c;
  };
  return new THREE.ShaderMaterial({
    vertexShader: SNOW_VERT,
    fragmentShader: SNOW_FRAG,
    defines,
    side: defs.DOUBLE_SIDE ? THREE.DoubleSide : THREE.FrontSide,
    uniforms: {
      cBase: { value: srgbColor(base) },
      cShade: { value: srgbColor(shade) },
      cHi: { value: srgbColor(hi) },
      cOutline: { value: srgbColor(SNOW.OUTLINE) },
      uChomp: { value: 0 },
      uGrin: { value: 0 },
      uLid: { value: 0 },
      uAngry: { value: 0 },
      uHappy: { value: 0 },
      uUseArc: { value: 0 },
      uLook: { value: new THREE.Vector2(0, 0) },
    },
  });
}

function roundedSlab(w, d, r, height) {
  const shape = new THREE.Shape();
  const x = w / 2, y = d / 2, rad = Math.min(r, x, y);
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

function buildLegendAtlas(items) {
  const cols = 8, rows = 8, cell = 128, size = cols * cell;
  const c = document.createElement("canvas");
  c.width = size; c.height = size;
  const g = c.getContext("2d");
  g.clearRect(0, 0, size, size);
  items.forEach((item, idx) => {
    const col = idx % cols, row = Math.floor(idx / cols);
    const ox = col * cell, oy = row * cell;
    if (item.flake) {
      g.save();
      g.translate(ox + 64, oy + 64);
      g.strokeStyle = "#5a92d8";
      g.lineWidth = 6.5;
      g.lineCap = "round";
      for (let i = 0; i < 6; i++) {
        g.save();
        g.rotate((i * Math.PI) / 3);
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(0, -30);
        g.moveTo(0, -17);
        g.lineTo(-9, -24);
        g.moveTo(0, -17);
        g.lineTo(9, -24);
        g.stroke();
        g.restore();
      }
      g.beginPath();
      g.arc(0, 0, 5.5, 0, Math.PI * 2);
      g.fillStyle = "#9ce6ff";
      g.fill();
      g.stroke();
      g.restore();
    } else {
      g.fillStyle = item.color;
      g.textAlign = "center";
      g.textBaseline = "middle";
      const wide = item.text.length > 1;
      g.font = wide ? "600 36px sans-serif" : "700 64px sans-serif";
      g.fillText(item.text, ox + 64, oy + 72);
    }
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return { tex, cols, rows, size };
}

function surface(nu, nv, fn, flip = false) {
  const pos = new Float32Array((nu + 1) * (nv + 1) * 3);
  const uv = new Float32Array((nu + 1) * (nv + 1) * 2);
  const index = [];
  const p = new THREE.Vector3();
  let n = 0, m = 0;
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv;
      fn(u, v, p);
      pos[n++] = p.x; pos[n++] = p.y; pos[n++] = p.z;
      uv[m++] = u; uv[m++] = v;
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i, c = a + nu + 1;
      if (flip) index.push(a, c, a + 1, a + 1, c, c + 1);
      else index.push(a, a + 1, c, a + 1, c + 1, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function offsetOutlineGeo(srcGeo, thickness = 0.022) {
  const geo = srcGeo.clone();
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const sum = new Map();
  for (let i = 0; i < pos.count; i++) {
    const k = `${Math.round(pos.getX(i) * 500)},${Math.round(pos.getY(i) * 500)},${Math.round(pos.getZ(i) * 500)}`;
    let s = sum.get(k);
    if (!s) { s = [0, 0, 0]; sum.set(k, s); }
    s[0] += nor.getX(i); s[1] += nor.getY(i); s[2] += nor.getZ(i);
  }
  for (let i = 0; i < pos.count; i++) {
    const k = `${Math.round(pos.getX(i) * 500)},${Math.round(pos.getY(i) * 500)},${Math.round(pos.getZ(i) * 500)}`;
    const s = sum.get(k);
    const len = Math.hypot(s[0], s[1], s[2]) || 1;
    pos.setXYZ(i, pos.getX(i) + (s[0] / len) * thickness, pos.getY(i) + (s[1] / len) * thickness, pos.getZ(i) + (s[2] / len) * thickness);
  }
  pos.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

function makeTube(mat, seg = 18, sides = 12, cap = 4) {
  const rings = seg + 1 + cap;
  const geo = new THREE.BufferGeometry();
  geo.userData.tube = { seg, sides, cap, rings };
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(rings * sides * 3), 3));
  const tubeT = new Float32Array(rings * sides);
  for (let r = 0; r < rings; r++) tubeT.fill(Math.min(1, r / seg), r * sides, (r + 1) * sides);
  geo.setAttribute("tubeT", new THREE.BufferAttribute(tubeT, 1));
  geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(rings * sides * 3), 3));
  const index = [];
  for (let r = 0; r < rings - 1; r++) {
    for (let k = 0; k < sides; k++) {
      const a = r * sides + k, b = r * sides + ((k + 1) % sides);
      index.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  geo.setIndex(index);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

const tubeP = V(0, 0, 0), tubeT = V(0, 0, 0), tubeN = V(0, 0, 0), tubeB = V(0, 0, 0);
const AXIS_X = V(1, 0, 0), AXIS_Z = V(0, 0, 1);

function shapeTube(mesh, path, radius) {
  const { seg, sides, cap, rings } = mesh.geometry.userData.tube;
  const pos = mesh.geometry.attributes.position, nor = mesh.geometry.attributes.normal;
  let n = 0, endR = 0, capA = 0;
  path.getTangent(0, tubeT);
  tubeN.copy(Math.abs(tubeT.x) < 0.9 ? AXIS_X : AXIS_Z);
  for (let r = 0; r < rings; r++) {
    let rad;
    if (r <= seg) {
      const t = r / seg;
      path.getPoint(t, tubeP); path.getTangent(t, tubeT);
      rad = radius(t); endR = rad;
    } else {
      const a = ((r - seg) / cap) * (Math.PI / 2);
      capA = a;
      path.getPoint(1, tubeP); path.getTangent(1, tubeT);
      tubeP.addScaledVector(tubeT, endR * Math.sin(a));
      rad = endR * Math.cos(a);
    }
    tubeN.addScaledVector(tubeT, -tubeN.dot(tubeT));
    if (tubeN.lengthSq() < 1e-8) tubeN.copy(Math.abs(tubeT.x) < 0.9 ? AXIS_X : AXIS_Z).addScaledVector(tubeT, -tubeT.x);
    tubeN.normalize();
    tubeB.crossVectors(tubeT, tubeN);
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const c = ca * rad, d = sa * rad, cc = Math.cos(capA), cs = Math.sin(capA);
      nor.setXYZ(n, (tubeN.x * ca + tubeB.x * sa) * cc + tubeT.x * cs, (tubeN.y * ca + tubeB.y * sa) * cc + tubeT.y * cs, (tubeN.z * ca + tubeB.z * sa) * cc + tubeT.z * cs);
      pos.setXYZ(n++, tubeP.x + tubeN.x * c + tubeB.x * d, tubeP.y + tubeN.y * c + tubeB.y * d, tubeP.z + tubeN.z * c + tubeB.z * d);
    }
  }
  pos.needsUpdate = true; nor.needsUpdate = true;
}

const ROWS = [
  [["`", 1], ["1", 1], ["2", 1], ["3", 1], ["4", 1], ["5", 1], ["6", 1], ["7", 1], ["8", 1], ["9", 1], ["0", 1], ["-", 1], ["=", 1], ["del", 2]],
  [["tab", 1.5], ["q", 1], ["w", 1], ["e", 1], ["r", 1], ["t", 1], ["y", 1], ["u", 1], ["i", 1], ["o", 1], ["p", 1], ["[", 1], ["]", 1], ["\\", 1.5]],
  [["caps", 1.75], ["a", 1], ["s", 1], ["d", 1], ["f", 1], ["g", 1], ["h", 1], ["j", 1], ["k", 1], ["l", 1], [";", 1], ["'", 1], ["ret", 2.25]],
  [["shift", 2.25], ["z", 1], ["x", 1], ["c", 1], ["v", 1], ["b", 1], ["n", 1], ["m", 1], [",", 1], [".", 1], ["/", 1], ["shift", 2.75]],
  [["ctrl", 1.25], ["alt", 1.25], ["cmd", 1.25], ["space", 6.75], ["cmd", 1.25], ["alt", 1.25], ["ctrl", 1.25]],
];

const SHOW = { "`": "`", del: "⌫", tab: "tab", caps: "caps", ret: "⏎", shift: "⇧", ctrl: "ctrl", alt: "alt", cmd: "⌘", space: "" };
const OWNER_LEFT = new Set(["`", "1", "2", "3", "4", "5", "tab", "q", "w", "e", "r", "t", "caps", "a", "s", "d", "f", "g", "shift", "z", "x", "c", "v", "b", "ctrl", "alt", "cmd", "esc"]);

const SNOW_GEO = {
  SHOULDER: { L: V(-0.62, 0.80, 0.04), R: V(0.62, 0.80, 0.04) },
  // 闲置时雪球稳稳落在固定短木棍顶端（略微外展以露出木枝手臂细节）
  REST: { L: V(-1.05, 0.80, 0.22), R: V(1.05, 0.80, 0.22) },
  HOVER: { L: V(-0.92, 0.96, 0.46), R: V(0.92, 0.96, 0.46) },
};

const RISE = 55;
const FALL = 92;
const STRIKE = RISE + FALL;

export function createSnowLive(canvas) {
  const { SHOULDER, REST, HOVER } = SNOW_GEO;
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
      powerPreference: initialTier === "low" ? "low-power" : "default",
    });
  } catch (err) {
    console.warn("live3d snow unavailable", err);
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
  const TUBE_OPT = initialTier === "low" ? { seg: 14, sides: 10, cap: 4 } : { seg: 18, sides: 12, cap: 5 };
  const SURF_SEG = initialTier === "low" ? [38, 28] : [52, 36];
  const makeSnowTube = (mat, seg = TUBE_OPT.seg) => makeTube(mat, seg, TUBE_OPT.sides, TUBE_OPT.cap);

  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(maxDpr, window.devicePixelRatio || 1));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(31, 1, 0.1, 60);
  camera.position.set(0, 4.55, 8.1);
  camera.lookAt(0, 1.32, 0);

  /* ---------- 冰白 / 冰川蓝 / 胡萝卜橙 圣诞机械键盘 & 鼠标 ---------- */
  const keyList = [];
  const board = new THREE.Group();
  scene.add(board);
  const unitGeo = roundedSlab(UNIT - 0.028, UNIT - 0.028, 0.04, 0.09);
  const modLabels = new Set(["tab", "caps", "shift", "ctrl", "alt", "cmd", "del"]);
  const keySpecs = [];

  ROWS.forEach((row, r) => {
    const units = row.reduce((sum, [, w]) => sum + w, 0);
    let cursor = -units / 2;
    for (const [label, w] of row) {
      const sx = DESK_DX - (cursor + w / 2) * UNIT;
      const sz = Z0 + (ROWS.length - 1 - r + 0.5) * UNIT;
      const isRet = label === "ret";
      const isAccent = label === "`";
      const isSpace = label === "space";
      const base = isRet ? KEY_RET : isAccent ? KEY_ACCENT : isSpace ? KEY_SPACE : modLabels.has(label) ? KEY_MOD : KEY;
      const ink = isRet ? "#ffffff" : isAccent ? "#fffaf2" : "#364a70";
      const faceW = isSpace ? UNIT - 0.04 : Math.min(w * UNIT - 0.05, 0.46);
      const faceD = isSpace ? UNIT - 0.04 : UNIT - 0.05;
      keySpecs.push({ label, x: sx, z: sz, w, faceW, faceD, baseColor: new THREE.Color(base), text: SHOW[label] ?? label, color: ink, flake: isSpace });
      cursor += w;
    }
  });

  const capMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const capMesh = new THREE.InstancedMesh(unitGeo, capMat, keySpecs.length);
  capMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const keyDummy = new THREE.Object3D();
  const atlas = buildLegendAtlas(keySpecs);
  const legendPos = new Float32Array(keySpecs.length * 4 * 3);
  const legendUv = new Float32Array(keySpecs.length * 4 * 2);
  const legendIdx = [];
  const eps = 1.5 / atlas.size;

  keySpecs.forEach((s, idx) => {
    keyDummy.position.set(s.x, 0.02, s.z);
    keyDummy.scale.set(s.w, 1, 1);
    keyDummy.updateMatrix();
    capMesh.setMatrixAt(idx, keyDummy.matrix);
    capMesh.setColorAt(idx, s.baseColor);

    const col = idx % atlas.cols, row = Math.floor(idx / atlas.cols);
    const u0 = col / atlas.cols + eps, u1 = (col + 1) / atlas.cols - eps;
    const v1 = 1 - row / atlas.rows - eps, v0 = 1 - (row + 1) / atlas.rows + eps;
    const hw = s.faceW * 0.5, hd = s.faceD * 0.5, fy = 0.02 + 0.094;
    const pOff = idx * 12;
    legendPos[pOff + 0] = s.x - hw; legendPos[pOff + 1] = fy; legendPos[pOff + 2] = s.z - hd;
    legendPos[pOff + 3] = s.x + hw; legendPos[pOff + 4] = fy; legendPos[pOff + 5] = s.z - hd;
    legendPos[pOff + 6] = s.x - hw; legendPos[pOff + 7] = fy; legendPos[pOff + 8] = s.z + hd;
    legendPos[pOff + 9] = s.x + hw; legendPos[pOff + 10] = fy; legendPos[pOff + 11] = s.z + hd;
    const uOff = idx * 8;
    legendUv[uOff + 0] = u1; legendUv[uOff + 1] = v0;
    legendUv[uOff + 2] = u0; legendUv[uOff + 3] = v0;
    legendUv[uOff + 4] = u1; legendUv[uOff + 5] = v1;
    legendUv[uOff + 6] = u0; legendUv[uOff + 7] = v1;
    const vb = idx * 4;
    legendIdx.push(vb, vb + 2, vb + 1, vb + 1, vb + 2, vb + 3);
    keyList.push({ label: s.label, x: s.x, z: s.z, w: s.w, base: s.baseColor, lit: false, prevLit: false });
  });
  capMesh.instanceMatrix.needsUpdate = true;
  if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;

  const legendGeo = new THREE.BufferGeometry();
  legendGeo.setAttribute("position", new THREE.BufferAttribute(legendPos, 3));
  legendGeo.setAttribute("uv", new THREE.BufferAttribute(legendUv, 2));
  legendGeo.setIndex(legendIdx);
  board.add(capMesh, new THREE.Mesh(legendGeo, new THREE.MeshBasicMaterial({ map: atlas.tex, transparent: true })));

  const boardW = 15.2 * UNIT + 0.24;
  const boardD = 5 * UNIT + 0.24;
  const boardBase = new THREE.Mesh(roundedSlab(boardW, boardD, 0.14, 0.07), flat(BOARD));
  boardBase.position.set(DESK_DX, 0, Z0 + 2.5 * UNIT);
  const boardDeck = new THREE.Mesh(roundedSlab(boardW - 0.14, boardD - 0.14, 0.09, 0.015), flat(BOARD_DECK));
  boardDeck.position.set(DESK_DX, 0.062, Z0 + 2.5 * UNIT);
  board.add(boardBase, boardDeck);

  const MOUSE_AT = V(DESK_DX - boardW / 2 - 0.24, 0, Z0 + 0.58 * UNIT);
  const mouse = new THREE.Group();
  mouse.position.copy(MOUSE_AT);
  const mouseGeo = new THREE.SphereGeometry(0.28, 22, 16);
  const mouseMat = flat(MOUSE_BODY);
  const mouseBody = new THREE.Mesh(mouseGeo, mouseMat);
  mouseBody.scale.set(0.72, 0.4, 1.18); mouseBody.position.y = 0.095;
  const mouseRim = new THREE.Mesh(mouseGeo, rimMat(MOUSE_RIM));
  mouseRim.scale.set(0.79, 0.45, 1.25); mouseRim.position.y = 0.095;
  const split = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.02, 0.14), flat(0x7c93ba));
  split.position.set(0, 0.19, 0.155);
  const wheel = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.028, 0.075), flat(KEY_ACCENT));
  wheel.position.set(0, 0.197, 0.09);
  const mouseBadge = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 10), flat(0x7bc8f6));
  mouseBadge.scale.set(1, 0.25, 1); mouseBadge.position.set(0, 0.195, -0.14);
  mouse.add(mouseBody, mouseRim, split, wheel, mouseBadge);
  scene.add(mouse);

  /* ---------- 官方 3D 雪怪本体 ---------- */
  const snow = new THREE.Group();
  snow.position.set(0, 0, SNOW_Z);
  snow.scale.setScalar(SNOW_SCALE);
  scene.add(snow);

  const rig = new THREE.Group();
  rig.rotation.y = BASE_YAW;
  snow.add(rig);

  const snowBodyMat = snowMat("SNOW_BODY", SNOW.WHITE, SNOW.WHITE_MID);
  const snowShawlMat = snowMat("SNOW_SHAWL", SNOW.WHITE, SNOW.WHITE_MID);
  const snowHeadMat = snowMat("SNOW_HEAD", SNOW.WHITE, SNOW.WHITE_MID);
  const blueLegMat = snowMat("BLUE_LEG", SNOW.BLUE_LEG, [0.18, 0.38, 0.71]);
  const crestIceMat = snowMat("HEAD_TUFT", 0xf5f9ff, [0.74, 0.82, 0.94]);
  const woodMat = snowMat("WOOD", SNOW.WOOD, SNOW.WOOD_SHADE, { WOOD_TIP: "" }, SNOW.WOOD_CAP);

  function outlined(mesh, thickness = 0.020, outlineColor = SNOW.OUTLINE) {
    const o = new THREE.Mesh(offsetOutlineGeo(mesh.geometry, thickness), rimMat(outlineColor));
    mesh.add(o);
    return mesh;
  }

  function stencilPart(group, mat, ref, geo, thickness = 0.024, renderBase = 0, pos = null, scale = null, outlineColor = SNOW.OUTLINE) {
    const sm = mat.clone();
    sm.stencilWrite = true;
    sm.stencilRef = ref;
    sm.stencilFunc = THREE.AlwaysStencilFunc;
    sm.stencilZPass = THREE.ReplaceStencilOp;
    const mesh = new THREE.Mesh(geo, sm);
    mesh.renderOrder = renderBase + 1;
    const om = new THREE.MeshBasicMaterial({
      color: outlineColor,
      side: THREE.BackSide,
      depthWrite: false,
      stencilWrite: true,
      stencilRef: ref,
      stencilFunc: THREE.NotEqualStencilFunc,
    });
    const out = new THREE.Mesh(offsetOutlineGeo(geo, thickness), om);
    out.renderOrder = renderBase + 2;
    if (pos) { mesh.position.copy(pos); out.position.copy(pos); }
    if (scale) { mesh.scale.copy(scale); out.scale.copy(scale); }
    group.add(mesh, out);
    return { mesh, out };
  }

  const bodyPivot = new THREE.Group();
  rig.add(bodyPivot);

  /* 1. 梨形圆胖雪怪躯干（下腹微沉饱满、蓝肚区略内凹以突出立体雪披肩垂檐，底裙自带波浪雪瓣） */
  const bodyGeo = surface(SURF_SEG[0], SURF_SEG[1], (u, v, p) => {
    const a = u * Math.PI * 2;
    const ca = Math.cos(a), sa = -Math.sin(a);
    const lat = mix(-0.499 * Math.PI, 0.499 * Math.PI, v);
    const sinLat = Math.sin(lat);
    const s = Math.cos(lat);
    const y = 0.84 + sinLat * 0.65;
    const pear = 1.0 + 0.08 * Math.exp(-Math.pow((sinLat + 0.34) / 0.45, 2)) - 0.08 * smooth(0.35, 0.95, sinLat);
    let rx = 0.72 * pear * s;
    let rz = 0.70 * pear * s;
    const xRaw = ca * rx;
    const front = smooth(0.06, 0.38, sa);
    const browY = shawlWaveJS(xRaw);
    // 蓝肚窗口略微内凹，让披肩雪垂檐形成真实 3D 视差阴影边缘
    const bellyRecess = front * smooth(browY + 0.02, browY - 0.08, y) * smooth(0.34, 0.56, y) * 0.024;
    // 底部雪裙边缘小起伏与正中微垂雪瓣，自然包裹短蓝腿根部
    const centerDrop = 0.028 * Math.exp(-Math.pow(xRaw / 0.13, 2));
    const hemFluff = smooth(0.22, 0.46, y) * (1 - smooth(0.46, 0.62, y)) * (0.018 + centerDrop + 0.012 * Math.cos(xRaw * 9.0));
    rx += hemFluff * 0.5;
    rz += hemFluff - bellyRecess;
    p.set(ca * rx, y, sa * rz);
  });
  const bodyParts = stencilPart(bodyPivot, snowBodyMat, 1, bodyGeo, 0.015, 1);
  const bellyMesh = bodyParts.mesh;
  const sharedBodyMat = bellyMesh.material;

  /* 1b. 立体蓬松不对称雪披肩（左肩上扬、中间柔和、右侧饱满垂瓣，侧面/背面零接缝） */
  const shawlGeo = surface(SURF_SEG[0], 24, (u, v, p) => {
    const a = u * Math.PI * 2;
    const ca = Math.cos(a), sa = -Math.sin(a);
    const front = smooth(-0.10, 0.45, sa);
    const xApprox = ca * 0.68;
    const xFade = 1 - smooth(0.48, 0.68, Math.abs(xApprox));
    const hemFront = shawlWaveJS(xApprox);
    const hemBack = 0.96;
    const yBot = mix(hemBack, hemFront, front);
    const yTop = 1.34;
    const y = mix(yBot, yTop, v);
    const sinLat = clamp((y - 0.84) / 0.65, -0.995, 0.995);
    const s = Math.sqrt(Math.max(0.0004, 1 - sinLat * sinLat));
    const pear = 1.0 + 0.08 * Math.exp(-Math.pow((sinLat + 0.34) / 0.45, 2)) - 0.08 * smooth(0.35, 0.95, sinLat);
    let rx = 0.72 * pear * s;
    let rz = 0.70 * pear * s;
    const lipCurl = smooth(0.0, 0.16, v);
    const topTuck = 1 - smooth(0.68, 0.99, v);
    const puffBell = Math.sin(clamp((v - 0.05) / 0.88, 0, 1) * Math.PI);
    const lobePuff =
      0.018 * Math.exp(-Math.pow((xApprox - 0.41) / 0.17, 2)) +
      0.010 * Math.exp(-Math.pow((xApprox - 0.15) / 0.14, 2)) +
      0.008 * Math.exp(-Math.pow((xApprox + 0.14) / 0.15, 2));
    const valleyPinch =
      0.008 * Math.exp(-Math.pow((xApprox - 0.01) / 0.065, 2)) +
      0.010 * Math.exp(-Math.pow((xApprox - 0.25) / 0.060, 2));
    const thickness = front * xFade * lipCurl * topTuck * ((0.060 + lobePuff - valleyPinch * (1 - v)) * (0.52 + 0.48 * puffBell));
    rx += thickness * 0.82;
    rz += thickness;
    p.set(ca * rx, y, sa * rz);
  });
  const shawlParts = stencilPart(bodyPivot, snowShawlMat, 1, shawlGeo, 0.014, 1);

  /* 2. 顶部呆萌小雪人头包 + 冰蓝小雪团 + 翘尖胡萝卜鼻（眼与小嘴直绘于曲面头骨之上，零贴纸感） */
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.32, 0.15);
  bodyPivot.add(headPivot);

  const head = new THREE.Group();
  headPivot.add(head);

  const headGeo = new THREE.SphereGeometry(0.42, 32, 24);
  headGeo.scale(1.12, 0.85, 0.98);
  const headParts = stencilPart(head, snowHeadMat, 1, headGeo, 0.014, 1);
  const headBall = headParts.mesh;
  const sharedHeadMat = headBall.material;

  // 头顶正中淡淡冰蓝透雪花纹小雪团
  const tuftGeo = new THREE.SphereGeometry(0.145, 20, 16);
  tuftGeo.scale(1.12, 0.88, 1.04);
  const tuftParts = stencilPart(head, crestIceMat, 5, tuftGeo, 0.011, 2, V(0, 0.315, -0.01), null, SNOW.TUFT_OUTLINE);
  const headTuft = tuftParts.mesh;

  // 清晰上翘尖角胡萝卜鼻（温暖橘橙渐变+立体高光）
  const carrotPts = [
    new THREE.Vector2(0.070, 0.0),
    new THREE.Vector2(0.062, 0.06),
    new THREE.Vector2(0.043, 0.18),
    new THREE.Vector2(0.022, 0.29),
    new THREE.Vector2(0.005, 0.36),
  ];
  const carrotGeo = new THREE.LatheGeometry(carrotPts, 20);
  const carrotMat = snowMat("CARROT", SNOW.CARROT, SNOW.CARROT_SHADE, { GLOSSY: "" }, SNOW.CARROT_HI);
  const noseMesh = outlined(new THREE.Mesh(carrotGeo, carrotMat), 0.008, SNOW.CARROT_OUTLINE);
  noseMesh.position.set(0, 0.055, 0.375);
  noseMesh.rotation.x = Math.PI / 2 - 0.90;
  head.add(noseMesh);

  // 舒展修长的弧形木枝小鹿角（微扁平木桨梢端 + 小叉 + 浅奶油木断面）
  const antlerGroup = new THREE.Group();
  head.add(antlerGroup);
  for (const s of [-1, 1]) {
    const main = makeSnowTube(woodMat, 16);
    shapeTube(main, new THREE.CatmullRomCurve3([
      V(s * 0.12, 0.21, -0.03),
      V(s * 0.28, 0.26, -0.01),
      V(s * 0.45, 0.40, 0.01),
      V(s * 0.50, 0.57, 0.02),
    ]), (t) => mix(0.032, 0.054, smooth(0.0, 0.88, t)));
    const tine = makeSnowTube(woodMat, 12);
    shapeTube(tine, new THREE.CatmullRomCurve3([
      V(s * 0.33, 0.29, -0.005),
      V(s * 0.28, 0.42, 0.035),
    ]), (t) => mix(0.028, 0.036, t));
    const nub = makeSnowTube(woodMat, 10);
    shapeTube(nub, new THREE.CatmullRomCurve3([
      V(s * 0.43, 0.41, 0.01),
      V(s * 0.39, 0.50, 0.03),
    ]), (t) => mix(0.022, 0.028, t));
    stencilPart(antlerGroup, woodMat, 4, main.geometry, 0.010, 3, null, null, SNOW.WOOD_OUTLINE);
    stencilPart(antlerGroup, woodMat, 4, tine.geometry, 0.010, 3, null, null, SNOW.WOOD_OUTLINE);
    stencilPart(antlerGroup, woodMat, 4, nub.geometry, 0.010, 3, null, null, SNOW.WOOD_OUTLINE);
  }

  /* 5. 四只短粗冰蓝小脚（紧贴收在雪身下沿下方） + 背面木枝小尾巴 */
  const feetGroup = new THREE.Group();
  bodyPivot.add(feetGroup);
  const footGeo = new THREE.CapsuleGeometry(0.11, 0.05, 8, 14);
  const feet = [
    { pos: V(-0.32, 0.18, 0.24), rot: [0.16, 0, -0.14] },
    { pos: V(0.32, 0.18, 0.24), rot: [0.16, 0, 0.14] },
    { pos: V(-0.34, 0.18, -0.30), rot: [-0.20, 0, -0.14] },
    { pos: V(0.34, 0.18, -0.30), rot: [-0.20, 0, 0.14] },
  ].map((cfg) => {
    const m = outlined(new THREE.Mesh(footGeo, blueLegMat), 0.012);
    m.position.copy(cfg.pos);
    m.rotation.set(...cfg.rot);
    feetGroup.add(m);
    return { mesh: m, base: cfg.pos.clone(), rot: cfg.rot };
  });

  const tailGroup = new THREE.Group();
  tailGroup.position.set(0, 0.64, -0.76);
  bodyPivot.add(tailGroup);
  const tailPivot = new THREE.Group();
  tailGroup.add(tailPivot);
  const tailTube = makeSnowTube(woodMat, 12);
  shapeTube(tailTube, new THREE.CatmullRomCurve3([V(0, 0, 0), V(0, 0.08, -0.14), V(0, 0.19, -0.24)]), (t) => mix(0.072, 0.060, t));
  outlined(tailTube, 0.010, SNOW.WOOD_OUTLINE);
  tailPivot.add(tailTube);

  /* 6. 双侧固定短粗木枝桩（不跟随手拉长） + 可脱离悬空飞回的雪花大冰球手 */
  const ballMat = snowMat("SNOWBALL", SNOW.WHITE, [0.71, 0.82, 0.93], { GLOSSY: "" });
  const ballGeo = new THREE.SphereGeometry(BALL_R, 26, 20);
  const pegs = { L: null, R: null };
  const paws = { L: null, R: null };
  for (const side of ["L", "R"]) {
    const sSign = side === "L" ? -1 : 1;
    // 短粗木桩固定于身侧，末端露出一截亮木截面
    const peg = makeSnowTube(woodMat, 10);
    shapeTube(peg, new THREE.CatmullRomCurve3([V(0, 0, 0), V(sSign * 0.18, 0.01, 0.08), V(sSign * 0.34, 0.02, 0.14)]), (t) => mix(0.070, 0.052, t));
    outlined(peg, 0.010, SNOW.WOOD_OUTLINE);
    const pegPivot = new THREE.Group();
    pegPivot.position.copy(SHOULDER[side]);
    pegPivot.add(peg);
    bodyPivot.add(pegPivot);
    pegs[side] = pegPivot;

    // 大冰球挂载在 rig 下，可自由悬空脱离木桩敲键并在闲置后平滑飞回
    const ball = outlined(new THREE.Mesh(ballGeo, ballMat), 0.013, SNOW.BALL_OUTLINE);
    ball.position.copy(REST[side]);
    rig.add(ball);
    paws[side] = {
      side,
      peg: pegPivot,
      ball,
      keys: new Set(),
      pos: REST[side].clone(),
      from: REST[side].clone(),
      to: REST[side].clone(),
      tapAt: -1e9,
      landed: false,
      worldX: 0,
      worldZ: 0,
    };
  }

  /* ---------- 状态与交互 ---------- */
  const held = new Set(), heldAt = new Map();
  let lastSpace = "L", mouseNow = false, lastKeyAt = -1e9, lastKeyX = DESK_DX, lastTick = performance.now(), jolt = -1e9;
  const hitColor = new THREE.Color(KEY_HIT), mouseColor = new THREE.Color(MOUSE_BODY);
  const kbReveal = createKeyboardReveal(board, mouse);
  const edgePeek = createEdgePeekController({
    camera,
    petZ: SNOW_Z,
    petScale: SNOW_SCALE,
    basePoke: 0.08,
    liftY: 0.24,
    leanZ: 0.26,
    turnY: 0.26,
    headTurn: 0.30,
    upperGripY: 1.06,
    lowerGripY: 0.60,
    gripInsetUpper: 0.14,
    gripInsetLower: 0.22,
    gripFwdZ: 0.88,
    lowerFwdZ: 0.94,
    waveOutX: 1.46,
    waveY: 1.42,
    waveZ: 0.84,
    maxReach: 1.25,
  });
  const peekPawGoal = V(0, 0, 0);
  const themeCtrl = createThemeController({
    skinId: "snow",
    head,
    boardBase,
    boardDeck,
    wheel,
    keyList,
    capMesh,
    hitColor,
    modLabels,
    accentLabels: new Set(["ret", "`"]),
    anchor: { rx: 0.48, topY: 0.44, eyeY: 0.04, frontZ: 0.42, scale: 0.62 },
  });

  const S = {
    shiftX: 0,
    pokedAt: -1e9, jumpAt: -1e9, spinAt: -1e9, spinDir: 1,
    earTiltAt: -1e9, earTiltSide: 1,
    tailFlickAt: -1e9, waveAt: -1e9, waveSide: "L", mousePokeUntil: -1e9,
    annoy: 0, grumpy: 0, strikeAmt: 0, strikeUntil: -1e9, strikeStart: -1e9, strikeCooldown: -1e9, strikeDir: 1, huffAt: -1e9, keyBurst: [],
    lastAiCelebrateAt: 0, aiCelebrateUntil: -1e9, aiSecondHopAt: 0, aiNextWaveAt: 0,
    turn: 0, turnV: 0, nod: 0, nodV: 0, tilt: 0, tiltV: 0, lid: 0,
    gazeX: 0, gazeY: 0, phase: 0, blinkAt: performance.now() + 4200, blinkUntil: 0, pet: 0, grab: 0, shield: 0,
    chomp: 0, grin: 0,
    idleLookGoal: 0, idleLookAt: performance.now() + 3400, idleLookUntil: 0,
  };
  const goal = V(0, 0, 0);
  const keysNamed = (label) => keyList.filter((key) => key.label === label);

  function choose(label, mousing) {
    const list = keysNamed(label);
    if (!list.length) return null;
    let side = label === "space" ? (mousing ? "R" : (lastSpace = lastSpace === "L" ? "R" : "L")) : OWNER_LEFT.has(label) ? "R" : "L";
    if (mousing && side === "L") side = "R";
    let key = list[0];
    if (list.length > 1) {
      const sorted = list.slice().sort((a, b) => a.x - b.x);
      key = side === "R" ? sorted[sorted.length - 1] : sorted[0];
    }
    if (label === "space") return { key, side, x: key.x + (side === "L" ? -0.28 : 0.28) };
    return { key, side, x: key.x };
  }

  function worldToRig(wx, wy, wz, out) {
    out.set(wx, wy, wz);
    rig.worldToLocal(out);
    return out;
  }

  function strike(paw, x, z) {
    const now = performance.now();
    paw.from.copy(paw.pos);
    paw.worldX = x;
    paw.worldZ = z;
    scene.updateMatrixWorld(true);
    // 雪球脱离木棍独立悬空飞向精准键位（不再被木棍长度限制）
    worldToRig(x, KEY_TOP + BALL_R * SNOW_SCALE * 0.88, z, paw.to);
    paw.tapAt = now;
    paw.landed = false;
    lastKeyAt = now;
    lastKeyX = x;
  }

  function isMousing(state) {
    if (state.grabbed || state.petting) return false;
    const now = state.now ?? performance.now();
    return state.showKeyboard && (state.mouseDown || now - state.lastMouse < 1600 || now < S.mousePokeUntil) && state.sleep < 0.35;
  }

  let dbgMood = null;

  function press(label) {
    if (!label) return null;
    const now = performance.now();
    held.add(label);
    heldAt.set(label, now);
    const pick = choose(label, mouseNow);
    if (!pick) return null;
    const paw = paws[pick.side];
    pick.key.lit = true;

    S.keyBurst.push(now);
    while (S.keyBurst.length && now - S.keyBurst[0] > 1600) S.keyBurst.shift();
    if (now > S.strikeCooldown && now >= S.strikeUntil && dbgMood !== "strike" && S.keyBurst.length >= 6) {
      const burst = clamp((S.keyBurst.length - 5) / 8, 0.15, 1);
      S.annoy = clamp(S.annoy + 0.022 + burst * 0.026, 0, 1);
      if (S.annoy >= 0.92) {
        S.strikeStart = now;
        S.strikeUntil = now + 7500;
        S.strikeDir = -S.strikeDir;
        S.huffAt = now;
        paws.L.keys.clear();
        paws.R.keys.clear();
      }
    }

    if (now < S.strikeUntil || dbgMood === "strike") {
      lastKeyAt = now;
      if (now - S.huffAt > 420) S.huffAt = now;
      if (now < S.strikeUntil) S.strikeUntil = Math.min(S.strikeStart + 10500, S.strikeUntil + 220);
      return { side: pick.side, label, delay: 0, point: keyPoint(pick.key), strike: true };
    }

    paw.keys.add(label);
    strike(paw, pick.x, pick.key.z);
    S.chomp = 1;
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

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const headWorld = V(0, 0, 0), pawWorld = V(0, 0, 0), keyWorld = V(0, 0, 0);
  const hitPawL = [pegs.L, paws.L.ball], hitPawR = [pegs.R, paws.R.ball];
  const hitBody = [bellyMesh, shawlParts.mesh, feetGroup];

  function hitTest(x, y) {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    if (!snow.visible) return null;
    ndc.set((x / w) * 2 - 1, -(y / h) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    if (ray.intersectObject(antlerGroup, true).length) {
      antlerGroup.getWorldPosition(headWorld).project(camera);
      return { part: "ear", side: ndc.x < headWorld.x ? -1 : 1 };
    }
    if (ray.intersectObject(headBall, true).length || ray.intersectObject(headTuft, true).length || ray.intersectObject(noseMesh, true).length) {
      head.getWorldPosition(headWorld).project(camera);
      return { part: "head", side: ndc.x < headWorld.x ? -1 : 1 };
    }
    if (ray.intersectObjects(hitPawL, true).length) return { part: "paw", side: -1 };
    if (ray.intersectObjects(hitPawR, true).length) return { part: "paw", side: 1 };
    if (ray.intersectObject(tailGroup, true).length) return { part: "tail", side: 1 };
    if (ray.intersectObjects(hitBody, true).length) return { part: "body", side: 0 };
    if (board.visible && ray.intersectObject(mouse, true).length) return { part: "mouse", side: -1 };
    if (board.visible && ray.intersectObject(board, true).length) return { part: "desk", side: 0 };
    return null;
  }

  function headPoint() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    head.localToWorld(headWorld.set(0, 0.26, 0.08)).project(camera);
    return { x: (headWorld.x + 1) * 0.5 * w, y: (1 - headWorld.y) * 0.5 * h };
  }
  function pawPoint(side) {
    const paw = paws[side];
    if (!paw) return null;
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    paw.ball.getWorldPosition(pawWorld).project(camera);
    return { x: (pawWorld.x + 1) * 0.5 * w, y: (1 - pawWorld.y) * 0.5 * h };
  }
  function keyPoint(key) {
    if (!key) return null;
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    board.localToWorld(keyWorld.set(key.x, (key.lit ? -0.015 : 0.02) + 0.1, key.z)).project(camera);
    return { x: (keyWorld.x + 1) * 0.5 * w, y: (1 - keyWorld.y) * 0.5 * h };
  }

  function resize() {
    const w = canvas.clientWidth || window.innerWidth || 560, h = canvas.clientHeight || window.innerHeight || 520;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(maxDpr, window.devicePixelRatio || 1));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = w / h < 1 ? 38 : 31;
    camera.updateProjectionMatrix();
  }

  function setQuality(nextTier) {
    const target = nextTier === "low" ? "low" : "high";
    if (curTier === target) return;
    curTier = target;
    maxDpr = target === "low" ? 1.25 : 2;
    resize();
  }

  let disposed = false;
  function frame(state) {
    if (disposed) return;
    const t = state.now ?? performance.now();
    for (const [label, at] of heldAt) if (t - at > 3500) release(label);
    const dt = Math.min(0.05, Math.max(0, (t - lastTick) / 1000));
    lastTick = t;
    const now = t;

    const showKb = state.showKeyboard !== false;
    const peekSide = state.peekSide === "left" || state.peekSide === "right" ? state.peekSide : null;
    const peeking = !!peekSide;
    const peekDir = peekSide === "left" ? 1 : peekSide === "right" ? -1 : 0;
    const rhythmBeat = !showKb ? clamp(state.rhythmBeat || 0, 0, 1) : 0;
    const rhythmSide = state.rhythmSide < 0 ? -1 : 1;
    const rhythmActive = !showKb && (!!state.rhythmActive || rhythmBeat > 0.02);
    const targetMousing = showKb && isMousing(state);
    if (targetMousing && !mouseNow) {
      paws.L.keys.clear();
      if (state.grabbed || state.petting) paws.R.keys.clear();
    }
    mouseNow = targetMousing;

    const dbg = typeof window !== "undefined" ? window.__DIMO_MOOD_DEBUG : null;
    dbgMood = state.moodDebug ?? dbg ?? null;
    const viewDbg = state.viewDebug ?? (typeof window !== "undefined" ? window.__DIMO_VIEW_DEBUG : null);

    let boardVis = showKb;
    let baseYaw = BASE_YAW;
    if (viewDbg && typeof viewDbg === "object") {
      if (typeof viewDbg.yaw === "number") baseYaw = viewDbg.yaw;
      if (viewDbg.board === false) boardVis = false;
    }

    if (S.annoy > 0) {
      const calmRate = state.petting ? 0.55 : now - lastKeyAt > 900 ? 0.14 : 0.025;
      S.annoy = Math.max(0, S.annoy - dt * calmRate);
    }
    if (state.petting && now < S.strikeUntil) S.strikeUntil = Math.min(S.strikeUntil, now + 220);

    const isStrike = now < S.strikeUntil || dbgMood === "strike";
    if (dbgMood === "strike") S.annoy = Math.max(S.annoy, 0.96);
    const targetGrumpy = isStrike ? 1 : dbgMood === "grumpy" ? 0.8 : Math.max(0, (S.annoy - 0.38) / 0.55);
    S.grumpy = mix(S.grumpy, targetGrumpy, clamp(dt * 8, 0, 1));
    S.strikeAmt = mix(S.strikeAmt, isStrike ? 1 : 0, clamp(dt * 9, 0, 1));

    const busy = (showKb && (held.size > 0 || now - lastKeyAt < 700)) || rhythmActive || mouseNow || state.petting || state.grabbed;
    let keySumX = 0, keyCount = 0;
    let shiftTarget = 0;
    for (const side of ["L", "R"]) {
      const paw = paws[side];
      const typing = showKb && !isStrike && (paw.keys.size > 0 || t - paw.tapAt < 340);
      if (typing && typeof paw.worldX === "number") { keySumX += paw.worldX; keyCount++; }
    }
    if (keyCount > 0) shiftTarget = clamp((keySumX / keyCount - DESK_DX) * 0.32, -0.34, 0.34);
    else if (mouseNow) shiftTarget = -0.32;
    S.shiftX = mix(S.shiftX, shiftTarget, clamp(dt * (keyCount ? 8 : 3.2), 0, 1));

    const sleep = dbgMood || S.strikeAmt > 0.25 ? 0 : (state.sleep || 0);
    const shielding = !!state.shield && sleep <= 0.72 && !state.grabbed;
    S.pet = mix(S.pet, state.petting ? 1 : 0, clamp(dt * 12, 0, 1));
    S.grab = mix(S.grab, state.grabbed ? 1 : 0, clamp(dt * 14, 0, 1));
    S.shield = mix(S.shield, shielding ? 1 : 0, clamp(dt * (shielding ? 14 : 9), 0, 1));
    const asleep = sleep > 0.72;
    const ep = edgePeek.update(state, dt, t, { asleep });
    const close = state.close || 0;
    const ai = state.ai || null;
    const aiWaiting = !!ai?.waiting && !asleep && !state.grabbed && !state.petting && S.strikeAmt < 0.2;
    const aiCelebrateAt = ai?.celebrateAt || 0;
    if (aiCelebrateAt > 0 && aiCelebrateAt !== S.lastAiCelebrateAt && !state.grabbed) {
      S.lastAiCelebrateAt = aiCelebrateAt;
      S.aiCelebrateUntil = t + 1450;
      S.jumpAt = t;
      S.aiSecondHopAt = t + 650;
      S.chomp = 0.9;
      S.tailFlickAt = t;
    }
    if (S.aiSecondHopAt > 0 && t >= S.aiSecondHopAt) {
      S.aiSecondHopAt = 0;
      if (!state.grabbed && !asleep) S.jumpAt = t;
    }
    const aiCelebrating = t < S.aiCelebrateUntil && !state.grabbed && !asleep && S.strikeAmt < 0.2;
    if (aiWaiting) {
      if (t >= S.aiNextWaveAt) {
        S.waveAt = t;
        S.waveSide = "R";
        S.aiNextWaveAt = t + 1250;
      }
    } else {
      S.aiNextWaveAt = 0;
    }

    const happyHold = (S.pet > 0.4 || aiCelebrating) && S.strikeAmt < 0.2 && !shielding && S.shield < 0.25;
    const squint = Math.max(state.squint || 0, S.pet * 0.85, S.grab * 0.65);

    const jumpU = clamp((t - S.jumpAt) / 620, 0, 1);
    const jumpY = S.jumpAt > 0 && jumpU < 1 ? Math.sin(jumpU * Math.PI) * 0.42 : 0;
    const spinU = clamp((t - S.spinAt) / 560, 0, 1);
    const spinYaw = S.spinAt > 0 && spinU < 1 ? S.spinDir * smooth(0, 1, spinU) * Math.PI * 2 : 0;
    const huffU = S.strikeAmt > 0.1 && S.huffAt > 0 ? clamp((t - S.huffAt) / 360, 0, 1) : 1;
    const huffShake = huffU < 1 ? Math.sin(huffU * Math.PI * 4) * (1 - huffU) : 0;

    S.phase += dt * (asleep ? 1.8 : 2.8);
    const breath = Math.sin(S.phase) * (asleep ? 0.015 : 0.025);
    const sleepSink = asleep ? -0.14 : -0.14 * smooth(0.3, 0.9, sleep);

    snow.position.set(S.shiftX * (1 - ep.amt) + ep.rootX * ep.amt, ep.rootY * ep.amt, SNOW_Z);
    rig.position.set(0, Math.max(-0.16, sleepSink + jumpY * (1 - ep.amt * 0.5) + breath * 0.5 + (state.hop || 0) * 0.05 * (1 - ep.amt)), 0);
    // 计算实时窗口光标相对雪怪头部的偏移（用于转头与眼神追随鼠标）
    const viewW = canvas.clientWidth || 0;
    const viewH = canvas.clientHeight || 0;
    let follow = false, pdx = 0, pdy = 0;
    if (state.pointer && !asleep && S.strikeAmt < 0.25 && viewW > 2 && viewH > 2) {
      head.getWorldPosition(headWorld).project(camera);
      pdx = (state.pointer.x / viewW) * 2 - 1 - headWorld.x;
      pdy = headWorld.y - (1 - (state.pointer.y / viewH) * 2);
      follow = true;
    }
    const bodyFollowYaw = follow && !(held.size > 0 || now - lastKeyAt < 650) ? Math.tanh(pdx * 0.55) * 0.22 : 0;
    rig.rotation.set(
      (S.strikeAmt * -0.05) * (1 - ep.amt),
      (baseYaw + spinYaw + S.strikeAmt * S.strikeDir * 0.16 + huffShake * 0.08 + bodyFollowYaw + clamp(S.turn * 0.18, -0.14, 0.14)) * (1 - ep.amt) + ep.rootRotY * ep.amt,
      (clamp(S.shiftX * -0.08, -0.08, 0.08) + S.pet * Math.sin(t * 0.008) * 0.05) * (1 - ep.amt) + ep.rootRotZ * ep.amt,
    );

    for (let i = 0; i < feet.length; i++) {
      const f = feet[i];
      const kick = S.strikeAmt > 0.25 ? Math.max(0, Math.sin(t * 0.018 + i * 1.4)) * 0.05 : jumpY * 0.18;
      f.mesh.position.set(f.base.x, f.base.y + kick, f.base.z);
    }

    snow.updateMatrixWorld(true);

    let anyTyping = false;
    for (const side of ["L", "R"]) {
      const paw = paws[side];
      const sSign = side === "L" ? -1 : 1;
      const u = clamp((t - paw.tapAt) / STRIKE, 0, 1);
      const waveU = side === S.waveSide ? clamp((t - S.waveAt) / (aiWaiting ? 860 : 720), 0, 1) : 1;
      const aiWaveNow = aiWaiting && side === S.waveSide && S.waveAt > 0 && waveU < 1 && !paw.keys.size;
      const waving = S.waveAt > 0 && waveU < 1 && !busy;
      const typing = showKb && !isStrike && !aiWaveNow && !shielding && S.shield <= 0.12 && (paw.keys.size > 0 || t - paw.tapAt < 380);
      if (typing) anyTyping = true;

      if (S.strikeAmt > 0.25) {
        // 生气罢工：雪球完全脱离木棍，悬空高举至头侧上下颤抖装凶
        const shake = Math.sin(t * 0.022 + sSign) * 0.10;
        goal.set(sSign * 1.08, 1.42 + shake, 0.34);
        paw.pos.lerp(goal, clamp(dt * 12, 0, 1));
      } else if (S.shield > 0.05) {
        // 输密码捂眼保护：按头部实时变换将两颗雪球悬停于双眼正前方，避开脸部球面与胡萝卜尖鼻
        goal.set(sSign * 0.38, 0.14 + Math.sin(t * 0.005 + sSign) * 0.018, 0.78);
        head.localToWorld(goal);
        rig.worldToLocal(goal);
        goal.z += Math.sin(S.shield * Math.PI) * 0.22;
        paw.pos.lerp(goal, clamp(dt * 14, 0, 1));
      } else if (happyHold) {
        // 抚摸/庆祝开心：雪球脱离木棍悬空上下欢跳
        const sway = Math.sin(t * 0.012 + sSign * 0.6) * 0.10;
        goal.set(sSign * 1.12, 1.32 + sway, 0.30);
        paw.pos.lerp(goal, clamp(dt * 11, 0, 1));
      } else if (aiWaveNow) {
        const lift = Math.sin(waveU * Math.PI);
        goal.set(REST[side].x + sSign * (0.18 + Math.sin(t * 0.015) * 0.16) * lift, 0.92 + 0.72 * lift, 0.40 + 0.14 * lift);
        paw.pos.lerp(goal, clamp(dt * 15, 0, 1));
      } else if (ep.amt > 0.02 && !showKb) {
        ep.getPawTarget(side, rig, SHOULDER[side], peekPawGoal);
        paw.pos.lerp(peekPawGoal, clamp(dt * (ep.waveAmt > 0.05 ? 16 : 12), 0, 1));
      } else if (showKb && mouseNow && side === "L") {
        // 控鼠标：左侧雪球悬空飞至鼠标上方随动
        worldToRig(MOUSE_AT.x, 0.34 + (state.mouseDown ? -0.02 : 0.02 * Math.sin(t * 0.009)), MOUSE_AT.z + 0.04, goal);
        paw.pos.lerp(goal, clamp(dt * 14, 0, 1));
      } else if (typing) {
        // 打字：雪球脱离木棍独立悬空飞向真实键帽坐标（含边缘键），木棍 stays fixed
        if (typeof paw.worldX === "number" && typeof paw.worldZ === "number") {
          worldToRig(paw.worldX, KEY_TOP + BALL_R * SNOW_SCALE * 0.88, paw.worldZ, paw.to);
        }
        if (u < RISE / STRIKE) {
          const p = smooth(0, 1, u / (RISE / STRIKE));
          paw.pos.lerpVectors(paw.from, paw.to, p);
          paw.pos.y += Math.sin(p * Math.PI) * 0.26;
        } else if (u < 1) {
          if (!paw.landed) { paw.landed = true; jolt = t; }
          const p = smooth(0, 1, (u - RISE / STRIKE) / (FALL / STRIKE));
          paw.pos.lerpVectors(paw.to, HOVER[side], p * 0.56);
        } else if (paw.keys.size) {
          paw.pos.lerp(paw.to, clamp(dt * 18, 0, 1));
        } else {
          paw.pos.lerp(HOVER[side], clamp(dt * 10, 0, 1));
        }
      } else if (waving) {
        const lift = Math.sin(waveU * Math.PI);
        goal.set(REST[side].x + sSign * 0.16 * lift, 0.85 + 0.78 * lift, 0.36 + 0.14 * lift);
        paw.pos.lerp(goal, clamp(dt * 14, 0, 1));
      } else if (asleep) {
        goal.set(REST[side].x * 0.96, 0.42, 0.38);
        paw.pos.lerp(goal, clamp(dt * 7, 0, 1));
      } else {
        // 用完顺滑收回木棍顶端停靠
        const bob = Math.sin(S.phase + (side === "L" ? 0 : 0.7)) * 0.025;
        goal.set(REST[side].x, REST[side].y + bob, REST[side].z);
        if (ep.amt > 0.02) {
          ep.getPawTarget(side, rig, SHOULDER[side], peekPawGoal);
          goal.lerp(peekPawGoal, ep.amt);
        }
        paw.pos.lerp(goal, clamp(dt * 7.5, 0, 1));
      }

      paw.ball.position.copy(paw.pos);
      // 固定短木棍随雪球离合做轻微弹性抖动，永不变长变形
      const detach = clamp(paw.pos.distanceTo(REST[side]) * 0.4, 0, 1);
      paw.peg.rotation.set(detach * 0.12, 0, -sSign * detach * 0.10 + (t - paw.tapAt < 180 ? sSign * 0.10 : 0));
    }

    mouse.position.x = MOUSE_AT.x + (mouseNow ? Math.sin(t * 0.008) * 0.04 : 0);
    mouse.position.y = state.mouseDown ? -0.012 : 0;
    mouseMat.color.lerpColors(mouseColor, hitColor, mouseNow && state.mouseDown ? 0.5 : 0);

    for (let i = 0; i < keyList.length; i++) {
      const k = keyList[i];
      const on = k.lit && S.strikeAmt < 0.3;
      if (on !== k.prevLit) {
        k.prevLit = on;
        keyDummy.position.set(k.x, on ? -0.012 : 0.02, k.z);
        keyDummy.scale.set(k.w, 1, 1);
        keyDummy.updateMatrix();
        capMesh.setMatrixAt(i, keyDummy.matrix);
        capMesh.setColorAt(i, on ? hitColor : k.base);
        capMesh.instanceMatrix.needsUpdate = true;
        if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;
      }
    }

    // 完整转头状态：鼠标光标实时追随（优先于 mouseNow）、打字追键、贴边好奇倾听、控鼠望左、闲置张望、罢工扭头
    if (!busy && !asleep && !follow && !peeking && !rhythmActive && S.strikeAmt < 0.2) {
      if (t > S.idleLookAt) {
        const pick = Math.random() < 0.35 ? -0.46 : Math.random() < 0.7 ? 0.46 : 0;
        S.idleLookGoal = pick;
        S.idleLookUntil = t + 1400 + Math.random() * 1100;
        S.idleLookAt = S.idleLookUntil + 2200 + Math.random() * 3200;
      } else if (t > S.idleLookUntil) {
        S.idleLookGoal = 0;
      }
    } else {
      S.idleLookGoal = 0;
    }

    const headTurnGoal = typeof viewDbg?.headYaw === "number"
      ? viewDbg.headYaw
      : shielding || S.shield > 0.35
        ? -0.18
        : S.strikeAmt > 0.25
          ? -S.strikeDir * 0.56
          : anyTyping
            ? clamp((lastKeyX - DESK_DX) * 0.46, -0.54, 0.54)
            : aiWaiting
              ? 0.10
              : ep.amt > 0.02 && !showKb
                ? ep.headTurn + (follow ? Math.tanh(pdx * 0.40) * 0.22 : 0)
                : rhythmActive && !asleep
                ? (peeking ? peekDir * (0.28 + rhythmBeat * 0.08) : rhythmSide * 0.14 + Math.sin(t * 0.004) * 0.06)
                : follow
                  ? Math.tanh(pdx * 0.72) * 0.62
                  : mouseNow
                    ? -0.34
                    : peeking
                      ? peekDir * 0.24 + Math.sin(t * 0.0012) * 0.04
                      : S.idleLookGoal + 0.04;
    const headNodGoal = shielding || S.shield > 0.35
      ? 0.04
      : S.strikeAmt > 0.25
        ? -0.10
        : asleep
          ? 0.18
          : anyTyping
            ? 0.14
            : aiWaiting
              ? -0.14
              : ep.amt > 0.02 && !showKb
                ? ep.headNod + (follow ? Math.tanh(pdy * 0.35) * 0.16 : 0)
                : rhythmActive
                ? -0.04 + rhythmBeat * 0.15
                : follow
                  ? Math.tanh(pdy * 0.62) * 0.34
                  : peeking
                    ? -0.04
                    : 0.03;
    [S.turn, S.turnV] = damp(S.turn, S.turnV, headTurnGoal, 11, dt);
    [S.nod, S.nodV] = damp(S.nod, S.nodV, headNodGoal, 9, dt);
    const tiltGoal = shielding || S.shield > 0.35
      ? 0.09
      : S.strikeAmt > 0.25
        ? S.strikeDir * 0.14
        : t - S.earTiltAt < 750
          ? S.earTiltSide * 0.14
          : aiWaiting
            ? 0.12 + Math.sin(t * 0.006) * 0.05
            : ep.amt > 0.02 && !showKb
              ? ep.headTilt
              : rhythmActive && !asleep
              ? (peeking ? -peekDir * 0.09 + rhythmSide * (0.05 + rhythmBeat * 0.07) : rhythmSide * (0.08 + rhythmBeat * 0.08))
              : follow
                ? clamp(-Math.tanh(pdx * 0.60) * 0.15, -0.15, 0.15)
                : peeking
                  ? -peekDir * 0.08 + Math.sin(t * 0.0015) * 0.03
                  : S.turn * 0.14;
    [S.tilt, S.tiltV] = damp(S.tilt, S.tiltV, tiltGoal, 11, dt);
    head.rotation.set(S.nod + (t - jolt < 140 ? 0.04 : 0) + rhythmBeat * 0.05, S.turn, S.tilt);

    S.chomp = Math.max(0, S.chomp - dt * 6.5);
    S.grin = mix(S.grin, happyHold ? 1 : S.strikeAmt > 0.25 ? 0.45 : aiWaiting ? 0.25 : rhythmActive && !asleep ? 0.20 + rhythmBeat * 0.28 : 0, clamp(dt * 10, 0, 1));
    sharedBodyMat.uniforms.uChomp.value = S.chomp + S.strikeAmt * Math.abs(Math.sin(t * 0.025)) * 0.35;
    sharedBodyMat.uniforms.uGrin.value = S.grin;

    const tailU = clamp((t - S.tailFlickAt) / 600, 0, 1);
    const tailFlick = S.tailFlickAt > 0 && tailU < 1 ? Math.sin(tailU * Math.PI * 3) * (1 - tailU) * 0.38 : 0;
    tailPivot.rotation.set(0.05 * Math.sin(S.phase), tailFlick + Math.sin(t * 0.005) * (0.08 + S.pet * 0.28 + (aiCelebrating ? 0.32 : 0) + (rhythmActive && !asleep ? 0.20 + rhythmBeat * 0.18 : 0)), 0);

    if (!state.noBlink && t > S.blinkAt && !asleep) {
      S.blinkUntil = t + 130;
      S.blinkAt = t + 2600 + Math.random() * 3200;
    }
    const blinking = !state.noBlink && t < S.blinkUntil;
    const lidTarget = asleep ? 1 : shielding || S.shield > 0.45 ? 1 : close > 0.3 ? 1 : blinking ? 1 : squint * 0.55 + Math.max(0, (sleep - 0.1) * 0.9);
    S.lid = mix(S.lid, clamp(lidTarget, 0, 1), clamp(dt * 24, 0, 1));

    const gxTarget = ep.amt > 0.02 && !showKb ? clamp(ep.gazeX * 2.4 + (follow ? Math.tanh(pdx * 0.5) * 0.25 : 0), -0.7, 0.7) : peeking && rhythmActive ? peekDir * 0.56 : follow ? clamp(Math.tanh(pdx * 0.85) * 0.82, -0.8, 0.8) : peeking ? peekDir * 0.44 : clamp(-S.turn * 0.9, -0.6, 0.6);
    const gyTarget = ep.amt > 0.02 && !showKb ? clamp(ep.gazeY * 2.4 + (follow ? -Math.tanh(pdy * 0.5) * 0.20 : 0), -0.5, 0.5) : peeking && rhythmActive ? -0.05 + rhythmBeat * 0.08 : follow ? clamp(-Math.tanh(pdy * 0.75) * 0.62, -0.6, 0.6) : -0.05;
    S.gazeX = mix(S.gazeX, gxTarget, clamp(dt * 12, 0, 1));
    S.gazeY = mix(S.gazeY, gyTarget, clamp(dt * 12, 0, 1));

    const useArc = S.lid > 0.72 || happyHold;
    sharedHeadMat.uniforms.uUseArc.value = useArc ? 1 : 0;
    sharedHeadMat.uniforms.uHappy.value = happyHold ? 1 : asleep ? 0 : 0.45;
    sharedHeadMat.uniforms.uLid.value = S.lid;
    sharedHeadMat.uniforms.uAngry.value = S.grumpy;
    sharedHeadMat.uniforms.uLook.value.set(S.gazeX, S.gazeY);

    themeCtrl.update(t * 0.001);
    const dbgHideBoard = !!(viewDbg && typeof viewDbg === "object" && viewDbg.board === false);
    kbReveal.apply(boardVis, dt, dbgHideBoard);
    renderer.render(scene, camera);
    kbReveal.restore();
  }

  let deskRect = null;
  const hitCam = new THREE.PerspectiveCamera(31, 560 / 520, 0.1, 60);
  const hitBox = new THREE.Box3(), hitSubBox = new THREE.Box3(), hitQ = V(0, 0, 0);
  function computeHit() {
    scene.updateMatrixWorld(true);
    hitCam.position.copy(camera.position); hitCam.quaternion.copy(camera.quaternion); hitCam.updateMatrixWorld(true);
    const rectOf = (...objs) => {
      hitBox.makeEmpty();
      for (const o of objs) hitBox.union(hitSubBox.setFromObject(o, true));
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let i = 0; i < 8; i++) {
        hitQ.set(i & 1 ? hitBox.max.x : hitBox.min.x, i & 2 ? hitBox.max.y : hitBox.min.y, i & 4 ? hitBox.max.z : hitBox.min.z).project(hitCam);
        const px = (hitQ.x + 1) * 280, py = (1 - hitQ.y) * 260;
        x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      }
      return [Math.max(0, x0 - 3), Math.max(0, y0 - 3), Math.min(560, x1 + 3), Math.min(520, y1 + 3)];
    };
    const ell = ([x0, y0, x1, y1], k = 1) => [(x0 + x1) / 2, (y0 + y1) / 2, ((x1 - x0) / 2) * k, ((y1 - y0) / 2) * k];
    return {
      ellipses: [ell(rectOf(head, antlerGroup)), ell(rectOf(bellyMesh, feetGroup, paws.L.ball, paws.R.ball), 0.96)],
      rects: [rectOf(antlerGroup), rectOf(tailGroup), (deskRect ??= rectOf(board, mouse))].map((r) => r.map((v) => Math.round(v))),
    };
  }

  function poke(part = "body", side = 0, combo = 1) {
    const t = performance.now();
    S.pokedAt = t;
    if (part === "ear") {
      S.earTiltAt = t; S.earTiltSide = side < 0 ? -1 : 1;
      return;
    }
    if (part === "tail") { S.tailFlickAt = t; return; }
    if (part === "paw") { S.waveAt = t; S.waveSide = side < 0 ? "L" : "R"; return; }
    if (part === "desk") {
      const pool = ["a", "s", "d", "f", "j", "k", "l", "space", "ret"];
      const key = pool[Math.floor(Math.random() * pool.length)];
      press(key); setTimeout(() => release(key), 120);
      return;
    }
    if (part === "mouse") { S.mousePokeUntil = t + 420; return; }
    if (part === "head") {
      S.strikeUntil = 0; S.annoy = Math.max(0, S.annoy - 0.55); S.strikeCooldown = Math.max(S.strikeCooldown, t + 14000);
      if (combo >= 2) S.tailFlickAt = t;
      return;
    }
    if (t - S.jumpAt < 700) return;
    S.jumpAt = t; S.chomp = 0.8;
    if (combo >= 2) { S.spinAt = t; S.spinDir = combo % 2 ? 1 : -1; }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    themeCtrl.dispose();
    scene.traverse((o) => {
      o.geometry?.dispose?.();
      const list = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of list) { m.map?.dispose?.(); m.dispose(); }
    });
    renderer.dispose();
    renderer.forceContextLoss?.();
  }

  resize();
  const api = {
    id: "snow",
    tier: initialTier,
    setQuality,
    stats: () => ({
      calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
      dpr: renderer.getPixelRatio(), tier: curTier,
    }),
    dispose, resize, frame, press, release, isMousing, hitTest, headPoint, pawPoint, poke,
    setTheme: (raw) => themeCtrl.apply(raw),
    getTheme: () => themeCtrl.get(),
    moodState: () => ({ annoy: +S.annoy.toFixed(2), grumpy: +S.grumpy.toFixed(2), strike: +S.strikeAmt.toFixed(2), dir: S.strikeDir }),
    hitVersion: 0,
  };
  api.debug = { state: () => ({ annoy: +S.annoy.toFixed(2), grumpy: +S.grumpy.toFixed(2), strike: +S.strikeAmt.toFixed(2), chomp: +S.chomp.toFixed(2) }) };
  api.hit = computeHit();
  return api;
}
