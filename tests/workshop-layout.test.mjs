// 工坊布局结构回归：防止「一键发布到工坊广场」再次被塞回吸顶舞台列，滚动时压盖下方 SKILL.md 卡片。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const html = read("docs/workshop.html");
const css = read("docs/workshop.css");
const js = read("docs/workshop.js");

// 取出 <tag ... class="cls"...> 开始到与之配对的结束标签之间的片段（按同名标签深度计数）。
function block(src, openRe, tag) {
  const m = openRe.exec(src);
  assert.ok(m, `missing ${openRe}`);
  const re = new RegExp(`<${tag}\\b|</${tag}>`, "g");
  re.lastIndex = m.index;
  let depth = 0;
  for (let t; (t = re.exec(src)); ) {
    depth += t[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return src.slice(m.index, re.lastIndex);
  }
  assert.fail(`unclosed ${openRe}`);
}

function rule(selector) {
  const re = new RegExp(`(^|\\n)${selector.replace(/[.#]/g, "\\$&")}\\s*\\{([^}]*)\\}`);
  const m = re.exec(css);
  assert.ok(m, `workshop.css missing top-level ${selector} rule`);
  return m[2];
}

test("workshop: two-column .ws-main is followed by a separate in-flow .ws-bottom section", () => {
  const main = block(html, /<main class="ws-workspace">/, "main");
  const wsMain = block(main, /<div class="ws-main">/, "div");
  const wsBottom = block(main, /<div class="ws-bottom">/, "div");
  assert.ok(main.indexOf(wsMain) < main.indexOf(wsBottom), ".ws-bottom must come after .ws-main");

  const stage = block(wsMain, /<section class="stage-pane" id="stage-pane">/, "section");
  const slot = block(wsMain, /<div class="editor-slot">/, "div");
  assert.ok(slot.includes('<aside class="editor-pane">'), ".editor-pane must live in .ws-main > .editor-slot");
  assert.ok(wsMain.indexOf(stage) < wsMain.indexOf(slot), ".editor-slot is the right-hand column after .stage-pane");
  for (const id of ["stage-wrap", "act-type", "act-random", "btn-copy-url", "btn-import-open"]) {
    assert.ok(stage.includes(`id="${id}"`), `.stage-pane must keep #${id}`);
  }
  assert.ok(stage.includes('class="share-dock"'), ".stage-pane keeps the import & share dock");
  assert.equal(stage.includes("plaza-dock"), false, "plaza publish card must not be inside .stage-pane");
  assert.equal(stage.includes("ai-skill-card"), false, "SKILL.md card must not be inside .stage-pane");

  const plaza = block(wsBottom, /<section class="plaza-dock" id="plaza-dock"/, "section");
  assert.ok(wsBottom.includes('id="ai-skill-card"'), "SKILL.md card must live in .ws-bottom");
  assert.ok(wsBottom.indexOf("plaza-dock") < wsBottom.indexOf("ai-skill-card"));
  for (const id of ["plaza-author", "plaza-agent", "plaza-confirm", "btn-plaza-publish", "plaza-status", "plaza-result", "plaza-code", "plaza-copy-link", "plaza-open"]) {
    assert.equal(html.split(`id="${id}"`).length - 1, 1, `#${id} must exist exactly once`);
    assert.ok(plaza.includes(`id="${id}"`), `#${id} must stay inside .plaza-dock`);
  }
});

test("workshop: desktop stage column is not sticky and nothing in the columns has a fixed height that can spill", () => {
  const stage = rule(".stage-pane");
  assert.equal(/position\s*:\s*sticky/.test(stage), false, "desktop .stage-pane must not be sticky");
  assert.equal(/(^|[^-])height\s*:/.test(stage), false, ".stage-pane must not set a fixed height");
  assert.equal(/max-height\s*:/.test(stage), false, ".stage-pane must not set max-height");

  const ws = rule(".ws-workspace");
  assert.match(ws, /flex-direction\s*:\s*column/);
  const wsMain = rule(".ws-main");
  assert.match(wsMain, /grid-template-columns/);
  assert.match(wsMain, /align-items\s*:\s*stretch/);
  const wsBottom = rule(".ws-bottom");
  assert.match(wsBottom, /grid-template-columns\s*:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/);

  // .editor-pane may cap its height only together with its own internal scrolling.
  const editor = rule(".editor-pane");
  if (/max-height\s*:/.test(editor)) assert.match(editor, /overflow-y\s*:\s*auto/);

  assert.equal(/grid-column\s*:/.test(rule(".ai-skill-card")), false, ".ai-skill-card no longer spans the column grid");
  assert.match(css, /@media \(max-width: 1080px\)\s*\{[^}]*\}?[\s\S]*?\.ws-bottom\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/, ".ws-bottom stacks to one column below 1080px");
});

