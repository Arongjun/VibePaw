// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 共享桌面小跟班 / 小黑球（HXFace）全角色专属物种渲染模块：
 * - heixiu（小黑 2D / 3D）：经典超椭圆平底麻薯小黑球
 * - orange_monster（水豚噜噜）：圆滚滚大橘子怪（橘皮质感 + 鲜嫩绿叶蒂 + 调皮小虎牙，纯圆滚滚无腿）
 * - naidou（圣诞奶蛙）：奶家族谱「奶豆」（圆润奶油黄豆豆体 + 宽眼距黑豆眼 + 标志性淡定微笑，纯圆润无腿）
 * - bunny_mochi（乌萨奇）：长兔耳奶油麻薯团（高光星星眼 + 软萌 ω 嘴）
 * - kitty_mochi（Hello Kitty）：蝴蝶结雪白喵团（招牌红蝴蝶结 + 三根胡须 + 鹅黄鼻豆）
 * - honey_bear（轻松熊）：蜂蜜松饼熊团（明黄内耳 + 奶白椭圆口鼻 + 头顶晶莹蜂蜜滴）
 * - star_sprite（迪莫）：星光小灵（蓝金星翅耳 + 头顶悬浮四角金星光环）
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const BODY_SEGMENTS = 64;
const UNIT_BODY_PTS = new Float32Array((BODY_SEGMENTS + 1) * 2);
for (let i = 0; i <= BODY_SEGMENTS; i++) {
  const a = (i / BODY_SEGMENTS) * Math.PI * 2;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const ux = Math.sign(ca) * Math.pow(Math.abs(ca), sa > 0 ? 0.8 : 1);
  const uy = sa > 0 ? 0.5 * Math.pow(sa, 0.45) : 0.5 * sa;
  UNIT_BODY_PTS[i * 2] = ux;
  UNIT_BODY_PTS[i * 2 + 1] = uy;
}

const DEFAULT_THEME = Object.freeze({
  species: "heixiu",
  body: "#17140f",
  outline: "#3a2414",
  eye: "#ffffdd",
  pupil: "#17140f",
  earStyle: "cat",
  earInner: null,
  accent: "#a2dc9b",
  mouth: "#3d9099",
  topProp: null,
});

