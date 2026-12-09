// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 皮肤「帽兜娃娃」（Hoodie Doll）：严格对照洛克王国世界官方 3D「帽兜娃娃」七视角模型精修（3D 赛璐珞矢量着色）。
 * 特征：镜头平视俯仰补偿、贴头薄冠白色尖背兔兜帽（顶侧嵌双深红椭圆斑，正视仅微露红弧、侧后呈饱满红斑）、
 * 饱满超长下垂圆桨兔耳（宽白滚边内嵌浅天蓝耳窝）、宽平柔和方圆萌脸、
 * 分片立体天蓝斜刘海与饱满水滴状双侧大鬓角、高位天蓝小豆眉、紧凑宽距大眼与细巧微笑嘴、
 * 圆胖白连体衣配柔和锥形短袖手、全局鼠标指针实时转头跟随与配套键鼠。
 * 与小黑（live3d-cat.js）、迪莫（live3d-dimo.js）等角色完全独立。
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

/* ---------- 帽兜娃娃专属自适应键鼠配色 ---------- */
const KEY = 0xfafcff;
const KEY_MOD = 0xdce9fb;
const KEY_RET = 0x5ea0eb;
const KEY_ACCENT = 0xc82830;
const KEY_SPACE = 0xffffff;
const KEY_HIT = 0xffc8b8;
const BOARD = 0x465d8a;
const BOARD_DECK = 0xa9c8f2;
const MOUSE_RIM = 0x465d8a;

const UNIT = 0.188;
const Z0 = 0.26;
const DESK_DX = 0.28;
const KEY_TOP = 0.12;
const DOLL_SCALE = 1.06;
const DOLL_Z = -0.14;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const sPow = (x, e) => Math.sign(x) * Math.pow(Math.abs(x), e);
function damp(v, vel, target, freq, dt) {
  const f = 1 + 2 * dt * freq;
  const oo = freq * freq;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const inv = 1 / (f + hhoo);
  return [(f * v + dt * vel + hhoo * target) * inv, (vel + hoo * (target - v)) * inv];
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const rimMat = (color, side = THREE.BackSide) => new THREE.MeshBasicMaterial({ color, side, depthWrite: false });
const srgbMat = (hex) => new THREE.MeshBasicMaterial({ color: hex });

const DOLL = {
  WHITE: 0xfafcff,
  WHITE_SHADE: 0xdfe6f2,
  SKIN: 0xffe9dc,
  SKIN_SHADE: 0xe3b19b,
  HAIR: 0x5da2f0,
  HAIR_SHADE: 0x3b74c7,
  HAIR_HI: 0x82c2ff,
  EAR_INNER: 0xa9c8f2,
  OUTLINE: 0x3e475c,
  HAIR_OUTLINE: 0x2c4e8a,
};

const DOLL_VERT = `
varying vec3 vPos;
varying vec3 vN;
varying vec3 vView;
varying vec2 vSurfUv;
void main() {
  vPos = position;
  vSurfUv = uv;
  vN = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

// 全模式统一在 sRGB 空间完成赛璐珞混合，末尾一次性 pow(col, 2.2) + colorspace_fragment 输出
const DOLL_FRAG = `
uniform vec3 cBase;
uniform vec3 cShade;
uniform vec3 cHi;
uniform vec2 uLook;
uniform float uLid;
uniform float uAngry;
uniform float uHappy;
uniform float uSqueeze;
uniform float uPet;
uniform float uGrumpy;
uniform float uOpen;
uniform float uWide;
uniform float uFrown;
uniform float uTongue;
uniform float uTongueX;
uniform vec3 uHeadOff;
uniform float uHairMode;
varying vec3 vPos;
varying vec3 vN;
varying vec3 vView;
varying vec2 vSurfUv;

float aa(float d) { float w = fwidth(d) + 1e-4; return smoothstep(-w, w, d); }
float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }

void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(vView);
  if (dot(n, v) < 0.0) n = -n;
  float l = clamp(dot(n, normalize(vec3(-0.34, 0.74, 0.58))) * 0.5 + 0.5, 0.0, 1.0);
  float lit = smoothstep(0.30, 0.62, l);
  vec3 col = mix(cShade, cBase, lit);

#ifdef MODE_DOLL_HOOD
  {
    // 兜帽开口内折厚度阴影 + 白帽/蓝发交界精致暗灰描边阴影线
    float rimFold = smoothstep(0.310, 0.215, vSurfUv.y);
    col = mix(col, vec3(0.76, 0.80, 0.89), rimFold * 0.64);
    float upperRim = smoothstep(-0.22, 0.08, vPos.y);
    float innerCrease = smoothstep(0.245, 0.165, vSurfUv.y) * upperRim;
    float rimLine = exp(-pow((vSurfUv.y - 0.244) / 0.017, 2.0)) * upperRim;
    col = mix(col, vec3(0.32, 0.38, 0.51), clamp(rimLine * 0.78 + innerCrease * 0.65, 0.0, 0.88));

    // 两枚深红椭圆形兔眼斑位于上侧拱弧：正视贴近上缘微露利落红弧，3/4 与侧视呈饱满红斑，正背不露出
    vec2 sp = vec2((abs(vPos.x) - 0.285) / 0.055, (vPos.z - 0.005) / 0.092);
    float topMask = step(0.28, vPos.y);
    float dSpot = (1.0 - length(sp)) * 0.28;
    float spotMask = aa(dSpot) * topMask;
    float spotBorder = aa(dSpot + 0.015) * (1.0 - aa(dSpot)) * topMask;
    vec3 redCol = mix(vec3(0.56, 0.08, 0.11), vec3(0.76, 0.13, 0.16), lit);
    col = mix(col, vec3(0.30, 0.18, 0.22), spotBorder * 0.55);
    col = mix(col, redCol, spotMask);
  }
#endif

#ifdef MODE_DOLL_EAR
  {
    // 宽白滚边 + 饱满浅天蓝内耳窝（对照图 1/3/6/7）
    float du = abs(fract(vSurfUv.x - 0.75 + 0.5) - 0.5);
    float dv = (vSurfUv.y - 0.54) / 0.31;
    float rIn = length(vec2(du / 0.135, dv));
    float dFill = (1.0 - rIn) * 0.14;
    float inFill = aa(dFill);
    float inBorder = aa(dFill + 0.010) * (1.0 - inFill);
    vec3 earBlue = mix(vec3(0.54, 0.69, 0.89), cHi, lit);
    col = mix(col, vec3(0.33, 0.40, 0.54), inBorder * 0.86);
    col = mix(col, earBlue, inFill);
  }
#endif

#ifdef MODE_HAIR
  {
    vec3 hp = vPos + uHeadOff;
    float topGlow = smoothstep(0.32, 0.84, l);
    col = mix(col, cHi, topGlow * 0.24);

    // 1. 白兜帽开口在蓝发冠与两侧投下的浓郁弧形深蓝阴影（覆及顶发、斜刘海与鬓角上段）
    float rArch = length(vec2(hp.x / 0.445, (hp.y - 0.03) / 0.425));
    float upperMask = smoothstep(-0.08, 0.24, hp.y);
    float hoodAO = smoothstep(0.68, 0.99, rArch) * upperMask;
    float hoodRimDark = smoothstep(0.85, 1.01, rArch) * smoothstep(0.04, 0.28, hp.y);
    col = mix(col, vec3(0.20, 0.42, 0.77), hoodAO * 0.68);
    col = mix(col, vec3(0.14, 0.30, 0.60), hoodRimDark * 0.48);

    if (uHairMode < 0.5) {
      // 顶发帽：三条顺势斜向发缕分缝阴影槽 + 柔和发丝纹理线
      float dC1 = abs((hp.x + 0.23) + (hp.y - 0.35) * 0.42);
      float dC2 = abs((hp.y - 0.36) + (hp.x + 0.08) * 0.72 - 0.14 * (hp.x + 0.08) * (hp.x + 0.08));
      float dC3 = abs((hp.y - 0.32) + (hp.x - 0.14) * 0.78 - 0.14 * (hp.x - 0.14) * (hp.x - 0.14));
      float m1 = smoothstep(-0.36, -0.22, hp.x) * smoothstep(-0.08, -0.18, hp.x);
      float m2 = smoothstep(-0.24, -0.10, hp.x) * smoothstep(0.14, 0.02, hp.x);
      float m3 = smoothstep(-0.04, 0.08, hp.x) * smoothstep(0.36, 0.22, hp.x);
      float valley = max(max(smoothstep(0.055, 0.0, dC1) * m1, smoothstep(0.060, 0.0, dC2) * m2), smoothstep(0.060, 0.0, dC3) * m3);
      float groove = max(max(smoothstep(0.015, 0.002, dC1) * m1, smoothstep(0.015, 0.002, dC2) * m2), smoothstep(0.015, 0.002, dC3) * m3);
      float zFront = smoothstep(0.20, 0.34, hp.z);
      col = mix(col, cShade, valley * 0.42 * zFront);
      col = mix(col, vec3(0.17, 0.35, 0.66), groove * 0.64 * zFront);
    } else if (uHairMode < 1.5) {
      // 立体斜刘海花瓣：沿发片侧缘与下缘做立体叠压暗面 + 丝滑纵向发丝高光纹理
      float crossEdge = abs(cos(vSurfUv.x * 6.2831853));
      float tipShade = smoothstep(0.72, 1.0, vSurfUv.y);
      float bevel = smoothstep(0.46, 0.96, crossEdge) * 0.44 + tipShade * 0.22;
      col = mix(col, vec3(0.22, 0.43, 0.78), bevel);
      float fiber = (0.5 + 0.5 * sin(vSurfUv.x * 18.85 + vSurfUv.y * 1.4)) * smoothstep(0.10, 0.38, vSurfUv.y) * smoothstep(0.95, 0.55, vSurfUv.y);
      float sheen = smoothstep(0.58, 0.08, crossEdge) * smoothstep(0.20, 0.52, vSurfUv.y) * smoothstep(0.92, 0.55, vSurfUv.y);
      col = mix(col, cHi, (fiber * 0.14 + sheen * 0.20) * (1.0 - hoodAO * 0.7));
    } else {
      // 双侧水滴大鬓角：发根帽下深荫 + 圆柱立体侧暗面 + 正面丝滑蓝发高光带
      float rootShadow = smoothstep(0.32, 0.0, vSurfUv.y) * 0.48;
      float crossEdge = abs(cos(vSurfUv.x * 6.2831853));
      float sideBevel = smoothstep(0.48, 0.96, crossEdge) * 0.38;
      col = mix(col, vec3(0.21, 0.42, 0.76), clamp(rootShadow + sideBevel, 0.0, 0.72));
      float sheen = smoothstep(0.55, 0.05, crossEdge) * smoothstep(0.18, 0.48, vSurfUv.y) * smoothstep(0.92, 0.52, vSurfUv.y);
      col = mix(col, cHi, sheen * 0.22);
    }
  }
#endif

