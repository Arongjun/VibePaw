import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { assertVisibleCursorFrame, renderStateFramesPngBase64, renderStateVerticalStripPngBase64 } from "../src/cursor/pack-builder.js";

test("Mac installer has two drag targets and a Finder-window-sized PNG", () => {
  const base = new URL("../src-tauri/", import.meta.url);
  const { bundle } = JSON.parse(readFileSync(new URL("tauri.conf.json", base)));
  const { dmg } = bundle.macOS;
  const png = readFileSync(new URL(dmg.background, base));
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [dmg.windowSize.width, dmg.windowSize.height]);
  assert.equal(dmg.appPosition.y, dmg.applicationFolderPosition.y);
  assert.ok(dmg.applicationFolderPosition.x - dmg.appPosition.x >= 240);
  assert.ok(dmg.appPosition.x >= 100 && dmg.applicationFolderPosition.x <= dmg.windowSize.width - 100);
});

test("reject completely invisible cursor frames, not thin or black artwork", () => {
  for (const pixels of [[255, 255, 255, 0], [0, 0, 0, 0]]) {
    assert.throws(() => assertVisibleCursorFrame({ getImageData: () => ({ data: pixels }) }, 32, "arrow", 2), /arrow.*3/);
  }
  assert.doesNotThrow(() => assertVisibleCursorFrame({ getImageData: () => ({ data: [0, 0, 0, 1] }) }, 32, "arrow", 0));
});

test("Windows frames and macOS strips never export a reused canvas's stale pixels", () => {
  let frameAlpha = 0, encoded = 0;
  const frame = {
    width: 32, height: 32,
    getContext: () => ({clearRect: () => { frameAlpha = 0; }, getImageData: () => ({ data: [0, 0, 0, frameAlpha] })}),
    toDataURL: () => { encoded++; return "data:image/png;base64,fixture"; },
  };
  const strip = {
    width: 32, height: 64,
    getContext: () => ({clearRect() {}, drawImage() {}}),
    toDataURL: frame.toDataURL,
  };
  const faulty = (_ctx, _state, frameIndex) => { if (frameIndex === 0) frameAlpha = 180; };
  assert.throws(() => renderStateFramesPngBase64(faulty, "arrow", 32, 2, frame), /arrow.*2/);
  assert.equal(encoded, 1);
  assert.throws(() => renderStateVerticalStripPngBase64(faulty, "arrow", 32, 2, {strip, frame}), /arrow.*2/);
  assert.equal(encoded, 1, "invalid macOS strip must not be encoded at all");
});
