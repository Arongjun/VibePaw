// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw
// One simulation-time clock. No timer, separate surface, mouse listener or IPC.
const CAST_WIDTH = 432, HEADROOM = 154, AUTO_TIME = 5.6;
const GRACE = 20, REST = 18;
// All six actors appear in three successful slots; keep one programme across
// manual and automatic starts, not two lists which can duplicate a scene.
const BILL = [
  { story: "chase", seconds: 8.8 },
  { story: "pine", seconds: 9 },
  { story: "post", seconds: 9.4 },
  { story: "present", seconds: 9.2 },
];

function intersects(r, l, t, right, b) {
  return r.x < right && r.x + r.w > l && r.y < b && r.y + r.h > t;
}

// Use only geometry already delivered to the snow physics engine. Windows'
// reserved columns are hard limits; keep an additional margin on BOTH systems
// without reading icon positions. A missing / partial snapshot is not an empty desktop.
function clearRect(e, l, t, r, b) {
  const margin = Math.min(192, e.screenW * .18);
  if (!e._geometry || e.festival.incomplete ||
      l < Math.max(margin, e.snowBounds.left) + 6 ||
      r > Math.min(e.screenW - margin, e.snowBounds.right) - 6 ||
      t < e.workAreaTop + 8 || b > e.screenH || r <= l || b <= t) return false;
  if (e.shelfMask && intersects(e.shelfMask, l, t, r, b)) return false;
  for (const a of e.rects) if (intersects(a, l, t, r, b)) return false;
  for (const a of e._geometry.interactionExclusions) if (intersects(a, l, t, r, b)) return false;
  for (const tree of e.trees) {
    if (tree.x + 54 > l && tree.x - 54 < r && tree.y >= t && tree.y - 138 < b) return false;
  }
  for (const ball of e.balls) {
    if (ball.x + ball.r + 8 > l && ball.x - ball.r - 8 < r &&
        ball.y + ball.r > t && ball.y - ball.r - 22 < b) return false;
  }
  return true;
}

function avoidPointer(scene, x, y) {
  return Math.abs(scene.x - x) < CAST_WIDTH * scene.scale / 2 + 36 && y > scene.y - HEADROOM - 30 && y < scene.y + 32;
}

function canPlay(e, scene) {
  const { x, y, base, id } = scene;
  const shelf = e.surfaceById(id);
  if (!shelf || shelf.x !== scene.left || shelf.topY !== base || e.pointer && avoidPointer(scene, e.pointer.x, e.pointer.y)) return false;
  const half = CAST_WIDTH * scene.scale / 2;
  const l = x - half, r = x + half;
  const pad = shelf.kind === "dock" ? Math.max(14, shelf.h / 2) : 8;
  if (l < shelf.x + pad || r > shelf.x + shelf.w - pad || !clearRect(e, l, y - HEADROOM, r, base)) return false;
  const w = !scene.manual && e.workshopVisible && e.workshop;
  if (w && l < w.x + 140 && r > w.x - 140 && base > w.floor - 126 && y - HEADROOM < w.floor) return false;
  for (const a of e.gifts) if (a.x > l - 20 && a.x < r + 20 && a.y > y - HEADROOM) return false;
  return true;
}

