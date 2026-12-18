// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { HIT_BYTES, createPetContextPress, createVisibleHitReader, alphaHitAt } from "../src/pet-visible-click.js";
import { EDGE_RELEASE_GAP_DIP, planPetEdgeDock } from "../src/pet-edge-dock.js";
import {
  classifyPetRelease, createPetDragMotion, PET_SETTLE_DURATION_MS, PET_SETTLE_FRAMES,
} from "../src/pet-gesture.js";
import { createEdgePeekController } from "../src/pet/theme-kit.js";
import * as THREE from "../src/vendor/three.module.js";

const app = fs.readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
const monitor = (x, y, w, h, scaleFactor = 1, inset = {}) => ({
  position: { x, y }, size: { width: w, height: h }, scaleFactor,
  workArea: { position: { x: x + (inset.left || 0), y: y + (inset.top || 0) },
    size: { width: w - (inset.left || 0) - (inset.right || 0),
      height: h - (inset.top || 0) - (inset.bottom || 0) } },
});
const screen = monitor(0, 0, 1600, 1060, 1, { bottom: 40 });
const stage = { left: 0, top: 72, width: 560, height: 520 };
const body = { left: 126, top: 25, right: 432, bottom: 389 };
const debounce = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function harness(options = {}) {
  let now = 1000, seq = 0, x = options.x ?? 5, y = options.y ?? 100, deferred = options.deferred;
  const dpi = options.dpi ?? 1, monitorList = options.monitors || [screen];
  const timers = new Map(), raf = new Map(), hooks = {}, mouse = {}, global = {}, calls = [], anims = [];
  const S = { winScale: dpi, winPos: { x: x / dpi, y: y / dpi }, peekSide: options.side || null,
    peekViewport: options.viewport ?? (options.side ? { left: 0, top: 0, right: 1, bottom: 1 } : null),
    prePeekPos: options.restore, sfxEnabled: false, uiScale: 1, uiScaleTarget: 1 };
  const window = { addEventListener(k, cb) { global[k] = cb; } };
  const classNames = new Set();
  const document = { hidden: false, body: { classList: {
    toggle(name, active) { if (active) classNames.add(name); else classNames.delete(name); },
    remove(name) { classNames.delete(name); },
  } } };
  const source = options.legacy || app;
  const slices = [
    source.slice(source.indexOf('listen("pet-input"'), source.indexOf("// 浏览器预览/窗口内")),
    source.slice(source.indexOf("/* ---------------- 窗口内交互"), source.indexOf("function spawnHearts(")),
    source.slice(source.indexOf("let peekPopTimer"), source.indexOf("async function applyCustomTheme")),
  ];
  const vmState = vm.createContext({
    S, window, document, sessionPets: 0, BASE_W: 560, inputCheck: null,
    isObsMode: false, petReducedMotion: { matches: false, addEventListener() {} }, isMacPlatform: false,
    listen(k, cb) { hooks[k] = cb; },
    canvas: { addEventListener(k, cb) { mouse[k] = cb; } },
    canvas3d: { addEventListener() {}, hidden: false, getBoundingClientRect: () => stage,
      animate: (...args) => { anims.push(args); return { cancel() {} }; } },
    T: { window: {
      availableMonitors() { const p = deferred; deferred = null; return p || Promise.resolve(monitorList); },
      getCurrentWindow: () => ({
        innerPosition: () => Promise.resolve({ x, y }),
        outerPosition: () => Promise.resolve({ x, y }),
        scaleFactor: () => Promise.resolve(dpi),
      }),
    } },
    invoke: async (cmd, p) => {
      calls.push([cmd,p]);
      if (cmd === "move_window") { x = p.x * dpi; y = p.y * dpi; }
    },
    refreshWinPos: async () => { S.winPos = { x: x / dpi, y: y / dpi }; },
    getMonitorArea: async () => ({ x: 0, y: 0, w: 1600, h: 1020 }),
    performance: { now: () => now },
    setTimeout(cb, delay) { const id = ++seq; timers.set(id, { cb, at: now + delay }); return id; },
    clearTimeout: id => timers.delete(id),
    requestAnimationFrame(cb) { const id = ++seq; raf.set(id, cb); return id; },
    cancelAnimationFrame: id => raf.delete(id),
    SKIN: () => ({ live3d: true }),
    live: { hitTest: () => ({ part: "head", side: 1 }),
      peekFaceBounds: () => options.exposedFace || null,
      visiblePetBounds: () => options.missing ? null : (options.body || body) },
    HIT_BYTES, createPetContextPress, createVisibleHitReader, alphaHitAt,
    classifyPetRelease, createPetDragMotion, PET_SETTLE_DURATION_MS, PET_SETTLE_FRAMES, EDGE_RELEASE_GAP_DIP, planPetEdgeDock,
    releaseAllLiveKeys() {}, layoutTopHud() {}, wakeFrame() {}, syncHitShape() {}, updateMenuState() {},
    touchPresenceActivity() {}, hidePermissionTip() {}, trackFocusActivity() {}, isPeekingHidden: () => !!S.peekSide && !S.peekPopped,
    sfx: {}, stats: { recordPet() {} }, spawnHearts() {}, spawnStars() {},
    encourage: { onPetHead() {} }, buildEncourageContext() {}, getActiveSkinId() {},
    windowSizeForScale: () => ({ width: 560, height: 592 }),
    clampNum: (v, lo, hi) => Math.max(lo, Math.min(v, hi)),
  });
  vm.runInContext(slices.join("\n"), vmState);
  const down = () => mouse.mousedown({ button: 0, clientX: 150, clientY: 150 });
  return {
    S, calls, anims, classNames, down, point: () => [x, y],
    menuPeek: (side) => vm.runInContext(`setPeekMode(${JSON.stringify(side)})`, vmState),
    up: () => hooks["pet-input"]({ payload: { kind: "mouseup", button: "left" } }),
    localUp: () => global.mouseup({ button: 0 }),
    cancel: () => hooks["pet-input"]({ payload: { kind: "reset-pointer" } }),
    global: (x,y) => hooks["pet-pointer"]({ payload: { x,y } }),
    flush: () => { const work = [...raf.values()]; raf.clear(); for (const f of work) f(); },
    hold: () => { now += 310; for (const [id,t] of timers) { if (t.at <= now) { timers.delete(id); t.cb(); } } },
  };
}
function moves(h) { return h.calls.filter(([cmd]) => cmd === "move_window"); }
function drop(h) { h.down(); h.hold(); h.up(); h.localUp(); return debounce(); }

