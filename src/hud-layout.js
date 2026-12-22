// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 桌面主窗口 HUD 与对话气泡防遮挡布局引擎（纯函数、零 DOM/WebGL 依赖）。
 *
 * 解决两类真实遮挡缺陷：
 * 1. 激励/对话气泡压住水豚噜噜等桌宠头顶（含橘子、长兔耳、皇冠、耳机等配饰）或被窗口顶部裁切；
 * 2. AI 实时速率（tok/s）与工具名横向挤压/遮挡 AI 对话状态提示正文。
 */

export const BASE_W = 560;
export const BASE_H = 520;
export const MIN_SCALE = 0.2;
export const MAX_SCALE = 2;

/**
 * 桌面主窗口在 560x520 3D 宠物舞台上方预留的透明安全留白（逻辑像素）。
 * 窗口透明且命中区外完全鼠标穿透，因此不会增加任何视觉占用，却可确保所有缩放档位下
 * AI 状态条与多行气泡都能严格悬浮在桌宠头顶配饰之上且不被顶边裁切。
 */
export const HUD_HEADROOM = 116;

export const TOP_EDGE_PAD = 6;
export const BUBBLE_TAIL_GAP = 12; // 6px 气泡尖角 + 6px 呼吸间距
export const AI_BAR_PET_GAP = 12;
export const HUD_STACK_GAP = 7;

/**
 * 各内置/自创 3D 角色在 560x520 舞台内最高可见像素（含橘子/长耳/帽兜）的保守顶边比例。
 * 数值取自实际 WebGL Alpha 轮廓扫描并预留微小安全余量。
 */
export const SKIN_TOP_RATIO = Object.freeze({
  capybara: 0.242,   // 实测 130/520 = 0.250（含头顶橘子与绿叶）
  usagi: 0.172,      // 实测 94/520 = 0.181（高竖兔耳）
  cat: 0.055,        // 实测 30/520 = 0.058（小黑高耳轮廓）
  xiaohei2d: 0.225,  // 2D 精绘小黑猫（560x520 舞台贴底站位）
  hellokitty: 0.272, // 实测 147/520 = 0.283（蝴蝶结与耳尖）
  rilakkuma: 0.278,  // 实测 150/520 = 0.288（圆熊耳）
  dimo: 0.278,       // 实测 151/520 = 0.290（耳朵与头顶）
  naiwa: 0.208,    // 实测 112/520 = 0.215（圣诞红绒帽帽尖）
  custom: 0.170,     // 3D 工坊自创角色（高耳/帽子）
});

/**
 * 在 live.headPoint() 之上叠加的基准像素留白（按 520px 舞台比例缩放），
 * 用于让动态弹跳/欢呼时的气泡跟随头顶抬升而不压到耳朵或头饰。
 */
export const SKIN_HEADPOINT_CLEARANCE = Object.freeze({
  capybara: 14,
  usagi: 54,
  cat: 62,
  xiaohei2d: 26,
  hellokitty: 24,
  rilakkuma: 22,
  dimo: 30,
  naiwa: 18,
  custom: 42,
});

const ACCESSORY_EXTRA_BASE_PX = Object.freeze({
  crown: 34,
  halo: 36,
  headphones: 22,
  visor: 4,
  none: 0,
});

