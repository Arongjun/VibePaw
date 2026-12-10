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
