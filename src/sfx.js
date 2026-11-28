// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 零体积纯 Web Audio API 治愈音效合成器（0 KB 音频文件，默认关闭，随时切换）。
 */
export function createSfxEngine() {
  let ctx = null;
  let master = null;
  let noiseBuf = null;
  let enabled = false;
  let lastKeyAt = 0;

  function ensureAudio() {
    if (!enabled) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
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
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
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

  return {
    isEnabled() {
      return enabled;
    },

    setEnabled(next) {
      enabled = !!next;
      if (enabled) ensureAudio();
    },

    /** 柔和 PBT 麻将音敲击声 */
    playKey(label = "") {
      if (!enabled) return;
      const now = performance.now();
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

    /** 摸头治愈呼噜 + 软风铃 */
    playPet() {
      if (!enabled) return;
      playTone(523.25, 659.25, 0.13, "sine", 0.16, 0);
      playTone(659.25, 783.99, 0.18, "triangle", 0.12, 0.07);
      playTone(62, 54, 0.22, "sine", 0.14, 0.02);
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
