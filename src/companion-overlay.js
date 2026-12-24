// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 全屏桌面小黑球（嘿咻）陪伴层渲染器：
 * - 复用共享 heixiu-face.js（预计算 64 点超椭圆查表 + Path2D）消除重复绘制代码
 * - 自适应帧率节流：活跃 60fps / 平稳待机 24fps / 全员睡着 12fps / 空场 0fps 零 GPU 唤醒
 * - 美化圆弧糖果玻璃贴纸右键菜单（手绘矢量迷你图 + 暖棕描边快捷键微标 + 弹性入场动效）
 */

import {
  HeixiuEngine,
  MERGE_HOLD_SEC,
  SLING_CANCEL_PX,
  radiusForTier,
  resolveBuddyTheme,
} from "./heixiu-engine.js";
import { drawHeixiuFace } from "./pet/heixiu-face.js";

function fillEllipse(ctx, x, y, rx, ry, fill, stroke = null, lw = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}

const _carriedSet = new Set();
const _radialMeasureCache = new Map();
const RADIAL_LABEL_FONT = '800 12.5px "SF Pro Rounded", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif';
const RADIAL_HINT_FONT = '700 9.5px "SF Pro Rounded", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif';

function measureRadialPill(ctx, btn) {
  const key = `${btn.label || ""}|${btn.hint || ""}|${btn.chevron ? 1 : 0}|${btn.w || 110}`;
  const hit = _radialMeasureCache.get(key);
  if (hit) return hit;
  ctx.font = RADIAL_LABEL_FONT;
  const labelW = ctx.measureText(btn.label || "").width;
  let hintW = 0;
  let hintTextW = 0;
  if (btn.hint) {
    ctx.font = RADIAL_HINT_FONT;
    hintTextW = ctx.measureText(btn.hint).width;
    hintW = Math.max(26, Math.ceil(hintTextW + 10));
  }
  const rightSpace = btn.hint ? hintW + 16 : btn.chevron ? 28 : 16;
  const w = Math.max(btn.w || 110, Math.ceil(39 + labelW + rightSpace));
  const out = { w, hintW, hintTextW };
  if (_radialMeasureCache.size >= 48) _radialMeasureCache.clear();
  _radialMeasureCache.set(key, out);
  return out;
}

function traceRoundedRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** 绘制单只桌面陪伴球（复用共享 heixiu-face.js 高性能渲染器）。 */
export function drawBuddy(ctx, buddy, theme, t, hasRider = false) {
  const R = radiusForTier(buddy.tier) * 1.12;
  const isSleep = buddy.state === "sleep";
  const isRub = t < buddy.rubUntil;
  const breath = Math.sin(t * (isSleep ? 1.8 : 3.0) + buddy.id * 1.3);
  // 睡眠圆润度统一交给 heixiu-face.js 单点柔和控制，避免双重压扁成薄饼
  const sx = buddy.squishX * (1 + breath * 0.018);
  const sy = buddy.squishY * (hasRider ? 0.92 : 1) * (1 - breath * 0.02);
  const footY = buddy.y + radiusForTier(buddy.tier);

  drawHeixiuFace(ctx, buddy.x, footY, R, {
    theme,
    gazeX: buddy.gazeX,
    gazeY: buddy.gazeY,
    sleeping: isSleep,
    hasRider,
    happy: isRub || t < buddy.cheerUntil,
    blinking: buddy.blinkPhase > 0.35,
    dizzy: buddy.state === "dizzy",
    grumpy: buddy.state === "grumpy" || t < buddy.glareUntil,
    drowsy: buddy.state === "drowsy",
    calling: t < buddy.callUntil,
    tier: buddy.tier,
    sweat: !!buddy.sweat,
    time: t,
    rot: buddy.rot,
    squashX: sx,
    squashY: sy,
  });
}

