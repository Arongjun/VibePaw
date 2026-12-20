// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import * as THREE from "../vendor/three.module.js";

export const ACCESSORY_TYPES = ["none", "headphones", "visor", "halo", "crown"];

/**
 * 原生头饰智能替换规则（方案 A：佩戴头顶类外置头饰时自动收起原生头饰，摘下无缝恢复，杜绝叠罗汉与穿模）。
 */
export const NATIVE_HEADWEAR_RULES = Object.freeze({
  capybara: Object.freeze({
    nativeId: "tangerine",
    labelZh: "原版小橘子",
    labelEn: "Tangerine",
    replacedBy: Object.freeze(["crown", "headphones", "halo"]),
  }),
  hellokitty: Object.freeze({
    nativeId: "bow",
    labelZh: "红蝴蝶结",
    labelEn: "Red Bow",
    replacedBy: Object.freeze(["headphones", "crown"]),
  }),
  naiwa: Object.freeze({
    nativeId: "santa_hat",
    labelZh: "圣诞红绒帽",
    labelEn: "Santa Hat",
    replacedBy: Object.freeze(["crown", "headphones", "halo"]),
  }),
});

const LEGACY_THEME_SKINS = Object.freeze({ doll: "naiwa", hoodie: "naiwa", santa_naiwa: "naiwa" });
const THEME_SKIN_IDS = Object.freeze(["dimo", "cat", "xiaohei2d", "naiwa", "usagi", "hellokitty", "rilakkuma", "capybara"]);

export function resolveHeadwearState(skinId, accessory = "none") {
  const acc = ACCESSORY_TYPES.includes(accessory) ? accessory : "none";
  skinId = LEGACY_THEME_SKINS[skinId] || skinId;
  const rule = NATIVE_HEADWEAR_RULES[skinId] || null;
  const hideNative = !!(rule && acc !== "none" && rule.replacedBy.includes(acc));
  return {
    skinId: skinId || "",
    accessory: acc,
    hasNative: !!rule,
    nativeId: rule?.nativeId || null,
    nativeLabelZh: rule?.labelZh || null,
    nativeLabelEn: rule?.labelEn || null,
    hideNative,
  };
}

export function resolveAccessoryAnchor(anchor = {}, accessory = "none") {
  const base = {
    scale: anchor.scale ?? 1,
    rx: anchor.rx ?? 0.72,
    topY: anchor.topY ?? 0.65,
    eyeY: anchor.eyeY ?? 0.04,
    frontZ: anchor.frontZ ?? 0.66,
  };
  const patch = anchor.byType?.[accessory];
  return patch ? { ...base, ...patch } : base;
}

export const THEME_PRESETS = [
  {
    id: "default",
    name: "原版配色",
    nameEn: "Default",
    keyboard: null,
    accessory: "none",
    accessoryColor: "#38bdf8",
  },
  {
    id: "sakura",
    name: "樱花甜心",
    nameEn: "Sakura Bloom",
    keyboard: {
      board: "#7a3b58",
      deck: "#c97a9e",
      key: "#fff5f8",
      mod: "#fbd3e2",
      accent: "#ff6b9d",
      hit: "#ffd166",
    },
    accessory: "halo",
    accessoryColor: "#ff9ec4",
  },
  {
    id: "cyber",
    name: "赛博霓虹",
    nameEn: "Cyber Neon",
    keyboard: {
      board: "#11182c",
      deck: "#1d2b4f",
      key: "#1e293b",
      mod: "#334155",
      accent: "#22d3ee",
      hit: "#a855f7",
    },
    accessory: "visor",
    accessoryColor: "#22d3ee",
  },
  {
    id: "matcha",
    name: "抹茶拿铁",
    nameEn: "Matcha Latte",
    keyboard: {
      board: "#3f4f3c",
      deck: "#6b8462",
      key: "#f7f5eb",
      mod: "#d7e4c0",
      accent: "#e09f3e",
      hit: "#95d5b2",
    },
    accessory: "headphones",
    accessoryColor: "#74a57f",
  },
  {
    id: "royal",
    name: "星光皇冠",
    nameEn: "Starlight Crown",
    keyboard: {
      board: "#1e2a5a",
      deck: "#344a8e",
      key: "#f4f7ff",
      mod: "#c5d8ff",
      accent: "#fbbf24",
      hit: "#60a5fa",
    },
    accessory: "crown",
    accessoryColor: "#fbbf24",
  },
];

function cleanHex(v, fallback = null) {
  if (typeof v !== "string") return fallback;
  const s = v.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  return fallback;
}

/**
 * 校验并标准化 `.vibepaw.json` 主题配置；返回 null 表示恢复默认。
 */
export function normalizeTheme(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.id === "default" && !raw.keyboard && (!raw.accessory || raw.accessory === "none")) {
    return null;
  }
  const acc = ACCESSORY_TYPES.includes(raw.accessory) ? raw.accessory : "none";
  const kbIn = raw.keyboard && typeof raw.keyboard === "object" ? raw.keyboard : null;
  const kb = kbIn
    ? {
        board: cleanHex(kbIn.board),
        deck: cleanHex(kbIn.deck),
        key: cleanHex(kbIn.key),
        mod: cleanHex(kbIn.mod),
        accent: cleanHex(kbIn.accent),
        hit: cleanHex(kbIn.hit),
      }
    : null;
  const hasKb = kb && Object.values(kb).some(Boolean);
  if (!hasKb && acc === "none") return null;

  return {
    format: "vibepaw-theme",
    version: 1,
    id: typeof raw.id === "string" ? raw.id.slice(0, 32) : "custom",
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 32) : "自定义主题",
    skin: typeof raw.skin === "string" && THEME_SKIN_IDS.includes(LEGACY_THEME_SKINS[raw.skin] || raw.skin) ? LEGACY_THEME_SKINS[raw.skin] || raw.skin : undefined,
    keyboard: hasKb ? kb : null,
    accessory: acc,
    accessoryColor: cleanHex(raw.accessoryColor, "#38bdf8"),
  };
}

export function serializeTheme(theme, skinId = "capybara") {
  const norm = normalizeTheme(theme) || {
    format: "vibepaw-theme",
    version: 1,
    id: "custom",
    name: "Custom VibePaw",
    keyboard: null,
    accessory: "none",
    accessoryColor: "#38bdf8",
  };
  return {
    format: "vibepaw-theme",
    version: 1,
    name: norm.name,
    skin: norm.skin || skinId,
    keyboard: norm.keyboard,
    accessory: norm.accessory,
    accessoryColor: norm.accessoryColor,
  };
}

function disposeGroup(group) {
  while (group.children.length) {
    const ch = group.children.pop();
    ch.traverse?.((o) => {
      o.geometry?.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) m.dispose?.();
    });
  }
}

function buildAccessory(group, type, hexColor, anchor) {
  disposeGroup(group);
  if (!type || type === "none") return null;

  const col = new THREE.Color(hexColor || "#38bdf8");
  const darkCol = col.clone().multiplyScalar(0.32);
  const brightCol = col.clone().lerp(new THREE.Color(0xffffff), 0.35);
  const a = resolveAccessoryAnchor(anchor, type);
  const s = a.scale || 1;
  const rx = a.rx || 0.72;
  const topY = a.topY ?? 0.65;
  const eyeY = a.eyeY ?? 0.04;
  const frontZ = a.frontZ || 0.66;

  if (type === "headphones") {
    const matBand = new THREE.MeshBasicMaterial({ color: darkCol });
    const matCup = new THREE.MeshBasicMaterial({ color: col });
    const matRing = new THREE.MeshBasicMaterial({ color: brightCol });

    const bandBaseRx = a.bandRx ?? rx;
    const cupBaseRx = a.cupRx ?? rx;
    const archR = bandBaseRx + 0.06 * s;
    const bandY = a.bandY ?? Math.max(0.06 * s, topY - archR + 0.10 * s);
    const cupY = a.cupY ?? (eyeY + 0.02 * s);
    const zOff = a.z ?? 0.01;
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(archR, 0.055 * s, 10, 28, Math.PI * 0.94),
      matBand,
    );
    band.rotation.z = Math.PI * 0.03;
    band.rotation.x = 0.08;
    band.position.set(0, bandY, zOff);
    group.add(band);

    const cupGeo = new THREE.CylinderGeometry(0.18 * s, 0.18 * s, 0.095 * s, 20);
    const ringGeo = new THREE.TorusGeometry(0.13 * s, 0.022 * s, 8, 22);
    for (const side of [-1, 1]) {
      const cup = new THREE.Mesh(cupGeo, matCup);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(side * (cupBaseRx + 0.05 * s), cupY, zOff);
      group.add(cup);

      const ring = new THREE.Mesh(ringGeo, matRing);
      ring.rotation.y = side * (Math.PI / 2);
      ring.position.set(side * (cupBaseRx + 0.102 * s), cupY, zOff);
      group.add(ring);
    }
    return { kind: "headphones" };
  }

  if (type === "visor") {
    const visorGroup = new THREE.Group();
    const r = Math.max(rx, frontZ) + 0.045 * s;
    const matGlass = new THREE.MeshBasicMaterial({
      color: col,
      transparent: true,
      opacity: 0.68,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const matRim = new THREE.MeshBasicMaterial({ color: darkCol });
    const lens = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r * 0.98, 0.22 * s, 26, 1, true, -0.76, 1.52),
      matGlass,
    );
    lens.scale.set(rx / r + 0.04, 1, frontZ / r + 0.06);
    visorGroup.position.set(0, eyeY + 0.02 * s, (a.offsetZ ?? 0.02) * s);
    visorGroup.add(lens);

    const topStrip = new THREE.Mesh(
      new THREE.TorusGeometry(r * 0.99, 0.024 * s, 8, 24, 1.54),
      matRim,
    );
    topStrip.rotation.x = Math.PI / 2;
    topStrip.rotation.z = Math.PI / 2 - 0.77;
    topStrip.scale.set(frontZ / r + 0.06, rx / r + 0.04, 1);
    topStrip.position.y = 0.11 * s;
    visorGroup.add(topStrip);

    group.add(visorGroup);
    return { kind: "visor" };
  }

  if (type === "halo") {
    const haloPivot = new THREE.Group();
    const baseY = topY + (a.haloOffsetY ?? 0.22) * s;
    haloPivot.position.set(0, baseY, a.offsetZ ?? -0.02);
    haloPivot.rotation.x = 0.16;

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.42 * s, 0.042 * s, 12, 34),
      new THREE.MeshBasicMaterial({ color: col }),
    );
    ring.rotation.x = Math.PI / 2;
    haloPivot.add(ring);

    const starMat = new THREE.MeshBasicMaterial({ color: brightCol });
    const pipGeo = new THREE.OctahedronGeometry(0.065 * s, 0);
    const pipA = new THREE.Mesh(pipGeo, starMat);
    pipA.position.set(0.48 * s, 0.03 * s, 0);
    const pipB = new THREE.Mesh(pipGeo, starMat);
    pipB.position.set(-0.48 * s, -0.02 * s, 0);
    haloPivot.add(pipA, pipB);

    group.add(haloPivot);
    return { kind: "halo", pivot: haloPivot, baseY, s };
  }

  if (type === "crown") {
    const crownPivot = new THREE.Group();
    const baseY = topY + (a.crownOffsetY ?? 0.06) * s;
    crownPivot.position.set((a.offsetX ?? 0.04) * s, baseY, (a.offsetZ ?? 0.04) * s);
    crownPivot.rotation.z = a.rotZ ?? -0.1;
    crownPivot.rotation.x = a.rotX ?? 0.08;

    const goldMat = new THREE.MeshBasicMaterial({ color: col });
    const gemMat = new THREE.MeshBasicMaterial({ color: brightCol });
    const rimMat = new THREE.MeshBasicMaterial({ color: darkCol });

    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22 * s, 0.18 * s, 0.11 * s, 16),
      goldMat,
    );
    crownPivot.add(base);

    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.185 * s, 0.022 * s, 8, 20),
      rimMat,
    );
    band.rotation.x = Math.PI / 2;
    band.position.y = -0.045 * s;
    crownPivot.add(band);

    const spikeGeo = new THREE.ConeGeometry(0.055 * s, 0.13 * s, 10);
    const gemGeo = new THREE.SphereGeometry(0.03 * s, 10, 8);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const sx = Math.cos(a) * 0.175 * s;
      const sz = Math.sin(a) * 0.175 * s;
      const spike = new THREE.Mesh(spikeGeo, goldMat);
      spike.position.set(sx, 0.10 * s, sz);
      crownPivot.add(spike);

      const gem = new THREE.Mesh(gemGeo, gemMat);
      gem.position.set(sx, 0.17 * s, sz);
      crownPivot.add(gem);
    }

    group.add(crownPivot);
    return { kind: "crown", pivot: crownPivot, baseY, s };
  }

  return null;
}

