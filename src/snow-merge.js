// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw
// Original desktop snowball puzzle. No listeners, clocks, storage or native calls.
export const SNOW_MERGE = Object.freeze({
  width: 292, height: 324, floor: 311, dropY: 68, launcherTop: 53,
  launcherBottom: 87, dangerY: 120, overflowSeconds: 0.85, limit: 32,
  h: 1 / 60, maxSteps: 6, dropInterval: 0.43, levels: 8,
});
const C = SNOW_MERGE;
const RADII = Object.freeze([10, 14, 18, 24, 30, 36, 44, 52]);
const POINTS = Object.freeze([0, 10, 25, 45, 70, 105, 150, 210]);
const COLORS = ["#e5f8ff", "#c4e7f7", "#bee4ef", "#b3d4ff", "#bdd8e5", "#d4cefa", "#dfd8ec", "#ece5c9"];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const finite = Number.isFinite;
const inside = (x, y, r) => finite(x) && finite(y) && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const wellFormedRect = r => r && [r.x, r.y, r.w, r.h].every(finite) && r.w > 0 && r.h > 0;

export function snowGameScreenUsable(e) {
  return !!e?.config?.enabled && finite(e.screenW) && finite(e.screenH) &&
    !e.fullscreenActive && !e.renderingPaused && !e.festival?.hidden && !e.festival?.incomplete &&
    !!e._geometry && Array.isArray(e.rects) && Array.isArray(e._geometry.interactionExclusions);
}

export function snowGameSiteClear(e, box) {
  const left = Math.max(0, e.snowBounds?.left ?? 0);
  const right = Math.min(e.screenW, e.snowBounds?.right ?? e.screenW);
  const top = Math.max(0, e.workAreaTop ?? 0);
  if (!wellFormedRect(box) || box.x < left + 10 || box.x + box.w > right - 10 ||
      box.y < top + 10 || box.y + box.h > e.screenH - 10) return false;
  if (e.shelfMask && (!wellFormedRect(e.shelfMask) || overlaps(box, e.shelfMask))) return false;
  for (const list of [e.rects, e._geometry.interactionExclusions]) {
    if (list.length > 80 || list.some(r => !wellFormedRect(r) || overlaps(box, r))) return false;
  }
  return true;
}

export function findSnowMergeBoard(engine) {
  if (!snowGameScreenUsable(engine)) return null;
  const left = Math.max(0, engine.snowBounds?.left ?? 0);
  const right = Math.min(engine.screenW, engine.snowBounds?.right ?? engine.screenW);
  const usable = right - left - C.width - 32;
  if (usable < 0) return null;
  const bottom = Math.min(engine.screenH, engine.ground?.topY ?? engine.screenH);
  const shelfY = engine.shelfMask?.y;
  const preferredBottom = finite(shelfY) && shelfY >= bottom - 180 ? Math.min(bottom, shelfY) : bottom;
  for (const floor of [preferredBottom - 16, preferredBottom - 94]) {
    for (const a of [0.5, 0.22, 0.78, 0, 1]) {
      const box = { x: Math.round(left + 16 + usable * a), y: Math.round(floor - C.height), w: C.width, h: C.height };
      if (snowGameSiteClear(engine, box)) return Object.freeze(box);
    }
  }
  return null;
}

export function createSnowMergeRound(box, seed = 0x518acd2f) {
  if (!wellFormedRect(box) || box.w !== C.width || box.h !== C.height) throw new TypeError("invalid snow merge board");
  return {
    box, seed: seed >>> 0 || 1, balls: [], best: 0, score: 0, next: 0, drops: 0, nextId: 1,
    aim: C.width / 2, cooldown: 0, danger: 0, carry: 0, paused: false, ended: false,
    lastMerge: null, pairChecks: 0, steps: 0, reduced: false,
  };
}

function makeBall(g, level, x, y, vx = 0, vy = 0, age = 0) {
  return { id: g.nextId++, level, r: RADII[level], x, y, vx, vy, age };
}

function constrain(b) {
  const left = b.r + 6, right = C.width - b.r - 6;
  if (b.x < left) { b.x = left; if (b.vx < 0) b.vx *= -0.18; }
  if (b.x > right) { b.x = right; if (b.vx > 0) b.vx *= -0.18; }
  if (b.y < b.r + 20) { b.y = b.r + 20; if (b.vy < 0) b.vy = 0; }
  if (b.y > C.floor - b.r) {
    b.y = C.floor - b.r;
    if (b.vy > 0) b.vy = b.vy > 80 ? -b.vy * 0.13 : 0;
    b.vx *= 0.78;
    if (Math.abs(b.vx) < 0.6) b.vx = 0;
  }
}