#ifdef MODE_DOLL_FACE
  {
    // 圆润团子脸立体柔焦粉荫：下巴与两侧脸颊边缘柔和体积过渡，额心微带柔光（对照官方正视图）
    float jawShade = smoothstep(-0.22, -0.375, vPos.y) * 0.68 + smoothstep(0.36, 0.445, abs(vPos.x)) * 0.28;
    col = mix(cBase, cShade, clamp(jawShade, 0.0, 0.76));
    float foreGlow = smoothstep(0.02, 0.30, vPos.y) * (1.0 - smoothstep(0.0, 0.32, abs(vPos.x))) * 0.14;
    col = mix(col, vec3(1.0, 0.95, 0.91), foreGlow);

    vec2 f = vec2(vPos.x / 0.432, (vPos.y - 0.018) / 0.398);
    float frontMask = smoothstep(0.10, 0.20, vPos.z);

    // 额头下方刘海轻柔投射阴影
    float yBangLine = f.x < -0.52
      ? mix(0.66, 0.12, clamp((-0.52 - f.x) / 0.48, 0.0, 1.0))
      : mix(0.66, 0.30, clamp((f.x + 0.52) / 1.48, 0.0, 1.0));
    float bangCast = smoothstep(yBangLine - 0.14, yBangLine + 0.03, f.y) * frontMask * 0.32;
    col = mix(col, cShade, bangCast);

    // 1. 天蓝娇俏竖椭圆小豆眉（微斜八字、位置更高留出清澈高额头）
    float browY = 0.255 + uPet * 0.030 - uGrumpy * 0.040;
    float browSide = f.x >= 0.0 ? 1.0 : -1.0;
    vec2 bp = vec2((abs(f.x) - 0.345) / 0.045, (f.y - browY) / 0.060);
    float bpSlant = bp.y + (0.14 - uGrumpy * 0.34) * browSide * bp.x;
    float dBrow = (1.0 - length(vec2(bp.x, bpSlant))) * 0.055;
    float browFill = aa(dBrow) * frontMask;
    float browRim = aa(dBrow + 0.012) * (1.0 - browFill) * frontMask;
    col = mix(col, vec3(0.22, 0.38, 0.68), browRim);
    col = mix(col, vec3(0.54, 0.80, 1.00), browFill);

    // 2. 深邃水灵亮瞳（f = (±0.565, -0.225)，上70%深邃靛蓝+高光亮瞳、下30%钴蓝+天蓝月牙弯弧）
    float eyeSide = f.x >= 0.0 ? 1.0 : -1.0;
    vec2 ep = (f - vec2(eyeSide * 0.565, -0.225)) / vec2(0.128, 0.168);
    float squircle = pow(pow(abs(ep.x), 2.55) + pow(abs(ep.y), 2.55), 1.0 / 2.55);
    float dEye = (1.0 - squircle) * 0.14;
    float angryCut = (mix(1.25, 0.62, uAngry) + 0.30 * uAngry * eyeSide * ep.x - ep.y) * 0.16;
    float lidCut = (mix(1.16, -0.96, uLid) - 0.14 * ep.x * ep.x * uLid - ep.y) * 0.16;
    float eyeShape = min(min(dEye, angryCut), lidCut);

    float useArc = clamp(max(step(0.72, uLid), max(step(0.50, uHappy), step(0.40, uSqueeze))), 0.0, 1.0);
    if (useArc > 0.5) {
      float line = mix(-0.14 + 0.44 * ep.x * ep.x, 0.24 - 0.62 * ep.x * ep.x, clamp(uHappy, 0.0, 1.0));
      float dArc = (0.17 - abs(ep.y - line)) * 0.14;
      vec2 q = vec2(eyeSide * ep.x, ep.y);
      float dSq = (0.15 - min(seg(q, vec2(0.42, 0.32), vec2(-0.30, 0.0)), seg(q, vec2(-0.30, 0.0), vec2(0.42, -0.32)))) * 0.14;
      float dFinalArc = min(mix(dArc, dSq, clamp(uSqueeze, 0.0, 1.0)), (0.78 - abs(ep.x)) * 0.25);
      float arcAlpha = aa(dFinalArc) * frontMask * step(abs(ep.x), 0.95) * step(abs(ep.y), 0.85);
      col = mix(col, vec3(0.18, 0.22, 0.42), arcAlpha);
    } else {
      float eyeAlpha = aa(eyeShape) * frontMask;
      vec2 lookOff = clamp(uLook * 0.14, vec2(-0.18), vec2(0.18));
      vec2 lp = ep - lookOff;
      vec3 upperNavy = mix(vec3(0.135, 0.165, 0.505), vec3(0.105, 0.125, 0.420), smoothstep(-0.25, 0.35, lp.y));
      vec3 irisCol = mix(upperNavy, vec3(0.245, 0.430, 0.905), smoothstep(-0.28, -0.44, lp.y));
      float dCrescent = (1.0 - length((lp - vec2(0.0, -0.64)) * vec2(1.22, 2.50))) * 0.20;
      irisCol = mix(irisCol, vec3(0.460, 0.700, 1.000), aa(dCrescent) * 0.92);

      // 眼内侧中上深蓝区内一枚清透纯白高光亮斑
      float g1 = (1.0 - length((lp - vec2(-0.34 * eyeSide, 0.14)) / 0.205)) * 0.25;
      irisCol = mix(irisCol, vec3(1.0), aa(g1));

      // 内上角柔和暖棕粉双眼皮微折痕
      vec2 cp = vec2(eyeSide * ep.x, ep.y);
      float dCrease = (0.064 - seg(cp, vec2(-0.92, 0.84), vec2(-0.76, 1.04))) * 0.15;
      float creaseAlpha = aa(dCrease) * (1.0 - eyeAlpha) * frontMask * (1.0 - smoothstep(0.35, 0.75, uAngry));
      col = mix(col, vec3(0.765, 0.525, 0.445), creaseAlpha * 0.62);
      col = mix(col, irisCol, eyeAlpha);
    }

    // 3. 眼下粉嫩圆团腮红 + 三道柔和近竖斜纹
    vec2 blp = (f - vec2(eyeSide * 0.615, -0.485)) / vec2(0.142, 0.098);
    float dBlush = 1.0 - length(blp);
    float blushSoft = smoothstep(-0.05, 0.62, dBlush) * frontMask;
    float h1 = 0.042 - abs((blp.x + 0.32) * 0.94 - blp.y * 0.22);
    float h2 = 0.042 - abs(blp.x * 0.94 - blp.y * 0.22);
    float h3 = 0.042 - abs((blp.x - 0.32) * 0.94 - blp.y * 0.22);
    float hatch = aa(max(h1, max(h2, h3))) * smoothstep(0.18, 0.45, dBlush) * smoothstep(0.55, 0.16, abs(blp.y));
    vec3 blushCol = mix(vec3(0.975, 0.655, 0.555), vec3(0.915, 0.505, 0.410), hatch * 0.75);
    col = mix(col, blushCol, blushSoft * 0.80);

    // 4. 正中甜美圆弧小笑嘴 ◡
    vec2 mp = (f - vec2(0.0, -0.49)) / vec2(0.106 * max(uWide, 0.35), 0.088);
    float ax = abs(mp.x);
    float o = clamp(uOpen, 0.0, 1.0);
    float span = 0.66;
    float smileL = -0.10 + 0.38 * (ax / span) * (ax / span);
    float frownL = 0.18 + 0.22 * cos(3.14159 * clamp(ax / span, 0.0, 1.0));
    float mLine = mix(smileL, frownL, clamp(uFrown, 0.0, 1.0));
    float mHalfW = mix(0.32, 0.48, o);
    float mDepth = 0.90 * o;
    float mBot = mLine - mDepth * sqrt(max(0.0, 1.0 - (ax / mHalfW) * (ax / mHalfW)));
    float dMLine = (0.102 - abs(mp.y - mLine)) * 0.15;
    dMLine = min(dMLine, (span - ax) * 0.24);
    float mInk = aa(dMLine) * frontMask;
    float openMask = smoothstep(0.02, 0.12, o);
    float dMCav = min(min(mLine - mp.y, mp.y - mBot), (mHalfW - ax) * 2.0) * 0.12;
    float cavAlpha = aa(dMCav) * openMask * frontMask;
    float dTongue = (1.0 - length((mp - vec2(0.0, mLine - mDepth * 0.85)) / vec2(mHalfW * 0.72, max(0.05, mDepth * 0.46)))) * 0.12;
    vec3 mouthCol = mix(vec3(0.55, 0.14, 0.24), vec3(0.92, 0.48, 0.52), aa(dTongue));
    col = mix(col, mouthCol, cavAlpha);
    col = mix(col, vec3(0.320, 0.165, 0.175), mInk);
    float tl = smoothstep(0.05, 0.25, uTongue) * (1.0 - openMask);
    float dTip = (1.0 - length((mp - vec2(uTongueX * 0.42, -0.02 - 0.18 * uTongue)) / vec2(0.20, 0.26 * max(0.2, uTongue)))) * 0.12;
    col = mix(col, vec3(0.92, 0.48, 0.52), aa(dTip) * tl * (1.0 - mInk) * frontMask);
  }
#endif

  col = pow(max(col, vec3(0.0)), vec3(2.2));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