// 取出 @media (...) { ... } 整段（按花括号深度计数）。
function media(query) {
  const blocks = [];
  let from = 0;
  for (;;) {
    const i = css.indexOf(`@media ${query}`, from);
    if (i === -1) break;
    let depth = 0;
    for (let j = css.indexOf("{", i); j < css.length; j++) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}" && --depth === 0) { blocks.push(css.slice(i, j + 1)); from = j + 1; break; }
    }
  }
  assert.ok(blocks.length, `workshop.css missing @media ${query}`);
  return blocks.join("\n");
}

function innerRule(src, selector) {
  const re = new RegExp(`${selector.replace(/[.#>]/g, "\\$&").replace(/\s+/g, "\\s*")}\\s*\\{([^}]*)\\}`);
  const m = re.exec(src);
  assert.ok(m, `missing ${selector} rule`);
  return m[1];
}

test("workshop: desktop row height comes only from .stage-pane, editor pane fills .editor-slot and scrolls inside it", () => {
  const desk = media("(min-width: 1081px)");
  const slot = innerRule(desk, ".editor-slot");
  assert.match(slot, /position\s*:\s*relative/);
  assert.match(slot, /min-height\s*:\s*0/);
  const pane = innerRule(desk, ".editor-slot > .editor-pane");
  assert.match(pane, /position\s*:\s*absolute/);
  assert.match(pane, /inset\s*:\s*0/);
  assert.match(pane, /max-height\s*:\s*none/);
  assert.match(pane, /overflow-y\s*:\s*auto/);

  const tablet = media("(max-width: 1080px)");
  assert.match(innerRule(tablet, ".ws-main"), /grid-template-columns\s*:\s*minmax\(0,\s*1fr\)/);
  assert.match(innerRule(tablet, ".editor-slot"), /position\s*:\s*static/);
  const flow = innerRule(tablet, ".editor-slot > .editor-pane");
  assert.match(flow, /position\s*:\s*static/);
  assert.match(flow, /inset\s*:\s*auto/);
  assert.match(flow, /overflow\s*:\s*visible/);

  const editor = rule(".editor-pane");
  assert.match(editor, /scrollbar-width\s*:\s*thin/);
  assert.match(css, /\.editor-pane::-webkit-scrollbar-thumb\s*\{/);
});

test("workshop: VP-XXXXXX stays on one line in both languages and is built without innerHTML", () => {
  assert.match(rule(".vp-code-inline"), /white-space\s*:\s*nowrap/);
  const plaza = block(html, /<section class="plaza-dock" id="plaza-dock"/, "section");
  assert.ok(plaza.includes('<span class="vp-code-inline">VP-XXXXXX</span>'), "zh plazaSub wraps VP-XXXXXX in .vp-code-inline");
  assert.equal(/VP-XXXXXX(?!<\/span>)/.test(plaza), false, "no bare VP-XXXXXX left in the plaza dock markup");

  const fn = js.slice(js.indexOf("function setI18nText"), js.indexOf("function applyWorkshopLang"));
  assert.match(js, /token:\s*"VP-XXXXXX",\s*tag:\s*"span",\s*className:\s*"vp-code-inline"/);
  assert.match(fn, /createTextNode/);
  assert.match(fn, /createElement\(/);
  assert.equal(/innerHTML/.test(fn), false, "setI18nText must not use innerHTML");
  assert.equal(/\binnerHTML\s*=/.test(js), false, "workshop.js must not assign innerHTML");
});

import { runInNewContext } from "node:vm";
import * as blueprints from "../docs/pet/pet-blueprint.js";

const draftKey = "vibepaw.workshop.draft.v2";
function workshop(url, data = new Map(), extra = {}, state = null) {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, {
      value: "", dataset: {}, handlers: {}, classList: { contains: () => false },
      addEventListener(type, fn) { this.handlers[type] = fn; },
      getContext: () => ({ clearRect() {} }), getBoundingClientRect: () => ({ width: 0 }),
      getAttribute: () => "", removeAttribute(name) { delete this[name]; },
      replaceChildren() {}, add() {}, focus() {},
    });
    return nodes.get(id);
  };
  const location = new URL(url, "https://vibepaw.app/workshop");
  const queue = [];
  const context = {
    ...blueprints, location, history: {
      state,
      replaceState(next, _, href) { this.state = next; location.href = new URL(href, location).href; },
    },
    crypto, performance, URL, URLSearchParams, structuredClone, AbortController,
    document: { getElementById: get, querySelector: get, documentElement: {}, querySelectorAll: () => [] },
    navigator: { language: "zh" }, window: get("window"), Image: class {}, Option: class {},
    localStorage: {
      get length() { return data.size; }, key: i => Array.from(data.keys())[i],
      getItem: key => data.get(key), setItem: (key, value) => data.set(key, value),
    },
    createSfxEngine: () => ({}), createCustomLive: () => null, BUILTIN_FALLBACK_MANIFEST: {},
    setTimeout: () => 1, clearTimeout() {}, requestAnimationFrame: fn => queue.push(fn),
    ...extra,
  };
  // Keep actual event wiring, initialization, storage, translation and animation loop.
  const stubs = ["initWorkshopDownload", "syncEditorUI", "renderPresetGrid", "renderSpeciesPicker",
    "renderStamps", "renderKbPresets", "renderQuickPalettes", "renderBlockList"];
  runInNewContext(js.slice(js.indexOf("const DRAFT_STORAGE_KEY")) + "\n" +
    stubs.map(name => `function ${name}() {}`).join("\n"), context);
  return { get, location, queue, ...context, pet: context.window.__VIBEPAW_WORKSHOP_DEBUG.getBlueprint };
}

