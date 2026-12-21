// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  ENABLE_CHIME_HZ,
  LIMITER_THRESHOLD_DB,
  MASTER_GAIN,
  PURR_HARMONIC_HZ,
  PURR_MODULATION_HZ,
  createSfxEngine,
  cueAllowed,
} from "../src/sfx.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function installAudio(hooks = {}) {
  const prevAudio = globalThis.AudioContext;
  const prevWebkit = globalThis.webkitAudioContext;
  const oscs = [];
  const gains = [];
  const filters = [];
  const comps = [];
  const bufferSources = [];
  const contexts = [];

  class Param {
    constructor(value = 0) {
      this.value = value;
      this.events = [];
    }
    setValueAtTime(value) { this.value = value; this.events.push(["set", value]); }
    linearRampToValueAtTime(value) { this.value = value; this.events.push(["lin", value]); }
    exponentialRampToValueAtTime(value) { this.value = value; this.events.push(["exp", value]); }
    cancelScheduledValues() { this.events.push(["cancel"]); }
  }

  class MockAudioContext {
    constructor() {
      this.currentTime = 1;
      this.sampleRate = 48000;
      this.state = "running";
      this.destination = { kind: "dest" };
      this.closed = false;
      if (hooks.configure) hooks.configure(this, contexts.length);
      contexts.push(this);
    }
    createGain() {
      const node = { gain: new Param(1), connect() {}, disconnect() {} };
      gains.push(node);
      return node;
    }
    createOscillator() {
      const node = {
        type: "sine",
        frequency: new Param(440),
        startedAt: null,
        stoppedAt: null,
        connect() {},
        disconnect() {},
        start(t) { this.startedAt = t; },
        stop(t) { this.stoppedAt = t ?? this.startedAt; },
      };
      oscs.push(node);
      return node;
    }
    createBiquadFilter() {
      const node = {
        type: "lowpass",
        frequency: new Param(350),
        Q: new Param(1),
        connect() {},
        disconnect() {},
      };
      filters.push(node);
      return node;
    }
    createDynamicsCompressor() {
      const node = {
        threshold: new Param(-24),
        knee: new Param(30),
        ratio: new Param(12),
        attack: new Param(0.003),
        release: new Param(0.25),
        connect() {},
        disconnect() {},
      };
      comps.push(node);
      return node;
    }
    createBuffer(_ch, len) {
      const arr = new Float32Array(len);
      return { getChannelData: () => arr };
    }
    createBufferSource() {
      const node = {
        buffer: null,
        startedAt: null,
        stoppedAt: null,
        connect() {},
        start(t) { this.startedAt = t; },
        stop(t) { this.stoppedAt = t ?? this.startedAt; },
      };
      bufferSources.push(node);
      return node;
    }
    resume() {
      if (hooks.resume) return hooks.resume(this);
      this.state = "running";
      return Promise.resolve();
    }
    close() {
      if (hooks.close) return hooks.close(this);
      this.closed = true;
      this.state = "closed";
      return Promise.resolve();
    }
    addEventListener() {}
  }

  globalThis.AudioContext = MockAudioContext;
  delete globalThis.webkitAudioContext;
  return {
    oscs,
    gains,
    filters,
    comps,
    bufferSources,
    contexts,
    restore() {
      if (prevAudio !== undefined) globalThis.AudioContext = prevAudio;
      else delete globalThis.AudioContext;
      if (prevWebkit !== undefined) globalThis.webkitAudioContext = prevWebkit;
      else delete globalThis.webkitAudioContext;
    },
  };
}

function freqs(oscs) {
  return oscs.map((osc) => osc.frequency.value);
}

function hasHz(oscs, hz) {
  return oscs.some((osc) => {
    if (Math.abs(osc.frequency.value - hz) < 1e-6) return true;
    return osc.frequency.events?.some((event) => event[0] === "set" && Math.abs(event[1] - hz) < 1e-6);
  });
}