function integrate(b) {
  b.age += C.h;
  b.vx *= 0.991;
  b.vy = clamp(b.vy + 825 * C.h, -320, 485);
  b.x += b.vx * C.h;
  b.y += b.vy * C.h;
  constrain(b);
}

function nextSpawn(g) {
  if (g.drops < 2) return 0; // the first merge is discoverable without luck
  let n = g.seed;
  n ^= n << 13; n ^= n >>> 17; n ^= n << 5;
  g.seed = n >>> 0;
  const p = g.seed % 100;
  return p < 64 ? 0 : p < 92 ? 1 : 2;
}

export function dropSnowMergeBall(g) {
  if (!g || g.paused || g.ended || g.cooldown > 0 || g.balls.length >= C.limit) return false;
  const r = RADII[g.next];
  g.balls.push(makeBall(g, g.next, clamp(g.aim, r + 7, C.width - r - 7), C.dropY));
  g.best = Math.max(g.best, g.next + 1);
  g.cooldown = C.dropInterval;
  g.drops += 1;
  g.next = nextSpawn(g);
  return true;
}

function separate(a, b, dx, dy, d, sum) {
  const nx = d > 0.0001 ? dx / d : 1;
  const ny = d > 0.0001 ? dy / d : 0;
  const invA = 1 / (a.r * a.r), invB = 1 / (b.r * b.r);
  const ia = invA / (invA + invB), ib = 1 - ia;
  const correction = Math.max(0, sum - d - 0.05) * 0.92;
  // A floor-bound ball cannot yield downward. Give that share to the
  // ball above it so a tall stack does not repeatedly sink into the tray.
  const pinnedA = ny < -0.4 && a.y >= C.floor - a.r - 0.1;
  const pinnedB = ny > 0.4 && b.y >= C.floor - b.r - 0.1;
  const posA = pinnedA ? 0 : pinnedB ? 1 : ia;
  a.x -= nx * correction * posA; a.y -= ny * correction * posA;
  b.x += nx * correction * (1 - posA); b.y += ny * correction * (1 - posA);
  const relative = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (relative < 0) {
    const impulse = -1.04 * relative;
    a.vx -= nx * impulse * ia; a.vy -= ny * impulse * ia;
    b.vx += nx * impulse * ib; b.vy += ny * impulse * ib;
  }
}

export function stepSnowMergePhysics(g) {
  g.steps++;
  g.cooldown = Math.max(0, g.cooldown - C.h);
  if (g.lastMerge) {
    g.lastMerge.life -= C.h;
    if (g.lastMerge.life <= 0 || g.reduced) g.lastMerge = null;
  }
  const balls = g.balls;
  for (const ball of balls) {
    ball.previousY = ball.y;
    integrate(ball);
  }
  // The pair order is stable. Replacements are appended only after scanning;
  // neither an original ball nor a new ball can merge twice in one solve.
  const used = new Set(), add = [];
  for (let i = 0; i < balls.length; i++) {
    const a = balls[i];
    if (used.has(a.id)) continue;
    for (let j = i + 1; j < balls.length; j++) {
      const b = balls[j];
      if (used.has(b.id)) continue;
      g.pairChecks++;
      const dx = b.x - a.x, dy = b.y - a.y, sum = a.r + b.r, dist2 = dx * dx + dy * dy;
      if (dist2 > sum * sum) continue;
      if (a.level === b.level && a.level < RADII.length - 1) {
        used.add(a.id); used.add(b.id);
        const level = a.level + 1;
        const replacement = makeBall(g, level, (a.x + b.x) / 2, (a.y + b.y) / 2,
          (a.vx + b.vx) * 0.38, (a.vy + b.vy) * 0.30, Math.max(a.age, b.age));
        constrain(replacement);
        add.push(replacement);
        g.score += POINTS[level];
        g.best = Math.max(g.best, level + 1);
        if (!g.reduced) g.lastMerge = { x: replacement.x, y: replacement.y, r: replacement.r, life: 0.24 };
        break;
      }
      separate(a, b, dx, dy, Math.sqrt(dist2), sum);
    }
  }
  if (add.length) g.balls = balls.filter(b => !used.has(b.id)).concat(add);
  for (const b of g.balls) constrain(b);
  // Actual net movement is the criterion, not in-solver gravity/impulse
  // velocity: a resting stack can carry nonzero transient velocities.
  const crowded = g.balls.some(b => b.age >= 1 && b.y - b.r < C.dangerY &&
    finite(b.previousY) && Math.abs(b.y - b.previousY) < 0.65);
  g.danger = crowded ? g.danger + C.h : Math.max(0, g.danger - 2 * C.h);
  if (g.danger >= C.overflowSeconds || g.balls.length >= C.limit) {
    g.ended = true;
    g.carry = 0;
  }
}

