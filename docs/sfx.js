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
export const DEFAULT_KEY_PACK = "wood";
export const KEY_SOUND_PACKS = Object.freeze([
  Object.freeze({ id: "wood", name: "原木轻敲", desc: "温润低回弹木质键感" }),
  Object.freeze({ id: "mahjong", name: "麻将音", desc: "清脆厚实 Hifi 麻将轴" }),
  Object.freeze({ id: "raindrop", name: "雨滴声", desc: "轻柔水珠滴落质感" }),
  Object.freeze({ id: "brown", name: "机械茶轴", desc: "轻微段落双脉冲手感" }),
  Object.freeze({ id: "blue", name: "机械青轴", desc: "清脆明亮 Clicky 段落" }),
  Object.freeze({ id: "typewriter", name: "打字机", desc: "金属击锤，回车叮铃！" }),
]);
const VALID_KEY_PACKS = new Set(KEY_SOUND_PACKS.map((p) => p.id));

export function normalizeKeyPack(id) {
  const s = String(id || "").trim().toLowerCase();
  return VALID_KEY_PACKS.has(s) ? s : DEFAULT_KEY_PACK;
}

const ENABLE_CHIME = [
  { hz: 520, dur: 0.09, delay: 0, type: "sine", vol: 0.34 },
  { hz: 780, dur: 0.1, delay: 0.07, type: "triangle", vol: 0.3 },
  { hz: 1040, dur: 0.14, delay: 0.14, type: "sine", vol: 0.26 },
];
const HARMONIC_WEIGHT = [0.62, 0.78, 0.4];
const NEVER_CUES = new Set(["pointer", "drag"]);
const PRIVACY_OK = new Set(["ai-done", "ai-wait", "enable", "reminder"]);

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
  let chimeSeq = 0;
  let readyPromise = Promise.resolve(null);
  let keyPack = DEFAULT_KEY_PACK;
  let quietMode = false;
  const guards = { privacy: false, shield: false };
  const resumeMap = new WeakMap();
  const cueAt = new Map();
  const heardTurns = [];
  const sampleCache = new Map(); // url -> AudioBuffer | "loading" | "err"
  let sampleCtx = null;

  function clearSampleCacheIfCtxChanged(audio) {
    if (sampleCtx !== audio) {
      sampleCtx = audio;
      sampleCache.clear();
    }
  }

  function playSampleUrl(audio, url, vol = 0.72, rateJitter = 0.03) {
    if (!audio || !master || audio.state !== "running" || typeof fetch !== "function" || typeof audio.decodeAudioData !== "function") {
      return false;
    }
    clearSampleCacheIfCtxChanged(audio);
    const cached = sampleCache.get(url);
    if (cached && cached !== "loading" && cached !== "err") {
      try {
        const src = audio.createBufferSource();
        src.buffer = cached;
        if (src.playbackRate && rateJitter > 0) {
          src.playbackRate.value = 1 + (Math.random() * 2 - 1) * rateJitter;
        }
        const g = audio.createGain();
        g.gain.setValueAtTime(vol, audio.currentTime);
        src.connect(g);
        g.connect(master);
        src.start(audio.currentTime);
        return true;
      } catch {
        return false;
      }
    }
    if (!cached) {
      sampleCache.set(url, "loading");
      fetch(url)
        .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error("404"))))
        .then((buf) => audio.decodeAudioData(buf.slice(0)))
        .then((decoded) => {
          if (sampleCtx === audio) sampleCache.set(url, decoded);
        })
        .catch(() => {
          if (sampleCtx === audio) sampleCache.set(url, "err");
        });
    }
    return false;
  }

  function preloadKeyPackSamples(packId) {
    const audio = ctx;
    if (!audio || packId === "wood" || typeof fetch !== "function" || typeof audio.decodeAudioData !== "function") return;
    const files = ["key_1", "key_2", "key_3", "key_4", "key_5", "key_6", "space_1", "space_2", "enter_1", "enter_2"];
    for (const f of files) {
      const url = `assets/sounds/kbd/${packId}/${f}.m4a`;
      if (!sampleCache.has(url)) {
        sampleCache.set(url, "loading");
        fetch(url)
          .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error("404"))))
          .then((buf) => audio.decodeAudioData(buf.slice(0)))
          .then((decoded) => { if (sampleCtx === audio) sampleCache.set(url, decoded); })
          .catch(() => { if (sampleCtx === audio) sampleCache.set(url, "err"); });
      }
    }
  }

  function guardState() {
    return { enabled, privacy: !!guards.privacy, shield: !!guards.shield };
  }

  function canPlay(kind) {
    if (quietMode && kind !== "enable") return false;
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
    if (!audio || typeof audio.resume !== "function") return Promise.resolve(null);
    const cached = resumeMap.get(audio);
    if (cached) return cached;
    const recover = () => {
      try {
        if (ctx === audio) {
          detachGraph();
          createContext();
        }
      } catch { /* 重建失败留到下一次播放再试 */ }
      return null;
    };
    const job = Promise.resolve()
      .then(() => audio.resume())
      .then(() => {
        if (audio.state === "interrupted" || audio.state === "closed") return recover();
        return audio;
      })
      .catch(recover)
      .finally(() => resumeMap.delete(audio));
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
      if (guards.privacy || guards.shield) {
        // Clearing a guard must not revive a chime canceled during resume.
        chimeSeq += 1;
        stopPurr();
      }
    },

    setEnabled(next, opts) {
      const announce = opts?.announce !== false;
      const was = enabled;
      enabled = !!next;
      if (enabled !== was) chimeSeq += 1;
      const seq = chimeSeq;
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
          const settled = kickResume(audio).then((resumed) => {
            if (seq === chimeSeq && shouldChime && enabled && !guards.privacy && !guards.shield &&
                resumed === ctx && resumed?.state === "running") {
              playEnableChime();
            }
          });
          // Time out the UI wait, not the shared resume or its confirmation.
          let timer;
          const deadline = new Promise((resolve) => { timer = setTimeout(resolve, 800); });
          readyPromise = Promise.race([settled, deadline])
            .then(() => ctx, () => null)
            .finally(() => clearTimeout(timer));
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

    playKey(label = "", opts = null) {
      const preview = !!opts?.preview;
      if (!preview && !canPlay("key")) return;
      const now = nowMs();
      if (!preview && lastKeyAt != null && now - lastKeyAt < 42) return;
      const audio = preview ? (() => {
        const a = ctx || createContext();
        if (!a) return null;
        if (a.state === "suspended") kickResume(a);
        return a.state === "running" ? a : null;
      })() : ensureAudio();
      if (!audio || !master) return;
      if (!preview) lastKeyAt = now;
      const activePack = normalizeKeyPack(opts?.pack || keyPack);
      const emitNoise = (freq, q, dur, peak, delay = 0) => {
        if (!noiseBuf) return;
        const t0 = audio.currentTime + delay;
        const src = audio.createBufferSource();
        src.buffer = noiseBuf;
        const bp = audio.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = freq;
        bp.Q.value = q;
        const g = audio.createGain();
        g.gain.setValueAtTime(peak, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(bp);
        bp.connect(g);
        g.connect(master);
        src.start(t0);
      };
      try {
        const code = String(label || "a").charCodeAt(0) || 97;
        const isRet = label === "ret" || label === "enter";
        const isDeep = label === "space" || isRet || label === "del";
        const wobble = 1 + ((code % 5) - 2) * 0.012 + (Math.random() - 0.5) * 0.035;

        if (activePack !== "wood") {
          const sampleName = isRet
            ? `enter_${1 + (code % 2)}`
            : label === "space"
              ? `space_${1 + (code % 2)}`
              : `key_${1 + (Math.floor(Math.random() * 6) % 6)}`;
          const url = `assets/sounds/kbd/${activePack}/${sampleName}.m4a`;
          if (playSampleUrl(audio, url, isRet && activePack === "typewriter" ? 0.88 : 0.72, 0.035)) {
            return;
          }
        }

        if (activePack === "mahjong") {
          const bodyHz = (isDeep ? 390 : 470 + (code % 6) * 28) * wobble;
          playTone(bodyHz * 1.15, bodyHz * 0.72, isDeep ? 0.048 : 0.036, "triangle", isDeep ? 0.25 : 0.21);
          const snapHz = (isDeep ? 1420 : 1680 + (code % 7) * 65) * wobble;
          playTone(snapHz, snapHz * 0.85, 0.022, "sine", 0.16);
          emitNoise(snapHz, 1.8, 0.026, isDeep ? 0.13 : 0.11);
          return;
        }
        if (activePack === "raindrop") {
          const base = (isDeep ? 620 : 760 + (code % 9) * 58) * wobble;
          playTone(base * 0.82, base * 1.42, isDeep ? 0.078 : 0.062, "sine", isDeep ? 0.2 : 0.17);
          playTone(base * 1.9, base * 2.15, 0.035, "sine", 0.06, 0.014);
          return;
        }
        if (activePack === "brown") {
          const tactile = (isDeep ? 1120 : 1380 + (code % 6) * 70) * wobble;
          playTone(tactile, tactile * 0.9, 0.016, "triangle", 0.13, 0);
          playTone(isDeep ? 165 : 220 * wobble, 130, 0.042, "triangle", 0.19, 0.008);
          emitNoise(tactile * 1.08, 1.5, 0.024, 0.11, 0.007);
          return;
        }
        if (activePack === "blue") {
          const snap = (isDeep ? 2150 : 2580 + (code % 7) * 110) * wobble;
          playTone(snap, snap * 0.78, 0.018, "square", 0.09, 0);
          playTone(snap * 1.18, snap * 0.92, 0.015, "sine", 0.14, 0.007);
          playTone(isDeep ? 180 : 240, 140, 0.032, "triangle", 0.14, 0.009);
          emitNoise(snap, 2.4, 0.022, 0.14, 0);
          return;
        }
        if (activePack === "typewriter") {
          const strike = (isDeep ? 1750 : 2100 + (code % 6) * 120) * wobble;
          playTone(155 * wobble, 92, 0.044, "triangle", 0.22, 0);
          playTone(strike, strike * 0.68, 0.024, "sawtooth", 0.08, 0);
          emitNoise(strike * 1.12, 2.2, 0.03, 0.16, 0);
          if (isRet) {
            // 老式打字机回车清脆金属「叮！」
            playTone(2180, 2170, 0.36, "sine", 0.22, 0.02);
            playTone(4360, 4340, 0.24, "sine", 0.09, 0.02);
          }
          return;
        }

        // 默认 wood：保留原有温润木质参数（通过全部既有频段校验）
        const wood = (isDeep ? 172 : 198 + (code % 6) * 9) * wobble;
        playTone(wood, wood * 0.78, isDeep ? 0.05 : 0.034, "triangle", isDeep ? 0.2 : 0.16);
        const click = Math.min(1800, Math.max(900, (isDeep ? 980 : 1040 + (code % 8) * 80) * wobble));
        playTone(click, click, 0.026, "sine", isDeep ? 0.12 : 0.18);
        emitNoise(click, 0.9, 0.028, isDeep ? 0.08 : 0.1);
      } catch { /* 单次敲键失败忽略 */ }
    },

    setKeyPack(packId) {
      keyPack = normalizeKeyPack(packId);
      if (ctx) {
        clearSampleCacheIfCtxChanged(ctx);
        preloadKeyPackSamples(keyPack);
      }
      return keyPack;
    },

    getKeyPack() {
      return keyPack;
    },

    setQuietMode(on) {
      quietMode = !!on;
      if (quietMode) stopPurr();
      return quietMode;
    },

    isQuietMode() {
      return quietMode;
    },

    previewKeyPack(packId) {
      const target = normalizeKeyPack(packId || keyPack);
      const wasEnabled = enabled;
      if (!ctx) createContext();
      const audio = ctx;
      if (!audio) return false;
      const runDemo = () => {
        if (!ctx || ctx.state !== "running") return;
        this.playKey("a", { preview: true, pack: target });
        setTimeout(() => this.playKey("k", { preview: true, pack: target }), 110);
        setTimeout(() => this.playKey("ret", { preview: true, pack: target }), 230);
      };
      if (audio.state === "suspended") {
        kickResume(audio).then(() => runDemo());
      } else {
        runDemo();
      }
      void wasEnabled;
      return true;
    },

    playHeixiu(kind = "call") {
      if (!canPlay("touch")) return;
      if (!takeCue(`heixiu:${kind}`, 70)) return;
      const audio = ensureAudio();
      if (audio) {
        const map = {
          call: Math.random() < 0.5 ? "assets/sounds/heixiu/hx_talk1.m4a" : "assets/sounds/heixiu/hx_talk2.m4a",
          merge: "assets/sounds/heixiu/hx_slurp.m4a",
          explode: "assets/sounds/heixiu/hx_out.m4a",
          sneeze: "assets/sounds/heixiu/hx_sneeze.m4a",
          "bowling-hit": "assets/sounds/heixiu/hx_xiu.m4a",
          pop: `assets/sounds/fx/fx_hand_pop_${1 + Math.floor(Math.random() * 4)}.m4a`,
        };
        if (map[kind] && playSampleUrl(audio, map[kind], 0.76, 0.04)) return;
      }
      if (kind === "call") {
        playTone(540, 760, 0.08, "sine", 0.18, 0);
        playTone(680, 960, 0.1, "triangle", 0.16, 0.075);
      } else if (kind === "merge") {
        playTone(440, 440, 0.08, "triangle", 0.18, 0);
        playTone(554.37, 554.37, 0.09, "triangle", 0.18, 0.06);
        playTone(659.25, 659.25, 0.1, "sine", 0.18, 0.12);
        playTone(880, 880, 0.16, "sine", 0.2, 0.18);
      } else if (kind === "explode") {
        [620, 740, 880, 1046.5].forEach((hz, i) => {
          playTone(hz * 0.85, hz * 1.12, 0.07, "sine", 0.16, i * 0.03);
        });
      } else if (kind === "sneeze") {
        playTone(820, 320, 0.11, "triangle", 0.2, 0);
        playTone(520, 260, 0.09, "sine", 0.14, 0.03);
      } else if (kind === "bowling-hit") {
        playTone(420, 250, 0.075, "triangle", 0.2, 0);
        playTone(1240, 960, 0.04, "sine", 0.13, 0);
      } else if (kind === "pop") {
        playTone(320, 790, 0.085, "sine", 0.18, 0);
      } else if (kind === "grumpy") {
        playTone(320, 165, 0.12, "triangle", 0.22, 0);
      } else {
        playTone(620, 760, 0.065, "sine", 0.14, 0);
      }
    },

    playCatVoice(kind = "meow") {
      if (!canPlay("touch")) return;
      if (!takeCue(`cat:${kind}`, 120)) return;
      const audio = ensureAudio();
      if (!audio) return;
      const map = {
        meow: "assets/sounds/cat/cat_meow.m4a",
        surprise: "assets/sounds/cat/cat_surprise.m4a",
        tilt: "assets/sounds/cat/cat_tilt.m4a",
        yawn: "assets/sounds/cat/cat_yawn.m4a",
        lift: "assets/sounds/cat/cat_lift.m4a",
        wake_up: "assets/sounds/cat/cat_wake_up.m4a",
        wake_stretch: "assets/sounds/cat/cat_wake_stretch.m4a",
        eat: "assets/sounds/fx/fx_eat.m4a",
        chew: "assets/sounds/fx/fx_chew.m4a",
        hand_rub: `assets/sounds/fx/fx_hand_rub_${1 + Math.floor(Math.random() * 4)}.m4a`,
        hand_sq: `assets/sounds/fx/fx_hand_sq_${1 + Math.floor(Math.random() * 3)}.m4a`,
        hand_pop: `assets/sounds/fx/fx_hand_pop_${1 + Math.floor(Math.random() * 4)}.m4a`,
      };
      const url = map[kind];
      if (url && playSampleUrl(audio, url, 0.72, 0.03)) return;
      if (kind === "meow" || kind === "tilt") playTone(560, 740, 0.09, "sine", 0.16, 0);
      else if (kind === "surprise") playTone(760, 980, 0.08, "triangle", 0.16, 0);
    },

    playReminder() {
      if (!canPlay("reminder")) return;
      if (!takeCue("reminder", 1200)) return;
      playTone(659.25, 659.25, 0.12, "sine", 0.2, 0);
      playTone(880, 880, 0.14, "triangle", 0.18, 0.09);
      playTone(1174.66, 1174.66, 0.22, "sine", 0.16, 0.18);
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