/**
 * 为任意 3D 皮肤注入键盘主题换色与头部轻量配饰系统（零入侵原角色网格）。
 */
export function createThemeController({
  skinId,
  head,
  boardBase,
  boardDeck = null,
  wheel = null,
  keyList = [],
  capMesh = null,
  hitColor,
  modLabels,
  accentLabels,
  anchor,
  onAccessoryChange = null,
}) {
  const origBoard = boardBase?.material?.color?.clone?.() || null;
  const origDeck = boardDeck?.material?.color?.clone?.() || null;
  const origWheel = wheel?.material?.color?.clone?.() || null;
  const origHit = hitColor?.clone?.() || null;
  const origKeys = keyList.map((k) => k.base.clone());

  const accessoryGroup = new THREE.Group();
  accessoryGroup.name = `vibepaw-accessory-${skinId}`;
  head?.add(accessoryGroup);

  let activeTheme = null;
  let animHandle = null;
  let lastHeadwear = resolveHeadwearState(skinId, "none");

  function apply(rawTheme) {
    const theme = normalizeTheme(rawTheme);
    activeTheme = theme;
    const kb = theme?.keyboard || null;

    if (boardBase?.material?.color && origBoard) {
      boardBase.material.color.copy(kb?.board ? new THREE.Color(kb.board) : origBoard);
    }
    if (boardDeck?.material?.color && origDeck) {
      boardDeck.material.color.copy(kb?.deck ? new THREE.Color(kb.deck) : origDeck);
    }
    if (wheel?.material?.color && origWheel) {
      wheel.material.color.copy(kb?.accent ? new THREE.Color(kb.accent) : origWheel);
    }
    if (hitColor && origHit) {
      hitColor.copy(kb?.hit ? new THREE.Color(kb.hit) : origHit);
    }

    keyList.forEach((k, idx) => {
      if (!kb) {
        k.base.copy(origKeys[idx]);
      } else {
        const isAcc = accentLabels?.has?.(k.label);
        const isMod = modLabels?.has?.(k.label);
        const hex = isAcc ? kb.accent : isMod ? kb.mod : kb.key;
        if (hex) k.base.set(hex);
        else k.base.copy(origKeys[idx]);
      }
      const nextColor = k.lit && hitColor ? hitColor : k.base;
      if (capMesh) {
        capMesh.setColorAt(idx, nextColor);
      } else if (k.capMat?.color) {
        k.capMat.color.copy(nextColor);
      }
    });
    if (capMesh?.instanceColor) {
      capMesh.instanceColor.needsUpdate = true;
    }

    const accType = theme?.accessory || "none";
    lastHeadwear = resolveHeadwearState(skinId, accType);
    animHandle = buildAccessory(
      accessoryGroup,
      accType,
      theme?.accessoryColor || "#38bdf8",
      anchor || {},
    );
    onAccessoryChange?.(lastHeadwear);
    return activeTheme;
  }

  function update(t) {
    if (!animHandle) return;
    if (animHandle.kind === "halo" && animHandle.pivot) {
      animHandle.pivot.position.y = animHandle.baseY + Math.sin(t * 2.6) * 0.03 * (animHandle.s || 1);
      animHandle.pivot.rotation.y = t * 0.7;
    } else if (animHandle.kind === "crown" && animHandle.pivot) {
      animHandle.pivot.position.y = animHandle.baseY + Math.sin(t * 2.1) * 0.012 * (animHandle.s || 1);
    }
  }

  function dispose() {
    disposeGroup(accessoryGroup);
    head?.remove(accessoryGroup);
    animHandle = null;
    lastHeadwear = resolveHeadwearState(skinId, "none");
    onAccessoryChange?.(lastHeadwear);
  }

  return {
    apply,
    get: () => activeTheme,
    getHeadwearState: () => lastHeadwear,
    update,
    dispose,
  };
}

/**
 * 3D 键鼠平滑展开 / 收起弹簧过渡控制器（全 8 套 3D 角色共享）。
 * 采用 apply() -> renderer.render() -> restore() 无入侵包装，绝不干扰各角色原有的 IK 爪子定位与命中检测。
 */
export function createKeyboardReveal(board, mouse) {
  let val = null;
  let vel = 0;
  let saved = null;

  function apply(targetVisible, dt, instant = false) {
    const target = targetVisible ? 1 : 0;
    if (val === null || instant) {
      val = target;
      vel = 0;
    } else {
      const rawDt = Number.isFinite(dt) ? dt : 0.016;
      const stepDt = rawDt > 0 ? Math.min(rawDt, 0.032) : 0;
      if (stepDt > 0) {
        // 唤出：轻弹性欢快跃出（约 3~4% 柔和回弹）；收起：临界阻尼无回弹丝滑隐入
        const k = target > 0.5 ? 210 : 165;
        const d = target > 0.5 ? 18.2 : 26.2;
        vel += ((target - val) * k - vel * d) * stepDt;
        val += vel * stepDt;
        if (target === 0 && val <= 0.004 && Math.abs(vel) < 0.04) {
          val = 0;
          vel = 0;
        } else if (target === 1 && Math.abs(1 - val) <= 0.003 && Math.abs(vel) < 0.04) {
          val = 1;
          vel = 0;
        }
      }
    }

    if (val <= 0.004) {
      if (board) board.visible = false;
      if (mouse) mouse.visible = false;
      saved = null;
      return false;
    }

    if (board) board.visible = true;
    if (mouse) mouse.visible = true;

    if (Math.abs(1 - val) <= 0.003 && vel === 0) {
      saved = null;
      return true;
    }

    saved = {
      by: board ? board.position.y : 0,
      brx: board ? board.rotation.x : 0,
      bsx: board ? board.scale.x : 1,
      bsy: board ? board.scale.y : 1,
      bsz: board ? board.scale.z : 1,
      my: mouse ? mouse.position.y : 0,
      mrx: mouse ? mouse.rotation.x : 0,
      msx: mouse ? mouse.scale.x : 1,
      msy: mouse ? mouse.scale.y : 1,
      msz: mouse ? mouse.scale.z : 1,
    };

    const u = Math.max(0.001, Math.min(1.08, val));
    const hidden = Math.max(0, 1 - u);
    const over = Math.max(0, u - 1);
    if (board) {
      const uClamped = Math.min(1, u);
      const sXZ = (0.02 + 0.98 * Math.pow(uClamped, 0.65)) * (1 + over * 0.65);
      const sY = 0.02 + 0.98 * u;
      board.scale.set(saved.bsx * sXZ, saved.bsy * sY, saved.bsz * sXZ);
      board.position.y = saved.by - hidden * 0.68;
      board.rotation.x = saved.brx + hidden * 0.34;
    }
    if (mouse) {
      // 鼠标比键盘慢半拍轻盈跟出，收起时同步隐入，层次更灵动
      const um = target > 0.5
        ? Math.max(0, Math.min(1.08, (val - 0.14) / 0.86))
        : u;
      if (um <= 0.008) {
        mouse.visible = false;
      } else {
        const umClamped = Math.min(1, um);
        const mOver = Math.max(0, um - 1);
        const mHidden = Math.max(0, 1 - um);
        const msXZ = (0.02 + 0.98 * Math.pow(umClamped, 0.65)) * (1 + mOver * 0.75);
        const msY = 0.02 + 0.98 * um;
        mouse.scale.set(saved.msx * msXZ, saved.msy * msY, saved.msz * msXZ);
        mouse.position.y = saved.my - mHidden * 0.60;
        mouse.rotation.x = saved.mrx + mHidden * 0.28;
      }
    }
    return true;
  }

  function restore() {
    if (!saved) return;
    if (board) {
      board.position.y = saved.by;
      board.rotation.x = saved.brx;
      board.scale.set(saved.bsx, saved.bsy, saved.bsz);
    }
    if (mouse) {
      mouse.position.y = saved.my;
      mouse.rotation.x = saved.mrx;
      mouse.scale.set(saved.msx, saved.msy, saved.msz);
    }
    saved = null;
  }

  return { apply, restore };
}

// 根据脸部与描边色推导遮眼时的清晰手部描边色：已有足够对比度时保留原色，
// 浅色/深色低对比度配色下沿原色相柔和加深或提亮，避免在浅色工坊角色上突兀变纯黑。
export function deriveCoverInkColor(faceColor, outlineColor) {
  const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const ink = outlineColor.clone();
  const faceL = lum(faceColor);
  if (contrast(faceL, lum(ink)) >= 3.0) return ink;

  const faceHsl = { h: 0, s: 0, l: 0 };
  const outHsl = { h: 0, s: 0, l: 0 };
  faceColor.getHSL(faceHsl);
  ink.getHSL(outHsl);
  const h = outHsl.s >= 0.04 ? outHsl.h : faceHsl.h;
  const s = Math.min(Math.max(outHsl.s, faceHsl.s * 0.65), 0.34);
  const darken = faceL > 0.18;
  const candidate = new THREE.Color();
  for (let step = 0; step <= 40; step++) {
    const l = darken ? 0.56 - step * 0.011 : 0.44 + step * 0.011;
    candidate.setHSL(h, s, THREE.MathUtils.clamp(l, 0.08, 0.90));
    if (contrast(faceL, lum(candidate)) >= 3.4) return candidate;
  }
  return candidate.setHex(darken ? 0x3b3330 : 0xd6d3cb);
}

// 两段前肢共用一枚模板值：遮眼时脸允许描边通过，肘关节的内部交界仍会被裁掉。
export function createPlushArmOutline(limbOutline, armFill, addStencilPart) {
  const material = limbOutline.clone();
  const bodyRef = armFill.stencilRef;
  const coverRef = 5; // 身体为 1，蝴蝶结及其褶、结心使用 2～4。
  const trackedParts = [];
  material.uniforms.uCover = { value: 0 };
  material.vertexShader = `
    uniform float uThickness;
    uniform float uCover;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vec3 restOffset = mat3(modelViewMatrix) * normalize(normal) * uThickness;
      // 手肘和前臂有不同的非均匀缩放，用视图空间宽度保持脸前的线条连续；
      // 遮眼时微向前推视图深度，避免贴脸/贴胸时背面轮廓线被脸颊或躯干深度截断。
      vec3 coverOffset = normalize(normalMatrix * normal) * 0.028;
      mv.xyz += mix(restOffset, coverOffset, uCover);
      mv.z += 0.045 * uCover;
      gl_Position = projectionMatrix * mv;
    }
  `;
  function addPart(parent, geometry, hitMeshes) {
    const part = addStencilPart(parent, geometry, armFill, material, hitMeshes);
    if (part && Array.isArray(part.children)) {
      for (const child of part.children) {
        if (child && (child.material === armFill || child.material === material)) {
          trackedParts.push({
            mesh: child,
            isOutline: child.material === material,
            baseOrder: child.renderOrder ?? (child.material === material ? 2 : 1),
          });
        }
      }
    }
    return part;
  }
  function update(cover) {
    const weight = THREE.MathUtils.smoothstep(cover, 0.03, 0.35);
    material.uniforms.uCover.value = weight;
    if (armFill.uniforms?.uCover) armFill.uniforms.uCover.value = weight;
    material.stencilRef = armFill.stencilRef = weight > 0 ? coverRef : bodyRef;
    for (const item of trackedParts) {
      item.mesh.renderOrder = weight > 0 ? (item.isOutline ? 11 : 10) : item.baseOrder;
    }
  }
  return { addPart, update };
}

