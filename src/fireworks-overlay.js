// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * VibePaw 软件图标烟花秀全屏渲染器（Retina Canvas2D + Additive Bloom）：
 * - 接收 Rust 后端只读提取的本机软件图标（64×64 PNG + 主色板）
 * - 升空期：软件图标以圆角微光徽章腾空，拖拽与图标同色的高亮彗星尾焰与星火
 * - 绽放期：全色域加色光晕（globalCompositeOperation="lighter"）绽放 6 种礼花弹 + 微型图标星尘回响
 * - 演出结束后自动通知 Rust 关闭销毁覆层，待机 0 资源占用
 */

import { IconFireworksEngine, clamp } from "./fireworks-engine.js";
import { createFireworksAudio } from "./fireworks-audio.js";

const T = window.__TAURI__;
const core = T?.core;
const canvas = document.getElementById("fireworks-canvas");
const ctx = canvas.getContext("2d", { alpha: true });

const audio = createFireworksAudio();
let dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
let viewW = window.innerWidth || 1440;
let viewH = window.innerHeight || 900;
let iconBitmaps = []; // Array<HTMLImageElement | null>
let notifiedEnded = false;

const engine = new IconFireworksEngine(
  {},
  {
    width: viewW,
    height: viewH,
    onEvent(ev) {
      if (ev.type === "launch") audio.playLaunch(ev.pan, ev.intensity);
      else if (ev.type === "burst") audio.playBurst(ev.pan, ev.intensity);
      else if (ev.type === "crackle") audio.playCrackle(ev.pan, ev.intensity);
    },
  },
);

function resizeCanvas() {
  dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  viewW = window.innerWidth || 1440;
  viewH = window.innerHeight || 900;
  const bw = Math.max(1, Math.round(viewW * dpr));
  const bh = Math.max(1, Math.round(viewH * dpr));
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  engine.resize(viewW, viewH);
}

function loadIconBitmaps(rawIcons) {
  if (!Array.isArray(rawIcons)) return;
  engine.setIcons(rawIcons);
  iconBitmaps = rawIcons.map((item) => {
    if (!item?.pngDataUrl) return null;
    const im = new Image();
    im.decoding = "async";
    im.src = item.pngDataUrl;
    return im;
  });
}

