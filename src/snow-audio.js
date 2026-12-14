// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 纯 Web Audio 雪橇铃与圣诞钟琴。默认静音，不依赖任何外部音频文件。
 * 采样公式可在无头 Node 中直接断言；浏览器里才懒创建 AudioContext。
 */

export const AUDIO_VOLUME_DEFAULT = 0.45;
export const HARD_LIMIT = 0.85;

export const JINGLE_F0 = 659.25;
export const JINGLE_ATTACK = 0.008;
export const JINGLE_DECAY = 7;
export const JINGLE_GAIN = 0.11;
export const JINGLE_DURATION = 2.1;
export const JINGLE_PARTIALS = Object.freeze([
  Object.freeze({ ratio: 1, gain: 1 }),
  Object.freeze({ ratio: 2.03, gain: 0.38 }),
  Object.freeze({ ratio: 3.91, gain: 0.18 }),
]);
export const JINGLE_NOTES = Object.freeze([
  Object.freeze({ startSec: 0.00, durSec: 0.24 }),
  Object.freeze({ startSec: 0.30, durSec: 0.24 }),
  Object.freeze({ startSec: 0.60, durSec: 0.36 }),
  Object.freeze({ startSec: 1.08, durSec: 0.24 }),
  Object.freeze({ startSec: 1.38, durSec: 0.24 }),
  Object.freeze({ startSec: 1.68, durSec: 0.36 }),
]);

export const SANTA_ATTACK = 0.006;
export const SANTA_DECAY = 5.2;
export const SANTA_GAIN = 0.10;
export const SANTA_DURATION = 2.4;
export const SANTA_PARTIALS = Object.freeze([
  Object.freeze({ ratio: 1, gain: 1 }),
  Object.freeze({ ratio: 2.01, gain: 0.36 }),
  Object.freeze({ ratio: 3.96, gain: 0.16 }),
]);
export const SANTA_CHIME_NOTES = Object.freeze([
  Object.freeze({ startSec: 0.00, durSec: 0.45, freqHz: 523.25 }),
  Object.freeze({ startSec: 0.14, durSec: 0.45, freqHz: 659.25 }),
  Object.freeze({ startSec: 0.28, durSec: 0.50, freqHz: 783.99 }),
  Object.freeze({ startSec: 0.42, durSec: 0.65, freqHz: 1046.50 }),
  Object.freeze({ startSec: 0.62, durSec: 0.85, freqHz: 1318.51 }),
  Object.freeze({ startSec: 0.95, durSec: 0.35, freqHz: 783.99 }),
  Object.freeze({ startSec: 1.12, durSec: 0.40, freqHz: 1046.50 }),
  Object.freeze({ startSec: 1.30, durSec: 0.85, freqHz: 1567.98 }),
]);
export const SANTA_SPARKLE = Object.freeze([
  Object.freeze({ freq: 2637.0, gain: 0.018 }),
  Object.freeze({ freq: 3136.0, gain: 0.014 }),
]);

export const CHIME_NOTES = Object.freeze([783.99, 987.77, 1318.51]);
export const CHIME_GAP = 0.075;
export const CHIME_ATTACK = 0.005;
export const CHIME_DECAY = 0.26;
export const CHIME_GAIN = 0.07;
export const CHIME_PARTIAL = Object.freeze({ ratio: 2, gain: 0.22 });

export const CRUNCH_MS = 65;
export const CRUNCH_FREQ = 1800;
export const CRUNCH_Q = 1.4;
export const CRUNCH_TAU_MS = 22;
export const CRUNCH_GAIN = 0.05;
export const CRUNCH_COOLDOWN_MS = 120;

export function hardLimit(sample, limit = HARD_LIMIT) {
  if (sample > limit) return limit;
  if (sample < -limit) return -limit;
  return sample;
}

export function attackDecayGain(age, dur, attack, decayK) {
  if (!(age >= 0) || age > dur || !(dur > 0)) return 0;
  const attackGain = attack <= 0 ? 1 : Math.min(1, age / attack);
  return attackGain * Math.exp(-decayK * age / dur);
}