// 短臂玩偶平时用整条手臂伸向键盘。遮眼时肩膀仍连在身体上，肘移到脸前，圆爪盖住对应的眼睛。
export function createPlushArmPose({ camera, upper, eye, shoulder, elbow, upperArm, forearm, armLength }) {
  const up = new THREE.Vector3(0, 1, 0);
  const direction = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const armRoot = new THREE.Vector3();
  const eyePoint = new THREE.Vector3();
  const head = eye.parent;

  return (target, maxStretch, cover = 0) => {
    direction.subVectors(target, shoulder);
    direction.clampLength(armLength * 0.88, armLength * maxStretch);
    tip.copy(shoulder).add(direction);
    forearm.position.copy(shoulder);
    upperArm.visible = cover > 0.001;

    if (upperArm.visible) {
      forearm.position.lerp(elbow, cover);
      armRoot.copy(shoulder);
      armRoot.y -= 0.20 * cover;
      armRoot.z += 0.22 * cover;
      direction.subVectors(forearm.position, armRoot);
      const length = direction.length();
      upperArm.position.copy(armRoot).addScaledVector(direction, 0.5);
      upperArm.quaternion.setFromUnitVectors(up, direction.divideScalar(length));
      const radius = 0.12 * Math.min(1, cover * 5);
      upperArm.scale.set(radius, length * 0.5 + radius * 0.85, radius);

      eyePoint.copy(eye.position);
      // 从眼窝向镜头方向留出爪厚，抬头与侧视时仍将手保持在脸前并遮住双眼。
      head.worldToLocal(camera.getWorldPosition(direction)).sub(eyePoint).normalize();
      direction.x = THREE.MathUtils.clamp(direction.x, -0.45, 0.45);
      direction.y = THREE.MathUtils.clamp(direction.y, -0.45, 0.7);
      direction.z = Math.max(direction.z, 0.75);
      eyePoint.addScaledVector(direction.normalize(), 0.23);
      upper.worldToLocal(head.localToWorld(eyePoint));
      // 爪尖前约六分之一处最宽，令这一段对准闭眼线。
      eyePoint.sub(elbow).multiplyScalar(1.2).add(elbow);
      tip.lerp(eyePoint, cover);
      tip.z += Math.sin(Math.PI * cover) * 0.45;
    }

    direction.subVectors(tip, forearm.position);
    const length = direction.length();
    if (length > 1e-5) forearm.quaternion.setFromUnitVectors(up, direction.divideScalar(length));
    const sy = Math.max(0.88, length / armLength);
    // 轻度伸展时保持圆润粗细补偿，杜绝 Q 版玩偶短手拉长变细；遮眼态保持原宽以维持眼罩贴合。
    const sxz = cover > 0.001 ? 1 : 1 + Math.max(0, sy - 1) * 0.22;
    forearm.scale.set(sxz, sy, sxz);
  };
}

// Six axial, twelve diagonal and eight octant extrema are actual vertices;
// projecting the eight corners of a mesh box would measure empty space for
// rounded heads and could push a true peek entirely off its clipping rim.
const peekSupportCache = new WeakMap();
const peekSupportAxes = [];
for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
  if (x > 0 || (x === 0 && y > 0) || (x === 0 && y === 0 && z > 0)) peekSupportAxes.push([x, y, z]);
}
function peekSupportVertices(position) {
  const version = position.version ?? position.data?.version ?? 0;
  const cached = peekSupportCache.get(position);
  if (cached && cached.version === version) return cached.indices;
  if (!position.count) return [];
  const octants = peekSupportAxes.length;
  const highs = new Float64Array(octants).fill(-Infinity), lows = new Float64Array(octants).fill(Infinity);
  const hiIndex = new Uint32Array(octants), loIndex = new Uint32Array(octants);
  let hx = -Infinity, hy = -Infinity, hz = -Infinity, lx = Infinity, ly = Infinity, lz = Infinity;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    hx = Math.max(hx, x); hy = Math.max(hy, y); hz = Math.max(hz, z);
    lx = Math.min(lx, x); ly = Math.min(ly, y); lz = Math.min(lz, z);
  }
  const iw = 1 / Math.max(hx - lx, 1e-5), ih = 1 / Math.max(hy - ly, 1e-5), id = 1 / Math.max(hz - lz, 1e-5);
  for (let i = 0; i < position.count; i++) {
    const x = (position.getX(i) - lx) * iw, y = (position.getY(i) - ly) * ih, z = (position.getZ(i) - lz) * id;
    for (let j = 0; j < octants; j++) {
      const [a, b, c] = peekSupportAxes[j];
      const v = a * x + b * y + c * z;
      if (v > highs[j]) { highs[j] = v; hiIndex[j] = i; }
      if (v < lows[j]) { lows[j] = v; loIndex[j] = i; }
    }
  }
  const indices = [...new Set([...hiIndex, ...loIndex])];
  peekSupportCache.set(position, { version, indices });
  return indices;
}

// Body mesh vertices are read only for a drop. Cached head support vertices
// are used for the inexpensive, deliberately partial Windows peek silhouette.
function createPeekProjection(camera, modelRoot, faceRoot, canvas) {
  const clipMatrix = new THREE.Matrix4(), viewMatrix = new THREE.Matrix4(), translation = new THREE.Matrix4();
  const vertex = new THREE.Vector3(), corners = [];
  let exposedFace = null;
  const dimensions = () => [canvas.clientWidth || 1, canvas.clientHeight || 1];
  function collect(root, exact, visit) {
    camera.updateMatrixWorld();
    root.updateWorldMatrix(true, true);
    viewMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    root.traverseVisible((mesh) => {
      if (!mesh.isMesh || !mesh.geometry?.attributes?.position) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (!materials.some((m) => m?.visible !== false && m?.colorWrite !== false && m?.opacity > 0)) return;
      clipMatrix.multiplyMatrices(viewMatrix, mesh.matrixWorld);
      const e = clipMatrix.elements;
      const emit = (x, y, z) => {
        const w = e[3] * x + e[7] * y + e[11] * z + e[15];
        if (w <= 0) return;
        visit(e[0] * x + e[4] * y + e[8] * z + e[12],
          e[1] * x + e[5] * y + e[9] * z + e[13], w);
      };
      const p = mesh.geometry.attributes.position;
      if (exact || mesh.isSkinnedMesh || mesh.morphTargetInfluences) {
        for (let i = 0; i < p.count; i++) {
          if (mesh.isSkinnedMesh || mesh.morphTargetInfluences) {
            mesh.getVertexPosition(i, vertex);
            emit(vertex.x, vertex.y, vertex.z);
          } else {
            emit(p.getX(i), p.getY(i), p.getZ(i));
          }
        }
      } else {
        for (const i of peekSupportVertices(p)) emit(p.getX(i), p.getY(i), p.getZ(i));
      }
    });
  }

  function boundsFor(project) {
    const [width, height] = dimensions();
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    project((x, y, w) => {
      if (!Number.isFinite(x + y + w) || w <= 0) return;
      const u = (x / w + 1) * width / 2, v = (1 - y / w) * height / 2;
      left = Math.min(left, u); top = Math.min(top, v);
      right = Math.max(right, u); bottom = Math.max(bottom, v);
    });
    return left < right && top < bottom ? { left, top, right, bottom } : null;
  }

  function constrainPeekFace(viewport, side) {
    corners.length = 0;
    collect(faceRoot, false, (x, y, w) => corners.push(x, y, w));
    if (!corners.length) return;
    if (modelRoot.parent) translation.multiplyMatrices(viewMatrix, modelRoot.parent.matrixWorld);
    else translation.copy(viewMatrix);
    const e = translation.elements;
    const [width, height] = dimensions();
    const visibleArea = viewport ?? { left: 0, top: 0, right: 1, bottom: 1 };
    const raw = boundsFor((visit) => {
      for (let i = 0; i < corners.length; i += 3) visit(corners[i], corners[i + 1], corners[i + 2]);
    });
    if (!raw) return;
    // Keep the original edge lean, grip and peeking actions, with a small
    // possible tuck on just the wall side. Never shift the whole head into
    // view to erase the effect, or cut more than 14% of its projected width.
    const tuck = 0.14 * (raw.right - raw.left) * 2 / width;
    const padX = 4 / width, padY = 4 / height;
    const [left, right, bottom, top] = [
      2 * visibleArea.left - 1 + (side === "left" ? -tuck : padX),
      2 * visibleArea.right - 1 + (side === "right" ? tuck : -padX),
      1 - 2 * visibleArea.bottom + padY, 1 - 2 * visibleArea.top - padY,
    ];
    function fit(axis, lo, hi, base) {
      const slope = e[base + axis], wSlope = e[base + 3];
      const a = slope - lo * wSlope, b = slope - hi * wSlope;
      if (lo >= hi || a <= 1e-6 || b <= 1e-6) return 0;
      let minMove = -Infinity, maxMove = Infinity;
      for (let i = 0; i < corners.length; i += 3) {
        const c = corners[i + axis], w = corners[i + 2];
        minMove = Math.max(minMove, (lo * w - c) / a);
        maxMove = Math.min(maxMove, (hi * w - c) / b);
      }
      const move = minMove <= maxMove ? Math.min(maxMove, Math.max(minMove, 0)) : (minMove + maxMove) / 2;
      if (Math.abs(move) > 1e-6) for (let i = 0; i < corners.length; i += 3) {
        corners[i] += move * e[base];
        corners[i + 1] += move * e[base + 1];
        corners[i + 2] += move * wSlope;
      }
      return move;
    }
    modelRoot.position.y += fit(1, bottom, top, 4);
    modelRoot.position.x += fit(0, left, right, 0);
    const posed = boundsFor((visit) => {
      for (let i = 0; i < corners.length; i += 3) visit(corners[i], corners[i + 1], corners[i + 2]);
    });
    if (!posed) return;
    exposedFace = {
      left: Math.max(posed.left, visibleArea.left * width),
      top: Math.max(posed.top, visibleArea.top * height),
      right: Math.min(posed.right, visibleArea.right * width),
      bottom: Math.min(posed.bottom, visibleArea.bottom * height),
    };
    if (exposedFace.left >= exposedFace.right || exposedFace.top >= exposedFace.bottom) exposedFace = null;
  }

  return {
    bounds: () => boundsFor((visit) => collect(modelRoot, true, visit)),
    head: () => boundsFor((visit) => collect(faceRoot, true, visit)),
    exposedFace: () => exposedFace,
    clear: () => { exposedFace = null; },
    constrainPeekFace,
  };
}

/**
 * 3D 屏幕边缘攀附交互控制器：计算相机视锥屏幕边界并驱动抓边、探头、挥手、缩头与敲击动画。
 */