function buttonRect(g) {
  return { x: g.box.x + 84, y: g.box.y + 185, w: 124, h: 36 };
}
function launcherRect(g) {
  return { x: g.box.x + 10, y: g.box.y + C.launcherTop, w: C.width - 20, h: C.launcherBottom - C.launcherTop };
}

export class SnowMerge {
  game = null;
  exitRequested = false;
  #press = null;
  #geometry = null;

  start(e, seed) {
    if (!snowGameScreenUsable(e) || e.config.interactiveMode !== true) return false;
    if (this.game) {
      if (!this.game.paused || !snowGameSiteClear(e, this.game.box) || !this.#sameScreen(e)) return false;
      this.game.paused = false;
      return true;
    }
    const box = findSnowMergeBoard(e);
    if (!box) return false;
    this.exitRequested = false;
    this.#geometry = [e.screenW, e.screenH, e.surfaceViewport?.dpr, e.festival?.epoch];
    this.game = createSnowMergeRound(box, seed);
    this.game.reduced = !!e.reducedMotion;
    return true;
  }

  #sameScreen(e) {
    return this.#geometry?.[0] === e.screenW && this.#geometry[1] === e.screenH &&
      this.#geometry[2] === e.surfaceViewport?.dpr && this.#geometry[3] === e.festival?.epoch;
  }

  stop(exit = false) {
    if (exit && this.game) this.exitRequested = true;
    this.cancel();
    this.game = null;
    this.#geometry = null;
  }

  takeExitRequested() {
    const yes = this.exitRequested;
    this.exitRequested = false;
    return yes;
  }

  check(e) {
    if (!this.game) return false;
    if (!snowGameScreenUsable(e) || !this.#sameScreen(e) || !snowGameSiteClear(e, this.game.box)) {
      this.stop(true);
      return false;
    }
    if (e.config.interactiveMode !== true) {
      this.cancel();
      this.game.paused = true; // watchdog expiry requires an explicit menu resume
    }
    this.game.reduced = !!e.reducedMotion;
    if (this.game.reduced) this.game.lastMerge = null;
    return !this.game.paused;
  }

  hit(e, x, y) {
    if (!this.check(e)) return false;
    const g = this.game;
    return g.ended ? inside(x, y, buttonRect(g)) : g.cooldown <= 0 && inside(x, y, launcherRect(g));
  }