// Project the existing obstruction boxes onto one shelf, only when a
// performance is due. Prefer the largest continuous gap near its centre.
// canPlay remains the authoritative guard now and on every displayed frame.
function stageSpot(e, shelf, manual) {
  const pad = shelf.kind === "dock" ? Math.max(14, shelf.h / 2) : 8;
  const margin = Math.min(192, e.screenW * .18);
  const left = Math.max(shelf.x + pad, margin + 6, e.snowBounds.left + 6);
  const right = Math.min(shelf.x + shelf.w - pad, e.screenW - margin - 6, e.snowBounds.right - 6);
  const base = shelf.topY, y = Math.floor(base), top = y - HEADROOM;
  const blocks = [];
  const mask = r => {
    if (intersects(r, left, top, right, base)) blocks.push([r.x, r.x + r.w]);
  };
  for (const r of e.rects) mask(r);
  for (const r of e._geometry.interactionExclusions) mask(r);
  if (e.shelfMask) mask(e.shelfMask);
  for (const t of e.trees) if (t.y >= top && t.y - 138 < base) blocks.push([t.x - 54, t.x + 54]);
  for (const b of e.balls) if (b.y + b.r > top && b.y - b.r - 22 < base) blocks.push([b.x - b.r - 8, b.x + b.r + 8]);
  for (const g of e.gifts) if (g.y > top) blocks.push([g.x - 20, g.x + 20]);
  const p = e.pointer, w = !manual && e.workshopVisible && e.workshop;
  if (p && p.y > top - 30 && p.y < y + 32) blocks.push([p.x - 36, p.x + 36]);
  if (w && base > w.floor - 126 && top < w.floor) blocks.push([w.x - 140, w.x + 140]);
  blocks.push([right, right]);
  blocks.sort((a, b) => a[0] - b[0]);
  let start = left, best = null;
  const center = shelf.x + shelf.w / 2;
  for (const [stop, next] of blocks) {
    // Keep a logical pixel on either side for fractional-DPI antialiasing.
    const width = Math.min(CAST_WIDTH, Math.min(right, stop) - start - 2);
    if (width >= CAST_WIDTH * .72) {
      const x = Math.max(start + width / 2 + 1, Math.min(stop - width / 2 - 1, center));
      if (!best || width > best.width || (width === best.width && Math.abs(x - center) < Math.abs(best.x - center))) {
        best = { x, width };
      }
    }
    start = Math.max(start, next);
    if (start >= right) break;
  }
  return best;
}

function cast(e, side, { story, seconds }, manual) {
  const shelf = e.dock ?? e.ground;
  const spot = shelf && stageSpot(e, shelf, manual);
  if (!spot) return null;
  const x = spot.x, scale = spot.width / CAST_WIDTH;
  const scene = {
    id: shelf.id, left: shelf.x, base: shelf.topY, x, y: Math.floor(shelf.topY),
    side, age: 0, scale, story, manual,
    duration: manual ? seconds : AUTO_TIME,
  };
  if (!canPlay(e, scene)) return null;
  // A small read-only height profile keeps feet planted in the actual snow.
  scene.bank = new Float32Array(37);
  for (let i = 0; i < scene.bank.length; i++) {
    const px = x + side * scale * (i - 18) * 12;
    const col = Math.floor((px - shelf.x - shelf.inset) / shelf.pile.pitch);
    scene.bank[i] = Math.min(26, Math.max(0, (shelf.pile.h[col] || 0) - 1)) / scale;
  }
  return scene;
}

