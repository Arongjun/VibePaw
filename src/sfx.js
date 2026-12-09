// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 零体积纯 Web Audio API 治愈音效合成器（0 KB 音频文件，默认关闭，随时切换）。
 * 包含 PBT 麻将敲击音、24.5Hz 柔和暖低频 AM 摸头呼噜持续音、AI 提示铃音与气鼓鼓音效。
 */
export const PURR_MODULATION_HZ = 24.5;

export function createSfxEngine() {
  let ctx = null;
  let master = null;
  let noiseBuf = null;
  let enabled = false;
  let lastKeyAt = 0;
  let purrNodes = null;
  let purrActive = false;

  function getAudioContextCtor() {
    if (typeof globalThis === "undefined") return null;
    return globalThis.AudioContext || globalThis.webkitAudioContext || null;
  }

  function ensureAudio() {
    if (!enabled) return null;
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) return null;
    if (!ctx) {
      try {
        ctx = new AudioCtx();
        master = ctx.createGain();
        master.gain.value = 0.16;
        master.connect(ctx.destination);

        // 预先生成 45ms 短噪波脉冲缓冲供 PBT 敲键声复用
        const len = Math.floor(ctx.sampleRate * 0.045);
        noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
        const ch = noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) {
          ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.28));
        }
      } catch {
        ctx = null;
        return null;
      }
    }
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      Promise.resolve(ctx.resume()).catch(() => {});
    }
    return ctx;
  }

  function playTone(freqStart, freqEnd, dur, type = "sine", vol = 0.25, delay = 0) {
    const audio = ensureAudio();
    if (!audio || !master) return;
    const t0 = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const g = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, t0);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t0 + dur);
    }
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.015);
  }

  /** 构建 24.5Hz AM 柔和暖低频呼噜发声链路（低通滤波 + 平滑包络，零爆音） */
  function createPurrChain(audio, targetGain, fadeInSec, durationSec = 0) {
    const t0 = audio.currentTime;
    const carrier = audio.createOscillator();
    const sub = audio.createOscillator();
    const subGain = audio.createGain();
    const lfo = audio.createOscillator();
    const lfoDepth = audio.createGain();
    const amGain = audio.createGain();
    const lpf = audio.createBiquadFilter();
    const env = audio.createGain();

    carrier.type = "triangle";
    carrier.frequency.setValueAtTime(56, t0);
    sub.type = "sine";
    sub.frequency.setValueAtTime(28, t0);
    subGain.gain.setValueAtTime(0.42, t0);

    lfo.type = "sine";
    lfo.frequency.setValueAtTime(PURR_MODULATION_HZ, t0);
    lfoDepth.gain.setValueAtTime(0.36, t0);
    amGain.gain.setValueAtTime(0.64, t0);

    lpf.type = "lowpass";
    lpf.frequency.setValueAtTime(140, t0);
    lpf.Q.setValueAtTime(0.7, t0);

    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(targetGain, t0 + fadeInSec);
    if (durationSec > 0) {
      const holdEnd = t0 + Math.max(fadeInSec + 0.02, durationSec - 0.14);
      env.gain.setValueAtTime(targetGain, holdEnd);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);
    }

    carrier.connect(amGain);
    sub.connect(subGain);
    subGain.connect(amGain);
    lfo.connect(lfoDepth);
    lfoDepth.connect(amGain.gain);
    amGain.connect(lpf);
    lpf.connect(env);
    env.connect(master);

    carrier.start(t0);
    sub.start(t0);
    lfo.start(t0);

    if (durationSec > 0) {
      const stopAt = t0 + durationSec + 0.03;
      carrier.stop(stopAt);
      sub.stop(stopAt);
      lfo.stop(stopAt);
    }

    return { carrier, sub, subGain, lfo, lfoDepth, amGain, lpf, env, cleanupTimer: null };
  }

  function releasePurrNodes(nodes) {
    if (!nodes) return;
    if (nodes.cleanupTimer) {
      clearTimeout(nodes.cleanupTimer);
      nodes.cleanupTimer = null;
    }
    for (const n of [nodes.carrier, nodes.sub, nodes.lfo]) {
      try { n.stop(); } catch {}
    }
    for (const n of [nodes.carrier, nodes.sub, nodes.subGain, nodes.lfo, nodes.lfoDepth, nodes.amGain, nodes.lpf, nodes.env]) {
      try { n.disconnect(); } catch {}
    }
  }

  function stopPurr({ immediate = false } = {}) {
    purrActive = false;
    const nodes = purrNodes;
    purrNodes = null;
    if (!nodes) return;
    if (immediate || !ctx) {
      releasePurrNodes(nodes);
      return;
    }
    try {
      const t0 = ctx.currentTime;
      const fadeOutSec = 0.22;
      nodes.env.gain.cancelScheduledValues?.(t0);
      const curVal = Math.max(0.0001, Number(nodes.env.gain.value) || 0.0001);
      nodes.env.gain.setValueAtTime(curVal, t0);
      nodes.env.gain.exponentialRampToValueAtTime(0.0001, t0 + fadeOutSec);
      const stopAt = t0 + fadeOutSec + 0.03;
      nodes.carrier.stop(stopAt);
      nodes.sub.stop(stopAt);
      nodes.lfo.stop(stopAt);
      nodes.cleanupTimer = setTimeout(() => {
        nodes.cleanupTimer = null;
        releasePurrNodes(nodes);
      }, Math.round((fadeOutSec + 0.08) * 1000));
    } catch {
      releasePurrNodes(nodes);
    }
  }

  function startPurr() {
    if (!enabled) return false;
    if (purrActive && purrNodes) return true;
    const audio = ensureAudio();
    if (!audio || !master) return false;
    try {
      purrNodes = createPurrChain(audio, 0.24, 0.20, 0);
      purrActive = true;
      return true;
    } catch {
      purrNodes = null;
      purrActive = false;
      return false;
    }
  }

  return {
    isEnabled() {
      return enabled;
    },

    setEnabled(next) {
      enabled = !!next;
      if (enabled) {
        ensureAudio();
      } else {
        stopPurr();
      }
    },

    /** 启动 24.5Hz 轻柔暖低频摸头呼噜持续音 */
    startPurr,

    /** 平滑淡出并释放 24.5Hz 呼噜节点 */
    stopPurr,

    /** 便捷开关：随摸头交互状态启停 24.5Hz 呼噜持续音 */
    setPurrActive(active) {
      if (active) return startPurr();
      stopPurr();
      return false;
    },

    isPurrActive() {
      return purrActive;
    },

    /** 柔和 PBT 麻将音敲击声 */
    playKey(label = "") {
      if (!enabled) return;
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (now - lastKeyAt < 42) return;
      lastKeyAt = now;
      const audio = ensureAudio();
      if (!audio || !master) return;

      const t0 = audio.currentTime;
      const code = String(label || "a").charCodeAt(0) || 97;
      const isDeep = label === "space" || label === "ret" || label === "del";
      const baseFreq = isDeep ? 132 : 178 + (code % 11) * 6;

      // 温润腔体敲击正弦包络
      playTone(baseFreq * 1.18, baseFreq * 0.62, isDeep ? 0.055 : 0.038, "triangle", isDeep ? 0.28 : 0.2);

      // 轻质轴体触底短噪波
      if (noiseBuf) {
        const src = audio.createBufferSource();
        src.buffer = noiseBuf;
        const bp = audio.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = isDeep ? 950 : 1850 + (code % 5) * 140;
        bp.Q.value = 1.6;
        const g = audio.createGain();
        g.gain.setValueAtTime(isDeep ? 0.14 : 0.11, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.03);
        src.connect(bp);
        bp.connect(g);
        g.connect(master);
        src.start(t0);
      }
    },

    /** 摸头治愈软风铃 + 24.5Hz 暖低频呼噜尾韵 */
    playPet() {
      if (!enabled) return;
      playTone(523.25, 659.25, 0.13, "sine", 0.16, 0);
      playTone(659.25, 783.99, 0.18, "triangle", 0.12, 0.07);
      const audio = ensureAudio();
      if (audio && master) {
        try {
          createPurrChain(audio, 0.18, 0.06, 0.44);
        } catch {
          playTone(62, 54, 0.22, "sine", 0.14, 0.02);
        }
      }
    },

    /** AI 等待确认轻柔双音铃 */
    playAiWait() {
      if (!enabled) return;
      playTone(659.25, 659.25, 0.12, "sine", 0.18, 0);
      playTone(880, 880, 0.22, "sine", 0.16, 0.11);
    },

    /** AI 完成愉悦三连音 */
    playAiDone() {
      if (!enabled) return;
      playTone(523.25, 523.25, 0.11, "triangle", 0.16, 0);
      playTone(659.25, 659.25, 0.12, "triangle", 0.16, 0.08);
      playTone(783.99, 783.99, 0.14, "triangle", 0.18, 0.16);
      playTone(1046.5, 1046.5, 0.24, "sine", 0.15, 0.24);
    },

    /** 敲太快气鼓鼓嘟嘴 */
    playGrumpy() {
      if (!enabled) return;
      playTone(320, 160, 0.14, "triangle", 0.18, 0);
    },
  };
}