test("cue policy keeps pointer, drag, privacy, and the password shield quiet", () => {
  assert.equal(cueAllowed("pointer", { enabled: true }), false);
  assert.equal(cueAllowed("drag", { enabled: true }), false);
  assert.equal(cueAllowed("key", { enabled: true, privacy: true }), false);
  assert.equal(cueAllowed("pet", { enabled: true, privacy: true }), false);
  assert.equal(cueAllowed("touch", { enabled: true, shield: true }), false);
  assert.equal(cueAllowed("milestone", { enabled: true, shield: true }), false);
  assert.equal(cueAllowed("ai-done", { enabled: true, privacy: true }), true);
  assert.equal(cueAllowed("ai-wait", { enabled: true, privacy: true }), true);
  assert.equal(cueAllowed("ai-done", { enabled: true, shield: true }), false);
  assert.equal(cueAllowed("key", { enabled: false }), false);
  assert.equal(cueAllowed("enable", { enabled: false, privacy: true, shield: true }), true);
});

test("off to on plays a 520-780-1040Hz chime once, and a cold restore stays silent", () => {
  const mock = installAudio();
  try {
    assert.ok(MASTER_GAIN >= 0.48 && MASTER_GAIN <= 0.55);
    assert.ok(LIMITER_THRESHOLD_DB <= -14 && LIMITER_THRESHOLD_DB >= -18);
    const sfx = createSfxEngine();
    sfx.setEnabled(true, { announce: false });
    assert.equal(mock.oscs.length, 0);
    assert.ok(mock.gains.some((gain) => Math.abs(gain.gain.value - MASTER_GAIN) < 1e-6));
    assert.ok(mock.comps.some((comp) => comp.threshold.value === LIMITER_THRESHOLD_DB && comp.ratio.value >= 4));
    sfx.setEnabled(true);
    assert.equal(mock.oscs.length, 0, "repeating enabled must not chime again");

    sfx.setEnabled(false);
    sfx.setEnabled(true);
    for (const hz of ENABLE_CHIME_HZ) assert.ok(hasHz(mock.oscs, hz), `missing ${hz}Hz`);
    const notes = mock.oscs.filter((osc) => ENABLE_CHIME_HZ.includes(osc.frequency.value));
    const span = Math.max(...notes.map((osc) => osc.stoppedAt)) - Math.min(...notes.map((osc) => osc.startedAt));
    assert.ok(span >= 0.22 && span <= 0.32, `chime span ${span}s`);
    const again = mock.oscs.length;
    sfx.setEnabled(true);
    assert.equal(mock.oscs.length, again);
  } finally {
    mock.restore();
  }
});

test("enable chime still rings under privacy or shield, then interaction cues stay muted", () => {
  const mock = installAudio();
  try {
    const sfx = createSfxEngine();
    sfx.setGuards({ privacy: true, shield: true });
    sfx.setEnabled(true);
    assert.ok(hasHz(mock.oscs, 520));
    const afterChime = mock.oscs.length;
    sfx.playKey("a");
    sfx.playPet();
    sfx.playTouch("body");
    sfx.playSwitch();
    sfx.playMilestone();
    sfx.playAiDone("claude", "shield-turn");
    sfx.playGrumpy();
    assert.equal(mock.oscs.length, afterChime);

    sfx.setGuards({ privacy: true, shield: false });
    sfx.playKey("a");
    sfx.playPet();
    sfx.playMilestone();
    assert.equal(mock.oscs.length, afterChime);
    sfx.playAiDone("claude", "privacy-turn");
    sfx.playAiWait("claude", "privacy-wait");
    assert.ok(mock.oscs.length > afterChime);
  } finally {
    mock.restore();
  }
});

