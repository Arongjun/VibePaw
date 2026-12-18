// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { SnowEngine, createSnowConfigQueue } from "../src/snow-engine.js";
import { bindSnowOverlayStream } from "../src/snow-overlay.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'";

function read(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

function starRowIsDirectChild(html) {
  const marker = html.indexOf('id="menu"');
  assert.ok(marker > 0);
  const tagStart = html.lastIndexOf("<", marker);
  let cursor = html.indexOf(">", tagStart) + 1;
  let depth = 1;
  const voids = new Set(["img", "br", "meta", "link", "input", "hr", "source", "wbr"]);
  while (cursor < html.length && depth > 0) {
    if (html.startsWith("<!--", cursor)) {
      const end = html.indexOf("-->", cursor);
      cursor = end < 0 ? html.length : end + 3;
      continue;
    }
    const lt = html.indexOf("<", cursor);
    if (lt < 0) break;
    if (html.startsWith("<!--", lt)) {
      cursor = lt;
      continue;
    }
    const gt = html.indexOf(">", lt);
    const raw = html.slice(lt + 1, gt);
    const closing = raw.startsWith("/");
    const name = raw.replace(/^\//, "").trim().split(/[\s/]/)[0].toLowerCase();
    const selfClose = /\/\s*$/.test(raw) || voids.has(name);
    if (!closing && depth === 1 && /(?:^|\s)class="[^"]*\bmenu-star-row\b/.test(raw)) return true;
    if (closing) depth -= 1;
    else if (!selfClose) depth += 1;
    cursor = gt + 1;
  }
  return false;
}

test("pet menu keeps the star row outside the drawer and adds the snow entry", () => {
  const html = read("src/pet-menu.html");
  const js = read("src/pet-menu.js");
  assert.equal(starRowIsDirectChild(html), true);
  assert.match(html, /给 VibePaw 点个 Star/);
  assert.equal(html.includes("snow-companion-row"), true);
  assert.equal(html.slice(html.indexOf('id="ai-companion-drawer"'), html.indexOf('id="menu-more"')).includes("menu-star-row"), false);
  assert.match(html, /class="snow-companion-row"/);
  assert.match(html, /id="snow-panel-open"/);
  assert.match(html, /data-act="snow-toggle"/);
  assert.match(js, /snow-toggle/);
  assert.match(js, /set_snow_enabled/);
  assert.match(js, /open_snow_panel/);
  assert.match(js, /get_snow_config/);
  const keep = js.slice(js.indexOf("const KEEP_OPEN_ACTS"), js.indexOf("]);", js.indexOf("const KEEP_OPEN_ACTS")));
  assert.match(keep, /"snow-toggle"/);
});

test("new snow files carry the GPL header, a strict CSP, and none of the blocked patterns", () => {
  for (const rel of ["src/snow-engine.js", "src/snow-audio.js", "src/snow-overlay.js", "src/snow-panel.js"]) {
    const head = read(rel).split("\n").slice(0, 4).join("\n");
    assert.match(head, /SPDX-License-Identifier:\s*GPL-3\.0-only/);
  }
  for (const rel of ["src/snow-overlay.html", "src/snow-panel.html"]) {
    const html = read(rel);
    assert.match(html, new RegExp(CSP.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.equal(/<script(?![^>]*\bsrc=)/i.test(html), false, rel);
  }
  for (const rel of ["src/snow-panel.js", "src/snow-overlay.js"]) {
    const text = read(rel);
    assert.equal(/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/.test(text), false, rel);
    assert.equal(/\b(alert|confirm|prompt)\s*\(/.test(text), false, rel);
  }
  const scanned = [
    ...fs.readdirSync(path.join(root, "src")).filter((name) => name.startsWith("snow-")).map((name) => `src/${name}`),
    "src/pet-menu.html",
    "src/pet-menu.js",
  ];
  for (const rel of scanned) {
    assert.doesNotMatch(read(rel), /linux(?:\s*|\.)do/i, rel);
  }
});

test("only the README masthead may link the community badge, once per language", () => {
  const badge = /<a href="https:\/\/linux\.do\/?"><img src="https:\/\/img\.shields\.io\/badge\/LINUX-DO-[^"]+" alt="LINUX DO"\s*\/?><\/a>/;
  for (const rel of ["README.md", "README.en.md"]) {
    const text = read(rel);
    const header = text.split(/^#/m, 1)[0];
    assert.match(header, badge, rel + ": missing the linked LINUX DO badge");
    assert.doesNotMatch(text.replace(badge, ""), /linux(?:\s*|\.)do/i, rel + ": extra community mention outside the badge");
  }
});

test("SnowTale MIT credit stays in the root docs and snow capabilities stay unprivileged", () => {
  for (const rel of ["README.md", "README.en.md"]) {
    const text = read(rel);
    assert.match(text, /Shi Yike/);
    assert.match(text, /SnowTale Contributors/);
    assert.match(text, /MIT/);
    assert.match(text, /SnowTale/);
  }
  for (const rel of ["README.md", "README.en.md"]) {
    const text = read(rel);
    assert.match(text, /https:\/\/github\.com\/zeyu-snowtale\/SnowTale/);
    assert.match(text, /yike-shi\/WINTER_IS_COMING/);
  }
  const css = read("src/snow-panel.css");
  for (const hex of ["#FAC224", "#DB2933", "#BD7038", "#52B8F5", "#FF3D38", "#FFC747", "#3DD666", "#FFE6AD"]) {
    assert.match(css, new RegExp(hex, "i"));
  }
  assert.match(read("src/snow-panel.html"), /冰晶雪橇/);
  assert.match(css, /\.chips\s*\{[^}]*grid-template-columns:\s*1fr 1fr/);
  assert.match(css, /--on-bg:\s*#f4c98a/i);
  assert.match(css, /--on-ink:\s*#3f2616/i);
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.version, "1.9.10");
  assert.match(pkg.scripts.check, /tests\/snow-engine\.test\.mjs/);
  assert.match(pkg.scripts.check, /tests\/snow-audio\.test\.mjs/);
  assert.match(pkg.scripts.check, /tests\/snow-menu-compliance\.test\.mjs/);
  for (const rel of ["src-tauri/capabilities/snow-overlay.json", "src-tauri/capabilities/snow-panel.json"]) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, "utf8");
    for (const banned of ["process:", "autostart:", "updater:", "shell:", "fs:"]) {
      assert.equal(text.includes(banned), false, `${rel} ${banned}`);
    }
  }
});

test("the root notices retain the complete SnowTale MIT license", () => {
  const notices = read("THIRD_PARTY_NOTICES.md").replace(/\r\n/g, "\n");
  assert.match(notices, /VibePaw is licensed under GPL-3\.0-only/);
  assert.ok(notices.includes("https://github.com/zeyu-snowtale/SnowTale"));
  const upstreamMit = `MIT License

Copyright (c) 2026 Shi Yike
Copyright (c) 2026 SnowTale Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
  assert.ok(notices.includes(upstreamMit), "SnowTale's complete MIT notice must be reproduced verbatim");
});

test("the Tauri bundle ships the root third-party notices as a resource", () => {
  const config = "src-tauri/tauri.conf.json";
  const resources = JSON.parse(read(config)).bundle.resources;
  const source = "../THIRD_PARTY_NOTICES.md";
  assert.equal(resources?.[source], "THIRD_PARTY_NOTICES.md");
  assert.ok(fs.statSync(path.resolve(root, path.dirname(config), source)).isFile());
});

test("snow overlay geometry: upright scalloped tree, level neck scarf, garland bulbs hang below the wire, mirrored sleigh", () => {
  const text = read("src/snow-overlay.js");
  const boughs = [...text.matchAll(/drawBough\(ctx,\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/g)];
  assert.equal(boughs.length, 3);
  assert.equal(Number(boughs[0][1]), -14);
  const bases = boughs.map((item) => Number(item[1]));
  assert.ok(bases[0] > bases[1] && bases[1] > bases[2], "boughs stack upward");
  const tip = Number(boughs[2][1]) - Number(boughs[2][3]);
  assert.ok(Math.abs(tip - (-92)) <= 1, `top tip ${tip}`);
  assert.match(text, /function drawBough\(ctx, baseY, halfW, height, color\)/);
  assert.match(text, /const tipY = baseY - height/);
  assert.match(text, /-halfW, baseY/);
  assert.match(text, /for \(let k = 0; k < 4; k\+\+\)[\s\S]{0,120}quadraticCurveTo\(x0 \+ seg \/ 2, baseY \+ 5\.5/, "scalloped bough hem");
  assert.match(text, /ctx\.translate\(0, -94\)/);
  assert.match(text, /const neckY = yh \+ rh \* 0\.88/);
  assert.match(text, /roundRect\(ctx, -rh \* 0\.92, -rh \* 0\.18, rh \* 1\.84, rh \* 0\.36, rh \* 0\.18\)/);
  assert.equal(text.includes("rotate(-0.35)"), false);
  assert.match(text, /const ox = spec\.offsetX \|\| 0/);
  assert.match(text, /ox \+ spec\.inset/);
  assert.match(text, /g\.fillRect\(-1\.55, 0\.5, 3\.1, 2\.5\)/, "gold cap sits under the wire");
  assert.match(text, /g\.ellipse\(0, 5\.5, 2\.4, 3\.4, 0, 0, Math\.PI \* 2\)/, "glass hangs below the cap");
  assert.equal(/fillRect\(-1\.4, -7\.2/.test(text), false, "no upside-down cap above the wire");
  assert.equal(/rb \* 0\.18 - rm/.test(text), false, "no squashed snowman formula");
  assert.match(text, /ctx\.scale\(dir \* scale, scale\)/);
  assert.match(text, /twinkleState\(t, i, twinkle,/, "garland twinkle follows config");
  assert.equal(/twinkleState\([^)]*0\.45/.test(text), false, "no hard-coded twinkle");
  const spacing = text.match(/drawReindeer\(ctx, atlas, -78 \+ i \* (\d+)/);
  assert.ok(spacing, "reindeer spacing");
  assert.ok(Number(spacing[1]) >= 30 && Number(spacing[1]) <= 31, `spacing ${spacing?.[1]}`);
});

test("flicker-free overlay contract: no per-frame canvas resize, no night band, no hot-loop gradients or shadowBlur", () => {
  const text = read("src/snow-overlay.js");
  assert.equal(/drawNightBand|drawNight\b/.test(text), false, "night band removed");
  assert.equal(/\bfunction fit\(/.test(text), false, "per-frame fit() removed");
  assert.equal(/shadowBlur/.test(text), false, "no shadowBlur");
  const atlasStart = text.indexOf("export class SpriteAtlas");
  const atlasEnd = text.indexOf("// Heightfield");
  assert.ok(atlasStart > 0 && atlasEnd > atlasStart);
  const outside = text.slice(0, atlasStart) + text.slice(atlasEnd);
  assert.equal(/createRadialGradient/.test(outside), false, "radial gradients only inside the atlas bake");
  const releaseBacking = /dispose\(\) \{\s*loop\.stop\(\);[^}]*canvas\.width = canvas\.height = 0;/;
  assert.match(text, releaseBacking, "release the backing store only after stopping the scene");
  const widthWrites = [...text.replace(releaseBacking, "").matchAll(/canvas\.width\s*=(?!=)/g)].length;
  assert.equal(widthWrites, 1, "a single guarded live backing-store write");
  assert.match(text, /if \(w === state\.w && h === state\.h && dpr === state\.dpr &&\s*left === state\.left && activeW === state\.activeW &&\s*pixelW === state\.pixelW && pixelH === state\.pixelH\) return false;/);
  assert.match(text, /call\("snow_set_hover_hit", \{ hit \}\)\.catch/);
  const html = read("src/snow-overlay.html");
  assert.match(html, /<link rel="stylesheet" href="snow-overlay\.css" \/>/);
  const css = read("src/snow-overlay.css");
  assert.match(css, /SPDX-License-Identifier: GPL-3\.0-only/);
  assert.match(css, /background: transparent/);
});

test("snow panel exposes the seven missing controls, previews with commit:false and persists after 250ms", () => {
  const html = read("src/snow-panel.html");
  const js = read("src/snow-panel.js");
  for (const id of ["flake-size", "garland-twinkle", "plow-speed", "snowballs-enabled", "santa-enabled", "reindeer-interval", "hide-capture", "add-tree", "remove-tree"]) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  for (const action of ["snow_burst", "shake_off", "add_tree", "remove_tree", "plow_now", "reindeer_now", "build_snowman", "clear_snow", "shake_trees"]) {
    assert.match(html, new RegExp(`data-action="${action}"`), action);
  }
  assert.match(html, /id="hide-capture" aria-pressed="false"/, "screen-capture privacy defaults to off");
  assert.match(js, /commit: false/);
  assert.match(js, /commit: true/);
  assert.match(js, /COMMIT_DEBOUNCE_MS = 250/);
  assert.match(js, /setTimeout\(flushPersist, COMMIT_DEBOUNCE_MS\)/);
  assert.equal(js.includes("snow_open_attribution"), false);
  assert.equal(html.includes("snow_open_attribution"), false);
  assert.equal(js.includes("open_external_url"), false);
  assert.match(js, /__TAURI_INTERNALS__/);
  assert.match(js, /if \(state\.enabled\) trigger\("plow_now"\)/, "livery click previews a plow");
  for (const key of ["flakeSizeScale", "garlandTwinkle", "plowSpeedScale", "snowballsEnabled", "santaWithReindeer", "reindeerIntervalSec", "hideFromScreenCapture"]) {
    assert.match(js, new RegExp(key), key);
  }
  const css = read("src/snow-panel.css");
  assert.match(css, /\.actions\.three\s*\{[^}]*grid-template-columns:\s*1fr 1fr 1fr/);
});

test("snow overlay and panel use the snow stream channel and none of the removed calls", () => {
  for (const rel of ["src/snow-overlay.js", "src/snow-panel.js"]) {
    const text = read(rel);
    assert.match(text, /subscribe_snow_stream/);
    assert.match(text, /const \{ Channel, invoke \} = core/);
    assert.equal((text.match(/event\.listen/g) || []).length, 0, `${rel} event.listen`);
    assert.equal((text.match(/event\.emit/g) || []).length, 0, `${rel} event.emit`);
    assert.equal((text.match(/getCurrentWindow\(\)\.close\(\)/g) || []).length, 0, `${rel} close`);
    assert.equal((text.match(/\binnerHTML\b/g) || []).length, 0, `${rel} innerHTML`);
    assert.equal((text.match(/\bouterHTML\b/g) || []).length, 0, `${rel} outerHTML`);
  }
  const panel = read("src/snow-panel.js");
  assert.match(panel, /invoke\("close_snow_panel"\)/);
  assert.match(panel, /startDragging\(\)/);
  assert.match(panel, /configChanged/);
  assert.match(panel, /seenEnabled/);
  const overlay = JSON.parse(read("src-tauri/capabilities/snow-overlay.json"));
  const panelCaps = JSON.parse(read("src-tauri/capabilities/snow-panel.json"));
  assert.deepEqual(overlay.permissions, []);
  assert.deepEqual(panelCaps.permissions, ["core:window:allow-start-dragging"]);
  assert.match(read("src/pet-menu.js"), /listen\("snow-config-changed"/);
});

test("overlay combines the platform snapshot with newer Channel surfaces and handles all five events", async () => {
  const engine = new SnowEngine();
  const calls = [];
  const pointers = [];
  let pauses = 0;
  let resolveState;
  const state = new Promise((resolve) => { resolveState = resolve; });
  const ready = bindSnowOverlayStream({
    Channel: class {},
    invoke(cmd, args) {
      calls.push([cmd, args]);
      return cmd === "snow_get_state" ? state : Promise.resolve();
    },
  }, {
    engine,
    applyConfig: (config) => engine.setConfig(config),
    onPointer: (pointer) => pointers.push(pointer),
    onPaused: () => { pauses += 1; },
  });
  assert.deepEqual(calls.map(([cmd]) => cmd), ["subscribe_snow_stream", "snow_get_state"]);
  const { onmessage } = calls[0][1].channel;
  const surfaces = {
    tsMs: 2250, screenW: 1520, screenH: 930, scaleFactor: 2, workAreaTop: 25,
    spaceSwitched: true, moving: true, fullscreenActive: true,
    dock: { x: 0, y: 884, w: 1520, h: 46, side: "bottom", bottomGap: 0, cornerRadius: 0 },
    windows: [{ id: 23, x: 20, y: 28, w: 320, h: 320, zOrder: 2 }],
    occluders: [{ x: 20, y: 28, w: 80, h: 80, zOrder: 1 }],
  };
  onmessage(JSON.stringify({ type: "surfaces", payload: surfaces }));
  onmessage({ type: "configChanged", payload: { enabled: true, hideFromScreenCapture: true } });
  resolveState({
    active: true,
    config: { enabled: true, hideFromScreenCapture: false },
    env: { platform: "windows", screenW: 1520, screenH: 930, dpr: 2, reducedMotion: false, lowPower: true },
    surfaces: { ...surfaces, tsMs: 2100, windows: [], fullscreenActive: false },
  });
  await ready;
  assert.equal(engine.config.hideFromScreenCapture, true, "snapshot must not undo live config");
  assert.equal(engine.effectiveSaveBattery, true, "snapshot lowPower drives auto battery saver");
  assert.equal(engine.renderingPaused, true, "the newer surface snapshot supplies fullscreen status");
  assert.equal(pauses, 1);
  assert.equal(engine.spaceGraceUntilMs, 3250);
  assert.equal(engine.windows[0].inset, 2, "platform is set before creating cached window piles");
  assert.equal(engine.isOccluded(40, 40, engine.surfaceZ(engine.windows[0])), true);
  assert.equal(engine.dock.cornerRadius, 0);
  const pointer = { x: 90, y: 70, inside: true, tsMs: 2255 };
  onmessage({ type: "pointer", payload: pointer });
  assert.deepEqual(pointers, [pointer]);
  onmessage({ type: "envChanged", payload: { platform: "windows", fullscreenActive: false, batterySaverActive: false } });
  assert.equal(engine.effectiveSaveBattery, false);
  assert.equal(engine.renderingPaused, false);
  onmessage({ type: "action", payload: { action: "spawn_plow" } });
  assert.ok(engine.plows.length > 0);
});

test("the compact snow panel keeps the everyday sliders first and one reachable pane per tab", () => {
  const html = read("src/snow-panel.html");
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  assert.match(html, /data-interval="120"[^>]*aria-checked="false"/);
  assert.match(html, /data-interval="300"[^>]*aria-checked="true"/);
  assert.match(html, /data-interval="600"[^>]*aria-checked="false"/);
  assert.match(html, /id="external-display-snow" aria-pressed="false" aria-describedby="external-display-snow-hint"/);
  const regions = html.split('<div id="pane-');
  const chrome = regions.shift();
  const names = ["fall", "play", "decor", "settings"];
  assert.equal(regions.length, names.length);
  for (const [index, name] of names.entries()) {
    const start = regions[index].split(">")[0];
    assert.ok(start.startsWith(name + '"') && start.includes('role="tabpanel"'));
    assert.equal(start.includes("hidden"), index !== 0);
    assert.ok(start.includes('aria-labelledby="tab-' + name + '"'));
    assert.ok(chrome.includes('aria-controls="pane-' + name + '" aria-selected="' +
      (index === 0) + '" tabindex="' + (index === 0 ? "0" : "-1") + '"'));
  }
  for (const [index, controls] of [
    ["target-flakes", "flake-size", "drift-depth", "wind-bias", "snow-windows", "snow-dock"],
    ["interactive-mode", "snowballs-enabled", "workshop-start", "night_route", "reindeer_now", "snow_buddy_now"],
    ["garland-presets", "tree-placement"],
    ["audio-enabled", "plow-styles", "auto-clear", "reindeer-interval", "hide-capture", "external-display-snow", "desktop-icons-option"],
  ].entries()) {
    for (const name of controls) assert.ok(regions[index].includes('="' + name + '"'), name);
  }
});

test("panel invokes audited preview/persist routes and rebinds only once when snow turns off", async (t) => {
  const control = () => {
    const listeners = new Map();
    const attrs = new Map();
    return {
      classList: { add() {}, toggle() {} },
      addEventListener: (type, fn) => listeners.set(type, fn),
      emit: (type, event) => listeners.get(type)(event),
      setAttribute: (key, value) => attrs.set(key, value),
      getAttribute: (key) => attrs.get(key),
    };
  };
  const windowListeners = new Map();
  const stored = new Map([["vibepaw.skin", "naiwa"]]);
  const documentElement = { dataset: {}, style: { setProperty() {} } };
  const nodes = Object.fromEntries(["target-flakes", "hide-capture", "external-display-snow", "interactive-mode", "interactive-help", "snowballs-enabled", "snow-state", "buddy-now", "buddy-note", "reindeer-interval"]
    .map((id) => [id, control()]));
  const intervals = [120, 300, 600, 1200, 2400].map(interval => ({ ...control(), dataset: { interval: String(interval) } }));
  nodes["reindeer-interval"].querySelectorAll = () => intervals;
  let dispatched = false;
  const scroll = { scrollTop: 40 };
  let focused = null;
  const tabs = ["fall", "play", "decor", "settings"].map((id, index) => {
    const tab = control();
    tab.setAttribute("aria-controls", id);
    tab.setAttribute("aria-selected", String(index === 0));
    tab.focus = () => { focused = id; };
    nodes[id] = { hidden: index !== 0 };
    return tab;
  });
  nodes["snow-tabs"] = { querySelectorAll: () => tabs };
  const body = control();
  const topbar = control();
  const calls = [];
  const channels = [];
  const frames = [];
  let drags = 0;
  const globals = {
    window: {
      localStorage: { getItem: key => stored.get(key) ?? null },
      addEventListener: (event, callback) => windowListeners.set(event, callback),
      __TAURI__: {
        core: {
          Channel: class {},
          async invoke(cmd, args) {
            calls.push([cmd, args]);
            if (cmd === "subscribe_snow_stream") channels.push(args.channel);
            if (cmd === "get_snow_config") return { enabled: true, reindeerIntervalSec: 600, externalDisplaySnow: false };
            if (cmd === "snow_action") return dispatched;
            if (cmd === "get_snow_environment") return { fullscreenActive: false };
            if (cmd === "set_snow_interactive") return { interactiveMode: false, captureActive: false };
            if (cmd === "snow_set_config") return { enabled: true, ...args.patch };
          },
        },
        window: { getCurrentWindow: () => ({
          async startDragging() {
            drags += 1;
            throw new Error("drag unavailable");
          },
        }) },
      },
    },
    document: { documentElement, body, getElementById: (id) => nodes[id], querySelector: selector => selector === ".sheet-scroll" ? scroll : topbar },
    location: { search: "" },
    requestAnimationFrame: (fn) => frames.push(fn),
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }

  const { COMMIT_DEBOUNCE_MS } = await import("../src/snow-panel.js");
  const flakes = nodes["target-flakes"];
  flakes.value = "410";
  flakes.emit("input");
  const beforeTabs = calls.length;
  const key = (index, key) => tabs[index].emit("keydown", { key, preventDefault() {} });
  key(0, "ArrowLeft");
  assert.equal(focused, "settings");
  assert.equal(scroll.scrollTop, 0);
  key(3, "ArrowRight");
  assert.equal(focused, "fall");
  key(0, "End");
  assert.equal(focused, "settings");
  key(3, "Home");
  assert.equal(focused, "fall");
  tabs[1].emit("click");
  assert.equal(focused, "play");
  assert.deepEqual(tabs.map(tab => tab.tabIndex), [-1, 0, -1, -1]);
  assert.deepEqual(tabs.map(tab => tab.getAttribute("aria-selected")), ["false", "true", "false", "false"]);
  assert.equal(nodes.play.hidden, false);
  assert.equal(nodes.fall.hidden, true);
  assert.equal(documentElement.dataset.petTheme, "naiwa");
  stored.set("vibepaw.skin", "dimo");
  windowListeners.get("storage")({ key: "vibepaw.skin" });
  assert.equal(documentElement.dataset.petTheme, "dimo");
  stored.set("vibepaw.activeCustomPetId", "winter");
  stored.set("vibepaw.customPets", JSON.stringify([{ id: "winter", colors: { accent: "#cd1031" } }]));
  windowListeners.get("storage")({ key: "vibepaw.activeCustomPetId" });
  assert.equal(documentElement.dataset.petTheme, "custom");
  stored.set("vibepaw.customPets", "{invalid");
  windowListeners.get("storage")({ key: "vibepaw.customPets" });
  assert.equal(documentElement.dataset.petTheme, "dimo");
  assert.equal(nodes.play.hidden, false, "pet changes leave the active pane alone");
  assert.equal(calls.length, beforeTabs, "navigation and pet changes neither arm play nor commit a pending preview");
  frames.shift()();
  assert.deepEqual(calls.at(-1), ["snow_set_config", { patch: { targetFlakes: 410 }, commit: false }]);
  await new Promise((resolve) => setTimeout(resolve, COMMIT_DEBOUNCE_MS));
  assert.deepEqual(calls.at(-1), ["snow_set_config", { patch: { targetFlakes: 410 }, commit: true }]);
  flakes.value = "415";
  flakes.emit("change");
  const persisted = calls.length;
  frames.shift()();
  assert.equal(calls.length, persisted, "no stale live write follows the final commit");

  const beforeHideClick = calls.length;
  nodes["hide-capture"].emit("click");
  assert.equal(calls.length, beforeHideClick, "unconfirmed platform must not write hideFromScreenCapture");
  assert.equal(calls.some(([cmd]) => cmd === "update_snow_config"), false);
  nodes["interactive-mode"].emit("click");
  await Promise.resolve(); // previous slider commit finishes first
  assert.deepEqual(calls.at(-1), ["set_snow_interactive", { enabled: true }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes["interactive-mode"].getAttribute("aria-pressed"), "false", "reflects Rust declining to arm");
  assert.equal(nodes["interactive-mode"].textContent, "开始玩雪 · 15 秒");
  assert.match(nodes["interactive-help"].textContent, /开始玩雪/);
  channels[0].onmessage({ type: "envChanged", payload: { dockDetected: true, dockPlayable: true } });
  assert.match(nodes["interactive-help"].textContent, /底栏积雪上按住左键拖动/);
  channels[0].onmessage({ type: "envChanged", payload: { dockDetected: true, dockPlayable: false } });
  assert.doesNotMatch(nodes["interactive-help"].textContent, /底栏/);
  const armed = calls.filter(([cmd]) => cmd === "set_snow_interactive").length;
  nodes["snowballs-enabled"].emit("click");
  await new Promise(resolve => setImmediate(resolve));
  assert.match(nodes["interactive-help"].textContent, /滚雪球已关闭/);
  nodes["snowballs-enabled"].emit("click");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.filter(([cmd]) => cmd === "set_snow_interactive").length, armed);
  channels[0].onmessage({ type: "configChanged", payload: { enabled: true, interactiveMode: true } });
  assert.equal(nodes["interactive-mode"].textContent, "停止玩雪");
  assert.equal(nodes["buddy-now"].disabled, true);
  channels[0].onmessage({ type: "envChanged", payload: { captureActive: true } });
  assert.equal(nodes["snow-state"].textContent, "已对准");
  assert.equal(nodes.play.hidden, false, "a status update must not reset the selected tab");
  channels[0].onmessage({ type: "configChanged", payload: { enabled: true, interactiveMode: false } });
  assert.equal(nodes["interactive-mode"].textContent, "开始玩雪 · 15 秒");
  const selectedIntervals = () => intervals.filter(b => b.getAttribute("aria-checked") === "true").map(b => b.dataset.interval);
  assert.deepEqual(selectedIntervals(), ["600"], "opening the panel keeps the saved ten-minute interval");
  const beforeIntervals = calls.length;
  for (const sec of [300, 1200, 2400, 600]) {
    channels[0].onmessage({ type: "configChanged", payload: { enabled: true, reindeerIntervalSec: sec } });
    assert.deepEqual(selectedIntervals(), [String(sec)]);
  }
  assert.equal(calls.length, beforeIntervals, "rendering a saved interval must never rewrite it");
  nodes["reindeer-interval"].emit("click", { target: { closest: () => intervals[0] } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.at(-1), ["snow_set_config", { patch: { reindeerIntervalSec: 120 }, commit: true }]);
  assert.deepEqual(selectedIntervals(), ["120"]);
  const external = nodes["external-display-snow"];
  assert.equal(external.getAttribute("aria-pressed"), "false");
  const beforeExternal = calls.length;
  for (const value of [true, false]) {
    external.emit("click");
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls.at(-1), ["snow_set_config", { patch: { externalDisplaySnow: value }, commit: true }]);
    assert.equal(external.getAttribute("aria-pressed"), String(value));
    assert.equal(nodes["snow-state"].textContent, "飘雪中", "external-only toggle does not stop primary snow");
  }
  assert.equal(calls.length, beforeExternal + 2, "never arm play, restart snow, or send a preview for this switch");
  channels[0].onmessage({ type: "configChanged", payload: { enabled: true, externalDisplaySnow: true } });
  assert.equal(external.getAttribute("aria-pressed"), "true", "subscribe to saved bridge state");
  assert.equal(calls.length, beforeExternal + 2, "rendering an external state does not write it again");
  const buddy = nodes["buddy-now"];
  buddy.dataset = { action: "snow_buddy_now" };
  const watch = () => body.emit("click", { target: { closest: () => buddy } });
  const before = calls.length;
  for (const payload of [{ fullscreenActive: true }, { fullscreenActive: false, effectiveSaveBattery: true },
    { effectiveSaveBattery: false, screenCaptureHide: { reason: "affinityFailed" } }]) {
    channels[0].onmessage({ type: "envChanged", payload });
    assert.equal(buddy.disabled, true);
    watch();
  }
  channels[0].onmessage({ type: "envChanged", payload: {} });
  assert.equal(buddy.disabled, false);
  watch();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(nodes["buddy-note"].textContent, /暂不可用/);
  dispatched = true;
  watch();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(nodes["buddy-note"].textContent, /忙时会跳过/);
  assert.deepEqual(calls.slice(before), Array(2).fill(["snow_action", { action: "snow_buddy_now" }]));
  const summon = () => body.emit("click", { target: { closest: () => ({ dataset: { action: "reindeer_now" } }) } });
  dispatched = false;
  summon();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(nodes["buddy-note"].textContent, /雪橇暂不可用/);
  dispatched = true;
  summon();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(nodes["buddy-note"].textContent, /已请求雪橇.*空地/);
  assert.deepEqual(calls.at(-1), ["snow_action", { action: "reindeer_now" }]);
  body.emit("click", { target: { closest: () => ({ dataset: { action: "remove_tree" } }) } });
  assert.deepEqual(calls.at(-1), ["snow_action", { action: "remove_tree" }]);
  assert.equal(calls.some(([cmd]) => cmd === "snow_open_attribution"), false);
  topbar.emit("mousedown", { button: 0, target: { closest: () => null } });
  assert.equal(drags, 1);

  const configEvent = (enabled) => ({ type: "configChanged", payload: { enabled } });
  const first = channels[0];
  first.onmessage(configEvent(false));
  assert.equal(buddy.disabled, true);
  assert.equal(channels.length, 2);
  const second = channels[1];
  second.onmessage(configEvent(false));
  first.onmessage(configEvent(true));
  assert.equal(channels.length, 2);
  assert.equal(nodes["snow-state"].textContent, "已关闭");
  second.onmessage(configEvent(true));
  second.onmessage({ type: "envChanged", payload: { fullscreenActive: true } });
  assert.equal(nodes["snow-state"].textContent, "全屏暂停");
});

test("screen-capture UI honors confirmed macOS/Win11, unsupported Win10 1909, and unknown capability", async () => {
  const interactive = "仅雪景物件与可见积雪响应。按 Esc 或 15 秒后恢复穿透。";
  const html = read("src/snow-panel.html");
  const js = read("src/snow-panel.js");
  assert.equal(html.includes(interactive), true);
  assert.equal(html.includes("15 秒后自动恢复穿透"), false);
  assert.match(js, /invoke\("snow_get_state"\)/);
  assert.match(js, /applyEnv\(snapshot\?\.env\)/);
  assert.match(js, /event\?\.type === "envChanged"/);

  const {
    SCREEN_CAPTURE_HINT_SUPPORTED,
    SCREEN_CAPTURE_HINT_PENDING,
    screenCaptureHideLocked,
    paintScreenCaptureToggle,
    bindScreenCaptureToggle,
  } = await import("../src/snow-panel.js");

  assert.equal(html.includes(SCREEN_CAPTURE_HINT_PENDING), true);
  assert.equal(html.includes(SCREEN_CAPTURE_HINT_SUPPORTED), false);
  assert.match(html, /id="hide-capture" aria-pressed="false" disabled/);
  assert.equal(screenCaptureHideLocked(undefined), true);
  assert.equal(screenCaptureHideLocked(null), true);
  assert.equal(screenCaptureHideLocked(""), true);
  assert.equal(screenCaptureHideLocked("macos"), true, "platform alone is not evidence");
  assert.equal(screenCaptureHideLocked("windows"), true);
  assert.equal(screenCaptureHideLocked("android"), true);

  const listeners = new Map();
  const attrs = new Map();
  const button = {
    disabled: false,
    checked: true,
    classList: { toggle(name, on) { this[name] = on; } },
    addEventListener: (type, fn) => listeners.set(type, fn),
    emit(type, event = {}) {
      listeners.get(type)?.(event);
    },
    setAttribute: (key, value) => attrs.set(key, value),
    getAttribute: (key) => attrs.get(key),
  };
  const hint = { textContent: "" };
  const writes = [];
  const host = { capability: { support: "unsupported", effective: false, reason: "windowsBuildTooOld" }, requested: true };
  paintScreenCaptureToggle(button, hint, host.capability);
  bindScreenCaptureToggle(button, () => host, (patch) => writes.push(patch));

  assert.equal(button.disabled, true);
  assert.equal(button.checked, false);
  assert.equal(button.getAttribute("aria-disabled"), "true");
  assert.equal(button.getAttribute("aria-checked"), "false");
  assert.equal(button.getAttribute("aria-pressed"), "false");
  assert.equal(button.classList["is-on"], false);
  assert.match(hint.textContent, /Windows 10 2004/);
  const blocked = { prevented: 0, stopped: 0, preventDefault() { this.prevented += 1; }, stopPropagation() { this.stopped += 1; } };
  button.emit("click", blocked);
  button.emit("change", blocked);
  assert.equal(blocked.prevented, 2);
  assert.deepEqual(writes, []);
  assert.equal(button.checked, false);

  for (const capability of [undefined, { support: "unknown", effective: true, reason: null }]) {
    host.capability = capability;
    paintScreenCaptureToggle(button, hint, capability);
    assert.equal(button.disabled, true);
    assert.equal(button.checked, false);
    assert.equal(button.getAttribute("aria-pressed"), "false");
    assert.equal(button.getAttribute("aria-checked"), "false");
    assert.equal(button.classList["is-on"], false);
    assert.equal(hint.textContent, SCREEN_CAPTURE_HINT_PENDING);
    const early = { prevented: 0, stopped: 0, preventDefault() { this.prevented += 1; }, stopPropagation() { this.stopped += 1; } };
    button.emit("click", early);
    button.emit("change", early);
    assert.equal(early.prevented, 2);
    assert.deepEqual(writes, []);
    assert.equal(button.disabled, true);
    assert.equal(button.checked, false);
  }

  for (const platform of ["macos", "windows"]) {
    host.capability = { support: "supported", effective: true, reason: null };
    paintScreenCaptureToggle(button, hint, host.capability);
    assert.equal(button.disabled, false, platform);
    assert.equal(button.checked, true, platform);
    assert.equal(button.getAttribute("aria-disabled"), "false");
    assert.equal(button.getAttribute("aria-checked"), "true");
    assert.equal(hint.textContent, SCREEN_CAPTURE_HINT_SUPPORTED);
    button.emit("click", {});
    assert.deepEqual(writes.pop(), { hideFromScreenCapture: false });
  }
  host.capability = { support: "supported", effective: false, reason: "affinityFailed" };
  paintScreenCaptureToggle(button, hint, host.capability);
  assert.equal(button.checked, false);
  assert.match(hint.textContent, /雪层已隐藏/);
  button.emit("click", {});
  assert.deepEqual(writes, [{ hideFromScreenCapture: false }]);
});

test("screen-capture UI remains locked without a capability, and live Windows status beats stale reads", async (t) => {
  const listeners = new Map();
  const attrs = new Map();
  const button = {
    disabled: false,
    checked: true,
    classList: { toggle(name, on) { this[name] = on; } },
    addEventListener: (type, fn) => listeners.set(type, fn),
    emit(type, event = {}) {
      listeners.get(type)?.(event);
    },
    setAttribute: (key, value) => attrs.set(key, value),
    getAttribute: (key) => attrs.get(key),
  };
  const hint = { textContent: "" };
  const calls = [];
  let resolveState;
  const statePromise = new Promise((resolve) => { resolveState = resolve; });
  const globals = {
    window: {
      addEventListener() {},
      __TAURI__: {
        core: {
          Channel: class {},
          async invoke(cmd, args) {
            calls.push([cmd, args]);
            if (cmd === "snow_get_state") return statePromise;
            if (cmd === "get_snow_config") return { enabled: true, hideFromScreenCapture: true };
            if (cmd === "get_snow_environment") return { platform: "macos", fullscreenActive: false };
            if (cmd === "snow_set_config") return { enabled: true, ...(args?.patch || {}) };
          },
        },
      },
    },
    document: {
      body: { classList: { add() {} }, addEventListener() {} },
      getElementById: (id) => {
        if (id === "hide-capture") return button;
        if (id === "hide-capture-hint") return hint;
        return null;
      },
      querySelector: () => null,
    },
    location: { search: "" },
    requestAnimationFrame(fn) { return fn; },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }

  const pendingUrl = new URL("../src/snow-panel.js", import.meta.url);
  pendingUrl.searchParams.set("screen-capture-pending", "1");
  const { SCREEN_CAPTURE_HINT_SUPPORTED, SCREEN_CAPTURE_HINT_PENDING } = await import(pendingUrl.href);
  const configWrites = () => calls.filter(([cmd]) => cmd === "snow_set_config" || cmd === "update_snow_config");

  assert.equal(calls.some(([cmd]) => cmd === "snow_get_state"), true);
  assert.equal(button.disabled, true);
  assert.equal(button.checked, false);
  assert.equal(button.getAttribute("aria-pressed"), "false");
  assert.equal(button.getAttribute("aria-checked"), "false");
  assert.equal(hint.textContent, SCREEN_CAPTURE_HINT_PENDING);
  assert.deepEqual(configWrites(), []);

  const blocked = { prevented: 0, stopped: 0, preventDefault() { this.prevented += 1; }, stopPropagation() { this.stopped += 1; } };
  button.emit("click", blocked);
  button.emit("change", blocked);
  assert.equal(blocked.prevented, 2);
  assert.deepEqual(configWrites(), []);
  assert.equal(button.disabled, true);
  assert.equal(button.checked, false);
  assert.equal(button.getAttribute("aria-pressed"), "false");

  const channel = calls.find(([cmd]) => cmd === "subscribe_snow_stream")[1].channel;
  channel.onmessage({
    type: "envChanged",
    payload: { platform: "windows", screenCaptureHide: { support: "supported", effective: true, reason: null } },
  });
  resolveState({
    env: { platform: "windows", screenCaptureHide: { support: "unsupported", effective: false, reason: "windowsBuildTooOld" } },
  });
  await statePromise;
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(button.disabled, false);
  assert.equal(button.getAttribute("aria-disabled"), "false");
  assert.equal(button.checked, true);
  assert.equal(hint.textContent, SCREEN_CAPTURE_HINT_SUPPORTED);
  assert.deepEqual(configWrites(), []);
  button.emit("click", {});
  assert.equal(configWrites().length, 1);
  assert.deepEqual(configWrites()[0], ["snow_set_config", { patch: { hideFromScreenCapture: false }, commit: true }]);
});

test("menu and panel serialize toggles, ignore delayed reads and roll back rejected writes", async () => {
  const oldRead = Promise.withResolvers();
  const writes = [];
  let view;
  let unsaved;
  let reads = 0;
  const queue = createSnowConfigQueue({ enabled: true },
    () => ++reads === 1 ? oldRead.promise : Promise.resolve({ enabled: false, driftDepth: 24 }),
    (patch, preview) => {
      const deferred = Promise.withResolvers();
      writes.push({ patch, preview, ...deferred });
      return deferred.promise;
    },
    (config, failed) => { view = config; unsaved = failed; });
  const initial = queue.refresh();
  queue.submit({ enabled: false });
  queue.submit({ enabled: true });
  assert.equal(writes.length, 1);
  queue.receive({ enabled: false });
  assert.equal(view.enabled, true);
  writes[0].resolve({ enabled: false });
  await Promise.resolve();
  assert.equal(writes.length, 2);
  assert.equal(view.enabled, true);
  writes[1].resolve({ enabled: true });
  await Promise.resolve();
  oldRead.resolve({ enabled: false });
  await initial;
  assert.equal(view.enabled, true);
  queue.submit({ driftDepth: 42 }, true);
  queue.submit({ driftDepth: 45 }, true);
  queue.submit({ driftDepth: 48 }, true);
  queue.submit({ driftDepth: 48 });
  writes[2].resolve({ driftDepth: 42 });
  await Promise.resolve();
  assert.equal(writes[3].patch.driftDepth, 48);
  assert.equal(view.driftDepth, 48);
  writes[3].resolve({ driftDepth: 48 });
  await Promise.resolve();
  assert.equal(writes[4].preview, false);
  writes[4].reject(new Error("disk full"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(view.driftDepth, 24);
  assert.equal(unsaved, true);
  queue.submit({ driftDepth: 32 });
  writes[5].resolve({ driftDepth: 32 });
  await Promise.resolve();
  assert.equal(unsaved, false);
  queue.submit({ enabled: true });
  writes[6].reject(new Error("read only"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(view.enabled, false);
  assert.equal(unsaved, true);
});

test("snow panel pins the header above the scrolling cards and drops the repo credit", () => {
  const html = read("src/snow-panel.html");
  const js = read("src/snow-panel.js");
  const css = read("src/snow-panel.css");
  assert.match(css, /\.sheet\s*\{[^}]*height:\s*100vh/);
  assert.match(css, /\.sheet\s*\{[^}]*display:\s*flex/);
  assert.match(css, /\.sheet\s*\{[^}]*flex-direction:\s*column/);
  assert.match(css, /\.sheet\s*\{[^}]*overflow:\s*hidden/);
  assert.match(css, /\.sheet-chrome\s*\{[^}]*flex:\s*0\s+0\s+auto/);
  assert.match(css, /\.sheet-scroll\s*\{[^}]*flex:\s*1\s+1\s+auto/);
  assert.match(css, /\.sheet-scroll\s*\{[^}]*min-height:\s*0/);
  assert.match(css, /\.sheet-scroll\s*\{[^}]*overflow-y:\s*auto/);
  const chromeAt = html.indexOf('class="sheet-chrome"');
  const scrollAt = html.indexOf('class="sheet-scroll"');
  assert.ok(chromeAt > 0 && scrollAt > chromeAt);
  const chrome = html.slice(chromeAt, scrollAt);
  const scroll = html.slice(scrollAt);
  assert.match(chrome, /<header class="topbar"/);
  assert.match(chrome, /暖夜手账/);
  assert.match(chrome, /冬日飘雪/);
  assert.match(chrome, /id="snow-enabled"/);
  assert.match(chrome, /id="snow-close"/);
  assert.match(chrome, /id="snow-save-error"/);
  assert.equal(chrome.includes("<section"), false);
  assert.equal(scroll.includes("<header"), false);
  assert.equal(scroll.includes("snow-save-error"), false);
  for (const title of ["飘雪与风力", "节日彩灯与圣诞树", "铲雪车与雪橇", "雪球与互动", "护航与隐私"]) {
    assert.ok(scroll.includes(title), title);
  }
  for (const rel of ["src/snow-panel.html", "src/snow-panel.js", "src/snow-panel.css"]) {
    const text = read(rel);
    assert.equal(text.includes("snow_open_attribution"), false, rel);
    assert.equal(text.includes("github.com/zeyu-snowtale/SnowTale"), false, rel);
    assert.equal(text.includes("Shi Yike"), false, rel);
    assert.equal(text.includes("SnowTale Contributors"), false, rel);
    assert.equal(text.includes('class="mit"'), false, rel);
    assert.equal(text.includes('id="snow-source"'), false, rel);
  }
  for (const rel of ["README.md", "README.en.md"]) {
    const text = read(rel);
    assert.match(text, /SnowTale/);
    assert.match(text, /MIT/);
    assert.match(text, /Shi Yike/);
    assert.match(text, /https:\/\/github\.com\/zeyu-snowtale\/SnowTale/);
  }
});

test("a failed snow save opens a full-width banner instead of the title pill", () => {
  const html = fs.readFileSync(new URL("../src/snow-panel.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../src/snow-panel.css", import.meta.url), "utf8");
  const panel = fs.readFileSync(new URL("../src/snow-panel.js", import.meta.url), "utf8");
  const menu = fs.readFileSync(new URL("../src/pet-menu.js", import.meta.url), "utf8");
  const menuHtml = fs.readFileSync(new URL("../src/pet-menu.html", import.meta.url), "utf8");
  assert.match(html, /id="snow-save-error"/);
  assert.match(html, /class="save-error-banner"/);
  assert.match(css, /\.save-error-banner\[hidden\]/);
  assert.match(css, /max-height:\s*0/);
  assert.doesNotMatch(panel, /badgeText[\s\S]{0,240}未保存，请重试/);
  assert.match(panel, /paintSaveError/);
  assert.match(menuHtml, /id="snow-save-error"/);
  assert.match(menu, /saveFailureLabel/);
  assert.doesNotMatch(menu, /snowSummaryText\.textContent = unsaved/);
  const menuCss = fs.readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
  for (const source of [css, menuCss]) {
    const text = source.match(/\.save-error-banner-text\s*\{([^}]*)\}/);
    assert.ok(text);
    assert.match(text[1], /font-size:\s*12px/);
    assert.match(text[1], /font-weight:\s*400/);
    assert.match(text[1], /text-align:\s*left/);
    assert.match(text[1], /border-left:\s*3px solid #e0a15a/);
    assert.doesNotMatch(text[1], /font-weight:\s*700/);
    assert.doesNotMatch(text[1], /text-align:\s*center/);
  }
});
