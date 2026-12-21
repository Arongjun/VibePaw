// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 通用 2D Sprite-Rig（序列帧图集 + 锚点骨骼）角色渲染引擎。
 *
 * 与 3D WebGL 管线（live3d-*.js）彻底解耦：后续制作任何新的 2D 精绘角色，
 * 只需在 `src/assets/pets/<petId>/` 下放置标准目录即可直接接入，无需手写绘制代码：
 *   - rig.json        : 基础姿态（站/坐/睡/拎起/进食）尺寸、脚底锚点 (ax, ay) 与动态瞳孔区 (eyes[])
 *   - anim.json       : 动作图集表 (sheets) 与分镜时间轴 (clips)，支持逐帧 ms、缩放系数 k、双层遮挡 (layer)
 *   - stow.json       : 可选收起/展开（如收成球/变回本体）逐帧表
 *   - kbd65_keys.json : 可选 2D 机械键盘按键区与键帽高亮图集映射
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** 把 VibePaw 键名映射到 kbd65_keys.json 的按键 id（不区分大小写）。 */
export function resolveKbd65KeyId(rawLabel) {
  const s = String(rawLabel || "").trim().toLowerCase();
  if (!s) return "";
  if (s === "space") return "Space";
  if (s === "ret" || s === "enter") return "Enter";
  if (s === "del" || s === "backspace") return "Backspace";
  if (s === "tab") return "Tab";
  if (s === "esc" || s === "escape") return "Esc";
  if (s === "caps" || s === "capslock") return "Caps";
  if (s === "shift" || s === "lshift") return "LShift";
  if (s === "rshift") return "RShift";
  if (s === "ctrl" || s === "lctrl") return "LCtrl";
  if (s === "rctrl") return "RCtrl";
  if (s === "alt" || s === "opt" || s === "lalt") return "LAlt";
  if (s === "ralt") return "RAlt";
  if (s === "cmd" || s === "meta" || s === "win") return "Win";
  if (s === "up") return "Up";
  if (s === "down") return "Down";
  if (s === "left") return "Left";
  if (s === "right") return "Right";
  if (s.length === 1) return s.toUpperCase();
  if (/^f\d{1,2}$/.test(s)) return s.toUpperCase();
  return s;
}

/**
 * 2D 角色资源包加载器：
 * - 在浏览器/Tauri WebView 中按需异步加载 JSON 清单与 PNG 图集并缓存
 * - 在 Node 无头测试或离线页面（无图片文件）中静默标记 unavailable，允许角色安全回退
 */
export class Sprite2DAssetPack {
  constructor(basePath) {
    this.basePath = String(basePath || "").replace(/\/+$/, "");
    this.rig = null;
    this.anim = null;
    this.stow = null;
    this.kbdKeys = null;
    this.kbdKeyMap = new Map();
    this.images = new Map();
    this.pinned = new Set();
    this.lastUsedAt = new Map();
    this.failed = new Set();
    this.hdFiles = new Set();
    this.hdReady = false;
    this._hdLoading = new Set();
    this._blobUrls = new Map();
    this._hdUnlisten = null;
    this._lastHdSyncAt = -1e9;
    this.ready = false;
    this.unavailable = false;
    this._booting = null;
  }

  canLoadInEnv() {
    return (
      !!this.basePath &&
      typeof fetch === "function" &&
      typeof Image !== "undefined" &&
      typeof document !== "undefined"
    );
  }

  url(relPath) {
    return `${this.basePath}/${String(relPath || "").replace(/^\/+/, "")}`;
  }

