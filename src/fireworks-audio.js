// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 纯 WebAudio 烟花声场合成器（零音频文件体积、支持左右声道空间定位）：
 * - 升空呼啸（带通滤波白噪上扫）
 * - 高空绽放低频闷响（下坠次低频正弦 + 暖低通冲击）
 * - 尾声细碎噼啪星火花声（错峰高频微脉冲）
 */

export function createFireworksAudio() {
  let ctx = null;
  let noiseBuf = null;
  let volume = 0.68;

  function ensureCtx() {
    if (volume <= 0.01) return null;
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Ctor) return null;
    if (!ctx) {
      try {
        ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    if (!noiseBuf && ctx) {
      const len = Math.floor(ctx.sampleRate * 0.8);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    return ctx;
  }

  function makeOutput(c, pan = 0) {
    if (typeof c.createStereoPanner === "function") {
      const panner = c.createStereoPanner();
      panner.pan.value = Math.max(-0.85, Math.min(0.85, Number(pan) || 0));
      panner.connect(c.destination);
      return panner;
    }
    return c.destination;
  }

  function playLaunch(pan = 0, intensity = 0.7) {
    const c = ensureCtx();
    if (!c || !noiseBuf) return;
    const now = c.currentTime;
    const out = makeOutput(c, pan);

    const src = c.createBufferSource();
    src.buffer = noiseBuf;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 3.2;
    bp.frequency.setValueAtTime(340, now);
    bp.frequency.exponentialRampToValueAtTime(1350, now + 0.24);

    const g = c.createGain();
    const peak = Math.min(0.18, volume * intensity * 0.16);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.045);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

    src.connect(bp);
    bp.connect(g);
    g.connect(out);
    src.start(now);
    src.stop(now + 0.3);
  }

  function playBurst(pan = 0, intensity = 0.85) {
    const c = ensureCtx();
    if (!c || !noiseBuf) return;
    const now = c.currentTime;
    const out = makeOutput(c, pan);

    // 1. 远空温润低频闷响
    const osc = c.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(118 + Math.random() * 26, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.32);
    const og = c.createGain();
    const oPeak = Math.min(0.32, volume * intensity * 0.28);
    og.gain.setValueAtTime(0.0001, now);
    og.gain.linearRampToValueAtTime(oPeak, now + 0.012);
    og.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
    osc.connect(og);
    og.connect(out);
    osc.start(now);
    osc.stop(now + 0.38);

    // 2. 绽放空气爆裂噪声
    const src = c.createBufferSource();
    src.buffer = noiseBuf;
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(1800, now);
    lp.frequency.exponentialRampToValueAtTime(240, now + 0.44);
    const ng = c.createGain();
    const nPeak = Math.min(0.28, volume * intensity * 0.24);
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(nPeak, now + 0.015);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);
    src.connect(lp);
    lp.connect(ng);
    ng.connect(out);
    src.start(now);
    src.stop(now + 0.48);

    // 3. 尾韵轻脆火花噼啪
    playCrackle(pan, intensity * 0.55, 0.14);
  }

  function playCrackle(pan = 0, intensity = 0.45, offsetSec = 0) {
    const c = ensureCtx();
    if (!c || !noiseBuf) return;
    const out = makeOutput(c, pan);
    const pops = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < pops; i++) {
      const t = c.currentTime + offsetSec + Math.random() * 0.22;
      const src = c.createBufferSource();
      src.buffer = noiseBuf;
      const hp = c.createBiquadFilter();
      hp.type = "bandpass";
      hp.frequency.value = 2600 + Math.random() * 2800;
      hp.Q.value = 2.4;
      const g = c.createGain();
      const peak = Math.min(0.14, volume * intensity * (0.08 + Math.random() * 0.06));
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.042);
      src.connect(hp);
      hp.connect(g);
      g.connect(out);
      src.start(t);
      src.stop(t + 0.05);
    }
  }

  return {
    setVolume(v) {
      volume = Math.max(0, Math.min(1, Number(v) || 0));
    },
    playLaunch,
    playBurst,
    playCrackle,
    close() {
      if (ctx) {
        ctx.close().catch(() => {});
        ctx = null;
        noiseBuf = null;
      }
    },
  };
}
