/**
 * desk.js — 桌面场景：透视键盘 + 鼠标。
 * 视角：正前方略俯视。键帽字符朝向宠物（倒置）。
 */

const UNITS = 13;

const ROWS = [
  [
    ["esc", 1], ["1", 1], ["2", 1], ["3", 1], ["4", 1], ["5", 1], ["6", 1],
    ["7", 1], ["8", 1], ["9", 1], ["0", 1], ["⌫", 2],
  ],
  [
    ["⇥", 1.5], ["q", 1], ["w", 1], ["e", 1], ["r", 1], ["t", 1], ["y", 1],
    ["u", 1], ["i", 1], ["o", 1], ["p", 1], ["\\", 1.5],
  ],
  [
    ["⇪", 2], ["a", 1], ["s", 1], ["d", 1], ["f", 1], ["g", 1], ["h", 1],
    ["j", 1], ["k", 1], ["l", 1], ["⏎", 2],
  ],
  [
    ["⇧", 2.5], ["z", 1], ["x", 1], ["c", 1], ["v", 1], ["b", 1], ["n", 1],
    ["m", 1], [",", 1], [".", 1], ["/", 1], ["⇧", 0.5],
  ],
  [
    ["⌃", 1.5], ["⌥", 1.5], ["⌘", 1.5], ["space", 5.5],
    ["←", 1], ["↑", 1], ["→", 1],
  ],
];

/** 事件 label → 画出来的键帽 label */
const MOD_KEY = {
  tab: "⇥", caps: "⇪", del: "⌫", ret: "⏎",
  shift: "⇧", ctrl: "⌃", alt: "⌥", cmd: "⌘",
};

/** 找画出来的键位（含修饰键映射） */
export function findKey(label) {
  if (!label) return null;
  const want = MOD_KEY[label] || label;
  return buildKeyboard().find((k) => k.label === want) || null;
}

export const KB = {
  cx: 250,
  top: 402,
  bottom: 460,
  cy: 431,
  tilt: 0,
  width: 336,
  rows: 5,
  topScale: 0.86,
};

/** 把画布切换到键盘坐标系（含倾斜） */
export function withKeyboardTilt(ctx, fn) {
  ctx.save();
  ctx.translate(KB.cx, KB.cy);
  ctx.rotate(KB.tilt);
  ctx.translate(-KB.cx, -KB.cy);
  fn();
  ctx.restore();
}

export function buildKeyboard() {
  const keys = [];
  // 平躺透视：远处(靠猫,屏幕上沿)行更矮更窄，近处(下沿)行更高更宽
  const hf = (i) => 0.68 + 0.52 * (i / (KB.rows - 1)); // screenRow 0→0.68, 4→1.2
  const depth = KB.bottom - KB.top;
  const hSum = (() => { let s = 0; for (let i = 0; i < KB.rows; i++) s += hf(i); return s; })();
  const rowTop = [];
  { let y = KB.top; for (let i = 0; i < KB.rows; i++) { rowTop[i] = y; y += depth * hf(i) / hSum; } }

  ROWS.forEach((row, r) => {
    // 键盘朝向猫：逻辑第 0 行(esc/数字)画在最靠近观众的下沿，
    // 逻辑最后一行(空格)画在最靠近猫的上沿 —— 爪息位正好搭在空格上。
    const screenRow = KB.rows - 1 - r;
    const t = screenRow / (KB.rows - 1);
    const scale = KB.topScale + (1 - KB.topScale) * t;
    const rowW = KB.width * scale;
    const unitW = rowW / UNITS;
    const y = rowTop[screenRow];
    const h = depth * hf(screenRow) / hSum;
    // 列左右镜像：主人左手区的键出现在画面右侧（猫的左爪）
    let x = KB.cx + rowW / 2;
    for (const [label, u] of row) {
      const w = unitW * u;
      x -= w;
      keys.push({ label, x, y, w, h, r, scale, unitW, cx: x + w / 2 });
    }
  });
  return keys;
}

export const KEY_INDEX = (() => {
  const map = new Map();
  for (const k of buildKeyboard()) {
    const key = k.label.length === 1 ? k.label.toLowerCase() : k.label;
    map.set(k, key);
  }
  return map;
})();

/** 宠物按键时的键位（给动画用）：返回指定键的中心点 */
export function keyCenter(label) {
  const keys = buildKeyboard();
  const hit = keys.find((k) => k.label === label);
  if (!hit) return null;
  return { x: hit.cx, y: hit.y + hit.h * 0.7 };
}