  down(e, x, y, id, button = 0) {
    if (button !== 0 || !Number.isInteger(id) || id < 0 || this.#press || !this.hit(e, x, y)) return false;
    this.#press = { id, restart: this.game.ended };
    if (!this.game.ended) this.game.aim = x - this.game.box.x;
    return true;
  }

  move(e, x, y, id) {
    if (this.#press?.id !== id) return false;
    if (!this.hit(e, x, y)) { this.cancel(); return false; }
    if (!this.game.ended) this.game.aim = x - this.game.box.x;
    return true;
  }

  cancel() {
    this.#press = null;
  }

  up(e, x, y, id, button = 0) {
    const press = this.#press;
    if (!press || press.id !== id || button !== 0) return false;
    this.cancel(); // consume the press before any game state changes
    if (!this.hit(e, x, y) || press.restart !== this.game.ended) return false;
    if (press.restart) return this.restart();
    this.game.aim = x - this.game.box.x;
    return dropSnowMergeBall(this.game);
  }

  restart() {
    const g = this.game;
    if (!g || !g.ended || g.paused) return false;
    this.cancel();
    this.game = createSnowMergeRound(g.box, (g.seed + 0x58acd137) >>> 0);
    this.game.reduced = g.reduced;
    return true;
  }

  key(e, key, { focused = false, repeat = false } = {}) {
    // The host must supply focus for this specific board, not a global key hook.
    if (focused !== true || repeat || !this.check(e)) return false;
    const g = this.game;
    if (key === "Escape") { this.stop(true); return true; }
    if (key === "Enter" || key === " ") return g.ended ? this.restart() : dropSnowMergeBall(g);
    if (!g.ended && (key === "ArrowLeft" || key === "ArrowRight")) {
      g.aim = clamp(g.aim + (key === "ArrowLeft" ? -13 : 13), 20, C.width - 20);
      return true;
    }
    return false;
  }

  step(e, dt) {
    if (!this.check(e) || this.game.ended || !finite(dt) || dt <= 0) return 0;
    const g = this.game;
    if (!g.balls.length) return 0;
    g.pairChecks = 0;
    g.carry = Math.min(g.carry + dt, C.h * C.maxSteps);
    let steps = 0;
    while (g.carry + 1e-9 >= C.h && steps < C.maxSteps && !g.ended) {
      g.carry = Math.max(0, g.carry - C.h);
      stepSnowMergePhysics(g);
      steps++;
    }
    return steps;
  }
}

function circle(ctx, x, y, r, color, rim = "#edf7ff") {
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color; ctx.fill();
  ctx.lineWidth = 1.1; ctx.strokeStyle = rim; ctx.stroke();
}

export function drawSnowMerge(ctx, g) {
  if (!g) return false;
  const { box, best, score } = g;
  ctx.save();
  ctx.translate(box.x, box.y);
  ctx.beginPath(); ctx.rect(0, 0, C.width, C.height); ctx.clip();
  ctx.fillStyle = "rgba(15,33,50,.94)"; ctx.fillRect(0, 0, C.width, C.height);
  ctx.strokeStyle = "#52788e"; ctx.strokeRect(0.5, 0.5, C.width - 1, C.height - 1);
  ctx.font = "bold 16px system-ui"; ctx.fillStyle = "#e7f8ff";
  ctx.fillText("雪球合成", 13, 24);
  ctx.font = "12px system-ui"; ctx.textAlign = "right";
  ctx.fillText(`分数 ${score} · 最高 ${best || "—"} 级`, C.width - 13, 24);
  ctx.textAlign = "left";
  ctx.fillStyle = g.danger > 0 ? "rgba(255,185,120,.78)" : "rgba(210,235,250,.32)";
  for (let x = 11; x < C.width - 10; x += 11) ctx.fillRect(x, C.dangerY, 5, 1);
  ctx.fillStyle = "rgba(170,205,227,.24)"; ctx.fillRect(6, C.floor, C.width - 12, 2);
  if (!g.ended && !g.paused) {
    ctx.fillStyle = g.cooldown > 0 ? "#233b4f" : "#305976";
    ctx.fillRect(10, C.launcherTop, C.width - 20, C.launcherBottom - C.launcherTop);
    const r = RADII[g.next];
    circle(ctx, clamp(g.aim, r + 7, C.width - r - 7), C.dropY, r, COLORS[g.next]);
    ctx.font = "11px system-ui"; ctx.fillStyle = "#c9e3f5";
    ctx.fillText("在投放条内横移，松手落球", 13, 104);
  }
  for (const b of g.balls) {
    circle(ctx, b.x, b.y, b.r, COLORS[b.level]);
    ctx.textAlign = "center"; ctx.fillStyle = "#35506a"; ctx.font = "bold 11px system-ui";
    ctx.fillText(String(b.level + 1), b.x, b.y + 4);
  }
  if (g.lastMerge && !g.reduced) {
    const p = g.lastMerge;
    ctx.globalAlpha = Math.min(1, p.life * 4);
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r + (0.24 - p.life) * 53, 0, Math.PI * 2);
    ctx.strokeStyle = "#d6f0ff"; ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (g.ended || g.paused) {
    ctx.fillStyle = "rgba(12,27,43,.88)"; ctx.fillRect(35, 121, C.width - 70, 116);
    ctx.textAlign = "center"; ctx.fillStyle = "#f2f9ff"; ctx.font = "bold 15px system-ui";
    ctx.fillText(g.paused ? "已暂停" : "雪线已满", C.width / 2, 159);
    if (g.paused) {
      ctx.font = "12px system-ui"; ctx.fillText("从雪菜单继续，分数保留", C.width / 2, 191);
    } else {
      const b = buttonRect(g);
      ctx.fillStyle = "#8ad5ee"; ctx.fillRect(b.x - box.x, b.y - box.y, b.w, b.h);
      ctx.fillStyle = "#102d42"; ctx.fillText("再来一次", C.width / 2, 208);
    }
  }
  ctx.restore();
  return true;
}
