// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/install-claude-hook.mjs", import.meta.url));
const own = {
  type: "command",
  command: `curl -fsS --max-time 2 -K "$HOME/.config/vibepaw/bridge/mcp-27521.curl" -X POST -H 'Content-Type: application/json' -d '{"tool":"pet_react","args":{"action":"celebrate","message":"\u672c\u8f6e\u7f16\u7801\u5b8c\u6210\uff0c\u6765\u770b\u770b\u7ed3\u679c\u5427 \u{1f389}","sender":"Claude Code"}}' >/dev/null 2>&1 || true # vibepaw-claude-hook`,
};
const direct = {
  type: "command",
  command: `curl -sS --max-time 1 -X POST http://127.0.0.1:27520/api/mcp -H 'Content-Type: application/json' -d '{"tool":"set_ai_progress","args":{"id":"claude-hook","name":"Claude Code","state":"waiting","detail":"\u5f85\u786e\u8ba4 \u00b7 \u7b49\u5f85\u4ea4\u4e92","say":"\u7b49\u4f60\u786e\u8ba4\u4e00\u4e0b\u8fd9\u4e00\u6b65~"}}' >/dev/null 2>&1 || true # vibepaw-claude-hook`,
};
const a = { type: "command", command: "first", timeout: 42 };
const b = { ...own, command: own.command.replace("--max-time 2", "--max-time 5") };
const mixed = { matcher: "abc", extra: { v: 1 }, hooks: [a, own, b] };
const original = { custom: 2, hooks: {
  Stop: [mixed, { hooks: [own] }, { hooks: [b] }],
  Notification: [{ hooks: [direct] }], Other: [{ hooks: [a] }],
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

test("exact historical hooks migrate to fingerprints; reinstall and uninstall preserve custom hooks", (t) => {
  const { run, read, file, dir } = fixture(t);
  const before = fs.statSync(file);
  assert.equal(run(["--dry-run"]).status, 0);
  assert.deepEqual(read(), original);
  const install = run();
  assert.equal(install.status, 0, install.stderr);
  assert.match(install.stdout, /Stop: keeping 2 customized/);
  const installed = read();
  assert.equal(installed.hooks.Stop.length, 3);
  assert.equal(installed.hooks.Notification.length, 1);
  assert.notDeepEqual(installed.hooks.Notification[0].hooks, [direct]);
  const [body, hash] = installed.hooks.Stop.at(-1).hooks[0].command.split(" # vibepaw:sha256=");
  assert.equal(hash, createHash("sha256").update(body).digest("hex"));
  assert.notEqual(fs.statSync(file).ino, before.ino);
  assert.equal(fs.statSync(file).mode, before.mode);
  assert.equal(run().status, 0);
  assert.deepEqual(read(), installed);
  const uninstall = run(["--uninstall"]);
  assert.equal(uninstall.status, 0, uninstall.stderr);
  assert.match(uninstall.stdout, /Stop: keeping 2 customized/);
  assert.deepEqual(read(), { custom: 2, hooks: {
    Stop: [{ ...mixed, hooks: [a, b] }, { hooks: [b] }], Other: [{ hooks: [a] }],
  } });
  assert.deepEqual(fs.readdirSync(dir), ["settings.json"]);
});

test("uninstall and reinstall keep edited fingerprints and generic VibePaw markers in their groups", (t) => {
  const { run, read, file } = fixture(t, {});
  assert.equal(run().status, 0);
  const generated = read().hooks.Stop[0].hooks[0];
  const edited = { ...generated, command: generated.command.replace("--max-time 2", "--max-time 4") };
  const marked = { type: "command", command: "echo custom # vibepaw", timeout: 17 };
  const group = { matcher: "abc", hooks: [a, edited, marked, b] };
  fs.writeFileSync(file, JSON.stringify({ hooks: { Stop: [group, { hooks: [generated] }] } }));
  for (const args of [["--uninstall"], []]) {
    const result = run(args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Stop: keeping 3 customized/);
    assert.deepEqual(read().hooks.Stop[0], group);
    assert.equal(read().hooks.Stop.length, args.length ? 1 : 2);
  }
});

test("dry-run reports only the hook plan, never settings keys, secrets or command bodies", (t) => {
  const settings = {
    env: { ANTHROPIC_API_KEY: "key-test-value", SECRET_TOKEN: "token-test-value" },
    unrelatedField: "unrelated-test-value",
    hooks: { Stop: [{ hooks: [own, { type: "command", command: "echo command-test-value # vibepaw" }] }] },
  };
  const { run, read, file } = fixture(t, settings);
  const privateData = /ANTHROPIC_API_KEY|SECRET_TOKEN|key-test-value|token-test-value|unrelatedField|unrelated-test-value|command-test-value|"env"/;
  for (const args of [["--dry-run"], ["--dry-run", "--uninstall"]]) {
    const result = run(args);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(file) || result.stdout.includes(fs.realpathSync(file)));
    assert.match(result.stdout, /Stop: remove 1 hook\(s\) \/ 0 group\(s\), keep 1 \/ 1, add [01] \/ [01]/);
    assert.doesNotMatch(result.stdout + result.stderr, privateData);
    assert.deepEqual(read(), settings);
  }
  fs.writeFileSync(file, "SECRET_TOKEN token-test-value");
  const invalid = run(["--dry-run"]);
  assert.notEqual(invalid.status, 0);
  assert.doesNotMatch(invalid.stdout + invalid.stderr, privateData);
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