test("workshop external presets and links keep the original through first edit, reload, save-as and return", () => {
  const original = JSON.stringify(blueprints.PET_PRESETS[1]);
  for (const link of ["?preset=shiba", blueprints.buildWorkshopShareUrl(blueprints.PET_PRESETS[0])]) {
    const data = new Map([[draftKey, original]]);
    const w = workshop(link, data);
    assert.equal(w.pet().name, blueprints.PET_PRESETS[0].name);
    assert.equal(w.get("draft-banner").hidden, false);
    assert.equal(data.get(draftKey), original);
    w.applyBlueprint({ ...w.pet(), name: "Remix" });
    assert.equal(data.get(draftKey), original);
    const again = workshop(w.location.href, data);
    assert.equal(again.pet().name, "Remix");
    again.get("draft-new").handlers.click();
    assert.equal(data.size, 2);
    assert.equal(data.get(draftKey), original);
    assert.equal(workshop(again.location.href, data).pet().name, "Remix");
    w.get("draft-back").handlers.click();
    assert.equal(w.pet().id, "panda-bao");
    assert.equal(w.location.hash, "");
    assert.equal(w.location.search, "");
    const next = workshop(link, data);
    next.get("draft-replace").handlers.click();
    assert.equal(JSON.parse(data.get(draftKey)).name, blueprints.PET_PRESETS[0].name);
  }
});