test("typing, purr, pet, touch, switch, AI, and milestone cues use audible mid frequencies", () => {
  const mock = installAudio();
  try {
    const sfx = createSfxEngine();
    sfx.setEnabled(true, { announce: false });

    sfx.playKey("a");
    const afterKey = mock.oscs.length;
    sfx.playKey("b");
    assert.equal(mock.oscs.length, afterKey, "key clicks stay throttled");
    const click = mock.filters.find((filter) => filter.type === "bandpass");
    assert.ok(click, "wood key click needs a bandpass");
    assert.ok(click.frequency.value >= 900 && click.frequency.value <= 1800);
    assert.ok(freqs(mock.oscs).some((hz) => hz >= 900 && hz <= 1800));
    assert.ok(freqs(mock.oscs).some((hz) => hz >= 140 && hz <= 280), "soft wood body");

    mock.oscs.length = 0;
    sfx.playKey("space");
    const deep = mock.filters.filter((filter) => filter.type === "bandpass").at(-1);
    assert.ok(deep.frequency.value >= 900 && deep.frequency.value <= 1800);

    assert.equal(sfx.startPurr(), true);
    for (const hz of PURR_HARMONIC_HZ) assert.ok(hasHz(mock.oscs, hz), `missing purr harmonic ${hz}`);
    assert.ok(hasHz(mock.oscs, PURR_MODULATION_HZ));
    assert.ok(mock.filters.some((filter) => filter.type === "lowpass" && filter.frequency.value <= 160));
    sfx.stopPurr({ immediate: true });

    mock.oscs.length = 0;
    sfx.playPet();
    for (const hz of PURR_HARMONIC_HZ) assert.ok(hasHz(mock.oscs, hz));
    const purr = mock.oscs.find((osc) => Math.abs(osc.frequency.value - PURR_MODULATION_HZ) < 1e-6);
    assert.ok(purr.stoppedAt > purr.startedAt + 0.3);

    mock.oscs.length = 0;
    sfx.playTouch("ear");
    assert.ok(hasHz(mock.oscs, 720));
    sfx.playTouch("body");
    assert.ok(hasHz(mock.oscs, 180));

    mock.oscs.length = 0;
    sfx.playSwitch();
    assert.ok(hasHz(mock.oscs, 466));
    assert.ok(hasHz(mock.oscs, 622));

    mock.oscs.length = 0;
    sfx.playAiDone("claude", "turn-a");
    const doneCount = mock.oscs.length;
    assert.ok(doneCount >= 4);
    sfx.playAiDone("claude", "turn-a");
    assert.equal(mock.oscs.length, doneCount, "same tool and turn must not retrigger");
    sfx.playAiDone("claude", "turn-b");
    assert.ok(mock.oscs.length > doneCount);
    sfx.playAiDone("codex", "turn-a");
    assert.ok(mock.oscs.length > doneCount + 4);

    mock.oscs.length = 0;
    sfx.playAiWait("orca", "wait-1");
    const waitCount = mock.oscs.length;
    sfx.playAiWait("orca", "wait-1");
    assert.equal(mock.oscs.length, waitCount);

    mock.oscs.length = 0;
    sfx.playMilestone();
    const cheer = mock.oscs.length;
    assert.ok(cheer >= 3);
    sfx.playMilestone();
    assert.equal(mock.oscs.length, cheer);
    sfx.playGrumpy();
    assert.ok(hasHz(mock.oscs, 320));
  } finally {
    mock.restore();
  }
});