test("Windows release reads the visible body, not the transparent left or right window edge", async () => {
  for (const x of [5, 1035]) {
    const h = harness({ x });
    await drop(h);
    assert.equal(h.S.peekSide, null);
    assert.deepEqual(h.point(), [x,100]);
    assert.equal(moves(h).length, 0);
    assert.equal(h.calls.filter(([cmd]) => cmd === "sync_geometry").length, 1);
  }
});

test("ordinary move then mouseup still docks after visibly crossing the outer edge", async () => {
  for (const [side,startX,endX] of [["left",300,-179],["right",800,1223]]) {
    const h = harness({x:startX});
    h.down(); h.hold();
    for (let i=1;i<=6;i++) {
      h.global(150+startX+(endX-startX)*i/6,250);
      if (i<6) h.flush();
    }
    h.up(); h.localUp(); await debounce();
    assert.deepEqual(h.point(),[endX,100]);
    assert.equal(h.S.peekSide,side);
    assert.equal(moves(h).length,6);
  }
});

test("edge crossing needs an outward drag, retains the 10 DIP interior band, and avoids seams", async () => {
  const left = monitor(-1280,-260,1280,1080,1.5,{left:40,bottom:54});
  for (const entry of [
    { move:-55, x:-1500, expected:"left", dpi:1.5, y:-100, monitors:[left,screen] },
    { move:-80, x:-75, expected:null }, // transparent window already crossed, figure still 51px inward
    { move:-80, x:5, expected:null }, // the legacy visible 131px off-rim case
    { move:35, x:-179, expected:null }, // releasing after an inward reversal from farther out
    { move:-120, x:-376, expected:null }, // almost all of the body outside
    { move:-120, x:-414, expected:null, monitors:[left,screen] }, // interior cross-monitor seam
  ]) {
    const {move,x,expected,dpi=1,y=100,monitors} = entry;
    const start=x-move;
    const h=harness({x:start,y,dpi,monitors});
    h.down(); h.hold(); h.global(x/dpi+150,y/dpi+150); h.up(); h.localUp(); await debounce();
    assert.deepEqual(h.point().map(Math.round),[x,y]);
    assert.equal(h.S.peekSide,expected,JSON.stringify(entry));
  }
});

test("true left/right outer edges dock the pose without relocating the window", async () => {
  for (const [side,x] of [["left", -121], ["right", 1162]]) {
    const h = harness({ x });
    await drop(h);
    assert.equal(h.S.peekSide, side);
    assert.deepEqual(h.point(), [x,100]);
    assert.equal(moves(h).length, 0);
    assert.ok(side === "left" ? h.S.peekViewport.left > 0 : h.S.peekViewport.right < 1);
    assert.equal(h.anims.length, 0);
    h.down(); h.localUp(); await debounce();
    assert.equal(h.S.peekSide, null);
    assert.deepEqual(h.point(), [x,100]);
  }
});