function mixPartials(phase, partials) {
  let sample = 0;
  for (const partial of partials) sample += partial.gain * Math.sin(phase * partial.ratio);
  return sample;
}

export function sampleJingle(t, volume = 1) {
  let sample = 0;
  for (const note of JINGLE_NOTES) {
    const age = t - note.startSec;
    const env = attackDecayGain(age, note.durSec, JINGLE_ATTACK, JINGLE_DECAY);
    if (env <= 0) continue;
    const phase = 2 * Math.PI * JINGLE_F0 * age;
    sample += mixPartials(phase, JINGLE_PARTIALS) * env * JINGLE_GAIN * volume;
  }
  return sample;
}

export function sampleSantaArrival(t, volume = 1) {
  let sample = 0;
  for (const note of SANTA_CHIME_NOTES) {
    const age = t - note.startSec;
    const env = attackDecayGain(age, note.durSec, SANTA_ATTACK, SANTA_DECAY);
    if (env <= 0) continue;
    const phase = 2 * Math.PI * note.freqHz * age;
    sample += mixPartials(phase, SANTA_PARTIALS) * env * SANTA_GAIN * volume;
  }
  if (t >= 0) {
    const sparkleEnv = Math.exp(-1.2 * t);
    const lfo = 0.5 + 0.5 * Math.sin(2 * Math.PI * 7.5 * t);
    for (const tone of SANTA_SPARKLE) {
      sample += Math.sin(2 * Math.PI * tone.freq * t) * tone.gain * lfo * sparkleEnv * volume;
    }
  }
  return hardLimit(sample);
}

export function sampleChime(t, volume = 1) {
  let sample = 0;
  for (let i = 0; i < CHIME_NOTES.length; i++) {
    const age = t - i * CHIME_GAP;
    const env = age < CHIME_ATTACK
      ? (age < 0 ? 0 : age / CHIME_ATTACK)
      : Math.exp(-age / CHIME_DECAY);
    if (env <= 0) continue;
    const phase = 2 * Math.PI * CHIME_NOTES[i] * Math.max(0, age);
    sample += (Math.sin(phase) + CHIME_PARTIAL.gain * Math.sin(phase * CHIME_PARTIAL.ratio)) * env * CHIME_GAIN * volume;
  }
  return sample;
}

export function crunchAllowed(nowMs, lastMs, cooldownMs = CRUNCH_COOLDOWN_MS) {
  return nowMs - lastMs >= cooldownMs;
}

function audioContextCtor() {
  if (typeof globalThis === "undefined") return null;
  return globalThis.AudioContext || globalThis.webkitAudioContext || null;
}

