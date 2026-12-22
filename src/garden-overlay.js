// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 窗台花园与草帽园丁猫全屏透明覆层渲染器（macOS + Windows 跨平台）：
 * - 加载 WebP 精灵图集（26 组猫动作 + 12 种三阶段花卉 + 4 种蝴蝶），Retina 高清渲染
 * - Z 序前窗遮挡裁剪（evenodd 剪裁路径）：草坪、小花、水珠、蝴蝶与小猫自然躲在上层窗口之后
 * - 阵风式草叶与花株多层水平剪切摇曳 + 浇湿高光 + 实时眼神跟鼠标 + 圣诞帽换装
 * - 平时全屏完全穿透，仅悬停猫/草坪/菜单时动态接管鼠标；支持右键种花/换花/拔花/重置
 */

import {
  ACTION_META,
  FLOWER_SPECIES,
  WindowGardenerEngine,
  clamp,
} from "./garden-engine.js";
import GARDEN_MANIFEST from "./assets/gardener/manifest.js";

const T = window.__TAURI__;
const core = T?.core;
const canvas = document.getElementById("garden-canvas");
const ctx = canvas.getContext("2d", { alpha: true });
const menuEl = document.getElementById("garden-menu");

const engine = new WindowGardenerEngine();
let manifest = GARDEN_MANIFEST;
let catImg = null;
let plantsImg = null;
let bflyImg = null;
let assetsReady = false;

let dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
let viewW = window.innerWidth || 1440;
let viewH = window.innerHeight || 900;
let bufOx = 0;
let bufOy = 0;
let bufW = 0;
let bufH = 0;
let bufPixelW = 0;
let bufPixelH = 0;
let shrinkSince = 0;
let rafId = 0;
let hoverHit = false;
let menuOpen = false;
let menuCtx = null; // { type: "cat" | "plant" | "lawn", index, u }

const BUCKET = 64;
const MIN_BUF_W = 320;
const MIN_BUF_H = 160;
const SHRINK_DELAY_MS = 3000;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = reject;
    im.src = src;
  });
}

async function loadAssets() {
  try {
    [catImg, plantsImg, bflyImg] = await Promise.all([
      loadImage("assets/gardener/cat_atlas.webp"),
      loadImage("assets/gardener/plants_atlas.webp"),
      loadImage("assets/gardener/bfly_atlas.webp"),
    ]);
    assetsReady = true;
  } catch (err) {
    console.error("[garden-overlay] failed to load gardener assets:", err);
  }
}

function releaseCanvasBuffer() {
  if (bufPixelW || bufPixelH) {
    canvas.width = 0;
    canvas.height = 0;
    bufPixelW = 0;
    bufPixelH = 0;
  }
  bufOx = 0;
  bufOy = 0;
  bufW = 0;
  bufH = 0;
  shrinkSince = 0;
}

function resizeCanvas() {
  dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  viewW = window.innerWidth || 1440;
  viewH = window.innerHeight || 900;
  shrinkSince = 0;
}

function computeGardenBounds(band) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x0, y0, x1, y1) => {
    if (x0 < minX) minX = x0;
    if (y0 < minY) minY = y0;
    if (x1 > maxX) maxX = x1;
    if (y1 > maxY) maxY = y1;
  };

  if (band && band.width >= 40) {
    const plantHeadroom = Math.max(88, 66 * engine.config.plantScale + 34);
    grow(band.x0 - 24, band.y - plantHeadroom, band.x1 + 24, band.y + 12);
  }
  const cb = engine.getCatBox();
  grow(cb.x - 46, cb.y - 46, cb.x + cb.w + 46, cb.y + cb.h + 26);
  for (const b of engine.butterflies) {
    grow(b.px - 44, b.py - 44, b.px + 44, b.py + 44);
  }
  for (const p of engine.particles) {
    grow(p.x - 18, p.y - 18, p.x + 18, p.y + 18);
  }
  for (const badge of engine.badges) {
    grow(badge.x - 96, badge.y - 26, badge.x + 96, badge.y + 18);
  }
  if (!Number.isFinite(minX)) return null;
  const x0 = Math.max(0, Math.floor(minX));
  const y0 = Math.max(0, Math.floor(minY));
  const x1 = Math.min(viewW, Math.ceil(maxX));
  const y1 = Math.min(viewH, Math.ceil(maxY));
  if (x1 <= x0 || y1 <= y0) return null;
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

