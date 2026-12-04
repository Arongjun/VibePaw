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

export function serializeTheme(theme, skinId = "dimo") {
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