test("dragging from an already docked pet must not restore its old screen anchor", async () => {
  const h = harness({ x: 308, side: "left", restore: { x: 5, y: 21 } });
  await drop(h);
  assert.equal(h.S.peekSide, null);
  assert.deepEqual(h.point(), [308,100]);
  assert.equal(moves(h).length, 0);
});

test("an already docked pet at the edge keeps the exposed-part peek", async () => {
  const h = harness({
    x: -121, side: "left", body: { left: 60, top: 24, right: 430, bottom: 430 },
    viewport: {left: 121/560, top: 0, right: 1, bottom: 1},
    exposedFace: { left: 124, top: 51, right: 326, bottom: 217 },
  });
  await drop(h);
  assert.equal(h.S.peekSide, "left");
  assert.equal(moves(h).length, 0);
});

test("real peek exits only after the visible gap crosses the limit, before mouseup, and does not restore the old anchor", async () => {
  for (const side of ["left","right"]) {
    const sign = side === "left" ? 1 : -1, x = side === "left" ? -121 : 1162;
    const left = side === "left" ? 121/560 : 0;
    const right = side === "right" ? (1600-x)/560 : 1;
    const h = harness({
      x, side, restore:{x:5,y:21}, viewport:{left,top:0,right,bottom:1},
      exposedFace:side === "left" ? {left:123,top:35,right:298,bottom:200}
        : {left:260,top:35,right:436,bottom:200},
    });
    h.down(); h.hold();
    h.global(x+150+8*sign,250); h.flush();
    assert.equal(h.S.peekSide,side, "2+8 DIP: pose is still genuinely on the rim");
    h.global(x+150+11*sign,250);
    assert.equal(h.S.peekSide,null, "inward motion clears peek before releasing");
    assert.equal(h.S.peekViewport,null);
    assert.equal(h.S.peekDetachPending,true);
    assert.equal(h.classNames.has("peeking"),false);
    h.global(x+150+165*sign,250);
    h.up(); h.localUp(); await debounce();
    assert.deepEqual(h.point(),[x+165*sign,100]);
    assert.deepEqual(moves(h).map(([,v])=>v.x),[x+8*sign,x+165*sign]);
    assert.equal(h.S.prePeekPos,null);
    assert.equal(h.S.peekSide,null);
  }
});

test("rapid inward reversal is applied before release, not thrown away by mouseup", async () => {
  const h = harness({ x: -121 });
  h.down(); h.hold();
  h.global(30,250); h.flush();
  h.global(335,250); // next animation frame hasn't run
  h.up(); h.localUp(); await debounce();
  assert.equal(h.S.peekSide, null);
  assert.deepEqual(h.point(), [185,100]);
  assert.equal(moves(h).length, 2);
  h.flush();
  assert.equal(moves(h).length, 2);
});

test("cancel, unknown body, stale releases and monitor lookup failure do not auto-dock", async () => {
  const canceled = harness({ x: -121 }); canceled.down(); canceled.hold();
  canceled.global(100,250); canceled.cancel(); canceled.localUp(); await debounce();
  assert.equal(canceled.S.peekSide, null); assert.equal(moves(canceled).length, 0);
  const invisible = harness({ x: -121, missing: true }); await drop(invisible);
  assert.equal(invisible.S.peekSide, null); assert.equal(moves(invisible).length, 0);
  let resolve; const stale = harness({ x: -121, deferred: new Promise(r => resolve = r) });
  stale.down(); stale.hold(); stale.up(); await debounce(); stale.down();
  resolve([screen]); await debounce(); assert.equal(stale.S.peekSide, null); assert.equal(moves(stale).length, 0);
  let resolveOverride; const manual = harness({ x: -121, deferred: new Promise(r => resolveOverride = r) });
  manual.down(); manual.hold(); manual.up(); await debounce();
  await manual.menuPeek("right");
  resolveOverride([screen]); await debounce();
  assert.equal(manual.S.peekSide, "right", "newer explicit peek wins over delayed drop");
  const failed = harness({ x: -121, deferred: Promise.reject(new Error("monitor unavailable")) });
  await drop(failed); assert.equal(failed.S.peekSide, null);
});