// 动态包围盒画布：仅包裹活跃窗台草坪/小猫/蝴蝶区域（相比全屏 4K 2D 画布降低 85~92% 显存，且窗口拖动只平移 CSS 零纹理重建）
function fitDynamicCanvas(band, nowMs) {
  const need = computeGardenBounds(band);
  if (!need) {
    releaseCanvasBuffer();
    return null;
  }
  const enclosed =
    bufW > 0 &&
    bufH > 0 &&
    need.x0 >= bufOx &&
    need.y0 >= bufOy &&
    need.x1 <= bufOx + bufW &&
    need.y1 <= bufOy + bufH;

  let wantOx = bufOx;
  let wantOy = bufOy;
  let wantW = bufW;
  let wantH = bufH;

  if (!enclosed) {
    shrinkSince = 0;
    const pad = 44;
    const rw = Math.min(viewW, Math.max(MIN_BUF_W, Math.ceil((need.w + pad * 2) / BUCKET) * BUCKET));
    const rh = Math.min(viewH, Math.max(MIN_BUF_H, Math.ceil((need.h + pad * 2) / BUCKET) * BUCKET));
    wantW = Math.min(viewW, Math.max(rw, bufW > 0 && rw <= bufW ? bufW : rw));
    wantH = Math.min(viewH, Math.max(rh, bufH > 0 && rh <= bufH ? bufH : rh));
    const cx = (need.x0 + need.x1) * 0.5;
    const cy = (need.y0 + need.y1) * 0.5;
    wantOx = Math.max(0, Math.min(viewW - wantW, Math.round(cx - wantW * 0.5)));
    wantOy = Math.max(0, Math.min(viewH - wantH, Math.round(cy - wantH * 0.5)));
    if (need.x0 < wantOx) wantOx = Math.max(0, need.x0);
    if (need.y0 < wantOy) wantOy = Math.max(0, need.y0);
    if (need.x1 > wantOx + wantW) wantOx = Math.max(0, Math.min(viewW - wantW, need.x1 - wantW));
    if (need.y1 > wantOy + wantH) wantOy = Math.max(0, Math.min(viewH - wantH, need.y1 - wantH));
  } else {
    const tightW = Math.min(viewW, Math.max(MIN_BUF_W, Math.ceil((need.w + 88) / BUCKET) * BUCKET));
    const tightH = Math.min(viewH, Math.max(MIN_BUF_H, Math.ceil((need.h + 88) / BUCKET) * BUCKET));
    if (tightW * tightH < bufW * bufH * 0.55) {
      if (!shrinkSince) shrinkSince = nowMs;
      if (nowMs - shrinkSince >= SHRINK_DELAY_MS) {
        shrinkSince = 0;
        wantW = tightW;
        wantH = tightH;
        const cx = (need.x0 + need.x1) * 0.5;
        const cy = (need.y0 + need.y1) * 0.5;
        wantOx = Math.max(0, Math.min(viewW - wantW, Math.round(cx - wantW * 0.5)));
        wantOy = Math.max(0, Math.min(viewH - wantH, Math.round(cy - wantH * 0.5)));
      }
    } else {
      shrinkSince = 0;
    }
  }

  const pw = Math.max(1, Math.round(wantW * dpr));
  const ph = Math.max(1, Math.round(wantH * dpr));
  if (pw !== bufPixelW || ph !== bufPixelH) {
    canvas.width = pw;
    canvas.height = ph;
    bufPixelW = pw;
    bufPixelH = ph;
  }
  if (wantOx !== bufOx || wantOy !== bufOy || wantW !== bufW || wantH !== bufH) {
    bufOx = wantOx;
    bufOy = wantOy;
    bufW = wantW;
    bufH = wantH;
    canvas.style.left = `${bufOx}px`;
    canvas.style.top = `${bufOy}px`;
    canvas.style.width = `${bufW}px`;
    canvas.style.height = `${bufH}px`;
  }
  ctx.setTransform(dpr, 0, 0, dpr, -bufOx * dpr, -bufOy * dpr);
  return { x: bufOx, y: bufOy, w: bufW, h: bufH };
}

