// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import * as THREE from "../vendor/three.module.js";

export const ACCESSORY_TYPES = ["none", "headphones", "visor", "halo", "crown"];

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
    skin: typeof raw.skin === "string" && ["dimo", "cat", "snow", "doll", "usagi", "hellokitty", "rilakkuma", "capybara"].includes(raw.skin) ? raw.skin : undefined,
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
  const s = anchor.scale || 1;
  const rx = anchor.rx || 0.72;
  const topY = anchor.topY || 0.65;
  const eyeY = anchor.eyeY ?? 0.04;
  const frontZ = anchor.frontZ || 0.66;

  if (type === "headphones") {
    const matBand = new THREE.MeshBasicMaterial({ color: darkCol });
    const matCup = new THREE.MeshBasicMaterial({ color: col });
    const matRing = new THREE.MeshBasicMaterial({ color: brightCol });

    const archR = rx + 0.06 * s;
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(archR, 0.055 * s, 10, 28, Math.PI * 0.94),
      matBand,
    );
    band.rotation.z = Math.PI * 0.03;
    band.rotation.x = 0.08;
    band.position.set(0, Math.max(0.06 * s, topY - archR + 0.10 * s), 0.01);
    group.add(band);

    const cupGeo = new THREE.CylinderGeometry(0.18 * s, 0.18 * s, 0.095 * s, 20);
    const ringGeo = new THREE.TorusGeometry(0.13 * s, 0.022 * s, 8, 22);
    for (const side of [-1, 1]) {
      const cup = new THREE.Mesh(cupGeo, matCup);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(side * (rx + 0.05 * s), eyeY + 0.02 * s, 0.01);
      group.add(cup);

      const ring = new THREE.Mesh(ringGeo, matRing);
      ring.rotation.y = side * (Math.PI / 2);
      ring.position.set(side * (rx + 0.102 * s), eyeY + 0.02 * s, 0.01);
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
    visorGroup.position.set(0, eyeY + 0.02 * s, 0.02 * s);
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
    const baseY = topY + 0.22 * s;
    haloPivot.position.set(0, baseY, -0.02);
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
    const baseY = topY + 0.06 * s;
    crownPivot.position.set(0.04 * s, baseY, 0.04 * s);
    crownPivot.rotation.z = -0.1;
    crownPivot.rotation.x = 0.08;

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

    animHandle = buildAccessory(
      accessoryGroup,
      theme?.accessory || "none",
      theme?.accessoryColor || "#38bdf8",
      anchor || {},
    );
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
  }

  return {
    apply,
    get: () => activeTheme,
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

/**
 * 3D 屏幕边缘攀附交互控制器：计算相机视锥屏幕边界并驱动抓边、探头、挥手、缩头与敲击动画。
 */
export function createEdgePeekController(opts = {}) {
  const {
    camera,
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
  } = opts;

  const PEEK_ACTS = ["spy_lean", "edge_wave", "shy_duck", "edge_tap"];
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
    [amt, vel] = dampSpring(amt, vel, targetAmt, peeking ? 10.5 : 12.0, dt);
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

    const rootX = blend > 0.001 ? wallXAtZ(sideSign, petZ) + outDir * (basePoke + leanAmt) : 0;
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
      const wz = petZ + (side === wallSide ? gripFwdZ : lowerFwdZ);
      const wxEdge = wallXAtZ(sideSign, wz);
      if (side === wallSide) {
        _wPt.set(
          wxEdge + outDir * gripInsetUpper,
          (upperGripY - duckAmt * 0.05 + Math.sin(t / 1100) * 0.012) * petScale,
          wz,
        );
      } else {
        _wPt.set(
          wxEdge + outDir * (gripInsetLower - tapBeat * 0.14),
          (lowerGripY + tapBeat * 0.09 + Math.sin(t / 900) * 0.012) * petScale,
          wz,
        );
        if (waveAmt > 0.01) {
          const wuz = petZ + waveZ;
          const wxWaveBase = wallXAtZ(sideSign, wuz);
          _wavePt.set(
            wxWaveBase + outDir * (waveOutX + Math.sin(t / 85) * 0.10 * waveAmt),
            (waveY + Math.cos(t / 85) * 0.06 * waveAmt) * petScale,
            wuz,
          );
          _wPt.lerp(_wavePt, waveAmt);
        }
      }
      localObj.worldToLocal(outVec.copy(_wPt));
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

  return { update, wallXAtZ };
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

  if (kind === "snow") {
    const iceMat = dmCreateVelvetMat("#7bc8f6", 0.20);
    const coreMat = dmCreateVelvetMat("#f6f7fd", 0.16);
    const gemMat = dmCreateVelvetMat("#eb8428", 0.18);
    const barGeo = new THREE.BoxGeometry(0.020, 0.112, 0.012);
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI) / 3;
      const br = new THREE.Mesh(barGeo, inkMat);
      br.scale.set(1.30, 1.09, 1.38);
      br.rotation.z = a;
      const bm = new THREE.Mesh(barGeo, iceMat);
      bm.position.z = 0.002;
      bm.rotation.z = a;
      grp.add(br, bm);
    }
    const hexGeo = new THREE.CylinderGeometry(0.030, 0.030, 0.016, 6);
    hexGeo.rotateX(Math.PI / 2);
    const hr = new THREE.Mesh(hexGeo, inkMat);
    hr.scale.set(1.20, 1.20, 1.25);
    const hm = new THREE.Mesh(hexGeo, coreMat);
    hm.position.z = 0.003;
    const gem = new THREE.Mesh(sphGeo, gemMat);
    gem.scale.set(0.013, 0.013, 0.010);
    gem.position.z = 0.011;
    grp.add(hr, hm, gem);
    grp.rotation.set(0.36, 0, 0);
    return grp;
  }

  if (kind === "doll") {
    const hoodMat = dmCreateVelvetMat("#fafcff", 0.18);
    const earInMat = dmCreateVelvetMat("#6faef7", 0.18);
    const bowMat = dmCreateVelvetMat("#c82830", 0.20);
    for (const s of [-1, 1]) {
      addSph(hoodMat, 0.024, 0.044, 0.015, s * 0.052, 0.008, 0.002, s * 0.42, 1.20);
      const ein = new THREE.Mesh(sphGeo, earInMat);
      ein.scale.set(0.014, 0.029, 0.009);
      ein.position.set(s * 0.050, 0.006, 0.014);
      ein.rotation.z = s * 0.42;
      grp.add(ein);
    }
    addSph(hoodMat, 0.068, 0.052, 0.040, 0, 0, 0, 0, 1.15);
    for (const s of [-1, 1]) {
      addSph(bowMat, 0.022, 0.015, 0.011, s * 0.018, 0.043, 0.026, -s * 0.16, 1.24);
    }
    const knot = new THREE.Mesh(sphGeo, bowMat);
    knot.scale.set(0.011, 0.011, 0.010);
    knot.position.set(0, 0.043, 0.032);
    grp.add(knot);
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
 * 3D WebGL 视图尺寸同步（全 9 套 3D 角色共享）。
 * 当实际画布像素尺寸与 pixelRatio 未变化时跳过 renderer.setSize，避免冗余 resize() 清空画布缓冲区造成闪烁。
 */
export function syncWebGLViewSize(renderer, canvas, camera, maxDpr) {
  const w = canvas.clientWidth || (typeof window !== "undefined" ? window.innerWidth : 0) || 560;
  const h = canvas.clientHeight || (typeof window !== "undefined" ? window.innerHeight : 0) || 520;
  if (!w || !h) return;
  const pr = Math.min(maxDpr, (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1);
  const pw = Math.round(w * pr);
  const ph = Math.round(h * pr);
  if (canvas.width !== pw || canvas.height !== ph || renderer.getPixelRatio() !== pr) {
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
  }
  const aspect = w / h;
  const fov = aspect < 1 ? 38 : 31;
  if (Math.abs(camera.aspect - aspect) > 1e-4 || camera.fov !== fov) {
    camera.aspect = aspect;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
}