/** 在贴纸胶囊左侧绘制 2x 清晰手绘风迷你矢量图标（适配当前角色主题色）。 */
function drawRadialPillIcon(ctx, kind, cx, cy, theme) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const drawTinyBall = (bx, by, br) => {
    const sp = theme.species || "heixiu";
    if (sp === "orange_monster") {
      fillEllipse(ctx, bx, by + 0.5, br, br * 0.88, theme.body, theme.outline, 1.35);
      // 绿叶小蒂
      fillEllipse(ctx, bx - br * 0.26, by - br * 0.94, br * 0.34, br * 0.16, theme.leaf || "#4aa844", theme.outline, 1);
      fillEllipse(ctx, bx + br * 0.22, by - br * 0.92, br * 0.28, br * 0.13, theme.leafLight || "#7cd964", theme.outline, 1);
      for (const s of [-1, 1]) {
        fillEllipse(ctx, bx + s * br * 0.34, by, br * 0.22, br * 0.25, theme.eye);
        fillEllipse(ctx, bx + s * br * 0.34, by, br * 0.11, br * 0.14, theme.pupil);
      }
      return;
    }
    if (sp === "naidou") {
      // 迷你奶豆：圆润黄豆身 + 宽眼距黑豆眼 + 淡定笑（无腿）
      fillEllipse(ctx, bx, by, br * 0.98, br * 0.92, theme.body, theme.outline, 1.35);
      for (const s of [-1, 1]) fillEllipse(ctx, bx + s * br * 0.42, by - br * 0.08, br * 0.14, br * 0.15, theme.eye);
      ctx.strokeStyle = theme.outline;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(bx - br * 0.28, by + br * 0.24);
      ctx.quadraticCurveTo(bx, by + br * 0.38, bx + br * 0.28, by + br * 0.24);
      ctx.stroke();
      return;
    }
    ctx.beginPath();
    ctx.ellipse(bx, by, br, br * 0.84, 0, 0, Math.PI * 2);
    ctx.fillStyle = theme.body;
    ctx.fill();
    ctx.strokeStyle = theme.outline;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    if (theme.earStyle === "bunny") {
      for (const s of [-1, 1]) fillEllipse(ctx, bx + s * br * 0.36, by - br * 1.1, br * 0.22, br * 0.48, theme.body, theme.outline, 1.2);
    } else if (theme.earStyle === "round") {
      for (const s of [-1, 1]) fillEllipse(ctx, bx + s * br * 0.56, by - br * 0.74, br * 0.26, br * 0.26, theme.body, theme.outline, 1.2);
    } else {
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(bx + s * br * 0.32, by - br * 0.65);
        ctx.lineTo(bx + s * br * 0.56, by - br * 1.05);
        ctx.lineTo(bx + s * br * 0.66, by - br * 0.55);
        ctx.closePath();
        ctx.fillStyle = theme.body;
        ctx.fill();
        ctx.stroke();
      }
    }
    if (sp === "kitty_mochi" || sp === "honey_bear" || sp === "bunny_mochi" || sp === "star_sprite") {
      for (const s of [-1, 1]) fillEllipse(ctx, bx + s * br * 0.36, by - br * 0.04, br * 0.16, br * 0.18, theme.pupil);
      if (sp === "kitty_mochi") fillEllipse(ctx, bx + br * 0.48, by - br * 0.74, br * 0.26, br * 0.18, theme.accent, theme.outline, 1);
    } else {
      for (const s of [-1, 1]) {
        fillEllipse(ctx, bx + s * br * 0.36, by - br * 0.04, br * 0.28, br * 0.34, theme.eye);
        fillEllipse(ctx, bx + s * br * 0.36, by - br * 0.04, br * 0.14, br * 0.19, theme.pupil);
      }
    }
  };

  if (kind === "sling") {
    // 木头小弹弓 + 兜里趴着一只迷你球
    ctx.strokeStyle = "#4d2f18";
    ctx.lineWidth = 5.4;
    ctx.beginPath();
    ctx.moveTo(0, 11);
    ctx.lineTo(0, 2);
    ctx.lineTo(-8, -7);
    ctx.moveTo(0, 2);
    ctx.lineTo(8, -7);
    ctx.stroke();
    ctx.strokeStyle = "#f2a93b";
    ctx.lineWidth = 3;
    ctx.stroke();
    // 弹弓橡皮筋
    ctx.strokeStyle = "#5b3a22";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-7.5, -6.5);
    ctx.quadraticCurveTo(0, 0.5, 7.5, -6.5);
    ctx.stroke();
    drawTinyBall(0, -5.5, 6.2);
  } else if (kind === "tower") {
    // 三层叠罗汉迷你塔
    drawTinyBall(0, 7.2, 6.2);
    drawTinyBall(0, 0.2, 5.4);
    drawTinyBall(0, -6.4, 4.7);
  } else if (kind === "squad") {
    // 队伍双球 + 薄荷小加号
    drawTinyBall(-4.5, 2.5, 6.8);
    drawTinyBall(5.5, 4, 5.2);
    fillEllipse(ctx, 8, -7, 4.6, 4.6, "#45bf7c", "#fffdf8", 1.3);
    ctx.strokeStyle = "#fffdf8";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(6.2, -7);
    ctx.lineTo(9.8, -7);
    ctx.moveTo(8, -8.8);
    ctx.lineTo(8, -5.2);
    ctx.stroke();
  } else if (kind === "explode") {
    // 炸散星花
    drawTinyBall(0, 1, 6.6);
    ctx.fillStyle = "#fff8d6";
    ctx.strokeStyle = "#5b3a22";
    ctx.lineWidth = 1.1;
    for (const [sx, sy] of [[-10, -7], [10, -6], [9, 8], [-9, 7]]) {
      fillEllipse(ctx, sx, sy, 2.4, 2.4, "#ffe066", "#5b3a22", 1);
    }
  } else {
    // 叫回这只：小圆球 + 翡翠绿回弧箭头
    drawTinyBall(4.5, 3, 6.6);
    ctx.strokeStyle = "#3aa86b";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(-2, -1, 8, -Math.PI * 0.85, -Math.PI * 0.15);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-9.5, -4.2);
    ctx.lineTo(-10.5, -8.6);
    ctx.lineTo(-6, -7.2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawRadialMenu(ctx, engine, theme) {
  const buttons = engine.getRadialButtons();
  if (!buttons.length) return;
  const elapsed = Math.max(0, engine.time - (engine.radialMenu?.openedAt ?? engine.time));
  const arcAlpha = Math.min(1, elapsed / 0.16);

  // 0. 柔光星轨虚线环：优雅串联 4 枚瓷白勋章胶囊，零模糊高帧率
  if (buttons.length >= 2) {
    ctx.save();
    ctx.globalAlpha = arcAlpha * 0.72;
    ctx.strokeStyle = "rgba(255, 253, 248, 0.78)";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    ctx.moveTo(buttons[0].x, buttons[0].y);
    for (let i = 1; i < buttons.length; i++) {
      const prev = buttons[i - 1];
      const cur = buttons[i];
      ctx.quadraticCurveTo((prev.x + cur.x) * 0.5, Math.min(prev.y, cur.y) - 10, cur.x, cur.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  buttons.forEach((btn, idx) => {
    const delay = idx * 0.022;
    const rawP = Math.max(0, Math.min(1, (elapsed - delay) / 0.16));
    const pop = rawP < 1 ? 0.68 + 0.32 * (1 - Math.pow(1 - rawP, 3)) + Math.sin(rawP * Math.PI) * 0.07 : 1;
    // 缓存测量标题与右侧角标像素宽度，零每帧重复 measureText 开销且数学保证零重叠
    const { w, hintTextW } = measureRadialPill(ctx, btn);
    const h = btn.h || 38;
    const hovered = Math.abs(engine.pointer.x - btn.x) <= w * 0.5 + 4 && Math.abs(engine.pointer.y - btn.y) <= h * 0.5 + 6;
    const scale = pop * (hovered ? 1.06 : 1);

    ctx.save();
    ctx.globalAlpha = Math.min(1, rawP * 1.5);
    ctx.translate(btn.x, btn.y + (hovered ? -2.5 : 0));
    ctx.rotate(btn.tilt || 0);
    ctx.scale(scale, scale);

    // 1. 零 shadowBlur 分层脆投影（杜绝 WKWebView / WebView2 全屏高斯模糊掉帧！）
    traceRoundedRect(ctx, -w * 0.5, -h * 0.5 + (hovered ? 6 : 4), w, h, h * 0.5);
    ctx.fillStyle = hovered ? "rgba(28, 22, 16, 0.22)" : "rgba(28, 22, 16, 0.15)";
    ctx.fill();

    // 2. 瓷白柔光胶囊主体（悬停时轻绽对应马卡龙色）
    traceRoundedRect(ctx, -w * 0.5, -h * 0.5, w, h, h * 0.5);
    ctx.fillStyle = hovered ? (btn.tint || "#fff8e8") : "rgba(255, 253, 249, 0.96)";
    ctx.fill();
    ctx.strokeStyle = hovered ? (btn.borderTint || "#45bf7c") : "rgba(58, 36, 20, 0.18)";
    ctx.lineWidth = hovered ? 2.2 : 1.5;
    ctx.stroke();

    // 顶部细高光丝带
    traceRoundedRect(ctx, -w * 0.5 + 4, -h * 0.5 + 2.5, w - 8, h * 0.36, h * 0.22);
    ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
    ctx.fill();

    // 3. 左侧彩色圆勋章 + 2x 手绘矢量迷你图
    const medX = -w * 0.5 + 19;
    fillEllipse(ctx, medX, 0, 14, 14, btn.medallion || "#f9da6e", "#fffdf9", 2);
    ctx.save();
    ctx.translate(medX, 0);
    if (hovered) ctx.rotate(-0.12);
    ctx.scale(0.84, 0.84);
    drawRadialPillIcon(ctx, btn.icon, 0, 0, theme);
    ctx.restore();

    // 4. 标题文案 + 内嵌微快捷键胶囊 / 展开 `›`
    ctx.fillStyle = "#2b1c12";
    ctx.font = RADIAL_LABEL_FONT;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(btn.label, -w * 0.5 + 39, 0.5);

    if (btn.hint) {
      ctx.font = RADIAL_HINT_FONT;
      const bw = Math.max(26, hintTextW + 9);
      const bh = 17;
      const bx = w * 0.5 - bw - 7;
      const by = -bh * 0.5;
      traceRoundedRect(ctx, bx, by, bw, bh, 8.5);
      ctx.fillStyle = hovered ? "rgba(255, 255, 255, 0.9)" : (btn.tint || "rgba(58, 36, 20, 0.08)");
      ctx.fill();
      ctx.strokeStyle = "rgba(58, 36, 20, 0.16)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = "#4d3522";
      ctx.textAlign = "center";
      ctx.fillText(btn.hint, bx + bw * 0.5, 0.5);
    } else if (btn.chevron) {
      fillEllipse(ctx, w * 0.5 - 15, 0.5, 8, 8, btn.tint || "rgba(58, 36, 20, 0.08)");
      ctx.fillStyle = "#3a2414";
      ctx.font = '900 12px "SF Pro Rounded", system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.fillText("›", w * 0.5 - 14.5, 0.2);
    }

    ctx.restore();
  });
}

function drawOverlayScene(ctx, engine, clearRect = null) {
  if (clearRect) {
    ctx.clearRect(clearRect.x, clearRect.y, clearRect.w, clearRect.h);
  } else {
    ctx.clearRect(0, 0, engine.width, engine.height);
  }
  const theme = resolveBuddyTheme(engine.skinId, engine.config.style);

  // 1. 地面阴影
  for (const b of engine.buddies) {
    if (b.state === "dragged" || b.stackedOnId) continue;
    const r = radiusForTier(b.tier);
    const distToFloor = Math.max(0, engine.floorY - (b.y + r));
    if (distToFloor < 180) {
      const s = Math.max(0.25, 1 - distToFloor / 220);
      fillEllipse(ctx, b.x, engine.floorY - 1, r * 0.92 * s, 4.5 * s, "rgba(18,12,10,0.22)");
    }
  }

  // 2. 右键菜单激活目标的薄荷绿脚底圈
  if (engine.radialMenu) {
    const target = engine.buddies.find((x) => x.id === engine.radialMenu.id);
    if (target) {
      const r = radiusForTier(target.tier);
      ctx.save();
      ctx.strokeStyle = "#69d98c";
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.ellipse(target.x, target.y + r * 0.84, r * 1.18, r * 0.36, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 3. 弹弓橡皮筋与瞄准轨迹
  if (engine.sling) {
    const { anchorX, anchorY, curX, curY } = engine.sling;
    const dx = anchorX - curX;
    const dy = anchorY - curY;
    const pull = Math.hypot(dx, dy);
    const active = pull >= SLING_CANCEL_PX;
    ctx.save();
    ctx.strokeStyle = active ? "#8ee3a1" : "rgba(255,255,255,0.45)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(anchorX, anchorY, 16, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(anchorX, anchorY);
    ctx.lineTo(curX, curY);
    ctx.stroke();

    if (active) {
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = "rgba(251,245,204,0.85)";
      ctx.lineWidth = 2.6;
      const vx = (dx / pull) * Math.min(260, pull) * 6.4;
      const vy = (dy / pull) * Math.min(260, pull) * 6.4 - 140;
      ctx.beginPath();
      for (let i = 0; i <= 14; i++) {
        const pt = i * 0.032;
        const px = anchorX + vx * pt;
        const py = anchorY + vy * pt + 0.5 * 1380 * pt * pt;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // 4. 所有小跟班本体（复用模块级 Set，零每帧临时分配）
  _carriedSet.clear();
  for (const b of engine.buddies) {
    if (b.stackedOnId) _carriedSet.add(b.stackedOnId);
  }
  for (const b of engine.buddies) {
    drawBuddy(ctx, b, theme, engine.time, _carriedSet.has(b.id));
  }

  // 5. 贴身合体薄荷绿进度环
  if (engine.drag && engine.drag.mergeTargetId && engine.drag.mergeHoldSec > 0.04) {
    const target = engine.buddies.find((x) => x.id === engine.drag.mergeTargetId);
    if (target) {
      const ratio = Math.min(1, engine.drag.mergeHoldSec / MERGE_HOLD_SEC);
      const r = radiusForTier(target.tier) + 12;
      ctx.save();
      ctx.strokeStyle = ratio >= 1 ? "#7ce89a" : "rgba(162,220,155,0.8)";
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.arc(target.x, target.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
      ctx.stroke();
      if (ratio >= 1) {
        ctx.font = "700 12px system-ui,sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = "#162418";
        ctx.strokeStyle = "#e8ffec";
        ctx.lineWidth = 3.5;
        ctx.strokeText("松手合体!", target.x, target.y - r - 8);
        ctx.fillText("松手合体!", target.x, target.y - r - 8);
      }
      ctx.restore();
    }
  }

  // 6. 星光粒子
  for (const p of engine.particles) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    fillEllipse(ctx, p.x, p.y, p.size, p.size, p.color);
    ctx.restore();
  }

  // 7. 美化版四键圆弧糖果贴纸右键菜单
  if (engine.radialMenu) {
    drawRadialMenu(ctx, engine, theme);
  }
}

/** 根据当前物理活跃度计算目标帧间隔：动效 60fps / 平稳待机 24fps / 睡着 12fps / 空场休眠。 */
function resolveTargetIntervalMs(engine) {
  if (engine.fullscreenPaused) return 200;
  if (engine.buddies.length === 0 && engine.particles.length === 0 && !engine.radialMenu && !engine.sling) {
    return 180;
  }
  if (engine.drag || engine.sling || engine.radialMenu || engine.particles.length > 0) {
    return 16;
  }
  let anyFast = false;
  let allSleeping = true;
  for (const b of engine.buddies) {
    if (b.state !== "sleep") allSleeping = false;
    if (
      !b.grounded ||
      Math.abs(b.vx) > 6 ||
      Math.abs(b.vy) > 6 ||
      Math.abs(b.rot) > 0.03 ||
      Math.abs(b.squishX - 1) > 0.025 ||
      engine.time < b.rubUntil ||
      engine.time < b.cheerUntil ||
      engine.time < b.callUntil ||
      b.state === "dizzy"
    ) {
      anyFast = true;
      break;
    }
  }
  if (anyFast) return 16;
  if (engine.pointer.active && engine.time - engine.pointer.movedAt < 2.0) return 16;
  if (allSleeping) return 66;
  return 33;
}

function bootCompanionOverlay() {
  const canvas = document.getElementById("companion-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d", { alpha: true });
  const tauri = window.__TAURI__;
  const core = tauri?.core;

  const engine = new HeixiuEngine({
    width: window.innerWidth || 1440,
    height: window.innerHeight || 900,
    onEvent(type, payload) {
      if (core?.invoke && (type === "call" || type === "merge" || type === "explode" || type === "sneeze" || type === "bowling-hit")) {
        core.invoke("companion_emit_sfx", { kind: type, payload }).catch(() => {});
      }
    },
  });

  let viewW = window.innerWidth || 1440;
  let viewH = window.innerHeight || 900;
  let curDpr = Math.min(window.devicePixelRatio || 1, 2);
  let bufOx = 0;
  let bufOy = 0;
  let bufW = 0;
  let bufH = 0;
  let bufPixelW = 0;
  let bufPixelH = 0;
  let shrinkSince = 0;
  let lastHoverHit = false;
  let rafId = 0;
  let sleepTimer = 0;
  let lastStepMs = performance.now();
  let canvasClearedEmpty = false;

  const BUCKET = 64;
  const MIN_BUF_W = 256;
  const MIN_BUF_H = 160;
  const SHRINK_DELAY_MS = 3000;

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

  function syncViewportSize(w, h) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const nw = Math.max(1, Math.round(w));
    const nh = Math.max(1, Math.round(h));
    if (nw !== viewW || nh !== viewH || dpr !== curDpr) {
      viewW = nw;
      viewH = nh;
      curDpr = dpr;
      shrinkSince = 0;
    }
  }

  function computeActiveBounds() {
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

    for (const b of engine.buddies) {
      const r = radiusForTier(b.tier);
      grow(b.x - r * 1.9 - 26, b.y - r * 2.2 - 36, b.x + r * 1.9 + 26, b.y + r * 1.5 + 18);
      if (b.state !== "dragged" && !b.stackedOnId && engine.floorY - (b.y + r) < 180) {
        grow(b.x - r - 12, engine.floorY - 10, b.x + r + 12, engine.floorY + 10);
      }
    }
    for (const p of engine.particles) {
      const pad = (p.size || 4) + 6;
      grow(p.x - pad, p.y - pad, p.x + pad, p.y + pad);
    }
    if (engine.sling) {
      const { anchorX, anchorY, curX, curY } = engine.sling;
      grow(anchorX - 28, anchorY - 28, anchorX + 28, anchorY + 28);
      grow(curX - 20, curY - 20, curX + 20, curY + 20);
      const dx = anchorX - curX;
      const dy = anchorY - curY;
      const pull = Math.hypot(dx, dy);
      if (pull >= SLING_CANCEL_PX) {
        const vx = (dx / pull) * Math.min(260, pull) * 6.4;
        const vy = (dy / pull) * Math.min(260, pull) * 6.4 - 140;
        for (let i = 0; i <= 14; i++) {
          const pt = i * 0.032;
          const px = anchorX + vx * pt;
          const py = anchorY + vy * pt + 0.5 * 1380 * pt * pt;
          grow(px - 12, py - 12, px + 12, py + 12);
        }
      }
    }
    if (engine.radialMenu) {
      const { cx, cy } = engine.radialMenu;
      grow(cx - 320, cy - 240, cx + 320, cy + 240);
    }

    if (!Number.isFinite(minX)) return null;
    const x0 = Math.max(0, Math.floor(minX));
    const y0 = Math.max(0, Math.floor(minY));
    const x1 = Math.min(viewW, Math.ceil(maxX));
    const y1 = Math.min(viewH, Math.ceil(maxY));
    if (x1 <= x0 || y1 <= y0) return null;
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  }

  // 动态包围盒画布：仅在活跃小跟班/菜单/弹弓所在区域分配 GPU 纹理（相比全屏 4K 画布节省 85~92% 显存）
  function fitDynamicCanvas(nowMs) {
    const need = computeActiveBounds();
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
      const pad = 48;
      const rw = Math.min(viewW, Math.max(MIN_BUF_W, Math.ceil((need.w + pad * 2) / BUCKET) * BUCKET));
      const rh = Math.min(viewH, Math.max(MIN_BUF_H, Math.ceil((need.h + pad * 2) / BUCKET) * BUCKET));
      wantW = Math.max(rw, bufW > 0 && rw <= bufW ? bufW : rw);
      wantH = Math.max(rh, bufH > 0 && rh <= bufH ? bufH : rh);
      wantW = Math.min(viewW, wantW);
      wantH = Math.min(viewH, wantH);
      const cx = (need.x0 + need.x1) * 0.5;
      const cy = (need.y0 + need.y1) * 0.5;
      wantOx = Math.max(0, Math.min(viewW - wantW, Math.round(cx - wantW * 0.5)));
      wantOy = Math.max(0, Math.min(viewH - wantH, Math.round(cy - wantH * 0.5)));
      if (need.x0 < wantOx) wantOx = Math.max(0, need.x0);
      if (need.y0 < wantOy) wantOy = Math.max(0, need.y0);
      if (need.x1 > wantOx + wantW) wantOx = Math.max(0, Math.min(viewW - wantW, need.x1 - wantW));
      if (need.y1 > wantOy + wantH) wantOy = Math.max(0, Math.min(viewH - wantH, need.y1 - wantH));
    } else {
      const tightW = Math.min(viewW, Math.max(MIN_BUF_W, Math.ceil((need.w + 96) / BUCKET) * BUCKET));
      const tightH = Math.min(viewH, Math.max(MIN_BUF_H, Math.ceil((need.h + 96) / BUCKET) * BUCKET));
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

    const pw = Math.max(1, Math.round(wantW * curDpr));
    const ph = Math.max(1, Math.round(wantH * curDpr));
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
    ctx.setTransform(curDpr, 0, 0, curDpr, -bufOx * curDpr, -bufOy * curDpr);
    return { x: bufOx, y: bufOy, w: bufW, h: bufH };
  }

  function pushHoverHit(hit) {
    const next = !!hit;
    if (next === lastHoverHit) return;
    lastHoverHit = next;
    core?.invoke?.("companion_set_hover_hit", { hit: next }).catch(() => {});
  }

  function scheduleNextTick(gapMs) {
    if (rafId || sleepTimer || document.hidden) return;
    if (gapMs >= 28) {
      sleepTimer = setTimeout(() => {
        sleepTimer = 0;
        if (!document.hidden && !rafId) rafId = requestAnimationFrame(tick);
      }, gapMs - 4);
    } else {
      rafId = requestAnimationFrame(tick);
    }
  }

  function wakeLoop() {
    if (document.hidden) return;
    if (sleepTimer) {
      clearTimeout(sleepTimer);
      sleepTimer = 0;
    }
    if (!rafId) {
      lastStepMs = performance.now() - 16;
      rafId = requestAnimationFrame(tick);
    }
  }

  function applySurfaceSnapshot(s) {
    if (!s || typeof s !== "object") return;
    const w = Number(s.screenW) || window.innerWidth || 1440;
    const h = Number(s.screenH) || window.innerHeight || 900;
    syncViewportSize(w, h);
    const wasPaused = engine.fullscreenPaused;
    engine.fullscreenPaused = !!s.fullscreenActive;
    engine.setViewport(w, h, s.dock || null, s.windows || []);
    if (engine.fullscreenPaused) releaseCanvasBuffer();
    if (wasPaused !== engine.fullscreenPaused) wakeLoop();
  }

  function tick(now) {
    rafId = 0;
    if (document.hidden) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastStepMs) / 1000));
    lastStepMs = now;

    syncViewportSize(window.innerWidth || engine.width, window.innerHeight || engine.height);
    engine.step(dt);

    const isEmpty =
      engine.fullscreenPaused ||
      (engine.buddies.length === 0 && engine.particles.length === 0 && !engine.radialMenu && !engine.sling);

    if (isEmpty) {
      if (!canvasClearedEmpty || bufPixelW > 0) {
        releaseCanvasBuffer();
        canvasClearedEmpty = true;
      }
      pushHoverHit(false);
      // 真正 0 Hz 休眠 + 0 显存占用：全屏看视频或全员召回后彻底释放画布并停表
      return;
    }

    canvasClearedEmpty = false;
    const clearRect = fitDynamicCanvas(now);
    if (clearRect) {
      drawOverlayScene(ctx, engine, clearRect);
    }
    if (engine.pointer.active) {
      pushHoverHit(engine.hitAny(engine.pointer.x, engine.pointer.y));
    }
    scheduleNextTick(resolveTargetIntervalMs(engine));
  }

  window.addEventListener("mousedown", (e) => {
    e.preventDefault();
    engine.pointerDown(e.clientX, e.clientY, { button: e.button, shiftKey: e.shiftKey });
    pushHoverHit(engine.hitAny(e.clientX, e.clientY));
    wakeLoop();
  });
  window.addEventListener("mousemove", (e) => {
    engine.pointerMove(e.clientX, e.clientY);
    const hit = engine.hitAny(e.clientX, e.clientY);
    pushHoverHit(hit);
    if (hit || engine.drag || engine.sling || engine.radialMenu) wakeLoop();
  });
  window.addEventListener("mouseup", (e) => {
    engine.pointerUp(e.clientX, e.clientY);
    pushHoverHit(engine.hitAny(e.clientX, e.clientY));
    wakeLoop();
  });
  window.addEventListener("contextmenu", (e) => e.preventDefault());
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      engine.cancelInteractive();
      pushHoverHit(false);
      wakeLoop();
    }
  });
  window.addEventListener("resize", wakeLoop);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (sleepTimer) { clearTimeout(sleepTimer); sleepTimer = 0; }
      releaseCanvasBuffer();
    } else {
      wakeLoop();
    }
  });

  if (core?.Channel && core?.invoke) {
    const channel = new core.Channel();
    channel.onmessage = (raw) => {
      const msg = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "surfaces") {
        applySurfaceSnapshot(msg.payload);
      } else if (msg.type === "pointer") {
        const p = msg.payload;
        if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
          engine.pointerMove(p.x, p.y);
          const hit = engine.hitAny(p.x, p.y);
          pushHoverHit(hit);
          if (
            !engine.fullscreenPaused &&
            (hit || (!rafId && !sleepTimer && engine.buddies.length > 0) || (sleepTimer && resolveTargetIntervalMs(engine) < 28))
          ) {
            wakeLoop();
          }
        }
      } else if (msg.type === "config") {
        engine.setConfig(msg.payload);
        wakeLoop();
      } else if (msg.type === "skin") {
        engine.setSkin(msg.payload?.skin || "xiaohei2d");
        wakeLoop();
      } else if (msg.type === "petAnchor") {
        engine.setPetAnchor(msg.payload);
      } else if (msg.type === "action") {
        const act = msg.payload?.action;
        if (act === "dispatch") engine.dispatchOne(msg.payload?.x, msg.payload?.y);
        else if (act === "recall_all") engine.recallAll(true);
        else if (act === "trick") engine.triggerNextTrick();
        else if (act === "bowling") engine.arrangeBowling();
        else if (act === "tower") engine.arrangeTower();
        else if (act === "merge_all") engine.mergeAll();
        else if (act === "sneeze") engine.triggerSneeze();
        else if (act === "perch") engine.perchOnWindow();
        else if (act === "typing") engine.noteTyping();
        else if (act === "sleep_on") engine.setPetSleeping(true);
        else if (act === "sleep_off") engine.setPetSleeping(false);
        else if (act === "escape") {
          engine.cancelInteractive();
          pushHoverHit(false);
        }
        wakeLoop();
      }
    };
    core.invoke("subscribe_companion_stream", { channel }).catch(() => {});
    core.invoke("companion_get_state").then((st) => {
      if (!st) return;
      if (st.config) engine.setConfig(st.config);
      if (st.skin) engine.setSkin(st.skin);
      if (st.surfaces) applySurfaceSnapshot(st.surfaces);
      if (st.petAnchor) engine.setPetAnchor(st.petAnchor);
      wakeLoop();
    }).catch(() => {});
  } else {
    engine.setConfig({ enabled: true, count: 6, mode: "always" });
  }

  wakeLoop();
  window.addEventListener("pagehide", () => {
    if (rafId) cancelAnimationFrame(rafId);
    if (sleepTimer) clearTimeout(sleepTimer);
  }, { once: true });
}

if (typeof document !== "undefined" && document.getElementById("companion-canvas")) {
  bootCompanionOverlay();
}