function syncHoverHit(next) {
  const want = Boolean(next) && !engine.isRenderSuppressed();
  if (want === hoverHit) return;
  hoverHit = want;
  core?.invoke("garden_set_hover_hit", { hit: want }).catch(() => {});
}

function flushDirtyPlan() {
  const dirty = engine.consumeDirtyPlan();
  if (!dirty) return;
  core?.invoke("garden_save_plan", {
    planMode: dirty.planMode,
    customPlan: dirty.customPlan,
  }).catch(() => {});
}

// —— 右键菜单（全 createElement / textContent，零 innerHTML） ——
function closeMenu() {
  if (!menuOpen) return;
  menuOpen = false;
  menuCtx = null;
  for (const cv of menuEl.querySelectorAll("canvas")) {
    cv.width = 0;
    cv.height = 0;
  }
  menuEl.hidden = true;
  menuEl.textContent = "";
  updateHoverAt(engine.pointer.x, engine.pointer.y);
}

function positionMenu(x, y) {
  menuEl.hidden = false;
  const rect = menuEl.getBoundingClientRect();
  const mx = clamp(x, 12, Math.max(12, viewW - rect.width - 12));
  const my = clamp(y, 12, Math.max(12, viewH - rect.height - 12));
  menuEl.style.left = `${Math.round(mx)}px`;
  menuEl.style.top = `${Math.round(my)}px`;
}

function makeFlowerThumb(speciesId) {
  const c = document.createElement("canvas");
  c.width = 56;
  c.height = 60;
  if (assetsReady && manifest && plantsImg) {
    const f = manifest.plantFrames[`p${speciesId * 3 + 3}`];
    if (f) {
      const g = c.getContext("2d");
      const scale = Math.min(48 / f.w, 52 / f.h);
      const dw = f.w * scale;
      const dh = f.h * scale;
      g.drawImage(plantsImg, f.x, f.y, f.w, f.h, (56 - dw) * 0.5, 56 - dh, dw, dh);
    }
  }
  return c;
}

function openCatMenu(x, y) {
  menuEl.textContent = "";
  menuOpen = true;
  menuCtx = { type: "cat" };

  const title = document.createElement("div");
  title.className = "gm-title";
  title.textContent = "🐾 窗台园丁猫";
  menuEl.appendChild(title);

  const list = document.createElement("div");
  list.className = "gm-list";

  const addItem = (label, badge, onClick, danger = false) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = danger ? "gm-btn gm-danger" : "gm-btn";
    const spanL = document.createElement("span");
    spanL.textContent = label;
    btn.appendChild(spanL);
    if (badge) {
      const spanR = document.createElement("span");
      spanR.textContent = badge;
      spanR.style.opacity = "0.68";
      spanR.style.fontSize = "11px";
      btn.appendChild(spanR);
    }
    btn.addEventListener("click", () => {
      onClick();
      closeMenu();
    });
    list.appendChild(btn);
  };

  addItem("💧 马上浇一轮水", "", () => engine.triggerAction("water_now"));
  addItem("🦋 唤一只蝴蝶来玩", "", () => engine.triggerAction("summon_butterfly"));
  addItem("🤍 摸摸小猫头", "", () => engine.triggerAction("pet_cat"));
  addItem(
    "🎅 圣诞套装",
    engine.config.santaOutfit ? "已穿" : "未穿",
    () => {
      core?.invoke("garden_overlay_toggle_santa").catch(() => {});
    },
  );
  addItem("🌱 重置整排花圃", "", () => {
    engine.resetGarden();
    flushDirtyPlan();
  });
  addItem("⚙️ 打开窗台花园设置", "", () => {
    core?.invoke("garden_overlay_open_settings").catch(() => {});
  });

  menuEl.appendChild(list);
  positionMenu(x, y);
  syncHoverHit(true);
}