/* ---------------- 绘制 ---------------- */

function keycap(ctx, k, pressed, accent, dim) {
  const { x, y, w, h } = k;
  const lift = pressed ? 1.6 : 0;
  const capH = h * 0.68;
  // 画成接近方形的小键粒；宽键（空格）按格宽收缩
  const wide = k.label === "space";
  const dw = wide ? Math.min(w * 0.8, 92) : Math.min(w * 0.7, capH * 1.3);
  const dx = x + (w - dw) / 2;
  const dy = y + (h - capH) / 2;
  const r = Math.min(3, dw * 0.26, capH * 0.3);

  // 键帽底（阴影厚度）
  ctx.beginPath();
  ctx.roundRect(dx, dy + 1.4 + lift, dw, capH, r);
  ctx.fillStyle = "rgba(30,40,66,0.35)";
  ctx.fill();

  // 顶面
  const top = dy - 1 + lift;
  const accentKey = k.label === "esc" || k.label === "⏎";
  const g = ctx.createLinearGradient(dx, top, dx, top + capH);
  if (pressed) {
    g.addColorStop(0, accent.soft);
    g.addColorStop(1, accent.main);
  } else if (accentKey) {
    g.addColorStop(0, "#FFD9A0");
    g.addColorStop(1, "#F2B25C");
  } else {
    g.addColorStop(0, "#FFFFFF");
    g.addColorStop(0.6, dim ? "#EDEFF5" : "#F5F6FA");
    g.addColorStop(1, dim ? "#D9DDE8" : "#E4E6EE");
  }
  ctx.beginPath();
  ctx.roundRect(dx, top, dw, capH, r);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = pressed ? accent.line : accentKey ? "rgba(196,138,60,0.55)" : "rgba(110,124,158,0.35)";
  ctx.lineWidth = 0.9;
  ctx.stroke();
}

export function drawKeyboard(ctx, state, accent) {
  const keys = buildKeyboard();
  const bounce = (state.kbBounce || 0) * 1.6;

  // 键盘底座——梯形小板子（上窄下宽，平躺透视）
  const bwB = KB.width + 22;
  const bwT = KB.width * KB.topScale + 22;
  const byTop = KB.top - 8 + bounce;
  const byBot = KB.bottom + 8 + bounce;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(KB.cx - bwT / 2 + 10, byTop);
  ctx.lineTo(KB.cx + bwT / 2 - 10, byTop);
  ctx.quadraticCurveTo(KB.cx + bwT / 2, byTop, KB.cx + bwT / 2, byTop + 10);
  ctx.lineTo(KB.cx + bwB / 2, byBot - 12);
  ctx.quadraticCurveTo(KB.cx + bwB / 2, byBot, KB.cx + bwB / 2 - 12, byBot);
  ctx.lineTo(KB.cx - bwB / 2 + 12, byBot);
  ctx.quadraticCurveTo(KB.cx - bwB / 2, byBot, KB.cx - bwB / 2, byBot - 12);
  ctx.lineTo(KB.cx - bwT / 2, byTop + 10);
  ctx.quadraticCurveTo(KB.cx - bwT / 2, byTop, KB.cx - bwT / 2 + 10, byTop);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, byTop, 0, byBot);
  g.addColorStop(0, "#5A6884");
  g.addColorStop(0.5, "#48546E");
  g.addColorStop(1, "#37415A");
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = "rgba(30,40,64,0.6)";
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // 顶部亮边（沿梯形上沿）
  ctx.beginPath();
  ctx.moveTo(KB.cx - bwT / 2 + 12, byTop + 3);
  ctx.lineTo(KB.cx + bwT / 2 - 12, byTop + 3);
  ctx.quadraticCurveTo(KB.cx + bwT / 2 - 4, byTop + 4, KB.cx + bwT / 2 - 4, byTop + 12);
  ctx.lineTo(KB.cx - bwT / 2 + 4, byTop + 12);
  ctx.quadraticCurveTo(KB.cx - bwT / 2 + 4, byTop + 4, KB.cx - bwT / 2 + 12, byTop + 3);
  ctx.closePath();
  ctx.fillStyle = "rgba(255,255,255,0.10)";
  ctx.fill();
  ctx.restore();

  // 键帽
  for (const k of keys) {
    const pressed = state.pressed.has(k.label);
    keycap(ctx, { ...k, y: k.y + bounce }, pressed, accent, false);
  }
}

