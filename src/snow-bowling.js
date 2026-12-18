// SPDX-License-Identifier: GPL-3.0-only
// A small original desktop snow game. Only the existing snow engine advances it.

import { snowGameScreenUsable, snowGameSiteClear } from "./snow-merge.js";

const W = 344, H = 112, BALL = 9, PIN = 9;
const screenKey = e => [e.screenW, e.screenH, e.surfaceViewport?.dpr, e.festival.epoch];

function site(engine) {
  const { left, right } = engine.snowBounds, floor = engine.ground?.topY ?? engine.screenH;
  if (right - left < W + 32) return null;
  const space = right - left - W - 32;
  for (const bottomInset of [14, 62]) {
    for (const anchor of [0.5, 0.15, 0.85, 0, 1]) {
      const box = { x: left + 16 + space * anchor, y: floor - H - bottomInset, w: W, h: H };
      if (snowGameSiteClear(engine, box)) return box;
    }
  }
  return null;
}

function hits(a, b, p) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const along = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - (a.x + dx * along), p.y - (a.y + dy * along)) <= BALL + PIN;
}

export class SnowBowling {
  game = null;
  exitRequested = false;

  start(engine) {
    if (!snowGameScreenUsable(engine) || !engine.config.interactiveMode) return false;
    const box = site(engine);
    if (!box) return false;
    this.exitRequested = false;
    const center = box.y + 66;
    this.game = {
      box, center, screen: screenKey(engine), shots: 0, score: 0, aim: null, roll: null, doneAt: null,
      pins: [[263, 0], [289, -21], [289, 21]].map(([px, dy]) => ({ x: box.x + px, y: center + dy, down: false })),
    };
    return true;
  }

  stop(exit = false) {
    if (!this.game) return;
    if (exit && this.game.doneAt === null) this.exitRequested = true;
    this.game = null;
  }

  check(engine) {
    const g = this.game;
    if (!g) return false;
    if (!snowGameScreenUsable(engine) || !snowGameSiteClear(engine, g.box) ||
        g.screen[0] !== engine.screenW || g.screen[1] !== engine.screenH ||
        g.screen[2] !== engine.surfaceViewport?.dpr || g.screen[3] !== engine.festival.epoch) {
      this.stop(g.doneAt === null);
      return false;
    }
    return true;
  }

  launcher(x, y) {
    const g = this.game;
    return g?.doneAt === null && !g.roll &&
      Math.hypot(x - (g.box.x + 32), y - g.center) <= BALL + 5;
  }

  contains(x, y) {
    const g = this.game;
    return !!g && x >= g.box.x && x < g.box.x + W && y >= g.box.y && y < g.box.y + H;
  }

  down(x, y) { this.game.aim = { x0: x, y0: y, x, y }; }

  move(x, y) {
    if (!this.game?.aim) return;
    Object.assign(this.game.aim, { x, y });
  }

  cancel() { if (this.game) this.game.aim = null; }

  up(engine, x, y) {
    const g = this.game;
    const a = g?.aim;
    this.cancel();
    if (!a || !this.check(engine) || !this.contains(x, y)) return false;
    const dx = x - a.x0, dy = y - a.y0;
    if (dx < 12) return false;
    const range = 135 + Math.min(92, dx) * 2.2;
    const tangent = Math.max(-0.5, Math.min(0.5, dy / dx));
    const start = { x: g.box.x + 32, y: g.center };
    g.roll = {
      start, point: start, tangent, range: Math.min(W - 43, range),
      traveled: 0, speed: 220 + 4 * Math.min(92, dx),
    };
    g.shots++;
    if (engine.reducedMotion) this.step(engine, 0);
    return true;
  }

  step(engine, dt) {
    if (!this.check(engine)) return;
    const g = this.game;
    if (g.doneAt !== null) {
      if (engine.t >= g.doneAt + 2.2) this.stop();
      return;
    }
    const r = g.roll;
    if (!r) return;
    const nextDistance = engine.reducedMotion ? r.range : Math.min(r.range, r.traveled + dt * r.speed);
    const yAt = dist => r.start.y + r.tangent * dist;
    const yMin = g.box.y + 28, yMax = g.box.y + H - 8;
    let distance = nextDistance;
    if (yAt(distance) < yMin) distance = (yMin - r.start.y) / r.tangent;
    if (yAt(distance) > yMax) distance = (yMax - r.start.y) / r.tangent;
    const end = { x: r.start.x + distance, y: yAt(distance) };
    let knock = false;
    for (const pin of g.pins) {
      if (!pin.down && hits(r.point, end, pin)) {
        pin.down = true;
        g.score++;
        knock = true;
      }
    }
    if (knock) engine.events.push("crunch");
    r.point = end;
    r.traveled = distance;
    if (distance < nextDistance || distance === r.range) {
      g.roll = null;
      if (g.score === g.pins.length || g.shots >= 3) {
        g.doneAt = engine.t;
        this.exitRequested = true;
      }
    }
  }
}

export function paintSnowBowling(ctx, g) {
  const { x, y, w, h } = g.box;
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#183d55";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#b9e8f7";
  ctx.fillRect(0, 25, w, h - 27);
  ctx.fillStyle = "#f3fcff";
  ctx.font = "600 12px system-ui,sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText(`雪球保龄球  ${g.score}/3 · ${g.shots}/3 球`, 11, 13);
  ctx.textAlign = "right";
  ctx.fillText(g.doneAt === null ? "按住雪球向右推" : "本局结束 · 到工坊再来", w - 11, 13);
  ctx.strokeStyle = "#5296b5";
  ctx.setLineDash([6, 7]);
  ctx.beginPath(); ctx.moveTo(16, 66); ctx.lineTo(w - 15, 66); ctx.stroke();
  if (g.aim) {
    const dx = Math.max(0, g.aim.x - g.aim.x0), dy = g.aim.y - g.aim.y0;
    const tangent = Math.max(-0.5, Math.min(0.5, dy / (dx || 1)));
    ctx.beginPath(); ctx.moveTo(32, 66); ctx.lineTo(96, 66 + tangent * 64); ctx.stroke();
    ctx.fillStyle = "#3388ac";
    ctx.fillRect(11, h - 8, Math.min(92, dx), 3);
  }
  ctx.setLineDash([]);
  const dot = (px, py, radius, color) => {
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(px, py, radius, 0, Math.PI * 2); ctx.fill();
  };
  for (const pin of g.pins) {
    const px = pin.x - x, py = pin.y - y;
    if (pin.down) { dot(px - 4, py + 2, 4, "#d9f6ff"); dot(px + 3, py + 4, 5, "#eefcff"); continue; }
    dot(px, py, PIN, "#f6fcff"); dot(px - 3, py - 8, 6, "#fff");
    dot(px - 5, py - 9, 0.9, "#234965"); dot(px - 1, py - 9, 0.9, "#234965");
    ctx.fillStyle = "#d97849"; ctx.fillRect(px - 6, py - 4, 9, 2);
  }
  if (g.doneAt === null) {
    const q = g.roll?.point;
    const bx = q ? q.x - x : 32, by = q ? q.y - y : 66;
    dot(bx, by + 1, BALL + 2, "#3983a6"); dot(bx, by, BALL, "#f6fdff");
  }
  ctx.restore();
}