export function createSnowAudio() {
  let audioEnabled = false;
  let audioVolume = AUDIO_VOLUME_DEFAULT;
  let ctx = null;
  let lastCrunchMs = -1e9;

  function setEnabled(value) {
    audioEnabled = !!value;
  }

  function setVolume(value) {
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n)) return;
    audioVolume = Math.min(1, Math.max(0, n));
  }

  function ensure() {
    if (!audioEnabled) return null;
    if (ctx) return ctx;
    const Ctor = audioContextCtor();
    if (!Ctor) return null;
    try {
      ctx = new Ctor();
      return ctx;
    } catch {
      ctx = null;
      return null;
    }
  }

  function tone(context, when, freq, dur, attack, decayK, gainValue, partials) {
    const master = context.createGain();
    master.gain.value = Math.max(0, gainValue);
    master.connect(context.destination);
    for (const partial of partials) {
      const osc = context.createOscillator();
      osc.type = "sine";
      osc.frequency.value = freq * partial.ratio;
      const gain = context.createGain();
      const peak = Math.max(0.0001, partial.gain * gainValue);
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(peak, when + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + Math.max(attack + 0.02, dur));
      osc.connect(gain);
      gain.connect(master);
      osc.start(when);
      osc.stop(when + dur + 0.02);
    }
  }

  function playJingle(volume = audioVolume) {
    if (!audioEnabled) return false;
    const context = ensure();
    if (!context?.createGain || !context.createOscillator) return false;
    try {
      if (context.state === "suspended") context.resume?.().catch(() => {});
      const t0 = context.currentTime + 0.02;
      const level = (Number.isFinite(volume) ? volume : audioVolume) * JINGLE_GAIN;
      for (const note of JINGLE_NOTES) {
        tone(context, t0 + note.startSec, JINGLE_F0, note.durSec, JINGLE_ATTACK, JINGLE_DECAY, level, JINGLE_PARTIALS);
      }
      return true;
    } catch {
      return false;
    }
  }

  function playSantaArrival(volume = audioVolume) {
    if (!audioEnabled) return false;
    const context = ensure();
    if (!context?.createGain || !context.createOscillator) return false;
    try {
      if (context.state === "suspended") context.resume?.().catch(() => {});
      const t0 = context.currentTime + 0.02;
      const level = (Number.isFinite(volume) ? volume : audioVolume) * SANTA_GAIN;
      const shaper = context.createWaveShaper?.();
      if (shaper) {
        const curve = new Float32Array(256);
        for (let i = 0; i < curve.length; i++) {
          const x = (i / (curve.length - 1)) * 2 - 1;
          curve[i] = hardLimit(x);
        }
        shaper.curve = curve;
        shaper.connect(context.destination);
      }
      for (const note of SANTA_CHIME_NOTES) {
        tone(context, t0 + note.startSec, note.freqHz, note.durSec, SANTA_ATTACK, SANTA_DECAY, level, SANTA_PARTIALS);
      }
      for (const spark of SANTA_SPARKLE) {
        tone(context, t0, spark.freq, SANTA_DURATION, 0.004, 1.2, spark.gain * (volume || 0), [{ ratio: 1, gain: 1 }]);
      }
      return true;
    } catch {
      return false;
    }
  }

  function playChime(volume = audioVolume) {
    if (!audioEnabled) return false;
    const context = ensure();
    if (!context?.createGain || !context.createOscillator) return false;
    try {
      if (context.state === "suspended") context.resume?.().catch(() => {});
      const t0 = context.currentTime + 0.02;
      const level = (Number.isFinite(volume) ? volume : audioVolume) * CHIME_GAIN;
      CHIME_NOTES.forEach((freq, index) => {
        tone(context, t0 + index * CHIME_GAP, freq, CHIME_DECAY, CHIME_ATTACK, 1, level, [
          { ratio: 1, gain: 1 },
          CHIME_PARTIAL,
        ]);
      });
      return true;
    } catch {
      return false;
    }
  }

  function playSnowCrunch(volume = audioVolume) {
    if (!audioEnabled) return false;
    const now = globalThis.performance?.now?.() ?? Date.now();
    if (!crunchAllowed(now, lastCrunchMs)) return false;
    const context = ensure();
    if (!context?.createBuffer || !context.createBiquadFilter) return false;
    try {
      const length = Math.max(1, Math.floor(context.sampleRate * (CRUNCH_MS / 1000)));
      const buffer = context.createBuffer(1, length, context.sampleRate);
      const data = buffer.getChannelData(0);
      const tau = Math.max(1, context.sampleRate * (CRUNCH_TAU_MS / 1000));
      for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / tau);
      const src = context.createBufferSource();
      src.buffer = buffer;
      const filter = context.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = CRUNCH_FREQ;
      filter.Q.value = CRUNCH_Q;
      const gain = context.createGain();
      gain.gain.value = CRUNCH_GAIN * (Number.isFinite(volume) ? volume : audioVolume);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(context.destination);
      src.start();
      lastCrunchMs = now;
      return true;
    } catch {
      return false;
    }
  }

  return {
    get audioEnabled() {
      return audioEnabled;
    },
    get audioVolume() {
      return audioVolume;
    },
    setEnabled,
    setVolume,
    dispose() {
      audioEnabled = false;
      const active = ctx;
      ctx = null;
      if (active) void active.close().catch(() => {});
    },
    playJingle,
    playSantaArrival,
    playChime,
    playSnowCrunch,
  };
}
