// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { SKINS } from "../src/pet/skins.js";
import {
  BUILT_IN_PET_IDS,
  BUILT_IN_PET_THEMES,
  applyPetUiTheme,
  deriveCustomPetTheme,
  getPetUiTheme,
  hexToHsl,
} from "../src/pet-theme.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Independent WCAG 2.1 contrast calculation so the test never masks bugs in src/pet-theme.js
function wcagLuminance(hex) {
  assert.match(hex, /^#[0-9a-fA-F]{6}$/, `expected 6-digit hex color, got ${hex}`);
  const channels = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function wcagContrast(hexA, hexB) {
  const l1 = wcagLuminance(hexA);
  const l2 = wcagLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

const REQUIRED_CSS_VARS = [
  "--vp-paper",
  "--vp-paper-elev",
  "--vp-paper-soft",
  "--vp-border",
  "--vp-border-strong",
  "--vp-ink",
  "--vp-ink-muted",
  "--vp-accent",
  "--vp-accent-strong",
  "--vp-accent-soft",
  "--vp-accent-border",
  "--vp-hud-bg",
  "--vp-hud-border",
  "--vp-hud-badge-bg",
  "--vp-hud-badge-ink",
  "--vp-dot",
];

function assertThemeLegibilityAndAesthetics(theme, label) {
  for (const key of REQUIRED_CSS_VARS) {
    assert.ok(
      typeof theme.vars[key] === "string" && theme.vars[key].length > 0,
      `${label}: missing CSS var ${key}`,
    );
  }

  // Light tactile stationery paper rule: lightness >= 93%
  const paperHsl = hexToHsl(theme.vars["--vp-paper"]);
  const hudHsl = hexToHsl(theme.vars["--vp-hud-bg"]);
  assert.ok(paperHsl && paperHsl.l >= 93, `${label}: paper lightness ${paperHsl?.l?.toFixed(1)}% must be >= 93%`);
  assert.ok(hudHsl && hudHsl.l >= 93, `${label}: hud-bg lightness ${hudHsl?.l?.toFixed(1)}% must be >= 93%`);

  const paper = theme.vars["--vp-paper"];
  const hudBg = theme.vars["--vp-hud-bg"];
  const ink = theme.vars["--vp-ink"];
  const inkMuted = theme.vars["--vp-ink-muted"];
  const accentStrong = theme.vars["--vp-accent-strong"];
  const badgeBg = theme.vars["--vp-hud-badge-bg"];
  const badgeInk = theme.vars["--vp-hud-badge-ink"];

  // Primary ink on paper & HUD bg >= 7.0 (WCAG AAA)
  const inkOnPaper = wcagContrast(ink, paper);
  const inkOnHud = wcagContrast(ink, hudBg);
  assert.ok(inkOnPaper >= 7.0, `${label}: primary ink on paper contrast ${inkOnPaper.toFixed(2)} < 7.0 (AAA)`);
  assert.ok(inkOnHud >= 7.0, `${label}: primary ink on HUD bg contrast ${inkOnHud.toFixed(2)} < 7.0 (AAA)`);

  // Muted ink on paper & HUD bg >= 4.5 (WCAG AA)
  const mutedOnPaper = wcagContrast(inkMuted, paper);
  const mutedOnHud = wcagContrast(inkMuted, hudBg);
  assert.ok(mutedOnPaper >= 4.5, `${label}: muted ink on paper contrast ${mutedOnPaper.toFixed(2)} < 4.5 (AA)`);
  assert.ok(mutedOnHud >= 4.5, `${label}: muted ink on HUD bg contrast ${mutedOnHud.toFixed(2)} < 4.5 (AA)`);

  // White text (#ffffff) on primary accent CTA bg >= 4.5 (WCAG AA)
  const whiteOnAccent = wcagContrast("#FFFFFF", accentStrong);
  assert.ok(
    whiteOnAccent >= 4.5,
    `${label}: #FFFFFF on accent button (${accentStrong}) contrast ${whiteOnAccent.toFixed(2)} < 4.5 (AA)`,
  );

  // Badge ink on badge pill bg >= 4.5 (WCAG AA)
  const badgeContrast = wcagContrast(badgeInk, badgeBg);
  assert.ok(
    badgeContrast >= 4.5,
    `${label}: badge ink (${badgeInk}) on badge bg (${badgeBg}) contrast ${badgeContrast.toFixed(2)} < 4.5 (AA)`,
  );
}

test("every built-in skin in SKINS has a distinct, authentic stationery theme in BUILT_IN_PET_THEMES", () => {
  const skinIds = SKINS.map((s) => s.id);
  assert.equal(skinIds.length, BUILT_IN_PET_IDS.length, "theme catalog must cover all built-in skins");

  const signatures = new Set();
  for (const id of skinIds) {
    assert.ok(BUILT_IN_PET_THEMES[id], `missing built-in theme for skin "${id}"`);
    const theme = getPetUiTheme(id);
    assert.equal(theme.id, id);
    const sig = `${theme.vars["--vp-paper"]}|${theme.vars["--vp-accent"]}`;
    assert.ok(!signatures.has(sig), `duplicate paper+accent palette detected for skin "${id}"`);
    signatures.add(sig);
  }
});

test("all built-in pet themes satisfy paper lightness >= 93% and strict WCAG 2.1 AA/AAA contrast gates", () => {
  for (const id of BUILT_IN_PET_IDS) {
    const theme = getPetUiTheme(id);
    assertThemeLegibilityAndAesthetics(theme, `built-in:${id}`);
  }
});

test("Santa Naiwa (naiwa & legacy doll/hoodie aliases) uses warm cream x vintage Christmas red velvet palette with strict WCAG gates while other 6 skins stay unchanged", () => {
  const naiwa = getPetUiTheme("naiwa");
  assert.equal(naiwa.id, "naiwa");
  assert.equal(naiwa.vars["--vp-paper"], "#FDF7EF");
  assert.equal(naiwa.vars["--vp-paper-bottom"], "#F6ECE0");
  assert.equal(naiwa.vars["--vp-accent-soft"], "#FAECE6");
  assert.equal(naiwa.vars["--vp-accent"], "#B23A36");
  assert.equal(naiwa.vars["--vp-accent-strong"], "#992E2B");
  assert.equal(naiwa.vars["--vp-ink"], "#3B2722");
  assert.equal(naiwa.vars["--vp-ink-muted"], "#6E544B");

  // Never regress to legacy cold-blue (#EEF4FB / #3B78C2) or bright tomato red (#C83E32)
  const serialized = JSON.stringify(naiwa.vars).toUpperCase();
  for (const forbidden of ["#EEF4FB", "#3B78C2", "#C83E32"]) {
    assert.ok(!serialized.includes(forbidden), `naiwa theme must not contain ${forbidden}`);
  }

  // Legacy aliases map identically to naiwa
  for (const alias of ["doll", "hoodie", "santa", "santa_naiwa"]) {
    assert.equal(getPetUiTheme(alias), naiwa, `legacy alias "${alias}" must map to naiwa theme`);
  }

  // Explicit WCAG AAA primary text & AA+ secondary/accent/badge contrast locks
  assert.ok(wcagContrast(naiwa.vars["--vp-ink"], naiwa.vars["--vp-paper"]) >= 7.0);
  assert.ok(wcagContrast(naiwa.vars["--vp-ink"], naiwa.vars["--vp-hud-bg"]) >= 7.0);
  assert.ok(wcagContrast(naiwa.vars["--vp-ink-muted"], naiwa.vars["--vp-paper"]) >= 4.5);
  assert.ok(wcagContrast("#FFFFFF", naiwa.vars["--vp-accent-strong"]) >= 4.5);
  assert.ok(wcagContrast(naiwa.vars["--vp-hud-badge-ink"], naiwa.vars["--vp-hud-badge-bg"]) >= 4.5);

  // Verify the other 6 built-in themes remain untouched
  const expectedOthers = {
    capybara: ["#FCF7EE", "#D96A26", "#B54E12"],
    cat: ["#F7F6F4", "#B8792A", "#8A5816"],
    dimo: ["#F4F8FD", "#3B7CC4", "#2861A3"],
    usagi: ["#FDF9EC", "#C97E1D", "#95580B"],
    hellokitty: ["#FDF5F7", "#C93252", "#B22443"],
    rilakkuma: ["#FBF6ED", "#A96818", "#8A520D"],
  };
  for (const [id, [paper, accent, strong]] of Object.entries(expectedOthers)) {
    const t = getPetUiTheme(id);
    assert.equal(t.vars["--vp-paper"], paper, `${id} paper must remain unchanged`);
    assert.equal(t.vars["--vp-accent"], accent, `${id} accent must remain unchanged`);
    assert.equal(t.vars["--vp-accent-strong"], strong, `${id} accentStrong must remain unchanged`);
  }

  // CSS swatch & naiwa theme overrides use warm cream x vintage red velvet
  const css = fs.readFileSync(path.join(ROOT, "src", "style.css"), "utf8");
  assert.match(css, /:root\[data-pet-theme="naiwa"\]/);
  assert.match(css, /\.s-naiwa\s*\{[^}]*#b23a36[^}]*#fdf7ef/i);
  assert.doesNotMatch(css, /#eef4fb|#3b78c2/i);
});

test("custom Workshop pet themes satisfy lightness & WCAG gates even for extreme/adversarial colors", () => {
  const extremeInputs = [
    { label: "pure-black", bp: { name: "黑曜猫", colors: { primary: "#000000", accent: "#000000" } } },
    { label: "pure-white", bp: { name: "雪球兔", colors: { primary: "#ffffff", accent: "#ffffff" } } },
    { label: "neon-yellow", bp: { name: "电光鸡", colors: { primary: "#ffff00", accent: "#ffff00" } } },
    { label: "neon-green", bp: { name: "荧光蛙", colors: { primary: "#00ff00", accent: "#00ff00" } } },
    { label: "neon-cyan", bp: { name: "赛博鲸", colors: { primary: "#00ffff", accent: "#00ffff" } } },
    { label: "neon-magenta", bp: { name: "霓虹狐", colors: { primary: "#ff00ff", accent: "#ff00ff" } } },
    { label: "white-fur-coral-accent", bp: { name: "樱花团子", colors: { primary: "#ffffff", accent: "#ff6b9d" } } },
    { label: "raw-hex-string", bp: "#2dd4bf" },
    { label: "empty-null", bp: null },
    { label: "invalid-string", bp: "not-a-color" },
  ];

  for (const { label, bp } of extremeInputs) {
    const theme = getPetUiTheme("custom", bp);
    assert.equal(theme.id, "custom");
    assertThemeLegibilityAndAesthetics(theme, `custom:${label}`);
    // Also verify deriveCustomPetTheme directly matches
    const direct = deriveCustomPetTheme(bp);
    assert.equal(direct.vars["--vp-paper"], theme.vars["--vp-paper"]);
    assert.equal(direct.vars["--vp-accent-strong"], theme.vars["--vp-accent-strong"]);
  }
});

test("applyPetUiTheme writes all --vp-* CSS custom properties and data-pet-theme attribute", () => {
  const written = new Map();
  const mockRoot = {
    dataset: {},
    style: {
      setProperty(k, v) {
        written.set(k, v);
      },
    },
  };

  const applied = applyPetUiTheme(mockRoot, getPetUiTheme("dimo"));
  assert.equal(applied.id, "dimo");
  assert.equal(mockRoot.dataset.petTheme, "dimo");
  for (const key of REQUIRED_CSS_VARS) {
    assert.equal(written.get(key), applied.vars[key], `expected ${key} to be applied`);
  }

  // Switching to capybara cleanly overwrites tokens
  const next = applyPetUiTheme(mockRoot, "capybara");
  assert.equal(mockRoot.dataset.petTheme, "capybara");
  assert.equal(written.get("--vp-paper"), "#FCF7EE");
  assert.equal(written.get("--vp-accent"), "#D96A26");
  assert.notEqual(written.get("--vp-paper"), applied.vars["--vp-paper"]);
  assert.equal(next.id, "capybara");
});

test("main app & pet-menu wire pet themes cleanly without introducing new Tauri commands or capability changes", () => {
  const appSrc = fs.readFileSync(path.join(ROOT, "src", "app.js"), "utf8");
  const menuSrc = fs.readFileSync(path.join(ROOT, "src", "pet-menu.js"), "utf8");
  const capSrc = fs.readFileSync(path.join(ROOT, "src-tauri", "capabilities", "default.json"), "utf8");

  assert.match(appSrc, /applyPetUiTheme\(document\.documentElement,\s*theme\)/);
  assert.match(appSrc, /activeCustomPetColors:/, "app.js should pass read-only custom pet color summary in menu state");
  assert.match(menuSrc, /applyPetUiTheme\(document\.documentElement,\s*getPetUiTheme\(/);
  assert.match(menuSrc, /applyActivePetMenuTheme\(st\)/);
  assert.doesNotMatch(capSrc, /pet-theme/i, "capabilities/default.json must not be modified for UI theming");
});

test("GitHub Star button is promoted to top-level compact menu outside 偏好与工具 with zero duplication", () => {
  for (const rel of ["src/pet-menu.html", "src/index.html"]) {
    const html = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const starMatches = [...html.matchAll(/data-act="github"/g)];
    assert.equal(starMatches.length, 1, `${rel} must contain exactly one data-act="github" entry`);

    const moreDrawerStart = html.indexOf('<div id="menu-more"');
    const starIdx = starMatches[0].index;
    const footerIdx = html.indexOf('<div class="menu-footer"');
    assert.ok(moreDrawerStart > 0 && footerIdx > moreDrawerStart, `${rel} must have #menu-more before .menu-footer`);

    // Verify Star button sits immediately after closing #menu-more and its enclosing .group
    const beforeStar = html.slice(moreDrawerStart, starIdx);
    assert.match(
      beforeStar,
      /<\/div>\s*<\/div>\s*<button\b[^>]*class="menu-star-row"\s*$/,
      `${rel}: Star button must be outside the #menu-more drawer and its enclosing .group`,
    );
    assert.ok(starIdx < footerIdx, `${rel}: Star button must appear above .menu-footer`);
    const starBtnEnd = html.indexOf("</button>", starIdx);
    assert.ok(starBtnEnd > starIdx, `${rel}: Star button must close cleanly`);
    assert.match(
      html.slice(starIdx - 80, starBtnEnd + 9),
      /class="menu-star-row"[\s\S]*给 VibePaw 点个 Star[\s\S]*GitHub ↗/,
      `${rel}: top-level Star row must carry menu-star-row class, label, and GitHub ↗ pill`,
    );
  }

  const css = fs.readFileSync(path.join(ROOT, "src", "style.css"), "utf8");
  assert.match(css, /\.menu\s+button\.menu-star-row\s*\{[\s\S]*--vp-accent-border/);
  assert.match(css, /\.menu-star-pill\s*\{[\s\S]*--vp-accent-soft[\s\S]*--vp-accent-strong/);
});

test("all eight 3D views use Three floor sizing with zero static buffer writes over 60 frames", async t => {
  const { syncWebGLViewSize } = await import("../src/pet/theme-kit.js");
  const roles = fs.readdirSync(path.join(ROOT, "src/pet")).filter(name => /^live3d-.*\.js$/.test(name));
  assert.equal(roles.length, 8);
  const previous = globalThis.window;
  globalThis.window = { devicePixelRatio: 1 };
  t.after(() => { if (previous) globalThis.window = previous; else delete globalThis.window; });
  for (const role of roles) {
    const source = fs.readFileSync(path.join(ROOT, "src/pet", role), "utf8");
    const frameCheck = source.match(/if \(viewW > 2 && viewH > 2\) syncWebGLViewSize\(.+?\);/)?.[0];
    assert.ok(frameCheck, role);
    const run = new Function("syncWebGLViewSize", "renderer", "canvas", "camera", "maxDpr", "viewW", "viewH", frameCheck);
    const canvas = { width: 0, height: 0 };
    const camera = { updateProjectionMatrix() {} };
    let ratio = 1, writes = 0;
    const renderer = {
      getPixelRatio: () => ratio,
      setDrawingBufferSize(w, h, dpr) {
        ratio = dpr;
        writes++;
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      },
      setSize(w, h) { this.setDrawingBufferSize(w, h, ratio); },
    };
    for (const dpr of [1, 1.25, 1.5, 2]) {
      window.devicePixelRatio = dpr;
      const frame = () => run(syncWebGLViewSize, renderer, canvas, camera, 1, 364, 338);
      frame();
      assert.equal(writes, 1, role);
      assert.equal(canvas.height, Math.floor(338 * dpr));
      writes = 0;
      for (let i = 0; i < 60; i++) frame();
      assert.equal(writes, 0, role);
    }
  }
});