test("mixed DPI and negative monitor coordinates honor work areas and don't grab interior seams", async () => {
  const left = monitor(-1280, -240, 1280, 1080, 1.5, { left: 50, bottom: 58 });
  const h = harness({ x: -1411, y: -126, dpi: 1.5, monitors: [left, screen] });
  await drop(h);
  assert.equal(h.S.peekSide, "left"); // -1411 + 126*1.5 => -1222, 8px within work-area edge
  assert.deepEqual(h.point(), [-1411,-126]);
  const safe = harness({ x: -1255, y: -126, dpi: 1.5, monitors: [left,screen] });
  await drop(safe); assert.equal(safe.S.peekSide, null);
  for (const x of [-650,-532,-324,-130,-120]) {
    const h = harness({ x,y:100,dpi:1.25,monitors:[left,screen] });
    await drop(h); assert.equal(h.S.peekSide, null, `interior seam ${x}`); assert.equal(moves(h).length, 0);
  }
});

test("top/bottom taskbars alone do not trigger lateral docking", async () => {
  for (const y of [-120,560,595]) {
    const h = harness({ x: 302, y, monitors: [monitor(0,0,1600,1060,1,{ top:48,bottom:40 })] });
    await drop(h); assert.equal(h.S.peekSide,null); assert.deepEqual(h.point(),[302,y]);
  }
  const mirrored = harness({x:-121,monitors:[screen,screen]});
  await drop(mirrored);
  assert.equal(mirrored.S.peekSide,"left", "two mirrored monitors do not create a false interior seam");
  // Fully below the usable desktop is not a side release.
  assert.equal(planPetEdgeDock({ bounds:body, stage, position:{ x:-122,y:1020 },
    windowScale:1, monitors:[screen]}), null);
});

test("true peek tucks slightly and an inward-drag exit clears the mesh immediately", () => {
  const camera = new THREE.PerspectiveCamera(31, 560 / 520, 0.1, 60);
  camera.position.set(0, 1.65, 7.35); camera.lookAt(0, 1, 0);
  const root = new THREE.Group(), face = new THREE.Group(), scene = new THREE.Scene();
  face.position.y = 1.9; face.add(new THREE.Mesh(new THREE.SphereGeometry(.62,32,16),new THREE.MeshBasicMaterial()));
  root.add(face); scene.add(root); scene.updateMatrixWorld(true);
  const ctl = createEdgePeekController({ camera, modelRoot: root, faceRoot: face, canvas:{clientWidth:560,clientHeight:520} });
  for (const [side,viewport] of [
    ["left",{ left:0, top:0, right:1, bottom:1 }],
    ["right",{ left:0, top:0, right:1, bottom:1 }],
    ["left",{ left:.22, top:.10, right:1, bottom:1 }],
    ["right",{ left:0, top:.10, right:.76, bottom:.95 }],
  ]) {
    const state={ peekSide:side, peekLimitCrop:true,peekViewport:viewport };
    let pose;
    for(let i=0;i<80;i++) pose=ctl.update(state,.016,1000+i*16);
    root.position.set(pose.rootX, pose.rootY, -.22); root.rotation.set(0,pose.rootRotY,pose.rootRotZ);
    const legacy=ctl.visiblePetBounds();
    assert.ok(side==="left" ? legacy.left < viewport.left*560 : legacy.right > viewport.right*560);
    ctl.measurePeekFace(state);
    const tucked=ctl.visiblePetBounds(), exposed=ctl.peekFaceBounds();
    const out = side === "left" ? viewport.left * 560 - tucked.left : tucked.right - viewport.right * 560;
    assert.ok(out > 0 && out / (tucked.right-tucked.left) < .16, JSON.stringify({side,legacy,tucked,out}));
    assert.ok(tucked.top>=viewport.top*520 && tucked.bottom<=viewport.bottom*520);
    assert.ok(exposed.left>=viewport.left*560 && exposed.right<=viewport.right*560);
    const free=ctl.update({peekDetached:true},.016,2500);
    assert.equal(free.amt,0,"unclipping is not postponed by the old peek spring");
    assert.equal(free.rootX,0);
    root.position.set(free.rootX,0,-.22); root.rotation.set(0,0,0);
    ctl.measurePeekFace({});
    const visible=ctl.visiblePetBounds();
    assert.ok(visible.left>viewport.left*560 && visible.right<viewport.right*560);
    assert.equal(ctl.peekFaceBounds(),null);
  }
});

if (process.env.VIBEPAW_EDGE_BASELINE) test("legacy gesture snapshot reproduces transparent-window false positives and restore jump", async () => {
  const old = fs.readFileSync(process.env.VIBEPAW_EDGE_BASELINE,"utf8");
  const h = harness({ x:5, legacy:old }); await drop(h);
  assert.equal(h.S.peekSide,"left");
  assert.equal(h.point()[0],0);
  const prev = harness({ x:308, legacy:old, side:"left", restore:{x:5,y:21} }); await drop(prev);
  assert.deepEqual(prev.point(),[28,21]);
});