function fillEllipse(ctx, x, y, rx, ry, fill, stroke = null, lw = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

const _superEllipseCache = new Map();

function buildSuperEllipsePath(W, H) {
  if (typeof Path2D !== "function") return null;
  const qw = Math.round(W * 4) / 4;
  const qh = Math.round(H * 4) / 4;
  const key = `${qw}:${qh}`;
  const hit = _superEllipseCache.get(key);
  if (hit) return hit;
  const cy = -0.5 * qh;
  const p = new Path2D();
  for (let i = 0; i <= BODY_SEGMENTS; i++) {
    const px = qw * UNIT_BODY_PTS[i * 2];
    const py = cy + qh * UNIT_BODY_PTS[i * 2 + 1];
    if (i === 0) p.moveTo(px, py);
    else p.lineTo(px, py);
  }
  p.closePath();
  if (_superEllipseCache.size >= 40) {
    const oldest = _superEllipseCache.keys().next().value;
    _superEllipseCache.delete(oldest);
  }
  _superEllipseCache.set(key, p);
  return p;
}

function traceSuperEllipse(ctx, W, H) {
  const cy = -0.5 * H;
  ctx.beginPath();
  for (let i = 0; i <= BODY_SEGMENTS; i++) {
    const px = W * UNIT_BODY_PTS[i * 2];
    const py = cy + H * UNIT_BODY_PTS[i * 2 + 1];
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawFourPointStar(ctx, cx, cy, outerR, innerR, fill, stroke = null, lw = 1.2) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4 - Math.PI / 2;
    const rad = i % 2 === 0 ? outerR : innerR;
    const px = cx + Math.cos(ang) * rad;
    const py = cy + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

const _celGradCache = typeof WeakMap === "function" ? new WeakMap() : null;

function makeCelGradient(ctx, cx, cy, rad, theme) {
  if (!theme.bodyLight && !theme.bodyShade) return theme.body;
  try {
    const qcx = Math.round(cx * 2) / 2;
    const qcy = Math.round(cy * 2) / 2;
    const qrad = Math.max(1, Math.round(rad * 2) / 2);
    let ctxMap = _celGradCache ? _celGradCache.get(ctx) : null;
    const key = `${theme.id || theme.body}:${qcx}:${qcy}:${qrad}`;
    if (ctxMap) {
      const cached = ctxMap.get(key);
      if (cached) return cached;
    }
    const g = ctx.createRadialGradient(
      qcx - qrad * 0.32,
      qcy - qrad * 0.34,
      qrad * 0.08,
      qcx,
      qcy,
      qrad * 1.18,
    );
    g.addColorStop(0, theme.bodyLight || theme.body);
    g.addColorStop(0.58, theme.body);
    g.addColorStop(1, theme.bodyShade || theme.body);
    if (_celGradCache && ctx && typeof ctx === "object") {
      if (!ctxMap) {
        ctxMap = new Map();
        _celGradCache.set(ctx, ctxMap);
      } else if (ctxMap.size >= 48) {
        ctxMap.delete(ctxMap.keys().next().value);
      }
      ctxMap.set(key, g);
    }
    return g;
  } catch {
    return theme.body;
  }
}

function drawSpiralEye(ctx, cx, cy, rx, ry, color, lw, time) {
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.beginPath();
  for (let a = 0; a <= 1; a += 0.04) {
    const ang = a * Math.PI * 3.6 + time * 6;
    const rad = 0.1 + a * 0.82;
    const sxp = cx + Math.cos(ang) * rx * rad;
    const syp = cy + Math.sin(ang) * ry * rad;
    if (a === 0) ctx.moveTo(sxp, syp);
    else ctx.lineTo(sxp, syp);
  }
  ctx.stroke();
}

function drawTierAndSweat(ctx, W, topY, tier, sweat, theme) {
  if (tier >= 2) {
    fillEllipse(ctx, W * 0.76, topY * 0.88, 10, 9, theme.accent || "#a2dc9b", theme.outline, 1.8);
    ctx.fillStyle = "#1d1a14";
    ctx.font = "800 10px system-ui,sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`×${tier}`, W * 0.76, topY * 0.87);
  }
  if (sweat) {
    ctx.beginPath();
    ctx.moveTo(W * 0.88, topY * 0.68);
    ctx.quadraticCurveTo(W * 1.04, topY * 0.48, W * 0.88, topY * 0.36);
    ctx.quadraticCurveTo(W * 0.72, topY * 0.48, W * 0.88, topY * 0.68);
    ctx.fillStyle = "#88d4ff";
    ctx.fill();
  }
}

/** 🍊 水豚噜噜专属：圆滚滚大橘子怪（鲜亮橘皮 + 绿叶果蒂 + 俏皮小虎牙，纯圆球无腿）。 */
function drawOrangeMonster(ctx, R, state, theme) {
  const { gazeX, gazeY, sleeping, hasRider, happy, blinking, dizzy, grumpy, drowsy, calling, tier, sweat, time } = state;
  const low = sleeping ? 1 : hasRider ? 0.55 : 0;
  const rx = R * (1.03 + 0.04 * low);
  const ry = R * (0.86 * (1 - 0.07 * low));
  const cy = -ry;
  const topY = cy - ry;
  const inkW = Math.max(1.8, R * 0.082);
  const lookShiftX = gazeX * R * 0.22;
  const lookShiftY = gazeY * R * 0.12;

  // 1. 饱满微扁圆大橘子本体（顶部带一点真实柑橘微凹感，直接软糯贴地无腿）
  ctx.beginPath();
  ctx.moveTo(0, topY + ry * 0.08);
  ctx.bezierCurveTo(rx * 0.58, topY - ry * 0.08, rx * 1.06, cy - ry * 0.45, rx, cy + ry * 0.06);
  ctx.bezierCurveTo(rx * 0.98, cy + ry * 0.74, rx * 0.52, cy + ry * 1.04, 0, cy + ry * 1.02);
  ctx.bezierCurveTo(-rx * 0.52, cy + ry * 1.04, -rx * 0.98, cy + ry * 0.74, -rx, cy + ry * 0.06);
  ctx.bezierCurveTo(-rx * 1.06, cy - ry * 0.45, -rx * 0.58, topY - ry * 0.08, 0, topY + ry * 0.08);
  ctx.closePath();
  ctx.fillStyle = makeCelGradient(ctx, 0, cy, Math.max(rx, ry), theme);
  ctx.fill();

  // 顶部橘皮油光高光 & 侧面细微柑橘毛孔点
  ctx.save();
  ctx.clip();
  fillEllipse(ctx, -rx * 0.36, cy - ry * 0.42, rx * 0.24, ry * 0.13, "rgba(255, 252, 224, 0.52)");
  ctx.fillStyle = "rgba(184, 72, 6, 0.22)";
  for (const [dx, dy] of [[-0.68, -0.05], [-0.58, 0.22], [0.66, -0.08], [0.58, 0.2], [0.46, -0.34]]) {
    ctx.beginPath();
    ctx.arc(rx * dx, cy + ry * dy, Math.max(1.1, R * 0.045), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 轮廓描边
  ctx.strokeStyle = theme.outline;
  ctx.lineWidth = inkW;
  ctx.stroke();

  // 3. 头顶鲜嫩绿叶 + 小果蒂（随呼吸微晃）
  const leafSway = Math.sin(time * 4.2) * 0.09 + gazeX * 0.12;
  ctx.save();
  ctx.translate(0, topY + ry * 0.1);
  ctx.rotate(leafSway);
  // 小木蒂
  ctx.strokeStyle = "#5c3415";
  ctx.lineWidth = Math.max(2.2, R * 0.1);
  ctx.beginPath();
  ctx.moveTo(0, 1);
  ctx.quadraticCurveTo(-R * 0.04, -R * 0.2, R * 0.04, -R * 0.34);
  ctx.stroke();
  // 左大叶
  ctx.save();
  ctx.translate(R * 0.02, -R * 0.18);
  ctx.rotate(-0.42);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(-R * 0.26, -R * 0.22, -R * 0.52, -R * 0.02);
  ctx.quadraticCurveTo(-R * 0.26, R * 0.18, 0, 0);
  ctx.fillStyle = theme.leaf || "#4aa844";
  ctx.fill();
  ctx.strokeStyle = theme.outline;
  ctx.lineWidth = inkW * 0.78;
  ctx.stroke();
  ctx.restore();
  // 右小翘叶
  ctx.save();
  ctx.translate(R * 0.04, -R * 0.18);
  ctx.rotate(0.5);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(R * 0.22, -R * 0.2, R * 0.44, -R * 0.02);
  ctx.quadraticCurveTo(R * 0.22, R * 0.14, 0, 0);
  ctx.fillStyle = theme.leafLight || "#7cd964";
  ctx.fill();
  ctx.strokeStyle = theme.outline;
  ctx.lineWidth = inkW * 0.78;
  ctx.stroke();
  ctx.restore();
  // 星形萼片底座
  fillEllipse(ctx, 0, 1, R * 0.16, R * 0.075, "#428f3d", theme.outline, inkW * 0.65);
  ctx.restore();

  // 4. 橘子怪萌系大眼 + 珊瑚腮红 + 调皮小虎牙嘴
  const eyeY = cy - ry * 0.06 + lookShiftY * 0.45;
  const eyeSep = rx * 0.38;
  const eyeRx = R * 0.23;
  const eyeRy = R * 0.26;
  const faceX = lookShiftX * 0.55;

  // 腮红
  for (const side of [-1, 1]) {
    fillEllipse(ctx, faceX + side * rx * 0.56, eyeY + eyeRy * 0.9, R * 0.16, R * 0.09, theme.blush || "rgba(255,92,54,0.34)");
  }

  if (sleeping || hasRider) {
    ctx.strokeStyle = theme.outline;
    ctx.lineWidth = Math.max(1.9, inkW * 0.95);
    for (const side of [-1, 1]) {
      const ex = faceX + side * eyeSep;
      ctx.beginPath();
      ctx.moveTo(ex - eyeRx * 0.75, eyeY + 1);
      ctx.quadraticCurveTo(ex, eyeY + eyeRy * 0.42, ex + eyeRx * 0.75, eyeY + 1);
      ctx.stroke();
    }
  } else if (happy || blinking) {
    ctx.strokeStyle = theme.outline;
    ctx.lineWidth = Math.max(2, inkW);
    for (const side of [-1, 1]) {
      const ex = faceX + side * eyeSep;
      ctx.beginPath();
      ctx.moveTo(ex - eyeRx * 0.75, eyeY + eyeRy * 0.15);
      ctx.quadraticCurveTo(ex, eyeY - eyeRy * 0.62, ex + eyeRx * 0.75, eyeY + eyeRy * 0.15);
      ctx.stroke();
    }
  } else {
    for (const side of [-1, 1]) {
      const ex = faceX + side * eyeSep;
      if (dizzy) {
        fillEllipse(ctx, ex, eyeY, eyeRx, eyeRy, theme.eye, theme.outline, inkW * 0.8);
        drawSpiralEye(ctx, ex, eyeY, eyeRx * 0.85, eyeRy * 0.85, theme.pupil, Math.max(1.4, R * 0.065), time);
      } else {
        fillEllipse(ctx, ex, eyeY, eyeRx, eyeRy, theme.eye, theme.outline, inkW * 0.82);
        const px = ex + gazeX * eyeRx * 0.34;
        const py = eyeY + gazeY * eyeRy * 0.32;
        fillEllipse(ctx, px, py, eyeRx * 0.58, eyeRy * 0.62, theme.pupil);
        // 灵动白高光点
        fillEllipse(ctx, px - eyeRx * 0.2, py - eyeRy * 0.22, eyeRx * 0.22, eyeRy * 0.22, "#ffffff");
        if (grumpy || drowsy) {
          ctx.fillStyle = theme.body;
          ctx.beginPath();
          ctx.moveTo(ex - eyeRx - 1, eyeY - eyeRy - 1);
          ctx.lineTo(ex + eyeRx + 1, eyeY - eyeRy - 1);
          ctx.lineTo(ex + eyeRx + 1, eyeY - eyeRy * (grumpy ? (side > 0 ? 0.5 : -0.05) : 0.12));
          ctx.lineTo(ex - eyeRx - 1, eyeY - eyeRy * (grumpy ? (side > 0 ? -0.05 : 0.5) : 0.12));
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = theme.outline;
          ctx.lineWidth = inkW * 0.8;
          ctx.beginPath();
          ctx.moveTo(ex - eyeRx * 0.9, eyeY - eyeRy * (grumpy ? (side > 0 ? -0.05 : 0.45) : 0.12));
          ctx.lineTo(ex + eyeRx * 0.9, eyeY - eyeRy * (grumpy ? (side > 0 ? 0.45 : -0.05) : 0.12));
          ctx.stroke();
        }
      }
    }
  }

  // 小怪兽俏皮嘴巴 + 白色迷你小虎牙
  const my = eyeY + eyeRy * 1.15;
  if (calling || happy) {
    ctx.beginPath();
    ctx.moveTo(faceX - R * 0.22, my - R * 0.04);
    ctx.quadraticCurveTo(faceX, my + R * 0.36, faceX + R * 0.22, my - R * 0.04);
    ctx.closePath();
    ctx.fillStyle = theme.mouth || "#d95032";
    ctx.fill();
    ctx.strokeStyle = theme.outline;
    ctx.lineWidth = inkW * 0.72;
    ctx.stroke();
    // 右侧一枚萌萌小白虎牙
    ctx.beginPath();
    ctx.moveTo(faceX + R * 0.06, my - R * 0.03);
    ctx.lineTo(faceX + R * 0.11, my + R * 0.09);
    ctx.lineTo(faceX + R * 0.16, my - R * 0.03);
    ctx.closePath();
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  } else if (!sleeping) {
    ctx.strokeStyle = theme.outline;
    ctx.lineWidth = Math.max(1.6, inkW * 0.8);
    ctx.beginPath();
    ctx.moveTo(faceX - R * 0.16, my);
    ctx.quadraticCurveTo(faceX, my + (grumpy ? -R * 0.08 : R * 0.12), faceX + R * 0.16, my);
    ctx.stroke();
    if (!grumpy) {
      ctx.beginPath();
      ctx.moveTo(faceX + R * 0.06, my + R * 0.04);
      ctx.lineTo(faceX + R * 0.1, my + R * 0.13);
      ctx.lineTo(faceX + R * 0.13, my + R * 0.03);
      ctx.closePath();
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.strokeStyle = theme.outline;
      ctx.lineWidth = Math.max(1, inkW * 0.45);
      ctx.stroke();
    }
  }

  drawTierAndSweat(ctx, rx, topY, tier, sweat, theme);
}

/** 💛 圣诞奶蛙专属：圆润奶油黄「奶豆」（纯圆豆体无腿 + 宽眼距黑豆眼 + 标志性淡定微笑）。 */
function drawNaidou(ctx, R, state, theme) {
  const { gazeX, gazeY, sleeping, hasRider, happy, blinking, dizzy, grumpy, drowsy, calling, tier, sweat, time } = state;
  const low = sleeping ? 1 : hasRider ? 0.5 : 0;
  const rx = R * (1.0 + 0.04 * low);
  const ry = R * (0.94 * (1 - 0.07 * low));
  const cy = -ry;
  const topY = cy - ry;
  const inkW = Math.max(1.6, R * 0.072);
  const lookShiftX = gazeX * R * 0.24;
  const lookShiftY = gazeY * R * 0.12;

  // 1. 奶豆超圆润光滑奶油黄豆身（零耳朵、零小腿、立体柔光渐变）
  ctx.beginPath();
  ctx.ellipse(0, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = makeCelGradient(ctx, 0, cy, Math.max(rx, ry), theme);
  ctx.fill();
  ctx.strokeStyle = theme.outline;
  ctx.lineWidth = inkW;
  ctx.stroke();

  // 左上方柔和奶油光泽
  fillEllipse(ctx, -rx * 0.34, cy - ry * 0.4, rx * 0.26, ry * 0.15, "rgba(255, 255, 238, 0.56)");

  // 3. 奶豆灵魂五官：宽眼距黑豆眼 + 标志性宽淡定微笑弧线
  const faceX = lookShiftX * 0.72;
  const eyeY = cy - ry * 0.1 + lookShiftY * 0.55;
  const eyeSep = rx * 0.46; // 奶豆灵魂：宽眼距！
  const dotR = Math.max(2.4, R * 0.125);

  // 淡杏桃腮红
  for (const side of [-1, 1]) {
    fillEllipse(ctx, faceX + side * (eyeSep + R * 0.12), eyeY + R * 0.2, R * 0.14, R * 0.08, theme.blush || "rgba(246,154,110,0.34)");
  }

  if (sleeping || hasRider) {
    ctx.strokeStyle = theme.outline;
    ctx.lineWidth = Math.max(1.8, inkW * 0.95);
    for (const side of [-1, 1]) {
      const ex = faceX + side * eyeSep;
      ctx.beginPath();
      ctx.moveTo(ex - dotR * 1.05, eyeY);
      ctx.lineTo(ex + dotR * 1.05, eyeY);
      ctx.stroke();
    }
  } else if (happy || blinking) {
    ctx.strokeStyle = theme.eye;
    ctx.lineWidth = Math.max(1.9, inkW);
    for (const side of [-1, 1]) {
      const ex = faceX + side * eyeSep;
      ctx.beginPath();
      ctx.moveTo(ex - dotR * 1.05, eyeY + dotR * 0.25);
      ctx.quadraticCurveTo(ex, eyeY - dotR * 1.05, ex + dotR * 1.05, eyeY + dotR * 0.25);
      ctx.stroke();
    }
  } else if (dizzy) {
    for (const side of [-1, 1]) {
      drawSpiralEye(ctx, faceX + side * eyeSep, eyeY, dotR * 1.4, dotR * 1.4, theme.eye, Math.max(1.4, R * 0.065), time);
    }
  } else {
    for (const side of [-1, 1]) {
      const ex = faceX + side * eyeSep;
      fillEllipse(ctx, ex, eyeY, dotR, dotR * 1.06, theme.eye);
      // 灵动小白高光点
      fillEllipse(ctx, ex - dotR * 0.3, eyeY - dotR * 0.32, dotR * 0.34, dotR * 0.34, "#ffffff");
      if (grumpy) {
        ctx.strokeStyle = theme.outline;
        ctx.lineWidth = Math.max(1.7, inkW * 0.95);
        ctx.beginPath();
        ctx.moveTo(ex - dotR * 1.3, eyeY - dotR * (side > 0 ? 0.65 : 1.45));
        ctx.lineTo(ex + dotR * 1.3, eyeY - dotR * (side > 0 ? 1.45 : 0.65));
        ctx.stroke();
      } else if (drowsy) {
        ctx.fillStyle = theme.body;
        ctx.fillRect(ex - dotR - 1, eyeY - dotR - 1, dotR * 2 + 2, dotR * 0.95);
        ctx.strokeStyle = theme.outline;
        ctx.lineWidth = inkW * 0.75;
        ctx.beginPath();
        ctx.moveTo(ex - dotR * 1.1, eyeY - dotR * 0.15);
        ctx.lineTo(ex + dotR * 1.1, eyeY - dotR * 0.15);
        ctx.stroke();
      }
    }
  }

  // 奶豆标志性宽淡定微笑弧线（位于两眼之间偏下，像表情包里那抹淡淡的自信笑！）
  const mouthY = eyeY + R * 0.25;
  if (calling) {
    fillEllipse(ctx, faceX, mouthY + R * 0.04, R * 0.16, R * 0.13, "#e87e64", theme.outline, inkW * 0.78);
  } else {
    ctx.strokeStyle = theme.mouth || theme.outline;
    ctx.lineWidth = Math.max(1.7, inkW * 0.9);
    ctx.beginPath();
    if (grumpy) {
      ctx.moveTo(faceX - rx * 0.24, mouthY + R * 0.06);
      ctx.quadraticCurveTo(faceX, mouthY - R * 0.08, faceX + rx * 0.24, mouthY + R * 0.06);
    } else if (sleeping) {
      ctx.moveTo(faceX - rx * 0.16, mouthY);
      ctx.quadraticCurveTo(faceX, mouthY + R * 0.05, faceX + rx * 0.16, mouthY);
    } else {
      ctx.moveTo(faceX - rx * 0.34, mouthY - R * 0.02);
      ctx.quadraticCurveTo(faceX, mouthY + (happy ? R * 0.18 : R * 0.11), faceX + rx * 0.34, mouthY - R * 0.02);
    }
    ctx.stroke();
  }

  drawTierAndSweat(ctx, rx, topY, tier, sweat, theme);
}

/**
 * 以脚底中心 (footX, footY) 为锚绘制单只小跟班 / 小黑球。
 */
export function drawHeixiuFace(ctx, footX, footY, radius, opts = {}) {
  const theme = opts.theme || DEFAULT_THEME;
  const R = Math.max(4, Number(radius) || 20);
  const gazeX = clamp(Number(opts.gazeX) || 0, -1, 1);
  const gazeY = clamp(Number(opts.gazeY) || 0, -1, 1);
  const sleeping = !!opts.sleeping;
  const hasRider = !!opts.hasRider;
  const happy = !!opts.happy;
  const blinking = !!opts.blinking;
  const dizzy = !!opts.dizzy;
  const grumpy = !!opts.grumpy;
  const drowsy = !!opts.drowsy;
  const calling = !!opts.calling;
  const tier = Number(opts.tier) || 1;
  const sweat = !!opts.sweat;
  const time = Number(opts.time) || 0;
  const rot = Number(opts.rot) || 0;
  const sx = Number(opts.squashX) || 1;
  const sy = Number(opts.squashY) || 1;

  const state = { gazeX, gazeY, sleeping, hasRider, happy, blinking, dizzy, grumpy, drowsy, calling, tier, sweat, time };

  ctx.save();
  ctx.translate(footX, footY);
  if (rot) ctx.rotate(rot);
  ctx.scale(sx, sy);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // 专属手绘物种分支：橘子怪（噜噜）与奶豆（奶蛙）
  if (theme.species === "orange_monster") {
    drawOrangeMonster(ctx, R, state, theme);
    ctx.restore();
    return;
  }
  if (theme.species === "naidou") {
    drawNaidou(ctx, R, state, theme);
    ctx.restore();
    return;
  }

  const low = sleeping ? 1 : hasRider ? 0.55 : 0;
  const H = R * 1.52 * (1 - 0.08 * low);
  const W = R * (1 + 0.04 * low);
  const inkW = Math.max(1.8, R * 0.082);
  const yaw = Math.asin(clamp(gazeX * 0.78, -0.92, 0.92));
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const topY = -H;

  // 1. 顶部耳朵（按角色物种定制形态与动态摇晃）
  if (theme.earStyle === "cat") {
    ctx.fillStyle = theme.body;
    ctx.strokeStyle = theme.outline;
    ctx.lineWidth = inkW;
    for (const side of sinY > 0 ? [1, -1] : [-1, 1]) {
      const ex = side * R * 0.55 * cosY;
      const hw = R * (0.11 + 0.04 * Math.abs(cosY));
      const dy = -side * sinY * R * 0.035;
      const sgn = cosY < 0 ? -side : side;
      ctx.beginPath();
      ctx.moveTo(ex - sgn * hw, topY * 0.93 + dy);
      ctx.lineTo(ex + side * cosY * R * 0.05, topY * 0.97 - R * 0.16 + dy);
      ctx.lineTo(ex + sgn * hw, topY * 0.82 + dy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      if (theme.earInner) {
        ctx.beginPath();
        ctx.moveTo(ex - sgn * hw * 0.5, topY * 0.9 + dy);
        ctx.lineTo(ex + side * cosY * R * 0.03, topY * 0.96 - R * 0.08 + dy);
        ctx.lineTo(ex + sgn * hw * 0.5, topY * 0.85 + dy);
        ctx.closePath();
        ctx.fillStyle = theme.earInner;
        ctx.fill();
        ctx.fillStyle = theme.body;
      }
    }
  } else if (theme.earStyle === "bunny") {
    const earWiggle = Math.sin(time * 4.5) * 0.06;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * W * 0.34, topY * 0.9);
      ctx.rotate(side * (0.16 + earWiggle) + gazeX * 0.08);
      fillEllipse(ctx, 0, -R * 0.4, W * 0.21, R * 0.52, theme.body, theme.outline, inkW);
      if (theme.earInner) fillEllipse(ctx, 0, -R * 0.4, W * 0.1, R * 0.32, theme.earInner);
      ctx.restore();
    }
  } else if (theme.earStyle === "round" || theme.earStyle === "frog") {
    for (const side of [-1, 1]) {
      fillEllipse(ctx, side * W * 0.56, topY * 0.88, W * 0.25, R * 0.26, theme.body, theme.outline, inkW);
      if (theme.earInner) fillEllipse(ctx, side * W * 0.56, topY * 0.88, W * 0.14, R * 0.15, theme.earInner);
    }
  } else if (theme.earStyle === "star") {
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * W * 0.54, topY * 0.7);
      ctx.lineTo(side * W * 0.84, topY * 1.18);
      ctx.lineTo(side * W * 0.22, topY * 0.92);
      ctx.closePath();
      ctx.fillStyle = theme.earInner || theme.body;
      ctx.fill();
      ctx.strokeStyle = theme.outline;
      ctx.lineWidth = inkW;
      ctx.stroke();
    }
  }

  // 2. 超椭圆平底麻薯本体（单次 Path2D 构建，复用于填充、裁切与顶层描边）
  const bodyPath = buildSuperEllipsePath(W, H);
  ctx.fillStyle = theme.species === "heixiu" ? theme.body : makeCelGradient(ctx, 0, -H * 0.5, Math.max(W, H) * 0.65, theme);
  if (bodyPath) {
    ctx.fill(bodyPath);
  } else {
    traceSuperEllipse(ctx, W, H);
    ctx.fill();
  }

  // 3. 轮廓内严格裁切绘制五官（小黑球用球面大眼，其他萌宠物种用各自招牌五官）
  ctx.save();
  if (bodyPath) {
    ctx.clip(bodyPath);
  } else {
    traceSuperEllipse(ctx, W, H);
    ctx.clip();
  }

  const eyeY = -H * (0.55 - 0.08 * low);
  const spread = 0.525;
  const cosS = Math.cos(spread);
  const sinS = Math.sin(spread);
  const sepR = R * 0.5;
  const baseRx = R * 0.5 * (1 - Math.pow(Math.min(1, sepR / (R * 1.05)), 2) * 0.55);
  const eyeRy = R * 0.53;
  const projectEye = (side) => {
    const ang = yaw + side * spread;
    const vis = Math.cos(ang);
    const k = clamp(vis / cosS, 0.08, 1.06);
    return { cx: (Math.sin(ang) * sepR) / sinS, rx: baseRx * k, k, vis };
  };

  const isCuteDotSpecies =
    theme.species === "bunny_mochi" ||
    theme.species === "kitty_mochi" ||
    theme.species === "honey_bear" ||
    theme.species === "star_sprite";

  if (isCuteDotSpecies) {
    const faceX = gazeX * R * 0.24;
    const faceY = eyeY + gazeY * R * 0.08 + R * 0.04;
    const sep = W * (theme.species === "kitty_mochi" ? 0.44 : 0.36);
    const dotRx = R * (theme.species === "star_sprite" ? 0.17 : 0.14);
    const dotRy = R * (theme.species === "kitty_mochi" ? 0.17 : 0.16);

    // 柔和腮红
    if (theme.blush) {
      for (const side of [-1, 1]) {
        fillEllipse(ctx, faceX + side * (sep + R * 0.18), faceY + R * 0.18, R * 0.15, R * 0.08, theme.blush);
      }
    }

    if (sleeping || hasRider) {
      ctx.strokeStyle = theme.outline;
      ctx.lineWidth = Math.max(1.8, inkW * 0.92);
      for (const side of [-1, 1]) {
        const ex = faceX + side * sep;
        ctx.beginPath();
        ctx.moveTo(ex - dotRx, faceY + 1);
        ctx.quadraticCurveTo(ex, faceY + dotRy * 0.5, ex + dotRx, faceY + 1);
        ctx.stroke();
      }
    } else if (happy || blinking) {
      ctx.strokeStyle = theme.outline;
      ctx.lineWidth = Math.max(1.8, inkW * 0.95);
      for (const side of [-1, 1]) {
        const ex = faceX + side * sep;
        ctx.beginPath();
        ctx.moveTo(ex - dotRx * 1.05, faceY + dotRy * 0.2);
        ctx.quadraticCurveTo(ex, faceY - dotRy * 0.9, ex + dotRx * 1.05, faceY + dotRy * 0.2);
        ctx.stroke();
      }
    } else if (dizzy) {
      for (const side of [-1, 1]) {
        drawSpiralEye(ctx, faceX + side * sep, faceY, dotRx * 1.35, dotRy * 1.35, theme.pupil, Math.max(1.4, R * 0.065), time);
      }
    } else {
      for (const side of [-1, 1]) {
        const ex = faceX + side * sep;
        fillEllipse(ctx, ex, faceY, dotRx, dotRy, theme.pupil);
        fillEllipse(ctx, ex - dotRx * 0.28, faceY - dotRy * 0.3, dotRx * 0.36, dotRy * 0.36, "#ffffff");
        if (theme.species === "bunny_mochi" || theme.species === "star_sprite") {
          fillEllipse(ctx, ex + dotRx * 0.26, faceY + dotRy * 0.28, dotRx * 0.18, dotRy * 0.18, theme.species === "star_sprite" ? "#ffe47a" : "#ffffff");
        }
        if (grumpy) {
          ctx.strokeStyle = theme.outline;
          ctx.lineWidth = inkW * 0.9;
          ctx.beginPath();
          ctx.moveTo(ex - dotRx * 1.2, faceY - dotRy * (side > 0 ? 0.6 : 1.4));
          ctx.lineTo(ex + dotRx * 1.2, faceY - dotRy * (side > 0 ? 1.4 : 0.6));
          ctx.stroke();
        }
      }
    }

    // 各物种专属口鼻细节
    if (theme.species === "kitty_mochi") {
      // Hello Kitty 招牌鹅黄圆鼻 + 两侧三根胡须
      fillEllipse(ctx, faceX, faceY + R * 0.12, R * 0.12, R * 0.085, theme.mouth || "#f4b942", theme.outline, inkW * 0.55);
      ctx.strokeStyle = theme.outline;
      ctx.lineWidth = Math.max(1.2, R * 0.055);
      for (const side of [-1, 1]) {
        for (const [dy, tilt] of [[-0.04, -0.14], [0.1, 0], [0.24, 0.14]]) {
          ctx.beginPath();
          ctx.moveTo(faceX + side * W * 0.62, faceY + R * dy);
          ctx.lineTo(faceX + side * W * 0.96, faceY + R * (dy + tilt));
          ctx.stroke();
        }
      }
    } else if (theme.species === "honey_bear") {
      // 轻松熊标志性奶白椭圆口鼻 + 黑豆鼻 + 倒 Y 微笑
      const mzY = faceY + R * 0.2;
      fillEllipse(ctx, faceX, mzY, R * 0.28, R * 0.2, theme.mouth || "#fff8e8");
      fillEllipse(ctx, faceX, mzY - R * 0.06, R * 0.09, R * 0.065, theme.outline);
      ctx.strokeStyle = theme.outline;
      ctx.lineWidth = Math.max(1.4, R * 0.065);
      ctx.beginPath();
      ctx.moveTo(faceX, mzY);
      ctx.lineTo(faceX - R * 0.1, mzY + R * 0.1);
      ctx.moveTo(faceX, mzY);
      ctx.lineTo(faceX + R * 0.1, mzY + R * 0.1);
      ctx.stroke();
    } else if (theme.species === "bunny_mochi") {
      // 乌萨奇 ω 小兔嘴
      const my = faceY + R * 0.2;
      ctx.strokeStyle = theme.outline;
      ctx.lineWidth = Math.max(1.5, inkW * 0.78);
      if (calling) {
        fillEllipse(ctx, faceX, my + R * 0.05, R * 0.15, R * 0.14, theme.mouth || "#e8857d", theme.outline, inkW * 0.65);
      } else {
        ctx.beginPath();
        ctx.moveTo(faceX - R * 0.16, my);
        ctx.quadraticCurveTo(faceX - R * 0.08, my + R * 0.12, faceX, my);
        ctx.quadraticCurveTo(faceX + R * 0.08, my + R * 0.12, faceX + R * 0.16, my);
        ctx.stroke();
      }
    } else if (theme.species === "star_sprite") {
      const my = faceY + R * 0.22;
      ctx.strokeStyle = theme.outline;
      ctx.lineWidth = Math.max(1.5, inkW * 0.75);
      ctx.beginPath();
      ctx.moveTo(faceX - R * 0.12, my);
      ctx.quadraticCurveTo(faceX, my + (calling ? R * 0.2 : R * 0.1), faceX + R * 0.12, my);
      ctx.stroke();
    }
  } else if (sleeping || hasRider) {
    ctx.strokeStyle = theme.outline;
    ctx.lineWidth = Math.max(1.8, R * 0.09);
    for (const side of [-1, 1]) {
      const e = projectEye(side);
      if (e.vis <= 0.03) continue;
      const x1 = e.cx + side * (R * 0.88 - sepR) * e.k;
      const y1 = -H + 0.44 * H;
      const x2 = e.cx + side * (R * 0.11 - sepR) * e.k;
      const y2 = -H + 0.75 * H;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo((x1 + x2) * 0.5, (y1 + y2) * 0.5 - H * 0.03, x2, y2);
      ctx.stroke();
    }
  } else if (happy || blinking) {
    ctx.strokeStyle = happy ? theme.eye : theme.outline;
    ctx.lineWidth = Math.max(1.8, inkW * 0.95);
    for (const side of [-1, 1]) {
      const e = projectEye(side);
      if (e.vis <= 0.03) continue;
      const x1 = e.cx + side * (R * 0.8 - sepR) * e.k;
      const x2 = e.cx + side * (R * 0.13 - sepR) * e.k;
      const y1 = eyeY - R * 0.24;
      const y2 = eyeY + R * 0.03;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo((x1 + x2) * 0.5, (y1 + y2) * 0.5 - R * 0.075, x2, y2);
      ctx.stroke();
    }
  } else {
    for (const side of [-1, 1]) {
      const e = projectEye(side);
      if (e.vis <= 0.03) continue;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(e.cx, eyeY, e.rx, eyeRy, 0, 0, Math.PI * 2);
      ctx.fillStyle = theme.eye;
      ctx.fill();
      ctx.clip();

      if (dizzy) {
        drawSpiralEye(ctx, e.cx, eyeY, e.rx, eyeRy, theme.pupil, Math.max(1.5, R * 0.07), time);
      } else {
        const prx = e.rx * 0.64;
        const pry = eyeRy * 0.66;
        const px = e.cx + (e.rx - prx) * 0.92 * gazeX + sinY * (e.rx - prx) * 0.6;
        const py = eyeY + (eyeRy - pry) * 0.85 * gazeY + eyeRy * 0.03;
        fillEllipse(ctx, px, py, prx, pry, theme.pupil);
      }

      if (drowsy || grumpy) {
        ctx.fillStyle = theme.body;
        if (grumpy) {
          ctx.beginPath();
          ctx.moveTo(e.cx - e.rx - 2, eyeY - eyeRy - 2);
          ctx.lineTo(e.cx + e.rx + 2, eyeY - eyeRy - 2);
          ctx.lineTo(e.cx + e.rx + 2, eyeY - eyeRy * (side > 0 ? 0.45 : 0.05));
          ctx.lineTo(e.cx - e.rx - 2, eyeY - eyeRy * (side > 0 ? 0.05 : 0.45));
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.fillRect(e.cx - e.rx - 2, eyeY - eyeRy - 2, e.rx * 2 + 4, eyeRy * 0.9);
        }
      }
      ctx.restore();

      ctx.beginPath();
      ctx.ellipse(e.cx, eyeY, e.rx, eyeRy, 0, 0, Math.PI * 2);
      ctx.strokeStyle = theme.outline;
      ctx.lineWidth = inkW * 0.85;
      ctx.stroke();
    }
  }

  if (!isCuteDotSpecies && calling && cosY > 0.05) {
    const mx = sinY * R;
    const mw = R * 0.34 * cosY;
    const my = eyeY + eyeRy * 0.74;
    ctx.beginPath();
    ctx.moveTo(mx - mw * 0.5, my);
    ctx.lineTo(mx + mw * 0.5, my);
    ctx.lineTo(mx, my + R * 0.28);
    ctx.closePath();
    ctx.fillStyle = theme.mouth;
    ctx.fill();
    ctx.strokeStyle = theme.outline;
    ctx.lineWidth = inkW * 0.6;
    ctx.stroke();
  }
  ctx.restore();

  // 4. 外描边盖在裁切边缘最顶层
  ctx.strokeStyle = theme.outline;
  ctx.lineWidth = inkW;
  if (bodyPath) {
    ctx.stroke(bodyPath);
  } else {
    traceSuperEllipse(ctx, W, H);
    ctx.stroke();
  }

  // 5. 角色专属头顶小配件
  if (theme.topProp === "bow") {
    ctx.save();
    ctx.translate(W * 0.54, topY * 0.88);
    ctx.rotate(0.24);
    fillEllipse(ctx, -R * 0.17, 0, R * 0.2, R * 0.15, theme.accent, theme.outline, 1.5);
    fillEllipse(ctx, R * 0.17, 0, R * 0.2, R * 0.15, theme.accent, theme.outline, 1.5);
    fillEllipse(ctx, 0, 0, R * 0.11, R * 0.11, theme.accent, theme.outline, 1.5);
    ctx.restore();
  } else if (theme.topProp === "star_halo") {
    const bob = Math.sin(time * 4.4) * R * 0.08;
    drawFourPointStar(ctx, 0, topY - R * 0.28 + bob, R * 0.28, R * 0.1, theme.accent || "#fecc33", theme.outline, 1.4);
  } else if (theme.topProp === "honey_drop") {
    const hx = -W * 0.08;
    const hy = topY - R * 0.06;
    ctx.beginPath();
    ctx.moveTo(hx, hy - R * 0.24);
    ctx.quadraticCurveTo(hx + R * 0.16, hy - R * 0.02, hx, hy + R * 0.06);
    ctx.quadraticCurveTo(hx - R * 0.16, hy - R * 0.02, hx, hy - R * 0.24);
    ctx.closePath();
    ctx.fillStyle = theme.accent || "#ffd829";
    ctx.fill();
    ctx.strokeStyle = theme.outline;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  drawTierAndSweat(ctx, W, topY, tier, sweat, theme);
  ctx.restore();
}