  async _fetchJson(relPath) {
    const res = await fetch(this.url(relPath));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  boot(preloadImages = []) {
    if (this._booting) return this._booting;
    if (!this.canLoadInEnv()) {
      this.unavailable = true;
      return Promise.resolve(false);
    }
    this._booting = Promise.all([
      this._fetchJson("rig.json"),
      this._fetchJson("anim.json"),
      this._fetchJson("stow.json").catch(() => null),
      this._fetchJson("kbd65_keys.json").catch(() => null),
      this._fetchJson("hd-pack.json").catch(() => null),
    ])
      .then(([rig, anim, stow, kbdKeys, hdPack]) => {
        this.rig = rig;
        this.anim = anim;
        this.stow = stow;
        this.kbdKeys = kbdKeys;
        this.hdFiles.clear();
        if (Array.isArray(hdPack?.files)) {
          for (const rel of hdPack.files) {
            if (typeof rel === "string" && rel) this.hdFiles.add(rel);
          }
        }
        this.kbdKeyMap.clear();
        if (Array.isArray(kbdKeys?.keys)) {
          for (const item of kbdKeys.keys) {
            if (item?.id) this.kbdKeyMap.set(String(item.id).toUpperCase(), item);
          }
        }
        this._initHdBridge();
        this.ready = true;
        for (const rel of preloadImages) {
          this.pinned.add(rel);
          this.requestImage(rel);
        }
        return true;
      })
      .catch(() => {
        this.unavailable = true;
        return false;
      });
    return this._booting;
  }

  _tauriInvoke() {
    return typeof window !== "undefined" ? window.__TAURI__?.core?.invoke : null;
  }

  _revokeBlob(relPath) {
    const u = this._blobUrls.get(relPath);
    if (u) {
      this._blobUrls.delete(relPath);
      try { URL.revokeObjectURL(u); } catch {}
    }
  }

  _triggerHdSync() {
    const invoke = this._tauriInvoke();
    if (typeof invoke !== "function" || this.hdFiles.size === 0 || this.hdReady) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - this._lastHdSyncAt < 30000) return;
    this._lastHdSyncAt = now;
    invoke("ensure_hd_assets")
      .then((st) => {
        if (st?.state === "ready") {
          this.hdReady = true;
          for (const rel of this.hdFiles) this.failed.delete(rel);
        }
      })
      .catch(() => {});
  }

  _initHdBridge() {
    if (this.hdFiles.size === 0 || typeof window === "undefined") return;
    const listen = window.__TAURI__?.event?.listen;
    if (typeof listen === "function" && !this._hdUnlisten) {
      listen("hd-assets-status", (ev) => {
        const st = ev?.payload?.state;
        if (st === "ready") {
          this.hdReady = true;
          for (const rel of this.hdFiles) this.failed.delete(rel);
        } else if (st === "idle") {
          this.hdReady = false;
          for (const rel of this.hdFiles) {
            const img = this.images.get(rel);
            if (img) {
              try { img.src = ""; } catch {}
              this.images.delete(rel);
              this.lastUsedAt.delete(rel);
            }
            this._revokeBlob(rel);
            this.failed.delete(rel);
          }
        }
      })
        .then((unlisten) => {
          this._hdUnlisten = unlisten;
        })
        .catch(() => {});
    }
    this._triggerHdSync();
  }

  _loadHdImageFromCache(relPath, now) {
    const invoke = this._tauriInvoke();
    if (typeof invoke !== "function") return null;
    if (!this.hdReady) {
      this._triggerHdSync();
      return null;
    }
    if (this._hdLoading.has(relPath) || this.failed.has(relPath)) return null;
    this._hdLoading.add(relPath);
    invoke("read_hd_pet_asset", { relPath })
      .then((raw) => {
        const bytes =
          raw instanceof ArrayBuffer
            ? new Uint8Array(raw)
            : raw instanceof Uint8Array
              ? raw
              : Array.isArray(raw)
                ? new Uint8Array(raw)
                : null;
        if (!bytes || bytes.byteLength === 0) throw new Error("empty hd asset");
        const blobUrl = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
        this._revokeBlob(relPath);
        this._blobUrls.set(relPath, blobUrl);
        const img = new Image();
        img.decoding = "async";
        img._isBlank = String(relPath).includes("_blank");
        img.onload = () => {
          this._hdLoading.delete(relPath);
        };
        img.onerror = () => {
          this._hdLoading.delete(relPath);
          this.failed.add(relPath);
          this.images.delete(relPath);
          this.lastUsedAt.delete(relPath);
          this._revokeBlob(relPath);
        };
        img.src = blobUrl;
        this.images.set(relPath, img);
        this.lastUsedAt.set(relPath, typeof performance !== "undefined" ? performance.now() : Date.now());
      })
      .catch(() => {
        this._hdLoading.delete(relPath);
      });
    return null;
  }

