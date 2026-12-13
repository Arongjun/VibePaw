// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 零音频文件的 Web Audio 治愈音效。
 * 主增益落在笔记本扬声器可听的中频区间，并用压缩器防止叠音削波。
 * 24.5Hz 暖低频呼噜保留给能还原低频的设备，同时叠加 180/360/540Hz 泛音。
 */

export const PURR_MODULATION_HZ = 24.5;
export const PURR_HARMONIC_HZ = Object.freeze([180, 360, 540]);
export const ENABLE_CHIME_HZ = Object.freeze([520, 780, 1040]);
export const MASTER_GAIN = 0.52;
export const LIMITER_THRESHOLD_DB = -16;

const ENABLE_CHIME = [
  { hz: 520, dur: 0.09, delay: 0, type: "sine", vol: 0.34 },
  { hz: 780, dur: 0.1, delay: 0.07, type: "triangle", vol: 0.3 },
  { hz: 1040, dur: 0.14, delay: 0.14, type: "sine", vol: 0.26 },
];
const HARMONIC_WEIGHT = [0.62, 0.78, 0.4];
const NEVER_CUES = new Set(["pointer", "drag"]);
const PRIVACY_OK = new Set(["ai-done", "ai-wait", "enable"]);

/** 全局指针移动和拖拽永远不开声；隐私静音键鼠互动，密码护盾静音全部播放。开启确认音除外。 */
export function cueAllowed(kind, guard = {}) {
  if (NEVER_CUES.has(kind)) return false;
  if (kind === "enable") return true;
  if (!guard.enabled) return false;
  if (guard.shield) return false;
  if (guard.privacy && !PRIVACY_OK.has(kind)) return false;
  return true;
}