function dollMat(mode, baseHex, shadeHex, hiHex = 0xffffff, defs = {}) {
  const defines = { ...defs };
  if (mode !== "PLAIN") defines[`MODE_${mode}`] = "";
  const srgbColor = (hex) => {
    const c = new THREE.Color();
    c.setHex(hex, THREE.NoColorSpace);
    return c;
  };
  return new THREE.ShaderMaterial({
    vertexShader: DOLL_VERT,
    fragmentShader: DOLL_FRAG,
    defines,
    side: defs.DOUBLE_SIDE ? THREE.DoubleSide : THREE.FrontSide,
    uniforms: {
      cBase: { value: srgbColor(baseHex) },
      cShade: { value: srgbColor(shadeHex) },
      cHi: { value: srgbColor(hiHex) },
      uLook: { value: new THREE.Vector2(0, 0) },
      uLid: { value: 0 },
      uAngry: { value: 0 },
      uHappy: { value: 0 },
      uSqueeze: { value: 0 },
      uPet: { value: 0 },
      uGrumpy: { value: 0 },
      uOpen: { value: 0 },
      uWide: { value: 1 },
      uFrown: { value: 0 },
      uTongue: { value: 0 },
      uTongueX: { value: 0 },
      uHeadOff: { value: new THREE.Vector3(0, 0, 0) },
      uHairMode: { value: 0 },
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
    if (item.bunny) {
      g.save();
      g.translate(ox + 64, oy + 68);
      g.fillStyle = "#eef5ff";
      g.strokeStyle = "#465d8a";
      g.lineWidth = 4.5;
      g.beginPath();
      g.ellipse(-22, 8, 9, 22, 0.25, 0, Math.PI * 2);
      g.ellipse(22, 8, 9, 22, -0.25, 0, Math.PI * 2);
      g.fill(); g.stroke();
      g.beginPath();
      g.arc(0, 0, 22, 0, Math.PI * 2);
      g.fill(); g.stroke();
      g.fillStyle = "#c0242c";
      g.beginPath(); g.arc(-10, -10, 4.2, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.arc(10, -10, 4.2, 0, Math.PI * 2); g.fill();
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

function offsetOutlineGeo(srcGeo, thickness = 0.013) {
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

// 共享立体重建助手：生成饱满凸叶形发绺 / 水滴侧鬓（端头闭合无锯齿）
function makeSculptedHairClump(curvePts, wideFn, thickFn, centerPt = V(0, 0.02, 0.04)) {
  const curve = new THREE.CatmullRomCurve3(curvePts);
  const wVec = V(0, 0, 0), nVec = V(0, 0, 0), nOut = V(0, 0, 0);
  return surface(18, 22, (u, v, p) => {
    const a = u * Math.PI * 2;
    const pt = curve.getPoint(v);
    const tan = curve.getTangent(v);
    nOut.copy(pt).sub(centerPt).normalize();
    wVec.crossVectors(tan, nOut).normalize();
    if (wVec.lengthSq() < 1e-6) wVec.set(1, 0, 0);
    nVec.crossVectors(wVec, tan).normalize();
    const rootCap = v < 0.14 ? Math.sin((v / 0.14) * Math.PI * 0.5) : 1;
    const tipCap = v > 0.85 ? Math.sqrt(Math.max(0, 1 - Math.pow((v - 0.85) / 0.15, 2))) : 1;
    const cap = rootCap * tipCap;
    const wide = wideFn(v) * cap;
    const thick = thickFn(v) * cap;
    p.copy(pt).addScaledVector(wVec, Math.cos(a) * wide).addScaledVector(nVec, Math.sin(a) * thick);
  }, true);
}

function makeTube(mat, seg = 14, sides = 12, cap = 4) {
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
  path.getTangent(0, tubeT);
  tubeN.copy(Math.abs(tubeT.x) < 0.9 ? AXIS_X : AXIS_Z).addScaledVector(tubeT, -tubeT.x).normalize();
  let n = 0, endR = 0, capA = 0;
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

const DOLL_GEO = {
  SHOULDER: { L: V(-0.24, 0.60, 0.05), R: V(0.24, 0.60, 0.05) },
  REST: { L: V(-0.50, 0.40, 0.10), R: V(0.50, 0.40, 0.10) },
  HOVER: { L: V(-0.42, 0.50, 0.28), R: V(0.42, 0.50, 0.28) },
};

const RISE = 55;
const FALL = 92;
const STRIKE = RISE + FALL;

const MOUTH_ACTS = {
  smile: { dur: 900, f: (u, b) => ({ open: 0.18 * b, wide: 1 + 0.22 * b }) },
  grin: { dur: 650, f: (u, b) => ({ open: 0.48 * b, wide: 1 + 0.20 * b }) },
  hum: { dur: 260, f: (u, b) => ({ open: 0.24 * b }) },
  lick: { dur: 900, f: (u, b) => ({ tongue: 0.76 * b, tongueX: mix(-0.36, 0.36, smooth(0.22, 0.78, u)), wide: 1 + 0.08 * b }) },
  chatter: { dur: 900, f: (u, b) => ({ open: 0.26 * Math.abs(Math.sin(u * Math.PI * 3)) * b }) },
  pout: { dur: 1200, f: (u, b) => ({ wide: 1 - 0.28 * b }) },
  yawn: { dur: 2200, f: (u, b) => ({ open: b * b, wide: 1 - 0.24 * b, squint: b, squeeze: b > 0.35 ? 1 : 0 }) },
  mumble: { dur: 1100, f: (u, b) => ({ open: 0.1 * Math.abs(Math.sin(u * Math.PI * 4)) * b }) },
};

function createMouthMood() {
  let act = null, start = 0, next = performance.now() + 3200 + Math.random() * 3200, keyTimes = [], wasAsleep = false;
  const play = (kind, t) => { act = kind; start = t; };
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  return {
    act(kind, t) { if (MOUTH_ACTS[kind]) play(kind, t); },
    onKey(label, t) {
      keyTimes.push(t);
      while (keyTimes.length && t - keyTimes[0] > 1000) keyTimes.shift();
      if (act && act !== "pout") return;
      if (label === "ret") play("grin", t);
      else if (keyTimes.length >= 8) play("pout", t);
      else if (Math.random() < 0.08) play("hum", t);
    },
    update(t, ctx) {
      if (wasAsleep && !ctx.asleep) play("yawn", t);
      wasAsleep = ctx.asleep;
      if (!act && t > next && !ctx.busy) {
        if (ctx.asleep) play("mumble", t);
        else if (ctx.drowsy || ctx.idleMs > 24000) play(Math.random() < 0.55 ? "yawn" : "pout", t);
        else play(pick(["smile", "pout", "chatter", "lick"]), t);
      }
      const out = { open: 0, wide: 1, tongue: 0, tongueX: 0, squint: 0, squeeze: 0 };
      if (act) {
        const def = MOUTH_ACTS[act], u = (t - start) / def.dur;
        if (u >= 1) {
          act = null;
          next = t + (ctx.asleep ? 6000 + Math.random() * 7000 : 4000 + Math.random() * 7000);
        } else {
          const b = smooth(0, 0.25, u) * (1 - smooth(0.7, 1, u));
          Object.assign(out, def.f(u, b));
        }
      }
      return out;
    },
  };
}

export function createDollLive(canvas) {
  const { SHOULDER, REST, HOVER } = DOLL_GEO;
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
      preserveDrawingBuffer: true,
      powerPreference: initialTier === "low" ? "low-power" : "default",
    });
  } catch (err) {
    console.warn("live3d doll unavailable", err);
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
  const TUBE_OPT = initialTier === "low" ? { seg: 12, sides: 10, cap: 4 } : { seg: 16, sides: 12, cap: 5 };
  const SURF_SEG = initialTier === "low" ? [32, 24] : [44, 32];
  const makeDollTube = (mat, seg = TUBE_OPT.seg) => makeTube(mat, seg, TUBE_OPT.sides, TUBE_OPT.cap);

  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(maxDpr, window.devicePixelRatio || 1));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(31, 1, 0.1, 60);
  camera.position.set(0, 4.55, 8.1);
  camera.lookAt(0, 1.32, 0);

  /* ---------- 纯白兜帽 / 天蓝发 / 深红点机械键盘 & 鼠标 ---------- */
  const keyList = [];
  const board = new THREE.Group();
  scene.add(board);
  const unitGeo = roundedSlab(UNIT - 0.028, UNIT - 0.028, 0.04, 0.09);
  const modLabels = new Set(["tab", "caps", "shift", "ctrl", "alt", "cmd", "del"]);
  const keySpecs = [];

  ROWS.forEach((row, r) => {
    const units = row.reduce((sum, [, w]) => sum + w, 0);
    let cursor = -units / 2;
    row.forEach(([label, w]) => {
      const kw = w * UNIT;
      const x = DESK_DX - (cursor + w / 2) * UNIT;
      const z = Z0 + (ROWS.length - 1 - r + 0.5) * UNIT;
      const hex = label === "esc" || label === "`" ? KEY_ACCENT : label === "ret" ? KEY_RET : label === "space" ? KEY_SPACE : modLabels.has(label) ? KEY_MOD : KEY;
      const legendCol = label === "esc" || label === "`" || label === "ret" ? "#ffffff" : "#2f4772";
      keySpecs.push({
        label,
        x,
        z,
        w: kw / UNIT,
        baseColor: new THREE.Color(hex),
        text: SHOW[label] ?? label.toUpperCase(),
        color: legendCol,
        bunny: label === "space",
        faceW: Math.min(kw - 0.036, UNIT - 0.036) * 0.72,
        faceD: (UNIT - 0.036) * 0.72,
      });
      cursor += w;
    });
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
  const boardBase = new THREE.Mesh(roundedSlab(boardW, boardD, 0.14, 0.07), srgbMat(BOARD));
  boardBase.position.set(DESK_DX, 0, Z0 + 2.5 * UNIT);
  const boardDeck = new THREE.Mesh(roundedSlab(boardW - 0.14, boardD - 0.14, 0.09, 0.015), srgbMat(BOARD_DECK));
  boardDeck.position.set(DESK_DX, 0.062, Z0 + 2.5 * UNIT);
  board.add(boardBase, boardDeck);

  const MOUSE_AT = V(DESK_DX - boardW / 2 - 0.35, 0, Z0 + 1.50 * UNIT);
  const mouseRig = createDesignerMouse3D({
    at: MOUSE_AT,
    rim: MOUSE_RIM,
    skirt: "#9dc0ef",
    palm: "#e6f0fc",
    button: "#ffffff",
    seam: "#5d74a3",
    ao: "#a9c4e8",
    bezel: "#465d8a",
    channel: "#2c3d61",
    wheel: KEY_ACCENT,
    wheelRing: "#961820",
    hit: KEY_HIT,
    emblem: "doll",
  });
  const mouse = mouseRig.group;
  const wheel = mouseRig.wheel;
  scene.add(mouse);

  /* ---------- 官方 3D 帽兜娃娃本体 ---------- */
  const doll = new THREE.Group();
  doll.position.set(0, 0, DOLL_Z);
  doll.scale.setScalar(DOLL_SCALE);
  scene.add(doll);

  const rig = new THREE.Group();
  doll.add(rig);

  const whiteMat = dollMat("PLAIN", DOLL.WHITE, DOLL.WHITE_SHADE);
  const hoodMat = dollMat("DOLL_HOOD", DOLL.WHITE, DOLL.WHITE_SHADE);
  const earMat = dollMat("DOLL_EAR", DOLL.WHITE, DOLL.WHITE_SHADE, DOLL.EAR_INNER);
  const faceMat = dollMat("DOLL_FACE", DOLL.SKIN, DOLL.SKIN_SHADE);
  const hairMat = dollMat("HAIR", DOLL.HAIR, DOLL.HAIR_SHADE, DOLL.HAIR_HI);

  const armBodyMat = whiteMat.clone();
  armBodyMat.stencilWrite = true;
  armBodyMat.stencilRef = 1;
  armBodyMat.stencilFunc = THREE.AlwaysStencilFunc;
  armBodyMat.stencilZPass = THREE.ReplaceStencilOp;
  const armRimMat = new THREE.MeshBasicMaterial({
    color: DOLL.OUTLINE,
    side: THREE.BackSide,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
  });

  function outlined(mesh, thickness = 0.013, color = DOLL.OUTLINE) {
    const o = new THREE.Mesh(offsetOutlineGeo(mesh.geometry, thickness), rimMat(color));
    mesh.add(o);
    return mesh;
  }

  function stencilPart(group, mat, ref, geo, thickness = 0.013, renderBase = 0, pos = null, scale = null, outlineCol = DOLL.OUTLINE) {
    const sm = mat.clone();
    sm.stencilWrite = true;
    sm.stencilRef = ref;
    sm.stencilFunc = THREE.AlwaysStencilFunc;
    sm.stencilZPass = THREE.ReplaceStencilOp;
    const mesh = new THREE.Mesh(geo, sm);
    mesh.renderOrder = renderBase + 1;
    const om = new THREE.MeshBasicMaterial({
      color: outlineCol,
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

  /* 1. 圆胖白连体衣躯干 + 宽平滑领圈 + 矮胖锥脚 + 圆蓬兔尾 */
  const bodyPivot = new THREE.Group();
  rig.add(bodyPivot);

  const torsoGeo = surface(SURF_SEG[0], SURF_SEG[1], (u, v, p) => {
    const a = u * Math.PI * 2;
    const ca = Math.cos(a), sa = -Math.sin(a);
    const lat = mix(-0.499 * Math.PI, 0.499 * Math.PI, v);
    const y = 0.485 + Math.sin(lat) * 0.315; // y ∈ [0.17, 0.80]
    const s = Math.cos(lat);
    const pear = 1.0 + 0.12 * (1 - smooth(0.32, 0.84, v));
    p.set(ca * 0.36 * s * pear, y, sa * 0.34 * s * pear);
  });
  const bodyParts = stencilPart(bodyPivot, whiteMat, 1, torsoGeo, 0.013, 0);
  const torsoMesh = bodyParts.mesh;

  // 内收领座承接兜帽下缘与躯干（避免下巴下方出现双层白领圈）
  const collarGeo = new THREE.SphereGeometry(0.34, 22, 12);
  collarGeo.scale(0.82, 0.20, 0.80);
  stencilPart(bodyPivot, whiteMat, 1, collarGeo, 0.012, 0, V(0, 0.78, 0.01));

  // 短小微微外展白连体脚（y ∈ [0, 0.24]）
  const footGeo = surface(18, 12, (u, v, p) => {
    const a = u * Math.PI * 2;
    const cap = v > 0.85 ? Math.sqrt(Math.max(0, 1 - Math.pow((v - 0.85) / 0.15, 2))) : 1;
    const rad = mix(0.115, 0.036, Math.pow(v, 0.72)) * cap;
    const y = mix(0.10, -0.14, v);
    p.set(Math.cos(a) * rad, y, -Math.sin(a) * rad * 1.12 + v * 0.03);
  });
  const feetGroup = new THREE.Group();
  bodyPivot.add(feetGroup);
  const feet = [-1, 1].map((s) => {
    const f = stencilPart(feetGroup, whiteMat, 1, footGeo, 0.012, 0, V(s * 0.165, 0.14, 0.02));
    f.mesh.rotation.z = s * 0.18;
    f.out.rotation.z = s * 0.18;
    return { mesh: f.mesh, out: f.out, base: V(s * 0.165, 0.14, 0.02) };
  });

  // 背后圆蓬蓬白兔球尾
  const tailGroup = new THREE.Group();
  tailGroup.position.set(0, 0.34, -0.35);
  bodyPivot.add(tailGroup);
  const tailPivot = new THREE.Group();
  tailGroup.add(tailPivot);
  const tailGeo = new THREE.SphereGeometry(0.185, 18, 14);
  tailGeo.scale(1.04, 1.0, 0.96);
  const tailMesh = outlined(new THREE.Mesh(tailGeo, whiteMat), 0.012);
  tailPivot.add(tailMesh);

  /* 2. 双侧柔和锥形短袖手（硬限长 0.38、末端微锥柔收，绝不拉成蜘蛛腿） */
  const MAX_ARM_LEN = 0.38;
  const paws = { L: null, R: null };
  for (const side of ["L", "R"]) {
    const core = makeDollTube(armBodyMat, TUBE_OPT.seg);
    core.renderOrder = 1;
    const rim = new THREE.Mesh(offsetOutlineGeo(core.geometry, 0.012), armRimMat);
    rim.renderOrder = 2;
    rim.frustumCulled = false;
    rig.add(core, rim);
    paws[side] = {
      side,
      core,
      rim,
      keys: new Set(),
      pos: REST[side].clone(),
      from: REST[side].clone(),
      to: REST[side].clone(),
      tapAt: -1e9,
      landed: false,
      worldX: 0,
      worldZ: 0,
      lx0: 999, ly0: 999, lz0: 999,
      lx1: 999, ly1: 999, lz1: 999,
    };
  }

  const armA = V(0, 0, 0), armMid = V(0, 0, 0), armB = V(0, 0, 0);
  function drawSleeve(paw, shoulderPt, tipPt, shieldAmt = 0) {
    const sSign = paw.side === "L" ? -1 : 1;
    armA.copy(shoulderPt);
    const maxLen = mix(MAX_ARM_LEN, 0.88, shieldAmt);
    const dx = tipPt.x - armA.x, dy = tipPt.y - armA.y, dz = tipPt.z - armA.z;
    const len = Math.hypot(dx, dy, dz);
    if (len > maxLen && len > 1e-5) {
      const k = maxLen / len;
      armB.set(armA.x + dx * k, armA.y + dy * k, armA.z + dz * k);
    } else {
      armB.copy(tipPt);
    }
    armMid.set(
      mix(armA.x, armB.x, 0.45) + sSign * 0.10 * shieldAmt,
      mix(armA.y, armB.y, 0.45) + 0.02 - 0.05 * shieldAmt,
      mix(armA.z, armB.z, 0.45) + 0.18 * shieldAmt + 0.14 * S.shield,
    );
    const qx0 = (armA.x * 500) | 0, qy0 = (armA.y * 500) | 0, qz0 = (armA.z * 500) | 0;
    const qx1 = (armB.x * 500) | 0, qy1 = (armB.y * 500) | 0, qz1 = (armB.z * 500) | 0;
    const qsh = (shieldAmt * 100) | 0;
    if (paw.lx0 !== qx0 || paw.ly0 !== qy0 || paw.lz0 !== qz0 || paw.lx1 !== qx1 || paw.ly1 !== qy1 || paw.lz1 !== qz1 || paw.lsh !== qsh) {
      paw.lx0 = qx0; paw.ly0 = qy0; paw.lz0 = qz0;
      paw.lx1 = qx1; paw.ly1 = qy1; paw.lz1 = qz1;
      paw.lsh = qsh;
      const tipR = mix(0.038, 0.068, shieldAmt);
      const inkWidth = 0.012 + 0.016 * S.shield;
      shapeTube(paw.core, new THREE.CatmullRomCurve3([armA, armMid, armB]), (t) => mix(0.112, tipR, Math.pow(t, 0.85)));
      const srcPos = paw.core.geometry.attributes.position;
      const srcNor = paw.core.geometry.attributes.normal;
      const dstPos = paw.rim.geometry.attributes.position;
      for (let i = 0; i < srcPos.count; i++) {
        dstPos.setXYZ(
          i,
          srcPos.getX(i) + srcNor.getX(i) * inkWidth,
          srcPos.getY(i) + srcNor.getY(i) * inkWidth,
          srcPos.getZ(i) + srcNor.getZ(i) * inkWidth,
        );
      }
      dstPos.needsUpdate = true;
    }
  }

  /* 3. 大头部分：薄边贴头白色尖背兔兜帽 + 饱满长垂宽桨耳 + 方圆宽阔奶杏脸 + 立体分片天蓝刘海大鬓角 */
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.22, 0.04);
  bodyPivot.add(headPivot);

  const head = new THREE.Group();
  headPivot.add(head);

  // 3.1 官方鹅蛋圆拱白兜帽：消除方角（上拱指数 1.04 圆润起顶、下半颊柔和内收汇入下巴帽圈，正视呈圆润鹅蛋形而非方盒）
  const hoodTopCurve = new THREE.SplineCurve([
    new THREE.Vector2(0.05, 0.05),
    new THREE.Vector2(0.20, 0.415),
    new THREE.Vector2(0.335, 0.448),
    new THREE.Vector2(0.265, 0.492),
    new THREE.Vector2(0.030, 0.514),
    new THREE.Vector2(-0.240, 0.462),
    new THREE.Vector2(-0.485, 0.320),
    new THREE.Vector2(-0.635, 0.182),
    new THREE.Vector2(-0.668, 0.148),
  ]);
  const hoodBotCurve = new THREE.SplineCurve([
    new THREE.Vector2(0.05, 0.049),
    new THREE.Vector2(0.14, -0.325),
    new THREE.Vector2(0.295, -0.358),
    new THREE.Vector2(0.270, -0.435),
    new THREE.Vector2(-0.060, -0.422),
    new THREE.Vector2(-0.325, -0.338),
    new THREE.Vector2(-0.475, -0.155),
    new THREE.Vector2(-0.600, 0.065),
    new THREE.Vector2(-0.668, 0.148),
  ]);
  const hoodSideCurve = new THREE.SplineCurve([
    new THREE.Vector2(0.05, 0.001),
    new THREE.Vector2(0.08, 0.425),
    new THREE.Vector2(0.175, 0.478),
    new THREE.Vector2(0.130, 0.548),
    new THREE.Vector2(-0.070, 0.556),
    new THREE.Vector2(-0.275, 0.502),
    new THREE.Vector2(-0.490, 0.268),
    new THREE.Vector2(-0.635, 0.055),
    new THREE.Vector2(-0.668, 0.001),
  ]);
  const hoodGeo = surface(52, 38, (u, v, p) => {
    const a = u * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const ptT = hoodTopCurve.getPoint(v);
    const ptB = hoodBotCurve.getPoint(v);
    const ptS = hoodSideCurve.getPoint(v);
    const yCenter = 0.5 * (ptT.y + ptB.y);
    const ry = 0.5 * (ptT.y - ptB.y);
    const frontArea = 1 - smooth(0.48, 0.78, v);
    const lowerTaper = sa < 0 ? mix(1.0, 0.94, Math.pow(-sa, 1.80) * frontArea) : 1.0;
    const rx = ptS.y * lowerTaper;
    const z = sa >= 0
      ? mix(ptS.x, ptT.x, 1 - Math.pow(1 - sa, 1.75))
      : mix(ptS.x, ptB.x, Math.pow(-sa, 1.35));
    const expX = sa >= 0 ? 1.00 : 0.74;
    const expY = sa >= 0 ? 1.00 : 0.76;
    p.set(sPow(ca, expX) * rx, yCenter + sPow(sa, expY) * ry, z);
  }, true);
  const hoodParts = stencilPart(head, hoodMat, 2, hoodGeo, 0.013, 1);
  const hoodMesh = hoodParts.mesh;

  // 3.2 活体弹性长垂兔耳（耳根饱满外拱、下端宽桨自然微内收呈C形活体弧度；带呼吸开合、自发抖耳立耳、转头弹簧惯性及3D防穿模）
  const EAR_NU = 22, EAR_NV = 24;
  const earWPos = V(0, 0, 0);
  const earObjs = [-1, 1].map((s) => {
    const ear = new THREE.Group();
    ear.position.set(s * 0.445, 0.20, -0.02);
    ear.rotation.set(0.04, s * 0.54, s * 0.04);
    const earGeo = surface(EAR_NU, EAR_NV, (u, v, p) => {
      const a = u * Math.PI * 2;
      const y = mix(0.04, -1.42, v);
      const rootCap = v < 0.14 ? Math.sin((v / 0.14) * Math.PI * 0.5) : 1;
      const tipRound = v > 0.76 ? Math.sqrt(Math.max(0, 1 - Math.pow((v - 0.76) / 0.24, 2))) : 1;
      const cap = rootCap * tipRound;
      const w = mix(0.088, 0.325, smooth(0.0, 0.74, v)) * cap;
      const thick = (0.070 + 0.028 * Math.sin(v * Math.PI)) * cap;
      const archU = Math.min(v, 0.54) / 0.54;
      const inHook = Math.pow(Math.max(0, v - 0.54) / 0.46, 1.45) * 0.085;
      const outArc = 0.015 + 0.285 * Math.sin(archU * Math.PI * 0.5) - inHook;
      const fwdCurve = -0.03 * Math.sin(v * Math.PI) + 0.11 * v * v;
      p.set(s * (outArc + Math.sin(a) * thick), y, fwdCurve + Math.cos(a) * w);
    }, s > 0);
    const parts = stencilPart(ear, earMat, 3, earGeo, 0.013, 2);
    parts.mesh.frustumCulled = false;
    parts.out.frustumCulled = false;
    head.add(ear);
    return { group: ear, mesh: parts.mesh, out: parts.out, s };
  });
  const ears = earObjs.map((o) => o.group);

  function updateSoftEar(earObj, mWeight, waveX, waveZ, perkAmt, twitchAmt, tapPulse, asleepAmt, mouseDown, phase, t) {
    const { group, mesh, out, s } = earObj;
    const pos = mesh.geometry.attributes.position;
    const nor = mesh.geometry.attributes.normal;
    const outPos = out.geometry.attributes.position;
    group.updateMatrixWorld(true);

    const mSlide = mWeight > 0.001 ? Math.sin(t * 0.008) * 0.04 : 0;
    const mPress = mouseDown ? 1 : 0;
    const mx = mouse.position.x, my = mouse.position.y + 0.095, mz = mouse.position.z;
    const targetLocal = V(mx + 0.02, my + 0.165 - mPress * 0.020, mz + 0.05);
    if (mWeight > 0.001) group.worldToLocal(targetLocal);

    let idx = 0;
    for (let j = 0; j <= EAR_NV; j++) {
      const v = j / EAR_NV;
      const yBase = mix(0.04, -1.42, v);
      const rootCap = v < 0.14 ? Math.sin((v / 0.14) * Math.PI * 0.5) : 1;
      const tipRound = v > 0.76 ? Math.sqrt(Math.max(0, 1 - Math.pow((v - 0.76) / 0.24, 2))) : 1;
      const cap = rootCap * tipRound;
      const w = mix(0.088, 0.325, smooth(0.0, 0.74, v)) * cap;
      const thick = (0.070 + 0.028 * Math.sin(v * Math.PI)) * cap;
      const archU = Math.min(v, 0.54) / 0.54;
      const inHook = Math.pow(Math.max(0, v - 0.54) / 0.46, 1.45) * 0.085;

      // 活体软骨张力：中上段随呼吸与立耳张力向外向上拱起，耳尖带延迟行波与弹性内勾
      const midArch = Math.sin(v * Math.PI);
      const flex = Math.pow(v, 1.55);
      const breathOpen = Math.sin(phase - v * 1.3 + s * 0.25) * 0.065;
      const rippleZ = Math.sin(phase * 1.35 - v * 2.6 + s * 0.7) * 0.075 * flex;
      const rippleX = Math.cos(phase * 1.15 - v * 2.2 + s * 0.5) * 0.055 * flex;
      const liveLift = (perkAmt * (0.11 * midArch + 0.14 * flex) + tapPulse * 0.14 * flex) * (1 - asleepAmt * 0.7);
      const liveSpread = (perkAmt * 0.10 * midArch + twitchAmt * (0.12 * midArch + 0.22 * flex) + tapPulse * 0.09 * flex);

      const outArc = 0.015 + 0.285 * Math.sin(archU * Math.PI * 0.5) - inHook;
      const fwdBase = -0.03 * Math.sin(v * Math.PI) + 0.11 * v * v;

      let cx = s * (outArc + liveSpread) + breathOpen * s * (0.45 * midArch + 0.65 * flex) + (waveZ + rippleZ) * flex;
      let cy = yBase + liveLift + Math.max(0, breathOpen) * 0.06 * flex + Math.abs(waveZ) * 0.08 * flex;
      let cz = fwdBase + (waveX + rippleX + perkAmt * 0.08 - tapPulse * 0.12 + asleepAmt * 0.08) * flex;

      // 活体耳尖微翘角度 + 操鼠时中下段柔顺S形弯起轻搭于鼠标上方
      let pitchBend = (0.12 + 0.10 * Math.sin(phase - 1.2) + perkAmt * 0.22 + twitchAmt * 0.28) * smooth(0.48, 1.0, v);
      if (mWeight > 0.001) {
        const bendU = smooth(0.26, 0.96, v);
        const archLift = Math.sin(smooth(0.22, 0.88, v) * Math.PI) * 0.22;
        const goalX = targetLocal.x + (1 - v) * 0.06;
        const goalY = targetLocal.y + archLift + (0.92 - v) * 0.20;
        const goalZ = targetLocal.z - (1 - v) * 0.12 + mSlide * 0.35;
        cx = mix(cx, goalX, mWeight * bendU);
        cy = mix(cy, goalY, mWeight * smooth(0.32, 0.95, v));
        cz = mix(cz, goalZ, mWeight * bendU);
        pitchBend = mix(pitchBend, smooth(0.35, 0.90, v) * 0.68, mWeight);
      }

      const cosP = Math.cos(pitchBend), sinP = Math.sin(pitchBend);
      for (let i = 0; i <= EAR_NU; i++) {
        const u = i / EAR_NU;
        const a = u * Math.PI * 2;
        const localOffX = s * Math.sin(a) * thick;
        const localOffZ = Math.cos(a) * w;
        const px = cx + localOffX * cosP;
        const py = cy + localOffX * (-s * sinP * 0.50) + localOffZ * sinP * 0.32;
        const pz = cz + localOffZ * cosP;
        pos.setXYZ(idx++, px, py, pz);
      }
    }
    pos.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    for (let j = 0; j <= EAR_NV; j++) {
      const i0 = j * (EAR_NU + 1), i1 = i0 + EAR_NU;
      const nx = nor.getX(i0) + nor.getX(i1);
      const ny = nor.getY(i0) + nor.getY(i1);
      const nz = nor.getZ(i0) + nor.getZ(i1);
      const len = Math.hypot(nx, ny, nz) || 1;
      nor.setXYZ(i0, nx / len, ny / len, nz / len);
      nor.setXYZ(i1, nx / len, ny / len, nz / len);
    }
    nor.needsUpdate = true;
    for (let i = 0; i < pos.count; i++) {
      outPos.setXYZ(
        i,
        pos.getX(i) + nor.getX(i) * 0.013,
        pos.getY(i) + nor.getY(i) * 0.013,
        pos.getZ(i) + nor.getZ(i) * 0.013,
      );
    }
    outPos.needsUpdate = true;
  }

  // 3.3 圆润饱满微方圆团子萌脸（上额圆润、下颊饱满顺直、下巴柔平稳承白帽圈）
  const faceGeo = surface(44, 34, (u, v, p) => {
    const a = u * Math.PI * 2;
    const lat = mix(-0.499 * Math.PI, 0.499 * Math.PI, v);
    const cl = Math.cos(lat);
    const nx = cl * Math.cos(a);
    const ny = Math.sin(lat);
    const nz = cl * -Math.sin(a);
    const expX = ny >= 0 ? 0.96 : mix(0.96, 0.64, Math.pow(-ny, 0.75));
    const expY = ny >= 0 ? 0.98 : mix(0.98, 0.64, Math.pow(-ny, 0.75));
    const cheekPuff = ny < 0 ? 1.0 + 0.035 * Math.sin(clamp(-ny, 0, 1) * Math.PI * 0.9) : 1.0 - 0.02 * Math.pow(ny, 1.4);
    p.set(sPow(nx, expX) * 0.432 * cheekPuff, sPow(ny, expY) * 0.398 + 0.018, sPow(nz, 0.84) * 0.392 + 0.055);
  });
  const faceMesh = new THREE.Mesh(faceGeo, faceMat);
  faceMesh.renderOrder = 3;
  head.add(faceMesh);

  // 3.4 圆拱天蓝顶发帽 + 饱满分瓣斜刘海 + 收入帽内抱颊大鬓角（对照官方正视图）
  const hairGroup = new THREE.Group();
  head.add(hairGroup);

  const hairDomeGeo = surface(44, 18, (u, v, p) => {
    const theta = mix(-0.41 * Math.PI, 0.41 * Math.PI, u);
    const st = Math.sin(theta), ct = Math.cos(theta);
    const leftSide = clamp((-0.28 - st) / 0.68, 0, 1);
    const rightSide = clamp((st + 0.28) / 1.24, 0, 1);
    const latBot = st < -0.28
      ? mix(0.29 * Math.PI, 0.02 * Math.PI, Math.pow(leftSide, 1.20))
      : mix(0.29 * Math.PI, 0.04 * Math.PI, Math.pow(rightSide, 1.05));
    const lat = mix(latBot, 0.48 * Math.PI, v);
    const cl = Math.cos(lat);
    const nx = cl * st;
    const ny = Math.sin(lat);
    const nz = cl * ct;
    const sideTaper = 1 - 0.06 * Math.pow(Math.abs(st), 2.2);
    p.set(sPow(nx, 1.00) * 0.464 * sideTaper, sPow(ny, 0.98) * 0.458 + 0.024, sPow(nz, 0.88) * 0.412 + 0.056);
  });
  stencilPart(hairGroup, hairMat, 4, hairDomeGeo, 0.009, 3, null, null, DOLL.HAIR_OUTLINE);

  // 4 片雕塑立体曲面斜刘海（左鬓无缝衔接 + 2片饱满重叠花瓣斜刘海带分片勾边 + 右鬓无缝衔接）
  const bangConfigs = [
    {
      pts: [V(-0.22, 0.40, 0.27), V(-0.34, 0.29, 0.31), V(-0.415, 0.14, 0.26)],
      w: (v) => mix(0.082, 0.032, Math.pow(v, 1.12)),
      t: (v) => mix(0.025, 0.013, Math.pow(v, 1.2)),
      ref: 4, renderBase: 3, outline: 0.0085, outlineCol: DOLL.HAIR_OUTLINE,
    },
    {
      pts: [V(-0.21, 0.42, 0.28), V(-0.07, 0.34, 0.395), V(0.05, 0.265, 0.412)],
      w: (v) => mix(0.105, 0.024, Math.pow(v, 1.30)),
      t: (v) => mix(0.032, 0.012, Math.pow(v, 1.25)),
      ref: 6, renderBase: 7, outline: 0.0065, outlineCol: 0x2b5399,
    },
    {
      pts: [V(-0.01, 0.425, 0.27), V(0.15, 0.33, 0.382), V(0.285, 0.21, 0.348)],
      w: (v) => mix(0.108, 0.022, Math.pow(v, 1.28)),
      t: (v) => mix(0.030, 0.012, Math.pow(v, 1.25)),
      ref: 5, renderBase: 5, outline: 0.0065, outlineCol: 0x2b5399,
    },
    {
      pts: [V(0.22, 0.38, 0.25), V(0.35, 0.27, 0.295), V(0.415, 0.14, 0.25)],
      w: (v) => mix(0.068, 0.028, Math.pow(v, 1.15)),
      t: (v) => mix(0.022, 0.012, Math.pow(v, 1.2)),
      ref: 4, renderBase: 3, outline: 0.0085, outlineCol: DOLL.HAIR_OUTLINE,
    },
  ];
  const bangPivots = bangConfigs.map((cfg) => {
    const root = cfg.pts[0];
    const bp = new THREE.Group();
    bp.position.copy(root);
    hairGroup.add(bp);
    const localPts = cfg.pts.map((pt) => pt.clone().sub(root));
    const localCenter = V(0, 0.02, 0.04).sub(root);
    const parts = stencilPart(bp, hairMat, cfg.ref, makeSculptedHairClump(localPts, cfg.w, cfg.t, localCenter), cfg.outline, cfg.renderBase, null, null, cfg.outlineCol);
    parts.mesh.material.uniforms.uHeadOff.value.copy(root);
    parts.mesh.material.uniforms.uHairMode.value = 1;
    return bp;
  });

  // 2 束抱颊微内收水滴状天蓝大鬓发（发根收入帽兜内缘、顺贴脸颊外轮廓前垂至下巴帽圈前方）
  const sideHairPivots = [-1, 1].map((s) => {
    const sRoot = V(s * 0.405, 0.29, 0.20);
    const sp = new THREE.Group();
    sp.position.copy(sRoot);
    hairGroup.add(sp);
    const localPts = [
      V(0, 0, 0),
      V(s * 0.044, -0.22, 0.075),
      V(s * 0.052, -0.45, 0.095),
      V(s * 0.025, -0.76, 0.065),
    ];
    const sideWide = (v) => (0.048 + 0.024 * Math.sin((Math.min(v, 0.65) / 0.65) * Math.PI)) * (1 - 0.88 * Math.pow(v, 1.65));
    const sideThick = (v) => mix(0.034, 0.011, Math.pow(v, 1.25));
    const localCenter = V(s * 0.20, 0.0, -0.06).sub(sRoot);
    const parts = stencilPart(sp, hairMat, 4, makeSculptedHairClump(localPts, sideWide, sideThick, localCenter), 0.009, 3, null, null, DOLL.HAIR_OUTLINE);
    parts.mesh.material.uniforms.uHeadOff.value.copy(sRoot);
    parts.mesh.material.uniforms.uHairMode.value = 2;
    return sp;
  });

  /* ---------- 状态与交互 ---------- */
  const held = new Set(), heldAt = new Map();
  let lastSpace = "L", mouseNow = false, lastKeyAt = -1e9, lastKeyX = DESK_DX, lastTick = performance.now(), jolt = -1e9;
  const hitColor = new THREE.Color(KEY_HIT);
  const kbReveal = createKeyboardReveal(board, mouse);
  const edgePeek = createEdgePeekController({
    camera,
    petZ: DOLL_Z,
    petScale: DOLL_SCALE,
    basePoke: 0.08,
    liftY: 0.28,
    leanZ: 0.28,
    turnY: 0.26,
    headTurn: 0.30,
    upperGripY: 0.80,
    lowerGripY: 0.52,
    gripInsetUpper: 0.12,
    gripInsetLower: 0.50,
    gripFwdZ: 0.60,
    lowerFwdZ: 0.66,
    waveOutX: 1.18,
    waveY: 1.04,
    waveZ: 0.60,
    maxReach: 0.56,
  });
  const peekPawGoal = V(0, 0, 0);
  const themeCtrl = createThemeController({
    skinId: "doll",
    head,
    boardBase,
    boardDeck,
    wheel,
    keyList,
    capMesh,
    hitColor,
    modLabels,
    accentLabels: new Set(["esc", "`", "ret"]),
    anchor: {
      rx: 0.58,
      topY: 0.54,
      eyeY: -0.01,
      frontZ: 0.44,
      scale: 0.74,
      byType: {
        // 微调皇冠与耳机锚点以自然贴合圆拱白帽兜顶部与双耳外廓
        crown: { topY: 0.558, offsetX: 0.0, offsetZ: 0.02, rotZ: -0.04 },
        headphones: { topY: 0.555, bandRx: 0.595, cupRx: 0.60, cupY: 0.01 },
        halo: { topY: 0.55 },
      },
    },
  });

  // 帽兜娃娃专属冰晶雪花 / 冰蓝薰衣草 Zzz（温柔小精灵气质，严格关闭呼噜鼻泡）
  const ipVfx = createIpVfxController(scene, {
    motif: "frost",
    scale: 1.04,
    bounds: { minX: -1.85, maxX: 1.85, minY: 0.70, maxY: 3.35, minZ: -0.95, maxZ: 1.25 },
    snoreEnabled: false,
    palette: {
      zzzStroke: "#3c5b99",
      zzzTop: "#ffffff",
      zzzMid: "#d9edff",
      zzzBot: "#a4c6ff",
      bubbleTint: "#c4e2ff",
      motifStroke: "#3c5b99",
      motifFillA: "#ffffff",
      motifFillB: "#9bcaff",
    },
  });
  const vfxAnchor = V(0, 0, 0);
  const actGoal = V(0, 0, 0);

  const DOLL_ACTS = ["ear_cuddle", "hood_doze"];
  const S = {
    shiftX: 0,
    shiftZ: 0,
    pokedAt: -1e9, jumpAt: -1e9, spinAt: -1e9, spinDir: 1,
    earAtL: -1e9, earAtR: -1e9, earTiltAt: -1e9, earTiltSide: 1, earMouse: 0,
    tailFlickAt: -1e9, waveAt: -1e9, waveSide: "L", mousePokeUntil: -1e9,
    annoy: 0, grumpy: 0, strikeAmt: 0, strikeUntil: -1e9, strikeStart: -1e9, strikeCooldown: -1e9, strikeDir: 1, huffAt: -1e9, keyBurst: [],
    lastAiCelebrateAt: 0, aiCelebrateUntil: -1e9, aiSecondHopAt: 0, aiNextWaveAt: 0, aiThinkAmt: 0,
    turn: 0, turnV: 0, nod: -0.15, nodV: 0, tilt: 0, tiltV: 0, lid: 0,
    hairX: 0, hairVX: 0, hairY: 0, hairVY: 0,
    earSwingX: 0, earVelX: 0, earSwingZ: 0, earVelZ: 0,
    earPerkL: 0, earPerkVL: 0, earPerkR: 0, earPerkVR: 0,
    autoEarAt: performance.now() + 1800, autoEarUntil: 0, autoEarSide: 1,
    gazeX: 0, gazeY: 0, phase: 0, blinkAt: performance.now() + 4200, blinkUntil: 0, pet: 0, grab: 0, shield: 0,
    idleLookGoal: 0, idleLookAt: performance.now() + 3600, idleLookUntil: 0,
    idleActKind: null,
    idleActStart: -1e9,
    idleActDur: 6400,
    idleActNextAt: performance.now() + 5800,
    lastIdleIdx: -1,
    cuddleAmt: 0,
    dozeAmt: 0,
    actAnimating: false,
  };
  const goal = V(0, 0, 0), shNow = V(0, 0, 0);
  const keysNamed = (label) => keyList.filter((key) => key.label === label);

  function choose(label, mousing) {
    const list = keysNamed(label);
    if (!list.length) return null;
    const side = label === "space" ? (lastSpace = lastSpace === "L" ? "R" : "L") : OWNER_LEFT.has(label) ? "R" : "L";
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
    worldToRig(x, KEY_TOP + 0.08, z, paw.to);
    const sx = SHOULDER[paw.side].x;
    paw.to.x = clamp(paw.to.x, sx - 0.22, sx + 0.22);
    paw.to.y = clamp(paw.to.y, 0.30, 0.56);
    paw.to.z = clamp(paw.to.z, 0.16, 0.38);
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
  const mood = createMouthMood();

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
      mood.onKey(label, now);
      return { side: pick.side, label, delay: 0, point: keyPoint(pick.key), strike: true };
    }

    paw.keys.add(label);
    strike(paw, pick.x, pick.key.z);
    mood.onKey(label, now);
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
  const hitPawL = [paws.L.core], hitPawR = [paws.R.core];
  const hitBody = [torsoMesh, feetGroup];
  const dynMeshes = [paws.L.core, paws.R.core];

  function hitTest(x, y) {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    if (!doll.visible) return null;
    ndc.set((x / w) * 2 - 1, -(y / h) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    for (const o of dynMeshes) if (o.isMesh && o.frustumCulled === false) o.geometry.computeBoundingSphere();
    if (ray.intersectObject(ears[0], true).length) return { part: "ear", side: -1 };
    if (ray.intersectObject(ears[1], true).length) return { part: "ear", side: 1 };
    if (ray.intersectObject(hoodMesh, true).length || ray.intersectObject(faceMesh, true).length || ray.intersectObject(hairGroup, true).length) {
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
    head.localToWorld(headWorld.set(0, 0.42, 0.08)).project(camera);
    return { x: (headWorld.x + 1) * 0.5 * w, y: (1 - headWorld.y) * 0.5 * h };
  }
  function pawPoint(side) {
    const paw = paws[side];
    if (!paw) return null;
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    rig.localToWorld(pawWorld.copy(paw.pos)).project(camera);
    return { x: (pawWorld.x + 1) * 0.5 * w, y: (1 - pawWorld.y) * 0.5 * h };
  }
  function keyPoint(key) {
    if (!key) return null;
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    board.localToWorld(keyWorld.set(key.x, (key.lit ? -0.015 : 0.02) + 0.1, key.z)).project(camera);
    return { x: (keyWorld.x + 1) * 0.5 * w, y: (1 - keyWorld.y) * 0.5 * h };
  }

  function resize() {
    syncWebGLViewSize(renderer, canvas, camera, maxDpr);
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
    if (targetMousing && !mouseNow && (state.grabbed || state.petting)) paws.R.keys.clear();
    mouseNow = targetMousing;

    const dbg = typeof window !== "undefined" ? window.__DIMO_MOOD_DEBUG : null;
    dbgMood = state.moodDebug ?? dbg ?? null;
    const viewDbg = state.viewDebug ?? (typeof window !== "undefined" ? window.__DIMO_VIEW_DEBUG : null);

    let boardVis = showKb;
    let baseYaw = 0.04;
    if (viewDbg && typeof viewDbg === "object") {
      if (typeof viewDbg.yaw === "number") baseYaw = viewDbg.yaw;
      if (viewDbg.board === false) boardVis = false;
    }

    if (S.annoy > 0) {
      const calmRate = state.petting ? 1.85 : now - lastKeyAt > 900 ? 0.14 : 0.025;
      S.annoy = Math.max(0, S.annoy - dt * calmRate);
    }
    if (state.petting && now < S.strikeUntil) S.strikeUntil = 0;

    const isStrike = now < S.strikeUntil || dbgMood === "strike";
    if (dbgMood === "strike") S.annoy = Math.max(S.annoy, 0.96);
    const targetGrumpy = isStrike ? 1 : dbgMood === "grumpy" ? 0.8 : Math.max(0, (S.annoy - 0.38) / 0.55);
    S.grumpy = mix(S.grumpy, targetGrumpy, clamp(dt * (state.petting ? 14 : 8), 0, 1));
    S.strikeAmt = mix(S.strikeAmt, isStrike ? 1 : 0, clamp(dt * (state.petting ? 16 : 9), 0, 1));

    const busy = (showKb && (held.size > 0 || now - lastKeyAt < 700)) || rhythmActive || mouseNow || state.petting || state.grabbed;
    let keySumX = 0, keySumZ = 0, keyCount = 0;
    let shiftTargetX = 0, shiftTargetZ = 0;
    for (const side of ["L", "R"]) {
      const paw = paws[side];
      const typing = showKb && !isStrike && (paw.keys.size > 0 || t - paw.tapAt < 340);
      if (typing && typeof paw.worldX === "number") {
        keySumX += paw.worldX;
        keySumZ += typeof paw.worldZ === "number" ? paw.worldZ : Z0 + 0.5 * UNIT;
        keyCount++;
      }
    }
    if (keyCount > 0) {
      shiftTargetX = clamp((keySumX / keyCount - DESK_DX) * 0.88, -0.92, 0.92);
      shiftTargetZ = clamp((keySumZ / keyCount - (Z0 + 0.5 * UNIT)) * 0.45 + 0.16, 0.08, 0.36);
    } else if (mouseNow) {
      shiftTargetX = -0.48;
      shiftTargetZ = 0.14;
    }
    S.shiftX = mix(S.shiftX, shiftTargetX, clamp(dt * (keyCount ? 14 : mouseNow ? 9 : 3.2), 0, 1));
    S.shiftZ = mix(S.shiftZ, shiftTargetZ, clamp(dt * (keyCount ? 12 : mouseNow ? 9 : 3.2), 0, 1));

    const idleMs = now - lastKeyAt;
    const sleep = dbgMood || S.strikeAmt > 0.25 ? 0 : (state.sleep || 0);
    const shielding = !!state.shield && sleep <= 0.72 && !state.grabbed;
    S.pet = mix(S.pet, state.petting ? 1 : 0, clamp(dt * 12, 0, 1));
    S.grab = mix(S.grab, state.grabbed ? 1 : 0, clamp(dt * 14, 0, 1));
    S.shield = mix(S.shield, shielding ? 1 : 0, clamp(dt * (shielding ? 14 : 9), 0, 1));
    const drowsy = sleep > 0.1 || idleMs > 20000;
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
      S.earAtL = t;
      S.earAtR = t + 110;
      S.tailFlickAt = t;
      mood.act("grin", t);
    }
    if (S.aiSecondHopAt > 0 && t >= S.aiSecondHopAt) {
      S.aiSecondHopAt = 0;
      if (!state.grabbed && !asleep) S.jumpAt = t;
    }
    const aiCelebrating = t < S.aiCelebrateUntil && !state.grabbed && !asleep && S.strikeAmt < 0.2;
    const aiThinking = shouldActivateAiThinking({
      ai,
      asleep,
      typing: showKb && (held.size > 0 || now - lastKeyAt < 3000),
      mousing: mouseNow,
      petting: !!state.petting,
      grabbed: !!state.grabbed,
      shielding,
      peeking,
      aiWaiting,
      aiCelebrating,
      extraBlock: S.strikeAmt >= 0.2 || rhythmActive,
    });
    S.aiThinkAmt = mix(S.aiThinkAmt, aiThinking ? 1 : 0, clamp(dt * (aiThinking ? 6.5 : 14), 0, 1));
    if (S.aiThinkAmt < 0.002 && !aiThinking) S.aiThinkAmt = 0;
    if (aiWaiting) {
      if (t >= S.aiNextWaveAt) {
        S.waveAt = t;
        S.waveSide = "R";
        S.earAtR = t;
        S.aiNextWaveAt = t + 1250;
        mood.act("smile", t);
      }
    } else {
      S.aiNextWaveAt = 0;
    }

    // 帽兜娃娃专属待机剧场：羞怯轻抱软耳 / 缩进兔帽兜乖巧打盹
    const actDbg = state.actDebug && typeof state.actDebug.kind === "string" ? state.actDebug : null;
    const canIdleAct = !actDbg && showKb && !asleep && !busy && !shielding && !aiWaiting && !aiCelebrating && !aiThinking && S.strikeAmt < 0.15 && ep.amt < 0.05 && !viewDbg;
    if (actDbg) {
      S.idleActKind = actDbg.kind;
    } else if (!canIdleAct) {
      if (S.idleActKind) {
        S.idleActKind = null;
        S.idleActNextAt = t + 6000 + Math.random() * 4200;
      }
    } else {
      if (!S.idleActKind && t >= S.idleActNextAt) {
        let idx = Math.floor(Math.random() * DOLL_ACTS.length);
        if (idx === S.lastIdleIdx) idx = (idx + 1) % DOLL_ACTS.length;
        S.lastIdleIdx = idx;
        S.idleActKind = DOLL_ACTS[idx];
        S.idleActStart = t;
        S.idleActDur = S.idleActKind === "hood_doze" ? 9400 : 6200;
      }
      if (S.idleActKind && t - S.idleActStart >= S.idleActDur) {
        S.idleActKind = null;
        S.idleActNextAt = t + 6400 + Math.random() * 4500;
      }
    }
    const actU = actDbg ? clamp(actDbg.u ?? 0.5, 0, 1) : (S.idleActKind ? clamp((t - S.idleActStart) / S.idleActDur, 0, 1) : 0);
    const actEnv = S.idleActKind ? smootherstep(0.0, 0.16, actU) * (1 - smootherstep(0.84, 1.0, actU)) : 0;
    const cuddleGoal = S.idleActKind === "ear_cuddle" ? actEnv : 0;
    const dozeGoal = S.idleActKind === "hood_doze" ? actEnv : 0;
    S.cuddleAmt += (cuddleGoal - S.cuddleAmt) * clamp(dt * (cuddleGoal ? 5.2 : 11), 0, 1);
    S.dozeAmt += (dozeGoal - S.dozeAmt) * clamp(dt * (dozeGoal ? 4.2 : 12), 0, 1);
    const cuddleW = smootherstep(0, 1, S.cuddleAmt);
    const dozeW = smootherstep(0, 1, S.dozeAmt);
    const dozeRestW = smootherstep(0.28, 0.85, dozeW);
    const dollActSum = clamp(cuddleW + dozeW, 0, 1);

    const happyHold = (S.pet > 0.4 || aiCelebrating) && S.strikeAmt < 0.2 && !shielding && S.shield < 0.25;
    const squint = Math.max(state.squint || 0, S.pet * 0.85, S.grab * 0.65);

    const jumpU = clamp((t - S.jumpAt) / 620, 0, 1);
    const jumpY = S.jumpAt > 0 && jumpU < 1 ? Math.sin(jumpU * Math.PI) * 0.42 : 0;
    const spinU = clamp((t - S.spinAt) / 560, 0, 1);
    const spinYaw = S.spinAt > 0 && spinU < 1 ? S.spinDir * smooth(0, 1, spinU) * Math.PI * 2 : 0;
    const huffU = S.strikeAmt > 0.1 && S.huffAt > 0 ? clamp((t - S.huffAt) / 360, 0, 1) : 1;
    const huffShake = huffU < 1 ? Math.sin(huffU * Math.PI * 4) * (1 - huffU) : 0;

    S.phase += dt * (asleep ? 1.8 : 2.9);
    const breath = Math.sin(S.phase) * (asleep ? 0.015 : 0.025);
    const sleepSink = asleep ? -0.16 : -0.16 * smooth(0.3, 0.9, sleep) - dozeW * 0.085;

    const viewW = canvas.clientWidth || 0;
    const viewH = canvas.clientHeight || 0;
    let follow = false, pdx = 0, pdy = 0;
    if (state.pointer && !asleep && S.strikeAmt < 0.25 && viewW > 2 && viewH > 2) {
      head.getWorldPosition(headWorld).project(camera);
      pdx = (state.pointer.x / viewW) * 2 - 1 - headWorld.x;
      pdy = headWorld.y - (1 - (state.pointer.y / viewH) * 2);
      follow = true;
    }

    const typingNow = !isStrike && keyCount > 0;
    const bodyFollowYaw = follow && !typingNow ? Math.tanh(pdx * 0.55) * 0.22 * (1 - S.shield) : 0;
    doll.position.set(S.shiftX * (1 - ep.amt) + ep.rootX * ep.amt, ep.rootY * ep.amt, DOLL_Z + S.shiftZ * (1 - ep.amt));
    rig.position.set(0, Math.max(-0.18, sleepSink + jumpY * (1 - ep.amt * 0.5) + breath * 0.45 + (state.hop || 0) * 0.05 * (1 - ep.amt)), 0);
    rig.rotation.set(
      (S.strikeAmt * -0.05 + (typingNow ? 0.14 : mouseNow ? 0.08 : 0)) * (1 - ep.amt),
      (baseYaw + spinYaw + S.strikeAmt * S.strikeDir * 0.16 + huffShake * 0.08 + bodyFollowYaw + clamp(-S.shiftX * 0.18, -0.18, 0.18)) * (1 - ep.amt) + ep.rootRotY * ep.amt,
      (clamp(S.shiftX * -0.08, -0.08, 0.08) + S.pet * Math.sin(t * 0.008) * 0.05) * (1 - ep.amt) + ep.rootRotZ * ep.amt,
    );

    for (let i = 0; i < feet.length; i++) {
      const f = feet[i];
      const swing = (S.strikeAmt > 0.25 ? Math.sin(t * 0.020 + i * 3.14) * 0.04 : jumpY * 0.14)
        + ((i === 0 && ep.sideSign > 0) || (i === 1 && ep.sideSign < 0) ? ep.legSwing * 0.08 * ep.amt : 0);
      f.mesh.position.y = f.base.y + swing;
      f.out.position.y = f.base.y + swing;
    }

    doll.updateMatrixWorld(true);

    let anyTyping = false;
    // 遮眼时为双袖分配独立模板值 5，并在脸部之后按深度绘制核心与外轮廓，
    // 既避免背面描边线切穿白色袖面，又能在脸颊与刘海前保持清晰袖口轮廓。
    const shieldArmLayer = S.shield > 0.03;
    armBodyMat.stencilRef = armRimMat.stencilRef = shieldArmLayer ? 5 : 1;
    armRimMat.stencilWrite = true;
    for (const side of ["L", "R"]) {
      const paw = paws[side];
      paw.core.renderOrder = shieldArmLayer ? 19 : 1;
      paw.rim.renderOrder = shieldArmLayer ? 20 : 2;
      const sSign = side === "L" ? -1 : 1;
      const u = clamp((t - paw.tapAt) / STRIKE, 0, 1);
      const waveU = side === S.waveSide ? clamp((t - S.waveAt) / (aiWaiting ? 860 : 720), 0, 1) : 1;
      const aiWaveNow = aiWaiting && side === S.waveSide && S.waveAt > 0 && waveU < 1 && !paw.keys.size;
      const waving = S.waveAt > 0 && waveU < 1 && !busy;
      const typing = showKb && !isStrike && !aiWaveNow && !shielding && S.shield <= 0.12 && (paw.keys.size > 0 || t - paw.tapAt < 340);
      if (typing) anyTyping = true;

      if (shielding || S.shield > 0.03) {
        // 先向前伸出袖口再抬高，放下时沿相同弧线绕过下巴和帽沿。
        goal.set(sSign * 0.185, 0.14 + Math.sin(t * 0.005 + sSign) * 0.014, 0.67);
        head.localToWorld(goal);
        rig.worldToLocal(goal);
        const rest = REST[side];
        goal.x = mix(rest.x, goal.x, S.shield);
        goal.y = mix(rest.y, goal.y, S.shield * S.shield);
        goal.z = mix(rest.z, goal.z, S.shield) + Math.sin(S.shield * Math.PI) * 0.36;
        paw.pos.lerp(goal, clamp(dt * 20, 0, 1));
      } else if (S.strikeAmt > 0.25) {
        const cross = side === (S.strikeDir > 0 ? "L" : "R") ? 0.06 : -0.04;
        goal.set(sSign * 0.20 + cross, 0.56 + Math.sin(t * 0.012 + sSign) * 0.04, 0.30);
        paw.pos.lerp(goal, clamp(dt * 12, 0, 1));
      } else if (happyHold) {
        const wave = Math.sin(t * 0.014 + sSign) * 0.07;
        goal.set(sSign * 0.50, 0.66 + wave, 0.20);
        paw.pos.lerp(goal, clamp(dt * 12, 0, 1));
      } else if (aiWaveNow) {
        const lift = Math.sin(waveU * Math.PI);
        goal.set(REST[side].x + sSign * (0.14 + Math.sin(t * 0.016) * 0.08) * lift, 0.48 + 0.38 * lift, 0.22 + 0.10 * lift);
        paw.pos.lerp(goal, clamp(dt * 15, 0, 1));
      } else if (ep.amt > 0.02 && !showKb) {
        ep.getPawTarget(side, rig, SHOULDER[side], peekPawGoal);
        paw.pos.lerp(peekPawGoal, clamp(dt * (ep.waveAmt > 0.05 ? 16 : 12), 0, 1));
      } else if (typing) {
        if (typeof paw.worldX === "number" && typeof paw.worldZ === "number") {
          worldToRig(paw.worldX, KEY_TOP + 0.08, paw.worldZ, paw.to);
          const sx = SHOULDER[side].x;
          paw.to.x = clamp(paw.to.x, sx - 0.22, sx + 0.22);
          paw.to.y = clamp(paw.to.y, 0.30, 0.56);
          paw.to.z = clamp(paw.to.z, 0.16, 0.38);
        }
        if (u < RISE / STRIKE) {
          const p = smooth(0, 1, u / (RISE / STRIKE));
          paw.pos.lerpVectors(paw.from, paw.to, p);
          paw.pos.y += Math.sin(p * Math.PI) * 0.18;
        } else if (u < 1) {
          if (!paw.landed) { paw.landed = true; jolt = t; }
          const p = smooth(0, 1, (u - RISE / STRIKE) / (FALL / STRIKE));
          paw.pos.lerpVectors(paw.to, HOVER[side], p * 0.6);
        } else if (paw.keys.size) {
          paw.pos.lerp(paw.to, clamp(dt * 18, 0, 1));
        } else {
          paw.pos.lerp(HOVER[side], clamp(dt * 10, 0, 1));
        }
      } else if (waving) {
        const lift = Math.sin(waveU * Math.PI);
        goal.set(REST[side].x + sSign * 0.12 * lift, 0.44 + 0.34 * lift, 0.20 + 0.10 * lift);
        paw.pos.lerp(goal, clamp(dt * 14, 0, 1));
      } else if (side === "R" && S.aiThinkAmt > 0.02 && !asleep && !busy && ep.amt < 0.05) {
        // 托腮思考安全位：右袖轻抬于右下颊侧前方，保持清晰间距零穿脸
        goal.set(REST.R.x, REST.R.y, REST.R.z).lerp(actGoal.set(0.34, 0.64 + Math.sin(S.phase * 0.7) * 0.014, 0.36), S.aiThinkAmt);
        paw.pos.lerp(goal, clamp(dt * 11, 0, 1));
      } else if (asleep) {
        goal.set(REST[side].x * 0.90, 0.34, 0.20);
        paw.pos.lerp(goal, clamp(dt * 8, 0, 1));
      } else {
        const sway = Math.sin(S.phase + sSign * 0.4) * 0.022;
        goal.set(REST[side].x, REST[side].y + sway, REST[side].z);
        if (dollActSum > 0.01) {
          const dNorm = 1 / Math.max(cuddleW + dozeW, 1e-4);
          // 轻抱软耳：双短袖优雅合拢于胸前抱住长兔耳；乖巧打盹：双袖柔顺收放身前
          const cuX = sSign * 0.24;
          const cuY = 0.56 + Math.sin(S.phase + sSign * 0.4) * 0.014;
          const cuZ = 0.30;
          const dzX = sSign * 0.32;
          const dzY = 0.38;
          const dzZ = 0.24;
          actGoal.set(
            (cuX * cuddleW + dzX * dozeW) * dNorm,
            (cuY * cuddleW + dzY * dozeW) * dNorm,
            (cuZ * cuddleW + dzZ * dozeW) * dNorm,
          );
          goal.lerp(actGoal, dollActSum);
        }
        if (ep.amt > 0.02) {
          ep.getPawTarget(side, rig, SHOULDER[side], peekPawGoal);
          goal.lerp(peekPawGoal, ep.amt);
        }
        paw.pos.lerp(goal, clamp(dt * 9, 0, 1));
      }

      shNow.copy(SHOULDER[side]);
      shNow.z += 0.14 * S.shield;
      drawSleeve(paw, shNow, paw.pos, Math.max(S.shield, ep.amt * 0.42));
    }

    mouse.position.x = MOUSE_AT.x + (mouseNow ? Math.sin(t * 0.008) * 0.04 : 0);
    mouse.position.y = state.mouseDown ? -0.012 : 0;
    mouseRig.update(dt, { mousing: mouseNow, pressed: !!state.mouseDown, hitColor });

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

    // 头部转向与镜头俯仰补偿（-0.15 微抬头平视用户消除高头顶透视形变 + 全局光标实时跟随 + 贴边好奇倾听）
    if (!busy && !asleep && !follow && !peeking && !rhythmActive && S.strikeAmt < 0.2) {
      if (t > S.idleLookAt) {
        S.idleLookGoal = Math.random() < 0.35 ? -0.34 : Math.random() < 0.7 ? 0.34 : 0;
        S.idleLookUntil = t + 1400 + Math.random() * 1000;
        S.idleLookAt = S.idleLookUntil + 2400 + Math.random() * 3200;
      } else if (t > S.idleLookUntil) {
        S.idleLookGoal = 0;
      }
    } else {
      S.idleLookGoal = 0;
    }

    const shieldHead = shielding || S.shield > 0.08;
    const headTurnGoal = typeof viewDbg?.headYaw === "number"
      ? viewDbg.headYaw
      : shieldHead
        ? -0.16
        : S.strikeAmt > 0.25
          ? -S.strikeDir * 0.42
          : anyTyping
            ? clamp((lastKeyX - DESK_DX) * 0.36, -0.40, 0.40)
            : aiWaiting
              ? 0.08
              : ep.amt > 0.02 && !showKb
                ? ep.headTurn + (follow ? Math.tanh(pdx * 0.40) * 0.22 : 0)
                : rhythmActive && !asleep
                ? (peeking ? peekDir * (0.26 + rhythmBeat * 0.08) : rhythmSide * 0.12 + Math.sin(t * 0.004) * 0.06)
                : follow
                  ? Math.tanh(pdx * 0.72) * 0.62
                  : mouseNow
                    ? -0.28
                    : peeking
                      ? peekDir * 0.22 + Math.sin(t * 0.0012) * 0.04
                      : S.idleLookGoal;
    const headNodGoal = viewDbg
      ? -0.12
      : shieldHead
        ? -0.04
        : S.strikeAmt > 0.25
          ? -0.18
          : asleep
            ? 0.18
            : anyTyping
              ? 0.06
              : aiWaiting
                ? -0.20
                : ep.amt > 0.02 && !showKb
                  ? -0.14 + ep.headNod + (follow ? Math.tanh(pdy * 0.35) * 0.16 : 0)
                  : rhythmActive
                  ? -0.16 + rhythmBeat * 0.15
                  : follow
                    ? -0.15 + Math.tanh(pdy * 0.62) * 0.34
                    : peeking
                      ? -0.16
                      : -0.15 + cuddleW * 0.04 + dozeW * 0.22;
    const thinkHeadW = !viewDbg && !shieldHead && !asleep && !anyTyping && !aiWaiting && !aiCelebrating && S.strikeAmt < 0.25 && ep.amt < 0.05 ? S.aiThinkAmt : 0;
    const headTurnFinal = thinkHeadW > 0.01 ? mix(headTurnGoal, -0.07 + Math.sin(t * 0.00042) * 0.04, thinkHeadW) : headTurnGoal;
    const headNodFinal = thinkHeadW > 0.01 ? mix(headNodGoal, -0.20 + Math.sin(t * 0.00052) * 0.018, thinkHeadW) : headNodGoal;
    [S.turn, S.turnV] = damp(S.turn, S.turnV, headTurnFinal, shieldHead ? 16 : 11, dt);
    [S.nod, S.nodV] = damp(S.nod, S.nodV, headNodFinal, shieldHead ? 16 : 9, dt);
    const tiltGoal = shieldHead
      ? 0.08
      : S.strikeAmt > 0.25
        ? S.strikeDir * 0.12
        : t - S.earTiltAt < 750
          ? S.earTiltSide * 0.12
          : aiWaiting
            ? 0.12 + Math.sin(t * 0.0055) * 0.05
            : ep.amt > 0.02 && !showKb
              ? ep.headTilt
              : rhythmActive && !asleep
              ? (peeking ? -peekDir * 0.09 + rhythmSide * (0.05 + rhythmBeat * 0.07) : rhythmSide * (0.08 + rhythmBeat * 0.08))
              : follow
                ? clamp(-Math.tanh(pdx * 0.60) * 0.15, -0.15, 0.15)
                : peeking
                  ? -peekDir * 0.08 + Math.sin(t * 0.0015) * 0.03
                  : S.turn * 0.12 + cuddleW * (0.14 + Math.sin(t * 0.0022) * 0.04) + dozeW * 0.12;
    const tiltFinal = thinkHeadW > 0.01 ? mix(tiltGoal, -0.10 + Math.sin(t * 0.00048) * 0.02, thinkHeadW) : tiltGoal;
    [S.tilt, S.tiltV] = damp(S.tilt, S.tiltV, tiltFinal, shieldHead ? 14 : 11, dt);
    head.rotation.set(S.nod + (t - jolt < 140 ? 0.04 : 0) + rhythmBeat * 0.05, S.turn, S.tilt);

    const joltPulse = t - jolt < 160 ? Math.sin(((t - jolt) / 160) * Math.PI) : 0;
    const mSlide = mouseNow ? Math.sin(t * 0.008) * 0.04 : 0;
    const hairGoalX = clamp(-S.turnV * 0.065 - S.tilt * 0.42, -0.22, 0.22)
      + Math.sin(S.phase * 1.15) * 0.032
      + mSlide * 0.55
      + S.pet * Math.sin(t * 0.014) * 0.075
      + rhythmSide * rhythmBeat * 0.055;
    const hairGoalY = clamp(-S.nodV * 0.055, -0.15, 0.15)
      + Math.cos(S.phase * 1.15) * 0.024
      - joltPulse * 0.095
      - rhythmBeat * 0.075
      - jumpY * 0.22;
    [S.hairX, S.hairVX] = damp(S.hairX, S.hairVX, hairGoalX, 7.5, dt);
    [S.hairY, S.hairVY] = damp(S.hairY, S.hairVY, hairGoalY, 8.5, dt);

    for (let i = 0; i < sideHairPivots.length; i++) {
      const sp = sideHairPivots[i], s = i === 0 ? -1 : 1;
      const wave = Math.sin(S.phase * 1.2 + s * 0.7) * 0.028;
      const outFlare = Math.abs(S.turnV) * 0.020 + joltPulse * 0.045 + S.pet * 0.05;
      sp.rotation.set(
        clamp(-Math.abs(S.hairY) * 0.55 - joltPulse * 0.05, -0.15, 0.01),
        S.hairX * 0.28,
        S.hairX * 0.75 + wave + s * outFlare,
      );
    }
    for (let i = 0; i < bangPivots.length; i++) {
      const bp = bangPivots[i];
      const bWave = Math.sin(S.phase * 1.25 + (i - 1) * 0.45) * 0.020;
      bp.rotation.set(
        clamp(-Math.abs(S.hairY) * 0.45 - joltPulse * 0.04, -0.12, 0.01),
        S.hairX * 0.20,
        S.hairX * 0.55 + bWave,
      );
    }

    // 活体耳朵自发微动与立耳倾听（即使静置也会每隔 1.8~3.8 秒自然立耳/抖耳，随光标、打字与抚摸灵敏响应）
    if (!asleep && t > S.autoEarAt) {
      const r = Math.random();
      S.autoEarSide = r < 0.42 ? -1 : r < 0.84 ? 1 : 0;
      S.autoEarUntil = t + 650 + Math.random() * 550;
      S.autoEarAt = S.autoEarUntil + 1600 + Math.random() * 2200;
      if (Math.random() < 0.65) {
        if (S.autoEarSide <= 0) S.earAtL = t;
        if (S.autoEarSide >= 0) S.earAtR = t;
      }
    }
    const autoActive = !asleep && t < S.autoEarUntil ? Math.sin(((t - (S.autoEarUntil - 900)) / 900) * Math.PI) : 0;
    const basePerk = (follow ? 0.35 : 0) + (anyTyping ? 0.28 : 0) + (rhythmActive && !asleep ? 0.34 + rhythmBeat * 0.36 : peeking && !asleep ? 0.20 : 0) + S.pet * 0.45 + (S.idleLookGoal !== 0 ? 0.25 : 0) + (aiWaiting ? 0.52 : 0) + (aiCelebrating ? 0.68 : 0);
    const perkGoalL = clamp(basePerk + (S.autoEarSide <= 0 ? Math.max(0, autoActive) * 0.45 : 0) + (S.turn < -0.05 ? -S.turn * 0.45 : 0), 0, 1);
    const perkGoalR = clamp(basePerk + (S.autoEarSide >= 0 ? Math.max(0, autoActive) * 0.45 : 0) + (S.turn > 0.05 ? S.turn * 0.45 : 0), 0, 1);
    [S.earPerkL, S.earPerkVL] = damp(S.earPerkL, S.earPerkVL, perkGoalL, 6.0, dt);
    [S.earPerkR, S.earPerkVR] = damp(S.earPerkR, S.earPerkVR, perkGoalR, 6.0, dt);

    const earGoalZ = clamp(-S.turnV * 0.095 - S.tilt * 0.48, -0.28, 0.28) + S.pet * Math.sin(t * 0.012) * 0.12 + rhythmSide * rhythmBeat * 0.09;
    const earGoalX = clamp(-S.nodV * 0.080, -0.22, 0.22) - joltPulse * 0.12 - rhythmBeat * 0.10 - jumpY * 0.26;
    [S.earSwingZ, S.earVelZ] = damp(S.earSwingZ, S.earVelZ, earGoalZ, 5.2, dt);
    [S.earSwingX, S.earVelX] = damp(S.earSwingX, S.earVelX, earGoalX, 5.8, dt);

    S.earMouse = mix(S.earMouse, mouseNow ? 1 : 0, clamp(dt * 10, 0, 1));
    for (let i = 0; i < 2; i++) {
      const earObj = earObjs[i], s = earObj.s;
      const paw = paws[i === 0 ? "L" : "R"];
      const tapU = clamp((t - paw.tapAt) / 280, 0, 1);
      const tapPulse = paw.tapAt > 0 && tapU < 1 ? Math.sin(tapU * Math.PI) : 0;
      const earAt = i === 0 ? S.earAtL : S.earAtR;
      const eu = clamp((t - earAt) / 560, 0, 1);
      const twitch = earAt > 0 && eu < 1 ? Math.sin(eu * Math.PI * 3) * (1 - eu) * 0.42 : 0;
      const perk = i === 0 ? S.earPerkL : S.earPerkR;
      const waveZ = S.earSwingZ + Math.sin(S.phase + i * 0.7) * 0.055 - s * cuddleW * 0.14;
      const waveX = -(S.nod + 0.15) * 0.18 + S.earSwingX + cuddleW * 0.24;
      earObj.group.rotation.set(
        0.04 - perk * 0.06 + cuddleW * 0.08,
        s * (0.54 - perk * 0.08 - cuddleW * 0.14),
        s * (0.04 + perk * 0.08 + twitch * 0.15 - cuddleW * 0.06) + S.earSwingZ * 0.25,
      );
      updateSoftEar(earObj, i === 0 ? S.earMouse : 0, waveX, waveZ, perk, twitch, tapPulse, Math.max(asleep ? 1 : 0, dozeRestW), state.mouseDown, S.phase, t);
    }

    const tailU = clamp((t - S.tailFlickAt) / 600, 0, 1);
    const tailFlick = S.tailFlickAt > 0 && tailU < 1 ? Math.sin(tailU * Math.PI * 3) * (1 - tailU) * 0.35 : 0;
    tailPivot.rotation.set(0.05 * Math.sin(S.phase), tailFlick + Math.sin(t * 0.005) * (0.08 + S.pet * 0.25 + (rhythmActive && !asleep ? 0.18 + rhythmBeat * 0.18 : 0)), 0);

    if (!state.noBlink && t > S.blinkAt && !asleep && dozeRestW < 0.35) {
      S.blinkUntil = t + 135;
      S.blinkAt = t + 2600 + Math.random() * 3400;
    }
    const blinking = !state.noBlink && t < S.blinkUntil;
    const lidTarget = asleep ? 1 : shielding || S.shield > 0.45 ? 1 : close > 0.3 ? 1 : dozeRestW > 0.4 ? dozeRestW : blinking ? 1 : squint * 0.55 + Math.max(0, (sleep - 0.1) * 0.9);
    S.lid = mix(S.lid, clamp(lidTarget, 0, 1), clamp(dt * 24, 0, 1));

    const gxTarget = ep.amt > 0.02 && !showKb ? clamp(ep.gazeX * 2.4 + (follow ? Math.tanh(pdx * 0.5) * 0.25 : 0), -0.7, 0.7) : peeking && rhythmActive ? peekDir * 0.54 : follow ? clamp(Math.tanh(pdx * 0.85) * 0.82, -0.8, 0.8) : peeking ? peekDir * 0.42 : clamp(-S.turn * 0.9, -0.6, 0.6);
    const gyTarget = ep.amt > 0.02 && !showKb ? clamp(ep.gazeY * 2.4 + (follow ? -Math.tanh(pdy * 0.5) * 0.20 : 0), -0.5, 0.5) : peeking && rhythmActive ? -0.04 + rhythmBeat * 0.08 : follow ? clamp(-Math.tanh(pdy * 0.75) * 0.62, -0.6, 0.6) : 0.0;
    S.gazeX = mix(S.gazeX, gxTarget, clamp(dt * 12, 0, 1));
    S.gazeY = mix(S.gazeY, gyTarget, clamp(dt * 12, 0, 1));

    const mMood = mood.update(now, { asleep, drowsy, idleMs, busy });
    const fu = faceMat.uniforms;
    fu.uLook.value.set(S.gazeX, S.gazeY);
    fu.uLid.value = S.lid;
    fu.uAngry.value = S.grumpy;
    fu.uHappy.value = happyHold || cuddleW > 0.45 ? 1 : 0;
    fu.uSqueeze.value = Math.max(mMood.squeeze, S.pet * 0.8, S.shield > 0.35 ? 1 : 0);
    fu.uPet.value = Math.max(S.pet, cuddleW * 0.55, aiCelebrating ? 0.45 : 0, S.shield * 0.38);
    fu.uGrumpy.value = S.grumpy;
    fu.uOpen.value = (S.strikeAmt > 0.25 || S.shield > 0.35) ? 0 : Math.max(mMood.open, aiCelebrating ? 0.65 : aiWaiting ? 0.22 : 0);
    fu.uWide.value = S.strikeAmt > 0.25 ? 0.92 : mMood.wide;
    fu.uFrown.value = clamp(S.grumpy * 1.15, 0, 1);
    fu.uTongue.value = S.strikeAmt > 0.25 ? 0 : mMood.tongue;
    fu.uTongueX.value = mMood.tongueX;

    // 帽兜娃娃冰晶雪花 / 冰蓝 Zzz 特效更新（Pass 1 键鼠层隐藏，仅在 Pass 2 娃娃层绘制避免双重叠加）
    const fxBlocked = state.grabbed || shielding || S.strikeAmt > 0.2 || ep.amt > 0.12 || !!viewDbg;
    const dollSleepFx = fxBlocked ? 0 : (asleep ? 1 : dozeRestW);
    const dollMoodFx = fxBlocked || asleep || dozeRestW > 0.25 ? 0 : clamp(cuddleW + (state.petting ? 0.85 : 0) + (aiCelebrating ? 0.95 : 0), 0, 1);
    const dollThinkFx = fxBlocked || asleep || dozeRestW > 0.25 ? 0 : S.aiThinkAmt;
    head.getWorldPosition(vfxAnchor);
    const vfxRes = ipVfx.update({
      anchor: vfxAnchor,
      sleepAmt: dollSleepFx,
      snoreAmt: 0,
      moodAmt: dollMoodFx,
      thinkAmt: dollThinkFx,
      offsetX: 0.68,
      offsetY: 0.42,
      haloX: 0.88,
      haloY: 0.40,
      driftX: 0.42,
      driftY: 0.54,
      t,
      phase: S.phase,
      dt,
    });
    const actDelta = Math.abs(cuddleGoal - S.cuddleAmt) > 0.01 || Math.abs(dozeGoal - S.dozeAmt) > 0.01 || Math.abs((aiThinking ? 1 : 0) - S.aiThinkAmt) > 0.01;
    S.actAnimating = actDelta || S.aiThinkAmt > 0.02 || S.idleActKind === "ear_cuddle" || (S.idleActKind === "hood_doze" && (actU < 0.20 || actU > 0.80)) || (jumpU > 0 && jumpU < 1) || (spinU > 0 && spinU < 1) || vfxRes.animating;

    themeCtrl.update(t * 0.001);

    // 分层渲染：先渲染键鼠底层，再清除深度缓冲渲染娃娃与动态长耳图层，确保耳朵在任何摆动与操鼠角度下均位于键鼠图层上方，绝不穿模或被键盘遮挡
    const dbgHideBoard = !!(viewDbg && typeof viewDbg === "object" && viewDbg.board === false);
    kbReveal.apply(boardVis, dt, dbgHideBoard);
    renderer.info.autoReset = false;
    renderer.info.reset();
    if (board.visible || mouse.visible) {
      const dVis = doll.visible;
      const fxVis = ipVfx.group.visible;
      doll.visible = false;
      ipVfx.group.visible = false;
      renderer.autoClear = true;
      renderer.render(scene, camera);
      doll.visible = dVis;
      ipVfx.group.visible = fxVis;
      if (dVis) {
        const bVis = board.visible, mVis = mouse.visible;
        board.visible = false;
        mouse.visible = false;
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(scene, camera);
        board.visible = bVis;
        mouse.visible = mVis;
        renderer.autoClear = true;
      }
    } else {
      renderer.autoClear = true;
      renderer.render(scene, camera);
    }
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
      ellipses: [ell(rectOf(hoodMesh, faceMesh)), ell(rectOf(torsoMesh, feetGroup, ears[0], ears[1]), 0.96)],
      rects: [rectOf(ears[0]), rectOf(ears[1]), rectOf(tailGroup), (deskRect ??= rectOf(board, mouse))].map((r) => r.map((v) => Math.round(v))),
    };
  }

  function poke(part = "body", side = 0, combo = 1) {
    const t = performance.now();
    S.idleActKind = null;
    S.idleActNextAt = Math.max(S.idleActNextAt, t + 6200);
    S.pokedAt = t;
    if (part === "ear") {
      if (side < 0) S.earAtL = t; else S.earAtR = t;
      S.earTiltAt = t; S.earTiltSide = side < 0 ? -1 : 1;
      mood.act(combo >= 2 ? "pout" : "smile", t);
      return;
    }
    if (part === "tail") { S.tailFlickAt = t; mood.act(combo >= 2 ? "grin" : "chatter", t); return; }
    if (part === "paw") { S.waveAt = t; S.waveSide = side < 0 ? "L" : "R"; mood.act("grin", t); return; }
    if (part === "desk") {
      const pool = ["a", "s", "d", "f", "j", "k", "l", "space", "ret"];
      const key = pool[Math.floor(Math.random() * pool.length)];
      press(key); setTimeout(() => release(key), 120);
      mood.act("hum", t); return;
    }
    if (part === "mouse") { S.mousePokeUntil = t + 420; mood.act("smile", t); return; }
    if (part === "head") {
      S.strikeUntil = 0; S.annoy = Math.max(0, S.annoy - 0.55); S.strikeCooldown = Math.max(S.strikeCooldown, t + 14000);
      if (combo >= 2) S.tailFlickAt = t;
      mood.act(combo >= 2 ? "grin" : "smile", t); return;
    }
    if (t - S.jumpAt < 700) return;
    S.jumpAt = t;
    if (combo >= 2) { S.spinAt = t; S.spinDir = combo % 2 ? 1 : -1; }
    mood.act("grin", t);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    ipVfx.dispose();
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
    id: "doll",
    tier: initialTier,
    setQuality,
    stats: () => ({
      calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
      dpr: renderer.getPixelRatio(), tier: curTier,
    }),
    dispose, resize, frame, press, release, isMousing, hitTest, headPoint, pawPoint, poke,
    isAnimating: () => S.actAnimating,
    setTheme: (raw) => themeCtrl.apply(raw),
    getTheme: () => themeCtrl.get(),
    moodState: () => ({ annoy: +S.annoy.toFixed(2), grumpy: +S.grumpy.toFixed(2), strike: +S.strikeAmt.toFixed(2), dir: S.strikeDir }),
    hitVersion: 0,
  };
  api.debug = { state: () => ({ annoy: +S.annoy.toFixed(2), grumpy: +S.grumpy.toFixed(2), strike: +S.strikeAmt.toFixed(2) }) };
  api.hit = computeHit();
  return api;
}