export function createEdgePeekController(opts = {}) {
  const {
    camera,
    modelRoot,
    faceRoot,
    canvas,
    petZ = -0.22,
    petScale = 1.0,
    basePoke = 0.04,
    liftY = 0.14,
    leanZ = 0.28,
    turnY = 0.28,
    headTurn = 0.32,
    upperGripY = 1.24,
    lowerGripY = 0.74,
    gripInsetUpper = 0.12,
    gripInsetLower = 0.20,
    gripFwdZ = 0.72,
    lowerFwdZ = 0.78,
    waveOutX = 1.24,
    waveY = 1.38,
    waveZ = 0.72,
    maxReach = 0.78,
    shortArmGrip = false,
    followLean = false,
    waveAmpX = 0.10,
    waveAmpY = 0.06,
  } = opts;

  const PEEK_ACTS = ["spy_lean", "edge_wave", "shy_duck", "edge_tap"];
  const projection = modelRoot && faceRoot && canvas && camera
    ? createPeekProjection(camera, modelRoot, faceRoot, canvas) : null;
  const _ndc = new THREE.Vector3();
  const _ray = new THREE.Vector3();
  const _wPt = new THREE.Vector3();
  const _wavePt = new THREE.Vector3();
  const _shDelta = new THREE.Vector3();

  let activeSide = "left";
  let amt = 0;
  let vel = 0;
  let hoverAmt = 0;
  let actKind = null;
  let actStart = -1e9;
  let actDur = 2300;
  let actNextAt = 0;
  let lastActIdx = -1;

  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }

  function wallXAtZ(sideSign, z) {
    if (!camera) return sideSign * 2.5;
    camera.updateMatrixWorld();
    _ndc.set(sideSign, 0, 0.5).unproject(camera);
    _ray.subVectors(_ndc, camera.position);
    const dz = Math.abs(_ray.z) > 1e-5 ? _ray.z : -1;
    const tPlane = (z - camera.position.z) / dz;
    return camera.position.x + _ray.x * tPlane;
  }

  function dampSpring(v, vVel, target, freq, dt) {
    const f = 1 + 2 * dt * freq;
    const oo = freq * freq;
    const hoo = dt * oo;
    const hhoo = dt * hoo;
    const inv = 1 / (f + hhoo);
    return [(f * v + dt * vVel + hhoo * target) * inv, (vVel + hoo * (target - v)) * inv];
  }

  function update(state = {}, dt = 0.016, t = performance.now(), extra = {}) {
    const rawSide = state.peekSide === "left" || state.peekSide === "right" ? state.peekSide : null;
    const peeking = !!rawSide;
    if (peeking) activeSide = rawSide;
    else if (amt < 0.002) hoverAmt = 0;

    const targetAmt = peeking ? 1 : 0;
    if (!peeking && state.peekDetached) {
      // A pulled-out pet is back on the desk now, not halfway inside the
      // old edge until the normal peek animation has played out.
      amt = vel = hoverAmt = 0;
    } else {
      [amt, vel] = dampSpring(amt, vel, targetAmt, peeking ? 10.5 : 12.0, dt);
    }
    if (!peeking && amt < 0.002 && Math.abs(vel) < 0.02) {
      amt = 0;
      vel = 0;
      actKind = null;
      actNextAt = 0;
    } else if (peeking && Math.abs(1 - amt) < 0.002 && Math.abs(vel) < 0.02) {
      amt = 1;
      vel = 0;
    }

    const asleep = !!extra.asleep || (state.sleep || 0) > 0.5;
    const grabbed = !!state.grabbed;
    const shielding = !!state.shield && !asleep && !grabbed;
    const rhythmBeat = clamp(state.rhythmBeat || 0, 0, 1);
    const rhythmActive = peeking && (!!state.rhythmActive || rhythmBeat > 0.02);
    const wantHover = peeking && !!state.peekHover && !asleep && !grabbed && !shielding;
    const easeHover = 1 - Math.exp(-dt * (wantHover ? 11 : 7.5));
    hoverAmt += ((wantHover ? 1 : 0) - hoverAmt) * easeHover;

    const dbg = state.peekActDebug;
    let curAct = null;
    let actU = 0;
    let actEnv = 0;
    if (peeking && dbg && typeof dbg.kind === "string") {
      curAct = dbg.kind;
      actU = clamp(dbg.u ?? 0.5, 0, 1);
      actEnv = Math.sin(actU * Math.PI);
    } else if (peeking && amt > 0.72 && !asleep && !grabbed && !shielding && hoverAmt < 0.25 && !rhythmActive && !state.ai?.waiting) {
      if (!actNextAt) actNextAt = t + 3600 + Math.random() * 2600;
      if (!actKind && t >= actNextAt) {
        let idx = Math.floor(Math.random() * PEEK_ACTS.length);
        if (idx === lastActIdx) idx = (idx + 1) % PEEK_ACTS.length;
        lastActIdx = idx;
        actKind = PEEK_ACTS[idx];
        actStart = t;
        actDur = actKind === "shy_duck" ? 2400 : actKind === "edge_tap" ? 1900 : 2300;
      }
      if (actKind) {
        const u = (t - actStart) / actDur;
        if (u >= 1) {
          actKind = null;
          actNextAt = t + 5000 + Math.random() * 4000;
        } else {
          curAct = actKind;
          actU = u;
          actEnv = Math.sin(u * Math.PI);
        }
      }
    } else if (!peeking) {
      actKind = null;
    }

    const blend = clamp(amt, 0, 1);
    const sideSign = activeSide === "left" ? -1 : 1;
    const outDir = -sideSign;
    const spyAmt = curAct === "spy_lean" ? actEnv : 0;
    const duckAmt = curAct === "shy_duck" ? actEnv : 0;
    const waveAmt = clamp(Math.max(hoverAmt, curAct === "edge_wave" ? actEnv : 0), 0, 1);
    const tapBeat = curAct === "edge_tap"
      ? Math.max(0, Math.sin(actU * Math.PI * 6)) * actEnv
      : rhythmActive ? rhythmBeat : 0;
    const leanAmt = hoverAmt * 0.16 + spyAmt * 0.18 - duckAmt * 0.14 + rhythmBeat * 0.05;

    const viewport = state.peekViewport;
    const wallSideNdc = viewport ? 2 * viewport[activeSide] - 1 : sideSign;
    const rootX = blend > 0.001 ? wallXAtZ(wallSideNdc, petZ) + outDir * (basePoke + leanAmt) : 0;
    const rootY = liftY + Math.sin(t / 950) * 0.018 - duckAmt * 0.12 + tapBeat * 0.032;
    const rootRotY = -outDir * (turnY - hoverAmt * 0.06 + duckAmt * 0.06);
    const rootRotZ = -outDir * (leanZ + spyAmt * 0.06 + hoverAmt * 0.04 - duckAmt * 0.08 + Math.sin(t / 1350) * 0.018);

    const lookSign = curAct === "spy_lean" ? Math.sin(actU * Math.PI * 2) * 0.14 : 0;
    const curHeadTurn = outDir * (headTurn + spyAmt * 0.12 - duckAmt * 0.08 + tapBeat * 0.05) + lookSign + Math.sin(t / 2400) * 0.035;
    const curHeadTilt = outDir * (0.09 + hoverAmt * 0.06 + (curAct === "edge_wave" ? actEnv * 0.07 : 0) - duckAmt * 0.05) + Math.sin(t / 3000) * 0.025;
    const curHeadNod = -0.02 + tapBeat * 0.08 - hoverAmt * 0.04 + duckAmt * 0.07;

    const gazeX = clamp(outDir * (0.16 + spyAmt * 0.06 + (curAct === "spy_lean" ? Math.sin(actU * Math.PI * 2) * 0.08 : 0)), -0.24, 0.24);
    const gazeY = clamp(-0.04 + (rhythmActive ? rhythmBeat * 0.05 : 0) + (hoverAmt > 0.2 ? 0.03 : 0), -0.24, 0.13);
    const legSwing = Math.sin(t / 460) * (0.08 + hoverAmt * 0.08 + rhythmBeat * 0.12) + hoverAmt * 0.14;

    function getPawTarget(side, localObj, shoulderLocal, outVec, reachLimit = maxReach) {
      const wallSide = sideSign < 0 ? "L" : "R";
      const leanShift = followLean ? leanAmt : 0;
      const wz = petZ + (side === wallSide ? gripFwdZ : lowerFwdZ);
      const wxEdge = wallXAtZ(wallSideNdc, wz);
      if (side === wallSide) {
        _wPt.set(
          wxEdge + outDir * (gripInsetUpper + leanShift),
          (upperGripY - duckAmt * 0.05 + Math.sin(t / 1100) * 0.012) * petScale,
          wz,
        );
      } else {
        _wPt.set(
          wxEdge + outDir * (gripInsetLower + leanShift - tapBeat * 0.14),
          (lowerGripY + tapBeat * 0.09 + Math.sin(t / 900) * 0.012) * petScale,
          wz,
        );
        if (waveAmt > 0.01) {
          const wuz = petZ + waveZ;
          const wxWaveBase = wallXAtZ(wallSideNdc, wuz);
          _wavePt.set(
            wxWaveBase + outDir * (waveOutX + leanShift + Math.sin(t / 85) * waveAmpX * waveAmt),
            (waveY + Math.cos(t / 85) * waveAmpY * waveAmt) * petScale,
            wuz,
          );
          _wPt.lerp(_wavePt, waveAmt);
        }
      }
      localObj.worldToLocal(outVec.copy(_wPt));
      if (shortArmGrip && side === wallSide) {
        // 宽脸玩偶的贴墙爪留在同侧肩下，避开下巴。
        const sign = side === "L" ? -1 : 1;
        outVec.x = sign * Math.max(sign * shoulderLocal.x - 0.06, sign * outVec.x);
        outVec.y = Math.min(outVec.y, shoulderLocal.y - 0.25);
      }
      _shDelta.subVectors(outVec, shoulderLocal);
      const d = _shDelta.length();
      if (d > reachLimit && d > 1e-5) {
        _shDelta.multiplyScalar(reachLimit / d);
        outVec.copy(shoulderLocal).add(_shDelta);
      }
      return outVec;
    }

    return {
      amt: blend,
      active: blend > 0.01,
      peeking,
      side: activeSide,
      sideSign,
      outDir,
      hoverAmt,
      act: curAct,
      actU,
      actEnv,
      waveAmt,
      tapBeat,
      duckAmt,
      spyAmt,
      leanAmt,
      rootX,
      rootY,
      rootRotY,
      rootRotZ,
      headTurn: curHeadTurn,
      headTilt: curHeadTilt,
      headNod: curHeadNod,
      gazeX,
      gazeY,
      happyBoost: clamp(hoverAmt * 0.85 + (curAct === "edge_wave" ? actEnv * 0.75 : 0), 0, 1),
      legSwing,
      getPawTarget,
    };
  }

  function measurePeekFace(state) {
    if (!projection) return;
    projection.clear();
    if (state.peekLimitCrop && state.peekSide) projection.constrainPeekFace(state.peekViewport, state.peekSide);
  }
  return {
    update, wallXAtZ, measurePeekFace,
    visiblePetBounds: () => projection?.bounds() ?? null,
    visibleHeadBounds: () => projection?.head() ?? null,
    peekFaceBounds: () => projection?.exposedFace() ?? null,
  };
}

/* ==================== 共享高工艺 3D 设计师无线鼠标生成器 ==================== */

const DM_RZ = 0.340;
const DM_RX_BASE = 0.214;
const DM_SKIRT_Y = 0.038;
const DM_LIGHT_DIR = new THREE.Vector3(0.08, 0.56, 0.82).normalize();

function dmClamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function dmSmooth(a, b, v) {
  const t = dmClamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function dmWidthFactor(uz) {
  return (
    1.0 +
    0.075 * dmSmooth(0.15, -0.75, uz) -
    0.045 * Math.exp(-(((uz - 0.10) / 0.34) ** 2)) -
    0.11 * dmSmooth(0.25, 0.96, uz)
  );
}

function dmArchH(uz) {
  return 0.228 * (1 - 0.34 * dmSmooth(-0.22, 0.95, uz));
}

function dmEvalUpperY(x, z) {
  const uz = dmClamp(z / DM_RZ, -0.995, 0.995);
  const rx = DM_RX_BASE * dmWidthFactor(uz);
  const ux = dmClamp(x / rx, -0.995, 0.995);
  const uy = Math.sqrt(Math.max(0.0001, 1 - ux * ux - uz * uz));
  return DM_SKIRT_Y + Math.pow(uy, 0.86) * (dmArchH(uz) - DM_SKIRT_Y);
}

function dmWeldSeamNormals(geo, wSeg, hSeg) {
  const nor = geo.attributes.normal;
  for (let j = 0; j <= hSeg; j++) {
    const i0 = j * (wSeg + 1);
    const i1 = i0 + wSeg;
    const nx = nor.getX(i0) + nor.getX(i1);
    const ny = nor.getY(i0) + nor.getY(i1);
    const nz = nor.getZ(i0) + nor.getZ(i1);
    const len = Math.hypot(nx, ny, nz) || 1;
    nor.setXYZ(i0, nx / len, ny / len, nz / len);
    nor.setXYZ(i1, nx / len, ny / len, nz / len);
  }
  nor.needsUpdate = true;
}

function dmCreateShellGeo(isLow) {
  const wSeg = isLow ? 22 : 34;
  const hSeg = isLow ? 16 : 22;
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const len = Math.hypot(vx, vy, vz) || 1;
    const ux = vx / len;
    const uy = vy / len;
    const uz = vz / len;
    const z = uz * DM_RZ;
    const rx = DM_RX_BASE * dmWidthFactor(uz);
    const x = ux * rx;
    const archH = dmArchH(uz);
    const y =
      uy >= 0
        ? DM_SKIRT_Y + Math.pow(uy, 0.86) * (archH - DM_SKIRT_Y)
        : DM_SKIRT_Y * (1 - Math.pow(-uy, 0.68));
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  dmWeldSeamNormals(geo, wSeg, hSeg);
  return geo;
}

function dmCreateRimGeo(shellGeo, thickness = 0.016) {
  const rimGeo = shellGeo.clone();
  const pos = rimGeo.attributes.position;
  const nor = rimGeo.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + nor.getX(i) * thickness;
    const y = Math.max(-0.008, pos.getY(i) + nor.getY(i) * thickness);
    const z = pos.getZ(i) + nor.getZ(i) * thickness;
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  return rimGeo;
}

function dmRoundedSlab(w, d, r, height, curveSegments = 6) {
  const shape = new THREE.Shape();
  const x = w / 2;
  const y = d / 2;
  const rad = Math.min(r, x, y);
  shape.moveTo(-x + rad, -y);
  shape.lineTo(x - rad, -y);
  shape.quadraticCurveTo(x, -y, x, -y + rad);
  shape.lineTo(x, y - rad);
  shape.quadraticCurveTo(x, y, x - rad, y);
  shape.lineTo(-x + rad, y);
  shape.quadraticCurveTo(-x, y, -x, y - rad);
  shape.lineTo(-x, -y + rad);
  shape.quadraticCurveTo(-x, -y, -x + rad, -y);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function dmHexToSrgb(val) {
  let n = 0xffffff;
  if (typeof val === "number") {
    n = val >>> 0;
  } else if (typeof val === "string") {
    const clean = val.trim().replace(/^#/, "");
    n = clean.length === 3
      ? parseInt(clean.replace(/(.)/g, "$1$1"), 16)
      : parseInt(clean.slice(0, 6), 16);
  }
  if (!Number.isFinite(n)) n = 0xffffff;
  return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function dmShadeTriplet(hex, shadeMul = 0.86, hiMix = 0.28) {
  const base = dmHexToSrgb(hex);
  const shade = new THREE.Vector3(base.x * shadeMul, base.y * shadeMul * 0.96, base.z * shadeMul * 0.90);
  const hi = base.clone().lerp(new THREE.Vector3(1, 1, 1), hiMix);
  const rim = new THREE.Vector3(base.x * shadeMul * 0.92, base.y * shadeMul * 0.86, base.z * shadeMul * 0.78);
  return { base, shade, hi, rim };
}

const DM_GLSL_SHADE = `
float aa(float d) { float w = fwidth(d) + 1e-4; return smoothstep(-w, w, d); }
vec3 shadeVinyl(vec3 baseCol, vec3 shadeCol, vec3 hiCol, vec3 rimCol, float ndl, float ndv, float rimAmt) {
  float lit = smoothstep(-0.46, 0.36, ndl);
  float spec = smoothstep(0.55, 0.94, ndl);
  vec3 c = mix(shadeCol, baseCol, lit * 0.85 + 0.15);
  c = mix(c, hiCol, spec * 0.22);
  float rim = pow(1.0 - max(ndv, 0.0), 3.0);
  c = mix(c, rimCol, rim * rimAmt);
  return c;
}
`;

function dmCreateVelvetMat(hex, rimAmt = 0.18, shadeMul = 0.84, hiMix = 0.28) {
  const t = dmShadeTriplet(hex, shadeMul, hiMix);
  return new THREE.ShaderMaterial({
    uniforms: {
      uLightDir: { value: DM_LIGHT_DIR },
      uBase: { value: t.base },
      uShade: { value: t.shade },
      uHi: { value: t.hi },
      uRim: { value: t.rim },
      uRimAmt: { value: rimAmt },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vNormalView = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uLightDir;
      uniform vec3 uBase;
      uniform vec3 uShade;
      uniform vec3 uHi;
      uniform vec3 uRim;
      uniform float uRimAmt;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      ${DM_GLSL_SHADE}
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float ndv = max(dot(n, v), 0.0);
        vec3 col = shadeVinyl(uBase, uShade, uHi, uRim, ndl, ndv, uRimAmt);
        gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function dmCreateMouseShellMat(pal) {
  const skirt = dmShadeTriplet(pal.skirt, 0.85, 0.24);
  const palm = dmShadeTriplet(pal.palm, 0.87, 0.30);
  const btn = dmShadeTriplet(pal.button, 0.89, 0.35);
  return new THREE.ShaderMaterial({
    uniforms: {
      uLightDir: { value: DM_LIGHT_DIR },
      uClick: { value: 0.0 },
      uHitColor: { value: new THREE.Color(pal.hit) },
      uSkirtBase: { value: skirt.base },
      uSkirtShade: { value: skirt.shade },
      uSkirtHi: { value: skirt.hi },
      uSkirtRim: { value: skirt.rim },
      uPalmBase: { value: palm.base },
      uPalmShade: { value: palm.shade },
      uPalmHi: { value: palm.hi },
      uPalmRim: { value: palm.rim },
      uBtnBase: { value: btn.base },
      uBtnShade: { value: btn.shade },
      uBtnHi: { value: btn.hi },
      uBtnRim: { value: btn.rim },
      uSeamCol: { value: dmHexToSrgb(pal.seam) },
      uAoCol: { value: dmHexToSrgb(pal.ao) },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vNormalView = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uLightDir;
      uniform float uClick;
      uniform vec3 uHitColor;
      uniform vec3 uSkirtBase, uSkirtShade, uSkirtHi, uSkirtRim;
      uniform vec3 uPalmBase, uPalmShade, uPalmHi, uPalmRim;
      uniform vec3 uBtnBase, uBtnShade, uBtnHi, uBtnRim;
      uniform vec3 uSeamCol, uAoCol;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      ${DM_GLSL_SHADE}

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndl = dot(n, normalize(uLightDir));
        float ndv = max(dot(n, v), 0.0);

        float creaseZ = 0.042 - 0.22 * vLocalPos.x * vLocalPos.x;

        vec3 skirtCol = shadeVinyl(uSkirtBase, uSkirtShade, uSkirtHi, uSkirtRim, ndl, ndv, 0.20);
        vec3 palmCol = shadeVinyl(uPalmBase, uPalmShade, uPalmHi, uPalmRim, ndl, ndv, 0.18);
        vec3 btnCol = shadeVinyl(uBtnBase, uBtnShade, uBtnHi, uBtnRim, ndl, ndv, 0.15);

        vec3 hitSrgb = pow(clamp(uHitColor, 0.0, 1.0), vec3(1.0 / 2.2));
        vec3 clickLit = shadeVinyl(
          mix(uBtnBase, hitSrgb, 0.44),
          mix(uBtnShade, hitSrgb * 0.84, 0.44),
          uBtnHi,
          mix(uBtnRim, hitSrgb * 0.78, 0.44),
          ndl,
          ndv,
          0.16
        );
        btnCol = mix(btnCol, clickLit, clamp(uClick, 0.0, 1.0));

        float upperMask = aa(vLocalPos.y - 0.058);
        float frontMask = aa(vLocalPos.z - creaseZ);
        vec3 col = mix(skirtCol, mix(palmCol, btnCol, frontMask), upperMask);

        float badgeAO = smoothstep(0.04, 0.12, vLocalPos.y)
          * (1.0 - smoothstep(0.45, 1.15, length((vLocalPos.xz - vec2(0.0, -0.108)) / vec2(0.088, 0.088))));
        col = mix(col, uAoCol, badgeAO * 0.26 * upperMask * (1.0 - frontMask));

        float dSkirt = 0.0038 - abs(vLocalPos.y - 0.058);
        float dCrease = min(0.0046 - abs(vLocalPos.z - creaseZ), vLocalPos.y - 0.056);
        float dSplit = min(0.0046 - abs(vLocalPos.x), min(vLocalPos.z - creaseZ, vLocalPos.y - 0.054));
        float seamD = max(dSkirt, max(dCrease, dSplit));

        col = mix(col, col * vec3(0.91, 0.86, 0.81), aa(seamD + 0.0055) * 0.55);
        col = mix(col, uSeamCol, aa(seamD));

        float spec = smoothstep(0.68, 0.96, ndl) * smoothstep(0.08, 0.18, vLocalPos.y);
        col = mix(col, vec3(1.0, 0.995, 0.97), spec * 0.16);

        gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function dmStarGeo(outerR = 0.058, innerR = 0.022, depth = 0.016) {
  const shape = new THREE.Shape();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 4 });
  geo.translate(0, 0, -depth * 0.5);
  return geo;
}

function dmBuildEmblem(kind, rimHex, isLow) {
  const grp = new THREE.Group();
  const inkMat = new THREE.MeshBasicMaterial({ color: rimHex, side: THREE.BackSide });
  const seg = isLow ? 10 : 14;
  const sphGeo = new THREE.SphereGeometry(1, seg, Math.max(8, seg - 4));

  const addSph = (mat, sx, sy, sz, px = 0, py = 0, pz = 0, rz = 0, pad = 1.15) => {
    const r = new THREE.Mesh(sphGeo, inkMat);
    r.scale.set(sx * pad, sy * pad, sz * pad);
    r.position.set(px, py, pz);
    r.rotation.z = rz;
    const m = new THREE.Mesh(sphGeo, mat);
    m.scale.set(sx, sy, sz);
    m.position.set(px, py, pz + 0.002);
    m.rotation.z = rz;
    grp.add(r, m);
  };

  if (kind === "bow") {
    const bowMat = dmCreateVelvetMat("#f22846", 0.22);
    const pleatMat = dmCreateVelvetMat("#c91633", 0.16);
    for (const s of [-1, 1]) {
      addSph(bowMat, 0.068, 0.048, 0.034, s * 0.056, 0, 0, -s * 0.16, 1.16);
      const pl = new THREE.Mesh(sphGeo, pleatMat);
      pl.scale.set(0.018, 0.013, 0.012);
      pl.position.set(s * 0.022, 0, 0.020);
      pl.rotation.z = -s * 0.18;
      grp.add(pl);
    }
    addSph(bowMat, 0.032, 0.032, 0.028, 0, 0, 0.012, 0, 1.20);
    grp.rotation.set(0.32, 0.06, -0.10);
    return grp;
  }

  if (kind === "bear") {
    const furMat = dmCreateVelvetMat("#c6831a", 0.20);
    const earInMat = dmCreateVelvetMat("#ffd829", 0.14);
    const muzzleMat = dmCreateVelvetMat("#fffdf7", 0.14);
    const noseMat = dmCreateVelvetMat("#3f2312", 0.12);
    for (const s of [-1, 1]) {
      addSph(furMat, 0.028, 0.028, 0.018, s * 0.052, 0.036, 0, 0, 1.20);
      const ein = new THREE.Mesh(sphGeo, earInMat);
      ein.scale.set(0.016, 0.016, 0.009);
      ein.position.set(s * 0.051, 0.035, 0.014);
      grp.add(ein);
    }
    addSph(furMat, 0.072, 0.056, 0.042, 0, 0, 0, 0, 1.14);
    const muz = new THREE.Mesh(sphGeo, muzzleMat);
    muz.scale.set(0.032, 0.022, 0.016);
    muz.position.set(0, -0.010, 0.034);
    const nose = new THREE.Mesh(sphGeo, noseMat);
    nose.scale.set(0.009, 0.007, 0.008);
    nose.position.set(0, -0.004, 0.047);
    grp.add(muz, nose);
    grp.rotation.set(0.30, 0, 0);
    return grp;
  }

  if (kind === "usagi") {
    const furMat = dmCreateVelvetMat("#fff4c9", 0.18);
    const innerMat = dmCreateVelvetMat("#fbc2c8", 0.14);
    const blushMat = dmCreateVelvetMat("#f9a9b7", 0.12);
    for (const s of [-1, 1]) {
      addSph(furMat, 0.018, 0.048, 0.014, s * 0.024, 0.056, 0, -s * 0.18, 1.24);
      const ein = new THREE.Mesh(sphGeo, innerMat);
      ein.scale.set(0.010, 0.032, 0.009);
      ein.position.set(s * 0.025, 0.056, 0.010);
      ein.rotation.z = -s * 0.18;
      grp.add(ein);
    }
    addSph(furMat, 0.064, 0.048, 0.038, 0, 0, 0, 0, 1.15);
    for (const s of [-1, 1]) {
      const b = new THREE.Mesh(sphGeo, blushMat);
      b.scale.set(0.012, 0.008, 0.007);
      b.position.set(s * 0.032, -0.008, 0.034);
      grp.add(b);
    }
    grp.rotation.set(0.28, 0, 0);
    return grp;
  }

  if (kind === "cat") {
    const furMat = dmCreateVelvetMat("#1f201d", 0.24, 0.68, 0.26);
    const eyeMat = dmCreateVelvetMat("#e2b93b", 0.15);
    const earGeo = new THREE.ConeGeometry(0.024, 0.042, 6);
    for (const s of [-1, 1]) {
      const er = new THREE.Mesh(earGeo, inkMat);
      er.scale.set(1.22, 1.16, 1.22);
      er.position.set(s * 0.042, 0.046, 0);
      er.rotation.z = -s * 0.26;
      const e = new THREE.Mesh(earGeo, furMat);
      e.position.set(s * 0.042, 0.046, 0.002);
      e.rotation.z = -s * 0.26;
      grp.add(er, e);
    }
    addSph(furMat, 0.070, 0.054, 0.040, 0, 0, 0, 0, 1.15);
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(sphGeo, eyeMat);
      eye.scale.set(0.014, 0.009, 0.006);
      eye.position.set(s * 0.026, 0.004, 0.037);
      eye.rotation.z = s * 0.12;
      grp.add(eye);
    }
    grp.rotation.set(0.30, 0, 0);
    return grp;
  }

  if (kind === "dimo") {
    const starMat = dmCreateVelvetMat("#ffdd57", 0.20);
    const wingMat = dmCreateVelvetMat("#74afff", 0.18);
    const sGeo = dmStarGeo(0.058, 0.022, 0.016);
    for (const s of [-1, 1]) {
      addSph(wingMat, 0.026, 0.044, 0.012, s * 0.052, -0.004, -0.004, -s * 0.28, 1.22);
    }
    const sr = new THREE.Mesh(sGeo, inkMat);
    sr.scale.set(1.18, 1.18, 1.28);
    const sm = new THREE.Mesh(sGeo, starMat);
    sm.position.z = 0.002;
    grp.add(sr, sm);
    grp.rotation.set(0.34, 0, 0);
    return grp;
  }

  if (kind === "naiwa") {
    // 圣诞奶蛙：迷你圣诞红绒帽徽章（暖奶油绒边 + 向右垂落复古红绒帽身 + 小绒球）
    const redMat = dmCreateVelvetMat("#b23a36", 0.20);
    const furMat = dmCreateVelvetMat("#fdf7ef", 0.16);
    const coneGeo = new THREE.ConeGeometry(0.040, 0.078, isLow ? 10 : 16, 4);
    const cpos = coneGeo.attributes.position;
    for (let i = 0; i < cpos.count; i++) {
      const t = (cpos.getY(i) + 0.039) / 0.078;
      cpos.setX(i, cpos.getX(i) + t * t * 0.030);
      cpos.setY(i, cpos.getY(i) - t * t * 0.014);
    }
    cpos.needsUpdate = true;
    coneGeo.computeVertexNormals();
    const coneInk = new THREE.Mesh(coneGeo, inkMat);
    coneInk.scale.setScalar(1.14);
    coneInk.position.y = 0.040;
    const cone = new THREE.Mesh(coneGeo, redMat);
    cone.position.y = 0.040;
    grp.add(coneInk, cone);
    addSph(furMat, 0.050, 0.016, 0.040, 0, 0.004, 0, 0, 1.18);
    addSph(furMat, 0.015, 0.015, 0.015, 0.034, 0.068, 0, 0, 1.22);
    grp.rotation.set(0.30, 0, 0);
    return grp;
  }

  // "star" (自定义工坊 Custom)
  const medMat = dmCreateVelvetMat("#486da8", 0.20);
  const goldMat = dmCreateVelvetMat("#ffdd57", 0.22);
  const discGeo = new THREE.CylinderGeometry(0.058, 0.060, 0.014, 18);
  discGeo.rotateX(Math.PI / 2);
  const dr = new THREE.Mesh(discGeo, inkMat);
  dr.scale.set(1.16, 1.16, 1.26);
  const dm = new THREE.Mesh(discGeo, medMat);
  dm.position.z = 0.002;
  const sGeo = dmStarGeo(0.044, 0.017, 0.014);
  const sr = new THREE.Mesh(sGeo, inkMat);
  sr.scale.set(1.18, 1.18, 1.25);
  sr.position.z = 0.006;
  const sm = new THREE.Mesh(sGeo, goldMat);
  sm.position.z = 0.009;
  grp.add(dr, dm, sr, sm);
  grp.rotation.set(0.36, 0, 0);
  return grp;
}

/**
 * 创建统一工艺、分 IP 配饰的 3D 设计师无线鼠标组合：
 * 含人体工学双拼壳体、无断线着色分隔缝、前倾胶囊滚轮槽与掌托 3D 角色徽章。
 */
export function createDesignerMouse3D(opts = {}) {
  const {
    at,
    scale = 1.0,
    isLow = false,
    rim = 0x223344,
    skirt = "#d8e6fa",
    palm = "#f4f7ff",
    button = "#ffffff",
    seam = "#4b628c",
    ao = "#9db9e2",
    bezel = "#243554",
    channel = "#142038",
    wheel: wheelHex = "#ffdd57",
    wheelRing = "#cc9f20",
    hit = "#7ce3ff",
    emblem = "star",
  } = opts;

  const group = new THREE.Group();
  if (at) group.position.copy(at);
  if (scale !== 1.0) group.scale.setScalar(scale);

  const shellGeo = dmCreateShellGeo(isLow);
  const mouseMat = dmCreateMouseShellMat({ skirt, palm, button, seam, ao, hit });
  const mouseBody = new THREE.Mesh(shellGeo, mouseMat);
  const mouseRim = new THREE.Mesh(
    dmCreateRimGeo(shellGeo, 0.016),
    new THREE.MeshBasicMaterial({ color: rim, side: THREE.BackSide }),
  );

  const wz = 0.160;
  const wy = dmEvalUpperY(0, wz);
  const wSlope = Math.atan2(
    dmEvalUpperY(0, wz - 0.025) - dmEvalUpperY(0, wz + 0.025),
    0.05,
  );
  const wheelMount = new THREE.Group();
  wheelMount.position.set(0, wy, wz);
  wheelMount.rotation.x = wSlope;
  const wheelBezel = new THREE.Mesh(dmRoundedSlab(0.058, 0.112, 0.028, 0.014, 6), new THREE.MeshBasicMaterial({ color: bezel }));
  wheelBezel.position.y = -0.008;
  const wheelChannel = new THREE.Mesh(dmRoundedSlab(0.044, 0.096, 0.021, 0.015, 6), new THREE.MeshBasicMaterial({ color: channel }));
  wheelChannel.position.y = -0.007;
  const wheel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.024, 0.034, isLow ? 12 : 18),
    new THREE.MeshBasicMaterial({ color: wheelHex }),
  );
  wheel.rotation.z = Math.PI / 2;
  wheel.position.set(0, 0.002, 0);
  const wheelRingGeo = new THREE.TorusGeometry(0.0244, 0.0020, 6, isLow ? 12 : 16);
  const wheelRingMat = new THREE.MeshBasicMaterial({ color: wheelRing });
  for (const ry of [-0.009, 0, 0.009]) {
    const ring = new THREE.Mesh(wheelRingGeo, wheelRingMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = ry;
    wheel.add(ring);
  }
  wheelMount.add(wheelBezel, wheelChannel, wheel);

  const cz = -0.108;
  const cy = dmEvalUpperY(0, cz);
  const emblemGrp = dmBuildEmblem(emblem, rim, isLow);
  emblemGrp.position.set(0, cy + 0.012, cz);

  group.add(mouseBody, mouseRim, wheelMount, emblemGrp);

  function update(dt = 0.016, { mousing = false, pressed = false, hitColor = null } = {}) {
    const k = 1 - Math.exp(-Math.max(0.001, dt) * 18);
    mouseMat.uniforms.uClick.value += ((pressed && mousing ? 1 : 0) - mouseMat.uniforms.uClick.value) * k;
    if (hitColor) mouseMat.uniforms.uHitColor.value.copy(hitColor);
    if (mousing) wheel.rotation.x += dt * (pressed ? 5.5 : 2.6);
  }

  return { group, wheel, material: mouseMat, update };
}

/**
 * 3D WebGL 视图尺寸同步（全系列 3D 角色共享）。
 * 当实际画布像素尺寸与 pixelRatio 未变化时跳过 renderer.setSize，避免冗余 resize() 清空画布缓冲区造成闪烁。
 */
export function syncDrawingBuffer(renderer, canvas, w, h, pr) {
  const changed = canvas.width !== Math.floor(w * pr) || canvas.height !== Math.floor(h * pr);
  if (renderer.getPixelRatio() !== pr) {
    // setPixelRatio 内部用旧尺寸调用 setSize，跨屏时一次提交尺寸和 DPR。
    renderer.setDrawingBufferSize(w, h, pr);
  } else if (changed) {
    renderer.setSize(w, h, false);
  }
}

export function syncWebGLViewSize(renderer, canvas, camera, maxDpr, viewW, viewH) {
  const w = viewW || canvas.clientWidth || (typeof window !== "undefined" ? window.innerWidth : 0) || 560;
  const h = viewH || canvas.clientHeight || (typeof window !== "undefined" ? window.innerHeight : 0) || 520;
  if (!w || !h) return;
  const nativeDpr = (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1;
  // 小窗口缩放（0.4x / 0.5x / 0.65x，w <= 380）总像素开销极低，即使在 low 档也保留完整 2x Retina 清晰度
  const effMaxDpr = w <= 380 ? Math.max(maxDpr, 2) : maxDpr;
  const pr = Math.min(effMaxDpr, nativeDpr);
  syncDrawingBuffer(renderer, canvas, w, h, pr);
  const aspect = w / h;
  const fov = aspect < 1 ? 38 : 31;
  if (Math.abs(camera.aspect - aspect) > 1e-4 || camera.fov !== fov) {
    camera.aspect = aspect;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
}

/* ==================== 共享五次缓动 & 分 IP 专属 3D 氛围特效套件 ==================== */

export function smootherstep(a, b, v) {
  const t = dmClamp((v - a) / (b - a), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function vfxLerpHex(hexA, hexB, t) {
  const ca = new THREE.Color(hexA);
  const cb = new THREE.Color(hexB);
  ca.lerp(cb, dmClamp(t, 0, 1));
  return `#${ca.getHexString()}`;
}

export function deriveVfxPalette(accentHex = "#6aa8ff", primaryHex = "#ffffff") {
  const acc = cleanHex(accentHex, "#6aa8ff");
  const pri = cleanHex(primaryHex, "#ffffff");
  return {
    zzzStroke: vfxLerpHex(acc, "#1a1426", 0.56),
    zzzTop: "#ffffff",
    zzzMid: vfxLerpHex(acc, "#ffffff", 0.55),
    zzzBot: vfxLerpHex(acc, pri, 0.18),
    bubbleTint: vfxLerpHex(acc, "#ffffff", 0.45),
    motifStroke: vfxLerpHex(acc, "#1a1426", 0.54),
    motifFillA: vfxLerpHex(acc, "#ffffff", 0.58),
    motifFillB: acc,
    snoreTint: dmHexToSrgb(vfxLerpHex(acc, "#ffffff", 0.65)),
  };
}

function vfxCreateZzzTex(pal) {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  g.clearRect(0, 0, size, size);
  g.save();
  g.translate(size * 0.5, size * 0.52);
  g.rotate(-0.10);

  g.beginPath();
  g.moveTo(-54, -58);
  g.lineTo(54, -58);
  g.lineTo(-52, 56);
  g.lineTo(56, 56);
  g.lineJoin = "round";
  g.lineCap = "round";
  g.lineWidth = 52;
  g.strokeStyle = pal.zzzStroke || "#7a4212";
  g.stroke();

  const grad = g.createLinearGradient(0, -76, 0, 76);
  grad.addColorStop(0, pal.zzzTop || "#fffef6");
  grad.addColorStop(0.55, pal.zzzMid || "#ffe9a8");
  grad.addColorStop(1, pal.zzzBot || "#ffca5c");
  g.lineWidth = 30;
  g.strokeStyle = grad;
  g.stroke();

  g.beginPath();
  g.moveTo(-42, -62);
  g.lineTo(22, -62);
  g.lineWidth = 8;
  g.strokeStyle = "rgba(255, 255, 255, 0.86)";
  g.stroke();
  g.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

function vfxCreateBubbleTex(pal) {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  const cx = size * 0.5;
  const cy = size * 0.5;
  const r = size * 0.42;
  const tc = new THREE.Color(pal.bubbleTint || "#ffe8cc");
  const tr = Math.round(tc.r * 255);
  const tg = Math.round(tc.g * 255);
  const tb = Math.round(tc.b * 255);
  // 暖奶油浅壁纸下白描边近乎隐形：外圈改压一道同色系加深暖描边，柔光下依然清晰可辨
  const dc = tc.clone().multiplyScalar(0.58).lerp(new THREE.Color(0x6b4423), 0.22);
  const dr = Math.round(dc.r * 255);
  const dg = Math.round(dc.g * 255);
  const db = Math.round(dc.b * 255);

  const fill = g.createRadialGradient(cx - r * 0.25, cy - r * 0.28, r * 0.08, cx, cy, r);
  fill.addColorStop(0, "rgba(255, 255, 255, 0.16)");
  fill.addColorStop(0.56, `rgba(${tr}, ${tg}, ${tb}, 0.30)`);
  fill.addColorStop(0.80, `rgba(${tr}, ${tg}, ${tb}, 0.70)`);
  fill.addColorStop(0.92, `rgba(${dr}, ${dg}, ${db}, 0.88)`);
  fill.addColorStop(0.985, `rgba(${dr}, ${dg}, ${db}, 0.0)`);
  g.fillStyle = fill;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();

  g.beginPath();
  g.arc(cx, cy, r - 2.5, -Math.PI * 0.82, -Math.PI * 0.36);
  g.lineCap = "round";
  g.lineWidth = 6.5;
  g.strokeStyle = "rgba(255, 255, 255, 0.92)";
  g.stroke();

  g.beginPath();
  g.arc(cx + r * 0.36, cy + r * 0.36, r * 0.11, 0, Math.PI * 2);
  g.fillStyle = "rgba(255, 255, 255, 0.74)";
  g.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

function vfxCreateMotifTex(kind, variant, pal) {
  const size = 192;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  const cx = size * 0.5;
  const cy = size * 0.5;
  const stroke = pal.motifStroke || "#7a4212";
  const fillA = pal.motifFillA || "#fff6cc";
  const fillB = pal.motifFillB || "#ffca5c";

  g.save();
  g.translate(cx, cy);
  g.lineJoin = "round";
  g.lineCap = "round";

  const makeGrad = (y0 = -58, y1 = 58) => {
    const gr = g.createLinearGradient(0, y0, 0, y1);
    gr.addColorStop(0, fillA);
    gr.addColorStop(1, fillB);
    return gr;
  };

  const drawHeart = () => {
    g.rotate(variant ? 0.10 : -0.10);
    g.beginPath();
    g.moveTo(0, 48);
    g.bezierCurveTo(-66, 8, -68, -48, -28, -50);
    g.bezierCurveTo(-8, -52, 0, -32, 0, -24);
    g.bezierCurveTo(0, -32, 8, -52, 28, -50);
    g.bezierCurveTo(68, -48, 66, 8, 0, 48);
    g.closePath();
    g.lineWidth = 18;
    g.strokeStyle = stroke;
    g.stroke();
    g.fillStyle = makeGrad(-52, 50);
    g.fill();
    g.beginPath();
    g.arc(-26, -24, 10, Math.PI * 1.1, Math.PI * 1.75);
    g.lineWidth = 7;
    g.strokeStyle = "rgba(255, 255, 255, 0.88)";
    g.stroke();
  };

  const drawFourStar = (rOut = 58, rIn = 18) => {
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 === 0 ? rOut : rIn;
      const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.lineWidth = 18;
    g.strokeStyle = stroke;
    g.stroke();
    g.fillStyle = makeGrad(-rOut, rOut);
    g.fill();
    g.beginPath();
    g.arc(-10, -14, 7, 0, Math.PI * 2);
    g.fillStyle = "rgba(255, 255, 255, 0.90)";
    g.fill();
  };

  if (kind === "sakura") {
    if (variant === 0) {
      // 5 瓣柔粉樱花
      g.save();
      for (let i = 0; i < 5; i++) {
        g.save();
        g.rotate((i / 5) * Math.PI * 2 - Math.PI / 2);
        g.beginPath();
        g.moveTo(0, -6);
        g.bezierCurveTo(-24, -22, -26, -54, -6, -60);
        g.lineTo(0, -50);
        g.lineTo(6, -60);
        g.bezierCurveTo(26, -54, 24, -22, 0, -6);
        g.closePath();
        g.lineWidth = 14;
        g.strokeStyle = stroke;
        g.stroke();
        g.restore();
      }
      for (let i = 0; i < 5; i++) {
        g.save();
        g.rotate((i / 5) * Math.PI * 2 - Math.PI / 2);
        g.beginPath();
        g.moveTo(0, -6);
        g.bezierCurveTo(-24, -22, -26, -54, -6, -60);
        g.lineTo(0, -50);
        g.lineTo(6, -60);
        g.bezierCurveTo(26, -54, 24, -22, 0, -6);
        g.closePath();
        g.fillStyle = makeGrad(-60, -4);
        g.fill();
        g.restore();
      }
      g.beginPath();
      g.arc(0, 0, 12, 0, Math.PI * 2);
      g.fillStyle = "#ffe066";
      g.fill();
      g.lineWidth = 4;
      g.strokeStyle = stroke;
      g.stroke();
      g.restore();
    } else {
      drawHeart();
    }
  } else if (kind === "honey") {
    if (variant === 0) {
      // 圆润暖蜂蜜滴
      g.beginPath();
      g.moveTo(0, -60);
      g.bezierCurveTo(36, -16, 50, 14, 42, 34);
      g.bezierCurveTo(34, 56, -34, 56, -42, 34);
      g.bezierCurveTo(-50, 14, -36, -16, 0, -60);
      g.closePath();
      g.lineWidth = 18;
      g.strokeStyle = stroke;
      g.stroke();
      g.fillStyle = makeGrad(-56, 52);
      g.fill();
      g.beginPath();
      g.arc(-16, 16, 9, 0, Math.PI * 2);
      g.fillStyle = "rgba(255, 255, 255, 0.88)";
      g.fill();
    } else {
      drawFourStar(56, 20);
    }
  } else if (kind === "yaha") {
    if (variant === 0) {
      // 活力圆润五角星
      g.rotate(-0.12);
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 58 : 28;
        const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.closePath();
      g.lineWidth = 18;
      g.strokeStyle = stroke;
      g.stroke();
      g.fillStyle = makeGrad(-58, 56);
      g.fill();
      g.beginPath();
      g.arc(-14, -14, 8, 0, Math.PI * 2);
      g.fillStyle = "rgba(255, 255, 255, 0.88)";
      g.fill();
    } else {
      // 俏皮音符 ♪
      g.rotate(-0.08);
      g.beginPath();
      g.moveTo(4, 34);
      g.lineTo(4, -52);
      g.bezierCurveTo(28, -50, 52, -32, 46, -8);
      g.lineWidth = 24;
      g.strokeStyle = stroke;
      g.stroke();
      g.beginPath();
      g.ellipse(-16, 36, 26, 20, -0.32, 0, Math.PI * 2);
      g.lineWidth = 16;
      g.strokeStyle = stroke;
      g.stroke();
      g.fillStyle = makeGrad(-52, 54);
      g.fill();
      g.beginPath();
      g.moveTo(4, 34);
      g.lineTo(4, -52);
      g.bezierCurveTo(28, -50, 52, -32, 46, -8);
      g.lineWidth = 12;
      g.strokeStyle = makeGrad(-52, 54);
      g.stroke();
      g.beginPath();
      g.arc(-22, 30, 6, 0, Math.PI * 2);
      g.fillStyle = "rgba(255, 255, 255, 0.86)";
      g.fill();
    }
  } else if (kind === "light") {
    if (variant === 0) {
      drawFourStar(62, 16);
    } else {
      // 光系暖金星尘球
      const glow = g.createRadialGradient(0, 0, 6, 0, 0, 60);
      glow.addColorStop(0, "rgba(255, 255, 240, 1)");
      glow.addColorStop(0.45, fillA);
      glow.addColorStop(0.75, fillB);
      glow.addColorStop(1, "rgba(255, 232, 130, 0)");
      g.fillStyle = glow;
      g.beginPath();
      g.arc(0, 0, 60, 0, Math.PI * 2);
      g.fill();
      g.beginPath();
      g.arc(0, 0, 26, 0, Math.PI * 2);
      g.lineWidth = 8;
      g.strokeStyle = stroke;
      g.stroke();
      g.fillStyle = "#ffffff";
      g.fill();
    }
  } else if (kind === "frost") {
    if (variant === 0) {
      // 柔和六角冰晶雪花
      for (const pass of [0, 1]) {
        g.lineWidth = pass === 0 ? 22 : 11;
        g.strokeStyle = pass === 0 ? stroke : makeGrad(-56, 56);
        for (let i = 0; i < 6; i++) {
          g.save();
          g.rotate((i / 6) * Math.PI * 2);
          g.beginPath();
          g.moveTo(0, 0);
          g.lineTo(0, -54);
          g.moveTo(-14, -32);
          g.lineTo(0, -42);
          g.lineTo(14, -32);
          g.stroke();
          g.restore();
        }
      }
      g.beginPath();
      g.arc(0, 0, 11, 0, Math.PI * 2);
      g.fillStyle = "#ffffff";
      g.fill();
    } else {
      drawFourStar(54, 17);
    }
  } else if (kind === "moon") {
    if (variant === 0) {
      // 月光金弯月
      g.rotate(-0.18);
      g.beginPath();
      g.arc(0, 0, 48, 0.42 * Math.PI, 1.58 * Math.PI, false);
      g.arc(20, -4, 38, 1.46 * Math.PI, 0.54 * Math.PI, true);
      g.closePath();
      g.lineWidth = 18;
      g.strokeStyle = stroke;
      g.stroke();
      g.fillStyle = makeGrad(-50, 50);
      g.fill();
      g.beginPath();
      g.arc(-28, -14, 6.5, 0, Math.PI * 2);
      g.fillStyle = "rgba(255, 255, 255, 0.88)";
      g.fill();
    } else {
      drawFourStar(52, 16);
    }
  } else {
    // 默认自定义工坊：星芒 + 小爱心
    if (variant === 0) drawFourStar(56, 18);
    else drawHeart();
  }

  g.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

function vfxCreateSnoreMaterial(tintVec) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uOpacity: { value: 0.0 },
      uTint: { value: tintVec ? tintVec.clone() : new THREE.Vector3(0.84, 0.94, 1.0) },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vNormalView = normalize(normalMatrix * normalize(normal));
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform vec3 uTint;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndv = max(dot(n, v), 0.0);
        float fresnel = pow(1.0 - ndv, 1.85);
        float rimBand = smoothstep(0.55, 0.92, 1.0 - ndv);
        float spec1 = pow(max(dot(n, normalize(vec3(-0.42, 0.64, 0.64))), 0.0), 26.0);
        float spec2 = pow(max(dot(n, normalize(vec3(0.45, -0.35, 0.82))), 0.0), 16.0) * 0.42;
        vec3 bodyCol = mix(vec3(0.76, 0.90, 1.0), uTint, smoothstep(-0.35, 0.65, n.y));
        vec3 rimCol = mix(vec3(0.42, 0.66, 0.92), uTint * 0.62, 0.35);
        vec3 col = mix(bodyCol, rimCol, rimBand * 0.72);
        col = mix(col, vec3(1.0), clamp(spec1 * 1.15 + spec2, 0.0, 1.0));
        float alpha = clamp((0.28 + fresnel * 0.68 + rimBand * 0.28 + spec1 * 0.85) * uOpacity, 0.0, 0.96);
        gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), alpha);
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * 共享分 IP 3D 氛围特效控制器：
 * - 按 IP 定制配色的手绘 Zzz + 梦境气泡（睡眠 / 打盹剧场）
 * - 按 IP 定制图形的漂浮情绪特效（樱花爱心 / 蜂蜜星 / YAHA音符星 / 光尘 / 冰晶雪花 / 月牙）
 * - 可选 3D 呼吸呼噜鼻泡（严格按角色气质开关：Kitty 与帽兜娃娃强制关闭）
 */
/**
 * 统一判断当前帧是否激活「AI 托腮思考」姿态（全 8 款角色单一事实源）：
 * 仅在 ai.workingCount > 0 且未被睡眠/打字/用鼠/摸头/抓起/遮眼盾/贴边/等待确认/刚庆祝打断时激活。
 */
export function shouldActivateAiThinking({
  ai = null,
  asleep = false,
  typing = false,
  mousing = false,
  petting = false,
  grabbed = false,
  shielding = false,
  peeking = false,
  aiWaiting = false,
  aiCelebrating = false,
  extraBlock = false,
} = {}) {
  return (Number(ai?.workingCount) || 0) > 0
    && !asleep
    && !typing
    && !mousing
    && !petting
    && !grabbed
    && !shielding
    && !peeking
    && !aiWaiting
    && !aiCelebrating
    && !extraBlock;
}

export function createIpVfxController(scene, opts = {}) {
  const {
    motif = "sparkle",
    palette: initPalette = {},
    scale = 1.0,
    renderOrder = 6,
    snoreEnabled = false,
    snoreParent = null,
    snoreOffset = [0, 0, 0.55],
    snoreScale = 0.12,
    bounds = { minX: -1.55, maxX: 1.55, minY: 0.65, maxY: 2.38, minZ: -0.25, maxZ: 1.05 },
  } = opts;

  let curPalette = { ...initPalette };
  const fxGroup = new THREE.Group();
  fxGroup.visible = false;
  scene.add(fxGroup);

  let zzzTex = vfxCreateZzzTex(curPalette);
  let bubbleTex = vfxCreateBubbleTex(curPalette);
  let motifTexA = vfxCreateMotifTex(motif, 0, curPalette);
  let motifTexB = vfxCreateMotifTex(motif, 1, curPalette);

  const zzzSprites = [];
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.SpriteMaterial({
      map: zzzTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.renderOrder = renderOrder + 1;
    sp.visible = false;
    fxGroup.add(sp);
    zzzSprites.push(sp);
  }

  const dreamBubbles = [];
  for (let i = 0; i < 2; i++) {
    const mat = new THREE.SpriteMaterial({
      map: bubbleTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.renderOrder = renderOrder;
    sp.visible = false;
    fxGroup.add(sp);
    dreamBubbles.push(sp);
  }

  const motifSprites = [];
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.SpriteMaterial({
      map: i % 2 === 0 ? motifTexA : motifTexB,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.renderOrder = renderOrder + 2;
    sp.visible = false;
    fxGroup.add(sp);
    motifSprites.push(sp);
  }

  let snoreMesh = null;
  let snoreMat = null;
  let snoreGeo = null;
  if (snoreEnabled && snoreParent) {
    snoreGeo = new THREE.SphereGeometry(snoreScale, 16, 12);
    const tintVec = curPalette.snoreTint instanceof THREE.Vector3
      ? curPalette.snoreTint
      : Array.isArray(curPalette.snoreTint)
        ? new THREE.Vector3(curPalette.snoreTint[0], curPalette.snoreTint[1], curPalette.snoreTint[2])
        : new THREE.Vector3(1.0, 0.96, 0.86);
    snoreMat = vfxCreateSnoreMaterial(tintVec);
    snoreMesh = new THREE.Mesh(snoreGeo, snoreMat);
    snoreMesh.position.set(snoreOffset[0], snoreOffset[1], snoreOffset[2]);
    snoreMesh.renderOrder = renderOrder + 1;
    snoreMesh.visible = false;
    snoreParent.add(snoreMesh);
  }

  let zzzVal = 0;
  let snoreVal = 0;
  let moodVal = 0;
  let thinkVal = 0;

  function setPalette(nextPalette = {}) {
    curPalette = { ...curPalette, ...nextPalette };
    const nextZzz = vfxCreateZzzTex(curPalette);
    const nextBub = vfxCreateBubbleTex(curPalette);
    const nextMA = vfxCreateMotifTex(motif, 0, curPalette);
    const nextMB = vfxCreateMotifTex(motif, 1, curPalette);
    for (const sp of zzzSprites) {
      sp.material.map = nextZzz;
      sp.material.needsUpdate = true;
    }
    for (const sp of dreamBubbles) {
      sp.material.map = nextBub;
      sp.material.needsUpdate = true;
    }
    for (let i = 0; i < motifSprites.length; i++) {
      motifSprites[i].material.map = i % 2 === 0 ? nextMA : nextMB;
      motifSprites[i].material.needsUpdate = true;
    }
    zzzTex.dispose();
    bubbleTex.dispose();
    motifTexA.dispose();
    motifTexB.dispose();
    zzzTex = nextZzz;
    bubbleTex = nextBub;
    motifTexA = nextMA;
    motifTexB = nextMB;
    if (snoreMat && curPalette.snoreTint) {
      const tv = curPalette.snoreTint instanceof THREE.Vector3
        ? curPalette.snoreTint
        : new THREE.Vector3(curPalette.snoreTint[0], curPalette.snoreTint[1], curPalette.snoreTint[2]);
      snoreMat.uniforms.uTint.value.copy(tv);
    }
  }

  function update({
    anchor,
    sleepAmt = 0,
    snoreAmt = 0,
    moodAmt = 0,
    thinkAmt = 0,
    driftX = 0.54,
    driftY = 0.68,
    offsetX = 0.68,
    offsetY = 0.44,
    haloX = 0.98,
    haloY = 0.36,
    t = performance.now(),
    phase = 0,
    dt = 0.016,
  } = {}) {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const ez = (k) => 1 - Math.exp(-safeDt * k);
    const zGoal = dmClamp(sleepAmt, 0, 1);
    const sGoal = snoreMesh ? dmClamp(snoreAmt, 0, 1) : 0;
    const mGoal = dmClamp(moodAmt, 0, 1);
    const tGoal = dmClamp(thinkAmt, 0, 1);

    zzzVal += (zGoal - zzzVal) * ez(zGoal > zzzVal ? 4.8 : 16);
    snoreVal += (sGoal - snoreVal) * ez(sGoal > snoreVal ? 4.8 : 16);
    moodVal += (mGoal - moodVal) * ez(mGoal > moodVal ? 7.5 : 15);
    thinkVal += (tGoal - thinkVal) * ez(tGoal > thinkVal ? 5.2 : 14);
    if (zzzVal < 0.005 && zGoal === 0) zzzVal = 0;
    if (snoreVal < 0.005 && sGoal === 0) snoreVal = 0;
    if (moodVal < 0.005 && mGoal === 0) moodVal = 0;
    if (thinkVal < 0.005 && tGoal === 0) thinkVal = 0;

    if (snoreMesh && snoreMat) {
      snoreMesh.visible = snoreVal > 0.02;
      if (snoreMesh.visible) {
        const snorePulse = 0.54 + 0.46 * Math.sin(phase - 0.55);
        const sB = (0.46 + 0.62 * snorePulse) * snoreVal;
        snoreMesh.scale.set(sB * 1.08, sB * 0.96, sB * 1.08);
        snoreMat.uniforms.uOpacity.value = dmClamp(snoreVal * (0.78 + 0.20 * snorePulse), 0, 0.95);
      }
    }

    const anyFx = zzzVal > 0.015 || moodVal > 0.015 || thinkVal > 0.015;
    fxGroup.visible = anyFx && !!anchor;
    if (fxGroup.visible && anchor) {
      const ax = dmClamp(anchor.x + offsetX * scale, bounds.minX, bounds.maxX);
      const ay = dmClamp(anchor.y + offsetY * scale, bounds.minY, bounds.maxY);
      const az = dmClamp(anchor.z + 0.30 * scale, bounds.minZ, bounds.maxZ);

      for (let i = 0; i < zzzSprites.length; i++) {
        const sp = zzzSprites[i];
        if (zzzVal <= 0.015) {
          sp.visible = false;
          continue;
        }
        const zp = ((t * 0.00038 + i / zzzSprites.length) % 1 + 1) % 1;
        const zAlpha = dmSmooth(0.0, 0.18, zp) * (1 - dmSmooth(0.68, 1.0, zp)) * zzzVal;
        const zScale = (0.19 + 0.21 * dmSmooth(0.0, 0.58, zp)) * (1 - 0.16 * dmSmooth(0.76, 1.0, zp)) * scale;
        sp.position.set(
          dmClamp(ax + (0.06 + zp * driftX + Math.sin(zp * Math.PI * 2 + i * 1.7) * 0.06) * scale, bounds.minX, bounds.maxX),
          dmClamp(ay + zp * driftY * scale, bounds.minY, bounds.maxY),
          az + zp * 0.14 * scale,
        );
        sp.scale.setScalar(zScale);
        sp.material.rotation = Math.sin(zp * Math.PI * 2 + i * 1.4) * 0.15 - 0.06;
        sp.material.opacity = zAlpha;
        sp.visible = zAlpha > 0.01;
      }

      const dreaming = zzzVal > 0.015;
      const bubbleWeight = dreaming ? zzzVal : thinkVal * 0.92;
      const bubbleSpeed = dreaming ? 0.00046 : 0.00038;
      const bubbleFloor = dreaming ? 0 : thinkVal * 0.30;
      for (let i = 0; i < dreamBubbles.length; i++) {
        const sp = dreamBubbles[i];
        if (bubbleWeight <= 0.015) {
          sp.visible = false;
          continue;
        }
        const bp = ((t * bubbleSpeed + i * 0.5 + 0.22) % 1 + 1) % 1;
        const bAlpha = Math.max(
          dmSmooth(0.0, 0.16, bp) * (1 - dmSmooth(0.66, 1.0, bp)) * bubbleWeight * 0.92,
          bubbleFloor,
        );
        const bScale = (0.11 + 0.12 * bp) * scale;
        sp.position.set(
          dmClamp(ax + ((i === 0 ? 0.04 : 0.22) + bp * driftX * 0.68 + Math.cos(bp * Math.PI * 2 + i) * 0.05) * scale, bounds.minX, bounds.maxX),
          dmClamp(ay + (-0.06 + bp * driftY * 0.92) * scale, bounds.minY, bounds.maxY),
          az + (0.10 + bp * 0.12) * scale,
        );
        sp.scale.setScalar(bScale);
        sp.material.opacity = bAlpha;
        sp.visible = bAlpha > 0.01;
      }

      // 外圈环绕光环坐标：严格远离脸部、耳朵与蝴蝶结，绝不贴在额头或耳朵上
      const mxBase = dmClamp(anchor.x, bounds.minX, bounds.maxX);
      const myBase = dmClamp(anchor.y + haloY * scale, bounds.minY, bounds.maxY);
      const sideSlots = [-haloX, haloX, haloX * 0.82];
      const ySlots = [0.06, 0.16, 0.44];
      for (let i = 0; i < motifSprites.length; i++) {
        const sp = motifSprites[i];
        if (moodVal <= 0.015) {
          sp.visible = false;
          continue;
        }
        const mp = ((t * 0.00056 + i / motifSprites.length) % 1 + 1) % 1;
        const mAlpha = dmSmooth(0.0, 0.18, mp) * (1 - dmSmooth(0.68, 1.0, mp)) * moodVal;
        const mScale = (0.19 + 0.16 * dmSmooth(0.0, 0.45, mp)) * (1 - 0.18 * dmSmooth(0.75, 1.0, mp)) * scale;
        sp.position.set(
          dmClamp(mxBase + (sideSlots[i] + Math.sin(mp * Math.PI * 2 + i * 2.1) * 0.09) * scale, bounds.minX, bounds.maxX),
          dmClamp(myBase + (ySlots[i] + mp * driftY * 0.72) * scale, bounds.minY, bounds.maxY),
          az + 0.16 * scale,
        );
        sp.scale.setScalar(mScale);
        sp.material.rotation = Math.sin(mp * Math.PI * 2 + i * 1.9) * 0.20;
        sp.material.opacity = mAlpha;
        sp.visible = mAlpha > 0.01;
      }
    }

    const animating =
      Math.abs(zGoal - zzzVal) > 0.015 ||
      Math.abs(sGoal - snoreVal) > 0.015 ||
      Math.abs(mGoal - moodVal) > 0.015 ||
      Math.abs(tGoal - thinkVal) > 0.015 ||
      moodVal > 0.04 ||
      thinkVal > 0.04;

    return { animating, zzzAmt: zzzVal, snoreAmt: snoreVal, moodAmt: moodVal, thinkAmt: thinkVal };
  }

  function dispose() {
    scene.remove(fxGroup);
    for (const sp of [...zzzSprites, ...dreamBubbles, ...motifSprites]) {
      sp.material.dispose();
    }
    zzzTex.dispose();
    bubbleTex.dispose();
    motifTexA.dispose();
    motifTexB.dispose();
    if (snoreMesh && snoreParent) {
      snoreParent.remove(snoreMesh);
      snoreGeo?.dispose();
      snoreMat?.dispose();
    }
  }

  return { group: fxGroup, update, setPalette, dispose };
}