export class FestivalClock {
  constructor(interval, random) {
    this.random = random;
    this.flightAt = interval;
    this.playAt = 30 + random() * 30;
    this.retryAt = Infinity;
    this.restUntil = 0;
    this.scene = null;
    this.manualAt = 0;
    this.nextShow = 0;
    this.epoch = 0;
    this.hidden = false;
    this.nativeQuiet = false;
    this.incomplete = true;
  }
  postpone(e, seconds = REST) {
    this.retryAt = Infinity;
    this.restUntil = Math.max(this.restUntil, e.t + seconds);
    this.scene = null;
    if (e.flight?.automatic) {
      e.flight = null;
      e.trail.length = 0;
      for (let i = e.gifts.length - 1; i >= 0; i--) {
        const gift = e.gifts[i];
        if (gift.site && !gift.landed) e.gifts.splice(i, 1);
      }
    }
  }
  resetInterval(e) {
    this.flightAt = e.t + e.config.reindeerIntervalSec;
  }
  skyCovered(e) {
    // Fully obscured desktop: do not spend a slot playing only the bell.
    // Keep this out of the frame loop except when a flight is due.
    const top = e.workAreaTop + 34;
    const bottom = Math.max(e.workAreaTop + 96, e.screenH * .22 + 30);
    return e.rects.some(r => r.x <= e.snowBounds.left && r.x + r.w >= e.snowBounds.right &&
      r.y <= top && r.y + r.h >= bottom);
  }
  near(x, y) {
    if (this.scene && avoidPointer(this.scene, x, y)) this.scene = null;
  }
  busy(e) {
    return this.hidden || this.incomplete || this.nativeQuiet || !e._geometry ||
      !e.config.enabled || e.fullscreenActive || e.lightRendering ||
      e.config.interactiveMode || e.dragging || e.night || e.plows.length ||
      e._ledgeRelease || e.auroras.length;
  }
  play(e, manual = true) {
    if (this.busy(e) || e.flight || this.scene || e.meteor || e.t < this.manualAt) return false;
    const scene = cast(e, this.random() < .5 ? 1 : -1, BILL[this.nextShow], manual);
    if (!scene) return false;
    this.retryAt = Infinity;
    this.scene = scene;
    this.nextShow = (this.nextShow + 1) % BILL.length;
    this.manualAt = e.t + scene.duration + 1;
    this.restUntil = e.t + scene.duration + REST;
    this.playAt = e.t + 60 + this.random() * 60;
    return true;
  }
  step(e, dt) {
    const t = e.t;
    const busy = this.busy(e);
    if (busy && (e.flight?.automatic || this.scene)) this.postpone(e);
    if (this.scene) {
      this.scene.age += dt;
      if (this.scene.age >= this.scene.duration || !canPlay(e, this.scene)) this.scene = null;
    }
    if (t < this.flightAt && t < this.playAt && t < this.retryAt) return;
    const blocked = busy || e.meteor || this.scene || e.flight || t < this.restUntil;
    if (t >= this.flightAt) {
      this.retryAt = Infinity;
      if (t >= this.playAt) this.playAt = t + 60 + this.random() * 60;
      if (this.hidden || this.nativeQuiet || e.fullscreenActive || e.lightRendering || t > this.flightAt + GRACE) this.resetInterval(e);
      else if (!blocked && !this.skyCovered(e)) {
        e._launchFlight("auto");
        this.restUntil = t + 9 + REST;
      }
      return;
    }
    // One bounded second look for a passing meteor or a newly empty
    // shoulder. Never replay stale requests, steal a sleigh slot or wait
    // behind fullscreen, an interaction or a low-power setting.
    const retry = t >= this.retryAt && t < this.playAt;
    const stale = retry && t - this.retryAt > 1;
    this.retryAt = Infinity;
    const ready = !busy && !this.scene && !e.flight && t >= this.restUntil &&
      this.flightAt - t >= AUTO_TIME + REST;
    if (!stale && ready && !e.meteor && this.play(e, false)) return;
    if (!retry) {
      this.playAt = t + 60 + this.random() * 60;
      if (ready) this.retryAt = t + (e.meteor ? 1.5 : 12);
    }
  }
}

// One small fan of parcels. Check the entire airborne corridor, not only the
// centre of the landing point. A later layout change may invalidate a parcel.
export function canLand(e, site, landed) {
  const shelf = e.surfaceById(site.id);
  const x = site.x;
  if (!shelf || site.epoch !== e.festival.epoch || site.left !== shelf.x || site.base !== shelf.topY ||
      x < shelf.x + 24 || x > shelf.x + shelf.w - 24) return false;
  const l = Math.min(x, landed ? x : site.fromX), r = Math.max(x, landed ? x : site.fromX);
  const w = e.workshopVisible && e.workshop;
  const top = landed ? site.base - 60 : site.fromY - 34;
  if (w && w.x + 140 > l - 20 && w.x - 140 < r + 20 && w.floor > top && w.floor - 126 < site.base) return false;
  if (l < shelf.x + 22 || r > shelf.x + shelf.w - 22 ||
      !clearRect(e, l - 20, top, r + 20, site.base)) return false;
  const col = Math.floor((x - shelf.x - shelf.inset) / shelf.pile.pitch);
  return col >= 0 && col < shelf.pile.n && !shelf.pile.occ[col] && !shelf.pile.baseY?.[col];
}

