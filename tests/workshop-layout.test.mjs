// 工坊布局结构回归：防止「一键发布到工坊广场」再次被塞回吸顶舞台列，滚动时压盖下方 SKILL.md 卡片。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const html = read("docs/workshop.html");
const css = read("docs/workshop.css");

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
  assert.ok(wsMain.includes('<aside class="editor-pane">'), ".editor-pane must live in .ws-main");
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
  assert.match(wsMain, /align-items\s*:\s*start/);
  const wsBottom = rule(".ws-bottom");
  assert.match(wsBottom, /grid-template-columns\s*:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/);

  // .editor-pane may cap its height only together with its own internal scrolling.
  const editor = rule(".editor-pane");
  if (/max-height\s*:/.test(editor)) assert.match(editor, /overflow-y\s*:\s*auto/);

  assert.equal(/grid-column\s*:/.test(rule(".ai-skill-card")), false, ".ai-skill-card no longer spans the column grid");
  assert.match(css, /@media \(max-width: 1080px\)\s*\{[^}]*\}?[\s\S]*?\.ws-bottom\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/, ".ws-bottom stacks to one column below 1080px");
});
