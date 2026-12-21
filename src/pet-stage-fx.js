// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 全角色通用舞台动效引擎（零 DOM、零 WebGL、零 Tauri，可在 Node 独立单元测试）。
 *
 * 将 2D 小黑最受欢迎的核心交互动效复刻并扩展至全部 3D 内置角色与创意工坊自创角色：
 * 1. 出场动画：划水 360° 翻滚冲场（含落地弹性压扁 + 脚底波纹环）与 睡醒伸大懒腰（含 Zzz 气泡）
 * 2. 撸猫手压扁充能：长按渐进压扁 + 角色主题色充能环 + 满额松手 Q 弹回弹弹出专属桌面小跟班
 * 3. 互动动作舞台编排：吹风 / 干饭 / 喝茶 / 哼歌 / 打哈欠 / 散步 / 奔跑 / 犯懒 / 探头
 * 4. 拖拽时完全让位给 3D 引擎原生 WebGL 悬空晃荡与 playPetLanding()，零 2D 叠层重绘与零掉帧。
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

export const HAND_POP_THRESHOLD = 0.78;
export const HAND_CHARGE_SEC = 0.85;

export const STAGE_FX_PALETTES = Object.freeze({
  capybara: Object.freeze({
    rope: "#ff9b2e",
    ropeOutline: "#5c3110",
    clasp: "#58b64c",
    ring: "#ff9b26",
    ringReady: "#72d85a",
    glow: "rgba(255, 168, 56, 0.55)",
    sparks: ["#ff9b26", "#ffd059", "#64c756"],
  }),
  naiwa: Object.freeze({
    rope: "#d6453d",
    ropeOutline: "#6e1e1a",
    clasp: "#f7e272",
    ring: "#f7cf4c",
    ringReady: "#ffe978",
    glow: "rgba(247, 212, 92, 0.58)",
    sparks: ["#f7e272", "#ff6d64", "#fffef4"],
  }),
  dimo: Object.freeze({
    rope: "#5c9ff5",
    ropeOutline: "#1f4f8e",
    clasp: "#fecc33",
    ring: "#5c9ff5",
    ringReady: "#fecc33",
    glow: "rgba(92, 159, 245, 0.52)",
    sparks: ["#5c9ff5", "#fecc33", "#e6f4ff"],
  }),
  usagi: Object.freeze({
    rope: "#f4a498",
    ropeOutline: "#5a3924",
    clasp: "#fce8b6",
    ring: "#f2988f",
    ringReady: "#ffd86b",
    glow: "rgba(244, 164, 152, 0.52)",
    sparks: ["#fce8b6", "#f59ca0", "#ffe57a"],
  }),
  hellokitty: Object.freeze({
    rope: "#f23b5b",
    ropeOutline: "#4a1624",
    clasp: "#ffd6e4",
    ring: "#f23b5b",
    ringReady: "#ff8ab0",
    glow: "rgba(242, 59, 91, 0.48)",
    sparks: ["#f23b5b", "#ffb8cf", "#ffe47a"],
  }),
  rilakkuma: Object.freeze({
    rope: "#d8922e",
    ropeOutline: "#56341c",
    clasp: "#ffd829",
    ring: "#d8922e",
    ringReady: "#ffd829",
    glow: "rgba(255, 216, 41, 0.52)",
    sparks: ["#ffd829", "#e5a958", "#fff5cc"],
  }),
  cat: Object.freeze({
    rope: "#709fa3",
    ropeOutline: "#432b21",
    clasp: "#a2dc9b",
    ring: "#7cc8e8",
    ringReady: "#9ae3a4",
    glow: "rgba(110, 193, 255, 0.5)",
    sparks: ["#a2dc9b", "#fbf5cc", "#6ec1ff"],
  }),
  xiaohei2d: Object.freeze({
    rope: "#709fa3",
    ropeOutline: "#432b21",
    clasp: "#a2dc9b",
    ring: "#a2dc9b",
    ringReady: "#7ce89a",
    glow: "rgba(162, 220, 155, 0.52)",
    sparks: ["#a2dc9b", "#ffffdd", "#7ce89a"],
  }),
  custom: Object.freeze({
    rope: "#709fa3",
    ropeOutline: "#3d2518",
    clasp: "#7ce89a",
    ring: "#7ce89a",
    ringReady: "#ffd859",
    glow: "rgba(124, 232, 154, 0.52)",
    sparks: ["#7ce89a", "#ffd859", "#8ec4fc"],
  }),
});