function openFlowerMenu(hit, x, y) {
  menuEl.textContent = "";
  menuOpen = true;
  menuCtx = hit;

  const title = document.createElement("div");
  title.className = "gm-title";
  title.textContent =
    hit.kind === "plant"
      ? `🌼 更换花种（当前：${FLOWER_SPECIES[hit.plant.species]?.name || "小花"}）`
      : "🌱 在这里种一朵花";
  menuEl.appendChild(title);

  const grid = document.createElement("div");
  grid.className = "gm-grid";
  for (const sp of FLOWER_SPECIES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className =
      hit.kind === "plant" && hit.plant.species === sp.id ? "gm-flower active" : "gm-flower";
    btn.appendChild(makeFlowerThumb(sp.id));
    const lbl = document.createElement("span");
    lbl.textContent = sp.name;
    btn.appendChild(lbl);
    btn.addEventListener("click", () => {
      engine.plantOrReplaceFlower(hit.u, sp.id, hit.kind === "plant" ? hit.index : -1);
      flushDirtyPlan();
      closeMenu();
    });
    grid.appendChild(btn);
  }
  menuEl.appendChild(grid);

  const div = document.createElement("div");
  div.className = "gm-divider";
  menuEl.appendChild(div);

  const list = document.createElement("div");
  list.className = "gm-list";
  if (hit.kind === "plant") {
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "gm-btn gm-danger";
    delBtn.textContent = "🪴 拔掉这一朵";
    delBtn.addEventListener("click", () => {
      engine.removeFlower(hit.index);
      flushDirtyPlan();
      closeMenu();
    });
    list.appendChild(delBtn);
  }
  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "gm-btn";
  resetBtn.textContent = "🔄 重置整排重新种";
  resetBtn.addEventListener("click", () => {
    engine.resetGarden();
    flushDirtyPlan();
    closeMenu();
  });
  list.appendChild(resetBtn);

  menuEl.appendChild(list);
  positionMenu(x, y);
  syncHoverHit(true);
}

// —— Z 序前窗裁剪 ——
function applyOcclusionClip(occluders, rect) {
  if (!occluders.length) return;
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  for (const o of occluders) {
    ctx.rect(o.x, o.y, o.w, o.h);
  }
  ctx.clip("evenodd");
}

// —— 绘制随风摇曳的苔藓草坪 ——
function drawMossLawn(band) {
  const lawnH = engine.getLawnHeightPx();
  const yBase = band.y;
  const x0 = band.x0;
  const w = band.width;
  if (w < 40) return;

  ctx.save();
  // 底部贴窗沿微阴影（严格停在 yBase 以上，绝不向下渗入窗口标题栏）
  const shadowGrad = ctx.createLinearGradient(0, yBase - 4, 0, yBase);
  shadowGrad.addColorStop(0, "rgba(25, 52, 22, 0)");
  shadowGrad.addColorStop(1, "rgba(25, 52, 22, 0.30)");
  ctx.fillStyle = shadowGrad;
  ctx.fillRect(x0 + 4, yBase - 4, w - 8, 4);

  // 波浪形实心苔藓草皮（左右柔边淡出）
  const step = 6;
  ctx.beginPath();
  ctx.moveTo(x0, yBase);
  for (let dx = 0; dx <= w; dx += step) {
    const px = x0 + dx;
    const edgeFade = Math.min(1, dx / 18, (w - dx) / 18);
    const wave =
      Math.sin(dx * 0.09 + engine.swayT * 1.4) * 1.4 +
      Math.sin(dx * 0.27) * 1.2 +
      Math.cos(dx * 0.04) * 0.9;
    const h = Math.max(1.5, (lawnH * 0.62 + wave) * edgeFade);
    ctx.lineTo(px, yBase - h);
  }
  ctx.lineTo(x0 + w, yBase);
  ctx.closePath();

  const mossGrad = ctx.createLinearGradient(0, yBase - lawnH, 0, yBase);
  mossGrad.addColorStop(0, "#7EC850");
  mossGrad.addColorStop(0.42, "#54A23B");
  mossGrad.addColorStop(1, "#2F6624");
  ctx.fillStyle = mossGrad;
  ctx.fill();

  // 挑出来的细长弯草叶（阵风式摆动）
  const gust = 1 + 0.45 * Math.sin(engine.swayT * 0.85);
  const bladeStep = Math.max(6, 10 - engine.config.lawnDensity * 3.5);
  ctx.lineCap = "round";
  for (let dx = 10; dx < w - 10; dx += bladeStep) {
    const seed = Math.sin(dx * 12.9898) * 43758.5453;
    const frac = seed - Math.floor(seed);
    if (frac < 0.24) continue;
    const edgeFade = Math.min(1, dx / 22, (w - dx) / 22);
    const bh = (4 + 8.5 * engine.config.lawnDensity) * (0.65 + frac * 0.65) * edgeFade;
    const sway = Math.sin(engine.swayT * 2.3 + dx * 0.08) * (1.8 + 1.4 * engine.config.lawnDensity) * gust;
    const lean = (frac - 0.5) * 4.5;
    const bx = x0 + dx;
    const by = yBase - lawnH * 0.48 * edgeFade;
    ctx.strokeStyle = frac > 0.62 ? "#97DE63" : "#66B846";
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.quadraticCurveTo(bx + lean * 0.4 + sway * 0.4, by - bh * 0.55, bx + lean + sway, by - bh);
    ctx.stroke();
  }
  ctx.restore();
}

