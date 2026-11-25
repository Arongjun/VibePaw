/**
 * paws.js — 爪子运动状态机（参考小只/KuroCat 的实现移植到 2D）
 * 局部坐标：原点在身体底部中心，+y 向下。
 *
 * 状态：
 *  rest  搭在键盘上沿（待机）
 *  key   正在打某个键（strike：先抬爪再加速砸落）
 *  hover 刚打完字，爪悬在键盘上方微蜷
 *  curl  长时间没输入，爪蜷回胸前
 *  mouse 搭在鼠标上（跟随真实鼠标动作）
 */
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;

// 参考小只：抬 30ms → 砸落 46ms（比我们的 35/55 更脆）
const RISE = 0.03, FALL = 0.046;
export const STRIKE = RISE + FALL;

export function makePaw(side) {
  return {
    side,                          // -1 画面左爪, +1 画面右爪
    pos: { x: side * 62, y: -26 },
    from: { x: side * 62, y: -26 },
    to: { x: side * 62, y: -26 },
    tapAt: -9,
    landed: true,
    held: 0,
    mode: "rest",
    squash: 0,
    key: null,
    smears: [],                    // 快速改目标时的残影帧
  };
}

/** 目标点（各静止状态），全部在宠物局部坐标系 */
export function pawGoal(mode, paw, cfg) {
  const s = paw.side;
  switch (mode) {
    case "hover": return { x: s * cfg.hoverX, y: cfg.hoverY };
    case "curl":  return { x: s * cfg.curlX,  y: cfg.curlY };
    case "mouse": return { x: cfg.mouseX, y: cfg.mouseY };
    case "rest":
    default:      return { x: s * cfg.restX, y: cfg.restY };
  }
}

/** 击打一个键：x,y 为宠物局部坐标；key 可为 null（隐私模式盲拍） */
export function strike(paw, x, y, key, t) {
  // KuroCat：还在空中时又改目标且距离较远 → 留一帧残影（运动模糊）
  const d = Math.hypot(x - paw.pos.x, y - paw.pos.y);
  if (paw.mode === "key" && d > 24) {
    paw.smears.push({ x: paw.pos.x, y: paw.pos.y, alpha: 0.3 });
    if (paw.smears.length > 3) paw.smears.shift();
  }
  paw.from = { ...paw.pos };
  paw.to = { x, y };
  paw.tapAt = paw.mode === "curl" ? t - RISE : t;
  paw.landed = false;
  paw.pending = key ?? null;
  paw.mode = "key";
  paw.held = 1;
}

/** 松开某只爪上的键 */
export function release(paw) {
  paw.held = 0;
  paw.key = null;
}

const ease = (dt, k) => 1 - Math.exp(-dt * k);
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

/**
 * 每帧推进一只爪。
 * cfg: { restX,restY,hoverX,hoverY,curlX,curlY,mouseX,mouseY, onLand(paw,key) }
 * ctx:  { typing, mousing, calm, mousePaw, mouseOff:{x,y}, mouseDown, energy, dt }
 */
export function updatePaw(paw, cfg, ctx, t) {
  const { dt, mousing } = ctx;
  const since = t - paw.tapAt;

  if (paw.mode === "key" && since < STRIKE) {
    // 参考小只的精确曲线：x/z 60ms 三次缓动滑向键位；
    // y 先用 RISE 抬到高点（至少高于目标 30px），再用 FALL 二次方加速砸落 + 2px 过冲
    const k = easeOutCubic(Math.min(1, since / 0.06));
    paw.pos.x = mix(paw.from.x, paw.to.x, k);
    paw.pos.y = mix(paw.from.y, paw.to.y, k);
    const lift = Math.min(paw.from.y, paw.to.y) - 30;
    paw.pos.y = since < RISE
      ? mix(paw.from.y, lift, since / RISE)
      : mix(lift, paw.to.y + 2.5, Math.pow(Math.min(1, (since - RISE) / FALL), 2));
  } else {
    if (paw.mode === "key" && !paw.landed) {
      paw.landed = true;
      paw.squash = 1;
      cfg.onLand?.(paw, paw.pending);
      paw.pending = null;
    }
    // 决定当前该有的目标
    let goal;
    if (ctx.mousing && ctx.mousePaw === paw.side) {
      // 真鼠标一动，优先松键去搭鼠标
      paw.held = 0;
      paw.key = null;
      paw.mode = "mouse";
      goal = {
        x: cfg.mouseX + (ctx.mouseOff?.x || 0),
        y: cfg.mouseY + (ctx.mouseOff?.y || 0) + (ctx.mouseDown ? 3 : 0),
      };
    } else if (paw.held) {
      goal = paw.to;                       // 按住键期间爪子钉在键上
    } else if (ctx.typing) {
      paw.mode = "hover";
      goal = pawGoal("hover", paw, cfg);
      goal.y += Math.sin(t * 3.4 + (paw.side < 0 ? 0 : 1.7)) * 1.2;
    } else if (ctx.calm) {
      paw.mode = "curl";
      goal = pawGoal("curl", paw, cfg);
      goal.y += Math.sin(t * 5 + (paw.side < 0 ? 0 : Math.PI)) * (0.8 + ctx.energy * 1.4);
    } else {
      paw.mode = "rest";
      goal = pawGoal("rest", paw, cfg);
      goal.y += Math.sin(t * 2.2 + (paw.side < 0 ? 0 : 1.9)) * 0.9;
    }
    // 参考 KuroCat：指数跟随，poke>mouse>rest 的速率递减，无弹簧过冲
    const rate = paw.mode === "mouse" ? 26 : paw.mode === "hover" ? 20 : 11;
    const k = ease(dt, rate);
    paw.pos.x = mix(paw.pos.x, goal.x, k);
    paw.pos.y = mix(paw.pos.y, goal.y, k);
  }
  paw.squash *= Math.exp(-dt * 8.5);
  // 残影衰减
  for (const s of paw.smears) s.alpha -= dt * 3.8;
  paw.smears = paw.smears.filter((s) => s.alpha > 0.02);
  return paw;
}
