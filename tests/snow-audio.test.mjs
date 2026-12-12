// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import test from "node:test";
import {
  AUDIO_VOLUME_DEFAULT,
  CHIME_ATTACK,
  CHIME_DECAY,
  CHIME_GAIN,
  CHIME_GAP,
  CHIME_NOTES,
  CHIME_PARTIAL,
  CRUNCH_COOLDOWN_MS,
  CRUNCH_FREQ,
  CRUNCH_GAIN,
  CRUNCH_MS,
  CRUNCH_Q,
  HARD_LIMIT,
  JINGLE_ATTACK,
  JINGLE_DECAY,
  JINGLE_DURATION,
  JINGLE_F0,
  JINGLE_GAIN,
  JINGLE_NOTES,
  JINGLE_PARTIALS,
  SANTA_ATTACK,
  SANTA_CHIME_NOTES,
  SANTA_DECAY,
  SANTA_DURATION,
  SANTA_GAIN,
  SANTA_PARTIALS,
  SANTA_SPARKLE,
  attackDecayGain,
  createSnowAudio,
  crunchAllowed,
  hardLimit,
  sampleChime,
  sampleJingle,
  sampleSantaArrival,
} from "../src/snow-audio.js";

test("jingle and santa scores match the synthesized bell recipe", () => {
  assert.equal(JINGLE_F0, 659.25);
  assert.equal(JINGLE_DURATION, 2.1);
  assert.deepEqual(JINGLE_NOTES.map((note) => [note.startSec, note.durSec]), [
    [0, 0.24],
    [0.3, 0.24],
    [0.6, 0.36],
    [1.08, 0.24],
    [1.38, 0.24],
    [1.68, 0.36],
  ]);
  assert.deepEqual(JINGLE_PARTIALS.map((part) => [part.ratio, part.gain]), [
    [1, 1],
    [2.03, 0.38],
    [3.91, 0.18],
  ]);
  assert.equal(JINGLE_ATTACK, 0.008);
  assert.equal(JINGLE_DECAY, 7);
  assert.equal(JINGLE_GAIN, 0.11);
  assert.equal(attackDecayGain(0, 0.24, JINGLE_ATTACK, JINGLE_DECAY), 0);
  assert.equal(attackDecayGain(-1, 0.24, JINGLE_ATTACK, JINGLE_DECAY), 0);
  const opened = attackDecayGain(0.008, 0.24, JINGLE_ATTACK, JINGLE_DECAY);
  assert.ok(Math.abs(opened - Math.exp(-7 * 0.008 / 0.24)) < 1e-12);
  assert.equal(sampleJingle(0, 1), 0);

  assert.equal(SANTA_DURATION, 2.4);
  assert.deepEqual(SANTA_CHIME_NOTES.map((note) => [note.startSec, note.durSec, note.freqHz]), [
    [0, 0.45, 523.25],
    [0.14, 0.45, 659.25],
    [0.28, 0.5, 783.99],
    [0.42, 0.65, 1046.5],
    [0.62, 0.85, 1318.51],
    [0.95, 0.35, 783.99],
    [1.12, 0.4, 1046.5],
    [1.3, 0.85, 1567.98],
  ]);
  assert.deepEqual(SANTA_PARTIALS.map((part) => [part.ratio, part.gain]), [
    [1, 1],
    [2.01, 0.36],
    [3.96, 0.16],
  ]);
  assert.equal(SANTA_ATTACK, 0.006);
  assert.equal(SANTA_DECAY, 5.2);
  assert.equal(SANTA_GAIN, 0.1);
  assert.deepEqual(SANTA_SPARKLE.map((tone) => [tone.freq, tone.gain]), [
    [2637, 0.018],
    [3136, 0.014],
  ]);
  for (let t = 0; t <= 3; t += 0.01) {
    const sample = sampleSantaArrival(t, 1);
    assert.ok(sample <= HARD_LIMIT + 1e-12);
    assert.ok(sample >= -HARD_LIMIT - 1e-12);
  }
  assert.equal(hardLimit(1.4), 0.85);
  assert.equal(hardLimit(-2), -0.85);
  assert.equal(hardLimit(0.2), 0.2);

  assert.deepEqual(CHIME_NOTES, [783.99, 987.77, 1318.51]);
  assert.equal(CHIME_GAP, 0.075);
  assert.equal(CHIME_ATTACK, 0.005);
  assert.equal(CHIME_DECAY, 0.26);
  assert.equal(CHIME_GAIN, 0.07);
  assert.equal(CHIME_PARTIAL.ratio, 2);
  assert.equal(CHIME_PARTIAL.gain, 0.22);
  assert.ok(Math.abs(sampleChime(0.005, 1)) > 0);

  assert.equal(CRUNCH_MS, 65);
  assert.equal(CRUNCH_FREQ, 1800);
  assert.equal(CRUNCH_Q, 1.4);
  assert.equal(CRUNCH_GAIN, 0.05);
  assert.equal(CRUNCH_COOLDOWN_MS, 120);
  assert.equal(crunchAllowed(120, 0), true);
  assert.equal(crunchAllowed(119, 0), false);
});

test("audio stays silent until enabled and never throws when Web Audio is missing", () => {
  const audio = createSnowAudio();
  assert.equal(audio.audioEnabled, false);
  assert.equal(audio.audioVolume, AUDIO_VOLUME_DEFAULT);
  const previous = globalThis.AudioContext;
  let constructed = 0;
  globalThis.AudioContext = class FakeAudio {
    constructor() {
      constructed += 1;
    }
  };
  try {
    assert.equal(audio.playJingle(), false);
    assert.equal(audio.playSantaArrival(), false);
    assert.equal(audio.playChime(), false);
    assert.equal(audio.playSnowCrunch(), false);
    assert.equal(constructed, 0);
    audio.setEnabled(true);
    assert.equal(audio.audioEnabled, true);
    assert.equal(audio.playJingle(), false);
    assert.equal(audio.playSantaArrival(), false);
    assert.doesNotThrow(() => audio.playChime());
    assert.ok(constructed >= 1);
  } finally {
    if (previous === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = previous;
  }

  const bare = createSnowAudio();
  bare.setEnabled(true);
  const held = globalThis.AudioContext;
  delete globalThis.AudioContext;
  const heldWebkit = globalThis.webkitAudioContext;
  delete globalThis.webkitAudioContext;
  try {
    assert.equal(bare.playJingle(), false);
    assert.equal(bare.playSantaArrival(), false);
    assert.equal(bare.playSnowCrunch(), false);
  } finally {
    if (held) globalThis.AudioContext = held;
    if (heldWebkit) globalThis.webkitAudioContext = heldWebkit;
  }
  bare.setVolume(2);
  assert.equal(bare.audioVolume, 1);
  bare.setVolume(Number.NaN);
  assert.equal(bare.audioVolume, 1);
});