// —— 绘制单株随风摆动的小花（分层水平剪切 + 浇湿高光） ——
function drawFlower(plant, worldX, yBase) {
  if (!assetsReady || !manifest || !plantsImg) return;
  const key = `p${plant.species * 3 + plant.stage + 1}`;
  const f = manifest.plantFrames[key];
  if (!f) return;

  const scale = engine.getPlantScalePx();
  const popMul = plant.pop > 0 ? 1 + Math.sin(plant.pop * Math.PI) * 0.22 : 1;
  const dw = f.w * scale * popMul;
  const dh = f.h * scale * popMul;
  const footY = yBase + plant.yJit - engine.getLawnHeightPx() * 0.28;

  // 缺水微蔫（轻微前倾与偏暗）
  const wilted = plant.water < 0.16;
  const gust = 2.6 + 1.5 * Math.sin(engine.swayT * 0.75 + plant.phase * 1.9);

  ctx.save();
  if (wilted) {
    ctx.filter = "saturate(0.68) brightness(0.92)";
  } else if (plant.wet > 0.05) {
    ctx.filter = `brightness(${(1 + plant.wet * 0.28).toFixed(2)})`;
  }

  // 分 6 层条带水平剪切，根部不动、花头随风轻晃
  const strips = 6;
  for (let s = 0; s < strips; s++) {
    const t0 = s / strips;
    const t1 = (s + 1) / strips;
    const sy = f.y + f.h * t0;
    const sh = f.h * (t1 - t0);
    const dy = footY - dh + dh * t0;
    const stripDh = dh * (t1 - t0) + 0.4;
    const k = 1 - (t0 + t1) * 0.5; // 0 根 → 1 顶
    const swayX =
      gust * k * k * Math.sin(engine.swayT * 2.2 + plant.phase + k * 0.9) +
      (wilted ? k * k * 4.5 : 0);
    ctx.drawImage(plantsImg, f.x, sy, f.w, sh, worldX - dw * 0.5 + swayX, dy, dw, stripDh);
  }
  ctx.restore();
}