test("interrupted, closed, resume failure, and device changes rebuild AudioContext without throwing", async () => {
  const interrupted = installAudio({
    configure(ctx, index) {
      if (index === 0) ctx.state = "interrupted";
    },
  });
  try {
    const sfx = createSfxEngine();
    assert.doesNotThrow(() => sfx.setEnabled(true, { announce: false }));
    assert.equal(interrupted.contexts.length, 2);
    assert.equal(interrupted.contexts[0].closed, true);
    assert.equal(interrupted.contexts[1].state, "running");
    interrupted.contexts[1].state = "closed";
    assert.doesNotThrow(() => sfx.playKey("a"));
    assert.ok(interrupted.contexts.length >= 3);
    assert.equal(interrupted.contexts[1].closed, true);
    assert.ok(interrupted.oscs.length > 0);
  } finally {
    interrupted.restore();
  }

  const failingClose = installAudio({
    configure(ctx, index) {
      if (index === 0) ctx.state = "interrupted";
    },
    close(ctx) {
      ctx.closeCalled = true;
      throw new Error("device busy");
    },
  });
  try {
    const sfx = createSfxEngine();
    assert.doesNotThrow(() => {
      sfx.setEnabled(true, { announce: false });
      sfx.playPet();
      sfx.playKey("a");
    });
    assert.equal(failingClose.contexts[0].closeCalled, true);
  } finally {
    failingClose.restore();
  }

  const rejected = installAudio({
    configure(ctx, index) {
      if (index === 0) ctx.state = "suspended";
    },
    resume() {
      return Promise.reject(new Error("output device removed"));
    },
  });
  try {
    const sfx = createSfxEngine();
    sfx.setEnabled(true, { announce: false });
    await sfx.whenReady();
    assert.equal(rejected.contexts.length, 2);
    assert.equal(rejected.contexts[0].closed, true);
    assert.equal(rejected.contexts[1].state, "running");
  } finally {
    rejected.restore();
  }

  const resumed = installAudio({
    configure(ctx, index) {
      if (index === 0) ctx.state = "suspended";
    },
    resume(ctx) {
      return new Promise((resolve) => {
        setTimeout(() => {
          ctx.state = "running";
          resolve();
        }, 15);
      });
    },
  });
  try {
    const sfx = createSfxEngine();
    sfx.setEnabled(true);
    assert.equal(resumed.oscs.length, 0, "wait for resume before the confirm chime");
    await sfx.whenReady();
    assert.ok(hasHz(resumed.oscs, 520));
    assert.ok(hasHz(resumed.oscs, 780));
    assert.ok(hasHz(resumed.oscs, 1040));
  } finally {
    resumed.restore();
  }

  const events = new Map();
  const nav = globalThis.navigator;
  const prevDevices = nav?.mediaDevices;
  const devices = {
    addEventListener(type, fn) { events.set(type, fn); },
  };
  try {
    Object.defineProperty(nav, "mediaDevices", { configurable: true, writable: true, value: devices });
  } catch {
    nav.mediaDevices = devices;
  }
  const routed = installAudio();
  try {
    const sfx = createSfxEngine();
    sfx.setEnabled(true, { announce: false });
    assert.equal(typeof events.get("devicechange"), "function");
    events.get("devicechange")();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(routed.contexts.length, 2);
    assert.equal(routed.contexts[0].closed, true);
    sfx.setEnabled(false);
  } finally {
    routed.restore();
    try {
      Object.defineProperty(nav, "mediaDevices", { configurable: true, writable: true, value: prevDevices });
    } catch {
      nav.mediaDevices = prevDevices;
    }
  }

  const prevAudio = globalThis.AudioContext;
  globalThis.AudioContext = class {
    constructor() { throw new Error("audio device unavailable"); }
  };
  try {
    const sfx = createSfxEngine();
    assert.doesNotThrow(() => {
      sfx.setEnabled(true);
      sfx.playKey("a");
      sfx.playPet();
      sfx.playAiDone("claude", "x");
      sfx.startPurr();
    });
    assert.equal(sfx.isEnabled(), true);
    assert.equal(sfx.startPurr(), false);
  } finally {
    globalThis.AudioContext = prevAudio;
  }
});

test("suspended context drops interaction cues without queuing nodes before privacy or shield", async () => {
  let resolveResume = null;
  let resumeCalls = 0;
  const suspended = installAudio({
    configure(ctx) {
      ctx.state = "suspended";
    },
    resume(ctx) {
      resumeCalls += 1;
      return new Promise((resolve) => {
        resolveResume = () => {
          ctx.state = "running";
          resolve();
        };
      });
    },
  });
  try {
    const sfx = createSfxEngine();
    sfx.setEnabled(true, { announce: false });
    const baseGains = suspended.gains.length;
    assert.equal(suspended.contexts[0].state, "suspended");

    sfx.playKey("a");
    sfx.playKey("space");
    sfx.playTouch("body");
    sfx.playPet();
    sfx.playSwitch();
    sfx.playAiDone("claude", "suspended-turn");
    sfx.playAiWait("claude", "suspended-wait");
    assert.equal(sfx.startPurr(), false);
    assert.equal(sfx.isPurrActive(), false);
    assert.equal(suspended.oscs.length, 0, "no oscillators queued while suspended");
    assert.equal(suspended.bufferSources.length, 0, "no buffer sources queued while suspended");
    assert.equal(suspended.filters.length, 0, "no filters queued while suspended");
    assert.equal(suspended.gains.length, baseGains, "no interaction gain nodes queued while suspended");
    await Promise.resolve();
    assert.ok(resumeCalls >= 1);

    sfx.setGuards({ privacy: true, shield: true });
    resolveResume();
    await sfx.whenReady();
    assert.equal(suspended.contexts[0].state, "running");
    assert.equal(suspended.oscs.length, 0, "resuming under privacy/shield must not replay queued key tones");
    assert.equal(suspended.bufferSources.length, 0, "resuming under privacy/shield must not replay queued noise clicks");
    assert.equal(suspended.gains.length, baseGains);

    sfx.setGuards({ privacy: false, shield: false });
    sfx.playKey("k");
    assert.ok(suspended.oscs.length > 0, "running context plays new keys normally after guards clear");
    assert.ok(suspended.bufferSources.length > 0);
  } finally {
    suspended.restore();
  }

  let finishGuardedResume = null;
  const guardedChime = installAudio({
    configure(ctx) {
      ctx.state = "suspended";
    },
    resume(ctx) {
      return new Promise((resolve) => {
        finishGuardedResume = () => {
          ctx.state = "running";
          resolve();
        };
      });
    },
  });
  try {
    const sfx = createSfxEngine();
    sfx.setEnabled(true);
    assert.equal(guardedChime.oscs.length, 0);
    await Promise.resolve();
    sfx.setGuards({ privacy: true, shield: false });
    finishGuardedResume();
    await sfx.whenReady();
    assert.equal(guardedChime.oscs.length, 0, "enable chime must re-check privacy after async resume");
  } finally {
    guardedChime.restore();
  }

  let finishShieldResume = null;
  const shieldChime = installAudio({
    configure(ctx) {
      ctx.state = "suspended";
    },
    resume(ctx) {
      return new Promise((resolve) => {
        finishShieldResume = () => {
          ctx.state = "running";
          resolve();
        };
      });
    },
  });
  try {
    const sfx = createSfxEngine();
    sfx.setEnabled(true);
    await Promise.resolve();
    sfx.setGuards({ privacy: false, shield: true });
    finishShieldResume();
    await sfx.whenReady();
    assert.equal(shieldChime.oscs.length, 0, "enable chime must re-check password shield after async resume");
  } finally {
    shieldChime.restore();
  }

  const stillSuspended = installAudio({
    configure(ctx) {
      ctx.state = "suspended";
    },
    resume() {
      return Promise.resolve();
    },
  });
  try {
    const sfx = createSfxEngine();
    sfx.setEnabled(true);
    await sfx.whenReady();
    assert.equal(stillSuspended.oscs.length, 0, "enable chime must not schedule if context never reaches running");
  } finally {
    stillSuspended.restore();
  }
});