export function parcelSite(e, fromX, fromY, offset) {
  const x = fromX + offset;
  if (e.pointer && Math.abs(e.pointer.x - x) < 42 && e.pointer.y >= fromY - 36) return null;
  for (const gift of e.gifts) if (Math.abs((gift.site?.x ?? gift.x) - x) < 38) return null;
  for (const surf of e._surfs) {
    if (surf.topY < fromY + 110) continue;
    const site = { id: surf.id, x, base: surf.topY, left: surf.x, fromX, fromY, epoch: e.festival.epoch };
    if (canLand(e, site, false)) return site;
  }
  return null;
}

// Plan once, at take-off. The preferred spot is still random; if occupied,
// try centres between known obstacle edges, not random retries each frame.
// All candidates use the same full-height clearance and real shelf checks.
export function planParcel(e, f, halfHeight) {
  const margin = Math.min(192, e.screenW * .18);
  const left = Math.max(margin, e.snowBounds.left) + 6;
  const right = Math.min(e.screenW - margin, e.snowBounds.right) - 6;
  const edges = [left, right];
  const edge = x => { if (x > left && x < right) edges.push(x); };
  for (const r of [...e.rects, ...e._geometry.interactionExclusions]) {
    edge(r.x); edge(r.x + r.w);
  }
  if (e.dock) { edge(e.dock.x); edge(e.dock.x + e.dock.w); }
  if (e.workshopVisible) { edge(e.workshop.x - 140); edge(e.workshop.x + 140); }
  for (const tree of e.trees) { edge(tree.x - 54); edge(tree.x + 54); }
  for (const b of e.balls) { edge(b.x - b.r - 8); edge(b.x + b.r + 8); }
  if (e.pointer) { edge(e.pointer.x - 42); edge(e.pointer.x + 42); }
  for (const g of e.gifts) {
    const x = g.site?.x ?? g.x;
    edge(x - 38); edge(x + 38);
  }
  edges.sort((a, b) => a - b);
  const gaps = [];
  for (let i = 1; i < edges.length; i++) {
    if (edges[i] - edges[i - 1] >= 40) gaps.push((edges[i] + edges[i - 1]) / 2);
  }
  gaps.sort((a, b) => Math.abs(a - f.dropAt) - Math.abs(b - f.dropAt));
  // A tree at the bottom may split the projection of a perfectly open
  // upper ledge. Also probe the two stable shoulders of each window.
  for (const w of e.windows) {
    if (w.w >= 48) gaps.push(w.x + 24, w.x + w.w - 24);
  }
  gaps.unshift(f.dropAt);
  // A higher route can uncover an ordinary window ledge. Invert the
  // sleigh's ease-in/out so a coarse frame never overshoots a narrow gap.
  for (const altitude of [f.y, e.workAreaTop + 66]) {
    for (const x of gaps) {
      if (x < left + 20 || x > right - 20) continue;
      const d = ((f.dir > 0 ? x : e.screenW - x) + 210 + 126 * f.scale) / (e.screenW + 420);
      const at = f.duration * (d < .5 ? Math.sqrt(d / 2) : 1 - Math.sqrt((1 - d) / 2));
      const phase = at * Math.PI * 2 / 1.5;
      const y = altitude + Math.sin(phase) * 5 - (34 + 126 * .04 * Math.cos(phase)) * f.scale + halfHeight;
      const site = parcelSite(e, x, y, 0);
      if (site) return { at, altitude, site };
    }
  }
  return null;
}