/* ---------------- 鼠标 ---------------- */
export const MOUSE = { cx: 466, cy: 428, w: 40, h: 62 };

export function drawMouse(ctx, state, accent) {
  const wig = state.mouseOff || { x: 0, y: 0 };
  const { cx: cx0, cy: cy0, w, h } = MOUSE;
  const cx = cx0 + wig.x, cy = cy0 + wig.y;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.13 + wig.x * 0.006);
  ctx.translate(-cx, -cy);
  const left = cx - w / 2, top = cy - h / 2;

  // 主体
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, top + 2);
  ctx.bezierCurveTo(cx + w * 0.54, top + 2, cx + w * 0.52, cy + h * 0.1, cx + w * 0.34, cy + h * 0.4);
  ctx.bezierCurveTo(cx + w * 0.2, cy + h * 0.56, cx - w * 0.2, cy + h * 0.56, cx - w * 0.34, cy + h * 0.4);
  ctx.bezierCurveTo(cx - w * 0.52, cy + h * 0.1, cx - w * 0.54, top + 2, cx, top + 2);
  ctx.closePath();
  const g = ctx.createLinearGradient(left, top, left + w * 0.8, top + h);
  g.addColorStop(0, "#FFFFFF");
  g.addColorStop(0.55, "#F4F3F8");
  g.addColorStop(1, "#D5D9E6");
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = "rgba(100,114,148,0.55)";
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();

  // 分割线
  ctx.beginPath();
  ctx.moveTo(cx, top + 3);
  ctx.lineTo(cx, cy + h * 0.08);
  ctx.strokeStyle = "rgba(140,156,184,0.5)";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 左右键高亮
  if (state.mouseLeft || state.mouseRight) {
    ctx.save();
    ctx.beginPath();
    if (state.mouseLeft) {
      ctx.moveTo(cx, top + 3);
      ctx.bezierCurveTo(cx - w * 0.5, top + 4, cx - w * 0.5, cy, cx - w * 0.3, cy + h * 0.12);
      ctx.lineTo(cx - 1, cy + h * 0.1);
      ctx.lineTo(cx - 1, top + 4);
    } else {
      ctx.moveTo(cx, top + 3);
      ctx.bezierCurveTo(cx + w * 0.5, top + 4, cx + w * 0.5, cy, cx + w * 0.3, cy + h * 0.12);
      ctx.lineTo(cx + 1, cy + h * 0.1);
      ctx.lineTo(cx + 1, top + 4);
    }
    ctx.closePath();
    ctx.fillStyle = accent.soft;
    ctx.globalAlpha = 0.85;
    ctx.fill();
    ctx.restore();
  }

  // 滚轮
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(cx - 3.2, top + 14, 6.4, 15, 3.2);
  ctx.fillStyle = "rgba(150,166,192,0.75)";
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(cx - 2.2, top + 15, 4.4, 6, 2.2);
  ctx.fillStyle = "rgba(108,126,156,0.85)";
  ctx.fill();
  ctx.restore();
  ctx.restore();
}

/** 键帽气泡 */
export function drawBubbles(ctx, bubbles, accent) {
  for (const b of bubbles) {
    const a = 1 - b.t;
    const y = b.y - 34 - b.t * 40;
    const s = 1 + Math.sin(Math.min(1, b.t * 3) * Math.PI) * 0.05;
    ctx.save();
    ctx.globalAlpha = Math.max(0, a) * 0.96;
    ctx.translate(b.x, y);
    ctx.scale(s, s);
    const w = 24;
    const h = 22;
    // 立体键帽
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2 + 2.6, w, h, 5.5);
    ctx.fillStyle = "rgba(146,164,192,0.6)";
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, 5.5);
    const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    g.addColorStop(0, "#FFFFFF");
    g.addColorStop(1, "#EAF1FB");
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = accent.line;
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.font = "700 10px -apple-system, Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#54657F";
    ctx.fillText(b.label.length === 1 ? b.label.toUpperCase() : b.label, 0, 0.5);
    ctx.restore();
  }
}

/** 键盘投在桌面上的阴影 */
export function drawDeskShadow(ctx) {
  ctx.save();
  const g = ctx.createRadialGradient(KB.cx, KB.bottom + 10, 20, KB.cx, KB.bottom + 10, 260);
  g.addColorStop(0, "rgba(40,58,92,0.16)");
  g.addColorStop(0.6, "rgba(40,58,92,0.07)");
  g.addColorStop(1, "rgba(40,58,92,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(KB.cx, KB.bottom + 8, 250, 38, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