  /** 请求一张图集；若已加载完成立即返回 HTMLImageElement，否则触发异步加载并返回 null。 */
  requestImage(relPath) {
    if (!relPath || this.unavailable || !this.canLoadInEnv()) return null;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const cached = this.images.get(relPath);
    if (cached) {
      this.lastUsedAt.set(relPath, now);
      return cached.complete && cached.naturalWidth > 0 ? cached : null;
    }
    if (this.hdFiles.has(relPath)) {
      return this._loadHdImageFromCache(relPath, now);
    }
    if (this.failed.has(relPath)) return null;
    const img = new Image();
    img.decoding = "async";
    img._isBlank = String(relPath).includes("_blank");
    img.onerror = () => {
      this.failed.add(relPath);
      this.images.delete(relPath);
      this.lastUsedAt.delete(relPath);
    };
    img.src = this.url(relPath);
    this.images.set(relPath, img);
    this.lastUsedAt.set(relPath, now);
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  /**
   * 定期回收非核心常驻的大动作图集（如 boot_swim / body_tea / sleepchain / lift），
   * 在零画质损失的前提下将空闲显存与 WebContent 内存压低 150~220MB。
   */
  evictIdle({ maxDynamic = 4, idleMs = 45000, now = null } = {}) {
    const ts = Number.isFinite(now) ? now : (typeof performance !== "undefined" ? performance.now() : Date.now());
    const dynamic = [];
    for (const [rel, img] of this.images.entries()) {
      if (this.pinned.has(rel)) continue;
      const last = this.lastUsedAt.get(rel) ?? 0;
      if (ts - last >= idleMs) {
        try { img.src = ""; } catch {}
        this._revokeBlob(rel);
        this.images.delete(rel);
        this.lastUsedAt.delete(rel);
      } else {
        dynamic.push([rel, last]);
      }
    }
    if (dynamic.length > maxDynamic) {
      dynamic.sort((a, b) => a[1] - b[1]);
      const dropCount = dynamic.length - maxDynamic;
      for (let i = 0; i < dropCount; i++) {
        const rel = dynamic[i][0];
        const img = this.images.get(rel);
        if (img) {
          try { img.src = ""; } catch {}
          this._revokeBlob(rel);
          this.images.delete(rel);
          this.lastUsedAt.delete(rel);
        }
      }
    }
  }

  dispose() {
    if (typeof this._hdUnlisten === "function") {
      try { this._hdUnlisten(); } catch {}
      this._hdUnlisten = null;
    }
    for (const img of this.images.values()) {
      try { img.src = ""; } catch {}
    }
    for (const rel of [...this._blobUrls.keys()]) {
      this._revokeBlob(rel);
    }
    this._hdLoading.clear();
    this.images.clear();
    this.pinned.clear();
    this.lastUsedAt.clear();
    this.failed.clear();
  }
}

/**
 * 通用时间轴分镜播放器：
 * 兼容 anim.json 的 `seq: [[cell, ms], ...]`, `from..to + sheet.ms[]`, 以及 stow.json 逐文件帧列表。
 */
export class SpriteClipPlayer {
  constructor() {
    this.active = null;
  }

  isPlaying(name = null) {
    if (!this.active) return false;
    return name ? this.active.name === name : true;
  }

  stop() {
    this.active = null;
  }

  /**
   * 播放一个标准 anim.json 剪辑。
   * frames: Array<{ sheet: string, cell: number, ms: number, file?: string }>
   */
  play(name, frames, { loop = false, flipX = false, onDone = null, onFrame = null } = {}) {
    if (!Array.isArray(frames) || !frames.length) return false;
    this.active = {
      name,
      frames,
      index: 0,
      elapsedMs: 0,
      loop: !!loop,
      flipX: !!flipX,
      onDone,
      onFrame,
    };
    if (onFrame) onFrame(0, frames[0]);
    return true;
  }

  step(dtSec) {
    const a = this.active;
    if (!a) return null;
    a.elapsedMs += Math.max(0, dtSec) * 1000;
    let cur = a.frames[a.index];
    let guard = 0;
    while (cur && a.elapsedMs >= Math.max(16, cur.ms || 83) && guard++ < 12) {
      a.elapsedMs -= Math.max(16, cur.ms || 83);
      if (a.index + 1 < a.frames.length) {
        a.index += 1;
        cur = a.frames[a.index];
        if (a.onFrame) a.onFrame(a.index, cur);
      } else if (a.loop) {
        a.index = 0;
        cur = a.frames[0];
        if (a.onFrame) a.onFrame(0, cur);
      } else {
        const done = a.onDone;
        this.active = null;
        if (done) done();
        return null;
      }
    }
    return this.active ? { ...this.active.frames[this.active.index], name: a.name, index: a.index, flipX: a.flipX } : null;
  }

