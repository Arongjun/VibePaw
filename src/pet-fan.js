// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 环绕角色的独立透明扇形右键浮窗（浮光瓷白 × 彩色圆勋章 × 星轨云环）：
 * - 柔和虚线星轨连接环绕胶囊，形成统一精致的环绕光环
 * - 严格保持所有胶囊悬停在角色肩颈以上、远离底部 Dock 与小跟班活动区，且通过迭代防撞算法零重叠
 */

const T = window.__TAURI__;
const invoke = (cmd, args = {}) => (T?.core?.invoke ? T.core.invoke(cmd, args) : Promise.resolve(null));
const listen = (ev, cb) => (T?.event?.listen ? T.event.listen(ev, cb) : Promise.resolve(() => {}));

const rootEl = document.getElementById("fan-root");
let curState = {};
let activeSub = null; // null | "act" | "hx" | "skins"

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function closeFan() {
  activeSub = null;
  invoke("close_pet_fan").catch(() => {});
}

function dispatchAction(payload, keepOpen = false) {
  invoke("dispatch_pet_menu_action", { payload }).catch(() => {});
  if (!keepOpen) closeFan();
}

/**
 * 计算安全展弧角度：贴近右/左屏边时轻幅抬升受限侧，同时严控另一侧不下坠至 Dock 底栏区域。
 */
function resolveSafeArcSpan(anchorX, winW, rx, padX, baseStart, baseEnd) {
  const leftAvail = Math.max(0, anchorX - padX);
  const rightAvail = Math.max(0, winW - anchorX - padX);
  let startDeg = baseStart;
  let endDeg = baseEnd;

  if (rightAvail < rx) {
    const cosRight = clamp((rightAvail - 4) / Math.max(1, rx), -0.65, 1);
    const minRightDeg = (Math.acos(cosRight) * 180) / Math.PI;
    endDeg = Math.max(endDeg, Math.min(72, minRightDeg));
    const lost = Math.max(0, endDeg - baseEnd);
    startDeg = Math.min(194, baseStart + lost * 0.35);
  }
  if (leftAvail < rx) {
    const cosLeft = clamp(-(leftAvail - 4) / Math.max(1, rx), -1, 0.65);
    const maxLeftDeg = (Math.acos(cosLeft) * 180) / Math.PI;
    startDeg = Math.min(startDeg, Math.max(108, maxLeftDeg));
    const lost = Math.max(0, baseStart - startDeg);
    endDeg = Math.max(-14, baseEnd - lost * 0.35);
  }
  return [startDeg, endDeg];
}

/**
 * 迭代碰撞分离：确保胶囊两两留出 10px 呼吸缝，且严格不压入宠物头部禁区、不下坠至底栏 Dock。
 */
function solveNonOverlappingPositions(nodes, { anchorX, anchorY, keepRx, keepRy, winW, winH, maxY, padTop = 24 }) {
  const gapX = 11;
  const gapY = 10;
  const botLimit = Math.min(winH - 22, maxY);
  for (let iter = 0; iter < 20; iter++) {
    let moved = false;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        const minDx = (a.w + b.w) * 0.5 + gapX;
        const minDy = (a.h + b.h) * 0.5 + gapY;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const ox = minDx - Math.abs(dx);
        const oy = minDy - Math.abs(dy);
        if (ox > 0 && oy > 0) {
          moved = true;
          if (ox < oy * 1.1) {
            const sx = dx === 0 ? (i < j ? 1 : -1) : Math.sign(dx);
            const push = ox * 0.55;
            a.x -= sx * push;
            b.x += sx * push;
          } else {
            const sy = dy === 0 ? (i < j ? -1 : 1) : Math.sign(dy);
            const push = oy * 0.55;
            a.y -= sy * push;
            b.y += sy * push;
          }
        }
      }
    }
    for (const n of nodes) {
      const ex = (n.x - anchorX) / Math.max(1, keepRx + n.w * 0.38);
      const ey = (n.y - anchorY) / Math.max(1, keepRy + n.h * 0.44);
      const d = Math.hypot(ex, ey);
      if (d < 1) {
        moved = true;
        const nx = d > 0.001 ? ex / d : 0;
        const ny = d > 0.001 ? ey / d : -1;
        n.x = anchorX + nx * (keepRx + n.w * 0.4);
        n.y = anchorY + ny * (keepRy + n.h * 0.46);
      }
      const halfW = n.w * 0.5 + 8;
      const halfH = n.h * 0.5 + 4;
      n.x = clamp(n.x, halfW, Math.max(halfW, winW - halfW));
      n.y = clamp(n.y, Math.max(padTop, halfH), Math.max(padTop, botLimit - halfH));
    }
    if (!moved) break;
  }
}