function roundedRectPath(x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawAppIconTile(iconIndex, size, fallbackColor, alpha = 1) {
  const half = size * 0.5;
  const img = iconIndex >= 0 ? iconBitmaps[iconIndex] : null;
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);

  // 柔和发光底晕
  ctx.shadowColor = fallbackColor || "#FFD166";
  ctx.shadowBlur = Math.max(8, size * 0.34);

  if (img && img.complete && img.naturalWidth > 0) {
    ctx.drawImage(img, -half, -half, size, size);
  } else {
    // 无图降级：精致亮色圆角应用徽章
    roundedRectPath(-half, -half, size, size, size * 0.24);
    ctx.fillStyle = fallbackColor || "#38BDF8";
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.88)";
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.16, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function renderNightBackdrop() {
  const a = engine.dimmerAlpha;
  if (a <= 0.004) return;
  ctx.save();
  const grad = ctx.createRadialGradient(
    viewW * 0.5,
    viewH * 0.32,
    viewW * 0.06,
    viewW * 0.5,
    viewH * 0.5,
    Math.max(viewW, viewH) * 0.85,
  );
  grad.addColorStop(0, `rgba(10, 14, 34, ${(a * 0.82).toFixed(3)})`);
  grad.addColorStop(1, `rgba(4, 7, 20, ${Math.min(0.86, a * 1.15).toFixed(3)})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, viewW, viewH);

  // 夜空微弱闪烁星点
  if (a > 0.08) {
    const starAlpha = clamp((a - 0.08) / 0.35, 0, 0.72);
    ctx.fillStyle = "#E8F0FF";
    for (const s of engine.stars) {
      const tw = 0.45 + 0.55 * Math.sin(engine.t * s.speed + s.phase);
      ctx.globalAlpha = starAlpha * tw;
      ctx.beginPath();
      ctx.arc(s.x * viewW, s.y * viewH, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function renderFlashes() {
  if (engine.flashes.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const f of engine.flashes) {
    const u = clamp(f.age / f.maxAge, 0, 1);
    const inv = 1 - u;
    const rad = f.maxRadius * (0.28 + 0.85 * Math.sqrt(u));
    const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, rad);
    g.addColorStop(0, f.coreColor);
    g.addColorStop(0.28, f.color);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = inv * inv * 0.78;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(f.x, f.y, rad, 0, Math.PI * 2);
    ctx.fill();

    // 扩张细光环
    ctx.globalAlpha = inv * 0.34;
    ctx.strokeStyle = f.color;
    ctx.lineWidth = Math.max(1, 2.6 * inv);
    ctx.beginPath();
    ctx.arc(f.x, f.y, rad * 0.92, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function renderParticles() {
  if (engine.particles.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";

  for (const p of engine.particles) {
    const u = clamp(p.age / p.maxAge, 0, 1);
    let alpha = Math.pow(1 - u, 1.35);
    if (p.twinkle && u > 0.35) {
      alpha *= 0.48 + 0.52 * Math.sin(engine.t * 28 + p.x * 0.17);
    }
    if (alpha <= 0.02) continue;

    // 彗星拖尾线段
    if (p.trail.length >= 2) {
      const n = p.trail.length;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(0.9, p.size * (1 - u * 0.45));
      ctx.globalAlpha = alpha * 0.72;
      ctx.beginPath();
      ctx.moveTo(p.trail[0].x, p.trail[0].y);
      for (let k = 1; k < n; k++) {
        ctx.lineTo(p.trail[k].x, p.trail[k].y);
      }
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }

    // 头部炽白核心点
    ctx.globalAlpha = alpha;
    ctx.fillStyle = u < 0.25 ? "#FFFFFF" : p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(0.85, p.size * (0.95 - u * 0.35)), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function renderShards() {
  if (engine.shards.length === 0) return;
  for (const s of engine.shards) {
    const u = clamp(s.age / s.maxAge, 0, 1);
    const alpha = s.isEchoCore ? (1 - u) * 0.85 : (1 - u) * (1 - u) * 0.88;
    if (alpha <= 0.02) continue;
    const scale = s.isEchoCore ? 1 + u * 0.72 : 1 - u * 0.35;
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(s.rot);
    drawAppIconTile(s.iconIndex, s.size * scale, s.color, alpha);
    ctx.restore();
  }
}

function renderRockets() {
  if (engine.rockets.length === 0) return;
  for (const r of engine.rockets) {
    const c0 = r.colors[0] || "#FFD166";

    // 1. 升空同色彗星尾焰
    if (r.trail.length >= 2) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      const n = r.trail.length;
      for (let i = 1; i < n; i++) {
        const frac = i / n;
        ctx.strokeStyle = frac > 0.7 ? "#FFF6DC" : c0;
        ctx.globalAlpha = frac * frac * 0.85;
        ctx.lineWidth = Math.max(1.5, 6.2 * frac);
        ctx.beginPath();
        ctx.moveTo(r.trail[i - 1].x, r.trail[i - 1].y);
        ctx.lineTo(r.trail[i].x, r.trail[i].y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. 升空中的真实软件图标（带轻微迎风倾角与推进光晕）
    ctx.save();
    ctx.translate(r.x, r.y);
    ctx.rotate(r.rot);
    drawAppIconTile(r.iconIndex, r.size, c0, 1);
    ctx.restore();
  }
}

function renderBlessingBanner() {
  const b = engine.blessingBanner;
  if (!b || !b.text) return;
  const elapsed = engine.t - b.startAt;
  if (elapsed < 0 || elapsed > b.duration) return;

  const fadeIn = clamp(elapsed / 0.55, 0, 1);
  const fadeOut = clamp((b.duration - elapsed) / 0.85, 0, 1);
  const alpha = fadeIn * fadeOut;
  const rise = (1 - fadeIn) * 18;

  ctx.save();
  ctx.translate(viewW * 0.5, viewH * 0.44 + rise);
  const scale = 0.92 + 0.08 * fadeIn;
  ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const fontSize = Math.round(clamp(viewW * 0.032, 28, 48));
  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;

  ctx.shadowColor = "rgba(255, 206, 102, 0.85)";
  ctx.shadowBlur = 24;
  ctx.fillStyle = b.color || "#FFF4D2";
  ctx.fillText(b.text, 0, 0);

  ctx.shadowBlur = 6;
  ctx.fillStyle = "#FFFFFF";
  ctx.globalAlpha = alpha * 0.92;
  ctx.fillText(b.text, 0, 0);
  ctx.restore();
}

function renderFrame() {
  ctx.clearRect(0, 0, viewW, viewH);
  renderNightBackdrop();
  renderFlashes();
  renderParticles();
  renderShards();
  renderRockets();
  renderBlessingBanner();
}

let lastNow = performance.now();
function tick(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
  lastNow = now;
  engine.step(dt);
  renderFrame();

  if (engine.finished && !notifiedEnded) {
    notifiedEnded = true;
    audio.close();
    core?.invoke("fireworks_notify_ended").catch(() => {});
    return;
  }
  requestAnimationFrame(tick);
}

async function initStream() {
  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);

  if (core?.Channel) {
    const ch = new core.Channel();
    ch.onmessage = (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "config" && msg.payload) {
        engine.setConfig(msg.payload);
        audio.setVolume(engine.config.volume);
      } else if (msg.type === "icons" && Array.isArray(msg.payload)) {
        loadIconBitmaps(msg.payload);
      } else if (msg.type === "launch") {
        notifiedEnded = false;
        const p = msg.payload || {};
        engine.launch(p.mode || "show", { blessing: p.blessing || "" });
      } else if (msg.type === "stop") {
        engine.requestStop(Boolean(msg.payload?.immediate));
      }
    };
    await core.invoke("subscribe_fireworks_stream", { channel: ch }).catch(() => {});
  } else {
    // 浏览器独立预览降级
    engine.launch("show", { blessing: "VibePaw · 图标烟花秀" });
  }

  lastNow = performance.now();
  requestAnimationFrame(tick);
}

initStream();