export function getStageFxPalette(skinId = "capybara") {
  const key = String(skinId || "capybara").trim().toLowerCase();
  return STAGE_FX_PALETTES[key] || STAGE_FX_PALETTES.custom;
}

const ACTION_DURATIONS = Object.freeze({
  wind: 2.2,
  eat: 1.9,
  tea: 2.4,
  hum: 2.4,
  yawn: 1.85,
  bored: 1.9,
  walk: 2.2,
  run: 1.85,
  lookback: 1.4,
  peek_pose: 1.6,
  back: 1.5,
});

export function createUniversalStageFx(opts = {}) {
  const rand = typeof opts.rand === "function" ? opts.rand : () => Math.random();
  let entrance = null; // { mode: "swim" | "wake", t, dur, fromDir, landed }
  let action = null; // { kind, t, dur, dir }
  let handPressed = false;
  let handCharge = 0;
  let handRebound = null; // { t, dur, popped }
  let landingRing = null; // { t, dur }

  function reset() {
    entrance = null;
    action = null;
    handPressed = false;
    handCharge = 0;
    handRebound = null;
    landingRing = null;
  }

  function startEntrance(mode = "swim") {
    if (mode === "off") return null;
    const resolved = mode === "random" ? (rand() < 0.5 ? "swim" : "wake") : mode === "wake" ? "wake" : "swim";
    action = null;
    entrance = {
      mode: resolved,
      t: 0,
      dur: resolved === "wake" ? 1.55 : 1.48,
      fromDir: rand() < 0.5 ? -1 : 1,
      landed: false,
    };
    return resolved;
  }

  function startAction(kind) {
    const dur = ACTION_DURATIONS[kind];
    if (!dur) return false;
    entrance = null;
    action = {
      kind,
      t: 0,
      dur,
      dir: rand() < 0.5 ? -1 : 1,
    };
    return true;
  }

  function handDown() {
    handPressed = true;
    handRebound = null;
  }

  function handUp() {
    if (!handPressed) return { popped: false, charge: 0 };
    const charge = handCharge;
    const popped = charge >= HAND_POP_THRESHOLD;
    handPressed = false;
    handCharge = 0;
    if (charge > 0.08) {
      handRebound = { t: 0, dur: popped ? 0.5 : 0.32, popped };
      if (popped) landingRing = { t: 0, dur: 0.58 };
    }
    return { popped, charge };
  }

  function cancelHand() {
    handPressed = false;
    handCharge = 0;
  }

  function isActive() {
    return !!(
      entrance ||
      action ||
      handPressed ||
      handCharge > 0.01 ||
      handRebound ||
      landingRing
    );
  }

  function step(dtRaw, { grabbed = false } = {}) {
    const dt = clamp(Number(dtRaw) || 0.016, 0.001, 0.09);
    const events = { entranceLanded: false };

    // 拖拽 3D 角色时完全交由原生 WebGL 引擎处理悬空摆荡与松手回弹，不叠 2D 线也不改 CSS transform
    if (grabbed) {
      entrance = null;
      action = null;
      handPressed = false;
      handCharge = 0;
      handRebound = null;
      landingRing = null;
      return events;
    }

    // 1. 出场动画推进
    if (entrance) {
      entrance.t += dt;
      if (entrance.mode === "swim" && !entrance.landed && entrance.t >= 0.72) {
        entrance.landed = true;
        landingRing = { t: 0, dur: 0.62 };
        events.entranceLanded = true;
      }
      if (entrance.t >= entrance.dur) {
        entrance = null;
      }
    }

    // 2. 动作编排推进
    if (action) {
      action.t += dt;
      if (action.t >= action.dur) action = null;
    }

    // 3. 撸猫手压扁充能与回弹
    if (handPressed) {
      handCharge = Math.min(1, handCharge + dt / HAND_CHARGE_SEC);
    } else if (handCharge > 0) {
      handCharge = Math.max(0, handCharge - dt * 6);
    }
    if (handRebound) {
      handRebound.t += dt;
      if (handRebound.t >= handRebound.dur) handRebound = null;
    }

    // 4. 脚底波纹环
    if (landingRing) {
      landingRing.t += dt;
      if (landingRing.t >= landingRing.dur) landingRing = null;
    }

    return events;
  }

  function getTransform() {
    let tx = 0;
    let ty = 0;
    let rotDeg = 0;
    let sx = 1;
    let sy = 1;
    let opacity = 1;
    let active = false;

    // 1. 出场动画
    if (entrance) {
      active = true;
      if (entrance.mode === "swim") {
        if (entrance.t < 0.72) {
          const p = clamp(entrance.t / 0.72, 0, 1);
          const ease = 1 - Math.pow(1 - p, 3);
          tx += entrance.fromDir * (1 - ease) * 165;
          ty += -(1 - ease) * 84 + Math.sin(p * Math.PI * 3) * 7 - Math.sin(p * Math.PI) * 34;
          rotDeg += -entrance.fromDir * (1 - ease) * 360;
          const sc = lerp(0.62, 1.0, ease);
          sx *= sc * (1 + Math.sin(p * Math.PI) * 0.06);
          sy *= sc * (1 - Math.sin(p * Math.PI) * 0.05);
          opacity = clamp(p * 3.2, 0, 1);
        } else {
          const lp = clamp((entrance.t - 0.72) / (entrance.dur - 0.72), 0, 1);
          const damp = Math.exp(-lp * 4.5);
          const impact = Math.sin(lp * Math.PI * 3.0);
          sx *= 1 + impact * 0.16 * damp;
          sy *= 1 - impact * 0.17 * damp;
          ty -= Math.abs(Math.sin(lp * Math.PI * 2)) * 22 * damp;
          rotDeg += entrance.fromDir * Math.sin(lp * Math.PI * 2) * 5 * damp;
        }
      } else {
        // wake: 睡眼惺忪蜷缩 → 舒展伸大懒腰 → 开心轻跳定格
        const p = clamp(entrance.t / entrance.dur, 0, 1);
        if (p < 0.36) {
          const k = p / 0.36;
          const breathe = Math.sin(k * Math.PI * 2) * 0.025;
          sx *= 1.07 + breathe;
          sy *= 0.9 - breathe;
          ty += 8;
          rotDeg += Math.sin(k * Math.PI) * -4;
        } else if (p < 0.76) {
          const k = (p - 0.36) / 0.4;
          const arch = Math.sin(k * Math.PI);
          sx *= lerp(1.06, 0.9, arch);
          sy *= lerp(0.92, 1.13, arch);
          ty += lerp(6, -12, arch);
          rotDeg += Math.sin(k * Math.PI * 2) * 6;
        } else {
          const k = (p - 0.76) / 0.24;
          const bounce = Math.sin(k * Math.PI);
          sx *= 1 + bounce * 0.06;
          sy *= 1 - bounce * 0.06;
          ty -= bounce * 10;
        }
      }
    }

    // 3. 角色互动动作编排
    if (action) {
      active = true;
      const p = clamp(action.t / action.dur, 0, 1);
      const env = Math.sin(p * Math.PI);
      if (action.kind === "wind") {
        const gust = Math.sin(p * Math.PI * 6) * 0.35 + 0.65;
        rotDeg += -action.dir * (10 * env * gust);
        tx += -action.dir * 8 * env * gust;
        sx *= 1 + 0.04 * env;
        sy *= 1 - 0.03 * env;
      } else if (action.kind === "eat") {
        const chomp = Math.abs(Math.sin(p * Math.PI * 6));
        sx *= 1 + chomp * 0.09 * env;
        sy *= 1 - chomp * 0.08 * env;
        ty += chomp * 5 * env;
      } else if (action.kind === "tea") {
        const sip = Math.sin(p * Math.PI * 2);
        ty += Math.sin(p * Math.PI * 4) * 3 * env;
        rotDeg += sip * 4 * env;
      } else if (action.kind === "hum") {
        const groove = Math.sin(p * Math.PI * 6);
        rotDeg += groove * 8.5 * env;
        ty -= Math.abs(groove) * 9 * env;
        sx *= 1 + Math.abs(groove) * 0.04 * env;
      } else if (action.kind === "yawn" || action.kind === "bored") {
        const stretch = Math.sin(p * Math.PI);
        sx *= 1 - 0.09 * stretch;
        sy *= 1 + 0.12 * stretch;
        ty -= 10 * stretch;
        rotDeg += Math.sin(p * Math.PI * 2) * 5;
      } else if (action.kind === "walk" || action.kind === "run") {
        const amp = action.kind === "run" ? 54 : 32;
        const freq = action.kind === "run" ? 8 : 5;
        const stride = Math.sin(p * Math.PI * 2);
        const hop = Math.abs(Math.sin(p * Math.PI * freq));
        tx += action.dir * stride * amp * env;
        ty -= hop * (action.kind === "run" ? 18 : 9) * env;
        rotDeg += action.dir * Math.cos(p * Math.PI * 2) * (action.kind === "run" ? 9 : 4.5) * env;
      } else if (action.kind === "lookback" || action.kind === "peek_pose" || action.kind === "back") {
        rotDeg += action.dir * 10 * env;
        ty += (action.kind === "peek_pose" ? 10 : -4) * env;
        sx *= 1 + 0.04 * env;
        sy *= 1 - 0.04 * env;
      }
    }

    // 4. 撸猫手压扁充能与弹出回弹
    if (handCharge > 0.01) {
      active = true;
      const c = handCharge;
      const tremble = c >= HAND_POP_THRESHOLD ? Math.sin(c * 90 + Date.now() * 0.05) * 2.2 : 0;
      sx *= 1 + 0.2 * c;
      sy *= 1 - 0.24 * c;
      ty += 16 * c;
      tx += tremble;
    }
    if (handRebound) {
      active = true;
      const p = clamp(handRebound.t / handRebound.dur, 0, 1);
      const damp = Math.exp(-p * 5.2);
      const amp = handRebound.popped ? 0.2 : 0.1;
      const wave = Math.sin(p * Math.PI * 2.5);
      sx *= 1 - wave * amp * damp;
      sy *= 1 + wave * amp * 1.15 * damp;
      ty -= Math.max(0, wave) * (handRebound.popped ? 26 : 10) * damp;
    }

    return { active, tx, ty, rotDeg, sx, sy, opacity };
  }

  function getOverlayState() {
    return {
      chargeRing: handCharge > 0.08 ? { active: true, progress: handCharge, ready: handCharge >= HAND_POP_THRESHOLD } : null,
      landingRing: landingRing ? { active: true, progress: clamp(landingRing.t / landingRing.dur, 0, 1) } : null,
      swimTrail:
        entrance && entrance.mode === "swim" && entrance.t < 0.78
          ? { active: true, progress: clamp(entrance.t / 0.78, 0, 1), fromDir: entrance.fromDir }
          : null,
      zzz:
        entrance && entrance.mode === "wake" && entrance.t < 0.75
          ? { active: true, progress: clamp(entrance.t / 0.75, 0, 1) }
          : null,
      wind: action && action.kind === "wind" ? { active: true, progress: clamp(action.t / action.dur, 0, 1), dir: action.dir } : null,
      teaSteam: action && action.kind === "tea" ? { active: true, progress: clamp(action.t / action.dur, 0, 1) } : null,
      musicNotes: action && action.kind === "hum" ? { active: true, progress: clamp(action.t / action.dur, 0, 1) } : null,
      dustPuffs:
        action && (action.kind === "walk" || action.kind === "run")
          ? { active: true, progress: clamp(action.t / action.dur, 0, 1), fast: action.kind === "run", dir: action.dir }
          : null,
    };
  }

  return {
    reset,
    startEntrance,
    startAction,
    handDown,
    handUp,
    cancelHand,
    isActive,
    step,
    getTransform,
    getOverlayState,
  };
}