function estimatePillWidth(label, hasSub, hint) {
  let units = 0;
  for (const ch of String(label || "")) {
    units += /[\u4e00-\u9fff]/.test(ch) ? 13 : 8;
  }
  const hintW = hint ? String(hint).length * 9 + 16 : 0;
  return clamp(Math.round(units + 50 + (hasSub ? 18 : 0) + hintW), 88, 152);
}

function buildArcHaloSvg(nodes, winW, winH) {
  if (nodes.length < 2) return null;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "fan-arc-svg");
  svg.setAttribute("viewBox", `0 0 ${Math.round(winW)} ${Math.round(winH)}`);
  const path = document.createElementNS(ns, "path");
  path.setAttribute("class", "fan-arc-line");
  let d = `M ${nodes[0].x.toFixed(1)} ${nodes[0].y.toFixed(1)}`;
  for (let i = 1; i < nodes.length; i++) {
    const p0 = nodes[i - 1];
    const p1 = nodes[i];
    const mx = ((p0.x + p1.x) * 0.5).toFixed(1);
    const my = ((p0.y + p1.y) * 0.5 - 6).toFixed(1);
    d += ` Q ${mx} ${my} ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}

function buildPill({ act, label, color, tint, icon, chevron, hint, xPx, yPx, tilt, delayMs, active }) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "fan-pill";
  if (active) btn.classList.add("is-on");
  btn.dataset.fanAct = act;
  btn.style.setProperty("--fx", `${Math.round(xPx)}px`);
  btn.style.setProperty("--fy", `${Math.round(yPx)}px`);
  btn.style.setProperty("--fc", color);
  if (tint) btn.style.setProperty("--ftint", tint);
  btn.style.setProperty("--ftilt", `${tilt}deg`);
  btn.style.setProperty("--fdelay", `${delayMs}ms`);

  const medal = document.createElement("span");
  medal.className = "fp-medal";
  if (icon) {
    const img = document.createElement("img");
    img.src = `assets/ui/menu/${icon}`;
    img.alt = "";
    img.draggable = false;
    medal.append(img);
  }
  btn.append(medal);

  const span = document.createElement("span");
  span.textContent = label;
  btn.append(span);

  if (hint) {
    const badge = document.createElement("em");
    badge.className = "fp-hint";
    badge.textContent = hint;
    btn.append(badge);
  }
  if (chevron) {
    const chev = document.createElement("i");
    chev.className = "fp-chev";
    chev.setAttribute("aria-hidden", "true");
    chev.textContent = "›";
    btn.append(chev);
  }
  return btn;
}

function buildSticker({ act, val, label, color, icon, emoji, xPx, yPx, tilt, delayMs, active }) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "fan-sticker";
  if (active) btn.classList.add("is-on");
  btn.dataset.fanAct = act;
  if (val != null) btn.dataset.fanVal = String(val);
  btn.style.setProperty("--fx", `${Math.round(xPx)}px`);
  btn.style.setProperty("--fy", `${Math.round(yPx)}px`);
  btn.style.setProperty("--ftilt", `${tilt}deg`);
  btn.style.setProperty("--fdelay", `${delayMs}ms`);
  const orb = document.createElement("i");
  orb.className = "fs-orb";
  orb.style.setProperty("--pc", color);
  if (icon) {
    const img = document.createElement("img");
    img.src = `assets/ui/menu/${icon}`;
    img.alt = "";
    img.draggable = false;
    orb.append(img);
  } else {
    orb.textContent = emoji || "✨";
  }
  const span = document.createElement("span");
  span.textContent = label;
  btn.append(orb, span);
  return btn;
}

function renderFan() {
  if (!rootEl) return;
  const st = curState || {};
  const geo = st.fanGeo || {};
  const winW = window.innerWidth || geo.winW || 440;
  const winH = window.innerHeight || geo.winH || 300;
  const anchorX = Number.isFinite(geo.anchorX) ? geo.anchorX : winW * 0.5;
  const anchorY = Number.isFinite(geo.anchorY) ? geo.anchorY : winH * 0.68;
  const catHalfW = Math.max(46, Number(geo.catHalfW) || 64);
  const catHalfH = Math.max(54, Number(geo.catHalfH) || 76);

  const isSleeping = !!st.manualSleep || !!st.sleeping;
  const isXiaohei2d = (st.skin || "xiaohei2d") === "xiaohei2d";
  const isCatSkin = isXiaohei2d || st.skin === "cat";
  const compOn = !!st.companionConfig?.enabled;
  const buddyPillLabel = isCatSkin || st.companionConfig?.style === "heixiu" ? "小黑球" : (st.buddyName || "小跟班");
  const buddySubTitle = st.companionConfig?.style === "heixiu" ? "小黑球" : (st.buddyName || "桌面小跟班");
  const kbMode = st.keyboardMode || "typing";
  const frag = document.createDocumentFragment();
  // 所有胶囊严格停留在猫肩以上，永不下坠到 Dock / 底栏小黑球区域
  const maxSafeY = Math.min(winH - 28, anchorY + catHalfH * 0.16);

  if (!activeSub) {
    const items = [
      { act: "panel", label: "设置", color: "#f6cf55", tint: "#fff8e1", icon: "ic_set.png", active: false },
      { act: "sleep", label: isSleeping ? "叫醒" : "睡觉", color: "#9dbcf9", tint: "#eef4ff", icon: isSleeping ? "ic_wake.png" : "ic_sleep.png", active: isSleeping },
      { act: "sub:act", label: "动作", color: "#f7b580", tint: "#fff3e8", icon: "ic_act.png", chevron: true, active: false },
      { act: "sub:hx", label: buddyPillLabel, color: "#8ec4fc", tint: "#edf6ff", icon: "ic_hx.png", chevron: true, active: compOn },
      { act: "hand", label: "撸猫手", color: "#7fd6cb", tint: "#eaf9f7", icon: "ic_hand.png", hint: "中键", active: !!st.handMode },
      isXiaohei2d
        ? { act: "compact", label: st.xiaoheiCompact ? "展开" : "收成球", color: "#c5a9f2", tint: "#f5efff", icon: "ic_compact.png", hint: "双击", active: !!st.xiaoheiCompact }
        : { act: "sub:skins", label: "换角色", color: "#c5a9f2", tint: "#f5efff", icon: "ic_more.png", chevron: true, active: false },
    ];

    const rx = Math.max(142, catHalfW + 78);
    const ry = Math.max(122, catHalfH + 48);
    const [startDeg, endDeg] = resolveSafeArcSpan(anchorX, winW, rx, 62, 184, -4);
    const n = items.length;

    const nodes = items.map((it, idx) => {
      const frac = n > 1 ? idx / (n - 1) : 0.5;
      const deg = startDeg + (endDeg - startDeg) * frac;
      const rad = (deg * Math.PI) / 180;
      const w = estimatePillWidth(it.label, !!it.chevron, it.hint);
      return {
        it,
        idx,
        w,
        h: 38,
        x: anchorX + Math.cos(rad) * rx,
        y: anchorY - Math.sin(rad) * ry,
        tilt: ((frac - 0.5) * 12).toFixed(1),
      };
    });

    solveNonOverlappingPositions(nodes, {
      anchorX,
      anchorY,
      keepRx: catHalfW + 10,
      keepRy: catHalfH + 8,
      winW,
      winH,
      maxY: maxSafeY,
      padTop: 24,
    });

    const arcSvg = buildArcHaloSvg(nodes, winW, winH);
    if (arcSvg) frag.append(arcSvg);

    for (const node of nodes) {
      frag.append(buildPill({
        ...node.it,
        xPx: node.x,
        yPx: node.y,
        tilt: node.tilt,
        delayMs: node.idx * 22,
      }));
    }
  } else {
    let subItems = [];
    let subTitle = "返回";
    if (activeSub === "act") {
      subTitle = "动作";
      subItems = [
        { act: "pet:wind", label: "吹风", color: "#a9d7a0", icon: "ic_wind.png" },
        { act: "pet:eat", label: "干饭", color: "#f3b280", emoji: "🍳" },
        { act: "pet:tea", label: "喝茶", color: "#a7d7c5", emoji: "🍵" },
        { act: "pet:hum", label: "哼歌", color: "#f4a7c3", icon: "ic_hum.png" },
        { act: "pet:walk", label: "散步", color: "#efc442", emoji: "🚶" },
        { act: "kbd", label: kbMode === "off" ? "开键盘" : kbMode === "typing" ? "常驻键" : "打字出", color: "#8ec5f6", icon: "ic_kbd.png", active: kbMode !== "off" },
        { act: "peek", label: "贴边", color: "#c3a8ef", icon: "ic_hide.png", active: !!st.toggles?.peek },
        { act: "sub:skins", label: "换角色", color: "#86d5cc", icon: "ic_more.png" },
      ];
    } else if (activeSub === "hx") {
      subTitle = buddySubTitle;
      subItems = [
        { act: "hx:toggle", label: compOn ? "关满屏" : "开满屏", color: compOn ? "#a9d7a0" : "#8dc0fa", icon: "ic_hx.png", active: compOn },
        { act: "hx:dispatch", label: "派 1 只", color: "#8ec5f6", emoji: "🐾" },
        { act: "hx:trick", label: "变花样", color: "#f2d46a", emoji: "🎪" },
        { act: "hx:bowling", label: "保龄球", color: "#f8a297", emoji: "🎳" },
        { act: "hx:tower", label: "叠罗汉", color: "#86d5cc", emoji: "🗼" },
        { act: "hx:merge_all", label: "全合体", color: "#c3a8ef", emoji: "🫧" },
        { act: "hx:sneeze", label: "打喷嚏", color: "#f3b280", emoji: "💨" },
        { act: "hx:recall_all", label: "全召回", color: "#a9d7a0", emoji: "🏠" },
      ];
    } else if (activeSub === "skins") {
      subTitle = "换角色";
      const curSkin = st.skin || "xiaohei2d";
      const skins = [
        { val: "xiaohei2d", label: "小黑2D", color: "#a9d7a0", emoji: "🐈‍⬛" },
        { val: "capybara", label: "水豚", color: "#f3b280", emoji: "🍊" },
        { val: "naiwa", label: "奶蛙", color: "#f8a297", emoji: "🐸" },
        { val: "dimo", label: "迪莫", color: "#8dc0fa", emoji: "⭐" },
        { val: "usagi", label: "乌萨奇", color: "#f2d46a", emoji: "🐰" },
        { val: "hellokitty", label: "Kitty", color: "#f4a7c3", emoji: "🎀" },
        { val: "rilakkuma", label: "轻松熊", color: "#efc442", emoji: "🐻" },
        { val: "cat", label: "小黑3D", color: "#c3a8ef", emoji: "🐾" },
      ];
      subItems = skins.map((s) => ({
        act: "skin",
        val: s.val,
        label: s.label,
        color: s.color,
        emoji: s.emoji,
        active: curSkin === s.val,
      }));
    }

    const rx = Math.max(140, catHalfW + 76);
    const ry = Math.max(122, catHalfH + 52);
    const [startDeg, endDeg] = resolveSafeArcSpan(anchorX, winW, rx, 40, 190, -10);
    const n = subItems.length;

    const nodes = subItems.map((it, idx) => {
      const frac = n > 1 ? idx / (n - 1) : 0.5;
      const deg = startDeg + (endDeg - startDeg) * frac;
      const rad = (deg * Math.PI) / 180;
      return {
        it,
        idx,
        w: 56,
        h: 58,
        x: anchorX + Math.cos(rad) * rx,
        y: anchorY - Math.sin(rad) * ry,
        tilt: ((frac - 0.5) * 11).toFixed(1),
      };
    });

    solveNonOverlappingPositions(nodes, {
      anchorX,
      anchorY,
      keepRx: catHalfW + 8,
      keepRy: catHalfH + 6,
      winW,
      winH,
      maxY: maxSafeY,
      padTop: 32,
    });

    const arcSvg = buildArcHaloSvg(nodes, winW, winH);
    if (arcSvg) frag.append(arcSvg);

    for (const node of nodes) {
      frag.append(buildSticker({
        ...node.it,
        xPx: node.x,
        yPx: node.y,
        tilt: node.tilt,
        delayMs: node.idx * 16,
      }));
    }

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "fan-back";
    backBtn.dataset.fanAct = "sub:back";
    backBtn.style.setProperty("--fx", `${Math.round(clamp(anchorX, 52, winW - 52))}px`);
    backBtn.style.setProperty("--fy", `${Math.round(clamp(anchorY - catHalfH - 12, 68, maxSafeY - 12))}px`);
    backBtn.textContent = `← ${subTitle}`;
    frag.append(backBtn);
  }

  rootEl.replaceChildren(frag);
}

rootEl?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-fan-act]");
  if (!btn) {
    closeFan();
    return;
  }
  const act = btn.dataset.fanAct || "";
  const val = btn.dataset.fanVal || "";

  if (act === "panel") {
    dispatchAction({ act: "open-settings-center", mode: "appearance" });
    return;
  }
  if (act === "sub:back") {
    activeSub = null;
    renderFan();
    return;
  }
  if (act.startsWith("sub:")) {
    activeSub = act.slice(4);
    renderFan();
    return;
  }
  if (act === "sleep" || act === "hand" || act === "compact") {
    dispatchAction({ act: "pet-action", action: act });
    return;
  }
  if (act === "peek") {
    dispatchAction({ act: "peek" });
    return;
  }
  if (act === "kbd") {
    const cur = curState?.keyboardMode || "typing";
    const next = cur === "typing" ? "always" : cur === "always" ? "off" : "typing";
    dispatchAction({ act: "keyboard-mode", mode: next });
    return;
  }
  if (act.startsWith("pet:")) {
    dispatchAction({ act: "pet-action", action: act.slice(4) });
    return;
  }
  if (act.startsWith("hx:")) {
    const sub = act.slice(3);
    if (sub === "toggle") {
      const next = !curState?.companionConfig?.enabled;
      curState = { ...curState, companionConfig: { ...(curState?.companionConfig || {}), enabled: next } };
      dispatchAction({ act: "companion-toggle", enabled: next }, true);
      renderFan();
      return;
    }
    if (!curState?.companionConfig?.enabled && sub !== "recall_all") {
      dispatchAction({ act: "companion-toggle", enabled: true }, true);
    }
    dispatchAction({ act: "companion-action", action: sub });
    return;
  }
  if (act === "skin" && val) {
    dispatchAction({ act: "skin", skin: val });
  }
});

window.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  closeFan();
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeFan();
});

listen("pet-fan-state", (e) => {
  curState = e?.payload && typeof e.payload === "object" ? e.payload : {};
  activeSub = null;
  renderFan();
});

invoke("get_pet_fan_state")
  .then((st) => {
    if (st && typeof st === "object") {
      curState = st;
      renderFan();
    }
  })
  .catch(() => {});