function clampNum(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

export function clampScale(scale) {
  const n = Number(scale);
  if (!Number.isFinite(n)) return 1;
  return clampNum(n, MIN_SCALE, MAX_SCALE);
}

export function windowSizeForScale(scale) {
  const s = clampScale(scale);
  return {
    width: Math.round(BASE_W * s),
    height: Math.round(BASE_H * s) + HUD_HEADROOM,
  };
}

/**
 * 将窗口视口拆分为：底部居中锚定的 560:520 宠物舞台 + 顶部透明 HUD 留白。
 * 当视口本身就是 560:520（如 OBS 浏览器源或普通 1:1 预览）时 offY === 0，完全向后兼容；
 * 当传入 `requestedScale` 时（例如 Windows 最小窗口宽度限制把 HWND 夹在 ~224px 时），
 * 舞台仍按 `min(fitScale, requestedScale)` 精确缩小至 20% 并底部居中，外围透明区域保持鼠标穿透。
 */
export function computeStageLayout(viewportW, viewportH, requestedScale = null) {
  const w = Math.max(1, Number(viewportW) || BASE_W);
  const h = Math.max(1, Number(viewportH) || BASE_H);
  const fitScale = Math.min(w / BASE_W, h / BASE_H);
  const req = Number(requestedScale);
  const capped = Number.isFinite(req) && req > 0 ? Math.min(fitScale, clampScale(req)) : fitScale;
  const scale = Math.max(MIN_SCALE, capped);
  const stageW = BASE_W * scale;
  const stageH = BASE_H * scale;
  const offX = (w - stageW) / 2;
  const offY = Math.max(0, h - stageH);
  return { scale, stageW, stageH, offX, offY };
}

/**
 * 计算桌宠头顶（含橘子、长耳、皇冠、耳机、光环、DIY 头饰及跳跃动画）的安全上限 Y 坐标（视口像素）。
 * 任何气泡或 AI 浮层的底边必须严格位于该值之上。
 */
export function computePetSafeTopY({
  skinId = "capybara",
  accessory = "none",
  customHeadwear = "none",
  stageOffY = 0,
  stageH = BASE_H,
  stageScale = 1,
  headPointY = null,
} = {}) {
  const id = String(skinId || "capybara").toLowerCase();
  const topRatio = SKIN_TOP_RATIO[id] ?? SKIN_TOP_RATIO.capybara;
  const headClearance = SKIN_HEADPOINT_CLEARANCE[id] ?? SKIN_HEADPOINT_CLEARANCE.capybara;
  const accKey = String(accessory || "none").toLowerCase();
  let extraBase = ACCESSORY_EXTRA_BASE_PX[accKey] || 0;
  if (id === "custom" && customHeadwear && String(customHeadwear).toLowerCase() !== "none") {
    extraBase = Math.max(extraBase, 34);
  }
  const extraPx = extraBase * stageScale;
  const staticTop = stageOffY + stageH * topRatio - extraPx;
  const dynamicTop = Number.isFinite(headPointY)
    ? headPointY - headClearance * stageScale - extraPx
    : staticTop;
  return Math.max(TOP_EDGE_PAD + 24, Math.min(staticTop, dynamicTop));
}

/**
 * 计算静止稳态的 HUD 锚点（桌面主窗口 AI 状态条与气泡共享）。
 *
 * 严格仅依赖静态角色物种高度比例、配饰、用户缩放档位、舞台尺寸与贴边模式，
 * 绝不追踪每帧呼吸、打字弹跳、手臂摆动或待机微晃的 3D 实时头顶坐标，
 * 彻底消除气泡跟随桌宠上下抖动、反复重排的问题。
 */
export function computeSteadyHudAnchor({
  skinId = "capybara",
  accessory = "none",
  customHeadwear = "none",
  stageOffX = 0,
  stageOffY = 0,
  stageW = BASE_W,
  stageH = BASE_H,
  stageScale = 1,
  peekSide = null,
  peekPopped = false,
  viewportW = BASE_W,
} = {}) {
  const safePetTopY = computePetSafeTopY({
    skinId,
    accessory,
    customHeadwear,
    stageOffY,
    stageH,
    stageScale,
    headPointY: null,
  });
  const vw = Math.max(120, Number(viewportW) || BASE_W);
  const sw = Math.max(1, Number(stageW) || BASE_W);
  const ox = Number.isFinite(stageOffX) ? stageOffX : (vw - sw) * 0.5;
  const peekHidden = (peekSide === "left" || peekSide === "right") && !peekPopped;
  let anchorX = ox + sw * 0.5;
  if (peekHidden && peekSide === "left") {
    anchorX = clampNum(ox + sw * 0.24, 24, vw - 24);
  } else if (peekHidden && peekSide === "right") {
    anchorX = clampNum(ox + sw * 0.76, 24, vw - 24);
  }
  return {
    anchorX: Math.round(anchorX * 10) / 10,
    safePetTopY: Math.round(safePetTopY * 10) / 10,
  };
}

/**
 * 统一求解顶部 AI 状态条与对话气泡的垂直排版：
 * - 气泡底边严格锚定在桌宠安全顶线之上并向上生长，绝不压住桌宠本体；
 * - AI 条与气泡同时出现时，AI 条平滑上移至气泡上方，两者零重叠；
 * - 仅在无顶部留白的极端矮视口（如极小 OBS 画面）下若两者物理总高度超过可用空间，
 *   临时淡出 AI 条并约束气泡最大高度，确保双方互不重叠且永不遮挡桌宠。
 */
export function computeHudVerticalLayout({
  viewportH = BASE_H + HUD_HEADROOM,
  safePetTopY = 180,
  bubbleVisible = false,
  bubbleH = 0,
  aiBarVisible = false,
  aiBarH = 0,
  topEdge = TOP_EDGE_PAD,
} = {}) {
  const petBubbleLimit = Math.min(viewportH - 24, safePetTopY - BUBBLE_TAIL_GAP);
  const petAiLimit = Math.min(viewportH - 24, safePetTopY - AI_BAR_PET_GAP);
  const requestedEdge = Number.isFinite(Number(topEdge)) ? Number(topEdge) : TOP_EDGE_PAD;
  const edge = Math.max(TOP_EDGE_PAD, Math.min(requestedEdge, Math.max(TOP_EDGE_PAD, petBubbleLimit - 28)));
  const maxBubbleBottom = Math.max(
    TOP_EDGE_PAD + 24,
    petBubbleLimit,
  );
  const maxAiBottom = Math.max(
    TOP_EDGE_PAD + 24,
    petAiLimit,
  );

  let bubbleTop = edge;
  let bubbleMaxHeight = null;
  let aiBarTop = edge;
  let aiBarSuppressed = false;

  const bh = Math.max(0, Number(bubbleH) || 0);
  const ah = Math.max(0, Number(aiBarH) || 0);

  if (bubbleVisible && !aiBarVisible) {
    const avail = Math.max(28, maxBubbleBottom - edge);
    const effBh = Math.min(bh || 36, avail);
    bubbleMaxHeight = avail;
    bubbleTop = Math.max(edge, maxBubbleBottom - effBh);
  } else if (!bubbleVisible && aiBarVisible) {
    aiBarTop = Math.max(edge, maxAiBottom - (ah || 26));
  } else if (bubbleVisible && aiBarVisible) {
    const avail = Math.max(28, maxBubbleBottom - edge);
    const effAh = ah || 26;
    const effBh = bh || 36;
    if (effAh + HUD_STACK_GAP + effBh <= avail) {
      bubbleTop = maxBubbleBottom - effBh;
      aiBarTop = Math.max(edge, bubbleTop - HUD_STACK_GAP - effAh);
      bubbleMaxHeight = Math.max(36, maxBubbleBottom - (edge + effAh + HUD_STACK_GAP));
    } else if (avail - effAh - HUD_STACK_GAP >= 34) {
      aiBarTop = edge;
      bubbleTop = edge + effAh + HUD_STACK_GAP;
      bubbleMaxHeight = Math.max(34, maxBubbleBottom - bubbleTop);
    } else {
      // 极端无留白矮视口兜底：气泡优先，避免压到桌宠或与 AI 条重叠
      aiBarSuppressed = true;
      aiBarTop = edge;
      bubbleMaxHeight = avail;
      const clampedBh = Math.min(effBh, avail);
      bubbleTop = Math.max(edge, maxBubbleBottom - clampedBh);
    }
  }

  return {
    bubbleTop: Math.round(bubbleTop * 10) / 10,
    bubbleMaxHeight: bubbleMaxHeight != null ? Math.floor(bubbleMaxHeight) : null,
    aiBarTop: Math.round(aiBarTop * 10) / 10,
    aiBarSuppressed,
  };
}

/**
 * Pin a reminder to `top` and keep its bottom at least `gap` pixels above the pet.
 * Tall copy shrinks to the free band instead of crossing the pet.
 */
export function placeReminderAbovePet({
  safePetTopY = 180,
  reminderH = 32,
  top = TOP_EDGE_PAD,
  gap = 4,
} = {}) {
  const origin = Number.isFinite(Number(top)) ? Number(top) : TOP_EDGE_PAD;
  const limit = Number(safePetTopY) - gap;
  const maxHeight = Math.max(0, Math.floor(limit - origin));
  const natural = Math.max(0, Number(reminderH) || 0);
  const height = Math.min(natural, maxHeight);
  const bottom = origin + height;
  return {
    top: origin,
    height,
    maxHeight,
    bottom,
    fits: natural <= maxHeight + 0.01,
    clearsPet: bottom <= Number(safePetTopY) - gap + 0.01,
  };
}

/**
 * 计算气泡水平居中坐标与底部指向箭头的精确偏移，保证气泡贴边时不越界且尖角始终指向宠物头顶。
 */
export function computeBubbleHorizontalLayout({ viewportW = BASE_W, bubbleW = 160, headX = BASE_W * 0.5 } = {}) {
  const vw = Math.max(120, Number(viewportW) || BASE_W);
  const bw = Math.min(vw - 12, Math.max(40, Number(bubbleW) || 160));
  const pad = vw <= 300 ? 6 : 8;
  const minCenter = bw * 0.5 + pad;
  const maxCenter = Math.max(minCenter, vw - bw * 0.5 - pad);
  const left = clampNum(headX, minCenter, maxCenter);
  const bubbleLeftEdge = left - bw * 0.5;
  const tailMargin = Math.min(18, bw * 0.25);
  const tailX = clampNum(headX - bubbleLeftEdge, tailMargin, Math.max(tailMargin, bw - tailMargin));
  return {
    left: Math.round(left * 10) / 10,
    tailX: Math.round(tailX * 10) / 10,
  };
}

/**
 * 格式化输出吞吐速率（tok/s），在个位到三位小数（如 128.5）及千级（1.2K）间保持稳定易读。
 */
export function formatRateNum(tps) {
  const n = Math.max(0, Number(tps) || 0);
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return n.toFixed(1);
}

/**
 * 决策单个 AI 胶囊的布局模式：
 * - 只要显示速率芯片（tok/s / 测速中），一律采用双行卡片布局（顶行：工具名 + 速率芯片；底行：100% 满宽对话提示），
 *   彻底杜绝速率挤压或遮挡 AI 对话内容；
 * - 未显示速率时，若窗口较窄、多任务并行或提示文案较长，也自动切双行保证阅读空间；
 * - 仅在无速率 + 宽视口 + 极短状态（如隐私模式「运行中…」）时保留极简单行胶囊。
 */
export function computeAiPillLayoutMode({
  viewportW = BASE_W,
  hasRate = false,
  detailText = "",
  multiCount = 1,
} = {}) {
  const text = String(detailText || "").trim();
  const isMulti = Number(multiCount) > 1;
  const stacked =
    Boolean(hasRate) ||
    viewportW <= 340 ||
    isMulti ||
    text.length > 14;
  return {
    stacked,
    maxDetailLines: isMulti ? 1 : 2,
  };
}