// —— 绘制圣诞套装（实时帽檐对齐 + 圣诞红微调，无需重加载资源） ——
function drawSantaHatOverlay(cx, topY, drawW, drawH, facing) {
  ctx.save();
  ctx.translate(cx, topY + drawH * 0.12);
  ctx.scale(facing, 1);
  const r = drawW * 0.34;
  // 红尖帽身
  ctx.fillStyle = "#D62828";
  ctx.strokeStyle = "#5B1313";
  ctx.lineWidth = Math.max(1.2, drawW * 0.025);
  ctx.beginPath();
  ctx.moveTo(-r * 0.95, r * 0.2);
  ctx.quadraticCurveTo(-r * 0.1, -r * 1.25, r * 1.02, -r * 0.48);
  ctx.quadraticCurveTo(r * 0.45, -r * 0.1, r * 0.92, r * 0.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 白毛边
  ctx.fillStyle = "#FFFDF8";
  ctx.beginPath();
  ctx.roundRect(-r * 1.05, r * 0.04, r * 2.08, r * 0.36, r * 0.18);
  ctx.fill();
  ctx.stroke();
  // 白绒球
  ctx.beginPath();
  ctx.arc(r * 1.04, -r * 0.44, r * 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// —— 绘制动态眼神（精确复用 window-gardener 的 kEyeIdle / kEyeStalk 原始像素几何） ——
function drawCatEyes(frameKey, drawX, drawY, drawW, drawH, frameMeta, facing) {
  const eyes = manifest?.eyes?.[frameKey];
  if (!eyes || !eyes.length) return;
  const kx = drawW / frameMeta.ow;
  const ky = drawH / frameMeta.oh;
  const gx = facing < 0 ? -engine.cat.gazeX : engine.cat.gazeX;
  const gy = engine.cat.gazeY;

  ctx.save();
  for (const [ecx, ecy, erx, ery, epr, ox, oy] of eyes) {
    const px = drawX + ecx * kx;
    const py = drawY + ecy * ky;
    const rx = erx * kx;
    const ry = ery * ky;
    const pr = epr * Math.min(kx, ky);

    // 眼白
    ctx.fillStyle = "#FFFDF6";
    ctx.beginPath();
    ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    // 瞳孔偏移在眼白内部安全运动
    const maxDx = Math.max(0.5, rx - pr - 0.8);
    const maxDy = Math.max(0.5, ry - pr - 0.8);
    const pupilX = px + clamp(gx * maxDx + ox * rx * 0.25, -maxDx, maxDx);
    const pupilY = py + clamp(gy * maxDy + oy * ry * 0.25, -maxDy, maxDy);
    ctx.fillStyle = "#161412";
    ctx.beginPath();
    ctx.arc(pupilX, pupilY, pr, 0, Math.PI * 2);
    ctx.fill();

    // 眼神高光点
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.beginPath();
    ctx.arc(pupilX - pr * 0.3, pupilY - pr * 0.32, Math.max(1.1, pr * 0.24), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// —— 绘制草帽园丁猫 ——
function drawCat() {
  if (!assetsReady || !manifest || !catImg) return;
  const c = engine.cat;
  const actDef = manifest.actions[c.state] || manifest.actions.idle;
  const frameIdx = clamp(c.frame, 0, actDef.frames.length - 1);
  const frameKey = actDef.frames[frameIdx];
  const f = manifest.catFrames[frameKey];
  if (!f) return;

  const scale = engine.getCatVisualHeight() / (manifest.baseCatHeight || 233);
  const fullW = f.ow * scale;
  const fullH = f.oh * scale;
  const anchorTop = actDef.anchor === "top";
  const drawY = anchorTop ? c.y : c.y - fullH - c.jumpArcY;

  ctx.save();
  ctx.translate(c.x, anchorTop ? c.y : c.y - c.jumpArcY);
  if (c.dragging && Math.abs(c.swingAngle) > 0.01) {
    ctx.rotate(c.swingAngle);
  }
  if (c.facing < 0) {
    ctx.scale(-1, 1);
  }

  const localTop = anchorTop ? 0 : -fullH;
  const localLeft = -fullW * 0.5;
  ctx.drawImage(
    catImg,
    f.x, f.y, f.w, f.h,
    localLeft + f.ox * scale,
    localTop + f.oy * scale,
    f.w * scale,
    f.h * scale,
  );

  // 实时鼠标眼神追踪
  drawCatEyes(frameKey, localLeft, localTop, fullW, fullH, f, c.facing);
  ctx.restore();

  // 圣诞套装（顶帽叠加）
  if (engine.config.santaOutfit) {
    drawSantaHatOverlay(c.x, drawY, fullW, fullH, c.facing);
  }
}

// —— 绘制 4 种花纹蝴蝶 ——
function drawButterflies() {
  if (!assetsReady || !manifest || !bflyImg) return;
  for (const b of engine.butterflies) {
    const f = manifest.bflyFrames[`b${(b.kind % 4) + 1}`];
    if (!f || b.alpha <= 0.02) continue;
    const flapX = 0.28 + 0.72 * Math.abs(Math.sin(b.wingPhase));
    const dw = f.w * 0.22 * b.scale * Math.max(0.85, engine.config.plantScale * 0.85);
    const dh = f.h * 0.22 * b.scale * Math.max(0.85, engine.config.plantScale * 0.85);
    ctx.save();
    ctx.globalAlpha = clamp(b.alpha, 0, 1);
    ctx.translate(b.px, b.py);
    ctx.rotate(Math.sin(b.t * 2.1 + b.seed) * 0.22);
    ctx.scale(flapX, 1);
    ctx.drawImage(bflyImg, f.x, f.y, f.w, f.h, -dw * 0.5, -dh * 0.5, dw, dh);
    ctx.restore();
  }
}

// —— 绘制水珠 / 水花 / 敲码光点 / 爱心 ——
function drawParticles() {
  if (!engine.particles.length) return;
  ctx.save();
  for (const p of engine.particles) {
    const alpha = clamp(p.life / Math.max(0.05, p.maxLife), 0, 1);
    ctx.globalAlpha = alpha;
    if (p.kind === 0) {
      ctx.fillStyle = p.color || "#7FD8FF";
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, 1.8, 3.8, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 1) {
      ctx.fillStyle = p.color || "#B8EEFF";
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.0, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 2) {
      ctx.fillStyle = p.color || "#FFE066";
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.6 * alpha + 0.8, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 3) {
      ctx.fillStyle = p.color || "#FF85A1";
      ctx.font = "13px sans-serif";
      ctx.fillText("♥", p.x - 5, p.y);
    }
  }
  ctx.restore();
}

function drawBadges() {
  if (!engine.badges.length) return;
  ctx.save();
  ctx.font = '700 11.5px "SF Pro Rounded", "PingFang SC", sans-serif';
  ctx.textAlign = "center";
  for (const b of engine.badges) {
    const a = clamp(b.life / Math.max(0.1, b.maxLife), 0, 1);
    ctx.globalAlpha = Math.min(1, a * 1.6);
    const tw = ctx.measureText(b.text).width + 16;
    ctx.fillStyle = "rgba(26, 38, 28, 0.78)";
    ctx.beginPath();
    ctx.roundRect(b.x - tw * 0.5, b.y - 12, tw, 20, 10);
    ctx.fill();
    ctx.fillStyle = b.color;
    ctx.fillText(b.text, b.x, b.y + 2);
  }
  ctx.restore();
}

function renderFrame(nowMs = performance.now()) {
  if (engine.isRenderSuppressed() || document.hidden || !assetsReady) {
    releaseCanvasBuffer();
    return;
  }

  const band = engine.getLedgeBand();
  const rect = fitDynamicCanvas(band, nowMs);
  if (!rect) return;
  ctx.clearRect(rect.x, rect.y, rect.w, rect.h);

  const g = engine.getActiveGarden();
  const occluders = engine.getOccludingRects();

  ctx.save();
  applyOcclusionClip(occluders, rect);

  // 1. 苔藓草坪
  drawMossLawn(band);

  // 2. 猫在花后还是花前（倒水时临时提到花前避免白壶和白花叠在一起糊掉）
  const catInFront = engine.cat.pourFront || engine.cat.dragging || engine.cat.falling || Boolean(engine.cat.climbPhase);
  if (!catInFront) drawCat();

  // 3. 12 种三阶段花卉
  if (g) {
    for (let i = 0; i < g.plants.length; i++) {
      drawFlower(g.plants[i], engine.plantWorldX(g, i), band.y);
    }
  }

  if (catInFront) drawCat();

  // 4. 蝴蝶 + 水珠水花 + 敲码浇花徽章
  drawButterflies();
  drawParticles();
  drawBadges();
  ctx.restore();
}

function updateHoverAt(x, y) {
  if (menuOpen || engine.cat.dragging) {
    syncHoverHit(true);
    return;
  }
  // 屏幕顶部标题栏安全区（Windows 最大化最小化/最大化/关闭按钮及 macOS 顶部栏）永远保持穿透
  if (y <= engine.workAreaTop + 36) {
    syncHoverHit(false);
    return;
  }
  const onCat = engine.hitTestCat(x, y, 8);
  const onGarden = engine.hitTestGarden(x, y);
  syncHoverHit(onCat || Boolean(onGarden));
}

// —— DOM 指针交互（当穿透关闭时由本覆层直接接收拖拽与右键） ——
window.addEventListener("pointermove", (e) => {
  engine.updatePointer(e.clientX, e.clientY, 0.016);
  updateHoverAt(e.clientX, e.clientY);
});

window.addEventListener("pointerdown", (e) => {
  if (menuOpen && !menuEl.contains(e.target)) {
    closeMenu();
  }
  if (e.button === 0 && !menuOpen && engine.hitTestCat(e.clientX, e.clientY, 6)) {
    engine.beginDrag(e.clientX, e.clientY);
    syncHoverHit(true);
  }
});

window.addEventListener("pointerup", () => {
  if (engine.cat.dragging) {
    engine.endDrag();
    updateHoverAt(engine.pointer.x, engine.pointer.y);
  }
});

window.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  if (engine.hitTestCat(e.clientX, e.clientY, 8)) {
    openCatMenu(e.clientX, e.clientY);
    return;
  }
  const hit = engine.hitTestGarden(e.clientX, e.clientY);
  if (hit) {
    openFlowerMenu(hit, e.clientX, e.clientY);
    return;
  }
  closeMenu();
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeMenu();
    engine.triggerAction("escape");
    syncHoverHit(false);
  }
});

window.addEventListener("blur", () => {
  if (engine.cat.dragging) engine.endDrag();
  closeMenu();
});

window.addEventListener("resize", resizeCanvas);

// —— 主渲染循环（自适应帧率节流：活跃 60fps / 静止 24fps / 全屏隐藏 0fps） ——
let lastTs = performance.now();
let lastDrawTs = 0;

function ensureLoop() {
  if (rafId || document.hidden || engine.isRenderSuppressed()) return;
  lastTs = performance.now();
  rafId = requestAnimationFrame(tick);
}

function stopLoop() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    stopLoop();
    releaseCanvasBuffer();
  } else {
    ensureLoop();
  }
});

