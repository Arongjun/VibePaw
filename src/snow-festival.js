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
  for (const a of e.gifts) if (a.x > l - 20 && a.x < r + 20 && a.y > y - HEADROOM) return false;
  return true;
}

function cast(e, side, { story, seconds }, manual) {
  // Try one dry shelf, centre then the two shoulders. Never scan individual
  // pixels, window contents or random alternatives after an unsafe attempt.
  const shelf = e.dock ?? e.ground;
  if (!shelf) return null;
  const pad = shelf.kind === "dock" ? Math.max(14, shelf.h / 2) : 8;
  const scale = Math.min(1, (shelf.w - pad * 2) / CAST_WIDTH);
  if (scale < .84) return null;
  for (const part of [.5, .29, .71]) {
    const x = Math.round(shelf.x + shelf.w * part);
    const scene = {
      id: shelf.id, left: shelf.x, base: shelf.topY, x, y: Math.floor(shelf.topY),
      side, age: 0, scale, story, manual,
      duration: manual ? seconds : AUTO_TIME,
    };
    if (canPlay(e, scene)) {
      // A small read-only height profile keeps feet planted in the actual snow.
      // No new physical surfaces, input zones, or per-frame samples of the OS.
      scene.bank = new Float32Array(37);
      for (let i = 0; i < scene.bank.length; i++) {
        const px = x + side * scale * (i - 18) * 12;
        const col = Math.floor((px - shelf.x - shelf.inset) / shelf.pile.pitch);
        scene.bank[i] = Math.min(26, Math.max(0, (shelf.pile.h[col] || 0) - 1)) / scale;
      }
      return scene;
    }
  }
  return null;
}

export class FestivalClock {
  constructor(interval, random) {
    this.random = random;
    this.flightAt = interval;
    this.playAt = 30 + random() * 30;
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
  near(x, y) {
    if (this.scene && avoidPointer(this.scene, x, y)) this.scene = null;
  }
  busy(e, manual = false) {
    return this.hidden || this.incomplete || this.nativeQuiet || !e._geometry ||
      !e.config.enabled || e.fullscreenActive || e.lightRendering ||
      e.config.interactiveMode || e.dragging || (!manual && e.workshop) || e.night || e.plows.length ||
      e._ledgeRelease || e.auroras.length;
  }
  play(e, manual = true) {
    if (this.busy(e, manual) || e.flight || this.scene || e.meteor || e.t < this.manualAt) return false;
    const scene = cast(e, this.random() < .5 ? 1 : -1, BILL[this.nextShow], manual);
    if (!scene) return false;
    this.scene = scene;
    this.nextShow = (this.nextShow + 1) % BILL.length;
    this.manualAt = e.t + scene.duration + 1;
    this.restUntil = e.t + scene.duration + REST;
    this.playAt = e.t + 60 + this.random() * 60;
    return true;
  }
  step(e, dt) {
    const t = e.t;
    // A manual act can borrow a paused workshop's space. Only that act
    // gets the exception: automatic slots remain blocked even on its final frame.
    const busy = this.busy(e, this.scene?.manual);
    if (busy && (e.flight?.automatic || this.scene)) this.postpone(e);
    if (this.scene) {
      this.scene.age += dt;
      if (this.scene.age >= this.scene.duration || !canPlay(e, this.scene)) this.scene = null;
    }
    if (t < this.flightAt && t < this.playAt) return;
    const blocked = busy || e.workshop || e.meteor || this.scene || e.flight || t < this.restUntil;
    if (t >= this.flightAt) {
      if (t >= this.playAt) this.playAt = t + 60 + this.random() * 60;
      if (this.hidden || this.nativeQuiet || e.fullscreenActive || e.lightRendering || t > this.flightAt + GRACE) this.resetInterval(e);
      else if (!blocked) {
        e._launchFlight("auto");
        this.restUntil = t + 9 + REST;
      }
      return;
    }
    // No replay queue: an occupied slot is simply spent, even if several
    // intervals elapsed. Reserve the approach to the user's next sleigh.
    if (blocked || this.flightAt - t < AUTO_TIME + REST || !this.play(e, false)) {
      this.playAt = t + 60 + this.random() * 60;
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
  if (l < shelf.x + 22 || r > shelf.x + shelf.w - 22 ||
      !clearRect(e, l - 20, landed ? site.base - 60 : site.fromY - 34, r + 20, site.base)) return false;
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
