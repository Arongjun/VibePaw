// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/install-claude-hook.mjs", import.meta.url));
const own = {
  type: "command",
  command: 'curl -fsS --max-time 2 -K "$HOME/.config/vibepaw/bridge/mcp-27520.curl" -X POST # vibepaw-claude-hook',
};
const a = { type: "command", command: "first", timeout: 42 };
const b = { type: "command", command: "echo hello # vibepaw-claude-hook" };
const mixed = { matcher: "abc", extra: { v: 1 }, hooks: [a, own, b] };
const original = { custom: 2, hooks: {
  Stop: [mixed, { hooks: [own] }, { hooks: [b] }],
  Notification: [{ hooks: [own] }], Other: [{ hooks: [a] }],
} };

function fixture(t, settings = original) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claude hook "));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "settings.json");
  fs.writeFileSync(file, JSON.stringify(settings), { mode: 0o640 });
  const run = (args = [], nodeArgs = []) =>
    spawnSync(process.execPath, [...nodeArgs, script, "--settings", file, ...args], { encoding: "utf8" });
  return { dir, file, run, read: () => JSON.parse(fs.readFileSync(file, "utf8")) };
}

test("mixed commands, matcher, unknown fields and user order survive reinstall and uninstall", (t) => {
  const { run, read, file, dir } = fixture(t);
  const before = fs.statSync(file);
  assert.equal(run(["--dry-run"]).status, 0);
  assert.deepEqual(read(), original);
  assert.equal(run().status, 0);
  const installed = read();
  assert.equal(installed.hooks.Stop.length, 3);
  assert.match(installed.hooks.Stop.at(-1).hooks[0].command, /# vibepaw-claude-hook$/);
  assert.notEqual(fs.statSync(file).ino, before.ino);
  assert.equal(fs.statSync(file).mode, before.mode);
  assert.equal(run().status, 0);
  assert.deepEqual(read(), installed);
  assert.equal(run(["--uninstall"]).status, 0);
  assert.deepEqual(read(), { custom: 2, hooks: {
    Stop: [{ ...mixed, hooks: [a, b] }, { hooks: [b] }], Other: [{ hooks: [a] }],
  } });
  assert.deepEqual(fs.readdirSync(dir), ["settings.json"]);
});

test("malformed hook structures fail closed", (t) => {
  for (const settings of [[], { hooks: null }, { hooks: { Stop: {} } }, { hooks: { Stop: [42] } }]) {
    const { run, read } = fixture(t, settings);
    assert.notEqual(run().status, 0);
    assert.deepEqual(read(), settings);
  }
});

test("uninstall without VibePaw hooks leaves empty events and the settings file alone", (t) => {
  const { run, file } = fixture(t, { hooks: { Stop: [], Notification: [{ matcher: "abc", hooks: [] }] } });
  const before = fs.readFileSync(file, "utf8");
  const inode = fs.statSync(file).ino;
  assert.equal(run(["--uninstall"]).status, 0);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.equal(fs.statSync(file).ino, inode);
});

test("failed atomic rename preserves settings and removes temporary file", (t) => {
  const { dir, run, read } = fixture(t);
  const inject = "import fs from 'node:fs';fs.renameSync=()=>{throw Error('injected failure')}";
  const res = run([], ["--import", "data:text/javascript," + encodeURIComponent(inject)]);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /injected failure/);
  assert.deepEqual(read(), original);
  assert.deepEqual(fs.readdirSync(dir), ["settings.json"]);
});