test("workshop pasted links and imported files preview without overwriting the active draft", async () => {
  const original = JSON.stringify(blueprints.PET_PRESETS[1]);
  const imported = blueprints.PET_PRESETS[0];
  for (const mode of ["paste", "file"]) {
    const data = new Map([[draftKey, original]]);
    const w = workshop("", data);
    if (mode === "file") {
      const file = w.get("im-file");
      file.files = [{ text: async () => JSON.stringify(blueprints.serializePetBlueprint(imported)) }];
      await file.handlers.change();
    } else {
      w.get("im-text").value = blueprints.buildWorkshopShareUrl(imported);
      w.get("im-apply").handlers.click();
    }
    assert.equal(w.pet().name, imported.name);
    assert.equal(w.get("draft-new").hidden, false);
    assert.equal(data.get(draftKey), original);
    w.applyBlueprint({ ...w.pet(), name: "Remix" });
    assert.equal(w.history.state.draftKey, null);
    const again = workshop(w.location.href, data, {}, w.history.state);
    assert.equal(again.pet().name, "Remix");
    again.get("draft-new").handlers.click();
    assert.equal(data.size, 2);
    assert.equal(data.get(draftKey), original);
    assert.equal(workshop(again.location.href, data).pet().name, "Remix");
  }
});

test("workshop return and replace target the selected copy, even after reload or a failed save", () => {
  const copyKey = draftKey + ".copy";
  const main = JSON.stringify(blueprints.PET_PRESETS[1]);
  const copy = JSON.stringify(blueprints.PET_PRESETS[2]);
  const data = new Map([[draftKey, main], [copyKey, copy]]);
  const w = workshop("?draft=copy", data);
  const paste = () => {
    w.get("im-text").value = blueprints.buildWorkshopShareUrl(blueprints.PET_PRESETS[0]);
    w.get("im-apply").handlers.click();
  };
  paste();
  w.get("draft-back").handlers.click();
  assert.equal(w.pet().id, blueprints.PET_PRESETS[2].id);
  assert.equal(w.location.search, "?draft=copy");
  paste();
  const again = workshop(w.location.href, data, {}, w.history.state);
  const write = again.localStorage.setItem;
  again.localStorage.setItem = () => { throw new Error("quota exceeded"); };
  again.get("draft-replace").handlers.click();
  assert.equal(again.get("draft-back").hidden, false);
  assert.match(again.get("draft-note").textContent, /未保存/);
  again.localStorage.setItem = write;
  again.applyBlueprint({ ...again.pet(), name: "New copy" });
  assert.equal(data.get(copyKey), copy);
  again.get("draft-replace").handlers.click();
  assert.equal(data.get(draftKey), main);
  assert.equal(JSON.parse(data.get(copyKey)).name, "New copy");
  assert.equal(again.get("draft-back").hidden, true);
  assert.equal(workshop(again.location.href, data).pet().name, "New copy");
});

test("workshop keeps first-import autosave, resumes its own edits and ignores invalid input", () => {
  const data = new Map();
  const w = workshop("", data);
  w.get("im-text").value = blueprints.buildWorkshopShareUrl(blueprints.PET_PRESETS[1]);
  w.get("im-apply").handlers.click();
  const saved = data.get(draftKey);
  assert.equal(JSON.parse(saved).name, blueprints.PET_PRESETS[1].name);
  const again = workshop(w.location.href, data, {}, w.history.state);
  assert.equal(again.get("draft-banner").hidden, true);
  again.get("im-text").value = "invalid pet";
  again.get("im-apply").handlers.click();
  assert.equal(again.get("draft-banner").hidden, true);
  assert.equal(data.get(draftKey), saved);
});

test("workshop publication invalidates old copy targets, rejects incomplete successes and translates live status", async () => {
  let result;
  const w = workshop("?preset=shiba", new Map(), { fetch: async () => result });
  w.get("plaza-confirm").checked = true;
  for (const [status, body] of [[409, {}], [429, {}], [503, {}], [200, { ok: false }], [200, { ok: true, code: "bad" }]]) {
    result = { ok: true, json: async () => ({ ok: true, code: "VP-AB1234", deduplicated: true }) };
    await w.publishToPlaza();
    assert.equal(w.get("plaza-result").hidden, false);
    w.get("ws-lang").handlers.click();
    assert.equal(w.get("plaza-result").hidden, false);
    assert.equal(w.get("plaza-code").textContent, "VP-AB1234");
    assert.match(w.get("plaza-status").textContent, /original adoption code/);
    assert.doesNotMatch(w.get("in-name").value, /\p{Script=Han}/u);
    result = { ok: status === 200, status, json: async () => body };
    const pending = w.publishToPlaza();
    assert.equal(w.get("plaza-code").textContent, "");
    assert.equal(w.get("plaza-open").href, undefined);
    assert.equal(w.get("plaza-result").hidden, true);
    w.get("ws-lang").handlers.click();
    await pending;
    assert.equal(w.get("plaza-result").hidden, true);
    assert.match(w.get("plaza-status").textContent, /\p{Script=Han}/u);
  }
});