for (const [scenario, change, expectedChime] of [
  ["repeated enable preserves one chime", (sfx) => sfx.setEnabled(true), ENABLE_CHIME_HZ],
  ["disabling cancels the chime", (sfx) => sfx.setEnabled(false), []],
  ["privacy cancels the chime", (sfx) => sfx.setGuards({ privacy: true }), []],
  ["password shield cancels the chime", (sfx) => sfx.setGuards({ shield: true }), []],
  ["clearing privacy does not revive the chime", (sfx) => {
    sfx.setGuards({ privacy: true });
    sfx.setGuards({});
  }, []],
  ["a replacement context does not inherit the chime", (sfx, audio) => {
    audio.state = "interrupted";
    sfx.setEnabled(true);
  }, []],
]) {
  test(`slow resume: ${scenario}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let resumeCalls = 0;
    const mock = installAudio({
      configure(audio, index) {
        if (index === 0) audio.state = "suspended";
      },
      resume(audio) {
        resumeCalls += 1;
        return new Promise((resolve) => {
          setTimeout(() => {
            audio.state = "running";
            resolve();
          }, 1050);
        });
      },
    });
    t.after(mock.restore);

    const sfx = createSfxEngine();
    sfx.setEnabled(true);
    const [audio] = mock.contexts;
    const baseGains = mock.gains.length;
    let ready = false;
    sfx.whenReady().then(() => { ready = true; });
    sfx.playKey("a");
    await setImmediate();

    t.mock.timers.tick(800);
    await setImmediate();
    assert.equal(ready, true, "the UI wait ends before the real resume");
    assert.equal(audio.state, "suspended");

    for (const key of ["b", "space", "ret"]) sfx.playKey(key);
    await setImmediate();
    assert.equal(resumeCalls, 1, "keys after the UI deadline must share the same resume");
    assert.equal(mock.oscs.length, 0);
    assert.equal(mock.bufferSources.length, 0);
    assert.equal(mock.filters.length, 0);
    assert.equal(mock.gains.length, baseGains);

    change(sfx, audio);
    t.mock.timers.tick(250);
    await setImmediate();
    assert.equal(audio.state, "running");
    assert.equal(resumeCalls, 1);
    assert.deepEqual(freqs(mock.oscs), expectedChime);
    assert.ok(mock.oscs.every((osc) => osc.startedAt !== null));
    assert.equal(mock.bufferSources.length, 0);
  });
}

test("desktop wiring keeps the sfx menu open, mutes drag, and leaves snow audio alone", () => {
  const app = read("src/app.js");
  const menu = read("src/pet-menu.js");
  const sfx = read("src/sfx.js");
  const keep = menu.slice(menu.indexOf("const KEEP_OPEN_ACTS"), menu.indexOf("]);", menu.indexOf("const KEEP_OPEN_ACTS")));
  assert.match(keep, /"sfx"/);
  assert.match(app, /sfx\.setEnabled\(S\.sfxEnabled,\s*\{\s*announce:\s*false\s*\}\)/);
  assert.match(app, /sfx\.setGuards\(\{\s*privacy:\s*!!S\.privacy,\s*shield:\s*!!S\.passwordShield\s*\}\)/);
  assert.match(app, /sfx\.playTouch\(hit\.part\)/);
  assert.match(app, /sfx\.playSwitch\(\)/);
  assert.match(app, /sfx\.playMilestone\(\)/);
  assert.match(app, /ev\.kind === "milestone" \|\| ev\.kind === "peak_kpm"/);
  assert.match(app, /sfx\.playAiDone\(/);
  assert.match(app, /sfx\.playAiWait\(/);

  const drag = app.slice(app.indexOf("function beginDrag()"), app.indexOf("function queueDragMove"));
  assert.equal(drag.includes("sfx."), false);
  const pointer = app.slice(app.indexOf('listen("pet-pointer"'), app.indexOf('window.addEventListener("mousemove"'));
  assert.equal(pointer.includes("sfx."), false);
  assert.equal(/snow/i.test(sfx), false);
  const toggle = app.slice(app.indexOf("function setSfxEnabled"), app.indexOf("let peekPopTimer"));
  assert.equal(/snow/i.test(toggle), false);
  assert.equal(/\b(alert|confirm|prompt)\s*\(/.test(sfx), false);
  assert.equal(/\binnerHTML\b/.test(sfx), false);
  assert.equal(sfx.includes("\u5976\u5a03"), false);
});


import { KEY_SOUND_PACKS, normalizeKeyPack } from "../src/sfx.js";

test("all 6 keyboard sound packs, quiet mode, Heixiu SFX, and real M4A audio files are valid", () => {
  assert.equal(KEY_SOUND_PACKS.length, 6);
  assert.equal(normalizeKeyPack("typewriter"), "typewriter");
  assert.equal(normalizeKeyPack("unknown"), "wood");

  // 验证真实转码的 M4A 音包与猫/小黑球语音全部存在
  for (const pack of ["mahjong", "raindrop", "brown", "blue", "typewriter"]) {
    for (const f of ["key_1.m4a", "space_1.m4a", "enter_1.m4a"]) {
      assert.ok(fs.existsSync(path.join(ROOT, "src/assets/sounds/kbd", pack, f)), `missing ${pack}/${f}`);
    }
  }
  for (const f of ["cat/cat_meow.m4a", "heixiu/hx_talk1.m4a", "heixiu/hx_sneeze.m4a", "heixiu/hx_slurp.m4a"]) {
    assert.ok(fs.existsSync(path.join(ROOT, "src/assets/sounds", f)), `missing sound ${f}`);
  }

  const mock = installAudio();
  try {
    const sfx = createSfxEngine();
    sfx.setEnabled(true, { announce: false });
    for (const pack of KEY_SOUND_PACKS) {
      sfx.setKeyPack(pack.id);
      assert.equal(sfx.getKeyPack(), pack.id);
      const before = mock.oscs.length;
      sfx.playKey("ret", { preview: true, pack: pack.id });
      assert.ok(mock.oscs.length > before, `pack ${pack.id} must synthesize sound`);
    }
    const beforeHeixiu = mock.oscs.length;
    sfx.playHeixiu("merge");
    sfx.playHeixiu("explode");
    sfx.playReminder();
    assert.ok(mock.oscs.length > beforeHeixiu);

    // 安静模式静音互动与提醒音效
    sfx.setQuietMode(true);
    const quietStart = mock.oscs.length;
    sfx.playKey("a");
    sfx.playHeixiu("call");
    sfx.playReminder();
    assert.equal(mock.oscs.length, quietStart);
    sfx.setQuietMode(false);
  } finally {
    mock.restore();
  }
});