export function createSfxEngine() {
  let ctx = null;
  let master = null;
  let limiter = null;
  let noiseBuf = null;
  let enabled = false;
  let lastKeyAt = null;
  let purrNodes = null;
  let purrActive = false;
  let deviceTimer = 0;
  let devicesWatched = false;
  let toggleSeq = 0;
  let readyPromise = Promise.resolve(null);
  const guards = { privacy: false, shield: false };
  const resumeMap = new WeakMap();
  const cueAt = new Map();
  const heardTurns = [];

  function guardState() {
    return { enabled, privacy: !!guards.privacy, shield: !!guards.shield };
  }

  function canPlay(kind) {
    return cueAllowed(kind, guardState());
  }

  function nowMs() {
    try {
      if (typeof performance !== "undefined" && typeof performance.now === "function") return performance.now();
    } catch { /* performance 不可用时退回墙上时钟 */ }
    return Date.now();
  }

  function getAudioContextCtor() {
    if (typeof globalThis === "undefined") return null;
    return globalThis.AudioContext || globalThis.webkitAudioContext || null;
  }

  function setAudioParam(param, value) {
    if (param && typeof param === "object" && "value" in param) param.value = value;
  }

  function takeCue(key, windowMs) {
    const now = nowMs();
    if (cueAt.has(key) && now - cueAt.get(key) < windowMs) return false;
    cueAt.set(key, now);
    return true;
  }

  function takeTurn(kind, toolId, turnToken) {
    const token = String(turnToken || "");
    const id = String(toolId || "");
    if (token) {
      const key = `${kind}:${id}:${token}`;
      if (heardTurns.includes(key)) return false;
      heardTurns.push(key);
      if (heardTurns.length > 64) heardTurns.shift();
      return true;
    }
    return takeCue(`${kind}:${id || "*"}`, 2500);
  }

  function releasePurrNodes(nodes) {
    if (!nodes) return;
    if (nodes.cleanupTimer) {
      clearTimeout(nodes.cleanupTimer);
      nodes.cleanupTimer = null;
    }
    const oscs = [nodes.carrier, nodes.sub, nodes.lfo, ...(nodes.harmonics || [])];
    for (const osc of oscs) {
      try { osc.stop(); } catch { /* 已停止 */ }
    }
    const extras = [
      nodes.carrier, nodes.sub, nodes.subGain, nodes.lfo, nodes.lfoDepth,
      nodes.amGain, nodes.lpf, nodes.env, nodes.trem, nodes.tremDepth, nodes.harmEnv,
      ...(nodes.harmGains || []),
    ];
    for (const node of extras) {
      try { node?.disconnect(); } catch { /* 已断开 */ }
    }
  }

  function silencePurr() {
    purrActive = false;
    const nodes = purrNodes;
    purrNodes = null;
    releasePurrNodes(nodes);
  }

  function stopPurr({ immediate = false } = {}) {
    purrActive = false;
    const nodes = purrNodes;
    purrNodes = null;
    if (!nodes) return;
    if (immediate || !ctx || ctx.state !== "running") {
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
      if (nodes.harmEnv?.gain) {
        nodes.harmEnv.gain.cancelScheduledValues?.(t0);
        const harmVal = Math.max(0.0001, Number(nodes.harmEnv.gain.value) || 0.0001);
        nodes.harmEnv.gain.setValueAtTime(harmVal, t0);
        nodes.harmEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + fadeOutSec);
      }
      const stopAt = t0 + fadeOutSec + 0.03;
      for (const osc of [nodes.carrier, nodes.sub, nodes.lfo, ...(nodes.harmonics || [])]) {
        try { osc.stop(stopAt); } catch { /* 节点已结束 */ }
      }
      nodes.cleanupTimer = setTimeout(() => {
        nodes.cleanupTimer = null;
        releasePurrNodes(nodes);
      }, Math.round((fadeOutSec + 0.08) * 1000));
    } catch {
      releasePurrNodes(nodes);
    }
  }

  function dropContext(old) {
    if (!old) return;
    try {
      if (typeof old.close === "function") {
        const ret = old.close();
        if (ret && typeof ret.catch === "function") ret.catch(() => {});
      }
    } catch { /* close 失败也不要冒泡 */ }
  }

  function detachGraph() {
    const stale = ctx;
    ctx = null;
    master = null;
    limiter = null;
    noiseBuf = null;
    silencePurr();
    dropContext(stale);
  }

  function reviveIfDead() {
    if (!ctx) return;
    if (ctx.state !== "interrupted" && ctx.state !== "closed") return;
    detachGraph();
  }

  function bindState(audio) {
    if (!audio || typeof audio.addEventListener !== "function") return;
    try {
      audio.addEventListener("statechange", () => {
        try {
          if (ctx !== audio || !enabled) return;
          if (audio.state === "interrupted" || audio.state === "closed") {
            detachGraph();
            createContext();
          }
        } catch { /* 状态回调不能拖垮界面 */ }
      });
    } catch { /* 旧实现没有 statechange */ }
  }

  function createContext() {
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) return null;
    try {
      const audio = new AudioCtx();
      const gain = audio.createGain();
      gain.gain.value = MASTER_GAIN;
      let comp = null;
      try {
        if (typeof audio.createDynamicsCompressor === "function") {
          comp = audio.createDynamicsCompressor();
          setAudioParam(comp.threshold, LIMITER_THRESHOLD_DB);
          setAudioParam(comp.knee, 10);
          setAudioParam(comp.ratio, 8);
          setAudioParam(comp.attack, 0.003);
          setAudioParam(comp.release, 0.12);
          gain.connect(comp);
          comp.connect(audio.destination);
        } else {
          gain.connect(audio.destination);
        }
      } catch {
        comp = null;
        try { gain.connect(audio.destination); } catch { /* 目的地不可用 */ }
      }
      let buf = null;
      try {
        const len = Math.max(1, Math.floor((audio.sampleRate || 48000) * 0.045));
        buf = audio.createBuffer(1, len, audio.sampleRate || 48000);
        const ch = buf.getChannelData(0);
        for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.28));
      } catch {
        buf = null;
      }
      ctx = audio;
      master = gain;
      limiter = comp;
      noiseBuf = buf;
      bindState(audio);
      return audio;
    } catch {
      ctx = null;
      master = null;
      limiter = null;
      noiseBuf = null;
      return null;
    }
  }

  function kickResume(audio) {
    if (!audio || typeof audio.resume !== "function") return Promise.resolve("skip");
    const cached = resumeMap.get(audio);
    if (cached) return cached;
    const job = new Promise((resolve) => {
      let settled = false;
      const finish = (tag) => {
        if (settled) return;
        settled = true;
        resolve(tag);
      };
      const recover = () => {
        try {
          if (ctx === audio) {
            detachGraph();
            createContext();
          }
        } catch { /* 重建失败留到下一次播放再试 */ }
      };
      try {
        Promise.resolve()
          .then(() => audio.resume())
          .then(() => {
            if (!audio || audio.state === "interrupted" || audio.state === "closed") recover();
            finish(ctx && ctx.state === "running" ? "running" : (audio.state || "unknown"));
          })
          .catch(() => {
            recover();
            finish("rebuilt");
          });
      } catch {
        recover();
        finish("rebuilt");
      }
      setTimeout(() => finish("timeout"), 800);
    }).finally(() => {
      if (resumeMap.get(audio) === job) resumeMap.delete(audio);
    });
    resumeMap.set(audio, job);
    return job;
  }

  function watchDevices() {
    if (devicesWatched) return;
    const md = globalThis.navigator?.mediaDevices;
    if (!md || typeof md.addEventListener !== "function") return;
    devicesWatched = true;
    try {
      md.addEventListener("devicechange", () => {
        if (!enabled) return;
        clearTimeout(deviceTimer);
        deviceTimer = setTimeout(() => {
          deviceTimer = 0;
          try {
            if (!enabled || !ctx) return;
            detachGraph();
            createContext();
            if (ctx && ctx.state === "suspended") kickResume(ctx);
          } catch { /* 设备切换不能抛到界面 */ }
        }, 30);
      });
    } catch {
      devicesWatched = false;
    }
  }

  function ensureContext() {
    if (!enabled) return null;
    try {
      let built = 0;
      while (built < 2) {
        if (ctx && ctx.state !== "interrupted" && ctx.state !== "closed") break;
        reviveIfDead();
        if (ctx && ctx.state !== "interrupted" && ctx.state !== "closed") break;
        createContext();
        built += 1;
        if (ctx && ctx.state !== "interrupted" && ctx.state !== "closed") break;
      }
      if (!ctx || ctx.state === "interrupted" || ctx.state === "closed") return null;
      watchDevices();
      return ctx;
    } catch {
      return null;
    }
  }

  /** 仅在上下文 running 时允许创建并排程普通互动节点；非 running（如 suspended）仅触发异步唤醒并丢弃本次事件。 */
  function ensureAudio() {
    const audio = ensureContext();
    if (!audio) return null;
    if (audio.state !== "running") {
      if (audio.state === "suspended") kickResume(audio);
      return null;
    }
    return audio;
  }

  function playTone(freqStart, freqEnd, dur, type = "sine", vol = 0.25, delay = 0) {
    const audio = ensureAudio();
    if (!audio || !master || audio.state !== "running") return null;
    try {
      const span = Math.max(0.02, dur);
      const t0 = audio.currentTime + Math.max(0, delay);
      const osc = audio.createOscillator();
      const g = audio.createGain();
      osc.type = type;
      const startHz = Math.max(40, freqStart);
      const endHz = Math.max(40, freqEnd);
      osc.frequency.setValueAtTime(startHz, t0);
      if (endHz !== startHz) osc.frequency.exponentialRampToValueAtTime(endHz, t0 + span);
      const attack = Math.min(0.014, span * 0.3);
      const hold = Math.min(0.045, Math.max(0, span - attack - 0.02));
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + attack);
      if (hold > 0.008) g.gain.linearRampToValueAtTime(Math.max(0.0001, vol * 0.86), t0 + attack + hold);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + span);
      osc.connect(g);
      g.connect(master);
      osc.start(t0);
      osc.stop(t0 + span + 0.015);
      return osc;
    } catch {
      return null;
    }
  }

  function playEnableChime() {
    if (!enabled || !ctx || ctx.state !== "running" || !master) return;
    try {
      for (const note of ENABLE_CHIME) {
        playTone(note.hz, note.hz, note.dur, note.type, note.vol, note.delay);
      }
    } catch { /* 确认音失败不影响开关本身 */ }
  }

  function scheduleStops(nodes, stopAt) {
    for (const osc of [nodes.carrier, nodes.sub, nodes.lfo, ...(nodes.harmonics || [])]) {
      try { osc.stop(stopAt); } catch { /* 单次音已排程 */ }
    }
  }

  /** 低频 AM 呼噜 + 180/360/540Hz 中频泛音。低通只作用在低频支路，避免把泛音滤掉。 */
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
    const trem = audio.createGain();
    const tremDepth = audio.createGain();
    const harmEnv = audio.createGain();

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

    trem.gain.setValueAtTime(0.85, t0);
    tremDepth.gain.setValueAtTime(0.16, t0);
    harmEnv.gain.setValueAtTime(0.0001, t0);
    harmEnv.gain.linearRampToValueAtTime(0.48, t0 + fadeInSec);

    if (durationSec > 0) {
      const holdEnd = t0 + Math.max(fadeInSec + 0.02, durationSec - 0.14);
      env.gain.setValueAtTime(targetGain, holdEnd);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);
      harmEnv.gain.setValueAtTime(0.48, holdEnd);
      harmEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);
    }

    carrier.connect(amGain);
    sub.connect(subGain);
    subGain.connect(amGain);
    lfo.connect(lfoDepth);
    lfoDepth.connect(amGain.gain);
    amGain.connect(lpf);
    lpf.connect(env);
    env.connect(master);

    lfo.connect(tremDepth);
    tremDepth.connect(trem.gain);
    const harmonics = [];
    const harmGains = [];
    PURR_HARMONIC_HZ.forEach((hz, i) => {
      const osc = audio.createOscillator();
      const g = audio.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(hz, t0);
      g.gain.setValueAtTime(HARMONIC_WEIGHT[i] || 0.3, t0);
      osc.connect(g);
      g.connect(trem);
      harmonics.push(osc);
      harmGains.push(g);
    });
    trem.connect(harmEnv);
    harmEnv.connect(master);

    carrier.start(t0);
    sub.start(t0);
    lfo.start(t0);
    for (const osc of harmonics) osc.start(t0);

    const nodes = {
      carrier, sub, subGain, lfo, lfoDepth, amGain, lpf, env,
      trem, tremDepth, harmEnv, harmonics, harmGains, cleanupTimer: null,
    };
    if (durationSec > 0) scheduleStops(nodes, t0 + durationSec + 0.03);
    return nodes;
  }

  function startPurr() {
    if (!canPlay("purr")) return false;
    if (purrActive && purrNodes) return true;
    const audio = ensureAudio();
    if (!audio || !master) return false;
    try {
      purrNodes = createPurrChain(audio, 0.22, 0.2, 0);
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

    setGuards(next = {}) {
      guards.privacy = !!next.privacy;
      guards.shield = !!next.shield;
      if (guards.privacy || guards.shield) stopPurr();
    },

    setEnabled(next, opts) {
      const announce = opts?.announce !== false;
      const was = enabled;
      const seq = ++toggleSeq;
      enabled = !!next;
      if (!enabled) {
        clearTimeout(deviceTimer);
        deviceTimer = 0;
        stopPurr();
        return;
      }
      try {
        const audio = ensureContext();
        const shouldChime = !was && announce;
        if (!audio) return;
        if (audio.state === "suspended") {
          readyPromise = kickResume(audio).then(() => {
            if (seq === toggleSeq && shouldChime && enabled && !guards.privacy && !guards.shield && ctx && ctx.state === "running") {
              playEnableChime();
            }
            return ctx;
          }).catch(() => null);
          return;
        }
        if (audio.state === "running" && shouldChime) playEnableChime();
        readyPromise = Promise.resolve(ctx);
      } catch { /* 开启失败保持开关状态，下次播放再重建 */ }
    },

    whenReady() {
      try {
        return readyPromise || Promise.resolve(ensureContext());
      } catch {
        return Promise.resolve(null);
      }
    },

    startPurr,

    stopPurr,

    setPurrActive(active) {
      if (active) return startPurr();
      stopPurr();
      return false;
    },

    isPurrActive() {
      return purrActive;
    },

    playKey(label = "") {
      if (!canPlay("key")) return;
      const now = nowMs();
      if (lastKeyAt != null && now - lastKeyAt < 42) return;
      const audio = ensureAudio();
      if (!audio || !master) return;
      lastKeyAt = now;
      try {
        const code = String(label || "a").charCodeAt(0) || 97;
        const isDeep = label === "space" || label === "ret" || label === "del";
        const wobble = 1 + ((code % 5) - 2) * 0.012 + (Math.random() - 0.5) * 0.035;
        const wood = (isDeep ? 172 : 198 + (code % 6) * 9) * wobble;
        playTone(wood, wood * 0.78, isDeep ? 0.05 : 0.034, "triangle", isDeep ? 0.2 : 0.16);
        const click = Math.min(1800, Math.max(900, (isDeep ? 980 : 1040 + (code % 8) * 80) * wobble));
        playTone(click, click, 0.026, "sine", isDeep ? 0.12 : 0.18);
        if (noiseBuf) {
          const t0 = audio.currentTime;
          const src = audio.createBufferSource();
          src.buffer = noiseBuf;
          const bp = audio.createBiquadFilter();
          bp.type = "bandpass";
          bp.frequency.value = click;
          bp.Q.value = 0.9;
          const g = audio.createGain();
          g.gain.setValueAtTime(isDeep ? 0.08 : 0.1, t0);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.028);
          src.connect(bp);
          bp.connect(g);
          g.connect(master);
          src.start(t0);
        }
      } catch { /* 单次敲键失败忽略 */ }
    },

    playPet() {
      if (!canPlay("pet")) return;
      const audio = ensureAudio();
      if (!audio || !master) return;
      playTone(523.25, 659.25, 0.12, "sine", 0.2, 0);
      playTone(659.25, 783.99, 0.16, "triangle", 0.16, 0.06);
      try {
        createPurrChain(audio, 0.2, 0.06, 0.44);
      } catch {
        playTone(180, 160, 0.2, "sine", 0.16, 0.02);
      }
    },

    playTouch(part = "body") {
      if (!canPlay("touch")) return;
      if (!takeCue(`touch:${part}`, 80)) return;
      if (part === "ear") {
        playTone(720, 860, 0.07, "sine", 0.16, 0);
        playTone(360, 360, 0.1, "triangle", 0.12, 0.02);
        return;
      }
      playTone(180, 168, 0.09, "triangle", 0.18, 0);
      playTone(360, 340, 0.11, "sine", 0.14, 0.025);
    },

    playSwitch() {
      if (!canPlay("switch")) return;
      if (!takeCue("switch", 180)) return;
      playTone(466, 466, 0.07, "triangle", 0.18, 0);
      playTone(622, 622, 0.11, "sine", 0.15, 0.06);
    },

    playAiWait(toolId = "", turnToken = "") {
      if (!canPlay("ai-wait")) return;
      if (!takeTurn("ai-wait", toolId, turnToken)) return;
      playTone(784, 784, 0.11, "sine", 0.2, 0);
      playTone(1046.5, 1046.5, 0.16, "triangle", 0.16, 0.08);
    },

    playAiDone(toolId = "", turnToken = "") {
      if (!canPlay("ai-done")) return;
      if (!takeTurn("ai-done", toolId, turnToken)) return;
      playTone(523.25, 523.25, 0.12, "triangle", 0.26, 0);
      playTone(659.25, 659.25, 0.13, "triangle", 0.22, 0.05);
      playTone(783.99, 783.99, 0.16, "sine", 0.2, 0.1);
      playTone(1046.5, 1046.5, 0.2, "sine", 0.14, 0.15);
    },

    playMilestone() {
      if (!canPlay("milestone")) return;
      if (!takeCue("milestone", 2000)) return;
      playTone(523.25, 523.25, 0.08, "triangle", 0.18, 0);
      playTone(659.25, 659.25, 0.09, "triangle", 0.16, 0.05);
      playTone(783.99, 783.99, 0.14, "sine", 0.14, 0.1);
    },

    playGrumpy() {
      if (!canPlay("grumpy")) return;
      playTone(320, 160, 0.14, "triangle", 0.26, 0);
    },
  };
}