test("workshop pauses lost WebGL and recovers twice on a single frame loop", () => {
  let frames = 0, sizes = 0;
  const w = workshop("", new Map(), { createCustomLive: () => ({ frame() { frames++; }, resize() { sizes++; } }) });
  const { webglcontextlost, webglcontextrestored } = w.get("stage3d").handlers;
  const tick = () => w.queue.shift()(performance.now());
  for (let i = 0; i < 2; i++) {
    webglcontextlost({ preventDefault() {} });
    tick();
    assert.equal(frames, i);
    webglcontextrestored();
    assert.equal(w.get("stage-fallback").hidden, false);
    tick();
    assert.equal(w.get("stage-fallback").hidden, true);
    assert.equal(frames, i + 1);
    assert.equal(sizes, frames);
    assert.equal(w.queue.length, 1);
  }
});

test("mobile workshop offers remix without the desktop-only share dock", () => {
  const bar = block(html, /<nav class="mobile-bottom-bar"/, "nav");
  assert.match(bar, /id="mb-import"[^>]+aria-haspopup="dialog"/);
  assert.match(bar, /id="mb-copy-url"/);
  assert.match(bar, /id="mb-export"/);
  assert.match(js, /getElementById\("mb-import"\)\.addEventListener\("click", \(\) => \{ openModal\(importModal\); \}\)/);
  assert.match(html, /id="mb-guide"[^>]+"act-btn show-mobile-only"/);
  assert.match(js, /mbImport: "导入 \/ 二创"/);
  assert.match(js, /mbImport: "Import \/ Remix"/);
});

test("homepage gives first-time visitors a direct demo and a separate download", () => {
  const home = read("docs/index.html");
  assert.match(home, /id="hero-download"[^>]+href="#downloads"/);
  assert.match(home, /class="btn-paper hero-try-btn" href="#stage-wrap"/);
  assert.match(home, /id="stage-wrap"[^>]+tabindex="-1"[^>]+role="region"/);
});

test("website navigation and three-platform installer links work without the demo bundle", () => {
  const home = read("docs/index.html");
  for (const anchor of ["stage-wrap", "cursor-lab", "showcase-bento", "get-started", "downloads"]) {
    assert.ok(home.includes(`href="#${anchor}"`), `Missing jump link for #${anchor}`);
    assert.equal(home.split(`id="${anchor}"`).length, 2, `Expected one #${anchor}`);
  }
  const { version } = JSON.parse(read("package.json"));
  const files = { mac_arm64: "aarch64.dmg", mac_intel: "x64.dmg", windows_x64: "x64-setup.exe" };
  for (const [key, suffix] of Object.entries(files)) {
    const panel = block(home, new RegExp(`<div [^>]*data-dl-panel="${key}"`), "div");
    assert.doesNotMatch(panel.split(">")[0], /\bhidden\b/);
    const path = `v${version}/VibePaw_${version}_${suffix}`;
    assert.ok(panel.includes(`href="https://github.com/Arongjun/VibePaw/releases/download/${path}"`));
    assert.ok(panel.includes(`href="https://dl.vibepaw.app/releases/${path}"`));
  }
});

test("website social preview sizes match the image linked by every entry page", () => {
  const png = readFileSync(new URL("../docs/og-cover.png", import.meta.url));
  for (const page of ["index", "workshop", "plaza"]) {
    const source = read(`docs/${page}.html`);
    const og = source.match(/property="og:image" content="([^"]+)"/)?.[1];
    assert.equal(new URL(og).pathname, "/og-cover.png");
    assert.ok(source.includes(`name="twitter:image" content="${og}"`));
    assert.ok(source.includes(`property="og:image:width" content="${png.readUInt32BE(16)}"`));
    assert.ok(source.includes(`property="og:image:height" content="${png.readUInt32BE(20)}"`));
  }
});
