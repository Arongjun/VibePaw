// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

test("SKILL.md and docs/SKILL.md are byte-for-byte synced and obey security redlines", () => {
  const rootSkill = read("SKILL.md");
  const docsSkill = read("docs/SKILL.md");
  assert.equal(rootSkill, docsSkill, "docs/SKILL.md must match root SKILL.md");

  // Covers Path A (local REST/MCP) & Path B (chat-only) + opt-in prerequisite + all 7 tools
  for (const required of [
    "api.curl",
    "/api/v1/schema",
    "/api/v1/pets/validate",
    "/api/v1/pets/apply",
    "/api/v1/pets/patch",
    "/api/v1/pets/switch",
    "/mcp",
    "get_pet_schema",
    "validate_blueprint",
    "preview_or_apply_pet",
    "patch_custom_pet",
    "list_pets",
    "switch_pet",
    "export_pet",
    "偏好与工具",
    "Path A",
    "Path B",
  ]) {
    assert.ok(rootSkill.includes(required), `SKILL.md missing required token/section: ${required}`);
  }

  // No hardcoded Bearer tokens or excluded forum references.
  assert.equal(/Bearer\s+[0-9a-fA-F]{16,}/.test(rootSkill), false, "SKILL.md must never embed Bearer token literals");
  assert.equal(/linux\s*do/i.test(rootSkill), false, "SKILL.md must not reference the excluded forum");
});

test("src/app.js drains main-only pending MCP actions on pet-mcp-pending and supports hot-load & undo actions", () => {
  const appJs = read("src/app.js");

  // High-P1：零可复用令牌经事件广播——前端只在纯唤醒信号后调用 main 专属 take_pending_* 拉取动作
  assert.ok(appJs.includes('listen("pet-mcp-pending"'), 'src/app.js must register listen("pet-mcp-pending", ...)');
  assert.ok(appJs.includes('invoke("take_pending_pet_mcp_actions")'), "main must drain pending MCP actions via main-only command");
  assert.ok(appJs.includes('listen("pet-pending-action"'), 'src/app.js must register listen("pet-pending-action", ...)');
  assert.ok(appJs.includes('invoke("take_pending_main_actions")'), "main must drain pending main actions via main-only command");
  assert.doesNotMatch(appJs, /listen\(\s*"pet-mcp"/, "no payload-bearing pet-mcp listener may remain");
  assert.doesNotMatch(appJs, /listen\(\s*"pet-command"/, "no payload-bearing pet-command listener may remain");
  assert.doesNotMatch(appJs, /listen\(\s*"pet-menu-action"/, "no payload-bearing pet-menu-action listener may remain");
  assert.equal(appJs.includes("internalMenuToken"), false, "no reusable in-event token may remain in app.js");
  assert.equal(appJs.includes("get_pet_menu_event_token"), false, "get_pet_menu_event_token must be removed");

  for (const hook of [
    "preview_custom_pet",
    "apply_custom_pet",
    "confirm_pet_change",
    "confirm_pending_pet_change",
    "reject_pending_pet_change",
    "import_custom_pet",
    "switch_pet",
    "undo_last_custom_pet_change",
    "sync_custom_pets_store",
    "get_agent_api_status",
    "set_agent_api_enabled",
    "rotate_agent_api_token",
  ]) {
    assert.ok(appJs.includes(hook), `src/app.js missing required integration hook: ${hook}`);
  }
  // P0-02: saving an Agent preview shares the atomic desktop import path
  // (library_full refusal + explicit in-page overwrite confirmation).
  assert.match(
    appJs,
    /function saveAgentPreviewAsPet\(normBp\) \{\s*return importCustomPetBlueprint\(normBp\);/,
    "Agent preview save must reuse the atomic import path",
  );
});

test("pet-menu.html, index.html, and pet-menu.js provide opt-in default-OFF Agent API switch without leaking tokens", () => {
  for (const rel of ["src/pet-menu.html", "src/index.html"]) {
    const html = read(rel);
    assert.ok(html.includes('id="menu-agent-api"'), `${rel} missing #menu-agent-api toggle`);
    assert.ok(
      html.includes('id="menu-agent-api" data-act="agent-api-toggle" role="menuitemcheckbox" aria-checked="false"'),
      `${rel} Agent API switch must default to aria-checked="false"`,
    );
    assert.ok(
      html.includes('<div class="agent-api-panel" id="agent-api-panel" hidden>'),
      `${rel} #agent-api-panel must default to hidden`,
    );
    assert.ok(html.includes('data-act="agent-api-copy-prompt"'), `${rel} missing copy AI prompt button`);
    assert.ok(html.includes('data-act="agent-api-rotate"'), `${rel} missing rotate token button`);
    assert.equal(/linux\s*do/i.test(html), false, `${rel} must not reference the excluded forum`);
  }

  const menuJs = read("src/pet-menu.js");
  assert.ok(menuJs.includes("https://vibepaw.app/SKILL.md"), "pet-menu.js AI prompt must reference SKILL.md");
  assert.equal(/Bearer\s+[0-9a-fA-F]{16,}/.test(menuJs), false, "pet-menu.js must never contain token literals");
  assert.equal(menuJs.includes("agent_token"), false, "pet-menu.js must never read or render raw agent_token");
});

test("docs/workshop.html & workshop.js include bilingual warm-paper AI pet-creator card with SKILL.md link", () => {
  const html = read("docs/workshop.html");
  const js = read("docs/workshop.js");
  const css = read("docs/workshop.css");

  assert.ok(html.includes('id="ai-skill-card"'), "workshop.html missing #ai-skill-card");
  assert.ok(html.includes('href="./SKILL.md"'), "workshop.html missing ./SKILL.md link");
  assert.ok(html.includes('id="btn-copy-ai-prompt"'), "workshop.html missing #btn-copy-ai-prompt");
  assert.ok(html.includes("让豆包 / WorkBuddy / Claude Code 帮你捏 3D 桌宠"), "workshop.html missing required Chinese card title");
  assert.equal(/linux\s*do/i.test(html), false, "workshop.html must not reference the excluded forum");
  assert.equal(/linux\s*do/i.test(js), false, "workshop.js must not reference the excluded forum");

  const requiredKeys = [
    "aiCardKicker",
    "aiCardTitle",
    "aiCardDesc",
    "aiCardCopyBtn",
    "aiCardCopiedBtn",
    "aiCardSkillLink",
    "aiCardPromptLabel",
    "aiCardPromptText",
  ];
  for (const key of requiredKeys) {
    const matches = js.match(new RegExp(`\\b${key}:`, "g")) || [];
    assert.equal(matches.length, 2, `workshop.js WS_I18N must define both zh and en entries for ${key}`);
  }
  assert.ok(css.includes(".ai-skill-card"), "workshop.css missing .ai-skill-card styles");
});

test("application version is 1.9.10 across manifests", () => {
  const pkg = JSON.parse(read("package.json"));
  const tauriConf = JSON.parse(read("src-tauri/tauri.conf.json"));
  const cargoToml = read("src-tauri/Cargo.toml");
  assert.equal(pkg.version, "1.9.10");
  assert.equal(tauriConf.version, "1.9.10");
  assert.equal(cargoToml.match(/^version\s*=\s*"([^"]+)"/m)?.[1], pkg.version);
});