function tick(now) {
  rafId = 0;
  if (document.hidden || engine.isRenderSuppressed()) {
    releaseCanvasBuffer();
    return;
  }
  const targetFps = engine.getTargetFps();
  if (targetFps > 0) {
    const minGap = 1000 / targetFps;
    if (now - lastDrawTs >= minGap - 1.5) {
      const dt = Math.min(0.06, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      lastDrawTs = now;
      engine.step(dt);
      flushDirtyPlan();
      renderFrame(now);
    }
    rafId = requestAnimationFrame(tick);
  } else {
    lastTs = now;
    releaseCanvasBuffer();
  }
}

async function boot() {
  resizeCanvas();
  await loadAssets();
  if (core && typeof core.Channel === "function") {
    const ch = new core.Channel();
    ch.onmessage = (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "config") {
        engine.setConfig(msg.payload);
        ensureLoop();
      } else if (msg.type === "surfaces") {
        engine.syncSurfaces(msg.payload);
        if (engine.isRenderSuppressed()) {
          closeMenu();
          syncHoverHit(false);
          stopLoop();
          releaseCanvasBuffer();
        } else {
          updateHoverAt(engine.pointer.x, engine.pointer.y);
          ensureLoop();
        }
      } else if (msg.type === "window_shift" && msg.payload) {
        if (engine.applyWindowShift(msg.payload)) {
          if (engine.isRenderSuppressed()) {
            closeMenu();
            syncHoverHit(false);
            stopLoop();
            releaseCanvasBuffer();
          } else {
            updateHoverAt(engine.pointer.x, engine.pointer.y);
            const now = performance.now();
            lastDrawTs = now;
            renderFrame(now);
            ensureLoop();
          }
        }
      } else if (msg.type === "pointer" && msg.payload) {
        engine.updatePointer(msg.payload.x, msg.payload.y, 0.02);
        updateHoverAt(msg.payload.x, msg.payload.y);
      } else if (msg.type === "action" && msg.payload) {
        if (msg.payload.action === "escape") {
          closeMenu();
        }
        engine.triggerAction(msg.payload.action, msg.payload);
        flushDirtyPlan();
        ensureLoop();
      }
    };
    try {
      await core.invoke("subscribe_garden_stream", { channel: ch });
    } catch (err) {
      console.error("[garden-overlay] stream subscribe failed:", err);
    }
  }
  ensureLoop();
}

void boot();