  current() {
    const a = this.active;
    if (!a) return null;
    const frame = a.frames[a.index];
    return frame ? { ...frame, name: a.name, index: a.index, flipX: a.flipX } : null;
  }
}

/** 从 anim.json 编译某条 clip 为统一帧数组（完整支持 seq、in/loops/out 多分支与 from..to）。 */
export function compileAnimClip(anim, clipName, opts = {}) {
  const clip = anim?.clips?.[clipName];
  if (!clip) return null;
  if (Array.isArray(clip.seq)) {
    return clip.seq.map((entry) => ({
      sheet: entry[2] || clip.sheet,
      cell: Number(entry[0]) || 0,
      ms: Number(entry[1]) || 83,
    }));
  }
  if (Array.isArray(clip.in) || Array.isArray(clip.loop) || (clip.loops && typeof clip.loops === "object")) {
    let mid = [];
    if (clip.loops && typeof clip.loops === "object") {
      const keys = Object.keys(clip.loops).filter((k) => Array.isArray(clip.loops[k]) && clip.loops[k].length);
      const chosenKey = opts.variant && Array.isArray(clip.loops[opts.variant])
        ? opts.variant
        : keys.length
          ? keys[Math.floor(Math.random() * keys.length)]
          : null;
      if (chosenKey) mid = clip.loops[chosenKey];
    } else if (Array.isArray(clip.loop)) {
      mid = clip.loop;
    }
    const combined = [
      ...(Array.isArray(clip.in) ? clip.in : []),
      ...mid,
      ...(Array.isArray(clip.out) ? clip.out : []),
    ];
    if (combined.length) {
      return combined.map((entry) => ({
        sheet: entry[2] || clip.sheet,
        cell: Number(entry[0]) || 0,
        ms: Number(entry[1]) || 83,
      }));
    }
  }
  const sheet = anim?.sheets?.[clip.sheet];
  if (!sheet) return null;
  const from = Math.max(0, Number(clip.from ?? 0));
  const to = Math.min((sheet.n || 1) - 1, Number(clip.to ?? (sheet.n - 1)));
  const frames = [];
  for (let i = from; i <= to; i++) {
    const ms = Array.isArray(sheet.ms) ? (sheet.ms[i] ?? 83) : 83;
    frames.push({ sheet: clip.sheet, cell: i, ms });
  }
  return frames;
}

/** 从 stow.json 编译收起(A)或展开(B)逐图序列。 */
export function compileStowClip(stow, branch = "A") {
  const list = stow?.[branch];
  if (!Array.isArray(list) || !list.length) return null;
  return list.map((item) => ({
    file: `stow/${item.file}`,
    ms: Number(item.ms) || 83,
    canvas: stow.canvas || [336, 477],
    anchor: stow.anchor || [187, 453],
  }));
}

/** 按脚底锚点绘制单张姿态图，并在 _blank 姿态下实时叠加动态追视瞳孔。 */
export function drawRigPose(ctx, img, rig, anchorX, anchorY, scale, {
  gazeX = 0,
  gazeY = 0,
  drawPupils = false,
  squashX = 1,
  squashY = 1,
  tilt = 0,
  pupilColor = "#0b0908",
} = {}) {
  if (!img || !rig) return false;
  const w = rig.w || img.naturalWidth;
  const h = rig.h || img.naturalHeight;
  const ax = rig.ax ?? w * 0.5;
  const ay = rig.ay ?? h;
  const k = rig.k || 1;
  const s = scale * k;

  ctx.save();
  ctx.translate(anchorX, anchorY);
  if (tilt) ctx.rotate(tilt);
  ctx.scale(s * squashX, s * squashY);
  ctx.drawImage(img, -ax, -ay, w, h);

  if (drawPupils && Array.isArray(rig.eyes)) {
    for (const eye of rig.eyes) {
      if (!eye?.pupil) continue;
      const ex = eye.cx - ax;
      const ey = eye.cy - ay;
      const ang = ((eye.ang || 0) * Math.PI) / 180;
      const maxDx = Math.max(5, eye.rx - eye.pupil.rx - 1);
      const maxDy = Math.max(5, eye.ry - eye.pupil.ry - 1);
      const px = eye.pupil.cx - ax + clamp(gazeX, -1, 1) * maxDx * 0.94;
      const py = eye.pupil.cy - ay + clamp(gazeY, -1, 1) * maxDy * 0.86;

      ctx.save();
      ctx.beginPath();
      ctx.ellipse(ex, ey, eye.rx * 0.96, eye.ry * 0.96, ang, 0, Math.PI * 2);
      ctx.clip();
      ctx.beginPath();
      ctx.ellipse(px, py, eye.pupil.rx, eye.pupil.ry, ang, 0, Math.PI * 2);
      ctx.fillStyle = pupilColor;
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
  return true;
}

/** 按 anim.json 图集规格绘制指定格（严格应用 fw/fh/cols/k/ax/ay）。 */
export function drawSpriteSheetCell(ctx, img, sheet, cellIndex, anchorX, anchorY, scale, {
  flipX = false,
  squashX = 1,
  squashY = 1,
  tilt = 0,
} = {}) {
  if (!img || !sheet) return false;
  const fw = sheet.fw;
  const fh = sheet.fh;
  const cols = Math.max(1, sheet.cols || 1);
  const idx = clamp(Math.floor(cellIndex), 0, Math.max(0, (sheet.n || 1) - 1));
  const sx = (idx % cols) * fw;
  const sy = Math.floor(idx / cols) * fh;
  const k = sheet.k || 1;
  const ax = sheet.ax ?? fw * 0.5;
  const ay = sheet.ay ?? fh;
  const s = scale * k;

  ctx.save();
  ctx.translate(anchorX, anchorY);
  if (tilt) ctx.rotate(tilt);
  ctx.scale((flipX ? -1 : 1) * s * squashX, s * squashY);
  ctx.drawImage(img, sx, sy, fw, fh, -ax, -ay, fw, fh);
  ctx.restore();
  return true;
}

/** 绘制 2D 透视机械键盘 (kbd65.png) 及实时按下的高亮键帽 (kbd65_caps.png)。 */
export function drawKbd65(ctx, kbdImg, capsImg, keysMeta, keyMap, pressedLabels, anchorX, anchorY, scale, kbdSpec, bounceY = 0) {
  if (!kbdImg || !kbdSpec) return null;
  const srcW = keysMeta?.w || kbdImg.naturalWidth || 1280;
  const srcH = keysMeta?.h || kbdImg.naturalHeight || 332;
  const drawW = (kbdSpec.w || 413) * scale;
  const drawH = drawW * (srcH / srcW);
  const x = anchorX + (kbdSpec.dx ?? -210.4) * scale;
  const y = anchorY + (kbdSpec.dy ?? -6) * scale + bounceY;

  ctx.save();
  ctx.drawImage(kbdImg, x, y, drawW, drawH);

  if (capsImg && keyMap && pressedLabels && pressedLabels.size > 0) {
    const sxRatio = drawW / srcW;
    const syRatio = drawH / srcH;
    for (const raw of pressedLabels) {
      const id = resolveKbd65KeyId(raw).toUpperCase();
      const k = keyMap.get(id);
      if (!k?.cap || !k?.tile) continue;
      const [cx, cy, cw, ch] = k.cap;
      const [tx, ty] = k.tile;
      // 键帽按下微沉 2.5px 并叠加柔光高亮
      ctx.drawImage(
        capsImg,
        tx, ty, cw, ch,
        x + cx * sxRatio, y + (cy + 3.5) * syRatio, cw * sxRatio, ch * syRatio,
      );
      ctx.fillStyle = "rgba(240, 138, 36, 0.36)";
      ctx.fillRect(
        x + k.face[0] * sxRatio,
        y + (k.face[1] + 3) * syRatio,
        k.face[2] * sxRatio,
        k.face[3] * syRatio,
      );
    }
  }
  ctx.restore();
  return { x, y, w: drawW, h: drawH };
}
